// ความเคลื่อนไหวระหว่างรอบ: ค่าเงินไม่นิ่งสนิท และเงียบนานจะเริ่มอ่อนตัว
//  1) ความผันผวนปกติของตลาด: ทุก DRIFT_MIN นาที (ค่าเริ่มต้น 30) ค่าเงินของประเทศขยับเล็กน้อยแบบสุ่มที่ดึงกลับสู่จุดสมดุล
//     (ไม่สะสมเป็นแนวโน้ม ไม่นิ่งที่ 0% แน่นอน) ไม่มีรายงานในช่อง แต่บันทึกในประวัติให้ตรวจสอบได้
//  2) ไม่มีความเคลื่อนไหวในประเทศนาน: เจ้าของ/ผู้แทนไม่โพสต์สถานการณ์ ไม่มีเหตุการณ์ ไม่มีความร่วมมือ
//     - ไม่เกิน 7 วัน ไม่มีผล · เกิน 7 วัน เริ่มอ่อนเป็นระยะ ("กระตุก" เล็กน้อย) · เกิน 30 วัน ตกหนักขึ้น · สะสมสูงสุดราว 55%
//     เมื่อกลับมามีความเคลื่อนไหว การตกจะหยุดและนับใหม่
import { q, sq, E, clamp } from "./lib.js";
import * as feed from "./feed.js";

export const DRIFT_MIN = Number(E.DRIFT_MIN) || 30;
const SIGMA = Number(E.DRIFT_SIGMA_PCT) || 0.18;           // ส่วนเบี่ยงเบนของแรงสุ่มต่อครั้ง (ร้อยละ)
const REVERT = 0.12;                                        // แรงดึงกลับสู่จุดสมดุลต่อครั้ง
const QUIET_DAYS = Number(E.DECAY_START_DAYS) || 7;
const MAX_DECAY = 0.55;

const gauss = () => { let u = 0, v = 0; while (!u) u = Math.random(); while (!v) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
const ms = s => new Date(String(s).replace(" ", "T") + (String(s).includes("Z") ? "" : "Z")).getTime();

// เป้าหมายการอ่อนตัวสะสม (เศษส่วนของมูลค่า) ตามจำนวนวันที่เงียบ
export function decayTarget(days) {
  const s = QUIET_DAYS;
  if (days <= s) return 0;
  if (days <= 30) return 0.08 * Math.pow((days - s) / (30 - s), 1.5);              // 7-30 วัน: ค่อยๆ อ่อน รวมราว 8%
  if (days <= 60) return 0.08 + 0.32 * ((days - 30) / 30);                           // 30-60 วัน: ตกหนักขึ้น ถึงราว 40%
  return MAX_DECAY - 0.15 * Math.exp(-(days - 60) / 30);                             // เกิน 60 วัน: เข้าใกล้ 55% ไม่เกินนั้น
}

let busy = false;
export async function tick() {
  if (busy) return 0;
  busy = true;
  try {
    const cs = await q(`select c.code,c.owner_id,c.rate,c.created_at,
      (select max(e.created_at) from events e where c.owner_id is not null and (e.author_id=c.owner_id or e.author_id in (select user_id from representatives r where r.code=c.code))) as msg_at,
      (select max(a.decided_at) from awb_events a where a.code=c.code and a.status='accepted') as ev_at,
      (select max(p.decided_at) from coop_proposals p where p.status='accepted' and (p.proposer_code=c.code or p.target_code=c.code)) as coop_at,
      (select max(r.started_at) from analysis_log l join analysis_runs r on r.id=l.run_id where l.code=c.code and l.change_pct!=0 and l.factors like '%"direct":true%') as an_at,
      d.offset as off, d.decay as dec, d.last_active as last_active
      from currencies c left join drift_state d on d.code=c.code
      where coalesce(c.kind,'rp')='rp' and c.locked=0 and c.rate>0 and c.code!='USD'`);
    const st = []; let n = 0;
    for (const c of cs) {
      // เวลาที่มีความเคลื่อนไหวล่าสุด (เก็บค่ามากสุดไว้ถาวร เพราะข้อความเก่าถูกลบตามรอบ)
      const act = Math.max(...[c.last_active, c.msg_at, c.ev_at, c.coop_at, c.an_at, c.created_at].filter(Boolean).map(ms));
      const lastActive = new Date(act).toISOString().replace("T", " ").slice(0, 19);
      const idle = (Date.now() - act) / 86400000;
      // 1) ความผันผวนปกติ
      const off0 = Number(c.off) || 0;
      let off1 = off0 * (1 - REVERT) + gauss() * SIGMA, d = off1 - off0;
      if (Math.abs(d) < 0.01) { d = d >= 0 ? 0.01 : -0.01; off1 = off0 + d; }              // ไม่นิ่งสนิท
      d = clamp(d, -0.9, 0.9);
      // 2) การอ่อนตัวจากความเงียบ (เฉพาะสกุลเงินที่มีเจ้าของ)
      let dec = Number(c.dec) || 0, drop = 0;
      if (c.owner_id) {
        const tgt = decayTarget(idle);
        if (tgt < dec) dec = tgt;                                                          // กลับมามีความเคลื่อนไหว: นับใหม่ ไม่ฟื้นค่าที่เสียไปแล้ว
        else if (tgt > dec) {
          const chance = idle < 30 ? 0.22 : 0.5, maxStep = idle < 30 ? 0.004 : 0.015;     // ช่วงแรก "กระตุก" เล็กน้อยเป็นระยะ ช่วงหลังตกถี่และแรงขึ้น
          if (Math.random() < chance) { drop = Math.min(tgt - dec, maxStep * (0.5 + Math.random() * 0.5)); dec += drop; }
        }
      }
      const mul = (1 + d / 100) * (1 - drop);
      const C = sq(c.code);
      const why = drop > 0 ? `ไม่มีความเคลื่อนไหวในประเทศมาแล้ว ${Math.floor(idle)} วัน ค่าเงินอ่อนตัวลงตามกลไกตลาด (สะสม ${(dec * 100).toFixed(1)}%)` : "ความผันผวนตามกลไกตลาดตามปกติ";
      st.push(`update currencies set rate=cast(printf('%.8g', rate*${mul}) as real) where code=${C} and rate>0 and locked=0;`,
        `insert into rate_history (code,rate,forecast,reason,detail) select code,rate,rate,${sq(why)},${sq(JSON.stringify({ drift: true, step_pct: +((mul - 1) * 100).toFixed(3), idle_days: +idle.toFixed(1), decay: +dec.toFixed(4) }))} from currencies where code=${C};`,
        `insert or replace into drift_state (code,offset,decay,last_active,updated_at) values (${C},${+off1.toFixed(5)},${+dec.toFixed(5)},${sq(lastActive)},datetime('now'));`);
      n++;
    }
    for (let k = 0; k < st.length; k += 150) await q(st.slice(k, k + 150).join("\n"));
    if (n) feed.refreshBoard();
    return n;
  } catch (e) { console.error("drift.tick:", e.message); return 0; }
  finally { busy = false; }
}

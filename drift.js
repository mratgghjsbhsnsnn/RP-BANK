// ความเคลื่อนไหวระหว่างรอบวิเคราะห์: จำลองราคาตลาดโลกก่อนมีการวิเคราะห์จริง และการอ่อนตัวเมื่อเงียบนาน
//  1) ความผันผวนตามตลาดโลก: ทุก DRIFT_MIN นาที (ค่าเริ่มต้น 5) ค่าเงินทุกประเทศขยับตาม "ปัจจัยตลาดโลกร่วม" (ภาวะ risk-on/risk-off ที่มีแนวโน้มต่อเนื่อง
//     และช่วงผันผวนสูง/ต่ำสลับกัน) คูณความไวของแต่ละประเทศ (beta) รวมกับแรงสุ่มเฉพาะสกุลเงิน และข่าวลือ/แรงเก็งกำไรที่กระโดดเป็นครั้งคราว
//     พารามิเตอร์ทั้งหมดปรับตามความถี่อัตโนมัติ (ขยับถี่ขึ้นแต่ครั้งละน้อยลง) ความผันผวนรายวันจึงคงที่ราว 2% ไม่ว่าตั้ง DRIFT_MIN เท่าใด
//     ดึงกลับสู่จุดสมดุลเสมอ (ไม่สะสมเป็นแนวโน้มไร้ขอบเขต) ไม่นิ่งที่ 0% แน่นอน ไม่มีรายงานในช่อง แต่บันทึกในประวัติและช่อง log
//  2) ไม่มีความเคลื่อนไหวในประเทศนาน: เจ้าของ/ผู้แทนไม่โพสต์สถานการณ์ ไม่มีเหตุการณ์ ไม่มีความร่วมมือ
//     - ไม่เกิน 7 วัน ไม่มีผล · เกิน 7 วัน เริ่มอ่อนเป็นระยะ ("กระตุก" เล็กน้อย) · เกิน 30 วัน ตกหนักขึ้น · สะสมสูงสุดราว 55%
//     เมื่อกลับมามีความเคลื่อนไหว การตกจะหยุดและนับใหม่
//  ประหยัดการเขียนฐานข้อมูล: ค่าออฟเซ็ตของทุกสกุลเก็บในแถวเดียว (meta) ตาราง drift_state เขียนเมื่อมีการเปลี่ยนแปลงหรือทุกชั่วโมงเท่านั้น
import { q, sq, E, clamp, getMeta, setMeta, today, sgn } from "./lib.js";
import * as feed from "./feed.js";

export const DRIFT_MIN = Number(E.DRIFT_MIN) || 5;
const DT = DRIFT_MIN / 20;                                  // อัตราส่วนเวลาต่อฐานเดิม 20 นาที ใช้ปรับพารามิเตอร์ให้ผลรายวันคงที่
const SIGMA = (Number(E.DRIFT_SIGMA_PCT) || 0.22) * Math.sqrt(DT);           // แรงสุ่มเฉพาะสกุลเงินต่อครั้ง (ร้อยละ)
const G_SIGMA = (Number(E.DRIFT_GLOBAL_SIGMA_PCT) || 0.16) * Math.sqrt(DT);  // แรงสุ่มของตลาดโลกร่วมต่อครั้ง
const JUMP_P = (Number(E.DRIFT_JUMP_PROB) || 0.006) * DT;  // โอกาสต่อครั้งที่สกุลเงินหนึ่งมีข่าวลือ/แรงเก็งกำไรกระโดด
const SHOCK_P = 0.004 * DT;                                 // โอกาสต่อครั้งที่ตลาดโลกมีข่าวใหญ่
const REVERT = 1 - Math.pow(1 - 0.06, DT);                  // แรงดึงกลับสู่จุดสมดุลของแต่ละสกุลเงินต่อครั้ง
const G_REVERT = 1 - Math.pow(1 - 0.04, DT);                // แรงดึงกลับของตลาดโลกร่วม
const MOVE_CAP = 4.5 * Math.sqrt(DT);                       // การขยับสูงสุดต่อครั้ง (ร้อยละ)
const REGIMES = { calm: 0.7, normal: 1, turbulent: 2.2 };  // ตัวคูณความผันผวนของแต่ละภาวะ
const QUIET_DAYS = Number(E.DECAY_START_DAYS) || 7;
const MAX_DECAY = 0.55;

function gauss() { let u = 0, v = 0; while (!u) u = Math.random(); while (!v) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
const ms = s => new Date(String(s).replace(" ", "T") + (String(s).includes("Z") ? "" : "Z")).getTime();
const hashN = s => { let h = 2166136261; for (const ch of String(s)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); } return (h >>> 0) / 4294967296; };
const betaOf = code => +(0.5 + hashN(code) * 1.1).toFixed(2);           // ความไวต่อตลาดโลกของแต่ละประเทศ 0.5 ถึง 1.6 (คงที่)

// เป้าหมายการอ่อนตัวสะสม (เศษส่วนของมูลค่า) ตามจำนวนวันที่เงียบ
export function decayTarget(days) {
  const s = QUIET_DAYS;
  if (days <= s) return 0;
  if (days <= 30) return 0.08 * Math.pow((days - s) / (30 - s), 1.5);              // 7-30 วัน: ค่อยๆ อ่อน รวมราว 8%
  if (days <= 60) return 0.08 + 0.32 * ((days - 30) / 30);                           // 30-60 วัน: ตกหนักขึ้น ถึงราว 40%
  return MAX_DECAY - 0.15 * Math.exp(-(days - 60) / 30);                             // เกิน 60 วัน: เข้าใกล้ 55% ไม่เกินนั้น
}

// สถานะตลาดโลกร่วม: ระดับ g (ร้อยละ) แนวโน้ม trend (หน่วยต่อ 20 นาที) และภาวะความผันผวน regime
async function loadGlobal() {
  let st; try { st = JSON.parse((await getMeta("mkt_state")) || "null"); } catch { st = null; }
  return st && typeof st.g === "number" ? st : { g: 0, trend: 0, regime: "normal", ticks: 0 };
}
function stepGlobal(st) {
  // ภาวะผันผวนสลับแบบมาร์คอฟ: สงบ <-> ปกติ <-> ผันผวนสูง (ความน่าจะเป็นปรับตามความถี่)
  const r = Math.random();
  if (st.regime === "calm" && r < 0.05 * DT) st.regime = "normal";
  else if (st.regime === "normal") { if (r < 0.03 * DT) st.regime = "turbulent"; else if (r < 0.07 * DT) st.regime = "calm"; }
  else if (st.regime === "turbulent" && r < 0.12 * DT) st.regime = "normal";
  const vol = REGIMES[st.regime];
  st.trend = clamp(st.trend * Math.pow(0.97, DT) + 0.014 * Math.sqrt(DT) * gauss(), -0.28, 0.28);   // แนวโน้มค่อยๆ เปลี่ยน ตลาดขึ้นหรือลงต่อเนื่องเป็นช่วงๆ
  const g0 = st.g;
  let g1 = g0 * (1 - G_REVERT) + st.trend * DT + G_SIGMA * vol * gauss(), shock = 0;
  if (Math.random() < SHOCK_P) { shock = (Math.random() < 0.5 ? -1 : 1) * (1 + Math.random() * 1.5); g1 += shock; }   // ข่าวใหญ่ระดับโลก
  st.g = clamp(g1, -6, 6); st.ticks = (st.ticks || 0) + 1;
  return { dg: st.g - g0, shock, vol };
}
export async function marketMood() {
  const st = await loadGlobal(), up = st.g > 0.8 || st.trend > 0.08, dn = st.g < -0.8 || st.trend < -0.08;
  return { mood: up ? "ตลาดโลกคึกคัก (risk-on)" : dn ? "ตลาดโลกกังวล (risk-off)" : "ตลาดโลกทรงตัว", regime: { calm: "สงบ", normal: "ปกติ", turbulent: "ผันผวนสูง" }[st.regime] || st.regime };
}

// ลบประวัติความผันผวนที่เก่ากว่า 14 วันให้เหลือชั่วโมงละหนึ่งจุด (วันละครั้ง) กันตารางโตเกินไป
async function prune() {
  const day = today();
  if ((await getMeta("drift_prune_day")) === day) return;
  await setMeta("drift_prune_day", day);
  const cond = `detail like '%"drift":true%' and created_at < datetime('now','-14 day')`;
  const [b] = await q(`select count(*) as n from rate_history where ${cond}`);
  await q(`delete from rate_history where ${cond} and id not in (select max(id) from rate_history where ${cond} group by code, strftime('%Y-%m-%d %H', created_at))`);
  const [a] = await q(`select count(*) as n from rate_history where ${cond}`);
  console.log(`[drift] ลดประวัติความผันผวนเก่า: ${b.n} → ${a.n} แถว`);
}

let busy = false;
export async function tick() {
  if (busy) return 0;
  busy = true;
  try {
    const gs = await loadGlobal(), gstep = stepGlobal(gs);
    const hourly = gs.ticks % Math.max(1, Math.round(60 / DRIFT_MIN)) === 0;
    // รอบปกติอ่านเฉพาะตารางสกุลเงินกับ drift_state (เบามาก) · การค้นหาความเคลื่อนไหวล่าสุด (สแกนข้อความ/ผลวิเคราะห์) ทำเพียงชั่วโมงละครั้งเพื่อประหยัดโควตาอ่านของ D1
    const cs = await q(`select c.code,c.owner_id,c.rate,c.created_at, d.offset as off, d.decay as dec, d.last_active as last_active
      from currencies c left join drift_state d on d.code=c.code
      where coalesce(c.kind,'rp')='rp' and c.locked=0 and c.rate>0 and c.code!='USD'`);
    const actMap = new Map();
    if (hourly || cs.some(c => !c.last_active)) {
      for (const r of await q(`select c.code,
        (select max(e.created_at) from events e where c.owner_id is not null and (e.author_id=c.owner_id or e.author_id in (select user_id from representatives r where r.code=c.code))) as msg_at,
        (select max(a.decided_at) from awb_events a where a.code=c.code and a.status='accepted') as ev_at,
        (select max(p.decided_at) from coop_proposals p where p.status='accepted' and (p.proposer_code=c.code or p.target_code=c.code)) as coop_at,
        (select max(r.started_at) from analysis_log l join analysis_runs r on r.id=l.run_id where l.code=c.code and l.change_pct!=0 and l.factors like '%"direct":true%') as an_at
        from currencies c where coalesce(c.kind,'rp')='rp' and c.locked=0 and c.rate>0 and c.code!='USD'`)) actMap.set(r.code, r);
    }
    let offs; try { offs = JSON.parse((await getMeta("drift_off")) || "{}"); } catch { offs = {}; }
    const st = []; let n = 0, top = null, sumAbs = 0;
    for (const c of cs) {
      // เวลาที่มีความเคลื่อนไหวล่าสุด (เก็บค่ามากสุดไว้ถาวร เพราะข้อความเก่าถูกลบตามรอบ)
      const ac = actMap.get(c.code) || {};
      const act = Math.max(...[c.last_active, ac.msg_at, ac.ev_at, ac.coop_at, ac.an_at, c.created_at].filter(Boolean).map(ms));
      const lastActive = new Date(act).toISOString().replace("T", " ").slice(0, 19);
      const idle = (Date.now() - act) / 86400000;
      // 1) ความผันผวนตามตลาดโลก = ตลาดโลกร่วม × beta + แรงสุ่มเฉพาะสกุลเงิน + ข่าวลือกระโดด
      const off0 = Number.isFinite(offs[c.code]) ? offs[c.code] : Number(c.off) || 0, beta = betaOf(c.code);
      let off1 = off0 * (1 - REVERT) + gauss() * SIGMA * gstep.vol, jump = 0;
      if (Math.random() < JUMP_P) { jump = (Math.random() < 0.5 ? -1 : 1) * (1.5 + Math.random() * 2.5); off1 += jump; }
      let d = beta * gstep.dg + (off1 - off0);
      if (Math.abs(d) < 0.01) { d = d >= 0 ? 0.01 : -0.01; off1 += d; }                      // ไม่นิ่งสนิท
      d = clamp(d, -MOVE_CAP, MOVE_CAP);
      // 2) การอ่อนตัวจากความเงียบ (เฉพาะสกุลเงินที่มีเจ้าของ)
      let dec = Number(c.dec) || 0, drop = 0;
      if (c.owner_id) {
        const tgt = decayTarget(idle);
        if (tgt < dec) dec = tgt;                                                          // กลับมามีความเคลื่อนไหว: นับใหม่ ไม่ฟื้นค่าที่เสียไปแล้ว
        else if (tgt > dec) {
          const chance = (idle < 30 ? 0.22 : 0.5) * DT, maxStep = (idle < 30 ? 0.004 : 0.015) * Math.sqrt(DT);   // ช่วงแรก "กระตุก" เล็กน้อยเป็นระยะ ช่วงหลังตกถี่และแรงขึ้น
          if (Math.random() < chance) { drop = Math.min(tgt - dec, maxStep * (0.5 + Math.random() * 0.5)); dec += drop; }
        }
      }
      const mul = (1 + d / 100) * (1 - drop);
      const C = sq(c.code);
      const why = drop > 0 ? `ไม่มีความเคลื่อนไหวในประเทศมาแล้ว ${Math.floor(idle)} วัน ค่าเงินอ่อนตัวลงตามกลไกตลาด (สะสม ${(dec * 100).toFixed(1)}%)`
        : jump ? `แรงเก็งกำไรหรือข่าวลือเฉพาะสกุลเงิน ${jump > 0 ? "หนุน" : "กดดัน"}ค่าเงิน`
        : gstep.shock ? `ตลาดโลกเปลี่ยนภาวะอย่างรวดเร็ว (${gstep.shock > 0 ? "risk-on" : "risk-off"}) ส่งผลต่อทุกประเทศตามความไวของแต่ละประเทศ`
        : "ความผันผวนตามตลาดโลกและกลไกตลาดตามปกติ";
      st.push(`update currencies set rate=cast(printf('%.8g', rate*${mul}) as real) where code=${C} and rate>0 and locked=0;`,
        `insert into rate_history (code,rate,forecast,reason,detail) select code,rate,rate,${sq(why)},${sq(JSON.stringify({ drift: true, step_pct: +((mul - 1) * 100).toFixed(3), idle_days: +idle.toFixed(1), decay: +dec.toFixed(4), beta, global_step: +gstep.dg.toFixed(3), regime: gs.regime }))} from currencies where code=${C};`);
      if (drop > 0 || dec !== (Number(c.dec) || 0) || !c.last_active || hourly)                // เขียน drift_state เมื่อมีการเปลี่ยนแปลงหรือทุกชั่วโมงเท่านั้น
        st.push(`insert or replace into drift_state (code,offset,decay,last_active,updated_at) values (${C},${+off1.toFixed(5)},${+dec.toFixed(5)},${sq(lastActive)},datetime('now'));`);
      offs[c.code] = +off1.toFixed(5);
      const stepPct = (mul - 1) * 100; sumAbs += Math.abs(stepPct); if (!top || Math.abs(stepPct) > Math.abs(top.p)) top = { code: c.code, p: stepPct };
      n++;
    }
    for (let k = 0; k < st.length; k += 150) await q(st.slice(k, k + 150).join("\n"));
    await setMeta("mkt_state", JSON.stringify(gs)); await setMeta("drift_off", JSON.stringify(offs));
    if (n) {
      feed.refreshBoard();
      console.log(`[drift] ${n} สกุลเงิน · ภาวะ ${gs.regime} · ตลาดโลก ${sgn(gstep.dg)}${gstep.shock ? " (ข่าวใหญ่)" : ""} · ขยับเฉลี่ย ${(sumAbs / n).toFixed(2)}% · มากสุด ${top.code} ${sgn(top.p)}`);
    }
    if (hourly) await prune().catch(e => console.error("drift.prune:", e.message));
    return n;
  } catch (e) { console.error("drift.tick:", e.message); return 0; }
  finally { busy = false; }
}

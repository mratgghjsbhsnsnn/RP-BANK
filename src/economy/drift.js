// ความเคลื่อนไหวระหว่างรอบวิเคราะห์: จำลองราคาตลาดโลกก่อนมีการวิเคราะห์จริง และการอ่อนตัวเมื่อเงียบนาน
//  1) ความผันผวนตามตลาดโลก: ทุก 20 นาที ค่าเงินทุกประเทศขยับตาม "ปัจจัยตลาดโลกร่วม" (ภาวะ risk-on/risk-off ที่มีแนวโน้มต่อเนื่อง
//     และช่วงผันผวนสูง/ต่ำสลับกัน) คูณความไวของแต่ละประเทศ (beta) รวมกับแรงสุ่มเฉพาะสกุลเงิน และข่าวลือ/แรงเก็งกำไรที่กระโดดเป็นครั้งคราว
//     เพิ่มแรงแกว่งจากค่าเดิมประมาณ 1.6 เท่า เพื่อให้การเปลี่ยนแปลงแต่ละจุดบนกราฟเห็นได้ชัดขึ้น
//     ยังคงดึงกลับสู่จุดสมดุล ไม่สะสมเป็นแนวโน้มไร้ขอบเขต และบันทึกในประวัติ/ช่อง log โดยไม่รายงานในช่องประกาศ
//  2) ไม่มีความเคลื่อนไหวในประเทศนาน: เริ่มลดหลัง 7 วัน และอัตราลดต่อรอบจะเร่งขึ้นตามระยะเวลาที่เงียบ
//     อัตราตั้งต้น 0.03%/รอบ → 0.5%/รอบเมื่อเงียบ 30 วัน → 1%/รอบเมื่อเงียบ 60 วัน
//     ยังถูกจำกัดด้วยเป้าหมายการอ่อนตัวสะสมแบบค่อยเป็นค่อยไปและเพดานรวม 55%; เมื่อกลับมามีความเคลื่อนไหวจะหยุดลด
//  ประหยัดการเขียนฐานข้อมูล: ค่าออฟเซ็ตของทุกสกุลเก็บในแถวเดียว (meta) ตาราง drift_state เขียนเมื่อมีการเปลี่ยนแปลงหรือทุกชั่วโมงเท่านั้น
import { q, sq, E, clamp, getMeta, setMeta, today, sgn, liteMode, REGION } from "../core/lib.js";
import * as feed from "../features/feed.js";
import { inactivityStepPct, decayTarget } from "./inactivity-decay.js";
import { stintMap, idleDaysAdjusted, restingNow, frozenCodesNow } from "../core/rest.js";
import { taperStepPct } from "./fx-taper.js";
export { inactivityStepPct, decayTarget } from "./inactivity-decay.js";

export const DRIFT_MIN = 20;                                 // กำหนดรอบคงที่ 20 นาที ไม่ให้ค่า env เดิม 5 นาที override กลับมา
const DT = DRIFT_MIN / 20;                                  // ฐานการคำนวณ 20 นาที
const SIGMA = (Number(E.DRIFT_SIGMA_PCT) || 0.22) * 1.6 * Math.sqrt(DT);    // แรงสุ่มเฉพาะสกุลเงิน เพิ่มประมาณ 1.6 เท่า
const G_SIGMA = (Number(E.DRIFT_GLOBAL_SIGMA_PCT) || 0.16) * 1.625 * Math.sqrt(DT); // แรงสุ่มของตลาดโลกร่วม เพิ่มประมาณ 1.6 เท่า
const JUMP_P = (Number(E.DRIFT_JUMP_PROB) || 0.006) * 1.5 * DT;             // เพิ่มโอกาสข่าวลือ/แรงเก็งกำไรกระโดด 50%
const SHOCK_P = 0.006 * DT;                                  // โอกาสต่อครั้งที่ตลาดโลกมีข่าวใหญ่ เพิ่มจาก 0.004
const REVERT = 1 - Math.pow(1 - 0.06, DT);                   // แรงดึงกลับสู่จุดสมดุลของแต่ละสกุลเงินต่อครั้ง
const G_REVERT = 1 - Math.pow(1 - 0.04, DT);                 // แรงดึงกลับของตลาดโลกร่วม
const MOVE_CAP = 6.0 * Math.sqrt(DT);                        // จำกัดการขยับไม่เกิน 6% ต่อรอบ
const REGIMES = { calm: 0.7, normal: 1, turbulent: 2.2 };  // ตัวคูณความผันผวนของแต่ละภาวะ
const QUIET_DAYS = Number(E.DECAY_START_DAYS) || 7;
const MAX_DECAY = 0.55;
// เหตุผลที่ใช้แสดงเมื่อค่าเงินขยับลงจากระบบลับ: ต้องเหมือนความผันผวนตลาดทั่วไป ไม่มีร่องรอยของระบบ
const NEUTRAL_DOWN = ["แรงขายทำกำไรหลังการแข็งค่าที่ผ่านมา", "ผู้ลงทุนปรับสถานะตามความเชื่อมั่นของตลาด", "ปรับฐานตามภาวะตลาดและความคาดหวังของนักลงทุน", "ตลาดทบทวนมูลค่าตามปัจจัยพื้นฐานล่าสุด", "ความผันผวนตามตลาดโลกและกลไกตลาดตามปกติ"];

// ปัจจัยตลาดระดับภูมิภาค: ประเทศในภูมิภาคเดียวกันขยับไปทางเดียวกันมากขึ้น และตลาดโลกร่วมถูกลดทอนเมื่อสวนทางกับภูมิภาค (ข้ามภูมิภาคผลน้อยลง)
const regionG = new Map();
function regionShock(code, gs, gstep) {
  const r = REGION.map.get(String(code).toUpperCase());
  if (r == null) return 0;
  if (!regionG.has(r) || regionG.get(r).tick !== gs.ticks) regionG.set(r, { tick: gs.ticks, v: gauss() * G_SIGMA * 0.8 * gstep.vol });
  return regionG.get(r).v - (1 - REGION.cross) * 0.25 * gstep.dg;
}
function gauss() { let u = 0, v = 0; while (!u) u = Math.random(); while (!v) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
const ms = s => new Date(String(s).replace(" ", "T") + (String(s).includes("Z") ? "" : "Z")).getTime();
const hashN = s => { let h = 2166136261; for (const ch of String(s)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); } return (h >>> 0) / 4294967296; };
const betaOf = code => +(0.5 + hashN(code) * 1.1).toFixed(2);           // ความไวต่อตลาดโลกของแต่ละประเทศ 0.5 ถึง 1.6 (คงที่)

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
  st.trend = clamp(st.trend * Math.pow(0.97, DT) + 0.02 * Math.sqrt(DT) * gauss(), -0.36, 0.36);   // แนวโน้มค่อยๆ เปลี่ยน ตลาดขึ้นหรือลงต่อเนื่องเป็นช่วงๆ
  const g0 = st.g;
  let g1 = g0 * (1 - G_REVERT) + st.trend * DT + G_SIGMA * vol * gauss(), shock = 0;
  if (Math.random() < SHOCK_P) { shock = (Math.random() < 0.5 ? -1 : 1) * (1.5 + Math.random() * 2); g1 += shock; } // ข่าวใหญ่ระดับโลก: แรงขึ้น
  st.g = clamp(g1, -6, 6); st.ticks = (st.ticks || 0) + 1;
  return { dg: st.g - g0, shock, vol };
}
export async function marketMood() {
  const st = await loadGlobal(), up = st.g > 0.8 || st.trend > 0.08, dn = st.g < -0.8 || st.trend < -0.08;
  return { mood: up ? "ตลาดโลกคึกคัก (risk-on)" : dn ? "ตลาดโลกกังวล (risk-off)" : "ตลาดโลกทรงตัว", regime: { calm: "สงบ", normal: "ปกติ", turbulent: "ผันผวนสูง" }[st.regime] || st.regime };
}

// ลบประวัติความผันผวนที่เก่ากว่า 14 วันให้เหลือชั่วโมงละหนึ่งจุด (วันละครั้ง) กันตารางโตเกินไป
// ประหยัดโควตา D1: สแกนเฉพาะช่วงอายุ 14-16 วัน (ช่วงที่เพิ่งเข้าเกณฑ์) ไม่สแกนทั้งตาราง ไม่นับแถวก่อน/หลัง · ครั้งแรกหลังอัปเกรดล้างย้อนหลังทั้งหมดหนึ่งรอบ
async function prune() {
  const day = today();
  if ((await getMeta("drift_prune_day")) === day) return;
  await setMeta("drift_prune_day", day);
  const first = (await getMeta("drift_prune_v2")) !== "1";
  const lo = first ? "2000-01-01 00:00:00" : "datetime('now','-16 day')";
  const win = `detail like '%"drift":true%' and created_at < datetime('now','-14 day') and created_at >= ${first ? sq(lo) : lo}`;
  await q(`delete from rate_history where ${win} and id not in (select max(id) from rate_history where ${win} group by code, strftime('%Y-%m-%d %H', created_at))`);
  if (first) await setMeta("drift_prune_v2", "1");
  console.log(`[drift] ล้างประวัติความผันผวนเก่า${first ? " (ครั้งแรกทั้งหมด)" : ""}`);
}

let busy = false;
export async function tick() {
  if (busy) return 0;
  busy = true;
  try {
    const gs = await loadGlobal(), gstep = stepGlobal(gs);
    if (liteMode() && gs.ticks % 2 === 1 && gs.ticks % Math.max(1, Math.round(60 / DRIFT_MIN)) !== 0) { await setMeta("mkt_state", JSON.stringify(gs)); return 0; }   // โควตา D1 ใกล้หมด: ข้ามความผันผวนรอบคี่ (ยังเดินสถานะตลาดโลกต่อ)
    const hourly = gs.ticks % Math.max(1, Math.round(60 / DRIFT_MIN)) === 0;
    // รอบปกติอ่านเฉพาะตารางสกุลเงินกับ drift_state (เบามาก) · การค้นหาความเคลื่อนไหวล่าสุด (สแกนข้อความ/ผลวิเคราะห์) ทำเพียงชั่วโมงละครั้งเพื่อประหยัดโควตาอ่านของ D1
    const restingOwners = await restingNow();
    const frozenCodes = await frozenCodesNow();
    const cs = (await q(`select c.code,c.owner_id,c.rate,c.created_at, d.offset as off, d.decay as dec, d.last_active as last_active
      from currencies c left join drift_state d on d.code=c.code
      where coalesce(c.kind,'rp')='rp' and c.locked=0 and c.rate>0 and c.code!='USD'`))
      .filter(c => !restingOwners.has(c.owner_id) && !frozenCodes.has(String(c.code).toUpperCase()));
    const actMap = new Map();
    if (hourly || cs.some(c => !c.last_active)) {
      // อ่านเฉพาะสิ่งที่เกิดหลังเวลาเคลื่อนไหวล่าสุดที่บันทึกไว้ (last_active เก็บถาวรอยู่แล้ว) และข้อความใหม่เฉพาะช่วงตั้งแต่รอบที่แล้ว
      // เดิมสแกนตาราง events/analysis_log ทั้งตารางต่อสกุลเงินทุกชั่วโมง ซึ่งโตตามจำนวนสกุลเงิน × ข้อมูล
      const evFrom = Number(await getMeta("drift_ev_id")) || 0;
      const [mx] = await q("select coalesce(max(id),0) as m from events");
      const lastMsg = new Map();
      for (const r of await q("select author_id, max(created_at) as t from events where id>? and author_id is not null group by author_id", [evFrom < mx.m ? evFrom : 0])) lastMsg.set(r.author_id, r.t);
      await setMeta("drift_ev_id", String(mx.m));
      const reps = new Map();
      for (const r of await q("select user_id,code from representatives")) (reps.get(r.code) || reps.set(r.code, []).get(r.code)).push(r.user_id);
      for (const r of await q(`select c.code,
        (select max(a.decided_at) from awb_events a where a.code=c.code and a.status='accepted' and a.decided_at > coalesce(d.last_active,'2000-01-01')) as ev_at,
        (select max(p.decided_at) from coop_proposals p where p.status='accepted' and (p.proposer_code=c.code or p.target_code=c.code) and p.decided_at > coalesce(d.last_active,'2000-01-01')) as coop_at,
        (select max(r.started_at) from analysis_log l join analysis_runs r on r.id=l.run_id where l.code=c.code and l.run_id>coalesce((select max(id) from analysis_runs where started_at <= coalesce(d.last_active,'2000-01-01')),0) and l.change_pct!=0 and l.factors like '%"direct":true%') as an_at
        from currencies c left join drift_state d on d.code=c.code
        where coalesce(c.kind,'rp')='rp' and c.locked=0 and c.rate>0 and c.code!='USD'
          and not exists (select 1 from rest_stints x where (x.currency_code=c.code or (x.currency_code is null and x.user_id=c.owner_id))
            and x.started_at<=datetime('now') and x.ends_at>datetime('now')
            and (x.ended_at is null or x.ended_at>datetime('now')))`)) {
        const own = cs.find(c => c.code === r.code)?.owner_id;
        const ids = [own, ...(reps.get(r.code) || [])].filter(Boolean);
        const msg = ids.map(id => lastMsg.get(id)).filter(Boolean).sort().pop() || null;
        actMap.set(r.code, { ...r, msg_at: msg });
      }
    }
    const rests = await stintMap().catch(() => new Map());           // ช่วงพักโรล: ตัดออกจากวันที่เงียบ
    let offs; try { offs = JSON.parse((await getMeta("drift_off")) || "{}"); } catch { offs = {}; }
    const st = []; const taperLog = []; let n = 0, top = null, sumAbs = 0;
    for (const c of cs) {
      // เวลาที่มีความเคลื่อนไหวล่าสุด (เก็บค่ามากสุดไว้ถาวร เพราะข้อความเก่าถูกลบตามรอบ)
      const ac = actMap.get(c.code) || {};
      const act = Math.max(...[c.last_active, ac.msg_at, ac.ev_at, ac.coop_at, ac.an_at, c.created_at].filter(Boolean).map(ms));
      const lastActive = new Date(act).toISOString().replace("T", " ").slice(0, 19);
      const idle = idleDaysAdjusted(act, Date.now(), rests.get(c.owner_id));
      // 1) ความผันผวนตามตลาดโลก = ตลาดโลกร่วม × beta + แรงสุ่มเฉพาะสกุลเงิน + ข่าวลือกระโดด
      const off0 = Number.isFinite(offs[c.code]) ? offs[c.code] : Number(c.off) || 0, beta = betaOf(c.code);
      let off1 = off0 * (1 - REVERT) + gauss() * SIGMA * gstep.vol, jump = 0;
      if (Math.random() < JUMP_P) { jump = (Math.random() < 0.5 ? -1 : 1) * (2 + Math.random() * 3); off1 += jump; }
      const rs = REGION.on ? regionShock(c.code, gs, gstep) : 0;
      let d = beta * gstep.dg + rs + (off1 - off0);
      if (Math.abs(d) < 0.01) { d = d >= 0 ? 0.01 : -0.01; off1 += d; }                      // ไม่นิ่งสนิท
      d = clamp(d, -MOVE_CAP, MOVE_CAP);
      // 2) การอ่อนตัวจากความเงียบ (เฉพาะสกุลเงินที่มีเจ้าของ)
      let dec = Number(c.dec) || 0, drop = 0;
      if (c.owner_id) {
        const tgt = decayTarget(idle);
        if (tgt < dec) dec = tgt;                                                          // กลับมามีความเคลื่อนไหว: นับใหม่ ไม่ฟื้นค่าที่เสียไปแล้ว
        else if (tgt > dec) {
          // ลดทุก tick อย่างต่อเนื่อง แทนการสุ่มที่ทำให้บางประเทศแทบไม่ขยับ
          // inactivityStepPct เป็นเปอร์เซ็นต์ต่อรอบ; dec/tgt เก็บเป็นสัดส่วน จึงหาร 100 ก่อนใช้
          drop = Math.min(tgt - dec, inactivityStepPct(idle) / 100);
          dec += drop;
        }
      }
      // 3) ระบบลับ: ค่าเงินสูงเกินระดับสมดุล ถูกดึงลงทีละน้อยแฝงในความผันผวนปกติ ใช้เวลาหลายวัน ไม่แจ้งผู้เล่น (บันทึกเฉพาะล็อกระบบ/econ_log)
      const taper = c.owner_id ? taperStepPct(Number(c.rate)) : 0;
      if (taper > 0) { taperLog.push({ code: c.code, rate: Number(c.rate), taper }); d = clamp(d - taper, -MOVE_CAP, MOVE_CAP); }
      const mul = (1 + d / 100) * (1 - drop);
      const C = sq(c.code);
      const why = drop > 0 ? `ไม่มีความเคลื่อนไหวในประเทศมาแล้ว ${Math.floor(idle)} วัน ค่าเงินอ่อนตัวลงตามกลไกตลาด (สะสม ${(dec * 100).toFixed(1)}%)`
        : jump ? `แรงเก็งกำไรหรือข่าวลือเฉพาะสกุลเงิน ${jump > 0 ? "หนุน" : "กดดัน"}ค่าเงิน`
        : gstep.shock ? `ตลาดโลกเปลี่ยนภาวะอย่างรวดเร็ว (${gstep.shock > 0 ? "risk-on" : "risk-off"}) ส่งผลต่อทุกประเทศตามความไวของแต่ละประเทศ`
        : taper > 0 && d < 0 ? NEUTRAL_DOWN[Math.floor(Math.random() * NEUTRAL_DOWN.length)]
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
    // ล็อกระบบลับ: ลง console และ econ_log รายชั่วโมงต่อสกุลเงิน (ไม่โพสต์ Discord ไม่ใส่ในเหตุผลที่ผู้เล่นเห็น)
    if (taperLog.length) {
      console.log(`[drift] taper ลับ ${taperLog.length} สกุล: ${taperLog.slice(0, 8).map(t => `${t.code}@${t.rate.toFixed(2)} -${t.taper.toFixed(3)}%`).join(", ")}${taperLog.length > 8 ? " ..." : ""}`);
      if (hourly) for (const t of taperLog) await q("insert into econ_log (code,kind,amount,detail) values (?,?,?,?)", [t.code, "fx_taper", t.taper, `ระบบลับดึงค่าเงินสูงเกินสมดุล rate=${t.rate.toFixed(4)} step=-${t.taper.toFixed(4)}%/tick`]).catch(() => {});
    }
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

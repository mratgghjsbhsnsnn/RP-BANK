// วิกฤตฟองสบู่ (bubble-crisis) v5.3
// ฟองสบู่แตกแล้ว (จาก bubblewatch / เหตุการณ์ events.js / แรงกดดัน pressure.js) ค่าเงินจะ "ลดลงเรื่อยๆ จนกว่ารัฐจะมีนโยบายแก้ไข"
// ถ้ารัฐนิ่งเฉย เงินเฟ้อพุ่งขั้นสุด ค่าเงินเกือบเป็นศูนย์ · นโยบายแก้ไขวัดจากการใช้คำสั่งเศรษฐกิจจริง (ดอกเบี้ย งบประมาณ หยุดพิมพ์เงิน กู้เพื่อฟื้นฟู)
// ทุกก้าวเขียนลงบันทึกกราฟ (rate_history) พร้อมเหตุผล · ไม่มีการแจ้งเตือนระหว่างทาง
import { q, sq, clamp, sleep } from "./lib.js";
import { RULES } from "./rules.js";
import * as economy from "./economy.js";
import * as region from "./region.js";

const B = RULES.bubblewatch, C = B.crisis, EC = RULES.economy;

export const CRISIS_CHART = "ฟองสบู่แตก: ค่าเงินจะลดลงเรื่อยๆ จนกว่ารัฐจะมีนโยบายแก้ไข อาจเกิดเงินเฟ้อขั้นสุดจนค่าเงินเกือบเป็นศูนย์";
export const CRISIS_TAIL = "ค่าเงินจะลดลงเรื่อยๆ จนกว่ารัฐจะมีนโยบายแก้ไข อาจเกิดเงินเฟ้อขั้นสุดจนค่าเงินเกือบเป็นศูนย์";
export const CRISIS_PUBLIC = "ค่าเงินจะลดลงเรื่อยๆ ต่อเนื่องจนกว่ารัฐจะมีนโยบายแก้ไข (เช่น ขึ้นดอกเบี้ยนโยบาย รัดเข็มขัดงบประมาณ หยุดพิมพ์เงิน กู้เพื่อฟื้นฟู) หากปล่อยไว้ เงินเฟ้ออาจพุ่งขั้นสุดจนค่าเงินเกือบเป็นศูนย์";

const hist = (code, reason, detail) => q("insert into rate_history (code,rate,forecast,reason,detail) select code,rate,rate,?,? from currencies where code=?",
  [reason, JSON.stringify(detail || { bubble: true }), code]);

export const activeCodes = async () => new Set((await q("select code from bubble_crisis where status='active'")).map(r => r.code));
export const isActive = async code => (await q("select 1 as x from bubble_crisis where code=? and status='active'", [String(code).toUpperCase()])).length > 0;

// เริ่มวิกฤต (ถ้ามีวิกฤตที่ยังเดินอยู่ ไม่รีเซ็ตเวลา)
export async function startCrisis(code, source, { startRate } = {}) {
  code = String(code).toUpperCase();
  if (await isActive(code)) return false;
  const e = await economy.loadEco(code).catch(() => null);
  await q("insert or replace into bubble_crisis (code,status,source,start_rate,started_at,last_step_at,steps,start_policy_rate,start_tax,start_spend,ok_streak,score) values (?,?,?,?,datetime('now'),null,0,?,?,?,0,0)",
    [code, "active", source || "", Number(startRate) || 0, e?.policy_rate ?? null, e?.tax ?? null, e?.spend ?? null]);
  return true;
}

// ประเมินนโยบายของรัฐ: นับเฉพาะ "การลงมือทำ" นับแต่เริ่มวิกฤต → คะแนน 0–3 (ดอกเบี้ย / รัดเข็มขัดงบ / กู้เพื่อฟื้นฟู)
// การพิมพ์เงินช่วงล่าสุดทำให้นโยบายไม่ได้ผล (หักคะแนนและไม่ถือว่าแก้ไขแล้ว)
async function policyScore(cr, e) {
  const need = {};
  const rateTarget = Math.min(EC.maxRate, Math.max((Number(cr.start_policy_rate) || 0) + C.rateMargin, C.rateInflShare * (Number(e.infl) || 0)));
  need.rate = Number(e.policy_rate) >= rateTarget - 1e-9 && Number(e.policy_rate) > (Number(cr.start_policy_rate) || 0);
  const startDef = (Number(cr.start_spend) || 0) - (Number(cr.start_tax) || 0);
  need.fiscal = (Number(e.spend) - Number(e.tax)) <= startDef - C.fiscalImprove;
  const rec = (await q("select count(*) as n from econ_log where code=? and kind in ('borrow','borrow_awb') and detail like '%recovery%' and created_at>=?", [cr.code, cr.started_at]))[0];
  need.recovery = Number(rec?.n) > 0;
  let score = Object.values(need).filter(Boolean).length;
  const pr = (await q("select coalesce(sum(amount),0) as s from econ_log where code=? and kind in ('print','forced_print') and created_at>=datetime('now', ?)", [cr.code, `-${C.printLookbackH} hour`]))[0];
  const printing = Number(pr?.s) > 0;
  if (printing) score = Math.max(0, score - 1);
  return { score, need, printing };
}

async function resolve(code, by, note, reason) {
  await q("update bubble_crisis set status='resolved', resolved_at=datetime('now'), resolved_by=?, note=? where code=? and status='active'", [String(by || "policy"), String(note || "").slice(0, 300), code]);
  await hist(code, reason || "นโยบายแก้ไขของรัฐเริ่มได้ผล วิกฤตฟองสบู่คลี่คลาย ค่าเงินหยุดร่วง", { bubble: true, resolved: true });
}
export const resolveCrisis = async (code, by, note) => {
  code = String(code).toUpperCase();
  if (!(await isActive(code))) return false;
  await resolve(code, by, note, "วิกฤตฟองสบู่คลี่คลาย ค่าเงินหยุดร่วง");
  return true;
};

async function step(cr) {
  const code = cr.code;
  const cur = (await q("select code,rate,locked from currencies where code=?", [code]))[0];
  if (!cur) { await resolve(code, "system", "ไม่พบสกุลเงิน"); return; }
  const e = await economy.loadEco(code).catch(() => null);
  let score = 0, streak = 0;
  if (e) {
    const ps = await policyScore(cr, e);
    score = ps.score;
    streak = score >= C.policyNeed && !ps.printing ? Number(cr.ok_streak || 0) + 1 : 0;
    if (streak >= C.streakNeed) { await resolve(code, "policy", `นโยบายครบ ${score} ข้อ ต่อเนื่อง ${streak} รอบ`); return; }
  } else if ((Date.now() - new Date(cr.started_at + "Z").getTime()) / 86400e3 >= C.noProfileMaxDays) {
    await resolve(code, "system", "ไม่มีข้อมูลเศรษฐกิจ คลี่คลายตามเวลา"); return;
  }
  const n = Number(cr.steps) || 0;
  if (Number(cur.locked) === 0 && Number(cur.rate) > 0) {
    const floor = Math.max(Number(cr.start_rate) * C.floorFrac, 1e-6);
    const d = clamp(C.baseDeclinePct * Math.pow(C.growth, n), C.baseDeclinePct, C.maxDeclinePct) * clamp(1 - 0.3 * score, 0.3, 1);
    const newRate = Math.max(Number(cur.rate) * (1 - d / 100), floor);
    if (newRate < Number(cur.rate)) {
      await q("update currencies set rate=? where code=? and locked=0", [+newRate.toPrecision(8), code]);
      await hist(code, `วิกฤตฟองสบู่ต่อเนื่อง วันที่ ${n + 1}: รัฐยังไม่มีนโยบายแก้ไขที่ได้ผล ค่าเงินร่วงต่อ ${d.toFixed(1)}%${score ? " (นโยบายเริ่มได้ผลบางส่วน ร่วงช้าลง)" : ""}`, { bubble: true, step: n + 1, decline_pct: +d.toFixed(2), policy_score: score });
    }
  }
  if (e) {   // เงินเฟ้อพุ่ง ความมั่นคงลด ตามระบบเศรษฐกิจจริง (นโยบายที่เริ่มได้ผลชะลอแรงเฟ้อ)
    const add = (C.inflAddBase + C.inflAddPerDay * n) * clamp(1 - 0.3 * score, 0.1, 1);
    await q("update economies set infl=min(?,coalesce(infl,0)+?), stab=max(5,coalesce(stab,50)-?) where code=?", [C.inflCap, +add.toFixed(3), C.stabDrop * clamp(1 - 0.3 * score, 0.1, 1), code]);
    await economy.shock(code, C.shockImpact, "market");
  }
  await q("update bubble_crisis set steps=steps+1, last_step_at=datetime('now'), score=?, ok_streak=? where code=?", [score, streak, code]);
}

// เรียกทุกรอบของ bubblewatch.tick (15 นาที): ก้าวใหม่เมื่อครบ stepHours
export async function tickCrises() {
  const due = await q("select * from bubble_crisis where status='active' and coalesce(last_step_at, started_at) <= datetime('now', ?) order by code", [`-${C.stepHours} hour`]);
  for (const cr of due) { try { await step(cr); } catch (e) { console.error("bubble-crisis:", cr.code, e.message); } }
  return due.length;
}

export const crisisList = () => q("select * from bubble_crisis order by (status='active') desc, started_at desc limit 20");

// ฟองสบู่แตกส่งผลทุกสกุลเงินทุกประเทศ: ช็อกเศรษฐกิจ + ค่าเงินปรับลงเล็กน้อย บันทึกลงกราฟของทุกสกุล
// ประเทศภูมิภาคเดียวกันโดนเต็มแรง ประเทศอื่นโดนตาม worldFactor · สกุลที่ล็อกโดนช็อกเศรษฐกิจแต่ไม่ถูกแตะค่าเงิน
const between = (a, b) => a + Math.random() * (b - a);
const lit = n => Number(n).toPrecision(10);
export async function spreadBubble(origin) {
  origin = String(origin).toUpperCase();
  const rows = await q("select code,rate,locked from currencies where coalesce(kind,'rp')='rp' and code!='USD' and code!=?", [origin]);
  let near = new Set(); try { near = new Set(region.peersOf(origin)); } catch { /* ไม่มีข้อมูลภูมิภาค = ทุกประเทศโดนแบบเท่ากัน */ }
  const reason = sq(`ผลกระทบแพร่จากฟองสบู่แตกของ ${origin} (ทุกประเทศได้รับผลกระทบ)`);
  const st = [], touched = [];
  for (const r of rows) {
    const f = near.has(r.code) ? 1 : B.worldFactor;
    const shock = between(B.peerShockLo, B.peerShockHi) * f;
    const v = clamp(shock * 0.4, -6, 6);                      // เท่ากับ economy.shock
    st.push(`update economies set shock=max(-8,min(8,shock+${lit(v)})) where code=${sq(r.code)};`);
    st.push(`insert into econ_log (code,kind,amount,detail) values (${sq(r.code)},'bubble_contagion',${lit(shock)},${sq("ผลแพร่จาก " + origin)});`);
    if (Number(r.locked) === 0 && Number(r.rate) > 0) {
      const cut = between(0.01, B.peerRateCut) * f;
      st.push(`update currencies set rate=cast(printf('%.8g', rate*${lit(1 - cut)}) as real) where code=${sq(r.code)} and locked=0 and rate>0;`);
      st.push(`insert into rate_history (code,rate,forecast,reason,detail) select code,rate,rate,${reason},${sq(JSON.stringify({ bubble: true, spread_from: origin, near: near.has(r.code) }))} from currencies where code=${sq(r.code)};`);
    }
    touched.push(r.code);
  }
  for (let k = 0; k < st.length; k += 40) { await q(st.slice(k, k + 40).join("\n")); await sleep(120); }
  return touched;
}

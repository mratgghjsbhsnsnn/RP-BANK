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
  await q("insert into bubble_crisis (code,status,source,start_rate,started_at,last_step_at,steps,start_policy_rate,start_tax,start_spend,ok_streak,score) values (?,?,?,?,datetime('now'),null,0,?,?,?,0,0) on conflict(code) do update set status='active',source=excluded.source,start_rate=excluded.start_rate,started_at=datetime('now'),last_step_at=null,steps=0,start_policy_rate=excluded.start_policy_rate,start_tax=excluded.start_tax,start_spend=excluded.start_spend,ok_streak=0,score=0",
    [code, "active", source || "", Number(startRate) || 0, e?.policy_rate ?? null, e?.tax ?? null, e?.spend ?? null]);
  return true;
}

// ใช้เฉพาะการไล่ซ่อมเหตุการณ์ย้อนหลัง: หากประเทศมีมาตรการที่เห็นผลอยู่แล้ว จะไม่เปิดวิกฤตซ้ำ
async function alreadyHasRemedy(code, e) {
  if (!e) return false;
  const infl = Math.max(0, Number(e.infl) || 0);
  const rateTarget = Math.min(EC.maxRate, Math.max(5, C.rateInflShare * infl));
  const monetary = Number(e.policy_rate) >= rateTarget;
  const fiscal = Number(e.spend) <= Number(e.tax);
  const recovery = Number((await q("select count(*) as n from econ_log where code=? and kind in ('borrow','borrow_awb') and detail like '%recovery%' and created_at>=datetime('now','-30 day')", [code]))[0]?.n) > 0;
  return [monetary, fiscal, recovery].filter(Boolean).length >= C.policyNeed;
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
  const contagion = String(cr.source || "").startsWith("contagion:");
  const baseDecline = contagion ? C.contagionBaseDeclinePct : C.baseDeclinePct;
  const growth = contagion ? C.contagionGrowth : C.growth;
  const maxDecline = contagion ? C.contagionMaxDeclinePct : C.maxDeclinePct;
  if (Number(cur.locked) === 0 && Number(cur.rate) > 0) {
    const floor = Math.max(Number(cr.start_rate) * C.floorFrac, 1e-6);
    const d = clamp(baseDecline * Math.pow(growth, n), baseDecline, maxDecline) * clamp(1 - 0.3 * score, 0.3, 1);
    const newRate = Math.max(Number(cur.rate) * (1 - d / 100), floor);
    if (newRate < Number(cur.rate)) {
      await q("update currencies set rate=? where code=? and locked=0", [+newRate.toPrecision(8), code]);
      await hist(code, `วิกฤตฟองสบู่ต่อเนื่อง วันที่ ${n + 1}: รัฐยังไม่มีนโยบายแก้ไขที่ได้ผล ค่าเงินร่วงต่อ ${d.toFixed(1)}%${score ? " (นโยบายเริ่มได้ผลบางส่วน ร่วงช้าลง)" : ""}`, { bubble: true, step: n + 1, decline_pct: +d.toFixed(2), policy_score: score });
    }
  }
  if (e) {   // เงินเฟ้อพุ่ง ความมั่นคงลด ตามระบบเศรษฐกิจจริง (นโยบายที่เริ่มได้ผลชะลอแรงเฟ้อ)
    const add = ((contagion ? C.contagionInflAddBase : C.inflAddBase) + (contagion ? C.contagionInflAddPerDay : C.inflAddPerDay) * n) * clamp(1 - 0.3 * score, 0.1, 1);
    await q("update economies set infl=min(?,coalesce(infl,0)+?), stab=max(5,coalesce(stab,50)-?) where code=?", [C.inflCap, +add.toFixed(3), C.stabDrop * (contagion ? 0.75 : 1) * clamp(1 - 0.3 * score, 0.1, 1), code]);
    await economy.shock(code, contagion ? C.contagionShockImpact : C.shockImpact, "market");
  }
  await q("update bubble_crisis set steps=steps+1, last_step_at=datetime('now'), score=?, ok_streak=? where code=?", [score, streak, code]);
}

// เรียกทุกรอบของ bubblewatch.tick (15 นาที): ก้าวใหม่เมื่อครบ stepHours
export async function tickCrises() {
  // ซ่อมผลกระทบย้อนหลังจากทุกเหตุการณ์ฟองสบู่แตกของระบบ (ทำซ้ำได้โดยไม่ลงผลซ้ำ)
  try { await backfillHistoricalBubbles(); } catch (e) { console.error("bubble-crisis.backfill:", e.message); }
  const due = await q("select * from bubble_crisis where status='active' and coalesce(last_step_at, started_at) <= datetime('now', ?) order by code", [`-${C.stepHours} hour`]);
  for (const cr of due) { try { await step(cr); } catch (e) { console.error("bubble-crisis:", cr.code, e.message); } }
  return due.length;
}

export const crisisList = () => q("select * from bubble_crisis order by (status='active') desc, started_at desc limit 20");

// บันทึกการแพร่กระจายแยกตาม event/ประเทศ เพื่อให้ซ่อมย้อนหลังได้และไม่ส่งผลซ้ำ
async function ensureContagionLog() {
  await q(`create table if not exists bubble_contagion_log (
    event_id integer not null, origin_code text not null, target_code text not null,
    created_at text default (datetime('now')), primary key(event_id,target_code)
  )`);
}

async function policyAlreadyInPlace(code) {
  const e = await economy.loadEco(code).catch(() => null);
  return alreadyHasRemedy(code, e);
}

// แพร่แรงกระแทกไปทุกประเทศ และเปิดแรงกดดันต่อเนื่องแก่ประเทศที่ยังไม่มีนโยบายแก้ไข
const between = (a, b) => a + Math.random() * (b - a);
const lit = n => Number(n).toPrecision(10);
export async function spreadBubble(origin, eventId = null) {
  origin = String(origin).toUpperCase();
  await ensureContagionLog();
  if (!eventId) {
    const ev = (await q("select id from currency_bubble_events where code=? and trigger_type in ('fragile','signs','forced','natural') order by id desc limit 1", [origin]))[0];
    eventId = Number(ev?.id) || 0;
  }
  if (!eventId) return [];
  const rows = await q("select code,rate,locked from currencies where coalesce(kind,'rp')='rp' and upper(code)!='USD' and upper(code)!=? order by code", [origin]);
  let near = new Set(); try { near = new Set(region.peersOf(origin).map(x => String(x).toUpperCase())); } catch { /* ไม่มีข้อมูลภูมิภาค ใช้แรงกระทบทั่วโลก */ }
  const reason = sq(`ผลกระทบแพร่จากฟองสบู่แตกของ ${origin} (ทบทวนผลกระทบทั่วโลก)`);
  const touched = [];
  for (const r of rows) {
    const code = String(r.code).toUpperCase();
    const done = await q("select 1 as x from bubble_contagion_log where event_id=? and target_code=?", [eventId, code]);
    if (done.length) continue;
    const factor = near.has(code) ? 1 : B.worldFactor;
    const shock = between(B.peerShockLo, B.peerShockHi) * factor;
    const v = clamp(shock * 0.4, -6, 6);
    await q("update economies set shock=max(-8,min(8,shock+?)) where code=?", [v, code]);
    await q("insert into econ_log (code,kind,amount,detail) values (?,?,?,?)", [code, "bubble_contagion", shock, `ผลแพร่จาก ${origin} · event ${eventId}`]);
    if (Number(r.locked) === 0 && Number(r.rate) > 0) {
      const cut = between(B.contagionRateCutLo, B.contagionRateCutHi) * factor;
      await q("update currencies set rate=cast(printf('%.8g',rate*?) as real) where code=? and locked=0 and rate>0", [1-cut, code]);
      await q("insert into rate_history (code,rate,forecast,reason,detail) select code,rate,rate,?,? from currencies where code=?", [reason, JSON.stringify({bubble:true,spread_from:origin,event_id:eventId,near:near.has(code)}), code]);
    }
    // หากมีมาตรการแก้ไขที่ทำงานอยู่แล้ว จะไม่เปิดแรงกดดันซ้ำ
    if (!(await isActive(code)) && !(await policyAlreadyInPlace(code))) {
      await startCrisis(code, `contagion:${origin}`, { startRate: Number(r.rate) || 0 });
    }
    await q("insert or ignore into bubble_contagion_log(event_id,origin_code,target_code) values(?,?,?)", [eventId, origin, code]);
    touched.push(code);
    await sleep(60);
  }
  return touched;
}

// ย้อนตรวจเหตุการณ์แตกเดิมทั้งหมดที่ยังไม่ได้กระจายไปยังประเทศเป้าหมาย
export async function backfillHistoricalBubbles() {
  await ensureContagionLog();
  const events = await q(`select e.id,e.code,e.trigger_type,e.evidence from currency_bubble_events e
    where e.trigger_type in ('fragile','signs','forced','natural')
      and (not exists (select 1 from bubble_contagion_log l where l.event_id=e.id and l.target_code=upper(e.code))
        or exists (select 1 from currencies c where coalesce(c.kind,'rp')='rp' and upper(c.code)!='USD' and upper(c.code)!=upper(e.code)
          and not exists (select 1 from bubble_contagion_log l where l.event_id=e.id and l.target_code=upper(c.code))))
    order by e.id asc limit 100`);
  let repaired = 0;
  for (const ev of events) {
    const origin = String(ev.code || "").toUpperCase();
    const originMarked = await q("select 1 as x from bubble_contagion_log where event_id=? and target_code=?", [Number(ev.id), origin]);
    if (!originMarked.length) {
      if (origin && !(await isActive(origin)) && !(await policyAlreadyInPlace(origin))) {
        const cur = (await q("select rate from currencies where code=? and coalesce(kind,'rp')='rp'", [origin]))[0];
        let startRate = Number(cur?.rate) || 0;
        try { const evidence = JSON.parse(ev.evidence || "{}"); startRate = Number(evidence.oldRate) || startRate; } catch { /* ใช้อัตราปัจจุบันหากไม่มีหลักฐานเดิม */ }
        if (startRate > 0) await startCrisis(origin, `historical:${ev.id}`, { startRate });
      }
      await q("insert or ignore into bubble_contagion_log(event_id,origin_code,target_code) values(?,?,?)", [Number(ev.id), origin, origin]);
    }
    const touched = await spreadBubble(origin, Number(ev.id));
    repaired += touched.length;
  }
  return { events: events.length, repaired };
}

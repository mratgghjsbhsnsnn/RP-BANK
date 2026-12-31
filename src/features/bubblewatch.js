// v5.3 ฟองสบู่ค่าเงิน (bubblewatch): แจ้งเฉพาะ "หลังเกิดเหตุแล้ว" ไม่แจ้งเตือนระหว่างกระบวนการ และเป็นแบบบังคับ (ไม่มีให้กดยอมรับ)
//  - การสอบ การคำนวณคะแนน สัญญาณช่วง 40–60 และการลดค่าเงินลับของแอดมิน: เงียบสนิท ผู้เล่นเห็นแค่ราคาที่ขยับตามตลาด
//  - เมื่อฟองสบู่แตกจริง: ประกาศในฟีด events และ DM เจ้าของสกุลที่แตก (หลังเกิดเหตุ) เพื่อให้โรลเพลย์แก้ไข
//  1) rate ≥ 20 → "เรียกสอบลับ" แล้วปรับเล็กน้อยสู่มูลค่าที่สมเหตุสมผล
//  2) แบบ 1 "เปราะบาง" (rate 40–50 + เศรษฐกิจคะแนนต่ำ): มีโอกาสแตก
//  3) แบบ 2 "ราคาสูงเกิน" (แม้เศรษฐกิจแข็งแรง): rate 50 เริ่มมีแวว · rate 60 ขึ้นไปแตกทันที
//  4) แอดมินจิ้มสกุลเงินได้ (/bubblecheck pop, trim) แต่เบากว่าระบบเสมอ + พัก/เพดาน/ต้องระบุเหตุผล
import { SlashCommandBuilder, EmbedBuilder } from "discord.js";
import { q, dm, COL, foot, fmt, sgn, getMeta, setMeta, sleep, clamp } from "../core/lib.js";
import { RULES } from "./rules.js";
import * as economy from "../economy/economy.js";
import * as feed from "./feed.js";
import * as region from "./region.js";
import * as crisis from "./bubble-crisis.js";
import { CRISIS_CHART, CRISIS_PUBLIC } from "./bubble-crisis.js";

const B = RULES.bubblewatch;
const usd = n => `$${fmt(n)}`;
const between = (a, b) => a + Math.random() * (b - a);

// ---------- ปรับค่าเงินแบบเงียบ: เห็นเป็นการขยับตามตลาดปกติ ไม่มีร่องรอยของระบบลับ ----------
const NEUTRAL = [
  "ปรับตามอุปสงค์–อุปทานของตลาด", "ผู้ลงทุนปรับสถานะตามความเชื่อมั่นของตลาด", "แรงขายทำกำไรหลังการแข็งค่าที่ผ่านมา",
  "ตลาดทบทวนมูลค่าตามปัจจัยพื้นฐานล่าสุด", "สภาพคล่องระยะสั้นเปลี่ยนแปลง ทำให้อัตราปรับตัว", "ปรับฐานตามภาวะตลาดและความคาดหวังของนักลงทุน",
];
const neutralWhy = () => NEUTRAL[Math.floor(Math.random() * NEUTRAL.length)];
// คืน true เมื่อปรับสำเร็จ (สกุลเงินที่ล็อกจะไม่ถูกแตะ)
async function quietSetRate(code, newRate, reason) {
  const r = +Number(newRate).toFixed(8);
  if (!(r > 0)) return false;
  const before = (await q("select rate,locked from currencies where code=?", [code]))[0];
  if (!before || Number(before.locked) !== 0) return false;
  await q("update currencies set rate=? where code=? and locked=0", [r, code]);
  await q("insert into rate_history (code,rate,forecast,reason) values (?,?,?,?)", [code, r, r, reason || neutralWhy()]);
  return true;
}

// ================= เกณฑ์เฉพาะวิเคราะห์ย้อนหลัง (ไม่ใช้ราคาเดียวตัดสิน) =================
function assess(code, c, e, history, debtTotal = 0) {
  const reasons = [];
  let score = 50;
  const gdp = Number(e?.gdp) || 0;
  const debt = Number(debtTotal) || 0;
  const reserves = Number(e?.reserves) || 0;
  const growth = Number(e?.growth);
  const infl = Number(e?.infl);
  const stab = Number(e?.stab);
  const tradeBal = Number(e?.trade_bal) || 0;

  if (Number.isFinite(growth)) {
    if (growth >= 3) { score += 8; reasons.push(`เติบโต ${growth.toFixed(1)}% รองรับมูลค่า (+8)`); }
    else if (growth < 0) { score -= 14; reasons.push(`หดตัว ${growth.toFixed(1)}% ขณะค่าเงินสูง (-14)`); }
    else { score -= 3; reasons.push(`เติบโตอ่อน ${growth.toFixed(1)}% (-3)`); }
  }
  if (Number.isFinite(infl)) {
    if (infl >= 8) { score -= 16; reasons.push(`เงินเฟ้อ ${infl.toFixed(1)}% สูง กดความเชื่อมั่น (-16)`); }
    else if (infl >= 5) { score -= 8; reasons.push(`เงินเฟ้อ ${infl.toFixed(1)}% ค่อนสูง (-8)`); }
    else if (infl <= 2 && (growth || 0) > 0) { score += 4; reasons.push(`เงินเฟ้อยู่กรอบ ${infl.toFixed(1)}% (+4)`); }
  }
  if (Number.isFinite(stab)) {
    if (stab >= 60) { score += 6; reasons.push(`เสถียรภาพ ${stab.toFixed(0)}/100 (+6)`); }
    else if (stab < 45) { score -= 12; reasons.push(`เสถียรภาพต่ำ ${stab.toFixed(0)}/100 (-12)`); }
  }
  if (gdp > 0) {
    const debtPct = debt / gdp * 100, resPct = reserves / gdp * 100;
    if (debtPct >= 80) { score -= 10; reasons.push(`หนี้/GDP ${debtPct.toFixed(0)}% สูง (-10)`); }
    else if (debtPct >= 50) { score -= 5; reasons.push(`หนี้/GDP ${debtPct.toFixed(0)}% ค่อนสูง (-5)`); }
    if (resPct < 5) { score -= 10; reasons.push(`ทุนสำรอง/GDP ${resPct.toFixed(1)}% บาง (-10)`); }
    else if (resPct < 12) { score -= 4; reasons.push(`ทุนสำรอง/GDP ${resPct.toFixed(1)}% พอใช้แต่ไม่มาก (-4)`); }
  }
  if (tradeBal < 0) { score -= 6; reasons.push(`ดุลการค้าติดลบ ${sgn(tradeBal)} USD (-6)`); }

  // ประวัติย้อนหลัง: แนวโน้มเติบโตสะสมและความผันผวน
  const rows = history.slice(0, B.historyDays);
  if (rows.length >= 3) {
    const gAvg = rows.reduce((a, r) => a + (Number(r.growth) || 0), 0) / rows.length;
    const inflAvg = rows.reduce((a, r) => a + (Number(r.infl) || 0), 0) / rows.length;
    const stabAvg = rows.reduce((a, r) => a + (Number(r.stab) || 0), 0) / rows.length;
    if (gAvg >= 2 && inflAvg < 6) { score += 8; reasons.push(`ประวัติ ${rows.length} ช่วง: โตเฉลี่ย ${gAvg.toFixed(1)}% เงินเฟ้อคุมได้ (+8)`); }
    else if (gAvg < 0 || inflAvg >= 10) { score -= 8; reasons.push(`ประวัติ ${rows.length} ช่วง: โตเฉลี่ย ${gAvg.toFixed(1)}% เงินเฟ้อเฉลี่ย ${inflAvg.toFixed(1)}% (-8)`); }
    if (stabAvg < 45) score -= 6;
  } else {
    reasons.push("ประวัติย้อนหลังน้อย ใช้น้ำหนักปัจจุบันเป็นหลัก (ลดความมั่นใจ)");
    score -= 6;
  }
  // เทียบฐานเริ่มต้น: แข็งเกินฐานมากเท่าไร
  const base = Number(c.initial_rate) || Number(c.rate) || 0;
  const ratio = base > 0 ? Number(c.rate) / base : 1;
  if (ratio >= 1.5) { score -= 12; reasons.push(`ราคาแกว่งถึง ${ratio.toFixed(2)} เท่าของฐานเริ่มต้น สะท้อนฟองสบู่ (-12)`); }
  else if (ratio >= 1.25) { score -= 6; reasons.push(`ราคา ${ratio.toFixed(2)} เท่าฐานเริ่มต้น ค่อนสูงผิดปกติ (-6)`); }

  score = clamp(Math.round(score), 0, 100);
  return { score, reasons, ratio, gdp, debt, reserves };
}

const watchRow = async code => (await q("select * from bubble_watch where code=?", [String(code).toUpperCase()]))[0] || null;

async function upsertWatch(payload) {
  const { code, reviewCount, lastScore, lastAction, latestRate, evidence, pop = false } = payload;
  await q(`insert into bubble_watch (code,last_review_at,review_count,last_score,last_action,last_pop_at,pop_count,latest_rate,evidence,updated_at)
    values (?,datetime('now'),?,?,?,null,?,?,?,datetime('now'))
    on conflict(code) do update set
      last_review_at=datetime('now'), review_count=excluded.review_count, last_score=excluded.last_score,
      last_action=excluded.last_action,
      last_pop_at=case when excluded.pop_count>0 then datetime('now') else bubble_watch.last_pop_at end,
      pop_count=bubble_watch.pop_count + excluded.pop_count,
      latest_rate=excluded.latest_rate, evidence=excluded.evidence, updated_at=datetime('now')`,
    [code, reviewCount, lastScore, lastAction, pop ? 1 : 0, latestRate, evidence || ""]);
}

// ================= การเรียกสอบลับ (ระดับ >20) =================
export async function secretReview(code, { manual = false } = {}) {
  if (await crisis.isActive(String(code).toUpperCase())) return { ok: false, why: "อยู่ระหว่างวิกฤตฟองสบู่ (รอนโยบายแก้ไขของรัฐ)" };
  const c = (await q("select * from currencies where code=? and coalesce(kind,'rp')='rp'", [code.toUpperCase()]))[0];
  if (!c) return { ok: false, why: "ไม่พบสกุลเงิน" };
  const row = await watchRow(code);
  const cooling = row?.last_review_at && !manual;
  if (cooling) {
    const since = Date.now() - new Date(row.last_review_at + "Z").getTime();
    if (since < B.reviewCooldownH * 3600e3) return { ok: false, why: "อยู่ในช่วงพักสอบลับ", code };
  }
  const e = await economy.loadEco(code);
  const debts = await economy.loadDebts(code);
  const history = await q("select day,gdp,growth,infl,stab,reserves from econ_history where code=? order by day desc limit ?", [code, B.historyDays]);
  const { score, reasons, ratio } = assess(code, c, e, history, economy.debtSum(debts));

  let action = "hold", pct = 0, newRate = Number(c.rate);
  const trimNeeded = score < B.fairLo || ratio >= 1.5;
  const liftAllowed = score > B.fairHi && ratio < 1.15;
  if (trimNeeded) {
    pct = clamp(Math.max(1, (1.5 - ratio) * 6 + (B.fairLo - score) * 0.18), 1, B.reviewAdjPct);
    newRate = Number(c.rate) * (1 - pct / 100);
    action = "trim";
  } else if (liftAllowed) {
    pct = clamp((score - B.fairHi) * 0.10, 0.5, 3);
    newRate = Number(c.rate) * (1 + pct / 100);
    action = "lift";
  }
  if (Number(c.locked) === 0 && pct > 0) {
    if (!(await quietSetRate(code, newRate))) { action = "hold"; pct = 0; newRate = Number(c.rate); }
  } else if (pct > 0) {
    action = "hold"; reasons.push("สกุลเงินถูกล็อก ระงับการปรับอัตโนมัติ"); pct = 0;
  }
  await q("insert into econ_log (code,kind,amount,detail) values (?,?,?,?)",
    [code, "bubble_review", score, `สอบลับ score=${score} action=${action} pct=${pct.toFixed(2)}% ratio=${ratio.toFixed(2)} :: ${reasons.join(" | ").slice(0, 900)}`]);
  await upsertWatch({
    code, reviewCount: (row?.review_count || 0) + 1, lastScore: score, lastAction: action,
    latestRate: newRate, evidence: JSON.stringify({ score, reasons, ratio, action, pct, history: history.length }),
  });
  return { ok: true, code, score, action, pct, ratio, newRate, reasons };
}

// ================= ฟองสบู่แตก =================
// kind: fragile = แบบ 1 เปราะบาง · signs = แบบ 2 ช่วงมีแวว (50–60) · forced = แบบ 2 ตั้งแต่ 60 แตกทันที · admin = แอดมินจิ้ม (เบากว่าระบบ ไม่แพร่กระจาย)
const TYPE_TH = { fragile: "แบบเปราะบาง", signs: "ราคาสูงเกิน (ช่วงมีแวว)", forced: "ราคาสูงเกิน (แตกทันที)", admin: "แอดมินจิ้ม" };

// เงื่อนไขกันรังแก: ใช้กับการจิ้มด้วยมือทั้ง pop และ trim
async function adminGuard(c, pct) {
  if (pct > B.adminMaxCutPct) return { ok: false, why: `เกินเพดานต่อครั้ง ${B.adminMaxCutPct}% (การจิ้มด้วยมือต้องเบากว่าระบบ)` };
  const last = (await q("select created_at from bubble_admin_log where code=? order by id desc limit 1", [c.code]))[0];
  if (last && Date.now() - new Date(last.created_at + "Z").getTime() < B.adminCooldownH * 3600e3) return { ok: false, why: `${c.code} เพิ่งถูกจิ้มไป ต้องพัก ${B.adminCooldownH} ชั่วโมง` };
  const wk = Number((await q("select coalesce(sum(pct),0) as s from bubble_admin_log where code=? and created_at>=datetime('now','-7 day')", [c.code]))[0]?.s) || 0;
  if (wk + pct > B.adminWeekCapPct) return { ok: false, why: `รวม 7 วันเกินเพดาน ${B.adminWeekCapPct}% (ใช้ไปแล้ว ${wk.toFixed(1)}%)` };
  const base = Number(c.initial_rate) || 0;
  if (base > 0 && Number(c.rate) * (1 - pct / 100) < base * B.adminFloorOfInitial) return { ok: false, why: `ห้ามจิ้มจนต่ำกว่า ${Math.round(B.adminFloorOfInitial * 100)}% ของอัตราเริ่มต้น` };
  return { ok: true };
}
async function adminLog(code, kind, pct, reason, by) {
  await q("insert into bubble_admin_log (code,kind,pct,reason,by_id) values (?,?,?,?,?)", [code, kind, +Number(pct).toFixed(3), String(reason || "").slice(0, 300), String(by || "")]);
}

// ประกาศ "หลังเกิดเหตุแล้ว" ครั้งเดียว: ฟีด events + DM เจ้าของสกุลที่แตก (ไม่ DM ประเทศคู่ค้า ไม่เปิดเผยคะแนนหรือเกณฑ์ภายใน)
async function announceBurst(c, kind, { oldRate, newRate, shrink, reasons, touched }) {
  if (!B.announceAfter) return;
  const lead = kind === "fragile" ? "ปัจจัยพื้นฐานทางเศรษฐกิจเปราะบางเกินกว่าจะรองรับระดับค่าเงิน"
    : kind === "admin" ? "ตลาดปรับฐานฉับพลันหลังแรงเทขายเฉพาะกิจ"
    : "ค่าเงินแข็งค่าเกินกว่าที่ตลาดและเศรษฐกิจจะรองรับ";
  const facts = kind === "admin" ? [] : reasons.filter(r => /\(-\d+\)/.test(r)).map(r => r.replace(/\s*\([+-]\d+\)/g, "")).slice(0, 4);
  const title = `💥 ฟองสบู่ค่าเงินแตก: ${c.code}`;
  const body = `${c.country || c.name || c.code} (${c.code}) ปรับฐานจาก ${usd(oldRate)} เหลือ ${usd(newRate)} (−${(shrink * 100).toFixed(1)}%)\nสาเหตุ: ${lead}`
    + (touched.length ? `\nผลกระทบแพร่ถึงทุกประเทศทั่วโลก ${touched.length} สกุลเงิน (ประเทศในภูมิภาคเดียวกันโดนหนักกว่า)` : "")
    + (kind === "admin" ? "" : `\n${CRISIS_PUBLIC}`);
  const e = new EmbedBuilder().setColor(COL.red || COL.gold).setTitle(title).setDescription(body)
    .setFooter({ text: "แจ้งหลังเกิดเหตุ · ผู้ดูแลสกุลเงินดำเนินนโยบายแก้ไขได้ตามบทบาทสมมติ" }).setTimestamp();
  if (facts.length) e.addFields({ name: "ปัจจัยที่เกี่ยวข้อง", value: facts.map(f => `• ${f}`).join("\n").slice(0, 900) });
  await feed.post("events", { embeds: [e] }).catch(() => {});
  if (c.owner_id) await dm(c.owner_id, { embeds: [e] }, true).catch(() => {});
}

export async function burst(code, kind = "fragile", { reason = "", by = "" } = {}) {
  code = String(code).toUpperCase();
  const admin = kind === "admin";
  const forced = kind === "forced";
  const c = (await q("select * from currencies where code=? and coalesce(kind,'rp')='rp'", [code]))[0];
  if (!c) return { ok: false, why: "ไม่พบสกุลเงิน" };
  if (Number(c.locked) !== 0) return { ok: false, why: "สกุลเงินถูกล็อก ปรับไม่ได้" };
  if (await crisis.isActive(code)) return { ok: false, why: "อยู่ระหว่างวิกฤตฟองสบู่แล้ว (รอนโยบายแก้ไขของรัฐ)" };
  const e = await economy.loadEco(code);
  const debts = await economy.loadDebts(code);
  const row = await watchRow(code);
  const history = await q("select day,gdp,growth,infl,stab,reserves from econ_history where code=? order by day desc limit ?", [code, B.historyDays]);
  const { score, reasons, ratio } = assess(code, c, e, history, economy.debtSum(debts));
  const shrink = admin ? between(B.adminPopShrinkLo, B.adminPopShrinkHi) : between(forced ? B.forcedShrinkLo : B.popShrinkLo, forced ? B.forcedShrinkHi : B.popShrinkHi);
  if (admin) { const g = await adminGuard(c, shrink * 100); if (!g.ok) return g; }
  const oldRate = Number(c.rate) || 0;
  const newRate = Math.max(oldRate * (1 - shrink), oldRate * 0.2);
  await quietSetRate(code, newRate, admin ? "ฟองสบู่แตก: ตลาดปรับฐานฉับพลัน (เฉพาะกิจ)" : CRISIS_CHART);
  if (e) {
    await q("update economies set reserves=max(0,coalesce(reserves,0)*0.82),cash=coalesce(cash,0)*0.90 where code=?", [code]);
    await economy.shock(code, forced ? -5.2 : -3.4, "market");
  }
  const impactPct = -Math.round(shrink * 1000) / 10;
  await q("insert into currency_bubble_events (code,trigger_type,risk_score,confidence,impact_pct,evidence,status) values (?,?,?,?,?,?,'secret')",
    [code, kind, score, forced ? 0.95 : clamp(score / 100, 0.4, 0.9), impactPct,
      JSON.stringify({ kind, ratio, reasons, oldRate, newRate, reason, by })]);
  await upsertWatch({
    code, reviewCount: (row?.review_count || 0) + 1, lastScore: score,
    lastAction: `burst_${kind}`, latestRate: newRate, pop: true,
    evidence: JSON.stringify({ oldRate, newRate, shrink, kind, reasons }),
  });
  if (admin) await adminLog(code, "pop", shrink * 100, reason, by);
  else await crisis.startCrisis(code, kind, { startRate: oldRate });   // ฟองสบู่ของระบบ: ดิ่งต่อเนื่องจนกว่ารัฐจะมีนโยบายแก้ไข (แอดมินจิ้มเบาๆ ไม่เปิดวิกฤต)

  // ส่งผลทุกสกุลเงินทุกประเทศ (เฉพาะฟองสบู่ของระบบ · แอดมินจิ้มไม่ลามไปประเทศอื่น กันรังแกทางอ้อม)
  const touched = admin ? [] : await crisis.spreadBubble(code);
  await announceBurst(c, kind, { oldRate, newRate, shrink, reasons, touched });
  console.log(`[bubblewatch] ${kind} burst ${code} ${oldRate}→${newRate.toFixed(4)} score=${score} peers=${touched.length}`);
  return { ok: true, code, score, kind, forced, oldRate, newRate, peers: touched };
}

// ================= ลดค่าเงินลับของผู้ดูแล (แบ่งเป็นก้าวเล็กๆ กระจายเวลา) =================
const ts = ms => new Date(ms).toISOString().slice(0, 19).replace("T", " ");
// สร้างตัวคูณแต่ละก้าวแบบสุ่มขนาด แต่ผลคูณรวมเท่ากับที่ตั้งไว้พอดี
function planFactors(totalPct, n) {
  const S = -Math.log(1 - totalPct / 100);
  const w = Array.from({ length: n }, () => 0.5 + Math.random());
  const sw = w.reduce((a, b) => a + b, 0);
  return w.map(x => Math.exp(-S * x / sw));
}
async function applyTrimStep(t) {
  const factors = JSON.parse(t.plan || "[]");
  const f = factors[t.steps_done];
  const c = (await q("select code,rate,locked from currencies where code=?", [t.code]))[0];
  if (!c || !(f > 0)) { await q("update bubble_trims set status='cancelled', finished_at=datetime('now') where id=?", [t.id]); return false; }
  if (Number(c.locked) !== 0) { await q("update bubble_trims set next_due=? where id=?", [ts(Date.now() + 3600e3), t.id]); return false; }
  await quietSetRate(t.code, Number(c.rate) * f);
  const done = t.steps_done + 1;
  if (done >= t.steps_total) {
    await q("update bubble_trims set steps_done=?, status='done', finished_at=datetime('now') where id=?", [done, t.id]);
  } else {
    const gap = Number(t.interval_min || 60) * (0.75 + Math.random() * 0.5) * 60e3;
    await q("update bubble_trims set steps_done=?, next_due=? where id=?", [done, ts(Date.now() + gap), t.id]);
  }
  return true;
}
async function processTrims() {
  const due = await q("select * from bubble_trims where status='active' and next_due<=datetime('now') order by id limit 20");
  for (const t of due) { try { await applyTrimStep(t); } catch (e) { console.error("bubblewatch.trim:", e.message); } await sleep(200); }
}
async function createTrim(code, totalPct, hours, by, reason = "") {
  code = String(code).toUpperCase();
  const c = (await q("select code,rate,locked,initial_rate from currencies where code=? and coalesce(kind,'rp')='rp' and code!='USD'", [code]))[0];
  if (!c) return { ok: false, why: "ไม่พบสกุลเงิน (ต้องเป็นสกุลเงินผู้เล่น)" };
  if (Number(c.locked) !== 0) return { ok: false, why: "สกุลเงินถูกล็อก ปรับไม่ได้" };
  const g = await adminGuard(c, totalPct);
  if (!g.ok) return g;
  const open = (await q("select id from bubble_trims where code=? and status='active'", [code]))[0];
  if (open) return { ok: false, why: `มีแผนลดลับของ ${code} ค้างอยู่ (ยกเลิกด้วย /bubblecheck untrim ก่อน)` };
  const n = hours <= 0 ? 1 : clamp(Math.round(hours / 2), 1, Math.max(1, Math.min(24, Math.floor(hours * 4))));
  const intervalMin = hours <= 0 ? 0 : (hours * 60) / n;
  const factors = planFactors(totalPct, n);
  const firstDue = hours <= 0 ? Date.now() : Date.now() + intervalMin * 60e3 * (0.2 + Math.random() * 0.8);
  await q("insert into bubble_trims (code,total_pct,steps_total,plan,interval_min,next_due,by_id) values (?,?,?,?,?,?,?)",
    [code, totalPct, n, JSON.stringify(factors), intervalMin, ts(firstDue), String(by || "")]);
  await adminLog(code, "trim", totalPct, reason, by);
  if (hours <= 0) {
    const t = (await q("select * from bubble_trims where code=? and status='active' order by id desc limit 1", [code]))[0];
    await applyTrimStep(t);
  }
  const target = Number(c.rate) * (1 - totalPct / 100);
  return { ok: true, code, n, hours, from: Number(c.rate), target };
}

// ================= รอบอัตโนมัติ (ทุก 15 นาที) =================
export async function tick() {
  try { await processTrims(); } catch (e) { console.error("bubblewatch.trims:", e.message); }
  try { await crisis.tickCrises(); } catch (e) { console.error("bubblewatch.crisis:", e.message); }
  const inCrisis = await crisis.activeCodes().catch(() => new Set());
  try {
    const rows = await q("select code,owner_id,rate,locked,initial_rate from currencies where coalesce(kind,'rp')='rp' and rate>0 and code!='USD' order by rate desc");
    const natural = (await getMeta("events_on")) !== "0";
    for (const c of rows) {
      const rate = Number(c.rate) || 0;
      if (Number(c.locked) !== 0 || inCrisis.has(c.code)) continue;   // ล็อกไม่ถูกแตะ · สกุลที่อยู่ในวิกฤตแล้วไม่แตกซ้ำ
      if (rate >= B.forcedAt) { await burst(c.code, "forced"); await sleep(600); continue; }   // แบบที่ 2: ≥60 แตกทันที
      if (rate >= B.reviewAt) {
        const r = await secretReview(c.code);
        if (r.ok) await sleep(400);
      }
      if (!natural || rate < B.cautionLo) continue;
      const row = await watchRow(c.code);
      const recentPop = row?.last_pop_at && Date.now() - new Date(row.last_pop_at + "Z").getTime() < B.naturalCooldownDays * 24 * 3600e3;
      if (recentPop) continue;
      const score = row?.last_score ?? 50;
      const frag = clamp((100 - score) / 60, 0.2, 1);
      if (rate >= B.signsAt) {
        // แบบที่ 2 ช่วงมีแวว: 50 → 60 โอกาสแตกต่อรอบค่อยๆ เพิ่ม แม้เศรษฐกิจแข็งแรง (เศรษฐกิจเปราะบางยิ่งเสี่ยงกว่าเล็กน้อย)
        const t = clamp((rate - B.signsAt) / (B.forcedAt - B.signsAt), 0, 1);
        const chance = (B.signsBaseChance + (B.signsMaxChance - B.signsBaseChance) * t) * (0.7 + 0.6 * frag);
        if (Math.random() < chance) { await burst(c.code, "signs"); await sleep(600); }
      } else if (score < B.fairLo) {
        // แบบที่ 1 เปราะบาง: rate 40–50 และคะแนนเศรษฐกิจต่ำกว่าเกณฑ์เท่านั้น
        if (Math.random() < B.cautionBaseChance * frag) { await burst(c.code, "fragile"); await sleep(600); }
      }
    }
  } catch (e) { console.error("bubblewatch.tick:", e.message); }
}

// ================= คำสั่งผู้ดูแลระบบ (แอดมินเท่านั้นตาม ADMIN_CMDS · ตอบเฉพาะผู้สั่ง) =================
export const commands = [
  new SlashCommandBuilder().setName("bubblecheck").setDescription("ตรวจสอบและปรับค่าเงินแบบลับ (ผู้ดูแลระบบ)")
    .addSubcommand(s => s.setName("review").setDescription("เรียกสอบลับสกุลเงินที่เลือกทันที (ไม่ระบุ = ทุกสกุลที่ถึงเกณฑ์)")
      .addStringOption(o => o.setName("code").setDescription("รหัสสกุลเงิน เช่น THB")))
    .addSubcommand(s => s.setName("pop").setDescription("จิ้มสกุลเงินให้ฟองสบู่แตก (เบากว่าระบบ แจ้งหลังเกิดเหตุ)")
      .addStringOption(o => o.setName("code").setDescription("รหัสสกุลเงิน").setRequired(true))
      .addStringOption(o => o.setName("reason").setDescription("เหตุผล (บันทึกตรวจสอบ)").setRequired(true).setMinLength(B.adminMinReasonLen).setMaxLength(300)))
    .addSubcommand(s => s.setName("trim").setDescription("ลดค่าเงินแบบลับเนียนๆ แบ่งก้าวเล็กๆ กระจายเวลา (เบากว่าระบบ)")
      .addStringOption(o => o.setName("code").setDescription("รหัสสกุลเงิน").setRequired(true))
      .addNumberOption(o => o.setName("percent").setDescription(`ลดรวมกี่ % ของค่าปัจจุบัน (0.1–${B.adminMaxCutPct})`).setMinValue(0.1).setMaxValue(B.adminMaxCutPct).setRequired(true))
      .addStringOption(o => o.setName("reason").setDescription("เหตุผล (บันทึกตรวจสอบ)").setRequired(true).setMinLength(B.adminMinReasonLen).setMaxLength(300))
      .addIntegerOption(o => o.setName("hours").setDescription("กระจายกี่ชั่วโมง (0 = ลดทันทีก้าวเดียว)").setMinValue(0).setMaxValue(336)))
    .addSubcommand(s => s.setName("trims").setDescription("ดูแผนลดค่าเงินลับที่ค้างอยู่และที่เสร็จล่าสุด"))
    .addSubcommand(s => s.setName("untrim").setDescription("ยกเลิกแผนลดค่าเงินลับที่ค้างอยู่ของสกุลเงิน")
      .addStringOption(o => o.setName("code").setDescription("รหัสสกุลเงิน").setRequired(true)))
    .addSubcommand(s => s.setName("crisis").setDescription("ดูวิกฤตฟองสบู่ที่กำลังดำเนินอยู่และที่คลี่คลายล่าสุด"))
    .addSubcommand(s => s.setName("resolve").setDescription("ยุติวิกฤตฟองสบู่ของสกุลเงิน (ตัดสินว่านโยบายโรลเพลย์แก้ไขแล้ว)")
      .addStringOption(o => o.setName("code").setDescription("รหัสสกุลเงิน").setRequired(true))
      .addStringOption(o => o.setName("reason").setDescription("เหตุผล (บันทึกตรวจสอบ)").setRequired(true).setMinLength(B.adminMinReasonLen).setMaxLength(300)))
    .addSubcommand(s => s.setName("recover").setDescription("กู้คืนมูลค่าที่ระบบฟองสบู่เก่าทำเสียหายเกินจริง และยุติวิกฤตค้าง (ไม่ระบุ confirm = ดูตัวอย่างก่อน)")
      .addBooleanOption(o => o.setName("confirm").setDescription("true = ลงมือกู้คืนจริง")))
    .addSubcommand(s => s.setName("log").setDescription("ดูประวัติฟองสบู่แตกลับล่าสุด"))
    .addSubcommand(s => s.setName("list").setDescription("ดูสถานะเฝ้าระวังลับทุกสกุลเงิน")),
];

export async function handle(i, say) {
  if (i.commandName !== "bubblecheck") return false;
  const sub = i.options.getSubcommand();
  if (sub === "review") {
    const code = i.options.getString("code");
    if (code) {
      const r = await secretReview(code, { manual: true });
      if (!r.ok) return say(r.why);
      return say({ embeds: [new EmbedBuilder().setColor(COL.blue).setTitle(`ผลสอบลับ ${r.code}`)
        .setDescription(`คะแนน **${r.score}/100** · สัดส่วน ${r.ratio.toFixed(2)} เท่าฐาน · ผล: **${r.action}**${r.pct ? ` (${r.pct.toFixed(2)}%)` : ""} → ราคาใหม่ ${usd(r.newRate)}`)
        .addFields({ name: "เกณฑ์", value: r.reasons.join("\n").slice(0, 1800) || "-" }).setFooter(foot()).setTimestamp()] });
    }
    const targets = await q("select code from currencies where coalesce(kind,'rp')='rp' and rate>=? and code!='USD'", [B.reviewAt]);
    const out = [];
    for (const t of targets) { const r = await secretReview(t.code, { manual: true }); if (r.ok) out.push(`${r.code} score=${r.score} ${r.action}`); await sleep(300); }
    return say(`เรียกสอบลับทั้งหมด ${targets.length} สกุลแล้ว:\n${out.join("\n") || "ไม่มีสกุลที่ถึงเกณฑ์"}`);
  }
  if (sub === "pop") {
    const code = i.options.getString("code").toUpperCase();
    const r = await burst(code, "admin", { reason: i.options.getString("reason"), by: i.user?.id });
    if (!r.ok) return say(r.why);
    return say({ embeds: [new EmbedBuilder().setColor(COL.red || COL.gold).setTitle(`จิ้มฟองสบู่แตก: ${r.code}`)
      .setDescription(`${usd(r.oldRate)} → ${usd(r.newRate)} (เบากว่าระบบ · ไม่แพร่กระจาย)\n${B.announceAfter ? "ประกาศแจ้งผู้เล่นหลังเกิดเหตุแล้ว" : "ไม่แจ้งผู้เล่น"}`).setFooter(foot()).setTimestamp()] });
  }
  if (sub === "trim") {
    const r = await createTrim(i.options.getString("code"), i.options.getNumber("percent"), i.options.getInteger("hours") ?? 0, i.user?.id, i.options.getString("reason"));
    if (!r.ok) return say(r.why);
    return say(`วางแผนลด **${r.code}** แบบลับแล้ว: ${usd(r.from)} → ประมาณ ${usd(r.target)} (−${i.options.getNumber("percent")}%)\n` +
      (r.hours <= 0 ? "ลดทันที 1 ก้าว" : `แบ่งเป็น ${r.n} ก้าว สุ่มขนาดและเวลา กระจายภายในราว ${r.hours} ชั่วโมง`) +
      "\nผู้เล่นเห็นเป็นการขยับตามตลาดปกติ ไม่มีการแจ้งเตือนหรือประกาศ");
  }
  if (sub === "untrim") {
    const code = i.options.getString("code").toUpperCase();
    const rows = await q("select id from bubble_trims where code=? and status='active'", [code]);
    if (!rows.length) return say(`ไม่มีแผนลดลับค้างอยู่ของ ${code}`);
    await q("update bubble_trims set status='cancelled', finished_at=datetime('now') where code=? and status='active'", [code]);
    return say(`ยกเลิกแผนลดลับของ ${code} แล้ว (ก้าวที่ลดไปแล้วไม่ถูกย้อนกลับ)`);
  }
  if (sub === "trims") {
    const rows = await q("select * from bubble_trims order by (status='active') desc, id desc limit 15");
    if (!rows.length) return say("ยังไม่มีแผนลดค่าเงินลับ");
    return say({ embeds: [new EmbedBuilder().setColor(COL.blue).setTitle("แผนลดค่าเงินลับ (เห็นเฉพาะผู้ดูแล)")
      .setDescription(rows.map(r => `**${r.code}** −${r.total_pct}% · ${r.status} · ก้าว ${r.steps_done}/${r.steps_total}${r.status === "active" ? ` · ก้าวถัดไป ${r.next_due} UTC` : ""}`).join("\n").slice(0, 3500))
      .setFooter(foot()).setTimestamp()] });
  }
  if (sub === "crisis") {
    const rows = await crisis.crisisList();
    if (!rows.length) return say("ยังไม่มีวิกฤตฟองสบู่");
    return say({ embeds: [new EmbedBuilder().setColor(COL.blue).setTitle("วิกฤตฟองสบู่ (เห็นเฉพาะผู้ดูแล)")
      .setDescription(rows.map(r => `**${r.code}** · ${r.status === "active" ? "กำลังดิ่ง" : "คลี่คลายแล้ว"} · วันที่ ${r.steps} · ฐาน ${usd(r.start_rate || 0)} · นโยบายลงมือ ${r.score}/3 (รอบต่อเนื่อง ${r.ok_streak}) · ต้นเหตุ ${r.source}${r.status === "resolved" ? ` · ${r.resolved_by}` : ""}`).join("\n").slice(0, 3500))
      .setFooter(foot()).setTimestamp()] });
  }
  if (sub === "resolve") {
    const code = i.options.getString("code").toUpperCase();
    const ok = await crisis.resolveCrisis(code, i.user?.id, i.options.getString("reason"));
    return say(ok ? `ยุติวิกฤตฟองสบู่ของ ${code} แล้ว ค่าเงินหยุดร่วงและบันทึกลงกราฟ` : `${code} ไม่มีวิกฤตที่กำลังดำเนินอยู่`);
  }
  if (sub === "recover") {
    const apply = i.options.getBoolean("confirm") === true;
    const r = await crisis.recoverLegacyDamage({ apply, by: i.user?.id });
    const lines = r.plan.map(p => `**${p.code}** ${usd(p.from)} → ${usd(p.to)}${p.locked ? " (ล็อก ข้าม)" : ""} · ถอด ${p.steps} ก้าว`).join("\n") || "ไม่พบความเสียหายจากระบบฟองสบู่เก่าที่ต้องกู้คืน";
    return say({ embeds: [new EmbedBuilder().setColor(apply ? COL.up : COL.gold).setTitle(apply ? "กู้คืนจากระบบฟองสบู่เก่าแล้ว" : "ตัวอย่างการกู้คืน (ยังไม่ได้ทำจริง)")
      .setDescription(lines.slice(0, 3600) + (apply ? `\n\nกู้คืน ${r.applied.length} สกุล · ยุติวิกฤตค้าง ${r.crisesResolved} รายการ · ปรับเศรษฐกิจที่ผิดปกติ ${r.econFixed} ประเทศ` : "\n\nใช้ `/bubblecheck recover confirm:true` เพื่อลงมือจริง (ถอดเฉพาะก้าวที่ระบบฟองสบู่ทำเพิ่ม ไม่แตะการแตกครั้งแรกและเหตุการณ์อื่น)"))
      .setFooter(foot()).setTimestamp()] });
  }
  if (sub === "log") {
    const rows = await q("select code,trigger_type,risk_score,impact_pct,created_at from currency_bubble_events where status='secret' order by id desc limit 15");
    const adm = await q("select code,kind,pct,reason,by_id,created_at from bubble_admin_log order by id desc limit 8");
    if (!rows.length && !adm.length) return say("ยังไม่มีฟองสบู่แตกหรือการจิ้มของแอดมิน");
    const txt = rows.map(r => `**${r.code}** · ${TYPE_TH[r.trigger_type] || r.trigger_type} · ${r.impact_pct}% · score ${r.risk_score} · ${r.created_at} UTC`).join("\n")
      + (adm.length ? "\n\n**การจิ้มของแอดมิน**\n" + adm.map(a => `**${a.code}** ${a.kind} −${(+a.pct).toFixed(1)}% · <@${a.by_id}> · ${a.reason || "-"} · ${a.created_at} UTC`).join("\n") : "");
    return say({ embeds: [new EmbedBuilder().setColor(COL.blue).setTitle("ประวัติฟองสบู่แตก (เห็นเฉพาะผู้ดูแล)")
      .setDescription(txt.slice(0, 3800)).setFooter(foot()).setTimestamp()] });
  }
  // list
  const rowsW = await q("select w.*, c.rate, c.owner_id from bubble_watch w left join currencies c on c.code=w.code order by latest_rate desc limit 30");
  if (!rowsW.length) return say(`ยังไม่มีสกุลที่เข้าสังเกตการณ์ (เริ่มอัตโนมัติเมื่อ rate ≥${B.reviewAt})`);
  const e = new EmbedBuilder().setColor(COL.blue).setTitle("สถานะเฝ้าระวังฟองสบู่ (ลับภายในแอดมิน)")
    .setDescription(rowsW.map(r => `**${r.code}** rate=${usd(r.latest_rate || 0)} · score=${r.last_score} · ${r.last_action || "-"} · สอบ ${r.review_count || 0} ครั้ง · แตก ${r.pop_count || 0}`).join("\n").slice(0, 3500))
    .setFooter({ text: `สอบลับ ≥${B.reviewAt} · แบบเปราะบาง ${B.cautionLo}–${B.signsAt} · แบบราคาสูงเกิน เริ่มมีแวว ≥${B.signsAt} · แตกทันที ≥${B.forcedAt}` }).setTimestamp();
  return say({ embeds: [e] });
}

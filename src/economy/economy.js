// เศรษฐกิจประเทศ (v2.6.0) — GDP ประชากร รายได้ต่อหัว งบประมาณ หนี้ เงินเฟ้อ ดอกเบี้ย ทุนสำรอง เครดิตเรตติ้ง
// หลักการ:
//  1) "เงินต้องมีที่มา" — ทุกการกู้ต้องระบุแหล่ง (พันธบัตรในประเทศ / ตลาดต่างประเทศ / ธนาคารโลก AWB / ประเทศอื่นที่ยอมให้กู้จริง / พิมพ์เงิน) แต่ละแหล่งมีเพดานและต้นทุนของตัวเอง
//     พิมพ์เงินมากเกินไปทำให้เงินเฟ้อและค่าเงินร่วง กู้มากเกินไปทำให้เครดิตเรตติ้งตกและดอกเบี้ยแพงขึ้น
//  2) ไม่น่ารำคาญ — ทุกอย่างเดินเองทุก 12 ชั่วโมงจริง (1 ไตรมาสอนิจิน) ผู้เล่นตัดสินใจเฉพาะเรื่องใหญ่ ค่าเริ่มต้นใช้ได้ทันที ตั้งค่าด้วยพรีเซ็ตคลิกเดียว
//  3) ไม่เรียก AI เลย — สูตรคำนวณล้วนในโค้ด (ไฟล์นี้ไม่ import ตัวเรียก AI และไม่มีการเรียกเครือข่าย) จึงไม่กินเครดิตเอไอ
//  4) เชื่อมกับระบบอื่น — ผลเศรษฐกิจพื้นฐานค่อยๆ ขยับค่าเงินเป็นเฟส · เหตุการณ์ที่ยอมรับแล้วเป็นช็อกการเติบโต · แรงกดดันตกค้างฉุดเศรษฐกิจและความมั่นคง · ค่าเงินที่อ่อนทำให้เงินเฟ้อนำเข้า
import { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder } from "discord.js";
import { randomUUID } from "node:crypto";
import { q, qBatch, sq, getMeta, setMeta, dm, COL, foot, sgn, clamp, ADMIN, lineURL, sleep, today, ctx, hasAdmin } from "../core/lib.js";
import { RULES } from "../features/rules.js";
import * as phases from "../features/phases.js";
import { slotNow } from "../ai/anijin-time.js";
import { bindEnv, deriveBindings } from "./treasury-bind.js";
import * as feed from "../features/feed.js";
import { pairBlock, isSigned, gateText } from "./contract.js";
import { calculateInterestFlows, moneySupplyAfter, reservesAfterFlows, tickCycleComplete, quarterLedgerEntries } from "./economy-accounting.js";
import { weightedFiscalBenchmarks } from "./fiscal-benchmarks.js";
import { fiscalQuarterPlan } from "./fiscal-model.js";
import { recordEconomicNetworkEvent, economicNetworkEventSql, sweepEconomicNetworkEvents } from "./economic-network.js";
import * as rest from "../core/rest.js";

const EC = RULES.economy;
const eph = { flags: 64 };

// ================= ตารางอ้างอิง =================
export const RATINGS = ["AAA", "AA", "A", "BBB", "BB", "B", "CCC", "D"];
// prem = ส่วนต่างดอกเบี้ยตามความเสี่ยง (จุดร้อยละต่อปี) · dom = เพดานหนี้ในประเทศเทียบ GDP · fgn = เพดานหนี้ต่างประเทศเทียบ GDP
const RT = {
  AAA: { prem: 0.3, dom: 0.90, fgn: 0.50 }, AA: { prem: 0.8, dom: 0.80, fgn: 0.45 }, A: { prem: 1.5, dom: 0.70, fgn: 0.40 }, BBB: { prem: 2.5, dom: 0.60, fgn: 0.30 },
  BB: { prem: 4, dom: 0.50, fgn: 0.20 }, B: { prem: 6.5, dom: 0.40, fgn: 0.12 }, CCC: { prem: 10, dom: 0.30, fgn: 0.05 }, D: { prem: 18, dom: 0.20, fgn: 0 },
};
const FOREIGN = new Set(["foreign", "awb", "country"]);
export const KIND_TH = { domestic: "พันธบัตรในประเทศ", foreign: "กู้ตลาดต่างประเทศ", awb: "เงินกู้ธนาคารโลก AWB", country: "กู้จากประเทศอื่น" };
export const PURPOSE_TH = { budget: "ชดเชยงบประมาณ (เข้าเงินคงคลัง)", invest: "ลงทุนโครงสร้างพื้นฐาน (หนุนการเติบโต)", recovery: "ฟื้นฟูหลังวิกฤต (ลดผลช็อก)", reserves: "เสริมทุนสำรองระหว่างประเทศ" };
const GOV_TH = ["ประชาธิปไตย", "ราชาธิปไตย", "สาธารณรัฐ", "สหพันธรัฐ", "เผด็จการ", "อื่นๆ"];
export const PRESETS = {
  small: { th: "รัฐเล็กเกษตรกรรม", pop: 3e6, pc: 3000, agri: 35, ind: 25, tax: 18, debt: 35, res: 8, rate: 4 },
  dev: { th: "ประเทศกำลังพัฒนา", pop: 25e6, pc: 6500, agri: 18, ind: 32, tax: 21, debt: 50, res: 12, rate: 4 },
  mid: { th: "รายได้ปานกลางค่อนสูง", pop: 40e6, pc: 15000, agri: 6, ind: 30, tax: 26, debt: 60, res: 14, rate: 3.5 },
  high: { th: "รายได้สูง (ประเทศเล็ก)", pop: 8e6, pc: 48000, agri: 2, ind: 22, tax: 33, debt: 75, res: 16, rate: 2.5 },
  power: { th: "มหาอำนาจเศรษฐกิจ", pop: 120e6, pc: 32000, agri: 3, ind: 28, tax: 29, debt: 90, res: 12, rate: 3 },
};
const BOUNDS = { pop: [1e5, 2e9], pc: [300, 120000], tax: [EC.taxMin, EC.taxMax], debt: [0, 400] };

// ================= ตัวช่วยแสดงผล =================
export const usd = n => { const a = Math.abs(n), s = n < 0 ? "-" : ""; return a >= 1e12 ? `${s}$${(a / 1e12).toFixed(2)}T` : a >= 1e9 ? `${s}$${(a / 1e9).toFixed(2)}B` : a >= 1e6 ? `${s}$${(a / 1e6).toFixed(1)}M` : `${s}$${Math.round(a).toLocaleString("en-US")}`; };
export const people = n => n >= 1e9 ? `${(n / 1e9).toFixed(2)} พันล้านคน` : n >= 1e6 ? `${(n / 1e6).toFixed(2)} ล้านคน` : `${Math.round(n).toLocaleString("en-US")} คน`;
const f1 = n => Number(n).toFixed(1), num = n => (Number.isFinite(n) ? Number(n).toPrecision(12) : "0");

// ================= แกนคำนวณ (ฟังก์ชันล้วน ทดสอบได้) =================
export const debtSum = (debts, pred = () => true) => debts.filter(d => d.status !== "repaid" && pred(d)).reduce((a, d) => a + d.principal, 0);
export function metrics(e, debts) {
  const debt = debtSum(debts), dom = debtSum(debts, d => d.kind === "domestic"), fgn = debtSum(debts, d => FOREIGN.has(d.kind));
  const interest = debts.filter(d => d.status !== "repaid").reduce((a, d) => a + d.principal * d.rate / 100, 0);
  return { pc: e.gdp / e.pop, debt, dom, fgn, debtPct: debt / e.gdp * 100, interest, interestPct: interest / e.gdp * 100, deficitPct: e.spend - e.tax, resPct: e.reserves / e.gdp * 100, moneyGdp: e.money / e.gdp };
}
// เครดิตเรตติ้ง: คะแนนรวมจากหนี้ ดุลงบประมาณ เงินเฟ้อ ความมั่นคง ทุนสำรอง การเติบโต
export function ratingOf(e, debts) {
  const m = metrics(e, debts);
  const s = 62 - 0.35 * Math.max(0, m.debtPct - 40) - 2 * Math.max(0, e.infl - 5) - 3 * Math.max(0, m.deficitPct - 3) - 0.6 * Math.max(0, 50 - e.stab)
    + 0.5 * Math.min(30, m.resPct) + 2 * Math.max(0, Math.min(6, e.growth));
  return { score: s, rating: s >= 92 ? "AAA" : s >= 82 ? "AA" : s >= 72 ? "A" : s >= 62 ? "BBB" : s >= 52 ? "BB" : s >= 42 ? "B" : s >= 30 ? "CCC" : "D" };
}
export const baseRate = (kind, e, rating, custom) =>
  kind === "domestic" ? e.policy_rate + 0.5 * RT[rating].prem : kind === "foreign" ? 3.5 + RT[rating].prem : kind === "awb" ? 1.5 + 0.3 * RT[rating].prem : (custom ?? 3.5 + 0.7 * RT[rating].prem);
export const capOf = (kind, e, rating) => FOREIGN.has(kind) ? RT[rating].fgn * e.gdp : RT[rating].dom * e.gdp;

// หนึ่งไตรมาส (12 ชั่วโมงจริง) — คืนสถานะใหม่ + คำสั่งแก้หนี้ + ผลต่อค่าเงิน (pct)
export function stepEconomy(src, debtsIn, env = {}) {
  const rnd = env.rnd || Math.random;
  const gauss = () => { let u = 0; for (let k = 0; k < 6; k++) u += rnd(); return (u - 3) / Math.sqrt(0.5); };
  const e = { ...src };
  const debts = debtsIn.map(d => ({ ...d }));
  const fx = clamp(env.fxPct || 0, -25, 25), pressure = env.pressure || 0, notes = [];
  const m0 = metrics(e, debts), quarter = e.gdp / 4;
  const potential = clamp(5.5 - 1.1 * Math.log10(Math.max(m0.pc, 300) / 300), 1.5, 6.5);
  const infraPct = e.spend * e.a_infra / 100, eduPct = e.spend * e.a_edu / 100, healthPct = e.spend * e.a_health / 100, welfarePct = e.spend * e.a_welfare / 100;

  // --- เงินสด: รายได้ − รายจ่าย − ดอกเบี้ย
  // รายรับและรายจ่ายจริงใช้แผนการคลังรายไตรมาสจากยอดรายปี/ค่าเฉลี่ยต่อหัว
  // ถ้าเรียก stepEconomy โดยตรงในการทดสอบหรือเครื่องมือเก่า จะยังใช้สูตร GDP เดิมเป็น fallback
  const rev = Number.isFinite(Number(env.taxRevenueQ)) ? Math.max(0, Number(env.taxRevenueQ))
    : quarter * (e.tax / 100) * (0.85 + 0.15 * e.stab / 100);
  const otherRev = Number.isFinite(Number(env.otherRevenueQ)) ? Math.max(0, Number(env.otherRevenueQ)) : 0;
  const totalRev = rev + otherRev;
  const exp = Number.isFinite(Number(env.governmentSpendingQ)) ? Math.max(0, Number(env.governmentSpendingQ))
    : quarter * (e.spend / 100);
  // ดอกเบี้ยในประเทศหมุนกลับสู่ผู้ถือพันธบัตร; ดอกเบี้ยต่างประเทศเป็นเงินไหลออก
  const { interestQ, domesticInterestQ, externalInterestQ, interestCirculation, lenderIncome } = calculateInterestFlows(debts);
  let cash = e.cash + totalRev - exp - interestQ;
  const adds = [], changed = new Map();
  let forced = 0;
  const rt0 = RT[e.rating] || RT.BBB;
  if (cash < 0) {
    // รัฐบาลขาดเงิน: ออกพันธบัตรในประเทศก่อนในกรอบเพดาน ที่เหลือธนาคารกลางต้องพิมพ์เงินอุด (ไม่มีเงินเกิดจากอากาศโดยไม่เสียต้นทุน)
    const take = Math.min(-cash, Math.max(0, rt0.dom * e.gdp - m0.dom), 0.1 * e.gdp);
    if (take > 0) { adds.push({ kind: "domestic", lender: null, principal: take, rate: baseRate("domestic", e, e.rating), purpose: "budget", status: "active" }); cash += take; notes.push(`รัฐบาลขาดเงิน ออกพันธบัตรในประเทศ ${usd(take)}`); }
    if (cash < 0) { forced = -cash; cash = 0; notes.push(`เพดานกู้เต็ม ธนาคารกลางต้องพิมพ์เงินอุดช่องว่าง ${usd(forced)} (เงินเฟ้อจะเพิ่ม)`); }
  } else if (cash > 0.10 * e.gdp) {
    // เงินคงคลังเกินร้อยละ 10 ของ GDP: นำส่วนเกินไปไถ่ถอนหนี้ในประเทศดอกเบี้ยสูงสุดอัตโนมัติ
    let ex = cash - 0.10 * e.gdp, paid = 0;
    for (const d of debts.filter(x => x.kind === "domestic" && x.status !== "repaid").sort((a, b) => b.rate - a.rate)) {
      if (ex <= 0) break; const p = Math.min(d.principal, ex); d.principal -= p; ex -= p; cash -= p; paid += p; changed.set(d.id, d.principal);
    }
    if (paid > 0) notes.push(`เงินคงคลังเหลือเฟือ นำไปไถ่ถอนหนี้ในประเทศ ${usd(paid)}`);
  }
  const printedQ = (e.printed_q || 0) + forced, printPct = printedQ / e.gdp * 100;
  const deficitPct = (exp + interestQ - totalRev) * 4 / e.gdp * 100;

  // --- การเติบโต (ต่อปี)
  const investBoost = clamp(20 * (e.invest_pool / e.gdp), 0, 3);
  let g = potential + 0.35 * (infraPct - 2.5) + 0.25 * (eduPct - 4) + 0.2 * (healthPct - 3) + investBoost
    - 0.5 * m0.interestPct - 0.25 * (e.policy_rate - (e.infl + 1.5)) - 0.05 * Math.max(0, e.tax - 30)
    - 0.12 * Math.max(0, e.infl - 8) - 0.02 * Math.max(0, m0.debtPct - 90) + e.shock + clamp(0.03 * (e.stab - 55), -1.5, 1.5) - 0.35 * pressure + 0.4 * gauss() + (env.growthAdj || 0);
  g = clamp(g, -9, 12);
  const gdp1 = e.gdp * (1 + g / 400) * (1 + clamp(0.004 * fx, -0.03, 0.03));   // GDP เป็นดอลลาร์: ค่าเงินแข็ง/อ่อนมีผลเล็กน้อย

  // --- เงินเฟ้อ ว่างงาน ความมั่นคง
  let infl = e.infl + 0.35 * (2.5 - e.infl) + 0.15 * (g - potential) + 1.0 * printPct - 0.25 * fx + 0.10 * Math.max(0, deficitPct - 6) - 0.12 * (e.policy_rate - (e.infl + 1.5));
  infl = clamp(infl, -4, 250);
  const unemp = clamp(e.unemp + 0.4 * (5 - e.unemp) - 0.30 * (g - potential), 1.5, 40);
  const stabTarget = 62 - 1.3 * Math.max(0, infl - 5) - 1.6 * Math.max(0, unemp - 6) + 1.2 * (welfarePct - 3) + 0.8 * (healthPct - 3) - 2.5 * pressure - 0.08 * Math.max(0, m0.debtPct - 100) + 0.6 * clamp(g, -5, 5);
  const stab = clamp(e.stab + 0.25 * (stabTarget - e.stab), 0, 100);

  // --- การค้าและทุนสำรอง
  const tb = clamp(1.2 * ((e.ind + 0.6 * e.agri) - 38) / 10 - 0.10 * (g - 3) - 0.2 * fx + (env.tbBias || 0), -12, 12);
  let reserves = reservesAfterFlows({ reserves: e.reserves, quarterGdp: quarter, tradeBalancePct: tb, externalInterest: externalInterestQ });
  const reserveCrisis = reserves <= 0 && debts.some(d => FOREIGN.has(d.kind) && d.status !== "repaid");
  reserves = Math.max(0, reserves);

  // --- ประชากร โครงสร้างภาคเศรษฐกิจ
  const pg = clamp(1.4 - 0.45 * Math.log10(Math.max(m0.pc, 300) / 500) + 0.008 * (e.stab - 55), -1.5, 3.5);
  const shift = clamp(0.05 * (1 + Math.log10(Math.max(m0.pc, 500) / 1000)), 0.01, 0.2);
  const agri = Math.max(2, e.agri - shift), serv = e.serv + (e.agri - agri) * 0.7, ind = 100 - agri - serv;

  // v5.0 คลังสุทธิของรัฐบาล (เงินจากรายได้จริง ไม่รวมเงินกู้และเงินพิมพ์): สะสมดุลรายได้−รายจ่าย−ดอกเบี้ยเป็นรายไตรมาส
  const treasury = Math.max(0, (e.treasury || 0) + totalRev - exp - interestQ);
  const out = {
    ...e, pop: e.pop * (1 + pg / 400), gdp: gdp1, agri, ind, serv, growth: g, infl, unemp, stab, cash,
    reserves, money: moneySupplyAfter({ money: e.money, growth: g, inflation: infl, printed: printedQ, taxRevenue: totalRev, governmentSpending: exp, interestCirculation }), invest_pool: e.invest_pool * 0.9, shock: e.shock * 0.75,
    printed_q: 0, printed_total: (e.printed_total || 0) + forced, trade_bal: tb, ticks: (e.ticks || 0) + 1,
    treasury, tax_year: (e.tax_year || 0) + rev, tariff_year: e.tariff_year || 0, export_year: e.export_year || 0, import_year: e.import_year || 0,
    spend_year: (e.spend_year || 0) + exp, interest_year: (e.interest_year || 0) + interestQ,
  };
  // หนี้หลังเปลี่ยนแปลง → เครดิตเรตติ้งใหม่
  const finalDebts = debts.map(d => ({ ...d })).concat(adds.map(a => ({ ...a, id: -1 })));
  const rt = ratingOf(out, finalDebts); out.rating = rt.rating;
  const m1 = metrics(out, finalDebts);

  // --- ผลต่อค่าเงิน: ตอบสนองต่อ "การเปลี่ยนของคะแนนพื้นฐาน" (ไม่ใช่ระดับคะแนน เพื่อไม่ให้ไหลต่อเนื่องเมื่อเศรษฐกิจนิ่ง) + สภาวะสุดโต่ง
  const score = 0.15 * (g - 3) + clamp(0.08 * (e.policy_rate - infl), -0.5, 0.5) - 0.10 * Math.max(0, infl - 4) - 0.012 * Math.max(0, m1.debtPct - 60)
    + 0.05 * clamp(m1.resPct - 10, -10, 20) + 0.06 * tb - 0.03 * Math.max(0, 50 - stab) - 0.35 * printPct - (reserveCrisis ? 0.3 : 0);
  let pct = clamp(0.6 * (score - (e.score || 0)), -1.5, 1.5);
  if (infl > 20) pct -= Math.min(2, (infl - 20) * 0.03);
  out.score = score;
  return { e: out, adds, changed, lenderIncome, forced, rev, otherRev, totalRev, exp, spendingBreakdownQ: Array.isArray(env.spendingBreakdownQ) ? env.spendingBreakdownQ : null, interestQ, domesticInterestQ, externalInterestQ, interestCirculation, printPct, pct: +pct.toFixed(3), notes, reserveCrisis, potential, deficitPct };
}

// ================= ข้อมูลในฐานข้อมูล =================
export const loadEco = async code => (await q("select * from economies where code=?", [code]))[0] || null;
export const loadDebts = async code => await q("select * from econ_debts where code=? and status='active' order by rate desc, id", [code]);
async function ownEco(uid) {
  const [c] = await q("select code,name,country,rate,owner_id,locked from currencies where owner_id=? and coalesce(kind,'rp')='rp' order by created_at limit 1", [uid]);
  if (!c) return { error: "ท่านยังไม่ได้เป็นเจ้าของสกุลเงินโลกโรลเพลย์" };
  const e = await loadEco(c.code);
  if (!e) return { error: "ประเทศของท่านยังไม่ได้ตั้งค่าข้อมูลเศรษฐกิจ ใช้ /economy setup (เลือกพรีเซ็ตคลิกเดียว)", c };
  return { c, e, debts: await loadDebts(c.code) };
}
const SAVE_COLS = ["pop", "gdp", "agri", "ind", "serv", "growth", "infl", "unemp", "stab", "policy_rate", "tax", "spend", "a_edu", "a_health", "a_infra", "a_def", "a_welfare", "a_admin",
  "cash", "reserves", "money", "invest_pool", "shock", "printed_q", "score", "rate_prev", "printed_total", "trade_bal", "ticks",
  "treasury", "tax_year", "tariff_year", "export_year", "import_year", "spend_year", "interest_year"];   // v5.0: คลังสุทธิ (ไม่รวมกู้) ภาษี/ศุลกากร/การค้าสะสมปีปัจจุบัน
const saveSQL = e => `update economies set ${SAVE_COLS.map(c => `${c}=${num(e[c] ?? 0)}`).join(",")},rating=${sq(e.rating)},last_tick=${sq(e.last_tick ?? null)},flags=${sq(e.flags ?? null)} where code=${sq(e.code)};`;
const logSQL = (code, kind, amount, detail) => `insert into econ_log (code,kind,amount,detail) values (${sq(code)},${sq(kind)},${num(amount)},${sq(detail || "")});`;

// ================= แคชรายชื่อประเทศที่ตั้งค่าแล้ว (ใช้กรองสิทธิ์รับเหตุการณ์/ปฏิบัติการ) =================
let PROFILED = new Set(), profiledAt = 0;
export const economyOn = async () => (await getMeta("economy_on")) !== "0";
export async function loadProfiled(force = false) {
  if (!force && Date.now() - profiledAt < 60e3) return PROFILED;
  try { PROFILED = new Set((await q("select code from economies")).map(r => r.code)); profiledAt = Date.now(); } catch (e) { console.error("economy.loadProfiled:", e.message); }
  return PROFILED;
}
export const hasProfile = code => PROFILED.has(String(code || "").toUpperCase());
// คืนรหัสสกุลเงินของผู้ใช้ที่ยังไม่ได้ตั้งค่าข้อมูลประเทศ (เมื่อระบบเศรษฐกิจเปิดอยู่) หรือ null
export async function missingProfile(uid) {
  if (!(await economyOn())) return null;
  const cs = await q("select code from currencies where owner_id=? and coalesce(kind,'rp')='rp'", [uid]);
  await loadProfiled();
  for (const c of cs) if (!PROFILED.has(c.code)) return c.code;
  return null;
}
export const profileBlockText = code => `ประเทศ **${code}** ยังไม่ได้ตั้งค่าข้อมูลเศรษฐกิจ (ประชากร GDP ภาษี ฯลฯ) ระบบต้องทราบก่อนจึงจะคำนวณเศรษฐกิจและใช้ระบบปฏิสัมพันธ์ได้ ใช้ \`/economy setup\` เลือกพรีเซ็ตได้ในคลิกเดียว`;

// ================= สร้างโปรไฟล์ประเทศ =================
async function createProfile(c, o) {
  const p = PRESETS[o.preset] || PRESETS.dev;
  const pop = clamp(o.pop ?? p.pop, ...BOUNDS.pop), pc = clamp(o.pc ?? p.pc, ...BOUNDS.pc), tax = clamp(o.tax ?? p.tax, ...BOUNDS.tax), debtPct = clamp(o.debt ?? p.debt, ...BOUNDS.debt);
  let agri = clamp(o.agri ?? p.agri, 1, 80), ind = clamp(o.ind ?? p.ind, 5, 80);
  if (agri + ind > 95) ind = 95 - agri;
  const gdp = pop * pc, serv = 100 - agri - ind;
  const e = { code: c.code, pop, gdp, agri, ind, serv, growth: 3, infl: 2.5, unemp: 5, stab: 65, policy_rate: p.rate, tax, spend: clamp(tax - 1, EC.spendMin, EC.spendMax),     // เริ่มต้นเกินดุลปฐมภูมิเล็กน้อย พอครอบคลุมดอกเบี้ยหนี้เริ่มต้น (ไม่ให้ทุกประเทศขาดดุลเรื้อรังตั้งแต่วันแรก)
    a_edu: 20, a_health: 15, a_infra: 20, a_def: 10, a_welfare: 25, a_admin: 10, cash: 0.03 * gdp, reserves: p.res / 100 * gdp, money: 0.9 * gdp, invest_pool: 0, shock: 0, printed_q: 0,
    score: 0, rate_prev: c.rate, rating: "BBB", printed_total: 0, trade_bal: 0, treasury: 0, tax_year: 0, tariff_year: 0, export_year: 0, import_year: 0, spend_year: 0, interest_year: 0, gov: o.gov || null, capital: o.capital || null, ticks: 0 };
  const dom = debtPct / 100 * gdp * 0.7, fgn = debtPct / 100 * gdp * 0.3;
  const tmp = [{ kind: "domestic", principal: dom, rate: 0, status: "active" }, { kind: "foreign", principal: fgn, rate: 0, status: "active" }];
  e.rating = ratingOf(e, tmp).rating;
  const st = [`delete from economies where code=${sq(c.code)};`, `delete from econ_debts where code=${sq(c.code)} and purpose='initial';`,
    `insert into economies (${["code", ...SAVE_COLS.filter(k => !["score", "rate_prev"].includes(k)), "rating", "gov", "capital"].join(",")},score,rate_prev) values (${[sq(c.code), ...SAVE_COLS.filter(k => !["score", "rate_prev"].includes(k)).map(k => num(e[k] ?? 0)), sq(e.rating), sq(e.gov), sq(e.capital)].join(",")},0,${num(c.rate)});`];
  if (dom > 0) st.push(`insert into econ_debts (code,kind,principal,rate,purpose) values (${sq(c.code)},'domestic',${num(dom)},${num(baseRate("domestic", e, e.rating))},'initial');`);
  if (fgn > 0) st.push(`insert into econ_debts (code,kind,principal,rate,purpose) values (${sq(c.code)},'foreign',${num(fgn)},${num(baseRate("foreign", e, e.rating))},'initial');`);
  st.push(logSQL(c.code, "setup", gdp, `preset=${o.preset || "custom"} pop=${Math.round(pop)} pc=${Math.round(pc)} tax=${tax} debt=${debtPct}%`));
  await q(st.join("\n"));
  await loadProfiled(true);
  return await loadEco(c.code);
}

// ================= ตัวสร้างข้อความ =================
const row = (...b) => new ActionRowBuilder().addComponents(...b);
function presetMenu(code, note = "") {
  const menu = new StringSelectMenuBuilder().setCustomId(`ec:preset:${code}`).setPlaceholder("เลือกลักษณะประเทศของท่าน")
    .addOptions(Object.entries(PRESETS).map(([k, p]) => ({ label: p.th, value: k, description: `ประชากร ${people(p.pop)} · รายได้/หัว ${usd(p.pc)}/ปี · GDP ${usd(p.pop * p.pc)}`.slice(0, 100) })));
  return { embeds: [new EmbedBuilder().setColor(COL.gold).setTitle(`ตั้งค่าเศรษฐกิจประเทศ ${code}`)
    .setDescription(`โลก RP ใช้ระบบเศรษฐกิจจริง: ประชากร GDP รายได้ต่อหัว งบประมาณ หนี้ ดอกเบี้ย และเงินเฟ้อ ทุกอย่างเดินเองทุกไตรมาส (${EC.tickLabel}) ท่านตัดสินใจเฉพาะเรื่องใหญ่\n\n**เลือกพรีเซ็ตคลิกเดียว** แล้วปรับรายละเอียดเองได้ภายใน ${EC.setupLockHours} ชั่วโมงด้วย \`/economy setup\` (ใส่ประชากร รายได้ต่อหัว ภาษี หนี้ ฯลฯ ได้เอง) หลังจากนั้นข้อมูลเริ่มต้นถูกล็อก การเปลี่ยนแปลงต้องเกิดจากนโยบายในเกม\n\nต้องตั้งค่าก่อนจึงจะใช้ปฏิบัติการ ความร่วมมือ เทรด สหภาพ และรับเหตุการณ์ได้${note ? "\n\n" + note : ""}`).setFooter(foot())],
  components: [row(menu)] };
}
export async function promptOwner(code, uid, note = "") { const ok = await dm(uid, presetMenu(code, note), true); return ok; }
export async function promptIfNeeded(uid) { try { const code = await missingProfile(uid); if (code) await promptOwner(code, uid); } catch (e) { console.error("economy.promptIfNeeded:", e.message); } }

const warnLines = (e, m) => [
  e.infl > 10 && `⚠ เงินเฟ้อสูง ${f1(e.infl)}% ต่อปี`, m.debtPct > 100 && `⚠ หนี้สาธารณะเกิน GDP (${f1(m.debtPct)}%)`, e.stab < 35 && `⚠ ความมั่นคงต่ำ (${f1(e.stab)}/100) เสี่ยงความไม่สงบ`,
  e.reserves <= 0 && `⚠ ทุนสำรองหมด`, e.unemp > 15 && `⚠ ว่างงานสูง ${f1(e.unemp)}%`, e.growth < -2 && `⚠ เศรษฐกิจหดตัว ${f1(e.growth)}%`,
].filter(Boolean);

function overviewEmbed(c, e, debts) {
  const m = metrics(e, debts), rt = ratingOf(e, debts);
  const byKind = k => debtSum(debts, d => d.kind === k);
  const debtLine = Object.keys(KIND_TH).filter(k => byKind(k) > 0).map(k => `${KIND_TH[k]} ${usd(byKind(k))}`).join(" · ") || "ไม่มีหนี้";
  const w = warnLines(e, m);
  const emb = new EmbedBuilder().setColor(e.growth >= 0 ? COL.blue : COL.down).setTitle(`${c.country || c.code} (${c.code}) · เศรษฐกิจ`)
    .setDescription(`${[e.gov, e.capital && `เมืองหลวง ${e.capital}`].filter(Boolean).join(" · ") || "ยังไม่ระบุระบอบการปกครอง"} · ไตรมาสที่ ${e.ticks}${w.length ? "\n" + w.join("\n") : ""}`)
    .addFields(
      { name: "ขนาดเศรษฐกิจ", value: `GDP **${usd(e.gdp)}**\nประชากร ${people(e.pop)}\nรายได้ต่อหัว **${usd(m.pc)}**/ปี\nภาค: เกษตร ${f1(e.agri)}% · อุตสาหกรรม ${f1(e.ind)}% · บริการ ${f1(e.serv)}%`, inline: true },
      { name: "ภาวะเศรษฐกิจ", value: `โต **${sgn(e.growth)}**/ปี\nเงินเฟ้อ ${f1(e.infl)}%\nว่างงาน ${f1(e.unemp)}%\nความมั่นคง ${f1(e.stab)}/100\nดุลการค้า ${sgn(e.trade_bal)} GDP`, inline: true },
      { name: "การคลังและหนี้", value: `รายได้ ${f1(e.tax)}% · รายจ่าย ${f1(e.spend)}% (ดุล ${sgn(-m.deficitPct)} GDP)\nเงินคงคลัง ${usd(e.cash)}\n**หนี้ ${usd(m.debt)} (${f1(m.debtPct)}% GDP)** ดอกเบี้ย ${f1(m.interestPct)}% GDP/ปี\n${debtLine}` },
      { name: "การเงิน", value: `ดอกเบี้ยนโยบาย **${f1(e.policy_rate)}%** · ทุนสำรอง ${usd(e.reserves)} (${f1(m.resPct)}% GDP)\nปริมาณเงิน/GDP ${m.moneyGdp.toFixed(2)} · พิมพ์เงินสะสม ${usd(e.printed_total || 0)}`, inline: true },
      { name: "คลังสุทธิและการค้า (ปีนี้)", value: `เงินคลังสุทธิ (ไม่รวมเงินกู้) **${usd(e.treasury || 0)}**\nเงินสดรวม (รวมเงินกู้/พิมพ์เงิน) ${usd(e.cash)}\nภาษีสะสมปี ${usd(e.tax_year || 0)} · ศุลกากรสะสมปี ${usd(e.tariff_year || 0)}\nส่งออก ${usd(e.export_year || 0)} · นำเข้า ${usd(e.import_year || 0)} (ดุล ${sgn((e.export_year || 0) - (e.import_year || 0))})`, inline: true },
      { name: "เครดิตเรตติ้ง", value: `**${rt.rating}**\nกู้ในประเทศได้ถึง ${usd(RT[rt.rating].dom * e.gdp)}\nกู้ต่างประเทศได้ถึง ${usd(RT[rt.rating].fgn * e.gdp)}`, inline: true },
      { name: "งบรายจ่ายรัฐ (สัดส่วน)", value: `การศึกษา ${f1(e.a_edu)}% · สาธารณสุข ${f1(e.a_health)}% · โครงสร้างพื้นฐาน ${f1(e.a_infra)}%\nกลาโหม ${f1(e.a_def)}% · สวัสดิการ ${f1(e.a_welfare)}% · บริหาร ${f1(e.a_admin)}%` })
    .setFooter(foot());
  return emb;
}

// ================= ตัวตั้งเวลารายวัน (ไตรมาส) =================
let ticking = false;
const MAX_CATCHUP_QUARTERS = 8;   // บอตดับ/ฐานข้อมูลล่ม: ย้อนประมวลผลไตรมาสที่ตกหล่นได้สูงสุดกี่ไตรมาส (ไตรมาสละ 12 ชั่วโมงจริง)
// รหัสไตรมาสที่ยังไม่เคยประมวลผลหลัง priorDay จนถึงก่อนไตรมาสปัจจุบัน เรียงจากเก่าไปใหม่ (ฟังก์ชันล้วน ทดสอบได้)
export function missedQuarterKeys(priorDay, now = new Date(), max = MAX_CATCHUP_QUARTERS) {
  if (!priorDay) return [];
  const current = slotNow(now), keys = [];
  for (let k = 1; k <= max + 1; k++) {
    const key = slotNow(new Date(now.getTime() - k * 12 * 3600e3));
    if (key === current || keys.includes(key)) continue;
    if (key <= String(priorDay)) break;
    keys.push(key);
  }
  return keys.reverse().slice(-max);
}
export async function tick({ force = false } = {}) {
  if (ticking) return { skipped: "busy" };
  ticking = true;
  try {
    if (!(await economyOn())) return { skipped: "off" };
    await sweepEconomicNetworkEvents().catch(error => console.error("[economic-network] scheduled sweep:", error?.message || error));
    const day = slotNow(); // ไตรมาสอนิจิน 12 ชั่วโมงจริง
    const total = { n: 0, moved: 0, failed: [], caughtUp: 0 };
    // ย้อนทำไตรมาสที่ตกหล่น (เช่น บอตหรือฐานข้อมูลล่ม) ตามลำดับก่อนไตรมาสปัจจุบัน ไม่เช่นนั้นภาษีและรายจ่ายช่วงนั้นหายไปถาวร
    if (!force) {
      for (const key of missedQuarterKeys(await getMeta("eco_day"))) {
        const r = await runCycle(key, { quiet: true, catchUp: true });
        if (r.error) throw new Error(r.error);
        total.n += r.n || 0; total.caughtUp += r.n || 0; total.failed.push(...(r.failed || []));
        if (r.failed?.length) break;   // ไตรมาสนี้ยังไม่ครบ: ห้ามข้ามไปไตรมาสถัดไปเพราะยอดคลังต้องต่อเนื่อง
      }
    }
    if (total.failed.length) return total;
    const r = await runCycle(day, { force });
    if (r.skipped) return total.n ? { ...total, skipped: r.skipped } : r;
    return { ...total, n: total.n + (r.n || 0), moved: r.moved || 0, failed: r.failed || [] };
  } catch (e) { console.error("economy.tick:", e.message); return { error: e.message }; }
  finally { ticking = false; }
}

async function runCycle(day, { force = false, quiet = false, catchUp = false } = {}) {
  try {
    const priorDay = await getMeta("eco_day");
    const frozenCodes = await rest.frozenCodesNow();
    const es = (await q("select * from economies")).filter(row => !frozenCodes.has(String(row.code).toUpperCase()));
    if (!es.length) { await setMeta("eco_day", day); return { n: 0 }; }
    const debtsAll = await q("select * from econ_debts where status='active'");
    const byCode = new Map();
    for (const d of debtsAll) (byCode.get(d.code) || byCode.set(d.code, []).get(d.code)).push(d);
    const rates = new Map((await q("select code,rate,locked from currencies")).map(r => [r.code, r]));
    const press = new Map((await q("select code,coalesce(sum(units),0) as u from pressures where status='active' group by code").catch(() => [])).map(r => [r.code, Number(r.u)]));
    const extMap = new Map((await q("select * from econ_ext").catch(() => [])).map(r => [r.code, r]));
    // ค่าเฉลี่ยถ่วงน้ำหนักต่อหัวจากทุกประเทศ เป็นฐานให้ประเทศที่ยังไม่ได้กรอกรายรับ/รายจ่าย
    const fiscalBenchmarks = weightedFiscalBenchmarks(es.map(row => ({ ...row, ...(extMap.get(row.code) || {}) })));
    const completedRows = await q("select code from economy_tick_runs where cycle_key=?", [day]);
    const completed = new Set(completedRows.map(r => r.code));
    const processable = es.filter(e => rates.has(e.code));
    const [pendingPaymentCount] = await q("select count(*) as n from economy_lender_payments where cycle_key=? and applied=0", [day]);
    const [pendingPhaseCount] = await q("select count(*) as n from economy_tick_runs where cycle_key=? and phase_done=0", [day]);
    // eco_day อย่างเดียวไม่ใช่หลักฐานว่ารอบครบ: รุ่นเก่าอาจเขียน marker ก่อนจบ หรือค้างตอนจัดเฟส/จ่ายดอกเบี้ย
    if (tickCycleComplete({ force, priorDay, day, processableCodes: processable.map(e => e.code), completedCodes: completed,
      pendingPayments: pendingPaymentCount?.n || 0, pendingPhases: pendingPhaseCount?.n || 0 })) return { skipped: "done" };
    const results = [], failed = [];

    for (const e of es) {
      const cur = rates.get(e.code);
      if (!cur || completed.has(e.code)) continue;
      // ย้อนไตรมาสเฉพาะประเทศที่เคยเดินรอบมาแล้วและยังไม่ถึงไตรมาสนั้น (ประเทศที่เพิ่งตั้งค่าไม่ถูกย้อนเก็บภาษีก่อนเกิด)
      if (catchUp && (!e.last_tick || String(e.last_tick) >= day)) continue;
      try {
      const code = sq(e.code), cycle = sq(day);
      const guard = `not exists (select 1 from economy_tick_runs where code=${code} and cycle_key=${cycle})`;
      const ext = extMap.get(e.code);
      // ข้อมูลภาษี/งบที่รายงานใช้เป็นฐานกระแสเงินสดรายไตรมาสด้วย และยังปรับสมมติฐานนโยบายผ่าน deriveBindings ตามเพดานเดิม
      const binding = deriveBindings(e, ext, byCode.get(e.code) || []);
      const current = { ...e, ...binding.patch };
      const fxPct = e.rate_prev > 0 ? (cur.rate / e.rate_prev - 1) * 100 : 0;
      const fiscal = fiscalQuarterPlan({ economy: current, ext: ext || {}, benchmarks: fiscalBenchmarks });
      const r = stepEconomy(current, byCode.get(e.code) || [], {
        fxPct, pressure: press.get(e.code) || 0, ...bindEnv(ext, current),
        taxRevenueQ: fiscal.taxRevenueQ, otherRevenueQ: fiscal.otherRevenueQ, governmentSpendingQ: fiscal.governmentSpendingQ,
        spendingBreakdownQ: fiscal.spendingBreakdownQ,
      });
      r.e.rate_prev = cur.rate; r.e.last_tick = day; r.e.flags = e.flags;

      const statements = [];
      statements.push(saveSQL(r.e).replace(`where code=${code};`, `where code=${code} and ${guard};`));
      for (const debt of binding.addDebts) statements.push(`insert into econ_debts (code,kind,lender,principal,rate,purpose)
        select ${code},${sq(debt.kind)},NULL,${num(debt.principal)},${num(debt.rate)},'declared' where ${guard};`);
      if ("treasury" in binding.patch) {
        const delta = Number(binding.patch.treasury) - Number(e.treasury || 0);
        statements.push(`insert into treasury_ledger (code,kind,amount,signed,balance_after,category,purpose,by_id,source,circulation)
          select ${code},'calibrate',${num(Math.abs(delta))},${num(delta)},${num(binding.patch.treasury)},'calibrate',${sq("ปรับยอดตามข้อมูลการคลังที่รายงาน")},'SYSTEM','system',0 where ${guard};`);
      }
      const bindStamps = [binding.taxFlow && "bound_tax_at=datetime('now')", binding.allocFlow && "bound_alloc_at=datetime('now')",
        binding.stock && "bound_stock_at=datetime('now')", binding.debts && "bound_debt_at=datetime('now')"].filter(Boolean);
      if (bindStamps.length) statements.push(`update econ_ext set ${bindStamps.join(",")} where code=${code} and ${guard};`);
      if (binding.changed) statements.push(`insert into econ_log (code,kind,amount,detail)
        select ${code},'bind',0,${sq(binding.notes.join(" | ").slice(0, 900))} where ${guard};`);

      const ledgerRow = (entry) => {
        if (!(entry.amount > 0)) return;
        const ref = sq(`eco:${day}:${e.code}:${entry.suffix}`);
        statements.push(`insert or ignore into treasury_ledger
          (code,kind,amount,signed,balance_after,category,purpose,by_id,source,ref,circulation)
          select ${code},${sq(entry.kind)},${num(entry.amount)},${num(entry.signed)},${num(entry.balance)},${sq(entry.category)},${sq(entry.purpose)},'SYSTEM','system',${ref},${num(entry.circulation)} where ${guard};`);
      };
      for (const entry of quarterLedgerEntries({ treasury: current.treasury, taxRevenue: r.rev, otherIncome: r.otherRev,
        otherIncomeBreakdown: fiscal.otherRevenueBreakdownQ, governmentSpending: r.exp,
        spendingBreakdown: r.spendingBreakdownQ, domesticInterest: r.domesticInterestQ, externalInterest: r.externalInterestQ })) ledgerRow(entry);

      statements.push(`insert into econ_history (code,day,gdp,pop,growth,infl,unemp,debt,reserves,rating,stab)
        select ${code},${cycle},${num(r.e.gdp)},${num(r.e.pop)},${num(r.e.growth)},${num(r.e.infl)},${num(r.e.unemp)},
        ${num(debtSum([...(byCode.get(e.code) || []).map(d => ({ ...d, principal: r.changed.has(d.id) ? r.changed.get(d.id) : d.principal })), ...r.adds]))},
        ${num(r.e.reserves)},${sq(r.e.rating)},${num(r.e.stab)} where ${guard}
        and not exists (select 1 from econ_history where code=${code} and day=${cycle});`);

      for (const [id, principal] of r.changed) {
        statements.push(principal < 1
          ? `update econ_debts set principal=0,status='repaid' where id=${Number(id)} and code=${code} and ${guard};`
          : `update econ_debts set principal=${num(principal)} where id=${Number(id)} and code=${code} and ${guard};`);
      }
      for (const debt of r.adds) statements.push(`insert into econ_debts (code,kind,lender,principal,rate,purpose)
        select ${code},${sq(debt.kind)},NULL,${num(debt.principal)},${num(debt.rate)},'auto' where ${guard};`);
      if (r.forced > 0) statements.push(`insert into econ_log (code,kind,amount,detail)
        select ${code},'forced_print',${num(r.forced)},'เพดานกู้เต็ม ธนาคารกลางพิมพ์เงินอุดงบ' where ${guard};`);
      for (const [lender, amount] of r.lenderIncome) {
        statements.push(`insert or ignore into economy_lender_payments (debtor_code,cycle_key,lender_code,amount,applied)
          select ${code},${cycle},${sq(lender)},${num(amount)},0 where ${guard};`);
      }

      if ((r.e.ticks || 0) > 0 && (r.e.ticks || 0) % 4 === 0) {
        const fy = Math.ceil(r.e.ticks / 4);
        statements.push(`insert or ignore into economy_fiscal_years
          (code,fiscal_year,tax_total,tariff_total,export_total,import_total,spend_total,interest_total,gdp,population)
          select ${code},${fy},${num(r.e.tax_year)},${num(r.e.tariff_year)},${num(r.e.export_year)},${num(r.e.import_year)},
          ${num(r.e.spend_year)},${num(r.e.interest_year)},${num(r.e.gdp)},${num(r.e.pop)} where ${guard};`);
        statements.push(`update economies set tax_year=0,tariff_year=0,export_year=0,import_year=0,spend_year=0,interest_year=0 where code=${code} and ${guard};`);
      }
      statements.push(`insert or ignore into economy_tick_runs
        (code,cycle_key,pct,locked,old_rating,new_rating,growth,infl,gdp,forced,reserve_crisis)
        values (${code},${cycle},${num(r.pct)},${cur.locked ? 1 : 0},${sq(e.rating)},${sq(r.e.rating)},${num(r.e.growth)},${num(r.e.infl)},${num(r.e.gdp)},${num(r.forced)},${r.reserveCrisis ? 1 : 0});`);

      // D1 batch เป็น transaction: หากเขียนข้อมูลส่วนใดไม่สำเร็จ จะไม่ทำเครื่องหมายว่ารอบนี้เสร็จ
      await qBatch(statements);
      results.push({ e, r, cur, old: e.rating });
      } catch (err) {
        // ประเทศหนึ่งล้มเหลวต้องไม่ทำให้ประเทศอื่นไม่ได้รับภาษี/ถูกหักรายจ่าย; batch เป็น transaction จึงไม่มีข้อมูลค้างครึ่งทาง
        failed.push(e.code);
        console.error(`[economy] ประมวลผลไตรมาส ${day} ของ ${e.code} ไม่สำเร็จ (${err?.code || "ERROR"}):`, err?.message || err);
      }
    }

    // รวมดอกเบี้ยที่ประเทศผู้กู้จ่ายให้ประเทศผู้ให้กู้ หลังบันทึกเศรษฐกิจทุกประเทศแล้ว
    // ป้องกันการเขียนทับทุนสำรอง หากประเทศผู้ให้กู้ถูกประมวลผลทีหลังในลูปเดียวกัน
    const paymentLenders = await q("select distinct lender_code from economy_lender_payments where cycle_key=? and applied=0", [day]);
    for (const item of paymentLenders) {
      const lender = sq(item.lender_code), cycle = sq(day);
      await qBatch([
        `update economies set reserves=coalesce(reserves,0)+(select coalesce(sum(amount),0) from economy_lender_payments where lender_code=${lender} and cycle_key=${cycle} and applied=0) where code=${lender};`,
        `update economy_lender_payments set applied=1 where lender_code=${lender} and cycle_key=${cycle} and applied=0;`,
      ]);
    }

    // ประมวลผลเฟสค่าเงินที่ยังค้างจากรอบนี้ แม้บอทจะรีสตาร์ตหลังบันทึกเศรษฐกิจแล้วก็ตาม
    let moved = 0;
    const pendingPhases = await q("select * from economy_tick_runs where cycle_key=? and phase_done=0", [day]);
    for (const item of pendingPhases) {
      try {
        if (!catchUp && !item.locked && Math.abs(Number(item.pct) || 0) >= 0.03) {
          await phases.scheduleSrc(`econ:${item.code}:${day}`, item.code, Number(item.pct), "ปัจจัยพื้นฐานทางเศรษฐกิจ", "เศรษฐกิจ");
          moved++;
        }
        await q("update economy_tick_runs set phase_done=1 where code=? and cycle_key=?", [item.code, day]);
      } catch (err) { console.error("economy phases:", err.message); }
    }
    if (moved) await phases.tick().catch(() => {});
    await loadProfiled(true);
    if (!quiet) await notifyAndReport(results, day).catch(err => console.error("economy.notifyAndReport:", err.message));
    // ตราประจำรอบเขียนหลังประมวลผลครบเท่านั้น หาก D1 ล้มกลางทาง รอบถัดไปจะทำต่อเฉพาะประเทศที่ยังไม่สำเร็จ
    if (!failed.length) await setMeta("eco_day", day);
    console.log(`[economy] ไตรมาสของ ${day}${catchUp ? " (ย้อนหลัง)" : ""}: ${results.length} ประเทศ ปรับค่าเงิน ${moved}${failed.length ? ` · ล้มเหลว ${failed.join(",")}` : ""}`);
    return { n: results.length, moved, failed };
  } catch (e) { console.error("economy.cycle:", e.message); return { error: e.message }; }
}

async function notifyAndReport(results, day) {
  const lines = [];
  for (const { e, r, cur } of results) {
    try {
    const owner = (await q("select owner_id,country from currencies where code=?", [e.code]))[0];
    const flags = (() => { try { const f = JSON.parse(e.flags || "{}"); return f && typeof f === "object" && !Array.isArray(f) ? f : {}; } catch { return {}; } })();   // flags เป็น "null"/ตัวเลข/อาร์เรย์ได้ ห้ามทำให้ไล่แจ้งเตือนล้ม
    const may = key => (r.e.ticks - (flags[key] ?? -99)) >= 7 ? (flags[key] = r.e.ticks, true) : false;
    const msgs = [];
    if (r.e.rating !== e.rating) { const up = RATINGS.indexOf(r.e.rating) < RATINGS.indexOf(e.rating); msgs.push(`เครดิตเรตติ้ง${up ? "ปรับขึ้น" : "ถูกปรับลด"}จาก ${e.rating} เป็น **${r.e.rating}**`); lines.push(`${e.code}: เรตติ้ง ${e.rating} → ${r.e.rating}`); }
    if (r.forced > 0 && may("forced")) msgs.push(`เพดานการกู้เต็ม ธนาคารกลางต้องพิมพ์เงิน ${usd(r.forced)} อุดงบประมาณ เงินเฟ้อจะเร่งขึ้น (ลดรายจ่าย/ขึ้นภาษี หรือขอกู้ธนาคารโลกได้)`);
    if (r.e.infl > 10 && may("infl")) msgs.push(`เงินเฟ้อสูง ${f1(r.e.infl)}% ต่อปี ลองขึ้นดอกเบี้ยนโยบายหรือลดการพิมพ์เงิน`);
    if (r.e.stab < 30 && may("stab")) msgs.push(`ความมั่นคงต่ำ ${f1(r.e.stab)}/100 ประชาชนไม่พอใจ ลองเพิ่มสวัสดิการ/ลดเงินเฟ้อ`);
    if (r.reserveCrisis && may("res")) msgs.push("ทุนสำรองหมด ขณะมีหนี้ต่างประเทศ ค่าเงินถูกกดดัน");
    if (msgs.length) {
      await q("update economies set flags=? where code=?", [JSON.stringify(flags), e.code]).catch(() => {});
      if (owner?.owner_id) await dm(owner.owner_id, { embeds: [new EmbedBuilder().setColor(COL.gold).setTitle(`แจ้งเตือนเศรษฐกิจ ${e.code}`).setDescription(msgs.join("\n")).setFooter(foot())] }).catch(() => {});
    }    } catch (err) { console.error(`economy.notify ${e.code}:`, err?.message || err); }
  }
  const rs = results.map(x => ({ code: x.e.code, g: x.r.e.growth, i: x.r.e.infl, gdp: x.r.e.gdp, debt: 0 }));
  if (!rs.length) return;
  const top = [...rs].sort((a, b) => b.g - a.g).slice(0, 3), low = [...rs].sort((a, b) => a.g - b.g).slice(0, 3), inf = [...rs].sort((a, b) => b.i - a.i).slice(0, 3);
  const emb = new EmbedBuilder().setColor(COL.blue).setTitle(`รายงานเศรษฐกิจโลก · ${day}`)
    .setDescription(`${results.length} ประเทศ · GDP รวม ${usd(rs.reduce((a, x) => a + x.gdp, 0))}`)
    .addFields({ name: "โตเร็วสุด", value: top.map(x => `${x.code} ${sgn(x.g)}`).join("\n"), inline: true }, { name: "โตช้า/หดตัว", value: low.map(x => `${x.code} ${sgn(x.g)}`).join("\n"), inline: true },
      { name: "เงินเฟ้อสูงสุด", value: inf.map(x => `${x.code} ${f1(x.i)}%`).join("\n"), inline: true });
  if (lines.length) emb.addFields({ name: "เปลี่ยนแปลงเครดิตเรตติ้ง", value: lines.slice(0, 12).join("\n") });
  await feed.post("economy", { embeds: [emb.setFooter(foot()).setTimestamp()] });
}

// ช็อกจากเหตุการณ์ที่ยอมรับแล้ว: ผลต่อค่าเงิน x% ≈ ช็อกการเติบโต 0.4x จุดร้อยละต่อปี ค่อยๆ จางลงวันละ 25%
export async function shock(code, impactPct, kind = "event") {
  try {
    code = String(code || "").trim().toUpperCase();
    if (await rest.isCurrencyFrozen(code)) return false;
    if (!hasProfile(code)) await loadProfiled();
    if (!hasProfile(code)) return false;
    const v = clamp(Number(impactPct) * 0.4, -6, 6);
    const [eco] = await q("select gdp from economies where code=?", [code]);
    const gdp = Math.max(1, Number(eco?.gdp) || 1);
    const kindText = String(kind || "event").toLowerCase();
    const eventType = /sanction|embargo|blockade/.test(kindText) ? "sanction"
      : /aid|relief|assistance/.test(kindText) && v > 0 ? "aid"
      : v < 0 ? "crisis" : "economic_policy";
    const amountUsd = gdp * clamp(Math.abs(v) / 100, 0, 0.15);
    const category = /market|bubble|bank|finance|currency|debt/.test(kindText) ? "finance"
      : /energy|fuel|power/.test(kindText) ? "energy"
      : /agri|farm|food/.test(kindText) ? "agriculture"
      : /industry|factory|production/.test(kindText) ? "industry"
      : /infra|road|rail|port|transport/.test(kindText) ? "infrastructure"
      : /health|hospital|medical/.test(kindText) ? "health"
      : /education|school|university|research/.test(kindText) ? "education"
      : /trade|export|import/.test(kindText) ? "trade" : "other";
    const event = { ref: `shock:${code}:${randomUUID()}`, originCode: code, eventType, category,
      amountUsd, polarity: Math.sign(v) || 1, details: `เหตุการณ์เศรษฐกิจ ${String(kind || "event").slice(0, 120)} · shock ${v.toFixed(3)}` };
    await qBatch([
      `update economies set shock=max(-8,min(8,shock+${num(v)})) where code=${sq(code)};`,
      `insert into econ_log (code,kind,amount,detail) values (${sq(code)},'shock',${num(v)},${sq(String(kind || "event").slice(0, 240))});`,
      economicNetworkEventSql(event),
    ]);
    try { await recordEconomicNetworkEvent(event); }
    catch (error) { console.error(`[economic-network] shock ${code}:`, error?.message || error); }
    return true;
  } catch (e) { console.error("economy.shock:", e.message); return false; }
}

// ================= คำสั่ง =================
const N = (o, name, desc, lo, hi, req = false) => o.setName(name).setDescription(desc).setMinValue(lo).setMaxValue(hi).setRequired(req);
export const commands = [
  new SlashCommandBuilder().setName("economy").setDescription("เศรษฐกิจประเทศ: GDP ประชากร งบประมาณ หนี้ ดอกเบี้ย เงินเฟ้อ (ไม่ใช้ AI)")
    .addSubcommand(s => s.setName("overview").setDescription("ดูภาพรวมเศรษฐกิจของท่านหรือประเทศอื่น")
      .addStringOption(o => o.setName("code").setDescription("รหัสสกุลเงินประเทศอื่น (เว้นว่าง = ของท่าน)").setMaxLength(8)))
    .addSubcommand(s => s.setName("setup").setDescription("ตั้งค่าข้อมูลประเทศ (ต้องทำก่อนใช้ระบบปฏิสัมพันธ์)")
      .addStringOption(o => o.setName("preset").setDescription("ลักษณะประเทศ").setRequired(true).addChoices(...Object.entries(PRESETS).map(([value, p]) => ({ name: p.th, value }))))
      .addNumberOption(o => N(o, "population", "ประชากร (คน) แทนค่าพรีเซ็ต", BOUNDS.pop[0], BOUNDS.pop[1]))
      .addNumberOption(o => N(o, "income", "รายได้ต่อหัวต่อปี (USD) แทนค่าพรีเซ็ต", BOUNDS.pc[0], BOUNDS.pc[1]))
      .addNumberOption(o => N(o, "tax", "รายได้รัฐ % ของ GDP", EC.taxMin, EC.taxMax))
      .addNumberOption(o => N(o, "debt", "หนี้สาธารณะเริ่มต้น % ของ GDP", 0, 400))
      .addNumberOption(o => N(o, "agri", "สัดส่วนภาคเกษตร %", 1, 80))
      .addNumberOption(o => N(o, "industry", "สัดส่วนภาคอุตสาหกรรม %", 5, 80))
      .addStringOption(o => o.setName("government").setDescription("ระบอบการปกครอง").addChoices(...GOV_TH.map(g => ({ name: g, value: g }))))
      .addStringOption(o => o.setName("capital").setDescription("เมืองหลวง").setMaxLength(40)))
    .addSubcommand(s => s.setName("budget").setDescription("ตั้งภาษี รายจ่าย และสัดส่วนงบ (เปลี่ยนได้ไตรมาสละครั้ง = 12 ชั่วโมงจริง)")
      .addNumberOption(o => N(o, "tax", "รายได้รัฐ % GDP (ขยับได้ครั้งละไม่เกิน 5 จุด)", EC.taxMin, EC.taxMax))
      .addNumberOption(o => N(o, "spend", "รายจ่ายรัฐ % GDP", EC.spendMin, EC.spendMax))
      .addNumberOption(o => N(o, "education", "สัดส่วนงบการศึกษา", 0, 100)).addNumberOption(o => N(o, "health", "สัดส่วนงบสาธารณสุข", 0, 100))
      .addNumberOption(o => N(o, "infrastructure", "สัดส่วนงบโครงสร้างพื้นฐาน", 0, 100)).addNumberOption(o => N(o, "defense", "สัดส่วนงบกลาโหม", 0, 100))
      .addNumberOption(o => N(o, "welfare", "สัดส่วนงบสวัสดิการ", 0, 100)).addNumberOption(o => N(o, "admin", "สัดส่วนงบบริหารราชการ", 0, 100)))
    .addSubcommand(s => s.setName("rate").setDescription("ตั้งดอกเบี้ยนโยบายของธนาคารกลาง (ขยับได้ครั้งละไม่เกิน 2.5 จุด ไตรมาสละครั้ง (12 ชั่วโมงจริง))")
      .addNumberOption(o => N(o, "value", "ดอกเบี้ยนโยบาย % ต่อปี", EC.minRate, EC.maxRate, true)))
    .addSubcommand(s => s.setName("borrow").setDescription("กู้เงิน (ต้องระบุแหล่งที่มาของเงินและวัตถุประสงค์)")
      .addNumberOption(o => N(o, "percent", `จำนวนเงินกู้ % ของ GDP (ไม่เกิน ${EC.borrowCapPct})`, 0.1, EC.borrowCapPct, true))
      .addStringOption(o => o.setName("source").setDescription("แหล่งที่มาของเงิน").setRequired(true).addChoices(...Object.entries(KIND_TH).map(([value, name]) => ({ name, value }))))
      .addStringOption(o => o.setName("purpose").setDescription("วัตถุประสงค์การใช้เงิน").setRequired(true).addChoices(...Object.entries(PURPOSE_TH).map(([value, name]) => ({ name: name.slice(0, 100), value }))))
      .addStringOption(o => o.setName("lender").setDescription("รหัสสกุลเงินประเทศผู้ให้กู้ (เฉพาะแหล่ง 'กู้จากประเทศอื่น')").setMaxLength(8))
      .addNumberOption(o => N(o, "interest", "ดอกเบี้ยที่เสนอ % ต่อปี (เฉพาะกู้จากประเทศอื่น)", 0, 25)))
    .addSubcommand(s => s.setName("repay").setDescription("ใช้เงินคงคลังไถ่ถอนหนี้")
      .addNumberOption(o => N(o, "percent", "จำนวน % ของ GDP", 0.05, 100, true))
      .addStringOption(o => o.setName("source").setDescription("หนี้ประเภทไหน").setRequired(true).addChoices(...Object.entries(KIND_TH).map(([value, name]) => ({ name, value }))))
      .addStringOption(o => o.setName("lender").setDescription("ผู้ให้กู้ (เฉพาะกู้จากประเทศอื่น)").setMaxLength(8)))
    .addSubcommand(s => s.setName("withdraw").setDescription("ถอนเงินจากคลังสุทธิเข้าสู่เงินสดที่ใช้จ่ายได้")
      .addNumberOption(o => N(o, "amount", "จำนวนเงิน USD ที่ต้องการถอน", 0.01, 9e15, true)))
    .addSubcommand(s => s.setName("print").setDescription(`พิมพ์เงินผ่านธนาคารกลาง (ไม่เสียดอกเบี้ย แต่เงินเฟ้อและค่าเงินร่วง) ไม่เกิน ${EC.printCapPct}% GDP ต่อวัน`)
      .addNumberOption(o => N(o, "percent", "จำนวน % ของ GDP", 0.1, EC.printCapPct, true)))
    .addSubcommand(s => s.setName("loans").setDescription("ดูหนี้ เงินที่ให้ประเทศอื่นกู้ และข้อเสนอที่รออยู่"))
    .addSubcommand(s => s.setName("top").setDescription("จัดอันดับเศรษฐกิจโลก")
      .addStringOption(o => o.setName("by").setDescription("จัดอันดับตาม").setRequired(true).addChoices(
        { name: "GDP", value: "gdp" }, { name: "รายได้ต่อหัว", value: "pc" }, { name: "การเติบโต", value: "growth" }, { name: "ประชากร", value: "pop" },
        { name: "เงินเฟ้อ (สูงสุด)", value: "infl" }, { name: "หนี้ต่อ GDP (สูงสุด)", value: "debt" }, { name: "ทุนสำรอง", value: "res" }, { name: "เงินคลังสุทธิ", value: "treasury" })))
    .addSubcommand(s => s.setName("compare").setDescription("เปรียบเทียบสองประเทศ")
      .addStringOption(o => o.setName("a").setDescription("ประเทศแรก (รหัสสกุลเงิน)").setRequired(true).setMaxLength(8))
      .addStringOption(o => o.setName("b").setDescription("ประเทศที่สอง (เว้นว่าง = ของท่าน)").setMaxLength(8)))
    .addSubcommand(s => s.setName("history").setDescription("กราฟ GDP และเงินเฟ้อย้อนหลัง")
      .addStringOption(o => o.setName("code").setDescription("รหัสสกุลเงิน (เว้นว่าง = ของท่าน)").setMaxLength(8)))
    .addSubcommand(s => s.setName("treasury").setDescription("คลังเงินสุทธิ (ไม่รวมกู้) เงินรวมทั้งหมด ภาษีและศุลกากรสะสมปีปัจจุบัน")
      .addStringOption(o => o.setName("code").setDescription("รหัสสกุลเงินประเทศอื่น (เว้นว่าง = ของท่าน)").setMaxLength(8)))
    .addSubcommand(s => s.setName("world").setDescription("ภาพเศรษฐกิจโลกเชื่อมโยงกัน: GDP รวม หนี้สิน ภาษี การค้าระหว่างประเทศ"))
    .addSubcommand(s => s.setName("admin").setDescription("เครื่องมือผู้ดูแลระบบ")
      .addStringOption(o => o.setName("action").setDescription("การกระทำ").setRequired(true).addChoices(
        { name: "ส่งแบบตั้งค่าให้ทุกคนที่ยังไม่ตั้งค่า (ย้อนหลัง)", value: "broadcast" }, { name: "รันไตรมาสทันที", value: "tick" }, { name: "ปลดล็อกการตั้งค่า", value: "unlock" },
        { name: "แก้ค่าตัวเลข", value: "set" }, { name: "เปิดระบบเศรษฐกิจ", value: "on" }, { name: "ปิดระบบเศรษฐกิจ", value: "off" }, { name: "ลบโปรไฟล์ประเทศ", value: "remove" }))
      .addStringOption(o => o.setName("code").setDescription("รหัสสกุลเงิน (สำหรับ unlock/set/remove)").setMaxLength(8))
      .addStringOption(o => o.setName("field").setDescription("ฟิลด์ (สำหรับ set)").addChoices(...["pop", "gdp", "growth", "infl", "unemp", "stab", "cash", "reserves", "tax", "spend", "policy_rate", "shock"].map(v => ({ name: v, value: v }))))
      .addNumberOption(o => o.setName("value").setDescription("ค่าใหม่ (สำหรับ set)"))),
];

const embedSay = (say, title, desc, color = COL.blue) => say({ embeds: [new EmbedBuilder().setColor(color).setTitle(title).setDescription(desc).setFooter(foot())] });
const recent = async (code, kind, hours) => (await q(`select count(*) as n,coalesce(sum(amount),0) as s from econ_log where code=? and kind=? and created_at>=datetime('now','-${hours} hours')`, [code, kind]))[0] || { n: 0, s: 0 };

export async function handle(i, say) {
  if (i.commandName !== "economy") return false;
  const sub = i.options.getSubcommand();
  if (sub === "admin") return admin(i, say);
  if (!(await economyOn()) && sub !== "overview" && sub !== "top" && sub !== "compare" && sub !== "history" && sub !== "treasury" && sub !== "world") return say("ระบบเศรษฐกิจปิดใช้งานอยู่ในขณะนี้");
  if (sub === "overview") return overview(i, say);
  if (sub === "top") return top(i, say);
  if (sub === "compare") return compare(i, say);
  if (sub === "history") return history(i, say);
  if (sub === "treasury") return treasury(i, say);
  if (sub === "world") return world(i, say);
  if (!(await isSigned(i.user.id))) return say(gateText);
  if (sub === "setup") return setup(i, say);
  const me = await ownEco(i.user.id);
  if (me.error) return say(me.error);
  if (await rest.isCurrencyFrozen(me.c.code)) return say(`ประเทศ ${me.c.code} อยู่ในสถานะ (พัก) ระบบเศรษฐกิจ คลัง และธุรกรรมหยุดชั่วคราวจนกว่าจะกลับมา`);
  if (me.c.locked) return say("สกุลเงินของท่านถูกล็อกโดยผู้ดูแลระบบ");
  if (sub === "budget") return budget(i, say, me);
  if (sub === "rate") return policyRate(i, say, me);
  if (sub === "borrow") return borrow(i, say, me);
  if (sub === "repay") return repay(i, say, me);
  if (sub === "withdraw") return withdrawTreasuryCash(i, say, me);
  if (sub === "print") return printMoney(i, say, me);
  if (sub === "loans") return loans(i, say, me);
  return say("ไม่รู้จักคำสั่งนี้");
}

async function overview(i, say) {
  const code = (i.options.getString("code") || "").trim().toUpperCase();
  let c;
  if (code) [c] = await q("select code,country,name,rate,owner_id from currencies where upper(code)=? and coalesce(kind,'rp')='rp'", [code]);
  else [c] = await q("select code,country,name,rate,owner_id from currencies where owner_id=? and coalesce(kind,'rp')='rp' order by created_at limit 1", [i.user.id]);
  if (!c) return say(code ? `ไม่พบสกุลเงิน RP รหัส ${code}` : "ท่านยังไม่ได้เป็นเจ้าของสกุลเงินโลกโรลเพลย์");
  const e = await loadEco(c.code);
  if (!e) return say(code ? `${c.code} ยังไม่ได้ตั้งค่าข้อมูลเศรษฐกิจ` : "ประเทศของท่านยังไม่ได้ตั้งค่า ใช้ /economy setup เลือกพรีเซ็ตได้ในคลิกเดียว");
  const overview = overviewEmbed(c, e, await loadDebts(c.code));
  if (await rest.isCurrencyFrozen(c.code)) overview.setTitle(`${c.country || c.code} (${c.code}) (พัก) · เศรษฐกิจ`);
  return say({ embeds: [overview] });
}

async function setup(i, say) {
  const [c] = await q("select code,country,rate,locked from currencies where owner_id=? and coalesce(kind,'rp')='rp' order by created_at limit 1", [i.user.id]);
  if (!c) return say("ท่านยังไม่ได้เป็นเจ้าของสกุลเงินโลกโรลเพลย์");
  if (await rest.isCurrencyFrozen(c.code)) return say(`ประเทศ ${c.code} อยู่ในสถานะ (พัก) จึงไม่สามารถตั้งค่าหรือแก้ไขเศรษฐกิจได้จนกว่าจะสิ้นสุดการพัก`);
  const old = await loadEco(c.code);
  if (old) {
    const hrs = (Date.now() - Date.parse(String(old.setup_at).replace(" ", "T") + "Z")) / 3600e3;
    if (old.setup_locked || hrs > EC.setupLockHours || (old.ticks || 0) > 0) return say(`ข้อมูลประเทศถูกล็อกแล้ว (แก้ได้ภายใน ${EC.setupLockHours} ชั่วโมงแรกและก่อนไตรมาสแรกเท่านั้น) การเปลี่ยนแปลงต่อจากนี้ต้องเกิดจากนโยบายในเกม หรือให้ผู้ดูแลระบบปลดล็อก`);
  }
  const g = n => i.options.getNumber(n);
  const e = await createProfile(c, { preset: i.options.getString("preset"), pop: g("population"), pc: g("income"), tax: g("tax"), debt: g("debt"), agri: g("agri"), ind: g("industry"), gov: i.options.getString("government"), capital: i.options.getString("capital") });
  console.log(`[economy] ${i.user.tag || i.user.id} ตั้งค่าประเทศ ${c.code} GDP ${usd(e.gdp)}`);
  return say({ content: `ตั้งค่าเศรษฐกิจ **${c.code}** เรียบร้อย · แก้ไขได้อีกด้วย /economy setup ภายใน ${EC.setupLockHours} ชั่วโมงแรก`, embeds: [overviewEmbed(c, e, await loadDebts(c.code))] });
}

async function budget(i, say, { c, e }) {
  const g = n => i.options.getNumber(n);
  const tax = g("tax"), spend = g("spend");
  const allocIn = { a_edu: g("education"), a_health: g("health"), a_infra: g("infrastructure"), a_def: g("defense"), a_welfare: g("welfare"), a_admin: g("admin") };
  const any = tax != null || spend != null || Object.values(allocIn).some(v => v != null);
  if (!any) return say({ embeds: [new EmbedBuilder().setColor(COL.blue).setTitle(`งบประมาณ ${c.code}`).setDescription(`รายได้ ${f1(e.tax)}% GDP · รายจ่าย ${f1(e.spend)}% GDP\nการศึกษา ${f1(e.a_edu)}% · สาธารณสุข ${f1(e.a_health)}% · โครงสร้างพื้นฐาน ${f1(e.a_infra)}% · กลาโหม ${f1(e.a_def)}% · สวัสดิการ ${f1(e.a_welfare)}% · บริหาร ${f1(e.a_admin)}%\n\nใส่ตัวเลือกเพื่อเปลี่ยน (ไตรมาสละครั้ง (12 ชั่วโมงจริง)) · โครงสร้างพื้นฐาน/การศึกษา/สาธารณสุข หนุนการเติบโต · สวัสดิการ/สาธารณสุข หนุนความมั่นคง`).setFooter(foot())] });
  if ((await recent(c.code, "budget", EC.policyCooldownH)).n > 0) return say(`เปลี่ยนงบประมาณได้ไตรมาสละครั้ง (ภายใน ${EC.policyCooldownH} ชั่วโมงจริง) กรุณารอสักครู่`);
  const ne = { ...e };
  if (tax != null) { if (Math.abs(tax - e.tax) > 5.0001) return say(`ขยับภาษีได้ครั้งละไม่เกิน 5 จุดร้อยละ (ตอนนี้ ${f1(e.tax)}%)`); ne.tax = tax; }
  if (spend != null) ne.spend = spend;
  if (Object.values(allocIn).some(v => v != null)) {
    const cur = { a_edu: e.a_edu, a_health: e.a_health, a_infra: e.a_infra, a_def: e.a_def, a_welfare: e.a_welfare, a_admin: e.a_admin };
    const merged = Object.fromEntries(Object.entries(cur).map(([k, v]) => [k, allocIn[k] ?? v])), sum = Object.values(merged).reduce((a, b) => a + b, 0);
    if (sum <= 0) return say("สัดส่วนงบรวมต้องมากกว่า 0");
    for (const k of Object.keys(merged)) ne[k] = merged[k] / sum * 100;     // ปรับให้รวม 100% อัตโนมัติ
  }
  ne.stab = clamp(e.stab - 0.8 * Math.max(0, ne.tax - e.tax), 0, 100);       // ขึ้นภาษีฉับพลันทำให้ประชาชนไม่พอใจ
  await q([`update economies set tax=${num(ne.tax)},spend=${num(ne.spend)},a_edu=${num(ne.a_edu)},a_health=${num(ne.a_health)},a_infra=${num(ne.a_infra)},a_def=${num(ne.a_def)},a_welfare=${num(ne.a_welfare)},a_admin=${num(ne.a_admin)},stab=${num(ne.stab)} where code=${sq(c.code)};`, logSQL(c.code, "budget", ne.spend - ne.tax, `tax ${e.tax}->${ne.tax} spend ${e.spend}->${ne.spend}`)].join("\n"));
  const deficit = ne.spend - ne.tax;
  return embedSay(say, `ปรับงบประมาณ ${c.code} แล้ว`, `รายได้ ${f1(ne.tax)}% · รายจ่าย ${f1(ne.spend)}% GDP (ดุล ${sgn(-deficit)} GDP)\n${deficit > 3 ? "⚠ ขาดดุลมาก ระบบจะกู้อัตโนมัติก่อน แล้วถ้าเพดานเต็มธนาคารกลางต้องพิมพ์เงิน (เงินเฟ้อ)" : deficit < -1 ? "เกินดุล เงินส่วนเกินจะไถ่ถอนหนี้ให้เอง" : "งบสมดุลดี"}`);
}

async function policyRate(i, say, { c, e }) {
  const v = i.options.getNumber("value");
  if (Math.abs(v - e.policy_rate) > 2.5001) return say(`ขยับดอกเบี้ยได้ครั้งละไม่เกิน 2.5 จุดร้อยละ (ตอนนี้ ${f1(e.policy_rate)}%)`);
  if ((await recent(c.code, "rate", EC.policyCooldownH)).n > 0) return say(`ปรับดอกเบี้ยนโยบายได้ไตรมาสละครั้ง (ภายใน ${EC.policyCooldownH} ชั่วโมงจริง)`);
  await q([`update economies set policy_rate=${num(v)} where code=${sq(c.code)};`, logSQL(c.code, "rate", v, `${e.policy_rate}->${v}`)].join("\n"));
  const real = v - e.infl;
  return embedSay(say, `ดอกเบี้ยนโยบาย ${c.code} เป็น ${f1(v)}%`, `ดอกเบี้ยจริง (หักเงินเฟ้อ ${f1(e.infl)}%) ${sgn(real)}\n${real > 3 ? "สูง: ชะลอเงินเฟ้อและดึงเงินทุนเข้า แต่ชะลอการเติบโตและเพิ่มต้นทุนกู้" : real < -1 ? "ต่ำมาก: กระตุ้นเศรษฐกิจ แต่เงินเฟ้อเร่งขึ้นและค่าเงินเสี่ยงอ่อน" : "อยู่ในระดับสมดุล"}`);
}

async function borrow(i, say, { c, e, debts }) {
  const pctGdp = i.options.getNumber("percent"), source = i.options.getString("source"), purpose = i.options.getString("purpose");
  const amount = e.gdp * pctGdp / 100, rating = ratingOf(e, debts).rating, rt = RT[rating], m = metrics(e, debts);
  if (rating === "D" && source !== "awb") return say("เครดิตเรตติ้ง D ตลาดไม่ให้กู้ ต้องปรับงบ/ลดเงินเฟ้อก่อน หรือขอเงินกู้ธนาคารโลก AWB");
  if (purpose === "reserves" && source === "domestic") return say("เงินกู้ในประเทศเป็นสกุลเงินท้องถิ่น เสริมทุนสำรองระหว่างประเทศไม่ได้ เลือกแหล่งต่างประเทศ");
  if (source === "country") return borrowFromCountry(i, say, { c, e, rating, amount, purpose });
  if (source === "awb") {
    if (rating === "D") return say("เครดิตเรตติ้ง D: ธนาคารโลกไม่อนุมัติเงินกู้ตามปกติ ติดต่อผู้ดูแลระบบเพื่อโปรแกรมกอบกู้");
    if (pctGdp > EC.awbCapPct) return say(`เงินกู้ธนาคารโลกครั้งละไม่เกิน ${EC.awbCapPct}% ของ GDP`);
    const last = await recent(c.code, "borrow_awb", EC.awbCooldownDays * 24);
    if (last.n > 0) return say(`ขอเงินกู้ธนาคารโลกซ้ำได้ทุก ${EC.awbCooldownDays} วัน`);
  }
  const cap = capOf(source, e, rating), have = source === "domestic" ? m.dom : m.fgn;
  if (have + amount > cap) return say(`${source === "domestic" ? "ตลาดพันธบัตรในประเทศ" : "แหล่งเงินต่างประเทศ"}รองรับไม่ไหว: เพดานตามเครดิต ${rating} คือ ${usd(cap)} ท่านมีอยู่ ${usd(have)} (ขอเพิ่ม ${usd(amount)}) · ลดจำนวน ปรับปรุงเครดิต หรือเลือกแหล่งอื่น`);
  const rate = baseRate(source, e, rating);
  const ne = { ...e };
  let effect;
  if (purpose === "budget") { ne.cash += amount; effect = `เข้าเงินคงคลัง ${usd(amount)}`; }
  else if (purpose === "invest") { ne.invest_pool += amount; effect = `ลงทุนโครงสร้างพื้นฐาน ${usd(amount)} หนุนการเติบโตในไตรมาสต่อไป (ค่อยๆ ลดผลลง)`; }
  else if (purpose === "recovery") { ne.shock = Math.min(4, e.shock + amount / e.gdp * 100 * 0.5); effect = "ใช้ฟื้นฟูหลังวิกฤต ลดผลช็อกเชิงลบ"; }
  else { ne.reserves += amount; effect = `เพิ่มทุนสำรอง ${usd(amount)}`; }
  await q([`insert into econ_debts (code,kind,principal,rate,purpose) values (${sq(c.code)},${sq(source)},${num(amount)},${num(rate)},${sq(purpose)});`,
    `update economies set cash=${num(ne.cash)},invest_pool=${num(ne.invest_pool)},shock=${num(ne.shock)},reserves=${num(ne.reserves)} where code=${sq(c.code)};`, logSQL(c.code, source === "awb" ? "borrow_awb" : "borrow", amount, `${source}/${purpose}`)].join("\n"));
  await loadProfiled();
  const newDebts = [...debts, { kind: source, principal: amount, rate, status: "active" }], rt2 = ratingOf(ne, newDebts);
  return embedSay(say, `กู้เงินสำเร็จ · ${KIND_TH[source]}`, `จำนวน **${usd(amount)}** (${f1(pctGdp)}% GDP) ดอกเบี้ย **${f1(rate)}%/ปี**\nวัตถุประสงค์: ${PURPOSE_TH[purpose]}\n${effect}\n\nหนี้รวมเป็น ${usd(m.debt + amount)} (${f1((m.debt + amount) / e.gdp * 100)}% GDP) · ดอกเบี้ยจ่ายเพิ่ม ${usd(amount * rate / 100)}/ปี\nเครดิตเรตติ้งประเมิน: ${rating} → **${rt2.rating}**`);
}

async function borrowFromCountry(i, say, { c, e, rating, amount, purpose }) {
  const lenderIn = (i.options.getString("lender") || "").trim().toUpperCase();
  if (await rest.isCurrencyFrozen(c.code) || await rest.isCurrencyFrozen(lenderIn)) return say("ผู้กู้หรือผู้ให้กู้อยู่ในสถานะ (พัก) จึงสร้างข้อเสนอเงินกู้ไม่ได้");
  if (!lenderIn) return say("กู้จากประเทศอื่นต้องระบุรหัสสกุลเงินของประเทศผู้ให้กู้ในช่อง lender");
  const [l] = await q("select code,country,owner_id,locked from currencies where upper(code)=? and coalesce(kind,'rp')='rp'", [lenderIn]);
  if (!l || !l.owner_id || l.locked || l.code === c.code) return say("ไม่พบประเทศผู้ให้กู้ หรือประเทศนั้นให้กู้ไม่ได้");
  const pb = await pairBlock(c.code, l.code); if (pb) return say(pb);
  const le = await loadEco(l.code); if (!le) return say(`${l.code} ยังไม่ได้ตั้งค่าเศรษฐกิจ จึงให้กู้ไม่ได้`);
  const maxLend = le.reserves * EC.loanReserveShare / 100;
  if (amount > maxLend) return say(`${l.code} ให้กู้ได้ไม่เกิน ${EC.loanReserveShare}% ของทุนสำรองต่อสัญญา = ${usd(maxLend)} (ท่านขอ ${usd(amount)}) ลดจำนวนที่ขอ`);
  const [dup] = await q("select id from econ_loans where borrower=? and lender=? and status='pending'", [c.code, l.code]);
  if (dup) return say("มีข้อเสนอกู้ถึงประเทศนี้ที่ยังรอตอบอยู่");
  const rate = clamp(i.options.getNumber("interest") ?? baseRate("country", e, rating), 0, 25);
  const [ins] = await q(`insert into econ_loans (borrower,lender,amount,rate,purpose,expires_at) values (?,?,?,?,?,datetime('now','+${EC.loanOfferHours} hours')) returning id`, [c.code, l.code, amount, rate, purpose]);
  const ok = await dm(l.owner_id, { embeds: [new EmbedBuilder().setColor(COL.gold).setTitle(`ข้อเสนอให้กู้จาก ${c.code}`)
    .setDescription(`**${c.country || c.code}** ขอกู้เงิน **${usd(amount)}** จากทุนสำรองของ **${l.country || l.code}**\nดอกเบี้ยที่เสนอ **${f1(rate)}%/ปี** (ท่านได้ดอกเบี้ยเป็นทุนสำรองทุกไตรมาส) · วัตถุประสงค์ของผู้ขอ: ${PURPOSE_TH[purpose]}\nเครดิตเรตติ้งผู้ขอ: **${rating}** · หนี้ต่อ GDP ${f1(metrics(e, await loadDebts(c.code)).debtPct)}%\nทุนสำรองท่านปัจจุบัน ${usd(le.reserves)} → ถ้ารับจะเหลือ ${usd(le.reserves - amount)}\nหมดอายุใน ${EC.loanOfferHours} ชั่วโมง ผู้กู้ผิดนัดได้ (ท่านเสี่ยงสูญเงิน)`).setFooter(foot())],
  components: [row(new ButtonBuilder().setCustomId(`ec:ln:y:${ins.id}`).setLabel("ให้กู้").setStyle(ButtonStyle.Success), new ButtonBuilder().setCustomId(`ec:ln:n:${ins.id}`).setLabel("ปฏิเสธ").setStyle(ButtonStyle.Secondary))] }, true);
  return say(ok ? `ส่งข้อเสนอกู้ ${usd(amount)} ดอกเบี้ย ${f1(rate)}% ไปยัง ${l.code} แล้ว รอเจ้าของตอบรับภายใน ${EC.loanOfferHours} ชั่วโมง (เงินจะเข้าก็ต่อเมื่ออีกฝ่ายยอมรับเท่านั้น)` : "ส่งข้อเสนอถึงผู้ให้กู้ทางข้อความส่วนตัวไม่ได้ (เขาปิดรับ DM) จึงยังไม่มีผล");
}

async function repay(i, say, { c, e, debts }) {
  const pctGdp = i.options.getNumber("percent"), source = i.options.getString("source"), lenderIn = (i.options.getString("lender") || "").trim().toUpperCase();
  let want = e.gdp * pctGdp / 100;
  const pool = debts.filter(d => d.kind === source && (!lenderIn || d.lender === lenderIn));
  if (!pool.length) return say("ไม่มีหนี้ประเภทนี้ให้ไถ่ถอน");
  want = Math.min(want, debtSum(pool), e.cash);
  if (want < 1) return say(`เงินสดพร้อมใช้ไม่เพียงพอ (มี ${usd(e.cash)}) หากมีเงินคลังสุทธิ ให้ใช้ /economy withdraw amount ก่อน แล้วจึงลอง /economy repay อีกครั้ง`);
  const st = []; let left = want; const byLender = new Map();
  for (const d of [...pool].sort((a, b) => b.rate - a.rate)) {
    if (left <= 0) break; const p = Math.min(d.principal, left); left -= p;
    st.push(d.principal - p < 1 ? `update econ_debts set principal=0,status='repaid' where id=${d.id};` : `update econ_debts set principal=${num(d.principal - p)} where id=${d.id};`);
    if (d.lender) byLender.set(d.lender, (byLender.get(d.lender) || 0) + p);
  }
  for (const [l] of byLender) if (await rest.isCurrencyFrozen(l)) return say(`เจ้าหนี้ ${l} อยู่ในสถานะ (พัก) จึงยังไถ่ถอนหนี้ข้ามประเทศไม่ได้`);
  for (const [l, p] of byLender) st.push(`update economies set reserves=reserves+${num(p)} where code=${sq(l)};`);
  st.push(`update economies set cash=${num(e.cash - want)} where code=${sq(c.code)};`, logSQL(c.code, "repay", want, source));
  await q(st.join("\n"));
  const m = metrics(e, debts);
  return embedSay(say, `ไถ่ถอนหนี้แล้ว · ${KIND_TH[source]}`, `ไถ่ถอน **${usd(want)}** จากเงินสดพร้อมใช้ (เหลือ ${usd(e.cash - want)})\nหนี้รวมเหลือ ${usd(m.debt - want)} (${f1((m.debt - want) / e.gdp * 100)}% GDP) · ประหยัดดอกเบี้ยราว ${usd(want * (pool[0].rate) / 100)}/ปี`, COL.up);
}

async function withdrawTreasuryCash(i, say, { c, e }) {
  const amount = Number(i.options.getNumber("amount"));
  if (!Number.isFinite(amount) || amount <= 0) return say("จำนวนเงินที่ถอนต้องมากกว่า 0 USD");
  const ledger = await import("./treasury-ledger.js");
  const result = await ledger.withdrawTreasuryToCash(c.code, amount, i.user.id);
  if (!result.ok) return say(result.why || "ไม่สามารถถอนเงินจากคลังได้");
  return embedSay(say, "เบิกเงินจากคลังสำเร็จ", `เบิกเงิน **${usd(result.amount)}** จากคลังสุทธิเข้าสู่เงินสดที่ใช้จ่ายได้
เงินคลังคงเหลือ **${usd(result.treasury)}**
เงินสดคงเหลือ **${usd(result.cash)}**

ตอนนี้สามารถใช้เงินสดชำระหนี้ด้วย \/economy repay ได้แล้ว`, COL.up);
}

async function printMoney(i, say, { c, e }) {
  const pctGdp = i.options.getNumber("percent"), used = (await recent(c.code, "print", EC.printWindowH)).s, amount = e.gdp * pctGdp / 100;
  if (used + amount > e.gdp * EC.printCapPct / 100 + 1) return say(`พิมพ์เงินได้รวมไม่เกิน ${EC.printCapPct}% ของ GDP ต่อไตรมาส (${EC.printWindowH} ชั่วโมงจริง) (ใช้ไปแล้ว ${usd(used)})`);
  await q([`update economies set cash=cash+${num(amount)},printed_q=printed_q+${num(amount)},printed_total=printed_total+${num(amount)} where code=${sq(c.code)};`, logSQL(c.code, "print", amount, "manual")].join("\n"));
  return embedSay(say, `พิมพ์เงิน ${usd(amount)} (${f1(pctGdp)}% GDP)`, `เข้าเงินคงคลังทันที ไม่มีดอกเบี้ย\n**ผลข้างเคียง:** เงินเฟ้อคาดว่าเพิ่มราว **+${f1(pctGdp)} จุดร้อยละ** ในไตรมาสถัดไป · ค่าเงินถูกกดดัน · เครดิตเรตติ้งเสี่ยงลดลง\nการพิมพ์เงินซ้ำๆ นำไปสู่เงินเฟ้อรุนแรงและความไม่สงบ`, COL.gold);
}

async function loans(i, say, { c, e, debts }) {
  const given = await q("select code as borrower,principal,rate from econ_debts where lender=? and status='active' and kind='country'", [c.code]);
  const pend = await q("select id,borrower,lender,amount,rate from econ_loans where status='pending' and (borrower=? or lender=?) and expires_at>datetime('now')", [c.code, c.code]);
  const mine = debts.map(d => `${KIND_TH[d.kind]}${d.lender ? ` (${d.lender})` : ""}: ${usd(d.principal)} ดอกเบี้ย ${f1(d.rate)}%`);
  return say({ embeds: [new EmbedBuilder().setColor(COL.blue).setTitle(`หนี้และเงินให้กู้ · ${c.code}`)
    .addFields({ name: "หนี้ของท่าน", value: mine.join("\n").slice(0, 1000) || "ไม่มีหนี้" },
      { name: "เงินที่ท่านให้ประเทศอื่นกู้", value: given.map(g => `${g.borrower}: ${usd(g.principal)} ดอกเบี้ย ${f1(g.rate)}%`).join("\n").slice(0, 800) || "ไม่มี" },
      { name: "ข้อเสนอที่รอตอบ", value: pend.map(p => `#${p.id} ${p.borrower} → ${p.lender}: ${usd(p.amount)} ดอกเบี้ย ${f1(p.rate)}%`).join("\n").slice(0, 800) || "ไม่มี" }).setFooter(foot())] });
}

async function top(i, say) {
  const by = i.options.getString("by");
  const rows = await q("select e.*,c.country from economies e join currencies c on c.code=e.code");
  if (!rows.length) return say("ยังไม่มีประเทศที่ตั้งค่าเศรษฐกิจ");
  const debts = await q("select code,sum(principal) as d from econ_debts where status='active' group by code"), dm_ = new Map(debts.map(d => [d.code, d.d]));
  const val = r => by === "gdp" ? r.gdp : by === "pc" ? r.gdp / r.pop : by === "growth" ? r.growth : by === "pop" ? r.pop : by === "infl" ? r.infl : by === "debt" ? (dm_.get(r.code) || 0) / r.gdp * 100 : by === "treasury" ? (r.treasury || 0) : r.reserves;
  const fmtV = r => by === "gdp" || by === "res" || by === "treasury" ? usd(val(r)) : by === "pc" ? `${usd(val(r))}/ปี` : by === "pop" ? people(val(r)) : by === "debt" ? `${f1(val(r))}% GDP` : by === "growth" ? sgn(val(r)) : `${f1(val(r))}%`;
  const name = { gdp: "GDP", pc: "รายได้ต่อหัว", growth: "การเติบโต", pop: "ประชากร", infl: "เงินเฟ้อสูงสุด", debt: "หนี้ต่อ GDP สูงสุด", res: "ทุนสำรอง", treasury: "เงินคลังสุทธิ" }[by];
  const list = rows.sort((a, b) => val(b) - val(a)).slice(0, 10);
  return say({ embeds: [new EmbedBuilder().setColor(COL.blue).setTitle(`อันดับเศรษฐกิจโลก · ${name}`).setDescription(list.map((r, n) => `${n + 1}. **${r.code}** ${r.country || ""} · ${fmtV(r)} · ${r.rating}`).join("\n")).setFooter(foot())] });
}

async function compare(i, say) {
  const a = (i.options.getString("a") || "").trim().toUpperCase();
  let b = (i.options.getString("b") || "").trim().toUpperCase();
  if (!b) b = (await q("select code from currencies where owner_id=? and coalesce(kind,'rp')='rp' limit 1", [i.user.id]))[0]?.code;
  if (!b) return say("ระบุประเทศที่สองด้วย");
  const get = async code => { const e = await loadEco(code); return e ? { e, m: metrics(e, await loadDebts(code)) } : null; };
  const A = await get(a), B = await get(b);
  if (!A || !B) return say(`ไม่พบข้อมูลเศรษฐกิจของ ${!A ? a : b}`);
  const line = (n, f) => `${n}: ${f(A)} | ${f(B)}`;
  return say({ embeds: [new EmbedBuilder().setColor(COL.blue).setTitle(`${a} เทียบ ${b}`).setDescription([
    line("GDP", x => usd(x.e.gdp)), line("ประชากร", x => people(x.e.pop)), line("รายได้/หัว", x => usd(x.m.pc)), line("โต", x => sgn(x.e.growth)), line("เงินเฟ้อ", x => `${f1(x.e.infl)}%`),
    line("ว่างงาน", x => `${f1(x.e.unemp)}%`), line("หนี้/GDP", x => `${f1(x.m.debtPct)}%`), line("ทุนสำรอง/GDP", x => `${f1(x.m.resPct)}%`), line("ดอกเบี้ย", x => `${f1(x.e.policy_rate)}%`), line("เรตติ้ง", x => x.e.rating), line("ความมั่นคง", x => `${f1(x.e.stab)}`)].join("\n"))
    .setFooter({ text: `${a} | ${b} · AWB` })] });
}

async function history(i, say) {
  let code = (i.options.getString("code") || "").trim().toUpperCase();
  if (!code) code = (await q("select code from currencies where owner_id=? and coalesce(kind,'rp')='rp' limit 1", [i.user.id]))[0]?.code;
  if (!code) return say("ระบุรหัสสกุลเงิน");
  const rows = (await q("select day,gdp,infl,growth from econ_history where code=? order by day desc limit 40", [code])).reverse();
  if (rows.length < 2) return say("ข้อมูลย้อนหลังยังไม่พอ (ระบบบันทึกวันละไตรมาส)");
  const gdp = rows.map(r => r.gdp / 1e9);
  return say({ embeds: [new EmbedBuilder().setColor(COL.blue).setTitle(`GDP ${code} (พันล้านดอลลาร์) · ${rows.length} ไตรมาสล่าสุด`)
    .setDescription(`ล่าสุด ${usd(rows.at(-1).gdp)} · โต ${sgn(rows.at(-1).growth)}/ปี · เงินเฟ้อ ${f1(rows.at(-1).infl)}%\nเปลี่ยนจากต้นช่วง ${sgn((rows.at(-1).gdp / rows[0].gdp - 1) * 100)}`)
    .setImage(lineURL(gdp, gdp.at(-1) >= gdp[0])).setFooter(foot())] });
}

// ================= v5.0 คลังเงิน ภาษี ศุลกากร และการค้าระหว่างประเทศ =================
const COMMERCE_TARIFF = Number(RULES.commerce?.tariffPct ?? 8);
const COMMERCE_FEE = Number(RULES.commerce?.feePct ?? 1);
const COMMERCE_RESERVE_SHARE = Number(RULES.commerce?.reserveShare ?? 15);

// บันทึกการชำระราคาสินค้าระหว่างประเทศ: ผู้ซื้อจ่ายเงินสดและเสียศุลกากรเข้าคลังรัฐ · ผู้ขายรับเงินและสะสมทุนสำรอง
// คืนผลเพื่อให้โมดูลตลาดการค้าโลก (commerce.js) แจ้งสรุปแก่ทั้งสองฝ่าย
export async function applyTradeFlow(sellerCode, buyerCode, totalUsd, opts = {}) {
  if (await rest.isCurrencyFrozen(sellerCode) || await rest.isCurrencyFrozen(buyerCode)) return { error: "คู่ค้าฝ่ายหนึ่งอยู่ในสถานะ (พัก) จึงยังส่งมอบหรือโอนเงินไม่ได้" };
  const tariffPct = Number(opts.tariffPct ?? COMMERCE_TARIFF), feePct = Number(opts.feePct ?? COMMERCE_FEE);
  const reserveShare = Number(opts.reserveShare ?? COMMERCE_RESERVE_SHARE);
  totalUsd = Number(totalUsd) || 0;
  if (totalUsd <= 0) return { error: "มูลค่าการค้าต้องมากกว่า 0" };
  const [s] = await q("select * from economies where code=?", [sellerCode]);
  const [b] = await q("select * from economies where code=?", [buyerCode]);
  if (!s || !b) return { error: "ไม่พบข้อมูลเศรษฐกิจของประเทศคู่ค้า (ทั้งสองฝ่ายต้องตั้งค่าด้วย /economy setup ก่อนทำสัญญา)" };
  if ((b.cash || 0) < totalUsd) return { error: `เงินคงคลังของ ${buyerCode} ไม่พอชำระมูลค่า ${usd(totalUsd)} (มี ${usd(b.cash || 0)}) ลดจำนวนหรือเพิ่มรายได้ก่อนทำสัญญา` };
  const tariff = totalUsd * tariffPct / 100, fee = totalUsd * feePct / 100, sellerNet = totalUsd - fee;
  const ref = `trade:${String(opts.ref || `${sellerCode}:${buyerCode}:${Date.now()}`).slice(0, 120)}`;
  const [prior] = await q("select id from treasury_ledger where ref=?", [ref]);
  if (prior) return { error: "ธุรกรรมการค้านี้ถูกบันทึกเข้าบัญชีแล้ว ระบบไม่ทำรายการซ้ำ" };
  const buyerTreasury = Number(b.treasury || 0);
  // ทุกผลของการส่งมอบการค้าและรายรับศุลกากรลง D1 batch เดียว ป้องกันยอดเงินกับบัญชีไม่ตรงกัน
  await qBatch([
    `update economies set cash=coalesce(cash,0)+${num(sellerNet)},reserves=coalesce(reserves,0)+${num(totalUsd * reserveShare / 100)},export_year=coalesce(export_year,0)+${num(totalUsd)} where code=${sq(sellerCode)} and not exists (select 1 from treasury_ledger where ref=${sq(ref)});`,
    `update economies set cash=coalesce(cash,0)-${num(totalUsd)},treasury=coalesce(treasury,0)+${num(tariff)},tariff_year=coalesce(tariff_year,0)+${num(tariff)},import_year=coalesce(import_year,0)+${num(totalUsd)} where code=${sq(buyerCode)} and not exists (select 1 from treasury_ledger where ref=${sq(ref)});`,
    `insert into econ_log (code,kind,amount,detail) select ${sq(sellerCode)},'trade_export',${num(totalUsd)},${sq(`ส่งออกขายสินค้าให้ ${buyerCode} · ค่าธรรมเนียมกลาง AWB ${usd(fee)} (${feePct}%)`)} where not exists (select 1 from treasury_ledger where ref=${sq(ref)});`,
    `insert into econ_log (code,kind,amount,detail) select ${sq(buyerCode)},'trade_import',${num(totalUsd)},${sq(`นำเข้าจาก ${sellerCode} · ศุลกากรขาเข้า ${usd(tariff)} (${tariffPct}%) เข้าคลังรัฐ`)} where not exists (select 1 from treasury_ledger where ref=${sq(ref)});`,
    `insert into treasury_ledger (code,kind,amount,signed,balance_after,category,purpose,by_id,source,ref,circulation)
      select ${sq(buyerCode)},'customs_income',${num(tariff)},${num(tariff)},${num(buyerTreasury + tariff)},'customs',${sq(`ศุลกากรนำเข้าจาก ${sellerCode} · มูลค่าการค้า ${usd(totalUsd)}`)},'SYSTEM','commerce',${sq(ref)},${num(-tariff)}
      where not exists (select 1 from treasury_ledger where ref=${sq(ref)});`,
    economicNetworkEventSql({ ref: `network:${ref}`, originCode: sellerCode, counterpartyCode: buyerCode,
      eventType: "trade", category: "trade", amountUsd: totalUsd, polarity: 1,
      details: `การค้าระหว่างประเทศ ${sellerCode} → ${buyerCode}` }),
  ]);
  try {
    await recordEconomicNetworkEvent({ ref: `network:${ref}`, originCode: sellerCode, counterpartyCode: buyerCode,
      eventType: "trade", category: "trade", amountUsd: totalUsd, polarity: 1,
      details: `การค้าระหว่างประเทศ ${sellerCode} → ${buyerCode}` });
  } catch (error) { console.error("[economic-network] trade event:", error?.message || error); }
  return { ok: true, total: totalUsd, tariff, fee, sellerNet, reserveAdd: totalUsd * reserveShare / 100, tariffPct, feePct };
}

// สรุปเศรษฐกิจโลกทั้งระบบ (ใช้ทั้ง /economy world และรายงานของตลาดการค้าโลก)
export async function worldSummary() {
  const frozen = await rest.frozenCodesNow();
  const exclusion = frozen.size ? ` where code not in (${[...frozen].map(sq).join(",")})` : "";
  const [agg] = await q(`select coalesce(sum(gdp),0) gdp, coalesce(sum(cash),0) cash, coalesce(sum(reserves),0) reserves,
    coalesce(sum(money),0) money, coalesce(sum(treasury),0) treasury, coalesce(sum(tax_year),0) tax_year,
    coalesce(sum(tariff_year),0) tariff_year, coalesce(sum(export_year),0) export_year, coalesce(sum(import_year),0) import_year,
    count(*) n from economies${exclusion}`);
  const debtExclusion = frozen.size ? ` and code not in (${[...frozen].map(sq).join(",")})` : "";
  const byKind = await q(`select kind,coalesce(sum(principal),0) d from econ_debts where status='active'${debtExclusion} group by kind`);
  return { ...agg, debts: byKind, debtTotal: byKind.reduce((a, x) => a + Number(x.d), 0), paused: frozen.size };
}

async function treasury(i, say) {
  const code = (i.options.getString("code") || "").trim().toUpperCase();
  let c;
  if (code) [c] = await q("select code,country,name from currencies where upper(code)=? and coalesce(kind,'rp')='rp'", [code]);
  else [c] = await q("select code,country,name from currencies where owner_id=? and coalesce(kind,'rp')='rp' order by created_at limit 1", [i.user.id]);
  if (!c) return say(code ? `ไม่พบสกุลเงิน RP รหัส ${code}` : "ท่านยังไม่ได้เป็นเจ้าของสกุลเงินโลกโรลเพลย์");
  const e = await loadEco(c.code);
  if (!e) return say(`${c.code} ยังไม่ได้ตั้งค่าข้อมูลเศรษฐกิจ ใช้ /economy setup ก่อน`);
  const debts = await loadDebts(c.code), m = metrics(e, debts);
  const net = (e.treasury || 0) - m.debt;
  const byKind = Object.keys(KIND_TH).filter(k => debtSum(debts, d => d.kind === k) > 0)
    .map(k => `${KIND_TH[k]} ${usd(debtSum(debts, d => d.kind === k))}`).join(" · ") || "ไม่มีหนี้";
  const paused = await rest.isCurrencyFrozen(c.code);
  const e2 = new EmbedBuilder().setColor(net >= 0 ? COL.up : COL.down).setTitle(`คลังเงินและภาษี · ${c.code}${paused ? " (พัก)" : ""}${c.country ? ` (${c.country})` : ""}`)
    .addFields(
      { name: "เงินของรัฐแยกตามที่มา", value: `**เงินคลังสุทธิ (ไม่รวมเงินกู้/เงินพิมพ์)** ${usd(e.treasury || 0)}\nเงินสดในบัญชีทั้งหมด (รวมเงินกู้และพิมพ์แล้ว) ${usd(e.cash || 0)}\nทุนสำรองระหว่างประเทศ ${usd(e.reserves || 0)}\nปริมาณเงินในระบบ ${usd(e.money || 0)}`, inline: true },
      { name: "หนี้สาธารณะ", value: `**หนี้รวม ${usd(m.debt)}** (${f1(m.debtPct)}% GDP)\nดอกเบี้ย ${usd(m.interest)}/ปี\n${byKind}\nสุทธิคลังหลังหักหนี้: **${usd(net)}**`, inline: true },
      { name: "การจัดเก็บปีปัจจุบัน (1 ปี = 4 ไตรมาส)", value: `ภาษี/รายได้รัฐสะสมปี **${usd(e.tax_year || 0)}**\nศุลกากรขาเข้าสะสมปี ${usd(e.tariff_year || 0)}\nส่งออกสะสมปี ${usd(e.export_year || 0)} · นำเข้า ${usd(e.import_year || 0)}\nดุลการค้าสะสมปี: ${sgn((e.export_year || 0) - (e.import_year || 0))} USD`, inline: true },
      { name: "หมายเหตุ", value: "เงินคลังสุทธิ = สะสมดุลรายได้ภาษี−รายจ่าย−ดอกเบี้ยจริง ไม่รวมเงินต้นที่กู้มาและเงินที่ธนาคารกลางพิมพ์ ส่วนเงินสดรวมคือทุกบัญชีรัฐรวมทั้งเงินกู้ใช้แล้ว · ศุลกากรเกิดจากสัญญาการค้าโลกที่ส่งมอบแล้ว (/commerce)", inline: false })
    .setFooter(foot()).setTimestamp();
  return say({ embeds: [e2] });
}

async function world(i, say) {
  const w = await worldSummary();
  const exp = await q("select code,coalesce(export_year,0) v from economies order by export_year desc limit 6");
  const imp = await q("select code,coalesce(import_year,0) v from economies order by import_year desc limit 6");
  const emb = new EmbedBuilder().setColor(COL.blue).setTitle("เศรษฐกิจโลกเชื่อมโยงถึงกัน · ภาพรวมทุกประเทศ")
    .setDescription(`${w.n} ประเทศที่เดินระบบ · (พัก ${w.paused || 0} ประเทศ ไม่รวมในยอดรวม) · ทุกตัวเลขหน่วย USD (ดอลลาร์กลาง)`)
    .addFields(
      { name: "มูลค่าและสภาพคล่องรวมโลก", value: `GDP รวม **${usd(w.gdp)}**\nเงินสดรัฐรวม ${usd(w.cash)} · ปริมาณเงินรวม ${usd(w.money)}\nทุนสำรองระหว่างประเทศรวม ${usd(w.reserves)}\nเงินคลังสุทธิรวม (ไม่รวมกู้) ${usd(w.treasury)}`, inline: true },
      { name: "หนี้สินและรายได้ประจำปี", value: `หนี้สาธารณะรวม **${usd(w.debtTotal)}**\nภาษีสรรพากรสะสมปีรวม ${usd(w.tax_year)}\nศุลกากรขาเข้าสะสมปีรวม ${usd(w.tariff_year)}\n${w.debts.map(d => `${KIND_TH[d.kind] || d.kind} ${usd(d.d)}`).join(" · ").slice(0, 300)}`, inline: true },
      { name: "การค้าระหว่างประเทศสะสมปีนี้", value: `ส่งออกรวม **${usd(w.export_year)}** · นำเข้ารวม ${usd(w.import_year)}\nดุลการค้าโลก ${sgn(w.export_year - w.import_year)} USD\nสินค้าค้าขายจริงผ่านตลาดโลก (/commerce) จะบันทึกส่งออก–นำเข้าและศุลกากรของทั้งสองฝ่ายทันทีที่ส่งมอบสัญญา`, inline: false },
      { name: "ผู้ส่งออกรายใหญ่ปีนี้", value: exp.length ? exp.map((r, k) => `${k + 1}. ${r.code} ${usd(r.v)}`).join("\n") : "ยังไม่มียอดส่งออก", inline: true },
      { name: "ผู้นำเข้ารายใหญ่ปีนี้", value: imp.length ? imp.map((r, k) => `${k + 1}. ${r.code} ${usd(r.v)}`).join("\n") : "ยังไม่มียอดนำเข้า", inline: true })
    .setFooter(foot()).setTimestamp();
  return say({ embeds: [emb] });
}

async function admin(i, say) {
  if (!hasAdmin(i)) return say("คำสั่งนี้สงวนสิทธิ์สำหรับผู้ดูแลระบบ");
  const action = i.options.getString("action"), code = (i.options.getString("code") || "").trim().toUpperCase();
  if (code && await rest.isCurrencyFrozen(code)) return say(`ประเทศ ${code} อยู่ในสถานะ (พัก) ผู้ดูแลระบบไม่สามารถเปลี่ยนข้อมูลระหว่างพักได้`);
  if (action === "on" || action === "off") { await setMeta("economy_on", action === "on" ? "1" : "0"); return say(action === "on" ? "เปิดระบบเศรษฐกิจแล้ว" : "ปิดระบบเศรษฐกิจแล้ว (ไม่บังคับตั้งค่าประเทศ และไม่รันไตรมาส)"); }
  if (action === "tick") { await say("กำลังรันไตรมาส"); const r = await tick({ force: true }); return i.followUp({ content: `รันไตรมาสแล้ว: ${JSON.stringify(r)}`, ...eph }); }
  if (action === "broadcast") {
    await say("กำลังส่งแบบตั้งค่าเศรษฐกิจให้เจ้าของสกุลเงินที่ยังไม่ตั้งค่า");
    const rs = await q("select code,owner_id from currencies where owner_id is not null and coalesce(kind,'rp')='rp' and code not in (select code from economies) order by code");
    let ok = 0; const fail = [];
    for (const c of rs) { if (await promptOwner(c.code, c.owner_id)) ok++; else fail.push(`${c.code} <@${c.owner_id}>`); await sleep(900); }
    return i.followUp({ content: `ส่งแล้ว ${ok}/${rs.length}${fail.length ? `\nส่ง DM ไม่ได้ (ให้ใช้ /economy setup): ${fail.join(" · ")}`.slice(0, 1500) : ""}`, ...eph });
  }
  if (!code) return say("ระบุรหัสสกุลเงิน (code)");
  if (action === "unlock") { await q("update economies set setup_locked=0,setup_at=datetime('now'),ticks=0 where code=?", [code]); return say(`ปลดล็อกการตั้งค่าของ ${code} แล้ว (แก้ได้อีก ${EC.setupLockHours} ชั่วโมง)`); }
  if (action === "remove") { await q("delete from economies where code=?", [code]); await q("update econ_debts set status='repaid' where code=?", [code]); await loadProfiled(true); return say(`ลบโปรไฟล์เศรษฐกิจของ ${code} แล้ว`); }
  if (action === "set") {
    const f = i.options.getString("field"), v = i.options.getNumber("value");
    if (!f || v == null) return say("ระบุ field และ value");
    const ok = ["pop", "gdp", "growth", "infl", "unemp", "stab", "cash", "reserves", "tax", "spend", "policy_rate", "shock"];
    if (!ok.includes(f)) return say("ฟิลด์ไม่ถูกต้อง");
    await q(`update economies set ${f}=? where code=?`, [v, code]);
    await q("insert into econ_log (code,kind,amount,detail) values (?,?,?,?)", [code, "admin_set", v, `${f} by ${i.user.id}`]);
    return say(`ตั้ง ${f} ของ ${code} เป็น ${v} แล้ว (บันทึกใน econ_log)`);
  }
  return say("ไม่รู้จักการกระทำนี้");
}

// ================= ปุ่ม / เมนู =================
export async function onSelect(i) {                       // ec:preset:<code>
  const [, , code] = i.customId.split(":");
  const [c] = await q("select code,country,rate,owner_id,locked from currencies where code=? and coalesce(kind,'rp')='rp'", [code]);
  if (!c || c.owner_id !== i.user.id) return i.reply({ content: "สกุลเงินนี้ไม่ใช่ของท่าน", ...eph });
  if (await rest.isCurrencyFrozen(code)) return i.reply({ content: `ประเทศ ${code} อยู่ในสถานะ (พัก) จึงตั้งค่าเศรษฐกิจไม่ได้`, ...eph });
  if (!(await isSigned(i.user.id))) return i.reply({ content: gateText, ...eph });
  if (await loadEco(code)) return i.reply({ content: "ประเทศนี้ตั้งค่าเศรษฐกิจแล้ว ปรับรายละเอียดด้วย /economy setup ภายใน 24 ชั่วโมงแรก", ...eph });
  const e = await createProfile(c, { preset: i.values?.[0] });
  console.log(`[economy] ${i.user.tag || i.user.id} เลือกพรีเซ็ต ${i.values?.[0]} ให้ ${code}`);
  const done = { content: `ตั้งค่าเศรษฐกิจ **${code}** แล้ว ปรับรายละเอียดเองได้ภายใน ${EC.setupLockHours} ชั่วโมงด้วย \`/economy setup\``, embeds: [overviewEmbed(c, e, await loadDebts(code))], components: [] };
  return i.update(done).catch(() => i.reply({ ...done, ...eph }));
}

export async function onButton(i, act, kind, id) {           // ec:ln:y|n:<loanId>
  if (act !== "ln") return false;
  await i.deferUpdate().catch(() => {});
  const [ln] = await q("select * from econ_loans where id=?", [Number(id)]);
  if (!ln || ln.status !== "pending") return i.followUp({ content: "ข้อเสนอนี้ถูกตอบแล้วหรือหมดอายุ", ...eph });
  if (await rest.isCurrencyFrozen(ln.borrower) || await rest.isCurrencyFrozen(ln.lender)) return i.followUp({ content: "ประเทศผู้กู้หรือผู้ให้กู้อยู่ในสถานะ (พัก) จึงยอมรับ ปฏิเสธ หรือหมดอายุข้อเสนอนี้ไม่ได้ระหว่างพัก", ...eph });
  const [lc] = await q("select owner_id,country from currencies where code=?", [ln.lender]);
  if (!lc || lc.owner_id !== i.user.id) return i.followUp({ content: "ข้อเสนอนี้ไม่ใช่ของท่าน", ...eph });
  if (Date.parse(String(ln.expires_at).replace(" ", "T") + "Z") < Date.now()) { await q("update econ_loans set status='expired' where id=?", [ln.id]); return i.editReply({ content: "ข้อเสนอหมดอายุแล้ว", embeds: [], components: [] }); }
  if (kind === "n") {
    await q("update econ_loans set status='declined',decided_at=datetime('now') where id=?", [ln.id]);
    const [b] = await q("select owner_id from currencies where code=?", [ln.borrower]);
    if (b?.owner_id) dm(b.owner_id, { content: `${ln.lender} ปฏิเสธข้อเสนอกู้ ${usd(ln.amount)} ของ ${ln.borrower}` }).catch(() => {});
    return i.editReply({ content: "ปฏิเสธข้อเสนอแล้ว", embeds: [], components: [] });
  }
  const le = await loadEco(ln.lender), be = await loadEco(ln.borrower);
  if (!le || !be) return i.editReply({ content: "ข้อมูลเศรษฐกิจของคู่สัญญาไม่พร้อม", embeds: [], components: [] });
  const pb = await pairBlock(ln.borrower, ln.lender); if (pb) return i.editReply({ content: pb, embeds: [], components: [] });
  if (ln.amount > le.reserves * EC.loanReserveShare / 100 + 1) return i.editReply({ content: `ทุนสำรองของท่านไม่พอให้กู้เท่านี้แล้ว (ให้กู้ได้ ${usd(le.reserves * EC.loanReserveShare / 100)})`, embeds: [], components: [] });
  const claimed = await q("update econ_loans set status='accepted',decided_at=datetime('now') where id=? and status='pending' returning id", [ln.id]);
  if (!claimed.length) return i.followUp({ content: "ข้อเสนอนี้ถูกตอบไปแล้ว", ...eph });
  const st = [`update economies set reserves=reserves-${num(ln.amount)} where code=${sq(ln.lender)};`,
    `insert into econ_debts (code,kind,lender,principal,rate,purpose) values (${sq(ln.borrower)},'country',${sq(ln.lender)},${num(ln.amount)},${num(ln.rate)},${sq(ln.purpose)});`];
  const nb = { ...be };
  if (ln.purpose === "budget") nb.cash += ln.amount; else if (ln.purpose === "invest") nb.invest_pool += ln.amount; else if (ln.purpose === "recovery") nb.shock = Math.min(4, be.shock + ln.amount / be.gdp * 50); else nb.reserves += ln.amount;
  st.push(`update economies set cash=${num(nb.cash)},invest_pool=${num(nb.invest_pool)},shock=${num(nb.shock)},reserves=${num(nb.reserves)} where code=${sq(ln.borrower)};`,
    logSQL(ln.borrower, "borrow", ln.amount, `country:${ln.lender}/${ln.purpose}`), logSQL(ln.lender, "lend", ln.amount, `to:${ln.borrower}`),
    economicNetworkEventSql({ ref: `network:loan:${ln.id}`, originCode: ln.lender, counterpartyCode: ln.borrower,
      eventType: "cross_border_credit", category: "finance", amountUsd: Number(ln.amount) || 0, polarity: 1,
      details: `สินเชื่อข้ามประเทศ ${ln.lender} → ${ln.borrower}: ${ln.purpose || "ไม่ระบุ"}` }));
  await qBatch(st);
  try {
    await recordEconomicNetworkEvent({ ref: `network:loan:${ln.id}`, originCode: ln.lender, counterpartyCode: ln.borrower,
      eventType: "cross_border_credit", category: "finance", amountUsd: Number(ln.amount) || 0, polarity: 1,
      details: `สินเชื่อข้ามประเทศ ${ln.lender} → ${ln.borrower}: ${ln.purpose || "ไม่ระบุ"}` });
  } catch (error) { console.error("[economic-network] loan event:", error?.message || error); }
  const [b] = await q("select owner_id from currencies where code=?", [ln.borrower]);
  if (b?.owner_id) dm(b.owner_id, { content: `${ln.lender} ยอมรับให้กู้ ${usd(ln.amount)} ดอกเบี้ย ${f1(ln.rate)}%/ปี · เงินเข้าตามวัตถุประสงค์: ${PURPOSE_TH[ln.purpose]}` }).catch(() => {});
  await feed.post("economy", { embeds: [new EmbedBuilder().setColor(COL.blue).setTitle(`ข้อตกลงเงินกู้ระหว่างประเทศ`).setDescription(`**${ln.lender}** ให้ **${ln.borrower}** กู้ ${usd(ln.amount)} ดอกเบี้ย ${f1(ln.rate)}%/ปี`).setFooter(foot()).setTimestamp()] }).catch(() => {});
  return i.editReply({ content: `ให้กู้ ${usd(ln.amount)} แก่ ${ln.borrower} แล้ว ทุนสำรองของท่านลดลงตามจำนวน และจะได้ดอกเบี้ยทุกไตรมาส`, embeds: [], components: [] });
}

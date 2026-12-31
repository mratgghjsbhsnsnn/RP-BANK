// รายงานเงินในคลังอัตโนมัติ (treasury) v5.4
//  - คำนวณจากข้อมูลประเทศที่ระบบให้กรอกไว้แล้ว (/economy setup) + ข้อมูลการคลังละเอียดที่ผู้เล่นกรอกเพิ่ม (/treasury fill เช่น ภาษีที่เก็บได้ต่อปี)
//  - โพสต์อัตโนมัติลงช่องหัวข้อ "treasury" (ตั้งด้วย /autochannel · ถ้าไม่ตั้งจะส่งไปช่อง "economy")
//  - ส่งแบบกรอกให้เจ้าของสกุลเงินที่ยังไม่กรอกซ้ำเป็นระยะ และผู้ดูแลสั่งส่งใหม่ทันทีได้ (/treasury remind)
//  ตัวเลขรายปีที่ผู้เล่นรายงานเป็นฐานกระแสเงินสดจริงรายไตรมาส; ข้อมูลที่ขาดใช้ค่าเฉลี่ยต่อประชากรและโมเดล GDP สำรอง
import { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle, PermissionFlagsBits } from "discord.js";
import { q, sq, getMeta, setMeta, dm, sendPrivate, COL, foot, sleep, today, ADMIN, eph, hasAdmin, askGemini } from "../core/lib.js";
import { RULES } from "../features/rules.js";
import * as economy from "./economy.js";
import * as feed from "../features/feed.js";
import { isSigned, gateText } from "./contract.js";
import { deriveBindings } from "./treasury-bind.js";
import { paginateEmbedFields } from "../core/discord-embed-utils.js";
import { parseAmount } from "./treasury-amount.js";
export { parseAmount } from "./treasury-amount.js";
import * as ledger from "./treasury-ledger.js";
import * as rest from "../core/rest.js";
import { slotNow, fiscalOf, ANI, flowRates, fmtReal, msToNextQuarter } from "../ai/anijin-time.js";
import { weightedFiscalBenchmarks } from "./fiscal-benchmarks.js";
import { annualFiscalEstimate, FISCAL_CATEGORY_LABELS, FISCAL_REVENUE_LABELS } from "./fiscal-model.js";
import { reconcileFiscalInputs, FISCAL_FLOW_KEYS } from "./fiscal-reality.js";

const T = RULES.treasury;
const TAX_REPORT_KEYS = ["tax_personal_year", "tax_corp_year", "tax_vat_year", "tax_property_year"];
const usd = economy.usd, people = economy.people;
const f1 = n => Number(n).toFixed(1);
const sg = n => (n >= 0 ? "+" : "") + f1(n);
const fiscalSourceMark = source => source === "reported" ? "📝" : source === "combined" ? "📝+🧮" : "🧮";
const row = (...b) => new ActionRowBuilder().addComponents(...b);

// ================= ชุดข้อมูลที่ผู้เล่นกรอกเพิ่ม (หน้าละ 5 ช่อง ตามข้อจำกัดของ Discord) =================
// type: usd = ดอลลาร์ต่อปี · pct = ร้อยละ · count = จำนวนคน · num = ตัวเลขทั่วไป · text = ข้อความ
const F = (key, label, type, ph) => ({ key, label, type, ph });
export const PAGES = [
  { id: 1, title: "ภาษีที่เก็บได้", fields: [
    F("tax_total_year", "ภาษีที่เก็บได้ต่อปี (รวมทุกประเภท)", "usd", "เช่น 250B หรือ 1.2T หรือ 35000000"),
    F("tax_personal_year", "ภาษีเงินได้บุคคลธรรมดา ต่อปี", "usd", "เช่น 80B"),
    F("tax_corp_year", "ภาษีเงินได้นิติบุคคล ต่อปี", "usd", "เช่น 60B"),
    F("tax_vat_year", "ภาษีมูลค่าเพิ่ม/ภาษีขาย ต่อปี", "usd", "เช่น 70B"),
    F("note_p1", "หมายเหตุหมวดนี้ (ที่มา/เหตุผล)", "text", "ที่มาของตัวเลข เหตุผล หรือข้อสังเกต")] },
  { id: 2, title: "ศุลกากรและรายได้รัฐอื่น", fields: [
    F("customs_year", "ศุลกากร/ภาษีนำเข้า ต่อปี", "usd", "เช่น 10B"),
    F("tax_property_year", "ภาษีทรัพย์สิน/ที่ดิน ต่อปี", "usd", "เช่น 5B"),
    F("resource_year", "รายได้ทรัพยากรธรรมชาติ/สัมปทาน ต่อปี", "usd", "เช่น 20B"),
    F("soe_year", "กำไรรัฐวิสาหกิจที่นำส่งรัฐ ต่อปี", "usd", "เช่น 8B"),
    F("note_p2", "หมายเหตุหมวดนี้ (ที่มา/เหตุผล)", "text", "ที่มาของตัวเลข เหตุผล หรือข้อสังเกต")] },
  { id: 3, title: "รายได้อื่นและความช่วยเหลือ", fields: [
    F("fees_year", "ค่าธรรมเนียม/ค่าปรับ/รายได้อื่น ต่อปี", "usd", "เช่น 3B"),
    F("aid_in_year", "เงินช่วยเหลือจากต่างประเทศที่ได้รับ ต่อปี", "usd", "เช่น 1B"),
    F("aid_out_year", "เงินช่วยเหลือประเทศอื่น ต่อปี", "usd", "เช่น 0.5B"),
    F("interest_year", "ดอกเบี้ยหนี้ที่จ่ายจริง ต่อปี", "usd", "เช่น 6B"),
    F("note_p3", "หมายเหตุหมวดนี้ (ที่มา/เหตุผล)", "text", "ที่มาของตัวเลข เหตุผล หรือข้อสังเกต")] },
  { id: 4, title: "งบประมาณประจำปี", fields: [
    F("budget_total_year", "รายจ่ายรวมของรัฐต่อปี (รวมรายจ่ายประจำและลงทุน)", "usd", "เช่น 180B"),
    F("budget_revenue_year", "ประมาณการรายได้รวมประจำปี", "usd", "เช่น 170B"),
    F("budget_capex_year", "งบลงทุนประจำปี", "usd", "เช่น 30B"),
    F("budget_contingency_year", "งบสำรองจ่ายฉุกเฉินประจำปี", "usd", "เช่น 5B"),
    F("note_p4", "หมายเหตุหมวดนี้ (ที่มา/เหตุผล)", "text", "ที่มาของตัวเลข เหตุผล หรือข้อสังเกต")] },
  { id: 5, title: "รายจ่ายประจำของรัฐ", fields: [
    F("salary_year", "เงินเดือนข้าราชการทั้งหมด ต่อปี", "usd", "เช่น 40B"),
    F("civil_servants", "จำนวนข้าราชการ/เจ้าหน้าที่รัฐ (คน)", "count", "เช่น 1200000"),
    F("pension_year", "บำเหน็จบำนาญ ต่อปี", "usd", "เช่น 12B"),
    F("subsidy_year", "เงินอุดหนุน (พลังงาน อาหาร เกษตร) ต่อปี", "usd", "เช่น 9B"),
    F("note_p5", "หมายเหตุหมวดนี้ (ที่มา/เหตุผล)", "text", "ที่มาของตัวเลข เหตุผล หรือข้อสังเกต")] },
  { id: 6, title: "รายจ่ายตามภารกิจ", fields: [
    F("defense_year", "งบกลาโหมและความมั่นคง ต่อปี", "usd", "เช่น 15B"),
    F("edu_year", "งบการศึกษา ต่อปี", "usd", "เช่น 20B"),
    F("health_year", "งบสาธารณสุข ต่อปี", "usd", "เช่น 18B"),
    F("infra_year", "งบโครงสร้างพื้นฐาน/ลงทุนรัฐ ต่อปี", "usd", "เช่น 22B"),
    F("note_p6", "หมายเหตุหมวดนี้ (ที่มา/เหตุผล)", "text", "ที่มาของตัวเลข เหตุผล หรือข้อสังเกต")] },
  { id: 7, title: "เงินในคลังและทุนสำรอง", fields: [
    F("cash_now", "ยอดเงินคงเหลือในคลังรัฐปัจจุบัน (รวมงบที่อยู่ในคลัง)", "usd", "เช่น 100,000 ล้าน หรือ 100B"),
    F("fx_reserves", "ทุนสำรองเงินตราต่างประเทศ", "usd", "เช่น 90B"),
    F("gold_tonnes", "ทองคำสำรอง (ตัน)", "num", "เช่น 250"),
    F("wealth_fund", "กองทุนความมั่งคั่งแห่งชาติ", "usd", "เช่น 40B"),
    F("note_p7", "หมายเหตุหมวดนี้ (ที่มา/เหตุผล)", "text", "ที่มาของตัวเลข เหตุผล หรือข้อสังเกต")] },
  { id: 8, title: "ทรัพย์สินและหนี้สินของรัฐ", fields: [
    F("state_assets", "มูลค่าทรัพย์สินรัฐอื่นๆ (ที่ดิน/รัฐวิสาหกิจ)", "usd", "เช่น 300B"),
    F("debt_dom", "หนี้ในประเทศรวม", "usd", "เช่น 120B"),
    F("debt_for", "หนี้ต่างประเทศรวม", "usd", "เช่น 50B"),
    F("debt_avg_rate", "ดอกเบี้ยเฉลี่ยของหนี้ (% ต่อปี)", "pct", "เช่น 4.5"),
    F("note_p8", "หมายเหตุหมวดนี้ (ที่มา/เหตุผล)", "text", "ที่มาของตัวเลข เหตุผล หรือข้อสังเกต")] },
  { id: 9, title: "ภาระผูกพันและแรงงาน", fields: [
    F("arrears", "ภาระค้างจ่าย/หนี้ผู้รับเหมา", "usd", "เช่น 2B"),
    F("guarantees", "หนี้ที่รัฐค้ำประกัน", "usd", "เช่น 15B"),
    F("labor_force", "กำลังแรงงานทั้งหมด (คน)", "count", "เช่น 5000000"),
    F("avg_wage_year", "ค่าจ้างเฉลี่ยต่อคนต่อปี", "usd", "เช่น 9000"),
    F("note_p9", "หมายเหตุหมวดนี้ (ที่มา/เหตุผล)", "text", "ที่มาของตัวเลข เหตุผล หรือข้อสังเกต")] },
  { id: 10, title: "อัตราภาษีและการส่งออก", fields: [
    F("rate_income", "อัตราภาษีเงินได้บุคคลสูงสุด (%)", "pct", "เช่น 35"),
    F("rate_corp", "อัตราภาษีนิติบุคคล (%)", "pct", "เช่น 22"),
    F("rate_vat", "อัตราภาษีมูลค่าเพิ่ม (%)", "pct", "เช่น 10"),
    F("exports_year", "มูลค่าส่งออกต่อปี", "usd", "เช่น 60B"),
    F("note_p10", "หมายเหตุหมวดนี้ (ที่มา/เหตุผล)", "text", "ที่มาของตัวเลข เหตุผล หรือข้อสังเกต")] },
  { id: 11, title: "การนำเข้าและเงินทุนต่างประเทศ", fields: [
    F("imports_year", "มูลค่านำเข้าต่อปี", "usd", "เช่น 55B"),
    F("fdi_year", "เงินลงทุนโดยตรงจากต่างประเทศ ต่อปี", "usd", "เช่น 4B"),
    F("remit_year", "เงินโอนจากแรงงานในต่างประเทศ ต่อปี", "usd", "เช่น 2B"),
    F("tourism_year", "รายได้การท่องเที่ยว ต่อปี", "usd", "เช่น 6B"),
    F("note_p11", "หมายเหตุหมวดนี้ (ที่มา/เหตุผล)", "text", "ที่มาของตัวเลข เหตุผล หรือข้อสังเกต")] },
  { id: 12, title: "นโยบายและหมายเหตุทั่วไป", fields: [
    F("tax_policy_note", "นโยบายภาษีและการจัดเก็บที่ใช้อยู่", "text", "อธิบายสั้นๆ"),
    F("budget_plan", "แผนงบประมาณและการคลังปีหน้า", "text", "อธิบายสั้นๆ"),
    F("notes", "หมายเหตุอื่นๆ เกี่ยวกับการคลัง", "text", "อธิบายสั้นๆ"),
    F("note_assumptions", "สมมติฐานและแหล่งที่มาของตัวเลขทั้งหมด", "text", "เช่น คำนวณจากอะไร ใช้ข้อมูลปีไหน"),
    F("note_changes", "การเปลี่ยนแปลงสำคัญจากปีก่อน", "text", "เช่น ขึ้นภาษี ตัดงบ กู้เพิ่ม")] },
];
export const FIELDS = PAGES.flatMap(p => p.fields);
const num = n => (Number.isFinite(Number(n)) ? String(+Number(n).toPrecision(12)) : "0");
export const FIELD_KEYS = FIELDS.map(f => f.key);
const FIELD_BY = Object.fromEntries(FIELDS.map(f => [f.key, f]));

export function parseField(f, raw) {
  const t = String(raw ?? "").trim();
  if (!t) return { skip: true };                           // เว้นว่าง = ไม่แตะค่าเดิม
  if (t === "-") return { clear: true };                   // พิมพ์ - = ลบค่าเดิม
  if (f.type === "text") return { value: t.slice(0, 500) };
  const v = parseAmount(t);
  if (!Number.isFinite(v) || v < 0) return { error: "ตัวเลขไม่ถูกต้อง" };
  if (f.type === "pct" && v > 100) return { error: "ต้องไม่เกิน 100" };
  if (f.type === "count") return { value: Math.round(v) };
  return { value: v };
}

// ================= ฐานข้อมูล =================
const loadExt = async code => (await q("select * from econ_ext where code=?", [code]))[0] || null;
const has_ = (ext, k) => ext && ext[k] != null && String(ext[k]).trim() !== "";
const NUM_KEYS = FIELDS.filter(f => f.type !== "text").map(f => f.key), NOTE_KEYS = FIELDS.filter(f => f.type === "text").map(f => f.key);
const filledCount = ext => ext ? NUM_KEYS.filter(k => has_(ext, k)).length : 0;          // เฉพาะช่องตัวเลข (หมายเหตุนับแยก)
const notesCount = ext => ext ? NOTE_KEYS.filter(k => has_(ext, k)).length : 0;
async function saveExt(code, by, patch) {
  await q("insert or ignore into econ_ext (code) values (?)", [code]);
  const keys = Object.keys(patch);
  if (keys.length) await q(`update econ_ext set ${keys.map(k => `${k}=?`).join(",")}, updated_at=datetime('now'), by_id=? where code=?`, [...keys.map(k => patch[k]), String(by), code]);
}
// ผูกตัวเลขที่ผู้เล่นรายงานเข้ากับเครื่องคำนวณเศรษฐกิจ (ภาษี โครงสร้างงบ เงินคลัง ทุนสำรอง หนี้) ภายในกรอบกันโกง
export async function applyBinding(code) {
  const e = await economy.loadEco(code), ext = await loadExt(code);
  if (!e || !ext) return null;
  const d = deriveBindings(e, ext, await economy.loadDebts(code));
  const P = d.patch, cols = Object.keys(P), st = [];
  if (cols.length) st.push(`update economies set ${cols.map(k => `${k}=${num(P[k])}`).join(",")} where code=${sq(code)};`);
  for (const a of d.addDebts) st.push(`insert into econ_debts (code,kind,lender,principal,rate,purpose) values (${sq(code)},${sq(a.kind)},NULL,${num(a.principal)},${num(a.rate)},'declared');`);
  const stamps = [d.taxFlow && "bound_tax_at=datetime('now')", d.allocFlow && "bound_alloc_at=datetime('now')", d.stock && "bound_stock_at=datetime('now')", d.debts && "bound_debt_at=datetime('now')"].filter(Boolean);
  if (stamps.length) st.push(`update econ_ext set ${stamps.join(",")} where code=${sq(code)};`);
  if (d.changed) st.push(`insert into econ_log (code,kind,amount,detail) values (${sq(code)},'bind',0,${sq(d.notes.join(" | ").slice(0, 900))});`);
  if (st.length) await q(st.join("\n"));
  return d;
}

async function ownCurrency(uid) {
  return (await q("select code,country,name,owner_id from currencies where owner_id=? and coalesce(kind,'rp')='rp' order by created_at limit 1", [uid]))[0] || null;
}

// ================= คำนวณรายงาน =================
async function worldStats() {
  const es = await q(`select e.code,e.gdp,e.pop,e.tax,e.spend,e.stab,coalesce(e.treasury,0) as treasury,
    x.tax_total_year,x.tax_personal_year,x.tax_corp_year,x.tax_vat_year,x.tax_property_year,x.budget_total_year,
    x.edu_year,x.health_year,x.infra_year,x.budget_capex_year,x.defense_year,x.pension_year,x.subsidy_year,x.salary_year,x.aid_out_year
    from economies e left join econ_ext x on x.code=e.code`);
  const fiscal = weightedFiscalBenchmarks(es);
  return { n: es.length, taxRank: [...es].map(e => ({ code: e.code, v: annualFiscalEstimate(e, e, fiscal).taxAnnual })).sort((a, b) => b.v - a.v), trRank: [...es].map(e => ({ code: e.code, v: e.treasury })).sort((a, b) => b.v - a.v),
    avgTaxPct: es.length ? es.reduce((a, e) => a + e.tax, 0) / es.length : 0, avgSpendPct: es.length ? es.reduce((a, e) => a + e.spend, 0) / es.length : 0,
    taxPerCapita: fiscal.taxPerCapita, spendPerCapita: fiscal.spendPerCapita,
    fiscalCountries: fiscal.countries, taxReported: fiscal.taxReported, spendReported: fiscal.spendReported,
    population: fiscal.population, gdpTotal: fiscal.gdpTotal, taxToGdpPct: fiscal.taxToGdpPct, spendToGdpPct: fiscal.spendToGdpPct };
}
const rankOf = (arr, code) => { const i = arr.findIndex(x => x.code === code); return i < 0 ? "-" : `${i + 1}/${arr.length}`; };

export function computeReport(c, e, debts, ext, world) {
  const m = economy.metrics(e, debts), rt = economy.ratingOf(e, debts);
  const gdp = e.gdp, pop = e.pop, x = reconcileFiscalInputs(e, ext || {}).values;
  const quarter = ((e.ticks || 0) % 4) || 4;
  const taxModel = e.tax / 100 * gdp * (0.85 + 0.15 * (Number(e.stab) || 0) / 100), spendModel = e.spend / 100 * gdp;
  const taxYtd = e.tax_year || 0, tariffYtd = e.tariff_year || 0;
  const tariffAnn = tariffYtd * 4 / quarter;
  const fiscal = annualFiscalEstimate(e, x, world || {});
  const taxAnn = fiscal.taxAnnual;
  const spendAnn = fiscal.spendAnnual;
  const customsAnn = x.customs_year ?? tariffAnn;
  const otherRev = ["resource_year", "soe_year", "fees_year", "aid_in_year"].reduce((a, k) => a + (x[k] || 0), 0);
  const revTotal = taxAnn + customsAnn + otherRev;
  const interestAnn = x.interest_year ?? m.interest;
  const allocBreakdown = Object.fromEntries(fiscal.spendingBreakdown.map(item => [item.category, item]));
  const alloc = { edu: allocBreakdown.edu?.amount || 0, health: allocBreakdown.health?.amount || 0, infra: allocBreakdown.infra?.amount || 0,
    def: allocBreakdown.defense?.amount || 0, welfare: allocBreakdown.welfare?.amount || 0, admin: allocBreakdown.admin?.amount || 0, other: allocBreakdown.other?.amount || 0,
    sources: allocBreakdown, taxSource: fiscal.taxSource, spendSource: fiscal.spendSource, otherRevenueSource: fiscal.otherRevenueSource };
  const primary = revTotal - spendAnn, balance = primary - interestAnn;
  const modelBalance = taxModel - spendModel - m.interest + tariffAnn;
  const annualDef = Math.max(0, -balance);
  const runwayQ = annualDef > 0 ? Math.max(0, (e.treasury || 0)) / (annualDef / 4) : Infinity;
  const imports = x.imports_year ?? (e.import_year ? e.import_year * 4 / quarter : 0);
  const resMonths = imports > 0 ? (x.fx_reserves ?? e.reserves) / (imports / 12) : null;
  const assets = (e.treasury || 0) + (e.reserves || 0) + (x.wealth_fund || 0) + (x.state_assets || 0);
  const variance = (x.tax_total_year != null || TAX_REPORT_KEYS.some(k => x[k] != null)) && taxModel > 0 ? (taxAnn / taxModel - 1) * 100 : null;
  const eduPctGdp = gdp > 0 ? alloc.edu / gdp * 100 : 0;
  const eduPctBudget = spendAnn > 0 ? alloc.edu / spendAnn * 100 : 0;
  const warns = [];
  if (revTotal > 0 && interestAnn / revTotal > 0.25) warns.push(`ภาระดอกเบี้ยกินรายได้รัฐ ${f1(interestAnn / revTotal * 100)}%`);
  if (-balance / gdp * 100 > 6) warns.push(`ขาดดุลรวมสูง ${f1(-balance / gdp * 100)}% GDP`);
  if ((e.treasury || 0) < 0) warns.push("เงินคลังสุทธิติดลบ ต้องกู้หรือพิมพ์เงินอุดงบ");
  else if (Number.isFinite(runwayQ) && runwayQ < 8) warns.push(`คลังสุทธิพอใช้อีกราว ${f1(runwayQ)} ไตรมาสถ้าขาดดุลต่อเนื่อง`);
  if (m.debtPct > 100) warns.push(`หนี้สาธารณะเกิน GDP (${f1(m.debtPct)}%)`);
  if (resMonths != null && resMonths < 3) warns.push(`ทุนสำรองเทียบนำเข้าได้เพียง ${f1(resMonths)} เดือน`);
  if (variance != null && Math.abs(variance) > 35) warns.push(`ภาษีที่รายงานต่างจากที่ระบบคำนวณ (${sg(variance)}%) มาก ควรชี้แจงที่มา`);
  if (e.tax > 45) warns.push(`ภาระภาษีสูง ${f1(e.tax)}% GDP เสี่ยงต่อความไม่พอใจและการหนีภาษี`);
  if (x.rate_vat != null && x.rate_corp != null && x.tax_total_year == null) warns.push("ระบุอัตราภาษีแล้วแต่ยังไม่ระบุยอดภาษีที่เก็บได้ต่อปี");
  // UNESCO Education 2030 uses 4–6% GDP and/or 15–20% of public expenditure as reference ranges.
  // Warn only when both lower reference checks are missed; this is a diagnostic, not a forced minimum.
  if (eduPctGdp < 4 && eduPctBudget < 15) warns.push(`งบการศึกษาต่ำกว่าจุดอ้างอิง UNESCO ทั้งสองด้าน (${f1(eduPctGdp)}% GDP · ${f1(eduPctBudget)}% ของงบรัฐ)`);
  const filled = filledCount(ext);
  return { m, rt, gdp, pop, quarter, taxModel, spendModel, spendAnn, taxYtd, tariffYtd, tariffAnn, taxAnn, customsAnn, otherRev, revTotal, interestAnn, alloc, eduPctGdp, eduPctBudget, otherRevenueSource: fiscal.otherRevenueSource, primary, balance,
    modelBalance, runwayQ, imports, resMonths, assets, variance, warns, filled, total: NUM_KEYS.length, notesFilled: notesCount(ext), notesTotal: NOTE_KEYS.length, world };
}

export const KIND_TH = { fx_reserve_in: "เงินตราต่างประเทศเข้าทุนสำรอง", fx_intervention: "ซื้อคืนค่าเงิน/ดูดซับสภาพคล่อง", tax_income: "รายรับภาษีอัตโนมัติ", other_income: "รายรับอื่นอัตโนมัติ", customs_income: "รายรับศุลกากร", budget_spend: "รายจ่ายงบรัฐ", interest_payment: "จ่ายดอกเบี้ย", interest_domestic: "จ่ายดอกเบี้ยในประเทศ (หมุนกลับตลาด)", interest_external: "จ่ายดอกเบี้ยต่างประเทศ (เงินไหลออก)", draw: "เบิกงบ", withdraw: "ถอนเข้าคลัง", deposit: "ฝากออกจากคลัง", transfer_out: "โอนออก", transfer_in: "โอนเข้า", rp_spend: "หักจากโรล", calibrate: "ปรับยอดตามข้อมูล", credit: "ผู้ดูแลเพิ่มยอด", debit: "ผู้ดูแลหักยอด", refund: "คืนรายการ" };
const line = (label, v) => `${label} ${v}`;
const decl = (v, model) => v == null ? "" : ` · ผู้เล่นรายงาน **${usd(v)}**${model > 0 ? ` (${sg((v / model - 1) * 100)}% จากที่คำนวณ)` : ""}`;

// หมายเหตุทั้งหมดที่ผู้เล่นกรอก (ทุกหมวด รวมงบประจำปี)
export function noteLines(x) {
  const out = [];
  for (const p of PAGES) for (const f of p.fields) if (f.type === "text" && x?.[f.key] != null && String(x[f.key]).trim()) out.push({ title: f.key.startsWith("note_p") ? p.title : f.label.replace(/ \(.*?\)/, ""), text: String(x[f.key]).trim() });
  return out;
}
export function notesEmbed(c, ext) {
  const ns = noteLines(ext); if (!ns.length) return null;
  const e = new EmbedBuilder().setColor(COL.blue).setTitle(`หมายเหตุประกอบรายงานคลัง · ${c.country || c.code} (${c.code})`).setFooter(foot());
  for (const n of ns.slice(0, 16)) e.addFields({ name: n.title.slice(0, 80), value: n.text.slice(0, 280) });
  return e;
}
export function reportEmbeds(c, e, debts, ext, world, led = { rows: [], totals: [] }) {
  const R = computeReport(c, e, debts, ext, world), x = ext || {}, m = R.m;
  led.used = (led.totals || []).filter(r => r.kind === "draw" || r.kind === "rp_spend").reduce((a, r) => a + Number(r.s || 0), 0);
  const fy = fiscalOf(e.ticks), fr = flowRates(R.revTotal), sr = flowRates(R.spendAnn);
  const head = `${c.country || c.code} (${c.code})`;
  const byKind = Object.keys(economy.KIND_TH).map(k => [k, economy.debtSum(debts, d => d.kind === k)]).filter(([, v]) => v > 0);
  const wAvg = m.debt > 0 ? debts.filter(d => d.status !== "repaid").reduce((a, d) => a + d.principal * d.rate, 0) / m.debt : 0;
  const e1 = new EmbedBuilder().setColor(R.balance >= 0 ? COL.up : COL.down).setTitle(`รายงานคลัง (1/2): รายรับ–รายจ่าย · ${head}`)
    .setDescription(`ไตรมาส ${R.quarter}/4 ของปีงบประมาณ · ตัวเลขเป็น USD ต่อปี · รายรับ/รายจ่ายประมวลผลและลงบัญชีทุกไตรมาส · 📝 ข้อมูลที่ผู้เล่นกรอก · 🧮 ระบบคำนวณจากประชากร/ค่าเฉลี่ย/นโยบาย${x.tax_total_year != null || ext ? " + ข้อมูลที่ผู้เล่นรายงาน" : ""}`)
    .addFields(
      { name: "ขนาดเศรษฐกิจ", value: [`GDP **${usd(R.gdp)}** · ประชากร ${people(R.pop)}`, `รายได้ต่อหัว ${usd(m.pc)}/ปี · โต ${sg(e.growth)}% · เงินเฟ้อ ${f1(e.infl)}% · ว่างงาน ${f1(e.unemp)}%`, `ภาค: เกษตร ${f1(e.agri)}% · อุตสาหกรรม ${f1(e.ind)}% · บริการ ${f1(e.serv)}%`].join("\n") },
      { name: "รายรับรัฐ (ต่อปี)", value: [
        `ภาษีฐานรายปี **${usd(R.taxAnn)}** ${R.alloc.taxSource === "reported" ? "📝 ฐานจากยอดรวมที่ผู้เล่นกรอก" : R.alloc.taxSource === "reported_breakdown" ? "📝 รวมจากรายการภาษีที่กรอก" : "🧮 ระบบคำนวณตามค่าเฉลี่ยต่อหัว"}`,
        `เทียบสูตรภาษีตาม GDP (${f1(e.tax)}% GDP) ${usd(R.taxModel)} · ยอดที่รับจริงสะสมปีนี้ ${usd(R.taxYtd)} (ไตรมาส ${R.quarter}/4)`,
        `ภาษีเฉลี่ยต่อหัว ${usd(R.taxAnn / Math.max(1, R.pop))}/ปี · ค่าเฉลี่ยถ่วงน้ำหนักทุกประเทศ ${usd(world?.taxPerCapita || 0)}/คน/ปี`,
        `กรอบภาษีตามประชากรที่ค่าเฉลี่ยระบบ ≈ ${usd((world?.taxPerCapita || 0) * R.pop)}/ปี · ประเทศที่ใช้ยอดรายงานจริง ${world?.taxReported || 0}/${world?.fiscalCountries || 0}`,
        `ศุลกากร ${usd(R.customsAnn)} (สะสมปีนี้ ${usd(R.tariffYtd)})${x.customs_year != null ? " · ตามที่รายงาน" : ""}`,
        R.otherRevenueSource === "reported" ? `รายได้อื่น ${usd(R.otherRev)} 📝 (ทรัพยากร ${usd(x.resource_year || 0)} · รัฐวิสาหกิจ ${usd(x.soe_year || 0)} · ค่าธรรมเนียม ${usd(x.fees_year || 0)} · ช่วยเหลือรับ ${usd(x.aid_in_year || 0)}) · ระบบทยอยเข้าคลังทุกไตรมาส` : "รายได้อื่น: ยังไม่ได้รายงาน (ไม่มีการนำยอดที่ไม่กรอกมาสร้างเอง)",
        `**รวมรายรับ ${usd(R.revTotal)}** (${f1(R.revTotal / R.gdp * 100)}% GDP · ${usd(R.revTotal / Math.max(1, R.pop))}/หัว)`].join("\n").slice(0, 1020) },
      { name: "โครงสร้างภาษีที่รายงาน", value: (x.tax_personal_year != null || x.tax_corp_year != null || x.tax_vat_year != null || x.tax_property_year != null)
        ? [x.tax_personal_year != null && `บุคคลธรรมดา ${usd(x.tax_personal_year)}`, x.tax_corp_year != null && `นิติบุคคล ${usd(x.tax_corp_year)}`, x.tax_vat_year != null && `VAT/ภาษีขาย ${usd(x.tax_vat_year)}`, x.tax_property_year != null && `ทรัพย์สิน ${usd(x.tax_property_year)}`].filter(Boolean).join(" · ")
          + `\nอัตรา: เงินได้ ${x.rate_income != null ? f1(x.rate_income) + "%" : "-"} · นิติบุคคล ${x.rate_corp != null ? f1(x.rate_corp) + "%" : "-"} · VAT ${x.rate_vat != null ? f1(x.rate_vat) + "%" : "-"}`
        : "ยังไม่ได้รายงานแยกประเภท (ใช้ /treasury fill)" },
      { name: "รายจ่ายรัฐ (ต่อปี)", value: [
        `**รวม ${usd(R.spendAnn)}** (${f1(R.spendAnn / R.gdp * 100)}% GDP · ${usd(R.spendAnn / Math.max(1, R.pop))}/หัว) ${fiscalSourceMark(R.alloc.spendSource === "reported" ? "reported" : R.alloc.spendSource === "combined_model" ? "combined" : "system")} ${R.alloc.spendSource === "reported" ? "ผู้เล่นกรอก" : R.alloc.spendSource === "combined_model" ? "ใช้ยอดบางส่วนและระบบเติมส่วนต่าง" : "ระบบคำนวณจากค่าเฉลี่ยต่อหัว"}`,
        `รายจ่ายเฉลี่ยต่อหัว ${usd(R.spendAnn / Math.max(1, R.pop))}/ปี · ค่าเฉลี่ยถ่วงน้ำหนักทุกประเทศ ${usd(world?.spendPerCapita || 0)}/คน/ปี`,
        `กรอบรายจ่ายตามประชากรที่ค่าเฉลี่ยระบบ ≈ ${usd((world?.spendPerCapita || 0) * R.pop)}/ปี · ประเทศที่ใช้ยอดรายงานจริง ${world?.spendReported || 0}/${world?.fiscalCountries || 0}`,
        `รายจ่ายสะสมปีนี้ ${usd(e.spend_year || 0)} · ดอกเบี้ยที่จ่ายสะสม ${usd(e.interest_year || 0)} (อัปเดตทุก 12 ชั่วโมงจริง)`,
        `การศึกษา ${usd(R.alloc.edu)} ${fiscalSourceMark(R.alloc.sources.edu?.source)} · สาธารณสุข ${usd(R.alloc.health)} ${fiscalSourceMark(R.alloc.sources.health?.source)}`,
        `โครงสร้างพื้นฐาน ${usd(R.alloc.infra)} ${fiscalSourceMark(R.alloc.sources.infra?.source)} · กลาโหม ${usd(R.alloc.def)} ${fiscalSourceMark(R.alloc.sources.defense?.source)}`,
        `สวัสดิการ ${usd(R.alloc.welfare)} ${fiscalSourceMark(R.alloc.sources.welfare?.source)} · บริหาร ${usd(R.alloc.admin)} ${fiscalSourceMark(R.alloc.sources.admin?.source)}`,
        `รายจ่ายอื่น ${usd(R.alloc.other)} ${fiscalSourceMark(R.alloc.sources.other?.source)} · การศึกษา ${f1(R.eduPctGdp)}% GDP / ${f1(R.eduPctBudget)}% งบรัฐ (UNESCO อ้างอิง 4–6% GDP หรือ 15–20% งบรัฐ)`,
        `ดอกเบี้ยหนี้ ${usd(R.interestAnn)}/ปี${x.interest_year != null ? " (ตามที่รายงาน)" : ""} (${f1(R.revTotal > 0 ? R.interestAnn / R.revTotal * 100 : 0)}% ของรายรับ)`,
        `ดอกเบี้ยในประเทศหมุนกลับสู่ตลาด; ดอกเบี้ยต่างประเทศหักจากเงินหมุนเวียนและทุนสำรอง`].join("\n").slice(0, 1020) },
      { name: "รายจ่ายประจำที่รายงาน", value: (x.salary_year != null || x.pension_year != null || x.subsidy_year != null || x.aid_out_year != null)
        ? [x.salary_year != null && `เงินเดือนข้าราชการ ${usd(x.salary_year)}${x.civil_servants ? ` (${Math.round(x.civil_servants).toLocaleString("en-US")} คน · เฉลี่ย ${usd(x.salary_year / x.civil_servants)}/คน/ปี · ${f1(x.civil_servants / R.pop * 1000)} คนต่อประชากรพันคน)` : ""}`,
          x.pension_year != null && `บำเหน็จบำนาญ ${usd(x.pension_year)}`, x.subsidy_year != null && `เงินอุดหนุน ${usd(x.subsidy_year)}`, x.aid_out_year != null && `ช่วยเหลือต่างประเทศ ${usd(x.aid_out_year)}`,
          x.salary_year != null && R.revTotal > 0 && `ค่าจ้างภาครัฐเทียบรายรับ ${f1(x.salary_year / R.revTotal * 100)}%`].filter(Boolean).join("\n")
        : "ยังไม่ได้รายงาน (ใช้ /treasury fill)" },
      { name: "จังหวะเงินตามเวลาอนิจิน", value: [
        `1 ไตรมาสอนิจิน = ${fmtReal(ANI.quarterMs)} จริง · 1 ปีอนิจิน = ${fmtReal(ANI.yearMs)} · **ปีอนิจินที่ ${fy.year} ไตรมาส ${fy.quarter}/4** (อีก ${fy.quartersLeft} รอบจะครบปีงบประมาณ)`,
        `รายรับเข้าคลังไตรมาสละ **${usd(fr.perQuarter)}** (≈ ${usd(fr.perRealHour)}/ชม.จริง · ${usd(fr.perAniDay)}/วันอนิจิน) · รายจ่ายออกไตรมาสละ ${usd(sr.perQuarter)} (≈ ${usd(sr.perRealHour)}/ชม.จริง)`,
        `รอบเศรษฐกิจถัดไปในอีก ${fmtReal(msToNextQuarter())} (ภาษี รายจ่าย ดอกเบี้ย ลงคลังพร้อมกัน)`].join("\n") },
      { name: "งบประมาณประจำปี", value: (x.budget_total_year != null || x.budget_revenue_year != null || x.budget_capex_year != null || x.budget_contingency_year != null) ? [
        x.budget_total_year != null ? `งบรายจ่ายรวม **${usd(x.budget_total_year)}** (${f1(x.budget_total_year / R.gdp * 100)}% GDP) เทียบรายจ่ายที่ระบบคำนวณ ${usd(R.spendModel)} (${sg(R.spendModel > 0 ? (x.budget_total_year / R.spendModel - 1) * 100 : 0)}%)` : null,
        x.budget_revenue_year != null ? `ประมาณการรายได้ ${usd(x.budget_revenue_year)} เทียบรายรับที่คำนวณ ${usd(R.revTotal)} (${sg((x.budget_revenue_year / R.revTotal - 1) * 100)}%)` : null,
        (x.budget_total_year != null && x.budget_revenue_year != null) ? `ดุลตามงบประมาณ ${usd(x.budget_revenue_year - x.budget_total_year)} (${sg((x.budget_revenue_year - x.budget_total_year) / R.gdp * 100)}% GDP)` : null,
        x.budget_capex_year != null ? `งบลงทุน ${usd(x.budget_capex_year)}${x.budget_total_year ? ` (${f1(x.budget_capex_year / x.budget_total_year * 100)}% ของงบ)` : ""}` : null,
        x.budget_contingency_year != null ? `งบสำรองจ่ายฉุกเฉิน ${usd(x.budget_contingency_year)}` : null,
        (led.used > 0 && x.budget_total_year) ? `เบิกใช้แล้วปีนี้ ${usd(led.used)} (${f1(led.used / x.budget_total_year * 100)}% ของงบ)` : null,
        x.note_p4 ? `หมายเหตุ: ${String(x.note_p4).slice(0, 160)}` : null].filter(Boolean).join("\n").slice(0, 1020) : "ยังไม่ได้รายงานงบประมาณประจำปี (ใช้ /treasury fill หน้า 4)" },
      { name: "ดุลงบประมาณ", value: `ดุลปฐมภูมิ **${usd(R.primary)}** (${sg(R.primary / R.gdp * 100)}% GDP) · ดุลรวมหลังดอกเบี้ย **${usd(R.balance)}** (${sg(R.balance / R.gdp * 100)}% GDP)\nดุลตามเครื่องคำนวณหลัก ${usd(R.modelBalance)}/ปี · ${R.balance >= 0 ? "เกินดุล" : "ขาดดุล"}` })
    .setFooter(foot()).setTimestamp();
  const e2 = new EmbedBuilder().setColor(economy.ratingOf ? COL.blue : COL.blue).setTitle(`รายงานคลัง (2/2): ฐานะคลัง หนี้ ตัวชี้วัด · ${head}`)
    .addFields(
      { name: "เงินในคลังและทรัพย์สิน", value: [
        `**เงินคลังสุทธิ (ไม่รวมเงินกู้/เงินพิมพ์) ${usd(e.treasury || 0)}** · เงินสดรวมทุกบัญชี ${usd(e.cash || 0)}`,
        `ทุนสำรองระหว่างประเทศ ${usd(e.reserves || 0)} (${f1(m.resPct)}% GDP)${x.fx_reserves != null ? ` · รายงาน ${usd(x.fx_reserves)}` : ""}`,
        x.cash_now != null ? `ยอดที่เจ้าของระบุล่าสุด ${usd(x.cash_now)}` : null,
        x.gold_tonnes != null ? `ทองคำสำรอง ${Number(x.gold_tonnes).toLocaleString("en-US")} ตัน` : null,
        x.wealth_fund != null ? `กองทุนความมั่งคั่ง ${usd(x.wealth_fund)}` : null, x.state_assets != null ? `ทรัพย์สินรัฐอื่นๆ ${usd(x.state_assets)}` : null,
        e.invest_pool > 0 ? `กองทุนลงทุนโครงสร้างพื้นฐาน ${usd(e.invest_pool)}` : null,
        `ปริมาณเงินในระบบ ${usd(e.money || 0)} · พิมพ์เงินสะสม ${usd(e.printed_total || 0)}`,
        `เงินภาษีถูกดึงออกจากตลาดเข้าสู่คลัง ส่วนรายจ่ายรัฐและเงินที่หักจากโรล/เบิกงบจะกลับไปเป็นเงินหมุนเวียนภาคเอกชน พร้อมบันทึกปลายทางในบัญชี`,
        `**ฐานะสุทธิ (คลัง+สำรอง+ทรัพย์สินที่รายงาน−หนี้) ${usd(R.assets - m.debt)}**`].filter(Boolean).join("\n").slice(0, 1020) },
      { name: "หนี้สาธารณะ", value: [
        `**หนี้รวม ${usd(m.debt)}** (${f1(m.debtPct)}% GDP) · ดอกเบี้ยเฉลี่ย ${f1(wAvg)}% · จ่ายดอกเบี้ย ${usd(m.interest)}/ปี`,
        byKind.map(([k, v]) => `${economy.KIND_TH[k]} ${usd(v)}`).join(" · ") || "ไม่มีหนี้",
        (x.debt_dom != null || x.debt_for != null) ? `รายงาน: ในประเทศ ${usd(x.debt_dom || 0)} · ต่างประเทศ ${usd(x.debt_for || 0)}${x.debt_avg_rate != null ? ` · ดอกเบี้ยเฉลี่ย ${f1(x.debt_avg_rate)}%` : ""}` : null,
        (x.arrears != null || x.guarantees != null) ? `ค้างจ่าย ${usd(x.arrears || 0)} · ค้ำประกัน ${usd(x.guarantees || 0)}` : null,
        `สัดส่วนชำระหนี้ (ดอกเบี้ย/รายรับ) ${f1(R.revTotal > 0 ? m.interest / R.revTotal * 100 : 0)}%`].filter(Boolean).join("\n").slice(0, 1020) },
      { name: "ตัวชี้วัดการคลัง", value: [
        `ภาระภาษี ${f1(e.tax)}% GDP (เฉลี่ยโลก ${f1(R.world.avgTaxPct)}%) · รายจ่าย ${f1(e.spend)}% GDP (เฉลี่ยโลก ${f1(R.world.avgSpendPct)}%)`,
        `ภาษีต่อหัว ${usd(R.taxAnn / Math.max(1, R.pop))}/ปี · รายรับต่อหัว ${usd(R.revTotal / Math.max(1, R.pop))} · รายจ่ายต่อหัว ${usd(R.spendAnn / Math.max(1, R.pop))}`,
        `อันดับโลก: รายได้ภาษี ${rankOf(R.world.taxRank, c.code)} · เงินคลังสุทธิ ${rankOf(R.world.trRank, c.code)}`,
        Number.isFinite(R.runwayQ) ? `คลังสุทธิพอใช้ราว ${f1(R.runwayQ)} ไตรมาส (ถ้าขาดดุลระดับนี้ต่อเนื่อง)` : "ไม่ขาดดุลตามเครื่องคำนวณหลัก (ไม่มีแรงกดดันต่อคลัง)",
        R.resMonths != null ? `ทุนสำรองเทียบนำเข้า ${f1(R.resMonths)} เดือน` : null,
        x.labor_force ? `กำลังแรงงาน ${Math.round(x.labor_force).toLocaleString("en-US")} คน${x.avg_wage_year != null ? ` · ค่าจ้างเฉลี่ย ${usd(x.avg_wage_year)}/ปี` : ""}` : null].filter(Boolean).join("\n").slice(0, 1020) },
      { name: "การค้าและเงินทุนต่างประเทศ", value: [`ส่งออกสะสมปีนี้ ${usd(e.export_year || 0)} · นำเข้า ${usd(e.import_year || 0)} · ดุลสะสม ${usd((e.export_year || 0) - (e.import_year || 0))}`,
        (x.exports_year != null || x.imports_year != null) ? `รายงาน: ส่งออก ${usd(x.exports_year || 0)}/ปี · นำเข้า ${usd(x.imports_year || 0)}/ปี` : null,
        (x.fdi_year != null || x.remit_year != null || x.tourism_year != null) ? `FDI ${usd(x.fdi_year || 0)} · เงินโอนแรงงาน ${usd(x.remit_year || 0)} · ท่องเที่ยว ${usd(x.tourism_year || 0)}` : null].filter(Boolean).join("\n").slice(0, 1020) },
      { name: "เครดิตเรตติ้งและข้อสังเกตอัตโนมัติ", value: `เรตติ้ง **${R.rt.rating}**\n${R.warns.length ? R.warns.map(w => "⚠ " + w).join("\n") : "ไม่พบความเสี่ยงเด่นชัดของการคลัง"}`.slice(0, 1020) })
    .setFooter({ text: `ผู้เล่นรายงานแล้ว: ตัวเลข ${R.filled}/${R.total} ช่อง · หมายเหตุ ${R.notesFilled}/${R.notesTotal} ช่อง${R.filled < R.total ? " · เพิ่มได้ด้วย /treasury fill (เช่น ภาษีที่เก็บได้ต่อปี)" : ""}` });
  const nts = noteLines(x);
  if (nts.length) e2.addFields({ name: `หมายเหตุประกอบ (${nts.length} รายการ · ดูครบที่ /treasury notes)`, value: nts.slice(0, 6).map(n => `• ${n.title}: ${n.text.slice(0, 110)}`).join("\n").slice(0, 1020) });

  // Ledger categories can grow as users add fiscal categories. Never pass an unbounded
  // joined string into EmbedBuilder.addFields(): Discord limits each field.value to 1024.
  const ledgerTotals = (led.totals || []).map(r => `${KIND_TH[r.kind] || r.kind}${r.kind === "budget_spend" && FISCAL_CATEGORY_LABELS[r.category] ? ` · ${FISCAL_CATEGORY_LABELS[r.category]}` : r.kind === "other_income" && FISCAL_REVENUE_LABELS[r.category] ? ` · ${FISCAL_REVENUE_LABELS[r.category]}` : ""}: ${usd(r.s)} (${r.n} รายการ)`);
  const ledgerRecent = (led.rows || []).slice(0, 5).map(r => `#${r.id} ${KIND_TH[r.kind] || r.kind}${r.kind === "budget_spend" && FISCAL_CATEGORY_LABELS[r.category] ? ` · ${FISCAL_CATEGORY_LABELS[r.category]}` : r.kind === "other_income" && FISCAL_REVENUE_LABELS[r.category] ? ` · ${FISCAL_REVENUE_LABELS[r.category]}` : ""} ${r.signed >= 0 ? "+" : "−"}${usd(Math.abs(r.signed))}${r.counter ? ` (${r.counter})` : ""}${r.purpose ? ` · ${String(r.purpose).slice(0, 80)}` : ""}${r.source === "rp" ? " · หักจากโรล" : ""}`);
  const ledgerFields = paginateEmbedFields([
    { name: `สรุปยอดแยกตามประเภทรายการ · ย้อนหลัง 1 ปีอนิจิน`, value: ledgerTotals.length ? ledgerTotals.join("\n") : "ยังไม่มีรายการสรุปในช่วงเวลานี้" },
    { name: "รายการเคลื่อนไหวล่าสุด", value: ledgerRecent.length ? ledgerRecent.join("\n") : "ยังไม่มีรายการล่าสุด (/treasury draw · withdraw · transfer)" },
  ], { maxFieldLength: 950, maxFieldsPerPage: 5, maxTotalChars: 5200 });
  const ledgerEmbeds = ledgerFields.map((fields, index) => new EmbedBuilder()
    .setColor(COL.blue)
    .setTitle(`บัญชีเคลื่อนไหวเงินคลัง · ${head}${ledgerFields.length > 1 ? ` (${index + 1}/${ledgerFields.length})` : ""}`)
    .addFields(...fields)
    .setFooter(foot())
    .setTimestamp());
  return [e1, e2, ...ledgerEmbeds];
}

async function embedsFor(code) {
  const [c] = await q("select code,country,name,owner_id from currencies where code=? and coalesce(kind,'rp')='rp'", [code]);
  if (!c) return null;
  const e = await economy.loadEco(code); if (!e) return { c, none: true };
  const ext = await loadExt(code);
  const embeds = reportEmbeds(c, e, await economy.loadDebts(code), ext, await worldStats(), { rows: await ledger.recent(code, 5), totals: await ledger.yearTotals(code) });
  const [fy] = await q("select * from economy_fiscal_years where code=? order by fiscal_year desc limit 1", [code]).catch(() => []);
  if (fy) embeds[0].addFields({ name: `สรุปปีงบประมาณที่ปิดแล้ว · ปี ${fy.fiscal_year}`,
    value: `ภาษี ${usd(fy.tax_total)} · รายจ่าย ${usd(fy.spend_total)} · ดอกเบี้ย ${usd(fy.interest_total)}\nส่งออก ${usd(fy.export_total)} · นำเข้า ${usd(fy.import_total)} · GDP ปลายปี ${usd(fy.gdp || 0)} · ประชากร ${people(fy.population || 0)}` });
  return { c, ext, embeds };
}

// ================= สรุปทุกประเทศ =================
export async function summaryEmbeds() {
  const es = await q(`select e.code,e.gdp,e.pop,e.tax,e.spend,e.stab,e.cash,coalesce(e.treasury,0) as treasury,e.rating,e.tax_year,e.tariff_year,e.ticks,c.country,
    x.tax_total_year,x.tax_personal_year,x.tax_corp_year,x.tax_vat_year,x.tax_property_year,x.budget_total_year,
    x.edu_year,x.health_year,x.infra_year,x.budget_capex_year,x.defense_year,x.pension_year,x.subsidy_year,x.salary_year,x.aid_out_year,
    x.resource_year,x.soe_year,x.fees_year,x.aid_in_year,x.customs_year
    from economies e left join currencies c on c.code=e.code left join econ_ext x on x.code=e.code order by e.gdp desc`);
  if (!es.length) return [];
  const frozen = await rest.frozenCodesNow();
  const benchmarks = weightedFiscalBenchmarks(es.filter(e => !frozen.has(String(e.code).toUpperCase())));
  const debts = await q("select code,sum(principal) as d, sum(principal*rate) as ir from econ_debts where status='active' group by code");
  const dm_ = new Map(debts.map(r => [r.code, r]));
  const rows = es.map(e => {
    const clean = reconcileFiscalInputs(e, e).values;
    const fiscal = annualFiscalEstimate(e, clean, benchmarks);
    const d = Number(dm_.get(e.code)?.d || 0), ir = Number(dm_.get(e.code)?.ir || 0) / 100;
    const quarter = ((Number(e.ticks) || 0) % 4) || 4;
    const customs = clean.customs_year ?? Number(e.tariff_year || 0) * 4 / quarter;
    const revenue = fiscal.taxAnnual + fiscal.otherRevenueAnnual + customs;
    const balance = revenue - fiscal.spendAnnual - ir;
    return { code: e.code, paused: frozen.has(String(e.code).toUpperCase()), rating: e.rating, treasury: e.treasury, gdp: e.gdp, debt: d,
      revenue, spending: fiscal.spendAnnual, balance, tax: fiscal.taxAnnual };
  });
  // ตารางตัวอักษรกว้างคงที่ (ASCII ล้วน) อ่านบนมือถือได้ง่ายกว่าข้อความยาวคั่นด้วย ·
  const padR = (v, w) => String(v).padEnd(w), padL = (v, w) => String(v).padStart(w);
  const pct = r => sg(r.balance / Math.max(1, r.gdp) * 100) + "%";
  const mark = r => r.revenue < Number(r.gdp || 0) * 0.005 ? "?" : (Number(r.treasury || 0) <= 0 && r.balance < 0 ? "!" : (r.balance >= 0 ? "+" : "-"));
  const block = lines => "```\n" + lines.join("\n") + "\n```";
  const tableA = list => block([` ${padR("CODE/STATUS", 13)} ${padR("RT", 3)} ${padL("TREASURY", 8)} ${padL("BAL", 7)} ${padL("DEBT", 6)}`,
    ...list.map(r => `${mark(r)}${padR(r.paused ? `${r.code}(พัก)` : r.code, 13)} ${padR(r.rating, 3)} ${padL(usd(r.treasury), 8)} ${padL(pct(r), 7)} ${padL(f1(r.debt / Math.max(1, r.gdp) * 100) + "%", 6)}`)]);
  const tableB = list => block([`${padR("CODE/STATUS", 13)}  ${padL("REV/YR", 9)} ${padL("SPEND/YR", 10)}`,
    ...list.map(r => `${padR(r.paused ? `${r.code}(พัก)` : r.code, 13)}  ${padL(usd(r.revenue), 9)} ${padL(usd(r.spending), 10)}`)]);
  const activeRows = rows.filter(r => !r.paused);
  const pausedCount = rows.length - activeRows.length;
  const tot = activeRows.reduce((a, r) => ({ gdp: a.gdp + Number(r.gdp || 0), tr: a.tr + Number(r.treasury || 0), rev: a.rev + r.revenue, spend: a.spend + r.spending }), { gdp: 0, tr: 0, rev: 0, spend: 0 });
  const out = []; const per = 18;
  const pages = Math.ceil(rows.length / per);
  for (let k = 0; k < rows.length; k += per) {
    const list = rows.slice(k, k + per), pageNo = k / per + 1;
    const emb = new EmbedBuilder().setColor(COL.blue)
      .setTitle(`🏦 รายงานเงินในคลังทั่วโลก · ${today()}${pages > 1 ? ` (${pageNo}/${pages})` : ""}`)
      .addFields(
        { name: "💰 คลังสุทธิ · ดุล · หนี้ (ต่อ GDP)", value: tableA(list) },
        { name: "📊 รายรับ–รายจ่าย", value: tableB(list) });
    if (k === 0) emb.setDescription(`**${es.length}** ประเทศ · พัก **${pausedCount}** ประเทศ (แสดง (พัก) และไม่รวมในยอดรวม)\nประเทศที่เดินระบบ: GDP รวม **${usd(tot.gdp)}** · คลังสุทธิรวม **${usd(tot.tr)}**\nรายรับรวม ${usd(tot.rev)}/ปี · รายจ่ายรวม ${usd(tot.spend)}/ปี`);
    out.push(emb);
  }
  const legend = "เครื่องหมายหน้ารหัส: + เกินดุล · - ขาดดุล · ! ขาดดุลจนคลังเป็น $0 · ? รายรับที่กรอกต่ำผิดปกติ (ตรวจหน่วย) · ดุล = รายรับ − รายจ่าย − ดอกเบี้ย";
  out[out.length - 1].addFields({ name: "ℹ️ วิธีอ่าน", value: legend });
  out[out.length - 1].setFooter({ text: "รายงานละเอียดรายประเทศ: /treasury report · กรอกข้อมูลเพิ่ม: /treasury fill" }).setTimestamp();
  return out;
}

const postTo = async payload => (await feed.post("treasury", payload)) || (await feed.post("economy", payload));
export async function postSummary() {
  const embs = await summaryEmbeds(); let n = 0;
  for (let k = 0; k < embs.length; k += 2) { if (await postTo({ embeds: embs.slice(k, k + 2) })) n++; await sleep(600); }
  return n;
}
export async function postDetails() {
  const es = await q("select code from economies order by gdp desc"); let n = 0;
  for (const { code } of es) {
    try { const r = await embedsFor(code); if (r?.embeds && await postTo({ embeds: r.embeds })) { n++; const ne = notesEmbed(r.c, r.ext); if (ne) await postTo({ embeds: [ne] }); } } catch (err) { console.error("treasury.details:", code, err.message); }
    await sleep(900);
  }
  return n;
}

// ================= ส่งแบบกรอกให้คนที่ยังไม่กรอก =================
export const pageOf = key => PAGES.find(p => p.fields.some(f => f.key === key))?.id;
const menuButtons = (code, ext) => {
  const done = p => p.fields.every(f => ext?.[f.key] != null && ext[f.key] !== "");
  const btns = PAGES.map(p => new ButtonBuilder().setCustomId(`tr:pg:${p.id}`).setLabel(`${p.id}. ${p.title}`.slice(0, 80)).setStyle(done(p) ? ButtonStyle.Success : ButtonStyle.Primary));
  const rows = []; for (let k = 0; k < btns.length; k += 5) rows.push(row(...btns.slice(k, k + 5)));
  return rows;
};
const clip4k = s => String(s).slice(0, 4000);
const progressEmbed = (c, ext, note = "") => new EmbedBuilder().setColor(COL.gold).setTitle(`ข้อมูลการคลังเพิ่มเติม · ${c.code}`)
  .setDescription(clip4k(`${note ? note + "\n\n" : ""}**ตัวเลข ${filledCount(ext)}/${NUM_KEYS.length} ช่อง** · **หมายเหตุ ${notesCount(ext)}/${NOTE_KEYS.length} ช่อง** (นับแยกกัน)\nกรอกเฉพาะที่ทราบ ช่องไหนเว้นว่างได้ (เว้นว่าง = ไม่แก้ค่าเดิม · พิมพ์ - = ลบค่าเดิม) · ตัวเลขทุกยอดเป็นดอลลาร์ต่อปี เช่น 250B, 1.2T, 35000000\n**ระบบจะรับภาษีและรายได้อื่นเข้าคลัง รวมถึงทยอยจ่ายงบประมาณทุกไตรมาส** ช่องที่ไม่กรอกจะใช้ค่าเฉลี่ยต่อประชากรและสัดส่วนนโยบายเป็นฐานคำนวณ\n\n` + PAGES.map(p => { const nf = p.fields.filter(f => f.type !== "text"), tf = p.fields.filter(f => f.type === "text"); return `${p.id}. ${p.title}: ${nf.length ? `ตัวเลข ${nf.filter(f => has_(ext, f.key)).length}/${nf.length}` : ""}${nf.length && tf.length ? " · " : ""}${tf.length ? `หมายเหตุ ${tf.filter(f => has_(ext, f.key)).length}/${tf.length}` : ""}`; }).join("\n")))
  .setFooter(foot());
export async function fillPrompt(c, uid, why) {
  const ext = await loadExt(c.code);
  const comps = menuButtons(c.code, ext);
  const quick = (key, label) => new ButtonBuilder().setCustomId(`tr:qk:${pageOf(key)}`).setLabel(`${label} (หน้า ${pageOf(key)})`).setStyle(ext?.[key] != null ? ButtonStyle.Secondary : ButtonStyle.Success);
  comps.push(row(quick("tax_total_year", "🧾 กรอกภาษีที่เก็บได้ต่อปี"), quick("budget_total_year", "📅 กรอกงบประมาณประจำปี")));     // เงินในคลังอยู่ในข้อความแยก (moneyPrompt)
  return sendPrivate(uid, { embeds: [progressEmbed(c, ext, why)], components: comps }, true);        // DM → ถ้าไม่ได้ ช่องส่วนตัว
}
// ---------- ข้อความ "กรอกเงินในคลัง" แยกเดี่ยว (คนละข้อความกับแบบกรอกข้อมูลละเอียด) ----------
export async function moneyPayload(c, why) {
  const ext = await loadExt(c.code), e = await economy.loadEco(c.code);
  const emb = new EmbedBuilder().setColor(COL.gold).setTitle(`💰 กรอกเงินในคลัง · ${c.code}`)
    .setDescription([why || "กรุณาระบุยอดเงินคงเหลือจริงในคลังของประเทศท่าน",
      e ? `**ยอดเงินในคลังปัจจุบัน:** ${usd(e.treasury || 0)}` : null,
      ext?.budget_total_year != null ? `งบประมาณรายจ่ายประจำปีที่รายงานไว้: ${usd(ext.budget_total_year)} (ข้อมูลประกอบ ไม่ได้นำมาบวกซ้ำกับยอดคลัง)` : null,
      "กรอกยอดรวมเงินจริงที่มีอยู่ในคลัง ณ ตอนนี้ โดยรวมเงินงบประมาณประจำปีที่ยังอยู่ในคลังแล้ว",
      "ระบบจะบันทึกตัวเลขที่กรอกตรงตามจำนวนทันที ไม่ปรับตาม GDP หรือภาษี และแก้ไขได้ทุกเวลาโดยใช้ /treasury money หรือ /treasury fill",
      "⚠️ **โปรดตรวจสอบข้อมูลให้ครบถ้วนและแน่นอนก่อนบันทึก** เพราะยอดที่กรอกจะกลายเป็นยอดเงินในคลังจริง และการกรอกใหม่จะแทนยอดเดิมทันที",
      "ตัวอย่าง: 100,000 ล้าน = 100,000,000,000 USD · เว้นช่องที่ไม่ต้องการแก้ไขได้"].filter(Boolean).join("\n\n"))
    .setFooter(foot());
  return { embeds: [emb], components: [row(new ButtonBuilder().setCustomId("tr:cash").setLabel("💰 กรอก / แก้ไขยอดเงินในคลัง").setStyle(ButtonStyle.Success))] };
}
export const moneyPrompt = async (c, uid, why) => sendPrivate(uid, await moneyPayload(c, why), true);

const PROMPT_VER = "5";         // เปลี่ยนเลขนี้เมื่อแบบกรอกเปลี่ยนมาก → ส่งซ้ำให้ทุกคนที่ยังกรอกไม่ครบอีกหนึ่งรอบ
const detailDone = ext => filledCount(ext) >= NUM_KEYS.length * T.doneShare && has_(ext, "tax_total_year") && has_(ext, "budget_total_year");
export async function sweepPrompts({ force = false } = {}) {
  const res = { owners: 0, noProfile: 0, sentMoney: 0, noExt: 0, sentDm: 0, sentInbox: 0, failed: [], skipped: 0, complete: 0, forced: false };
  const count = s => { if (s?.ok) { if (s.via === "inbox") res.sentInbox++; else res.sentDm++; return true; } return false; };
  try {
    if ((await getMeta("treasury_prompt_ver")) !== PROMPT_VER) { force = true; res.forced = true; }   // แบบใหม่: ส่งข้อความกรอกเงินในคลังแยกให้ทุกคนที่ยังไม่กรอก
    const rs = await q("select code,owner_id,country from currencies where owner_id is not null and owner_id!='' and coalesce(kind,'rp')='rp' order by code");
    await economy.loadProfiled(true);
    res.owners = rs.length;
    const due = async key => force || Date.now() - Number(await getMeta(key) || 0) >= T.promptEveryDays * 86400e3;
    for (const c of rs) {
      try {
        let did = false;
        if (!economy.hasProfile(c.code)) {
          if (await due(`trp:${c.code}`)) {
            const ok = await economy.promptOwner(c.code, c.owner_id, "ระบบรายงานเงินในคลังอัตโนมัติต้องใช้ข้อมูลประเทศของท่าน (ประชากร GDP ภาษี ฯลฯ) กรุณาเลือกพรีเซ็ตด้านล่างเพื่อเริ่ม จากนั้นระบบจะส่งข้อความให้กรอกเงินในคลังต่อ");
            res.noProfile++; did = true;
            if (ok) await setMeta(`trp:${c.code}`, String(Date.now())); else res.failed.push(`${c.code} <@${c.owner_id}>`);
            await sleep(900);
          }
        } else {
          const ext = await loadExt(c.code);
          // ข้อความที่ 1: กรอกเงินในคลัง (แยกเดี่ยว)
          if (!has_(ext, "cash_now") && await due(`trc:${c.code}`)) {
            const s = await moneyPrompt(c, c.owner_id, "กรุณากรอก **เงินในคลังตอนนี้** ของประเทศท่าน (ข้อความนี้แยกจากแบบกรอกข้อมูลละเอียด)");
            res.sentMoney++; did = true;
            if (count(s)) await setMeta(`trc:${c.code}`, String(Date.now())); else res.failed.push(`${c.code} <@${c.owner_id}>`);
            await sleep(900);
          }
          // ข้อความที่ 2: แบบกรอกข้อมูลการคลังละเอียด (คนละข้อความ)
          if (!detailDone(ext) && await due(`trp:${c.code}`)) {
            const s = await fillPrompt(c, c.owner_id, "กรอก **ภาษีที่เก็บได้ต่อปี** · **งบประมาณประจำปี** และข้อมูลการคลังอื่นๆ (ทุกหมวดมีช่อง **หมายเหตุ** แยกจากตัวเลข) ระบบจะผูกเข้าสูตรเศรษฐกิจของประเทศท่านโดยตรง · เวลาในโลกอนิจินเดิน 1 ปี = 2 วันจริง (1 ไตรมาส = 12 ชม.)");
            res.noExt++; did = true;
            if (count(s)) await setMeta(`trp:${c.code}`, String(Date.now())); else res.failed.push(`${c.code} <@${c.owner_id}>`);
            await sleep(900);
          }
          if (!did) { if (has_(ext, "cash_now") && detailDone(ext)) res.complete++; else res.skipped++; }
        }
      } catch (err) { res.failed.push(`${c.code} (${String(err.message).slice(0, 60)})`); }
    }
    if (res.forced) await setMeta("treasury_prompt_ver", PROMPT_VER);
  } catch (err) { res.error = err.message; console.error("treasury.sweepPrompts:", err.message); }
  await setMeta("treasury_prompt_last", JSON.stringify({ at: Date.now(), ...res, failed: res.failed.slice(0, 20) })).catch(() => {});
  console.log(`[treasury] ส่งแบบกรอก: เจ้าของ ${res.owners} · ยังไม่ตั้งค่าประเทศ ${res.noProfile} · ข้อความกรอกเงินในคลัง ${res.sentMoney} · แบบละเอียด ${res.noExt} · DM ${res.sentDm} · ช่องส่วนตัว ${res.sentInbox} · ส่งไม่ได้ ${res.failed.length} · ข้าม ${res.skipped + res.complete}`);
  return res;
}
// ตัวตั้งเวลาแยกต่างหาก (ไม่ขึ้นกับการโพสต์รายงาน): หลังบอทเริ่มทำงานไม่นาน และทุกชั่วโมง · แต่ละคนถูกทวงซ้ำไม่เกิน promptEveryDays
export async function promptTick() {
  if ((await getMeta("treasury_on")) === "0") return null;
  return sweepPrompts();
}

// ================= ตัวตั้งเวลา (หลังรอบเศรษฐกิจรายวัน) =================
export async function tick({ force = false } = {}) {
  const last = { at: Date.now() };
  try {
    if ((await getMeta("treasury_on")) === "0") return { skipped: "off" };
    const day = slotNow();                                   // รายงานทุกไตรมาสอนิจิน (12 ชั่วโมงจริง) ตามหลังรอบเศรษฐกิจ
    if (!force && (await getMeta("treasury_day")) === day) return { skipped: "done" };
    await setMeta("treasury_day", day);
    const n = Number(await getMeta("treasury_count") || 0); await setMeta("treasury_count", String(n + 1));
    last.slot = day;
    try { last.prompts = await sweepPrompts(); } catch (err) { last.promptError = err.message; }        // ส่งแบบกรอกก่อน ไม่ให้การโพสต์รายงานที่ผิดพลาดขวางการส่ง
    try { last.summary = await postSummary(); } catch (err) { last.summaryError = err.message; console.error("treasury.summary:", err.message); }
    try { last.details = n % T.detailEveryTicks === 0 ? await postDetails() : 0; } catch (err) { last.detailError = err.message; console.error("treasury.details:", err.message); }
    console.log(`[treasury] ${day}: สรุป ${last.summary ?? "ผิดพลาด"} ข้อความ · รายงานละเอียด ${last.details ?? "ผิดพลาด"}`);
    return last;
  } catch (err) { last.error = err.message; console.error("treasury.tick:", err.message); return last; }
  finally { await setMeta("treasury_last", JSON.stringify(last)).catch(() => {}); }
}

// ================= คำสั่ง / ปุ่ม / ฟอร์ม =================
const amountOpt = o => o.setName("amount").setDescription("จำนวนเงินเป็น USD เช่น 500M 2.5B 1200000 5พันล้าน").setRequired(true).setMaxLength(24);
const codeOpt = o => o.setName("code").setDescription("รหัสสกุลเงิน (เว้นว่าง = ของท่าน · ระบุได้เฉพาะผู้ดูแล)").setMaxLength(8);
export const commands = [
  new SlashCommandBuilder().setName("treasury").setDescription("รายงานและบัญชีเงินในคลัง: เบิก ถอน ฝาก โอน และรายงานอัตโนมัติ")
    .addSubcommand(s => s.setName("report").setDescription("ดูรายงานคลังโดยละเอียดของประเทศ")
      .addStringOption(o => o.setName("code").setDescription("รหัสสกุลเงิน (เว้นว่าง = ของท่าน)").setMaxLength(8)))
    .addSubcommand(s => s.setName("world").setDescription("สรุปการคลังของทุกประเทศ"))
    .addSubcommand(s => s.setName("fill").setDescription("กรอกหรือแก้ข้อมูลภาษี งบประมาณ และยอดเงินในคลัง"))
    .addSubcommand(s => s.setName("money").setDescription("กรอกหรือแก้ยอดเงินในคลังตรงตามจริงได้ทุกเวลา"))
    .addSubcommand(s => s.setName("mine").setDescription("ดูข้อมูลการคลังที่ท่านกรอกไว้"))
    .addSubcommand(s => s.setName("draw").setDescription("เบิกงบใช้จ่ายจากเงินคลัง หักทันที (เงินไม่พอจะปฏิเสธ)")
      .addStringOption(amountOpt)
      .addStringOption(o => o.setName("purpose").setDescription("เบิกไปทำอะไร").setRequired(true).setMaxLength(120))
      .addStringOption(o => o.setName("category").setDescription("หมวดรายจ่าย (กระทบเศรษฐกิจต่างกัน)").addChoices(...Object.entries(ledger.CATS).map(([value, name]) => ({ name, value }))))
      .addStringOption(codeOpt))
    .addSubcommand(s => s.setName("withdraw").setDescription("ถอนเงินเข้าคลังจากทุนสำรองหรือกองทุนลงทุน (ทุนสำรองลดกระทบค่าเงิน)")
      .addStringOption(amountOpt)
      .addStringOption(o => o.setName("source").setDescription("ถอนจาก").setRequired(true).addChoices({ name: "ทุนสำรองระหว่างประเทศ", value: "reserves" }, { name: "กองทุนลงทุนโครงสร้างพื้นฐาน", value: "invest" }))
      .addStringOption(codeOpt))
    .addSubcommand(s => s.setName("deposit").setDescription("ฝากเงินจากคลังเข้าทุนสำรองหรือกองทุนลงทุน")
      .addStringOption(amountOpt)
      .addStringOption(o => o.setName("target").setDescription("ฝากเข้า").setRequired(true).addChoices({ name: "ทุนสำรองระหว่างประเทศ", value: "reserves" }, { name: "กองทุนลงทุนโครงสร้างพื้นฐาน", value: "invest" }))
      .addStringOption(codeOpt))
    .addSubcommand(s => s.setName("fx").setDescription("บันทึกเงินตราต่างประเทศเข้าทุนสำรอง หรือแทรกแซงซื้อคืนสกุลเงิน")
      .addStringOption(o => o.setName("action").setDescription("เลือกธุรกรรม").setRequired(true).addChoices(
        { name: "เพิ่มทุนสำรองจากรายรับต่างประเทศ", value: "reserve_in" },
        { name: "ใช้ USD ซื้อคืนสกุลเงินและดูดเงินออกจากระบบ", value: "intervention" }))
      .addStringOption(amountOpt)
      .addStringOption(o => o.setName("purpose").setDescription("ที่มาของเงินหรือรายละเอียดมาตรการ").setRequired(true).setMaxLength(200))
      .addStringOption(codeOpt))
    .addSubcommand(s => s.setName("transfer").setDescription("โอนเงินคลังให้ประเทศอื่นทันที")
      .addStringOption(o => o.setName("to").setDescription("รหัสสกุลเงินของประเทศผู้รับ").setRequired(true).setMaxLength(8))
      .addStringOption(amountOpt)
      .addStringOption(o => o.setName("purpose").setDescription("วัตถุประสงค์การโอน").setMaxLength(120))
      .addStringOption(codeOpt))
    .addSubcommand(s => s.setName("ledger").setDescription("ดูบัญชีเคลื่อนไหวเงินคลังล่าสุด")
      .addStringOption(o => o.setName("code").setDescription("รหัสสกุลเงิน (เว้นว่าง = ของท่าน)").setMaxLength(8))
      .addIntegerOption(o => o.setName("count").setDescription("จำนวนรายการ (ค่าเริ่มต้น 10)").setMinValue(1).setMaxValue(25)))
    .addSubcommand(s => s.setName("credit").setDescription("ผู้ดูแลเพิ่มเงินเข้าคลังประเทศ (ระบุเหตุผล)")
      .addStringOption(o => o.setName("code").setDescription("รหัสสกุลเงิน").setRequired(true).setMaxLength(8))
      .addStringOption(amountOpt)
      .addStringOption(o => o.setName("reason").setDescription("เหตุผล").setRequired(true).setMaxLength(200)))
    .addSubcommand(s => s.setName("debit").setDescription("ผู้ดูแลหักเงินจากคลังประเทศ (ระบุเหตุผล)")
      .addStringOption(o => o.setName("code").setDescription("รหัสสกุลเงิน").setRequired(true).setMaxLength(8))
      .addStringOption(amountOpt)
      .addStringOption(o => o.setName("reason").setDescription("เหตุผล").setRequired(true).setMaxLength(200)))
    .addSubcommand(s => s.setName("refund").setDescription("ผู้ดูแลคืนรายการเบิก/หักจากโรล/ปรับยอด ตามเลขรายการ")
      .addIntegerOption(o => o.setName("id").setDescription("เลขรายการในบัญชี").setRequired(true).setMinValue(1)))
    .addSubcommand(s => s.setName("rp").setDescription("เปิด/ปิดการหักเงินคลังอัตโนมัติเมื่อโรลใช้เงิน (ผู้ดูแลระบบ)")
      .addStringOption(o => o.setName("mode").setDescription("โหมด").setRequired(true).addChoices({ name: "เปิด", value: "on" }, { name: "ปิด", value: "off" })))
    .addSubcommand(s => s.setName("notes").setDescription("ดูหมายเหตุประกอบรายงานคลังทั้งหมด (ทุกหมวด รวมงบประจำปี)")
      .addStringOption(o => o.setName("code").setDescription("รหัสสกุลเงิน (เว้นว่าง = ของท่าน)").setMaxLength(8)))
    .addSubcommand(s => s.setName("status").setDescription("ตรวจสถานะระบบรายงานคลังและการส่งแบบกรอก ว่าทำไมบางคนไม่ได้รับ (ผู้ดูแลระบบ)"))
    .addSubcommand(s => s.setName("remind").setDescription("ส่งแบบกรอกข้อมูลคลังให้เจ้าของสกุลเงินที่ยังไม่กรอกอีกครั้งทันที (ผู้ดูแลระบบ)"))
    .addSubcommand(s => s.setName("post").setDescription("โพสต์รายงานคลังลงช่องอัตโนมัติทันที (ผู้ดูแลระบบ)")
      .addStringOption(o => o.setName("scope").setDescription("ขอบเขต (ค่าเริ่มต้น สรุปรายไตรมาส)").addChoices({ name: "สรุปรายไตรมาส", value: "summary" }, { name: "รายงานละเอียดทุกประเทศ", value: "details" }))),
];

// ผู้กระทำ: เจ้าของสกุลเงินใช้ได้เฉพาะของตน · ผู้ดูแลระบุ code ของประเทศใดก็ได้
async function actor(i, say, { sign = true } = {}) {
  const uid = i.user.id, admin = hasAdmin(i), want = (i.options.getString("code") || "").trim().toUpperCase();
  const own = await ownCurrency(uid);
  let c = own;
  if (want) {
    if (own && own.code === want) c = own;
    else if (admin) c = (await q("select code,country,name,owner_id from currencies where upper(code)=? and coalesce(kind,'rp')='rp'", [want]))[0];
    else { await say("ท่านใช้ได้เฉพาะเงินคลังของสกุลเงินที่ท่านเป็นเจ้าของ (การระบุประเทศอื่นสงวนไว้ให้ผู้ดูแลระบบ)"); return null; }
  }
  if (!c) { await say(want ? `ไม่พบสกุลเงิน RP รหัส ${want}` : "ท่านยังไม่ได้เป็นเจ้าของสกุลเงินโลกโรลเพลย์"); return null; }
  if (await rest.isCurrencyFrozen(c.code)) { await say(`ประเทศ ${c.code} อยู่ในสถานะ (พัก) จึงไม่สามารถแก้ไขคลังหรือทำธุรกรรมได้`); return null; }
  if (sign && !admin && !(await isSigned(uid))) { await say(gateText); return null; }
  return c;
}
const needAmount = async (i, say, name = "amount") => {
  const v = parseAmount(i.options.getString(name));
  if (!Number.isFinite(v) || v <= 0) { await say("จำนวนเงินไม่ถูกต้อง ตัวอย่างที่ใช้ได้: 500M · 2.5B · 1200000 · 5พันล้าน"); return null; }
  return v;
};
const opEmbed = (title, desc, color = COL.blue) => ({ embeds: [new EmbedBuilder().setColor(color).setTitle(title).setDescription(desc.slice(0, 3900)).setFooter(foot()).setTimestamp()] });

export async function handle(i, say) {
  if (i.commandName !== "treasury") return false;
  const sub = i.options.getSubcommand();
  if (!["report", "world", "mine", "notes", "status", "ledger"].includes(sub)) {
    const own = await ownCurrency(i.user.id);
    if (own && await rest.isCurrencyFrozen(own.code)) return say(`ประเทศ ${own.code} อยู่ในสถานะ (พัก) การแก้ไขคลังและธุรกรรมหยุดจนกว่าจะกลับมา`);
  }
  if (sub === "report") {
    const code = (i.options.getString("code") || "").trim().toUpperCase();
    const c = code ? (await q("select code from currencies where upper(code)=? and coalesce(kind,'rp')='rp'", [code]))[0] : await ownCurrency(i.user.id);
    if (!c) return say(code ? `ไม่พบสกุลเงิน RP รหัส ${code}` : "ท่านยังไม่ได้เป็นเจ้าของสกุลเงินโลกโรลเพลย์");
    const r = await embedsFor(c.code);
    if (r?.none) return say(`${c.code} ยังไม่ได้ตั้งค่าข้อมูลเศรษฐกิจ ใช้ /economy setup ก่อน`);
    return say({ embeds: r.embeds });
  }
  if (sub === "world") { const embs = await summaryEmbeds(); return embs.length ? say({ embeds: embs.slice(0, 3) }) : say("ยังไม่มีประเทศที่ตั้งค่าข้อมูลเศรษฐกิจ"); }
  if (sub === "money") {
    const c = await ownCurrency(i.user.id);
    if (!c) return say("ท่านยังไม่ได้เป็นเจ้าของสกุลเงินโลกโรลเพลย์");
    if (!(await economy.loadEco(c.code))) return say(`${c.code} ยังไม่ได้ตั้งค่าข้อมูลเศรษฐกิจ ใช้ /economy setup ก่อน`);
    return say(await moneyPayload(c));
  }
  if (sub === "fill" || sub === "mine") {
    const c = await ownCurrency(i.user.id);
    if (!c) return say("ท่านยังไม่ได้เป็นเจ้าของสกุลเงินโลกโรลเพลย์");
    const ext = await loadExt(c.code);
    if (sub === "mine") {
      if (!filledCount(ext)) return say("ท่านยังไม่ได้กรอกข้อมูลการคลังเพิ่มเติม ใช้ /treasury fill");
      const emb = new EmbedBuilder().setColor(COL.blue).setTitle(`ข้อมูลการคลังที่ท่านกรอก · ${c.code}`).setFooter(foot());
      for (const p of PAGES) { const ls = p.fields.filter(f => ext[f.key] != null && ext[f.key] !== "").map(f => `${f.label}: ${f.type === "usd" ? usd(ext[f.key]) : f.type === "pct" ? f1(ext[f.key]) + "%" : f.type === "text" ? String(ext[f.key]).slice(0, 120) : Number(ext[f.key]).toLocaleString("en-US")}`); if (ls.length) emb.addFields({ name: `${p.id}. ${p.title}`, value: ls.join("\n").slice(0, 1020) }); }
      return say({ embeds: [emb] });
    }
    if (!(await isSigned(i.user.id))) return say(gateText);
    return say({ embeds: [progressEmbed(c, ext)], components: menuButtons(c.code, ext) });
  }
  if (sub === "notes") {
    const code = (i.options.getString("code") || "").trim().toUpperCase();
    const c = code ? (await q("select code,country from currencies where upper(code)=? and coalesce(kind,'rp')='rp'", [code]))[0] : await ownCurrency(i.user.id);
    if (!c) return say(code ? `ไม่พบสกุลเงิน RP รหัส ${code}` : "ท่านยังไม่ได้เป็นเจ้าของสกุลเงินโลกโรลเพลย์");
    const emb = notesEmbed(c, await loadExt(c.code));
    return emb ? say({ embeds: [emb] }) : say(`${c.code} ยังไม่มีหมายเหตุ (กรอกได้ที่ /treasury fill ทุกหมวดมีช่องหมายเหตุ)`);
  }
  // ---- บัญชีเงินคลัง: ใช้ได้ทุกเจ้าของสกุลเงิน (ผู้ดูแลระบุ code ได้) ----
  if (sub === "draw") {
    const c = await actor(i, say); if (!c) return; const amt = await needAmount(i, say); if (amt == null) return;
    const cat = i.options.getString("category") || "other";
    const r = await ledger.draw(c.code, amt, i.options.getString("purpose"), cat, i.user.id);
    if (!r.ok) return say(r.why);
    return say(opEmbed(`เบิกงบแล้ว · ${c.code}`, `**−${usd(amt)}** · หมวด${ledger.CATS[cat]}\nวัตถุประสงค์: ${i.options.getString("purpose")}\nเงินคลังสุทธิ ${usd(r.before)} → **${usd(r.balance)}** · รายการ #${r.id}\nรายจ่ายนี้ไหลเข้าเศรษฐกิจทันที (กระตุ้นอุปสงค์${["infra", "edu", "health"].includes(cat) ? " และเพิ่มกองทุนลงทุนช่วยการเติบโต" : ""})`, COL.gold));
  }
  if (sub === "withdraw" || sub === "deposit") {
    const c = await actor(i, say); if (!c) return; const amt = await needAmount(i, say); if (amt == null) return;
    const src = i.options.getString(sub === "withdraw" ? "source" : "target");
    const r = sub === "withdraw" ? await ledger.withdrawFrom(c.code, src, amt, i.user.id) : await ledger.depositTo(c.code, src, amt, i.user.id);
    if (!r.ok) return say(r.why);
    const nm = src === "invest" ? "กองทุนลงทุน" : "ทุนสำรองระหว่างประเทศ";
    return say(opEmbed(`${sub === "withdraw" ? "ถอนเข้าคลัง" : "ฝากออกจากคลัง"} · ${c.code}`, `${sub === "withdraw" ? "จาก" : "เข้า"}${nm} **${usd(amt)}**\nเงินคลังสุทธิ ${usd(r.before)} → **${usd(r.balance)}** · รายการ #${r.id}${src === "reserves" ? "\nทุนสำรองเปลี่ยนมีผลต่อค่าเงินและเครดิตเรตติ้งในรอบเศรษฐกิจถัดไป" : ""}`));
  }
  if (sub === "fx") {
    const c = await actor(i, say); if (!c) return;
    const amt = await needAmount(i, say); if (amt == null) return;
    const action = i.options.getString("action"), purpose = i.options.getString("purpose");
    const r = await ledger.fxOperation(c.code, action, amt, purpose, i.user.id);
    if (!r.ok) return say(r.why);
    if (action === "reserve_in") return say(opEmbed(`เพิ่มทุนสำรองระหว่างประเทศ · ${c.code}`,
      `**+${usd(amt)} USD** เข้าทุนสำรองจาก ${purpose}\nทุนสำรองใหม่ **${usd(r.reserves)}** · เงินคลังแผ่นดินไม่เปลี่ยน (${usd(r.treasury)})\nปริมาณเงินสกุลในประเทศไม่ถูกพิมพ์เพิ่มจากรายการนี้ · บันทึก ${r.id}`, COL.up));
    return say(opEmbed(`ธนาคารกลางซื้อคืนสกุลเงิน · ${c.code}`,
      `ใช้ทุนสำรอง **−${usd(amt)} USD** ซื้อคืนสกุลเงินและดูดซับปริมาณเงินในระบบ **−${usd(amt)} (มูลค่าเทียบ USD)**\nทุนสำรองคงเหลือ **${usd(r.reserves)}** · ปริมาณเงินใหม่ **${usd(r.money)}** · เงินคลังแผ่นดินไม่เปลี่ยน\nคาดผลต่อค่าเงิน **+${r.impactPct.toFixed(3)}%** และทยอยปรับผ่านระบบเฟส${r.phaseError ? `\n⚠ บันทึกธุรกรรมแล้ว แต่จัดคิวปรับค่าเงินไม่สำเร็จ: ${String(r.phaseError).slice(0,120)} กรุณาแจ้งผู้ดูแล` : ""}\nบันทึก ${r.id}`, COL.gold));
  }
  if (sub === "transfer") {
    const c = await actor(i, say); if (!c) return; const amt = await needAmount(i, say); if (amt == null) return;
    const to = i.options.getString("to").trim().toUpperCase();
    const r = await ledger.transfer(c.code, to, amt, i.options.getString("purpose") || "", i.user.id);
    if (!r.ok) return say(r.why);
    return say(opEmbed(`โอนเงินแล้ว · ${c.code} → ${to}`, `**${usd(amt)}**${i.options.getString("purpose") ? `\nวัตถุประสงค์: ${i.options.getString("purpose")}` : ""}\nเงินคลัง ${c.code} ${usd(r.from.before)} → **${usd(r.from.balance)}** · ${to} ${usd(r.to.before)} → **${usd(r.to.balance)}**\nรายการ #${r.from.id}/#${r.to.id} · แจ้งเจ้าของ ${to} แล้ว`, COL.up));
  }
  if (sub === "ledger") {
    const c = await actor(i, say, { sign: false }); if (!c) return;
    const rows = await ledger.recent(c.code, i.options.getInteger("count") || 10);
    if (!rows.length) return say(`ยังไม่มีรายการเคลื่อนไหวของ ${c.code}`);
    return say(opEmbed(`บัญชีเงินคลัง · ${c.code}`, rows.map(r => `**#${r.id}** ${KIND_TH[r.kind] || r.kind}${r.kind === "budget_spend" && FISCAL_CATEGORY_LABELS[r.category] ? ` · ${FISCAL_CATEGORY_LABELS[r.category]}` : r.kind === "other_income" && FISCAL_REVENUE_LABELS[r.category] ? ` · ${FISCAL_REVENUE_LABELS[r.category]}` : ""} ${r.signed >= 0 ? "+" : "−"}${usd(Math.abs(r.signed))} → คงเหลือ ${usd(r.balance_after || 0)}${r.counter ? ` · ${r.counter}` : ""}${r.purpose ? `\n   ${String(r.purpose).slice(0, 70)}` : ""}${r.source === "rp" ? " · หักจากโรล" : ""}${Number(r.circulation) > 0 ? ` · คืนสู่ตลาด +${usd(r.circulation)}` : Number(r.circulation) < 0 ? ` · ดูดออกจากตลาด ${usd(r.circulation)}` : ""}${r.refunded ? " · คืนแล้ว" : ""} · ${r.created_at} UTC`).join("\n")));
  }
  if (!hasAdmin(i)) return say("คำสั่งนี้สงวนสิทธิ์สำหรับผู้ดูแลระบบ");
  if (sub === "credit" || sub === "debit") {
    const code = i.options.getString("code").trim().toUpperCase(), amt = await needAmount(i, say); if (amt == null) return;
    const r = await ledger.adminAdjust(code, sub === "credit" ? amt : -amt, i.options.getString("reason"), i.user.id);
    return say(r.ok ? opEmbed(`ผู้ดูแล${sub === "credit" ? "เพิ่ม" : "หัก"}เงินคลัง ${code}`, `${sub === "credit" ? "+" : "−"}${usd(amt)}\nเหตุผล: ${i.options.getString("reason")}\nเงินคลังสุทธิ ${usd(r.before)} → **${usd(r.balance)}** · รายการ #${r.id}${r.shortfall > 0 ? `\n⚠ คลังไม่พอ ขาด ${usd(r.shortfall)} ออกพันธบัตรในประเทศชดเชย` : ""}`) : r.why);
  }
  if (sub === "refund") {
    const r = await ledger.refund(i.options.getInteger("id"), i.user.id);
    return say(r.ok ? opEmbed(`คืนรายการ #${i.options.getInteger("id")} แล้ว`, `เงินคลังสุทธิ ${usd(r.before)} → **${usd(r.balance)}** (รายการคืน #${r.id})\nหมายเหตุ: ผลกระตุ้นเศรษฐกิจของรายการเดิมไม่ถูกย้อน`) : r.why);
  }
  if (sub === "rp") {
    await setMeta("treasury_rp", i.options.getString("mode") === "on" ? "1" : "0");
    return say(`การหักเงินคลังอัตโนมัติจากโรลที่ใช้เงิน: **${i.options.getString("mode") === "on" ? "เปิด" : "ปิด"}**`);
  }
  if (sub === "status") {
    const jn = async k => { try { return JSON.parse(await getMeta(k) || "null"); } catch { return null; } };
    const lastTick = await jn("treasury_last"), lastSweep = await jn("treasury_prompt_last");
    const rs = await q("select code,owner_id from currencies where owner_id is not null and owner_id!='' and coalesce(kind,'rp')='rp'");
    await economy.loadProfiled(true);
    const noProf = rs.filter(c => !economy.hasProfile(c.code)).length;
    const ex = await q("select code,cash_now,tax_total_year,budget_total_year from econ_ext");
    const exm = new Map(ex.map(r => [r.code, r]));
    const noCash = rs.filter(c => economy.hasProfile(c.code) && exm.get(c.code)?.cash_now == null).length;
    const noTax = rs.filter(c => economy.hasProfile(c.code) && exm.get(c.code)?.tax_total_year == null).length;
    const noBud = rs.filter(c => economy.hasProfile(c.code) && exm.get(c.code)?.budget_total_year == null).length;
    const chT = await getMeta("ch:treasury"), chE = await getMeta("ch:economy");
    const ago = ms => ms ? `${fmtReal(Date.now() - ms)} ที่แล้ว` : "ยังไม่เคยรัน";
    const me = i.guild?.members?.me;
    const e = new EmbedBuilder().setColor(COL.blue).setTitle("สถานะระบบรายงานคลังและการส่งแบบกรอก")
      .setDescription([`ระบบ: ${(await getMeta("treasury_on")) === "0" ? "**ปิดอยู่**" : "เปิด"} · หักเงินจากโรล: ${(await getMeta("treasury_rp")) === "0" ? "ปิด" : "เปิด"} · รอบล่าสุด (slot): ${await getMeta("treasury_day") || "-"}`,
        `ช่องโพสต์รายงาน: treasury ${chT ? `<#${chT}>` : "ยังไม่ได้ตั้ง"} · ถ้าไม่ตั้งจะใช้ economy ${chE ? `<#${chE}>` : "ยังไม่ได้ตั้ง"}${!chT && !chE ? "\n⚠ ยังไม่ได้ตั้งช่องใดเลย รายงานจะไม่ถูกโพสต์ (ตั้งด้วย /autochannel)" : ""}`].join("\n"))
      .addFields(
        { name: "เจ้าของสกุลเงินที่ต้องส่งแบบกรอก", value: `เจ้าของทั้งหมด ${rs.length} · ยังไม่ตั้งค่าประเทศ ${noProf} · ยังไม่กรอกเงินในคลัง ${noCash} · ยังไม่กรอกภาษีที่เก็บได้ต่อปี ${noTax} · ยังไม่กรอกงบประจำปี ${noBud}` },
        { name: "การส่งแบบกรอกครั้งล่าสุด", value: lastSweep ? `${ago(lastSweep.at)}${lastSweep.forced ? " (ส่งซ้ำรอบแบบกรอกใหม่)" : ""}\nข้อความกรอกเงินในคลัง ${lastSweep.sentMoney ?? 0} · แบบละเอียด ${lastSweep.noExt ?? 0} · ส่ง DM ${lastSweep.sentDm} · ช่องส่วนตัว ${lastSweep.sentInbox} · ส่งไม่ได้ ${lastSweep.failed?.length || 0} · ข้าม (ยังไม่ถึงเวลาทวงซ้ำ ทุก ${T.promptEveryDays} วัน) ${lastSweep.skipped} · กรอกครบแล้ว ${lastSweep.complete}${lastSweep.failed?.length ? `\nส่งไม่ได้: ${lastSweep.failed.join(" · ")}`.slice(0, 600) : ""}${lastSweep.error ? `\n⚠ ผิดพลาด: ${lastSweep.error}` : ""}` : "ยังไม่เคยส่ง (ระบบจะเริ่มส่งหลังบอทเริ่มทำงานราว 1 นาที และทุกชั่วโมง) · สั่งส่งทันทีด้วย /treasury remind" },
        { name: "รอบรายงานล่าสุด", value: lastTick ? `${ago(lastTick.at)} · สรุป ${lastTick.summary ?? "-"} ข้อความ · รายงานละเอียด ${lastTick.details ?? "-"}${lastTick.summaryError || lastTick.detailError || lastTick.error || lastTick.promptError ? `\n⚠ ผิดพลาด: ${[lastTick.summaryError, lastTick.detailError, lastTick.error, lastTick.promptError].filter(Boolean).join(" | ")}`.slice(0, 500) : ""}` : "ยังไม่เคยรัน" },
        { name: "สิทธิ์ของบอท (สำหรับช่องส่วนตัวแทน DM)", value: `จัดการช่อง: ${me?.permissions?.has?.(PermissionFlagsBits.ManageChannels) ? "มี ✅" : "ไม่มี ❌"} · จัดการสิทธิ์/ยศ: ${me?.permissions?.has?.(PermissionFlagsBits.ManageRoles) ? "มี ✅" : "ไม่มี ❌"}` })
      .setFooter(foot());
    return say({ embeds: [e] });
  }
  if (sub === "remind") {
    await say("กำลังส่งแบบกรอกให้เจ้าของสกุลเงินที่ยังไม่กรอกอีกครั้ง");
    const r = await sweepPrompts({ force: true });
    return i.followUp({ content: `ส่งแล้ว: เจ้าของทั้งหมด ${r.owners} · ยังไม่ตั้งค่าประเทศ ${r.noProfile} · ข้อความกรอกเงินในคลัง ${r.sentMoney} · แบบกรอกละเอียด ${r.noExt} · ทาง DM ${r.sentDm} · ทางช่องส่วนตัว ${r.sentInbox} · กรอกครบแล้ว (ไม่ส่ง) ${r.complete}${r.failed.length ? `\nส่งไม่ได้ (ไม่ได้เป็นสมาชิกเซิร์ฟเวอร์หรือบอทสร้างช่องไม่ได้ · ให้ใช้ /treasury fill เอง): ${r.failed.join(" · ")}`.slice(0, 1500) : ""}`, ...eph });
  }
  if (sub === "post") {
    await say("กำลังโพสต์รายงานลงช่องอัตโนมัติ (ตั้งช่องด้วย /autochannel หัวข้อ treasury · ถ้าไม่ตั้งจะส่งไปช่อง economy)");
    const scope = i.options.getString("scope") || "summary";
    const n = scope === "details" ? await postDetails() : await postSummary();
    return i.followUp({ content: n ? `โพสต์แล้ว ${n} ข้อความ` : "โพสต์ไม่สำเร็จ: ยังไม่ได้ตั้งช่อง treasury หรือ economy ด้วย /autochannel", ...eph });
  }
  return say("ไม่รู้จักคำสั่งนี้");
}

async function pageModal(code, page, ext, standalone = false, currentBalance = null) {
  const p = PAGES.find(x => x.id === page); if (!p) return null;
  const modal = new ModalBuilder().setCustomId(`trm:${standalone ? "c" : ""}${p.id}`).setTitle((standalone ? "กรอกเงินในคลัง" : `คลัง ${p.id}/${PAGES.length}: ${p.title}`).slice(0, 45));
  for (const f of p.fields) {
    const ti = new TextInputBuilder().setCustomId(f.key).setLabel(f.label.slice(0, 45)).setStyle(f.type === "text" ? TextInputStyle.Paragraph : TextInputStyle.Short)
      .setRequired(false).setMaxLength(f.type === "text" ? 500 : 24).setPlaceholder(f.ph.slice(0, 100));
    if (f.key === "cash_now" && !standalone) {
      ti.setPlaceholder("กรอกเฉพาะเมื่อต้องการเปลี่ยนยอดเงินจริง (ไม่กรอก = คงยอดเดิม)");
    } else if (f.key === "cash_now" && standalone && currentBalance != null) {
      ti.setValue(String(Number(currentBalance)).slice(0, 24));
    } else if (ext?.[f.key] != null && ext[f.key] !== "") {
      ti.setValue(String(ext[f.key]).slice(0, f.type === "text" ? 500 : 24));
    }
    modal.addComponents(row(ti));
  }
  return modal;
}

export const onRpMessage = ledger.onRpMessage;

async function rpDecide(i, id) {
  const row = await ledger.getPending(id);
  if (!row) return i.reply({ content: "ไม่พบรายการนี้", ...eph });
  const r = await ledger.confirmPending(row, i.user.id);
  return i.reply({ content: r.why || "ระบบหักเงินอัตโนมัติแล้ว ไม่ต้องกดยืนยันซ้ำ", ...eph });
}
export async function sweepPending() {
  const pending = await ledger.sweepPending();
  const investments = await ledger.sweepInvestmentReturns().catch(err => { console.error("treasury.investment:", err.message); return { failed: 1, due: 0, paid: 0 }; });
  const unionImpacts = await ledger.sweepUnionRpImpacts().catch(err => { console.error("treasury.union-impact:", err.message); return { failed: 1, due: 0, applied: 0 }; });
  return { pending, investments, unionImpacts };
}

export async function onButton(i, act, arg) {
  if (act === "rpok" || act === "rpno") return rpDecide(i, Number(arg)); // ปุ่มจากคำขออนุมัติรุ่นเก่า: ปิดการใช้งาน ป้องกันการหักซ้ำ
  const c = await ownCurrency(i.user.id);
  if (!c) return i.reply({ content: "ท่านยังไม่ได้เป็นเจ้าของสกุลเงินโลกโรลเพลย์", ...eph });
  if (await rest.isCurrencyFrozen(c.code)) return i.reply({ content: `ประเทศ ${c.code} อยู่ในสถานะ (พัก) จึงแก้ไขคลังระหว่างพักไม่ได้`, ...eph });
  if (!(await isSigned(i.user.id))) return i.reply({ content: gateText, ...eph });
  if (act === "cash") {                                              // เปิดฟอร์มยอดเงินจริง และอนุญาตให้แก้ซ้ำได้ตลอดเวลา
    const [ext, current] = await Promise.all([loadExt(c.code), economy.loadEco(c.code)]);
    const modal = await pageModal(c.code, pageOf("cash_now"), ext, true, current?.treasury ?? 0);
    return i.showModal(modal);
  }
  if (act === "pg" || act === "qk") {                               // pg = ปุ่มเมนูหน้า · qk = ปุ่มลัด (รหัสแยกกันเพราะ Discord ห้ามซ้ำในข้อความเดียว)
    const modal = await pageModal(c.code, Number(arg), await loadExt(c.code));
    if (!modal) return i.reply({ content: "ไม่พบหน้าฟอร์มนี้", ...eph });
    return i.showModal(modal);
  }
  if (act === "menu") { const ext = await loadExt(c.code); return i.reply({ embeds: [progressEmbed(c, ext)], components: menuButtons(c.code, ext), ...eph }); }
  return false;
}

async function reviewFiscalUpdate(code, merged) {
  const e = await economy.loadEco(code);
  if (!e) return { values: merged, changes: [], aiUsed: false, aiNote: "" };
  const original = { ...merged };
  const keys = FISCAL_FLOW_KEYS.filter(k => merged[k] != null && Number.isFinite(Number(merged[k])) && Number(merged[k]) >= 0);
  let aiUsed = false, aiReasons = {};
  if (keys.length) {
    const notes = ["note_p1", "note_p2", "note_p3", "note_p4", "note_p5", "note_p6", "note_p7", "note_p8", "note_p9", "note_p10", "note_p11", "note_assumptions", "note_changes"]
      .map(k => merged[k] ? `${k}: ${String(merged[k]).slice(0, 350)}` : "").filter(Boolean).join("\n");
    const snapshot = Object.fromEntries(keys.map(k => [k, Number(merged[k])]));
    const prompt = `คุณเป็นผู้ตรวจสอบข้อมูลการคลังของรัฐในระบบเศรษฐกิจจำลอง ใช้หลัก GDP ด้านการผลิต/รายจ่าย รายได้รัฐ ประชากร และโครงสร้างเศรษฐกิจ ตรวจเพียงความสมเหตุสมผลของตัวเลขรายปี\n` +
      `ประเทศ ${code}: GDP=${e.gdp} USD, population=${e.pop}, GDP per capita=${e.pop > 0 ? e.gdp / e.pop : 0} USD; sectors agriculture=${e.agri}%, industry=${e.ind}%, services=${e.serv}%.\n` +
      `รายงานปัจจุบัน: ${JSON.stringify(snapshot)}\nหมายเหตุ/โครงการ/แหล่งข้อมูล: ${notes || "ไม่มี"}\n` +
      `กฎ: ยอดรายรับและรายจ่ายไม่จำเป็นต้องเท่ากัน สามารถเกินดุลหรือขาดดุลได้ ห้ามบังคับให้สมดุล; ห้ามลดตัวเลขเพียงเพราะรายรับมากกว่ารายจ่าย; ให้พิจารณา GDP ต่อหัว ขนาดประชากร โครงสร้างภาคเศรษฐกิจ และโครงการ/แหล่งรายได้ที่ระบุ; ตัวเลขส่งออก/นำเข้าอาจสูงกว่า GDP ได้ในประเทศศูนย์กลางการค้า; แยกกระแสรายปีออกจากยอดสะสม/สินทรัพย์\n` +
      `ให้เสนอเฉพาะการลดตัวเลขรายรับ/รายจ่าย/การค้า/แรงงานที่เห็นว่าเกินจริงอย่างมีนัยสำคัญ ห้ามเพิ่มตัวเลข ห้ามแก้เงินสดในคลัง ทุนสำรอง หนี้ สินทรัพย์ กองทุน หรือทองคำ หากขาดข้อมูลให้คืนค่าเดิม ห้ามสร้างโครงการหรือแหล่งรายได้ที่ไม่ได้ระบุ\n` +
      `ตอบ JSON เท่านั้น: {"adjustments":{"field_name":number},"reasons":{"field_name":"เหตุผลสั้นๆ"},"confidence":0-1}`;
    try {
      const ai = await askGemini(prompt, true, { waitMs: 0, backupOnly: true, requireBackup: true });
      const confidence = Number(ai?.confidence);
      const proposed = Number.isFinite(confidence) && confidence >= 0.65 && ai?.adjustments && typeof ai.adjustments === "object" ? ai.adjustments : {};
      for (const key of keys) {
        const before = Number(original[key]), next = Number(proposed[key]);
        if (Number.isFinite(next) && next >= before * 0.1 && next < before) {
          merged[key] = next;
          if (ai.reasons?.[key]) aiReasons[key] = String(ai.reasons[key]).slice(0, 180);
          aiUsed = true;
        }
      }
    } catch (err) {
      console.warn(`[treasury] AI สำรองตรวจข้อมูล ${code} ไม่สำเร็จ; ใช้กรอบตรวจอัตโนมัติแทน: ${err.message}`);
    }
  }
  const result = reconcileFiscalInputs(e, merged);
  const changes = [];
  for (const key of FISCAL_FLOW_KEYS) {
    if (original[key] == null || result.values[key] == null) continue;
    const before = Number(original[key]), after = Number(result.values[key]);
    if (Number.isFinite(before) && Number.isFinite(after) && Math.abs(before - after) > Math.max(0.01, Math.abs(before) * 1e-9)) {
      changes.push({ key, before, after, reason: aiReasons[key] || result.changes.find(c => c.key === key)?.reason || "AI/กรอบตรวจ GDP และประชากร" });
    }
  }
  return { values: result.values, changes, aiUsed, aiNote: aiUsed ? "AI ร่วมตรวจทาน" : "กรอบตรวจสอบ GDP/ประชากร" };
}

export async function onModal(i) {                                   // trm:<page> · trm:c<page> = ฟอร์มกรอกเงินในคลังแยกเดี่ยว
  const raw = i.customId.split(":")[1], standalone = raw.startsWith("c"), page = Number(raw.replace(/^c/, "")), p = PAGES.find(x => x.id === page);
  // ตอบรับก่อนเสมอ เพราะการบันทึก/ตรวจด้วย AI ใช้เวลาเกิน 3 วินาทีได้
  if (!i.deferred && !i.replied) await i.deferReply(eph);
  const c = await ownCurrency(i.user.id);
  if (!p || !c) return i.editReply({ content: "ไม่พบฟอร์มหรือสกุลเงินของท่าน" });
  const patch = {}, errs = [];
  for (const f of p.fields) {
    const r = parseField(f, i.fields.getTextInputValue(f.key));
    if (r.error) errs.push(`${f.label}: ${r.error}`);
    else if (r.clear) patch[f.key] = null;
    else if (!r.skip) patch[f.key] = r.value;
  }
  // แบบฟอร์มเงินในคลังแบบเดี่ยวมีไว้ตั้งยอดโดยตรงเท่านั้น: ห้ามตอบว่าสำเร็จเมื่อเว้นว่างหรือกรอกผิด
  if (standalone && (patch.cash_now == null || errs.length)) {
    const reason = errs.length ? `ยังไม่ได้บันทึกยอดเงินในคลัง:\n${errs.join("\n")}` : "กรุณาระบุยอดเงินในคลังเป็นตัวเลข เช่น 100,000 ล้าน หรือ 100B หากไม่ต้องการแก้ไขให้ปิดแบบฟอร์มได้เลย";
    return i.editReply({ content: reason });
  }
  let directBalance = null;
  if (Object.prototype.hasOwnProperty.call(patch, "cash_now") && patch.cash_now != null) {
    directBalance = await ledger.setBalance(c.code, patch.cash_now, i.user.id, "เจ้าของประเทศกรอก/แก้ไขยอดเงินในคลังผ่านแบบฟอร์มการคลัง");
    if (!directBalance.ok) return i.editReply({ content: `บันทึกยอดเงินในคลังไม่สำเร็จ: ${directBalance.why}` });
  }
  let fiscalReview = { changes: [], aiUsed: false, aiNote: "" };
  const hasFiscalFlow = Object.keys(patch).some(key => FISCAL_FLOW_KEYS.includes(key));
  if (hasFiscalFlow) {
    const prior = await loadExt(c.code) || {};
    const merged = { ...prior, ...patch };
    const sourceSnapshot = { ...merged };
    const reviewed = await reviewFiscalUpdate(c.code, merged);
    fiscalReview = reviewed;
    for (const change of reviewed.changes) patch[change.key] = change.after;
    if (reviewed.changes.length) {
      await q("insert into fiscal_review_log (code,source_json,adjusted_json,reasons,reviewer) values (?,?,?,?,?)", [
        c.code,
        JSON.stringify(Object.fromEntries(FISCAL_FLOW_KEYS.filter(k => sourceSnapshot[k] != null).map(k => [k, Number(sourceSnapshot[k])]))),
        JSON.stringify(Object.fromEntries(FISCAL_FLOW_KEYS.filter(k => reviewed.values[k] != null).map(k => [k, Number(reviewed.values[k])]))),
        reviewed.changes.map(x => `${x.key}: ${x.reason}`).join(" | ").slice(0, 1800),
        reviewed.aiUsed ? "ai_review+guardrail" : "guardrail",
      ]);
    }
  }
  await saveExt(c.code, i.user.id, patch);
  const bindingKeys = Object.keys(patch).filter(key => key !== "cash_now");
  const bind = bindingKeys.length ? await applyBinding(c.code).catch(err => { console.error("treasury.bind:", err.message); return null; }) : null;
  const ext = await loadExt(c.code);
  const next = PAGES.find(x => x.id === page + 1);
  const balanceNote = directBalance ? `\n\n**บันทึกยอดเงินในคลังตรงตามที่กรอก:** ${usd(directBalance.balance)}${directBalance.changed ? ` (เดิม ${usd(directBalance.before)} · ${directBalance.delta >= 0 ? "+" : "−"}${usd(Math.abs(directBalance.delta))})` : " (ยอดไม่เปลี่ยนแปลง)"}\nไม่มีการปรับยอดตาม GDP/ภาษี และสามารถแก้ไขได้ทุกเวลา` : "";
  const fiscalValue = (key, value) => ["labor_force", "civil_servants"].includes(key) ? `${Math.round(Number(value)).toLocaleString("en-US")} คน` : `${usd(value)} USD`;
  const fiscalNote = fiscalReview.changes?.length ? `\n\n**AI/ระบบตรวจพบตัวเลขเกินสัดส่วนและปรับให้สมเหตุสมผล:** (${fiscalReview.aiNote})\n${fiscalReview.changes.map(x => `• ${FIELD_BY[x.key]?.label || x.key}: ${fiscalValue(x.key, x.before)} → **${fiscalValue(x.key, x.after)}** — ${x.reason}`).join("\n")}` : "";
  const bindNote = (bind ? `${bind.notes.length ? `\n\n**ระบบปรับข้อมูลตามสูตรเศรษฐกิจ:**\n${bind.notes.join("\n")}` : ""}${bind.skipped.length ? `\n⏳ ${bind.skipped.join(" · ")}` : ""}` : "") + fiscalNote;
  const note = `บันทึกหน้า ${p.id} แล้ว (${Object.keys(patch).length} ช่อง)${errs.length ? `\n⚠ ช่องที่ไม่ผ่านและไม่ได้บันทึก:\n${errs.join("\n")}` : ""}${balanceNote}${bindNote}${next ? `\nต่อไป: หน้า ${next.id} ${next.title}` : "\nครบทุกหน้าแล้ว ดูรายงานได้ที่ /treasury report"}`;
  console.log(`[treasury] ${i.user.tag || i.user.id} กรอก${standalone ? "เงินในคลัง" : "ข้อมูลคลัง"} ${c.code} หน้า ${p.id} (${Object.keys(patch).length} ช่อง)`);
  if (standalone) {                                                  // ตอบสั้นๆ เฉพาะเรื่องเงินในคลัง ไม่ปนรายการแบบละเอียด
    const money = new EmbedBuilder().setColor(COL.up).setTitle(`💰 บันทึกเงินในคลังแล้ว · ${c.code}`)
      .setDescription(clip4k(`บันทึก ${Object.keys(patch).length} ช่อง${errs.length ? `\n⚠ ช่องที่ไม่ผ่านและไม่ได้บันทึก:\n${errs.join("\n")}` : ""}${balanceNote}${bindNote || ""}\n\nข้อมูลการคลังอื่นๆ (ภาษีที่เก็บได้ต่อปี งบประมาณประจำปี ฯลฯ) แก้ไขได้ที่ /treasury fill`)).setFooter(foot());
    return i.editReply({ embeds: [money] });
  }
  return i.editReply({ embeds: [progressEmbed(c, ext, note)], components: menuButtons(c.code, ext) });
}

// รายงานเงินในคลังอัตโนมัติ (treasury) v5.4
//  - คำนวณจากข้อมูลประเทศที่ระบบให้กรอกไว้แล้ว (/economy setup) + ข้อมูลการคลังละเอียดที่ผู้เล่นกรอกเพิ่ม (/treasury fill เช่น ภาษีที่เก็บได้ต่อปี)
//  - โพสต์อัตโนมัติลงช่องหัวข้อ "treasury" (ตั้งด้วย /autochannel · ถ้าไม่ตั้งจะส่งไปช่อง "economy")
//  - ส่งแบบกรอกให้เจ้าของสกุลเงินที่ยังไม่กรอกซ้ำเป็นระยะ และผู้ดูแลสั่งส่งใหม่ทันทีได้ (/treasury remind)
//  ตัวเลขที่ผู้เล่นรายงานไม่เปลี่ยนเครื่องคำนวณเศรษฐกิจ: แสดงเทียบกับที่ระบบคำนวณเสมอ
import { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle } from "discord.js";
import { q, sq, getMeta, setMeta, dm, COL, foot, sleep, today, ADMIN, eph } from "./lib.js";
import { RULES } from "./rules.js";
import * as economy from "./economy.js";
import * as feed from "./feed.js";
import { isSigned, gateText } from "./contract.js";

const T = RULES.treasury;
const usd = economy.usd, people = economy.people;
const f1 = n => Number(n).toFixed(1);
const sg = n => (n >= 0 ? "+" : "") + f1(n);
const row = (...b) => new ActionRowBuilder().addComponents(...b);

// ================= ชุดข้อมูลที่ผู้เล่นกรอกเพิ่ม (หน้าละ 5 ช่อง ตามข้อจำกัดของ Discord) =================
// type: usd = ดอลลาร์ต่อปี · pct = ร้อยละ · count = จำนวนคน · num = ตัวเลขทั่วไป · text = ข้อความ
const F = (key, label, type, ph) => ({ key, label, type, ph });
export const PAGES = [
  { id: 1, title: "ภาษีและศุลกากรที่เก็บได้", fields: [
    F("tax_total_year", "ภาษีที่เก็บได้ต่อปี (รวมทุกประเภท)", "usd", "เช่น 250B หรือ 1.2T หรือ 35000000"),
    F("tax_personal_year", "ภาษีเงินได้บุคคลธรรมดา ต่อปี", "usd", "เช่น 80B"),
    F("tax_corp_year", "ภาษีเงินได้นิติบุคคล ต่อปี", "usd", "เช่น 60B"),
    F("tax_vat_year", "ภาษีมูลค่าเพิ่ม/ภาษีขาย ต่อปี", "usd", "เช่น 70B"),
    F("customs_year", "ศุลกากร/ภาษีนำเข้า ต่อปี", "usd", "เช่น 10B")] },
  { id: 2, title: "รายได้รัฐอื่นๆ", fields: [
    F("tax_property_year", "ภาษีทรัพย์สิน/ที่ดิน ต่อปี", "usd", "เช่น 5B"),
    F("resource_year", "รายได้ทรัพยากรธรรมชาติ/สัมปทาน ต่อปี", "usd", "เช่น 20B"),
    F("soe_year", "กำไรรัฐวิสาหกิจที่นำส่งรัฐ ต่อปี", "usd", "เช่น 8B"),
    F("fees_year", "ค่าธรรมเนียม/ค่าปรับ/รายได้อื่น ต่อปี", "usd", "เช่น 3B"),
    F("aid_in_year", "เงินช่วยเหลือจากต่างประเทศที่ได้รับ ต่อปี", "usd", "เช่น 1B")] },
  { id: 3, title: "รายจ่ายประจำของรัฐ", fields: [
    F("salary_year", "เงินเดือนข้าราชการทั้งหมด ต่อปี", "usd", "เช่น 40B"),
    F("civil_servants", "จำนวนข้าราชการ/เจ้าหน้าที่รัฐ (คน)", "count", "เช่น 1200000"),
    F("pension_year", "บำเหน็จบำนาญ ต่อปี", "usd", "เช่น 12B"),
    F("subsidy_year", "เงินอุดหนุน (พลังงาน อาหาร เกษตร) ต่อปี", "usd", "เช่น 9B"),
    F("interest_year", "ดอกเบี้ยหนี้ที่จ่ายจริง ต่อปี", "usd", "เช่น 6B")] },
  { id: 4, title: "รายจ่ายตามภารกิจ", fields: [
    F("defense_year", "งบกลาโหมและความมั่นคง ต่อปี", "usd", "เช่น 15B"),
    F("edu_year", "งบการศึกษา ต่อปี", "usd", "เช่น 20B"),
    F("health_year", "งบสาธารณสุข ต่อปี", "usd", "เช่น 18B"),
    F("infra_year", "งบโครงสร้างพื้นฐาน/ลงทุนรัฐ ต่อปี", "usd", "เช่น 22B"),
    F("aid_out_year", "เงินช่วยเหลือประเทศอื่น ต่อปี", "usd", "เช่น 0.5B")] },
  { id: 5, title: "เงินในคลังและทรัพย์สิน", fields: [
    F("cash_now", "เงินสดในคลังรัฐตอนนี้", "usd", "เช่น 30B"),
    F("fx_reserves", "ทุนสำรองเงินตราต่างประเทศ", "usd", "เช่น 90B"),
    F("gold_tonnes", "ทองคำสำรอง (ตัน)", "num", "เช่น 250"),
    F("wealth_fund", "กองทุนความมั่งคั่งแห่งชาติ", "usd", "เช่น 40B"),
    F("state_assets", "มูลค่าทรัพย์สินรัฐอื่นๆ (ที่ดิน/รัฐวิสาหกิจ)", "usd", "เช่น 300B")] },
  { id: 6, title: "หนี้สินของรัฐ", fields: [
    F("debt_dom", "หนี้ในประเทศรวม", "usd", "เช่น 120B"),
    F("debt_for", "หนี้ต่างประเทศรวม", "usd", "เช่น 50B"),
    F("debt_avg_rate", "ดอกเบี้ยเฉลี่ยของหนี้ (% ต่อปี)", "pct", "เช่น 4.5"),
    F("arrears", "ภาระค้างจ่าย/หนี้ผู้รับเหมา", "usd", "เช่น 2B"),
    F("guarantees", "หนี้ที่รัฐค้ำประกัน", "usd", "เช่น 15B")] },
  { id: 7, title: "อัตราภาษีและแรงงาน", fields: [
    F("rate_income", "อัตราภาษีเงินได้บุคคลสูงสุด (%)", "pct", "เช่น 35"),
    F("rate_corp", "อัตราภาษีนิติบุคคล (%)", "pct", "เช่น 22"),
    F("rate_vat", "อัตราภาษีมูลค่าเพิ่ม (%)", "pct", "เช่น 10"),
    F("labor_force", "กำลังแรงงานทั้งหมด (คน)", "count", "เช่น 5000000"),
    F("avg_wage_year", "ค่าจ้างเฉลี่ยต่อคนต่อปี", "usd", "เช่น 9000")] },
  { id: 8, title: "การค้าและเงินทุนต่างประเทศ", fields: [
    F("exports_year", "มูลค่าส่งออกต่อปี", "usd", "เช่น 60B"),
    F("imports_year", "มูลค่านำเข้าต่อปี", "usd", "เช่น 55B"),
    F("fdi_year", "เงินลงทุนโดยตรงจากต่างประเทศ ต่อปี", "usd", "เช่น 4B"),
    F("remit_year", "เงินโอนจากแรงงานในต่างประเทศ ต่อปี", "usd", "เช่น 2B"),
    F("tourism_year", "รายได้การท่องเที่ยว ต่อปี", "usd", "เช่น 6B")] },
  { id: 9, title: "นโยบายและหมายเหตุ (ข้อความ)", fields: [
    F("tax_policy_note", "นโยบายภาษีและการจัดเก็บที่ใช้อยู่", "text", "อธิบายสั้นๆ"),
    F("budget_plan", "แผนงบประมาณและการคลังปีหน้า", "text", "อธิบายสั้นๆ"),
    F("notes", "หมายเหตุอื่นๆ เกี่ยวกับการคลัง", "text", "อธิบายสั้นๆ")] },
];
export const FIELDS = PAGES.flatMap(p => p.fields);
export const FIELD_KEYS = FIELDS.map(f => f.key);
const FIELD_BY = Object.fromEntries(FIELDS.map(f => [f.key, f]));

// แปลงข้อความที่ผู้เล่นพิมพ์เป็นตัวเลข: รองรับ 1,200,000 · 1.5B · 250M · 30k · 2T · ล้าน/พันล้าน/ล้านล้าน/หมื่น/แสน · $ และ %
const TH = [["ล้านล้าน", 1e12], ["พันล้าน", 1e9], ["หมื่นล้าน", 1e10], ["แสนล้าน", 1e11], ["ล้าน", 1e6], ["แสน", 1e5], ["หมื่น", 1e4], ["พัน", 1e3], ["ร้อย", 1e2]];
export function parseAmount(raw) {
  let s = String(raw ?? "").trim().toLowerCase().replace(/[,\s$฿%]/g, "").replace(/usd|ดอลลาร์|เหรียญ|ตัน|คน/g, "");
  if (!s) return null;
  let mult = 1;
  for (const [w, m] of TH) if (s.endsWith(w)) { mult = m; s = s.slice(0, -w.length); break; }
  if (mult === 1) { const m = s.match(/^(.*?)(k|m|b|t)$/); if (m) { mult = { k: 1e3, m: 1e6, b: 1e9, t: 1e12 }[m[2]]; s = m[1]; } }
  if (!/^\d*\.?\d+$/.test(s)) return NaN;
  return Number(s) * mult;
}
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
const filledCount = ext => ext ? FIELD_KEYS.filter(k => ext[k] != null && ext[k] !== "").length : 0;
async function saveExt(code, by, patch) {
  await q("insert or ignore into econ_ext (code) values (?)", [code]);
  const keys = Object.keys(patch);
  if (keys.length) await q(`update econ_ext set ${keys.map(k => `${k}=?`).join(",")}, updated_at=datetime('now'), by_id=? where code=?`, [...keys.map(k => patch[k]), String(by), code]);
}
async function ownCurrency(uid) {
  return (await q("select code,country,name,owner_id from currencies where owner_id=? and coalesce(kind,'rp')='rp' order by created_at limit 1", [uid]))[0] || null;
}

// ================= คำนวณรายงาน =================
async function worldStats() {
  const es = await q("select code,gdp,pop,tax,spend,coalesce(treasury,0) as treasury from economies");
  return { n: es.length, taxRank: [...es].map(e => ({ code: e.code, v: e.tax / 100 * e.gdp })).sort((a, b) => b.v - a.v), trRank: [...es].map(e => ({ code: e.code, v: e.treasury })).sort((a, b) => b.v - a.v),
    avgTaxPct: es.length ? es.reduce((a, e) => a + e.tax, 0) / es.length : 0, avgSpendPct: es.length ? es.reduce((a, e) => a + e.spend, 0) / es.length : 0 };
}
const rankOf = (arr, code) => { const i = arr.findIndex(x => x.code === code); return i < 0 ? "-" : `${i + 1}/${arr.length}`; };

export function computeReport(c, e, debts, ext, world) {
  const m = economy.metrics(e, debts), rt = economy.ratingOf(e, debts);
  const gdp = e.gdp, pop = e.pop, x = ext || {};
  const quarter = ((e.ticks || 0) % 4) || 4;
  const taxModel = e.tax / 100 * gdp, spendModel = e.spend / 100 * gdp;
  const taxYtd = e.tax_year || 0, tariffYtd = e.tariff_year || 0;
  const tariffAnn = tariffYtd * 4 / quarter;
  const taxAnn = x.tax_total_year ?? taxModel;
  const customsAnn = x.customs_year ?? tariffAnn;
  const otherRev = ["resource_year", "soe_year", "fees_year", "aid_in_year"].reduce((a, k) => a + (x[k] || 0), 0);
  const revTotal = taxAnn + customsAnn + otherRev;
  const interestAnn = x.interest_year ?? m.interest;
  const alloc = { edu: spendModel * e.a_edu / 100, health: spendModel * e.a_health / 100, infra: spendModel * e.a_infra / 100, def: spendModel * e.a_def / 100, welfare: spendModel * e.a_welfare / 100, admin: spendModel * e.a_admin / 100 };
  const primary = revTotal - spendModel, balance = primary - interestAnn;
  const modelBalance = (e.tax - e.spend) / 100 * gdp - m.interest + tariffAnn;
  const annualDef = Math.max(0, -modelBalance);
  const runwayQ = annualDef > 0 ? Math.max(0, (e.treasury || 0)) / (annualDef / 4) : Infinity;
  const imports = x.imports_year ?? (e.import_year ? e.import_year * 4 / quarter : 0);
  const resMonths = imports > 0 ? (x.fx_reserves ?? e.reserves) / (imports / 12) : null;
  const assets = (e.treasury || 0) + (e.reserves || 0) + (x.wealth_fund || 0) + (x.state_assets || 0);
  const variance = x.tax_total_year != null && taxModel > 0 ? (x.tax_total_year / taxModel - 1) * 100 : null;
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
  const filled = filledCount(ext);
  return { m, rt, gdp, pop, quarter, taxModel, spendModel, taxYtd, tariffYtd, tariffAnn, taxAnn, customsAnn, otherRev, revTotal, interestAnn, alloc, primary, balance,
    modelBalance, runwayQ, imports, resMonths, assets, variance, warns, filled, total: FIELD_KEYS.length, world };
}

const line = (label, v) => `${label} ${v}`;
const decl = (v, model) => v == null ? "" : ` · ผู้เล่นรายงาน **${usd(v)}**${model > 0 ? ` (${sg((v / model - 1) * 100)}% จากที่คำนวณ)` : ""}`;

export function reportEmbeds(c, e, debts, ext, world) {
  const R = computeReport(c, e, debts, ext, world), x = ext || {}, m = R.m;
  const head = `${c.country || c.code} (${c.code})`;
  const byKind = Object.keys(economy.KIND_TH).map(k => [k, economy.debtSum(debts, d => d.kind === k)]).filter(([, v]) => v > 0);
  const wAvg = m.debt > 0 ? debts.filter(d => d.status !== "repaid").reduce((a, d) => a + d.principal * d.rate, 0) / m.debt : 0;
  const e1 = new EmbedBuilder().setColor(R.balance >= 0 ? COL.up : COL.down).setTitle(`รายงานคลัง (1/2): รายรับ–รายจ่าย · ${head}`)
    .setDescription(`ไตรมาส ${R.quarter}/4 ของปีงบประมาณ · ตัวเลขเป็น USD ต่อปี · คำนวณจากข้อมูลประเทศและนโยบายในระบบ${x.tax_total_year != null || ext ? " + ข้อมูลที่ผู้เล่นรายงาน" : ""}`)
    .addFields(
      { name: "ขนาดเศรษฐกิจ", value: [`GDP **${usd(R.gdp)}** · ประชากร ${people(R.pop)}`, `รายได้ต่อหัว ${usd(m.pc)}/ปี · โต ${sg(e.growth)}% · เงินเฟ้อ ${f1(e.infl)}% · ว่างงาน ${f1(e.unemp)}%`, `ภาค: เกษตร ${f1(e.agri)}% · อุตสาหกรรม ${f1(e.ind)}% · บริการ ${f1(e.serv)}%`].join("\n") },
      { name: "รายรับรัฐ (ต่อปี)", value: [
        `ภาษีที่ระบบคำนวณ (${f1(e.tax)}% GDP) **${usd(R.taxModel)}**${decl(x.tax_total_year, R.taxModel)}`,
        `ภาษีสะสมปีนี้ (ไตรมาส ${R.quarter}/4) ${usd(R.taxYtd)} → ประมาณการทั้งปี ${usd(R.taxYtd * 4 / R.quarter)}`,
        `ศุลกากร ${usd(R.customsAnn)} (สะสมปีนี้ ${usd(R.tariffYtd)})${x.customs_year != null ? " · ตามที่รายงาน" : ""}`,
        R.otherRev > 0 ? `รายได้อื่น ${usd(R.otherRev)} (ทรัพยากร ${usd(x.resource_year || 0)} · รัฐวิสาหกิจ ${usd(x.soe_year || 0)} · ค่าธรรมเนียม ${usd(x.fees_year || 0)} · ช่วยเหลือรับ ${usd(x.aid_in_year || 0)})` : "รายได้อื่น: ยังไม่ได้รายงาน",
        `**รวมรายรับ ${usd(R.revTotal)}** (${f1(R.revTotal / R.gdp * 100)}% GDP · ${usd(R.revTotal / R.pop)}/หัว)`].join("\n").slice(0, 1020) },
      { name: "โครงสร้างภาษีที่รายงาน", value: (x.tax_personal_year != null || x.tax_corp_year != null || x.tax_vat_year != null || x.tax_property_year != null)
        ? [x.tax_personal_year != null && `บุคคลธรรมดา ${usd(x.tax_personal_year)}`, x.tax_corp_year != null && `นิติบุคคล ${usd(x.tax_corp_year)}`, x.tax_vat_year != null && `VAT/ภาษีขาย ${usd(x.tax_vat_year)}`, x.tax_property_year != null && `ทรัพย์สิน ${usd(x.tax_property_year)}`].filter(Boolean).join(" · ")
          + `\nอัตรา: เงินได้ ${x.rate_income != null ? f1(x.rate_income) + "%" : "-"} · นิติบุคคล ${x.rate_corp != null ? f1(x.rate_corp) + "%" : "-"} · VAT ${x.rate_vat != null ? f1(x.rate_vat) + "%" : "-"}`
        : "ยังไม่ได้รายงานแยกประเภท (ใช้ /treasury fill)" },
      { name: "รายจ่ายรัฐ (ต่อปี)", value: [
        `**รวม ${usd(R.spendModel)}** (${f1(e.spend)}% GDP · ${usd(R.spendModel / R.pop)}/หัว)`,
        `การศึกษา ${usd(R.alloc.edu)}${x.edu_year != null ? ` (รายงาน ${usd(x.edu_year)})` : ""} · สาธารณสุข ${usd(R.alloc.health)}${x.health_year != null ? ` (รายงาน ${usd(x.health_year)})` : ""}`,
        `โครงสร้างพื้นฐาน ${usd(R.alloc.infra)}${x.infra_year != null ? ` (รายงาน ${usd(x.infra_year)})` : ""} · กลาโหม ${usd(R.alloc.def)}${x.defense_year != null ? ` (รายงาน ${usd(x.defense_year)})` : ""}`,
        `สวัสดิการ ${usd(R.alloc.welfare)} · บริหาร ${usd(R.alloc.admin)}`,
        `ดอกเบี้ยหนี้ ${usd(R.interestAnn)}/ปี${x.interest_year != null ? " (ตามที่รายงาน)" : ""} (${f1(R.revTotal > 0 ? R.interestAnn / R.revTotal * 100 : 0)}% ของรายรับ)`].join("\n").slice(0, 1020) },
      { name: "รายจ่ายประจำที่รายงาน", value: (x.salary_year != null || x.pension_year != null || x.subsidy_year != null || x.aid_out_year != null)
        ? [x.salary_year != null && `เงินเดือนข้าราชการ ${usd(x.salary_year)}${x.civil_servants ? ` (${Math.round(x.civil_servants).toLocaleString("en-US")} คน · เฉลี่ย ${usd(x.salary_year / x.civil_servants)}/คน/ปี · ${f1(x.civil_servants / R.pop * 1000)} คนต่อประชากรพันคน)` : ""}`,
          x.pension_year != null && `บำเหน็จบำนาญ ${usd(x.pension_year)}`, x.subsidy_year != null && `เงินอุดหนุน ${usd(x.subsidy_year)}`, x.aid_out_year != null && `ช่วยเหลือต่างประเทศ ${usd(x.aid_out_year)}`,
          x.salary_year != null && R.revTotal > 0 && `ค่าจ้างภาครัฐเทียบรายรับ ${f1(x.salary_year / R.revTotal * 100)}%`].filter(Boolean).join("\n")
        : "ยังไม่ได้รายงาน (ใช้ /treasury fill)" },
      { name: "ดุลงบประมาณ", value: `ดุลปฐมภูมิ **${usd(R.primary)}** (${sg(R.primary / R.gdp * 100)}% GDP) · ดุลรวมหลังดอกเบี้ย **${usd(R.balance)}** (${sg(R.balance / R.gdp * 100)}% GDP)\nดุลตามเครื่องคำนวณหลัก ${usd(R.modelBalance)}/ปี · ${R.balance >= 0 ? "เกินดุล" : "ขาดดุล"}` })
    .setFooter(foot()).setTimestamp();
  const e2 = new EmbedBuilder().setColor(economy.ratingOf ? COL.blue : COL.blue).setTitle(`รายงานคลัง (2/2): ฐานะคลัง หนี้ ตัวชี้วัด · ${head}`)
    .addFields(
      { name: "เงินในคลังและทรัพย์สิน", value: [
        `**เงินคลังสุทธิ (ไม่รวมเงินกู้/เงินพิมพ์) ${usd(e.treasury || 0)}** · เงินสดรวมทุกบัญชี ${usd(e.cash || 0)}`,
        `ทุนสำรองระหว่างประเทศ ${usd(e.reserves || 0)} (${f1(m.resPct)}% GDP)${x.fx_reserves != null ? ` · รายงาน ${usd(x.fx_reserves)}` : ""}`,
        x.cash_now != null ? `เงินสดในคลังตามที่รายงาน ${usd(x.cash_now)}` : null,
        x.gold_tonnes != null ? `ทองคำสำรอง ${Number(x.gold_tonnes).toLocaleString("en-US")} ตัน` : null,
        x.wealth_fund != null ? `กองทุนความมั่งคั่ง ${usd(x.wealth_fund)}` : null, x.state_assets != null ? `ทรัพย์สินรัฐอื่นๆ ${usd(x.state_assets)}` : null,
        e.invest_pool > 0 ? `กองทุนลงทุนโครงสร้างพื้นฐาน ${usd(e.invest_pool)}` : null,
        `ปริมาณเงินในระบบ ${usd(e.money || 0)} · พิมพ์เงินสะสม ${usd(e.printed_total || 0)}`,
        `**ฐานะสุทธิ (คลัง+สำรอง+ทรัพย์สินที่รายงาน−หนี้) ${usd(R.assets - m.debt)}**`].filter(Boolean).join("\n").slice(0, 1020) },
      { name: "หนี้สาธารณะ", value: [
        `**หนี้รวม ${usd(m.debt)}** (${f1(m.debtPct)}% GDP) · ดอกเบี้ยเฉลี่ย ${f1(wAvg)}% · จ่ายดอกเบี้ย ${usd(m.interest)}/ปี`,
        byKind.map(([k, v]) => `${economy.KIND_TH[k]} ${usd(v)}`).join(" · ") || "ไม่มีหนี้",
        (x.debt_dom != null || x.debt_for != null) ? `รายงาน: ในประเทศ ${usd(x.debt_dom || 0)} · ต่างประเทศ ${usd(x.debt_for || 0)}${x.debt_avg_rate != null ? ` · ดอกเบี้ยเฉลี่ย ${f1(x.debt_avg_rate)}%` : ""}` : null,
        (x.arrears != null || x.guarantees != null) ? `ค้างจ่าย ${usd(x.arrears || 0)} · ค้ำประกัน ${usd(x.guarantees || 0)}` : null,
        `สัดส่วนชำระหนี้ (ดอกเบี้ย/รายรับ) ${f1(R.revTotal > 0 ? m.interest / R.revTotal * 100 : 0)}%`].filter(Boolean).join("\n").slice(0, 1020) },
      { name: "ตัวชี้วัดการคลัง", value: [
        `ภาระภาษี ${f1(e.tax)}% GDP (เฉลี่ยโลก ${f1(R.world.avgTaxPct)}%) · รายจ่าย ${f1(e.spend)}% GDP (เฉลี่ยโลก ${f1(R.world.avgSpendPct)}%)`,
        `ภาษีต่อหัว ${usd(R.taxAnn / R.pop)}/ปี · รายรับต่อหัว ${usd(R.revTotal / R.pop)} · รายจ่ายต่อหัว ${usd(R.spendModel / R.pop)}`,
        `อันดับโลก: รายได้ภาษี ${rankOf(R.world.taxRank, c.code)} · เงินคลังสุทธิ ${rankOf(R.world.trRank, c.code)}`,
        Number.isFinite(R.runwayQ) ? `คลังสุทธิพอใช้ราว ${f1(R.runwayQ)} ไตรมาส (ถ้าขาดดุลระดับนี้ต่อเนื่อง)` : "ไม่ขาดดุลตามเครื่องคำนวณหลัก (ไม่มีแรงกดดันต่อคลัง)",
        R.resMonths != null ? `ทุนสำรองเทียบนำเข้า ${f1(R.resMonths)} เดือน` : null,
        x.labor_force ? `กำลังแรงงาน ${Math.round(x.labor_force).toLocaleString("en-US")} คน${x.avg_wage_year != null ? ` · ค่าจ้างเฉลี่ย ${usd(x.avg_wage_year)}/ปี` : ""}` : null].filter(Boolean).join("\n").slice(0, 1020) },
      { name: "การค้าและเงินทุนต่างประเทศ", value: [`ส่งออกสะสมปีนี้ ${usd(e.export_year || 0)} · นำเข้า ${usd(e.import_year || 0)} · ดุลสะสม ${usd((e.export_year || 0) - (e.import_year || 0))}`,
        (x.exports_year != null || x.imports_year != null) ? `รายงาน: ส่งออก ${usd(x.exports_year || 0)}/ปี · นำเข้า ${usd(x.imports_year || 0)}/ปี` : null,
        (x.fdi_year != null || x.remit_year != null || x.tourism_year != null) ? `FDI ${usd(x.fdi_year || 0)} · เงินโอนแรงงาน ${usd(x.remit_year || 0)} · ท่องเที่ยว ${usd(x.tourism_year || 0)}` : null].filter(Boolean).join("\n").slice(0, 1020) },
      { name: "เครดิตเรตติ้งและข้อสังเกตอัตโนมัติ", value: `เรตติ้ง **${R.rt.rating}**\n${R.warns.length ? R.warns.map(w => "⚠ " + w).join("\n") : "ไม่พบความเสี่ยงเด่นชัดของการคลัง"}`.slice(0, 1020) })
    .setFooter({ text: `ข้อมูลที่ผู้เล่นรายงานแล้ว ${R.filled}/${R.total} ช่อง${R.filled < R.total ? " · เพิ่มได้ด้วย /treasury fill (เช่น ภาษีที่เก็บได้ต่อปี) เพื่อให้รายงานละเอียดขึ้น" : ""}` });
  if (x.tax_policy_note || x.budget_plan || x.notes) e2.addFields({ name: "นโยบายและแผนที่รายงาน", value: [x.tax_policy_note && `ภาษี: ${x.tax_policy_note}`, x.budget_plan && `แผนปีหน้า: ${x.budget_plan}`, x.notes && `หมายเหตุ: ${x.notes}`].filter(Boolean).join("\n").slice(0, 1020) });
  return [e1, e2];
}

async function embedsFor(code) {
  const [c] = await q("select code,country,name,owner_id from currencies where code=? and coalesce(kind,'rp')='rp'", [code]);
  if (!c) return null;
  const e = await economy.loadEco(code); if (!e) return { c, none: true };
  return { c, embeds: reportEmbeds(c, e, await economy.loadDebts(code), await loadExt(code), await worldStats()) };
}

// ================= สรุปทุกประเทศ =================
export async function summaryEmbeds() {
  const es = await q("select e.code,e.gdp,e.pop,e.tax,e.spend,e.cash,coalesce(e.treasury,0) as treasury,e.rating,e.tax_year,c.country from economies e left join currencies c on c.code=e.code order by e.gdp desc");
  if (!es.length) return [];
  const debts = await q("select code,sum(principal) as d, sum(principal*rate) as ir from econ_debts where status='active' group by code");
  const dm_ = new Map(debts.map(r => [r.code, r]));
  const lines = es.map(e => {
    const d = Number(dm_.get(e.code)?.d || 0), ir = Number(dm_.get(e.code)?.ir || 0) / 100;
    const bal = (e.tax - e.spend) / 100 * e.gdp - ir;
    return `**${e.code}** ${e.rating} · คลังสุทธิ ${usd(e.treasury)} · รายรับ ${usd(e.tax / 100 * e.gdp)}/ปี · ดุล ${sg(bal / e.gdp * 100)}% GDP · หนี้ ${f1(d / e.gdp * 100)}%`;
  });
  const tot = es.reduce((a, e) => ({ gdp: a.gdp + e.gdp, tr: a.tr + e.treasury, rev: a.rev + e.tax / 100 * e.gdp }), { gdp: 0, tr: 0, rev: 0 });
  const out = []; const per = 15;
  for (let k = 0; k < lines.length; k += per) {
    const emb = new EmbedBuilder().setColor(COL.blue).setTitle(k === 0 ? `รายงานเงินในคลังทั่วโลก · ${today()}` : `รายงานเงินในคลังทั่วโลก (ต่อ ${k / per + 1})`).setDescription(lines.slice(k, k + per).join("\n"));
    if (k === 0) emb.addFields({ name: "รวมทั้งโลก", value: `${es.length} ประเทศ · GDP ${usd(tot.gdp)} · คลังสุทธิรวม ${usd(tot.tr)} · รายรับภาษีรวม ${usd(tot.rev)}/ปี` });
    out.push(emb);
  }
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
    try { const r = await embedsFor(code); if (r?.embeds && await postTo({ embeds: r.embeds })) n++; } catch (err) { console.error("treasury.details:", code, err.message); }
    await sleep(900);
  }
  return n;
}

// ================= ส่งแบบกรอกให้คนที่ยังไม่กรอก =================
const menuButtons = (code, ext) => {
  const done = p => p.fields.every(f => ext?.[f.key] != null && ext[f.key] !== "");
  const btns = PAGES.map(p => new ButtonBuilder().setCustomId(`tr:pg:${p.id}`).setLabel(`${p.id}. ${p.title}`.slice(0, 80)).setStyle(done(p) ? ButtonStyle.Success : ButtonStyle.Primary));
  return [row(...btns.slice(0, 5)), row(...btns.slice(5, 9))];
};
const progressEmbed = (c, ext, note = "") => new EmbedBuilder().setColor(COL.gold).setTitle(`ข้อมูลการคลังเพิ่มเติม · ${c.code}`)
  .setDescription(`${note ? note + "\n\n" : ""}กรอกแล้ว **${filledCount(ext)}/${FIELD_KEYS.length}** ช่อง · กรอกเฉพาะที่ทราบ ช่องไหนเว้นว่างได้ (เว้นว่าง = ไม่แก้ค่าเดิม · พิมพ์ - = ลบค่าเดิม)\nพิมพ์ตัวเลขได้หลายแบบ เช่น 250B, 1.2T, 35000000, 5พันล้าน ทุกยอดเป็นดอลลาร์ต่อปี\n\n` + PAGES.map(p => `${p.id}. ${p.title}: ${p.fields.filter(f => ext?.[f.key] != null && ext[f.key] !== "").length}/${p.fields.length}`).join("\n"))
  .setFooter(foot());
export async function fillPrompt(c, uid, why) {
  const ext = await loadExt(c.code);
  return dm(uid, { embeds: [progressEmbed(c, ext, why)], components: menuButtons(c.code, ext) }, true);
}
export async function sweepPrompts({ force = false } = {}) {
  const rs = await q("select code,owner_id,country from currencies where owner_id is not null and coalesce(kind,'rp')='rp' order by code");
  await economy.loadProfiled(true);
  const res = { noProfile: 0, noExt: 0, failed: [], skipped: 0 };
  for (const c of rs) {
    const key = `trp:${c.code}`, last = Number(await getMeta(key) || 0);
    if (!force && Date.now() - last < T.promptEveryDays * 86400e3) { res.skipped++; continue; }
    let ok = null;
    if (!economy.hasProfile(c.code)) { ok = await economy.promptOwner(c.code, c.owner_id, "ระบบรายงานเงินในคลังอัตโนมัติต้องใช้ข้อมูลประเทศของท่าน (ประชากร GDP ภาษี ฯลฯ) กรุณาเลือกพรีเซ็ตด้านล่างเพื่อเริ่ม"); if (ok !== null) res.noProfile++; }
    else {
      const ext = await loadExt(c.code);
      if (filledCount(ext) >= FIELD_KEYS.length * T.doneShare) { res.skipped++; continue; }
      ok = await fillPrompt(c, c.owner_id, "ระบบรายงานเงินในคลังอัตโนมัติของ AWB เปิดให้กรอกข้อมูลการคลังละเอียดเพิ่ม เช่น **ภาษีที่เก็บได้ต่อปี** เงินเดือนข้าราชการ หนี้ ทุนสำรอง เพื่อให้รายงานคลังของประเทศท่านถูกต้องและละเอียดที่สุด"); res.noExt++;
    }
    if (ok) await setMeta(key, String(Date.now())); else res.failed.push(`${c.code} <@${c.owner_id}>`);
    await sleep(900);
  }
  return res;
}

// ================= ตัวตั้งเวลา (หลังรอบเศรษฐกิจรายวัน) =================
export async function tick({ force = false } = {}) {
  try {
    if ((await getMeta("treasury_on")) === "0") return { skipped: "off" };
    const day = today();
    if (!force && (await getMeta("treasury_day")) === day) return { skipped: "done" };
    await setMeta("treasury_day", day);
    const n = Number(await getMeta("treasury_count") || 0); await setMeta("treasury_count", String(n + 1));
    const summary = await postSummary();
    const details = n % T.detailEveryDays === 0 ? await postDetails() : 0;
    const prompts = await sweepPrompts();
    console.log(`[treasury] ${day}: สรุป ${summary} ข้อความ · รายงานละเอียด ${details} · ส่งแบบกรอก ${prompts.noProfile + prompts.noExt} (ส่งไม่ได้ ${prompts.failed.length})`);
    return { summary, details, prompts };
  } catch (err) { console.error("treasury.tick:", err.message); return { error: err.message }; }
}

// ================= คำสั่ง / ปุ่ม / ฟอร์ม =================
export const commands = [
  new SlashCommandBuilder().setName("treasury").setDescription("รายงานเงินในคลังและการคลังรัฐ คำนวณอัตโนมัติจากข้อมูลประเทศ")
    .addSubcommand(s => s.setName("report").setDescription("ดูรายงานคลังโดยละเอียดของประเทศ")
      .addStringOption(o => o.setName("code").setDescription("รหัสสกุลเงิน (เว้นว่าง = ของท่าน)").setMaxLength(8)))
    .addSubcommand(s => s.setName("world").setDescription("สรุปการคลังของทุกประเทศ"))
    .addSubcommand(s => s.setName("fill").setDescription("กรอกหรือแก้ข้อมูลการคลังเพิ่มเติม เช่น ภาษีที่เก็บได้ต่อปี"))
    .addSubcommand(s => s.setName("mine").setDescription("ดูข้อมูลการคลังที่ท่านกรอกไว้"))
    .addSubcommand(s => s.setName("remind").setDescription("ส่งแบบกรอกข้อมูลให้เจ้าของสกุลเงินที่ยังไม่กรอกอีกครั้งทันที (ผู้ดูแลระบบ)"))
    .addSubcommand(s => s.setName("post").setDescription("โพสต์รายงานคลังลงช่องอัตโนมัติทันที (ผู้ดูแลระบบ)")
      .addStringOption(o => o.setName("scope").setDescription("ขอบเขต (ค่าเริ่มต้น สรุปรายวัน)").addChoices({ name: "สรุปรายวัน", value: "summary" }, { name: "รายงานละเอียดทุกประเทศ", value: "details" }))),
];

export async function handle(i, say) {
  if (i.commandName !== "treasury") return false;
  const sub = i.options.getSubcommand();
  if (sub === "report") {
    const code = (i.options.getString("code") || "").trim().toUpperCase();
    const c = code ? (await q("select code from currencies where upper(code)=? and coalesce(kind,'rp')='rp'", [code]))[0] : await ownCurrency(i.user.id);
    if (!c) return say(code ? `ไม่พบสกุลเงิน RP รหัส ${code}` : "ท่านยังไม่ได้เป็นเจ้าของสกุลเงินโลกโรลเพลย์");
    const r = await embedsFor(c.code);
    if (r?.none) return say(`${c.code} ยังไม่ได้ตั้งค่าข้อมูลเศรษฐกิจ ใช้ /economy setup ก่อน`);
    return say({ embeds: r.embeds });
  }
  if (sub === "world") { const embs = await summaryEmbeds(); return embs.length ? say({ embeds: embs.slice(0, 3) }) : say("ยังไม่มีประเทศที่ตั้งค่าข้อมูลเศรษฐกิจ"); }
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
  if (!i.memberPermissions?.has(ADMIN)) return say("คำสั่งนี้สงวนสิทธิ์สำหรับผู้ดูแลระบบ");
  if (sub === "remind") {
    await say("กำลังส่งแบบกรอกให้เจ้าของสกุลเงินที่ยังไม่กรอกอีกครั้ง");
    const r = await sweepPrompts({ force: true });
    return i.followUp({ content: `ส่งแล้ว: ยังไม่ตั้งค่าประเทศ ${r.noProfile} · ยังกรอกข้อมูลคลังไม่ครบ ${r.noExt}${r.failed.length ? `\nส่ง DM ไม่ได้ (ให้ใช้ /treasury fill เอง): ${r.failed.join(" · ")}`.slice(0, 1500) : ""}`, ...eph });
  }
  if (sub === "post") {
    await say("กำลังโพสต์รายงานลงช่องอัตโนมัติ (ตั้งช่องด้วย /autochannel หัวข้อ treasury · ถ้าไม่ตั้งจะส่งไปช่อง economy)");
    const scope = i.options.getString("scope") || "summary";
    const n = scope === "details" ? await postDetails() : await postSummary();
    return i.followUp({ content: n ? `โพสต์แล้ว ${n} ข้อความ` : "โพสต์ไม่สำเร็จ: ยังไม่ได้ตั้งช่อง treasury หรือ economy ด้วย /autochannel", ...eph });
  }
  return say("ไม่รู้จักคำสั่งนี้");
}

async function pageModal(code, page, ext) {
  const p = PAGES.find(x => x.id === page); if (!p) return null;
  const modal = new ModalBuilder().setCustomId(`trm:${p.id}`).setTitle(`คลัง ${p.id}/${PAGES.length}: ${p.title}`.slice(0, 45));
  for (const f of p.fields) {
    const ti = new TextInputBuilder().setCustomId(f.key).setLabel(f.label.slice(0, 45)).setStyle(f.type === "text" ? TextInputStyle.Paragraph : TextInputStyle.Short)
      .setRequired(false).setMaxLength(f.type === "text" ? 500 : 24).setPlaceholder(f.ph.slice(0, 100));
    if (ext?.[f.key] != null && ext[f.key] !== "") ti.setValue(String(ext[f.key]).slice(0, f.type === "text" ? 500 : 24));
    modal.addComponents(row(ti));
  }
  return modal;
}

export async function onButton(i, act, arg) {
  const c = await ownCurrency(i.user.id);
  if (!c) return i.reply({ content: "ท่านยังไม่ได้เป็นเจ้าของสกุลเงินโลกโรลเพลย์", ...eph });
  if (!(await isSigned(i.user.id))) return i.reply({ content: gateText, ...eph });
  if (act === "pg") {
    const modal = await pageModal(c.code, Number(arg), await loadExt(c.code));
    if (!modal) return i.reply({ content: "ไม่พบหน้าฟอร์มนี้", ...eph });
    return i.showModal(modal);
  }
  if (act === "menu") { const ext = await loadExt(c.code); return i.reply({ embeds: [progressEmbed(c, ext)], components: menuButtons(c.code, ext), ...eph }); }
  return false;
}

export async function onModal(i) {                                   // trm:<page>
  const page = Number(i.customId.split(":")[1]), p = PAGES.find(x => x.id === page);
  const c = await ownCurrency(i.user.id);
  if (!p || !c) return i.reply({ content: "ไม่พบฟอร์มหรือสกุลเงินของท่าน", ...eph });
  const patch = {}, errs = [];
  for (const f of p.fields) {
    const r = parseField(f, i.fields.getTextInputValue(f.key));
    if (r.error) errs.push(`${f.label}: ${r.error}`);
    else if (r.clear) patch[f.key] = null;
    else if (!r.skip) patch[f.key] = r.value;
  }
  await saveExt(c.code, i.user.id, patch);
  const ext = await loadExt(c.code);
  const next = PAGES.find(x => x.id === page + 1);
  const note = `บันทึกหน้า ${p.id} แล้ว (${Object.keys(patch).length} ช่อง)${errs.length ? `\n⚠ ช่องที่ไม่ผ่านและไม่ได้บันทึก:\n${errs.join("\n")}` : ""}${next ? `\nต่อไป: หน้า ${next.id} ${next.title}` : "\nครบทุกหน้าแล้ว ดูรายงานได้ที่ /treasury report"}`;
  console.log(`[treasury] ${i.user.tag || i.user.id} กรอกข้อมูลคลัง ${c.code} หน้า ${p.id} (${Object.keys(patch).length} ช่อง)`);
  return i.reply({ embeds: [progressEmbed(c, ext, note)], components: menuButtons(c.code, ext), ...eph });
}

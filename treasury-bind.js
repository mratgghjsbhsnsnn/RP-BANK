// ผูกตัวเลขการคลังที่ผู้เล่นกรอก (econ_ext) เข้ากับสูตรเศรษฐกิจโดยตรง — ฟังก์ชันล้วน ไม่แตะฐานข้อมูล
// หลักการ: ตัวเลขเป็นกระแส (ภาษี/โครงสร้างรายจ่าย/อัตราภาษี/การค้า) ผูกเข้าเครื่องคำนวณจริงภายในกรอบกันโกง
//          ตัวเลขเป็นยอดคงเหลือ (เงินคลัง/ทุนสำรอง/หนี้) ถูก "ปรับลด/เพิ่ม" ให้สอดคล้อง GDP และรายได้ภาษี ไม่ให้เสกเงินจากการกรอก
import { RULES } from "./rules.js";

const EC = RULES.economy, BD = RULES.treasury.bind;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const has = v => v != null && v !== "" && Number.isFinite(Number(v));
const usdS = n => { const a = Math.abs(n), s = n < 0 ? "-" : ""; return a >= 1e12 ? `${s}$${(a / 1e12).toFixed(2)}T` : a >= 1e9 ? `${s}$${(a / 1e9).toFixed(2)}B` : a >= 1e6 ? `${s}$${(a / 1e6).toFixed(2)}M` : `${s}$${Math.round(a).toLocaleString("en-US")}`; };
const stabFactor = e => 0.85 + 0.15 * (Number(e.stab) || 0) / 100;           // ตรงกับสูตรรายได้ใน stepEconomy

// ---------- ตัวแปรสภาพแวดล้อมต่อไตรมาส (ใช้ทุกรอบเศรษฐกิจ) ----------
//  growthAdj: อัตราภาษีสูง/ต่ำ + การเปิดรับเงินทุนต่างประเทศ → การเติบโต (จุดร้อยละต่อปี)
//  tbBias:    ดุลการค้าที่รายงาน (ส่งออก−นำเข้า เทียบ GDP) → ทิศทางทุนสำรอง
export function bindEnv(ext, e) {
  if (!ext || !e || !(e.gdp > 0)) return {};
  let g = 0;
  if (has(ext.rate_corp)) g += ext.rate_corp > 30 ? -0.03 * (ext.rate_corp - 30) : Math.min(0.3, 0.02 * (20 - ext.rate_corp) * (ext.rate_corp < 20 ? 1 : 0));
  if (has(ext.rate_income) && ext.rate_income > 45) g -= 0.02 * (ext.rate_income - 45);
  if (has(ext.rate_vat) && ext.rate_vat > 18) g -= 0.015 * (ext.rate_vat - 18);
  const inflow = (Number(ext.fdi_year) || 0) + (Number(ext.tourism_year) || 0) + (Number(ext.remit_year) || 0);
  if (inflow > 0) g += clamp(inflow / e.gdp * 100 * 0.15, 0, 0.8);
  const out = { growthAdj: clamp(g, -1.2, 1.1) };
  if (has(ext.exports_year) && has(ext.imports_year)) out.tbBias = clamp(((ext.exports_year - ext.imports_year) / e.gdp * 100) / 2, -4, 4);
  return out;
}

// ---------- การผูกครั้งเดียวตอนบันทึก: กระแส + ยอดคงเหลือ ----------
// now = ms · ext.bound_at / bound_stock_at / bound_debt_at = เวลาที่ใช้ล่าสุด (UTC "YYYY-MM-DD HH:MM:SS")
const ago = (t, now) => t ? now - new Date(String(t).replace(" ", "T") + "Z").getTime() : Infinity;
export function deriveBindings(e, ext, debts, now = Date.now()) {
  const patch = {}, notes = [], addDebts = [], skipped = [];
  if (!ext || !e || !(e.gdp > 0)) return { patch, notes, addDebts, skipped, changed: false };
  const gdp = e.gdp, sf = stabFactor(e);
  const taxReady = ago(ext.bound_tax_at, now) >= BD.cooldownH * 3600e3;
  const allocReady = ago(ext.bound_alloc_at, now) >= BD.cooldownH * 3600e3;
  const stockReady = ago(ext.bound_stock_at, now) >= BD.stockCooldownH * 3600e3;
  const debtReady = ago(ext.bound_debt_at, now) >= BD.stockCooldownH * 3600e3;

  // 1) ภาษีที่เก็บได้ต่อปี → อัตราภาษี (% GDP) ของเครื่องคำนวณ (ขยับได้ไม่เกิน taxStepMax จุดต่อครั้ง)
  if (has(ext.tax_total_year) && taxReady) {
    const target = clamp(ext.tax_total_year / (gdp * sf) * 100, EC.taxMin, EC.taxMax);
    const d = clamp(target - e.tax, -BD.taxStepMax, BD.taxStepMax);
    if (Math.abs(d) >= 0.05) {
      patch.tax = +(e.tax + d).toFixed(3);
      patch.stab = clamp(e.stab - 0.8 * Math.max(0, d), 0, 100);                 // ขึ้นภาษีฉับพลันทำให้ประชาชนไม่พอใจ (เหมือน /economy budget)
      notes.push(`ภาษีที่เก็บได้ ${usdS(ext.tax_total_year)}/ปี ⇒ ภาระภาษีเป้าหมาย ${target.toFixed(1)}% GDP · ปรับอัตราภาษีของระบบ ${e.tax.toFixed(1)}% → **${patch.tax.toFixed(1)}%**${Math.abs(target - patch.tax) > 0.1 ? ` (ขยับได้ไม่เกิน ${BD.taxStepMax} จุดต่อครั้ง กรอกซ้ำหลังไตรมาสหน้าเพื่อขยับต่อ)` : ""}`);
    } else notes.push(`ภาษีที่เก็บได้ ${usdS(ext.tax_total_year)}/ปี สอดคล้องกับอัตราภาษีของระบบ (${e.tax.toFixed(1)}% GDP) อยู่แล้ว`);
  } else if (has(ext.tax_total_year)) skipped.push("ภาษี: ปรับได้ไตรมาสละครั้ง (12 ชั่วโมง)");

  // 2) โครงสร้างรายจ่ายที่รายงาน → สัดส่วนงบ (a_*) และระดับรายจ่ายรวม
  const anyAllocDecl = ["edu_year", "health_year", "infra_year", "defense_year", "pension_year", "subsidy_year", "salary_year", "budget_total_year", "budget_capex_year"].some(k => has(ext[k]));
  if (anyAllocDecl && !allocReady) skipped.push("โครงสร้างงบ: ปรับได้ไตรมาสละครั้ง (12 ชั่วโมง)");
  if (allocReady) {
    const spendUsd = e.spend / 100 * gdp;
    const decl = { a_edu: ext.edu_year, a_health: ext.health_year, a_infra: ext.infra_year, a_def: ext.defense_year };
    const welfareFloor = (Number(ext.pension_year) || 0) + (Number(ext.subsidy_year) || 0), adminFloor = Number(ext.salary_year) || 0;
    const capexFloor = Number(ext.budget_capex_year) || 0;
    const anyDecl = Object.values(decl).some(has) || welfareFloor > 0 || adminFloor > 0 || capexFloor > 0 || has(ext.budget_total_year);
    if (anyDecl && spendUsd > 0) {
      const cur = { a_edu: e.a_edu, a_health: e.a_health, a_infra: e.a_infra, a_def: e.a_def, a_welfare: e.a_welfare, a_admin: e.a_admin };
      const want = { ...cur };
      for (const [k, v] of Object.entries(decl)) if (has(v)) want[k] = clamp(v / spendUsd * 100, 1, 60);
      if (welfareFloor > 0) want.a_welfare = Math.max(cur.a_welfare, clamp(welfareFloor / spendUsd * 100, 1, 60));
      if (adminFloor > 0) want.a_admin = Math.max(cur.a_admin, clamp(adminFloor / spendUsd * 100, 1, 60));
      if (capexFloor > 0) want.a_infra = Math.max(want.a_infra, clamp(capexFloor / spendUsd * 100, 1, 60));        // งบลงทุนประจำปี = ขั้นต่ำของสัดส่วนโครงสร้างพื้นฐาน
      const sum = Object.values(want).reduce((a, b) => a + b, 0), norm = Object.fromEntries(Object.entries(want).map(([k, v]) => [k, v / sum * 100]));
      const step = Object.fromEntries(Object.keys(cur).map(k => [k, cur[k] + clamp(norm[k] - cur[k], -BD.allocStepMax, BD.allocStepMax)]));
      const s2 = Object.values(step).reduce((a, b) => a + b, 0);
      const fin = Object.fromEntries(Object.entries(step).map(([k, v]) => [k, +(v / s2 * 100).toFixed(3)]));
      if (Object.keys(cur).some(k => Math.abs(fin[k] - cur[k]) >= 0.2)) {
        Object.assign(patch, fin);
        const TH = { a_edu: "การศึกษา", a_health: "สาธารณสุข", a_infra: "โครงสร้างพื้นฐาน", a_def: "กลาโหม", a_welfare: "สวัสดิการ", a_admin: "บริหาร" };
        notes.push(`สัดส่วนงบปรับตามรายจ่ายที่รายงาน: ${Object.keys(cur).filter(k => Math.abs(fin[k] - cur[k]) >= 0.2).map(k => `${TH[k]} ${cur[k].toFixed(1)}→${fin[k].toFixed(1)}%`).join(" · ")}`);
      }
      // รายจ่ายที่รายงานรวมกันสูงกว่าระดับรายจ่ายของระบบ → ขยับรายจ่ายรวม (% GDP) ขึ้นตาม ไม่เกิน spendStepMax จุดต่อครั้ง
      const declaredTotal = ["edu_year", "health_year", "infra_year", "defense_year", "salary_year", "pension_year", "subsidy_year", "aid_out_year"].reduce((a, k) => a + (Number(ext[k]) || 0), 0);
      if (has(ext.budget_total_year)) {
        // งบรายจ่ายรวมประจำปีที่รายงาน = ระดับรายจ่ายรัฐ (% GDP) ของเครื่องคำนวณ (ขยับได้ทั้งขึ้นและลง ไม่เกิน spendStepMax จุดต่อครั้ง)
        const target = clamp(ext.budget_total_year / gdp * 100, EC.spendMin, EC.spendMax), d = clamp(target - e.spend, -BD.spendStepMax, BD.spendStepMax);
        if (Math.abs(d) >= 0.05) { patch.spend = +(e.spend + d).toFixed(3); notes.push(`งบรายจ่ายรวมประจำปี ${usdS(ext.budget_total_year)} ⇒ ระดับรายจ่ายรัฐเป้าหมาย ${target.toFixed(1)}% GDP · ปรับ ${e.spend.toFixed(1)}% → **${patch.spend.toFixed(1)}%**${Math.abs(target - patch.spend) > 0.1 ? ` (ขยับได้ไม่เกิน ${BD.spendStepMax} จุดต่อครั้ง)` : ""}`); }
        else notes.push(`งบรายจ่ายรวมประจำปี ${usdS(ext.budget_total_year)} สอดคล้องกับรายจ่ายของระบบ (${e.spend.toFixed(1)}% GDP) อยู่แล้ว`);
      } else if (declaredTotal > spendUsd * 1.05) {
        const target = clamp(declaredTotal / gdp * 100, EC.spendMin, EC.spendMax), d = clamp(target - e.spend, 0, BD.spendStepMax);
        if (d >= 0.05) { patch.spend = +(e.spend + d).toFixed(3); notes.push(`รายจ่ายที่รายงานรวม ${usdS(declaredTotal)}/ปี สูงกว่าระดับรายจ่ายของระบบ ⇒ ปรับรายจ่ายรวม ${e.spend.toFixed(1)}% → **${patch.spend.toFixed(1)}%** GDP`); }
      }
    }
  }

  // 3) ยอดคงเหลือ: เงินในคลัง/ทุนสำรอง → "ปรับลด/เพิ่ม" เข้ากรอบที่เหมาะสมกับ GDP และรายได้ภาษี (ไม่เสกเงินเกินกรอบ)
  const annualRev = e.tax / 100 * gdp * sf;
  if (has(ext.cash_now) && stockReady) {
    const fair = clamp(BD.treasuryFairRevShare * annualRev, BD.treasuryLoGdp * gdp, BD.treasuryHiGdp * gdp);
    const lo = BD.treasuryBandLo * fair, hi = BD.treasuryBandHi * fair;
    let adj = clamp(ext.cash_now, lo, hi);
    if (adj > (e.treasury || 0)) adj = Math.max(e.treasury || 0, Math.min(adj, fair));       // เพิ่มยอดได้ไม่เกิน "คลังที่เหมาะสม" (ไม่เสกเงินจากการกรอก)
    if (e.treasury > 0 && ago(ext.bound_stock_at, now) !== Infinity) adj = clamp(adj, e.treasury * (1 - BD.stockChangeMax), e.treasury * (1 + BD.stockChangeMax));
    adj = +adj.toFixed(2);
    if (Math.abs(adj - (e.treasury || 0)) >= 1) {
      patch.treasury = adj; patch.cash = Math.max(0, (e.cash || 0) + (adj - (e.treasury || 0)));
      const why = ext.cash_now > hi ? `สูงเกินกรอบที่เหมาะสม จึง**ปรับลด**เหลือเพดาน ${usdS(hi)}` : ext.cash_now < lo ? `ต่ำกว่ากรอบที่เหมาะสม จึง**ปรับเพิ่ม**เป็นขั้นต่ำ ${usdS(lo)}` : "อยู่ในกรอบที่เหมาะสม ใช้ตามที่รายงาน";
      notes.push(`เงินในคลังที่รายงาน ${usdS(ext.cash_now)} (คลังที่เหมาะสมตาม GDP และรายได้ภาษี ≈ ${usdS(fair)}, กรอบ ${usdS(lo)}–${usdS(hi)}): ${why} ⇒ เงินคลังสุทธิ **${usdS(adj)}** (เดิม ${usdS(e.treasury || 0)})`);
    } else notes.push(`เงินในคลังที่รายงานสอดคล้องกับระบบ (${usdS(e.treasury || 0)}) ไม่มีการปรับ`);
  } else if (has(ext.cash_now)) skipped.push("เงินในคลัง: ปรับยอดได้ปีละครั้ง (2 วันจริง)");
  if (has(ext.fx_reserves) && stockReady) {
    const fair = BD.reservesFairGdp * gdp, lo = BD.reservesBandLo * fair, hi = BD.reservesBandHi * fair;
    let adj = clamp(ext.fx_reserves, lo, hi);
    if (adj > (e.reserves || 0)) adj = Math.max(e.reserves || 0, Math.min(adj, fair));
    if (e.reserves > 0) adj = clamp(adj, e.reserves * (1 - BD.stockChangeMax), e.reserves * (1 + BD.stockChangeMax));
    adj = +adj.toFixed(2);
    if (Math.abs(adj - e.reserves) >= 1) { patch.reserves = adj; notes.push(`ทุนสำรองที่รายงาน ${usdS(ext.fx_reserves)} ⇒ ปรับตามกรอบ GDP (${usdS(lo)}–${usdS(hi)}) และการเปลี่ยนได้ไม่เกิน ${Math.round(BD.stockChangeMax * 100)}% ต่อปี ⇒ ทุนสำรอง **${usdS(adj)}** (เดิม ${usdS(e.reserves)})`); }
  } else if (has(ext.fx_reserves)) skipped.push("ทุนสำรอง: ปรับยอดได้ปีละครั้ง (2 วันจริง)");

  // 4) หนี้: รายงานสูงกว่าบัญชีหนี้ของระบบ → บันทึกส่วนต่างเป็นหนี้เดิมที่ยังไม่ลงบัญชี (รายงานต่ำกว่า ไม่ลดหนี้ให้)
  const dom = Number(ext.debt_dom) || 0, forg = Number(ext.debt_for) || 0;
  if ((dom > 0 || forg > 0) && debtReady) {
    const FOR = new Set(["awb", "country", "foreign"]);
    const recDom = debts.filter(d => d.status !== "repaid" && d.kind === "domestic").reduce((a, d) => a + d.principal, 0);
    const recFor = debts.filter(d => d.status !== "repaid" && FOR.has(d.kind)).reduce((a, d) => a + d.principal, 0);
    const cap = BD.debtMaxAddGdp * gdp;
    let room = cap;
    for (const [kind, declared, recorded] of [["domestic", dom, recDom], ["foreign", forg, recFor]]) {
      const diff = Math.min(Math.max(0, declared - recorded), room); if (diff < 1) continue;
      room -= diff; addDebts.push({ kind, principal: +diff.toFixed(2), rate: has(ext.debt_avg_rate) ? +ext.debt_avg_rate : (kind === "domestic" ? 4 : 5.5), purpose: "declared" });
      notes.push(`หนี้${kind === "domestic" ? "ในประเทศ" : "ต่างประเทศ"}ที่รายงาน ${usdS(declared)} สูงกว่าบัญชีหนี้ของระบบ ${usdS(recorded)} ⇒ บันทึกหนี้เดิมที่ยังไม่ลงบัญชีเพิ่ม **${usdS(diff)}** (ซื่อสัตย์ต่อบัญชีรัฐ)`);
    }
    if (!addDebts.length && (dom + forg) < recDom + recFor) notes.push("หนี้ที่รายงานต่ำกว่าบัญชีหนี้ของระบบ ใช้ตัวเลขของระบบ (การรายงานไม่ลดหนี้)");
  }

  // 5) อัตราภาษี/การค้า/เงินทุนต่างประเทศ → ใช้ทุกไตรมาสผ่าน bindEnv (แจ้งให้ทราบครั้งแรก)
  const env = bindEnv(ext, e);
  if (env.growthAdj) notes.push(`อัตราภาษีและเงินทุนต่างประเทศที่รายงานมีผลต่อการเติบโตทุกไตรมาส ${env.growthAdj >= 0 ? "+" : ""}${env.growthAdj.toFixed(2)} จุดร้อยละต่อปี`);
  if (env.tbBias) notes.push(`ดุลการค้าที่รายงานมีผลต่อทุนสำรองทุกไตรมาส (${env.tbBias >= 0 ? "เกินดุล +" : "ขาดดุล "}${env.tbBias.toFixed(2)})`);
  const taxFlow = "tax" in patch, allocFlow = ["spend", "a_edu", "a_health", "a_infra", "a_def", "a_welfare", "a_admin"].some(k => k in patch);
  const stock = "treasury" in patch || "reserves" in patch;
  return { patch, notes, addDebts, skipped, taxFlow, allocFlow, stock, debts: addDebts.length > 0, changed: Object.keys(patch).length > 0 || addDebts.length > 0, env };
}

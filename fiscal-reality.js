// Guardrails for reported fiscal flows. Stocks (cash, reserves, wealth funds, assets and debt)
// are intentionally excluded: their balances can legitimately exceed one year's GDP.
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, Number(v) || 0));
const has = (v) => v !== null && v !== undefined && v !== "" && Number.isFinite(Number(v)) && Number(v) >= 0;
const n = v => has(v) ? Number(v) : 0;
const FLOW_KEYS = [
  "tax_total_year", "tax_personal_year", "tax_corp_year", "tax_vat_year", "tax_property_year",
  "customs_year", "resource_year", "soe_year", "fees_year", "aid_in_year",
  "budget_total_year", "budget_revenue_year", "budget_capex_year", "budget_contingency_year",
  "salary_year", "pension_year", "subsidy_year", "defense_year", "edu_year", "health_year", "infra_year", "aid_out_year",
  "exports_year", "imports_year", "fdi_year", "remit_year", "tourism_year", "avg_wage_year",
  "civil_servants", "labor_force",
];
const TAX_KEYS = ["tax_personal_year", "tax_corp_year", "tax_vat_year", "tax_property_year"];
const SPEND_KEYS = ["salary_year", "pension_year", "subsidy_year", "defense_year", "edu_year", "health_year", "aid_out_year"];
const NON_TAX_KEYS = ["customs_year", "resource_year", "soe_year", "fees_year", "aid_in_year"];

const adjust = (values, changes, key, next, reason) => {
  if (!has(values[key])) return;
  const before = Number(values[key]);
  const after = Math.max(0, Number(next));
  if (!Number.isFinite(after) || after >= before - Math.max(0.01, before * 1e-9)) return;
  values[key] = Number(after.toPrecision(12));
  changes.push({ key, before, after: values[key], reason });
};
const scaleGroup = (values, changes, keys, target, reason) => {
  const present = keys.filter(k => has(values[k]));
  const total = present.reduce((s, k) => s + n(values[k]), 0);
  if (!present.length || !(total > target) || !(total > 0)) return;
  const factor = target / total;
  for (const key of present) adjust(values, changes, key, n(values[key]) * factor, reason);
};

/**
 * Reconcile reported annual fiscal flows against the country's GDP and population.
 * This deliberately uses generous ceilings, not a rigid real-world tax/spending template:
 * high-tax, resource-rich, trade-hub and emergency-budget economies remain representable.
 */
export function reconcileFiscalInputs(economy = {}, ext = {}) {
  const values = { ...(ext || {}) };
  const changes = [];
  const gdp = Math.max(0, n(economy.gdp));
  const pop = Math.max(0, n(economy.pop));
  if (!(gdp > 0)) return { values, changes, checked: false };

  // Taxes: combined tax receipts are allowed up to 55% GDP; components must add up to the total.
  const taxCap = gdp * 0.55;
  if (has(values.tax_total_year)) adjust(values, changes, "tax_total_year", Math.min(n(values.tax_total_year), taxCap), "ภาษีรวมสูงเกินกรอบกว้าง 55% ของ GDP");
  const taxParts = TAX_KEYS.filter(k => has(values[k]));
  const taxPartsTotal = taxParts.reduce((s, k) => s + n(values[k]), 0);
  const declaredTax = has(values.tax_total_year) ? n(values.tax_total_year) : null;
  const taxTarget = declaredTax != null ? Math.min(declaredTax, taxCap) : Math.min(taxPartsTotal, taxCap);
  if (taxParts.length && taxPartsTotal > taxTarget && taxPartsTotal > 0) {
    scaleGroup(values, changes, taxParts, taxTarget, "ปรับสัดส่วนรายการภาษีให้รวมตรงกับภาษีรวม/เพดาน GDP");
  }

  // Other public revenue, including customs, may be substantial but should not dominate GDP without evidence.
  scaleGroup(values, changes, NON_TAX_KEYS, gdp * 0.75, "รายได้ภาครัฐนอกภาษีรวมสูงผิดสัดส่วนเมื่อเทียบกับ GDP");
  const taxForTotal = has(values.tax_total_year) ? n(values.tax_total_year) : TAX_KEYS.reduce((s, k) => s + n(values[k]), 0);
  const nonTaxTotal = NON_TAX_KEYS.reduce((s, k) => s + n(values[k]), 0);
  if (taxForTotal + nonTaxTotal > gdp * 1.15) {
    scaleGroup(values, changes, NON_TAX_KEYS, Math.max(0, gdp * 1.15 - taxForTotal), "รายรับรัฐรวม (ภาษีและรายได้อื่น) เกินกรอบ 115% ของ GDP");
  }

  // Budget: generous ceiling of 95% GDP; explicit line items are proportionally reconciled to the total.
  if (has(values.budget_total_year)) adjust(values, changes, "budget_total_year", Math.min(n(values.budget_total_year), gdp * 0.95), "รายจ่ายรวมสูงเกินกรอบกว้าง 95% ของ GDP");
  const infraKey = has(values.infra_year) ? "infra_year" : "budget_capex_year";
  const spendKeys = [...SPEND_KEYS, infraKey];
  const spendTotal = spendKeys.filter(k => has(values[k])).reduce((s, k) => s + n(values[k]), 0);
  const budgetTarget = has(values.budget_total_year) ? n(values.budget_total_year) : gdp * 0.95;
  if (spendTotal > budgetTarget && spendTotal > 0) {
    scaleGroup(values, changes, spendKeys, budgetTarget, "ปรับสัดส่วนรายการรายจ่ายให้ไม่เกินงบรายจ่ายรวม");
  }
  if (has(values.budget_revenue_year)) adjust(values, changes, "budget_revenue_year", Math.min(n(values.budget_revenue_year), gdp * 1.15), "ประมาณการรายรับสูงเกินกรอบ 115% ของ GDP");
  if (has(values.budget_contingency_year)) adjust(values, changes, "budget_contingency_year", Math.min(n(values.budget_contingency_year), gdp * 0.20), "งบสำรองฉุกเฉินสูงเกินกรอบ 20% ของ GDP");

  // External flows can exceed GDP in small trade hubs, so the caps are deliberately wider.
  for (const key of ["exports_year", "imports_year"]) adjust(values, changes, key, Math.min(n(values[key]), gdp * 8), "กระแสการค้าสูงเกินกรอบ 8 เท่าของ GDP");
  adjust(values, changes, "fdi_year", Math.min(n(values.fdi_year), gdp * 2), "เงินลงทุนโดยตรงสูงเกินกรอบ 2 เท่าของ GDP ต่อปี");
  adjust(values, changes, "remit_year", Math.min(n(values.remit_year), gdp * 0.75), "เงินโอนกลับประเทศสูงเกินกรอบ 75% ของ GDP");
  adjust(values, changes, "tourism_year", Math.min(n(values.tourism_year), gdp * 1.5), "รายได้ท่องเที่ยวสูงเกินกรอบ 150% ของ GDP");

  // Labour constraints use population; these are guardrails for obvious entry mistakes, not labour-policy targets.
  if (pop > 0) {
    adjust(values, changes, "labor_force", Math.min(n(values.labor_force), pop * 0.95), "กำลังแรงงานสูงกว่าประชากรวัยทำงานที่เป็นไปได้");
    adjust(values, changes, "civil_servants", Math.min(n(values.civil_servants), pop * 0.40), "จำนวนเจ้าหน้าที่รัฐสูงเกิน 40% ของประชากร");
    const gdpPerCapita = gdp / pop;
    adjust(values, changes, "avg_wage_year", Math.min(n(values.avg_wage_year), gdpPerCapita * 3.5), "ค่าจ้างเฉลี่ยต่อคนสูงเกินกรอบ 3.5 เท่าของ GDP ต่อหัว");
  }

  return { values, changes, checked: true, flowKeys: FLOW_KEYS };
}

export const FISCAL_FLOW_KEYS = FLOW_KEYS;

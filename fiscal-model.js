// Fiscal flow model: annual reported figures are a reference base; actual collections and
// expenditure are settled every quarter using current macroeconomic conditions.
// Population benchmarks are weighted across RP countries; GDP-based rules are the fallback.
import { reconcileFiscalInputs } from "./fiscal-reality.js";
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, Number(v) || 0));
const valid = v => v !== null && v !== undefined && v !== "" && Number.isFinite(Number(v)) && Number(v) >= 0;
const val = v => valid(v) ? Number(v) : 0;

const TAX_COMPONENTS = ["tax_personal_year", "tax_corp_year", "tax_vat_year", "tax_property_year"];
const CATEGORY_CONFIG = [
  { key: "edu", label: "การศึกษา", weight: "a_edu", reported: ["edu_year"] },
  { key: "health", label: "สาธารณสุข", weight: "a_health", reported: ["health_year"] },
  { key: "infra", label: "โครงสร้างพื้นฐาน", weight: "a_infra", reported: ["infra_year"], fallbackReported: ["budget_capex_year"] },
  { key: "defense", label: "กลาโหมและความมั่นคง", weight: "a_def", reported: ["defense_year"] },
  { key: "welfare", label: "สวัสดิการและบำเหน็จบำนาญ", weight: "a_welfare", reported: ["pension_year", "subsidy_year"] },
  { key: "admin", label: "บริหารราชการและเงินเดือนภาครัฐ", weight: "a_admin", reported: ["salary_year"] },
  { key: "other", label: "เงินช่วยเหลือต่างประเทศและรายจ่ายอื่น", reported: ["aid_out_year"] },
];

function hashCode(value) {
  let h = 2166136261;
  for (const ch of String(value || "")) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return (h >>> 0) / 0xffffffff * Math.PI * 2;
}

function cycleWave(code, ticks) {
  // Stable per country/cycle: retries of the same quarter always produce the same result.
  return Math.sin((Math.max(0, Number(ticks) || 0) + 1) * 2.399963229728653 + hashCode(code));
}

function reportedSpendComponents(ext = {}) {
  const keys = ["edu_year", "health_year", "defense_year", "salary_year", "pension_year", "subsidy_year", "aid_out_year"];
  const known = keys.reduce((sum, key) => sum + (valid(ext[key]) ? val(ext[key]) : 0), 0);
  const infra = valid(ext.infra_year) ? val(ext.infra_year) : valid(ext.budget_capex_year) ? val(ext.budget_capex_year) : 0;
  return known + infra;
}

export function annualFiscalEstimate(economy = {}, ext = {}, benchmarks = {}) {
  const reality = reconcileFiscalInputs(economy, ext);
  ext = reality.values;
  const gdp = Math.max(0, val(economy.gdp));
  const pop = Math.max(0, val(economy.pop));
  const stability = clamp(economy.stab, 0, 100);
  const taxModel = gdp * val(economy.tax) / 100 * (0.85 + 0.15 * stability / 100);
  const spendModel = gdp * val(economy.spend) / 100;

  const componentValues = TAX_COMPONENTS.filter(k => valid(ext[k]));
  const componentTax = componentValues.reduce((sum, k) => sum + val(ext[k]), 0);
  let taxAnnual, taxSource;
  if (valid(ext.tax_total_year)) {
    taxAnnual = val(ext.tax_total_year);
    taxSource = "reported";
  } else if (componentValues.length) {
    // When the player submits tax-category figures, use their sum as the declared total.
    taxAnnual = componentTax;
    taxSource = "reported_breakdown";
  } else if (val(benchmarks.taxPerCapita) > 0 && pop > 0) {
    taxAnnual = val(benchmarks.taxPerCapita) * pop;
    taxSource = "population_average";
  } else {
    taxAnnual = taxModel;
    taxSource = "gdp_model";
  }

  const otherRevenueKeys = ["resource_year", "soe_year", "fees_year", "aid_in_year"];
  const reportedOtherRevenueKeys = otherRevenueKeys.filter(k => valid(ext[k]));
  const otherRevenueAnnual = reportedOtherRevenueKeys.reduce((sum, k) => sum + val(ext[k]), 0);
  const otherRevenueBreakdown = [
    ["resource_income", "รายได้ทรัพยากรธรรมชาติและสัมปทาน", "resource_year"],
    ["soe_income", "กำไรที่รัฐวิสาหกิจนำส่งรัฐ", "soe_year"],
    ["fees_income", "ค่าธรรมเนียม ค่าปรับ และรายได้อื่น", "fees_year"],
    ["aid_income", "เงินช่วยเหลือจากต่างประเทศ", "aid_in_year"],
  ].filter(([, , key]) => valid(ext[key]) && val(ext[key]) > 0)
    .map(([category, label, key]) => ({ category, label, amount: val(ext[key]), source: "reported" }));

  let spendAnnual, spendSource;
  if (valid(ext.budget_total_year)) {
    spendAnnual = val(ext.budget_total_year);
    spendSource = "reported";
  } else if (val(benchmarks.spendPerCapita) > 0 && pop > 0) {
    spendAnnual = Math.max(val(benchmarks.spendPerCapita) * pop, reportedSpendComponents(ext));
    spendSource = reportedSpendComponents(ext) > val(benchmarks.spendPerCapita) * pop ? "combined_model" : "population_average";
  } else {
    spendAnnual = Math.max(spendModel, reportedSpendComponents(ext));
    spendSource = reportedSpendComponents(ext) > spendModel ? "combined_model" : "gdp_model";
  }

  return {
    taxAnnual: Math.max(0, taxAnnual),
    otherRevenueAnnual,
    otherRevenueBreakdown,
    otherRevenueSource: reportedOtherRevenueKeys.length ? "reported" : "none",
    spendAnnual: Math.max(0, spendAnnual),
    taxSource,
    spendSource,
    taxModel,
    spendModel,
    taxPerCapita: pop > 0 ? taxAnnual / pop : 0,
    spendPerCapita: pop > 0 ? spendAnnual / pop : 0,
    realityChanges: reality.changes,
    spendingBreakdown: annualSpendingBreakdown(spendAnnual, economy, ext),
  };
}

export function annualSpendingBreakdown(total, economy = {}, ext = {}) {
  const budget = Math.max(0, val(total));
  const weights = CATEGORY_CONFIG.map(c => Math.max(0, val(economy[c.weight])));
  const weightTotal = weights.reduce((a, b) => a + b, 0) || CATEGORY_CONFIG.length;
  const normalized = weights.map(w => weightTotal ? (w || (weights.every(x => x === 0) ? 1 : 0)) / weightTotal : 1 / CATEGORY_CONFIG.length);

  const explicit = CATEGORY_CONFIG.map(c => {
    const provided = c.reported.filter(k => valid(ext[k]));
    const selected = provided.length ? provided : (c.fallbackReported || []).filter(k => valid(ext[k]));
    if (!selected.length) return null;
    return selected.reduce((sum, k) => sum + val(ext[k]), 0);
  });
  const knownTotal = explicit.reduce((sum, x) => sum + (x == null ? 0 : x), 0);
  const scaleKnown = knownTotal > budget && knownTotal > 0 ? budget / knownTotal : 1;
  const remaining = Math.max(0, budget - knownTotal * scaleKnown);
  const missingWeight = normalized.reduce((sum, w, i) => sum + (explicit[i] == null ? w : 0), 0);
  const allWeight = normalized.reduce((a, b) => a + b, 0) || CATEGORY_CONFIG.length;

  return CATEGORY_CONFIG.map((c, i) => {
    const isReported = explicit[i] != null;
    let amount;
    if (isReported && missingWeight > 0) amount = explicit[i] * scaleKnown;
    else if (isReported) amount = explicit[i] * scaleKnown + remaining * normalized[i] / allWeight;
    else if (missingWeight > 0) amount = remaining * normalized[i] / missingWeight;
    else amount = remaining * normalized[i] / allWeight;
    const source = isReported ? (missingWeight === 0 && remaining > 0 ? "combined" : "reported") : "system";
    return { category: c.key, label: c.label, amount: Math.max(0, amount), source };
  });
}

export function fiscalCycleFactors(economy = {}) {
  const growth = Number(economy.growth) || 0;
  const stability = clamp(economy.stab, 0, 100);
  const unemployment = Math.max(0, Number(economy.unemp) || 0);
  const inflation = Number(economy.infl) || 0;
  const wave = cycleWave(economy.code, economy.ticks);
  const tax = clamp(1 + (growth - 3) * 0.006 + (stability - 60) * 0.0012
    - Math.max(0, unemployment - 5) * 0.002 + clamp(inflation, 0, 15) * 0.0008 + wave * 0.018, 0.85, 1.15);
  const spend = clamp(1 + clamp(inflation, 0, 20) * 0.0015 + (growth - 3) * 0.0015 + wave * 0.012, 0.90, 1.15);
  return { tax, spend, wave };
}

export function fiscalQuarterPlan({ economy = {}, ext = {}, benchmarks = {} } = {}) {
  const annual = annualFiscalEstimate(economy, ext, benchmarks);
  const factors = fiscalCycleFactors(economy);
  const taxRevenueQ = annual.taxAnnual / 4 * factors.tax;
  const otherRevenueQ = annual.otherRevenueAnnual / 4 * factors.tax;
  const otherRevenueBreakdownQ = annual.otherRevenueBreakdown.map(item => ({
    ...item, amount: item.amount / 4 * factors.tax,
  }));
  const governmentSpendingQ = annual.spendAnnual / 4 * factors.spend;
  const spendingBreakdownQ = annual.spendingBreakdown.map(item => ({
    ...item,
    amount: item.amount / 4 * factors.spend,
  }));
  return {
    ...annual,
    ...factors,
    taxRevenueQ,
    otherRevenueQ,
    otherRevenueBreakdownQ,
    governmentSpendingQ,
    spendingBreakdownQ,
  };
}

export const FISCAL_CATEGORY_LABELS = Object.fromEntries(CATEGORY_CONFIG.map(c => [c.key, c.label]));
export const FISCAL_REVENUE_LABELS = {
  resource_income: "ทรัพยากรธรรมชาติ/สัมปทาน",
  soe_income: "กำไรที่รัฐวิสาหกิจนำส่งรัฐ",
  fees_income: "ค่าธรรมเนียม/ค่าปรับ/รายได้อื่น",
  aid_income: "เงินช่วยเหลือจากต่างประเทศ",
};

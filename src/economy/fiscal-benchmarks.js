// Population-weighted fiscal benchmarks use submitted annual totals where available
// and each country's RP economy model when figures have not been supplied.
import { reconcileFiscalInputs } from "./fiscal-reality.js";
const nonNegative = value => Number.isFinite(Number(value)) ? Math.max(0, Number(value)) : 0;
const hasReported = value => value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value)) && Number(value) >= 0;
const TAX_PARTS = ["tax_personal_year", "tax_corp_year", "tax_vat_year", "tax_property_year"];

function reportedTaxParts(row) {
  const parts = TAX_PARTS.filter(k => hasReported(row[k]));
  return parts.length ? parts.reduce((sum, k) => sum + Number(row[k]), 0) : null;
}

function reportedSpendParts(row) {
  const keys = ["edu_year", "health_year", "defense_year", "salary_year", "pension_year", "subsidy_year", "aid_out_year"];
  const total = keys.reduce((sum, key) => sum + (hasReported(row[key]) ? Number(row[key]) : 0), 0);
  const infra = hasReported(row.infra_year) ? Number(row.infra_year) : hasReported(row.budget_capex_year) ? Number(row.budget_capex_year) : 0;
  return total + infra;
}

export function weightedFiscalBenchmarks(rows = []) {
  let population = 0;
  let gdpTotal = 0;
  let taxTotal = 0;
  let spendTotal = 0;
  let taxReported = 0;
  let spendReported = 0;
  let countries = 0;

  for (const sourceRow of rows) {
    const row = reconcileFiscalInputs(sourceRow, sourceRow).values;
    const pop = nonNegative(row.pop);
    const gdp = nonNegative(row.gdp);
    const taxRate = nonNegative(row.tax);
    const spendRate = nonNegative(row.spend);
    const stability = Math.min(100, nonNegative(row.stab));
    const taxModel = gdp * taxRate / 100 * (0.85 + 0.15 * stability / 100);
    const spendModel = gdp * spendRate / 100;
    const declaredTax = hasReported(row.tax_total_year) ? Number(row.tax_total_year) : reportedTaxParts(row);
    const hasTax = declaredTax !== null;
    const hasSpend = hasReported(row.budget_total_year);
    const tax = hasReported(row.tax_total_year) ? Number(row.tax_total_year) : hasTax ? declaredTax : taxModel;
    const spend = hasSpend ? Number(row.budget_total_year) : Math.max(spendModel, reportedSpendParts(row));

    population += pop;
    gdpTotal += gdp;
    taxTotal += tax;
    spendTotal += spend;
    if (hasTax) taxReported++;
    if (hasSpend) spendReported++;
    countries++;
  }

  return {
    countries,
    population,
    gdpTotal,
    taxTotal,
    spendTotal,
    taxReported,
    spendReported,
    taxPerCapita: population > 0 ? taxTotal / population : 0,
    spendPerCapita: population > 0 ? spendTotal / population : 0,
    taxToGdpPct: gdpTotal > 0 ? taxTotal / gdpTotal * 100 : 0,
    spendToGdpPct: gdpTotal > 0 ? spendTotal / gdpTotal * 100 : 0,
  };
}

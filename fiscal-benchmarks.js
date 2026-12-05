// Weighted fiscal benchmarks use reported annual totals where available and
// the RP economy model for countries that have not supplied annual figures.
const nonNegative = value => Number.isFinite(Number(value)) ? Math.max(0, Number(value)) : 0;
const hasReported = value => value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value)) && Number(value) >= 0;

export function weightedFiscalBenchmarks(rows = []) {
  let population = 0;
  let taxTotal = 0;
  let spendTotal = 0;
  let taxReported = 0;
  let spendReported = 0;
  let countries = 0;

  for (const row of rows) {
    const pop = nonNegative(row.pop);
    const gdp = nonNegative(row.gdp);
    const taxRate = nonNegative(row.tax);
    const spendRate = nonNegative(row.spend);
    const stability = Math.min(100, nonNegative(row.stab));
    const taxModel = gdp * taxRate / 100 * (0.85 + 0.15 * stability / 100);
    const spendModel = gdp * spendRate / 100;
    const hasTax = hasReported(row.tax_total_year);
    const hasSpend = hasReported(row.budget_total_year);
    const tax = hasTax ? Number(row.tax_total_year) : taxModel;
    const spend = hasSpend ? Number(row.budget_total_year) : spendModel;

    population += pop;
    taxTotal += tax;
    spendTotal += spend;
    if (hasTax) taxReported++;
    if (hasSpend) spendReported++;
    countries++;
  }

  return {
    countries,
    population,
    taxTotal,
    spendTotal,
    taxReported,
    spendReported,
    taxPerCapita: population > 0 ? taxTotal / population : 0,
    spendPerCapita: population > 0 ? spendTotal / population : 0,
  };
}

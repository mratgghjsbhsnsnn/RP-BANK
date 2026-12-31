import test from "node:test";
import assert from "node:assert/strict";
import { weightedFiscalBenchmarks } from "../src/economy/fiscal-benchmarks.js";

test("weighted benchmarks prefer submitted annual tax and expense totals", () => {
  const result = weightedFiscalBenchmarks([
    { pop: 100, gdp: 1000, tax: 10, spend: 20, stab: 100, tax_total_year: 150, budget_total_year: 180 },
    { pop: 300, gdp: 2000, tax: 10, spend: 20, stab: 100 },
  ]);
  assert.equal(result.population, 400);
  assert.equal(result.taxTotal, 350);
  assert.equal(result.spendTotal, 580);
  assert.equal(result.taxPerCapita, 0.875);
  assert.equal(result.spendPerCapita, 1.45);
  assert.equal(result.taxReported, 1);
  assert.equal(result.spendReported, 1);
});

test("zero population avoids division errors and invalid reported values fall back to model", () => {
  const result = weightedFiscalBenchmarks([
    { pop: 0, gdp: 100, tax: 10, spend: 20, stab: 50, tax_total_year: "not-a-number", budget_total_year: -1 },
  ]);
  assert.equal(result.taxTotal, 9.25);
  assert.equal(result.spendTotal, 20);
  assert.equal(result.taxPerCapita, 0);
  assert.equal(result.spendPerCapita, 0);
  assert.equal(result.taxReported, 0);
});

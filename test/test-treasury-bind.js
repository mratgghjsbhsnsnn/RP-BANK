import test from "node:test";
import assert from "node:assert/strict";
import { deriveBindings } from "../src/economy/treasury-bind.js";

const timestampHoursAgo = hours => new Date(Date.now() - hours * 3600e3).toISOString().replace("T", " ").slice(0, 19);

function economyFixture() {
  return {
    code: "AAA", gdp: 1_000_000_000, pop: 2_000_000, tax: 10, spend: 10, stab: 80,
    treasury: 40_000_000, cash: 40_000_000, reserves: 150_000_000,
    a_edu: 20, a_health: 20, a_infra: 20, a_def: 15, a_welfare: 15, a_admin: 10,
  };
}

test("reported annual tax and budget continue to calibrate automatically each eligible quarter", () => {
  const e = economyFixture();
  const ext = { tax_total_year: 200_000_000, budget_total_year: 250_000_000,
    bound_tax_at: timestampHoursAgo(13), bound_alloc_at: timestampHoursAgo(13) };
  const result = deriveBindings(e, ext, [], Date.now());
  assert.equal(result.taxFlow, true);
  assert.equal(result.allocFlow, true);
  assert.ok(result.patch.tax > e.tax);
  assert.ok(result.patch.spend > e.spend);
  assert.ok(result.patch.tax - e.tax <= 8);
  assert.ok(result.patch.spend - e.spend <= 5);
});

test("fiscal inputs do not move twice inside the 12-hour quarter cooldown", () => {
  const e = economyFixture();
  const ext = { tax_total_year: 200_000_000, budget_total_year: 250_000_000,
    bound_tax_at: timestampHoursAgo(1), bound_alloc_at: timestampHoursAgo(1) };
  const result = deriveBindings(e, ext, [], Date.now());
  assert.equal(result.taxFlow, false);
  assert.equal(result.allocFlow, false);
  assert.equal("tax" in result.patch, false);
  assert.equal("spend" in result.patch, false);
});

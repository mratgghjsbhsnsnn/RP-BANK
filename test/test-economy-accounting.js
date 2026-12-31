import test from "node:test";
import assert from "node:assert/strict";
import {
  calculateInterestFlows,
  moneySupplyAfter,
  reservesAfterFlows,
  tickCycleComplete,
  quarterLedgerEntries,
  localSpendingFlow,
} from "../src/economy/economy-accounting.js";

test("interest paid to domestic holders returns to circulation; external interest flows out", () => {
  const flows = calculateInterestFlows([
    { kind: "domestic", principal: 1_000_000_000, rate: 4, status: "active" },
    { kind: "foreign", principal: 2_000_000_000, rate: 6, status: "active" },
    { kind: "country", lender: "BBB", principal: 500_000_000, rate: 4, status: "active" },
    { kind: "awb", principal: 100_000_000, rate: 2, status: "repaid" },
  ]);
  assert.equal(flows.domesticInterestQ, 10_000_000);
  assert.equal(flows.interestQ, 45_000_000);
  assert.equal(flows.externalInterestQ, 35_000_000);
  assert.equal(flows.interestCirculation, -25_000_000);
  assert.equal(flows.lenderIncome.get("BBB"), 5_000_000);
});

test("tax absorbs money, state spending returns it, and cross-border interest is an outflow", () => {
  const result = moneySupplyAfter({
    money: 10_000_000_000,
    growth: 4,
    inflation: 2,
    printed: 0,
    taxRevenue: 100_000_000,
    governmentSpending: 80_000_000,
    interestCirculation: -20_000_000,
  });
  assert.ok(Math.abs(result - 10_110_000_000) < 1e-5);
});

test("external interest reduces reserves after trade flows", () => {
  const result = reservesAfterFlows({ reserves: 2_000_000_000, quarterGdp: 10_000_000_000, tradeBalancePct: 1, externalInterest: 35_000_000 });
  assert.equal(result, 2_065_000_000);
});

test("a cycle only skips when all countries and settlement jobs are complete", () => {
  const base = { priorDay: "cycle-1", day: "cycle-1", processableCodes: ["AAA", "BBB"], completedCodes: ["AAA", "BBB"] };
  assert.equal(tickCycleComplete(base), true);
  assert.equal(tickCycleComplete({ ...base, completedCodes: ["AAA"] }), false);
  assert.equal(tickCycleComplete({ ...base, pendingPayments: 1 }), false);
  assert.equal(tickCycleComplete({ ...base, pendingPhases: 1 }), false);
  assert.equal(tickCycleComplete({ ...base, force: true }), false);
  assert.equal(tickCycleComplete({ ...base, priorDay: "cycle-0" }), false);
});


test("quarter ledger records tax absorption, private spending recirculation, and separate interest destinations", () => {
  const rows = quarterLedgerEntries({ treasury: 50, taxRevenue: 100, governmentSpending: 80, domesticInterest: 10, externalInterest: 35 });
  assert.deepEqual(rows.map(row => row.kind), ["tax_income", "budget_spend", "interest_domestic", "interest_external"]);
  assert.deepEqual(rows.map(row => row.circulation), [-100, 80, 10, -35]);
  assert.deepEqual(rows.map(row => row.signed), [100, -80, -10, -35]);
  assert.equal(rows.at(-1).balance, 25);
});


test("confirmed local roleplay spending returns money to circulation", () => {
  assert.deepEqual(localSpendingFlow(125_000_000), {
    moneySupplyDelta: 125_000_000,
    circulation: 125_000_000,
  });
  assert.deepEqual(localSpendingFlow(-10), { moneySupplyDelta: 0, circulation: 0 });
});

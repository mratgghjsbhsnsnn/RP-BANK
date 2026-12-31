import test from "node:test";
import assert from "node:assert/strict";
import { buildCurrencyPurgeStatements } from "../src/economy/currency-purge-plan.js";

test("currency purge deletes dependents before the main currency row", () => {
  const sql = buildCurrencyPurgeStatements("ABC");
  assert.ok(sql.length >= 25);
  assert.match(sql.at(-1), /^delete from currencies where code='ABC'$/);
  assert.ok(sql.findIndex(x => x.startsWith("delete from rate_history")) < sql.length - 1);
  assert.ok(sql.findIndex(x => x.startsWith("delete from trade_chat")) < sql.findIndex(x => x.startsWith("delete from trade_deals")));
  assert.ok(sql.findIndex(x => x.startsWith("delete from trade_deals")) < sql.length - 1);
});

test("currency purge preserves cooperation history as cancelled instead of deleting it", () => {
  const sql = buildCurrencyPurgeStatements("ABC");
  assert.ok(sql.some(x => x === "update coop_proposals set status='cancelled', decided_at=datetime('now') where proposer_code='ABC' or target_code='ABC'"));
  assert.ok(!sql.some(x => x.startsWith("delete from coop_proposals")));
});

test("currency purge safely quotes a code containing a quote", () => {
  const sql = buildCurrencyPurgeStatements("A'B");
  assert.ok(sql.every(x => !x.includes("A'B")));
  assert.ok(sql.at(-1).endsWith("where code='A''B'"));
});

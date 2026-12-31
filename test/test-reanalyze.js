// v3.4.0 Fix 3: retroactive reanalysis pure logic (no D1/network).
// Run: node test-reanalyze.js
import assert from "node:assert/strict";
import { recomputeLogDelta, reanalyzeHistory, REANALYZE_MARKER_KEY } from "../src/ai/reanalyze.js";

// A historical log row where a positive 6-phase recovery policy was scored ZERO
// (old harsh caps) — economic_score=0, effect_pct=0, but proposed_effect_pct=+4.2.
const positivePolicyIssue = { id: 1, kind: "policy", policy_type: "fiscal", headline: "6-PHASE economic recovery plan", affected: ["SPR"] };
const posLog = {
  change_pct: 0,   // เดิมไม่มีผลเลย (ศูนย์)
  factors: JSON.stringify({ factors: [{
    issue_id: 1, channel: "fiscal_policy", proposed_effect_pct: 4.2, effect_pct: 0,
    economic_score: 0, weight: 0.7, label: "6-phase recovery",
  }] }),
};
const posR = recomputeLogDelta(posLog, new Map([[1, positivePolicyIssue]]));
assert.ok(posR.newChangePct > 0, `positive policy must recompute to positive delta, got ${posR.newChangePct}`);
assert.ok(posR.deltaPct > 0, `positive policy correction must be > 0, got ${posR.deltaPct}`);
assert.ok(posR.policyCount === 1, "must detect the policy factor");

// Negative policy (capital controls proclamation) scored zero -> negative correction
const negativePolicyIssue = { id: 2, kind: "policy", policy_type: "trade", headline: "capital controls + export ban" };
const negLog = {
  change_pct: 0,
  factors: JSON.stringify({ factors: [{
    issue_id: 2, channel: "capital_controls", proposed_effect_pct: -3.8, effect_pct: 0,
    economic_score: 0, weight: 0.7, label: "capital flight",
  }] }),
};
const negR = recomputeLogDelta(negLog, new Map([[2, negativePolicyIssue]]));
assert.ok(negR.deltaPct < 0, `negative policy correction must be < 0, got ${negR.deltaPct}`);

// Non-policy event (already scored normally) -> no correction
const eventIssue = { id: 3, kind: "event", headline: "earthquake" };
const eventLog = {
  change_pct: 1.2,
  factors: JSON.stringify({ factors: [{
    issue_id: 3, channel: "risk_premium", proposed_effect_pct: 3.0, effect_pct: 1.2,
    economic_score: 40, weight: 0.8, label: "quake",
  }] }),
};
const evR = recomputeLogDelta(eventLog, new Map([[3, eventIssue]]));
assert.ok(Math.abs(evR.deltaPct) < 0.01, `non-policy event must not be corrected, got ${evR.deltaPct}`);

// Idempotency: running twice must not change the computed delta (pure function)
const posR2 = recomputeLogDelta(posLog, new Map([[1, positivePolicyIssue]]));
assert.equal(posR2.deltaPct, posR.deltaPct, "recompute must be deterministic/idempotent");

// Missing / null / malformed marker metadata must not crash the command.
// This specifically covers the production failure:
// Cannot read properties of null (reading 'processed_run_ids').
async function runWithMarker(markerValue, markerExists = true) {
  const calls = [];
  const mockQ = async (sql, params = []) => {
    calls.push({ sql, params });
    if (sql.startsWith("select v from meta")) {
      return markerExists ? [{ v: markerValue }] : [];
    }
    if (sql.includes("from analysis_runs")) {
      return [{ id: 101, started_at: "2026-01-01 00:00:00", issues: "[]" }];
    }
    if (sql.includes("from analysis_log")) return [];
    throw new Error(`Unexpected SQL in test: ${sql}`);
  };
  const result = await reanalyzeHistory(mockQ, { dryRun: true });
  return { result, calls };
}

const missingMarker = await runWithMarker(undefined, false);
assert.equal(missingMarker.result.scannedRuns, 1, "missing marker should process unmarked runs");
assert.equal(missingMarker.result.dryRun, true);

for (const value of [null, "null", "[]", "\"not-an-object\"", "{broken-json"]) {
  const { result } = await runWithMarker(value);
  assert.equal(result.scannedRuns, 1, `invalid marker value ${String(value)} should safely default to empty`);
}

const existingMarker = await runWithMarker(JSON.stringify({ processed_run_ids: [101, "102"] }));
assert.equal(existingMarker.result.scannedRuns, 0, "valid marker should still skip previously processed runs");
assert.ok(existingMarker.calls[0].params.includes(REANALYZE_MARKER_KEY));

await assert.rejects(
  reanalyzeHistory(async () => { throw new Error("D1 marker read failed"); }, { dryRun: false }),
  /D1 marker read failed/,
  "marker read failure must stop processing rather than risk duplicate application",
);

console.log(`PASS reanalyze: positive delta=${posR.deltaPct.toFixed(3)}% negative=${negR.deltaPct.toFixed(3)}% event-correction=${evR.deltaPct.toFixed(3)}%`);
console.log("PASS reanalyze marker: missing, null, malformed, legacy values, and fail-closed D1 reads handled safely");

// v3.4.0 Fix 2: phased rate adjustment logic (pure, no D1/network).
// Run: node test-phasing.js
import assert from "node:assert/strict";
import { phaseCount, splitPhases, planPhase, PHASE_MIN_DELTA_PCT, PHASE_MIN, PHASE_MAX } from "../src/features/phasing.js";

// phaseCount rule: clamp(ceil(|delta|), 2, 10); below floor -> 1 (no phasing)
assert.equal(phaseCount(0.4), 1, "delta < 0.5% applies in one tick");
assert.equal(phaseCount(0.5), 2, "delta >= 0.5% phases into at least 2");
assert.equal(phaseCount(-5), 5, "user example -5% -> 5 phases");
assert.equal(phaseCount(2.3), 3, "+2.3% -> 3 phases");
assert.equal(phaseCount(1.0), 2, "1% -> 2");
assert.equal(phaseCount(50), PHASE_MAX, "large delta caps at 10 phases");
assert.equal(phaseCount(0), 1, "zero delta -> 1");

// splitPhases: uniform, last absorbs remainder, sum exactly equals total
for (const total of [-5, 2.3, 0.8, 12.7, -0.6]) {
  const n = phaseCount(total);
  const phases = splitPhases(total, n);
  assert.equal(phases.length, n, `${total}: expected ${n} phases`);
  const sum = +phases.reduce((a, b) => a + b, 0).toFixed(4);
  assert.equal(sum, +Number(total).toFixed(4), `${total}: phases must sum exactly to total, got ${sum}`);
  if (total < 0) assert.ok(phases.every(p => p <= 0), "negative total -> all phases <= 0");
  if (total > 0) assert.ok(phases.every(p => p >= 0), "positive total -> all phases >= 0");
}

// planPhase: immediate + remaining = total; remaining persists for future ticks
const p = planPhase(-5);
assert.ok(p, "-5% must be phased");
assert.equal(p.phasesTotal, 5);
assert.ok(Math.abs(p.immediatePct + p.remainingPct - (-5)) < 0.001);
assert.equal(p.phasesLeft, 4);
assert.ok(Math.abs(p.immediatePct - (-1)) < 0.001, "first phase of -5% should be ~-1%");

// small delta returns null (no phasing)
assert.equal(planPhase(0.3), null);
assert.equal(planPhase(0), null);

// mergePhase accumulates and re-plans
import { mergePhase } from "../src/features/phasing.js";
const m = mergePhase(-2, -3);
assert.ok(m && Math.abs(m.targetPct - (-5)) < 0.001, "merge -2 + -3 = -5");
assert.equal(m.phasesTotal, 5);

console.log(`PASS phasing: phaseCount/splitPhases/planPhase/mergePhase correct (floor=${PHASE_MIN_DELTA_PCT}%, range=${PHASE_MIN}-${PHASE_MAX})`);

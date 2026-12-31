// v3.4.0 Fix 2: phased (stepped) rate adjustments.
// Pure logic — no D1, no discord.js. Safe to import from standalone scripts/tests.
// Rule (documented in CHANGELOG-3.4.0.md / FIX-SUMMARY-TH.md):
//   phaseCount(deltaPct) = clamp(ceil(|deltaPct|), 2, 10)
//   A |delta| < PHASE_MIN_DELTA_PCT (0.5%) is applied in one tick (tiny moves need no phasing).
//   Sub-phases are uniform: perPhase = delta / n; the LAST phase absorbs any rounding remainder.
//   Example: target -5% -> n=5 -> phases [-1%, -1%, -1%, -1%, -1%].
//            target +2.3% -> n=3 -> phases [+0.7667%, +0.7667%, +0.7666%].
export const PHASE_MIN_DELTA_PCT = 0.5;
export const PHASE_MIN = 2;
export const PHASE_MAX = 10;

export const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, Number(x) || 0));

/** Number of sub-phases for a target total delta (percent). */
export function phaseCount(deltaPct) {
  const mag = Math.abs(Number(deltaPct) || 0);
  if (mag < PHASE_MIN_DELTA_PCT) return 1;
  return clamp(Math.ceil(mag), PHASE_MIN, PHASE_MAX);
}

/** Split a signed total delta (percent) into n uniform sub-phases; last absorbs remainder. */
export function splitPhases(deltaPct, n = phaseCount(deltaPct)) {
  const total = Number(deltaPct) || 0;
  const count = Math.max(1, Math.trunc(n) || 1);
  if (count === 1) return [Number(total.toFixed(4))];
  const base = Number((total / count).toFixed(4));
  const phases = new Array(count).fill(base);
  phases[count - 1] = Number((total - base * (count - 1)).toFixed(4));
  return phases;
}

/**
 * Given a total news delta to phase, return { immediatePct, remainingPct, phasesLeft, perPhasePct }.
 * immediatePct is the first phase (applied in the current tick); remainingPct is stored in D1.
 * Returns null when no phasing is required (|delta| < floor or delta is zero).
 */
export function planPhase(deltaPct) {
  const total = Number(deltaPct) || 0;
  if (!Number.isFinite(total) || Math.abs(total) < PHASE_MIN_DELTA_PCT) return null;
  const phases = splitPhases(total);
  const immediate = phases[0];
  const remaining = Number((total - immediate).toFixed(4));
  return {
    immediatePct: immediate,
    remainingPct: remaining,
    phasesLeft: phases.length - 1,
    perPhasePct: Number((remaining / Math.max(1, phases.length - 1)).toFixed(4)),
    phasesTotal: phases.length,
    targetPct: Number(total.toFixed(4)),
  };
}

/** Merge a new phased delta into an existing pending remainder (same currency). Re-plans the total. */
export function mergePhase(existingRemainingPct, newDeltaPct) {
  const total = Number(existingRemainingPct || 0) + Number(newDeltaPct || 0);
  return planPhase(total);
}

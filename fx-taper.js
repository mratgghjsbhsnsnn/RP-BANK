// Pure policy for the hidden overvaluation taper. Returns percent per 20-minute market tick.
// Below the soft ceiling nothing happens; above it a small downward pull grows with the log-distance from the ceiling.
// It rides on top of normal market noise (about 0.35%/tick), so it reads as ordinary fluctuation and takes many days.
export const TAPER = Object.freeze({ softCeiling: 20, k: 0.16, maxStepPct: 0.15 });

export function taperStepPct(rate, random = Math.random) {
  const r = Number(rate);
  if (!(r > TAPER.softCeiling)) return 0;
  const base = Math.min(TAPER.maxStepPct, TAPER.k * Math.log(r / TAPER.softCeiling));
  return +(base * (0.6 + 0.8 * random())).toFixed(5);   // irregular so it never looks like a fixed schedule
}

// Pure policy: diminishing returns for treaty/cooperation currency gains (percentages).
// The more treaties a country already has in the recent window, and the higher its USD-per-unit price, the less each
// new treaty adds. The curve is SOFT: it never collapses a real treaty to zero. A small floor keeps every accepted
// treaty visible, and the hidden overvaluation taper (fx-taper.js) handles the long-run balance.
export const TREATY = Object.freeze({
  windowDays: 60,       // treaties accepted within this window count toward saturation
  countDecay: 0.25,     // countFactor = 1 / (1 + countDecay * priorTreaties)
  rateHalf: 18,         // USD/unit price where the price factor is 0.5
  rateExp: 1,
  satRefPct: 3,         // accumulated treaty gain (in %) that halves the next one, for a cheap currency
  perTreatyMaxPct: 3,   // a single treaty never adds more than this
  floorPct: 0.12,       // an accepted treaty is never worth less than min(raw, floorPct)
});

const num = (v, d = 0) => Number.isFinite(Number(v)) ? Number(v) : d;

/** ~1 for tiny prices, 0.5 at rateHalf, ~0.32 at 38 USD/unit. */
export function rateFactor(rate) {
  const r = Math.max(0, num(rate));
  return 1 / (1 + Math.pow(r / TREATY.rateHalf, TREATY.rateExp));
}

/** Saturation by number of recent treaties: 1, .80, .67, .57 ... */
export function countFactor(priorCount) {
  return 1 / (1 + TREATY.countDecay * Math.max(0, Math.floor(num(priorCount))));
}

/** Smooth saturation by the % already gained from recent treaties (expensive currencies saturate sooner). */
export function saturationFactor(priorPctSum, rate) {
  const ref = Math.max(0.5, TREATY.satRefPct * rateFactor(rate) * 2);
  return 1 / (1 + Math.max(0, num(priorPctSum)) / ref);
}

/**
 * Treaty impact that should really be applied. Negative impacts pass through unchanged.
 * priorPctSum = positive treaty gains already applied inside the window.
 */
export function diminishTreatyImpact(impactPct, { rate = 1, priorCount = 0, priorPctSum = 0 } = {}) {
  const raw = num(impactPct);
  if (raw <= 0) return { pct: raw, audit: { applied: false } };
  const rf = rateFactor(rate), cf = countFactor(priorCount), sf = saturationFactor(priorPctSum, rate);
  const scaled = Math.min(raw * rf * cf * sf, TREATY.perTreatyMaxPct);
  const pct = +Math.max(scaled, Math.min(raw, TREATY.floorPct)).toFixed(3);
  return { pct, audit: { applied: true, raw: +raw.toFixed(3), rate_factor: +rf.toFixed(3), count_factor: +cf.toFixed(3), saturation: +sf.toFixed(3), prior_count: priorCount } };
}

// Pure policy: diminishing returns for treaty/cooperation currency gains. All values are percentages.
// Goal: treaties stop being a currency pump. The more treaties a country already has (recent window) and the
// higher its USD-per-unit price, the smaller each new treaty's gain, with a rolling cap on total treaty gains.
export const TREATY = Object.freeze({
  windowDays: 60,       // treaties accepted within this window count toward saturation
  countDecay: 0.45,     // countFactor = 1 / (1 + countDecay * priorTreaties)
  rateHalf: 8,          // USD/unit price where the price factor is about 0.5
  rateExp: 0.9,
  capBasePct: 4,        // max cumulative treaty gain per window for a cheap currency
  capFloorPct: 0.4,     // cap never goes below this for expensive currencies
  perTreatyMaxPct: 3,   // a single treaty never adds more than this
});

const num = (v, d = 0) => Number.isFinite(Number(v)) ? Number(v) : d;

/** 1 for tiny prices, ~0.5 at rateHalf, ~0.2 at 38 USD/unit. */
export function rateFactor(rate) {
  const r = Math.max(0, num(rate));
  return 1 / (1 + Math.pow(r / TREATY.rateHalf, TREATY.rateExp));
}

/** Saturation by number of recent treaties: 1, .69, .53, .43, .36 ... */
export function countFactor(priorCount) {
  return 1 / (1 + TREATY.countDecay * Math.max(0, Math.floor(num(priorCount))));
}

export function treatyCapPct(rate) {
  return Math.max(TREATY.capFloorPct, TREATY.capBasePct * rateFactor(rate));
}

/**
 * Returns the treaty impact that should really be applied.
 * Negative impacts pass through unchanged. priorPctSum = positive treaty gains already applied in the window.
 */
export function diminishTreatyImpact(impactPct, { rate = 1, priorCount = 0, priorPctSum = 0 } = {}) {
  const raw = num(impactPct);
  if (raw <= 0) return { pct: raw, audit: { applied: false } };
  const rf = rateFactor(rate), cf = countFactor(priorCount);
  const room = Math.max(0, treatyCapPct(rate) - Math.max(0, num(priorPctSum)));
  const scaled = raw * rf * cf;
  const pct = +Math.min(scaled, room, TREATY.perTreatyMaxPct).toFixed(3);
  return { pct, audit: { applied: true, raw, rate_factor: +rf.toFixed(3), count_factor: +cf.toFixed(3), room: +room.toFixed(3), prior_count: priorCount } };
}

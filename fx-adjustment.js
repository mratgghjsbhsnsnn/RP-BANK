// Bounded positive-FX adjustment using nominal unit price and the country's saved macro profile.
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, Number(n) || 0));
export function adjustPositiveAppreciation(changePct, currency = {}) {
  const ch = Number(changePct) || 0;
  if (ch <= 0) return { change: ch, audit: { applied: false } };
  const rate = Math.max(1e-12, Number(currency.rate) || 1);
  // A higher USD-per-unit quote gets a smaller positive percentage adjustment; log scale avoids extremes.
  const priceFactor = clamp(1 - 0.075 * Math.log10(rate), 0.78, 1.22);
  const e = currency.economyProfile || null;
  let fundamentals = 1;
  if (e) {
    const infl = Number(e.infl) || 0, growth = Number(e.growth) || 0;
    const stab = Number(e.stab) || 50;
    const debtPct = Number(e.gdp) > 0 ? (Number(e.debt_total) || 0) / Number(e.gdp) * 100 : 0;
    const reservesPct = Number(e.gdp) > 0 ? (Number(e.reserves) || 0) / Number(e.gdp) * 100 : 0;
    const rating = String(e.rating || "BBB").toUpperCase();
    const ratingScore = ({ AAA: 0.08, AA: 0.06, A: 0.04, BBB: 0.02, BB: 0, B: -0.025, CCC: -0.05, CC: -0.07, C: -0.08, D: -0.10 })[rating] ?? 0;
    const macroScore = ratingScore
      + clamp((growth - 2) * 0.006, -0.025, 0.025)
      - clamp(Math.max(0, infl - 3) * 0.003, 0, 0.045)
      + clamp((stab - 60) * 0.0007, -0.035, 0.025)
      - clamp(Math.max(0, debtPct - 60) * 0.00025, 0, 0.025)
      + clamp((reservesPct - 10) * 0.0008, -0.02, 0.02);
    fundamentals = clamp(1 + macroScore, 0.88, 1.12);
  }
  const combined = clamp(priceFactor * fundamentals, 0.72, 1.28);
  return { change: ch * combined, audit: { applied: true, price_factor: +priceFactor.toFixed(3), fundamentals_factor: +fundamentals.toFixed(3), combined: +combined.toFixed(3) } };
}

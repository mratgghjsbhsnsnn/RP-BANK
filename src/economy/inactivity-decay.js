// Pure inactivity-decay policy. All returned rates are percentages; targets are fractions.
export const MAX_DECAY = 0.55;

/** Progressive reduction per 20-minute market tick. */
export function inactivityStepPct(days, quietDays = 7) {
  if (!(days > quietDays)) return 0;
  if (days <= 30) return 0.03 + (0.5 - 0.03) * ((days - quietDays) / (30 - quietDays));
  if (days <= 60) return 0.5 + 0.5 * ((days - 30) / 30);
  return 1.0;
}

/** Cumulative target remains gradual and is capped at 55% of the original value. */
export function decayTarget(days, quietDays = 7) {
  if (days <= quietDays) return 0;
  if (days <= 30) return 0.08 * Math.pow((days - quietDays) / (30 - quietDays), 1.5);
  if (days <= 60) return 0.08 + 0.32 * ((days - 30) / 30);
  return MAX_DECAY - 0.15 * Math.exp(-(days - 60) / 30);
}

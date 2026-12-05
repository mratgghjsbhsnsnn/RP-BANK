// Pure policy helpers for the mandatory training gate.
const SNOWFLAKE_RE = /^\d{17,20}$/;
export function parseDiscordIdSet(...values) {
  return new Set(values.flatMap(value => String(value || "").split(/[\s,;]+/)).map(value => value.trim()).filter(value => SNOWFLAKE_RE.test(value)));
}
export function isTrainingBypassed(userId, adminIds, ownerIds = new Set()) {
  const id = String(userId || "");
  return !!id && (adminIds?.has?.(id) || ownerIds?.has?.(id));
}
export function requiresTraining(commandName, userId, passed, adminIds, ownerIds = new Set()) {
  if (String(commandName || "").toLowerCase() === "learn") return false;
  if (isTrainingBypassed(userId, adminIds, ownerIds)) return false;
  return passed !== true;
}

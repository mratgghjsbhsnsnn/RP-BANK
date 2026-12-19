export const ANALYSIS_INTERVAL_HOURS = 1;   // รอบวิเคราะห์จริงคือทุกต้นชั่วโมง (cron "0 * * * *" ใน index.js)
export const ANALYSIS_BATCH_SIZE = 12;
export const MAX_ACCEPTED_EVENTS_PER_CURRENCY = 12;
// At most 48 distinct accepted event incidents per round; offers sharing a global_event_id count as one incident.
export const MAX_ACCEPTED_EVENTS_PER_RUN = 48;
// A single world incident is offered to at most six eligible countries per event tick.
export const MAX_GLOBAL_EVENT_OFFERS_PER_TICK = 6;
// v3.1: the old 12 / 120 caps left most of a busy two-hour window waiting in D1 for later rounds.
// Issue extraction is now chunked, so a larger window no longer overloads a single AI request.
export const MAX_MESSAGES_PER_SOURCE = 40;
export const MAX_MESSAGES_PER_RUN = 400;
export const MAX_MESSAGE_CHARS = 4000;      // was 1000: long roleplay posts lost most of their content
export const ISSUE_CHUNK_CHARS = 14_000;    // story text per issue-extraction request

/** Stable analysis slot key in the configured local timezone (one slot per ANALYSIS_INTERVAL_HOURS). */
export function analysisSlotKey(now = new Date(), timeZone = "Asia/Bangkok") {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", hourCycle: "h23"
  }).formatToParts(now).map(part => [part.type, part.value]));
  const hour = Math.floor(Number(parts.hour) / ANALYSIS_INTERVAL_HOURS) * ANALYSIS_INTERVAL_HOURS;
  return `b:${parts.year}-${parts.month}-${parts.day}:${String(hour).padStart(2, "0")}`;
}

/** Split currency work into small, durable batches to bound each AI request. */
export function chunkCurrencies(items, size = ANALYSIS_BATCH_SIZE) {
  const width = Math.max(1, Math.trunc(Number(size) || ANALYSIS_BATCH_SIZE));
  const out = [];
  for (let i = 0; i < items.length; i += width) out.push(items.slice(i, i + width));
  return out;
}

export function remainingBatches(total, completed, size = ANALYSIS_BATCH_SIZE) {
  const totalBatches = Math.ceil(Math.max(0, Number(total) || 0) / size);
  return Math.max(0, totalBatches - Math.max(0, Number(completed) || 0));
}

/** FIFO cap per source and per round; unselected records stay in D1 for the next round. */
export function takePerKey(items, keyOf, perKey = MAX_MESSAGES_PER_SOURCE, totalMax = MAX_MESSAGES_PER_RUN) {
  const counts = new Map();
  const out = [];
  const perLimit = Math.max(1, Math.trunc(Number(perKey) || MAX_MESSAGES_PER_SOURCE));
  const totalLimit = Math.max(1, Math.trunc(Number(totalMax) || MAX_MESSAGES_PER_RUN));
  for (const item of items || []) {
    if (out.length >= totalLimit) break;
    const key = String(keyOf(item) ?? '');
    const count = counts.get(key) || 0;
    if (count >= perLimit) continue;
    counts.set(key, count + 1);
    out.push(item);
  }
  return out;
}

// ---- v3.0 urgent analysis & parallel AI ----
// Parallel AI requests per round. Scheduled rounds stay gentle on free-tier rate limits;
// urgent rounds use more workers. Both can be overridden with AI_CONCURRENCY / AI_URGENT_CONCURRENCY.
const envInt = (name, fallback, max) => {
  const n = Math.trunc(Number(process.env?.[name]));
  return Number.isFinite(n) && n >= 1 ? Math.min(max, n) : fallback;
};
export const ANALYSIS_AI_CONCURRENCY = envInt("AI_CONCURRENCY", 2, 6);
export const URGENT_AI_CONCURRENCY = envInt("AI_URGENT_CONCURRENCY", 4, 8);
export const URGENT_KEY_PREFIX = "urgent:";
export const isUrgentKey = key => String(key ?? "").startsWith(URGENT_KEY_PREFIX);
/** Unique key per urgent request: it can never collide with a finished slot. */
export const urgentKey = (now = Date.now()) => `${URGENT_KEY_PREFIX}${now}`;

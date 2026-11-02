import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { ANALYSIS_INTERVAL_HOURS, ANALYSIS_BATCH_SIZE, MAX_ACCEPTED_EVENTS_PER_CURRENCY, MAX_ACCEPTED_EVENTS_PER_RUN, MAX_MESSAGES_PER_SOURCE, MAX_MESSAGES_PER_RUN, MAX_GLOBAL_EVENT_OFFERS_PER_TICK, analysisSlotKey, chunkCurrencies, takePerKey } from "./analysis-policy.js";

const index = await readFile(new URL("./index.js", import.meta.url), "utf8");
const policy = await readFile(new URL("./analysis-policy.js", import.meta.url), "utf8");

assert.equal(ANALYSIS_INTERVAL_HOURS, 2);
assert.match(index, /const ANALYSIS_LEASE_MINUTES = 5/);
assert.match(index, /const ANALYSIS_HEARTBEAT_MS = 60_000/);
assert.match(index, /select expires_at,updated_at from system_locks where lock_key=\'analysis\'/);
assert.match(index, /await assertAnalysisLease\(\)/);
assert.equal(ANALYSIS_BATCH_SIZE, 12);
assert.equal(MAX_ACCEPTED_EVENTS_PER_CURRENCY, 12);
assert.equal(MAX_ACCEPTED_EVENTS_PER_RUN, 48);
assert.equal(MAX_MESSAGES_PER_SOURCE, 12);
assert.equal(MAX_MESSAGES_PER_RUN, 120);
assert.equal(MAX_GLOBAL_EVENT_OFFERS_PER_TICK, 6);
assert.equal(analysisSlotKey(new Date("2026-11-01T04:59:00Z"), "Asia/Bangkok"), "b:2026-11-01:10");
assert.equal(analysisSlotKey(new Date("2026-11-01T05:00:00Z"), "Asia/Bangkok"), "b:2026-11-01:12");
assert.deepEqual(chunkCurrencies(Array.from({ length: 27 }, (_, i) => i)), [
  Array.from({ length: 12 }, (_, i) => i),
  Array.from({ length: 12 }, (_, i) => i + 12),
  [24, 25, 26]
]);
assert.match(index, /cron\.schedule\("0 \*\/2 \* \* \*", ensureScheduledAnalysis/);
assert.doesNotMatch(index, /cron\.schedule\("\*\/5 \* \* \* \*"/);
assert.doesNotMatch(index, /tickVolatility|planSituation/);
assert.doesNotMatch(index, /setTimeout\(ensureScheduledAnalysis/);
assert.match(index, /datetime\('now','-120 minutes'\)/);
assert.match(index, /id<=\?[^\n]*|snapshotToId/);
assert.match(policy, /ANALYSIS_BATCH_SIZE = 12/);
assert.deepEqual(takePerKey([
  { author: "A", id: 1 }, { author: "A", id: 2 }, { author: "B", id: 3 }, { author: "A", id: 4 }
], x => x.author, 2, 3).map(x => x.id), [1, 2, 3]);
assert.equal(takePerKey(Array.from({ length: 500 }, (_, i) => ({ author: `u${i}`, id: i })), x => x.author).length, 120);
assert.match(index, /row_number\(\) over \(partition by e\.code order by e\.id\)/);
assert.match(index, /currency_position <= \?/);
assert.match(index, /markConsumedInputs\(counts, run\)/);
assert.match(index, /MAX_MESSAGES_PER_SOURCE/);
assert.match(index, /MAX_ACCEPTED_EVENTS_PER_RUN/);
assert.match(index, /const busyNow = localQueue\.active > 0 \|\| localQueue\.pending > 0 \|\| !!backlog\.leaseExpiresAt/);
assert.match(index, /cron\.schedule\("10 \*\/2 \* \* \*", tickEvents/);
assert.match(index, /ensureGlobalEventOccurrence\(analysisSlotKey\(new Date\(\), TZN\)\)/);
assert.match(index, /selectGlobalEventRecipients\(notificationReady, occurrence.id, MAX_GLOBAL_EVENT_OFFERS_PER_TICK\)/);
assert.match(index, /createOffer\(c, null, occurrence\)/);
assert.doesNotMatch(index, /setTimeout\(tickEvents,\s*90000\)/);
assert.match(index, /oldReactionParents/);
assert.match(index, /contextOnly: true/);
assert.match(index, /not exists \(select 1 from reactions r where r\.msg_id=events\.msg_id and r\.analyzed=0\)/);
assert.match(index, /status='done' and coalesce\(finished_at,started_at\) > datetime\('now','-120 minutes'\)/);
assert.match(index, /if \(r\.recoveredOnly\)/);
assert.match(index, /recovered\.noData \|\| recovered\.skipped/);
assert.match(index, /สถานะล่าสุดเกิน 2 นาที แต่ Worker ยังทำงานอยู่/);
assert.match(index, /พบรอบค้าง · รอกู้คืน ไม่ได้กำลังวิเคราะห์อยู่/);

const executeAnalysisSource = index.slice(index.indexOf("async function executeAnalysis"));
assert.ok(executeAnalysisSource.indexOf("const open =") < executeAnalysisSource.indexOf("const recent ="), "recovery must run before cooldown");
assert.doesNotMatch(index, /from "\.\/volatility\.js"/);
assert.match(index, /coalesce\(e\.decided_at,e\.created_at\)/);
assert.match(index, /update events set analyzed=1 where analyzed=0 and id in/);
const filter = await readFile(new URL("./chatfilter.js", import.meta.url), "utf8");
assert.match(filter, /r\.contextOnly \|\| valid\.has\(r\.n\)/);
assert.match(filter, /contextOnly\.map\(r => r\.n\)/);
console.log("PASS two-hour schedule, bounded per-currency queues, no duplicate manual queue, late-reaction recovery, and disabled five-minute worker");

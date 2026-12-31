import assert from "node:assert/strict";
import { GLOBAL_EVENT_LIBRARY, GLOBAL_EVENT_LIBRARY_SIZE, GLOBAL_EVENT_SEED_BATCH_SIZE, groupAcceptedGlobalEvents, sourceEventIdsForCurrency, selectGlobalEventRecipients } from "../src/features/global-event-library.js";

assert.equal(GLOBAL_EVENT_LIBRARY_SIZE, 270, "catalogue must contain 200-300 concepts");
assert.ok(GLOBAL_EVENT_SEED_BATCH_SIZE * 6 <= 100, "D1 seed statements must stay within the 100-bound-parameter limit");
assert.equal(new Set(GLOBAL_EVENT_LIBRARY.map(e => e.eventKey)).size, 270, "event keys must be unique");
assert.equal(new Set(GLOBAL_EVENT_LIBRARY.map(e => e.title)).size, 270, "event titles must be unique");
for (const e of GLOBAL_EVENT_LIBRARY) {
  assert.ok(e.title.length >= 8 && e.title.length <= 110, `title length: ${e.title}`);
  assert.ok(e.body.length >= 45 && e.body.length <= 420, `body length: ${e.title}`);
  assert.ok(Number.isFinite(e.impactMin) && Number.isFinite(e.impactMax));
  assert.ok(e.impactMin * e.impactMax > 0, `mixed impact direction: ${e.title}`);
  assert.ok(Math.min(Math.abs(e.impactMin), Math.abs(e.impactMax)) >= 1);
  assert.ok(e.impactMin >= -12 && e.impactMax <= 12);
}

const grouped = groupAcceptedGlobalEvents([
  { source_event_id: 10, global_event_id: 501, source_code: "AAA", country: "Alpha", currency_name: "A", title: "Global crisis", detail: "Shared event", impact_already_applied_pct: -2.1, accepted_at: "2026-11-01" },
  { source_event_id: 11, global_event_id: 501, source_code: "BBB", country: "Beta", currency_name: "B", title: "Global crisis", detail: "Shared event", impact_already_applied_pct: -1.7, accepted_at: "2026-11-01" },
  { source_event_id: 12, global_event_id: 502, source_code: "CCC", country: "Gamma", title: "Other", detail: "Another event", impact_already_applied_pct: 1.4 }
]);
assert.equal(grouped.length, 2, "same global ID must be grouped once");
assert.deepEqual(grouped[0].source_codes, ["AAA", "BBB"]);
assert.equal(grouped[0].accepted_sources.length, 2);
assert.equal(grouped[0].accepted_sources[1].source_event_id, 11);
assert.equal(grouped[1].global_event_id, 502);
const sourceIdsAAA = sourceEventIdsForCurrency([
  { source_event_id: 10, global_event_id: 501, source_code: "AAA" },
  { source_event_id: 11, global_event_id: 501, source_code: "BBB" },
  { source_event_id: 12, global_event_id: 502, source_code: "CCC" }
], "AAA");
assert.deepEqual([...sourceIdsAAA].sort((a, b) => a - b), [10, 11], "a source currency must suppress every copy of the same global incident");
assert.deepEqual([...sourceEventIdsForCurrency([
  { source_event_id: 10, global_event_id: 501, source_code: "AAA" },
  { source_event_id: 11, global_event_id: 501, source_code: "BBB" }
], "CCC")], [], "unrelated currencies must retain indirect event factors");
const candidates = Array.from({ length: 30 }, (_, i) => ({ code: `C${String(i).padStart(3, "0")}` }));
const recipientsA = selectGlobalEventRecipients(candidates, 7001, 6);
const recipientsARepeat = selectGlobalEventRecipients(candidates, 7001, 6);
const recipientsB = selectGlobalEventRecipients(candidates, 7002, 6);
assert.equal(recipientsA.length, 6, "global event should reach up to the configured number of countries");
assert.deepEqual(recipientsA.map(x => x.code), recipientsARepeat.map(x => x.code), "recipient selection must be stable within the same event");
assert.notDeepEqual(recipientsA.map(x => x.code), recipientsB.map(x => x.code), "a new global event should rotate recipients");
assert.equal(new Set(recipientsA.map(x => x.code)).size, 6, "recipients must not duplicate a currency");

const legacy = groupAcceptedGlobalEvents([
  { source_event_id: 1, source_code: "OLD1", title: "Legacy A" },
  { source_event_id: 2, source_code: "OLD2", title: "Legacy B" }
]);
assert.equal(legacy.length, 2, "legacy rows without a global ID must not merge");
console.log("Global event tests passed: 270 concepts, D1-safe seeding batches, unique keys, bounded impacts, shared incident grouping, source-currency duplicate suppression, rotating multi-country delivery, legacy compatibility.");

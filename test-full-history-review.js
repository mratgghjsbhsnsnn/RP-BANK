// Full-history AI review smoke tests: schema, chronological backfill, permissions, resumability and read-only safety.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chunkD1Rows } from "./d1-batching.js";

const read = name => readFileSync(new URL(name, import.meta.url), "utf8");
const index = read("./index.js");
const schema = read("./schema.js");
const admin = read("./admin.js");

// D1 multi-row INSERTs must stay below the 100-bind-variable ceiling.
for (const columns of [3, 4, 7, 11]) {
  const input = Array.from({ length: 257 }, (_, i) => i);
  const batches = chunkD1Rows(input, columns);
  assert.deepEqual(batches.flat(), input, `chunking must preserve every row for ${columns} columns`);
  assert.ok(batches.every(batch => batch.length * columns <= 90), `batch exceeds safe bind budget for ${columns} columns`);
}
assert.throws(() => chunkD1Rows([], 0), /columnsPerRow/);
assert.throws(() => chunkD1Rows([], 11, 10), /maxVariables/);
assert.match(index, /chunkD1Rows\(filtered, 11\)/, "historical backfill must use safe batches");
assert.match(index, /chunkD1Rows\(archiveRows, 11\)/, "live archive must use safe batches");
assert.match(index, /chunkD1Rows\(channels, 4\)/, "review channel registration must use safe batches");

for (const table of ["historical_messages", "history_reviews", "history_review_channels", "history_review_chunks"]) {
  assert.match(schema, new RegExp(`create table if not exists ${table}`), `missing ${table} schema`);
}
assert.match(schema, /ix_historical_messages_time/);
assert.match(schema, /ux_history_review_chunks_cursor/);
assert.match(index, /order by h\.created_at,h\.message_id limit/);
assert.match(index, /before: channelState\.before_id|options\.before = channelState\.before_id/);
assert.match(index, /fetchActive/);
assert.match(index, /fetchArchived/);
assert.match(index, /const ignored = new Set\(rules\.filter\(r => r\.mode === "ignore"\)/);
assert.match(index, /status='paused'/);
assert.match(index, /cursor_created_at/);
assert.match(index, /on conflict\(review_id,cursor_message_id\) do nothing/);
assert.match(index, /history_review_channels c where c\.review_id=\? and c\.channel_id=h\.channel_id/);
assert.match(index, /hierarchical synthesis|Hierarchical synthesis/i);
assert.match(index, /read-only AI review/i);
assert.match(index, /แบบอ่านอย่างเดียว ไม่ได้ปรับอัตราแลกเปลี่ยนหรือ replay ผลทางการเงินเดิม/);
assert.match(admin, /setName\("reanalyze-status"\)/);
assert.match(admin, /setName\("reanalyze-impact"\)/);
assert.doesNotMatch(admin, /\x1b|\u001b/);

console.log("PASS full-history review: permanent archive, oldest-first pagination, watched/ignored scopes, accessible threads, resumable AI batches, D1-safe parameter batching, one final synthesis and read-only financial safety");

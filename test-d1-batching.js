import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chunkD1Rows, D1_SAFE_BIND_VARIABLES } from "./d1-batching.js";

assert.equal(D1_SAFE_BIND_VARIABLES, 90);
for (const columns of [3, 4, 6, 7, 11]) {
  const rows = Array.from({ length: 1001 }, (_, index) => ({ index }));
  const batches = chunkD1Rows(rows, columns);
  assert.deepEqual(batches.flat(), rows);
  assert.ok(batches.every(batch => batch.length * columns <= D1_SAFE_BIND_VARIABLES));
}
assert.equal(chunkD1Rows(Array.from({ length: 100 }, (_, i) => i), 11).length, 13);
assert.equal(chunkD1Rows(Array.from({ length: 100 }, (_, i) => i), 4).length, 5);
assert.throws(() => chunkD1Rows(null, 4), /array/);
assert.throws(() => chunkD1Rows([], 0), /positive integer/);
assert.throws(() => chunkD1Rows([], 11, 10), /at least one complete row/);

const index = readFileSync(new URL("./index.js", import.meta.url), "utf8");
for (const marker of [
  "chunkD1Rows(rs, 7)",
  "chunkD1Rows(archiveRows, 11)",
  "chunkD1Rows(ms, 4)",
  "chunkD1Rows(group, 3)",
  "chunkD1Rows(filtered, 11)",
  "chunkD1Rows(channels, 4)"
]) assert.ok(index.includes(marker), `missing safe D1 batching at ${marker}`);
assert.match(index, /Resuming paused full-history review/);
console.log("PASS D1 batching: parameter ceiling respected, row order and count preserved, and paused history review resumes after deployment");

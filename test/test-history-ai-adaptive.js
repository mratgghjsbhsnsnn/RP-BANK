import assert from "node:assert/strict";
import { chunkHistoricalItems, requestHistoryAIPieceAdaptive, expandHistoryReviewDocuments } from "../src/ai/history-ai.js";

const items = Array.from({ length: 12 }, (_, i) => ({
  n: i + 1,
  text: `#${i + 1} [2026-10-29T08:00] [test] author: ${String(i + 1).repeat(1400)}`,
}));
const chunks = chunkHistoricalItems(items, 3200);
assert.ok(chunks.length > 1, "long history must be split before provider dispatch");
assert.ok(chunks.every(chunk => chunk.story.length <= 3200), "initial history prompts must stay below the configured size");
assert.deepEqual([...new Set(chunks.flatMap(chunk => [...chunk.valid]))].sort((a, b) => a - b),
  items.map(item => item.n), "all chronological message IDs must remain represented");

let attempts = 0;
const splitEvents = [];
const completed = [];
for (const chunk of chunks) {
  const results = await requestHistoryAIPieceAdaptive(chunk, async piece => {
    attempts++;
    if (piece.story.length > 1300) throw new Error("simulated provider TPM/timeout failure");
    const ids = [...piece.valid];
    return { issues: ids.map(n => ({ n })), summary: `processed ${ids.join(",")}` };
  }, { minChars: 500, onSplit: event => splitEvents.push(event) });
  completed.push(...results);
}
const processedIds = completed.flatMap(entry => entry.result.issues.map(issue => issue.n));
assert.equal(new Set(processedIds).size, items.length, "adaptive retries must process every source message");
assert.deepEqual([...new Set(processedIds)].sort((a, b) => a - b), items.map(item => item.n));
assert.ok(attempts > chunks.length, "the helper must retry smaller requests after initial failures");
assert.ok(splitEvents.length > 0, "split telemetry should be emitted for failed large requests");

// Missing providers/credentials are not prompt-size failures and must not trigger useless recursion.
{
  let calls = 0;
  await assert.rejects(() => requestHistoryAIPieceAdaptive(chunks[0], async () => {
    calls++;
    throw new Error("groq: not_configured | openrouter: not_configured | gemini: not_configured");
  }));
  assert.equal(calls, 1, "non-adaptive errors must fail without recursively splitting the same work");
}

// A single very long message is split into continuations without losing its message identity.
const longText = `#99 [2026-10-29T08:00] [test] author: ${"abcdefghij".repeat(900)}`;
const longChunks = chunkHistoricalItems([{ n: 99, text: longText }], 2400);
assert.ok(longChunks.length > 1, "single long messages must be segmented, not truncated");
assert.ok(longChunks.every(chunk => chunk.valid.has(99)));
assert.ok(longChunks.every(chunk => chunk.items.every(item => item.n === 99)));
const joinedContent = longChunks.flatMap(chunk => chunk.items).map(item => item.text).join("\n");
for (const marker of ["abcdefghij".repeat(20), "abcdefghij".repeat(100)]) assert.ok(joinedContent.includes(marker));

console.log("PASS adaptive full-history AI: pre-chunking, provider-failure splitting, message identity, and no content truncation");


// Final synthesis receives all sub-summaries and all extracted issues, including legacy long summaries.
{
  const payload = { format: "rpbank-history-batch-v1", batch_summaries: ["SUMMARY-A", "SUMMARY-B", "SUMMARY-C", "SUMMARY-D", "SUMMARY-E"] };
  const issueRows = Array.from({ length: 9 }, (_, i) => ({ headline: `ISSUE-${i + 1}`, detail: `detail-${i + 1}`, msgs: [i + 1] }));
  const docs = expandHistoryReviewDocuments([{ from_created_at: "old", to_created_at: "new",
    summary: JSON.stringify(payload), issues_json: JSON.stringify(issueRows) }]);
  for (const marker of [...payload.batch_summaries, ...issueRows.map(x => x.headline)]) {
    assert.ok(docs.some(doc => doc.includes(marker)), `final synthesis documents must preserve ${marker}`);
  }
  const longLegacy = "legacy-history-".repeat(500);
  const legacyDocs = expandHistoryReviewDocuments([{ summary: longLegacy, issues_json: "[]" }]);
  assert.ok(legacyDocs.length > 1, "legacy summaries must also be chunked rather than tail-truncated");
  assert.ok(legacyDocs.map(x => x.replace(/^.*? · สรุปเดิม:\n/, "")).join("").includes(longLegacy));
}

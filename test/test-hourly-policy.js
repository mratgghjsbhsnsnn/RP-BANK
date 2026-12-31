import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { ANALYSIS_INTERVAL_HOURS, ANALYSIS_BATCH_SIZE, MAX_ACCEPTED_EVENTS_PER_CURRENCY, MAX_ACCEPTED_EVENTS_PER_RUN, MAX_MESSAGES_PER_SOURCE, MAX_MESSAGES_PER_RUN, MAX_GLOBAL_EVENT_OFFERS_PER_TICK, analysisSlotKey, chunkCurrencies, remainingBatches, takePerKey } from "../src/ai/analysis-policy.js";

const index = await readFile(new URL("../index.js", import.meta.url), "utf8");
const filter = await readFile(new URL("../src/features/chatfilter.js", import.meta.url), "utf8");

// รอบวิเคราะห์คือทุกต้นชั่วโมง ค่าคงที่ใน analysis-policy ต้องตรงกับตารางเวลาจริงใน index.js
assert.equal(ANALYSIS_INTERVAL_HOURS, 1);
assert.match(index, /cron\.schedule\("0 \* \* \* \*", G\(ensureDaily\)/);
assert.doesNotMatch(index, /cron\.schedule\("\*\/5 \* \* \* \*"/, "ไม่มีตัวทำงานทุก 5 นาที");
assert.doesNotMatch(index, /from "\.\/volatility\.js"/);
assert.equal(analysisSlotKey(new Date("2026-11-01T04:59:00Z"), "Asia/Bangkok"), "b:2026-11-01:11");
assert.equal(analysisSlotKey(new Date("2026-11-01T05:00:00Z"), "Asia/Bangkok"), "b:2026-11-01:12");

assert.equal(ANALYSIS_BATCH_SIZE, 12);
assert.equal(MAX_ACCEPTED_EVENTS_PER_CURRENCY, 12);
assert.equal(MAX_ACCEPTED_EVENTS_PER_RUN, 48);
assert.equal(MAX_MESSAGES_PER_SOURCE, 40);
assert.equal(MAX_MESSAGES_PER_RUN, 400);
assert.equal(MAX_GLOBAL_EVENT_OFFERS_PER_TICK, 6);
assert.deepEqual(chunkCurrencies(Array.from({ length: 27 }, (_, i) => i)), [
  Array.from({ length: 12 }, (_, i) => i),
  Array.from({ length: 12 }, (_, i) => i + 12),
  [24, 25, 26]
]);
assert.equal(remainingBatches(27, 1), 2);
assert.deepEqual(takePerKey([
  { author: "A", id: 1 }, { author: "A", id: 2 }, { author: "B", id: 3 }, { author: "A", id: 4 }
], x => x.author, 2, 3).map(x => x.id), [1, 2, 3]);
assert.equal(takePerKey(Array.from({ length: 500 }, (_, i) => ({ author: `u${i}`, id: i })), x => x.author).length, 400);

// รอบที่ค้างถูกกู้คืนก่อนเริ่มรอบใหม่ และไม่ซ้ำกับรอบเดิมของวัน
const executeAnalysisSource = index.slice(index.indexOf("async function runAnalysis"));
assert.ok(executeAnalysisSource.indexOf("const open =") < executeAnalysisSource.indexOf("let run ="), "recovery must run before a new round");
assert.match(index, /if \(run && \["done", "rolledback"\]\.includes\(run\.status\)\) return \{ skipped: true \}/);
assert.match(index, /key=\?|where key=/);
// ข้อความที่ใช้ประเมินการแก้สถานการณ์แล้ว และปฏิกิริยาที่เป็นบริบทล้วน ถูกจัดการในตัวคัดกรอง
assert.match(filter, /r\.contextOnly \|\| valid\.has\(r\.n\)/);
assert.match(index, /const rem = await assessRemedies\(inp0\.kept\)/);
console.log("PASS hourly schedule: slot keys, bounded queues, one-round-at-a-time recovery");

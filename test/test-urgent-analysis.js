import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createSerialQueue } from "../src/ai/analysis-queue.js";
import { createAIFallback } from "../src/ai/ai-fallback.js";
import { isUrgentKey, urgentKey, ANALYSIS_AI_CONCURRENCY, URGENT_AI_CONCURRENCY } from "../src/ai/analysis-policy.js";

const index = await readFile(new URL("../index.js", import.meta.url), "utf8");
const lib = await readFile(new URL("../src/core/lib.js", import.meta.url), "utf8");

// ---- urgent keys ----
assert.ok(isUrgentKey(urgentKey(1)) && !isUrgentKey("b:2026-11-02:10") && !isUrgentKey("event:5"));
assert.notEqual(urgentKey(1), urgentKey(2));
assert.ok(URGENT_AI_CONCURRENCY > ANALYSIS_AI_CONCURRENCY);

// ---- priority lane: urgent runs next, never interrupts the running job ----
{
  const order = [];
  let release;
  const gate = new Promise(r => { release = r; });
  const q = createSerialQueue();
  const running = q.enqueue("slot-a", async () => { order.push("a:start"); await gate; order.push("a:end"); });
  await Promise.resolve();
  const normal = q.enqueue("slot-b", async () => { order.push("b"); });
  const normal2 = q.enqueue("slot-c", async () => { order.push("c"); });
  const urgent = q.enqueue("urgent:1", async () => { order.push("urgent"); }, { priority: true });
  assert.deepEqual(q.status().pendingKeys, ["urgent:1", "slot-b", "slot-c"]);
  assert.equal(q.positionOf("urgent:1"), 2);
  // promoting an already queued normal job to the priority lane
  q.enqueue("slot-c", async () => { throw new Error("duplicate must not run"); }, { priority: true });
  assert.deepEqual(q.status().pendingKeys, ["urgent:1", "slot-c", "slot-b"]);
  release();
  await Promise.all([running, normal, normal2, urgent]);
  assert.deepEqual(order, ["a:start", "a:end", "urgent", "c", "b"]);
}

// ---- repair round: same provider is asked once more with the rejection reason ----
const ok = body => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
const openAI = content => ok({ choices: [{ finish_reason: "stop", message: { content } }] });
const quiet = { warn() {}, error() {} };
{
  const prompts = [];
  const request = createAIFallback({
    env: { GROQ_API_KEY: "g", OPENROUTER_API_KEY: "o" }, logger: quiet,
    fetchImpl: async (url, options) => {
      const body = JSON.parse(options.body);
      prompts.push({ url, text: body.messages[0].content, effort: body.reasoning_effort, tokens: body.max_completion_tokens || body.max_tokens });
      return prompts.length === 1 ? openAI('{"items":[]}') : openAI('{"items":[1]}');
    },
  });
  const result = await request("task", { validate: v => v.items.length === 1, repair: true, effort: "low", maxTokens: 9000 });
  assert.deepEqual(result.items, [1]);
  assert.equal(prompts.length, 2);
  assert.ok(prompts.every(p => p.url.includes("groq")), "repair must stay on the same provider");
  assert.match(prompts[1].text, /ถูกระบบปฏิเสธ/);
  assert.equal(prompts[0].effort, "low");
  assert.equal(prompts[0].tokens, 9000);
}

// ---- hedged race: a slow primary no longer blocks; the first valid answer wins and the loser is aborted ----
{
  let groqAborted = false;
  const request = createAIFallback({
    env: { GROQ_API_KEY: "g", OPENROUTER_API_KEY: "o", GEMINI_API_KEY: "m" }, logger: quiet,
    fetchImpl: (url, options) => new Promise((resolve, reject) => {
      if (url.includes("groq")) {
        options.signal.addEventListener("abort", () => { groqAborted = true; reject(Object.assign(new Error("aborted"), { name: "AbortError" })); });
        return;                                   // never answers
      }
      setTimeout(() => resolve(openAI('{"ok":true}')), 5);
    }),
  });
  const started = Date.now();
  const result = await request("task", { validate: v => v.ok === true, race: true, hedgeMs: 20 });
  assert.equal(result.ok, true);
  assert.ok(Date.now() - started < 500, "race must not wait for the stuck provider");
  assert.equal(groqAborted, true, "losing request must be cancelled");
  const stats = request.stats();
  assert.equal(stats.openrouter.ok, 1);
  assert.equal(stats.groq.fail, 0, "a cancelled loser is not a provider failure");
}
// race: fast failure starts the next provider immediately (no hedge delay)
{
  const calls = [];
  const request = createAIFallback({
    env: { GROQ_API_KEY: "g", OPENROUTER_API_KEY: "o" }, logger: quiet,
    fetchImpl: async url => {
      calls.push(url);
      return url.includes("groq") ? new Response('{"error":{"message":"down"}}', { status: 503 }) : openAI('{"ok":true}');
    },
  });
  const started = Date.now();
  assert.equal((await request("task", { race: true, hedgeMs: 60_000 })).ok, true);
  assert.ok(Date.now() - started < 1000);
  assert.equal(calls.length, 2);
}
// race: every provider failing yields one consolidated error
await assert.rejects(createAIFallback({
  env: { GROQ_API_KEY: "g", OPENROUTER_API_KEY: "o" }, logger: quiet,
  fetchImpl: async () => new Response('{"error":{"message":"down"}}', { status: 503 }),
})("task", { race: true, task: "race-fail" }), /AI ทุกระบบไม่สามารถประมวลผลงานrace-failได้/);

// ---- /analyze ปัจจุบัน: เรียกทันทีโดยผู้ดูแล ไม่รอคิว ไม่ชนกับรอบที่กำลังทำงาน ----
assert.match(index, /if \(Date\.now\(\) - lastRun < 60000\) return say\("กรุณารอไม่น้อยกว่า 1 นาที/, "กันกดวิเคราะห์ซ้ำถี่เกินไป");
assert.match(index, /runAnalysis\("m:" \+ Date\.now\(\), "manual"\)/, "แต่ละคำสั่งใช้รหัสรอบของตัวเอง ไม่ชนกับรอบรายชั่วโมงที่เสร็จแล้ว");
{
  const run = index.slice(index.indexOf("async function runAnalysis(key, kind)"), index.indexOf("// หลักฐานการลงมือทำจริง"));
  assert.match(run, /if \(running\) throw new Error/, "ห้ามมีสองรอบวิเคราะห์พร้อมกัน");
  assert.ok(run.indexOf("const open =") >= 0 && run.indexOf("const open =") < run.indexOf("let run ="), "รอบที่ค้างต้องถูกกู้คืนก่อนเริ่มรอบใหม่");
  assert.match(run, /finally \{ running = false;/, "ปลดสถานะกำลังวิเคราะห์เสมอแม้เกิดข้อผิดพลาด");
}
assert.match(index, /minerals\.tick\(\)\.catch/, "ตลาดแร่ขยับตามรอบวิเคราะห์ทั้งแบบอัตโนมัติและแบบสั่งเอง");
console.log("PASS analysis: priority queue, hedged AI race, manual /analyze guard, stuck-round recovery");

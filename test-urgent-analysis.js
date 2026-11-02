import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createSerialQueue } from "./analysis-queue.js";
import { createAIFallback } from "./ai-fallback.js";
import { isUrgentKey, urgentKey, ANALYSIS_AI_CONCURRENCY, URGENT_AI_CONCURRENCY } from "./analysis-policy.js";

const index = await readFile(new URL("./index.js", import.meta.url), "utf8");
const lib = await readFile(new URL("./lib.js", import.meta.url), "utf8");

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

// ---- source-level guarantees for the /analyze rewrite ----
assert.match(index, /if \(!urgent && recent && recent\.key !== key\)/, "urgent must bypass the 2-hour cooldown");
assert.match(index, /and key not like 'urgent:%'/, "urgent rounds must not delay the next scheduled slot");
assert.match(index, /if \(!urgent \|\| recovered\.failed\) return \{ \.\.\.recovered, recoveredOnly: true/, "urgent recovers a stuck round and then continues");
assert.match(index, /priority: isUrgentKey\(key\)/);
assert.match(index, /const key = urgentKey\(\)/);
assert.match(index, /const existingUrgent = /);
assert.match(index, /i\.channel\.send/, "result must survive an expired interaction token");
assert.match(index, /setInterval\(async \(\) => \{[\s\S]{0,400}\}, 15_000\)/, "status refreshes every 15 s");
assert.doesNotMatch(index, /await sleep\(2500\)/, "fixed 2.5 s pause between batches is gone");
assert.match(index, /const pump = \(\) => \{/, "batches are requested concurrently");
assert.match(index, /if \(missing\.has\(c\.code\)\) continue;/, "partially answered batches keep their valid currencies");
assert.match(index, /acquireSystemLockWithWait\("analysis", token, ANALYSIS_LEASE_MINUTES, urgent \? 10 \* 60_000 : 30 \* 60_000, urgent\)/);
assert.match(lib, /recent_rounds_pct/);
assert.match(lib, /requestAI\(prompt, \{ json, validate, task, \.\.\.aiPacing\.opts, \.\.\.opts \}\)/);
assert.match(lib, /export const AI_OPTS_URGENT = Object\.freeze\(\{ repair: true, race: true/);
assert.match(index, /setAIMode\(urgent\)/);
assert.match(index, /setAIMode\(false\);/);
const union = await readFile(new URL("./union.js", import.meta.url), "utf8");
const chat = await readFile(new URL("./chatfilter.js", import.meta.url), "utf8");
const remedy = await readFile(new URL("./remedy.js", import.meta.url), "utf8");
assert.doesNotMatch(union + chat + remedy, /sleep\(7000\)/, "fixed 7 s pauses are gone");
assert.match(union, /pauseMs: urgent \? 0 : 2500/);
console.log("PASS urgent analysis: priority queue, cooldown bypass, hedged AI race, repair round, parallel batches, partial-credit batches, channel fallback");

import assert from "node:assert/strict";
import { createAIFallback, AI_PROVIDER_ORDER, getAIProviderOrder } from "../src/ai/ai-fallback.js";

const ok = body => new Response(JSON.stringify(body), {
  status: 200, headers: { "Content-Type": "application/json" },
});
const fail = (status, message, headers = {}) => new Response(JSON.stringify({ error: { message } }), {
  status, headers: { "Content-Type": "application/json", ...headers },
});
const openAI = content => ok({ choices: [{ finish_reason: "stop", message: { content } }] });
const gemini = text => ok({ candidates: [{ finishReason: "STOP", content: { parts: [{ text }] } }] });
const quietLogger = { warn() {}, error() {} };

assert.deepEqual(AI_PROVIDER_ORDER.map(x => x.model), [
  "openai/gpt-oss-120b",
  "openrouter/free",
  "gemini-3.8-flash",
]);
assert.deepEqual(getAIProviderOrder({ GROQ_MODEL: "openai/gpt-oss-20b", OPENROUTER_MODEL: "nvidia/nemotron-3-ultra:free" }).map(x => x.model), [
  "openai/gpt-oss-20b", "nvidia/nemotron-3-ultra:free", "gemini-3.8-flash",
]);
assert.equal(getAIProviderOrder({ OPENROUTER_MODEL: "thinkingmachines/inkling:free" })[1].model, "openrouter/free", "legacy unsupported model must not override the working free router");

// Groq HTTP failure -> OpenRouter Free Router succeeds; Gemini must not be called.
{
  const calls = [];
  const request = createAIFallback({
    env: { GROQ_API_KEY: "g", OPENROUTER_API_KEY: "o", GEMINI_API_KEY: "m" },
    logger: quietLogger,
    fetchImpl: async url => {
      calls.push(url);
      if (url.includes("groq")) return fail(503, "primary unavailable");
      if (url.includes("openrouter")) return openAI('{"ok":true}');
      return gemini('{"ok":true}');
    },
  });
  const result = await request("test", { validate: value => value.ok === true, task: "fallback test" });
  assert.equal(result.ok, true);
  assert.equal(calls.length, 2);
  assert.match(calls[1], /openrouter/);
}

// Groq TPM/413 failure must hand off to OpenRouter, and a backup timeout must then hand off to Gemini.
{
  const calls = [];
  const request = createAIFallback({
    env: { GROQ_API_KEY: "g", OPENROUTER_API_KEY: "o", GEMINI_API_KEY: "m" },
    logger: quietLogger,
    fetchImpl: async url => {
      calls.push(url);
      if (url.includes("groq")) return fail(413, "Request too large for tokens per minute; Requested 8435, limit 8000");
      if (url.includes("openrouter")) throw new DOMException("simulated backup timeout", "TimeoutError");
      return gemini('{"ok":true,"provider":"gemini"}');
    },
  });
  const result = await request("historical review", { validate: value => value.ok === true, task: "history failover" });
  assert.equal(result.provider, "gemini");
  assert.equal(calls.length, 3, "all backup providers must be attempted in configured order");
  assert.match(calls[0], /groq/);
  assert.match(calls[1], /openrouter/);
  assert.match(calls[2], /generativelanguage/);
}

// A syntactically valid but task-invalid response is a failure and advances to Gemini.
{
  const calls = [];
  const request = createAIFallback({
    env: { GROQ_API_KEY: "g", OPENROUTER_API_KEY: "o", GEMINI_API_KEY: "m" },
    logger: quietLogger,
    fetchImpl: async url => {
      calls.push(url);
      if (url.includes("groq")) return openAI('{"items":[]}');
      if (url.includes("openrouter")) return openAI('{"items":[{"wrong":true}]}');
      return gemini('{"items":[{"id":1,"ok":true}]}');
    },
  });
  const result = await request("test", {
    validate: value => Array.isArray(value.items) && value.items.length === 1 && value.items[0].ok === true,
    task: "schema test",
  });
  assert.deepEqual(result.items, [{ id: 1, ok: true }]);
  assert.equal(calls.length, 3);
}

// A broken JSON response is rejected and falls through to the next provider.
{
  const calls = [];
  const request = createAIFallback({
    env: { GROQ_API_KEY: "g", OPENROUTER_API_KEY: "o" },
    logger: quietLogger,
    fetchImpl: async url => {
      calls.push(url);
      if (url.includes("groq")) return openAI('{"unfinished":');
      return openAI('{"ok":true}');
    },
  });
  const result = await request("test", { validate: value => value.ok === true });
  assert.equal(result.ok, true);
  assert.equal(calls.length, 2);
}

// Missing earlier keys are skipped; Gemini can operate as the only configured provider.
{
  const calls = [];
  const request = createAIFallback({
    env: { GEMINI_API_KEY: "m" }, logger: quietLogger,
    fetchImpl: async url => { calls.push(url); return gemini('{"ok":true}'); },
  });
  const result = await request("test", { validate: value => value.ok === true });
  assert.equal(result.ok, true);
  assert.equal(calls.length, 1);
  assert.match(calls[0], /models\/gemini-3\.8-flash:generateContent/);
}

// A legitimate zero-change style result is a success, not a reason to fall through.
{
  let calls = 0;
  const request = createAIFallback({
    env: { GROQ_API_KEY: "g", OPENROUTER_API_KEY: "o" }, logger: quietLogger,
    fetchImpl: async () => { calls++; return openAI('{"change_pct":0,"severity":"none"}'); },
  });
  const result = await request("test", { validate: value => value.change_pct === 0 && value.severity === "none" });
  assert.equal(result.change_pct, 0);
  assert.equal(calls, 1);
}

// Request bodies use supported endpoint/model combinations; OpenRouter router does not
// assume the selected underlying free model supports response_format.
{
  const captured = [];
  const request = createAIFallback({
    env: { GROQ_API_KEY: "g", OPENROUTER_API_KEY: "o", GEMINI_API_KEY: "m" },
    logger: quietLogger,
    fetchImpl: async (url, options) => {
      const body = JSON.parse(options.body);
      captured.push({ url, headers: options.headers, body, signal: options.signal });
      if (url.includes("groq")) return fail(503, "simulate primary outage");
      if (url.includes("openrouter")) return fail(503, "simulate backup one outage");
      return gemini('{"ok":true}');
    },
  });
  await request("test", { validate: value => value.ok === true });
  assert.match(captured[0].url, /api\.groq\.com/);
  assert.equal(captured[0].body.model, "openai/gpt-oss-120b");
  assert.deepEqual(captured[0].body.response_format, { type: "json_object" });
  assert.match(captured[1].url, /openrouter\.ai\/api\/v1\/chat\/completions/);
  assert.equal(captured[1].body.model, "openrouter/free");
  assert.equal("response_format" in captured[1].body, false);
  assert.equal(captured[1].headers["X-Title"], "RP-BANK");
  assert.equal(captured[2].url, "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent");
  assert.equal(captured[2].headers["x-goog-api-key"], "m");
  assert.equal(captured[2].body.generationConfig.responseMimeType, "application/json");
  assert.ok(captured[2].signal instanceof AbortSignal);
}

// Rate limits use Retry-After and trip a per-provider circuit breaker between batches.
{
  let clock = 1_000;
  let groqCalls = 0;
  const routerCalls = [];
  const request = createAIFallback({
    env: { GROQ_API_KEY: "g", OPENROUTER_API_KEY: "o" }, logger: quietLogger,
    now: () => clock,
    fetchImpl: async url => {
      if (url.includes("groq")) {
        groqCalls++;
        return groqCalls === 1 ? fail(429, "rate limit", { "retry-after": "120" }) : openAI('{"ok":true}');
      }
      routerCalls.push(url);
      return openAI('{"ok":true}');
    },
  });
  assert.equal((await request("batch 1")).ok, true);
  assert.equal((await request("batch 2")).ok, true);
  assert.equal(groqCalls, 1, "Groq must be skipped during its cooldown");
  assert.equal(routerCalls.length, 2);
  clock += 121_000;
  assert.equal((await request("batch 3")).ok, true);
  assert.equal(groqCalls, 2, "Groq must be retried after Retry-After expires");
}


// Groq's TPD error commonly embeds a precise wait in the response body.
{
  let clock = 10_000;
  let groqCalls = 0;
  const request = createAIFallback({
    env: { GROQ_API_KEY: "g", OPENROUTER_API_KEY: "o" }, logger: quietLogger, now: () => clock,
    fetchImpl: async url => {
      if (url.includes("groq")) {
        groqCalls++;
        return groqCalls === 1
          ? fail(429, "Rate limit reached on tokens per day. Please try again in 3m12.672s.")
          : openAI('{"ok":true}');
      }
      return openAI('{"ok":true}');
    },
  });
  await request("batch 1");
  clock += 190_000;
  await request("batch 2");
  assert.equal(groqCalls, 1, "embedded TPD retry window must be respected");
  clock += 3_000;
  await request("batch 3");
  assert.equal(groqCalls, 2, "Groq should be retried after its embedded retry window");
}

// Provider model names may be overridden in Environment without changing source code.
{
  const captured = [];
  const request = createAIFallback({
    env: { GROQ_API_KEY: "g", GROQ_MODEL: "openai/gpt-oss-20b" }, logger: quietLogger,
    fetchImpl: async (_url, options) => { captured.push(JSON.parse(options.body)); return openAI('{"ok":true}'); },
  });
  await request("test");
  assert.equal(captured[0].model, "openai/gpt-oss-20b");
}

// A 413 cooldown is prompt-size-specific: one smaller adaptive-depth request may retry the same provider.
{
  let calls = 0;
  let clock = 1_000;
  const request = createAIFallback({
    env: { GROQ_API_KEY: "g" }, logger: quietLogger, now: () => clock,
    fetchImpl: async () => {
      calls++;
      return calls === 1 ? fail(413, "Request too large for tokens per minute") : openAI('{"ok":true}');
    },
  });
  await assert.rejects(() => request("large history piece", { task: "adaptive-depth-0", adaptiveDepth: 0 }), /AI ทุกระบบ/);
  assert.equal((await request("smaller history piece", { task: "adaptive-depth-1", adaptiveDepth: 1 })).ok, true);
  assert.equal(calls, 2, "smaller adaptive prompts must be allowed past their prompt-specific cooldown once per depth");

  let normalCalls = 0;
  const normalRequest = createAIFallback({
    env: { GROQ_API_KEY: "g" }, logger: quietLogger, now: () => clock,
    fetchImpl: async () => { normalCalls++; return fail(413, "Request too large for tokens per minute"); },
  });
  await assert.rejects(() => normalRequest("large request", { task: "normal-0" }), /AI ทุกระบบ/);
  await assert.rejects(() => normalRequest("ordinary request", { task: "normal cooldown" }), /AI ทุกระบบ/);
  assert.equal(normalCalls, 1, "ordinary requests must not bypass the provider cooldown");
}

// When every configured provider fails, the caller receives one consolidated error.
{
  const request = createAIFallback({
    env: { GROQ_API_KEY: "g", OPENROUTER_API_KEY: "o", GEMINI_API_KEY: "m" },
    logger: quietLogger,
    fetchImpl: async url => fail(url.includes("groq") ? 401 : 503, "denied"),
  });
  await assert.rejects(() => request("test", { task: "all-failure" }), /AI ทุกระบบไม่สามารถประมวลผลงานall-failureได้/);
}

console.log("AI failover tests passed: provider handoff, 413/TPM adaptive cooldown, JSON/schema validation, Retry-After cooldown, configurable models, and all-provider failure.");

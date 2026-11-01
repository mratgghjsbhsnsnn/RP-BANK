import assert from "node:assert/strict";
import { createAIFallback, AI_PROVIDER_ORDER } from "./ai-fallback.js";

const ok = body => new Response(JSON.stringify(body), {
  status: 200,
  headers: { "Content-Type": "application/json" },
});
const fail = (status, message) => new Response(JSON.stringify({ error: { message } }), {
  status,
  headers: { "Content-Type": "application/json" },
});
const openAI = content => ok({ choices: [{ finish_reason: "stop", message: { content } }] });
const gemini = text => ok({ candidates: [{ finishReason: "STOP", content: { parts: [{ text }] } }] });
const quietLogger = { warn() {}, error() {} };

assert.deepEqual(AI_PROVIDER_ORDER.map(x => x.model), [
  "openai/gpt-oss-120b",
  "thinkingmachines/inkling:free",
  "gemini-3.8-flash",
]);

// Groq HTTP failure -> OpenRouter succeeds; Gemini must not be called.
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
    env: { GEMINI_API_KEY: "m" },
    logger: quietLogger,
    fetchImpl: async url => { calls.push(url); return gemini('{"ok":true}'); },
  });
  const result = await request("test", { validate: value => value.ok === true });
  assert.equal(result.ok, true);
  assert.equal(calls.length, 1);
  assert.match(calls[0], /generativelanguage/);
}

// A legitimate zero-change style result is not rejected by the provider layer unless
// the caller's task validator says it is malformed.
{
  const request = createAIFallback({
    env: { GROQ_API_KEY: "g", OPENROUTER_API_KEY: "o" },
    logger: quietLogger,
    fetchImpl: async () => openAI('{"change_pct":0,"severity":"none"}'),
  });
  const result = await request("test", { validate: value => value.change_pct === 0 && value.severity === "none" });
  assert.equal(result.change_pct, 0);
}


// Verify provider-specific model IDs and request formats. Inkling Free must not
// receive response_format because the model page states it is unsupported.
{
  const captured = [];
  const request = createAIFallback({
    env: { GROQ_API_KEY: "g", OPENROUTER_API_KEY: "o", GEMINI_API_KEY: "m" },
    logger: quietLogger,
    fetchImpl: async (url, options) => {
      const body = JSON.parse(options.body);
      captured.push({ url, headers: options.headers, body });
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
  assert.equal(captured[1].body.model, "thinkingmachines/inkling:free");
  assert.equal("response_format" in captured[1].body, false);
  assert.match(captured[2].url, /models\/gemini-3\.8-flash:generateContent/);
  assert.equal(captured[2].headers["x-goog-api-key"], "m");
  assert.equal(captured[2].body.generationConfig.responseMimeType, "application/json");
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

console.log("AI fallback tests passed: provider order, HTTP failover, invalid JSON, schema failover, missing keys, valid zero result, and all-provider failure.");

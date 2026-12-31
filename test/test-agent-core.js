import test from "node:test";
import assert from "node:assert/strict";
import {
  AGENT_TOOL_DEFINITIONS, _agentCoreTest, describeAgentError, isToolUnsupportedError,
  runAgent, sanitizeProviderMessage, testAgentConnection,
} from "../src/ai/agent-core.js";
import { ADMIN_ONLY_COMMANDS, applyCommandVisibility } from "../src/discord/command-visibility.js";
import { SlashCommandBuilder } from "discord.js";

const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const noQuery = async () => [];

function walk(schema, visit, path = "") {
  if (!schema || typeof schema !== "object") return;
  visit(schema, path);
  for (const [k, v] of Object.entries(schema.properties || {})) walk(v, visit, `${path}.${k}`);
  if (schema.items) walk(schema.items, visit, `${path}[]`);
}

test("Gemini tool schemas never carry enum on non-string types (Gemini rejects the whole request)", () => {
  for (const tool of AGENT_TOOL_DEFINITIONS) {
    const converted = _agentCoreTest.toGeminiSchema(tool.function.parameters);
    walk(converted, (node, path) => {
      if (node.enum !== undefined) {
        assert.equal(node.type, "string", `${tool.function.name}${path}: enum on ${node.type}`);
        assert.ok(node.enum.every(v => typeof v === "string"), `${tool.function.name}${path}: non-string enum value`);
      }
      assert.equal(node.additionalProperties, undefined);
      assert.equal(node.minimum, undefined);
    });
  }
  const offer = AGENT_TOOL_DEFINITIONS.find(t => t.function.name === "request_cooperation_offer");
  const duration = _agentCoreTest.toGeminiSchema(offer.function.parameters).properties.duration;
  assert.match(duration.description || "", /60/);
});

test("OpenAI-style provider without tool support falls back to plain chat instead of failing", async () => {
  const bodies = [];
  const fetchImpl = async (url, options) => {
    bodies.push(JSON.parse(options.body));
    if (bodies.length === 1) return json(404, { error: { message: "No endpoints found that support tool use. Try disabling tools." } });
    return json(200, { model: "m", choices: [{ message: { content: "สวัสดี" } }] });
  };
  const result = await runAgent({ provider: "openrouter", model: "vendor/free-model:free", apiKey: "k".repeat(20), prompt: "ทักทาย", query: noQuery, userId: "1", guildId: "2", fetchImpl });
  assert.equal(result.answer, "สวัสดี");
  assert.equal(result.toolsUnavailable, true);
  assert.ok(bodies[0].tools?.length > 0);
  assert.equal(bodies[1].tools, undefined);
});

test("a 401 is not mistaken for missing tool support and surfaces the provider message", async () => {
  const fetchImpl = async () => json(401, { error: { message: "Invalid API key sk-abcdefghijklmnopqrstuvwxyz123456" } });
  await assert.rejects(
    runAgent({ provider: "groq", model: "llama-3.3-70b-versatile", apiKey: "k".repeat(20), prompt: "x", query: noQuery, userId: "1", guildId: "2", fetchImpl }),
    error => {
      assert.equal(error.status, 401);
      const text = describeAgentError(error, "Groq");
      assert.match(text, /ปฏิเสธ API Key/);
      assert.doesNotMatch(text, /sk-abcdefghijklmnopqrstuvwxyz/);
      return true;
    },
  );
});

test("a hung provider is cut off by the per-request timeout instead of blocking for minutes", async () => {
  const fetchImpl = (url, options) => new Promise((resolve, reject) => {
    options.signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
  });
  const started = Date.now();
  await assert.rejects(
    runAgent({ provider: "google", model: "gemini-2.5-flash", apiKey: "k".repeat(20), prompt: "x", query: noQuery, userId: "1", guildId: "2", fetchImpl, timeoutMs: 1200, totalTimeoutMs: 2000 }),
    error => { assert.equal(error.status, 408); assert.match(describeAgentError(error, "Google AI Studio"), /ตอบช้า/); return true; },
  );
  assert.ok(Date.now() - started < 4000, "should fail fast");
});

test("total deadline stops multi-round tool loops", async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls++;
    await new Promise(r => setTimeout(r, 700));
    return json(200, { choices: [{ message: { content: null, tool_calls: [{ id: `c${calls}`, function: { name: "get_market_overview", arguments: "{}" } }] } }] });
  };
  const started = Date.now();
  await assert.rejects(
    runAgent({ provider: "groq", model: "llama-3.3-70b-versatile", apiKey: "k".repeat(20), prompt: "x", query: noQuery, userId: "1", guildId: "2", fetchImpl, timeoutMs: 5000, totalTimeoutMs: 1800 }),
    error => error.status === 408,
  );
  assert.ok(Date.now() - started < 3500);
  assert.ok(calls <= 3);
});

test("Gemini request carries valid declarations and returns the answer", async () => {
  let sent;
  const fetchImpl = async (url, options) => {
    sent = { url, body: JSON.parse(options.body), headers: options.headers };
    return json(200, { candidates: [{ content: { role: "model", parts: [{ text: "ok" }] } }] });
  };
  const result = await runAgent({ provider: "google", model: "models/gemini-2.5-flash", apiKey: "k".repeat(20), prompt: "x", query: noQuery, userId: "1", guildId: "2", fetchImpl });
  assert.equal(result.answer, "ok");
  assert.match(sent.url, /models\/gemini-2\.5-flash:generateContent$/);
  assert.equal(sent.headers["x-goog-api-key"], "k".repeat(20));
  assert.ok(sent.body.tools[0].functionDeclarations.length >= 10);
});

test("Gemini safety block gives a clear error rather than an empty answer", async () => {
  const fetchImpl = async () => json(200, { promptFeedback: { blockReason: "SAFETY" }, candidates: [] });
  await assert.rejects(
    runAgent({ provider: "google", model: "gemini-2.5-flash", apiKey: "k".repeat(20), prompt: "x", query: noQuery, userId: "1", guildId: "2", fetchImpl }),
    error => { assert.equal(error.message, "PROVIDER_BLOCKED"); return true; },
  );
});

test("connection test reports success and failure for each protocol", async () => {
  const ok = await testAgentConnection({ provider: "groq", model: "llama-3.3-70b-versatile", apiKey: "k".repeat(20), fetchImpl: async () => json(200, { model: "llama", choices: [{ message: { content: "OK" } }] }) });
  assert.equal(ok.ok, true);
  const gem = await testAgentConnection({ provider: "google", model: "gemini-2.5-flash", apiKey: "k".repeat(20), fetchImpl: async () => json(200, { candidates: [{ content: { parts: [{ text: "OK" }] } }] }) });
  assert.equal(gem.ok, true);
  await assert.rejects(
    testAgentConnection({ provider: "google", model: "gemini-2.5-flash", apiKey: "k".repeat(20), fetchImpl: async () => json(400, { error: { message: "API key not valid. Please pass a valid API key." } }) }),
    error => { assert.equal(error.status, 400); assert.match(error.detail, /API key not valid/); return true; },
  );
});

test("HTTP 200 with an error body (OpenRouter style) is treated as an error", async () => {
  await assert.rejects(
    testAgentConnection({ provider: "openrouter", model: "vendor/model:free", apiKey: "k".repeat(20), fetchImpl: async () => json(200, { error: { code: 402, message: "Insufficient credits" } }) }),
    error => { assert.equal(error.status, 402); assert.match(describeAgentError(error, "OpenRouter"), /เครดิต/); return true; },
  );
});

test("tool-support detection and message sanitising", () => {
  assert.equal(isToolUnsupportedError({ status: 404, detail: "No endpoints found that support tool use" }), true);
  assert.equal(isToolUnsupportedError({ status: 400, detail: "Function calling is not enabled for this model" }), true);
  assert.equal(isToolUnsupportedError({ status: 401, detail: "tool" }), false);
  assert.equal(isToolUnsupportedError({ status: 429, detail: "rate limit" }), false);
  assert.doesNotMatch(sanitizeProviderMessage("bad key AIzaSyA1234567890abcdefghijklmnopqrstuv end"), /AIza/);
});

test("/rep is visible to members; only genuinely administrative commands are hidden", () => {
  assert.equal(ADMIN_ONLY_COMMANDS.includes("rep"), false);
  const built = applyCommandVisibility([
    new SlashCommandBuilder().setName("rep").setDescription("x"),
    new SlashCommandBuilder().setName("setrate").setDescription("x"),
  ], 8n).map(c => c.toJSON());
  assert.equal(built.find(c => c.name === "rep").default_member_permissions ?? null, null);
  assert.equal(built.find(c => c.name === "setrate").default_member_permissions, "8");
});

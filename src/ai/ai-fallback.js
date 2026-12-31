/**
 * Multi-provider AI failover for RP-BANK (v3.0).
 * Order: Groq -> OpenRouter Free Router -> Gemini.
 * Providers are accepted only after transport, completion, JSON and caller schema validation.
 * Temporary provider failures are cooled down so a rate-limited or unhealthy API is not
 * hammered again for every currency batch in the same analysis round.
 *
 * v3.0 additions (all opt-in per call, defaults keep the v2.9 behaviour):
 *   repair   - one same-provider retry that tells the model exactly why its JSON was rejected
 *   race     - hedged requests: if the first provider has not answered after hedgeMs (or fails),
 *              the next provider starts immediately and the first valid answer wins (urgent mode)
 *   effort   - Groq reasoning_effort (low | medium | high)
 *   maxTokens/timeoutMs/signal - per-call limits and cancellation
 * Per-provider latency/success statistics are exposed through requestAI.stats().
 */

const DEFAULTS = Object.freeze({
  groq: { model: "openai/gpt-oss-120b", timeoutMs: 50_000 },
  openrouter: { model: "openrouter/free", timeoutMs: 80_000 },
  gemini: { model: "gemini-3.8-flash", timeoutMs: 100_000 },
});
const DEFAULT_MAX_TOKENS = 12_288;

function configuredModel(env, key, fallback) {
  const value = String(env[key] || "").trim();
  // Ignore the known-broken legacy Inkling override even when it remains in host secrets.
  if (key === "OPENROUTER_MODEL" && value.toLowerCase() === "thinkingmachines/inkling:free") return fallback;
  return value && value.length <= 160 ? value : fallback;
}

export function getAIProviderOrder(env = process.env) {
  return [
    { id: "groq", model: configuredModel(env, "GROQ_MODEL", DEFAULTS.groq.model) },
    { id: "openrouter", model: configuredModel(env, "OPENROUTER_MODEL", DEFAULTS.openrouter.model) },
    { id: "gemini", model: configuredModel(env, "GEMINI_MODEL", DEFAULTS.gemini.model) },
  ];
}

const PROVIDERS = env => [
  {
    id: "groq", label: "Groq (primary)", key: e => e.GROQ_API_KEY,
    model: configuredModel(env, "GROQ_MODEL", DEFAULTS.groq.model),
    url: "https://api.groq.com/openai/v1/chat/completions", timeoutMs: DEFAULTS.groq.timeoutMs,
  },
  {
    id: "openrouter", label: "OpenRouter Free Router (backup 1)", key: e => e.OPENROUTER_API_KEY,
    model: configuredModel(env, "OPENROUTER_MODEL", DEFAULTS.openrouter.model),
    url: "https://openrouter.ai/api/v1/chat/completions", timeoutMs: DEFAULTS.openrouter.timeoutMs,
  },
  {
    id: "gemini", label: "Gemini 3.8 Flash (backup 2)", key: e => e.GEMINI_API_KEY || e.GOOGLE_API_KEY,
    model: configuredModel(env, "GEMINI_MODEL", DEFAULTS.gemini.model),
    url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(configuredModel(env, "GEMINI_MODEL", DEFAULTS.gemini.model))}:generateContent`,
    timeoutMs: DEFAULTS.gemini.timeoutMs,
  },
];

function makeSignal(timeoutMs, external) {
  const timeout = AbortSignal.timeout(timeoutMs);
  if (!external) return timeout;
  if (typeof AbortSignal.any === "function") return AbortSignal.any([timeout, external]);
  return timeout;
}

function safeText(value, max = 500) {
  if (typeof value === "string") return value.slice(0, max);
  try { return JSON.stringify(value).slice(0, max); }
  catch { return String(value).slice(0, max); }
}

function extractJSON(raw) {
  const text = String(raw ?? "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  try { return JSON.parse(text); } catch {}

  // Find the first complete JSON object/array while respecting quoted strings.
  const start = text.search(/[\[{]/);
  if (start < 0) throw new Error("response_not_json: no JSON object or array found");
  const stack = [];
  let quoted = false, escaped = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') quoted = false;
      continue;
    }
    if (ch === '"') { quoted = true; continue; }
    if (ch === "{" || ch === "[") stack.push(ch);
    else if (ch === "}" || ch === "]") {
      const open = stack.pop();
      if ((open === "{" && ch !== "}") || (open === "[" && ch !== "]")) {
        throw new Error("response_invalid_json: mismatched JSON delimiters");
      }
      if (!stack.length) {
        try { return JSON.parse(text.slice(start, i + 1)); }
        catch (error) { throw new Error("response_invalid_json: " + error.message); }
      }
    }
  }
  throw new Error("response_truncated_json: JSON was incomplete");
}

function contentFromOpenAI(payload) {
  const choice = payload?.choices?.[0];
  if (!choice) throw new Error("empty_completion: missing choices[0]");
  if (choice.finish_reason === "length") throw new Error("truncated_completion: provider reached output token limit");
  if (["content_filter", "safety"].includes(String(choice.finish_reason || "").toLowerCase())) {
    throw new Error("blocked_completion: provider safety filter blocked the response");
  }
  const content = choice.message?.content;
  const text = Array.isArray(content)
    ? content.map(part => typeof part === "string" ? part : part?.text || "").join("\n")
    : content;
  if (typeof text !== "string" || !text.trim()) throw new Error("empty_completion: provider returned no text");
  return text.trim();
}

function durationMs(text) {
  const value = String(text || "");
  const full = value.match(/(?:in|after|retry(?:ing)?\s+in)\s*((?:\d+\s*h\s*)?(?:\d+\s*m\s*)?\d+(?:\.\d+)?\s*s)/i)?.[1]
    || value.match(/(\d+\s*h\s*\d+\s*m\s*\d+(?:\.\d+)?\s*s)/i)?.[1];
  if (!full) return 0;
  const hours = Number(full.match(/(\d+(?:\.\d+)?)\s*h/i)?.[1] || 0);
  const minutes = Number(full.match(/(\d+(?:\.\d+)?)\s*m/i)?.[1] || 0);
  const seconds = Number(full.match(/(\d+(?:\.\d+)?)\s*s/i)?.[1] || 0);
  return Math.max(0, Math.round((hours * 3600 + minutes * 60 + seconds) * 1000));
}

function retryAfterMs(response, detail = "") {
  // Provider error text can carry a more accurate wait than a generic reset header
  // (for example Groq TPD errors that say "try again in 3m12s").
  const exactBodyWait = /try again in|retry(?:ing)?\s+in/i.test(detail) ? durationMs(detail) : 0;
  if (exactBodyWait) return Math.min(24 * 60 * 60_000, exactBodyWait);
  const header = response?.headers?.get?.("retry-after");
  if (header) {
    const seconds = Number(header);
    if (Number.isFinite(seconds) && seconds >= 0) return Math.min(24 * 60 * 60_000, seconds * 1000);
    const date = Date.parse(header);
    if (Number.isFinite(date)) return Math.max(0, Math.min(24 * 60 * 60_000, date - Date.now()));
  }
  const reset = response?.headers?.get?.("x-ratelimit-reset-tokens");
  const fromReset = durationMs(`in ${reset || ""}`);
  if (fromReset) return Math.min(24 * 60 * 60_000, fromReset);
  const fromBody = durationMs(detail);
  if (fromBody) return Math.min(24 * 60 * 60_000, fromBody);
  if (/per\s*day|daily|requests\s*per\s*day|tokens\s*per\s*day/i.test(detail)) return 6 * 60 * 60_000;
  return 60_000;
}

async function readErrorResponse(response) {
  const raw = await response.text().catch(() => "");
  let body = raw;
  try { body = JSON.parse(raw); } catch {}
  const detail = body?.error?.message || body?.error || body?.message || body;
  return safeText(detail, 700);
}

function httpError(provider, response, detail) {
  const error = new Error(`http_${response.status}: ${detail}`);
  error.status = response.status;
  if (response.status === 429) error.cooldownMs = retryAfterMs(response, detail);
  else if (response.status === 401 || response.status === 403 || response.status === 404) error.cooldownMs = 30 * 60_000;
  else if (response.status >= 500) error.cooldownMs = 20_000;
  error.provider = provider.id;
  return error;
}

async function callOpenAICompatible(provider, apiKey, prompt, json, env, fetchImpl, opts = {}) {
  const headers = { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` };
  if (provider.id === "openrouter") {
    if (env.SITE_URL) headers["HTTP-Referer"] = String(env.SITE_URL).slice(0, 300);
    headers["X-Title"] = "RP-BANK";
  }
  const body = provider.id === "groq"
    ? {
        model: provider.model,
        messages: [{ role: "user", content: prompt }],
        max_completion_tokens: opts.maxTokens || DEFAULT_MAX_TOKENS,
        reasoning_effort: ["low", "medium", "high"].includes(opts.effort) ? opts.effort : "medium",
        temperature: 0.2,
        ...(json ? { response_format: { type: "json_object" } } : {}),
      }
    : {
        model: provider.model,
        messages: [{ role: "user", content: prompt }],
        max_tokens: Math.min(opts.maxTokens || DEFAULT_MAX_TOKENS, 12_288),
        temperature: 0.1,
        // The Free Router selects a compatible model; strict JSON/schema validation stays local.
      };

  const response = await fetchImpl(provider.url, {
    method: "POST", headers, body: JSON.stringify(body),
    signal: makeSignal(opts.timeoutMs || provider.timeoutMs, opts.signal),
  });
  if (!response.ok) {
    const detail = await readErrorResponse(response);
    throw httpError(provider, response, detail);
  }
  const payload = await response.json().catch(error => { throw new Error(`invalid_response_json: ${error.message}`); });
  return contentFromOpenAI(payload);
}

async function callGemini(provider, apiKey, prompt, json, fetchImpl, opts = {}) {
  const response = await fetchImpl(provider.url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig: {
        maxOutputTokens: opts.maxTokens || DEFAULT_MAX_TOKENS,
        temperature: 0.1,
        ...(json ? { responseMimeType: "application/json" } : {}),
      },
    }),
    signal: makeSignal(opts.timeoutMs || provider.timeoutMs, opts.signal),
  });
  if (!response.ok) {
    const detail = await readErrorResponse(response);
    throw httpError(provider, response, detail);
  }
  const payload = await response.json().catch(error => { throw new Error(`invalid_response_json: ${error.message}`); });
  if (payload?.promptFeedback?.blockReason) throw new Error(`blocked_completion: ${payload.promptFeedback.blockReason}`);
  const candidate = payload?.candidates?.[0];
  if (!candidate) throw new Error("empty_completion: Gemini returned no candidate");
  const finish = String(candidate.finishReason || "").toUpperCase();
  if (["MAX_TOKENS", "SAFETY", "RECITATION", "BLOCKLIST", "PROHIBITED_CONTENT"].includes(finish)) {
    throw new Error(`blocked_or_truncated_completion: ${finish}`);
  }
  const parts = candidate.content?.parts || [];
  const text = parts.filter(part => !part.thought && typeof part.text === "string").map(part => part.text).join("\n").trim();
  if (!text) throw new Error("empty_completion: Gemini returned no text");
  return text;
}

function formatError(error) {
  const message = String(error?.message || error || "unknown error").replace(/\s+/g, " ").trim();
  return message.slice(0, 350);
}

function cooldownFor(error) {
  if (Number(error?.cooldownMs) > 0) return Number(error.cooldownMs);
  const name = String(error?.name || "");
  const message = String(error?.message || "");
  if (/AbortError|TimeoutError|timed?\s*out|timeout/i.test(`${name} ${message}`)) return 90_000;
  if (/network|fetch failed|ECONN|socket/i.test(message)) return 30_000;
  if (/schema_validation_error|response_(?:not|invalid|truncated)_json|empty_completion/i.test(message)) return 15_000;
  return 20_000;
}

const REPAIRABLE = /schema_validation_error|response_(?:not|invalid|truncated)_json|empty_completion|truncated_completion/i;

export function createAIFallback({ env = process.env, fetchImpl = globalThis.fetch, logger = console, now = Date.now } = {}) {
  if (typeof fetchImpl !== "function") throw new TypeError("fetch implementation is required");
  const providers = PROVIDERS(env);
  const cooldowns = new Map();
  // A 413/TPM rejection or timeout can be caused by a single oversized prompt.
  // Permit one retry at each strictly smaller adaptive depth without disabling the normal
  // cooldown for ordinary repeated requests or rate-limit failures.
  const adaptiveCooldowns = new Map();
  const stats = new Map(providers.map(p => [p.id, { ok: 0, fail: 0, emaMs: 0, lastError: "" }]));

  const note = (id, ok, ms, error = "") => {
    const s = stats.get(id);
    if (ok) { s.ok++; s.emaMs = s.emaMs ? Math.round(s.emaMs * 0.7 + ms * 0.3) : Math.round(ms); }
    else { s.fail++; s.lastError = error.slice(0, 160); }
  };

  async function callOnce(provider, apiKey, prompt, json, opts) {
    if (provider.id === "gemini") return callGemini(provider, apiKey, prompt, json, fetchImpl, opts);
    return callOpenAICompatible(provider, apiKey, prompt, json, env, fetchImpl, opts);
  }

  function parseAndValidate(raw, json, validate) {
    const result = json ? extractJSON(raw) : raw;
    if (json && typeof validate === "function") {
      let valid = false;
      try { valid = validate(result) === true; }
      catch (error) { throw new Error(`schema_validation_error: ${formatError(error)}`); }
      if (!valid) throw new Error("schema_validation_error: response did not match the required task schema");
    }
    return result;
  }

  // One provider, optionally with a single "repair" round that quotes the rejection reason.
  async function attempt(provider, apiKey, prompt, { json, validate, repair, opts }) {
    const started = now();
    try {
      const raw = await callOnce(provider, apiKey, prompt, json, opts);
      let result;
      try { result = parseAndValidate(raw, json, validate); }
      catch (error) {
        if (!repair || !json || opts.signal?.aborted || !REPAIRABLE.test(String(error?.message))) throw error;
        const fixPrompt = `${prompt}\n\n---\nคำตอบก่อนหน้าของคุณถูกระบบปฏิเสธ เพราะ: ${formatError(error)}\nตอบใหม่ทั้งหมดเป็น JSON object เดียวที่ถูกต้องตามรูปแบบที่กำหนด ครบทุกรายการ ห้ามมีข้อความอื่นนอก JSON และห้ามตัดคำตอบกลางคัน`;
        const raw2 = await callOnce(provider, apiKey, fixPrompt, json, opts);
        result = parseAndValidate(raw2, json, validate);
      }
      note(provider.id, true, now() - started);
      return result;
    } catch (error) {
      error.provider = error.provider || provider.id;
      throw error;
    }
  }

  function trip(provider, error, failures, task, adaptiveDepth = 0) {
    if (error?.aborted) return;
    const reason = formatError(error);
    const pause = cooldownFor(error);
    cooldowns.set(provider.id, now() + pause);
    const promptSpecific = Number(error?.status) === 413 ||
      /tokens per minute|request too large|prompt too large|context length|timed?\s*out|timeout|aborterror/i.test(`${error?.name || ""} ${reason}`);
    if (promptSpecific) {
      const previous = adaptiveCooldowns.get(provider.id);
      adaptiveCooldowns.set(provider.id, { eligible: true,
        lastDepth: Math.max(Number(previous?.lastDepth ?? -1), Number(adaptiveDepth) || 0) });
    } else adaptiveCooldowns.delete(provider.id);
    note(provider.id, false, 0, reason);
    failures.push(`${provider.id}: ${reason}`);
    logger.error?.(`[RP-BANK][AI] ${task}: ${provider.id}/${provider.model} failed; cooldown ${Math.ceil(pause / 1000)}s: ${reason}`);
  }

  function usableProviders(failures, adaptiveDepth = 0) {
    const list = [];
    for (const provider of providers) {
      const apiKey = provider.key(env);
      if (!apiKey) { failures.push(`${provider.id}: not_configured`); continue; }
      const until = cooldowns.get(provider.id) || 0;
      if (until > now()) {
        const adaptive = adaptiveCooldowns.get(provider.id);
        if (adaptive?.eligible && Number(adaptiveDepth) > Number(adaptive.lastDepth ?? -1)) {
          adaptive.lastDepth = Number(adaptiveDepth);
          logger.warn?.(`[RP-BANK][AI] ${provider.id}: retrying once at smaller adaptive prompt depth ${adaptiveDepth}`);
        } else {
          failures.push(`${provider.id}: cooldown ${Math.ceil((until - now()) / 1000)}s`);
          continue;
        }
      } else if (adaptiveCooldowns.has(provider.id)) {
        adaptiveCooldowns.delete(provider.id);
      }
      list.push({ provider, apiKey });
    }
    return list;
  }

  async function requestAI(prompt, { json = true, validate = null, task = "general", repair = false, race = false,
    hedgeMs = 12_000, effort = "medium", maxTokens = DEFAULT_MAX_TOKENS, timeoutMs = 0, signal = null,
    adaptiveDepth = 0 } = {}) {
    const failures = [];
    const usable = usableProviders(failures, adaptiveDepth);
    const baseOpts = { effort, maxTokens, timeoutMs, signal };

    if (race && usable.length > 1) {
      // Hedged race: the next provider starts when the previous one fails or hedgeMs elapses.
      return await new Promise((resolve, reject) => {
        const controllers = [];
        let started = 0, settled = false, finished = 0, timer = null;
        const stop = () => { settled = true; clearTimeout(timer); for (const c of controllers) c.abort(); };
        const startNext = () => {
          if (settled || started >= usable.length) return;
          const { provider, apiKey } = usable[started++];
          const ctrl = new AbortController();
          controllers.push(ctrl);
          const external = signal ? (typeof AbortSignal.any === "function" ? AbortSignal.any([ctrl.signal, signal]) : ctrl.signal) : ctrl.signal;
          attempt(provider, apiKey, prompt, { json, validate, repair, opts: { ...baseOpts, signal: external } })
            .then(result => {
              if (settled) return;
              cooldowns.delete(provider.id);
              adaptiveCooldowns.delete(provider.id);
              if (failures.length) logger.warn?.(`[RP-BANK][AI] ${task}: race winner ${provider.id}/${provider.model}; previous: ${failures.join(" | ")}`);
              stop(); resolve(result);
            })
            .catch(error => {
              if (settled) return;
              trip(provider, error, failures, task, adaptiveDepth);
              finished++;
              if (started < usable.length) startNext();
              else if (finished >= started) { stop(); reject(new Error(`AI ทุกระบบไม่สามารถประมวลผลงาน${task}ได้: ${failures.join(" | ")}`)); }
            });
          if (started < usable.length) { clearTimeout(timer); timer = setTimeout(startNext, hedgeMs); }
        };
        startNext();
      });
    }

    for (const { provider, apiKey } of usable) {
      try {
        const result = await attempt(provider, apiKey, prompt, { json, validate, repair, opts: baseOpts });
        cooldowns.delete(provider.id);
        adaptiveCooldowns.delete(provider.id);
        if (failures.length) {
          logger.warn?.(`[RP-BANK][AI] ${task}: fallback selected ${provider.id}/${provider.model}; previous: ${failures.join(" | ")}`);
        }
        return result;
      } catch (error) {
        trip(provider, error, failures, task, adaptiveDepth);
      }
    }
    throw new Error(`AI ทุกระบบไม่สามารถประมวลผลงาน${task}ได้: ${failures.join(" | ")}`);
  }

  requestAI.stats = () => Object.fromEntries([...stats].map(([id, s]) => [id, { ...s, cooldownSec: Math.max(0, Math.ceil(((cooldowns.get(id) || 0) - now()) / 1000)) }]));
  return requestAI;
}

export const AI_PROVIDER_ORDER = Object.freeze(getAIProviderOrder());

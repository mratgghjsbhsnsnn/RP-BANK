/**
 * Multi-provider AI failover for RP-BANK.
 * Order: Groq primary -> OpenRouter Inkling free -> Gemini 3.8 Flash.
 * Every provider is accepted only after transport, completion, JSON and
 * caller-supplied schema validation all succeed.
 */

const PROVIDERS = [
  {
    id: "groq",
    label: "Groq (primary)",
    key: env => env.GROQ_API_KEY,
    model: "openai/gpt-oss-120b",
    url: "https://api.groq.com/openai/v1/chat/completions",
    timeoutMs: 60_000,
  },
  {
    id: "openrouter",
    label: "OpenRouter Inkling (backup 1)",
    key: env => env.OPENROUTER_API_KEY,
    model: "thinkingmachines/inkling:free",
    url: "https://openrouter.ai/api/v1/chat/completions",
    timeoutMs: 75_000,
  },
  {
    id: "gemini",
    label: "Gemini 3.8 Flash (backup 2)",
    key: env => env.GEMINI_API_KEY || env.GOOGLE_API_KEY,
    model: "gemini-3.8-flash",
    url: "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent",
    timeoutMs: 75_000,
  },
];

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

async function readErrorResponse(response) {
  const raw = await response.text().catch(() => "");
  let body = raw;
  try { body = JSON.parse(raw); } catch {}
  const detail = body?.error?.message || body?.error || body?.message || body;
  return safeText(detail, 350);
}

async function callOpenAICompatible(provider, apiKey, prompt, json, env, fetchImpl) {
  const headers = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${apiKey}`,
  };
  if (provider.id === "openrouter") {
    if (env.SITE_URL) headers["HTTP-Referer"] = String(env.SITE_URL).slice(0, 300);
    headers["X-Title"] = "RP-BANK";
  }
  const body = provider.id === "groq"
    ? {
        model: provider.model,
        messages: [{ role: "user", content: prompt }],
        max_completion_tokens: 8192,
        reasoning_effort: "medium",
        ...(json ? { response_format: { type: "json_object" } } : {}),
      }
    : {
        model: provider.model,
        messages: [{ role: "user", content: prompt }],
        max_tokens: 8192,
        // Inkling free does not advertise response_format support; rely on prompt
        // instructions and strict local JSON/schema validation instead.
      };

  const response = await fetchImpl(provider.url, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(provider.timeoutMs),
  });
  if (!response.ok) {
    const detail = await readErrorResponse(response);
    throw new Error(`http_${response.status}: ${detail}`);
  }
  const payload = await response.json().catch(error => { throw new Error(`invalid_response_json: ${error.message}`); });
  return contentFromOpenAI(payload);
}

async function callGemini(provider, apiKey, prompt, json, fetchImpl) {
  const response = await fetchImpl(provider.url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey,
    },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig: {
        maxOutputTokens: 8192,
        temperature: 0.1,
        ...(json ? { responseMimeType: "application/json" } : {}),
      },
    }),
    signal: AbortSignal.timeout(provider.timeoutMs),
  });
  if (!response.ok) {
    const detail = await readErrorResponse(response);
    throw new Error(`http_${response.status}: ${detail}`);
  }
  const payload = await response.json().catch(error => { throw new Error(`invalid_response_json: ${error.message}`); });
  if (payload?.promptFeedback?.blockReason) {
    throw new Error(`blocked_completion: ${payload.promptFeedback.blockReason}`);
  }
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
  return message.slice(0, 260);
}

export function createAIFallback({ env = process.env, fetchImpl = globalThis.fetch, logger = console } = {}) {
  if (typeof fetchImpl !== "function") throw new TypeError("fetch implementation is required");

  return async function requestAI(prompt, { json = true, validate = null, task = "general" } = {}) {
    const failures = [];
    for (const provider of PROVIDERS) {
      const apiKey = provider.key(env);
      if (!apiKey) {
        failures.push(`${provider.id}: not_configured`);
        continue;
      }
      try {
        let raw;
        if (provider.id === "gemini") raw = await callGemini(provider, apiKey, prompt, json, fetchImpl);
        else raw = await callOpenAICompatible(provider, apiKey, prompt, json, env, fetchImpl);

        const result = json ? extractJSON(raw) : raw;
        if (json && typeof validate === "function") {
          let valid = false;
          try { valid = validate(result) === true; }
          catch (error) { throw new Error(`schema_validation_error: ${formatError(error)}`); }
          if (!valid) throw new Error("schema_validation_error: response did not match the required task schema");
        }

        if (failures.length) {
          logger.warn?.(`[RP-BANK][AI] ${task}: fallback selected ${provider.id}/${provider.model}; previous: ${failures.join(" | ")}`);
        }
        return result;
      } catch (error) {
        const reason = formatError(error);
        failures.push(`${provider.id}: ${reason}`);
        logger.error?.(`[RP-BANK][AI] ${task}: ${provider.id}/${provider.model} failed: ${reason}`);
      }
    }
    throw new Error(`AI ทุกระบบไม่สามารถประมวลผลงาน${task}ได้: ${failures.join(" | ")}`);
  };
}

export const AI_PROVIDER_ORDER = Object.freeze(PROVIDERS.map(({ id, model }) => ({ id, model })));

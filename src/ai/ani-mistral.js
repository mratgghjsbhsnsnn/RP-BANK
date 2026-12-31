// Small native Mistral Chat Completions client; no additional npm dependency required.
export function mistralAnswerText(content) {
  if (typeof content === "string") return content.trim();
  if (Array.isArray(content)) return content.map(x => x?.text || "").join("\n").trim();
  return "";
}

export async function mistralChatCompletion({
  apiKey,
  model = "mistral-large-latest",
  messages,
  timeoutMs = 30_000,
  fetchImpl = globalThis.fetch,
}) {
  if (!apiKey) throw new Error("MISTRAL_API_KEY is not configured");
  if (typeof fetchImpl !== "function") throw new Error("fetch is not available in this Node.js runtime");
  if (!Array.isArray(messages) || messages.length === 0) throw new TypeError("messages must be a non-empty array");
  const controller = new AbortController();
  const timeout = Math.max(5_000, Math.min(60_000, Number(timeoutMs) || 30_000));
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetchImpl("https://api.mistral.ai/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ model, messages, temperature: 0.25, max_tokens: 1400 }),
      signal: controller.signal,
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      const detail = payload?.message || payload?.detail || payload?.error?.message || "request failed";
      const error = new Error(`Mistral HTTP ${response.status}: ${String(detail).slice(0, 220)}`);
      error.status = response.status;
      throw error;
    }
    const content = mistralAnswerText(payload?.choices?.[0]?.message?.content);
    if (!content) throw new Error("Mistral returned an empty answer");
    return { content, model: payload?.model || model };
  } finally {
    clearTimeout(timer);
  }
}

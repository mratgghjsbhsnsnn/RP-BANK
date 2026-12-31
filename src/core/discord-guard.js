// Discord REST safety gate.
// discord.js already manages per-route buckets and its own global queue; this gate
// adds a conservative process-wide ceiling and pauses ordinary REST traffic after
// a global/Cloudflare block without throwing away queued requests.
const WINDOW_MS = 10 * 60e3;

const getHeader = (response, name) => {
  try { return response?.headers?.get?.(name) ?? null; } catch { return null; }
};

async function retryAfterMs(response) {
  const header = Number(getHeader(response, "retry-after"));
  if (Number.isFinite(header) && header > 0) return Math.ceil(header * 1000);
  try {
    const body = await response.clone().json();
    const seconds = Number(body?.retry_after);
    if (Number.isFinite(seconds) && seconds > 0) return Math.ceil(seconds * 1000);
  } catch { /* Cloudflare HTML responses do not contain JSON retry_after. */ }
  return 0;
}

function safeRoute(url) {
  try {
    return new URL(String(url)).pathname
      .replace(/\/(interactions|webhooks)\/\d+\/[^/]+/g, "/$1/:id/:token")
      .replace(/\/\d{17,20}(?=\/|$)/g, "/:id")
      .slice(0, 140);
  } catch { return "[unknown-route]"; }
}

async function isCloudflareBlockPage(response) {
  // Cloudflare restrictions can be returned as either 403 or 429 HTML.
  if (![403, 429].includes(Number(response?.status))) return false;
  const contentType = String(getHeader(response, "content-type") || "").toLowerCase();
  if (!contentType.includes("text/html")) return false;
  try {
    const body = (await response.clone().text()).slice(0, 12000).toLowerCase();
    return /sorry, you have been blocked|you are unable to access|attention required|error 1020|cloudflare|ray id/.test(body);
  } catch { return false; }
}

export function createDiscordGuard(send, {
  maxInvalid = 500,
  requestsPerSecond = 15,
  cloudflarePauseMs = 5 * 60e3,
  now = Date.now,
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
  log = console.warn,
} = {}) {
  let pausedUntil = 0;
  let invalid = [];
  let queueTail = Promise.resolve();
  let nextRequestAt = 0;
  let cloudflareStrikes = 0;
  let lastInvalidLogAt = 0;
  const spacingMs = Math.ceil(1000 / Math.max(1, requestsPerSecond));

  const pause = (ms, why) => {
    const until = now() + Math.max(0, ms);
    if (until <= pausedUntil) return;
    pausedUntil = until;
    log(`[discord-guard] พัก REST request ${Math.ceil(ms / 1000)} วินาที: ${why}`);
  };

  // Serialize the gate so a backlog cannot all wake up and hit Discord together.
  // Interaction callbacks bypass this extra gate because Discord requires a fast ACK;
  // Discord's own REST manager still handles their endpoint behavior.
  async function waitForPermit(interaction) {
    if (interaction) return;
    let release;
    const previous = queueTail;
    queueTail = new Promise(resolve => { release = resolve; });
    await previous;
    try {
      const wait = Math.max(pausedUntil - now(), nextRequestAt - now(), 0);
      if (wait > 0) await sleep(wait);
      nextRequestAt = now() + spacingMs;
    } finally {
      release();
    }
  }

  async function request(url, init) {
    const urlText = String(url);
    const interaction = /\/(interactions|webhooks)\//.test(urlText);
    await waitForPermit(interaction);

    const response = await send(url, init);
    const status = Number(response?.status || 0);
    const scope = String(getHeader(response, "x-ratelimit-scope") || "").toLowerCase();
    const shared429 = status === 429 && scope === "shared";
    const cloudflareBlock = await isCloudflareBlockPage(response);
    if (cloudflareBlock) cloudflareStrikes++;
    const cloudflareCooldown = cloudflareBlock
      ? Math.min(30 * 60e3, cloudflarePauseMs * (2 ** Math.min(cloudflareStrikes - 1, 2)))
      : 0;

    if ([401, 403, 429].includes(status) && !shared429) {
      invalid = invalid.filter(time => time > now() - WINDOW_MS);
      invalid.push(now());
      if (now() - lastInvalidLogAt >= 30_000 || status === 429 || status === 401) {
        lastInvalidLogAt = now();
        const method = String(init?.method || "GET").toUpperCase();
        log(`[discord-guard] HTTP ${status} ${method} ${safeRoute(urlText)} scope=${scope || "none"} bucket=${getHeader(response, "x-ratelimit-bucket") || "-"} retry-after=${getHeader(response, "retry-after") || "-"} invalid=${invalid.length}/${maxInvalid} ใน 10 นาที`);
      }
      if (status === 401 && !interaction) {
        pause(WINDOW_MS, "401 จาก Discord REST: ตรวจสอบ DISCORD_TOKEN และ Authorization");
      }
      if (invalid.length >= maxInvalid) {
        pause(WINDOW_MS, `invalid requests ${invalid.length}/${maxInvalid} ใน 10 นาที`);
      }
    }

    if (status === 429 && !shared429) {
      const retryMs = await retryAfterMs(response);
      const global = scope === "global" || String(getHeader(response, "x-ratelimit-global") || "").toLowerCase() === "true";
      if (global || !scope) {
        const fallback = !scope
          ? Math.min(30 * 60e3, cloudflarePauseMs * (2 ** Math.min(cloudflareStrikes, 2)))
          : 60e3;
        const waitMs = cloudflareBlock ? Math.max(retryMs, cloudflareCooldown) : (retryMs || fallback);
        log(`[discord-guard] 429 ${String(init?.method || "GET").toUpperCase()} ${safeRoute(urlText)} scope=${scope || "none"} global=${global} retry-after=${getHeader(response, "retry-after") || "-"} cf-ray=${getHeader(response, "cf-ray") || "-"}`);
        pause(waitMs, cloudflareBlock ? "Cloudflare HTML block page detected" : (global ? "global 429" : "429 without rate-limit scope (possible Cloudflare block)"));
      }
      // A route/user 429 is returned unchanged so discord.js can use its bucket headers
      // and retry_after value in the normal route queue.
    }

    if (cloudflareBlock) {
      log(`[discord-guard] Cloudflare block page HTTP ${status} ${String(init?.method || "GET").toUpperCase()} ${safeRoute(urlText)} cf-ray=${getHeader(response, "cf-ray") || "-"}`);
      if (status !== 429 || shared429) pause(cloudflareCooldown, "Cloudflare HTML block page detected");
    }

    if (status >= 200 && status < 400) cloudflareStrikes = 0;
    return response;
  }

  return {
    request,
    pausedMs: () => Math.max(0, pausedUntil - now()),
    invalidCount: () => {
      invalid = invalid.filter(time => time > now() - WINDOW_MS);
      return invalid.length;
    },
  };
}

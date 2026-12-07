// KLIPY GIF / animated sticker provider.
// Server-side API calls are disabled until KLIPY explicitly approves this integration.
import { createHash } from "node:crypto";

const API_BASE = "https://api.klipy.com/api/v1";
const API_TIMEOUT_MS = 9000;
const MAX_QUERY_LENGTH = 100;

const cleanQuery = value => String(value || "")
  .replace(/[\[\]<>`\r\n\t]+/g, " ")
  .replace(/\s{2,}/g, " ")
  .trim()
  .slice(0, MAX_QUERY_LENGTH);

export function isKlipyEnabled(env = process.env) {
  return Boolean(
    String(env.KLIPY_APP_KEY || "").trim() &&
    String(env.KLIPY_SERVER_SIDE_APPROVED || "").trim().toLowerCase() === "true"
  );
}

export function getKlipyStatus(env = process.env) {
  const hasKey = Boolean(String(env.KLIPY_APP_KEY || "").trim());
  const approved = String(env.KLIPY_SERVER_SIDE_APPROVED || "").trim().toLowerCase() === "true";
  return {
    enabled: hasKey && approved,
    hasKey,
    approved,
    reason: !hasKey ? "missing_app_key" : !approved ? "server_side_approval_required" : null,
  };
}

function anonymousCustomerId(userId, secret = process.env.KLIPY_APP_KEY || "") {
  // Stable, non-reversible identifier. Never transmit a raw Discord user ID to KLIPY.
  return createHash("sha256").update(`${secret}:${String(userId || "anonymous")}`).digest("hex").slice(0, 32);
}

function isProviderMediaUrl(value) {
  if (typeof value !== "string" || !value.startsWith("https://")) return false;
  try {
    const hostname = new URL(value).hostname.toLowerCase();
    return hostname === "klipy.com" || hostname.endsWith(".klipy.com") || hostname === "klipy.co" || hostname.endsWith(".klipy.co");
  } catch {
    return false;
  }
}

function mediaUrlFromItem(item) {
  const file = item?.file || {};
  const candidates = [
    file?.hd?.gif?.url,
    file?.sd?.gif?.url,
    file?.gif?.url,
    typeof file?.gif === "string" ? file.gif : null,
    file?.hd?.webp?.url,
    file?.sd?.webp?.url,
    file?.webp?.url,
    typeof file?.webp === "string" ? file.webp : null,
  ];
  return candidates.find(isProviderMediaUrl) || null;
}

function extractItems(payload) {
  const root = payload?.data;
  const items = Array.isArray(root) ? root : Array.isArray(root?.data) ? root.data : Array.isArray(payload?.data?.items) ? payload.data.items : [];
  return items
    .filter(item => item && item.type !== "ad")
    .map(item => ({
      id: String(item.id ?? ""),
      slug: String(item.slug || item.id || ""),
      title: String(item.title || item.slug || "KLIPY media").slice(0, 100),
      url: mediaUrlFromItem(item),
    }))
    .filter(item => item.url && item.slug);
}

async function fetchJson(url, options = {}, fetchImpl = globalThis.fetch) {
  if (typeof fetchImpl !== "function") throw new Error("fetch is unavailable in this Node.js runtime");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), API_TIMEOUT_MS);
  try {
    const response = await fetchImpl(url, { ...options, signal: controller.signal });
    let payload;
    try { payload = await response.json(); }
    catch { throw new Error("KLIPY returned invalid JSON"); }
    if (!response.ok || payload?.result === false) {
      const code = response.status || "provider_error";
      throw new Error(`KLIPY API request failed (${code})`);
    }
    return payload;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Search KLIPY's real media library. This function intentionally performs no
 * local caching and uses media URLs exactly as returned by KLIPY.
 * Requires prior written approval for server-side API requests.
 */
export async function searchKlipyMedia({
  query,
  kind = "gifs",
  userId = null,
  recentSlugs = [],
  env = process.env,
  fetchImpl = globalThis.fetch,
} = {}) {
  const status = getKlipyStatus(env);
  if (!status.enabled) return null;
  if (kind !== "gifs" && kind !== "stickers") throw new TypeError("Unsupported KLIPY media type");
  const q = cleanQuery(query);
  if (!q) return null;

  const appKey = String(env.KLIPY_APP_KEY).trim();
  const customerId = anonymousCustomerId(userId, appKey);
  const url = new URL(`${API_BASE}/${encodeURIComponent(appKey)}/${kind}/search`);
  url.searchParams.set("page", "1");
  url.searchParams.set("per_page", "24");
  url.searchParams.set("q", q);
  url.searchParams.set("customer_id", customerId);
  url.searchParams.set("locale", "th");
  const filterValue = String(env.KLIPY_CONTENT_FILTER || "high").trim().toLowerCase();
  url.searchParams.set("content_filter", ["off", "low", "medium", "high"].includes(filterValue) ? filterValue : "high");
  url.searchParams.set("format_filter", "gif");

  const payload = await fetchJson(url.toString(), { headers: { accept: "application/json" } }, fetchImpl);
  const items = extractItems(payload);
  if (!items.length) return null;
  const recent = new Set((Array.isArray(recentSlugs) ? recentSlugs : []).map(String));
  return items.find(item => !recent.has(item.slug)) || items[0];
}

/** Register a successful share for KLIPY search relevance analytics. */
export async function registerKlipyShare({
  slug,
  query,
  userId = null,
  kind = "gifs",
  env = process.env,
  fetchImpl = globalThis.fetch,
} = {}) {
  if (!isKlipyEnabled(env) || !slug) return false;
  if (kind !== "gifs" && kind !== "stickers") return false;
  const appKey = String(env.KLIPY_APP_KEY).trim();
  const customerId = anonymousCustomerId(userId, appKey);
  const url = `${API_BASE}/${encodeURIComponent(appKey)}/${kind}/share/${encodeURIComponent(String(slug))}`;
  try {
    await fetchJson(url, {
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify({ customer_id: customerId, q: cleanQuery(query) }),
    }, fetchImpl);
    return true;
  } catch {
    return false;
  }
}

export const _klipyMediaTest = { cleanQuery, anonymousCustomerId, isProviderMediaUrl, mediaUrlFromItem, extractItems, API_BASE };

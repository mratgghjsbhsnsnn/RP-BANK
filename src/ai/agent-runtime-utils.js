// Pure helpers shared by the persistent Personal Agent worker and its tests.
export function localParts(ms, tz = "Asia/Bangkok") {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return { year: +p.year, month: +p.month, day: +p.day, hour: +p.hour, minute: +p.minute, second: +p.second };
}
export function tzOffsetMs(ms, tz = "Asia/Bangkok") {
  const p = localParts(ms, tz);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
}
export function localToUtc(y, m, d, hh, mm, tz = "Asia/Bangkok") {
  const nominal = Date.UTC(y, m - 1, d, hh, mm, 0);
  let guess = nominal;
  for (let i = 0; i < 3; i++) guess = nominal - tzOffsetMs(guess, tz);
  return guess;
}
export function nextRoutineRun(localTime, afterMs = Date.now(), tz = "Asia/Bangkok") {
  const match = String(localTime || "").match(/^(\d{2}):(\d{2})$/);
  if (!match || +match[1] > 23 || +match[2] > 59) throw new Error("ROUTINE_TIME_INVALID");
  const p = localParts(afterMs, tz);
  let date = new Date(Date.UTC(p.year, p.month - 1, p.day));
  let candidate = localToUtc(p.year, p.month, p.day, +match[1], +match[2], tz);
  if (candidate <= afterMs) {
    date = new Date(date.getTime() + 86400_000);
    candidate = localToUtc(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate(), +match[1], +match[2], tz);
  }
  return candidate;
}
export function localDateKey(ms, tz = "Asia/Bangkok") {
  const p = localParts(ms, tz);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}
export function parseNewsRss(xml, limit = 5) {
  const decode = value => String(value || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]*>/g, " ")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Math.min(0x10ffff, Number(n))))
    .replace(/&#x([\da-f]+);/gi, (_, n) => String.fromCodePoint(Math.min(0x10ffff, parseInt(n, 16))))
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'")
    .replace(/\s+/g, " ").trim();
  const items = [...String(xml || "").matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)].slice(0, Math.max(1, Math.min(10, limit)));
  return items.map(([_, body]) => {
    const field = tag => decode(body.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, "i"))?.[1] || "");
    const title = field("title"), link = field("link"), pubDate = field("pubDate"), description = field("description"), source = field("source");
    return { title: title.slice(0, 240), link: /^https:\/\//i.test(link) ? link : "", published_at: pubDate.slice(0, 80), source: source.slice(0, 100), description: description.slice(0, 500) };
  }).filter(x => x.title && x.link);
}
export function jaccardText(a, b) {
  const tokenize = value => {
    const normalized = String(value || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    const terms = normalized.split(/\s+/).filter(Boolean);
    const grams = new Set();
    for (const term of terms) {
      const chars = Array.from(term);
      if (chars.length < 3) { if (chars.length) grams.add(chars.join("")); continue; }
      for (let i = 0; i <= chars.length - 3; i++) grams.add(chars.slice(i, i + 3).join(""));
    }
    for (const term of terms) if (term.length >= 4 && term.length <= 40) grams.add(term);
    return grams;
  };
  const A = tokenize(a), B = tokenize(b);
  if (!A.size || !B.size) return 0;
  let overlap = 0; for (const item of A) if (B.has(item)) overlap++;
  return overlap / (A.size + B.size - overlap);
}

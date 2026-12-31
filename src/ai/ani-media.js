// Natural chat media for Ani: server emoji/stickers plus live KLIPY search directives.
const guildCache = new Map();
const CACHE_TTL_MS = 10 * 60 * 1000;
const safeMeta = (value, maxLength) => String(value || "").replace(/[\r\n\t]+/g, " ").replace(/\s{2,}/g, " ").trim().slice(0, maxLength);
const EMPTY = Object.freeze({ emojis: [], stickers: [], prompt: "", stickerIds: new Set(), emojiById: new Map(), emojiByName: new Map() });

async function readGuildCollection(manager) {
  if (!manager) return [];
  try {
    const fetched = await manager.fetch();
    return [...(fetched?.values?.() || [])];
  } catch {
    return [...(manager.cache?.values?.() || [])];
  }
}

export async function getGuildMedia(guild) {
  if (!guild?.id) return EMPTY;
  const cached = guildCache.get(guild.id);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.value;

  const [emojiList, stickerList] = await Promise.all([
    readGuildCollection(guild.emojis),
    readGuildCollection(guild.stickers),
  ]);

  const emojis = emojiList
    .filter(e => e?.id && e?.name && e.available !== false)
    .slice(0, 50)
    .map(e => ({ id: String(e.id), name: String(e.name), markup: typeof e.toString === "function" ? e.toString() : `<${e.animated ? "a" : ""}:${e.name}:${e.id}>` }));

  const stickers = stickerList
    .filter(s => s?.id && s?.name && s.available !== false)
    .slice(0, 80)
    .map(s => ({
      id: String(s.id),
      name: safeMeta(s.name, 64),
      description: safeMeta(s.description, 100),
      tags: safeMeta(s.tags, 100),
      format: s.format || null,
    }));

  const emojiById = new Map(emojis.map(e => [e.id, e]));
  const emojiByName = new Map(emojis.map(e => [e.name.toLowerCase(), e]));
  const stickerIds = new Set(stickers.map(s => s.id));
  const emojiPrompt = emojis.length
    ? `อีโมจิเฉพาะของเซิร์ฟเวอร์ที่ใช้ได้ (ใช้ markup ตามตัวอย่างเท่านั้น):\n${emojis.slice(0, 32).map(e => `- ${e.name}: ${e.markup}`).join("\n")}`
    : "เซิร์ฟเวอร์นี้ไม่มีอีโมจิเฉพาะที่อ่านได้ ใช้อีโมจิมาตรฐานของ Unicode ได้ตามเหมาะสม";
  const stickerPrompt = stickers.length
    ? `สติกเกอร์ของเซิร์ฟเวอร์ที่ส่งได้ (เลือกได้เฉพาะ ID เหล่านี้):\n${stickers.slice(0, 50).map(s => `- id=${s.id}; name=${s.name}; description=${s.description}; tags=${s.tags}`).join("\n")}`
    : "เซิร์ฟเวอร์นี้ไม่มีสติกเกอร์ที่บอตอ่านได้ จึงห้ามเลือกสติกเกอร์เซิร์ฟเวอร์";
  const gifPrompt = "GIF/สติกเกอร์เคลื่อนไหวจากผู้ให้บริการภายนอกจะใช้ได้เมื่อผู้ดูแลเปิดการเชื่อมต่อ KLIPY ที่ได้รับอนุมัติแล้วเท่านั้น หากยังไม่พร้อม ให้เลือกเฉพาะสติกเกอร์ของเซิร์ฟเวอร์หรืออีโมจิ";

  const value = {
    emojis,
    stickers,
    stickerIds,
    emojiById,
    emojiByName,
    prompt: [emojiPrompt, stickerPrompt, gifPrompt].join("\n\n"),
  };
  guildCache.set(guild.id, { at: Date.now(), value });
  return value;
}

export function parseAniMediaResponse(rawText, media = EMPTY) {
  let text = String(rawText || "");
  let stickerId = null;
  let gif = null;
  let klipySticker = null;

  const stickerMatches = [...text.matchAll(/\[\[ANI_STICKER:(\d{5,24})\]\]/g)];
  for (const match of stickerMatches) {
    if (!stickerId && media.stickerIds?.has(match[1])) stickerId = match[1];
  }
  const gifMatches = [...text.matchAll(/\[\[ANI_GIF:([^\]\r\n]{1,120})\]\]/gi)];
  for (const match of gifMatches) {
    const candidate = match[1].replace(/[\[\]<>`]+/g, " ").replace(/\s{2,}/g, " ").trim().slice(0, 100);
    if (!gif && candidate) gif = candidate;
  }
  const klipyStickerMatches = [...text.matchAll(/\[\[ANI_KLIPY_STICKER:([^\]\r\n]{1,120})\]\]/gi)];
  for (const match of klipyStickerMatches) {
    const candidate = match[1].replace(/[\[\]<>`]+/g, " ").replace(/\s{2,}/g, " ").trim().slice(0, 100);
    if (!klipySticker && candidate) klipySticker = candidate;
  }

  // Internal directives must never leak into the visible message, including invalid IDs.
  text = text
    .replace(/\[\[ANI_STICKER:[^\]]*\]\]/g, "")
    .replace(/\[\[ANI_KLIPY_STICKER:[^\]]*\]\]/gi, "")
    .replace(/\[\[ANI_GIF:[^\]]*\]\]/gi, "");

  // Keep custom emoji limited to this server; map :shortcode: to the real server emoji.
  text = text.replace(/<a?:([A-Za-z0-9_]{2,32}):(\d{5,24})>/g, (full, _name, id) => media.emojiById?.has(id) ? full : "");
  text = text.replace(/:([A-Za-z0-9_]{2,32}):/g, (full, name) => media.emojiByName?.get(name.toLowerCase())?.markup || full);
  text = text.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();

  return { text, stickerId, gif, klipySticker };
}


export const _aniMediaTest = { readGuildCollection, CACHE_TTL_MS };

import http from "http";
import crypto from "crypto";
import cron from "node-cron";
import { Client, GatewayIntentBits, Events, MessageFlags, ChannelType, EmbedBuilder,
  ActionRowBuilder, ButtonBuilder, ButtonStyle, SlashCommandBuilder, PermissionFlagsBits, Partials } from "discord.js";

const E = process.env;
const ADMIN = PermissionFlagsBits.Administrator;
const eph = { flags: MessageFlags.Ephemeral };
const FX = "https://api.frankfurter.dev/v2";
const EVENT_DAYS = Number(E.EVENT_DAYS) || 10;   // ช่วงโดยเฉลี่ยระหว่างเหตุการณ์อัตโนมัติต่อสกุล
const ALERT_PCT = Number(E.ALERT_PCT) || 8;      // ค่าเงินเปลี่ยนเกินกี่ % ให้ DM เตือนเจ้าของ
const CONTRACT_VERSION = "2.1";
const COL = { up: 0x137333, down: 0xc5221f, blue: 0x1a73e8, gray: 0x5f6368, gold: 0xf9ab00 };

const sleep = ms => new Promise(r => setTimeout(r, ms));
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const fmt = n => Number(n).toLocaleString("en-US", { maximumSignificantDigits: 6 });
const p8 = x => Number(x.toPrecision(8));
const rd = x => Number(Number(x).toPrecision(5));
const pct = (a, b) => (b ? (a / b - 1) * 100 : 0);
const sgn = p => `${p >= 0 ? "+" : ""}${p.toFixed(2)}%`;
const arrow = p => (p >= 0 ? "▲" : "▼");
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Bangkok" });
const sq = s => "'" + String(s).replace(/\s+/g, " ").replace(/'/g, "''") + "'";
const sqlTime = ms => new Date(ms).toISOString().slice(0, 19).replace("T", " ");
const unix = s => Math.floor(Date.parse(String(s).replace(" ", "T") + "Z") / 1000);
const foot = () => ({ text: "AWB · Anijin World Bank" });
const rows = j => Array.isArray(j)
  ? j.map(r => ({ d: r.date, v: +r.rate }))
  : Object.entries(j.rates || {}).map(([d, o]) => ({ d, v: +(typeof o === "object" ? Object.values(o)[0] : o) }));

// ================= สัญญาการเข้าร่วมระบบเศรษฐกิจโรลเพลย์ =================
const CONTRACT_TEXT = `**ข้อตกลงการเข้าร่วมระบบเศรษฐกิจและการรับรองผลทางโรลเพลย์ · Anijin World Bank (AWB) · ฉบับ 2.1**

**ข้อ 1 — วัตถุประสงค์และขอบเขต**
ผู้ลงนามเข้าร่วมระบบเศรษฐกิจของโลกโรลเพลย์ AWB และยอมรับให้ข้อมูลสถานการณ์ที่อยู่ในขอบเขตการติดตาม อัตราแลกเปลี่ยน ประวัติการเปลี่ยนแปลง และรายงานของระบบเป็นข้อมูลอ้างอิงภายในเนื้อเรื่องที่เกี่ยวข้องเท่านั้น ข้อตกลงนี้ไม่มีผลสร้างเงินตราหรือข้อผูกพันทางกฎหมายในโลกแห่งความเป็นจริง

**ข้อ 2 — การยอมรับผลทางเศรษฐกิจในเนื้อเรื่อง**
ผู้ลงนามยอมรับล่วงหน้าว่าสถานะและผลทางเศรษฐกิจที่ระบบประเมินตามหลักเกณฑ์ร่วมกันอาจเปลี่ยนแปลงได้ตามข้อมูลและสถานการณ์ที่เกี่ยวข้อง ผลดังกล่าวมีผลในระบบโรลเพลย์ตามเวลาที่บันทึก โดยไม่ต้องขออนุมัติเป็นรายเหตุการณ์ซ้ำอีก

**ข้อ 3 — หลักฐานและการให้น้ำหนัก**
ระบบอาจพิจารณาข้อความจากช่องที่ผู้ดูแลกำหนด สถานการณ์ที่ยังดำเนินอยู่ ประวัติเดิม แหล่งที่มา ความน่าเชื่อถือ ความเฉพาะเจาะจง ความสอดคล้องระหว่างหลักฐาน และความเชื่อมโยงระหว่างผู้เกี่ยวข้อง โดยข้อมูลจากผู้สร้างหรือผู้แทนที่เชื่อมโยงโดยตรงกับประเทศหรือสกุลเงินอาจได้รับน้ำหนักมากกว่าและได้รับการประมวลผลเร็วกว่า ทั้งนี้ผลลัพธ์ต้องมีเหตุผลรองรับและสามารถตรวจสอบย้อนหลังได้

**ข้อ 4 — ความเชื่อมโยงและผลสะสม**
ระบบอาจพิจารณาผลโดยตรง ผลทางอ้อม ความสัมพันธ์ระหว่างประเทศ เครือข่ายการค้า การเงิน การผลิต การขนส่ง ความเชื่อมั่น และปัจจัยอื่นที่เกี่ยวข้อง รวมถึงผลของสถานการณ์ที่ดำเนินต่อเนื่อง โดยต้องแยกข้อมูลใหม่ออกจากบริบทเดิมเพื่อลดการนับผลซ้ำ และไม่กำหนดผลต่อหน่วยที่ไม่มีช่องทางเชื่อมโยงอย่างมีเหตุผล

**ข้อ 5 — การสนับสนุนและการตอบสนองของผู้เข้าร่วม**
การแสดงความเห็นหรือการตอบสนองต่อข้อความอาจใช้เป็นหลักฐานประกอบเกี่ยวกับระดับการสนับสนุนในเนื้อเรื่อง ระบบจะพิจารณาจำนวนผู้ตอบสนอง ความซ้ำซ้อน ตัวตนและประเทศที่ระบุได้ ตลอดจนบริบทที่เกี่ยวข้อง การตอบสนองเพียงอย่างเดียวไม่ทำให้ข้อเสนอมีสถานะเป็นการดำเนินการแล้วโดยอัตโนมัติ

**ข้อ 6 — การเชื่อมโยงตัวตนกับบทบาท**
เพื่อวิเคราะห์บทบาทและความสัมพันธ์อย่างต่อเนื่อง ระบบอาจเก็บ Discord user ID ชื่อผู้ใช้ ชื่อที่แสดง ประเทศหรือสกุลเงินที่เชื่อมโยง แหล่งที่มาของข้อมูล และเวลาที่พบข้อมูล โดยใช้เพื่อการทำงานของระบบโรลเพลย์ AWB เท่านั้น การเชื่อมโยงต้องมีเหตุผลรองรับ ทบทวนหรือแก้ไขได้ และไม่ถือว่าการถูกกล่าวถึงหรือถูกแท็กเพียงอย่างเดียวเป็นการยืนยันว่าบุคคลนั้นเป็นผู้ประกาศ

**ข้อ 7 — ความสุจริตและขอบเขตการโต้แย้ง**
ผู้ลงนามตกลงเข้าร่วมตามหลักเกณฑ์นี้อย่างสม่ำเสมอ และไม่ปฏิเสธผลของระบบเพียงเพราะผลนั้นไม่เป็นประโยชน์ต่อตน อย่างไรก็ตาม ข้อความนอกบทบาท ข้อมูลที่ระบุชัดว่าไม่ใช่เหตุการณ์ในเนื้อเรื่อง ความเห็นที่ยังไม่ใช่ข้อเท็จจริง และข้อมูลที่มีหลักฐานขัดแย้ง ต้องได้รับการประเมินตามบริบท ไม่ถูกถือเป็นข้อเท็จจริงโดยปราศจากการตรวจสอบ

**ข้อ 8 — การตรวจสอบและการแก้ไขข้อผิดพลาด**
AWB อาจทบทวนข้อมูลที่ระบุตัวตน น้ำหนักหลักฐาน การคำนวณ และผลลัพธ์ที่ผิดพลาด โดยควรบันทึกเหตุผลและประวัติการเปลี่ยนแปลงให้ตรวจสอบได้ ผู้เข้าร่วมสามารถยื่นข้อมูลประกอบเพื่อขอทบทวนได้ แต่การขอทบทวนไม่ระงับผลที่ใช้อยู่ เว้นแต่ผู้ดูแลจะแจ้งระงับเป็นการเฉพาะ

**ข้อ 9 — การลงนามและการมีผล**
เมื่อกดลงนาม ผู้ลงนามยืนยันว่าได้อ่านและยอมรับข้อตกลงนี้ ข้อตกลงมีผลในระบบโรลเพลย์ AWB ตั้งแต่เวลาที่ระบบบันทึกการลงนาม และครอบคลุมการวิเคราะห์กับผลทางเศรษฐกิจในอนาคตตามหลักเกณฑ์ฉบับที่ใช้อยู่ การลงนามครั้งเดียวไม่จำเป็นต้องยืนยันรายเหตุการณ์ซ้ำอีก`;


// ================= เหตุการณ์สุ่ม =================
const EVENTS = [
  { id: "harvest", icon: "🌾", w: 10, imp: [3, 8], title: "ผลผลิตเกษตรล้นตลาด", desc: "ฤดูเก็บเกี่ยวให้ผลผลิตดีเกินคาด การส่งออกสินค้าเกษตรของ {c} เพิ่มขึ้นอย่างมาก" },
  { id: "resource", icon: "⛏️", w: 5, imp: [6, 14], title: "ค้นพบแหล่งทรัพยากรใหม่", desc: "สำรวจพบแหล่งแร่และพลังงานขนาดใหญ่ใน {c} นักลงทุนจับตามอง" },
  { id: "trade", icon: "🤝", w: 8, imp: [4, 10], title: "ข้อตกลงการค้าฉบับใหม่", desc: "{c} บรรลุข้อตกลงการค้ากับหลายประเทศ เปิดตลาดส่งออกกว้างขึ้น" },
  { id: "tourism", icon: "🏝️", w: 8, imp: [3, 7], title: "การท่องเที่ยวบูม", desc: "นักท่องเที่ยวหลั่งไหลเข้า {c} รายได้จากการท่องเที่ยวพุ่งสูง" },
  { id: "tech", icon: "💡", w: 6, imp: [5, 12], title: "นวัตกรรมเทคโนโลยีครั้งใหญ่", desc: "บริษัทชั้นนำของ {c} เปิดตัวนวัตกรรมที่ดึงดูดเงินทุนต่างชาติ" },
  { id: "invest", icon: "💼", w: 7, imp: [4, 9], title: "เงินลงทุนต่างชาติไหลเข้า", desc: "นักลงทุนต่างชาติเพิ่มสัดส่วนถือครองสินทรัพย์ใน {c}" },
  { id: "reserve", icon: "🏦", w: 6, imp: [2, 6], title: "ธนาคารกลางเพิ่มทุนสำรอง", desc: "ธนาคารกลางของ {c} ประกาศเพิ่มทุนสำรองระหว่างประเทศ สร้างความเชื่อมั่นให้ตลาด" },
  { id: "disaster", icon: "🌪️", w: 7, imp: [-12, -4], title: "ภัยพิบัติธรรมชาติ", desc: "ภัยพิบัติครั้งใหญ่ถล่ม {c} สร้างความเสียหายต่อโครงสร้างพื้นฐานและห่วงโซ่อุปทาน" },
  { id: "inflation", icon: "🔥", w: 8, imp: [-9, -3], title: "เงินเฟ้อพุ่ง", desc: "ราคาสินค้าใน {c} สูงขึ้นเร็วกว่าที่คาด กำลังซื้อประชาชนลดลง" },
  { id: "scandal", icon: "🕵️", w: 5, imp: [-12, -5], title: "เรื่องอื้อฉาวทุจริต", desc: "มีการเปิดโปงการทุจริตในหน่วยงานการเงินของ {c} ความเชื่อมั่นสั่นคลอน" },
  { id: "strike", icon: "🪧", w: 6, imp: [-8, -3], title: "การนัดหยุดงานทั่วประเทศ", desc: "แรงงานใน {c} นัดหยุดงานครั้งใหญ่ ภาคการผลิตและขนส่งชะงัก" },
  { id: "plague", icon: "🦠", w: 4, imp: [-11, -5], title: "โรคระบาดในภูมิภาค", desc: "โรคระบาดแพร่กระจายใน {c} การค้าและการเดินทางถูกจำกัด" },
  { id: "panic", icon: "📉", w: 5, imp: [-14, -6], title: "ตลาดตื่นตระหนก เงินทุนไหลออก", desc: "นักลงทุนเทขายสินทรัพย์ใน {c} เงินทุนไหลออกอย่างรวดเร็ว" },
  { id: "cyber", icon: "💻", w: 4, imp: [-10, -4], title: "โจมตีไซเบอร์ระบบธนาคาร", desc: "ระบบธนาคารของ {c} ถูกโจมตีทางไซเบอร์ การชำระเงินหยุดชะงักชั่วคราว" },
];
const STATUS = { accepted: "มีผลในระบบแล้ว", declined: "ปิดสถานะจากระบบเดิม", expired: "ยุติรายการเดิมแล้ว" };

// ================= ฐานข้อมูล D1 =================
async function q(sql, params = []) {
  const r = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${E.CF_ACCOUNT}/d1/database/${E.CF_DB}/query`,
    { method: "POST",
      headers: { Authorization: `Bearer ${E.CF_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({ sql, params }) });
  const j = await r.json();
  if (!j.success) throw new Error("D1: " + JSON.stringify(j.errors));
  return j.result[0]?.results || [];
}
const getMeta = async k => (await q("select v from meta where k=?", [k]))[0]?.v;
const setMeta = (k, v) => q("insert or replace into meta (k,v) values (?,?)", [k, v]);

// Evidence records are separated from the legacy events queue so messages can be
// tied to Discord message IDs and their endorsements without relying on usernames alone.
async function ensureAnalysisSchema() {
  await q(`CREATE TABLE IF NOT EXISTS world_evidence (
    message_id TEXT PRIMARY KEY, channel_id TEXT NOT NULL, channel_name TEXT,
    author_id TEXT NOT NULL, username TEXT, display_name TEXT, content TEXT NOT NULL,
    mentions_json TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL,
    analyzed INTEGER NOT NULL DEFAULT 0
  )`);
  await q(`CREATE TABLE IF NOT EXISTS world_votes (
    message_id TEXT NOT NULL, user_id TEXT NOT NULL, username TEXT,
    emoji TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (message_id, user_id, emoji)
  )`);
  await q(`CREATE TABLE IF NOT EXISTS player_identities (
    user_id TEXT PRIMARY KEY, username TEXT, display_name TEXT,
    country TEXT, currency_code TEXT, confidence REAL NOT NULL DEFAULT 0,
    source TEXT, last_seen TEXT NOT NULL DEFAULT (datetime('now'))
  )`);
  if (!(await getMeta("world_evidence_cutover"))) await setMeta("world_evidence_cutover", sqlTime(Date.now()));
  // Legacy per-event acceptance prompts are incompatible with v2.0. Existing
  // pending proposals are closed; future economic events are applied automatically.
  await q("update awb_events set status='expired', decided_at=datetime('now') where status='pending'").catch(() => {});
}

const CHECKMARKS = new Set(["✅", "☑️", "✔️", "✔", "☑"]);
const ECON_NEG = /(สงคราม|ความขัดแย้งทางทหาร|คว่ำบาตร|หยุดงาน|ประท้วง|จลาจล|วิกฤต|ล่มสลาย|เงินเฟ้อ|ผิดนัดชำระ|หนี้สาธารณะ|ขาดแคลน|ขาดดุล|ปิดพรมแดน|โจมตี|ทำลาย|ถอนทุน|เงินทุนไหลออก|ล้มละลาย|รัฐประหาร|อุปทานชะงัก|ลดการผลิต|ปิดโรงงาน|โรคระบาด|ภัยพิบัติ|ธนาคารล้ม|ธนาคารหยุด|การส่งออกลด|การนำเข้าหยุด|รายได้ลด|ค่าเงินอ่อน|ความเชื่อมั่นลด|economic crisis|sanction|war|strike|inflation|default|bank run|capital flight|recession|disruption|embargo|collapse)/i;
const ECON_POS = /(ยกเลิกคว่ำบาตร|ผ่อนคลายคว่ำบาตร|ฟื้นตัว|ลงทุนเพิ่ม|เงินทุนไหลเข้า|ข้อตกลงการค้า|ส่งออกเพิ่ม|การผลิตเพิ่ม|เพิ่มทุนสำรอง|ลดเงินเฟ้อ|ปฏิรูปเศรษฐกิจ|ความช่วยเหลือทางการเงิน|เปิดตลาด|ขยายตลาด|ขยายกำลังผลิต|ผลผลิตเพิ่ม|ท่องเที่ยวเพิ่ม|รายได้เพิ่ม|ความเชื่อมั่นเพิ่ม|อัตราว่างงานลด|หนี้ลด|surplus|growth|trade agreement|investment inflow|recovery|reserves increase|sanctions lifted|exports rise)/i;
const ECON_ACTION = /(ประกาศ|มีผลบังคับ|บังคับใช้|รัฐบาล|ธนาคารกลาง|กระทรวง|ออกมาตรการ|ลงนาม|ออกกฎหมาย|ยุติ|ระงับ|เพิ่ม|ลด|กำหนด|คว่ำบาตร|ตอบโต้|ปิด|เปิด|ยกเลิก)/i;
function hasEconomicSignal(text) { return ECON_NEG.test(String(text || "")) || ECON_POS.test(String(text || "")) || ECON_ACTION.test(String(text || "")); }
function normalizeEvidenceMessage(m) {
  const isThread = !!m.channel?.isThread?.();
  const channelName = (isThread ? m.channel.parent?.name : m.channel?.name) || m.channel?.name || "?";
  const mentions = [...(m.mentions?.users?.values?.() || [])].map(u => ({ id: u.id, username: u.username, display_name: u.globalName || u.username }));
  return {
    message_id: String(m.id), channel_id: String(m.channelId), channel_name: channelName,
    author_id: String(m.author.id), username: String(m.author.username || "unknown"),
    display_name: String(m.member?.displayName || m.author.globalName || m.author.username || "unknown"),
    content: String(m.cleanContent || m.content || "").trim().slice(0, 3000),
    mentions_json: JSON.stringify(mentions), created_at: sqlTime(m.createdTimestamp || Date.now()), mentions
  };
}
async function upsertIdentity(userId, username, displayName, country = null, currencyCode = null, confidence = 0, source = "observed") {
  if (!userId) return;
  await q(`INSERT INTO player_identities (user_id,username,display_name,country,currency_code,confidence,source,last_seen)
    VALUES (?,?,?,?,?,?,?,datetime('now'))
    ON CONFLICT(user_id) DO UPDATE SET
      username=COALESCE(excluded.username,player_identities.username),
      display_name=COALESCE(excluded.display_name,player_identities.display_name),
      country=CASE WHEN excluded.country IS NOT NULL AND excluded.country!='' THEN excluded.country ELSE player_identities.country END,
      currency_code=CASE WHEN excluded.currency_code IS NOT NULL AND excluded.currency_code!='' THEN excluded.currency_code ELSE player_identities.currency_code END,
      confidence=MAX(player_identities.confidence,excluded.confidence),
      source=CASE WHEN excluded.country IS NOT NULL AND excluded.country!='' THEN excluded.source ELSE player_identities.source END,
      last_seen=datetime('now')`, [String(userId), username || null, displayName || null, country, currencyCode, Number(confidence) || 0, source]);
}
async function storeEvidenceMessage(m, { resetAnalyzed = false } = {}) {
  if (!m?.guildId || m.guildId !== E.GUILD_ID || !isWatched(m) || !m.author?.id) return;
  const e = normalizeEvidenceMessage(m);
  if (!e.content) return;
  if (resetAnalyzed) {
    await q(`INSERT INTO world_evidence (message_id,channel_id,channel_name,author_id,username,display_name,content,mentions_json,created_at,analyzed)
      VALUES (?,?,?,?,?,?,?,?,?,0)
      ON CONFLICT(message_id) DO UPDATE SET channel_name=excluded.channel_name,content=excluded.content,mentions_json=excluded.mentions_json,analyzed=0`,
      [e.message_id,e.channel_id,e.channel_name,e.author_id,e.username,e.display_name,e.content,e.mentions_json,e.created_at]);
  } else {
    await q(`INSERT OR IGNORE INTO world_evidence (message_id,channel_id,channel_name,author_id,username,display_name,content,mentions_json,created_at)
      VALUES (?,?,?,?,?,?,?,?,?)`, [e.message_id,e.channel_id,e.channel_name,e.author_id,e.username,e.display_name,e.content,e.mentions_json,e.created_at]);
  }
  await upsertIdentity(e.author_id, e.username, e.display_name);
  for (const u of e.mentions) await upsertIdentity(u.id, u.username, u.display_name);
}
async function syncOwnerIdentities(currencies) {
  for (const c of currencies) if (c.owner_id) {
    await upsertIdentity(c.owner_id, null, null, c.country || null, c.code, 1, "registered_currency_owner");
  }
}
const ZERO_META_PREFIX = "currency_zero:";
const zeroMetaKey = code => `${ZERO_META_PREFIX}${String(code).toUpperCase()}`;
async function loadZeroStates() {
  const rs = await q("select k,v from meta where k like 'currency_zero:%'");
  return new Map(rs.map(r => [r.k.slice(ZERO_META_PREFIX.length), r.v || "สถานะมูลค่าศูนย์"]));
}
async function hydrateCurrency(c) {
  if (c && await getMeta(zeroMetaKey(c.code)) !== undefined) c.rate = 0;
  return c;
}
async function persistZeroCurrency(code, reason) {
  await setMeta(zeroMetaKey(code), reason);
  try { await q("update currencies set rate=0 where code=?", [code]); } catch (e) { console.warn(`ไม่สามารถบันทึก rate=0 ลง currencies ของ ${code}:`, e.message); }
  try { await q("insert into rate_history (code,rate,forecast,reason) values (?,?,?,?)", [code, 0, 0, reason]); } catch (e) { console.warn(`ไม่สามารถบันทึก rate_history=0 ของ ${code}:`, e.message); }
}
async function clearZeroCurrency(code) { await q("delete from meta where k=?", [zeroMetaKey(code)]); }



// ================= กราฟิก (QuickChart) =================
const chartURL = (cfg, w = 640, h = 300) =>
  `https://quickchart.io/chart?v=4&bkg=white&w=${w}&h=${h}&c=${encodeURIComponent(JSON.stringify(cfg))}`;
function lineURL(pts, forecast, up, w, h) {
  if (pts.length < 2) pts = [pts[0] ?? 1, pts[0] ?? 1];
  const col = up ? "#137333" : "#c5221f", n = pts.length, data = pts.map(rd), labels = pts.map(() => "");
  const ds = [{ data: forecast ? [...data, null] : data, borderColor: col, backgroundColor: col + "22", fill: true, borderWidth: 4, pointRadius: 0, tension: 0.3 }];
  if (forecast) {
    labels.push("");
    ds.push({ data: [...Array(n - 1).fill(null), data[n - 1], rd(forecast)], borderColor: col, borderDash: [10, 8], borderWidth: 3, pointRadius: 0, fill: false });
  }
  return chartURL({ type: "line", data: { labels, datasets: ds },
    options: { plugins: { legend: { display: false } },
      scales: { x: { display: false }, y: { position: "right", grid: { color: "#eee" }, ticks: { maxTicksLimit: 4, font: { size: 18 } } } } } }, w, h);
}
const barURL = (labels, vals) => chartURL({ type: "bar",
  data: { labels, datasets: [{ data: vals, backgroundColor: vals.map(v => (v >= 0 ? "#137333" : "#c5221f")), borderRadius: 6 }] },
  options: { indexAxis: "y", plugins: { legend: { display: false } },
    scales: { x: { ticks: { font: { size: 16 } } }, y: { ticks: { font: { size: 18 } } } } } }, 640, 70 + labels.length * 34);
const doughURL = (a, d, x) => chartURL({ type: "doughnut",
  data: { labels: ["Accepted", "Declined", "Expired"], datasets: [{ data: [a, d, x], backgroundColor: ["#137333", "#c5221f", "#9aa0a6"] }] },
  options: { plugins: { legend: { position: "right", labels: { font: { size: 20 } } } } } }, 520, 260);

const histPts = async (code, n = 30) =>
  (await q("select rate,forecast,reason,created_at from rate_history where code=? order by id desc limit ?", [code, n])).reverse();

async function pairPts(a, b) {
  const [ha, hb] = await Promise.all([histPts(a.code, 60), histPts(b.code, 60)]);
  const sa = ha.map(x => ({ d: x.created_at.slice(0, 10), v: x.rate })), sb = hb.map(x => ({ d: x.created_at.slice(0, 10), v: x.rate }));
  const dates = [...new Set([...sa, ...sb].map(x => x.d))].sort().slice(-30);
  const fill = (s, c) => {
    if (!s.length || !dates.length) return dates.map(() => c.rate);
    const m = new Map(s.map(x => [x.d, x.v])); let l = s[0].v;
    return dates.map(d => (m.has(d) && (l = m.get(d)), l));
  };
  const va = fill(sa, a), vb = fill(sb, b), pts = dates.map((_, i) => va[i] / vb[i]);
  const r = a.rate / b.rate;
  if (pts.length < 2) return [r, r];
  pts[pts.length - 1] = r;
  return pts;
}

async function rateEmbed(c) {
  await hydrateCurrency(c);
  const hs = await histPts(c.code, 30), pts = hs.map(h => Number(h.rate)).filter(Number.isFinite), last = hs.at(-1);
  if (!pts.length || Number(pts.at(-1)) !== Number(c.rate)) pts.push(Number(c.rate));
  const prev = pts.length > 1 ? pts.at(-2) : null;
  const d = prev !== null ? pct(c.rate, prev) : 0;
  const tr = pts.length > 1 ? pct(c.rate, pts[0]) : 0;
  const reverseRate = Number(c.rate) > 0 ? `1 USD = ${fmt(1 / Number(c.rate))} ${c.code}` : "อัตราย้อนกลับไม่สามารถคำนวณได้ เนื่องจากมูลค่าปัจจุบันเป็นศูนย์";
  const e = new EmbedBuilder().setColor(d >= 0 ? COL.up : COL.down).setTitle(`${c.code} · ${c.name}`)
    .setDescription(`# ${fmt(c.rate)} USD\n${arrow(d)} **${sgn(d)}** จากรอบก่อน${c.locked ? " · 🔒 ล็อก" : ""}\n${reverseRate}`)
    .addFields(
      { name: "ประเทศ/เขตเศรษฐกิจ", value: c.country || "-", inline: true },
      { name: "แนวโน้มย้อนหลัง", value: sgn(tr), inline: true },
      { name: "สถานะ", value: Number(c.rate) === 0 ? "มูลค่าปัจจุบันเป็นศูนย์" : "อัตราปัจจุบัน", inline: true })
    .setImage(lineURL(pts.length ? pts : [c.rate], null, tr >= 0)).setFooter(foot()).setTimestamp();
  if (c.owner_id) e.addFields({ name: "ผู้สร้างสกุล", value: `<@${c.owner_id}>`, inline: true });
  const zeroReason = Number(c.rate) === 0 ? await getMeta(zeroMetaKey(c.code)) : null;
  if (zeroReason || last?.reason) e.addFields({ name: "เหตุผลการเปลี่ยนแปลงล่าสุด", value: String(zeroReason || last.reason).slice(0, 900) });
  if (E.SITE_URL) e.setURL(E.SITE_URL);
  return e;
}

// ================= รายการห้องที่อ่าน =================
let watch = new Set(), ignore = new Set();
async function loadWatch() {
  const rs = await q("select id,mode from watch_channels");
  watch = new Set(rs.filter(r => r.mode === "watch").map(r => r.id));
  ignore = new Set(rs.filter(r => r.mode === "ignore").map(r => r.id));
}
function isWatched(m) {
  const ch = m.channel, th = ch.isThread(), base = th ? ch.parent : ch;
  const ids = [m.channelId, th ? ch.parentId : null, base?.parentId].filter(Boolean);
  if (ids.some(id => ignore.has(id))) return false;
  return ids.some(id => watch.has(id));
}

async function reactionConsensus(messageId) {
  const rs = await q(`select v.user_id,coalesce(c.code,p.currency_code,c.country,p.country) as nation
    from world_votes v left join currencies c on c.owner_id=v.user_id
    left join player_identities p on p.user_id=v.user_id
    where v.message_id=? and v.emoji in ('✅','☑️','✔️','✔','☑')`, [String(messageId)]);
  return { voters:new Set(rs.map(x => String(x.user_id))).size, nations:new Set(rs.map(x => x.nation).filter(Boolean)).size };
}
async function saveSupportVote(message, user, emoji, adding, { schedule = true } = {}) {
  if (!message || !user || user.bot || String(message.author?.id) === String(user.id)) return false;
  if (!message.guildId || message.guildId !== E.GUILD_ID || !isWatched(message) || !CHECKMARKS.has(emoji)) return false;
  await storeEvidenceMessage(message);
  await upsertIdentity(user.id, user.username, user.globalName || user.username);
  const id = String(message.id), uid = String(user.id);
  const before = await reactionConsensus(id);
  const [exists] = await q("select message_id from world_votes where message_id=? and user_id=? and emoji=?", [id, uid, emoji]);
  let changed = false;
  if (adding && !exists) {
    await q("insert or ignore into world_votes (message_id,user_id,username,emoji) values (?,?,?,?)", [id,uid,user.username || "unknown",emoji]);
    changed = true;
  } else if (!adding && exists) {
    await q("delete from world_votes where message_id=? and user_id=? and emoji=?", [id,uid,emoji]);
    changed = true;
  }
  if (!changed) return false;
  await q("update world_evidence set analyzed=0 where message_id=?", [id]);
  const after = await reactionConsensus(id);
  if (schedule && (before.voters >= 3 || before.nations >= 2 || after.voters >= 3 || after.nations >= 2)) {
    scheduleImmediateAnalysis(`แรงสนับสนุนจากปฏิกิริยาในข้อความ ${id}`);
  }
  return true;
}
async function backfillWatchedHistory() {
  try {
    const guild = await bot.guilds.fetch(E.GUILD_ID);
    const channels = await guild.channels.fetch();
    const candidates = [...channels.values()].filter(ch => {
      if (!ch || typeof ch.messages?.fetch !== "function") return false;
      const ids = [ch.id, ch.parentId, ch.parent?.id, ch.parent?.parentId].filter(Boolean);
      return ids.some(id => watch.has(id)) && !ids.some(id => ignore.has(id));
    });
    let saved = 0;
    for (const ch of candidates) {
      try {
        const history = await ch.messages.fetch({ limit:100 });
        for (const m of [...history.values()].reverse()) {
          if (m.author?.bot && E.READ_BOTS !== "true") continue;
          if (!m.content && !m.cleanContent) continue;
          await storeEvidenceMessage(m);
          saved++;
          for (const r of m.reactions?.cache?.values?.() || []) {
            if (!CHECKMARKS.has(r.emoji?.name) || !(r.count > 0)) continue;
            try {
              const users = await r.users.fetch({ limit:100 });
              for (const u of users.values()) await saveSupportVote(m, u, r.emoji.name, true, { schedule:false });
            } catch (e) { console.warn("backfill reactions:", e.message); }
          }
        }
      } catch (e) { console.warn(`backfill ${ch.name || ch.id}:`, e.message); }
      await sleep(250);
    }
    console.log(`นำเข้าบริบทเก่าจากห้องที่ติดตาม ${saved} ข้อความ / ${candidates.length} ห้อง`);
  } catch (e) { console.warn("backfillWatchedHistory:", e.message); }
}


// ================= บัฟเฟอร์ข้อความ =================
let buf = [];
let flushQueue = Promise.resolve();
async function flush() {
  const run = async () => {
    if (!buf.length) return;
    const rs = buf.splice(0, buf.length);
    for (let k = 0; k < rs.length; k += 25) {
      const part = rs.slice(k, k + 25);
      try {
        // world_evidence is the source of truth for analysis. Write it first so a legacy
        // events-table schema mismatch can never discard a Discord message from analysis.
        await q(`INSERT OR IGNORE INTO world_evidence (message_id,channel_id,channel_name,author_id,username,display_name,content,mentions_json,created_at)
          VALUES ${part.map(() => "(?,?,?,?,?,?,?,?,?)").join(",")}`,
          part.flatMap(e => [e.message_id,e.channel_id,e.channel_name,e.author_id,e.username,e.display_name,e.content,e.mentions_json,e.created_at]));
      } catch (e) {
        console.error("บันทึกหลักฐาน world_evidence ไม่สำเร็จ:", e.message);
        buf = part.concat(rs.slice(k + part.length), buf).slice(-2000);
        return;
      }
      for (const e of part) {
        try {
          await upsertIdentity(e.author_id, e.username, e.display_name);
          for (const u of e.mentions || []) await upsertIdentity(u.id, u.username, u.display_name);
        } catch (e2) { console.warn("บันทึกตัวตนผู้เล่น:", e2.message); }
      }
      // Keep the old log for compatibility only. Try the legacy schema first, then the
      // older three-column schema; neither failure is allowed to block world analysis.
      try {
        await q(`insert into events (channel,author,content,author_id) values ${part.map(() => "(?,?,?,?)").join(",")}`,
          part.flatMap(e => [e.channel_name, e.display_name || e.username, e.content, e.author_id]));
      } catch (legacyError) {
        try {
          await q(`insert into events (channel,author,content) values ${part.map(() => "(?,?,?)").join(",")}`,
            part.flatMap(e => [e.channel_name, e.display_name || e.username, e.content]));
        } catch (legacyFallbackError) {
          console.warn("บันทึกตาราง events เดิมไม่สำเร็จ แต่ world_evidence บันทึกแล้ว:", legacyFallbackError.message);
        }
      }
    }
  };
  const task = flushQueue.then(run, run);
  flushQueue = task.catch(() => {});
  await task;
}
setInterval(() => { flush().catch(e => console.error("flush scheduler:", e.message)); }, 10000);


// ================= Gemini =================
async function askGemini(prompt, json = true) {
  const cleanModel = x => String(x || "").replace(/^models\//, "").trim();
  const models = [...new Set([
    cleanModel(E.GEMINI_MODEL || "gemini-3.8-flash"),
    cleanModel(E.GEMINI_FALLBACK_MODEL || "gemini-3.6-flash"),
    "gemini-3.8-flash", "gemini-3.6-flash"
  ].filter(Boolean))];
  let lastError;
  for (const model of models) {
    let moveToNextModel = false;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method:"POST",
          headers:{ "Content-Type":"application/json", "x-goog-api-key":E.GEMINI_KEY },
          body:JSON.stringify({
            contents:[{ parts:[{ text:prompt }] }],
            generationConfig:json ? { responseMimeType:"application/json", maxOutputTokens:8192 } : { maxOutputTokens:8192 }
          })
        });
        const j = await r.json();
        if (!r.ok) {
          const message = String(j.error?.message || JSON.stringify(j.error || j)).slice(0,500);
          lastError = new Error(`Gemini ${model} (${r.status}): ${message}`);
          if (r.status === 404 || /no longer available|not found|model.*not available|is not supported/i.test(message)) {
            moveToNextModel = true;
            break;
          }
          if (r.status === 429 || r.status >= 500) { await sleep(2500 * (attempt + 1)); continue; }
          throw lastError;
        }
        const raw = j.candidates?.[0]?.content?.parts?.map(p => p.text || "").join("");
        if (!raw) {
          lastError = new Error("Gemini: " + JSON.stringify(j.error || j.promptFeedback || j).slice(0,300));
          if (j.promptFeedback?.blockReason) throw lastError;
          await sleep(2500 * (attempt + 1));
          continue;
        }
        try { return json ? JSON.parse(raw.replace(/^[`\s]*(json)?/i, "").replace(/[`\s]+$/, "")) : raw.trim(); }
        catch (e) { lastError = new Error(`Gemini ${model} ส่ง JSON ไม่ถูกต้อง: ${e.message}`); await sleep(1200); }
      } catch (e) {
        lastError = e;
        if (/Gemini .*\(4\d\d\)/.test(String(e.message)) && !/\(429\)/.test(String(e.message))) throw e;
        await sleep(2500 * (attempt + 1));
      }
    }
    if (!moveToNextModel && lastError && /\(400\)|\(401\)|\(403\)/.test(String(lastError.message))) throw lastError;
  }
  throw lastError || new Error("ไม่พบโมเดล Gemini ที่ใช้งานได้");
}

const promptBrief = (prev, catalog, story, roster) => `คุณเป็นนักเศรษฐศาสตร์มหภาคและนักวิเคราะห์ความสัมพันธ์ระหว่างประเทศของโลกโรลเพลย์สมมติ
ให้ถือข้อความในช่องที่กำหนดเป็นหลักฐานในโลกโรลเพลย์ แต่ต้องแยกข้อเท็จจริงที่ประกาศแล้ว ข้อเสนอ ความเห็น ข่าวลือ และข้อความ OOC ออกจากกัน ห้ามสรุปว่าข้อเสนอได้ถูกดำเนินการแล้วเพียงเพราะมีคนสนับสนุน

กติกาหลัก:
- วิเคราะห์ทุกประเด็นที่เกี่ยวข้อง ไม่ใช่เฉพาะข้อความจากผู้สร้างสกุล: นโยบายรัฐ ธนาคารกลาง สงคราม ความมั่นคง การประท้วง การนัดหยุดงาน การค้า ห่วงโซ่อุปทาน พลังงาน อาหาร การขนส่ง การเงิน หนี้ เงินเฟ้อ การลงทุน การคว่ำบาตร พันธมิตร การเลือกตั้ง ภัยพิบัติ และความเชื่อมั่น
- เชื่อมโยงผลโดยตรงและทางอ้อม รวมทั้งผลข้ามพรมแดน ประเทศคู่ค้า ประเทศผู้ส่งออกวัตถุดิบ ประเทศที่พึ่งพาการขนส่ง และประเทศที่มีมาตรการตอบโต้
- ประกาศทางการจากผู้สร้างสกุลของประเทศนั้นเป็นแหล่งที่มีน้ำหนักสูง โดยเฉพาะเมื่อเป็นการกระทำหรือนโยบายของประเทศตน แต่โค้ดจะคำนวณตัวคูณความสำคัญแยกต่างหาก ห้ามเพิ่มผลกระทบเป็นพิเศษในคำตอบสรุปเพียงเพราะผู้เขียนเป็นผู้สร้าง
- ปฏิกิริยา ✅/☑️/✔️ เป็นหลักฐานจำนวนผู้สนับสนุนและประเทศที่ระบุตัวได้ ใช้ประเมินแรงสนับสนุนหรือโอกาสเกิดมาตรการ แต่ไม่นับเป็นมาตรการที่มีผลจริงจนกว่าบริบทจะระบุว่าได้ประกาศหรือดำเนินการแล้ว
- รหัส Discord และชื่อผู้ใช้ที่แนบเป็นข้อมูลระบุตัวตนในเกมเท่านั้น ให้เชื่อมบุคคลกับประเทศอย่างระมัดระวัง ระบุประเทศให้ผู้เขียนได้เฉพาะเมื่อข้อความแสดงบทบาทตนเองอย่างชัดเจนหรือมีหลักฐานที่หนักแน่น อย่าถือว่าการแท็กใครทำให้บุคคลนั้นเป็นผู้ประกาศ
- [AWB EVENT] เป็นเหตุการณ์ที่ระบบดำเนินผลทางค่าเงินไปแล้ว ให้เก็บไว้เป็นบริบทและห้ามนับผลทางอัตราซ้ำ
- สรุปสถานการณ์ต่อเนื่องโดยไม่ลบเหตุการณ์ที่ยังส่งผล แยกสถานการณ์ใหม่กับสถานการณ์เดิม และระบุความสัมพันธ์ทางการค้า/การเมืองที่มีนัยสำคัญ

รายชื่อประเทศและสกุลเงิน: ${catalog}
สรุปสถานการณ์โลกก่อนหน้า:
${prev}
รายชื่อผู้ใช้ที่ระบบพบ (ผู้สร้างสกุล/ประเทศที่รู้จัก): ${JSON.stringify(roster)}
หลักฐานใหม่จากช่องที่ติดตาม:
${story}

ตอบเป็น JSON เท่านั้นตามรูปแบบ:
{"summary":"สรุปภาษาไทยไม่เกิน 2500 ตัวอักษร ครอบคลุมสถานการณ์ที่ยังดำเนินอยู่ เหตุการณ์ใหม่ และความเชื่อมโยงข้ามประเทศ","identity_updates":[{"user_id":"ต้องเป็น ID ที่อยู่ใน roster เท่านั้น","username":"ชื่อผู้ใช้","country":"ประเทศที่ผู้ใช้แสดงบทบาทอย่างชัดเจน","currency_code":"รหัสสกุลที่ตรงกับประเทศถ้ามี","confidence":0.9,"evidence":"ข้อความสั้นที่รองรับการเชื่อมโยง"}],"currency_impacts":[{"code":"XYZ","change_pct":-4.2,"confidence":0.85,"mode":"direct|indirect|proposal|ongoing|none","reason":"ช่องทางผลกระทบโดยย่อ","evidence_message_ids":["ID ข้อความที่สนับสนุน"]}]}
ให้มี currency_impacts ครบทุก code ที่อยู่ใน catalog เท่าที่ทำได้ โดยแสดงผลทั้งตรงและอ้อมผ่านการค้า พลังงาน การเงิน พันธมิตร เส้นทางขนส่ง การคว่ำบาตร และการตอบโต้ ไม่จำเป็นต้องพูดชื่อประเทศเป้าหมายตรง ๆ หากมีช่องทางส่งผ่านผลกระทบชัดเจน หากไม่เกี่ยวข้องจริงให้ change_pct=0 และ mode=none
- ข้อเสนอ/คำเรียกร้องที่ยังไม่ได้ดำเนินการจริง ให้ mode=proposal และขนาดผลกระทบคาดการณ์ต่ำกว่ามาตรการที่มีผลจริง โดยใช้แรงสนับสนุนเป็นปัจจัยความน่าจะเป็นเท่านั้น
- หลักฐานที่ทำเครื่องหมายว่าเป็นบริบทที่เคยประมวลผลแล้ว ใช้วิเคราะห์สถานการณ์ต่อเนื่อง ห้ามนับผลกระแทกครั้งแรกซ้ำเต็มจำนวน หากสถานการณ์ยังดำเนินอยู่จริงให้ประเมินแรงกดดันเพิ่ม/ลดเฉพาะส่วนที่ยังส่งผ่านเศรษฐกิจอยู่ และให้เหตุผล
- รหัสใน currency_impacts ต้องตรงกับ catalog เท่านั้น ห้ามสร้างสกุลใหม่ ค่า change_pct เป็นตัวเลขฐานช่วงทั่วไป -25 ถึง +25; confidence 0 ถึง 1
ห้ามใส่ตัวตนที่คาดเดาเอง หากไม่มีหลักฐานสำหรับการระบุตัวตน ให้ identity_updates เป็น []`;

const promptBatch = (world, overview, batch, story) => `คุณเป็นคณะวิเคราะห์อัตราแลกเปลี่ยนของเศรษฐกิจโลกโรลเพลย์
อัตรา rate หมายถึงมูลค่าของ 1 หน่วยสกุลเงินใน USD ซึ่งเป็นหน่วยกลางคงที่

ต้องประเมินทุกสกุลในรายการ ไม่ใช่เพียงจับชื่อประเทศจากข้อความ ผู้ใช้ส่งข่าวในช่องที่เฝ้าติดตามอย่างต่อเนื่อง และระบบจะวิเคราะห์ทุกวันเวลา 00:00 น. รวมทั้งวิเคราะห์เร่งด่วนเมื่อผู้สร้างสกุลประกาศเรื่องเศรษฐกิจหรือเมื่อเกิดแรงสนับสนุนระหว่างประเทศที่ชัดเจน

สรุปสถานการณ์โลกปัจจุบัน:
${world}

หลักฐานจากช่องที่ติดตาม รวมทั้งข้อความใหม่ บริบทจากช่วงก่อนหน้า แหล่งที่มา ตัวตนที่เชื่อมโยง และการสนับสนุน:
${story || "ไม่มีข้อความใหม่ ให้ประเมินสถานการณ์ที่ยังดำเนินอยู่จากสรุปโลกและความเชื่อมโยงทางเศรษฐกิจ โดยไม่เปลี่ยนค่าเงินที่ไม่มีเหตุผลรองรับ"}
ข้อความที่ขึ้นต้นว่า [หลักฐานใหม่] ยังไม่เคยนำไปคำนวณอัตรา ส่วนข้อความ [บริบทต่อเนื่อง] เคยผ่านการวิเคราะห์แล้ว ให้นำมาใช้ทำความเข้าใจสถานการณ์ที่ยังดำเนินอยู่เท่านั้น อย่านับผลกระแทกครั้งแรกซ้ำเต็มจำนวน การเปลี่ยนแปลงต่อเนื่องต้องอธิบายได้ว่าผลทางเศรษฐกิจยังไหลผ่านอยู่จริง

อัตราปัจจุบันทั้งหมด (code:USD): ${overview}

สำหรับแต่ละสกุลในรายการ ให้คำนวณ change_pct เป็นเปอร์เซ็นต์การเปลี่ยนแปลงพื้นฐานของรอบนี้ ก่อนใช้ตัวคูณแหล่งข่าว/การสนับสนุนที่โปรแกรมจะคำนวณอีกชั้นหนึ่ง
พิจารณาอย่างน้อย: (1) ผลโดยตรงต่อประเทศนั้น (2) คู่ค้า/สินค้านำเข้า-ส่งออก/พลังงาน/ห่วงโซ่อุปทาน (3) มาตรการตอบโต้และพันธมิตร (4) เงินทุนและความเชื่อมั่น (5) ความต่อเนื่องและความรุนแรง (6) จำนวนประเทศที่สนับสนุนข้อเสนอ (7) ผลที่สะท้อนอยู่ในราคาแล้วและแรงส่งจากรอบก่อน
- เหตุการณ์เชิงลบที่กระทบโดยตรงมักทำให้ค่าเงินอ่อนลง; เหตุการณ์เชิงบวกที่เพิ่มผลิตภาพ การค้า เงินทุนหรือความเชื่อมั่นมักทำให้ค่าเงินแข็งขึ้น แต่ให้ใช้บริบทจริง ไม่ใช่กฎตายตัว
- ข่าวจากผู้สร้างและจำนวนผู้สนับสนุนแสดงไว้ในหลักฐานแล้ว แต่ให้คืนผลพื้นฐานโดยไม่ใช้ตัวคูณพิเศษซ้ำ เพราะโปรแกรมจะใช้ความสำคัญของแหล่งข่าวและแรงสนับสนุนแยกต่างหาก
- ต้องขยับอัตราให้เห็นผลเมื่อมีเหตุการณ์เศรษฐกิจที่มีนัยสำคัญ ไม่ตอบอัตราเดิมทุกครั้งเพื่อหลีกเลี่ยงความเสี่ยง; ผลเล็กน้อยควรใช้เฉพาะเมื่อผลกระทบเล็กจริง
- อย่าเปลี่ยนสกุลที่ไม่เกี่ยวข้องเพียงเพราะถูกกล่าวถึง อย่านับข้อเสนอคว่ำบาตรเป็นมาตรการที่เริ่มใช้แล้ว หากยังไม่มีการประกาศหรือการดำเนินการจริง
- เหตุการณ์ที่ยังดำเนินอยู่ส่งผลต่อเนื่องได้ แต่ไม่ควรนำแรงกระแทกครั้งแรกมาคิดซ้ำเต็มจำนวนทุกวัน ให้ใช้การปรับต่อเนื่องที่สอดคล้องกับข้อมูลใหม่
- ข้อความ [AWB EVENT] คือเหตุการณ์ที่ถูกใช้ปรับค่าเงินแล้ว ห้ามนับซ้ำ
- คืน change_pct เป็นตัวเลขฐานโดยทั่วไปอยู่ระหว่าง -25 ถึง +25 ต่อรอบ; เหตุการณ์ใหญ่สามารถใช้ช่วงดังกล่าวได้ตามความรุนแรง confidence อยู่ระหว่าง 0 ถึง 1
- ในแต่ละรายการต้องระบุ evidence_message_ids จาก ID ในหลักฐานที่ให้มาเท่านั้น หากเป็นผลทางอ้อมต้องอ้าง ID ของเหตุการณ์ต้นทางที่อธิบายช่องทางเชื่อมโยงได้ ห้ามสร้าง ID ขึ้นเอง; mode เป็น proposal สำหรับข้อเสนอที่ยังไม่ดำเนินการ, ongoing สำหรับผลต่อเนื่อง, none เมื่อไม่มีผลรองรับ

รายการสกุลที่ต้องประเมิน:
${JSON.stringify(batch)}

ตอบเป็น JSON array เท่านั้น มีหนึ่งรายการสำหรับทุก code และห้ามขาดสกุล:
[{"code":"XYZ","change_pct":-4.2,"confidence":0.9,"reason":"เหตุผลกระทบสั้นๆ ภาษาไทย","mode":"direct|indirect|proposal|ongoing|none","evidence_message_ids":["ID ข้อความจากหลักฐานที่ให้มาเท่านั้น"],"recovery_rate_usd":null}]
ถ้าสถานการณ์ไม่มีผลจริง ให้ change_pct=0 และ reason ระบุว่าไม่มีช่องทางส่งผ่านผลกระทบที่มีนัยสำคัญ ถ้าสกุลปัจจุบันเป็นศูนย์และมีหลักฐานชัดเจนว่าสามารถกลับมามีมูลค่าได้ ให้ระบุ recovery_rate_usd เป็นอัตรา USD ใหม่ที่สมเหตุผล มิฉะนั้นให้ null`;

let running = false;
const SIGNAL_SEVERE = /(สงคราม|ล่มสลาย|ผิดนัดชำระ|คว่ำบาตร|ธนาคารล้ม|รัฐประหาร|ปิดช่องแคบ|ระบบการเงินหยุด|ห่วงโซ่อุปทาน.*(?:หยุด|พัง|ชะงักหนัก)|สูญเสียมูลค่าทั้งหมด|major war|sovereign default|currency collapse|bank failure)/i;
const SIGNAL_MODERATE = /(หยุดงาน|ประท้วง|เงินเฟ้อ|วิกฤต|ขาดแคลน|อุปทานชะงัก|ถอนทุน|รายได้ลด|การผลิตลด|ความเชื่อมั่นลด|ภัยพิบัติ|โรคระบาด|trade restrictions|recession)/i;
function tokenAppears(text, value) {
  const t = String(text || "").toLocaleLowerCase();
  const token = String(value || "").toLocaleLowerCase().trim();
  if (!token) return false;
  // Currency codes are short and must not match arbitrary substrings (e.g. "USD" inside a word).
  if (/^[a-z0-9]{3,5}$/i.test(token)) {
    const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, "i").test(String(text || ""));
  }
  return t.includes(token);
}
function mentionsCurrency(text, c) {
  return [c.code, c.name, c.country].filter(Boolean).some(v => tokenAppears(text, v));
}
function evidenceTargetsCurrency(e, c, ownerById, identityById = {}) {
  if (mentionsCurrency(e.content, c)) return true;
  const author = ownerById[String(e.author_id || "")];
  if (c.owner_id && String(e.author_id) === String(c.owner_id) && author?.code === c.code) return true;
  for (const rawId of e.mentions || []) {
    const uid = String(typeof rawId === "object" ? rawId.id : rawId);
    const owner = ownerById[uid];
    const identity = identityById[uid];
    if (owner && (String(owner.code).toUpperCase() === String(c.code).toUpperCase() ||
      (owner.country && c.country && String(owner.country).toLocaleLowerCase() === String(c.country).toLocaleLowerCase()))) return true;
    if (identity && (String(identity.currency_code || "").toUpperCase() === String(c.code).toUpperCase() ||
      (identity.country && c.country && String(identity.country).toLocaleLowerCase() === String(c.country).toLocaleLowerCase()))) return true;
  }
  return false;
}
function isProposalOnly(text) {
  const t = String(text || "");
  const proposal = /(เสนอ(?:ให้|ว่า)?|ข้อเสนอ|เรียกร้อง(?:ให้)?|ขอให้|ร้องขอให้|ควร(?:จะ)?|กำลังพิจารณา|อยู่ระหว่างพิจารณา|อาจจะ(?:มีการ)?|เสนอญัตติ|call for|propos(?:e|al|ed)|urge|recommend|considering)/i.test(t);
  const implemented = /(มีผลบังคับใช้|เริ่มบังคับใช้|ประกาศใช้แล้ว|ดำเนินมาตรการแล้ว|ได้ดำเนินการ|เริ่มใช้มาตรการ|ลงนามและมีผล|คว่ำบาตรแล้ว|มาตรการมีผล|sanctions? (?:were )?imposed|implemented|enacted|entered into force)/i.test(t);
  return proposal && !implemented;
}
function relevantEvidence(c, evidence, ownerById, identityById = {}) {
  return evidence.filter(e => {
    if (e.alreadyApplied || !hasEconomicSignal(e.content)) return false;
    if (evidenceTargetsCurrency(e, c, ownerById, identityById)) return true;
    // A registered issuer's clearly economic statement is authoritative for their own currency,
    // even if the text refers to the country with an alias rather than the database's canonical name.
    const own = ownerById[String(e.author_id || "")];
    return Boolean(c.owner_id && String(e.author_id) === String(c.owner_id) && own?.code === c.code && (ECON_NEG.test(e.content) || ECON_POS.test(e.content)));
  });
}
function explicitZeroAnnouncement(c, evidence) {
  if (!c.owner_id) return null;
  for (const e of evidence) {
    if (String(e.author_id) !== String(c.owner_id)) continue;
    const t = String(e.content || "");
    if (/(?:มูลค่า.{0,25}(?:ศูนย์|เป็นศูนย์|เท่ากับศูนย์)|ค่าเงิน.{0,25}(?:เป็นศูนย์|เท่ากับศูนย์)|สูญเสียมูลค่า.{0,30}(?:ทั้งหมด|จนถึงศูนย์)|สกุลเงิน.{0,30}(?:ไร้มูลค่า|ไม่มีมูลค่า)|currency.{0,30}(?:worthless|zero value))/i.test(t)) return t.slice(0, 200);
  }
  return null;
}
function heuristicChangePct(c, evidence, ownerById, identityById = {}) {
  const relevant = relevantEvidence(c, evidence, ownerById, identityById);
  if (!relevant.length) return 0;
  let score = 0;
  for (const e of relevant) {
    const t = String(e.content || "");
    if (/(?:\bOOC\b|นอกบทบาท|ไม่ใช่โรลเพลย์|นอกโรล|แค่ล้อเล่น|มุกตลก)/i.test(t)) continue;
    let positive = ECON_POS.test(t), negative = ECON_NEG.test(t);
    if (/(ยกเลิกคว่ำบาตร|ผ่อนคลายคว่ำบาตร|ยุติการคว่ำบาตร|คว่ำบาตรถูกยกเลิก|ยุติมาตรการจำกัด|เปิดพรมแดนอีกครั้ง)/i.test(t)) { positive = true; negative = false; }
    if (/(ประกาศคว่ำบาตรประเทศ|เริ่มคว่ำบาตร|บังคับใช้มาตรการคว่ำบาตร)/i.test(t)) negative = true;
    if (positive === negative) continue;
    let magnitude = SIGNAL_SEVERE.test(t) ? 7 : SIGNAL_MODERATE.test(t) ? 4 : 2.5;
    if (/(ข้อตกลงการค้า|ลงทุนเพิ่ม|เงินทุนไหลเข้า|ยกเลิกคว่ำบาตร|เพิ่มทุนสำรอง|ฟื้นตัว)/i.test(t)) magnitude = Math.max(magnitude, 3.5);
    if (isProposalOnly(t)) {
      // Proposals affect expectations, not the same as an implemented policy. Endorsements can
      // increase estimated probability, but cannot turn a proposal into an enacted action.
      const voters = Math.max(0, Number(e.voter_count || 0));
      const countries = new Set(e.support_countries || []).size;
      magnitude = Math.min(2.5, 0.5 + voters * 0.18 + countries * 0.25);
    }
    score += positive ? magnitude : -magnitude;
  }
  return clamp(score, -18, 18);
}
function impactModifiers(c, evidence, ownerById, identityById = {}) {
  const relevant = evidence.filter(e => !e.alreadyApplied && hasEconomicSignal(e.content));
  const creatorDirect = relevant.some(e => String(e.author_id) === String(c.owner_id) && c.owner_id && evidenceTargetsCurrency(e, c, ownerById, identityById));
  let supportFactor = 1;
  const supporters = relevant.reduce((acc, e) => {
    const codes = e.support_countries || [];
    acc.voters = Math.max(acc.voters, Number(e.voter_count || 0));
    for (const code of codes) acc.countries.add(code);
    return acc;
  }, { voters: 0, countries: new Set() });
  if (supporters.voters >= 2 || supporters.countries.size >= 2) {
    supportFactor += Math.min(0.30, Math.max(0, supporters.voters - 1) * 0.025 + supporters.countries.size * 0.05);
  }
  return { multiplier: (creatorDirect ? 1.65 : 1) * supportFactor, creatorDirect, supportFactor, relevant };
}
function usernameMentionIds(text, identityById) {
  const source = String(text || "");
  const found = [];
  for (const [id, identity] of Object.entries(identityById)) {
    const username = String(identity.username || "").trim();
    if (username.length < 3) continue;
    const escaped = username.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (new RegExp(`(^|[^a-z0-9_])@${escaped}(?=$|[^a-z0-9_])`, "i").test(source)) found.push(String(id));
  }
  return [...new Set(found)];
}
function evidenceLine(e, ownerById, identityById) {
  const owner = ownerById[e.author_id];
  const id = String(e.author_id || "unknown");
  const identity = identityById[id];
  const source = owner ? `ผู้สร้างสกุล ${owner.code} / ${owner.country} (แหล่งทางการที่มีน้ำหนักสูง)` : identity?.country ? `ผู้เล่นที่เชื่อมโยงกับ ${identity.country}${identity.currency_code ? ` (${identity.currency_code})` : ""}` : "ผู้เล่นทั่วไป / ประเทศยังไม่ยืนยัน";
  const resolvedMentionIds = [...new Set([...(e.mentions || []).map(String), ...usernameMentionIds(e.content, identityById)])];
  const mentions = resolvedMentionIds.map(uid => {
    const m = identityById[String(uid)];
    const o = ownerById[String(uid)];
    return o ? `<@${uid}>=${o.country}/${o.code}` : m ? `<@${uid}>=${m.username || m.display_name || uid}${m.country ? "/" + m.country : ""}` : `<@${uid}>`;
  }).join(", ");
  const supporterCountries = e.support_countries || [];
  const support = Number(e.voter_count || 0) ? `; ✅ สนับสนุน ${e.voter_count} บัญชี; ประเทศ/สกุลผู้สนับสนุน: ${supporterCountries.join(", ") || "ยังระบุประเทศไม่ได้"}` : "";
  const already = e.alreadyApplied ? "; เหตุการณ์ AWB ปรับค่าเงินไปแล้ว ห้ามปรับซ้ำ" : "";
  const freshness = e.isNew ? "หลักฐานใหม่" : "บริบทต่อเนื่องที่ผ่านการวิเคราะห์แล้ว";
  return `[${freshness} | ข้อความ ${e.message_id || "legacy"} | ช่อง ${e.channel || e.channel_name || "?"} | ผู้เขียน ${e.display_name || e.author || e.username || "?"} / username=${e.username || e.author || "?"} / Discord ID=${id} | ${source}${support}${already}] ${String(e.content || "").slice(0, 1400)}${mentions ? ` | ถูกแท็ก: ${mentions}` : ""}`;
}
async function analyze() {
  if (running) throw new Error("กำลังวิเคราะห์อยู่ รอสักครู่");
  running = true;
  try {
    await flush();
    const all = await q("select code,name,country,rate,locked,owner_id,coalesce(kind,'rp') as kind from currencies order by code");
    const zeroStates = await loadZeroStates();
    for (const c of all) if (zeroStates.has(c.code)) c.rate = 0;
    await syncOwnerIdentities(all);
    const todo = all.filter(c => !c.locked && c.kind !== "real" && c.code !== "USD");
    const maxId = (await q("select max(id) as m from events"))[0]?.m || 0;
    const cutover = (await getMeta("world_evidence_cutover")) || "1970-01-01 00:00:00";
    const evidenceRows = await q("select * from world_evidence where analyzed=0 order by created_at, message_id limit 2000");
    const freshEvidenceIds = new Set(evidenceRows.map(e => String(e.message_id)));
    // Replay recent messages as contextual state every day, while tagging them as already processed
    // so the initial shock is not applied repeatedly. Fresh records alone drive deterministic fallback.
    const contextRows = await q("select * from world_evidence where analyzed=1 and created_at >= datetime('now','-7 day') order by created_at desc limit 600");
    const combinedRows = [...evidenceRows, ...contextRows.filter(e => !freshEvidenceIds.has(String(e.message_id)))];
    let legacyRows = [];
    try {
      legacyRows = await q(`select e.id,e.author,e.author_id,e.channel,e.content,e.created_at,e.analyzed from events e
        where e.id<=? and (
          e.channel='AWB' or e.author='AWB EVENT' or
          (e.analyzed=0 and not exists (
            select 1 from world_evidence w where w.content=e.content and w.channel_name=e.channel and w.author_id=cast(e.author_id as text)
          ))
        ) order by e.id desc limit 2000`, [maxId]);
    } catch (schemaErr) {
      // Compatibility with older events tables without author_id: recover entries not represented above.
      legacyRows = await q(`select e.id,e.author,NULL as author_id,e.channel,e.content,e.created_at,e.analyzed from events e
        where e.id<=? and (
          e.channel='AWB' or e.author='AWB EVENT' or
          (e.analyzed=0 and not exists (
            select 1 from world_evidence w where w.content=e.content and w.channel_name=e.channel and w.display_name=e.author
          ))
        ) order by e.id desc limit 2000`, [maxId]);
    }
    const identities = await q("select user_id,username,display_name,country,currency_code,confidence,source from player_identities");
    const identityById = Object.fromEntries(identities.map(x => [String(x.user_id), x]));
    const ownerById = Object.fromEntries(all.filter(c => c.owner_id).map(c => [String(c.owner_id), { code:c.code, country:c.country, name:c.name }]));
    const ownerByCode = Object.fromEntries(all.map(c => [c.code, c]));
    // Reactions are unique per account and message; only the explicit checkmark family is a support signal.
    const ids = combinedRows.map(e => String(e.message_id));
    let votes = [];
    if (ids.length) {
      for (let k = 0; k < ids.length; k += 100) {
        const group = ids.slice(k, k + 100).map(x => sq(x)).join(",");
        if (!group) continue;
        const part = await q(`select v.message_id,v.user_id,v.username,v.emoji,p.country as identity_country,p.currency_code as identity_code,
          c.country as owner_country,c.code as owner_code from world_votes v
          left join player_identities p on p.user_id=v.user_id left join currencies c on c.owner_id=v.user_id
          where v.message_id in (${group}) and v.emoji in ('✅','☑️','✔️','✔','☑')`);
        votes.push(...part);
      }
    }
    const votesByMessage = {};
    for (const v of votes) {
      const k = String(v.message_id); (votesByMessage[k] ||= []).push(v);
    }
    const evidence = combinedRows.map(e => {
      let mentions = [];
      try { mentions = JSON.parse(e.mentions_json || "[]").map(x => typeof x === "string" ? x : x.id).filter(Boolean); } catch {}
      const vm = (votesByMessage[String(e.message_id)] || []).filter(v => String(v.user_id) !== String(e.author_id));
      const supportCountries = [...new Set(vm.map(v => v.owner_code || v.identity_code || v.owner_country || v.identity_country).filter(Boolean))];
      return { ...e, isNew:freshEvidenceIds.has(String(e.message_id)), channel:e.channel_name, author:e.display_name, mentions, voter_count:new Set(vm.map(v => String(v.user_id))).size, support_countries:supportCountries, alreadyApplied:false };
    });
    for (const e of legacyRows) {
      evidence.push({ message_id:`legacy-${e.id}`, legacy_event_id:e.id, channel:e.channel, author:e.author, author_id:e.author_id, username:e.author,
        display_name:e.author, content:e.content, created_at:e.created_at, mentions:[], voter_count:0, support_countries:[],
        isNew: !(e.channel === "AWB" || e.author === "AWB EVENT" || String(e.content || "").includes("[AWB EVENT]")),
        alreadyApplied: e.channel === "AWB" || e.author === "AWB EVENT" || String(e.content || "").includes("[AWB EVENT]") });
    }

    // Prioritise economic messages, creator sources and international endorsement when selecting context.
    const authorCounts = {};
    const ranked = evidence.map(e => {
      const owner = ownerById[String(e.author_id)];
      const score = (e.isNew ? 8 : 0) + (owner ? 10 : 0) + (hasEconomicSignal(e.content) ? 4 : 0) + Math.min(5, Number(e.voter_count || 0)) * 1.5 + (e.support_countries || []).length * 2 + (e.alreadyApplied ? -20 : 0);
      return { ...e, _priority:score };
    }).sort((a,b) => b._priority - a._priority || String(b.created_at).localeCompare(String(a.created_at)));
    const selected = [];
    for (const e of ranked) {
      const aid = String(e.author_id || e.author || "system");
      authorCounts[aid] = (authorCounts[aid] || 0) + 1;
      const owner = ownerById[aid];
      if (authorCounts[aid] > (owner ? 60 : 30)) continue;
      selected.push(e);
    }
    const roster = identities.map(x => ({ user_id:x.user_id, username:x.username, display_name:x.display_name, country:x.country, currency_code:x.currency_code, confidence:x.confidence }));
    const storyEntries = [];
    let storyChars = 0;
    for (const e of selected) {
      const line = evidenceLine(e, ownerById, identityById);
      if (storyChars + line.length + 1 > 44000) continue;
      storyEntries.push({ evidence:e, line });
      storyChars += line.length + 1;
    }
    storyEntries.sort((a,b) => String(a.evidence.created_at).localeCompare(String(b.evidence.created_at)));
    const analysisEvidence = storyEntries.map(x => x.evidence);
    const freshEvidence = analysisEvidence.filter(e => e.isNew && !e.alreadyApplied);
    const story = storyEntries.map(x => x.line).join("\n");
    let world = (await getMeta("world")) || "(ยังไม่มี)";
    let failed = 0;
    let globalImpactByCode = {};
    if (story) {
      const catalog = todo.map(c => `${c.code} | ประเทศ=${c.country || "ไม่ระบุ"} | ชื่อ=${c.name} | อัตราปัจจุบัน=${fmt(c.rate)} USD`).join("\n");
      try {
        const brief = await askGemini(promptBrief(world, catalog, story, roster), true);
        const summary = typeof brief === "string" ? brief : brief?.summary;
        if (summary && String(summary).trim()) {
          world = String(summary).slice(0, 4000);
          await setMeta("world", world);
        }
        const impactRows = Array.isArray(brief?.currency_impacts) ? brief.currency_impacts : [];
        const suppliedEvidenceIds = new Set(analysisEvidence.map(e => String(e.message_id || "")).filter(Boolean));
        globalImpactByCode = Object.fromEntries(impactRows
          .filter(x => x && x.code && Number.isFinite(Number(x.change_pct)))
          .map(x => [String(x.code).toUpperCase(), {
            change_pct:clamp(Number(x.change_pct), -25, 25),
            confidence:clamp(Number.isFinite(Number(x.confidence)) ? Number(x.confidence) : 0.55, 0, 1),
            mode:String(x.mode || "none"), reason:String(x.reason || "").slice(0,200),
            evidence_message_ids:Array.isArray(x.evidence_message_ids) ? x.evidence_message_ids.map(String).filter(id => suppliedEvidenceIds.has(id)) : []
          }]).filter(([code, impact]) => impact.mode !== "none" && impact.evidence_message_ids.length));
        const updates = Array.isArray(brief?.identity_updates) ? brief.identity_updates : [];
        const observed = new Set(analysisEvidence.map(e => String(e.author_id)).filter(Boolean)
          .concat(analysisEvidence.flatMap(e => [...(e.mentions || []).map(String), ...usernameMentionIds(e.content, identityById)])));
        for (const u of updates) {
          const uid = String(u.user_id || "");
          const conf = Number(u.confidence || 0);
          if (!uid || !observed.has(uid) || ownerById[uid] || conf < 0.85) continue;
          const match = all.find(c => (u.currency_code && c.code === String(u.currency_code).toUpperCase()) || (u.country && String(c.country || "").toLocaleLowerCase() === String(u.country).toLocaleLowerCase()));
          if (!String(u.evidence || "").trim()) continue;
          const country = String(match?.country || u.country || "").trim();
          const code = match?.code || (u.currency_code && all.some(c => c.code === String(u.currency_code).toUpperCase()) ? String(u.currency_code).toUpperCase() : null);
          if (!country && !code) continue;
          const old = identityById[uid] || {};
          await upsertIdentity(uid, u.username || old.username, old.display_name || u.username, country || null, code || null, conf, "AI_verified_roleplay_context");
          identityById[uid] = { ...old, user_id:uid, username:u.username || old.username, country:country || old.country, currency_code:code || old.currency_code, confidence:conf, source:"AI_verified_roleplay_context" };
        }
      } catch (e) {
        failed++;
        console.error("สรุปสถานการณ์โลก:", e.message);
      }
    }

    const overview = all.map(c => `${c.code}:${fmt(c.rate)}`).join(" ");
    let n = 0;
    const changes = [];
    let completed = true;
    for (let k = 0; k < todo.length; k += 20) {
      const slice = todo.slice(k, k + 20);
      const batch = slice.map(c => ({ code:c.code, name:c.name, country:c.country, current_rate_usd:c.rate, recent_rates:([]), kind:c.kind }));
      for (const b of batch) {
        const hist = await histPts(b.code, 5);
        b.recent_rates = hist.map(h => Number(h.rate)).filter(Number.isFinite);
      }
      let arr = [];
      try {
        const out = await askGemini(promptBatch(world, overview, batch, story));
        arr = Array.isArray(out) ? out : Array.isArray(out?.results) ? out.results : [];
      } catch (e) {
        failed++;
        console.error("ชุดวิเคราะห์อัตรา:", e.message);
      }
      const statements = [];
      for (const c of slice) {
        const x = arr.find(x => String(x.code || "").toUpperCase() === c.code);
        let raw = x && Number.isFinite(Number(x.change_pct)) ? Number(x.change_pct) : 0;
        const conf = x && Number.isFinite(Number(x.confidence)) ? clamp(Number(x.confidence), 0, 1) : 0.55;
        const globalImpact = globalImpactByCode[c.code];
        const directlyLinkedFresh = relevantEvidence(c, freshEvidence, ownerById, identityById);
        const fallback = heuristicChangePct(c, freshEvidence, ownerById, identityById);
        const globalPct = globalImpact && Number.isFinite(globalImpact.change_pct) ? globalImpact.change_pct : 0;
        const suppliedIds = new Set(analysisEvidence.map(e => String(e.message_id || "")).filter(Boolean));
        const xIds = Array.isArray(x?.evidence_message_ids) ? x.evidence_message_ids.map(String).filter(id => suppliedIds.has(id)) : [];
        const citedIds = new Set([...(globalImpact?.evidence_message_ids || []), ...xIds]);
        const citedEvidence = analysisEvidence.filter(e => citedIds.has(String(e.message_id || "")) && !e.alreadyApplied);
        const citedFresh = citedEvidence.filter(e => e.isNew);
        const citedContext = citedEvidence.filter(e => !e.isNew);
        const hasFreshSupport = directlyLinkedFresh.length > 0 || citedFresh.length > 0;
        const hasContextSupport = citedContext.length > 0;
        const globalIsSupported = Boolean(globalImpact && globalImpact.mode !== "none" && globalImpact.evidence_message_ids?.length);
        // The global pass supplies cross-border links; the rate pass sizes the move; direct evidence
        // provides a deterministic fallback if the model omits a value. An unsupported model result is discarded.
        if ((!x || Math.abs(raw) < 0.2) && globalIsSupported && Math.abs(globalPct) >= 0.2) raw = globalPct;
        else if ((!x || Math.abs(raw) < 0.2) && Math.abs(fallback) >= 0.2) raw = fallback;
        else if (Math.abs(fallback) >= 4 && Math.abs(raw) < 1.5) raw = fallback;
        else if (globalIsSupported && Math.abs(globalPct) >= 2.5 && Math.abs(raw) < 1.5) raw = globalPct;
        const hasCitedSupport = citedEvidence.length > 0;
        if (!hasFreshSupport && !hasContextSupport) raw = 0;
        if (!hasFreshSupport && hasContextSupport && !(globalImpact?.mode === "ongoing" || x?.mode === "ongoing")) raw = 0;
        if (!directlyLinkedFresh.length && !hasCitedSupport) raw = 0;
        if (globalImpact?.mode === "none" && !directlyLinkedFresh.length && !xIds.length) raw = 0;
        const zeroReason = explicitZeroAnnouncement(c, freshEvidence);
        if (zeroReason) {
          if (Number(c.rate) !== 0) {
            const old = Number(c.rate);
            await persistZeroCurrency(c.code, `ประกาศจากผู้สร้างสกุล: ${zeroReason}`);
            zeroStates.set(c.code, `ประกาศจากผู้สร้างสกุล: ${zeroReason}`);
            changes.push({ code:c.code, o:old, n:0, reason:"ประกาศอย่างเป็นทางการของผู้สร้างสกุล" });
            n++;
          }
          continue;
        }
        if (!Number.isFinite(raw) || Math.abs(raw) < 0.05) continue;
        if (Number(c.rate) <= 0) {
          const recovery = Number(x?.recovery_rate_usd);
          const recoveryEvidence = relevantEvidence(c, analysisEvidence, ownerById).some(e => /(ฟื้นฟู|กลับมาดำเนินการ|ยกเลิกภาวะล้มละลาย|ปรับโครงสร้างหนี้สำเร็จ|กลับมามีมูลค่า|recovery|reopen|debt restructuring completed)/i.test(e.content));
          if (!(recovery > 0 && recoveryEvidence && raw > 0)) continue;
          const nr = p8(recovery);
          statements.push(`update currencies set rate=${nr} where code=${sq(c.code)};`);
          statements.push(`delete from meta where k=${sq(zeroMetaKey(c.code))};`);
          statements.push(`insert into rate_history (code,rate,forecast,reason) values (${sq(c.code)},${nr},${nr},${sq(String(x?.reason || "กลับมามีมูลค่าตามข้อมูลการฟื้นตัว").slice(0,200))});`);
          changes.push({ code:c.code, o:0, n:nr, reason:String(x?.reason || "กลับมามีมูลค่า") });
          n++;
          continue;
        }
        const modifierEvidence = [...directlyLinkedFresh, ...citedEvidence];
        const mods = impactModifiers(c, modifierEvidence, ownerById, identityById);
        const useGlobalConf = globalImpact?.confidence;
        const combinedConfidence = Math.max(conf, Number.isFinite(useGlobalConf) ? useGlobalConf : 0);
        const confidenceFactor = 0.65 + 0.35 * combinedConfidence;
        const proposalOnly = [globalImpact?.mode, x?.mode].includes("proposal") || [...directlyLinkedFresh, ...citedFresh].some(e => isProposalOnly(e.content));
        // Limits are per currency rather than global. An unrelated economic post cannot unlock a large move everywhere.
        const dailyLimit = proposalOnly ? 2.5 : hasFreshSupport ? 35 : hasContextSupport ? 1.25 : 0;
        const effectivePct = clamp(raw * confidenceFactor * mods.multiplier, -dailyLimit, dailyLimit);
        const nr = p8(Number(c.rate) * (1 + effectivePct / 100));
        if (!Number.isFinite(nr) || nr <= 0 || Math.abs(pct(nr, c.rate)) < 0.05) continue;
        const reason = String(x?.reason || (fallback ? "ประเมินจากเหตุการณ์เศรษฐกิจที่ตรวจพบในช่องที่ติดตาม" : "ประเมินจากสถานการณ์โลกและช่องทางส่งผ่านผลกระทบ" )).slice(0,200);
        statements.push(`update currencies set rate=${nr} where code=${sq(c.code)};`);
        statements.push(`insert into rate_history (code,rate,forecast,reason) values (${sq(c.code)},${nr},${nr},${sq(reason)});`);
        changes.push({ code:c.code, o:Number(c.rate), n:nr, reason });
        n++;
      }
      if (statements.length) await q(statements.join("\n"));
      if (k + 20 < todo.length) await sleep(3500);
    }

    // Mark processed evidence only after rate evaluation has completed; reacted-to messages
    // reset their own analyzed flag and are reconsidered on the next pass.
    if (completed) {
      const evidenceIds = analysisEvidence.filter(e => e.message_id && !String(e.message_id).startsWith("legacy-")).map(e => String(e.message_id));
      for (let k = 0; k < evidenceIds.length; k += 100) {
        const group = evidenceIds.slice(k,k+100).map(x => sq(x)).join(",");
        if (group) await q(`update world_evidence set analyzed=1 where message_id in (${group})`);
      }
      const legacyIds = analysisEvidence.map(e => e.legacy_event_id).filter(Boolean).map(Number);
      for (let k = 0; k < legacyIds.length; k += 100) {
        const group = legacyIds.slice(k,k+100).join(",");
        if (group) await q(`update events set analyzed=1 where id in (${group})`);
      }
      // Legacy event rows already represented in world_evidence are redundant and safe to close.
      try {
        await q(`update events as e set analyzed=1 where e.analyzed=0 and e.id<=? and exists (
          select 1 from world_evidence w where w.content=e.content and w.channel_name=e.channel and w.author_id=cast(e.author_id as text)
        )`, [maxId]);
      } catch {
        await q(`update events as e set analyzed=1 where e.analyzed=0 and e.id<=? and exists (
          select 1 from world_evidence w where w.content=e.content and w.channel_name=e.channel and w.display_name=e.author
        )`, [maxId]);
      }
      // System-generated AWB event records already had their direct rate change applied.
      await q("update events set analyzed=1 where id<=? and (channel='AWB' or author='AWB EVENT')", [maxId]);
    }
    await q("delete from world_evidence where analyzed=1 and created_at < datetime('now','-30 day')");
    await q("delete from world_votes where created_at < datetime('now','-30 day')");
    await q("delete from events where analyzed=1 and created_at < datetime('now','-7 day')");
    return { n, events:freshEvidence.length, context:analysisEvidence.length - freshEvidence.length, failed, changes, world: story ? world : "" };
  } finally { running = false; }
}

// ================= สกุลเงินจริง (Frankfurter) =================
async function syncReal() {
  const rs = await q("select code from currencies where kind='real'");
  for (const r of rs) {
    const d = await (await fetch(`${FX}/rate/USD/${r.code}`)).json();
    if (!(Number(d.rate) > 0)) continue;
    const u = p8(1 / Number(d.rate));
    await q("update currencies set rate=? where code=?", [u, r.code]);
    await q("insert into rate_history (code,rate,forecast,reason) values (?,?,?,?)", [r.code, u, u, "ข้อมูลจริงจาก Frankfurter"]);
  }
}

// ================= แจ้งเตือน / ประกาศ =================
let bot;
async function dm(uid, payload) {
  try {
    if ((await getMeta("dm:" + uid)) === "0") return false;
    const u = await bot.users.fetch(uid);
    await u.send(payload);
    return true;
  } catch { return false; }
}
async function announce(payload) {
  try {
    const id = await getMeta("announce");
    if (!id) return false;
    const ch = await bot.channels.fetch(id);
    await ch.send({ ...payload, allowedMentions: payload.allowedMentions || { parse: [] } });
    return true;
  } catch (e) { console.error("announce:", e.message); return false; }
}

function reportEmbed(r, title) {
  const ch = [...r.changes].sort((a, b) => Math.abs(pct(b.n, b.o)) - Math.abs(pct(a.n, a.o))).slice(0, 12);
  const e = new EmbedBuilder().setColor(COL.blue).setTitle(`📊 ${title}`)
    .setDescription(`อัตราแลกเปลี่ยนที่เปลี่ยนแปลง: **${r.n}** สกุล · หลักฐานใหม่ที่ประเมิน: **${r.events}** รายการ` + (r.context ? ` · บริบทต่อเนื่อง: **${r.context}** รายการ` : "") + (r.failed ? `\n⚠️ ชุดวิเคราะห์ที่มีข้อผิดพลาด: ${r.failed}` : ""))
    .setFooter(foot()).setTimestamp();
  if (r.world && r.world !== "(ยังไม่มี)") e.addFields({ name: "🌍 สถานการณ์โลก", value: r.world.slice(0, 900) });
  if (ch.length) {
    e.addFields({ name: "🔥 เปลี่ยนมากสุด", value: ch.slice(0, 6).map(x => `${arrow(pct(x.n, x.o))} **${x.code}** ${sgn(pct(x.n, x.o))} → ${fmt(x.n)} USD`).join("\n") });
    e.setImage(barURL(ch.map(x => x.code), ch.map(x => +pct(x.n, x.o).toFixed(2))));
  }
  return e;
}

async function notifyChanges(changes) {
  try {
    const big = changes.filter(x => Math.abs(pct(x.n, x.o)) >= ALERT_PCT);
    if (!big.length) return;
    const own = Object.fromEntries((await q("select code,owner_id from currencies where owner_id is not null")).map(r => [r.code, r.owner_id]));
    let sent = 0;
    for (const x of big) {
      if (!own[x.code] || sent >= 20) continue;
      const p = pct(x.n, x.o), pts = (await histPts(x.code, 20)).map(h => h.rate);
      const ok = await dm(own[x.code], { embeds: [new EmbedBuilder().setColor(p >= 0 ? COL.up : COL.down)
        .setTitle(`🔔 ค่าเงิน ${x.code} เปลี่ยนแปลงมาก`)
        .setDescription(`# ${fmt(x.n)} USD\n${arrow(p)} **${sgn(p)}** (เดิม ${fmt(x.o)})`)
        .setImage(lineURL(pts, null, p >= 0, 560, 220)).setFooter({ text: "ปิดการแจ้งเตือนด้วย /notify" })] });
      if (ok) { sent++; await sleep(1000); }
    }
  } catch (e) { console.error("notifyChanges:", e.message); }
}

let immediateAnalysisTimer = null;
let immediateAnalysisReason = "";
function scheduleImmediateAnalysis(reason) {
  immediateAnalysisReason = String(reason || "เหตุการณ์สำคัญ");
  if (immediateAnalysisTimer) clearTimeout(immediateAnalysisTimer);
  immediateAnalysisTimer = setTimeout(async () => {
    immediateAnalysisTimer = null;
    if (running) {
      scheduleImmediateAnalysis(immediateAnalysisReason);
      return;
    }
    const trigger = immediateAnalysisReason;
    try {
      await flush();
      const r = await analyze();
      console.log(`วิเคราะห์เร่งด่วน (${trigger}):`, r.n, "สกุลเปลี่ยนอัตรา");
      if (r.n || r.events || r.world) await announce({ embeds:[reportEmbed(r, "รายงานวิเคราะห์สถานการณ์เร่งด่วน")] });
      await notifyChanges(r.changes);
    } catch (e) {
      console.error("วิเคราะห์เร่งด่วน:", e.message);
      if (/กำลังวิเคราะห์อยู่/.test(e.message)) scheduleImmediateAnalysis(trigger);
    }
  }, 20000);
}

async function ensureDaily() {
  try {
    if ((await getMeta("last_auto")) === today()) return;
    await setMeta("last_auto", today());
    await syncReal().catch(e => console.error("syncReal:", e.message));
    const r = await analyze();
    console.log("วิเคราะห์อัตโนมัติ:", r.n, "สกุล");
    await announce({ embeds: [reportEmbed(r, "รายงานตลาดประจำวัน")] });
    notifyChanges(r.changes);
  } catch (e) {
    console.error("ensureDaily:", e.message);
    await q("delete from meta where k='last_auto'").catch(() => {});
  }
}

// ================= ระบบเหตุการณ์ =================
function pickEvent() {
  const tot = EVENTS.reduce((s, e) => s + e.w, 0);
  let r = Math.random() * tot;
  const ev = EVENTS.find(e => (r -= e.w) < 0) || EVENTS[0];
  const impact = Math.round((ev.imp[0] + Math.random() * (ev.imp[1] - ev.imp[0])) * 10) / 10;
  return { ...ev, impact };
}
const row = (...b) => new ActionRowBuilder().addComponents(...b);
const btn = (id, label, style) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);

async function applyAutomaticEvent(c, { manual = false } = {}) {
  await hydrateCurrency(c);
  if (!c || !c.owner_id || c.locked || c.kind === "real" || Number(c.rate) <= 0) return null;
  const ev = pickEvent();
  const nr = p8(Number(c.rate) * (1 + ev.impact / 100));
  const body = ev.desc.replaceAll("{c}", c.country || c.name);
  const now = sqlTime(Date.now());
  await q("update currencies set rate=? where code=?", [nr, c.code]);
  await q("insert into rate_history (code,rate,forecast,reason) values (?,?,?,?)",
    [c.code,nr,nr,`เหตุการณ์เศรษฐกิจ AWB: ${ev.title} (${sgn(ev.impact)})`.slice(0,200)]);
  await q("insert into awb_events (code,owner_id,type,title,body,impact,expires_at) values (?,?,?,?,?,?,?)",
    [c.code,c.owner_id,ev.id,ev.title,body,ev.impact,now]);
  const [rowEvent] = await q("select id from awb_events where code=? order by id desc limit 1", [c.code]);
  if (rowEvent) await q("update awb_events set status='accepted', decided_at=datetime('now') where id=?", [rowEvent.id]);
  const pts = (await histPts(c.code, 30)).map(h => Number(h.rate)).filter(Number.isFinite);
  const positive = ev.impact >= 0;
  const embed = new EmbedBuilder().setColor(positive ? COL.up : COL.down)
    .setTitle(`${ev.icon || "📊"} รายงานเหตุการณ์เศรษฐกิจ · ${c.code}`)
    .setDescription(`**${ev.title}**\n${body}\n\nอัตราเดิม: ${fmt(c.rate)} USD\nอัตราปัจจุบัน: **${fmt(nr)} USD**\nการเปลี่ยนแปลง: ${arrow(ev.impact)} **${sgn(ev.impact)}**`)
    .setImage(lineURL(pts,null,positive,560,220)).setFooter(foot()).setTimestamp();
  await announce({ embeds:[embed] });
  return { event:ev, old:Number(c.rate), rate:nr, embed, manual };
}

async function tickEvents() {
  try {
    if ((await getMeta("events_on")) === "0") return;
    await q("update awb_events set status='expired', decided_at=datetime('now') where status='pending'");
    const cand = await q(`select c.code,c.name,c.country,c.rate,c.owner_id,c.locked,coalesce(c.kind,'rp') as kind
      from currencies c where c.owner_id is not null and c.locked=0 and coalesce(c.kind,'rp')='rp'
      and c.created_at <= datetime('now','-3 day')
      and exists (select 1 from contracts k where k.user_id=c.owner_id and k.code=c.code and k.version=?)
      and not exists (select 1 from awb_events e where e.code=c.code and e.created_at > datetime('now','-5 day'))`, [CONTRACT_VERSION]);
    let made = 0;
    for (const raw of cand) {
      if (made >= 3) break;
      if (Math.random() >= 1 / (24 * EVENT_DAYS)) continue;
      const c = await hydrateCurrency(raw);
      if (Number(c.rate) <= 0) continue;
      const result = await applyAutomaticEvent(c);
      if (result) { made++; await sleep(700); }
    }
  } catch (e) { console.error("tickEvents:", e.message); }
}

// Buttons issued by the old per-event acceptance system are intentionally disabled.
// Under contract v2.1, events and their economic effects are handled automatically.
async function onEventButton(i, act, id) {
  await i.deferUpdate();
  const [ev] = await q("select * from awb_events where id=?", [id]);
  if (!ev) return i.editReply({ content:"รายการนี้ไม่พบแล้ว", embeds:[], components:[] });
  await q("update awb_events set status='expired', decided_at=coalesce(decided_at,datetime('now')) where id=? and status='pending'", [id]);
  return i.editReply({ content:"รายการตอบรับรายเหตุการณ์จากระบบเดิมถูกยุติแล้ว ผลทางเศรษฐกิจของระบบใหม่เป็นไปตามข้อตกลงฉบับ 2.1 โดยอัตโนมัติ", embeds:[], components:[] });
}

// ================= สัญญา + สร้างสกุลเงิน =================
const pending = new Map();
setInterval(() => { for (const [k, v] of pending) if (v.exp < Date.now()) pending.delete(k); }, 600000);

async function onSign(i, act, token) {
  await i.deferUpdate();
  const p = pending.get(token);
  if (!p || p.exp < Date.now()) { pending.delete(token); return i.editReply({ content: "⌛ แบบฟอร์มหมดอายุ ใช้ /createcurrency ใหม่", embeds: [], components: [] }); }
  if (i.user.id !== p.uid) return i.followUp({ content: "ปุ่มนี้ไม่ใช่ของคุณ", ...eph });
  pending.delete(token);
  if (act === "n") return i.editReply({ content: "ยกเลิกการสร้างสกุลเงินแล้ว", embeds: [], components: [] });
  const [mine] = await q("select code from currencies where owner_id=?", [p.uid]);
  if (mine) return i.editReply({ content: `คุณมีสกุล ${mine.code} แล้ว (1 บัญชี = 1 สกุล)`, embeds: [], components: [] });
  try {
    await q("insert into currencies (code,name,country,rate,owner_id) values (?,?,?,?,?)", [p.code, p.name, p.country, p.usd, p.uid]);
  } catch { return i.editReply({ content: "รหัสนี้ถูกใช้แล้ว ลอง /createcurrency ใหม่ด้วยรหัสอื่น", embeds: [], components: [] }); }
  await q("insert into contracts (user_id,code,version) values (?,?,?)", [p.uid, p.code, CONTRACT_VERSION]);
  await q("insert into rate_history (code,rate,forecast,reason) values (?,?,?,?)", [p.code, p.usd, p.usd, "ตั้งค่าเริ่มต้นโดยผู้สร้าง"]);
  await i.editReply({ content: "", embeds: [new EmbedBuilder().setColor(COL.up).setTitle("✅ ลงนามสัญญาและสร้างสกุลเงินสำเร็จ")
    .setDescription(`ยินดีต้อนรับสู่ AWB\n**${p.code}** · ${p.name}\n1 ${p.code} = ${fmt(p.usd)} USD\nดูอัตราและสถานะข้อตกลงด้วย /mycurrency · ผลทางเศรษฐกิจของระบบจะดำเนินการโดยอัตโนมัติ`).setFooter(foot())], components: [] });
  await i.followUp({ embeds: [new EmbedBuilder().setColor(COL.blue).setTitle("🏦 สกุลเงินใหม่เปิดตัว")
    .setDescription(`# ${p.code}\n**${p.name}** · ${p.country}\n1 ${p.code} = **${fmt(p.usd)} USD**`)
    .setImage(lineURL([p.usd, p.usd], null, true, 560, 160)).setFooter(foot()).setTimestamp()], allowedMentions: { parse: [] } });
}

async function onContractButton(i, act, code) {
  await i.deferUpdate();
  if (act !== "sign") return i.editReply({ content:"คำสั่งลงนามไม่ถูกต้อง", embeds:[], components:[] });
  const [c] = await q("select code,name,country,owner_id from currencies where owner_id=? and code=?", [i.user.id,String(code).toUpperCase()]);
  if (!c) return i.editReply({ content:"สกุลเงินนี้ไม่ใช่ของบัญชีคุณ", embeds:[], components:[] });
  const [last] = await q("select version from contracts where user_id=? and code=? order by id desc limit 1", [i.user.id,c.code]);
  if (last?.version === CONTRACT_VERSION) return i.editReply({ content:`คุณลงนามข้อตกลงฉบับ ${CONTRACT_VERSION} แล้ว`, embeds:[], components:[] });
  await q("insert into contracts (user_id,code,version) values (?,?,?)", [i.user.id,c.code,CONTRACT_VERSION]);
  await q("update awb_events set status='expired',decided_at=datetime('now') where code=? and status='pending'", [c.code]);
  return i.editReply({ content:`บันทึกการลงนามข้อตกลงฉบับ ${CONTRACT_VERSION} สำหรับ ${c.code} แล้ว ต่อจากนี้ระบบจะวิเคราะห์และปรับผลทางเศรษฐกิจตามหลักเกณฑ์ร่วมโดยอัตโนมัติ ไม่ต้องยืนยันผ่าน DM เป็นรายเหตุการณ์`, embeds:[], components:[] });
}

// ================= คำสั่ง =================
const codeOpt = o => o.setName("code").setDescription("รหัสสกุลเงิน เช่น USD").setRequired(true);
const chOpt = o => o.setName("channel").setDescription("ห้อง หมวดหมู่ หรือฟอรัม").setRequired(true)
  .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildForum, ChannelType.GuildCategory);
const usdOpt = o => o.setName("usd").setDescription("1 หน่วย = กี่ดอลลาร์").setRequired(true).setMinValue(0.0001).setMaxValue(10000);
const commands = [
  new SlashCommandBuilder().setName("help").setDescription("คู่มือการใช้งาน AWB"),
  new SlashCommandBuilder().setName("rate").setDescription("ดูอัตราปัจจุบันและแนวโน้มย้อนหลัง").addStringOption(codeOpt),
  new SlashCommandBuilder().setName("market").setDescription("ภาพรวมตลาด สกุลที่ขึ้นลงแรง"),
  new SlashCommandBuilder().setName("convert").setDescription("แปลงสกุลเงิน พร้อมกราฟคู่เงิน")
    .addNumberOption(o => o.setName("amount").setDescription("จำนวน").setRequired(true))
    .addStringOption(o => o.setName("from").setDescription("จากสกุล").setRequired(true))
    .addStringOption(o => o.setName("to").setDescription("เป็นสกุล").setRequired(true)),
  new SlashCommandBuilder().setName("createcurrency").setDescription("สร้างสกุลเงินและลงนามข้อตกลงระบบเศรษฐกิจ")
    .addStringOption(o => o.setName("code").setDescription("รหัส 3 ตัวอักษร เช่น XYZ").setRequired(true).setMinLength(3).setMaxLength(3))
    .addStringOption(o => o.setName("name").setDescription("ชื่อสกุลเงิน").setRequired(true).setMaxLength(40))
    .addStringOption(o => o.setName("country").setDescription("ประเทศ").setRequired(true).setMaxLength(40))
    .addNumberOption(usdOpt),
  new SlashCommandBuilder().setName("mycurrency").setDescription("ดูสกุลเงินและสถานะข้อตกลงของคุณ"),
  new SlashCommandBuilder().setName("events").setDescription("ข่าวเศรษฐกิจที่ระบบดำเนินผลแล้ว"),
  new SlashCommandBuilder().setName("notify").setDescription("เปิด/ปิดการแจ้งเตือนเมื่ออัตราเปลี่ยนมากทาง DM")
    .addBooleanOption(o => o.setName("on").setDescription("เปิดการแจ้งเตือน").setRequired(true)),
  new SlashCommandBuilder().setName("analyze").setDescription("สั่งวิเคราะห์ทันที (แอดมิน)").setDefaultMemberPermissions(ADMIN),
  new SlashCommandBuilder().setName("setrate").setDescription("ตั้งค่าเงินเอง (แอดมิน)").setDefaultMemberPermissions(ADMIN)
    .addStringOption(codeOpt).addNumberOption(usdOpt).addBooleanOption(o => o.setName("lock").setDescription("ล็อกไม่ให้ AI แก้")),
  new SlashCommandBuilder().setName("delcurrency").setDescription("ลบสกุลเงิน (แอดมิน)").setDefaultMemberPermissions(ADMIN).addStringOption(codeOpt),
  new SlashCommandBuilder().setName("addreal").setDescription("เพิ่มสกุลเงินจริงจาก Frankfurter (แอดมิน)").setDefaultMemberPermissions(ADMIN).addStringOption(codeOpt),
  new SlashCommandBuilder().setName("announce").setDescription("ตั้งห้องประกาศข่าว/รายงานตลาด (แอดมิน)").setDefaultMemberPermissions(ADMIN)
    .addChannelOption(o => o.setName("channel").setDescription("ห้องประกาศ (เว้นว่าง = ปิด)").addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)),
  new SlashCommandBuilder().setName("event").setDescription("ควบคุมระบบเหตุการณ์ (แอดมิน)").setDefaultMemberPermissions(ADMIN)
    .addSubcommand(s => s.setName("trigger").setDescription("สร้างเหตุการณ์และปรับอัตราอัตโนมัติให้สกุลนี้ทันที").addStringOption(codeOpt))
    .addSubcommand(s => s.setName("toggle").setDescription("เปิด/ปิดการสุ่มเหตุการณ์").addBooleanOption(o => o.setName("on").setDescription("เปิดระบบ").setRequired(true)))
    .addSubcommand(s => s.setName("status").setDescription("ดูสถานะระบบเหตุการณ์")),
  new SlashCommandBuilder().setName("watch").setDescription("ตั้งค่าห้องที่บอทอ่าน (แอดมิน)").setDefaultMemberPermissions(ADMIN)
    .addSubcommand(s => s.setName("add").setDescription("ให้บอทอ่านห้องหรือหมวดหมู่นี้").addChannelOption(chOpt))
    .addSubcommand(s => s.setName("ignore").setDescription("ยกเว้นห้องหรือหมวดหมู่นี้ (ชนะการอ่านทั้งหมวด)").addChannelOption(chOpt))
    .addSubcommand(s => s.setName("remove").setDescription("เอาออกจากรายการ").addChannelOption(chOpt))
    .addSubcommand(s => s.setName("list").setDescription("ดูรายการทั้งหมด")),
].map(c => c.setDMPermission(false));

const ADMIN_CMDS = new Set(["analyze", "setrate", "delcurrency", "addreal", "announce", "event", "watch"]);
const EPH = new Set(["watch", "createcurrency", "help", "notify", "announce", "event"]);
let lastRun = 0;

async function onCommand(i) {
  const n = i.commandName;
  if (ADMIN_CMDS.has(n) && !i.memberPermissions?.has(ADMIN)) return i.reply({ content: "เฉพาะแอดมิน", ...eph });
  await i.deferReply(EPH.has(n) ? eph : {});
  const say = c => i.editReply(typeof c === "string"
    ? { content: c.slice(0, 1990), allowedMentions: { parse: [] } }
    : { content: null, ...c, allowedMentions: { parse: [] } });
  try {
    if (n === "help") {
      return say({ embeds: [new EmbedBuilder().setColor(COL.blue).setTitle("📖 คู่มือ AWB · Anijin World Bank")
        .setDescription("ระบบอัตราแลกเปลี่ยนของโลกโรลเพลย์ อัตราทุกสกุลอ้างอิง USD ระบบวิเคราะห์สถานการณ์จากช่องที่ติดตามทุกวันเวลา 00:00 น. และวิเคราะห์เร่งด่วนเมื่อผู้สร้างสกุลมีประกาศเศรษฐกิจสำคัญ")
        .addFields(
          { name: "ผู้เล่น", value: "`/createcurrency` สร้างสกุลและลงนามข้อตกลง\n`/mycurrency` สกุลและสถานะข้อตกลง\n`/rate` อัตราปัจจุบันและแนวโน้มย้อนหลัง\n`/convert` แปลงสกุล\n`/market` ภาพรวมตลาด\n`/events` เหตุการณ์เศรษฐกิจที่มีผลแล้ว\n`/notify` เปิด/ปิดการแจ้งเตือนเมื่ออัตราเปลี่ยนมาก" },
          { name: "ระบบวิเคราะห์สถานการณ์โลก", value: "ระบบนำข้อความจากทุกห้องที่ตั้งด้วย `/watch` มาวิเคราะห์ร่วมกับสถานการณ์เดิม ความเชื่อมโยงระหว่างประเทศ ผู้เขียน และประวัติอัตรา วิเคราะห์ทุกวันเวลา 00:00 น. พร้อมวิเคราะห์เร่งด่วนเมื่อผู้สร้างสกุลประกาศเรื่องเศรษฐกิจสำคัญ เครื่องหมาย ✅/☑️/✔️ บนข้อความที่ติดตามจะใช้เป็นหลักฐานแรงสนับสนุนประกอบการประเมิน ผลทางอัตราไม่ต้องรอการยืนยันผ่าน DM รายเหตุการณ์" },
          { name: "ผู้ดูแลระบบ", value: "`/watch` ตั้งห้องที่อ่าน · `/analyze` วิเคราะห์ทันที\n`/setrate` `/delcurrency` `/addreal`\n`/announce` ห้องประกาศ · `/event` ควบคุมเหตุการณ์อัตโนมัติ" })
        .setFooter(foot())] });
    }
    if (n === "rate") {
      const [c] = await q("select * from currencies where code=?", [i.options.getString("code").toUpperCase()]);
      if (!c) return say("ไม่พบสกุลเงินนี้");
      return say({ embeds: [await rateEmbed(c)] });
    }
    if (n === "market") {
      const rs = await q("select c.code,c.name,c.rate,(select h.rate from rate_history h where h.code=c.code order by h.id desc limit 1 offset 1) as prev from currencies c where c.code!='USD'");
      if (!rs.length) return say("ยังไม่มีสกุลเงินในตลาด");
      const zeroStates = await loadZeroStates();
      const ms = rs.map(r => { const rate = zeroStates.has(r.code) ? 0 : Number(r.rate); return { ...r, rate, p: r.prev !== null && r.prev !== undefined ? pct(rate, Number(r.prev)) : 0 }; }).sort((a, b) => b.p - a.p);
      const top = [...ms.slice(0, 6), ...ms.slice(-6)].filter((x, k, arr) => arr.findIndex(y => y.code === x.code) === k);
      const line = x => `${arrow(x.p)} **${x.code}** ${fmt(x.rate)} USD (${sgn(x.p)})`;
      const e = new EmbedBuilder().setColor(COL.blue).setTitle("📊 ตลาดสกุลเงิน AWB").setDescription(`มีทั้งหมด **${rs.length}** สกุล`)
        .addFields(
          { name: "🚀 ขึ้นแรง", value: ms.slice(0, 5).filter(x => x.p > 0).map(line).join("\n") || "-" },
          { name: "🔻 ลงแรง", value: ms.slice(-5).reverse().filter(x => x.p < 0).map(line).join("\n") || "-" },
          { name: "💎 มูลค่าสูงสุด", value: [...rs].sort((a, b) => b.rate - a.rate).slice(0, 5).map(x => `**${x.code}** ${fmt(x.rate)} USD`).join("\n") })
        .setImage(barURL(top.map(x => x.code), top.map(x => +x.p.toFixed(2)))).setFooter(foot()).setTimestamp();
      if (E.SITE_URL) e.setURL(E.SITE_URL);
      return say({ embeds: [e] });
    }
    if (n === "convert") {
      const amt = i.options.getNumber("amount");
      const [a] = await q("select * from currencies where code=?", [i.options.getString("from").toUpperCase()]);
      const [b] = await q("select * from currencies where code=?", [i.options.getString("to").toUpperCase()]);
      if (!a || !b) return say("ไม่พบสกุลเงิน (สกุลเงินจริงให้แอดมินเพิ่มด้วย /addreal ก่อน)");
      await Promise.all([hydrateCurrency(a), hydrateCurrency(b)]);
      if (Number(b.rate) <= 0) return say(`ไม่สามารถแปลงเป็น ${b.code} ได้ เนื่องจากสกุลปลายทางไม่มีมูลค่าที่ใช้คำนวณอัตราแลกเปลี่ยน`);
      const r = Number(a.rate) <= 0 ? 0 : Number(a.rate) / Number(b.rate);
      const pts = await pairPts(a, b), tr = pct(pts.at(-1), pts[0]);
      const reverse = r > 0 ? `1 ${b.code} = ${fmt(1 / r)} ${a.code}` : `ไม่สามารถคำนวณอัตราย้อนกลับจาก ${a.code} ได้`;
      return say({ embeds: [new EmbedBuilder().setColor(tr >= 0 ? COL.up : COL.down).setTitle(`💱 ${a.code} → ${b.code}`)
        .setDescription(`## ${fmt(amt)} ${a.code} = ${fmt(amt * r)} ${b.code}`)
        .addFields({ name: "อัตรา", value: `1 ${a.code} = ${fmt(r)} ${b.code}`, inline: true },
          { name: "ย้อนกลับ", value: reverse, inline: true },
          { name: "แนวโน้ม", value: sgn(tr), inline: true })
        .setImage(lineURL(pts, null, tr >= 0)).setFooter(foot()).setTimestamp()] });
    }
    if (n === "createcurrency") {
      const code = i.options.getString("code").toUpperCase();
      if (!/^[A-Z]{3}$/.test(code) || code === "USD") return say("รหัสต้องเป็นอังกฤษ 3 ตัว และห้ามใช้ USD");
      const [mine] = await q("select code from currencies where owner_id=?", [i.user.id]);
      if (mine) return say(`คุณมีสกุล ${mine.code} แล้ว (1 บัญชี = 1 สกุล)`);
      const [dup] = await q("select code from currencies where code=?", [code]);
      if (dup) return say("รหัสนี้ถูกใช้แล้ว");
      const p = { uid: i.user.id, code, name: i.options.getString("name"), country: i.options.getString("country"),
        usd: i.options.getNumber("usd"), exp: Date.now() + 10 * 60000 };
      const token = crypto.randomBytes(6).toString("hex");
      pending.set(token, p);
      return say({ embeds: [new EmbedBuilder().setColor(COL.gold).setTitle("📜 ข้อตกลงการเข้าร่วมระบบเศรษฐกิจโรลเพลย์ · AWB")
        .setDescription(CONTRACT_TEXT)
        .addFields({ name: "สกุลเงินที่จะสร้าง", value: `**${code}** · ${p.name} (${p.country})\n1 ${code} = ${fmt(p.usd)} USD` })
        .setFooter({ text: `สัญญา v${CONTRACT_VERSION} · กดลงนามภายใน 10 นาที` })],
        components: [row(btn(`sg:y:${token}`, "✍️ ลงนามและสร้างสกุลเงิน", ButtonStyle.Success), btn(`sg:n:${token}`, "ยกเลิก", ButtonStyle.Secondary))] });
    }
    if (n === "mycurrency") {
      const [c] = await q("select * from currencies where owner_id=?", [i.user.id]);
      if (!c) return say("คุณยังไม่มีสกุลเงิน ใช้ /createcurrency เพื่อสร้าง");
      const e = await rateEmbed(c);
      const st = await q("select status,count(*) as n from awb_events where code=? group by status", [c.code]);
      const g = s => st.find(x => x.status === s)?.n || 0;
      const [k] = await q("select signed_at,version from contracts where user_id=? order by id desc limit 1", [i.user.id]);
      e.setTitle(`🏦 สกุลเงินของคุณ · ${c.code} · ${c.name}`);
      e.addFields(
        { name: "เหตุการณ์ที่ดำเนินผลแล้ว", value: `${g("accepted")} รายการ`, inline:true },
        { name: "ข้อตกลงระบบเศรษฐกิจ", value: k ? `ลงนามเมื่อ <t:${unix(k.signed_at)}:D> · ฉบับ ${k.version}` : "ยังไม่มีบันทึกการลงนาม", inline:true });
      if (k?.version === CONTRACT_VERSION) return say({ embeds:[e] });
      const current = k?.version === CONTRACT_VERSION;
      const contractEmbed = new EmbedBuilder().setColor(current ? COL.blue : COL.gold)
        .setTitle(current ? `ข้อตกลงระบบเศรษฐกิจ · ฉบับ ${CONTRACT_VERSION} (ลงนามแล้ว)` : `ข้อตกลงฉบับ ${CONTRACT_VERSION} · ต้องทบทวนและลงนามหนึ่งครั้ง`)
        .setDescription(CONTRACT_TEXT).setFooter(foot());
      return say({ embeds:[e,contractEmbed], components:current ? [] : [row(btn(`ct:sign:${c.code}`, `อ่านแล้ว ยอมรับข้อตกลงฉบับ ${CONTRACT_VERSION}`, ButtonStyle.Success))] });
    }
    if (n === "events") {
      const rs = await q("select code,type,title,impact,decided_at from awb_events where status='accepted' order by id desc limit 8");
      if (!rs.length) return say("ยังไม่มีเหตุการณ์เศรษฐกิจที่บันทึกไว้");
      return say({ embeds: [new EmbedBuilder().setColor(COL.blue).setTitle("📰 เหตุการณ์เศรษฐกิจที่มีผลในระบบ")
        .setDescription(rs.map(r => `${EVENTS.find(x => x.id === r.type)?.icon || "📊"} **${r.code}** · ${r.title} ${arrow(r.impact)} **${sgn(r.impact)}** <t:${unix(r.decided_at)}:R>`).join("\n"))
        .setImage(barURL(rs.map(r => r.code), rs.map(r => r.impact))).setFooter(foot()).setTimestamp()] });
    }
    if (n === "notify") {
      const on = i.options.getBoolean("on");
      await setMeta("dm:" + i.user.id, on ? "1" : "0");
      return say({ embeds: [new EmbedBuilder().setColor(on ? COL.up : COL.gray)
        .setTitle(on ? "🔔 เปิดการแจ้งเตือนแล้ว" : "🔕 ปิดการแจ้งเตือนแล้ว")
        .setDescription(on ? "คุณจะได้รับการแจ้งเตือนทาง DM เมื่ออัตราเงินของคุณเปลี่ยนแปลงมาก"
          : "คุณจะไม่ได้รับการแจ้งเตือนทาง DM (การวิเคราะห์และปรับอัตรายังคงทำงานตามข้อตกลงระบบ)")] });
    }
    if (n === "analyze") {
      if (Date.now() - lastRun < 60000) return say("รอ 1 นาทีก่อนสั่งใหม่");
      lastRun = Date.now();
      await say("⏳ กำลังวิเคราะห์ อาจใช้เวลาหลายนาทีถ้ามีสกุลเงินมาก...");
      const r = await analyze(), emb = reportEmbed(r, "วิเคราะห์ด่วนโดยแอดมิน");
      if (i.channelId !== (await getMeta("announce"))) announce({ embeds: [emb] });
      notifyChanges(r.changes);
      return say({ embeds: [emb] });
    }
    if (n === "setrate") {
      const code = i.options.getString("code").toUpperCase();
      if (code === "USD") return say("USD คงที่");
      const usd = i.options.getNumber("usd"), lock = i.options.getBoolean("lock") ? 1 : 0;
      const [c] = await q("select * from currencies where code=?", [code]);
      if (!c) return say("ไม่พบสกุลเงิน");
      await q("update currencies set rate=?, locked=? where code=?", [usd, lock, code]);
      await clearZeroCurrency(code);
      await q("insert into rate_history (code,rate,forecast,reason) values (?,?,?,?)", [code, usd, usd, "กำหนดอัตราใหม่โดยผู้ดูแลระบบ"]);
      return say({ embeds: [await rateEmbed({ ...c, rate: usd, locked: lock })] });
    }
    if (n === "delcurrency") {
      const code = i.options.getString("code").toUpperCase();
      if (code === "USD") return say("ลบ USD ไม่ได้");
      await q("delete from currencies where code=?", [code]);
      await q("delete from rate_history where code=?", [code]);
      await clearZeroCurrency(code);
      await q("update awb_events set status='expired' where code=? and status='pending'", [code]);
      return say(`ลบ ${code} แล้ว`);
    }
    if (n === "addreal") {
      const code = i.options.getString("code").toUpperCase();
      if (!/^[A-Z]{3}$/.test(code) || code === "USD") return say("รหัสต้องเป็นอังกฤษ 3 ตัว และห้ามใช้ USD");
      const [ex] = await q("select coalesce(kind,'rp') as kind from currencies where code=?", [code]);
      if (ex && ex.kind !== "real") return say("รหัสนี้เป็นสกุลเงินในโลกโรลเพลย์แล้ว");
      const d = await (await fetch(`${FX}/rate/USD/${code}`)).json();
      if (!(Number(d.rate) > 0)) return say("ไม่พบสกุลเงินนี้ใน Frankfurter");
      const usd = p8(1 / Number(d.rate)), name = new Intl.DisplayNames(["th"], { type: "currency" }).of(code);
      const country = "สกุลเงินจริง (Frankfurter)";
      await q("insert or replace into currencies (code,name,country,rate,locked,kind) values (?,?,?,?,1,'real')", [code, name, country, usd]);
      try {
        const from = sqlTime(Date.now() - 90 * 864e5).slice(0, 10);
        const j = await (await fetch(`${FX}/rates?from=${from}&base=USD&quotes=${code}`)).json();
        const vals = rows(j).filter(x => x.v > 0 && /^\d{4}-\d\d-\d\d/.test(x.d)).slice(-90)
          .map(x => { const u = p8(1 / x.v); return `(${sq(code)},${u},${u},'ข้อมูลจริงจาก Frankfurter',${sq(x.d.slice(0, 10) + " 12:00:00")})`; });
        await q("delete from rate_history where code=?", [code]);
        if (vals.length) await q(`insert into rate_history (code,rate,forecast,reason,created_at) values ${vals.join(",")}`);
      } catch (e) { console.error("backfill:", e.message); }
      await q("insert into rate_history (code,rate,forecast,reason) values (?,?,?,?)", [code, usd, usd, "ข้อมูลจริงจาก Frankfurter"]);
      return say({ embeds: [await rateEmbed({ code, name, country, rate: usd, locked: 1 })] });
    }
    if (n === "announce") {
      const ch = i.options.getChannel("channel");
      if (!ch) { await q("delete from meta where k='announce'"); return say("ปิดห้องประกาศแล้ว"); }
      const real = await i.guild.channels.fetch(ch.id);
      try {
        await real.send({ embeds: [new EmbedBuilder().setColor(COL.blue).setTitle("📣 ห้องประกาศ AWB พร้อมใช้งาน")
          .setDescription("ข่าวด่วนเหตุการณ์และรายงานตลาดประจำวันจะแสดงที่นี่").setFooter(foot())] });
      } catch {
        return say(`ส่งข้อความใน <#${ch.id}> ไม่ได้ ให้ role ของบอทมีสิทธิ์ **View Channel, Send Messages, Embed Links** เฉพาะห้องนี้ แล้วลองใหม่`);
      }
      await setMeta("announce", ch.id);
      return say(`✅ ตั้งห้องประกาศเป็น <#${ch.id}> แล้ว`);
    }
    if (n === "event") {
      const sub = i.options.getSubcommand();
      if (sub === "toggle") {
        const on = i.options.getBoolean("on");
        await setMeta("events_on", on ? "1" : "0");
        if (!on) await q("update awb_events set status='expired',decided_at=datetime('now') where status='pending'");
        return say(on ? "✅ เปิดระบบเหตุการณ์เศรษฐกิจอัตโนมัติแล้ว" : "⏸️ ปิดการสร้างเหตุการณ์อัตโนมัติแล้ว");
      }
      if (sub === "status") {
        const on = (await getMeta("events_on")) !== "0", ann = await getMeta("announce");
        const st = await q("select status,count(*) as n from awb_events group by status");
        const g = s => st.find(x => x.status === s)?.n || 0;
        return say({ embeds: [new EmbedBuilder().setColor(on ? COL.up : COL.gray).setTitle("🎲 สถานะระบบเหตุการณ์")
          .setDescription(`ระบบ: **${on ? "เปิด" : "ปิด"}** · เหตุการณ์อัตโนมัติเฉลี่ยประมาณหนึ่งครั้งต่อสกุลในทุก ${EVENT_DAYS} วัน\nห้องประกาศ: ${ann ? `<#${ann}>` : "ยังไม่ได้ตั้ง (/announce)"}`)
          .addFields({ name: "รายการที่มีผลแล้ว", value: `${g("accepted")} · รายการระบบเดิมที่ยุติ ${g("expired")}` })
          .setImage(doughURL(g("accepted"), g("declined"), g("expired"))).setFooter(foot())] });
      }
      const [c] = await q("select code,name,country,rate,owner_id,locked,coalesce(kind,'rp') as kind from currencies where code=?", [i.options.getString("code").toUpperCase()]);
      if (!c || !c.owner_id || c.kind !== "real" && c.locked) return say("ไม่พบสกุลที่มีเจ้าของและไม่ถูกล็อก");
      if (c.kind === "real") return say("สกุลเงินจริงไม่มีเหตุการณ์");
      const [k] = await q("select version from contracts where user_id=? and code=? order by id desc limit 1", [c.owner_id,c.code]);
      if (k?.version !== CONTRACT_VERSION) return say(`เจ้าของสกุล ${c.code} ต้องทบทวนและลงนามข้อตกลงฉบับ ${CONTRACT_VERSION} ผ่าน /mycurrency ก่อนเปิดใช้เหตุการณ์อัตโนมัติ`);
      await hydrateCurrency(c);
      const result = await applyAutomaticEvent(c, { manual:true });
      if (!result) return say("สกุลนี้ไม่สามารถรับเหตุการณ์อัตโนมัติได้ในสถานะปัจจุบัน");
      await notifyChanges([{ code:c.code, o:result.old, n:result.rate }]);
      return say({ embeds:[result.embed] });
    }
    if (n === "watch") {
      const sub = i.options.getSubcommand();
      if (sub === "list") {
        const rs = await q("select id,kind,mode from watch_channels order by kind desc");
        if (!rs.length) return say("ยังไม่ได้ตั้งห้องที่ให้บอทอ่าน ใช้ /watch add เพื่อเริ่ม");
        const f = m => rs.filter(r => r.mode === m).map(r => `${r.kind === "category" ? "📁" : "#️⃣"} <#${r.id}>`).join("\n") || "-";
        return say(`**อ่านอยู่**\n${f("watch")}\n\n**ยกเว้น**\n${f("ignore")}`);
      }
      const ch = await i.guild.channels.fetch(i.options.getChannel("channel").id);
      const kind = ch.type === ChannelType.GuildCategory ? "category" : "channel";
      if (sub === "remove") {
        await q("delete from watch_channels where id=?", [ch.id]); await loadWatch();
        return say(`เอา <#${ch.id}> ออกจากรายการแล้ว`);
      }
      const mode = sub === "add" ? "watch" : "ignore";
      await q("insert or replace into watch_channels (id,name,kind,mode,added_by) values (?,?,?,?,?)", [ch.id, ch.name, kind, mode, i.user.id]);
      await loadWatch();
      if (mode === "watch") await backfillWatchedHistory();
      let warn = "";
      if (mode === "watch") {
        const me = await i.guild.members.fetchMe();
        if (!ch.permissionsFor(me)?.has(PermissionFlagsBits.ViewChannel)) warn = "\n⚠️ บอทยังมองไม่เห็นที่นี่ ให้ role ของบอทมีสิทธิ์ View Channel";
      }
      return say(`${mode === "watch" ? "✅ อ่าน" : "🚫 ยกเว้น"} ${kind === "category" ? "ทั้งหมวด " : ""}<#${ch.id}>${warn}`);
    }
  } catch (e) {
    console.error(e);
    say("เกิดข้อผิดพลาด: " + String(e.message).slice(0, 150)).catch(() => {});
  }
}

// ================= เริ่มบอท =================
bot = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.GuildMessageReactions, GatewayIntentBits.MessageContent],
  partials: [Partials.Channel, Partials.Message, Partials.Reaction, Partials.User]
});

bot.once(Events.ClientReady, async () => {
  try {
    for (const g of bot.guilds.cache.values()) if (g.id !== E.GUILD_ID) g.leave();
    const g = await bot.guilds.fetch(E.GUILD_ID);
    const json = commands.map(c => c.toJSON());
    const h = crypto.createHash("sha1").update(JSON.stringify(json)).digest("hex");
    if ((await getMeta("cmd_hash").catch(() => null)) !== h) { await g.commands.set(json); await setMeta("cmd_hash", h).catch(() => {}); }
    console.log("ลงทะเบียนคำสั่งแล้ว:", json.length);
  } catch (e) { console.error("ลงทะเบียนคำสั่งไม่สำเร็จ:", e.message); }
  try {
    await ensureAnalysisSchema();
    await loadWatch();
    await backfillWatchedHistory();
    console.log(`พร้อมใช้งาน: ${bot.user.tag} | ห้องที่อ่าน ${watch.size} | ยกเว้น ${ignore.size}`);
  } catch (e) { console.error("เชื่อมฐานข้อมูลไม่สำเร็จ:", e.message); }
  setTimeout(ensureDaily, 45000);
  setTimeout(tickEvents, 90000);
});
bot.on(Events.GuildCreate, g => { if (g.id !== E.GUILD_ID) g.leave(); });
bot.on(Events.ChannelDelete, ch => { q("delete from watch_channels where id=?", [ch.id]).then(loadWatch).catch(() => {}); });

bot.on(Events.MessageCreate, async m => {
  if (m.guildId !== E.GUILD_ID || m.author.id === bot.user.id) return;
  if (m.author.bot && E.READ_BOTS !== "true") return;
  const text = m.cleanContent?.trim() || m.content?.trim();
  if (!text || !isWatched(m)) return;
  const e = normalizeEvidenceMessage(m);
  buf.push(e);
  // Authoritative country/central-bank messages are prioritised and analysed promptly;
  // other monitored messages are collected for the midnight global analysis.
  if (hasEconomicSignal(text) && ECON_ACTION.test(text)) {
    try {
      const [owned] = await q("select code,country from currencies where owner_id=?", [m.author.id]);
      if (owned) scheduleImmediateAnalysis(`ประกาศเศรษฐกิจจากผู้สร้าง ${owned.code}`);
      else {
        const [identity] = await q("select country,currency_code,confidence from player_identities where user_id=?", [m.author.id]);
        if (identity && Number(identity.confidence) >= 0.85 && (identity.country || identity.currency_code)) {
          scheduleImmediateAnalysis(`ประกาศเศรษฐกิจจากผู้เล่นที่เชื่อมโยงกับ ${identity.country || identity.currency_code}`);
        }
      }
    } catch (e) { console.warn("ตรวจผู้สร้างสกุล:", e.message); }
  }
});

bot.on(Events.MessageUpdate, async (oldMessage, newMessage) => {
  try {
    if (newMessage.partial) newMessage = await newMessage.fetch();
    if (newMessage.guildId !== E.GUILD_ID || !isWatched(newMessage)) return;
    if (newMessage.author?.bot && E.READ_BOTS !== "true") return;
    await storeEvidenceMessage(newMessage, { resetAnalyzed:true });
    if (hasEconomicSignal(newMessage.cleanContent || newMessage.content) && ECON_ACTION.test(newMessage.cleanContent || newMessage.content)) {
      const [owned] = await q("select code from currencies where owner_id=?", [newMessage.author.id]);
      if (owned) scheduleImmediateAnalysis(`แก้ไขประกาศเศรษฐกิจของผู้สร้าง ${owned.code}`);
    }
  } catch (e) { console.warn("MessageUpdate:", e.message); }
});

async function handleReaction(reaction, user, adding) {
  try {
    if (reaction.partial) reaction = await reaction.fetch();
    let message = reaction.message;
    if (message.partial) message = await message.fetch();
    if (!CHECKMARKS.has(reaction.emoji?.name)) return;
    await saveSupportVote(message, user, reaction.emoji.name, adding);
  } catch (e) { console.warn("reaction:", e.message); }
}
bot.on(Events.MessageReactionAdd, (reaction, user) => handleReaction(reaction, user, true));
bot.on(Events.MessageReactionRemove, (reaction, user) => handleReaction(reaction, user, false));

bot.on(Events.InteractionCreate, async i => {
  try {
    if (i.isButton()) {
      const [kind, act, arg] = i.customId.split(":");
      if (kind === "ev") return await onEventButton(i, act, arg);
      if (kind === "sg" && i.guildId === E.GUILD_ID) return await onSign(i, act, arg);
      if (kind === "ct" && i.guildId === E.GUILD_ID) return await onContractButton(i, act, arg);
      return;
    }
    if (!i.isChatInputCommand() || i.guildId !== E.GUILD_ID) return;
    await onCommand(i);
  } catch (e) { console.error("interaction:", e.message); }
});

cron.schedule("0 0 * * *", ensureDaily, { timezone: "Asia/Bangkok" });
setInterval(ensureDaily, 3600000);
setInterval(tickEvents, 3600000);
http.createServer((_, res) => res.end("ok")).listen(E.PORT || 3000);
process.on("unhandledRejection", e => console.error(e));
process.on("SIGTERM", async () => { await flush().catch(() => {}); process.exit(0); });
bot.login(E.DISCORD_TOKEN);

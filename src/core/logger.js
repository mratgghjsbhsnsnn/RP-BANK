// ระบบ log: ส่งทุกอย่างที่บอทบันทึก (console.log / warn / error และเหตุการณ์สำคัญ) ไปยังช่อง Discord เหมือน log บน Render
//  - ตั้งช่องด้วย /autochannel set topic:log (หัวข้อ log) ดูสถานะด้วย /logs status
//  - รวมหลายบรรทัดเป็นข้อความเดียว ส่งทุก 5 วินาที (ไม่ชนข้อจำกัดอัตราของ Discord) ถ้ามีบรรทัดค้างมากเกินจะข้ามบรรทัดเก่าและแจ้งจำนวน
//  - ปิดบังคีย์/โทเค็นอัตโนมัติ (ค่าจาก environment ที่ชื่อมี KEY, TOKEN, SECRET, PASSWORD และรูปแบบโทเค็นที่รู้จัก)
//  - ระดับ log ปรับได้ด้วย /logs level: all (ทุกอย่าง) · warn (เตือนและข้อผิดพลาด) · error (ข้อผิดพลาดเท่านั้น)
//  - ข้อความใน log อาจมีเนื้อหาจากผู้เล่นบางส่วน (ตัดสั้น) จึงควรตั้งช่องที่เห็นเฉพาะผู้ดูแลระบบ
import util from "node:util";
import { SlashCommandBuilder, EmbedBuilder, PermissionFlagsBits } from "discord.js";
import { ctx, E, getMeta, setMeta, COL, foot, TZN } from "./lib.js";
import * as feed from "../features/feed.js";

const orig = { log: console.log.bind(console), info: console.info.bind(console), warn: console.warn.bind(console), error: console.error.bind(console) };
const MAX_QUEUE = 3000, MAX_BACKLOG = 400, MAX_LINE = 480, CHUNK = 1850, MSGS_PER_FLUSH = 3;
const queue = [];
let installed = false, started = false, inFlush = false, dropped = 0, sent = 0, lastError = "", chCache = { at: 0, id: null }, lvCache = { at: 0, v: "all" };
const RANK = { INFO: 1, WARN: 2, ERROR: 3 }, MIN = { all: 1, warn: 2, error: 3 };

const secrets = () => Object.entries(process.env).filter(([k, v]) => /KEY|TOKEN|SECRET|PASSWORD/i.test(k) && String(v).length >= 8).map(([, v]) => String(v));
const PATTERNS = [/[A-Za-z0-9_-]{23,28}\.[A-Za-z0-9_-]{6,7}\.[A-Za-z0-9_-]{27,}/g, /gsk_[A-Za-z0-9]{20,}/g, /AIza[0-9A-Za-z_-]{30,}/g, /sk-[A-Za-z0-9_-]{20,}/g];
export function redact(text) {
  let t = String(text);
  for (const s of secrets()) if (t.includes(s)) t = t.split(s).join("***");
  for (const re of PATTERNS) t = t.replace(re, "***");
  return t;
}
const stamp = () => new Date().toLocaleTimeString("en-GB", { timeZone: TZN, hour12: false });

function enqueue(lvl, args) {
  if (inFlush) return;                                           // ไม่บันทึกสิ่งที่เกิดจากตัวส่ง log เอง กันวนซ้ำ
  let text;
  try { text = util.format(...args); } catch { text = String(args[0]); }
  text = redact(text).replace(/```/g, "'''").replace(/\r/g, "");
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    queue.push({ t: stamp(), lvl, text: line.length > MAX_LINE ? line.slice(0, MAX_LINE) + "…" : line });
  }
  if (queue.length > MAX_QUEUE) { const n = queue.length - MAX_QUEUE; queue.splice(0, n); dropped += n; }
}

export function install() {
  if (installed) return; installed = true;
  console.log = (...a) => { orig.log(...a); enqueue("INFO", a); };
  console.info = (...a) => { orig.info(...a); enqueue("INFO", a); };
  console.warn = (...a) => { orig.warn(...a); enqueue("WARN", a); };
  console.error = (...a) => { orig.error(...a); enqueue("ERROR", a); };
  process.on("unhandledRejection", e => console.error("[unhandledRejection]", e?.stack || e));
  process.on("uncaughtException", e => console.error("[uncaughtException]", e?.stack || e));
}
// เหตุการณ์ที่มีหมวด: log("trade", "...") จะออกเป็น [trade] ...
export const event = (tag, msg) => console.log(`[${tag}] ${msg}`);

async function channelId() {
  if (Date.now() - chCache.at < 30000) return chCache.id;
  chCache = { at: Date.now(), id: await feed.channelOf("log").catch(() => null) };
  return chCache.id;
}
async function minLevel() {
  if (Date.now() - lvCache.at < 30000) return lvCache.v;
  lvCache = { at: Date.now(), v: (await getMeta("log_level").catch(() => null)) || "all" };
  return lvCache.v;
}

async function flush() {
  if (inFlush || !queue.length || !ctx.bot?.isReady?.()) return;
  inFlush = true;
  try {
    const id = await channelId(); if (!id) return;
    const min = MIN[await minLevel()] || 1;
    if (queue.length > MAX_BACKLOG) { const n = queue.length - MAX_BACKLOG; queue.splice(0, n); dropped += n; queue.unshift({ t: stamp(), lvl: "WARN", text: `[log] ข้ามบรรทัดเก่า ${n} บรรทัดเพราะค้างมากเกินไป` }); }
    const ch = await ctx.bot.channels.fetch(id);
    for (let m = 0; m < MSGS_PER_FLUSH && queue.length; m++) {
      let body = "";
      while (queue.length) {
        const l = queue[0]; if (RANK[l.lvl] < min) { queue.shift(); continue; }
        const line = `${l.t} ${l.lvl === "INFO" ? "     " : l.lvl === "WARN" ? "WARN " : "ERROR"} ${l.text}`;
        if (body.length + line.length + 1 > CHUNK && body) break;
        body += (body ? "\n" : "") + line.slice(0, CHUNK); queue.shift();
      }
      if (!body) break;
      await ch.send({ content: "```\n" + body + "\n```", allowedMentions: { parse: [] } }); sent++;
    }
  } catch (e) { lastError = String(e.message).slice(0, 160); orig.warn("logger.flush:", lastError); }
  finally { inFlush = false; }
}
export function start() {
  if (started) return; started = true;
  setInterval(() => { flush().catch(() => {}); }, 5000);
}
export const stats = () => ({ queued: queue.length, dropped, sent, lastError });

// ---------- คำสั่ง /logs ----------
export const commands = [
  new SlashCommandBuilder().setName("logs").setDescription("ระบบ log ของบอท (ผู้ดูแลระบบ)").setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand(s => s.setName("status").setDescription("สถานะช่อง log และคิวข้อความ"))
    .addSubcommand(s => s.setName("level").setDescription("ตั้งระดับ log ที่ส่งเข้าช่อง").addStringOption(o => o.setName("level").setDescription("ระดับ").setRequired(true).addChoices({ name: "all · ทุกอย่าง", value: "all" }, { name: "warn · เตือนและข้อผิดพลาด", value: "warn" }, { name: "error · ข้อผิดพลาดเท่านั้น", value: "error" })))
    .addSubcommand(s => s.setName("test").setDescription("ส่งข้อความทดสอบเข้าช่อง log")),
];
export async function handle(i, say) {
  if (i.commandName !== "logs") return false;
  const sub = i.options.getSubcommand();
  if (sub === "level") {
    const v = i.options.getString("level"); await setMeta("log_level", v); lvCache = { at: Date.now(), v };
    return say(`ตั้งระดับ log เป็น ${v} แล้ว`);
  }
  if (sub === "test") {
    console.log("[log] ทดสอบ log ปกติ"); console.warn("[log] ทดสอบ log ระดับเตือน"); console.error("[log] ทดสอบ log ระดับข้อผิดพลาด");
    return say("ส่งข้อความทดสอบแล้ว (จะปรากฏในช่อง log ภายใน 5 วินาที ถ้าตั้งช่องและระดับไว้เหมาะสม)");
  }
  const id = await feed.channelOf("log"), s = stats(), lv = (await getMeta("log_level")) || "all";
  return say({ embeds: [new EmbedBuilder().setColor(id ? COL.up : COL.gray).setTitle("สถานะระบบ log")
    .setDescription(`ช่อง log: ${id ? `<#${id}>` : "ยังไม่ได้ตั้ง (ใช้ /autochannel set topic:log)"}\nระดับ: **${lv}**\nส่งแล้ว ${s.sent} ข้อความ · ค้างในคิว ${s.queued} บรรทัด · ข้ามไป ${s.dropped} บรรทัด${s.lastError ? `\nข้อผิดพลาดล่าสุดของตัวส่ง: ${s.lastError}` : ""}`).setFooter(foot())] });
}

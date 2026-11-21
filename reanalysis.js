// วิเคราะห์ใหม่ทั้งระบบ (/reanalyze) — คำสั่งระดับโลก
//  เป้าหมาย: ข้อมูลหลายเวอร์ชันที่ผ่านมาต่างมาตรฐานกัน จึงล้างผลวิเคราะห์เดิมแล้วอ่านข้อความตั้งแต่ข้อความแรก คำนวณใหม่ทั้งหมดด้วย "มาตรฐานปัจจุบันชุดเดียว"
//  ขั้นตอน:
//   1) ประกาศล่วงหน้า (ค่าเริ่มต้น/ขั้นต่ำ 60 นาที ประกาศซ้ำที่ 60/30/10/5/1 นาที)
//   2) ถึงเวลา: ล็อกการพิมพ์ — สร้างยศ NoText ให้ทุกคน และปฏิเสธการส่งข้อความในทุกห้อง ยกเว้นห้องที่ได้รับยกเว้น (เช่น ห้องพบปะพูดคุย)
//      ปิดทุกคำสั่งและหยุดตัวตั้งเวลาทุกระบบ (วิเคราะห์ ความผันผวน เฟส เหตุการณ์ เศรษฐกิจ ฯลฯ)
//   3) สำรองข้อมูลเดิมด้วยการเปลี่ยนชื่อตาราง (ไม่ลบ ไม่เสียโควตาเขียน D1 รายแถว) แล้วเริ่มตารางใหม่ รีเซ็ตอัตราเป็นค่าเริ่มต้น
//   4) อ่านประวัติข้อความทุกห้องที่ระบบอ่าน จากข้อความแรกถึงเวลาที่ล็อก คัดข้อความที่ไม่ใช้/เสียออก แล้ววิเคราะห์ทีละช่วงเวลาตามลำดับ
//      ด้วยตัววิเคราะห์ตัวเดียวกับระบบจริง (AI ทุกตัวตามลำดับระบบสำรอง ห้ามข้ามขั้นตอนด้วยกฎสำรอง) พร้อมนำเหตุการณ์ AWB ที่ยอมรับแล้ว ปฏิบัติการ และความร่วมมือมาใส่ตามเวลาเดิม
//   5) หยุดพักอัตโนมัติเมื่อ AI ใช้ไม่ได้/โควตาเต็ม หรือโควตา D1 ใกล้หมด แล้วกลับมาทำต่อเมื่อพร้อม — การล็อกการพิมพ์และการปิดคำสั่งต่อเนื่องจนจบกระบวนการ (ไม่ปลดชั่วคราว)
//   *) แจ้งสถานะด้วยข้อความเดียวต่อห้องที่แก้ไขซ้ำ ไม่ส่งข้อความใหม่
//   6) เสร็จ: ปลดล็อก ลบยศ NoText เปิดระบบทั้งหมด (สำเนาข้อมูลเดิมยังเก็บไว้ ใช้ /reanalyze abort ย้อนกลับได้ระหว่างทำ หรือ /reanalyze cleanup ลบสำเนาหลังเสร็จ)
import { SlashCommandBuilder, EmbedBuilder, ChannelType } from "discord.js";
import { q, sq, getMeta, setMeta, dm, announce, COL, foot, ADMIN, E, ctx, sleep, askGemini, d1Report, setAiMode, aiReport } from "./lib.js";
import { RULES } from "./rules.js";
import * as feed from "./feed.js";
import { substantive } from "./chatfilter.js";
import * as gold from "./gold.js";

const RA = RULES.reanalysis;
const eph = { flags: 64 };
const CONFIRM = "REANALYZE ALL";
const pace = ms => (process.env.RA_FAST ? Promise.resolve() : sleep(ms));
const DENY = { SendMessages: false, SendMessagesInThreads: false, CreatePublicThreads: false, CreatePrivateThreads: false, AddReactions: false };
const TEXT_TYPES = () => [ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildForum];
// ตารางที่เป็นผลวิเคราะห์/ผลลัพธ์ของระบบ: สำรองแล้วเริ่มใหม่ (ตารางข้อมูลเกม เช่น เหตุการณ์ AWB ปฏิบัติการ ความร่วมมือ เทรด เศรษฐกิจ ไม่ถูกแตะ)
export const ARCHIVE_TABLES = ["rate_history", "analysis_runs", "analysis_log", "rate_phases", "events", "reactions", "pressures", "pressure_state", "drift_state", "event_remedy_log", "gold_log"];
const META_KEYS = ["world", "issues_ongoing", "ev_floor", "drift_ev_id", "drift_prune_day", "ev_prune_day"];

// ---------- ตัวช่วยเวลา/สโนว์เฟลก ----------
const EPOCH = 1420070400000n;
export const idToMs = id => Number((BigInt(id) >> 22n) + EPOCH);
export const msToId = ms => ((BigInt(Math.floor(ms)) - EPOCH) << 22n).toString();
const sqlTime = ms => new Date(ms).toISOString().slice(0, 19).replace("T", " ");
const HOUR = 3600e3;

// ---------- สถานะ ----------
let S = { phase: "idle" }, loaded = false, working = false, stopFlag = false, deps = {};
export const init = d => { deps = d; };
async function load() {
  if (loaded) return; loaded = true;
  try { S = JSON.parse((await getMeta("ra_state")) || "") || { phase: "idle" }; } catch { S = { phase: "idle" }; }
  if (S.phase !== "idle") { const c = Number(await getMeta("ra_cursor")); if (c > (S.cursorMs || 0)) S.cursorMs = c; }     // เส้นความคืบหน้าล่าสุด (บันทึกถี่กว่าสถานะรวม)
}
async function save() { await setMeta("ra_state", JSON.stringify(S)); }
export const isBusy = () => ["running", "paused", "finishing"].includes(S.phase);
export const isLocked = () => !!S.locked;
export const phase = () => S.phase;
export const _state = () => S;
export async function ready() { await load(); return S; }

export const maintenanceText = () => {
  const pg = progress();
  return `ระบบอยู่ระหว่าง **วิเคราะห์ใหม่ทั้งหมด** คำสั่งและระบบทั้งหมดถูกปิดชั่วคราวเพื่อให้ข้อมูลทุกส่วนใช้มาตรฐานเดียวกัน${S.phase === "paused" ? `\nขณะนี้หยุดพักชั่วคราว (${S.pause?.reason || "-"}) จะกลับมาทำต่อเอง · การล็อกการพิมพ์ยังคงอยู่จนจบกระบวนการ` : ""}${pg.known ? `\nความคืบหน้า ${pg.pct}%` : ""}\nดูสถานะด้วย /reanalyze status`;
};
function progress() {
  if (!S.firstMs || !S.cutoffMs || S.cursorMs == null) return { known: false, pct: 0 };
  const pct = Math.max(0, Math.min(100, Math.round((S.cursorMs - S.firstMs) / Math.max(1, S.cutoffMs - S.firstMs) * 100)));
  return { known: true, pct };
}

// ---------- ห้องที่ได้รับยกเว้น ----------
const getExempt = async () => { try { return new Set(JSON.parse((await getMeta("ra_exempt")) || "[]")); } catch { return new Set(); } };
const setExempt = async set => setMeta("ra_exempt", JSON.stringify([...set]));
const isTicket = ch => String(ch?.topic || "").startsWith("AWB-TICKET:");     // ห้องติดต่อผู้ดูแลระบบยกเว้นอัตโนมัติ
async function lockTargets(guild) {
  const ex = await getExempt();
  const all = await guild.channels.fetch();
  return [...all.values()].filter(ch => ch && TEXT_TYPES().includes(ch.type) && !ex.has(ch.id) && !(ch.parentId && ex.has(ch.parentId)) && !isTicket(ch));
}
const getGuild = () => ctx.bot.guilds.fetch(E.GUILD_ID);

// ---------- ล็อกการพิมพ์ด้วยยศ NoText ----------
async function ensureRole(guild) {
  let role = S.roleId ? await guild.roles.fetch(S.roleId).catch(() => null) : null;
  if (!role) role = [...guild.roles.cache.values()].find(r => r.name === RA.roleName) || null;
  if (!role) role = await guild.roles.create({ name: RA.roleName, permissions: [], mentionable: false, hoist: false, reason: "วิเคราะห์ใหม่ทั้งระบบ: ล็อกการพิมพ์ชั่วคราว" });
  S.roleId = role.id; return role;
}
async function lockTyping(guild) {
  const role = await ensureRole(guild);
  let n = 0, fail = 0;
  for (const ch of await lockTargets(guild)) {
    try { await ch.permissionOverwrites.edit(role, DENY, { reason: "วิเคราะห์ใหม่ทั้งระบบ" }); n++; } catch (e) { fail++; console.error(`[reanalysis] ล็อกห้อง ${ch.name} ไม่สำเร็จ:`, e.message); }
    await pace(300);
  }
  S.locked = true; S.lockInfo = { channels: n, failed: fail, at: Date.now() }; await save();
  console.log(`[reanalysis] ล็อกการพิมพ์ ${n} ห้อง (ล้มเหลว ${fail})`);
  assignRoles(guild, role).catch(e => console.error("[reanalysis] แจกยศ:", e.message));    // เบื้องหลัง: ไม่ต้องรอให้ครบก่อนเริ่มวิเคราะห์
  return { n, fail };
}
async function unlockTyping(guild, { deleteRole = false } = {}) {
  const role = S.roleId ? await guild.roles.fetch(S.roleId).catch(() => null) : null;
  let n = 0;
  if (role) {
    const all = await guild.channels.fetch();
    for (const ch of all.values()) {
      if (!ch || !TEXT_TYPES().includes(ch.type) || !ch.permissionOverwrites?.cache?.has(role.id)) continue;
      try { await ch.permissionOverwrites.delete(role.id, "วิเคราะห์ใหม่ทั้งระบบ: ปลดล็อกการพิมพ์"); n++; } catch (e) { console.error(`[reanalysis] ปลดล็อกห้อง ${ch.name}:`, e.message); }
      await pace(300);
    }
    if (deleteRole) { await role.delete("วิเคราะห์ใหม่ทั้งระบบเสร็จสิ้น").catch(e => console.error("[reanalysis] ลบยศ:", e.message)); S.roleId = null; }
  }
  S.locked = false; await save();
  console.log(`[reanalysis] ปลดล็อกการพิมพ์ ${n} ห้อง${deleteRole ? " และลบยศ" : ""}`);
  return n;
}
// แจกยศ NoText ให้ทุกคน: เริ่มจากคนที่เคยปรากฏในระบบ (ผู้พิมพ์/ผู้ตอบ) แล้วตามด้วยรายชื่อสมาชิกทั้งเซิร์ฟเวอร์ (ถ้าเปิด Server Members Intent ไว้)
let assigning = false;
async function assignRoles(guild, role) {
  if (assigning) return; assigning = true;
  try {
    const done = new Set(); let ok = 0;
    const give = async uid => {
      if (done.has(uid) || !isBusyOrStarting() || !S.locked) return;
      done.add(uid);
      try { await guild.members.addRole({ user: uid, role: role.id, reason: "วิเคราะห์ใหม่ทั้งระบบ" }); ok++; } catch { /* ไม่ใช่สมาชิก/ยศสูงกว่าบอท */ }
      await pace(1100);
    };
    for (const m of await q("select user_id from members")) await give(m.user_id);
    try {
      let after = "0";
      for (;;) {
        const page = await guild.members.list({ limit: 1000, after });
        const arr = [...page.values()]; if (!arr.length) break;
        for (const m of arr) if (!m.user.bot) await give(m.id);
        after = arr[arr.length - 1].id; if (arr.length < 1000) break;
      }
    } catch (e) { console.warn("[reanalysis] ดึงรายชื่อสมาชิกทั้งหมดไม่ได้ (เปิด Server Members Intent เพื่อให้ครบ) ใช้รายชื่อที่ระบบรู้จัก + ผู้ที่พยายามพิมพ์:", String(e.message).slice(0, 100)); }
    S.assigned = ok; await save();
    console.log(`[reanalysis] แจกยศ ${RA.roleName} ให้ ${ok} คน`);
  } finally { assigning = false; }
}
const isBusyOrStarting = () => ["running", "paused", "finishing"].includes(S.phase);
// ผู้ที่ยังไม่มียศแต่พยายามพิมพ์ระหว่างล็อก: ใส่ยศให้ทันที (กรณีไม่มีรายชื่อสมาชิกครบ)
export async function onMessage(m) {
  try {
    if (!S.locked || !S.roleId || m.author?.bot || m.guildId !== E.GUILD_ID) return;
    if (m.member && !m.member.roles.cache.has(S.roleId)) await m.member.roles.add(S.roleId, "วิเคราะห์ใหม่ทั้งระบบ").catch(() => {});
  } catch { /* ไม่ทำให้ตัวรับข้อความล้ม */ }
}

// ---------- ข้อความสถานะเดียว (แก้ไขข้อความเดิม ไม่ส่งใหม่) ----------
// ทุกความเคลื่อนไหว (นัด/นับถอยหลัง/เริ่ม/ความคืบหน้า/หยุดพัก/เสร็จ) อัปเดตลงข้อความเดียวต่อห้อง: ช่องประกาศ ช่องข่าว ช่องเหตุการณ์ และห้องยกเว้น
const loadMsgs = async () => { try { return JSON.parse((await getMeta("ra_msgs")) || "[]"); } catch { return []; } };
async function statusTargets() {
  const ids = [await getMeta("announce"), await feed.channelOf("news").catch(() => null), await feed.channelOf("events").catch(() => null), ...(await getExempt())].filter(Boolean);
  return [...new Set(ids.map(String))];
}
let lastRefresh = 0;
const STATUS_REFRESH_MS = 45e3;
async function refreshStatus(payload, { force = true } = {}) {
  if (!force && Date.now() - lastRefresh < STATUS_REFRESH_MS) return;
  lastRefresh = Date.now();
  try {
    const body = payload || { embeds: [await renderStatus()] };
    const old = new Map((await loadMsgs()).map(m => [m.c, m.m])), next = [];
    for (const c of await statusTargets()) {
      try {
        const ch = await ctx.bot.channels.fetch(c);
        let msg = old.has(c) ? await ch.messages.fetch(old.get(c)).catch(() => null) : null;
        if (msg) await msg.edit(body); else msg = await ch.send(body);
        next.push({ c, m: msg.id });
      } catch (e) { console.warn("[reanalysis] อัปเดตข้อความสถานะห้อง", c, String(e.message).slice(0, 80)); }
    }
    await setMeta("ra_msgs", JSON.stringify(next));
  } catch (e) { console.warn("[reanalysis] refreshStatus:", e.message); }
}
// เปลี่ยนสถานะย่อยได้ระหว่างที่ AI กำลังทำงาน โดยแก้ข้อความเดิม ไม่สร้างข้อความใหม่
async function setActivity(label, detail = "") {
  S.activity = { label: String(label || "กำลังดำเนินการ"), detail: String(detail || "").slice(0, 500), at: Date.now() };
  await refreshStatus(null, { force: false });
}
const dateTag = ms => `<t:${Math.floor(ms / 1000)}:D>`;
const formatWait = sec => sec >= 60 ? `${Math.floor(sec / 60)} นาที ${sec % 60} วินาที` : `${sec} วินาที`;
const aiLabel = name => {
  const n = String(name || "").toLowerCase();
  if (n.includes("gpt-oss-20b")) return "GPT-OSS 20B";
  if (n.includes("gpt-oss-120b")) return "GPT-OSS 120B";
  if (n.includes("qwen3.8-27b")) return "Qwen 3.8 27B";
  if (n.includes("gemini") && /lite/.test(n)) return "Gemini Flash Lite";
  if (n.includes("gemini")) return "Gemini Flash";
  return String(name).replace(/^(groq|gemini|openrouter):/i, "");
};
async function dmOwnersOnce(payload) {
  if (S.dmSent) return; S.dmSent = true; await save();
  for (const r of await q("select distinct owner_id from currencies where owner_id is not null")) { await dm(r.owner_id, payload, true); await pace(500); }
}
const timeTag = ms => `<t:${Math.floor(ms / 1000)}:F> (<t:${Math.floor(ms / 1000)}:R>)`;
async function noticeEmbed(minLeft) {
  const ex = [...await getExempt()].map(id => `<#${id}>`).join(" ") || "ไม่มี (ทุกห้องจะถูกล็อก ยกเว้นห้องติดต่อผู้ดูแลระบบ)";
  return { embeds: [new EmbedBuilder().setColor(COL.gold).setTitle(`ประกาศล่วงหน้า: วิเคราะห์ใหม่ทั้งระบบในอีก ${minLeft} นาที`)
    .setDescription(`เริ่ม ${timeTag(S.scheduledAt)}\nเพื่อให้ข้อมูลทุกส่วนเป็นมาตรฐานเดียวกัน ระบบจะอ่านข้อความตั้งแต่ข้อความแรกและคำนวณค่าเงินใหม่ทั้งหมด\n\n**เมื่อถึงเวลา**\n- ทุกคนจะได้รับยศ **${RA.roleName}** พิมพ์ข้อความ/ตอบ/ตั้งเธรดไม่ได้ในทุกห้อง ยกเว้นห้องที่ได้รับยกเว้น\n- ทุกคำสั่งและทุกระบบถูกปิด (ค่าเงิน เหตุการณ์ เศรษฐกิจ เทรด ปฏิบัติการ ฯลฯ)\n- ค่าเงินถูกคำนวณใหม่จากค่าเริ่มต้น ข้อมูลเดิมมีสำเนาสำรอง\n- ถ้า AI ใช้ไม่ได้/โควตาเต็ม ระบบหยุดพักและกลับมาทำต่อเอง **การล็อกการพิมพ์ต่อเนื่องจนจบกระบวนการ** ไม่ปลดชั่วคราว (ห้องที่ยกเว้นพิมพ์ได้ตลอด)\n- ข้อความนี้จะถูกแก้ไขเป็นสถานะล่าสุดเสมอ ไม่ส่งซ้ำ\n\n**ห้องที่ยังพิมพ์ได้:** ${ex}\nกรุณาปิดเรื่องที่ค้างอยู่ให้เรียบร้อยก่อนเวลา ดูสถานะได้ด้วย /reanalyze status`).setFooter(foot()).setTimestamp()] };
}
async function sendNotices() {
  const left = Math.max(0, Math.ceil((S.scheduledAt - Date.now()) / 60000));
  const due = RA.noticeSteps.filter(step => left <= step && !S.notices?.[step] && step <= (S.initialMin || 999));
  if (!due.length) return;
  for (const step of due) S.notices = { ...(S.notices || {}), [step]: true };
  await save();
  await refreshStatus();                                              // แก้ไขข้อความเดิมเป็นเวลาที่เหลือล่าสุด
  await dmOwnersOnce(await noticeEmbed(Math.max(1, left)));           // DM ครั้งเดียวต่อเจ้าของสกุลเงิน
}

// ---------- สำรองและเริ่มตารางใหม่ ----------
const existsTable = async name => !!(await q("select 1 as x from sqlite_master where type='table' and name=?", [name]))[0];
async function archiveAll(tag) {
  S.arch = S.arch || {};
  for (const t of ARCHIVE_TABLES) {
    if (S.arch[t]?.done) continue;
    if (!S.arch[t]) {
      const [def] = await q("select sql from sqlite_master where type='table' and name=?", [t]);
      if (!def) { S.arch[t] = { skip: true, done: true }; continue; }
      const idx = await q("select name,sql from sqlite_master where type='index' and tbl_name=? and sql is not null", [t]);
      S.arch[t] = { name: `${t}_ra${tag}`, def: def.sql, idx: idx.map(x => ({ name: x.name, sql: x.sql })), done: false };
      await save();                                       // บันทึกแผนก่อนลงมือ เพื่อกู้ต่อได้ถ้าบอทหยุดกลางคัน
    }
    const a = S.arch[t];
    if ((await existsTable(t)) && !(await existsTable(a.name))) {
      for (const ix of a.idx) await q(`drop index if exists ${ix.name}`);
      await q(`alter table ${t} rename to ${a.name}`);
    }
    if (!(await existsTable(t))) {
      await q(a.def);
      for (const ix of a.idx) await q(ix.sql);
      await q(`insert or replace into sqlite_sequence (name,seq) select ${sq(t)},seq from sqlite_sequence where name=${sq(a.name)}`).catch(() => {});   // ให้เลขรันต่อจากเดิม ไม่ชนกับข้อมูลที่อ้างอิง
    }
    a.done = true; await save();
  }
}
async function restoreAll() {
  for (const t of [...ARCHIVE_TABLES].reverse()) {
    const a = S.arch?.[t]; if (!a || a.skip || !(await existsTable(a.name))) continue;
    for (const ix of a.idx) await q(`drop index if exists ${ix.name}`);
    await q(`drop table if exists ${t}`);
    await q(`alter table ${a.name} rename to ${t}`);
    for (const ix of a.idx) await q(ix.sql).catch(() => {});
  }
}
async function dropArchives(arch) {
  let n = 0;
  for (const t of ARCHIVE_TABLES) { const a = arch?.[t]; if (a && !a.skip && await existsTable(a.name)) { await q(`drop table ${a.name}`); n++; } }
  return n;
}

// ---------- การเตรียมข้อมูลย้อนหลัง ----------
async function loadStreams() {
  const A = t => S.arch?.[t]?.name;
  const notes = A("events") ? await q(`select author,author_id,channel,content,msg_id,ref_id,created_at from ${A("events")} where channel='บันทึกสถานการณ์' and author!='AWB EVENT' order by created_at`) : [];
  const t = ms => Date.parse(String(ms).replace(" ", "T") + "Z");
  const sys = [];
  for (const r of await q("select code,impact,title,decided_at as at from awb_events where status='accepted' and decided_at is not null")) sys.push({ at: t(r.at), code: r.code, pct: Number(r.impact), why: `เหตุการณ์ AWB: ${r.title}` });
  for (const r of await q("select attacker_code,target_code,target_pct,attacker_pct,created_at as at from war_ops where status='applied'").catch(() => [])) {
    if (Number(r.target_pct)) sys.push({ at: t(r.at), code: r.target_code, pct: Number(r.target_pct), why: `สงครามค่าเงิน จาก ${r.attacker_code}` });
    if (Number(r.attacker_pct)) sys.push({ at: t(r.at), code: r.attacker_code, pct: Number(r.attacker_pct), why: `ผลสงครามค่าเงินต่อ ${r.target_code}` });
  }
  for (const r of await q("select target_code,damage_pct,attacker_code,created_at as at from attacks where success=1 and damage_pct>0").catch(() => [])) sys.push({ at: t(r.at), code: r.target_code, pct: -Number(r.damage_pct), why: `ปฏิบัติการจาก ${r.attacker_code}` });
  for (const r of await q("select proposer_code,target_code,impact_proposer,impact_target,decided_at as at,title from coop_proposals where status='accepted' and decided_at is not null")) {
    if (Number(r.impact_proposer)) sys.push({ at: t(r.at), code: r.proposer_code, pct: Number(r.impact_proposer), why: `ความร่วมมือ: ${r.title}` });
    if (Number(r.impact_target)) sys.push({ at: t(r.at), code: r.target_code, pct: Number(r.impact_target), why: `ความร่วมมือ: ${r.title}` });
  }
  if (A("rate_history")) for (const r of await q(`select code,rate,reason,created_at as at from ${A("rate_history")} where detail like '%"sev":"admin"%' or reason like 'ผู้ดูแลระบบ%' order by id`)) sys.push({ at: t(r.at), code: r.code, set: Number(r.rate), why: String(r.reason || "ผู้ดูแลระบบตั้งอัตรา").slice(0, 120) });
  sys.sort((a, b) => a.at - b.at);
  return { notes: notes.map(n => ({ ...n, at: t(n.created_at) })), sys };
}
const NUM = n => Number(n).toPrecision(12);
function systemSQL(sys, startMs, endMs, born) {
  const st = [];
  for (const e of sys.filter(x => x.at >= startMs && x.at < endMs)) {
    if (!born.has(e.code)) continue;
    const C = sq(e.code), at = sq(sqlTime(e.at));
    st.push(e.set != null ? `update currencies set rate=${NUM(e.set)} where code=${C} and locked=0;` : `update currencies set rate=cast(printf('%.8g', max(0.0, rate*(1+${NUM(e.pct)}/100.0))) as real) where code=${C} and locked=0 and rate>0;`,
      `insert into rate_history (code,rate,forecast,reason,created_at) select code,rate,rate,${sq("[วิเคราะห์ใหม่] " + e.why)},${at} from currencies where code=${C};`);
  }
  return st;
}

// ---------- คัดกรองและแปลงข้อความ ----------
const VOTE = new Set(["✅", "❌", "👍", "👎", "✔", "☑", "🚫", "⛔"]);
export function toRow(m, { readBots = false, channelName } = {}) {
  if (!m?.author) return { drop: "ไม่มีผู้เขียน" };
  if (m.author.bot && !readBots) return { drop: "ข้อความจากบอท" };
  if (![0, 19].includes(Number(m.type ?? 0))) return { drop: "ข้อความระบบของ Discord" };
  const text = String(m.cleanContent ?? m.content ?? "").trim();
  if (!text) return { drop: "ไม่มีข้อความ (รูป/ไฟล์/สติกเกอร์ล้วน)" };
  if (/\uFFFD/.test(text) || (text.replace(/[\p{L}\p{N}\s]/gu, "").length > text.length * 0.8 && text.length > 6)) return { drop: "ข้อความเสีย/อ่านไม่ออก" };
  if (/^[\/!.][\p{L}]{2,}/u.test(text) && text.length < 80) return { drop: "คำสั่งบอท" };
  if (!substantive(text)) return { drop: "สั้น/คำติดปาก/ไม่มีเนื้อหา" };
  return { row: { author: m.member?.displayName || m.author.globalName || m.author.username || "?", author_id: m.author.id, channel: channelName || "?", content: text.slice(0, 1000),
    msg_id: m.id, ref_id: m.reference?.messageId || null, created_at: sqlTime(idToMs(m.id)) } };
}
const normText = s => String(s).toLowerCase().replace(/\s+/g, " ").trim();

// ---------- ตัวอ่านประวัติข้อความทุกห้องตามลำดับเวลา ----------
const bigLt = (a, b) => BigInt(a) < BigInt(b);
// ทำงานหลายห้องพร้อมกันแบบมีเพดาน ป้องกันการยิง Discord API มากเกินไป
async function mapLimit(items, limit, fn) {
  let next = 0; const results = new Array(items.length);
  const count = Math.min(Math.max(1, limit), items.length);
  await Promise.all(Array.from({ length: count }, async () => {
    for (;;) { const i = next++; if (i >= items.length) break; results[i] = await fn(items[i], i); }
  }));
  return results;
}
export class Merger {
  constructor(sources, afterId) { this.src = sources.map(s => ({ ch: s.ch, name: s.name, after: afterId, buf: [], done: false })); this.errors = []; }
  async page(s) {
    for (let k = 0; k < 3; k++) {
      try { const p = await s.ch.messages.fetch({ limit: 100, after: s.after }); return [...p.values()].sort((a, b) => (bigLt(a.id, b.id) ? -1 : bigLt(b.id, a.id) ? 1 : 0)); }
      catch (e) { if (k === 2) { this.errors.push(`${s.name}: ${String(e.message).slice(0, 80)}`); return null; } await pace(1500 * (k + 1)); }
    }
  }
  async fillUntil(s, endId) {
    while (!s.done && (s.buf.length === 0 || bigLt(s.buf.at(-1).id, endId))) {
      const p = await this.page(s);
      if (!p || !p.length) { s.done = true; break; }
      s.buf.push(...p); s.after = p.at(-1).id; if (p.length < 100) s.done = true;
    }
  }
  async takeUntil(endId) {
    const out = [];
    await mapLimit(this.src, 4, s => this.fillUntil(s, endId));
    for (const s of this.src) {
      const keep = [];
      for (const m of s.buf) (bigLt(m.id, endId) ? out.push({ m, name: s.name }) : keep.push(m));
      s.buf = keep;
    }
    return out.sort((a, b) => (bigLt(a.m.id, b.m.id) ? -1 : bigLt(b.m.id, a.m.id) ? 1 : 0));
  }
  async firstId() {
    const found = [];
    await mapLimit(this.src, 4, async s => {
      try { const p = await s.ch.messages.fetch({ limit: 1, after: "0" }); const m = [...p.values()][0]; if (m) found.push(m.id); } catch { /* ห้องอ่านไม่ได้ */ }
    });
    return found.reduce((min, id) => min === null || bigLt(id, min) ? id : min, null);
  }
}
async function reactionsFor(msgs) {
  const lists = await mapLimit(msgs.slice(0, 30), 3, async m => {  // อ่านปฏิกิริยา 3 ข้อความพร้อมกัน แต่คงลำดับข้อความเดิม
    const rows = [];
    for (const r of m.reactions?.cache?.values?.() || []) {
      const e = r.emoji?.name; if (!VOTE.has(e)) continue;
      try { const us = await r.users.fetch({ limit: 100 }); for (const u of us.values()) if (!u.bot) rows.push({ msg_id: m.id, user_id: u.id, emoji: e }); } catch { /* ข้าม */ }
    }
    return rows;
  });
  return lists.flat();
}

// ---------- ตัวทำงานหลัก ----------
function addStat(k, n = 1) { S.stats = S.stats || {}; S.stats[k] = (S.stats[k] || 0) + n; }
function addDrop(reason) { S.stats = S.stats || {}; S.stats.dropped = S.stats.dropped || {}; S.stats.dropped[reason] = (S.stats.dropped[reason] || 0) + 1; }

async function prepareBucket(merger, startMs, endMs, streams, readBots) {
  const hours = Math.max(1, Math.round((endMs - startMs) / HOUR));
  const msgs = await merger.takeUntil(msToId(endMs));
  addStat("seen", msgs.length);
  const events = [], seen = new Set(), vote = [];
  for (const { m, name } of msgs) {
    const r = toRow(m, { readBots, channelName: name });
    if (r.drop) { addDrop(r.drop); continue; }
    const key = `${r.row.author_id}|${normText(r.row.content)}`;
    if (seen.has(key)) { addDrop("ข้อความซ้ำ"); continue; }
    seen.add(key); events.push(r.row);
    if ([...(m.reactions?.cache?.values?.() || [])].some(x => VOTE.has(x.emoji?.name))) vote.push(m);
  }
  for (const n of streams.notes.filter(x => x.at >= startMs && x.at < endMs)) events.push({ author: n.author, author_id: n.author_id, channel: n.channel, content: n.content, msg_id: n.msg_id, ref_id: n.ref_id, created_at: n.created_at });
  events.sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0));
  return { startMs, endMs, hours, events, vote };
}
async function padRuns(key, count, startMs, tag) {
  if (count <= 0) return;
  const rows = Array.from({ length: count }, (_, k) => `(${sq(`${key}:pad${k}`)},'replay',0,'done',${sq(sqlTime(startMs + k * HOUR))},${sq(sqlTime(startMs + k * HOUR))},0,0)`);
  await q(`insert or ignore into analysis_runs (key,kind,to_id,status,started_at,finished_at,n,failed) values ${rows.join(",")};`);   // ให้นาฬิการอบ (เลข run) เดินตามจำนวนชั่วโมงจริง
}
async function runBucket(b, streams, born, onProgress = async () => {}) {
  const key = `ra${S.tag}:${b.startMs}`, at = sqlTime(b.endMs);
  const sysSQL = systemSQL(streams.sys, b.startMs, b.endMs, born);
  if (sysSQL.length) {                                                 // ใส่เหตุการณ์/ปฏิบัติการตามเวลาเดิมครั้งเดียวต่อช่วง (ทำซ้ำเมื่อกู้ต่อไม่ได้)
    await onProgress("กำลังนำเหตุการณ์ที่ยืนยันแล้วกลับเข้าระบบ", `จัดเรียงเหตุการณ์และผลการดำเนินการตามเวลาเดิม ${Math.round(sysSQL.length / 2)} รายการ`);
    const claimed = await q("insert or ignore into analysis_runs (key,kind,to_id,status) values (?,?,0,'done') returning id", [`${key}:sys`, "replay"]);
    if (claimed.length) { for (let k = 0; k < sysSQL.length; k += 40) await q(sysSQL.slice(k, k + 40).join("\n")); addStat("system", sysSQL.length / 2); }
  }
  if (!b.events.length) { await onProgress("ช่วงนี้ไม่มีข้อความที่ต้องวิเคราะห์", "บันทึกช่วงเวลาและเลื่อนไปช่วงถัดไป"); await padRuns(key, b.hours, b.startMs, S.tag); addStat("empty"); return { failed: 0 }; }
  await padRuns(key, b.hours - 1, b.startMs, S.tag);
  await onProgress("กำลังตรวจสอบปฏิกิริยา", `ตรวจข้อความที่มีการโหวตจาก ${b.vote.length.toLocaleString("en-US")} ข้อความ`);
  const rx = await reactionsFor(b.vote);
  // แบ่งช่วงที่ข้อความเยอะเป็นหลายรอบตามลำดับเวลา: คำสั่ง AI แต่ละรอบไม่ใหญ่เกินที่ตัวให้บริการรับได้ (ถ้าล้มกลางคันรอบที่เสร็จแล้วถูกข้ามด้วยคีย์เดิม)
  const parts = []; for (let k = 0; k < b.events.length; k += RA.maxEventsPerRound) parts.push(b.events.slice(k, k + RA.maxEventsPerRound));
  let last = { failed: 0 };
  for (let p = 0; p < parts.length; p++) {
    if (S.currentBucket) { S.currentBucket.part = p + 1; S.currentBucket.parts = parts.length; }
    const ids = new Set(parts[p].map(e => e.msg_id)), atMs = b.startMs + Math.round((b.endMs - b.startMs) * (p + 1) / parts.length);
    await onProgress("กำลังวิเคราะห์ข้อความ", `ชุดที่ ${p + 1}/${parts.length} · ${parts[p].length.toLocaleString("en-US")} ข้อความ · เรียงตามเวลาเดิม`);
    const res = await deps.replayRound({ key: p ? `${key}:p${p}` : key, at: sqlTime(atMs), atMs, events: parts[p], rx: rx.filter(x => ids.has(x.msg_id)),
      onProgress: p => onProgress(p.label || "กำลังวิเคราะห์ข้อความ", p.detail || "กำลังประมวลผลข้อมูล") });
    if (res?.failed) return res;                                     // ยังไม่นับสถิติ: ทำซ้ำช่วงนี้ภายหลังโดยไม่นับซ้ำ
    if (!res?.skipped) { addStat("kept", parts[p].length); addStat("analyzed"); S.stats.issues = (S.stats.issues || 0) + (res?.issues?.length || 0); }
    last = res || last;
  }
  return last;
}

async function bornSet(atMs) {
  return new Set((await q("select code,created_at from currencies")).filter(c => !c.created_at || Date.parse(String(c.created_at).replace(" ", "T") + "Z") <= atMs).map(c => c.code));
}

async function worker() {
  if (working) return; working = true; stopFlag = false;
  setAiMode({ spread: true, waitMs: RA.aiWaitMinutes * 60e3 });            // AI ทุกตัวช่วยกันรับงานแบบวน และรอตัวที่กลับมาก่อนถ้าพักพร้อมกัน (ทำงานต่อเนื่อง)
  try {
    await setActivity("กำลังเตรียมการวิเคราะห์", "ตรวจสอบห้องสนทนาและข้อมูลที่ต้องใช้ โดยยังคงล็อกการพิมพ์ไว้");
    const guild = await getGuild();
    if (!S.locked) await lockTyping(guild);                           // ต้องล็อกอยู่เสมอจนจบกระบวนการ (กันกรณีสถานะเก่าจากรุ่นก่อน/ถูกปลดโดยบังเอิญ)
    const sources = await deps.sources(guild);
    await setActivity("กำลังเตรียมประวัติข้อความ", `พบห้องที่อ่านได้ ${sources.length.toLocaleString("en-US")} ห้อง · จัดเรียงข้อความตามเวลาจากเก่าไปใหม่`);
    const merger = new Merger(sources, msToId(S.cursorMs));
    const streams = await loadStreams();
    const readBots = String(E.READ_BOTS) === "true";
    let prepared = null, fails = 0;
    while (!stopFlag && S.cursorMs < S.cutoffMs) {
      const startMs = S.cursorMs, endMs = Math.min(S.cutoffMs, startMs + S.bucketHours * HOUR);
      S.currentBucket = { startMs, endMs, events: null, part: 0, parts: 0 };
      await setActivity("กำลังรวบรวมข้อความย้อนหลัง", `ช่วง ${dateTag(startMs)} ถึง ${dateTag(endMs)} · กำลังอ่านประวัติจากหลายห้องพร้อมกัน`);
      const w = d1Report();
      if (w.writes >= w.limitW * RA.quotaPause || w.limited) { await pause(`โควตาเขียน D1 ของวันนี้ใกล้เต็ม (${w.writes.toLocaleString("en-US")}/${w.limitW.toLocaleString("en-US")})`, nextUtcMidnight() + 10 * 60e3); return; }
      try {
        if (!prepared || prepared.startMs !== startMs) prepared = await prepareBucket(merger, startMs, endMs, streams, readBots);
        S.currentBucket.events = prepared.events.length;
        await setActivity("กำลังคัดกรองและจัดกลุ่มข้อความ", `พบข้อความที่ผ่านการคัดกรอง ${prepared.events.length.toLocaleString("en-US")} ข้อความในช่วงนี้ · เตรียมวิเคราะห์โดยไม่ลดขั้นตอน`);
        const res = await runBucket(prepared, streams, await bornSet(endMs), async (label, detail) => {
          S.activity = { label, detail: String(detail || "").slice(0, 500), at: Date.now() };
          await refreshStatus(null, { force: false });
        });
        if (res.failed) throw new Error(`AI ไม่พร้อมในรอบวิเคราะห์ (${res.failed} ชุดล้มเหลว)`);
        fails = 0; S.lastError = null; S.cursorMs = endMs; S.lastAt = Date.now(); S.stats.buckets = (S.stats.buckets || 0) + 1; prepared = null; S.currentBucket = null;
        if (S.stats.buckets % 5 === 0 || S.cursorMs >= S.cutoffMs) await save(); else await setMeta("ra_cursor", String(S.cursorMs));
        await setActivity("เสร็จสิ้นหนึ่งช่วงเวลา", `ทำเสร็จแล้ว ${S.stats.buckets.toLocaleString("en-US")} ช่วง · กำลังเตรียมช่วงถัดไป`);
      } catch (e) {
        fails++; S.lastError = String(e.message).slice(0, 200); S.activity = { label: "กำลังลองประมวลผลช่วงนี้อีกครั้ง", detail: `ครั้งที่ ${fails}/${RA.failPause} · ${S.lastError}`, at: Date.now() }; console.error(`[reanalysis] ช่วงเวลา ${sqlTime(startMs)} ล้มเหลว (${fails}/${RA.failPause}):`, e.message);
        await refreshStatus(null, { force: false });
        if (fails >= RA.failPause) { await pause(`AI ทุกตัวใช้ไม่ได้หรือโควตาเต็ม: ${S.lastError}`, Date.now() + RA.autoResumeMinutes * 60e3); return; }
        await pace(30e3);
      }
    }
    if (!stopFlag && S.cursorMs >= S.cutoffMs) { S.stats.sourceErrors = merger.errors.slice(0, 5); await finish(); }
  } catch (e) { console.error("[reanalysis] ตัวทำงานล้ม:", e.message); await pause(`ข้อผิดพลาดระบบ: ${String(e.message).slice(0, 150)}`, Date.now() + RA.autoResumeMinutes * 60e3).catch(() => {}); }
  finally { working = false; if (S.phase !== "running") setAiMode({ spread: /^(1|true)$/i.test(String(E.AI_SPREAD || "")), waitMs: Number(E.AI_WAIT_MS) || 0 }); }
}
const nextUtcMidnight = () => { const d = new Date(); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1); };

// ---------- หยุดพัก / ทำต่อ / จบ ----------
// หยุดพัก (AI ใช้ไม่ได้/โควตาเต็ม/สั่งเอง): **การล็อกการพิมพ์ต่อเนื่องจนจบกระบวนการ** ไม่ปลดชั่วคราว (ห้องยกเว้นพิมพ์ได้ตลอด) คำสั่งและระบบอื่นปิดต่อเนื่องเช่นกัน
async function pause(reason, nextTryAt) {
  S.phase = "paused"; S.pause = { reason, at: Date.now(), nextTryAt, manual: false };
  S.activity = { label: "พักการวิเคราะห์ชั่วคราว", detail: String(reason || "รอระบบพร้อม").slice(0, 500), at: Date.now() }; await save();
  await refreshStatus();
}
async function probeAI() { try { const o = await askGemini('ตอบ JSON เท่านั้น: {"ok":true}', true, {}); return !!o; } catch { return false; } }
async function resumeNow(manual = false) {
  if (S.phase !== "paused") return false;
  if (!manual && !(await probeAI())) { S.pause.nextTryAt = Date.now() + RA.autoResumeMinutes * 60e3; await save(); await refreshStatus(); return false; }
  S.phase = "running"; S.pause = null; S.activity = { label: "กำลังทำงานต่อ", detail: "กลับมาวิเคราะห์จากจุดเดิม โดยคงข้อมูลที่ทำเสร็จแล้วไว้", at: Date.now() }; await save();
  await refreshStatus();
  worker();
  return true;
}
async function finish() {
  S.phase = "finishing"; S.activity = { label: "กำลังตรวจสอบและสรุปผล", detail: "ตรวจสอบบัญชีค่าเงินและข้อมูลประกอบ ก่อนคืนสิทธิ์การใช้งานทั้งหมด", at: Date.now() }; await save();
  await refreshStatus(null, { force: false });
  const guild = await getGuild();
  try { await gold.syncGold(true); await q("update gold_state set premium=0").catch(() => {}); } catch (e) { console.error("[reanalysis] ทอง:", e.message); }
  try { await deps.reconcile?.(); } catch (e) { console.error("[reanalysis] ตรวจบัญชีอัตรา:", e.message); }
  await setMeta("analysis_standard", JSON.stringify({ version: RULES_VERSION(), at: new Date().toISOString(), by: "reanalysis", tag: S.tag }));
  await unlockTyping(guild, { deleteRole: true });
  const summary = { tag: S.tag, startedAt: S.startedAt, finishedAt: Date.now(), stats: S.stats, arch: S.arch, bucketHours: S.bucketHours, ai: aiReport() };
  await setMeta("ra_last", JSON.stringify(summary));
  const st = S.stats || {}, dropped = Object.entries(st.dropped || {}).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, v]) => `${k} ${v.toLocaleString("en-US")}`).join(" · ") || "-";
  S = { phase: "idle" }; loaded = true; await save();
  await refreshStatus({ embeds: [new EmbedBuilder().setColor(COL.up).setTitle("วิเคราะห์ใหม่ทั้งระบบเสร็จสิ้น")
    .setDescription(`ปลดล็อกการพิมพ์แล้ว ระบบและคำสั่งทั้งหมดกลับมาใช้งานได้\nข้อมูลทุกช่วงเวลาคำนวณด้วยมาตรฐานเดียวกันตั้งแต่ข้อความแรก\n\nอ่านข้อความ ${(st.seen || 0).toLocaleString("en-US")} · ใช้วิเคราะห์ ${(st.kept || 0).toLocaleString("en-US")} · คัดออก: ${dropped}\nรอบที่ใช้ AI ${st.analyzed || 0} (${aiReport().filter(p => p.uses).map(p => `${p.name.split("/").pop()} ${p.uses}`).join(" · ") || "-"}) · ประเด็น ${st.issues || 0} · เหตุการณ์/ปฏิบัติการที่นำมาใส่ตามเวลาเดิม ${Math.round(st.system || 0)}\nสำเนาข้อมูลเดิมยังเก็บไว้ ผู้ดูแลระบบลบได้ด้วย /reanalyze cleanup`).setFooter(foot()).setTimestamp()] });
  await setMeta("ra_msgs", "[]");                                    // ข้อความสุดท้ายคงไว้เป็นบันทึก รอบหน้าสร้างข้อความใหม่
  console.log("[reanalysis] เสร็จสิ้น", JSON.stringify(summary.stats));
}
const RULES_VERSION = () => `analysis-std-${(E.npm_package_version || "2.6.0")}`;

// ---------- เริ่มต้น (ถึงเวลานัด) ----------
let starting = false;
async function begin(resume = false) {
  if (starting) return;
  if (!resume && S.phase !== "scheduled") return;
  starting = true;
  try {
    const guild = await getGuild();
    if (!resume) {
      S.phase = "running"; S.stage = "prep"; S.startedAt = Date.now(); S.tag = new Date().toISOString().slice(0, 10).replace(/-/g, "") + String(S.startedAt % 100000).padStart(5, "0");
      S.bucketHours = Math.min(RA.maxBucketHours, Math.max(1, S.bucketHours || RA.bucketHours)); S.stats = {}; await save();
      S.activity = { label: "กำลังเริ่มการวิเคราะห์ใหม่", detail: "ล็อกห้องสนทนาและเตรียมสำรองข้อมูลเดิม", at: Date.now() };
      console.log("[reanalysis] เริ่มกระบวนการ", S.tag);
      await refreshStatus();
    }
    if (!S.locked) await lockTyping(guild);
    await setActivity("กำลังสำรองข้อมูลเดิม", "เก็บข้อมูลก่อนหน้าไว้เพื่อให้ย้อนกลับได้ หากจำเป็น");
    try { await deps.flush?.(); } catch { /* ข้าม */ }
    for (let k = 0; k < 120 && deps.isAnalysisRunning?.(); k++) await pace(5000);       // รอรอบวิเคราะห์ที่ค้างให้จบ
    if (!S.cutoffMs) { S.cutoffMs = Date.now(); S.stage = "archive"; await save(); }
    if (!S.metaBackup) {
      S.metaBackup = {}; for (const k of META_KEYS) S.metaBackup[k] = (await getMeta(k)) ?? null;
      S.rateBackup = Object.fromEntries((await q("select code,rate from currencies")).map(r => [r.code, r.rate]));
      await save();
    }
    if (!S.baselined) {
      await archiveAll(S.tag);
      for (const k of META_KEYS) await q("delete from meta where k=?", [k]);
      const A = S.arch.rate_history;
      if (A && !A.skip) {                                           // อัตราเริ่มต้น = จุดแรกของแต่ละสกุลเงินในประวัติเดิม
        const base = await q(`select code,rate from ${A.name} where id in (select min(id) from ${A.name} group by code)`);
        const kinds = new Map((await q("select code,coalesce(kind,'rp') as kind from currencies")).map(r => [r.code, r.kind]));
        const st = []; for (const b of base) if (["rp", "union"].includes(kinds.get(b.code)) && b.rate > 0) st.push(`update currencies set rate=${NUM(b.rate)} where code=${sq(b.code)};`, `insert into rate_history (code,rate,forecast,reason) values (${sq(b.code)},${NUM(b.rate)},${NUM(b.rate)},'เริ่มวิเคราะห์ใหม่ทั้งระบบ: ค่าเริ่มต้น');`);
        for (let k = 0; k < st.length; k += 40) await q(st.slice(k, k + 40).join("\n"));
      }
      S.baselined = true; await save();
    }
    if (S.firstMs == null) {
      await setActivity("กำลังหาข้อความแรกของประวัติ", "ตรวจหาจุดเริ่มต้นจากทุกห้องที่บอตได้รับอนุญาตให้อ่าน");
      const first = await new Merger(await deps.sources(guild), "0").firstId();
      S.firstMs = first ? Math.floor(idToMs(first) / HOUR) * HOUR : S.cutoffMs;
      S.cursorMs = S.firstMs;
    }
    S.stage = "replay"; S.activity = { label: "พร้อมวิเคราะห์ประวัติย้อนหลัง", detail: "เริ่มจากข้อความแรกและคำนวณตามลำดับเวลา", at: Date.now() }; await save(); await refreshStatus();
  } finally { starting = false; }
  worker();
}

// ---------- ตัวตั้งเวลา (ทุกนาที) ----------
export async function tick() {
  try {
    await load();
    if (S.phase === "scheduled") {
      if (Date.now() >= S.scheduledAt) return await begin();
      return await sendNotices();
    }
    if (S.phase === "running" && working) { await refreshStatus(null, { force: false }); return; }
    if (S.phase === "running" && !working && !starting) {                           // บอทเพิ่งรีสตาร์ทระหว่างทำ: ทำต่อจากขั้นเดิม
      if (S.stage === "replay") { if (!S.locked) await lockTyping(await getGuild()); return worker(); }
      return await begin(true).catch(e => console.error("[reanalysis] ทำต่อ:", e.message));
    }
    if (S.phase === "paused" && !S.locked && !starting) await lockTyping(await getGuild());          // ระหว่างหยุดพักก็ต้องล็อกต่อเนื่อง
    if (S.phase === "paused" && !S.pause?.manual && S.pause?.nextTryAt && Date.now() >= S.pause.nextTryAt) await resumeNow(false);
    if (S.phase === "finishing" && !working) { working = true; try { await finish(); } finally { working = false; } }
  } catch (e) { console.error("[reanalysis] tick:", e.message); }
}

// ---------- คำสั่ง ----------
export const commands = [
  new SlashCommandBuilder().setName("reanalyze").setDescription("วิเคราะห์ใหม่ทั้งระบบตั้งแต่ข้อความแรก (คำสั่งระดับโลก · ล็อกการพิมพ์และปิดทุกระบบ)")
    .addSubcommand(s => s.setName("schedule").setDescription("นัดเวลาเริ่ม (ประกาศล่วงหน้า 60 นาที) — ผู้ดูแลระบบ")
      .addStringOption(o => o.setName("confirm_text").setDescription(`พิมพ์ ${CONFIRM} เพื่อยืนยัน`).setRequired(true))
      .addIntegerOption(o => o.setName("delay_minutes").setDescription("นาทีก่อนเริ่ม (60-1440 ค่าเริ่มต้น 60)").setMinValue(60).setMaxValue(1440))
      .addBooleanOption(o => o.setName("urgent").setDescription("เร่งด่วน: ประกาศล่วงหน้าเพียง 5 นาที"))
      .addIntegerOption(o => o.setName("bucket_hours").setDescription("ขนาดรอบวิเคราะห์ย้อนหลัง ชั่วโมง (1-12 ค่าเริ่มต้น 3 ยิ่งน้อยยิ่งละเอียดและกินเครดิต AI มาก)").setMinValue(1).setMaxValue(RA.maxBucketHours)))
    .addSubcommand(s => s.setName("status").setDescription("ดูสถานะและความคืบหน้า (ทุกคนใช้ได้ แม้ช่วงที่ระบบปิด)"))
    .addSubcommand(s => s.setName("cancel").setDescription("ยกเลิกการนัด (ก่อนเริ่มเท่านั้น) — ผู้ดูแลระบบ"))
    .addSubcommand(s => s.setName("pause").setDescription("หยุดพักเอง: ปลดล็อกการพิมพ์ชั่วคราว — ผู้ดูแลระบบ"))
    .addSubcommand(s => s.setName("resume").setDescription("ทำต่อ (แจ้งล่วงหน้า 1 นาทีก่อนล็อกการพิมพ์) — ผู้ดูแลระบบ"))
    .addSubcommand(s => s.setName("abort").setDescription("ยกเลิกกลางทางและย้อนกลับข้อมูลเดิมทั้งหมด — ผู้ดูแลระบบ")
      .addStringOption(o => o.setName("confirm_text").setDescription("พิมพ์ ABORT เพื่อยืนยัน").setRequired(true)))
    .addSubcommand(s => s.setName("cleanup").setDescription("ลบสำเนาข้อมูลเดิมที่สำรองไว้ (หลังเสร็จสิ้น) — ผู้ดูแลระบบ")
      .addStringOption(o => o.setName("confirm_text").setDescription("พิมพ์ CLEANUP เพื่อยืนยัน").setRequired(true)))
    .addSubcommandGroup(g => g.setName("exempt").setDescription("ห้องที่ยังพิมพ์ได้ระหว่างล็อก (เช่น ห้องพบปะพูดคุย)")
      .addSubcommand(s => s.setName("add").setDescription("เพิ่มห้องยกเว้น").addChannelOption(o => o.setName("channel").setDescription("ห้องหรือหมวดหมู่").setRequired(true)))
      .addSubcommand(s => s.setName("remove").setDescription("เอาห้องยกเว้นออก").addChannelOption(o => o.setName("channel").setDescription("ห้องหรือหมวดหมู่").setRequired(true)))
      .addSubcommand(s => s.setName("list").setDescription("ดูห้องที่ยกเว้น"))),
];

async function renderStatus() {
  await load();
  if (S.phase === "scheduled") return (await noticeEmbed(Math.max(1, Math.ceil((S.scheduledAt - Date.now()) / 60000)))).embeds[0];
  return statusEmbed();
}
async function statusEmbed() {
  await load();
  const pg = progress(), st = S.stats || {};
  const phaseTh = { idle: "ยังไม่มีงานที่กำลังทำ", scheduled: "เตรียมเริ่มตามเวลานัด", running: "กำลังทำงาน", paused: "พักชั่วคราว", finishing: "กำลังสรุปผล" }[S.phase] || S.phase;
  const last = JSON.parse((await getMeta("ra_last")) || "null"), ex = [...await getExempt()].map(id => `<#${id}>`).join(" ") || "ไม่มี";
  const color = S.phase === "paused" ? COL.gold : S.phase === "finishing" ? COL.up : COL.blue;
  const e = new EmbedBuilder().setColor(color).setTitle(`สถานะการวิเคราะห์ย้อนหลัง · ${phaseTh}`).setFooter(foot()).setTimestamp();
  const lines = [];
  if (S.phase === "scheduled") lines.push(`**กำหนดเริ่ม:** ${timeTag(S.scheduledAt)}`);
  if (isBusy()) {
    if (pg.known) {
      const filled = Math.max(0, Math.min(16, Math.round(pg.pct / 100 * 16)));
      lines.push(`**ความคืบหน้าโดยรวม**  ${pg.pct}%  \`${"■".repeat(filled)}${"□".repeat(16 - filled)}\``);
      lines.push(`ช่วงประวัติ: ${dateTag(S.firstMs)} ถึง ${dateTag(S.cutoffMs)} · ทำถึง ${dateTag(S.cursorMs)}`);
    }
    lines.push(`**การพิมพ์:** ${S.locked ? `ล็อกต่อเนื่องจนจบกระบวนการ (${RA.roleName})` : "ยังไม่ได้ล็อก"} · แบ่งทำครั้งละ ${S.bucketHours} ชั่วโมง`);
    if (S.startedAt) lines.push(`เริ่มทำงาน <t:${Math.floor(S.startedAt / 1000)}:R>`);
    const act = S.activity || { label: S.phase === "paused" ? "พักการวิเคราะห์" : "กำลังดำเนินการ", detail: "กำลังประมวลผลข้อมูล" };
    lines.push(`\n**ตอนนี้:** ${act.label}`);
    if (act.detail) lines.push(act.detail);
    if (act.at) lines.push(`อัปเดตล่าสุด <t:${Math.floor(act.at / 1000)}:R>`);
    if (S.currentBucket) {
      const cb = S.currentBucket;
      lines.push(`ช่วงที่กำลังทำ: ${dateTag(cb.startMs)} – ${dateTag(cb.endMs)}${cb.events != null ? ` · ${cb.events.toLocaleString("en-US")} ข้อความ` : " · กำลังรวบรวมข้อความ"}${cb.parts ? ` · ชุดที่ ${cb.part}/${cb.parts}` : ""}`);
    }
    e.addFields(
      { name: "งานที่เสร็จแล้ว", value: `อ่านพบ **${(st.seen || 0).toLocaleString("en-US")}** ข้อความ · นำไปวิเคราะห์ **${(st.kept || 0).toLocaleString("en-US")}** ข้อความ\nประมวลผลแล้ว **${st.analyzed || 0}** ชุด · ช่วงเวลาที่เสร็จ **${st.buckets || 0}** · ประเด็นที่พบ **${st.issues || 0}**`, inline: false },
      { name: "AI ที่ช่วยกันทำงาน", value: (() => {
        const ai = aiReport();
        if (!ai.length) return "ยังไม่พบโมเดลที่พร้อมใช้งาน";
        return ai.map(p => {
          const state = p.active ? "กำลังตอบ" : p.left ? `พักอีก ${formatWait(p.left)}` : p.uses ? "พร้อมรับงาน" : "ยังไม่ได้รับงาน";
          const use = p.uses ? ` · รับงานสำเร็จ ${p.uses} ครั้ง` : "";
          return `• **${aiLabel(p.name)}** — ${state}${use}`;
        }).join("\n").slice(0, 1000);
      })(), inline: false },
    );
    const dr = Object.entries(st.dropped || {}).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, v]) => `${k} ${v.toLocaleString("en-US")}`).join(" · ");
    if (dr) e.addFields({ name: "ข้อความที่ไม่นำมาวิเคราะห์", value: dr.slice(0, 1000), inline: false });
    if (S.pause) lines.push(`\n**เหตุผลที่พัก:** ${S.pause.reason}${S.pause.nextTryAt ? `\nลองทำต่อ ${timeTag(S.pause.nextTryAt)}` : "\nรอผู้ดูแลระบบสั่ง /reanalyze resume"}`);
    if (S.lastError && S.phase !== "paused") lines.push(`\nหมายเหตุล่าสุด: ${S.lastError}`);
    e.addFields({ name: "ห้องที่ยังเปิดให้พิมพ์", value: ex, inline: false });
  } else if (S.phase === "idle" && last) {
    lines.push(`ครั้งล่าสุดเสร็จ <t:${Math.floor(last.finishedAt / 1000)}:R> · อ่าน ${(last.stats?.seen || 0).toLocaleString("en-US")} ข้อความ · นำไปวิเคราะห์ ${(last.stats?.kept || 0).toLocaleString("en-US")} ข้อความ`);
  } else if (S.phase === "idle") lines.push("ยังไม่เคยวิเคราะห์ใหม่ทั้งระบบ");
  lines.push("ดูรายละเอียดได้ด้วยคำสั่ง /reanalyze status");
  return e.setDescription(lines.join("\n"));
}

export async function handle(i, say) {
  if (i.commandName !== "reanalyze") return false;
  await load();
  const group = i.options.getSubcommandGroup(false), sub = i.options.getSubcommand();
  if (sub === "status") return say({ embeds: [await statusEmbed()] });
  if (!i.memberPermissions?.has(ADMIN)) return say("คำสั่งนี้สงวนสิทธิ์สำหรับผู้ดูแลระบบ (ดูสถานะได้ด้วย /reanalyze status)");

  if (group === "exempt") {
    const ex = await getExempt();
    if (sub === "list") return say(ex.size ? `ห้องที่ยังพิมพ์ได้ระหว่างล็อก: ${[...ex].map(id => `<#${id}>`).join(" ")}\n(ห้องติดต่อผู้ดูแลระบบ AWB-TICKET ยกเว้นอัตโนมัติ)` : "ยังไม่มีห้องยกเว้น (ทุกห้องจะถูกล็อก ยกเว้นห้องติดต่อผู้ดูแลระบบ)");
    const ch = i.options.getChannel("channel");
    if (sub === "add") ex.add(ch.id); else ex.delete(ch.id);
    await setExempt(ex);
    return say(`${sub === "add" ? "เพิ่ม" : "เอาออก"}ห้องยกเว้น <#${ch.id}> แล้ว${isBusy() && S.locked ? "\nมีผลกับล็อกครั้งถัดไป (ครั้งนี้ล็อกไปแล้ว)" : ""}`);
  }
  if (sub === "schedule") {
    if (S.phase !== "idle") return say(`มีกระบวนการอยู่แล้ว (${S.phase}) ดู /reanalyze status`);
    if (i.options.getString("confirm_text") !== CONFIRM) return say(`ยกเลิก: ต้องพิมพ์ ${CONFIRM} ในช่อง confirm_text เพื่อยืนยัน\nคำสั่งนี้จะล็อกการพิมพ์ทั้งเซิร์ฟเวอร์ (ยกเว้นห้องยกเว้น) ปิดทุกคำสั่ง และคำนวณค่าเงินใหม่ตั้งแต่ข้อความแรก ใช้เวลานานและกินเครดิต AI มาก`);
    const urgent = !!i.options.getBoolean("urgent");
    const delay = urgent ? RA.urgentMinutes : (i.options.getInteger("delay_minutes") || RA.noticeMinutes);
    const ex = await getExempt();
    S = { phase: "scheduled", scheduledAt: Date.now() + delay * 60e3, initialMin: delay, by: i.user.id, bucketHours: i.options.getInteger("bucket_hours") || RA.bucketHours, notices: {}, stats: {} };
    await save();
    await say(`นัดวิเคราะห์ใหม่ทั้งระบบแล้ว เริ่ม ${timeTag(S.scheduledAt)} · รอบละ ${S.bucketHours} ชั่วโมง${ex.size ? "" : "\nยังไม่ได้ตั้งห้องยกเว้น: ใช้ /reanalyze exempt add เพื่อให้ห้องพบปะพูดคุยยังพิมพ์ได้"}`);
    await refreshStatus();                                           // ข้อความสถานะเดียว (แก้ไขต่อเนื่อง)
    await dmOwnersOnce(await noticeEmbed(delay));
    await sendNotices();
    return true;
  }
  if (sub === "cancel") {
    if (S.phase !== "scheduled") return say("ยกเลิกได้เฉพาะตอนที่นัดไว้และยังไม่เริ่ม (ถ้าเริ่มแล้วใช้ /reanalyze abort)");
    S = { phase: "idle" }; await save();
    await refreshStatus({ content: "ยกเลิกการวิเคราะห์ใหม่ทั้งระบบที่นัดไว้แล้ว ทุกอย่างใช้งานตามปกติ", embeds: [] });
    await setMeta("ra_msgs", "[]");
    return say("ยกเลิกการนัดแล้ว");
  }
  if (sub === "pause") {
    if (S.phase !== "running") return say("หยุดพักได้เฉพาะตอนกำลังวิเคราะห์");
    stopFlag = true; for (let k = 0; k < 60 && working; k++) await pace(1000);
    await pause("ผู้ดูแลระบบสั่งหยุดพัก", null); S.pause.manual = true; await save(); await refreshStatus();
    return say("หยุดพักแล้ว (การล็อกการพิมพ์และคำสั่งยังปิดต่อเนื่องจนจบกระบวนการ) ใช้ /reanalyze resume เมื่อพร้อม");
  }
  if (sub === "resume") {
    if (S.phase !== "paused") return say("ทำต่อได้เฉพาะตอนที่หยุดพักอยู่");
    return say((await resumeNow(true)) ? "ทำต่อแล้ว" : "ทำต่อไม่ได้ในขณะนี้");
  }
  if (sub === "abort") {
    if (i.options.getString("confirm_text") !== "ABORT") return say("ยกเลิก: ต้องพิมพ์ ABORT เพื่อยืนยัน");
    if (!["running", "paused"].includes(S.phase)) return say("ย้อนกลับได้เฉพาะตอนที่กำลังทำหรือหยุดพัก");
    stopFlag = true; for (let k = 0; k < 120 && working; k++) await pace(1000);
    await say("กำลังย้อนกลับข้อมูลเดิม");
    const guild = await getGuild();
    await restoreAll();
    for (const [c, r] of Object.entries(S.rateBackup || {})) await q("update currencies set rate=? where code=?", [r, c]);
    for (const [k, v] of Object.entries(S.metaBackup || {})) if (v != null) await setMeta(k, v);
    await unlockTyping(guild, { deleteRole: true });
    S = { phase: "idle" }; await save();
    await refreshStatus({ content: "ยกเลิกการวิเคราะห์ใหม่ทั้งระบบ ย้อนกลับข้อมูลเดิมแล้ว ปลดล็อกการพิมพ์และเปิดระบบทั้งหมด", embeds: [] });
    await setMeta("ra_msgs", "[]");
    return i.followUp({ content: "ย้อนกลับเรียบร้อย", ...eph });
  }
  if (sub === "cleanup") {
    if (i.options.getString("confirm_text") !== "CLEANUP") return say("ยกเลิก: ต้องพิมพ์ CLEANUP เพื่อยืนยัน");
    if (S.phase !== "idle") return say("ลบสำเนาได้หลังเสร็จสิ้นเท่านั้น");
    const last = JSON.parse((await getMeta("ra_last")) || "null");
    if (!last?.arch) return say("ไม่พบสำเนาที่ต้องลบ");
    const n = await dropArchives(last.arch); await q("delete from meta where k='ra_last'");
    return say(`ลบสำเนาข้อมูลเดิม ${n} ตารางแล้ว`);
  }
  return say("ไม่รู้จักคำสั่งนี้");
}

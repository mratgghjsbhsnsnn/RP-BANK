// การจัดการเซิร์ฟเวอร์ที่ติดตั้งบอท: เจ้าของบอทเท่านั้นที่ดู/บล็อก/ปลดบล็อกได้
import { SlashCommandBuilder, EmbedBuilder } from "discord.js";
import { q, E, ctx, COL, foot, isBotOwner } from "../core/lib.js";
import { localizeCommandJSON } from "./command-locales.js";

export const BOT_OWNER_ID = String(E.BOT_OWNER_ID || "1366502576006365206");
const SNOWFLAKE_RE = /^\d{17,20}$/;
const policyCache = new Map();
const policyGeneration = new Map();
const policyChangesInFlight = new Map();
function beginPolicyChange(id) {
  const key = String(id);
  policyChangesInFlight.set(key, (policyChangesInFlight.get(key) || 0) + 1);
  invalidatePolicy(key);
}
function endPolicyChange(id) {
  const key = String(id);
  const remaining = (policyChangesInFlight.get(key) || 1) - 1;
  if (remaining > 0) policyChangesInFlight.set(key, remaining);
  else policyChangesInFlight.delete(key);
  invalidatePolicy(key);
}
const POLICY_TTL_MS = 30000; // ลด D1 round-trip ในทุก interaction; การ block/unblock จะ invalidate ทันที
const invalidatePolicy = id => {
  const key = String(id);
  policyGeneration.set(key, (policyGeneration.get(key) || 0) + 1);
  policyCache.delete(key);
};

export const command = new SlashCommandBuilder()
  .setName("serveradmin")
  .setDescription("เครื่องมือส่วนตัวของผู้สร้างบอท สำหรับตรวจสอบและควบคุมเซิร์ฟเวอร์")
  .addSubcommand(s => s.setName("list").setDescription("ดูรายชื่อเซิร์ฟเวอร์ที่บอทเข้าร่วม")
    .addIntegerOption(o => o.setName("page").setDescription("หน้าที่ต้องการดู").setMinValue(1)))
  .addSubcommand(s => s.setName("status").setDescription("ตรวจสอบสถานะของเซิร์ฟเวอร์")
    .addStringOption(o => o.setName("guild_id").setDescription("Discord Server ID (เว้นว่าง = เซิร์ฟเวอร์นี้)")))
  .addSubcommand(s => s.setName("block").setDescription("บล็อกเซิร์ฟเวอร์ ไม่ให้สมาชิกทุกคนใช้บอท")
    .addStringOption(o => o.setName("guild_id").setDescription("Discord Server ID").setRequired(true))
    .addStringOption(o => o.setName("reason").setDescription("เหตุผลในการบล็อก").setMaxLength(300)))
  .addSubcommand(s => s.setName("unblock").setDescription("ปลดบล็อกเซิร์ฟเวอร์")
    .addStringOption(o => o.setName("guild_id").setDescription("Discord Server ID").setRequired(true)))
  .setDMPermission(false)
  .setDefaultMemberPermissions(0n);

export function commandJSON() {
  return localizeCommandJSON(command.toJSON());
}

export const isBotOwnerId = userId => String(userId || "") === BOT_OWNER_ID || isBotOwner(userId);   // + ผู้สร้าง/ทีมของแอปที่ Discord แจ้ง

export function guildInteractionDecision(guildId, userId, commandName, policy) {
  const isControlCommand = commandName === "serveradmin";
  const isOwner = isBotOwnerId(userId);
  if (policy?.error && !(isControlCommand && isOwner)) {
    return { allowed: false, message: "ไม่สามารถตรวจสอบสิทธิ์เซิร์ฟเวอร์ได้ในขณะนี้ ระบบจึงปิดการใช้งานไว้ชั่วคราวเพื่อความปลอดภัย" };
  }
  if (policy?.blocked && !(isControlCommand && isOwner)) {
    return { allowed: false, message: "เซิร์ฟเวอร์นี้ถูกผู้สร้างบอทระงับการใช้งานแล้ว สมาชิกทุกคนรวมถึงเจ้าของเซิร์ฟเวอร์ไม่สามารถใช้คำสั่ง ปุ่ม หรือเมนูของระบบธนาคารได้" };
  }
  if (String(guildId) !== String(E.GUILD_ID) && !isControlCommand) {
    return { allowed: false, message: "บอทนี้เปิดใช้งานระบบธนาคารเฉพาะเซิร์ฟเวอร์หลักเท่านั้น เซิร์ฟเวอร์นี้ยังไม่ได้รับอนุญาตให้ใช้ระบบ" };
  }
  return { allowed: true, message: "" };
}

function cleanName(value, max = 90) {
  return String(value || "ไม่ทราบชื่อเซิร์ฟเวอร์").replace(/[\r\n`]/g, " ").trim().slice(0, max) || "ไม่ทราบชื่อเซิร์ฟเวอร์";
}

export async function ensureGuildRecord(guild) {
  if (!guild?.id) return;
  invalidatePolicy(guild.id);
  await q(`insert into bot_guilds
      (guild_id,guild_name,owner_id,member_count,present,first_joined_at,last_seen_at)
    values (?,?,?,?,1,datetime('now'),datetime('now'))
    on conflict(guild_id) do update set
      guild_name=excluded.guild_name,
      owner_id=coalesce(excluded.owner_id,bot_guilds.owner_id),
      member_count=coalesce(excluded.member_count,bot_guilds.member_count),
      present=1,
      last_seen_at=datetime('now'),
      left_at=null`, [
    String(guild.id), cleanName(guild.name), guild.ownerId ? String(guild.ownerId) : null,
    Number.isFinite(guild.memberCount) ? guild.memberCount : null,
  ]);
  invalidatePolicy(guild.id);
}

export async function markGuildLeft(guildId) {
  if (!guildId) return;
  await q("update bot_guilds set present=0,left_at=datetime('now'),last_seen_at=datetime('now') where guild_id=?", [String(guildId)]);
}

export async function getGuildPolicy(guildId) {
  const id = String(guildId);
  // ระหว่างเขียนสถานะบล็อก/ปลดบล็อก ให้ปิดการใช้งานไว้ก่อนเพื่อกัน race กับ cache
  if (policyChangesInFlight.has(id)) return { blocked: true, row: null, error: false, pending: true };
  const cached = policyCache.get(id);
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  const generation = policyGeneration.get(id) || 0;
  try {
    const [row] = await q("select guild_id,blocked,present,guild_name,owner_id,member_count,block_reason,blocked_by,blocked_at from bot_guilds where guild_id=?", [id]);
    if ((policyGeneration.get(id) || 0) !== generation) return getGuildPolicy(id);
    // ไม่มีทะเบียน = ยังยืนยันสิทธิ์ไม่ได้ จึง fail-closed จนกว่าจะบันทึกเซิร์ฟเวอร์
    const value = row
      ? { blocked: !!Number(row.blocked || 0), row, error: false }
      : { blocked: true, row: null, error: true };
    policyCache.set(id, { value, expiresAt: Date.now() + POLICY_TTL_MS });
    return value;
  } catch (error) {
    if ((policyGeneration.get(id) || 0) !== generation) return getGuildPolicy(id);
    // Fail closed: หากอ่านสถานะความปลอดภัยจาก D1 ไม่ได้ จะไม่อนุญาตการใช้งาน
    console.error("[server-control] อ่านสถานะเซิร์ฟเวอร์ไม่สำเร็จ:", error?.message || error);
    const value = { blocked: true, row: null, error: true };
    policyCache.set(id, { value, expiresAt: Date.now() + POLICY_TTL_MS });
    return value;
  }
}

export async function isGuildBlocked(guildId) {
  return (await getGuildPolicy(guildId)).blocked;
}

export async function commandPayloadForGuild(guildId, mainCommands = []) {
  const policy = await getGuildPolicy(guildId);
  if (String(guildId) === String(E.GUILD_ID)) {
    // เซิร์ฟเวอร์หลัก: ลงทะเบียนชุดคำสั่งเต็มเสมอ เว้นแต่ถูกบล็อกจริง (มีแถวใน bot_guilds และ blocked=1)
    // ห้ามถอนคำสั่งทั้งหมดเพียงเพราะอ่าน D1 ชั่วคราวไม่ได้ (policy.error) เพราะค่า hash จะถูกบันทึกไว้
    // และคำสั่งจะหายจากเมนูไปจนกว่าจะเปลี่ยนโค้ด; ด่าน guildInteractionDecision ยัง fail-closed ตอนใช้งานจริง
    if (!(policy.blocked && !policy.error)) return mainCommands;
  }
  // เซิร์ฟเวอร์อื่นจะมีเฉพาะเครื่องมือผู้สร้างบอท ไม่เปิดระบบธนาคารที่ใช้ค่าตั้งค่าร่วมกัน
  return [commandJSON()];
}

async function findGuild(guildId) {
  const manager = ctx.bot?.guilds;
  const cached = manager?.cache?.get?.(String(guildId));
  if (cached) return cached;
  if (typeof manager?.fetch !== "function") return null;
  try { return await manager.fetch(String(guildId)); }
  catch { return null; }
}

async function setGuildBlocked(guildId, blocked, actorId, reason = null) {
  const id = String(guildId);
  // ปิดสิทธิ์ทันทีตั้งแต่ก่อน fetch/อ่าน D1 เพื่อกัน interaction ที่เข้ามาคาบเกี่ยว
  beginPolicyChange(id);
  try {
    const guild = await findGuild(id);
    const known = (await q("select guild_name,owner_id,member_count from bot_guilds where guild_id=?", [id]))[0];
    const name = cleanName(guild?.name || known?.guild_name || "ยังไม่เคยพบเซิร์ฟเวอร์นี้");
    const ownerId = guild?.ownerId ? String(guild.ownerId) : known?.owner_id || null;
    const memberCount = Number.isFinite(guild?.memberCount) ? guild.memberCount : known?.member_count ?? null;

    if (blocked) {
      await q(`insert into bot_guilds
          (guild_id,guild_name,owner_id,member_count,present,blocked,block_reason,blocked_by,blocked_at,first_joined_at,last_seen_at)
        values (?,?,?,?,?,1,?,?,datetime('now'),datetime('now'),datetime('now'))
        on conflict(guild_id) do update set
          guild_name=excluded.guild_name,
          owner_id=coalesce(excluded.owner_id,bot_guilds.owner_id),
          member_count=coalesce(excluded.member_count,bot_guilds.member_count), present=excluded.present,
          blocked=1, block_reason=excluded.block_reason,
          blocked_by=excluded.blocked_by, blocked_at=datetime('now'), last_seen_at=datetime('now')`,
      [id, name, ownerId, memberCount, guild ? 1 : 0, reason, String(actorId)]);
    } else {
      await q(`insert into bot_guilds
          (guild_id,guild_name,owner_id,member_count,present,blocked,first_joined_at,last_seen_at)
        values (?,?,?,?,?,0,datetime('now'),datetime('now'))
        on conflict(guild_id) do update set
          guild_name=excluded.guild_name,
          owner_id=coalesce(excluded.owner_id,bot_guilds.owner_id),
          member_count=coalesce(excluded.member_count,bot_guilds.member_count), present=excluded.present,
          blocked=0, block_reason=null, blocked_by=null, blocked_at=null, last_seen_at=datetime('now')`,
      [id, name, ownerId, memberCount, guild ? 1 : 0]);
    }

    await q("insert into bot_guild_audit (guild_id,action,actor_id,reason) values (?,?,?,?)",
      [id, blocked ? "block" : "unblock", String(actorId), reason || null]);
    return { guild, name };
  } finally {
    endPolicyChange(id);
  }
}

function policyLabel(guildId, row) {
  if (Number(row?.blocked)) return "⛔ บล็อกแล้ว";
  if (row && !Number(row.present)) return "⚪ ไม่ได้อยู่ในเซิร์ฟเวอร์";
  if (String(guildId) === String(E.GUILD_ID)) return "✅ เซิร์ฟเวอร์หลัก · เปิดใช้งาน";
  return "🔒 จำกัดการใช้งาน · ยังไม่รองรับหลายเซิร์ฟเวอร์";
}

async function showList(i, say) {
  const rows = await q(`select guild_id,guild_name,owner_id,member_count,blocked,block_reason,first_joined_at
    from bot_guilds where present=1 order by case when guild_id=? then 0 else 1 end, guild_name collate nocase`, [String(E.GUILD_ID)]);
  const pageSize = 12;
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  const page = Math.min(pageCount, Math.max(1, Number(i.options.getInteger("page") || 1)));
  const slice = rows.slice((page - 1) * pageSize, page * pageSize);
  const description = slice.map((r, index) => {
    const n = (page - 1) * pageSize + index + 1;
    const status = policyLabel(r.guild_id, r);
    const owner = r.owner_id ? `<@${r.owner_id}>` : "ไม่ทราบ";
    const members = r.member_count != null && Number.isFinite(Number(r.member_count)) ? Number(r.member_count).toLocaleString("en-US") : "ไม่ทราบ";
    const reason = Number(r.blocked) && r.block_reason ? `\nเหตุผล: ${cleanName(r.block_reason, 140)}` : "";
    return `**${n}. ${cleanName(r.guild_name)}**\nID: \`${r.guild_id}\` · ${status}\nผู้สร้างเซิร์ฟเวอร์: ${owner} · สมาชิก: ${members}${reason}`;
  }).join("\n\n") || "ขณะนี้ยังไม่มีข้อมูลเซิร์ฟเวอร์ที่บอทเข้าร่วม";
  const blocked = rows.filter(r => Number(r.blocked)).length;
  const embed = new EmbedBuilder().setColor(COL.blue).setTitle("เซิร์ฟเวอร์ที่บอทเข้าร่วม")
    .setDescription(description)
    .addFields(
      { name: "จำนวนเซิร์ฟเวอร์", value: String(rows.length), inline: true },
      { name: "ถูกบล็อก", value: String(blocked), inline: true },
      { name: "เซิร์ฟเวอร์หลัก", value: E.GUILD_ID ? `\`${E.GUILD_ID}\`` : "ยังไม่ได้กำหนด", inline: false },
    )
    .setFooter({ text: `หน้า ${page}/${pageCount} · ${foot().text}` });
  return say({ embeds: [embed] });
}

async function showStatus(guildId, say) {
  if (!SNOWFLAKE_RE.test(String(guildId || ""))) return say("รูปแบบ Discord Server ID ไม่ถูกต้อง");
  const [row] = await q(`select guild_id,guild_name,owner_id,member_count,present,blocked,block_reason,blocked_by,blocked_at,first_joined_at,last_seen_at,left_at
    from bot_guilds where guild_id=?`, [String(guildId)]);
  if (!row) return say(`ไม่พบข้อมูลเซิร์ฟเวอร์ \`${guildId}\` ในทะเบียน`);
  const status = policyLabel(row.guild_id, row);
  const fields = [
    `**${cleanName(row.guild_name)}**`,
    `ID: \`${row.guild_id}\``,
    `สถานะ: ${status}`,
    `บอทยังอยู่ในเซิร์ฟเวอร์: ${Number(row.present) ? "ใช่" : "ไม่"}`,
    `ผู้สร้างเซิร์ฟเวอร์: ${row.owner_id ? `<@${row.owner_id}>` : "ไม่ทราบ"}`,
    `จำนวนสมาชิกที่บันทึกล่าสุด: ${row.member_count == null ? "ไม่ทราบ" : row.member_count}`,
  ];
  if (Number(row.blocked)) fields.push(`เหตุผลที่บล็อก: ${row.block_reason || "ไม่ได้ระบุ"}`, `บล็อกโดย: ${row.blocked_by ? `<@${row.blocked_by}>` : "ไม่ทราบ"}`, `วันที่บล็อก: ${row.blocked_at || "ไม่ทราบ"}`);
  return say(fields.join("\n"));
}

export async function handle(i, say, mainCommands = []) {
  if (i.commandName !== "serveradmin") return false;
  if (!isBotOwnerId(i.user?.id)) return say("คำสั่งนี้สงวนไว้สำหรับผู้สร้างบอทเท่านั้น");

  const sub = i.options.getSubcommand();
  if (sub === "list") return showList(i, say);
  if (sub === "status") {
    const id = i.options.getString("guild_id") || i.guildId || E.GUILD_ID;
    return showStatus(id, say);
  }

  const id = i.options.getString("guild_id");
  if (!SNOWFLAKE_RE.test(String(id || ""))) return say("Discord Server ID ไม่ถูกต้อง กรุณาใส่ตัวเลข ID ของเซิร์ฟเวอร์โดยตรง");

  if (sub === "block") {
    const reason = String(i.options.getString("reason") || "ระงับโดยผู้สร้างบอท").trim().slice(0, 300);
    const result = await setGuildBlocked(id, true, i.user.id, reason);
    let syncNote = "บันทึกการบล็อกล่วงหน้าแล้ว จะมีผลทันทีเมื่อบอทเข้าร่วมเซิร์ฟเวอร์นี้";
    if (result.guild) {
      try {
        await result.guild.commands.set(await commandPayloadForGuild(id, mainCommands));
        syncNote = "ซิงก์คำสั่ง Discord แล้ว โดยเหลือเฉพาะ /serveradmin สำหรับผู้สร้างบอท";
      } catch (error) {
        console.error(`[server-control] ซ่อนคำสั่งของ ${id} ไม่สำเร็จ:`, error?.message || error);
        syncNote = "Discord ยังซ่อนรายการคำสั่งเดิมไม่สำเร็จ แต่ด่านตรวจสิทธิ์ได้ปิดการทำงานของคำสั่ง ปุ่ม และเมนูในเซิร์ฟเวอร์นี้แล้ว";
      }
    }
    return say(`บล็อกเซิร์ฟเวอร์ **${result.name}** เรียบร้อยแล้ว\nID: \`${id}\`\nสมาชิกทุกคน รวมถึงผู้ดูแลและเจ้าของเซิร์ฟเวอร์ ใช้ระบบธนาคารในเซิร์ฟเวอร์นี้ไม่ได้\n${syncNote}\nการบล็อกถูกบันทึกถาวรใน D1 และยังมีผลหากเชิญบอทกลับเข้ามา`);
  }

  if (sub === "unblock") {
    const result = await setGuildBlocked(id, false, i.user.id);
    let syncNote = "บันทึกการปลดบล็อกแล้ว จะซิงก์คำสั่งเมื่อบอทเข้าร่วมเซิร์ฟเวอร์นี้อีกครั้ง";
    if (result.guild) {
      try {
        await result.guild.commands.set(await commandPayloadForGuild(id, mainCommands));
        syncNote = "ซิงก์รายการคำสั่ง Discord แล้ว";
      } catch (error) {
        console.error(`[server-control] คืนคำสั่งของ ${id} ไม่สำเร็จ:`, error?.message || error);
        syncNote = "ปลดบล็อกใน D1 แล้ว แต่ Discord ยังซิงก์รายการคำสั่งไม่สำเร็จ อาจต้องรีสตาร์ตบอทเพื่อลงทะเบียนใหม่";
      }
    }
    const note = String(id) === String(E.GUILD_ID)
      ? "เซิร์ฟเวอร์หลักสามารถกลับมาใช้ระบบเดิมได้"
      : "เซิร์ฟเวอร์นี้ยังไม่รองรับระบบธนาคารหลายเซิร์ฟเวอร์ จึงยังไม่เปิดใช้คำสั่งธนาคาร";
    return say(`ปลดบล็อกเซิร์ฟเวอร์ **${result.name}** เรียบร้อยแล้ว\nID: \`${id}\`\n${note}\n${syncNote}`);
  }

  return say("ไม่รู้จักคำสั่งย่อย ใช้ /serveradmin list, status, block หรือ unblock");
}

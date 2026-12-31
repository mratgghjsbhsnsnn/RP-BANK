// ระบบสถานการณ์โลกแบบ Forum เดียว: แต่ละโพสต์ (Thread) แทนหนึ่งประเทศ
// รองรับการจำแนกจากรหัสประเทศในชื่อกระทู้ และการผูกกระทู้ด้วยคำสั่ง /rpforum bind
import { SlashCommandBuilder, ChannelType, PermissionFlagsBits, EmbedBuilder } from "discord.js";
import { q, COL, foot, hasAdmin } from "../core/lib.js";
import { detectCountryFromTitle } from "./forum-routing.js";

let worldByGuild = new Map();
let byThread = new Map();
let countriesByGuild = new Map();
const key = (guildId, id) => `${String(guildId || "")}:${String(id || "")}`;
const codeValue = value => String(value || "").trim().toUpperCase();

export async function refresh() {
  const [worldRows, threadRows, currencyRows] = await Promise.all([
    q("select guild_id,forum_channel_id from world_forums"),
    q(`select t.guild_id,t.thread_id,t.code,c.country,c.name
      from country_forum_threads t left join currencies c on upper(c.code)=upper(t.code) and coalesce(c.kind,'rp')='rp'`),
    q("select code,country,name,kind from currencies where coalesce(kind,'rp')='rp'")
  ]);
  const world = new Map(), threads = new Map(), countries = new Map();
  for (const row of worldRows) world.set(String(row.guild_id), String(row.forum_channel_id));
  for (const row of threadRows) threads.set(key(row.guild_id, row.thread_id), {
    guild_id: String(row.guild_id), thread_id: String(row.thread_id), code: codeValue(row.code),
    country: String(row.country || row.name || row.code), source: "manual"
  });
  for (const row of currencyRows) {
    const guildIds = [...world.keys()];
    for (const guildId of guildIds) {
      const list = countries.get(guildId) || [];
      list.push({ code: codeValue(row.code), country: String(row.country || row.name || row.code), name: String(row.name || "") });
      countries.set(guildId, list);
    }
  }
  worldByGuild = world;
  byThread = threads;
  countriesByGuild = countries;
  return world.size;
}

export const mappingCount = () => worldByGuild.size;
export const isMappedForum = (guildId, channelId) => worldByGuild.get(String(guildId)) === String(channelId);
export const worldForumId = guildId => worldByGuild.get(String(guildId)) || null;

function detectFromTitle(guildId, title) {
  return detectCountryFromTitle(title, countriesByGuild.get(String(guildId)) || []);
}

export function forumForMessage(message) {
  const channel = message?.channel;
  if (!channel) return null;
  const guildId = String(message.guildId || channel.guildId || "");
  const parentId = channel.isThread?.() ? String(channel.parentId || "") : String(channel.id || "");
  if (!isMappedForum(guildId, parentId)) return null;
  if (channel.isThread?.()) {
    const manuallyBound = byThread.get(key(guildId, channel.id));
    const country = manuallyBound || detectFromTitle(guildId, channel.name);
    if (country) return { ...country, isWorld: true, parentId, threadId: String(channel.id) };
    return { isWorld: true, parentId, threadId: String(channel.id), code: null, country: null, source: "unmapped" };
  }
  return { isWorld: true, parentId, threadId: null, code: null, country: null, source: "world" };
}

export function sourceLabel(guildId, thread) {
  const manual = byThread.get(key(guildId, thread?.id));
  const country = manual || detectFromTitle(guildId, thread?.name);
  if (country) return `ประเทศ ${country.country || country.code} (${country.code}) · ${thread.name}`;
  return `สถานการณ์โลก · ยังไม่ระบุประเทศ · ${thread?.name || "กระทู้"}`;
}

const codeOption = option => option.setName("code").setDescription("รหัสสกุลเงินประเทศ เช่น ZRF").setRequired(true).setMaxLength(8);
export const commands = [
  new SlashCommandBuilder().setName("rpforum").setDescription("ตั้งค่า Forum สถานการณ์โลกและแยกประเทศตามกระทู้")
    .addSubcommand(sub => sub.setName("set").setDescription("กำหนด Forum หลักชื่อสถานการณ์โลก (ใช้เพียงห้องเดียว)")
      .addChannelOption(option => option.setName("forum").setDescription("Forum Channel สถานการณ์โลก").setRequired(true).addChannelTypes(ChannelType.GuildForum)))
    .addSubcommand(sub => sub.setName("bind").setDescription("ผูกกระทู้ปัจจุบันกับประเทศ (ใช้ภายในกระทู้ของ Forum สถานการณ์โลก)")
      .addStringOption(codeOption))
    .addSubcommand(sub => sub.setName("unbind").setDescription("ยกเลิกการผูกประเทศของกระทู้ปัจจุบัน"))
    .addSubcommand(sub => sub.setName("list").setDescription("ดู Forum หลักและกระทู้ที่ผูกกับประเทศ"))
    .addSubcommand(sub => sub.setName("remove").setDescription("ยกเลิกการตั้งค่า Forum สถานการณ์โลก")),
];

export async function handle(interaction, say) {
  if (interaction.commandName !== "rpforum") return false;
  const sub = interaction.options.getSubcommand();
  const guildId = String(interaction.guildId || "");
  const isAdmin = hasAdmin(interaction);

  if (sub === "list") {
    const [world, rows] = await Promise.all([
      q("select forum_channel_id from world_forums where guild_id=?", [guildId]),
      q(`select t.thread_id,t.code,c.country,c.name from country_forum_threads t
        left join currencies c on upper(c.code)=upper(t.code) and coalesce(c.kind,'rp')='rp'
        where t.guild_id=? order by t.code`, [guildId])
    ]);
    const e = new EmbedBuilder().setColor(COL.blue).setTitle("Forum สถานการณ์โลก");
    e.setDescription(world.length ? `**Forum หลัก:** <#${world[0].forum_channel_id}>` : "ยังไม่ได้กำหนด Forum หลัก ใช้ /rpforum set ก่อน");
    if (rows.length) e.addFields({ name: "กระทู้ที่ผูกประเทศด้วยตนเอง", value: rows.slice(0, 25).map(r => `**${r.country || r.name || r.code} (${r.code})**\n<#${r.thread_id}>`).join("\n\n").slice(0, 1000) });
    e.addFields({ name: "การจำแนกอัตโนมัติ", value: "กระทู้ที่มีรหัสประเทศในชื่อ เช่น `[ZRF] สถานการณ์ซาเรเฟีย` จะถูกจำแนกอัตโนมัติ กระทู้ที่ยังไม่รู้ประเทศจะถูกเก็บเป็นสถานการณ์โลกที่ยังไม่ระบุประเทศ" });
    e.setFooter(foot());
    return say({ embeds: [e] });
  }

  if (sub === "set") {
    if (!isAdmin) return say("เฉพาะผู้ดูแลระบบสามารถกำหนด Forum สถานการณ์โลกได้");
    const forum = interaction.options.getChannel("forum");
    if (!forum || forum.type !== ChannelType.GuildForum || String(forum.guildId) !== guildId) return say("กรุณาเลือก Forum Channel ในเซิร์ฟเวอร์นี้");
    const me = interaction.guild?.members?.me;
    if (!me) return say("ไม่สามารถตรวจสอบสมาชิกบอทในเซิร์ฟเวอร์นี้ได้ กรุณาลองใหม่อีกครั้ง");
    const perms = forum.permissionsFor(me);
    if (!perms?.has(PermissionFlagsBits.ViewChannel) || !perms?.has(PermissionFlagsBits.ReadMessageHistory)) return say("บอทยังอ่าน Forum นี้ไม่ได้ ต้องมี View Channel และ Read Message History");
    await q(`insert into world_forums (guild_id,forum_channel_id,created_by,created_at,updated_at)
      values (?,?,?,datetime('now'),datetime('now'))
      on conflict(guild_id) do update set forum_channel_id=excluded.forum_channel_id,created_by=excluded.created_by,updated_at=datetime('now')`,
      [guildId, forum.id, interaction.user.id]);
    await refresh();
    return say(`ตั้ง <#${forum.id}> เป็น **Forum สถานการณ์โลก** แล้ว\n\nให้สร้างกระทู้ประเทศไว้ภายใน Forum นี้ได้เลย แต่ละกระทู้จะถูกแยกจากกัน โดยใส่รหัสประเทศในชื่อ เช่น **[ZRF] สถานการณ์ซาเรเฟีย** หรือใช้ /rpforum bind ภายในกระทู้นั้น`);
  }

  if (sub === "remove") {
    if (!isAdmin) return say("เฉพาะผู้ดูแลระบบสามารถยกเลิก Forum สถานการณ์โลกได้");
    await q("delete from world_forums where guild_id=?", [guildId]);
    await refresh();
    return say("ยกเลิกการตั้งค่า Forum สถานการณ์โลกแล้ว (ข้อมูลการผูกกระทู้รายประเทศยังเก็บไว้ หากตั้ง Forum เดิมกลับมาใช้ใหม่)");
  }

  if (sub === "bind" || sub === "unbind") {
    const thread = interaction.channel;
    if (!thread?.isThread?.() || !thread.parentId || worldForumId(guildId) !== String(thread.parentId)) return say("ใช้คำสั่งนี้ภายในกระทู้ย่อยของ Forum สถานการณ์โลกที่ตั้งค่าไว้เท่านั้น");
    if (sub === "unbind") {
      const existing = (await q(`select t.code,c.owner_id from country_forum_threads t
        left join currencies c on upper(c.code)=upper(t.code) and coalesce(c.kind,'rp')='rp'
        where t.guild_id=? and t.thread_id=?`, [guildId, String(thread.id)]))[0];
      if (!existing) return say("กระทู้นี้ยังไม่มีการผูกประเทศด้วยตนเอง");
      if (!isAdmin && String(existing.owner_id || "") !== String(interaction.user.id)) return say("ยกเลิกการผูกได้เฉพาะเจ้าของประเทศนั้นหรือผู้ดูแลระบบ");
      await q("delete from country_forum_threads where guild_id=? and thread_id=?", [guildId, String(thread.id)]);
      await refresh();
      return say(`ยกเลิกการผูกประเทศของกระทู้ **${thread.name}** แล้ว ระบบจะลองจำแนกจากรหัสประเทศในชื่อกระทู้แทน`);
    }
    const code = codeValue(interaction.options.getString("code"));
    const currency = (await q("select code,country,name,owner_id from currencies where upper(code)=? and coalesce(kind,'rp')='rp'", [code]))[0];
    if (!currency) return say(`ไม่พบสกุลเงินประเทศ ${code}`);
    if (!isAdmin && String(currency.owner_id || "") !== String(interaction.user.id)) return say("ผูกกระทู้ได้เฉพาะเจ้าของประเทศนั้นหรือผู้ดูแลระบบ");
    await q(`insert into country_forum_threads (guild_id,thread_id,code,created_by,created_at,updated_at)
      values (?,?,?,?,datetime('now'),datetime('now'))
      on conflict(guild_id,thread_id) do update set code=excluded.code,created_by=excluded.created_by,updated_at=datetime('now')`,
      [guildId, String(thread.id), code, interaction.user.id]);
    await refresh();
    return say(`ผูกกระทู้ **${thread.name}** กับ **${currency.country || currency.name || code} (${code})** แล้ว ข้อความในกระทู้นี้จะถูกระบุเป็นข้อมูลของประเทศนี้โดยเฉพาะ`);
  }

  return say("ไม่รู้จักคำสั่งย่อยของ /rpforum");
}

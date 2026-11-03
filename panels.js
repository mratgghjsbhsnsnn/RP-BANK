// Interactive RP-BANK channel panels. Slash commands remain available for compatibility.
import {
  SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle,
  ModalBuilder, TextInputBuilder, TextInputStyle, ChannelType, PermissionFlagsBits, MessageFlags, StringSelectMenuBuilder
} from "discord.js";
import { ctx, q, ADMIN, COL, foot } from "./lib.js";

const eph = { flags: MessageFlags.Ephemeral };
const staffScopes = [{ name: "ทุกประเภท", value: "all" }, { name: "Ticket ช่วยเหลือ", value: "support" }, { name: "ข้อเสนอแนะ", value: "feedback" }];
const serviceRoutes = [
  { name: "ศูนย์ช่วยเหลือ / Ticket", value: "support" },
  { name: "ข้อเสนอแนะ / Feedback", value: "feedback" }
];
const clean = (v, n = 1500) => String(v || "").replace(/@everyone|@here/g, "(mention ปิดไว้)").replace(/<@&?\d+>/g, "").trim().slice(0, n);
const serviceTitle = route => route === "support" ? "ศูนย์ช่วยเหลือ RP-BANK" : "ศูนย์ข้อเสนอแนะ RP-BANK";
const serviceDescription = route => route === "support"
  ? "กดปุ่มด้านล่างเพื่อเปิด Ticket ระบบจะสร้างช่องแชทส่วนตัวให้เฉพาะคุณและเจ้าหน้าที่ ระบุหัวข้อและรายละเอียดเพื่อให้ตรวจสอบได้เร็วขึ้น ผู้ใช้คนอื่นมองไม่เห็นช่องนี้"
  : "กดปุ่มด้านล่างเพื่อส่งข้อเสนอแนะ ระบบจะบันทึกเรื่องและสร้างช่องแชทส่วนตัวสำหรับติดตามหรือพูดคุยเพิ่มเติมกับเจ้าหน้าที่";
const serviceButton = route => new ActionRowBuilder().addComponents(
  new ButtonBuilder().setCustomId(`rpbank:service:open:${route}`).setLabel(route === "support" ? "เปิด Ticket" : "ส่งข้อเสนอแนะ")
    .setStyle(route === "support" ? ButtonStyle.Primary : ButtonStyle.Success).setEmoji(route === "support" ? "🎫" : "💬")
);
const panelEmbed = (title, description, color = COL.blue) => new EmbedBuilder().setColor(color).setTitle(title)
  .setDescription(description).setFooter(foot()).setTimestamp();

export const commands = [
  new SlashCommandBuilder().setName("market-panel").setDescription("ติดตั้งแผงตรวจสอบค่าเงินแบบกดปุ่ม (ผู้ดูแลระบบ)")
    .setDefaultMemberPermissions(ADMIN)
    .addSubcommand(s => s.setName("setup").setDescription("ติดตั้งหรืออัปเดตแผงตรวจสอบค่าเงิน")
      .addChannelOption(o => o.setName("channel").setDescription("ช่องที่จะติดตั้ง (ไม่ระบุ = ช่องอัตราแลกเปลี่ยนที่ผูกไว้)").addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)))
    .addSubcommand(s => s.setName("remove").setDescription("นำแผงตรวจสอบค่าเงินออกจากช่อง")),
  new SlashCommandBuilder().setName("service-panel").setDescription("ติดตั้งแผงเปิด Ticket และส่งข้อเสนอแนะ (ผู้ดูแลระบบ)")
    .setDefaultMemberPermissions(ADMIN)
    .addSubcommand(s => s.setName("setup").setDescription("ติดตั้งหรืออัปเดตแผงบริการ")
      .addStringOption(o => o.setName("type").setDescription("ประเภทแผงบริการ").setRequired(true).addChoices(...serviceRoutes))
      .addChannelOption(o => o.setName("channel").setDescription("ช่องที่จะติดตั้ง (ไม่ระบุ = ช่องบริการที่ผูกไว้)").addChannelTypes(ChannelType.GuildText)))
    .addSubcommand(s => s.setName("remove").setDescription("นำแผงบริการออก")
      .addStringOption(o => o.setName("type").setDescription("ประเภทแผงบริการ").setRequired(true).addChoices(...serviceRoutes)))
    .addSubcommand(s => s.setName("staff-add").setDescription("ตั้งยศเจ้าหน้าที่ที่จะเห็นและถูกแท็กในช่อง Ticket ใหม่")
      .addRoleOption(o => o.setName("role").setDescription("ยศเจ้าหน้าที่/แอดมิน").setRequired(true))
      .addStringOption(o => o.setName("type").setDescription("ใช้กับประเภทใด (ไม่ระบุ = ทุกประเภท)").addChoices(...staffScopes)))
    .addSubcommand(s => s.setName("staff-remove").setDescription("ถอนยศเจ้าหน้าที่ออกจากการแท็ก Ticket")
      .addRoleOption(o => o.setName("role").setDescription("ยศที่จะถอน").setRequired(true))
      .addStringOption(o => o.setName("type").setDescription("ถอนจากประเภทใด (ไม่ระบุ = ทุกประเภท)").addChoices(...staffScopes)))
    .addSubcommand(s => s.setName("staff-list").setDescription("ดูยศเจ้าหน้าที่ที่ตั้งไว้สำหรับ Ticket"))
].map(c => c.setDMPermission(false));

async function getRouteChannel(guildId, route, selected) {
  if (selected) {
    if (selected.guildId !== guildId) return null;
    await q(`insert into guild_channel_routes (guild_id,route_key,channel_id,updated_by,updated_at)
      values (?,?,?,'panel',datetime('now')) on conflict(guild_id,route_key) do update set channel_id=excluded.channel_id,updated_by='panel',updated_at=datetime('now')`,
      [guildId, route, selected.id]);
    return selected;
  }
  const [r] = await q("select channel_id from guild_channel_routes where guild_id=? and route_key=?", [guildId, route]);
  if (!r?.channel_id) return null;
  const ch = await ctx.bot?.channels?.fetch(r.channel_id).catch(() => null);
  return ch?.guildId === guildId && ch?.isTextBased?.() ? ch : null;
}

async function savePanelMessage(channel, oldMessageId, payload) {
  if (oldMessageId) {
    const old = await channel.messages.fetch(oldMessageId).catch(() => null);
    if (old?.author?.id === ctx.bot?.user?.id) return old.edit(payload);
  }
  return channel.send(payload);
}

function missingPermissions(channel, required) {
  const permissions = channel.permissionsFor?.(channel.guild?.members?.me);
  return required.filter(flag => !permissions?.has(flag));
}

export async function handle(i, say) {
  if (i.commandName !== "market-panel" && i.commandName !== "service-panel") return false;
  if (!i.memberPermissions?.has(ADMIN)) return say("คำสั่งนี้สงวนสิทธิ์สำหรับผู้ดูแลระบบเท่านั้น");
  const sub = i.options.getSubcommand();
  if (i.commandName === "market-panel") {
    if (sub === "remove") {
      const [old] = await q("select channel_id,panel_message_id,result_message_id from guild_market_panels where guild_id=?", [i.guildId]);
      if (!old) return say("ยังไม่มีแผงตรวจสอบค่าเงินใน Server นี้");
      const ch = await ctx.bot.channels.fetch(old.channel_id).catch(() => null);
      if (ch && old.panel_message_id) {
        const msg = await ch.messages.fetch(old.panel_message_id).catch(() => null);
        if (msg?.author?.id === ctx.bot.user.id) await msg.delete().catch(() => {});
      }
      if (ch && old.result_message_id) {
        const result = await ch.messages.fetch(old.result_message_id).catch(() => null);
        if (result?.author?.id === ctx.bot.user.id) await result.delete().catch(() => {});
      }
      await q("delete from guild_market_panels where guild_id=?", [i.guildId]);
      return say("นำแผงตรวจสอบค่าเงินออกแล้ว (ข้อมูลอัตราและประวัติไม่ได้ถูกลบ)");
    }
    const selected = i.options.getChannel("channel");
    const ch = await getRouteChannel(i.guildId, "rates", selected);
    if (!ch) return say("ไม่พบช่องอัตราแลกเปลี่ยน กรุณาระบุ channel หรือผูกช่องด้วย /channels set ก่อน");
    const missing = missingPermissions(ch, [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks, PermissionFlagsBits.ReadMessageHistory]);
    if (missing.length) return say("บอทยังขาดสิทธิ์ในช่องนี้: View Channel, Send Messages, Embed Links หรือ Read Message History กรุณาปรับ Permission แล้วติดตั้งแผงอีกครั้ง");
    const [old] = await q("select channel_id,panel_message_id,result_message_id from guild_market_panels where guild_id=?", [i.guildId]);
    if (old?.channel_id && old.channel_id !== ch.id) {
      const oldCh = await ctx.bot.channels.fetch(old.channel_id).catch(() => null);
      const oldMsg = await oldCh?.messages?.fetch(old.panel_message_id).catch(() => null);
      if (oldMsg?.author?.id === ctx.bot.user.id) await oldMsg.delete().catch(() => {});
      const oldResult = await oldCh?.messages?.fetch(old.result_message_id).catch(() => null);
      if (oldResult?.author?.id === ctx.bot.user.id) await oldResult.delete().catch(() => {});
    }
    const msg = await savePanelMessage(ch, old?.channel_id === ch.id ? old.panel_message_id : null, {
      embeds: [panelEmbed("ศูนย์ตรวจสอบอัตราแลกเปลี่ยน", "กดปุ่มด้านล่างแล้วเลือกสกุลเงินจากรายการ ไม่ต้องพิมพ์รหัสเอง ระบบจะเผยแพร่รายงานล่าสุดในช่องนี้ และแทนที่รายงานที่บอทส่งจากแผงนี้ก่อนหน้า")],
      components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId("rpbank:fx:open")
        .setLabel("ตรวจสอบค่าเงิน").setStyle(ButtonStyle.Primary).setEmoji("📊"))],
      allowedMentions: { parse: [] }
    });
    await q(`insert into guild_market_panels (guild_id,channel_id,panel_message_id,result_message_id,updated_by,updated_at)
      values (?,?,?,?,?,datetime('now')) on conflict(guild_id) do update set channel_id=excluded.channel_id,panel_message_id=excluded.panel_message_id,result_message_id=excluded.result_message_id,updated_by=excluded.updated_by,updated_at=datetime('now')`,
      [i.guildId, ch.id, msg.id, old?.channel_id === ch.id ? old.result_message_id || null : null, i.user.id]);
    return say(`ติดตั้งแผงตรวจสอบค่าเงินแล้วที่ <#${ch.id}> · สมาชิกกดปุ่มได้โดยไม่ต้องใช้ Slash Command`);
  }

  if (sub.startsWith("staff-")) return handleStaff(i, sub, say);
  const route = i.options.getString("type");
  if (sub === "remove") {
    const [old] = await q("select channel_id,panel_message_id from guild_service_panels where guild_id=? and route_key=?", [i.guildId, route]);
    if (!old) return say("ยังไม่มีแผงบริการประเภทนี้ใน Server");
    const ch = await ctx.bot.channels.fetch(old.channel_id).catch(() => null);
    const msg = await ch?.messages?.fetch(old.panel_message_id).catch(() => null);
    if (msg?.author?.id === ctx.bot.user.id) await msg.delete().catch(() => {});
    await q("delete from guild_service_panels where guild_id=? and route_key=?", [i.guildId, route]);
    return say(`นำแผง ${route === "support" ? "Ticket" : "ข้อเสนอแนะ"} ออกแล้ว`);
  }

  const selected = i.options.getChannel("channel");
  const ch = await getRouteChannel(i.guildId, route, selected);
  if (!ch || ch.type !== ChannelType.GuildText) {
    return say("ช่องบริการต้องเป็น Text Channel ปกติ และต้องผูกช่องใน /channels set หรือระบุ channel");
  }
  const missing = missingPermissions(ch, [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks,
    PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.ManageChannels]);
  if (missing.length) return say("บอทยังขาดสิทธิ์สำหรับสร้างช่อง Ticket ส่วนตัว กรุณาเปิด View Channel, Send Messages, Embed Links, Read Message History และ Manage Channels (ระดับเซิร์ฟเวอร์หรือหมวดหมู่ของช่องนี้) แล้วติดตั้งแผงอีกครั้ง");
  const [old] = await q("select channel_id,panel_message_id from guild_service_panels where guild_id=? and route_key=?", [i.guildId, route]);
  if (old?.channel_id && old.channel_id !== ch.id && old.panel_message_id) {
    const oldCh = await ctx.bot.channels.fetch(old.channel_id).catch(() => null);
    const oldMsg = await oldCh?.messages?.fetch(old.panel_message_id).catch(() => null);
    if (oldMsg?.author?.id === ctx.bot.user.id) await oldMsg.delete().catch(() => {});
  }
  const msg = await savePanelMessage(ch, old?.channel_id === ch.id ? old.panel_message_id : null, {
    embeds: [panelEmbed(serviceTitle(route), serviceDescription(route), route === "support" ? COL.gold : COL.blue)],
    components: [serviceButton(route)], allowedMentions: { parse: [] }
  });
  await q(`insert into guild_service_panels (guild_id,route_key,channel_id,panel_message_id,updated_by,updated_at)
    values (?,?,?,?,?,datetime('now')) on conflict(guild_id,route_key) do update set channel_id=excluded.channel_id,panel_message_id=excluded.panel_message_id,updated_by=excluded.updated_by,updated_at=datetime('now')`,
    [i.guildId, route, ch.id, msg.id, i.user.id]);
  const staff = await staffRoleIds(i.guildId, route);
  return say(`ติดตั้งแผง ${route === "support" ? "เปิด Ticket" : "ส่งข้อเสนอแนะ"} แล้วที่ <#${ch.id}>\n${staff.length ? `ยศเจ้าหน้าที่ที่จะถูกแท็ก: ${staff.map(id => `<@&${id}>`).join(" ")}` : "ยังไม่ได้ตั้งยศเจ้าหน้าที่ ใช้ `/service-panel staff-add` เพื่อให้ยศนั้นเห็นและถูกแท็กในช่อง Ticket ใหม่"}`);
}

// ---------- ยศเจ้าหน้าที่ของ Ticket ----------
export async function staffRoleIds(guildId, route) {
  const rows = await q("select role_id from guild_ticket_staff where guild_id=? and route_key in ('all',?)", [guildId, route]);
  return [...new Set(rows.map(r => r.role_id))];
}
async function handleStaff(i, sub, say) {
  if (sub === "staff-list") {
    const rows = await q("select route_key,role_id from guild_ticket_staff where guild_id=? order by route_key", [i.guildId]);
    const name = { all: "ทุกประเภท", support: "Ticket ช่วยเหลือ", feedback: "ข้อเสนอแนะ" };
    return say(rows.length ? `ยศเจ้าหน้าที่ที่ตั้งไว้:\n${rows.map(r => `${name[r.route_key] || r.route_key}: <@&${r.role_id}>`).join("\n")}` : "ยังไม่ได้ตั้งยศเจ้าหน้าที่ ใช้ `/service-panel staff-add` เพื่อเพิ่ม");
  }
  const role = i.options.getRole("role"), scope = i.options.getString("type") || "all";
  if (!role || role.id === i.guildId) return say("ไม่สามารถใช้ @everyone เป็นยศเจ้าหน้าที่ได้");
  if (sub === "staff-add") {
    await q("insert or ignore into guild_ticket_staff (guild_id,route_key,role_id) values (?,?,?)", [i.guildId, scope, role.id]);
    return say(`เพิ่ม <@&${role.id}> เป็นยศเจ้าหน้าที่ Ticket (${staffScopes.find(x => x.value === scope)?.name}) แล้ว · ช่อง Ticket ใหม่จะแท็กและเปิดให้ยศนี้เห็น`);
  }
  await q("delete from guild_ticket_staff where guild_id=? and role_id=? and (?='all' or route_key=?)", [i.guildId, role.id, scope, scope]);
  return say(`ถอน <@&${role.id}> ออกจากยศเจ้าหน้าที่ Ticket แล้ว`);
}

function inputModal(id, title, subjectLabel, detailsLabel, detailsPlaceholder, detailsMax = 1500) {
  return new ModalBuilder().setCustomId(id).setTitle(title)
    .addComponents(
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("subject").setLabel(subjectLabel)
        .setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(100)),
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("details").setLabel(detailsLabel)
        .setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(detailsMax).setPlaceholder(detailsPlaceholder))
    );
}

const slug = (text, n = 40) => clean(text, n).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, n);
const ticketPrefix = route => route === "support" ? "ticket" : "feedback";
const ticketType = route => route === "support" ? "Ticket" : "ข้อเสนอแนะ";

// สร้างช่องแชทส่วนตัวจริง (ไม่ใช่เธรด): ซ่อนจาก @everyone เห็นเฉพาะผู้เปิด เจ้าหน้าที่ตามยศที่ตั้งไว้ และบอท
// เลขช่องเก็บไว้ในคอลัมน์ thread_id เดิมของตาราง จึงไม่ต้องแก้โครงสร้างฐานข้อมูล
export async function openTicketChannel({ guild, route, id, userId, subject, body, parent }) {
  const type = ticketType(route), P = PermissionFlagsBits;
  const staff = (await staffRoleIds(guild.id, route)).filter(roleId => guild.roles.cache.has(roleId));
  const me = guild.members.me || await guild.members.fetchMe();
  const memberPerms = [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.AttachFiles, P.EmbedLinks];
  let channel = null;
  try {
    const tail = slug(subject);
    channel = await guild.channels.create({
      name: `${ticketPrefix(route)}-${id}${tail ? `-${tail}` : ""}`.slice(0, 100),
      type: ChannelType.GuildText,
      parent: parent?.parentId || null,
      topic: `${type} #${id} · ผู้เปิดเรื่อง ${userId}`,
      permissionOverwrites: [
        { id: guild.roles.everyone.id, deny: [P.ViewChannel] },
        { id: me.id, allow: [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.EmbedLinks, P.ManageChannels, P.ManageMessages] },
        { id: userId, allow: memberPerms },
        ...staff.map(roleId => ({ id: roleId, allow: [...memberPerms, P.ManageMessages] })),
      ],
      reason: `RP-BANK ${type} #${id}`,
    });
    if (route === "support") await q("update support_tickets set thread_id=? where id=? and guild_id=?", [channel.id, id, guild.id]);
    else await q("update feedback_entries set thread_id=? where id=? and guild_id=?", [channel.id, id, guild.id]);
    const closeId = `rpbank:ticket:close:${route}:${id}`;
    await channel.send({
      content: [staff.map(roleId => `<@&${roleId}>`).join(" "), `<@${userId}>`].filter(Boolean).join(" "),
      embeds: [panelEmbed(`${type} #${id} · ${clean(subject, 100)}`,
        `ผู้เปิดเรื่อง: <@${userId}>\nสถานะ: เปิดอยู่\n\n${clean(body, 3500)}\n\nช่องนี้เป็นช่องส่วนตัว เห็นเฉพาะผู้เปิดเรื่องและเจ้าหน้าที่ ${staff.length ? "ระบบได้แท็กเจ้าหน้าที่แล้ว กรุณารอการตอบกลับ" : "(ยังไม่ได้ตั้งยศเจ้าหน้าที่ ผู้ดูแลสามารถตั้งด้วย /service-panel staff-add)"}`, route === "support" ? COL.gold : COL.blue)],
      components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(closeId)
        .setLabel(`ปิด ${type}`).setStyle(ButtonStyle.Secondary).setEmoji("🔒"))],
      allowedMentions: { users: [userId], roles: staff },
    });
    return channel;
  } catch (error) {
    if (channel) await channel.delete("Ticket setup failed; removed automatically").catch(() => {});
    throw error;
  }
}

async function ticketParent(guildId, route) {
  const [panel] = await q("select channel_id from guild_service_panels where guild_id=? and route_key=?", [guildId, route]);
  const [routed] = panel ? [] : await q("select channel_id from guild_channel_routes where guild_id=? and route_key=?", [guildId, route]);
  const id = panel?.channel_id || routed?.channel_id;
  return id ? await ctx.bot?.channels?.fetch(id).catch(() => null) : null;
}

// ใช้โดยคำสั่ง /support open: เปิดช่องส่วนตัวถ้าบอทมีสิทธิ์ ไม่เช่นนั้นคืน null ให้ผู้เรียกใช้วิธีเดิม
export async function openTicketFromCommand({ guildId, route, id, userId, subject, body }) {
  try {
    const guild = await ctx.bot?.guilds?.fetch(guildId);
    const parent = await ticketParent(guildId, route);
    if (!guild || !parent || parent.guildId !== guildId) return null;
    return await openTicketChannel({ guild, route, id, userId, subject, body, parent });
  } catch (error) { console.error("[RP-BANK ticket] command ticket channel:", error?.message || error); return null; }
}

// ปิดช่อง Ticket: ผู้เปิดเรื่องมองไม่เห็นอีก ช่องถูกเปลี่ยนชื่อเป็น closed เจ้าหน้าที่ลบช่องได้ด้วยปุ่ม (รองรับเธรดของ Ticket รุ่นเก่า)
export async function closeTicketChannel(channelId, { reason = "Ticket closed", ownerId = null, route = "support", id = "" } = {}) {
  const ch = channelId ? await ctx.bot?.channels?.fetch(channelId).catch(() => null) : null;
  if (!ch) return false;
  if (ch.isThread?.()) { await ch.setArchived(true, reason).catch(() => {}); return true; }
  if (ch.type !== ChannelType.GuildText) return false;
  if (ownerId) await ch.permissionOverwrites.delete(ownerId, reason).catch(() => {});
  await ch.setName(`closed-${ticketPrefix(route)}-${id}`.slice(0, 100), reason).catch(() => {});
  await ch.send({
    embeds: [panelEmbed(`${ticketType(route)} #${id} ปิดแล้ว`, "ผู้เปิดเรื่องไม่เห็นช่องนี้แล้ว เจ้าหน้าที่ยังดูประวัติได้ กดปุ่มด้านล่างเพื่อลบช่องเมื่อไม่ต้องใช้อีก", COL.gray)],
    components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`rpbank:ticket:delete:${route}:${id}`).setLabel("ลบช่อง").setStyle(ButtonStyle.Danger).setEmoji("🗑️"))],
    allowedMentions: { parse: [] },
  }).catch(() => {});
  return true;
}

async function isTicketStaff(i, route) {
  if (i.memberPermissions?.has(PermissionFlagsBits.Administrator) || i.memberPermissions?.has(PermissionFlagsBits.ManageChannels) || i.memberPermissions?.has(PermissionFlagsBits.ManageThreads)) return true;
  const staff = await staffRoleIds(i.guildId, route);
  return staff.some(roleId => i.member?.roles?.cache?.has?.(roleId));
}

async function closeTicket(i, route, id) {
  const table = route === "support" ? "support_tickets" : "feedback_entries";
  const rows = await q(`select user_id,status,thread_id from ${table} where id=? and guild_id=?`, [id, i.guildId]);
  const record = rows[0];
  if (!record || record.status === "closed") return i.reply({ content: "ไม่พบ Ticket ที่เปิดอยู่ หรือ Ticket นี้ถูกปิดไปแล้ว", ...eph });
  if (record.user_id !== i.user.id && !(await isTicketStaff(i, route))) return i.reply({ content: "เฉพาะผู้เปิด Ticket หรือเจ้าหน้าที่เท่านั้นที่ปิดเรื่องนี้ได้", ...eph });
  if (route === "support") {
    await q("update support_tickets set status='closed',closed_by=?,updated_at=datetime('now') where id=? and guild_id=? and status='open'", [i.user.id, id, i.guildId]);
  } else {
    await q("update feedback_entries set status='closed',closed_by=? where id=? and guild_id=? and status<>'closed'", [i.user.id, id, i.guildId]);
  }
  await i.reply({ content: `ปิด ${ticketType(route)} #${id} เรียบร้อยแล้ว`, ...eph });
  await closeTicketChannel(record.thread_id, { reason: `Closed by ${i.user.id}`, ownerId: record.user_id, route, id });
}

async function deleteTicketChannel(i, route, id) {
  const table = route === "support" ? "support_tickets" : "feedback_entries";
  const [record] = await q(`select status,thread_id from ${table} where id=? and guild_id=?`, [id, i.guildId]);
  if (!record || record.thread_id !== i.channelId || record.status !== "closed") return i.reply({ content: "ลบได้เฉพาะช่อง Ticket ที่ปิดแล้วของเรื่องนี้", ...eph });
  if (!(await isTicketStaff(i, route))) return i.reply({ content: "เฉพาะเจ้าหน้าที่เท่านั้นที่ลบช่อง Ticket ได้", ...eph });
  await i.reply({ content: "กำลังลบช่องนี้ใน 5 วินาที", ...eph });
  setTimeout(() => { i.channel?.delete(`Ticket #${id} deleted by ${i.user.id}`).catch(() => {}); }, 5000).unref?.();
}

// ---------- แผงตรวจสอบค่าเงิน: เลือกจากรายการ ไม่ต้องพิมพ์รหัสเอง ----------
const FX_PAGE = 25;
async function fxPicker(page) {
  const rows = await q("select code,name,country from currencies order by code limit 1000");
  if (!rows.length) return { content: "ยังไม่มีสกุลเงินในทะเบียน", components: [] };
  const pages = Math.max(1, Math.ceil(rows.length / FX_PAGE)), at = Math.min(Math.max(0, page), pages - 1);
  const options = rows.slice(at * FX_PAGE, at * FX_PAGE + FX_PAGE).map(x => ({
    label: `${x.code} · ${clean(x.name || x.country || "", 80)}`.slice(0, 100), value: x.code,
    ...(x.country ? { description: clean(x.country, 100) } : {}),
  }));
  const nav = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`rpbank:fx:page:${at - 1}`).setLabel("ก่อนหน้า").setStyle(ButtonStyle.Secondary).setDisabled(at === 0),
    new ButtonBuilder().setCustomId("rpbank:fx:noop").setLabel(`หน้า ${at + 1}/${pages}`).setStyle(ButtonStyle.Secondary).setDisabled(true),
    new ButtonBuilder().setCustomId(`rpbank:fx:page:${at + 1}`).setLabel("ถัดไป").setStyle(ButtonStyle.Secondary).setDisabled(at >= pages - 1),
  );
  return {
    content: `เลือกสกุลเงินที่ต้องการตรวจสอบ (${rows.length} สกุล · หน้า ${at + 1}/${pages})`,
    components: [new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId("rpbank:fx:pick").setPlaceholder("เลือกสกุลเงิน").addOptions(options)), nav],
  };
}

const marketPublishing = new Set();
async function publishRateReport(i, code, deps, respond) {
  const [panel] = await q("select channel_id,result_message_id from guild_market_panels where guild_id=?", [i.guildId]);
  if (!panel || (i.channelId && i.channelId !== panel.channel_id)) return respond("แผงตรวจสอบค่าเงินนี้ไม่ได้อยู่ในช่องที่เปิดรายการ");
  const [currency] = await q("select * from currencies where upper(code)=?", [String(code).toUpperCase()]);
  if (!currency) return respond(`ไม่พบสกุลเงินรหัส **${clean(code, 8)}** ในทะเบียน`);
  if (marketPublishing.has(i.guildId)) return respond("มีผู้กำลังเผยแพร่รายงานค่าเงินอยู่ กรุณากดตรวจสอบอีกครั้งในอีกสักครู่");
  marketPublishing.add(i.guildId);
  try {
    const channel = await ctx.bot.channels.fetch(panel.channel_id).catch(() => null);
    if (!channel?.isTextBased?.() || channel.guildId !== i.guildId) return respond("ไม่พบช่องรายงานค่าเงิน หรือบอทไม่มีสิทธิ์ส่งข้อความ");
    const embed = await deps.rateEmbed(currency);
    const message = await channel.send({ embeds: [embed], allowedMentions: { parse: [] } });
    if (panel.result_message_id) {
      const previous = await channel.messages.fetch(panel.result_message_id).catch(() => null);
      if (previous?.author?.id === ctx.bot.user.id && previous.id !== message.id) await previous.delete().catch(() => {});
    }
    await q("update guild_market_panels set result_message_id=?,updated_at=datetime('now') where guild_id=?", [message.id, i.guildId]);
    return respond(`เผยแพร่รายงาน **${currency.code}** ในช่อง <#${channel.id}> แล้ว · [เปิดรายงาน](${message.url})`);
  } finally { marketPublishing.delete(i.guildId); }
}

export async function handleComponent(i, deps = {}) {
  if (i.isStringSelectMenu?.()) {
    if (i.customId !== "rpbank:fx:pick") return false;
    await i.deferUpdate();
    return publishRateReport(i, i.values?.[0] || "", deps, text => i.editReply({ content: text, components: [] }));
  }
  if (i.isButton?.()) {
    if (i.customId === "rpbank:fx:open") {
      const [panel] = await q("select channel_id from guild_market_panels where guild_id=?", [i.guildId]);
      if (!panel || (i.channelId && i.channelId !== panel.channel_id)) return i.reply({ content: "แผงตรวจสอบค่าเงินนี้ไม่ได้อยู่ในช่องนี้ กรุณาใช้ปุ่มจากข้อความแผงล่าสุด", ...eph });
      return i.reply({ ...(await fxPicker(0)), ...eph });
    }
    if (i.customId.startsWith("rpbank:fx:page:")) {
      const page = Number(i.customId.split(":").at(-1));
      return i.update(await fxPicker(Number.isInteger(page) ? page : 0));
    }
    if (i.customId === "rpbank:fx:noop") return i.deferUpdate();
    if (i.customId.startsWith("rpbank:service:open:")) {
      const route = i.customId.split(":").at(-1);
      if (!['support', 'feedback'].includes(route)) return false;
      return i.showModal(inputModal(`rpbank:service:submit:${route}`,
        route === "support" ? "เปิด Ticket ใหม่" : "ส่งข้อเสนอแนะ",
        "หัวข้อ", "รายละเอียด", route === "support" ? "อธิบายปัญหาและขั้นตอนที่พบ" : "ข้อเสนอแนะหรือสิ่งที่ต้องการให้ปรับปรุง", route === "support" ? 1500 : 1200));
    }
    if (i.customId.startsWith("rpbank:ticket:close:") || i.customId.startsWith("rpbank:ticket:delete:")) {
      const [, , action, route, idText] = i.customId.split(":");
      if (!['support', 'feedback'].includes(route) || !/^\d+$/.test(idText || "")) return false;
      return action === "delete" ? deleteTicketChannel(i, route, Number(idText)) : closeTicket(i, route, Number(idText));
    }
    return false;
  }

  if (!i.isModalSubmit?.()) return false;
  if (i.customId === "rpbank:fx:submit") {   // แบบฟอร์มรุ่นเก่า (แผงที่ติดตั้งก่อน v3.2) ยังใช้งานได้
    await i.deferReply(eph);
    return publishRateReport(i, clean(i.fields.getTextInputValue("code"), 8), deps, text => i.editReply(text));
  }

  if (i.customId.startsWith("rpbank:service:submit:")) {
    await i.deferReply(eph);
    const route = i.customId.split(":").at(-1);
    if (!['support', 'feedback'].includes(route)) return i.editReply("ไม่รู้จักประเภท Ticket นี้");
    const [panel] = await q("select channel_id from guild_service_panels where guild_id=? and route_key=?", [i.guildId, route]);
    if (!panel || (i.channelId && i.channelId !== panel.channel_id)) return i.editReply("ไม่พบแผงบริการในช่องนี้ กรุณาเปิดจากข้อความแผงบริการล่าสุด");
    const subject = clean(i.fields.getTextInputValue("subject"), 100);
    const body = clean(i.fields.getTextInputValue("details"), route === "support" ? 1500 : 1200);
    const channel = await ctx.bot.channels.fetch(panel.channel_id).catch(() => null);
    if (!channel || channel.type !== ChannelType.GuildText) return i.editReply("ช่องบริการไม่พร้อมใช้งาน กรุณาแจ้งผู้ดูแลระบบ");
    const activeRows = route === "support"
      ? await q("select count(*) as n from support_tickets where user_id=? and guild_id=? and status='open'", [i.user.id, i.guildId])
      : await q("select count(*) as n from feedback_entries where user_id=? and guild_id=? and status<>'closed'", [i.user.id, i.guildId]);
    const activeCount = Number(activeRows[0]?.n || 0);
    const limit = route === "support" ? 3 : 5;
    if (activeCount >= limit) return i.editReply(route === "support"
      ? "ท่านมี Ticket ที่ยังเปิดอยู่ครบ 3 เรื่องแล้ว กรุณาปิดเรื่องเดิมก่อนเปิดใหม่"
      : "ท่านมีข้อเสนอแนะที่กำลังติดตามอยู่ครบ 5 เรื่องแล้ว กรุณารอการดำเนินการก่อนส่งเพิ่ม");
    let id;
    if (route === "support") {
      const [record] = await q("insert into support_tickets (user_id,subject,body,guild_id,channel_id) values (?,?,?,?,?) returning id",
        [i.user.id, subject, body, i.guildId, channel.id]);
      id = record?.id;
    } else {
      const [record] = await q("insert into feedback_entries (user_id,body,guild_id,channel_id) values (?,?,?,?) returning id",
        [i.user.id, `${subject}\n\n${body}`, i.guildId, channel.id]);
      id = record?.id;
    }
    if (!id) return i.editReply("บันทึกข้อมูลไม่สำเร็จ กรุณาลองใหม่");
    try {
      const guild = i.guild || await ctx.bot.guilds.fetch(i.guildId);
      const ticket = await openTicketChannel({ guild, route, id, userId: i.user.id, subject, body, parent: channel });
      return i.editReply(`เปิด ${ticketType(route)} **#${id}** สำเร็จแล้ว · [เข้าสู่ช่องส่วนตัว](https://discord.com/channels/${i.guildId}/${ticket.id})`);
    } catch (error) {
      console.error("[RP-BANK ticket] private channel creation:", error?.message || error);
      if (route === "support") await q("delete from support_tickets where id=? and guild_id=?", [id, i.guildId]).catch(() => {});
      else await q("delete from feedback_entries where id=? and guild_id=?", [id, i.guildId]).catch(() => {});
      return i.editReply("เปิด Ticket ไม่สำเร็จ ระบบยกเลิกคำขอที่บันทึกค้างไว้แล้ว กรุณาให้ผู้ดูแลตรวจสิทธิ์ Manage Channels (และ View Channel / Send Messages ในหมวดหมู่ของช่องบริการ) ก่อนลองใหม่");
    }
  }
  return false;
}

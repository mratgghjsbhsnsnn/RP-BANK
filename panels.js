// Interactive RP-BANK channel panels. Slash commands remain available for compatibility.
import {
  SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle,
  ModalBuilder, TextInputBuilder, TextInputStyle, ChannelType, PermissionFlagsBits, MessageFlags
} from "discord.js";
import { ctx, q, ADMIN, COL, foot } from "./lib.js";

const eph = { flags: MessageFlags.Ephemeral };
const serviceRoutes = [
  { name: "ศูนย์ช่วยเหลือ / Ticket", value: "support" },
  { name: "ข้อเสนอแนะ / Feedback", value: "feedback" }
];
const clean = (v, n = 1500) => String(v || "").replace(/@everyone|@here/g, "(mention ปิดไว้)").replace(/<@&?\d+>/g, "").trim().slice(0, n);
const serviceTitle = route => route === "support" ? "ศูนย์ช่วยเหลือ RP-BANK" : "ศูนย์ข้อเสนอแนะ RP-BANK";
const serviceDescription = route => route === "support"
  ? "กดปุ่มด้านล่างเพื่อเปิด Ticket ส่วนตัว ระบุหัวข้อและรายละเอียดให้เจ้าหน้าที่ตรวจสอบ การสนทนาจะอยู่ในห้อง Ticket ที่ผู้ใช้ทั่วไปมองไม่เห็น"
  : "กดปุ่มด้านล่างเพื่อส่งข้อเสนอแนะ ระบบจะบันทึกเรื่องและเปิด Ticket ส่วนตัวสำหรับติดตามหรือพูดคุยเพิ่มเติม";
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
      embeds: [panelEmbed("ศูนย์ตรวจสอบอัตราแลกเปลี่ยน", "กดปุ่มด้านล่างเพื่อเปิดแบบฟอร์มและระบุรหัสสกุลเงิน ระบบจะเผยแพร่รายงานล่าสุดในช่องนี้ และแทนที่รายงานที่บอทส่งจากแผงนี้ก่อนหน้า")],
      components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId("rpbank:fx:open")
        .setLabel("ตรวจสอบค่าเงิน").setStyle(ButtonStyle.Primary).setEmoji("📊"))],
      allowedMentions: { parse: [] }
    });
    await q(`insert into guild_market_panels (guild_id,channel_id,panel_message_id,result_message_id,updated_by,updated_at)
      values (?,?,?,?,?,datetime('now')) on conflict(guild_id) do update set channel_id=excluded.channel_id,panel_message_id=excluded.panel_message_id,result_message_id=excluded.result_message_id,updated_by=excluded.updated_by,updated_at=datetime('now')`,
      [i.guildId, ch.id, msg.id, old?.channel_id === ch.id ? old.result_message_id || null : null, i.user.id]);
    return say(`ติดตั้งแผงตรวจสอบค่าเงินแล้วที่ <#${ch.id}> · สมาชิกกดปุ่มได้โดยไม่ต้องใช้ Slash Command`);
  }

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
  if (!ch || ch.type !== ChannelType.GuildText || !ch.threads?.create) {
    return say("ช่องบริการต้องเป็น Text Channel ปกติ และต้องผูกช่องใน /channels set หรือระบุ channel");
  }
  const missing = missingPermissions(ch, [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks,
    PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.CreatePrivateThreads, PermissionFlagsBits.SendMessagesInThreads, PermissionFlagsBits.ManageThreads]);
  if (missing.length) return say("บอทยังขาดสิทธิ์สำหรับ Ticket ส่วนตัว กรุณาเปิด View Channel, Send Messages, Embed Links, Read Message History, Create Private Threads, Send Messages in Threads และ Manage Threads แล้วติดตั้งแผงอีกครั้ง");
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
  return say(`ติดตั้งแผง ${route === "support" ? "เปิด Ticket" : "ส่งข้อเสนอแนะ"} แล้วที่ <#${ch.id}>`);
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

async function openTicketThread({ guildId, route, id, userId, subject, body, channel }) {
  const type = route === "support" ? "Ticket" : "ข้อเสนอแนะ";
  let thread = null;
  try {
    thread = await channel.threads.create({
      name: `${route === "support" ? "ticket" : "feedback"}-${id}-${clean(subject, 55).replace(/[^\p{L}\p{N}-]+/gu, "-").slice(0, 55)}`.slice(0, 100),
      autoArchiveDuration: 10080,
      type: ChannelType.PrivateThread,
      invitable: false,
      reason: `RP-BANK ${type} #${id}`
    });
    if (route === "support") await q("update support_tickets set thread_id=? where id=? and guild_id=?", [thread.id, id, guildId]);
    else await q("update feedback_entries set thread_id=? where id=? and guild_id=?", [thread.id, id, guildId]);
    await thread.members.add(userId);
    const closeId = `rpbank:ticket:close:${route}:${id}`;
    await thread.send({
      embeds: [panelEmbed(`${type} #${id} · ${clean(subject, 100)}`,
        `ผู้เปิดเรื่อง: <@${userId}>\nสถานะ: เปิดอยู่\n\n${clean(body, 3500)}\n\nการสนทนานี้เป็นส่วนตัว ผู้ดูแลที่มีสิทธิ์จัดการ Thread สามารถเข้ามาตอบได้`, route === "support" ? COL.gold : COL.blue)],
      components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(closeId)
        .setLabel("ปิด Ticket").setStyle(ButtonStyle.Secondary).setEmoji("🔒"))],
      allowedMentions: { users: [userId], parse: [] }
    });
    return thread;
  } catch (error) {
    if (thread?.isThread?.()) await thread.setArchived(true, "Ticket setup failed; closed automatically").catch(() => {});
    throw error;
  }
}

async function closeTicket(i, route, id) {
  const table = route === "support" ? "support_tickets" : "feedback_entries";
  const rows = await q(`select user_id,status,thread_id from ${table} where id=? and guild_id=?`, [id, i.guildId]);
  const record = rows[0];
  if (!record || record.status === "closed") return i.reply({ content: "ไม่พบ Ticket ที่เปิดอยู่ หรือ Ticket นี้ถูกปิดไปแล้ว", ...eph });
  const isAdmin = Boolean(i.memberPermissions?.has(PermissionFlagsBits.ManageThreads) || i.memberPermissions?.has(PermissionFlagsBits.Administrator));
  if (record.user_id !== i.user.id && !isAdmin) return i.reply({ content: "เฉพาะผู้เปิด Ticket หรือเจ้าหน้าที่ที่มีสิทธิ์จัดการ Thread เท่านั้นที่ปิดเรื่องนี้ได้", ...eph });
  if (route === "support") {
    await q("update support_tickets set status='closed',closed_by=?,updated_at=datetime('now') where id=? and guild_id=? and status='open'", [i.user.id, id, i.guildId]);
  } else {
    await q("update feedback_entries set status='closed',closed_by=? where id=? and guild_id=? and status<>'closed'", [i.user.id, id, i.guildId]);
  }
  const thread = record.thread_id ? await ctx.bot.channels.fetch(record.thread_id).catch(() => null) : null;
  if (thread?.isThread?.()) await thread.setArchived(true, `Closed by ${i.user.id}`).catch(() => {});
  return i.reply({ content: `ปิด ${route === "support" ? "Ticket" : "ข้อเสนอแนะ"} #${id} เรียบร้อยแล้ว`, ...eph });
}

const marketPublishing = new Set();
export async function handleComponent(i, deps = {}) {
  if (i.isButton?.()) {
    if (i.customId === "rpbank:fx:open") {
      return i.showModal(new ModalBuilder().setCustomId("rpbank:fx:submit").setTitle("ตรวจสอบอัตราแลกเปลี่ยน")
        .addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("code").setLabel("รหัสสกุลเงิน เช่น ZAR").setStyle(TextInputStyle.Short).setRequired(true).setMinLength(2).setMaxLength(8))));
    }
    if (i.customId.startsWith("rpbank:service:open:")) {
      const route = i.customId.split(":").at(-1);
      if (!['support', 'feedback'].includes(route)) return false;
      return i.showModal(inputModal(`rpbank:service:submit:${route}`,
        route === "support" ? "เปิด Ticket ใหม่" : "ส่งข้อเสนอแนะ",
        "หัวข้อ", "รายละเอียด", route === "support" ? "อธิบายปัญหาและขั้นตอนที่พบ" : "ข้อเสนอแนะหรือสิ่งที่ต้องการให้ปรับปรุง", route === "support" ? 1500 : 1200));
    }
    if (i.customId.startsWith("rpbank:ticket:close:")) {
      const [, , , route, idText] = i.customId.split(":");
      if (!['support', 'feedback'].includes(route) || !/^\d+$/.test(idText || "")) return false;
      return closeTicket(i, route, Number(idText));
    }
    return false;
  }

  if (!i.isModalSubmit?.()) return false;
  if (i.customId === "rpbank:fx:submit") {
    await i.deferReply(eph);
    const code = clean(i.fields.getTextInputValue("code"), 8).toUpperCase();
    const [panel] = await q("select channel_id,result_message_id from guild_market_panels where guild_id=?", [i.guildId]);
    if (!panel || (i.channelId && i.channelId !== panel.channel_id)) return i.editReply("แผงตรวจสอบค่าเงินนี้ไม่ได้อยู่ในช่องที่เปิดแบบฟอร์ม");
    const [currency] = await q("select * from currencies where upper(code)=?", [code]);
    if (!currency) return i.editReply(`ไม่พบสกุลเงินรหัส **${code}** ในทะเบียน กรุณาตรวจสอบรหัสแล้วลองอีกครั้ง`);
    if (marketPublishing.has(i.guildId)) return i.editReply("มีผู้กำลังเผยแพร่รายงานค่าเงินอยู่ กรุณากดตรวจสอบอีกครั้งในอีกสักครู่");
    marketPublishing.add(i.guildId);
    try {
      const channel = await ctx.bot.channels.fetch(panel.channel_id).catch(() => null);
      if (!channel?.isTextBased?.() || channel.guildId !== i.guildId) return i.editReply("ไม่พบช่องรายงานค่าเงิน หรือบอทไม่มีสิทธิ์ส่งข้อความ");
      const embed = await deps.rateEmbed(currency);
      const message = await channel.send({ embeds: [embed], allowedMentions: { parse: [] } });
      if (panel.result_message_id) {
        const previous = await channel.messages.fetch(panel.result_message_id).catch(() => null);
        if (previous?.author?.id === ctx.bot.user.id && previous.id !== message.id) await previous.delete().catch(() => {});
      }
      await q("update guild_market_panels set result_message_id=?,updated_at=datetime('now') where guild_id=?", [message.id, i.guildId]);
      return i.editReply(`เผยแพร่รายงาน **${currency.code}** ในช่อง <#${channel.id}> แล้ว · [เปิดรายงาน](${message.url})`);
    } finally { marketPublishing.delete(i.guildId); }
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
      const thread = await openTicketThread({ guildId: i.guildId, route, id, userId: i.user.id, subject, body, channel });
      return i.editReply(`เปิด ${route === "support" ? "Ticket" : "เรื่องข้อเสนอแนะ"} **#${id}** สำเร็จแล้ว · [เข้าสู่ห้องส่วนตัว](https://discord.com/channels/${i.guildId}/${thread.id})`);
    } catch (error) {
      console.error("[RP-BANK ticket] private thread creation:", error?.message || error);
      if (route === "support") await q("delete from support_tickets where id=? and guild_id=?", [id, i.guildId]).catch(() => {});
      else await q("delete from feedback_entries where id=? and guild_id=?", [id, i.guildId]).catch(() => {});
      return i.editReply("เปิด Ticket ไม่สำเร็จ ระบบยกเลิกคำขอที่บันทึกค้างไว้แล้ว กรุณาให้ผู้ดูแลตรวจสิทธิ์ Create Private Threads, Manage Threads และ Send Messages in Threads ก่อนลองใหม่");
    }
  }
  return false;
}

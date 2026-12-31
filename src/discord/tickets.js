// ระบบ Ticket ของ AWB: สอบถาม/แจ้งปัญหา และข้อเสนอแนะ
// ตั้งค่าผ่าน /autochannel set topic:tickets และ topic:ticket_category
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  PermissionFlagsBits,
} from "discord.js";
import { ctx, E, q, getMeta, setMeta, COL, foot, eph, hasAdmin } from "../core/lib.js";

const TICKET_COOLDOWN_SECONDS = Math.max(15, Number(E.TICKET_COOLDOWN_SECONDS) || 60);
const ACCESS_ALLOW = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.AttachFiles, PermissionFlagsBits.EmbedLinks]
  .reduce((a, b) => a | b, 0n).toString();

const TYPES = {
  help: {
    label: "สอบถามและแจ้งปัญหา",
    channelPrefix: "help",
    color: COL.blue,
    detail: "ใช้สำหรับสอบถามการใช้งาน แจ้งปัญหา หรือรายงานข้อผิดพลาดของระบบ AWB",
  },
  suggestion: {
    label: "ข้อเสนอแนะ",
    channelPrefix: "suggestion",
    color: 0x2e8b57,
    detail: "ใช้สำหรับเสนอแนวคิด การปรับปรุง หรือฟีเจอร์ใหม่ให้ระบบ AWB",
  },
};

const ticketPanelPayload = () => ({
  embeds: [new EmbedBuilder()
    .setColor(COL.blue)
    .setTitle("ศูนย์บริการสมาชิก · AWB")
    .setDescription("เลือกประเภทเรื่องที่ต้องการติดต่อ ทีมงานจะเข้ามาตอบกลับภายในห้องส่วนตัวของท่าน\n\n**สอบถามและแจ้งปัญหา**\nสอบถามการใช้งาน แจ้งปัญหา หรือรายงานข้อผิดพลาด\n\n**ข้อเสนอแนะ**\nเสนอแนวคิดหรือแนวทางปรับปรุงระบบ")
    .addFields({ name: "โปรดทราบ", value: "ห้อง Ticket จะมองเห็นได้เฉพาะผู้เปิดเรื่องและทีมงานที่ได้รับสิทธิ์ในหมวดหมู่ Ticket เท่านั้น" })
    .setFooter(foot())],
  components: [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId("tk:open:help").setLabel("สอบถามและแจ้งปัญหา").setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId("tk:open:suggestion").setLabel("ข้อเสนอแนะ").setStyle(ButtonStyle.Success),
  )],
  allowedMentions: { parse: [] },
});

export async function publishPanel(channel) {
  const ch = typeof channel === "string" ? await ctx.bot.channels.fetch(channel) : channel;
  if (!ch || ![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(ch.type)) {
    throw new Error("ช่อง Ticket ต้องเป็น Text Channel หรือ Announcement Channel");
  }
  const previousRaw = await getMeta("tickets:panel_message").catch(() => null);
  let previous = null;
  try { previous = previousRaw ? JSON.parse(previousRaw) : null; } catch { previous = null; }
  const payload = ticketPanelPayload();
  let message = null;
  if (previous?.channelId === ch.id && previous?.messageId) {
    try { message = await (await ch.messages.fetch(previous.messageId)).edit(payload); } catch { message = null; }
  } else if (previous?.channelId && previous?.messageId) {
    try { await (await ctx.bot.channels.fetch(previous.channelId)).messages.delete(previous.messageId); } catch { /* ช่องหรือข้อความเก่าอาจถูกลบ */ }
  }
  if (!message) message = await ch.send(payload);
  await setMeta("tickets:panel_message", JSON.stringify({ channelId: ch.id, messageId: message.id }));
  return message;
}

export async function removePanel() {
  const raw = await getMeta("tickets:panel_message").catch(() => null);
  try {
    const old = raw ? JSON.parse(raw) : null;
    if (old?.channelId && old?.messageId) {
      const ch = await ctx.bot.channels.fetch(old.channelId);
      const message = await ch.messages.fetch(old.messageId).catch(() => null);
      await message?.delete().catch(() => {});
    }
  } catch { /* ข้อความเดิมอาจถูกลบหรือบอทไม่มีสิทธิ์ */ }
  await q("delete from meta where k='tickets:panel_message'");
}

function overwritesFor(category, guild, openerId, extraRoleId = null, extraUserId = null) {
  const map = new Map();
  const put = (id, type, allow, deny) => map.set(`${type}:${id}`, { id, type, allow, deny });

  // คัดลอกสิทธิ์ของ Role จากหมวดหมู่ที่ตั้งไว้ เพื่อให้ทีมงานที่มีสิทธิ์ในหมวดหมู่เข้าถึง Ticket ได้
  for (const ow of category.permissionOverwrites.cache.values()) {
    if (ow.type !== 0 || ow.id === guild.roles.everyone.id) continue;
    put(ow.id, ow.type, ow.allow.bitfield.toString(), ow.deny.bitfield.toString());
  }

  put(guild.roles.everyone.id, 0, "0", PermissionFlagsBits.ViewChannel.toString());
  put(openerId, 1, ACCESS_ALLOW, "0");
  if (extraRoleId && guild.roles.cache.has(extraRoleId)) put(extraRoleId, 0, ACCESS_ALLOW, "0");
  if (extraUserId && guild.members.cache.has(extraUserId)) put(extraUserId, 1, ACCESS_ALLOW, "0");

  if (ctx.bot.user?.id) {
    put(ctx.bot.user.id, 1, [
      PermissionFlagsBits.ViewChannel,
      PermissionFlagsBits.SendMessages,
      PermissionFlagsBits.ReadMessageHistory,
      PermissionFlagsBits.ManageChannels,
      PermissionFlagsBits.EmbedLinks,
    ].reduce((a, b) => a | b, 0n).toString(), "0");
  }
  return [...map.values()];
}

const safeName = value => String(value || "member").toLowerCase().replace(/[^a-z0-9-]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "").slice(0, 22) || "member";

async function activeTicket(guildId, userId, type) {
  const rows = await q("select id,channel_id,status from ticket_rooms where guild_id=? and user_id=? and ticket_type=? and status in ('creating','open') order by created_at desc limit 1", [guildId, userId, type]);
  return rows[0] || null;
}

async function openTicket(i, type) {
  const kind = TYPES[type];
  if (!kind) return i.editReply({ content: "ไม่รู้จักประเภท Ticket นี้" });
  const categoryId = await getMeta("ch:ticket_category");
  if (!categoryId) return i.editReply({ content: "ผู้ดูแลระบบยังไม่ได้ตั้งหมวดหมู่ Ticket กรุณาแจ้งผู้ดูแลให้ใช้ `/autochannel set` หัวข้อ `ticket_category` ก่อน" });

  const category = await i.guild.channels.fetch(categoryId).catch(() => null);
  if (!category || category.type !== ChannelType.GuildCategory) {
    return i.editReply({ content: "หมวดหมู่ Ticket ที่ตั้งค่าไว้ถูกลบหรือไม่ถูกต้อง กรุณาให้ผู้ดูแลตั้งค่า `/autochannel set` หัวข้อ `ticket_category` ใหม่" });
  }
  const me = await i.guild.members.fetchMe();
  if (!me.permissions.has(PermissionFlagsBits.ManageChannels)) {
    return i.editReply({ content: "บอทยังไม่มีสิทธิ์ Manage Channels จึงสร้างห้อง Ticket ไม่ได้ กรุณาให้ผู้ดูแลเพิ่มสิทธิ์นี้แก่บอท" });
  }

  // คูลดาวน์เป็นรายบุคคลเท่านั้น ไม่ใช่คูลดาวน์ทั้งเซิร์ฟเวอร์: ผู้ใช้คนอื่นเปิดพร้อมกันได้ตามปกติ
  const [recent] = await q(`select created_at, cast(strftime('%s','now') - strftime('%s',created_at) as integer) as elapsed
    from ticket_rooms where guild_id=? and user_id=? and status in ('creating','open','closed')
    order by created_at desc limit 1`, [i.guildId, i.user.id]);
  if (recent && Number(recent.elapsed) < TICKET_COOLDOWN_SECONDS) {
    const wait = Math.max(1, TICKET_COOLDOWN_SECONDS - Number(recent.elapsed));
    return i.editReply({ content: `กรุณารออีก ${wait} วินาทีก่อนเปิด Ticket ใหม่ (คูลดาวน์เฉพาะบัญชีของท่าน)` });
  }

  // ปลดล็อกแถวที่ค้างจากการหยุดทำงานระหว่างสร้างห้อง
  await q("update ticket_rooms set status='failed' where status='creating' and created_at < datetime('now','-10 minutes')");
  const old = await activeTicket(i.guildId, i.user.id, type);
  if (old?.status === "open" && old.channel_id) {
    const oldChannel = await i.guild.channels.fetch(old.channel_id).catch(() => null);
    if (oldChannel) return i.editReply({ content: `ท่านมี Ticket ประเภทนี้ที่เปิดอยู่แล้ว: <#${oldChannel.id}>` });
    await q("update ticket_rooms set status='failed' where id=?", [old.id]);
  } else if (old?.status === "creating") {
    return i.editReply({ content: "ระบบกำลังสร้าง Ticket ของท่านอยู่ กรุณารอสักครู่แล้วตรวจสอบอีกครั้ง" });
  }

  const id = i.id;
  try {
    await q("insert into ticket_rooms (id,guild_id,user_id,ticket_type,status) values (?,?,?,?,'creating')", [id, i.guildId, i.user.id, type]);
  } catch (e) {
    console.error("ticket.insert:", e?.stack || e);
    const current = await activeTicket(i.guildId, i.user.id, type).catch(() => null);
    if (current?.channel_id) return i.editReply({ content: `ท่านมี Ticket ประเภทนี้อยู่แล้ว: <#${current.channel_id}>` });
    if (current?.status === "creating") return i.editReply({ content: "ระบบกำลังเปิด Ticket ของท่านอยู่ กรุณารอสักครู่แล้วตรวจสอบอีกครั้ง" });
    return i.editReply({ content: "เปิด Ticket ไม่สำเร็จ: บันทึกข้อมูลลงฐานข้อมูลไม่ได้ กรุณาแจ้งผู้ดูแลระบบ" });
  }

  let channel = null;
  try {
    const extraRoleId = await getMeta("ch:ticket_access_role");
    const extraUserId = await getMeta("ch:ticket_access_user");
    const pingRoleId = await getMeta("ch:ticket_ping_role");
    const pingUserId = await getMeta("ch:ticket_ping_user");
    if (extraRoleId) await i.guild.roles.fetch(extraRoleId).catch(() => null);
    if (extraUserId) await i.guild.members.fetch(extraUserId).catch(() => null);
    const perms = overwritesFor(category, i.guild, i.user.id, extraRoleId, extraUserId);
    channel = await i.guild.channels.create({
      name: `ticket-${kind.channelPrefix}-${safeName(i.user.username)}`.slice(0, 90),
      type: ChannelType.GuildText,
      parent: category.id,
      topic: `AWB-TICKET:${id} | ${kind.label} | ผู้เปิด ${i.user.id}`.slice(0, 1024),
      permissionOverwrites: perms,
      reason: `เปิด Ticket ประเภท ${kind.label} โดย ${i.user.tag}`,
    });

    const intro = new EmbedBuilder().setColor(kind.color).setTitle(`${kind.label} · Ticket`).setDescription(kind.detail)
      .addFields(
        { name: "ผู้เปิดเรื่อง", value: `<@${i.user.id}>`, inline: true },
        { name: "หมายเลข Ticket", value: `#${id.slice(-6)}`, inline: true },
        { name: "วิธีใช้งาน", value: "พิมพ์รายละเอียดหรือแนบภาพประกอบไว้ในห้องนี้ ทีมงานจะเข้ามาตอบกลับ เมื่อดำเนินการเรียบร้อยแล้วให้กดปุ่มปิด Ticket" },
      ).setFooter(foot()).setTimestamp();
    const closeRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`tk:close:${id}`).setLabel("ปิด Ticket").setStyle(ButtonStyle.Secondary),
    );
    const pingRole = pingRoleId && i.guild.roles.cache.has(pingRoleId) ? pingRoleId : null;
    const pingUser = pingUserId && i.guild.members.cache.has(pingUserId) ? pingUserId : null;
    const mentions = [pingRole ? `<@&${pingRole}>` : "", pingUser ? `<@${pingUser}>` : ""].filter(Boolean).join(" ");
    await channel.send({ content: mentions || undefined, embeds: [intro], components: [closeRow],
      allowedMentions: { parse: [], users: [i.user.id, ...(pingUser ? [pingUser] : [])], roles: pingRole ? [pingRole] : [] } });
    await q("update ticket_rooms set channel_id=?,status='open' where id=?", [channel.id, id]);
    return i.editReply({ content: `สร้าง Ticket เรียบร้อยแล้ว: <#${channel.id}>` });
  } catch (e) {
    if (channel) await channel.delete("ยกเลิกการสร้าง Ticket เนื่องจากขั้นตอนเริ่มต้นไม่สำเร็จ").catch(() => {});
    await q("update ticket_rooms set status='failed' where id=?", [id]).catch(() => {});
    console.error("ticket.open:", e?.stack || e);
    return i.editReply({ content: `ไม่สามารถสร้าง Ticket ได้: ${String(e?.message || "เกิดข้อผิดพลาด").slice(0, 250)}\nตรวจสอบสิทธิ์บอทในหมวดหมู่ Ticket (View Channel, Send Messages, Read Message History, Manage Channels) แล้วลองใหม่` });
  }
}

async function closeTicket(i, id) {
  const [ticket] = await q("select * from ticket_rooms where id=? and guild_id=?", [id, i.guildId]);
  if (!ticket || ticket.status !== "open") return i.editReply({ content: "Ticket นี้ถูกปิดไปแล้วหรือไม่พบข้อมูล" });
  if (ticket.channel_id !== i.channelId) return i.editReply({ content: "ปุ่มนี้ไม่ใช่ของห้อง Ticket ปัจจุบัน" });

  const canManage = i.memberPermissions?.has(PermissionFlagsBits.ManageChannels)
    || i.memberPermissions?.has(PermissionFlagsBits.ManageMessages)
    || hasAdmin(i);
  if (ticket.user_id !== i.user.id && !canManage) {
    return i.editReply({ content: "เฉพาะผู้เปิด Ticket หรือผู้ดูแลที่มีสิทธิ์จัดการช่องเท่านั้นที่ปิด Ticket นี้ได้" });
  }

  const channel = i.channel;
  try {
    await channel.permissionOverwrites.edit(ticket.user_id, {
      SendMessages: false,
      AddReactions: false,
      AttachFiles: false,
    });
    if (!channel.name.startsWith("closed-")) await channel.setName(`closed-${channel.name}`.slice(0, 100));
    await q("update ticket_rooms set status='closed',closed_at=datetime('now'),closed_by=? where id=?", [i.user.id, id]);
    const disabled = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`tk:close:${id}`).setLabel("ปิด Ticket แล้ว").setStyle(ButtonStyle.Secondary).setDisabled(true),
    );
    await i.message.edit({ components: [disabled] }).catch(() => {});
    await channel.send({ embeds: [new EmbedBuilder().setColor(COL.gray).setTitle("ปิด Ticket แล้ว")
      .setDescription(`ปิดโดย <@${i.user.id}> · ผู้เปิดยังสามารถอ่านประวัติการสนทนาได้`)
      .setFooter(foot()).setTimestamp()], allowedMentions: { users: [i.user.id] } });
    return i.editReply({ content: "ปิด Ticket เรียบร้อยแล้ว ห้องนี้จะยังเก็บประวัติไว้และไม่สามารถส่งข้อความในฐานะผู้เปิดได้" });
  } catch (e) {
    console.error("ticket.close:", e?.stack || e);
    return i.editReply({ content: `ปิด Ticket ไม่สำเร็จ: ${String(e?.message || "เกิดข้อผิดพลาด").slice(0, 220)}` });
  }
}

export async function onButton(i, action, arg) {
  if (!i.inGuild?.() || i.guildId !== E.GUILD_ID) return;
  await i.deferReply(eph);
  if (action === "open") return openTicket(i, arg);
  if (action === "close") return closeTicket(i, arg);
  return i.editReply({ content: "ไม่รู้จักการดำเนินการของ Ticket" });
}

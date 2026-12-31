// ระบบทะเบียน ช่องทาง Discord คำร้อง ศูนย์ช่วยเหลือ และข้อเสนอแนะของ AWB
import { SlashCommandBuilder, EmbedBuilder, ChannelType } from "discord.js";
import { ctx, q, sq, ADMIN, COL, foot, fmt, routeMessage, dm } from "../core/lib.js";
import { openTicketFromCommand, closeTicketChannel } from "../discord/panels.js";

export const ROUTES = [
  { key: "announcements", name: "ประกาศจากธนาคาร", aliases: ["ประกาศจากธนาคาร"] },
  { key: "manual", name: "คู่มือการใช้งาน", aliases: ["คู่มือการใช้งาน"] },
  { key: "rules", name: "กฎระเบียบ", aliases: ["กฎระเบียบ"] },
  { key: "rates", name: "อัตราแลกเปลี่ยน", aliases: ["อัตราแลกเปลี่ยน"] },
  { key: "market", name: "ภาพรวมตลาด", aliases: ["ภาพรวมตลาด"] },
  { key: "analysis", name: "บทวิเคราะห์ตลาด", aliases: ["บทวิเคราะห์ตลาด", "บทวิเคราะห์", "วิเคราะห์ตลาด"] },
  { key: "converter", name: "แปลงสกุลเงิน", aliases: ["แปลงสกุลเงิน"] },
  { key: "gold", name: "ราคาทองคำ", aliases: ["ราคาทองคำ"] },
  { key: "history", name: "ประวัติตลาด", aliases: ["ประวัติตลาด"] },
  { key: "economy_news", name: "ข่าวเศรษฐกิจ", aliases: ["ข่าวเศรษฐกิจ"] },
  { key: "world", name: "สถานการณ์โลก", aliases: ["สถานการณ์โลก"] },
  { key: "economic_events", name: "เหตุการณ์ทางเศรษฐกิจ", aliases: ["เหตุการณ์ทางเศรษฐกิจ"] },
  { key: "countries", name: "ทะเบียนประเทศ", aliases: ["ทะเบียนประเทศ"] },
  { key: "currencies", name: "ทะเบียนสกุลเงิน", aliases: ["ทะเบียนสกุลเงิน"] },
  { key: "unions", name: "สหภาพและสกุลเงินร่วม", aliases: ["สหภาพและสกุลเงินร่วม"] },
  { key: "applications", name: "ยื่นคำร้องและข้อเสนอ", aliases: ["ยื่นคำร้องและข้อเสนอ"] },
  { key: "community", name: "พูดคุยทั่วไป", aliases: ["พูดคุยทั่วไป"] },
  { key: "support", name: "สอบถามและแจ้งปัญหา", aliases: ["สอบถามและแจ้งปัญหา"] },
  { key: "feedback", name: "ข้อเสนอแนะ", aliases: ["ข้อเสนอแนะ"] },
  { key: "admin", name: "คำสั่งผู้ดูแล", aliases: ["คำสั่งผู้ดูแล"] },
  { key: "logs", name: "บันทึกระบบ", aliases: ["บันทึกระบบ"] },
  { key: "testing", name: "ทดสอบระบบ", aliases: ["ทดสอบระบบ"] },
];
const routeChoices = ROUTES.map(x => ({ name: x.name, value: x.key }));
const commandRoute = {
  rate: "rates", mycurrency: "rates", alert: "rates", market: "market", convert: "converter",
  gold: "gold", events: "economic_events", situation: "economic_events", world: "world",
  request: "applications", createcurrency: "applications", support: "support", feedback: "feedback",
  editcurrency: "currencies", transfer: "currencies", editlog: "history", audit: "history", union: "unions",
  help: "manual", rules: "rules", notify: "community", news: "economy_news", history: "history", broadcast: "admin",
  // คำสั่งบริหารทั้งหมดต้องอยู่ในศูนย์บริหาร ไม่ส่งผู้ดูแลไปใช้คำสั่งในช่องประชาชน
  "request-admin": "admin", "support-admin": "admin", "feedback-admin": "admin",
  "market-panel": "admin", "service-panel": "admin", auto: "admin", channels: "admin", reconcile: "admin", resetall: "admin", resetrate: "admin", setrate: "admin",
  delcurrency: "admin", addreal: "admin", analyze: "admin", watch: "admin", rep: "admin",
  reanalyze: "admin", "reanalyze-status": "admin", "reanalyze-impact": "admin",
  roles: "admin", goldadmin: "admin", announce: "admin", event: "admin", contract: "admin", test: "testing",
};
const normName = s => String(s || "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

export async function autoBindChannels(guild) {
  const all = await guild.channels.fetch();
  const textChannels = [...all.values()].filter(c => c && [ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(c.type));
  let bound = 0, watched = 0;
  const configured = new Map((await q("select route_key,channel_id,updated_by from guild_channel_routes where guild_id=?", [guild.id])).map(x => [x.route_key, x]));
  const availableIds = new Set(textChannels.map(c => c.id));
  for (const r of ROUTES) {
    const current = configured.get(r.key);
    if (current && availableIds.has(current.channel_id)) continue; // เคารพการกำหนดของผู้ดูแล
    if (current && current.updated_by !== "auto") continue; // ช่องที่ผู้ดูแลกำหนดเองหายไป: อย่าแทนที่โดยพลการ
    const aliases = r.aliases.map(normName);
    const ch = textChannels.find(c => aliases.some(a => normName(c.name) === a || normName(c.name).includes(a)));
    if (!ch) continue;
    await q("insert into guild_channel_routes (guild_id,route_key,channel_id,updated_by,updated_at) values (?,?,?,'auto',datetime('now')) on conflict(guild_id,route_key) do update set channel_id=excluded.channel_id,updated_by='auto',updated_at=datetime('now')", [guild.id, r.key, ch.id]);
    bound++;
  }
  // ห้องข่าว/สถานการณ์เป็นแหล่งข้อมูลสำหรับการวิเคราะห์โดยอัตโนมัติ
  for (const alias of ["ข่าวเศรษฐกิจ", "สถานการณ์โลก", "เหตุการณ์ทางเศรษฐกิจ"]) {
    const ch = textChannels.find(c => normName(c.name).includes(normName(alias)));
    if (!ch) continue;
    await q("insert or ignore into watch_channels (id,name,kind,mode,added_by,guild_id) values (?,?, 'channel','watch','auto',?)", [ch.id, ch.name, guild.id]);
    watched++;
  }
  return { bound, watched };
}

export async function requiredRoute(i) {
  if (i.commandName === "registry") {
    const s = i.options.getSubcommand(false);
    return s === "country" ? "countries" : s === "currency" ? "currencies" : s === "union" ? "unions" : null;
  }
  if (i.commandName === "audit") return i.options.getSubcommand(false) === "code" ? "history" : "admin";
  return commandRoute[i.commandName] || null;
}

export const commands = [
  new SlashCommandBuilder().setName("registry").setDescription("ค้นหาทะเบียนประเทศ สกุลเงิน และสหภาพ")
    .addSubcommand(s => s.setName("country").setDescription("ทะเบียนประเทศในระบบ").addStringOption(o => o.setName("search").setDescription("ค้นหาชื่อประเทศหรือรหัสสกุลเงิน").setMaxLength(60)))
    .addSubcommand(s => s.setName("currency").setDescription("ทะเบียนสกุลเงินทั้งหมด").addStringOption(o => o.setName("search").setDescription("ค้นหาชื่อหรือรหัสสกุลเงิน").setMaxLength(60)))
    .addSubcommand(s => s.setName("union").setDescription("ทะเบียนสหภาพและสกุลเงินร่วม").addStringOption(o => o.setName("search").setDescription("ค้นหาชื่อหรือรหัสสหภาพ").setMaxLength(60))),
  new SlashCommandBuilder().setName("world").setDescription("ดูสถานการณ์โลกและประเด็นที่ยังส่งผลต่อเนื่อง"),
  new SlashCommandBuilder().setName("request").setDescription("ยื่นคำร้องหรือข้อเสนอถึงธนาคาร")
    .addSubcommand(s => s.setName("submit").setDescription("ส่งคำร้องใหม่")
      .addStringOption(o => o.setName("type").setDescription("ประเภทคำร้อง").setRequired(true).addChoices(
        { name: "ขึ้นทะเบียนประเทศ", value: "country" }, { name: "ขึ้นทะเบียนสกุลเงิน", value: "currency" },
        { name: "เข้าร่วม/จัดตั้งสหภาพ", value: "union" }, { name: "ข้อเสนอเชิงนโยบาย", value: "policy" }, { name: "อื่น ๆ", value: "other" }))
      .addStringOption(o => o.setName("subject").setDescription("หัวข้อคำร้อง").setRequired(true).setMaxLength(100))
      .addStringOption(o => o.setName("details").setDescription("รายละเอียดและข้อมูลประกอบ").setRequired(true).setMaxLength(1500)))
    .addSubcommand(s => s.setName("mine").setDescription("ตรวจสอบสถานะคำร้องของตนเอง")),
  new SlashCommandBuilder().setName("request-admin").setDescription("จัดการคำร้องและข้อเสนอ (ผู้ดูแลระบบ)").setDefaultMemberPermissions(ADMIN)
    .addSubcommand(s => s.setName("list").setDescription("ดูคำร้องที่รอพิจารณา"))
    .addSubcommand(s => s.setName("decide").setDescription("อนุมัติหรือปฏิเสธคำร้อง")
      .addIntegerOption(o => o.setName("id").setDescription("เลขคำร้อง").setRequired(true).setMinValue(1))
      .addStringOption(o => o.setName("decision").setDescription("ผลการพิจารณา").setRequired(true).addChoices({ name: "อนุมัติ", value: "accepted" }, { name: "ปฏิเสธ", value: "rejected" }))
      .addStringOption(o => o.setName("note").setDescription("เหตุผลหรือคำชี้แจง").setMaxLength(500))),
  new SlashCommandBuilder().setName("support").setDescription("ศูนย์สอบถามและแจ้งปัญหา")
    .addSubcommand(s => s.setName("open").setDescription("เปิดเรื่องสอบถามหรือแจ้งปัญหา")
      .addStringOption(o => o.setName("subject").setDescription("หัวข้อปัญหา").setRequired(true).setMaxLength(100))
      .addStringOption(o => o.setName("details").setDescription("รายละเอียดและขั้นตอนที่พบ").setRequired(true).setMaxLength(1500)))
    .addSubcommand(s => s.setName("mine").setDescription("ดูรายการที่ตนเองแจ้งไว้"))
    .addSubcommand(s => s.setName("close").setDescription("ปิดเรื่องของตนเอง").addIntegerOption(o => o.setName("id").setDescription("เลขเรื่อง").setRequired(true).setMinValue(1))),
  new SlashCommandBuilder().setName("support-admin").setDescription("จัดการเรื่องแจ้งปัญหา (ผู้ดูแลระบบ)").setDefaultMemberPermissions(ADMIN)
    .addSubcommand(s => s.setName("list").setDescription("ดูเรื่องที่ยังเปิดอยู่"))
    .addSubcommand(s => s.setName("close").setDescription("ปิดเรื่องแจ้งปัญหา")
      .addIntegerOption(o => o.setName("id").setDescription("เลขเรื่อง").setRequired(true).setMinValue(1))
      .addStringOption(o => o.setName("note").setDescription("ผลการแก้ไข").setMaxLength(500))),
  new SlashCommandBuilder().setName("feedback").setDescription("ส่งข้อเสนอแนะถึงธนาคาร")
    .addSubcommand(s => s.setName("send").setDescription("ส่งข้อเสนอแนะ")
      .addStringOption(o => o.setName("text").setDescription("รายละเอียดข้อเสนอแนะ").setRequired(true).setMaxLength(1200))),
  new SlashCommandBuilder().setName("feedback-admin").setDescription("ตรวจสอบข้อเสนอแนะ (ผู้ดูแลระบบ)").setDefaultMemberPermissions(ADMIN)
    .addSubcommand(s => s.setName("list").setDescription("ดูข้อเสนอแนะล่าสุด")),
].map(c => c.setDMPermission(false));

const reqType = { country: "ขึ้นทะเบียนประเทศ", currency: "ขึ้นทะเบียนสกุลเงิน", union: "สหภาพ/สกุลเงินร่วม", policy: "ข้อเสนอเชิงนโยบาย", other: "อื่น ๆ" };
const reqStatus = { pending: "รอพิจารณา", accepted: "อนุมัติ", rejected: "ปฏิเสธ" };
const ticketStatus = { open: "เปิดอยู่", closed: "ปิดแล้ว" };
const clean = s => String(s || "").replace(/@everyone|@here/g, "(mention ปิดไว้)").slice(0, 1500);
const embedList = (title, lines, color = COL.blue) => new EmbedBuilder().setColor(color).setTitle(title).setDescription(lines.join("\n").slice(0, 3900) || "ไม่มีรายการ").setFooter(foot()).setTimestamp();

export async function handle(i, say) {
  const n = i.commandName, sub = i.options.getSubcommand(false), uid = i.user.id;
  if (n === "registry") {
    const search = (i.options.getString("search") || "").trim().toLowerCase();
    if (sub === "country") {
      const rs = await q("select country,group_concat(code, ', ') as codes,count(*) as n from currencies where coalesce(kind,'rp')='rp' and country is not null and country<>'' group by country order by country");
      const list = rs.filter(x => !search || `${x.country} ${x.codes}`.toLowerCase().includes(search)).slice(0, 30);
      return say({ embeds: [embedList("ทะเบียนประเทศในระบบ AWB", list.map(x => `**${x.country}** · ${x.codes} · ${x.n} สกุลเงิน`))] });
    }
    if (sub === "currency") {
      const rs = await q("select code,name,country,rate,coalesce(kind,'rp') as kind,locked from currencies where code<>'USD' and coalesce(kind,'rp') in ('rp','union') order by kind,code");
      const list = rs.filter(x => !search || `${x.code} ${x.name} ${x.country || ""}`.toLowerCase().includes(search)).slice(0, 35);
      return say({ embeds: [embedList("ทะเบียนสกุลเงิน", list.map(x => `**${x.code}** · ${x.name} · ${x.country || "-"}\n1 ${x.code} = ${fmt(x.rate)} USD · ${x.kind === "union" ? "สกุลเงินรวม" : "สกุลเงินประเทศ"}${x.locked ? " · ล็อกอัตรา" : ""}`))] });
    }
    if (sub === "union") {
      const rs = await q("select c.code,c.name,c.country,u.utype,u.description from currencies c join unions u on u.code=c.code order by c.code");
      const list = rs.filter(x => !search || `${x.code} ${x.name} ${x.country || ""} ${x.description || ""}`.toLowerCase().includes(search)).slice(0, 30);
      return say({ embeds: [embedList("ทะเบียนสหภาพและสกุลเงินร่วม", list.map(x => `**${x.code}** · ${x.name} · ${x.utype === "continent" ? "สหภาพระดับทวีป" : x.utype === "shared" ? "สกุลเงินใช้ร่วม" : "สหภาพ"}\n${x.description || "ไม่มีคำอธิบาย"}`))] });
    }
  }
  if (n === "world") {
    const [w] = await q("select v from meta where k='world'");
    const shocks = await q("select code,title,kind,carry_pct,intensity,rounds_left from economic_shocks where active=1 and rounds_left>0 order by abs(carry_pct*intensity) desc,id desc limit 15");
    const active = shocks.map(x => `**${x.code} · ${x.title}**\nสถานะ: ยังส่งผลต่อเนื่อง`);
    const e = new EmbedBuilder().setColor(COL.blue).setTitle("สถานการณ์โลกและเสถียรภาพทางเศรษฐกิจ")
      .setDescription(w?.v || "ยังไม่มีสรุปสถานการณ์โลก")
      .addFields({ name: `ประเด็นที่ยังส่งผลต่อเนื่อง (${shocks.length})`, value: active.join("\n\n").slice(0, 1000) || "ไม่มีประเด็นที่ยังส่งผลต่อเนื่อง" })
      .setFooter(foot()).setTimestamp();
    return say({ embeds: [e] });
  }
  if (n === "request") {
    if (sub === "submit") {
      const type = i.options.getString("type"), subject = clean(i.options.getString("subject")), body = clean(i.options.getString("details"));
      const [r] = await q("insert into bank_requests (user_id,request_type,subject,body) values (?,?,?,?) returning id", [uid, type, subject, body]);
      const id = r?.id;
      await routeMessage("applications", { embeds: [new EmbedBuilder().setColor(COL.blue).setTitle(`คำร้องใหม่ #${id}`)
        .setDescription(`ประเภท: ${reqType[type] || type}\nหัวข้อ: **${subject}**\nผู้ยื่น: <@${uid}>\n\n${body}`).setFooter(foot()).setTimestamp()] });
      await routeMessage("logs", { content: `บันทึกคำร้อง #${id} จากผู้ใช้ ${uid} (${type})` });
      return say(`รับคำร้อง #${id} แล้ว สถานะปัจจุบัน: รอพิจารณา สามารถตรวจสอบได้ด้วย /request mine`);
    }
    if (sub === "mine") {
      const rs = await q("select id,request_type,subject,status,created_at from bank_requests where user_id=? order by id desc limit 12", [uid]);
      return say({ embeds: [embedList("คำร้องของท่าน", rs.map(x => `**#${x.id} · ${reqStatus[x.status] || x.status}** · ${reqType[x.request_type] || x.request_type}\n${x.subject} · ${x.created_at}`))] });
    }
  }
  if (n === "request-admin") {
    if (sub === "list") {
      const rs = await q("select id,user_id,request_type,subject,created_at from bank_requests where status='pending' order by id limit 20");
      return say({ embeds: [embedList("คำร้องที่รอพิจารณา", rs.map(x => `**#${x.id}** · ${reqType[x.request_type] || x.request_type} · <@${x.user_id}>\n${x.subject} · ${x.created_at}`), COL.gold)] });
    }
    if (sub === "decide") {
      const id = i.options.getInteger("id"), decision = i.options.getString("decision"), note = clean(i.options.getString("note") || "");
      const [r] = await q("update bank_requests set status=?,staff_id=?,staff_note=?,updated_at=datetime('now') where id=? and status='pending' returning user_id,subject,request_type,body", [decision, uid, note, id]);
      if (!r) return say("ไม่พบคำร้องที่รอพิจารณาด้วยเลขดังกล่าว หรือคำร้องนี้ได้รับการดำเนินการแล้ว");
      // ข้อเสนอเชิงนโยบายที่ธนาคารอนุมัติเป็นข้อมูลทางการ: ส่งเข้าคิววิเคราะห์ (ผ่านตัวกรองแชท) เหมือนบันทึกสถานการณ์
      if (decision === "accepted" && r.request_type === "policy") {
        const author = (await ctx.bot?.users?.fetch(r.user_id).catch(() => null))?.username || String(r.user_id);
        await q("insert into events (channel,author,content,author_id) values ('บันทึกสถานการณ์',?,?,?)",
          [author, `[นโยบายที่ธนาคารอนุมัติ #${id}] ${r.subject}\n${r.body || ""}${note ? `\nหมายเหตุของธนาคาร: ${note}` : ""}`.slice(0, 3000), r.user_id]);
      }
      const msg = `คำร้อง #${id} (${r.subject}) ได้รับผลการพิจารณา: ${reqStatus[decision]}${note ? `\nคำชี้แจง: ${note}` : ""}`;
      await dm(r.user_id, { content: msg });
      await routeMessage("logs", { content: `ผู้ดูแล ${uid} เปลี่ยนสถานะคำร้อง #${id} เป็น ${decision}${note ? ` · ${note}` : ""}` });
      return say(msg);
    }
  }
  if (n === "support") {
    if (sub === "open") {
      const opened = await q("select id from support_tickets where user_id=? and status='open' and (guild_id=? or guild_id is null)", [uid, i.guildId]);
      if (opened.length >= 3) return say("ท่านมีเรื่องที่ยังเปิดอยู่ 3 เรื่องแล้ว กรุณารอผลหรือปิดเรื่องเดิมก่อนเปิดเรื่องใหม่");
      const subject = clean(i.options.getString("subject")), body = clean(i.options.getString("details"));
      const [r] = await q("insert into support_tickets (user_id,subject,body,guild_id,channel_id) values (?,?,?,?,?) returning id", [uid, subject, body, i.guildId, i.channelId]);
      // เปิดเป็นช่องส่วนตัวจริง (แท็กยศเจ้าหน้าที่ที่ตั้งไว้) ถ้าสร้างไม่ได้ใช้ข้อความในช่องศูนย์ช่วยเหลือแบบเดิม
      const privateChannel = r?.id ? await openTicketFromCommand({ guildId: i.guildId, route: "support", id: r.id, userId: uid, subject, body }) : null;
      if (privateChannel) {
        await routeMessage("logs", { content: `เปิดเรื่องแจ้งปัญหา #${r.id} โดย ${uid} · ช่อง ${privateChannel.id}` });
        return say(`เปิดเรื่องแจ้งปัญหา #${r.id} แล้ว · เข้าสู่ช่องส่วนตัว <#${privateChannel.id}>`);
      }
      await routeMessage("support", { embeds: [new EmbedBuilder().setColor(COL.gold).setTitle(`แจ้งปัญหา #${r?.id}`)
        .setDescription(`ผู้แจ้ง: <@${uid}>\nหัวข้อ: **${subject}**\n\n${body}\n\nเจ้าหน้าที่สามารถดูและปิดรายการด้วย /support-admin`).setFooter(foot()).setTimestamp()] });
      await routeMessage("logs", { content: `เปิดเรื่องแจ้งปัญหา #${r?.id} โดย ${uid}` });
      return say(`เปิดเรื่องแจ้งปัญหา #${r?.id} แล้ว เจ้าหน้าที่จะตรวจสอบผ่านศูนย์ช่วยเหลือ`);
    }
    if (sub === "mine") {
      const rs = await q("select id,subject,status,created_at,thread_id from support_tickets where user_id=? and (guild_id=? or guild_id is null) order by id desc limit 12", [uid, i.guildId]);
      return say({ embeds: [embedList("เรื่องแจ้งปัญหาของท่าน", rs.map(x => `**#${x.id} · ${ticketStatus[x.status] || x.status}**${x.thread_id ? ` · <#${x.thread_id}>` : ""}\n${x.subject} · ${x.created_at}`))] });
    }
    if (sub === "close") {
      const id = i.options.getInteger("id");
      const [r] = await q("update support_tickets set status='closed',closed_by=?,updated_at=datetime('now') where id=? and user_id=? and status='open' and (guild_id=? or guild_id is null) returning subject,thread_id", [uid, id, uid, i.guildId]);
      if (r?.thread_id) await closeTicketChannel(r.thread_id, { reason: `Closed by ${uid}`, ownerId: uid, route: "support", id });
      return say(r ? `ปิดเรื่อง #${id} (${r.subject}) เรียบร้อยแล้ว` : "ไม่พบเรื่องที่เปิดอยู่ของท่านตามเลขที่ระบุ");
    }
  }
  if (n === "support-admin") {
    if (sub === "list") {
      const rs = await q("select id,user_id,subject,created_at,thread_id from support_tickets where status='open' and (guild_id=? or guild_id is null) order by id limit 25", [i.guildId]);
      return say({ embeds: [embedList("เรื่องแจ้งปัญหาที่ยังเปิดอยู่", rs.map(x => `**#${x.id}** · <@${x.user_id}>${x.thread_id ? ` · <#${x.thread_id}>` : ""}\n${x.subject} · ${x.created_at}`), COL.gold)] });
    }
    if (sub === "close") {
      const id = i.options.getInteger("id"), note = clean(i.options.getString("note") || "");
      const [r] = await q("update support_tickets set status='closed',closed_by=?,updated_at=datetime('now') where id=? and status='open' and (guild_id=? or guild_id is null) returning user_id,subject,thread_id", [uid, id, i.guildId]);
      if (!r) return say("ไม่พบเรื่องที่ยังเปิดอยู่ตามเลขที่ระบุ");
      if (r.thread_id) await closeTicketChannel(r.thread_id, { reason: `Closed by ${uid}`, ownerId: r.user_id, route: "support", id });
      await dm(r.user_id, { content: `เรื่องแจ้งปัญหา #${id} (${r.subject}) ถูกปิดโดยเจ้าหน้าที่${note ? `\nผลการดำเนินการ: ${note}` : ""}` });
      await routeMessage("logs", { content: `ผู้ดูแล ${uid} ปิดเรื่องแจ้งปัญหา #${id}${note ? ` · ${note}` : ""}` });
      return say(`ปิดเรื่อง #${id} เรียบร้อยแล้ว`);
    }
  }
  if (n === "feedback") {
    if (sub === "send") {
      const body = clean(i.options.getString("text"));
      const [r] = await q("insert into feedback_entries (user_id,body,guild_id,channel_id) values (?,?,?,?) returning id", [uid, body, i.guildId, i.channelId]);
      await routeMessage("feedback", { embeds: [new EmbedBuilder().setColor(COL.blue).setTitle(`ข้อเสนอแนะ #${r?.id}`)
        .setDescription(`จาก <@${uid}>\n\n${body}`).setFooter(foot()).setTimestamp()] });
      return say(`รับข้อเสนอแนะ #${r?.id} แล้ว ขอบคุณที่ช่วยปรับปรุงระบบ`);
    }
  }
  if (n === "feedback-admin" && sub === "list") {
    const rs = await q("select id,user_id,body,created_at,thread_id,status from feedback_entries where guild_id=? or guild_id is null order by id desc limit 15", [i.guildId]);
    return say({ embeds: [embedList("ข้อเสนอแนะล่าสุด", rs.map(x => `**#${x.id}** · <@${x.user_id}> · ${x.created_at} · ${x.status}${x.thread_id ? ` · <#${x.thread_id}>` : ""}\n${x.body}`))] });
  }
  return false;
}

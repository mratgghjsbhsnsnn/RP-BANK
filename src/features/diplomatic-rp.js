// Lightweight diplomatic role-play publishing tools. These commands publish
// official-looking documents only; they do not directly modify rates, GDP,
// treasuries, treaties, or any other economic state.
import { SlashCommandBuilder, EmbedBuilder } from "discord.js";
import { q, COL } from "../core/lib.js";

const clean = (value, max = 1800) => String(value ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/gu, "").trim().slice(0, max);
const langOf = i => String(i.locale || "en-US").toLowerCase().startsWith("th") ? "th" : "en";

async function ownedIssuer(userId, code) {
  return (await q(`select code,name,country,coalesce(kind,'rp') as kind
    from currencies where code=? and owner_id=? and coalesce(kind,'rp') in ('rp','union')
      and locked=0 and rate>0 limit 1`, [String(code || "").trim().toUpperCase(), String(userId)]))[0] || null;
}

async function publish(i, say, type) {
  if (!i.guildId || !i.channel?.send) return say(langOf(i) === "th"
    ? "คำสั่งนี้ต้องใช้ในช่องข้อความของเซิร์ฟเวอร์"
    : "This command must be used in a server text channel.");
  const code = i.options.getString("sender");
  const issuer = await ownedIssuer(i.user.id, code);
  if (!issuer) return say("ท่านต้องเป็นเจ้าของสกุลเงินประเทศหรือสหภาพต้นทางที่เลือก และสกุลเงินต้องเปิดใช้งานอยู่");

  const thai = langOf(i) === "th";
  const issuerName = issuer.kind === "union"
    ? `${thai ? "สหภาพ" : "Union"} ${issuer.name || issuer.code}`
    : (issuer.country || issuer.name || issuer.code);
  let embed;
  if (type === "communique") {
    const recipient = clean(i.options.getString("recipient"), 100);
    const subject = clean(i.options.getString("subject"), 120);
    const content = clean(i.options.getString("content"), 1800);
    if (!recipient || !subject || !content) return say(thai ? "กรุณากรอกผู้รับ หัวข้อ และเนื้อหาให้ครบ" : "Please provide a recipient, subject, and statement.");
    embed = new EmbedBuilder().setColor(COL.blue)
      .setTitle(thai ? "แถลงการณ์ทางการทูต" : "Official Diplomatic Communiqué")
      .setDescription(content)
      .addFields(
        { name: thai ? "ออกโดย" : "Issued by", value: `${issuerName} (${issuer.code})`, inline: true },
        { name: thai ? "ถึง" : "Addressed to", value: recipient, inline: true },
        { name: thai ? "เรื่อง" : "Subject", value: subject, inline: false },
      )
      .setFooter({ text: thai ? "เอกสารโรลเพลย์ · การเผยแพร่ไม่เปลี่ยนค่าเงินหรือ GDP โดยอัตโนมัติ" : "Role-play document · Publishing alone does not change exchange rates or GDP." });
  } else {
    const host = clean(i.options.getString("host"), 100);
    const agenda = clean(i.options.getString("agenda"), 1200);
    const schedule = clean(i.options.getString("schedule") || (thai ? "ยังไม่กำหนด" : "To be announced"), 100);
    if (!host || !agenda) return say(thai ? "กรุณาระบุประเทศเจ้าภาพและวาระการเยือน" : "Please provide a host and an agenda.");
    embed = new EmbedBuilder().setColor(COL.gold)
      .setTitle(thai ? "ประกาศการเยือนระดับรัฐ" : "State Visit Announcement")
      .setDescription(agenda)
      .addFields(
        { name: thai ? "คณะผู้เยือน" : "Visiting delegation", value: `${issuerName} (${issuer.code})`, inline: true },
        { name: thai ? "ประเทศเจ้าภาพ" : "Host", value: host, inline: true },
        { name: thai ? "กำหนดการ" : "Schedule", value: schedule, inline: false },
      )
      .setFooter({ text: thai ? "เอกสารโรลเพลย์ · ประกาศนี้ไม่สร้างผลทางเศรษฐกิจโดยอัตโนมัติ" : "Role-play document · This announcement has no automatic economic effect." });
  }

  try {
    const sent = await i.channel.send({ embeds: [embed], allowedMentions: { parse: [] } });
    return say(thai ? `เผยแพร่เอกสารทางการทูตแล้ว · [เปิดข้อความ](${sent.url})` : `The diplomatic document has been published. [Open message](${sent.url})`);
  } catch (error) {
    console.error(`[diplomatic-rp] publish ${type}:`, error?.message || error);
    return say(thai ? "เผยแพร่ไม่สำเร็จ บอตอาจไม่มีสิทธิ์ส่งข้อความหรือฝังลิงก์ในช่องนี้" : "Publishing failed. The bot may lack permission to send messages or embed links in this channel.");
  }
}

export const commands = [
  new SlashCommandBuilder().setName("diplomatic-communique").setDescription("Publish an official diplomatic statement on behalf of your country or union")
    .addStringOption(o => o.setName("sender").setDescription("Your country or union currency code").setRequired(true).setMaxLength(8).setAutocomplete(true))
    .addStringOption(o => o.setName("recipient").setDescription("Country, union, organization, or person addressed").setRequired(true).setMaxLength(100))
    .addStringOption(o => o.setName("subject").setDescription("Statement subject").setRequired(true).setMaxLength(120))
    .addStringOption(o => o.setName("content").setDescription("Official statement text").setRequired(true).setMaxLength(1800)),
  new SlashCommandBuilder().setName("state-visit").setDescription("Announce a state visit or official delegation on behalf of your country or union")
    .addStringOption(o => o.setName("sender").setDescription("Your country or union currency code").setRequired(true).setMaxLength(8).setAutocomplete(true))
    .addStringOption(o => o.setName("host").setDescription("Host country or organization").setRequired(true).setMaxLength(100))
    .addStringOption(o => o.setName("agenda").setDescription("Visit purpose and agenda").setRequired(true).setMaxLength(1200))
    .addStringOption(o => o.setName("schedule").setDescription("Visit date or schedule").setMaxLength(100)),
];

export async function autocomplete(i) {
  try {
    const focused = String(i.options.getFocused() || "").trim().toLowerCase();
    const rows = await q(`select code,name,country,coalesce(kind,'rp') as kind from currencies
      where owner_id=? and coalesce(kind,'rp') in ('rp','union') and locked=0 and rate>0 order by code limit 100`, [i.user.id]);
    await i.respond(rows.filter(row => !focused || row.code.toLowerCase().includes(focused)
      || String(row.name || "").toLowerCase().includes(focused)
      || String(row.country || "").toLowerCase().includes(focused)).slice(0, 25)
      .map(row => ({ name: `${row.code} · ${row.kind === "union" ? (langOf(i) === "th" ? "สหภาพ" : "Union") : row.country || row.name || row.code}`.slice(0, 100), value: row.code })));
  } catch (error) {
    console.error("diplomatic-rp.autocomplete:", error?.message || error);
    await i.respond([]).catch(() => {});
  }
}

export async function handle(i, say) {
  if (i.commandName === "diplomatic-communique") return publish(i, say, "communique");
  if (i.commandName === "state-visit") return publish(i, say, "visit");
  return false;
}

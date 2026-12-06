// ฟอรัมโรลเพลย์แยกประเทศ: ผูก Forum Channel หนึ่งห้องกับสกุลเงินประเทศหนึ่งรหัส
// ข้อความในโพสต์/เธรดของฟอรัมจะถูกส่งเข้าคิววิเคราะห์โดยระบุประเทศต้นทางให้ชัดเจน
import { SlashCommandBuilder, ChannelType, PermissionFlagsBits, EmbedBuilder } from "discord.js";
import { q, COL, foot, hasAdmin } from "./lib.js";

let byForum = new Map();
let byCountry = new Map();

const codeValue = value => String(value || "").trim().toUpperCase();
const cacheKey = (guildId, id) => `${String(guildId || "")}:${String(id || "")}`;

export async function refresh() {
  const rows = await q(`select f.guild_id,f.code,f.forum_channel_id,c.country,c.name
    from country_forums f left join currencies c on upper(c.code)=upper(f.code) and coalesce(c.kind,'rp')='rp'`);
  const nextForum = new Map(), nextCountry = new Map();
  for (const row of rows) {
    const item = {
      guild_id: String(row.guild_id),
      code: codeValue(row.code),
      forum_channel_id: String(row.forum_channel_id),
      country: String(row.country || row.name || row.code),
    };
    nextForum.set(cacheKey(item.guild_id, item.forum_channel_id), item);
    nextCountry.set(cacheKey(item.guild_id, item.code), item);
  }
  byForum = nextForum;
  byCountry = nextCountry;
  return rows.length;
}

export const mappingCount = () => byForum.size;
export const isMappedForum = (guildId, channelId) => byForum.has(cacheKey(guildId, channelId));

export function forumForMessage(message) {
  const channel = message?.channel;
  if (!channel) return null;
  const parentId = channel.isThread?.() ? channel.parentId : channel.id;
  return byForum.get(cacheKey(message.guildId || channel.guildId, parentId)) || null;
}

const codeOption = option => option.setName("code").setDescription("รหัสสกุลเงินประเทศ เช่น ZRF").setRequired(true).setMaxLength(8);

export const commands = [
  new SlashCommandBuilder().setName("rpforum").setDescription("ตั้งค่าฟอรัมสวมบทบาทแยกตามประเทศ")
    .addSubcommand(sub => sub.setName("set").setDescription("ผูกฟอรัมกับประเทศ หรือแก้ไขห้องฟอรัมเดิม")
      .addStringOption(codeOption)
      .addChannelOption(option => option.setName("forum").setDescription("Forum Channel ของประเทศนี้").setRequired(true).addChannelTypes(ChannelType.GuildForum)))
    .addSubcommand(sub => sub.setName("remove").setDescription("ยกเลิกการผูกฟอรัมของประเทศ")
      .addStringOption(codeOption))
    .addSubcommand(sub => sub.setName("list").setDescription("ดูรายชื่อฟอรัมประเทศที่ตั้งค่าไว้")),
];

export async function handle(interaction, say) {
  if (interaction.commandName !== "rpforum") return false;
  const sub = interaction.options.getSubcommand();
  const code = codeValue(interaction.options.getString("code"));
  if (sub === "list") {
    const rows = await q(`select f.code,f.forum_channel_id,c.country,c.name
      from country_forums f left join currencies c on upper(c.code)=upper(f.code) and coalesce(c.kind,'rp')='rp'
      where f.guild_id=? order by f.code`, [interaction.guildId]);
    if (!rows.length) return say("ยังไม่มีฟอรัมแยกประเทศ ใช้ /rpforum set เพื่อผูกฟอรัมกับประเทศ");
    const embed = new EmbedBuilder().setColor(COL.blue).setTitle("ฟอรัมสวมบทบาทแยกตามประเทศ")
      .setDescription(rows.map(row => `**${row.country || row.name || row.code} (${row.code})**\n<#${row.forum_channel_id}>`).join("\n\n").slice(0, 3900))
      .setFooter(foot());
    return say({ embeds: [embed] });
  }

  const currency = (await q("select code,country,name,owner_id from currencies where upper(code)=? and coalesce(kind,'rp')='rp'", [code]))[0];
  if (!currency) return say(`ไม่พบสกุลเงินประเทศ ${code}`);
  if (!hasAdmin(interaction) && String(currency.owner_id || "") !== String(interaction.user.id)) {
    return say("ตั้งค่าหรือยกเลิกฟอรัมได้เฉพาะเจ้าของสกุลเงินประเทศนั้นหรือผู้ดูแลระบบ");
  }

  if (sub === "remove") {
    const result = await q("delete from country_forums where guild_id=? and code=? returning code", [interaction.guildId, code]);
    await refresh();
    return say(result.length
      ? `ยกเลิกการผูกฟอรัมของ **${currency.country || code} (${code})** แล้ว`
      : `ประเทศ ${code} ยังไม่ได้ผูกฟอรัมไว้`);
  }

  if (sub === "set") {
    const forum = interaction.options.getChannel("forum");
    if (!forum || forum.type !== ChannelType.GuildForum) return say("กรุณาเลือกช่องชนิด Forum Channel เท่านั้น");
    if (String(forum.guildId) !== String(interaction.guildId)) return say("ฟอรัมต้องอยู่ในเซิร์ฟเวอร์เดียวกับคำสั่งนี้");
    const botMember = interaction.guild?.members?.me;
    const permissions = forum.permissionsFor(botMember);
    const canRead = permissions?.has(PermissionFlagsBits.ViewChannel) && permissions?.has(PermissionFlagsBits.ReadMessageHistory);
    if (!canRead) return say("บอทยังอ่านฟอรัมนี้ไม่ได้ กรุณาเปิดสิทธิ์ View Channel และ Read Message History ให้บอทก่อน แล้วลองตั้งค่าอีกครั้ง");

    try {
      await q(`insert into country_forums (guild_id,code,forum_channel_id,created_by,created_at,updated_at)
        values (?,?,?,?,datetime('now'),datetime('now'))
        on conflict(guild_id,code) do update set forum_channel_id=excluded.forum_channel_id,created_by=excluded.created_by,updated_at=datetime('now')`,
        [interaction.guildId, code, forum.id, interaction.user.id]);
    } catch (error) {
      const existing = (await q("select code from country_forums where guild_id=? and forum_channel_id=?", [interaction.guildId, forum.id]).catch(() => []))[0];
      if (existing) return say(`ฟอรัม <#${forum.id}> ถูกผูกกับประเทศ ${existing.code} อยู่แล้ว กรุณาใช้ฟอรัมคนละห้องต่อหนึ่งประเทศ`);
      throw error;
    }
    await refresh();
    return say(`ผูกฟอรัม <#${forum.id}> กับ **${currency.country || currency.name || code} (${code})** แล้ว\n\nโพสต์และข้อความในกระทู้ภายใต้ฟอรัมนี้จะถูกระบุประเทศ ${code} อัตโนมัติ และระบบจะนำไปอ่านเป็นข้อมูลโรลเพลย์โดยไม่ต้องเพิ่ม /watch แยกอีกครั้ง`);
  }

  return say("ไม่รู้จักคำสั่งย่อยของ /rpforum");
}

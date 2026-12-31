// /permcheck — ตรวจว่าตนเองถูกนับเป็นผู้ดูแลหรือไม่ พร้อมบอกสาเหตุและวิธีตั้งค่า (ทุกคนใช้ได้ ตอบเฉพาะผู้สั่ง)
import { SlashCommandBuilder, EmbedBuilder, PermissionFlagsBits } from "discord.js";
import { COL, foot, adminWhy, permConfig, isBotOwner, E } from "../core/lib.js";

const WHY_TH = {
  discord_admin: "ท่านมีสิทธิ์ Administrator ใน Discord ของเซิร์ฟเวอร์นี้",
  bot_owner: "ท่านเป็นผู้สร้าง/เจ้าของ/ทีมของแอปบอทนี้",
  admin_user_env: "ท่านอยู่ในรายชื่อ ADMIN_USER_IDS",
  guild_owner: "ท่านเป็นเจ้าของเซิร์ฟเวอร์นี้",
  admin_role_env: "ท่านมียศที่ระบุใน ADMIN_ROLE_IDS",
};

export const commands = [
  new SlashCommandBuilder().setName("permcheck").setDescription("ตรวจสิทธิ์ผู้ดูแลของท่านและดูวิธีตั้งค่าถ้าใช้คำสั่งผู้ดูแลไม่ได้"),
];

export async function handle(i, say) {
  if (i.commandName !== "permcheck") return false;
  const why = adminWhy(i), cfg = permConfig(), uid = i.user.id;
  const mainGuild = String(i.guildId) === String(E.GUILD_ID);
  const e = new EmbedBuilder().setColor(why ? COL.up : COL.down).setTitle(why ? "✅ ท่านใช้คำสั่งผู้ดูแลได้" : "❌ ท่านยังไม่ถูกนับเป็นผู้ดูแล")
    .setDescription(why ? `เหตุผล: ${WHY_TH[why]}` : "บอทตรวจสิทธิ์ผู้ดูแลจาก 5 ข้อด้านล่าง ท่านยังไม่เข้าข้อใดเลย")
    .addFields(
      { name: "ข้อมูลของท่าน", value: `ID ผู้ใช้ของท่าน: \`${uid}\`\nเซิร์ฟเวอร์ที่ใช้คำสั่ง: ${i.guildId ? (mainGuild ? "เซิร์ฟเวอร์หลัก (ถูกต้อง)" : "**ไม่ใช่เซิร์ฟเวอร์หลัก** บอทใช้ได้เฉพาะเซิร์ฟเวอร์ที่ตั้ง GUILD_ID") : "แชทส่วนตัว (คำสั่งผู้ดูแลต้องใช้ในเซิร์ฟเวอร์)"}` },
      { name: "เงื่อนไขที่ใช้ตัดสิน (ผ่านข้อใดข้อหนึ่งก็พอ)", value: [
        `1) สิทธิ์ Administrator ใน Discord: ${i.memberPermissions?.has?.(8n) ? "มี ✅" : "ไม่มี"}`,
        `2) ผู้สร้าง/ทีมของแอปบอท: ${isBotOwner(uid) ? "ใช่ ✅" : "ไม่ใช่"} (บอทตรวจพบเจ้าของแอป ${cfg.appOwners.length} บัญชีจาก Discord อัตโนมัติ${cfg.botOwnerEnv ? " + BOT_OWNER_ID ที่ตั้งไว้" : " · ยังไม่ได้ตั้ง BOT_OWNER_ID"})`,
        `3) รายชื่อ ADMIN_USER_IDS: ${cfg.adminUsers ? `${cfg.adminUsers} บัญชี` : "ยังไม่ได้ตั้ง"}`,
        `4) ยศใน ADMIN_ROLE_IDS: ${cfg.adminRoles ? `${cfg.adminRoles} ยศ` : "ยังไม่ได้ตั้ง"}`,
        `5) เป็นเจ้าของเซิร์ฟเวอร์: ${i.guild?.ownerId && String(i.guild.ownerId) === String(uid) ? "ใช่ ✅" : "ไม่ใช่"}`].join("\n") });
  if (!why) e.addFields({ name: "วิธีแก้", value: [
    `• ตั้งค่าที่ Render → Environment: \`BOT_OWNER_ID\` = \`${uid}\` (ID ของท่าน) หรือ \`ADMIN_USER_IDS\` = ID ผู้ดูแลหลายคนคั่นด้วยจุลภาค หรือ \`ADMIN_ROLE_IDS\` = ID ยศผู้ดูแล แล้ว Deploy ใหม่`,
    "• หรือให้สิทธิ์ Administrator ในยศของท่านบน Discord",
    "• ถ้าท่านเป็นผู้สร้างแอปที่ Discord Developer Portal ภายใต้บัญชีเดียวกับที่ใช้อยู่ บอทจะรู้จักเองหลังรีสตาร์ท",
    "• คำสั่งที่ถูกซ่อนจากเมนู (เพราะท่านไม่ได้เป็น Administrator ใน Discord) ให้ตั้ง `SHOW_ADMIN_COMMANDS` = `1` เพื่อให้เห็นคำสั่งแอดมินในเมนู (บอทยังตรวจสิทธิ์ก่อนทำงานทุกครั้ง)"].join("\n").slice(0, 1000) });
  const me = i.guild?.members?.me, canCh = me?.permissions?.has?.(PermissionFlagsBits.ManageChannels), canRole = me?.permissions?.has?.(PermissionFlagsBits.ManageRoles);
  if (i.guildId) e.addFields({ name: "สิทธิ์ของบอทในเซิร์ฟเวอร์นี้ (สำหรับช่องส่วนตัวแทน DM)", value: `จัดการช่อง: ${canCh ? "มี ✅" : "ไม่มี ❌"} · จัดการสิทธิ์/ยศ: ${canRole ? "มี ✅" : "ไม่มี ❌"}${canCh && canRole ? "" : "\nถ้าขาด ผู้ที่ปิด DM จะไม่ได้รับข้อความยืนยัน ให้เพิ่มสิทธิ์ทั้งสองให้บอท"}` });
  e.addFields({ name: "หมายเหตุ", value: "`/serveradmin` เป็นคำสั่งซ่อนของผู้สร้าง ต้องเพิ่มชื่อตัวเองใน Discord: การตั้งค่าเซิร์ฟเวอร์ → Integrations → RP-BANK → Manage → serveradmin ก่อนจึงจะเห็น (ข้อจำกัดของ Discord บอทเปิดให้เองไม่ได้)" }).setFooter(foot());
  return say({ embeds: [e] });
}

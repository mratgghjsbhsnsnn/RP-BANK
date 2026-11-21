// /aimodels — ดู/รีเฟรชโมเดล AI ที่ใช้อยู่ (ผู้ดูแลระบบ)
// ระบบค้นหาโมเดลล่าสุดที่ผู้ให้บริการยังเปิดให้ใช้เองเมื่อโมเดลถูกยกเลิก คำสั่งนี้ไว้ดูผลและสั่งค้นหาใหม่ทันที
import { SlashCommandBuilder, EmbedBuilder } from "discord.js";
import { COL, foot, ADMIN, aiReport, aiModels, discoverModels, clearBadModels } from "./lib.js";

export const commands = [
  new SlashCommandBuilder().setName("aimodels").setDescription("ดู/รีเฟรชโมเดล AI ที่ใช้อยู่ (ผู้ดูแลระบบ)")
    .setDefaultMemberPermissions(ADMIN)
    .addSubcommand(s => s.setName("status").setDescription("ดูโมเดลที่ใช้ การใช้งาน และสถานะพัก"))
    .addSubcommand(s => s.setName("refresh").setDescription("ค้นหาโมเดลที่ใช้ได้ตอนนี้จากผู้ให้บริการทันที และล้างบัญชีโมเดลที่ใช้ไม่ได้")),
];
const view = () => {
  const m = aiModels(), rows = aiReport();
  return new EmbedBuilder().setColor(COL.blue).setTitle("โมเดล AI")
    .setDescription(rows.length ? rows.map(p => `**${p.name}** · ใช้ ${p.uses} ครั้ง${p.left ? ` · พัก ${p.left} วิ` : ""}${p.cap ? ` · รับคำสั่งไม่เกิน ~${p.cap} ตัวอักษร` : ""}`).join("\n") : "ไม่พบคีย์ AI")
    .addFields({ name: "ที่ค้นพบจากผู้ให้บริการ", value: `Gemini: ${m.gemini || "-"} · Gemini รุ่นเล็ก: ${m.geminiLite || "-"}\nOpenRouter: ${m.openrouter || "-"}\nGroq: ${(m.groq || []).join(", ") || "ค่าเริ่มต้น"}` },
      { name: "โมเดลที่ถูกขึ้นบัญชีไม่ใช้ (ถูกยกเลิก)", value: m.bad.join(", ") || "ไม่มี" }).setFooter(foot());
};
export async function handle(i, say) {
  if (i.commandName !== "aimodels") return false;
  if (!i.memberPermissions?.has(ADMIN)) return say("คำสั่งนี้สงวนสิทธิ์สำหรับผู้ดูแลระบบ");
  if (i.options.getSubcommand() === "refresh") {
    clearBadModels();
    const out = await discoverModels("all", { force: true });
    await say({ content: Object.keys(out).length ? `พบโมเดลที่ใช้ได้: ${JSON.stringify(out)}` : "ค้นหาแล้ว ไม่มีโมเดลเปลี่ยน (หรือผู้ให้บริการไม่ตอบ ดูบันทึกของบอท)", embeds: [view()] });
    return true;
  }
  await say({ embeds: [view()] });
  return true;
}

// บัญชีเว็บไซต์ตลาดสกุลเงิน: ผูกกับ Discord ID — ผู้ใช้ต้องขอรหัสด้วยคำสั่งในดิสคอร์ดก่อนจึงสมัคร/ตั้งรหัสผ่านบนเว็บได้
//  - รหัสเชื่อมบัญชีใช้ครั้งเดียว หมดอายุ 10 นาที เก็บเฉพาะค่าแฮช SHA-256 (ตรงกับ worker.js ฝั่งเว็บ)
//  - /web link ออกรหัสให้ตนเอง (ผู้ที่มีสิทธิ์ Administrator ใน Discord จะได้สิทธิ์แอดมินบนเว็บ) · ใช้รีเซ็ตรหัสผ่านได้เช่นกัน
//  - /web register (แอดมิน) ออกรหัสลงทะเบียนให้สมาชิกคนอื่น · /web remove (แอดมิน) ลบบัญชีเว็บ
import { SlashCommandBuilder } from "discord.js";
import crypto from "node:crypto";
import { q, sq, ADMIN, hasAdmin } from "../core/lib.js";

const ALPHA = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const sha = s => crypto.createHash("sha256").update(s).digest("hex");
const norm = s => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const WEB = () => (process.env.WEB_URL || "").replace(/\/$/, "");

export const commands = [
  new SlashCommandBuilder().setName("web").setDescription("บัญชีเว็บไซต์ตลาดสกุลเงิน (ผูกกับ Discord ID)")
    .addSubcommand(s => s.setName("link").setDescription("ขอรหัสเพื่อสมัคร/เชื่อมบัญชีหรือรีเซ็ตรหัสผ่านบนเว็บ"))
    .addSubcommand(s => s.setName("status").setDescription("ดูสถานะบัญชีเว็บของท่าน"))
    .addSubcommand(s => s.setName("revoke").setDescription("ยกเลิกบัญชีเว็บของท่าน (ออกจากระบบทุกเครื่อง)"))
    .addSubcommand(s => s.setName("register").setDescription("แอดมิน: ออกรหัสลงทะเบียนให้สมาชิก")
      .addUserOption(o => o.setName("user").setDescription("สมาชิกที่จะลงทะเบียน").setRequired(true))
      .addBooleanOption(o => o.setName("admin").setDescription("ให้สิทธิ์แอดมินบนเว็บ")))
    .addSubcommand(s => s.setName("remove").setDescription("แอดมิน: ลบบัญชีเว็บของสมาชิก")
      .addUserOption(o => o.setName("user").setDescription("สมาชิก").setRequired(true))),
];

async function issue(uid, isAdmin, by) {
  const raw = Array.from({ length: 8 }, () => ALPHA[crypto.randomInt(ALPHA.length)]).join("");
  await q(`insert or replace into web_codes (user_id,code_hash,is_admin,issued_by,expires_at) values (${sq(uid)},${sq(sha(raw))},${isAdmin ? 1 : 0},${sq(by)},datetime('now','+10 minutes'));`);
  await q(`insert into web_audit (user_id,kind,detail) values (${sq(uid)},'code_issued',${sq("โดย " + by + (isAdmin ? " · สิทธิ์แอดมิน" : ""))});`);
  return `${raw.slice(0, 4)}-${raw.slice(4)}`;
}
const guide = (code, uid) => `**รหัสเชื่อมบัญชีเว็บ:** \`${code}\`\nหมดอายุใน 10 นาที ใช้ได้ครั้งเดียว\n\n1. เปิดเว็บไซต์${WEB() ? ` ${WEB()}` : ""} กดไอคอนบัญชี → แท็บ "สมัคร / เชื่อมบัญชี"\n2. กรอก Discord ID \`${uid}\`, รหัสด้านบน และตั้งรหัสผ่านใหม่ (อย่างน้อย 8 ตัวอักษร)\n\nห้ามส่งรหัสนี้ให้ผู้อื่น`;

export async function handle(i, say) {
  if (i.commandName !== "web") return false;
  const sub = i.options.getSubcommand(), me = i.user.id, isAdm = hasAdmin(i);
  if (!["link", "status", "revoke", "register", "remove"].includes(sub)) return say("ไม่รู้จักคำสั่งย่อยของ /web กรุณาเลือก link, status, revoke, register หรือ remove");
  if (sub === "link") return say(guide(await issue(me, isAdm, me), me));
  if (sub === "status") {
    const [a] = await q("select is_admin,disabled,created_at,last_login from web_accounts where user_id=?", [me]);
    if (!a) return say("ท่านยังไม่มีบัญชีเว็บ ใช้ `/web link` เพื่อขอรหัสสมัคร");
    return say(`บัญชีเว็บ: **${a.disabled ? "ถูกระงับ" : "ใช้งานได้"}**${a.is_admin ? " · แอดมิน" : ""}\nสมัครเมื่อ ${a.created_at} (UTC) · เข้าใช้ล่าสุด ${a.last_login || "-"}`);
  }
  if (sub === "revoke") {
    await q(`delete from web_sessions where user_id=${sq(me)};\ndelete from web_codes where user_id=${sq(me)};\ndelete from web_accounts where user_id=${sq(me)};\ninsert into web_audit (user_id,kind,detail) values (${sq(me)},'self_revoke','ผู้ใช้ยกเลิกเอง');`);
    return say("ยกเลิกบัญชีเว็บและออกจากระบบทุกเครื่องแล้ว สมัครใหม่ได้ด้วย `/web link`");
  }
  if (!isAdm) return say("คำสั่งนี้สงวนสิทธิ์สำหรับผู้ดูแลระบบ");
  const t = i.options.getUser("user");
  if (!t) return say("กรุณาระบุสมาชิกที่ต้องการจัดการ");
  if (t.bot) return say("บอทลงทะเบียนไม่ได้");
  if (sub === "register") {
    const code = await issue(t.id, !!i.options.getBoolean("admin"), me);
    return say(`ออกรหัสลงทะเบียนให้ <@${t.id}> แล้ว ส่งต่อให้เจ้าตัวเท่านั้น (หมดอายุ 10 นาที)\n\n${guide(code, t.id)}`);
  }
  if (sub !== "remove") return say("ไม่รู้จักคำสั่งย่อยนี้ ระบบไม่ได้เปลี่ยนแปลงบัญชีเว็บใด ๆ");
  await q(`delete from web_sessions where user_id=${sq(t.id)};\ndelete from web_codes where user_id=${sq(t.id)};\ndelete from web_accounts where user_id=${sq(t.id)};\ninsert into web_audit (user_id,kind,detail) values (${sq(t.id)},'admin_remove',${sq("โดย " + me)});`);
  return say(`ลบบัญชีเว็บของ <@${t.id}> แล้ว`);
}

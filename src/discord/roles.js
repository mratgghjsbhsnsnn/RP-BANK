// ระบบยศสกุลเงินอัตโนมัติ
//  - สกุลเงินประเทศเดียว: ยศชื่อเดียวกับสกุลเงิน มอบให้เจ้าของและผู้แทนที่ยืนยันแล้ว
//  - สกุลเงินรวม: ยศชื่อสกุลเงิน (เจ้าของ/ผู้ก่อตั้ง) + ยศ "สมาชิก <ชื่อสกุลเงิน>" (ประเทศสมาชิกที่ลงทะเบียน)
//  - ซิงก์อัตโนมัติเมื่อ: เปิดสกุลเงิน แก้ชื่อ/รหัส โอนเจ้าของ เพิ่ม-ถอดสมาชิกหรือผู้แทน ลบสกุลเงิน
//  - ให้ยศย้อนหลังด้วย /roles sync (มี dry_run) · บอทถอดเฉพาะยศที่ตัวเองเคยมอบ (ตาราง role_grants) ไม่แตะยศที่คนแจกเอง
// ต้องการสิทธิ์ Manage Roles และยศของบอทต้องอยู่เหนือยศที่สร้าง (ยศใหม่ถูกสร้างไว้ล่างสุดอยู่แล้ว)
import { SlashCommandBuilder, EmbedBuilder } from "discord.js";
import { E, ctx, q, getMeta, setMeta, COL, foot, ADMIN } from "../core/lib.js";
import { resolveTargets, problems, multiOpt } from "./targets.js";

const MANAGE_ROLES = 1n << 28n, COLORS = { cur: 0xf1c40f, member: 0x3498db };
const KIND_TH = { cur: "สกุลเงิน", member: "สมาชิก" };
// ชื่อยศตามรูปแบบที่ตั้งไว้ (ค่าเริ่มต้น = รหัสสกุลเงิน เช่น THB) เปลี่ยนได้ด้วย /roles naming · ข้อมูลสกุลเงินเปลี่ยนเมื่อไร ยศถูกเปลี่ยนชื่อให้ตรงอัตโนมัติ
export const NAMING = { code: "รหัสสกุลเงิน (เช่น THB)", name: "ชื่อสกุลเงิน", country: "ชื่อประเทศ", code_country: "รหัส · ประเทศ" };
const baseName = (c, mode) => mode === "name" ? c.name : mode === "country" ? (c.country || c.name) : mode === "code_country" ? `${c.code} · ${c.country || c.name}` : c.code;
const nameOf = (kind, c, mode = "code") => (kind === "member" ? `สมาชิก ${baseName(c, mode)}` : baseName(c, mode)).slice(0, 100);
const namingMode = async () => { const m = await getMeta("roles_naming"); return NAMING[m] ? m : "code"; };

export const autoOn = async () => (await getMeta("roles_auto")) !== "0";
const getGuild = () => ctx.bot.guilds.fetch(E.GUILD_ID);
const canManage = async g => (await (g.members.me ? g.members.me : g.members.fetchMe())).permissions.has(MANAGE_ROLES);

// ยศและผู้ที่ควรได้รับ คำนวณจากฐานข้อมูลทั้งหมด (ผลลัพธ์เดียวกันไม่ว่าจะเรียกกี่ครั้ง)
async function desired(code) {
  const [c] = await q("select code,name,country,owner_id,coalesce(kind,'rp') as kind from currencies where code=?", [code]);
  const mode = await namingMode();
  if (!c || !["rp", "union"].includes(c.kind)) return null;
  const reps = (await q("select user_id from representatives where code=?", [code])).map(r => r.user_id);
  const kinds = { cur: { name: nameOf("cur", c, mode), users: new Set([c.owner_id, ...reps].filter(Boolean)) } };
  if (c.kind === "union") kinds.member = { name: nameOf("member", c, mode), users: new Set((await q("select user_id from union_members where union_code=? and status='active'", [code])).map(m => m.user_id)) };
  return { c, kinds };
}

export async function syncCode(code, { dry = false } = {}) {
  const rep = { code, created: [], renamed: 0, added: 0, removed: 0, missing: [], errors: [], skipped: false };
  const d = await desired(code);
  if (!d) { rep.skipped = true; return rep; }
  const g = await getGuild();
  for (const [kind, spec] of Object.entries(d.kinds)) {
    const why = `AWB ยศ${KIND_TH[kind]} ${code}`;
    let role = null;
    const [row] = await q("select role_id from currency_roles where code=? and kind=?", [code, kind]);
    if (row) role = g.roles.cache.get(row.role_id) ?? await g.roles.fetch(row.role_id).catch(() => null);
    if (!role) {
      rep.created.push(spec.name);
      if (dry) { rep.added += spec.users.size; continue; }
      try { role = await g.roles.create({ name: spec.name, colors: { primaryColor: COLORS[kind] }, mentionable: true, reason: why }); }
      catch (e) { rep.created.pop(); rep.errors.push(`สร้างยศ ${spec.name}: ${e.message}`); continue; }
      await q("insert or replace into currency_roles (code,kind,role_id) values (?,?,?)", [code, kind, role.id]);
    } else if (role.name !== spec.name) {
      rep.renamed++;
      if (!dry) await role.setName(spec.name, "AWB ซิงก์ชื่อยศตามชื่อสกุลเงิน").catch(e => rep.errors.push(`เปลี่ยนชื่อยศ ${spec.name}: ${e.message}`));
    }
    // ยศเก่าที่สร้างเป็น mentionable:false ทำให้สมาชิกทั่วไปไม่เห็นใน autocomplete
    // ผู้ดูแลยังแท็กได้เพราะมีสิทธิ์พิเศษ จึงดูคล้ายปัญหาสิทธิ์ของสมาชิก
    // เปิดให้แท็กได้ แต่ index.js ยังจำกัด role ID ที่อนุญาตและปิด @everyone/@here
    if (!dry && role && !role.mentionable) {
      await role.setMentionable(true, "AWB: เปิดให้สมาชิกทั่วไปกล่าวถึงยศสกุลเงิน")
        .catch(e => rep.errors.push(`เปิดให้แท็กยศ ${spec.name}: ${e.message}`));
    }
    const grants = new Set((await q("select user_id from role_grants where code=? and kind=?", [code, kind])).map(r => r.user_id));
    for (const uid of spec.users) {
      const m = await g.members.fetch(uid).catch(() => null);
      if (!m) { rep.missing.push(uid); continue; }
      if (!m.roles.cache.has(role.id)) {
        if (dry) { rep.added++; continue; }
        if (!(await m.roles.add(role, why).then(() => true).catch(e => { rep.errors.push(`มอบยศให้ ${uid}: ${e.message}`); return false; }))) continue;
        rep.added++;
      }
      if (!dry) await q("insert or ignore into role_grants (code,kind,user_id) values (?,?,?)", [code, kind, uid]);
    }
    for (const uid of grants) {
      if (spec.users.has(uid)) continue;
      const m = await g.members.fetch(uid).catch(() => null);
      if (m?.roles.cache.has(role.id)) {
        if (dry) { rep.removed++; continue; }
        if (!(await m.roles.remove(role, why + " (สิ้นสุดสิทธิ์)").then(() => true).catch(e => { rep.errors.push(`ถอนยศ ${uid}: ${e.message}`); return false; }))) continue;
        rep.removed++;
      }
      if (!dry) await q("delete from role_grants where code=? and kind=? and user_id=?", [code, kind, uid]);
    }
  }
  return rep;
}

// ซิงก์ทุกสกุลเงินในครั้งเดียว (ไม่ต้องรู้ว่ามีสกุลเงินอะไรบ้าง) ใช้โดย /roles sync, ตอนบอทเริ่มทำงาน และหลังรอบวิเคราะห์
export async function syncAll({ dry = false, codes = null } = {}) {
  const list = codes || (await q("select code from currencies where coalesce(kind,'rp') in ('rp','union') order by code")).map(c => c.code);
  const reports = [], missing = new Set(), errors = [];
  for (const code of list) {
    const rep = await syncCode(code, { dry });
    reports.push(rep); rep.missing.forEach(u => missing.add(u)); errors.push(...rep.errors);
  }
  const sum = k => reports.reduce((a, b) => a + (Array.isArray(b[k]) ? b[k].length : b[k]), 0);
  return { reports, missing, errors, tot: { created: sum("created"), renamed: sum("renamed"), added: sum("added"), removed: sum("removed") }, codes: list };
}

// ยศสมาชิกส่วนกลาง: มอบให้เจ้าของสกุลเงินทุกประเภท RP/Union และสมาชิกสหภาพที่ยัง active
// ถอนเฉพาะยศที่บอทเคยมอบให้จาก shared_role_grants เท่านั้น ไม่แตะยศที่ผู้ดูแลมอบเอง
export async function syncMembershipRole({ dry = false } = {}) {
  const roleId = await getMeta("roles_shared_member_role");
  const result = { added: 0, removed: 0, missing: [], errors: [], skipped: !roleId };
  if (!roleId) return result;
  const g = await getGuild();
  const role = g.roles.cache.get(roleId) || await g.roles.fetch(roleId).catch(() => null);
  if (!role) { result.errors.push(`ไม่พบยศสมาชิกที่ตั้งไว้ (${roleId}) กรุณาตั้งใหม่ด้วย /roles member`); return result; }
  const eligible = await q(`select owner_id as user_id from currencies where owner_id is not null and coalesce(kind,'rp') in ('rp','union')
    union select user_id from union_members where status='active'`);
  const wanted = new Set(eligible.map(r => String(r.user_id)).filter(Boolean));
  const granted = new Set((await q("select user_id from shared_role_grants")).map(r => String(r.user_id)));
  for (const uid of wanted) {
    const member = await g.members.fetch(uid).catch(() => null);
    if (!member) { result.missing.push(uid); continue; }
    if (member.roles.cache.has(role.id)) continue; // มีอยู่ก่อนแล้ว ถือว่าไม่ได้มอบโดยบอท จึงไม่บันทึกเป็นสิทธิ์ที่บอทต้องถอน
    if (dry) { result.added++; continue; }
    try {
      await member.roles.add(role, "AWB มอบยศสมาชิกอัตโนมัติ: เจ้าของสกุลเงินหรือสมาชิกสหภาพ");
      await q("insert or ignore into shared_role_grants (user_id) values (?)", [uid]);
      result.added++;
    } catch (error) { result.errors.push(`มอบยศให้ ${uid}: ${error.message}`); }
  }
  for (const uid of granted) {
    if (wanted.has(uid)) continue;
    const member = await g.members.fetch(uid).catch(() => null);
    if (dry) { if (member?.roles.cache.has(role.id)) result.removed++; continue; }
    try {
      const hadRole = !!member?.roles.cache.has(role.id);
      if (hadRole) await member.roles.remove(role, "AWB ถอนยศสมาชิกอัตโนมัติ: สิ้นสุดสถานะเจ้าของ/สมาชิก");
      await q("delete from shared_role_grants where user_id=?", [uid]);
      if (hadRole) result.removed++;
    } catch (error) { result.errors.push(`ถอนยศจาก ${uid}: ${error.message}`); }
  }
  return result;
}

export async function clearMembershipRole() {
  const roleId = await getMeta("roles_shared_member_role");
  const g = await getGuild();
  const granted = await q("select user_id from shared_role_grants");
  let removed = 0; const errors = [];
  const role = roleId ? (g.roles.cache.get(roleId) || await g.roles.fetch(roleId).catch(() => null)) : null;
  for (const row of granted) {
    const member = await g.members.fetch(row.user_id).catch(() => null);
    try {
      if (role && member?.roles.cache.has(role.id)) { await member.roles.remove(role, "AWB ปิดระบบยศสมาชิกอัตโนมัติ"); removed++; }
      await q("delete from shared_role_grants where user_id=?", [row.user_id]);
    } catch (error) { errors.push(`${row.user_id}: ${error.message}`); }
  }
  await setMeta("roles_shared_member_role", "");
  return { removed, errors };
}

let autoRunning = false;
export async function autoSyncAll() {
  if (autoRunning || !ctx.bot) return;
  autoRunning = true;
  try {
    if (!(await autoOn())) return;
    if (!(await canManage(await getGuild()))) return;               // ไม่มีสิทธิ์ ก็เงียบไว้ ผู้ดูแลดูได้จาก /roles status
    const r = await syncAll();
    const memberRole = await syncMembershipRole();
    if (r.tot.created + r.tot.added + r.tot.removed + r.tot.renamed || memberRole.added || memberRole.removed) console.log("ซิงก์ยศอัตโนมัติ:", JSON.stringify({ currencies: r.tot, membership: { added: memberRole.added, removed: memberRole.removed } }));
    if (r.errors.length || memberRole.errors.length) console.error("ซิงก์ยศ ข้อผิดพลาด:", [...r.errors, ...memberRole.errors].slice(0, 5).join(" | "));
  } catch (e) { console.error("autoSyncAll:", e.message); }
  finally { autoRunning = false; }
}

// ลบยศของสกุลเงิน (ใช้ตอนลบสกุลเงินหรือคำสั่ง clear)
export async function deleteCurrencyRoles(code, { database = true } = {}) {
  const warnings = [];
  try {
    const rows = await q("select role_id from currency_roles where code=?", [code]);
    if (rows.length && ctx.bot) {
      const g = await getGuild();
      for (const r of rows) {
        const role = await g.roles.fetch(r.role_id).catch(() => null);
        if (role) await role.delete("AWB ลบยศของสกุลเงิน " + code).catch(e => {
          warnings.push(`${r.role_id}: ${e.message}`);
          console.warn(`deleteCurrencyRoles(${code}) role ${r.role_id}:`, e.message);
        });
      }
    }
  } catch (e) {
    warnings.push(e.message);
    console.error("deleteCurrencyRoles:", e.message);
  }
  if (database) {
    await q("delete from currency_roles where code=?", [code]);
    await q("delete from role_grants where code=?", [code]);
  }
  return warnings;
}

// ซิงก์อัตโนมัติ (รวมคำขอที่ถี่ให้เป็นครั้งเดียวภายใน 2 วินาที)
const timers = new Map();
export function queueSync(code) {
  if (!ctx.bot || !code) return;
  clearTimeout(timers.get(code));
  timers.set(code, setTimeout(async () => {
    timers.delete(code);
    try {
      if (!(await autoOn())) return;
      const rep = await syncCode(code);
      const memberRole = await syncMembershipRole();
      if (rep.errors.length || memberRole.errors.length) console.error(`ซิงก์ยศ ${code} ไม่สำเร็จบางรายการ: ${[...rep.errors, ...memberRole.errors].slice(0, 3).join(" | ")} (ตรวจสิทธิ์ Manage Roles และให้ยศบอทอยู่เหนือยศที่มอบ)`);
    } catch (e) { console.error("roles sync", code, e.message); }
  }, 2000));
}

export const commands = [
  new SlashCommandBuilder().setName("roles").setDescription("ระบบยศสกุลเงินอัตโนมัติ (ผู้ดูแลระบบ)").setDefaultMemberPermissions(ADMIN)
    .addSubcommand(s => s.setName("sync").setDescription("สร้างและมอบยศให้ทุกสกุลเงินทีเดียว (ไม่ต้องระบุ) ย้อนหลังด้วย")
      .addStringOption(multiOpt(false, "สกุลเงินที่จะซิงก์ หลายสกุลได้ (เว้นว่าง = ทุกสกุลเงิน)"))
      .addBooleanOption(o => o.setName("dry_run").setDescription("แสดงสิ่งที่จะเปลี่ยนโดยไม่ลงมือทำ")))
    .addSubcommand(s => s.setName("naming").setDescription("เลือกรูปแบบชื่อยศสกุลเงิน (ยศทุกสกุลถูกเปลี่ยนชื่อให้ตรงทันที)")
      .addStringOption(o => o.setName("mode").setDescription("รูปแบบชื่อยศ").setRequired(true).addChoices(...Object.entries(NAMING).map(([value, name]) => ({ name, value })))))
    .addSubcommand(s => s.setName("status").setDescription("ตรวจสอบสิทธิ์ของบอทและสกุลเงินที่ยังไม่มียศ"))
    .addSubcommand(s => s.setName("member").setDescription("ตั้งยศส่วนกลางให้เจ้าของสกุลเงินและสมาชิกสหภาพอัตโนมัติ (เว้น role เพื่อดูสถานะ)")
      .addRoleOption(o => o.setName("role").setDescription("ยศสมาชิกที่ต้องการใช้ (เลือกยศเดิมในเซิร์ฟเวอร์)").setRequired(false)))
    .addSubcommand(s => s.setName("member-clear").setDescription("ปิดการมอบยศสมาชิกส่วนกลางและถอนเฉพาะยศที่บอทเคยมอบ"))
    .addSubcommand(s => s.setName("auto").setDescription("เปิดหรือปิดการมอบยศอัตโนมัติ").addBooleanOption(o => o.setName("on").setDescription("เปิดใช้งาน").setRequired(true)))
    .addSubcommand(s => s.setName("clear").setDescription("ลบยศที่ระบบสร้างของสกุลเงินที่ระบุ")
      .addStringOption(multiOpt(true, "สกุลเงินที่จะลบยศ หลายสกุลได้ หรือ ALL"))
      .addBooleanOption(o => o.setName("confirm").setDescription("ยืนยันการลบ").setRequired(true))),
];

const PERM_HELP = "บอทไม่มีสิทธิ์ Manage Roles กรุณาเปิดสิทธิ์ Manage Roles ให้บอท และจัดยศของบอทให้อยู่เหนือยศที่จะสร้าง แล้วลองใหม่";

export async function handle(i, say) {
  if (i.commandName !== "roles") return false;
  const sub = i.options.getSubcommand();
  if (!["sync", "naming", "status", "member", "member-clear", "auto", "clear"].includes(sub)) return say("ไม่รู้จักคำสั่งย่อยของ /roles กรุณาเลือก sync, naming, status, member, member-clear, auto หรือ clear");
  const g = await getGuild();
  if (sub === "member") {
    if (!(await canManage(g))) return say(PERM_HELP);
    const selected = i.options.getRole("role");
    if (selected) {
      const previousRoleId = await getMeta("roles_shared_member_role");
      // เปลี่ยน role ต้องถอนเฉพาะยศเก่าที่บอทเคยมอบก่อน แล้วจึงเริ่มติดตามยศใหม่
      // ป้องกัน shared_role_grants เดิมไปอ้างถึงยศคนละตัวและทิ้งยศเก่าค้างไว้
      if (previousRoleId && String(previousRoleId) !== String(selected.id)) {
        const cleared = await clearMembershipRole();
        if (cleared.errors.length) return say(`ยังเปลี่ยนยศไม่ได้ เพราะถอนยศเดิมไม่ครบ (${cleared.errors.slice(0, 3).join(" | ")}) กรุณาแก้สิทธิ์บอทแล้วลองใหม่`);
      }
      await setMeta("roles_shared_member_role", selected.id);
      const result = await syncMembershipRole();
      return say({ embeds: [new EmbedBuilder().setColor(result.errors.length ? COL.gold : COL.up).setTitle("ตั้งยศสมาชิกอัตโนมัติแล้ว")
        .setDescription(`ยศที่เลือก: <@&${selected.id}>
จะมอบให้ผู้ที่เป็นเจ้าของสกุลเงินประเทศ/สหภาพ และผู้ที่เป็นสมาชิกสหภาพที่ยัง active
มอบยศใหม่ ${result.added} คน · ถอนยศเดิม ${result.removed} คน${result.missing.length ? ` · ไม่พบในเซิร์ฟเวอร์ ${result.missing.length} คน` : ""}${result.errors.length ? `
ข้อผิดพลาด: ${result.errors.slice(0, 4).join(" | ")}` : ""}

เมื่อเพิ่มสมาชิกสหภาพหรือเปิดใช้งานสกุลเงิน ระบบจะตรวจและมอบยศให้อัตโนมัติ`).setFooter(foot())] });
    }
    const roleId = await getMeta("roles_shared_member_role");
    const role = roleId ? await g.roles.fetch(roleId).catch(() => null) : null;
    const [count] = await q("select count(*) as n from shared_role_grants");
    return say(`ยศสมาชิกอัตโนมัติ: ${role ? `<@&${role.id}>` : "ยังไม่ได้ตั้งค่า"}
บอทเคยมอบยศนี้ให้ ${count?.n || 0} คน
ใช้ /roles member แล้วเลือกยศที่ต้องการเพื่อเปิดใช้งาน`);
  }
  if (sub === "member-clear") {
    if (!(await canManage(g))) return say(PERM_HELP);
    const result = await clearMembershipRole();
    return say(`ปิดระบบยศสมาชิกอัตโนมัติแล้ว ถอนยศที่บอทเคยมอบ ${result.removed} คน${result.errors.length ? ` · พบข้อผิดพลาด ${result.errors.length} รายการ: ${result.errors.slice(0, 3).join(" | ")}` : ""} (ยศที่ผู้ดูแลมอบเองไม่ถูกแตะ)`);
  }
  if (sub === "auto") {
    const on = i.options.getBoolean("on");
    await setMeta("roles_auto", on ? "1" : "0");
    return say(on ? "เปิดการมอบยศอัตโนมัติแล้ว" : "ปิดการมอบยศอัตโนมัติแล้ว (ยังใช้ /roles sync ได้เมื่อต้องการ)");
  }
  if (sub === "naming") {
    const mode = i.options.getString("mode");
    await setMeta("roles_naming", mode);
    if (!(await canManage(g))) return say(`ตั้งรูปแบบชื่อยศเป็น "${NAMING[mode]}" แล้ว แต่${PERM_HELP}`);
    await say(`ตั้งรูปแบบชื่อยศเป็น **${NAMING[mode]}** แล้ว กำลังเปลี่ยนชื่อยศทุกสกุลเงินให้ตรง`);
    const res = await syncAll();
    return i.followUp({ content: `เปลี่ยนชื่อยศแล้ว ${res.tot.renamed} ยศ${res.errors.length ? ` · ข้อผิดพลาด ${res.errors.length}: ${res.errors.slice(0, 3).join(" | ")}` : ""}`, flags: 64 });
  }
  if (sub === "status") {
    const [t] = await q("select (select count(*) from currency_roles) as roles, (select count(*) from role_grants) as grants");
    const miss = await q(`select c.code from currencies c where coalesce(c.kind,'rp') in ('rp','union') and (
      not exists (select 1 from currency_roles r where r.code=c.code and r.kind='cur')
      or (c.kind='union' and not exists (select 1 from currency_roles r where r.code=c.code and r.kind='member')))`);
    return say({ embeds: [new EmbedBuilder().setColor(COL.blue).setTitle("สถานะระบบยศสกุลเงิน")
      .setDescription(`การมอบยศอัตโนมัติ: **${(await autoOn()) ? "เปิด" : "ปิด"}**\nสิทธิ์ Manage Roles ของบอท: **${(await canManage(g)) ? "มี" : "ไม่มี"}**\nยศที่ระบบดูแล ${t.roles} ยศ · การมอบยศที่บันทึกไว้ ${t.grants} รายการ · ยศในเซิร์ฟเวอร์ ${g.roles.cache.size}/250\nยศสมาชิกส่วนกลาง: ${((await getMeta("roles_shared_member_role")) || "ยังไม่ได้ตั้งค่า")} · การมอบยศส่วนกลาง ${((await q("select count(*) as n from shared_role_grants"))[0]?.n || 0)} รายการ\nสกุลเงินที่ยังไม่มียศครบ ${miss.length}${miss.length ? `: ${miss.slice(0, 20).map(m => m.code).join(", ")}` : ""}${miss.length ? "\nใช้ /roles sync เพื่อสร้างและมอบยศย้อนหลัง" : ""}`).setFooter(foot())] });
  }
  const input = i.options.getString("code"), R = await resolveTargets(input, { all: ["rp", "union"], allow: ["rp", "union"], emptyMeansAll: true });
  if (!R.rows.length) return say(problems(R) || "ไม่พบสกุลเงินที่ระบุ");
  if (sub === "clear") {
    if (!i.options.getBoolean("confirm")) return say("ต้องระบุ confirm เป็น true");
    if (!(await canManage(g))) return say(PERM_HELP);
    for (const c of R.rows) await deleteCurrencyRoles(c.code);
    return say(`ลบยศของ ${R.rows.length} สกุลเงินเรียบร้อยแล้ว (ยศที่คนสร้างเองไม่ถูกแตะ)`);
  }
  // sync: ครั้งเดียวจบ ไม่ต้องระบุสกุลเงิน (เว้นว่าง = ทุกสกุลเงินที่มีอยู่ ระบบหาให้เอง)
  const dry = !!i.options.getBoolean("dry_run");
  if (!dry && !(await canManage(g))) return say(PERM_HELP);
  const { reports, missing, errors, tot } = await syncAll({ dry, codes: R.rows.map(c => c.code) });
  const changed = reports.filter(x => x.created.length || x.added || x.removed || x.renamed);
  const line = x => `**${x.code}** ${[x.created.length ? `${dry ? "จะสร้าง" : "สร้าง"}ยศ ${x.created.map(n => `"${n}"`).join(", ")}` : "", x.added ? `${dry ? "จะมอบ" : "มอบ"} ${x.added}` : "", x.removed ? `${dry ? "จะถอน" : "ถอน"} ${x.removed}` : "", x.renamed ? "เปลี่ยนชื่อยศ" : ""].filter(Boolean).join(" · ")}`;
  const hint = errors.some(e => /50013|Missing Permissions/i.test(e)) ? "\nพบข้อผิดพลาดด้านสิทธิ์: ให้ยศของบอทอยู่เหนือยศที่สร้างและมีสิทธิ์ Manage Roles" : "";
  return say({ embeds: [new EmbedBuilder().setColor(errors.length ? COL.gold : COL.up).setTitle(dry ? "ตัวอย่างการให้ยศ (ยังไม่ได้ลงมือทำ)" : "ให้ยศครบทุกสกุลเงินเรียบร้อยแล้ว")
    .setDescription(`ตรวจ **${reports.length}** สกุลเงิน: ${reports.map(x => x.code).join(", ").slice(0, 600)}\n${dry ? "จะสร้าง" : "สร้าง"}ยศใหม่ ${tot.created} · ${dry ? "จะมอบ" : "มอบ"} ${tot.added} · ${dry ? "จะถอน" : "ถอน"} ${tot.removed} · เปลี่ยนชื่อ ${tot.renamed}\n\n` +
      (changed.length ? changed.slice(0, 25).map(line).join("\n") + (changed.length > 25 ? `\n… และอีก ${changed.length - 25} สกุลเงิน` : "") : "ทุกสกุลเงินมียศครบถูกต้องอยู่แล้ว ไม่มีอะไรต้องเปลี่ยน") +
      (missing.size ? `\n\nผู้ใช้ที่ไม่ได้อยู่ในเซิร์ฟเวอร์ (ข้าม ${missing.size}): ${[...missing].slice(0, 8).map(u => `<@${u}>`).join(" ")}` : "") +
      (errors.length ? `\n\nข้อผิดพลาด ${errors.length} รายการ:\n${errors.slice(0, 5).join("\n")}` : "") + hint).setFooter({ text: "ยศจะซิงก์เองอัตโนมัติหลังจากนี้ ใช้คำสั่งนี้ซ้ำได้เมื่อไรก็ได้" })] });
}

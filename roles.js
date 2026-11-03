// ระบบยศสกุลเงินอัตโนมัติ (v3.2)
//  - สกุลเงินประเทศเดียว: ยศชื่อ "รหัสสกุลเงิน" (เช่น THB) มอบให้เจ้าของและผู้แทนที่ยืนยันแล้ว
//  - สกุลเงินรวม: ยศรหัสสกุลเงิน (เจ้าของ/ผู้ก่อตั้ง) + ยศ "สมาชิก <รหัส>" (ประเทศสมาชิกที่ลงทะเบียน)
//  - ยศ "สมาชิกธนาคาร" มอบอัตโนมัติให้ทุกคนที่มีสกุลเงิน เป็นผู้แทน หรือเป็นสมาชิกสหภาพ (ถอดเมื่อไม่มีสิทธิ์แล้ว)
//  - ชื่อเล่นในเซิร์ฟเวอร์ของเจ้าของสกุลเงินเปลี่ยนเป็นชื่อประเทศที่ลงทะเบียนไว้ (เปิด/ปิดด้วย /roles nickname)
//  - ซิงก์อัตโนมัติเมื่อ: เปิดสกุลเงิน แก้ชื่อ/รหัส โอนเจ้าของ เพิ่ม-ถอดสมาชิกหรือผู้แทน ลบสกุลเงิน
//  - ให้ยศย้อนหลังด้วย /roles sync (มี dry_run) · บอทถอดเฉพาะยศที่ตัวเองเคยมอบ (ตาราง role_grants) ไม่แตะยศที่คนแจกเอง
// ต้องการสิทธิ์ Manage Roles และยศของบอทต้องอยู่เหนือยศที่สร้าง (ยศใหม่ถูกสร้างไว้ล่างสุดอยู่แล้ว)
import { SlashCommandBuilder, EmbedBuilder } from "discord.js";
import { ctx, q, getMeta, setMeta, COL, foot, ADMIN, currentGuildId } from "./lib.js";
import { resolveTargets, problems, multiOpt } from "./targets.js";

const MANAGE_ROLES = 1n << 28n, MANAGE_NICKNAMES = 1n << 27n, COLORS = { cur: 0xf1c40f, member: 0x3498db, bank: 0x2ecc71 };
export const BANK_ROLE_NAME = "สมาชิกธนาคาร";
const BANK_CODE = "*";
const KIND_TH = { cur: "สกุลเงิน", member: "สมาชิก", bank: "สมาชิกธนาคาร" };
// ชื่อยศใช้รหัสสกุลเงิน ไม่ใช้ชื่อสกุลเงิน
const nameOf = (kind, c) => (kind === "member" ? `สมาชิก ${c.code}` : c.code).slice(0, 100);

export const autoOn = async () => (await getMeta("roles_auto")) !== "0";
export const nicknameOn = async () => (await getMeta("roles_nickname")) !== "0";
const getGuild = (guildId = currentGuildId()) => { if (!guildId) throw new Error("ไม่พบ Server ID สำหรับระบบยศ"); return ctx.bot.guilds.fetch(guildId); };
const canManage = async g => (await (g.members.me ? g.members.me : g.members.fetchMe())).permissions.has(MANAGE_ROLES);
const canNick = async g => (await (g.members.me ? g.members.me : g.members.fetchMe())).permissions.has(MANAGE_NICKNAMES);

// ยศและผู้ที่ควรได้รับ คำนวณจากฐานข้อมูลทั้งหมด (ผลลัพธ์เดียวกันไม่ว่าจะเรียกกี่ครั้ง)
async function desired(code) {
  const [c] = await q("select code,name,country,owner_id,coalesce(kind,'rp') as kind from currencies where code=?", [code]);
  if (!c || !["rp", "union"].includes(c.kind)) return null;
  const reps = (await q("select user_id from representatives where code=?", [code])).map(r => r.user_id);
  const kinds = { cur: { name: nameOf("cur", c), users: new Set([c.owner_id, ...reps].filter(Boolean)) } };
  if (c.kind === "union") kinds.member = { name: nameOf("member", c), users: new Set((await q("select user_id from union_members where union_code=? and status='active'", [code])).map(m => m.user_id)) };
  return { c, kinds };
}

const syncLocks = new Map();
async function syncCodeUnlocked(code, { dry = false, guildId = currentGuildId() } = {}) {
  const rep = { code, created: [], renamed: 0, added: 0, removed: 0, missing: [], errors: [], skipped: false };
  const d = await desired(code);
  if (!d) { rep.skipped = true; return rep; }
  const g = await getGuild(guildId);
  for (const [kind, spec] of Object.entries(d.kinds)) {
    const why = `AWB ยศ${KIND_TH[kind]} ${code}`;
    let role = null;
    const [row] = await q("select role_id from guild_currency_roles where guild_id=? and code=? and kind=?", [guildId, code, kind]);
    if (row) role = g.roles.cache.get(row.role_id) ?? await g.roles.fetch(row.role_id).catch(() => null);
    if (!role) {
      rep.created.push(spec.name);
      if (dry) { rep.added += spec.users.size; continue; }
      try { role = await g.roles.create({ name: spec.name, color: COLORS[kind], mentionable: false, reason: why }); }
      catch (e) { rep.created.pop(); rep.errors.push(`สร้างยศ ${spec.name}: ${e.message}`); continue; }
      await q("insert into guild_currency_roles (guild_id,code,kind,role_id) values (?,?,?,?) on conflict(guild_id,code,kind) do update set role_id=excluded.role_id", [guildId, code, kind, role.id]);
    } else if (role.name !== spec.name) {
      rep.renamed++;
      if (!dry) await role.setName(spec.name, "AWB ซิงก์ชื่อยศตามชื่อสกุลเงิน").catch(e => rep.errors.push(`เปลี่ยนชื่อยศ ${spec.name}: ${e.message}`));
    }
    const grants = new Set((await q("select user_id from guild_role_grants where guild_id=? and code=? and kind=?", [guildId, code, kind])).map(r => r.user_id));
    for (const uid of spec.users) {
      const m = await g.members.fetch(uid).catch(() => null);
      if (!m) { rep.missing.push(uid); continue; }
      if (!m.roles.cache.has(role.id)) {
        if (dry) { rep.added++; continue; }
        if (!(await m.roles.add(role, why).then(() => true).catch(e => { rep.errors.push(`มอบยศให้ ${uid}: ${e.message}`); return false; }))) continue;
        rep.added++;
      }
      if (!dry) await q("insert or ignore into guild_role_grants (guild_id,code,kind,user_id) values (?,?,?,?)", [guildId, code, kind, uid]);
    }
    for (const uid of grants) {
      if (spec.users.has(uid)) continue;
      const m = await g.members.fetch(uid).catch(() => null);
      if (m?.roles.cache.has(role.id)) {
        if (dry) { rep.removed++; continue; }
        if (!(await m.roles.remove(role, why + " (สิ้นสุดสิทธิ์)").then(() => true).catch(e => { rep.errors.push(`ถอนยศ ${uid}: ${e.message}`); return false; }))) continue;
        rep.removed++;
      }
      if (!dry) await q("delete from guild_role_grants where guild_id=? and code=? and kind=? and user_id=?", [guildId, code, kind, uid]);
    }
  }
  if (!dry && d.c.kind === "rp" && d.c.country && await nicknameOn()) await applyNicknames(g, d, rep);
  return rep;
}

// ชื่อเล่นในเซิร์ฟเวอร์ = ชื่อประเทศที่ลงทะเบียนไว้ ใช้กับเจ้าของสกุลเงิน และผู้แทนที่ไม่ได้เป็นเจ้าของสกุลเงินอื่น
async function applyNicknames(g, d, rep) {
  if (!(await canNick(g))) return;
  const nick = String(d.c.country).trim().slice(0, 32);
  if (!nick) return;
  const owners = new Set((await q("select distinct owner_id from currencies where owner_id is not null and coalesce(kind,'rp')='rp'")).map(r => String(r.owner_id)));
  const users = [d.c.owner_id, ...[...d.kinds.cur.users].filter(u => u && !owners.has(String(u)))].filter(Boolean);
  for (const uid of new Set(users.map(String))) {
    if (String(uid) === String(g.ownerId)) continue;                       // บอทเปลี่ยนชื่อเล่นเจ้าของเซิร์ฟเวอร์ไม่ได้
    const m = await g.members.fetch(uid).catch(() => null);
    if (!m || m.nickname === nick || !m.manageable) { if (m && !m.manageable && m.nickname !== nick) rep.errors.push(`เปลี่ยนชื่อเล่น ${uid}: ยศของบอทต่ำกว่าสมาชิกคนนี้`); continue; }
    await m.setNickname(nick, `AWB ชื่อเล่นตามประเทศที่ลงทะเบียน (${d.c.code})`).catch(e => rep.errors.push(`เปลี่ยนชื่อเล่น ${uid}: ${e.message}`));
  }
}

// ยศ "สมาชิกธนาคาร": ทุกคนที่เป็นเจ้าของสกุลเงิน ผู้แทน หรือสมาชิกสหภาพที่ใช้งานอยู่ (คำนวณจากฐานข้อมูลทั้งหมดทุกครั้ง)
export async function syncBankMembers({ dry = false, guildId = currentGuildId() } = {}) {
  const rep = { added: 0, removed: 0, created: false, errors: [], missing: [] };
  const [owners, reps, members] = await Promise.all([
    q("select owner_id as u from currencies where owner_id is not null and coalesce(kind,'rp') in ('rp','union')"),
    q("select user_id as u from representatives"),
    q("select user_id as u from union_members where status='active'"),
  ]);
  const wanted = new Set([...owners, ...reps, ...members].map(r => String(r.u)).filter(Boolean));
  const g = await getGuild(guildId);
  let role = null;
  const [row] = await q("select role_id from guild_currency_roles where guild_id=? and code=? and kind='bank'", [guildId, BANK_CODE]);
  if (row) role = g.roles.cache.get(row.role_id) ?? await g.roles.fetch(row.role_id).catch(() => null);
  if (!role) {
    role = g.roles.cache.find(r => r.name === BANK_ROLE_NAME) || null;     // ใช้ยศที่ผู้ดูแลสร้างไว้แล้วก่อน ไม่สร้างซ้ำ
    if (!role) {
      if (dry) { rep.created = true; rep.added = wanted.size; return rep; }
      try { role = await g.roles.create({ name: BANK_ROLE_NAME, color: COLORS.bank, mentionable: false, reason: "AWB ยศสมาชิกธนาคาร" }); rep.created = true; }
      catch (e) { rep.errors.push(`สร้างยศ ${BANK_ROLE_NAME}: ${e.message}`); return rep; }
    }
    if (!dry) await q("insert into guild_currency_roles (guild_id,code,kind,role_id) values (?,?,'bank',?) on conflict(guild_id,code,kind) do update set role_id=excluded.role_id", [guildId, BANK_CODE, role.id]);
  }
  const grants = new Set((await q("select user_id from guild_role_grants where guild_id=? and code=? and kind='bank'", [guildId, BANK_CODE])).map(r => String(r.user_id)));
  for (const uid of wanted) {
    const m = await g.members.fetch(uid).catch(() => null);
    if (!m) { rep.missing.push(uid); continue; }
    if (!m.roles.cache.has(role.id)) {
      if (dry) { rep.added++; continue; }
      if (!(await m.roles.add(role, "AWB ยศสมาชิกธนาคาร").then(() => true).catch(e => { rep.errors.push(`มอบยศ ${BANK_ROLE_NAME} ให้ ${uid}: ${e.message}`); return false; }))) continue;
      rep.added++;
    }
    if (!dry) await q("insert or ignore into guild_role_grants (guild_id,code,kind,user_id) values (?,?,'bank',?)", [guildId, BANK_CODE, uid]);
  }
  for (const uid of grants) {
    if (wanted.has(uid)) continue;
    const m = await g.members.fetch(uid).catch(() => null);
    if (m?.roles.cache.has(role.id)) {
      if (dry) { rep.removed++; continue; }
      if (!(await m.roles.remove(role, "AWB ไม่มีสกุลเงินหรือสมาชิกภาพแล้ว").then(() => true).catch(e => { rep.errors.push(`ถอนยศ ${BANK_ROLE_NAME} ${uid}: ${e.message}`); return false; }))) continue;
      rep.removed++;
    }
    if (!dry) await q("delete from guild_role_grants where guild_id=? and code=? and kind='bank' and user_id=?", [guildId, BANK_CODE, uid]);
  }
  return rep;
}

// ป้องกัน autoSyncAll และ queueSync สร้างยศเดียวกันพร้อมกันเมื่อมีหลายรายการเปลี่ยนใกล้กัน
export async function syncCode(code, options = {}) {
  const resolved = { ...options, guildId: options.guildId ?? currentGuildId() };
  const key = `${resolved.guildId || "global"}:${code}`;
  const active = syncLocks.get(key);
  if (active) {
    await active;
    return syncCode(code, resolved); // อ่านสถานะล่าสุดอีกครั้งหลังงานก่อนหน้าจบ
  }
  let unlock;
  const gate = new Promise(resolve => { unlock = resolve; });
  syncLocks.set(key, gate);
  try { return await syncCodeUnlocked(code, resolved); }
  finally {
    if (syncLocks.get(key) === gate) syncLocks.delete(key);
    unlock();
  }
}

// ซิงก์ทุกสกุลเงินในครั้งเดียว (ไม่ต้องรู้ว่ามีสกุลเงินอะไรบ้าง) ใช้โดย /roles sync, ตอนบอทเริ่มทำงาน และหลังรอบวิเคราะห์
export async function syncAll({ dry = false, codes = null, guildId = currentGuildId() } = {}) {
  const list = codes || (await q("select code from currencies where coalesce(kind,'rp') in ('rp','union') order by code")).map(c => c.code);
  const reports = [], missing = new Set(), errors = [];
  for (const code of list) {
    const rep = await syncCode(code, { dry, guildId });
    reports.push(rep); rep.missing.forEach(u => missing.add(u)); errors.push(...rep.errors);
  }
  const sum = k => reports.reduce((a, b) => a + (Array.isArray(b[k]) ? b[k].length : b[k]), 0);
  let bank = { added: 0, removed: 0, created: false, errors: [], missing: [] };
  try { bank = await syncBankMembers({ dry, guildId }); } catch (e) { bank.errors.push(`ยศ ${BANK_ROLE_NAME}: ${e.message}`); }
  bank.missing.forEach(u => missing.add(u)); errors.push(...bank.errors);
  return { reports, bank, missing, errors, tot: { created: sum("created") + (bank.created ? 1 : 0), renamed: sum("renamed"), added: sum("added") + bank.added, removed: sum("removed") + bank.removed }, codes: list };
}
let autoRunning = false;
let autoSyncPending = false;
export async function autoSyncAll() {
  if (!ctx.bot) return;
  if (autoRunning) { autoSyncPending = true; return; }
  autoRunning = true;
  try {
    do {
      autoSyncPending = false;
      if (!(await autoOn())) break;
      for (const guild of ctx.bot.guilds.cache.values()) {
        try {
          if (!(await canManage(guild))) continue;
          const r = await syncAll({ guildId: guild.id });
          if (r.tot.created + r.tot.added + r.tot.removed + r.tot.renamed)
            console.log(`ซิงก์ยศอัตโนมัติ ${guild.name}:`, JSON.stringify(r.tot));
          if (r.errors.length) console.error(`ซิงก์ยศ ${guild.id} ข้อผิดพลาด:`, r.errors.slice(0, 3).join(" | "));
        } catch (e) { console.error(`autoSyncAll ${guild.id}:`, e.message); }
      }
    } while (autoSyncPending);
  } catch (e) { console.error("autoSyncAll:", e.message); }
  finally { autoRunning = false; }
}

// ลบยศใน Server ที่ระบุ หรือทุก Server เมื่อมีการลบสกุลเงินออกจากทะเบียนกลาง
export async function deleteCurrencyRoles(code, { guildId = currentGuildId(), allGuilds = false } = {}) {
  const targets = allGuilds && ctx.bot
    ? [...ctx.bot.guilds.cache.values()]
    : guildId && ctx.bot ? [await getGuild(guildId).catch(() => null)].filter(Boolean) : [];
  for (const guild of targets) {
    try {
      const rows = await q("select role_id from guild_currency_roles where guild_id=? and code=?", [guild.id, code]);
      for (const r of rows) await (await guild.roles.fetch(r.role_id).catch(() => null))?.delete("AWB ลบยศของสกุลเงิน " + code).catch(() => {});
    } catch (e) { console.error(`deleteCurrencyRoles ${guild.id}:`, e.message); }
    await q("delete from guild_currency_roles where guild_id=? and code=?", [guild.id, code]);
    await q("delete from guild_role_grants where guild_id=? and code=?", [guild.id, code]);
  }
}

// ซิงก์อัตโนมัติ โดยจำ Server ต้นทางไว้กับงานที่เข้าคิว
const timers = new Map();
export function queueSync(code) {
  if (!ctx.bot || !code) return;
  // Currency and representative records are shared by the central bank, so mirror role state to every guild.
  for (const guild of ctx.bot.guilds.cache.values()) {
    const guildId = guild.id, key = `${guildId}:${code}`;
    clearTimeout(timers.get(key));
    timers.set(key, setTimeout(async () => {
      timers.delete(key);
      try { if (await autoOn()) { await syncCode(code, { guildId }); await syncBankMembers({ guildId }); } } catch (e) { console.error("roles sync", guildId, code, e.message); }
    }, 2000));
  }
}

export const commands = [
  new SlashCommandBuilder().setName("roles").setDescription("ระบบยศสกุลเงินอัตโนมัติ (ผู้ดูแลระบบ)").setDefaultMemberPermissions(ADMIN)
    .addSubcommand(s => s.setName("sync").setDescription("สร้างและมอบยศให้ทุกสกุลเงินทีเดียว (ไม่ต้องระบุ) ย้อนหลังด้วย")
      .addStringOption(multiOpt(false, "สกุลเงินที่จะซิงก์ หลายสกุลได้ (เว้นว่าง = ทุกสกุลเงิน)"))
      .addBooleanOption(o => o.setName("dry_run").setDescription("แสดงสิ่งที่จะเปลี่ยนโดยไม่ลงมือทำ")))
    .addSubcommand(s => s.setName("status").setDescription("ตรวจสอบสิทธิ์ของบอทและสกุลเงินที่ยังไม่มียศ"))
    .addSubcommand(s => s.setName("auto").setDescription("เปิดหรือปิดการมอบยศอัตโนมัติ").addBooleanOption(o => o.setName("on").setDescription("เปิดใช้งาน").setRequired(true)))
    .addSubcommand(s => s.setName("nickname").setDescription("เปิดหรือปิดการเปลี่ยนชื่อเล่นอัตโนมัติตามชื่อประเทศที่ลงทะเบียน").addBooleanOption(o => o.setName("on").setDescription("เปิดใช้งาน").setRequired(true)))
    .addSubcommand(s => s.setName("clear").setDescription("ลบยศที่ระบบสร้างของสกุลเงินที่ระบุ")
      .addStringOption(multiOpt(true, "สกุลเงินที่จะลบยศ หลายสกุลได้ หรือ ALL"))
      .addBooleanOption(o => o.setName("confirm").setDescription("ยืนยันการลบ").setRequired(true))),
];

const PERM_HELP = "บอทไม่มีสิทธิ์ Manage Roles กรุณาเปิดสิทธิ์ Manage Roles ให้บอท และจัดยศของบอทให้อยู่เหนือยศที่จะสร้าง แล้วลองใหม่";

export async function handle(i, say) {
  if (i.commandName !== "roles") return false;
  const sub = i.options.getSubcommand(), g = i.guild || await getGuild(i.guildId);
  if (sub === "auto") {
    const on = i.options.getBoolean("on");
    await setMeta("roles_auto", on ? "1" : "0");
    if (on) await autoSyncAll();
    return say(on ? "เปิดการมอบยศอัตโนมัติแล้ว และซิงก์ยศที่ควรได้รับจากฐานข้อมูลล่าสุดทันที" : "ปิดการมอบยศอัตโนมัติแล้ว (ยังใช้ /roles sync ได้เมื่อต้องการ)");
  }
  if (sub === "nickname") {
    const on = i.options.getBoolean("on");
    await setMeta("roles_nickname", on ? "1" : "0");
    if (on) await autoSyncAll();
    return say(on ? "เปิดการเปลี่ยนชื่อเล่นอัตโนมัติแล้ว: เจ้าของสกุลเงินจะใช้ชื่อประเทศที่ลงทะเบียนไว้เป็นชื่อเล่นในเซิร์ฟเวอร์ (ต้องให้บอทมีสิทธิ์ Manage Nicknames และยศบอทอยู่เหนือสมาชิก)" : "ปิดการเปลี่ยนชื่อเล่นอัตโนมัติแล้ว (ชื่อเล่นที่เปลี่ยนไปแล้วไม่ถูกเปลี่ยนกลับ)");
  }
  if (sub === "status") {
    const [t] = await q("select (select count(*) from guild_currency_roles where guild_id=?) as roles, (select count(*) from guild_role_grants where guild_id=?) as grants", [i.guildId, i.guildId]);
    const miss = await q(`select c.code from currencies c where coalesce(c.kind,'rp') in ('rp','union') and (
      not exists (select 1 from guild_currency_roles r where r.guild_id=? and r.code=c.code and r.kind='cur')
      or (c.kind='union' and not exists (select 1 from guild_currency_roles r where r.guild_id=? and r.code=c.code and r.kind='member')))`, [i.guildId, i.guildId]);
    return say({ embeds: [new EmbedBuilder().setColor(COL.blue).setTitle("สถานะระบบยศสกุลเงิน")
      .setDescription(`การมอบยศอัตโนมัติ: **${(await autoOn()) ? "เปิด" : "ปิด"}**\nสิทธิ์ Manage Roles ของบอท: **${(await canManage(g)) ? "มี" : "ไม่มี"}**\nเปลี่ยนชื่อเล่นอัตโนมัติ: **${(await nicknameOn()) ? "เปิด" : "ปิด"}** · สิทธิ์ Manage Nicknames ของบอท: **${(await canNick(g)) ? "มี" : "ไม่มี"}**\nยศที่ระบบดูแล ${t.roles} ยศ · การมอบยศที่บันทึกไว้ ${t.grants} รายการ · ยศในเซิร์ฟเวอร์ ${g.roles.cache.size}/250\nสกุลเงินที่ยังไม่มียศครบ ${miss.length}${miss.length ? `: ${miss.slice(0, 20).map(m => m.code).join(", ")}` : ""}${miss.length ? "\nใช้ /roles sync เพื่อสร้างและมอบยศย้อนหลัง" : ""}`).setFooter(foot())] });
  }
  const input = i.options.getString("code"), R = await resolveTargets(input, { all: ["rp", "union"], allow: ["rp", "union"], emptyMeansAll: true });
  if (!R.rows.length) return say(problems(R) || "ไม่พบสกุลเงินที่ระบุ");
  if (sub === "clear") {
    if (!i.options.getBoolean("confirm")) return say("ต้องระบุ confirm เป็น true");
    if (!(await canManage(g))) return say(PERM_HELP);
    for (const c of R.rows) await deleteCurrencyRoles(c.code, { guildId: i.guildId });
    return say(`ลบยศของ ${R.rows.length} สกุลเงินเรียบร้อยแล้ว (ยศที่คนสร้างเองไม่ถูกแตะ)`);
  }
  // sync: ครั้งเดียวจบ ไม่ต้องระบุสกุลเงิน (เว้นว่าง = ทุกสกุลเงินที่มีอยู่ ระบบหาให้เอง)
  const dry = !!i.options.getBoolean("dry_run");
  if (!dry && !(await canManage(g))) return say(PERM_HELP);
  const { reports, missing, errors, tot } = await syncAll({ dry, codes: R.rows.map(c => c.code), guildId: i.guildId });
  const changed = reports.filter(x => x.created.length || x.added || x.removed || x.renamed);
  const line = x => `**${x.code}** ${[x.created.length ? `${dry ? "จะสร้าง" : "สร้าง"}ยศ ${x.created.map(n => `"${n}"`).join(", ")}` : "", x.added ? `${dry ? "จะมอบ" : "มอบ"} ${x.added}` : "", x.removed ? `${dry ? "จะถอน" : "ถอน"} ${x.removed}` : "", x.renamed ? "เปลี่ยนชื่อยศ" : ""].filter(Boolean).join(" · ")}`;
  const hint = errors.some(e => /50013|Missing Permissions/i.test(e)) ? "\nพบข้อผิดพลาดด้านสิทธิ์: ให้ยศของบอทอยู่เหนือยศที่สร้างและมีสิทธิ์ Manage Roles" : "";
  return say({ embeds: [new EmbedBuilder().setColor(errors.length ? COL.gold : COL.up).setTitle(dry ? "ตัวอย่างการให้ยศ (ยังไม่ได้ลงมือทำ)" : "ให้ยศครบทุกสกุลเงินเรียบร้อยแล้ว")
    .setDescription(`ตรวจ **${reports.length}** สกุลเงิน: ${reports.map(x => x.code).join(", ").slice(0, 600)}\n${dry ? "จะสร้าง" : "สร้าง"}ยศใหม่ ${tot.created} · ${dry ? "จะมอบ" : "มอบ"} ${tot.added} · ${dry ? "จะถอน" : "ถอน"} ${tot.removed} · เปลี่ยนชื่อ ${tot.renamed}\n\n` +
      (changed.length ? changed.slice(0, 25).map(line).join("\n") + (changed.length > 25 ? `\n… และอีก ${changed.length - 25} สกุลเงิน` : "") : "ทุกสกุลเงินมียศครบถูกต้องอยู่แล้ว ไม่มีอะไรต้องเปลี่ยน") +
      (missing.size ? `\n\nผู้ใช้ที่ไม่ได้อยู่ในเซิร์ฟเวอร์ (ข้าม ${missing.size}): ${[...missing].slice(0, 8).map(u => `<@${u}>`).join(" ")}` : "") +
      (errors.length ? `\n\nข้อผิดพลาด ${errors.length} รายการ:\n${errors.slice(0, 5).join("\n")}` : "") + hint).setFooter({ text: "ยศจะซิงก์เองอัตโนมัติหลังจากนี้ ใช้คำสั่งนี้ซ้ำได้เมื่อไรก็ได้" })] });
}

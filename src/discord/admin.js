// เครื่องมือจัดการ: แก้ไขข้อมูลสกุลเงินโดยผู้สร้าง โอนความเป็นเจ้าของ แจ้งเตือนราคา
// และเครื่องมือผู้ดูแลระบบสำหรับการทดสอบ (รีเซ็ตเป็นค่าเริ่มต้น โหมดทดสอบ ลบผลเฉพาะรอบ)
import { SlashCommandBuilder, EmbedBuilder } from "discord.js";
import { randomUUID } from "node:crypto";
import { resolveTargets, problems, multiOpt } from "./targets.js";
import { q, qBatch, sq, getMeta, setMeta, fmt, p8, pct, sgn, dir, COL, foot, ADMIN, announce, dm, unix, slotKey, hasAdmin } from "../core/lib.js";
import { queueSync, deleteCurrencyRoles, syncMembershipRole } from "./roles.js";
import * as contractMod from "../economy/contract.js";
import * as region from "../features/region.js";
import * as phases from "../features/phases.js";
import { BUBBLE_RESET_SQL } from "../features/bubble-crisis.js";
import { roleBlock } from "../economy/trade.js";
import { normalizeCurrencyCode, isValidCurrencyCode } from "../economy/currency-codes.js";
import { buildCurrencyPurgeStatements } from "../economy/currency-purge-plan.js";

const RESERVED = new Set(["USD", "XAU"]);
const EDITABLE = new Set(["rp", "union"]);
const kindTh = k => (k === "union" ? "สกุลเงินรวม" : "สกุลเงินโรลเพลย์");
const chunk = async (st, n = 40) => { for (let k = 0; k < st.length; k += n) await q(st.slice(k, k + n).join("\n")); };

// ---------- ลบสกุลเงินพร้อมข้อมูลที่เกี่ยวข้องทั้งหมด ----------
export async function purgeCurrency(code) {
  // ลบยศใน Discord แบบ best-effort แต่ไม่แตะตาราง role_grants/currency_roles ก่อน
  // เพื่อให้การลบข้อมูลใน D1 ทั้งหมดอยู่ใน batch เดียวและไม่หยุดกลางทาง
  let rolesWarning = "";
  try { rolesWarning = (await deleteCurrencyRoles(code, { database: false })).join("; ").slice(0, 160); }
  catch (error) { rolesWarning = String(error?.message || error).slice(0, 160); }
  // D1 q() รับ statement เดียว ใช้ qBatch เพื่อให้ลำดับการลบทั้งหมดเป็น transaction เดียว
  // ฟังก์ชัน plan รวมตารางที่เกี่ยวข้องและลบ currencies เป็นรายการสุดท้าย
  await qBatch(buildCurrencyPurgeStatements(code));
  const [remaining] = await q("select count(*) as n from currencies where code=?", [code]);
  if (Number(remaining?.n || 0) !== 0) throw new Error(`D1 ยังพบสกุลเงิน ${code} หลังจบชุดคำสั่งลบ`);
  // อัปเดตยศสมาชิกส่วนกลางหลังลบเจ้าของออกจากทะเบียน; หากยังเป็นเจ้าของ/สมาชิกที่อื่นจะคงยศไว้
  try {
    const sync = await syncMembershipRole();
    if (sync.errors.length) rolesWarning = [rolesWarning, ...sync.errors].filter(Boolean).join("; ").slice(0, 300);
  } catch (error) {
    rolesWarning = [rolesWarning, String(error?.message || error)].filter(Boolean).join("; ").slice(0, 300);
  }
  return { deleted: true, rolesWarning };
}

// ---------- ลบผลของรอบวิเคราะห์เฉพาะรอบ (กรณีรอบทดสอบ) ----------
// คืนอัตราของรอบนั้นโดยปรับประวัติและอัตราปัจจุบันตามสัดส่วน (การเปลี่ยนแปลงเป็นร้อยละ จึงคงผลของรอบหลังไว้ได้)
// หยุดปรับย้อนเมื่อเจอรายการที่กำหนดค่าตายตัว (ผู้ดูแลกำหนดอัตรา ข้อมูลจริง)
export async function deleteRun(runId, reprocess = false) {
  const [run] = await q("select * from analysis_runs where id=?", [runId]);
  if (!run) return null;
  await phases.cancelSrc("r:" + runId);                                      // หยุดเฟสของรอบนี้ที่ยังไม่ถึงเวลา
  const logs = await q("select code,old_rate,new_rate from analysis_log where run_id=?", [runId]);
  const ABS = /^(ผู้ดูแลระบบ|ข้อมูลจริง|ราคาทองคำ)/, st = [], skipped = [];
  let reverted = 0;
  for (const l of logs) {
    const C = sq(l.code), [h] = await q("select id from rate_history where run_id=? and code=? limit 1", [runId, l.code]);
    const later = h ? await q("select id,reason from rate_history where code=? and id>? and coalesce(run_id,-1)!=? order by id", [l.code, h.id, runId]) : [];
    // รอบที่ปรับเป็นเฟส: ใช้ผลคูณของเฟสที่ปรับไปแล้วจริง (รอบเก่าก่อนมีเฟสใช้เป้าหมายของรอบ)
    const [ph] = await q("select count(*) as n from rate_phases where src=? and code=?", ["r:" + runId, l.code]);
    const fAp = ph.n > 0 ? await phases.appliedFactor("r:" + runId, l.code) : null;
    const abs = later.find(x => ABS.test(x.reason || "")), f = fAp != null ? fAp : l.old_rate > 0 && l.new_rate > 0 ? l.new_rate / l.old_rate : 0;
    if (f > 0) {
      if (Math.abs(f - 1) > 1e-12) {
        if (h) st.push(`update rate_history set rate=cast(printf('%.8g', rate/${f}) as real), forecast=cast(printf('%.8g', forecast/${f}) as real) where code=${C} and id>${h.id} and coalesce(run_id,-1)!=${runId}${abs ? ` and id<${abs.id}` : ""};`);
        if (!abs) st.push(`update currencies set rate=cast(printf('%.8g', rate/${f}) as real) where code=${C} and rate>0;`);
      }
    } else if (!later.length) st.push(`update currencies set rate=${l.old_rate} where code=${C};`);
    else { skipped.push(l.code); continue; }          // เคสสูญเสียมูลค่าแล้วมีการเปลี่ยนแปลงต่อ: ไม่ย้อนอัตโนมัติ
    if (h) st.push(`delete from rate_history where run_id=${runId} and code=${C};`, `delete from rate_phases where src=${sq("r:" + runId)} and code=${C};`);
    st.push(`delete from analysis_log where run_id=${runId} and code=${C};`, `delete from event_remedy_log where run_id=${runId} and code=${C};`);
    reverted++;
  }
  if (!skipped.length) {
    st.push(`delete from gold_log where key=${sq("g:" + runId)};`,
      `update gold_state set premium=coalesce((select l.premium from gold_log l where l.code=gold_state.code order by l.created_at desc, l.rowid desc limit 1),0);`);
    if (reprocess) {
      const [p] = await q("select coalesce(max(to_id),0) as t, coalesce(max(started_at),'1970-01-01 00:00:00') as s from analysis_runs where id<? and status in ('done','rolledback')", [runId]);
      st.push(`update events set analyzed=0 where id>${p.t} and id<=${run.to_id};`,
        `update reactions set analyzed=0 where created_at>${sq(p.s)} and created_at<=${sq(run.started_at)};`);
    }
    st.push(`delete from analysis_runs where id=${runId};`);
  } else st.push(`update analysis_runs set status='rolledback' where id=${runId};`);
  await chunk(st);
  return { reverted, skipped, removed: !skipped.length, key: run.key };
}

// ---------- แจ้งเตือนราคา ----------
export async function checkAlerts() {
  try {
    const as = await q("select a.id,a.user_id,a.code,a.dir,a.target,c.rate,c.name from alerts a join currencies c on c.code=a.code where a.fired_at is null");
    for (const a of as) {
      if (!(a.dir === "above" ? a.rate >= a.target : a.rate <= a.target)) continue;
      if (!(await q("update alerts set fired_at=datetime('now') where id=? and fired_at is null returning id", [a.id])).length) continue;
      await dm(a.user_id, { embeds: [new EmbedBuilder().setColor(COL.gold).setTitle(`ราคาถึงเป้าหมายที่ตั้งไว้ · ${a.code}`)
        .setDescription(`**${a.name} (${a.code})** ${a.dir === "above" ? "สูงกว่าหรือเท่ากับ" : "ต่ำกว่าหรือเท่ากับ"} ${fmt(a.target)} USD แล้ว\n# ${fmt(a.rate)} USD\nการแจ้งเตือนนี้สิ้นสุดแล้ว สามารถตั้งใหม่ได้ด้วยคำสั่ง /alert add`).setFooter(foot())] }, true);
    }
  } catch (e) { console.error("checkAlerts:", e.message); }
}

// ---------- คำสั่ง ----------
const codeOpt = (req = false) => o => o.setName("code").setDescription("รหัสสกุลเงิน").setRequired(req);
export const commands = [
  new SlashCommandBuilder().setName("editcurrency").setDescription("แก้ไขข้อมูลสกุลเงินของท่าน (ชื่อ รหัส หรือชื่อประเทศ/ภูมิภาค)")
    .addStringOption(codeOpt()).addStringOption(o => o.setName("new_code").setDescription("รหัสใหม่ 3 ตัวอักษร").setMinLength(3).setMaxLength(3))
    .addStringOption(o => o.setName("name").setDescription("ชื่อสกุลเงินใหม่").setMaxLength(40))
    .addStringOption(o => o.setName("country").setDescription("ชื่อประเทศหรือภูมิภาคใหม่").setMaxLength(40)),
  new SlashCommandBuilder().setName("editlog").setDescription("ดูประวัติการแก้ไขข้อมูลสกุลเงิน").addStringOption(codeOpt()),
  new SlashCommandBuilder().setName("transfer").setDescription("โอนความเป็นเจ้าของสกุลเงิน (เจ้าของหรือผู้ดูแลระบบ)")
    .addUserOption(o => o.setName("user").setDescription("เจ้าของคนใหม่").setRequired(true)).addStringOption(codeOpt())
    .addBooleanOption(o => o.setName("force").setDescription("ผู้ดูแลระบบโอนโดยไม่ต้องให้เจ้าของเดิมดำเนินการ (ต้องระบุเหตุผล)"))
    .addStringOption(o => o.setName("reason").setDescription("เหตุผลในการโอน โดยเฉพาะเมื่อใช้ force").setMaxLength(160)),
  new SlashCommandBuilder().setName("บัญชี").setDescription("เครื่องมือสำหรับแอดมิน ใช้ตรวจสอบบัญชีและจัดการเจ้าของสกุลเงิน").setDefaultMemberPermissions(ADMIN)
    .addSubcommand(s => s.setName("ตรวจสอบ").setDescription("ดูว่าใครเป็นเจ้าของบัญชี และบัญชียังใช้งานได้หรือไม่")
      .addStringOption(o => o.setName("ผู้ใช้").setDescription("ไอดี Discord ของสมาชิกที่ต้องการตรวจสอบ").setRequired(true).setMinLength(17).setMaxLength(20)))
    .addSubcommand(s => s.setName("รายการ").setDescription("ดูรายชื่อสกุลเงินทั้งหมดพร้อมชื่อเจ้าของ"))
    .addSubcommand(s => s.setName("ประวัติ").setDescription("ดูประวัติการโอนเจ้าของที่แอดมินเคยทำ")
      .addStringOption(o => o.setName("รหัส").setDescription("ใส่รหัสสกุลเงินเพื่อดูเฉพาะรายการนั้น เว้นว่างไว้เพื่อดูรายการล่าสุดทั้งหมด").setMinLength(3).setMaxLength(10)))
    .addSubcommand(s => s.setName("โอนย้าย").setDescription("ย้ายเจ้าของสกุลเงินได้ แม้เจ้าของเดิมจะเข้าเซิร์ฟเวอร์ไม่ได้")
      .addStringOption(o => o.setName("รหัส").setDescription("รหัสสกุลเงินที่ต้องการย้ายเจ้าของ").setRequired(true).setMinLength(3).setMaxLength(10))
      .addStringOption(o => o.setName("เจ้าของใหม่").setDescription("ไอดี Discord ของสมาชิกที่จะรับเป็นเจ้าของคนใหม่").setRequired(true).setMinLength(17).setMaxLength(20))
      .addStringOption(o => o.setName("เหตุผล").setDescription("บอกเหตุผลที่ต้องย้ายเจ้าของ ระบบจะเก็บไว้ในประวัติ").setRequired(true).setMaxLength(160))
      .addBooleanOption(o => o.setName("ยืนยัน").setDescription("ยืนยันการย้ายเจ้าของสกุลเงิน").setRequired(true)))
    .addSubcommand(s => s.setName("แจ้งเตือน").setDescription("เปิดหรือปิดการแจ้งเตือนส่วนตัวให้สมาชิกแทน")
      .addStringOption(o => o.setName("ผู้ใช้").setDescription("ไอดี Discord ของสมาชิก").setRequired(true).setMinLength(17).setMaxLength(20))
      .addBooleanOption(o => o.setName("เปิด").setDescription("เลือกว่าจะเปิดหรือปิดการแจ้งเตือน").setRequired(true))),
  new SlashCommandBuilder().setName("alert").setDescription("ตั้งแจ้งเตือนเมื่ออัตราแลกเปลี่ยนหรือราคาทองคำถึงเป้าหมาย")
    .addSubcommand(s => s.setName("add").setDescription("เพิ่มการแจ้งเตือน (ราคาเทียบ USD ต่อ 1 หน่วย; ทองคำ XAU ต่อทรอยออนซ์)")
      .addStringOption(codeOpt(true))
      .addStringOption(o => o.setName("direction").setDescription("เงื่อนไข").setRequired(true).addChoices({ name: "เมื่อสูงกว่าหรือเท่ากับ", value: "above" }, { name: "เมื่อต่ำกว่าหรือเท่ากับ", value: "below" }))
      .addNumberOption(o => o.setName("price").setDescription("ราคาเป้าหมายเป็น USD").setRequired(true).setMinValue(0).setMaxValue(1e9)))
    .addSubcommand(s => s.setName("list").setDescription("แสดงการแจ้งเตือนของท่าน"))
    .addSubcommand(s => s.setName("remove").setDescription("ยกเลิกการแจ้งเตือน").addIntegerOption(o => o.setName("id").setDescription("เลขการแจ้งเตือน").setRequired(true))),
  new SlashCommandBuilder().setName("reconcile").setDescription("ประมวลผลบัญชีอัตราแลกเปลี่ยนจากประวัติทั้งหมดและซ่อมค่าปัจจุบัน (ผู้ดูแลระบบ)").setDefaultMemberPermissions(ADMIN),
  new SlashCommandBuilder().setName("resetrate").setDescription("รีเซ็ตอัตราเป็นค่าเริ่มต้นเมื่อสร้างสกุลเงิน (ผู้ดูแลระบบ)").setDefaultMemberPermissions(ADMIN)
    .addStringOption(multiOpt(false, "สกุลเงินที่จะรีเซ็ต หลายสกุลได้ หรือ ALL (เว้นว่าง = ทุกสกุลเงิน)"))
    .addBooleanOption(o => o.setName("clear_history").setDescription("ลบประวัติหลังจุดเริ่มต้นของสกุลเงินด้วย (ค่าเริ่มต้น ไม่ลบ)"))
    .addBooleanOption(o => o.setName("recover_history").setDescription("กู้คืนประวัติที่เคยสำรองไว้ก่อนลบ โดยไม่รีเซ็ตค่าเงิน"))
    .addStringOption(o => o.setName("archive_id").setDescription("รหัสชุดสำรอง (เว้นว่าง = ชุดล่าสุดของสกุลเงินนั้น)").setMaxLength(40))
    .addBooleanOption(o => o.setName("confirm").setDescription("ยืนยัน (จำเป็นเมื่อรีเซ็ตมากกว่า 5 สกุลเงินหรือทุกสกุลเงิน)")),
  new SlashCommandBuilder().setName("resetall").setDescription("รีเซ็ตทั้งระบบเป็นสถานะเริ่มต้นจริง: ค่าเงิน ประวัติ ข้อความ การวิเคราะห์ (ผู้ดูแลระบบ)").setDefaultMemberPermissions(ADMIN)
    .addStringOption(o => o.setName("confirm_text").setDescription("พิมพ์ RESET ALL เพื่อยืนยัน (สำรองประวัติอัตรา; ข้อมูลอื่นลบถาวร)").setRequired(true))
    .addBooleanOption(o => o.setName("keep_chat").setDescription("เก็บประวัติข้อความและปฏิกิริยาไว้ (ค่าเริ่มต้น ลบทั้งหมด)")),
  new SlashCommandBuilder().setName("test").setDescription("โหมดทดสอบ บันทึกสถานะเริ่มต้นและรีเซ็ตกลับได้ (ผู้ดูแลระบบ)").setDefaultMemberPermissions(ADMIN)
    .addSubcommand(s => s.setName("start").setDescription("บันทึกสถานะปัจจุบันเป็นจุดเริ่มต้นของการทดสอบ"))
    .addSubcommand(s => s.setName("status").setDescription("แสดงสถานะเทียบกับจุดเริ่มต้น"))
    .addSubcommand(s => s.setName("reset").setDescription("ย้อนทุกอย่างกลับไปเป็นสถานะ ณ จุดเริ่มต้นของการทดสอบ")
      .addBooleanOption(o => o.setName("confirm").setDescription("ยืนยันการรีเซ็ต").setRequired(true))
      .addBooleanOption(o => o.setName("keep_history").setDescription("เก็บประวัติระหว่างทดสอบไว้ (ค่าเริ่มต้น ลบ)"))
      .addBooleanOption(o => o.setName("purge_chat").setDescription("ลบข้อความ/ปฏิกิริยาที่เกิดระหว่างทดสอบออกจากคิววิเคราะห์ด้วย"))
      .addBooleanOption(o => o.setName("remove_new").setDescription("ลบสกุลเงินที่สร้างระหว่างทดสอบด้วย")))
    .addSubcommand(s => s.setName("end").setDescription("ออกจากโหมดทดสอบและลบสแนปช็อต")),
];

async function loadMine(uid, code) {
  if (code) return (await q("select *, coalesce(kind,'rp') as k from currencies where code=?", [code.toUpperCase()]))[0];
  const mine = await q("select *, coalesce(kind,'rp') as k from currencies where owner_id=? and coalesce(kind,'rp') in ('rp','union')", [uid]);
  if (mine.length > 1) throw new Error("ท่านมีหลายสกุลเงิน กรุณาระบุรหัสสกุลเงิน: " + mine.map(m => m.code).join(", "));
  return mine[0];
}

async function snapshotNow() {
  const cs = await q("select code,rate,locked from currencies where coalesce(kind,'rp') in ('rp','union')");
  const [mx] = await q(`select (select coalesce(max(id),0) from events) as ev, (select coalesce(max(id),0) from rate_history) as hist,
    (select coalesce(max(id),0) from analysis_runs) as run, (select coalesce(max(id),0) from awb_events) as awb,
    (select coalesce(max(to_id),0) from analysis_runs where status in ('done','rolledback')) as to_id,
    (select coalesce(max(started_at),'1970-01-01 00:00:00') from analysis_runs where status in ('done','rolledback')) as started,
    datetime('now') as now`);
  const snap = { ...mx, rates: Object.fromEntries(cs.map(c => [c.code, [c.rate, c.locked]])),
    gold: Object.fromEntries((await q("select code,premium from gold_state")).map(g => [g.code, g.premium])),
    world: (await getMeta("world")) ?? null, issues: (await getMeta("issues_ongoing")) ?? null };
  await q("insert or replace into snapshots (k,data,created_at) values ('test',?,?)", [JSON.stringify(snap), mx.now]);
  await setMeta("test_mode", "1");
  return { snap, n: cs.length };
}

// ใช้ rate_history เป็นบัญชีรายการเปลี่ยนแปลงแบบต่อเนื่อง: ค่า currencies.rate ต้องเท่ากับ
// snapshot ล่าสุดของรหัสนั้นเสมอ ห้าม fallback ไป initial/default rate เมื่อไม่มีรายการ
export async function reconcileRates() {
  const cs = await q("select code,rate,coalesce(kind,'rp') as kind from currencies where code!='USD' and coalesce(kind,'rp') in ('rp','union') order by code");
  let repaired = 0, missing = 0;
  for (const c of cs) {
    const [last] = await q("select rate from rate_history where code=? order by id desc limit 1", [c.code]);
    if (!last || !Number.isFinite(Number(last.rate))) { missing++; continue; }
    const ledger = Number(last.rate), current = Number(c.rate);
    if (Math.abs(current - ledger) > Math.max(1e-12, Math.abs(ledger) * 1e-10)) {
      await q("update currencies set rate=? where code=?", [ledger, c.code]);
      repaired++;
    }
  }
  return { checked: cs.length, repaired, missing };
}

const validDiscordId = id => /^\d{17,20}$/.test(String(id || ""));

// โอนเจ้าของแบบรวมศูนย์ เพื่อให้คำสั่งของเจ้าของและคำสั่งแอดมินใช้กฎเดียวกัน
async function transferOwnership({ code, newOwner, actorId, force = false, reason = "", deps }) {
  const C = String(code || "").trim().toUpperCase();
  const targetId = String(newOwner?.id || "");
  if (!/^[A-Z0-9]{3,10}$/.test(C)) return { error: "รหัสสกุลเงินไม่ถูกต้อง" };
  if (!validDiscordId(targetId)) return { error: "Discord User ID ของเจ้าของใหม่ไม่ถูกต้อง" };
  if (!newOwner || newOwner.bot) return { error: "ไม่สามารถโอนให้บัญชีบอทได้" };

  const [c] = await q("select *, coalesce(kind,'rp') as k from currencies where code=?", [C]);
  if (!c || !EDITABLE.has(c.k)) return { error: "ไม่พบสกุลเงินโรลเพลย์หรือสกุลเงินรวมที่สามารถโอนได้" };
  if (c.owner_id === targetId) return { error: "บัญชีนี้เป็นเจ้าของสกุลเงินดังกล่าวอยู่แล้ว" };

  // ยังคงรักษากฎ 1 บัญชีต่อ 1 สกุลเงินโรลเพลย์ เพื่อไม่ให้ข้อมูลเจ้าของซ้ำซ้อน
  if (c.k === "rp") {
    const [has] = await q("select code from currencies where owner_id=? and coalesce(kind,'rp')='rp' and code!=? limit 1", [targetId, C]);
    if (has) return { error: `ผู้รับมีสกุลเงินโรลเพลย์ ${has.code} อยู่แล้ว ต้องจัดการบัญชีนั้นก่อนจึงจะรับ ${C} ได้` };
  }

  // แม้แอดมินจะเป็นผู้สั่งโอนแทนเจ้าของเดิม ก็ยังคงป้องกันผู้รับที่ถือสกุลเงินนี้ในตลาดเทรด
  const block = await roleBlock(targetId, [C]);
  if (block) return { error: block };
  if (force && !String(reason || "").trim()) return { error: "การโอนแบบบังคับต้องระบุเหตุผลเพื่อบันทึกการตรวจสอบ" };

  const oldOwner = c.owner_id || "";
  const reasonText = String(reason || (force ? "การโอนโดยผู้ดูแลระบบ" : "เจ้าของเดิมร้องขอ")).trim().slice(0, 160);
  const sql = [
    `update currencies set owner_id=${sq(targetId)} where code=${sq(C)};`,
    `update contracts set status='terminated' where code=${sq(C)} and status in ('pending','accepted');`,
    `delete from representatives where code=${sq(C)} and user_id=${sq(targetId)};`,
    // ส่งต่อรายการที่ยังรอการตอบรับให้เจ้าของใหม่ ไม่เปลี่ยนประวัติที่เสร็จสิ้นแล้ว
    `update awb_events set owner_id=${sq(targetId)} where code=${sq(C)} and status='pending';`,
    `update coop_proposals set target_owner=${sq(targetId)} where target_code=${sq(C)} and status='pending';`,
    `insert into edit_log (code,by_id,field,old_v,new_v) values (${sq(C)},${sq(actorId)},'owner',${sq(oldOwner)},${sq(targetId)});`,
  ];
  if (force) sql.push(`insert into account_admin_log (actor_id,action,code,old_owner_id,new_owner_id,reason) values (${sq(actorId)},'forced_owner_transfer',${sq(C)},${sq(oldOwner)},${sq(targetId)},${sq(reasonText)});`);
  await q(sql.join("\n"));

  contractMod.invalidate();
  queueSync(C);
  deps.noteMember(newOwner, newOwner.displayName || newOwner.globalName || newOwner.username);
  const [eventOffers, coopOffers] = await Promise.all([
    deps.resendPendingEvents ? deps.resendPendingEvents(C, targetId).catch(() => ({ sent: 0, total: 0 })) : Promise.resolve({ sent: 0, total: 0 }),
    deps.resendPendingCoop ? deps.resendPendingCoop(C, targetId).catch(() => ({ sent: 0, total: 0 })) : Promise.resolve({ sent: 0, total: 0 }),
  ]);
  const delivery = await deps.sendContract(targetId, C, null);
  const e = new EmbedBuilder().setColor(COL.blue).setTitle(`${force ? "บังคับโอน" : "โอน"}ความเป็นเจ้าของ${kindTh(c.k)} · ${C}`)
    .setDescription(`${c.name} (${C})\nจาก ${oldOwner ? `<@${oldOwner}>` : "ไม่มีเจ้าของเดิม"} ไปยัง <@${targetId}>\nดำเนินการโดย <@${actorId}>\nเหตุผล: ${reasonText}`)
    .setFooter(foot()).setTimestamp();
  announce({ embeds: [e] });
  return { code: C, oldOwner, newOwner: targetId, contractSent: !!delivery?.sent, eventOffers, coopOffers, kind: c.k, name: c.name, reason: reasonText };
}

export async function handle(i, say, deps) {
  const n = i.commandName, sub = i.options.getSubcommand(false), isAdmin = hasAdmin(i), uid = i.user.id;

  if (n === "บัญชี") {
    if (!isAdmin) return say("คำสั่งนี้ใช้ได้เฉพาะผู้ดูแลระบบ");

    if (sub === "ตรวจสอบ") {
      const targetId = i.options.getString("ผู้ใช้").trim();
      if (!validDiscordId(targetId)) return say("รูปแบบ Discord User ID ไม่ถูกต้อง");
      const [user, currencies, trader, lots, flags, alerts, contracts] = await Promise.all([
        i.client.users.fetch(targetId).catch(() => null),
        q("select code,name,country,coalesce(kind,'rp') as kind,rate,locked from currencies where owner_id=? order by kind,code", [targetId]),
        q("select status,cash,start_cash,note,created_at from traders where user_id=?", [targetId]),
        q("select count(*) as n,count(distinct code) as codes,coalesce(sum(qty),0) as qty from trade_lots where user_id=?", [targetId]),
        q("select count(*) as n from trade_flags where user_id=? and status='open'", [targetId]),
        q("select count(*) as n from alerts where user_id=? and fired_at is null", [targetId]),
        q("select code,status,version,created_at from contracts where user_id=? order by id desc limit 5", [targetId]),
      ]);
      const t = trader[0], l = lots[0] || { n: 0, codes: 0, qty: 0 };
      const tStatus = { active: "ใช้งาน", review: "รอตรวจสอบ", suspended: "ระงับ", closed: "ปิดแล้ว" };
      const cStatus = { accepted: "ยอมรับแล้ว", pending: "รอยอมรับ", terminated: "ยุติแล้ว", expired: "หมดอายุ", declined: "ปฏิเสธ", superseded: "ถูกแทนที่" };
      const owned = currencies.length ? currencies.map(c => `**${c.code}** · ${c.name} (${c.kind === "union" ? "สกุลเงินรวม" : "โรลเพลย์"}) · ${fmt(c.rate)} USD${c.locked ? " · ล็อกอัตรา" : ""}`).join("\n") : "ไม่มีสกุลเงินที่เป็นเจ้าของ";
      const contractText = contracts.length ? contracts.map(c => `${c.code} · ${cStatus[c.status] || c.status} · v${c.version}`).join("\n") : "ไม่พบประวัติสัญญา";
      const e = new EmbedBuilder().setColor(COL.blue).setTitle("ผลตรวจสอบบัญชีผู้ใช้")
        .setDescription(`ผู้ใช้: ${user ? `${user.globalName || user.username} (${user.username})` : "ไม่สามารถเรียกข้อมูลโปรไฟล์ได้"}\nDiscord ID: ${targetId}\nสถานะการแจ้งเตือน: ${(await getMeta("dm:" + targetId)) === "0" ? "ปิด" : "เปิด"}`)
        .addFields(
          { name: `สกุลเงินที่เป็นเจ้าของ (${currencies.length})`, value: owned.slice(0, 1000) },
          { name: "บัญชีตลาดจำลอง", value: t ? `สถานะ: ${tStatus[t.status] || t.status}\nเงินคงเหลือ: ${fmt(t.cash)} USD-equivalent\nเงินตั้งต้น: ${fmt(t.start_cash)} USD-equivalent\nถือครอง ${l.n} รายการ · ${l.codes} สกุลเงิน · ปริมาณรวม ${fmt(l.qty)}\nรายการรอตรวจสอบ: ${flags[0]?.n || 0}` : "ยังไม่มีบัญชีตลาดจำลอง" },
          { name: "การแจ้งเตือน", value: `รายการที่ยังทำงาน: ${alerts[0]?.n || 0}` , inline: true },
          { name: "สัญญาล่าสุด", value: contractText.slice(0, 1000) });
      return say({ embeds: [e.setFooter(foot()).setTimestamp()] });
    }

    if (sub === "รายการ") {
      const [total] = await q("select count(*) as n from currencies where coalesce(kind,'rp') in ('rp','union')");
      const [owned] = await q("select count(*) as n from currencies where coalesce(kind,'rp') in ('rp','union') and owner_id is not null");
      const rs = await q("select code,name,coalesce(kind,'rp') as kind,owner_id from currencies where coalesce(kind,'rp') in ('rp','union') order by code limit 35");
      const lines = rs.map(c => `**${c.code}** · ${c.name} · ${c.kind === "union" ? "รวม" : "RP"} · ${c.owner_id ? `<@${c.owner_id}>` : "ไม่มีเจ้าของ"}`);
      const e = new EmbedBuilder().setColor(COL.blue).setTitle("ทะเบียนเจ้าของสกุลเงิน")
        .setDescription(`สกุลเงินทั้งหมด ${total.n} · มีเจ้าของ ${owned.n} · ไม่มีเจ้าของ ${total.n - owned.n}\n\n${lines.join("\n") || "ไม่มีข้อมูล"}${total.n > rs.length ? `\n\nแสดง ${rs.length} จาก ${total.n} รายการแรก` : ""}`)
        .setFooter(foot()).setTimestamp();
      return say({ embeds: [e] });
    }

    if (sub === "ประวัติ") {
      const code = i.options.getString("รหัส")?.trim().toUpperCase() || null;
      const logs = await q(`select actor_id,code,old_owner_id,new_owner_id,reason,created_at from account_admin_log ${code ? "where code=?" : ""} order by id desc limit 15`, code ? [code] : []);
      if (!logs.length) return say("ไม่พบประวัติการโอนแบบแอดมิน" + (code ? ` ของ ${code}` : ""));
      const lines = logs.map(r => `<t:${unix(r.created_at)}:R> **${r.code}**\n${r.old_owner_id ? `<@${r.old_owner_id}>` : "ไม่มีเจ้าของเดิม"} → <@${r.new_owner_id}> · โดย <@${r.actor_id}>\n> ${String(r.reason || "-").slice(0, 180)}`);
      const e = new EmbedBuilder().setColor(COL.blue).setTitle(`ประวัติการโอนเจ้าของโดยแอดมิน${code ? " · " + code : ""}`)
        .setDescription(lines.join("\n\n").slice(0, 3900)).setFooter(foot()).setTimestamp();
      return say({ embeds: [e] });
    }

    if (sub === "โอนย้าย") {
      if (!i.options.getBoolean("ยืนยัน")) return say("ยังไม่ได้ยืนยันการโอน ระบบยังไม่มีการเปลี่ยนแปลงข้อมูล");
      const targetId = i.options.getString("เจ้าของใหม่").trim();
      if (!validDiscordId(targetId)) return say("รูปแบบ Discord User ID ของเจ้าของใหม่ไม่ถูกต้อง");
      const member = await i.guild.members.fetch(targetId).catch(() => null);
      if (!member || member.user?.bot) return say("ไม่พบสมาชิกปลายทางในเซิร์ฟเวอร์ หรือบัญชีปลายทางเป็นบอท กรุณาใช้ ID ของสมาชิกที่ยังอยู่ในเซิร์ฟเวอร์");
      const result = await transferOwnership({ code: i.options.getString("รหัส"), newOwner: member.user, actorId: uid, force: true,
        reason: i.options.getString("เหตุผล"), deps });
      if (result.error) return say(result.error);
      return say({ embeds: [new EmbedBuilder().setColor(COL.up).setTitle("บังคับโอนเจ้าของสำเร็จ")
        .setDescription(`สกุลเงิน **${result.code} · ${result.name}**\nเจ้าของเดิม: ${result.oldOwner ? `<@${result.oldOwner}>` : "ไม่มีเจ้าของเดิม"}\nเจ้าของใหม่: <@${result.newOwner}>\nผู้ดำเนินการ: <@${uid}>\nเหตุผล: ${result.reason}\n\n${result.contractSent ? "ส่งสัญญาฉบับปัจจุบันให้เจ้าของใหม่ทาง DM แล้ว" : "ส่ง DM ไม่สำเร็จ เจ้าของใหม่สามารถใช้ /mycurrency เพื่อตรวจสอบสัญญาได้"}
ส่งต่อข้อเสนอเหตุการณ์ ${result.eventOffers?.sent || 0}/${result.eventOffers?.total || 0} รายการ · ความร่วมมือ ${result.coopOffers?.sent || 0}/${result.coopOffers?.total || 0} รายการ`)
        .setFooter(foot()).setTimestamp()] });
    }

    if (sub === "แจ้งเตือน") {
      const targetId = i.options.getString("ผู้ใช้").trim();
      if (!validDiscordId(targetId)) return say("รูปแบบ Discord User ID ไม่ถูกต้อง");
      const on = i.options.getBoolean("เปิด");
      await setMeta("dm:" + targetId, on ? "1" : "0");
      return say(`${on ? "เปิด" : "ปิด"}การแจ้งเตือนส่วนตัวให้ <@${targetId}> เรียบร้อยแล้ว`);
    }
  }

  if (n === "reconcile") {
    if (!isAdmin) return say("คำสั่งนี้ใช้ได้เฉพาะผู้ดูแลระบบ");
    const result = await reconcileRates();
    return say({ embeds: [new EmbedBuilder().setColor(COL.blue).setTitle("ตรวจสอบและปรับยอดบัญชีอัตราแลกเปลี่ยน")
      .setDescription(`ตรวจสอบสกุลเงินโรลเพลย์และสกุลเงินรวมทั้งหมด **${result.checked}** สกุล\nปรับค่าปัจจุบันให้ตรงกับรายการล่าสุดในบัญชีประวัติ **${result.repaired}** สกุล\nไม่มีประวัติที่ใช้ยืนยัน **${result.missing}** สกุล (ไม่แก้ไขค่าเพื่อป้องกันการเดา)\n\nระบบใช้ประวัติอัตราแลกเปลี่ยนเป็นบัญชีหลัก ไม่ย้อนกลับไปใช้อัตราตั้งต้น และไม่ลบประวัติเดิม`)
      .setFooter(foot()).setTimestamp()] });
  }

  if (n === "editcurrency") {
    const c = await loadMine(uid, i.options.getString("code"));
    if (!c) return say("ไม่พบสกุลเงินที่ต้องการแก้ไข (ท่านต้องเป็นผู้สร้างสกุลเงิน หรือระบุรหัสสกุลเงินที่ท่านเป็นเจ้าของ)");
    if (!EDITABLE.has(c.k)) return say("แก้ไขได้เฉพาะสกุลเงินในโลกโรลเพลย์และสกุลเงินรวม");
    if (c.owner_id !== uid && !isAdmin) return say("เฉพาะผู้สร้างสกุลเงินหรือผู้ดูแลระบบเท่านั้นที่สามารถแก้ไขข้อมูลนี้ได้");
    const rawCode = i.options.getString("new_code"), nc = rawCode == null ? null : normalizeCurrencyCode(rawCode), name = i.options.getString("name")?.trim(), country = i.options.getString("country")?.trim();
    const ch = [];
    if (nc && nc !== normalizeCurrencyCode(c.code)) {
      if (!isValidCurrencyCode(nc) || RESERVED.has(nc)) return say("รหัสสกุลเงินต้องเป็นอักษรภาษาอังกฤษ 3 ตัว และไม่สามารถใช้รหัส USD หรือ XAU ได้");
      const [d1] = await q("select code from currencies where upper(code)=? limit 1", [nc]);
      const [d2] = await q(`select code from contracts where upper(code)=? and status='pending' and payload is not null
        and (expires_at is null or expires_at>datetime('now')) limit 1`, [nc]);
      if (d1 || d2) return say(`รหัส ${nc} ถูกใช้งานหรือมีคำขอที่ยังไม่หมดอายุอยู่แล้ว กรุณาใช้รหัสอื่น`);
      ch.push(["code", c.code, nc]);
    }
    if (name && name !== c.name) ch.push(["name", c.name, name]);
    if (country && country !== c.country) ch.push(["country", c.country, country]);
    if (!ch.length) return say("ไม่มีข้อมูลที่เปลี่ยนแปลง กรุณาระบุ new_code, name หรือ country อย่างน้อยหนึ่งรายการ");
    const O = sq(c.code), T = sq(nc && nc !== c.code ? nc : c.code), st = [];   // T = รหัสหลังเปลี่ยน (คำสั่งเปลี่ยนรหัสจะถูกจัดไว้ก่อนเสมอ)
    if (name && name !== c.name) st.push(`update currencies set name=${sq(name)} where code=${T};`);
    if (country && country !== c.country) st.push(`update currencies set country=${sq(country)} where code=${T};`);
    for (const [f, o, v] of ch) st.push(`insert into edit_log (code,by_id,field,old_v,new_v) values (${T},${sq(uid)},${sq(f)},${sq(o ?? "")},${sq(v)});`);
    if (ch.some(x => x[0] === "code")) {
      const N = sq(nc);
      // ย้ายข้อมูลทุกตารางที่อ้างรหัสสกุลเงิน (เดิมตกหล่นหลายตาราง เช่น ประวัติเทรด/ล็อตที่ถือ แรงกดดันตกค้าง ความร่วมมือ ภูมิภาค ปฏิบัติการ ทำให้ข้อมูลหลุดจากสกุลเงินหลังเปลี่ยนรหัส)
      // update or replace: ถ้ารหัสใหม่มีแถวตกค้างจากสกุลเงินที่ลบไปแล้ว ให้ทับด้วยข้อมูลของสกุลเงินนี้
      const single = ["currencies", "rate_history", "analysis_log", "representatives", "contracts", "awb_events", "gold_state", "gold_log", "alerts", "edit_log", "currency_roles", "role_grants", "event_remedy_log", "rate_phases",
        "trade_lots", "trades", "trade_flags", "strategy_actions", "strategic_shields", "strategic_shield_locks", "wb_log", "pressures", "pressure_log", "pressure_state", "drift_state", "user_watch", "disputes", "currency_regions"];
      const pairs = [["attacks", "attacker_code"], ["attacks", "target_code"], ["strategic_operations", "attacker_code"], ["strategic_operations", "target_code"], ["strategic_plans", "attacker_code"], ["strategic_plans", "target_code"],
        ["war_ops", "attacker_code"], ["war_ops", "target_code"], ["coop_proposals", "proposer_code"], ["coop_proposals", "target_code"], ["strategy_actions", "target_code"], ["awb_events", "actor_code"]];
      st.unshift(...single.map(t => `update or replace ${t} set code=${N} where code=${O};`), ...pairs.map(([t, col]) => `update ${t} set ${col}=${N} where ${col}=${O};`),
        `update meta set v=replace(v, ${sq('"' + c.code + '":')}, ${sq('"' + nc + '":')}) where k='drift_off';`,
        `update unions set code=${N} where code=${O};`, `update union_proposals set union_code=${N} where union_code=${O};`,
        `update union_members set union_code=${N} where union_code=${O};`, `update union_members set member_code=${N} where member_code=${O};`,
        `update meta set v=replace(v, ${sq('"' + c.code + '"')}, ${sq('"' + nc + '"')}) where k='issues_ongoing';`);
    }
    await q(st.join("\n"));
    if (ch.some(x => x[0] === "code")) { contractMod.invalidate(); await region.loadRegions(); }   // แคชสัญญา/ภูมิภาคอ้างรหัสเดิมอยู่
    queueSync(nc || c.code);                                // เปลี่ยนชื่อยศให้ตรงกับข้อมูลใหม่ (รหัส/ชื่อ/ประเทศ)
    const label = { code: "รหัสสกุลเงิน", name: "ชื่อสกุลเงิน", country: c.k === "union" ? "ชื่อภูมิภาค/กลุ่มประเทศ" : "ประเทศ" };
    const emb = new EmbedBuilder().setColor(COL.blue).setTitle(`แก้ไขข้อมูล${kindTh(c.k)}เรียบร้อยแล้ว · ${nc || c.code}`)
      .setDescription(ch.map(([f, o, v]) => `**${label[f]}**: ${o} เป็น ${v}`).join("\n")).setFooter(foot());
    announce({ embeds: [emb.setTimestamp()] });
    return say({ embeds: [emb] });
  }

  if (n === "editlog") {
    const code = i.options.getString("code")?.toUpperCase();
    const rs = await q(`select code,by_id,field,old_v,new_v,created_at from edit_log ${code ? "where code=?" : ""} order by id desc limit 12`, code ? [code] : []);
    const th = { code: "รหัส", name: "ชื่อ", country: "ประเทศ/ภูมิภาค", owner: "เจ้าของ" };
    return say({ embeds: [new EmbedBuilder().setColor(COL.blue).setTitle(`ประวัติการแก้ไขข้อมูล${code ? " · " + code : ""}`)
      .setDescription(rs.map(r => `<t:${unix(r.created_at)}:d> **${r.code}** · ${th[r.field] || r.field}: ${r.old_v || "-"} เป็น ${r.new_v} (โดย <@${r.by_id}>)`).join("\n") || "ยังไม่มีประวัติการแก้ไข").setFooter(foot())] });
  }

  if (n === "transfer") {
    const u = i.options.getUser("user"), code = i.options.getString("code");
    const requestedForce = !!i.options.getBoolean("force"), reason = i.options.getString("reason") || "";
    if (requestedForce && !isAdmin) return say("เฉพาะผู้ดูแลระบบเท่านั้นที่ใช้การโอนแบบบังคับได้");
    const c = await loadMine(uid, code);
    if (!c || !EDITABLE.has(c.k)) return say("ไม่พบสกุลเงินที่สามารถโอนได้");
    if (c.owner_id !== uid && !isAdmin) return say("เฉพาะเจ้าของสกุลเงินหรือผู้ดูแลระบบเท่านั้นที่สามารถโอนได้");
    const force = requestedForce || c.owner_id !== uid;
    if (force && !reason.trim()) return say("การโอนโดยผู้ดูแลระบบต้องระบุเหตุผลในช่อง reason เพื่อบันทึกการตรวจสอบ");
    const result = await transferOwnership({ code: c.code, newOwner: u, actorId: uid, force, reason, deps });
    if (result.error) return say(result.error);
    return say(`โอนสกุลเงิน ${result.code} ให้ <@${result.newOwner}> เรียบร้อยแล้ว ${result.contractSent ? "ระบบส่งสัญญาให้เจ้าของใหม่ทางข้อความส่วนตัวแล้ว" : "ไม่สามารถส่งสัญญาทางข้อความส่วนตัวได้ ให้เจ้าของใหม่ใช้คำสั่ง /mycurrency เพื่อตรวจสอบสัญญา"}`);
  }

  if (n === "alert") {
    if (sub === "list") {
      const rs = await q("select a.id,a.code,a.dir,a.target,a.fired_at,c.rate from alerts a left join currencies c on c.code=a.code where a.user_id=? order by a.id desc limit 15", [uid]);
      return say(rs.length ? rs.map(a => `#${a.id} · ${a.code} ${a.dir === "above" ? "≥" : "≤"} ${fmt(a.target)} USD (ปัจจุบัน ${a.rate != null ? fmt(a.rate) : "-"})${a.fired_at ? " · แจ้งแล้ว" : ""}`).join("\n") : "ท่านยังไม่มีการแจ้งเตือน");
    }
    if (sub === "remove") {
      const r = await q("delete from alerts where id=? and user_id=? returning id", [i.options.getInteger("id"), uid]);
      return say(r.length ? "ยกเลิกการแจ้งเตือนเรียบร้อยแล้ว" : "ไม่พบการแจ้งเตือนของท่านตามเลขที่ระบุ");
    }
    const code = i.options.getString("code").toUpperCase(), d = i.options.getString("direction"), t = i.options.getNumber("price");
    const [c] = await q("select code,rate from currencies where code=?", [code]);
    if (!c || code === "USD") return say("ไม่พบสกุลเงินที่ระบุ (USD เป็นสกุลเงินกลาง ไม่สามารถตั้งแจ้งเตือนได้)");
    if (d === "above" ? c.rate >= t : c.rate <= t) return say(`ราคาปัจจุบัน ${fmt(c.rate)} USD ถึงเงื่อนไขนี้แล้ว กรุณากำหนดราคาเป้าหมายใหม่`);
    const [cnt] = await q("select count(*) as n from alerts where user_id=? and fired_at is null", [uid]);
    if (cnt.n >= 10) return say("ท่านมีการแจ้งเตือนที่ยังใช้งานครบ 10 รายการแล้ว กรุณายกเลิกบางรายการก่อน");
    await q("insert into alerts (user_id,code,dir,target) values (?,?,?,?)", [uid, code, d, t]);
    return say(`ตั้งการแจ้งเตือน ${code} ${d === "above" ? "เมื่อสูงกว่าหรือเท่ากับ" : "เมื่อต่ำกว่าหรือเท่ากับ"} ${fmt(t)} USD เรียบร้อยแล้ว ระบบจะแจ้งทางข้อความส่วนตัว (ปัจจุบัน ${fmt(c.rate)} USD)`);
  }

  if (n === "resetrate") {
    const input = i.options.getString("code"), clear = !!i.options.getBoolean("clear_history");
    const recover = !!i.options.getBoolean("recover_history");
    const requestedArchive = i.options.getString("archive_id");

    // กู้คืนเฉพาะประวัติที่ระบบเก็บสำเนาไว้ก่อนลบ ไม่แตะอัตราเริ่มต้นและไม่รีเซ็ตค่าปัจจุบันโดยไม่จำเป็น
    if (recover) {
      const code = String(input || "").trim().toUpperCase();
      if (!/^[A-Z]{3}$/.test(code)) return say("การกู้คืนต้องระบุรหัสสกุลเงินเพียง 1 รหัส เช่น AAA และห้ามใช้ ALL");
      const params = requestedArchive ? [code, requestedArchive] : [code];
      const archiveSql = requestedArchive
        ? "select archive_id,count(*) as n from history_archives where code=? and table_name='rate_history' and archive_id=? and restored_at is null group by archive_id"
        : "select archive_id,count(*) as n from history_archives where code=? and table_name='rate_history' and restored_at is null group by archive_id order by max(id) desc limit 1";
      const [archive] = await q(archiveSql, params);
      if (!archive || !(Number(archive.n) > 0)) return say(`ไม่พบชุดสำรองประวัติที่ยังไม่เคยกู้คืนของ ${code}${requestedArchive ? ` ในชุด ${requestedArchive}` : ""} หากประวัติถูกลบก่อนติดตั้งรุ่นนี้ และไม่มี Snapshot/Backup ของ D1 จะกู้คืนจากบอทไม่ได้`);
      const A = sq(archive.archive_id), C = sq(code);
      await qBatch([
        `insert into rate_history (code,rate,forecast,reason,detail,run_id,created_at)
          select json_extract(payload,'$.code'), cast(json_extract(payload,'$.rate') as real),
            cast(json_extract(payload,'$.forecast') as real), json_extract(payload,'$.reason'),
            json_extract(payload,'$.detail'), cast(json_extract(payload,'$.run_id') as integer),
            coalesce(json_extract(payload,'$.created_at'),datetime('now'))
          from history_archives where archive_id=${A} and code=${C} and table_name='rate_history' and restored_at is null order by row_id;`,
        `update currencies set rate=(select rate from rate_history where code=${C} order by id desc limit 1) where code=${C};`,
        `update history_archives set restored_at=datetime('now') where archive_id=${A} and code=${C} and table_name='rate_history' and restored_at is null;`,
      ]);
      return say(`กู้คืนประวัติอัตราแลกเปลี่ยน ${code} สำเร็จ ${archive.n} รายการ จากชุดสำรอง ${archive.archive_id} และปรับอัตราปัจจุบันให้ตรงกับรายการล่าสุดแล้ว`);
    }

    const R = await resolveTargets(input, { all: ["rp", "union"], allow: ["rp", "union"], emptyMeansAll: true }), cs = R.rows;
    if (!cs.length) return say(problems(R) || "ไม่พบสกุลเงินที่สามารถรีเซ็ตได้ (รีเซ็ตได้เฉพาะสกุลเงินโรลเพลย์และสกุลเงินรวม)");
    if ((!input || cs.length > 5) && !i.options.getBoolean("confirm")) return say(`จะรีเซ็ต ${cs.length} สกุลเงิน กรุณาระบุ confirm เป็น true เพื่อยืนยัน`);
    const st = []; let done = 0;
    const archiveId = clear ? randomUUID().replace(/-/g, "").slice(0, 16) : null;
    for (const c of cs) {
      const [f] = await q("select id,rate from rate_history where code=? order by id asc limit 1", [c.code]);
      if (!f || !(f.rate > 0)) continue;
      const C = sq(c.code);
      st.push(`update rate_phases set status='cancelled' where code=${C} and status in ('pending','applying');`);
      if (clear) {
        st.push(`insert into history_archives (archive_id,code,table_name,row_id,payload,archived_by,reason)
          select ${sq(archiveId)},code,'rate_history',id,
            json_object('code',code,'rate',rate,'forecast',forecast,'reason',reason,'detail',detail,'run_id',run_id,'created_at',created_at),
            ${sq(uid)},'resetrate clear_history'
          from rate_history where code=${C} and id>${Number(f.id)};`);
        st.push(`delete from rate_history where code=${C} and id>${Number(f.id)};`, `delete from analysis_log where code=${C};`, `delete from gold_log where code=${C};`, `update gold_state set premium=0 where code=${C};`);
      }
      st.push(`update currencies set rate=${Number(f.rate)} where code=${C};`);
      if (!clear && Math.abs(f.rate - c.rate) > 1e-12) st.push(`insert into rate_history (code,rate,forecast,reason) values (${C},${f.rate},${f.rate},'ผู้ดูแลระบบรีเซ็ตอัตราเป็นค่าเริ่มต้น');`);
      done++;
    }
    await chunk(st);
    return say(`รีเซ็ตอัตราเป็นค่าเริ่มต้นเมื่อสร้างสกุลเงินแล้ว ${done} สกุลเงิน${clear ? ` (สำรองประวัติก่อนลบแล้ว · รหัสชุดสำรอง ${archiveId})` : " (เก็บประวัติเดิมไว้และบันทึกการรีเซ็ต)"}`);
  }

  if (n === "resetall") {
    if (i.options.getString("confirm_text") !== "RESET ALL") return say("ยกเลิก: ต้องพิมพ์ RESET ALL (ตัวพิมพ์ใหญ่ มีเว้นวรรค) ในช่อง confirm_text เพื่อยืนยัน ระบบจะสำรองประวัติอัตราแลกเปลี่ยนไว้ แต่ข้อมูลอื่นบางส่วนจะถูกลบถาวร");
    await deps.flush?.();                                  // เขียนข้อความที่ค้างในหน่วยความจำก่อน เพื่อไม่ให้ไหลเข้ามาหลังรีเซ็ต
    const cs = await q("select code from currencies where coalesce(kind,'rp') in ('rp','union')"), st = [];
    const resetArchiveId = randomUUID().replace(/-/g, "").slice(0, 16);
    let restored = 0;
    for (const c of cs) {
      const [f] = await q("select id,rate from rate_history where code=? order by id asc limit 1", [c.code]);
      if (!f || !(f.rate > 0)) continue;
      const C = sq(c.code);
      st.push(`insert into history_archives (archive_id,code,table_name,row_id,payload,archived_by,reason)
        select ${sq(resetArchiveId)},code,'rate_history',id,
          json_object('code',code,'rate',rate,'forecast',forecast,'reason',reason,'detail',detail,'run_id',run_id,'created_at',created_at),
          ${sq(uid)},'resetall'
        from rate_history where code=${C} and id>${Number(f.id)};`,
        `update currencies set rate=${Number(f.rate)} where code=${C};`, `delete from rate_history where code=${C} and id>${Number(f.id)};`);
      restored++;
    }
    st.push("delete from rate_phases;", "delete from world_events;", "delete from analysis_log;", "delete from event_remedy_log;", "delete from analysis_runs;", "delete from awb_events;", "delete from gold_log;", "update gold_state set premium=0;",
      "delete from union_proposals;", "delete from snapshots;", ...BUBBLE_RESET_SQL,   // v5.0.6: ล้างเหตุการณ์/วิกฤตฟองสบู่เก่า ไม่ให้ย้อนกลับมากระทบหลังรีเซ็ต
      "delete from meta where k in ('world','issues_ongoing','test_mode') or k like 'union\\_%\\_seen:%' escape '\\';");
    if (!i.options.getBoolean("keep_chat")) st.push("delete from events;", "delete from reactions;", "delete from meta where k='ev_floor';");
    else st.push("update events set analyzed=1;", "update reactions set analyzed=1;");      // เก็บไว้แต่ไม่ให้นำกลับมาวิเคราะห์
    // กันรอบวิเคราะห์รายวันของวันนี้ทำงานซ้ำทันทีหลังรีเซ็ต
    st.push(`insert or ignore into analysis_runs (key,kind,to_id,status) values (${sq("d:" + slotKey())},'daily',0,'done');`);
    await chunk(st);
    return say({ embeds: [new EmbedBuilder().setColor(COL.up).setTitle("รีเซ็ตทั้งระบบเรียบร้อยแล้ว")
      .setDescription(`คืนอัตรา ${restored} สกุลเงิน เป็นค่าเริ่มต้นเมื่อสร้างสกุลเงิน และสำรองประวัติที่ถูกลบไว้ (รหัสชุดสำรอง ${resetArchiveId}) ก่อนลบประวัติอัตราหลังจุดเริ่มต้น\nลบรอบวิเคราะห์ บันทึกการวิเคราะห์ สรุปสถานการณ์โลก ประเด็นค้าง เหตุการณ์ AWB ข้อเสนอสหภาพ ประวัติ/วิกฤตฟองสบู่ และบันทึกราคาทองคำท้องถิ่น (ส่วนต่างราคาทองกลับเป็น 0)\n${i.options.getBoolean("keep_chat") ? "เก็บประวัติข้อความไว้ แต่ทำเครื่องหมายว่าวิเคราะห์แล้ว จะไม่ถูกนำมาคำนวณ" : "ลบประวัติข้อความและปฏิกิริยาทั้งหมด"}\n\nสิ่งที่ยังอยู่: สกุลเงิน เจ้าของ ผู้แทน สัญญา สมาชิกสหภาพ การแจ้งเตือนราคา ช่องที่ติดตาม และสกุลเงินจริง/ราคาทองโลก`).setFooter(foot())] });
  }

  if (n === "test") {
    const [row] = await q("select data,created_at from snapshots where k='test'"), snap = row ? JSON.parse(row.data) : null;
    if (sub === "start") {
      if (snap) return say(`มีจุดเริ่มต้นการทดสอบอยู่แล้ว (บันทึกเมื่อ <t:${unix(row.created_at)}:R>) ใช้ /test reset เพื่อย้อนกลับ หรือ /test end เพื่อออกจากโหมดทดสอบก่อนเริ่มใหม่`);
      const r = await snapshotNow();
      return say(`บันทึกจุดเริ่มต้นการทดสอบแล้ว (${r.n} สกุลเงิน รวมส่วนต่างราคาทองคำและสถานการณ์โลก) เมื่อทดสอบเสร็จใช้ /test reset เพื่อย้อนทุกอย่างกลับ`);
    }
    if (!snap) return say("ยังไม่ได้เริ่มโหมดทดสอบ ใช้คำสั่ง /test start ก่อน");
    if (sub === "end") { await q("delete from snapshots where k='test'"); await setMeta("test_mode", "0"); return say("ออกจากโหมดทดสอบและลบสแนปช็อตเรียบร้อยแล้ว (ข้อมูลปัจจุบันยังคงอยู่)"); }
    if (sub === "status") {
      const cs = await q("select code,rate from currencies where coalesce(kind,'rp') in ('rp','union')");
      const drift = cs.filter(c => snap.rates[c.code] && Math.abs(c.rate / snap.rates[c.code][0] - 1) > 1e-9).map(c => ({ code: c.code, p: pct(c.rate, snap.rates[c.code][0]) })).sort((a, b) => Math.abs(b.p) - Math.abs(a.p));
      const [m] = await q("select (select count(*) from analysis_runs where id>?) as runs, (select count(*) from rate_history where id>?) as hist, (select count(*) from awb_events where id>?) as awb", [snap.run, snap.hist, snap.awb]);
      const nw = cs.filter(c => !snap.rates[c.code]).length;
      return say({ embeds: [new EmbedBuilder().setColor(COL.gold).setTitle("สถานะโหมดทดสอบ")
        .setDescription(`จุดเริ่มต้นบันทึกเมื่อ <t:${unix(row.created_at)}:R>\nรอบวิเคราะห์ใหม่ ${m.runs} · รายการประวัติใหม่ ${m.hist} · เหตุการณ์ใหม่ ${m.awb} · สกุลเงินใหม่ ${nw}\nสกุลเงินที่ค่าเปลี่ยนไปจากจุดเริ่มต้น ${drift.length} สกุล`)
        .addFields({ name: "เปลี่ยนแปลงสูงสุด", value: drift.slice(0, 8).map(d => `${d.code} ${dir(d.p)} ${sgn(d.p)}`).join("\n") || "-" }).setFooter(foot())] });
    }
    // reset
    if (!i.options.getBoolean("confirm")) return say("ต้องระบุ confirm เป็น true เพื่อรีเซ็ต");
    const keep = !!i.options.getBoolean("keep_history"), purge = !!i.options.getBoolean("purge_chat"), rmNew = !!i.options.getBoolean("remove_new");
    const cs = await q("select code,rate,locked from currencies where coalesce(kind,'rp') in ('rp','union')"), cur = Object.fromEntries(cs.map(c => [c.code, c]));
    const st = []; let restored = 0;
    for (const [code, [rate, locked]] of Object.entries(snap.rates)) {
      const c = cur[code]; if (!c) continue;
      st.push(`update currencies set rate=${rate}, locked=${locked ?? 0} where code=${sq(code)};`);
      if (keep && Math.abs(c.rate - rate) > 1e-12) st.push(`insert into rate_history (code,rate,forecast,reason) values (${sq(code)},${rate},${rate},'ผู้ดูแลระบบรีเซ็ตเข้าสู่สถานะเริ่มต้นการทดสอบ');`);
      restored++;
    }
    if (!keep) st.push(`delete from rate_history where id>${snap.hist} and code in (select code from currencies where coalesce(kind,'rp') in ('rp','union'));`);
    st.push("update rate_phases set status='cancelled' where status in ('pending','applying');", `delete from analysis_log where run_id>${snap.run};`, `delete from event_remedy_log where run_id>${snap.run};`, `delete from analysis_runs where id>${snap.run};`,
      `delete from awb_events where id>${snap.awb};`, `delete from events where author='AWB EVENT' and id>${snap.ev};`, "delete from meta where k='ev_floor';",
      `update events set analyzed=0 where id>${snap.to_id};`, `update reactions set analyzed=0 where created_at>${sq(snap.started)};`,
      `delete from gold_log where created_at>${sq(row.created_at)};`);
    for (const [code, p] of Object.entries(snap.gold || {})) st.push(`update gold_state set premium=${p} where code=${sq(code)};`);
    if (purge) st.push("delete from meta where k='ev_floor';", `delete from events where id>${snap.ev};`, `delete from reactions where created_at>${sq(row.created_at)};`);
    if (snap.world != null) st.push(`insert or replace into meta (k,v) values ('world',${sq(snap.world)});`);
    if (snap.issues != null) st.push(`insert or replace into meta (k,v) values ('issues_ongoing',${sq(snap.issues)});`);
    await chunk(st);
    const fresh = cs.filter(c => !snap.rates[c.code]).map(c => c.code);
    if (rmNew) for (const c of fresh) await purgeCurrency(c);
    return say({ embeds: [new EmbedBuilder().setColor(COL.up).setTitle("รีเซ็ตเข้าสู่สถานะเริ่มต้นการทดสอบเรียบร้อยแล้ว")
      .setDescription(`คืนอัตรา ${restored} สกุลเงิน · ลบรอบวิเคราะห์ เหตุการณ์ และบันทึกราคาทองที่เกิดระหว่างทดสอบ · คืนส่วนต่างราคาทองและสถานการณ์โลก\n${keep ? "เก็บประวัติระหว่างทดสอบไว้และบันทึกจุดรีเซ็ต" : "ลบประวัติอัตราที่เกิดระหว่างทดสอบแล้ว"}\nข้อความที่ระบบยังไม่ได้วิเคราะห์ ${purge ? "ถูกลบ" : "ถูกคืนเข้าคิวเพื่อวิเคราะห์ใหม่"}` +
        (fresh.length ? `\nสกุลเงินที่สร้างระหว่างทดสอบ: ${fresh.join(", ")} ${rmNew ? "(ลบแล้ว)" : "(ยังคงอยู่ ใช้ remove_new เพื่อลบ)"}` : "") +
        "\nหมายเหตุ: การเพิ่ม/ถอดสมาชิกสกุลเงินรวม และการแก้ไขชื่อ/รหัสไม่ถูกย้อนกลับ")
      .setFooter({ text: "จุดเริ่มต้นยังคงอยู่ สามารถรีเซ็ตซ้ำได้อีก ใช้ /test end เมื่อทดสอบเสร็จ" })] });
  }
  return false;
}

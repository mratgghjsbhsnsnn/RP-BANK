// เครื่องมือจัดการ: แก้ไขข้อมูลสกุลเงินโดยผู้สร้าง โอนความเป็นเจ้าของ แจ้งเตือนราคา
// และเครื่องมือผู้ดูแลระบบสำหรับการทดสอบ (รีเซ็ตเป็นค่าเริ่มต้น โหมดทดสอบ ลบผลเฉพาะรอบ)
import { SlashCommandBuilder, EmbedBuilder, ChannelType, AttachmentBuilder } from "discord.js";
import { resolveTargets, problems, multiOpt } from "./targets.js";
import { q, sq, getMeta, setMeta, fmt, p8, pct, sgn, dir, COL, foot, ADMIN, announce, dm, unix, slotKey, routeMessage } from "./lib.js";
import { ROUTES } from "./community.js";
import { queueSync, deleteCurrencyRoles } from "./roles.js";
import * as economy from "./economy.js";
import { reanalyzeHistory } from "./reanalyze.js";

const RESERVED = new Set(["USD", "XAU"]);
const EDITABLE = new Set(["rp", "union"]);
const kindTh = k => (k === "union" ? "สกุลเงินรวม" : "สกุลเงินโรลเพลย์");
const chunk = async (st, n = 40) => { for (let k = 0; k < st.length; k += n) await q(st.slice(k, k + n).join("\n")); };

// ---------- ลบสกุลเงินพร้อมข้อมูลที่เกี่ยวข้องทั้งหมด ----------
export async function purgeCurrency(code) {
  await deleteCurrencyRoles(code, { allGuilds: true }); // ลบยศในทุก Server เพราะสกุลเงินอยู่ในทะเบียนกลาง
  const C = sq(code);
  await q([
    `delete from currencies where code=${C};`, `delete from rate_history where code=${C};`, `delete from analysis_log where code=${C};`, `delete from event_remedy_log where code=${C};`,
    `delete from economic_shock_log where code=${C};`, `delete from economic_shocks where code=${C};`, `delete from event_remedy_messages where code=${C};`,
    `delete from representatives where code=${C};`, `delete from unions where code=${C};`, `delete from union_members where union_code=${C};`,
    `update union_members set member_code=null where member_code=${C};`, `delete from union_proposals where union_code=${C};`,
    `delete from gold_state where code=${C};`, `delete from gold_log where code=${C};`, `delete from alerts where code=${C};`,
    `update awb_events set status='expired' where code=${C} and status='pending';`,
    `update contracts set status='terminated' where code=${C} and status in ('pending','accepted');`,
  ].join("\n"));
}

// ---------- ลบผลของรอบวิเคราะห์เฉพาะรอบ (กรณีรอบทดสอบ) ----------
// คืนอัตราของรอบนั้นโดยปรับประวัติและอัตราปัจจุบันตามสัดส่วน (การเปลี่ยนแปลงเป็นร้อยละ จึงคงผลของรอบหลังไว้ได้)
// หยุดปรับย้อนเมื่อเจอรายการที่กำหนดค่าตายตัว (ผู้ดูแลกำหนดอัตรา ข้อมูลจริง)
export async function deleteRun(runId, reprocess = false) {
  const [run] = await q("select * from analysis_runs where id=?", [runId]);
  if (!run) return null;
  const logs = await q("select code,old_rate,new_rate from analysis_log where run_id=?", [runId]);
  const ABS = /^(ผู้ดูแลระบบ|ข้อมูลจริง|ราคาทองคำ)/, st = [], skipped = [];
  let reverted = 0;
  for (const l of logs) {
    const C = sq(l.code), [h] = await q("select id from rate_history where run_id=? and code=? limit 1", [runId, l.code]);
    const later = h ? await q("select id,reason from rate_history where code=? and id>? order by id", [l.code, h.id]) : [];
    // รอบที่ทยอยปรับ (G<run>): ใช้ผลคูณของช่วงที่ปรับไปแล้วจริงเป็นสัดส่วนย้อน และยกเลิกช่วงที่ยังค้าง
    const gl = await q("select change_pct,applied_at from fx_forecast_ticks where cycle_key=? and code=?", ["G" + runId, l.code]);
    const gf = gl.filter(x => x.applied_at).reduce((a, x) => a * (1 + Number(x.change_pct) / 100), 1);
    const abs = later.find(x => ABS.test(x.reason || "")), f = gl.length ? gf : (l.old_rate > 0 && l.new_rate > 0 ? l.new_rate / l.old_rate : 0);
    if (f > 0) {
      if (Math.abs(f - 1) > 1e-12) {
        if (h) st.push(`update rate_history set rate=cast(printf('%.8g', rate/${f}) as real), forecast=cast(printf('%.8g', forecast/${f}) as real) where code=${C} and id>${h.id}${abs ? ` and id<${abs.id}` : ""};`);
        if (!abs) st.push(`update currencies set rate=cast(printf('%.8g', rate/${f}) as real) where code=${C} and rate>0;`);
      }
    } else if (!later.length) st.push(`update currencies set rate=${l.old_rate} where code=${C};`);
    else { skipped.push(l.code); continue; }          // เคสสูญเสียมูลค่าแล้วมีการเปลี่ยนแปลงต่อ: ไม่ย้อนอัตโนมัติ
    if (gl.length) st.push(`delete from rate_history where run_id=${runId} and code=${C};`, `delete from fx_forecast_ticks where cycle_key=${sq("G" + runId)} and code=${C};`);
    else if (h) st.push(`delete from rate_history where id=${h.id};`);
    st.push(`delete from analysis_log where run_id=${runId} and code=${C};`, `delete from event_remedy_log where run_id=${runId} and code=${C};`);
    reverted++;
  }
  if (!skipped.length) {
    st.push(`update economic_shocks set intensity=(select l.intensity_before from economic_shock_log l where l.shock_id=economic_shocks.id and l.run_id=${runId}),rounds_left=coalesce((select l.rounds_left_before from economic_shock_log l where l.shock_id=economic_shocks.id and l.run_id=${runId}),rounds_left+1),active=1,last_run_id=(select l.last_run_id_before from economic_shock_log l where l.shock_id=economic_shocks.id and l.run_id=${runId}),last_refresh_run_id=(select l.last_refresh_before from economic_shock_log l where l.shock_id=economic_shocks.id and l.run_id=${runId}) where id in (select shock_id from economic_shock_log where run_id=${runId});`,
      `delete from event_remedy_messages where run_id=${runId};`,
      `delete from economic_shock_log where run_id=${runId};`,
      `delete from economic_shocks where source_run_id=${runId};`,
      `delete from gold_log where key=${sq("g:" + runId)};`,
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
  new SlashCommandBuilder().setName("transfer").setDescription("โอนความเป็นเจ้าของสกุลเงิน (ผู้เป็นเจ้าของหรือผู้ดูแลระบบ)")
    .addUserOption(o => o.setName("user").setDescription("เจ้าของคนใหม่").setRequired(true)).addStringOption(codeOpt()),
  new SlashCommandBuilder().setName("alert").setDescription("ตั้งแจ้งเตือนเมื่ออัตราแลกเปลี่ยนหรือราคาทองคำถึงเป้าหมาย")
    .addSubcommand(s => s.setName("add").setDescription("เพิ่มการแจ้งเตือน (ราคาเทียบ USD ต่อ 1 หน่วย; ทองคำ XAU ต่อทรอยออนซ์)")
      .addStringOption(codeOpt(true))
      .addStringOption(o => o.setName("direction").setDescription("เงื่อนไข").setRequired(true).addChoices({ name: "เมื่อสูงกว่าหรือเท่ากับ", value: "above" }, { name: "เมื่อต่ำกว่าหรือเท่ากับ", value: "below" }))
      .addNumberOption(o => o.setName("price").setDescription("ราคาเป้าหมายเป็น USD").setRequired(true).setMinValue(0).setMaxValue(1e9)))
    .addSubcommand(s => s.setName("list").setDescription("แสดงการแจ้งเตือนของท่าน"))
    .addSubcommand(s => s.setName("remove").setDescription("ยกเลิกการแจ้งเตือน").addIntegerOption(o => o.setName("id").setDescription("เลขการแจ้งเตือน").setRequired(true))),
  new SlashCommandBuilder().setName("channels").setDescription("ผูกช่อง Discord เข้ากับระบบธนาคาร AWB (ผู้ดูแลระบบ)").setDefaultMemberPermissions(ADMIN)
    .addSubcommand(s => s.setName("set").setDescription("กำหนดช่องของระบบ")
      .addStringOption(o => o.setName("route").setDescription("หมวดระบบ").setRequired(true).addChoices(...ROUTES.map(r => ({ name: r.name, value: r.key }))))
      .addChannelOption(o => o.setName("channel").setDescription("ช่อง Discord").setRequired(true).addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)))
    .addSubcommand(s => s.setName("clear").setDescription("ยกเลิกการผูกช่อง")
      .addStringOption(o => o.setName("route").setDescription("หมวดระบบ").setRequired(true).addChoices(...ROUTES.map(r => ({ name: r.name, value: r.key })))) )
    .addSubcommand(s => s.setName("list").setDescription("ตรวจสอบช่องที่เชื่อมต่อทั้งหมด"))
    .addSubcommand(s => s.setName("test").setDescription("ทดสอบการส่งข้อความไปยังช่องที่ผูกไว้")
      .addStringOption(o => o.setName("route").setDescription("หมวดระบบ").setRequired(true).addChoices(...ROUTES.map(r => ({ name: r.name, value: r.key }))))),
  new SlashCommandBuilder().setName("reconcile").setDescription("ประมวลผลบัญชีอัตราแลกเปลี่ยนจากประวัติทั้งหมดและซ่อมค่าปัจจุบัน (ผู้ดูแลระบบ)").setDefaultMemberPermissions(ADMIN),
  new SlashCommandBuilder().setName("reanalyze").setDescription("ให้ AI วิเคราะห์ประวัติทั้งหมดตั้งแต่ข้อความแรกในทุกห้องที่ติดตาม (ผู้ดูแลระบบ)").setDefaultMemberPermissions(ADMIN),
  new SlashCommandBuilder().setName("reanalyze-status").setDescription("ตรวจความคืบหน้า/อ่านรายงานการวิเคราะห์ย้อนหลังทั้งระบบ (ผู้ดูแลระบบ)").setDefaultMemberPermissions(ADMIN),
  new SlashCommandBuilder().setName("reanalyze-impact").setDescription("คำนวณแก้ผลกระทบนโยบายเก่าจาก analysis log (ไม่เรียก AI) (ผู้ดูแลระบบ)").setDefaultMemberPermissions(ADMIN)
    .addStringOption(o => o.setName("since").setDescription("ย้อนหลังตั้งแต่วันที่ YYYY-MM-DD (เว้นว่าง = ทั้งหมด)").setRequired(false))
    .addStringOption(o => o.setName("currency").setDescription("เฉพาะรหัสสกุลเงิน เช่น SPR (เว้นว่าง = ทุกสกุล)").setRequired(false))
    .addBooleanOption(o => o.setName("dry_run").setDescription("แสดงตัวอย่างก่อนปรับจริง (ค่าเริ่มต้น true)").setRequired(false)),
  new SlashCommandBuilder().setName("resetrate").setDescription("รีเซ็ตอัตราเป็นค่าเริ่มต้นเมื่อสร้างสกุลเงิน (ผู้ดูแลระบบ)").setDefaultMemberPermissions(ADMIN)
    .addStringOption(multiOpt(false, "สกุลเงินที่จะรีเซ็ต หลายสกุลได้ หรือ ALL (เว้นว่าง = ทุกสกุลเงิน)"))
    .addBooleanOption(o => o.setName("clear_history").setDescription("ลบประวัติหลังจุดเริ่มต้นของสกุลเงินด้วย (ค่าเริ่มต้น ไม่ลบ)"))
    .addBooleanOption(o => o.setName("confirm").setDescription("ยืนยัน (จำเป็นเมื่อรีเซ็ตมากกว่า 5 สกุลเงินหรือทุกสกุลเงิน)")),
  new SlashCommandBuilder().setName("resetall").setDescription("รีเซ็ตทั้งระบบเป็นสถานะเริ่มต้นจริง: ค่าเงิน ประวัติ ข้อความ การวิเคราะห์ (ผู้ดูแลระบบ)").setDefaultMemberPermissions(ADMIN)
    .addStringOption(o => o.setName("confirm_text").setDescription("พิมพ์ RESET ALL เพื่อยืนยัน (ย้อนกลับไม่ได้)").setRequired(true))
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
    (select coalesce(max(id),0) from economic_shocks) as shock,
    (select coalesce(max(to_id),0) from analysis_runs where status in ('done','rolledback')) as to_id,
    (select coalesce(max(started_at),'1970-01-01 00:00:00') from analysis_runs where status in ('done','rolledback')) as started,
    datetime('now') as now`);
  const snap = { ...mx, rates: Object.fromEntries(cs.map(c => [c.code, [c.rate, c.locked]])),
    gold: Object.fromEntries((await q("select code,premium from gold_state")).map(g => [g.code, g.premium])),
    shocks: await q("select id,intensity,rounds_left,active,last_run_id,last_refresh_run_id from economic_shocks"),
    world: (await getMeta("world")) ?? null, issues: (await getMeta("issues_ongoing")) ?? null };
  await q("insert or replace into snapshots (k,data,created_at) values ('test',?,?)", [JSON.stringify(snap), mx.now]);
  await setMeta("test_mode", "1");
  return { snap, n: cs.length };
}

// ใช้ rate_history เป็นบัญชีรายการเปลี่ยนแปลงแบบต่อเนื่อง: ค่า currencies.rate ต้องเท่ากับ
// snapshot ล่าสุดของรหัสนั้นเสมอ ห้าม fallback ไป initial/default rate เมื่อไม่มีรายการ
export async function reconcileRates() {
  return await economy.reconcileEconomicState();
}

export async function handle(i, say, deps) {
  const n = i.commandName, sub = i.options.getSubcommand(false), isAdmin = !!i.memberPermissions?.has(ADMIN), uid = i.user.id;

  if (n === "channels") {
    if (!isAdmin) return say("คำสั่งนี้ใช้ได้เฉพาะผู้ดูแลระบบ");
    if (sub === "set") {
      const key = i.options.getString("route"), ch = i.options.getChannel("channel");
      if (!ch || ch.guildId !== i.guildId) return say("กรุณาเลือกช่องที่อยู่ใน Server นี้เท่านั้น");
      await q("insert into guild_channel_routes (guild_id,route_key,channel_id,updated_by,updated_at) values (?,?,?, ?,datetime('now')) on conflict(guild_id,route_key) do update set channel_id=excluded.channel_id,updated_by=excluded.updated_by,updated_at=datetime('now')", [i.guildId, key, ch.id, uid]);
      await routeMessage("logs", { content: `ผู้ดูแล ${uid} กำหนดช่อง ${ROUTES.find(x => x.key === key)?.name || key} เป็น <#${ch.id}>` });
      return say(`กำหนดช่อง ${ROUTES.find(x => x.key === key)?.name || key} เป็น <#${ch.id}> เรียบร้อยแล้ว`);
    }
    if (sub === "clear") {
      const key = i.options.getString("route");
      await q("delete from guild_channel_routes where guild_id=? and route_key=?", [i.guildId, key]);
      return say(`ยกเลิกการผูกช่อง ${ROUTES.find(x => x.key === key)?.name || key} แล้ว`);
    }
    if (sub === "list") {
      const rs = await q("select route_key,channel_id,updated_by,updated_at from guild_channel_routes where guild_id=? order by route_key", [i.guildId]);
      const lines = rs.map(x => `${ROUTES.find(r => r.key === x.route_key)?.name || x.route_key} · <#${x.channel_id}>${x.updated_by === "auto" ? " · เชื่อมอัตโนมัติ" : ""}`);
      return say({ embeds: [new EmbedBuilder().setColor(COL.blue).setTitle("ช่อง Discord ที่เชื่อมต่อกับระบบ AWB")
        .setDescription(lines.join("\n").slice(0, 3900) || "ยังไม่มีการผูกช่อง ระบบจะพยายามตรวจจับชื่อช่องอีกครั้งเมื่อบอทเริ่มทำงาน")
        .setFooter(foot()).setTimestamp()] });
    }
    if (sub === "test") {
      const key = i.options.getString("route"), label = ROUTES.find(x => x.key === key)?.name || key;
      const ok = await routeMessage(key, { embeds: [new EmbedBuilder().setColor(COL.up).setTitle("ทดสอบช่อง AWB สำเร็จ")
        .setDescription(`ช่องนี้เชื่อมต่อกับหมวด **${label}** แล้ว`).setFooter(foot()).setTimestamp()] });
      return say(ok ? `ส่งข้อความทดสอบไปยังช่อง ${label} แล้ว` : `ส่งไม่สำเร็จ กรุณาตรวจสอบการผูกช่องและสิทธิ์ View Channel / Send Messages / Embed Links`);
    }
  }

  if (n === "reconcile") {
    if (!isAdmin) return say("คำสั่งนี้ใช้ได้เฉพาะผู้ดูแลระบบ");
    const result = await reconcileRates();
    if (result.corrected || result.recoveredUnlogged) await deps.refreshMarket?.();
    await routeMessage("logs", { content: `ผู้ดูแล ${uid} เรียกตรวจสอบบัญชีเศรษฐกิจ: ตรวจ ${result.checked} สกุล · ปรับ ${result.corrected} สกุล · กู้รายการ ${result.recoveredUnlogged} · shock คงค้าง ${result.activeShocks}/${result.totalShocks}` });
    return say({ embeds: [new EmbedBuilder().setColor(COL.blue).setTitle("ตรวจสอบและปรับยอดบัญชีอัตราแลกเปลี่ยน")
      .setDescription(`ตรวจสอบสกุลเงินโรลเพลย์และสกุลเงินรวมทั้งหมด **${result.checked}** สกุล\nปรับอัตราที่ไม่ตรงกับรายการล่าสุดในประวัติ **${result.corrected}** สกุล\nไม่มีประวัติยืนยัน **${result.missingHistory}** สกุล (คงค่าปัจจุบันไว้ ไม่เดาค่าเริ่มต้น)\n\nประมวลผลประวัติ ${result.historyRowsRead} รายการ · ใช้ผลวิเคราะห์เป็นฐานสำรอง ${result.analysisAnchors || 0} สกุล · กู้คืนการเปลี่ยนแปลงที่ไม่มี snapshot ${result.recoveredUnlogged} รายการ · สร้างแรงกระทบจากเหตุการณ์ AWB ${result.eventsBackfilled} รายการ · จากผลวิเคราะห์ ${result.analysesBackfilled} รายการ\nแรงกระทบที่ยังทำงาน ${result.activeShocks}/${result.totalShocks} รายการ\n\nการซ่อมนี้ไม่เรียก AI ซ้ำ ไม่หักผลกระทบเดิมซ้ำ ไม่ลบประวัติ และไม่คืนค่าเงินสู่ค่าเริ่มต้น`)
      .setFooter(foot()).setTimestamp()] });
  }

  if (n === "reanalyze") {
    if (!isAdmin) return say("คำสั่งนี้ใช้ได้เฉพาะผู้ดูแลระบบ");
    const started = await deps.startFullHistoryReview?.(uid, i.guildId);
    if (!started?.job) return say("ไม่สามารถเริ่มงานวิเคราะห์ย้อนหลังได้ กรุณาตรวจสอบการเชื่อมต่อฐานข้อมูลและช่องที่ติดตาม");
    const job = started.job;
    const title = started.resumed ? "ดำเนินการวิเคราะห์ย้อนหลังต่อจากเดิม" : started.existing ? "มีงานวิเคราะห์ย้อนหลังทำงานอยู่แล้ว" : "เริ่มวิเคราะห์ย้อนหลังทั้งระบบแล้ว";
    return say({ embeds: [new EmbedBuilder().setColor(COL.blue).setTitle(title)
      .setDescription(`งานหมายเลข **${job.id}**

AI จะไล่อ่านข้อความตั้งแต่เก่าสุดที่ Discord ยังอนุญาตให้บอตเข้าถึงได้ในทุกห้อง/หมวดหมู่ที่ตั้งค่า `/watch` ไว้ รวมถึงกระทู้ที่อ่านได้ แล้ววิเคราะห์เรียงตามเวลาเป็นรายงานเดียว ไม่จำกัดเฉพาะรอบล่าสุด

**ขอบเขต:** ทุกข้อความในห้องที่ติดตาม พร้อมเหตุการณ์ นโยบาย ปฏิกิริยา และบัญชีประวัติเศรษฐกิจของระบบ
**ข้อจำกัด:** กู้คืนข้อความที่ถูกลบ ช่องที่ไม่ได้ตั้ง watch หรือข้อมูลที่ Discord ไม่อนุญาตให้บอตอ่านไม่ได้; บอตทั่วไปเป็นไปตามค่า READ_BOTS
**ความปลอดภัย:** อ่านและวิเคราะห์ย้อนหลังเท่านั้น ไม่ปรับค่าเงินและไม่ replay ผลทางการเงินเดิม

ตรวจความคืบหน้าด้วย `/reanalyze-status``).setFooter(foot()).setTimestamp()] });
  }

  if (n === "reanalyze-status") {
    if (!isAdmin) return say("คำสั่งนี้ใช้ได้เฉพาะผู้ดูแลระบบ");
    const status = await deps.getFullHistoryReviewStatus?.();
    if (!status) return say("ยังไม่มีประวัติการวิเคราะห์ย้อนหลัง ใช้ /reanalyze เพื่อเริ่มงาน");
    const phaseName = ({ scanning: "กำลังรวบรวมประวัติ Discord", analyzing: "AI กำลังอ่านและวิเคราะห์ข้อความตามลำดับเวลา", finalizing: "กำลังสังเคราะห์ภาพรวมทั้งระบบ", completed: "เสร็จสมบูรณ์" })[status.phase] || status.phase;
    const progress = status.phase === "scanning"
      ? `${Number(status.channelState?.done) || 0}/${Number(status.channelState?.total) || 0} ห้อง`
      : `${Number(status.analyzed_messages) || 0}/${Number(status.messages_total) || 0} ข้อความ`;
    const desc = `งานหมายเลข **${status.id}** · สถานะ **${status.status}**
ขั้นตอน: ${phaseName}
ความคืบหน้า: **${progress}**
ห้องที่อ่านไม่ได้: **${Number(status.channels_failed) || 0}**
ชุดข้อมูลที่ AI วิเคราะห์แล้ว: **${status.chunks}**
ช่วงประวัติที่เก็บได้: ${status.archive?.oldest || "-"} ถึง ${status.archive?.newest || "-"}${status.error ? `

ข้อผิดพลาด: ${String(status.error).slice(0, 700)}` : ""}`;
    const embeds = [new EmbedBuilder().setColor(status.status === "done" ? COL.up : status.status === "paused" ? COL.gold : COL.blue)
      .setTitle("สถานะการวิเคราะห์ย้อนหลังทั้งระบบ").setDescription(desc).setFooter(foot()).setTimestamp()];
    const files = status.status === "done" && status.final_report
      ? [new AttachmentBuilder(Buffer.from(status.final_report, "utf8"), { name: `RP-BANK-history-review-${status.id}.md` })] : [];
    return say({ embeds, files });
  }

  if (n === "reanalyze-impact") {
    if (!isAdmin) return say("คำสั่งนี้ใช้ได้เฉพาะผู้ดูแลระบบ");
    const since = i.options.getString("since") || undefined;
    const currency = i.options.getString("currency") || undefined;
    const dryRun = i.options.getBoolean("dry_run") !== false; // default true = preview
    await say(`กำลังย้อนวิเคราะห์${dryRun ? " (แบบแสดงตัวอย่าง ไม่ปรับจริง)" : ""}${since ? ` ตั้งแต่ ${since}` : " ทั้งหมด"}${currency ? ` · ${currency}` : ""} …`);
    const result = await reanalyzeHistory(q, { since, currency, dryRun });
    if (result.applied) await deps.refreshMarket?.();
    const corrLines = Object.keys(result.corrections).length
      ? Object.entries(result.corrections).map(([c, p]) => `**${c}** · ${p >= 0 ? "+" : ""}${p.toFixed(2)}%`).join("\n")
      : "ไม่พบความแตกต่างที่มีนัยสำคัญ (นโยบายเก่าได้รับผลกระทบครบถ้วนอยู่แล้ว หรือไม่มีปัจจัยนโยบายในช่วงนั้น)";
    await routeMessage("logs", { content: `ผู้ดูแล ${uid} เรียก /reanalyze: สแกน ${result.scannedRuns} รอบ / ${result.scannedLogs} รายการ (มีนโยบาย ${result.policyLogs || 0}) · แก้ไข ${Object.keys(result.corrections).length} สกุล · ${result.applied ? "ปรับจริงแล้ว (แบบค่อยเป็นค่อยไป)" : "dry-run"}` });
    return say({ embeds: [new EmbedBuilder().setColor(dryRun ? COL.gold : COL.up).setTitle(dryRun ? "ตัวอย่างปรับผลกระทบนโยบายเก่า (ยังไม่ปรับจริง)" : "ปรับผลกระทบนโยบายเก่าแล้ว (แบบค่อยเป็นค่อยไป)")
      .setDescription(`สแกนรอบวิเคราะห์ **${result.scannedRuns}** รอบ · รายการสกุลเงิน **${result.scannedLogs}** รายการ · พบรายการที่มีปัจจัยนโยบาย/ประกาศ **${result.policyLogs || 0}** รายการ\n\n**ค่าปรับสะสมที่คำนวณได้:**\n${corrLines}\n\n${result.applied ? "เฟสแรกถูกปรับทันที ส่วนที่เหลือถูกเก็บในคิวและจะปรับทีละเฟสทุกรอบวิเคราะห์ (restart ไม่หาย)" : dryRun ? "เรียกอีกครั้งด้วย `dry_run: false` เพื่อปรับจริง" : ""}\n\nคำสั่งนี้คำนวณจาก factors ใน analysis_log เท่านั้น ไม่ใช่การให้ AI อ่านข้อความย้อนหลังทั้งหมด ไม่ลบประวัติ และไม่หักผลซ้ำ`)
      .setFooter(foot()).setTimestamp()] });
  }

  if (n === "editcurrency") {
    const c = await loadMine(uid, i.options.getString("code"));
    if (!c) return say("ไม่พบสกุลเงินที่ต้องการแก้ไข (ท่านต้องเป็นผู้สร้างสกุลเงิน หรือระบุรหัสสกุลเงินที่ท่านเป็นเจ้าของ)");
    if (!EDITABLE.has(c.k)) return say("แก้ไขได้เฉพาะสกุลเงินในโลกโรลเพลย์และสกุลเงินรวม");
    if (c.owner_id !== uid && !isAdmin) return say("เฉพาะผู้สร้างสกุลเงินหรือผู้ดูแลระบบเท่านั้นที่สามารถแก้ไขข้อมูลนี้ได้");
    const nc = i.options.getString("new_code")?.toUpperCase(), name = i.options.getString("name")?.trim(), country = i.options.getString("country")?.trim();
    const ch = [];
    if (nc && nc !== c.code) {
      if (!/^[A-Z]{3}$/.test(nc) || RESERVED.has(nc)) return say("รหัสสกุลเงินต้องเป็นอักษรภาษาอังกฤษ 3 ตัว และไม่สามารถใช้รหัส USD หรือ XAU ได้");
      const [d1] = await q("select code from currencies where code=?", [nc]);
      const [d2] = await q("select code from contracts where code=? and status='pending' and payload is not null", [nc]);
      if (d1 || d2) return say("รหัสสกุลเงินนี้ถูกใช้งานแล้วหรือมีผู้ยื่นคำขออยู่");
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
      st.unshift(...["currencies", "rate_history", "analysis_log", "representatives", "contracts", "awb_events", "gold_state", "gold_log", "alerts", "edit_log", "currency_roles", "role_grants", "guild_currency_roles", "guild_role_grants", "event_remedy_log"].map(t => `update ${t} set code=${N} where code=${O};`),
        `update unions set code=${N} where code=${O};`, `update union_proposals set union_code=${N} where union_code=${O};`,
        `update union_members set union_code=${N} where union_code=${O};`, `update union_members set member_code=${N} where member_code=${O};`,
        `update meta set v=replace(v, ${sq('"' + c.code + '"')}, ${sq('"' + nc + '"')}) where k='issues_ongoing';`);
    }
    await q(st.join("\n"));
    queueSync(nc || c.code);                                // ชื่อยศตามชื่อสกุลเงินที่เปลี่ยน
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
    const c = await loadMine(uid, i.options.getString("code")), u = i.options.getUser("user");
    if (!c || !EDITABLE.has(c.k)) return say("ไม่พบสกุลเงินที่สามารถโอนได้");
    if (c.owner_id !== uid && !isAdmin) return say("เฉพาะเจ้าของสกุลเงินหรือผู้ดูแลระบบเท่านั้นที่สามารถโอนได้");
    if (u.bot || u.id === c.owner_id) return say("ไม่สามารถโอนให้บอทหรือเจ้าของเดิมได้");
    const [has] = await q("select code from currencies where owner_id=? and coalesce(kind,'rp')=?", [u.id, c.k]);
    if (has && c.k === "rp") return say(`<@${u.id}> มีสกุลเงิน ${has.code} อยู่แล้ว (1 บัญชีต่อ 1 สกุลเงินโรลเพลย์)`);
    deps.noteMember(u, i.options.getMember("user")?.displayName);
    await q([`update currencies set owner_id=${sq(u.id)} where code=${sq(c.code)};`,
      `update contracts set status='terminated' where code=${sq(c.code)} and status in ('pending','accepted');`,
      `delete from representatives where code=${sq(c.code)} and user_id=${sq(u.id)};`,
      `insert into edit_log (code,by_id,field,old_v,new_v) values (${sq(c.code)},${sq(uid)},'owner',${sq(c.owner_id || "")},${sq(u.id)});`].join("\n"));
    queueSync(c.code);                                      // ย้ายยศจากเจ้าของเดิมไปเจ้าของใหม่
    const r = await deps.sendContract(u.id, c.code, null);
    announce({ embeds: [new EmbedBuilder().setColor(COL.blue).setTitle(`โอนความเป็นเจ้าของ${kindTh(c.k)} · ${c.code}`)
      .setDescription(`${c.name} (${c.code}) โอนจาก ${c.owner_id ? `<@${c.owner_id}>` : "ระบบ"} ไปยัง <@${u.id}>`).setFooter(foot()).setTimestamp()] });
    return say(`โอนสกุลเงิน ${c.code} ให้ <@${u.id}> เรียบร้อยแล้ว ${r.sent ? "ระบบส่งสัญญาให้เจ้าของใหม่ทางข้อความส่วนตัวแล้ว" : "ไม่สามารถส่งสัญญาทางข้อความส่วนตัวได้ ให้เจ้าของใหม่ใช้คำสั่ง /mycurrency เพื่อยอมรับสัญญา"}`);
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
    const R = await resolveTargets(input, { all: ["rp", "union"], allow: ["rp", "union"], emptyMeansAll: true }), cs = R.rows;
    if (!cs.length) return say(problems(R) || "ไม่พบสกุลเงินที่สามารถรีเซ็ตได้ (รีเซ็ตได้เฉพาะสกุลเงินโรลเพลย์และสกุลเงินรวม)");
    if ((!input || cs.length > 5) && !i.options.getBoolean("confirm")) return say(`จะรีเซ็ต ${cs.length} สกุลเงิน กรุณาระบุ confirm เป็น true เพื่อยืนยัน`);
    const st = []; let done = 0;
    for (const c of cs) {
      const [f] = await q("select id,rate from rate_history where code=? order by id asc limit 1", [c.code]);
      if (!f || !(f.rate > 0)) continue;
      const C = sq(c.code);
      if (clear) st.push(`delete from rate_history where code=${C} and id>${f.id};`, `delete from analysis_log where code=${C};`, `delete from gold_log where code=${C};`, `update gold_state set premium=0 where code=${C};`);
      st.push(`update currencies set rate=${f.rate} where code=${C};`);
      if (!clear && Math.abs(f.rate - c.rate) > 1e-12) st.push(`insert into rate_history (code,rate,forecast,reason) values (${C},${f.rate},${f.rate},'ผู้ดูแลระบบรีเซ็ตอัตราเป็นค่าเริ่มต้น');`);
      done++;
    }
    await chunk(st);
    if (done) await deps.refreshMarket?.();
    return say(`รีเซ็ตอัตราเป็นค่าเริ่มต้นเมื่อสร้างสกุลเงินแล้ว ${done} สกุลเงิน${clear ? " (ลบประวัติหลังจุดเริ่มต้นแล้ว)" : " (เก็บประวัติเดิมไว้และบันทึกการรีเซ็ต)"}`);
  }

  if (n === "resetall") {
    if (i.options.getString("confirm_text") !== "RESET ALL") return say("ยกเลิก: ต้องพิมพ์ RESET ALL (ตัวพิมพ์ใหญ่ มีเว้นวรรค) ในช่อง confirm_text เพื่อยืนยัน การรีเซ็ตนี้ย้อนกลับไม่ได้");
    await deps.flush?.();                                  // เขียนข้อความที่ค้างในหน่วยความจำก่อน เพื่อไม่ให้ไหลเข้ามาหลังรีเซ็ต
    const cs = await q("select code from currencies where coalesce(kind,'rp') in ('rp','union')"), st = [];
    let restored = 0;
    for (const c of cs) {
      const [f] = await q("select id,rate from rate_history where code=? order by id asc limit 1", [c.code]);
      if (!f || !(f.rate > 0)) continue;
      st.push(`update currencies set rate=${f.rate} where code=${sq(c.code)};`, `delete from rate_history where code=${sq(c.code)} and id>${f.id};`);
      restored++;
    }
    st.push("delete from analysis_log;", "delete from event_remedy_log;", "delete from event_remedy_messages;", "delete from economic_shock_log;", "delete from economic_shocks;", "delete from analysis_runs;", "delete from awb_events;", "delete from gold_log;", "update gold_state set premium=0;",
      "delete from union_proposals;", "delete from snapshots;",
      "delete from meta where k in ('world','issues_ongoing','test_mode') or k like 'union\\_%\\_seen:%' escape '\\';");
    if (!i.options.getBoolean("keep_chat")) st.push("delete from events;", "delete from reactions;");
    else st.push("update events set analyzed=1;", "update reactions set analyzed=1;");      // เก็บไว้แต่ไม่ให้นำกลับมาวิเคราะห์
    // กันรอบวิเคราะห์รายวันของวันนี้ทำงานซ้ำทันทีหลังรีเซ็ต
    st.push(`insert or ignore into analysis_runs (key,kind,to_id,status) values (${sq("d:" + slotKey())},'daily',0,'done');`);
    await chunk(st);
    await deps.refreshMarket?.();
    return say({ embeds: [new EmbedBuilder().setColor(COL.up).setTitle("รีเซ็ตทั้งระบบเรียบร้อยแล้ว")
      .setDescription(`คืนอัตรา ${restored} สกุลเงิน เป็นค่าเริ่มต้นเมื่อสร้างสกุลเงิน และลบประวัติอัตราหลังจุดเริ่มต้น\nลบรอบวิเคราะห์ บันทึกการวิเคราะห์ สรุปสถานการณ์โลก ประเด็นค้าง เหตุการณ์ AWB ข้อเสนอสหภาพ และบันทึกราคาทองคำท้องถิ่น (ส่วนต่างราคาทองกลับเป็น 0)\n${i.options.getBoolean("keep_chat") ? "เก็บประวัติข้อความไว้ แต่ทำเครื่องหมายว่าวิเคราะห์แล้ว จะไม่ถูกนำมาคำนวณ" : "ลบประวัติข้อความและปฏิกิริยาทั้งหมด"}\n\nสิ่งที่ยังอยู่: สกุลเงิน เจ้าของ ผู้แทน สัญญา สมาชิกสหภาพ การแจ้งเตือนราคา ช่องที่ติดตาม และสกุลเงินจริง/ราคาทองโลก`).setFooter(foot())] });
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
    st.push(`delete from analysis_log where run_id>${snap.run};`, `delete from event_remedy_log where run_id>${snap.run};`,
      `delete from economic_shock_log where run_id>${snap.run};`, `delete from event_remedy_messages where run_id>${snap.run};`, `delete from economic_shocks where id>${snap.shock};`, `delete from analysis_runs where id>${snap.run};`,
      `delete from awb_events where id>${snap.awb};`, `delete from events where author='AWB EVENT' and id>${snap.ev};`,
      `update events set analyzed=0 where id>${snap.to_id};`, `update reactions set analyzed=0 where created_at>${sq(snap.started)};`,
      `delete from gold_log where created_at>${sq(row.created_at)};`);
    for (const x of snap.shocks || []) st.push(`update economic_shocks set intensity=${Number(x.intensity)},rounds_left=${Number(x.rounds_left)},active=${Number(x.active)},last_run_id=${x.last_run_id == null ? "null" : Number(x.last_run_id)},last_refresh_run_id=${x.last_refresh_run_id == null ? "null" : Number(x.last_refresh_run_id)},updated_at=datetime('now') where id=${Number(x.id)};`);
    for (const [code, p] of Object.entries(snap.gold || {})) st.push(`update gold_state set premium=${p} where code=${sq(code)};`);
    if (purge) st.push(`delete from events where id>${snap.ev};`, `delete from reactions where created_at>${sq(row.created_at)};`);
    if (snap.world != null) st.push(`insert or replace into meta (k,v) values ('world',${sq(snap.world)});`);
    if (snap.issues != null) st.push(`insert or replace into meta (k,v) values ('issues_ongoing',${sq(snap.issues)});`);
    await chunk(st);
    await deps.refreshMarket?.();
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

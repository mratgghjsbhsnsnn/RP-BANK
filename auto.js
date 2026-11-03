// RP-BANK automatic channel boards and scheduled publishing.
// Admin-only configuration; each route is maintained as one editable bot message.
import { SlashCommandBuilder, EmbedBuilder, ChannelType } from "discord.js";
import crypto from "node:crypto";
import { ctx, q, getMeta, setMeta, fmt, pct, sgn, dir, COL, foot, ADMIN, routeMessage, currentGuildId, withGuildContext, setDatabaseChangeHook } from "./lib.js";
import { ROUTES } from "./community.js";
import { autoSyncAll as syncAutoRoles } from "./roles.js";
import { checkAlerts as checkAutoAlerts } from "./admin.js";
import { groupAcceptedGlobalEvents } from "./global-event-library.js";
import { newsStories, formatNewsStories, formatWorldEvents, clip as newsClip } from "./news-format.js";

const routeChoices = ROUTES.map(r => ({ name: r.name, value: r.key }));
const routeMap = new Map(ROUTES.map(r => [r.key, r]));
const running = new Set();
const runKey = (guildId, routeKey) => `${guildId}:${routeKey}`;
const MAX_DESC = 3900;
// Cross-process fallback scans run four times daily, after the main two-hour analysis window.
export const AUTO_SYNC_CRON = "30 0,6,12,18 * * *";
export const AUTO_SYNC_TIMEZONE = "Asia/Bangkok";
export const AUTO_SYNC_SCHEDULE_TEXT = "00:30, 06:30, 12:30 และ 18:30 น. (เวลาไทย)";
const clean = (v, n = 180) => String(v ?? "").replace(/@everyone|@here/g, "(mention ปิดไว้)").replace(/<@&?\d+>/g, "").slice(0, n);

// ตารางต้นทาง -> กระดานที่อ่านข้อมูลจากตารางนั้น ทุกเส้นทาง Auto ใช้กลไกเดียวกัน
// ตารางควบคุมของ Auto (guild_auto_posts) ไม่อยู่ใน mapping เพื่อป้องกันการรีเฟรชวนซ้ำ
const TABLE_ROUTE_DEPENDENCIES = {
  currencies: ["announcements", "rates", "market", "converter", "gold", "countries", "currencies", "unions", "admin"],
  rate_history: ["rates", "market", "history"],
  analysis_runs: ["announcements", "analysis", "economy_news", "logs"],
  analysis_log: ["analysis", "history", "logs"],
  economic_shocks: ["world"],
  economic_shock_log: ["world", "logs"],
  awb_events: ["economic_events"],
  gold_state: ["gold"],
  gold_log: ["gold"],
  unions: ["unions"],
  union_members: ["unions"],
  bank_requests: ["applications"],
  support_tickets: ["support"],
  feedback_entries: ["feedback"],
  edit_log: ["logs"],
  snapshots: ["testing"],
  meta: ["world", "testing", "admin"],
  guild_channel_routes: ["admin"],
  watch_channels: ["admin"],
};
const ROLE_SOURCE_TABLES = new Set(["currencies", "representatives", "union_members", "unions"]);
const pendingLiveRoutes = new Set();
let liveRefreshTimer = null;
let liveRefreshRunning = false;
let roleRefreshTimer = null;
let priceAlertTimer = null;
let roleSourceFingerprint = null;
let roleFingerprintRunning = false;
let roleFingerprintPending = false;
let alertSourceFingerprint = null;
let alertFingerprintRunning = false;
let alertFingerprintPending = false;
let autoConfigFingerprint = null;
let autoProbeCursor = 0;
let autoTickRunning = false;
let lastAutoProbeAt = 0;
let lastAutoServicesCheckAt = 0;
const AUTO_PROBE_BATCH = 80;
// Local D1 writes still trigger immediate refresh via setDatabaseChangeHook.
// Cross-process fallback checks run only four times per day to conserve D1 row reads.
const AUTO_PROBE_INTERVAL_MS = 6 * 60 * 60_000;
const AUTO_SERVICES_CHECK_INTERVAL_MS = 6 * 60 * 60_000;

function queueLiveRefresh(routeKeys, delay = 350) {
  for (const key of routeKeys || []) if (routeMap.has(key)) pendingLiveRoutes.add(key);
  if (!pendingLiveRoutes.size || liveRefreshRunning) return;
  if (liveRefreshTimer) clearTimeout(liveRefreshTimer);
  liveRefreshTimer = setTimeout(flushLiveRefresh, delay);
  liveRefreshTimer.unref?.();
}

async function flushLiveRefresh() {
  if (liveRefreshRunning) return;
  liveRefreshRunning = true;
  liveRefreshTimer = null;
  try {
    while (pendingLiveRoutes.size) {
      const keys = [...pendingLiveRoutes];
      pendingLiveRoutes.clear();
      const result = await publishLiveRoutes(keys);
      if (result.busy?.length) {
        for (const key of result.busy) pendingLiveRoutes.add(key);
        break; // retry after this worker releases its lock; do not spin while a publish is in flight
      }
    }
  } catch (error) {
    console.error("automatic database refresh:", error?.message || error);
  } finally {
    liveRefreshRunning = false;
    if (pendingLiveRoutes.size) queueLiveRefresh([], 500);
  }
}

async function getRoleSourceFingerprint() {
  const [currencies, representatives, members, rolesEnabled, nicknameFlag] = await Promise.all([
    q("select code,name,country,owner_id,coalesce(kind,'rp') as kind from currencies where coalesce(kind,'rp') in ('rp','union') order by code"),
    q("select code,user_id from representatives order by code,user_id"),
    q("select union_code,user_id,status from union_members order by union_code,user_id"),
    getMeta("roles_auto"),
    getMeta("roles_nickname"),
  ]);
  return crypto.createHash("sha256").update(JSON.stringify({ currencies, representatives, members, rolesEnabled: rolesEnabled !== "0", nicknames: nicknameFlag !== "0" })).digest("hex");
}

async function refreshRolesIfChanged() {
  if (roleFingerprintRunning) { roleFingerprintPending = true; return; }
  roleFingerprintRunning = true;
  try {
    do {
      roleFingerprintPending = false;
      const fingerprint = await getRoleSourceFingerprint();
      const changed = roleSourceFingerprint === null || roleSourceFingerprint !== fingerprint;
      roleSourceFingerprint = fingerprint;
      // Reconcile once on the first check, then only when membership/ownership/name/kind data changes.
      // Rate-only updates do not change this fingerprint and never trigger a full role sync.
      if (changed && (await getMeta("roles_auto")) !== "0") await syncAutoRoles();
    } while (roleFingerprintPending);
  } catch (error) { console.error("automatic role refresh:", error?.message || error); }
  finally { roleFingerprintRunning = false; if (roleFingerprintPending) scheduleRoleRefresh(); }
}

async function getAlertSourceFingerprint() {
  const rows = await q(`select a.id,a.user_id,a.code,a.dir,a.target,a.fired_at,c.rate
    from alerts a left join currencies c on c.code=a.code where a.fired_at is null order by a.id`);
  return crypto.createHash("sha256").update(JSON.stringify(rows)).digest("hex");
}

async function refreshPriceAlertsIfChanged(force = false) {
  if (alertFingerprintRunning) { alertFingerprintPending = alertFingerprintPending || force; return; }
  alertFingerprintRunning = true;
  try {
    do {
      const runCheck = force || alertFingerprintPending || alertSourceFingerprint === null;
      force = false;
      alertFingerprintPending = false;
      const fingerprint = await getAlertSourceFingerprint();
      const changed = alertSourceFingerprint !== null && alertSourceFingerprint !== fingerprint;
      alertSourceFingerprint = fingerprint;
      if ((runCheck || changed)) await checkAutoAlerts();
      // checkAlerts may mark alerts as fired; save the post-check fingerprint to avoid a redundant run.
      alertSourceFingerprint = await getAlertSourceFingerprint();
    } while (alertFingerprintPending);
  } catch (error) { console.error("automatic price alerts:", error?.message || error); }
  finally { alertFingerprintRunning = false; if (alertFingerprintPending) schedulePriceAlertCheck(); }
}

async function refreshAutoConfigIfChanged() {
  const [rows, globalEnabled] = await Promise.all([
    q(`select guild_id,route_key,enabled,channel_id,interval_minutes,layout,delivery
      from guild_auto_posts order by guild_id,route_key`),
    getMeta("auto_global"),
  ]);
  const fingerprint = crypto.createHash("sha256").update(JSON.stringify({ rows, globalEnabled: globalEnabled !== "0" })).digest("hex");
  const changed = autoConfigFingerprint !== null && autoConfigFingerprint !== fingerprint;
  autoConfigFingerprint = fingerprint;
  // A changed route setting (channel, layout, delivery, enabled state, interval) can affect any board.
  if (changed) queueLiveRefresh(ROUTES.map(route => route.key));
}

async function tickAutoServices() {
  // These services have their own switches and must keep running even when /auto global is off.
  // Local writes are event-driven; external changes are checked only at the four daily slots.
  const now = Date.now();
  if (now - lastAutoServicesCheckAt < AUTO_SERVICES_CHECK_INTERVAL_MS) return;
  lastAutoServicesCheckAt = now;
  await refreshRolesIfChanged();
  await Promise.all([refreshPriceAlertsIfChanged(), refreshAutoConfigIfChanged()]);
}

function scheduleRoleRefresh() {
  if (roleRefreshTimer) clearTimeout(roleRefreshTimer);
  roleRefreshTimer = setTimeout(() => {
    roleRefreshTimer = null;
    refreshRolesIfChanged();
  }, 1200);
  roleRefreshTimer.unref?.();
}

function schedulePriceAlertCheck() {
  if (priceAlertTimer) clearTimeout(priceAlertTimer);
  priceAlertTimer = setTimeout(() => {
    priceAlertTimer = null;
    refreshPriceAlertsIfChanged(true);
  }, 500);
  priceAlertTimer.unref?.();
}

setDatabaseChangeHook(tables => {
  const routes = new Set();
  let shouldSyncRoles = false;
  let shouldCheckPriceAlerts = false;
  for (const table of tables || []) {
    for (const route of TABLE_ROUTE_DEPENDENCIES[table] || []) routes.add(route);
    if (ROLE_SOURCE_TABLES.has(table)) shouldSyncRoles = true;
    if (table === "currencies" || table === "rate_history" || table === "alerts") shouldCheckPriceAlerts = true;
  }
  if (routes.size) queueLiveRefresh(routes);
  if (shouldSyncRoles) scheduleRoleRefresh();
  if (shouldCheckPriceAlerts) schedulePriceAlertCheck();
});
const safeJSON = (v, fallback = null) => { try { return JSON.parse(v || ""); } catch { return fallback; } };
const dateText = v => v ? String(v).replace("T", " ").slice(0, 16) : "-";
const num = v => Number.isFinite(Number(v)) ? Number(v) : 0;
const publicReason = v => String(v || "").replace(/(?:\s*[·|]\s*)?ผลกระทบตกค้างจากเหตุการณ์ก่อนหน้า[^\n]*/g, "").trim();

export const commands = [
  new SlashCommandBuilder().setName("news").setDescription("อ่านข่าวเศรษฐกิจและประเด็นล่าสุด"),
  new SlashCommandBuilder().setName("history").setDescription("ดูประวัติตลาดและการเปลี่ยนแปลงอัตราแลกเปลี่ยน")
    .addStringOption(o => o.setName("code").setDescription("รหัสสกุลเงิน (เว้นว่าง = ทั้งตลาด)").setMaxLength(8))
    .addIntegerOption(o => o.setName("limit").setDescription("จำนวนรายการ 5–20 (ค่าเริ่มต้น 12)").setMinValue(5).setMaxValue(20)),
  new SlashCommandBuilder().setName("broadcast").setDescription("เผยแพร่ประกาศหรือข้อความทางการไปยังช่องที่เลือก (ผู้ดูแลระบบ)").setDefaultMemberPermissions(ADMIN)
    .addStringOption(o => o.setName("route").setDescription("ช่องปลายทางที่ผูกไว้").setRequired(true).addChoices(...routeChoices))
    .addStringOption(o => o.setName("title").setDescription("หัวข้อประกาศ").setRequired(true).setMaxLength(180))
    .addStringOption(o => o.setName("message").setDescription("เนื้อหาประกาศ").setRequired(true).setMaxLength(1800)),
  new SlashCommandBuilder().setName("auto").setDescription("ตั้งค่ากระดานและการแจ้งข้อมูลอัตโนมัติของทุกช่อง (ผู้ดูแลระบบ)").setDefaultMemberPermissions(ADMIN)
    .addSubcommand(s => s.setName("configure").setDescription("ตั้งค่าการอัปเดตอัตโนมัติของช่องที่เลือก")
      .addStringOption(o => o.setName("route").setDescription("เลือกช่องตามหมวดธนาคาร").setRequired(true).addChoices(...routeChoices))
      .addBooleanOption(o => o.setName("enabled").setDescription("เปิดหรือปิดการอัปเดตอัตโนมัติ").setRequired(true))
      .addIntegerOption(o => o.setName("interval").setDescription("ช่วงตรวจยืนยันข้อความกระดานเดิมเป็นนาที (ข้อมูลซิงก์วันละ 4 เวลา)").setMinValue(5).setMaxValue(10080))
      .addChannelOption(o => o.setName("channel").setDescription("ช่องปลายทาง (ไม่ระบุ = ใช้ช่องที่ผูกกับหมวดนี้)").addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
      .addStringOption(o => o.setName("layout").setDescription("รูปแบบกระดาน").addChoices({ name: "สรุปย่อ", value: "compact" }, { name: "รายละเอียด", value: "detailed" }))
      .addStringOption(o => o.setName("delivery").setDescription("รูปแบบการส่ง").addChoices({ name: "กระดานเดิม (แก้ไขข้อความเดิม)", value: "board" }, { name: "แจ้งเตือน (ส่งเมื่อข้อมูลเปลี่ยน)", value: "alert" })))
    .addSubcommand(s => s.setName("preset").setDescription("ติดตั้งค่าความถี่แนะนำให้ทุกช่องที่ผูกไว้ในครั้งเดียว")
      .addStringOption(o => o.setName("profile").setDescription("รูปแบบการตรวจยืนยันข้อความเดิม (รอบซิงก์ข้อมูลคงที่วันละ 4 เวลา)").setRequired(true).addChoices({ name: "สมดุล", value: "balanced" }, { name: "ตรวจยืนยันถี่", value: "live" }, { name: "ประหยัด API Discord", value: "quiet" }))
      .addBooleanOption(o => o.setName("enabled").setDescription("เปิดหรือปิดกระดานทั้งหมดที่ติดตั้งด้วย preset").setRequired(true)))
    .addSubcommand(s => s.setName("status").setDescription("ดูสถานะระบบอัตโนมัติทั้งหมดหรือเฉพาะช่อง")
      .addStringOption(o => o.setName("route").setDescription("หมวดที่ต้องการตรวจสอบ").addChoices(...routeChoices)))
    .addSubcommand(s => s.setName("run").setDescription("สั่งอัปเดตกระดานของช่องทันที")
      .addStringOption(o => o.setName("route").setDescription("หมวดที่ต้องการอัปเดต").setRequired(true).addChoices(...routeChoices)))
    .addSubcommand(s => s.setName("pause").setDescription("หยุดการอัปเดตอัตโนมัติของช่อง")
      .addStringOption(o => o.setName("route").setDescription("หมวดที่ต้องการหยุด").setRequired(true).addChoices(...routeChoices)))
    .addSubcommand(s => s.setName("resume").setDescription("เปิดการอัปเดตอัตโนมัติของช่องอีกครั้ง")
      .addStringOption(o => o.setName("route").setDescription("หมวดที่ต้องการเปิด").setRequired(true).addChoices(...routeChoices)))
    .addSubcommand(s => s.setName("remove").setDescription("ยกเลิกการตั้งค่าอัตโนมัติของช่อง โดยไม่ลบข้อความเดิม")
      .addStringOption(o => o.setName("route").setDescription("หมวดที่ต้องการยกเลิก").setRequired(true).addChoices(...routeChoices)))
    .addSubcommand(s => s.setName("global").setDescription("เปิดหรือปิดตัวประมวลผลอัตโนมัติทั้งธนาคาร")
      .addBooleanOption(o => o.setName("enabled").setDescription("เปิดหรือปิดระบบอัตโนมัติทั้งหมด").setRequired(true)))
    .addSubcommand(s => s.setName("clear").setDescription("ลบเฉพาะกระดานอัตโนมัติที่บอทสร้างในช่องนั้น")
      .addStringOption(o => o.setName("route").setDescription("หมวดที่ต้องการลบกระดาน").setRequired(true).addChoices(...routeChoices)))
].map(c => c.setDMPermission(false));

function baseEmbed(title, description, color = COL.blue) {
  return new EmbedBuilder().setColor(color).setTitle(title).setDescription(String(description || "ไม่มีข้อมูล").slice(0, MAX_DESC))
    .setFooter({ text: "RP-BANK · กระดานข้อมูลอัตโนมัติ · ใช้คำสั่ง Slash เพื่อดูรายละเอียด" }).setTimestamp();
}

async function getMarketRows() {
  return q(`select c.code,c.name,c.country,c.rate,coalesce(c.kind,'rp') as kind,
    (select h.rate from rate_history h where h.code=c.code order by h.id desc limit 1 offset 1) as previous
    from currencies c where c.code<>'USD' and coalesce(c.kind,'rp')<>'gold' order by c.code limit 300`);
}
function pctChange(r) { return r.previous > 0 && r.rate > 0 ? pct(r.rate, r.previous) : 0; }

async function boardPayload(routeKey, layout = "detailed") {
  const routeName = routeMap.get(routeKey)?.name || routeKey;
  const compact = layout === "compact";
  const topN = compact ? 8 : 18;
  const titlePrefix = "RP-BANK";

  if (routeKey === "announcements") {
    const [r] = await q("select id,started_at,finished_at,status,n,failed from analysis_runs order by id desc limit 1");
    const [count] = await q("select count(*) as n from currencies where code<>'USD' and coalesce(kind,'rp')<>'gold'");
    return { embeds: [baseEmbed("ประกาศจากธนาคาร RP-BANK", `ประกาศสถานะระบบและรายงานทางการ\n\nรอบวิเคราะห์ล่าสุด: **${r?.id ?? "ยังไม่มี"}**\nสถานะ: **${r?.status || "รอเริ่มต้น"}**\nสกุลเงินในตลาด: **${num(count?.n)}**\nเริ่มรอบ: ${dateText(r?.started_at)}\nสิ้นสุดรอบ: ${dateText(r?.finished_at)}\n\nติดตามคำสั่งและประกาศเพิ่มเติมได้จากช่องนี้`, COL.blue)] };
  }
  if (routeKey === "manual") {
    const text = "**คู่มือเริ่มต้น**\n`/help` คู่มือคำสั่งทั้งหมด · `/rules` กฎของธนาคาร\n\n**ตลาดการเงิน**\n`/rate` อัตราแลกเปลี่ยน · `/market` ภาพรวมตลาด · `/convert` แปลงเงิน · `/gold` ราคาทองคำ\n\n**เศรษฐกิจ**\n`/world` สถานการณ์โลก · `/events` เหตุการณ์ · `/situation` ส่งรายงานสถานการณ์\n\n**ประเทศและสหภาพ**\n`/registry country|currency|union` ทะเบียน · `/union` จัดการสหภาพ\n\n**บริการสมาชิก**\n`/request submit` ยื่นคำร้อง · `/support open` แจ้งปัญหา · `/feedback send` เสนอแนะ\n\n**เจ้าของสกุลเงิน**\n`/mycurrency` ข้อมูลของตน · `/editcurrency` แก้ข้อมูล · `/transfer` โอนเจ้าของ · `/alert` แจ้งเตือนราคา";
    return { embeds: [baseEmbed("คู่มือการใช้งานธนาคาร", text)] };
  }
  if (routeKey === "rules") {
    const text = "1. RP-BANK เป็นระบบจำลองเศรษฐกิจสำหรับโลกบทบาทสมมติ ไม่ใช่บริการทางการเงินจริง\n2. การเปลี่ยนแปลงอัตราแลกเปลี่ยนต้องมีข้อมูลประกอบและตรวจสอบย้อนหลังได้\n3. การแก้ไขวิกฤตควรระบุมาตรการ ผู้รับผิดชอบ ทรัพยากร และผลที่คาดหมายให้ชัดเจน\n4. ห้ามปลอมแปลงประกาศหรือแอบอ้างเป็นผู้ดูแลระบบ\n5. งดส่งข้อความซ้ำหรือดำเนินการที่รบกวนการใช้งานระบบ\n6. ใช้ `/request`, `/support` และ `/feedback` สำหรับติดต่อธนาคาร\n7. คำตัดสินของผู้ดูแลต้องมีบันทึกและเหตุผลประกอบ";
    return { embeds: [baseEmbed("กฎระเบียบธนาคาร RP-BANK", text, COL.gray)] };
  }
  if (routeKey === "rates" || routeKey === "market") {
    const rows = await getMarketRows();
    if (!rows.length) return { embeds: [baseEmbed(routeName, "ยังไม่มีข้อมูลสกุลเงินในทะเบียน")] };
    if (routeKey === "rates") {
      // กระดานอัตราแลกเปลี่ยนล้วน ๆ: รหัส ชื่อ และอัตราปัจจุบัน เรียงตามรหัส ไม่มีเหตุผล การวิเคราะห์ หรือการคาดการณ์
      const sortedRows = [...rows].sort((a, b) => String(a.code).localeCompare(String(b.code)));
      const lineOf = x => `**${x.code}** · ${newsClip(x.name || x.country || "", 30)} · ${x.rate > 0 ? `${fmt(x.rate)} USD` : "ไม่มีมูลค่า"}`;
      const budget = compact ? 1800 : 5000;
      const shown = []; let used = 0;
      for (const x of sortedRows) { const line = lineOf(x); if (used + line.length + 1 > budget) break; shown.push(line); used += line.length + 1; }
      const note = `แสดง ${shown.length} จาก ${rows.length} สกุลเงิน · อัตราต่อ 1 หน่วย อ้างอิง USD${shown.length < rows.length ? " · ดูสกุลอื่นด้วย /rate" : ""}`;
      const embeds = [];
      for (let k = 0; k < shown.length; k += 1) {
        const last = embeds.at(-1);
        if (last && last.desc.length + shown[k].length + 1 <= 3800) last.desc += `\n${shown[k]}`;
        else embeds.push({ desc: shown[k] });
      }
      return { embeds: embeds.map((e, n) => baseEmbed(n === 0 ? "อัตราแลกเปลี่ยนล่าสุด" : "อัตราแลกเปลี่ยนล่าสุด (ต่อ)", n === embeds.length - 1 ? `${e.desc}\n\n${note}` : e.desc, COL.blue)) };
    }
    const moved = rows.map(r => ({ ...r, change: pctChange(r) }));
    const fmtRow = x => `**${x.code}** · ${fmt(x.rate)} USD · ${dir(x.change)} ${sgn(x.change)}`;
    const gain = moved.filter(x => x.change > 0).sort((a, b) => b.change - a.change).slice(0, 5);
    const loss = moved.filter(x => x.change < 0).sort((a, b) => a.change - b.change).slice(0, 5);
    const highest = [...rows].sort((a, b) => b.rate - a.rate).slice(0, 5);
    const avg = moved.length ? moved.reduce((s, x) => s + x.change, 0) / moved.length : 0;
    const e = baseEmbed("ภาพรวมตลาดการเงิน", `สกุลเงินที่ติดตาม **${rows.length}** สกุล\nแข็งค่า ${moved.filter(x => x.change > 0).length} · อ่อนค่า ${moved.filter(x => x.change < 0).length} · ทรงตัว ${moved.filter(x => x.change === 0).length}\nการเปลี่ยนแปลงเฉลี่ยของตลาด ${sgn(avg)}`);
    e.addFields(
      { name: "แข็งค่ามากที่สุด", value: gain.map(fmtRow).join("\n") || "-", inline: true },
      { name: "อ่อนค่ามากที่สุด", value: loss.map(fmtRow).join("\n") || "-", inline: true },
      { name: "อัตราต่อหน่วยสูงสุด", value: highest.map(x => `**${x.code}** · ${fmt(x.rate)} USD`).join("\n") || "-" }
    );
    return { embeds: [e] };
  }
  if (routeKey === "analysis") {
    const [r] = await q("select id,finished_at,n from analysis_runs where status='done' and coalesce(n,0)>0 order by id desc limit 1");
    if (!r) return { embeds: [baseEmbed("บทวิเคราะห์ตลาดรอบล่าสุด", "ยังไม่มีรอบวิเคราะห์ที่เปลี่ยนอัตราแลกเปลี่ยน", COL.blue)] };
    const rows = await q(`select code,old_rate,new_rate,reason from analysis_log where run_id=?
      order by abs(new_rate-old_rate)/case when old_rate>0 then old_rate else 1 end desc limit ?`, [r.id, compact ? 5 : 8]);
    const body = rows.map(x => { const p = x.old_rate > 0 ? pct(x.new_rate, x.old_rate) : 0; return `**${x.code}** · ${dir(p)} ${sgn(p)}\n${clean(publicReason(x.reason), 220)}`; }).join("\n\n");
    return { embeds: [baseEmbed(`บทวิเคราะห์ตลาดรอบล่าสุด · รอบ ${r.id}`, `${body || "ไม่มีรายละเอียด"}\n\nอัปเดต ${dateText(r.finished_at)} · เปลี่ยนแปลง ${num(r.n)} สกุลเงิน`, COL.blue)] };
  }
  if (routeKey === "converter") {
    const [c] = await q("select count(*) as n from currencies where rate>0");
    return { embeds: [baseEmbed("ศูนย์แปลงสกุลเงิน", `ใช้คำสั่ง **/convert** เพื่อคำนวณอัตราแลกเปลี่ยน\n\nตัวอย่าง: \`/convert amount:100 from:USD to:THB\`\n\nสกุลเงินที่มีอัตราใช้งานได้: **${num(c?.n)}** สกุล\nระบบใช้อัตราล่าสุดจากฐานข้อมูลกลางเดียวกับเว็บไซต์ RP-BANK`, COL.blue)] };
  }
  if (routeKey === "gold") {
    const [xau] = await q("select rate from currencies where code='XAU' limit 1");
    const [last] = await q("select world_usd,created_at from gold_log order by created_at desc,rowid desc limit 1");
    const [state] = await q("select count(*) as n,avg(premium) as p from gold_state");
    return { embeds: [baseEmbed("ราคาทองคำตลาดโลกและตลาดท้องถิ่น", `ราคาอ้างอิง XAU: **${xau?.rate > 0 ? `${fmt(xau.rate)} USD/ทรอยออนซ์` : "ยังไม่มีข้อมูล"}**\nราคาโลกที่บันทึก: **${last?.world_usd > 0 ? `${fmt(last.world_usd)} USD/ทรอยออนซ์` : "-"}**\nส่วนต่างท้องถิ่นเฉลี่ย: **${num(state?.p).toFixed(2)}%**\nสกุลเงินที่ติดตามส่วนต่าง: **${num(state?.n)}**\n\nใช้ \`/gold price\`, \`/gold market\` และ \`/gold history\` เพื่อดูรายละเอียด`, COL.gold)] };
  }
  if (routeKey === "history") {
    const rs = await q("select code,rate,reason,created_at from rate_history order by id desc limit ?", [topN]);
    return { embeds: [baseEmbed("ประวัติการเปลี่ยนแปลงตลาดล่าสุด", rs.map(x => `**${x.code}** · ${fmt(x.rate)} USD · ${dateText(x.created_at)}\n${clean(publicReason(x.reason), 100)}`).join("\n\n") || "ยังไม่มีประวัติ", COL.gray)] };
  }
  if (routeKey === "economy_news") {
    const [r] = await q("select id,issues,finished_at,status from analysis_runs where status='done' and coalesce(issues,'')<>'' and issues<>'[]' order by id desc limit 1");
    const stories = r ? newsStories(safeJSON(r.issues, []), compact ? 4 : 10) : [];
    const accepted = r ? await q("select id,code,title,body,impact,global_event_id from awb_events where status='accepted' and cross_effect_run_id=? order by id desc limit 5", [r.id]) : [];
    const worldEvents = formatWorldEvents(groupAcceptedGlobalEvents(accepted.map(x => ({
      source_event_id: x.id, global_event_id: x.global_event_id, source_code: x.code,
      title: x.title, detail: x.body, impact_already_applied_pct: x.impact
    }))), 5);
    const body = [formatNewsStories(stories), worldEvents].filter(Boolean).join("\n\n") || "ยังไม่มีข่าวใหม่";
    return { embeds: [baseEmbed("ข่าวสถานการณ์โลก", `${body}${r?.finished_at ? `\n\nอัปเดต ${dateText(r.finished_at)}` : ""}`, COL.gold)] };
  }
  if (routeKey === "world") {
    // The public world board must describe the latest completed round, never a
    // newer running/partial round whose AI summary has not been fully committed.
    const [completedWorld] = await q("select world from analysis_runs where status='done' and coalesce(world,'')<>'' order by id desc limit 1");
    const world = completedWorld?.world || await getMeta("world");
    const shocks = await q(`select s.code,s.title,s.kind,s.carry_pct,s.rounds_left
      from economic_shocks s left join analysis_runs r on r.id=coalesce(s.last_refresh_run_id,s.source_run_id)
      where s.active=1 and (r.id is null or r.status='done')
      order by abs(s.carry_pct) desc limit ?`, [compact ? 6 : 12]);
    const ongoing = [...new Set(shocks.map(x => clean(x.title, 110)).filter(Boolean))];
    const shockText = ongoing.map(t => `• ${t}`).join("\n");
    return { embeds: [baseEmbed("สถานการณ์โลก", `${clean(world || "ยังไม่มีบทสรุปสถานการณ์โลก", 1500)}\n\n**เหตุการณ์ที่ยังดำเนินอยู่**\n${shockText || "ไม่มีเหตุการณ์ที่ยังดำเนินอยู่"}`, COL.gold)] };
  }
  if (routeKey === "economic_events") {
    const rs = await q("select id,code,title,body,impact,status,created_at,global_event_id from awb_events order by id desc limit ?", [compact ? 6 : 12]);
    const groups = new Map();
    for (const x of rs) {
      const key = x.global_event_id ? `global:${x.global_event_id}` : `legacy:${x.id}`;
      if (!groups.has(key)) groups.set(key, { id: x.global_event_id || null, title: x.title, body: x.body, created_at: x.created_at, rows: [] });
      groups.get(key).rows.push(x);
    }
    const lines = [...groups.values()].map(group => {
      const sources = group.rows.map(x => `${x.code} ${sgn(x.impact)} · ${clean(x.status, 24)}`).join(", ");
      return `**🌐 #${group.id || "เดิม"} · ${clean(group.title, 100)}**\n${clean(group.body, 180)}\n${sources} · ${dateText(group.created_at)}`;
    }).join("\n\n");
    return { embeds: [baseEmbed("เหตุการณ์ทางเศรษฐกิจ", lines || "ยังไม่มีเหตุการณ์", COL.gold)] };
  }
  if (routeKey === "countries") {
    const rs = await q("select country,count(*) as n,group_concat(code, ', ') as codes from currencies where country is not null and country<>'' and coalesce(kind,'rp') in ('rp','union') group by country order by country limit ?", [compact ? 15 : 30]);
    return { embeds: [baseEmbed("ทะเบียนประเทศ", rs.map(x => `**${clean(x.country, 90)}** · ${num(x.n)} สกุลเงิน\n${clean(x.codes, 180)}`).join("\n\n") || "ยังไม่มีประเทศในทะเบียน")] };
  }
  if (routeKey === "currencies") {
    const rs = await q("select code,name,country,rate,coalesce(kind,'rp') as kind from currencies where code<>'USD' order by code limit ?", [compact ? 15 : 30]);
    return { embeds: [baseEmbed("ทะเบียนสกุลเงิน", rs.map(x => `**${x.code}** · ${clean(x.name, 70)}\nประเทศ ${clean(x.country || "-", 60)} · ${x.rate > 0 ? `${fmt(x.rate)} USD` : "สูญเสียมูลค่า"} · ${clean(x.kind, 20)}`).join("\n\n") || "ยังไม่มีสกุลเงินในทะเบียน")] };
  }
  if (routeKey === "unions") {
    const rs = await q(`select c.code,c.name,c.country,coalesce(u.utype,'union') as utype,
      (select count(*) from union_members m where m.union_code=c.code and m.status='active') as members
      from currencies c left join unions u on u.code=c.code where coalesce(c.kind,'rp')='union' order by c.code limit ?`, [compact ? 12 : 25]);
    return { embeds: [baseEmbed("ทะเบียนสหภาพและสกุลเงินร่วม", rs.map(x => `**${x.code} · ${clean(x.name, 80)}**\n${clean(x.country || x.utype, 80)} · สมาชิก ${num(x.members)} ประเทศ`).join("\n\n") || "ยังไม่มีสหภาพที่เปิดใช้งาน")] };
  }
  if (routeKey === "applications") {
    const rs = await q("select status,count(*) as n from bank_requests group by status order by status");
    const count = Object.fromEntries(rs.map(x => [x.status, num(x.n)]));
    return { embeds: [baseEmbed("ศูนย์คำร้องและข้อเสนอ", `จำนวนคำร้องแยกตามสถานะ\nรอพิจารณา **${count.pending || 0}** · อนุมัติ **${count.accepted || 0}** · ปฏิเสธ **${count.rejected || 0}**\n\nเพื่อคุ้มครองข้อมูลผู้ยื่น ระบบแสดงเฉพาะสถิติรวมในกระดานสาธารณะ ผู้ยื่นตรวจสอบรายละเอียดได้ด้วย \`/request mine\``)] };
  }
  if (routeKey === "community") {
    return { embeds: [baseEmbed("ชุมชน RP-BANK", "พื้นที่พูดคุยแลกเปลี่ยนข้อมูลเศรษฐกิจและบทบาทสมมติ\n\nโปรดแยกข้อมูล IC/OOC ให้ชัดเจน ไม่เผยแพร่ข้อมูลส่วนตัว และไม่ส่งสแปมหรือข้อความที่มุ่งชี้นำการวิเคราะห์\n\nหากต้องการแจ้งปัญหาใช้ `/support open` · ส่งแนวคิดใช้ `/feedback send`")] };
  }
  if (routeKey === "support") {
    const rs = await q("select status,count(*) as n from support_tickets group by status");
    const count = Object.fromEntries(rs.map(x => [x.status, num(x.n)]));
    return { embeds: [baseEmbed("ศูนย์สอบถามและแจ้งปัญหา", `เรื่องที่เปิดอยู่ **${count.open || 0}** · ปิดแล้ว **${count.closed || 0}**\n\nกระดานนี้แสดงเฉพาะสถิติ ไม่เปิดเผยชื่อผู้แจ้งหรือรายละเอียดปัญหา`, COL.gray)] };
  }
  if (routeKey === "feedback") {
    const rs = await q("select status,count(*) as n from feedback_entries group by status");
    const count = Object.fromEntries(rs.map(x => [x.status, num(x.n)]));
    return { embeds: [baseEmbed("ข้อเสนอแนะถึงธนาคาร", `ข้อเสนอแนะทั้งหมด **${Object.values(count).reduce((a,b)=>a+b,0)}** รายการ\nใหม่ **${count.new || 0}** · อยู่ระหว่างพิจารณา **${count.reviewing || 0}** · นำไปใช้ **${count.accepted || 0}**\n\nเนื้อหาข้อเสนอแนะจะไม่ถูกเผยแพร่ในกระดานสาธารณะ`, COL.gray)] };
  }
  if (routeKey === "admin") {
    const guildId = currentGuildId();
    const [a] = await q("select count(*) as n from guild_auto_posts where guild_id=? and enabled=1", [guildId]);
    const [r] = await q("select count(*) as n from guild_channel_routes where guild_id=?", [guildId]);
    const [c] = await q("select count(*) as n from currencies");
    return { embeds: [baseEmbed("ศูนย์บริหารระบบ RP-BANK", `หมวดที่ผูกช่องแล้ว **${num(r?.n)}/${ROUTES.length}**\nกระดานอัตโนมัติที่เปิด **${num(a?.n)}**\nรายการสกุลเงิน **${num(c?.n)}**\nระบบประมวลผลอัตโนมัติ: **${(await getMeta("auto_global")) === "0" ? "ปิด" : "เปิด"}\n\nคำสั่งตั้งค่า: \`/auto status\`, \`/auto configure\`, \`/auto run\`, \`/auto pause\`, \`/auto resume\``, COL.gray)] };
  }
  if (routeKey === "logs") {
    const [r] = await q("select id,kind,status,n,failed,started_at,finished_at from analysis_runs order by id desc limit 1");
    const edits = await q("select code,field,old_v,new_v,created_at from edit_log order by id desc limit 8");
    return { embeds: [baseEmbed("บันทึกระบบล่าสุด", `รอบวิเคราะห์ล่าสุด: **${r?.id ?? "-"}** · ${clean(r?.kind || "-", 20)} · ${clean(r?.status || "-", 20)}\nประมวลผล ${num(r?.n)} · ผิดพลาด ${num(r?.failed)}\nเริ่ม ${dateText(r?.started_at)} · เสร็จ ${dateText(r?.finished_at)}\n\n**การแก้ไขข้อมูลล่าสุด**\n${edits.map(x => `${x.code} · ${x.field}: ${clean(x.old_v, 35)} → ${clean(x.new_v, 35)} · ${dateText(x.created_at)}`).join("\n") || "ไม่มีประวัติแก้ไข"}`, COL.gray)] };
  }
  if (routeKey === "testing") {
    const [snap] = await q("select created_at from snapshots where k='test'");
    const [mode] = await q("select v from meta where k='test_mode'");
    return { embeds: [baseEmbed("สถานะศูนย์ทดสอบ", `โหมดทดสอบ: **${mode?.v === "1" ? "กำลังเปิดใช้งาน" : "ปิดใช้งาน"}**\nจุดบันทึกสถานะ: **${snap ? dateText(snap.created_at) : "ไม่มี"}**\n\nใช้ \`/test start\`, \`/test status\`, \`/test reset\` และ \`/test end\` โดยผู้ดูแลระบบเท่านั้น`, COL.gray)] };
  }
  return { embeds: [baseEmbed(titlePrefix + " · " + routeName, "หมวดนี้ยังไม่มีตัวสร้างกระดานอัตโนมัติ")] };
}

async function resolveChannel(guildId, routeKey, configuredId = null) {
  const id = configuredId || (await q("select channel_id from guild_channel_routes where guild_id=? and route_key=?", [guildId, routeKey]))[0]?.channel_id;
  if (!id) throw new Error(`ยังไม่ได้ผูกช่อง Discord สำหรับหมวด ${routeMap.get(routeKey)?.name || routeKey}; ใช้ /channels set ก่อน`);
  const ch = await ctx.bot?.channels?.fetch(id);
  if (!ch?.isTextBased?.() || !ch.send || ch.guildId !== guildId) throw new Error("ไม่พบช่องปลายทางใน Server นี้ หรือช่องนี้ไม่รองรับการส่งข้อความ");
  return ch;
}

async function publish(guildId, routeKey, { force = false, verifyBoard = false } = {}) {
  const key = runKey(guildId, routeKey);
  if (running.has(key)) return { ok: false, busy: true, reason: "กำลังอัปเดตช่องนี้อยู่" };
  running.add(key);
  try {
    const [cfg] = await q("select * from guild_auto_posts where guild_id=? and route_key=?", [guildId, routeKey]);
    const ch = await resolveChannel(guildId, routeKey, cfg?.channel_id || null);
    const payload = await boardPayload(routeKey, cfg?.layout || "detailed");
    payload.allowedMentions = { parse: [] };
    const delivery = cfg?.delivery === "alert" ? "alert" : "board";
    const fingerprintPayload = payload.embeds?.map(e => {
      const json = { ...(e.toJSON?.() || e) };
      delete json.timestamp;
      return json;
    }) || payload;
    const fingerprint = crypto.createHash("sha256").update(JSON.stringify(fingerprintPayload)).digest("hex");
    let msg = null;
    if (!force && cfg?.last_fingerprint === fingerprint) {
      if (delivery === "alert" || (delivery === "board" && !verifyBoard)) {
        await q("update guild_auto_posts set last_status='unchanged',last_error=null,updated_at=datetime('now') where guild_id=? and route_key=?", [guildId, routeKey]);
        return { ok: true, unchanged: true, channelId: ch.id };
      }
      if (delivery === "board" && verifyBoard && cfg?.message_id) {
        try { msg = await ch.messages.fetch(cfg.message_id); } catch { msg = null; }
        if (msg?.author?.id === ctx.bot?.user?.id) {
          await q("update guild_auto_posts set last_status='unchanged',last_error=null,updated_at=datetime('now') where guild_id=? and route_key=?", [guildId, routeKey]);
          return { ok: true, unchanged: true, channelId: ch.id };
        }
      }
    }
    if (delivery === "board" && cfg?.message_id && !msg) {
      try { msg = await ch.messages.fetch(cfg.message_id); } catch { msg = null; }
    }
    if (delivery === "board" && msg && msg.author?.id === ctx.bot?.user?.id) await msg.edit(payload);
    else msg = await ch.send(payload);
    await q(`insert into guild_auto_posts (guild_id,route_key,enabled,channel_id,interval_minutes,layout,delivery,last_fingerprint,message_id,last_sent_at,next_run_at,last_status,last_error,updated_at)
      values (?,?,?,?,?,?,?,?,?,datetime('now'),datetime('now','+' || ? || ' minutes'),'ok',null,datetime('now'))
      on conflict(guild_id,route_key) do update set channel_id=excluded.channel_id,layout=excluded.layout,delivery=excluded.delivery,last_fingerprint=excluded.last_fingerprint,message_id=excluded.message_id,last_sent_at=datetime('now'),last_status='ok',last_error=null,updated_at=datetime('now')`,
      [guildId, routeKey, cfg?.enabled ?? 0, ch.id, cfg?.interval_minutes ?? 60, cfg?.layout || "detailed", delivery, fingerprint, msg.id, cfg?.interval_minutes ?? 60]);
    return { ok: true, channelId: ch.id, messageId: msg.id };
  } catch (e) {
    await q("update guild_auto_posts set last_status='error',last_error=?,updated_at=datetime('now'),next_run_at=datetime('now','+5 minutes') where guild_id=? and route_key=?", [clean(e.message, 400), guildId, routeKey]).catch(() => {});
    return { ok: false, reason: e.message };
  } finally { running.delete(key); }
}

// Push market boards immediately after an actual rate mutation, without waiting for interval_minutes.
// board delivery edits the same message; alert delivery sends only when the fingerprint changed.
export async function publishLiveRoutes(routeKeys = ["rates", "market"], { verifyBoard = false } = {}) {
  try {
    if (!ctx.bot?.isReady?.() || (await getMeta("auto_global")) === "0") return { updated: 0, skipped: true, busy: [] };
    const keys = [...new Set(routeKeys || [])].filter(k => routeMap.has(k));
    if (!keys.length) return { updated: 0, skipped: false, busy: [] };
    const placeholders = keys.map(() => "?").join(",");
    const configs = await q(`select guild_id,route_key from guild_auto_posts where enabled=1 and route_key in (${placeholders}) order by guild_id,route_key`, keys);
    let updated = 0;
    const busy = [];
    for (const cfg of configs) {
      const result = await withGuildContext(cfg.guild_id, () => publish(cfg.guild_id, cfg.route_key, { verifyBoard }));
      if (result.ok && !result.unchanged) updated++;
      else if (result.busy) busy.push(cfg.route_key);
      else if (!result.ok) console.error(`[auto-live:${cfg.guild_id}:${cfg.route_key}]`, result.reason);
    }
    return { updated, skipped: false, busy: [...new Set(busy)] };
  } catch (error) {
    console.error("publishLiveRoutes:", error?.message || error);
    return { updated: 0, error: String(error?.message || error), busy: [] };
  }
}

// ใช้เมื่อเปิดระบบรวม/เริ่มบอท เพื่อซิงก์ทุกกระดาน Auto ที่เปิดไว้ ไม่จำกัดแค่ตลาดค่าเงิน
export async function publishAllEnabledRoutes() {
  return publishLiveRoutes(ROUTES.map(route => route.key), { verifyBoard: true });
}

export async function tickAuto() {
  if (autoTickRunning) return;
  autoTickRunning = true;
  try {
    if (!ctx.bot?.isReady?.()) return;
    await tickAutoServices();
    // Scheduled cross-process safety probe. Writes made through this bot
    // still publish immediately through setDatabaseChangeHook.
    const now = Date.now();
    if (now - lastAutoProbeAt < AUTO_PROBE_INTERVAL_MS) return;
    lastAutoProbeAt = now;
    if ((await getMeta("auto_global")) === "0") return;

    // Probe enabled boards in a rotating batch for changes made by another process.
    const [countRow] = await q("select count(*) as n from guild_auto_posts where enabled=1");
    const total = Number(countRow?.n) || 0;
    if (!total) { autoProbeCursor = 0; return; }
    if (autoProbeCursor >= total) autoProbeCursor = 0;
    const limit = Math.min(AUTO_PROBE_BATCH, total);
    const offset = total > limit ? autoProbeCursor : 0;
    const configs = await q(`select guild_id,route_key,interval_minutes,
      case when next_run_at is null or datetime(next_run_at)<=datetime('now') then 1 else 0 end as due
      from guild_auto_posts where enabled=1 order by guild_id,route_key limit ? offset ?`, [limit, offset]);
    autoProbeCursor = total > limit ? (offset + configs.length) % total : 0;

    for (const x of configs) {
      const key = runKey(x.guild_id, x.route_key);
      if (running.has(key)) continue;
      if (Number(x.due) === 1) {
        await q("update guild_auto_posts set next_run_at=datetime('now','+' || max(5,interval_minutes) || ' minutes') where guild_id=? and route_key=? and enabled=1", [x.guild_id, x.route_key]);
      }
      // publish() compares content fingerprints first: changed data is pushed, unchanged data is a no-op.
      const result = await withGuildContext(x.guild_id, () => publish(x.guild_id, x.route_key, { verifyBoard: Number(x.due) === 1 }));
      if (!result.ok && !result.busy) console.error(`[auto:${x.guild_id}:${x.route_key}]`, result.reason);
    }
  } catch (e) { console.error("tickAuto:", e.message); }
  finally { autoTickRunning = false; }
}

async function listStatus(routeKey = null, guildId = currentGuildId()) {
  const rs = routeKey ? await q("select * from guild_auto_posts where guild_id=? and route_key=?", [guildId, routeKey]) : await q("select * from guild_auto_posts where guild_id=? order by route_key", [guildId]);
  const globalOn = (await getMeta("auto_global")) !== "0";
  if (routeKey && !rs.length) return `หมวดนี้ยังไม่ได้ตั้งค่าอัตโนมัติ · ระบบรวม ${globalOn ? "เปิด" : "ปิด"}`;
  const lines = rs.map(x => `${routeMap.get(x.route_key)?.name || x.route_key}\nสถานะ: ${x.enabled ? "เปิด" : "หยุด"} · ซิงก์ทันทีเมื่อข้อมูลเปลี่ยนผ่านบอต + ตรวจ D1 ภายนอกวันละ 4 เวลา (${AUTO_SYNC_SCHEDULE_TEXT}) · ตรวจยืนยันข้อความเดิมทุก ${num(x.interval_minutes)} นาที · ${x.delivery === "alert" ? "แจ้งเตือนเมื่อข้อมูลเปลี่ยน" : "แก้ไขกระดานเดิม"} · ${x.layout === "compact" ? "สรุปย่อ" : "รายละเอียด"}\nช่อง: ${x.channel_id ? `<#${x.channel_id}>` : "ใช้ช่องที่ผูกไว้"}\nอัปเดตล่าสุด: ${dateText(x.last_sent_at)} · ผล: ${clean(x.last_status || "ยังไม่ทำงาน", 40)}${x.last_error ? `\nข้อผิดพลาด: ${clean(x.last_error, 160)}` : ""}`);
  return `ระบบรวม: **${globalOn ? "เปิด" : "ปิด"}**\n\n${lines.join("\n\n") || "ยังไม่มีการตั้งค่ากระดานอัตโนมัติ"}`;
}

export async function handle(i, say) {
  if (i.commandName === "news") {
    return say(await boardPayload("economy_news", "detailed"));
  }
  if (i.commandName === "history") {
    const code = (i.options.getString("code") || "").trim().toUpperCase();
    const limit = i.options.getInteger("limit") || 12;
    const rs = code
      ? await q("select code,rate,reason,created_at from rate_history where code=? order by id desc limit ?", [code, limit])
      : await q("select code,rate,reason,created_at from rate_history order by id desc limit ?", [limit]);
    if (code && !rs.length) return say(`ไม่พบประวัติของสกุลเงิน ${code}`);
    return say({ embeds: [baseEmbed(`ประวัติตลาด${code ? ` · ${code}` : " · ล่าสุด"}`, rs.map(x => `**${x.code}** · ${fmt(x.rate)} USD · ${dateText(x.created_at)}\n${clean(x.reason, 110)}`).join("\n\n") || "ยังไม่มีประวัติ", COL.gray)] });
  }
  if (i.commandName === "broadcast") {
    if (!i.memberPermissions?.has(ADMIN)) return say("คำสั่งนี้สงวนสิทธิ์สำหรับผู้ดูแลระบบเท่านั้น");
    const route = i.options.getString("route"), title = clean(i.options.getString("title"), 180), message = clean(i.options.getString("message"), 1800);
    const [target] = await q("select channel_id from guild_channel_routes where guild_id=? and route_key=?", [i.guildId, route]);
    if (!target?.channel_id) return say("ยังไม่ได้ผูกช่องปลายทาง ใช้ `/channels set` ก่อน");
    const ch = await ctx.bot?.channels?.fetch(target.channel_id);
    if (!ch?.isTextBased?.() || !ch.send || ch.guildId !== i.guildId) return say("ไม่พบช่องปลายทางใน Server นี้หรือบอทไม่มีสิทธิ์ส่งข้อความ");
    const msg = await ch.send({ embeds: [baseEmbed(title, message, COL.blue)], allowedMentions: { parse: [] } });
    await routeMessage("logs", { content: `ผู้ดูแล ${i.user.id} เผยแพร่ประกาศไปยัง ${route} · ข้อความ ${msg.id}` });
    return say(`เผยแพร่ประกาศไปยัง **${routeMap.get(route)?.name || route}** แล้ว <#${target.channel_id}>`);
  }
  if (i.commandName !== "auto") return false;
  if (!i.memberPermissions?.has(ADMIN)) return say("คำสั่งนี้สงวนสิทธิ์สำหรับผู้ดูแลระบบเท่านั้น");
  const sub = i.options.getSubcommand();
  if (sub === "global") {
    const on = i.options.getBoolean("enabled");
    await setMeta("auto_global", on ? "1" : "0");
    if (on) await publishAllEnabledRoutes();
    else queueLiveRefresh([]);
    return say(`ระบบอัปเดตอัตโนมัติทั้งธนาคาร${on ? "เปิด" : "ปิด"}แล้ว${on ? " และสั่งซิงก์ทุกกระดานที่เปิดใช้งานทันที" : ""}`);
  }
  if (sub === "status") {
    const route = i.options.getString("route");
    return say({ embeds: [baseEmbed("สถานะกระดานอัตโนมัติ", await listStatus(route, i.guildId), COL.blue)] });
  }
  if (sub === "preset") {
    const profile = i.options.getString("profile"), enabled = i.options.getBoolean("enabled");
    const intervals = {
      balanced: { announcements: 360, manual: 1440, rules: 1440, rates: 30, market: 30, converter: 1440, gold: 60, history: 60, economy_news: 60, world: 60, economic_events: 30, countries: 1440, currencies: 1440, unions: 1440, applications: 30, community: 1440, support: 30, feedback: 60, admin: 60, logs: 15, testing: 60 },
      live: { announcements: 120, manual: 1440, rules: 1440, rates: 5, market: 5, converter: 1440, gold: 30, history: 30, economy_news: 30, world: 30, economic_events: 15, countries: 720, currencies: 720, unions: 720, applications: 15, community: 720, support: 15, feedback: 30, admin: 30, logs: 15, testing: 30 },
      quiet: { announcements: 720, manual: 1440, rules: 1440, rates: 120, market: 120, converter: 1440, gold: 120, history: 240, economy_news: 180, world: 180, economic_events: 120, countries: 1440, currencies: 1440, unions: 1440, applications: 120, community: 1440, support: 120, feedback: 240, admin: 240, logs: 120, testing: 240 },
    }[profile];
    const mappings = new Map((await q("select route_key,channel_id from guild_channel_routes where guild_id=?", [i.guildId])).map(x => [x.route_key, x.channel_id]));
    let configured = 0;
    const missing = [];
    for (const r of ROUTES) {
      const channelId = mappings.get(r.key);
      if (!channelId) { missing.push(r.name); continue; }
      const interval = intervals[r.key] || 60;
      await q(`insert into guild_auto_posts (guild_id,route_key,enabled,channel_id,interval_minutes,layout,next_run_at,updated_by,updated_at)
        values (?,?,?,?,?, 'detailed',case when ?=1 then datetime('now') else null end,?,datetime('now'))
        on conflict(guild_id,route_key) do update set enabled=excluded.enabled,channel_id=excluded.channel_id,interval_minutes=excluded.interval_minutes,
        next_run_at=case when excluded.enabled=1 then datetime('now') else null end,updated_by=excluded.updated_by,updated_at=datetime('now')`,
        [i.guildId, r.key, enabled ? 1 : 0, channelId, interval, enabled ? 1 : 0, i.user.id]);
      configured++;
    }
    const globalOn = (await getMeta("auto_global")) !== "0";
    if (globalOn && enabled) await publishAllEnabledRoutes();
    else if (globalOn) queueLiveRefresh(["admin"]);
    return say(`ติดตั้ง preset **${profile}** แล้ว ${configured}/${ROUTES.length} ช่อง · สถานะ ${enabled ? "เปิด" : "ปิด"}${enabled && !globalOn ? "\nหมายเหตุ: ระบบรวมยังปิดอยู่ ให้ใช้ `/auto global enabled:true` เพื่อเริ่มงาน" : ""}${missing.length ? `\nยังไม่ได้ผูกช่อง ${missing.length} ช่อง: ${missing.join(", ")}` : ""}`);
  }
  const route = i.options.getString("route");
  if (sub === "configure") {
    const enabled = i.options.getBoolean("enabled"), interval = i.options.getInteger("interval") || 60;
    const ch = i.options.getChannel("channel"), layout = i.options.getString("layout") || "detailed", delivery = i.options.getString("delivery") || "board";
    if (ch && ch.guildId !== i.guildId) return say("กรุณาเลือกช่องที่อยู่ใน Server นี้เท่านั้น");
    const mapped = ch?.id || (await q("select channel_id from guild_channel_routes where guild_id=? and route_key=?", [i.guildId, route]))[0]?.channel_id;
    if (!mapped) return say("ยังไม่ได้ผูกช่องสำหรับหมวดนี้ กรุณาใช้ `/channels set` หรือระบุ `channel` ในคำสั่งนี้");
    // Keep the canonical per-guild route in sync with the auto-board target so hourly
    // analysis announcements and scheduled boards always resolve to the same local channel.
    if (ch) await q(`insert into guild_channel_routes (guild_id,route_key,channel_id,updated_by,updated_at)
      values (?,?,?,?,datetime('now')) on conflict(guild_id,route_key) do update set
      channel_id=excluded.channel_id,updated_by=excluded.updated_by,updated_at=datetime('now')`,
      [i.guildId, route, ch.id, i.user.id]);
    await q(`insert into guild_auto_posts (guild_id,route_key,enabled,channel_id,interval_minutes,layout,delivery,next_run_at,updated_by,updated_at)
      values (?,?,?,?,?,?,?,case when ?=1 then datetime('now','+' || ? || ' minutes') else null end,?,datetime('now'))
      on conflict(guild_id,route_key) do update set enabled=excluded.enabled,channel_id=excluded.channel_id,interval_minutes=excluded.interval_minutes,layout=excluded.layout,delivery=excluded.delivery,
      next_run_at=case when excluded.enabled=1 then datetime('now','+' || excluded.interval_minutes || ' minutes') else null end,updated_by=excluded.updated_by,updated_at=datetime('now')`,
      [i.guildId, route, enabled ? 1 : 0, mapped, interval, layout, delivery, enabled ? 1 : 0, interval, i.user.id]);
    queueLiveRefresh(["admin"]);
    if (!enabled) return say(`บันทึกการตั้งค่าแล้ว · ปิดการอัปเดตอัตโนมัติของ **${routeMap.get(route)?.name || route}** · ช่อง <#${mapped}>`);
    const result = await publish(i.guildId, route, { force: true });
    return say(result.ok ? `เปิดกระดานอัตโนมัติแล้ว · **${routeMap.get(route)?.name || route}** · <#${mapped}> · ซิงก์ทันทีเมื่อข้อมูลเปลี่ยนผ่านบอต + ตรวจ D1 ภายนอกวันละ 4 เวลา (${AUTO_SYNC_SCHEDULE_TEXT}) · ตรวจยืนยันข้อความเดิมทุก ${interval} นาที · ${delivery === "board" ? "แก้ไขกระดานเดิม" : "ส่งแจ้งเตือนเมื่อข้อมูลเปลี่ยน"}` : `บันทึกการตั้งค่าแล้ว แต่ส่งกระดานไม่สำเร็จ: ${result.reason}`);
  }
  if (sub === "run") {
    const result = await publish(i.guildId, route, { force: true });
    return say(result.ok ? `อัปเดตกระดาน **${routeMap.get(route)?.name || route}** เรียบร้อยแล้ว <#${result.channelId}>` : `อัปเดตไม่สำเร็จ: ${result.reason}`);
  }
  if (sub === "pause" || sub === "resume") {
    const on = sub === "resume";
    const [exists] = await q("select route_key from guild_auto_posts where guild_id=? and route_key=?", [i.guildId, route]);
    if (!exists) return say("หมวดนี้ยังไม่ได้ตั้งค่า ใช้ `/auto configure` ก่อน");
    await q("update guild_auto_posts set enabled=?,next_run_at=case when ?=1 then datetime('now') else null end,updated_by=?,updated_at=datetime('now') where guild_id=? and route_key=?", [on ? 1 : 0, on ? 1 : 0, i.user.id, i.guildId, route]);
    queueLiveRefresh(["admin"]);
    if (on) {
      const result = await publish(i.guildId, route, { force: true });
      return say(result.ok ? `เปิดการอัปเดตอัตโนมัติของ **${routeMap.get(route)?.name || route}** แล้ว และซิงก์ข้อมูลล่าสุดทันที` : `เปิดระบบแล้ว แต่ซิงก์ครั้งแรกไม่สำเร็จ: ${result.reason}`);
    }
    return say(`หยุดการอัปเดตอัตโนมัติของ **${routeMap.get(route)?.name || route}** แล้ว`);
  }
  if (sub === "remove") {
    await q("delete from guild_auto_posts where guild_id=? and route_key=?", [i.guildId, route]);
    queueLiveRefresh(["admin"]);
    return say(`ลบการตั้งค่าอัตโนมัติของ **${routeMap.get(route)?.name || route}** แล้ว (ข้อความเดิมใน Discord จะยังคงอยู่)`);
  }
  if (sub === "clear") {
    const [cfg] = await q("select * from guild_auto_posts where guild_id=? and route_key=?", [i.guildId, route]);
    if (!cfg?.message_id) return say("ไม่พบข้อความกระดานอัตโนมัติที่บันทึกไว้");
    try {
      const ch = await resolveChannel(i.guildId, route, cfg.channel_id);
      const msg = await ch.messages.fetch(cfg.message_id);
      if (msg.author?.id === ctx.bot?.user?.id) await msg.delete();
    } catch { /* already deleted or channel unavailable */ }
    await q("update guild_auto_posts set enabled=0,message_id=null,last_status='cleared',last_sent_at=null,next_run_at=null,updated_at=datetime('now') where guild_id=? and route_key=?", [i.guildId, route]);
    queueLiveRefresh(["admin"]);
    return say(`ปิดการทำงานอัตโนมัติและลบข้อความล่าสุดของ **${routeMap.get(route)?.name || route}** แล้ว (ข้อความแจ้งเตือนเก่าที่ส่งไว้ก่อนหน้ายังคงเป็นประวัติ)`);
  }
  return false;
}

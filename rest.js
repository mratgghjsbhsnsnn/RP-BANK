// ระบบพักโรลชั่วคราว: สำหรับเจ้าของสกุลเงินที่ไม่มีเวลาหรืออยากพัก มีโควต้าวันพักต่อเดือน
// ระหว่างพัก:
//   - นาฬิกา "วันที่เงียบ" หยุดเดิน ค่าเงินจึงไม่อ่อนตัวจากการไม่โรลเพิ่ม (drift.js)
//   - ไม่ถูกเปิดสงครามค่าเงินใส่ และไม่เปิดสงครามเองได้ (attack.js)
//   - ไม่ถูกจัดเข้าเหตุการณ์สุ่ม/ฟองสบู่ และไม่ถูกทบทวนฟองสบู่ (events.js, pressure.js)
//   - คะแนนความคืบหน้าของธนาคารโลกไม่ถูกหักเพราะเงียบ (worldbank.js)
// ตลาดโลกยังทำให้ค่าเงินผันผวนตามปกติ การพักไม่ได้ทำให้ค่าเงินคงที่
import { SlashCommandBuilder, EmbedBuilder } from "discord.js";
import { q, getMeta, setMeta, hasAdmin, sqlTime, TZN, COL, foot } from "./lib.js";
import { RULES } from "./rules.js";

export const DAY = 86400e3;
const CFG = RULES.rest;

// ---------- ตัวช่วยล้วน (ทดสอบได้) ----------
const parseSql = s => Date.parse(String(s).replace(" ", "T") + "Z");

/** ส่วนต่างของเวลาท้องถิ่นกับ UTC ณ เวลานั้น (มิลลิวินาที) */
export function tzOffsetMs(ms, tz = "Asia/Bangkok") {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
}

/** ช่วงเวลา [start, end) ของเดือนที่ ms อยู่ ตามเขตเวลา */
export function monthBounds(ms, tz = "Asia/Bangkok") {
  const off = tzOffsetMs(ms, tz), d = new Date(ms + off);
  const y = d.getUTCFullYear(), m = d.getUTCMonth();
  const at = local => local - tzOffsetMs(local - off, tz);
  return { start: at(Date.UTC(y, m, 1)), end: at(Date.UTC(y, m + 1, 1)) };
}

export const overlapMs = (a0, a1, b0, b1) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));

/** แถวฐานข้อมูล -> ช่วงพัก {from,to}: ถ้าจบก่อนกำหนดใช้เวลาที่จบจริง (วันที่ไม่ได้ใช้คืนโควต้า) */
export function toStint(row) {
  const from = parseSql(row.started_at);
  const to = row.ended_at ? Math.min(parseSql(row.ended_at), parseSql(row.ends_at)) : parseSql(row.ends_at);
  return { from, to: Math.max(from, to) };
}

export const restedMs = (stints, from, to) => (stints || []).reduce((sum, s) => sum + overlapMs(s.from, s.to, from, to), 0);

/** วันที่เงียบจริง: ตัดช่วงที่พักอยู่ออก */
export const idleDaysAdjusted = (lastActiveMs, nowMs, stints) =>
  Math.max(0, (nowMs - lastActiveMs - restedMs(stints, lastActiveMs, nowMs)) / DAY);

export const isRestingAt = (stints, nowMs) => (stints || []).some(s => s.from <= nowMs && nowMs < s.to);

/** โควต้าที่ใช้ไปและคงเหลือของเดือนปัจจุบัน (นับช่วงที่จองไว้ทั้งก้อน) */
export function quotaState(stints, nowMs, quotaDays = CFG.quotaDays, tz = TZN) {
  const b = monthBounds(nowMs, tz), used = restedMs(stints, b.start, b.end);
  return { ...b, usedMs: used, usedDays: used / DAY, remainingDays: Math.max(0, quotaDays - used / DAY), quotaDays,
    stintsThisMonth: (stints || []).filter(s => s.from >= b.start && s.from < b.end).length };
}

/** ตรวจว่าเริ่มพัก `days` วันตั้งแต่ตอนนี้ได้ไหม */
export function planStint(stints, nowMs, days, { quotaDays = CFG.quotaDays, maxStintDays = CFG.maxStintDays, maxStintsPerMonth = CFG.maxStintsPerMonth } = {}, tz = TZN) {
  if (!Number.isInteger(days) || days < 1) return { ok: false, why: "จำนวนวันต้องเป็นจำนวนเต็มตั้งแต่ 1 วันขึ้นไป" };
  if (days > maxStintDays) return { ok: false, why: `พักได้ครั้งละไม่เกิน ${maxStintDays} วัน` };
  if (isRestingAt(stints, nowMs)) return { ok: false, why: "ท่านอยู่ในช่วงพักอยู่แล้ว ใช้ /rest end ก่อนหากต้องการเริ่มใหม่" };
  const now = quotaState(stints, nowMs, quotaDays, tz);
  if (now.stintsThisMonth >= maxStintsPerMonth) return { ok: false, why: `เดือนนี้เริ่มพักไปแล้ว ${now.stintsThisMonth} ครั้ง (สูงสุด ${maxStintsPerMonth} ครั้งต่อเดือน)` };
  const from = nowMs, to = nowMs + days * DAY;
  for (let b = monthBounds(from, tz); b.start < to; b = monthBounds(b.end, tz)) {
    const add = overlapMs(from, to, b.start, b.end), used = restedMs(stints, b.start, b.end);
    if (used + add > quotaDays * DAY + 1) {
      const left = Math.max(0, (quotaDays * DAY - used) / DAY);
      return { ok: false, why: `โควต้าพักของเดือนนี้เหลือ ${left.toFixed(1)} วัน (โควต้า ${quotaDays} วันต่อเดือน) ลองลดจำนวนวัน หรือรอเดือนหน้า` };
    }
  }
  return { ok: true, from, to };
}

// ---------- ฐานข้อมูล ----------
const quotaDaysNow = async () => Math.max(1, Math.min(31, Number(await getMeta("rest_quota_days")) || CFG.quotaDays));
const enabledNow = async () => (await getMeta("rest_on")) !== "0";

/** ช่วงพักของทุกคน: Map(userId -> stints) ตารางเล็ก อ่านครั้งเดียวต่อรอบ */
export async function stintMap() {
  const out = new Map();
  for (const r of await q("select user_id,started_at,ends_at,ended_at from rest_stints")) {
    if (!out.has(r.user_id)) out.set(r.user_id, []);
    out.get(r.user_id).push(toStint(r));
  }
  return out;
}
const stintsOf = async userId => (await q("select user_id,started_at,ends_at,ended_at from rest_stints where user_id=?", [userId])).map(toStint);

/** เจ้าของที่กำลังพักอยู่ตอนนี้ */
export async function restingNow(nowMs = Date.now()) {
  try {
    const now = sqlTime(nowMs);
    const rows = await q("select distinct user_id from rest_stints where started_at<=? and ends_at>? and (ended_at is null or ended_at>?)", [now, now, now]);
    return new Set(rows.map(r => r.user_id));
  } catch { return new Set(); }
}

/** วันที่เงียบจริงของเจ้าของสกุลเงิน (หลังตัดช่วงพัก) lastActive เป็นเวลา SQL (UTC) */
export async function idleDaysFor(ownerId, lastActive, nowMs = Date.now()) {
  const last = parseSql(lastActive);
  if (!Number.isFinite(last)) return 0;
  const stints = ownerId ? await stintsOf(ownerId).catch(() => []) : [];
  return idleDaysAdjusted(last, nowMs, stints);
}

// ---------- คำสั่ง ----------
export const commands = [
  new SlashCommandBuilder().setName("rest").setDescription("พักโรลชั่วคราว: หยุดนับวันที่เงียบและไม่ถูกโจมตี มีโควต้าต่อเดือน")
    .addSubcommand(s => s.setName("start").setDescription("เริ่มพักโรล")
      .addIntegerOption(o => o.setName("days").setDescription(`จำนวนวันที่พัก (1-${CFG.maxStintDays})`).setRequired(true).setMinValue(1).setMaxValue(CFG.maxStintDays)))
    .addSubcommand(s => s.setName("end").setDescription("กลับมาโรลก่อนกำหนด (วันที่ไม่ได้ใช้คืนโควต้า)"))
    .addSubcommand(s => s.setName("status").setDescription("ดูสถานะและโควต้าพักของท่านเดือนนี้"))
    .addSubcommand(s => s.setName("list").setDescription("ผู้ดูแลระบบ: ดูผู้ที่กำลังพักอยู่"))
    .addSubcommand(s => s.setName("revoke").setDescription("ผู้ดูแลระบบ: ยุติการพักของผู้ใช้")
      .addUserOption(o => o.setName("user").setDescription("ผู้ใช้").setRequired(true)))
    .addSubcommand(s => s.setName("settings").setDescription("ผู้ดูแลระบบ: ตั้งค่าระบบพักโรล")
      .addIntegerOption(o => o.setName("quota_days").setDescription("โควต้าวันพักต่อเดือน (1-31)").setMinValue(1).setMaxValue(31))
      .addBooleanOption(o => o.setName("enabled").setDescription("เปิดหรือปิดระบบพักโรล"))),
];

const ts = ms => `<t:${Math.floor(ms / 1000)}:f>`, rel = ms => `<t:${Math.floor(ms / 1000)}:R>`;
const card = (color, title, text) => ({ embeds: [new EmbedBuilder().setColor(color).setTitle(title).setDescription(text.slice(0, 4000)).setFooter(foot())] });
const d1 = n => (Math.round(n * 10) / 10).toLocaleString("en-US", { maximumFractionDigits: 1 });

const BENEFITS = [
  "นับวันที่เงียบหยุดเดิน ค่าเงินไม่อ่อนตัวเพราะไม่โรลเพิ่ม",
  "ไม่ถูกเปิดสงครามค่าเงินใส่ และไม่ถูกจัดเข้าเหตุการณ์สุ่มหรือการทบทวนฟองสบู่",
  "คะแนนความคืบหน้าของธนาคารโลกไม่ถูกหักเพราะเงียบ",
].map(x => `• ${x}`).join("\n");
const LIMITS = "ตลาดโลกยังทำให้ค่าเงินผันผวนตามปกติ · ระหว่างพักเปิดสงครามค่าเงินเองไม่ได้ · ข้อเสนอที่ค้างอยู่ยังหมดอายุตามเวลาเดิม";

export async function handle(i, say) {
  if (i.commandName !== "rest") return false;
  const sub = i.options.getSubcommand(), uid = i.user.id, now = Date.now();

  if (["list", "revoke", "settings"].includes(sub)) {
    if (!hasAdmin(i)) return say("คำสั่งนี้สำหรับผู้ดูแลระบบ");
    if (sub === "settings") {
      const quota = i.options.getInteger("quota_days"), on = i.options.getBoolean("enabled");
      if (quota !== null) await setMeta("rest_quota_days", String(quota));
      if (on !== null) await setMeta("rest_on", on ? "1" : "0");
      return say(`ระบบพักโรล: ${(await enabledNow()) ? "เปิด" : "ปิด"} · โควต้า ${await quotaDaysNow()} วันต่อเดือน · ครั้งละไม่เกิน ${CFG.maxStintDays} วัน · ไม่เกิน ${CFG.maxStintsPerMonth} ครั้งต่อเดือน`);
    }
    if (sub === "revoke") {
      const target = i.options.getUser("user");
      const ended = await q("update rest_stints set ended_at=? where user_id=? and ended_at is null and ends_at>? returning id", [sqlTime(now), target.id, sqlTime(now)]);
      return say(ended.length ? `ยุติการพักของ <@${target.id}> แล้ว` : "ผู้ใช้นี้ไม่ได้อยู่ในช่วงพัก");
    }
    const rows = await q("select user_id,started_at,ends_at from rest_stints where ended_at is null and started_at<=? and ends_at>? order by ends_at", [sqlTime(now), sqlTime(now)]);
    if (!rows.length) return say("ตอนนี้ไม่มีใครกำลังพักโรล");
    const lines = [];
    for (const r of rows.slice(0, 40)) {
      const codes = (await q("select code from currencies where owner_id=? and coalesce(kind,'rp')='rp'", [r.user_id])).map(c => c.code).join(", ");
      lines.push(`<@${r.user_id}> ${codes ? `(${codes}) ` : ""}จนถึง ${ts(parseSql(r.ends_at))}`);
    }
    return say(card(COL.blue, `กำลังพักโรล (${rows.length})`, lines.join("\n")));
  }

  if (!(await enabledNow())) return say("ระบบพักโรลปิดใช้งานอยู่ในขณะนี้");
  const [own] = await q("select code from currencies where owner_id=? and coalesce(kind,'rp')='rp' limit 1", [uid]);
  if (!own) return say("ระบบพักโรลใช้ได้เฉพาะเจ้าของสกุลเงินประเทศ RP");
  const quotaDays = await quotaDaysNow(), stints = await stintsOf(uid);
  const quota = quotaState(stints, now, quotaDays);

  if (sub === "status") {
    const active = stints.find(s => s.from <= now && now < s.to);
    const head = active ? `**กำลังพักอยู่** จนถึง ${ts(active.to)} (${rel(active.to)})` : "ตอนนี้ **ไม่ได้พัก**";
    return say(card(active ? COL.blue : COL.gray, "สถานะพักโรล",
      `${head}\n\nโควต้าเดือนนี้: ใช้ไป **${d1(quota.usedDays)}** จาก **${quotaDays}** วัน · เหลือ **${d1(quota.remainingDays)}** วัน\nเริ่มพักไปแล้ว ${quota.stintsThisMonth}/${CFG.maxStintsPerMonth} ครั้ง · โควต้ารีเซ็ตต้นเดือน ${rel(quota.end)}\n\n**ระหว่างพัก**\n${BENEFITS}\n\n${LIMITS}`));
  }

  if (sub === "end") {
    const [row] = await q("select id,started_at from rest_stints where user_id=? and ended_at is null and started_at<=? and ends_at>? order by id desc limit 1", [uid, sqlTime(now), sqlTime(now)]);
    if (!row) return say("ท่านไม่ได้อยู่ในช่วงพัก");
    // กดพักผิด: ยกเลิกภายใน 10 นาทีไม่นับเป็นครั้งที่ใช้ของเดือนนี้
    if (now - parseSql(row.started_at) < 10 * 60e3) await q("delete from rest_stints where id=?", [row.id]);
    else await q("update rest_stints set ended_at=? where id=?", [sqlTime(now), row.id]);
    const after = quotaState(await stintsOf(uid), now, quotaDays);
    return say(card(COL.up, "กลับมาโรลแล้ว", `ยินดีต้อนรับกลับ วันพักที่ไม่ได้ใช้คืนเข้าโควต้าแล้ว\nโควต้าเดือนนี้เหลือ **${d1(after.remainingDays)}** วัน`));
  }

  const days = i.options.getInteger("days");
  const plan = planStint(stints, now, days, { quotaDays }, TZN);
  if (!plan.ok) return say(plan.why);
  await q("insert into rest_stints (user_id,started_at,ends_at) values (?,?,?)", [uid, sqlTime(plan.from), sqlTime(plan.to)]);
  const after = quotaState([...stints, { from: plan.from, to: plan.to }], now, quotaDays);
  return say(card(COL.blue, `เริ่มพักโรล ${days} วัน`,
    `พักถึง ${ts(plan.to)} (${rel(plan.to)})\nโควต้าเดือนนี้เหลือ **${d1(after.remainingDays)}** วัน (ถ้ากลับมาก่อน วันที่ไม่ได้ใช้จะคืนให้)\n\n**ระหว่างพัก**\n${BENEFITS}\n\n${LIMITS}\n\nกลับมาโรลได้ทุกเมื่อด้วย /rest end`));
}

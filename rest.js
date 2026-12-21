// ระบบพักสกุลเงินแบบแช่แข็งจริง: พักเฉพาะสกุลเงิน RP ของเจ้าของ
// ข้อมูลช่วงพักเดิมใน rest_stints ใช้ต่อได้โดยตรง ไม่ต้องเริ่มพักใหม่หลังอัปเดต
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, SlashCommandBuilder, EmbedBuilder } from "discord.js";
import { q, qBatch, getMeta, setMeta, hasAdmin, sqlTime, TZN, COL, foot, dm, sq } from "./lib.js";
import { RULES } from "./rules.js";
import { slotNow } from "./anijin-time.js";

export const DAY = 86400e3;
const CFG = RULES.rest;
const parseSql = s => {
  const raw = String(s || "");
  return Date.parse(/[zZ]$|[+-]\d\d:\d\d$/.test(raw) ? raw : raw.replace(" ", "T") + "Z");
};

/** ส่วนต่างของเวลาท้องถิ่นกับ UTC ณ เวลานั้น (มิลลิวินาที) */
export function tzOffsetMs(ms, tz = "Asia/Bangkok") {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
}

/** ช่วงเวลา [start, end) ของปีปฏิทินตามเขตเวลา */
export function yearBounds(ms, tz = "Asia/Bangkok") {
  const off = tzOffsetMs(ms, tz), d = new Date(ms + off), y = d.getUTCFullYear();
  const at = local => local - tzOffsetMs(local - off, tz);
  return { start: at(Date.UTC(y, 0, 1)), end: at(Date.UTC(y + 1, 0, 1)), year: y };
}

/** เพิ่มเดือนปฏิทินโดยรักษาเวลาในเขตเวลา และปรับวันปลายเดือนไม่ให้ล้น */
export function addCalendarMonths(ms, count, tz = "Asia/Bangkok") {
  if (!Number.isFinite(ms) || !Number.isInteger(count)) throw new TypeError("เวลาหรือจำนวนเดือนไม่ถูกต้อง");
  const off = tzOffsetMs(ms, tz), d = new Date(ms + off);
  const monthIndex = d.getUTCFullYear() * 12 + d.getUTCMonth() + count;
  const year = Math.floor(monthIndex / 12), month = ((monthIndex % 12) + 12) % 12;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const day = Math.min(d.getUTCDate(), lastDay);
  const local = Date.UTC(year, month, day, d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds());
  return local - tzOffsetMs(local - off, tz);
}

export const overlapMs = (a0, a1, b0, b1) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));

/** แถวฐานข้อมูล -> ช่วงพัก {from,to}; ถ้ากลับก่อนกำหนดให้นับถึงเวลาที่กลับจริง */
export function toStint(row) {
  const from = parseSql(row.started_at);
  const scheduledTo = parseSql(row.ends_at);
  const ended = row.ended_at ? parseSql(row.ended_at) : scheduledTo;
  const to = Math.min(ended, scheduledTo);
  return { from, to: Math.max(from, to) };
}

export const restedMs = (stints, from, to) => (stints || []).reduce((sum, s) => sum + overlapMs(s.from, s.to, from, to), 0);
export const idleDaysAdjusted = (lastActiveMs, nowMs, stints) =>
  Math.max(0, (nowMs - lastActiveMs - restedMs(stints, lastActiveMs, nowMs)) / DAY);
export const isRestingAt = (stints, nowMs) => (stints || []).some(s => s.from <= nowMs && nowMs < s.to);

/** โควต้าสะสมในปีปฏิทิน: 7 เดือนต่อปี คิดสัดส่วนจากความยาวปีจริง */
export function quotaState(stints, nowMs, quotaMonths = CFG.quotaMonths, tz = TZN, bonusDays = 0) {
  const b = yearBounds(nowMs, tz), monthMs = (b.end - b.start) / 12;
  const bonusMs = Math.max(0, Number(bonusDays) || 0) * DAY;
  const baseQuotaMs = monthMs * quotaMonths, quotaMs = baseQuotaMs + bonusMs, usedMs = restedMs(stints, b.start, b.end);
  const usedMonths = usedMs / monthMs, remainingMonths = Math.max(0, (quotaMs - usedMs) / monthMs);
  return { ...b, monthMs, baseQuotaMs, bonusMs, bonusDays: bonusMs / DAY, quotaMs, usedMs, usedMonths, remainingMonths, quotaMonths,
    usedDays: usedMs / DAY, remainingDays: Math.max(0, quotaMs - usedMs) / DAY, remainingMs: Math.max(0, quotaMs - usedMs) };
}

/** ตรวจเริ่มพักเป็นจำนวนวัน โดยเพดานจริงไม่เกิน 3 เดือนปฏิทิน และคิดโควต้าแยกตามปี */
export function planStint(stints, nowMs, days, { quotaMonths = CFG.quotaMonths, maxStintMonths = CFG.maxStintMonths, maxStintDays = CFG.maxStintDays, bonusDays = 0 } = {}, tz = TZN) {
  if (!Number.isInteger(days) || days < 1) return { ok: false, why: "ระยะเวลาพักต้องเป็นจำนวนวันเต็มตั้งแต่ 1 วันขึ้นไป" };
  if (days > maxStintDays) return { ok: false, why: `กรอกได้สูงสุด ${maxStintDays} วัน และต้องไม่เกิน ${maxStintMonths} เดือนปฏิทินต่อครั้ง` };
  if (isRestingAt(stints, nowMs)) return { ok: false, why: "ท่านกำลังพักสกุลเงินนี้อยู่แล้ว" };
  const from = nowMs, to = from + days * DAY, maxEnd = addCalendarMonths(from, maxStintMonths, tz);
  if (to > maxEnd) {
    const maxDays = Math.max(1, Math.floor((maxEnd - from) / DAY));
    return { ok: false, why: `ช่วงเวลานี้เกินเพดาน ${maxStintMonths} เดือนปฏิทิน จากวันนี้พักได้ไม่เกิน ${maxDays} วัน` };
  }
  for (let b = yearBounds(from, tz); b.start < to; b = yearBounds(b.end, tz)) {
    const monthMs = (b.end - b.start) / 12, limit = monthMs * quotaMonths + Math.max(0, Number(bonusDays) || 0) * DAY;
    const used = restedMs(stints, b.start, b.end), add = overlapMs(from, to, b.start, b.end);
    if (used + add > limit + 1) {
      const leftDays = Math.max(0, (limit - used) / DAY);
      return { ok: false, why: `โควต้าพักปี ${b.year} เหลือ ${leftDays.toFixed(1)} วัน (พื้นฐาน ${quotaMonths} เดือน + โบนัสสะสม ${Math.max(0, Number(bonusDays) || 0)} วัน) ลดจำนวนวัน หรือรอรับโบนัสปีถัดไป` };
    }
  }
  return { ok: true, from, to, days };
}

/** ตรวจโควต้าส่วนที่จะต่อเพิ่มจากวันสิ้นสุดเดิมไปถึงเพดาน 3 เดือน */
export function planExtension(stints, oldEndMs, newEndMs, { quotaMonths = CFG.quotaMonths, bonusDays = 0 } = {}, tz = TZN) {
  if (!(newEndMs > oldEndMs)) return { ok: false, why: "ช่วงพักนี้ครบกำหนดสูงสุด 3 เดือนแล้ว" };
  for (let b = yearBounds(oldEndMs, tz); b.start < newEndMs; b = yearBounds(b.end, tz)) {
    const monthMs = (b.end - b.start) / 12, limit = monthMs * quotaMonths + Math.max(0, Number(bonusDays) || 0) * DAY;
    const used = restedMs(stints, b.start, b.end), add = overlapMs(oldEndMs, newEndMs, b.start, b.end);
    if (used + add > limit + 1) {
      const left = Math.max(0, (limit - used) / DAY);
      return { ok: false, why: `โควต้าปี ${b.year} ไม่พอสำหรับการขยายให้ครบ 3 เดือน (เหลือ ${left.toFixed(1)} วัน) วันสิ้นสุดเดิมจะไม่เปลี่ยน` };
    }
  }
  return { ok: true };
}

// ---------- ฐานข้อมูล ----------
const enabledNow = async () => (await getMeta("rest_on")) !== "0";

/** ช่วงพักของทุกคน: Map(userId -> stints) — รวมข้อมูลเก่าเพื่อคำนวณวันที่เงียบ */
export async function stintMap() {
  const out = new Map();
  for (const r of await q("select user_id,started_at,ends_at,ended_at from rest_stints")) {
    if (!out.has(r.user_id)) out.set(r.user_id, []);
    out.get(r.user_id).push(toStint(r));
  }
  return out;
}
const stintsOf = async userId => (await q("select user_id,started_at,ends_at,ended_at from rest_stints where user_id=?", [userId])).map(toStint);

/** เจ้าของที่กำลังพักอยู่ตอนนี้ — ไม่ขึ้นกับ rest_on เพื่อให้ช่วงพักเก่าต่อเนื่อง */
export async function restingNow(nowMs = Date.now()) {
  try {
    const now = sqlTime(nowMs);
    const rows = await q("select distinct user_id from rest_stints where started_at<=? and ends_at>? and (ended_at is null or ended_at>?)", [now, now, now]);
    return new Set(rows.map(r => r.user_id));
  } catch (e) { console.error("rest.restingNow:", e.message); return new Set(); }
}

/** รหัสสกุลเงิน RP ที่ต้องแช่แข็ง ณ เวลานี้ */
export async function frozenCodesNow(nowMs = Date.now()) {
  const now = sqlTime(nowMs);
  const rows = await q(`select distinct coalesce(r.currency_code,c.code) as code from rest_stints r
    left join currencies c on c.owner_id=r.user_id and coalesce(c.kind,'rp')='rp'
    where coalesce(r.currency_code,c.code) is not null and coalesce(r.currency_code,c.code)!='USD'
      and r.started_at<=? and r.ends_at>? and (r.ended_at is null or r.ended_at>?)`, [now, now, now]);
  return new Set(rows.map(r => String(r.code).toUpperCase()));
}

export async function isCurrencyFrozen(code, nowMs = Date.now()) {
  const now = sqlTime(nowMs), key = String(code || "").trim().toUpperCase();
  if (!key) return false;
  const [row] = await q(`select 1 as frozen from rest_stints r
    left join currencies c on c.owner_id=r.user_id and coalesce(c.kind,'rp')='rp'
    where upper(coalesce(r.currency_code,c.code))=? and coalesce(r.currency_code,c.code)!='USD'
      and r.started_at<=? and r.ends_at>? and (r.ended_at is null or r.ended_at>?) limit 1`, [key, now, now, now]);
  return !!row;
}

/** สกุลเงินที่มีช่วงพักทับกับหน้าต่างเวลาของงานวิเคราะห์: กันงานค้างนำข้อมูลช่วงพักมาคำนวณหลังกลับมา */
export async function frozenCodesDuring(fromMs, toMs = Date.now()) {
  const from = sqlTime(fromMs), to = sqlTime(toMs);
  const rows = await q(`select distinct coalesce(r.currency_code,c.code) as code from rest_stints r
    left join currencies c on c.owner_id=r.user_id and coalesce(c.kind,'rp')='rp'
    where coalesce(r.currency_code,c.code) is not null and coalesce(r.currency_code,c.code)!='USD'
      and r.started_at<? and min(r.ends_at,coalesce(r.ended_at,r.ends_at))>?`, [to, from]);
  return new Set(rows.map(r => String(r.code).toUpperCase()));
}

/** กรองข้อความโรลของเจ้าของและผู้แทนที่ส่งระหว่างพักออกถาวร */
export async function excludeEventsDuringRest(events) {
  if (!Array.isArray(events) || !events.length) return events || [];
  const [rests, roles] = await Promise.all([
    stintMap().catch(() => new Map()),
    q(`select c.owner_id as country_owner,r.user_id as actor_id from representatives r
       join currencies c on c.code=r.code where coalesce(c.kind,'rp')='rp' and c.owner_id is not null`).catch(() => []),
  ]);
  const ownersByActor = new Map();
  for (const [owner] of rests) ownersByActor.set(String(owner), new Set([String(owner)]));
  for (const r of roles) {
    const set = ownersByActor.get(String(r.actor_id)) || new Set();
    set.add(String(r.country_owner)); ownersByActor.set(String(r.actor_id), set);
  }
  return events.filter(e => {
    if (!e?.author_id || !e?.created_at) return true;
    const owners = ownersByActor.get(String(e.author_id));
    if (!owners?.size) return true;
    const when = parseSql(e.created_at);
    if (!Number.isFinite(when)) return true;
    return ![...owners].every(owner => isRestingAt(rests.get(owner), when));
  });
}

const localYearMonth = (ms, tz = TZN) => {
  const d = new Date(ms + tzOffsetMs(ms, tz));
  return d.getUTCFullYear() * 12 + d.getUTCMonth();
};

/** เก็บเดือนที่มีโรลที่ผ่านตัวคัดกรองแล้วแบบถาวร ก่อน events เก่าถูกล้าง */
export async function recordRollActivity(events) {
  if (!Array.isArray(events) || !events.length) return 0;
  const mappings = await q(`select owner_id as user_id,code from currencies
      where owner_id is not null and coalesce(kind,'rp')='rp'
    union
    select c.owner_id as user_id,r.code from representatives r
      join currencies c on c.code=r.code where c.owner_id is not null and coalesce(c.kind,'rp')='rp'`);
  const byActor = new Map();
  for (const m of mappings) {
    const actors = new Set([String(m.user_id)]);
    for (const r of await q("select user_id from representatives where code=?", [m.code]).catch(() => [])) actors.add(String(r.user_id));
    for (const actor of actors) {
      const a = byActor.get(actor) || [];
      a.push({ owner: String(m.user_id), code: String(m.code).toUpperCase() });
      byActor.set(actor, a);
    }
  }
  const rests = await stintMap().catch(() => new Map()), values = new Map();
  for (const event of events) {
    const actor = String(event?.author_id || ""), when = parseSql(event?.created_at);
    if (!actor || !Number.isFinite(when)) continue;
    for (const link of byActor.get(actor) || []) {
      if (isRestingAt(rests.get(link.owner), when)) continue;
      const local = new Date(when + tzOffsetMs(when, TZN));
      const year = local.getUTCFullYear(), month = local.getUTCMonth() + 1;
      const key = `${link.owner}|${link.code}|${year}|${month}`;
      if (!values.has(key)) values.set(key, [link.owner, link.code, year, month, sqlTime(when)]);
    }
  }
  if (!values.size) return 0;
  const statements = [...values.values()].map(v => ({
    sql: "insert or ignore into rest_roll_months (user_id,code,year,month,first_event_at) values (?,?,?,?,?)", params: v,
  }));
  await qBatch(statements);
  return values.size;
}

/** ให้โบนัส +10 วันต่อปีที่ไม่พักเลยและมีโรลที่ผ่านการคัดกรองอย่างน้อยเดือนละหนึ่งครั้ง */
export async function syncAnnualRewards(userId, nowMs = Date.now()) {
  const uid = String(userId || "");
  if (!uid) return { bonusDays: 0, bonusYears: 0 };
  const currentYear = yearBounds(nowMs, TZN).year;
  let bonusStartYear = Number(await getMeta("rest_bonus_start_year")) || 0;
  if (!bonusStartYear) {
    bonusStartYear = currentYear + 1; // เริ่มนับตั้งแต่ปีเต็มถัดไป เพราะประวัติ events เก่าถูกล้างตามรอบ
    await setMeta("rest_bonus_start_year", String(bonusStartYear));
  }
  const [currency] = await q("select code,created_at from currencies where owner_id=? and coalesce(kind,'rp')='rp' limit 1", [uid]);
  if (!currency) return { bonusDays: 0, bonusYears: 0 };
  const createdMs = parseSql(currency.created_at);
  if (!Number.isFinite(createdMs)) return { bonusDays: 0, bonusYears: 0 };
  const firstYear = Math.max(yearBounds(createdMs, TZN).year, bonusStartYear);
  if (currentYear > firstYear) {
    const stintRows = await q(`select started_at,ends_at,ended_at from rest_stints
      where currency_code=? or (currency_code is null and user_id=?)`, [currency.code, uid]);
    const stints = stintRows.map(toStint);
    for (let y = firstYear; y < currentYear; y++) {
      const b = yearBounds(Date.UTC(y, 6, 1), TZN);
      if (restedMs(stints, b.start, b.end) > 0) continue;
      const firstMonth = Math.max(y * 12, localYearMonth(createdMs, TZN));
      const months = await q("select month from rest_roll_months where user_id=? and code=? and year=?", [uid, currency.code, y]);
      const activeMonths = new Set(months.map(r => Number(r.month)));
      let activeEveryMonth = true;
      for (let mi = firstMonth; mi < (y + 1) * 12; mi++) {
        const month = (mi % 12) + 1;
        if (!activeMonths.has(month)) { activeEveryMonth = false; break; }
      }
      if (activeEveryMonth) {
        await q("insert or ignore into rest_annual_rewards (user_id,earned_year,bonus_days) values (?,?,?)",
          [uid, y, CFG.annualBonusDays || 10]);
      }
    }
  }
  const [sum] = await q("select coalesce(sum(bonus_days),0) as days,count(*) as years from rest_annual_rewards where user_id=? and earned_year<?", [uid, currentYear]);
  return { bonusDays: Number(sum?.days || 0), bonusYears: Number(sum?.years || 0) };
}

/** วันที่เงียบจริง: ตัดช่วงพักเดิมและปัจจุบันออก */
export async function idleDaysFor(ownerId, lastActive, nowMs = Date.now()) {
  const last = parseSql(lastActive);
  if (!Number.isFinite(last)) return 0;
  const stints = ownerId ? await stintsOf(ownerId).catch(() => []) : [];
  return idleDaysAdjusted(last, nowMs, stints);
}

/** เลื่อนกำหนดตอบรับ/แผนที่ผูกกับสกุลเงินออกไปเท่ากับเวลาที่ถูกแช่แข็ง */
async function processResumption(row) {
  // Even a very short pause must reset the country's economic cursor so missed
  // quarters are never replayed after an early resume.
  const seconds = Math.max(0, Math.floor((parseSql(row.resumed_at) - parseSql(row.started_at)) / 1000));
  const codes = (await q("select code from currencies where owner_id=? and coalesce(kind,'rp')='rp'", [row.user_id])).map(x => x.code);
  const inCodes = codes.length ? codes.map(sq).join(",") : "''";
  const exists = `exists (select 1 from rest_resumptions z where z.stint_id=${Number(row.stint_id)} and z.processed_at='processing')`;
  const addTime = `datetime(expires_at,'+${seconds} seconds')`;
  const batch = [
    `update rest_resumptions set processed_at='processing' where stint_id=${Number(row.stint_id)} and processed_at is null;`,
  ];
  if (codes.length) {
    const resumedSlot = sq(slotNow(new Date()));
    const started = sq(row.started_at), resumed = sq(row.resumed_at);
    const startedSlot = sq(slotNow(new Date(parseSql(row.started_at))));
    batch.push(
      // กำหนดเวลาถัดไปใหม่เพื่อให้ประเทศเริ่มเดินต่อจากรอบปัจจุบัน ไม่ไล่ประมวลผลไตรมาสที่พลาด
      `update economies set last_tick=${resumedSlot} where code in (${inCodes});`,
      `update economy_tick_runs set phase_done=1 where code in (${inCodes}) and cycle_key>=${startedSlot} and cycle_key<${resumedSlot} and phase_done=0;`,
      // เฟส/กำหนดตอบรับที่ค้างก่อนพักเลื่อนออกไปเท่ากับเวลาที่ถูกหยุด
      `update rate_phases set due_at=datetime(due_at,'+${seconds} seconds') where code in (${inCodes}) and status in ('pending','applying');`,
      `update awb_events set expires_at=${addTime} where code in (${inCodes}) and status='pending' and expires_at is not null and ${exists};`,
      `update coop_proposals set expires_at=${addTime} where (proposer_code in (${inCodes}) or target_code in (${inCodes})) and status='pending' and expires_at is not null and ${exists};`,
      `update union_cooperation_contracts set expires_at=${addTime},updated_at=datetime('now')
        where status='pending' and expires_at is not null and created_at<${started}
          and (target_code in (${inCodes}) or exists(
            select 1 from union_cooperation_signers s
            where s.contract_id=union_cooperation_contracts.id and s.member_code in (${inCodes})
          )) and ${exists};`,
      `update contracts set expires_at=${addTime} where code in (${inCodes}) and user_id=${sq(row.user_id)} and status='pending' and expires_at is not null and ${exists};`,
      `update strategic_plans set expires_at=${addTime},updated_at=datetime('now') where (attacker_code in (${inCodes}) or target_code in (${inCodes})) and stage not in ('completed','failed','expired','cancelled') and expires_at is not null and ${exists};`,
      `update strategic_shields set expires_at=${addTime} where code in (${inCodes}) and expires_at is not null and ${exists};`,
      `update econ_loans set expires_at=${addTime} where (borrower in (${inCodes}) or lender in (${inCodes})) and status='pending' and expires_at is not null and created_at<${started};`,
      `update treasury_pending set expires_at=${addTime} where code in (${inCodes}) and status='pending' and expires_at is not null and created_at<${started};`,
      `update trade_deals set expires_at=${addTime},updated_at=datetime('now') where (buyer_code in (${inCodes}) or seller_code in (${inCodes})) and status in ('proposed','counter','agreed') and expires_at is not null and created_at<${started};`,
      `update trade_listings set expires_at=datetime(expires_at,'+${seconds} seconds'),promo_until=case when promo_until is null then null else datetime(promo_until,'+${seconds} seconds') end,updated_at=datetime('now') where seller_code in (${inCodes}) and status='active' and created_at<${started};`,
      `update treasury_investments set next_due_at=datetime(next_due_at,'+${seconds} seconds'),updated_at=datetime('now') where code in (${inCodes}) and status='active' and next_due_at is not null;`,
      `update bubble_trims set next_due=datetime(next_due,'+${seconds} seconds') where code in (${inCodes}) and status='active' and next_due is not null;`,
      `update bubble_crisis set last_step_at=datetime(last_step_at,'+${seconds} seconds') where code in (${inCodes}) and status='active' and last_step_at is not null;`,
      `update strategic_shield_locks set locked_until=datetime(locked_until,'+${seconds} seconds') where code in (${inCodes}) and locked_until is not null;`,
      // งานที่เกิดขึ้นในช่วงพักให้ข้าม ไม่ส่งผลย้อนหลังหลังกลับมา
      `update treasury_pending set status='expired',decided_at=${resumed},result='ข้ามรายการเนื่องจากประเทศอยู่ในช่วงพัก' where code in (${inCodes}) and status='pending' and created_at>=${started} and created_at<${resumed};`,
      `update economic_network_effects set status='skipped',applied_at=${resumed} where target_code in (${inCodes}) and status='pending';`,
      `update economic_network_events set status='skipped',processed_at=${resumed} where status='pending' and (origin_node in (${inCodes}) or counterparty_node in (${inCodes})) and created_at>=${started} and created_at<${resumed};`,
      `update economy_lender_payments set applied=1 where applied=0
        and (debtor_code in (${inCodes}) or lender_code in (${inCodes}))
        and cycle_key>=${startedSlot} and cycle_key<${resumedSlot};`,
    );
  }
  batch.push(`update rest_resumptions set processed_at=datetime('now') where stint_id=${Number(row.stint_id)} and processed_at='processing';`);
  await qBatch(batch);
}

/** เรียกเมื่อเจ้าของกลับมาเอง หรือช่วงพักครบกำหนดตามเวลา */
async function recordResumption(stintId, userId, startedAt, resumedAt) {
  await q("insert or ignore into rest_resumptions (stint_id,user_id,started_at,resumed_at) values (?,?,?,?)",
    [stintId, userId, startedAt, sqlTime(resumedAt)]);
  const [row] = await q("select * from rest_resumptions where stint_id=? and (processed_at is null or processed_at='processing')", [stintId]);
  if (row) await processResumption(row);
}

/** เคลียร์ผลของเวลาที่หยุดไว้เมื่อช่วงพักหมดอายุโดยอัตโนมัติ */
export async function sweepExpiredStints(nowMs = Date.now()) {
  const now = sqlTime(nowMs);
  const expired = await q(`select r.id,r.user_id,r.started_at,r.ends_at from rest_stints r
    where r.ended_at is null and r.ends_at<=?
      and not exists (select 1 from rest_resumptions x where x.stint_id=r.id)`, [now]);
  for (const r of expired) await q("insert or ignore into rest_resumptions (stint_id,user_id,started_at,resumed_at) values (?,?,?,?)",
    [r.id, r.user_id, r.started_at, r.ends_at]);
  // ทำเครื่องหมายเวลาจบจริง เพื่อให้ trigger นำเฟสที่ค้างในสถานะ applying กลับเข้า queue หลังพ้นช่วงพัก
  if (expired.length) await q("update rest_stints set ended_at=ends_at where ended_at is null and ends_at<=?", [now]);
  const pending = await q("select * from rest_resumptions where processed_at is null or processed_at='processing' order by stint_id limit 100");
  for (const r of pending) await processResumption(r);
  const localNow = new Date(nowMs + tzOffsetMs(nowMs, TZN));
  const rewardDay = `${localNow.getUTCFullYear()}-${String(localNow.getUTCMonth()+1).padStart(2,"0")}-${String(localNow.getUTCDate()).padStart(2,"0")}`;
  if (await getMeta("rest_reward_sweep_day") !== rewardDay) {
    const owners = await q("select owner_id from currencies where owner_id is not null and coalesce(kind,'rp')='rp'");
    for (const x of owners) await syncAnnualRewards(x.owner_id, nowMs).catch(e => console.error("rest.annualReward:", x.owner_id, e.message));
    await setMeta("rest_reward_sweep_day", rewardDay);
  }
  return { expired: expired.length, resumed: pending.length };
}

const ts = ms => `<t:${Math.floor(ms / 1000)}:f>`, rel = ms => `<t:${Math.floor(ms / 1000)}:R>`;
const card = (color, title, text) => ({ embeds: [new EmbedBuilder().setColor(color).setTitle(title).setDescription(text.slice(0, 4000)).setFooter(foot())] });
const d1 = n => (Math.round(n * 10) / 10).toLocaleString("en-US", { maximumFractionDigits: 1 });
const frozenText = "ระหว่างพัก ประเทศจะหยุดนิ่งทั้งระบบ: ค่าเงิน GDP เงินคลัง หนี้ ดอกเบี้ย การลงทุน และธุรกรรมไม่เพิ่มหรือลด ไม่มีการวิเคราะห์หรือรายงานรายประเทศ และไม่นำข้อมูลช่วงพักไปประมวลผลย้อนหลัง เมื่อกลับมาจะเริ่มจากเวลาปัจจุบันทันที";

// ---------- แจ้งผู้ที่กำลังพักจากรุ่นเก่า ----------
export async function sendUpgradeOffers() {
  const now = sqlTime(Date.now()), cutoff = await getMeta("rest_upgrade_cutoff");
  if (!cutoff) return { found: 0, sent: 0, failed: 0 };
  const rows = await q(`select r.id,r.user_id,r.started_at,r.ends_at,coalesce(r.currency_code,c.code) as code,coalesce(r.frozen_rate,c.rate) as rate
    from rest_stints r left join currencies c on c.owner_id=r.user_id and coalesce(c.kind,'rp')='rp'
    where r.started_at<? and r.started_at<=? and r.ends_at>? and (r.ended_at is null or r.ended_at>?)
      and not exists (select 1 from rest_upgrade_offers o where o.stint_id=r.id)
    order by r.id`, [cutoff, now, now, now]);
  let sent = 0, failed = 0;
  for (const r of rows) {
    const claim = await q("insert or ignore into rest_upgrade_offers (user_id,stint_id,status) values (?,?, 'pending') returning id", [r.user_id, r.id]);
    if (!claim.length) continue;
    const rowId = claim[0].id;
    const buttons = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`rest:extend:${rowId}`).setLabel("ขยายเวลาพักให้ครบ 3 เดือน").setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(`rest:keep:${rowId}`).setLabel("คงวันสิ้นสุดเดิม").setStyle(ButtonStyle.Secondary),
    );
    const ok = await dm(r.user_id, {
      embeds: [new EmbedBuilder().setColor(COL.blue).setTitle("อัปเดตระบบพักสกุลเงิน")
        .setDescription(`ขณะนี้ท่านกำลังพัก${r.code ? `สกุลเงิน **${r.code}**` : "สกุลเงิน"} อยู่\n\nระบบใหม่อนุญาตให้พักได้สูงสุด **3 เดือนต่อครั้ง** และมีโควต้ารวม **7 เดือนต่อปี**\n\nต้องการขยายช่วงพักปัจจุบันให้ครบ 3 เดือนนับจากวันเริ่มพักเดิมหรือไม่?\nวันสิ้นสุดปัจจุบัน: ${ts(parseSql(r.ends_at))}\n\nหากไม่ตอบหรือไม่กดปุ่ม ระบบจะคงวันสิ้นสุดเดิมไว้ ไม่มีการเปลี่ยนแปลงอัตโนมัติ${r.rate > 0 ? `\nอัตราที่ถูกตรึงอยู่: **${Number(r.rate).toLocaleString("en-US")} USD**` : ""}`)
        .setFooter(foot())], components: [buttons],
    }, true).catch(e => { console.error("rest.upgrade DM:", r.user_id, e.message); return false; });
    if (ok) sent++; else { failed++; await q("delete from rest_upgrade_offers where id=? and status='pending'", [rowId]).catch(() => {}); }
  }
  if (rows.length) console.log(`[rest] ส่งข้อเสนออัปเกรดช่วงพัก ${sent} ราย · ส่งไม่สำเร็จ ${failed} ราย`);
  return { found: rows.length, sent, failed };
}

/** ปุ่มจาก DM อัปเกรด: ไม่มีการตอบรับ = คงวันเดิมไว้ */
export async function onButton(i, act, arg) {
  await i.deferUpdate();
  const id = Number(arg);
  if (!Number.isSafeInteger(id) || id < 1) return i.followUp({ content: "ไม่พบรายการคำขอขยายเวลาพัก", flags: 64 });
  const [offer] = await q("select * from rest_upgrade_offers where id=?", [id]);
  if (!offer) return i.followUp({ content: "ไม่พบรายการคำขอ หรือคำขอนี้ถูกดำเนินการแล้ว", flags: 64 });
  if (String(offer.user_id) !== String(i.user.id)) return i.followUp({ content: "ปุ่มนี้เป็นของผู้ใช้คนอื่น", flags: 64 });
  if (offer.status !== "pending") return i.followUp({ content: "คำขอนี้ได้รับการดำเนินการแล้ว", flags: 64 });

  if (act === "keep") {
    await q("update rest_upgrade_offers set status='kept',responded_at=datetime('now') where id=? and status='pending'", [id]);
    return i.followUp({ content: "คงวันสิ้นสุดการพักเดิมไว้เรียบร้อยแล้ว", flags: 64 });
  }
  if (act !== "extend") return i.followUp({ content: "ไม่รู้จักการดำเนินการนี้", flags: 64 });

  const now = Date.now(), [stint] = await q("select * from rest_stints where id=? and user_id=?", [offer.stint_id, i.user.id]);
  if (!stint || parseSql(stint.started_at) > now || parseSql(stint.ends_at) <= now || (stint.ended_at && parseSql(stint.ended_at) <= now)) {
    await q("update rest_upgrade_offers set status='expired',responded_at=datetime('now') where id=?", [id]);
    return i.followUp({ content: "ช่วงพักนี้สิ้นสุดไปแล้ว จึงไม่สามารถขยายเวลาได้", flags: 64 });
  }
  const proposedEnd = addCalendarMonths(parseSql(stint.started_at), CFG.maxStintMonths, TZN);
  const oldEnd = parseSql(stint.ends_at);
  if (proposedEnd <= oldEnd) {
    await q("update rest_upgrade_offers set status='kept',responded_at=datetime('now') where id=?", [id]);
    return i.followUp({ content: "ช่วงพักนี้ครบเพดาน 3 เดือนอยู่แล้ว วันสิ้นสุดเดิมจึงไม่เปลี่ยน", flags: 64 });
  }
  const reward = await syncAnnualRewards(i.user.id, now);
  const quota = planExtension(await stintsOf(i.user.id), oldEnd, proposedEnd, { bonusDays: reward.bonusDays }, TZN);
  if (!quota.ok) {
    await q("update rest_upgrade_offers set status='insufficient_quota',responded_at=datetime('now') where id=?", [id]);
    return i.followUp({ content: `${quota.why}\nคงวันสิ้นสุดเดิมไว้ตามเดิม`, flags: 64 });
  }
  const updated = await q("update rest_stints set ends_at=? where id=? and user_id=? and ends_at=? and ended_at is null returning id",
    [sqlTime(proposedEnd), stint.id, i.user.id, stint.ends_at]);
  if (!updated.length) return i.followUp({ content: "ช่วงพักเปลี่ยนแปลงไปแล้ว ระบบจึงไม่ได้ต่อเวลา กรุณาตรวจ /rest status", flags: 64 });
  await q("update rest_upgrade_offers set status='extended',responded_at=datetime('now') where id=? and status='pending'", [id]);
  return i.followUp({ content: `ขยายเวลาพักเรียบร้อยแล้ว ค่าเงินยังถูกแช่แข็งต่อเนื่องถึง ${ts(proposedEnd)} (ครบ 3 เดือนนับจากวันเริ่มพัก)`, flags: 64 });
}

// ---------- คำสั่ง ----------
export const commands = [
  new SlashCommandBuilder().setName("rest").setDescription("พักและแช่แข็งสกุลเงินชั่วคราว · โควต้า 7 เดือนต่อปี")
    .addSubcommand(s => s.setName("start").setDescription("เริ่มแช่แข็งสกุลเงินของท่าน")
      .addIntegerOption(o => o.setName("days").setDescription(`จำนวนวันที่พัก (1-${CFG.maxStintDays} วัน และไม่เกิน 3 เดือน)`).setRequired(true).setMinValue(1).setMaxValue(CFG.maxStintDays)))
    .addSubcommand(s => s.setName("end").setDescription("ยุติการพักและกลับมาใช้งานสกุลเงิน"))
    .addSubcommand(s => s.setName("status").setDescription("ดูสถานะการแช่แข็งและโควต้าพักประจำปี"))
    .addSubcommand(s => s.setName("list").setDescription("ผู้ดูแลระบบ: ดูผู้ที่กำลังพักอยู่"))
    .addSubcommand(s => s.setName("revoke").setDescription("ผู้ดูแลระบบ: ยุติการพักของผู้ใช้")
      .addUserOption(o => o.setName("user").setDescription("ผู้ใช้").setRequired(true)))
    .addSubcommand(s => s.setName("settings").setDescription("ผู้ดูแลระบบ: เปิดหรือปิดระบบพัก")
      .addBooleanOption(o => o.setName("enabled").setDescription("เปิดหรือปิดระบบพักโรล"))),
];

const BENEFITS = [
  "ค่าเงินและข้อมูลเศรษฐกิจ/คลัง/หนี้/การลงทุนหยุดนิ่ง ไม่มีเงินเพิ่มหรือเงินลด",
  "ประเทศไม่เข้ารอบวิเคราะห์ เหตุการณ์ ธุรกรรม และรายงานรายประเทศ",
  "ข้อความหรือรายการที่เกิดระหว่างพักจะไม่ถูกนำมาคำนวณย้อนหลังเมื่อกลับมา",
].map(x => `• ${x}`).join("\n");

export async function handle(i, say) {
  if (i.commandName !== "rest") return false;
  const sub = i.options.getSubcommand(), uid = i.user.id, now = Date.now();

  if (["list", "revoke", "settings"].includes(sub)) {
    if (!hasAdmin(i)) return say("คำสั่งนี้สำหรับผู้ดูแลระบบ");
    if (sub === "settings") {
      const on = i.options.getBoolean("enabled");
      if (on !== null) await setMeta("rest_on", on ? "1" : "0");
      return say(`ระบบพักสกุลเงิน: ${(await enabledNow()) ? "เปิด" : "ปิด"} · โควต้าปีละ ${CFG.quotaMonths} เดือน · กรอกเป็นวัน ครั้งละไม่เกิน ${CFG.maxStintMonths} เดือน · ไม่มีคูลดาวน์`);
    }
    if (sub === "revoke") {
      const target = i.options.getUser("user");
      const ended = await q("update rest_stints set ended_at=? where user_id=? and ended_at is null and started_at<=? and ends_at>? returning id,started_at", [sqlTime(now), target.id, sqlTime(now), sqlTime(now)]);
      for (const row of ended) await recordResumption(row.id, target.id, row.started_at, now);
      return say(ended.length ? `ยุติการพักของ <@${target.id}> แล้ว ค่าเงินจะกลับเข้าสู่ระบบตามปกติ` : "ผู้ใช้นี้ไม่ได้อยู่ในช่วงพัก");
    }
    const rows = await q("select user_id,started_at,ends_at from rest_stints where ended_at is null and started_at<=? and ends_at>? order by ends_at", [sqlTime(now), sqlTime(now)]);
    if (!rows.length) return say("ตอนนี้ไม่มีใครกำลังพักสกุลเงิน");
    const lines = [];
    for (const r of rows.slice(0, 40)) {
      const codes = (await q("select code from currencies where owner_id=? and coalesce(kind,'rp')='rp'", [r.user_id])).map(c => c.code).join(", ");
      lines.push(`<@${r.user_id}> ${codes ? `(${codes}) ` : ""}จนถึง ${ts(parseSql(r.ends_at))}`);
    }
    return say(card(COL.blue, `กำลังแช่แข็งสกุลเงิน (${rows.length})`, lines.join("\n")));
  }

  const [own] = await q("select code,name,rate from currencies where owner_id=? and coalesce(kind,'rp')='rp' limit 1", [uid]);
  const stints = await stintsOf(uid), reward = await syncAnnualRewards(uid, now);
  const bonusDays = reward.bonusDays;
  const quota = quotaState(stints, now, CFG.quotaMonths, TZN, bonusDays);

  if (sub === "status") {
    const active = stints.find(s => s.from <= now && now < s.to);
    const head = active ? `**กำลังแช่แข็งอยู่** จนถึง ${ts(active.to)} (${rel(active.to)})` : "ตอนนี้ **ไม่ได้พัก**";
    const frozen = own ? `\nอัตราปัจจุบัน: **${Number(own.rate).toLocaleString("en-US")} USD**` : "";
    return say(card(active ? COL.blue : COL.gray, "สถานะพักสกุลเงิน",
      `${head}${frozen}\n\nโควต้าปี ${quota.year}: ใช้ไป **${d1(quota.usedDays)} วัน** · เหลือ **${d1(quota.remainingDays)} วัน**\nพื้นฐาน ${CFG.quotaMonths} เดือน + โบนัสสะสม **${reward.bonusDays} วัน** จาก ${reward.bonusYears} ปีที่ไม่พักและโรลครบทุกเดือน\nโบนัสจะเพิ่มให้เมื่อสิ้นปีที่ไม่พักเลยและมีข้อความโรลอย่างน้อยเดือนละ 1 ครั้ง\n\n**ระหว่างพัก**\n${BENEFITS}\n\nกรอกระยะเวลาเป็นวัน ครั้งละไม่เกิน ${CFG.maxStintMonths} เดือนปฏิทิน และไม่มีคูลดาวน์`));
  }

  if (sub === "end") {
    const [row] = await q("select id,started_at from rest_stints where user_id=? and ended_at is null and started_at<=? and ends_at>? order by id desc limit 1", [uid, sqlTime(now), sqlTime(now)]);
    if (!row) return say("ท่านไม่ได้อยู่ในช่วงพัก");
    // คำสั่งเริ่มผิดพลาดภายใน 10 นาทีให้ยกเลิกช่วงพักนั้นเหมือนรุ่นเก่า
    if (now - parseSql(row.started_at) < 10 * 60e3) {
      await q("delete from rest_stints where id=?", [row.id]);
      await recordResumption(row.id, uid, row.started_at, now);
    } else {
      await q("update rest_stints set ended_at=? where id=?", [sqlTime(now), row.id]);
      await recordResumption(row.id, uid, row.started_at, now);
    }
    const after = quotaState(await stintsOf(uid), now, CFG.quotaMonths, TZN, bonusDays);
    return say(card(COL.up, "ยุติการแช่แข็งแล้ว", `สกุลเงินกลับเข้าสู่ระบบตามปกติจากเวลาปัจจุบัน โดยไม่ประมวลผลช่วงที่พักย้อนหลัง\nโควต้าปีนี้เหลือ **${d1(after.remainingDays)} วัน** (โบนัสสะสม ${bonusDays} วัน)`));
  }

  if (sub !== "start") return say("ไม่รู้จักคำสั่งย่อยของ /rest");
  if (!(await enabledNow())) return say("ระบบพักสกุลเงินปิดใช้งานอยู่ในขณะนี้");
  if (!own) return say("ระบบพักใช้ได้เฉพาะเจ้าของสกุลเงินประเทศ RP");
  const days = i.options.getInteger("days");
  const plan = planStint(stints, now, days, { bonusDays }, TZN);
  if (!plan.ok) return say(plan.why);
  const [snapshot] = await q(`insert into rest_stints (user_id,started_at,ends_at,currency_code,frozen_rate)
    select ?,?,?,c.code,c.rate from currencies c
    where c.owner_id=? and c.code=? and coalesce(c.kind,'rp')='rp'
      and not exists (select 1 from rest_stints r where r.user_id=? and r.started_at<=datetime('now') and r.ends_at>datetime('now')
        and (r.ended_at is null or r.ended_at>datetime('now')))
    returning id,started_at,currency_code,frozen_rate`,
    [uid, sqlTime(plan.from), sqlTime(plan.to), uid, own.code, uid]);
  if (!snapshot) return say("ไม่สามารถเริ่มพักได้ เนื่องจากข้อมูลสกุลเงินเปลี่ยนแปลงหรือมีช่วงพักที่กำลังใช้งานอยู่ กรุณาตรวจ /rest status แล้วลองอีกครั้ง");
  const frozenRate = Number(snapshot.frozen_rate);
  const fromMs = parseSql(snapshot.started_at), toMs = parseSql(plan.to);
  const after = quotaState([...stints, { from: fromMs, to: toMs }], now, CFG.quotaMonths, TZN, bonusDays);
  return say(card(COL.blue, `เริ่มแช่แข็ง ${snapshot.currency_code} แล้ว · ${days} วัน`,
    `อัตราแลกเปลี่ยนถูกตรึง ณ **${frozenRate.toLocaleString("en-US")} USD** ตั้งแต่นี้จนถึง ${ts(toMs)} (${rel(toMs)})\nระยะเวลาที่เลือก **${days} วัน** · โควต้าปี ${after.year} เหลือ **${d1(after.remainingDays)} วัน** (โบนัสสะสม ${bonusDays} วัน)\n\n**ระหว่างพัก**\n${BENEFITS}\n\nยุติการพักก่อนกำหนดได้ด้วย /rest end`));
}

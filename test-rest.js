import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DAY, monthBounds, tzOffsetMs, overlapMs, toStint, restedMs, idleDaysAdjusted, isRestingAt, quotaState, planStint } from "./rest.js";
import { decayTarget } from "./inactivity-decay.js";

const BKK = "Asia/Bangkok", T = (s) => Date.parse(s);
const cfg = { quotaDays: 14, maxStintDays: 14, maxStintsPerMonth: 4 };

// เดือนตามเวลาไทย: 1 ธ.ค. 00:00 (UTC+7) = 30 พ.ย. 17:00 UTC
assert.equal(tzOffsetMs(T("2026-12-16T03:00:00Z"), BKK), 7 * 3600e3);
const dec = monthBounds(T("2026-12-16T03:00:00Z"), BKK);
assert.equal(new Date(dec.start).toISOString(), "2026-11-30T17:00:00.000Z");
assert.equal(new Date(dec.end).toISOString(), "2026-12-31T17:00:00.000Z");
assert.equal(new Date(monthBounds(T("2026-12-31T16:59:00Z"), BKK).start).toISOString(), "2026-11-30T17:00:00.000Z", "สิ้นเดือนยังอยู่ในเดือนเดิม");
assert.equal(new Date(monthBounds(T("2026-12-31T17:00:00Z"), BKK).start).toISOString(), "2026-12-31T17:00:00.000Z", "เที่ยงคืนไทยขึ้นเดือนใหม่");
assert.equal(overlapMs(0, 10, 5, 20), 5);
assert.equal(overlapMs(0, 4, 5, 20), 0);

// แถวฐานข้อมูล: กลับมาก่อนกำหนดใช้เวลาที่จบจริง วันที่เหลือคืนโควต้า
const row = { started_at: "2026-12-10 00:00:00", ends_at: "2026-12-20 00:00:00", ended_at: null };
assert.equal(toStint(row).to - toStint(row).from, 10 * DAY);
assert.equal(toStint({ ...row, ended_at: "2026-12-13 00:00:00" }).to - toStint(row).from, 3 * DAY);
assert.equal(toStint({ ...row, ended_at: "2027-01-01 00:00:00" }).to, T("2026-12-20T00:00:00Z"), "ไม่นับเกินกำหนดเดิม");

// นาฬิกาวันที่เงียบหยุดระหว่างพัก: เงียบ 10 วัน ในนั้นพัก 6 วัน = เงียบจริง 4 วัน
const last = T("2026-12-01T00:00:00Z"), now = T("2026-12-11T00:00:00Z");
const rest6 = [{ from: T("2026-12-03T00:00:00Z"), to: T("2026-12-09T00:00:00Z") }];
assert.equal(idleDaysAdjusted(last, now, rest6), 4);
assert.equal(idleDaysAdjusted(last, now, []), 10);
assert.equal(idleDaysAdjusted(last, now, [{ from: T("2026-11-01T00:00:00Z"), to: T("2026-11-20T00:00:00Z") }]), 10, "ช่วงพักก่อนความเคลื่อนไหวล่าสุดไม่เกี่ยว");
// ผลต่อค่าเงิน: เงียบนาน 20 วันแต่พัก 14 วัน อ่อนตัวน้อยกว่าไม่พักมาก
assert.ok(decayTarget(idleDaysAdjusted(0, 20 * DAY, [{ from: 3 * DAY, to: 17 * DAY }])) < decayTarget(20) / 10);
assert.equal(decayTarget(idleDaysAdjusted(0, 20 * DAY, [{ from: 3 * DAY, to: 17 * DAY }])), 0, "เงียบจริง 6 วัน ยังอยู่ในช่วงปลอดภัย 7 วัน");
assert.ok(isRestingAt(rest6, T("2026-12-05T00:00:00Z")) && !isRestingAt(rest6, T("2026-12-09T00:00:00Z")));

// โควต้าเดือนละ 14 วัน
const at = T("2026-12-16T03:00:00Z");
assert.equal(planStint([], at, 7, cfg, BKK).ok, true);
assert.equal(planStint([], at, 15, cfg, BKK).ok, false);
assert.equal(planStint([], at, 0, cfg, BKK).ok, false);
assert.equal(planStint([], at, 1.5, cfg, BKK).ok, false);
{
  const used = [{ from: T("2026-12-02T00:00:00Z"), to: T("2026-12-10T00:00:00Z") }]; // ใช้ไป 8 วัน
  assert.equal(quotaState(used, at, 14, BKK).remainingDays, 6);
  assert.equal(planStint(used, at, 6, cfg, BKK).ok, true);
  const over = planStint(used, at, 7, cfg, BKK);
  assert.equal(over.ok, false);
  assert.match(over.why, /เหลือ 6\.0 วัน/);
  assert.match(planStint([{ from: at - 3 * DAY, to: at + 2 * DAY }], at, 1, cfg, BKK).why, /พักอยู่แล้ว/);
  // กลับมาก่อนกำหนด คืนวันที่ไม่ได้ใช้ ทำให้ขอใหม่ได้
  const ended = [{ from: T("2026-12-02T00:00:00Z"), to: T("2026-12-04T00:00:00Z") }];
  assert.equal(quotaState(ended, at, 14, BKK).remainingDays, 12);
}
// ไม่เกิน 4 ครั้งต่อเดือน
{
  const four = [2, 4, 6, 8].map(d => ({ from: T(`2026-12-0${d}T00:00:00Z`), to: T(`2026-12-0${d}T06:00:00Z`) }));
  assert.match(planStint(four, at, 1, cfg, BKK).why, /4 ครั้ง/);
}
// ข้ามเดือน: นับวันตามเดือนที่ตกอยู่ และเดือนหน้าไม่ถูกใช้ล่วงหน้าเกินโควต้า
{
  const end = T("2026-12-30T00:00:00Z");
  const decUsed = [{ from: T("2026-12-01T00:00:00Z"), to: T("2026-12-13T12:00:00Z") }];   // ใช้ ~12.5 วันในเดือนนี้
  assert.equal(planStint(decUsed, end, 3, { ...cfg, maxStintsPerMonth: 9 }, BKK).ok, false, "ส่วนที่ตกในเดือนนี้เกินโควต้า");
  assert.equal(planStint([], end, 14, cfg, BKK).ok, true, "ข้ามเดือนได้ ถ้าแต่ละเดือนไม่เกินโควต้า");
}

// การเชื่อมกับระบบเดิม
const read = f => readFile(new URL(`./${f}`, import.meta.url), "utf8");
const [drift, attack, worldbank, pressure, events, index, schema, rules] = await Promise.all(["drift.js", "attack.js", "worldbank.js", "pressure.js", "events.js", "index.js", "schema.js", "rules.js"].map(read));
assert.match(drift, /idleDaysAdjusted\(act, Date\.now\(\), rests\.get\(c\.owner_id\)\)/, "ค่าเงินไม่อ่อนตัวเพราะเงียบระหว่างพัก");
assert.match(attack, /resting\.has\(userId\)/);
assert.match(attack, /resting\.has\(target\.owner_id\)/, "ผู้พักไม่ถูกโจมตี");
assert.match(worldbank, /restIdleDays\(c\.owner_id/);
assert.match(pressure, /restingNow\(\)\)\.has\(c\.owner_id\)/);
assert.match(events, /!resting\.has\(c\.owner_id\)/);
assert.match(index, /rest\.commands/);
assert.match(index, /COMMAND_HANDLERS = \[[^\]]*\brest\b[^\]]*\]/);
assert.match(schema, /create table if not exists rest_stints/);
assert.match(rules, /rest: Object\.freeze\(\{/);
console.log("PASS rest: monthly quota, early-return refund, month boundaries, idle clock freeze, protection hooks");

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  DAY, yearBounds, addCalendarMonths, tzOffsetMs, overlapMs, toStint,
  restedMs, idleDaysAdjusted, isRestingAt, quotaState, planStint, planExtension,
} from "./rest.js";
import { decayTarget } from "./inactivity-decay.js";

const BKK = "Asia/Bangkok", T = s => Date.parse(s);
const cfg = { quotaMonths: 7, maxStintMonths: 3, maxStintDays: 92 };

// เวลาไทยและปีปฏิทิน
assert.equal(tzOffsetMs(T("2026-12-16T03:00:00Z"), BKK), 7 * 3600e3);
const y2026 = yearBounds(T("2026-12-16T03:00:00Z"), BKK);
assert.equal(new Date(y2026.start).toISOString(), "2025-12-31T17:00:00.000Z");
assert.equal(new Date(y2026.end).toISOString(), "2026-12-31T17:00:00.000Z");
assert.equal(yearBounds(T("2026-12-31T16:59:00Z"), BKK).year, 2026);
assert.equal(yearBounds(T("2026-12-31T17:00:00Z"), BKK).year, 2027);

// เพิ่มเดือนปฏิทิน โดยไม่เลื่อนวันเกินจำนวนวันของเดือนปลายทาง
assert.equal(new Date(addCalendarMonths(T("2026-01-31T03:00:00Z"), 3, BKK)).toISOString(), "2026-04-30T03:00:00.000Z");
assert.equal(new Date(addCalendarMonths(T("2026-10-31T03:00:00Z"), 3, BKK)).toISOString(), "2027-01-31T03:00:00.000Z");
assert.equal(overlapMs(0, 10, 5, 20), 5);
assert.equal(overlapMs(0, 4, 5, 20), 0);

// ข้อมูลการพักรุ่นเก่าใน rest_stints ยังอ่านและนับได้ตามเวลาจริง
const oldRow = { started_at: "2026-12-10 00:00:00", ends_at: "2026-12-24 00:00:00", ended_at: null };
assert.equal(toStint(oldRow).to - toStint(oldRow).from, 14 * DAY);
assert.equal(toStint({ ...oldRow, ended_at: "2026-12-13 00:00:00" }).to - toStint(oldRow).from, 3 * DAY);
assert.equal(toStint({ ...oldRow, ended_at: "2027-01-01 00:00:00" }).to, T("2026-12-24T00:00:00Z"));

// นาฬิกาวันที่เงียบหยุดระหว่างพัก
const last = T("2026-12-01T00:00:00Z"), now = T("2026-12-11T00:00:00Z");
const rest6 = [{ from: T("2026-12-03T00:00:00Z"), to: T("2026-12-09T00:00:00Z") }];
assert.equal(idleDaysAdjusted(last, now, rest6), 4);
assert.equal(idleDaysAdjusted(last, now, []), 10);
assert.equal(idleDaysAdjusted(last, now, [{ from: T("2026-11-01T00:00:00Z"), to: T("2026-11-20T00:00:00Z") }]), 10);
assert.equal(decayTarget(idleDaysAdjusted(0, 20 * DAY, [{ from: 3 * DAY, to: 17 * DAY }])), 0);
assert.ok(isRestingAt(rest6, T("2026-12-05T00:00:00Z")) && !isRestingAt(rest6, T("2026-12-09T00:00:00Z")));

// โควต้ารวม 7 เดือนต่อปี แต่ช่องกรอกเป็นวัน: 3 วันต้องใช้ได้ และเพดานจริงไม่เกิน 3 เดือนปฏิทิน
const at = T("2026-06-16T03:00:00Z");
assert.equal(planStint([], at, 3, cfg, BKK).ok, true);
assert.equal(planStint([], at, 92, cfg, BKK).ok, true);
assert.equal(planStint([], at, 93, cfg, BKK).ok, false);
assert.equal(planStint([], at, 0, cfg, BKK).ok, false);
assert.equal(planStint([], at, 1.5, cfg, BKK).ok, false);
{
  const usedFiveMonths = [{ from: T("2026-01-01T00:00:00Z"), to: T("2026-06-01T00:00:00Z") }];
  const state = quotaState(usedFiveMonths, at, 7, BKK);
  assert.ok(Math.abs(state.usedMonths - 5) < 0.04);
  assert.ok(Math.abs(state.remainingMonths - 2) < 0.04);
  assert.equal(planStint(usedFiveMonths, at, 60, cfg, BKK).ok, true);
  const over = planStint(usedFiveMonths, at, 90, cfg, BKK);
  assert.equal(over.ok, false);
  assert.match(over.why, /เหลือ .* วัน/);
  const base = quotaState([], at, 7, BKK, 0);
  const withBonus = quotaState([], at, 7, BKK, 10);
  assert.ok(Math.abs((withBonus.remainingDays - base.remainingDays) - 10) < 1e-6);
  assert.equal(planStint(usedFiveMonths, at, 70, { ...cfg, bonusDays: 10 }, BKK).ok, true);
  assert.match(planStint([{ from: at - DAY, to: at + DAY }], at, 1, cfg, BKK).why, /กำลังพัก/);
}

// ข้ามปี: ใช้โควต้าเฉพาะส่วนของปีที่ช่วงพักทับอยู่
{
  const lateYear = T("2026-10-31T03:00:00Z");
  const plan = planStint([], lateYear, 92, cfg, BKK);
  assert.equal(plan.ok, true);
  assert.equal(new Date(plan.to).toISOString(), "2027-01-31T03:00:00.000Z");
}

// ไม่มีคูลดาวน์: เมื่อช่วงก่อนหน้าจบแล้ว เริ่มช่วงใหม่ได้ทันที
{
  const oneMonth = [{ from: T("2026-01-01T00:00:00Z"), to: T("2026-02-01T00:00:00Z") }];
  const next = T("2026-02-01T00:00:01Z");
  assert.equal(planStint(oneMonth, next, 3, cfg, BKK).ok, true);
}

// ต่อช่วงพักเดิมถึงเพดาน 3 เดือน โดยต้องผ่านโควต้าปีเดียวกัน
{
  const start = T("2026-01-01T00:00:00Z"), oldEnd = T("2026-01-15T00:00:00Z");
  const all = [{ from: start, to: oldEnd }];
  const maxEnd = addCalendarMonths(start, 3, BKK);
  assert.equal(planExtension(all, oldEnd, maxEnd, cfg, BKK).ok, true);
  const almostQuota = [{ from: T("2026-01-01T00:00:00Z"), to: T("2026-07-15T00:00:00Z") }];
  assert.equal(planExtension(almostQuota, oldEnd, maxEnd, cfg, BKK).ok, false);
}

// เชื่อมกับระบบหลักและ trigger ระดับฐานข้อมูล
const read = f => readFile(new URL(`./${f}`, import.meta.url), "utf8");
const [drift, attack, worldbank, pressure, events, index, schema, rules, locales, agentActions, rest] = await Promise.all(
  ["drift.js", "attack.js", "worldbank.js", "pressure.js", "events.js", "index.js", "schema.js", "rules.js", "command-locales.js", "agent-actions.js", "rest.js"].map(read));
assert.match(drift, /frozenCodesNow\(\)/, "ตลาดโลกไม่ขยับสกุลเงินที่แช่แข็ง");
assert.match(drift, /frozenCodes\.has\(String\(c\.code\)/);
assert.match(attack, /isCurrencyFrozen\(attacker\.code\)/);
assert.match(attack, /isCurrencyFrozen\(target\.code\)/, "สกุลเงินที่พักไม่ถูกโจมตี");
assert.match(attack, /isCurrencyFrozen\(plan\.attacker_code\)/, "แผนโจมตีค้างถูกหยุด");
assert.match(worldbank, /frozenCodes\.has\(String\(c\.code\)/);
assert.match(pressure, /frozen\.has\(code\)/);
assert.match(events, /isCurrencyFrozen\(ev\.code\)/);
assert.match(events, /r\.currency_code=awb_events\.code/);
assert.match(index, /rest\.frozenCodesNow\(\)/, "รอบวิเคราะห์ข้ามสกุลเงินที่แช่แข็ง");
assert.match(index, /rest\.sendUpgradeOffers/);
assert.match(index, /kind === "rest"/);
assert.match(index, /rest\.isCurrencyFrozen\(code\)/, "ตลาดเทรดถูกปิดสำหรับสกุลเงินที่พัก");
assert.match(agentActions, /frozenActionCurrency\(actionType, payload\)/, "Agent ปิดคำขอที่เกี่ยวข้องกับสกุลเงินที่พัก");
assert.match(agentActions, /frozenActionCurrency\(row\.action_type, payload\)/, "Agent ตรวจ freeze ซ้ำตอนอนุมัติ");
assert.match(schema, /create table if not exists rest_stints/);
assert.match(schema, /create table if not exists rest_upgrade_offers/);
assert.match(schema, /trg_rest_freeze_currency_row/);
assert.match(schema, /trg_rest_freeze_rate_history/);
assert.match(schema, /trg_rest_freeze_analysis_log/);
assert.match(schema, /trg_rest_freeze_phase_claim/);
assert.match(schema, /rest_upgrade_cutoff/);
assert.match(rules, /quotaMonths: 7/);
assert.match(rules, /annualBonusDays: 10/);
assert.match(rules, /maxStintMonths: 3/);
assert.match(rules, /maxStintDays: 92/);
assert.match(locales, /rest\/start\/days/);
assert.match(rest, /setName\("days"\)/);
assert.match(rest, /กรอกระยะเวลาเป็นวัน/);
console.log("PASS rest: day input, 7-month annual quota + accrued 10-day bonus, max 3 calendar months, no cooldown, legacy continuity, freeze guards and upgrade DM route");

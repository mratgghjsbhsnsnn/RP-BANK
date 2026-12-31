// ระบบวิเคราะห์ใหม่ทั้งระบบ (reanalysis.js) และสรุปผลย้อนหลัง (reanalyze.js): ความปลอดภัยของข้อมูลเดิมและขนาดคำสั่ง D1
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chunkD1Rows } from "../src/core/d1-batching.js";
import { chunkHistoricalItems } from "../src/ai/history-ai.js";
import { ARCHIVE_TABLES, idToMs, msToId, commands } from "../src/ai/reanalysis.js";

const read = name => readFileSync(new URL(name, import.meta.url), "utf8");
const index = read("../index.js"), reanalysis = read("../src/ai/reanalysis.js"), reanalyze = read("../src/ai/reanalyze.js");

// D1: ทุกชุดต้องไม่เกินเพดานตัวแปร
for (const columns of [3, 4, 7, 11]) {
  const input = Array.from({ length: 257 }, (_, i) => i);
  const batches = chunkD1Rows(input, columns);
  assert.deepEqual(batches.flat(), input, `chunking must preserve every row for ${columns} columns`);
  assert.ok(batches.every(batch => batch.length * columns <= 90));
}
assert.match(reanalyze, /chunkD1Rows\(runIds, 1\)/, "รอบสะสมเกิน 100 ต้องไม่ทำให้คำสั่ง in (...) ล้ม");

// ลำดับเวลา: แปลงระหว่าง Discord snowflake กับเวลาได้ทั้งสองทิศทาง
const now = Date.UTC(2026, 11, 1, 3, 0, 0);
assert.equal(idToMs(msToId(now)), now);

// ข้อความย้อนหลังถูกแบ่งเป็นชิ้นที่มีขนาดจำกัด ไม่ทิ้งข้อความ และตัดโพสต์ยาวเป็นส่วนต่อเนื่อง
{
  const items = Array.from({ length: 40 }, (_, i) => ({ n: i + 1, text: `#${i + 1} ` + "ประกาศ".repeat(120) }));
  items.push({ n: 41, text: "#41 " + "ยาว".repeat(3000) });
  const pieces = chunkHistoricalItems(items, 3200);
  assert.ok(pieces.length > 10);
  const covered = new Set(pieces.flatMap(p => p.items.map(i => i.n)));
  assert.equal(covered.size, 41);
  assert.ok(pieces.every(p => p.items.reduce((sum, i) => sum + i.text.length + 1, 0) <= 3300));
}

// ความปลอดภัยของการวิเคราะห์ใหม่: สำรองตารางผลวิเคราะห์ก่อน ยืนยันด้วยข้อความ ย้อนกลับได้ และปิดคำสั่งอื่นระหว่างทำงาน
for (const table of ["rate_history", "analysis_runs", "analysis_log", "events", "reactions"]) assert.ok(ARCHIVE_TABLES.includes(table), `${table} ต้องถูกสำรอง`);
const names = new Set(commands.flatMap(c => c.toJSON().options.map(o => o.name)));
for (const sub of ["schedule", "status", "cancel", "pause", "resume", "abort", "cleanup"]) assert.ok(names.has(sub), `/reanalyze ${sub} ต้องมี`);
assert.match(reanalysis, /const CONFIRM = "REANALYZE ALL"/);
assert.match(index, /\["reanalyze", "serveradmin"\]\.includes\(i\.commandName\)/, "ระหว่างวิเคราะห์ใหม่ทั้งระบบ เหลือเฉพาะ /reanalyze และ /serveradmin");
console.log("PASS full-system reanalysis: D1-safe batching, bounded history chunks, archive safety and command lockout");

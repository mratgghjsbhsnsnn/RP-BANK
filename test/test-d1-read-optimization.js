import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { d1Report } from "../src/core/lib.js";

const [lib, index, schema] = await Promise.all(["lib.js", "index.js", "schema.js"].map(f => readFile(new URL(`./${f}`, import.meta.url), "utf8")));

// ตัววัดโควตา D1: นับ rows_read/rows_written ต่อคำสั่ง เข้าโหมดประหยัดก่อนโควตาหมด และดูได้ด้วย /dbusage
assert.match(lib, /meta\?*\.rows_read|m\?\.rows_read/);
assert.match(lib, /meta\?*\.rows_written|m\?\.rows_written/);
assert.match(lib, /const liteMode = /);
const report = d1Report();
assert.ok(Number.isFinite(report.reads) && Number.isFinite(report.writes) && report.limitW > 0 && report.limitR > 0);
assert.equal(typeof report.lite, "boolean");
assert.match(index, /setName\("dbusage"\)/);

// ดัชนีที่งานหลักต้องใช้ และการสร้างดัชนีต้องไม่พังเมื่อฐานข้อมูลเดิมไม่มีคอลัมน์
for (const name of ["ix_ev_msg", "ix_rx_msg", "ix_rh_code_id", "ix_al_run_code", "ix_al_code_run", "ix_rep_code", "ix_cur_owner"]) {
  assert.match(schema, new RegExp(`"${name}"`), `missing index ${name}`);
}
assert.match(schema, /cols\.every\(column => columns\.has\(column\)\)/);
assert.match(schema, /export async function ensureIndexes/);

// ตารางที่เพิ่มในรุ่นนี้มีดัชนีของตัวเอง
assert.match(schema, /ix_ticket_room_active/);
assert.match(schema, /ix_ticket_room_channel/);
assert.match(schema, /ix_mineral_history_key/);

// งานตามเวลาไม่ใช้ setInterval ซ้อนกัน: วิเคราะห์ด้วย cron รายชั่วโมงผ่าน G (ข้ามเมื่อระบบยังไม่พร้อม/กำลังวิเคราะห์ใหม่ทั้งระบบ)
assert.match(index, /cron\.schedule\("0 \* \* \* \*", G\(ensureDaily\)/);
assert.doesNotMatch(index, /setInterval\(G\(ensureDaily/);
assert.doesNotMatch(index, /setInterval\(G\(minerals\.tick/, "ตลาดแร่ต้องขยับตามรอบวิเคราะห์ ไม่มีตัวจับเวลาแยก");
assert.match(index, /const G = fn => \(\.\.\.a\) => \(!databaseReady \|\| ra\.isBusy\(\) \? undefined/);
console.log("PASS D1 usage: metering, indexes, guarded schedulers");

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { chunkD1Rows, D1_SAFE_BIND_VARIABLES } from "./d1-batching.js";

assert.equal(D1_SAFE_BIND_VARIABLES, 90);
for (const columns of [3, 4, 6, 7, 11]) {
  const rows = Array.from({ length: 1001 }, (_, index) => ({ index }));
  const batches = chunkD1Rows(rows, columns);
  assert.deepEqual(batches.flat(), rows);
  assert.ok(batches.every(batch => batch.length * columns <= D1_SAFE_BIND_VARIABLES));
}
assert.equal(chunkD1Rows(Array.from({ length: 100 }, (_, i) => i), 11).length, 13);
assert.equal(chunkD1Rows(Array.from({ length: 100 }, (_, i) => i), 4).length, 5);
assert.throws(() => chunkD1Rows(null, 4), /array/);
assert.throws(() => chunkD1Rows([], 0), /positive integer/);
assert.throws(() => chunkD1Rows([], 11, 10), /at least one complete row/);

const read = name => readFileSync(new URL(`./${name}`, import.meta.url), "utf8");
const index = read("index.js");
// ทุกจุดที่บันทึกหลายแถวในรอบเดียวของบัฟเฟอร์แชต ต้องผ่านตัวแบ่งชุดกลาง (events 7 คอลัมน์, members 4, reactions 3)
for (const marker of ["chunkD1Rows(rs, 7)", "chunkD1Rows(ms, 4)", "chunkD1Rows(rr.slice(k, j), 3)"]) {
  assert.ok(index.includes(marker), `missing safe D1 batching at ${marker}`);
}
assert.ok(read("reanalyze.js").includes("chunkD1Rows(runIds, 1)"), "สรุปผลวิเคราะห์ย้อนหลังต้องแบ่งรายการ run id เป็นชุด");
assert.ok(read("minerals.js").includes("chunkD1Rows(items, FIELDS.length)"), "ตารางแร่ต้องแบ่งชุดตามจำนวนคอลัมน์");

// ไฟล์ใดสร้างคำสั่ง insert หลายแถวด้วย placeholder ต้อง import ตัวแบ่งชุดกลาง (ยกเว้นที่ตรวจขนาดชุดเองและระบุไว้ที่นี่)
const OWN_BOUND = new Set(["event-catalog.js", "schema.js"]);
const multiRow = /map\(\(\) => ["'`]\(\?/;
for (const file of readdirSync(new URL(".", import.meta.url)).filter(f => f.endsWith(".js") && !f.startsWith("test-"))) {
  if (["auto.js", "community.js", "panels.js", "volatility.js"].includes(file)) continue; // โมดูลรุ่นเก่าที่ไม่ได้ถูกโหลดแล้ว
  const text = read(file);
  if (multiRow.test(text) && !OWN_BOUND.has(file)) assert.match(text, /from "\.\/d1-batching\.js"/, `${file} สร้าง insert หลายแถวแต่ไม่ใช้ chunkD1Rows`);
}
console.log("PASS D1 batching: parameter ceiling respected, row order and count preserved, and every multi-row insert uses the shared batcher");

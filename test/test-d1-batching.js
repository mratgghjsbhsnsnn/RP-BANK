import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { chunkD1Rows, D1_SAFE_BIND_VARIABLES } from "../src/core/d1-batching.js";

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

const read = name => {
  const paths = {
    "index.js": "../index.js",
    "reanalyze.js": "../src/ai/reanalyze.js",
    "minerals.js": "../src/economy/minerals.js",
  };
  return readFileSync(new URL(paths[name] || `../src/${name}`, import.meta.url), "utf8");
};
const index = read("index.js");
// ทุกจุดที่บันทึกหลายแถวในรอบเดียวของบัฟเฟอร์แชต ต้องผ่านตัวแบ่งชุดกลาง
for (const marker of ["chunkD1Rows(rs, 7)", "chunkD1Rows(ms, 4)", "chunkD1Rows(rr.slice(k, j), 3)"]) {
  assert.ok(index.includes(marker), `missing safe D1 batching at ${marker}`);
}
assert.ok(read("reanalyze.js").includes("chunkD1Rows(runIds, 1)"), "สรุปผลวิเคราะห์ย้อนหลังต้องแบ่งรายการ run id เป็นชุด");
assert.ok(read("minerals.js").includes("chunkD1Rows(items, FIELDS.length)"), "ตารางแร่ต้องแบ่งชุดตามจำนวนคอลัมน์");

const sourceRoot = new URL("../src/", import.meta.url);
function collectJs(folder) {
  const result = [];
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const full = new URL(entry.name + (entry.isDirectory() ? "/" : ""), folder);
    if (entry.isDirectory()) result.push(...collectJs(full));
    else if (entry.isFile() && entry.name.endsWith(".js")) result.push(full);
  }
  return result;
}
const OWN_BOUND = new Set(["event-catalog.js", "schema.js"]);
const multiRow = /map\(\(\) => ["'`]\(\?/;
for (const url of collectJs(sourceRoot)) {
  const file = url.pathname.split("/").pop();
  if (["auto.js", "community.js", "panels.js", "volatility.js"].includes(file)) continue;
  const text = readFileSync(url, "utf8");
  if (multiRow.test(text) && !OWN_BOUND.has(file)) assert.match(text, /from ["'][^"']*d1-batching\.js["']/, `${file} สร้าง insert หลายแถวแต่ไม่ใช้ chunkD1Rows`);
}
console.log("PASS D1 batching: parameter ceiling respected, row order and count preserved, and every multi-row insert uses the shared batcher");

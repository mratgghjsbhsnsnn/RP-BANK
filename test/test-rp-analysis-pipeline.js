import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const indexSource = readFileSync(new URL("../index.js", import.meta.url), "utf8");
const chatFilterSource = readFileSync(new URL("../src/features/chatfilter.js", import.meta.url), "utf8");
const replaySource = readFileSync(new URL("../src/ai/reanalysis.js", import.meta.url), "utf8");

test("every collected message, including keepAlways notes, is submitted to AI classification", () => {
  assert.match(chatFilterSource, /const toCheck = raw\.items;/);
  assert.match(chatFilterSource, /classifyChat\(toCheck\)/);
  assert.match(chatFilterSource, /reviewedCount = classified\.reviewed\.size/);
});

test("reviewed Discord messages receive the brain reaction after a successful analysis round", () => {
  assert.match(indexSource, /await message\.react\("🧠"\)/);
  assert.match(indexSource, /await markReviewedMessages\(reviewedMessageRefs\)/);
  assert.match(indexSource, /if \(!failed && !run\.replay\)/);
});

test("panel analysis retries missing affected-country estimates instead of silently treating them as zero", () => {
  assert.match(indexSource, /const missingDirect = expectedDirect\.filter/);
  assert.match(indexSource, /if \(missingDirect\.length\)/);
  assert.match(indexSource, /PANEL_INCOMPLETE/);
});

test("panel factor enrichment happens before the high-impact review stage", () => {
  const enrich = indexSource.indexOf("ผสานปัจจัยที่คณะผู้เชี่ยวชาญให้ค่ารายประเทศ");
  const review = indexSource.indexOf("ผลเบื้องต้นที่เกิน 4% ต้องผ่าน AI red-team");
  assert.ok(enrich >= 0 && review > enrich);
});


test("historical replay keeps short roleplay messages for AI classification", () => {
  assert.doesNotMatch(replaySource, /if \(!substantive\(text\)\)/);
  assert.match(replaySource, /ส่งข้อความสั้น\/คำติดปากให้ตัวคัดกรอง AI/);
});

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { expandNeighbors, chunkInput, mergeIssues, cleanIssue, substantive } from "../src/features/chatfilter.js";
import { MAX_MESSAGE_CHARS, ISSUE_CHUNK_CHARS, MAX_MESSAGES_PER_SOURCE, MAX_MESSAGES_PER_RUN } from "../src/ai/analysis-policy.js";

assert.ok(MAX_MESSAGE_CHARS >= 4000 && ISSUE_CHUNK_CHARS >= 10_000 && MAX_MESSAGES_PER_SOURCE >= 40 && MAX_MESSAGES_PER_RUN >= 400);

const item = (n, author, content, extra = {}) => ({ n, author, author_id: extra.uid ?? author, channel: extra.channel || "ห้องประชุม", content, msg_id: `m${n}`, ref_id: extra.ref || null, text: `#${n} [x] ${author}: ${content}` });

// consecutive posts of one author and reply chains are kept together with a classified event
{
  const order = [
    item(1, "A", "ประกาศปิดช่องแคบขนส่งน้ำมันทั้งหมดตั้งแต่วันนี้"),
    item(2, "A", "มาตรการนี้จะมีผลต่อผู้ซื้อทุกประเทศในภูมิภาค"),
    item(3, "B", "ขอเวลาเข้าประชุมเมื่อไหร่ครับ", { channel: "คุยเล่น" }),
    item(4, "C", "ประเทศเราขอคัดค้านและจะส่งกองเรือไปคุ้มกันเรือสินค้า", { ref: "m1" }),
    item(5, "D", "555555"),
  ];
  const kept = expandNeighbors(order, new Set([1]));
  assert.deepEqual([...kept].sort(), [1, 2, 4], "same-author follow-up and reply to the event are kept; unrelated chat is not");
}
// chunking: nothing is dropped, every chunk bounded, reactions follow their message, used messages are excluded
{
  const kept = Array.from({ length: 30 }, (_, i) => item(i + 1, "A" + (i % 3), "ข้อความยาว ".repeat(120)));
  const rlItems = [{ n: 2, text: "↳ ปฏิกิริยาต่อ #2" }, { n: 30, text: "↳ ปฏิกิริยาต่อ #30" }, { n: -5, contextOnly: true, text: "↳ ปฏิกิริยารอบใหม่" }];
  const chunks = chunkInput({ kept, rlItems }, new Set([3]), 14_000);
  assert.ok(chunks.length > 1);
  const covered = new Set(chunks.flatMap(c => [...c.valid].filter(n => n > 0)));
  assert.equal(covered.size, 29);
  assert.ok(!covered.has(3), "messages used by remedy assessment are not replayed");
  assert.ok(chunks.every(c => c.story.length <= 14_000 + 400));
  assert.match(chunks[0].react, /#2/);
  assert.match(chunks.at(-1).react, /#30/);
  assert.match(chunks.at(-1).react, /รอบใหม่/);
}
// merging duplicate issues from different chunks; invalid items are dropped instead of failing the whole answer
{
  const base = { kind: "sanction", credibility: 0.6, relevance: 0.7, affected: ["AAA"], related: ["BBB"] };
  const merged = mergeIssues([
    { ...base, headline: "คว่ำบาตรสินค้าเกษตร", detail: "สั้น", msgs: [1, 2] },
    { ...base, headline: "คว่ำบาตรสินค้าเกษตร ", detail: "รายละเอียดที่ยาวกว่ามาก", msgs: [9], credibility: 0.9, related: ["CCC"] },
    { ...base, headline: "ชื่ออื่น", detail: "x", msgs: [2], kind: "sanction" },
    { ...base, headline: "คนละเรื่อง", detail: "y", msgs: [40], affected: ["ZZZ"], kind: "trade" },
  ]);
  assert.equal(merged.length, 2);
  assert.deepEqual(merged[0].msgs, [1, 2, 9]);
  assert.equal(merged[0].credibility, 0.9);
  assert.equal(merged[0].detail, "รายละเอียดที่ยาวกว่ามาก");
  assert.deepEqual([...merged[0].related].sort(), ["BBB", "CCC"]);
  assert.equal(cleanIssue({ headline: "ok!", msgs: [1], credibility: 0.5, relevance: 2 }), false);
  assert.equal(cleanIssue({ headline: "ok!", msgs: [1], credibility: 0.5, relevance: 0.5 }), true);
}
assert.equal(substantive("555"), false);
assert.equal(substantive("ประกาศใช้ภาษีนำเข้าใหม่"), true);

const index = await readFile(new URL("../index.js", import.meta.url), "utf8");
assert.match(index, /bot\.on\(Events\.MessageUpdate/, "edited posts are captured");
assert.match(index, /function captureText\(m\)/);
assert.doesNotMatch(index, /text\.slice\(0, 1000\)/, "1000-character truncation is gone");
assert.match(index, /e\.footer\?\.text/);
assert.match(index, /messageSnapshots/);
assert.match(index, /const chunks = chunkInput\(inp0, rem\.used, ISSUE_CHUNK_CHARS\)/);
assert.doesNotMatch(index, /\.slice\(0, 30\)\s*\n\s*\.map\(\(x, n\) => \(\{ \.\.\.x, id: n \+ 1/);
console.log("PASS chat capture: long posts, embeds, edits, neighbour/reply retention, chunked extraction, issue merging");

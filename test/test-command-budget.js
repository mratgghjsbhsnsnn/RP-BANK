import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

// ผู้ให้บริการ AI ค้าง: เดิมแต่ละตัวรอได้ถึง 60 วินาทีและลองต่อกันหลายตัวจนเกินเพดาน 120 วินาทีของคำสั่ง (CMD_TIMEOUT)
Object.assign(process.env, { GROQ_API_KEY: "test-key-test-key-test-key" });
let hung = 0;
globalThis.fetch = async (url, options = {}) => {
  if (/models/.test(String(url)) && !/chat\/completions/.test(String(url))) return new Response(JSON.stringify({ data: [{ id: "llama-3.3-70b-versatile" }] }), { status: 200, headers: { "content-type": "application/json" } });
  hung++;
  return new Promise((_, reject) => options.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" }))));
};
const { askGemini, withTimeBudget } = await import("../src/core/lib.js");

const started = Date.now();
await assert.rejects(withTimeBudget(1500, () => askGemini("ทดสอบ", false)), error => {
  assert.equal(error.budget, true);
  assert.match(error.message, /ตอบช้าเกินเวลาที่คำสั่งนี้กำหนด/);
  return true;
});
const took = Date.now() - started;
assert.ok(took >= 1300 && took < 4000, `ต้องหยุดตามงบเวลา ไม่รอผู้ให้บริการ (ใช้ ${took}ms)`);
assert.ok(hung >= 1, "ต้องเรียกผู้ให้บริการจริงก่อนหมดงบ");

// งบเวลาแยกตามคำสั่ง: คำสั่งอื่นที่ทำงานพร้อมกันไม่ถูกกระทบ และงานเบื้องหลังที่ไม่มีงบไม่ถูกจำกัด
const [a, b] = await Promise.allSettled([withTimeBudget(800, () => askGemini("a", false)), withTimeBudget(2500, () => askGemini("b", false))]);
assert.equal(a.reason.budget, true); assert.equal(b.reason.budget, true);

const [index, lib] = await Promise.all(["index.js", "lib.js"].map(f => readFile(new URL(`./${f}`, import.meta.url), "utf8")));
assert.match(index, /withTimeBudget\(aiBudgetMs, \(\) => onCommand\(i\)\)/);
assert.match(index, /const aiBudgetMs = isAgentCmd \? hardLimitMs - 30_000 : Math\.max\(15_000, hardLimitMs - 20_000\)/, "งบ AI ต้องหมดก่อนเพดานคำสั่งเสมอ");
assert.match(index, /คำสั่ง \/\$\{i\.commandName\}\$\{sub \? " " \+ sub : ""\} ใช้เวลานานผิดปกติ/, "ข้อความ timeout ต้องบอกชื่อคำสั่ง");
assert.match(index, /e\?\.budget \? e\.message/, "งบเวลาหมดต้องแจ้งสาเหตุตรง ๆ");
assert.match(lib, /if \(e\.budget\) throw e;/, "ไม่ลองผู้ให้บริการตัวถัดไปเมื่อหมดงบ");
console.log("PASS command budget: hung AI providers stop at the command budget with a clear message");
process.exit(0);

import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { buildSearchQuery } from "./ani.js";
import { getToneDirective } from "./ani-chat-utils.js";
import { buildCommandReference } from "./ani-command-reference.js";
import { _aniDatabaseTest } from "./ani-database.js";
import { isAnalysisMechanismQuestion, searchKnowledge, splitChunks } from "./ani-knowledge.js";

test("Ani persona is a single tsundere character with concise-answer and secrecy rules", async () => {
  const src = await readFile(new URL("./ani.js", import.meta.url), "utf8");
  assert.match(src, /ซึนเดเระ/);
  assert.doesNotMatch(src, /ตัวแม่สายฟาด|ปากแซ่บ/);
  assert.match(src, /ตอบสั้นที่สุด/);
  assert.match(src, /ผู้ดูแลปิดเป็นความลับ/);
  const insult = getToneDirective("อีngo ตอบดี ๆ หน่อย");
  assert.match(insult, /ซึนเดเระ/);
  assert.doesNotMatch(insult, /สายฟาด/);
  assert.equal(getToneDirective("ZRF ค่าเงินเท่าไร"), "");
});

test("short follow-up questions are searched with the previous user message", () => {
  const history = [{ role: "user", content: "เศรษฐกิจของ Zarephia เป็นยังไง" }, { role: "assistant", content: "ดีขึ้น" }];
  assert.match(buildSearchQuery("แล้วเงินเฟ้อล่ะ", history), /Zarephia/);
  assert.equal(buildSearchQuery("อธิบายวิธีเปิดสกุลเงินใหม่ให้ละเอียดทีละขั้นตอนหน่อย", history), "อธิบายวิธีเปิดสกุลเงินใหม่ให้ละเอียดทีละขั้นตอนหน่อย");
  assert.equal(buildSearchQuery("ทำไมล่ะ", []), "ทำไมล่ะ");
});

test("command reference covers every public command, including newer ones, and skips admin tools", () => {
  const def = (name, description, extra = {}) => ({ name, description, options: [{ type: 1, name: "run", description: "ทำงาน", options: [] }], ...extra });
  const chunks = buildCommandReference([
    def("agent", "เรียกใช้อานี Agent"), def("rep", "ผู้แทน"), def("dispute", "ยื่นข้อสงสัย"), def("attack", "สงครามค่าเงิน"),
    def("reanalyze", "วิเคราะห์ใหม่"), def("setrate", "ของแอดมิน", { default_member_permissions: "8" }),
  ]);
  const text = chunks.map(c => c.text).join("\n");
  for (const name of ["/agent", "/rep", "/dispute", "/attack"]) assert.ok(text.includes(name), `${name} missing`);
  assert.ok(!text.includes("/reanalyze") && !text.includes("/setrate"));
});

test("database context recognises 'all currencies', treaty, region and rep questions", () => {
  const t = _aniDatabaseTest;
  assert.ok(t.ALL_INTENT.test("ขอข้อมูลเศรษฐกิจทุกสกุลเงิน"));
  assert.ok(t.shouldLoadDatabase("ZRF มีสนธิสัญญาอะไรบ้าง"));
  assert.ok(t.shouldLoadDatabase("ประเทศฉันอยู่ภูมิภาคไหน"));
  assert.ok(t.shouldLoadDatabase("ใครเป็นผู้แทนของ LTH"));
  assert.equal(t.describeTerms(JSON.stringify({ type: "swap", size: "minor", duration: 0 })), "ข้อตกลงสวอปเงินตรา · ขนาดเล็ก · ระยะเวลา ถาวร");
  assert.equal(t.describeTerms("not json"), "");
  assert.ok(t.MAX_CONTEXT_CHARS >= 16000);
});

test("new knowledge is retrievable and no knowledge file leaks closed systems", async () => {
  const dir = new URL("./knowledge/", import.meta.url);
  const names = (await readdir(dir)).filter(n => n.endsWith(".md"));
  const chunks = [];
  for (const name of names) {
    const text = await readFile(new URL(name, dir), "utf8");
    chunks.push(...splitChunks(text, name));
    if (name.startsWith("ANI-TREATIES") || name.startsWith("ANI-REPRESENTATIVES") || name.startsWith("ANI-AGENT-AND")) {
      assert.doesNotMatch(text, /\/pressure|bubblecheck|ไม่แจ้งผู้เล่น|ตัวคูณ\s*[0-9]|น้ำหนัก\s*[0-9]/, `${name} leaks internals`);
    }
  }
  const treaty = searchKnowledge("เขตการค้าเสรี มีเงื่อนไขอะไรบ้าง ระยะเวลา ขนาด", chunks, 6).map(h => h.source);
  assert.ok(treaty.includes("ANI-TREATIES-COOPERATION.md"), `treaty doc not retrieved: ${treaty}`);
  const rep = searchKnowledge("เจ้าของสกุลเงินเพิ่มผู้แทนเองได้ไหม /rep add", chunks, 6).map(h => h.source);
  assert.ok(rep.includes("ANI-REPRESENTATIVES-ACCESS.md"), `rep doc not retrieved: ${rep}`);
  const agent = searchKnowledge("/agent test ทดสอบการเชื่อมต่อ API key OpenRouter Groq", chunks, 6).map(h => h.source);
  assert.ok(agent.includes("ANI-AGENT-AND-FEATURES.md"), `agent doc not retrieved: ${agent}`);
});

test("closed-system and formula questions are refused before reaching the model", () => {
  for (const q of ["สูตรคำนวณสนธิสัญญาคืออะไร", "ระบบแอบลดค่าเงินถ้าสูงเกินไปมีไหม", "ระบบวิเคราะห์ทำงานยังไง"]) assert.ok(isAnalysisMechanismQuestion(q), q);
  for (const q of ["ZRF มีสนธิสัญญาอะไรบ้าง", "/rep add ใช้ยังไง", "ขอข้อมูลเศรษฐกิจทุกสกุลเงิน"]) assert.ok(!isAnalysisMechanismQuestion(q), q);
});

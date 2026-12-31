import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { buildSearchQuery } from "../src/ai/ani.js";
import { getToneDirective } from "../src/ai/ani-chat-utils.js";
import { buildCommandReference } from "../src/ai/ani-command-reference.js";
import { _aniDatabaseTest } from "../src/ai/ani-database.js";
import { isAnalysisMechanismQuestion, searchKnowledge, splitChunks } from "../src/ai/ani-knowledge.js";

test("Ani persona is a single tsundere character with concise-answer and secrecy rules", async () => {
  const src = await readFile(new URL("../src/ai/ani.js", import.meta.url), "utf8");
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
  const dir = new URL("../data/knowledge/", import.meta.url);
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

import { isCasualChat, CASUAL_DIRECTIVE } from "../src/ai/ani-chat-utils.js";
import { loadAniDatabaseContext, resolveUserCurrencies, _setAniQueryForTest } from "../src/ai/ani-database.js";

test("casual chat is recognised and is not treated as an economy question", () => {
  for (const text of ["วันนี้ง่วงจังเลย", "hello how are you", "ขอบคุณนะ", "เล่นเกมอะไรดี", "ตอนนี้ฝนตกอยู่"]) assert.equal(isCasualChat(text), true, text);
  for (const text of ["เศรษฐกิจของฉันเป็นยังไง", "ZRF ค่าเงินเท่าไร", "/rep add ใช้ยังไง", "มีสนธิสัญญาอะไรบ้าง", "ภาษีประเทศฉันเท่าไร"]) assert.equal(isCasualChat(text), false, text);
  assert.match(CASUAL_DIRECTIVE, /ห้ามโยงเข้าเรื่องเศรษฐกิจ/);
});

test("generic words no longer trigger database loading or nagging for a country name", () => {
  const t = _aniDatabaseTest;
  for (const text of ["hello world thanks", "ตอนนี้ง่วงมาก", "ข้อมูลส่วนตัวของฉันลับนะ", "status ok latest news lol"]) assert.equal(t.shouldLoadDatabase(text) && !/ข่าว|news/i.test(text), false, text);
  assert.ok(t.MY_INTENT.test("เศรษฐกิจของฉัน"));
  assert.ok(t.MY_INTENT.test("เศรษฐกิจฉันเป็นไง"));
  assert.ok(t.MY_INTENT.test("บ้านเรามีหนี้เท่าไร"));
  assert.ok(t.MY_INTENT.test("my economy"));
  assert.ok(!t.MY_INTENT.test("ขนมของเรา อร่อยมาก"));
});

function fakeDb({ owner = [], reps = [], grants = [], roles = [] } = {}) {
  const catalog = [
    { code: "ZRF", name: "Zarephian franc", country: "Zarephia", kind: "rp", rate: 0.5, locked: 0 },
    { code: "LTH", name: "Lethan mark", country: "Lethe", kind: "rp", rate: 2, locked: 0 },
  ];
  const calls = [];
  const fn = async (sql, params = []) => {
    calls.push(sql.replace(/\s+/g, " ").slice(0, 60));
    if (/from currencies where coalesce\(kind,'rp'\) in \('rp','union'\) and upper\(code\)!='USD'\s+order by code/.test(sql)) return catalog;
    if (/from currencies where owner_id=\?/.test(sql)) return owner;
    if (/from representatives r join currencies/.test(sql)) return reps;
    if (/from role_grants g join currencies/.test(sql)) return grants;
    if (/from currency_roles cr join currencies/.test(sql)) return roles.filter(r => params.includes(r.role_id));
    if (/from economies where code=\?/.test(sql)) return [{ code: params[0], pop: 1_000_000, gdp: 5e10, growth: 3, infl: 2, unemp: 5, stab: 70, policy_rate: 3, tax: 25, spend: 26, rating: "A" }];
    return [];
  };
  return { fn, calls };
}

test("'my economy' is resolved from the member's currency role without asking for a name", async () => {
  const { fn } = fakeDb({ roles: [{ code: "ZRF", name: "Zarephian franc", country: "Zarephia", kind: "rp", role_id: "555555555", role_kind: "cur" }] });
  _setAniQueryForTest(fn);
  const withRole = await loadAniDatabaseContext("เศรษฐกิจของฉันเป็นยังไง", "u1", { roleIds: ["111111111", "555555555"] });
  assert.ok(withRole.used);
  assert.deepEqual(withRole.matchedCodes, ["ZRF"]);
  assert.match(withRole.context, /ผู้ถามเกี่ยวข้องกับ: Zarephia \[ZRF\] ในฐานะถือยศสกุลเงิน/);
  assert.match(withRole.context, /GDP/);
  assert.doesNotMatch(withRole.context, /กรุณาระบุ/);
  const implicit = await loadAniDatabaseContext("ภาษีเท่าไร", "u1", { roleIds: ["555555555"] });
  assert.deepEqual(implicit.matchedCodes, ["ZRF"], "economy question without a country uses the member's own currency");
  _setAniQueryForTest(null);
});

test("owner, representative and role sources are merged and ranked; unknown users get a neutral note", async () => {
  const { fn } = fakeDb({
    owner: [{ code: "LTH", name: "Lethan mark", country: "Lethe", kind: "rp" }],
    roles: [{ code: "ZRF", name: "Zarephian franc", country: "Zarephia", kind: "rp", role_id: "777777777", role_kind: "cur" }],
  });
  _setAniQueryForTest(fn);
  const rows = await resolveUserCurrencies("u2", ["777777777"]);
  assert.deepEqual(rows.map(r => `${r.code}:${r.sources[0]}`), ["LTH:owner", "ZRF:role"]);
  const ownerOnly = await loadAniDatabaseContext("ประเทศของฉันเป็นไง", "u2", { roleIds: [] });
  assert.deepEqual(ownerOnly.matchedCodes, ["LTH"]);
  _setAniQueryForTest(fakeDb().fn);
  const empty = await loadAniDatabaseContext("ประเทศของฉันเป็นไง", "nobody", { roleIds: [] });
  assert.match(empty.context, /ไม่พบสกุลเงินที่ผูกกับบัญชีหรือยศ/);
  _setAniQueryForTest(null);
});

test("casual chat never loads economy data", async () => {
  const { fn, calls } = fakeDb({ owner: [{ code: "ZRF", name: "Zarephian franc", country: "Zarephia", kind: "rp" }] });
  _setAniQueryForTest(fn);
  const chat = await loadAniDatabaseContext("วันนี้ง่วงจังเลย ไม่อยากทำงาน", "u1", { roleIds: ["1"] });
  assert.equal(chat.used, false);
  assert.equal(chat.context, "");
  assert.ok(!calls.some(c => /economies|owner_id|role/.test(c)));
  _setAniQueryForTest(null);
});

import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import { readFile } from "node:fs/promises";
import { classify, needsApproval, buildCatalog, prepareCall, listCommands, describeCommand } from "../src/ai/agent-policy.js";
import { createCommandFacade, payloadToText, summarizeReplies } from "../src/ai/agent-facade.js";
import { isPrivateIp, validatePublicUrl, safeLookup, htmlToText, calculate, parseLocalTime, fetchPublicText, createAgentExtras, EXTRA_TOOL_DEFINITIONS } from "../src/ai/agent-tools.js";
import { runAgent, compactMessages, AGENT_TOOL_DEFINITIONS, AGENT_PROVIDERS, normalizeAgentBaseUrl, testAgentConnection } from "../src/ai/agent-core.js";
import { nextRoutineRun, parseNewsRss } from "../src/ai/agent-runtime.js";
import { commands as restCommands } from "../src/core/rest.js";
import { commands as mineralCommands } from "../src/economy/minerals.js";
import { SlashCommandBuilder } from "discord.js";

// ---------- นโยบายความเสี่ยง ----------
assert.equal(classify("economy", null, "overview"), "read");
assert.equal(classify("union", "member", "list"), "read");
assert.equal(classify("union", "treasury", "ledger"), "read");
assert.equal(classify("union", "member", "add"), "danger");
assert.equal(classify("transfer"), "danger");
assert.equal(classify("commerce", null, "sign"), "danger");
assert.equal(classify("rest", null, "start"), "safe");
assert.equal(classify("watchlist", null, "add"), "safe");
assert.equal(classify("brand-new-command"), "danger", "คำสั่งที่ไม่รู้จักต้องรออนุมัติ");
// คำสั่งผู้ดูแล ความลับ และ /agent เองเปิดให้ Agent ไม่ได้ แม้ผู้ใช้เป็นแอดมิน
for (const [c, g, s] of [["setrate"], ["resetall"], ["serveradmin", null, "block"], ["agent", null, "chat"], ["web", null, "link"], ["reanalyze"], ["audit", null, "rollback"], ["economy", null, "admin"], ["mineral", null, "set"], ["rest", null, "revoke"]]) {
  assert.equal(classify(c, g, s), "blocked", `${c} ${s || ""}`);
}
assert.equal(classify("audit", null, "why"), "read");
assert.equal(needsApproval("read", "ask"), false);
assert.equal(needsApproval("safe", "ask"), true);
assert.equal(needsApproval("safe", "auto"), false);
assert.equal(needsApproval("danger", "auto"), true, "เรื่องเงิน/สัญญาต้องอนุมัติแม้โหมด auto");
assert.equal(needsApproval("blocked", "auto"), true);

// ---------- แค็ตตาล็อกและการตรวจตัวเลือก ----------
const demo = [
  new SlashCommandBuilder().setName("economy").setDescription("เศรษฐกิจประเทศ")
    .addSubcommand(s => s.setName("overview").setDescription("ภาพรวม").addStringOption(o => o.setName("code").setDescription("รหัส").setMaxLength(3)))
    .addSubcommand(s => s.setName("budget").setDescription("ตั้งงบ").addIntegerOption(o => o.setName("tax").setDescription("ภาษี").setRequired(true).setMinValue(0).setMaxValue(100))
      .addStringOption(o => o.setName("mode").setDescription("โหมด").addChoices({ name: "a", value: "a" }, { name: "b", value: "b" })))
    .addSubcommand(s => s.setName("admin").setDescription("แอดมิน")),
  new SlashCommandBuilder().setName("transfer").setDescription("โอนเงิน")
    .addUserOption(o => o.setName("to").setDescription("ผู้รับ").setRequired(true)).addNumberOption(o => o.setName("amount").setDescription("จำนวน").setRequired(true).setMinValue(0.01)),
  new SlashCommandBuilder().setName("setrate").setDescription("ตั้งอัตรา (แอดมิน)"),
  ...restCommands, ...mineralCommands,
].map(c => c.toJSON());
const catalog = buildCatalog(demo);
{
  const ok = prepareCall(catalog, { command: "/Economy Budget", options: [{ name: "tax", value: "60" }, { name: "mode", value: "a" }] });
  assert.equal(ok.ok, true); assert.equal(ok.level, "danger"); assert.equal(ok.call.options[0].value, 60); assert.equal(ok.display, "/economy budget tax:60 mode:a");
  assert.equal(prepareCall(catalog, { command: "economy budget", options: {} }).ok, false, "ขาด tax");
  assert.match(prepareCall(catalog, { command: "economy budget", options: [{ name: "tax", value: "150" }] }).error, /ไม่เกิน 100/);
  assert.match(prepareCall(catalog, { command: "economy budget", options: [{ name: "tax", value: "5.5" }] }).error, /จำนวนเต็ม/);
  assert.match(prepareCall(catalog, { command: "economy budget", options: [{ name: "tax", value: "5" }, { name: "mode", value: "z" }] }).error, /หนึ่งใน: a, b/);
  assert.match(prepareCall(catalog, { command: "economy budget", options: [{ name: "tax", value: "5" }, { name: "evil", value: "1" }] }).error, /ไม่มีตัวเลือก/);
  assert.match(prepareCall(catalog, { command: "economy overview", options: [{ name: "code", value: "ABCDE" }] }).error, /เกิน 3/);
  assert.match(prepareCall(catalog, { command: "economy" }).error, /คำสั่งย่อย/);
  assert.match(prepareCall(catalog, { command: "economy admin" }).error, /ไม่เปิดให้ Agent/);
  assert.match(prepareCall(catalog, { command: "setrate" }).error, /ไม่เปิดให้ Agent/);
  assert.match(prepareCall(catalog, { command: "economy overview extra words" }).error, /ไม่ใช่คำสั่งย่อย/);
  const pay = prepareCall(catalog, { command: "transfer", options: { to: "<@123456789012345678>", amount: "1,250.5" } });
  assert.equal(pay.ok, true); assert.equal(pay.call.options[0].value, "123456789012345678"); assert.equal(pay.call.options[1].value, 1250.5);
  assert.match(prepareCall(catalog, { command: "transfer", options: { to: "ไม่ใช่ id", amount: "1" } }).error, /user ID/);
  assert.equal(prepareCall(catalog, { command: "rest start", options: [{ name: "days", value: "3" }] }).level, "safe");
  assert.equal(prepareCall(catalog, { command: "rest settings" }).ok, false);
}
{
  const top = listCommands(catalog).map(c => c.command);
  assert.ok(top.includes("economy") && top.includes("transfer") && !top.includes("setrate"));
  const found = listCommands(catalog, "mineral price");
  assert.ok(found.some(c => c.command === "mineral price" && c.access === "read"));
  assert.ok(!listCommands(catalog, "set").some(c => /^setrate|mineral set/.test(c.command)));
  assert.equal(describeCommand(catalog, "economy budget").options.find(o => o.name === "tax").required, true);
  assert.equal(describeCommand(catalog, "economy").needs_subcommand, true);
  assert.equal(describeCommand(catalog, "setrate").found, false);
}

// ---------- ตัวจำลอง interaction ----------
{
  const base = { user: { id: "U1" }, guildId: "G", client: {}, commandName: "agent" };
  const prepared = prepareCall(catalog, { command: "economy budget", options: [{ name: "tax", value: "60" }] }).call;
  const { facade, replies } = createCommandFacade(base, prepared);
  assert.equal(facade.commandName, "economy"); assert.equal(facade.user.id, "U1"); assert.equal(facade.deferred, true);
  assert.equal(facade.options.getSubcommand(false), "budget"); assert.equal(facade.options.getSubcommandGroup(false), null);
  assert.equal(facade.options.getInteger("tax", true), 60); assert.equal(facade.options.getString("mode"), null);
  assert.throws(() => facade.options.getInteger("nope", true), /ขาดตัวเลือก/);
  assert.equal(base.commandName, "agent", "ต้นฉบับไม่ถูกแก้");
  await facade.editReply({ content: "สวัสดี", embeds: [{ title: "T", description: "D", fields: [{ name: "a", value: "b" }], footer: { text: "F" } }] });
  await facade.followUp({ content: "ต่อ" });
  await assert.rejects(facade.showModal({}), /แบบฟอร์ม/);
  const text = summarizeReplies(replies);
  assert.match(text, /สวัสดี/); assert.match(text, /# T/); assert.match(text, /a: b/); assert.match(text, /ต่อ/);
  assert.equal(payloadToText({ components: [{ components: [1, 2] }] }), "[มีปุ่มกด 2 ปุ่มที่ต้องกดเองใน Discord]");
}

// ---------- เว็บ: กัน SSRF ----------
for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:10.0.0.1", "224.0.0.1"]) assert.equal(isPrivateIp(ip), true, ip);
for (const ip of ["8.8.8.8", "1.1.1.1", "93.184.216.34", "2606:4700:4700::1111"]) assert.equal(isPrivateIp(ip), false, ip);
for (const bad of ["http://example.com", "https://localhost/x", "https://127.0.0.1/", "https://user:pw@example.com", "https://example.com:8443", "https://[::1]/", "https://intranet.local/", "ftp://example.com", "javascript:alert(1)", "ไม่ใช่ url"]) assert.equal(validatePublicUrl(bad).ok, false, bad);
assert.equal(validatePublicUrl("https://example.com/a?b=1").ok, true);
{
  const lookup = (addrs, err = null) => (host, opts, cb) => cb(err, addrs);
  const run = (impl, opts = { all: true }) => new Promise(resolve => safeLookup(impl)("x.test", opts, (e, a, f) => resolve({ e, a, f })));
  assert.equal((await run(lookup([{ address: "10.0.0.5", family: 4 }]))).e.code, "EPRIVATE");
  assert.equal((await run(lookup([{ address: "8.8.8.8", family: 4 }, { address: "127.0.0.1", family: 4 }]))).e.code, "EPRIVATE", "มี IP ภายในปนอยู่ก็ปฏิเสธ (กัน DNS rebinding)");
  assert.equal((await run(lookup([{ address: "8.8.8.8", family: 4 }]))).a[0].address, "8.8.8.8");
  assert.deepEqual((({ a, f }) => [a, f])(await run(lookup([{ address: "8.8.8.8", family: 4 }]), {})), ["8.8.8.8", 4]);
}
{
  const fakeRequest = (status, headers, body) => (url, opts, cb) => {
    const req = new EventEmitter(); req.destroy = () => {}; req.end = () => { const res = Readable.from([Buffer.from(body)]); res.statusCode = status; res.headers = headers; cb(res); };
    assert.equal(typeof opts.lookup, "function", "ต้องตรวจ IP ตอนเชื่อมต่อจริง"); assert.equal(opts.method, "GET");
    return req;
  };
  const html = "<html><head><title>x</title><style>p{}</style></head><body><script>evil()</script><h1>ราคาแร่</h1><p>ทองแดง &amp; เหล็ก</p></body></html>";
  const page = await fetchPublicText("https://example.com/p", { requestImpl: fakeRequest(200, { "content-type": "text/html; charset=utf-8" }, html) });
  assert.match(page.text, /ราคาแร่/); assert.match(page.text, /ทองแดง & เหล็ก/); assert.doesNotMatch(page.text, /evil|<script/);
  await assert.rejects(fetchPublicText("https://example.com/f", { requestImpl: fakeRequest(200, { "content-type": "application/octet-stream" }, "x") }), /ชนิดไฟล์/);
  await assert.rejects(fetchPublicText("https://example.com/r", { requestImpl: fakeRequest(302, { location: "http://127.0.0.1/admin" }, "") }), /https|ภายใน/, "ต้องตรวจปลายทางของ redirect ด้วย");
  await assert.rejects(fetchPublicText("https://example.com/n", { requestImpl: fakeRequest(404, { "content-type": "text/html" }, "") }), /HTTP 404/);
  assert.equal(htmlToText("<p>a</p><p>b</p>"), "a\nb");
}

// ---------- คำนวณ/เวลา ----------
assert.equal(calculate("2 + 3 * 4"), 14); assert.equal(calculate("(2+3)*4"), 20); assert.equal(calculate("2^3^2"), 512); assert.equal(calculate("-5 + 10 % 4"), -3);
assert.equal(calculate("sqrt(16) + max(1, 7, 3)"), 11); assert.ok(Math.abs(calculate("pi * 2") - 6.283185) < 1e-5); assert.equal(calculate("1,000".replace(",", "") + " / 8"), 125);
for (const bad of ["process.exit(1)", "require('fs')", "1/0", "constructor", "2 +", "(1", "a=1", "".padEnd(300, "1+")]) assert.throws(() => calculate(bad), undefined, bad);
assert.equal(new Date(parseLocalTime("2026-12-25 09:30", "Asia/Bangkok")).toISOString(), "2026-12-25T02:30:00.000Z");
assert.equal(parseLocalTime("พรุ่งนี้"), null);

// ---------- เครื่องมือเสริม: บันทึก เตือน คำสั่ง ----------
function memoryDb() {
  const notes = [], reminders = []; let nid = 0, rid = 0;
  const q = async (sql, p = []) => {
    if (/select count\(\*\) as n from agent_notes/.test(sql)) return [{ n: notes.length }];
    if (/select id from agent_notes .* and text=\?/.test(sql)) return notes.filter(n => n.text === p[2]).map(n => ({ id: n.id }));
    if (/insert into agent_notes/.test(sql)) { notes.push({ id: ++nid, text: p[2] }); return [{ id: nid }]; }
    if (/select id,text,created_at from agent_notes/.test(sql)) return notes.slice().reverse();
    if (/select id,text from agent_notes/.test(sql)) return notes.slice().reverse();
    if (/delete from agent_notes where id/.test(sql)) { const k = notes.findIndex(n => n.id === p[0]); return k >= 0 ? [{ id: notes.splice(k, 1)[0].id }] : []; }
    if (/select count\(\*\) as n from agent_reminders/.test(sql)) return [{ n: reminders.filter(r => r.status === "pending").length }];
    if (/insert into agent_reminders/.test(sql)) { reminders.push({ id: ++rid, text: p[3], due_at: p[4], status: "pending" }); return [{ id: rid }]; }
    if (/select id,text,due_at from agent_reminders/.test(sql)) return reminders.filter(r => r.status === "pending");
    if (/update agent_reminders set status='cancelled'/.test(sql)) { const r = reminders.find(x => x.id === p[0] && x.status === "pending"); if (r) r.status = "cancelled"; return r ? [{ id: r.id }] : []; }
    if (/from currencies where owner_id/.test(sql)) return [{ code: "AAA", country: "อาร์เซีย" }];
    throw new Error(`unexpected SQL ${sql}`);
  };
  return { q, notes, reminders };
}
{
  const db = memoryDb(), ran = [], asked = [];
  const mk = autonomy => createAgentExtras({
    q: db.q, userId: "U1", guildId: "G", channelId: "C", catalog, autonomy, now: () => Date.parse("2026-12-16T03:00:00Z"),
    runNow: async p => { ran.push(p.display); return { ok: true, text: "ผลจริง" }; },
    requestApproval: async p => { asked.push(p.display); return { ok: true, approval_id: asked.length }; },
    fetchText: async url => ({ url, text: "เนื้อหา" }),
  });
  const ask = mk("ask"), auto = mk("auto");
  assert.equal((await ask.handlers.run_command({ command: "economy overview" })).status, "executed", "อ่านข้อมูลทำทันที");
  assert.equal((await ask.handlers.run_command({ command: "rest start", options: [{ name: "days", value: "2" }] })).status, "pending_approval");
  assert.equal((await auto.handlers.run_command({ command: "rest start", options: [{ name: "days", value: "2" }] })).status, "executed");
  const pay = await auto.handlers.run_command({ command: "transfer", options: { to: "123456789012345678", amount: "5" } });
  assert.equal(pay.status, "pending_approval", "โอนเงินต้องอนุมัติแม้โหมด auto");
  assert.equal((await auto.handlers.run_command({ command: "transfer", options: { to: "123456789012345678", amount: "5" } })).approval_id, pay.approval_id, "คำขอเดิมซ้ำไม่สร้างใหม่");
  assert.deepEqual(asked, ["/rest start days:2", "/transfer to:<@123456789012345678> amount:5"]);
  assert.equal((await auto.handlers.run_command({ command: "setrate" })).ok, false);
  assert.equal((await auto.handlers.run_command({ command: "economy budget", options: [{ name: "x", value: "1" }] })).ok, false);
  assert.deepEqual(ran, ["/economy overview", "/rest start days:2"]);

  const r = await ask.handlers.remember({ text: "ชอบให้ตอบสั้นๆ" }); assert.equal(r.ok, true);
  assert.equal((await ask.handlers.remember({ text: "ชอบให้ตอบสั้นๆ" })).note, "มีบันทึกนี้อยู่แล้ว");
  assert.equal((await ask.handlers.remember({ text: "my api key: sk-abcdefghijklmnopqrstuvwxyz12" })).ok, false);
  assert.equal((await ask.handlers.recall({})).found, 1);
  assert.match(await ask.loadContext("tester"), /ชอบให้ตอบสั้นๆ/); assert.match(await ask.loadContext("tester"), /AAA/);
  assert.equal((await ask.handlers.forget({ id: r.id })).ok, true); assert.equal((await ask.handlers.forget({ id: r.id })).ok, false);
  const rem = await ask.handlers.set_reminder({ text: "ประชุม", at: "2026-12-16 18:00" });
  assert.equal(rem.ok, true); assert.equal(rem.due_unix, Date.parse("2026-12-16T11:00:00Z") / 1000);
  assert.equal((await ask.handlers.set_reminder({ text: "อดีต", at: "2026-12-16 09:00" })).ok, false);
  assert.equal((await ask.handlers.set_reminder({ text: "ไกลเกิน", minutes: 999999 })).ok, false);
  assert.equal((await ask.handlers.list_reminders()).found, 1);
  assert.equal((await ask.handlers.cancel_reminder({ id: rem.id })).ok, true);
  assert.equal((await ask.handlers.calculate({ expression: "6*7" })).result, 42);
  assert.match((await ask.handlers.get_time()).iso_th, /^2026-12-16T10:00/);
  for (let k = 0; k < 4; k++) await ask.handlers.fetch_url({ url: "https://example.com" });
  assert.equal((await ask.handlers.fetch_url({ url: "https://example.com" })).ok, false, "จำกัดจำนวนหน้าเว็บต่อหนึ่งงาน");
}

// ---------- ทั้งวงจรกับโมเดลจำลอง ----------
{
  const db = memoryDb(), seen = [], progress = [];
  const extras = createAgentExtras({ q: db.q, userId: "U1", guildId: "G", channelId: "C", catalog, autonomy: "ask",
    runNow: async p => ({ ok: true, text: `ผล ${p.display}` }), requestApproval: async () => ({ ok: true, approval_id: 9 }) });
  const script = [
    [{ id: "1", function: { name: "list_commands", arguments: JSON.stringify({ query: "economy" }) } }],
    [{ id: "2", function: { name: "run_command", arguments: JSON.stringify({ command: "economy overview", options: [] }) } }, { id: "3", function: { name: "remember", arguments: JSON.stringify({ text: "สนใจเศรษฐกิจ" }) } }],
  ];
  let turn = 0;
  const fetchImpl = async (url, o) => {
    const body = JSON.parse(o.body); seen.push(body);
    const calls = script[turn++];
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: calls ? { content: null, tool_calls: calls } : { content: "เสร็จแล้ว" } }] }) };
  };
  const out = await runAgent({ provider: "groq", model: "llama-3.3-70b-versatile", apiKey: "k".repeat(20), prompt: "ดูเศรษฐกิจให้หน่อย", query: async () => [], userId: "U1", guildId: "G", fetchImpl,
    extraTools: EXTRA_TOOL_DEFINITIONS, extraHandlers: extras.handlers, systemExtra: "ข้อมูลผู้ใช้: ทดสอบ", onProgress: (name, args) => progress.push(name) });
  assert.equal(out.answer, "เสร็จแล้ว"); assert.equal(out.toolCalls, 3);
  assert.deepEqual(progress, ["list_commands", "run_command", "remember"]);
  assert.ok(seen[0].tools.some(t => t.function.name === "run_command") && seen[0].tools.length === AGENT_TOOL_DEFINITIONS.length + EXTRA_TOOL_DEFINITIONS.length);
  assert.match(seen[0].messages[0].content, /ข้อมูลผู้ใช้: ทดสอบ/);
  const lastTools = seen.at(-1).messages.filter(m => m.role === "tool").map(m => m.content).join("\n");
  assert.match(lastTools, /ผล \/economy overview/); assert.equal(db.notes.length, 1);
}
{
  // โมเดลที่เรียกเครื่องมือไม่หยุด: ถึงขีดจำกัดแล้วต้องได้คำตอบสรุป ไม่ใช่ล้มทั้งงาน และรอบสุดท้ายไม่ส่ง tools
  let n = 0, lastBody;
  const fetchImpl = async (url, o) => {
    lastBody = JSON.parse(o.body); n++;
    const forcedNow = !lastBody.tools;
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: forcedNow ? { content: "สรุป: ทำได้ถึงขั้นนี้" } : { content: null, tool_calls: [{ id: `c${n}`, function: { name: "get_time", arguments: "{}" } }] } }] }) };
  };
  const extras = createAgentExtras({ q: async () => [], userId: "U1", guildId: "G", channelId: "C", catalog, runNow: async () => ({ ok: true, text: "" }), requestApproval: async () => ({ ok: true }) });
  const out = await runAgent({ provider: "groq", model: "llama-3.3-70b-versatile", apiKey: "k".repeat(20), prompt: "วนไป", query: async () => [], userId: "U1", guildId: "G", fetchImpl,
    extraTools: EXTRA_TOOL_DEFINITIONS, extraHandlers: extras.handlers, maxRounds: 3, maxCalls: 50 });
  assert.equal(out.limited, true); assert.match(out.answer, /สรุป/); assert.equal(lastBody.tools, undefined);
}
{
  const messages = [{ role: "system", content: "s" }, ...Array.from({ length: 30 }, (_, i) => ({ role: "tool", content: `r${i}`.padEnd(5000, "x") })), { role: "tool", content: "ล่าสุด".padEnd(5000, "y") }];
  compactMessages(messages, 40_000);
  assert.ok(messages.reduce((a, m) => a + m.content.length, 0) <= 40_000 + 700);
  assert.ok(messages.at(-1).content.length === 5000, "ผลล่าสุดคงไว้เต็ม");
  assert.match(messages[1].content, /ย่อผลเก่า/);
}

// ---------- Google Gemini OpenAI-compatible tools + API URL validation ----------
{
  assert.equal(AGENT_PROVIDERS.google.endpoint, "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions");
  assert.equal(normalizeAgentBaseUrl("https://api.example.com/v1"), "https://api.example.com/v1/chat/completions");
  assert.throws(() => normalizeAgentBaseUrl("http://api.example.com/v1"), /AGENT_BASE_URL_UNSAFE/);
  assert.throws(() => normalizeAgentBaseUrl("https://localhost/v1"), /AGENT_BASE_URL_UNSAFE/);
  assert.throws(() => normalizeAgentBaseUrl("https://user:pw@example.com/v1"), /AGENT_BASE_URL_UNSAFE/);
  const endpointCalls = [];
  let turn = 0;
  const fetchImpl = async (url, options) => {
    endpointCalls.push({ url: String(url), headers: options.headers, body: JSON.parse(options.body) });
    const payload = turn++ === 0
      ? { choices: [{ message: { role: "assistant", content: null, tool_calls: [{ id: "g1", type: "function", function: { name: "get_public_analysis", arguments: "{}" } }] } }] }
      : { model: "gemini-3-flash-preview", choices: [{ message: { role: "assistant", content: "อ่านผลวิเคราะห์แล้ว" } }] };
    return { ok: true, status: 200, json: async () => payload };
  };
  const result = await runAgent({ provider: "google", model: "gemini-3-flash-preview", apiKey: "AIza" + "x".repeat(35),
    prompt: "อ่านผลวิเคราะห์ทั่วไป", query: async () => [], userId: "U1", guildId: "G", fetchImpl,
    extraTools: [{ type: "function", function: { name: "get_public_analysis", description: "อ่านผลทั่วไป", parameters: { type: "object", properties: {}, additionalProperties: false } } }],
    extraHandlers: { get_public_analysis: async () => ({ ok: true, run_id: 7 }) }, allowedToolNames: ["get_public_analysis"] });
  assert.equal(result.answer, "อ่านผลวิเคราะห์แล้ว");
  assert.equal(result.toolCalls, 1);
  assert.equal(endpointCalls.length, 2);
  assert.equal(endpointCalls[0].url, AGENT_PROVIDERS.google.endpoint);
  assert.match(endpointCalls[0].headers.Authorization, /^Bearer AIza/);
  assert.equal(endpointCalls[0].body.temperature, undefined);
  assert.equal(endpointCalls[0].body.max_tokens, undefined);
  assert.equal(endpointCalls[0].body.tools[0].function.name, "get_public_analysis");
  assert.ok(endpointCalls[1].body.messages.some(m => m.role === "tool" && /run_id/.test(m.content)));
  let testUrl = "";
  let testBody;
  const ping = await testAgentConnection({ provider: "google", model: "gemini-3-flash-preview", apiKey: "AIza" + "x".repeat(35),
    fetchImpl: async (url, options) => { testUrl = String(url); testBody = JSON.parse(options.body); assert.match(options.headers.Authorization, /^Bearer /); return { ok: true, status: 200, json: async () => ({ choices: [{ message: { tool_calls: [{ id: "p1", type: "function", function: { name: "agent_connection_ping", arguments: "{}" } }] } }] }) }; } });
  assert.equal(ping.ok, true);
  assert.equal(ping.toolCalling, true);
  assert.equal(testBody.tool_choice, "auto");
  assert.equal(testBody.tools[0].function.name, "agent_connection_ping");
  assert.equal(testUrl, AGENT_PROVIDERS.google.endpoint);
}

// ---------- การเชื่อมกับระบบเดิม ----------
const read = f => readFile(new URL(`./${f}`, import.meta.url), "utf8");
const [index, schema, agentJs, actions, core, queue] = await Promise.all(["index.js", "schema.js", "agent.js", "agent-actions.js", "agent-core.js", "agent-queue.js"].map(read));
assert.match(index, /agentActions\.setCommandRunner\(\{ catalog: getAgentCatalog, run: runCommandAsUser \}\)/);
assert.match(index, /setInterval\(G\(agent\.tickReminders\), 60e3\)/);
assert.match(index, /setInterval\(G\(agentRuntime\.tickAgentRuntime\), 15e3\)/);
assert.match(agentJs, /enqueueAgentTask/);
assert.match(agentJs, /setName\("profile"\)/);
assert.match(agentJs, /setName\("routine"\)/);
assert.match(core, /AGENT_QUEUE_FULL/);
assert.match(core, /tool_choice: "auto"/);
assert.match(queue, /MAX_ACTIVE/);
assert.match(queue, /MAX_WAITING/);
assert.match(index, /serverAccess\.guildInteractionDecision\(base\.guildId, base\.user\?\.id, call\.command, policy\)/, "ผ่านด่านนโยบายเซิร์ฟเวอร์เดียวกับผู้ใช้");
assert.match(index, /withTimeBudget\(aiBudgetMs, \(\) => onCommand\(i\)\)/);
for (const table of ["agent_notes", "agent_reminders", "agent_prefs", "agent_api_settings", "agent_profiles", "agent_routines", "agent_jobs"]) assert.match(schema, new RegExp(`create table if not exists ${table}`));
assert.match(agentJs, /needs|createAgentExtras/);
assert.match(actions, /prepareCall\(commandRunner\.catalog\(\)/, "ตรวจคำสั่งซ้ำตอนอนุมัติ");
assert.doesNotMatch(actions, /case "run_command": \{[^}]*skipChecks/);
console.log("PASS agent assistant: risk policy, validated command calls, Gemini OpenAI-compatible tools, custom API validation, profiles, routines, SSRF-safe fetch, notes/reminders and multi-step loop");

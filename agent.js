// /agent — personal AI agent for AWB. User keys are encrypted before entering D1.
import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle,
  MessageFlags, SlashCommandBuilder,
} from "discord.js";
import { q, E, TZN, dm } from "./lib.js";
import {
  AGENT_PROVIDERS, decryptAgentSecret, describeAgentError, encryptAgentSecret, redactAgentInput, runAgent,
  splitAgentText, testAgentConnection, validateAgentModel, validateAgentProvider,
} from "./agent-core.js";
import * as agentActions from "./agent-actions.js";
import { EXTRA_TOOL_DEFINITIONS, createAgentExtras } from "./agent-tools.js";

const eph = { flags: MessageFlags.Ephemeral };
const KEY_MASTER = () => String(E.AGENT_ENCRYPTION_KEY || "").trim();
const sessions = new Map();
const SESSION_TTL_MS = 30 * 60_000;
const MAX_HISTORY = 12;

const command = new SlashCommandBuilder()
  .setName("agent")
  .setDescription("เรียกใช้อานีในโหมด AI Agent ด้วย API Key ของตนเอง")
  .setNameLocalizations({ th: "ผู้ช่วย" })
  .setDescriptionLocalizations({ th: "เรียกใช้อานีในโหมด AI Agent ด้วย API Key ของตนเอง" })
  .addSubcommand(s => s.setName("setup").setDescription("ตั้งค่าผู้ให้บริการและชื่อโมเดล AI")
    .addStringOption(o => o.setName("provider").setDescription("ผู้ให้บริการ API").setRequired(true)
      .addChoices(
        { name: "OpenRouter", value: "openrouter" },
        { name: "Google AI Studio", value: "google" },
        { name: "Groq", value: "groq" },
      ))
    .addStringOption(o => o.setName("model").setDescription("รหัสโมเดลตามเอกสารของผู้ให้บริการ").setRequired(true).setMaxLength(120)))
  .addSubcommand(s => s.setName("chat").setDescription("สั่งงานอานี Agent")
    .addStringOption(o => o.setName("prompt").setDescription("งานที่ต้องการให้อานีดำเนินการ").setRequired(true).setMaxLength(4000)))
  .addSubcommand(s => s.setName("mode").setDescription("เลือกโหมดสั่งงาน: ask = ถามก่อนทุกครั้ง · auto = คำสั่งส่วนตัวผลกระทบต่ำทำทันที")
    .addStringOption(o => o.setName("level").setDescription("โหมดสั่งงาน").setRequired(true)
      .addChoices({ name: "ask · ถามก่อนทุกคำสั่งที่เปลี่ยนข้อมูล", value: "ask" }, { name: "auto · ทำเองเฉพาะเรื่องส่วนตัว (เงินและสัญญายังถามเสมอ)", value: "auto" })))
  .addSubcommand(s => s.setName("notes").setDescription("ดูหรือลบบันทึกส่วนตัวที่ Agent จดไว้")
    .addBooleanOption(o => o.setName("clear").setDescription("ลบบันทึกทั้งหมดของท่าน")))
  .addSubcommand(s => s.setName("status").setDescription("ตรวจสอบการตั้งค่า Agent ของตนเอง"))
  .addSubcommand(s => s.setName("test").setDescription("ทดสอบการเชื่อมต่อ API จริงด้วยคีย์และโมเดลที่ตั้งไว้"))
  .addSubcommand(s => s.setName("remove").setDescription("ลบการตั้งค่าและ API Key ของตนเอง"));

export const commands = [command];

async function getAutonomy(guildId, userId) {
  const [row] = await q("select autonomy from agent_prefs where guild_id=? and user_id=? limit 1", [String(guildId), String(userId)]).catch(() => []);
  return row?.autonomy === "auto" ? "auto" : "ask";
}

const TOOL_LABEL = { list_commands: "ค้นคำสั่ง", describe_command: "ดูตัวเลือกคำสั่ง", fetch_url: "อ่านหน้าเว็บ", remember: "จดบันทึก", recall: "เปิดบันทึก", forget: "ลบบันทึก",
  set_reminder: "ตั้งเตือน", list_reminders: "ดูรายการเตือน", cancel_reminder: "ยกเลิกเตือน", get_time: "ดูเวลา", calculate: "คำนวณ",
  search_currencies: "ค้นสกุลเงิน", get_currency_economic_report: "อ่านรายงานเศรษฐกิจ", get_my_country_finances: "อ่านการเงินประเทศ", search_trade_listings: "ค้นตลาดการค้า", get_market_overview: "ดูภาพรวมตลาด" };
const stepLabel = (name, args) => name === "run_command" ? `สั่ง /${String(args?.command || "").replace(/^\/+/, "").slice(0, 60)}` : TOOL_LABEL[name] || (name.startsWith("request_") ? "เตรียมคำขออนุมัติ" : name);

/** ส่งเตือนความจำที่ถึงเวลา (เรียกทุกนาทีจาก index.js) */
export async function tickReminders() {
  const due = await q("select id,user_id,text from agent_reminders where status='pending' and due_at<=datetime('now') order by due_at limit 20");
  for (const r of due) {
    const claimed = await q("update agent_reminders set status='sending' where id=? and status='pending' returning id", [r.id]);
    if (!claimed.length) continue;
    const sent = await dm(r.user_id, { content: `⏰ **เตือนความจำจากอานี Agent**\n${String(r.text).slice(0, 1500)}`, allowedMentions: { parse: [] } }).catch(() => false);
    await q("update agent_reminders set status=? where id=?", [sent ? "sent" : "failed", r.id]);
  }
  return due.length;
}

const providerLabel = id => AGENT_PROVIDERS[id]?.label || id;
const aad = (guildId, userId) => `rp-bank-agent:v1:${guildId}:${userId}`;
const sessionKey = (guildId, userId) => `${guildId}:${userId}`;

async function getConfig(guildId, userId) {
  const [row] = await q(`select guild_id,user_id,provider,model,encrypted_key,updated_at
    from agent_credentials where guild_id=? and user_id=? limit 1`, [String(guildId), String(userId)]);
  return row || null;
}

function keyButton(userId) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`agent:key:${userId}`).setLabel("กรอก / เปลี่ยน API Key").setStyle(ButtonStyle.Primary),
  );
}

function masterKeyError() {
  if (!KEY_MASTER()) return "ผู้ดูแลระบบยังไม่ได้ตั้งค่า `AGENT_ENCRYPTION_KEY` ใน Environment ของโฮสต์ จึงยังไม่สามารถบันทึก API Key อย่างปลอดภัยได้";
  if (!/^[a-f\d]{64}$/i.test(KEY_MASTER()) && Buffer.byteLength(KEY_MASTER(), "utf8") < 32) {
    return "ค่า `AGENT_ENCRYPTION_KEY` ต้องมีความยาวอย่างน้อย 32 ไบต์ หรือเป็น Hex 64 ตัวอักษร";
  }
  return null;
}

async function configure(i, say) {
  const provider = i.options.getString("provider", true);
  const model = i.options.getString("model", true).trim();
  if (!validateAgentProvider(provider)) return say("ไม่รู้จักผู้ให้บริการ API ที่เลือก");
  if (!validateAgentModel(model)) return say("ชื่อโมเดลไม่ถูกต้อง ใช้อักษร/ตัวเลขและเครื่องหมาย . _ : / + - ได้ ความยาว 2–120 ตัวอักษร");
  const keyProblem = masterKeyError();
  if (keyProblem) return say(keyProblem);

  const before = await getConfig(i.guildId, i.user.id);
  await q(`insert into agent_credentials (guild_id,user_id,provider,model,encrypted_key,created_at,updated_at)
    values (?,?,?,?,?,datetime('now'),datetime('now'))
    on conflict(guild_id,user_id) do update set
      provider=excluded.provider,
      model=excluded.model,
      encrypted_key=case when agent_credentials.provider=excluded.provider then agent_credentials.encrypted_key else null end,
      updated_at=datetime('now')`, [String(i.guildId), String(i.user.id), provider, model, before?.encrypted_key || null]);

  const keyState = before?.provider === provider && before?.encrypted_key ? "มี API Key เดิมของผู้ให้บริการนี้อยู่แล้ว" : "ต้องกรอก API Key ก่อนเรียกใช้งาน";
  return say({ content: `**ตั้งค่าอานี Agent แล้ว**\nผู้ให้บริการ: **${providerLabel(provider)}**\nโมเดล: \`${model}\`\nสถานะ: ${keyState}\n\nกดปุ่มด้านล่างเพื่อกรอก API Key ในหน้าต่างส่วนตัวของ Discord คีย์จะถูกเข้ารหัสก่อนบันทึกลง D1 และจะไม่แสดงกลับมาให้ผู้ใช้อื่นเห็น\n\nหมายเหตุ: ข้อความที่ส่งให้อานีและข้อมูลที่เครื่องมืออ่านได้จะถูกส่งไปยังผู้ให้บริการที่ท่านเลือกเพื่อสร้างคำตอบ`, components: [keyButton(i.user.id)] });
}

async function status(i, say) {
  const row = await getConfig(i.guildId, i.user.id);
  if (!row) return say("ยังไม่ได้ตั้งค่า Agent ใช้ `/agent setup` เพื่อเลือกผู้ให้บริการและโมเดลก่อน");
  const keyState = row.encrypted_key ? "บันทึกแบบเข้ารหัสแล้ว" : "ยังไม่ได้กรอก API Key";
  return say({ content: `**สถานะอานี Agent**\nผู้ให้บริการ: **${providerLabel(row.provider)}**\nโมเดล: \`${row.model}\`\nAPI Key: **${keyState}**\nปรับปรุงล่าสุด: ${row.updated_at || "ไม่ทราบ"}`, components: row.encrypted_key ? [] : [keyButton(i.user.id)] });
}

// ถอดรหัสคีย์ของผู้ใช้ปัจจุบัน; คืน { apiKey } หรือ { problem } เป็นข้อความ/payload สำหรับตอบผู้ใช้
function openUserKey(row, i) {
  const keyProblem = masterKeyError();
  if (keyProblem) return { problem: `${keyProblem}\nAPI Key ที่เข้ารหัสไว้จะไม่สามารถถอดรหัสได้จนกว่าจะตั้งค่ากุญแจหลักเดิมกลับมา` };
  try { return { apiKey: decryptAgentSecret(row.encrypted_key, KEY_MASTER(), aad(i.guildId, i.user.id)) }; }
  catch { return { problem: { content: "ถอดรหัส API Key ไม่สำเร็จ อาจเกิดจากการเปลี่ยน `AGENT_ENCRYPTION_KEY` หรือข้อมูลรับรองเสียหาย กรุณากรอก API Key ใหม่", components: [keyButton(i.user.id)] } }; }
}

async function connectionReport(row, apiKey) {
  try {
    const result = await testAgentConnection({ provider: row.provider, model: row.model, apiKey });
    return { ok: true, text: `เชื่อมต่อ **${providerLabel(row.provider)}** สำเร็จ · โมเดล \`${row.model}\` ตอบกลับใน ${(result.latencyMs / 1000).toFixed(1)} วินาที` };
  } catch (error) {
    console.warn(`[agent] connection test failed provider=${row.provider} status=${Number(error?.status) || 0} code=${String(error?.message || "").slice(0, 48)}`);
    return { ok: false, text: describeAgentError(error, providerLabel(row.provider)) };
  }
}

async function testConnection(i, say) {
  const row = await getConfig(i.guildId, i.user.id);
  if (!row) return say("ยังไม่ได้ตั้งค่า Agent ใช้ `/agent setup` เพื่อเลือกผู้ให้บริการและโมเดลก่อน");
  if (!row.encrypted_key) return say({ content: "ยังไม่มี API Key กรุณากรอกผ่านปุ่มด้านล่างก่อนทดสอบ", components: [keyButton(i.user.id)] });
  const opened = openUserKey(row, i);
  if (opened.problem) return say(opened.problem);
  let apiKey = opened.apiKey;
  try {
    const report = await connectionReport(row, apiKey);
    return say({ content: report.ok ? `✅ ${report.text}\nใช้ \`/agent chat\` ได้เลย` : `❌ ${report.text}`, components: report.ok ? [] : [keyButton(i.user.id)] });
  } finally { apiKey = ""; }
}

async function chat(i, say) {
  const row = await getConfig(i.guildId, i.user.id);
  if (!row) return say("ยังไม่ได้ตั้งค่า Agent ใช้ `/agent setup` ก่อนนะ");
  if (!row.encrypted_key) return say({ content: "ยังไม่มี API Key กรุณาตั้งค่าผ่านปุ่มด้านล่าง", components: [keyButton(i.user.id)] });
  const opened = openUserKey(row, i);
  if (opened.problem) return say(opened.problem);
  let apiKey = opened.apiKey;

  const prompt = i.options.getString("prompt", true).trim();
  const key = sessionKey(i.guildId, i.user.id);
  const requestedApprovals = [];
  const stored = sessions.get(key);
  const history = stored && Date.now() - stored.at < SESSION_TTL_MS ? stored.messages : [];
  try {
    const safePrompt = redactAgentInput(prompt);
    const requestAction = async (name, args) => {
      const request = await agentActions.requestAgentAction({ name, args, guildId: i.guildId, channelId: i.channelId, userId: i.user.id });
      if (request?.ok && request.approval_id) requestedApprovals.push(Number(request.approval_id));
      return request;
    };
    const runner = agentActions.getCommandRunner();
    const autonomy = await getAutonomy(i.guildId, i.user.id);
    const extras = createAgentExtras({
      q, userId: i.user.id, guildId: i.guildId, channelId: i.channelId, autonomy, tz: TZN,
      catalog: runner ? runner.catalog() : new Map(),
      runNow: prepared => runner ? runner.run(i, prepared) : { ok: false, text: "ระบบรันคำสั่งยังไม่พร้อมใช้งาน" },
      requestApproval: prepared => requestAction("request_run_command", {
        command: [prepared.call.command, prepared.call.group, prepared.call.subcommand].filter(Boolean).join(" "),
        options: prepared.call.options.map(o => ({ name: o.name, value: String(o.value) })), display: prepared.display, level: prepared.level,
      }),
    });
    // รายงานความคืบหน้าแบบสด: แก้ข้อความ "กำลังคิด" เป็นรายการขั้นตอน (ไม่เกิน 1 ครั้งต่อ 2.5 วินาที)
    const steps = []; let lastEdit = 0;
    const onProgress = async (name, args) => {
      steps.push(stepLabel(name, args));
      if (Date.now() - lastEdit < 2500) return;
      lastEdit = Date.now();
      await i.editReply({ content: `⏳ **กำลังทำงาน** (${steps.length} ขั้นตอน)\n${steps.slice(-6).map(x => `• ${x}`).join("\n")}`, allowedMentions: { parse: [] } }).catch(() => {});
    };
    const result = await runAgent({ provider: row.provider, model: row.model, apiKey, prompt: safePrompt, history,
      userId: i.user.id, guildId: i.guildId, query: q, requestAction,
      extraTools: EXTRA_TOOL_DEFINITIONS, extraHandlers: extras.handlers, systemExtra: await extras.loadContext(i.user.tag), onProgress,
    });
    let answer = String(result.answer || "").trim() || "ยังไม่ได้รับคำตอบจากโมเดล ลองเรียกอีกครั้งนะ";
    if (result.toolsUnavailable) answer = `_หมายเหตุ: โมเดล \`${row.model}\` ไม่รองรับการเรียกเครื่องมือ จึงตอบโดยไม่ได้อ่านข้อมูลจากฐานข้อมูลและสร้างคำขออนุมัติไม่ได้ ใช้โมเดลที่รองรับ function calling หากต้องการให้ Agent จัดการงานให้_\n\n${answer}`;
    if (result.limited) answer += "\n\n_งานนี้ใช้เครื่องมือถึงขีดจำกัดต่อหนึ่งคำสั่งแล้ว สั่งต่อได้เลย อานีจำบริบทเดิมไว้ 30 นาที_";
    if (steps.length) answer += `\n\n-# 🔧 ${steps.slice(0, 14).join(" → ").slice(0, 600)}${steps.length > 14 ? ` … (รวม ${steps.length} ขั้นตอน)` : ""}`;
    const nextHistory = [...history, { role: "user", content: safePrompt }, { role: "assistant", content: answer }].slice(-MAX_HISTORY);
    sessions.set(key, { at: Date.now(), messages: nextHistory });
    for (const [id, value] of sessions) if (Date.now() - value.at > SESSION_TTL_MS) sessions.delete(id);
    const pages = splitAgentText(answer);
    await say({ content: pages[0] || "ไม่มีคำตอบ" });
    for (const page of pages.slice(1)) await i.followUp({ content: page, ...eph, allowedMentions: { parse: [] } });
    for (const approvalId of requestedApprovals) {
      const card = await agentActions.getApprovalCard(approvalId, i.guildId, i.user.id);
      if (card) await i.followUp({ ...card, ...eph, allowedMentions: { parse: [] } });
    }
  } catch (error) {
    // ไม่บันทึกเนื้อหา prompt หรือคีย์ลง log; แสดงเฉพาะข้อความผิดพลาดที่ล้างคีย์แล้วให้เจ้าของคำสั่งเห็น (ephemeral)
    const status = Number(error?.status) || 0;
    const code = String(error?.message || "");
    console.warn(`[agent] request failed provider=${row.provider} model=${row.model} status=${status} code=${code.slice(0, 48)}`);
    const errorText = describeAgentError(error, providerLabel(row.provider));
    await say(errorText);
    // If tool calls already created approval records before the provider failed, still expose
    // their private approval cards so the user can review/reject them instead of leaving orphans.
    for (const approvalId of requestedApprovals) {
      const card = await agentActions.getApprovalCard(approvalId, i.guildId, i.user.id).catch(() => null);
      if (card) await i.followUp({ ...card, ...eph, allowedMentions: { parse: [] } }).catch(() => {});
    }
    return;
  } finally {
    apiKey = "";
  }
}

export async function handle(i, say) {
  if (!(["agent", "ผู้ช่วย"].includes(i.commandName))) return false;
  if (!i.guildId) return say("โหมด Agent ใช้ได้ภายในเซิร์ฟเวอร์เท่านั้น");
  const sub = i.options.getSubcommand(false);
  if (sub === "setup") return configure(i, say);
  if (sub === "chat") return chat(i, say);
  if (sub === "status") return status(i, say);
  if (sub === "mode") {
    const level = i.options.getString("level", true) === "auto" ? "auto" : "ask";
    await q(`insert into agent_prefs (guild_id,user_id,autonomy,updated_at) values (?,?,?,datetime('now'))
      on conflict(guild_id,user_id) do update set autonomy=excluded.autonomy, updated_at=datetime('now')`, [String(i.guildId), String(i.user.id), level]);
    return say(level === "auto"
      ? "**โหมด auto**: คำสั่งส่วนตัวผลกระทบต่ำ (ติดตามราคา แจ้งเตือน พักโรล เลือกภูมิภาค ฯลฯ) Agent ทำให้ทันที ส่วนเรื่อง **เงิน สัญญา ประกาศ ความเป็นเจ้าของ** ยังต้องกดอนุมัติทุกครั้ง และคำสั่งแอดมินใช้ผ่าน Agent ไม่ได้"
      : "**โหมด ask**: ทุกคำสั่งที่เปลี่ยนข้อมูลจะรอให้ท่านกดอนุมัติก่อน (คำสั่งอ่านข้อมูลทำทันที)");
  }
  if (sub === "notes") {
    if (i.options.getBoolean("clear")) {
      await q("delete from agent_notes where guild_id=? and user_id=?", [String(i.guildId), String(i.user.id)]);
      return say("ลบบันทึกส่วนตัวทั้งหมดของท่านแล้ว");
    }
    const notes = await q("select id,text from agent_notes where guild_id=? and user_id=? order by id desc limit 30", [String(i.guildId), String(i.user.id)]);
    return say(notes.length ? `**บันทึกส่วนตัวที่อานีจำไว้ (${notes.length})**\n${notes.map(n => `#${n.id} ${n.text}`).join("\n")}`.slice(0, 1900) : "ยังไม่มีบันทึก บอกอานีว่า \"จำไว้ว่า…\" ได้เลย");
  }
  if (sub === "test") return testConnection(i, say);
  if (sub === "remove") {
    await q("delete from agent_credentials where guild_id=? and user_id=?", [String(i.guildId), String(i.user.id)]);
    await q("update agent_reminders set status='cancelled' where guild_id=? and user_id=? and status='pending'", [String(i.guildId), String(i.user.id)]);
    await q("update agent_action_approvals set status='rejected',result_text='Agent configuration removed' where guild_id=? and requester_id=? and status='pending'", [String(i.guildId), String(i.user.id)]);
    sessions.delete(sessionKey(i.guildId, i.user.id));
    return say("ลบการตั้งค่าและ API Key ที่เข้ารหัสของท่านออกจากฐานข้อมูลแล้ว");
  }
  return say("ใช้ `/agent setup`, `/agent chat`, `/agent mode`, `/agent notes`, `/agent test`, `/agent status` หรือ `/agent remove`");
}

export async function onButton(i) {
  const [, action, ownerId] = String(i.customId || "").split(":");
  if (["approve", "reject"].includes(action)) return agentActions.onButton(i, action, ownerId);
  if (action !== "key" || String(ownerId) !== String(i.user.id)) {
    return i.reply({ content: "ปุ่มนี้เป็นของผู้ตั้งค่าคนอื่น กรุณาใช้คำสั่งของตนเอง", ...eph });
  }
  const row = await getConfig(i.guildId, i.user.id);
  if (!row) return i.reply({ content: "ไม่พบการตั้งค่า Agent กรุณาเริ่มด้วย `/agent setup`", ...eph });
  const modal = new ModalBuilder().setCustomId(`agent:key:${i.user.id}`).setTitle("ตั้งค่า API Key");
  const field = new TextInputBuilder().setCustomId("api_key").setLabel(`API Key · ${providerLabel(row.provider)}`)
    .setStyle(TextInputStyle.Short).setMinLength(10).setMaxLength(512).setRequired(true)
    .setPlaceholder("วาง API Key ของท่านที่นี่");
  modal.addComponents(new ActionRowBuilder().addComponents(field));
  return i.showModal(modal);
}

export async function onModal(i) {
  const [, action, ownerId] = String(i.customId || "").split(":");
  if (action !== "key" || String(ownerId) !== String(i.user.id) || !i.guildId) {
    return i.reply({ content: "คำขอตั้งค่าไม่ถูกต้องหรือหมดอายุแล้ว", ...eph });
  }
  // ตอบรับก่อน แล้วค่อยบันทึก/ทดสอบการเชื่อมต่อ (การทดสอบอาจใช้หลายวินาที เกินเวลา 3 วินาทีของ Discord)
  await i.deferReply(eph);
  const keyProblem = masterKeyError();
  if (keyProblem) return i.editReply({ content: keyProblem });
  const value = i.fields.getTextInputValue("api_key").trim().replace(/^Bearer\s+/i, "");
  let row;
  try { row = await getConfig(i.guildId, i.user.id); }
  catch { return i.editReply({ content: "อ่านการตั้งค่าไม่สำเร็จ กรุณาลองใหม่" }); }
  if (!row) return i.editReply({ content: "ไม่พบการตั้งค่า Agent กรุณาใช้ `/agent setup` อีกครั้ง" });
  try {
    const ciphertext = encryptAgentSecret(value, KEY_MASTER(), aad(i.guildId, i.user.id));
    await q(`update agent_credentials set encrypted_key=?,updated_at=datetime('now') where guild_id=? and user_id=?`,
      [ciphertext, String(i.guildId), String(i.user.id)]);
  } catch (error) {
    const message = error?.message === "INVALID_AGENT_API_KEY" ? "รูปแบบ API Key ไม่ถูกต้อง กรุณาตรวจสอบแล้วลองใหม่" : "ไม่สามารถเข้ารหัสและบันทึก API Key ได้ กรุณาตรวจ Environment และฐานข้อมูล";
    return i.editReply({ content: message });
  }
  // ทดสอบเชื่อมต่อจริงทันที เพื่อให้รู้ว่าคีย์/โมเดลใช้ได้ก่อนเริ่มสั่งงาน
  const report = await connectionReport(row, value);
  const saved = `บันทึก API Key ของ **${providerLabel(row.provider)}** แบบเข้ารหัสแล้ว คีย์จะไม่ถูกแสดงในข้อความหรือสถานะของบอท`;
  return i.editReply({
    content: report.ok
      ? `${saved}\n✅ ${report.text}\nใช้ \`/agent chat\` ได้เลย`
      : `${saved}\n❌ ทดสอบเชื่อมต่อไม่ผ่าน: ${report.text}`,
    components: report.ok ? [] : [keyButton(i.user.id)],
  });
}

export const _agentModuleTest = { aad, sessionKey, masterKeyError, SESSION_TTL_MS, MAX_HISTORY };

// /agent — personal AI agent for AWB. User keys are encrypted before entering D1.
import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle,
  MessageFlags, SlashCommandBuilder,
} from "discord.js";
import { q, E } from "./lib.js";
import {
  AGENT_PROVIDERS, decryptAgentSecret, encryptAgentSecret, redactAgentInput, runAgent,
  splitAgentText, validateAgentModel, validateAgentProvider,
} from "./agent-core.js";
import * as agentActions from "./agent-actions.js";

const eph = { flags: MessageFlags.Ephemeral };
const KEY_MASTER = () => String(E.AGENT_ENCRYPTION_KEY || "").trim();
const sessions = new Map();
const SESSION_TTL_MS = 30 * 60_000;
const MAX_HISTORY = 8;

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
  .addSubcommand(s => s.setName("status").setDescription("ตรวจสอบการตั้งค่า Agent ของตนเอง"))
  .addSubcommand(s => s.setName("remove").setDescription("ลบการตั้งค่าและ API Key ของตนเอง"));

export const commands = [command];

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

async function chat(i, say) {
  const row = await getConfig(i.guildId, i.user.id);
  if (!row) return say("ยังไม่ได้ตั้งค่า Agent ใช้ `/agent setup` ก่อนนะ");
  if (!row.encrypted_key) return say({ content: "ยังไม่มี API Key กรุณาตั้งค่าผ่านปุ่มด้านล่าง", components: [keyButton(i.user.id)] });
  const keyProblem = masterKeyError();
  if (keyProblem) return say(`${keyProblem}\nAPI Key ที่เข้ารหัสไว้จะไม่สามารถถอดรหัสได้จนกว่าจะตั้งค่ากุญแจหลักเดิมกลับมา`);

  let apiKey;
  try { apiKey = decryptAgentSecret(row.encrypted_key, KEY_MASTER(), aad(i.guildId, i.user.id)); }
  catch {
    return say({ content: "ถอดรหัส API Key ไม่สำเร็จ อาจเกิดจากการเปลี่ยน `AGENT_ENCRYPTION_KEY` หรือข้อมูลรับรองเสียหาย กรุณากรอก API Key ใหม่", components: [keyButton(i.user.id)] });
  }

  const prompt = i.options.getString("prompt", true).trim();
  const key = sessionKey(i.guildId, i.user.id);
  const requestedApprovals = [];
  const stored = sessions.get(key);
  const history = stored && Date.now() - stored.at < SESSION_TTL_MS ? stored.messages : [];
  try {
    const safePrompt = redactAgentInput(prompt);
    const result = await runAgent({ provider: row.provider, model: row.model, apiKey, prompt: safePrompt, history,
      userId: i.user.id, guildId: i.guildId, query: q,
      requestAction: async (name, args) => {
        const request = await agentActions.requestAgentAction({ name, args, guildId: i.guildId, channelId: i.channelId, userId: i.user.id });
        if (request?.ok && request.approval_id) requestedApprovals.push(Number(request.approval_id));
        return request;
      },
    });
    const answer = String(result.answer || "").trim() || "ยังไม่ได้รับคำตอบจากโมเดล ลองเรียกอีกครั้งนะ";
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
    // Do not log provider response bodies, API credentials, or the user's prompt.
    const status = Number(error?.status) || 0;
    const code = String(error?.message || "");
    console.warn(`[agent] request failed provider=${row.provider} status=${status} code=${code.slice(0, 48)}`);
    let errorText = "อานี Agent ติดต่อผู้ให้บริการไม่สำเร็จหรือใช้เวลานานเกินกำหนด กรุณาลองอีกครั้งและตรวจสถานะ API ของผู้ให้บริการ";
    if (status === 401 || status === 403) errorText = "ผู้ให้บริการปฏิเสธ API Key นี้ กรุณาตรวจสอบคีย์และสิทธิ์การใช้งาน แล้วตั้งค่าใหม่";
    else if (status === 404) errorText = "ไม่พบโมเดลนี้ หรือโมเดลไม่รองรับการเรียกเครื่องมือ กรุณาตรวจรหัสโมเดลและความสามารถด้าน tool/function calling ของรุ่นนั้น";
    else if (status === 429) errorText = "ผู้ให้บริการแจ้งว่าเกินโควตาหรือเรียกถี่เกินไป กรุณาตรวจเครดิตและ rate limit ของ API Key";
    else if (status === 400) errorText = "คำขอถูกผู้ให้บริการปฏิเสธ โมเดลอาจไม่รองรับเครื่องมือของ Agent หรือรูปแบบคำขอนี้ กรุณาลองโมเดลที่รองรับ function calling";
    else if (code === "AGENT_TOOL_ROUND_LIMIT" || code === "AGENT_TOOL_CALL_LIMIT") errorText = "งานนี้ต้องใช้เครื่องมือหลายรอบเกินขอบเขตความปลอดภัยที่ตั้งไว้ ลองแบ่งเป็นงานย่อยนะ";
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
  if (sub === "remove") {
    await q("delete from agent_credentials where guild_id=? and user_id=?", [String(i.guildId), String(i.user.id)]);
    await q("update agent_action_approvals set status='rejected',result_text='Agent configuration removed' where guild_id=? and requester_id=? and status='pending'", [String(i.guildId), String(i.user.id)]);
    sessions.delete(sessionKey(i.guildId, i.user.id));
    return say("ลบการตั้งค่าและ API Key ที่เข้ารหัสของท่านออกจากฐานข้อมูลแล้ว");
  }
  return say("ใช้ `/agent setup`, `/agent chat`, `/agent status` หรือ `/agent remove`");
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
  const keyProblem = masterKeyError();
  if (keyProblem) return i.reply({ content: keyProblem, ...eph });
  const value = i.fields.getTextInputValue("api_key").trim().replace(/^Bearer\s+/i, "");
  let row;
  try { row = await getConfig(i.guildId, i.user.id); }
  catch { return i.reply({ content: "อ่านการตั้งค่าไม่สำเร็จ กรุณาลองใหม่", ...eph }); }
  if (!row) return i.reply({ content: "ไม่พบการตั้งค่า Agent กรุณาใช้ `/agent setup` อีกครั้ง", ...eph });
  try {
    const ciphertext = encryptAgentSecret(value, KEY_MASTER(), aad(i.guildId, i.user.id));
    await q(`update agent_credentials set encrypted_key=?,updated_at=datetime('now') where guild_id=? and user_id=?`,
      [ciphertext, String(i.guildId), String(i.user.id)]);
    return i.reply({ content: `บันทึก API Key ของ **${providerLabel(row.provider)}** แบบเข้ารหัสแล้ว คีย์จะไม่ถูกแสดงในข้อความหรือสถานะของบอท`, ...eph });
  } catch (error) {
    const message = error?.message === "INVALID_AGENT_API_KEY" ? "รูปแบบ API Key ไม่ถูกต้อง กรุณาตรวจสอบแล้วลองใหม่" : "ไม่สามารถเข้ารหัสและบันทึก API Key ได้ กรุณาตรวจ Environment และฐานข้อมูล";
    return i.reply({ content: message, ...eph });
  }
}

export const _agentModuleTest = { aad, sessionKey, masterKeyError, SESSION_TTL_MS, MAX_HISTORY };

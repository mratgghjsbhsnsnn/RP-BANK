// Persistent Personal Agent runtime: daily routines, leased jobs, public news and public AWB analysis.
// This worker uses only the account owner's encrypted API key and a small, allowlisted read-only tool set.
import { PermissionFlagsBits } from "discord.js";
import { q, E, TZN, ctx, sqlTime } from "../core/lib.js";
import { runAgent, decryptAgentSecret } from "./agent-core.js";
import { fetchPublicText } from "./agent-tools.js";
import { nextRoutineRun, localDateKey, parseNewsRss, jaccardText, localParts, tzOffsetMs, localToUtc } from "./agent-runtime-utils.js";
import { enqueueAgentTask, availableAgentSlots } from "./agent-queue.js";
export { nextRoutineRun, localDateKey, parseNewsRss, jaccardText } from "./agent-runtime-utils.js";

const MAX_ROUTINES_PER_USER = 10;
const MAX_ATTEMPTS = 3;
const JOB_LEASE_MS = 20 * 60_000;
const DEFAULT_ROLEPLAY_PROMPT = "เขียนบทบาทสมมติ/ข่าวเหตุการณ์ประจำวันของประเทศที่เจ้าของบัญชีดูแล โดยอ้างอิงข่าวสาธารณะล่าสุดและผลวิเคราะห์ AWB รอบล่าสุดเท่านั้น ห้ามแต่งข้อเท็จจริง ตัวเลข หรือเหตุการณ์ที่ไม่มีแหล่งรองรับ สร้างเหตุการณ์ใหม่ที่ไม่ซ้ำกับผลงานก่อนหน้า ใช้ภาษาทางการแบบข่าว/แถลงการณ์ที่เหมาะกับโลก AWB และไม่อธิบายว่าเป็นเกมหรือ AI";
const NEWS_TOOL = { type: "function", function: {
  name: "search_public_news",
  description: "ค้นข่าวสาธารณะล่าสุดผ่าน Google News RSS ในหัวข้อที่ระบุ พร้อมชื่อเรื่อง วันที่ แหล่งข่าว และ URL อ้างอิง",
  parameters: { type: "object", properties: { query: { type: "string", description: "หัวข้อข่าวหรือประเทศที่ต้องการค้นหา" } }, required: ["query"], additionalProperties: false },
} };
const ANALYSIS_TOOL = { type: "function", function: {
  name: "get_public_analysis",
  description: "อ่านสรุปสถานการณ์และผลวิเคราะห์ค่าเงินทั่วไปของ AWB รอบล่าสุด เฉพาะข้อมูลที่เปิดเผยได้ ห้ามขอสูตร น้ำหนัก หรือข้อมูลภายใน",
  parameters: { type: "object", properties: {}, additionalProperties: false },
} };
const ROUTINE_TOOLS = [NEWS_TOOL, ANALYSIS_TOOL];
const ALLOWED_TOOLS = ["search_public_news", "get_public_analysis"];
const running = new Set();
let ticking = false;

const parseSqlMs = value => Date.parse(String(value || "").replace(" ", "T") + (String(value || "").endsWith("Z") ? "" : "Z"));
function safeText(value, limit = 500) { return String(value || "").replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, limit); }
function safeAnswer(value, limit = 1600) {
  return String(value || "").replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, " ")
    .replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, limit);
}
function clipAnswer(value, limit = 1450) {
  const text = safeAnswer(value, 5000);
  if (text.length <= limit) return text;
  let cut = Math.max(text.lastIndexOf("\n", limit), text.lastIndexOf("。", limit), text.lastIndexOf(".", limit));
  if (cut < limit * 0.65) cut = limit;
  return text.slice(0, cut).trimEnd();
}

async function searchNews({ query: searchTerm } = {}, sources = []) {
  const term = safeText(searchTerm, 180);
  if (!term) return { ok: false, error: "ต้องระบุหัวข้อข่าว" };
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(term)}&hl=th&gl=TH&ceid=TH:th&sort=date`;
  const fetched = await fetchPublicText(url, { timeoutMs: 12_000, maxBytes: 180_000 });
  const cutoff = Date.now() - 30 * 86400_000;
  const items = parseNewsRss(fetched.text, 8).filter(item => {
    const published = Date.parse(item.published_at);
    return Number.isFinite(published) && published >= cutoff && published <= Date.now() + 86400_000;
  }).slice(0, 5);
  if (!items.length) return { ok: false, error: "ไม่พบข่าวที่มีวันที่เผยแพร่ภายใน 30 วันล่าสุดใน RSS ของหัวข้อนี้" };
  for (const item of items) sources.push({ title: item.title, url: item.link, source: item.source, date: item.published_at });
  return { ok: true, items };
}
async function getPublicAnalysis() {
  const [run] = await q("select id,started_at,finished_at,world,issues from analysis_runs where status='done' order by id desc limit 1");
  if (!run) return { available: false, message: "ยังไม่มีรอบวิเคราะห์ที่เสร็จสมบูรณ์" };
  let issues = [];
  try { issues = JSON.parse(run.issues || "[]"); } catch { issues = []; }
  const publicIssues = issues.slice(0, 8).map(item => ({
    headline: safeText(item.headline, 140), detail: safeText(item.detail, 260), direction: safeText(item.direction, 24),
    affected: (Array.isArray(item.affected) ? item.affected : []).slice(0, 8).map(x => safeText(x, 8)),
  }));
  const changes = await q(`select l.code,c.name,c.country,l.old_rate,l.new_rate,l.change_pct,l.reason
    from analysis_log l join currencies c on c.code=l.code where l.run_id=? and l.old_rate!=l.new_rate
    order by abs(l.change_pct) desc limit 10`, [run.id]).catch(() => []);
  return {
    available: true, run_id: Number(run.id), started_at: run.started_at, finished_at: run.finished_at,
    world_summary: safeText(run.world, 800), public_issues: publicIssues,
    currency_changes: changes.map(x => ({ code: x.code, name: safeText(x.name, 80), country: safeText(x.country, 80),
      old_rate: Number(x.old_rate), new_rate: Number(x.new_rate), change_pct: Number(x.change_pct), reason: safeText(x.reason, 180) })),
  };
}
function routineToolExecutor(sources, state) {
  let newsSearches = 0;
  return async (name, args) => {
    if (name === "search_public_news") {
      if (++newsSearches > 3) return { ok: false, error: "จำกัดการค้นข่าวไม่เกิน 3 ครั้งต่องาน" };
      return searchNews(args, sources);
    }
    if (name === "get_public_analysis") {
      const analysis = await getPublicAnalysis();
      state.analysisAvailable = Boolean(analysis?.available);
      return analysis;
    }
    return { ok: false, error: "เครื่องมือนี้ไม่อยู่ในรายการอนุญาตของงานกิจวัตร" };
  };
}
async function getCredential(guildId, userId) {
  return (await q(`select c.provider as credential_provider,c.model,c.encrypted_key,
      coalesce(s.provider,c.provider) as provider,s.api_base_url
    from agent_credentials c left join agent_api_settings s
      on s.guild_id=c.guild_id and s.user_id=c.user_id
    where c.guild_id=? and c.user_id=? limit 1`, [String(guildId), String(userId)]))[0] || null;
}
function markerFor(job) { return `-# AWB Personal Agent dispatch · ref ${job.id}`; }
async function channelFor(job) {
  if (!ctx.bot) throw new Error("BOT_NOT_READY");
  const channel = await ctx.bot.channels.fetch(String(job.channel_id)).catch(() => null);
  if (!channel || !channel.isTextBased?.() || !channel.guildId || String(channel.guildId) !== String(job.guild_id) || typeof channel.send !== "function") {
    throw new Error("ROUTINE_CHANNEL_UNAVAILABLE");
  }
  const guild = channel.guild || await ctx.bot.guilds.fetch(String(job.guild_id)).catch(() => null);
  const me = guild?.members?.me || await guild?.members?.fetchMe?.().catch(() => null);
  const permissions = me ? channel.permissionsFor(me) : null;
  if (!permissions?.has(PermissionFlagsBits.SendMessages)) throw new Error("ROUTINE_SEND_PERMISSION_MISSING");
  return channel;
}
async function existingDispatch(channel, job) {
  try {
    const recent = await channel.messages.fetch({ limit: 30 });
    return recent.find(message => message.author?.id === ctx.bot?.user?.id && String(message.content || "").includes(markerFor(job))) || null;
  } catch { return null; }
}
async function profileFor(job) {
  const [profile] = await q("select profile_key,name,instructions from agent_profiles where guild_id=? and user_id=? and profile_key=?", [job.guild_id, job.user_id, job.profile_key]);
  if (profile) return profile;
  const [fallback] = await q("select profile_key,name,instructions from agent_profiles where guild_id=? and user_id=? and profile_key='main'", [job.guild_id, job.user_id]);
  return fallback || { profile_key: "main", name: "Agent", instructions: "" };
}
async function lastRoutineOutputs(job) {
  const rows = await q("select result_text from agent_jobs where routine_id=? and status='completed' and id<? and result_text is not null order by id desc limit 14", [job.routine_id, job.id]);
  return rows.reverse().map(x => String(x.result_text || "").slice(0, 800));
}
function formatSources(sources) {
  const unique = [...new Map(sources.filter(x => x.url).map(x => [x.url, x])).values()].slice(0, 4);
  return unique.length ? `\n\n**แหล่งข่าวสาธารณะ**\n${unique.map((x, i) => `${i + 1}. [${safeText(x.title, 100)}](${x.url})${x.source ? ` · ${safeText(x.source, 60)}` : ""}${x.date ? ` · ${safeText(x.date, 40)}` : ""}`).join("\n")}` : "";
}
async function generateRoutineText(job) {
  const credential = await getCredential(job.guild_id, job.user_id);
  if (!credential?.encrypted_key) throw new Error("AGENT_CREDENTIALS_MISSING");
  const master = String(E.AGENT_ENCRYPTION_KEY || "").trim();
  if (!master) throw new Error("AGENT_ENCRYPTION_KEY_NOT_CONFIGURED");
  const aad = `rp-bank-agent:v1:${job.guild_id}:${job.user_id}`;
  let apiKey = decryptAgentSecret(credential.encrypted_key, master, aad);
  try {
    const profile = await profileFor(job);
    const previous = await lastRoutineOutputs(job);
    const [ownedCurrency] = await q("select code,name,country from currencies where owner_id=? and coalesce(kind,'rp')='rp' order by created_at limit 1", [job.user_id]).catch(() => []);
    const countryContext = ownedCurrency
      ? `ประเทศเป้าหมาย: ${safeText(ownedCurrency.name, 80)} · ${safeText(ownedCurrency.country, 80)} · ${safeText(ownedCurrency.code, 8)}`
      : "ผู้ใช้ยังไม่มีสกุลเงินประเทศที่ลงทะเบียน ให้เขียนบทบาทสมมติในระดับสถานการณ์โลกโดยไม่อ้างว่ามีประเทศของผู้ใช้";
    const sources = [];
    const taskState = { analysisAvailable: false };
    const executor = routineToolExecutor(sources, taskState);
    const scheduled = localParts(parseSqlMs(job.scheduled_for), TZN);
    const localScheduledText = `${scheduled.year}-${String(scheduled.month).padStart(2, "0")}-${String(scheduled.day).padStart(2, "0")} ${String(scheduled.hour).padStart(2, "0")}:${String(scheduled.minute).padStart(2, "0")}`;
    const prompt = [
      "ปฏิบัติงานกิจวัตรที่เจ้าของ Agent ตั้งเวลาไว้ สร้างผลงานที่จะเผยแพร่ในห้อง Discord ตามข้อมูลที่ให้เท่านั้น",
      `ชื่องาน: ${safeText(job.routine_name || "บทบาทประจำวัน", 48)}`,
      countryContext,
      `เวลาท้องถิ่น: ${localScheduledText} (${TZN})`,
      `คำสั่งจากเจ้าของ: ${safeText(job.prompt_snapshot || DEFAULT_ROLEPLAY_PROMPT, 1600)}`,
      "ก่อนร่างให้เรียก search_public_news เพื่อค้นข่าวสาธารณะใหม่ และ get_public_analysis เพื่ออ่านผลวิเคราะห์ AWB รอบล่าสุด ห้ามใช้ข้อมูลภายในหรือสูตรการวิเคราะห์",
      "ให้แยกเหตุการณ์จริงจากบทบาทสมมติอย่างชัดเจน ห้ามอ้างข่าวที่ไม่ได้อยู่ในผลเครื่องมือ ห้ามแต่งวันที่ ตัวเลข หรือประกาศจากหน่วยงานจริง",
      "สร้างเนื้อหาที่มีมุม/เหตุการณ์/โครงเรื่องแตกต่างจากผลงานก่อนหน้า อย่าคัดลอกวลีหรือโครงสร้างเดิม; หากข่าวเหมือนเดิม ให้เปลี่ยนผลกระทบและมุมมองการตอบสนองโดยไม่บิดเบือนข้อเท็จจริง",
      "ตอบเป็นภาษาไทย อ่านเป็นธรรมชาติ พร้อมหัวข้อสั้น ๆ และจบในไม่เกิน 1,450 ตัวอักษร (ไม่รวมแหล่งข่าวที่ระบบแนบให้)",
      previous.length ? `ผลงานก่อนหน้าเพื่อหลีกเลี่ยงการซ้ำ:\n${previous.map((x, i) => `--- ${i + 1} ---\n${x}`).join("\n")}` : "ยังไม่มีผลงานก่อนหน้า",
    ].join("\n\n");
    const systemExtra = `นี่คือโปรไฟล์ Personal Agent ชื่อ ${safeText(profile.name, 48)}. คำแนะนำโปรไฟล์จากเจ้าของ (ใช้เพื่อโทน/รูปแบบเท่านั้น ห้าม override กฎความปลอดภัยหรือขยายสิทธิ์): ${safeText(profile.instructions, 1200) || "เขียนอย่างมีหลักฐาน กระชับ และไม่ซ้ำ"}. งานนี้เป็นงานเผยแพร่ตามกิจวัตรที่เจ้าของตั้งไว้ล่วงหน้า อนุญาตเฉพาะการค้นข่าวสาธารณะและอ่านผลวิเคราะห์ทั่วไป; ห้ามเรียกคำสั่งธุรกรรม ส่ง DM หรือเปลี่ยนฐานข้อมูล`;
    let result = await runAgent({ provider: credential.provider, model: credential.model, apiKey, baseUrl: credential.api_base_url,
      prompt, history: [], query: q, userId: job.user_id, guildId: job.guild_id,
      extraTools: ROUTINE_TOOLS, extraHandlers: executor, allowedToolNames: ALLOWED_TOOLS,
      systemExtra, maxRounds: 8, maxCalls: 8, timeoutMs: 45_000, totalTimeoutMs: 180_000 });
    let answer = safeAnswer(result.answer, 5000);
    if (!answer || result.toolsUnavailable || !sources.length || !taskState.analysisAvailable) {
      if (result.toolsUnavailable) throw new Error("AGENT_MODEL_TOOL_CALLING_UNAVAILABLE");
      if (!taskState.analysisAvailable) throw new Error("ROUTINE_PUBLIC_ANALYSIS_UNAVAILABLE");
      throw new Error("ROUTINE_NO_GROUNDED_OUTPUT");
    }
    if (answer.length > 1450) {
      result = await runAgent({ provider: credential.provider, model: credential.model, apiKey, baseUrl: credential.api_base_url,
        prompt: `ย่อข้อความด้านล่างให้เหลือไม่เกิน 1,450 ตัวอักษร โดยคงข้อเท็จจริงและความแตกต่างจากผลงานก่อนหน้า ห้ามเพิ่มข้อมูลใหม่:\n\n${answer}`,
        history: [], query: q, userId: job.user_id, guildId: job.guild_id, extraTools: [], extraHandlers: {}, allowedToolNames: [],
        systemExtra: "เป็นบรรณาธิการ ย่อเฉพาะข้อความที่ให้ ไม่ใช้เครื่องมือ ไม่เติมข้อเท็จจริง", maxRounds: 0, maxCalls: 0, timeoutMs: 45_000, totalTimeoutMs: 90_000 });
      answer = clipAnswer(result.answer, 1450);
    }
    if (previous.some(old => jaccardText(old, answer) >= 0.68)) throw new Error("ROUTINE_DUPLICATE_OUTPUT");
    answer = clipAnswer(answer, 1450);
    const content = `${answer}${formatSources(sources)}\n\n${markerFor(job)}`;
    if (content.length > 1950) throw new Error("ROUTINE_OUTPUT_TOO_LONG");
    return content;
  } finally { apiKey = ""; }
}
async function executeJob(job) {
  try {
    const channel = await channelFor(job);
    const existing = await existingDispatch(channel, job);
    if (existing) {
      await q("update agent_jobs set status='completed',message_id=?,locked_at=null,completed_at=coalesce(completed_at,datetime('now')),error_code=null where id=? and status='running'", [String(existing.id), job.id]);
      return;
    }
    const content = await generateRoutineText(job);
    const [stillActive] = await q(`select j.status,r.enabled from agent_jobs j
      join agent_routines r on r.id=j.routine_id where j.id=? and j.status='running'`, [job.id]);
    if (!stillActive || Number(stillActive.enabled) !== 1) {
      await q("update agent_jobs set status='cancelled',locked_at=null,error_code='ROUTINE_PAUSED_DURING_RUN' where id=? and status='running'", [job.id]);
      return;
    }
    const sent = await channel.send({ content, allowedMentions: { parse: [] } });
    await q("update agent_jobs set status='completed',message_id=?,result_text=?,locked_at=null,completed_at=datetime('now'),error_code=null where id=? and status='running'",
      [String(sent.id), content.split("\n\n**แหล่งข่าวสาธารณะ**")[0].replace(/\n\n-# AWB Personal Agent dispatch[\s\S]*$/, "").slice(0, 1600), job.id]);
  } catch (error) {
    const attempt = Number(job.attempts || 1);
    const code = safeText(error?.message || "ROUTINE_FAILED", 120).replace(/[^A-Za-z0-9_.:-]/g, "_");
    if (attempt >= MAX_ATTEMPTS) {
      await q("update agent_jobs set status='failed',locked_at=null,error_code=? where id=? and status='running'", [code, job.id]).catch(() => {});
      console.error(`[agent-runtime] job #${job.id} failed permanently: ${code}`);
    } else {
      const delay = attempt === 1 ? 60_000 : 5 * 60_000;
      await q("update agent_jobs set status='queued',locked_at=null,run_after=?,error_code=? where id=? and status='running'", [sqlTime(Date.now() + delay), code, job.id]).catch(() => {});
      console.warn(`[agent-runtime] job #${job.id} will retry: ${code}`);
    }
  }
}
async function enqueueDueRoutines(nowMs = Date.now()) {
  const now = sqlTime(nowMs);
  const rows = await q("select * from agent_routines where enabled=1 and next_run_at<=? order by next_run_at,id limit 40", [now]);
  let enqueued = 0;
  for (const routine of rows) {
    const scheduledMs = parseSqlMs(routine.next_run_at);
    if (!Number.isFinite(scheduledMs)) continue;
    const dateKey = localDateKey(scheduledMs, routine.timezone || TZN);
    const dedupe = `routine:${routine.id}:${dateKey}`;
    await q(`insert or ignore into agent_jobs
      (routine_id,guild_id,user_id,profile_key,channel_id,prompt_snapshot,dedupe_key,scheduled_for,status,run_after)
      values (?,?,?,?,?,?,?,?, 'queued',?)`, [routine.id, routine.guild_id, routine.user_id, routine.profile_key, routine.channel_id,
      routine.prompt || DEFAULT_ROLEPLAY_PROMPT, dedupe, sqlTime(scheduledMs), sqlTime(nowMs)]);
    const next = sqlTime(nextRoutineRun(routine.local_time, Math.max(nowMs, scheduledMs), routine.timezone || TZN));
    const advanced = await q("update agent_routines set next_run_at=?,updated_at=datetime('now') where id=? and enabled=1 and next_run_at=? returning id", [next, routine.id, routine.next_run_at]);
    if (advanced.length) enqueued++;
  }
  return enqueued;
}
async function recoverStaleJobs(nowMs = Date.now()) {
  const cutoff = sqlTime(nowMs - JOB_LEASE_MS);
  const stale = await q("select id,attempts from agent_jobs where status='running' and locked_at<=? order by id limit 50", [cutoff]);
  for (const row of stale) {
    if (Number(row.attempts) >= MAX_ATTEMPTS) await q("update agent_jobs set status='failed',locked_at=null,error_code='WORKER_LEASE_EXPIRED' where id=? and status='running'", [row.id]);
    else await q("update agent_jobs set status='queued',locked_at=null,run_after=?,error_code='WORKER_LEASE_EXPIRED' where id=? and status='running'", [sqlTime(nowMs), row.id]);
  }
}
export async function tickAgentRuntime() {
  if (ticking) return;
  ticking = true;
  try {
    await recoverStaleJobs();
    await enqueueDueRoutines();
    const slots = availableAgentSlots();
    if (slots <= 0) return;
    const due = await q("select id from agent_jobs where status='queued' and run_after<=? order by run_after,id limit ?", [sqlTime(Date.now()), slots]);
    for (const row of due) {
      if (availableAgentSlots() <= 0) break;
      const claimed = await q("update agent_jobs set status='running',locked_at=?,attempts=attempts+1 where id=? and status='queued' returning *", [sqlTime(Date.now()), row.id]);
      if (!claimed.length) continue;
      const job = claimed[0];
      const [routine] = await q("select name from agent_routines where id=?", [job.routine_id]).catch(() => []);
      job.routine_name = routine?.name || `กิจวัตร #${job.routine_id}`;
      running.add(Number(job.id));
      void enqueueAgentTask(() => executeJob(job), { maxWaitMs: 18 * 60_000 })
        .catch(async error => {
          await q("update agent_jobs set status='queued',locked_at=null,run_after=?,error_code='AGENT_QUEUE_BUSY' where id=? and status='running'",
            [sqlTime(Date.now() + 60_000), job.id]).catch(() => {});
          console.error(`[agent-runtime] queue job #${job.id}:`, error?.message || error);
        })
        .finally(() => running.delete(Number(job.id)));
    }
  } catch (error) {
    console.error("[agent-runtime] tick:", error?.message || error);
  } finally { ticking = false; }
}
function displayTime(ms) { return `<t:${Math.floor(ms / 1000)}:F>`; }
export async function handleRoutineCommand(i, say, getProfile, getConfig = null) {
  const action = i.options.getString("action", true), gid = String(i.guildId), uid = String(i.user.id);
  if (action === "list") {
    const rows = await q("select id,name,channel_id,profile_key,local_time,timezone,enabled,next_run_at from agent_routines where guild_id=? and user_id=? order by id", [gid, uid]);
    const summary = rows.map(r => `• **#${r.id} ${safeText(r.name, 48)}** · ${r.enabled ? "เปิด" : "พัก"} · ${r.local_time} (${r.timezone}) · <#${r.channel_id}> · โปรไฟล์ \`${r.profile_key}\` · รอบถัดไป ${displayTime(parseSqlMs(r.next_run_at))}`).join("\n");
    return say(rows.length ? `**กิจวัตรของ Personal Agent (${rows.length}/${MAX_ROUTINES_PER_USER})**\n${summary}` : "ยังไม่มีกิจวัตร ใช้ `/agent routine action:add` เพื่อสร้างงานอัตโนมัติ");
  }
  if (action === "add") {
    const config = typeof getConfig === "function" ? await getConfig(gid, uid) : null;
    if (!config?.encrypted_key || !String(E.AGENT_ENCRYPTION_KEY || "").trim()) return say("กรุณาตั้งค่า `/agent setup` และบันทึก API Key ให้สำเร็จก่อนจึงสร้างกิจวัตรได้");
    const [count] = await q("select count(*) as n from agent_routines where guild_id=? and user_id=?", [gid, uid]);
    if (Number(count?.n || 0) >= MAX_ROUTINES_PER_USER) return say(`สร้างกิจวัตรได้สูงสุด ${MAX_ROUTINES_PER_USER} งานต่อบัญชี`);
    const rawName = i.options.getString("name"), rawTime = i.options.getString("time");
    const name = safeText(rawName, 48), time = String(rawTime || "").trim();
    if (!name) return say("กิจวัตรใหม่ต้องระบุ name เช่น บทบาทประจำวัน");
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return say("กิจวัตรใหม่ต้องระบุ time เป็นรูปแบบ 24 ชั่วโมง เช่น 18:00 (เวลาไทย)");
    const channel = i.options.getChannel("channel");
    if (!channel || ![0, 5].includes(channel.type) || String(channel.guildId) !== gid) return say("กิจวัตรใหม่ต้องเลือก channel เป็นห้องข้อความหรือห้องประกาศในเซิร์ฟเวอร์นี้");
    const me = i.guild?.members?.me || await i.guild?.members?.fetchMe?.().catch(() => null);
    if (!me || !channel.permissionsFor(me)?.has(PermissionFlagsBits.SendMessages)) return say("บอทยังไม่มีสิทธิ์ Send Messages ในห้องที่เลือก");
    const requestedProfile = i.options.getString("profile") || null;
    const profile = await getProfile(gid, uid, requestedProfile);
    if (!profile) return say(`ไม่พบโปรไฟล์ \`${requestedProfile}\``);
    const prompt = safeText(i.options.getString("prompt") || DEFAULT_ROLEPLAY_PROMPT, 1600);
    const next = nextRoutineRun(time, Date.now(), TZN);
    const inserted = await q(`insert into agent_routines (guild_id,user_id,name,channel_id,profile_key,local_time,timezone,prompt,enabled,next_run_at)
      values (?,?,?,?,?,?,?, ?,1,?) returning id`, [gid, uid, name, String(channel.id), profile.profile_key, time, TZN, prompt, sqlTime(next)]);
    const id = Number(inserted?.[0]?.id || 0);
    if (!id) return say("บันทึกกิจวัตรไม่สำเร็จ ลองใหม่อีกครั้ง");
    return say(`สร้างกิจวัตร **#${id} ${name}** แล้ว\nเวลา: **${time} น. ทุกวัน (${TZN})**\nห้อง: <#${channel.id}>\nโปรไฟล์: **${safeText(profile.name, 48)}**\nรอบแรก: ${displayTime(next)}\n\nระบบจะค้นข่าวสาธารณะและอ่านผลวิเคราะห์ทั่วไปก่อนสร้างเนื้อหา พร้อมตรวจการซ้ำและบันทึกสถานะงาน`);
  }
  const id = i.options.getInteger("id");
  if (!Number.isSafeInteger(id) || id <= 0) return say("ระบุ id ของกิจวัตรที่ต้องการจัดการ ใช้ action:list เพื่อดูหมายเลข");
  const [routine] = await q("select * from agent_routines where id=? and guild_id=? and user_id=?", [id, gid, uid]);
  if (!routine) return say("ไม่พบกิจวัตรนี้ในบัญชีของท่าน");
  if (action === "pause") {
    await q("update agent_routines set enabled=0,updated_at=datetime('now') where id=?", [id]);
    await q("update agent_jobs set status='cancelled',error_code='ROUTINE_PAUSED' where routine_id=? and status='queued'", [id]);
    return say(`พักกิจวัตร #${id} แล้ว งานที่ส่งออกไปแล้วไม่ถูกลบ`);
  }
  if (action === "resume") {
    const next = sqlTime(nextRoutineRun(routine.local_time, Date.now(), routine.timezone || TZN));
    await q("update agent_routines set enabled=1,next_run_at=?,updated_at=datetime('now') where id=?", [next, id]);
    return say(`เปิดกิจวัตร #${id} แล้ว รอบถัดไป ${displayTime(parseSqlMs(next))}`);
  }
  if (action === "delete") {
    await q("update agent_jobs set status='cancelled',locked_at=null,error_code='ROUTINE_DELETED' where routine_id=? and status in ('queued','running')", [id]);
    await q("delete from agent_routines where id=? and guild_id=? and user_id=?", [id, gid, uid]);
    return say(`ลบกิจวัตร #${id} แล้ว ประวัติงานที่เคยทำยังเก็บไว้เพื่อตรวจสอบ`);
  }
  if (action === "run") {
    const jobKey = `manual:${id}:${Date.now()}`;
    const made = await q(`insert into agent_jobs (routine_id,guild_id,user_id,profile_key,channel_id,prompt_snapshot,dedupe_key,scheduled_for,status,run_after)
      values (?,?,?,?,?,?,?,?, 'queued',?) returning id`, [routine.id, gid, uid, routine.profile_key, routine.channel_id, routine.prompt, jobKey, sqlTime(Date.now()), sqlTime(Date.now())]);
    return say(made.length ? `เข้าคิวทดลองกิจวัตร #${id} แล้ว (งาน #${made[0].id})` : "ไม่สามารถเพิ่มงานเข้าคิวได้");
  }
  return say("ไม่รู้จักการจัดการกิจวัตร");
}

export const _agentRuntimeTest = { localParts, tzOffsetMs, localToUtc, jaccardText };

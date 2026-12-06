// RP-BANK Competency Academy: งานเขียนจริง + เหตุการณ์เปลี่ยนแปลง + ผู้ประเมิน AI สำรอง
import {
  SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle,
  ChannelType, MessageFlags, ModalBuilder, TextInputBuilder, TextInputStyle,
} from "discord.js";
import { q, getMeta, setMeta, foot, askGemini, ctx } from "./lib.js";
import { requiresTraining, nextMandatoryTrainingCourse, isMandatoryTrainingComplete, isOptionalTrainingCourse } from "./training-policy.js";
import {
  TRAINING_VERSION, COURSE_CASES, validateCommandPlan, buildReviewPrompt,
  normalizeAssessment, formatAssessment, scoreCourse, simulateCommandPlan, auditWrittenWork, deriveConsequenceEvent, guideForCommands, getSandboxBaseline,
} from "./training-simulation.js";

const VERSION = TRAINING_VERSION;
const BLUE = 0x245b8f, GREEN = 0x19734a, GOLD = 0xb47b17, RED = 0xa33d3d;
const truncate = (s, n = 3600) => String(s || "").slice(0, n);
const casesFor = session => COURSE_CASES(session.course_type);
const caseFor = session => casesFor(session)[Math.min(Number(session.step) || 0, casesFor(session).length - 1)];
const row = buttons => new ActionRowBuilder().addComponents(buttons);
const button = (id, label, style = ButtonStyle.Primary) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);
const input = (id, label, placeholder, min = 200, max = 4000) => new TextInputBuilder()
  .setCustomId(id).setLabel(label).setStyle(TextInputStyle.Paragraph)
  .setPlaceholder(placeholder.slice(0, 100)).setMinLength(min).setMaxLength(max).setRequired(true);
const parseJSON = value => { try { const x = JSON.parse(String(value || "{}")); return x && typeof x === "object" && !Array.isArray(x) ? x : {}; } catch { return {}; } };
const courseLabel = session => ({
  mandatory1: "การอบรมครั้งที่ 1 · การบริหารและสวมบทบาท RP",
  mandatory2: "การอบรมครั้งที่ 2 · การแก้ปัญหาเศรษฐกิจและค่าเงิน",
  analysis: "การอบรมครั้งที่ 3 · การวิเคราะห์ขั้นสูง (เลือกเรียน)",
  supplemental: "หลักสูตรเสริมระดับสูง",
  full: "หลักสูตรเต็มภาคปฏิบัติ",
}[session.course_type] || "หลักสูตรฝึกปฏิบัติ");

function sessionData(session) { return parseJSON(session.sample_text); }
function caseScores(session) { return parseJSON(session.case_scores); }
function caseProgress(session) { return `กรณีศึกษา ${Number(session.step) + 1}/${casesFor(session).length}`; }

function embedFor(session) {
  const current = caseFor(session);
  const baseTitle = `${courseLabel(session)} · ${caseProgress(session)}`;
  if (session.phase === "task1") {
    const description = [
      `**บทบาทของคุณ**\n${current.role}`,
      `**สถานการณ์**\n${current.briefing}`,
      `**ข้อมูลที่ได้รับ**\n${current.data.map((x, i) => `${i + 1}. ${x}`).join("\n")}`,
      (() => { const b = getSandboxBaseline(current.id); return `**ค่าฐานบัญชีห้องทดลอง (สมมติฐานที่เปิดเผย)**\nGDP ฐาน ${b.gdp.toLocaleString("en-US")} USD · เงินสด ${b.cash.toLocaleString("en-US")} USD · คลังสุทธิ ${b.netTreasury.toLocaleString("en-US")} USD · หนี้รวม ${b.debt.toLocaleString("en-US")} USD (ในประเทศ ${b.debtBySource.domestic.toLocaleString("en-US")} · ต่างประเทศ ${b.debtBySource.foreign.toLocaleString("en-US")} · AWB ${b.debtBySource.awb.toLocaleString("en-US")} · ประเทศอื่น ${b.debtBySource.country.toLocaleString("en-US")}) · ทุนสำรอง ${b.reserves.toLocaleString("en-US")} USD · กองทุนลงทุน ${b.investPool.toLocaleString("en-US")} USD · ภาษี ${b.taxPct}% GDP · รายจ่าย ${b.spendPct}% GDP · ดอกเบี้ยนโยบาย ${b.policyRate}% · สัดส่วนงบ ศึกษา ${b.allocations.education}%/สุขภาพ ${b.allocations.health}%/โครงสร้างพื้นฐาน ${b.allocations.infrastructure}%/กลาโหม ${b.allocations.defense}%/สวัสดิการ ${b.allocations.welfare}%/บริหาร ${b.allocations.admin}% · คลังสหภาพ ${b.unionBalance.toLocaleString("en-US")} USD · เงินสดสมาชิกตัวแทน ${b.memberCash.toLocaleString("en-US")} USD\nหมายเหตุ: GDP ฐาน 100 พันล้าน USD และตัวเลขนี้เป็นบัญชีฝึกสมมติ ไม่ใช่ข้อมูลเศรษฐกิจจริงของประเทศผู้เล่น`; })(),
      `**ข้อจำกัดและเงื่อนไข**\n${current.constraints.map(x => `• ${x}`).join("\n")}`,
      `**ภารกิจรอบแรก**\n${current.deliverables.map((x, i) => `${i + 1}. ${x}`).join("\n")}`,
      `**คำสั่ง RP-BANK ที่มีอยู่จริงและเกี่ยวข้อง**\n${current.referenceCommands.map(x => `\`${x}\``).join(" · ")}`,
      "**งานที่ต้องส่ง**: บันทึกวินิจฉัย + ข้อเสนอเชิงนโยบาย + ลำดับคำสั่งจริง + ชิ้นงานสวมบทบาทตามโจทย์ โดยต้องอ้างตัวเลข แสดงสมมติฐาน ต้นทุน ผู้ได้/เสียประโยชน์ และขั้นตอนที่ตรวจสอบได้ ไม่ใช่แค่เขียนว่าจะกระตุ้นเศรษฐกิจหรือแก้หนี้",
    ].join("\n\n");
    return new EmbedBuilder().setColor(BLUE).setTitle(baseTitle + ` · ${current.title}`)
      .setDescription(truncate(description, 3900))
      .setFooter({ text: "ด่าน 1/2 · ส่งแผนที่ตรวจสอบได้ · ระบบยังไม่เปลี่ยนข้อมูลเศรษฐกิจจริง" });
  }
  if (session.phase === "task2") {
    const data = sessionData(session);
    const first = data.stage1Assessment || {};
    const challenge = first.stakeholderChallenge || "ผู้มีส่วนได้เสียขอให้ชี้แจงว่าแผนนี้คุ้มค่าและมีเงินรองรับอย่างไร";
    const gaps = (first.gaps || []).slice(0, 3).map(x => `• ${x}`).join("\n") || "• ทบทวนจุดอ่อนจากผลตรวจรอบแรก";
    const sandbox = data.commandSimulation;
    const effectText = sandbox?.effects?.length ? sandbox.effects.slice(0, 6).map((x, i) => `${i + 1}. ${truncate(x, 420)}`).join("\n") : "ยังไม่มีคำสั่งที่นำไปจำลองผลได้ โปรดทบทวนชุดคำสั่ง";
    const description = [
      `**เหตุการณ์ใหม่ที่ต่อยอดจากแผนของคุณ**\n${data.consequenceEvent || current.shock}`,
      `**บทบาทโต้แย้งที่ AI สร้างจากแผนของคุณ**\n> ${challenge}`,
      `**จุดที่คณะกรรมการให้กลับไปแก้**\n${gaps}`,
      `**ผลจากห้องทดลองคำสั่ง (ไม่กระทบข้อมูลจริง)**\n${effectText}`,
      `_${sandbox?.disclaimer || "ห้องทดลองเป็นบัญชีจำลอง ไม่ได้แก้ข้อมูลเศรษฐกิจจริง"}_`,
      "**ภารกิจรอบสอง: ต้องตอบโต้และปรับแผน ไม่ใช่เขียนแผนเดิมซ้ำ**",
      "1. ระบุสิ่งที่คงไว้ เปลี่ยน หรือยกเลิก พร้อมคำนวณผลกระทบงบ/หนี้/เงินคงเหลือหลังคำสั่งในห้องทดลอง",
      "2. ตอบคำคัดค้านของ AI ในฐานะตัวแทนเจ้าหนี้ ประชาชน ฝ่ายค้าน หรือสมาชิกสหภาพ แล้วเขียนคำชี้แจงฉบับที่จะเผยแพร่จริง",
      "3. ทำแผน 30/60/90 วัน มี KPI ตัวเลขฐาน ค่าเป้าหมาย เกณฑ์เตือนภัย ผู้รับผิดชอบ รอบรายงาน และเงื่อนไขหยุด/ทบทวน",
      "4. ส่งชุดคำสั่งฉบับแก้ไขในช่องแยกอย่างน้อย 3 บรรทัด ต้องมีคำสั่งตรวจข้อมูลและคำสั่งดำเนินการ พร้อมบอกผลที่คาดว่าจะเห็นและผลข้างเคียง",
      `5. ส่งฉากสวมบทบาทรอบสองแยกช่อง: ${current.stage2RoleplayTask}`,
      "**เกณฑ์สำคัญ**: คำตอบที่ไม่ตอบคำคัดค้าน ไม่แสดงการคำนวณ หรือไม่มีผู้รับผิดชอบและค่าตัวเลข จะไม่ได้คะแนนผ่านเพียงเพราะใช้ภาษาทางการ",
    ].join("\n\n");
    return new EmbedBuilder().setColor(GOLD).setTitle(baseTitle + ` · ${current.title}`)
      .setDescription(truncate(description, 3900))
      .setFooter({ text: "ด่าน 2/2 · เจรจา/แก้แผนหลังเหตุการณ์ · ผู้ประเมิน AI สำรอง" });
  }
  if (session.phase === "review_pending") {
    return new EmbedBuilder().setColor(GOLD).setTitle("บันทึกผลงานแล้ว · รอผู้ประเมินสำรอง")
      .setDescription(`คำตอบของคุณถูกบันทึกไว้แล้วในห้องอบรม\n\nระบบกำลังรอผู้ประเมิน AI สำรองเพื่อตรวจตามเกณฑ์สมรรถนะ หากผู้ให้บริการไม่พร้อม สามารถกดตรวจซ้ำได้โดยไม่ต้องเขียนคำตอบใหม่\n\n${caseProgress(session)} · ${current.title}`)
      .setFooter({ text: "ไม่มีการให้คะแนนผ่านอัตโนมัติเมื่อ AI ตรวจไม่ได้" });
  }
  if (session.phase === "case_result") {
    return new EmbedBuilder().setColor(Number(session.exam_score) >= 70 ? GREEN : RED)
      .setTitle(`สรุปผลกรณีศึกษา · ${current.title}`)
      .setDescription(truncate(session.feedback_text || "ไม่มีผลประเมิน", 3900))
      .setFooter({ text: "คะแนนกรณีศึกษานี้จะถูกรวมในการประเมินหลักสูตรสุดท้าย" });
  }
  if (session.phase === "course_review") {
    const result = scoreCourse(caseScores(session), casesFor(session).map(x => x.id));
    const rows = casesFor(session).map((c, i) => `**${i + 1}. ${c.title}** · ${result.values[i]}/100`).join("\n");
    return new EmbedBuilder().setColor(RED).setTitle("ยังไม่ผ่านเกณฑ์สมรรถนะของหลักสูตร")
      .setDescription(`**คะแนนเฉลี่ย ${result.average}/100** · เกณฑ์ผ่าน 78/100 และทุกกรณีต้องได้อย่างน้อย 70/100\n\n${rows}\n\n**สิ่งที่ต้องทำต่อ**\nต้องเริ่มการสอบซ่อมใหม่ทั้งหลักสูตร โดยโจทย์จะยังคงบังคับให้วิเคราะห์ข้อมูล เขียนนโยบาย วางแหล่งเงิน ใช้คำสั่งจริง และตอบสนองต่อเหตุการณ์เปลี่ยนแปลง คะแนนเดิมจะไม่ถูกนำมาช่วยให้ผ่าน`)
      .setFooter({ text: "การไม่ผ่านแปลว่ายังมีสมรรถนะบางด้านที่ต้องฝึก ไม่ใช่การลงโทษผู้เล่น" });
  }
  return new EmbedBuilder().setColor(GREEN).setTitle("ผ่านหลักสูตร RP-BANK ฉบับสมรรถนะ")
    .setDescription(`คุณผ่าน${courseLabel(session)}แล้ว\n\nคะแนนรวม **${Number(session.practical_score) || 0}/100**\n\nคุณได้ผ่านการทำกรณีศึกษา การเขียนบันทึกนโยบาย การตรวจแผนการคลัง การวางคำสั่งจริง การตอบสนองต่อเหตุการณ์ใหม่ และการสื่อสารต่อผู้มีส่วนได้เสีย`)
    .setFooter(foot());
}

function embedsFor(session) {
  const main = embedFor(session);
  if (!["task1", "task2"].includes(session.phase)) return [main];
  const current = caseFor(session);
  const embeds = [main];
  const chunkLines = (text, max = 3400) => {
    const chunks = []; let chunk = "";
    for (const line of String(text || "").split("\n")) {
      const candidate = chunk ? `${chunk}\n${line}` : line;
      if (candidate.length > max && chunk) { chunks.push(chunk); chunk = line; }
      else chunk = candidate;
    }
    if (chunk) chunks.push(chunk);
    return chunks;
  };
  if (session.phase === "task1") {
    const guide = guideForCommands(current.referenceCommands, current.referenceCommands.length);
    const guideChunks = chunkLines(guide);
    guideChunks.forEach((content, index) => embeds.push(new EmbedBuilder()
      .setColor(BLUE)
      .setTitle(`คู่มือคำสั่งจริง · ${current.title} (${index + 1}/${guideChunks.length})`)
      .setDescription(content)
      .setFooter({ text: "ตรวจชื่อคำสั่งและตัวเลือกจาก Slash Command ของ RP-BANK · ผลทดลองไม่เปลี่ยนข้อมูลจริง" })));
    embeds.push(new EmbedBuilder()
      .setColor(GOLD)
      .setTitle("ชิ้นงานสวมบทบาทที่ต้องส่งในรอบแรก")
      .setDescription(`${current.roleplayTask}\n\n**ชิ้นงานต้องนำไปใช้ในโลก RP ได้**: ใส่ชื่อ/ตำแหน่งผู้พูดหรือผู้ลงนาม แสดงมติหรือการตัดสินใจ ตัวเลขที่อ้างจากโจทย์ ผู้รับผิดชอบ และกำหนดเวลาหรือวันรายงาน ห้ามเขียนเป็นบทความทั่วไปที่ไม่มีเหตุการณ์หรือคู่สนทนา`));
  } else {
    embeds.push(new EmbedBuilder()
      .setColor(GOLD)
      .setTitle("ชิ้นงานสวมบทบาทตอบโต้เหตุการณ์รอบสอง")
      .setDescription(`${current.stage2RoleplayTask}\n\n**ต้องมี**: ผู้แทนอย่างน้อย 2 ฝ่าย ข้อคัดค้านที่ระบุชัด คำตอบที่อ้างตัวเลข เงื่อนไขตกลง/ไม่ตกลง และคำสั่งหรือการดำเนินงานถัดไป`));
  }
  return embeds.slice(0, 10);
}

function componentsFor(session) {
  if (session.phase === "task1") return [row([button("learn:task1", "ส่งบันทึกวินิจฉัยและแผนเริ่มต้น", ButtonStyle.Primary)])];
  if (session.phase === "task2") return [row([button("learn:task2", "ตอบโต้เหตุการณ์ใหม่และชี้แจง", ButtonStyle.Primary)])];
  if (session.phase === "review_pending") return [row([button("learn:retryai", "ให้ AI สำรองตรวจอีกครั้ง", ButtonStyle.Primary)])];
  if (session.phase === "case_result") return [row([button("learn:continue", "ไปกรณีศึกษาถัดไป", ButtonStyle.Success)])];
  if (session.phase === "course_review") return [row([button("learn:restart", "เริ่มสอบซ่อมทั้งหลักสูตร", ButtonStyle.Danger)])];
  return [];
}

async function getSession(userId, guildId) {
  const [session] = await q("select * from training_sessions where user_id=? and guild_id=? and status='active'", [String(userId), String(guildId)]);
  return session || null;
}
async function saveSession(session) {
  await q(`update training_sessions set phase=?,step=?,sim_stage=?,sample_text=?,feedback_text=?,course_type=?,training_version=?,exam_index=?,exam_score=?,scenario_id=?,practical_score=?,case_scores=?,updated_at=datetime('now') where user_id=? and guild_id=?`, [
    session.phase, Number(session.step) || 0, Number(session.sim_stage) || 0, session.sample_text || null,
    session.feedback_text || null, session.course_type || "full", VERSION, Number(session.exam_index) || 0,
    Number(session.exam_score) || 0, session.scenario_id || null, Number(session.practical_score) || 0,
    session.case_scores || "{}", String(session.user_id), String(session.guild_id),
  ]);
}
async function refreshPanel(session) {
  const client = ctx.bot;
  const guild = client ? await client.guilds.fetch(session.guild_id).catch(() => null) : null;
  const channel = guild ? await guild.channels.fetch(session.thread_id).catch(() => null) : null;
  const message = channel?.messages ? await channel.messages.fetch(session.message_id).catch(() => null) : null;
  if (message) await message.edit({ embeds: embedsFor(session), components: componentsFor(session), allowedMentions: { parse: [] } });
  await saveSession(session);
  return !!message;
}

async function ensurePassedRole(guild) {
  let roleId = process.env.TRAINING_PASSED_ROLE_ID || await getMeta("training_passed_role_id");
  let role = roleId ? await guild.roles.fetch(roleId).catch(() => null) : null;
  if (!role) role = guild.roles.cache.find(r => r.name === "ผ่านการอบรม") || null;
  if (!role) role = await guild.roles.create({ name: "ผ่านการอบรม", color: 0x2ecc71, mentionable: false, reason: "มอบยศผู้ผ่านหลักสูตรสมรรถนะ RP-BANK" });
  await setMeta("training_passed_role_id", role.id);
  return role;
}
async function saveCourseCompletion(session, score) {
  await q(`insert or replace into training_course_completions
    (user_id,guild_id,course_id,score,total,thread_id,training_version,completed_at)
    values (?,?,?,?,100,?,?,datetime('now'))`, [
    String(session.user_id), String(session.guild_id), String(session.course_type),
    Math.round(score), String(session.thread_id), VERSION,
  ]);
}

async function completeTraining(i, session, score) {
  await saveCourseCompletion(session, score);

  // ครั้งที่ 1 ผ่านแล้วต้องไปครั้งที่ 2 ต่อ ยังไม่ปลดล็อกระบบ
  if (session.course_type === "mandatory1") {
    session.course_type = "mandatory2";
    session.step = 0;
    session.phase = "task1";
    session.sim_stage = 0;
    session.sample_text = null;
    session.feedback_text = null;
    session.scenario_id = COURSE_CASES("mandatory2")[0].id;
    session.exam_index = 0;
    session.exam_score = 0;
    session.practical_score = 0;
    session.case_scores = "{}";
    await refreshPanel(session);
    await i.followUp({
      content: `คุณผ่านการอบรมครั้งที่ 1 ด้วยคะแนน **${Math.round(score)}/100** แล้ว แต่ระบบยังไม่ปลดล็อกคำสั่ง เพราะครั้งที่ 2 เป็นภาคบังคับเช่นกัน

เริ่มการอบรมครั้งที่ 2 ต่อในห้องเดิมได้เลย`,
      flags: MessageFlags.Ephemeral,
    }).catch(() => {});
    return;
  }

  // ครั้งที่ 3 เป็นหลักสูตรเลือกเรียน: บันทึกผลแยก และไม่แตะสถานะปลดล็อกระบบ
  if (isOptionalTrainingCourse(session.course_type)) {
    await q("update training_sessions set status='passed',phase='passed',training_version=?,practical_score=?,updated_at=datetime('now') where user_id=? and guild_id=?", [
      VERSION, Math.round(score), String(session.user_id), String(session.guild_id),
    ]);
    session.phase = "passed";
    session.status = "passed";
    session.practical_score = Math.round(score);
    await i.message.edit({ embeds: embedsFor(session), components: [], allowedMentions: { parse: [] } }).catch(() => {});
    await i.followUp({
      content: `คุณผ่านการอบรมครั้งที่ 3 (หลักสูตรวิเคราะห์ขั้นสูงที่เลือกเรียน) ด้วยคะแนน **${Math.round(score)}/100** แล้ว

ผลนี้ถูกบันทึกเป็นประวัติหลักสูตรเสริม ไม่เปลี่ยนสิทธิ์การใช้งาน RP-BANK และผู้ที่ยังไม่เรียนหลักสูตรนี้ก็ยังเล่นได้ตามปกติ`,
      flags: MessageFlags.Ephemeral,
    }).catch(() => {});
    return;
  }

  // ครั้งที่ 2 ผ่านครบทั้งภาคบังคับ จึงบันทึกสถานะปลดล็อกระบบ
  await q("insert or replace into training_completions (user_id,guild_id,score,total,thread_id,training_version,completed_at) values (?,?,?,?,?,?,datetime('now'))", [
    String(session.user_id), String(session.guild_id), Math.round(score), 100, String(session.thread_id), VERSION,
  ]);
  await q("update training_sessions set status='passed',phase='passed',training_version=?,practical_score=?,updated_at=datetime('now') where user_id=? and guild_id=?", [
    VERSION, Math.round(score), String(session.user_id), String(session.guild_id),
  ]);
  session.phase = "passed"; session.status = "passed"; session.practical_score = Math.round(score);
  let roleText = "";
  try {
    const role = await ensurePassedRole(i.guild);
    const member = await i.guild.members.fetch(session.user_id);
    if (!member.roles.cache.has(role.id)) await member.roles.add(role, "ผ่านการอบรมภาคบังคับครั้งที่ 1 และ 2 ของ RP-BANK");
    roleText = `\nได้รับยศ <@&${role.id}> แล้ว`;
  } catch (error) {
    console.error("[training] มอบยศผู้ผ่านการอบรมไม่สำเร็จ:", error?.stack || error);
    roleText = "\nระบบบันทึกผลผ่านแล้ว แต่ยังมอบยศไม่ได้ กรุณาตรวจสิทธิ์จัดการยศของบอท";
  }
  await i.message.edit({ embeds: embedsFor(session), components: [], allowedMentions: { parse: [] } }).catch(() => {});
  await i.followUp({ content: `ยินดีด้วย คุณผ่านการอบรมภาคบังคับทั้งครั้งที่ 1 และ 2 ด้วยคะแนน **${Math.round(score)}/100** ระบบปลดล็อกคำสั่ง RP-BANK แล้ว${roleText}\n\nการอบรมครั้งที่ 3 เป็นหลักสูตรวิเคราะห์ขั้นสูงแบบเลือกเรียน สามารถเริ่มได้ด้วย \`/learn course:analysis\` หรือข้ามได้โดยไม่มีผลต่อการใช้งาน`, flags: MessageFlags.Ephemeral }).catch(() => {});
}

export function isTrainingExempt() { return false; }
export function requiresTrainingForUser(commandName, userId, mandatoryPassed) { return requiresTraining(commandName, userId, mandatoryPassed); }

async function creditLegacyMandatoryCompletion(userId, guildId) {
  if (!userId) return;
  const [legacy] = await q("select guild_id,score,total,thread_id,training_version from training_completions where user_id=? limit 1", [String(userId)]);
  if (!legacy || legacy.training_version === VERSION) return;
  const targetGuild = String(guildId || legacy.guild_id || "");
  if (!targetGuild) return;
  // ผู้ที่เคยผ่านหลักสูตรบังคับรุ่นก่อนจะได้รับเครดิตย้อนหลังให้ครั้งที่ 1 และ 2
  // ไม่บังคับผู้เล่นเดิมให้สอบซ้ำเพียงเพราะเราแยกหลักสูตรออกเป็นสองส่วน
  for (const courseId of ["mandatory1", "mandatory2"]) {
    await q(`insert or ignore into training_course_completions
      (user_id,guild_id,course_id,score,total,thread_id,training_version,completed_at)
      values (?,?,?,?,?,?,?,datetime('now'))`, [
      String(userId), targetGuild, courseId, Math.round(Number(legacy.score) || 78),
      Number(legacy.total) || 100, legacy.thread_id || null, VERSION,
    ]);
  }
  // ทำเครื่องหมายว่าบัญชีเดิมถูกย้ายสถานะแล้ว เพื่อไม่ต้องเขียน D1 ซ้ำทุกคำสั่ง
  await q("update training_completions set training_version=? where user_id=?", [VERSION, String(userId)]);
}

async function getCompletedCourses(userId, guildId) {
  await creditLegacyMandatoryCompletion(userId, guildId);
  const rows = await q("select course_id from training_course_completions where user_id=? and guild_id=? and training_version=?", [
    String(userId), String(guildId), VERSION,
  ]);
  return rows.map(row => String(row.course_id));
}

export async function hasPassed(userId, guildId) {
  if (!userId) return false;
  if (guildId) {
    const completed = await getCompletedCourses(userId, guildId);
    return isMandatoryTrainingComplete(completed);
  }
  // ปุ่ม DM ไม่มี guildId; ตรวจผลผ่านภาคบังคับที่ผูกกับเซิร์ฟเวอร์ใดก็ได้ของผู้ใช้
  await creditLegacyMandatoryCompletion(userId, null);
  const rows = await q("select guild_id,course_id from training_course_completions where user_id=? and training_version=?", [
    String(userId), VERSION,
  ]);
  const byGuild = new Map();
  for (const row of rows) {
    const guild = String(row.guild_id || "");
    if (!byGuild.has(guild)) byGuild.set(guild, []);
    byGuild.get(guild).push(String(row.course_id));
  }
  return [...byGuild.values()].some(isMandatoryTrainingComplete);
}

export async function isAccessBlocked(commandName, userId, guildId) {
  if (!requiresTraining(commandName, userId, false)) return false;
  return !(await hasPassed(userId, guildId));
}

export const commands = [
  new SlashCommandBuilder().setName("learn").setDescription("เริ่ม/เรียนต่อหลักสูตรบังคับ หรือเลือกเรียนหลักสูตรวิเคราะห์")
    .addStringOption(option => option.setName("course").setDescription("เลือกหลักสูตรที่ต้องการ")
      .setRequired(false)
      .addChoices(
        { name: "ภาคบังคับครั้งที่ 1–2 (เริ่มหรือเรียนต่อ)", value: "mandatory" },
        { name: "ครั้งที่ 3 · วิเคราะห์ขั้นสูง (เลือกเรียน)", value: "analysis" },
      )),
];

export async function handle(i, say) {
  if (i.commandName !== "learn") return false;
  if (!i.guild || !i.guildId) return say("หลักสูตรอบรมต้องเริ่มจากเซิร์ฟเวอร์หลักของ RP-BANK");

  const requested = i.options.getString("course") || "mandatory";
  const completed = await getCompletedCourses(i.user.id, i.guildId);
  const mandatoryPassed = isMandatoryTrainingComplete(completed);
  if (requested === "analysis" && !mandatoryPassed) {
    return say("หลักสูตรครั้งที่ 3 เป็นหลักสูตรเลือกเรียน แต่ต้องผ่านภาคบังคับครั้งที่ 1 และ 2 ก่อนจึงจะเริ่มได้ ขณะนี้คุณยังต้องเรียนภาคบังคับให้ครบ ระบบยังไม่ปลดล็อกคำสั่งจนกว่าจะผ่านครั้งที่ 2");
  }
  if (requested === "mandatory" && mandatoryPassed) {
    try {
      const role = await ensurePassedRole(i.guild);
      const member = await i.guild.members.fetch(i.user.id);
      if (!member.roles.cache.has(role.id)) await member.roles.add(role, "ซ่อมการมอบยศผู้ผ่านหลักสูตรบังคับ RP-BANK");
      return say(`คุณผ่านการอบรมภาคบังคับครั้งที่ 1 และ 2 แล้ว คำสั่ง RP-BANK พร้อมใช้งาน\n\nครั้งที่ 3 เป็นหลักสูตรวิเคราะห์ขั้นสูงแบบเลือกเรียน จะเรียนหรือไม่เรียนก็ได้ ใช้ \`/learn course:analysis\` เพื่อสมัครเรียน`);
    } catch (error) {
      console.error("[training] ซ่อมยศผู้ผ่านการอบรมไม่สำเร็จ:", error?.message || error);
      return say("คุณผ่านภาคบังคับครั้งที่ 1 และ 2 แล้วและใช้คำสั่งได้ แต่ยังมอบยศไม่สำเร็จ กรุณาตรวจสิทธิ์จัดการยศและลำดับยศของบอท");
    }
  }

  if (requested === "analysis") {
    const [done] = await q("select 1 as ok from training_course_completions where user_id=? and guild_id=? and course_id='analysis' and training_version=? limit 1", [
      String(i.user.id), String(i.guildId), VERSION,
    ]);
    if (done) return say("คุณผ่านหลักสูตรวิเคราะห์ขั้นสูงครั้งที่ 3 แล้ว หลักสูตรนี้เป็นทางเลือกและไม่มีผลต่อสิทธิ์ใช้งาน RP-BANK");
  }

  let existing = await getSession(i.user.id, i.guildId);
  if (existing) {
    if (requested === "analysis" && ["mandatory1", "mandatory2"].includes(existing.course_type)) {
      return say("คุณยังมีหลักสูตรภาคบังคับที่เรียนไม่จบ กรุณาเรียนครั้งที่ 1 และ 2 ให้ผ่านก่อน หลักสูตรครั้งที่ 3 เป็นหลักสูตรเลือกเรียนและไม่สามารถใช้แทนภาคบังคับได้");
    }
    if (existing.training_version !== VERSION || (requested === "mandatory" && existing.course_type === "analysis")) {
      const nextRequired = nextMandatoryTrainingCourse(completed);
      existing.training_version = VERSION;
      existing.course_type = requested === "analysis" ? "analysis" : (nextRequired || "mandatory2");
      existing.phase = "task1"; existing.step = 0; existing.sim_stage = 0;
      existing.sample_text = null; existing.feedback_text = null; existing.exam_index = 0; existing.exam_score = 0;
      existing.scenario_id = COURSE_CASES(existing.course_type)[0].id; existing.practical_score = 0; existing.case_scores = "{}";
      await saveSession(existing);
    }
    const oldThread = await i.guild.channels.fetch(existing.thread_id).catch(() => null);
    if (oldThread?.isThread?.()) {
      if (oldThread.archived) await oldThread.setArchived(false).catch(() => {});
      let oldMessage = existing.message_id ? await oldThread.messages.fetch(existing.message_id).catch(() => null) : null;
      if (!oldMessage) {
        oldMessage = await oldThread.send({ embeds: embedsFor(existing), components: componentsFor(existing), allowedMentions: { parse: [] } });
        existing.message_id = oldMessage.id;
        await saveSession(existing);
      } else {
        await oldMessage.edit({ embeds: embedsFor(existing), components: componentsFor(existing), allowedMentions: { parse: [] } });
      }
      return say(`คุณมีหลักสูตรที่ยังเรียนไม่จบอยู่แล้ว ดำเนินการต่อได้ที่ ${oldThread}\n${courseLabel(existing)} · ${COURSE_CASES(existing.course_type).length} กรณีศึกษา`);
    }
  }

  const courseType = requested === "analysis" ? "analysis" : nextMandatoryTrainingCourse(completed);
  if (!courseType) return say("คุณผ่านหลักสูตรบังคับครั้งที่ 1 และ 2 แล้ว ระบบพร้อมใช้งาน หลักสูตรครั้งที่ 3 เป็นทางเลือก");

  let parent = null;
  if (process.env.TRAINING_CHANNEL_ID) parent = await i.guild.channels.fetch(process.env.TRAINING_CHANNEL_ID).catch(() => null);
  if (!parent) parent = i.channel?.isThread?.() ? i.channel.parent : i.channel;
  if (!parent || parent.type !== ChannelType.GuildText || !parent.threads?.create) {
    return say("ไม่สามารถสร้างห้องอบรมส่วนตัวจากช่องนี้ได้ กรุณาใช้ /learn ในห้องข้อความปกติของเซิร์ฟเวอร์");
  }
  let thread;
  try {
    thread = await parent.threads.create({ name: `${courseType === "analysis" ? "อบรมเลือกเรียนวิเคราะห์" : courseType === "mandatory1" ? "อบรมบังคับครั้งที่ 1" : "อบรมบังคับครั้งที่ 2"} · ${i.user.username}`.slice(0, 100), type: ChannelType.PrivateThread, invitable: false, autoArchiveDuration: 10080, reason: `ห้องอบรม ${courseType} สำหรับ ${i.user.id}` });
    await thread.members.add(i.user.id);
  } catch (error) {
    console.error("[training] สร้าง Private Thread ไม่สำเร็จ:", error?.stack || error);
    return say("สร้างห้องอบรมส่วนตัวไม่สำเร็จ กรุณาตรวจสิทธิ์สร้างและจัดการห้องส่วนตัวของบอท แล้วลองใหม่");
  }
  const firstCase = COURSE_CASES(courseType)[0];
  const session = {
    user_id: String(i.user.id), guild_id: String(i.guildId), thread_id: String(thread.id), message_id: null,
    step: 0, phase: "task1", sim_stage: 0, sample_text: null, feedback_text: null,
    course_type: courseType, training_version: VERSION, exam_index: 0, exam_score: 0,
    scenario_id: firstCase.id, practical_score: 0, case_scores: "{}",
  };
  await q(`insert or replace into training_sessions (user_id,guild_id,thread_id,phase,step,sim_stage,sample_text,feedback_text,course_type,training_version,exam_index,exam_score,status,scenario_id,practical_score,case_scores,started_at,updated_at)
    values (?,?,?,'task1',0,0,null,null,?,?,0,0,'active',?,0,'{}',datetime('now'),datetime('now'))`, [
    session.user_id, session.guild_id, session.thread_id, session.course_type, VERSION, session.scenario_id,
  ]);
  const message = await thread.send({ embeds: embedsFor(session), components: componentsFor(session), allowedMentions: { parse: [] } });
  session.message_id = message.id;
  await q("update training_sessions set message_id=? where user_id=? and guild_id=?", [message.id, session.user_id, session.guild_id]);
  const prefix = courseType === "analysis" ? "หลักสูตรครั้งที่ 3 เป็นทางเลือก ไม่กระทบสิทธิ์การเล่น" : "ภาคบังคับ ต้องผ่านทั้งครั้งที่ 1 และ 2 จึงปลดล็อกคำสั่ง";
  return say(`สร้างห้องอบรมส่วนตัวแล้ว: ${thread}\n${courseLabel(session)} · ${COURSE_CASES(courseType).length} กรณีศึกษา · ${prefix} · แต่ละกรณีมีงานเขียน 2 รอบและเหตุการณ์แทรกกลาง`);
}

function verifyPanel(i, session) {
  return !!session && session.status === "active" && String(session.thread_id) === String(i.channelId) && String(session.message_id) === String(i.message?.id);
}

function modalFor(stage, session) {
  const scenario = caseFor(session);
  if (stage === 1) {
    const modal = new ModalBuilder().setCustomId("learn:submit:1").setTitle("ส่งบันทึกนโยบายรอบแรก");
    modal.addComponents(
      row([input("diagnosis", "1. วินิจฉัยและข้อมูลที่ยังขาด", "อ้างข้อมูลในโจทย์ แยกสาเหตุ คำนวณตัวเลข และระบุข้อมูลที่จะขอเพิ่ม", 250)]),
      row([input("policy", "2. ทางเลือกและนโยบายที่เลือก", "เปรียบเทียบทางเลือก ต้นทุน ผู้ได้/เสียประโยชน์ และผลระยะสั้น-ยาว", 300)]),
      row([input("execution", "3. งบ แหล่งเงิน และคำสั่งจริง", "ใส่ตัวเลข แหล่งเงิน ผู้รับผิดชอบ และคำสั่ง RP-BANK จริงอย่างน้อย 3 บรรทัด", 180)]),
      row([input("roleplay", "4. ชิ้นงานสวมบทบาท/เอกสาร RP", scenario.roleplayTask.slice(0, 100), 250)]),
    );
    return modal;
  }
  const modal = new ModalBuilder().setCustomId("learn:submit:2").setTitle("ตอบโต้เหตุการณ์และชี้แจง");
  modal.addComponents(
    row([input("revision", "1. ปรับแผนหลังเหตุการณ์ใหม่", "ระบุสิ่งที่คงไว้ เปลี่ยน ยกเลิก และคำนวณผลกระทบจากข้อมูลใหม่", 250)]),
    row([input("statement", "2. คำชี้แจงต่อผู้มีส่วนได้เสีย", "ตอบคำคัดค้านของ AI/ผู้มีส่วนได้เสียด้วยตัวเลขและเงื่อนไข ไม่รับประกันเกินหลักฐาน", 200)]),
    row([input("controls", "3. แผน 30/60/90 วันและตัวชี้วัด", "ใส่ KPI ฐาน-เป้าหมาย เกณฑ์เตือนภัย ผู้รับผิดชอบ รอบรายงาน และเงื่อนไขทบทวน", 200)]),
    row([input("commands", "4. ชุดคำสั่งฉบับแก้ไข", "คำสั่งจริงอย่างน้อย 3 บรรทัด พร้อมพารามิเตอร์และลำดับการทำงาน", 100)]),
    row([input("roleplay", "5. ฉากเจรจา/โต้แย้ง RP รอบสอง", "เขียนฉากเจรจาตามเหตุการณ์ใหม่ มีผู้พูด 2 ฝ่าย ข้อคัดค้าน คำตอบ ตัวเลข และข้อตกลง", 250)]),
  );
  return modal;
}

async function recordAttempt(session, stage, response, assessment, audit = null) {
  const previous = (await q(`select count(*) as n from training_attempts
    where user_id=? and guild_id=? and training_version=? and scenario_id=? and stage=?`, [
    String(session.user_id), String(session.guild_id), VERSION, session.scenario_id, stage,
  ]))[0];
  const attempt = Number(previous?.n || 0) + 1;
  await q(`insert into training_attempts (user_id,guild_id,training_version,course_type,scenario_id,stage,attempt,response_json,assessment_json,score,command_audit_json,created_at)
    values (?,?,?,?,?,?,?,?,?,?,?,datetime('now'))`, [
    String(session.user_id), String(session.guild_id), VERSION, session.course_type, session.scenario_id,
    stage, attempt, JSON.stringify(response), JSON.stringify(assessment), assessment.score,
    audit ? JSON.stringify(audit) : null,
  ]);
}

async function runStage1Review(session) {
  const scenario = caseFor(session), data = sessionData(session), response = data.stage1;
  if (!response) throw new Error("ไม่พบคำตอบรอบแรกที่บันทึกไว้");
  const sandbox = simulateCommandPlan(scenario.id, response.execution);
  const audit = sandbox.audit;
  const responseAudit = auditWrittenWork(1, response);
  const consequenceEvent = deriveConsequenceEvent(scenario, response, sandbox);
  const scenarioAfterDecision = { ...scenario, shock: consequenceEvent };
  const raw = await askGemini(buildReviewPrompt({ stage: 1, scenario: scenarioAfterDecision, response, commandAudit: audit, commandSimulation: sandbox, responseAudit }), true, { backupOnly: true, requireBackup: true, deep: true, waitMs: 12000 });
  const assessment = normalizeAssessment(raw, 1, audit, responseAudit);
  await recordAttempt(session, 1, response, assessment, audit);
  data.stage1Assessment = assessment;
  data.commandAudit = audit;
  data.commandSimulation = sandbox;
  data.consequenceEvent = consequenceEvent;
  data.stage1ResponseAudit = responseAudit;
  session.sample_text = JSON.stringify(data);
  session.exam_score = assessment.score;
  session.sim_stage = 1;
  session.phase = "task2";
  const commandText = audit.errors.length ? `\n\n**ผลตรวจคำสั่งจากโค้ดจริง**\n${audit.errors.map(x => `• ${x}`).join("\n")}` : `\n\n**ผลตรวจคำสั่งจากโค้ดจริง**\nพบคำสั่งที่รูปแบบสอดคล้อง ${audit.valid}/${audit.lines} บรรทัด`;
  const responseAuditText = responseAudit.failures.length ? `\n\n**เงื่อนไขขั้นต่ำจากตัวตรวจโค้ด**\n${responseAudit.failures.map(x => `• ${x}`).join("\n")}` : "";
  session.feedback_text = truncate(formatAssessment(assessment, "ผลประเมินรอบแรก") + commandText + responseAuditText, 3000);
  await saveSession(session);
}

async function runStage2Review(session) {
  const scenario = caseFor(session), data = sessionData(session), response = data.stage2;
  if (!data.stage1 || !response || !data.stage1Assessment || !data.commandSimulation) throw new Error("ข้อมูลการฝึกไม่ครบ กรุณาใช้ /learn เพื่อกู้คืนบทเรียน");
  const stage2Simulation = simulateCommandPlan(scenario.id, response.commands, data.commandSimulation);
  const stage2CommandAudit = stage2Simulation.audit;
  const responseAudit = { ...auditWrittenWork(2, response), commandAudit: stage2CommandAudit };
  const scenarioAfterDecision = { ...scenario, shock: data.consequenceEvent || scenario.shock };
  const raw = await askGemini(buildReviewPrompt({
    stage: 2, scenario: scenarioAfterDecision, response, priorResponse: data.stage1, priorAssessment: data.stage1Assessment,
    commandAudit: stage2CommandAudit, commandSimulation: stage2Simulation,
    priorCommandAudit: data.commandAudit, priorCommandSimulation: data.commandSimulation, responseAudit,
  }), true, { backupOnly: true, requireBackup: true, deep: true, waitMs: 12000 });
  const assessment = normalizeAssessment(raw, 2, null, responseAudit);
  data.stage2ResponseAudit = responseAudit;
  data.stage2CommandAudit = stage2CommandAudit;
  data.stage2CommandSimulation = stage2Simulation;
  await recordAttempt(session, 2, response, assessment, stage2CommandAudit);
  data.stage2Assessment = assessment;
  session.sample_text = JSON.stringify(data);
  const caseScore = Math.round(data.stage1Assessment.score * 0.4 + assessment.score * 0.6);
  const scores = caseScores(session);
  scores[scenario.id] = caseScore;
  session.case_scores = JSON.stringify(scores);
  session.practical_score = Math.round(Object.values(scores).reduce((sum, n) => sum + (Number(n) || 0), 0) / Math.max(1, Object.keys(scores).length));
  session.exam_score = caseScore;
  session.sim_stage = 2;
  session.phase = "case_result";
  const details = [
    `**คะแนนกรณีศึกษา ${caseScore}/100**`,
    `คะแนนรอบแรก ${data.stage1Assessment.score}/100 × 40%`,
    `คะแนนตอบสนองเหตุการณ์ ${assessment.score}/100 × 60%`,
    formatAssessment(assessment, "ผลประเมินรอบตอบสนองเหตุการณ์"),
    `**ตรวจคำสั่งฉบับแก้ไขจากโค้ดจริง:** ${stage2CommandAudit.valid}/${stage2CommandAudit.lines} บรรทัด · ${stage2CommandAudit.score}/15`,
    ...(stage2CommandAudit.errors.length ? [`${stage2CommandAudit.errors.map(x => `• ${x}`).join("\n")}`] : []),
    ...(stage2Simulation.effects.length ? [`**ผลจากห้องทดลองรอบสอง**\n${stage2Simulation.effects.slice(0, 5).map((x, i) => `${i + 1}. ${truncate(x, 360)}`).join("\n")}`] : []),
    ...(responseAudit.failures.length ? [`**ตัวตรวจขั้นต่ำจากโค้ด**\n${responseAudit.failures.map(x => `• ${x}`).join("\n")}`] : []),
    caseScore >= 70 ? "**สถานะกรณีศึกษา:** ผ่านเกณฑ์ขั้นต่ำ 70 คะแนน" : "**สถานะกรณีศึกษา:** ต่ำกว่าเกณฑ์ 70 คะแนน จะต้องทำคะแนนชดเชยในกรณีศึกษานี้ระหว่างการสอบซ่อมหลักสูตร",
  ];
  session.feedback_text = truncate(details.join("\n\n"), 3800);
  await saveSession(session);
}

async function processPendingReview(session) {
  if (Number(session.sim_stage) === 0) await runStage1Review(session);
  else await runStage2Review(session);
}

async function getPanel(guild, session) {
  const channel = await guild.channels.fetch(session.thread_id).catch(() => null);
  return channel?.messages ? await channel.messages.fetch(session.message_id).catch(() => null) : null;
}

async function finishCourseOrReview(i, session) {
  const courseCases = casesFor(session), result = scoreCourse(caseScores(session), courseCases.map(x => x.id));
  session.practical_score = result.average;
  if (result.passed) return completeTraining(i, session, result.average);
  session.phase = "course_review";
  session.feedback_text = null;
  await saveSession(session);
  await i.message.edit({ embeds: embedsFor(session), components: componentsFor(session), allowedMentions: { parse: [] } });
}

export async function onButton(i, action) {
  const session = await getSession(i.user.id, i.guildId);
  if (action === "task1" || action === "task2") {
    if (!verifyPanel(i, session)) return i.reply({ content: "ปุ่มนี้ไม่ใช่บทเรียนล่าสุดของคุณ กรุณาใช้ /learn เพื่อกลับไปยังห้องอบรม", flags: MessageFlags.Ephemeral }).catch(() => {});
    const expected = action === "task1" ? "task1" : "task2";
    if (session.phase !== expected) return i.reply({ content: "ขั้นตอนนี้ยังไม่พร้อมหรือผ่านไปแล้ว กรุณาใช้ข้อความบทเรียนล่าสุด", flags: MessageFlags.Ephemeral }).catch(() => {});
    return i.showModal(modalFor(action === "task1" ? 1 : 2, session));
  }
  if (!verifyPanel(i, session)) return i.reply({ content: "ไม่พบหลักสูตรที่กำลังเรียนอยู่หรือปุ่มนี้เป็นของบทเรียนเก่า ให้ใช้ /learn เพื่อตรวจสอบสถานะ", flags: MessageFlags.Ephemeral }).catch(() => {});

  if (action === "retryai") {
    if (session.phase !== "review_pending") return i.reply({ content: "ไม่มีงานที่รอ AI ตรวจอยู่", flags: MessageFlags.Ephemeral }).catch(() => {});
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    try {
      await processPendingReview(session);
      const panel = await getPanel(i.guild, session);
      if (panel) await panel.edit({ embeds: embedsFor(session), components: componentsFor(session), allowedMentions: { parse: [] } });
      return i.editReply("ตรวจผลงานเรียบร้อยแล้ว กลับไปดูผลและภารกิจรอบถัดไปในห้องอบรมได้เลย");
    } catch (error) {
      console.error("[training] AI สำรองตรวจซ้ำไม่สำเร็จ:", error?.stack || error);
      return i.editReply("ขณะนี้ผู้ประเมิน AI สำรองยังไม่ตอบกลับ งานของคุณยังบันทึกอยู่ ไม่เสียคำตอบเดิม กรุณาลองปุ่มตรวจซ้ำอีกครั้งภายหลัง");
    }
  }

  if (action === "continue") {
    if (session.phase !== "case_result") return i.reply({ content: "ยังไม่มีผลกรณีศึกษาให้ดำเนินการต่อ", flags: MessageFlags.Ephemeral }).catch(() => {});
    if (Number(session.step) + 1 >= casesFor(session).length) return finishCourseOrReview(i, session);
    session.step = Number(session.step) + 1;
    session.scenario_id = caseFor(session).id;
    session.phase = "task1"; session.sim_stage = 0; session.sample_text = null; session.feedback_text = null;
    session.exam_index = 0; session.exam_score = 0;
    return refreshPanel(session).then(ok => ok ? undefined : i.followUp({ content: "บันทึกความคืบหน้าแล้ว แต่ไม่พบข้อความบทเรียนเดิม ใช้ /learn เพื่อสร้างแผงบทเรียนใหม่", flags: MessageFlags.Ephemeral }).catch(() => {}));
  }

  if (action === "restart") {
    if (session.phase !== "course_review") return i.reply({ content: "ยังไม่ถึงขั้นสอบซ่อมหลักสูตร", flags: MessageFlags.Ephemeral }).catch(() => {});
    session.step = 0; session.scenario_id = casesFor(session)[0].id;
    session.phase = "task1"; session.sim_stage = 0; session.sample_text = null; session.feedback_text = null;
    session.exam_index = 0; session.exam_score = 0; session.practical_score = 0; session.case_scores = "{}";
    return refreshPanel(session).then(ok => ok ? undefined : i.followUp({ content: "เริ่มสอบซ่อมแล้ว แต่ไม่พบข้อความบทเรียนเดิม ใช้ /learn เพื่อกู้คืน", flags: MessageFlags.Ephemeral }).catch(() => {}));
  }
  return i.reply({ content: "ไม่พบขั้นตอนนี้ในหลักสูตร", flags: MessageFlags.Ephemeral }).catch(() => {});
}

export async function onModal(i) {
  const parts = String(i.customId || "").split(":");
  if (parts[0] !== "learn" || parts[1] !== "submit") return false;
  const stage = Number(parts[2]);
  const session = await getSession(i.user.id, i.guildId);
  const expectedPhase = stage === 1 ? "task1" : stage === 2 ? "task2" : null;
  if (!expectedPhase || !session || session.status !== "active" || session.phase !== expectedPhase || String(session.thread_id) !== String(i.channelId)) {
    return i.reply({ content: "แบบฝึกนี้หมดช่วงเวลาแล้วหรือไม่ใช่ห้องอบรมปัจจุบัน กรุณาใช้ /learn เพื่อกลับไปยังบทเรียนล่าสุด", flags: MessageFlags.Ephemeral }).catch(() => {});
  }
  const response = stage === 1 ? {
    diagnosis: String(i.fields.getTextInputValue("diagnosis") || "").trim(),
    policy: String(i.fields.getTextInputValue("policy") || "").trim(),
    execution: String(i.fields.getTextInputValue("execution") || "").trim(),
    roleplay: String(i.fields.getTextInputValue("roleplay") || "").trim(),
  } : {
    revision: String(i.fields.getTextInputValue("revision") || "").trim(),
    statement: String(i.fields.getTextInputValue("statement") || "").trim(),
    controls: String(i.fields.getTextInputValue("controls") || "").trim(),
    commands: String(i.fields.getTextInputValue("commands") || "").trim(),
    roleplay: String(i.fields.getTextInputValue("roleplay") || "").trim(),
  };
  if (Object.values(response).some(value => value.length < 80)) {
    return i.reply({ content: "คำตอบบางช่องยังสั้นเกินไป กรุณาเขียนเหตุผลและรายละเอียดให้ครบตามภารกิจ ไม่ใช่ตอบเพียงประโยคสั้น ๆ", flags: MessageFlags.Ephemeral }).catch(() => {});
  }
  const data = sessionData(session);
  if (stage === 1) data.stage1 = response;
  else data.stage2 = response;
  session.sample_text = JSON.stringify(data);
  session.phase = "review_pending";
  session.sim_stage = stage === 1 ? 0 : 1;
  session.feedback_text = null;
  await saveSession(session);
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    await processPendingReview(session);
    const panel = await getPanel(i.guild, session);
    if (panel) await panel.edit({ embeds: embedsFor(session), components: componentsFor(session), allowedMentions: { parse: [] } });
    return i.editReply(stage === 1
      ? "ส่งและตรวจบันทึกวินิจฉัยแล้ว กลับไปอ่านผลประเมินและเหตุการณ์ใหม่ในห้องอบรม"
      : "ส่งและตรวจแผนตอบสนองแล้ว กลับไปอ่านผลประเมินกรณีศึกษาในห้องอบรม");
  } catch (error) {
    console.error("[training] AI สำรองตรวจผลงานไม่สำเร็จ:", error?.stack || error);
    session.phase = "review_pending";
    session.feedback_text = null;
    await saveSession(session);
    const panel = await getPanel(i.guild, session);
    if (panel) await panel.edit({ embeds: embedsFor(session), components: componentsFor(session), allowedMentions: { parse: [] } }).catch(() => {});
    return i.editReply("บันทึกงานของคุณแล้ว แต่ผู้ประเมิน AI สำรองยังไม่พร้อม ระบบไม่ได้ให้คะแนนอัตโนมัติและไม่ทำให้งานหายไป กด ‘ให้ AI สำรองตรวจอีกครั้ง’ ในห้องอบรมได้โดยไม่ต้องเขียนใหม่");
  }
}

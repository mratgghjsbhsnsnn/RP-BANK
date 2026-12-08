// ความร่วมมือระหว่างประเทศ: ต้องให้ประเทศคู่ตอบรับก่อนจึงมีผลต่อค่าเงิน
//  - การประกาศฝ่ายเดียวว่า "จะสนับสนุน/ช่วยเหลือ/ร่วมมือ" ไม่ทำให้ค่าเงินของประเทศที่ถูกกล่าวถึงเปลี่ยน
//  - เมื่อระบบตรวจพบข้อเสนอจากข้อความโรลเพลย์ (หรือผู้เล่นใช้ /coop propose) ระบบส่งข้อเสนอถึงเจ้าของสกุลเงินคู่ให้กดยอมรับเอง
//  - เมื่อยอมรับแล้วค่าเงินของทั้งสองฝ่ายจึงทยอยปรับเป็นเฟส · ปฏิเสธหรือหมดเวลา = ไม่มีผลใดๆ
//  - ถ้าข้อความใหม่แสดงว่าเจ้าของ/ผู้แทนของอีกฝ่ายตอบรับด้วยตนเอง (accepted_by) ถือว่าตกลงร่วมกันแล้ว ไม่ต้องส่งข้อเสนอ
import { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } from "discord.js";
import { ctx, q, sq, getMeta, dm, COL, foot, fmt, sgn, dir, unix, sqlTime, OFFER_HOURS, clamp } from "./lib.js";
import * as phases from "./phases.js";
import * as feed from "./feed.js";
import * as registries from "./registrychannels.js";
import { coopCancellationDecision } from "./coop-cancel-guard.js";
import { pairBlock } from "./contract.js";
import { regionFactor } from "./lib.js";
import { syncEconomicNetworkEdges } from "./economic-network.js";
import { diminishTreatyImpact, TREATY } from "./treaty-diminish.js";

const U = x => String(x || "").toUpperCase();
const row = (...b) => new ActionRowBuilder().addComponents(...b);
const btn = (id, label, style) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);
const eph = () => ({ flags: 64 });
const KIND_CHOICES = { trade: ["ข้อตกลงการค้า", "trade", 4, 4], alliance: ["พันธมิตรทางเศรษฐกิจ", "politics", 3, 3], aid: ["ความช่วยเหลือทางการเงิน", "finance", 1, 5], project: ["โครงการร่วมลงทุน", "policy", 4, 4], security: ["ความร่วมมือด้านความมั่นคง", "politics", 2, 3] };
const MAG = { minor: 0.6, moderate: 1, major: 1.6 };

// ดึงเจ้าของสกุลเงิน (ต้องมีเจ้าของจริง ไม่ล็อก ยังมีมูลค่า)
const owned = async code => (await q("select code,country,owner_id,locked,rate from currencies where code=? and coalesce(kind,'rp')='rp' and owner_id is not null and locked=0 and rate>0", [U(code)]))[0];

async function offerPayload(p) {
  const [pr] = await q("select country,name,kind from currencies where code=?", [p.proposer_code]);
  const proposerLabel = pr?.kind === "union" ? `สหภาพ ${pr.name || p.proposer_code}` : (pr?.country || pr?.name || p.proposer_code);
  const e = new EmbedBuilder().setColor(COL.blue).setTitle(`ข้อเสนอความร่วมมือระหว่างประเทศ · ${p.target_code}`)
    .setDescription(`## ${p.title}\n**ผู้เสนอ:** ${proposerLabel} (${p.proposer_code})\n${p.detail ? p.detail.slice(0, 700) : ""}`)
    .addFields(
      { name: "ผลต่ออัตราแลกเปลี่ยนของท่านหากยอมรับ", value: `${dir(p.impact_target)} ${sgn(p.impact_target)} (ทยอยปรับเป็นเฟส)`, inline: true },
      { name: "กำหนดตอบรับ", value: `<t:${unix(p.expires_at)}:R>`, inline: true })
    .setFooter({ text: "ความร่วมมือจะมีผลต่อค่าเงินของทั้งสองฝ่ายเมื่อท่านกดยอมรับเท่านั้น หากปฏิเสธหรือไม่ตอบรับภายในกำหนด จะไม่มีผลใดๆ" });
  return { embeds: [e], components: [row(btn(`coop:a:${p.id}`, "ยอมรับความร่วมมือ", ButtonStyle.Success), btn(`coop:d:${p.id}`, "ปฏิเสธ", ButtonStyle.Danger))] };
}
async function sendOffer(p) {
  const payload = await offerPayload(p);
  if (await dm(p.target_owner, payload)) return true;
  try {
    const id = (await feed.channelOf("events")) || (await getMeta("announce"));
    if (id) { const ch = await ctx.bot.channels.fetch(id); await ch.send({ content: `<@${p.target_owner}> ขอแจ้งข้อเสนอความร่วมมือสำหรับสกุลเงิน ${p.target_code}`, ...payload, allowedMentions: { users: [p.target_owner] } }); return true; }
  } catch (e) { console.error("coop offer:", e.message); }
  return false;
}

// ส่งข้อเสนอความร่วมมือที่ยังค้างอยู่ให้เจ้าของใหม่อีกครั้งหลังการโอนบัญชี
export async function resendPendingOwnerOffers(code, ownerId) {
  const pending = await q("select * from coop_proposals where target_code=? and target_owner=? and status='pending' order by id", [U(code), String(ownerId)]);
  let sent = 0;
  for (const proposal of pending) if (await sendOffer(proposal)) sent++;
  return { sent, total: pending.length };
}


// ประวัติสนธิสัญญาที่มีผลแล้วในช่วงล่าสุดของสกุลเงินนี้ (ใช้คำนวณการอิ่มตัว: ยิ่งทำเยอะ ยิ่งได้ผลน้อยลง)
async function treatyHistory(code, excludeId) {
  const rows = await q(`select proposer_code,target_code,impact_proposer,impact_target from coop_proposals
    where status='accepted' and id!=? and decided_at>=datetime('now',?) and (proposer_code=? or target_code=?)`, [excludeId, `-${TREATY.windowDays} day`, code, code]);
  let count = 0, sum = 0;
  for (const r of rows) { count++; sum += Math.max(0, Number(r.proposer_code === code ? r.impact_proposer : r.impact_target) || 0); }
  return { count, sum };
}

// สร้างข้อเสนอ (ใช้ทั้งจากการวิเคราะห์และคำสั่ง) คืน id หรือ null ถ้าซ้ำ/ไม่มีเจ้าของ
async function create({ kind, title, detail, proposer, target, impT, impP, source, runId, createdBy = null }) {
  const tg = await owned(target); if (!tg) return null;
  if (await pairBlock(U(proposer), tg.code)) return null;                 // ทั้งสองฝ่ายต้องยอมรับสัญญาฉบับปัจจุบัน
  { const rf = 0.55 + 0.45 * regionFactor([U(proposer)], tg.code); impT = impT * rf; impP = impP * rf; }   // ข้ามภูมิภาค ผลของความร่วมมือต่อค่าเงินลดลง
  const [dup] = await q("select id from coop_proposals where proposer_code=? and target_code=? and status='pending' and created_at>=datetime('now','-7 day') limit 1", [U(proposer), tg.code]);
  if (dup) return null;
  await q("insert into coop_proposals (kind,title,detail,proposer_code,target_code,target_owner,impact_proposer,impact_target,source,run_id,expires_at,created_by) values (?,?,?,?,?,?,?,?,?,?,?,?)",
    [kind || "policy", String(title).slice(0, 120), String(detail || "").slice(0, 600), U(proposer), tg.code, tg.owner_id, Number(impP) || 0, Number(impT) || 0, source || "analysis", runId ?? null, sqlTime(Date.now() + OFFER_HOURS * 3600e3), createdBy ? String(createdBy) : null]);
  const [p] = await q("select * from coop_proposals order by id desc limit 1");
  console.log(`[coop] ข้อเสนอ #${p.id} ${p.proposer_code} -> ${p.target_code} "${p.title}" (${p.source}) ผลที่คาด ${p.impact_target}%`);
  await sendOffer(p);
  return p.id;
}

/** Submit the same bilateral cooperation offer used by a country, with a union as proposer. */
export async function createUnionOffer({ actorId, unionCode = null, target, kind, detail, size = "moderate" } = {}) {
  const uid = String(actorId || "").trim();
  const targetCode = U(target);
  const kindSpec = KIND_CHOICES[kind];
  const multiplier = MAG[size] ?? MAG.moderate;
  if (!uid || !targetCode || !kindSpec || !String(detail || "").trim()) {
    return { ok: false, message: "กรุณาระบุประเทศเป้าหมาย ประเภท และรายละเอียดข้อเสนอให้ครบถ้วน" };
  }
  // Find unions where the actor is a member or founder. If several apply,
  // the optional unionCode selects one explicitly; otherwise prefer a union founded by the actor.
  const memberships = await q(`select c.code,c.name,c.owner_id,c.locked,c.rate,
      coalesce(max(m.joined_at),'') as joined_at
    from currencies c left join union_members m on m.union_code=c.code and m.user_id=? and m.status='active'
    where c.kind='union' and c.locked=0 and c.rate>0 and (c.owner_id=? or m.user_id=?)
    group by c.code,c.name,c.owner_id,c.locked,c.rate
    order by case when c.owner_id=? then 1 else 0 end desc,joined_at desc,c.code`, [uid, uid, uid, uid]);
  const union = unionCode
    ? memberships.find(row => row.code.toUpperCase() === String(unionCode).trim().toUpperCase())
    : memberships[0];
  if (!union) return { ok: false, message: unionCode ? "ท่านไม่มีสิทธิ์ใช้สหภาพต้นทางที่เลือก" : "เฉพาะผู้สร้างหรือสมาชิกของสหภาพที่เปิดใช้งานเท่านั้นที่เสนอความร่วมมือในนามสหภาพได้" };
  const tg = await owned(targetCode);
  if (!tg) return { ok: false, message: "ไม่พบประเทศเป้าหมาย หรือประเทศนั้นยังไม่มีเจ้าของ/ถูกล็อก/ไม่มีมูลค่า" };
  if (targetCode === union.code) return { ok: false, message: "ไม่สามารถเสนอความร่วมมือกับสหภาพของตนเองได้" };
  const [pending] = await q("select count(*) as n from coop_proposals where proposer_code=? and status='pending'", [union.code]);
  if (Number(pending?.n || 0) >= 3) return { ok: false, message: "สหภาพนี้มีข้อเสนอความร่วมมือที่รอตอบรับครบ 3 รายการแล้ว กรุณารอผลก่อน" };
  const title = `${kindSpec[0]}ระหว่าง ${union.code} และ ${tg.code}`;
  const id = await create({ kind: kindSpec[1], title, detail: String(detail).trim(), proposer: union.code, target: tg.code,
    impT: kindSpec[3] * multiplier, impP: kindSpec[2] * multiplier, source: "union-command", createdBy: uid });
  if (!id) return { ok: false, message: "ไม่สามารถสร้างข้อเสนอได้ อาจมีข้อเสนอซ้ำหรือคู่สัญญายังไม่ผ่านเงื่อนไข" };
  return { ok: true, id, unionCode: union.code, targetCode: tg.code };
}

// ============ ขั้นตรวจประเด็นความร่วมมือหลังสกัดประเด็น (เรียกจาก processRun) ============
// คืน issues ที่ปรับแล้ว: ฝ่ายที่ยังไม่ตอบรับถูกตัดออกจาก affected/related ผู้เสนอถูกลดเป็นระดับ "ประกาศ"
export async function processIssues(run, issues) {
  const out = [];
  for (const s of issues) {
    if (!s.bilateral || !Array.isArray(s.parties) || s.parties.length < 2) { out.push(s); continue; }
    const parties = [...new Set(s.parties.map(U))], proposer = U(s.proposer) || parties[0];
    const accepted = new Set((s.accepted_by || []).map(U)); accepted.add(proposer);
    const pending = parties.filter(c => !accepted.has(c));
    if (!pending.length) { out.push({ ...s, coop: "mutual" }); continue; }              // ทุกฝ่ายตอบรับด้วยตนเองแล้ว
    const pb = s.panel?.direct || {};
    // ไม่เดาคะแนนจากชนิดเหตุการณ์: ต้องมีประมาณการรายประเทศจากคณะผู้วิเคราะห์ก่อนจึงเสนอความร่วมมือ
    const est = c => { const b = Number(pb[c]?.base); return Number.isFinite(b) && b > 0.05 ? b : 0; };
    const made = [];
    for (const t of pending) {
      const et = est(t), ep = est(proposer);
      if (!et) continue;
      const id = await create({ kind: s.kind, title: s.headline, detail: s.detail, proposer, target: t,
        impT: clamp(et * 0.45, 0.2, 3), impP: ep ? clamp(ep * 0.35, 0.1, 2) : 0,
        source: "analysis", runId: run.id }).catch(() => null);
      if (id) made.push(t);
    }
    const strip = a => (a || []).filter(c => !pending.includes(U(c)));
    const mutual = parties.filter(c => accepted.has(c)), aff = strip(s.affected);
    // ถ้ามีฝ่ายที่ตอบรับร่วมกันแล้วอย่างน้อย 2 ฝ่าย ส่วนนั้นยังมีผลตามสถานะจริง ฝ่ายที่ยังไม่ตอบรับไม่ได้ผล · ถ้ามีเพียงผู้เสนอ ถือเป็นการประกาศฝ่ายเดียว
    out.push({ ...s, affected: aff.length ? aff : [proposer], related: strip(s.related), realization: mutual.length >= 2 ? s.realization : "announced", coop: "pending", coop_pending: pending, coop_sent: made,
      detail: `${s.detail || ""} (ฝ่ายที่ยังไม่ตอบรับ: ${pending.join(", ")} ยังไม่มีผลต่อค่าเงินจนกว่าจะยอมรับ)`.slice(0, 260) });
  }
  return out;
}

// ============ กดยอมรับ/ปฏิเสธ ============
export async function onButton(i, act, id) {
  await i.deferUpdate();
  const [p] = await q("select *, (expires_at < datetime('now')) as late from coop_proposals where id=?", [id]);
  if (!p) return i.followUp({ content: "ไม่พบข้อเสนอที่ระบุ", ...eph() });
  if (i.user.id !== p.target_owner) return i.followUp({ content: "ข้อเสนอนี้ไม่ใช่ของท่าน", ...eph() });
  if (p.status !== "pending") return i.followUp({ content: "ข้อเสนอนี้ได้รับการดำเนินการแล้ว", ...eph() });
  const old = i.message.embeds.map(e => EmbedBuilder.from(e));
  if (p.late) { await q("update coop_proposals set status='expired', decided_at=datetime('now') where id=?", [id]); return i.editReply({ content: "ข้อเสนอนี้สิ้นสุดระยะเวลาตอบรับแล้ว ไม่มีผลต่ออัตราแลกเปลี่ยน", embeds: old, components: [] }); }
  console.log(`[coop] ${i.user.tag || i.user.id} ${act === "a" ? "ยอมรับ" : "ปฏิเสธ"}ข้อเสนอ #${id} ${p.proposer_code} -> ${p.target_code}`);
  if (act === "d") {
    await q("update coop_proposals set status='declined', decided_at=datetime('now') where id=?", [id]);
    registries.syncTopic("cooperation").catch(e => console.error("registry cooperation:", e.message));
    const [pr] = await q("select owner_id from currencies where code=?", [p.proposer_code]);
    if (pr?.owner_id) dm(pr.owner_id, { content: `ประเทศ ${p.target_code} ปฏิเสธข้อเสนอความร่วมมือ "${p.title}" จึงไม่มีผลต่อค่าเงินของทั้งสองฝ่าย` }).catch(() => {});
    return i.editReply({ content: "ท่านได้ปฏิเสธข้อเสนอนี้ ไม่มีผลต่ออัตราแลกเปลี่ยน", embeds: old, components: [] });
  }
  const claim = await q("update coop_proposals set status='accepted', decided_at=datetime('now') where id=? and status='pending' returning id", [id]);
  if (!claim.length) return i.followUp({ content: "ข้อเสนอนี้ได้รับการดำเนินการแล้ว", ...eph() });
  const [tg] = await q("select code,rate,locked from currencies where code=?", [p.target_code]), [pr] = await q("select code,rate,locked,owner_id from currencies where code=?", [p.proposer_code]);
  let nT = 0, nP = 0;
  // ผลจริงของสนธิสัญญาลดหลั่นตามราคาค่าเงิน (USD/หน่วย) และจำนวนสนธิสัญญาล่าสุด · บันทึกค่าที่ใช้จริงกลับลงตาราง เพื่อให้รายงาน/วิเคราะห์ย้อนหลังตรงกัน
  try {
    const [tH, pH] = await Promise.all([tg ? treatyHistory(tg.code, id) : null, pr ? treatyHistory(pr.code, id) : null]);
    if (tg && tH) { const r = diminishTreatyImpact(p.impact_target, { rate: tg.rate, priorCount: tH.count, priorPctSum: tH.sum }); p.impact_target = r.pct; if (r.audit.applied) console.log(`[coop] #${id} ${tg.code} ผลสนธิสัญญาหลังลดหลั่น ${r.pct}% (${JSON.stringify(r.audit)})`); }
    if (pr && pH) { const r = diminishTreatyImpact(p.impact_proposer, { rate: pr.rate, priorCount: pH.count, priorPctSum: pH.sum }); p.impact_proposer = r.pct; if (r.audit.applied) console.log(`[coop] #${id} ${pr.code} ผลสนธิสัญญาหลังลดหลั่น ${r.pct}% (${JSON.stringify(r.audit)})`); }
    await q("update coop_proposals set impact_target=?, impact_proposer=? where id=?", [p.impact_target, p.impact_proposer, id]);
  } catch (e) { console.error(`[coop] diminish #${id}:`, e?.message || e); }
  if (tg && tg.rate > 0 && !tg.locked) nT = await phases.scheduleSrc(`c:${id}`, tg.code, p.impact_target, p.title, "ความร่วมมือ");
  if (pr && pr.rate > 0 && !pr.locked) nP = await phases.scheduleSrc(`c:${id}`, pr.code, p.impact_proposer, p.title, "ความร่วมมือ");
  await q(`insert into events (channel,author,content,analyzed) values ('AWB','AWB EVENT',${sq(`[AWB EVENT] ความร่วมมือระหว่าง ${p.proposer_code} และ ${p.target_code}: ${p.title} (ทั้งสองฝ่ายตกลงแล้ว ปรับค่าเงินให้แล้ว ใช้เป็นบริบท ไม่ต้องปรับซ้ำ)`)},0);`);
  await phases.tick();
  try { await syncEconomicNetworkEdges({ force: true }); }
  catch (error) { console.error(`[coop] network sync #${id}:`, error?.message || error); }
  if (pr?.owner_id) dm(pr.owner_id, { content: `ประเทศ ${p.target_code} ยอมรับข้อเสนอความร่วมมือ "${p.title}" ของท่านแล้ว ค่าเงินของทั้งสองฝ่ายจะทยอยปรับ` }).catch(() => {});
  registries.syncTopic("cooperation").catch(e => console.error("registry cooperation:", e.message));
  await i.editReply({ content: "", components: [], embeds: [new EmbedBuilder().setColor(COL.up).setTitle(`ยอมรับความร่วมมือ · ${p.title}`)
    .setDescription(`ความร่วมมือกับ ${p.proposer_code} มีผลแล้ว\nค่าเงินของท่านเป้าหมาย ${dir(p.impact_target)} ${sgn(p.impact_target)} ${nT ? `ทยอยปรับ **${nT} เฟส**` : "(ผลต่อค่าเงินแทบไม่เพิ่มแล้ว เพราะมีความร่วมมือสะสมมาก/ค่าเงินอยู่ในระดับสูง)"}`).setFooter(foot())] });
  await feed.post("events", { embeds: [new EmbedBuilder().setColor(COL.up).setTitle(`ความร่วมมือระหว่างประเทศสำเร็จ · ${p.title}`)
    .setDescription(`**${p.proposer_code}** และ **${p.target_code}** ตกลงร่วมกันแล้ว\nเป้าหมาย ${p.proposer_code} ${sgn(p.impact_proposer)} · ${p.target_code} ${sgn(p.impact_target)} (ทยอยปรับเป็นเฟส)`).setFooter(foot()).setTimestamp()] });
}

// ============ ตัวตั้งเวลา: หมดอายุและเตือน ============
export async function tick() {
  try {
    let expiredCount = 0;
    for (const p of await q("select * from coop_proposals where status='pending' and expires_at < datetime('now')")) {
      expiredCount++;
      await q("update coop_proposals set status='expired', decided_at=datetime('now') where id=? and status='pending'", [p.id]);
      const [pr] = await q("select owner_id from currencies where code=?", [p.proposer_code]);
      if (pr?.owner_id) dm(pr.owner_id, { content: `ข้อเสนอความร่วมมือ "${p.title}" ถึง ${p.target_code} หมดเวลาโดยไม่มีการตอบรับ จึงไม่มีผลต่อค่าเงิน` }).catch(() => {});
    }
    if (expiredCount) registries.syncTopic("cooperation").catch(e => console.error("registry cooperation:", e.message));
    for (const p of await q("select * from coop_proposals where status='pending' and reminded=0 and expires_at < datetime('now','+8 hour')")) {
      await q("update coop_proposals set reminded=1 where id=?", [p.id]);
      dm(p.target_owner, { content: `ข้อเสนอความร่วมมือ "${p.title}" ของสกุลเงิน **${p.target_code}** จะสิ้นสุดภายใน 8 ชั่วโมง หากไม่ตอบรับจะไม่มีผลใดๆ` }).catch(() => {});
    }
  } catch (e) { console.error("coop.tick:", e.message); }
}

// ============ คำสั่ง /coop ============
export const commands = [
  new SlashCommandBuilder().setName("coop").setDescription("ความร่วมมือระหว่างประเทศ (ต้องให้อีกฝ่ายตอบรับก่อนจึงมีผล)")
    .addSubcommand(s => s.setName("propose").setDescription("เสนอความร่วมมือให้ประเทศอื่น (ต้องเป็นเจ้าของสกุลเงิน)")
      .addStringOption(o => o.setName("target").setDescription("รหัสสกุลเงินของประเทศที่ต้องการร่วมมือ").setRequired(true).setMaxLength(8))
      .addStringOption(o => o.setName("kind").setDescription("ประเภท").setRequired(true).addChoices(...Object.entries(KIND_CHOICES).map(([v, k]) => ({ name: k[0], value: v }))))
      .addStringOption(o => o.setName("detail").setDescription("รายละเอียดข้อเสนอ").setRequired(true).setMaxLength(500))
      .addStringOption(o => o.setName("size").setDescription("ขนาดของความร่วมมือ").addChoices({ name: "เล็ก", value: "minor" }, { name: "ปานกลาง", value: "moderate" }, { name: "ใหญ่", value: "major" })))
    .addSubcommand(s => s.setName("list").setDescription("ดูข้อเสนอความร่วมมือที่เกี่ยวกับท่าน"))
    .addSubcommand(s => s.setName("cancel").setDescription("ยกเลิกข้อเสนอที่ท่านส่งไปและยังรอการตอบรับ")
      .addIntegerOption(o => o.setName("id").setDescription("เลขข้อเสนอจากคำสั่ง /coop list").setRequired(true).setMinValue(1))),
];

export async function handle(i, say) {
  if (i.commandName !== "coop") return false;
  const sub = i.options.getSubcommand(), uid = i.user.id;
  if (!["propose", "list", "cancel"].includes(sub)) return say("ไม่รู้จักคำสั่งย่อยของ /coop กรุณาเลือก propose, list หรือ cancel");
  if (sub === "cancel") {
    const id = i.options.getInteger("id");
    const [proposal] = await q("select id,proposer_code,target_code,title,status from coop_proposals where id=?", [id]);
    const [owner] = proposal ? await q("select owner_id from currencies where code=? and coalesce(kind,'rp')='rp'", [proposal.proposer_code]) : [];
    const decision = coopCancellationDecision(proposal, owner?.owner_id, uid);
    if (!decision.ok) {
      if (decision.reason === "not_found") return say(`ไม่พบข้อเสนอหมายเลข ${id}`);
      if (decision.reason === "not_pending") return say(`ข้อเสนอ #${id} ดำเนินการไปแล้ว สถานะปัจจุบัน: ${proposal.status}`);
      return say("เฉพาะเจ้าของประเทศผู้เสนอข้อเสนอนี้เท่านั้นที่ยกเลิกได้");
    }
    const changed = await q("update coop_proposals set status='cancelled', decided_at=datetime('now') where id=? and status='pending' returning id", [id]);
    if (!changed.length) return say(`ข้อเสนอ #${id} ถูกดำเนินการไปแล้ว จึงยกเลิกซ้ำไม่ได้`);
    const [targetOwner] = await q("select owner_id from currencies where code=?", [proposal.target_code]);
    if (targetOwner?.owner_id) dm(targetOwner.owner_id, { content: `ข้อเสนอความร่วมมือ #${id} จาก ${proposal.proposer_code} เรื่อง “${proposal.title}” ถูกผู้เสนอถอนแล้ว จึงไม่มีผลต่ออัตราแลกเปลี่ยน` }).catch(() => {});
    return say(`ยกเลิกข้อเสนอ #${id} ระหว่าง ${proposal.proposer_code} → ${proposal.target_code} เรียบร้อยแล้ว
ข้อเสนอนี้จะไม่มีผลต่ออัตราแลกเปลี่ยน และยังเก็บประวัติไว้ในทะเบียนในสถานะ “ยกเลิกแล้ว”`);
  }
  const [mine] = await q("select code,country from currencies where owner_id=? and coalesce(kind,'rp')='rp' limit 1", [uid]);
  if (sub === "list") {
    if (!mine) return say("ท่านยังไม่ได้เป็นเจ้าของสกุลเงิน");
    const rs = await q("select * from coop_proposals where (proposer_code=? or target_code=?) order by id desc limit 10", [mine.code, mine.code]);
    if (!rs.length) return say("ยังไม่มีข้อเสนอความร่วมมือที่เกี่ยวกับท่าน");
    const st = { pending: "รอตอบรับ", accepted: "ยอมรับแล้ว", declined: "ถูกปฏิเสธ", expired: "หมดเวลา", cancelled: "ยกเลิกแล้ว" };
    return say({ embeds: [new EmbedBuilder().setColor(COL.blue).setTitle(`ความร่วมมือของ ${mine.code}`).setDescription(rs.map(r => `**#${r.id}** ${r.proposer_code} → ${r.target_code} · ${r.title} · ${st[r.status] || r.status}${r.status === "pending" ? ` (ถึง <t:${unix(r.expires_at)}:R>)` : ""}`).join("\n"))] });
  }
  if (!mine) return say("เฉพาะเจ้าของสกุลเงินเท่านั้นที่เสนอความร่วมมือได้");
  const target = U(i.options.getString("target")), k = KIND_CHOICES[i.options.getString("kind")], m = MAG[i.options.getString("size") || "moderate"];
  if (target === mine.code) return say("ไม่สามารถเสนอความร่วมมือกับสกุลเงินของตนเองได้");
  const tg = await owned(target); if (!tg) return say("ไม่พบประเทศปลายทาง หรือประเทศนั้นยังไม่มีเจ้าของ/ถูกล็อก");
  { const pb = await pairBlock(mine.code, tg.code); if (pb) return say(pb); }
  const [pend] = await q("select count(*) as n from coop_proposals where proposer_code=? and status='pending'", [mine.code]);
  if (pend.n >= 3) return say("ท่านมีข้อเสนอที่รอตอบรับอยู่ 3 รายการแล้ว กรุณารอผลก่อน");
  const id = await create({ kind: k[1], title: `${k[0]}ระหว่าง ${mine.code} และ ${tg.code}`, detail: i.options.getString("detail"), proposer: mine.code, target: tg.code, impT: k[3] * m, impP: k[2] * m, source: "command", createdBy: uid });
  if (!id) return say("มีข้อเสนอที่รอตอบรับถึงประเทศนี้อยู่แล้ว");
  return say(`ส่งข้อเสนอ #${id} ถึง ${tg.code} แล้ว ความร่วมมือจะมีผลต่อค่าเงินของทั้งสองฝ่ายเมื่ออีกฝ่ายกดยอมรับเท่านั้น (ภายใน ${OFFER_HOURS} ชั่วโมง)`);
}

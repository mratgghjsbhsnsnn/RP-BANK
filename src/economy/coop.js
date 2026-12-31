// ความร่วมมือระหว่างประเทศ: ต้องให้ประเทศคู่ตอบรับก่อนจึงมีผลต่อค่าเงิน
//  - การประกาศฝ่ายเดียวว่า "จะสนับสนุน/ช่วยเหลือ/ร่วมมือ" ไม่ทำให้ค่าเงินของประเทศที่ถูกกล่าวถึงเปลี่ยน
//  - เมื่อระบบตรวจพบข้อเสนอจากข้อความโรลเพลย์ (หรือผู้เล่นใช้ /coop propose) ระบบส่งข้อเสนอถึงเจ้าของสกุลเงินคู่ให้กดยอมรับเอง
//  - เมื่อยอมรับแล้วค่าเงินของทั้งสองฝ่ายจึงทยอยปรับเป็นเฟส · ปฏิเสธหรือหมดเวลา = ไม่มีผลใดๆ
//  - ถ้าข้อความใหม่แสดงว่าเจ้าของ/ผู้แทนของอีกฝ่ายตอบรับด้วยตนเอง (accepted_by) ถือว่าตกลงร่วมกันแล้ว ไม่ต้องส่งข้อเสนอ
import { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } from "discord.js";
import { ctx, q, sq, getMeta, dm, COL, foot, fmt, sgn, dir, unix, sqlTime, OFFER_HOURS, clamp } from "../core/lib.js";
import * as phases from "../features/phases.js";
import * as feed from "../features/feed.js";
import * as registries from "../discord/registrychannels.js";
import { coopCancellationDecision } from "./coop-cancel-guard.js";
import { pairBlock } from "./contract.js";
import { regionFactor } from "../core/lib.js";
import { syncEconomicNetworkEdges } from "./economic-network.js";
import { diminishTreatyImpact, TREATY } from "./treaty-diminish.js";
import { TYPES, TYPE_KEYS, SIZE, SIZE_TH, SECTORS, DURATIONS, DURATION_TH, FLOW_TH, normalizeTerms, describeTerms, estimateTreaty } from "./treaty-terms.js";
import { parseAmount } from "./treasury-amount.js";
import * as rest from "../core/rest.js";

const U = x => String(x || "").toUpperCase();
const row = (...b) => new ActionRowBuilder().addComponents(...b);
const btn = (id, label, style) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);
const eph = () => ({ flags: 64 });
// ประเภทเดิม (trade/alliance/aid/project/security) ยังใช้ได้ และมีประเภทใหม่เพิ่มจาก treaty-terms.js
export const KIND_CHOICES = Object.fromEntries(TYPE_KEYS.map(k => [k, [TYPES[k].th, TYPES[k].cat, TYPES[k].base[1], TYPES[k].base[0]]]));
const MAG = SIZE;
const fmtPct = p => { const n = Number(p) || 0; return `${n >= 0 ? "+" : ""}${Math.abs(n) < 0.1 && n !== 0 ? n.toFixed(3) : n.toFixed(2)}%`; };
const usdText = n => { const a = Math.abs(n); return a >= 1e12 ? `$${(a / 1e12).toFixed(2)}T` : a >= 1e9 ? `$${(a / 1e9).toFixed(2)}B` : a >= 1e6 ? `$${(a / 1e6).toFixed(1)}M` : `$${Math.round(a).toLocaleString("en-US")}`; };
const parseJson = (v, d = null) => { try { return v ? JSON.parse(v) : d; } catch { return d; } };
export class CoopRefusal extends Error {}

// ดึงเจ้าของสกุลเงิน (ต้องมีเจ้าของจริง ไม่ล็อก ยังมีมูลค่า)
const owned = async code => (await q("select code,country,owner_id,locked,rate from currencies where code=? and coalesce(kind,'rp')='rp' and owner_id is not null and locked=0 and rate>0", [U(code)]))[0];

async function offerPayload(p) {
  const [pr] = await q("select country,name,kind from currencies where code=?", [p.proposer_code]);
  const proposerLabel = pr?.kind === "union" ? `สหภาพ ${pr.name || p.proposer_code}` : (pr?.country || pr?.name || p.proposer_code);
  const terms = parseJson(p.terms), an = parseJson(p.analysis, {});
  const e = new EmbedBuilder().setColor(COL.blue).setTitle(`ข้อเสนอความร่วมมือระหว่างประเทศ · ${p.target_code}`)
    .setDescription(`## ${p.title}\n**ผู้เสนอ:** ${proposerLabel} (${p.proposer_code})\n${p.detail ? p.detail.slice(0, 700) : ""}`);
  if (terms) e.addFields({ name: "เงื่อนไขข้อตกลง", value: describeTerms(terms, usdText).map(l => `• ${l}`).join("\n").slice(0, 1000) });
  // Agent-created proposals must not expose private system weights or internal calculation factors.
  const notable = p.source === "agent" ? [] : (an.factors || []).filter(f => Math.abs(f.mult - 1) >= 0.05).slice(0, 6);
  if (notable.length) e.addFields({ name: "การวิเคราะห์ปัจจัย", value: notable.map(f => `• ${f.label} ×${f.mult.toFixed(2)}${f.note ? ` (${f.note})` : ""}`).join("\n").slice(0, 1000) });
  e.addFields(
    { name: "ผลต่ออัตราแลกเปลี่ยนของท่านหากยอมรับ", value: `${dir(p.impact_target)} ${fmtPct(p.impact_target)} (ทยอยปรับเป็นเฟส)\n-# ประมาณการหลังปรับตามระดับราคาค่าเงินและความร่วมมือเดิม ค่าจริงคำนวณอีกครั้งตอนกดยอมรับ`, inline: true },
    { name: `ผลต่อ ${p.proposer_code}`, value: `${dir(p.impact_proposer)} ${fmtPct(p.impact_proposer)}`, inline: true },
    { name: "กำหนดตอบรับ", value: `<t:${unix(p.expires_at)}:R>`, inline: true });
  e.setFooter({ text: "ความร่วมมือจะมีผลต่อค่าเงินของทั้งสองฝ่ายเมื่อท่านกดยอมรับเท่านั้น หากปฏิเสธหรือไม่ตอบรับภายในกำหนด จะไม่มีผลใดๆ" });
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


// ---------- ข้อมูลประกอบการวิเคราะห์สนธิสัญญา ----------
async function sideOf(code) {
  const [c] = await q("select code,rate from currencies where code=?", [code]);
  const eco = (await q("select gdp,agri,ind,serv,stab,growth from economies where code=?", [code]).catch(() => []))[0] || null;
  return { code, rate: Number(c?.rate) || 0, eco };
}
// ประวัติสนธิสัญญาที่มีผลแล้วในช่วงล่าสุดของสกุลเงินนี้ (ใช้คำนวณการอิ่มตัว: ยิ่งทำเยอะ ยิ่งได้ผลน้อยลง)
async function treatyHistory(code, excludeId) {
  const rows = await q(`select proposer_code,target_code,impact_proposer,impact_target from coop_proposals
    where status in ('accepted','ended') and id!=? and decided_at>=datetime('now',?) and (proposer_code=? or target_code=?)`, [excludeId, `-${TREATY.windowDays} day`, code, code]);
  let count = 0, sum = 0;
  for (const r of rows) { count++; sum += Math.max(0, Number(r.proposer_code === code ? r.impact_proposer : r.impact_target) || 0); }
  return { count, sum };
}
async function pairCount(a, b) {
  const [r] = await q("select count(*) as n from coop_proposals where status in ('accepted','ended') and ((proposer_code=? and target_code=?) or (proposer_code=? and target_code=?))", [a, b, b, a]);
  return Number(r?.n || 0);
}
// ผลจริงหลังลดหลั่นตามราคาค่าเงินและจำนวนสนธิสัญญาเดิม
async function diminishBoth(raw, T, P, excludeId) {
  const [tH, pH] = await Promise.all([treatyHistory(T.code, excludeId), treatyHistory(P.code, excludeId)]);
  const t = diminishTreatyImpact(raw.t, { rate: T.rate, priorCount: tH.count, priorPctSum: tH.sum });
  const p = diminishTreatyImpact(raw.p, { rate: P.rate, priorCount: pH.count, priorPctSum: pH.sum });
  return { t, p };
}

// สร้างข้อเสนอ (ใช้ทั้งจากการวิเคราะห์และคำสั่ง) คืน id หรือ null ถ้าซ้ำ/ไม่มีเจ้าของ · ถ้าเงื่อนไขไม่ผ่านจะ throw CoopRefusal พร้อมเหตุผล
async function create({ kind, title, detail, proposer, target, impT, impP, source, runId, createdBy = null, terms = null }) {
  const tg = await owned(target); if (!tg) return null;
  if (await pairBlock(U(proposer), tg.code)) return null;                 // ทั้งสองฝ่ายต้องยอมรับสัญญาฉบับปัจจุบัน
  const [dup] = await q("select id from coop_proposals where proposer_code=? and target_code=? and status='pending' and created_at>=datetime('now','-7 day') limit 1", [U(proposer), tg.code]);
  if (dup) return null;
  const [P, T] = await Promise.all([sideOf(U(proposer)), sideOf(tg.code)]);
  const region = regionFactor([U(proposer)], tg.code);
  let raw;
  if (terms) {
    if (terms.type === "relief") {
      const [d] = await q("select coalesce(sum(principal),0) as s from econ_debts where code=? and lender=? and kind='country' and status='active'", [tg.code, U(proposer)]);
      if (!(Number(d?.s) > 0)) throw new CoopRefusal(`${tg.code} ไม่มีหนี้ที่เป็นของ ${U(proposer)} จึงเสนอผ่อนปรนหนี้ไม่ได้`);
    }
    if (terms.funding > 0 && (TYPES[terms.type]?.money === "grant" || TYPES[terms.type]?.money === "loan") && !T.eco) throw new CoopRefusal(`${tg.code} ยังไม่ได้ตั้งค่าข้อมูลเศรษฐกิจ จึงรับเงินตามสนธิสัญญาไม่ได้`);
    const est = estimateTreaty({ terms, proposer: P, target: T, region, pairHistory: await pairCount(U(proposer), tg.code) });
    raw = { t: est.impT, p: est.impP, factors: est.factors };
  } else {
    const rf = 0.55 + 0.45 * region;                                         // ข้ามภูมิภาค ผลของความร่วมมือต่อค่าเงินลดลง
    raw = { t: Number(impT) * rf || 0, p: Number(impP) * rf || 0, factors: [] };
  }
  const dim = await diminishBoth(raw, T, P, 0);
  const analysis = { raw_t: +raw.t.toFixed(3), raw_p: +raw.p.toFixed(3), factors: raw.factors, audit_t: dim.t.audit, audit_p: dim.p.audit };
  await q("insert into coop_proposals (kind,title,detail,proposer_code,target_code,target_owner,impact_proposer,impact_target,source,run_id,expires_at,created_by,terms,analysis) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
    [kind || "policy", String(title).slice(0, 120), String(detail || "").slice(0, 600), U(proposer), tg.code, tg.owner_id, dim.p.pct, dim.t.pct, source || "analysis", runId ?? null, sqlTime(Date.now() + OFFER_HOURS * 3600e3), createdBy ? String(createdBy) : null, terms ? JSON.stringify(terms) : null, JSON.stringify(analysis)]);
  const [p] = await q("select * from coop_proposals order by id desc limit 1");
  console.log(`[coop] ข้อเสนอ #${p.id} ${p.proposer_code} -> ${p.target_code} "${p.title}" (${p.source}) ผลดิบ ${analysis.raw_t}%/${analysis.raw_p}% ประมาณการ ${p.impact_target}%/${p.impact_proposer}%`);
  await sendOffer(p);
  return p.id;
}

/** Submit the same bilateral cooperation offer used by a country, with a union as proposer. */
export async function createUnionOffer({ actorId, unionCode = null, target, kind, detail, size = "moderate", termsInput = {} } = {}) {
  const uid = String(actorId || "").trim();
  const targetCode = U(target);
  const kindSpec = KIND_CHOICES[kind];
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
  const terms = normalizeTerms(kind, { ...termsInput, size });
  const title = `${kindSpec[0]}ระหว่าง ${union.code} และ ${tg.code}`;
  let id;
  try {
    id = await create({ kind: kindSpec[1], title, detail: String(detail).trim(), proposer: union.code, target: tg.code, source: "union-command", createdBy: uid, terms });
  } catch (e) { if (e instanceof CoopRefusal) return { ok: false, message: e.message }; throw e; }
  if (!id) return { ok: false, message: "ไม่สามารถสร้างข้อเสนอได้ อาจมีข้อเสนอซ้ำหรือคู่สัญญายังไม่ผ่านเงื่อนไข" };
  return { ok: true, id, unionCode: union.code, targetCode: tg.code };
}

/** Create a country-to-country cooperation offer on behalf of the signed-in Agent owner.
 * This function is called only after a separate Agent approval has been accepted.
 */
export async function createAgentOffer({ actorId, proposer, target, type, detail, size = "moderate", duration = 12, depth = 50, funding = 0, conditions = "" } = {}) {
  const uid = String(actorId || "").trim();
  const from = U(proposer), to = U(target), kindSpec = KIND_CHOICES[String(type || "")];
  const text = String(detail || "").trim().slice(0, 500);
  if (!uid || !from || !to || !kindSpec || !text) return { ok: false, message: "ข้อมูลข้อเสนอไม่ครบหรือประเภทข้อตกลงไม่ถูกต้อง" };
  if (from === to) return { ok: false, message: "ประเทศต้นทางและปลายทางต้องไม่ใช่ประเทศเดียวกัน" };
  const [mine] = await q("select code,country,owner_id,locked,rate from currencies where code=? and coalesce(kind,'rp')='rp' limit 1", [from]);
  if (!mine || String(mine.owner_id) !== uid || Number(mine.locked) || !(Number(mine.rate) > 0)) return { ok: false, message: "บัญชีปัจจุบันไม่มีสิทธิ์เสนอในนามประเทศต้นทางนี้ หรือสกุลเงินถูกระงับ" };
  const tg = await owned(to);
  if (!tg) return { ok: false, message: "ไม่พบประเทศปลายทาง หรือประเทศนั้นยังไม่มีเจ้าของ/ถูกล็อก/ไม่มีมูลค่า" };
  const blocked = await pairBlock(from, to);
  if (blocked) return { ok: false, message: blocked };
  const [pending] = await q("select count(*) as n from coop_proposals where proposer_code=? and status='pending'", [from]);
  if (Number(pending?.n || 0) >= 3) return { ok: false, message: "ประเทศต้นทางมีข้อเสนอที่รอตอบรับครบ 3 รายการแล้ว" };
  const terms = normalizeTerms(type, { size, duration, depth, funding, conditions });
  const title = `${kindSpec[0]}ระหว่าง ${from} และ ${to}`;
  let id;
  try {
    id = await create({ kind: kindSpec[1], title, detail: text, proposer: from, target: to, source: "agent", createdBy: uid, terms });
  } catch (error) {
    if (error instanceof CoopRefusal) return { ok: false, message: error.message };
    throw error;
  }
  if (!id) return { ok: false, message: "สร้างข้อเสนอไม่สำเร็จ อาจมีข้อเสนอซ้ำหรือคู่สัญญายังไม่ผ่านเงื่อนไข" };
  const [made] = await q("select id,title,proposer_code,target_code,impact_proposer,impact_target,expires_at from coop_proposals where id=?", [id]);
  return { ok: true, id, title: made?.title || title, proposer: from, target: to, expires_at: made?.expires_at || null,
    note: "ส่งข้อเสนอถึงคู่สัญญาแล้ว แต่ยังไม่มีผลจนกว่าฝ่ายปลายทางจะยอมรับ" };
}

/** Accept a cooperation proposal for the authenticated target owner after explicit Agent approval.
 * Reuses the exact native acceptance path, including expiry, ownership, treaty money and phase checks.
 */
export async function acceptAgentOffer({ proposalId, actorId } = {}) {
  const id = Number(proposalId), uid = String(actorId || "");
  if (!Number.isSafeInteger(id) || id <= 0 || !uid) return { ok: false, message: "รหัสข้อเสนอหรือบัญชีผู้ใช้ไม่ถูกต้อง" };
  const [before] = await q("select id,target_code,target_owner,proposer_code,title,status,terms,expires_at from coop_proposals where id=?", [id]);
  if (!before) return { ok: false, message: "ไม่พบข้อเสนอความร่วมมือนี้" };
  if (String(before.target_owner) !== uid) return { ok: false, message: "ข้อเสนอนี้ไม่ได้ส่งถึงบัญชีผู้ใช้ปัจจุบัน" };
  const [target] = await q("select owner_id from currencies where code=? and coalesce(kind,'rp')='rp' limit 1", [before.target_code]);
  if (!target || String(target.owner_id) !== uid) return { ok: false, message: "เจ้าของประเทศปลายทางเปลี่ยนแปลงแล้ว ไม่สามารถยอมรับแทนเจ้าของปัจจุบันได้" };
  if (before.status !== "pending") return { ok: false, message: `ข้อเสนอไม่อยู่ในสถานะรอตอบรับ (สถานะ: ${before.status})` };
  const fake = {
    user: { id: uid, tag: "Agent approval" },
    message: { embeds: [] },
    deferUpdate: async () => {},
    followUp: async payload => payload,
    editReply: async payload => payload,
  };
  await onButton(fake, "a", String(id));
  const [after] = await q("select status,terms from coop_proposals where id=?", [id]);
  if (after?.status === "accepted") return { ok: true, id, proposer: before.proposer_code, target: before.target_code,
    title: before.title, financialTerms: Boolean(parseJson(after.terms)?.funding),
    note: "ยอมรับความร่วมมือแล้ว ระบบดำเนินการตามเงื่อนไขและบันทึกผลเรียบร้อย" };
  return { ok: false, message: "ระบบไม่สามารถยอมรับข้อเสนอได้ สถานะอาจเปลี่ยน หมดอายุ หรือมีเงื่อนไขที่ยังไม่พร้อม" };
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
  if (await rest.isCurrencyFrozen(p.target_code) || await rest.isCurrencyFrozen(p.proposer_code)) return i.followUp({ content: "ประเทศคู่สัญญาฝ่ายหนึ่งอยู่ในสถานะ (พัก) ข้อเสนอนี้จะยังไม่ถูกยอมรับ ปฏิเสธ หรือหมดอายุระหว่างพัก", ...eph() });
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
  const terms = parseJson(p.terms), an = parseJson(p.analysis, {});
  const [tg] = await q("select code,rate,locked from currencies where code=?", [p.target_code]), [pr] = await q("select code,rate,locked,owner_id from currencies where code=?", [p.proposer_code]);
  // เงินที่กำหนดในสนธิสัญญา (ช่วยเหลือให้เปล่า/เงินกู้/ผ่อนปรนหนี้) ต้องผ่านก่อน ถ้าไม่ผ่านจะคืนสถานะเป็นรอตอบรับ
  let moneyNote = "";
  if (terms) {
    try { moneyNote = (await settleMoney(p, terms, i.user.id)) || ""; }
    catch (e) {
      await q("update coop_proposals set status='pending', decided_at=null where id=? and status='accepted'", [id]);
      return i.followUp({ content: `ยอมรับยังไม่สำเร็จ: ${e.message}\nข้อเสนอยังรอตอบรับอยู่ ลองใหม่ได้เมื่อเงื่อนไขพร้อม`, ...eph() });
    }
  }
  let nT = 0, nP = 0;
  // ผลจริงลดหลั่นตามราคาค่าเงิน (USD/หน่วย) และสนธิสัญญาล่าสุด คำนวณจากค่าดิบของการวิเคราะห์ แล้วบันทึกค่าที่ใช้จริงกลับลงตาราง
  try {
    const raw = { t: Number(an.raw_t ?? p.impact_target) || 0, p: Number(an.raw_p ?? p.impact_proposer) || 0 };
    const [T, P] = await Promise.all([sideOf(p.target_code), sideOf(p.proposer_code)]);
    const dim = await diminishBoth(raw, T, P, id);
    p.impact_target = dim.t.pct; p.impact_proposer = dim.p.pct;
    console.log(`[coop] #${id} ผลสนธิสัญญาหลังลดหลั่น ${p.target_code} ${dim.t.pct}% (${JSON.stringify(dim.t.audit)}) · ${p.proposer_code} ${dim.p.pct}% (${JSON.stringify(dim.p.audit)})`);
    const endsAt = terms && Number(terms.duration) > 0 ? sqlTime(Date.now() + Number(terms.duration) * 30 * 86400e3) : null;
    await q("update coop_proposals set impact_target=?, impact_proposer=?, ends_at=? where id=?", [p.impact_target, p.impact_proposer, endsAt, id]);
  } catch (e) { console.error(`[coop] diminish #${id}:`, e?.message || e); }
  if (tg && tg.rate > 0 && !tg.locked) nT = await phases.scheduleSrc(`c:${id}`, tg.code, p.impact_target, p.title, "ความร่วมมือ");
  if (pr && pr.rate > 0 && !pr.locked) nP = await phases.scheduleSrc(`c:${id}`, pr.code, p.impact_proposer, p.title, "ความร่วมมือ");
  await q(`insert into events (channel,author,content,analyzed) values ('AWB','AWB EVENT',${sq(`[AWB EVENT] ความร่วมมือระหว่าง ${p.proposer_code} และ ${p.target_code}: ${p.title}${terms ? ` (${(TYPES[terms.type]?.th || terms.type)} · ${DURATION_TH(terms.duration)})` : ""} (ทั้งสองฝ่ายตกลงแล้ว ปรับค่าเงินให้แล้ว ใช้เป็นบริบท ไม่ต้องปรับซ้ำ)`)},0);`);
  await phases.tick();
  try { await syncEconomicNetworkEdges({ force: true }); }
  catch (error) { console.error(`[coop] network sync #${id}:`, error?.message || error); }
  if (pr?.owner_id) dm(pr.owner_id, { content: `ประเทศ ${p.target_code} ยอมรับข้อเสนอความร่วมมือ "${p.title}" ของท่านแล้ว ค่าเงินของทั้งสองฝ่ายจะทยอยปรับ${moneyNote ? `\n${moneyNote}` : ""}` }).catch(() => {});
  registries.syncTopic("cooperation").catch(e => console.error("registry cooperation:", e.message));
  const phaseText = (n, pct) => n ? `ทยอยปรับ **${n} เฟส**` : (Math.abs(pct) < 0.02 ? "(ผลต่อค่าเงินน้อยมาก ไม่มีการปรับ)" : "");
  await i.editReply({ content: "", components: [], embeds: [new EmbedBuilder().setColor(COL.up).setTitle(`ยอมรับความร่วมมือ · ${p.title}`)
    .setDescription(`ความร่วมมือกับ ${p.proposer_code} มีผลแล้ว${terms ? `\n${describeTerms(terms, usdText).map(l => `• ${l}`).join("\n")}` : ""}${moneyNote ? `\n${moneyNote}` : ""}\nค่าเงินของท่านเป้าหมาย ${dir(p.impact_target)} ${fmtPct(p.impact_target)} ${phaseText(nT, p.impact_target)}`.slice(0, 3900)).setFooter(foot())] });
  await feed.post("events", { embeds: [new EmbedBuilder().setColor(COL.up).setTitle(`ความร่วมมือระหว่างประเทศสำเร็จ · ${p.title}`)
    .setDescription(`**${p.proposer_code}** และ **${p.target_code}** ตกลงร่วมกันแล้ว${terms ? `\n${(TYPES[terms.type]?.th || terms.type)} · ขนาด${SIZE_TH[terms.size] || terms.size} · ระยะเวลา ${DURATION_TH(terms.duration)}${terms.sectors?.length ? ` · ${terms.sectors.map(s => SECTORS[s]?.th || s).join(", ")}` : ""}` : ""}${moneyNote ? `\n${moneyNote}` : ""}\nเป้าหมาย ${p.proposer_code} ${fmtPct(p.impact_proposer)} · ${p.target_code} ${fmtPct(p.impact_target)} (ทยอยปรับเป็นเฟส)`.slice(0, 3900)).setFooter(foot()).setTimestamp()] });
}

// เงินตามเงื่อนไขสนธิสัญญา: ให้เปล่า/เงินกู้ (โอนคลังผู้เสนอ → คลังผู้รับ) และผ่อนปรนหนี้ ถ้าทำไม่ได้ให้ throw พร้อมเหตุผล
async function settleMoney(p, terms, actor) {
  const spec = TYPES[terms.type] || {}, T = p.target_code, Pc = p.proposer_code, amount = Number(terms.funding) || 0;
  if ((spec.money === "grant" || spec.money === "loan") && amount > 0) {
    const L = await import("./treasury-ledger.js");
    const r = await L.transfer(Pc, T, amount, `สนธิสัญญา #${p.id}: ${p.title}`.slice(0, 120), actor);
    if (!r?.ok) throw new Error(r?.why || `โอนเงิน ${usdText(amount)} จาก ${Pc} ไม่สำเร็จ (เงินคลังของผู้เสนอไม่พอหรือยังไม่ได้ตั้งค่าเศรษฐกิจ)`);
    if (spec.money === "grant") return `โอนเงินช่วยเหลือ ${usdText(amount)} จากคลัง ${Pc} เข้าคลัง ${T} แล้ว`;
    const rate = Math.max(0.25, +(2.5 - 2 * (terms.depth / 100)).toFixed(2));
    await q("insert into econ_debts (code,kind,lender,principal,rate,purpose) values (?,?,?,?,?,?)", [T, "country", Pc, amount, rate, "treaty"]);
    return `เงินกู้ผ่อนปรน ${usdText(amount)} ดอกเบี้ย ${rate}%/ปี บันทึกเป็นหนี้ของ ${T} ต่อ ${Pc} แล้ว`;
  }
  if (terms.type === "relief") {
    const debts = await q("select id,principal from econ_debts where code=? and lender=? and kind='country' and status='active' order by rate desc,id", [T, Pc]);
    const total = debts.reduce((a, d) => a + Number(d.principal), 0);
    if (!(total > 0)) throw new Error(`${T} ไม่มีหนี้ที่เป็นของ ${Pc} แล้ว`);
    let left = amount > 0 ? Math.min(amount, total) : total * terms.depth / 100, forgiven = 0;
    for (const d of debts) {
      if (left <= 0) break;
      const cut = Math.min(left, Number(d.principal)), rest = Number(d.principal) - cut;
      await q("update econ_debts set principal=?, status=? where id=?", [rest > 0.01 ? rest : 0, rest > 0.01 ? "active" : "repaid", d.id]);
      left -= cut; forgiven += cut;
    }
    return `ผ่อนปรนหนี้ ${usdText(forgiven)} ของ ${T} ต่อ ${Pc}`;
  }
  return null;
}

// ============ ตัวตั้งเวลา: หมดอายุและเตือน ============
export async function tick() {
  try {
    let expiredCount = 0;
    for (const p of await q("select * from coop_proposals where status='pending' and expires_at < datetime('now')")) {
      // แจ้งเฉพาะเมื่อฐานข้อมูลเปลี่ยนสถานะจริง (ประเทศที่พักถูก trigger ระงับการเปลี่ยนสถานะ)
      const changed = await q("update coop_proposals set status='expired', decided_at=datetime('now') where id=? and status='pending' returning id", [p.id]);
      if (!changed.length) continue;
      expiredCount++;
      const [pr] = await q("select owner_id from currencies where code=?", [p.proposer_code]);
      if (pr?.owner_id) dm(pr.owner_id, { content: `ข้อเสนอความร่วมมือ "${p.title}" ถึง ${p.target_code} หมดเวลาโดยไม่มีการตอบรับ จึงไม่มีผลต่อค่าเงิน` }).catch(() => {});
    }
    if (expiredCount) registries.syncTopic("cooperation").catch(e => console.error("registry cooperation:", e.message));
    // สนธิสัญญาที่ครบระยะเวลาแล้ว: สิ้นสุดข้อตกลง (ค่าเงินที่ปรับไปแล้วไม่ย้อนกลับ) แจ้งทั้งสองฝ่าย และตัดออกจากเครือข่ายเศรษฐกิจ
    const ended = await q("select * from coop_proposals where status='accepted' and ends_at is not null and ends_at < datetime('now')");
    for (const p of ended) {
      const done = await q("update coop_proposals set status='ended' where id=? and status='accepted' returning id", [p.id]);
      if (!done.length) continue;
      for (const code of [p.proposer_code, p.target_code]) {
        const [c] = await q("select owner_id from currencies where code=?", [code]);
        if (c?.owner_id) dm(c.owner_id, { content: `ข้อตกลง "${p.title}" ระหว่าง ${p.proposer_code} และ ${p.target_code} ครบกำหนดระยะเวลาแล้ว ผลต่อค่าเงินที่ปรับไปแล้วไม่ย้อนกลับ หากต้องการต่ออายุให้เสนอข้อตกลงใหม่ด้วย /coop propose` }).catch(() => {});
      }
    }
    if (ended.length) { registries.syncTopic("cooperation").catch(e => console.error("registry cooperation:", e.message)); await syncEconomicNetworkEdges({ force: true }).catch(() => {}); }
    for (const p of await q("select * from coop_proposals where status='pending' and reminded=0 and expires_at < datetime('now','+8 hour')")) {
      await q("update coop_proposals set reminded=1 where id=?", [p.id]);
      dm(p.target_owner, { content: `ข้อเสนอความร่วมมือ "${p.title}" ของสกุลเงิน **${p.target_code}** จะสิ้นสุดภายใน 8 ชั่วโมง หากไม่ตอบรับจะไม่มีผลใดๆ` }).catch(() => {});
    }
  } catch (e) { console.error("coop.tick:", e.message); }
}

// ============ คำสั่ง /coop ============

// ตัวเลือกเงื่อนไขสนธิสัญญา (ไม่บังคับ) ใช้ร่วมกันระหว่าง /coop propose และ /union-offer · ต้องเรียกหลัง option ที่บังคับเสมอ
const sectorChoices = Object.entries(SECTORS).map(([value, s]) => ({ name: s.th, value }));
export function addTermOptions(sub) {
  return sub
    .addStringOption(o => o.setName("size").setDescription("ขนาดของความร่วมมือ").addChoices(...Object.entries(SIZE_TH).map(([value, name]) => ({ name, value }))))
    .addIntegerOption(o => o.setName("duration").setDescription("ระยะเวลาผูกพัน (ค่าเริ่มต้น 1 ปี)").addChoices(...Object.keys(DURATIONS).map(m => ({ name: DURATION_TH(Number(m)), value: Number(m) }))))
    .addStringOption(o => o.setName("flow").setDescription("ใครเป็นผู้ให้ ใครเป็นผู้ได้ประโยชน์หลัก").addChoices({ name: "สองทาง ได้ประโยชน์ร่วมกัน", value: "mutual" }, { name: "ผู้เสนอให้ ผู้รับได้ประโยชน์หลัก", value: "p2t" }, { name: "ผู้รับให้ ผู้เสนอได้ประโยชน์หลัก", value: "t2p" }))
    .addStringOption(o => o.setName("sector").setDescription("ภาคเศรษฐกิจหลักที่ข้อตกลงครอบคลุม").addChoices(...sectorChoices))
    .addStringOption(o => o.setName("sector2").setDescription("ภาคเศรษฐกิจรอง (ถ้ามี)").addChoices(...sectorChoices))
    .addIntegerOption(o => o.setName("depth").setDescription("ระดับความเข้มข้น 0-100 เช่น ลดภาษี/ผ่อนปรนหนี้ (ค่าเริ่มต้น 50)").setMinValue(0).setMaxValue(100))
    .addBooleanOption(o => o.setName("exclusive").setDescription("ให้สิทธิพิเศษเฉพาะคู่สัญญา (ผลสูงขึ้นเล็กน้อย)"))
    .addStringOption(o => o.setName("funding").setDescription("วงเงิน USD เช่น 500M 2B (ช่วยเหลือ/เงินกู้/สวอป/ผ่อนปรนหนี้)").setMaxLength(24))
    .addStringOption(o => o.setName("conditions").setDescription("เงื่อนไขเพิ่มเติมที่ตกลงกัน").setMaxLength(300));
}
export function readTermOptions(i) {
  const fundingRaw = i.options.getString("funding");
  const funding = fundingRaw ? parseAmount(fundingRaw) : 0;
  if (fundingRaw && !(funding > 0)) throw new CoopRefusal("อ่านวงเงินไม่ได้ ใช้รูปแบบเช่น 500M, 2B หรือ 1,500 ล้าน");
  return { size: i.options.getString("size") || "moderate", duration: i.options.getInteger("duration"), flow: i.options.getString("flow"), sector: i.options.getString("sector"), sector2: i.options.getString("sector2"),
    depth: i.options.getInteger("depth"), exclusive: i.options.getBoolean("exclusive"), funding, conditions: i.options.getString("conditions") };
}

export const commands = [
  new SlashCommandBuilder().setName("coop").setDescription("ความร่วมมือระหว่างประเทศ (ต้องให้อีกฝ่ายตอบรับก่อนจึงมีผล)")
    .addSubcommand(s => addTermOptions(s.setName("propose").setDescription("เสนอความร่วมมือให้ประเทศอื่น (ต้องเป็นเจ้าของสกุลเงิน)")
      .addStringOption(o => o.setName("target").setDescription("รหัสสกุลเงินของประเทศที่ต้องการร่วมมือ").setRequired(true).setMaxLength(8))
      .addStringOption(o => o.setName("kind").setDescription("ประเภท").setRequired(true).addChoices(...Object.entries(KIND_CHOICES).map(([v, k]) => ({ name: k[0], value: v }))))
      .addStringOption(o => o.setName("detail").setDescription("รายละเอียดข้อเสนอ").setRequired(true).setMaxLength(500))))
    .addSubcommand(s => s.setName("view").setDescription("ดูเงื่อนไขและผลวิเคราะห์ของข้อเสนอ/ข้อตกลงตามเลขที่")
      .addIntegerOption(o => o.setName("id").setDescription("เลขข้อเสนอจากคำสั่ง /coop list").setRequired(true).setMinValue(1)))
    .addSubcommand(s => s.setName("list").setDescription("ดูข้อเสนอความร่วมมือที่เกี่ยวกับท่าน"))
    .addSubcommand(s => s.setName("cancel").setDescription("ยกเลิกข้อเสนอที่ท่านส่งไปและยังรอการตอบรับ")
      .addIntegerOption(o => o.setName("id").setDescription("เลขข้อเสนอจากคำสั่ง /coop list").setRequired(true).setMinValue(1))),
];

export async function handle(i, say) {
  if (i.commandName !== "coop") return false;
  const sub = i.options.getSubcommand(), uid = i.user.id;
  if (!["propose", "list", "cancel", "view"].includes(sub)) return say("ไม่รู้จักคำสั่งย่อยของ /coop กรุณาเลือก propose, list, view หรือ cancel");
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
  if (sub === "view") {
    const id = i.options.getInteger("id");
    const [r] = await q("select * from coop_proposals where id=?", [id]);
    if (!r) return say(`ไม่พบข้อเสนอหมายเลข ${id}`);
    const mineCodes = (await q("select code from currencies where owner_id=?", [uid])).map(x => x.code);
    const [uCodes] = [await q("select union_code as code from union_members where user_id=? and status='active'", [uid]).catch(() => [])];
    const involved = [...mineCodes, ...uCodes.map(x => x.code)];
    if (!involved.includes(r.proposer_code) && !involved.includes(r.target_code) && r.created_by !== uid) return say("ท่านดูได้เฉพาะข้อเสนอที่เกี่ยวข้องกับประเทศหรือสหภาพของท่าน");
    const terms = parseJson(r.terms), an = parseJson(r.analysis, {});
    const st = { pending: "รอตอบรับ", accepted: "มีผลอยู่", declined: "ถูกปฏิเสธ", expired: "หมดเวลาตอบรับ", cancelled: "ยกเลิกแล้ว", ended: "ครบกำหนดแล้ว" };
    const e = new EmbedBuilder().setColor(COL.blue).setTitle(`ข้อตกลง #${r.id} · ${r.title}`.slice(0, 250))
      .setDescription(`${r.proposer_code} → ${r.target_code} · **${st[r.status] || r.status}**${r.ends_at && r.status === "accepted" ? ` · สิ้นสุด <t:${unix(r.ends_at)}:R>` : ""}\n${(r.detail || "").slice(0, 600)}`);
    if (terms) e.addFields({ name: "เงื่อนไขข้อตกลง", value: describeTerms(terms, usdText).map(l => `• ${l}`).join("\n").slice(0, 1000) });
    if ((an.factors || []).length) e.addFields({ name: "การวิเคราะห์ปัจจัย (ตัวคูณ)", value: an.factors.map(f => `• ${f.label} ×${f.mult.toFixed(2)}${f.note ? ` (${f.note})` : ""}`).join("\n").slice(0, 1000) });
    e.addFields({ name: "ผลต่ออัตราแลกเปลี่ยน", value: `${r.target_code}: ${fmtPct(r.impact_target)}${an.raw_t != null ? ` (ดิบ ${fmtPct(an.raw_t)})` : ""}\n${r.proposer_code}: ${fmtPct(r.impact_proposer)}${an.raw_p != null ? ` (ดิบ ${fmtPct(an.raw_p)})` : ""}\n-# ค่าดิบคือผลจากการวิเคราะห์เงื่อนไข ก่อนปรับตามระดับราคาค่าเงินและจำนวนความร่วมมือเดิม` });
    return say({ embeds: [e] });
  }
  const [mine] = await q("select code,country from currencies where owner_id=? and coalesce(kind,'rp')='rp' limit 1", [uid]);
  if (sub === "list") {
    if (!mine) return say("ท่านยังไม่ได้เป็นเจ้าของสกุลเงิน");
    const rs = await q("select * from coop_proposals where (proposer_code=? or target_code=?) order by id desc limit 10", [mine.code, mine.code]);
    if (!rs.length) return say("ยังไม่มีข้อเสนอความร่วมมือที่เกี่ยวกับท่าน");
    const st = { pending: "รอตอบรับ", accepted: "ยอมรับแล้ว", declined: "ถูกปฏิเสธ", expired: "หมดเวลา", cancelled: "ยกเลิกแล้ว", ended: "ครบกำหนดแล้ว" };
    return say({ embeds: [new EmbedBuilder().setColor(COL.blue).setTitle(`ความร่วมมือของ ${mine.code}`).setDescription(rs.map(r => `**#${r.id}** ${r.proposer_code} → ${r.target_code} · ${r.title} · ${st[r.status] || r.status}${r.status === "pending" ? ` (ถึง <t:${unix(r.expires_at)}:R>)` : ""}`).join("\n"))] });
  }
  if (!mine) return say("เฉพาะเจ้าของสกุลเงินเท่านั้นที่เสนอความร่วมมือได้");
  const target = U(i.options.getString("target")), kindKey = i.options.getString("kind"), k = KIND_CHOICES[kindKey];
  if (target === mine.code) return say("ไม่สามารถเสนอความร่วมมือกับสกุลเงินของตนเองได้");
  const tg = await owned(target); if (!tg) return say("ไม่พบประเทศปลายทาง หรือประเทศนั้นยังไม่มีเจ้าของ/ถูกล็อก");
  { const pb = await pairBlock(mine.code, tg.code); if (pb) return say(pb); }
  const [pend] = await q("select count(*) as n from coop_proposals where proposer_code=? and status='pending'", [mine.code]);
  if (pend.n >= 3) return say("ท่านมีข้อเสนอที่รอตอบรับอยู่ 3 รายการแล้ว กรุณารอผลก่อน");
  let terms, id;
  try {
    terms = normalizeTerms(kindKey, readTermOptions(i));
    id = await create({ kind: k[1], title: `${k[0]}ระหว่าง ${mine.code} และ ${tg.code}`, detail: i.options.getString("detail"), proposer: mine.code, target: tg.code, source: "command", createdBy: uid, terms });
  } catch (e) { if (e instanceof CoopRefusal) return say(e.message); throw e; }
  if (!id) return say("มีข้อเสนอที่รอตอบรับถึงประเทศนี้อยู่แล้ว");
  const [made] = await q("select impact_target,impact_proposer from coop_proposals where id=?", [id]);
  return say(`ส่งข้อเสนอ #${id} ถึง ${tg.code} แล้ว ความร่วมมือจะมีผลต่อค่าเงินของทั้งสองฝ่ายเมื่ออีกฝ่ายกดยอมรับเท่านั้น (ภายใน ${OFFER_HOURS} ชั่วโมง)\nประมาณการผลหลังวิเคราะห์เงื่อนไข: ${tg.code} ${fmtPct(made?.impact_target)} · ${mine.code} ${fmtPct(made?.impact_proposer)}\nดูเงื่อนไขและปัจจัยที่ใช้วิเคราะห์ได้ด้วย /coop view id:${id}`);
}

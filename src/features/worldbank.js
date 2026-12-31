// ธนาคารโลก: ทบทวนพื้นฐานเศรษฐกิจของประเทศเป็นระยะ และ "แนะนำให้ลงทุน" ประเทศที่มีพื้นฐานดีจริง
//  - คัดเลือกด้วยคะแนนพื้นฐาน 100 คะแนน (โปร่งใส คำนวณจากข้อมูลจริง ไม่ใช่การสุ่มล้วน):
//      ความเคลื่อนไหวของประเทศ 25 · เสถียรภาพภายใน 25 · พัฒนาการเชิงบวกที่เกิดขึ้นจริงใน 14 วัน 30 · แนวโน้มค่าเงิน 30 วัน 20
//    ต้องได้ตั้งแต่ 60 คะแนน และไม่ได้รับคำแนะนำในรอบ 21 วัน ไม่มีข้อเสนอเหตุการณ์ค้าง
//  - ผลต่อค่าเงินเป็นแบบ "อาจจะ": มีโอกาสที่นักลงทุนตอบรับเต็มที่ (+1.5% ถึง +7% ตามคะแนน) มิฉะนั้นตอบรับน้อย (+0.3% ถึง +0.8%)
//  - ส่งเป็นข้อเสนอให้เจ้าของสกุลเงินกดยอมรับเอง (หลักการเดียวกับเหตุการณ์ทั้งหมด) แล้วค่าเงินทยอยปรับเป็นเฟส
//  - ทุก 6-8 วัน ครั้งละ 1-2 ประเทศ · ผู้ดูแลสั่งทบทวนทันทีได้ด้วย /worldbank review
import { idleDaysFor as restIdleDays, restingNow, frozenCodesNow } from "../core/rest.js";
import { SlashCommandBuilder, EmbedBuilder, PermissionFlagsBits } from "discord.js";
import { q, getMeta, setMeta, COL, foot, fmt, sgn, clamp, ADMIN, hasAdmin } from "../core/lib.js";
import * as events from "./events.js";
import { isCodeSigned } from "../economy/contract.js";
import { regionOf } from "./region.js";
import { REGION } from "../core/lib.js";
import * as feed from "./feed.js";

const MIN_SCORE = Number(process.env.WB_MIN_SCORE) || 60;
const COOLDOWN_DAYS = Number(process.env.WB_COOLDOWN_DAYS) || 21;
const pickW = list => { let r = Math.random() * list.reduce((s, x) => s + x.w, 0); return list.find(x => (r -= x.w) < 0) || list[0]; };
const days = s => (Date.now() - new Date(String(s).replace(" ", "T") + "Z").getTime()) / 86400000;

// ---------- คะแนนพื้นฐาน ----------
export async function fundamentals(c) {
  const [ds] = await q("select last_active from drift_state where code=?", [c.code]);
  const idle = await restIdleDays(c.owner_id, ds?.last_active || c.created_at);
  const [pr] = await q("select coalesce(sum(units),0) as u from pressures where code=? and status='active'", [c.code]).catch(() => [{ u: 0 }]);
  const [pos] = await q(`select coalesce(sum(l.change_pct),0) as s from analysis_log l join analysis_runs r on r.id=l.run_id where l.code=? and l.change_pct>0 and l.factors like '%"direct":true%' and r.started_at>=datetime('now','-14 day')`, [c.code]);
  const [ev] = await q("select count(*) as n from awb_events where code=? and status='accepted' and impact>0 and decided_at>=datetime('now','-14 day')", [c.code]);
  const [co] = await q("select count(*) as n from coop_proposals where status='accepted' and (proposer_code=? or target_code=?) and decided_at>=datetime('now','-14 day')", [c.code, c.code]).catch(() => [{ n: 0 }]);
  const [old] = await q("select rate from rate_history where code=? and created_at<=datetime('now','-30 day') order by id desc limit 1", [c.code]);
  const trend = old?.rate > 0 ? c.rate / old.rate : 1;
  const act = idle <= 2 ? 25 : idle <= 7 ? 15 : 0;
  const stab = pr.u <= 0 ? 25 : pr.u < 3 ? 15 : pr.u < 10 ? 5 : 0;
  const devRaw = pos.s >= 8 ? 30 : pos.s >= 3 ? 20 : pos.s > 0 ? 10 : 0;
  const dev = Math.min(30, devRaw + Math.min(10, (ev.n + co.n) * 5));
  const tr = trend >= 0.95 ? 20 : trend >= 0.85 ? 10 : 0;
  const disq = idle > 14 ? "ไม่มีความเคลื่อนไหวนานเกินไป" : pr.u >= 10 ? "เสถียรภาพภายในยังไม่คลี่คลาย" : trend < 0.85 ? "ค่าเงินอ่อนตัวแรงใน 30 วัน" : null;
  return { score: act + stab + dev + tr, parts: { act, stab, dev, tr }, idle, disq, trend };
}

async function eligible() {
  const cs = await q(`select code,name,country,rate,owner_id,created_at from currencies where coalesce(kind,'rp')='rp' and owner_id is not null and locked=0 and rate>0 and created_at<=datetime('now','-7 day')`);
  const out = [], resting = await restingNow(), frozen = await frozenCodesNow();
  for (const c of cs) {
    if (resting.has(c.owner_id) || frozen.has(String(c.code).toUpperCase())) continue;
    const [rec] = await q(`select 1 as x from wb_log where code=? and created_at>=datetime('now','-${COOLDOWN_DAYS} day') limit 1`, [c.code]);
    const [pd] = await q("select 1 as x from awb_events where code=? and status='pending' limit 1", [c.code]);
    if (rec || pd) continue;
    if (!(await isCodeSigned(c.code)) || (REGION.on && regionOf(c.code) == null)) continue;
    const f = await fundamentals(c);
    if (!f.disq && f.score >= MIN_SCORE) out.push({ c, f });
  }
  return out;
}

// ---------- ทบทวน ----------
export async function runReview({ count } = {}) {
  const pool = await eligible();
  if (!pool.length) return { sent: 0, why: "ไม่มีประเทศที่ผ่านเกณฑ์ (คะแนนต่ำกว่า " + MIN_SCORE + " หรือเพิ่งได้รับคำแนะนำ)" };
  const n = Math.min(pool.length, count || (Math.random() < 0.7 ? 1 : 2)), chosen = [], left = [...pool];
  while (chosen.length < n && left.length) { const k = left.indexOf(pickW(left.map(x => ({ ...x, w: x.f.score * x.f.score })))); chosen.push(left.splice(k, 1)[0]); }
  const sent = [];
  for (const { c, f } of chosen) {
    const p = clamp(0.35 + f.score / 200, 0.5, 0.85), strong = Math.random() < p;
    const impact = strong ? +clamp((1.5 + (f.score - 60) / 40 * 4.5) * (0.8 + Math.random() * 0.4), 1.5, 7).toFixed(1) : +(0.3 + Math.random() * 0.5).toFixed(1);
    const reasons = [f.parts.act >= 15 && "มีความเคลื่อนไหวต่อเนื่อง", f.parts.stab >= 15 && "เสถียรภาพภายในดี", f.parts.dev >= 20 && "มีพัฒนาการเชิงบวกที่เกิดขึ้นจริง", f.parts.tr >= 10 && "ค่าเงินทรงตัวหรือแข็งขึ้นใน 30 วัน"].filter(Boolean).join(" · ");
    const ev = { id: "wb", title: `ธนาคารโลกแนะนำให้ลงทุนใน ${c.country || c.code}`, desc: "", imp: [impact, impact] };
    const body = `ธนาคารโลกเผยแพร่ผลทบทวนพื้นฐานเศรษฐกิจ และแนะนำให้นักลงทุนพิจารณาลงทุนใน ${c.country || c.code} (${c.code}) คะแนนพื้นฐานเศรษฐกิจ ${f.score}/100 (${reasons || "ผ่านเกณฑ์ขั้นต่ำ"}) ผลต่ออัตราแลกเปลี่ยนขึ้นกับการตอบรับของนักลงทุน ${strong ? "ซึ่งประเมินว่าตอบรับเต็มที่" : "ซึ่งประเมินว่าตอบรับเพียงเล็กน้อย"}`;
    const how = await events.createOffer(c, { event: ev, scope: "wb", impact, body }).catch(() => "none");
    const [e] = await q("select id from awb_events where code=? order by id desc limit 1", [c.code]);
    await q("insert into wb_log (code,score,parts,strong,impact,event_id,sent) values (?,?,?,?,?,?,?)", [c.code, f.score, JSON.stringify(f.parts), strong ? 1 : 0, impact, e?.id ?? null, how !== "none" ? 1 : 0]);
    console.log(`[worldbank] ${c.code} คะแนน ${f.score}/100 โอกาส ${(p * 100).toFixed(0)}% ผล ${strong ? "ตอบรับเต็มที่" : "ตอบรับน้อย"} ${sgn(impact)} ส่งข้อเสนอ ${how}`);
    if (how !== "none") sent.push({ code: c.code, score: f.score, impact, strong });
  }
  return { sent: sent.length, items: sent };
}

export async function tick() {
  try {
    if ((await getMeta("wb_on")) === "0") return;
    const now = Date.now(); let next = Number(await getMeta("wb_next")) || 0;
    if (!next) { next = now + (1 + Math.random() * 2) * 86400000; await setMeta("wb_next", String(Math.floor(next))); return; }
    if (now < next) return;
    await setMeta("wb_next", String(Math.floor(now + (6 + Math.random() * 2) * 86400000)));     // ตั้งรอบถัดไปก่อนทำงาน กันซ้ำเมื่อระบบเริ่มใหม่
    const r = await runReview(); console.log("worldbank review:", JSON.stringify(r));
  } catch (e) { console.error("worldbank.tick:", e.message); }
}

// ---------- คำสั่ง ----------
export const commands = [
  new SlashCommandBuilder().setName("worldbank").setDescription("ธนาคารโลก: คะแนนพื้นฐานเศรษฐกิจและคำแนะนำการลงทุน")
    .addSubcommand(s => s.setName("score").setDescription("ดูคะแนนพื้นฐานเศรษฐกิจของประเทศ").addStringOption(o => o.setName("code").setDescription("รหัสสกุลเงิน").setRequired(true).setMaxLength(8)))
    .addSubcommand(s => s.setName("report").setDescription("คำแนะนำการลงทุนล่าสุดของธนาคารโลก"))
    .addSubcommand(s => s.setName("review").setDescription("สั่งทบทวนทันที (ผู้ดูแลระบบ)"))
    .addSubcommand(s => s.setName("toggle").setDescription("เปิดหรือปิดการทบทวนอัตโนมัติ (ผู้ดูแลระบบ)").addBooleanOption(o => o.setName("on").setDescription("เปิดระบบ").setRequired(true))),
];
export async function handle(i, say) {
  if (i.commandName !== "worldbank") return false;
  const sub = i.options.getSubcommand();
  if (sub === "score") {
    const [c] = await q("select code,name,country,rate,owner_id,created_at from currencies where code=? and coalesce(kind,'rp')='rp'", [i.options.getString("code").toUpperCase()]);
    if (!c || !c.owner_id) return say("ไม่พบประเทศที่มีเจ้าของตามรหัสนี้");
    const f = await fundamentals(c), bar = (v, m) => `${v}/${m}`;
    return say({ embeds: [new EmbedBuilder().setColor(f.score >= MIN_SCORE ? COL.up : COL.gray).setTitle(`คะแนนพื้นฐานเศรษฐกิจ · ${c.code} · ${c.country || c.name}`)
      .setDescription(`**${f.score}/100** ${f.score >= MIN_SCORE ? `· ผ่านเกณฑ์ที่ธนาคารโลกจะพิจารณาแนะนำ (ตั้งแต่ ${MIN_SCORE})` : `· ต่ำกว่าเกณฑ์ ${MIN_SCORE}`}${f.disq ? `\nข้อจำกัด: ${f.disq}` : ""}`)
      .addFields({ name: "ความเคลื่อนไหวของประเทศ", value: bar(f.parts.act, 25), inline: true }, { name: "เสถียรภาพภายใน", value: bar(f.parts.stab, 25), inline: true },
        { name: "พัฒนาการเชิงบวกที่เกิดขึ้นจริง (14 วัน)", value: bar(f.parts.dev, 30), inline: true }, { name: "แนวโน้มค่าเงิน 30 วัน", value: bar(f.parts.tr, 20), inline: true })
      .setFooter({ text: "ธนาคารโลกทบทวนทุก 6-8 วัน ครั้งละ 1-2 ประเทศ ต้องได้ตั้งแต่ 60 คะแนน" })] });
  }
  if (sub === "report") {
    const rs = await q("select w.code,w.score,w.strong,w.impact,w.created_at,e.status from wb_log w left join awb_events e on e.id=w.event_id where w.sent=1 order by w.id desc limit 8");
    if (!rs.length) return say("ธนาคารโลกยังไม่เคยออกคำแนะนำ");
    const st = { accepted: "มีผลแล้ว", declined: "เจ้าของปฏิเสธ", expired: "หมดเวลา", pending: "รอเจ้าของตอบรับ" };
    return say({ embeds: [new EmbedBuilder().setColor(COL.blue).setTitle("คำแนะนำการลงทุนล่าสุดของธนาคารโลก").setDescription(rs.map(r => `<t:${Math.floor(new Date(r.created_at.replace(" ", "T") + "Z").getTime() / 1000)}:d> **${r.code}** · คะแนน ${r.score}/100 · ${st[r.status] || "-"}`).join("\n")).setFooter(foot())] });
  }
  if (!hasAdmin(i)) return say("คำสั่งนี้สงวนสิทธิ์สำหรับผู้ดูแลระบบ");
  if (sub === "toggle") { const on = i.options.getBoolean("on"); await setMeta("wb_on", on ? "1" : "0"); return say(on ? "เปิดการทบทวนอัตโนมัติของธนาคารโลกแล้ว" : "ปิดการทบทวนอัตโนมัติของธนาคารโลกแล้ว"); }
  await say("กำลังทบทวนพื้นฐานเศรษฐกิจของทุกประเทศ");
  const r = await runReview();
  return say(r.sent ? `ส่งคำแนะนำแล้ว ${r.sent} ประเทศ: ${r.items.map(x => `${x.code} (${x.score}/100 ${sgn(x.impact)})`).join(", ")} รอเจ้าของกดยอมรับ` : `ไม่มีการแนะนำ: ${r.why || "ส่งข้อเสนอไม่สำเร็จ"}`);
}

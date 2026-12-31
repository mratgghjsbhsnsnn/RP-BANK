// ช่องอัตโนมัติแยกตามหัวข้อ: แต่ละช่องได้ "ข้อมูลจริงของหัวข้อนั้น" ไม่ใช่ข้อความเดียวกันส่งซ้ำทุกช่อง
//   rates   กระดานอัตราแลกเปลี่ยน (ข้อความเดียว แก้ไขสดทุกครั้งที่ค่าเงินขยับ ไม่ท่วมช่อง)
//   market  ภาพรวมตลาดหลังจบรอบวิเคราะห์ (ตัวเลขล้วน: แข็งค่า/อ่อนค่า/ทรงตัว อันดับขึ้น-ลง เฟสที่กำลังปรับ)
//   news    ข่าวสถานการณ์โลก (เฉพาะประเด็นจริงที่ AI สกัดได้ในรอบนั้น ไม่มีประเด็น = ไม่โพสต์)
//   world   สรุปสถานการณ์โลกจากประเด็นข่าวชุดเดียวกัน แสดงแนวโน้มและประเทศที่ได้รับผล
//   events  เหตุการณ์ (ระดับรัฐ / หลายประเทศ / ทุกประเทศ) และผลสรุป
//   gold    ราคาทองคำ
// ช่องที่ไม่ได้ตั้งค่าจะไม่ถูกส่ง (ยกเว้นระบบเดิม /announce: ยังรับ ภาพรวมตลาด และ เหตุการณ์ เพื่อให้ผู้ใช้เดิมใช้งานต่อได้)
import { SlashCommandBuilder, EmbedBuilder, ChannelType, PermissionFlagsBits } from "discord.js";
import { ctx, q, getMeta, setMeta, fmt, pct, sgn, dir, COL, foot, barURL, lineURL, histPts, SRC_TH, announce, liteMode } from "../core/lib.js";
import * as phases from "./phases.js";
import { stressIndex } from "../economy/gold.js";
import * as tickets from "../discord/tickets.js";
import * as docs from "../discord/docchannels.js";
import * as registries from "../discord/registrychannels.js";
import { RULES } from "./rules.js";

export const TOPICS = {
  rates:  { th: "กระดานอัตราแลกเปลี่ยน", about: "ตารางอัตราของทุกสกุลเงิน อัปเดตสด (ข้อความเดียว แก้ไขตลอด)" },
  market: { th: "ภาพรวมตลาด", about: "สรุปตัวเลขตลาดหลังจบรอบวิเคราะห์ทุกรอบ" },
  news:   { th: "ข่าวสถานการณ์โลก", about: "ประเด็นข่าวและแนวโน้มที่สกัดจากการโรลเพลย์ในแต่ละรอบ" },
  world:  { th: "สรุปสถานการณ์โลก", about: "สรุปแนวโน้มบวก/ลบจากประเด็นข่าวชุดเดียวกัน พร้อมประเทศที่ได้รับผลโดยตรงและทางอ้อม" },
  events: { th: "เหตุการณ์", about: "เหตุการณ์ระดับรัฐ หลายประเทศ ทุกประเทศ และผลสรุป" },
  economy: { th: "เศรษฐกิจโลก", about: "รายงานเศรษฐกิจรายไตรมาสอนิจิน (ทุก 12 ชั่วโมงจริง) การเปลี่ยนเครดิตเรตติ้ง และข้อตกลงเงินกู้ระหว่างประเทศ" },
  treasury: { th: "รายงานเงินในคลัง", about: "รายงานการคลังอัตโนมัติ: สรุปคลังทุกประเทศทุกไตรมาส (12 ชั่วโมงจริง) และรายงานละเอียดรายประเทศทุกปีงบประมาณ (4 ไตรมาส = 2 วันจริง) · ถ้าไม่ตั้งช่องนี้จะส่งไปช่องเศรษฐกิจโลก" },
  commerce: { th: "ตลาดการค้าโลก", about: "สินค้าและข้อเสนอการค้าระหว่างประเทศที่เปิดเผย (สินค้าลับจะไม่ถูกประกาศในช่องนี้) · รายการใหม่ ดีลที่ส่งมอบแล้ว และสรุปตลาดรายวัน" },
  promo:  { th: "โปรโมชั่นการค้า", about: "สินค้าลดราคา/โปรโมชั่นและข้อเสนอพิเศษจากตลาดการค้าโลก (เฉพาะรายการที่ไม่ลับเท่านั้น)" },
  gold:   { th: "ทองคำ", about: "ราคาทองคำตลาดโลกและแนวโน้ม" },
  log:    { th: "บันทึกระบบ (log)", about: "บันทึกการทำงานทุกอย่างของบอทแบบเดียวกับ log บน Render (ควรตั้งเป็นช่องที่เห็นเฉพาะผู้ดูแลระบบ)" },
  tickets: { th: "แผงเปิด Ticket", about: "ช่องข้อความสำหรับแสดงปุ่มเปิด Ticket 2 ประเภท" },
  ticket_category: { th: "หมวดหมู่ Ticket", about: "หมวดหมู่ Discord ที่ใช้เก็บห้อง Ticket ส่วนตัว (ตั้งสิทธิ์ทีมงานที่หมวดหมู่นี้)" },
  ticket_ping_role: { th: "Role ที่ถูกแท็กใน Ticket", about: "Role ที่จะถูกแท็กเมื่อมีการเปิด Ticket (ไม่ตั้งก็ได้)" },
  ticket_ping_user: { th: "ผู้ใช้ที่ถูกแท็กใน Ticket", about: "ผู้ใช้ที่จะถูกแท็กเมื่อมีการเปิด Ticket (ไม่ตั้งก็ได้)" },
  ticket_access_role: { th: "Role ที่เข้า Ticket ได้", about: "Role เพิ่มเติมที่มองเห็นและตอบในทุก Ticket ได้ (ไม่ตั้งก็ได้)" },
  ticket_access_user: { th: "ผู้ใช้ที่เข้า Ticket ได้", about: "ผู้ใช้เพิ่มเติมที่มองเห็นและตอบในทุก Ticket ได้ (ไม่ตั้งก็ได้)" },
  ...docs.DOC_TOPICS,          // guide · commands · rules · faq (ช่องเอกสาร: บอทโพสต์และแก้ไขข้อความให้ตรงกับระบบเสมอ)
  ...registries.REGISTRY_TOPICS, // ทะเบียนคำร้อง/ข้อเสนอ, สหภาพ/สมาชิก และสกุลเงินทั้งหมด
};
const LEGACY_TOPICS = new Set(["market", "events"]);        // หัวข้อที่ระบบเดิม (/announce) เคยรับ

export const channelOf = async topic => (await getMeta("ch:" + topic)) || null;
async function anyTopicConfigured() { return (await q("select 1 as x from meta where k like 'ch:%' and v is not null and v!='' limit 1")).length > 0; }

async function send(chId, payload) {
  const ch = await ctx.bot.channels.fetch(chId);
  return ch.send({ ...payload, allowedMentions: payload.allowedMentions || { parse: [] } });
}

// ส่งข้อความตามหัวข้อ คืน true เมื่อส่งสำเร็จ
export async function post(topic, payload) {
  try {
    const id = await channelOf(topic);
    if (id) { await send(id, payload); return true; }
    if (LEGACY_TOPICS.has(topic)) return await announce(payload);
  } catch (e) { console.error(`feed.post(${topic}):`, e.message); }
  return false;
}

// ================= กระดานอัตราแลกเปลี่ยน (แก้ไขสด) =================
const KIND_TH = { rp: "สกุลเงินโลกโรลเพลย์", union: "สกุลเงินรวม", real: "สกุลเงินจริง", gold: "ทองคำ" };
let boardTimer = null, boardBusy = false, boardAgain = false;

// ค่าเมื่อ 24 ชั่วโมงก่อนเปลี่ยนช้า จึงแคชไว้ 10 นาที (เดิมค้นประวัติทุกสกุลทุกครั้งที่วาดกระดาน ซึ่งเป็นตัวกินโควตาอ่าน D1 หลัก)
let d1Cache = { t: 0, m: new Map() };
async function boardData() {
  const cs = await q("select c.code,c.name,c.country,coalesce(c.kind,'rp') as kind,c.rate,c.locked from currencies c where c.code!='USD' order by c.code");
  if (d1Cache.t < Date.now()) {
    const rows = await q(`select c.code,
      coalesce((select h.rate from rate_history h where h.code=c.code and h.created_at<=datetime('now','-1 day') order by h.id desc limit 1),
               (select h.rate from rate_history h where h.code=c.code order by h.id asc limit 1)) as d1 from currencies c where c.code!='USD'`);
    d1Cache = { t: Date.now() + 600000, m: new Map(rows.map(r => [r.code, r.d1])) };
  }
  for (const c of cs) c.d1 = d1Cache.m.get(c.code) ?? c.rate;
  const pend = await phases.pendingMap();
  return { cs, pend };
}
function lineOfRate(c, pend) {
  const p = c.d1 > 0 ? pct(c.rate, c.d1) : 0, ph = pend.get(c.code);
  const arrow = c.rate <= 0 ? "x" : p > 0.005 ? "▲" : p < -0.005 ? "▼" : "■";
  const val = c.rate > 0 ? `${fmt(c.rate)}` : "สูญเสียมูลค่า";
  return `${arrow} ${c.code.padEnd(4)} ${val.padStart(12)}  ${c.rate > 0 ? sgn(p).padStart(8) : "".padStart(8)}${ph ? `  ⏳${ph.total - ph.left + 1}/${ph.total}` : ""}${c.locked && c.kind === "rp" ? "  (ล็อก)" : ""}${c.country ? `  ${String(c.country).slice(0, 16)}` : ""}`;
}
async function buildBoard() {
  const { cs, pend } = await boardData();
  const msgs = [];
  for (const kind of ["rp", "union", "real", "gold"]) {
    const list = cs.filter(c => c.kind === kind);
    if (!list.length) continue;
    for (let k = 0; k < list.length; k += 30) {
      const part = list.slice(k, k + 30), last = k + 30 >= list.length;
      const e = new EmbedBuilder().setColor(COL.blue)
        .setTitle(`${KIND_TH[kind]}${list.length > 30 ? ` (${k / 30 + 1}/${Math.ceil(list.length / 30)})` : ""}`)
        .setDescription("```\n" + part.map(c => lineOfRate(c, pend)).join("\n") + "\n```");
      if (last) e.setFooter({ text: "AWB · ราคาต่อ 1 หน่วย เป็น USD · % = เทียบ 24 ชั่วโมงก่อน · ⏳ = กำลังทยอยปรับเป็นเฟส" }).setTimestamp();
      msgs.push({ embeds: [e] });
    }
  }
  if (!msgs.length) msgs.push({ embeds: [new EmbedBuilder().setColor(COL.gray).setTitle("กระดานอัตราแลกเปลี่ยน").setDescription("ยังไม่มีสกุลเงินในระบบ")] });
  return msgs;
}
async function renderBoard() {
  const id = await channelOf("rates");
  if (!id) return { skipped: true };
  const ch = await ctx.bot.channels.fetch(id), msgs = await buildBoard();
  let ids = []; try { ids = JSON.parse((await getMeta("board:rates")) || "[]"); } catch { ids = []; }
  const out = [];
  for (let k = 0; k < msgs.length; k++) {
    let m = null;
    if (ids[k]) { try { m = await (await ch.messages.fetch(ids[k])).edit({ ...msgs[k], content: null }); } catch { m = null; } }
    if (!m) m = await ch.send({ ...msgs[k], allowedMentions: { parse: [] } });
    out.push(m.id);
  }
  for (const extra of ids.slice(msgs.length)) { try { await (await ch.messages.fetch(extra)).delete(); } catch { /* ignore */ } }
  await setMeta("board:rates", JSON.stringify(out));
  return { n: out.length };
}
// เรียกได้บ่อย: รวมการเรียกที่ติดกันให้เหลือการแก้ไขครั้งเดียว (ไม่เกินราวหนึ่งครั้งต่อ 45 วินาที)
export function refreshBoard(now = false) {
  if (boardBusy) { boardAgain = true; return; }
  if (boardTimer && !now) return;
  clearTimeout(boardTimer);
  boardTimer = setTimeout(async () => {
    boardTimer = null; boardBusy = true;
    try { await renderBoard(); } catch (e) { console.error("rates board:", e.message); }
    boardBusy = false;
    if (boardAgain) { boardAgain = false; refreshBoard(); }
  }, now ? 0 : liteMode() ? 180000 : 45000);
}
export const refreshBoardNow = async () => { boardBusy = true; try { return await renderBoard(); } finally { boardBusy = false; } };

// ================= ภาพรวมตลาด (ตัวเลขล้วน) =================
export async function marketEmbed(r, title) {
  const ch = r.changes.map(x => ({ ...x, p: x.n === 0 ? -100 : pct(x.n, x.o) }));
  const TH = RULES.valuation.reportMinPct;
  const up = ch.filter(x => x.p > TH), dn = ch.filter(x => x.p < -TH && x.n > 0), zero = ch.filter(x => x.n === 0), flat = ch.length - up.length - dn.length - zero.length;
  const avg = ch.length ? ch.reduce((a, b) => a + Math.max(b.p, -100), 0) / ch.length : 0;
  const pend = await phases.pendingMap();
  const tot = await q("select coalesce(kind,'rp') as kind,count(*) as n from currencies where code!='USD' group by 1");
  const quiet = !(r.issues || []).length && !up.length && !dn.length && !zero.length;
  const e = new EmbedBuilder().setColor(quiet ? COL.gray : avg >= 0 ? COL.up : COL.down).setTitle(`ภาพรวมตลาดสกุลเงิน · ${title}`)
    .setDescription((quiet ? `วิเคราะห์รอบที่ **${r.run.id}** เรียบร้อยแล้ว ประเมิน **${r.n}** สกุลเงิน\nไม่พบเหตุการณ์ใหม่ในรอบนี้ อัตราแลกเปลี่ยนทรงตัว` : `รอบวิเคราะห์ที่ **${r.run.id}** · ประเมิน **${r.n}** สกุลเงิน\nแข็งค่า **${up.length}** · อ่อนค่า **${dn.length}** · ทรงตัว **${flat}** · สูญเสียมูลค่า **${zero.length}**\nเปลี่ยนแปลงเฉลี่ยตามเป้าหมายของรอบ **${sgn(avg)}**`) + (r.coverage ? `\nสกุลเงิน RP: วิเคราะห์ ${r.coverage.eligible}/${r.coverage.total} · ล็อก ${r.coverage.locked} · มูลค่าเป็นศูนย์ ${r.coverage.zero}\nสกุลเงินรวม: วิเคราะห์ ${r.coverage.unionEligible}/${r.coverage.unionTotal} · ล็อก ${r.coverage.unionLocked} · มูลค่าเป็นศูนย์ ${r.coverage.unionZero} · ทองคำ ${r.coverage.goldTotal} (แยกคำนวณ)` : ""));
  const line = x => `**${x.code}** ${sgn(x.p)} → เป้าหมาย ${x.n > 0 ? fmt(x.n) + " USD" : "0"}${pend.get(x.code) ? ` · กำลังปรับ ${pend.get(x.code).total - pend.get(x.code).left}/${pend.get(x.code).total} เฟส` : ""}`;
  const gain = [...up].sort((a, b) => b.p - a.p).slice(0, 5), lose = [...dn, ...zero].sort((a, b) => a.p - b.p).slice(0, 5);
  if (gain.length) e.addFields({ name: "แข็งค่าสูงสุด", value: gain.map(line).join("\n").slice(0, 1000) });
  if (lose.length) e.addFields({ name: "อ่อนค่าสูงสุด", value: lose.map(line).join("\n").slice(0, 1000) });
  e.addFields({ name: "เฟสที่กำลังทยอยปรับ", value: pend.size ? `${pend.size} สกุลเงิน (ค่าจะขยับต่อเนื่องภายในไม่กี่ชั่วโมง ดูสดได้ที่กระดานอัตรา)` : "ไม่มี", inline: true },
    { name: "สกุลเงินในระบบ", value: tot.map(t => `${KIND_TH[t.kind] || t.kind} ${t.n}`).join("\n").slice(0, 300), inline: true });
  const linked = (r.impactLinks || []).filter(x => x.currencies?.length).slice(0, 5).map(x => {
    const codes = x.currencies.slice(0, 6).map(c => c.status === "evaluated" ? `${c.code} ${sgn(c.change_pct)}` : `${c.code} (${c.status === "locked" ? "ล็อก" : c.status === "zero" ? "ศูนย์" : c.status === "not_found" ? "ไม่พบ" : "ไม่ได้ประเมิน"})`);
    return `• ${String(x.headline).slice(0, 75)}\n  ${codes.join(" · ")}`;
  });
  if (linked.length) e.addFields({ name: "ผลกระทบจากข่าวที่เชื่อมกับค่าเงิน", value: linked.join("\n").slice(0, 1000) });
  const top = [...ch].sort((a, b) => Math.abs(b.p) - Math.abs(a.p)).filter(x => Math.abs(x.p) > RULES.valuation.reportMinPct).slice(0, 12);
  if (top.length) e.setImage(barURL(top.map(x => x.code), top.map(x => +Math.max(x.p, -100).toFixed(2))));
  e.setFooter({ text: `AWB · ตรวจสอบละเอียดด้วย /audit run id:${r.run.id}` }).setTimestamp();
  return e;
}

// ================= ข่าวสถานการณ์โลก =================
const KIND_NEWS = { coup: "รัฐประหาร", war: "สงคราม", sanction: "คว่ำบาตร", trade: "การค้า", policy: "นโยบาย", crisis: "วิกฤต", disaster: "ภัยพิบัติ", finance: "การเงิน", politics: "การเมือง", other: "อื่นๆ" };
const DIR_TH = { positive: "เป็นบวกต่อค่าเงิน", negative: "เป็นลบต่อค่าเงิน", neutral: "ทิศทางไม่ชัดเจน" };
function impactLine(r, issue) {
  const row = (r.impactLinks || []).find(x => Number(x.i) === Number(issue.i));
  if (!row?.currencies?.length) return "";
  const statusText = { locked: "ไม่ปรับ (ล็อก)", zero: "ไม่ปรับ (มูลค่าเป็นศูนย์)", not_rp: "ไม่ใช่สกุลเงิน RP/สหภาพ", not_found: "ไม่พบในระบบ", not_evaluated: "ยังไม่มีผลประเมินในรอบนี้" };
  return row.currencies.map(x => {
    const rel = x.link === "direct" ? "ตรง" : "อ้อม";
    let result = x.status === "evaluated" && Number.isFinite(x.change_pct) ? `สุทธิ ${sgn(x.change_pct)} · เป้าหมาย ${fmt(x.target_rate)} USD` : (statusText[x.status] || "ไม่ทราบสถานะ");
    if (x.status === "evaluated" && issue.direction === "positive" && Number(x.change_pct) <= 0.05) result += " · ข่าวบวกถูกปัจจัยอื่นหักล้าง";
    if (x.status === "evaluated" && issue.direction === "negative" && Number(x.change_pct) >= -0.05) result += " · ข่าวลบถูกปัจจัยอื่นหักล้าง";
    return `${x.code} ${result} (${rel})`;
  }).join(" · ").slice(0, 700);
}
export function newsEmbed(r, title) {
  const issues = (r.issues || []).filter(x => x.headline);
  if (!issues.length && !(r.world && r.world.trim())) return null;                       // ไม่มีข่าวจริง = ไม่โพสต์
  const e = new EmbedBuilder().setColor(COL.blue).setTitle(`ข่าวสถานการณ์โลก · ${title}`).setTimestamp().setFooter({ text: "AWB · สกัดจากข้อความโรลเพลย์ที่ระบบอ่านในรอบนี้" });
  if (r.world) e.setDescription(String(r.world).slice(0, 1500));
  // Discord จำกัดข้อความรวมต่อ Embed ไว้ที่ 6,000 ตัวอักษร: กันกรณีข่าวหลายประเด็นทำให้โพสต์ล้มเหลวทั้งชุด
  let budget = Math.max(0, 5100 - String(r.world || "").slice(0, 1500).length);
  let shown = 0;
  for (const x of issues.slice(0, 8)) {
    const direct = [...new Set((x.affected || []).map(v => String(v).toUpperCase()))].slice(0, 8).join(", ");
    const indirect = [...new Set((x.related || []).map(v => String(v).toUpperCase()))].slice(0, 8).join(", ");
    const movement = impactLine(r, x);
    const name = `${KIND_NEWS[x.kind] || "ประเด็น"} · ${String(x.headline).slice(0, 80)}`.slice(0, 250);
    const fullValue = `${String(x.detail || "").slice(0, 300)}\nผู้ให้ข้อมูล: ${SRC_TH[x.src] || x.src || "-"}${x.by ? ` (${String(x.by).slice(0, 30)})` : ""}${direct ? `\nผลโดยตรง: ${direct}` : ""}${indirect ? `\nผลทางอ้อม: ${indirect}` : ""}${DIR_TH[x.direction] ? `\nแนวโน้มข่าว: ${DIR_TH[x.direction]}` : ""}${movement ? `\nผลสุทธิของค่าเงินในรอบนี้: ${movement}` : ""}`;
    const available = Math.min(1000, budget - name.length - 20);
    if (available < 80) break;
    const value = fullValue.length > available ? fullValue.slice(0, available - 1) + "…" : fullValue;
    e.addFields({ name, value });
    budget -= name.length + value.length + 20; shown++;
  }
  if (issues.length > shown && budget > 100) {
    const rest = issues.slice(shown).map(x => String(x.headline).slice(0, 50)).join(" · ").slice(0, Math.min(900, budget - 30));
    if (rest) e.addFields({ name: `ประเด็นอื่น (${issues.length - shown})`, value: rest });
  }
  return e;
}

// ================= สรุปสถานการณ์โลก (ใช้ประเด็นชุดเดียวกับ /news) =================
export function worldEmbed(r, title) {
  const issues = (r.issues || []).filter(x => x && x.headline);
  if (!issues.length && !(r.world && String(r.world).trim())) return null;
  const e = new EmbedBuilder().setColor(COL.blue).setTitle(`สรุปสถานการณ์โลก · ${title}`)
    .setDescription(String(r.world || "รอบนี้ยังไม่มีประเด็นใหม่ที่ผ่านการตรวจสอบ").slice(0, 1800))
    .setFooter({ text: "AWB · สรุปจากประเด็นข่าวชุดเดียวกับช่องข่าว" }).setTimestamp();
  const groups = [
    ["positive", "แนวโน้มบวก"],
    ["negative", "แนวโน้มลบ"],
    ["neutral", "ทิศทางไม่ชัดเจน"],
  ];
  for (const [direction, label] of groups) {
    const list = issues.filter(x => (x.direction || "neutral") === direction).slice(0, 6);
    if (!list.length) continue;
    e.addFields({ name: `${label} (${issues.filter(x => (x.direction || "neutral") === direction).length})`,
      value: list.map(x => {
        const codes = [...new Set([...(x.affected || []), ...(x.related || [])].map(v => String(v).toUpperCase()))].slice(0, 6);
        return `• **${String(x.headline).slice(0, 100)}**${codes.length ? ` · ${codes.join(", ")}` : ""}`;
      }).join("\n").slice(0, 1000) });
  }
  return e;
}

// ================= ทองคำ =================
export async function goldEmbed() {
  const [g] = await q("select rate from currencies where code='XAU'");
  if (!(g?.rate > 0)) return null;
  const hs = await histPts("XAU", 40), pts = hs.map(h => h.rate);
  const [d1] = await q("select rate from rate_history where code='XAU' and created_at<=datetime('now','-1 day') order by id desc limit 1");
  const p = d1?.rate > 0 ? pct(g.rate, d1.rate) : 0, st = await stressIndex().catch(() => null);
  return new EmbedBuilder().setColor(p >= 0 ? COL.gold : COL.down).setTitle("ราคาทองคำตลาดโลก")
    .setDescription(`# ${fmt(g.rate)} USD / ทรอยออนซ์\n${dir(p)} ${sgn(p)} ใน 24 ชั่วโมง${st != null ? `\nดัชนีความตึงเครียดของโลก **${(st * 100).toFixed(0)}/100** (ใช้กำหนดส่วนต่างราคาทองท้องถิ่น)` : ""}\nราคาในสกุลเงินอื่นดูด้วย /gold price`)
    .setImage(lineURL(pts.length ? pts : [g.rate], p >= 0)).setFooter(foot()).setTimestamp();
}

// ================= หลังจบรอบวิเคราะห์: โพสต์ตามหัวข้อ =================
// legacyEmbed = รายงานรวมแบบเดิม ใช้เมื่อยังไม่ได้ตั้งช่องหัวข้อใดเลย (ระบบเดิม /announce)
export async function afterRun(r, title, legacyEmbed) {
  const sent = [];
  if (!(await anyTopicConfigured())) {
    if (legacyEmbed) await announce({ embeds: [legacyEmbed] });
    return sent;
  }
  const publish = async (topic, build) => {
    try {
      if (!(await channelOf(topic))) return;
      const payload = await build();
      if (payload && await post(topic, payload)) sent.push(topic);
    } catch (e) { console.error(`feed.afterRun(${topic}):`, e.message); }
  };
  await publish("market", async () => ({ embeds: [await marketEmbed(r, title)] }));
  await publish("news", async () => { const n = newsEmbed(r, title); return n ? { embeds: [n] } : null; });
  await publish("world", async () => { const w = worldEmbed(r, title); return w ? { embeds: [w] } : null; });
  await publish("gold", async () => { const g = await goldEmbed(); return g ? { embeds: [g] } : null; });
  try {
    if (await channelOf("rates")) {
      const result = await refreshBoardNow();
      if (!result?.err) sent.push("rates");
      else console.error("feed.afterRun(rates):", result.err);
    }
  } catch (e) { console.error("feed.afterRun(rates):", e.message); }
  return sent;
}

// ================= คำสั่ง /autochannel =================
const topicChoices = Object.entries(TOPICS).map(([v, t]) => ({ name: `${v} · ${t.th}`, value: v }));
export const commands = [
  new SlashCommandBuilder().setName("autochannel").setDescription("ตั้งค่าช่องอัตโนมัติแยกตามหัวข้อ (ผู้ดูแลระบบ)").setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand(s => s.setName("set").setDescription("กำหนดช่องของหัวข้อ").addStringOption(o => o.setName("topic").setDescription("หัวข้อ").setRequired(true).addChoices(...topicChoices))
      .addChannelOption(o => o.setName("channel").setDescription("ช่องหรือหมวดหมู่ที่จะใช้ (ใช้กับหัวข้อช่อง)").addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildCategory))
      .addRoleOption(o => o.setName("role").setDescription("Role ที่จะกำหนด (ใช้กับหัวข้อ Ticket แบบ Role)"))
      .addUserOption(o => o.setName("user").setDescription("ผู้ใช้ที่จะกำหนด (ใช้กับหัวข้อ Ticket แบบผู้ใช้)")) )
    .addSubcommand(s => s.setName("clear").setDescription("ยกเลิกช่องของหัวข้อ").addStringOption(o => o.setName("topic").setDescription("หัวข้อ").setRequired(true).addChoices(...topicChoices)))
    .addSubcommand(s => s.setName("list").setDescription("แสดงช่องที่ตั้งไว้ทั้งหมด"))
    .addSubcommand(s => s.setName("refresh").setDescription("อัปเดตกระดาน เอกสาร และทะเบียนอัตโนมัติทั้งหมดทันที")),
  new SlashCommandBuilder().setName("currencies").setDescription("ดูรายชื่อสกุลเงินทั้งหมดพร้อมประเทศ")
    .addStringOption(o => o.setName("search").setDescription("ค้นหาจากรหัส ชื่อสกุลเงิน หรือประเทศ (เว้นว่าง = ทั้งหมด)").setMaxLength(40))
    .addIntegerOption(o => o.setName("page").setDescription("หน้าที่ (หน้าละ 25 สกุล)").setMinValue(1)),
];

export async function handle(i, say) {
  if (i.commandName === "currencies") {
    const s = (i.options.getString("search") || "").trim().toLowerCase(), page = i.options.getInteger("page") || 1;
    let rs = await q("select code,name,country,coalesce(kind,'rp') as kind,rate,locked from currencies where code!='USD' order by country,code");
    if (s) rs = rs.filter(c => [c.code, c.name, c.country].some(v => String(v || "").toLowerCase().includes(s)));
    if (!rs.length) return say("ไม่พบสกุลเงินที่ตรงกับคำค้นหา");
    const pages = Math.ceil(rs.length / 25), p = Math.min(page, pages), part = rs.slice((p - 1) * 25, p * 25);
    const e = new EmbedBuilder().setColor(COL.blue).setTitle(`สกุลเงินและประเทศ${s ? ` · ค้นหา "${s}"` : ""}`)
      .setDescription(part.map(c => `**${c.code}** · ${c.name || "-"} · ${c.country || "-"}${c.kind !== "rp" ? ` (${KIND_TH[c.kind] || c.kind})` : ""} · ${c.rate > 0 ? fmt(c.rate) + " USD" : "สูญเสียมูลค่า"}${c.locked ? " · ล็อก" : ""}`).join("\n").slice(0, 4000))
      .setFooter({ text: `หน้า ${p}/${pages} · ทั้งหมด ${rs.length} สกุล${pages > 1 ? " · ใส่ page เพื่อดูหน้าอื่น" : ""}` });
    return say({ embeds: [e] });
  }
  if (i.commandName !== "autochannel") return false;
  const sub = i.options.getSubcommand();
  if (sub === "list") {
    const rows = await Promise.all(Object.entries(TOPICS).map(async ([k, t]) => {
      const id = await channelOf(k);
      const isRole = k.endsWith("_role"), isUser = k.endsWith("_user");
      const display = !id ? "ยังไม่ได้ตั้ง" : isRole ? `<@&${id}>` : isUser ? `<@${id}>` : k === "ticket_category" ? `<#${id}> (หมวดหมู่)` : `<#${id}>`;
      return `**${k}** · ${t.th}: ${display}\n   ${t.about}`;
    }));
    const legacy = await getMeta("announce");
    return say(`${rows.join("\n")}\n\nช่องประกาศแบบเดิม (/announce): ${legacy ? `<#${legacy}>` : "ยังไม่ได้ตั้ง"}${legacy ? "\nช่องนี้รับเฉพาะ ภาพรวมตลาด และ เหตุการณ์ ของหัวข้อที่ยังไม่ได้ตั้งช่อง" : ""}`);
  }
  if (sub === "refresh") {
    const lines = [];
    if (await channelOf("rates")) { const r = await refreshBoardNow().catch(e => ({ err: e.message })); lines.push(r.err ? `กระดานอัตรา: ไม่สำเร็จ ${r.err}` : `กระดานอัตรา: อัปเดตแล้ว (${r.n} ข้อความ)`); }
    lines.push(...(await docs.syncAll(true)).map(l => `ช่องเอกสาร ${l}`));
    lines.push(...(await registries.syncAll()).map(l => `ทะเบียน ${l}`));
    return say(lines.length ? lines.join("\n") : "ยังไม่ได้ตั้งช่องอัตโนมัติ (ใช้ /autochannel set)");
  }
  const topic = i.options.getString("topic");
  if (sub === "clear") {
    if (topic === "tickets") await tickets.removePanel().catch(e => console.error("ticket.removePanel:", e.message));
    if (docs.DOC_TOPICS[topic]) await docs.removeDoc(topic).catch(e => console.error("docs.remove:", e.message));
    if (registries.REGISTRY_TOPICS[topic]) await registries.clearTopic(topic).catch(e => console.error("registry.clear:", e.message));
    await q("delete from meta where k=?", ["ch:" + topic]);
    if (topic === "rates") await q("delete from meta where k='board:rates'");
    return say(`ล้างการตั้งค่า${TOPICS[topic].th}เรียบร้อยแล้ว`);
  }
  if (["ticket_ping_role", "ticket_ping_user", "ticket_access_role", "ticket_access_user"].includes(topic)) {
    const isRole = topic.endsWith("_role");
    const role = i.options.getRole("role");
    const user = i.options.getUser("user");
    const selectedId = isRole ? role?.id : user?.id;
    if (!selectedId) return say(isRole ? "กรุณาเลือก Role ในช่อง role" : "กรุณาเลือกผู้ใช้ในช่อง user");
    await setMeta("ch:" + topic, selectedId);
    const action = topic.startsWith("ticket_ping") ? "จะถูกแท็กเมื่อเปิด Ticket" : "จะได้รับสิทธิ์เข้าถึงทุกห้อง Ticket";
    return say(`ตั้งค่า ${TOPICS[topic].th} เป็น ${isRole ? `<@&${selectedId}>` : `<@${selectedId}>`} แล้ว · ${action}`);
  }
  const selected = i.options.getChannel("channel");
  if (!selected) return say("กรุณาเลือก channel สำหรับหัวข้อนี้");
  const ch = await i.guild.channels.fetch(selected.id).catch(() => null);
  if (!ch) return say("ไม่พบช่องหรือหมวดหมู่ที่เลือก กรุณาลองใหม่");
  if (topic === "ticket_category") {
    if (ch.type !== ChannelType.GuildCategory) return say("หัวข้อ ticket_category ต้องเลือกหมวดหมู่ Discord (Category) เท่านั้น");
    await setMeta("ch:" + topic, ch.id);
    return say(`กำหนดหมวดหมู่ Ticket เป็น **${ch.name}** เรียบร้อยแล้ว
ห้อง Ticket ใหม่จะถูกสร้างภายในหมวดหมู่นี้ โดยคัดลอกสิทธิ์ของ Role จากหมวดหมู่มาใช้ กรุณาตั้งสิทธิ์ทีมงานที่หมวดหมู่นี้ด้วย`);
  }
  if (![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(ch.type)) {
    return say(topic === "tickets" ? "หัวข้อ tickets ต้องเลือก Text Channel หรือ Announcement Channel สำหรับแสดงแผงปุ่ม" : "หัวข้อนี้ต้องเลือก Text Channel หรือ Announcement Channel เท่านั้น");
  }
  if (registries.REGISTRY_TOPICS[topic]) {
    try {
      const old = await channelOf(topic);
      if (old && old !== ch.id) await registries.clearTopic(topic);
      await setMeta("ch:" + topic, ch.id);
      const r = await registries.syncTopic(topic, { force: true });
      return say(`กำหนดช่อง${TOPICS[topic].th}เป็น <#${ch.id}> แล้ว · แสดง ${r.records || 0} รายการ\nบอทจะแก้ไขทะเบียนเดิมให้อัตโนมัติ ไม่สร้างข้อความซ้ำ`);
    } catch (e) {
      console.error(`registry.set(${topic}):`, e.message);
      return say(`ตั้งช่องทะเบียนไม่สำเร็จ: ${String(e.message).slice(0,160)} ตรวจสิทธิ์ View Channel, Send Messages, Embed Links และ Read Message History`);
    }
  }
  if (docs.DOC_TOPICS[topic]) {
    try {
      const old = await channelOf(topic);
      if (old && old !== ch.id) await docs.removeDoc(topic);                  // ย้ายช่อง: ลบข้อความเดิมของช่องเก่าก่อน
      await setMeta("ch:" + topic, ch.id);
      const r = await docs.syncDoc(topic, { force: true });
      return say(`กำหนดช่อง${TOPICS[topic].th}เป็น <#${ch.id}> เรียบร้อยแล้ว · โพสต์ ${r.n} ข้อความ\nบอทจะแก้ไขข้อความเหล่านี้ให้ตรงกับระบบเสมอ (ทุกครั้งที่บอทเริ่มทำงาน หรือเมื่อสั่ง /autochannel refresh) ไม่ต้องโพสต์ซ้ำ`);
    } catch (e) {
      await q("delete from meta where k=?", ["ch:" + topic]).catch(() => {});
      console.error(`docs.set(${topic}):`, e.message);
      return say(`ไม่สามารถโพสต์ใน <#${ch.id}> ได้ กรุณาให้บอทมีสิทธิ์ View Channel, Send Messages, Embed Links และ Read Message History ในช่องนี้ แล้วลองใหม่: ${String(e.message).slice(0, 160)}`);
    }
  }
  if (topic === "tickets") {
    try {
      await tickets.publishPanel(ch);
      await setMeta("ch:tickets", ch.id);
      return say(`กำหนดช่องแผง Ticket เป็น <#${ch.id}> และเผยแพร่ปุ่มเปิด Ticket เรียบร้อยแล้ว
ประเภท: **สอบถามและแจ้งปัญหา** และ **ข้อเสนอแนะ**
อย่าลืมใช้ /autochannel set หัวข้อ ticket_category เพื่อกำหนดหมวดหมู่สำหรับสร้างห้องส่วนตัว`);
    } catch (e) {
      console.error("ticket.publishPanel:", e.message);
      return say(`ไม่สามารถเผยแพร่แผง Ticket ใน <#${ch.id}> ได้ กรุณาตรวจสอบสิทธิ์ View Channel, Send Messages, Embed Links แล้วลองใหม่: ${String(e.message).slice(0, 160)}`);
    }
  }
  try {
    await ch.send({ embeds: [new EmbedBuilder().setColor(COL.blue).setTitle(`ช่อง${TOPICS[topic].th} พร้อมใช้งาน`).setDescription(TOPICS[topic].about).setFooter(foot())] });
  } catch { return say(`ไม่สามารถส่งข้อความในช่อง <#${ch.id}> ได้ กรุณาให้บอทมีสิทธิ์ View Channel, Send Messages, Embed Links (และ Read Message History สำหรับช่อง rates) เฉพาะช่องนี้ แล้วลองใหม่`); }
  await setMeta("ch:" + topic, ch.id);
  if (topic === "rates") { await q("delete from meta where k='board:rates'"); await refreshBoardNow().catch(e => console.error("board:", e.message)); }
  return say(`กำหนดช่อง${TOPICS[topic].th}เป็น <#${ch.id}> เรียบร้อยแล้ว${topic === "rates" ? " (สร้างกระดานอัตราแลกเปลี่ยนให้แล้ว)" : ""}`);
}

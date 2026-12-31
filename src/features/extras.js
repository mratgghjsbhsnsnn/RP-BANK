// คำสั่งเสริมเพื่อตอบสนองผู้ใช้ทุกมิติ
//   /top        อันดับสกุลเงินที่แข็งค่า/อ่อนค่าที่สุดตามช่วงเวลา
//   /history    ประวัติอัตราแลกเปลี่ยนของสกุลเงิน พร้อมสูงสุด ต่ำสุด และกราฟ
//   /compare    เปรียบเทียบหลายสกุลเงินในกราฟเดียว พร้อมความผันผวน
//   /watchlist  รายการโปรดส่วนตัว (เพิ่ม ลบ ดู)
//   /phases     ค่าเงินที่กำลังทยอยปรับเป็นเฟส และเวลาของเฟสถัดไป
//   /news       ข่าวและประเด็นที่ระบบใช้วิเคราะห์ในรอบล่าสุด
//   /status     สถานะระบบ (รอบวิเคราะห์ล่าสุด AI ที่ใช้ เฟสที่ค้าง ฯลฯ)
//   /dispute    ยื่นข้อสงสัยหรืออุทธรณ์ผลการเปลี่ยนแปลงอัตรา (ผู้ดูแลระบบตอบกลับได้)
//   /export     ส่งออกประวัติอัตราเป็นไฟล์ CSV
//   /whatif     จำลองมูลค่าถ้าค่าเงินเปลี่ยนตามร้อยละที่กำหนด
import { SlashCommandBuilder, EmbedBuilder, AttachmentBuilder } from "discord.js";
import { q, sq, dm, COL, foot, fmt, pct, sgn, dir, unix, barURL, lineURL, chartURL, ADMIN, TZN, SRC_TH, aiState, clamp, hasAdmin } from "../core/lib.js";
import * as phases from "./phases.js";
import { marketMood } from "../economy/drift.js";

const VERSION = "2.4.1";
const codeOpt = (req = true, d = "รหัสสกุลเงิน เช่น THB") => o => o.setName("code").setDescription(d).setRequired(req).setMaxLength(8);
const periodOpt = o => o.setName("period").setDescription("ช่วงเวลา").setRequired(true).addChoices({ name: "24 ชั่วโมง", value: "1" }, { name: "7 วัน", value: "7" }, { name: "30 วัน", value: "30" });
const allOpt = o => o.setName("all").setDescription("ดูตลอดกาล (ตั้งแต่เปิดสกุลเงิน) ใช้แทนจำนวนวัน");
const daysOpt = (d = "จำนวนวันย้อนหลัง", max = 90) => o => o.setName("days").setDescription(d).setMinValue(1).setMaxValue(max);

export const commands = [
  new SlashCommandBuilder().setName("top").setDescription("อันดับสกุลเงินที่แข็งค่าหรืออ่อนค่าที่สุด")
    .addStringOption(periodOpt)
    .addStringOption(o => o.setName("order").setDescription("เรียงตาม").addChoices({ name: "แข็งค่าที่สุด", value: "up" }, { name: "อ่อนค่าที่สุด", value: "down" })),
  new SlashCommandBuilder().setName("history").setDescription("ประวัติอัตราแลกเปลี่ยนของสกุลเงิน พร้อมสูงสุด ต่ำสุด และกราฟ")
    .addStringOption(codeOpt()).addIntegerOption(daysOpt("จำนวนวันย้อนหลัง (ค่าเริ่มต้น 7)")).addBooleanOption(allOpt),
  new SlashCommandBuilder().setName("compare").setDescription("เปรียบเทียบสกุลเงิน 2 ถึง 5 สกุลในกราฟเดียว")
    .addStringOption(o => o.setName("codes").setDescription("รหัสสกุลเงินคั่นด้วยเว้นวรรคหรือจุลภาค เช่น THB JPY EUR").setRequired(true).setMaxLength(60))
    .addIntegerOption(daysOpt("จำนวนวันย้อนหลัง (ค่าเริ่มต้น 7)", 60)).addBooleanOption(allOpt),
  new SlashCommandBuilder().setName("watchlist").setDescription("รายการสกุลเงินโปรดของท่าน")
    .addSubcommand(s => s.setName("add").setDescription("เพิ่มสกุลเงินในรายการ").addStringOption(codeOpt()))
    .addSubcommand(s => s.setName("remove").setDescription("นำสกุลเงินออกจากรายการ").addStringOption(codeOpt()))
    .addSubcommand(s => s.setName("show").setDescription("ดูรายการและอัตราปัจจุบัน")),
  new SlashCommandBuilder().setName("phases").setDescription("ดูค่าเงินที่กำลังทยอยปรับเป็นเฟส")
    .addStringOption(codeOpt(false, "รหัสสกุลเงิน (เว้นว่าง = ทั้งตลาด)")),
  new SlashCommandBuilder().setName("news").setDescription("ข่าวและประเด็นที่ระบบใช้วิเคราะห์ในรอบล่าสุด")
    .addIntegerOption(o => o.setName("run").setDescription("เลขรอบ (เว้นว่าง = รอบล่าสุดที่มีประเด็น)")),
  new SlashCommandBuilder().setName("status").setDescription("สถานะระบบ AWB: รอบวิเคราะห์ AI เฟส และเหตุการณ์"),
  new SlashCommandBuilder().setName("dispute").setDescription("ยื่นข้อสงสัยหรืออุทธรณ์ผลการเปลี่ยนแปลงอัตรา")
    .addSubcommand(s => s.setName("submit").setDescription("ยื่นข้อสงสัยหรืออุทธรณ์")
      .addStringOption(codeOpt()).addStringOption(o => o.setName("reason").setDescription("เหตุผลหรือข้อสงสัยของท่าน").setRequired(true).setMaxLength(900))
      .addIntegerOption(o => o.setName("run").setDescription("เลขรอบที่เกี่ยวข้อง (ถ้ามี)")))
    .addSubcommand(s => s.setName("mine").setDescription("ดูสถานะข้อสงสัยของท่าน"))
    .addSubcommand(s => s.setName("list").setDescription("รายการที่ยังไม่ได้ตอบ (ผู้ดูแลระบบ)"))
    .addSubcommand(s => s.setName("resolve").setDescription("ตอบกลับและปิดเรื่อง (ผู้ดูแลระบบ)")
      .addIntegerOption(o => o.setName("id").setDescription("เลขเรื่อง").setRequired(true))
      .addStringOption(o => o.setName("answer").setDescription("คำตอบถึงผู้ยื่น").setRequired(true).setMaxLength(1500))),
  new SlashCommandBuilder().setName("export").setDescription("ส่งออกประวัติอัตราแลกเปลี่ยนเป็นไฟล์ CSV")
    .addStringOption(codeOpt()).addIntegerOption(daysOpt("จำนวนวันย้อนหลัง (ค่าเริ่มต้น 30)", 365)).addBooleanOption(allOpt),
  new SlashCommandBuilder().setName("whatif").setDescription("จำลองมูลค่าที่ถืออยู่ ถ้าค่าเงินเปลี่ยนตามร้อยละที่กำหนด")
    .addStringOption(codeOpt()).addNumberOption(o => o.setName("amount").setDescription("จำนวนหน่วยที่ถือ").setRequired(true).setMinValue(0))
    .addNumberOption(o => o.setName("percent").setDescription("ร้อยละที่ค่าเงินเปลี่ยน เช่น -10 หรือ 5").setRequired(true).setMinValue(-100).setMaxValue(1000)),
];

const cur = async code => (await q("select code,name,country,coalesce(kind,'rp') as kind,rate,locked from currencies where code=?", [String(code).toUpperCase()]))[0];
const std = a => { if (a.length < 2) return 0; const m = a.reduce((s, x) => s + x, 0) / a.length; return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const rateAt = async (code, days) => (await q("select rate from rate_history where code=? and created_at<=datetime('now',?) order by id desc limit 1", [code, `-${days} day`]))[0]?.rate;
const firstRate = async code => (await q("select rate from rate_history where code=? order by id asc limit 1", [code]))[0]?.rate;
// ข้อมูลตลอดกาลแบบย่อเป็นไม่เกิน n จุด (จุดสุดท้ายของแต่ละช่วงเวลาเท่าๆ กัน) ใช้กับกราฟและตาราง
async function allTime(code, n = 90) {
  const [st] = await q("select min(created_at) as a, max(created_at) as b, count(*) as n, max(rate) as hi, min(rate) as lo from rate_history where code=?", [code]);
  if (!st || !st.n) return null;
  const t0 = new Date(st.a.replace(" ", "T") + "Z").getTime() / 1000, t1 = new Date(st.b.replace(" ", "T") + "Z").getTime() / 1000, step = Math.max(1, Math.ceil((t1 - t0) / n));
  const rows = await q("select h.rate, h.created_at from rate_history h join (select max(id) as id from rate_history where code=? group by cast((strftime('%s',created_at) - ?) / ? as int)) b on b.id=h.id order by h.id", [code, Math.floor(t0), step]);
  const [ath] = await q("select created_at from rate_history where code=? and rate=? order by id limit 1", [code, st.hi]), [atl] = await q("select created_at from rate_history where code=? and rate=? order by id limit 1", [code, st.lo]);
  return { rows, n: st.n, first: st.a, hi: st.hi, lo: st.lo, athAt: ath?.created_at, atlAt: atl?.created_at, spanDays: Math.max(1, Math.round((t1 - t0) / 86400)) };
}
const chg = (now, base) => (now > 0 ? (base > 0 ? pct(now, base) : 0) : -100);

export async function handle(i, say) {
  const n = i.commandName;
  if (!["top", "history", "compare", "watchlist", "phases", "news", "status", "dispute", "export", "whatif"].includes(n)) return false;

  // ---------- /top ----------
  if (n === "top") {
    const days = Number(i.options.getString("period")), order = i.options.getString("order") || "up";
    const rs = await q(`select c.code,c.country,c.rate,
      (select h.rate from rate_history h where h.code=c.code and h.created_at<=datetime('now','-${days} day') order by h.id desc limit 1) as past,
      (select h.rate from rate_history h where h.code=c.code order by h.id asc limit 1) as first
      from currencies c where c.code!='USD' and coalesce(c.kind,'rp')!='gold'`);
    if (!rs.length) return say("ยังไม่มีสกุลเงินในตลาด");
    const ms = rs.map(r => ({ ...r, p: chg(r.rate, r.past ?? r.first) })).sort((a, b) => (order === "up" ? b.p - a.p : a.p - b.p)).slice(0, 10);
    const label = days === 1 ? "24 ชั่วโมง" : `${days} วัน`;
    return say({ embeds: [new EmbedBuilder().setColor(order === "up" ? COL.up : COL.down).setTitle(`${order === "up" ? "แข็งค่า" : "อ่อนค่า"}ที่สุดใน ${label}`)
      .setDescription(ms.map((x, k) => `${k + 1}. **${x.code}** ${x.country || ""} · ${sgn(x.p)} · ${x.rate > 0 ? fmt(x.rate) + " USD" : "สูญเสียมูลค่า"}`).join("\n"))
      .setImage(barURL(ms.map(x => x.code), ms.map(x => +clamp(x.p, -100, 1000).toFixed(2)))).setFooter(foot()).setTimestamp()] });
  }

  // ---------- /history ----------
  if (n === "history") {
    const c = await cur(i.options.getString("code")); if (!c) return say("ไม่พบสกุลเงินที่ระบุในระบบ");
    const all = !!i.options.getBoolean("all"), days = i.options.getInteger("days") || 7;
    let hs, extra = null;
    if (all) { extra = await allTime(c.code, 90); if (!extra) return say(`ยังไม่มีประวัติของ ${c.code}`); hs = extra.rows; }
    else hs = await q("select rate,created_at from rate_history where code=? and created_at>=datetime('now',?) order by id", [c.code, `-${days} day`]);
    if (hs.length < 1) return say(`ยังไม่มีประวัติของ ${c.code} ในช่วง ${days} วันที่ผ่านมา`);
    const rates = hs.map(h => h.rate), hi = all ? extra.hi : Math.max(...rates), lo = all ? extra.lo : Math.min(...rates), p = chg(c.rate, rates[0]);
    let dl;
    if (all) { const k = Math.max(1, Math.floor(hs.length / 11)), pick = hs.filter((_, j) => j % k === 0 || j === hs.length - 1).slice(-12); dl = pick.map((h, j, arr) => `${h.created_at.slice(0, 10)}  ${fmt(h.rate).padStart(12)}  ${j ? sgn(chg(h.rate, arr[j - 1].rate)).padStart(8) : "".padStart(8)}`); }
    else { const byDay = new Map(); for (const h of hs) byDay.set(h.created_at.slice(0, 10), h.rate); dl = [...byDay].slice(-14).map(([d, r], k, arr) => `${d.slice(5)}  ${fmt(r).padStart(12)}  ${k ? sgn(chg(r, arr[k - 1][1])).padStart(8) : "".padStart(8)}`); }
    const pend = (await phases.pendingMap()).get(c.code), span = all ? `ตลอดกาล (${extra.spanDays} วัน)` : `${days} วัน`;
    const e = new EmbedBuilder().setColor(p >= 0 ? COL.up : COL.down).setTitle(`ประวัติอัตราแลกเปลี่ยน · ${c.code} · ${c.country || c.name}`)
      .setDescription(`ปัจจุบัน **${c.rate > 0 ? fmt(c.rate) + " USD" : "สูญเสียมูลค่า"}** · ${dir(p)} ${sgn(p)} ใน${all ? "ตลอดกาล" : ` ${days} วัน`}\n\`\`\`\nวันที่${all ? "       " : "   "}อัตรา(USD)   เปลี่ยน\n${dl.join("\n")}\n\`\`\``)
      .addFields({ name: all ? "สูงสุดตลอดกาล" : "สูงสุด", value: `${fmt(hi)}${all && extra.athAt ? `\n${extra.athAt.slice(0, 10)}` : ""}`, inline: true }, { name: all ? "ต่ำสุดตลอดกาล" : "ต่ำสุด", value: `${fmt(lo)}${all && extra.atlAt ? `\n${extra.atlAt.slice(0, 10)}` : ""}`, inline: true },
        { name: all ? "จำนวนบันทึกทั้งหมด" : "จำนวนครั้งที่เปลี่ยน", value: String(all ? extra.n : hs.length - 1), inline: true })
      .setImage(lineURL(rates.length > 80 ? rates.filter((_, k) => k % Math.ceil(rates.length / 80) === 0) : rates, p >= 0, 560, 240)).setFooter({ text: `ช่วงข้อมูล: ${span}` });
    if (all) e.addFields({ name: "เริ่มต้น", value: `${extra.first.slice(0, 10)} · ${fmt(rates[0])} USD → ปัจจุบัน ${sgn(p)}` });
    if (pend) e.addFields({ name: "กำลังทยอยปรับ", value: `เหลืออีก ${pend.left} เฟส เป้าหมายรวม ${sgn(pend.pct)}` });
    return say({ embeds: [e] });
  }

  // ---------- /compare ----------
  if (n === "compare") {
    const all = !!i.options.getBoolean("all"), days = i.options.getInteger("days") || 7;
    const codes = [...new Set(i.options.getString("codes").toUpperCase().split(/[\s,]+/).filter(Boolean))].slice(0, 5);
    if (codes.length < 2) return say("ระบุอย่างน้อย 2 สกุลเงิน เช่น THB JPY");
    const cs = []; for (const code of codes) { const c = await cur(code); if (!c) return say(`ไม่พบสกุลเงิน ${code} ในระบบ`); cs.push(c); }
    const colors = ["#1a73e8", "#d93025", "#188038", "#f9ab00", "#9334e6"], sets = [], lines = [];
    for (const [k, c] of cs.entries()) {
      const rs = all ? ((await allTime(c.code, 40))?.rows || []).map(r => r.rate) : (await q("select rate from rate_history where code=? and created_at>=datetime('now',?) order by id", [c.code, `-${days} day`])).map(r => r.rate);
      const base = rs.find(x => x > 0) || 1, norm = rs.map(x => +(x / base * 100).toFixed(2));
      const step = Math.max(1, Math.ceil(norm.length / 40)), pts = norm.filter((_, j) => j % step === 0 || j === norm.length - 1);
      sets.push({ label: c.code, data: pts, borderColor: colors[k], borderWidth: 4, pointRadius: 0, fill: false, tension: 0 });
      const steps = rs.slice(1).map((x, j) => chg(x, rs[j])), r1 = await rateAt(c.code, 1), r7 = await rateAt(c.code, 7), r30 = await rateAt(c.code, 30);
      lines.push(`${c.code.padEnd(4)} ${fmt(c.rate).padStart(11)}  ${sgn(chg(c.rate, r1 ?? rs[0] ?? 0)).padStart(8)} ${sgn(chg(c.rate, r7 ?? await firstRate(c.code))).padStart(8)} ${sgn(chg(c.rate, r30 ?? await firstRate(c.code))).padStart(8)}  ${std(steps).toFixed(2).padStart(5)}%`);
    }
    const maxLen = Math.max(...sets.map(s => s.data.length));
    const img = chartURL({ type: "line", data: { labels: Array.from({ length: maxLen }, () => ""), datasets: sets }, options: { plugins: { legend: { labels: { font: { size: 18 } } }, title: { display: true, text: `เทียบเท่ากับ 100 ณ จุดเริ่มต้น (${all ? "ตลอดกาล" : days + " วัน"})`, font: { size: 16 } } }, scales: { x: { display: false } } } }, 640, 320);
    return say({ embeds: [new EmbedBuilder().setColor(COL.blue).setTitle(`เปรียบเทียบสกุลเงิน · ${codes.join(" · ")}`)
      .setDescription(`\`\`\`\nสกุล      อัตรา(USD)     24ชม.      7วัน     30วัน  ผันผวน\n${lines.join("\n")}\n\`\`\`ผันผวน = ส่วนเบี่ยงเบนมาตรฐานของการเปลี่ยนแปลงแต่ละครั้งในช่วงที่เลือก`).setImage(img).setFooter(foot())] });
  }

  // ---------- /watchlist ----------
  if (n === "watchlist") {
    const sub = i.options.getSubcommand(), uid = i.user.id;
    if (sub === "add" || sub === "remove") {
      const c = await cur(i.options.getString("code")); if (!c) return say("ไม่พบสกุลเงินที่ระบุในระบบ");
      if (sub === "remove") { await q("delete from user_watch where user_id=? and code=?", [uid, c.code]); return say(`นำ ${c.code} ออกจากรายการโปรดแล้ว`); }
      const [k] = await q("select count(*) as n from user_watch where user_id=?", [uid]);
      if (k.n >= 25) return say("รายการโปรดเต็มแล้ว (สูงสุด 25 สกุล) กรุณานำบางสกุลออกก่อน");
      await q("insert or ignore into user_watch (user_id,code) values (?,?)", [uid, c.code]);
      return say(`เพิ่ม ${c.code} (${c.country || c.name}) ในรายการโปรดแล้ว ดูได้ด้วย /watchlist show`);
    }
    const rs = await q("select w.code,c.country,c.rate,(select h.rate from rate_history h where h.code=c.code and h.created_at<=datetime('now','-1 day') order by h.id desc limit 1) as d1 from user_watch w join currencies c on c.code=w.code where w.user_id=? order by w.code", [uid]);
    if (!rs.length) return say("ยังไม่มีสกุลเงินในรายการโปรด เพิ่มได้ด้วย /watchlist add");
    const pend = await phases.pendingMap();
    return say({ embeds: [new EmbedBuilder().setColor(COL.blue).setTitle("รายการสกุลเงินโปรดของท่าน")
      .setDescription(rs.map(r => `**${r.code}** ${r.country || ""} · ${r.rate > 0 ? fmt(r.rate) + " USD" : "สูญเสียมูลค่า"} · ${d1txt(r)}${pend.get(r.code) ? ` · กำลังปรับ ${pend.get(r.code).left} เฟสที่เหลือ` : ""}`).join("\n"))
      .setFooter({ text: "เปลี่ยนแปลงเทียบ 24 ชั่วโมงก่อน · ตั้งแจ้งเตือนราคาได้ด้วย /alert" })] });
  }

  // ---------- /phases ----------
  if (n === "phases") {
    const code = i.options.getString("code")?.toUpperCase(), map = await phases.pendingMap();
    const names = Object.fromEntries((await q("select code,country from currencies")).map(r => [r.code, r.country]));
    let list = [...map].filter(([c]) => !code || c === code);
    if (!list.length) return say(code ? `${code} ไม่มีเฟสที่ค้างอยู่ (ค่าเงินถึงเป้าหมายแล้ว)` : "ขณะนี้ไม่มีค่าเงินที่กำลังทยอยปรับ");
    list = list.sort((a, b) => Math.abs(b[1].pct) - Math.abs(a[1].pct)).slice(0, 25);
    return say({ embeds: [new EmbedBuilder().setColor(COL.blue).setTitle(`ค่าเงินที่กำลังทยอยปรับ (${map.size} สกุล)`)
      .setDescription(list.map(([c, o]) => `**${c}** ${names[c] || ""} · เหลือ ${o.left}/${o.total} เฟส · เป้าหมายที่เหลือ ${sgn(o.pct)} · เฟสถัดไป <t:${unix(o.next_due)}:R>`).join("\n"))
      .setFooter({ text: "เฟสแต่ละเฟสมีผลทีละขั้น ค่าเงินจึงไม่กระโดดทีเดียว · ดูเหตุผลด้วย /audit why" })] });
  }

  // ---------- /news ----------
  if (n === "news") {
    const rid = i.options.getInteger("run");
    const [r] = rid ? await q("select id,key,world,issues,finished_at,started_at from analysis_runs where id=?", [rid])
      : await q("select id,key,world,issues,finished_at,started_at from analysis_runs where issues is not null and issues not in ('[]','') order by id desc limit 1");
    if (!r) return say("ยังไม่มีข่าวหรือประเด็นที่ระบบบันทึกไว้");
    let iss = []; try { iss = JSON.parse(r.issues || "[]"); } catch { iss = []; }
    const e = new EmbedBuilder().setColor(COL.blue).setTitle(`ข่าวและประเด็นของรอบที่ ${r.id}`).setDescription(`รอบ ${r.key} · <t:${unix(r.finished_at || r.started_at)}:f>${r.world ? `\n\n${String(r.world).slice(0, 1200)}` : ""}`).setFooter(foot());
    if (!iss.length) e.addFields({ name: "ประเด็น", value: "รอบนี้ไม่มีประเด็นใหม่" });
    for (const s of iss.slice(0, 8)) e.addFields({ name: `${s.i ? `ประเด็นที่ ${s.i} · ` : ""}${String(s.headline || "-").slice(0, 100)}`.slice(0, 250),
      value: `${String(s.detail || "").slice(0, 380)}\nผู้ให้ข้อมูล: ${SRC_TH[s.src] || s.src || "-"}${s.by ? ` (${String(s.by).slice(0, 30)})` : ""} · ความน่าเชื่อถือ ${s.credibility ?? "-"}\nสกุลเงินที่เกี่ยวข้อง: ${[...(s.affected || []), ...(s.related || [])].slice(0, 10).join(", ") || "ทั่วไป"}`.slice(0, 1000) });
    return say({ embeds: [e] });
  }

  // ---------- /status ----------
  if (n === "status") {
    const [run] = await q("select id,key,status,finished_at from analysis_runs order by id desc limit 1");
    const kinds = await q("select coalesce(kind,'rp') as kind,count(*) as n from currencies where code!='USD' group by 1");
    const [pd] = await q("select count(*) as n,count(distinct code) as c from rate_phases where status in ('pending','applying')");
    const [meta] = await q("select v from meta where k='events_on'"), nextHour = Math.floor(Date.now() / 3600000 + 1) * 3600;
    const [dis] = await q("select count(*) as n from disputes where status='open'").catch(() => [{ n: 0 }]);
    return say({ embeds: [new EmbedBuilder().setColor(COL.blue).setTitle(`สถานะระบบ AWB · เวอร์ชัน ${VERSION}`)
      .addFields(
        { name: "รอบวิเคราะห์ล่าสุด", value: run ? `รอบที่ ${run.id} (${run.status})${run.finished_at ? `\nเสร็จ <t:${unix(run.finished_at)}:R>` : ""}\nรอบถัดไป <t:${nextHour}:R>` : "ยังไม่มี", inline: true },
        { name: "AI ที่ใช้ล่าสุด", value: aiState.last ? `${aiState.last}\n<t:${Math.floor(aiState.lastAt / 1000)}:R>` : "ยังไม่ได้เรียกใช้ตั้งแต่เริ่มระบบ", inline: true },
        { name: "สกุลเงินในระบบ", value: kinds.map(k => `${{ rp: "โลกโรลเพลย์", union: "สกุลเงินรวม", real: "สกุลเงินจริง", gold: "ทองคำ" }[k.kind] || k.kind}: ${k.n}`).join("\n") || "-", inline: true },
        { name: "เฟสที่กำลังทยอยปรับ", value: pd.n ? `${pd.c} สกุล (${pd.n} เฟสที่เหลือ)` : "ไม่มี", inline: true },
        { name: "ภาวะตลาดโลก", value: await marketMood().then(m => `${m.mood}\nความผันผวน: ${m.regime}`).catch(() => "-"), inline: true },
        { name: "ระบบสุ่มเหตุการณ์", value: meta?.v === "0" ? "ปิดอยู่" : "เปิดอยู่", inline: true },
        { name: "ข้อสงสัยที่รอตอบ", value: String(dis?.n ?? 0), inline: true },
        { name: "ออนไลน์มาแล้ว", value: `${Math.floor(process.uptime() / 3600)} ชั่วโมง ${Math.floor(process.uptime() / 60) % 60} นาที`, inline: true })
      .setFooter({ text: `เขตเวลา ${TZN}` }).setTimestamp()] });
  }

  // ---------- /dispute ----------
  if (n === "dispute") {
    const sub = i.options.getSubcommand();
    if (sub === "submit") {
      const c = await cur(i.options.getString("code")); if (!c) return say("ไม่พบสกุลเงินที่ระบุในระบบ");
      const [k] = await q("select count(*) as n from disputes where user_id=? and status='open'", [i.user.id]);
      if (k.n >= 5) return say("ท่านมีข้อสงสัยที่รอตอบอยู่ 5 เรื่องแล้ว กรุณารอการตอบกลับก่อน");
      await q("insert into disputes (user_id,user_tag,code,run_id,reason) values (?,?,?,?,?)", [i.user.id, i.user.tag || i.user.username, c.code, i.options.getInteger("run") ?? null, i.options.getString("reason")]);
      const [d] = await q("select id from disputes where user_id=? order by id desc limit 1", [i.user.id]);
      console.log(`[dispute] #${d.id} ${i.user.tag || i.user.id} ยื่นข้อสงสัยเรื่อง ${c.code}`);
      return say(`รับเรื่องแล้ว หมายเลข **${d.id}** (สกุลเงิน ${c.code}) ผู้ดูแลระบบจะตอบกลับทางข้อความส่วนตัว ตรวจสอบเหตุผลของรอบได้ด้วย /audit why`);
    }
    if (sub === "mine") {
      const rs = await q("select id,code,status,reason,answer,created_at from disputes where user_id=? order by id desc limit 8", [i.user.id]);
      if (!rs.length) return say("ท่านยังไม่เคยยื่นข้อสงสัย");
      return say({ embeds: [new EmbedBuilder().setColor(COL.blue).setTitle("ข้อสงสัยของท่าน").setDescription(rs.map(r => `**#${r.id}** ${r.code} · ${r.status === "open" ? "รอตอบ" : "ตอบแล้ว"}\n> ${r.reason.slice(0, 120)}${r.answer ? `\nคำตอบ: ${r.answer.slice(0, 300)}` : ""}`).join("\n\n").slice(0, 4000))] });
    }
    if (!hasAdmin(i)) return say("คำสั่งนี้สงวนสิทธิ์สำหรับผู้ดูแลระบบ");
    if (sub === "list") {
      const rs = await q("select id,user_id,code,run_id,reason,created_at from disputes where status='open' order by id limit 10");
      if (!rs.length) return say("ไม่มีข้อสงสัยที่รอตอบ");
      return say({ embeds: [new EmbedBuilder().setColor(COL.gold).setTitle(`ข้อสงสัยที่รอตอบ (${rs.length})`).setDescription(rs.map(r => `**#${r.id}** <@${r.user_id}> · ${r.code}${r.run_id ? ` · รอบ ${r.run_id}` : ""}\n> ${r.reason.slice(0, 300)}`).join("\n\n").slice(0, 4000)).setFooter({ text: "ตอบด้วย /dispute resolve" })] });
    }
    const id = i.options.getInteger("id"), [d] = await q("select * from disputes where id=?", [id]);
    if (!d) return say("ไม่พบเรื่องที่ระบุ");
    if (d.status !== "open") return say("เรื่องนี้ตอบกลับแล้ว");
    const ans = i.options.getString("answer");
    await q("update disputes set status='closed', answer=?, answered_by=?, answered_at=datetime('now') where id=?", [ans, i.user.id, id]);
    console.log(`[dispute] #${id} ${i.user.tag || i.user.id} ตอบข้อสงสัยแล้ว`);
    const ok = await dm(d.user_id, { embeds: [new EmbedBuilder().setColor(COL.blue).setTitle(`ผลการพิจารณาข้อสงสัย #${id} · ${d.code}`).setDescription(`ข้อสงสัยของท่าน:\n> ${d.reason.slice(0, 600)}\n\n**คำตอบจากผู้ดูแลระบบ**\n${ans}`).setFooter(foot())] });
    return say(`ตอบเรื่อง #${id} แล้ว${ok ? " และส่งข้อความถึงผู้ยื่นเรียบร้อย" : " แต่ไม่สามารถส่งข้อความส่วนตัวถึงผู้ยื่นได้ (ผู้ใช้ปิดรับข้อความ)"}`);
  }

  // ---------- /export ----------
  if (n === "export") {
    const c = await cur(i.options.getString("code")); if (!c) return say("ไม่พบสกุลเงินที่ระบุในระบบ");
    const all = !!i.options.getBoolean("all"), days = i.options.getInteger("days") || 30;
    const hs = all ? await q("select created_at,rate,reason,run_id from rate_history where code=? order by id limit 20000", [c.code])
      : await q("select created_at,rate,reason,run_id from rate_history where code=? and created_at>=datetime('now',?) order by id limit 5000", [c.code, `-${days} day`]);
    if (!hs.length) return say("ไม่มีข้อมูลในช่วงที่เลือก");
    const esc = v => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const csv = "\ufeff" + ["เวลา(UTC),อัตรา(USD),รอบที่,เหตุผล", ...hs.map(h => `${h.created_at},${h.rate},${h.run_id ?? ""},${esc(h.reason)}`)].join("\n");
    return say({ content: `ประวัติอัตรา ${c.code} ${all ? "ตลอดกาล" : `ย้อนหลัง ${days} วัน`} (${hs.length} รายการ)`, files: [new AttachmentBuilder(Buffer.from(csv, "utf8"), { name: `${c.code}-${all ? "all" : days + "d"}.csv` })] });
  }

  // ---------- /whatif ----------
  if (n === "whatif") {
    const c = await cur(i.options.getString("code")); if (!c) return say("ไม่พบสกุลเงินที่ระบุในระบบ");
    const amt = i.options.getNumber("amount"), p = i.options.getNumber("percent"), now = amt * c.rate, nr = c.rate * (1 + p / 100), after = amt * nr;
    return say({ embeds: [new EmbedBuilder().setColor(p >= 0 ? COL.up : COL.down).setTitle(`จำลองมูลค่า · ${c.code}`)
      .setDescription(`ถือ **${fmt(amt)} ${c.code}** (${c.country || c.name})\nอัตราปัจจุบัน ${fmt(c.rate)} USD → ${fmt(nr)} USD (${sgn(p)})\n\nมูลค่าปัจจุบัน **${fmt(now)} USD**\nมูลค่าหลังเปลี่ยน **${fmt(after)} USD** (${after - now >= 0 ? "+" : ""}${fmt(after - now)} USD)`)
      .setFooter({ text: "การจำลองเท่านั้น ไม่ใช่การคาดการณ์ของระบบ" })] });
  }
  return false;
}
const d1txt = r => (r.d1 > 0 && r.rate > 0 ? `${dir(pct(r.rate, r.d1))} ${sgn(pct(r.rate, r.d1))}` : "ยังไม่มีข้อมูลเทียบ");

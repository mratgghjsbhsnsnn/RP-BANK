// คำสั่งข้อมูลเชิงลึก: /movers (ผู้นำขึ้น-ลง), /compare (เทียบสองสกุลเงิน), /status (สถานะระบบ)
import { SlashCommandBuilder, EmbedBuilder } from "discord.js";
import { q, fmt, sgn, rd, COL, foot, lineURL } from "../core/lib.js";

const DAYS = { 1: "24 ชั่วโมง", 7: "7 วัน", 30: "30 วัน" };
const dayChoices = [{ name: "24 ชั่วโมง", value: 1 }, { name: "7 วัน", value: 7 }, { name: "30 วัน", value: 30 }];

export const commands = [
  new SlashCommandBuilder().setName("movers").setDescription("สกุลเงินที่แข็งค่าและอ่อนค่ามากที่สุดในช่วงเวลาที่เลือก")
    .addIntegerOption(o => o.setName("days").setDescription("ช่วงเวลา (ค่าเริ่มต้น 24 ชั่วโมง)").addChoices(...dayChoices))
    .addIntegerOption(o => o.setName("top").setDescription("จำนวนอันดับ (1-10 ค่าเริ่มต้น 5)").setMinValue(1).setMaxValue(10)),
  new SlashCommandBuilder().setName("compare").setDescription("เปรียบเทียบสองสกุลเงิน อัตราข้ามสกุลและการเปลี่ยนแปลง")
    .addStringOption(o => o.setName("a").setDescription("สกุลเงินแรก เช่น THB").setRequired(true).setAutocomplete(true))
    .addStringOption(o => o.setName("b").setDescription("สกุลเงินที่สอง เช่น JPY").setRequired(true).setAutocomplete(true))
    .addIntegerOption(o => o.setName("days").setDescription("ช่วงเวลา (ค่าเริ่มต้น 7 วัน)").addChoices(...dayChoices)),
  new SlashCommandBuilder().setName("status").setDescription("สถานะระบบ รอบวิเคราะห์ล่าสุด และจำนวนสกุลเงิน"),
];

const num = v => (Number.isFinite(Number(v)) ? Number(v) : 0);
const chg = (now, then) => (then > 0 ? (now / then - 1) * 100 : null);
const fmtPct = p => (p === null ? "-" : sgn(p));

async function movers(i, say) {
  const days = i.options.getInteger("days") || 1, top = i.options.getInteger("top") || 5;
  const rows = await q(`select c.code,c.name,c.rate,
      (select h.rate from rate_history h where h.code=c.code and h.created_at<=datetime('now', ?) order by h.id desc limit 1) as past,
      (select h.rate from rate_history h where h.code=c.code order by h.id asc limit 1) as first
    from currencies c where c.code!='USD' and c.locked=0 and c.rate>0 and coalesce(c.kind,'rp') in ('rp','union')`, [`-${days} day`]);
  const list = rows.map(r => ({ ...r, p: chg(num(r.rate), num(r.past || r.first)) })).filter(r => r.p !== null && Math.abs(r.p) >= 0.005);
  if (!list.length) return say(`ยังไม่มีสกุลเงินที่เปลี่ยนแปลงในช่วง ${DAYS[days]}`);
  const line = r => `**${r.code}** · ${r.name || "-"} · ${fmt(r.rate)} USD · ${sgn(r.p)}`;
  const up = list.filter(r => r.p > 0).sort((a, b) => b.p - a.p).slice(0, top);
  const down = list.filter(r => r.p < 0).sort((a, b) => a.p - b.p).slice(0, top);
  const flat = rows.length - list.length;
  return say({ embeds: [new EmbedBuilder().setColor(COL.blue).setTitle(`ผู้นำการเปลี่ยนแปลง · ${DAYS[days]}`)
    .addFields(
      { name: "แข็งค่ามากที่สุด", value: up.map(line).join("\n") || "ไม่มี" },
      { name: "อ่อนค่ามากที่สุด", value: down.map(line).join("\n") || "ไม่มี" })
    .setDescription(`วิเคราะห์ ${rows.length} สกุลเงิน · ทรงตัว ${flat} สกุล · เทียบจากอัตราที่บันทึกไว้ในประวัติ`)
    .setFooter(foot()).setTimestamp()] });
}

async function history(code, days) {
  return q("select rate,created_at from rate_history where code=? and created_at>=datetime('now', ?) order by id asc limit 400", [code, `-${days} day`]);
}

async function compare(i, say) {
  const a = i.options.getString("a").trim().toUpperCase(), b = i.options.getString("b").trim().toUpperCase();
  const days = i.options.getInteger("days") || 7;
  if (a === b) return say("กรุณาเลือกสองสกุลเงินที่ต่างกัน");
  const cs = await q("select code,name,country,rate from currencies where code in (?,?)", [a, b]);
  const A = cs.find(c => c.code === a), B = cs.find(c => c.code === b);
  const missing = [!A && a, !B && b].filter(Boolean);
  if (missing.length) return say(`ไม่พบสกุลเงิน: ${missing.join(", ")}`);
  if (!(A.rate > 0) || !(B.rate > 0)) return say("สกุลเงินหนึ่งมีอัตราเป็นศูนย์ จึงเปรียบเทียบไม่ได้");
  const [ha, hb] = await Promise.all([history(a, days), history(b, days)]);
  // รวมจุดเวลาของสองสกุลแล้วเติมค่าล่าสุดที่รู้ เพื่อได้อัตราข้ามสกุล A/B ต่อเนื่อง
  const times = [...new Set([...ha, ...hb].map(r => r.created_at))].sort();
  let ra = num(ha[0]?.rate) || num(A.rate), rb = num(hb[0]?.rate) || num(B.rate);
  const ia = new Map(ha.map(r => [r.created_at, num(r.rate)])), ib = new Map(hb.map(r => [r.created_at, num(r.rate)]));
  const ratios = [];
  for (const t of times) { if (ia.has(t)) ra = ia.get(t); if (ib.has(t)) rb = ib.get(t); if (ra > 0 && rb > 0) ratios.push(ra / rb); }
  const cross = num(A.rate) / num(B.rate);
  ratios.push(cross);
  const startCross = ratios[0], crossChg = chg(cross, startCross);
  const pa = chg(num(A.rate), num(ha[0]?.rate)), pb = chg(num(B.rate), num(hb[0]?.rate));
  const e = new EmbedBuilder().setColor(crossChg !== null && crossChg < 0 ? COL.down : COL.up)
    .setTitle(`${a} เทียบ ${b} · ${DAYS[days]}`)
    .setDescription(`**1 ${a} = ${fmt(cross)} ${b}**\n**1 ${b} = ${fmt(1 / cross)} ${a}**\nอัตราข้ามสกุล ${fmtPct(crossChg)} ในช่วงนี้`)
    .addFields(
      { name: `${a} · ${A.name || ""}`, value: `${fmt(A.rate)} USD\n${fmtPct(pa)}`, inline: true },
      { name: `${b} · ${B.name || ""}`, value: `${fmt(B.rate)} USD\n${fmtPct(pb)}`, inline: true })
    .setFooter(foot()).setTimestamp();
  if (ratios.length >= 3) e.setImage(lineURL(ratios.map(rd), cross >= startCross));
  return say({ embeds: [e] });
}

async function status(i, say) {
  const [[run], [fail], [cnt], [ev], [last]] = await Promise.all([
    q("select key,kind,status,started_at,finished_at,n,failed from analysis_runs order by id desc limit 1"),
    q("select count(*) as n from analysis_runs where status='partial' and started_at>=datetime('now','-7 day')"),
    q("select count(*) as n, sum(case when coalesce(kind,'rp')='rp' then 1 else 0 end) as rp, sum(case when kind='union' then 1 else 0 end) as un from currencies where code!='USD'"),
    q("select count(*) as n from awb_events where status='pending'"),
    q("select created_at from rate_history order by id desc limit 1"),
  ]);
  const runText = run ? `${run.kind} · ${run.status}\nเริ่ม ${run.started_at}${run.finished_at ? `\nจบ ${run.finished_at}` : ""}\nอัปเดต ${run.n || 0} สกุล · ล้มเหลว ${run.failed || 0}` : "ยังไม่มีรอบวิเคราะห์";
  return say({ embeds: [new EmbedBuilder().setColor(run?.status === "partial" ? COL.gold : COL.up).setTitle("สถานะระบบ AWB")
    .addFields(
      { name: "รอบวิเคราะห์ล่าสุด", value: runText },
      { name: "รอบที่ไม่สมบูรณ์ใน 7 วัน", value: String(fail?.n || 0), inline: true },
      { name: "สกุลเงิน", value: `${cnt?.n || 0} (ประเทศ ${cnt?.rp || 0} · รวม ${cnt?.un || 0})`, inline: true },
      { name: "เหตุการณ์รอตอบรับ", value: String(ev?.n || 0), inline: true },
      { name: "บันทึกอัตราล่าสุด", value: last?.created_at || "-", inline: true })
    .setFooter(foot()).setTimestamp()] });
}

export async function handle(i, say) {
  if (i.commandName === "movers") return movers(i, say);
  if (i.commandName === "compare") return compare(i, say);
  if (i.commandName === "status") return status(i, say);
  return false;
}

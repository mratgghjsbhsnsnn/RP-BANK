// ตารางเวลาอริจิน (โลกอนิจิน) ↔ โลกจริง
// 1 ปีอนิจิน (12 เดือน × 30 วัน = 360 วัน) = 2 วันจริง  →  1 วันอนิจิน = 8 นาทีจริง · 1 เดือน = 4 ชม. · 1 ไตรมาส = 12 ชม.
// เศรษฐกิจเดิน 1 ไตรมาสต่อ 12 ชั่วโมงจริง: ภาษี งบประมาณ ดอกเบี้ย และเงินคลังทุกอย่างเข้า–ออกตามจังหวะนี้
import { SlashCommandBuilder, EmbedBuilder } from "discord.js";
import { TZN, COL, foot } from "../core/lib.js";
import { RULES } from "../features/rules.js";

export const ANI = Object.freeze({
  dayMs: 8 * 60e3,                 // 1 วันอนิจิน
  monthMs: 30 * 8 * 60e3,          // 4 ชั่วโมง
  quarterMs: 90 * 8 * 60e3,        // 12 ชั่วโมง
  yearMs: 360 * 8 * 60e3,          // 48 ชั่วโมง = 2 วันจริง
  daysPerMonth: 30, monthsPerYear: 12, daysPerYear: 360,
});

// ตารางที่ผู้ดูแลกำหนด (แสดงตามนี้) · แถวล่างๆ เป็นค่าประมาณของการลดครึ่งต่อเนื่อง การคำนวณจริงใช้สัดส่วนเดียว: 1 วันอนิจิน = 8 นาที
export const TABLE = Object.freeze([
  ["1 ปี", "2 วัน"], ["6 เดือน", "1 วัน"], ["3 เดือน", "12 ชั่วโมง"], ["45 วัน", "6 ชั่วโมง"], ["22.5 วัน", "3 ชั่วโมง"], ["11.2 วัน", "1.5 ชั่วโมง"],
  ["5.6 วัน", "45 นาที"], ["2.5 วัน", "22.5 นาที"], ["1.25 วัน", "11.25 นาที"], ["15 ชม.", "5.6 นาที"], ["7.5 ชม.", "2.8 นาที"], ["3.7 ชม.", "1.4 นาที"],
  ["1.8 ชม.", "42 วินาที"], ["54 นาที", "21 วินาที"], ["27 นาที", "10.5 วินาที"], ["13.5 นาที", "5.2 วินาที"], ["6.7 นาที", "2.6 วินาที"], ["3.3 นาที", "1.3 วินาที"],
]);

const UNIT_MS = { ปี: ANI.yearMs, เดือน: ANI.monthMs, ไตรมาส: ANI.quarterMs, วัน: ANI.dayMs, ชั่วโมง: ANI.dayMs / 24, นาที: ANI.dayMs / 1440 };
export const aniToRealMs = (value, unit = "วัน") => Number(value) * (UNIT_MS[unit] ?? ANI.dayMs) * 1;         // เวลาอนิจิน → มิลลิวินาทีจริง
export const realToAniDays = ms => Number(ms) / ANI.dayMs;                                                // เวลาจริง → จำนวนวันอนิจิน

const f = (n, d = 1) => { const v = Number(n); return Number.isInteger(v) ? String(v) : v.toFixed(d).replace(/\.0+$/, ""); };
export function fmtReal(ms) {                                      // "2 วัน", "12 ชั่วโมง", "45 นาที", "10.5 วินาที"
  const s = Number(ms) / 1000;
  if (s >= 86400) return `${f(s / 86400)} วัน`;
  if (s >= 3600) return `${f(s / 3600)} ชั่วโมง`;
  if (s >= 60) return `${f(s / 60)} นาที`;
  return `${f(s)} วินาที`;
}
export function fmtAni(days) {                                     // จำนวนวันอนิจิน → "1 ปี", "6 เดือน", "45 วัน", "15 ชม."
  const d = Number(days);
  if (d >= 360) return `${f(d / 360)} ปี`;
  if (d >= 30) return d % 30 === 0 ? `${f(d / 30)} เดือน` : `${f(d)} วัน`;
  if (d >= 1) return `${f(d)} วัน`;
  if (d * 24 >= 1) return `${f(d * 24)} ชม.`;
  return `${f(d * 1440)} นาที`;
}

// ปีอนิจิน/ไตรมาสจากจำนวนรอบเศรษฐกิจ (1 รอบ = 1 ไตรมาส)
export const fiscalOf = ticks => ({ year: Math.floor((Number(ticks) || 0) / 4) + 1, quarter: ((Number(ticks) || 0) % 4) + 1, quartersLeft: 4 - ((Number(ticks) || 0) % 4) });

// ปฏิทินอนิจินจากเวลาจริง (นับจาก epoch ใน RULES.time.epoch)
export function aniClock(nowMs = Date.now(), epochMs = Date.parse(RULES.time.epoch)) {
  const days = Math.max(0, (nowMs - epochMs) / ANI.dayMs);
  const year = Math.floor(days / 360) + 1, doy = days % 360;
  const month = Math.floor(doy / 30) + 1, day = Math.floor(doy % 30) + 1;
  const hour = Math.floor((days % 1) * 24), minute = Math.floor((((days % 1) * 24) % 1) * 60);
  return { year, month, day, hour, minute, quarter: Math.floor(doy / 90) + 1 };
}

// ช่วงเวลารอบเศรษฐกิจ: 00 หรือ 12 ตามเวลาท้องถิ่น (ใช้เป็นกุญแจกันทำซ้ำ และเป็นป้ายวันที่ในประวัติเศรษฐกิจ)
export function slotNow(d = new Date()) {
  const day = d.toLocaleDateString("en-CA", { timeZone: TZN });
  const hour = Number(d.toLocaleString("en-GB", { timeZone: TZN, hour: "2-digit", hour12: false })) % 24;
  return `${day} ${hour >= 12 ? "12" : "00"}`;
}
// เวลาที่เหลือถึงรอบเศรษฐกิจถัดไป (เวลาจริง ms) · รอบเริ่มที่ 00:00 และ 12:00 ตามเวลาท้องถิ่น
export function msToNextQuarter(d = new Date()) {
  const hour = Number(d.toLocaleString("en-GB", { timeZone: TZN, hour: "2-digit", hour12: false })) % 24;
  const min = Number(d.toLocaleString("en-GB", { timeZone: TZN, minute: "2-digit" })), sec = d.getSeconds();
  const into = ((hour % 12) * 3600 + min * 60 + sec) * 1000;
  return ANI.quarterMs - into;
}

// จังหวะเงินของประเทศ: รายรับ/รายจ่ายต่อปี → ต่อไตรมาส ต่อชั่วโมงจริง ต่อวันอนิจิน
export function flowRates(annual) {
  const a = Number(annual) || 0;
  return { perQuarter: a / 4, perMonth: a / 12, perAniDay: a / 360, perRealHour: a / 48, perRealMinute: a / 2880 };
}

// ================= /anijintime =================
const UNIT_CH = ["ปี", "เดือน", "ไตรมาส", "วัน", "ชั่วโมง", "นาที", "วินาที"].map(n => ({ name: n, value: n }));
export const commands = [
  new SlashCommandBuilder().setName("anijintime").setDescription("ตารางเวลาโลกอนิจิน ↔ โลกจริง (1 ปีอนิจิน = 2 วันจริง) และตัวแปลงเวลา")
    .addSubcommand(s => s.setName("show").setDescription("ดูวันที่อนิจินปัจจุบัน รอบเศรษฐกิจถัดไป และตารางเทียบเวลา"))
    .addSubcommand(s => s.setName("convert").setDescription("แปลงเวลาระหว่างโลกอนิจินกับโลกจริง")
      .addStringOption(o => o.setName("direction").setDescription("ทิศทาง").setRequired(true).addChoices({ name: "อนิจิน → โลกจริง", value: "ani" }, { name: "โลกจริง → อนิจิน", value: "real" }))
      .addNumberOption(o => o.setName("value").setDescription("จำนวน").setRequired(true).setMinValue(0.0001).setMaxValue(1e9))
      .addStringOption(o => o.setName("unit").setDescription("หน่วยของจำนวนที่กรอก").setRequired(true).addChoices(...UNIT_CH))),
];
const REAL_UNIT_MS = { วัน: 86400e3, ชั่วโมง: 3600e3, นาที: 60e3, วินาที: 1e3 };
export async function handle(i, say) {
  if (i.commandName !== "anijintime") return false;
  if (i.options.getSubcommand() === "convert") {
    const dir = i.options.getString("direction"), v = i.options.getNumber("value"), unit = i.options.getString("unit");
    if (dir === "ani") {
      if (!(unit in UNIT_MS)) return say("เวลาอนิจินใช้หน่วย ปี เดือน ไตรมาส วัน ชั่วโมง นาที");
      return say(`**${f(v)} ${unit}อนิจิน** = **${fmtReal(aniToRealMs(v, unit))}** ในโลกจริง`);
    }
    if (!(unit in REAL_UNIT_MS)) return say("เวลาโลกจริงใช้หน่วย วัน ชั่วโมง นาที วินาที");
    return say(`**${f(v)} ${unit}จริง** = **${fmtAni(realToAniDays(v * REAL_UNIT_MS[unit]))}** ในโลกอนิจิน`);
  }
  const c = aniClock(), nx = msToNextQuarter();
  const e = new EmbedBuilder().setColor(COL.blue).setTitle("เวลาโลกอนิจิน ↔ โลกจริง")
    .setDescription([`**1 ปีอนิจิน = ${fmtReal(ANI.yearMs)}** · 1 ไตรมาส = ${fmtReal(ANI.quarterMs)} · 1 เดือน = ${fmtReal(ANI.monthMs)} · 1 วัน = ${fmtReal(ANI.dayMs)} (ปีละ 12 เดือน เดือนละ 30 วัน)`,
      `ตอนนี้ในโลกอนิจิน: **ปีที่ ${c.year} เดือน ${c.month} วันที่ ${c.day}** (${String(c.hour).padStart(2, "0")}:${String(c.minute).padStart(2, "0")} น.) · ไตรมาส ${c.quarter}/4`,
      `รอบเศรษฐกิจถัดไปในอีก **${fmtReal(nx)}** (ภาษี งบประมาณ ดอกเบี้ย และเงินคลังเข้า–ออกทุกไตรมาส)`].join("\n"))
    .addFields({ name: "ตารางเทียบเวลา (โลกอนิจิน → โลกจริง)", value: TABLE.slice(0, 9).map(([a, r]) => `${a} → ${r}`).join("\n"), inline: true },
      { name: "​", value: TABLE.slice(9).map(([a, r]) => `${a} → ${r}`).join("\n"), inline: true },
      { name: "ใช้กับอะไร", value: "ภาษีที่เก็บได้ต่อปี รายจ่าย ดอกเบี้ย และเงินในคลังทุกชนิดคำนวณตามเวลานี้ เช่น ภาษีต่อปี ÷ 4 เข้าคลังทุก 12 ชั่วโมง · ปีงบประมาณ = 4 รอบ = 2 วันจริง · เปลี่ยนงบประมาณ/ดอกเบี้ยได้ไตรมาสละครั้ง" })
    .setFooter({ text: "แถวล่างของตารางเป็นค่าประมาณ การคำนวณจริงใช้สัดส่วน 1 วันอนิจิน = 8 นาที ใช้ /anijintime convert เพื่อแปลงค่าที่แม่นยำ" });
  return say({ embeds: [e] });
}

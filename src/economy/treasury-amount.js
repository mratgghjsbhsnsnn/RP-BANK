// ตัวแปลงจำนวนเงินที่กรอกในฟอร์มคลัง (แยกเป็นโมดูลล้วนเพื่อทดสอบได้โดยไม่ต้องเชื่อม Discord/D1)
const THAI_MULTIPLIERS = [
  ["ล้านล้าน", 1e12], ["พันล้าน", 1e9], ["หมื่นล้าน", 1e10],
  ["แสนล้าน", 1e11], ["ล้าน", 1e6], ["แสน", 1e5],
  ["หมื่น", 1e4], ["พัน", 1e3], ["ร้อย", 1e2],
];
const SHORT_MULTIPLIERS = { k: 1e3, m: 1e6, b: 1e9, t: 1e12 };

/** Parse amounts such as "100,000 ล้าน", "1.5B", and "250M" into USD. */
export function parseAmount(raw) {
  let value = String(raw ?? "").trim().toLowerCase()
    .replace(/[\s,$฿%]/g, "")
    .replace(/usd|ดอลลาร์|เหรียญ|ตัน|คน/g, "");
  if (!value) return null;

  let multiplier = 1;
  for (const [suffix, factor] of THAI_MULTIPLIERS) {
    if (!value.endsWith(suffix)) continue;
    multiplier = factor;
    value = value.slice(0, -suffix.length);
    break;
  }
  if (multiplier === 1) {
    const match = value.match(/^(.*?)(k|m|b|t)$/);
    if (match) {
      multiplier = SHORT_MULTIPLIERS[match[2]];
      value = match[1];
    }
  }
  if (!/^\d*\.?\d+$/.test(value)) return NaN;
  return Number(value) * multiplier;
}

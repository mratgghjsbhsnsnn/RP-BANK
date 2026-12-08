// Pure model of treaty terms and their economic analysis. No Discord/D1 access, so it is fully testable.
// A treaty = type + scale + duration + direction + sectors + depth (+ optional funding / exclusivity / free conditions).
export const SIZE = Object.freeze({ minor: 0.6, moderate: 1, major: 1.6, strategic: 2.2 });
export const SIZE_TH = Object.freeze({ minor: "เล็ก", moderate: "ปานกลาง", major: "ใหญ่", strategic: "ยุทธศาสตร์" });
export const DURATIONS = Object.freeze({ 3: 0.85, 6: 0.92, 12: 1, 24: 1.1, 60: 1.2, 0: 1.28 });   // months; 0 = permanent
export const DURATION_TH = months => Number(months) === 0 ? "ถาวร" : Number(months) >= 12 && Number(months) % 12 === 0 ? `${Number(months) / 12} ปี` : `${months} เดือน`;
export const FLOW = Object.freeze(["mutual", "p2t", "t2p"]);
export const FLOW_TH = Object.freeze({ mutual: "ต่างฝ่ายต่างได้ประโยชน์ (สองทาง)", p2t: "ผู้เสนอให้ ผู้รับได้ประโยชน์หลัก", t2p: "ผู้รับให้ ผู้เสนอได้ประโยชน์หลัก" });
// sector → which economy shares measure how much a country can use that sector
export const SECTORS = Object.freeze({
  agriculture: { th: "เกษตรและอาหาร", w: { agri: 1 } },
  manufacturing: { th: "อุตสาหกรรมการผลิต", w: { ind: 1 } },
  energy: { th: "พลังงานและทรัพยากร", w: { ind: 0.7, agri: 0.3 } },
  technology: { th: "เทคโนโลยีและนวัตกรรม", w: { serv: 0.5, ind: 0.5 } },
  finance: { th: "การเงินและการธนาคาร", w: { serv: 1 } },
  tourism: { th: "ท่องเที่ยวและบริการ", w: { serv: 1 } },
  infrastructure: { th: "โครงสร้างพื้นฐานและขนส่ง", w: { ind: 0.8, serv: 0.2 } },
  defense: { th: "กลาโหมและความมั่นคง", w: { ind: 1 } },
});
// base[0] = effect on target, base[1] = effect on proposer (% at moderate scale, before every other factor)
// money: grant | loan | swap  → how `funding` is used · flow: default direction · depthLabel: what "depth" means
export const TYPES = Object.freeze({
  trade:      { th: "ข้อตกลงการค้า", cat: "trade", base: [1.6, 1.6], flow: "mutual", sectors: ["manufacturing"], depthLabel: "ลดภาษีศุลกากร" },
  fta:        { th: "เขตการค้าเสรี", cat: "trade", base: [2.2, 2.2], flow: "mutual", sectors: ["manufacturing", "agriculture"], depthLabel: "ลดภาษีศุลกากร" },
  customs:    { th: "สหภาพศุลกากร", cat: "trade", base: [3.0, 3.0], flow: "mutual", sectors: ["manufacturing"], depthLabel: "ระดับการรวมระบบศุลกากร", exclusive: true },
  investment: { th: "สนธิสัญญาการลงทุน", cat: "finance", base: [1.8, 1.2], flow: "p2t", sectors: ["manufacturing"], depthLabel: "การคุ้มครองและเปิดตลาดลงทุน" },
  swap:       { th: "ข้อตกลงสวอปเงินตรา", cat: "finance", base: [1.2, 0.7], flow: "mutual", sectors: ["finance"], money: "swap", depthLabel: "ระดับการเปิดวงเงิน" },
  aid:        { th: "ความช่วยเหลือทางการเงิน", cat: "finance", base: [2.0, 0.2], flow: "p2t", sectors: [], money: "grant", depthLabel: "สัดส่วนที่ไม่ผูกเงื่อนไข" },
  loan:       { th: "เงินกู้ผ่อนปรน", cat: "finance", base: [1.6, 0.3], flow: "p2t", sectors: [], money: "loan", depthLabel: "ระดับความผ่อนปรน" },
  relief:     { th: "ผ่อนปรนหนี้", cat: "finance", base: [2.4, -0.3], flow: "p2t", sectors: [], depthLabel: "สัดส่วนหนี้ที่ลด" },
  energy:     { th: "พลังงานและทรัพยากร", cat: "trade", base: [1.5, 1.8], flow: "mutual", sectors: ["energy"], depthLabel: "สัดส่วนสัญญาซื้อขายระยะยาว" },
  tech:       { th: "ถ่ายทอดเทคโนโลยี", cat: "policy", base: [1.8, 0.9], flow: "p2t", sectors: ["technology"], depthLabel: "ระดับการถ่ายทอด" },
  infra:      { th: "โครงสร้างพื้นฐานร่วม", cat: "policy", base: [2.0, 1.0], flow: "p2t", sectors: ["infrastructure"], depthLabel: "สัดส่วนการลงทุนร่วม" },
  tourism:    { th: "ท่องเที่ยวและวีซ่า", cat: "trade", base: [1.0, 1.0], flow: "mutual", sectors: ["tourism"], depthLabel: "ระดับการเปิดเสรีวีซ่า" },
  alliance:   { th: "พันธมิตรทางเศรษฐกิจ", cat: "politics", base: [1.4, 1.4], flow: "mutual", sectors: [], depthLabel: "ระดับการประสานนโยบาย" },
  project:    { th: "โครงการร่วมลงทุน", cat: "policy", base: [1.8, 1.8], flow: "mutual", sectors: ["infrastructure"], depthLabel: "สัดส่วนการลงทุนร่วม" },
  security:   { th: "ความร่วมมือด้านความมั่นคง", cat: "politics", base: [0.8, 0.8], flow: "mutual", sectors: ["defense"], depthLabel: "ระดับความร่วมมือ" },
  defense:    { th: "กติกาป้องกันร่วม", cat: "politics", base: [1.2, 1.2], flow: "mutual", sectors: ["defense"], depthLabel: "ระดับพันธกรณี" },
});
export const TYPE_KEYS = Object.freeze(Object.keys(TYPES));
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const num = (v, d = 0) => Number.isFinite(Number(v)) ? Number(v) : d;

/** Clean raw command input into a safe terms object. Unknown or invalid values fall back to the type's defaults. */
export function normalizeTerms(type, input = {}) {
  const spec = TYPES[type] || TYPES.trade;
  const size = SIZE[input.size] ? input.size : "moderate";
  const dur = input.duration != null && String(input.duration) !== "" && Object.hasOwn(DURATIONS, Number(input.duration)) ? Number(input.duration) : 12;
  const flow = FLOW.includes(input.flow) ? input.flow : spec.flow;
  const picked = [input.sector, input.sector2].filter(s => s && SECTORS[s]);
  const sectors = [...new Set(picked.length ? picked : spec.sectors)];
  const depth = clamp(Math.round(num(input.depth, 50)), 0, 100);
  const funding = spec.money || type === "relief" ? Math.max(0, num(input.funding, 0)) : 0;
  const conditions = String(input.conditions || "").replace(/\s+/g, " ").trim().slice(0, 300);
  return { type, size, duration: dur, flow, sectors, depth, exclusive: !!input.exclusive, funding, conditions };
}

/** Human-readable term lines (Thai) for embeds and logs. */
export function describeTerms(t, fmtUsd = n => `$${Math.round(n).toLocaleString("en-US")}`) {
  const spec = TYPES[t.type] || TYPES.trade, out = [];
  out.push(`ประเภท: ${spec.th} · ขนาด: ${SIZE_TH[t.size] || t.size} · ระยะเวลา: ${DURATION_TH(t.duration)}`);
  out.push(`ทิศทาง: ${FLOW_TH[t.flow]}`);
  if (t.sectors?.length) out.push(`ภาคเศรษฐกิจ: ${t.sectors.map(s => SECTORS[s]?.th || s).join(", ")}`);
  out.push(`${spec.depthLabel}: ${t.depth}%`);
  if (t.exclusive) out.push("สิทธิพิเศษเฉพาะคู่สัญญา (ผูกพันไม่ทำข้อตกลงแบบเดียวกันกับประเทศอื่นในขอบเขตนี้)");
  if (t.funding > 0) out.push(`วงเงิน: ${fmtUsd(t.funding)}${spec.money === "grant" ? " (ให้เปล่า โอนเข้าคลังผู้รับเมื่อยอมรับ)" : spec.money === "loan" ? " (เงินกู้ โอนเข้าคลังและบันทึกเป็นหนี้ประเทศ)" : spec.money === "swap" ? " (วงเงินอ้างอิง ไม่โอนเงิน)" : t.type === "relief" ? " (มูลค่าหนี้ที่ผ่อนปรน)" : ""}`);
  if (t.conditions) out.push(`เงื่อนไขเพิ่มเติม: ${t.conditions}`);
  return out;
}

const shareOf = (eco, w) => eco ? Object.entries(w).reduce((s, [k, f]) => s + f * num(eco[k], 0), 0) : null;

/**
 * Economic analysis of a treaty. proposer/target = { rate, eco } where eco may be null (country has no economy profile).
 * Returns raw impacts (% before diminishing returns) and a transparent list of factors.
 */
export function estimateTreaty({ terms, proposer = {}, target = {}, region = 1, pairHistory = 0 }) {
  const t = terms, spec = TYPES[t.type] || TYPES.trade, factors = [];
  const add = (label, mult, note = "") => { if (Math.abs(mult - 1) >= 0.005) factors.push({ label, mult: +mult.toFixed(3), note }); return mult; };
  let mT = 1, mP = 1;
  const both = (label, m, note) => { add(label, m, note); mT *= m; mP *= m; };

  both("ขนาดความร่วมมือ", SIZE[t.size] ?? 1);
  both("ระยะเวลาผูกพัน", DURATIONS[t.duration] ?? 1, t.duration === 0 ? "ถาวร ความมั่นใจของตลาดสูง" : "");
  both(spec.depthLabel, 0.5 + t.depth / 100);
  const rf = 0.55 + 0.45 * clamp(num(region, 1), 0, 1);
  both("ระยะห่างภูมิภาค", rf, rf < 0.95 ? "ข้ามภูมิภาค ผลลดลง" : "");
  if (t.exclusive) { mT *= add("สิทธิพิเศษเฉพาะคู่ (ผู้รับ)", 1.12); mP *= add("สิทธิพิเศษเฉพาะคู่ (ผู้เสนอ)", 1.05); }
  if (pairHistory > 0) both("ความไว้เนื้อเชื่อใจจากความร่วมมือเดิม", 1 + Math.min(0.15, 0.05 * pairHistory));

  // sector fit: the economy must be able to use the sectors named in the treaty
  if (t.sectors?.length) {
    const fit = eco => { if (!eco) return 1; const s = t.sectors.map(k => shareOf(eco, SECTORS[k].w)).filter(v => v != null); const avg = s.reduce((a, b) => a + b, 0) / s.length; return clamp(0.6 + avg / 75, 0.7, 1.35); };
    mT *= add(`ความเหมาะของภาคเศรษฐกิจกับผู้รับ (${t.sectors.map(k => SECTORS[k].th).join(", ")})`, fit(target.eco));
    mP *= add("ความเหมาะของภาคเศรษฐกิจกับผู้เสนอ", fit(proposer.eco));
  }
  // relative economy size: a small economy gains more from a large partner
  if (target.eco?.gdp > 0 && proposer.eco?.gdp > 0) {
    const r = proposer.eco.gdp / target.eco.gdp;
    mT *= add("ขนาดเศรษฐกิจคู่เทียบผู้รับ", clamp(1 + 0.1 * Math.log10(r), 0.8, 1.3));
    mP *= add("ขนาดเศรษฐกิจคู่เทียบผู้เสนอ", clamp(1 - 0.1 * Math.log10(r), 0.8, 1.3));
  }
  // stability of the economy that has to absorb the deal
  if (target.eco?.stab != null) mT *= add("เสถียรภาพเศรษฐกิจของผู้รับ", 0.85 + 0.3 * clamp(num(target.eco.stab, 65) / 100, 0, 1));
  if (proposer.eco?.stab != null) mP *= add("เสถียรภาพเศรษฐกิจของผู้เสนอ", 0.85 + 0.3 * clamp(num(proposer.eco.stab, 65) / 100, 0, 1));
  // funding relative to the recipient's GDP (grant / loan / swap)
  if (t.funding > 0 && spec.money && target.eco?.gdp > 0) {
    const rel = t.funding / target.eco.gdp;
    const m = clamp(Math.sqrt(rel / 0.005), 0.4, 2.2);
    mT *= add("วงเงินเทียบ GDP ผู้รับ", m, `${(rel * 100).toFixed(2)}% ของ GDP`);
    if (spec.money !== "swap") mP *= add("ภาระวงเงินของผู้ให้", clamp(1 - 0.35 * Math.min(1, rel / 0.05), 0.4, 1));
  }
  // direction: who provides and who benefits
  if (t.flow === "p2t") { mP *= add("ทิศทาง: ผู้เสนอเป็นผู้ให้", 0.45); }
  else if (t.flow === "t2p") { mT *= add("ทิศทาง: ผู้รับเป็นผู้ให้", 0.45); mP *= add("ทิศทาง: ผู้เสนอเป็นผู้รับหลัก", spec.flow === "p2t" ? 1.8 : 1.15); }

  const impT = +(spec.base[0] * mT).toFixed(3), impP = +(spec.base[1] * mP).toFixed(3);
  return { impT, impP, factors };
}

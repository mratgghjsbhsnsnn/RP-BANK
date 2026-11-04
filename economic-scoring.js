// Deterministic materiality weighting for fictional-world FX roleplay analysis.
// This is a conservative rule layer inspired by IMF external-balance analysis,
// balance-of-payments channels and central-bank market-transmission research.
// It is not an IMF/BIS/Fed model or an empirical forecast.

const STAGE = Object.freeze({
  proposal: 0.08,
  announced: 0.16,
  approved: 0.28,
  implementing: 0.46,
  operational: 0.68,
  realized: 1.00,
});
const SCALE = Object.freeze({ micro: 0.08, small: 0.22, medium: 0.45, large: 0.72, systemic: 1.00 });
const FLOW = Object.freeze({ intent: 0.10, planned: 0.18, execution: 0.40, observed: 0.74, quantified: 1.00 });
const SCOPE = Object.freeze({ domestic: 0.65, bilateral: 0.76, regional: 0.88, global: 1.00 });
const CHANNEL = Object.freeze({
  none: 0,
  services_exports: 0.55,
  goods_exports: 0.70,
  import_demand: 0.58,
  foreign_direct_investment: 0.62,
  portfolio_flows: 0.70,
  monetary_policy: 0.72,
  policy_rate_differential: 0.82,
  fx_intervention: 0.90,
  reserve_changes: 0.82,
  risk_premium: 0.78,
  commodity_terms_of_trade: 0.70,
  trade_policy: 0.72,
  capital_controls: 0.80,
  fiscal_policy: 0.58,
  supply_chain: 0.48,
  remittances: 0.48,
  tourism_services: 0.55,
  medical_services_exports: 0.55,
  productivity_exports: 0.45,
});

// นโยบายที่เป็นข้อบังคับจริง (ภาษี/อากร โควตา ห้ามนำเข้า-ส่งออก ควบคุมเงินทุน ผูกค่าเงิน ดอกเบี้ย กฎหมาย) ต่างจากนโยบาย "ส่งเสริม/ตั้งเป้า"
// ซึ่งเป็นแค่ความตั้งใจ ข้อบังคับที่มีผลแล้วส่งผลต่อกระแสการค้าและเงินทุนทันที จึงไม่ถูกลดน้ำหนักเป็นเพียงคำประกาศ
const BINDING_POLICY = /ภาษีนำเข้า|อากรขาเข้า|อากรนำเข้า|ภาษีส่งออก|เก็บภาษี|ขึ้นภาษี|ลดภาษี|ปรับภาษี|โควตา|ห้ามนำเข้า|ห้ามส่งออก|จำกัดการนำเข้า|จำกัดการส่งออก|ระงับการนำเข้า|ระงับการส่งออก|ควบคุมเงินทุน|จำกัดการโอนเงิน|ห้ามโอนเงินออก|ผูกค่าเงิน|ตรึงค่าเงิน|ปรับอัตราดอกเบี้ย|ขึ้นอัตราดอกเบี้ย|ลดอัตราดอกเบี้ย|ออกกฎหมาย|ตรากฎหมาย|ลงนามกฎหมาย|ผ่านกฎหมาย|คว่ำบาตร|อายัดทรัพย์สิน|ปิดน่านน้ำ/;
const IN_FORCE = /มีผลบังคับใช้|บังคับใช้แล้ว|เริ่มบังคับใช้|เริ่มเก็บภาษี|มีผลทันที|มีผลตั้งแต่วันนี้|เริ่มใช้มาตรการ|ประกาศใช้แล้ว|ใช้บังคับแล้ว/;
const FUTURE = /เสนอ|วางแผน|เตรียม|อาจจะ|คาดว่า|ตั้งเป้า|จะมีผล|จะบังคับใช้|ร่างกฎหมาย|ร่าง/;
function policyForce(issue, text) {
  const status = pick(issue, ['policy_status'], '');
  const binding = BINDING_POLICY.test(text) || ['enacted', 'in_force'].includes(status);
  const inForce = status === 'in_force' || (BINDING_POLICY.test(text) && IN_FORCE.test(text) && !FUTURE.test(text));
  return { binding, inForce, enacted: status === 'enacted' || (binding && /อนุมัติแล้ว|ผ่านแล้ว|ลงนามแล้ว/.test(text) && !inForce) };
}

const pick = (obj, keys, fallback) => {
  for (const key of keys) {
    const value = obj?.[key];
    if (typeof value === 'string' && value.trim()) return value.trim().toLowerCase();
  }
  return fallback;
};
const clamp01 = n => Math.max(0, Math.min(1, Number(n) || 0));
const words = value => String(value || '').normalize('NFKC').toLowerCase();
// "ยังไม่มีผลบังคับใช้" / "ไม่ได้เริ่มเก็บภาษี" ต้องไม่ถูกอ่านเป็นข้อเท็จจริงที่เกิดขึ้นแล้ว
const NEGATED_FACT = /(?:ยังไม่|ไม่ได้|ไม่)\s*(?:มี)?\s*(?:ผลบังคับใช้|บังคับใช้|ผลทันที|เริ่มบังคับใช้|เริ่มเก็บภาษี|เริ่มดำเนินการ|เริ่มให้บริการ|ได้เริ่มบังคับใช้)/g;
const stripNegated = value => value.replace(NEGATED_FACT, ' ');

function inferStage(issue, factor, text) {
  if (issue?.accepted_event === true) return 'realized';
  const requested = pick(issue, ['stage'], '');
  const hasRealized = /รายได้จริง|ยอดส่งออก|ยอดนักท่องเที่ยว|จำนวนผู้ป่วยต่างชาติ|รายรับจากนักท่องเที่ยว|รายได้ส่งออก|มูลค่าการส่งออก|เงินลงทุนที่เข้ามา|เงินทุนไหลเข้า|ยอดการลงทุน|ตัวเลขผลประกอบการ|สถิติ.*(?:รายได้|ผู้ป่วย|นักท่องเที่ยว|ส่งออก)|เพิ่มขึ้นร้อยละ.*(?:รายได้|ผู้ป่วย|นักท่องเที่ยว|ส่งออก)/.test(text);
  const hasPolicyMarketAction = /ธนาคารกลาง.{0,30}(?:ปรับขึ้น|ปรับลด|ขึ้นอัตรา|ลดอัตรา|แทรกแซง)|ขึ้นอัตราดอกเบี้ยนโยบาย|ลดอัตราดอกเบี้ยนโยบาย|ปรับอัตราดอกเบี้ย.{0,20}(?:เป็น|จาก)|แทรกแซงตลาดเงินตรา|ขายเงินสำรอง|ซื้อเงินสำรอง/.test(text);
  const hasFactualShock = /(?:เริ่มโจมตี|เกิดการโจมตี|เปิดฉากโจมตี|ยึดครองแล้ว|ปิดล้อมแล้ว|ระงับการส่งออกแล้ว|ห้ามนำเข้าแล้ว|ห้ามส่งออกแล้ว|เริ่มคว่ำบาตร|มีผลบังคับใช้|ปิดพรมแดนแล้ว|ปิดช่องแคบแล้ว|เกิดแผ่นดินไหว|เกิดพายุ|เกิดน้ำท่วม)/.test(text);
  const hasOperational = /เปิดให้บริการแล้ว|เริ่มให้บริการแล้ว|เริ่มดำเนินงานแล้ว|เริ่มผลิตแล้ว|เริ่มส่งออกแล้ว|เปิดโรงพยาบาลแล้ว|เริ่มเปิดบริการแล้ว|ดำเนินงานแล้ว/.test(text) || hasPolicyMarketAction;
  const hasImplementing = /กำลังดำเนินการ|อยู่ระหว่างก่อสร้าง|เริ่มดำเนินการแล้ว|เริ่มบังคับใช้แล้ว|ได้เริ่มก่อสร้าง|กำลังติดตั้ง/.test(text);
  const hasApproved = /อนุมัติ|ผ่านกฎหมาย|จัดสรรงบประมาณ|ลงนามสัญญา|อนุมัติงบ|ผ่านความเห็นชอบ/.test(text);
  // Strong facts in the source can upgrade a conservative AI label; aspirations cannot.
  const futureLanguage = /เสนอ|วางแผน|เตรียม|อาจจะ|คาดว่า|ตั้งเป้า/.test(text);
  if ((hasRealized || hasPolicyMarketAction || (hasFactualShock && !futureLanguage)) && ['proposal', 'announced', 'approved', 'implementing', 'operational', 'realized'].includes(requested)) return 'realized';
  if (hasOperational && ['proposal', 'announced', 'approved'].includes(requested)) return 'operational';
  if (hasImplementing && ['proposal', 'announced'].includes(requested)) return 'implementing';
  if (requested === 'realized') return hasOperational ? 'operational' : hasImplementing ? 'implementing' : hasApproved ? 'approved' : 'announced';
  if (requested === 'operational') return hasOperational ? 'operational' : hasImplementing ? 'implementing' : hasApproved ? 'approved' : 'announced';
  if (requested === 'implementing') return hasImplementing ? 'implementing' : hasApproved ? 'approved' : 'announced';
  if (Object.hasOwn(STAGE, requested)) return requested;
  if (hasRealized) return 'realized';
  if (hasOperational) return 'operational';
  if (hasImplementing) return 'implementing';
  if (hasApproved) return 'approved';
  if (/ประกาศ|นโยบาย|ส่งเสริม|มุ่งหวัง|มีแผน|ตั้งเป้า|เตรียม/.test(text)) return 'announced';
  return 'announced';
}
function inferScale(issue, factor, text) {
  const requested = pick(issue, ['scale'], '');
  const systemicEvidence = /ทั้งระบบการเงิน|ระบบธนาคารทั้งระบบ|กระทบเสถียรภาพมหภาค|วิกฤตดุลการชำระเงิน|หยุดชะงักทั้งระบบเศรษฐกิจ/.test(text);
  const relativeEvidence = /\d+(?:[.,]\d+)?\s*%\s*(?:ของ\s*)?(?:gdp|ผลผลิตมวลรวม)|คิดเป็น.{0,25}(?:gdp|ผลผลิตมวลรวม)|สัดส่วน.{0,20}(?:ทุนสำรอง|การส่งออก|งบประมาณ|gdp)/.test(text);
  if (systemicEvidence && ['large', 'systemic'].includes(requested)) return 'systemic';
  if (relativeEvidence && requested === 'systemic') return 'systemic';
  if (relativeEvidence && requested === 'large') return 'large';
  if (relativeEvidence && requested === 'medium') return 'medium';
  if (requested === 'micro' || /โครงการนำร่อง|เฉพาะพื้นที่|โรงพยาบาลแห่งเดียว|ท้องถิ่น|หนึ่งจังหวัด/.test(text)) return 'micro';
  if (requested === 'small') return 'small';
  // If no denominator or explicit system-wide evidence exists, do not trust an AI
  // label of medium/large based only on a national scope or ambitious wording.
  return 'small';
}
function inferFlow(issue, factor, stage, text) {
  const requested = pick(issue, ['flow_evidence'], '');
  const hasObserved = /รายได้จริง|ยอดนักท่องเที่ยว|จำนวนผู้ป่วยต่างชาติ|รายรับจากนักท่องเที่ยว|รายได้ส่งออก|มูลค่าการส่งออก|เงินลงทุนที่เข้ามา|เงินทุนไหลเข้า|ยอดการลงทุน|ยอดนำเข้า|ยอดสั่งซื้อจริง|ผลประกอบการ|สถิติ.*(?:รายได้|ผู้ป่วย|นักท่องเที่ยว|ส่งออก)|เริ่มรับผู้ป่วยต่างชาติ|ธนาคารกลาง.{0,30}(?:ปรับขึ้น|ปรับลด|ขึ้นอัตรา|ลดอัตรา|แทรกแซง)|ขึ้นอัตราดอกเบี้ยนโยบาย|ลดอัตราดอกเบี้ยนโยบาย|แทรกแซงตลาดเงินตรา|ขายเงินสำรอง|ซื้อเงินสำรอง|เริ่มโจมตี|ยึดครอง|เริ่มคว่ำบาตร|มีผลบังคับใช้/.test(text);
  const hasQuantified = /\d[\d,.]*\s*(?:ล้าน|พันล้าน|ล้านล้าน|%|ร้อยละ|คน|ราย|ดอลลาร์|usd|eur|บาท|เตียง|ผู้ป่วย|นักท่องเที่ยว)/.test(text)
    && hasObserved;
  if (issue?.accepted_event === true) return hasQuantified ? 'quantified' : 'observed';
  if (requested === 'quantified') return hasQuantified ? 'quantified' : hasObserved ? 'observed' : stage === 'operational' || stage === 'implementing' ? 'execution' : 'planned';
  if (requested === 'observed') return hasObserved ? 'observed' : stage === 'operational' || stage === 'implementing' ? 'execution' : 'planned';
  if (requested === 'execution') return stage === 'operational' || stage === 'implementing' ? 'execution' : 'planned';
  if (['intent', 'planned'].includes(requested) && hasQuantified) return 'quantified';
  if (['intent', 'planned'].includes(requested) && hasObserved) return 'observed';
  if (Object.hasOwn(FLOW, requested)) return requested;
  if (hasQuantified) return 'quantified';
  if (hasObserved) return 'observed';
  if (stage === 'operational' || stage === 'implementing') return 'execution';
  if (stage === 'approved') return 'planned';
  return 'intent';
}
function inferScope(issue, factor) {
  const valid = pick(issue, ['scope'], '');
  const targetCodes = new Set([...(Array.isArray(issue?.affected) ? issue.affected : []), ...(Array.isArray(issue?.related) ? issue.related : [])].map(x => String(x).toUpperCase()));
  // Do not label a one-country domestic policy as global unless the source identifies cross-border exposure.
  if (valid === 'global' && targetCodes.size <= 1 && /นโยบาย|มาตรการ|ส่งเสริม|แผนพัฒนา/.test(words([issue?.headline, issue?.detail].join(' ')))) return 'domestic';
  return Object.hasOwn(SCOPE, valid) ? valid : 'domestic';
}
function inferChannel(issue, factor, text) {
  const fromFactor = pick(factor, ['channel', 'fx_channel'], '');
  const listed = Array.isArray(issue?.fx_channels) ? issue.fx_channels.map(x => String(x).toLowerCase()) : [];
  // The issue extractor is the evidence gate. An explicit 'none' or missing/invalid list
  // cannot be overridden by a currency model merely naming a channel in its own factor.
  if (listed.length && listed.every(x => x === 'none')) return 'none';
  const valid = listed.filter(x => Object.hasOwn(CHANNEL, x) && x !== 'none');
  if (valid.length) return Object.hasOwn(CHANNEL, fromFactor) && valid.includes(fromFactor) ? fromFactor : valid[0];
  if (listed.length) return 'none';
  // Compatibility path for older issue records: infer only from concrete source wording,
  // never from the AI factor label/channel alone.
  if (/ธนาคารกลาง.{0,35}(?:ปรับขึ้น|ปรับลด|ขึ้นอัตรา|ลดอัตรา)|ขึ้นอัตราดอกเบี้ยนโยบาย|ลดอัตราดอกเบี้ยนโยบาย|ปรับอัตราดอกเบี้ย.{0,20}(?:เป็น|จาก)/.test(text)) return 'policy_rate_differential';
  if (/แทรกแซงตลาดเงินตรา|แทรกแซงค่าเงิน|ขายเงินสำรอง|ซื้อเงินสำรอง|เปลี่ยนแปลงทุนสำรอง/.test(text)) return 'fx_intervention';
  if (/ควบคุมเงินทุน|จำกัดการโอนเงิน|ห้ามโอนเงินออก|ผูกค่าเงิน|ตรึงค่าเงิน/.test(text)) return 'capital_controls';
  if (/ภาษีนำเข้า|อากรขาเข้า|อากรนำเข้า|ภาษีส่งออก|โควตา|ห้ามนำเข้า|ห้ามส่งออก|จำกัดการนำเข้า|จำกัดการส่งออก|ระงับการนำเข้า|ระงับการส่งออก/.test(text)) return 'trade_policy';
  if (/ขึ้นภาษี|ลดภาษี|ปรับภาษี|งบประมาณขาดดุล|เพิ่มงบประมาณ|ลดงบประมาณ|มาตรการคลัง/.test(text)) return 'fiscal_policy';
  if (/ผู้ป่วยต่างชาติ|นักท่องเที่ยวต่างชาติ|รายรับจากนักท่องเที่ยว|รายได้จากผู้ป่วยต่างชาติ|รายรับบริการจากต่างชาติ/.test(text)) return 'services_exports';
  if (/รายได้ส่งออก|มูลค่าการส่งออก|ยอดส่งออกจริง|คำสั่งซื้อส่งออก/.test(text)) return 'goods_exports';
  if (/ยอดนำเข้า|มูลค่าการนำเข้า|ต้นทุนนำเข้าที่เพิ่ม|ต้นทุนนำเข้าที่ลด/.test(text)) return 'import_demand';
  if (/เงินลงทุนจากต่างประเทศ|เงินลงทุนที่เข้ามา|เงินทุนไหลเข้า|นักลงทุนต่างชาติ.{0,30}(?:ลงทุนจริง|เข้าซื้อ)/.test(text)) return 'foreign_direct_investment';
  if (/ซื้อพันธบัตร|ขายพันธบัตร|เงินทุนหลักทรัพย์ไหลเข้า|เงินทุนหลักทรัพย์ไหลออก/.test(text)) return 'portfolio_flows';
  if (/เริ่มคว่ำบาตร|คว่ำบาตร.{0,25}มีผล|ถูกคว่ำบาตร|ปิดพรมแดนแล้ว|ปิดช่องแคบแล้ว|เกิดการโจมตี|เริ่มโจมตี|ถูกโจมตี|โจมตีทางไซเบอร์|ยึดครองแล้ว|วิกฤตการเงิน|ระบบธนาคาร.{0,25}หยุดชะงัก/.test(text)) return 'risk_premium';
  if (/ราคาน้ำมัน|ราคาก๊าซ|ราคาแร่|สินค้าโภคภัณฑ์/.test(text)) return 'commodity_terms_of_trade';
  if (/ห่วงโซ่อุปทาน|การผลิตหยุดชะงัก|ขาดแคลนวัตถุดิบ/.test(text)) return 'supply_chain';
  return 'none';
}

// v3.4.0 (Fix 1): every ACCEPTED policy announcement / proclamation / dice-roll result
// must produce a NONZERO exchange-rate impact (sign preserved from the AI factor,
// magnitude moderate — proportional to the economic score, never zero, never huge).
// Generic aspirational "promotion" prose is still discounted in scoreEconomicMateriality
// (test-policy / test-economic-scoring constraints), but once an issue is accepted into
// the run and the AI attributes a signed effect to it, the floor below guarantees it
// moves the spot rate instead of being multiplied down to ~0 by the old harsh caps.
export const POLICY_IMPACT_FLOOR = 0.10;
const POLICY_ROLL_KINDS = new Set(["policy", "roll", "proclamation", "announcement", "decree", "edict"]);
export function isPolicyRollIssue(issue = {}) {
  if (!issue || typeof issue !== "object") return false;
  if (POLICY_ROLL_KINDS.has(String(issue.kind || "").toLowerCase())) return true;
  if (String(issue.policy_type || "").trim() && String(issue.policy_type || "").toLowerCase() !== "none") return true;
  if (issue.roll_result != null || issue.dice_roll != null || issue.roll_value != null) return true;
  return false;
}

/** Returns a 0..1 score for the amount of an AI-proposed FX move justified by real economic transmission. */
export function scoreEconomicMateriality(issue = {}, factor = {}) {
  // Only source material counts as evidence; model-generated factor labels are not evidence.
  const text = stripNegated(words([issue.headline, issue.detail, issue.support, issue.title].join(' ')));
  let stage = inferStage(issue, factor, text);
  const scale = inferScale(issue, factor, text);
  let flow = inferFlow(issue, factor, stage, text);
  const scope = inferScope(issue, factor);
  const channel = inferChannel(issue, factor, text);
  const kind = pick(issue, ['kind'], 'other');
  const force = policyForce(issue, text);
  // A binding measure already in force acts on trade and capital flows now; it is not just an announcement.
  if (force.inForce) {
    if (['proposal', 'announced', 'approved', 'implementing'].includes(stage)) stage = 'operational';
    if (flow === 'intent' || flow === 'planned') flow = 'execution';
  }
  const stageScore = STAGE[stage];
  const scaleScore = SCALE[scale];
  const flowScore = FLOW[flow];
  const scopeScore = SCOPE[scope];
  const channelScore = CHANNEL[channel];

  if (!channelScore) return { score: 0, stage, scale, flow, scope, channel, reason: 'ไม่มีช่องทาง FX ที่ชัดเจน' };

  // Multiplicative by design: a policy announcement with only intended future flows
  // cannot receive a high score merely because the prose sounds ambitious.
  let score = stageScore * flowScore * (0.45 + 0.55 * scaleScore) * channelScore * (0.55 + 0.45 * scopeScore);

  // Domestic policy announcements without observed/quantified cross-border flows are capped.
  // This directly prevents stated goals (e.g. "make the currency stronger") becoming FX demand.
  const policyLike = kind === 'policy' || /นโยบาย|มาตรการ|ส่งเสริม|แผนพัฒนา/.test(text);
  if (policyLike && !force.inForce && ['proposal', 'announced', 'approved'].includes(stage) && ['intent', 'planned'].includes(flow)) {
    // Legislated-but-not-yet-effective binding measures keep a higher ceiling than aspirational promotion policy.
    const ceiling = stage === 'approved' ? (force.binding || force.enacted ? 0.10 : 0.04) : (force.binding ? 0.05 : 0.02);
    score = Math.min(score, ceiling);
  }
  // No numeric evidence of scale: do not treat an aspirational announcement as macro-critical.
  const numericEvidence = /\d[\d,.]*\s*(?:ล้าน|พันล้าน|ล้านล้าน|%|ร้อยละ|คน|ราย|ดอลลาร์|usd|eur|บาท|ผู้ป่วย|นักท่องเที่ยว)/.test(text)
    && /รายได้|รายรับ|ยอด|มูลค่า|ผู้ป่วย|นักท่องเที่ยว|ส่งออก|เงินลงทุน|เงินทุนไหล/.test(text);
  if (stage !== 'realized' && !numericEvidence && scale === 'small') score = Math.min(score, 0.025);

  score = clamp01(score);
  return {
    score: Number(score.toFixed(4)), stage, scale, flow, scope, channel,
    reason: score < 0.05 ? 'ผลยังเป็นแผนหรือคำประกาศ ยังไม่มีหลักฐานกระแสเงินตราต่างประเทศจริง' : 'ถ่วงน้ำหนักตามขนาด ขั้นดำเนินงาน และช่องทางเงินตราต่างประเทศ',
  };
}

/** Apply materiality to an AI proposal, weighted by its own factors. */
export function applyEconomicMateriality(changePct, factors = [], issues = [], acceptedEvents = []) {
  if (!Array.isArray(factors) || !factors.length) return { changePct: 0, score: 0, factors: [] };
  const byId = new Map((issues || []).map(x => [Number(x.id), x]));
  const byEventId = new Map((acceptedEvents || []).map(e => [Number(e.source_event_id), ({
    headline: e.title, detail: e.detail, kind: 'event', accepted_event: true,
    global_event_id: Number(e.global_event_id) || null,
    stage: 'realized', scale: 'small', scope: 'bilateral', flow_evidence: 'observed', fx_channels: []
  })]));
  // A shared world incident may have been accepted by several source countries.
  // Keep only the strongest factor for a given Global Event ID so one incident
  // cannot be multiplied merely because several countries accepted it.
  const uniqueFactors = [];
  const globalFactorIndex = new Map();
  for (const factor of factors) {
    const event = byEventId.get(Number(factor.source_event_id));
    const globalId = Number(event?.global_event_id) || 0;
    if (!globalId) { uniqueFactors.push(factor); continue; }
    if (!globalFactorIndex.has(globalId)) {
      globalFactorIndex.set(globalId, uniqueFactors.length);
      uniqueFactors.push(factor);
      continue;
    }
    const at = globalFactorIndex.get(globalId);
    const current = uniqueFactors[at];
    const strength = x => Math.abs(Number(x.effect_pct) || 0) * Math.max(0.05, Number(x.weight) || 0.05);
    if (strength(factor) > strength(current)) uniqueFactors[at] = factor;
  }
  const scored = uniqueFactors.map(f => {
    const issue = byId.get(Number(f.issue_id)) || byEventId.get(Number(f.source_event_id)) || {};
    const materiality = scoreEconomicMateriality(issue, f);
    const proposedEffect = Number(f.effect_pct) || 0;
    // v3.4.0 Fix 1: accepted policy/roll/proclamation items get a nonzero effective
    // materiality floor so their signed AI proposal always moves the spot rate.
    // Raw materiality (economic_score) is kept for audit; the floor only scales impact.
    const policyRoll = isPolicyRollIssue(issue);
    const effScore = policyRoll ? Math.max(materiality.score, POLICY_IMPACT_FLOOR) : materiality.score;
    return { ...f, proposed_effect_pct: Number(proposedEffect.toFixed(4)),
      effect_pct: Number((proposedEffect * effScore).toFixed(4)),
      economic_score: Number((materiality.score * 100).toFixed(1)),
      economic_effective_score: Number((effScore * 100).toFixed(1)),
      economic_policy_roll: policyRoll,
      economic_stage: materiality.stage,
      economic_scale: materiality.scale, economic_flow: materiality.flow, economic_channel: materiality.channel,
      economic_scope: materiality.scope, economic_basis: materiality.reason, _score: effScore };
  });
  const weighted = scored.map(f => ({ weight: Math.max(0.05, Math.abs(Number(f.proposed_effect_pct) || 0) * Math.max(0.05, Number(f.weight) || 0.05)), score: f._score }));
  const denominator = weighted.reduce((n, x) => n + x.weight, 0) || 1;
  const average = weighted.reduce((n, x) => n + x.weight * x.score, 0) / denominator;
  const globalEffectSum = list => list.reduce((sum, f) => {
    const event = byEventId.get(Number(f.source_event_id));
    return sum + (Number(event?.global_event_id) ? Number(f.effect_pct) || 0 : 0);
  }, 0);
  const raw = (Number(changePct) || 0) + globalEffectSum(uniqueFactors) - globalEffectSum(factors);
  const adjusted = raw * average;
  return { changePct: Number(adjusted.toFixed(4)), score: Number((average * 100).toFixed(1)), factors: scored.map(({ _score, ...f }) => f) };
}

export const _scoringTables = { STAGE, SCALE, FLOW, SCOPE, CHANNEL };

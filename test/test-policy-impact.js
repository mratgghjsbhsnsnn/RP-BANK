// v3.4.0 Fix 1: every accepted policy announcement / proclamation / dice-roll result
// must produce a NONZERO exchange-rate impact, with sign preserved.
// Run: node test-policy-impact.js  (no AI key / no network required)
import assert from "node:assert/strict";
import { applyEconomicMateriality, POLICY_IMPACT_FLOOR, isPolicyRollIssue } from "../src/economy/economic-scoring.js";

const mkFactor = (issue_id, effect_pct, channel = "fiscal_policy") => ({
  issue_id, channel, effect_pct, weight: 0.7, label: "test factor",
});

// --- Positive fixture: Government of the Republic of Sunpie 6-PHASE economic recovery plan (SPR) ---
const positivePolicy = {
  id: 101, kind: "policy", policy_type: "fiscal",
  headline: "รัฐบาลสาธารณรัฐซันพีประกาศแผนฟื้นฟูเศรษฐกิจ 6 ระยะ (6-PHASE economic recovery plan)",
  detail: "รัฐบาลประกาศแผนฟื้นฟูเศรษฐกิจ 6 ระยะ เพื่อกระตุ้นการลงทุน การส่งออก และความมั่นคงของเงิน SPR ทุกระยะมีงบประมาณชัดเจน",
  stage: "announced", scale: "medium", scope: "domestic", flow_evidence: "planned",
  fx_channels: [],   // ไม่มีช่องทาง FX ที่ AI ระบุ — เดิมจะได้ score=0 (ผลกระทบศูนย์)
  affected: ["SPR"],
};
const posFactor = mkFactor(101, +4.2, "fiscal_policy"); // AI เสนอ +4.2% สำหรับนโยบายเชิงบวกชัดเจน
const posResult = applyEconomicMateriality(4.2, [posFactor], [positivePolicy]);
assert.ok(isPolicyRollIssue(positivePolicy), "6-phase recovery proclamation must be recognised as policy/roll");
assert.ok(posResult.changePct > 0, `positive policy must yield POSITIVE nonzero rate delta, got ${posResult.changePct}`);
assert.ok(Math.abs(posResult.changePct) >= 0.05, `positive policy impact must be material, got ${posResult.changePct}`);
assert.ok(posResult.factors[0].economic_policy_roll === true, "factor must be flagged policy/roll");
assert.ok(posResult.factors[0].economic_effective_score >= POLICY_IMPACT_FLOOR * 100 - 1e-6, "effective score must reach the floor");

// --- Negative fixture: capital flight / trade war escalation proclamation ---
const negativePolicy = {
  id: 102, kind: "policy", policy_type: "trade",
  headline: "รัฐบาลประกาศควบคุมเงินทุนและห้ามส่งออกสินค้าอุตสาหกรรมหลัก",
  detail: "ประกาศควบคุมเงินทุนเคลื่อนย้ายออก และระงับการส่งออกสินค้าอุตสาหกรรมหลักทันที ทำให้เงินลงทุนต่างชาติถอยออก",
  stage: "announced", scale: "medium", scope: "domestic", flow_evidence: "planned",
  fx_channels: [],
  affected: ["SPR"],
};
const negFactor = mkFactor(102, -3.8, "capital_controls");
const negResult = applyEconomicMateriality(-3.8, [negFactor], [negativePolicy]);
assert.ok(negResult.changePct < 0, `negative policy must yield NEGATIVE nonzero rate delta, got ${negResult.changePct}`);
assert.ok(Math.abs(negResult.changePct) >= 0.05, `negative policy impact must be material, got ${negResult.changePct}`);

// --- Dice roll result (e.g. a roll that resolves an economic event) ---
const rollResult = { id: 103, kind: "roll", roll_result: "crit_success", headline: "ผลทอยเต๋า: โครงการขนส่งสำเร็จ", detail: "ทอยได้ 18 โครงการท่าเรือเสร็จก่อนกำหนด", fx_channels: [], affected: ["SPR"] };
assert.ok(isPolicyRollIssue(rollResult), "dice-roll result must be recognised as policy/roll");
const rollFactor = mkFactor(103, +2.5, "goods_exports");
const rollResultApplied = applyEconomicMateriality(2.5, [rollFactor], [rollResult]);
assert.ok(rollResultApplied.changePct > 0, "positive roll result must yield positive nonzero delta");

// --- Regression: a vague 'politics' promotion announcement (NOT kind=policy) stays strongly discounted ---
const vaguePolitics = {
  id: 201, kind: "politics",
  headline: "ส่งเสริมการท่องเที่ยวเชิงการแพทย์และสุขภาพ",
  detail: "กระทรวงประกาศใช้นโยบายส่งเสริมการท่องเที่ยวเชิงการแพทย์ เพื่อดึงดูดผู้ป่วยและนักลงทุนต่างชาติ แต่ยังไม่มีรายได้หรือเงินลงทุนที่เกิดขึ้นจริง",
  stage: "announced", scale: "small", scope: "domestic", flow_evidence: "planned",
  fx_channels: ["services_exports", "foreign_direct_investment"],
};
const vagueFactor = { issue_id: 201, channel: "services_exports", effect_pct: 6.31, weight: 0.8, label: "x" };
const vagueResult = applyEconomicMateriality(6.31, [vagueFactor], [vaguePolitics]);
assert.ok(Math.abs(vagueResult.changePct) < 0.1, `vague non-policy announcement must stay discounted, got ${vagueResult.changePct}`);
assert.ok(!vagueResult.factors[0].economic_policy_roll, "kind=politics must NOT be floored as policy/roll");

// --- Mixed run: one policy + one event; the policy contribution must not be zero ---
const mixed = applyEconomicMateriality(5.0, [
  { ...posFactor, issue_id: 101, effect_pct: +4.2 },
  { source_event_id: 42, channel: "policy_rate_differential", effect_pct: +0.8, weight: 1, label: "event" },
], [positivePolicy], [{ source_event_id: 42, title: "เหตุการณ์", detail: "d" }]);
assert.ok(mixed.changePct > 0, "mixed run with a positive policy must move up");
const policyFactorInMixed = mixed.factors.find(f => Number(f.issue_id) === 101);
assert.ok(policyFactorInMixed && Math.abs(policyFactorInMixed.effect_pct) > 0, "policy factor in a mixed run must keep a nonzero scaled effect");

console.log(`PASS policy-impact: positive=${posResult.changePct.toFixed(3)}% negative=${negResult.changePct.toFixed(3)}% roll=${rollResultApplied.changePct.toFixed(3)}% vague=${vagueResult.changePct.toFixed(3)}% (floor=${POLICY_IMPACT_FLOOR})`);

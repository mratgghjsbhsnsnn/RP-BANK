import assert from 'node:assert/strict';
import { scoreEconomicMateriality, applyEconomicMateriality } from '../src/economy/economic-scoring.js';

const medicalTourismAnnouncement = {
  id: 1,
  kind: 'politics',
  headline: 'ส่งเสริมการท่องเที่ยวเชิงการแพทย์และสุขภาพ',
  detail: 'กระทรวงประกาศใช้นโยบายส่งเสริมการท่องเที่ยวเชิงการแพทย์ เพื่อดึงดูดผู้ป่วยและนักลงทุนต่างชาติ แต่ยังไม่มีรายได้หรือเงินลงทุนที่เกิดขึ้นจริง',
  stage: 'announced', scale: 'small', scope: 'domestic', flow_evidence: 'planned',
  fx_channels: ['services_exports', 'foreign_direct_investment'],
};
const proposedFactor = {
  issue_id: 1, channel: 'services_exports', effect_pct: 6.31, weight: 0.8,
  label: 'อาจเพิ่มรายรับบริการจากผู้ป่วยต่างชาติ',
};

const announcementScore = scoreEconomicMateriality(medicalTourismAnnouncement, proposedFactor);
assert.equal(announcementScore.stage, 'announced');
assert.equal(announcementScore.flow, 'planned');
assert.ok(announcementScore.score <= 0.02, 'policy announcement must be strongly discounted');
const adjusted = applyEconomicMateriality(6.31, [proposedFactor], [medicalTourismAnnouncement]);
assert.ok(Math.abs(adjusted.changePct) < 0.1, 'unrealized medical tourism policy must not create a large immediate FX movement');
assert.ok(Math.abs(adjusted.changePct - 0.048) < 0.002, 'the sample-style 6.31% AI proposal must fall to roughly 0.05% before confidence haircut');
assert.ok(adjusted.factors[0].effect_pct < 0.1, 'carryover must use materiality-adjusted factor impact, not the raw AI proposal');

const unlinked = applyEconomicMateriality(6.31, [{ ...proposedFactor, issue_id: 99 }], [medicalTourismAnnouncement]);
assert.equal(unlinked.changePct, 0, 'a factor without a matching source issue must not invent an FX channel');
const noChannel = scoreEconomicMateriality({ ...medicalTourismAnnouncement, fx_channels: [] }, proposedFactor);
assert.equal(noChannel.score, 0, 'an AI factor channel cannot replace missing source-side FX evidence');

const noFxScore = scoreEconomicMateriality({
  ...medicalTourismAnnouncement,
  detail: 'กระทรวงเปิดโครงการอบรมบุคลากรทางการแพทย์ให้ประชาชนในประเทศเท่านั้น',
  fx_channels: ['none'],
}, { ...proposedFactor, channel: 'services_exports' });
assert.equal(noFxScore.score, 0, 'explicit no-FX assessment must not be overridden by a factor');

const realizedMedicalTourism = {
  ...medicalTourismAnnouncement,
  detail: 'เริ่มให้บริการแล้ว มีผู้ป่วยต่างชาติ 5,000 ราย สร้างรายได้จริง 120 ล้านบาท และมีรายรับส่งออกบริการเพิ่มขึ้น',
  stage: 'realized', scale: 'medium', scope: 'bilateral', flow_evidence: 'quantified',
};
const realizedScore = scoreEconomicMateriality(realizedMedicalTourism, proposedFactor);
assert.ok(realizedScore.score > announcementScore.score * 10, 'realized and quantified exports must score materially higher than an announcement');

const acceptedEvent = { source_event_id: 42, title: 'ธนาคารกลางปรับขึ้นอัตราดอกเบี้ยนโยบาย', detail: 'ธนาคารกลางประกาศปรับขึ้นอัตราดอกเบี้ยนโยบาย 0.5 จุด มีผลทันที' };
const acceptedEventImpact = applyEconomicMateriality(2, [{ source_event_id: 42, channel: 'policy_rate_differential', effect_pct: 2, weight: 1 }], [], [acceptedEvent]);
assert.ok(acceptedEventImpact.score > 10, 'accepted AWB events must retain a validated source path for indirect FX analysis');
const unrecognizedEvent = applyEconomicMateriality(2, [{ source_event_id: 404, channel: 'policy_rate_differential', effect_pct: 2, weight: 1 }], [], [acceptedEvent]);
assert.equal(unrecognizedEvent.score, 0, 'unknown event IDs must not authorize an AI-invented FX source');

const sharedGlobalEvents = [
  { source_event_id: 51, global_event_id: 9001, title: 'เหตุการณ์เดียวกัน', detail: 'การหยุดชะงักของเส้นทางเดินเรือส่งผลต่อค่าขนส่ง', country: 'Alpha' },
  { source_event_id: 52, global_event_id: 9001, title: 'เหตุการณ์เดียวกัน', detail: 'การหยุดชะงักของเส้นทางเดินเรือส่งผลต่อค่าขนส่ง', country: 'Beta' },
];
const sharedGlobalImpact = applyEconomicMateriality(3, [
  { source_event_id: 51, channel: 'goods_exports', effect_pct: 1.2, weight: 0.7, label: 'ช่องทางส่งออกของ Alpha' },
  { source_event_id: 52, channel: 'goods_exports', effect_pct: 1.8, weight: 0.8, label: 'ช่องทางส่งออกของ Beta' },
], [], sharedGlobalEvents);
assert.equal(sharedGlobalImpact.factors.length, 1, 'multiple accepting countries must not multiply the same global incident');
assert.equal(sharedGlobalImpact.factors[0].source_event_id, 52, 'keep the strongest factor for the shared incident');
const singleSharedFactor = applyEconomicMateriality(1.8, [
  { source_event_id: 52, channel: 'goods_exports', effect_pct: 1.8, weight: 0.8, label: 'ช่องทางส่งออกของ Beta' },
], [], sharedGlobalEvents);
assert.equal(sharedGlobalImpact.changePct, singleSharedFactor.changePct, 'global incident factor duplication must be removed from both factor list and total AI change');

const policyRateShock = scoreEconomicMateriality({
  kind: 'policy', headline: 'ธนาคารกลางปรับขึ้นอัตราดอกเบี้ยนโยบาย',
  detail: 'ธนาคารกลางปรับขึ้นอัตราดอกเบี้ยนโยบาย 0.5 จุด',
  stage: 'realized', scale: 'medium', scope: 'bilateral', flow_evidence: 'observed',
}, { channel: 'policy_rate_differential', stage: 'realized', scale: 'medium', scope: 'bilateral', flow_evidence: 'observed' });
assert.ok(policyRateShock.score > 0.1, 'actual monetary policy action must retain a meaningful FX channel');

// Even a nationwide announcement does not become macro-critical solely because of geographic reach.
const noDenominatorScale = scoreEconomicMateriality({
  ...medicalTourismAnnouncement,
  scale: undefined,
  detail: 'รัฐบาลประกาศนโยบายทั่วประเทศเพื่อส่งเสริมกิจกรรมภายในประเทศ แต่ไม่มีข้อมูล GDP งบประมาณ รายรับ หรือเงินลงทุน',
}, proposedFactor);
assert.equal(noDenominatorScale.scale, 'small');

console.log('Economic scoring tests passed.');

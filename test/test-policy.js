import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { scoreEconomicMateriality as score } from "../src/economy/economic-scoring.js";
import { mergeIssues } from "../src/features/chatfilter.js";

const base = { kind: "policy", stage: "announced", scale: "medium", scope: "bilateral", flow_evidence: "planned", policy_type: "trade" };
const factor = channel => ({ channel });
const inForce = score({ ...base, headline: "ประเทศ A ขึ้นภาษีนำเข้า", detail: "ภาษีนำเข้าสินค้าเกษตรร้อยละ 25 มีผลบังคับใช้แล้วทุกด่าน", fx_channels: ["trade_policy"], policy_status: "in_force" }, factor("trade_policy"));
const enacted = score({ ...base, stage: "approved", headline: "ผ่านกฎหมายภาษีนำเข้า", detail: "สภาผ่านกฎหมายภาษีนำเข้าสินค้าเกษตร ยังไม่มีผลบังคับใช้", fx_channels: ["trade_policy"], policy_status: "enacted" }, factor("trade_policy"));
const future = score({ ...base, headline: "เตรียมขึ้นภาษีนำเข้า", detail: "รัฐบาลวางแผนจะขึ้นภาษีนำเข้าสินค้าเกษตรในอนาคต", fx_channels: ["trade_policy"], policy_status: "proposed" }, factor("trade_policy"));
const promo = score({ ...base, headline: "ส่งเสริมท่องเที่ยว", detail: "รัฐบาลประกาศนโยบายส่งเสริมการท่องเที่ยวทั่วประเทศ", fx_channels: ["services_exports"], policy_status: "proposed" }, factor("services_exports"));
const capital = score({ ...base, headline: "ควบคุมเงินทุน", detail: "ธนาคารกลางประกาศควบคุมเงินทุนเคลื่อนย้ายออก มีผลบังคับใช้แล้ว", fx_channels: ["capital_controls"], policy_status: "in_force" }, factor("capital_controls"));

assert.ok(inForce.score > 0.15, "นโยบายภาษีที่บังคับใช้แล้วต้องมีน้ำหนักจริง");
assert.ok(capital.score > 0.15, "การควบคุมเงินทุนที่บังคับใช้แล้วต้องมีน้ำหนักจริง");
assert.ok(enacted.score < inForce.score / 5, "กฎหมายที่ผ่านแต่ยังไม่มีผลต้องมีน้ำหนักต่ำกว่าที่บังคับใช้แล้วมาก");
assert.ok(future.score <= 0.02 && promo.score <= 0.02, "แผน/คำประกาศส่งเสริมยังถูกลดน้ำหนักตามเดิม");
assert.equal(enacted.stage, "approved", "'ยังไม่มีผลบังคับใช้' ต้องไม่ถูกอ่านเป็นมีผลบังคับใช้");
assert.equal(inForce.channel, "trade_policy");

// ผสานประเด็นนโยบายจากหลายชุด: สถานะที่เข้มกว่าชนะ
const merged = mergeIssues([
  { headline: "ภาษีนำเข้าใหม่", kind: "policy", policy_type: "trade", policy_status: "proposed", credibility: 0.8, relevance: 0.8, msgs: [1], affected: ["AAA"] },
  { headline: "ภาษีนำเข้าใหม่", kind: "policy", policy_type: "trade", policy_status: "in_force", credibility: 0.9, relevance: 0.9, msgs: [7], affected: ["AAA"] },
]);
assert.equal(merged.length, 1);
assert.equal(merged[0].policy_status, "in_force");

const index = await readFile(new URL("../index.js", import.meta.url), "utf8");
// ประเด็นนโยบายจากหลายชุดถูกผสานก่อนประเมินค่าเงิน และสถานะที่เข้มกว่าชนะ (ดูเทสต์นโยบายต่อ: test-policy-impact.js)
assert.match(index, /import \{[^}]*\bmergeIssues\b[^}]*\} from "\.\/chatfilter\.js"/);
assert.match(index, /issues = mergeIssues\(answers\.flatMap/);
assert.match(index, /cleanIssue\(x\)/, "ประเด็นผิดรูปแบบถูกข้ามเป็นรายข้อ");
console.log("PASS policy: in-force policies weighted, promotion still discounted, negation safe, merged issues keep the stricter status");

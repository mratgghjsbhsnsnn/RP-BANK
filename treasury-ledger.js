// บัญชีเงินคลัง v5.5: เบิก (draw) · ถอน (withdraw จากทุนสำรอง/กองทุน) · ฝาก (deposit) · โอน (transfer) · ปรับยอดโดยผู้ดูแล · คืนรายการ
// และ "หักเงินอัตโนมัติทันที" เมื่อผู้เล่นโรลเพลย์ใช้เงินของรัฐ (อ่านข้อความโรลของเจ้าของสกุลเงิน)
// ยอดคงเหลืออยู่ที่ economies.treasury (เงินคลังสุทธิ) และ cash (เงินสดรวม) · ทุกรายการลง treasury_ledger และกระทบสูตรเศรษฐกิจจริง
import { q, qBatch, sq, askGemini, dm, ctx, COL, foot } from "./lib.js";
import { randomUUID } from "node:crypto";
import { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } from "discord.js";
import { RULES } from "./rules.js";
import * as economy from "./economy.js";
import { localSpendingFlow } from "./economy-accounting.js";
import { sendRpSpendPrompt } from "./treasury-rp-prompt.js";

const R = RULES.treasury.rp, usd = economy.usd;
const sqn = v => (v == null ? "NULL" : sq(String(v)));
const num = n => (Number.isFinite(Number(n)) ? String(+Number(n).toPrecision(12)) : "0");
export const CATS = { defense: "กลาโหมและความมั่นคง", edu: "การศึกษา", health: "สาธารณสุข", infra: "โครงสร้างพื้นฐาน", welfare: "สวัสดิการ", admin: "บริหารราชการ", other: "อื่นๆ" };
// รายจ่ายที่เข้าสู่เศรษฐกิจ: กระตุ้นอุปสงค์เล็กน้อย (ตัวคูณ 0.5 ของสัดส่วน GDP สูงสุด +2) และบางหมวดเพิ่มกองทุนลงทุน (ช่วยการเติบโต)
const POOL = { infra: 0.4, edu: 0.35, health: 0.3, defense: 0.1, welfare: 0.1, admin: 0.05, other: 0.1 };

export async function ownCurrency(uid) {
  return (await q("select code,country,name,owner_id from currencies where owner_id=? and coalesce(kind,'rp')='rp' order by created_at limit 1", [uid]))[0] || null;
}

// รายการเดียว: ปรับเงินคลัง + บันทึกบัญชี (+ ผลต่อเศรษฐกิจกรณีรายจ่าย) ในคำสั่ง SQL ชุดเดียว
export async function postEntry({ code, kind, signed, category = null, purpose = "", counter = null, by = "", source = "cmd", ref = null, overdraft = false, sets = "", spend = false }) {
  code = String(code).toUpperCase();
  const e = await economy.loadEco(code);
  if (!e) return { ok: false, why: `${code} ยังไม่ได้ตั้งค่าข้อมูลเศรษฐกิจ (/economy setup)` };
  if (ref && (await q("select id from treasury_ledger where ref=?", [ref])).length) return { ok: false, dup: true, why: "รายการนี้ถูกบันทึกแล้ว" };
  const bal = Number(e.treasury || 0), want = bal + signed;
  let newBal = want, shortfall = 0;
  if (want < 0) {
    if (!overdraft) return { ok: false, why: `เงินคลังสุทธิไม่พอ (มี ${usd(bal)} ต้องการ ${usd(-signed)}) · กู้ได้ที่ /economy borrow`, short: -want, before: bal };
    shortfall = -want; newBal = 0;                                   // ขาดเงิน: ออกพันธบัตรในประเทศชดเชยอัตโนมัติ (ตรงกับกลไกคลังขาดเงินของระบบ)
  }
  const st = [];
  let upd = `treasury=${num(newBal)}, cash=max(0,coalesce(cash,0)+${num(signed + shortfall)})`;
  let circulation = 0;
  if (spend && signed < 0) {
    const out = -signed, pct = out / e.gdp * 100;
    // เงินที่เบิกจากคลังไม่ได้หายไป: คืนเข้าสู่เงินหมุนเวียนของครัวเรือน/ธุรกิจในประเทศ
    const flow = localSpendingFlow(out);
    circulation = flow.circulation;
    upd += `, money=coalesce(money,0)+${num(flow.moneySupplyDelta)}, shock=min(8,coalesce(shock,0)+${num(Math.min(2, 0.5 * pct))}), invest_pool=coalesce(invest_pool,0)+${num(out * (POOL[category] ?? POOL.other))}`;
  }
  if (sets) upd += ", " + sets;
  st.push(`update economies set ${upd} where code=${sq(code)};`);
  if (shortfall > 0) {
    const m = economy.metrics(e, await economy.loadDebts(code));
    st.push(`insert into econ_debts (code,kind,lender,principal,rate,purpose) values (${sq(code)},'domestic',NULL,${num(shortfall)},${num(economy.baseRate ? economy.baseRate("domestic", e, e.rating) : 5)},'auto');`);
    st.push(`insert into econ_log (code,kind,amount,detail) values (${sq(code)},'borrow',${num(shortfall)},${sq("auto/ชดเชยรายจ่ายนอกงบ " + usd(shortfall))});`);
  }
  st.push(`insert into treasury_ledger (code,kind,amount,signed,balance_after,category,purpose,counter,by_id,source,ref,circulation) values (${sq(code)},${sq(kind)},${num(Math.abs(signed))},${num(signed)},${num(newBal)},${sqn(category)},${sq(String(purpose).slice(0, 300))},${sqn(counter)},${sq(String(by))},${sq(source)},${sqn(ref)},${num(circulation)});`);
  await q(st.join("\n"));
  const id = (await q("select max(id) as id from treasury_ledger where code=?", [code]))[0]?.id;
  return { ok: true, id, balance: newBal, before: bal, shortfall };
}

// เบิกงบ (ใช้จ่ายตามหมวด) — เงินคลังไม่พอให้ปฏิเสธ
export const draw = (code, amount, purpose, category, by) =>
  postEntry({ code, kind: "draw", signed: -amount, category: CATS[category] ? category : "other", purpose, by, spend: true });

// ถอนเข้าคลังจากทุนสำรองระหว่างประเทศ/กองทุนลงทุน (ทุนสำรองลดลง ส่งผลต่อค่าเงิน)
export async function withdrawFrom(code, source, amount, by) {
  code = String(code).toUpperCase();
  const e = await economy.loadEco(code); if (!e) return { ok: false, why: "ยังไม่ได้ตั้งค่าข้อมูลเศรษฐกิจ" };
  const col = source === "invest" ? "invest_pool" : "reserves", have = Number(e[col] || 0);
  const floor = col === "reserves" ? 0.02 * e.gdp : 0, can = Math.max(0, have - floor);
  if (amount > can) return { ok: false, why: `ถอนจาก${col === "reserves" ? "ทุนสำรอง" : "กองทุนลงทุน"}ได้ไม่เกิน ${usd(can)}${col === "reserves" ? " (ต้องเหลือสำรองขั้นต่ำ 2% ของ GDP)" : ""}` };
  return postEntry({ code, kind: "withdraw", signed: +amount, category: col === "reserves" ? "reserves" : "invest", purpose: `ถอนจาก${col === "reserves" ? "ทุนสำรอง" : "กองทุนลงทุน"}เข้าคลัง`, by, sets: `${col}=${col}-${num(amount)}` });
}
// ฝากจากคลังเข้าทุนสำรอง/กองทุนลงทุน
export async function depositTo(code, target, amount, by) {
  const col = target === "invest" ? "invest_pool" : "reserves";
  return postEntry({ code, kind: "deposit", signed: -amount, category: col === "reserves" ? "reserves" : "invest", purpose: `ฝากเข้า${col === "reserves" ? "ทุนสำรอง" : "กองทุนลงทุน"}`, by, sets: `${col}=coalesce(${col},0)+${num(amount)}` });
}
// ธุรกรรม FX แยกจากเงินคลัง: รับเงินตราต่างประเทศเข้าทุนสำรอง หรือใช้ USD ซื้อคืนสกุลเงินและดูดซับปริมาณเงิน
export async function fxOperation(code, action, amount, purpose, by) {
  code = String(code || "").toUpperCase();
  amount = Number(amount);
  if (!(amount > 0) || !Number.isFinite(amount)) return { ok: false, why: "จำนวนเงินต้องมากกว่า 0 USD" };
  const e = await economy.loadEco(code);
  if (!e) return { ok: false, why: `${code} ยังไม่ได้ตั้งค่าข้อมูลเศรษฐกิจ (/economy setup)` };
  const id = randomUUID().replace(/-/g, "").slice(0, 20);
  const ref = `fx:${id}`;
  const bal = Number(e.treasury || 0);
  if (action === "reserve_in") {
    await qBatch([
      `update economies set reserves=coalesce(reserves,0)+${num(amount)} where code=${sq(code)};`,
      `insert into treasury_ledger (code,kind,amount,signed,balance_after,category,purpose,by_id,source,ref,circulation)
        values (${sq(code)},'fx_reserve_in',${num(amount)},0,${num(bal)},'fx',${sq(String(purpose || "เงินตราต่างประเทศไหลเข้าทุนสำรอง").slice(0,300))},${sq(by)},'cmd',${sq(ref)},0);`,
      `insert into econ_log (code,kind,amount,detail) values (${sq(code)},'fx_reserve_in',${num(amount)},${sq(String(purpose || "เงินตราต่างประเทศไหลเข้าทุนสำรอง").slice(0,300))});`,
    ]);
    return { ok: true, action, amount, reserves: Number(e.reserves || 0) + amount, treasury: bal, id: ref };
  }
  if (action !== "intervention") return { ok: false, why: "ไม่รู้จักประเภทธุรกรรม FX" };
  const floor = Math.max(0, Number(e.gdp || 0) * 0.02);
  const available = Math.max(0, Number(e.reserves || 0) - floor);
  const money = Math.max(0, Number(e.money || 0));
  const cap = Math.min(available, money * 0.2);
  if (amount > cap) return { ok: false, why: `ซื้อคืนได้ไม่เกิน ${usd(cap)} ต่อรายการ (ทุนสำรองที่ใช้ได้ ${usd(available)} หลังกันสำรองขั้นต่ำ 2% GDP และไม่เกิน 20% ของปริมาณเงิน)` };
  // ปริมาณเงินในระบบจัดเก็บเป็นมูลค่าเทียบ USD จึงดูดกลับในมูลค่าเดียวกับ USD ที่ใช้ซื้อคืน
  const impactPct = Math.max(0.03, Math.min(1.5, 0.35 * amount / Math.max(1, money) * 100));
  await qBatch([
    `update economies set reserves=max(0,coalesce(reserves,0)-${num(amount)}), money=max(0,coalesce(money,0)-${num(amount)}) where code=${sq(code)};`,
    `insert into treasury_ledger (code,kind,amount,signed,balance_after,category,purpose,by_id,source,ref,circulation)
      values (${sq(code)},'fx_intervention',${num(amount)},0,${num(bal)},'fx',${sq(String(purpose || "ธนาคารกลางซื้อคืนสกุลเงิน").slice(0,300))},${sq(by)},'cmd',${sq(ref)},${num(-amount)});`,
    `insert into econ_log (code,kind,amount,detail) values (${sq(code)},'fx_intervention',${num(amount)},${sq(`ใช้ทุนสำรองซื้อคืนและดูดซับเงินหมุนเวียน · ${String(purpose || "").slice(0,220)}`)});`,
  ]);
  let phaseError = null;
  try {
    const phases = await import("./phases.js");
    await phases.scheduleSrc(ref, code, impactPct, "ธนาคารกลางใช้ทุนสำรองซื้อคืนสกุลเงินและดูดซับสภาพคล่อง", "FX intervention");
  } catch (err) { phaseError = err.message; console.error("treasury.fxOperation phase:", err.message); }
  return { ok: true, action, amount, reserves: Number(e.reserves || 0) - amount, money: money - amount, treasury: bal, impactPct, id: ref, phaseError };
}
// โอนให้ประเทศอื่น (หักผู้ส่ง เพิ่มผู้รับ ทันที)
export async function transfer(from, to, amount, purpose, by) {
  from = String(from).toUpperCase(); to = String(to).toUpperCase();
  if (from === to) return { ok: false, why: "โอนให้ตัวเองไม่ได้" };
  const eTo = await economy.loadEco(to); if (!eTo) return { ok: false, why: `${to} ยังไม่ได้ตั้งค่าข้อมูลเศรษฐกิจ รับเงินโอนไม่ได้` };
  const a = await postEntry({ code: from, kind: "transfer_out", signed: -amount, category: "transfer", purpose, counter: to, by });
  if (!a.ok) return a;
  const b = await postEntry({ code: to, kind: "transfer_in", signed: +amount, category: "transfer", purpose, counter: from, by });
  const owner = (await q("select owner_id from currencies where code=?", [to]))[0]?.owner_id;
  if (owner) dm(owner, { embeds: [new EmbedBuilder().setColor(COL.up).setTitle(`ได้รับเงินโอนเข้าคลัง ${to}`).setDescription(`จาก **${from}** จำนวน **${usd(amount)}**${purpose ? `\nวัตถุประสงค์: ${purpose}` : ""}\nเงินคลังสุทธิใหม่ ${usd(b.balance)}`).setFooter(foot())] }).catch(() => {});
  return { ok: true, from: a, to: b };
}
// ผู้ดูแลปรับยอด (เครดิต/เดบิต) และคืนรายการ
export const adminAdjust = (code, signed, reason, by) => postEntry({ code, kind: signed >= 0 ? "credit" : "debit", signed, category: "admin", purpose: reason, by, source: "admin", overdraft: true });
export async function refund(id, by) {
  const r = (await q("select * from treasury_ledger where id=?", [Number(id)]))[0];
  if (!r) return { ok: false, why: `ไม่พบรายการ #${id}` };
  if (r.refunded) return { ok: false, why: "รายการนี้ถูกคืนไปแล้ว" };
  if (!["draw", "rp_spend", "credit", "debit"].includes(r.kind)) return { ok: false, why: "คืนได้เฉพาะรายการเบิก/หักจากโรล/ปรับยอดของผู้ดูแล (การโอนและการถอนให้ทำรายการย้อนกลับเอง)" };
  const undoCirculation = Math.max(0, Number(r.circulation) || 0);
  const res = await postEntry({ code: r.code, kind: "refund", signed: -r.signed, category: r.category,
    purpose: `คืนรายการ #${r.id}: ${r.purpose || ""}`, by, source: "admin", ref: `refund:${r.id}`, overdraft: true,
    sets: undoCirculation > 0 ? `money=max(0,coalesce(money,0)-${num(undoCirculation)})` : "" });
  if (res.ok) await q("update treasury_ledger set refunded=1 where id=?", [r.id]);
  return res;
}
// ชำระหนี้จากโรล: หักเงินคลังแล้วลดเงินต้นจริง (ในประเทศดอกเบี้ยสูงสุดก่อน แล้วค่อยต่างประเทศ)
export async function payDown(code, amount) {
  const debts = (await economy.loadDebts(code)).filter(d => d.status !== "repaid").sort((a, b) => (a.kind === "domestic" ? 0 : 1) - (b.kind === "domestic" ? 0 : 1) || b.rate - a.rate);
  let left = amount, paid = 0; const st = [];
  for (const d of debts) {
    if (left <= 0) break; const p = Math.min(d.principal, left); left -= p; paid += p;
    st.push(d.principal - p < 1 ? `update econ_debts set principal=0,status='repaid' where id=${Number(d.id)};` : `update econ_debts set principal=${num(d.principal - p)} where id=${Number(d.id)};`);
  }
  if (st.length) await q(st.join("\n"));
  return paid;
}
export const recent = async (code, n = 10) => q("select * from treasury_ledger where code=? order by id desc limit ?", [String(code).toUpperCase(), Math.min(25, n)]);
export const yearTotals = async code => (await q("select kind,category,coalesce(sum(amount),0) as s,count(*) as n from treasury_ledger where code=? and created_at>=datetime('now','-48 hour') group by kind,category", [String(code).toUpperCase()]));

// ================= หักอัตโนมัติจากการโรลที่ใช้เงิน =================
const UNITS = [["ล้านล้าน", 1e12], ["พันล้าน", 1e9], ["หมื่นล้าน", 1e10], ["แสนล้าน", 1e11], ["ล้าน", 1e6], ["แสน", 1e5], ["หมื่น", 1e4], ["พัน", 1e3], ["trillion", 1e12], ["billion", 1e9], ["million", 1e6], ["thousand", 1e3], ["tn", 1e12], ["bn", 1e9], ["mn", 1e6], ["t", 1e12], ["b", 1e9], ["m", 1e6], ["k", 1e3]];
const esc = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// ดึงจำนวนเงินจากข้อความ: ต้องมีหน่วยสกุลเงินกำกับ (ดอลลาร์/USD/$ หรือสกุลเงินของผู้โรลเอง) คืนค่า USD
export function extractAmounts(text, cur) {
  const t = String(text).replace(/,/g, "");
  const names = [cur?.code, cur?.name].filter(x => x && String(x).length >= 2).map(esc);
  const unitRe = UNITS.map(([u]) => esc(u)).join("|");
  const curRe = `(?<usd>usd|us\\$|\\$|ดอลลาร์|ดอลล่าร์|เหรียญสหรัฐ|เหรียญ)${names.length ? `|(?<own>${names.join("|")})` : ""}`;
  const re = new RegExp(`(?:(?<pre>\\$)\\s*)?(?<n>\\d+(?:\\.\\d+)?)\\s*(?<u>${unitRe})?\\s*(?:${curRe})?`, "gi");
  const out = [];
  for (const m of t.matchAll(re)) {
    const g = m.groups; if (!g.n) continue;
    let v = parseFloat(g.n); const u = (g.u || "").toLowerCase();
    const mult = (UNITS.find(([w]) => w.toLowerCase() === u) || [0, 1])[1]; v *= mult;
    const isUsd = !!(g.usd || g.pre), isOwn = !!g.own;
    if (!isUsd && !isOwn) continue;                                   // ไม่ระบุสกุล = กำกวม ไม่หัก
    const usdV = isOwn ? v * (Number(cur?.rate) || 0) : v;
    if (usdV > 0) out.push({ usd: usdV, raw: m[0].trim() });
  }
  return out;
}
const SPEND_RE = /(ซื้อ|จัดซื้อ|สั่งซื้อ|จ่าย|ชำระ|ลงทุน|ก่อสร้าง|สร้าง|ซ่อม|พัฒนา|อนุมัติงบ|จัดสรรงบ|ใช้งบ|ใช้เงิน|ใช้จ่าย|ทุ่มเงิน|ควักเงิน|บริจาค|มอบเงิน|ช่วยเหลือ|ให้ทุน|โอนเงิน|เบิกงบ|เบิกเงิน|ถอนเงิน|ตั้งงบ|อัดฉีด|ลงนามจัดซื้อ|spend|buy|purchase|pay\b)/i;
const DEBT_RE = /(ชำระหนี้|ใช้หนี้|ไถ่ถอนหนี้|คืนเงินกู้|ใช้คืนหนี้|ชำระเงินกู้|ผ่อนหนี้|repay)/i;
const HYPO_RE = /(อยากจะ|ถ้า|หาก|ควรจะ|ควร|เสนอ|วางแผน|กำลังพิจารณา|สมมติ|หรือไม่|ไหม|มั้ย|\?|ขอ|ลอง|ถามว่า)/;
const DONE_RE = /(แล้ว|เรียบร้อย|อนุมัติ|ประกาศ|ลงนาม|ได้จ่าย|โอนแล้ว|ชำระแล้ว|สั่ง|ดำเนินการ|ตัดสินใจ|ออกคำสั่ง)/;
const OOC_RE = /^\s*(\(\(|\/\/|\[ooc|ooc:)/i;
const CAT_HINT = [["defense", /(อาวุธ|กองทัพ|ทหาร|รถถัง|เครื่องบินรบ|เรือรบ|ขีปนาวุธ|กลาโหม|ความมั่นคง|ป้องกัน)/], ["edu", /(โรงเรียน|มหาวิทยาลัย|การศึกษา|ทุนการศึกษา|ครู)/], ["health", /(โรงพยาบาล|สาธารณสุข|วัคซีน|ยา|แพทย์|สุขภาพ)/], ["infra", /(ถนน|สะพาน|ท่าเรือ|สนามบิน|รถไฟ|ไฟฟ้า|ประปา|เขื่อน|โครงสร้างพื้นฐาน|ก่อสร้าง|ท่อ|อินเทอร์เน็ต)/], ["welfare", /(สวัสดิการ|เบี้ยยังชีพ|ช่วยเหลือ|บรรเทา|เยียวยา|บำนาญ|อุดหนุน)/]];
const guessCat = t => (CAT_HINT.find(([, re]) => re.test(t)) || ["other"])[0];

async function judge(text, cands, c) {
  const heur = () => { const spend = SPEND_RE.test(text) && (!HYPO_RE.test(text) || DONE_RE.test(text)); return { spend, index: 0, category: guessCat(text), summary: text.replace(/\s+/g, " ").slice(0, 80), confidence: spend ? 0.65 : 0 }; };
  if (!R.aiConfirm) return heur();
  try {
    const prompt = `ข้อความโรลเพลย์ของผู้เล่นประเทศ ${c.code}: """${text.slice(0, 600)}"""\nจำนวนเงินที่พบ: ${cands.map((x, k) => `[${k}] ${x.raw} = ${Math.round(x.usd)} USD`).join(" ; ")}\n` +
      `ตัดสินว่าข้อความนี้เป็นการ "ใช้จ่ายเงินของรัฐที่เกิดขึ้นแล้ว/ถูกสั่งแล้ว" ในเนื้อเรื่องหรือไม่ (ไม่ใช่การเสนอ ถาม วางแผนในอนาคต สมมติ รายรับ หรือการให้ข้อมูลเฉยๆ) ` +
      `ตอบ JSON เท่านั้น: {"spend":true|false,"index":ลำดับจำนวนเงินที่เป็นรายจ่ายหลัก,"category":"defense|edu|health|infra|welfare|admin|other","summary":"ไม่เกิน 80 ตัวอักษร","confidence":0-1}`;
    let res = await askGemini(prompt, true, { waitMs: 0 });
    if (typeof res === "string") res = JSON.parse(res.replace(/```json|```/g, "").trim());
    if (!res || typeof res.spend !== "boolean") return heur();
    return { spend: res.spend, index: clamp0(res.index, cands.length), category: CATS[res.category] ? res.category : guessCat(text), summary: String(res.summary || text).slice(0, 80), confidence: Number(res.confidence) || 0 };
  } catch { return heur(); }
}
const clamp0 = (i, n) => { i = Math.round(Number(i)); return Number.isFinite(i) && i >= 0 && i < n ? i : 0; };

// ---------- โรลที่ใช้เงิน → ส่งข้อความให้กดยืนยันก่อน (ไม่กด = โรลนั้นไม่เกิด ไม่มีผล) ----------
const fetchMsg = async (channelId, messageId) => { try { const ch = await ctx.bot.channels.fetch(channelId); return await ch.messages.fetch(messageId); } catch { return null; } };
const swapReact = async (msg, to) => { try { if (!msg) return; await msg.reactions.cache.get("⏳")?.users.remove(ctx.bot.user.id).catch(() => {}); if (to) await msg.react(to); } catch { /* ไม่มีสิทธิ์เพิ่มรีแอคชัน */ } };
const eventNote = text => q(`insert into events (channel,author,content,analyzed) values ('AWB','AWB SYSTEM',${sq(text)},0);`).catch(() => {});
const MIN = 60e3;

export const getPending = async id => (await q("select * from treasury_pending where id=?", [Number(id)]))[0] || null;

function promptPayload(row, e) {
  const after = Number(e?.treasury || 0) - row.amount;
  const emb = new EmbedBuilder().setColor(COL.gold).setTitle(`🧾 ยืนยันการใช้เงินของรัฐจากโรลนี้ไหม? · ${row.code}`)
    .setDescription([`**−${usd(row.amount)}** · ${row.is_debt ? "ชำระหนี้" : CATS[row.category] || "อื่นๆ"} · ${row.summary}`,
      `[ข้อความโรลที่ตรวจพบ](${row.msg_url})`,
      `เงินคลังสุทธิ ${usd(e?.treasury || 0)} → ${after >= 0 ? `**${usd(after)}**` : `**$0** (ขาด ${usd(-after)} ${row.is_debt ? "ชำระหนี้ไม่ได้" : "ออกพันธบัตรในประเทศชดเชยอัตโนมัติ"})`}`,
      `⏳ ต้องกดภายใน **${R.confirmMinutes} นาที** ถ้าไม่กด **โรลนี้ถือว่าไม่เกิดขึ้นและไม่มีผล** (ไม่หักเงิน ไม่กระทบเศรษฐกิจ)`].join("\n"))
    .setFooter({ text: `รายการรอยืนยัน #${row.id}` });
  const btns = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`tr:rpok:${row.id}`).setLabel("✅ ยืนยัน หักเงินคลัง").setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`tr:rpno:${row.id}`).setLabel("❌ ยกเลิก โรลนี้ไม่เกิดขึ้น").setStyle(ButtonStyle.Danger));
  return { embeds: [emb], components: [btns] };
}
const closedEmbed = (row, title, desc, color) => new EmbedBuilder().setColor(color).setTitle(`${title} · ${row.code}`).setDescription(desc).setFooter({ text: `รายการ #${row.id}` });

// ตัดเงินจริงเมื่อผู้เล่นยืนยัน (หรือเมื่อปิดโหมดยืนยัน)
async function settle(row, byId) {
  const e0 = await economy.loadEco(row.code);
  const res = await postEntry({ code: row.code, kind: "rp_spend", signed: -row.amount, category: row.is_debt ? "debt" : row.category, purpose: row.summary, by: byId || row.user_id, source: "rp", ref: row.ref, overdraft: !row.is_debt, spend: !row.is_debt });
  if (!res.ok) return res;
  const paid = row.is_debt ? await payDown(row.code, row.amount) : 0;
  await q("update treasury_pending set status='confirmed', decided_at=datetime('now'), result=? where id=?", [`หัก ${Math.round(row.amount)} คลังเหลือ ${Math.round(res.balance)}`, row.id]);
  await eventNote(`[AWB] ผู้เล่นประเทศ ${row.code} ยืนยันแล้ว: ${row.is_debt ? "ชำระหนี้" : "ใช้จ่าย"} ${usd(row.amount)} (${row.summary}) หักจากเงินคลังเรียบร้อย การโรลนี้เกิดขึ้นจริง`);
  const msg = await fetchMsg(row.channel_id, row.message_id);
  await swapReact(msg, "✅");
  await msg?.reply({ embeds: [new EmbedBuilder().setColor(COL.gold).setTitle(`🧾 หักเงินคลัง ${row.code} แล้ว`)
    .setDescription(`**−${usd(row.amount)}** · ${row.is_debt ? `ชำระหนี้ (ลดเงินต้นจริง ${usd(paid)})` : CATS[row.category]} · ${row.summary}\nเงินคลังสุทธิคงเหลือ **${usd(res.balance)}**${res.shortfall > 0 ? `\n⚠ เงินคลังไม่พอ ขาด ${usd(res.shortfall)} ออกพันธบัตรในประเทศชดเชยให้อัตโนมัติ` : ""}`)
    .setFooter({ text: `รายการ #${res.id} · ผิดพลาดแจ้งผู้ดูแลให้คืนรายการ (/treasury refund)` })], allowedMentions: { repliedUser: false } }).catch(() => {});
  console.log(`[treasury] ยืนยันหักจากโรล ${row.code} -${usd(row.amount)} (#${res.id}) ${row.summary}`);
  return { ...res, paid, e0 };
}
// โรลที่ไม่ได้รับการยืนยัน = ไม่เกิดขึ้น: บันทึกให้ระบบวิเคราะห์เห็น + ติดสัญลักษณ์ + แจ้งในห้อง + ปิดปุ่ม
async function voidRoll(row, status, why, byId) {
  await q("update treasury_pending set status=?, decided_at=datetime('now'), result=? where id=? and status='pending'", [status, why, row.id]);
  const reason = status === "expired" ? "ไม่ได้รับการยืนยันภายในเวลาที่กำหนด" : status === "delivery_failed" ? "ระบบส่งข้อความยืนยันในห้องโรลไม่สำเร็จ" : "ถูกผู้เล่นยกเลิก";
  await eventNote(`[AWB] การโรลของประเทศ ${row.code} ที่ใช้เงิน ${usd(row.amount)} (${row.summary}) ${reason} จึงถือว่า **ไม่เกิดขึ้น ไม่มีผลต่อเศรษฐกิจ** ให้เพิกเฉยข้อความโรลดังกล่าวในการวิเคราะห์`);
  const msg = await fetchMsg(row.channel_id, row.message_id);
  await swapReact(msg, "❌");
  await msg?.reply({ content: `🚫 การโรลใช้เงินของ **${row.code}** (${usd(row.amount)}) ${reason} ถือว่าไม่เกิดขึ้นและไม่มีผล ไม่มีการหักเงิน`, allowedMentions: { repliedUser: false } }).catch(() => {});
  if ((status === "expired" || status === "delivery_failed") && row.prompt_channel_id && row.prompt_message_id) {
    const pm = await fetchMsg(row.prompt_channel_id, row.prompt_message_id);
    await pm?.edit({ embeds: [closedEmbed(row, status === "expired" ? "⌛ หมดเวลายืนยัน" : "⚠ ส่งข้อความยืนยันไม่สำเร็จ", "โรลนี้ถือว่าไม่เกิดขึ้นและไม่มีผล ไม่มีการหักเงิน", COL.down)], components: [] }).catch(() => {});
  }
  return { ok: true };
}
export async function confirmPending(row, byId) {
  if (row.status !== "pending") return { ok: false, why: `รายการนี้${row.status === "confirmed" ? "ยืนยันไปแล้ว" : row.status === "expired" ? "หมดเวลาแล้ว โรลนี้ไม่มีผล" : "ถูกยกเลิกแล้ว"}` };
  if (Date.now() > new Date(row.expires_at.replace(" ", "T") + "Z").getTime()) { await voidRoll(row, "expired", "หมดเวลา"); return { ok: false, why: "หมดเวลายืนยันแล้ว โรลนี้ถือว่าไม่เกิดขึ้นและไม่มีผล" }; }
  return settle(row, byId);
}
export async function cancelPending(row, byId) {
  if (row.status !== "pending") return { ok: false, why: "รายการนี้ปิดไปแล้ว" };
  return voidRoll(row, "cancelled", "ผู้เล่นยกเลิก", byId);
}
export const pendingEmbeds = {
  done: (row, r) => closedEmbed(row, "✅ ยืนยันแล้ว หักเงินคลัง", `**−${usd(row.amount)}** · ${row.summary}\nเงินคลังสุทธิคงเหลือ **${usd(r.balance)}**${r.shortfall > 0 ? `\n⚠ ขาด ${usd(r.shortfall)} ออกพันธบัตรในประเทศชดเชย` : ""}`, COL.up),
  cancelled: row => closedEmbed(row, "❌ ยกเลิกแล้ว", "โรลนี้ถือว่าไม่เกิดขึ้นและไม่มีผล ไม่มีการหักเงิน", COL.down),
};
// หมดเวลา → โรลไม่เกิด (เรียกทุกนาที)
export async function sweepPending() {
  const rows = await q("select * from treasury_pending where status='pending' and expires_at<=datetime('now') order by id limit 25");
  for (const row of rows) { try { await voidRoll(row, "expired", "หมดเวลา"); } catch (e) { console.error("treasury.sweepPending:", e.message); } }
  return rows.length;
}

export async function onRpMessage(m) {
  try {
    if (!R.enabled || m.author?.bot) return null;
    const text = String(m.cleanContent || "").trim();
    if (text.length < 8 || OOC_RE.test(text) || !SPEND_RE.test(text)) return null;
    const { getMeta } = await import("./lib.js");
    if ((await getMeta("treasury_rp")) === "0") return null;
    const c = await ownCurrency(m.author.id); if (!c) return null;
    const cur = (await q("select code,name,rate from currencies where code=?", [c.code]))[0];
    const e = await economy.loadEco(c.code); if (!e) return null;
    const ref = `msg:${m.id}`;
    if ((await q("select id from treasury_pending where ref=?", [ref])).length || (await q("select id from treasury_ledger where ref=?", [ref])).length) return null;
    const cands = extractAmounts(text, cur); if (!cands.length) return null;
    const v = await judge(text, cands, c);
    if (!v.spend || v.confidence < R.minConfidence) return null;
    const amt = cands[v.index]?.usd; if (!(amt >= R.minUsd)) return null;
    if (amt > e.gdp * R.maxGdpShare) {
      console.log(`[treasury] โรลใช้เงินสูงผิดปกติ ${c.code} ${usd(amt)} (> ${Math.round(R.maxGdpShare * 100)}% GDP) ไม่หักอัตโนมัติ`);
      await m.reply({ content: `⚠ ยอด ${usd(amt)} สูงเกิน ${Math.round(R.maxGdpShare * 100)}% ของ GDP ระบบไม่หักอัตโนมัติ ให้ใช้ \`/treasury draw\` หรือแจ้งผู้ดูแล`, allowedMentions: { repliedUser: false } }).catch(() => {});
      return null;
    }
    const isDebt = DEBT_RE.test(text) ? 1 : 0;
    await q("insert into treasury_pending (ref,code,user_id,channel_id,message_id,msg_url,amount,category,summary,is_debt,expires_at) values (?,?,?,?,?,?,?,?,?,?,datetime('now', ?))",
      [ref, c.code, m.author.id, m.channelId || m.channel?.id || null, m.id, m.url || "", amt, v.category, v.summary, isDebt, `+${R.confirmMinutes} minutes`]);
    const row = (await q("select * from treasury_pending where ref=?", [ref]))[0];
    if (!R.confirm) { const r = await settle(row, m.author.id); return r.ok ? r : r; }       // ปิดโหมดยืนยัน = หักทันที
    await m.react("⏳").catch(() => {});
    const payload = promptPayload(row, e);
    const notice = `<@${m.author.id}> ตรวจพบรายการใช้เงินจากข้อความโรลของท่าน กรุณายืนยันหรือยกเลิกภายใน ${R.confirmMinutes} นาที`;
    const prompt = { ...payload, content: notice, allowedMentions: { users: [String(m.author.id)], repliedUser: false } };
    // ส่ง Embed ลงในห้อง/เธรดเดียวกับข้อความโรลเสมอ ไม่ส่ง DM เป็นช่องทางหลัก
    const pm = await sendRpSpendPrompt(m, prompt);
    if (!pm) {
      await voidRoll(row, "delivery_failed", "ส่งข้อความยืนยันในห้องโรลไม่สำเร็จ", m.author.id);
      console.error(`[treasury] ส่งข้อความยืนยันในห้องโรลไม่สำเร็จ ${c.code} (#${row.id}); ไม่มีการหักเงิน`);
      return { pending: row.id, deliveryFailed: true };
    }
    await q("update treasury_pending set prompt_channel_id=?, prompt_message_id=? where id=?", [pm.channelId || pm.channel?.id || m.channelId || null, pm.id, row.id]);
    console.log(`[treasury] ส่ง Embed ยืนยันในห้องโรล ${c.code} ${usd(amt)} (#${row.id})`);
    return { pending: row.id };
  } catch (err) { console.error("treasury.rp:", err.message); return null; }
}

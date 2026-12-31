// บัญชีเงินคลัง v5.5: เบิก (draw) · ถอน (withdraw จากทุนสำรอง/กองทุน) · ฝาก (deposit) · โอน (transfer) · ปรับยอดโดยผู้ดูแล · คืนรายการ
// และ "หักเงินอัตโนมัติทันที" เมื่อผู้เล่นโรลเพลย์ใช้เงินของรัฐ (อ่านข้อความโรลของเจ้าของสกุลเงิน)
// ยอดคงเหลืออยู่ที่ economies.treasury (เงินคลังสุทธิ) และ cash (เงินสดรวม) · ทุกรายการลง treasury_ledger และกระทบสูตรเศรษฐกิจจริง
import { q, qBatch, sq, askGemini, dm, sendPrivate, ctx, COL, foot } from "../core/lib.js";
import { randomUUID } from "node:crypto";
import { EmbedBuilder } from "discord.js";
import { RULES } from "../features/rules.js";
import * as economy from "./economy.js";
import { localSpendingFlow } from "./economy-accounting.js";
import { recordEconomicNetworkEvent, economicNetworkEventSql } from "./economic-network.js";
import * as rest from "../core/rest.js";

const R = RULES.treasury.rp, usd = economy.usd;
const sqn = v => (v == null ? "NULL" : sq(String(v)));
const num = n => (Number.isFinite(Number(n)) ? String(+Number(n).toPrecision(12)) : "0");
export const CATS = { defense: "กลาโหมและความมั่นคง", edu: "การศึกษา", health: "สาธารณสุข", infra: "โครงสร้างพื้นฐาน", welfare: "สวัสดิการ", admin: "บริหารราชการ", other: "อื่นๆ" };
// รายจ่ายที่เข้าสู่เศรษฐกิจ: กระตุ้นอุปสงค์เล็กน้อย (ตัวคูณ 0.5 ของสัดส่วน GDP สูงสุด +2) และบางหมวดเพิ่มกองทุนลงทุน (ช่วยการเติบโต)
const POOL = { infra: 0.4, edu: 0.35, health: 0.3, defense: 0.1, welfare: 0.1, admin: 0.05, other: 0.1 };

// ตั้งยอดเงินในคลังเป็นจำนวนจริงตามที่เจ้าของกรอก (ไม่ผ่านกรอบ GDP/ภาษีหรือ cooldown)
export async function setBalance(code, target, by, purpose = "เจ้าของประเทศแก้ไขยอดเงินในคลัง") {
  code = String(code || "").trim().toUpperCase();
  if (await rest.isCurrencyFrozen(code)) return { ok: false, why: `ประเทศ ${code} อยู่ในสถานะ (พัก) จึงแก้ยอดเงินคลังไม่ได้` };
  target = Number(target);
  if (!code || !Number.isFinite(target) || target < 0 || target > 1e18) {
    return { ok: false, why: "ยอดเงินในคลังต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป และไม่เกิน 1e18 USD" };
  }
  return withCurrencyWriteLock(code, async () => {
    const e = await economy.loadEco(code);
    if (!e) return { ok: false, why: `${code} ยังไม่ได้ตั้งค่าข้อมูลเศรษฐกิจ (/economy setup)` };
    const before = Number(e.treasury || 0);
    const delta = target - before;
    if (Math.abs(delta) < 0.005) return { ok: true, changed: false, before, balance: target, delta: 0 };
    const detail = String(purpose || "เจ้าของประเทศแก้ไขยอดเงินในคลัง").slice(0, 300);
    await qBatch([
      `update economies set treasury=${num(target)}, cash=max(0,coalesce(cash,0)+${num(delta)}) where code=${sq(code)};`,
      `insert into treasury_ledger (code,kind,amount,signed,balance_after,category,purpose,by_id,source)
        values (${sq(code)},'calibrate',${num(Math.abs(delta))},${num(delta)},${num(target)},'calibrate',${sq(detail)},${sq(String(by || "system"))},'manual');`,
      `insert into econ_log (code,kind,amount,detail) values (${sq(code)},'treasury_set',${num(delta)},${sq(detail)});`,
    ]);
    return { ok: true, changed: true, before, balance: target, delta };
  });
}

export async function ownCurrency(uid, preferredCode = null) {
  // ผู้แทนที่ได้รับการยืนยันมีสิทธิ์ดำเนินบทบาทแทนเจ้าของ แต่ต้องไม่เดาประเทศเมื่อผู้ใช้เป็นผู้แทนหลายประเทศ
  const rows = await q(`select c.code,c.country,c.name,c.owner_id
    from currencies c
    where coalesce(c.kind,'rp')='rp'
      and (c.owner_id=? or exists (select 1 from representatives r where r.code=c.code and r.user_id=?))
    order by case when c.owner_id=? then 0 else 1 end, c.created_at`, [uid, uid, uid]);
  if (preferredCode) return rows.find(c => String(c.code).toUpperCase() === String(preferredCode).toUpperCase()) || null;
  const owned = rows.filter(c => String(c.owner_id) === String(uid));
  if (owned.length === 1) return owned[0];
  if (owned.length > 1) return null;
  const represented = rows.filter(c => String(c.owner_id) !== String(uid));
  return represented.length === 1 ? represented[0] : null;
}

// คุมธุรกรรมรายสกุลเงินใน process เดียวกันไม่ให้คำสั่งหลายรายการอ่านยอดเก่าแล้วเขียนทับกัน
const currencyWriteLocks = new Map();
async function withCurrencyWriteLock(code, work) {
  const key = String(code || "").trim().toUpperCase();
  const previous = currencyWriteLocks.get(key) || Promise.resolve();
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const tail = previous.then(() => gate);
  currencyWriteLocks.set(key, tail);
  await previous;
  try { return await work(); }
  finally {
    release();
    if (currencyWriteLocks.get(key) === tail) currencyWriteLocks.delete(key);
  }
}

// รายการเดียว: ปรับเงินคลัง + บันทึกบัญชี (+ ผลต่อเศรษฐกิจกรณีรายจ่าย) ใน D1 batch transaction
async function postEntryUnlocked({ code, kind, signed, category = null, purpose = "", counter = null, by = "", source = "cmd", ref = null, overdraft = false, sets = "", spend = false }) {
  code = String(code).toUpperCase();
  if (await rest.isCurrencyFrozen(code)) return { ok: false, why: `ประเทศ ${code} อยู่ในสถานะ (พัก) จึงทำธุรกรรมคลังไม่ได้` };
  signed = Number(signed);
  if (!Number.isFinite(signed)) return { ok: false, why: "จำนวนเงินของธุรกรรมไม่ถูกต้อง" };
  const e = await economy.loadEco(code);
  if (!e) return { ok: false, why: `${code} ยังไม่ได้ตั้งค่าข้อมูลเศรษฐกิจ (/economy setup)` };
  if (ref && (await q("select id from treasury_ledger where ref=?", [ref])).length) return { ok: false, dup: true, why: "รายการนี้ถูกบันทึกแล้ว" };
  const bal = Number(e.treasury || 0), want = bal + signed;
  let newBal = want, shortfall = 0;
  if (want < 0) {
    if (!overdraft) return { ok: false, why: `เงินคลังสุทธิไม่พอ (มี ${usd(bal)} ต้องการ ${usd(-signed)}) · กู้ได้ที่ /economy borrow`, short: -want, before: bal };
    shortfall = -want; newBal = 0;
  }
  const st = [];
  let upd = `treasury=${num(newBal)}, cash=max(0,coalesce(cash,0)+${num(signed + shortfall)})`;
  let circulation = 0;
  if (spend && signed < 0) {
    const out = -signed, pct = out / Math.max(1, Number(e.gdp) || 0) * 100;
    const flow = localSpendingFlow(out);
    circulation = flow.circulation;
    upd += `, money=coalesce(money,0)+${num(flow.moneySupplyDelta)}, shock=min(8,coalesce(shock,0)+${num(Math.min(2, 0.5 * pct))}), invest_pool=coalesce(invest_pool,0)+${num(out * (POOL[category] ?? POOL.other))}`;
  }
  if (sets) upd += ", " + sets;
  st.push(`update economies set ${upd} where code=${sq(code)}`);
  if (shortfall > 0) {
    st.push(`insert into econ_debts (code,kind,lender,principal,rate,purpose) values (${sq(code)},'domestic',NULL,${num(shortfall)},${num(economy.baseRate ? economy.baseRate("domestic", e, e.rating) : 5)},'auto')`);
    st.push(`insert into econ_log (code,kind,amount,detail) values (${sq(code)},'borrow',${num(shortfall)},${sq("auto/ชดเชยรายจ่ายนอกงบ " + usd(shortfall))})`);
  }
  st.push(`insert into treasury_ledger (code,kind,amount,signed,balance_after,category,purpose,counter,by_id,source,ref,circulation) values (${sq(code)},${sq(kind)},${num(Math.abs(signed))},${num(signed)},${num(newBal)},${sqn(category)},${sq(String(purpose).slice(0, 300))},${sqn(counter)},${sq(String(by))},${sq(source)},${sqn(ref)},${num(circulation)})`);
  let networkEvent = null;
  if (spend && signed < 0) {
    networkEvent = { ref: `ledger-network:${ref || randomUUID()}`, originCode: code,
      eventType: category === "debt" ? "debt_repayment" : "public_spending",
      category: category || "other", amountUsd: Math.abs(signed), polarity: 1, details: purpose || kind };
  } else if ((kind === "transfer_out" || kind === "transfer_in") && counter) {
    const [otherCurrency] = await q("select kind from currencies where code=?", [String(counter).toUpperCase()]);
    const otherType = otherCurrency?.kind === "union" ? "union" : "country";
    networkEvent = kind === "transfer_out"
      ? { ref: `ledger-network:${ref || randomUUID()}`, originCode: code, counterpartyType: otherType,
          counterpartyCode: counter, eventType: "capital_transfer", category: "capital", amountUsd: Math.abs(signed), polarity: 1, details: purpose || kind }
      : { ref: `ledger-network:${ref || randomUUID()}`, originType: otherType, originCode: counter,
          counterpartyType: "country", counterpartyCode: code, eventType: "capital_transfer", category: "capital", amountUsd: Math.abs(signed), polarity: 1, details: purpose || kind };
  } else if (kind === "investment_income" && signed > 0) {
    networkEvent = { ref: `ledger-network:${ref || randomUUID()}`, originCode: code,
      eventType: "commercial_investment", category: "capital", amountUsd: Math.abs(signed), polarity: 1, details: purpose || "ผลตอบแทนจากการลงทุน" };
  }
  if (networkEvent) st.push(economicNetworkEventSql(networkEvent));
  await qBatch(st);
  const ledgerRow = ref
    ? (await q("select id from treasury_ledger where ref=?", [ref]))[0]
    : (await q("select max(id) as id from treasury_ledger where code=?", [code]))[0];
  return { ok: true, id: ledgerRow?.id, balance: newBal, before: bal, shortfall, networkEvent };
}

export async function postEntry(options) {
  const result = await withCurrencyWriteLock(options?.code, () => postEntryUnlocked(options || {}));
  if (result?.ok && !result.already) {
    const row = options || {};
    const signed = Number(row.signed) || 0;
    const category = row.category || "other";
    const networkEvent = result.networkEvent || null;
    if (networkEvent) {
      try { await recordEconomicNetworkEvent({ ...networkEvent, amountUsd: Math.abs(signed),
        category, details: row.purpose || row.kind || "ธุรกรรมคลัง" }); }
      catch (error) { console.error("[economic-network] ledger event:", error?.message || error); }
    }
  }
  return result;
}

// เส้นทางหักจากโรลใช้ SQL คำนวณจากยอด treasury ปัจจุบัน ไม่ใช้ยอด snapshot ที่อ่านก่อนหน้า
// UPDATE, ออกหนี้ชดเชย, ปรับยอดเงินสด และ INSERT ledger อยู่ใน D1 batch transaction เดียว
async function postRpSpend(row, byId) {
  const code = String(row.code || "").trim().toUpperCase();
  const amount = Number(row.amount);
  const ref = String(row.ref || "");
  if (!code || !(amount > 0) || !Number.isFinite(amount) || !ref) return { ok: false, why: "ข้อมูลรายจ่ายจากโรลไม่ครบหรือจำนวนเงินไม่ถูกต้อง" };
  if (await rest.isCurrencyFrozen(code)) return { ok: false, why: `ประเทศ ${code} อยู่ในสถานะ (พัก) จึงหักเงินจากโรลไม่ได้` };
  return withCurrencyWriteLock(code, async () => {
    const e = await economy.loadEco(code);
    if (!e) return { ok: false, why: `${code} ยังไม่ได้ตั้งค่าข้อมูลเศรษฐกิจ (/economy setup)` };
    const already = (await q("select id,balance_after from treasury_ledger where ref=?", [ref]))[0];
    if (already) return { ok: true, id: already.id, balance: Number(already.balance_after || 0), before: null, shortfall: 0, already: true };

    const pct = amount / Math.max(1, Number(e.gdp) || 0) * 100;
    const flow = localSpendingFlow(amount);
    const shortRate = economy.baseRate ? economy.baseRate("domestic", e, e.rating) : 5;
    const category = CATS[row.category] ? row.category : "other";
    const purpose = String(row.summary || "รายจ่ายจากข้อความโรลเพลย์").slice(0, 300);
    const raw = await qBatch([
      { sql: `update economies
        set treasury=coalesce(treasury,0)-${num(amount)},
            cash=coalesce(cash,0)-${num(amount)},
            money=coalesce(money,0)+${num(flow.moneySupplyDelta)},
            shock=min(8,coalesce(shock,0)+${num(Math.min(2, 0.5 * pct))}),
            invest_pool=coalesce(invest_pool,0)+${num(amount * (POOL[category] ?? POOL.other))}
        where code=${sq(code)} returning treasury as raw_balance` },
      { sql: `insert into econ_debts (code,kind,lender,principal,rate,purpose)
        select code,'domestic',NULL,-treasury,${num(shortRate)},'auto'
        from economies where code=${sq(code)} and treasury<0` },
      { sql: `insert into econ_log (code,kind,amount,detail)
        select code,'borrow',-treasury,'auto/ชดเชยรายจ่ายจากโรลเพลย์'
        from economies where code=${sq(code)} and treasury<0` },
      { sql: `update economies
        set cash=max(0,coalesce(cash,0)+max(0,-coalesce(treasury,0))),
            treasury=max(0,coalesce(treasury,0))
        where code=${sq(code)}` },
      { sql: `insert into treasury_ledger
        (code,kind,amount,signed,balance_after,category,purpose,counter,by_id,source,ref,circulation)
        select code,'rp_spend',${num(amount)},${num(-amount)},treasury,${sq(category)},${sq(purpose)},NULL,
          ${sq(String(byId || row.user_id || "system"))},'rp',${sq(ref)},${num(flow.circulation)}
        from economies where code=${sq(code)} returning id` },
      { sql: economicNetworkEventSql({ ref: `rp-network:${ref}`, originCode: code,
        eventType: row.investment_json ? "commercial_investment" : "public_spending", category,
        amountUsd: amount, polarity: 1, details: purpose }) },
    ]);
    const rawBalance = Number(raw?.[0]?.[0]?.raw_balance);
    if (!Number.isFinite(rawBalance)) return { ok: false, why: `${code} ไม่พบแถวบัญชีเศรษฐกิจ จึงไม่ได้หักเงิน` };
    const ledgerId = raw?.[4]?.[0]?.id ?? (await q("select id from treasury_ledger where ref=?", [ref]))[0]?.id;
    if (!ledgerId) return { ok: false, why: "ไม่พบเลขที่บัญชีหลังประมวลผลรายจ่าย จึงถือว่ารายการไม่สำเร็จ" };
    return { ok: true, id: ledgerId, balance: Math.max(0, rawBalance), before: rawBalance + amount, shortfall: Math.max(0, -rawBalance) };
  });
}

// เบิกงบ (ใช้จ่ายตามหมวด) — เงินคลังไม่พอให้ปฏิเสธ
export const draw = (code, amount, purpose, category, by) =>
  postEntry({ code, kind: "draw", signed: -amount, category: CATS[category] ? category : "other", purpose, by, spend: true });

// โอนเงินจากคลังสุทธิไปเป็นเงินสดพร้อมใช้ โดยไม่สร้างเงินใหม่และไม่เปลี่ยนหนี้สิน
// อัปเดตยอดและบันทึกบัญชีใน D1 batch เดียว พร้อม ref ป้องกันรายการซ้ำ
export async function withdrawTreasuryToCash(code, amount, by) {
  code = String(code || "").trim().toUpperCase();
  amount = Number(amount);
  if (!code || !Number.isFinite(amount) || amount <= 0 || amount > 1e18) {
    return { ok: false, why: "จำนวนเงินที่ถอนต้องมากกว่า 0 และไม่เกิน 1e18 USD" };
  }
  if (await rest.isCurrencyFrozen(code)) return { ok: false, why: `ประเทศ ${code} อยู่ในสถานะ (พัก) จึงถอนเงินจากคลังไม่ได้` };
  return withCurrencyWriteLock(code, async () => {
    const e = await economy.loadEco(code);
    if (!e) return { ok: false, why: `${code} ยังไม่ได้ตั้งค่าข้อมูลเศรษฐกิจ (/economy setup)` };
    const treasury = Math.max(0, Number(e.treasury) || 0);
    if (amount > treasury + 1e-7) {
      return { ok: false, why: `เงินคลังสุทธิไม่เพียงพอสำหรับการเบิก (มี ${usd(treasury)} ต้องการ ${usd(amount)})` };
    }
    const ref = `treasury-cash:${randomUUID()}`;
    const purpose = "เบิกเงินจากคลังสุทธิเข้าสู่เงินสดที่ใช้จ่ายได้";
    await qBatch([
      `update economies
       set treasury=max(0,coalesce(treasury,0)-${num(amount)}),
           cash=coalesce(cash,0)+${num(amount)}
       where code=${sq(code)} and coalesce(treasury,0)>=${num(amount)};`,
      `insert into treasury_ledger
       (code,kind,amount,signed,balance_after,category,purpose,by_id,source,ref,circulation)
       select ${sq(code)},'cash_withdrawal',${num(amount)},${num(-amount)},treasury,'cash',${sq(purpose)},
         ${sq(String(by || "system"))},'cmd',${sq(ref)},0
       from economies where code=${sq(code)} and changes()>0;`,
      `insert into econ_log (code,kind,amount,detail)
       select ${sq(code)},'cash_withdrawal',${num(amount)},${sq(purpose)}
       where exists (select 1 from treasury_ledger where ref=${sq(ref)});`
    ]);
    const [entry] = await q("select id,balance_after from treasury_ledger where ref=?", [ref]);
    if (!entry) {
      const fresh = await economy.loadEco(code);
      return { ok: false, why: `ไม่สามารถเบิกเงินได้ ยอดคลังปัจจุบัน ${usd(fresh?.treasury || 0)} (อาจมีธุรกรรมอื่นใช้ยอดเงินไปก่อน)` };
    }
    const fresh = await economy.loadEco(code);
    return { ok: true, id: entry.id, amount, treasury: Number(fresh?.treasury || 0), cash: Number(fresh?.cash || 0) };
  });
}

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
  if (await rest.isCurrencyFrozen(code)) return { ok: false, why: `ประเทศ ${code} อยู่ในสถานะ (พัก) จึงทำ FX intervention ไม่ได้` };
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
    const phases = await import("../features/phases.js");
    await phases.scheduleSrc(ref, code, impactPct, "ธนาคารกลางใช้ทุนสำรองซื้อคืนสกุลเงินและดูดซับสภาพคล่อง", "FX intervention");
  } catch (err) { phaseError = err.message; console.error("treasury.fxOperation phase:", err.message); }
  return { ok: true, action, amount, reserves: Number(e.reserves || 0) - amount, money: money - amount, treasury: bal, impactPct, id: ref, phaseError };
}
// โอนให้ประเทศอื่น (หักผู้ส่ง เพิ่มผู้รับ ทันที)
export async function transfer(from, to, amount, purpose, by) {
  from = String(from).toUpperCase(); to = String(to).toUpperCase();
  if (from === to) return { ok: false, why: "โอนให้ตัวเองไม่ได้" };
  if (await rest.isCurrencyFrozen(from) || await rest.isCurrencyFrozen(to)) return { ok: false, why: "ประเทศผู้โอนหรือผู้รับอยู่ในสถานะ (พัก) จึงโอนเงินข้ามประเทศไม่ได้" };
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
  code = String(code || "").toUpperCase();
  if (await rest.isCurrencyFrozen(code)) return 0;
  const debts = (await economy.loadDebts(code)).filter(d => d.status !== "repaid").sort((a, b) => (a.kind === "domestic" ? 0 : 1) - (b.kind === "domestic" ? 0 : 1) || b.rate - a.rate);
  let left = amount, paid = 0; const st = [];
  for (const d of debts) {
    if (left <= 0) break; const p = Math.min(d.principal, left); left -= p; paid += p;
    st.push(d.principal - p < 1 ? `update econ_debts set principal=0,status='repaid' where id=${Number(d.id)};` : `update econ_debts set principal=${num(d.principal - p)} where id=${Number(d.id)};`);
  }
  if (st.length) await qBatch(st);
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
const SPEND_RE = /(ซื้อ|จัดซื้อ|สั่งซื้อ|จ่ายเงิน|จ่าย|ชำระเงิน|ชำระ|ลงทุน|ก่อสร้าง|สร้าง|ซ่อม|พัฒนา|อนุมัติงบ|จัดสรรงบ|ใช้งบ|ใช้เงิน|ใช้จ่าย|เบิกจ่าย|ทุ่มเงิน|ควักเงิน|บริจาค|มอบเงิน|ช่วยเหลือ|ให้ทุน|โอนเงิน|เบิกงบ|เบิกเงิน|ถอนเงิน|ตั้งงบ|อัดฉีด|ลงนามจัดซื้อ|spend|buy|purchase|pay\b|transfer|fund)/i;
const DEBT_RE = /(ชำระหนี้|ใช้หนี้|ไถ่ถอนหนี้|คืนเงินกู้|ใช้คืนหนี้|ชำระเงินกู้|ผ่อนหนี้|repay)/i;
const HYPO_RE = /(อยาก(?:จะ)?|จะ|ถ้า|หาก|ควร(?:จะ)?|เสนอ(?:ให้)?|วางแผน|กำลัง(?:พิจารณา|จะ)?|อยู่ระหว่าง|เตรียม(?:จะ)?|สมมติ|หรือไม่|ไหม|มั้ย|\?|ขอ(?:อนุมัติ|ให้|เสนอ)?|consider|plan to|would|might|propose|should|if\b)/i;
const DONE_RE = /(เรียบร้อย|อนุมัติแล้ว|ประกาศ(?:อนุมัติ|จัดซื้อ|ใช้จ่าย)แล้ว|ลงนามแล้ว|ได้(?:จ่าย|ซื้อ|ชำระ|โอน|ดำเนินการ)|(?:โอน|จ่าย|ซื้อ|ชำระ|สั่งซื้อ|ลงนาม|ดำเนินการ)แล้ว|ออกคำสั่ง|ตัดสินใจแล้ว|paid|purchased|completed|approved|signed|ordered)/i;
const PENDING_RE = /(ขออนุมัติ|เสนอให้|กำลังพิจารณา|อยู่ระหว่าง.{0,20}(?:อนุมัติ|ซื้อ|จ่าย|ชำระ|ดำเนิน)|ยังไม่(?:อนุมัติ|ซื้อ|จ่าย|ชำระ)|ยกเลิก|ระงับ|ล้มเลิก|not\s+(?:buy|pay|spend)|cancelled?|suspended)/i;
const NEGATED_RE = /(ไม่ได้(?:ดำเนินการ|ซื้อ|จ่าย|ชำระ|ใช้|โอน)|ไม่(?:ได้)?(?:ซื้อ|จ่าย|ชำระ|ใช้เงิน|โอนเงิน)|ไม่มีการ(?:ซื้อ|จ่าย|ชำระ|ใช้เงิน))/i;
const OOC_RE = /^\s*(\(\(|\/\/|\[ooc|ooc:)/i;
const CAT_HINT = [["defense", /(อาวุธ|กองทัพ|ทหาร|รถถัง|เครื่องบินรบ|เรือรบ|ขีปนาวุธ|กลาโหม|ความมั่นคง|ป้องกัน)/], ["edu", /(โรงเรียน|มหาวิทยาลัย|การศึกษา|ทุนการศึกษา|ครู)/], ["health", /(โรงพยาบาล|สาธารณสุข|วัคซีน|ยา|แพทย์|สุขภาพ)/], ["infra", /(ถนน|สะพาน|ท่าเรือ|สนามบิน|รถไฟ|ไฟฟ้า|ประปา|เขื่อน|โครงสร้างพื้นฐาน|ก่อสร้าง|ท่อ|อินเทอร์เน็ต)/], ["welfare", /(สวัสดิการ|เบี้ยยังชีพ|ช่วยเหลือ|บรรเทา|เยียวยา|บำนาญ|อุดหนุน)/]];
const guessCat = t => (CAT_HINT.find(([, re]) => re.test(t)) || ["other"])[0];

async function judge(text, cands, c) {
  const heur = () => {
    const spend = SPEND_RE.test(text) && !PENDING_RE.test(text) && !NEGATED_RE.test(text) && (!HYPO_RE.test(text) || DONE_RE.test(text));
    return { spend, index: 0, category: guessCat(text), summary: text.replace(/\s+/g, " ").slice(0, 80), confidence: spend ? 0.68 : 0, investment: null };
  };
  const fallback = heur();
  if (!R.aiConfirm) return fallback;
  try {
    const prompt = `ข้อความโรลเพลย์ของผู้เล่นประเทศ ${c.code}: """${text.slice(0, 600)}"""\nจำนวนเงินที่พบ: ${cands.map((x, k) => `[${k}] ${x.raw} = ${Math.round(x.usd)} USD`).join(" ; ")}\n` +
      `ตัดสินว่าข้อความนี้เป็นการ "ใช้จ่ายเงินของรัฐที่เกิดขึ้นแล้วหรือมีคำสั่งใช้จ่ายที่มีผลแล้ว" หรือไม่ โดยต้องแยกจากการเสนอ ขออนุมัติ วางแผนในอนาคต สมมติ การถาม รายรับ การยกเลิก หรือการปฏิเสธการจ่าย ` +
      `หากเป็นการซื้อ/จ่าย/โอน/เบิกเงินจริงหรือมีคำสั่งอนุมัติและดำเนินการแล้ว ให้ spend=true; ห้ามเลือกตัวเลขประชากร จำนวนสินค้า หรือปีงบประมาณแทนยอดเงิน ` +
      `ตรวจการลงทุนแยกต่างหาก: investment=null สำหรับการสร้างถนน โรงเรียน โรงพยาบาล บริการสาธารณะ การบริจาค งบพัฒนา/โครงสร้างพื้นฐาน หรือรายจ่ายที่ไม่มีผลตอบแทนทางการค้า; ใช้ investment เฉพาะการลงทุนเชิงพาณิชย์ที่มีบริษัท/หุ้น/กิจการ/สินทรัพย์สร้างรายได้ชัดเจน ` +
      `ถ้าข้อความระบุตัวเลขผลตอบแทน ให้คืนดัชนีจำนวนเงินที่เป็นผลตอบแทนทันทีและผลตอบแทนต่อไตรมาสแยกจากเงินต้น; ถ้าระบุจำนวนแต่ไม่ระบุระยะเวลา ให้ AI ประเมินระยะเวลาที่สมเหตุสมผล; ถ้าระบุการลงทุนเชิงพาณิชย์แต่ไม่ได้ระบุกำไร/ระยะเวลา ให้ประเมินผลตอบแทนแบบระมัดระวังจากชนิดกิจการและความเสี่ยงได้ เฉพาะเมื่อมีเหตุผลรองรับ ห้ามแต่งกำไรให้รายจ่ายทั่วไป ` +
      `ตัวเลขที่ AI ประเมินเองต้องเป็นกำไรสุทธิ ไม่ใช่คืนเงินต้น, ต้องมี estimated=true, ผลตอบแทนรวมที่ประเมินต้องไม่เกิน 30% ของเงินต้น และถ้าไม่แน่ใจให้เป็น null; quarters ต้องเป็นจำนวนเต็ม 1-40 ` +
      `แยก estimated=true เฉพาะเมื่อ AI ประมาณจำนวนเงินผลตอบแทนเอง; ถ้าจำนวนผลตอบแทนระบุชัดในสัญญาแต่ AI ประมาณเพียงระยะเวลา ให้ estimated=false และ term_estimated=true; ห้ามลดทอนจำนวนที่ผู้ใช้ระบุชัดเจน
` +
      `ตอบ JSON เท่านั้น: {"spend":true|false,"index":ลำดับจำนวนเงินที่เป็นรายจ่ายหลัก,"category":"defense|edu|health|infra|welfare|admin|other","summary":"ไม่เกิน 80 ตัวอักษร","confidence":0-1,"investment":null|{"commercial":true,"immediate_index":null|number,"quarterly_index":null|number,"quarters":null|number,"estimated":true|false,"term_estimated":true|false,"estimated_immediate":null|number,"estimated_quarterly":null|number,"rationale":"เหตุผลสั้นๆ"}}`;
    let res = await askGemini(prompt, true, { waitMs: 0 });
    if (typeof res === "string") res = JSON.parse(res.replace(/```json|```/g, "").trim());
    if (!res || typeof res.spend !== "boolean") return fallback;
    const confidence = Math.max(0, Math.min(1, Number(res.confidence) || 0));
    // AI เป็นตัวช่วย ไม่ให้ false-negative กลบข้อความที่มีคำจ่ายเงินจริงชัดเจนและไม่ใช่การเสนอ/ยกเลิก
    if ((!res.spend || confidence < R.minConfidence) && fallback.spend) return fallback;
    return { spend: res.spend, index: clamp0(res.index, cands.length), category: CATS[res.category] ? res.category : guessCat(text), summary: String(res.summary || text).slice(0, 80), confidence, investment: res.investment && typeof res.investment === "object" ? res.investment : null };
  } catch { return fallback; }
}
const clamp0 = (i, n) => { i = Math.round(Number(i)); return Number.isFinite(i) && i >= 0 && i < n ? i : 0; };

function normalizeInvestmentPlan(raw, cands, principal, principalIndex = null) {
  if (!raw || raw.commercial !== true || !(principal > 0)) return null;
  const indexed = key => {
    if (raw[key] === null || raw[key] === undefined || String(raw[key]).trim() === "" || !Number.isInteger(Number(raw[key]))) return 0;
    const index = Number(raw[key]);
    if (!cands[index] || (principalIndex !== null && index === Number(principalIndex))) return 0;
    return Number(cands[index].usd);
  };
  const explicitImmediate = indexed("immediate_index");
  const explicitQuarterly = indexed("quarterly_index");
  let immediate = explicitImmediate, quarterly = explicitQuarterly;
  let immediateEstimated = false, quarterlyEstimated = false;
  const allowEstimate = raw.estimated === true;
  if (allowEstimate && !(immediate > 0) && Number(raw.estimated_immediate) > 0) {
    immediate = Number(raw.estimated_immediate);
    immediateEstimated = true;
  }
  if (allowEstimate && !(quarterly > 0) && Number(raw.estimated_quarterly) > 0) {
    quarterly = Number(raw.estimated_quarterly);
    quarterlyEstimated = true;
  }
  // Cap only model-invented profit, never amounts explicitly written in the signed RP/contract.
  const quartersRaw = Math.round(Number(raw.quarters) || 0);
  const quarters = Math.max(1, Math.min(40, quartersRaw || 4));
  const maxEstimatedTotal = principal * 0.30;
  let estimatedTotal = (immediateEstimated ? immediate : 0) + (quarterlyEstimated ? quarterly * quarters : 0);
  if (estimatedTotal > maxEstimatedTotal && estimatedTotal > 0) {
    const factor = maxEstimatedTotal / estimatedTotal;
    if (immediateEstimated) immediate *= factor;
    if (quarterlyEstimated) quarterly *= factor;
  }
  if (!(immediate > 0) && (!(quarterly > 0) || !quarterlyEstimated && !explicitQuarterly || !quarters)) return null;
  return {
    immediate: Number(Math.max(0, immediate).toPrecision(12)),
    quarterly: Number(Math.max(0, quarterly).toPrecision(12)),
    quarters: quarterly > 0 ? quarters : 0,
    estimated: immediateEstimated || quarterlyEstimated,
    immediateEstimated,
    quarterlyEstimated,
    termEstimated: raw.term_estimated === true || (raw.estimated === true && (explicitImmediate > 0 || explicitQuarterly > 0) && !immediateEstimated && !quarterlyEstimated),
    rationale: String(raw.rationale || "ผลตอบแทนจากการลงทุนเชิงพาณิชย์").slice(0, 180),
  };
}

async function applyInvestmentReturns(row, byId) {
  let plan = null;
  try { plan = row.investment_json ? JSON.parse(row.investment_json) : null; } catch { plan = null; }
  if (!plan || !(Number(plan.immediate) > 0 || (Number(plan.quarterly) > 0 && Number(plan.quarters) > 0))) return null;
  let credited = 0, creditError = null;
  if (Number(plan.immediate) > 0) {
    const r = await postEntry({ code: row.code, kind: "investment_income", signed: Number(plan.immediate), category: "investment", purpose: `ผลตอบแทนทันทีจากการลงทุน: ${row.summary}`, by: byId || row.user_id, source: "rp_investment", ref: `invest:${row.ref}:immediate` });
    if (r.ok) credited += Number(plan.immediate);
    else if (r.dup) {
      const existing = (await q("select id from treasury_ledger where ref=?", [`invest:${row.ref}:immediate`]))[0];
      if (existing) credited += Number(plan.immediate);
      else creditError = "ไม่พบรายการยืนยันผลตอบแทนที่เคยบันทึกไว้";
    } else creditError = r.why || "ไม่สามารถบันทึกผลตอบแทนทันทีได้";
  }
  if (Number(plan.quarterly) > 0 && Number(plan.quarters) > 0) {
    await q("insert or ignore into treasury_investments (code,source_ref,principal,immediate_return,quarterly_return,quarters_total,quarters_paid,next_due_at,status,purpose,by_id) values (?,?,?,?,?,?,0,datetime('now','+12 hours'),'active',?,?)", [
      row.code, row.ref, Number(row.amount), Number(plan.immediate) || 0, Number(plan.quarterly), Math.max(1, Math.min(40, Math.round(Number(plan.quarters)))), String(row.summary || "การลงทุนจากโรล").slice(0, 250), String(byId || row.user_id || "system"),
    ]);
  }
  return { plan, credited, balanceAdded: credited, creditError };
}

async function postUnionRpIncome({ unionCode, amount, purpose, by, ref }) {
  unionCode = String(unionCode || "").toUpperCase();
  amount = Number(amount);
  if (!unionCode || !(amount > 0) || !Number.isFinite(amount) || !ref) return { ok: false, why: "ข้อมูลรายรับสหภาพไม่ครบ" };
  return withCurrencyWriteLock(`UNION:${unionCode}`, async () => {
    await q("insert or ignore into union_treasury_accounts (union_code) values (?)", [unionCode]);
    const existing = (await q("select id,signed,balance_after from union_treasury_ledger where ref=?", [ref]))[0];
    if (existing) return { ok: true, id: existing.id, balance: Number(existing.balance_after || 0), duplicate: true };
    await qBatch([
      `update union_treasury_accounts set balance=balance+${num(amount)},updated_at=datetime('now') where union_code=${sq(unionCode)} and not exists (select 1 from union_treasury_ledger where ref=${sq(ref)});`,
      `insert into union_treasury_ledger (union_code,kind,amount,signed,balance_after,source_type,source_name,purpose,by_id,ref)
        select ${sq(unionCode)},'investment_income',${num(amount)},${num(amount)},balance,'rp_investment','AWB',${sq(String(purpose || "ผลตอบแทนจากการลงทุน").slice(0,300))},${sq(String(by || "system"))},${sq(ref)}
        from union_treasury_accounts where union_code=${sq(unionCode)} and changes()=1;`,
      economicNetworkEventSql({ ref: `union-invest-network:${ref}`, originType: "union", originCode: unionCode,
        eventType: "commercial_investment", category: "capital", amountUsd: amount, polarity: 1,
        details: purpose || "ผลตอบแทนการลงทุนเข้าคลังสหภาพ" }),
    ]);
    const row = (await q("select id,balance_after from union_treasury_ledger where ref=?", [ref]))[0];
    if (!row) return { ok: false, why: "ไม่สามารถบันทึกรายรับเข้าคลังสหภาพได้" };
    try { await recordEconomicNetworkEvent({ ref: `union-invest-network:${ref}`, originType: "union", originCode: unionCode,
      eventType: "commercial_investment", category: "capital", amountUsd: amount, polarity: 1,
      details: purpose || "ผลตอบแทนการลงทุนเข้าคลังสหภาพ" }); }
    catch (error) { console.error(`[economic-network] union investment income ${unionCode}:`, error?.message || error); }
    return { ok: true, id: row.id, balance: Number(row.balance_after || 0) };
  });
}

async function applyUnionInvestmentReturns({ unionCode, sourceRef, principal, plan, by, purpose }) {
  if (!plan || !(Number(plan.immediate) > 0 || (Number(plan.quarterly) > 0 && Number(plan.quarters) > 0))) return null;
  let credited = 0, creditError = null;
  if (Number(plan.immediate) > 0) {
    const r = await postUnionRpIncome({ unionCode, amount: Number(plan.immediate), purpose: `ผลตอบแทนทันที: ${purpose || "การลงทุนจากโรล"}`, by, ref: `union-invest:${sourceRef}:immediate` });
    if (r.ok) credited += Number(plan.immediate);
    else creditError = r.why || "ไม่สามารถบันทึกผลตอบแทนทันทีเข้าคลังสหภาพได้";
  }
  if (Number(plan.quarterly) > 0 && Number(plan.quarters) > 0) {
    await q("insert or ignore into union_treasury_investments (union_code,source_ref,principal,immediate_return,quarterly_return,quarters_total,quarters_paid,next_due_at,status,purpose,by_id) values (?,?,?,?,?,?,0,datetime('now','+12 hours'),'active',?,?)", [
      String(unionCode).toUpperCase(), sourceRef, Number(principal), Number(plan.immediate) || 0, Number(plan.quarterly), Math.max(1, Math.min(40, Math.round(Number(plan.quarters)))), String(purpose || "การลงทุนจากโรล").slice(0,250), String(by || "system"),
    ]);
  }
  return { plan, credited, creditError };
}


// ---------- โรลใช้เงิน: หักทันทีและส่งใบแจ้งธุรกรรมทั้งในห้องโรลและ DM ----------
const eventNote = text => q(`insert into events (channel,author,content,analyzed) values ('AWB','AWB SYSTEM',${sq(text)},0);`).catch(() => {});

export const getPending = async id => (await q("select * from treasury_pending where id=?", [Number(id)]))[0] || null;

const receiptCode = (row, ledgerId) => `AWB-RP-${String(row.code).toUpperCase()}-${String(ledgerId).padStart(6, "0")}`;

function receiptEmbed(row, res, { failed = false, reason = "" } = {}) {
  const code = res?.id ? receiptCode(row, res.id) : `AWB-RP-${String(row.code).toUpperCase()}-${String(row.id).padStart(6, "0")}`;
  const e = new EmbedBuilder()
    .setColor(failed ? COL.down : COL.up)
    .setTitle(failed ? `⚠️ ไม่สามารถหักเงินคลังได้ · ${row.code}` : `✅ หักเงินคลังอัตโนมัติสำเร็จ · ${row.code}`)
    .setDescription([
      `**${failed ? "รหัสอ้างอิง" : "รหัสยืนยันรายการ"}:** \`${code}\``,
      `**จำนวนเงิน:** ${failed ? "ไม่ได้หัก" : `−${usd(row.amount)}`} USD`,
      `**ประเภทรายการ:** ${row.is_debt ? "ชำระหนี้ภาครัฐ" : CATS[row.category] || "รายจ่ายอื่นๆ"}`,
      row.is_debt && !failed && res?.paid != null ? `**ลดเงินต้นหนี้:** ${usd(res.paid)} USD` : null,
      `**รายละเอียด:** ${row.summary || "รายจ่ายจากข้อความโรลเพลย์"}`,
      res?.investment?.plan?.immediate > 0 ? `**ผลตอบแทนทันที:** +${usd(res.investment.plan.immediate)} USD${res.investment.plan.estimated ? " (AI ประเมิน)" : " (ตามสัญญา)"}` : null,
      res?.investment?.plan?.quarterly > 0 ? `**ผลตอบแทนต่อไตรมาส:** +${usd(res.investment.plan.quarterly)} USD × ${res.investment.plan.quarters} ไตรมาส${res.investment.plan.quarterlyEstimated ? " (AI ประเมิน)" : " (ตามสัญญา)"}${res.investment.plan.termEstimated ? " · ระยะเวลาประเมินโดย AI" : ""}` : null,
      res?.investment?.creditError ? `⚠️ บันทึกผลตอบแทนทันทีไม่สำเร็จ: ${res.investment.creditError}` : null,
      row.msg_url ? `[เปิดข้อความโรลต้นทาง](${row.msg_url})` : null,
      failed ? `**สถานะ:** ไม่สำเร็จ · ไม่มีการหักเงิน\n**สาเหตุ:** ${reason || "ระบบไม่สามารถดำเนินรายการได้"}` :
        `${res.before == null ? "**เงินคลังคงเหลือ:**" : `**เงินคลังก่อนทำรายการ:** ${usd(res.before)} USD\n**เงินคลังคงเหลือ:**`} ${usd(res.balance)} USD${res.shortfall > 0 ? `\n⚠️ เงินคลังขาด ${usd(res.shortfall)} ระบบออกพันธบัตรในประเทศชดเชยให้อัตโนมัติ` : ""}`,
    ].filter(Boolean).join("\n"))
    .setFooter({ text: failed ? `AWB · รายการ #${row.id} · ไม่มีการบันทึกรายจ่าย` : `AWB · เลขที่บัญชี ${res.id} · รายการถูกบันทึกแล้ว` });
  return e;
}

async function notifyRpTransaction(row, res, message, options = {}) {
  const embed = receiptEmbed(row, res, options);
  const payload = { embeds: [embed], allowedMentions: { parse: [], repliedUser: false } };
  let channelSent = false;
  if (message?.reply) {
    try {
      await message.reply(payload);
      channelSent = true;
    } catch (err) {
      // หากตอบกลับข้อความต้นทางไม่ได้ ให้ส่งในห้อง/เธรดเดิมแทน โดยยังคงใช้รหัสรายการเดิม
      try {
        if (message.channel?.send) { await message.channel.send(payload); channelSent = true; }
      } catch (fallbackErr) {
        console.error(`[treasury] ส่งใบแจ้งธุรกรรมในห้องโรลไม่สำเร็จ #${row.id}:`, fallbackErr?.message || fallbackErr);
      }
      if (!channelSent) console.error(`[treasury] ตอบกลับข้อความโรลไม่สำเร็จ #${row.id}:`, err?.message || err);
    }
  } else if (row.channel_id && ctx.bot) {
    try {
      const channel = await ctx.bot.channels.fetch(row.channel_id).catch(() => null);
      if (channel?.send) { await channel.send(payload); channelSent = true; }
    } catch (err) {
      console.error(`[treasury] ส่งใบแจ้งธุรกรรมในห้องโรลไม่สำเร็จ #${row.id}:`, err?.message || err);
    }
  }

  // ส่ง DM เป็นอีกช่องทางหนึ่ง; หากผู้ใช้ปิด DM ระบบจะใช้กล่องส่วนตัวที่บอทสร้างไว้แทน (ถ้าทำได้)
  let privateSent = false;
  try {
    const sent = await sendPrivate(row.user_id, payload, true); // ใบแจ้งธุรกรรมเป็นการแจ้งเตือนสำคัญ จัดส่งเสมอแม้ปิด DM ทั่วไป
    privateSent = !!sent?.ok;
    if (!privateSent && !sent?.optedOut) console.warn(`[treasury] ส่งใบแจ้งธุรกรรมทาง DM/กล่องส่วนตัวไม่สำเร็จ #${row.id}`);
  } catch (err) {
    console.error(`[treasury] ส่งใบแจ้งธุรกรรมทาง DM ไม่สำเร็จ #${row.id}:`, err?.message || err);
  }
  return { channelSent, privateSent };
}

// บันทึกธุรกรรมและหักเงินทันทีเมื่อข้อความโรลผ่านเกณฑ์ ไม่ต้องรอการกดยืนยัน
async function settle(row, byId, message = null) {
  let res = null;
  let recovered = false;
  try {
    // หนี้ที่ระบุชำระใช้เส้นทางเดิมที่ต้องมีเงินพอ; รายจ่ายทั่วไปใช้ atomic path ที่คำนวณจากยอดล่าสุดใน D1
    res = row.is_debt
      ? await postEntry({ code: row.code, kind: "rp_spend", signed: -row.amount, category: "debt", purpose: row.summary, by: byId || row.user_id, source: "rp", ref: row.ref, overdraft: false, spend: false })
      : await postRpSpend(row, byId || row.user_id);
  } catch (error) {
    // D1 อาจบันทึกสำเร็จแล้วแต่การตอบกลับขาดหาย: ตรวจ ref ก่อนตัดสินว่าไม่สำเร็จ เพื่อไม่ให้หักซ้ำ
    const committed = await q("select id,balance_after from treasury_ledger where ref=?", [row.ref]).catch(() => []);
    if (committed.length) {
      res = { ok: true, id: committed[0].id, balance: Number(committed[0].balance_after || 0), before: null, shortfall: 0 };
      recovered = true;
      console.warn(`[treasury] กู้คืนผลธุรกรรมจากบัญชีหลัง D1 ตอบกลับผิดพลาด ${row.ref}: ${error?.message || error}`);
    } else {
      const reason = String(error?.message || error || "ระบบฐานข้อมูลไม่สามารถบันทึกรายการได้").slice(0, 500);
      await q("update treasury_pending set status='failed', decided_at=datetime('now'), result=? where id=? and status in ('pending','processing')", [reason, row.id]).catch(() => {});
      await notifyRpTransaction(row, null, message, { failed: true, reason });
      console.error(`[treasury] หักเงินจากโรลไม่สำเร็จ ${row.code} ${row.ref}: ${reason}`);
      return { ok: false, why: reason };
    }
  }
  if (!res?.ok) {
    const reason = String(res?.why || "ไม่สามารถหักเงินคลังได้").slice(0, 500);
    await q("update treasury_pending set status='failed', decided_at=datetime('now'), result=? where id=? and status in ('pending','processing')", [reason, row.id]).catch(() => {});
    await notifyRpTransaction(row, null, message, { failed: true, reason });
    return res || { ok: false, why: reason };
  }

  const debtsBefore = row.is_debt ? await economy.loadDebts(row.code) : [];
  const paid = row.is_debt ? await payDown(row.code, row.amount) : 0;
  let investment = null;
  if (!row.is_debt && row.investment_json) {
    try { investment = await applyInvestmentReturns(row, byId || row.user_id); }
    catch (err) { investment = { creditError: String(err?.message || err).slice(0, 180) }; console.error(`[treasury] บันทึกผลตอบแทนการลงทุน ${row.ref}:`, err?.message || err); }
  }
  if (investment?.balanceAdded > 0) res.balance = Number(res.balance || 0) + investment.balanceAdded;
  await q("update treasury_pending set status='confirmed', investment_registered=?, decided_at=datetime('now'), result=? where id=? and status in ('pending','processing')", [investment?.creditError ? 0 : 1, `หัก ${Math.round(row.amount)}${investment?.balanceAdded ? `; คืนผลตอบแทน ${Math.round(investment.balanceAdded)}` : ""} คลังเหลือ ${Math.round(res.balance)} · ${receiptCode(row, res.id)}`, row.id]);
  try {
    if (row.is_debt && paid > 0) {
      // Attribute the repayment to the actual creditor(s), then let the graph transmit
      // the financial improvement to their connected partners and union networks.
      let remaining = paid;
      const byLender = new Map();
      const orderedDebts = [...debtsBefore].sort((a, b) => (a.kind === "domestic" ? 0 : 1) - (b.kind === "domestic" ? 0 : 1) || Number(b.rate || 0) - Number(a.rate || 0));
      for (const debt of orderedDebts) {
        if (remaining <= 0) break;
        const portion = Math.min(Number(debt.principal) || 0, remaining);
        remaining -= portion;
        if (portion > 0 && debt.lender) byLender.set(String(debt.lender).toUpperCase(), (byLender.get(String(debt.lender).toUpperCase()) || 0) + portion);
      }
      const lenders = [...byLender.keys()];
      const kinds = lenders.length ? await q(`select code,kind from currencies where code in (${lenders.map(sq).join(",")})`) : [];
      const kindByCode = new Map(kinds.map(item => [String(item.code).toUpperCase(), item.kind]));
      if (byLender.size) {
        for (const [lender, amount] of byLender) {
          await recordEconomicNetworkEvent({ ref: `rp-network:${row.ref}:debt:${lender}`, originCode: row.code,
            counterpartyCode: lender, counterpartyType: kindByCode.get(lender) === "union" ? "union" : "country",
            eventType: "debt_repayment", category: "finance", amountUsd: amount, polarity: 1,
            details: `ชำระหนี้ ${row.code} → ${lender}: ${row.summary || "รายการชำระหนี้จากโรล"}` });
        }
      } else {
        await recordEconomicNetworkEvent({ ref: `rp-network:${row.ref}`, originCode: row.code,
          eventType: "debt_repayment", category: "finance", amountUsd: paid, polarity: 1,
          details: row.summary || "ชำระหนี้จากโรลเพลย์" });
      }
    } else {
      await recordEconomicNetworkEvent({
        ref: `rp-network:${row.ref}`,
        originCode: row.code,
        eventType: investment ? "commercial_investment" : "public_spending",
        category: row.category || "other",
        amountUsd: Number(row.amount) || 0,
        polarity: 1,
        details: row.summary || "รายจ่ายจากโรลเพลย์",
      });
    }
  } catch (error) { console.error("[economic-network] RP event:", error?.message || error); }
  await eventNote(`[AWB] ระบบประมวลผลการโรลของประเทศ ${row.code}: ${row.is_debt ? "ชำระหนี้" : "ใช้จ่าย"} ${usd(row.amount)} (${row.summary}) หักจากเงินคลังอัตโนมัติและบันทึกบัญชีแล้ว`);

  const result = { ...res, paid, investment };
  const notices = await notifyRpTransaction(row, result, message);
  console.log(`[treasury] หักเงินจากโรลอัตโนมัติ ${row.code} -${usd(row.amount)} (${receiptCode(row, res.id)}) ${row.summary} · แจ้งห้อง=${notices.channelSent} DM=${notices.privateSent}${recovered ? " · recovered" : ""}`);
  return result;
}

// ปิดคำขอรอยืนยันเก่าจากเวอร์ชันก่อนหน้า โดยไม่ให้ปุ่มเก่าทำรายการซ้ำ
export async function confirmPending(row) {
  if (row?.status === "confirmed") return { ok: false, why: "รายการนี้ถูกหักเงินและบันทึกไว้แล้ว" };
  return { ok: false, why: "ระบบเปลี่ยนเป็นการหักเงินอัตโนมัติแล้ว ปุ่มยืนยันแบบเดิมไม่สามารถใช้ได้" };
}
// ปิดคำขอค้างจากเวอร์ชันก่อนหน้าเมื่อหมดอายุ
export async function sweepPending() {
  // ซ่อมรายการที่บอทหยุดทำงานระหว่างกำลังหัก: ตรวจบัญชีก่อนเสมอ ป้องกันการหักซ้ำ
  const stuck = await q("select id,ref,code,user_id,amount,summary,investment_json from treasury_pending where status='processing' and created_at < datetime('now','-5 minutes') order by id limit 50");
  for (const row of stuck) {
    const ledger = (await q("select id,balance_after from treasury_ledger where ref=?", [row.ref]))[0];
    if (ledger) {
      await q("update treasury_pending set status='confirmed',decided_at=datetime('now'),result=? where id=? and status='processing'", [`กู้คืนสถานะจากบัญชี #${ledger.id}; ไม่หักซ้ำ`, row.id]);
      if (row.investment_json) {
        try {
          const recoveredPlan = await applyInvestmentReturns(row, row.user_id);
          await q("update treasury_pending set investment_registered=? where id=?", [recoveredPlan?.creditError ? 0 : 1, row.id]);
        } catch (err) { console.error(`[treasury] กู้คืนแผนผลตอบแทน ${row.ref}:`, err?.message || err); }
      }
    } else {
      await q("update treasury_pending set status='failed',decided_at=datetime('now'),result='หยุดระหว่างประมวลผลและไม่พบรายการในบัญชี; กรุณาส่งบทบาทใหม่' where id=? and status='processing'", [row.id]);
    }
  }
  // expires_at จะมีค่าเฉพาะคำขอจากเวอร์ชันที่ยังต้องกดยืนยัน; รายการใหม่ใช้ NULL เพราะประมวลผลทันที
  const rows = await q("select * from treasury_pending where status='pending' and expires_at is not null order by id limit 25");
  for (const row of rows) {
    await q("update treasury_pending set status='expired', decided_at=datetime('now'), result='ปิดคำขอยืนยันรุ่นเก่าหลังเปลี่ยนเป็นระบบหักอัตโนมัติ; ไม่มีการหักย้อนหลัง' where id=? and status='pending'", [row.id]).catch(() => {});
    if (row.prompt_channel_id && row.prompt_message_id && ctx.bot) {
      try {
        const promptChannel = await ctx.bot.channels.fetch(row.prompt_channel_id);
        const promptMessage = await promptChannel.messages.fetch(row.prompt_message_id);
        await promptMessage.edit({
          embeds: [new EmbedBuilder().setColor(COL.gray).setTitle(`ปิดคำขอยืนยันแบบเดิม · ${row.code}`)
            .setDescription("ระบบเปลี่ยนเป็นการหักเงินอัตโนมัติแล้ว คำขอเก่านี้ถูกปิดและไม่มีการหักย้อนหลัง")
            .setFooter({ text: `รายการเก่า #${row.id}` })],
          components: [],
        });
      } catch { /* ข้อความเดิมอาจถูกลบหรือบอทไม่มีสิทธิ์แก้ไข */ }
    }
    const msg = row.channel_id && row.message_id && ctx.bot ? await (async () => {
      try { const ch = await ctx.bot.channels.fetch(row.channel_id); return await ch.messages.fetch(row.message_id); } catch { return null; }
    })() : null;
    await msg?.reply({ content: `ℹ️ ระบบเปลี่ยนเป็นการหักเงินอัตโนมัติแล้ว คำขอยืนยันเก่าของรายการ #${row.id} ถูกปิดและไม่มีการหักย้อนหลัง`, allowedMentions: { parse: [] } }).catch(() => {});
  }
  const unregistered = await q("select id,ref,code,user_id,amount,summary,investment_json from treasury_pending where status='confirmed' and investment_json is not null and investment_registered=0 order by id limit 50");
  for (const row of unregistered) {
    try {
      const plan = await applyInvestmentReturns(row, row.user_id);
      await q("update treasury_pending set investment_registered=? where id=? and status='confirmed'", [plan?.creditError ? 0 : 1, row.id]);
    } catch (err) { console.error(`[treasury] retry investment registration ${row.ref}:`, err?.message || err); }
  }
  return rows.length;
}

export async function sweepInvestmentReturns() {
  const due = await q("select * from treasury_investments where status='active' and next_due_at<=datetime('now') order by next_due_at,id limit 50");
  let paid = 0, failed = 0;
  for (const row of due) {
    const installment = Number(row.quarters_paid || 0) + 1;
    const ref = `invest-return:${row.id}:${installment}`;
    try {
      const r = await postEntry({ code: row.code, kind: "investment_income", signed: Number(row.quarterly_return), category: "investment", purpose: `ผลตอบแทนการลงทุนไตรมาส ${installment}/${row.quarters_total}: ${row.purpose || ""}`, by: row.by_id || "system", source: "rp_investment", ref });
      if (!r.ok && !r.dup) { failed++; continue; }
      const existing = r.dup ? (await q("select id from treasury_ledger where ref=?", [ref]))[0] : null;
      const credited = r.ok || !!existing;
      if (!credited) { failed++; continue; }
      const nextPaid = installment;
      const done = nextPaid >= Number(row.quarters_total);
      const advanced = await q("update treasury_investments set quarters_paid=?,status=?,next_due_at=case when ?=1 then null else datetime('now','+12 hours') end,updated_at=datetime('now') where id=? and quarters_paid=? and status='active' returning id", [nextPaid, done ? "completed" : "active", done ? 1 : 0, row.id, row.quarters_paid || 0]);
      if (credited && advanced.length) {
        paid++;
        const note = `[AWB] ผลตอบแทนการลงทุน ${row.code}: +${usd(row.quarterly_return)} USD ไตรมาส ${installment}/${row.quarters_total} เข้าคลังแล้ว`;
        await eventNote(note);
        const owner = (await q("select owner_id from currencies where code=?", [row.code]))[0]?.owner_id;
        if (owner) dm(owner, { content: `💰 **ผลตอบแทนการลงทุนเข้าคลัง ${row.code}**
+${usd(row.quarterly_return)} USD · งวด ${installment}/${row.quarters_total}
${row.purpose || ""}` }).catch(() => {});
      }
    } catch (err) {
      failed++;
      console.error(`[treasury] investment return ${row.id}/${installment}:`, err?.message || err);
    }
  }
  const unionPending = await q("select ref,union_code,amount,purpose,investment_json from union_rp_impacts where investment_json is not null and investment_registered=0 order by id limit 50");
  for (const row of unionPending) {
    try {
      let plan = null;
      try { plan = JSON.parse(row.investment_json); } catch { plan = null; }
      const ledger = (await q("select by_id from union_treasury_ledger where ref=?", [row.ref]))[0];
      const result = await applyUnionInvestmentReturns({ unionCode: row.union_code, sourceRef: row.ref, principal: row.amount, plan, by: ledger?.by_id || "system", purpose: row.purpose });
      await q("update union_rp_impacts set investment_registered=? where ref=? and investment_registered=0", [result?.creditError ? 0 : 1, row.ref]);
      if (result?.creditError) failed++;
      else if (result?.credited) paid++;
    } catch (err) {
      failed++;
      console.error(`[treasury] retry union investment ${row.ref}:`, err?.message || err);
    }
  }

  const unionDue = await q("select * from union_treasury_investments where status='active' and next_due_at<=datetime('now') order by next_due_at,id limit 50");
  for (const row of unionDue) {
    const installment = Number(row.quarters_paid || 0) + 1;
    const ref = `union-invest-return:${row.id}:${installment}`;
    try {
      const r = await postUnionRpIncome({ unionCode: row.union_code, amount: Number(row.quarterly_return),
        purpose: `ผลตอบแทนไตรมาส ${installment}/${row.quarters_total}: ${row.purpose || ""}`, by: row.by_id || "system", ref });
      if (!r.ok) { failed++; continue; }
      const done = installment >= Number(row.quarters_total);
      const advanced = await q("update union_treasury_investments set quarters_paid=?,status=?,next_due_at=case when ?=1 then null else datetime('now','+12 hours') end,updated_at=datetime('now') where id=? and quarters_paid=? and status='active' returning id", [installment, done ? "completed" : "active", done ? 1 : 0, row.id, row.quarters_paid || 0]);
      if (advanced.length) {
        paid++;
        const owner = (await q("select owner_id from currencies where code=? and kind='union'", [row.union_code]))[0]?.owner_id;
        if (owner) dm(owner, { content: `💰 **ผลตอบแทนการลงทุนเข้าคลังกลาง ${row.union_code}**\n+${usd(row.quarterly_return)} USD · งวด ${installment}/${row.quarters_total}\n${row.purpose || ""}` }).catch(() => {});
      }
    } catch (err) {
      failed++;
      console.error(`[treasury] union investment return ${row.id}/${installment}:`, err?.message || err);
    }
  }
  return { due: due.length + unionDue.length, paid, failed };
}

const UNION_APPROVE_RE = /(ยืนยัน|อนุมัติ|รับรอง|confirm|approve)/i;
const UNION_REJECT_RE = /(ไม่\s*(?:ยืนยัน|อนุมัติ|รับรอง)|ปฏิเสธ|ไม่เห็นชอบ|ยกเลิก|reject|deny|decline|cancel)/i;
const UNION_POOL = { infra: 0.55, infrastructure: 0.55, edu: 0.45, education: 0.45, research: 0.45,
  health: 0.45, defense: 0.15, welfare: 0.25, emergency: 0.3, development: 0.35,
  admin: 0.05, administration: 0.05, other: 0.25 };

async function explicitUnionMention(text, preferredCode = null) {
  const unions = await q("select code,name,owner_id,rate from currencies where kind='union'");
  if (preferredCode) {
    const preferred = unions.find(x => String(x.code).toUpperCase() === String(preferredCode).toUpperCase());
    if (preferred) return { union: preferred, ambiguous: false };
  }
  const matched = unions.filter(x => new RegExp(`(^|[^A-Z0-9])${esc(x.code)}([^A-Z0-9]|$)`, "i").test(String(text || "")));
  if (matched.length > 1) return { union: null, ambiguous: true };
  return { union: matched[0] || null, ambiguous: false };
}

async function applyUnionSpendImpact(unionCode, amount, category, purpose, ref) {
  if (!ref) return { members: 0, gdp: 0, invest: 0, skipped: true };
  const marker = (await q("select status from union_rp_impacts where ref=?", [ref]))[0];
  if (!marker || marker.status !== "pending") return { members: 0, gdp: 0, invest: 0, duplicate: marker?.status === "applied" };
  const allMembers = await q(`select distinct e.code,e.gdp from union_members m join economies e on e.code=m.member_code
    where m.union_code=? and m.status='active' and e.gdp>0`, [unionCode]);
  const members = [];
  for (const member of allMembers) if (!(await rest.isCurrencyFrozen(member.code))) members.push(member);
  const totalGdp = members.reduce((sum, m) => sum + Number(m.gdp || 0), 0);
  const investShare = UNION_POOL[category] ?? UNION_POOL.other;
  const statements = [];
  let totalInvest = 0;
  for (const member of members) {
    const share = totalGdp > 0 ? Number(amount) * Number(member.gdp) / totalGdp : Number(amount) / members.length;
    const local = localSpendingFlow(share);
    const invest = share * investShare;
    totalInvest += invest;
    const shock = Math.min(1.5, 0.25 * share / Math.max(1, Number(member.gdp)) * 100);
    statements.push(`update economies set money=coalesce(money,0)+${num(local.moneySupplyDelta)},shock=min(8,coalesce(shock,0)+${num(shock)}),invest_pool=coalesce(invest_pool,0)+${num(invest)} where code=${sq(member.code)} and exists (select 1 from union_rp_impacts where ref=${sq(ref)} and status='pending');`);
    statements.push(`insert into econ_log (code,kind,amount,detail) select ${sq(member.code)},'union_project',${num(share)},${sq(`${unionCode}: ${String(purpose || "โครงการร่วม").slice(0,180)} · สัดส่วนลงทุน ${Math.round(investShare * 100)}%`)} where exists (select 1 from union_rp_impacts where ref=${sq(ref)} and status='pending');`);
  }
  statements.push(`update union_rp_impacts set status='applied',applied_at=datetime('now') where ref=${sq(ref)} and status='pending';`);
  statements.push(economicNetworkEventSql({ ref: `union-network:${ref}`, originType: "union", originCode: unionCode,
    eventType: "union_project", category: category || "other", amountUsd: Number(amount) || 0,
    polarity: 1, skipCodes: members.map(member => member.code), details: purpose || "โครงการเศรษฐกิจของสหภาพ" }));
  await qBatch(statements);
  try {
    await recordEconomicNetworkEvent({
      ref: `union-network:${ref}`,
      originType: "union",
      originCode: unionCode,
      eventType: "union_project",
      category: category || "other",
      amountUsd: Number(amount) || 0,
      polarity: 1,
      skipCodes: members.map(member => member.code),
      details: purpose || "โครงการเศรษฐกิจของสหภาพ",
    });
  } catch (error) { console.error("[economic-network] union project event:", error?.message || error); }
  return { members: members.length, gdp: totalGdp, invest: totalInvest };
}

export async function applyUnionTreasurySpendImpact({ unionCode, amount, category = "other", purpose = "โครงการร่วมของสหภาพ", ref } = {}) {
  const code = String(unionCode || "").trim().toUpperCase();
  const value = Number(amount);
  const key = String(ref || "").trim();
  if (!code || !key || !Number.isFinite(value) || value <= 0) return { members: 0, gdp: 0, invest: 0, error: "ข้อมูลโครงการสหภาพไม่ครบ" };
  await q("insert or ignore into union_rp_impacts (ref,union_code,amount,category,purpose,status) values (?,?,?,?,?,'pending')",
    [key, code, value, String(category || "other"), String(purpose || "โครงการร่วมของสหภาพ").slice(0, 300)]);
  return applyUnionSpendImpact(code, value, category, purpose, key);
}

export async function sweepUnionRpImpacts() {
  const rows = await q("select ref,union_code,amount,category,purpose from union_rp_impacts where status='pending' order by id limit 50");
  let applied = 0, failed = 0;
  for (const row of rows) {
    try {
      const result = await applyUnionSpendImpact(row.union_code, row.amount, row.category, row.purpose, row.ref);
      if (result.members || result.duplicate || !result.skipped) applied++;
    } catch (err) {
      failed++;
      console.error(`[treasury] retry union economic impact ${row.ref}:`, err?.message || err);
    }
  }
  return { due: rows.length, applied, failed };
}

async function postUnionRpSpend({ unionCode, amount, category, purpose, by, ref, investmentPlan = null }) {
  unionCode = String(unionCode || "").toUpperCase();
  amount = Number(amount);
  if (!unionCode || !(amount > 0) || !Number.isFinite(amount) || !ref) return { ok: false, why: "ข้อมูลธุรกรรมสหภาพไม่ครบ" };
  return withCurrencyWriteLock(`UNION:${unionCode}`, async () => {
    await q("insert or ignore into union_treasury_accounts (union_code) values (?)", [unionCode]);
    const dup = (await q("select id,signed,balance_after from union_treasury_ledger where ref=?", [ref]))[0];
    if (dup) return { ok: true, id: dup.id, balance: Number(dup.balance_after || 0), before: Number(dup.balance_after || 0) - Number(dup.signed || 0), duplicate: true };
    const account = (await q("select balance from union_treasury_accounts where union_code=?", [unionCode]))[0];
    if (Number(account?.balance || 0) < amount) return { ok: false, why: `เงินกองกลาง ${unionCode} ไม่เพียงพอ มี ${usd(account?.balance || 0)} แต่ต้องใช้ ${usd(amount)}` };
    await qBatch([
      `update union_treasury_accounts set balance=balance-${num(amount)},updated_at=datetime('now') where union_code=${sq(unionCode)} and balance>=${num(amount)} and not exists (select 1 from union_treasury_ledger where ref=${sq(ref)});`,
      `insert into union_treasury_ledger (union_code,kind,amount,signed,balance_after,source_type,source_name,purpose,by_id,ref)
        select ${sq(unionCode)},'rp_spend',${num(amount)},${num(-amount)},balance,'roleplay','RP',${sq(String(purpose || "รายจ่ายจากโรลสหภาพ").slice(0,300))},${sq(String(by || "system"))},${sq(ref)}
        from union_treasury_accounts where union_code=${sq(unionCode)} and changes()=1;`,
      `insert or ignore into union_rp_impacts (ref,union_code,amount,category,purpose,status,investment_json,investment_registered)
        select ref,union_code,${num(amount)},${sq(category || "other")},${sq(String(purpose || "รายจ่ายจากโรลสหภาพ").slice(0,300))},'pending',${investmentPlan ? sq(JSON.stringify(investmentPlan)) : 'NULL'},0
        from union_treasury_ledger where ref=${sq(ref)} and changes()=1;`,
    ]);
    const entry = (await q("select id,signed,balance_after from union_treasury_ledger where ref=?", [ref]))[0];
    if (!entry) {
      const current = (await q("select balance from union_treasury_accounts where union_code=?", [unionCode]))[0]?.balance || 0;
      return { ok: false, why: `ไม่สามารถตัดเงินจากคลังกลางได้ (ยอดคงเหลือ ${usd(current)}; อาจมีรายการอื่นตัดยอดพร้อมกัน)` };
    }
    return { ok: true, id: entry.id, before: Number(entry.balance_after) - Number(entry.signed), balance: Number(entry.balance_after) };
  });
}

async function approveUnionRpReply(m, text) {
  const sourceMessageId = m.reference?.messageId;
  if (!sourceMessageId) return null;
  const pending = (await q("select * from union_rp_pending where message_id=? and status='pending' order by id desc limit 1", [sourceMessageId]))[0];
  if (!pending) return null;
  const union = (await q("select owner_id,name from currencies where code=? and kind='union'", [pending.union_code]))[0];
  if (UNION_REJECT_RE.test(text)) {
    if (!union || String(union.owner_id) !== String(m.author.id)) {
      await m.reply({ content: `รายการนี้ปฏิเสธหรือยกเลิกได้เฉพาะผู้สร้างสหภาพ ${pending.union_code} เท่านั้น ยังไม่มีการหักเงิน`, allowedMentions: { repliedUser: false } }).catch(() => {});
      return { ok: false, waiting: true };
    }
    await q("update union_rp_pending set status='rejected',approved_by=?,decided_at=datetime('now') where id=? and status='pending'", [m.author.id, pending.id]);
    await m.reply({ content: `ปฏิเสธคำขอใช้เงินคลังกลาง ${pending.union_code} แล้ว · ไม่มีการหักเงิน`, allowedMentions: { parse: [] } }).catch(() => {});
    return { ok: false, rejected: true };
  }
  if (!UNION_APPROVE_RE.test(text)) return null;
  if (!new RegExp(`(^|[^A-Z0-9])${esc(pending.union_code)}([^A-Z0-9]|$)`, "i").test(text)) {
    await m.reply({ content: `เพื่อป้องกันการอนุมัติผิดรายการ กรุณาระบุรหัส **${pending.union_code}** ในข้อความยืนยัน`, allowedMentions: { repliedUser: false } }).catch(() => {});
    return { ok: false, waiting: true };
  }
  if (!union || String(union.owner_id) !== String(m.author.id)) {
    await m.reply({ content: `รายการนี้อนุมัติได้เฉพาะผู้สร้างสหภาพ ${pending.union_code} เท่านั้น ยังไม่มีการหักเงิน`, allowedMentions: { repliedUser: false } }).catch(() => {});
    return { ok: false, waiting: true };
  }
  const spendRef = `union-rp:${pending.ref}`;
  let investmentPlan = null;
  try { investmentPlan = pending.investment_json ? JSON.parse(pending.investment_json) : null; } catch { investmentPlan = null; }
  const result = await postUnionRpSpend({ unionCode: pending.union_code, amount: pending.amount, category: pending.category,
    purpose: pending.purpose, by: m.author.id, ref: spendRef, investmentPlan });
  if (!result.ok) {
    await m.reply({ content: `ยังไม่สามารถอนุมัติรายการ #${pending.id} ได้: ${result.why}`, allowedMentions: { repliedUser: false } }).catch(() => {});
    return result;
  }
  await q("update union_rp_pending set status='confirmed',approved_by=?,ledger_id=?,decided_at=datetime('now') where id=? and status='pending'", [m.author.id, result.id, pending.id]);
  const impact = await applyUnionSpendImpact(pending.union_code, pending.amount, pending.category, pending.purpose, spendRef).catch(err => { console.error("union RP impact:", err.message); return { members: 0, gdp: 0, invest: 0 }; });
  const investment = await applyUnionInvestmentReturns({ unionCode: pending.union_code, sourceRef: spendRef, principal: pending.amount, plan: investmentPlan, by: m.author.id, purpose: pending.purpose }).catch(err => ({ creditError: err?.message || "บันทึกผลตอบแทนไม่สำเร็จ" }));
  await q("update union_rp_impacts set investment_registered=? where ref=?", [investment?.creditError ? 0 : 1, spendRef]);
  await m.reply({ content: `✅ **ผู้สร้างยืนยันการใช้เงินสหภาพ ${pending.union_code} แล้ว**\nรายการ #${pending.id} · −${usd(pending.amount)} USD\nยอดกองกลางคงเหลือ ${usd(result.balance + Number(investment?.credited || 0))} USD${investment?.plan?.immediate > 0 ? `\nผลตอบแทนทันที +${usd(investment.plan.immediate)} USD` : ""}${investment?.plan?.quarterly > 0 ? `\nผลตอบแทนงวดละ +${usd(investment.plan.quarterly)} USD × ${investment.plan.quarters} ไตรมาส` : ""}\nผลประโยชน์กระจายสู่ประเทศสมาชิก ${impact.members} ประเทศ และเพิ่มกองทุนลงทุนรวม ${usd(impact.invest)} เพื่อส่งผลต่อ GDP ในรอบเศรษฐกิจถัดไป`, allowedMentions: { parse: [] } }).catch(() => {});
  return { ok: true, id: result.id, balance: result.balance + Number(investment?.credited || 0), impact, investment };
}

async function handleUnionRpMessage(m, text, union) {
  const member = (await q("select member_code,country from union_members where union_code=? and user_id=? and status='active' limit 1", [union.code, m.author.id]))[0];
  const isFounder = String(union.owner_id || "") === String(m.author.id);
  if (!isFounder && !member) {
    await m.reply({ content: `ตรวจพบการอ้างถึงสกุลเงินรวม **${union.code}** แต่ผู้ส่งไม่ได้เป็นผู้สร้างหรือสมาชิกที่ลงทะเบียนไว้ ระบบจึงไม่หักเงินจากสกุลเงินประเทศอื่น`, allowedMentions: { repliedUser: false } }).catch(() => {});
    return { ok: false, why: "ผู้ส่งไม่มีสิทธิ์ใช้คลังสหภาพ" };
  }
  const cur = (await q("select code,name,rate from currencies where code=? and kind='union'", [union.code]))[0];
  const candidates = extractAmounts(text, cur);
  if (!candidates.length) {
    await m.reply({ content: `พบการใช้จ่ายจาก ${union.code} แต่ไม่พบจำนวนเงินที่ระบุเป็น USD หรือ ${union.code} จึงยังไม่ทำรายการ`, allowedMentions: { repliedUser: false } }).catch(() => {});
    return null;
  }
  const decision = await judge(text, candidates, { code: union.code });
  if (!decision.spend || decision.confidence < R.minConfidence) return null;
  const amount = Number(candidates[decision.index]?.usd || 0);
  if (!(amount >= R.minUsd)) return null;
  const memberRows = await q(`select distinct e.gdp from union_members m join economies e on e.code=m.member_code where m.union_code=? and m.status='active'`, [union.code]);
  const unionGdp = memberRows.reduce((sum, x) => sum + Number(x.gdp || 0), 0);
  if (unionGdp > 0 && amount > unionGdp * R.maxGdpShare) {
    await m.reply({ content: `⚠ ยอด ${usd(amount)} สูงเกิน ${Math.round(R.maxGdpShare * 100)}% ของ GDP รวมสมาชิก ${union.code} จึงไม่ทำรายการอัตโนมัติ`, allowedMentions: { repliedUser: false } }).catch(() => {});
    return null;
  }
  const category = CATS[decision.category] ? decision.category : guessCat(text);
  const purpose = decision.summary || text.slice(0, 200);
  const investmentPlan = normalizeInvestmentPlan(decision.investment, candidates, amount, decision.index);
  if (isFounder) {
    const spendRef = `union-rp:msg:${m.id}`;
    const result = await postUnionRpSpend({ unionCode: union.code, amount, category, purpose, by: m.author.id, ref: spendRef, investmentPlan });
    if (!result.ok) {
      await m.reply({ content: `ไม่สามารถหักเงินจากคลังกลาง ${union.code} ได้: ${result.why}`, allowedMentions: { repliedUser: false } }).catch(() => {});
      return result;
    }
    const impact = await applyUnionSpendImpact(union.code, amount, category, purpose, spendRef).catch(err => { console.error("union RP impact:", err.message); return { members: 0, gdp: 0, invest: 0 }; });
    const investment = await applyUnionInvestmentReturns({ unionCode: union.code, sourceRef: spendRef, principal: amount, plan: investmentPlan, by: m.author.id, purpose }).catch(err => ({ creditError: err?.message || "บันทึกผลตอบแทนไม่สำเร็จ" }));
    await q("update union_rp_impacts set investment_registered=? where ref=?", [investment?.creditError ? 0 : 1, spendRef]);
    await m.reply({ content: `✅ **หักเงินจากคลังกลาง ${union.code} สำเร็จ**\n−${usd(amount)} USD · ยอดกองกลางคงเหลือ ${usd(result.balance + Number(investment?.credited || 0))} USD${investment?.plan?.immediate > 0 ? `\nผลตอบแทนทันที +${usd(investment.plan.immediate)} USD` : ""}${investment?.plan?.quarterly > 0 ? `\nผลตอบแทนงวดละ +${usd(investment.plan.quarterly)} USD × ${investment.plan.quarters} ไตรมาส` : ""}\nจัดสรรผลประโยชน์สู่สมาชิก ${impact.members} ประเทศ · กองทุนลงทุนรวม +${usd(impact.invest)} USD`, allowedMentions: { parse: [] } }).catch(() => {});
    return { ...result, impact, investment };
  }
  const ref = `union-msg:${m.id}`;
  await q("insert or ignore into union_rp_pending (ref,union_code,member_code,user_id,amount,category,purpose,channel_id,message_id,msg_url,status,investment_json) values (?,?,?,?,?,?,?,?,?,?,'pending',?)",
    [ref, union.code, member.member_code || null, m.author.id, amount, category, purpose, m.channelId || m.channel?.id || null, m.id, m.url || "", investmentPlan ? JSON.stringify(investmentPlan) : null]);
  const pending = (await q("select * from union_rp_pending where ref=?", [ref]))[0];
  if (!pending || pending.status !== "pending") return null;
  if (union.owner_id) dm(union.owner_id, { content: `**คำขอใช้เงินคลังกลาง ${union.code} รอการยืนยัน**\nประเทศสมาชิก: ${member.country || member.member_code || "ไม่ระบุ"}\nจำนวน: ${usd(amount)} USD\nรายละเอียด: ${purpose}\nข้อความต้นทาง: ${m.url || "เปิดดูในห้องโรล"}\n\nเพื่ออนุมัติ ให้ตอบกลับข้อความโรลต้นทางนี้และระบุ “${union.code} ยืนยันการทำธุรกรรม” ระบบจะหักจากคลังกลางเท่านั้น เมื่อผู้สร้างอนุมัติแล้ว` }).catch(() => {});
  await m.reply({ content: `🕒 ส่งคำขอใช้เงินจากคลังกลาง **${union.code}** แล้ว · รายการ #${pending.id}\nยังไม่มีการหักเงิน รอผู้สร้างสหภาพตอบกลับข้อความนี้พร้อมคำว่า **${union.code} ยืนยันการทำธุรกรรม**`, allowedMentions: { repliedUser: false } }).catch(() => {});
  return { ok: true, pending: true, id: pending.id };
}

export async function onRpMessage(m, preferredCode = null) {
  try {
    if (!R.enabled || m.author?.bot) return null;
    const text = String(m.cleanContent || "").trim();
    if (text.length < 5 || OOC_RE.test(text)) return null;
    const { getMeta } = await import("../core/lib.js");
    if ((await getMeta("treasury_rp")) === "0") return null;
    const approved = await approveUnionRpReply(m, text);
    if (approved) return approved;
    if (!SPEND_RE.test(text)) return null;
    const unionMatch = await explicitUnionMention(text, preferredCode);
    if (unionMatch.ambiguous) {
      await m.reply({ content: "ข้อความนี้อ้างถึงสกุลเงินรวมมากกว่าหนึ่งสกุล กรุณาแยกธุรกรรมให้ระบุสกุลเงินรวมเดียวเพื่อป้องกันการหักผิดบัญชี", allowedMentions: { repliedUser: false } }).catch(() => {});
      return null;
    }
    if (unionMatch.union) return await handleUnionRpMessage(m, text, unionMatch.union);
    const c = await ownCurrency(m.author.id, preferredCode);
    if (!c) {
      console.info(`[treasury] ไม่พบประเทศที่ระบุได้แน่ชัดสำหรับผู้ส่งข้อความ ${m.id} · user=${m.author.id} · forumCode=${preferredCode || "none"}`);
      return null;
    }
    const cur = (await q("select code,name,rate from currencies where code=?", [c.code]))[0];
    const e = await economy.loadEco(c.code); if (!e) return null;
    const ref = `msg:${m.id}`;
    if ((await q("select id from treasury_pending where ref=?", [ref])).length || (await q("select id from treasury_ledger where ref=?", [ref])).length) return null;
    const cands = extractAmounts(text, cur);
    if (!cands.length) {
      console.info(`[treasury] พบคำเกี่ยวกับรายจ่ายแต่ไม่พบจำนวนเงินที่ระบุสกุล ${c.code} · message=${m.id}`);
      return null;
    }
    const v = await judge(text, cands, c);
    if (!v.spend || v.confidence < R.minConfidence) {
      console.info(`[treasury] ข้ามข้อความ ${m.id} · ${c.code} · spend=${v.spend} confidence=${v.confidence} · ${String(text).slice(0, 100)}`);
      return null;
    }
    const amt = cands[v.index]?.usd;
    if (!(amt >= R.minUsd)) {
      console.info(`[treasury] ข้ามรายจ่าย ${c.code} · จำนวน ${usd(amt || 0)} ต่ำกว่าเกณฑ์ ${usd(R.minUsd)} · message=${m.id}`);
      return null;
    }
    if (amt > e.gdp * R.maxGdpShare) {
      console.log(`[treasury] โรลใช้เงินสูงผิดปกติ ${c.code} ${usd(amt)} (> ${Math.round(R.maxGdpShare * 100)}% GDP) ไม่หักอัตโนมัติ`);
      await m.reply({ content: `⚠ ยอด ${usd(amt)} สูงเกิน ${Math.round(R.maxGdpShare * 100)}% ของ GDP ระบบไม่หักอัตโนมัติ ให้ใช้ \`/treasury draw\` หรือแจ้งผู้ดูแล`, allowedMentions: { repliedUser: false } }).catch(() => {});
      return null;
    }
    const isDebt = DEBT_RE.test(text) ? 1 : 0;
    // insert-or-ignore ปิด race ของข้อความเดียวกันที่ถูกส่งเข้าตัวประมวลผลพร้อมกัน
    const investmentPlan = !isDebt ? normalizeInvestmentPlan(v.investment, cands, amt, v.index) : null;
    await q("insert or ignore into treasury_pending (ref,code,user_id,channel_id,message_id,msg_url,amount,category,summary,is_debt,status,investment_json) values (?,?,?,?,?,?,?,?,?,?, 'pending',?)",
      [ref, c.code, m.author.id, m.channelId || m.channel?.id || null, m.id, m.url || "", amt, v.category, v.summary, isDebt, investmentPlan ? JSON.stringify(investmentPlan) : null]);
    const row = (await q("select * from treasury_pending where ref=?", [ref]))[0];
    if (!row || !["pending", "processing"].includes(row.status)) return null;
    // claim ด้วย UPDATE ... RETURNING: มีเพียง process เดียวเท่านั้นที่มีสิทธิ์ตัดยอดรายการนี้
    const claimed = await q("update treasury_pending set status='processing' where id=? and status='pending' returning id", [row.id]);
    if (!claimed.length) return null;
    const result = await settle({ ...row, status: "processing" }, m.author.id, m);
    if (result?.ok) await m.react("✅").catch(() => {});
    else await m.react("⚠️").catch(() => {});
    return result;
  } catch (err) {
    console.error("treasury.rp:", err?.stack || err?.message || err);
    return null;
  }
}

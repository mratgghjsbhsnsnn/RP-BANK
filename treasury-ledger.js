// บัญชีเงินคลัง v5.5: เบิก (draw) · ถอน (withdraw จากทุนสำรอง/กองทุน) · ฝาก (deposit) · โอน (transfer) · ปรับยอดโดยผู้ดูแล · คืนรายการ
// และ "หักเงินอัตโนมัติทันที" เมื่อผู้เล่นโรลเพลย์ใช้เงินของรัฐ (อ่านข้อความโรลของเจ้าของสกุลเงิน)
// ยอดคงเหลืออยู่ที่ economies.treasury (เงินคลังสุทธิ) และ cash (เงินสดรวม) · ทุกรายการลง treasury_ledger และกระทบสูตรเศรษฐกิจจริง
import { q, qBatch, sq, askGemini, dm, sendPrivate, ctx, COL, foot } from "./lib.js";
import { randomUUID } from "node:crypto";
import { EmbedBuilder } from "discord.js";
import { RULES } from "./rules.js";
import * as economy from "./economy.js";
import { localSpendingFlow } from "./economy-accounting.js";

const R = RULES.treasury.rp, usd = economy.usd;
const sqn = v => (v == null ? "NULL" : sq(String(v)));
const num = n => (Number.isFinite(Number(n)) ? String(+Number(n).toPrecision(12)) : "0");
export const CATS = { defense: "กลาโหมและความมั่นคง", edu: "การศึกษา", health: "สาธารณสุข", infra: "โครงสร้างพื้นฐาน", welfare: "สวัสดิการ", admin: "บริหารราชการ", other: "อื่นๆ" };
// รายจ่ายที่เข้าสู่เศรษฐกิจ: กระตุ้นอุปสงค์เล็กน้อย (ตัวคูณ 0.5 ของสัดส่วน GDP สูงสุด +2) และบางหมวดเพิ่มกองทุนลงทุน (ช่วยการเติบโต)
const POOL = { infra: 0.4, edu: 0.35, health: 0.3, defense: 0.1, welfare: 0.1, admin: 0.05, other: 0.1 };

// ตั้งยอดเงินในคลังเป็นจำนวนจริงตามที่เจ้าของกรอก (ไม่ผ่านกรอบ GDP/ภาษีหรือ cooldown)
export async function setBalance(code, target, by, purpose = "เจ้าของประเทศแก้ไขยอดเงินในคลัง") {
  code = String(code || "").trim().toUpperCase();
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
  await qBatch(st);
  const ledgerRow = ref
    ? (await q("select id from treasury_ledger where ref=?", [ref]))[0]
    : (await q("select max(id) as id from treasury_ledger where code=?", [code]))[0];
  return { ok: true, id: ledgerRow?.id, balance: newBal, before: bal, shortfall };
}

export async function postEntry(options) {
  return withCurrencyWriteLock(options?.code, () => postEntryUnlocked(options || {}));
}

// เส้นทางหักจากโรลใช้ SQL คำนวณจากยอด treasury ปัจจุบัน ไม่ใช้ยอด snapshot ที่อ่านก่อนหน้า
// UPDATE, ออกหนี้ชดเชย, ปรับยอดเงินสด และ INSERT ledger อยู่ใน D1 batch transaction เดียว
async function postRpSpend(row, byId) {
  const code = String(row.code || "").trim().toUpperCase();
  const amount = Number(row.amount);
  const ref = String(row.ref || "");
  if (!code || !(amount > 0) || !Number.isFinite(amount) || !ref) return { ok: false, why: "ข้อมูลรายจ่ายจากโรลไม่ครบหรือจำนวนเงินไม่ถูกต้อง" };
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
    return { spend, index: 0, category: guessCat(text), summary: text.replace(/\s+/g, " ").slice(0, 80), confidence: spend ? 0.68 : 0 };
  };
  const fallback = heur();
  if (!R.aiConfirm) return fallback;
  try {
    const prompt = `ข้อความโรลเพลย์ของผู้เล่นประเทศ ${c.code}: """${text.slice(0, 600)}"""\nจำนวนเงินที่พบ: ${cands.map((x, k) => `[${k}] ${x.raw} = ${Math.round(x.usd)} USD`).join(" ; ")}\n` +
      `ตัดสินว่าข้อความนี้เป็นการ "ใช้จ่ายเงินของรัฐที่เกิดขึ้นแล้วหรือมีคำสั่งใช้จ่ายที่มีผลแล้ว" หรือไม่ โดยต้องแยกจากการเสนอ ขออนุมัติ วางแผนในอนาคต สมมติ การถาม รายรับ การยกเลิก หรือการปฏิเสธการจ่าย ` +
      `หากเป็นการซื้อ/จ่าย/โอน/เบิกเงินจริงหรือมีคำสั่งอนุมัติและดำเนินการแล้ว ให้ spend=true; ห้ามเลือกตัวเลขประชากร จำนวนสินค้า หรือปีงบประมาณแทนยอดเงิน ` +
      `ตอบ JSON เท่านั้น: {"spend":true|false,"index":ลำดับจำนวนเงินที่เป็นรายจ่ายหลัก,"category":"defense|edu|health|infra|welfare|admin|other","summary":"ไม่เกิน 80 ตัวอักษร","confidence":0-1}`;
    let res = await askGemini(prompt, true, { waitMs: 0 });
    if (typeof res === "string") res = JSON.parse(res.replace(/```json|```/g, "").trim());
    if (!res || typeof res.spend !== "boolean") return fallback;
    const confidence = Math.max(0, Math.min(1, Number(res.confidence) || 0));
    // AI เป็นตัวช่วย ไม่ให้ false-negative กลบข้อความที่มีคำจ่ายเงินจริงชัดเจนและไม่ใช่การเสนอ/ยกเลิก
    if ((!res.spend || confidence < R.minConfidence) && fallback.spend) return fallback;
    return { spend: res.spend, index: clamp0(res.index, cands.length), category: CATS[res.category] ? res.category : guessCat(text), summary: String(res.summary || text).slice(0, 80), confidence };
  } catch { return fallback; }
}
const clamp0 = (i, n) => { i = Math.round(Number(i)); return Number.isFinite(i) && i >= 0 && i < n ? i : 0; };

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

  const paid = row.is_debt ? await payDown(row.code, row.amount) : 0;
  await q("update treasury_pending set status='confirmed', decided_at=datetime('now'), result=? where id=? and status in ('pending','processing')", [`หัก ${Math.round(row.amount)} คลังเหลือ ${Math.round(res.balance)} · ${receiptCode(row, res.id)}`, row.id]);
  await eventNote(`[AWB] ระบบประมวลผลการโรลของประเทศ ${row.code}: ${row.is_debt ? "ชำระหนี้" : "ใช้จ่าย"} ${usd(row.amount)} (${row.summary}) หักจากเงินคลังอัตโนมัติและบันทึกบัญชีแล้ว`);

  const result = { ...res, paid };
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
  const stuck = await q("select id,ref from treasury_pending where status='processing' and created_at < datetime('now','-5 minutes') order by id limit 50");
  for (const row of stuck) {
    const ledger = (await q("select id,balance_after from treasury_ledger where ref=?", [row.ref]))[0];
    if (ledger) {
      await q("update treasury_pending set status='confirmed',decided_at=datetime('now'),result=? where id=? and status='processing'", [`กู้คืนสถานะจากบัญชี #${ledger.id}; ไม่หักซ้ำ`, row.id]);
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
  return rows.length;
}

export async function onRpMessage(m, preferredCode = null) {
  try {
    if (!R.enabled || m.author?.bot) return null;
    const text = String(m.cleanContent || "").trim();
    if (text.length < 8 || OOC_RE.test(text) || !SPEND_RE.test(text)) return null;
    const { getMeta } = await import("./lib.js");
    if ((await getMeta("treasury_rp")) === "0") return null;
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
    await q("insert or ignore into treasury_pending (ref,code,user_id,channel_id,message_id,msg_url,amount,category,summary,is_debt,status) values (?,?,?,?,?,?,?,?,?,?, 'pending')",
      [ref, c.code, m.author.id, m.channelId || m.channel?.id || null, m.id, m.url || "", amt, v.category, v.summary, isDebt]);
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

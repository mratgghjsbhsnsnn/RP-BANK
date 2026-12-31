// AWB Exchange: ตลาดเทรดจำลองที่แยกผู้เทรดออกจากเจ้าของประเทศโดยเด็ดขาด
//
// หลักการกันโกงและกันฮั้ว (ออกแบบให้ตัดช่องทางโกงที่ต้นเหตุ ไม่ใช่แค่ตามจับ)
//  1. การเทรดไม่กระทบอัตราแลกเปลี่ยนเลย (ราคามาจากการวิเคราะห์โรลเพลย์เท่านั้น) จึงไม่มีใครปั่นราคาด้วยการซื้อขายได้
//  2. คู่ค้าคือระบบกลาง (AWB Exchange) เสมอ ไม่มีการโอน/ซื้อขายระหว่างผู้เล่น จึงไม่มีการฮั้วส่งต่อกำไรหรือสร้างยอดซื้อขายเทียม
//  3. เจ้าของสกุลเงิน/ผู้แทน/สมาชิกสกุลเงินรวม เทรดได้ แต่ (ก) เทรดสกุลเงินของตนเองและสกุลเงินที่เกี่ยวข้องไม่ได้ (สกุลเงินที่ตนเป็นเจ้าของ/ผู้แทน/สมาชิก,
//     สหภาพเดียวกัน, คู่ความร่วมมือที่ตอบรับใน 14 วันหรือยังรอตอบรับ) และ (ข) ได้รับกำไรที่ขายได้เพียงส่วนหนึ่ง (ค่าเริ่มต้น 50%) ส่วนขาดทุนรับเต็ม
//     เพื่อไม่ให้การเป็นเจ้าของประเทศกลายเป็นข้อได้เปรียบในการหากำไร · ผู้ที่ถือสกุลเงินใดอยู่ รับบทบาทของสกุลเงินนั้นไม่ได้จนกว่าจะขายหมด
//  4. ราคาที่ใช้ซื้อขาย = อัตรา ณ ปัจจุบัน × เฟสที่ยังค้าง (ราคาเป้าหมาย) จึงไม่มีกำไรจากการรู้ล่วงหน้าว่าค่าเงินกำลังทยอยขึ้น/ลง
//  5. ระงับการเทรดสกุลเงินที่มีข้อมูลภายในค้างอยู่: ข้อเสนอเหตุการณ์ที่เจ้าของยังไม่ตอบ, ข้อความของเจ้าของ/ผู้แทนที่ยังไม่ถูกวิเคราะห์,
//     ช่วงที่ระบบกำลังวิเคราะห์, สกุลเงินที่เพิ่งเปิดใหม่
//  6. ถือครองขั้นต่ำก่อนขาย (ล็อต FIFO), เพดานสัดส่วนต่อสกุลเงิน, จำกัดจำนวนครั้งต่อวัน, พักระหว่างรายการ, ค่าธรรมเนียม
//  7. ตรวจจับความผิดปกติอัตโนมัติหลังทุกรอบวิเคราะห์ (ซื้อ/ขายก่อนค่าเงินขยับแรง, หลายคนซื้อพร้อมกัน, กำไรกระจุกสกุลเดียว) แล้วพักบัญชีเพื่อตรวจสอบ
//  8. อายุบัญชี Discord และระยะเวลาอยู่ในเซิร์ฟเวอร์ขั้นต่ำ กันบัญชีสร้างใหม่เพื่อโกง
// ข้อจำกัดที่ยอมรับ: ไม่มีระบบใดกันการที่เจ้าของใช้ "บัญชี Discord อื่น" ได้ 100% จึงมีข้อ 7 และเครื่องมือผู้ดูแล /tradeadmin
import { isCodeSigned } from "./contract.js";
import { SlashCommandBuilder, EmbedBuilder, PermissionFlagsBits } from "discord.js";
import { q, sq, dm, getMeta, COL, foot, fmt, pct, sgn, unix, ADMIN, E, hasAdmin } from "../core/lib.js";
import * as rest from "../core/rest.js";

const num = (k, d) => (Number(E[k]) > 0 ? Number(E[k]) : d);
export const CFG = {
  START_CASH: num("TRADE_START_CASH", 10000),         // เงินตั้งต้น (USD จำลอง)
  FEE_PCT: num("TRADE_FEE_PCT", 1),                    // ค่าธรรมเนียมต่อรายการ (%)
  HOLD_HOURS: num("TRADE_HOLD_HOURS", 6),              // ถือครองขั้นต่ำก่อนขาย (ชั่วโมง)
  POS_CAP_PCT: num("TRADE_POS_CAP_PCT", 25),           // มูลค่าต่อสกุลเงินไม่เกินกี่ % ของพอร์ต
  MIN_TRADE: num("TRADE_MIN_USD", 10),
  MAX_PER_DAY: num("TRADE_MAX_PER_DAY", 20),
  COOLDOWN_MIN: num("TRADE_COOLDOWN_MIN", 10),         // พักระหว่างรายการในสกุลเงินเดียวกัน
  NEW_CCY_DAYS: num("TRADE_NEW_CURRENCY_DAYS", 3),     // สกุลเงินใหม่ต้องมีอายุก่อนเทรดได้
  MIN_ACCOUNT_DAYS: num("TRADER_MIN_ACCOUNT_DAYS", 14),
  MIN_JOIN_DAYS: num("TRADER_MIN_JOIN_DAYS", 3),
  ROLE_PROFIT_SHARE: Math.min(1, Math.max(0.05, num("TRADE_ROLE_PROFIT_PCT", 50) / 100)),   // ส่วนแบ่งกำไรของเจ้าของ/ผู้แทน/สมาชิก
  PARTNER_DAYS: num("TRADE_PARTNER_DAYS", 14),         // คู่ความร่วมมือที่ตอบรับภายในกี่วัน ห้ามเทรดกัน
  AUDIT_HOURS: num("TRADE_AUDIT_HOURS", 24),           // ตรวจย้อนหลังก่อนค่าเงินขยับกี่ชั่วโมง
  FLAG_USD: num("TRADE_FLAG_MIN_USD", 500),             // ขั้นต่ำของมูลค่ารายการที่จะถูกตรวจ (และอย่างน้อย 10% ของเงินตั้งต้น)
  FLAG_MOVE_PCT: num("TRADE_FLAG_MOVE_PCT", 8),         // ค่าเงินต้องขยับอย่างน้อยกี่ % จึงตรวจย้อนหลัง
  AUTO_REVIEW_FLAGS: num("TRADE_AUTO_REVIEW_FLAGS", 3),
};

// ---------- ล็อกต่อผู้ใช้ กันกดซ้ำพร้อมกัน ----------
const locks = new Map();
async function withLock(uid, fn) {
  const prev = locks.get(uid) || Promise.resolve();
  let release; const gate = new Promise(r => (release = r));
  locks.set(uid, prev.then(() => gate));
  await prev;
  try { return await fn(); } finally { release(); if (locks.get(uid) === gate) locks.delete(uid); }
}

// ---------- บทบาทและความเกี่ยวข้อง ----------
// บทบาทของผู้ใช้ (ใช้ลดส่วนแบ่งกำไร): "เจ้าของ" | "ผู้แทน" | "สมาชิก" | null
export async function roleKind(uid) {
  const [o] = await q("select 1 as x from currencies where owner_id=? limit 1", [uid]);
  if (o) return "เจ้าของ";
  const [r] = await q("select 1 as x from representatives where user_id=? limit 1", [uid]);
  if (r) return "ผู้แทน";
  const [u] = await q("select 1 as x from union_members where user_id=? and status='active' limit 1", [uid]);
  return u ? "สมาชิก" : null;
}
// ผู้ที่ถือสกุลเงินใดอยู่ รับบทบาทของสกุลเงินนั้น (เจ้าของ/ผู้แทน/สมาชิก/รับโอน) ไม่ได้ ต้องขายให้หมดก่อน คืน null ถ้าไม่ขัด
export async function roleBlock(uid, codes = []) {
  const cs = [...new Set((codes || []).filter(Boolean).map(c => String(c).toUpperCase()))];
  if (!cs.length) return null;
  const [h] = await q(`select code from trade_lots where user_id=? and code in (${cs.map(sq).join(",")}) limit 1`, [uid]);
  return h ? `ผู้ใช้นี้ถือสกุลเงิน ${h.code} อยู่ในบัญชีเทรด ต้องขายให้หมดก่อนจึงรับบทบาทของสกุลเงินนี้ได้ (กันการเทรดสกุลเงินของตนเอง)` : null;
}
// สกุลเงินทั้งหมดที่ผู้ใช้เกี่ยวข้อง พร้อมเหตุผล: Map(code -> เหตุผล)
async function linked(uid) {
  const m = new Map(), add = (c, why) => { if (c && !m.has(c)) m.set(c, why); };
  for (const r of await q("select code,coalesce(kind,'rp') as kind from currencies where owner_id=?", [uid])) {
    add(r.code, "ท่านเป็นเจ้าของสกุลเงินนี้");
    if (r.kind === "union") for (const u of await q("select member_code from union_members where union_code=? and status='active'", [r.code])) add(u.member_code, "ท่านเป็นเจ้าของสกุลเงินรวมที่มีประเทศนี้เป็นสมาชิก");
  }
  for (const r of await q("select code from representatives where user_id=?", [uid])) add(r.code, "ท่านเป็นผู้แทนของสกุลเงินนี้");
  for (const u of await q("select union_code,member_code from union_members where user_id=? and status='active'", [uid])) { add(u.union_code, "ท่านเป็นสมาชิกของสกุลเงินรวมนี้"); add(u.member_code, "ท่านเป็นสมาชิกที่ลงทะเบียนของประเทศนี้"); }
  // คู่ความร่วมมือ: ตอบรับแล้วภายใน PARTNER_DAYS หรือยังรอตอบรับ
  for (const c of [...m.keys()]) {
    for (const p of await q(`select proposer_code,target_code from coop_proposals where (proposer_code=? or target_code=?) and (status='pending' or (status='accepted' and decided_at>=datetime('now','-${Math.floor(CFG.PARTNER_DAYS)} day')))`, [c, c]))
      add(p.proposer_code === c ? p.target_code : p.proposer_code, `สกุลเงินนี้เป็นคู่ความร่วมมือของ ${c} ซึ่งท่านมีบทบาทเกี่ยวข้อง`);
  }
  // ผู้เกี่ยวข้องกับการโจมตีค่าเงินภายใน 7 วัน (ทั้งผู้โจมตีและเป้าหมาย) เทรดสกุลเงินของกันและกันไม่ได้ กันการใช้ข้อมูลล่วงหน้า
  for (const c of [...m.keys()]) {
    for (const a of await q("select attacker_code,target_code from attacks where (attacker_code=? or target_code=?) and created_at>=datetime('now','-7 day')", [c, c]))
      add(a.attacker_code === c ? a.target_code : a.attacker_code, a.attacker_code === c ? "ท่านเพิ่งโจมตีค่าเงินสกุลนี้" : "สกุลเงินนี้เพิ่งโจมตีค่าเงินของท่าน");
  }
  return m;
}
async function related(uid, code) { return (await linked(uid)).get(code) || null; }

// ---------- ราคา ----------
async function priceMap() {
  const cs = await q("select code,name,country,coalesce(kind,'rp') as kind,rate,locked,owner_id,created_at from currencies where code!='USD'");
  const ph = await q("select code,mul from rate_phases where status in ('pending','applying')");
  const m = new Map(cs.map(c => [c.code, { ...c, mulp: 1, pend: 0 }]));
  for (const p of ph) { const o = m.get(p.code); if (o) { o.mulp *= p.mul; o.pend++; } }
  for (const o of m.values()) o.price = o.rate > 0 ? o.rate * o.mulp : 0;       // ราคาเป้าหมาย = อัตราปัจจุบัน × เฟสที่ค้าง
  return m;
}
const ageMs = s => Date.now() - new Date(String(s).replace(" ", "T") + "Z").getTime();

// เหตุผลที่ระงับการเทรดสกุลเงินนี้ในขณะนี้ (null = เทรดได้)
async function freezeReason(c) {
  if (await rest.isCurrencyFrozen(c.code)) return "สกุลเงินนี้อยู่ในสถานะ (พัก) ตลาดซื้อขายจึงหยุดทำงานจนกว่าจะกลับมา";
  if (c.kind !== "rp") return "ตลาดนี้เปิดเทรดเฉพาะสกุลเงินในโลกโรลเพลย์";
  if (c.locked) return "สกุลเงินนี้ถูกล็อกโดยผู้ดูแลระบบ";
  if (c.owner_id && !(await isCodeSigned(c.code))) return "เจ้าของสกุลเงินนี้ยังไม่ยอมรับสัญญาฉบับปัจจุบัน จึงเทรดสกุลเงินนี้ไม่ได้ (ดู /terms)";
  if (c.rate > 0 && ageMs(c.created_at) < CFG.NEW_CCY_DAYS * 86400000) return `สกุลเงินเปิดใหม่ ต้องมีอายุครบ ${CFG.NEW_CCY_DAYS} วันจึงเทรดได้`;
  const [run] = await q("select id from analysis_runs where status in ('running','partial') limit 1");
  const since = Number(await getMeta("analysis_running")) || 0;                    // เวลาเริ่มวิเคราะห์ (0 = ไม่ได้วิเคราะห์) หมดอายุเอง 15 นาที กันค้างหากระบบล่ม
  if (run || (since && Date.now() - since < 15 * 60000)) return "ระบบกำลังวิเคราะห์ ปิดการเทรดชั่วคราวเพื่อความเป็นธรรม ลองใหม่ในไม่กี่นาที";
  const [ev] = await q("select 1 as x from awb_events where code=? and status='pending' limit 1", [c.code]);
  if (ev) return "สกุลเงินนี้มีข้อเสนอเหตุการณ์ที่เจ้าของยังไม่ตอบ จึงปิดการเทรดจนกว่าจะมีผล (กันการใช้ข้อมูลภายใน)";
  const [cp] = await q("select 1 as x from coop_proposals where status='pending' and (target_code=? or proposer_code=?) limit 1", [c.code, c.code]);
  if (cp) return "สกุลเงินนี้มีข้อเสนอความร่วมมือระหว่างประเทศที่ยังรอตอบรับ จึงปิดการเทรดจนกว่าจะมีผล (กันการใช้ข้อมูลภายใน)";
  const evFloor = Number(await getMeta("ev_floor")) || 0;
  const [msg] = await q(`select 1 as x from events where analyzed=0 and id>? and author_id is not null and (author_id=? or author_id in (select user_id from representatives where code=?)) limit 1`, [evFloor, c.owner_id || "", c.code]);
  if (msg) return "เจ้าของหรือผู้แทนสกุลเงินนี้มีข้อความที่ระบบยังไม่ได้วิเคราะห์ จึงปิดการเทรดจนกว่ารอบวิเคราะห์จะประมวลผล (กันการใช้ข้อมูลภายใน)";
  return null;
}

// ---------- พอร์ต ----------
const trader = async uid => (await q("select * from traders where user_id=?", [uid]))[0];
async function portfolio(uid, pm) {
  pm = pm || await priceMap();
  const lots = await q("select id,code,qty,price,bought_at from trade_lots where user_id=? order by id", [uid]);
  const by = new Map();
  for (const l of lots) {
    const o = by.get(l.code) || { code: l.code, qty: 0, cost: 0, locked: 0, unlock: null };
    o.qty += l.qty; o.cost += l.qty * l.price;
    const wait = CFG.HOLD_HOURS * 3600000 - ageMs(l.bought_at);
    if (wait > 0) { o.locked += l.qty; const at = Date.now() + wait; if (!o.unlock || at < o.unlock) o.unlock = at; }
    by.set(l.code, o);
  }
  const pos = [...by.values()].map(o => { const p = pm.get(o.code); const price = p?.price ?? 0; return { ...o, avg: o.qty ? o.cost / o.qty : 0, price, value: o.qty * price, country: p?.country }; });
  return { pos, holdings: pos.reduce((a, b) => a + b.value, 0), lots };
}
async function equityOf(uid, pm) { const t = await trader(uid); const p = await portfolio(uid, pm); return { t, ...p, equity: (t?.cash || 0) + p.holdings }; }

// ---------- คำสั่ง ----------
const codeOpt = o => o.setName("code").setDescription("รหัสสกุลเงิน เช่น THB").setRequired(true).setMaxLength(8);
export const commands = [
  new SlashCommandBuilder().setName("trade").setDescription("ตลาดเทรดจำลอง AWB Exchange (แยกจากเจ้าของสกุลเงิน)")
    .addSubcommand(s => s.setName("register").setDescription("เปิดบัญชีเทรดจำลอง"))
    .addSubcommand(s => s.setName("buy").setDescription("ซื้อสกุลเงินด้วย USD จำลอง").addStringOption(codeOpt)
      .addNumberOption(o => o.setName("usd").setDescription("จำนวน USD ที่ใช้ซื้อ").setRequired(true).setMinValue(1)))
    .addSubcommand(s => s.setName("sell").setDescription("ขายสกุลเงินที่ถืออยู่").addStringOption(codeOpt)
      .addNumberOption(o => o.setName("qty").setDescription("จำนวนหน่วยที่ขาย").setMinValue(0))
      .addBooleanOption(o => o.setName("all").setDescription("ขายทั้งหมดที่ขายได้")))
    .addSubcommand(s => s.setName("portfolio").setDescription("ดูพอร์ตและกำไรขาดทุน"))
    .addSubcommand(s => s.setName("history").setDescription("ประวัติรายการซื้อขายของท่าน"))
    .addSubcommand(s => s.setName("leaderboard").setDescription("อันดับผู้เทรดตามผลตอบแทน"))
    .addSubcommand(s => s.setName("rules").setDescription("กติกาและมาตรการป้องกันการโกง"))
    .addSubcommand(s => s.setName("close").setDescription("ปิดบัญชีเทรด (ขายทุกอย่างก่อน)")),
  new SlashCommandBuilder().setName("tradeadmin").setDescription("ควบคุมตลาดเทรดจำลอง (ผู้ดูแลระบบ)").setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand(s => s.setName("flags").setDescription("รายการความผิดปกติที่รอตรวจสอบ"))
    .addSubcommand(s => s.setName("review").setDescription("ตัดสินความผิดปกติ")
      .addIntegerOption(o => o.setName("id").setDescription("เลขรายการ").setRequired(true))
      .addStringOption(o => o.setName("action").setDescription("ผลการตรวจสอบ").setRequired(true).addChoices({ name: "ไม่พบความผิด (คืนสิทธิ์)", value: "clear" }, { name: "ยืนยันความผิด (ระงับบัญชี)", value: "confirm" })))
    .addSubcommand(s => s.setName("suspend").setDescription("ระงับบัญชีเทรด").addUserOption(o => o.setName("user").setDescription("ผู้ใช้").setRequired(true)).addStringOption(o => o.setName("reason").setDescription("เหตุผล").setRequired(true).setMaxLength(200)))
    .addSubcommand(s => s.setName("unsuspend").setDescription("คืนสิทธิ์บัญชีเทรด").addUserOption(o => o.setName("user").setDescription("ผู้ใช้").setRequired(true)))
    .addSubcommand(s => s.setName("user").setDescription("ตรวจสอบบัญชีเทรดของผู้ใช้").addUserOption(o => o.setName("user").setDescription("ผู้ใช้").setRequired(true)))
    .addSubcommand(s => s.setName("stats").setDescription("สถิติของตลาดเทรด")),
];

const RULES = [
  `**ตลาดจำลอง** ซื้อขายด้วย USD จำลอง ตั้งต้น ${fmt(CFG.START_CASH)} USD ไม่มีมูลค่าจริงและ **การเทรดไม่ทำให้อัตราแลกเปลี่ยนเปลี่ยน** (ราคามาจากการวิเคราะห์โรลเพลย์เท่านั้น)`,
  `**เจ้าของประเทศเทรดได้ แต่มีข้อจำกัด** เจ้าของสกุลเงิน ผู้แทน และสมาชิกสกุลเงินรวม เทรดสกุลเงินอื่นได้ แต่เทรดสกุลเงินของตนเองไม่ได้ รวมถึงสกุลเงินที่เกี่ยวข้อง (สหภาพเดียวกัน, คู่ความร่วมมือที่ตอบรับภายใน ${CFG.PARTNER_DAYS} วันหรือยังรอตอบรับ) และ **ได้รับกำไรที่ขายได้ ${Math.round(CFG.ROLE_PROFIT_SHARE * 100)}% ของปกติ** (ขาดทุนรับเต็ม) ผู้ที่ถือสกุลเงินใดอยู่ รับบทบาทของสกุลเงินนั้นไม่ได้จนกว่าจะขายหมด`,
  `**ไม่มีการซื้อขายระหว่างผู้เล่น** คู่ค้าคือระบบกลางเสมอ จึงไม่มีการฮั้วโอนกำไรหรือสร้างยอดเทียม`,
  `**ราคาเป็นธรรม** ใช้ราคาเป้าหมาย (อัตราปัจจุบันรวมเฟสที่กำลังทยอยปรับ) จึงไม่มีกำไรจากการรอเฟส ค่าธรรมเนียม ${CFG.FEE_PCT}% ต่อรายการ`,
  `**ปิดการเทรดชั่วคราว** เมื่อสกุลเงินมีข้อเสนอเหตุการณ์ที่เจ้าของยังไม่ตอบ, เจ้าของ/ผู้แทนมีข้อความที่ยังไม่ถูกวิเคราะห์, ระบบกำลังวิเคราะห์ หรือสกุลเงินอายุไม่ถึง ${CFG.NEW_CCY_DAYS} วัน`,
  `**ถือครองขั้นต่ำ ${CFG.HOLD_HOURS} ชั่วโมง** ก่อนขาย (นับแยกแต่ละล็อต) · ถือต่อสกุลเงินไม่เกิน ${CFG.POS_CAP_PCT}% ของพอร์ต · ไม่เกิน ${CFG.MAX_PER_DAY} รายการต่อวัน · พัก ${CFG.COOLDOWN_MIN} นาทีต่อสกุลเงิน · ไม่มีการขายชอร์ต`,
  `**ตรวจจับอัตโนมัติ** หลังทุกรอบวิเคราะห์ ระบบตรวจการซื้อขายก่อนค่าเงินขยับแรง การซื้อพร้อมกันหลายบัญชี และกำไรที่กระจุกในสกุลเดียว พบซ้ำหลายครั้งบัญชีจะถูกพักเพื่อให้ผู้ดูแลระบบตรวจสอบ`,
  `**เงื่อนไขบัญชี** บัญชี Discord อายุอย่างน้อย ${CFG.MIN_ACCOUNT_DAYS} วัน และอยู่ในเซิร์ฟเวอร์อย่างน้อย ${CFG.MIN_JOIN_DAYS} วัน การใช้บัญชีสำรองเพื่อเลี่ยงกติกาเป็นความผิดร้ายแรง`,
];

export async function handle(i, say) {
  const n = i.commandName;
  if (n !== "trade" && n !== "tradeadmin") return false;
  const sub = i.options.getSubcommand(), uid = i.user.id;
  if (n === "tradeadmin") {
    if (!["flags", "review", "suspend", "unsuspend", "user", "stats"].includes(sub)) return say("ไม่รู้จักคำสั่งย่อยของ /tradeadmin กรุณาเลือก flags, review, suspend, unsuspend, user หรือ stats");
    return adminHandle(i, sub, say);
  }
  if (!["rules", "leaderboard", "register", "portfolio", "history", "close", "buy", "sell"].includes(sub)) return say("ไม่รู้จักคำสั่งย่อยของ /trade กรุณาเลือก rules, leaderboard, register, portfolio, history, close, buy หรือ sell");

  if (sub === "rules") return say({ embeds: [new EmbedBuilder().setColor(COL.blue).setTitle("กติกาและมาตรการป้องกันการโกง · AWB Exchange").setDescription(RULES.join("\n\n")).setFooter(foot())] });

  if (sub === "leaderboard") {
    const pm = await priceMap(), ts = await q("select * from traders where status!='closed'");
    const rows = [];
    for (const t of ts) { const p = await portfolio(t.user_id, pm); rows.push({ id: t.user_id, role: await roleKind(t.user_id), ret: ((t.cash + p.holdings) / t.start_cash - 1) * 100, eq: t.cash + p.holdings, flag: t.status !== "active" }); }
    rows.sort((a, b) => b.ret - a.ret);
    if (!rows.length) return say("ยังไม่มีผู้เทรด เปิดบัญชีได้ด้วย /trade register");
    const mine = rows.findIndex(r => r.id === uid);
    return say({ embeds: [new EmbedBuilder().setColor(COL.gold).setTitle("อันดับผู้เทรด AWB Exchange")
      .setDescription(rows.slice(0, 10).map((r, k) => `${k + 1}. <@${r.id}> · ${sgn(r.ret)} · ${fmt(r.eq)} USD${r.role ? ` · ${r.role}` : ""}${r.flag ? " · อยู่ระหว่างตรวจสอบ" : ""}`).join("\n"))
      .setFooter({ text: mine >= 0 ? `อันดับของท่าน ${mine + 1}/${rows.length}` : `ผู้เทรดทั้งหมด ${rows.length} คน` })] });
  }

  if (sub === "register") {
    const ex = await trader(uid);
    if (ex && ex.status !== "closed") return say(`ท่านมีบัญชีเทรดอยู่แล้ว (สถานะ ${ex.status}) ดูพอร์ตด้วย /trade portfolio`);
    if (i.user.bot) return say("บอทเปิดบัญชีเทรดไม่ได้");
    const acct = (Date.now() - i.user.createdTimestamp) / 86400000, joined = i.member?.joinedTimestamp ? (Date.now() - i.member.joinedTimestamp) / 86400000 : null;
    if (acct < CFG.MIN_ACCOUNT_DAYS) return say(`บัญชี Discord ต้องมีอายุอย่างน้อย ${CFG.MIN_ACCOUNT_DAYS} วันจึงเปิดบัญชีเทรดได้`);
    if (joined != null && joined < CFG.MIN_JOIN_DAYS) return say(`ต้องอยู่ในเซิร์ฟเวอร์อย่างน้อย ${CFG.MIN_JOIN_DAYS} วันจึงเปิดบัญชีเทรดได้`);
    if (ex) await q("update traders set status='active', closed_at=null where user_id=?", [uid]);       // เปิดบัญชีเดิมอีกครั้ง (คงเงินสดเดิม ไม่รีเซ็ตเงินตั้งต้น)
    else await q("insert into traders (user_id,cash,start_cash) values (?,?,?)", [uid, CFG.START_CASH, CFG.START_CASH]);
    return say({ embeds: [new EmbedBuilder().setColor(COL.up).setTitle("เปิดบัญชีเทรดเรียบร้อย").setDescription(`เงินจำลอง **${fmt(ex ? (await trader(uid)).cash : CFG.START_CASH)} USD**\nซื้อด้วย \`/trade buy\` ดูพอร์ตด้วย \`/trade portfolio\`\n\nโปรดอ่าน \`/trade rules\`${(await roleKind(uid)) ? `\nท่านเป็น${await roleKind(uid)}สกุลเงิน จึงเทรดสกุลเงินของตนเองและสกุลเงินที่เกี่ยวข้องไม่ได้ และได้รับส่วนแบ่งกำไรที่ขายได้ ${Math.round(CFG.ROLE_PROFIT_SHARE * 100)}%` : ""}`).setFooter(foot())] });
  }

  const t = await trader(uid);
  if (!t || t.status === "closed") return say("ท่านยังไม่มีบัญชีเทรด เปิดได้ด้วย /trade register");

  if (sub === "portfolio") {
    const { pos, holdings, equity } = await equityOf(uid), ret = (equity / t.start_cash - 1) * 100;
    const e = new EmbedBuilder().setColor(ret >= 0 ? COL.up : COL.down).setTitle("พอร์ตของท่าน")
      .setDescription(`มูลค่ารวม **${fmt(equity)} USD** (${sgn(ret)} จากเงินตั้งต้น ${fmt(t.start_cash)})\nเงินสด ${fmt(t.cash)} USD · สินทรัพย์ ${fmt(holdings)} USD${(await roleKind(uid)) ? `\nท่านเป็น${await roleKind(uid)}สกุลเงิน: กำไรที่ขายได้รับ ${Math.round(CFG.ROLE_PROFIT_SHARE * 100)}% ของปกติ เทรดสกุลเงินของตนเองและที่เกี่ยวข้องไม่ได้` : ""}${t.status !== "active" ? `\n**สถานะบัญชี: ${t.status === "review" ? "อยู่ระหว่างตรวจสอบ (ซื้อไม่ได้)" : "ถูกระงับ"}**` : ""}`).setFooter(foot());
    if (pos.length) e.addFields({ name: "สินทรัพย์", value: pos.map(p => `**${p.code}** ${p.country || ""} · ${fmt(p.qty)} หน่วย · ต้นทุนเฉลี่ย ${fmt(p.avg)} → ราคา ${fmt(p.price)} (${sgn(pct(p.price, p.avg))})${p.locked > 0.0000001 ? `\n   ล็อกอยู่ ${fmt(p.locked)} หน่วย ขายได้ <t:${Math.floor(p.unlock / 1000)}:R>` : ""}`).join("\n").slice(0, 1000) });
    return say({ embeds: [e] });
  }

  if (sub === "history") {
    const rs = await q("select side,code,qty,price,usd,fee,pnl,created_at from trades where user_id=? order by id desc limit 10", [uid]);
    if (!rs.length) return say("ยังไม่มีรายการซื้อขาย");
    return say({ embeds: [new EmbedBuilder().setColor(COL.blue).setTitle("รายการซื้อขายล่าสุด").setDescription(rs.map(r => `<t:${unix(r.created_at)}:d> ${r.side === "buy" ? "ซื้อ" : "ขาย"} **${r.code}** ${fmt(r.qty)} หน่วย @ ${fmt(r.price)} · ${fmt(r.usd)} USD (ค่าธรรมเนียม ${fmt(r.fee)})${r.side === "sell" ? ` · กำไรสุทธิ ${r.pnl >= 0 ? "+" : ""}${fmt(r.pnl)}` : ""}`).join("\n"))] });
  }

  if (sub === "close") {
    return withLock(uid, async () => {
      const { lots } = await portfolio(uid);
      const locked = lots.filter(l => ageMs(l.bought_at) < CFG.HOLD_HOURS * 3600000);
      if (locked.length) return say(`ยังมีสินทรัพย์ที่ติดช่วงถือครองขั้นต่ำ ขายได้ครบ <t:${Math.floor((Math.max(...locked.map(l => new Date(l.bought_at.replace(" ", "T") + "Z").getTime())) + CFG.HOLD_HOURS * 3600000) / 1000)}:R> จึงจะปิดบัญชีได้`);
      let sold = 0;
      for (const code of [...new Set(lots.map(l => l.code))]) { const r = await doSell(uid, code, null, true); if (r.err && !r.err.startsWith("ถือ")) return say(`ปิดบัญชีไม่สำเร็จ: ${r.err}`); sold += r.usd || 0; }
      await q("update traders set status='closed', closed_at=datetime('now') where user_id=?", [uid]);
      return say(`ปิดบัญชีเทรดแล้ว ขายสินทรัพย์ทั้งหมด (ได้รับสุทธิ ${fmt(sold)} USD)`);
    });
  }

  // ---------- ซื้อ/ขาย ----------
  if (t.status === "suspended") return say("บัญชีเทรดของท่านถูกระงับ กรุณาติดต่อผู้ดูแลระบบ");
  const code = i.options.getString("code").toUpperCase();
  if (sub === "sell" && !i.options.getBoolean("all") && !(i.options.getNumber("qty") > 0)) return say("ระบุจำนวนหน่วยที่ต้องการขายใน qty หรือเลือก all เป็น true เพื่อขายทั้งหมดที่ขายได้");
  const rel = await related(uid, code);
  if (rel) return say(`${rel} จึงไม่สามารถเทรด ${code} ได้`);
  return withLock(uid, async () => {
    const r = sub === "buy" ? await doBuy(uid, code, i.options.getNumber("usd")) : await doSell(uid, code, i.options.getBoolean("all") ? null : i.options.getNumber("qty"), !!i.options.getBoolean("all"));
    if (r.err) return say(r.err);
    const e = await equityOf(uid);
    return say({ embeds: [new EmbedBuilder().setColor(sub === "buy" ? COL.blue : (r.pnl >= 0 ? COL.up : COL.down)).setTitle(`${sub === "buy" ? "ซื้อ" : "ขาย"}สำเร็จ · ${code}`)
      .setDescription(`${sub === "buy" ? "ซื้อ" : "ขาย"} **${fmt(r.qty)} ${code}** ที่ราคา ${fmt(r.price)} USD${r.pend ? " (ราคาเป้าหมาย รวมเฟสที่ยังค้าง)" : ""}\nมูลค่า ${fmt(r.usd)} USD · ค่าธรรมเนียม ${fmt(r.fee)} USD${sub === "sell" ? `\nกำไรสุทธิจากรายการนี้ ${r.pnl >= 0 ? "+" : ""}${fmt(r.pnl)} USD${r.cut > 0 ? `\n(หักส่วนต่างกำไรของ${r.role} ${fmt(r.cut)} USD เพราะได้รับกำไร ${Math.round(CFG.ROLE_PROFIT_SHARE * 100)}% ของปกติ)` : ""}` : ""}\n\nเงินสดคงเหลือ ${fmt(e.t.cash)} USD · มูลค่าพอร์ต ${fmt(e.equity)} USD`).setFooter({ text: "การเทรดไม่กระทบอัตราแลกเปลี่ยน" })] });
  });
}

async function guards(uid, code, pm) {
  const c = pm.get(code);
  if (!c) return { err: "ไม่พบสกุลเงินที่ระบุ" };
  const fr = c.price > 0 || c.rate > 0 ? await freezeReason(c) : null;
  if (fr) return { err: fr };
  const [d] = await q("select count(*) as n from trades where user_id=? and created_at>=datetime('now','-1 day')", [uid]);
  if (d.n >= CFG.MAX_PER_DAY) return { err: `ครบจำนวนรายการสูงสุด ${CFG.MAX_PER_DAY} รายการใน 24 ชั่วโมงแล้ว` };
  const [last] = await q("select created_at from trades where user_id=? and code=? order by id desc limit 1", [uid, code]);
  if (last && ageMs(last.created_at) < CFG.COOLDOWN_MIN * 60000) return { err: `ต้องพัก ${CFG.COOLDOWN_MIN} นาทีระหว่างรายการของสกุลเงินเดียวกัน (ทำได้ <t:${Math.floor((new Date(last.created_at.replace(" ", "T") + "Z").getTime() + CFG.COOLDOWN_MIN * 60000) / 1000)}:R>)` };
  return { c };
}

async function doBuy(uid, code, usd) {
  const pm = await priceMap(), g = await guards(uid, code, pm); if (g.err) return g;
  const t = await trader(uid);
  if (t.status !== "active") return { err: "บัญชีอยู่ระหว่างตรวจสอบ ซื้อเพิ่มไม่ได้ (ขายได้)" };
  const c = g.c; if (!(c.price > 0)) return { err: "สกุลเงินนี้สูญเสียมูลค่าแล้ว ซื้อไม่ได้" };
  if (usd < CFG.MIN_TRADE) return { err: `ซื้อขั้นต่ำ ${CFG.MIN_TRADE} USD ต่อรายการ` };
  if (usd > t.cash + 1e-9) return { err: `เงินสดไม่พอ (มี ${fmt(t.cash)} USD)` };
  const fee = usd * CFG.FEE_PCT / 100, net = usd - fee, { pos, equity } = await equityOf(uid, pm);
  const cur = pos.find(p => p.code === code)?.value || 0, cap = equity * CFG.POS_CAP_PCT / 100;
  if (cur + net > cap + 1e-9) return { err: `เกินเพดานการถือ ${CFG.POS_CAP_PCT}% ของพอร์ตต่อสกุลเงิน (ซื้อเพิ่มได้อีกไม่เกิน ${fmt(Math.max(0, (cap - cur) / (1 - CFG.FEE_PCT / 100)))} USD)` };
  const claim = await q("update traders set cash=cash-? where user_id=? and cash>=? and status='active' returning cash", [usd, uid, usd - 1e-9]);
  if (!claim.length) return { err: "ไม่สามารถตัดเงินได้ กรุณาลองใหม่" };
  const qty = net / c.price;
  await q([`insert into trade_lots (user_id,code,qty,price) values (${sq(uid)},${sq(code)},${qty},${c.price});`,
    `insert into trades (user_id,code,side,qty,price,usd,fee,pnl,rate_now) values (${sq(uid)},${sq(code)},'buy',${qty},${c.price},${usd},${fee},0,${c.rate});`].join("\n"));
  console.log(`[trade] ซื้อ ${uid} ${code} ${qty.toFixed(4)} หน่วย @ ${c.price} = ${usd} USD (ค่าธรรมเนียม ${fee.toFixed(2)})`);
  return { qty, price: c.price, usd, fee, pend: c.pend };
}

async function doSell(uid, code, qtyReq, all) {
  const pm = await priceMap(), c = pm.get(code);
  if (!c) return { err: "ไม่พบสกุลเงินที่ระบุ" };
  if (await rest.isCurrencyFrozen(code)) return { err: "สกุลเงินนี้อยู่ในสถานะ (พัก) จึงซื้อขายไม่ได้จนกว่าจะกลับมา" };
  const lots = await q("select id,qty,price,bought_at from trade_lots where user_id=? and code=? order by id", [uid, code]);
  const total = lots.reduce((a, l) => a + l.qty, 0);
  if (!lots.length) return { err: `ถือ ${code} ไม่อยู่` };
  const worthless = !(c.price > 0);
  if (!worthless) {
    const g = await guards(uid, code, pm); if (g.err) return g;
  }
  const ok = lots.filter(l => ageMs(l.bought_at) >= CFG.HOLD_HOURS * 3600000), okQty = ok.reduce((a, l) => a + l.qty, 0);
  let want = all ? okQty : Number(qtyReq);
  if (!(want > 0)) return { err: okQty > 0 ? "ระบุจำนวนที่ต้องการขาย หรือเลือกขายทั้งหมด" : `ล็อตทั้งหมดของ ${code} ยังติดช่วงถือครองขั้นต่ำ ${CFG.HOLD_HOURS} ชั่วโมง` };
  if (want > total + 1e-9) return { err: `ถือ ${code} เพียง ${fmt(total)} หน่วย` };
  if (want > okQty + 1e-9) {
    const nxt = lots.filter(l => ageMs(l.bought_at) < CFG.HOLD_HOURS * 3600000).map(l => new Date(l.bought_at.replace(" ", "T") + "Z").getTime() + CFG.HOLD_HOURS * 3600000);
    return { err: `ขายได้ตอนนี้เพียง ${fmt(okQty)} หน่วย (ที่เหลือติดช่วงถือครองขั้นต่ำ ${CFG.HOLD_HOURS} ชั่วโมง ปลดล็อกถัดไป <t:${Math.floor(Math.min(...nxt) / 1000)}:R>)` };
  }
  want = Math.min(want, okQty);
  let rem = want, cost = 0; const st = [];
  for (const l of ok) {
    if (rem <= 1e-12) break;
    const take = Math.min(l.qty, rem); rem -= take; cost += take * l.price;
    st.push(take >= l.qty - 1e-12 ? `delete from trade_lots where id=${l.id};` : `update trade_lots set qty=qty-${take} where id=${l.id};`);
  }
  const gross = want * c.price, fee = gross * CFG.FEE_PCT / 100;
  let net = gross - fee, pnl = net - cost, cut = 0;
  const role = await roleKind(uid);
  if (role && pnl > 0) { cut = pnl * (1 - CFG.ROLE_PROFIT_SHARE); net -= cut; pnl -= cut; }        // เจ้าของ/ผู้แทน/สมาชิก: กำไรได้เพียงส่วนแบ่ง ขาดทุนรับเต็ม
  st.push(`update traders set cash=cash+${net} where user_id=${sq(uid)};`,
    `insert into trades (user_id,code,side,qty,price,usd,fee,pnl,rate_now) values (${sq(uid)},${sq(code)},'sell',${want},${c.price},${gross},${fee},${pnl},${c.rate});`);
  await q(st.join("\n"));
  console.log(`[trade] ขาย ${uid} ${code} ${want.toFixed(4)} หน่วย @ ${c.price} ได้สุทธิ ${net.toFixed(2)} USD กำไร ${pnl.toFixed(2)}${cut > 0 ? ` (หักส่วนต่างกำไรบทบาท ${cut.toFixed(2)})` : ""}`);
  concentration(uid).catch(() => {});
  return { qty: want, price: c.price, usd: net, fee, pnl, pend: c.pend, cut, role };
}

// ---------- ตรวจจับความผิดปกติ ----------
async function addFlag(uid, code, kind, detail, runId) {
  await q("insert or ignore into trade_flags (user_id,code,kind,detail,run_id) values (?,?,?,?,?)", [uid, code, kind, String(detail).slice(0, 400), runId ?? 0]);
}
async function concentration(uid) {
  const rs = await q("select code,sum(pnl) as p from trades where user_id=? and side='sell' and created_at>=datetime('now','-14 day') group by code", [uid]);
  const pos = rs.filter(r => r.p > 0), tot = pos.reduce((a, r) => a + r.p, 0), [t] = await q("select start_cash from traders where user_id=?", [uid]);
  const best = pos.sort((a, b) => b.p - a.p)[0];
  if (best && t && best.p > 0.2 * t.start_cash && best.p / tot > 0.6) await addFlag(uid, best.code, "concentrated", `กำไรจาก ${best.code} คิดเป็น ${Math.round(best.p / tot * 100)}% ของกำไรทั้งหมดใน 14 วัน (${fmt(best.p)} USD)`, 0);
}
// เรียกหลังจบรอบวิเคราะห์ changes = [{code,o,n}] run = แถวของ analysis_runs
export async function auditAfterRun(run, changes) {
  try {
    const touched = new Set();
    for (const ch of changes) {
      const p = ch.n === 0 ? -100 : pct(ch.n, ch.o);
      if (Math.abs(p) < CFG.FLAG_MOVE_PCT) continue;
      const side = p > 0 ? "buy" : "sell";
      const rs = await q(`select t.user_id,sum(t.usd) as usd,count(*) as n,max(tr.start_cash) as sc from trades t join traders tr on tr.user_id=t.user_id where t.code=? and t.side=? and t.created_at>=datetime(?,?) and t.created_at<=datetime('now') and tr.status!='closed' group by t.user_id`, [ch.code, side, run.started_at, `-${CFG.AUDIT_HOURS} hour`]);
      const big = rs.filter(r => r.usd >= Math.max(CFG.FLAG_USD, r.sc * 0.1));       // เฉพาะรายการใหญ่เมื่อเทียบกับพอร์ต กันแจ้งเตือนผิดกับการเทรดปกติ
      for (const r of big) { await addFlag(r.user_id, ch.code, "front_run", `${side === "buy" ? "ซื้อ" : "ขาย"} ${ch.code} มูลค่า ${fmt(r.usd)} USD ก่อนค่าเงินเปลี่ยน ${sgn(p)} (รอบ ${run.id})`, run.id); touched.add(r.user_id); }
      if (big.length >= 3) for (const r of big) { await addFlag(r.user_id, ch.code, "cluster", `${big.length} บัญชี${side === "buy" ? "ซื้อ" : "ขาย"} ${ch.code} พร้อมกันก่อนค่าเงินเปลี่ยน ${sgn(p)} (รอบ ${run.id})`, run.id); touched.add(r.user_id); }
    }
    for (const uid of touched) {
      const [f] = await q("select count(distinct run_id) as n from trade_flags where user_id=? and kind in ('front_run','cluster') and status='open' and run_id>0 and created_at>=datetime('now','-14 day')", [uid]);
      if (f.n >= CFG.AUTO_REVIEW_FLAGS) {
        const ch = await q("update traders set status='review', note='พักอัตโนมัติ: พบความผิดปกติซ้ำ' where user_id=? and status='active' returning user_id", [uid]);
        if (ch.length) await dm(uid, { content: "บัญชีเทรด AWB Exchange ของท่านถูกพักการซื้อชั่วคราวเพื่อตรวจสอบรูปแบบการซื้อขายที่ผิดปกติ ท่านยังขายสินทรัพย์ได้ ผู้ดูแลระบบจะแจ้งผล" }).catch(() => {});
      }
    }
  } catch (e) { console.error("trade.audit:", e.message); }
}

// ---------- เครื่องมือผู้ดูแล ----------
async function adminHandle(i, sub, say) {
  if (!hasAdmin(i)) return say("คำสั่งนี้สงวนสิทธิ์สำหรับผู้ดูแลระบบ");
  if (sub === "flags") {
    const rs = await q("select * from trade_flags where status='open' order by id desc limit 12");
    if (!rs.length) return say("ไม่มีความผิดปกติที่รอตรวจสอบ");
    return say({ embeds: [new EmbedBuilder().setColor(COL.gold).setTitle(`ความผิดปกติที่รอตรวจสอบ (${rs.length})`).setDescription(rs.map(r => `**#${r.id}** <@${r.user_id}> · ${r.code} · ${r.kind}\n> ${r.detail}`).join("\n\n").slice(0, 4000)).setFooter({ text: "ตัดสินด้วย /tradeadmin review · ดูรายละเอียดผู้ใช้ด้วย /tradeadmin user" })] });
  }
  if (sub === "review") {
    const id = i.options.getInteger("id"), act = i.options.getString("action"), [f] = await q("select * from trade_flags where id=?", [id]);
    if (!f) return say("ไม่พบรายการที่ระบุ");
    await q("update trade_flags set status=?, reviewed_by=? where id=?", [act === "confirm" ? "confirmed" : "cleared", i.user.id, id]);
    if (act === "confirm") { await q("update traders set status='suspended', note=? where user_id=?", [`ยืนยันความผิดรายการ #${id}`, f.user_id]); dm(f.user_id, { content: "บัญชีเทรด AWB Exchange ของท่านถูกระงับหลังการตรวจสอบพบพฤติกรรมที่ฝ่าฝืนกติกา" }).catch(() => {}); return say(`ยืนยันความผิดและระงับบัญชี <@${f.user_id}> แล้ว`); }
    const [o] = await q("select count(*) as n from trade_flags where user_id=? and status='open'", [f.user_id]);
    if (!o.n) await q("update traders set status='active', note=null where user_id=? and status='review'", [f.user_id]);
    return say(`ตรวจแล้วไม่พบความผิด${o.n ? ` (ผู้ใช้ยังมีรายการรอตรวจอีก ${o.n} รายการ)` : " และคืนสิทธิ์การซื้อแล้ว"}`);
  }
  if (sub === "suspend" || sub === "unsuspend") {
    const u = i.options.getUser("user"), [t] = await q("select user_id from traders where user_id=?", [u.id]); if (!t) return say("ผู้ใช้นี้ไม่มีบัญชีเทรด");
    if (sub === "suspend") { await q("update traders set status='suspended', note=? where user_id=?", [i.options.getString("reason"), u.id]); return say(`ระงับบัญชีเทรดของ <@${u.id}> แล้ว`); }
    await q("update traders set status='active', note=null where user_id=?", [u.id]); return say(`คืนสิทธิ์บัญชีเทรดของ <@${u.id}> แล้ว`);
  }
  if (sub === "user") {
    const u = i.options.getUser("user"), t = await trader(u.id); if (!t) return say("ผู้ใช้นี้ไม่มีบัญชีเทรด");
    const e = await equityOf(u.id), tr = await q("select side,code,usd,pnl,created_at from trades where user_id=? order by id desc limit 8", [u.id]), fl = await q("select id,code,kind,status from trade_flags where user_id=? order by id desc limit 6", [u.id]);
    return say({ embeds: [new EmbedBuilder().setColor(COL.blue).setTitle(`บัญชีเทรด · ${u.username}`)
      .setDescription(`สถานะ **${t.status}**${t.note ? ` · ${t.note}` : ""}\nมูลค่าพอร์ต ${fmt(e.equity)} USD (${sgn((e.equity / t.start_cash - 1) * 100)}) · เงินสด ${fmt(t.cash)} USD`)
      .addFields({ name: "รายการล่าสุด", value: tr.map(r => `<t:${unix(r.created_at)}:d> ${r.side} ${r.code} ${fmt(r.usd)} USD${r.side === "sell" ? ` (${r.pnl >= 0 ? "+" : ""}${fmt(r.pnl)})` : ""}`).join("\n") || "-" }, { name: "ความผิดปกติ", value: fl.map(f => `#${f.id} ${f.code} ${f.kind} [${f.status}]`).join("\n") || "ไม่มี" })] });
  }
  const [a] = await q("select count(*) as n, sum(case when status='active' then 1 else 0 end) as act, sum(case when status='review' then 1 else 0 end) as rev, sum(case when status='suspended' then 1 else 0 end) as sus from traders where status!='closed'");
  const [t24] = await q("select count(*) as n, coalesce(sum(usd),0) as v from trades where created_at>=datetime('now','-1 day')"), [fo] = await q("select count(*) as n from trade_flags where status='open'");
  return say({ embeds: [new EmbedBuilder().setColor(COL.blue).setTitle("สถิติ AWB Exchange").addFields(
    { name: "ผู้เทรด", value: `${a.n} บัญชี (ปกติ ${a.act || 0} · ตรวจสอบ ${a.rev || 0} · ระงับ ${a.sus || 0})`, inline: true },
    { name: "24 ชั่วโมงล่าสุด", value: `${t24.n} รายการ · ${fmt(t24.v)} USD`, inline: true },
    { name: "ความผิดปกติที่รอตรวจ", value: String(fo.n), inline: true })] });
}

// Read-only, curated AWB database context for Ani.
// Never expose credentials, user IDs, ownership identifiers, or private account data.
import { TYPES as TREATY_TYPES, SIZE_TH as TREATY_SIZE_TH, DURATION_TH as TREATY_DURATION_TH } from "../economy/treaty-terms.js";

let queryOverride = null;   // ใช้ในการทดสอบเท่านั้น
async function q(...args) {
  if (queryOverride) return queryOverride(...args);
  const lib = await import("../core/lib.js");
  return lib.q(...args);
}
export function _setAniQueryForTest(fn) { queryOverride = fn; catalogCache = { at: 0, rows: [], error: null }; identityCache.clear(); }

const CATALOG_TTL_MS = 30_000;
const MAX_CONTEXT_CHARS = 16_000;
const MAX_CONTEXT_CHARS_ALL = 28_000;   // คำถามที่ขอ "ทุกสกุล/ทุกประเทศ" ต้องมีที่พอให้ตอบครบ
const DATA_INTENT = /(?:ฐานข้อมูล|เศรษฐกิจ|ประเทศ|สกุลเงิน|ค่าเงิน|อัตราแลกเปลี่ยน|ซื้อขาย|GDP|จีดีพี|ประชากร|เงินเฟ้อ|ว่างงาน|การเติบโต|เติบโต|ทุนสำรอง|เงินคลัง|คลังเงิน|งบประมาณ|รายรับ|รายจ่าย|ภาษี|หนี้|ดอกเบี้ย|เครดิตเรตติ้ง|ส่งออก|นำเข้า|ดุลการค้า|สถานการณ์โลก|สหภาพ|เงินรวม|ยอดเงิน|หนี้สิน|exchange rate|currency|economy|economic|inflation|unemployment|reserves|treasury|budget|debt|world situation)/iu;
const WORLD_INTENT = /(?:ภาพรวม|ทั่วโลก|ทุกประเทศ|ประเทศ(?:ไหน|ใด)|ชาติไหน|มั่งคั่ง|ร่ำรวย|ยากจน|อันดับ|จัดอันดับ|สูงสุด|ต่ำสุด|มากที่สุด|น้อยที่สุด|เปรียบเทียบ|เปรียบเทียบกัน|worldwide|global|top countries|rank|compare|highest|lowest|countr(?:y|ies)|nations?|richest|poorest)/iu;
const EVENT_INTENT = /(?:เหตุการณ์|สถานการณ์|ข่าว(?:โลก|ประเทศ|ล่าสุด)|ความเคลื่อนไหว|เกิดอะไรขึ้น(?:ใน|กับ)|world event|what happened)/iu;
const MARKET_INTENT = /(?:ตลาด|สินค้า|ซื้อขาย|เทรด|ประกาศขาย|trade market|listing|deal)/iu;
const ALL_INTENT = /(?:ทุกสกุล|ทุกประเทศ|ทุกชาติ|ทั้งหมด|ทั้งโลก|ครบทุก|ทั้งระบบ|all (?:the )?(?:currencies|countries|nations)|every (?:country|currency|nation))/iu;
const TREATY_INTENT = /(?:สนธิสัญญา|ข้อตกลง|ความร่วมมือ|พันธมิตร|เขตการค้าเสรี|สหภาพศุลกากร|สวอป|ผ่อนปรนหนี้|treaty|treaties|alliance|cooperation|\bfta\b|swap)/iu;
const REGION_INTENT = /(?:ภูมิภาค|ทวีป|region)/iu;
const REP_INTENT = /(?:ผู้แทน|เจ้าหน้าที่รัฐ|representative|\brep\b)/iu;
const UNION_INTENT = /(?:สหภาพ|สหพันธ์|เงินรวม|คลังสหภาพ|union|federation)/iu;
const TREASURY_INTENT = /(?:คลัง|เงินคงคลัง|เงินคงเหลือ|ยอดเงิน|รายรับ|รายจ่าย|งบประมาณ|ภาษี|เบิก|ถอน|ฝาก|โอน|ledger|treasury|budget|cash balance)/iu;
const MY_INTENT = /(?:(?:ประเทศ|สกุลเงิน|ค่าเงิน|เศรษฐกิจ|คลัง|งบ|หนี้|ภาษี|gdp|จีดีพี|เงินเฟ้อ|รัฐบาล|ตลาด|สนธิสัญญา|ผู้แทน|ภูมิภาค)\s*(?:ของ\s*)?(?:ฉัน|ผม|หนู|เรา|กู|ข้า|ดิฉัน|เค้า|ตัวเอง|ข้าพเจ้า)|บ้านเรา|ชาติเรา|ประเทศเรา|ที่ฉัน(?:ดูแล|เป็นเจ้าของ)|my (?:country|currency|economy|treasury|debt|gdp|region)|our (?:country|currency|economy))/iu;
const normalize = value => String(value || "").normalize("NFKC").toLocaleLowerCase("th-TH")
  .replace(/[\u200B-\u200D\uFEFF]/g, "").replace(/[^\p{L}\p{N}]+/gu, "").trim();
const clean = (value, max = 450) => String(value ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, " ")
  .replace(/[\r\n\t]+/g, " ").replace(/\s{2,}/g, " ").trim().slice(0, max);
const num = value => Number.isFinite(Number(value)) ? Number(value) : null;
const number = value => {
  const n = num(value);
  return n == null ? "ไม่มีข้อมูล" : n.toLocaleString("en-US", { maximumFractionDigits: 2 });
};
const money = value => {
  const n = num(value);
  if (n == null) return "ไม่มีข้อมูล";
  const sign = n < 0 ? "-" : "";
  const a = Math.abs(n);
  if (a >= 1e12) return `${sign}$${(a / 1e12).toFixed(2)}T`;
  if (a >= 1e9) return `${sign}$${(a / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${sign}$${(a / 1e6).toFixed(2)}M`;
  return `${sign}$${a.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
};
const percent = value => num(value) == null ? "ไม่มีข้อมูล" : `${number(value)}%`;

let catalogCache = { at: 0, rows: [], error: null };
const snapshotCache = new Map();

export function matchAniCurrencies(question, currencies = []) {
  const raw = String(question || "");
  const normalizedQuestion = normalize(raw);
  const exactCodes = currencies.filter(row => {
    const code = String(row.code || "").trim();
    if (!/^[A-Z0-9]{3,8}$/i.test(code)) return false;
    const escaped = code.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(^|[^A-Za-z0-9])${escaped}($|[^A-Za-z0-9])`, "i").test(raw);
  });
  if (exactCodes.length) return exactCodes.slice(0, 5);
  const matches = currencies.map(row => {
    const aliases = [row.country, row.name, ...String(row.name || "").split(/[\s–—-]+/)]
      .filter(Boolean).map(normalize).filter(s => s.length >= 3);
    const hit = aliases.reduce((best, alias) => normalizedQuestion.includes(alias) ? Math.max(best, alias.length) : best, 0);
    return { row, hit };
  }).filter(item => item.hit > 0).sort((a, b) => b.hit - a.hit);
  return matches.slice(0, 5).map(item => item.row);
}

async function loadCatalog(force = false) {
  if (!force && catalogCache.at && Date.now() - catalogCache.at < CATALOG_TTL_MS) return catalogCache;
  try {
    const rows = await q(`select code,name,country,coalesce(kind,'rp') as kind,rate,locked
      from currencies where coalesce(kind,'rp') in ('rp','union') and upper(code)!='USD'
      order by code limit 300`);
    catalogCache = { at: Date.now(), rows: rows.map(row => ({
      code: clean(row.code, 8).toUpperCase(), name: clean(row.name, 100),
      country: clean(row.country, 100), kind: clean(row.kind, 20),
      rate: num(row.rate), locked: Number(row.locked) === 1,
    })), error: null };
  } catch (error) {
    catalogCache = { at: Date.now(), rows: [], error: clean(error?.message || error, 180) };
  }
  return catalogCache;
}

function isTreasuryQuestion(question) { return TREASURY_INTENT.test(String(question || "")); }
function shouldLoadDatabase(question) {
  const text = String(question || "");
  return DATA_INTENT.test(text) || WORLD_INTENT.test(text) || EVENT_INTENT.test(text)
    || MARKET_INTENT.test(text) || UNION_INTENT.test(text) || MY_INTENT.test(text)
    || TREATY_INTENT.test(text) || REGION_INTENT.test(text) || REP_INTENT.test(text) || ALL_INTENT.test(text);
}

async function safeQuery(sql, params = []) {
  try { return await q(sql, params); }
  catch (error) {
    console.warn(`[ani-db] อ่านข้อมูลบางส่วนไม่สำเร็จ: ${String(error?.message || error).slice(0, 160)}`);
    return [];
  }
}

function formatCurrencyHeader(c) {
  const rate = c.rate == null ? "ไม่มีข้อมูลอัตราแลกเปลี่ยน" : `1 ${c.code} = ${number(c.rate)} USD`;
  return `### ${c.country || c.name || c.code} (${c.code})\nชื่อสกุลเงิน: ${c.name || "ไม่ระบุ"} · ${rate}${c.locked ? " · อัตราถูกกำหนดคงที่" : ""}`;
}

async function getEconomy(code) {
  const rows = await safeQuery(`select code,pop,gdp,agri,ind,serv,growth,infl,unemp,stab,policy_rate,tax,spend,
      cash,reserves,money,invest_pool,rating,gov,capital,ticks
    from economies where code=? limit 1`, [code]);
  return rows[0] || null;
}

async function countryContext(currency, question) {
  const code = currency.code;
  const [economy, extRows] = await Promise.all([
    getEconomy(code),
    safeQuery(`select tax_total_year,tax_personal_year,tax_corp_year,tax_vat_year,tax_property_year,
      customs_year,resource_year,soe_year,fees_year,aid_in_year,aid_out_year,interest_year,
      budget_total_year,budget_revenue_year,budget_capex_year,budget_contingency_year,
      salary_year,pension_year,subsidy_year,defense_year,edu_year,health_year,infra_year,
      cash_now,fx_reserves,gold_tonnes,wealth_fund,state_assets,debt_dom,debt_for,debt_avg_rate,
      arrears,guarantees,exports_year,imports_year,fdi_year,remit_year,tourism_year,updated_at
      from econ_ext where code=? limit 1`, [code]),
  ]);
  const ext = extRows[0] || {};
  const parts = [formatCurrencyHeader(currency)];
  if (!economy) parts.push("ข้อมูลเศรษฐกิจ: ยังไม่ได้ตั้งค่าตาราง economies สำหรับประเทศนี้");
  else {
    const perCapita = Number(economy.pop) > 0 ? Number(economy.gdp) / Number(economy.pop) : null;
    parts.push(`เศรษฐกิจ: GDP ${money(economy.gdp)}/ปี · ประชากร ${number(economy.pop)} คน · GDP ต่อหัว ${money(perCapita)}/ปี`);
    parts.push(`การเติบโต ${percent(economy.growth)} · เงินเฟ้อ ${percent(economy.infl)} · ว่างงาน ${percent(economy.unemp)} · เสถียรภาพ ${number(economy.stab)}/100`);
    parts.push(`โครงสร้างเศรษฐกิจ: เกษตร ${percent(economy.agri)} · อุตสาหกรรม ${percent(economy.ind)} · บริการ ${percent(economy.serv)}`);
    parts.push(`นโยบายการเงิน/การคลัง: ดอกเบี้ยนโยบาย ${percent(economy.policy_rate)} · ภาษี ${percent(economy.tax)} GDP · รายจ่าย ${percent(economy.spend)} GDP · เรตติ้ง ${clean(economy.rating, 16) || "ไม่มีข้อมูล"}`);
    if (economy.gov || economy.capital) parts.push(`การปกครอง: ${clean(economy.gov, 100) || "ไม่ระบุ"} · เมืองหลวง: ${clean(economy.capital, 100) || "ไม่ระบุ"}`);
    parts.push(`เงินสดรวมในระบบ ${money(economy.cash)} · ทุนสำรอง ${money(economy.reserves)} · ปริมาณเงิน ${money(economy.money)} · กองทุนลงทุน ${money(economy.invest_pool)}`);
    // treasury was added after the base economy schema in some deployments; keep this optional.
    const treasuryRows = await safeQuery("select treasury from economies where code=? limit 1", [code]);
    if (treasuryRows[0]?.treasury != null) parts.push(`เงินคลังสุทธิ ${money(treasuryRows[0].treasury)} (แยกจาก GDP/รายรับรายจ่ายรายปี)`);
  }
  const populated = [
    ["ภาษีที่รายงานต่อปี", ext.tax_total_year], ["งบรายจ่ายประจำปี", ext.budget_total_year],
    ["ประมาณการรายได้ประจำปี", ext.budget_revenue_year], ["งบลงทุน", ext.budget_capex_year],
    ["รายได้ศุลกากร", ext.customs_year], ["รายได้ทรัพยากร", ext.resource_year],
    ["รายได้รัฐวิสาหกิจ", ext.soe_year], ["รายได้ค่าธรรมเนียม", ext.fees_year],
    ["เงินช่วยเหลือรับ", ext.aid_in_year], ["เงินช่วยเหลือจ่าย", ext.aid_out_year],
    ["รายจ่ายเงินเดือนรัฐ", ext.salary_year], ["บำเหน็จบำนาญ", ext.pension_year],
    ["เงินอุดหนุน", ext.subsidy_year], ["กลาโหม", ext.defense_year], ["การศึกษา", ext.edu_year],
    ["สาธารณสุข", ext.health_year], ["โครงสร้างพื้นฐาน", ext.infra_year],
    ["ทุนสำรองตามรายงาน", ext.fx_reserves], ["ทองคำสำรอง (ตัน)", ext.gold_tonnes],
    ["หนี้ในประเทศตามรายงาน", ext.debt_dom], ["หนี้ต่างประเทศตามรายงาน", ext.debt_for],
    ["ยอดค้างจ่าย", ext.arrears], ["ภาระค้ำประกัน", ext.guarantees],
    ["ส่งออกตามรายงาน/ปี", ext.exports_year], ["นำเข้าตามรายงาน/ปี", ext.imports_year],
    ["FDI/ปี", ext.fdi_year], ["เงินโอนกลับ/ปี", ext.remit_year], ["รายได้ท่องเที่ยว/ปี", ext.tourism_year],
  ].filter(([, value]) => value != null);
  if (populated.length) parts.push(`ข้อมูลการคลังที่ประเทศรายงาน:\n${populated.map(([label, value]) => `- ${label}: ${label.includes("ตัน") ? number(value) : money(value)}`).join("\n")}`);

  const [debtRows, ledgerRows, rateRows] = await Promise.all([
    safeQuery(`select kind,sum(principal) as principal,sum(principal*rate/100.0) as annual_interest,count(*) as contracts
      from econ_debts where code=? and status='active' group by kind order by principal desc`, [code]),
    isTreasuryQuestion(question) ? safeQuery(`select kind,category,sum(amount) as amount,sum(signed) as net,count(*) as items
      from treasury_ledger where code=? and created_at>=datetime('now','-365 day')
      group by kind,category order by abs(sum(signed)) desc limit 20`, [code]) : Promise.resolve([]),
    safeQuery("select rate,reason,created_at from rate_history where code=? order by id desc limit 3", [code]),
  ]);
  if (debtRows.length) parts.push(`หนี้สาธารณะที่ยัง active (แยกตามประเภท):\n${debtRows.map(row => `- ${clean(row.kind, 30)}: ${money(row.principal)} · ดอกเบี้ยโดยประมาณ ${money(row.annual_interest)}/ปี · ${number(row.contracts)} สัญญา`).join("\n")}`);
  if (ledgerRows.length) parts.push(`สรุปบัญชีคลังย้อนหลัง 365 วัน (ยอดตามประเภทรายการ ไม่ใช่ยอดคงเหลือ):\n${ledgerRows.map(row => `- ${clean(row.kind, 40)}${row.category ? ` / ${clean(row.category, 60)}` : ""}: ${money(row.amount)} · ผลสุทธิ ${money(row.net)} · ${number(row.items)} รายการ`).join("\n")}`);
  if (rateRows.length) parts.push(`ประวัติอัตราแลกเปลี่ยนล่าสุด:\n${rateRows.map(row => `- ${clean(row.created_at, 40)}: ${number(row.rate)} USD · ${clean(row.reason, 200)}`).join("\n")}`);
  return parts.join("\n");
}

async function worldContext(question) {
  const parts = [];
  const wantsAll = ALL_INTENT.test(question);
  const orderBy = /เงินเฟ้อ|inflation/iu.test(question) ? "e.infl desc"
    : /ว่างงาน|unemployment/iu.test(question) ? "e.unemp desc"
      : /เติบโต|growth/iu.test(question) ? "e.growth desc"
        : /ประชากร|population/iu.test(question) ? "e.pop desc"
          : /ค่าเงิน|อัตราแลกเปลี่ยน|exchange rate|currency rate/iu.test(question) ? "c.rate desc"
            : "e.gdp desc";
  const limit = wantsAll ? 120 : 15;
  const rows = await safeQuery(`select c.code,c.name,c.country,c.rate,e.gdp,e.pop,e.growth,e.infl,e.unemp,e.rating,e.policy_rate,e.stab
    from currencies c left join economies e on e.code=c.code
    where coalesce(c.kind,'rp')='rp' and upper(c.code)!='USD' order by ${orderBy} limit ${limit}`);
  if (rows.length) {
    const line = (r, i) => wantsAll
      ? `${i + 1}. ${clean(r.country || r.name || r.code, 60)} [${r.code}] · ${number(r.rate)} USD · GDP ${money(r.gdp)} · ปชก. ${number(r.pop)} · โต ${percent(r.growth)} · เฟ้อ ${percent(r.infl)} · ว่างงาน ${percent(r.unemp)} · ดอกเบี้ย ${percent(r.policy_rate)} · เสถียรภาพ ${number(r.stab)} · ${clean(r.rating, 12) || "-"}`
      : `${i + 1}. ${clean(r.country || r.name || r.code, 80)} (${r.code}) · ค่าเงิน ${number(r.rate)} USD · GDP ${money(r.gdp)} · ประชากร ${number(r.pop)} · โต ${percent(r.growth)} · เงินเฟ้อ ${percent(r.infl)} · ว่างงาน ${percent(r.unemp)} · เรตติ้ง ${clean(r.rating, 12) || "-"}`;
    parts.push(`${wantsAll ? `ข้อมูลเศรษฐกิจครบทุกประเทศในระบบ (${rows.length} ประเทศ เรียงตามเกณฑ์ที่ถาม)` : "ภาพรวมประเทศจากฐานข้อมูล (แสดงไม่เกิน 15 ประเทศ เรียงตามเกณฑ์ที่ถาม)"}:\n${rows.map(line).join("\n")}`);
  }
  return parts.filter(Boolean).join("\n\n");
}

// ความสัมพันธ์ของประเทศ: สนธิสัญญา/ความร่วมมือ ภูมิภาค และจำนวนผู้แทน (ไม่แสดงรหัสผู้ใช้และไม่แสดงตัวเลขผลกระทบภายใน)
function describeTerms(raw) {
  if (!raw) return "";
  let t = null;
  try { t = typeof raw === "string" ? JSON.parse(raw) : raw; } catch { return ""; }
  if (!t || typeof t !== "object") return "";
  const bits = [];
  if (t.type && TREATY_TYPES[t.type]) bits.push(TREATY_TYPES[t.type].th);
  if (t.size && TREATY_SIZE_TH[t.size]) bits.push(`ขนาด${TREATY_SIZE_TH[t.size]}`);
  if (t.duration != null) bits.push(`ระยะเวลา ${TREATY_DURATION_TH(t.duration)}`);
  return bits.join(" · ");
}

async function relationsContext(code) {
  const parts = [];
  let coopRows = await safeQuery(`select kind,title,proposer_code,target_code,status,terms,created_at,decided_at,expires_at from coop_proposals
    where (proposer_code=? or target_code=?) and status in ('accepted','pending','ended') order by id desc limit 12`, [code, code]);
  if (!coopRows.length) coopRows = await safeQuery(`select kind,title,proposer_code,target_code,status,created_at,decided_at,expires_at from coop_proposals
    where (proposer_code=? or target_code=?) and status in ('accepted','pending','ended') order by id desc limit 12`, [code, code]);
  if (coopRows.length) {
    const label = { accepted: "มีผลแล้ว", pending: "รอการตอบรับ", ended: "สิ้นสุดแล้ว" };
    parts.push(`ความร่วมมือ/สนธิสัญญาของ ${code}:\n${coopRows.map(r => {
      const partner = r.proposer_code === code ? r.target_code : r.proposer_code;
      const role = r.proposer_code === code ? "เป็นฝ่ายเสนอ" : "เป็นฝ่ายรับข้อเสนอ";
      const terms = describeTerms(r.terms);
      return `- ${clean(r.title, 110)} · คู่สัญญา ${partner} · ${role} · ${label[r.status] || r.status}${terms ? ` · ${terms}` : ""} · ${clean(r.decided_at || r.created_at, 20)}`;
    }).join("\n")}`);
  }
  const unionRows = await safeQuery(`select source_union_code,target_code,status,signing_scope,signed_at,created_at from union_cooperation_contracts
    where (source_union_code=? or target_code=?) and status in ('accepted','pending') order by id desc limit 8`, [code, code]);
  if (unionRows.length) parts.push(`ความร่วมมือระดับสหภาพของ ${code}:\n${unionRows.map(r => `- ${r.source_union_code} → ${r.target_code} · ${r.status === "accepted" ? "มีผลแล้ว" : "รอการลงนาม"} · ขอบเขตการลงนาม ${r.signing_scope === "selected" ? "เฉพาะสมาชิกที่ลงนาม" : "สมาชิกทั้งหมด"} · ${clean(r.signed_at || r.created_at, 20)}`).join("\n")}`);
  const [region] = await safeQuery(`select r.name,r.emoji from currency_regions cr join regions r on r.id=cr.region_id where cr.code=? limit 1`, [code]);
  parts.push(region ? `ภูมิภาค: ${clean(region.name, 60)}` : "ภูมิภาค: ยังไม่ได้เลือก");
  const reps = await safeQuery("select role,count(*) as n from representatives where upper(code)=? group by role", [code]);
  if (reps.length) parts.push(`ผู้แทนที่ยืนยันแล้ว: ${reps.map(r => `${r.role === "official" ? "เจ้าหน้าที่รัฐ" : "ผู้แทน"} ${number(r.n)} คน`).join(" · ")}`);
  else parts.push("ผู้แทนที่ยืนยันแล้ว: ยังไม่มี (เจ้าของสกุลเงินเพิ่มได้ด้วย /rep add)");
  return parts.join("\n");
}

async function treatiesWorldContext() {
  let rows = await safeQuery(`select kind,title,proposer_code,target_code,terms,decided_at from coop_proposals where status='accepted' order by id desc limit 15`);
  if (!rows.length) rows = await safeQuery(`select kind,title,proposer_code,target_code,decided_at from coop_proposals where status='accepted' order by id desc limit 15`);
  if (!rows.length) return "สนธิสัญญา/ความร่วมมือ: ยังไม่มีฉบับที่มีผลแล้วในระบบ";
  return `สนธิสัญญา/ความร่วมมือที่มีผลล่าสุด:\n${rows.map(r => { const terms = describeTerms(r.terms); return `- ${clean(r.title, 110)} · ${r.proposer_code} ↔ ${r.target_code}${terms ? ` · ${terms}` : ""} · ${clean(r.decided_at, 20)}`; }).join("\n")}`;
}

async function unionContext() {
  const unionRows = await safeQuery(`select c.code,c.name,c.country,c.rate,u.utype,a.balance
    from currencies c left join unions u on u.code=c.code left join union_treasury_accounts a on a.union_code=c.code
    where coalesce(c.kind,'rp')='union' order by c.code limit 30`);
  if (!unionRows.length) return "สหภาพ/สกุลเงินรวม: ยังไม่พบข้อมูลสาธารณะในฐานข้อมูล";
  return `สหภาพ/สกุลเงินรวม:\n${unionRows.map(r => `- ${clean(r.name || r.country || r.code, 90)} (${r.code}) · ประเภท ${clean(r.utype, 24) || "ไม่ระบุ"} · อัตรา ${number(r.rate)} USD · คลังกลาง ${money(r.balance)}`).join("\n")}`;
}

async function eventsContext() {
  // Only curated world events are exposed to Ani. Raw `events` rows may contain
  // source messages from private monitored channels and are intentionally excluded.
  const worldRows = await safeQuery("select title,body,scope,status,created_at from world_events order by id desc limit 10");
  if (!worldRows.length) return "เหตุการณ์โลก: ยังไม่มีรายการสาธารณะที่บันทึกไว้";
  return `เหตุการณ์โลกที่บันทึกในระบบ:\n${worldRows.map(r => `- [${clean(r.created_at, 40)}] ${clean(r.title, 150)} (${clean(r.scope, 20)} / ${clean(r.status, 20)}): ${clean(r.body, 360)}`).join("\n")}`;
}

async function marketContext() {
  const rows = await safeQuery(`select seller_code,title,detail,spec,category,unit,price,qty,qty_sold,promo,created_at
    from trade_listings where status='active' and coalesce(secret,0)=0 and (expires_at is null or expires_at>datetime('now')) and qty>coalesce(qty_sold,0)
    order by promo desc,created_at desc limit 10`);
  if (!rows.length) return "ตลาดการค้า: ไม่พบประกาศขายสาธารณะที่กำลังเปิดอยู่";
  return `ประกาศขายสินค้า/บริการสาธารณะที่เปิดอยู่:\n${rows.map(r => `- ${clean(r.title, 100)} · ผู้ขาย ${clean(r.seller_code, 12)} · ${money(r.price)}/${clean(r.unit, 18) || "หน่วย"} · คงเหลือ ${number(Number(r.qty || 0) - Number(r.qty_sold || 0))} · ${clean(r.category, 30)}${r.promo ? " · โปรโมชัน" : ""}${r.detail ? ` · ${clean(r.detail, 130)}` : ""}${r.spec ? ` · สเปก ${clean(r.spec, 120)}` : ""}`).join("\n")}`;
}

// รู้ว่าผู้ถามคือใคร: เจ้าของสกุลเงิน ผู้แทน หรือผู้ถือยศสกุลเงิน (ยศ Discord) แล้วคืนสกุลเงินที่เกี่ยวข้องทั้งหมด
const identityCache = new Map();
const IDENTITY_TTL_MS = 60_000;
const SOURCE_RANK = { owner: 0, rep: 1, role: 2, member: 3 };
const SOURCE_TH = { owner: "เจ้าของสกุลเงิน", rep: "ผู้แทน", role: "ถือยศสกุลเงิน", member: "สมาชิกสหภาพ" };
export async function resolveUserCurrencies(userId, roleIds = []) {
  if (!userId) return [];
  const ids = [...new Set((roleIds || []).map(String).filter(id => /^\d{5,25}$/.test(id)))].slice(0, 250);
  const cacheKey = `${userId}:${ids.length}:${ids.slice(0, 30).join(",")}`;
  const cached = identityCache.get(cacheKey);
  if (cached && Date.now() - cached.at < IDENTITY_TTL_MS) return cached.rows;
  const found = new Map();   // code -> { code,name,country,kind,sources:Set }
  const add = (row, source) => {
    if (!row?.code || String(row.code).toUpperCase() === "USD") return;
    const code = String(row.code);
    const entry = found.get(code) || { code, name: row.name, country: row.country, kind: row.kind || "rp", sources: new Set() };
    entry.sources.add(source);
    found.set(code, entry);
  };
  const owned = await safeQuery("select code,name,country,coalesce(kind,'rp') as kind from currencies where owner_id=? and coalesce(kind,'rp') in ('rp','union') order by code limit 10", [String(userId)]);
  owned.forEach(r => add(r, "owner"));
  const reps = await safeQuery("select c.code,c.name,c.country,coalesce(c.kind,'rp') as kind from representatives r join currencies c on upper(c.code)=upper(r.code) where r.user_id=? limit 10", [String(userId)]);
  reps.forEach(r => add(r, "rep"));
  const grants = await safeQuery("select c.code,c.name,c.country,coalesce(c.kind,'rp') as kind,g.kind as grant_kind from role_grants g join currencies c on c.code=g.code where g.user_id=? limit 20", [String(userId)]);
  grants.forEach(r => add(r, r.grant_kind === "member" ? "member" : "role"));
  if (ids.length) {
    ids.splice(90); // ลิมิตตัวแปรของ D1
    const marks = ids.map(() => "?").join(",");
    const byRole = await safeQuery(`select c.code,c.name,c.country,coalesce(c.kind,'rp') as kind,cr.kind as role_kind from currency_roles cr join currencies c on c.code=cr.code where cr.role_id in (${marks}) limit 20`, ids);
    byRole.forEach(r => add(r, r.role_kind === "member" ? "member" : "role"));
  }
  const rows = [...found.values()].map(e => ({ ...e, sources: [...e.sources].sort((a, b) => SOURCE_RANK[a] - SOURCE_RANK[b]) }))
    .sort((a, b) => SOURCE_RANK[a.sources[0]] - SOURCE_RANK[b.sources[0]] || (a.kind === "rp" ? -1 : 1) - (b.kind === "rp" ? -1 : 1));
  identityCache.set(cacheKey, { at: Date.now(), rows });
  if (identityCache.size > 500) identityCache.delete(identityCache.keys().next().value);
  return rows;
}

async function ownedCurrencies(userId) {
  if (!userId) return [];
  return safeQuery(`select code,name,country,coalesce(kind,'rp') as kind from currencies where owner_id=? and coalesce(kind,'rp')='rp' order by code limit 10`, [String(userId)]);
}

export async function loadAniDatabaseContext(question, userId = null, { roleIds = [] } = {}) {
  const text = String(question || "");
  const hasDataIntent = shouldLoadDatabase(text);
  // The currency catalog is cached for 30 seconds, so looking for a named country
  // on every @mention is inexpensive and lets users ask by name without keywords.
  const catalog = await loadCatalog();
  const matched = matchAniCurrencies(text, catalog.rows);
  const needsOwn = MY_INTENT.test(text);
  if (!hasDataIntent && !matched.length && !needsOwn) return { context: "", error: null, used: false };
  const parts = [`ข้อมูลฐานข้อมูล AWB ณ ${new Date().toISOString()} (เป็นข้อมูลอ่านอย่างเดียว; ตัวเลขมาจากตารางระบบ)`];
  let targets = matched;
  const generalIntent = WORLD_INTENT.test(text) || EVENT_INTENT.test(text) || UNION_INTENT.test(text) || MARKET_INTENT.test(text) || ALL_INTENT.test(text);
  // ไม่ได้ระบุประเทศ แต่พูดถึง “ของฉัน/ประเทศเรา” หรือถามเรื่องเศรษฐกิจลอย ๆ → รู้เองว่าผู้ถามคือใครจากเจ้าของ/ผู้แทน/ยศ
  const implicitSelf = hasDataIntent && !matched.length && !generalIntent;
  let identity = [];
  if (!targets.length && (needsOwn || implicitSelf) && userId) {
    identity = await resolveUserCurrencies(userId, roleIds);
    const rate = code => catalog.rows.find(c => c.code === code)?.rate ?? null;
    const rpOwn = identity.filter(c => c.kind === "rp");
    targets = rpOwn.map(c => ({ code: c.code, name: c.name, country: c.country, rate: rate(c.code), locked: false }));
    if (identity.length) {
      parts.push(`ผู้ถามเกี่ยวข้องกับ: ${identity.map(c => `${clean(c.country || c.name || c.code, 60)} [${c.code}] ในฐานะ${c.sources.map(source => SOURCE_TH[source]).join("/")}`).join(" · ")} (ระบุจากบัญชีและยศ จึงไม่ต้องถามชื่อประเทศซ้ำ)`);
      if (!rpOwn.length) parts.push(await unionContext());
    } else if (needsOwn) {
      parts.push("ไม่พบสกุลเงินที่ผูกกับบัญชีหรือยศของผู้ถามในระบบ (ถ้าผู้ถามต้องการข้อมูลเฉพาะประเทศ ค่อยถามชื่อประเทศหรือรหัสสกุลเงินสั้น ๆ หนึ่งครั้ง)");
    }
  }
  for (const currency of targets.slice(0, 5)) {
    parts.push(await countryContext(currency, text));
    if (TREATY_INTENT.test(text) || REGION_INTENT.test(text) || REP_INTENT.test(text)) parts.push(await relationsContext(currency.code));
  }
  if (TREATY_INTENT.test(text) && !targets.length) parts.push(await treatiesWorldContext());
  if (WORLD_INTENT.test(text)) parts.push(await worldContext(text));
  else if (ALL_INTENT.test(text) && hasDataIntent) parts.push(await worldContext(text));
  if (UNION_INTENT.test(text)) parts.push(await unionContext());
  if (EVENT_INTENT.test(text)) parts.push(await eventsContext());
  if (MARKET_INTENT.test(text)) parts.push(await marketContext());
  const context = parts.join("\n\n").slice(0, ALL_INTENT.test(text) ? MAX_CONTEXT_CHARS_ALL : MAX_CONTEXT_CHARS);
  return { context, error: catalog.error, used: true, matchedCodes: targets.map(row => row.code), identity: identity.map(row => row.code) };
}

export const _aniDatabaseTest = { MY_INTENT, ALL_INTENT, TREATY_INTENT, describeTerms, normalize, clean, money, DATA_INTENT, WORLD_INTENT, EVENT_INTENT, TREASURY_INTENT, MY_INTENT, shouldLoadDatabase, matchAniCurrencies, MAX_CONTEXT_CHARS };

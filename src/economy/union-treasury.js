// คลังเงินสหภาพ: บัญชีแยกจากคลังประเทศ พร้อมแหล่งรายได้ ค่าธรรมเนียมที่ต้องยินยอม และบัญชีรายการ
import {
  SlashCommandSubcommandGroupBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags,
} from "discord.js";
import { randomUUID } from "node:crypto";
import { q, qBatch, sq, dm, COL, foot, hasAdmin } from "../core/lib.js";
import * as economy from "./economy.js";
import * as nationalLedger from "./treasury-ledger.js";
import { economicNetworkEventSql, recordEconomicNetworkEvent } from "./economic-network.js";
import * as rest from "../core/rest.js";
import { ANI } from "../ai/anijin-time.js";

const usd = economy.usd;
const n = v => Number.isFinite(Number(v)) ? String(+Number(v).toPrecision(12)) : "0";
const ts = ms => new Date(ms).toISOString().slice(0, 19).replace("T", " ");
const SOURCE_TYPES = {
  donation: "เงินบริจาคโดยสมัครใจ",
  contribution: "เงินสมทบตามข้อตกลง/มติสมาชิก",
  membership_fee: "ค่าธรรมเนียมสมาชิก",
  tax_share: "ส่วนแบ่งรายได้ภาษี/รายได้ร่วม",
  grant: "เงินช่วยเหลือหรือเงินสนับสนุน",
  service: "รายได้จากบริการ/โครงการร่วม",
  other: "รายได้อื่น",
};
const SPEND_TYPES = {
  infrastructure: "โครงสร้างพื้นฐานร่วม",
  emergency: "ช่วยเหลือฉุกเฉิน",
  development: "พัฒนาเศรษฐกิจและสังคม",
  research: "วิจัยและนวัตกรรม",
  administration: "บริหารสหภาพ",
  other: "อื่นๆ",
};
const KIND_TH = { income: "รายรับ", donation: "เงินบริจาค", fee: "ค่าธรรมเนียมสมาชิก", spend: "รายจ่ายโครงการร่วม", grant: "เงินสนับสนุนประเทศสมาชิก", refund: "คืนเงิน" };
const group = new SlashCommandSubcommandGroupBuilder().setName("treasury").setDescription("คลังเงินกลางของสหภาพ: รายรับ รายจ่าย ค่าธรรมเนียม และบัญชีรายการ")
  .addSubcommand(s => s.setName("info").setDescription("ดูยอดเงิน แหล่งรายได้ และค่าธรรมเนียมของสหภาพ").addStringOption(o => o.setName("code").setDescription("รหัสสกุลเงินสหภาพ").setRequired(true).setMaxLength(8)))
  .addSubcommand(s => s.setName("ledger").setDescription("ดูบัญชีรายรับรายจ่ายย้อนหลัง").addStringOption(o => o.setName("code").setDescription("รหัสสกุลเงินสหภาพ").setRequired(true).setMaxLength(8)).addIntegerOption(o => o.setName("count").setDescription("จำนวนรายการ").setMinValue(1).setMaxValue(25)))
  .addSubcommand(s => s.setName("source-add").setDescription("เพิ่มหรือกำหนดแหล่งรายได้ของสหภาพ").addStringOption(o => o.setName("code").setDescription("รหัสสกุลเงินสหภาพ").setRequired(true).setMaxLength(8))
    .addStringOption(o => o.setName("type").setDescription("ประเภทรายได้").setRequired(true).addChoices(...Object.entries(SOURCE_TYPES).map(([value, name]) => ({ name, value }))))
    .addStringOption(o => o.setName("name").setDescription("ชื่อแหล่งรายได้ เช่น เงินสมทบกองทุนพัฒนา").setRequired(true).setMaxLength(70))
    .addStringOption(o => o.setName("description").setDescription("รายละเอียดที่มาและเงื่อนไข").setMaxLength(300)))
  .addSubcommand(s => s.setName("source-list").setDescription("ดูแหล่งรายได้ที่สหภาพกำหนดไว้").addStringOption(o => o.setName("code").setDescription("รหัสสกุลเงินสหภาพ").setRequired(true).setMaxLength(8)))
  .addSubcommand(s => s.setName("source-edit").setDescription("แก้ไขแหล่งรายได้ที่เพิ่มไว้แล้ว").addStringOption(o => o.setName("code").setDescription("รหัสสกุลเงินสหภาพ").setRequired(true).setMaxLength(8))
    .addIntegerOption(o => o.setName("source_id").setDescription("หมายเลขแหล่งรายได้จาก source-list").setRequired(true).setMinValue(1))
    .addStringOption(o => o.setName("type").setDescription("ประเภทใหม่").addChoices(...Object.entries(SOURCE_TYPES).map(([value, name]) => ({ name, value }))))
    .addStringOption(o => o.setName("name").setDescription("ชื่อใหม่").setMaxLength(70))
    .addStringOption(o => o.setName("description").setDescription("รายละเอียดใหม่ (เว้นว่างเพื่อล้างรายละเอียด)").setMaxLength(300)))
  .addSubcommand(s => s.setName("source-delete").setDescription("ปิดใช้งานแหล่งรายได้ โดยเก็บประวัติเดิมไว้").addStringOption(o => o.setName("code").setDescription("รหัสสกุลเงินสหภาพ").setRequired(true).setMaxLength(8))
    .addIntegerOption(o => o.setName("source_id").setDescription("หมายเลขแหล่งรายได้").setRequired(true).setMinValue(1)))
  .addSubcommand(s => s.setName("source-restore").setDescription("เปิดใช้แหล่งรายได้ที่ปิดไว้").addStringOption(o => o.setName("code").setDescription("รหัสสกุลเงินสหภาพ").setRequired(true).setMaxLength(8))
    .addIntegerOption(o => o.setName("source_id").setDescription("หมายเลขแหล่งรายได้").setRequired(true).setMinValue(1)))
  .addSubcommand(s => s.setName("income").setDescription("บันทึกรายรับที่สหภาพได้รับจริงจากแหล่งรายได้ที่กำหนด").addStringOption(o => o.setName("code").setDescription("รหัสสกุลเงินสหภาพ").setRequired(true).setMaxLength(8))
    .addIntegerOption(o => o.setName("source_id").setDescription("เลขแหล่งรายได้จาก /union treasury source-list").setRequired(true).setMinValue(1))
    .addNumberOption(o => o.setName("amount").setDescription("จำนวนเงิน USD").setRequired(true).setMinValue(0.01).setMaxValue(1e15))
    .addStringOption(o => o.setName("purpose").setDescription("รายละเอียดการรับเงิน/หลักฐานอ้างอิง").setRequired(true).setMaxLength(180)))
  .addSubcommand(s => s.setName("donate").setDescription("บริจาคเงินจากคลังประเทศของสมาชิกเข้าสหภาพโดยสมัครใจ").addStringOption(o => o.setName("code").setDescription("รหัสสกุลเงินสหภาพ").setRequired(true).setMaxLength(8))
    .addNumberOption(o => o.setName("amount").setDescription("จำนวนเงิน USD").setRequired(true).setMinValue(0.01).setMaxValue(1e15))
    .addStringOption(o => o.setName("purpose").setDescription("วัตถุประสงค์ของการบริจาค").setRequired(true).setMaxLength(180)))
  .addSubcommand(s => s.setName("fee-set").setDescription("กำหนดหรือแก้ไขค่าธรรมเนียมรายปี และขอความยินยอมใหม่จากสมาชิก").addStringOption(o => o.setName("code").setDescription("รหัสสกุลเงินสหภาพ").setRequired(true).setMaxLength(8))
    .addNumberOption(o => o.setName("amount").setDescription("จำนวนเงิน USD ต่อประเทศต่อปีอนิจิน").setRequired(true).setMinValue(0.01).setMaxValue(1e12)))
  .addSubcommand(s => s.setName("fee-off").setDescription("ปิดการจัดเก็บค่าธรรมเนียมรายปี").addStringOption(o => o.setName("code").setDescription("รหัสสกุลเงินสหภาพ").setRequired(true).setMaxLength(8)))
  .addSubcommand(s => s.setName("fee-status").setDescription("ตรวจว่าประเทศสมาชิกยินยอมค่าธรรมเนียมหรือไม่").addStringOption(o => o.setName("code").setDescription("รหัสสกุลเงินสหภาพ").setRequired(true).setMaxLength(8)))
  .addSubcommand(s => s.setName("fee-consent").setDescription("ยินยอมหรือถอนความยินยอมค่าธรรมเนียมรายปีของประเทศตนเอง").addStringOption(o => o.setName("code").setDescription("รหัสสกุลเงินสหภาพ").setRequired(true).setMaxLength(8))
    .addStringOption(o => o.setName("decision").setDescription("การตัดสินใจของประเทศสมาชิก").setRequired(true).addChoices({ name: "ยินยอมให้จัดเก็บ", value: "accept" }, { name: "ไม่ยินยอมหรือถอนความยินยอม", value: "decline" })))
  .addSubcommand(s => s.setName("policy").setDescription("กำหนดหรือแก้ไขหลักเกณฑ์ใช้เงิน และแจ้งสมาชิกทุกประเทศ").addStringOption(o => o.setName("code").setDescription("รหัสสกุลเงินสหภาพ").setRequired(true).setMaxLength(8))
    .addStringOption(o => o.setName("rules").setDescription("หลักเกณฑ์อนุมัติ หมวดใช้จ่าย และวิธีรายงาน (ไม่เกิน 700 ตัวอักษร)").setRequired(true).setMaxLength(700)))
  .addSubcommand(s => s.setName("spend").setDescription("เบิกเงินกองกลางไปใช้ในโครงการร่วมและแจ้งสมาชิก").addStringOption(o => o.setName("code").setDescription("รหัสสกุลเงินสหภาพ").setRequired(true).setMaxLength(8))
    .addNumberOption(o => o.setName("amount").setDescription("จำนวนเงิน USD").setRequired(true).setMinValue(0.01).setMaxValue(1e15))
    .addStringOption(o => o.setName("category").setDescription("หมวดการใช้จ่าย").setRequired(true).addChoices(...Object.entries(SPEND_TYPES).map(([value, name]) => ({ name, value }))))
    .addStringOption(o => o.setName("purpose").setDescription("โครงการและประโยชน์ที่สมาชิกจะได้รับ").setRequired(true).setMaxLength(220)))
  .addSubcommand(s => s.setName("grant").setDescription("จัดสรรเงินสนับสนุนเข้าคลังประเทศสมาชิก").addStringOption(o => o.setName("code").setDescription("รหัสสกุลเงินสหภาพ").setRequired(true).setMaxLength(8))
    .addUserOption(o => o.setName("member").setDescription("ผู้แทนประเทศสมาชิกผู้รับเงิน").setRequired(true))
    .addNumberOption(o => o.setName("amount").setDescription("จำนวนเงิน USD").setRequired(true).setMinValue(0.01).setMaxValue(1e15))
    .addStringOption(o => o.setName("purpose").setDescription("วัตถุประสงค์และเงื่อนไขการสนับสนุน").setRequired(true).setMaxLength(220)));

export const treasuryGroup = group;

async function getUnion(code) {
  return (await q("select code,name,country,owner_id,kind from currencies where upper(code)=? and kind='union'", [String(code).toUpperCase()]))[0] || null;
}
async function ensureAccount(code) {
  await q("insert or ignore into union_treasury_accounts (union_code) values (?)", [String(code).toUpperCase()]);
  return (await q("select * from union_treasury_accounts where union_code=?", [String(code).toUpperCase()]))[0];
}
const canManage = (i, u) => hasAdmin(i) || String(u.owner_id || "") === String(i.user.id);
const sayEmbed = (say, title, desc, color = COL.blue) => say({ embeds: [new EmbedBuilder().setColor(color).setTitle(title).setDescription(String(desc).slice(0, 3900)).setFooter(foot())] });

async function notifyMembers(code, payload, { exclude = null } = {}) {
  const members = await q("select user_id from union_members where union_code=? and status='active'", [code]);
  let sent = 0;
  for (const m of members) {
    if (exclude && String(m.user_id) === String(exclude)) continue;
    if (await dm(m.user_id, payload)) sent++;
  }
  return { total: members.length, sent };
}
async function addLedger({ code, kind, signed, sourceType, sourceName, purpose, category = null, counter = null, by, ref }) {
  code = String(code).toUpperCase();
  signed = Number(signed);
  if (!Number.isFinite(signed) || signed === 0) return { ok: false, why: "จำนวนเงินในบัญชีไม่ถูกต้อง" };
  await ensureAccount(code);
  const fromRow = row => ({ ok: true, id: row.id, before: Number(row.balance_after) - Number(row.signed), balance: Number(row.balance_after), duplicate: true });
  if (ref) {
    const existing = (await q("select id,signed,balance_after from union_treasury_ledger where ref=?", [ref]))[0];
    if (existing) return fromRow(existing);
  }
  const bal = Number((await q("select balance from union_treasury_accounts where union_code=?", [code]))[0]?.balance || 0);
  const next = bal + signed;
  if (next < -1e-6) return { ok: false, why: `เงินกองกลางไม่เพียงพอ มี ${usd(bal)} แต่ต้องใช้ ${usd(-signed)}` };
  const networkIncome = kind === "income" && signed > 0 ? {
    ref: `union-income-network:${ref || randomUUID()}`, originType: "union", originCode: code,
    eventType: "economic_policy", category: "capital", amountUsd: signed, polarity: 1,
    details: purpose || `รายรับคลังสหภาพจาก ${sourceName || sourceType || "แหล่งรายได้"}`,
  } : null;
  const projectImpact = kind === "spend" && signed < 0 && ref ? {
    ref: `union-treasury-spend:${ref}`, category: String(category || "other"),
    purpose: String(purpose || "โครงการร่วมของสหภาพ").slice(0, 300), amount: Math.abs(signed),
  } : null;
  try {
    const statements = [
      `update union_treasury_accounts set balance=balance+${n(signed)},updated_at=datetime('now') where union_code=${sq(code)};`,
      `insert into union_treasury_ledger (union_code,kind,amount,signed,balance_after,source_type,source_name,purpose,counter,by_id,ref)
        select ${sq(code)},${sq(kind)},${n(Math.abs(signed))},${n(signed)},balance,${sourceType == null ? "NULL" : sq(sourceType)},${sourceName == null ? "NULL" : sq(sourceName)},${purpose == null ? "NULL" : sq(String(purpose).slice(0,300))},${counter == null ? "NULL" : sq(counter)},${by == null ? "NULL" : sq(by)},${ref == null ? "NULL" : sq(ref)} from union_treasury_accounts where union_code=${sq(code)};`,
    ];
    if (projectImpact) statements.push(`insert or ignore into union_rp_impacts (ref,union_code,amount,category,purpose,status)
      select ${sq(projectImpact.ref)},${sq(code)},${n(projectImpact.amount)},${sq(projectImpact.category)},${sq(projectImpact.purpose)},'pending'
      from union_treasury_ledger where ref=${sq(ref)};`);
    if (networkIncome) statements.push(economicNetworkEventSql(networkIncome));
    await qBatch(statements);
  } catch (error) {
    // D1 อาจส่งผลลัพธ์ไม่กลับมาหลังเขียนสำเร็จ ให้ตรวจ ref ก่อนรายงานว่าล้มเหลว
    if (ref) {
      const committed = (await q("select id,signed,balance_after from union_treasury_ledger where ref=?", [ref]).catch(() => []))[0];
      if (committed) return fromRow(committed);
    }
    return { ok: false, why: String(error?.message || error).slice(0, 220) };
  }
  const inserted = ref
    ? (await q("select id,signed,balance_after from union_treasury_ledger where ref=?", [ref]))[0]
    : (await q("select id,signed,balance_after from union_treasury_ledger where union_code=? order by id desc limit 1", [code]))[0];
  if (inserted && networkIncome) {
    try { await recordEconomicNetworkEvent(networkIncome); }
    catch (error) { console.error(`[economic-network] union income ${code}:`, error?.message || error); }
  }
  return inserted ? { ok: true, id: inserted.id, before: Number(inserted.balance_after) - Number(inserted.signed), balance: Number(inserted.balance_after) }
    : { ok: false, why: "บันทึกบัญชีแล้วแต่ค้นหารายการยืนยันไม่พบ กรุณาตรวจบัญชีก่อนทำซ้ำ" };
}
function parseAmount(value) {
  const amount = Number(value);
  return Number.isFinite(amount) && amount > 0 ? amount : null;
}

async function sendFeeConsent(u, members, amount, revision) {
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`ut:feeaccept:${u.code}.${revision}`).setLabel("ยินยอมค่าธรรมเนียมนี้").setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`ut:feereject:${u.code}.${revision}`).setLabel("ไม่ยินยอม").setStyle(ButtonStyle.Danger),
  );
  const payload = { embeds: [new EmbedBuilder().setColor(COL.gold).setTitle(`ขอความยินยอมค่าธรรมเนียมรายปี · ${u.name} (${u.code})`)
    .setDescription(`ผู้สร้างสหภาพเสนอค่าธรรมเนียม **${usd(amount)} USD ต่อประเทศ ต่อ 1 ปีอนิจิน**\n\n**เงื่อนไข**\n- 1 ปีอนิจินเท่ากับ 48 ชั่วโมงจริงตามปฏิทินระบบ\n- จะหักจากคลังประเทศของท่านเท่านั้น ไม่หักจากยอดเงินส่วนตัว\n- เริ่มจัดเก็บหลังท่านกดยินยอม และถึงกำหนดรอบปีถัดไป\n- หากคลังประเทศมีเงินไม่พอ ระบบจะไม่สร้างหนี้แทนและจะบันทึกว่าเรียกเก็บไม่สำเร็จ\n- การเปลี่ยนจำนวนเงินต้องขอความยินยอมใหม่\n\nโปรดเลือกยินยอมหรือไม่ยินยอมด้านล่าง`) .setFooter({ text: "การไม่ตอบรับถือว่ายังไม่ยินยอมและจะไม่ถูกหักเงิน" })], components: [row] };
  let sent = 0;
  for (const m of members) if (await dm(m.user_id, payload)) sent++;
  return sent;
}

export async function handle(i, say) {
  if (i.commandName !== "union" || i.options.getSubcommandGroup(false) !== "treasury") return false;
  const sub = i.options.getSubcommand();
  const code = String(i.options.getString("code") || "").trim().toUpperCase();
  const u = await getUnion(code);
  if (!u) return say(`ไม่พบสกุลเงินสหภาพ ${code}`);
  const account = await ensureAccount(code);
  const manager = canManage(i, u);

  if (sub === "info") {
    const [members, sources, consent] = await Promise.all([
      q("select count(*) as n from union_members where union_code=? and status='active'", [code]),
      q("select id,source_type,name,description from union_treasury_sources where union_code=? and active=1 order by id", [code]),
      q("select count(*) as n, sum(case when fee_consent=1 and fee_amount=? then 1 else 0 end) as yes from union_treasury_members where union_code=?", [Number(account.fee_amount || 0), code]),
    ]);
    const sourceText = sources.map(s => `#${s.id} · ${SOURCE_TYPES[s.source_type] || s.source_type} · **${s.name}**${s.description ? `\n  ${s.description}` : ""}`).join("\n") || "ยังไม่ได้กำหนดแหล่งรายได้ ใช้ /union treasury source-add";
    const feeText = Number(account.fee_enabled) ? `เปิด · ${usd(account.fee_amount)} ต่อประเทศ/ปีอนิจิน · ยินยอม ${Number(consent[0]?.yes || 0)}/${Number(members[0]?.n || 0)} ประเทศ · รอบถัดไป ${account.next_fee_at || "ยังไม่กำหนด"} UTC` : "ปิดอยู่";
    return say({ embeds: [new EmbedBuilder().setColor(COL.blue).setTitle(`คลังเงินกลาง · ${u.name} (${code})`)
      .setDescription((`**ยอดเงินกองกลาง**\n# ${usd(account.balance || 0)} USD\n\n**ประเทศสมาชิก**: ${members[0]?.n || 0}\n**ค่าธรรมเนียมรายปี**: ${feeText}\n\n**แหล่งรายได้ที่กำหนด**\n${sourceText}\n\n**หลักเกณฑ์ใช้เงิน**\n${account.spending_rules || "ยังไม่ได้กำหนดหลักเกณฑ์ ใช้ /union treasury policy เพื่อแจ้งวิธีอนุมัติและรายงานให้สมาชิกทราบ"}`).slice(0, 3900))
      .setFooter({ text: "บัญชีสหภาพแยกจากคลังประเทศสมาชิก · ตรวจรายการได้ด้วย /union treasury ledger" })] });
  }

  if (sub === "source-list") {
    const sources = await q("select id,source_type,name,description,active,created_at from union_treasury_sources where union_code=? order by id", [code]);
    return sayEmbed(say, `แหล่งรายได้ของ ${code}`, sources.map(s => `**#${s.id} · ${s.name}** (${SOURCE_TYPES[s.source_type] || s.source_type}) · ${s.active ? "เปิดใช้" : "ปิด"}${s.description ? `\n${s.description}` : ""}`).join("\n\n") || "ยังไม่มีแหล่งรายได้ที่กำหนดไว้");
  }

  if (sub === "ledger") {
    const count = i.options.getInteger("count") || 10;
    const rows = await q("select * from union_treasury_ledger where union_code=? order by id desc limit ?", [code, count]);
    if (!rows.length) return say(`คลัง ${code} ยังไม่มีรายการรายรับรายจ่าย`);
    return sayEmbed(say, `บัญชีคลังสหภาพ · ${code}`, rows.map(r => `**#${r.id}** ${KIND_TH[r.kind] || r.kind} ${r.signed >= 0 ? "+" : "−"}${usd(Math.abs(r.signed))} → คงเหลือ **${usd(r.balance_after)}**${r.source_name ? ` · ${r.source_name}` : ""}${r.counter ? ` · ${r.counter}` : ""}${r.purpose ? `\n${String(r.purpose).slice(0,150)}` : ""} · ${r.created_at} UTC`).join("\n\n"));
  }

  if (sub === "fee-consent") {
    const member = (await q("select country from union_members where union_code=? and user_id=? and status='active'", [code, i.user.id]))[0];
    if (!member) return say("คำสั่งนี้ใช้ได้เฉพาะประเทศสมาชิกที่ลงทะเบียนในสหภาพนี้");
    if (!account.fee_enabled || !(Number(account.fee_amount) > 0)) return say("ขณะนี้สหภาพไม่ได้เปิดข้อเสนอค่าธรรมเนียมรายปี");
    const consent = i.options.getString("decision") === "accept" ? 1 : 0;
    await q("insert into union_treasury_members (union_code,user_id,fee_consent,fee_amount,consented_at,updated_at) values (?,?,?,?,case when ?=1 then datetime('now') else null end,datetime('now')) on conflict(union_code,user_id) do update set fee_consent=excluded.fee_consent,fee_amount=excluded.fee_amount,consented_at=excluded.consented_at,updated_at=datetime('now')", [code, i.user.id, consent, Number(account.fee_amount), consent]);
    await dm(u.owner_id, { content: `ประเทศ ${member.country} ${consent ? "ยินยอม" : "ไม่ยินยอมหรือถอนความยินยอม"}ค่าธรรมเนียมสหภาพ ${code} จำนวน ${usd(account.fee_amount)} USD ต่อปีอนิจิน` }).catch(() => {});
    return say(consent ? `บันทึกความยินยอมของประเทศ **${member.country}** แล้ว จะหักเมื่อถึงรอบถัดไปเท่านั้น` : `บันทึกว่า **${member.country}** ไม่ยินยอมหรือถอนความยินยอมแล้ว จะไม่มีการหักเงินในรอบถัดไป`);
  }

  if (sub === "fee-status") {
    if (!manager) return say("คำสั่งนี้สงวนไว้สำหรับผู้สร้างสหภาพ");
    const ms = await q(`select m.user_id,m.country,m.member_code,coalesce(t.fee_consent,0) as fee_consent,coalesce(t.fee_amount,0) as fee_amount,t.consented_at
      from union_members m left join union_treasury_members t on t.union_code=m.union_code and t.user_id=m.user_id
      where m.union_code=? and m.status='active' order by m.country`, [code]);
    return sayEmbed(say, `สถานะความยินยอมค่าธรรมเนียม · ${code}`, ms.map(m => `**${m.country}** · ${m.member_code || "ยังไม่ผูกรหัสคลังประเทศ"} · ${m.fee_consent && Number(m.fee_amount) === Number(account.fee_amount) ? "ยินยอม" : "ยังไม่ยินยอม"} · <@${m.user_id}>`).join("\n") || "ยังไม่มีสมาชิก");
  }

  if (["source-add", "source-edit", "source-delete", "source-restore", "income", "fee-set", "fee-off", "policy", "spend", "grant"].includes(sub) && !manager) {
    return say("การตั้งค่าแหล่งรายได้ ค่าธรรมเนียม และการเบิกเงินกองกลางสงวนไว้สำหรับผู้สร้างสหภาพ");
  }

  if (sub === "source-add") {
    const type = i.options.getString("type"), name = i.options.getString("name").trim(), description = i.options.getString("description")?.trim() || null;
    if (!SOURCE_TYPES[type]) return say("ไม่รู้จักประเภทรายได้ที่เลือก");
    await q("insert into union_treasury_sources (union_code,source_type,name,description,created_by) values (?,?,?,?,?)", [code, type, name, description, i.user.id]);
    const id = (await q("select max(id) as id from union_treasury_sources where union_code=?", [code]))[0]?.id;
    const notice = `สหภาพ ${u.name} เพิ่มแหล่งรายได้ **${name}** (${SOURCE_TYPES[type]})${description ? `\nรายละเอียด: ${description}` : ""}\nแหล่งรายได้นี้จะถูกบันทึกเมื่อมีเงินเข้าจริงผ่านคำสั่ง /union treasury income; ไม่ได้หักเงินจากประเทศสมาชิกโดยอัตโนมัติ`;
    await notifyMembers(code, { embeds: [new EmbedBuilder().setColor(COL.blue).setTitle(`แจ้งสมาชิก · เพิ่มแหล่งรายได้ ${code}`).setDescription(notice).setFooter(foot())] });
    return say(`เพิ่มแหล่งรายได้ **${name}** แล้ว หมายเลข **#${id}**\nสมาชิกได้รับแจ้งแล้ว หากมีรายรับจริงให้บันทึกด้วย /union treasury income`);
  }

  if (sub === "source-edit") {
    const sourceId = i.options.getInteger("source_id");
    const source = (await q("select * from union_treasury_sources where id=? and union_code=?", [sourceId, code]))[0];
    if (!source) return say("ไม่พบแหล่งรายได้นี้ในสหภาพดังกล่าว");
    const type = i.options.getString("type");
    const nameOption = i.options.getString("name");
    const descriptionOption = i.options.getString("description");
    if (!type && nameOption === null && descriptionOption === null) return say("กรุณาระบุอย่างน้อยหนึ่งช่องที่ต้องการแก้ไข: type, name หรือ description");
    const nextType = type || source.source_type;
    const nextName = nameOption === null ? source.name : nameOption.trim();
    const nextDescription = descriptionOption === null ? source.description : (descriptionOption.trim() || null);
    if (!SOURCE_TYPES[nextType]) return say("ไม่รู้จักประเภทรายได้ที่เลือก");
    if (!nextName) return say("ชื่อแหล่งรายได้ห้ามเว้นว่าง");
    await q("update union_treasury_sources set source_type=?,name=?,description=?,updated_at=datetime('now'),updated_by=? where id=? and union_code=?", [nextType, nextName, nextDescription, i.user.id, sourceId, code]);
    const sent = await notifyMembers(code, { embeds: [new EmbedBuilder().setColor(COL.blue).setTitle(`แก้ไขแหล่งรายได้ · ${code}`).setDescription(`แหล่งรายได้ #${sourceId} ได้รับการแก้ไข\n**${source.name}** → **${nextName}**\nประเภท: ${SOURCE_TYPES[nextType]}\nรายละเอียด: ${nextDescription || "ไม่มี"}\n\nรายการรายรับในอดีตยังคงใช้ชื่อและประเภท ณ เวลาที่บันทึก`).setFooter(foot())] });
    return say(`แก้ไขแหล่งรายได้ #${sourceId} แล้ว · แจ้งสมาชิก ${sent.sent}/${sent.total} คน`);
  }

  if (sub === "source-delete") {
    const sourceId = i.options.getInteger("source_id");
    const source = (await q("select * from union_treasury_sources where id=? and union_code=?", [sourceId, code]))[0];
    if (!source) return say("ไม่พบแหล่งรายได้นี้ในสหภาพดังกล่าว");
    if (!Number(source.active)) return say("แหล่งรายได้นี้ปิดใช้งานอยู่แล้ว หากต้องการใช้ใหม่ให้ใช้ source-restore");
    await q("update union_treasury_sources set active=0,updated_at=datetime('now'),updated_by=? where id=? and union_code=?", [i.user.id, sourceId, code]);
    const sent = await notifyMembers(code, { content: `สหภาพ ${u.name} ปิดใช้งานแหล่งรายได้ #${sourceId}: ${source.name} แล้ว ประวัติรายการรับเงินเดิมยังคงอยู่` });
    return say(`ปิดใช้งานแหล่งรายได้ #${sourceId} แล้ว (ไม่ลบประวัติบัญชี) · แจ้งสมาชิก ${sent.sent}/${sent.total} คน`);
  }

  if (sub === "source-restore") {
    const sourceId = i.options.getInteger("source_id");
    const source = (await q("select * from union_treasury_sources where id=? and union_code=?", [sourceId, code]))[0];
    if (!source) return say("ไม่พบแหล่งรายได้นี้ในสหภาพดังกล่าว");
    if (Number(source.active)) return say("แหล่งรายได้นี้เปิดใช้งานอยู่แล้ว");
    await q("update union_treasury_sources set active=1,updated_at=datetime('now'),updated_by=? where id=? and union_code=?", [i.user.id, sourceId, code]);
    await notifyMembers(code, { content: `สหภาพ ${u.name} เปิดใช้งานแหล่งรายได้ #${sourceId}: ${source.name} อีกครั้ง` });
    return say(`เปิดใช้งานแหล่งรายได้ #${sourceId} อีกครั้งแล้ว`);
  }

  if (sub === "income") {
    const sourceId = i.options.getInteger("source_id"), amount = parseAmount(i.options.getNumber("amount"));
    if (!amount) return say("จำนวนเงินต้องมากกว่า 0");
    const source = (await q("select * from union_treasury_sources where id=? and union_code=? and active=1", [sourceId, code]))[0];
    if (!source) return say("ไม่พบแหล่งรายได้นี้ หรือแหล่งรายได้ถูกปิดแล้ว");
    const ref = `union-income:${code}:${randomUUID()}`;
    const r = await addLedger({ code, kind: "income", signed: amount, sourceType: source.source_type, sourceName: source.name, purpose: i.options.getString("purpose"), by: i.user.id, ref });
    if (!r.ok) return say(r.why);
    await notifyMembers(code, { embeds: [new EmbedBuilder().setColor(COL.up).setTitle(`แจ้งรายรับกองกลาง · ${code}`)
      .setDescription(`รับเงิน **+${usd(amount)} USD** จาก **${source.name}**\nรายละเอียด: ${i.options.getString("purpose")}\nยอดกองกลาง ${usd(r.before)} → **${usd(r.balance)}**\nรายการ #${r.id}`).setFooter(foot())] });
    return sayEmbed(say, `บันทึกรายรับคลังสหภาพ ${code} แล้ว`, `**+${usd(amount)} USD** · ${source.name}\nยอดคงเหลือ ${usd(r.before)} → **${usd(r.balance)}**\nรายการ #${r.id}`, COL.up);
  }

  if (sub === "donate") {
    const amount = parseAmount(i.options.getNumber("amount"));
    if (!amount) return say("จำนวนเงินต้องมากกว่า 0");
    const member = (await q("select country,member_code from union_members where union_code=? and user_id=? and status='active'", [code, i.user.id]))[0];
    if (!member) return say("การบริจาคจากคลังประเทศใช้ได้เฉพาะสมาชิกที่ลงทะเบียนในสหภาพนี้");
    if (!member.member_code) return say("บัญชีสมาชิกยังไม่ได้ผูกรหัสสกุลเงินประเทศ จึงไม่สามารถตัดเงินจากคลังประเทศได้");
    const cur = (await q("select code,owner_id from currencies where code=? and coalesce(kind,'rp')='rp'", [member.member_code]))[0];
    if (!cur || String(cur.owner_id) !== String(i.user.id)) return say("ไม่พบคลังประเทศที่ท่านมีสิทธิ์จัดการสำหรับสมาชิกนี้ จึงไม่สามารถตัดเงินได้");
    if (await rest.isCurrencyFrozen(member.member_code)) return say(`ประเทศ ${member.member_code} อยู่ในสถานะ (พัก) จึงบริจาคจากคลังประเทศไม่ได้`);
    const ref = `union-donate:${code}:${randomUUID()}`;
    const debit = await nationalLedger.postEntry({ code: member.member_code, kind: "transfer_out", signed: -amount, category: "union", purpose: `บริจาคเข้าสหภาพ ${code}: ${i.options.getString("purpose")}`, counter: code, by: i.user.id, source: "union", ref });
    if (!debit.ok) return say(debit.why || "ตัดเงินจากคลังประเทศไม่สำเร็จ");
    let credit;
    try {
      credit = await addLedger({ code, kind: "donation", signed: amount, sourceType: "donation", sourceName: `เงินบริจาคจาก ${member.country}`, purpose: i.options.getString("purpose"), counter: member.member_code, by: i.user.id, ref: `${ref}:credit` });
      if (!credit.ok) throw new Error(credit.why || "เพิ่มเงินเข้าคลังสหภาพไม่สำเร็จ");
    } catch (error) {
      await nationalLedger.postEntry({ code: member.member_code, kind: "refund", signed: amount, category: "union", purpose: `คืนเงินบริจาคที่ลงบัญชีสหภาพไม่สำเร็จ (${code})`, counter: code, by: "system", source: "union", ref: `${ref}:refund`, overdraft: true }).catch(() => {});
      return say(`รับบริจาคไม่สำเร็จ ระบบพยายามคืนเงินเข้าคลังประเทศแล้ว: ${String(error.message || error).slice(0,180)}`);
    }
    await notifyMembers(code, { embeds: [new EmbedBuilder().setColor(COL.up).setTitle(`มีเงินบริจาคเข้าสหภาพ · ${code}`)
      .setDescription(`**${member.country}** บริจาค **${usd(amount)} USD**\nวัตถุประสงค์: ${i.options.getString("purpose")}\nยอดกองกลางใหม่ **${usd(credit.balance)}**`).setFooter(foot())] }, { exclude: i.user.id });
    return sayEmbed(say, `บริจาคเข้าสหภาพ ${code} สำเร็จ`, `หักจากคลังประเทศ **${member.member_code}** ${usd(debit.before)} → **${usd(debit.balance)}**\nเพิ่มเข้าคลังสหภาพ ${usd(credit.before)} → **${usd(credit.balance)}**\nบันทึกทั้งสองฝั่งแล้ว`, COL.up);
  }

  if (sub === "fee-set") {
    const amount = parseAmount(i.options.getNumber("amount"));
    if (!amount) return say("ค่าธรรมเนียมต้องมากกว่า 0");
    const members = await q("select user_id,country from union_members where union_code=? and status='active'", [code]);
    if (!members.length) return say("ยังไม่มีสมาชิก จึงยังตั้งค่าธรรมเนียมไม่ได้");
    const next = ts(Date.now() + ANI.yearMs);
    const revision = Number(account.fee_revision || 0) + 1;
    await qBatch([
      `update union_treasury_accounts set fee_enabled=1,fee_amount=${n(amount)},fee_revision=${revision},next_fee_at=${sq(next)},updated_at=datetime('now') where union_code=${sq(code)};`,
      `insert into union_treasury_members (union_code,user_id,fee_consent,fee_amount,consented_at,updated_at)
        select ${sq(code)},user_id,0,${n(amount)},null,datetime('now') from union_members where union_code=${sq(code)} and status='active'
        on conflict(union_code,user_id) do update set fee_consent=0,fee_amount=excluded.fee_amount,consented_at=null,updated_at=datetime('now');`,
    ]);
    const sent = await sendFeeConsent(u, members, amount, revision);
    return sayEmbed(say, `บันทึกข้อเสนอค่าธรรมเนียม ${code} แล้ว`, `อัตรา **${usd(amount)} ต่อประเทศต่อปีอนิจิน**\nส่งคำขอความยินยอมสำเร็จ ${sent}/${members.length} คน\n**ยังไม่มีการหักเงินทันที** และจะไม่เก็บจากสมาชิกที่ไม่ยินยอม\nรอบแรก: ${next} UTC\nหากเปลี่ยนอัตราในภายหลัง จะต้องขอความยินยอมจากสมาชิกใหม่ทั้งหมด`, COL.gold);
  }

  if (sub === "fee-off") {
    await q("update union_treasury_accounts set fee_enabled=0,fee_revision=fee_revision+1,updated_at=datetime('now') where union_code=?", [code]);
    await notifyMembers(code, { embeds: [new EmbedBuilder().setColor(COL.gold).setTitle(`ปิดค่าธรรมเนียมรายปี · ${code}`)
      .setDescription(`สหภาพ ${u.name} ปิดการจัดเก็บค่าธรรมเนียมรายปีแล้ว จะไม่มีการเรียกเก็บรอบถัดไป`).setFooter(foot())] });
    return say(`ปิดค่าธรรมเนียมรายปีของ ${code} แล้ว`);
  }

  if (sub === "policy") {
    const rules = i.options.getString("rules").trim();
    await q("update union_treasury_accounts set spending_rules=?,updated_at=datetime('now') where union_code=?", [rules, code]);
    const sent = await notifyMembers(code, { embeds: [new EmbedBuilder().setColor(COL.blue).setTitle(`หลักเกณฑ์ใช้เงินกองกลาง · ${code}`)
      .setDescription(`สหภาพ ${u.name} กำหนดหลักเกณฑ์ดังนี้\n\n${rules}\n\nการเบิกจ่ายทุกครั้งจะถูกบันทึกในบัญชีคลังและแจ้งสมาชิก`).setFooter(foot())] });
    return say(`บันทึก/แก้ไขหลักเกณฑ์ใช้เงินแล้ว และแจ้งสมาชิก ${sent.sent}/${sent.total} คน`);
  }

  if (sub === "spend") {
    const amount = parseAmount(i.options.getNumber("amount")), category = i.options.getString("category"), purpose = i.options.getString("purpose");
    if (!amount) return say("จำนวนเงินต้องมากกว่า 0");
    const ref = `union-spend:${code}:${randomUUID()}`;
    let r;
    try { r = await addLedger({ code, kind: "spend", signed: -amount, sourceType: "expenditure", sourceName: SPEND_TYPES[category], category, purpose, by: i.user.id, ref }); }
    catch (error) { return say(`เบิกจ่ายไม่สำเร็จ: ${String(error.message || error).slice(0,180)}`); }
    if (!r.ok) return say(r.why);
    const impact = await nationalLedger.applyUnionTreasurySpendImpact({ unionCode: code, amount, category,
      purpose, ref: `union-treasury-spend:${ref}` }).catch(error => {
        console.error(`[union-treasury] economic impact ${code}/${ref}:`, error?.message || error);
        return { members: 0, gdp: 0, invest: 0, error: error?.message || "ไม่สามารถกระจายผลทางเศรษฐกิจได้" };
      });
    await notifyMembers(code, { embeds: [new EmbedBuilder().setColor(COL.gold).setTitle(`แจ้งรายจ่ายกองกลาง · ${code}`)
      .setDescription(`**${SPEND_TYPES[category]}**\nรายจ่าย **−${usd(amount)} USD**\nโครงการ: ${purpose}\nยอดกองกลาง ${usd(r.before)} → **${usd(r.balance)}**\nรายการ #${r.id}\n\nหลักเกณฑ์สหภาพ: ${account.spending_rules || "ยังไม่ได้กำหนดเพิ่มเติม"}`).setFooter(foot())] });
    return sayEmbed(say, `เบิกเงินกองกลาง ${code} แล้ว`, `**−${usd(amount)} USD** · ${SPEND_TYPES[category]}\nโครงการ: ${purpose}\nยอดคงเหลือ ${usd(r.before)} → **${usd(r.balance)}**\nกระจายผลเศรษฐกิจสู่สมาชิก ${Number(impact.members) || 0} ประเทศ · รายการ #${r.id} · แจ้งสมาชิกแล้ว`, COL.gold);
  }

  if (sub === "grant") {
    const recipient = i.options.getUser("member"), amount = parseAmount(i.options.getNumber("amount")), purpose = i.options.getString("purpose");
    if (!amount) return say("จำนวนเงินต้องมากกว่า 0");
    const member = (await q("select country,member_code from union_members where union_code=? and user_id=? and status='active'", [code, recipient.id]))[0];
    if (!member || !member.member_code) return say("ผู้รับต้องเป็นสมาชิกที่ลงทะเบียนและมีรหัสสกุลเงินประเทศผูกไว้");
    const cur = (await q("select code,owner_id from currencies where code=? and coalesce(kind,'rp')='rp'", [member.member_code]))[0];
    if (!cur || String(cur.owner_id) !== String(recipient.id)) return say("ผู้รับไม่มีสิทธิ์รับเงินเข้าคลังประเทศที่ผูกไว้ หรือยังไม่มีสกุลเงินประเทศ");
    if (await rest.isCurrencyFrozen(member.member_code)) return say(`ประเทศ ${member.member_code} อยู่ในสถานะ (พัก) จึงรับเงินสนับสนุนจากสหภาพไม่ได้`);
    const ref = `union-grant:${code}:${randomUUID()}`;
    const deb = await addLedger({ code, kind: "grant", signed: -amount, sourceType: "expenditure", sourceName: "เงินสนับสนุนประเทศสมาชิก", purpose, counter: member.member_code, by: i.user.id, ref: `${ref}:out` });
    if (!deb.ok) return say(deb.why);
    const credit = await nationalLedger.postEntry({ code: member.member_code, kind: "transfer_in", signed: amount, category: "union", purpose: `เงินสนับสนุนจากสหภาพ ${code}: ${purpose}`, counter: code, by: i.user.id, source: "union", ref: `${ref}:in` });
    if (!credit.ok) {
      await addLedger({ code, kind: "refund", signed: amount, sourceType: "refund", sourceName: "คืนรายการสนับสนุนที่โอนไม่สำเร็จ", purpose: `ยกเลิกเงินสนับสนุน ${member.country}: ${credit.why}`, counter: member.member_code, by: "system", ref: `${ref}:refund` });
      return say(`โอนเข้าคลังประเทศไม่สำเร็จ ระบบคืนเงินเข้าคลังสหภาพแล้ว: ${credit.why}`);
    }
    await dm(recipient.id, { embeds: [new EmbedBuilder().setColor(COL.up).setTitle(`ได้รับเงินสนับสนุนจากสหภาพ ${code}`)
      .setDescription(`ประเทศ **${member.country}** ได้รับเงิน **${usd(amount)} USD** เข้าคลัง **${member.member_code}**\nวัตถุประสงค์: ${purpose}\nยอดคลังประเทศ ${usd(credit.before)} → **${usd(credit.balance)}**`).setFooter(foot())] });
    await notifyMembers(code, { embeds: [new EmbedBuilder().setColor(COL.gold).setTitle(`แจ้งเงินสนับสนุนประเทศสมาชิก · ${code}`)
      .setDescription(`**${member.country}** ได้รับเงินสนับสนุน **${usd(amount)} USD**\nวัตถุประสงค์: ${purpose}\nยอดคลังสหภาพคงเหลือ **${usd(deb.balance)}**`).setFooter(foot())] });
    return sayEmbed(say, `ส่งเงินสนับสนุนให้ ${member.country} แล้ว`, `หักคลังสหภาพ ${usd(deb.before)} → **${usd(deb.balance)}**\nเพิ่มคลังประเทศ ${member.member_code} ${usd(credit.before)} → **${usd(credit.balance)}**\nบันทึกทั้งสองบัญชีแล้ว`, COL.up);
  }
  return say("ไม่รู้จักคำสั่งย่อยของคลังสหภาพ");
}

export async function memberAdded(code, userId) {
  const account = await ensureAccount(code);
  if (!account.fee_enabled || !(Number(account.fee_amount) > 0)) return false;
  const member = (await q("select country from union_members where union_code=? and user_id=? and status='active'", [code, userId]))[0];
  if (!member) return false;
  await q("insert into union_treasury_members (union_code,user_id,fee_consent,fee_amount,consented_at,updated_at) values (?,?,0,?,null,datetime('now')) on conflict(union_code,user_id) do update set fee_consent=0,fee_amount=excluded.fee_amount,consented_at=null,updated_at=datetime('now')", [code, userId, Number(account.fee_amount)]);
  const u = await getUnion(code);
  await sendFeeConsent(u, [{ user_id: userId, country: member.country }], Number(account.fee_amount), Number(account.fee_revision || 0));
  return true;
}

export async function onButton(i, action, code) {
  if (!['feeaccept', 'feereject'].includes(action)) return false;
  await i.deferUpdate().catch(() => {});
  const [rawCode, rawRevision] = String(code || "").split(".");
  code = String(rawCode || "").toUpperCase();
  const revision = Number(rawRevision);
  const u = await getUnion(code);
  if (!u) return i.followUp({ content: "ไม่พบสหภาพนี้หรือสหภาพถูกยกเลิกแล้ว", flags: MessageFlags.Ephemeral }).catch(() => {});
  const member = (await q("select id,country from union_members where union_code=? and user_id=? and status='active'", [code, i.user.id]))[0];
  if (!member) return i.followUp({ content: "บัญชีนี้ไม่ได้เป็นสมาชิกปัจจุบันของสหภาพดังกล่าว", flags: MessageFlags.Ephemeral }).catch(() => {});
  const account = await ensureAccount(code);
  if (!account.fee_enabled || !(Number(account.fee_amount) > 0)) return i.followUp({ content: "ข้อเสนอค่าธรรมเนียมนี้ปิดไปแล้ว", flags: MessageFlags.Ephemeral }).catch(() => {});
  if (!Number.isInteger(revision) || revision !== Number(account.fee_revision || 0)) return i.followUp({ content: "ข้อเสนอค่าธรรมเนียมนี้ถูกปรับปรุงแล้ว กรุณาตรวจสอบข้อความเสนอฉบับล่าสุดก่อนตัดสินใจ", flags: MessageFlags.Ephemeral }).catch(() => {});
  if (action === "feeaccept") {
    await q("insert into union_treasury_members (union_code,user_id,fee_consent,fee_amount,consented_at,updated_at) values (?,?,1,?,datetime('now'),datetime('now')) on conflict(union_code,user_id) do update set fee_consent=1,fee_amount=excluded.fee_amount,consented_at=datetime('now'),updated_at=datetime('now')", [code, i.user.id, Number(account.fee_amount)]);
    await i.message.edit({ embeds: [new EmbedBuilder().setColor(COL.up).setTitle(`ยินยอมค่าธรรมเนียม · ${code}`)
      .setDescription(`บันทึกความยินยอมของ **${member.country}** แล้ว\nจำนวน **${usd(account.fee_amount)} USD ต่อปีอนิจิน**\nจะเริ่มเรียกเก็บเมื่อถึงรอบที่แจ้งไว้เท่านั้น`).setFooter(foot())], components: [] }).catch(() => {});
    return i.followUp({ content: `บันทึกความยินยอมค่าธรรมเนียมสหภาพ ${code} แล้ว`, flags: MessageFlags.Ephemeral }).catch(() => {});
  }
  await q("insert into union_treasury_members (union_code,user_id,fee_consent,fee_amount,consented_at,updated_at) values (?,?,0,?,null,datetime('now')) on conflict(union_code,user_id) do update set fee_consent=0,fee_amount=excluded.fee_amount,consented_at=null,updated_at=datetime('now')", [code, i.user.id, Number(account.fee_amount)]);
  await i.message.edit({ embeds: [new EmbedBuilder().setColor(COL.gold).setTitle(`ไม่ยินยอมค่าธรรมเนียม · ${code}`)
    .setDescription(`บันทึกแล้วว่า **${member.country}** ยังไม่ยินยอม จะไม่มีการหักเงินจากคลังประเทศของท่าน`).setFooter(foot())], components: [] }).catch(() => {});
  return i.followUp({ content: `บันทึกว่าไม่ยินยอมค่าธรรมเนียมสหภาพ ${code} แล้ว`, flags: MessageFlags.Ephemeral }).catch(() => {});
}

// เรียกทุก 1 นาที: ค่าธรรมเนียมจะถูกหักเพียงครั้งเดียวต่อปีอนิจิน และเฉพาะผู้ที่กดยินยอมไว้
export async function tickTreasury() {
  const due = await q("select * from union_treasury_accounts where fee_enabled=1 and fee_amount>0 and next_fee_at is not null and next_fee_at<=datetime('now') order by next_fee_at");
  const results = [];
  for (const account of due) {
    const code = account.union_code, period = account.next_fee_at;
    const members = await q(`select m.user_id,m.country,m.member_code,t.fee_consent,t.fee_amount
      from union_members m left join union_treasury_members t on t.union_code=m.union_code and t.user_id=m.user_id
      where m.union_code=? and m.status='active' order by m.id`, [code]);
    let collected = 0, unpaid = 0, skipped = 0;
    for (const member of members) {
      try {
        const prior = (await q("select status from union_treasury_fee_runs where union_code=? and user_id=? and period_key=?", [code, member.user_id, period]))[0];
        if (prior) continue;
        if (!member.fee_consent || Number(member.fee_amount) !== Number(account.fee_amount)) {
          await q("insert or ignore into union_treasury_fee_runs (union_code,user_id,period_key,amount,national_code,status,note) values (?,?,?,?,?,'skipped','ยังไม่ยินยอม')", [code, member.user_id, period, account.fee_amount, member.member_code || null]);
          skipped++; continue;
        }
        if (!member.member_code) {
          await q("insert or ignore into union_treasury_fee_runs (union_code,user_id,period_key,amount,national_code,status,note) values (?,?,?,?,?,'unpaid','ยังไม่ได้ผูกรหัสสกุลเงินประเทศ')", [code, member.user_id, period, account.fee_amount, null]);
          unpaid++; continue;
        }
        if (await rest.isCurrencyFrozen(member.member_code)) {
          await q("insert or ignore into union_treasury_fee_runs (union_code,user_id,period_key,amount,national_code,status,note) values (?,?,?,?,?,'skipped','ประเทศอยู่ในสถานะพัก จึงไม่เรียกเก็บย้อนหลัง')", [code, member.user_id, period, account.fee_amount, member.member_code]);
          skipped++; continue;
        }
        const cur = (await q("select owner_id from currencies where code=? and coalesce(kind,'rp')='rp'", [member.member_code]))[0];
        if (!cur || String(cur.owner_id) !== String(member.user_id)) {
          await q("insert or ignore into union_treasury_fee_runs (union_code,user_id,period_key,amount,national_code,status,note) values (?,?,?,?,?,'unpaid','ไม่พบเจ้าของคลังประเทศที่ตรงกับสมาชิก')", [code, member.user_id, period, account.fee_amount, member.member_code]);
          unpaid++; continue;
        }
        const ref = `union-fee:${code}:${member.user_id}:${period.replace(/[^0-9]/g, "")}`;
        const refundRef = `${ref}:refund`;
        const refundDone = (await q("select id from treasury_ledger where ref=?", [refundRef]))[0];
        if (refundDone) {
          await q("insert or ignore into union_treasury_fee_runs (union_code,user_id,period_key,amount,national_code,status,note) values (?,?,?,?,?,'unpaid','รายการหักถูกคืนเงินแล้ว')", [code, member.user_id, period, account.fee_amount, member.member_code]);
          unpaid++; continue;
        }
        const priorDebit = (await q("select id,signed,balance_after from treasury_ledger where ref=?", [ref]))[0];
        let debit;
        if (priorDebit) {
          debit = { ok: true, before: Number(priorDebit.balance_after) - Number(priorDebit.signed), balance: Number(priorDebit.balance_after), duplicate: true };
        } else {
          debit = await nationalLedger.postEntry({ code: member.member_code, kind: "transfer_out", signed: -Number(account.fee_amount), category: "union_fee", purpose: `ค่าธรรมเนียมสมาชิกสหภาพ ${code} รอบ ${period}`, counter: code, by: "system", source: "union", ref });
          if (!debit.ok && debit.dup) {
            const raced = (await q("select id,signed,balance_after from treasury_ledger where ref=?", [ref]))[0];
            if (raced) debit = { ok: true, before: Number(raced.balance_after) - Number(raced.signed), balance: Number(raced.balance_after), duplicate: true };
          }
        }
        if (!debit.ok) {
          await q("insert or ignore into union_treasury_fee_runs (union_code,user_id,period_key,amount,national_code,status,note) values (?,?,?,?,?,'unpaid',?)", [code, member.user_id, period, account.fee_amount, member.member_code, String(debit.why || "คลังประเทศมีเงินไม่พอ").slice(0,180)]);
          await dm(member.user_id, { content: `ยังเรียกเก็บค่าธรรมเนียมสหภาพ ${code} ไม่สำเร็จ เนื่องจาก ${debit.why || "คลังประเทศมีเงินไม่พอ"} จะไม่มีการสร้างหนี้แทน` }).catch(() => {});
          unpaid++; continue;
        }
        try {
          const entry = await addLedger({ code, kind: "fee", signed: Number(account.fee_amount), sourceType: "membership_fee", sourceName: "ค่าธรรมเนียมสมาชิกรายปี", purpose: `จัดเก็บจาก ${member.country} รอบ ${period}`, counter: member.member_code, by: "system", ref: `${ref}:in` });
          if (!entry.ok) throw new Error(entry.why);
          await q("insert or ignore into union_treasury_fee_runs (union_code,user_id,period_key,amount,national_code,status,note) values (?,?,?,?,?,'collected','เรียกเก็บสำเร็จ')", [code, member.user_id, period, account.fee_amount, member.member_code]);
          await dm(member.user_id, { embeds: [new EmbedBuilder().setColor(COL.up).setTitle(`เรียกเก็บค่าธรรมเนียมสหภาพ ${code} แล้ว`)
            .setDescription(`หักจากคลังประเทศ ${member.member_code} จำนวน **${usd(account.fee_amount)} USD**\nรอบ ${period}\nยอดคลังประเทศ ${usd(debit.before)} → **${usd(debit.balance)}**\nยอดคลังสหภาพ **${usd(entry.balance)}**`).setFooter(foot())] }).catch(() => {});
          collected++;
        } catch (error) {
          await nationalLedger.postEntry({ code: member.member_code, kind: "refund", signed: Number(account.fee_amount), category: "union_fee", purpose: `คืนค่าธรรมเนียมสหภาพ ${code} เนื่องจากลงบัญชีสหภาพไม่สำเร็จ`, counter: code, by: "system", source: "union", ref: refundRef, overdraft: true }).catch(() => {});
          await q("insert or ignore into union_treasury_fee_runs (union_code,user_id,period_key,amount,national_code,status,note) values (?,?,?,?,?,'unpaid',?)", [code, member.user_id, period, account.fee_amount, member.member_code, String(error.message || error).slice(0,180)]).catch(() => {});
          unpaid++;
        }
      } catch (error) {
        console.error(`[union-treasury] fee run ${code}/${member.user_id}:`, error?.stack || error);
        await q("insert or ignore into union_treasury_fee_runs (union_code,user_id,period_key,amount,national_code,status,note) values (?,?,?,?,?,'unpaid',?)", [code, member.user_id, period, account.fee_amount, member.member_code || null, `ผิดพลาดระหว่างประมวลผล: ${String(error?.message || error).slice(0,140)}`]).catch(() => {});
        unpaid++;
      }
    }
    const scheduledNext = Date.parse(String(period).replace(" ", "T") + "Z") + ANI.yearMs;
    const next = ts(scheduledNext > Date.now() ? scheduledNext : Date.now() + ANI.yearMs);
    await q("update union_treasury_accounts set next_fee_at=?,updated_at=datetime('now') where union_code=? and next_fee_at=?", [next, code, period]);
    const summary = `รอบค่าธรรมเนียม ${period}\nเรียกเก็บสำเร็จ ${collected} ประเทศ · ไม่สำเร็จ ${unpaid} ประเทศ · ไม่ยินยอม ${skipped} ประเทศ\nยอดค่าธรรมเนียมที่ตั้งไว้ ${usd(account.fee_amount)} ต่อประเทศ`;
    await notifyMembers(code, { embeds: [new EmbedBuilder().setColor(COL.blue).setTitle(`สรุปค่าธรรมเนียมสมาชิกรายปี · ${code}`).setDescription(summary).setFooter(foot())] });
    results.push({ code, collected, unpaid, skipped, next });
  }
  return results;
}

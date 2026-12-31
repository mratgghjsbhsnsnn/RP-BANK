// ตลาดการค้าโลก (/commerce) · v5.0
// ครอบคลุมต้นทาง–ปลายทาง: ผู้ผลิต/ผู้ขายประกาศสินค้า (รูป URL · สเปค · ราคา USD · จำนวน) → ผู้ซื้อเสนอซื้อ/เจรจา → ตกลงราคา → เซ็นสัญญาสองฝ่าย → ส่งมอบจริงเข้าเศรษฐกิจทั้งสองประเทศ
// ความลับ (secret=true): ไม่ประกาศลงช่อง auto channel ใดๆ · ความลับเท็จ: ประกาศปกติ
// เจรจาได้ 2 โหมด: direct (เจรจาเองผ่านข้อเสนอ/ข้อความ) · bot (บอทตัวกลางรับ-ส่งใน DM เสนอจุดกึ่งกลางอัตโนมัติ)
// กฎเหล็ก: ไม่ลบฟีเจอร์เดิม — โมดูลนี้เพิ่มทับระบบเดิมทั้งหมด
import { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } from "discord.js";
import { q, qBatch, sq, dm, sendPrivate, COL, foot, sgn, fmt, getMeta, setMeta, today } from "../core/lib.js";
import { queueAndExpireCommerceRecords, deliverCommerceExpiryNotices, settleTradeStockOnce, recoverExecutingDeals } from "./commerce-maintenance.js";
import { RULES } from "../features/rules.js";
import * as economy from "./economy.js";
import * as rest from "../core/rest.js";
import { isSigned } from "./contract.js";
import * as feed from "../features/feed.js";
import * as featc from "./featcontract.js";
import { dealActionSpecs, counterAcceptance } from "./deal-action-policy.js";

const RC = RULES.commerce;
const num = n => (Number.isFinite(n) ? Number(n).toPrecision(12) : "0");
const usd = n => `$${fmt(n)}`;

const CATS = [["เกษตรและอาหารสัตว์พืชผล", "agri"], ["พลังงานเชื้อเพลิง", "energy"], ["แร่โลหะและวัตถุดิบ", "mining"], ["เครื่องจักรและอุตสาหกรรม", "industrial"], ["เทคโนโลยีและดิจิทัล", "tech"], ["บริการ สัญญา และสิทธิ์", "service"], ["สินค้าทั่วไปและอื่นๆ", "other"]];
const CAT_TH = Object.fromEntries(CATS.map(([th, v]) => [v, th]));
const UNIT_TH = ["ชิ้น", "ตัน", "ลัง", "หน่วย", "เครื่อง", "สัญญา/หน่วยบริการ"];
const DEAL_TH = { proposed: "รอผู้ขายตอบรับ", counter: "กำลังเจรจาต่อรอง", agreed: "ตกลงราคาแล้ว รอเซ็นสัญญา", signed: "เซ็นสัญญาแล้ว รอส่งมอบ", executing: "กำลังบันทึกการส่งมอบ", executed: "ส่งมอบเสร็จสมบูรณ์", declined: "ปฏิเสธข้อเสนอ", cancelled: "ยกเลิกแล้ว", expired: "หมดอายุอัตโนมัติ" };
const MODE_TH = { direct: "เจรจาเอง (direct)", bot: "บอทตัวกลางเจรจา (bot)" };

// ================= ผู้ใช้และเกทสิทธิ์ =================
async function ownCountry(uid) {
  return (await q("select code,name,owner_id from currencies where owner_id=? and coalesce(kind,'rp')='rp' order by created_at limit 1", [uid]))[0] || null;
}
async function gate(i, say, { needEco = true } = {}) {
  if (!(await featc.isFeatSigned(i.user.id))) return { err: featc.gateText };
  if (!(await isSigned(i.user.id))) return { err: "ท่านยังไม่ได้ยอมรับสัญญาหลัก v4.0 ใช้ /terms เพื่อกดยอมรับก่อนใช้ตลาดการค้าโลก" };
  const c = await ownCountry(i.user.id);
  if (!c) return { err: "ท่านยังไม่มีประเทศ/สกุลเงิน RP ของตนเอง จึงไม่สามารถลงประกาศหรือทำดีลการค้าได้" };
  if (needEco) {
    const e = await economy.loadEco(c.code);
    if (!e) return { err: `${c.code} ยังไม่ได้ตั้งค่าเศรษฐกิจ ใช้ \`/economy setup\` ก่อนจึงจะค้าขายระหว่างประเทศและคำนวณมูลค่าจริงได้` };
    return { err: null, c, e };
  }
  return { err: null, c };
}

async function logTrade(kind, detail, { dealId = null, listingId = null, actorCode = null, actorId = null, amount = null } = {}) {
  await q("insert into trade_events (deal_id,listing_id,actor_code,actor_id,kind,detail,amount) values (?,?,?,?,?,?,?)", [dealId, listingId, actorCode, actorId, kind, detail, amount]);
}

// ================= ผังคำสั่ง =================
const catChoices = b => CATS.forEach(([th, v]) => b.addStringOption(o => o.setName("category").setDescription("หมวดหมู่สินค้า").addChoices({ name: th, value: v })));
export const commands = [
  new SlashCommandBuilder().setName("commerce").setDescription("ตลาดการค้าโลก: ประกาศสินค้า เสนอซื้อ เจรจา เซ็นสัญญา ส่งมอบ")
    .addSubcommand(s => s.setName("post").setDescription("ประกาศสินค้าขายในตลาดโลก (รูปเก็บเป็น URL)")
      .addStringOption(o => o.setName("title").setDescription("ชื่อสินค้า/บริการ").setRequired(true).setMaxLength(120))
      .addNumberOption(o => o.setName("price").setDescription("ราคาต่อหน่วย (USD)").setRequired(true).setMinValue(0.01).setMaxValue(RC.maxPrice))
      .addNumberOption(o => o.setName("qty").setDescription("จำนวนคงเหลือที่ขายได้").setRequired(true).setMinValue(0.01).setMaxValue(RC.maxQty))
      .addStringOption(o => o.setName("detail").setDescription("รายละเอียดสินค้า").setMaxLength(1000))
      .addStringOption(o => o.setName("spec").setDescription("สเปคสินค้า (รายการคุณสมบัติ)").setMaxLength(1500))
      .addStringOption(o => o.setName("image_url").setDescription("ลิงก์รูปภาพสินค้า (https://...)").setMaxLength(300))
      .addStringOption(o => o.setName("unit").setDescription("หน่วยนับ").addChoices(...UNIT_TH.map(u => ({ name: u, value: u }))))
      .addStringOption(o => o.setName("category").setDescription("หมวดหมู่สินค้า").addChoices(...CATS.map(([th, v]) => ({ name: th, value: v }))))
      .addBooleanOption(o => o.setName("secret").setDescription("ลับจริง = ไม่ประกาศลงช่องอัตโนมัติทุกช่อง (ค่าเริ่มต้นเท็จ = ประกาศปกติ)"))
      .addBooleanOption(o => o.setName("promo").setDescription("ทำเครื่องหมายโปรโมชั่น (แสดงในช่องโปรโมชั่น ถ้าไม่ลับ)")))
    .addSubcommand(s => s.setName("list").setDescription("ดูรายการสินค้าที่เปิดขาย (รายการลับจะไม่ปรากฏ)")
      .addStringOption(o => o.setName("category").setDescription("กรองหมวดหมู่").addChoices(...CATS.map(([th, v]) => ({ name: th, value: v }))))
      .addStringOption(o => o.setName("search").setDescription("ค้นหาชื่อ/สเปค").setMaxLength(80))
      .addIntegerOption(o => o.setName("page").setDescription("หน้าที่").setMinValue(1)))
    .addSubcommand(s => s.setName("view").setDescription("ดูรายละเอียดสินค้าและเสนอซื้อ").addIntegerOption(o => o.setName("id").setDescription("รหัสรายการสินค้า").setRequired(true)))
    .addSubcommand(s => s.setName("mine").setDescription("รายการสินค้าของท่านพร้อมสถานะ"))
    .addSubcommand(s => s.setName("close").setDescription("หยุดขายชั่วคราว (ปิดประกาศ)").addIntegerOption(o => o.setName("id").setDescription("รหัสรายการสินค้า").setRequired(true)))
    .addSubcommand(s => s.setName("open").setDescription("เปิดขายรายการที่หยุดไว้").addIntegerOption(o => o.setName("id").setDescription("รหัสรายการสินค้า").setRequired(true)))
    .addSubcommand(s => s.setName("edit").setDescription("แก้ไขราคา จำนวน รายละเอียด หรือรูปสินค้า").addIntegerOption(o => o.setName("id").setDescription("รหัสรายการสินค้า").setRequired(true)
      ).addNumberOption(o => o.setName("price").setDescription("ราคาต่อหน่วยใหม่").setMinValue(0.01)).addNumberOption(o => o.setName("qty").setDescription("จำนวนใหม่").setMinValue(0.01))
      .addStringOption(o => o.setName("detail").setDescription("รายละเอียดสินค้าใหม่").setMaxLength(1000)).addStringOption(o => o.setName("spec").setDescription("สเปคสินค้าใหม่").setMaxLength(1500))
      .addStringOption(o => o.setName("image_url").setDescription("ลิงก์รูปสินค้าใหม่").setMaxLength(300))
      .addBooleanOption(o => o.setName("secret").setDescription("สลับสถานะความลับใหม่")))
    .addSubcommand(s => s.setName("remove").setDescription("ลบรายการประกาศของท่าน").addIntegerOption(o => o.setName("id").setDescription("รหัสรายการสินค้า").setRequired(true)))
    .addSubcommand(s => s.setName("offer").setDescription("เสนอซื้อสินค้า เลือกโหมดเจรจาได้").addIntegerOption(o => o.setName("id").setDescription("รหัสสินค้า").setRequired(true))
      .addNumberOption(o => o.setName("qty").setDescription("จำนวนที่ต้องการ").setRequired(true).setMinValue(0.01).setMaxValue(RC.maxQty))
      .addNumberOption(o => o.setName("price").setDescription("ราคาต่อหน่วยที่เสนอ (เว้นว่าง = ราคาประกาศ)").setMinValue(0.01).setMaxValue(RC.maxPrice))
      .addStringOption(o => o.setName("mode").setDescription("โหมดการเจรจา").addChoices({ name: "เจรจาเอง (direct)", value: "direct" }, { name: "บอทตัวกลาง (bot)", value: "bot" }))
      .addStringOption(o => o.setName("message").setDescription("ข้อความ/เงื่อนไขแรกถึงผู้ขาย").setMaxLength(600)))
    .addSubcommand(s => s.setName("deals").setDescription("ดีลการค้าทั้งหมดของท่าน"))
    .addSubcommand(s => s.setName("deal").setDescription("ดูสถานะดีลและบันทึกการเจรจา").addIntegerOption(o => o.setName("id").setDescription("รหัสดีล").setRequired(true)))
    .addSubcommand(s => s.setName("counter").setDescription("เสนอราคา/จำนวนใหม่ในการเจรจา").addIntegerOption(o => o.setName("id").setDescription("รหัสดีล").setRequired(true))
      .addNumberOption(o => o.setName("price").setDescription("ราคาเสนอต่อหน่วย").setRequired(true).setMinValue(0.01).setMaxValue(RC.maxPrice))
      .addNumberOption(o => o.setName("qty").setDescription("จำนวนใหม่").setMinValue(0.01).setMaxValue(RC.maxQty)).addStringOption(o => o.setName("message").setDescription("ข้อความถึงคู่สัญญา").setMaxLength(600)))
    .addSubcommand(s => s.setName("note").setDescription("บันทึกข้อความ/เงื่อนไขในดีล (ส่งถึงคู่สัญญา)").addIntegerOption(o => o.setName("id").setDescription("รหัสดีล").setRequired(true)).addStringOption(o => o.setName("message").setDescription("ข้อความถึงคู่สัญญา").setRequired(true).setMaxLength(800)))
    .addSubcommand(s => s.setName("sign").setDescription("เซ็นสัญญาการค้าของท่านในดีลที่ตกลงราคาแล้ว").addIntegerOption(o => o.setName("id").setDescription("รหัสดีล").setRequired(true)))
    .addSubcommand(s => s.setName("execute").setDescription("ผู้ขายส่งมอบสินค้าและรับเงิน (ระบบบันทึกเศรษฐกิจทันที)").addIntegerOption(o => o.setName("id").setDescription("รหัสดีล").setRequired(true)))
    .addSubcommand(s => s.setName("cancel").setDescription("ยกเลิกดีลก่อนส่งมอบ").addIntegerOption(o => o.setName("id").setDescription("รหัสดีล").setRequired(true)))
    .addSubcommand(s => s.setName("stats").setDescription("ภาพรวมตลาดการค้าโลกเชื่อมเศรษฐกิจ"))
];

// ================= อิมเบด =================
function listingEmbed(r, { viewer = null, buttons = false } = {}) {
  const remain = Math.max(0, r.qty - (r.qty_sold || 0));
  const e = new EmbedBuilder().setColor(r.secret ? COL.gold : COL.blue).setTitle(`สินค้า #${r.id} · ${r.title}`)
    .addFields(
      { name: "ผู้ขาย / ประเทศ", value: `${r.seller_code}${r.secret ? " · 🔒 ลับ" : ""}`, inline: true },
      { name: "ราคา", value: `**${usd(r.price)}** / ${r.unit}`, inline: true },
      { name: "จำนวนคงเหลือ", value: `${fmt(remain)} ${r.unit} (ขายแล้ว ${fmt(r.qty_sold || 0)})`, inline: true },
      { name: "หมวดหมู่", value: CAT_TH[r.category] || r.category, inline: true },
    );
  if (r.spec) e.addFields({ name: "สเปคสินค้า", value: r.spec.slice(0, 1000) });
  if (r.detail) e.addFields({ name: "รายละเอียด", value: r.detail.slice(0, 1200) });
  if (r.image_url && /^https?:\/\//i.test(r.image_url)) e.setImage(r.image_url);
  e.setFooter({ text: `ตลาดการค้าโลก · #${r.id} · ${r.secret ? "รายการลับ — ไม่ประกาศช่องอัตโนมัติ" : "เปิดเผย — ประกาศช่องอัตโนมัติ"}` }).setTimestamp();
  const notExpired = !r.expires_at || Date.parse(String(r.expires_at).replace(" ", "T") + "Z") > Date.now();
  if (buttons && viewer && viewer.id !== r.seller_id && r.status === "active" && notExpired && remain > 0) {
    e.setDescription(`เสนอซื้อด้วย \`/commerce offer id:${r.id}\` เลือกโหมดเจรจาได้ (direct/bot) หรือกดปุ่มด้านล่าง`);
  }
  return e;
}
const rows = components => new ActionRowBuilder().addComponents(...components);
function dealButtons(d, viewerId) {
  const styles = { primary: ButtonStyle.Primary, secondary: ButtonStyle.Secondary, success: ButtonStyle.Success, danger: ButtonStyle.Danger };
  const buttons = dealActionSpecs(d, viewerId).map(spec => {
    const b = new ButtonBuilder()
      .setCustomId(`cm:${spec.id}:${d.id}`)
      .setLabel(spec.label)
      .setStyle(styles[spec.style] ?? ButtonStyle.Secondary)
      .setDisabled(Boolean(spec.disabled));
    if (spec.emoji) b.setEmoji(spec.emoji);
    return b;
  });
  return buttons.length ? [rows(buttons)] : [];
}
function dealEmbed(d, chat = []) {
  const e = new EmbedBuilder().setColor(COL.blue).setTitle(`ดีล #${d.id} · ${DEAL_TH[d.status] || d.status}`)
    .addFields(
      { name: "ผู้ซื้อ", value: `${d.buyer_code}`, inline: true },
      { name: "ผู้ขาย", value: `${d.seller_code}`, inline: true },
      { name: "โหมดเจรจา", value: MODE_TH[d.mode] || d.mode, inline: true },
      { name: "จำนวน", value: `${fmt(d.qty)}`, inline: true },
      { name: "ราคาต่อหน่วย", value: usd(d.unit_price), inline: true },
      { name: "มูลค่ารวม", value: `**${usd(d.total_usd)}**`, inline: true },
      { name: "ความลับ", value: d.secret ? "🔒 ลับ — ไม่ประกาศทุกช่อง" : "เปิดเผย", inline: true },
    ).setFooter({ text: `ดีล #${d.id} · ${d.mode === "bot" ? "บอทกลางบันทึกข้อเสนอทุกฝั่ง" : "เจรจาเอง"}` }).setTimestamp();
  if (["agreed", "signed", "executed"].includes(d.status)) {
    e.addFields({ name: "ลายเซ็นสัญญา", value: `ผู้ซื้อ: ${d.buyer_signed ? "✅ ลงนามแล้ว" : "⌛ รอลงนาม"} · ผู้ขาย: ${d.seller_signed ? "✅ ลงนามแล้ว" : "⌛ รอลงนาม"}` });
  }
  if (d.terms) e.addFields({ name: "เงื่อนไข/หมายเหตุ", value: d.terms.slice(0, 900) });
  const notes = chat.slice(-8).map(c => `${c.party === "bot" ? "🤖 บอทกลาง" : c.party === "buyer" ? "🧑💼 ผู้ซื้อ" : "🏭 ผู้ขาย"}: ${c.message}`).join("\n");
  if (notes) e.addFields({ name: "บันทึกการเจรจาล่าสุด", value: notes.slice(0, 1800) });
  return e;
}

// ================= คำสั่งย่อย =================
async function post(i, say) {
  const g = await gate(i, say); if (g.err) return say(g.err);
  const active = (await q("select count(*) n from trade_listings where seller_id=? and status in ('active','closed')", [i.user.id]))[0].n;
  if (active >= RC.maxOpenListings) return say(`ท่านมีรายการเปิด/พักแล้ว ${active} รายการ (เพดาน ${RC.maxOpenListings}) ปิดหรือลบรายการเดิมก่อน`);
  const price = i.options.getNumber("price"), qty = i.options.getNumber("qty");
  if (!Number.isFinite(price) || price < 0.01 || price > RC.maxPrice) return say(`ราคาต้องอยู่ระหว่าง 0.01 ถึง ${fmt(RC.maxPrice)} USD`);
  if (!Number.isFinite(qty) || qty < 0.01 || qty > RC.maxQty) return say(`จำนวนต้องอยู่ระหว่าง 0.01 ถึง ${fmt(RC.maxQty)}`);
  const url = (i.options.getString("image_url") || "").trim();
  if (url && !/^https?:\/\//i.test(url)) return say("ลิงก์รูปภาพต้องขึ้นต้นด้วย http:// หรือ https:// (วางลิงก์ตรงของรูปที่ต้องการแสดงได้)");
  const secret = i.options.getBoolean("secret") ? 1 : 0, promo = i.options.getBoolean("promo") ? 1 : 0;
  const spec = i.options.getString("spec"), detail = i.options.getString("detail");
  const ins = await q(`insert into trade_listings (seller_code,seller_id,title,detail,spec,image_url,category,unit,price,qty,secret,promo,status,expires_at,created_at) values (?,?,?,?,?,?,?,?,?,?,?,?,'active',datetime('now','+${RC.listDays} days'),datetime('now'))`,
    [g.c.code, i.user.id, i.options.getString("title"), detail, spec, url, i.options.getString("category") || "other", i.options.getString("unit") || "ชิ้น", price, qty, secret, promo]);
  const id = ins.meta?.last_row_id || (await q("select max(id) id from trade_listings where seller_id=?", [i.user.id]))[0].id;
  const r = (await q("select * from trade_listings where id=?", [id]))[0];
  await logTrade("listing_post", `ประกาศสินค้า #${id} ${r.title}`, { listingId: id, actorCode: g.c.code, actorId: i.user.id, amount: price * qty });
  // ประกาศลงช่องอัตโนมัติเฉพาะรายการไม่ลับ
  if (!secret) {
    await feed.post("commerce", { embeds: [listingEmbed(r)] });
    if (promo) await feed.post("promo", { embeds: [new EmbedBuilder().setColor(COL.gold).setTitle("โปรโมชั่นการค้าโลก").setDescription(`รายการ #${r.id} **${r.title}** · ${usd(r.price)}/${r.unit} · เหลือ ${fmt(r.qty - (r.qty_sold || 0))} ${r.unit}`).addFields({ name: "ผู้ขาย", value: r.seller_code }).setFooter({ text: "ใช้ /commerce view ดูรายละเอียดและเสนอซื้อ" }).setTimestamp()] });
  }
  return say({ embeds: [listingEmbed(r, { buttons: false })], content: `ประกาศสินค้าแล้ว #${id} ${secret ? "· 🔒 รายการลับ จะไม่ถูกประกาศในช่องอัตโนมัติ" : "· เปิดเผย แจ้งลงช่องตลาดการค้าโลกแล้ว"}` });
}

async function listCmd(i, say) {
  if (!(await featc.isFeatSigned(i.user.id))) return say(featc.gateText);
  const cat = i.options.getString("category"), kw = (i.options.getString("search") || "").trim();
  const page = Math.max(1, i.options.getInteger("page") || 1), per = 6;
  const where = ["status='active'", "secret=0", "(expires_at is null or expires_at>datetime('now'))", "qty>coalesce(qty_sold,0)"];
  const args = [];
  if (cat) { where.push("category=?"); args.push(cat); }
  if (kw) { where.push("(title like ? or spec like ? or detail like ?)"); args.push(`%${kw}%`, `%${kw}%`, `%${kw}%`); }
  const total = (await q(`select count(*) n from trade_listings where ${where.join(" and ")}`, args))[0].n;
  const rowsL = await q(`select * from trade_listings where ${where.join(" and ")} order by promo desc, id desc limit ? offset ?`, [...args, per, (page - 1) * per]);
  if (!rowsL.length) return say("ไม่มีสินค้าที่เปิดขายในตลาดโลกขณะนี้ (รายการลับจะไม่แสดงที่นี่)");
  const e = new EmbedBuilder().setColor(COL.blue).setTitle("ตลาดการค้าโลก · สินค้าเปิดขาย")
    .setDescription(rowsL.map(r => `**#${r.id}** ${r.title} · ${usd(r.price)}/${r.unit} · คงเหลือ ${fmt(r.qty - (r.qty_sold || 0))} ${r.unit} · ${CAT_TH[r.category] || ""}\n└ ผู้ขาย ${r.seller_code} · \`/commerce view id:${r.id}\``).join("\n").slice(0, 3500))
    .setFooter({ text: `หน้า ${page} · ทั้งหมด ${total} รายการ (ลับไม่แสดง) · ดูละเอียดแล้วเสนอซื้อด้วย /commerce offer` });
  return say({ embeds: [e] });
}

async function view(i, say) {
  if (!(await featc.isFeatSigned(i.user.id))) return say(featc.gateText);
  const id = i.options.getInteger("id");
  const r = (await q("select * from trade_listings where id=?", [id]))[0];
  if (!r) return say("ไม่พบรายการสินค้านี้");
  if (r.status === "active" && r.expires_at && Date.parse(String(r.expires_at).replace(" ", "T") + "Z") <= Date.now()) {
    if (r.seller_id === i.user.id) return say("ประกาศนี้หมดอายุแล้ว ใช้ /commerce open เพื่อเปิดขายใหม่");
    return say("ประกาศนี้หมดอายุแล้ว จึงไม่สามารถเสนอซื้อได้");
  }
  if (r.secret && r.seller_id !== i.user.id) return say("รายการนี้เป็นความลับทางการค้าและไม่เปิดเผยต่อสาธารณะ (เจ้าของประกาศต่อคู่ค้าโดยตรงเท่านั้น)");
  const mine = r.seller_id === i.user.id;
  const comps = [];
  if (!mine && r.status === "active") comps.push(rows(new ButtonBuilder().setCustomId(`cm:od:${r.id}`).setLabel("เสนอซื้อ (เจรจาเอง)").setStyle(ButtonStyle.Success).setEmoji("💱"),
    new ButtonBuilder().setCustomId(`cm:ob:${r.id}`).setLabel("ให้บอทกลางเจรจา").setStyle(ButtonStyle.Primary).setEmoji("🤖")));
  return say({ embeds: [listingEmbed(r, { viewer: i.user, buttons: !mine })], components: comps });
}

async function mine(i, say) {
  const g = await gate(i, say, { needEco: false }); if (g.err) return say(g.err);
  const rs = await q("select * from trade_listings where seller_id=? order by id desc limit 20", [i.user.id]);
  if (!rs.length) return say("ท่านยังไม่มีรายการสินค้า ใช้ /commerce post เพื่อประกาศขายในตลาดโลก");
  const e = new EmbedBuilder().setColor(COL.blue).setTitle(`รายการของท่าน · ${g.c.code}`)
    .setDescription(rs.map(r => `**#${r.id}** ${r.title} [${r.status}]${r.secret ? " 🔒ลับ" : ""} · ${usd(r.price)}/${r.unit} · เหลือ ${fmt(r.qty - (r.qty_sold || 0))}/${fmt(r.qty)} ${r.unit}\n└ ปิดขาย: \`/commerce close id:${r.id}\` · เปิดขาย: \`/commerce open id:${r.id}\` · แก้ไข: \`/commerce edit id:${r.id}\``).join("\n").slice(0, 3600))
    .setFooter({ text: "รายการลับจะไม่ถูกประกาศลงช่องอัตโนมัติแม้ในสถานะเปิดขาย" });
  return say({ embeds: [e] });
}

async function setStatus(i, say, status) {
  const g = await gate(i, say, { needEco: false }); if (g.err) return say(g.err);
  const id = i.options.getInteger("id");
  const r = (await q("select * from trade_listings where id=? and seller_id=?", [id, i.user.id]))[0];
  if (!r) return say("ไม่พบรายการของท่านด้วยรหัสนี้");
  // A listing can pass its expiry time before the 10-minute worker runs.
  if (r.status === "active" && r.expires_at && Date.parse(String(r.expires_at).replace(" ", "T") + "Z") <= Date.now()) {
    const expired = await q("update trade_listings set status='expired',updated_at=datetime('now') where id=? and status='active' and expires_at<=datetime('now') returning id", [id]);
    if (expired.length) r.status = "expired";
  }

  if (status === "active") {
    if (["sold", "removed"].includes(r.status)) return say(r.status === "sold" ? "รายการนี้ขายหมดแล้ว ไม่สามารถเปิดซ้ำได้ · ใช้ /commerce post เพื่อประกาศสินค้าใหม่" : "รายการนี้ถูกลบแล้ว ไม่สามารถเปิดซ้ำได้ · ใช้ /commerce post เพื่อประกาศใหม่");
    if (!["closed", "expired"].includes(r.status)) return say(r.status === "active" ? "รายการนี้เปิดขายอยู่แล้ว" : "สถานะ " + r.status + " ไม่สามารถเปิดขายได้");
    const changed = await q("update trade_listings set status='active',expires_at=datetime('now',?),updated_at=datetime('now') where id=? and seller_id=? and status in ('closed','expired') and coalesce(qty_sold,0)<qty and qty-coalesce(qty_sold,0)>(select coalesce(sum(qty),0) from trade_deals where listing_id=trade_listings.id and status in ('proposed','counter','agreed','signed','executing')) returning id", ["+" + RC.listDays + " days", id, String(i.user.id)]);
    if (!changed.length) return say("เปิดขายไม่สำเร็จ เพราะสถานะหรือจำนวนสินค้าถูกเปลี่ยนระหว่างดำเนินการ หรือไม่มีสต็อกที่จัดสรรได้");
    await q("update commerce_expiry_notices set status='cancelled',locked_at=null,updated_at=datetime('now') where entity_type='listing' and entity_id=? and status in ('pending','sending')", [id]).catch(() => {});
    await logTrade("listing_active", "#" + id + " เปลี่ยนสถานะเป็น active", { listingId: id, actorCode: g.c.code, actorId: i.user.id });
    const renewed = (await q("select * from trade_listings where id=?", [id]))[0];
    if (renewed && !renewed.secret) await feed.post("commerce", { embeds: [listingEmbed(renewed)] });
    return say("รายการ #" + id + " กลับมาเปิดขายแล้ว · ต่ออายุประกาศอีก " + RC.listDays + " วัน");
  }

  if (status !== "closed") return say("สถานะรายการไม่ถูกต้อง");
  const changed = await q("update trade_listings set status='closed',updated_at=datetime('now') where id=? and seller_id=? and status='active' returning id", [id, String(i.user.id)]);
  if (!changed.length) return say("รายการนี้ไม่ได้อยู่ในสถานะเปิดขายแล้ว จึงไม่ต้องหยุดขายซ้ำ");
  await logTrade("listing_closed", "#" + id + " เปลี่ยนสถานะเป็น closed", { listingId: id, actorCode: g.c.code, actorId: i.user.id });
  return say("รายการ #" + id + " หยุดขายชั่วคราวแล้ว");
}async function edit(i, say) {
  const g = await gate(i, say, { needEco: false }); if (g.err) return say(g.err);
  const id = i.options.getInteger("id");
  const r = (await q("select * from trade_listings where id=? and seller_id=?", [id, i.user.id]))[0];
  if (!r) return say("ไม่พบรายการของท่านด้วยรหัสนี้");
  if (["sold", "removed"].includes(r.status)) return say("รายการที่ขายหมดหรือลบแล้วแก้ไขไม่ได้");
  const sets = [], args = [];
  const newQty = i.options.getNumber("qty");
  const newImage = i.options.getString("image_url");
  if (newQty != null && (!Number.isFinite(newQty) || newQty < 0.01 || newQty > RC.maxQty)) return say(`จำนวนต้องอยู่ระหว่าง 0.01 ถึง ${fmt(RC.maxQty)}`);
  if (newImage != null && newImage.trim() && !/^https?:\/\//i.test(newImage.trim())) return say("ลิงก์รูปภาพต้องขึ้นต้นด้วย http:// หรือ https://");
  if (i.options.getNumber("price") != null && (!Number.isFinite(i.options.getNumber("price")) || i.options.getNumber("price") < 0.01 || i.options.getNumber("price") > RC.maxPrice)) return say(`ราคาต้องอยู่ระหว่าง 0.01 ถึง ${fmt(RC.maxPrice)} USD`);
  if (newQty != null) {
    const reserved = Number((await q("select coalesce(sum(qty),0) n from trade_deals where listing_id=? and status in ('proposed','counter','agreed','signed','executing')", [id]))[0]?.n || 0);
    const minimum = Number(r.qty_sold || 0) + reserved;
    if (newQty < minimum) return say(`ลดจำนวนต่ำกว่า ${fmt(minimum)} ${r.unit} ไม่ได้ เพราะเป็นจำนวนที่ขายแล้วหรือถูกจองไว้ในดีลค้าง`);
  }
  for (const [k, v] of [["price", i.options.getNumber("price")], ["qty", newQty], ["detail", i.options.getString("detail")], ["spec", i.options.getString("spec")], ["image_url", i.options.getString("image_url")]]) {
    if (v != null) { sets.push(`${k}=?`); args.push(v); }
  }
  const sec = i.options.getBoolean("secret");
  if (sec != null) { sets.push("secret=?"); args.push(sec ? 1 : 0); }
  if (!sets.length) return say("ไม่มีค่าที่จะแก้ไข (ระบุ price/qty/detail/spec/image_url/secret อย่างน้อยหนึ่งอย่าง)");
  args.push(id);
  await q(`update trade_listings set ${sets.join(",")}, updated_at=datetime('now') where id=?`, args);
  const nr = (await q("select * from trade_listings where id=?", [id]))[0];
  await logTrade("listing_edit", `แก้ไขรายการ #${id}`, { listingId: id, actorCode: g.c.code, actorId: i.user.id });
  return say({ embeds: [listingEmbed(nr)] });
}

async function remove(i, say) {
  const g = await gate(i, say, { needEco: false }); if (g.err) return say(g.err);
  const id = i.options.getInteger("id");
  const r = (await q("select * from trade_listings where id=? and seller_id=?", [id, i.user.id]))[0];
  if (!r) return say("ไม่พบรายการของท่านด้วยรหัสนี้");
  const locked = await q("select 1 x from trade_deals where listing_id=? and status in ('signed','executing','executed') limit 1", [id]);
  if (locked.length) return say("รายการนี้มีสัญญาที่เซ็น/ส่งมอบแล้ว จึงลบไม่ได้ (บันทึกการค้าต้องคงไว้)");
  await q("update trade_listings set status='removed', updated_at=datetime('now') where id=?", [id]);
  await logTrade("listing_remove", `ลบรายการ #${id}`, { listingId: id, actorCode: g.c.code, actorId: i.user.id });
  return say(`ลบรายการ #${id} แล้ว (ระเบียนยังอยู่ในบันทึกการค้าเพื่อตรวจสอบ) หากมีดีลค้างอยู่จะยังปิดได้ตามปกติ`);
}

// ================= ดีลและการเจรจา =================
async function makeDeal(i, say, { mode, qtyOverride = null, priceOverride = null, note = null, listingId = null, requirePublic = false } = {}) {
  const g = await gate(i, say); if (g.err) return say(g.err);
  const id = listingId ?? i.options.getInteger("id");
  const l = (await q("select * from trade_listings where id=? and status='active' and (?=0 or secret=0) and (expires_at is null or expires_at>datetime('now')) and qty>coalesce(qty_sold,0)", [id, requirePublic ? 1 : 0]))[0];
  if (!l) return say("ไม่พบรายการที่เปิดขายด้วยรหัสนี้");
  if (await rest.isCurrencyFrozen(l.seller_code) || await rest.isCurrencyFrozen(g.c.code)) return say("ประเทศผู้ซื้อหรือผู้ขายอยู่ในสถานะ (พัก) จึงเปิดดีลใหม่ไม่ได้");
  if (l.seller_id === i.user.id) return say("ไม่สามารถเสนอซื้อสินค้าของตนเองได้");
  // รายการลับ: ไม่ขึ้นในตลาดสาธารณะ แต่ผู้ขายเชิญคู่ค้าเฉพาะเจาะจงผ่าน /commerce offer รหัสรายการได้ (ทุกขั้นตอนไม่ลงฟีด)
  const block = await featc.pairFeatBlock(l.seller_code, g.c.code);
  if (block) return say(block);
  const qty = qtyOverride ?? i.options.getNumber("qty");
  if (!Number.isFinite(qty) || qty < 0.01 || qty > RC.maxQty) return say(`จำนวนต้องอยู่ระหว่าง 0.01 ถึง ${fmt(RC.maxQty)}`);
  const reserved = Number((await q("select coalesce(sum(qty),0) n from trade_deals where listing_id=? and status in ('proposed','counter','agreed','signed','executing')", [l.id]))[0]?.n || 0);
  const remain = Math.max(0, Number(l.qty || 0) - Number(l.qty_sold || 0) - reserved);
  if (qty > remain) return say(`สินค้าที่จัดสรรได้เหลือ ${fmt(remain)} ${l.unit} เท่านั้น (หักจำนวนที่ถูกจองในดีลค้างแล้ว)`);
  const unitPrice = priceOverride ?? i.options.getNumber("price") ?? l.price;
  if (!Number.isFinite(unitPrice) || unitPrice < 0.01 || unitPrice > RC.maxPrice) return say(`ราคาต่อหน่วยต้องอยู่ระหว่าง 0.01 ถึง ${fmt(RC.maxPrice)} USD`);
  const total = qty * unitPrice;
  const buyerEco = g.e;
  const committed = Number((await q("select coalesce(sum(total_usd),0) n from trade_deals where buyer_id=? and status in ('proposed','counter','agreed','signed','executing')", [i.user.id]))[0]?.n || 0);
  if (buyerEco.cash < committed + total) return say(`เงินคงคลังของ ${g.c.code} มี ${usd(buyerEco.cash)} · มีภาระจากดีลค้าง ${usd(committed)} · ข้อเสนอใหม่นี้ต้องใช้ ${usd(total)} จึงยังไม่พอ`);
  const openDeals = (await q("select count(*) n from trade_deals where buyer_id=? and status in ('proposed','counter','agreed','signed','executing')", [i.user.id]))[0].n;
  if (openDeals >= RC.maxOpenDeals) return say(`ท่านมีดีลค้าง ${openDeals} รายการ (เพดาน ${RC.maxOpenDeals}) ปิดดีลเดิมก่อน`);
  const ins = await q(`insert into trade_deals (listing_id,buyer_code,buyer_id,seller_code,seller_id,qty,unit_price,total_usd,mode,secret,status,terms,buyer_ok,seller_ok,expires_at,created_at) values (?,?,?,?,?,?,?,?,?,?,?,?,1,0,datetime('now','+${RC.offerHours} hours'),datetime('now'))`,
    [l.id, g.c.code, i.user.id, l.seller_code, l.seller_id, qty, unitPrice, total, mode || "direct", l.secret, "proposed", note]);
  const dealId = ins.meta?.last_row_id || (await q("select max(id) id from trade_deals where buyer_id=?", [i.user.id]))[0].id;
  await q("insert into trade_chat (deal_id,party,via,message,price,qty) values (?,?,?,?,?,?)", [dealId, "buyer", mode || "direct", note || `เสนอซื้อ ${fmt(qty)} ${l.unit} ที่ ${usd(unitPrice)}/หน่วย รวม ${usd(total)}`, unitPrice, qty]);
  await logTrade("deal_offer", `ดีล #${dealId} เสนอซื้อ #${l.id} · ${MODE_TH[mode || "direct"]}`, { dealId, listingId: l.id, actorCode: g.c.code, actorId: i.user.id, amount: total });
  const d = (await q("select * from trade_deals where id=?", [dealId]))[0];
  const chat = await q("select * from trade_chat where deal_id=? order by id", [dealId]);
  const delivered = await sendPrivate(l.seller_id, {
    content: `มีข้อเสนอซื้อสินค้าจาก **${g.c.code}** สู่สินค้า #${l.id} (${l.title})`,
    embeds: [dealEmbed(d, chat)], components: dealButtons(d, l.seller_id),
  }, true);
  return say({ embeds: [dealEmbed(d, chat)], components: dealButtons(d, i.user.id), content: `เสนอซื้อดีล #${dealId} แล้ว (${MODE_TH[mode || "direct"]}) · ${delivered.ok ? (delivered.via === "inbox" ? "ส่งไปยังกล่องส่วนตัวในเซิร์ฟเวอร์ของผู้ขายแล้ว" : "แจ้งผู้ขายแล้ว") : "⚠️ บันทึกดีลแล้ว แต่แจ้งผู้ขายไม่สำเร็จ กรุณาแจ้งผู้ขายให้เปิด /commerce deals"} · ดูสถานะด้วย /commerce deal id:${dealId}` });
}

async function deals(i, say) {
  const g = await gate(i, say, { needEco: false }); if (g.err) return say(g.err);
  const rs = await q("select * from trade_deals where buyer_id=? or seller_id=? order by id desc limit 25", [i.user.id, i.user.id]);
  if (!rs.length) return say("ท่านยังไม่มีดีลการค้า ใช้ /commerce list เพื่อดูสินค้าและเสนอซื้อ");
  const e = new EmbedBuilder().setColor(COL.blue).setTitle("ดีลการค้าของท่าน")
    .setDescription(rs.map(d => `**#${d.id}** ${d.buyer_code} → ${d.seller_code} · ${usd(d.total_usd)} · ${DEAL_TH[d.status]} · ${d.mode === "bot" ? "🤖" : "🤝"}${d.secret ? " 🔒" : ""}\n└ /commerce deal id:${d.id}`).join("\n").slice(0, 3600));
  return say({ embeds: [e] });
}

async function dealView(i, say) {
  const g = await gate(i, say, { needEco: false }); if (g.err) return say(g.err);
  const id = i.options.getInteger("id");
  const d = (await q("select * from trade_deals where id=? and (buyer_id=? or seller_id=?)", [id, i.user.id, i.user.id]))[0];
  if (!d) return say("ไม่พบดีลนี้ในความรับผิดชอบของท่าน");
  const chat = await q("select * from trade_chat where deal_id=? order by id", [id]);
  return say({ embeds: [dealEmbed(d, chat)], components: dealButtons(d, i.user.id) });
}

async function counter(i, say) {
  const g = await gate(i, say); if (g.err) return say(g.err);
  const id = i.options.getInteger("id");
  const d = (await q("select * from trade_deals where id=? and (buyer_id=? or seller_id=?)", [id, i.user.id, i.user.id]))[0];
  if (!d) return say("ไม่พบดีลนี้");
  if (d.expires_at && Date.parse(String(d.expires_at).replace(" ", "T") + "Z") <= Date.now()) return say("ข้อเสนอนี้หมดอายุแล้ว ไม่สามารถต่อรองต่อได้");
  if (!["proposed", "counter"].includes(d.status)) return say(`ดีลสถานะ ${DEAL_TH[d.status]} ไม่สามารถเสนอราคาใหม่ได้แล้ว`);
  const price = i.options.getNumber("price"), qty = i.options.getNumber("qty") ?? d.qty;
  if (!(price > 0) || !(qty > 0)) return say("ราคาและจำนวนต้องมากกว่า 0");
  const listing = (await q("select * from trade_listings where id=?", [d.listing_id]))[0];
  if (!listing || ["removed", "sold", "expired"].includes(listing.status)) return say("รายการสินค้าต้นทางถูกลบ/ขายหมด/หมดอายุแล้ว จึงไม่สามารถแก้ข้อเสนอได้");
  const otherReserved = Number((await q(`select coalesce(sum(qty),0) n from trade_deals where listing_id=? and id<>? and status in ('proposed','counter','agreed','signed','executing')`, [d.listing_id, id]))[0]?.n || 0);
  const remain = Number(listing.qty || 0) - Number(listing.qty_sold || 0) - otherReserved;
  if (qty > remain) return say(`จำนวนที่ยังจัดสรรได้เหลือ ${fmt(Math.max(0, remain))} ${listing.unit} เท่านั้น (รวมดีลค้างอื่นแล้ว)`);
  const total = price * qty;
  const party = d.buyer_id === i.user.id ? "buyer" : "seller";
  const buyerEco = d.buyer_id === i.user.id ? g.e : await economy.loadEco(d.buyer_code);
  const otherCommitments = Number((await q("select coalesce(sum(total_usd),0) n from trade_deals where buyer_id=? and id<>? and status in ('proposed','counter','agreed','signed','executing')", [d.buyer_id, id]))[0]?.n || 0);
  if (!buyerEco || Number(buyerEco.cash) < otherCommitments + total) return say(`เงินคงคลังของผู้ซื้อ ${d.buyer_code} ไม่พอเมื่อรวมภาระดีลค้าง ${usd(otherCommitments)} และข้อเสนอใหม่นี้ ${usd(total)}`);
  const msg = i.options.getString("message") || `${party === "buyer" ? "ผู้ซื้อ" : "ผู้ขาย"}เสนอใหม่ ${fmt(qty)} หน่วย ที่ ${usd(price)}/หน่วย รวม ${usd(total)}`;
  const accepted = counterAcceptance(d, i.user.id);
  if (!Number.isFinite(price) || price < 0.01 || price > RC.maxPrice || !Number.isFinite(qty) || qty < 0.01 || qty > RC.maxQty) return say(`ราคา/จำนวนเกินขอบเขตที่ระบบรองรับ (ราคาไม่เกิน ${fmt(RC.maxPrice)} USD · จำนวนไม่เกิน ${fmt(RC.maxQty)})`);
  const changed = await q(`update trade_deals set unit_price=?,qty=?,total_usd=?,buyer_ok=?,seller_ok=?,status='counter',updated_at=datetime('now') where id=? and status in ('proposed','counter') returning id`, [price, qty, total, accepted.buyerOk, accepted.sellerOk, id]);
  if (!changed.length) return say("สถานะดีลเปลี่ยนไปแล้ว กรุณาเปิด /commerce deal เพื่อตรวจสอบก่อนเสนอใหม่");
  await q("insert into trade_chat (deal_id,party,via,message,price,qty) values (?,?,?,?,?,?)", [id, party, d.mode, msg, price, qty]);
  await logTrade("deal_counter", `เสนอราคาใหม่ ${party}`, { dealId: id, actorCode: g.c.code, actorId: i.user.id, amount: total });
  let botNote = null;
  if (d.mode === "bot") {
    // บอทกลางคำนวณจุดกึ่งกลางระหว่างราคาผู้ขายล่าสุดกับผู้ซื้อล่าสุด แล้วเสนอเป็นข้อเสนอกลาง
    const chatAll = await q("select * from trade_chat where deal_id=? order by id", [id]);
    const sellerP = [...chatAll].reverse().find(c => c.party === "seller" && c.price)?.price ?? (await q("select price from trade_listings where id=?", [d.listing_id]))[0]?.price;
    const buyerP = [...chatAll].reverse().find(c => c.party === "buyer" && c.price)?.price ?? d.unit_price;
    const mid = ((Number(sellerP) + Number(buyerP)) / 2) * RC.botMidpointBias + Number(buyerP) * (1 - RC.botMidpointBias);
    botNote = `🤖 บอทกลางประเมิน: ฝ่ายขายล่าสุด ${usd(sellerP)} · ฝ่ายซื้อล่าสุด ${usd(buyerP)} · ข้อเสนอกลางที่แนะนำ ${usd(mid.toFixed(2))}/หน่วย ใช้ /commerce counter เพื่อเสนอต่อ หรือกดรับข้อเสนอปัจจุบัน`;
    await q("insert into trade_chat (deal_id,party,via,message,price) values (?,?,?,?,?)", [id, "bot", "bot", botNote, mid]);
  }
  const nd = (await q("select * from trade_deals where id=?", [id]))[0];
  const chat = await q("select * from trade_chat where deal_id=? order by id", [id]);
  const other = d.buyer_id === i.user.id ? d.seller_id : d.buyer_id;
  const delivered = await sendPrivate(other, { embeds: [dealEmbed(nd, chat)], components: dealButtons(nd, other), content: botNote || `มีข้อเสนอใหม่ในดีล #${id}` }, true);
  return say({ embeds: [dealEmbed(nd, chat)], components: dealButtons(nd, i.user.id), content: `${botNote ? botNote + "\n" : ""}${delivered.ok ? "ส่งข้อเสนอใหม่ถึงคู่สัญญาแล้ว" : "⚠️ บันทึกข้อเสนอแล้ว แต่แจ้งคู่สัญญาไม่สำเร็จ"}` });
}

async function note(i, say) {
  const g = await gate(i, say, { needEco: false }); if (g.err) return say(g.err);
  const id = i.options.getInteger("id"), message = i.options.getString("message");
  const d = (await q("select * from trade_deals where id=? and (buyer_id=? or seller_id=?)", [id, i.user.id, i.user.id]))[0];
  if (!d) return say("ไม่พบดีลนี้");
  if (["executed", "declined", "cancelled", "expired"].includes(d.status)) return say("ดีลปิดแล้ว ไม่สามารถเพิ่มบันทึกได้");
  const party = d.buyer_id === i.user.id ? "buyer" : "seller";
  await q("insert into trade_chat (deal_id,party,via,message) values (?,?,?,?)", [id, party, d.mode, message]);
  const other = d.buyer_id === i.user.id ? d.seller_id : d.buyer_id;
  const delivered = await sendPrivate(other, {
    embeds: [dealEmbed(d, await q("select * from trade_chat where deal_id=? order by id", [id]))],
    components: dealButtons(d, other),
    content: `📨 ข้อความจาก${party === "buyer" ? "ผู้ซื้อ" : "ผู้ขาย"}ในดีล #${id}:\n${message}`,
  }, true);
  return say(delivered.ok
    ? `บันทึกข้อความและส่งถึงคู่สัญญาแล้ว${delivered.via === "inbox" ? " (ผ่านกล่องส่วนตัวในเซิร์ฟเวอร์)" : ""}`
    : "บันทึกข้อความไว้ในดีลแล้ว แต่ส่งแจ้งคู่สัญญาไม่สำเร็จ กรุณาให้คู่สัญญาเปิด /commerce deal เพื่อตรวจสอบ");
}

async function signDeal(i, say) {
  const g = await gate(i, say); if (g.err) return say(g.err);
  const id = i.options.getInteger("id");
  const d = (await q("select * from trade_deals where id=? and (buyer_id=? or seller_id=?)", [id, i.user.id, i.user.id]))[0];
  if (!d) return say("ไม่พบดีลนี้");
  if (d.expires_at && Date.parse(String(d.expires_at).replace(" ", "T") + "Z") <= Date.now()) return say("ดีลหมดอายุแล้ว ไม่สามารถลงนามย้อนหลังได้");
  if (await rest.isCurrencyFrozen(d.buyer_code) || await rest.isCurrencyFrozen(d.seller_code)) return say("คู่สัญญาฝ่ายหนึ่งอยู่ในสถานะ (พัก) จึงเซ็นหรือเปลี่ยนสถานะดีลไม่ได้");
  if (d.status !== "agreed") return say(`ดีลต้องตกลงราคาแล้ว (${DEAL_TH.agreed}) ก่อนเซ็นได้ · สถานะปัจจุบัน: ${DEAL_TH[d.status]}`);
  const signatureColumn = String(d.buyer_id) === String(i.user.id) ? "buyer_signed" : "seller_signed";
  const alreadySigned = Number(d[signatureColumn] || 0) === 1;
  if (alreadySigned) return say("ระบบบันทึกลายเซ็นของท่านแล้ว กำลังรออีกฝ่ายลงนาม");
  // อัปเดตเฉพาะลายเซ็นของผู้กด ป้องกันการลงนามพร้อมกันแล้วค่าอีกฝ่ายถูกเขียนทับ
  const signed = await q(`update trade_deals set ${signatureColumn}=1,updated_at=datetime('now') where id=? and status='agreed' and coalesce(${signatureColumn},0)=0 returning id`, [id]);
  if (!signed.length) return say("ระบบยังไม่ได้บันทึกลายเซ็น เพราะสถานะดีลถูกเปลี่ยนหรือท่านลงนามไปแล้ว กรุณาเปิด /commerce deal ตรวจสอบ");
  await q("insert into trade_chat (deal_id,party,via,message) values (?,?,?,?)", [id, d.buyer_id === i.user.id ? "buyer" : "seller", "direct", "✍️ เซ็นสัญญาการค้าแล้ว"]);
  let nd = (await q("select * from trade_deals where id=?", [id]))[0];
  if (nd.buyer_signed && nd.seller_signed) {
    const transitioned = await q("update trade_deals set status='signed',signed_at=datetime('now') where id=? and status='agreed' and buyer_signed=1 and seller_signed=1 returning id", [id]);
    nd = (await q("select * from trade_deals where id=?", [id]))[0];
    if (transitioned.length) {
    await logTrade("deal_signed", `เซ็นสัญญาครบทั้งสองฝ่าย ดีล #${id}`, { dealId: id, amount: nd.total_usd });
      const chat = await q("select * from trade_chat where deal_id=? order by id", [id]);
      for (const uid of [nd.buyer_id, nd.seller_id]) await dm(uid, {
        embeds: [dealEmbed(nd, chat)], components: dealButtons(nd, uid),
        content: `✍️ สัญญาดีล #${id} เซ็นครบทั้งสองฝ่ายแล้ว${String(uid) === String(nd.seller_id) ? " · ท่านสามารถกดปุ่มผู้ขายส่งมอบหรือใช้ /commerce execute" : " · กำลังรอผู้ขายส่งมอบ"}`,
      }, true);
      if (!nd.secret) await feed.post("commerce", { embeds: [new EmbedBuilder().setColor(COL.up).setTitle("สัญญาการค้าลงนามแล้ว").setDescription(`ดีล #${id} · ${nd.buyer_code} ↔ ${nd.seller_code} · ${usd(nd.total_usd)} (${fmt(nd.qty)} หน่วย)`).setFooter({ text: "ดีลลับจะไม่ถูกประกาศในช่องนี้" }).setTimestamp()] });
    }
    if (nd.status === "signed") return say({ embeds: [dealEmbed(nd, await q("select * from trade_chat where deal_id=? order by id", [id]))], content: `✍️ สัญญาดีล #${id} เซ็นครบแล้ว รอผู้ขายส่งมอบ` });
  }
  const pending = (await q("select * from trade_deals where id=?", [id]))[0];
  const chat = await q("select * from trade_chat where deal_id=? order by id", [id]);
  for (const uid of [pending.buyer_id, pending.seller_id]) await dm(uid, {
    embeds: [dealEmbed(pending, chat)], components: dealButtons(pending, uid),
    content: `✍️ ${d.buyer_id === i.user.id ? d.buyer_code : d.seller_code} ลงนามแล้ว · ${String(uid) === String(i.user.id) ? "ระบบบันทึกลายเซ็นของท่านเรียบร้อย" : "กรุณาตรวจสอบและลงนามในดีลนี้"}`,
  }, true);
  return say({ embeds: [dealEmbed(pending, chat)], content: `ได้รับลายเซ็นของท่านแล้ว รออีกฝ่ายเซ็น (ดีล #${id})` });
}

async function execute(i, say) {
  const g = await gate(i, say); if (g.err) return say(g.err);
  const id = i.options.getInteger("id");
  const d = (await q("select * from trade_deals where id=? and seller_id=?", [id, i.user.id]))[0];
  if (!d) return say("ดีลนี้ไม่ใช่ของท่านในฐานะผู้ขาย");
  if (d.status !== "signed") return say("ต้องเซ็นสัญญาครบก่อนส่งมอบ · สถานะ: " + (DEAL_TH[d.status] || d.status));
  const listing = (await q("select * from trade_listings where id=?", [d.listing_id]))[0];
  if (!listing) return say("ไม่พบระเบียนสินค้าต้นทาง จึงหยุดการส่งมอบไว้เพื่อป้องกันการตัดเงินโดยไม่มีสต็อก");
  const claimed = await q("update trade_deals set status='executing',updated_at=datetime('now') where id=? and seller_id=? and status='signed' returning id", [id, String(i.user.id)]);
  if (!claimed.length) return say("มีคำขอส่งมอบดีลนี้กำลังดำเนินการอยู่ หรือดีลถูกเปลี่ยนสถานะแล้ว กรุณาตรวจสอบ /commerce deal");

  const otherReserved = Number((await q("select coalesce(sum(qty),0) n from trade_deals where listing_id=? and id<>? and status in ('proposed','counter','agreed','signed','executing')", [d.listing_id, id]))[0]?.n || 0);
  const available = Math.max(0, Number(listing.qty || 0) - Number(listing.qty_sold || 0) - otherReserved);
  if (Number(d.qty) > available) {
    await q("update trade_deals set status='signed',updated_at=datetime('now') where id=? and status='executing'", [id]);
    return say("สต็อกที่จัดสรรให้ดีลนี้ไม่พอ (พร้อมส่ง " + fmt(available) + " " + listing.unit + " · ดีลนี้ต้องส่ง " + fmt(d.qty) + ") กรุณาให้ผู้ขายตรวจสอบรายการสินค้า");
  }

  let flow = null;
  try {
    flow = await economy.applyTradeFlow(d.seller_code, d.buyer_code, d.total_usd, { ref: "deal:" + d.id });
  } catch (error) {
    const [prior] = await q("select id from treasury_ledger where ref=? limit 1", ["trade:deal:" + d.id]).catch(() => []);
    if (!prior) {
      await q("update trade_deals set status='signed',updated_at=datetime('now') where id=? and status='executing'", [id]).catch(() => {});
      throw error;
    }
  }
  if (!flow || flow.error) {
    const [prior] = await q("select id from treasury_ledger where ref=? limit 1", ["trade:deal:" + d.id]);
    if (!prior) {
      await q("update trade_deals set status='signed',updated_at=datetime('now') where id=? and status='executing'", [id]);
      return say((flow && flow.error) || "ระบบยังไม่ยืนยันธุรกรรมการเงิน จึงยังไม่ส่งมอบสินค้า");
    }
    const feePct = Number(RC.feePct ?? 1), tariffPct = Number(RC.tariffPct ?? 8), reserveShare = Number(RC.reserveShare ?? 15);
    flow = { sellerNet: Number(d.total_usd) * (1 - feePct / 100), reserveAdd: Number(d.total_usd) * reserveShare / 100,
      tariff: Number(d.total_usd) * tariffPct / 100, tariffPct, feePct, recovered: true };
  }

  const stockReady = await settleTradeStockOnce({ q, qBatch, deal: d });
  if (!stockReady) return say("ระบบบันทึกการชำระเงินแล้ว แต่ยังปรับสต็อกไม่สำเร็จ ระบบจะตรวจและกู้คืนสถานะให้อัตโนมัติ กรุณาอย่ากดส่งมอบซ้ำ");
  const executed = await q("update trade_deals set status='executed',exec_at=coalesce(exec_at,datetime('now')),updated_at=datetime('now') where id=? and status='executing' returning id", [id]);
  if (!executed.length) return say("ธุรกรรมนี้ถูกปิดสถานะโดยระบบอื่นแล้ว กรุณาตรวจสอบ /commerce deal ก่อนดำเนินการอีกครั้ง");

  await logTrade("deal_executed", "ส่งมอบดีล #" + id, { dealId: id, listingId: d.listing_id, actorCode: d.seller_code, actorId: i.user.id, amount: d.total_usd });
  const chat = await q("select * from trade_chat where deal_id=? order by id", [id]);
  const done = (await q("select * from trade_deals where id=?", [id]))[0];
  const summary = new EmbedBuilder().setColor(COL.up).setTitle("📦 ส่งมอบดีล #" + id + " เสร็จสมบูรณ์")
    .addFields(
      { name: "มูลค่าการค้า", value: usd(d.total_usd) + " (" + fmt(d.qty) + " หน่วย × " + usd(d.unit_price) + ")", inline: true },
      { name: "ผู้ขายได้รับสุทธิ", value: usd(flow.sellerNet) + " · เพิ่มทุนสำรอง " + usd(flow.reserveAdd), inline: true },
      { name: "ผู้ซื้อเสียศุลกากร", value: usd(flow.tariff) + " (" + flow.tariffPct + "%) เข้าคลังรัฐ", inline: true },
    ).setFooter({ text: "บันทึกส่งออก/นำเข้าและเศรษฐกิจของทั้งสองประเทศเรียบร้อยแล้ว" }).setTimestamp();
  for (const uid of [done.buyer_id, done.seller_id]) await dm(uid, { embeds: [dealEmbed(done, chat), summary], components: dealButtons(done, uid) }, true);
  if (!done.secret) await feed.post("commerce", { embeds: [summary.setDescription(done.seller_code + " ส่งออกให้ " + done.buyer_code + " · ดีล #" + id)] });
  return say({ embeds: [summary, dealEmbed(done, chat)] });
}async function cancel(i, say) {
  const g = await gate(i, say, { needEco: false }); if (g.err) return say(g.err);
  const id = i.options.getInteger("id");
  const d = (await q("select * from trade_deals where id=? and (buyer_id=? or seller_id=?)", [id, i.user.id, i.user.id]))[0];
  if (!d) return say("ไม่พบดีลนี้");
  if (["executed", "declined", "cancelled", "expired", "signed"].includes(d.status)) return say("ดีลนี้ปิด/เซ็นแล้ว ไม่สามารถยกเลิกได้ในขั้นตอนนี้");
  const cancelled = await q("update trade_deals set status='cancelled',updated_at=datetime('now') where id=? and status in ('proposed','counter','agreed') returning id", [id]);
  if (!cancelled.length) return say("ดีลถูกเปลี่ยนสถานะไปแล้ว กรุณาเปิด /commerce deal เพื่อตรวจสอบ");
  await q("insert into trade_chat (deal_id,party,via,message) values (?,?,?,?)", [id, d.buyer_id === i.user.id ? "buyer" : "seller", "direct", "ยกเลิกดีลก่อนส่งมอบ"]);
  await logTrade("deal_cancel", `ยกเลิกดีล #${id}`, { dealId: id });
  const updated = (await q("select * from trade_deals where id=?", [id]))[0];
  const chat = await q("select * from trade_chat where deal_id=? order by id", [id]);
  const other = d.buyer_id === i.user.id ? d.seller_id : d.buyer_id;
  await dm(other, { content: `ดีล #${id} ถูกยกเลิกโดยคู่สัญญาแล้ว`, embeds: [dealEmbed(updated, chat)], components: [] }, true);
  return say(`ยกเลิกดีล #${id} แล้ว (ไม่มีการเคลื่อนไหวทางการเงิน)`);
}

async function stats(i, say) {
  if (!(await featc.isFeatSigned(i.user.id))) return say(featc.gateText);
  const w = await economy.worldSummary();
  const pub = (await q("select count(*) n from trade_listings where status='active' and secret=0 and (expires_at is null or expires_at>datetime('now')) and qty>coalesce(qty_sold,0)"))[0].n;
  const sec = (await q("select count(*) n from trade_listings where status='active' and secret=1 and (expires_at is null or expires_at>datetime('now')) and qty>coalesce(qty_sold,0)"))[0].n;
  const open = (await q("select count(*) n from trade_deals where status in ('proposed','counter','agreed','signed','executing')"))[0].n;
  const done = (await q("select count(*) n, coalesce(sum(total_usd),0) v from trade_deals where status='executed'"))[0];
  const topExp = await q("select code,coalesce(export_year,0) v from economies order by export_year desc limit 5");
  const e = new EmbedBuilder().setColor(COL.blue).setTitle("ภาพรวมตลาดการค้าโลกเชื่อมเศรษฐกิจ")
    .addFields(
      { name: "สินค้าในตลาด", value: `เปิดเผย **${pub}** รายการ · ลับ 🔒 **${sec}** รายการ\nดีลเปิดค้าง **${open}** · ส่งมอบแล้ว ${done.n} ดีล รวมมูลค่า ${usd(done.v)}`, inline: true },
      { name: "เศรษฐกิจโลก", value: `GDP รวม ${usd(w.gdp)} · หนี้รวม ${usd(w.debtTotal)}\nภาษีสะสมปีรวม ${usd(w.tax_year)} · ศุลกากรรวม ${usd(w.tariff_year)}`, inline: true },
      { name: "ส่งออก–นำเข้าปีนี้", value: `ส่งออกรวม **${usd(w.export_year)}**\nนำเข้ารวม ${usd(w.import_year)}\nดุล ${sgn(w.export_year - w.import_year)} USD`, inline: true },
      { name: "ผู้ส่งออกรายใหญ่ปีนี้", value: topExp.length ? topExp.map((r, k) => `${k + 1}. ${r.code} ${usd(r.v)}`).join("\n") : "ยังไม่มี", inline: false })
    .setFooter({ text: "ดีลลับไม่แสดงในยอดสาธารณะและไม่ถูกประกาศลงช่องอัตโนมัติ" }).setTimestamp();
  return say({ embeds: [e] });
}

// ================= Dispatcher =================
export async function handle(i, say) {
  if (i.commandName !== "commerce") return false;
  const sub = i.options.getSubcommand();
  // ประเทศที่พัก: ฐานข้อมูลจะเพิกเฉยการเขียนแบบเงียบ จึงต้องแจ้งผู้ใช้ก่อน ไม่รายงานว่าสำเร็จ
  if (["post", "open", "close", "edit", "remove"].includes(sub)) {
    const own = await ownCountry(i.user.id);
    if (own && await rest.isCurrencyFrozen(own.code)) return say(`ประเทศ ${own.code} อยู่ในสถานะ (พัก) จึงยังแก้ไขรายการสินค้าไม่ได้จนกว่าจะสิ้นสุดการพัก`);
  }
  switch (sub) {
    case "post": return await post(i, say);
    case "list": return await listCmd(i, say);
    case "view": return await view(i, say);
    case "mine": return await mine(i, say);
    case "close": return await setStatus(i, say, "closed");
    case "open": return await setStatus(i, say, "active");
    case "edit": return await edit(i, say);
    case "remove": return await remove(i, say);
    case "offer": return await makeDeal(i, say, { mode: i.options.getString("mode") || "direct", note: i.options.getString("message") });
    case "deals": return await deals(i, say);
    case "deal": return await dealView(i, say);
    case "counter": return await counter(i, say);
    case "note": return await note(i, say);
    case "sign": return await signDeal(i, say);
    case "execute": return await execute(i, say);
    case "cancel": return await cancel(i, say);
    case "stats": return await stats(i, say);
    default: return say("ไม่รู้จักคำสั่งย่อยนี้");
  }
}

// ================= ปุ่ม cm: =================
export async function onButton(i, act, a1) {
  const id = Number(a1);
  if (!Number.isSafeInteger(id) || id <= 0) return i.reply({ content: "รหัสดีลไม่ถูกต้อง", flags: 64 });

  if (act === "od" || act === "ob") {
    // ปุ่มเสนอซื้อจากหน้าสินค้า: ตอบรับแบบ Ephemeral ก่อนทำงานกับ D1
    const l = (await q("select * from trade_listings where id=? and status='active' and (expires_at is null or expires_at>datetime('now')) and qty>coalesce(qty_sold,0)", [id]))[0];
    if (!l) return i.reply({ content: "สินค้านี้ปิดขายแล้ว", flags: 64 });
    if (l.secret) return i.reply({ content: "รายการนี้เป็นความลับทางการค้า: ผู้ขายจะเชิญคู่ค้าโดยตรง และจะไม่ปรากฏในช่องสาธารณะ", flags: 64 });
    if (l.seller_id === i.user.id) return i.reply({ content: "ไม่สามารถเสนอซื้อสินค้าของตนเองได้", flags: 64 });
    await i.deferReply({ flags: 64 });
    const say = async p => i.editReply(typeof p === "string" ? { content: p } : p);
    await makeDeal(i, say, { mode: act === "ob" ? "bot" : "direct", listingId: id, qtyOverride: 1, note: `เสนอซื้อจากปุ่มหน้าสินค้า #${id} (${act === "ob" ? "บอทตัวกลาง" : "เจรจาเอง"})` });
    return true;
  }

  const d = (await q("select * from trade_deals where id=?", [id]))[0];
  if (!d) return i.reply({ content: "ไม่พบดีลนี้", flags: 64 });
  if (await rest.isCurrencyFrozen(d.buyer_code) || await rest.isCurrencyFrozen(d.seller_code)) return i.reply({ content: "คู่สัญญาฝ่ายหนึ่งอยู่ในสถานะ (พัก) การเปลี่ยนสถานะหรือส่งมอบดีลจะหยุดชั่วคราว", flags: 64 });
  const isParty = [String(d.buyer_id), String(d.seller_id)].includes(String(i.user.id));
  const privateSay = async p => i.followUp({ ...(typeof p === "string" ? { content: p } : p), flags: 64 }).catch(() => {});
  const fakeCommand = () => ({
    user: i.user,
    options: { getInteger: () => id, getString: () => null, getNumber: () => null, getBoolean: () => null },
  });
  const updateOwnMessage = async (updated, content = null) => {
    const chat = await q("select * from trade_chat where deal_id=? order by id", [id]);
    await i.message.edit({
      content: content ?? null,
      embeds: [dealEmbed(updated, chat)],
      components: dealButtons(updated, i.user.id),
      allowedMentions: { parse: [] },
    }).catch(e => console.error(`[commerce] อัปเดตข้อความปุ่มดีล #${id} ไม่สำเร็จ:`, e.message));
  };

  switch (act) {
    case "ok": {
      if (String(d.seller_id) !== String(i.user.id)) return i.reply({ content: "เฉพาะผู้ขายเท่านั้นที่กดตกลงราคาได้", flags: 64 });
      if (!["proposed", "counter"].includes(d.status)) return i.reply({ content: `สถานะ ${DEAL_TH[d.status] || d.status} ไม่สามารถตกลงราคาได้`, flags: 64 });
      if (d.expires_at && Date.parse(String(d.expires_at).replace(" ", "T") + "Z") <= Date.now()) return i.reply({ content: "ข้อเสนอนี้หมดอายุแล้ว ไม่สามารถตอบรับย้อนหลังได้", flags: 64 });
      if (!d.buyer_ok || d.seller_ok) return i.reply({ content: "ข้อเสนอนี้ถูกยอมรับ/เปลี่ยนสถานะแล้ว กรุณาเปิด /commerce deal เพื่อตรวจสอบล่าสุด", flags: 64 });
      await i.deferUpdate();
      const accepted = await q("update trade_deals set status='agreed',buyer_ok=1,seller_ok=1,updated_at=datetime('now') where id=? and status in ('proposed','counter') and buyer_ok=1 and coalesce(seller_ok,0)=0 returning id", [id]);
      if (!accepted.length) {
        await i.followUp({ content: "ข้อเสนอนี้ถูกเปลี่ยนหรือดำเนินการแล้ว กรุณาเปิดดีลล่าสุด", flags: 64 }).catch(() => {});
        const current = (await q("select * from trade_deals where id=?", [id]))[0];
        if (current) await updateOwnMessage(current);
        return true;
      }
      await q("insert into trade_chat (deal_id,party,via,message) values (?,?,?,?)", [id, "seller", d.mode, "✅ ผู้ขายตกลงราคาและเงื่อนไขปัจจุบัน"]);
      const nd = (await q("select * from trade_deals where id=?", [id]))[0];
      const chat = await q("select * from trade_chat where deal_id=? order by id", [id]);
      await sendPrivate(d.buyer_id, { embeds: [dealEmbed(nd, chat)], components: dealButtons(nd, d.buyer_id), content: "✅ ผู้ขายตกลงราคาแล้ว · กรุณาตรวจสอบและเซ็นสัญญา" }, true);
      await updateOwnMessage(nd, "ผู้ขายตกลงราคาแล้ว · ขั้นตอนถัดไปคือเซ็นสัญญาทั้งสองฝ่าย");
      return true;
    }
    case "by": {
      if (!isParty) return i.reply({ content: "ไม่ใช่คู่สัญญาของดีลนี้", flags: 64 });
      if (!["proposed", "counter"].includes(d.status)) return i.reply({ content: "ดีลไม่อยู่ในสถานะเจรจาแล้ว", flags: 64 });
      const already = String(d.buyer_id) === String(i.user.id) ? Number(d.buyer_ok || 0) : Number(d.seller_ok || 0);
      if (already) return i.reply({ content: "ระบบบันทึกว่าท่านยอมรับข้อเสนอปัจจุบันแล้ว", flags: 64 });
      await i.deferUpdate();
      await q(`update trade_deals
        set buyer_ok=case when buyer_id=? then 1 else coalesce(buyer_ok,0) end,
            seller_ok=case when seller_id=? then 1 else coalesce(seller_ok,0) end,
            status=case when (buyer_id=? or coalesce(buyer_ok,0)=1) and (seller_id=? or coalesce(seller_ok,0)=1) then 'agreed' else status end,
            updated_at=datetime('now')
        where id=? and status in ('proposed','counter')`, [i.user.id, i.user.id, i.user.id, i.user.id, id]);
      const nd = (await q("select * from trade_deals where id=?", [id]))[0];
      const both = nd.status === "agreed";
      await q("insert into trade_chat (deal_id,party,via,message) values (?,?,?,?)", [id, String(d.buyer_id) === String(i.user.id) ? "buyer" : "seller", d.mode, both ? "🤝 ทั้งสองฝ่ายยอมรับข้อเสนอปัจจุบัน · ตกลงราคาแล้ว" : "🤝 ฝ่ายนี้ยอมรับข้อเสนอปัจจุบัน รออีกฝ่ายตอบรับ"]);
      const chat = await q("select * from trade_chat where deal_id=? order by id", [id]);
      const otherId = String(d.buyer_id) === String(i.user.id) ? d.seller_id : d.buyer_id;
      await sendPrivate(otherId, { embeds: [dealEmbed(nd, chat)], components: dealButtons(nd, otherId), content: both ? "🤝 ดีลตกลงราคาแล้ว · กรุณาตรวจสอบและเซ็นสัญญา" : "🤝 คู่สัญญายอมรับข้อเสนอปัจจุบันแล้ว กรุณาตรวจสอบดีล" }, true);
      await updateOwnMessage(nd, both ? "ทั้งสองฝ่ายยอมรับราคาแล้ว · กรุณาเซ็นสัญญา" : "บันทึกการยอมรับของท่านแล้ว · รออีกฝ่ายตอบรับ");
      return true;
    }
    case "cn": {
      if (!isParty) return i.reply({ content: "ไม่ใช่คู่สัญญาของดีลนี้", flags: 64 });
      if (!["proposed", "counter"].includes(d.status)) return i.reply({ content: "ดีลไม่อยู่ในสถานะที่ปฏิเสธข้อเสนอได้", flags: 64 });
      await i.deferUpdate();
      await q("update trade_deals set status='declined',updated_at=datetime('now') where id=? and status in ('proposed','counter')", [id]);
      await logTrade("deal_decline", `ปฏิเสธดีล #${id}`, { dealId: id, actorId: i.user.id });
      const nd = (await q("select * from trade_deals where id=?", [id]))[0];
      const chat = await q("select * from trade_chat where deal_id=? order by id", [id]);
      const otherId = String(d.buyer_id) === String(i.user.id) ? d.seller_id : d.buyer_id;
      await sendPrivate(otherId, { content: `คู่สัญญาปฏิเสธข้อเสนอในดีล #${id}`, embeds: [dealEmbed(nd, chat)], components: [] }, true);
      await i.message.edit({ content: `ดีล #${id} ถูกปฏิเสธแล้ว`, embeds: [dealEmbed(nd, chat)], components: [], allowedMentions: { parse: [] } }).catch(() => {});
      return true;
    }
    case "sg": {
      if (!isParty) return i.reply({ content: "ไม่ใช่คู่สัญญาของดีลนี้", flags: 64 });
      if (d.status !== "agreed") return i.reply({ content: `ต้องตกลงราคาก่อนจึงเซ็นได้ · สถานะปัจจุบัน: ${DEAL_TH[d.status] || d.status}`, flags: 64 });
      await i.deferUpdate();
      await signDeal(fakeCommand(), privateSay);
      const nd = (await q("select * from trade_deals where id=?", [id]))[0];
      await updateOwnMessage(nd);
      return true;
    }
    case "ex": {
      if (String(d.seller_id) !== String(i.user.id)) return i.reply({ content: "เฉพาะผู้ขายเท่านั้นที่ส่งมอบสินค้าได้", flags: 64 });
      if (d.status !== "signed") return i.reply({ content: "ต้องเซ็นสัญญาครบทั้งสองฝ่ายก่อนส่งมอบ", flags: 64 });
      await i.deferUpdate();
      await execute(fakeCommand(), privateSay);
      const nd = (await q("select * from trade_deals where id=?", [id]))[0];
      await updateOwnMessage(nd, "ส่งมอบดีลแล้ว");
      return true;
    }
    case "cx": {
      if (!isParty) return i.reply({ content: "ไม่ใช่คู่สัญญาของดีลนี้", flags: 64 });
      if (!["proposed", "counter", "agreed"].includes(d.status)) return i.reply({ content: "ดีลนี้เซ็นสัญญาหรือปิดไปแล้ว จึงยกเลิกด้วยปุ่มนี้ไม่ได้", flags: 64 });
      await i.deferUpdate();
      await cancel(fakeCommand(), privateSay);
      const nd = (await q("select * from trade_deals where id=?", [id]))[0];
      await updateOwnMessage(nd, "ยกเลิกดีลแล้ว · ไม่มีการเคลื่อนไหวทางการเงิน");
      return true;
    }
    default:
      return i.reply({ content: "ไม่รู้จักปุ่มดำเนินการของดีลนี้", flags: 64 });
  }
}

// ================= รอบอัตโนมัติ (auto channel) =================
export async function tick() {
  try {
    // เปลี่ยนสถานะหมดอายุและสร้าง outbox ใน D1 transaction เดียว; การส่งแจ้งเตือนมี lease/retry จึงไม่ยิงซ้ำทุกรอบ
    await recoverExecutingDeals({ q, qBatch, dm, logTrade });
    await queueAndExpireCommerceRecords({ qBatch, logTrade });
    await deliverCommerceExpiryNotices({ q, dm });
    // 3) สรุปรายวันลงช่อง commerce (ไม่ลับ)
    const day = today();
    if ((await getMeta("commerce_digest")) !== day) {
      const pub = await q("select * from trade_listings where status='active' and secret=0 and (expires_at is null or expires_at>datetime('now')) and qty>coalesce(qty_sold,0) order by promo desc,id desc limit 8");
      const deals = (await q("select count(*) n, coalesce(sum(total_usd),0) v from trade_deals where status='executed' and secret=0"))[0];
      if (pub.length || deals.n > 0) {
        const e = new EmbedBuilder().setColor(COL.blue).setTitle("สรุปรายวันตลาดการค้าโลก")
          .setDescription(pub.length ? pub.map(r => `**#${r.id}** ${r.title} · ${usd(r.price)}/${r.unit} · เหลือ ${fmt(r.qty - (r.qty_sold || 0))} ${r.unit}`).join("\n").slice(0, 2400) : "ไม่มีรายการเปิดขายวันนี้")
          .addFields({ name: "ส่งมอบสะสม (เปิดเผย)", value: `${deals.n} ดีล · รวมมูลค่า ${usd(deals.v)}` });
        await feed.post("commerce", { embeds: [e] });
      }
      await setMeta("commerce_digest", day);
      // โปรโมชั่นประจำวัน
      const promos = await q("select * from trade_listings where status='active' and secret=0 and promo=1 and (expires_at is null or expires_at>datetime('now')) and qty>coalesce(qty_sold,0) order by id desc limit 6");
      if (promos.length) await feed.post("promo", { embeds: [new EmbedBuilder().setColor(COL.gold).setTitle("โปรโมชั่นประจำวัน · ตลาดการค้าโลก")
        .setDescription(promos.map(r => `**#${r.id}** ${r.title} · ${usd(r.price)}/${r.unit} · ผู้ขาย ${r.seller_code}`).join("\n").slice(0, 2000))
        .setFooter({ text: "ดูรายละเอียดด้วย /commerce view" }).setTimestamp()] });
    }
  } catch (e) { console.error("commerce.tick:", e.message); }
}


// ---------- Agent action adapters (called only after the explicit approval button) ----------
function agentInteraction(userId, values = {}) {
  return {
    user: { id: String(userId) },
    options: {
      getInteger: name => values[name] == null ? null : Number(values[name]),
      getNumber: name => values[name] == null ? null : Number(values[name]),
      getString: name => values[name] == null ? null : String(values[name]),
      getBoolean: name => values[name] == null ? null : Boolean(values[name]),
    },
  };
}

export async function createDealOfferForAgent({ userId, listingId, quantity, unitPrice = null, mode = "direct", message = "ข้อเสนอซื้อผ่านอานี Agent" } = {}) {
  const uid = String(userId || "");
  const id = Number(listingId), qty = Number(quantity), price = unitPrice == null ? null : Number(unitPrice);
  if (!uid || !Number.isSafeInteger(id) || id <= 0 || !(qty > 0) || (price != null && !(price > 0))) return { ok: false, message: "ข้อมูลข้อเสนอซื้อไม่ถูกต้อง" };
  // Recheck public visibility at execution time, not only when the approval card was created.
  const [currentListing] = await q("select status,secret from trade_listings where id=?", [id]);
  if (!currentListing || currentListing.status !== "active" || Number(currentListing.secret) !== 0) return { ok: false, message: "รายการสินค้านี้ไม่เปิดขายแบบสาธารณะแล้ว หรือถูกปิด/ลบ/เปลี่ยนเป็นรายการลับ" };
  const [prior] = await q("select coalesce(max(id),0) as id from trade_deals where buyer_id=? and listing_id=?", [uid, id]);
  const priorId = Number(prior?.id || 0);
  let result = null;
  const fake = agentInteraction(uid, { id, qty, price, message });
  await makeDeal(fake, async value => { result = value; return value; }, { mode: mode === "bot" ? "bot" : "direct", qtyOverride: qty, priceOverride: price, note: String(message || "").slice(0, 600), listingId: id, requirePublic: true });
  const [deal] = await q("select id,buyer_code,seller_code,qty,unit_price,total_usd,status from trade_deals where buyer_id=? and listing_id=? and id>? order by id desc limit 1", [uid, id, priorId]);
  if (!deal || deal.status !== "proposed") return { ok: false, message: typeof result === "string" ? result : "ระบบสร้างข้อเสนอซื้อไม่สำเร็จ กรุณาตรวจเงื่อนไขและเงินคงคลัง" };
  return { ok: true, dealId: deal.id, buyer: deal.buyer_code, seller: deal.seller_code, quantity: Number(deal.qty), unitPriceUsd: Number(deal.unit_price), totalUsd: Number(deal.total_usd),
    note: "สร้างข้อเสนอซื้อแล้ว ผู้ขายต้องตอบรับและทั้งสองฝ่ายต้องเซ็นแยกกันก่อนส่งมอบ" };
}

export async function signTradeDealForAgent({ userId, dealId } = {}) {
  const uid = String(userId || ""), id = Number(dealId);
  if (!uid || !Number.isSafeInteger(id) || id <= 0) return { ok: false, message: "บัญชีผู้ใช้หรือรหัสดีลไม่ถูกต้อง" };
  const [before] = await q("select * from trade_deals where id=? and (buyer_id=? or seller_id=?)", [id, uid, uid]);
  if (!before) return { ok: false, message: "ดีลนี้ไม่ใช่ของผู้ใช้ปัจจุบัน" };
  if (before.status !== "agreed") return { ok: false, message: `ดีลยังไม่อยู่ในสถานะตกลงราคา (สถานะปัจจุบัน: ${DEAL_TH[before.status] || before.status})` };
  const column = String(before.buyer_id) === uid ? "buyer_signed" : "seller_signed";
  if (Number(before[column] || 0)) return { ok: false, message: "บัญชีนี้ลงนามในดีลนี้ไปแล้ว" };
  let result;
  await signDeal(agentInteraction(uid, { id }), async value => { result = value; return value; });
  const [after] = await q("select status,buyer_signed,seller_signed from trade_deals where id=?", [id]);
  if (!after || !Number(after[column] || 0)) return { ok: false, message: typeof result === "string" ? result : "ระบบยังไม่ได้บันทึกลายเซ็น" };
  return { ok: true, dealId: id, signedBy: String(before.buyer_id) === uid ? "buyer" : "seller", status: after.status,
    note: after.status === "signed" ? "ทั้งสองฝ่ายลงนามครบแล้ว รอผู้ขายส่งมอบ" : "บันทึกลายเซ็นของผู้ใช้แล้ว รออีกฝ่ายลงนาม" };
}

export async function executeTradeDeliveryForAgent({ userId, dealId } = {}) {
  const uid = String(userId || ""), id = Number(dealId);
  if (!uid || !Number.isSafeInteger(id) || id <= 0) return { ok: false, message: "บัญชีผู้ใช้หรือรหัสดีลไม่ถูกต้อง" };
  const [before] = await q("select id,buyer_code,buyer_id,seller_code,seller_id,qty,total_usd,status from trade_deals where id=? and seller_id=?", [id, uid]);
  if (!before) return { ok: false, message: "เฉพาะผู้ขายเจ้าของดีลนี้เท่านั้นที่ส่งมอบได้" };
  if (before.status !== "signed") return { ok: false, message: `ต้องเซ็นสัญญาครบทั้งสองฝ่ายก่อน (สถานะปัจจุบัน: ${DEAL_TH[before.status] || before.status})` };
  let result;
  await execute(agentInteraction(uid, { id }), async value => { result = value; return value; });
  const [after] = await q("select status from trade_deals where id=?", [id]);
  if (after?.status !== "executed") return { ok: false, message: typeof result === "string" ? result : "การส่งมอบไม่สำเร็จ ระบบไม่ได้ยืนยันธุรกรรม" };
  return { ok: true, dealId: id, buyer: before.buyer_code, seller: before.seller_code, quantity: Number(before.qty), totalUsd: Number(before.total_usd),
    note: "ส่งมอบและบันทึกผลทางเศรษฐกิจแล้ว" };
}

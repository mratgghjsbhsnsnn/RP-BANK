// ตลาดการค้าโลก (/commerce) · v5.0
// ครอบคลุมต้นทาง–ปลายทาง: ผู้ผลิต/ผู้ขายประกาศสินค้า (รูป URL · สเปค · ราคา USD · จำนวน) → ผู้ซื้อเสนอซื้อ/เจรจา → ตกลงราคา → เซ็นสัญญาสองฝ่าย → ส่งมอบจริงเข้าเศรษฐกิจทั้งสองประเทศ
// ความลับ (secret=true): ไม่ประกาศลงช่อง auto channel ใดๆ · ความลับเท็จ: ประกาศปกติ
// เจรจาได้ 2 โหมด: direct (เจรจาเองผ่านข้อเสนอ/ข้อความ) · bot (บอทตัวกลางรับ-ส่งใน DM เสนอจุดกึ่งกลางอัตโนมัติ)
// กฎเหล็ก: ไม่ลบฟีเจอร์เดิม — โมดูลนี้เพิ่มทับระบบเดิมทั้งหมด
import { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } from "discord.js";
import { q, sq, dm, COL, foot, sgn, fmt, getMeta, setMeta, today } from "./lib.js";
import { RULES } from "./rules.js";
import * as economy from "./economy.js";
import { isSigned } from "./contract.js";
import * as feed from "./feed.js";
import * as featc from "./featcontract.js";

const RC = RULES.commerce;
const num = n => (Number.isFinite(n) ? Number(n).toPrecision(12) : "0");
const usd = n => `$${fmt(n)}`;

const CATS = [["เกษตรและอาหารสัตว์พืชผล", "agri"], ["พลังงานเชื้อเพลิง", "energy"], ["แร่โลหะและวัตถุดิบ", "mining"], ["เครื่องจักรและอุตสาหกรรม", "industrial"], ["เทคโนโลยีและดิจิทัล", "tech"], ["บริการ สัญญา และสิทธิ์", "service"], ["สินค้าทั่วไปและอื่นๆ", "other"]];
const CAT_TH = Object.fromEntries(CATS.map(([th, v]) => [v, th]));
const UNIT_TH = ["ชิ้น", "ตัน", "ลัง", "หน่วย", "เครื่อง", "สัญญา/หน่วยบริการ"];
const DEAL_TH = { proposed: "รอผู้ขายตอบรับ", counter: "กำลังเจรจาต่อรอง", agreed: "ตกลงราคาแล้ว รอเซ็นสัญญา", signed: "เซ็นสัญญาแล้ว รอส่งมอบ", executed: "ส่งมอบเสร็จสมบูรณ์", declined: "ปฏิเสธข้อเสนอ", cancelled: "ยกเลิกแล้ว", expired: "หมดอายุอัตโนมัติ" };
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
      .addStringOption(o => o.setName("detail").setDescription("รายละเอียดสินค้า").setMaxLength(1000))
      .addStringOption(o => o.setName("spec").setDescription("สเปคสินค้า (รายการคุณสมบัติ)").setMaxLength(1500))
      .addStringOption(o => o.setName("image_url").setDescription("ลิงก์รูปภาพสินค้า (https://...)").setMaxLength(300))
      .addNumberOption(o => o.setName("price").setDescription("ราคาต่อหน่วย (USD)").setRequired(true).setMinValue(0.01))
      .addNumberOption(o => o.setName("qty").setDescription("จำนวนคงเหลือที่ขายได้").setRequired(true).setMinValue(0.01))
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
    .addSubcommand(s => s.setName("close").setDescription("หยุดขายชั่วคราว (ปิดประกาศ)").addIntegerOption(o => o.setName("id").setDescription("รหัสรายการสินค้าที่ต้องการปิดขาย").setRequired(true)))
    .addSubcommand(s => s.setName("open").setDescription("เปิดขายรายการที่หยุดไว้").addIntegerOption(o => o.setName("id").setDescription("รหัสรายการสินค้าที่ต้องการเปิดขาย").setRequired(true)))
    .addSubcommand(s => s.setName("edit").setDescription("แก้ไขราคา จำนวน รายละเอียด หรือรูปสินค้า").addIntegerOption(o => o.setName("id").setDescription("รหัสรายการสินค้าที่ต้องการแก้ไข").setRequired(true))
      .addNumberOption(o => o.setName("price").setDescription("ราคาใหม่ต่อหน่วย (USD)").setMinValue(0.01))
      .addNumberOption(o => o.setName("qty").setDescription("จำนวนคงเหลือใหม่").setMinValue(0.01))
      .addStringOption(o => o.setName("detail").setDescription("รายละเอียดสินค้าใหม่").setMaxLength(1000))
      .addStringOption(o => o.setName("spec").setDescription("สเปคสินค้าใหม่").setMaxLength(1500))
      .addStringOption(o => o.setName("image_url").setDescription("ลิงก์รูปภาพสินค้าใหม่ (https://...)").setMaxLength(300))
      .addBooleanOption(o => o.setName("secret").setDescription("สลับสถานะความลับใหม่")))
    .addSubcommand(s => s.setName("remove").setDescription("ลบรายการประกาศของท่าน").addIntegerOption(o => o.setName("id").setDescription("รหัสรายการสินค้าที่ต้องการลบ").setRequired(true)))
    .addSubcommand(s => s.setName("offer").setDescription("เสนอซื้อสินค้า เลือกโหมดเจรจาได้").addIntegerOption(o => o.setName("id").setDescription("รหัสสินค้า").setRequired(true))
      .addNumberOption(o => o.setName("qty").setDescription("จำนวนที่ต้องการ").setRequired(true).setMinValue(0.01))
      .addNumberOption(o => o.setName("price").setDescription("ราคาต่อหน่วยที่เสนอ (เว้นว่าง = ราคาประกาศ)").setMinValue(0.01))
      .addStringOption(o => o.setName("mode").setDescription("โหมดการเจรจา").addChoices({ name: "เจรจาเอง (direct)", value: "direct" }, { name: "บอทตัวกลาง (bot)", value: "bot" }))
      .addStringOption(o => o.setName("message").setDescription("ข้อความ/เงื่อนไขแรกถึงผู้ขาย").setMaxLength(600)))
    .addSubcommand(s => s.setName("deals").setDescription("ดีลการค้าทั้งหมดของท่าน"))
    .addSubcommand(s => s.setName("deal").setDescription("ดูสถานะดีลและบันทึกการเจรจา").addIntegerOption(o => o.setName("id").setDescription("รหัสดีลที่ต้องการดู").setRequired(true)))
    .addSubcommand(s => s.setName("counter").setDescription("เสนอราคา/จำนวนใหม่ในการเจรจา").addIntegerOption(o => o.setName("id").setDescription("รหัสดีลที่ต้องการเสนอเงื่อนไขใหม่").setRequired(true))
      .addNumberOption(o => o.setName("price").setDescription("ราคาเสนอต่อหน่วย").setRequired(true).setMinValue(0.01))
      .addNumberOption(o => o.setName("qty").setDescription("จำนวนใหม่ (เว้นว่าง = จำนวนเดิม)").setMinValue(0.01))
      .addStringOption(o => o.setName("message").setDescription("ข้อความถึงคู่สัญญา").setMaxLength(600)))
    .addSubcommand(s => s.setName("note").setDescription("บันทึกข้อความ/เงื่อนไขในดีล (ส่งถึงคู่สัญญา)")
      .addIntegerOption(o => o.setName("id").setDescription("รหัสดีลที่ต้องการบันทึกข้อความ").setRequired(true))
      .addStringOption(o => o.setName("message").setDescription("ข้อความ/เงื่อนไขที่ต้องการบันทึก").setRequired(true).setMaxLength(800)))
    .addSubcommand(s => s.setName("sign").setDescription("เซ็นสัญญาการค้าของท่านในดีลที่ตกลงราคาแล้ว").addIntegerOption(o => o.setName("id").setDescription("รหัสดีลที่ต้องการเซ็นสัญญา").setRequired(true)))
    .addSubcommand(s => s.setName("execute").setDescription("ผู้ขายส่งมอบสินค้าและรับเงิน (ระบบบันทึกเศรษฐกิจทันที)").addIntegerOption(o => o.setName("id").setDescription("รหัสดีลที่ต้องการส่งมอบสินค้า").setRequired(true)))
    .addSubcommand(s => s.setName("cancel").setDescription("ยกเลิกดีลก่อนส่งมอบ").addIntegerOption(o => o.setName("id").setDescription("รหัสดีลที่ต้องการยกเลิก").setRequired(true)))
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
  if (buttons && viewer && viewer.id !== r.seller_id && r.status === "active") {
    e.setDescription(`เสนอซื้อด้วย \`/commerce offer id:${r.id}\` เลือกโหมดเจรจาได้ (direct/bot) หรือกดปุ่มด้านล่าง`);
  }
  return e;
}
const rows = components => new ActionRowBuilder().addComponents(...components);
function dealButtons(d) {
  const b = [];
  if (d.status === "proposed" || d.status === "counter") {
    b.push(new ButtonBuilder().setCustomId(`cm:ok:${d.id}`).setLabel("ตกลงราคา (ผู้ขาย)").setStyle(ButtonStyle.Success).setEmoji("✅"));
    b.push(new ButtonBuilder().setCustomId(`cm:by:${d.id}`).setLabel("รับข้อเสนอปัจจุบัน").setStyle(ButtonStyle.Secondary).setEmoji("🤝"));
    b.push(new ButtonBuilder().setCustomId(`cm:cn:${d.id}`).setLabel("ปฏิเสธ").setStyle(ButtonStyle.Danger).setEmoji("✖"));
  }
  if (d.status === "agreed") b.push(new ButtonBuilder().setCustomId(`cm:sg:${d.id}`).setLabel("เซ็นสัญญา").setStyle(ButtonStyle.Primary).setEmoji("✍️"));
  if (d.status === "signed") b.push(new ButtonBuilder().setCustomId(`cm:ex:${d.id}`).setLabel("ผู้ขายส่งมอบ").setStyle(ButtonStyle.Success).setEmoji("📦"));
  if (!["executed", "declined", "cancelled", "expired"].includes(d.status)) b.push(new ButtonBuilder().setCustomId(`cm:cx:${d.id}`).setLabel("ยกเลิกดีล").setStyle(ButtonStyle.Secondary));
  return b.length ? rows(b) : null;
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
  const where = ["status='active'", "secret=0"];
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
  if (status === "active") {
    await q("update trade_listings set status='active', expires_at=datetime('now', ?), updated_at=datetime('now') where id=?", [`+${RC.listDays} days`, id]); // เปิดใหม่รีเซ็ตอายุประกาศ
  } else {
    await q("update trade_listings set status='closed', updated_at=datetime('now') where id=?", [id]);
  }
  await logTrade("listing_" + status, `#${id} เปลี่ยนสถานะเป็น ${status}`, { listingId: id, actorCode: g.c.code, actorId: i.user.id });
  return say(`รายการ #${id} ${status === "active" ? "กลับมาเปิดขายแล้ว" : "หยุดขายชั่วคราวแล้ว"}${status === "active" && !r.secret ? " · แจ้งช่องตลาดตามรอบอัตโนมัติถัดไป" : ""}`);
}

async function edit(i, say) {
  const g = await gate(i, say, { needEco: false }); if (g.err) return say(g.err);
  const id = i.options.getInteger("id");
  const r = (await q("select * from trade_listings where id=? and seller_id=?", [id, i.user.id]))[0];
  if (!r) return say("ไม่พบรายการของท่านด้วยรหัสนี้");
  const sets = [], args = [];
  for (const [k, v] of [["price", i.options.getNumber("price")], ["qty", i.options.getNumber("qty")], ["detail", i.options.getString("detail")], ["spec", i.options.getString("spec")], ["image_url", i.options.getString("image_url")]]) {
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
  const locked = await q("select 1 x from trade_deals where listing_id=? and status in ('signed','executed') limit 1", [id]);
  if (locked.length) return say("รายการนี้มีสัญญาที่เซ็น/ส่งมอบแล้ว จึงลบไม่ได้ (บันทึกการค้าต้องคงไว้)");
  await q("update trade_listings set status='removed', updated_at=datetime('now') where id=?", [id]);
  await logTrade("listing_remove", `ลบรายการ #${id}`, { listingId: id, actorCode: g.c.code, actorId: i.user.id });
  return say(`ลบรายการ #${id} แล้ว (ระเบียนยังอยู่ในบันทึกการค้าเพื่อตรวจสอบ) หากมีดีลค้างอยู่จะยังปิดได้ตามปกติ`);
}

// ================= ดีลและการเจรจา =================
async function makeDeal(i, say, { mode, qtyOverride = null, priceOverride = null, note = null, listingId = null } = {}) {
  const g = await gate(i, say); if (g.err) return say(g.err);
  const id = listingId ?? i.options.getInteger("id");
  const l = (await q("select * from trade_listings where id=? and status='active'", [id]))[0];
  if (!l) return say("ไม่พบรายการที่เปิดขายด้วยรหัสนี้");
  if (l.seller_id === i.user.id) return say("ไม่สามารถเสนอซื้อสินค้าของตนเองได้");
  // รายการลับ: ไม่ขึ้นในตลาดสาธารณะ แต่ผู้ขายเชิญคู่ค้าเฉพาะเจาะจงผ่าน /commerce offer รหัสรายการได้ (ทุกขั้นตอนไม่ลงฟีด)
  const block = await featc.pairFeatBlock(l.seller_code, g.c.code);
  if (block) return say(block);
  const qty = qtyOverride ?? i.options.getNumber("qty");
  const remain = l.qty - (l.qty_sold || 0);
  if (!(qty > 0)) return say("จำนวนต้องมากกว่า 0");
  if (qty > remain) return say(`สินค้าคงเหลือ ${fmt(remain)} ${l.unit} เท่านั้น (ขอ ${fmt(qty)})`);
  const unitPrice = priceOverride ?? i.options.getNumber("price") ?? l.price;
  const total = qty * unitPrice;
  const buyerEco = g.e;
  if (buyerEco.cash < total) return say(`เงินคงคลังของ ${g.c.code} มี ${usd(buyerEco.cash)} ไม่พอชำระ ${usd(total)} ลดจำนวนหรือรอรายได้เข้าก่อน`);
  const openDeals = (await q("select count(*) n from trade_deals where buyer_id=? and status in ('proposed','counter','agreed','signed')", [i.user.id]))[0].n;
  if (openDeals >= RC.maxOpenDeals) return say(`ท่านมีดีลค้าง ${openDeals} รายการ (เพดาน ${RC.maxOpenDeals}) ปิดดีลเดิมก่อน`);
  const ins = await q(`insert into trade_deals (listing_id,buyer_code,buyer_id,seller_code,seller_id,qty,unit_price,total_usd,mode,secret,status,terms,expires_at,created_at) values (?,?,?,?,?,?,?,?,?,?,?,?,datetime('now','+${RC.offerHours} hours'),datetime('now'))`,
    [l.id, g.c.code, i.user.id, l.seller_code, l.seller_id, qty, unitPrice, total, mode || "direct", l.secret, "proposed", note]);
  const dealId = ins.meta?.last_row_id || (await q("select max(id) id from trade_deals where buyer_id=?", [i.user.id]))[0].id;
  await q("insert into trade_chat (deal_id,party,via,message,price,qty) values (?,?,?,?,?,?)", [dealId, "buyer", mode || "direct", note || `เสนอซื้อ ${fmt(qty)} ${l.unit} ที่ ${usd(unitPrice)}/หน่วย รวม ${usd(total)}`, unitPrice, qty]);
  await logTrade("deal_offer", `ดีล #${dealId} เสนอซื้อ #${l.id} · ${MODE_TH[mode || "direct"]}`, { dealId, listingId: l.id, actorCode: g.c.code, actorId: i.user.id, amount: total });
  const d = (await q("select * from trade_deals where id=?", [dealId]))[0];
  const chat = await q("select * from trade_chat where deal_id=? order by id", [dealId]);
  await dm(l.seller_id, { content: `มีข้อเสนอซื้อสินค้าจาก **${g.c.code}** สู่สินค้า #${l.id} (${l.title})`, embeds: [dealEmbed(d, chat)], components: dealButtons(d) || [] }, true);
  return say({ embeds: [dealEmbed(d, chat)], content: `เสนอซื้อดีล #${dealId} แล้ว (${MODE_TH[mode || "direct"]}) · รอผู้ขายตอบรับหรือเจรจา · ดูสถานะด้วย /commerce deal id:${dealId}` });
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
  return say({ embeds: [dealEmbed(d, chat)], components: dealButtons(d) || [] });
}

async function counter(i, say) {
  const g = await gate(i, say); if (g.err) return say(g.err);
  const id = i.options.getInteger("id");
  const d = (await q("select * from trade_deals where id=? and (buyer_id=? or seller_id=?)", [id, i.user.id, i.user.id]))[0];
  if (!d) return say("ไม่พบดีลนี้");
  if (!["proposed", "counter"].includes(d.status)) return say(`ดีลสถานะ ${DEAL_TH[d.status]} ไม่สามารถเสนอราคาใหม่ได้แล้ว`);
  const price = i.options.getNumber("price"), qty = i.options.getNumber("qty") ?? d.qty;
  const total = price * qty;
  const party = d.buyer_id === i.user.id ? "buyer" : "seller";
  const msg = i.options.getString("message") || `${party === "buyer" ? "ผู้ซื้อ" : "ผู้ขาย"}เสนอใหม่ ${fmt(qty)} หน่วย ที่ ${usd(price)}/หน่วย รวม ${usd(total)}`;
  await q("update trade_deals set unit_price=?,qty=?,total_usd=?,status='counter',updated_at=datetime('now') where id=?", [price, qty, total, id]);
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
  await dm(other, { embeds: [dealEmbed(nd, chat)], components: dealButtons(nd) || [], content: botNote || `มีข้อเสนอใหม่ในดีล #${id}` }, true);
  return say({ embeds: [dealEmbed(nd, chat)], content: botNote ? botNote + "\nข้อเสนอของท่านถูกส่งถึงคู่สัญญาแล้ว" : "ส่งข้อเสนอใหม่แล้ว" });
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
  await dm(other, { embeds: [dealEmbed(d, await q("select * from trade_chat where deal_id=? order by id", [id]))], content: `📨 ข้อความจาก${party === "buyer" ? "ผู้ซื้อ" : "ผู้ขาย"}ในดีล #${id}:\n${message}` }, true);
  return say("บันทึกข้อความส่งถึงคู่สัญญาแล้ว");
}

async function signDeal(i, say) {
  const g = await gate(i, say); if (g.err) return say(g.err);
  const id = i.options.getInteger("id");
  const d = (await q("select * from trade_deals where id=? and (buyer_id=? or seller_id=?)", [id, i.user.id, i.user.id]))[0];
  if (!d) return say("ไม่พบดีลนี้");
  if (d.status !== "agreed") return say(`ดีลต้องตกลงราคาแล้ว (${DEAL_TH.agreed}) ก่อนเซ็นได้ · สถานะปัจจุบัน: ${DEAL_TH[d.status]}`);
  const buyerOk = d.buyer_id === i.user.id ? 1 : d.buyer_ok;
  const sellerOk = d.seller_id === i.user.id ? 1 : d.seller_ok;
  await q("update trade_deals set buyer_ok=?,seller_ok=?,updated_at=datetime('now') where id=?", [buyerOk, sellerOk, id]);
  await q("insert into trade_chat (deal_id,party,via,message) values (?,?,?,?)", [id, d.buyer_id === i.user.id ? "buyer" : "seller", "direct", "✍️ เซ็นสัญญาการค้าแล้ว"]);
  const nd = (await q("select * from trade_deals where id=?", [id]))[0];
  if (nd.buyer_ok && nd.seller_ok) {
    await q("update trade_deals set status='signed',signed_at=datetime('now') where id=?", [id]);
    await logTrade("deal_signed", `เซ็นสัญญาครบทั้งสองฝ่าย ดีล #${id}`, { dealId: id, amount: nd.total_usd });
    const done = (await q("select * from trade_deals where id=?", [id]))[0];
    const chat = await q("select * from trade_chat where deal_id=? order by id", [id]);
    for (const uid of [done.buyer_id, done.seller_id]) await dm(uid, { embeds: [dealEmbed(done, chat)], content: `✍️ สัญญาดีล #${id} เซ็นครบทั้งสองฝ่ายแล้ว รอผู้ขายส่งมอบด้วย /commerce execute` }, true);
    if (!done.secret) await feed.post("commerce", { embeds: [new EmbedBuilder().setColor(COL.up).setTitle("สัญญาการค้าลงนามแล้ว").setDescription(`ดีล #${id} · ${done.buyer_code} ↔ ${done.seller_code} · ${usd(done.total_usd)} (${fmt(done.qty)} หน่วย)`).setFooter({ text: "ดีลลับจะไม่ถูกประกาศในช่องนี้" }).setTimestamp()] });
    return say({ embeds: [dealEmbed(done, chat)], content: `✍️ สัญญาดีล #${id} เซ็นครบแล้ว รอผู้ขายส่งมอบ` });
  }
  return say(`ได้รับลายเซ็นของท่านแล้ว รออีกฝ่ายเซ็น (ดีล #${id})`);
}

async function execute(i, say) {
  const g = await gate(i, say); if (g.err) return say(g.err);
  const id = i.options.getInteger("id");
  const d = (await q("select * from trade_deals where id=? and seller_id=?", [id, i.user.id]))[0];
  if (!d) return say("ดีลนี้ไม่ใช่ของท่านในฐานะผู้ขาย");
  if (d.status !== "signed") return say(`ต้องเซ็นสัญญาครบก่อนส่งมอบ · สถานะ: ${DEAL_TH[d.status]}`);
  const flow = await economy.applyTradeFlow(d.seller_code, d.buyer_code, d.total_usd);
  if (flow.error) return say(flow.error);
  await q("update trade_deals set status='executed',exec_at=datetime('now'),updated_at=datetime('now') where id=?", [id]);
  await q("update trade_listings set qty_sold=qty_sold+?,updated_at=datetime('now') where id=? and status='active'", [d.qty, d.listing_id]);
  const l = (await q("select * from trade_listings where id=?", [d.listing_id]))[0];
  if (l && l.qty - (l.qty_sold || 0) <= 0) await q("update trade_listings set status='sold' where id=?", [d.listing_id]);
  await logTrade("deal_executed", `ส่งมอบดีล #${id}`, { dealId: id, listingId: d.listing_id, actorCode: d.seller_code, actorId: i.user.id, amount: d.total_usd });
  const chat = await q("select * from trade_chat where deal_id=? order by id", [id]);
  const done = (await q("select * from trade_deals where id=?", [id]))[0];
  const summary = new EmbedBuilder().setColor(COL.up).setTitle(`📦 ส่งมอบดีล #${id} เสร็จสมบูรณ์`)
    .addFields(
      { name: "มูลค่าการค้า", value: `${usd(d.total_usd)} (${fmt(d.qty)} หน่วย × ${usd(d.unit_price)})`, inline: true },
      { name: "ผู้ขายได้รับสุทธิ", value: `${usd(flow.sellerNet)} · เพิ่มทุนสำรอง ${usd(flow.reserveAdd)}`, inline: true },
      { name: "ผู้ซื้อเสียศุลกากร", value: `${usd(flow.tariff)} (${flow.tariffPct}%) เข้าคลังรัฐ`, inline: true },
    ).setFooter({ text: "บันทึกส่งออก/นำเข้าและเศรษฐกิจของทั้งสองประเทศเรียบร้อยแล้ว" }).setTimestamp();
  for (const uid of [done.buyer_id, done.seller_id]) await dm(uid, { embeds: [dealEmbed(done, chat), summary] }, true);
  if (!done.secret) await feed.post("commerce", { embeds: [summary.setDescription(`${done.seller_code} ส่งออกให้ ${done.buyer_code} · ดีล #${id}`)] });
  return say({ embeds: [summary, dealEmbed(done, chat)] });
}

async function cancel(i, say) {
  const g = await gate(i, say, { needEco: false }); if (g.err) return say(g.err);
  const id = i.options.getInteger("id");
  const d = (await q("select * from trade_deals where id=? and (buyer_id=? or seller_id=?)", [id, i.user.id, i.user.id]))[0];
  if (!d) return say("ไม่พบดีลนี้");
  if (["executed", "declined", "cancelled", "expired", "signed"].includes(d.status)) return say("ดีลนี้ปิด/เซ็นแล้ว ไม่สามารถยกเลิกได้ในขั้นตอนนี้");
  await q("update trade_deals set status='cancelled',updated_at=datetime('now') where id=?", [id]);
  await q("insert into trade_chat (deal_id,party,via,message) values (?,?,?,?)", [id, d.buyer_id === i.user.id ? "buyer" : "seller", "direct", "ยกเลิกดีลก่อนส่งมอบ"]);
  await logTrade("deal_cancel", `ยกเลิกดีล #${id}`, { dealId: id });
  await dm(d.buyer_id === i.user.id ? d.seller_id : d.buyer_id, { content: `ดีล #${id} ถูกยกเลิกโดยคู่สัญญาแล้ว` }, true);
  return say(`ยกเลิกดีล #${id} แล้ว (ไม่มีการเคลื่อนไหวทางการเงิน)`);
}

async function stats(i, say) {
  if (!(await featc.isFeatSigned(i.user.id))) return say(featc.gateText);
  const w = await economy.worldSummary();
  const pub = (await q("select count(*) n from trade_listings where status='active' and secret=0"))[0].n;
  const sec = (await q("select count(*) n from trade_listings where status='active' and secret=1"))[0].n;
  const open = (await q("select count(*) n from trade_deals where status in ('proposed','counter','agreed','signed')"))[0].n;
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
  if (act === "od" || act === "ob") {
    // ปุ่มเสนอซื้อจากหน้าสินค้า: สร้างดีลโหมด direct/bot ด้วยราคาประกาศและจำนวน 1 หน่วยเป็นตัวตั้งต้น
    const mode = act === "ob" ? "bot" : "direct";
    const l = (await q("select * from trade_listings where id=? and status='active'", [id]))[0];
    if (!l) return i.reply({ content: "สินค้านี้ปิดขายแล้ว", flags: 64 });
    if (l.secret) return i.reply({ content: "รายการนี้เป็นความลับทางการค้า: ผู้ขายจะเชิญคู่ค้าโดยตรง และจะไม่ปรากฏในช่องสาธารณะ", flags: 64 });
    if (l.seller_id === i.user.id) return i.reply({ content: "ไม่สามารถเสนอซื้อสินค้าของตนเองได้", flags: 64 });
    const say = async p => i.reply({ ...p, flags: p.flags ?? 64 }).catch(() => i.followUp({ ...p, flags: 64 }));
    await makeDeal(i, say, { mode, listingId: id, qtyOverride: 1, note: `เสนอซื้อจากปุ่มหน้าสินค้า #${id} (${MODE_TH[mode]})` });
    return true;
  }
  const d = (await q("select * from trade_deals where id=?", [id]))[0];
  if (!d) return i.reply({ content: "ไม่พบดีลนี้", flags: 64 });
  const chat = await q("select * from trade_chat where deal_id=? order by id", [id]);
  const otherId = d.buyer_id === i.user.id ? d.seller_id : d.buyer_id;
  if (["ok", "by", "cn"].includes(act)) await i.deferUpdate().catch(() => {});   // ปุ่มที่แก้ข้อความเดิม: ยอมรับ/รับข้อเสนอ/ปฏิเสธ
  switch (act) {
    case "ok": { // ผู้ขายตกลงราคา
      if (d.seller_id !== i.user.id) return i.reply({ content: "เฉพาะผู้ขายกดตกลงราคาได้", flags: 64 });
      if (!["proposed", "counter"].includes(d.status)) return i.reply({ content: `สถานะ ${DEAL_TH[d.status]} ไม่สามารถตกลงราคาได้`, flags: 64 });
      await q("update trade_deals set status='agreed',seller_ok=1,updated_at=datetime('now') where id=?", [id]);
      await q("insert into trade_chat (deal_id,party,via,message) values (?,?,?,?)", [id, "seller", d.mode, "✅ ผู้ขายตกลงราคาและเงื่อนไขปัจจุบัน"]);
      const nd = (await q("select * from trade_deals where id=?", [id]))[0];
      await dm(d.buyer_id, { embeds: [dealEmbed(nd, await q("select * from trade_chat where deal_id=? order by id", [id]))], components: dealButtons(nd) || [], content: "✅ ผู้ขายตกลงราคาแล้ว · ทั้งสองฝ่ายกดเซ็นสัญญาได้ (/commerce sign)" }, true);
      await i.update({ embeds: [dealEmbed(nd, await q("select * from trade_chat where deal_id=? order by id", [id]))], components: dealButtons(nd) || [] }).catch(() => {});
      return true;
    }
    case "by": { // ฝั่งกดปุ่มยอมรับข้อเสนอปัจจุบันของตนเอง (ทั้งคู่กดได้) · ครบสองฝั่งจึงตกลงราคา
      if (![d.buyer_id, d.seller_id].includes(i.user.id)) return i.reply({ content: "ไม่ใช่คู่สัญญาของดีลนี้", flags: 64 });
      if (!["proposed", "counter"].includes(d.status)) return i.reply({ content: "ดีลไม่อยู่ในสถานะเจรจา", flags: 64 });
      const buyerOk = d.buyer_id === i.user.id ? 1 : d.buyer_ok;
      const sellerOk = d.seller_id === i.user.id ? 1 : d.seller_ok;
      const both = buyerOk && sellerOk;
      await q("update trade_deals set buyer_ok=?,seller_ok=?,status=?,updated_at=datetime('now') where id=?", [buyerOk, sellerOk, both ? "agreed" : d.status, id]);
      await q("insert into trade_chat (deal_id,party,via,message) values (?,?,?,?)", [id, d.buyer_id === i.user.id ? "buyer" : "seller", d.mode, both ? "🤝 ทั้งสองฝ่ายยอมรับข้อเสนอปัจจุบัน · ตกลงราคาแล้ว" : "🤝 ฝ่ายนี้ยอมรับข้อเสนอปัจจุบัน รออีกฝ่ายตอบรับ"]);
      const nd = (await q("select * from trade_deals where id=?", [id]))[0];
      await dm(otherId, { embeds: [dealEmbed(nd, await q("select * from trade_chat where deal_id=? order by id", [id]))], components: dealButtons(nd) || [], content: both ? "🤝 ดีลตกลงราคาแล้ว · ทั้งสองฝ่ายกดเซ็นสัญญาได้ (/commerce sign)" : "🤝 คู่สัญญายอมรับข้อเสนอของท่านแล้ว กดรับข้อเสนอปัจจุบันเพื่อตกลงราคา" }, true);
      await i.update({ embeds: [dealEmbed(nd, await q("select * from trade_chat where deal_id=? order by id", [id]))], components: dealButtons(nd) || [] }).catch(() => {});
      return true;
    }
    case "cn": {
      if (![d.buyer_id, d.seller_id].includes(i.user.id)) return i.reply({ content: "ไม่ใช่คู่สัญญาของดีลนี้", flags: 64 });
      await q("update trade_deals set status='declined',updated_at=datetime('now') where id=?", [id]);
      await logTrade("deal_decline", `ปฏิเสธดีล #${id}`, { dealId: id, actorId: i.user.id });
      await dm(otherId, { content: `คู่สัญญาปฏิเสธข้อเสนอในดีล #${id}` }, true);
      await i.update({ embeds: [], components: [], content: `ดีล #${id} ถูกปฏิเสธแล้ว` }).catch(() => {});
      return true;
    }
    case "sg": {
      const say = async p => i.reply({ ...p, flags: 64 }).catch(() => {});
      await signDeal({ commandName: "commerce", user: i.user, options: { getInteger: () => id, getString: () => null, getNumber: () => null, getBoolean: () => null }, reply: say, followUp: say }, say);
      await i.update({ components: dealButtons((await q("select * from trade_deals where id=?", [id]))[0]) }).catch(() => {});
      return true;
    }
    case "ex": {
      const say = async p => i.reply({ ...p, flags: 64 }).catch(() => {});
      await execute({ commandName: "commerce", user: i.user, options: { getInteger: () => id, getString: () => null, getNumber: () => null, getBoolean: () => null }, reply: say, followUp: say }, say);
      await i.update({ components: [] }).catch(() => {});
      return true;
    }
    case "cx": {
      const say = async p => i.reply({ ...p, flags: 64 }).catch(() => {});
      await cancel({ commandName: "commerce", user: i.user, options: { getInteger: () => id }, reply: say, followUp: say }, say);
      return true;
    }
  }
  return false;
}

// ================= รอบอัตโนมัติ (auto channel) =================
export async function tick() {
  try {
    // 1) หมดอายุประกาศสินค้า
    const expiredL = await q("select * from trade_listings where status='active' and expires_at is not null and expires_at < datetime('now')");
    for (const r of expiredL) {
      await q("update trade_listings set status='expired',updated_at=datetime('now') where id=?", [r.id]);
      await dm(r.seller_id, { content: `รายการสินค้า #${r.id} (${r.title}) หมดอายุประกาศแล้ว · ใช้ /commerce open id:${r.id} เพื่อต่ออายุใหม่` }, true);
    }
    // 2) ดีลหมดอายุก่อนตกลง
    const expiredD = await q("select * from trade_deals where status in ('proposed','counter','agreed') and expires_at is not null and expires_at < datetime('now')");
    for (const d of expiredD) {
      await q("update trade_deals set status='expired',updated_at=datetime('now') where id=?", [d.id]);
      await logTrade("deal_expired", `ดีล #${d.id} หมดอายุ`, { dealId: d.id });
      for (const uid of [d.buyer_id, d.seller_id]) await dm(uid, { content: `ดีล #${d.id} หมดอายุโดยไม่ถึงขั้นเซ็นสัญญา จึงไม่มีผลทางการเงิน` }, true);
    }
    // 3) สรุปรายวันลงช่อง commerce (ไม่ลับ)
    const day = today();
    if ((await getMeta("commerce_digest")) !== day) {
      const pub = await q("select * from trade_listings where status='active' and secret=0 order by promo desc, id desc limit 8");
      const deals = (await q("select count(*) n, coalesce(sum(total_usd),0) v from trade_deals where status='executed' and secret=0"))[0];
      if (pub.length || deals.n > 0) {
        const e = new EmbedBuilder().setColor(COL.blue).setTitle("สรุปรายวันตลาดการค้าโลก")
          .setDescription(pub.length ? pub.map(r => `**#${r.id}** ${r.title} · ${usd(r.price)}/${r.unit} · เหลือ ${fmt(r.qty - (r.qty_sold || 0))} ${r.unit}`).join("\n").slice(0, 2400) : "ไม่มีรายการเปิดขายวันนี้")
          .addFields({ name: "ส่งมอบสะสม (เปิดเผย)", value: `${deals.n} ดีล · รวมมูลค่า ${usd(deals.v)}` });
        await feed.post("commerce", { embeds: [e] });
      }
      await setMeta("commerce_digest", day);
      // โปรโมชั่นประจำวัน
      const promos = await q("select * from trade_listings where status='active' and secret=0 and promo=1 order by id desc limit 6");
      if (promos.length) await feed.post("promo", { embeds: [new EmbedBuilder().setColor(COL.gold).setTitle("โปรโมชั่นประจำวัน · ตลาดการค้าโลก")
        .setDescription(promos.map(r => `**#${r.id}** ${r.title} · ${usd(r.price)}/${r.unit} · ผู้ขาย ${r.seller_code}`).join("\n").slice(0, 2000))
        .setFooter({ text: "ดูรายละเอียดด้วย /commerce view" }).setTimestamp()] });
    }
  } catch (e) { console.error("commerce.tick:", e.message); }
}


import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = process.cwd();
const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const backupDir = path.join(root, ".rp-bank-backup-5.0.66-commerce");
const touched = new Map();

function fail(message) { throw new Error(message); }
function read(relative) {
  const file = path.join(root, relative);
  if (!fs.existsSync(file)) fail(`ไม่พบไฟล์ ${relative} · กรุณารันสคริปต์ที่โฟลเดอร์หลักของ RP-BANK`);
  return fs.readFileSync(file, "utf8");
}
function replaceOnce(source, before, after, label) {
  const first = source.indexOf(before);
  if (first < 0) fail(`หาโค้ดเดิมไม่พบ: ${label}`);
  if (source.indexOf(before, first + before.length) >= 0) fail(`พบโค้ดเดิมซ้ำมากกว่าหนึ่งตำแหน่ง: ${label} · ยกเลิกเพื่อไม่แก้ผิดจุด`);
  return source.slice(0, first) + after + source.slice(first + before.length);
}
function stage(relative, transform) {
  let source = read(relative);
  source = transform(source);
  touched.set(relative, source);
}
function replaceFunction(source, signature, nextSignature, replacement, label) {
  const start = source.indexOf(signature);
  if (start < 0) fail(`หา function เดิมไม่พบ: ${label}`);
  const marker = `\n\n${nextSignature}`;
  const end = source.indexOf(marker, start);
  if (end < 0) fail(`หา function ถัดไปไม่พบ: ${label}`);
  if (source.indexOf(signature, start + signature.length) >= 0) fail(`พบ function ซ้ำ: ${label}`);
  return source.slice(0, start) + replacement + source.slice(end + 2);
}

const pkg = JSON.parse(read("package.json"));
if (pkg.name !== "rp-bank-bot") fail("โฟลเดอร์นี้ไม่ใช่ RP-BANK bot (package.json name ไม่ตรง)");
if (!/^5\.0\.(65|66)$/.test(String(pkg.version || ""))) {
  fail(`ตัวติดตั้งนี้รองรับต้นทาง 5.0.65 หรือ 5.0.66 เท่านั้น (พบ ${pkg.version || "ไม่ระบุ"})`);
}
const helperFile = path.join(scriptDir, "commerce-maintenance.js");
if (!fs.existsSync(helperFile)) fail("ไม่พบ commerce-maintenance.js ใน ZIP กรุณาแตกไฟล์ทั้งหมดไว้ด้วยกัน");
const helperSource = fs.readFileSync(helperFile, "utf8");

stage("commerce.js", source => {
  source = replaceOnce(source,
    'import { q, sq, dm, sendPrivate, COL, foot, sgn, fmt, getMeta, setMeta, today } from "./lib.js";\n',
    'import { q, qBatch, sq, dm, sendPrivate, COL, foot, sgn, fmt, getMeta, setMeta, today } from "./lib.js";\nimport { queueAndExpireCommerceRecords, deliverCommerceExpiryNotices, settleTradeStockOnce, recoverExecutingDeals } from "./commerce-maintenance.js";\n',
    "commerce.js imports");
  source = replaceOnce(source,
    'const DEAL_TH = { proposed: "รอผู้ขายตอบรับ", counter: "กำลังเจรจาต่อรอง", agreed: "ตกลงราคาแล้ว รอเซ็นสัญญา", signed: "เซ็นสัญญาแล้ว รอส่งมอบ", executed: "ส่งมอบเสร็จสมบูรณ์", declined: "ปฏิเสธข้อเสนอ", cancelled: "ยกเลิกแล้ว", expired: "หมดอายุอัตโนมัติ" };',
    'const DEAL_TH = { proposed: "รอผู้ขายตอบรับ", counter: "กำลังเจรจาต่อรอง", agreed: "ตกลงราคาแล้ว รอเซ็นสัญญา", signed: "เซ็นสัญญาแล้ว รอส่งมอบ", executing: "กำลังบันทึกการส่งมอบ", executed: "ส่งมอบเสร็จสมบูรณ์", declined: "ปฏิเสธข้อเสนอ", cancelled: "ยกเลิกแล้ว", expired: "หมดอายุอัตโนมัติ" };',
    "deal status labels");

  source = replaceOnce(source,
    '.addNumberOption(o => o.setName("price").setDescription("ราคาต่อหน่วย (USD)").setRequired(true).setMinValue(0.01))',
    '.addNumberOption(o => o.setName("price").setDescription("ราคาต่อหน่วย (USD)").setRequired(true).setMinValue(0.01).setMaxValue(RC.maxPrice))',
    "post price upper limit");
  source = replaceOnce(source,
    '.addNumberOption(o => o.setName("qty").setDescription("จำนวนคงเหลือที่ขายได้").setRequired(true).setMinValue(0.01))',
    '.addNumberOption(o => o.setName("qty").setDescription("จำนวนคงเหลือที่ขายได้").setRequired(true).setMinValue(0.01).setMaxValue(RC.maxQty))',
    "post quantity upper limit");
  source = replaceOnce(source,
    '.addNumberOption(o => o.setName("qty").setDescription("จำนวนที่ต้องการ").setRequired(true).setMinValue(0.01))',
    '.addNumberOption(o => o.setName("qty").setDescription("จำนวนที่ต้องการ").setRequired(true).setMinValue(0.01).setMaxValue(RC.maxQty))',
    "offer quantity upper limit");
  source = replaceOnce(source,
    '.addNumberOption(o => o.setName("price").setDescription("ราคาต่อหน่วยที่เสนอ (เว้นว่าง = ราคาประกาศ)").setMinValue(0.01))',
    '.addNumberOption(o => o.setName("price").setDescription("ราคาต่อหน่วยที่เสนอ (เว้นว่าง = ราคาประกาศ)").setMinValue(0.01).setMaxValue(RC.maxPrice))',
    "offer price upper limit");
  source = replaceOnce(source,
    '.addNumberOption(o => o.setName("price").setDescription("ราคาเสนอต่อหน่วย").setRequired(true).setMinValue(0.01))',
    '.addNumberOption(o => o.setName("price").setDescription("ราคาเสนอต่อหน่วย").setRequired(true).setMinValue(0.01).setMaxValue(RC.maxPrice))',
    "counter price upper limit");
  source = replaceOnce(source,
    '.addNumberOption(o => o.setName("qty").setDescription("จำนวนใหม่").setMinValue(0.01)).addStringOption(o => o.setName("message").setDescription("ข้อความถึงคู่สัญญา").setMaxLength(600))',
    '.addNumberOption(o => o.setName("qty").setDescription("จำนวนใหม่").setMinValue(0.01).setMaxValue(RC.maxQty)).addStringOption(o => o.setName("message").setDescription("ข้อความถึงคู่สัญญา").setMaxLength(600))',
    "counter quantity upper limit");

  source = replaceOnce(source,
    '  const price = i.options.getNumber("price"), qty = i.options.getNumber("qty");\n  const url = (i.options.getString("image_url") || "").trim();\n  if (url && !/^https?:\\/\\//i.test(url)) return say("ลิงก์รูปภาพต้องขึ้นต้นด้วย http:// หรือ https:// (วางลิงก์ตรงของรูปที่ต้องการแสดงได้)");',
    '  const price = i.options.getNumber("price"), qty = i.options.getNumber("qty");\n  if (!Number.isFinite(price) || price < 0.01 || price > RC.maxPrice) return say(`ราคาต้องอยู่ระหว่าง 0.01 ถึง ${fmt(RC.maxPrice)} USD`);\n  if (!Number.isFinite(qty) || qty < 0.01 || qty > RC.maxQty) return say(`จำนวนต้องอยู่ระหว่าง 0.01 ถึง ${fmt(RC.maxQty)}`);\n  const url = (i.options.getString("image_url") || "").trim();\n  if (url && !/^https?:\\/\\//i.test(url)) return say("ลิงก์รูปภาพต้องขึ้นต้นด้วย http:// หรือ https:// (วางลิงก์ตรงของรูปที่ต้องการแสดงได้)");',
    "post server-side value validation");

  source = replaceOnce(source,
    '  const where = ["status=\'active\'", "secret=0"];',
    '  const where = ["status=\'active\'", "secret=0", "(expires_at is null or expires_at>datetime(\'now\'))", "qty>coalesce(qty_sold,0)"];',
    "public market filters");
  source = replaceOnce(source,
    '  const r = (await q("select * from trade_listings where id=?", [id]))[0];\n  if (!r) return say("ไม่พบรายการสินค้านี้");',
    '  const r = (await q("select * from trade_listings where id=?", [id]))[0];\n  if (!r) return say("ไม่พบรายการสินค้านี้");\n  if (r.status === "active" && r.expires_at && Date.parse(String(r.expires_at).replace(" ", "T") + "Z") <= Date.now()) {\n    if (r.seller_id === i.user.id) return say("ประกาศนี้หมดอายุแล้ว ใช้ /commerce open เพื่อเปิดขายใหม่");\n    return say("ประกาศนี้หมดอายุแล้ว จึงไม่สามารถเสนอซื้อได้");\n  }',
    "view expired guard");
  source = replaceOnce(source,
    '  if (buttons && viewer && viewer.id !== r.seller_id && r.status === "active") {',
    '  const notExpired = !r.expires_at || Date.parse(String(r.expires_at).replace(" ", "T") + "Z") > Date.now();\n  if (buttons && viewer && viewer.id !== r.seller_id && r.status === "active" && notExpired && remain > 0) {',
    "listing embed stale button guard");

  const newSetStatus = String.raw`async function setStatus(i, say, status) {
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
}`;
  source = replaceFunction(source, "async function setStatus(i, say, status)", "async function edit(i, say)", newSetStatus, "replace listing status transition handler");

  source = replaceOnce(source,
    '  const r = (await q("select * from trade_listings where id=? and seller_id=?", [id, i.user.id]))[0];\n  if (!r) return say("ไม่พบรายการของท่านด้วยรหัสนี้");\n  const sets = [], args = [];',
    '  const r = (await q("select * from trade_listings where id=? and seller_id=?", [id, i.user.id]))[0];\n  if (!r) return say("ไม่พบรายการของท่านด้วยรหัสนี้");\n  if (["sold", "removed"].includes(r.status)) return say("รายการที่ขายหมดหรือลบแล้วแก้ไขไม่ได้");\n  const sets = [], args = [];',
    "edit inactive listing guard");
  source = replaceOnce(source,
    '  const newQty = i.options.getNumber("qty");\n  if (newQty != null) {',
    '  const newQty = i.options.getNumber("qty");\n  const newImage = i.options.getString("image_url");\n  if (newQty != null && (!Number.isFinite(newQty) || newQty < 0.01 || newQty > RC.maxQty)) return say(`จำนวนต้องอยู่ระหว่าง 0.01 ถึง ${fmt(RC.maxQty)}`);\n  if (newImage != null && newImage.trim() && !/^https?:\\/\\//i.test(newImage.trim())) return say("ลิงก์รูปภาพต้องขึ้นต้นด้วย http:// หรือ https://");\n  if (i.options.getNumber("price") != null && (!Number.isFinite(i.options.getNumber("price")) || i.options.getNumber("price") < 0.01 || i.options.getNumber("price") > RC.maxPrice)) return say(`ราคาต้องอยู่ระหว่าง 0.01 ถึง ${fmt(RC.maxPrice)} USD`);\n  if (newQty != null) {',
    "edit server-side validation");

  const openDealStatus = "('proposed','counter','agreed','signed')";
  if (!source.includes(openDealStatus)) fail("ไม่พบชุดสถานะดีลสำหรับเพิ่มสถานะ executing");
  source = source.replaceAll(openDealStatus, "('proposed','counter','agreed','signed','executing')");
  source = replaceOnce(source,
    '  const locked = await q("select 1 x from trade_deals where listing_id=? and status in (\'signed\',\'executed\') limit 1", [id]);',
    '  const locked = await q("select 1 x from trade_deals where listing_id=? and status in (\'signed\',\'executing\',\'executed\') limit 1", [id]);',
    "prevent removal during execution");

  source = replaceOnce(source,
    '  const l = (await q("select * from trade_listings where id=? and status=\'active\' and (?=0 or secret=0)", [id, requirePublic ? 1 : 0]))[0];',
    '  const l = (await q("select * from trade_listings where id=? and status=\'active\' and (?=0 or secret=0) and (expires_at is null or expires_at>datetime(\'now\')) and qty>coalesce(qty_sold,0)", [id, requirePublic ? 1 : 0]))[0];',
    "purchase source expiry and stock guard");
  source = replaceOnce(source,
    '  if (!(qty > 0)) return say("จำนวนต้องมากกว่า 0");',
    '  if (!Number.isFinite(qty) || qty < 0.01 || qty > RC.maxQty) return say(`จำนวนต้องอยู่ระหว่าง 0.01 ถึง ${fmt(RC.maxQty)}`);',
    "offer quantity range guard");
  source = replaceOnce(source,
    '  if (!(unitPrice > 0) || !Number.isFinite(unitPrice)) return say("ราคาต่อหน่วยต้องมากกว่า 0");',
    '  if (!Number.isFinite(unitPrice) || unitPrice < 0.01 || unitPrice > RC.maxPrice) return say(`ราคาต่อหน่วยต้องอยู่ระหว่าง 0.01 ถึง ${fmt(RC.maxPrice)} USD`);',
    "offer price range guard");

  source = replaceOnce(source,
    '  await q(`update trade_deals set unit_price=?,qty=?,total_usd=?,buyer_ok=?,seller_ok=?,status=\'counter\',updated_at=datetime(\'now\') where id=?`, [price, qty, total, accepted.buyerOk, accepted.sellerOk, id]);',
    '  if (!Number.isFinite(price) || price < 0.01 || price > RC.maxPrice || !Number.isFinite(qty) || qty < 0.01 || qty > RC.maxQty) return say(`ราคา/จำนวนเกินขอบเขตที่ระบบรองรับ (ราคาไม่เกิน ${fmt(RC.maxPrice)} USD · จำนวนไม่เกิน ${fmt(RC.maxQty)})`);\n  const changed = await q(`update trade_deals set unit_price=?,qty=?,total_usd=?,buyer_ok=?,seller_ok=?,status=\'counter\',updated_at=datetime(\'now\') where id=? and status in (\'proposed\',\'counter\') returning id`, [price, qty, total, accepted.buyerOk, accepted.sellerOk, id]);\n  if (!changed.length) return say("สถานะดีลเปลี่ยนไปแล้ว กรุณาเปิด /commerce deal เพื่อตรวจสอบก่อนเสนอใหม่");',
    "counter atomic status transition");

  source = replaceOnce(source,
    '  await q(`update trade_deals set ${signatureColumn}=1,updated_at=datetime(\'now\') where id=? and status=\'agreed\'`, [id]);',
    '  const signed = await q(`update trade_deals set ${signatureColumn}=1,updated_at=datetime(\'now\') where id=? and status=\'agreed\' and coalesce(${signatureColumn},0)=0 returning id`, [id]);\n  if (!signed.length) return say("ระบบยังไม่ได้บันทึกลายเซ็น เพราะสถานะดีลถูกเปลี่ยนหรือท่านลงนามไปแล้ว กรุณาเปิด /commerce deal ตรวจสอบ");',
    "sign atomic status transition");
  source = replaceOnce(source,
    '  if (!d) return say("ไม่พบดีลนี้");\n  if (!["proposed", "counter"].includes(d.status)) return say(`ดีลสถานะ ${DEAL_TH[d.status]} ไม่สามารถเสนอราคาใหม่ได้แล้ว`);',
    '  if (!d) return say("ไม่พบดีลนี้");\n  if (d.expires_at && Date.parse(String(d.expires_at).replace(" ", "T") + "Z") <= Date.now()) return say("ข้อเสนอนี้หมดอายุแล้ว ไม่สามารถต่อรองต่อได้");\n  if (!["proposed", "counter"].includes(d.status)) return say(`ดีลสถานะ ${DEAL_TH[d.status]} ไม่สามารถเสนอราคาใหม่ได้แล้ว`);',
    "counter rejects already-expired offers");
  source = replaceOnce(source,
    '  if (!d) return say("ไม่พบดีลนี้");\n  if (d.status !== "agreed") return say(`ดีลต้องตกลงราคาแล้ว (${DEAL_TH.agreed}) ก่อนเซ็นได้ · สถานะปัจจุบัน: ${DEAL_TH[d.status]}`);',
    '  if (!d) return say("ไม่พบดีลนี้");\n  if (d.expires_at && Date.parse(String(d.expires_at).replace(" ", "T") + "Z") <= Date.now()) return say("ดีลหมดอายุแล้ว ไม่สามารถลงนามย้อนหลังได้");\n  if (d.status !== "agreed") return say(`ดีลต้องตกลงราคาแล้ว (${DEAL_TH.agreed}) ก่อนเซ็นได้ · สถานะปัจจุบัน: ${DEAL_TH[d.status]}`);',
    "sign rejects already-expired deals");
  source = replaceOnce(source,
    '      if (!d.buyer_ok || d.seller_ok) return i.reply({ content: "ข้อเสนอนี้ถูกยอมรับ/เปลี่ยนสถานะแล้ว กรุณาเปิด /commerce deal เพื่อตรวจสอบล่าสุด", flags: 64 });',
    '      if (d.expires_at && Date.parse(String(d.expires_at).replace(" ", "T") + "Z") <= Date.now()) return i.reply({ content: "ข้อเสนอนี้หมดอายุแล้ว ไม่สามารถตอบรับย้อนหลังได้", flags: 64 });\n      if (!d.buyer_ok || d.seller_ok) return i.reply({ content: "ข้อเสนอนี้ถูกยอมรับ/เปลี่ยนสถานะแล้ว กรุณาเปิด /commerce deal เพื่อตรวจสอบล่าสุด", flags: 64 });',
    "seller button rejects already-expired offers");

  const newExecute = String.raw`async function execute(i, say) {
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
}`;
  source = replaceFunction(source, "async function execute(i, say)", "async function cancel(i, say)", newExecute, "replace delivery with atomic execution and once-only stock settlement");

  source = replaceOnce(source,
    '  await q("update trade_deals set status=\'cancelled\',updated_at=datetime(\'now\') where id=?", [id]);\n  await q("insert into trade_chat (deal_id,party,via,message) values (?,?,?,?)", [id, d.buyer_id === i.user.id ? "buyer" : "seller", "direct", "ยกเลิกดีลก่อนส่งมอบ"]);',
    '  const cancelled = await q("update trade_deals set status=\'cancelled\',updated_at=datetime(\'now\') where id=? and status in (\'proposed\',\'counter\',\'agreed\') returning id", [id]);\n  if (!cancelled.length) return say("ดีลถูกเปลี่ยนสถานะไปแล้ว กรุณาเปิด /commerce deal เพื่อตรวจสอบ");\n  await q("insert into trade_chat (deal_id,party,via,message) values (?,?,?,?)", [id, d.buyer_id === i.user.id ? "buyer" : "seller", "direct", "ยกเลิกดีลก่อนส่งมอบ"]);',
    "cancel atomic status transition");

  source = replaceOnce(source,
    '    const l = (await q("select * from trade_listings where id=? and status=\'active\'", [id]))[0];',
    '    const l = (await q("select * from trade_listings where id=? and status=\'active\' and (expires_at is null or expires_at>datetime(\'now\')) and qty>coalesce(qty_sold,0)", [id]))[0];',
    "buy button expired listing guard");
  source = replaceOnce(source,
    '  const pub = (await q("select count(*) n from trade_listings where status=\'active\' and secret=0"))[0].n;\n  const sec = (await q("select count(*) n from trade_listings where status=\'active\' and secret=1"))[0].n;',
    '  const pub = (await q("select count(*) n from trade_listings where status=\'active\' and secret=0 and (expires_at is null or expires_at>datetime(\'now\')) and qty>coalesce(qty_sold,0)"))[0].n;\n  const sec = (await q("select count(*) n from trade_listings where status=\'active\' and secret=1 and (expires_at is null or expires_at>datetime(\'now\')) and qty>coalesce(qty_sold,0)"))[0].n;',
    "commerce stats only truly available stock");

  source = replaceOnce(source,
    '    // 1) หมดอายุประกาศสินค้า\n    const expiredL = await q("select * from trade_listings where status=\'active\' and expires_at is not null and expires_at < datetime(\'now\')");\n    for (const r of expiredL) {\n      await q("update trade_listings set status=\'expired\',updated_at=datetime(\'now\') where id=?", [r.id]);\n      await dm(r.seller_id, { content: `รายการสินค้า #${r.id} (${r.title}) หมดอายุประกาศแล้ว · ใช้ /commerce open id:${r.id} เพื่อต่ออายุใหม่` }, true);\n    }\n    // 2) ดีลหมดอายุก่อนตกลง\n    const expiredD = await q("select * from trade_deals where status in (\'proposed\',\'counter\',\'agreed\') and expires_at is not null and expires_at < datetime(\'now\')");\n    for (const d of expiredD) {\n      await q("update trade_deals set status=\'expired\',updated_at=datetime(\'now\') where id=?", [d.id]);\n      await logTrade("deal_expired", `ดีล #${d.id} หมดอายุ`, { dealId: d.id });\n      for (const uid of [d.buyer_id, d.seller_id]) await dm(uid, { content: `ดีล #${d.id} หมดอายุโดยไม่ถึงขั้นเซ็นสัญญา จึงไม่มีผลทางการเงิน` }, true);\n    }',
    '    // เปลี่ยนสถานะหมดอายุและสร้าง outbox ใน D1 transaction เดียว; การส่งแจ้งเตือนมี lease/retry จึงไม่ยิงซ้ำทุกรอบ\n    await recoverExecutingDeals({ q, qBatch, dm, logTrade });\n    await queueAndExpireCommerceRecords({ qBatch, logTrade });\n    await deliverCommerceExpiryNotices({ q, dm });',
    "replace repeated expiry DM loops with durable outbox");
  source = replaceOnce(source,
    '      const pub = await q("select * from trade_listings where status=\'active\' and secret=0 order by promo desc, id desc limit 8");',
    '      const pub = await q("select * from trade_listings where status=\'active\' and secret=0 and (expires_at is null or expires_at>datetime(\'now\')) and qty>coalesce(qty_sold,0) order by promo desc,id desc limit 8");',
    "daily digest exclude stale listings");
  source = replaceOnce(source,
    '      const promos = await q("select * from trade_listings where status=\'active\' and secret=0 and promo=1 order by id desc limit 6");',
    '      const promos = await q("select * from trade_listings where status=\'active\' and secret=0 and promo=1 and (expires_at is null or expires_at>datetime(\'now\')) and qty>coalesce(qty_sold,0) order by id desc limit 6");',
    "daily promo exclude stale listings");

  return source;
});

stage("schema.js", source => replaceOnce(source,
  '  `create index if not exists ix_agent_approvals_expiry on agent_action_approvals(status,expires_at);`,\n\n];',
  `  \`create index if not exists ix_agent_approvals_expiry on agent_action_approvals(status,expires_at);\`,
  // Durable one-time notices for expired listings/deals; unique per recipient and expiry cycle.
  \`create table if not exists commerce_expiry_notices (
     id integer primary key autoincrement,
     entity_type text not null check(entity_type in ('listing','deal')),
     entity_id integer not null,
     recipient_id text not null,
     expiry_key text not null,
     content text not null,
     status text not null default 'pending' check(status in ('pending','sending','sent','failed','cancelled')),
     attempts integer not null default 0,
     next_attempt_at text not null default (datetime('now')),
     locked_at text,
     sent_at text,
     last_error text,
     created_at text default (datetime('now')),
     updated_at text default (datetime('now')),
     unique(entity_type,entity_id,recipient_id,expiry_key)
   );\`,
  \`create index if not exists ix_commerce_expiry_due on commerce_expiry_notices(status,next_attempt_at,id);\`,
  // A delivery can update seller stock only once, even after a crash/retry.
  \`create table if not exists trade_stock_settlements (
     deal_id integer primary key,
     listing_id integer not null,
     quantity real not null,
     created_at text default (datetime('now'))
   );\`,
\n];`,
  "append commerce durable outbox and stock ledger schema"));

stage("agent-core.js", source => replaceOnce(source,
  "from trade_listings l where l.status='active' and l.secret=0 and (l.title like ? escape '\\\\' or l.detail like ? escape '\\\\' or l.spec like ? escape '\\\\' or l.seller_code like ?)",
  "from trade_listings l where l.status='active' and l.secret=0 and (l.expires_at is null or l.expires_at>datetime('now')) and l.qty>coalesce(l.qty_sold,0) and (l.title like ? escape '\\\\' or l.detail like ? escape '\\\\' or l.spec like ? escape '\\\\' or l.seller_code like ?)",
  "Agent public listings exclude expired or sold-out items"));

stage("ani-database.js", source => replaceOnce(source,
  "from trade_listings where status='active' and coalesce(secret,0)=0 and qty>qty_sold",
  "from trade_listings where status='active' and coalesce(secret,0)=0 and (expires_at is null or expires_at>datetime('now')) and qty>coalesce(qty_sold,0)",
  "Ani market context excludes expired listings"));

stage("package.json", source => {
  const current = JSON.parse(source);
  if (String(current.version) === "5.0.65") current.version = "5.0.66";
  return JSON.stringify(current, null, 2) + "\n";
});

stage("CHANGELOG.md", source => {
  if (source.includes("## 5.0.66 · Global commerce expiry and settlement reliability")) return source;
  return `## 5.0.66 · Global commerce expiry and settlement reliability\n\n- เปลี่ยนการหมดอายุประกาศสินค้า/ดีลเป็น D1 outbox ที่มี unique key และ lease ป้องกันบอตหลาย instance ส่งแจ้งเตือนซ้ำ; การส่งไม่สำเร็จใช้ retry แบบหน่วงเวลาและหยุดเมื่อครบจำนวนครั้ง\n- ปิดการซื้อสินค้าเมื่อประกาศหมดอายุหรือสต็อกหมด แม้ worker ยังไม่ทันเปลี่ยนสถานะ; ใช้เงื่อนไขเดียวกันในตลาดสาธารณะ, Ani และ Agent\n- จำกัดการเปิดประกาศใหม่เฉพาะรายการที่หยุดขาย/หมดอายุและยังมีสต็อก; ห้ามเปิดรายการขายหมดหรือลบแล้ว พร้อมยกเลิกการแจ้งเตือนค้างและประกาศสถานะใหม่เมื่อเปิดสำเร็จ\n- ทำการส่งมอบดีลเป็นสถานะ executing แบบ atomic และบันทึกการตัดสต็อกต่อดีลเพียงครั้งเดียว; เพิ่ม worker กู้คืนงานที่ค้างหลัง process/เครือข่ายสะดุด\n- เพิ่มการตรวจช่วงราคา/จำนวน และทำการเปลี่ยนสถานะต่อรอง, ลงนาม และยกเลิกแบบ conditional update ป้องกันคำขอชนกัน\n\n` + source;
});

// Verify helper import target and test file are not overwritten by unrelated content.
const helperTarget = path.join(root, "commerce-maintenance.js");
const testTarget = path.join(root, "test-commerce-maintenance.test.js");
if (fs.existsSync(helperTarget) && fs.readFileSync(helperTarget, "utf8") !== helperSource) {
  fail("มี commerce-maintenance.js อยู่แล้วแต่เนื้อหาไม่ตรงกับแพตช์ · กรุณาสำรอง/ตรวจไฟล์ก่อนติดตั้ง");
}
const testSource = fs.readFileSync(path.join(scriptDir, "test-commerce-maintenance.test.js"), "utf8");

// All replacements are preflighted above; create a complete backup before writing any target.
fs.mkdirSync(backupDir, { recursive: true });
for (const relative of touched.keys()) {
  const dest = path.join(backupDir, relative);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(path.join(root, relative), dest);
}
if (fs.existsSync(helperTarget)) fs.copyFileSync(helperTarget, path.join(backupDir, "commerce-maintenance.js"));
if (fs.existsSync(testTarget)) fs.copyFileSync(testTarget, path.join(backupDir, "test-commerce-maintenance.test.js"));

for (const [relative, content] of touched) fs.writeFileSync(path.join(root, relative), content, "utf8");
fs.writeFileSync(helperTarget, helperSource, "utf8");
fs.writeFileSync(testTarget, testSource, "utf8");

console.log("ติดตั้ง RP-BANK 5.0.66 Commerce Reliability Patch เรียบร้อย");
console.log(`ไฟล์ที่แก้: ${[...touched.keys(), "commerce-maintenance.js", "test-commerce-maintenance.test.js"].join(", ")}`);
console.log(`สำรองไฟล์เดิมไว้ที่: ${path.relative(root, backupDir)}`);
console.log("ขั้นต่อไป: npm test และ deploy ตามขั้นตอนเดิม · ระบบจะสร้างตาราง D1 ใหม่อัตโนมัติเมื่อบอตเริ่มทำงาน");

// Controlled Agent actions: every write is stored as a single-use approval request.
// The model cannot execute these actions directly; only the authenticated Discord owner can approve them.
import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags, ChannelType, PermissionFlagsBits,
} from "discord.js";
import { q, ctx, COL } from "../core/lib.js";
import { TYPE_KEYS, normalizeTerms, describeTerms, TYPES, DURATION_TH } from "../economy/treaty-terms.js";
import * as coop from "../economy/coop.js";
import * as commerce from "../economy/commerce.js";
import { prepareCall } from "./agent-policy.js";
import { isCurrencyFrozen } from "../core/rest.js";

// ตัวรันคำสั่งของบอทแทนผู้ใช้ (ตั้งค่าจาก index.js) · catalog ใช้ตรวจซ้ำตอนอนุมัติ
let commandRunner = null;
export const setCommandRunner = runner => { commandRunner = runner; };
export const getCommandRunner = () => commandRunner;

const TTL_MINUTES = 15;
const MAX_PENDING_PER_USER = 6;
const MAX_ACTION_TEXT = 1800;
const snowflake = value => /^\d{17,20}$/.test(String(value || ""));
const clean = (value, max = 1800) => String(value ?? "")
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/gu, "").trim().slice(0, max);
const json = value => JSON.stringify(value);
const safeParse = value => { try { return JSON.parse(value || "{}"); } catch { return {}; } };
const money = value => `$${Number(value || 0).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;

function relatedCurrencyCodes(actionType, payload) {
  switch (actionType) {
    case "cooperation_offer":
    case "accept_cooperation": return [payload?.proposer_code, payload?.target_code];
    case "trade_offer":
    case "sign_trade":
    case "execute_trade": return [payload?.buyer_code, payload?.seller_code];
    default: return [];
  }
}

async function frozenActionCurrency(actionType, payload) {
  for (const code of [...new Set(relatedCurrencyCodes(actionType, payload).filter(Boolean).map(x => String(x).toUpperCase()))]) {
    if (await isCurrencyFrozen(code)) return code;
  }
  return null;
}

async function fetchGuildMember(guildId, userId) {
  const guild = await ctx.bot.guilds.fetch(String(guildId)).catch(() => null);
  if (!guild) return null;
  const member = await guild.members.fetch(String(userId)).catch(() => null);
  return member ? { guild, member } : null;
}

function canSendInChannel(member, channel) {
  const isThread = Boolean(channel?.isThread?.());
  const allowedType = isThread || [ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel?.type);
  if (!allowedType) return false;
  const permission = isThread ? PermissionFlagsBits.SendMessagesInThreads : PermissionFlagsBits.SendMessages;
  return Boolean(member?.permissionsIn?.(channel)?.has?.(permission));
}

const ACTION_LABELS = Object.freeze({
  send_dm: "ส่งข้อความส่วนตัว",
  send_channel_message: "เผยแพร่ข้อความในช่อง",
  cooperation_offer: "ส่งข้อเสนอความร่วมมือ",
  trade_offer: "เปิดข้อเสนอซื้อสินค้า",
  accept_cooperation: "ยอมรับข้อเสนอความร่วมมือ",
  sign_trade: "ลงนามสัญญาการค้า",
  execute_trade: "ส่งมอบสินค้าและชำระเงิน",
  run_command: "สั่งคำสั่งของบอทแทนท่าน",
});

function createActionPreview(type, p) {
  switch (type) {
    case "send_dm":
      return { title: "เตรียมส่งข้อความส่วนตัว", description: `ผู้รับ: ${p.target_label || p.target_user_id} · Discord ID: ${p.target_user_id}\n\n${p.message}` };
    case "send_channel_message":
      return { title: "เตรียมเผยแพร่ข้อความ", description: `ช่อง: ${p.channel_label || "ช่องปัจจุบัน"} (<#${p.channel_id}>)\n\n${p.message}` };
    case "cooperation_offer": {
      const terms = normalizeTerms(p.type, p.terms || {});
      return { title: `ข้อเสนอความร่วมมือ ${p.proposer_code} → ${p.target_code}`,
        description: `**${TYPES[p.type]?.th || p.type}**\n${p.detail}\n\n${describeTerms(terms, money).join("\n")}\n\nผู้รับต้องกดยอมรับแยกต่างหากก่อนข้อตกลงจะมีผล` };
    }
    case "trade_offer":
      return { title: `ข้อเสนอซื้อสินค้า #${p.listing_id}`,
        description: `**${p.listing_title}**\nผู้ซื้อ: ${p.buyer_code} · ผู้ขาย: ${p.seller_code}\nจำนวน: ${p.quantity} ${p.unit}\nราคา: ${money(p.unit_price_usd)} / ${p.unit}\nมูลค่ารวม: **${money(p.total_usd)}**\nโหมด: ${p.mode}\nข้อความ: ${p.message || "-"}\n\nผู้ขายต้องตอบรับและทั้งสองฝ่ายต้องลงนามก่อนส่งมอบ` };
    case "accept_cooperation": {
      const terms = p.terms ? safeParse(p.terms) : null;
      const impact = `\n\nผลต่อค่าเงินโดยประมาณเมื่อยอมรับ:\n• ${p.target_code}: ${Number(p.impact_target || 0).toFixed(3)}%\n• ${p.proposer_code}: ${Number(p.impact_proposer || 0).toFixed(3)}%`;
      return { title: `ยอมรับความร่วมมือ #${p.proposal_id}`,
        description: `${p.title}\nคู่สัญญา: ${p.proposer_code} → ${p.target_code}\n\n${p.detail || "ไม่มีรายละเอียดเพิ่มเติม"}${terms ? `\n\n${describeTerms(terms, money).join("\n")}` : ""}${impact}${Number(terms?.funding) > 0 ? `\n\n⚠️ การอนุมัตินี้มีเงื่อนไขทางการเงิน วงเงิน ${money(terms.funding)} ที่ระบบจะดำเนินการตามประเภทข้อตกลง` : ""}` };
    }
    case "sign_trade":
      return { title: `ลงนามดีลการค้า #${p.deal_id}`,
        description: `${p.buyer_code} ↔ ${p.seller_code}\nสินค้า: ${p.listing_title}\nจำนวน: ${p.quantity} ${p.unit}\nราคาต่อหน่วย: ${money(p.unit_price)}\nมูลค่ารวม: **${money(p.total_usd)}**\nผู้ลงนาม: ${p.signing_as}\nเงื่อนไข: ${p.terms || "ไม่มีเงื่อนไขเพิ่มเติม"}\n\nการลงนามนี้จะบันทึกลายเซ็นของบัญชีท่าน ไม่ใช่การส่งมอบหรือชำระเงิน` };
    case "execute_trade":
      return { title: `ส่งมอบดีลการค้า #${p.deal_id}`,
        description: `${p.buyer_code} ← ${p.seller_code}\nสินค้า: ${p.listing_title}\nจำนวนส่งมอบ: ${p.quantity} ${p.unit}\nราคาต่อหน่วย: ${money(p.unit_price)}\nยอดชำระ: **${money(p.total_usd)}**\nเงื่อนไข: ${p.terms || "ไม่มีเงื่อนไขเพิ่มเติม"}\n\n⚠️ เมื่ออนุมัติ ระบบจะบันทึกการค้าทางเศรษฐกิจ ตัดสต็อกผู้ขาย และลงบัญชีการชำระเงินจริงในระบบจำลอง` };
    case "run_command":
      return { title: "คำสั่งที่จะรันแทนท่าน", description: `\`${p.display}\`\n\nระบบจะรันคำสั่งนี้จริงด้วยสิทธิ์ของท่านเอง เหมือนท่านพิมพ์คำสั่งนี้ด้วยตัวเอง\nระดับ: ${p.level === "safe" ? "ปรับค่าส่วนตัว" : "เกี่ยวกับเงิน/สัญญา/ประกาศ/ความเป็นเจ้าของ"}` };
    default: return { title: "การกระทำของ Agent", description: "รายละเอียดไม่พร้อมใช้งาน" };
  }
}

async function createRequest({ guildId, userId, actionType, payload }) {
  const serialized = json(payload);
  if (serialized.length > 6000) return { ok: false, error: "รายละเอียดคำขอมีขนาดใหญ่เกินกำหนด" };
  await q("update agent_action_approvals set status='expired' where status='pending' and expires_at<=datetime('now')");
  const [pending] = await q("select count(*) as n from agent_action_approvals where guild_id=? and requester_id=? and status='pending'", [String(guildId), String(userId)]);
  if (Number(pending?.n || 0) >= MAX_PENDING_PER_USER) return { ok: false, error: `มีคำขอรออนุมัติครบ ${MAX_PENDING_PER_USER} รายการแล้ว กรุณาอนุมัติหรือปฏิเสธรายการเดิมก่อน` };
  const inserted = await q(`insert into agent_action_approvals
      (guild_id,requester_id,action_type,payload_json,status,expires_at,created_at)
    values (?,?,?,?, 'pending', datetime('now','+${TTL_MINUTES} minutes'), datetime('now')) returning id`,
  [String(guildId), String(userId), actionType, serialized]);
  const id = Number(inserted?.[0]?.id || 0);
  if (!id) return { ok: false, error: "บันทึกคำขออนุมัติไม่สำเร็จ" };
  return { ok: true, approval_id: id, status: "pending_approval", expires_in_minutes: TTL_MINUTES,
    instruction: "ยังไม่มีการดำเนินการจริง รอให้เจ้าของ Agent กดปุ่มอนุมัติใน Discord" };
}

export async function requestAgentAction({ name, args = {}, guildId, channelId, userId } = {}) {
  if (!snowflake(guildId) || !snowflake(userId)) return { ok: false, error: "ไม่สามารถยืนยันเซิร์ฟเวอร์หรือผู้ใช้ได้" };
  let actionType, payload;
  switch (name) {
    case "request_send_dm": {
      const target = String(args.target_user_id || "").trim();
      const message = clean(args.message, MAX_ACTION_TEXT);
      if (!snowflake(target) || !message) return { ok: false, error: "ต้องระบุ Discord user ID ที่ถูกต้องและข้อความ" };
      if (target === String(userId)) return { ok: false, error: "ไม่สามารถส่ง DM ถึงบัญชีของตนเองได้" };
      const targetMember = await fetchGuildMember(guildId, target);
      const recipient = targetMember?.member?.user || null;
      if (!recipient) return { ok: false, error: "ผู้รับต้องเป็นสมาชิกของเซิร์ฟเวอร์ปัจจุบันและบอทต้องเข้าถึงบัญชีได้" };
      actionType = "send_dm"; payload = { target_user_id: target, target_label: clean(recipient.tag || recipient.username || target, 100), message };
      break;
    }
    case "request_send_channel_message": {
      const message = clean(args.message, MAX_ACTION_TEXT);
      if (!message || !snowflake(channelId)) return { ok: false, error: "ไม่มีข้อความหรือช่องทางปัจจุบันไม่ถูกต้อง" };
      const [channel, actor] = await Promise.all([
        ctx.bot.channels.fetch(String(channelId)).catch(() => null), fetchGuildMember(guildId, userId),
      ]);
      if (!channel || String(channel.guildId || "") !== String(guildId) || !actor || !canSendInChannel(actor.member, channel)) {
        return { ok: false, error: "ไม่สามารถเผยแพร่ในช่องปัจจุบันได้ หรือบัญชีนี้ไม่มีสิทธิ์ส่งข้อความในช่องนั้น" };
      }
      actionType = "send_channel_message"; payload = { channel_id: String(channelId), channel_label: clean(channel.name || "ช่องปัจจุบัน", 100), message };
      break;
    }
    case "request_cooperation_offer": {
      const proposer = clean(args.proposer_code, 12).toUpperCase(), target = clean(args.target_code, 12).toUpperCase();
      const type = clean(args.type, 30), detail = clean(args.detail, 500);
      if (!TYPE_KEYS.includes(type) || !/^[A-Z0-9_-]{2,12}$/.test(proposer) || !/^[A-Z0-9_-]{2,12}$/.test(target) || proposer === target || !detail) return { ok: false, error: "รหัสประเทศ ประเภท หรือรายละเอียดข้อเสนอไม่ถูกต้อง" };
      const [source] = await q("select code,name,country,owner_id,locked,rate from currencies where code=? and coalesce(kind,'rp')='rp' limit 1", [proposer]);
      if (!source || String(source.owner_id) !== String(userId) || Number(source.locked) || !(Number(source.rate) > 0)) return { ok: false, error: "ประเทศต้นทางไม่ใช่ประเทศที่บัญชีนี้เป็นเจ้าของ หรือถูกระงับ" };
      const [dest] = await q("select code,name,country,owner_id,locked,rate from currencies where code=? and coalesce(kind,'rp')='rp' limit 1", [target]);
      if (!dest || !dest.owner_id || Number(dest.locked) || !(Number(dest.rate) > 0)) return { ok: false, error: "ไม่พบประเทศปลายทางที่เปิดใช้งานและมีเจ้าของ" };
      const requestedFunding = Number(args.funding ?? 0);
      if (!Number.isFinite(requestedFunding) || requestedFunding < 0 || requestedFunding > 1e15) {
        return { ok: false, error: "วงเงินต้องเป็นจำนวนตั้งแต่ 0 ถึง 1,000,000,000,000,000 USD" };
      }
      const terms = normalizeTerms(type, { size: args.size, duration: args.duration, depth: args.depth, funding: requestedFunding, conditions: args.conditions });
      actionType = "cooperation_offer";
      payload = { proposer_code: proposer, target_code: target, source_label: source.country || source.name || proposer, target_label: dest.country || dest.name || target,
        type, detail, terms };
      break;
    }
    case "request_trade_offer": {
      const id = Number(args.listing_id), quantity = Number(args.quantity), unitPrice = args.unit_price_usd == null ? null : Number(args.unit_price_usd);
      if (!Number.isSafeInteger(id) || id <= 0 || !Number.isFinite(quantity) || !(quantity > 0) || quantity > 1e12
        || (unitPrice != null && (!Number.isFinite(unitPrice) || !(unitPrice > 0) || unitPrice > 1e12))) {
        return { ok: false, error: "รหัสสินค้า จำนวน หรือราคาไม่ถูกต้อง หรือเกินขีดจำกัดที่อนุญาต" };
      }
      const [listing] = await q("select * from trade_listings where id=? and status='active' and secret=0", [id]);
      if (!listing) return { ok: false, error: "ไม่พบสินค้าที่เปิดขายแบบสาธารณะ รายการลับต้องใช้ช่องทางเชิญเฉพาะ" };
      if (String(listing.seller_id) === String(userId)) return { ok: false, error: "ไม่สามารถเสนอซื้อสินค้าของตนเองได้" };
      const [buyer] = await q("select code from currencies where owner_id=? and coalesce(kind,'rp')='rp' order by created_at limit 1", [String(userId)]);
      if (!buyer) return { ok: false, error: "ไม่พบบัญชีประเทศของผู้ใช้ปัจจุบัน" };
      const price = unitPrice == null ? Number(listing.price) : unitPrice;
      const totalUsd = quantity * price;
      if (!Number.isFinite(price) || !(price > 0) || !Number.isFinite(totalUsd) || totalUsd > 1e15) {
        return { ok: false, error: "มูลค่าข้อเสนอซื้อสูงเกินขอบเขตที่ระบบรองรับ" };
      }
      const reserved = Number((await q("select coalesce(sum(qty),0) n from trade_deals where listing_id=? and status in ('proposed','counter','agreed','signed')", [id]))[0]?.n || 0);
      const remain = Math.max(0, Number(listing.qty || 0) - Number(listing.qty_sold || 0) - reserved);
      if (quantity > remain) return { ok: false, error: `จำนวนที่จัดสรรได้เหลือ ${remain} ${listing.unit} เท่านั้น` };
      actionType = "trade_offer";
      payload = { listing_id: id, listing_title: clean(listing.title, 120), seller_code: listing.seller_code, buyer_code: buyer.code,
        unit: clean(listing.unit || "หน่วย", 30), quantity, unit_price_usd: price, total_usd: totalUsd,
        mode: args.mode === "bot" ? "bot" : "direct", message: clean(args.message || "ข้อเสนอซื้อผ่านอานี Agent", 600) };
      break;
    }
    case "request_accept_cooperation_offer": {
      const id = Number(args.proposal_id);
      if (!Number.isSafeInteger(id) || id <= 0) return { ok: false, error: "รหัสข้อเสนอไม่ถูกต้อง" };
      const [proposal] = await q("select id,proposer_code,target_code,target_owner,title,detail,terms,impact_target,impact_proposer,status,expires_at from coop_proposals where id=?", [id]);
      if (!proposal || String(proposal.target_owner) !== String(userId)) return { ok: false, error: "ข้อเสนอนี้ไม่ได้ส่งถึงบัญชีประเทศของผู้ใช้ปัจจุบัน" };
      const [targetCurrency] = await q("select owner_id from currencies where code=? and coalesce(kind,'rp')='rp' limit 1", [proposal.target_code]);
      if (!targetCurrency || String(targetCurrency.owner_id) !== String(userId)) return { ok: false, error: "เจ้าของประเทศปลายทางเปลี่ยนแปลงแล้ว กรุณาตรวจสอบข้อเสนอใหม่" };
      if (proposal.status !== "pending") return { ok: false, error: `ข้อเสนอนี้ไม่ได้อยู่ในสถานะรอตอบรับ (${proposal.status})` };
      if (proposal.expires_at && Date.parse(proposal.expires_at.replace(" ", "T") + "Z") <= Date.now()) return { ok: false, error: "ข้อเสนอนี้หมดเวลาตอบรับแล้ว" };
      actionType = "accept_cooperation";
      payload = { proposal_id: id, proposer_code: proposal.proposer_code, target_code: proposal.target_code, title: clean(proposal.title, 120),
        detail: clean(proposal.detail, 500), terms: proposal.terms || null, impact_target: Number(proposal.impact_target || 0), impact_proposer: Number(proposal.impact_proposer || 0) };
      break;
    }
    case "request_sign_trade_contract": {
      const id = Number(args.deal_id);
      if (!Number.isSafeInteger(id) || id <= 0) return { ok: false, error: "รหัสดีลไม่ถูกต้อง" };
      const [deal] = await q(`select d.*,l.title as listing_title,l.unit from trade_deals d left join trade_listings l on l.id=d.listing_id
        where d.id=? and (d.buyer_id=? or d.seller_id=?)`, [id, String(userId), String(userId)]);
      if (!deal) return { ok: false, error: "ไม่พบดีลที่บัญชีนี้เป็นคู่สัญญา" };
      if (deal.status !== "agreed") return { ok: false, error: `ดีลต้องอยู่ในสถานะตกลงราคาแล้วก่อนลงนาม (สถานะ ${deal.status})` };
      const buyer = String(deal.buyer_id) === String(userId);
      if (Number(buyer ? deal.buyer_signed : deal.seller_signed)) return { ok: false, error: "บัญชีนี้ลงนามในดีลนี้แล้ว" };
      actionType = "sign_trade";
      payload = { deal_id: id, buyer_code: deal.buyer_code, seller_code: deal.seller_code, listing_title: clean(deal.listing_title || "สินค้า", 120),
        quantity: Number(deal.qty), unit: clean(deal.unit || "หน่วย", 30), unit_price: Number(deal.unit_price), total_usd: Number(deal.total_usd),
        signing_as: buyer ? "ผู้ซื้อ" : "ผู้ขาย", terms: clean(deal.terms || "", 500) };
      break;
    }
    case "request_execute_trade_delivery": {
      const id = Number(args.deal_id);
      if (!Number.isSafeInteger(id) || id <= 0) return { ok: false, error: "รหัสดีลไม่ถูกต้อง" };
      const [deal] = await q(`select d.*,l.title as listing_title,l.unit from trade_deals d left join trade_listings l on l.id=d.listing_id
        where d.id=? and d.seller_id=?`, [id, String(userId)]);
      if (!deal) return { ok: false, error: "เฉพาะผู้ขายเจ้าของดีลเท่านั้นที่ส่งมอบได้" };
      if (deal.status !== "signed") return { ok: false, error: `ต้องเซ็นสัญญาครบก่อนส่งมอบ (สถานะ ${deal.status})` };
      actionType = "execute_trade";
      payload = { deal_id: id, buyer_code: deal.buyer_code, seller_code: deal.seller_code, listing_title: clean(deal.listing_title || "สินค้า", 120),
        quantity: Number(deal.qty), unit: clean(deal.unit || "หน่วย", 30), unit_price: Number(deal.unit_price), total_usd: Number(deal.total_usd), terms: clean(deal.terms || "", 500) };
      break;
    }
    case "request_run_command": {
      // เรียกจากโค้ดของเราเท่านั้น (ไม่ใช่ชื่อเครื่องมือที่โมเดลเรียกได้): args มาจาก prepareCall ที่ตรวจแล้ว และตรวจซ้ำอีกครั้งตอนอนุมัติ
      const command = clean(args.command, 160), display = clean(args.display, 300);
      const options = (Array.isArray(args.options) ? args.options : []).slice(0, 25).map(o => ({ name: clean(o?.name, 40), value: String(o?.value ?? "").slice(0, 1500) }));
      if (!command || !display) return { ok: false, error: "คำสั่งไม่ถูกต้อง" };
      actionType = "run_command"; payload = { command, options, display, level: args.level === "safe" ? "safe" : "danger" };
      break;
    }
    default: return { ok: false, error: "เครื่องมือ action นี้ไม่ได้รับอนุญาต" };
  }
  const frozenCode = await frozenActionCurrency(actionType, payload);
  if (frozenCode) return { ok: false, error: `สกุลเงิน ${frozenCode} ถูกแช่แข็งอยู่ จึงสร้างหรือดำเนินการข้อเสนอที่เกี่ยวข้องไม่ได้จนกว่าจะสิ้นสุดการพัก` };
  return createRequest({ guildId, userId, actionType, payload });
}

export async function getApprovalCard(id, guildId, userId) {
  const [row] = await q(`select * from agent_action_approvals where id=? and guild_id=? and requester_id=? and status='pending'`,
    [Number(id), String(guildId), String(userId)]);
  if (!row) return null;
  const payload = safeParse(row.payload_json);
  const preview = createActionPreview(row.action_type, payload);
  const embed = new EmbedBuilder().setColor(COL.gold).setTitle(`รออนุมัติ · ${ACTION_LABELS[row.action_type] || row.action_type}`)
    .setDescription(`${preview.title}\n\n${preview.description}`.slice(0, 3900))
    .addFields({ name: "คำขอ", value: `#${row.id} · มีอายุ ${TTL_MINUTES} นาที`, inline: true },
      { name: "ผลเมื่ออนุมัติ", value: row.action_type === "run_command" ? "รันคำสั่งนี้จริงด้วยสิทธิ์ของท่าน" : row.action_type === "execute_trade" ? "บันทึกการส่งมอบและการชำระเงิน" : row.action_type === "sign_trade" ? "บันทึกลายเซ็นของผู้ใช้" : row.action_type === "accept_cooperation" ? "ยอมรับข้อตกลงและดำเนินเงื่อนไขที่ระบุ" : "ดำเนินการตามรายละเอียดด้านบน", inline: true })
    .setFooter({ text: "ตรวจสอบคู่สัญญา ข้อความ และจำนวนเงินให้ครบก่อนอนุมัติ · มีเพียงผู้สั่งงานเท่านั้นที่กดได้" });
  const components = [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`agent:approve:${row.id}`).setLabel("อนุมัติและดำเนินการ").setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`agent:reject:${row.id}`).setLabel("ปฏิเสธ").setStyle(ButtonStyle.Danger),
  )];
  return { embeds: [embed], components };
}

async function executeApproved(row, payload, interaction = null) {
  const uid = String(row.requester_id);
  const frozenCode = await frozenActionCurrency(row.action_type, payload);
  if (frozenCode) return { ok: false, message: `สกุลเงิน ${frozenCode} ถูกแช่แข็งอยู่ คำขอที่ค้างไว้จึงดำเนินการไม่ได้จนกว่าจะสิ้นสุดการพัก` };
  switch (row.action_type) {
    case "run_command": {
      if (!commandRunner || !interaction) return { ok: false, message: "ระบบรันคำสั่งยังไม่พร้อมใช้งาน" };
      // ตรวจซ้ำกับแค็ตตาล็อกปัจจุบัน: คำสั่งอาจถูกปิดหรือเปลี่ยนตัวเลือกไปแล้วตั้งแต่ตอนขออนุมัติ
      const prepared = prepareCall(commandRunner.catalog(), { command: payload.command, options: payload.options });
      if (!prepared.ok) return { ok: false, message: `คำสั่งนี้รันไม่ได้แล้ว: ${prepared.error}` };
      const result = await commandRunner.run(interaction, prepared);
      return { ok: !!result.ok, message: clean(result.text, 1800) };
    }
    case "send_dm": {
      if (!snowflake(payload.target_user_id) || !payload.message) return { ok: false, message: "ข้อมูลผู้รับหรือข้อความไม่ถูกต้อง" };
      const targetMember = await fetchGuildMember(row.guild_id, payload.target_user_id);
      const user = targetMember?.member?.user;
      if (!user) return { ok: false, message: "ผู้รับไม่ได้อยู่ในเซิร์ฟเวอร์ปัจจุบันแล้ว หรือบอทเข้าถึงบัญชีไม่ได้" };
      await user.send({ content: clean(payload.message, MAX_ACTION_TEXT), allowedMentions: { parse: [] } });
      return { ok: true, message: `ส่งข้อความส่วนตัวถึง ${clean(user.tag || user.username, 100)} แล้ว` };
    }
    case "send_channel_message": {
      const [channel, actor] = await Promise.all([
        ctx.bot.channels.fetch(String(payload.channel_id)), fetchGuildMember(row.guild_id, uid),
      ]);
      if (!channel || String(channel.guildId || "") !== String(row.guild_id) || !actor || !canSendInChannel(actor.member, channel)) {
        return { ok: false, message: "ช่องทางเปลี่ยนแปลง หรือบัญชีนี้ไม่มีสิทธิ์ส่งข้อความในช่องดังกล่าวแล้ว" };
      }
      const sent = await channel.send({ content: clean(payload.message, MAX_ACTION_TEXT), allowedMentions: { parse: [] } });
      return { ok: true, message: `เผยแพร่ข้อความใน #${clean(channel.name || "ช่อง", 100)} แล้ว · ${sent.url}` };
    }
    case "cooperation_offer": {
      const result = await coop.createAgentOffer({ actorId: uid, proposer: payload.proposer_code, target: payload.target_code, type: payload.type,
        detail: payload.detail, size: payload.terms?.size, duration: payload.terms?.duration, depth: payload.terms?.depth,
        funding: payload.terms?.funding, conditions: payload.terms?.conditions });
      return result.ok ? { ok: true, message: `สร้างข้อเสนอความร่วมมือ #${result.id} จาก ${result.proposer} ถึง ${result.target} แล้ว · คู่สัญญาต้องยอมรับแยกต่างหาก` } : result;
    }
    case "trade_offer": {
      const result = await commerce.createDealOfferForAgent({ userId: uid, listingId: payload.listing_id, quantity: payload.quantity,
        unitPrice: payload.unit_price_usd, mode: payload.mode, message: payload.message });
      return result.ok ? { ok: true, message: `สร้างข้อเสนอซื้อดีล #${result.dealId} แล้ว · รวม ${money(result.totalUsd)} · รอผู้ขายตอบรับ` } : result;
    }
    case "accept_cooperation": {
      const result = await coop.acceptAgentOffer({ proposalId: payload.proposal_id, actorId: uid });
      return result.ok ? { ok: true, message: `ยอมรับข้อเสนอความร่วมมือ #${result.id} (${result.proposer} → ${result.target}) แล้ว` } : result;
    }
    case "sign_trade": {
      const result = await commerce.signTradeDealForAgent({ userId: uid, dealId: payload.deal_id });
      return result.ok ? { ok: true, message: `บันทึกลายเซ็นในดีล #${result.dealId} แล้ว · ${result.note}` } : result;
    }
    case "execute_trade": {
      const result = await commerce.executeTradeDeliveryForAgent({ userId: uid, dealId: payload.deal_id });
      return result.ok ? { ok: true, message: `ส่งมอบดีล #${result.dealId} แล้ว · ยอด ${money(result.totalUsd)} ถูกบันทึกในระบบเศรษฐกิจ` } : result;
    }
    default: return { ok: false, message: "ประเภทการกระทำนี้ไม่อยู่ในรายการที่อนุญาต" };
  }
}

export async function onButton(i, action, id) {
  if (!(["approve", "reject"].includes(action))) return false;
  const requestId = Number(id);
  if (!Number.isSafeInteger(requestId) || requestId <= 0) return i.reply({ content: "รหัสคำขออนุมัติไม่ถูกต้อง", flags: MessageFlags.Ephemeral });
  const [row] = await q("select * from agent_action_approvals where id=? and guild_id=?", [requestId, String(i.guildId || "")]);
  if (!row) return i.reply({ content: "ไม่พบคำขออนุมัติ หรือคำขอนี้ไม่ได้อยู่ในเซิร์ฟเวอร์ปัจจุบัน", flags: MessageFlags.Ephemeral });
  if (String(row.requester_id) !== String(i.user.id)) return i.reply({ content: "คำขอนี้เป็นของผู้สั่งงานคนอื่น มีเพียงเจ้าของ Agent เท่านั้นที่อนุมัติได้", flags: MessageFlags.Ephemeral });
  if (row.status !== "pending") return i.reply({ content: `คำขอนี้ถูกดำเนินการแล้ว (สถานะ: ${row.status})`, flags: MessageFlags.Ephemeral });
  if (action === "reject") {
    const changed = await q("update agent_action_approvals set status='rejected',approved_by=?,approved_at=datetime('now') where id=? and status='pending' returning id", [String(i.user.id), requestId]);
    if (!changed.length) return i.reply({ content: "คำขอนี้ถูกดำเนินการไปแล้ว", flags: MessageFlags.Ephemeral });
    await i.update({ content: "ปฏิเสธคำขอแล้ว · ไม่มีการดำเนินการใดเกิดขึ้น", embeds: [], components: [] });
    return true;
  }
  const claimed = await q(`update agent_action_approvals set status='executing',approved_by=?,approved_at=datetime('now')
    where id=? and status='pending' and expires_at>datetime('now') returning id`, [String(i.user.id), requestId]);
  if (!claimed.length) {
    await q("update agent_action_approvals set status='expired' where id=? and status='pending'", [requestId]);
    return i.reply({ content: "คำขอหมดอายุหรือถูกกดอนุมัติไปแล้ว กรุณาให้ Agent สร้างคำขอใหม่", flags: MessageFlags.Ephemeral });
  }
  await i.deferUpdate();
  let outcome;
  try {
    outcome = await executeApproved(row, safeParse(row.payload_json), i);
  } catch (error) {
    // Keep logs free of provider prompts, credentials, and raw action payloads.
    console.error(`[agent-action] failed id=${requestId} type=${row.action_type} code=${String(error?.code || error?.name || "ERROR").slice(0, 60)}`);
    outcome = { ok: false, message: "ดำเนินการไม่สำเร็จ ระบบไม่ยืนยันผล กรุณาตรวจสอบสถานะก่อนสั่งใหม่" };
  }
  const status = outcome?.ok ? "executed" : "failed";
  const resultText = clean(outcome?.message || (outcome?.ok ? "สำเร็จ" : "ไม่สำเร็จ"), 1800);
  await q("update agent_action_approvals set status=?,result_text=?,executed_at=datetime('now') where id=? and status='executing'", [status, resultText.slice(0, 500), requestId]);
  const color = outcome?.ok ? COL.up : COL.down;
  const embed = new EmbedBuilder().setColor(color).setTitle(`${outcome?.ok ? "ดำเนินการสำเร็จ" : "ดำเนินการไม่สำเร็จ"} · ${ACTION_LABELS[row.action_type] || row.action_type}`)
    .setDescription(`คำขอ #${requestId}\n${resultText}`.slice(0, 3900)).setFooter({ text: "สถานะนี้บันทึกในทะเบียนคำขอ Agent แล้ว" });
  await i.message.edit({ content: null, embeds: [embed], components: [], allowedMentions: { parse: [] } }).catch(() => {});
  return true;
}

export const _agentActionsTest = { ACTION_LABELS, createActionPreview, snowflake, clean, TTL_MINUTES, MAX_PENDING_PER_USER };

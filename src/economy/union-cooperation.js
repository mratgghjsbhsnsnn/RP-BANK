// Collective cooperation agreements for unions plus ordinary bilateral offers from a union.
import {
  SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle,
} from "discord.js";
import { ctx, q, qBatch, sq, dm, COL, foot, unix } from "../core/lib.js";
import { syncEconomicNetworkEdges } from "./economic-network.js";
import { createUnionOffer, addTermOptions, readTermOptions, KIND_CHOICES, CoopRefusal } from "./coop.js";
import {
  buildSignerRoster, selectSourceMembers, decideSigner, summarizeSigners,
  collectiveOutcome, beneficiaryCodes,
} from "./union-cooperation-core.js";
import * as rest from "../core/rest.js";

const EXPIRES_HOURS = 72;
const e = value => String(value || "").replace(/[<>]/g, "").slice(0, 100);
const eph = { flags: 64 };
const hasSource = side => side === "source" || side === "both";
const hasTarget = side => side === "target" || side === "both";

async function loadContract(id) {
  return (await q(`select c.*,u.name as source_name,t.name as target_name,t.kind as target_currency_kind
    from union_cooperation_contracts c
    left join currencies u on u.code=c.source_union_code
    left join currencies t on t.code=c.target_code
    where c.id=?`, [id]))[0] || null;
}
async function loadSigners(id) {
  return q("select * from union_cooperation_signers where contract_id=? order by case side when 'source' then 0 when 'both' then 1 else 2 end, country, signer_id", [id]);
}
async function contractHasPausedParticipant(contract) {
  if (await rest.isCurrencyFrozen(contract.target_code)) return true;
  const members = await q("select member_code from union_cooperation_signers where contract_id=? and member_code is not null", [contract.id]);
  for (const member of members) if (await rest.isCurrencyFrozen(member.member_code)) return true;
  return false;
}
function statusText(status) {
  return ({ pending: "รอลงนาม", accepted: "มีผลแล้ว", declined: "ไม่ผ่าน/ไม่มีผู้เข้าร่วม", expired: "หมดอายุ", cancelled: "ถอนข้อเสนอแล้ว" })[status] || status;
}
function scopeText(scope) {
  return scope === "selected" ? "เฉพาะประเทศที่เลือก" : "ทุกประเทศสมาชิก";
}
function sheet(contract, signers) {
  const tally = summarizeSigners(signers);
  const sourceSigners = signers.filter(s => hasSource(s.side));
  const targetSigners = signers.filter(s => hasTarget(s.side));
  const beneficiaries = beneficiaryCodes(signers);
  const done = contract.status !== "pending";
  const color = contract.status === "accepted" ? COL.up : contract.status === "declined" ? COL.down : contract.status === "pending" ? COL.gold : COL.gray;
  const lines = signers.slice(0, 18).map(s => {
    const icon = s.status === "signed" ? "✅" : s.status === "declined" ? "❌" : "⏳";
    const sideLabel = hasSource(s.side) && hasTarget(s.side) ? "ทั้งสองฝ่าย" : hasSource(s.side) ? "สมาชิกสหภาพ" : "ฝ่ายเป้าหมาย";
    return `${icon} ${e(s.country || s.signer_id)} · <@${s.signer_id}> · ${sideLabel}`;
  });
  if (signers.length > 18) lines.push(`และผู้ลงนามอีก ${signers.length - 18} คน`);
  const targetType = contract.target_currency_kind === "union" ? "สหภาพเป้าหมาย" : "ประเทศเป้าหมาย";
  const selectedNames = sourceSigners.map(s => e(s.country || s.member_code || s.signer_id));
  const benefitText = contract.status === "accepted"
    ? (beneficiaries.length ? beneficiaries.join(", ") : selectedNames.filter((_, idx) => sourceSigners[idx]?.status === "signed").join(", "))
    : "จะกำหนดจากประเทศสมาชิกต้นทางที่ลงนาม เมื่อสัญญามีผล";
  const scopeNote = contract.signing_scope === "selected"
    ? "เฉพาะสมาชิกต้นทางที่อยู่ในรายชื่อและลงนามเท่านั้นที่เป็นผู้รับสิทธิประโยชน์ ผู้ปฏิเสธหรือไม่ลงนามจะไม่ได้รับสิทธิประโยชน์จากสัญญานี้"
    : "สมาชิกต้นทางทุกประเทศและฝ่ายเป้าหมายต้องลงนามครบ สัญญาจึงมีผล หากผู้มีสิทธิ์คนใดปฏิเสธ สัญญาจะไม่เกิดผล";
  const embed = new EmbedBuilder().setColor(color)
    .setTitle(`สัญญาความร่วมมือสหภาพ #${contract.id}`)
    .setDescription(`**${e(contract.source_name || contract.source_union_code)} (${contract.source_union_code})** เสนอความร่วมมือกับ **${e(contract.target_name || contract.target_code)} (${contract.target_code})**\n\nสัญญานี้เป็นกรอบความร่วมมือทางเศรษฐกิจ การค้า การลงทุน การประสานนโยบาย และการแลกเปลี่ยนข้อมูล การทำธุรกรรมหรือโครงการแต่ละครั้งยังต้องผ่านขั้นตอนของระบบที่เกี่ยวข้อง`)
    .addFields(
      { name: "สถานะ", value: statusText(contract.status), inline: true },
      { name: "การลงนาม", value: `${tally.signed}/${tally.total} คน · รอ ${tally.pending} · ปฏิเสธ ${tally.declined}`, inline: true },
      { name: "รูปแบบการเข้าร่วม", value: scopeText(contract.signing_scope), inline: true },
      { name: targetType, value: `${e(contract.target_name || contract.target_code)} (${contract.target_code})`, inline: true },
      { name: "เงื่อนไขและสิทธิประโยชน์", value: scopeNote.slice(0, 1000), inline: false },
      { name: "ประเทศสมาชิกต้นทางที่ลงนาม", value: (contract.status === "accepted" ? benefitText : `${sourceSigners.filter(s => s.status === "signed").map(s => e(s.country || s.member_code || s.signer_id)).join(", ") || "ยังไม่มี"}${contract.signing_scope === "selected" ? `\nรายชื่อที่ได้รับเชิญ: ${selectedNames.join(", ") || "-"}` : ""}`).slice(0, 1000), inline: false },
      { name: "ผู้มีสิทธิ์ลงนาม", value: lines.join("\n").slice(0, 1000) || "ไม่มีผู้ลงนาม", inline: false },
      { name: "กำหนดเวลา", value: contract.expires_at ? `<t:${unix(contract.expires_at)}:F> · <t:${unix(contract.expires_at)}:R>` : "ไม่กำหนด", inline: true },
    )
    .setFooter({ text: done ? `สัญญา${statusText(contract.status)} · เก็บประวัติไว้ในทะเบียน` : "กดลงนามหรือปฏิเสธในแผ่นสัญญานี้ · การลงนามไม่สร้างเงินหรือ GDP ขึ้นทันที" })
    .setTimestamp(new Date(contract.created_at ? `${contract.created_at.replace(" ", "T")}Z` : Date.now()));
  const components = done ? [] : [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`uc:s:${contract.id}`).setLabel("ลงนามรับรอง").setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`uc:d:${contract.id}`).setLabel("ปฏิเสธสัญญา").setStyle(ButtonStyle.Danger),
  )];
  return { embeds: [embed], components, allowedMentions: { parse: [] } };
}

async function refreshSheet(id, message = null) {
  const contract = await loadContract(id);
  if (!contract) return false;
  const signers = await loadSigners(id);
  const payload = sheet(contract, signers);
  try {
    if (message) return await message.edit(payload);
    if (!contract.channel_id || !contract.message_id || !ctx?.bot) return false;
    const channel = await ctx.bot.channels.fetch(contract.channel_id);
    const stored = await channel?.messages?.fetch(contract.message_id);
    if (!stored) return false;
    await stored.edit(payload);
    return true;
  } catch (error) {
    console.error(`[union-cooperation] refresh #${id}:`, error?.message || error);
    return false;
  }
}

/** Atomically resolves a pending group contract using the selected signing policy. */
async function resolveContract(id, scopeMode = "all", expired = false) {
  const mode = scopeMode === "selected" ? "selected" : "all";
  if (mode === "all") {
    const rejected = await q(`update union_cooperation_contracts set status='declined',updated_at=datetime('now')
      where id=? and status='pending' and exists(
        select 1 from union_cooperation_signers s where s.contract_id=? and s.status='declined'
      ) returning id`, [id, id]);
    if (rejected.length) return "declined";
    const accepted = await q(`update union_cooperation_contracts set status='accepted',signed_at=datetime('now'),updated_at=datetime('now')
      where id=? and status='pending' and required_signatures>0 and not exists(
        select 1 from union_cooperation_signers s where s.contract_id=? and s.status<>'signed'
      ) returning id`, [id, id]);
    if (accepted.length) return "accepted";
  } else {
    const targetRejected = await q(`update union_cooperation_contracts set status='declined',updated_at=datetime('now')
      where id=? and status='pending' and exists(
        select 1 from union_cooperation_signers s where s.contract_id=? and s.side in ('target','both') and s.status='declined'
      ) returning id`, [id, id]);
    if (targetRejected.length) return "declined";
    const accepted = await q(`update union_cooperation_contracts set status='accepted',signed_at=datetime('now'),updated_at=datetime('now')
      where id=? and status='pending'
        and exists(select 1 from union_cooperation_signers s where s.contract_id=? and s.side in ('source','both') and s.status='signed')
        and not exists(select 1 from union_cooperation_signers s where s.contract_id=? and s.side in ('target','both') and s.status<>'signed')
        and (?=1 or not exists(select 1 from union_cooperation_signers s where s.contract_id=? and s.side in ('source','both') and s.status='pending'))
      returning id`, [id, id, id, expired ? 1 : 0, id]);
    if (accepted.length) return "accepted";
    const noBeneficiary = await q(`update union_cooperation_contracts set status='declined',updated_at=datetime('now')
      where id=? and status='pending'
        and not exists(select 1 from union_cooperation_signers s where s.contract_id=? and s.side in ('source','both') and s.status='signed')
        and not exists(select 1 from union_cooperation_signers s where s.contract_id=? and s.side in ('source','both') and s.status='pending')
      returning id`, [id, id, id]);
    if (noBeneficiary.length) return "declined";
  }
  if (expired) {
    await q("update union_cooperation_contracts set status='expired',updated_at=datetime('now') where id=? and status='pending'", [id]);
    return "expired";
  }
  return "pending";
}

async function syncAcceptedNetwork(id) {
  try { await syncEconomicNetworkEdges({ force: true }); }
  catch (error) { console.error(`[union-cooperation] network sync #${id}:`, error?.message || error); }
}

async function createContract(i, say) {
  const targetInput = String(i.options.getString("target") || "").trim();
  const scopeMode = i.options.getString("scope") || "all";
  const memberInput = String(i.options.getString("members") || "").trim();
  if (!targetInput) return say("กรุณาระบุประเทศหรือสหภาพเป้าหมาย");
  if (!["all", "selected"].includes(scopeMode)) return say("รูปแบบการเข้าร่วมไม่ถูกต้อง กรุณาเลือกทุกประเทศหรือเฉพาะประเทศที่เลือก");
  const memberships = await q(`select c.code as union_code,c.name,c.owner_id,c.locked,c.rate,
      coalesce(max(m.joined_at),'') as joined_at
    from currencies c left join union_members m on m.union_code=c.code and m.user_id=? and m.status='active'
    where c.kind='union' and c.locked=0 and c.rate>0 and (c.owner_id=? or m.user_id=?)
    group by c.code,c.name,c.owner_id,c.locked,c.rate
    order by case when c.owner_id=? then 1 else 0 end desc,joined_at desc,c.code`,
    [i.user.id, i.user.id, i.user.id, i.user.id]);
  if (!memberships.length) return say("คำสั่งนี้ใช้ได้เฉพาะผู้สร้างหรือสมาชิกที่ลงทะเบียนอยู่ในสหภาพที่เปิดใช้งาน");
  const sourceInput = String(i.options.getString("from") || "").trim().toUpperCase();
  const source = sourceInput ? memberships.find(row => row.union_code.toUpperCase() === sourceInput) : memberships[0];
  if (!source) return say("ท่านไม่มีสิทธิ์เสนอความร่วมมือในนามสหภาพต้นทางที่เลือก");
  const matches = await q(`select code,name,country,owner_id,locked,rate,coalesce(kind,'rp') as kind
    from currencies where coalesce(kind,'rp') in ('rp','union') and
      (upper(code)=upper(?) or lower(coalesce(country,''))=lower(?) or lower(coalesce(name,''))=lower(?))
    order by case when upper(code)=upper(?) then 0 else 1 end,code limit 3`, [targetInput, targetInput, targetInput, targetInput]);
  if (matches.length > 1 && !matches.some(row => row.code.toUpperCase() === targetInput.toUpperCase())) return say(`พบชื่อประเทศ/สหภาพซ้ำกัน กรุณาระบุรหัสสกุลเงินให้ชัดเจน: ${matches.map(row => `${row.code} (${row.country || row.name})`).join(", ")}`);
  const target = matches[0];
  if (!target || !target.owner_id || target.locked || !(Number(target.rate) > 0)) return say("ไม่พบประเทศหรือสหภาพเป้าหมายที่เปิดใช้งานและมีผู้รับผิดชอบ");
  if (target.code === source.union_code) return say("ไม่สามารถทำสัญญาร่วมมือกับสหภาพของตนเองได้");
  const [existing] = await q("select id from union_cooperation_contracts where source_union_code=? and target_code=? and status='pending' limit 1", [source.union_code, target.code]);
  if (existing) return say(`มีสัญญาความร่วมมือ #${existing.id} ระหว่าง ${source.union_code} และ ${target.code} ที่กำลังรอลงนามอยู่แล้ว`);

  const memberQuery = `select m.user_id,m.country,
      coalesce(m.member_code,(select c.code from currencies c where coalesce(c.kind,'rp')='rp'
        and (upper(c.code)=upper(m.country) or lower(coalesce(c.country,''))=lower(m.country))
        order by case when c.owner_id=m.user_id then 0 else 1 end,c.code limit 1)) as member_code
    from union_members m where m.union_code=? and m.status='active'`;
  const [allSourceMembers, targetMembers] = await Promise.all([
    q(memberQuery, [source.union_code]),
    target.kind === "union" ? q(memberQuery, [target.code]) : Promise.resolve([]),
  ]);
  if (!allSourceMembers.length) return say("สหภาพนี้ยังไม่มีสมาชิกที่ลงทะเบียน จึงไม่สามารถเปิดสัญญาร่วมได้");
  if (target.owner_id === i.user.id || targetMembers.some(member => member.user_id === i.user.id)) return say("ไม่สามารถเสนอความร่วมมือให้สหภาพหรือประเทศที่ท่านเป็นผู้แทนอยู่ได้");
  let sourceMembers = allSourceMembers;
  if (scopeMode === "selected") {
    const selected = selectSourceMembers(allSourceMembers, memberInput);
    if (!selected.ok) {
      if (selected.reason === "selection_required") return say("กรุณาระบุรหัสสกุลเงินหรือชื่อประเทศสมาชิกที่ต้องการเชิญ เช่น ZRF, ABC");
      if (selected.reason === "selection_limit") return say("เลือกประเทศสมาชิกได้ไม่เกิน 25 ประเทศต่อสัญญา");
      return say(`ไม่พบสมาชิกที่ตรงกับรายการต่อไปนี้: ${selected.unknown.join(", ")} กรุณาตรวจสอบรหัสสกุลเงินหรือชื่อประเทศ`);
    }
    sourceMembers = selected.members;
  }
  // All scope needs every source member to resolve into the economy graph;
  // selected scope validates only invited countries, not uninvolved members.
  const unlinkedMembers = sourceMembers.filter(member => !member.member_code);
  if (unlinkedMembers.length) return say(`ประเทศสมาชิกต่อไปนี้ยังไม่มีรหัสสกุลเงินเชื่อมกับสหภาพ: ${unlinkedMembers.map(m => m.country).join(", ")} กรุณาเชื่อมข้อมูลสมาชิกก่อน เพื่อให้ระบบมอบสิทธิประโยชน์และเชื่อมโครงข่ายเศรษฐกิจได้ถูกต้อง`);

  const roster = buildSignerRoster({ sourceMembers, targetMembers, targetOwnerId: target.owner_id });
  if (!roster.some(s => hasSource(s.side))) return say("ไม่พบสมาชิกต้นทางที่มีสิทธิ์ลงนามในสัญญานี้");
  if (!roster.some(s => hasTarget(s.side))) return say("ไม่พบผู้แทนฝ่ายเป้าหมายที่มีสิทธิ์ลงนาม");
  const expires = new Date(Date.now() + EXPIRES_HOURS * 3600e3).toISOString().slice(0, 19).replace("T", " ");
  const inserted = await q(`insert into union_cooperation_contracts
    (source_union_code,target_code,target_kind,proposer_id,signing_scope,status,expires_at,required_signatures)
    values (?,?,?,?,?,'pending',?,?) returning id`, [source.union_code, target.code, target.kind, i.user.id, scopeMode, expires, roster.length]);
  const id = inserted[0]?.id;
  if (!id) return say("สร้างสัญญาไม่สำเร็จ กรุณาลองอีกครั้ง");
  try {
    const signerStatements = roster.map(s => {
      const proposerSigned = s.user_id === i.user.id && hasSource(s.side);
      return `insert or ignore into union_cooperation_signers
        (contract_id,signer_id,side,country,member_code,is_owner,status,decided_at)
        values (${Number(id)},${sq(s.user_id)},${sq(s.side)},${sq(s.country)},${s.member_code ? sq(s.member_code) : "NULL"},${s.is_owner ? 1 : 0},${sq(proposerSigned ? "signed" : "pending")},${proposerSigned ? "datetime('now')" : "NULL"})`;
    });
    for (let offset = 0; offset < signerStatements.length; offset += 100) await qBatch(signerStatements.slice(offset, offset + 100));
    const full = await loadContract(id);
    const signers = await loadSigners(id);
    const message = await say(sheet(full || { source_union_code: source.union_code, target_code: target.code, signing_scope: scopeMode }, signers));
    if (!message?.id) throw new Error("Discord ไม่ส่งกลับ message id ของสัญญา");
    await q("update union_cooperation_contracts set message_id=?,channel_id=? where id=?", [message.id, message.channelId, id]);
    return true;
  } catch (error) {
    await q("update union_cooperation_contracts set status='cancelled',updated_at=datetime('now') where id=? and status='pending'", [id]).catch(() => {});
    console.error(`[union-cooperation] create #${id}:`, error?.message || error);
    throw error;
  }
}

async function createUnionOfferCommand(i, say) {
  let termsInput;
  try { termsInput = readTermOptions(i); } catch (e) { if (e instanceof CoopRefusal) return say(e.message); throw e; }
  const result = await createUnionOffer({
    actorId: i.user.id,
    target: i.options.getString("target"),
    unionCode: i.options.getString("from"),
    kind: i.options.getString("kind"),
    detail: i.options.getString("detail"),
    size: termsInput.size || "moderate",
    termsInput,
  });
  if (!result.ok) return say(result.message || "ไม่สามารถส่งข้อเสนอความร่วมมือจากสหภาพได้");
  return say(`ส่งข้อเสนอความร่วมมือจากสหภาพ ${result.unionCode} ไปยังประเทศ ${result.targetCode} แล้ว · เลขข้อเสนอ #${result.id}\nประเทศปลายทางจะได้รับข้อเสนอแบบเดียวกับความร่วมมือระหว่างประเทศทั่วไป และต้องกดยอมรับก่อนจึงเกิดผลต่อค่าเงินและโครงข่ายเศรษฐกิจ\nดูเงื่อนไขและผลวิเคราะห์ได้ด้วย /coop view id:${result.id}`);
}

async function listContracts(i, say) {
  const rows = await q(`select distinct c.* from union_cooperation_contracts c
    join union_cooperation_signers s on s.contract_id=c.id
    where s.signer_id=? or c.proposer_id=?
    order by c.id desc limit 12`, [i.user.id, i.user.id]);
  const unionOffers = await q(`select p.id,p.proposer_code,p.target_code,p.title,p.status,p.expires_at
    from coop_proposals p join currencies src on src.code=p.proposer_code and src.kind='union'
    left join currencies dst on dst.code=p.target_code
    where src.owner_id=? or exists(select 1 from union_members m where m.union_code=src.code and m.user_id=? and m.status='active')
       or dst.owner_id=?
    order by p.id desc limit 8`, [i.user.id, i.user.id, i.user.id]);
  if (!rows.length && !unionOffers.length) return say("ยังไม่มีสัญญาหรือข้อเสนอความร่วมมือของสหภาพที่เกี่ยวข้องกับท่าน");
  const lines = [
    ...rows.map(c => `**สัญญาหมู่ #${c.id}** ${c.source_union_code} → ${c.target_code} · ${scopeText(c.signing_scope)} · ${statusText(c.status)}${c.status === "pending" ? ` · ถึง <t:${unix(c.expires_at)}:R>` : ""}`),
    ...unionOffers.map(p => `**ข้อเสนอเดี่ยว #${p.id}** ${p.proposer_code} → ${p.target_code} · ${p.title} · ${statusText(p.status)}${p.status === "pending" ? ` · ถึง <t:${unix(p.expires_at)}:R>` : ""}`),
  ];
  return say({ embeds: [{ color: COL.blue, title: "สัญญาและข้อเสนอความร่วมมือของสหภาพ", description: lines.join("\n").slice(0, 3800), footer: { text: foot() } }] });
}

async function cancelContract(i, say) {
  const id = i.options.getInteger("id");
  const result = await q("update union_cooperation_contracts set status='cancelled',updated_at=datetime('now') where id=? and proposer_id=? and status='pending' returning id", [id, i.user.id]);
  if (!result.length) return say("ไม่พบสัญญาที่รอลงนามซึ่งท่านเป็นผู้เปิด หรือสัญญานี้ดำเนินการแล้ว");
  await refreshSheet(id);
  return say(`ถอนสัญญาความร่วมมือ #${id} แล้ว และปิดการลงนามเรียบร้อย`);
}

async function cancelUnionOffer(i, say) {
  const id = i.options.getInteger("id");
  const [proposal] = await q(`select p.id,p.proposer_code,p.target_code,p.title,p.status,p.created_by,
      c.owner_id as union_owner,c.kind as proposer_kind
    from coop_proposals p join currencies c on c.code=p.proposer_code
    where p.id=?`, [id]);
  if (!proposal || proposal.proposer_kind !== "union") return say("ไม่พบข้อเสนอจากสหภาพตามหมายเลขนี้");
  if (proposal.status !== "pending") return say(`ข้อเสนอ #${id} ดำเนินการแล้ว สถานะปัจจุบัน: ${statusText(proposal.status)}`);
  const authorized = String(proposal.created_by || "") === String(i.user.id)
    || String(proposal.union_owner || "") === String(i.user.id);
  if (!authorized) return say("เฉพาะผู้เสนอข้อเสนอหรือผู้สร้างสหภาพต้นทางเท่านั้นที่ถอนข้อเสนอนี้ได้");
  const changed = await q("update coop_proposals set status='cancelled',decided_at=datetime('now') where id=? and status='pending' returning id", [id]);
  if (!changed.length) return say("ข้อเสนอนี้ถูกดำเนินการไปแล้ว จึงถอนซ้ำไม่ได้");
  const [target] = await q("select owner_id from currencies where code=?", [proposal.target_code]);
  if (target?.owner_id) {
    try { await dm(target.owner_id, { content: `ข้อเสนอความร่วมมือ #${id} จากสหภาพ ${proposal.proposer_code} เรื่อง “${proposal.title}” ถูกถอนแล้ว จึงไม่มีผลต่ออัตราแลกเปลี่ยน` }); }
    catch (error) { console.warn(`[union-cooperation] notify cancellation #${id}:`, error?.message || error); }
  }
  return say(`ถอนข้อเสนอจากสหภาพ #${id} ระหว่าง ${proposal.proposer_code} → ${proposal.target_code} เรียบร้อยแล้ว`);
}

export const commands = [
  new SlashCommandBuilder().setName("union-cooperation").setDescription("Offer a collective cooperation agreement from your union to a country or another union")
    .addStringOption(o => o.setName("target").setDescription("Target country or union (currency code or exact name)").setRequired(true).setMaxLength(50).setAutocomplete(true))
    .addStringOption(o => o.setName("from").setDescription("Source union (optional; defaults to your primary union)").setMaxLength(8).setAutocomplete(true))
    .addStringOption(o => o.setName("scope").setDescription("Who is invited to sign and receive benefits").addChoices(
      { name: "All union member countries", value: "all" },
      { name: "Selected member countries", value: "selected" },
    ))
    .addStringOption(o => o.setName("members").setDescription("Required for selected scope: comma-separated member currency codes or country names").setMaxLength(400)),
  addTermOptions(new SlashCommandBuilder().setName("union-offer").setDescription("Send an ordinary bilateral cooperation offer from your union to a country")
    .addStringOption(o => o.setName("target").setDescription("Target country currency code").setRequired(true).setMaxLength(8).setAutocomplete(true))
    .addStringOption(o => o.setName("kind").setDescription("Type of cooperation").setRequired(true).addChoices(...Object.entries(KIND_CHOICES).map(([value, k]) => ({ name: k[0], value }))))
    .addStringOption(o => o.setName("detail").setDescription("Proposal details").setRequired(true).setMaxLength(500))
    .addStringOption(o => o.setName("from").setDescription("Source union (optional; defaults to your primary union)").setMaxLength(8).setAutocomplete(true))),
  new SlashCommandBuilder().setName("union-agreement").setDescription("View or manage your union cooperation agreements")
    .addSubcommand(s => s.setName("list").setDescription("List agreements involving you"))
    .addSubcommand(s => s.setName("cancel").setDescription("Withdraw a pending collective agreement you opened")
      .addIntegerOption(o => o.setName("id").setDescription("Agreement number").setRequired(true).setMinValue(1)))
    .addSubcommand(s => s.setName("cancel-offer").setDescription("Withdraw a pending bilateral offer sent by your union")
      .addIntegerOption(o => o.setName("id").setDescription("Offer number").setRequired(true).setMinValue(1))),
];

export async function autocomplete(i) {
  try {
    const focusedOption = i.options.getFocused(true);
    const focused = String(focusedOption?.value || "").trim().toLowerCase();
    let rows;
    if (focusedOption?.name === "from") {
      rows = await q(`select c.code,c.name,c.country from currencies c
        where c.kind='union' and c.locked=0 and c.rate>0 and (
          c.owner_id=? or exists(select 1 from union_members m where m.union_code=c.code and m.user_id=? and m.status='active')
        ) order by c.code limit 200`, [i.user.id, i.user.id]);
    } else if (i.commandName === "union-offer") {
      rows = await q(`select code,name,country from currencies where coalesce(kind,'rp')='rp'
        and owner_id is not null and locked=0 and rate>0 order by code limit 500`);
    } else {
      rows = await q(`select code,name,country from currencies where coalesce(kind,'rp') in ('rp','union')
        and owner_id is not null and locked=0 and rate>0 order by code limit 500`);
    }
    const choices = rows.filter(row => !focused || row.code.toLowerCase().includes(focused)
      || String(row.name || "").toLowerCase().includes(focused)
      || String(row.country || "").toLowerCase().includes(focused)).slice(0, 25)
      .map(row => ({ name: `${row.code} · ${row.name || row.country || row.code}${row.country ? ` (${row.country})` : ""}`.slice(0, 100), value: row.code }));
    await i.respond(choices);
  } catch (error) {
    console.error("union-cooperation.autocomplete:", error?.message || error);
    await i.respond([]).catch(() => {});
  }
}

export async function handle(i, say) {
  if (i.commandName === "union-cooperation") return createContract(i, say);
  if (i.commandName === "union-offer") return createUnionOfferCommand(i, say);
  if (i.commandName !== "union-agreement") return false;
  const sub = i.options.getSubcommand(false);
  if (sub === "list") return listContracts(i, say);
  if (sub === "cancel") return cancelContract(i, say);
  if (sub === "cancel-offer") return cancelUnionOffer(i, say);
  return say("Unknown union agreement command");
}

async function signerStillEligible(contract, signer) {
  if (hasSource(signer.side)) {
    const [member] = await q("select id from union_members where union_code=? and user_id=? and status='active'", [contract.source_union_code, signer.signer_id]);
    if (member) return true;
  }
  if (hasTarget(signer.side)) {
    if (contract.target_kind === "union") {
      const [member] = await q("select id from union_members where union_code=? and user_id=? and status='active'", [contract.target_code, signer.signer_id]);
      if (member) return true;
    }
    const [owner] = await q("select owner_id from currencies where code=?", [contract.target_code]);
    if (owner?.owner_id === signer.signer_id) return true;
  }
  return false;
}

export async function onButton(i, action, idValue) {
  const id = Number(idValue);
  await i.deferUpdate();
  const contract = await loadContract(id);
  if (!contract) return i.followUp({ content: "ไม่พบสัญญาความร่วมมือนี้", ...eph });
  if (await contractHasPausedParticipant(contract)) return i.followUp({ content: "ประเทศหนึ่งในสัญญานี้อยู่ในสถานะ (พัก) การลงนามและการหมดอายุของสัญญาจะหยุดจนกว่าประเทศนั้นจะกลับมา", ...eph });
  if (contract.status !== "pending") {
    await refreshSheet(id, i.message);
    return i.followUp({ content: `สัญญานี้ปิดแล้ว: ${statusText(contract.status)}`, ...eph });
  }
  if (Date.parse(`${contract.expires_at.replace(" ", "T")}Z`) <= Date.now()) {
    const outcome = await resolveContract(id, contract.signing_scope, true);
    if (outcome === "accepted") await syncAcceptedNetwork(id);
    await refreshSheet(id, i.message);
    return i.followUp({ content: outcome === "accepted" ? "หมดเวลารับคำตอบแล้ว สัญญามีผลเฉพาะประเทศต้นทางที่ลงนามและผ่านเงื่อนไขครบถ้วน" : "สัญญานี้หมดเวลาลงนามแล้ว ผู้ที่ไม่ได้ลงนามไม่ได้รับสิทธิประโยชน์", ...eph });
  }
  const [signer] = await q("select * from union_cooperation_signers where contract_id=? and signer_id=?", [id, i.user.id]);
  if (!signer) return i.followUp({ content: "ท่านไม่มีสิทธิ์ลงนามในสัญญาฉบับนี้", ...eph });
  const decision = action === "s" ? "signed" : action === "d" ? "declined" : "";
  const guard = decideSigner({ contractStatus: contract.status, signerStatus: signer.status, decision });
  if (!guard.ok) return i.followUp({ content: guard.reason === "already_decided" ? "ท่านได้ตอบสัญญาฉบับนี้ไปแล้ว" : "ไม่สามารถดำเนินการกับสัญญานี้ได้", ...eph });
  if (!(await signerStillEligible(contract, signer))) return i.followUp({ content: "สิทธิ์สมาชิกหรือผู้แทนของท่านสิ้นสุดแล้ว จึงไม่สามารถลงนามได้", ...eph });
  const updated = await q(`update union_cooperation_signers set status=?,decided_at=datetime('now')
    where contract_id=? and signer_id=? and status='pending'
    and exists(select 1 from union_cooperation_contracts c where c.id=? and c.status='pending' and c.expires_at>=datetime('now'))
    returning signer_id`, [decision, id, i.user.id, id]);
  if (!updated.length) return i.followUp({ content: "สัญญานี้เพิ่งได้รับการดำเนินการแล้ว กรุณาตรวจสอบสถานะล่าสุด", ...eph });

  const outcome = await resolveContract(id, contract.signing_scope, false);
  if (outcome === "accepted") await syncAcceptedNetwork(id);
  await refreshSheet(id, i.message);
  if (outcome === "declined") return i.followUp({ content: "บันทึกการปฏิเสธแล้ว สัญญาสิ้นสุดตามเงื่อนไข จึงไม่มีสิทธิประโยชน์ภายใต้สัญญานี้", ...eph });
  if (outcome === "accepted") return i.followUp({ content: "สัญญามีผลแล้ว สิทธิประโยชน์จะจำกัดเฉพาะประเทศสมาชิกต้นทางที่ลงนามตามรูปแบบการเข้าร่วม และเชื่อมความสัมพันธ์เข้าสู่โครงข่ายเศรษฐกิจเรียบร้อย", ...eph });
  if (decision === "declined" && contract.signing_scope === "selected" && hasSource(signer.side)) return i.followUp({ content: "บันทึกการปฏิเสธแล้ว ท่านจะไม่ได้รับสิทธิประโยชน์จากสัญญานี้ สมาชิกที่เหลือยังสามารถดำเนินการต่อได้", ...eph });
  return i.followUp({ content: "บันทึกการลงนามแล้ว ขณะนี้รอผู้มีสิทธิ์รายอื่นตอบกลับ", ...eph });
}

export async function tick() {
  try {
    const expired = await q("select id,signing_scope from union_cooperation_contracts where status='pending' and expires_at<datetime('now') order by id limit 30");
    for (const row of expired) {
      const contract = await loadContract(row.id);
      if (contract && await contractHasPausedParticipant(contract)) continue;
      const outcome = await resolveContract(row.id, row.signing_scope, true);
      if (outcome === "accepted") await syncAcceptedNetwork(row.id);
      await refreshSheet(row.id);
    }
  } catch (error) {
    console.error("union-cooperation.tick:", error?.message || error);
  }
}

export const _test = {
  buildSignerRoster, selectSourceMembers, decideSigner, summarizeSigners,
  collectiveOutcome, shouldRatify: (signers, scope = "all", expired = false) => collectiveOutcome(signers, scope, expired) === "accepted",
};

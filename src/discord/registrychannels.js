// ทะเบียนอัตโนมัติของ AWB: คำร้อง/ข้อเสนอความร่วมมือ, สหภาพ/สมาชิก และสกุลเงินทั้งหมด
// ใช้ระบบ /autochannel ชุดเดียวกับช่องอื่น โดยจำ message ID และแก้ไขข้อความเดิม ไม่โพสต์ซ้ำท่วมช่อง
import { EmbedBuilder } from "discord.js";
import { createHash } from "node:crypto";
import { ctx, q, getMeta, setMeta, COL, foot, fmt } from "../core/lib.js";

export const REGISTRY_TOPICS = {
  cooperation: { th: "ทะเบียนคำร้องและข้อเสนอความร่วมมือ", about: "ทะเบียนคำร้องและข้อเสนอที่ส่งระหว่างประเทศ พร้อมผู้เสนอ ผู้รับ สถานะ และกำหนดตอบรับ" },
  union_registry: { th: "ทะเบียนสหภาพและสมาชิก", about: "ทะเบียนสกุลเงินรวม สหภาพ ประเทศสมาชิก ผู้แทน น้ำหนัก และสถานะสมาชิก" },
  currency_registry: { th: "ทะเบียนสกุลเงินทั้งหมด", about: "ทะเบียนสกุลเงินทุกประเภทในระบบ พร้อมชื่อ ประเทศ/องค์กร เจ้าของ และอัตราแลกเปลี่ยน" },
};

const STATUS = { pending: "รอตอบรับ", accepted: "ยอมรับแล้ว", declined: "ปฏิเสธแล้ว", expired: "หมดเวลา", cancelled: "ยกเลิกแล้ว", ended: "ครบกำหนดแล้ว" };
const MEMBER_STATUS = { active: "สมาชิกปัจจุบัน", left: "ถอนตัวแล้ว" };
const verifiedAt = new Map();
const syncJobs = new Map();
const VERIFY_INTERVAL_MS = 24 * 60 * 60e3;
const hashText = value => createHash("sha1").update(String(value)).digest("hex");
const KIND = { rp: "สกุลเงินประเทศ", union: "สกุลเงินรวม", real: "สกุลเงินจริง", gold: "ทองคำ" };
const clean = (x, max = 120) => String(x ?? "-").replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").slice(0, max);
const money = rate => Number(rate) > 0 ? `${fmt(Number(rate))} USD` : "สูญเสียมูลค่า";

async function records(topic) {
  if (topic === "cooperation") {
    const rs = await q(`select id,kind,title,detail,proposer_code,target_code,status,source,expires_at,created_at
      from coop_proposals order by id desc limit 200`);
    return rs.map(r => `**#${r.id} · ${clean(r.title, 110)}**\n${clean(r.proposer_code, 12)} → ${clean(r.target_code, 12)} · ${STATUS[r.status] || clean(r.status, 24)} · ${clean(r.kind || "ข้อเสนอ", 36)}${r.status === "pending" && r.expires_at ? ` · กำหนดตอบรับ ${clean(r.expires_at, 30)}` : ""}\n${clean(r.detail || "ไม่มีรายละเอียด", 220)}`);
  }

  if (topic === "union_registry") {
    const us = await q(`select c.code,c.name,c.country,c.rate,c.owner_id,
        coalesce(u.utype,'union') as utype,u.description,u.quorum,u.vote_hours
      from currencies c left join unions u on u.code=c.code
      where coalesce(c.kind,'rp')='union' order by c.country,c.code`);
    if (!us.length) return [];
    const codes = new Set(us.map(u => u.code));
    const [allMembers, allProposals] = await Promise.all([
      q("select union_code,country,member_code,user_id,weight,status from union_members order by union_code,status,country"),
      q("select union_code,count(*) as n from union_proposals where status='open' group by union_code"),
    ]);
    const members = allMembers.filter(m => codes.has(m.union_code));
    const proposals = allProposals.filter(p => codes.has(p.union_code));
    const byCode = new Map();
    for (const m of members) {
      if (!byCode.has(m.union_code)) byCode.set(m.union_code, []);
      byCode.get(m.union_code).push(m);
    }
    const openByCode = new Map(proposals.map(p => [p.union_code, Number(p.n || 0)]));
    return us.map(u => {
      const ms = byCode.get(u.code) || [];
      const active = ms.filter(m => m.status === "active");
      const former = ms.filter(m => m.status !== "active");
      const lines = ms.map(m => `- ${clean(m.country, 55)}${m.member_code ? ` (${clean(m.member_code, 8)})` : ""} · ${MEMBER_STATUS[m.status] || clean(m.status, 20)} · น้ำหนัก ${Number(m.weight || 1).toLocaleString("th-TH")} · <@${m.user_id}>`);
      return `**${u.code} · ${clean(u.name, 80)}**\n${clean(u.country, 70)} · ${clean(u.utype, 24)} · ${money(u.rate)}\nผู้สร้าง: ${u.owner_id ? `<@${u.owner_id}>` : "ไม่ระบุ"} · สมาชิกปัจจุบัน ${active.length} · ถอนตัวแล้ว ${former.length} · ข้อเสนอที่กำลังโหวต ${openByCode.get(u.code) || 0}${u.quorum != null ? ` · องค์ประชุม ${Math.round(Number(u.quorum) * 100)}%` : ""}${u.description ? `\n${clean(u.description, 180)}` : ""}\n${lines.join("\n") || "ยังไม่มีประเทศสมาชิก"}`;
    });
  }

  if (topic === "currency_registry") {
    const rs = await q(`select code,name,country,coalesce(kind,'rp') as kind,rate,locked,owner_id
      from currencies order by case coalesce(kind,'rp') when 'rp' then 1 when 'union' then 2 when 'real' then 3 when 'gold' then 4 else 5 end,country,code`);
    return rs.map(r => `**${clean(r.code, 12)} · ${clean(r.name, 90)}**\n${clean(r.country, 80)} · ${KIND[r.kind] || clean(r.kind, 30)} · ${money(r.rate)}${r.locked ? " · ล็อกอัตรา" : ""}${r.owner_id ? `\nเจ้าของ: <@${r.owner_id}>` : ""}`);
  }
  return [];
}

function paginate(rows, maxChars = 3500, maxRows = 16) {
  const blocks = [];
  for (const raw of rows) {
    let block = "";
    for (const line of String(raw).split("\n")) {
      // แยกเฉพาะรายการที่ยาวผิดปกติ เพื่อไม่ให้ทะเบียนสมาชิก/รายละเอียดถูกตัดทิ้ง
      const slices = line.length > maxChars ? line.match(new RegExp(`.{1,${maxChars}}`, "g")) || [line] : [line];
      for (const part of slices) {
        if (block && block.length + part.length + 1 > maxChars) {
          blocks.push(block);
          block = "";
        }
        block += `${block ? "\n" : ""}${part}`;
      }
    }
    if (block) blocks.push(block);
  }
  const pages = [];
  let page = [], chars = 0;
  for (const block of blocks) {
    const size = block.length + (page.length ? 2 : 0);
    if (page.length && (chars + size > maxChars || page.length >= maxRows)) {
      pages.push(page);
      page = [];
      chars = 0;
    }
    page.push(block);
    chars += block.length + (page.length > 1 ? 2 : 0);
  }
  if (page.length || !pages.length) pages.push(page);
  return pages;
}

async function syncTopicInternal(topic) {
  if (!REGISTRY_TOPICS[topic]) return { ok: false, n: 0, records: 0, why: "unknown_topic" };
  const channelId = await getMeta(`ch:${topic}`);
  if (!channelId) return { ok: false, n: 0, records: 0, why: "not_configured" };
  const channel = await ctx.bot.channels.fetch(channelId).catch(() => null);
  if (!channel?.send || !channel?.messages) return { ok: false, n: 0, records: 0, why: "channel_unavailable" };

  const rows = await records(topic);
  const pages = paginate(rows);
  let oldIds = [];
  try {
    const parsed = JSON.parse(await getMeta(`registry:${topic}:messages`) || "[]");
    oldIds = Array.isArray(parsed) ? parsed.filter(x => /^\d{17,20}$/.test(String(x))) : [];
  } catch { oldIds = []; }

  let oldHashes = [];
  try {
    const parsed = JSON.parse(await getMeta(`registry:${topic}:hashes`) || "[]");
    oldHashes = Array.isArray(parsed) ? parsed : [];
  } catch { oldHashes = []; }

  const nextIds = [], nextHashes = [];
  const lastVerifiedAt = verifiedAt.get(topic) || 0;
  const verifiedThisRun = Date.now() - lastVerifiedAt < VERIFY_INTERVAL_MS;
  for (let i = 0; i < pages.length; i++) {
    const body = pages[i].join("\n\n").slice(0, 3900) || "ยังไม่มีรายการในทะเบียน";
    const title = `${REGISTRY_TOPICS[topic].th}${pages.length > 1 ? ` · หน้า ${i + 1}/${pages.length}` : ""}`;
    const footer = `AWB · อัปเดตอัตโนมัติ · ${rows.length} รายการ`;
    const pageHash = hashText(`${title}\n${body}\n${footer}`);

    // หน้าที่ไม่มีการเปลี่ยนแปลงไม่ต้อง GET/EDIT ข้อความทุกชั่วโมงอีกต่อไป
    // ตรวจข้อความเดิมหนึ่งครั้งหลังเริ่มโปรเซส เพื่อสร้างใหม่ได้หากถูกลบไปแล้ว
    if (oldIds[i] && oldHashes[i] === pageHash && verifiedThisRun) {
      nextIds.push(oldIds[i]); nextHashes.push(pageHash); continue;
    }

    const embed = new EmbedBuilder().setColor(COL.blue)
      .setTitle(title).setDescription(body).setFooter({ text: footer });
    let msg = oldIds[i] ? await channel.messages.fetch(oldIds[i]).catch(() => null) : null;
    const currentEmbed = msg?.embeds?.[0];
    const currentMatches = currentEmbed?.title === title
      && currentEmbed?.description === body
      && currentEmbed?.footer?.text === footer;
    if (msg && oldHashes[i] === pageHash && currentMatches) {
      nextIds.push(msg.id); nextHashes.push(pageHash); continue;
    }
    if (msg) {
      try { await msg.edit({ embeds: [embed], allowedMentions: { parse: [] } }); }
      catch (error) {
        console.warn(`[registry.${topic}] แก้ข้อความเดิมไม่สำเร็จ จะสร้างข้อความทดแทน:`, error.message);
        await msg.delete().catch(() => {});
        msg = null;
      }
    }
    if (!msg) msg = await channel.send({ embeds: [embed], allowedMentions: { parse: [] } });
    nextIds.push(msg.id); nextHashes.push(pageHash);
  }
  verifiedAt.set(topic, Date.now());

  // ลบเฉพาะหน้าข้อความทะเบียนเก่าที่เกินจำนวนหน้าใหม่
  for (const id of oldIds.slice(pages.length)) {
    const msg = await channel.messages.fetch(id).catch(() => null);
    if (msg) await msg.delete().catch(error => console.warn(`[registry.${topic}] ลบหน้าส่วนเกิน ${id} ไม่สำเร็จ:`, error.message));
  }
  await setMeta(`registry:${topic}:messages`, JSON.stringify(nextIds));
  await setMeta(`registry:${topic}:hashes`, JSON.stringify(nextHashes));
  return { ok: true, n: nextIds.length, records: rows.length };
}

export async function clearTopic(topic) {
  if (!REGISTRY_TOPICS[topic]) return;
  const channelId = await getMeta(`ch:${topic}`);
  const channel = channelId ? await ctx.bot.channels.fetch(channelId).catch(() => null) : null;
  let ids = [];
  try {
    const parsed = JSON.parse(await getMeta(`registry:${topic}:messages`) || "[]");
    ids = Array.isArray(parsed) ? parsed : [];
  } catch { ids = []; }
  for (const id of ids) {
    const message = await channel?.messages?.fetch(id).catch(() => null);
    if (message) await message.delete().catch(error => console.warn(`[registry.${topic}] ลบข้อความ ${id} ไม่สำเร็จ:`, error.message));
  }
  await setMeta(`registry:${topic}:messages`, "[]");
  await setMeta(`registry:${topic}:hashes`, "[]");
  verifiedAt.delete(topic);
}

export async function syncTopic(topic) {
  const active = syncJobs.get(topic);
  if (active) return active;
  const job = syncTopicInternal(topic);
  syncJobs.set(topic, job);
  try { return await job; }
  finally { if (syncJobs.get(topic) === job) syncJobs.delete(topic); }
}

export async function syncAll() {
  const out = [];
  for (const topic of Object.keys(REGISTRY_TOPICS)) {
    if (!(await getMeta(`ch:${topic}`))) continue;
    try {
      const result = await syncTopic(topic);
      out.push(`${topic}: ${result.ok ? `อัปเดต ${result.records} รายการ` : result.why}`);
    } catch (error) {
      console.error(`[registry.${topic}]`, error.message);
      out.push(`${topic}: ไม่สำเร็จ (${error.message.slice(0, 100)})`);
    }
  }
  return out;
}

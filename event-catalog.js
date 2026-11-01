// AI-generated event catalogue. Concepts can be reused at most 10 times per country.
import crypto from "node:crypto";
import { q, askAI, clamp } from "./lib.js";

const MAX_USES_PER_COUNTRY = 10;
const CATALOG_TTL_DAYS = 90;
const BATCH_SIZE = 6;
const clean = (value, max) => String(value ?? "").replace(/@everyone|@here/g, "").replace(/<@!?(\d+)>/g, "").trim().slice(0, max);
const countryKey = (country, code) => clean(country || code, 100).normalize("NFKC").toLocaleLowerCase("en-US") || String(code).toLowerCase();

function normalizeEvent(raw) {
  if (!raw || typeof raw !== "object") return null;
  const category = clean(raw.category || "economic", 40).toLowerCase().replace(/[^a-z0-9_-]/g, "") || "economic";
  const title = clean(raw.title, 110);
  const body = clean(raw.body, 420);
  let low = Number(raw.impact_min), high = Number(raw.impact_max);
  if (!title || title.length < 8 || !body || body.length < 45 || !Number.isFinite(low) || !Number.isFinite(high)) return null;
  low = clamp(low, -12, 12);
  high = clamp(high, -12, 12);
  if (low > high) [low, high] = [high, low];
  if (low < 0 && high > 0) return null; // one event must have one coherent direction
  if (Math.max(Math.abs(low), Math.abs(high)) < 1) return null;
  const canonical = `${category}|${title.toLocaleLowerCase("th-TH")}|${body.toLocaleLowerCase("th-TH")}|${low.toFixed(1)}|${high.toFixed(1)}`;
  const eventKey = crypto.createHash("sha256").update(canonical).digest("hex").slice(0, 24);
  return { eventKey, category, title, body, impactMin: low, impactMax: high };
}

async function generateCatalog(country, code) {
  const recent = await q("select title,body from event_catalog order by created_at desc limit 100");
  const recentText = recent.map(x => `- ${x.title}: ${String(x.body || "").slice(0, 100)}`).join("\n").slice(0, 9000);
  const prompt = `คุณเป็นบรรณาธิการเหตุการณ์เศรษฐกิจสำหรับโลก roleplay สมมติ สร้างคลังเหตุการณ์ใหม่จำนวน ${BATCH_SIZE} รายการ เพื่อนำไปเสนอให้ประเทศต่าง ๆ ยอมรับ

ข้อกำหนดสำคัญ:
- ทุกเหตุการณ์ต้องเป็นแนวคิดใหม่ ไม่คัดลอก ไม่เปลี่ยนคำเพียงเล็กน้อยจากรายการเก่าด้านล่าง
- ห้ามอ้างว่าเป็นข่าวจริงหรืออ้างเหตุการณ์จริงในประเทศจริง เป็นสถานการณ์สมมติที่สมเหตุสมผลในโลก roleplay
- ใช้ภาษาไทยทางการ เนื้อหาแต่ละเหตุการณ์ต้องมีต้นเหตุ กลไกเศรษฐกิจ และผลต่อประเทศที่ได้รับผล
- ห้ามระบุชื่อประเทศหรือรหัสสกุลเงินตายตัว ให้ใช้คำกลาง เช่น "{COUNTRY}" หรือ "ประเทศเป้าหมาย" เพื่อให้ระบบนำไปปรับตามประเทศภายหลัง
- หลากหลายหัวข้อ เช่น การค้า การผลิต การลงทุน ภาคบริการ การเงิน พลังงาน โครงสร้างพื้นฐาน นโยบายรัฐ ภัยพิบัติ และความเสี่ยงระบบ
- ผลกระทบเป็นร้อยละ: ค่า impact_min และ impact_max ต้องเป็นเครื่องหมายเดียวกันทั้งคู่ อยู่ในช่วง -12 ถึง +12 และมีขนาดอย่างน้อย 1 จุด; บวกหมายถึงแรงหนุนค่าเงิน ลบหมายถึงแรงกดดันค่าเงิน
- title 8-110 ตัวอักษร และ body 45-420 ตัวอักษร
- ห้ามใส่ markdown, emoji, mentions หรือคำอธิบายอื่นนอก JSON

บริบทประเทศตัวอย่างสำหรับการปรับใช้ภายหลัง: ${clean(country, 100)} (${clean(code, 3)})

เหตุการณ์ที่มีอยู่แล้ว ห้ามสร้างซ้ำ:
${recentText || "(ยังไม่มี)"}

ตอบเป็น JSON object เท่านั้น รูปแบบ: {"events":[{"category":"trade|investment|industry|policy|finance|energy|services|infrastructure|disaster|other","title":"...","body":"...","impact_min":-6.0,"impact_max":-2.0}]}`;
  const response = await askAI(prompt, true);
  const list = Array.isArray(response?.events) ? response.events : [];
  let inserted = 0;
  for (const raw of list.slice(0, BATCH_SIZE * 2)) {
    const event = normalizeEvent(raw);
    if (!event) continue;
    const added = await q(`insert or ignore into event_catalog
      (event_key,category,title,body,impact_min,impact_max,active,expires_at,created_at)
      values (?,?,?,?,?,?,1,datetime('now','+${CATALOG_TTL_DAYS} day'),datetime('now'))
      returning event_key`,
      [event.eventKey, event.category, event.title, event.body, event.impactMin, event.impactMax]);
    // Count only truly new concepts. Existing hashes must never masquerade as a refreshed catalogue.
    if (added.length) inserted++;
  }
  if (!inserted) throw new Error("AI ไม่สามารถสร้างเหตุการณ์ใหม่ที่ผ่านการตรวจสอบความซ้ำได้");
  console.info(`[RP-BANK] AI event catalogue refreshed: ${inserted} concepts`);
  return inserted;
}

async function findAvailable(country, code) {
  const key = countryKey(country, code);
  const [event] = await q(`select e.* from event_catalog e
    left join event_catalog_usage u on u.event_key=e.event_key and u.country_key=?
    where e.active=1 and e.expires_at>datetime('now') and coalesce(u.use_count,0) < ?
    order by coalesce(u.use_count,0) asc, e.created_at asc, e.event_key asc limit 1`, [key, MAX_USES_PER_COUNTRY]);
  return event ? { ...event, countryKey: key } : null;
}

export async function reserveGeneratedEvent(country, code) {
  await q("update event_catalog set active=0 where active=1 and expires_at<=datetime('now')");
  let event = await findAvailable(country, code);
  if (!event) {
    await generateCatalog(country, code);
    event = await findAvailable(country, code);
  }
  if (!event) throw new Error("ไม่มีเหตุการณ์ AI ที่ยังใช้งานได้สำหรับประเทศนี้");

  // Atomic quota claim protects the 10-use cap if multiple bot workers are running.
  const claimed = await q(`insert into event_catalog_usage (event_key,country_key,use_count,last_used_at)
    values (?,?,1,datetime('now'))
    on conflict(event_key,country_key) do update set
      use_count=event_catalog_usage.use_count+1,last_used_at=datetime('now')
    where event_catalog_usage.use_count < ?
    returning use_count`, [event.event_key, event.countryKey, MAX_USES_PER_COUNTRY]);
  if (!claimed.length) {
    const next = await findAvailable(country, code);
    if (!next || next.event_key === event.event_key) throw new Error("โควตาการใช้เหตุการณ์เต็มแล้ว กรุณาสร้างคลังเหตุการณ์ใหม่");
    const retry = await q(`insert into event_catalog_usage (event_key,country_key,use_count,last_used_at)
      values (?,?,1,datetime('now'))
      on conflict(event_key,country_key) do update set
        use_count=event_catalog_usage.use_count+1,last_used_at=datetime('now')
      where event_catalog_usage.use_count < ? returning use_count`, [next.event_key, next.countryKey, MAX_USES_PER_COUNTRY]);
    if (!retry.length) throw new Error("ไม่สามารถจองโควตาเหตุการณ์ได้");
    event = next;
    event.useCount = Number(retry[0].use_count);
  } else event.useCount = Number(claimed[0].use_count);

  return {
    eventKey: event.event_key,
    type: `ai:${event.event_key}`,
    category: event.category,
    title: event.title,
    body: event.body.replaceAll("{COUNTRY}", clean(country || code, 100)).replaceAll("ประเทศเป้าหมาย", clean(country || code, 100)),
    impactMin: Number(event.impact_min),
    impactMax: Number(event.impact_max),
    countryKey: event.countryKey,
    useCount: event.useCount,
    maxUses: MAX_USES_PER_COUNTRY,
  };
}

export async function releaseGeneratedEvent(eventKey, key) {
  if (!eventKey || !key) return;
  await q(`update event_catalog_usage set use_count=max(0,use_count-1),last_used_at=datetime('now')
    where event_key=? and country_key=?`, [eventKey, key]);
}

export const _eventCatalogTest = { normalizeEvent, countryKey, MAX_USES_PER_COUNTRY };

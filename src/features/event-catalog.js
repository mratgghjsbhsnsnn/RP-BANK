// Shared global event catalogue. One global occurrence is offered to multiple countries.
import { q } from "../core/lib.js";
import { GLOBAL_EVENT_LIBRARY, GLOBAL_EVENT_LIBRARY_SIZE, GLOBAL_EVENT_SEED_BATCH_SIZE } from "./global-event-library.js";

const MAX_USES_PER_COUNTRY = 10;
const clean = (value, max) => String(value ?? "").replace(/@everyone|@here/g, "").replace(/<@!?(\d+)>/g, "").trim().slice(0, max);
const countryKey = (country, code) => clean(country || code, 100).normalize("NFKC").toLocaleLowerCase("en-US") || String(code).toLowerCase();
let seedPromise = null;
let seedReady = false;
const occurrenceCache = new Map();

export async function seedGlobalEventLibrary() {
  if (seedReady) return GLOBAL_EVENT_LIBRARY_SIZE;
  if (seedPromise) return seedPromise;
  seedPromise = (async () => {
    const [state] = await q("select v from meta where k='global_event_library_seed_v1'");
    const [count] = await q("select count(*) as n from global_event_library where active=1");
    if (state?.v === "1" && Number(count?.n) >= GLOBAL_EVENT_LIBRARY_SIZE) {
      seedReady = true;
      return Number(count.n);
    }
    // 15 rows x 6 fields = 90 bindings, below Cloudflare D1 limit 100 with headroom; seeding is restart-safe.
    for (let start = 0; start < GLOBAL_EVENT_LIBRARY.length; start += GLOBAL_EVENT_SEED_BATCH_SIZE) {
      const batch = GLOBAL_EVENT_LIBRARY.slice(start, start + GLOBAL_EVENT_SEED_BATCH_SIZE);
      const values = batch.map(() => "(?,?,?,?,?,?,1,datetime('now'))").join(",");
      const params = batch.flatMap(e => [e.eventKey, e.category, e.title, e.body, e.impactMin, e.impactMax]);
      await q(`insert into global_event_library (event_key,category,title,body,impact_min,impact_max,active,created_at) values ${values}
        on conflict(event_key) do update set active=1`, params);
    }
    await q("insert into meta(k,v) values('global_event_library_seed_v1','1') on conflict(k) do update set v='1'");
    const [finalCount] = await q("select count(*) as n from global_event_library where active=1");
    if (Number(finalCount?.n) < GLOBAL_EVENT_LIBRARY_SIZE) throw new Error(`คลัง Global Event ไม่ครบ: ${finalCount?.n || 0}/${GLOBAL_EVENT_LIBRARY_SIZE}`);
    seedReady = true;
    console.info(`[RP-BANK] Global event library ready: ${finalCount.n} concepts`);
    return Number(finalCount.n);
  })().finally(() => { seedPromise = null; });
  return seedPromise;
}

/**
 * Create exactly one shared incident per two-hour slot. The unique slot key and
 * INSERT OR IGNORE ensure simultaneous workers cannot create different incidents
 * for the same slot. The returned row is the canonical global identity.
 */
export async function ensureGlobalEventOccurrence(slotKey) {
  if (!slotKey) throw new Error("ต้องระบุ slot key สำหรับ Global Event");
  const cacheKey = String(slotKey);
  if (occurrenceCache.has(cacheKey)) return occurrenceCache.get(cacheKey);
  await seedGlobalEventLibrary();
  const inserted = await q(`insert or ignore into global_event_occurrences
      (slot_key,event_key,category,title,body,impact_min,impact_max,created_at)
    select ?,l.event_key,l.category,l.title,l.body,l.impact_min,l.impact_max,datetime('now')
    from global_event_library l
    left join global_event_catalog_usage u on u.event_key=l.event_key
    where l.active=1
    order by coalesce(u.use_count,0) asc, coalesce(u.last_used_at,'1970-01-01') asc, l.event_key asc
    limit 1 returning id,event_key`, [String(slotKey)]);
  if (inserted.length) {
    await q(`insert into global_event_catalog_usage(event_key,use_count,last_used_at) values(?,1,datetime('now'))
      on conflict(event_key) do update set use_count=global_event_catalog_usage.use_count+1,last_used_at=datetime('now')`, [inserted[0].event_key]);
  }
  const [occurrence] = await q("select * from global_event_occurrences where slot_key=? limit 1", [String(slotKey)]);
  if (!occurrence) throw new Error("ไม่สามารถสร้างหรืออ่าน Global Event ประจำรอบได้");
  const result = {
    id: Number(occurrence.id), slotKey: occurrence.slot_key, eventKey: occurrence.event_key,
    category: occurrence.category, title: occurrence.title, body: occurrence.body,
    impactMin: Number(occurrence.impact_min), impactMax: Number(occurrence.impact_max),
    createdAt: occurrence.created_at
  };
  occurrenceCache.set(cacheKey, result);
  while (occurrenceCache.size > 8) occurrenceCache.delete(occurrenceCache.keys().next().value);
  return result;
}

export async function reserveGeneratedEvent(country, code, occurrence) {
  if (!occurrence?.eventKey || !Number(occurrence.id)) throw new Error("ไม่พบ Global Event กลางสำหรับข้อเสนอนี้");
  const key = countryKey(country, code);
  const [event] = await q("select * from global_event_library where event_key=? and active=1", [occurrence.eventKey]);
  if (!event) throw new Error("Global Event ต้นฉบับไม่อยู่ในคลังแล้ว");
  const claimed = await q(`insert into event_catalog_usage (event_key,country_key,use_count,last_used_at)
    values (?,?,1,datetime('now'))
    on conflict(event_key,country_key) do update set
      use_count=event_catalog_usage.use_count+1,last_used_at=datetime('now')
    where event_catalog_usage.use_count < ? returning use_count`, [event.event_key, key, MAX_USES_PER_COUNTRY]);
  if (!claimed.length) throw new Error(`ประเทศนี้ใช้ข้อเสนอเหตุการณ์นี้ครบโควตา ${MAX_USES_PER_COUNTRY} ครั้งแล้ว`);
  return {
    eventKey: event.event_key,
    globalEventId: Number(occurrence.id),
    type: `global:${Number(occurrence.id)}`,
    category: event.category,
    title: event.title,
    body: event.body,
    impactMin: Number(event.impact_min),
    impactMax: Number(event.impact_max),
    countryKey: key,
    useCount: Number(claimed[0].use_count),
    maxUses: MAX_USES_PER_COUNTRY
  };
}

export async function releaseGeneratedEvent(eventKey, key) {
  if (!eventKey || !key) return;
  await q(`update event_catalog_usage set use_count=max(0,use_count-1),last_used_at=datetime('now')
    where event_key=? and country_key=?`, [eventKey, key]);
}

export const _eventCatalogTest = { countryKey, MAX_USES_PER_COUNTRY, GLOBAL_EVENT_LIBRARY_SIZE };

// Rule-based five-minute market movement engine.
// AI market analysis is scheduled separately, once per local clock hour in index.js.
import crypto from "node:crypto";
import { q, TZN, clamp, sq, pct } from "../core/lib.js";
import { publishLiveRoutes } from "../features/auto.js";

const MODEL = "formula-market-v1";
const TICK_MS = 5 * 60 * 1000;
const STEP_CAP = 3;          // เพดานการเปลี่ยนแปลงต่อหนึ่งช่วง 5 นาที (%) เมื่อมีสถานการณ์จริงหนุนหลัง
let situationRunning = false;
let workerRunning = false;
let generationRunning = false;

function localParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TZN, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  }).formatToParts(date);
  return Object.fromEntries(parts.map(p => [p.type, p.value]));
}
function cycleStart(date = new Date()) {
  const p = localParts(date);
  const minute = Number(p.minute);
  const elapsed = minute * 60_000 + date.getSeconds() * 1000 + date.getMilliseconds();
  const currentHourStart = date.getTime() - elapsed;
  // If the worker starts after the hour boundary, prepare the next complete hour instead
  // of silently creating fewer than twelve five-minute forecasts.
  return new Date(currentHourStart + (minute === 0 ? 0 : 60 * 60_000));
}
function hourKey(date = new Date()) {
  const p = localParts(date);
  return `${p.year}-${p.month}-${p.day}T${p.hour}`;
}
function randomUnit() { return crypto.randomBytes(4).readUInt32BE(0) / 0x100000000; }
function gaussian() {
  const u = Math.max(1e-12, randomUnit()), v = Math.max(1e-12, randomUnit());
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
function dateTicks(now = new Date()) {
  const start = cycleStart(now).getTime();
  return Array.from({ length: 12 }, (_, i) => new Date(start + (i + 1) * TICK_MS).toISOString());
}
function safeText(v, n = 180) { return String(v || "").replace(/@everyone|@here/g, "").replace(/<@&?\d+>/g, "").slice(0, n); }

function fallbackForecast(c, situationMode = false) {
  const hourMove = Number(c.hour_rate) > 0 ? pct(Number(c.rate), Number(c.hour_rate)) : 0;
  const last = Number(c.last_analysis_pct) || 0;
  const drift = clamp(hourMove * 0.10 + last * 0.015 + gaussian() * 0.035, -0.25, 0.25);
  const volatility = clamp(0.12 + Math.abs(hourMove) * 0.10 + Math.abs(last) * 0.015, 0.08, 0.30);
  // เมื่อมีสถานการณ์ใหม่ ให้ตลาดตามแรงเดิมต่อเนื่องและค่อย ๆ คลายตัว (ราว 15% ของผลที่ปรับไปแล้ว)
  let steps = null;
  if (situationMode && Math.abs(last) >= 0.5) {
    const w = Array.from({ length: 12 }, (_, i) => Math.pow(0.8, i)), ws = w.reduce((a, b) => a + b, 0);
    steps = w.map(x => clamp(last * 0.15 * x / ws + gaussian() * 0.02, -STEP_CAP, STEP_CAP));
  }
  return { drift, volatility, steps, reason: "ประเมินต่อเนื่องจากข้อมูลตลาดรอบก่อน" };
}

// ช่วงเวลาที่เหลือของชั่วโมงปัจจุบัน (ทุก 5 นาทีที่ยังไม่ถึง) ใช้เติมช่องว่างหลังเปิดบอทหรือบอทหลุด
function catchupTicks(now = new Date()) {
  const p = localParts(now);
  const hourStart = now.getTime() - Number(p.minute) * 60_000 - now.getSeconds() * 1000 - now.getMilliseconds();
  const out = [];
  for (let k = 1; k <= 12; k++) { const t = hourStart + k * TICK_MS; if (t > now.getTime() + 20_000) out.push(new Date(t).toISOString()); }
  return out;
}

async function currencyRows(codes = null) {
  const filter = codes?.length ? `and c.code in (${codes.map(x => sq(String(x).toUpperCase())).join(",")})` : "";
  return q(`select c.code,c.name,c.country,c.rate,coalesce(c.kind,'rp') as kind,
      (select h.rate from rate_history h where h.code=c.code and julianday(h.created_at)<=julianday('now','-55 minutes') order by h.id desc limit 1) as hour_rate,
      (select h.reason from rate_history h where h.code=c.code order by h.id desc limit 1) as last_reason,
      (select a.change_pct from analysis_log a where a.code=c.code order by a.run_id desc limit 1) as last_analysis_pct
      from currencies c
      where c.code<>'USD' and coalesce(c.kind,'rp') in ('rp','union') and coalesce(c.locked,0)=0 and c.rate>0 ${filter}
      order by c.code`);
}

// สร้างคำสั่ง insert ของ 12 ช่วงจากสูตรตลาดที่มีขอบเขต ไม่เรียกโมเดล AI
function buildTickInserts(key, times, currencies, forecasts, situationMode = false) {
  const inserts = [];
  let fallbackCount = 0;
  for (const c of currencies) {
    const forecast = forecasts.get(c.code) || fallbackForecast(c, situationMode);
    if (!forecasts.has(c.code)) fallbackCount++;
    let projected = Number(c.rate);
    for (let ix = 0; ix < times.length; ix++) {
      const noise = gaussian() * (forecast.volatility / Math.sqrt(12));
      let change = Array.isArray(forecast.steps)
        ? clamp(Number(forecast.steps[ix] || 0) + noise * 0.35, -STEP_CAP, STEP_CAP)
        : clamp(forecast.drift / 12 + noise, -0.14, 0.14);
      // Avoid a visible flat-line: each slot has a very small, bounded market movement.
      if (Math.abs(change) < 0.002) change = (randomUnit() >= 0.5 ? 1 : -1) * 0.002;
      projected = Math.max(0.0000000001, projected * (1 + change / 100));
      const reason = safeText(forecast.reason, 180);
      inserts.push(`insert or ignore into fx_forecast_ticks (cycle_key,tick_no,apply_at,code,change_pct,base_rate,forecast_rate,reason)
        values (${sq(key)},${ix + 1},${sq(times[ix])},${sq(c.code)},${change.toFixed(7)},${Number(c.rate)},${projected.toPrecision(11)},${sq(reason)});`);
    }
  }
  return { inserts, fallbackCount };
}

// 12 ช่วงถัดไป เริ่มที่ขอบ 5 นาทีถัดไป
function nextTwelveTicks(now = new Date()) {
  const first = Math.ceil((now.getTime() + 20_000) / TICK_MS) * TICK_MS;
  return Array.from({ length: 12 }, (_, i) => new Date(first + i * TICK_MS).toISOString());
}

// เรียกหลังรอบวิเคราะห์รายชั่วโมงที่มีสถานการณ์ใหม่ เพื่อสร้างการเคลื่อนไหวต่อเนื่องด้วยสูตร ไม่เรียก AI ซ้ำ
export async function planSituation({ runId, issues = [], world = "", changes = [] } = {}) {
  if (!runId || situationRunning) return false;
  situationRunning = true;
  const key = `S${runId}`;
  try {
    const codes = new Set();
    for (const c of changes) if (Number(c.o) > 0 && Math.abs((Number(c.n) / Number(c.o) - 1) * 100) >= 0.3) codes.add(String(c.code).toUpperCase());
    for (const x of issues) for (const code of [...(Array.isArray(x.affected) ? x.affected : []), ...(Array.isArray(x.related) ? x.related : [])]) codes.add(String(code).toUpperCase());
    const list = [...codes].filter(code => /^[A-Z]{3}$/.test(code) && code !== "USD").slice(0, 72);
    if (!list.length) return false;
    const [existing] = await q("select status from fx_hourly_cycles where cycle_key=?", [key]);
    if (existing?.status === "ready" || existing?.status === "ready_fallback" || existing?.status === "complete") return false;
    const currencies = await currencyRows(list);
    if (!currencies.length) return false;
    await q(`insert into fx_hourly_cycles (cycle_key,status,model,created_at) values (?, 'generating', ?, datetime('now'))
      on conflict(cycle_key) do update set status='generating',model=excluded.model,error=null,created_at=datetime('now')`, [key, MODEL]);
    // Continuation is a formula-based market simulation, not another AI analysis.
    const forecasts = new Map();
    const times = nextTwelveTicks(new Date());
    const { inserts } = buildTickInserts(key, times, currencies, forecasts, true);
    const fallbackCount = currencies.length;
    // แทนที่ช่วงที่ยังไม่ถูกใช้ของสกุลเงินเหล่านี้ในหน้าต่าง 60 นาทีนี้ (แผนปกติเดิมของชั่วโมงถัดไปที่เลยหน้าต่างไปยังอยู่)
    const inList = currencies.map(c => sq(c.code)).join(",");
    await q(`delete from fx_forecast_ticks where applied_at is null and cycle_key<>? and cycle_key not like 'G%' and cycle_key not like 'E%' and apply_at>=? and apply_at<=? and code in (${inList})`, [key, times[0], times[times.length - 1]]);
    for (let i = 0; i < inserts.length; i += 120) await q(inserts.slice(i, i + 120).join("\\n"));
    await q("update fx_hourly_cycles set status=?,source_run_id=?,currency_count=?,ai_count=?,fallback_count=?,error=?,updated_at=datetime('now') where cycle_key=?",
      ["ready_fallback", runId, currencies.length, 0, fallbackCount, null, key]);
    console.log(`[FX situation] run ${runId}: ${currencies.length} currencies, 12 formula-based follow-through steps (no AI)`);
    return true;
  } catch (error) {
    await q("update fx_hourly_cycles set status='error',error=?,updated_at=datetime('now') where cycle_key=?", [String(error?.message || error).slice(0, 600), key]).catch(() => {});
    console.error("[FX situation] plan:", error?.message || error);
    return false;
  } finally { situationRunning = false; }
}

async function createHourlyPlan(catchup = false) {
  if (generationRunning) return false;
  const catchTimes = catchup ? catchupTicks(new Date()) : null;
  if (catchup && !catchTimes.length) return false;
  generationRunning = true;
  const targetStart = cycleStart(new Date());
  const key = catchup ? `${hourKey(new Date())}C` : hourKey(targetStart);
  try {
    const [existing] = await q("select cycle_key,status,created_at from fx_hourly_cycles where cycle_key=?", [key]);
    if (existing?.status === "ready" || existing?.status === "ready_fallback" || existing?.status === "complete") return false;
    if (existing?.status === "generating" && Date.now() - Date.parse(String(existing.created_at).replace(" ", "T") + "Z") < 20 * 60 * 1000) return false;

    await q(`insert into fx_hourly_cycles (cycle_key,status,model,created_at)
      values (?, 'generating', ?, datetime('now'))
      on conflict(cycle_key) do update set status='generating',model=excluded.model,error=null,created_at=datetime('now')`, [key, MODEL]);

    const currencies = await currencyRows();
    const lastRun = (await q("select id from analysis_runs order by id desc limit 1"))[0]?.id || null;
    // Hourly AI analysis is handled only by ensureHourlyAnalysis() in index.js.
    // This separate worker merely prepares bounded five-minute market movements.
    const forecasts = new Map();
    const times = catchTimes || dateTicks(new Date());
    const { inserts } = buildTickInserts(key, times, currencies, forecasts);
    const fallbackCount = currencies.length;
    const aiError = null;
    for (let i = 0; i < inserts.length; i += 120) await q(inserts.slice(i, i + 120).join("\n"));
    // หากมีช่วงที่ถูกวางโดยแผนสถานการณ์แล้ว ให้ใช้แผนนั้นโดยไม่ซ้อนกัน
    await q("delete from fx_forecast_ticks where cycle_key=? and applied_at is null and exists (select 1 from fx_forecast_ticks s where s.code=fx_forecast_ticks.code and s.apply_at=fx_forecast_ticks.apply_at and s.cycle_key<>fx_forecast_ticks.cycle_key and s.cycle_key like 'S%')", [key]);
    await q(`update fx_hourly_cycles set status=?,source_run_id=?,currency_count=?,ai_count=?,fallback_count=?,error=?,updated_at=datetime('now') where cycle_key=?`,
      ["ready_fallback", lastRun, currencies.length, 0, fallbackCount, aiError, key]);
    console.log(`[FX volatility] cycle ${key}: ${currencies.length} currencies, ${times.length} formula-based market ticks (no AI)`);
    return true;
  } catch (error) {
    await q("update fx_hourly_cycles set status='error',error=?,updated_at=datetime('now') where cycle_key=?", [String(error?.message || error).slice(0, 600), key]).catch(() => {});
    console.error("[FX volatility] cycle generation:", error?.message || error);
    return false;
  } finally { generationRunning = false; }
}

async function applyDueTicks() {
  const nowIso = new Date().toISOString();
  // หลังบอทหลุดนาน ข้ามช่วงที่เลยมาเกิน 90 นาที แทนการเทอัตราทบกันทีเดียวจนกระโดด
  await q("update fx_forecast_ticks set applied_at=datetime('now') where applied_at is null and cycle_key not like 'G%' and cycle_key not like 'E%' and apply_at<?", [new Date(Date.now() - 90 * 60_000).toISOString()]);
  const due = await q(`select cycle_key,tick_no,apply_at,code,change_pct,reason
    from fx_forecast_ticks where applied_at is null and apply_at<=?
    order by apply_at,cycle_key,tick_no,code limit 1200`, [nowIso]);
  if (!due.length) return 0;
  const groups = new Map();
  for (const row of due) {
    const key = `${row.cycle_key}|${row.tick_no}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  let applied = 0;
  for (const [groupKey, items] of groups) {
    const [cycleKey, tickNoText] = groupKey.split("|");
    const tickNo = Number(tickNoText);
    const stmts = [];
    for (const row of items) {
      const code = sq(row.code), ck = sq(cycleKey), change = clamp(Number(row.change_pct) || 0, -STEP_CAP, STEP_CAP);
      const glide = /^[GE]/.test(cycleKey);
      const detail = sq(JSON.stringify({ sev: "market" }));
      const reason = sq(cycleKey.startsWith("G") ? "ทยอยปรับตามผลวิเคราะห์" : cycleKey.startsWith("E") ? "ทยอยปรับตามเหตุการณ์" : "ความเคลื่อนไหวของตลาด");
      const runCol = cycleKey.startsWith("G") && Number(cycleKey.slice(1)) > 0 ? `,${Number(cycleKey.slice(1))}` : ",null";
      stmts.push(`update currencies set rate=cast(printf('%.10g',rate*(1+${change}/100.0)) as real)
        where code=${code} and rate>0 and locked=0 and coalesce(kind,'rp') in ('rp','union')
        and exists (select 1 from fx_forecast_ticks where cycle_key=${ck} and tick_no=${tickNo} and code=${code} and applied_at is null);`);
      stmts.push(`insert into rate_history (code,rate,forecast,reason,detail,run_id)
        select code,rate,rate,${reason},${detail}${runCol} from currencies
        where code=${code} and rate>0 and locked=0 and coalesce(kind,'rp') in ('rp','union')
        and exists (select 1 from fx_forecast_ticks where cycle_key=${ck} and tick_no=${tickNo} and code=${code} and applied_at is null);`);
      stmts.push(`update fx_forecast_ticks set applied_rate=(select rate from currencies where code=${code}),applied_at=datetime('now')
        where cycle_key=${ck} and tick_no=${tickNo} and code=${code} and applied_at is null;`);
    }
    for (let i = 0; i < stmts.length; i += 120) await q(stmts.slice(i, i + 120).join("\n"));
    applied += items.length;
    await q("update fx_hourly_cycles set status='complete',updated_at=datetime('now') where cycle_key=? and not exists (select 1 from fx_forecast_ticks where cycle_key=? and applied_at is null)", [cycleKey, cycleKey]);
  }
  return applied;
}

export async function tickVolatility() {
  if (workerRunning) return;
  workerRunning = true;
  try {
    const applied = await applyDueTicks();
    if (applied) {
      console.log(`[FX volatility] applied ${applied} five-minute market updates`);
      const live = await publishLiveRoutes(["rates", "market"]);
      if (live.updated) console.log(`[FX volatility] refreshed ${live.updated} automatic market boards immediately`);
    }
    // ไม่มีแผนตลาดรอใช้งาน (เพิ่งเปิดบอท/บอทหลุด) → สร้างตารางการเคลื่อนไหวเชิงสูตรของช่วงเวลาที่เหลือ
    const [future] = await q("select count(*) as n from fx_forecast_ticks where applied_at is null and apply_at>?", [new Date().toISOString()]);
    if (!Number(future?.n)) await createHourlyPlan(true);
    await createHourlyPlan();
    // Keep forecast storage bounded; the ordinary rate_history audit remains intact.
    await q("delete from fx_forecast_ticks where julianday(apply_at) < julianday('now','-14 day')").catch(() => {});
    await q("delete from fx_hourly_cycles where created_at < datetime('now','-14 day')").catch(() => {});
  } catch (error) {
    console.error("[FX volatility] worker:", error?.message || error);
  } finally { workerRunning = false; }
}

export const _test = { hourKey, dateTicks, fallbackForecast, catchupTicks, nextTwelveTicks, buildTickInserts };

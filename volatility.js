// Hourly AI market outlook with twelve persisted five-minute movements.
// This runs alongside the existing event-based analysis engine; it does not replace it.
import crypto from "node:crypto";
import { q, getMeta, askAI, sleep, TZN, clamp, sq, pct } from "./lib.js";
import { publishLiveRoutes } from "./auto.js";

const MODEL = "openai/gpt-oss-120b";
const TICK_MS = 5 * 60 * 1000;
const MAX_BATCH = 24;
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

function buildPrompt(world, issues, batch, situationMode = false) {
  return `คุณคือนักวิเคราะห์ภาวะตลาดของระบบเศรษฐกิจโลกโรลเพลย์สมมติ ใช้ข้อมูลที่ให้เท่านั้น และใช้ภาษาไทยทางการ\n\n` +
    `บริบทโลกจากรอบวิเคราะห์ล่าสุด: ${String(world || "ไม่มี").slice(0, 700)}\n` +
    `สถานการณ์ที่ยังส่งผล: ${JSON.stringify((Array.isArray(issues) ? issues : []).slice(0, 12).map(x => ({ headline: x.headline, detail: x.detail, affected: x.affected, related: x.related, stage: x.stage, scale: x.scale })))}\n\n` +
    `ข้อมูลสกุลเงิน: ${JSON.stringify(batch)}\n\n` +
    (situationMode
      ? `งาน: สถานการณ์ข้างต้นเพิ่งถูกวิเคราะห์ และผลหลัก (latest_analysis_change_pct) กำลังถูกทยอยปรับเข้าอัตราอย่างนุ่มนวลอยู่แล้ว ห้ามนับซ้ำ ให้ประเมินเฉพาะความผันผวนหรือแรงตอบสนองเพิ่มเติมเล็กน้อยใน 12 ช่วงถัดไป ช่วงละ 5 นาที (รวม 60 นาที) ว่าแต่ละช่วงควรขึ้นหรือลงกี่เปอร์เซ็นต์ เช่น แรงตอบสนองต่อเนื่อง การปรับฐาน การเก็งกำไร หรือความผันผวนที่ค่อยๆ คลายตัว\n`
      : `งาน: ประเมินว่าใน 12 ช่วงถัดไป ช่วงละ 5 นาที (รวม 60 นาที) แต่ละสกุลเงินควรขยับอย่างไร โดยอาศัยแนวโน้มก่อนหน้า สถานการณ์ที่ยังส่งผล และข้อมูลล่าสุด\n`) +
    `กติกา:\n` +
    `- steps = อาร์เรย์ 12 ค่า เป็นเปอร์เซ็นต์การเปลี่ยนแปลงของแต่ละช่วง (บวก=แข็งค่า ลบ=อ่อนค่า) ใส่เฉพาะสกุลเงินที่สถานการณ์ข้างต้นส่งผลจริง นอกนั้นให้ steps เป็น null\n` +
    `- แต่ละช่วงไม่เกิน ±${STEP_CAP}; ผลรวมของ steps ต้องเล็กและไม่เกินหนึ่งในห้าของผลหลัก ห้ามให้ตลาดขึ้นหรือลงแรงทีเดียว\n` +
    `- ถ้า steps เป็น null ให้ใช้ drift_pct (-0.45 ถึง 0.45) และ volatility_pct (0.08 ถึง 0.40) เพื่อให้ตลาดขึ้นลงเล็กน้อยตามธรรมชาติ\n` +
    `- ห้ามสร้างเหตุการณ์หรือข่าวใหม่; ทุกสกุลต้องมีผลลัพธ์ครบ; reason ไม่เกิน 150 ตัวอักษร\n` +
    `ตอบ JSON object เท่านั้นในรูปแบบ {"forecasts":[{"code":"XYZ","steps":[0.4,0.3,0.2,0.1,0,-0.05,0.05,0,0,0,0,0],"drift_pct":0.05,"volatility_pct":0.18,"reason":"สรุปสั้นๆ"}]}`;
}

async function makeAiForecast(rows, world, issues, situationMode = false) {
  const map = new Map();
  const allowedCodes = new Set(rows.map(row => String(row.code).toUpperCase()));
  const lastPct = new Map(rows.map(r => [String(r.code).toUpperCase(), Number(r.last_analysis_pct) || 0]));
  for (let i = 0; i < rows.length; i += MAX_BATCH) {
    if (i > 0) await sleep(5000);
    const batch = rows.slice(i, i + MAX_BATCH).map(c => ({
      code: c.code, name: c.name, country: c.country,
      current_rate: Number(c.rate),
      approximately_one_hour_ago: Number(c.hour_rate) > 0 ? Number(c.hour_rate) : Number(c.rate),
      one_hour_change_pct: Number(c.hour_rate) > 0 ? +pct(Number(c.rate), Number(c.hour_rate)).toFixed(4) : 0,
      latest_analysis_change_pct: Number(c.last_analysis_pct) || 0,
      latest_market_context: safeText(c.last_reason, 120)
    }));
    const response = await askAI(buildPrompt(world, issues, batch, situationMode));
    const forecasts = Array.isArray(response) ? response : (response?.forecasts || response?.results || []);
    for (const item of forecasts) {
      const code = String(item?.code || "").trim().toUpperCase();
      if (!code || !allowedCodes.has(code)) continue;
      map.set(code, {
        drift: clamp(Number(item.drift_pct) || 0, -0.45, 0.45),
        volatility: clamp(Number(item.volatility_pct) || 0.18, 0.08, 0.40),
        steps: sanitizeSteps(item.steps, lastPct.get(code) || 0),
        reason: safeText(item.reason || "แนวโน้มจากข้อมูลตลาดล่าสุด", 180)
      });
    }
  }
  return map;
}

// ตรวจ steps จาก AI: ต้องมี 12 ตัวเลข จำกัดต่อช่วงและผลรวมรวม เพื่อกันค่ากระโดดเกินเหตุ
function sanitizeSteps(raw, lastAnalysisPct = 0) {
  if (!Array.isArray(raw) || raw.length < 12) return null;
  const steps = raw.slice(0, 12).map(v => clamp(Number(v) || 0, -STEP_CAP, STEP_CAP));
  if (steps.every(v => Math.abs(v) < 1e-9)) return null;
  const totalCap = clamp(Math.max(0.4, Math.abs(lastAnalysisPct) * 0.2), 0.4, 8);
  const total = steps.reduce((a, b) => a + Math.abs(b), 0);
  if (total > totalCap * 2) { const k = (totalCap * 2) / total; return steps.map(v => v * k); }
  return steps;
}

function fallbackForecast(c, situationMode = false) {
  const hourMove = Number(c.hour_rate) > 0 ? pct(Number(c.rate), Number(c.hour_rate)) : 0;
  const last = Number(c.last_analysis_pct) || 0;
  const drift = clamp(hourMove * 0.10 + last * 0.015 + gaussian() * 0.035, -0.25, 0.25);
  const volatility = clamp(0.12 + Math.abs(hourMove) * 0.10 + Math.abs(last) * 0.015, 0.08, 0.30);
  // เมื่อมีสถานการณ์ใหม่แต่ AI ใช้ไม่ได้ ให้ตลาดตามแรงเดิมต่อเนื่องและค่อยๆ คลายตัว (ราว 15% ของผลที่ปรับไปแล้ว)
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

// สร้างคำสั่ง insert ของ 12 ช่วง: ถ้ามี steps จากการวิเคราะห์สถานการณ์ใช้ค่านั้น ไม่มีก็ขึ้นลงเล็กน้อยตามธรรมชาติ
function buildTickInserts(key, times, currencies, aiForecasts, situationMode = false) {
  const inserts = [];
  let fallbackCount = 0;
  for (const c of currencies) {
    const forecast = aiForecasts.get(c.code) || fallbackForecast(c, situationMode);
    if (!aiForecasts.has(c.code)) fallbackCount++;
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

// เรียกหลังรอบวิเคราะห์ที่มีสถานการณ์/เหตุการณ์ใหม่: วิเคราะห์ต่อว่าใน 12 ช่วงถัดไปแต่ละช่วงควรขึ้นหรือลงเท่าไร
// แล้วแทนที่แผนปกติของสกุลเงินที่เกี่ยวข้องในช่วงเวลานั้น (ผู้ใช้เห็นเพียงอัตราที่ขยับตามเวลา)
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
    let aiForecasts = new Map(), aiError = null;
    try { aiForecasts = await makeAiForecast(currencies, world, issues, true); }
    catch (error) { aiError = String(error?.message || error).slice(0, 600); console.error("[FX situation] AI failed; using continuation fallback:", aiError); }
    const times = nextTwelveTicks(new Date());
    const { inserts, fallbackCount } = buildTickInserts(key, times, currencies, aiForecasts, true);
    // แทนที่ช่วงที่ยังไม่ถูกใช้ของสกุลเงินเหล่านี้ในหน้าต่าง 60 นาทีนี้ (แผนปกติเดิมของชั่วโมงถัดไปที่เลยหน้าต่างไปยังอยู่)
    const inList = currencies.map(c => sq(c.code)).join(",");
    await q(`delete from fx_forecast_ticks where applied_at is null and cycle_key<>? and cycle_key not like 'G%' and cycle_key not like 'E%' and apply_at>=? and apply_at<=? and code in (${inList})`, [key, times[0], times[times.length - 1]]);
    for (let i = 0; i < inserts.length; i += 120) await q(inserts.slice(i, i + 120).join("\\n"));
    await q("update fx_hourly_cycles set status=?,source_run_id=?,currency_count=?,ai_count=?,fallback_count=?,error=?,updated_at=datetime('now') where cycle_key=?",
      [fallbackCount ? "ready_fallback" : "ready", runId, currencies.length, aiForecasts.size, fallbackCount, aiError, key]);
    console.log(`[FX situation] run ${runId}: ${currencies.length} currencies, 12 follow-through steps, AI ${aiForecasts.size}, fallback ${fallbackCount}`);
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
    const world = await getMeta("world");
    let issues = [];
    try { issues = JSON.parse((await getMeta("issues_ongoing")) || "[]"); } catch { issues = []; }
    const lastRun = (await q("select id from analysis_runs order by id desc limit 1"))[0]?.id || null;
    let aiForecasts = new Map(), aiError = null;
    try { aiForecasts = await makeAiForecast(currencies, world, issues); }
    catch (error) { aiError = String(error?.message || error).slice(0, 600); console.error("[FX volatility] AI forecast failed; using previous market data:", aiError); }

    const times = catchTimes || dateTicks(new Date());
    const { inserts, fallbackCount } = buildTickInserts(key, times, currencies, aiForecasts);
    for (let i = 0; i < inserts.length; i += 120) await q(inserts.slice(i, i + 120).join("\n"));
    // ถ้าสกุลเงินใดมีช่วงที่ถูกวางโดยการวิเคราะห์สถานการณ์ในเวลาเดียวกันแล้ว ให้ใช้ของสถานการณ์ ไม่ซ้อนกัน
    await q("delete from fx_forecast_ticks where cycle_key=? and applied_at is null and exists (select 1 from fx_forecast_ticks s where s.code=fx_forecast_ticks.code and s.apply_at=fx_forecast_ticks.apply_at and s.cycle_key<>fx_forecast_ticks.cycle_key and s.cycle_key like 'S%')", [key]);
    await q(`update fx_hourly_cycles set status=?,source_run_id=?,currency_count=?,ai_count=?,fallback_count=?,error=?,updated_at=datetime('now') where cycle_key=?`,
      [fallbackCount ? (aiError || fallbackCount === currencies.length ? "ready_fallback" : "ready") : "ready", lastRun,
       currencies.length, aiForecasts.size, fallbackCount, aiError, key]);
    console.log(`[FX volatility] cycle ${key}: ${currencies.length} currencies, ${times.length} prepared ticks, AI ${aiForecasts.size}, fallback ${fallbackCount}`);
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
    // ไม่มีแผนที่รอใช้งานในอนาคตเลย (เพิ่งเปิดบอท/บอทหลุด/สร้างแผนไม่สำเร็จ) → สร้างแผนเร่งด่วนของชั่วโมงนี้ก่อน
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

export const _test = { hourKey, dateTicks, fallbackForecast, catchupTicks, sanitizeSteps, nextTwelveTicks, buildTickInserts };

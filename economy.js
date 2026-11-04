// เครื่องยนต์บัญชีเศรษฐกิจต่อเนื่องของ AWB
// แยกอัตรา spot ที่เกิดขึ้นแล้วออกจากแรงกดดันที่ยังค้าง และทำ migration แบบ idempotent
import crypto from "crypto";
import { q, pct, clamp, sq } from "./lib.js";
import { phaseCount } from "./phasing.js";

export const SHOCK_DECAY = 0.84;
export const SHOCK_HORIZON = 20;
const DECAY = SHOCK_DECAY;
const HORIZON = SHOCK_HORIZON;
const clampPct = x => clamp(Number(x) || 0, -1.25, 1.25);
const slug = s => String(s || "สถานการณ์เศรษฐกิจ").normalize("NFKC").toLowerCase()
  .replace(/[^\p{L}\p{N}]+/gu, " ").trim().slice(0, 100);
const fingerprint = (code, kind, title) => crypto.createHash("sha1")
  .update(`${String(code).toUpperCase()}|${String(kind || "other")}|${slug(title)}`).digest("hex");
const parseJSON = (v, fallback) => { try { return JSON.parse(v || ""); } catch { return fallback; } };

function ageState(elapsed) {
  const n = Math.max(0, Math.floor(Number(elapsed) || 0));
  const intensity = Number(Math.pow(DECAY, n).toFixed(8));
  const roundsLeft = Math.max(0, HORIZON - n);
  return { intensity, roundsLeft, active: roundsLeft > 0 && intensity >= 0.02 ? 1 : 0 };
}

async function addShock({ code, title, detail = "", kind = "other", carryPct, initialPct = carryPct, sourceEventId = null,
  sourceRunId = null, issueId = null, originAt = null, elapsed = 0, key, refreshActive = false, lastRefreshRunId = sourceRunId }) {
  const carry = clampPct(carryPct);
  // v3.4.0 Fix 1: floor lowered from 0.035 to 0.008 so policy/roll-driven shocks with
  // moderate materiality are persisted instead of silently dropped. captureRunShocks
  // still gates on persistence/weight/effect so tiny noise is not recorded.
  if (!code || Math.abs(carry) < 0.008) return false;
  const state = ageState(elapsed);
  const inserted = await q(`insert into economic_shocks
    (fingerprint,code,issue_id,source_event_id,title,detail,kind,initial_pct,carry_pct,intensity,decay,rounds_left,active,source_run_id,origin_at,last_refresh_run_id)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    on conflict(code,fingerprint) do update set
      issue_id=case when economic_shocks.active=0 then excluded.issue_id else economic_shocks.issue_id end,
      source_event_id=case when economic_shocks.active=0 then coalesce(excluded.source_event_id,economic_shocks.source_event_id) else economic_shocks.source_event_id end,
      title=case when economic_shocks.active=0 then excluded.title else economic_shocks.title end,
      detail=case when economic_shocks.active=0 then excluded.detail else economic_shocks.detail end,
      kind=case when economic_shocks.active=0 then excluded.kind else economic_shocks.kind end,
      initial_pct=case when economic_shocks.active=0 then excluded.initial_pct else economic_shocks.initial_pct end,
      carry_pct=case when economic_shocks.active=0 then excluded.carry_pct else economic_shocks.carry_pct end,
      intensity=excluded.intensity,decay=excluded.decay,
      rounds_left=excluded.rounds_left,active=excluded.active,
      source_run_id=case when economic_shocks.active=0 then excluded.source_run_id else economic_shocks.source_run_id end,
      origin_at=case when economic_shocks.active=0 then excluded.origin_at else economic_shocks.origin_at end,
      last_refresh_run_id=excluded.last_refresh_run_id,updated_at=datetime('now')
    where (economic_shocks.active=0 and excluded.active=1)
       or (excluded.active=1 and ?=1 and coalesce(economic_shocks.last_refresh_run_id,-1)<>coalesce(excluded.last_refresh_run_id,-1))
    returning id`, [
    key || fingerprint(code, kind, title), String(code).toUpperCase(), issueId, sourceEventId,
    String(title || "สถานการณ์เศรษฐกิจ").slice(0, 140), String(detail || "").slice(0, 500),
    String(kind || "other").slice(0, 24), Number(initialPct) || 0, carry, state.intensity, DECAY,
    state.roundsLeft, state.active, sourceRunId, originAt, lastRefreshRunId, refreshActive ? 1 : 0,
  ]);
  // Active issue ถูกต่ออายุในแถวเดิมเมื่อมีข้อมูลใหม่คนละรอบ; ไม่สร้าง shock ซ้ำซ้อนหรือบวกแรงกดดันซ้ำ
  return inserted.length > 0;
}

// บันทึกผลกระทบจากประเด็นใหม่ของรอบนี้เพียงครั้งเดียว โดยใช้เฉพาะ factor ที่ผูก issue_id และ ongoing
export async function captureRunShocks(runId, issues = []) {
  const logs = await q(`select l.code,l.factors,r.started_at,coalesce(c.kind,'rp') as kind from analysis_log l
    join analysis_runs r on r.id=l.run_id left join currencies c on c.code=l.code
    where l.run_id=? order by l.code`, [runId]);
  const byId = new Map((issues || []).map(x => [Number(x.id), x]));
  const unionMembers = new Map();
  for (const row of logs.filter(x => x.kind === "union")) {
    unionMembers.set(row.code, await q("select country,member_code from union_members where union_code=? and status='active'", [row.code]));
  }
  const affects = (issue, code, kind) => {
    const related = [...(Array.isArray(issue.affected) ? issue.affected : []), ...(Array.isArray(issue.related) ? issue.related : [])]
      .map(v => String(v).toUpperCase());
    if (!related.length || related.includes(String(code).toUpperCase())) return true;
    if (kind !== "union") return false;
    return (unionMembers.get(code) || []).some(m => related.includes(String(m.member_code || "").toUpperCase()) || related.includes(String(m.country || "").toUpperCase()));
  };
  let created = 0;
  for (const row of logs) {
    const meta = parseJSON(row.factors, {}), factors = Array.isArray(meta?.factors) ? meta.factors : [];
    const handled = new Set();
    for (const f of factors) {
      const issue = byId.get(Number(f.issue_id));
      if (!issue || issue.ongoing !== true) continue;
      const id = Number(issue.id);
      if (handled.has(id)) continue;
      const persistence = clamp(Number(f.persistence) || 0, 0, 1);
      const weight = clamp(Number(f.weight) || 0, 0, 1);
      const effect = Number(f.effect_pct) || 0;
      // v3.4.0 Fix 1: effect floor lowered from 0.5 to 0.15 so accepted policy/roll
      // factors (whose materiality-scaled effect is moderate) still create carryover
      // pressure. weight/persistence gates unchanged.
      if (persistence <= 0 || weight < 0.15 || Math.abs(effect) < 0.15) continue;
      if (!affects(issue, row.code, row.kind)) continue;
      const title = String(issue.headline || issue.title || `ประเด็น #${id}`);
      const carryPct = effect * 0.10 * persistence * weight;
      const ok = await addShock({ code: row.code, title, detail: issue.detail || issue.support || "",
        kind: issue.kind || "other", carryPct, initialPct: effect, issueId: id,
        sourceRunId: runId, originAt: row.started_at, refreshActive: true, lastRefreshRunId: runId });
      if (ok) { created++; handled.add(id); }
    }
    // รุ่นปัจจุบันต้องใช้ issue_id + persistence อย่างชัดแจ้งเท่านั้น:
    // persistence=0 คือการตัดสินใจว่าไม่มีแรงกดดันอนาคต ห้ามเดา shock จาก change_pct เอง
  }
  return created;
}

// เรียกครั้งแรกหลัง deploy และเรียกซ้ำได้จาก /reconcile: ไม่เรียก AI และไม่ replay spot impact
export async function reconcileEconomicState() {
  const currencies = await q(`select code,rate,coalesce(kind,'rp') as kind from currencies
    where code!='USD' and coalesce(kind,'rp') in ('rp','union') order by code`);
  let corrected = 0, missingHistory = 0, recoveredUnlogged = 0, analysisAnchors = 0;
  for (const c of currencies) {
    const [last] = await q("select id,rate,created_at from rate_history where code=? order by id desc limit 1", [c.code]);
    let anchorRate = last ? Number(last.rate) : NaN;
    let cutoff = last?.created_at || null;
    let anchorSource = "rate_history", anchorRunId = null;

    // ถ้าไม่มี rate_history ให้ใช้ผลวิเคราะห์ที่สำเร็จล่าสุดเป็น anchor สำรอง ห้ามเดาค่าเริ่มต้น
    if (!Number.isFinite(anchorRate)) {
      const [anchor] = await q(`select l.new_rate,r.started_at,r.id as run_id
        from analysis_log l join analysis_runs r on r.id=l.run_id
        where l.code=? and r.status in ('done','partial') and l.new_rate is not null
        order by r.started_at desc,l.run_id desc limit 1`, [c.code]);
      if (anchor && Number.isFinite(Number(anchor.new_rate))) {
        anchorRate = Number(anchor.new_rate);
        cutoff = anchor.started_at || null;
        anchorRunId = Number(anchor.run_id) || null;
        anchorSource = "analysis_log";
        analysisAnchors++;
      }
    }
    if (!Number.isFinite(anchorRate)) { missingHistory++; continue; }

    // เริ่มจาก snapshot ที่เชื่อถือได้ แล้วเดินไปข้างหน้าด้วยรายการที่ไม่มี ledger entry เท่านั้น
    let expected = anchorRate;
    const pending = [];
    const after = cutoff || "1970-01-01 00:00:00";
    const evs = await q(`select e.id,e.title,e.impact,coalesce(e.decided_at,e.created_at) as at
      from awb_events e where e.code=? and e.status='accepted' and coalesce(e.impact,0)<>0
      and coalesce(e.decided_at,e.created_at)>=?
      and not exists (select 1 from rate_history h where h.code=e.code
        and instr(coalesce(h.reason,''),'เหตุการณ์: '||e.title)=1
        and abs(julianday(h.created_at)-julianday(coalesce(e.decided_at,e.created_at))) < 0.00003)
      order by at,e.id`, [c.code, after]);
    for (const e of evs) pending.push({ at: e.at || "", order: Number(e.id) || 0, type: "event", row: e });

    const missedLogs = await q(`select l.run_id,l.old_rate,l.new_rate,r.started_at as at
      from analysis_log l join analysis_runs r on r.id=l.run_id
      where l.code=? and r.status in ('done','partial') and r.started_at>=?
      and (? is null or r.id<>?)
      and not exists (select 1 from rate_history h where h.code=l.code and h.run_id=l.run_id)
      order by r.started_at,l.run_id`, [c.code, after, anchorRunId, anchorRunId]);
    for (const l of missedLogs) pending.push({ at: l.at || "", order: Number(l.run_id) || 0, type: "analysis", row: l });

    pending.sort((a,b) => a.at.localeCompare(b.at) || a.order-b.order || a.type.localeCompare(b.type));
    for (const item of pending) {
      const r = item.row;
      if (item.type === "event") {
        const impact = Number(r.impact);
        expected = impact <= -100 ? 0 : Math.max(0, expected * (1 + impact / 100));
      } else {
        const oldRate = Number(r.old_rate), newRate = Number(r.new_rate);
        if (!(oldRate > 0) || !(newRate >= 0)) continue;
        expected = newRate === 0 ? 0 : Math.max(0, expected * (newRate / oldRate));
      }
    }

    const current = Number(c.rate);
    const mismatch = !Number.isFinite(current) || Math.abs(current - expected) > Math.max(1e-12, Math.abs(expected) * 1e-10);
    if (mismatch || pending.length || anchorSource === "analysis_log") {
      await q("update currencies set rate=? where code=?", [expected, c.code]);
      const detail = JSON.stringify({ source: "ledger_reconciliation_v6", anchor_source: anchorSource,
        last_history_id: last?.id ?? null, unlogged_events: evs.map(x => x.id),
        unlogged_runs: missedLogs.map(x => x.run_id), previous_rate: Number.isFinite(current) ? current : null,
        corrected_rate: expected });
      await q(`insert into rate_history (code,rate,forecast,reason,detail)
        values (?,?,?,?,?)`, [c.code, expected, expected,
        mismatch ? "ซ่อมยอดค่าเงินจากบัญชีประวัติ/ผลวิเคราะห์และเหตุการณ์ที่ไม่มี snapshot (ไม่ใช้ค่าเริ่มต้น)" : "ตรวจสอบบัญชีเศรษฐกิจและบันทึกรายการที่ขาด",
        detail]);
      if (mismatch) corrected++;
      if (pending.length) recoveredUnlogged += pending.length;
    }
  }

  const runs = await q(`select id,started_at,issues,status from analysis_runs
    where status in ('done','partial') order by id`);
  const runPos = new Map(runs.map((r, i) => [Number(r.id), i]));
  const latestPos = Math.max(0, runs.length - 1);
  let eventsBackfilled = 0, analysesBackfilled = 0;

  // เหตุการณ์ AWB ที่รับแล้วมีผล spot อยู่ใน rate_history ก่อนแล้ว:
  // สร้างเฉพาะแรงกดดันอนาคต ไม่ replay ผล spot เดิม
  const events = await q(`select id,code,type,title,body,impact,created_at,decided_at from awb_events
    where status='accepted' and coalesce(impact,0)<>0 order by id`);
  for (const e of events) {
    const [exists] = await q("select id from economic_shocks where code=? and fingerprint=? limit 1", [e.code, `awb:${e.id}`]);
    if (exists) continue;
    const ts = e.decided_at || e.created_at;
    const elapsed = ts ? runs.filter(r => r.started_at && r.started_at > ts).length : HORIZON;
    const carry = Number(e.impact) * 0.10;
    const ok = await addShock({ code: e.code, title: e.title, detail: e.body, kind: e.type || "event",
      carryPct: carry, initialPct: e.impact, sourceEventId: e.id, originAt: ts, elapsed, key: `awb:${e.id}` });
    if (ok) eventsBackfilled++;
  }

  // อ่านผลวิเคราะห์ย้อนหลังทั้งหมด แต่สร้าง shock เฉพาะประเด็นที่ระบุว่ายังดำเนินอยู่
  const logs = await q(`select l.run_id,l.code,l.old_rate,l.new_rate,l.factors,r.started_at,r.issues,coalesce(c.kind,'rp') as kind
    from analysis_log l join analysis_runs r on r.id=l.run_id left join currencies c on c.code=l.code
    where r.status in ('done','partial') order by l.run_id,l.code`);
  const historicUnionMembers = new Map();
  for (const row of logs.filter(x => x.kind === "union")) {
    if (!historicUnionMembers.has(row.code)) historicUnionMembers.set(row.code,
      await q("select country,member_code from union_members where union_code=? and status='active'", [row.code]));
  }
  const affectsHistoric = (issue, row) => {
    const codes = [...(Array.isArray(issue.affected) ? issue.affected : []), ...(Array.isArray(issue.related) ? issue.related : [])]
      .map(v => String(v).toUpperCase());
    if (!codes.length || codes.includes(String(row.code).toUpperCase())) return true;
    if (row.kind !== "union") return false;
    return (historicUnionMembers.get(row.code) || []).some(m => codes.includes(String(m.member_code || "").toUpperCase()) || codes.includes(String(m.country || "").toUpperCase()));
  };
  for (const l of logs) {
    const issues = parseJSON(l.issues, []);
    if (!Array.isArray(issues) || !issues.length || !(Number(l.old_rate) > 0)) continue;
    const elapsed = latestPos - (runPos.get(Number(l.run_id)) ?? latestPos);
    const meta = parseJSON(l.factors, {}), factors = Array.isArray(meta?.factors) ? meta.factors : [];
    const byId = new Map(issues.map(x => [Number(x.id), x]));
    const handled = new Set();
    for (const f of factors) {
      const issue = byId.get(Number(f.issue_id));
      if (!issue || issue.ongoing !== true || !(Number(f.persistence) > 0) || !affectsHistoric(issue, l)) continue;
      const id = Number(issue.id);
      if (handled.has(id)) continue;
      handled.add(id);
      const title = String(issue.headline || issue.title || "สถานการณ์เศรษฐกิจ");
      const weight = clamp(Number(f.weight) || 0, 0, 1), persistence = clamp(Number(f.persistence) || 0, 0, 1);
      const effect = Number(f.effect_pct) || 0;
      if (await addShock({ code: l.code, title, detail: issue.detail || issue.support || "", kind: issue.kind || "other",
        carryPct: effect * 0.10 * persistence * weight, initialPct: effect, issueId: id,
        sourceRunId: l.run_id, originAt: l.started_at })) analysesBackfilled++;
    }
    if (!factors.length) {
      const related = issues.filter(x => x.ongoing === true && affectsHistoric(x, l));
      if (related.length) {
        const actual = Number(l.new_rate) === 0 ? -100 : pct(Number(l.new_rate), Number(l.old_rate));
        const share = actual / related.length;
        for (const issue of related) {
          const title = String(issue.headline || issue.title || "สถานการณ์เศรษฐกิจ");
          if (await addShock({ code: l.code, title, detail: issue.detail || "", kind: issue.kind || "other",
            carryPct: share * 0.08, initialPct: share, issueId: Number(issue.id) || null,
            sourceRunId: l.run_id, originAt: l.started_at })) analysesBackfilled++;
        }
      }
    }
  }

  const [active] = await q("select count(*) as n from economic_shocks where active=1 and rounds_left>0");
  const [allShocks] = await q("select count(*) as n from economic_shocks");
  return { checked: currencies.length, corrected, missingHistory, recoveredUnlogged, analysisAnchors,
    eventsBackfilled, analysesBackfilled, activeShocks: Number(active?.n) || 0,
    totalShocks: Number(allShocks?.n) || 0, historyRowsRead: logs.length + events.length };
}

// v3.4.0 Fix 2: apply exactly one sub-phase of each pending phased rate adjustment
// per analysis/cron tick. The per-tick step is recomputed from remaining_pct so
// concurrent adjustments (which accumulate in the queue) are always split evenly.
// Restart-safe: state lives in rate_phase_queue. Locked currencies are skipped.
export async function applyPendingRatePhases() {
  const pending = await q(`select q.code,q.remaining_pct,q.source_run_id,q.reason,coalesce(c.locked,0) as locked
    from rate_phase_queue q left join currencies c on c.code=q.code`);
  if (!pending.length) return { applied: 0, completed: 0, skipped: 0 };
  const stmts = [];
  let applied = 0, completed = 0, skipped = 0;
  for (const row of pending) {
    const remaining = Number(row.remaining_pct) || 0;
    const code = sq(String(row.code));
    if (Math.abs(remaining) < 0.001) { stmts.push(`delete from rate_phase_queue where code=${code};`); completed++; continue; }
    if (Number(row.locked)) { skipped++; continue; }   // ผู้ดูแลระบบล็อกอัตราไว้: ค้างเฟสไว้ ไม่ลบ ไม่หัก
    const n = phaseCount(remaining);                   // >= 2 (PHASE_MIN_DELTA_PCT floor ensures this)
    const step = +(remaining / n).toFixed(4);
    const newRemaining = +(remaining - step).toFixed(4);
    const reason = sq(`ปรับอัตราแบบค่อยเป็นค่อยไป ${step >= 0 ? "+" : ""}${step.toFixed(2)}% (เหลืออีก ${Math.abs(newRemaining).toFixed(2)}% จากเป้าหมาย)${row.reason ? " · " + String(row.reason).slice(0, 120) : ""}`);
    const detail = sq(JSON.stringify({ sev: "phased", phased: true, phase_step_pct: step,
      phase_remaining_before: remaining, phase_remaining_after: newRemaining, phases_total: n,
      source_run_id: Number(row.source_run_id) || null }));
    stmts.push(
      `update currencies set rate=cast(printf('%.8g', max(0.0, rate*(1+${step}/100.0))) as real) where code=${code} and locked=0 and rate>0;`,
      `insert into rate_history (code,rate,forecast,reason,detail) select code,rate,rate,${reason},${detail} from currencies where code=${code};`
    );
    if (Math.abs(newRemaining) < 0.001) { stmts.push(`delete from rate_phase_queue where code=${code};`); completed++; }
    else { stmts.push(`update rate_phase_queue set remaining_pct=${newRemaining}, updated_at=datetime('now') where code=${code};`); }
    applied++;
  }
  if (stmts.length) await q(stmts.join("\n"));
  return { applied, completed, skipped, pending: pending.length };
}

export async function getActiveShocks(code = null, limit = 100) {
  return code
    ? q(`select code,title,kind,source_event_id,carry_pct,intensity,rounds_left,created_at
      from economic_shocks where active=1 and rounds_left>0 and code=? order by id desc limit ?`, [String(code).toUpperCase(), limit])
    : q(`select code,title,kind,source_event_id,carry_pct,intensity,rounds_left,created_at
      from economic_shocks where active=1 and rounds_left>0 order by id desc limit ?`, [limit]);
}

// v3.4.0 Fix 3: retroactive re-analysis of historical policies/events that were
// previously analysed with ZERO policy impact. Re-scores stored factors using the
// now policy-aware materiality floor, computes the cumulative rate correction per
// currency, and applies it (phased, per Fix 2). Idempotent via a meta marker.
// Shared by the /reanalyze slash command (admin.js, uses the bot's q) and the
// standalone script scripts/reanalyze-history.js (uses its own D1 fetch q).
import { chunkD1Rows } from "../core/d1-batching.js";
import { isPolicyRollIssue, POLICY_IMPACT_FLOOR } from "../economy/economic-scoring.js";
import { planPhase } from "../features/phasing.js";

export const REANALYZE_MARKER_KEY = "reanalyze_v3_4_0_marker";
const parseJSON = (v, fallback) => { try { return JSON.parse(v || ""); } catch { return fallback; } };

/**
 * Recompute what one analysis_log row's change_pct SHOULD have been with the
 * policy-aware floor. Returns { oldChangePct, newChangePct, deltaPct, factors }.
 * Recovers the raw AI proposal from the stored (old) scaled effect and the
 * stored per-factor economic_score, then re-averages with the floored score.
 */
export function recomputeLogDelta(logRow, issuesById = new Map()) {
  const oldChangePct = Number(logRow.change_pct) || 0;
  const detail = parseJSON(logRow.factors, {});
  const factors = Array.isArray(detail?.factors) ? detail.factors : [];
  if (!factors.length) return { oldChangePct, newChangePct: oldChangePct, deltaPct: 0, factors: 0, skipped: "no_factors" };
  const w = f => Math.max(0.05, Math.abs(Number(f.proposed_effect_pct) || Number(f.effect_pct) || 0) * Math.max(0.05, Number(f.weight) || 0.05));
  let wSum = 0, oldScoreSum = 0, newScoreSum = 0, policyCount = 0;
  for (const f of factors) {
    const weight = w(f); wSum += weight;
    const oldScore = Number.isFinite(Number(f.economic_score)) ? Number(f.economic_score) / 100 : 0;
    oldScoreSum += weight * oldScore;
    const issue = issuesById.get(Number(f.issue_id)) || {};
    const policyRoll = isPolicyRollIssue(issue);
    if (policyRoll) policyCount++;
    const newScore = policyRoll ? Math.max(oldScore, POLICY_IMPACT_FLOOR) : oldScore;
    newScoreSum += weight * newScore;
  }
  if (!wSum) return { oldChangePct, newChangePct: oldChangePct, deltaPct: 0, factors: factors.length, skipped: "zero_weight" };
  const oldAverage = oldScoreSum / wSum;
  const newAverage = newScoreSum / wSum;
  // adjusted = raw_ai_change * average  (applyEconomicMateriality formula).
  // When the old average was ~0 (policy scored zero under the old harsh caps),
  // division is undefined; recover the AI's raw proposal as the sum of the
  // stored per-factor proposed_effect_pct (which the AI gave as the signed drivers).
  const sumProposed = factors.reduce((s, f) => s + (Number(f.proposed_effect_pct) || Number(f.effect_pct) || 0), 0);
  const rawAiChange = oldAverage > 1e-9 && Math.abs(oldChangePct) > 1e-9 ? oldChangePct / oldAverage : sumProposed;
  const newChangePct = rawAiChange * newAverage;
  return { oldChangePct, newChangePct: +newChangePct.toFixed(4), deltaPct: +(newChangePct - oldChangePct).toFixed(4),
    factors: factors.length, policyCount, oldAverage: +oldAverage.toFixed(4), newAverage: +newAverage.toFixed(4) };
}

/**
 * Run the full retroactive reanalysis.
 * q: async (sql, params) => rows  (D1 query function).
 * opts: { since?: 'YYYY-MM-DD', currency?: 'SPR', dryRun?: boolean }
 * Returns { scannedRuns, scannedLogs, corrections: {code: deltaPct}, applied, marker }.
 */
export async function reanalyzeHistory(q, opts = {}) {
  const since = opts.since ? String(opts.since).slice(0, 10) : "1970-01-01";
  const currency = opts.currency ? String(opts.currency).toUpperCase().slice(0, 8) : null;
  const dryRun = opts.dryRun !== false;

  // Idempotency: skip run_ids already processed in a prior (non-dry) reanalysis.
  // Do not swallow marker-read failures: this marker is the duplicate-apply
  // guard. If D1 cannot be read, fail closed instead of risking a second apply.
  const markerRow = await q("select v from meta where k=?", [REANALYZE_MARKER_KEY]);
  // A missing row is represented as JSON `null`. JSON.parse("null") succeeds
  // and returns null (it does not use parseJSON's fallback), so normalize the
  // decoded value before reading any marker fields. Also tolerate old/corrupt
  // marker values without losing the ability to run a fresh reanalysis.
  const parsedMarker = parseJSON(markerRow?.[0]?.v ?? null, null);
  const marker = parsedMarker && typeof parsedMarker === "object" && !Array.isArray(parsedMarker)
    ? parsedMarker
    : {};
  const processedIds = Array.isArray(marker.processed_run_ids) ? marker.processed_run_ids : [];
  const processed = new Set(processedIds.map(Number).filter(Number.isSafeInteger));

  const runs = await q(`select id, started_at, issues from analysis_runs
    where status in ('done','partial') and started_at >= ? order by id`, [since]);
  const runIds = runs.map(r => Number(r.id)).filter(id => !processed.has(id));
  if (!runIds.length) return { scannedRuns: 0, scannedLogs: 0, corrections: {}, applied: false, dryRun, note: "no new runs to reanalyse (all already processed or since filter empty)" };

  const issuesByRun = new Map(runs.map(r => [Number(r.id),
    new Map((parseJSON(r.issues, []) || []).map(x => [Number(x.id), x]))]));

  // แบ่งชุดตามลิมิตตัวแปรของ D1 (รอบรายชั่วโมงสะสมเกิน 100 ได้ภายในไม่กี่วัน) runIds เรียงอยู่แล้ว ลำดับผลจึงเท่าเดิม
  const logs = [];
  for (const part of chunkD1Rows(runIds, 1)) {
    const marks = part.map(() => "?").join(",");
    logs.push(...await q(`select run_id,code,old_rate,change_pct,new_rate,factors from analysis_log
        where run_id in (${marks})${currency ? " and code=?" : ""} order by run_id,code`, currency ? [...part, currency] : part));
  }

  // Cumulative multiplicative correction per currency: product(new)/product(old) - 1
  const factorByCode = new Map();
  let policyLogs = 0;
  for (const row of logs) {
    const issuesById = issuesByRun.get(Number(row.run_id)) || new Map();
    const r = recomputeLogDelta(row, issuesById);
    if (r.policyCount > 0) policyLogs++;
    if (Math.abs(r.deltaPct) < 0.001) continue;
    const code = String(row.code).toUpperCase();
    const oldFactor = 1 + r.oldChangePct / 100;
    const newFactor = 1 + r.newChangePct / 100;
    const cur = factorByCode.get(code) || { newF: 1, oldF: 1, deltaSum: 0, runs: 0 };
    cur.newF *= Math.max(0, newFactor);
    cur.oldF *= Math.max(0, oldFactor);
    cur.deltaSum += r.deltaPct;
    cur.runs++;
    factorByCode.set(code, cur);
  }
  const corrections = {};
  for (const [code, cur] of factorByCode) {
    const deltaPct = cur.oldF > 0 ? (cur.newF / cur.oldF - 1) * 100 : 0;
    if (Math.abs(deltaPct) >= 0.05) corrections[code] = +deltaPct.toFixed(3);
  }

  let applied = false;
  if (!dryRun && Object.keys(corrections).length) {
    const stmts = [];
    for (const [code, deltaPct] of Object.entries(corrections)) {
      const phase = planPhase(deltaPct);
      // Apply first phase immediately; remainder persists in rate_phase_queue (Fix 2).
      const immediate = phase ? phase.immediatePct : deltaPct;
      const C = "'" + code.replace(/'/g, "''") + "'";
      const reason = "'" + `ย้อนวิเคราะห์นโยบาย/เหตุการณ์เก่า (v3.4.0) ปรับค่าเงินสะสม ${deltaPct >= 0 ? "+" : ""}${deltaPct.toFixed(2)}% แบบค่อยเป็นค่อยไป`.replace(/'/g, "''") + "'";
      const detail = "'" + JSON.stringify({ sev: "reanalyze", reanalyze: true, delta_pct: deltaPct,
        phase_remaining_pct: phase ? phase.remainingPct : 0, since, currency }).replace(/'/g, "''") + "'";
      stmts.push(
        `update currencies set rate=cast(printf('%.8g', max(0.0, rate*(1+${immediate}/100.0))) as real) where code=${C} and locked=0 and rate>0;`,
        `insert into rate_history (code,rate,forecast,reason,detail) select code,rate,rate,${reason},${detail} from currencies where code=${C};`
      );
      if (phase && Math.abs(phase.remainingPct) >= 0.001) {
        stmts.push(`insert into rate_phase_queue (code,remaining_pct,target_pct,source_run_id,reason)
          values (${C},${phase.remainingPct},${phase.targetPct},null,${reason})
          on conflict(code) do update set remaining_pct=rate_phase_queue.remaining_pct+excluded.remaining_pct,
            target_pct=rate_phase_queue.target_pct+excluded.target_pct, reason=excluded.reason, updated_at=datetime('now');`);
      }
    }
    const newMarker = { at: new Date().toISOString().slice(0, 19).replace("T", " "),
      since, currency, processed_run_ids: [...new Set([...processed, ...runIds])],
      corrections };
    stmts.push(`insert or replace into meta (k,v) values ('${REANALYZE_MARKER_KEY}','${JSON.stringify(newMarker).replace(/'/g, "''")}');`);
    await q(stmts.join("\n"));
    applied = true;
  }
  return { scannedRuns: runIds.length, scannedLogs: logs.length, policyLogs,
    corrections, applied, dryRun, processedRunIds: runIds, note: applied ? "corrections applied (phased)" : dryRun ? "dry-run preview only" : "no material correction" };
}

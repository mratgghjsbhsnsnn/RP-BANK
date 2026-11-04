#!/usr/bin/env node
// v3.4.0 Fix 3: standalone retroactive re-analysis of historical policies/events.
// Run:  node scripts/reanalyze-history.js [--since=YYYY-MM-DD] [--currency=SPR] [--dry-run] [--apply]
// Env vars (same as the bot): CF_ACCOUNT, CF_DB (D1 database id), CF_TOKEN (Cloudflare API token)
// Default mode is DRY-RUN (preview only). Pass --apply to actually apply the correction.
// Idempotent: a meta marker records processed run_ids; re-running never double-counts.
import { reanalyzeHistory } from "../reanalyze.js";

const args = Object.fromEntries(process.argv.slice(2).map(a => {
  const m = a.match(/^--([^=]+)(?:=(.*))?$/);
  return m ? [m[1], m[2] ?? true] : [a, true];
}));
const since = typeof args.since === "string" ? args.since : undefined;
const currency = typeof args.currency === "string" ? args.currency : undefined;
const dryRun = !args.apply; // default dry-run; --apply applies for real

const { CF_ACCOUNT, CF_DB, CF_TOKEN } = process.env;
if (!CF_ACCOUNT || !CF_DB || !CF_TOKEN) {
  console.error("ต้องกำหนด env vars: CF_ACCOUNT, CF_DB, CF_TOKEN (เหมือนบอท)");
  process.exit(1);
}

async function d1(sql, params = []) {
  const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${CF_ACCOUNT}/d1/database/${CF_DB}/query`, {
    method: "POST",
    headers: { Authorization: `Bearer ${CF_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ sql, params }),
    signal: AbortSignal.timeout(60_000),
  });
  const j = await r.json();
  if (!j.success) throw new Error("D1: " + JSON.stringify(j.errors));
  return j.result?.[0]?.results || [];
}

console.log(`Reanalyze v3.4.0 · mode=${dryRun ? "DRY-RUN (preview)" : "APPLY"} · since=${since || "all"} · currency=${currency || "all"}`);
const result = await reanalyzeHistory(d1, { since, currency, dryRun });
console.log(`Scanned runs: ${result.scannedRuns} · log rows: ${result.scannedLogs} · rows with policy factors: ${result.policyLogs || 0}`);
if (Object.keys(result.corrections).length) {
  console.log("Cumulative correction per currency:");
  for (const [c, p] of Object.entries(result.corrections)) console.log(`  ${c}: ${p >= 0 ? "+" : ""}${p.toFixed(3)}%`);
} else {
  console.log("No material correction (policies already fully impactful, or no policy factors in range).");
}
console.log(result.note);
if (dryRun && Object.keys(result.corrections).length) {
  console.log("Re-run with --apply to apply (phased, per Fix 2; first phase immediate, remainder persisted).");
}
process.exit(0);

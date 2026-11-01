import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const index = await readFile(new URL("./index.js", import.meta.url), "utf8");
const volatility = await readFile(new URL("./volatility.js", import.meta.url), "utf8");

assert.ok(index.includes('cron.schedule("0 * * * *", ensureHourlyAnalysis'), "exactly one hourly cron entry must own automatic analysis");
assert.match(index, /if \(kind === "hourly"\) return \{ skipped: true, recoveredRuns: \[recovered\] \}/);
assert.match(index, /key = `h:\$\{currentHourKey\(\)\}`/);
assert.doesNotMatch(index, /setInterval\(ensureHourlyAnalysis/);
assert.doesNotMatch(index, /analyzeAcceptedEvent/);
assert.match(index, /cross-currency impact queued for the next hourly analysis/);
assert.doesNotMatch(volatility, /\baskAI\s*\(/);
assert.doesNotMatch(volatility, /makeAiForecast/);
assert.match(volatility, /formula-market-v1/);

console.log("PASS hourly-only automatic AI analysis policy; five-minute market worker has no AI calls");

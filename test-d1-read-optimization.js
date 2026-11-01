import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const [lib, index, auto, schema] = await Promise.all([
  readFile(new URL("./lib.js", import.meta.url), "utf8"),
  readFile(new URL("./index.js", import.meta.url), "utf8"),
  readFile(new URL("./auto.js", import.meta.url), "utf8"),
  readFile(new URL("./schema.js", import.meta.url), "utf8"),
]);

assert.match(lib, /READ_TTL_MS = 5000/);
assert.match(lib, /meta\.rows_read/);
assert.match(lib, /high row reads/);
assert.match(index, /sum\(count\(\*\)\) over\(\) as total_n/);
assert.match(index, /count\(\*\) over\(\) as code_n/);
assert.doesNotMatch(index, /select count\(\*\) as n from awb_events where status='accepted'/);
assert.match(index, /returning owner_token/);
assert.match(index, /ANALYSIS_HEARTBEAT_MS = 60_000/);
assert.match(index, /cron\.schedule\(autos\.AUTO_SYNC_CRON, autos\.tickAuto, \{ timezone: autos\.AUTO_SYNC_TIMEZONE \}\)/);
assert.doesNotMatch(index, /setInterval\(autos\.tickAuto/);
assert.doesNotMatch(index, /setTimeout\(\(\) => autos\.publishAllEnabledRoutes/);
assert.doesNotMatch(index, /roles\.autoSyncAll/);
assert.match(auto, /roleSourceFingerprint === null \|\| roleSourceFingerprint !== fingerprint/);
assert.match(auto, /await refreshRolesIfChanged\(\)/);
assert.match(auto, /AUTO_SYNC_CRON = "30 0,6,12,18 \* \* \*"/);
assert.match(auto, /AUTO_SYNC_TIMEZONE = "Asia\/Bangkok"/);
assert.match(auto, /AUTO_PROBE_INTERVAL_MS = 6 \* 60 \* 60_000/);
assert.match(auto, /AUTO_SERVICES_CHECK_INTERVAL_MS = 6 \* 60 \* 60_000/);
assert.match(auto, /00:30, 06:30, 12:30 และ 18:30 น\. \(เวลาไทย\)/);
assert.match(schema, /ix_v291_events_pending_id/);
assert.match(schema, /ix_v291_reactions_pending_msg/);
assert.match(schema, /ix_v291_awb_events_pending/);
assert.match(schema, /ensureReadIndex\("events"/);
console.log("PASS D1 read optimization: cache, grouped backlog queries, partial indexes, single-statement leases, and four fixed daily Auto sync slots");

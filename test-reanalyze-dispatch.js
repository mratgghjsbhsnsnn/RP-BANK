import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const index = await readFile(new URL("./index.js", import.meta.url), "utf8");
const community = await readFile(new URL("./community.js", import.meta.url), "utf8");

const start = index.indexOf('if (n === "reanalyze")');
const status = index.indexOf('if (n === "reanalyze-status")');
const moduleDispatch = index.indexOf('for (const m of [panels, multi, gold, union, admin, roles, community, autos, insights])');
assert.ok(start >= 0 && status > start, "full-history commands must have explicit core handlers");
assert.ok(moduleDispatch > status, "core full-history handlers must run before feature-module dispatch");
assert.match(index, /let watchedChannelIds = new Set\(\), ignoredChannelIds = new Set\(\)/, "watch state must use explicit, initialized identifiers");
assert.match(index, /watchedChannelIds\.has\(String\(id\)\)/, "message filter must use initialized watched-channel state");
assert.doesNotMatch(index, /\bwatch\.has\(/, "no unbound watch identifier may remain");
for (const command of ["reanalyze", "reanalyze-status", "reanalyze-impact"]) {
  assert.match(community, new RegExp(`(?:\\"${command}\\"|${command}): \\"admin\\"`), `${command} must route to the admin channel`);
}
console.log("PASS reanalyze dispatch: core routing, initialized watch state, and admin-channel routes");

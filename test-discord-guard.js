import test from "node:test";
import assert from "node:assert/strict";
import { createDiscordGuard } from "./discord-guard.js";
const res = (status, h = {}) => ({ status, headers: { get: k => h[k] ?? null } });

test("global 429 stops further requests but not interaction replies", async () => {
  let calls = 0;
  const g = createDiscordGuard(async () => (++calls === 1 ? res(429, { "retry-after": "100" }) : res(200)), { log() {} });
  await g.request("https://discord.com/api/v10/gateway/bot");
  await assert.rejects(g.request("https://discord.com/api/v10/channels/1/messages"), { code: "DISCORD_PAUSED" });
  assert.equal((await g.request("https://discord.com/api/v10/interactions/1/t/callback")).status, 200);
  assert.equal(calls, 2);
});

test("many invalid requests open the breaker; shared scope is not counted", async () => {
  let scope = "shared", status = 429;
  const g = createDiscordGuard(async () => res(status, { "x-ratelimit-scope": scope }), { maxInvalid: 3, log() {} });
  for (let n = 0; n < 5; n++) await g.request("/users/1");
  assert.equal(g.pausedMs(), 0);
  status = 403; scope = null;
  for (let n = 0; n < 3; n++) await g.request("/users/1");
  assert.ok(g.pausedMs() > 0);
});

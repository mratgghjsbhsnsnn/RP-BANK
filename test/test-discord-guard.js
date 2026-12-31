import test from "node:test";
import assert from "node:assert/strict";
import { createDiscordGuard } from "../src/core/discord-guard.js";

const response = (status, headers = {}, body = "") => new Response(body, { status, headers });

function fakeClock() {
  let time = 1_000;
  return {
    now: () => time,
    sleep: async ms => { time += ms; },
    get time() { return time; },
  };
}

test("global 429 pauses regular REST requests and drains them without dropping", async () => {
  const clock = fakeClock();
  let calls = 0;
  const guard = createDiscordGuard(async () => {
    calls++;
    return calls === 1
      ? response(429, { "retry-after": "2", "x-ratelimit-scope": "global" }, '{"retry_after":2,"global":true}')
      : response(200);
  }, { now: clock.now, sleep: clock.sleep, log() {} });

  await guard.request("https://discord.com/api/v10/gateway/bot");
  assert.equal(guard.pausedMs(), 2_000);
  const result = await guard.request("https://discord.com/api/v10/channels/1/messages");
  assert.equal(result.status, 200);
  assert.equal(calls, 2);
  assert.equal(clock.time, 3_000);
});

test("interaction callbacks bypass the extra pause so ACKs are not delayed", async () => {
  const clock = fakeClock();
  let calls = 0;
  const guard = createDiscordGuard(async () => {
    calls++;
    return calls === 1
      ? response(429, { "retry-after": "20", "x-ratelimit-scope": "global" })
      : response(200);
  }, { now: clock.now, sleep: clock.sleep, log() {} });

  await guard.request("https://discord.com/api/v10/channels/1/messages");
  const before = clock.time;
  const result = await guard.request("https://discord.com/api/v10/interactions/1/token/callback");
  assert.equal(result.status, 200);
  assert.equal(clock.time, before);
  assert.equal(calls, 2);
});

test("shared 429 is excluded from invalid-request count; other invalid responses trip breaker", async () => {
  const clock = fakeClock();
  let status = 429, scope = "shared";
  const guard = createDiscordGuard(async () => response(status, scope ? { "x-ratelimit-scope": scope } : {}), {
    maxInvalid: 3, now: clock.now, sleep: clock.sleep, log() {},
  });
  for (let n = 0; n < 5; n++) await guard.request("https://discord.com/api/v10/channels/1/messages");
  assert.equal(guard.invalidCount(), 0);
  assert.equal(guard.pausedMs(), 0);

  status = 403; scope = "";
  for (let n = 0; n < 3; n++) await guard.request("https://discord.com/api/v10/guilds/1/members/2");
  assert.equal(guard.invalidCount(), 3);
  assert.equal(guard.pausedMs(), 10 * 60_000);
});

test("route/user 429 is returned to discord.js without globally pausing unrelated routes", async () => {
  const clock = fakeClock();
  let calls = 0;
  const guard = createDiscordGuard(async () => {
    calls++;
    return calls === 1 ? response(429, { "retry-after": "1", "x-ratelimit-scope": "user" }) : response(200);
  }, { now: clock.now, sleep: clock.sleep, log() {} });
  const limited = await guard.request("https://discord.com/api/v10/channels/1/messages");
  assert.equal(limited.status, 429);
  assert.equal(guard.pausedMs(), 0);
  assert.equal((await guard.request("https://discord.com/api/v10/guilds/1")).status, 200);
});

test("401 on a normal bot REST route pauses requests for credential correction", async () => {
  const clock = fakeClock();
  const guard = createDiscordGuard(async () => response(401), {
    now: clock.now, sleep: clock.sleep, log() {},
  });
  await guard.request("https://discord.com/api/v10/guilds/1");
  assert.equal(guard.pausedMs(), 10 * 60_000);
});

test("Cloudflare HTML block page pauses ordinary REST traffic", async () => {
  const clock = fakeClock();
  const guard = createDiscordGuard(async () => response(403, { "content-type": "text/html" }, "<html>Sorry, you have been blocked. Cloudflare Ray ID</html>"), {
    now: clock.now, sleep: clock.sleep, log() {},
  });
  await guard.request("https://discord.com/api/v10/guilds/1");
  assert.equal(guard.pausedMs(), 5 * 60_000);
});


test("Cloudflare HTML 429 uses a cooldown longer than a short retry-after", async () => {
  const clock = fakeClock();
  const guard = createDiscordGuard(async () => response(429, {
    "content-type": "text/html", "retry-after": "1", "cf-ray": "test-ray",
  }, "<html>Attention Required! Cloudflare Ray ID</html>"), {
    now: clock.now, sleep: clock.sleep, log() {},
  });
  await guard.request("https://discord.com/api/v10/guilds/1");
  assert.equal(guard.pausedMs(), 5 * 60_000);
});

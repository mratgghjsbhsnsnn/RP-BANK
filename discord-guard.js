// กันคำขอเข้า Discord จนถูกบล็อก: หยุดยิงเมื่อโดน 429 ระดับบอท/IP และเมื่อคำขอผิดสะสมมากผิดปกติ
// อ้างอิง https://docs.discord.com/developers/topics/rate-limits
const WINDOW_MS = 10 * 60e3;

export function createDiscordGuard(send, { maxInvalid = 500, shortWaitMs = 15000, now = Date.now, sleep = ms => new Promise(r => setTimeout(r, ms)), log = console.warn } = {}) {
  let pausedUntil = 0, invalid = [];
  const pause = (ms, why) => {
    if (now() + ms <= pausedUntil) return;
    pausedUntil = now() + ms;
    log(`[discord-guard] พักคำขอ ${Math.ceil(ms / 1000)} วินาที: ${why}`);
  };
  async function request(url, init) {
    // การตอบ interaction ไม่นับในลิมิตรวมของบอท และต้องทันภายใน 3 วินาที จึงไม่หน่วง
    const interaction = /\/(interactions|webhooks)\//.test(String(url));
    if (!interaction) {
      const left = pausedUntil - now();
      if (left > shortWaitMs) throw Object.assign(new Error(`พักคำขอ Discord อยู่อีก ${Math.ceil(left / 1000)} วินาที`), { code: "DISCORD_PAUSED" });
      if (left > 0) await sleep(left);
    }
    const res = await send(url, init);
    const scope = res.headers.get("x-ratelimit-scope");
    if ([401, 403, 429].includes(res.status) && scope !== "shared") {
      invalid = invalid.filter(t => t > now() - WINDOW_MS);
      invalid.push(now());
      if (invalid.length >= maxInvalid) pause(WINDOW_MS, `คำขอผิดพลาด ${invalid.length} ครั้งใน 10 นาที`);
    }
    // 429 ที่ไม่มี scope (บล็อกจาก Cloudflare) หรือเป็น global: หยุดทุกคำขอตาม retry-after
    if (res.status === 429 && (!scope || scope === "global" || res.headers.get("x-ratelimit-global"))) {
      pause((Number(res.headers.get("retry-after")) || 60) * 1000, `429 ${scope || "cloudflare"}`);
    }
    return res;
  }
  return { request, pausedMs: () => Math.max(0, pausedUntil - now()) };
}

import { createDiscordGuard } from "./src/core/discord-guard.js";
import http from "http";
import crypto from "crypto";
import cron from "node-cron";
import { DefaultRestOptions, Client, GatewayIntentBits, Partials, Events, MessageFlags, ChannelType, EmbedBuilder,
  ActionRowBuilder, ButtonBuilder, ButtonStyle, SlashCommandBuilder, PermissionFlagsBits } from "discord.js";
import { withTimeBudget, applyUnverifiedBudget, unverifiedUsage, REAL_MULT, stricterReal, promptPanel, explainFields, fallbackFromIssues, ctx, slotKey, E, ADMIN, eph, FX, TZN, EVENT_DAYS, ALERT_PCT, OFFER_HOURS, CONTRACT_HOURS, CONTRACT_VERSION, COL, sleep, clamp, fmt, p8, rd, pct, sgn, dir, today, sq, sqlTime, unix, foot, rows, UPCAP, DOWNCAP, ROLE_W, PUBLIC_W, MAX_REACT_MSGS, ROLE_TH, SRC_TH, norm, SUP, OPP, q, getMeta, setMeta, chartURL, lineURL, barURL, donutURL, statURL, histPts, askGemini, promptIssues, promptBatch, promptHighImpactReview, decide, rowSQL, dm, announce, hasAdmin, addBotOwners, permConfig, cleanupInboxes, qBatch } from "./src/core/lib.js";
import { ensureSchema } from "./src/core/schema.js";
import { chunkD1Rows } from "./src/core/d1-batching.js";
import { normalizeCurrencyCode, isValidCurrencyCode, isSameCurrencyRegistration, currencyCodeConflictText } from "./src/economy/currency-codes.js";
import { classifyCurrencyUniqueFailure, classifyCurrencyRegistrationState, ownerCurrencyLimit, effectiveOwnerCurrencyLimit } from "./src/economy/currency-registration.js";
import { filterInput, rebuild, chunkInput, mergeIssues, cleanIssue } from "./src/features/chatfilter.js";
import { MAX_MESSAGE_CHARS, ISSUE_CHUNK_CHARS } from "./src/ai/analysis-policy.js";
import { assessRemedies, applyRemedies } from "./src/features/remedy.js";
import * as gold from "./src/economy/gold.js";
import * as union from "./src/economy/union.js";
import * as unionCooperation from "./src/economy/union-cooperation.js";
import * as diplomaticRp from "./src/features/diplomatic-rp.js";
import * as registries from "./src/discord/registrychannels.js";
import * as admin from "./src/discord/admin.js";
import * as multi from "./src/features/multi.js";
import * as roles from "./src/discord/roles.js";
import * as training from "./src/ai/training.js";
import * as events from "./src/features/events.js";
import * as feed from "./src/features/feed.js";
import * as phases from "./src/features/phases.js";
import * as extras from "./src/features/extras.js";
import * as trade from "./src/economy/trade.js";
import * as webacct from "./src/features/webacct.js";
import * as sitepages from "./src/features/sitepages.js";
import * as docs from "./src/discord/docchannels.js";
import * as coop from "./src/economy/coop.js";
import * as drift from "./src/economy/drift.js";
import * as pressure from "./src/features/pressure.js";
import * as worldbank from "./src/features/worldbank.js";
import * as logger from "./src/core/logger.js";
import * as serverAccess from "./src/discord/server-control.js";
import * as tickets from "./src/discord/tickets.js";
import * as attack from "./src/features/attack.js";
import * as region from "./src/features/region.js";
import * as contractMod from "./src/economy/contract.js";
import * as economy from "./src/economy/economy.js";
import * as ra from "./src/ai/reanalysis.js";
import * as aimodels from "./src/ai/aimodels.js";
import * as ani from "./src/ai/ani.js";                  // อานี: ผู้ช่วยสนทนาแบบ @mention แยกจาก AI วิเคราะห์หลัก
import * as agent from "./src/ai/agent.js";
import * as agentRuntime from "./src/ai/agent-runtime.js";       // Personal Agent: persistent job queue
import * as recheck from "./src/economy/currency-recheck.js";
import * as featc from "./src/economy/featcontract.js";          // v5.0 สัญญาระบบตลาดโลก/เศรษฐกิจขยาย (แยกจากสัญญาหลัก ไม่ลบของเดิม)
import * as commerce from "./src/economy/commerce.js";            // v5.0 ตลาดการค้าโลก ดีล เจรจา บอทกลาง และศุลกากร
import * as countryForums from "./src/discord/country-forum.js";      // ฟอรัมโรลเพลย์แยกประเทศและผูกข้อความกับรหัสประเทศ
import * as anitime from "./src/ai/anijin-time.js";
import * as perms from "./src/discord/perms.js";
import * as treasury from "./src/economy/treasury.js";
import * as minerals from "./src/economy/minerals.js";
import * as rest from "./src/core/rest.js";
import * as agentActions from "./src/ai/agent-actions.js";
import { buildCatalog } from "./src/ai/agent-policy.js";
import { createCommandFacade, resolveUsers, summarizeReplies } from "./src/ai/agent-facade.js";
import * as bw from "./src/features/bubblewatch.js";              // v5.2 ฟองสบู่ลับสนิท: สอบ 20+ · เปราะบาง 40–50 · ราคาสูงเกิน 50 เริ่มมีแวว/60 แตกทันที · ลดค่าเงินลับ
import { isRegisteredSubcommand, commandHandlerOutcome, findUnroutedCommands } from "./src/discord/command-routing.js";
import { externalSupport, exceptionalMoveAllowed } from "./src/ai/rp-analysis.js";
import { REGION, d1Report, liteMode, loadAiModels, d1ConfigProblems } from "./src/core/lib.js";
import { makeD1Error } from "./src/core/d1-utils.js";
import { splitDiscordEmbeds } from "./src/core/discord-message-utils.js";
import { RULES } from "./src/features/rules.js";
import { localizeCommandJSON } from "./src/discord/command-locales.js";
import { ADMIN_ONLY_COMMANDS, applyCommandVisibility } from "./src/discord/command-visibility.js";
logger.install();                                                    // ส่งทุกอย่างที่บอทบันทึกไปช่อง log (เปิดใช้งานเมื่อตั้งช่อง)
import { autocomplete as acHandler, multiOpt } from "./src/discord/targets.js";
// ================= สัญญารับรองอัตราแลกเปลี่ยน (แก้ข้อความได้ที่นี่) =================



async function pairPts(a, b) {
  const [ha, hb] = await Promise.all([histPts(a.code, 60), histPts(b.code, 60)]);
  const sa = ha.map(x => ({ t: unix(x.created_at), v: x.rate })), sb = hb.map(x => ({ t: unix(x.created_at), v: x.rate }));
  const ts = [...new Set([...sa, ...sb].map(x => x.t))].sort((x, y) => x - y).slice(-40);
  const fill = (s, c) => {
    if (!s.length) return ts.map(() => c.rate);
    let j = -1;
    return ts.map(t => { while (j + 1 < s.length && s[j + 1].t <= t) j++; return j >= 0 ? s[j].v : s[0].v; });
  };
  const va = fill(sa, a), vb = fill(sb, b), pts = ts.map((_, i) => (vb[i] > 0 ? va[i] / vb[i] : 0));
  const r = b.rate > 0 ? a.rate / b.rate : 0;
  if (pts.length < 2) return [r, r];
  pts[pts.length - 1] = r;
  return pts;
}

async function rateEmbed(c) {
  const hs = await histPts(c.code, 30), pts = hs.map(h => h.rate), last = hs.at(-1), zero = !(c.rate > 0);
  const d = pts.length > 1 ? pct(c.rate, pts.at(-2)) : 0, tr = pts.length > 1 ? pct(c.rate, pts[0]) : 0;
  let det = null; try { det = last?.detail ? JSON.parse(last.detail) : null; } catch { /* ignore */ }
  const e = new EmbedBuilder().setColor(zero ? COL.gray : d >= 0 ? COL.up : COL.down)
    .setTitle(`รายงานอัตราแลกเปลี่ยน · ${c.code} (${c.name})`)
    .setDescription(`**อัตราแลกเปลี่ยนปัจจุบัน**\n# ${fmt(c.rate)} USD` +
      (zero ? "\nสกุลเงินนี้สูญเสียมูลค่าทั้งหมด" : `\n1 USD เท่ากับ ${fmt(1 / c.rate)} ${c.code}`) +
      (c.kind === "gold" ? "\nราคาตลาดโลกจริง (ต่อทรอยออนซ์) · ดูราคาท้องถิ่นด้วย /gold price" : c.locked ? "\nสถานะ: ผู้ดูแลระบบกำหนดอัตราคงที่" : ""))
    .addFields(
      { name: "การเปลี่ยนแปลงเมื่อเทียบกับรอบก่อนหน้า", value: `${dir(d)} ${sgn(d)}`, inline: true },
      { name: "แนวโน้ม (30 รายการล่าสุด)", value: `${dir(tr)} ${sgn(tr)}`, inline: true },
      { name: "ประเทศ", value: c.country || "-", inline: true });
  if (det?.factors?.length) e.addFields({ name: "ปัจจัยสำคัญ", value: det.factors.slice(0, 3).map(f => `${SRC_TH[f.src] || f.src}: ${f.label} (${sgn(f.effect_pct)})`).join("\n").slice(0, 900) });
  if (c.owner_id) e.addFields({ name: "เจ้าของสกุลเงิน", value: `<@${c.owner_id}>`, inline: true });
  if (c.kind === "union") { const ms = await q("select country from union_members where union_code=? and status='active'", [c.code]); if (ms.length) e.addFields({ name: "ประเทศสมาชิก", value: ms.map(m => m.country).join(", ").slice(0, 900) }); }
  if (last?.reason) e.addFields({ name: "เหตุผลของการเปลี่ยนแปลงล่าสุด", value: last.reason.slice(0, 500) });
  e.setImage(lineURL(pts.length ? pts : [c.rate], tr >= 0)).setFooter(foot()).setTimestamp();
  if (E.SITE_URL) e.setURL(E.SITE_URL);
  return e;
}

// ================= ห้องที่ระบบอ่านข้อมูล =================
let watch = new Set(), ignore = new Set();
async function loadWatch() {
  const rs = await q("select id,mode from watch_channels");
  watch = new Set(rs.filter(r => r.mode === "watch").map(r => r.id));
  ignore = new Set(rs.filter(r => r.mode === "ignore").map(r => r.id));
}
function isWatched(m) {
  const ch = m.channel, th = ch.isThread(), base = th ? ch.parent : ch;
  const ids = [m.channelId, th ? ch.parentId : null, base?.parentId].filter(Boolean);
  if (String(base?.topic || "").startsWith("AWB-TICKET:")) return false;
  if (ids.some(id => ignore.has(id))) return false;
  return countryForums.forumForMessage(m) != null || ids.some(id => watch.has(id));
}

// ================= สมาชิก ผู้แทน และบัฟเฟอร์ =================
let buf = [], mbuf = [], rbuf = [];
const seen = new Map();
function noteMember(u, dn) {
  if (!u?.username) return;
  const sig = `${u.username}|${dn || ""}`;
  if (seen.get(u.id) === sig) return;
  if (seen.size > 20000) seen.clear();
  seen.set(u.id, sig);
  mbuf.push([u.id, u.username, dn || u.globalName || u.username, `<@${u.id}>`]);
}
let flushRunning = false;
async function flush() {
  if (!databaseReady || flushRunning) return;
  flushRunning = true;
  const rs = buf.splice(0), ms = mbuf.splice(0), rr = rbuf.splice(0);
  try {
    try {
      // D1 รับตัวแปรได้ไม่เกิน 100 ต่อคำสั่ง (เดิม 16 แถว x 7 = 112 ทำให้บันทึกข้อความไม่ได้และค้างคิว)
      for (const part of chunkD1Rows(rs, 7)) {
        // trg_events_msg_id_dedupe ทำให้การส่งซ้ำหลัง timeout ไม่สร้างข้อความซ้ำ
        await q(`insert or ignore into events (channel,author,content,author_id,msg_id,ref_id,channel_id) values ${part.map(() => "(?,?,?,?,?,?,?)").join(",")}`, part.flat());
      }
    } catch (e) {
      console.error("flush events:", e?.stack || e);
      buf = rs.concat(buf).slice(-2000);
    }
    try {
      for (const part of chunkD1Rows(ms, 4)) {
        await q(`insert into members (user_id,username,display_name,mention) values ${part.map(() => "(?,?,?,?)").join(",")} on conflict(user_id) do update set username=excluded.username, display_name=excluded.display_name, updated_at=datetime('now')`, part.flat());
      }
    } catch (e) {
      console.error("flush members:", e?.stack || e);
      mbuf = ms.concat(mbuf).slice(-2000); // UPSERT ทำซ้ำได้อย่างปลอดภัย
    }
    try {
      let k = 0;
      while (k < rr.length) {
        const t = rr[k][0]; let j = k;
        while (j < rr.length && rr[j][0] === t) j++;
        for (const group of chunkD1Rows(rr.slice(k, j), 3)) {
          if (t === 1) await q(`insert or ignore into reactions (msg_id,user_id,emoji) values ${group.map(() => "(?,?,?)").join(",")}`, group.flatMap(x => x.slice(1)));
          else await q(group.map(x => `delete from reactions where msg_id=${sq(x[1])} and user_id=${sq(x[2])} and emoji=${sq(x[3])};`).join("\n"));
        }
        k = j;
      }
    } catch (e) {
      console.error("flush reactions:", e?.stack || e);
      rbuf = rr.concat(rbuf).slice(-2000); // insert ignore/delete เป็น idempotent
    }
  } finally {
    flushRunning = false;
  }
}
setInterval(flush, 10000);

async function loadReps() {
  const map = new Map();
  const add = (u, code, role, w) => { if (!map.has(u)) map.set(u, []); map.get(u).push({ code, role, w }); };
  (await q("select owner_id,code from currencies where owner_id is not null")).forEach(r => add(r.owner_id, r.code, "owner", ROLE_W.owner));
  (await q("select user_id,code,role,weight from representatives")).forEach(r => add(r.user_id, r.code, r.role, Number(r.weight) || ROLE_W[r.role] || 1));
  return map;
}
const tagOf = (uid, reps) => {
  const L = reps.get(uid);
  return L?.length ? ` (${L.map(x => `${ROLE_TH[x.role] || "ผู้แทน"} ${x.code}`).join(", ")})` : "";
};
async function rosterText(reps) {
  const ids = [...reps.keys()].slice(0, 80);
  if (!ids.length) return "";
  const ms = Object.fromEntries((await q(`select user_id,display_name,username from members where user_id in (${ids.map(sq).join(",")})`)).map(m => [m.user_id, m.display_name || m.username]));
  return ids.map(u => `<@${u}> ${ms[u] || ""} → ${reps.get(u).map(x => `${x.code}:${x.role}`).join(",")}`).join("; ");
}

function tally(list, authorId, reps, uc) {
  const by = new Map();
  for (const r of list) {
    if (r.user_id === authorId) continue;
    const e = norm(r.emoji), u = by.get(r.user_id) || { s: false, o: false };
    if (SUP.has(e)) u.s = true;
    if (OPP.has(e)) u.o = true;
    by.set(r.user_id, u);
  }
  const side = { s: { c: new Map(), pub: 0 }, o: { c: new Map(), pub: 0 } };
  for (const [uid, u] of by) {
    if (u.s === u.o) continue;
    if ((uc.get(uid) || 0) >= MAX_REACT_MSGS) continue;
    uc.set(uid, (uc.get(uid) || 0) + 1);
    const k = u.s ? "s" : "o", L = reps.get(uid);
    if (L?.length) {
      const b = L.reduce((a, x) => (x.w > a.w ? x : a));
      side[k].c.set(b.code, Math.max(side[k].c.get(b.code) || 0, b.w));
    } else side[k].pub++;
  }
  const f = k => { const cs = [...side[k].c]; return { countries: cs.map(x => x[0]), w: cs.reduce((s, x) => s + x[1], 0) + Math.min(1, side[k].pub * PUBLIC_W), pub: side[k].pub }; };
  return { sup: f("s"), opp: f("o") };
}
const fx = s => `${s.countries.length} ประเทศ${s.countries.length ? ` [${s.countries.join(",")}]` : ""} น้ำหนัก ${s.w.toFixed(1)} (ผู้เล่นทั่วไป ${s.pub} คน)`;

async function evFloor(maxId) { const f = Number(await getMeta("ev_floor")) || 0; return f > maxId ? 0 : f; }   // ทุกข้อความที่ id ไม่เกินค่านี้วิเคราะห์ครบแล้ว: ไม่ต้องสแกนซ้ำ (กิน D1 น้อยลงมาก)
async function collect(run, reps) {
  // โหมดวิเคราะห์ย้อนหลัง: ข้อความของรอบนี้ส่งมาในหน่วยความจำ (ไม่เขียนลง D1 เพื่อประหยัดโควตา)
  const ev = run.mem ? run.mem.events : await q("select author,author_id,channel,channel_id,content,msg_id,ref_id,created_at from events where analyzed=0 and id>? and id<=? order by id", [await evFloor(run.to_id), run.to_id]);
  const idx = new Map(), items = [], info = new Map(), messageRefs = [];
  let n = 0, notes = 0, sys = 0;
  for (const e of ev) {
    if (e.author === "AWB EVENT") { sys++; continue; }       // เหตุการณ์ที่ปรับอัตราไปแล้วไม่ถูกนำมาวิเคราะห์เป็นข่าวซ้ำ (กันการนับซ้ำจนค่าเงินตกต่อ)
    const tag = tagOf(e.author_id, reps);
    n++;
    if (e.channel === "บันทึกสถานการณ์") notes++;
    if (e.msg_id) {
      idx.set(e.msg_id, n);
      info.set(e.msg_id, { n, author_id: e.author_id });
      if (e.channel_id) messageRefs.push({ channel_id: e.channel_id, msg_id: e.msg_id });
    }
    const re = e.ref_id && idx.has(e.ref_id) ? ` (ตอบ #${idx.get(e.ref_id)})` : "";
    items.push({ n, author: e.author, channel: e.channel, content: e.content, author_id: e.author_id, created_at: e.created_at, keepAlways: e.channel === "บันทึกสถานการณ์", text: `#${n} [${e.channel}] ${e.author}${tag}${re}: ${e.content}` });
  }
  const rx = run.mem ? run.mem.rx : await q("select msg_id,user_id,emoji from reactions where msg_id in (select msg_id from reactions where analyzed=0 and created_at<=?)", [run.started_at]);
  const by = new Map();
  for (const r of rx) { if (!by.has(r.msg_id)) by.set(r.msg_id, []); by.get(r.msg_id).push(r); }
  // ปฏิกิริยาต่อข้อความเก่าที่เคยถูกวิเคราะห์ไปแล้วจะไม่ถูกนำกลับมาตีความใหม่ (ใช้ข้อมูลครั้งเดียว)
  const uc = new Map(), rlItems = [];
  for (const [id, list] of by) {
    const m = info.get(id);
    if (!m) continue;
    const t = tally(list, m.author_id, reps, uc);
    if (!t.sup.w && !t.opp.w) continue;
    rlItems.push({ n: m.n, support: { countries: t.sup.countries, weight: t.sup.w }, opposition: { countries: t.opp.countries, weight: t.opp.w },
      text: `↳ ปฏิกิริยาต่อ #${m.n}: สนับสนุน ${fx(t.sup)} | คัดค้าน ${fx(t.opp)}` });
  }
  return { items, rlItems, messageRefs, count: { messages: ev.length, used: n, reactions: rx.length, notes, system: sys } };
}

// ================= รอบการวิเคราะห์ =================
let running = false;
async function runAnalysis(key, kind) {
  if (running) throw new Error("ระบบกำลังวิเคราะห์อยู่ กรุณารอสักครู่");
  running = true;
  await setMeta("analysis_running", String(Date.now())).catch(() => {});      // ปิดการเทรดระหว่างวิเคราะห์ (ดู trade.js)
  try {
    await flush();
    const open = (await q("select * from analysis_runs where status in ('running','partial') order by id limit 1"))[0];
    if (open) { const r = await processRun(open); if (open.key === key || r.failed) return r; }
    let run = (await q("select * from analysis_runs where key=?", [key]))[0];
    if (run && ["done", "rolledback"].includes(run.status)) return { skipped: true };
    if (!run) {
      const to = (await q("select max(id) as m from events"))[0]?.m || 0;
      await q("insert or ignore into analysis_runs (key,kind,to_id) values (?,?,?)", [key, kind, to]);
      run = (await q("select * from analysis_runs where key=?", [key]))[0];
    }
    return await processRun(run);
  } finally { running = false; await setMeta("analysis_running", "0").catch(() => {}); }
}

// หลักฐานการลงมือทำจริง: ข่าวที่รายงานว่าโครงการเสร็จ/งบเบิกจ่ายแล้ว ไม่ควรถูกลดเป็นเพียง "ประกาศแผน"
function hasCompletedEvidence(issue) {
  const thaiDigits = "๐๑๒๓๔๕๖๗๘๙";
  const raw = `${issue.headline || ""} ${issue.detail || ""} ${issue.evidence || ""}`;
  const text = raw.replace(/[๐-๙]/g, d => String(thaiDigits.indexOf(d))).replace(/\s+/g, " ");
  const completed = /(เสร็จ\s*(?:สมบูรณ์)?\s*100\s*%|ครบ\s*100\s*%|แล้วเสร็จ|ติดตั้งเสร็จ|ก่อสร้างเสร็จ|เบิกจ่าย[^\n.]{0,100}แล้ว|จ่ายงบ[^\n.]{0,80}แล้ว|เปิดใช้งานแล้ว|เปิดให้บริการแล้ว|ดำเนินการเสร็จ|ส่งมอบแล้ว|มีผลบังคับใช้แล้ว|ผลิตครบแล้ว|ครบถ้วนแล้ว)/i.test(text);
  const futureOnly = /(ยังไม่(?:ได้)?ดำเนินการ|ยังไม่ได้เริ่ม|เตรียมจะ|วางแผนจะ|คาดว่าจะ|มีแผนจะ|ตั้งเป้าจะ)/i.test(text);
  return completed && !futureOnly && ["owner", "rep", "system"].includes(String(issue.src || ""));
}

// ขั้นที่ 2: คณะผู้วิเคราะห์ 10 บทบาทประเมินทีละกลุ่มประเด็น (โหมดคิดลึก) ล้มเหลวได้โดยไม่ทำให้รอบล่ม (ระบบใช้ผลสกัดประเด็นและกฎในโค้ดแทน)
let replayStrict = false;                                         // เปิดเฉพาะระหว่างวิเคราะห์ใหม่ทั้งระบบ
async function replayProgress(run, label, detail) {
  if (run?.replay && typeof run.replay.onProgress === "function") await run.replay.onProgress({ label, detail });
}
async function runPanel(issues, world, overview, onProgress = null) {
  const knownCodes = new Set(String(overview || "").split(/\s+/).map(v => v.split(":")[0].toUpperCase()).filter(v => /^[A-Z0-9]{2,8}$/.test(v)));
  let called = false;
  for (let k = 0; k < issues.length; k += 8) {
    const chunk = issues.slice(k, k + 8);
    let pending = [...chunk], lastError = null;
    for (let attempt = 0; attempt < 2 && pending.length; attempt++) {
      try {
        if (onProgress) await onProgress("คณะผู้วิเคราะห์กำลังทบทวน", `กำลังพิจารณาประเด็นชุด ${Math.floor(k / 8) + 1}/${Math.ceil(issues.length / 8)} · ${pending.length} ประเด็น${attempt ? " · ตรวจซ้ำ" : ""}`);
        if (called) await sleep(replayStrict ? 1200 : 7000);
        else if (attempt) await sleep(1200);
        called = true;
        const o = await askGemini(promptPanel(world, pending.map(({ src_msgs, panel, ...r }) => r), overview), true, { deep: true });
        for (const p of Array.isArray(o.issues) ? o.issues : []) {
          const issue = pending.find(z => z.i === Number(p.i)); if (!issue) continue;
          const spill = (Array.isArray(p.spillover) ? p.spillover : []).filter(z => z && z.code).slice(0, 6).map(z => ({ code: String(z.code).toUpperCase(), base: Number(z.base) || 0, link: String(z.link || "").slice(0, 80) }));
          const direct = Object.fromEntries(Object.entries(p.direct && typeof p.direct === "object" ? p.direct : {})
            .filter(([c, v]) => knownCodes.has(String(c).toUpperCase()) && v && Object.prototype.hasOwnProperty.call(v, "base") && Number.isFinite(Number(v.base)))
            .map(([c, v]) => [String(c).toUpperCase(), { low: Number.isFinite(Number(v.low)) ? Number(v.low) : Number(v.base),
              base: Number(v.base), high: Number.isFinite(Number(v.high)) ? Number(v.high) : Number(v.base) }]).slice(0, 12));
          const expectedDirect = [...new Set((issue.affected || []).map(c => String(c).toUpperCase()).filter(c => knownCodes.has(c)))];
          const missingDirect = expectedDirect.filter(c => !Object.prototype.hasOwnProperty.call(direct, c));
          if (missingDirect.length) {
            console.warn(`[analysis][panel] ประเด็น #${issue.i} ยังไม่มีค่าประเมินรายประเทศครบ: ${missingDirect.join(", ")}`);
            continue; // บังคับตรวจซ้ำแทนการแปลงข้อมูลที่ขาดให้กลายเป็นผล 0.0 โดยเงียบๆ
          }
          issue.panel = { evaluated: true, evaluated_codes: expectedDirect,
            views: (Array.isArray(p.views) ? p.views : []).slice(0, 10).map(v => String(v).slice(0, 130)), direct,
            spill, hz: String(p.horizon || "").slice(0, 20), an: String(p.analogs || "").slice(0, 160), rt: String(p.red_team || "").slice(0, 180),
            realization_reason: String(p.realization_reason || "").slice(0, 120), ch: Array.isArray(p.channels) ? p.channels.slice(0, 6) : [] };
          // ยอมรับสกุลเงินที่คณะระบุเป็นผลโดยตรงเพิ่มได้ เมื่อมีอยู่ใน catalog จริง
          issue.affected = [...new Set([...(issue.affected || []).map(a => String(a).toUpperCase()), ...Object.keys(direct)])].filter(a => knownCodes.has(a)).slice(0, 12);
          const affectedNow = new Set(issue.affected);
          if (p.realization in REAL_MULT) issue.realization = hasCompletedEvidence(issue) ? "done" : stricterReal(issue.realization in REAL_MULT ? issue.realization : "in_progress", p.realization);
          else if (hasCompletedEvidence(issue)) issue.realization = "done";
          issue.related = [...new Set([...(issue.related || []).map(a => String(a).toUpperCase()), ...spill.map(z => z.code)])]
            .filter(a => knownCodes.has(a) && !affectedNow.has(a)).slice(0, 12);
        }
        pending = pending.filter(issue => !issue.panel);
        if (pending.length) console.warn(`[analysis][panel] ยังไม่ได้ผลคณะวิเคราะห์ ${pending.length} ประเด็นในชุด ${Math.floor(k / 8) + 1}; ${attempt ? "จะไม่ปิดรอบเป็นสำเร็จ" : "กำลังเรียกตรวจซ้ำ"}`);
      } catch (error) {
        lastError = error;
        if (attempt === 0) { console.warn(`[analysis][panel] ชุด ${Math.floor(k / 8) + 1} ล้มเหลว กำลังลองใหม่: ${error.message}`); continue; }
      }
    }
    if (pending.length) {
      const ids = pending.map(issue => issue.i).join(", ");
      throw new Error(`PANEL_INCOMPLETE: คณะวิเคราะห์ยังไม่ประเมินประเด็น ${ids}${lastError ? ` · ${lastError.message}` : ""}`);
    }
  }
  return issues;
}

function worldSituationFromIssues(issues = []) {
  const rows = (Array.isArray(issues) ? issues : []).filter(x => x && x.headline).slice(0, 30);
  if (!rows.length) return "";
  const count = { positive: 0, negative: 0, neutral: 0 };
  for (const x of rows) count[x.direction in count ? x.direction : "neutral"]++;
  const trend = [];
  if (count.positive) trend.push(`แนวโน้มบวก ${count.positive} ประเด็น`);
  if (count.negative) trend.push(`แนวโน้มลบ ${count.negative} ประเด็น`);
  if (count.neutral) trend.push(`ยังไม่ชัดเจน ${count.neutral} ประเด็น`);
  const lines = rows.slice(0, 6).map(x => {
    const d = x.direction === "positive" ? "แนวโน้มบวก" : x.direction === "negative" ? "แนวโน้มลบ" : "ทิศทางไม่ชัดเจน";
    const direct = [...new Set((Array.isArray(x.affected) ? x.affected : []).map(v => String(v).toUpperCase()))].slice(0, 5);
    const indirect = [...new Set((Array.isArray(x.related) ? x.related : []).map(v => String(v).toUpperCase()))].slice(0, 5);
    const reach = [direct.length ? `โดยตรง ${direct.join(", ")}` : "", indirect.length ? `ทางอ้อม ${indirect.join(", ")}` : ""].filter(Boolean).join(" · ");
    return `• ${String(x.headline).slice(0, 100)} — ${d}${reach ? ` (${reach})` : ""}`;
  });
  if (rows.length > 6) lines.push(`• และอีก ${rows.length - 6} ประเด็น`);
  return (`ภาพรวมจากประเด็นข่าวชุดเดียวกัน: ${trend.join(" · ")}
${lines.join("\n")}`).slice(0, 800);
}

async function markReviewedMessages(refs = []) {
  const client = ctx.bot || bot;
  if (!client || !Array.isArray(refs) || !refs.length) return { marked: 0, failed: 0 };
  const unique = [...new Map(refs.filter(r => r?.channel_id && r?.msg_id)
    .map(r => [`${r.channel_id}:${r.msg_id}`, { channel_id: String(r.channel_id), msg_id: String(r.msg_id) }])).values()];
  const channels = new Map(); let marked = 0, failed = 0;
  for (let offset = 0; offset < unique.length; offset += 8) {
    const group = unique.slice(offset, offset + 8);
    const results = await Promise.allSettled(group.map(async ref => {
      let channel = channels.get(ref.channel_id);
      if (!channel) {
        channel = await client.channels.fetch(ref.channel_id);
        if (!channel?.messages?.fetch) throw new Error("ช่องไม่รองรับการอ่านประวัติข้อความ");
        channels.set(ref.channel_id, channel);
      }
      const message = await channel.messages.fetch(ref.msg_id);
      await message.react("🧠");
    }));
    for (const result of results) result.status === "fulfilled" ? marked++ : failed++;
    if (offset + 8 < unique.length) await sleep(180);
  }
  console.log(`[analysis][marker] ใส่ 🧠 ให้ข้อความที่ตรวจครบแล้ว ${marked}/${unique.length}${failed ? ` · ทำไม่ได้ ${failed} (ตรวจสิทธิ์ Add Reactions/Read Message History)` : ""}`);
  return { marked, failed };
}

async function processRun(run) {
  console.log(`[analysis] เริ่มรอบที่ ${run.id} (${run.key || ""})`);
  if (run.replay) await replayProgress(run, "กำลังเตรียมรอบวิเคราะห์", `เตรียมข้อมูล ${run.mem?.events?.length || 0} ข้อความ และรายการสกุลเงินที่เกี่ยวข้อง`);
  const frozenAtStart = await rest.frozenCodesNow().catch(e => { console.error("[rest] อ่านสกุลเงินที่แช่แข็งไม่สำเร็จ:", e.message); return new Set(); });
  const all = (await q("select code,name,country,rate,coalesce(initial_rate,rate) as initial_rate,locked,coalesce(kind,'rp') as kind,created_at from currencies order by code"))
    .filter(c => !frozenAtStart.has(String(c.code).toUpperCase()))
    .filter(c => !run.replay || !c.created_at || Date.parse(String(c.created_at).replace(" ", "T") + "Z") <= run.replay.atMs);
  const reviewedMessageRefs = run.replay ? [] : await q("select distinct channel_id,msg_id from events where analyzed=0 and id>? and id<=? and channel_id is not null and msg_id is not null", [await evFloor(run.to_id), run.to_id]);   // ย้อนหลัง: เฉพาะสกุลเงินที่มีอยู่แล้ว ณ เวลานั้น
  const done = new Set((await q("select code from analysis_log where run_id=?", [run.id])).map(r => r.code));
  const rpAll = all.filter(c => c.kind === "rp" && c.code !== "USD");
  const eligible = rpAll.filter(c => !c.locked && c.rate > 0);
  const todo = eligible.filter(c => !done.has(c.code));
  const unionAll = all.filter(c => c.kind === "union");
  const unionEligible = unionAll.filter(c => !c.locked && c.rate > 0);
  const coverage = { total: rpAll.length, eligible: eligible.length, locked: rpAll.filter(c => c.locked).length, zero: rpAll.filter(c => !(c.rate > 0)).length,
    unionTotal: unionAll.length, unionEligible: unionEligible.length, unionLocked: unionAll.filter(c => c.locked).length, unionZero: unionAll.filter(c => !(c.rate > 0)).length,
    goldTotal: all.filter(c => c.kind === "gold").length, realTotal: all.filter(c => c.kind === "real").length };
  const overview = all.filter(c => c.kind !== "gold").map(c => `${c.code}:${fmt(c.rate)}`).join(" ");
  let issues = [], world = (await getMeta("world")) || "(ยังไม่มี)", counts = {}, pressureRelief = new Set();
  if (run.issues) {
    try { issues = JSON.parse(run.issues); } catch { issues = []; }
    // ปรับข้อมูลรอบที่ค้าง/บันทึกจากรุ่นก่อนให้รับรู้หลักฐานการเสร็จสมบูรณ์ด้วย
    issues = issues.map(s => hasCompletedEvidence(s) ? { ...s, realization: "done" } : s);
    counts = JSON.parse(run.sources || "{}");
    world = worldSituationFromIssues(issues) || run.world || world;
  }
  else {
    await replayProgress(run, "กำลังรวบรวมและคัดกรองข้อมูล", "จัดกลุ่มข้อความจากผู้เล่น บันทึกสถานการณ์ และปฏิกิริยาที่เกี่ยวข้อง");
    const reps = await loadReps(), collected = await collect(run, reps), inp0 = await filterInput(collected);
    console.log(`[analysis][pipeline] รอบ ${run.id}: รับ ${inp0.count.received || 0} ข้อความ · AI จัดประเภทแล้ว ${inp0.count.reviewed || 0}/${inp0.count.received || 0} · ส่งต่อวิเคราะห์เหตุการณ์ ${inp0.count.kept || 0} · OOC ที่ตรวจแล้ว ${inp0.count.chat || 0} · ข้อความถูกตัดก่อน AI ${inp0.count.omittedBeforeAi ?? "ไม่ทราบ"} · แรงสนับสนุน ${inp0.rlItems.length} ข้อความ`);
    // ประเมินการสวมบทบาทแก้สถานการณ์หลังเหตุการณ์ ข้อความที่ใช้แล้วถูกตัดออกจากข่าว (ใช้ครั้งเดียว)
    const rem = await assessRemedies(inp0.kept), inp = rem.used.size ? { ...inp0, ...rebuild(inp0, rem.used) } : inp0;
    counts = { ...inp0.count, remedies: rem.results };
    const chunks = chunkInput(inp0, rem.used, ISSUE_CHUNK_CHARS);   // ข้อความยาวถูกแบ่งเป็นชุด ไม่ตัดทิ้ง
    if (chunks.length) {
      await replayProgress(run, "กำลังสกัดประเด็นสำคัญ", `ข้อความที่ผ่านการคัดกรอง ${inp.kept?.length || 0} ข้อความ · ส่งเข้าขั้นวิเคราะห์เนื้อหา`);
      const catalog = [...all.filter(c => !c.locked && c.kind === "rp" && c.code !== "USD").map(c => `${c.country}=${c.code}`), ...(await union.unionCatalog())].join(", ");
      const prev = JSON.parse((await getMeta("issues_ongoing")) || "[]");
      const roster = await rosterText(reps), answers = [];
      for (const [k, ch] of chunks.entries()) {
        if (k) await sleep(2000);
        answers.push({ o: await askGemini(promptIssues(world, prev, catalog, roster, ch.story, ch.react), true, { deep: true }), valid: ch.valid });
      }
      const o = { summary: answers.map(a => a.o?.summary).filter(Boolean).join(" ").slice(0, 600) };
      // ประเด็นต้องมีข้อความใหม่ที่ผ่านการคัดกรองรองรับ และมีความน่าเชื่อถือ×ความเกี่ยวข้องไม่ต่ำเกินไป (กันประเด็นที่ AI ดึงจากข้อมูลเก่า)
      // ประเด็นที่ AI ตอบผิดรูปแบบถูกข้ามเป็นรายข้อ ไม่ทำให้ทั้งรอบล้ม และประเด็นซ้ำข้ามชุดถูกรวมกัน
      const unit = v => { const n = Number(v); return Number.isFinite(n) ? Math.min(1, Math.max(0, n > 1 && n <= 100 ? n / 100 : n)) : NaN; };
      issues = mergeIssues(answers.flatMap(({ o: ans, valid }) => (Array.isArray(ans?.issues) ? ans.issues : [])
        .filter(x => x && typeof x === "object")
        .map(x => ({ ...x, msgs: (Array.isArray(x.msgs) ? x.msgs : []).map(Number).filter(m => valid.has(m)), credibility: unit(x.credibility), relevance: unit(x.relevance) }))
        .filter(x => cleanIssue(x) && x.credibility * x.relevance >= 0.08))).slice(0, 30);
      const supportByMessage = new Map((inp.rlItems || []).map(row => [Number(row.n), row]));
      const sourceByMessage = new Map((inp.kept || []).map(row => [Number(row.n), row]));
      issues = issues.map((s, k) => {
        const nums = (Array.isArray(s.msgs) ? s.msgs : []).map(Number).filter(m => inp.valid.has(m));
        const sourceRows = nums.map(m => sourceByMessage.get(m)).filter(Boolean);
        const originCodes = [...new Set(sourceRows.flatMap(row => (reps.get(row.author_id) || []).map(rep => String(rep.code).toUpperCase())))];
        const supported = nums.flatMap(m => supportByMessage.get(m)?.support?.countries || []);
        const opposed = nums.flatMap(m => supportByMessage.get(m)?.opposition?.countries || []);
        const international_support = externalSupport(supported, opposed, originCodes);
        const src_msgs = nums.slice(0, 4).map(m => {
          const it = sourceByMessage.get(m);
          return it ? { n: m, a: String(it.author || "").slice(0, 30), c: String(it.channel || "").slice(0, 30), t: it.created_at, x: String(it.content || "").replace(/\s+/g, " ").slice(0, 140) } : null;
        }).filter(Boolean);
        return { ...s, i: k + 1, src_msgs, international_support };
      });                                       // เก็บหมายเลขประเด็นและข้อความต้นทางไว้อ้างอิงในคำอธิบายเหตุผล
      issues = issues.map(s => ({ ...s,
        realization: hasCompletedEvidence(s) ? "done" : (s.realization in REAL_MULT ? s.realization : "in_progress"),
        direction: ["positive", "negative", "neutral"].includes(String(s.direction).toLowerCase()) ? String(s.direction).toLowerCase() : "neutral",
        headline: String(s.headline || "ประเด็นข่าว").slice(0, 160), detail: String(s.detail || "").slice(0, 300),
        affected: [...new Set((Array.isArray(s.affected) ? s.affected : []).map(a => String(a).toUpperCase()).filter(Boolean))].slice(0, 12),
        related: [...new Set((Array.isArray(s.related) ? s.related : []).map(a => String(a).toUpperCase()).filter(Boolean))].slice(0, 12),
        evidence: String(s.evidence || "-").slice(0, 160),
        parties: (Array.isArray(s.parties) ? s.parties : []).map(a => String(a).toUpperCase()).slice(0, 8),
        accepted_by: (Array.isArray(s.accepted_by) ? s.accepted_by : []).map(a => String(a).toUpperCase()).slice(0, 8),
        proposer: s.proposer ? String(s.proposer).toUpperCase() : undefined }));
      if (issues.length) { await sleep(replayStrict ? 500 : 2000); issues = await runPanel(issues, String(o.summary || world), overview,
        replayStrict ? (label, detail) => replayProgress(run, label, detail) : null); }        // ขั้นคณะผู้วิเคราะห์: คงจำนวนขั้นและบทบาทเดิมครบถ้วน
      console.log(`[analysis] รอบ ${run.id}: AI สกัด ${issues.length} ประเด็นจาก ${inp.kept?.length || 0} ข้อความที่ผ่านตัวคัดกรอง${issues.length ? " · " + issues.slice(0, 6).map(s => `#${s.i} ${String(s.headline || "").slice(0, 40)} [${s.realization}] [หนุนต่างประเทศ ${s.international_support?.count || 0}]`).join(" | ") : " · ไม่มีประเด็น IC ที่เข้าเกณฑ์"}`);
      if (!run.replay) issues = await coop.processIssues(run, issues);   // ความร่วมมือที่อีกฝ่ายยังไม่ตอบรับ: ยังไม่มีผล ส่งข้อเสนอให้ตอบรับก่อน (ไม่ส่งข้อเสนอซ้ำตอนวิเคราะห์ย้อนหลัง)
      { // แรงกดดันตกค้าง: สร้างจากเหตุการณ์ที่เกิดแล้ว และลดลงเมื่อประเทศลงมือแก้ไขจริง (ทำงานเบื้องหลัง ไม่แจ้งผล)
        const act = await pressure.activeCodesFor((inp.kept || []).map(z => z.author_id));
        const pa = await pressure.assess(run, issues, act); pressureRelief = pa.reliefCodes || new Set(); }
      // สรุปสถานการณ์โลกประกอบจากประเด็นข่าวชุดเดียวกันโดยตรง เพื่อไม่ให้ทิศทางขัดกับข่าวที่ประกาศ
      world = worldSituationFromIssues(issues) || "";
      if (world) await setMeta("world", world);
      await setMeta("issues_ongoing", JSON.stringify(issues.filter(x => x.ongoing).slice(0, 8)));
    }
    await q("update analysis_runs set issues=?, world=?, sources=? where id=?", [JSON.stringify(issues), world, JSON.stringify(counts), run.id]);
  }
  let failed = 0, ai = false;
  const bubbles = await pressure.reviewBubbles(run);                  // เพดานฟองสบู่: ทบทวนด้วยคณะวิเคราะห์ ต้องมีเหตุผลและความเชื่อมั่นสูงจึงแตก
  const PM = await pressure.activeMap();
  let aiFallbackBatches = 0;
  if (run.replay) await replayProgress(run, "กำลังประเมินผลต่อค่าเงิน", `เตรียมประเมิน ${todo.length} สกุลเงินที่เข้าเกณฑ์ โดยใช้ผลวิเคราะห์ข่าวชุดเดียวกัน`);
  for (let k = 0; k < todo.length; k += 8) {
    const frozenNow = await rest.frozenCodesNow().catch(() => new Set());
    const slice = todo.slice(k, k + 8).filter(c => !frozenNow.has(String(c.code).toUpperCase()));
    if (!slice.length) continue;
    const codes = new Set(slice.map(c => c.code));
    if (run.replay) await replayProgress(run, "กำลังคำนวณผลกระทบต่อค่าเงิน", `ประเมินสกุลเงินลำดับ ${k + 1}–${Math.min(k + slice.length, todo.length)} จาก ${todo.length} สกุลเงิน`);
    const rel = issues.filter(s => !(s.affected || []).length || [...(s.affected || []), ...(s.related || [])].some(a => codes.has(String(a).toUpperCase())));
    const relP = rel.map(s => ({ ...s, panel: s.panel ? { direct: s.panel.direct, spillover: s.panel.spill, horizon: s.panel.hz, red_team: s.panel.rt } : undefined }));
    try {
      let out = [];
      if (rel.length) {
        if (ai) await sleep(replayStrict ? 1200 : 7000);  // ใช้จังหวะสั้นลงเฉพาะงานย้อนหลัง; ระบบปกติไม่เปลี่ยน
        ai = true;
        // แนบข้อมูลเศรษฐกิจที่มีอยู่จริงให้ AI ไม่ต้องเดาตัวเลขมหภาค
        const codesInBatch = slice.map(c => c.code);
        const marks = codesInBatch.map(() => "?").join(",");
        const profiles = await q(`select e.*, coalesce(d.debt_total,0) as debt_total from economies e
          left join (select code,sum(principal) as debt_total from econ_debts where status='active' group by code) d on d.code=e.code
          where e.code in (${marks})`, codesInBatch).catch(() => []);
        const profileMap = new Map(profiles.map(e => [e.code, e]));
        for (const c of slice) c.economyProfile = profileMap.get(c.code) || null;
        const histRows = await q(`select code,day,growth,infl,unemp,debt,reserves,rating,stab from econ_history
          where code in (${marks}) order by day desc limit 40`, codesInBatch).catch(() => []);
        const histMap = new Map();
        for (const h of histRows) { const a = histMap.get(h.code) || []; if (a.length < 4) a.push(h); histMap.set(h.code, a); }
        const batchData = slice.map(c => ({ code: c.code, name: c.name, country: c.country, rate: c.rate,
          initial_rate: c.initial_rate, economy: profileMap.get(c.code) || null, recent_economy_history: histMap.get(c.code) || [] }));
        try {
          const o = await askGemini(promptBatch(world, overview, relP, batchData), true, { deep: true });
          out = Array.isArray(o) ? o : o.results || [];
        } catch (aiError) {
          if (replayStrict) throw aiError;                              // วิเคราะห์ใหม่ทั้งระบบ: ไม่ใช้กฎสำรองแทน AI
          aiFallbackBatches++;
          console.error(`[analysis] AI batch ${k / 8 + 1} unavailable; using deterministic news-impact fallback:`, aiError.message);
        }
      }
      // ผสานปัจจัยที่คณะผู้เชี่ยวชาญให้ค่ารายประเทศกับผล batch ก่อนคัดกรอง high-impact
      // เพื่อไม่ให้การสรุป batch ที่ประเมินต่ำ/ขาด factors กลบผลประเมินเฉพาะประเทศ
      if (rel.length) {
        const candidateMap = new Map((Array.isArray(out) ? out : []).filter(x => x?.code).map(x => [String(x.code).toUpperCase(), x]));
        for (const c of slice) {
          const fb = fallbackFromIssues(c.code, issues);
          if (!fb) continue;
          const current = candidateMap.get(c.code);
          if (!current || !Array.isArray(current.factors) || !current.factors.length) {
            candidateMap.set(c.code, { ...(current || {}), ...fb.x, code: c.code, _fb: true });
            continue;
          }
          const keys = new Set(current.factors.map(f => `${Number(f.issue)}:${f.kind === "indirect" ? "indirect" : "direct"}`));
          const missing = fb.x.factors.filter(f => !keys.has(`${Number(f.issue)}:${f.kind === "indirect" ? "indirect" : "direct"}`));
          candidateMap.set(c.code, { ...current, factors: [...current.factors, ...missing].slice(0, 6) });
        }
        out = [...candidateMap.values()];
      }
      // ผลเบื้องต้นที่เกิน 4% ต้องผ่าน AI red-team อีกหนึ่งรอบ; เรียกเฉพาะสกุลที่เข้าเกณฑ์เพื่อลดเครดิต
      if (!run.replay && rel.length && Array.isArray(out) && out.length) {
        const highCandidates = [];
        for (const c of slice) {
          if (bubbles.has(c.code)) continue; // ฟองสบู่มีคณะตรวจสอบเฉพาะอยู่แล้ว
          const candidate = out.find(x => String(x.code).toUpperCase() === c.code);
          if (!candidate) continue;
          const prelim = decide(c, { ...candidate, _highReviewPassed: true, _reviewPrecheck: true }, issues);
          if (Math.abs(prelim.ch) > RULES.valuation.highReviewPct) highCandidates.push({
            code: c.code, name: c.name, preliminary_pct: prelim.ch, severity: prelim.sev, confidence: prelim.conf,
            reason: prelim.reason, factors: prelim.factors, economy: c.economyProfile,
          });
        }
        if (highCandidates.length) {
          try {
            const checked = await askGemini(promptHighImpactReview(world, relP, highCandidates), true, { deep: true });
            const checks = Array.isArray(checked) ? checked : checked.results || [];
            const byCode = new Map(checks.map(x => [String(x.code || '').toUpperCase(), x]));
            out = out.map(candidate => {
              const code = String(candidate.code || '').toUpperCase();
              if (!highCandidates.some(x => x.code === code)) return candidate;
              const review = byCode.get(code);
              const reviewedFactors = Array.isArray(candidate.factors) ? candidate.factors : [];
              const reviewedIssueIds = [...new Set(reviewedFactors.map(f => Number(f.issue)).filter(Number.isFinite))];
              const reviewedIssues = reviewedIssueIds.map(id => issues.find(issue => Number(issue.i) === id)).filter(Boolean);
              const supportCountries = [...new Set(reviewedIssues.flatMap(issue => issue.international_support?.countries || []))];
              const allImplemented = reviewedIssues.length > 0 && reviewedIssues.every(issue => issue.realization === "done");
              const hasImplementedEvidence = reviewedIssues.some(issue => ["done", "in_progress"].includes(issue.realization));
              const combinedConfidence = Math.min(Number(candidate.confidence) || 0, Number(review?.confidence) || 0);
              const hasEconomyProfile = Number(candidate.economy?.pop) > 0 && Number(candidate.economy?.gdp) > 0;
              const independentSources = new Set(reviewedIssues.map(issue => issue.src).filter(src => src && src !== "owner"));
              const multiEvidencePath = reviewedIssueIds.length >= 2 && independentSources.size >= 2 && hasEconomyProfile;
              const supportedStrongPath = supportCountries.length >= 2 && hasImplementedEvidence && hasEconomyProfile && combinedConfidence >= 0.88;
              const exceptional = exceptionalMoveAllowed({ supportCount: supportCountries.length,
                independentIssues: reviewedIssueIds.length, confidence: combinedConfidence,
                hasEconomyProfile, allImplemented });
              const validReviewFactors = (Array.isArray(review?.factors) ? review.factors : []).filter(f =>
                reviewedIssueIds.includes(Number(f.issue)) && ["direct", "indirect"].includes(f.kind));
              const baseApproved = review?.approved === true && Number.isFinite(Number(review.change_pct)) &&
                Math.abs(Number(review.change_pct)) > RULES.valuation.highReviewPct && Number(review.confidence) >= 0.85 &&
                validReviewFactors.length >= (supportedStrongPath ? 1 : 2) && (multiEvidencePath || supportedStrongPath);
              const approved = baseApproved && (Math.abs(Number(review.change_pct)) <= 12 || exceptional);
              if (!approved) return { ...candidate, change_pct: Math.sign(Number(candidate.change_pct) || 1) * Math.min(RULES.valuation.highReviewPct, Math.abs(Number(review?.change_pct) || RULES.valuation.highReviewPct)), _highReviewPassed: false,
                reason: review?.reason ? `ตรวจสอบผลเกินเกณฑ์แล้ว: ${String(review.reason).slice(0, 420)}` : candidate.reason };
              return { ...candidate, change_pct: Number(review.change_pct), severity: review.severity || candidate.severity,
                confidence: Math.min(Number(candidate.confidence) || 0, Number(review.confidence)),
                reason: `ผ่านการตรวจสอบเชิงลึก: ${String(review.reason || candidate.reason).slice(0, 520)}`,
                factors: review.factors, _highReviewPassed: true, _exceptionalReviewAllowed: exceptional };
            });
            console.log(`[analysis] ตรวจสอบผลเกิน 4% เพิ่ม ${highCandidates.length} สกุล`);
          } catch (reviewError) {
            // หากขั้นตรวจสอบพิเศษล้มเหลว จะคงเพดาน 4% ไว้ ไม่ปล่อยผลสูงโดยไม่มีการยืนยัน
            out = out.map(candidate => highCandidates.some(x => x.code === String(candidate.code || '').toUpperCase())
              ? { ...candidate, _highReviewPassed: false } : candidate);
            console.warn('[analysis] high-impact review unavailable; candidates held to 4%:', reviewError.message);
          }
        }
      }
      const used = await unverifiedUsage(slice.map(c => c.code), run.id);   // งบสะสมของข่าวที่ยังไม่มีหลักฐานลงมือจริง (กันปั๊ม)
      await q(slice.flatMap(c => {
        c.pressureU = PM.get(c.code)?.U || 0;
        const bubble = bubbles.get(c.code);
        let ai1 = bubble || out.find(x => String(x.code).toUpperCase() === c.code);
        const fb = fallbackFromIssues(c.code, issues);
        if (bubble && fb) {
          // ข่าวใหม่ยังส่งผลแม้ประเทศมีภาวะแรงกดดันสะสม: รวมผลข่าวที่ผ่าน realization เข้ากับผลฟองสบู่
          ai1 = { ...bubble, change_pct: +(Number(bubble.change_pct || 0) + Number(fb.x.change_pct || 0)).toFixed(2),
            factors: [...(bubble.factors || []), ...fb.x.factors].slice(0, 6),
            reason: `${String(bubble.reason || "ฟองสบู่แตก").slice(0, 420)} · ผลข่าวรอบนี้: ${String(fb.x.reason || "").slice(0, 160)}`.slice(0, 700), _bypass: true };
        } else if (fb) {
          if (!ai1 || !Array.isArray(ai1.factors) || !ai1.factors.length) {
            ai1 = { ...fb.x, _fb: true };
          } else {
            const keys = new Set(ai1.factors.map(f => `${Number(f.issue)}:${f.kind === "indirect" ? "indirect" : "direct"}`));
            const extra = fb.x.factors.filter(f => !keys.has(`${Number(f.issue)}:${f.kind === "indirect" ? "indirect" : "direct"}`));
            // รักษาคะแนน/เหตุผลของ AI batch ไว้ แต่เติม factor ที่มีค่าประเมินรายประเทศจาก panel ให้ครบ
            ai1 = { ...ai1, factors: [...ai1.factors, ...extra].slice(0, 6), reason: ai1.reason || fb.x.reason };
          }
        }
        const ap = applyRemedies(run.id, applyUnverifiedBudget(decide(c, ai1, issues), used.get(c.code)), (counts.remedies || []).filter(r => r.code === c.code));
        { const dg = ap.d.zero ? 0 : pressure.dragOf(PM.get(c.code), run.id);
          if (dg) { ap.d.ch = +clamp(ap.d.ch + dg, -RULES.valuation.maxAbsPct, RULES.valuation.maxAbsPct).toFixed(3); ap.d.calc = { ...(ap.d.calc || {}), bg: +dg.toFixed(3), final_capped: true }; }
        else ap.d.ch = +clamp(ap.d.ch, -RULES.valuation.maxAbsPct, RULES.valuation.maxAbsPct).toFixed(3); }
        ap.d.sources = issues.filter(s => [...(s.affected || []), ...(s.related || [])].some(a => String(a).toUpperCase() === c.code)).slice(0, 3).map(s => ({
          i: s.i, headline: String(s.headline || "").slice(0, 100), src: s.src, by: s.by ? String(s.by).slice(0, 30) : undefined, cred: s.credibility,
          direct: (s.affected || []).some(a => String(a).toUpperCase() === c.code), msgs: (s.src_msgs || []).slice(0, 2),
          rz: s.realization, ev: s.evidence ? String(s.evidence).slice(0, 120) : undefined, pn: s.panel ? { views: (s.panel.views || []).slice(0, 4), hz: s.panel.hz, an: s.panel.an, rt: s.panel.rt } : undefined }));
        return [...rowSQL(run.id, c, ap.d), ...ap.sql];
      }).join("\n"));
    } catch (e) { failed++; console.error("ชุดที่", k / 8 + 1, e.message); }
  }
  console.log(`[analysis] รอบ ${run.id}: ประมวลผลสกุลเงิน ${todo.length} สกุล · AI สำรองจากกฎข่าว ${aiFallbackBatches} ชุด · ล้มเหลวจริง ${failed} ชุด`);
  await pressure.endRound(run, pressureRelief);                       // นับรอบที่ยังไม่มีการแก้ไข (ใช้กับเพดานฟองสบู่)
  if (run.replay) await replayProgress(run, "กำลังประเมินผลต่อสหภาพ", "ตรวจสอบผลกระทบต่อสกุลเงินของกลุ่มและสรุปผลตามเวลาเดิม");
  { const U = await union.analyzeUnions(run, { issues, world, done }); failed += U.failed; }
  if (run.replay) await replayProgress(run, "กำลังบันทึกผลการวิเคราะห์", "จัดเก็บผลและปรับประวัติให้ตรงกับช่วงเวลาที่กำลังย้อนวิเคราะห์");
  if (run.replay) await phases.collapseRun(run.id, sq(run.replay.at));   // ย้อนหลัง: ใช้ผลทันที ลงเวลาในอดีต
  else await phases.tick();                                                // เฟสแรกของทุกสกุลมีผลทันที เฟสถัดไปทยอยตามเวลา   // สกุลเงินรวม: วิเคราะห์หลังสกุลเงินปกติ เพื่อใช้ผลของประเทศสมาชิกในรอบเดียวกัน
  if (!failed && !run.replay) {
    await q("update events set analyzed=1 where analyzed=0 and id>? and id<=?", [await evFloor(run.to_id), run.to_id]);
    await setMeta("ev_floor", String(run.to_id));
    await q("update reactions set analyzed=1 where analyzed=0 and created_at<=?", [run.started_at]);
    await markReviewedMessages(reviewedMessageRefs);
    if ((await getMeta("ev_prune_day")) !== today()) {                                   // ล้างข้อมูลเก่าวันละครั้ง (เดิมสแกนทั้งตารางทุกชั่วโมง)
      await setMeta("ev_prune_day", today());
      await q("delete from events where analyzed=1 and created_at < datetime('now','-7 day')");
      await q("delete from reactions where analyzed=1 and created_at < datetime('now','-14 day')");
    }
  }
  if (!failed && !counts.remedyNotified && !run.replay) {
    for (const r of counts.remedies || []) if (r.owner_id) dm(r.owner_id, { embeds: [new EmbedBuilder().setColor(r.score >= 0.5 ? COL.up : COL.gold).setTitle(`ผลประเมินการแก้ไขสถานการณ์ · ${r.code}`)
      .setDescription(`เหตุการณ์ **${r.title}**\nคะแนนการแก้ไข **${Math.round(r.score * 100)}/100** · ค่าเงินฟื้นกลับ ${sgn(r.ch)} (แก้ไขสะสม ${Math.round(r.recovered * 100)}%)\n${r.reason}${r.gaps ? `\nสิ่งที่ยังไม่ได้แก้: ${r.gaps}` : ""}`).setFooter(foot())] }).catch(() => {});
    if ((counts.remedies || []).length) { counts.remedyNotified = true; await q("update analysis_runs set sources=? where id=?", [JSON.stringify(counts), run.id]); }
  }
  const frozenBeforeReport = await rest.frozenCodesNow().catch(() => new Set());
  const changes = (await q("select code,old_rate as o,new_rate as n,severity,confidence,reason,factors from analysis_log where run_id=?", [run.id]))
    .filter(x => !frozenBeforeReport.has(String(x.code).toUpperCase()));
  const evts = await q("select code,title,impact from awb_events where status='accepted' and decided_at >= datetime('now','-1 day') order by id desc limit 10");
  await q("update analysis_runs set status=?, finished_at=datetime('now'), n=?, failed=? where id=?", [failed ? "partial" : "done", changes.length, failed, run.id]);
  if (!run.replay) {
    await gold.goldAfterRun(run, changes);
    await admin.checkAlerts();
    await trade.auditAfterRun(run, changes);                          // ตรวจพฤติกรรมเทรดผิดปกติก่อนค่าเงินขยับ
  }
  const resultByCode = new Map(changes.map(x => [String(x.code).toUpperCase(), { change_pct: x.o > 0 ? pct(x.n, x.o) : (x.n > 0 ? 0 : -100), o: x.o, n: x.n }]));
  const currencyByCode = new Map(all.map(x => [String(x.code).toUpperCase(), x]));
  const impactLinks = issues.map(issue => ({
    i: issue.i, headline: issue.headline, direction: issue.direction,
    currencies: [...new Map([
      ...(issue.related || []).map(code => [String(code).toUpperCase(), "indirect"]),
      ...(issue.panel?.spill || []).map(x => [String(x.code).toUpperCase(), "indirect"]),
      ...(issue.affected || []).map(code => [String(code).toUpperCase(), "direct"]),
    ]).entries()].map(([code, link]) => {
      const c = currencyByCode.get(code), result = resultByCode.get(code);
      let status = "not_found";
      if (c) status = c.locked ? "locked" : !(c.rate > 0) ? "zero" : result ? "evaluated" : c.kind === "union" ? "not_evaluated" : "not_rp";
      return { code, link, status, change_pct: result?.change_pct ?? null, target_rate: result?.n ?? c?.rate ?? null };
    }).slice(0, 12),
  }));
  return { run, n: changes.length, events: counts.messages || 0, failed, changes, evts, world: issues.length ? world : "", issues, counts, coverage, impactLinks };
}

// หนึ่งรอบของการวิเคราะห์ย้อนหลัง: ใช้ processRun ตัวเดียวกับระบบจริง (มาตรฐานเดียวกัน) แต่ข้อความมาจากหน่วยความจำและไม่มีผลข้างเคียง (DM/เสนอความร่วมมือ/ทองคำ)
async function replayRound({ key, at, atMs, events, rx, onProgress }) {
  if (running) throw new Error("ระบบกำลังวิเคราะห์อยู่");
  running = true; replayStrict = true;
  try {
    await q("insert or ignore into analysis_runs (key,kind,to_id) values (?,?,0)", [key, "replay"]);
    const run = (await q("select * from analysis_runs where key=?", [key]))[0];
    if (["done", "rolledback"].includes(run.status)) return { skipped: true };
    run.mem = { events, rx }; run.replay = { at, atMs, onProgress };
    const r = await processRun(run);
    await q("update analysis_runs set started_at=?, finished_at=? where id=?", [at, at, run.id]);
    return r;
  } finally { running = false; replayStrict = false; }
}

async function ensureDaily() {
  try {
    if ((await getMeta("real_sync")) !== today()) { await syncReal().catch(e => console.error("syncReal:", e.message)); await setMeta("real_sync", today()); }
    await gold.syncGold(true).catch(e => console.error("syncGold:", e.message));
    if ((await getMeta("gold_prune_day")) !== today()) { await setMeta("gold_prune_day", today()); gold.pruneGold(); }
    const slot = slotKey(), half = slot.slice(-2);
    if (half === "00" && (await q("select 1 as x from analysis_runs where key=?", ["d:" + today()])).length) return;   // วันนี้เคยวิเคราะห์ด้วยรหัสแบบเดิม (วันละครั้ง) ไม่ต้องรันซ้ำ
    const r = await runAnalysis("d:" + slot, "daily");
    if (r.skipped) return;
    console.log("วิเคราะห์อัตโนมัติ:", r.n, "สกุลเงิน ล้มเหลว", r.failed);
    // ไม่ทำ full role reconciliation ทุกชั่วโมง: เป็นการ fetch สมาชิกทีละคนทั่วทุกสกุลเงิน
    // การเปลี่ยนเจ้าของ/ผู้แทน/สกุลเงินใช้ roles.queueSync(code) แบบเฉพาะรายการอยู่แล้ว
    const title = `รายชั่วโมง (รอบ ${half}:00 น.)`;
    await feed.afterRun(r, title, reportEmbed(r, title));        // โพสต์แยกตามหัวข้อ (ไม่ได้ตั้งช่องหัวข้อเลย = รายงานรวมแบบเดิม)
    registries.syncAll().catch(e => console.error("registry after analysis:", e.message));
    minerals.tick().catch(e => console.error("mineral.tick:", e.message));   // ตลาดแร่ขยับตามรอบวิเคราะห์
    notifyChanges(r.changes);
  } catch (e) { console.error("ensureDaily:", e.message); }
}

async function syncReal() {
  for (const r of await q("select code from currencies where kind='real'")) {
    const d = await (await fetch(`${FX}/rate/USD/${r.code}`, { signal: AbortSignal.timeout(15000) })).json();
    if (!(Number(d.rate) > 0)) continue;
    const u = p8(1 / Number(d.rate));
    await q([`update currencies set rate=${u} where code=${sq(r.code)};`,
      `insert into rate_history (code,rate,forecast,reason) values (${sq(r.code)},${u},${u},'ข้อมูลจริงจาก Frankfurter');`].join("\n"));
  }
}

// ================= การแจ้งเตือน ประกาศ และรายงาน =================
let bot;

function reportEmbed(r, title) {
  const ch = r.changes.map(x => ({ ...x, p: pct(x.n, x.o) }));
  const TH = RULES.valuation.reportMinPct;
  const up = ch.filter(x => x.p > TH).length, dn = ch.filter(x => x.p < -TH && x.n > 0).length, zero = ch.filter(x => x.n === 0).length;
  const top = [...ch].sort((a, b) => Math.abs(b.p) - Math.abs(a.p)).filter(x => Math.abs(x.p) > TH).slice(0, 12);
  const e = new EmbedBuilder().setColor(COL.blue).setTitle(`รายงานภาวะตลาดสกุลเงิน · ${title}`)
    .setDescription(`รอบการวิเคราะห์ที่ **${r.run.id}** · ประเมิน **${r.n}** สกุลเงิน · ข้อมูลนำเข้า **${r.events}** รายการ\nแข็งค่า ${up} · อ่อนค่า ${dn} · ทรงตัว ${ch.length - up - dn - zero} · สูญเสียมูลค่าทั้งหมด ${zero}` +
      `\nค่าเงินจะทยอยปรับเป็นเฟสจนถึงเป้าหมายของรอบ (ดูสดด้วย /rate)` +
      (r.failed ? `\nหมายเหตุ: ประมวลผลไม่ครบ ${r.failed} ชุด ระบบจะดำเนินการต่อโดยอัตโนมัติ` : ""))
    .setFooter({ text: `AWB · ตรวจสอบรายละเอียดด้วยคำสั่ง /audit run id:${r.run.id}` }).setTimestamp();
  if (r.evts?.length) e.addFields({ name: "เหตุการณ์ที่ได้รับการยอมรับ (24 ชั่วโมงล่าสุด)", value: r.evts.slice(0, 6).map(x => `${x.code}: ${x.title} (${sgn(x.impact)})`).join("\n").slice(0, 900) });
  if (r.world && r.world !== "(ยังไม่มี)") e.addFields({ name: "สรุปสถานการณ์โลก", value: r.world.slice(0, 900) });
  if (top.length) {
    e.addFields({ name: "สกุลเงินที่มีการเปลี่ยนแปลงสูงสุด", value: top.slice(0, 5).map(x => `${x.code} ${dir(x.p)} ${sgn(x.p)} เป็น ${fmt(x.n)} USD · ${(x.reason || "").slice(0, 60)}`).join("\n").slice(0, 1000) });
    e.setImage(barURL(top.map(x => x.code), top.map(x => +x.p.toFixed(2))));
  }
  return e;
}

async function notifyChanges(changes) {
  try {
    const big = changes.filter(x => Math.abs(pct(x.n, x.o)) >= ALERT_PCT);
    if (!big.length) return;
    const own = Object.fromEntries((await q("select code,owner_id from currencies where owner_id is not null")).map(r => [r.code, r.owner_id]));
    let sent = 0;
    for (const x of big) {
      if (!own[x.code] || sent >= 20) continue;
      const p = pct(x.n, x.o), pts = (await histPts(x.code, 20)).map(h => h.rate);
      const ok = await dm(own[x.code], { embeds: [new EmbedBuilder().setColor(x.n > 0 ? (p >= 0 ? COL.up : COL.down) : COL.gray)
        .setTitle(`แจ้งการเปลี่ยนแปลงอัตราแลกเปลี่ยน · ${x.code}`)
        .setDescription(`**อัตราเป้าหมายของรอบนี้**\n# ${fmt(x.n)} USD\n${dir(p)} ${sgn(p)} (อัตราเดิม ${fmt(x.o)} USD) · ค่าเงินจะทยอยปรับเป็นเฟส`)
        .addFields(explainFields(x))
        .setImage(lineURL(pts, p >= 0, 560, 220)).setFooter({ text: "ปิดการแจ้งเตือนได้ด้วยคำสั่ง /notify · ดูเหตุผลย้อนหลังด้วย /audit why" })] });
      if (ok) { sent++; await sleep(1000); }
    }
  } catch (e) { console.error("notifyChanges:", e.message); }
}

// ================= ระบบเหตุการณ์ย้ายไป events.js (ระดับรัฐ / หลายประเทศ / ทุกประเทศ) =================
const row = (...b) => new ActionRowBuilder().addComponents(...b);
const btn = (id, label, style) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);

// ================= สัญญารับรองอัตราแลกเปลี่ยน (ส่งทาง DM ต้องกดยอมรับเอง) =================
function contractDbFailureHint(error) {
  const details = `${error?.code || ""} ${error?.message || ""} ${typeof error?.details === "string" ? error.details : JSON.stringify(error?.details || "")}`;
  if (/OWNER_UNION_QUOTA_REACHED/i.test(details)) return "เจ้าของมีสกุลเงินสหภาพครบ 2 สกุลแล้ว";
  if (/OWNER_RP_QUOTA_REACHED/i.test(details)) return "เจ้าของมีสกุลเงินประเทศครบ 1 สกุลแล้ว";
  if (/CURRENCY_CODE_ALREADY|CURRENCY_CODE_RESERVED|ux_currencies_code|UNIQUE constraint failed: currencies\.code/i.test(details)) return "รหัสสกุลเงินนี้ถูกใช้งานในทะเบียนแล้ว";
  if (/ux_contract_pending_currency_code|UNIQUE constraint failed: contracts\.code/i.test(details)) return "รหัสสกุลเงินนี้ถูกจองโดยคำขอที่ยังรอการยอมรับ";
  if (/ux_currencies_owner_rp|UNIQUE constraint failed: currencies\.owner_id/i.test(details)) return "เจ้าของมีสกุลเงินประเทศอยู่แล้ว หรือฐานข้อมูลยังมีข้อจำกัด owner_id แบบเก่า";
  if (/ux_contract_pending_owner|UNIQUE constraint failed: contracts\.user_id/i.test(details)) return "เจ้าของมีคำขอเปิดสกุลเงินอื่นที่ยังรอการยอมรับอยู่";
  if (/UNIQUE constraint failed|SQLITE_CONSTRAINT_UNIQUE|constraint_unique/i.test(details)) return "ฐานข้อมูลปฏิเสธรายการซ้ำ แต่รายละเอียดที่ได้รับยังระบุไม่ได้ว่าชนข้อกำหนด UNIQUE ของตารางหรือคอลัมน์ใด กรุณาตรวจ log D1 ฉบับเต็ม";
  if (/no such column|no such table|schema/i.test(details)) return "โครงสร้างฐานข้อมูลยังไม่ครบหรือยังไม่ได้อัปเดต";
  if (/CHECK constraint failed/i.test(details) && /\bkind\b/i.test(details)) return "ข้อกำหนด currencies.kind ใน D1 ยังไม่รองรับชนิดสกุลเงินรวม โปรดตรวจ log การ migration schema ตอนเริ่มบอท";
  if (/CHECK constraint failed/i.test(details)) return "ข้อมูลไม่ผ่านข้อกำหนด CHECK ของตาราง currencies โปรดตรวจรายละเอียด D1 ใน log ของบอท";
  if (/NOT NULL constraint failed/i.test(details)) return "ฐานข้อมูลปฏิเสธข้อมูลเพราะมีช่องบังคับที่ไม่ได้รับค่า (โปรดตรวจ schema ของ currencies)";
  if (/FOREIGN KEY constraint failed/i.test(details)) return "ข้อมูลอ้างอิงที่จำเป็นในฐานข้อมูลไม่ครบหรือไม่ตรงกัน";
  if (/datatype mismatch|cannot store/i.test(details)) return "ชนิดข้อมูลที่ส่งไปยังฐานข้อมูลไม่ตรงกับโครงสร้างคอลัมน์";
  if (/quota|limit|too many|D1_RATE_LIMIT/i.test(details)) return "ฐานข้อมูลใช้โควตาหรือจำนวนคำขอถึงขีดจำกัดชั่วคราว";
  if (/D1_TIMEOUT|D1_NETWORK_ERROR|fetch failed|timed out/i.test(details)) return "การเชื่อมต่อฐานข้อมูลขัดข้องหรือใช้เวลาตอบกลับนานเกินไป";
  if (/D1_AUTH_ERROR|D1 HTTP 401|D1 HTTP 403/i.test(details)) return "ระบบเชื่อมต่อฐานข้อมูลไม่ได้ โปรดให้ผู้ดูแลตรวจสอบสิทธิ์การเชื่อมต่อ";
  return "ฐานข้อมูลปฏิเสธการบันทึกหรือไม่สามารถยืนยันผลการบันทึกได้ในขณะนี้";
}

function contractDbFailureCode(error) {
  const detailText = typeof error?.details === "string" ? error.details : JSON.stringify(error?.details || "");
  const raw = `${error?.code || ""} ${error?.message || ""} ${detailText}`;
  if (/OWNER_UNION_QUOTA_REACHED/i.test(raw)) return "SQLITE_CONSTRAINT_OWNER_UNION_LIMIT";
  if (/OWNER_RP_QUOTA_REACHED/i.test(raw)) return "SQLITE_CONSTRAINT_OWNER_RP_LIMIT";
  if (/CURRENCY_CODE_ALREADY_REGISTERED|CURRENCY_CODE_ALREADY_RESERVED|CURRENCY_CODE_RESERVED_BY_PENDING_REQUEST/i.test(raw)) return "CURRENCY_CODE_RESERVED_OR_REGISTERED";
  const uniqueKind = classifyCurrencyUniqueFailure(error);
  if (uniqueKind === "currency_code") return "SQLITE_CONSTRAINT_CURRENCY_CODE";
  if (uniqueKind === "owner_currency") return "SQLITE_CONSTRAINT_OWNER_CURRENCY";
  if (uniqueKind === "pending_owner") return "SQLITE_CONSTRAINT_PENDING_OWNER";
  if (uniqueKind === "pending_code") return "SQLITE_CONSTRAINT_PENDING_CODE";
  if (/UNIQUE constraint failed/i.test(raw)) return "SQLITE_CONSTRAINT_UNIQUE_OTHER";
  if (/CHECK constraint failed/i.test(raw) && /\bkind\b/i.test(raw)) return "SQLITE_CONSTRAINT_CURRENCY_KIND";
  if (/CHECK constraint failed/i.test(raw)) return "SQLITE_CONSTRAINT_CHECK";
  if (/NOT NULL constraint failed/i.test(raw)) return "SQLITE_CONSTRAINT_NOTNULL";
  if (/FOREIGN KEY constraint failed/i.test(raw)) return "SQLITE_CONSTRAINT_FOREIGNKEY";
  if (/no such column/i.test(raw)) return "SQLITE_NO_SUCH_COLUMN";
  if (/no such table/i.test(raw)) return "SQLITE_NO_SUCH_TABLE";
  if (/datatype mismatch/i.test(raw)) return "SQLITE_DATATYPE_MISMATCH";
  if (/quota|limit|too many/i.test(raw)) return "D1_QUOTA_OR_RATE_LIMIT";
  if (/timed out|timeout/i.test(raw)) return "D1_TIMEOUT";
  const code = String(error?.code || "").replace(/[^A-Za-z0-9_.-]/g, "_").slice(0, 36);
  return code || "D1_INSERT_FAILED";
}

const activeContractActions = new Set();
async function onContract(i, act, id) {
  await i.deferUpdate();
  const key = String(id);
  if (activeContractActions.has(key)) {
    return i.followUp({ content: "คำขอนี้กำลังดำเนินการอยู่ ระบบป้องกันการกดซ้ำแล้ว กรุณารอสถานะจากข้อความสัญญาเดิม", ...eph });
  }
  activeContractActions.add(key);
  const lockToken = crypto.randomUUID();
  let lockAcquired = false;
  try {
    // ล็อกที่ D1 ไม่ใช่แค่ Set ในหน่วยความจำ เพราะอาจมีบอทหลาย instance
    // ทำงานกับ D1 เดียวกัน การ batch ทำให้ cleanup/claim/read เป็นชุดเดียวกัน
    const [, , lockRows] = await qBatch([
      { sql: "delete from currency_action_locks where lock_key='global' and locked_at<=datetime('now','-5 minutes')" },
      { sql: "insert or ignore into currency_action_locks (lock_key,lock_token,locked_at) values ('global',?,datetime('now'))", params: [lockToken] },
      { sql: "select lock_token from currency_action_locks where lock_key='global'" },
    ]);
    lockAcquired = lockRows?.[0]?.lock_token === lockToken;
    if (!lockAcquired) {
      return i.followUp({ content: "ขณะนี้มีการยืนยันสกุลเงินรายการอื่นกำลังทำงานอยู่ ระบบจึงพักคำขอนี้ไว้เพื่อป้องกันการบันทึกซ้อน กรุณากดปุ่มยอมรับอีกครั้งเมื่อรายการก่อนหน้าเสร็จ", ...eph });
    }
    return await onContractUnlocked(i, act, id);
  } catch (error) {
    console.error(`[contract-lock] ไม่สามารถรับล็อกการลงทะเบียน id=${id}:`, error?.stack || error);
    return i.followUp({ content: "ระบบยังไม่สามารถตรวจสอบคิวการเปิดใช้งานสกุลเงินได้ จึงยังไม่ได้ดำเนินการรายการนี้ กรุณาลองใหม่ภายหลัง หากเกิดซ้ำให้แจ้งผู้ดูแลระบบ", ...eph });
  } finally {
    if (lockAcquired) {
      await q("delete from currency_action_locks where lock_key='global' and lock_token=?", [lockToken])
        .catch(error => console.error(`[contract-lock] ปลดล็อก id=${id} ไม่สำเร็จ; จะหมดอายุอัตโนมัติ:`, error?.message || error));
    }
    activeContractActions.delete(key);
  }
}

async function onContractUnlocked(i, act, id) {
  const [ct] = await q("select *, (expires_at is not null and expires_at < datetime('now')) as late from contracts where id=?", [id]);
  if (!ct) return i.followUp({ content: "ไม่พบสัญญาที่ระบุ", ...eph });
  if (i.user.id !== ct.user_id) return i.followUp({ content: "สัญญานี้ไม่ใช่ของท่าน", ...eph });
  if (ct.status !== "pending") return i.followUp({ content: "สัญญานี้ไม่อยู่ในสถานะรอการยอมรับแล้ว", ...eph });
  const code = normalizeCurrencyCode(ct.code);
  if (await rest.isCurrencyFrozen(code))
    return i.followUp({ content: `สกุลเงิน ${code} ถูกแช่แข็งอยู่ สัญญาที่ผูกกับสกุลเงินนี้จะหยุดดำเนินการจนกว่าจะสิ้นสุดการพัก`, ...eph });
  if (act === "n") {
    await q("update contracts set status='declined' where id=? and status='pending'", [id]);
    return i.editReply({ content: "ท่านได้ปฏิเสธสัญญา ระบบจึงไม่เปิดใช้งานสกุลเงินดังกล่าว", embeds: [], components: [] });
  }

  const retryButtons = [row(
    btn(`ct:y:${id}`, "ยอมรับอีกครั้ง", ButtonStyle.Success),
    btn(`ct:n:${id}`, "ปฏิเสธ", ButtonStyle.Secondary),
  )];
  let payload = null;
  if (ct.payload) {
    try { payload = JSON.parse(ct.payload); }
    catch (error) {
      console.error(`[contract] payload ไม่ถูกต้อง id=${id} code=${code}:`, error);
      await q("update contracts set status='failed' where id=? and status='pending'", [id]);
      return i.editReply({ content: "ข้อมูลคำขอเปิดสกุลเงินเสียหาย กรุณาติดต่อผู้ดูแลระบบพร้อมแจ้งรหัสคำขอนี้", embeds: [], components: [] });
    }
    const kind = payload?.kind === "union" ? "union" : "rp";
    if (!isValidCurrencyCode(code) || !payload?.name || !payload?.country || !(Number(payload?.usd) > 0)) {
      await q("update contracts set status='failed' where id=? and status='pending'", [id]);
      return i.editReply({ content: "ข้อมูลเปิดสกุลเงินไม่ครบหรือไม่ถูกต้อง กรุณาติดต่อผู้ดูแลระบบ", embeds: [], components: [] });
    }

    let [existing] = await q("select code,name,country,owner_id,kind,rate from currencies where upper(code)=? limit 1", [code]);
    if (existing && !isSameCurrencyRegistration(existing, ct.user_id, kind, payload)) {
      await q("update contracts set status='failed' where id=? and status='pending'", [id]);
      return i.editReply({ content: currencyCodeConflictText(code, existing), embeds: [], components: [] });
    }
    // สัญญาหมดอายุได้ตามปกติ แต่หากสร้างแถวสกุลเงินไว้แล้วก่อนระบบสะดุด ให้กดต่อเพื่อซ่อมขั้นตอนที่เหลือได้
    if (ct.late && !existing) {
      await q("update contracts set status='expired' where id=? and status='pending'", [id]);
      return i.editReply({ content: "สัญญานี้หมดระยะเวลาตอบรับแล้ว กรุณายื่นคำขอใหม่ด้วยรหัสสกุลเงินอื่น", embeds: [], components: [] });
    }

    if (!existing) {
      // ตรวจโควตาซ้ำ ณ จุดกดยอมรับ เพราะข้อมูลอาจเปลี่ยนหลังออกสัญญา;
      // D1 triggers ด้านล่างเป็นด่านสุดท้ายสำหรับทุกเส้นทาง INSERT/UPDATE
      const ownerKind = kind === "union" ? "union" : "rp";
      const [owned] = await q("select count(*) as n from currencies where owner_id=? and coalesce(kind,'rp')=?", [ct.user_id, ownerKind]);
      const limit = ownerCurrencyLimitForRuntime(ownerKind);
      if (Number(owned?.n || 0) >= limit) {
        await q("update contracts set status='failed' where id=? and status='pending'", [id]);
        const label = ownerKind === "union" ? "สกุลเงินสหภาพ" : "สกุลเงินประเทศ";
        return i.editReply({ content: `ไม่สามารถเปิดใช้งาน ${code} ได้ เพราะท่านมี${label}ครบโควตาแล้ว (สูงสุด ${limit} สกุล) ระบบเก็บประวัติคำขอไว้และไม่ได้สร้างสกุลเงินซ้ำ`, embeds: [], components: [] });
      }
      try {
        await q("insert into currencies (code,name,country,rate,initial_rate,owner_id,kind) values (?,?,?,?,?,?,?)",
          [code, payload.name, payload.country, Number(payload.usd), Number(payload.usd), ct.user_id, kind === "union" ? "union" : null]);
        [existing] = await q("select code,name,country,owner_id,kind,rate from currencies where upper(code)=? and owner_id=? limit 1", [code, ct.user_id]);
      } catch (insertError) {
        const traceId = crypto.randomUUID().slice(0, 8);
        console.error(`[contract:${traceId}] insert currency failed id=${id} code=${code} user=${ct.user_id} kind=${kind} code=${insertError?.code || "UNKNOWN"} outcomeUnknown=${!!insertError?.outcomeUnknown}:`, insertError?.stack || insertError);
        // ตรวจสถานะจริงก่อนแสดงผล เพราะ network timeout อาจเกิดหลัง D1 commit สำเร็จแล้ว
        let raced = null, ownerRp = null, pendingOther = null, verifyError = null;
        try {
          const [byCode, byOwner, byPendingCode] = await qBatch([
            { sql: "select code,name,country,owner_id,kind,rate from currencies where upper(code)=? limit 1", params: [code] },
            { sql: "select code,name,country,owner_id,kind from currencies where owner_id=? and coalesce(kind,'rp')='rp' limit 1", params: [ct.user_id] },
            { sql: `select id,user_id,code,payload from contracts where upper(code)=? and id<>?
              and status='pending' and payload is not null
              and (expires_at is null or expires_at>datetime('now')) order by id limit 1`, params: [code, id] },
          ]);
          raced = byCode[0] || null;
          ownerRp = byOwner[0] || null;
          pendingOther = byPendingCode[0] || null;
        } catch (lookupError) { verifyError = lookupError; console.error(`[contract:${traceId}] ตรวจทะเบียนหลัง INSERT ล้มเหลว:`, lookupError?.stack || lookupError); }
        if (raced) {
          if (!isSameCurrencyRegistration(raced, ct.user_id, kind, payload)) {
            await q("update contracts set status='failed' where id=? and status='pending'", [id]);
            return i.editReply({ content: currencyCodeConflictText(code, raced), embeds: [], components: [] });
          }
          existing = raced; // อีก instance บันทึกแถวเดียวกันสำเร็จแล้ว ใช้แถวเดิมต่อ
        } else if (verifyError) {
          return i.editReply({ content: `ยังตรวจสอบผลการบันทึก ${code} ไม่ได้ เนื่องจาก${contractDbFailureHint(verifyError)} คำขอยังคงอยู่และระบบไม่ได้สร้างรายการซ้ำโดยอัตโนมัติ รหัสตรวจสอบ ${traceId} กรุณาแจ้งผู้ดูแลระบบก่อนลองใหม่`, embeds: [], components: retryButtons });
        } else if (ownerRp && kind !== "union" && ownerRp.code !== code) {
          await q("update contracts set status='failed' where id=? and status='pending'", [id]);
          return i.editReply({ content: `ไม่สามารถเปิด ${code} ได้ เพราะบัญชีนี้มีสกุลเงินประเทศ ${ownerRp.code} อยู่แล้ว ระบบยกเลิกคำขอซ้ำให้โดยไม่สร้างสกุลเงินเพิ่ม`, embeds: [], components: [] });
        } else if (pendingOther) {
          await q("update contracts set status='failed' where id=? and status='pending'", [id]);
          return i.editReply({ content: `มีผู้ยื่นคำขอรหัส ${code} ไว้ก่อนแล้ว (คำขอที่ ${pendingOther.id}) กรุณาใช้รหัสอื่น`, embeds: [], components: [] });
        } else {
          const uniqueKind = classifyCurrencyUniqueFailure(insertError);
          const hint = uniqueKind === "owner_currency" && kind === "union"
            ? "พบข้อจำกัด UNIQUE ของ owner_id ในตาราง currencies ซึ่งขัดกับการอนุญาตให้เจ้าของมีสกุลเงินรวมหลายสกุล ต้องตรวจและปรับดัชนีเดิม"
            : contractDbFailureHint(insertError);
          return i.editReply({ content: `ระบบยังเปิดใช้งาน ${code} ไม่สำเร็จ เนื่องจาก${hint} (${contractDbFailureCode(insertError)}) ยังไม่พบสกุลเงินที่บันทึกสำเร็จ คำขอยังคงอยู่และสามารถกู้คืนได้ รหัสตรวจสอบ ${traceId} กรุณาแจ้งผู้ดูแลระบบหากเกิดซ้ำ`, embeds: [], components: retryButtons });
        }
      }
    }

    // ทำประวัติเริ่มต้นและข้อมูลสหภาพใน D1 batch เดียว; ทั้งสองคำสั่งเป็น idempotent
    // จึงกดซ้ำเพื่อกู้คืนได้ โดยไม่สร้างประวัติเริ่มต้นซ้ำหรือข้อมูลสหภาพซ้ำ
    try {
      const savedCode = existing?.code || code;
      const setup = [{
        sql: `insert into rate_history (code,rate,forecast,reason)
          select ?,?,?,? where not exists (select 1 from rate_history where code=?)`,
        params: [savedCode, Number(payload.usd), Number(payload.usd), "อัตราเริ่มต้นที่เจ้าของสกุลเงินกำหนด", savedCode],
      }];
      if (kind === "union") setup.push({ sql: "insert or ignore into unions (code,utype) values (?,?)", params: [savedCode, payload.utype || "union"] });
      await qBatch(setup);
    } catch (setupError) {
      const traceId = crypto.randomUUID().slice(0, 8);
      console.error(`[contract:${traceId}] complete currency setup failed id=${id} code=${code}:`, setupError?.stack || setupError);
      return i.editReply({ content: `บันทึกทะเบียน ${code} แล้ว แต่ขั้นตอนเตรียมประวัติหรือข้อมูลสหภาพยังไม่ครบ เนื่องจาก${contractDbFailureHint(setupError)} คำขอยังคงอยู่และกู้คืนได้ รหัสตรวจสอบ ${traceId} กรุณากด “ยอมรับอีกครั้ง” หลังระบบพร้อม`, embeds: [], components: retryButtons });
    }
  } else {
    const [c] = await q("select code from currencies where upper(code)=? and owner_id=?", [code, ct.user_id]);
    if (!c) { await q("update contracts set status='terminated' where id=? and status='pending'", [id]); return i.editReply({ content: "ไม่พบสกุลเงินที่เกี่ยวข้องกับสัญญานี้", embeds: [], components: [] }); }
  }

  // UPDATE แบบมีเงื่อนไขและ RETURNING ทำให้การยอมรับมีผู้ชนะเพียงหนึ่งคำขอ
  // ป้องกันการกดซ้ำ/หลาย instance แล้วโพสต์ประกาศหรือเรียกงานต่อซ้ำหลายรอบ
  const acceptedRows = await q("update contracts set status='accepted', signed_at=datetime('now') where id=? and status='pending' returning id", [id]);
  if (!acceptedRows.length) {
    const [status] = await q("select status from contracts where id=?", [id]);
    if (status?.status === "accepted") {
      return i.editReply({ content: "สัญญานี้ได้รับการยอมรับไปแล้ว ระบบบันทึกสถานะเรียบร้อย", embeds: [], components: [] });
    }
    return i.editReply({ content: "บันทึกการยอมรับสัญญาไม่สำเร็จ กรุณากด “ยอมรับอีกครั้ง”", embeds: [], components: retryButtons });
  }
  await q("update contracts set status='superseded' where user_id=? and upper(code)=? and status='accepted' and id!=?", [ct.user_id, code, id]); // ฉบับเดิมสิ้นสุดเมื่อฉบับใหม่มีผล
  await q("insert or replace into contract_acks (contract_id,user_id,version) values (?,?,?)", [id, ct.user_id, ct.version || CONTRACT_VERSION]).catch(() => {});
  contractMod.invalidate();
  registries.syncAll().catch(e => console.error("registry refresh after contract:", e.message));
  const [c] = await q("select * from currencies where upper(code)=? and owner_id=?", [code, ct.user_id]);
  if (!c) return i.editReply({ content: "สัญญาได้รับการยอมรับแล้ว แต่ไม่พบข้อมูลสกุลเงินในทะเบียน กรุณาติดต่อผู้ดูแลระบบ", embeds: [], components: [] });
  roles.queueSync(code); // มอบยศสกุลเงินและยศสมาชิกส่วนกลางหลังเปิดใช้งานสำเร็จ
  await i.editReply({ content: "", components: [], embeds: [new EmbedBuilder().setColor(COL.up).setTitle(`สัญญามีผลใช้บังคับ · ${c.code}`)
    .setDescription(`**${c.name}** · ${c.country}
**อัตราแลกเปลี่ยนปัจจุบัน**
# ${fmt(c.rate)} USD
การยอมรับสัญญามิใช่การยอมรับเหตุการณ์ใดๆ ข้อเสนอเหตุการณ์แต่ละรายการต้องได้รับการยอมรับแยกต่างหาก${REGION.on && region.regionOf(c.code) == null ? "\n\n**ขั้นต่อไป:** เลือกภูมิภาคของท่าน (ระบบส่งเมนูเลือกให้แล้ว หรือใช้ /region pick) ก่อนจึงจะใช้ปฏิบัติการ ความร่วมมือ เทรด และสหภาพได้" : ""}`).setFooter(foot())] });
  region.promptIfNeeded(ct.user_id);
  economy.promptIfNeeded(ct.user_id);
  if (payload) await feed.post("market", { embeds: [new EmbedBuilder().setColor(COL.blue).setTitle(payload.kind === "union" ? "ประกาศเปิดใช้งานสกุลเงินรวมใหม่" : "ประกาศเปิดใช้งานสกุลเงินใหม่")
    .setDescription(`# ${c.code}
**${c.name}** · ${c.country}
อัตราแลกเปลี่ยนเริ่มต้น 1 ${c.code} เท่ากับ **${fmt(c.rate)} USD**
เจ้าของสกุลเงิน <@${ct.user_id}>`)
    .setImage(lineURL([c.rate, c.rate], true, 560, 160)).setFooter(foot()).setTimestamp()] });
}

// ================= คำสั่ง =================
const codeOpt = o => o.setName("code").setDescription("รหัสสกุลเงิน เช่น USD").setRequired(true);
const chOpt = o => o.setName("channel").setDescription("ห้อง หมวดหมู่ หรือฟอรัม").setRequired(true)
  .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildForum, ChannelType.GuildCategory);
const usdOpt = o => o.setName("usd").setDescription("อัตราแลกเปลี่ยนต่อ 1 หน่วย เป็นดอลลาร์สหรัฐ").setRequired(true).setMinValue(0.0001).setMaxValue(10000);
const commands = [
  new SlashCommandBuilder().setName("help").setDescription("ดูวิธีใช้คำสั่งและระบบ AWB"),
  new SlashCommandBuilder().setName("helpadmin").setDescription("คู่มือคำสั่งและเครื่องมือสำหรับผู้ดูแลระบบ").setDefaultMemberPermissions(ADMIN),
  new SlashCommandBuilder().setName("rate").setDescription("ดูอัตราแลกเปลี่ยนและแนวโน้มของสกุลเงินที่เลือก หรือดูทั้งตลาด")
    .addStringOption(multiOpt(false, "สกุลเงิน หลายสกุลได้ เช่น THB,JPY หรือ ALL (เว้นว่าง = ทั้งตลาด)"))
    .addStringOption(o => o.setName("sort").setDescription("เรียงลำดับเมื่อแสดงหลายสกุล").addChoices({ name: "การเปลี่ยนแปลงมากสุด", value: "change" }, { name: "รหัส", value: "code" }, { name: "อัตรา", value: "rate" }, { name: "แนวโน้ม 7 วัน", value: "week" }))
    .addIntegerOption(o => o.setName("limit").setDescription("จำนวนที่แสดง 5 ถึง 40 (ค่าเริ่มต้น 25)").setMinValue(5).setMaxValue(40)),
  new SlashCommandBuilder().setName("market").setDescription("ดูภาพรวมว่าตลาดค่าเงินกำลังเป็นอย่างไร"),
  new SlashCommandBuilder().setName("convert").setDescription("คำนวณแลกเงินระหว่างสองสกุล พร้อมดูแนวโน้มราคา")
    .addNumberOption(o => o.setName("amount").setDescription("จำนวนเงิน").setRequired(true))
    .addStringOption(o => o.setName("from").setDescription("สกุลเงินต้นทาง").setRequired(true))
    .addStringOption(o => o.setName("to").setDescription("สกุลเงินปลายทาง").setRequired(true)),
  new SlashCommandBuilder().setName("createcurrency").setDescription("ขอเปิดสกุลเงินใหม่ แล้วรอรับสัญญาทางข้อความส่วนตัว")
    .addStringOption(o => o.setName("code").setDescription("รหัสสกุลเงิน 3 ตัวอักษร เช่น XYZ").setRequired(true).setMinLength(3).setMaxLength(3))
    .addStringOption(o => o.setName("name").setDescription("ชื่อสกุลเงิน").setRequired(true).setMaxLength(40))
    .addStringOption(o => o.setName("country").setDescription("ประเทศ").setRequired(true).setMaxLength(40))
    .addNumberOption(usdOpt),
  new SlashCommandBuilder().setName("mycurrency").setDescription("ดูข้อมูลสกุลเงิน เหตุการณ์ และสถานะสัญญาของตัวเอง").addStringOption(multiOpt(false, "สกุลเงินที่จะดู หลายสกุลได้ หรือ ALL = สรุปทุกสกุลของท่าน")),
  new SlashCommandBuilder().setName("events").setDescription("ดูเหตุการณ์ล่าสุดที่เจ้าของสกุลเงินกดยอมรับแล้ว").addStringOption(multiOpt(false, "กรองตามสกุลเงิน หลายสกุลได้ (เว้นว่าง = ทั้งหมด)"))
    .addStringOption(o => o.setName("status").setDescription("สถานะเหตุการณ์ (ค่าเริ่มต้น ที่ยอมรับแล้ว)").addChoices({ name: "ยอมรับแล้ว", value: "accepted" }, { name: "ปฏิเสธ", value: "declined" }, { name: "สิ้นสุดระยะเวลา", value: "expired" }, { name: "รอตอบรับ", value: "pending" }, { name: "ทั้งหมด", value: "all" })),
  new SlashCommandBuilder().setName("situation").setDescription("ส่งข่าวหรือเล่าเหตุการณ์ที่เกิดขึ้น เพื่อให้ระบบนำไปวิเคราะห์")
    .addStringOption(o => o.setName("text").setDescription("ข้อความสถานการณ์หรือประกาศ").setRequired(true).setMaxLength(1500)),
  new SlashCommandBuilder().setName("notify").setDescription("เลือกว่าจะรับข้อความแจ้งเตือนส่วนตัวหรือไม่")
    .addBooleanOption(o => o.setName("on").setDescription("เปิดการแจ้งเตือน").setRequired(true)),
  new SlashCommandBuilder().setName("audit").setDescription("ดูประวัติว่าอัตราแลกเปลี่ยนเปลี่ยนไปเมื่อไร และเพราะอะไร")
    .addSubcommand(s => s.setName("code").setDescription("ประวัติการเปลี่ยนแปลงของสกุลเงิน").addStringOption(codeOpt))
    .addSubcommand(s => s.setName("why").setDescription("ดูเหตุผล ที่มา และวิธีคำนวณการเปลี่ยนแปลงของสกุลเงินในรอบที่ระบุ").addStringOption(codeOpt).addIntegerOption(o => o.setName("id").setDescription("เลขรอบ (เว้นว่าง = รอบล่าสุดที่มีการเปลี่ยนแปลง)")))
    .addSubcommand(s => s.setName("run").setDescription("สรุปรอบการวิเคราะห์ (ผู้ดูแลระบบ)").addIntegerOption(o => o.setName("id").setDescription("เลขรอบ (เว้นว่าง = ล่าสุด)")))
    .addSubcommand(s => s.setName("rollback").setDescription("ย้อนกลับผลของรอบการวิเคราะห์ (ผู้ดูแลระบบ)").addIntegerOption(o => o.setName("id").setDescription("เลขรอบ").setRequired(true)))
    .addSubcommand(s => s.setName("deleterun").setDescription("ลบผลและบันทึกของรอบเฉพาะรอบ เช่นรอบทดสอบ (ผู้ดูแลระบบ)").addIntegerOption(o => o.setName("id").setDescription("เลขรอบ").setRequired(true))
      .addBooleanOption(o => o.setName("reprocess").setDescription("คืนข้อความและปฏิกิริยาของรอบนั้นเข้าคิวเพื่อวิเคราะห์ใหม่"))),
  new SlashCommandBuilder().setName("analyze").setDescription("สั่งวิเคราะห์และปรับอัตราแลกเปลี่ยนทันที (ผู้ดูแลระบบ)").setDefaultMemberPermissions(ADMIN),
  new SlashCommandBuilder().setName("setrate").setDescription("กำหนดอัตราแลกเปลี่ยนโดยตรง (ผู้ดูแลระบบ)").setDefaultMemberPermissions(ADMIN)
    .addStringOption(multiOpt(true, "สกุลเงินที่จะปรับ หลายสกุลได้ เช่น THB,JPY หรือ ALL (ALL -THB = ยกเว้น)"))
    .addNumberOption(o => o.setName("usd").setDescription("อัตราใหม่ต่อ 1 หน่วยเป็นดอลลาร์ (0 = สูญเสียมูลค่า) ใช้กับสกุลเดียว").setMinValue(0).setMaxValue(10000))
    .addNumberOption(o => o.setName("percent").setDescription("หรือปรับเป็นร้อยละ เช่น -10 หรือ 5 (ใช้กับหลายสกุลได้)").setMinValue(-100).setMaxValue(1000))
    .addBooleanOption(o => o.setName("lock").setDescription("ล็อกอัตราไม่ให้ระบบวิเคราะห์ปรับเปลี่ยน"))
    .addStringOption(o => o.setName("reason").setDescription("เหตุผลที่บันทึกในประวัติ").setMaxLength(100))
    .addBooleanOption(o => o.setName("confirm").setDescription("ยืนยันเมื่อปรับมากกว่า 5 สกุลเงิน")),
  new SlashCommandBuilder().setName("delcurrency").setDescription("ยกเลิกสกุลเงิน (ผู้ดูแลระบบ)").setDefaultMemberPermissions(ADMIN).addStringOption(codeOpt),
  new SlashCommandBuilder().setName("addreal").setDescription("เพิ่มสกุลเงินจริงจาก Frankfurter (ผู้ดูแลระบบ)").setDefaultMemberPermissions(ADMIN).addStringOption(codeOpt),
  new SlashCommandBuilder().setName("rep").setDescription("เพิ่ม ถอน หรือดูผู้แทนของประเทศ (เจ้าของสกุลเงินจัดการประเทศของตนได้)")
    .addSubcommand(s => s.setName("add").setDescription("ยืนยันผู้ใช้เป็นผู้แทนของสกุลเงินของท่าน")
      .addUserOption(o => o.setName("user").setDescription("ผู้แทน").setRequired(true)).addStringOption(codeOpt)
      .addStringOption(o => o.setName("role").setDescription("บทบาท").addChoices({ name: "เจ้าหน้าที่รัฐ (น้ำหนัก 2)", value: "official" }, { name: "ผู้แทน (น้ำหนัก 1)", value: "rep" })))
    .addSubcommand(s => s.setName("remove").setDescription("ถอนสถานะผู้แทน").addUserOption(o => o.setName("user").setDescription("ผู้แทน").setRequired(true)).addStringOption(codeOpt))
    .addSubcommand(s => s.setName("list").setDescription("แสดงรายชื่อผู้แทน").addStringOption(o => o.setName("code").setDescription("รหัสสกุลเงิน (เว้นว่าง = ทั้งหมด)"))),
  new SlashCommandBuilder().setName("contract").setDescription("จัดการสัญญารับรองอัตราแลกเปลี่ยน (ผู้ดูแลระบบ)").setDefaultMemberPermissions(ADMIN)
    .addSubcommand(s => s.setName("pending").setDescription("แสดงสัญญาที่รอการยอมรับ"))
    .addSubcommand(s => s.setName("resend").setDescription("ส่งสัญญาให้เจ้าของสกุลเงินอีกครั้ง").addStringOption(codeOpt))
    .addSubcommand(s => s.setName("cancel").setDescription("ยกเลิกสัญญาที่ยังรอการยอมรับตามรหัสสกุลเงิน").addStringOption(codeOpt))
    .addSubcommand(s => s.setName("sendall").setDescription("ส่งสัญญาฉบับปัจจุบันให้เจ้าของสกุลเงินที่ยังไม่ได้ยอมรับ")),
  new SlashCommandBuilder().setName("announce").setDescription("กำหนดช่องประกาศรวมแบบเดิม (ผู้ดูแลระบบ) · แนะนำให้ใช้ /autochannel แยกตามหัวข้อ").setDefaultMemberPermissions(ADMIN)
    .addChannelOption(o => o.setName("channel").setDescription("ช่องประกาศ (เว้นว่าง = ยกเลิก)").addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)),
  events.command,
  new SlashCommandBuilder().setName("watch").setDescription("กำหนดห้องที่ระบบใช้เป็นแหล่งข้อมูล (ผู้ดูแลระบบ)").setDefaultMemberPermissions(ADMIN)
    .addSubcommand(s => s.setName("add").setDescription("กำหนดให้ระบบอ่านห้องหรือหมวดหมู่นี้").addChannelOption(chOpt))
    .addSubcommand(s => s.setName("ignore").setDescription("ยกเว้นห้องหรือหมวดหมู่นี้ (มีผลเหนือการอ่านทั้งหมวด)").addChannelOption(chOpt))
    .addSubcommand(s => s.setName("remove").setDescription("นำออกจากรายการ").addChannelOption(chOpt))
    .addSubcommand(s => s.setName("list").setDescription("แสดงรายการทั้งหมด")),
  serverAccess.command,
  ...feed.commands, ...extras.commands, new SlashCommandBuilder().setName("dbusage").setDescription("ดูการใช้โควตา D1 วันนี้และคำสั่งที่กินโควตามากที่สุด (ผู้ดูแลระบบ)").setDefaultMemberPermissions(ADMIN),
  ...attack.commands, ...region.commands, ...economy.commands, ...treasury.commands, ...perms.commands, ...anitime.commands, ...ra.commands, ...aimodels.commands, ...recheck.commands, ...contractMod.commands, ...trade.commands, ...webacct.commands, ...coop.commands, ...unionCooperation.commands, ...diplomaticRp.commands, ...pressure.commands, ...worldbank.commands, ...logger.commands, ...gold.commands, ...union.commands, ...admin.commands, ...roles.commands,
  ...minerals.commands, ...rest.commands, ...featc.commands, ...commerce.commands, ...bw.commands, ...training.commands, ...countryForums.commands, ...ani.commands, ...agent.commands,
];
const COMMANDS_WITH_VISIBILITY = applyCommandVisibility(commands, ADMIN);

// รายการตัวจัดการต้องตรงกับลำดับ dispatch ด้านล่างเสมอ เพื่อให้ตรวจเส้นทางคำสั่งได้จากจุดเดียว
const COMMAND_HANDLERS = [events, feed, logger, extras, trade, webacct, coop, unionCooperation, diplomaticRp, pressure, worldbank, multi, gold, union, admin, roles, attack, region, contractMod, economy, treasury, perms, anitime, ra, aimodels, recheck, featc, commerce, bw, training, countryForums, ani, agent, minerals, rest];
const DIRECT_COMMAND_ROUTES = new Set([
  "help", "helpadmin", "market", "convert", "createcurrency", "situation", "notify", "audit",
  "analyze", "delcurrency", "addreal", "rep", "contract", "announce", "watch", "dbusage",
]);
const routedCommandNames = new Set(DIRECT_COMMAND_ROUTES);
// multi.handle() รองรับเส้นทางหลายสกุล/หลายเหตุการณ์ของคำสั่งหลักเหล่านี้
for (const name of ["rate", "events", "mycurrency", "setrate", "event"]) routedCommandNames.add(name);
for (const mod of [...COMMAND_HANDLERS, serverAccess]) {
  const exported = [ ...(Array.isArray(mod.commands) ? mod.commands : []), ...(mod.command ? [mod.command] : []) ];
  for (const command of exported) {
    const name = command?.name || command?.toJSON?.().name;
    if (name) routedCommandNames.add(name);
  }
}
const commandNames = commands.map(command => command?.name || command?.toJSON?.().name).filter(Boolean);
const unroutedCommands = findUnroutedCommands(commandNames, routedCommandNames);
if (unroutedCommands.length) {
  console.error(`[route-audit] คำสั่งไม่มีตัวจัดการ: ${unroutedCommands.map(name => "/" + name).join(", ")}`);
} else {
  console.log(`[route-audit] ตรวจเส้นทางคำสั่งแล้ว ${new Set(commandNames).size} คำสั่ง · ไม่พบคำสั่งที่ขาดตัวจัดการ`);
}
const commandDefinitions = new Map(commands.map(command => {
  const definition = command?.toJSON?.() || command;
  return [definition.name, definition];
}));
ani.setCommandReference([...commandDefinitions.values()].filter(definition => !ADMIN_ONLY_COMMANDS.includes(definition.name)));

const ADMIN_CMDS = new Set(ADMIN_ONLY_COMMANDS);
const ownerCurrencyLimitForRuntime = kind => effectiveOwnerCurrencyLimit(kind, E.UNION_MAX);
const EPH = new Set(["rest", "rpforum", "treasury", "permcheck", "anijintime", "serveradmin", "recheck", "aimodels", "reanalyze", "economy", "terms", "dealterms", "commerce", "region", "dbusage", "attack", "roles", "learn", "reconcile", "resetall", "goldadmin", "resetrate", "test", "alert", "editcurrency", "transfer", "watch", "createcurrency", "help", "helpadmin", "notify", "announce", "autochannel", "event", "situation", "rep", "contract", "watchlist", "dispute", "export", "whatif", "trade", "tradeadmin", "web", "coop", "union-offer", "diplomatic-communique", "state-visit", "pressure", "logs", "บัญชี", "bubblecheck", "agent", "ผู้ช่วย"]);
let lastRun = 0;

async function sendContract(uid, code, payload) {
  code = normalizeCurrencyCode(code);
  if (await rest.isCurrencyFrozen(code)) return { id: null, sent: false, msg: { content: `สกุลเงิน ${code} ถูกแช่แข็งอยู่ จึงสร้างหรือแก้ไขสัญญาระหว่างพักไม่ได้` } };
  let ct;
  const payloadText = payload ? JSON.stringify(payload) : null;
  const kind = payload?.kind === "union" ? "union" : "rp";
  if (payload) {
    // ปลดคำขอหมดอายุของเจ้าของก่อนจองใหม่; ดัชนี UNIQUE ใน D1 เป็นตัวตัดสิน
    // ไม่ใช้ SELECT ก่อน INSERT เป็นกลไกป้องกันหลัก เพราะคำขอสองชุดอาจผ่าน SELECT พร้อมกันได้
    await q(`update contracts set status='expired'
      where user_id=? and status='pending' and payload is not null
        and expires_at is not null and expires_at<=datetime('now')
        and not exists (select 1 from currencies c
          where upper(c.code)=upper(contracts.code) and c.owner_id=contracts.user_id)`, [uid]);

    if (kind === "rp") {
      const [mine] = await q("select code from currencies where owner_id=? and coalesce(kind,'rp')='rp' limit 1", [uid]);
      if (mine) return { id: null, sent: false, msg: { content: `ท่านมีสกุลเงินประเทศ ${mine.code} อยู่แล้ว (หนึ่งบัญชีต่อหนึ่งสกุลเงินประเทศ)` } };
    } else {
      const [owned] = await q("select count(*) as n from currencies where owner_id=? and kind='union'", [uid]);
      const unionMax = ownerCurrencyLimitForRuntime("union");
      if (Number(owned?.n || 0) >= unionMax) return { id: null, sent: false, msg: { content: `ท่านสร้างสกุลเงินรวมครบ ${unionMax} สกุลแล้ว` } };
    }

    // อ่านสถานะปัจจุบันเพื่อจัดการคำขอเดิมก่อนสร้างใหม่; unique indexes/triggers
    // ด้านล่างยังเป็นตัวตัดสินสุดท้ายสำหรับกรณีที่มีคำขอชนกันหลัง preflight
    const [byCode, byPendingCode, byPendingOwner] = await qBatch([
      { sql: "select code,name,country,owner_id,kind from currencies where upper(code)=? limit 1", params: [code] },
      { sql: `select id,user_id,code,payload from contracts where upper(code)=? and status='pending'
        and payload is not null and (expires_at is null or expires_at>datetime('now')) order by id desc limit 1`, params: [code] },
      { sql: `select id,user_id,code,payload from contracts where user_id=? and status='pending'
        and payload is not null and (expires_at is null or expires_at>datetime('now')) order by id desc limit 1`, params: [uid] },
    ]);
    const registered = byCode?.[0] || null;
    if (registered) {
      if (isSameCurrencyRegistration(registered, uid, kind, payload)) {
        return { id: null, sent: false, msg: { content: `สกุลเงิน ${code} ของท่านเปิดใช้งานอยู่แล้ว ระบบไม่สร้างทะเบียนหรือคำขอซ้ำ` } };
      }
      return { id: null, sent: false, msg: { content: currencyCodeConflictText(code, registered) } };
    }
    const pendingCode = byPendingCode?.[0] || null;
    const pendingOwner = byPendingOwner?.[0] || null;
    if (pendingCode && String(pendingCode.user_id) === String(uid)
        && String(pendingCode.code).toUpperCase() === code
        && pendingCode.payload === payloadText) {
      // การกดซ้ำ/DM ล้มเหลวไม่ควรสร้าง contract แถวใหม่ ส่งสัญญาเดิมซ้ำแทน
      const msgs = contractMod.contractMessages(pendingCode.id, payload, code);
      const sent = await contractMod.sendMessages(uid, msgs);
      return { id: pendingCode.id, sent, msg: { content: `พบคำขอ ${code} เดิม (คำขอที่ ${pendingCode.id}) ระบบส่งสัญญาฉบับเดิมซ้ำโดยไม่สร้างรายการใหม่`, embeds: msgs[0]?.embeds } };
    }
    if (pendingCode) {
      return { id: null, sent: false, msg: { content: `รหัส ${code} ถูกจองโดยคำขอที่ ${pendingCode.id} ซึ่งยังรอการยอมรับ กรุณาใช้รหัสอื่น` } };
    }
    if (pendingOwner) {
      if (String(pendingOwner.code).toUpperCase() === code && pendingOwner.payload === payloadText) {
        const msgs = contractMod.contractMessages(pendingOwner.id, payload, code);
        const sent = await contractMod.sendMessages(uid, msgs);
        return { id: pendingOwner.id, sent, msg: { content: `พบคำขอ ${code} เดิม (คำขอที่ ${pendingOwner.id}) ระบบส่งสัญญาฉบับเดิมซ้ำโดยไม่สร้างรายการใหม่`, embeds: msgs[0]?.embeds } };
      }
      return { id: null, sent: false, msg: { content: `ท่านมีคำขอเปิดสกุลเงิน ${pendingOwner.code} ที่ยังรอการยอมรับอยู่ กรุณาดำเนินการคำขอเดิมก่อน` } };
    }
  }

  try {
    [ct] = await q("insert into contracts (user_id,code,version,status,payload,expires_at,signed_at,created_at) values (?,?,?,?,?,?,NULL,datetime('now')) returning id",
      [uid, code, CONTRACT_VERSION, "pending", payloadText, payload ? sqlTime(Date.now() + CONTRACT_HOURS * 3600e3) : null]);
  } catch (error) {
    const traceId = crypto.randomUUID().slice(0, 8);
    console.error(`[contract:${traceId}] create contract failed code=${code} user=${uid} error=${error?.code || "UNKNOWN"} outcomeUnknown=${!!error?.outcomeUnknown}:`, error?.stack || error);
    if (payload) {
      // อ่านสถานะจริงหลัง INSERT ล้มเหลว/timeout เพื่อแยกชนรหัสออกจากคำขอเจ้าของซ้อนกัน
      const [byCode, byOwnerRp, byPendingCode, byPendingOwner] = await qBatch([
        { sql: "select code,name,country,owner_id,kind from currencies where upper(code)=? limit 1", params: [code] },
        { sql: "select code from currencies where owner_id=? and coalesce(kind,'rp')='rp' limit 1", params: [uid] },
        { sql: `select id,user_id,code,payload from contracts where upper(code)=? and status='pending'
          and payload is not null and (expires_at is null or expires_at>datetime('now')) order by id limit 1`, params: [code] },
        { sql: `select id,user_id,code,payload from contracts where user_id=? and status='pending'
          and payload is not null and (expires_at is null or expires_at>datetime('now')) order by id desc limit 1`, params: [uid] },
      ]);
      const state = classifyCurrencyRegistrationState({
        codeRow: byCode[0] || null,
        ownerRpRow: byOwnerRp[0] || null,
        pendingCodeRow: byPendingCode[0] || null,
        pendingOwnerRow: byPendingOwner[0] || null,
        userId: uid, code, kind, payloadText,
      });
      if (state === "resume_same_request") {
        return { id: byPendingOwner[0].id, sent: false, msg: { content: `พบคำขอ ${code} เดิมอยู่แล้ว (คำขอที่ ${byPendingOwner[0].id}) ระบบไม่สร้างคำขอหรือส่งสัญญาซ้ำ กรุณาตรวจสอบ DM หรือใช้ /terms เพื่อเปิดคำขอเดิม` } };
      } else if (state === "already_registered_same") {
        return { id: null, sent: false, msg: { content: `สกุลเงิน ${code} ของท่านเปิดใช้งานอยู่แล้ว ไม่สร้างคำขอหรือทะเบียนซ้ำ` } };
      } else {
        const pending = byPendingOwner[0];
        const message = state === "owner_has_rp_currency"
          ? `ท่านมีสกุลเงินประเทศ ${byOwnerRp[0]?.code} อยู่แล้ว ไม่สามารถเปิด ${code} เพิ่มได้`
          : state === "owner_has_pending_request"
            ? `ท่านมีคำขอเปิดสกุลเงิน ${pending?.code || "เดิม"} ที่ยังรอการยอมรับอยู่ กรุณาดำเนินการคำขอเดิมก่อน`
            : state === "code_registered"
              ? currencyCodeConflictText(code, byCode[0])
              : state === "code_reserved"
                ? `รหัส ${code} ถูกจองโดยคำขออื่น${byPendingCode[0]?.id ? ` (คำขอที่ ${byPendingCode[0].id})` : ""} กรุณาใช้รหัสอื่น`
                : null;
        if (message) return { id: null, sent: false, msg: { content: message } };
        // D1 อาจตอบ timeout หลัง commit หรือเกิด UNIQUE ที่ไม่ใช่ owner/code;
        // ห้ามสร้างรายการซ้ำหรือเดาสาเหตุ ให้ผู้ดูแลมี trace id และคงคำขอเดิมไว้
        if (error?.outcomeUnknown) {
          const [samePending] = await q("select id,user_id,code,payload from contracts where user_id=? and code=? and status='pending' and payload=? order by id desc limit 1", [uid, code, payloadText]);
          if (samePending) ct = samePending;
          else throw error;
        } else throw error;
      }
    } else throw error;
  }
  if (!ct?.id) throw new Error(`D1 did not return the new contract id for ${code}`);
  const msgs = contractMod.contractMessages(ct.id, payload, code);
  const sent = await contractMod.sendMessages(uid, msgs);
  return { id: ct.id, sent, msg: { content: `ระบบส่งข้อความส่วนตัวถึงท่านไม่ได้ กรุณาเปิดรับ DM จากสมาชิกเซิร์ฟเวอร์ แล้วใช้ /terms เพื่ออ่านสัญญาและยอมรับ`, embeds: msgs[0].embeds } };
}

async function onCommand(i) {
  const n = ["agent", "ผู้ช่วย"].includes(i.commandName) ? "agent" : i.commandName;
  const sub = i.options.getSubcommand(false);
  if (n === "trade" && ["buy", "sell"].includes(sub)) {
    const code = i.options.getString("code")?.trim().toUpperCase();
    if (code && await rest.isCurrencyFrozen(code)) {
      const payload = { content: `สกุลเงิน ${code} ถูกแช่แข็งอยู่ จึงซื้อขายไม่ได้จนกว่าจะสิ้นสุดการพัก`, ephemeral: true };
      return i.deferred || i.replied ? i.editReply(payload) : i.reply(payload);
    }
  }
  if ((ADMIN_CMDS.has(n) || (n === "audit" && !["code", "why"].includes(sub))) && !hasAdmin(i)) return i.editReply({ content: "คำสั่งนี้สงวนสิทธิ์สำหรับผู้ดูแลระบบ" });
  // InteractionCreate จะ defer ก่อนตรวจนโยบาย/เรียก D1 เพื่อให้ Discord รับคำสั่งภายใน deadline
  if (!i.deferred && !i.replied) await i.deferReply(EPH.has(n) || (n === "union-agreement" && ["list", "cancel", "cancel-offer"].includes(sub)) || (n === "union" && union.isEph(i)) ? eph : {});
  let responseIssued = false;
  let lastReplyPromise = null;
  const say = c => {
    responseIssued = true;
    const payload = typeof c === "string" ? { content: c.slice(0, 1990) } : { content: null, ...c };
    // Discord.js ต้องการ components เป็นอาร์เรย์เสมอ; แปลง ActionRowBuilder เดี่ยวให้เป็นอาร์เรย์
    // และทิ้งค่า components ที่ผิดรูปแบบเพื่อไม่ให้คำสั่งล้มด้วย .map is not a function
    if (payload.components != null && !Array.isArray(payload.components)) {
      const candidate = payload.components;
      payload.components = Array.isArray(candidate?.components) ? [candidate] : [];
    }
    // อนุญาตเฉพาะ role mention ที่ระบุเป็นรายยศและมีอยู่จริงในเซิร์ฟเวอร์
    // parse: [] ยังคงปิด @everyone, @here และการแท็กผู้ใช้แบบกว้างไว้
    const roleIds = [...new Set([...String(payload.content || "").matchAll(/<@&(\d{17,20})>/g)]
      .map(match => match[1])
      .filter(id => id !== i.guild?.id && Boolean(i.guild?.roles?.cache?.has(id))))];
    payload.allowedMentions = { parse: [], roles: roleIds, repliedUser: false };

    // Discord จำกัดทั้งจำนวน Embed และจำนวนตัวอักษรรวมต่อข้อความ; รายงานคลัง
    // มีหลายส่วนและอาจเกิน payload limit หากยัดทั้งหมดลง editReply ครั้งเดียว
    // จึงส่ง Embed แรกเป็นคำตอบหลัก แล้วทยอยส่งส่วนที่เหลือเป็น follow-up ทีละ Embed
    const embedPages = splitDiscordEmbeds(payload.embeds, 1);
    if (embedPages.length > 1) {
      const firstPayload = { ...payload, embeds: embedPages[0] };
      lastReplyPromise = (async () => {
        const first = await i.editReply(firstPayload);
        for (const page of embedPages.slice(1)) {
          const followPayload = { embeds: page, allowedMentions: payload.allowedMentions };
          if (i.ephemeral) followPayload.flags = MessageFlags.Ephemeral;
          await i.followUp(followPayload);
        }
        return first;
      })();
    } else {
      lastReplyPromise = i.editReply(payload);
    }
    return lastReplyPromise;
  };
  try {
    const definition = commandDefinitions.get(n);
    if (!definition) return await say(`ไม่พบคำสั่ง /${n} ในรายการของบอทรุ่นนี้ จึงยังไม่ได้ดำเนินการ (CMD_NOT_REGISTERED) กรุณาแจ้งผู้ดูแลให้ซิงก์คำสั่งใหม่`);
    const group = i.options.getSubcommandGroup(false);
    if (!isRegisteredSubcommand(definition, { group, subcommand: sub })) {
      const path = [n, group, sub].filter(Boolean).join(" ");
      return await say(`ไม่พบคำสั่งย่อย /${path} ในรุ่นปัจจุบัน คำสั่งนี้ยังไม่ได้ดำเนินการ (CMD_SUBCOMMAND_NOT_REGISTERED) กรุณาแจ้งผู้ดูแลให้ซิงก์คำสั่งกับ Discord ใหม่`);
    }
    // การอบรมทุกหลักสูตรเป็นทางเลือก ไม่ใช้ล็อกคำสั่งหรือการเล่น
    if (n === "serveradmin") {
      const result = await serverAccess.handle(i, say, CMD_JSON);
      const outcome = commandHandlerOutcome(result, responseIssued);
      if (outcome === "unhandled" || outcome === "missing-response") {
        console.error(`[cmd-route] /${n} ไม่มีผลตอบกลับจาก serverAccess (result=${String(result)})`);
        return await say(`ระบบรับคำสั่ง /${n} แล้ว แต่ตัวจัดการยังไม่ได้ส่งผลลัพธ์กลับ (CMD_HANDLER_NO_REPLY) กรุณาแจ้งผู้ดูแลระบบ`);
      }
      if (lastReplyPromise) await lastReplyPromise;
      return;
    }
    const deps = { sendContract, noteMember, flush, rateEmbed, createOffer: events.createOffer,
      resendPendingEvents: events.resendPendingOwnerOffers, resendPendingCoop: coop.resendPendingOwnerOffers };
    // บล็อกเจ้าของสกุลเงินที่ยังไม่ยอมรับสัญญาฉบับปัจจุบัน (คำสั่งปฏิสัมพันธ์/แก้ไขข้อมูล) และผู้ที่ยังไม่เลือกภูมิภาค (ปฏิบัติการ/ความร่วมมือ/เทรด/สหภาพ)
    const coopMaintenance = (n === "coop" && ["list", "cancel"].includes(sub))
      || (n === "union-agreement" && ["list", "cancel", "cancel-offer"].includes(sub)); // ดู/ยกเลิกสัญญาเดิมได้ แม้โปรไฟล์หรือสัญญาจะไม่พร้อม
    if (contractMod.GATED.has(n) && !coopMaintenance && !hasAdmin(i) && !(await contractMod.isSigned(i.user.id))) {
      const [own] = await q("select code from currencies where owner_id=? and coalesce(kind,'rp')='rp' limit 1", [i.user.id]);
      if (own) return say(contractMod.gateText);
    }
    // v5.0: คำสั่งใหม่ภายใต้สัญญาฉบับ 5.0 ใช้ได้เฉพาะผู้ยอมรับ /dealterms แล้ว (คำสั่งเดิมไม่กระทบ)
    if (featc.GATED.has(n) && !hasAdmin(i) && !(await featc.isFeatSigned(i.user.id))) return say(featc.gateText);
    // v5.0.6: /union create (และคำสั่งอ่านอย่างเดียว) ต้องใช้ได้ก่อนมีภูมิภาค/ข้อมูลเศรษฐกิจ ไม่เช่นนั้นผู้ใช้สร้างสกุลเงินรวมไม่ได้
    const unionOpen = n === "union" && (group === "treasury" || ["create", "info", "list", "settings", "votes", "cohesion"].includes(sub));
    if (REGION.on && ["attack", "coop", "trade", "union", "union-cooperation", "union-offer"].includes(n) && sub !== "toggle" && !unionOpen && !coopMaintenance && !hasAdmin(i)) {
      const miss = await region.missingRegion(i.user.id);
      if (miss) return say(region.blockText(miss));
    }
    if (["attack", "coop", "trade", "union", "union-cooperation", "union-offer"].includes(n) && sub !== "toggle" && !unionOpen && !coopMaintenance && !hasAdmin(i)) {
      const miss = await economy.missingProfile(i.user.id);                      // ต้องแจกแจงข้อมูลประเทศ (ประชากร GDP ฯลฯ) ก่อนใช้ระบบปฏิสัมพันธ์
      if (miss) return say(economy.profileBlockText(miss));
    }
    if (n === "dbusage") {
      const r = d1Report(), pc = (v, l) => `${v.toLocaleString("en-US")} / ${l.toLocaleString("en-US")} (${(v / l * 100).toFixed(1)}%)`;
      return say({ embeds: [new EmbedBuilder().setColor(r.lite ? COL.gold : COL.blue).setTitle("การใช้โควตา Cloudflare D1 วันนี้ (UTC)")
        .setDescription(`เขียน: **${pc(r.writes, r.limitW)}**\nอ่าน: **${pc(r.reads, r.limitR)}**\nคำสั่ง D1: ${r.queries.toLocaleString("en-US")} · ผิดพลาด ${r.errors}\nโหมดประหยัดโควตา: **${r.lite ? "เปิด (ข้ามงานที่ไม่จำเป็นเป็นช่วงๆ)" : "ปิด"}**${r.limited ? "\nD1 แจ้งว่าโควตาเต็มแล้ว" : ""}\n\nตัวเลขนับตั้งแต่บอทเริ่มทำงานรอบนี้ (รีเซ็ตเมื่อเปลี่ยนวัน UTC) ดูยอดจริงของวันได้ที่ Cloudflare Dashboard`)
        .addFields({ name: "คำสั่งที่กินโควตามากที่สุด", value: ("```\n" + (r.top.map(t => `${String(t.k).slice(0, 38).padEnd(38)} x${t.n} r${t.r} w${t.w}`).join("\n") || "-") + "\n```").slice(0, 1000) })
        .setFooter(foot())] });
    }
    for (const m of COMMAND_HANDLERS) {
      const result = await m.handle(i, say, deps);
      const outcome = commandHandlerOutcome(result, responseIssued);
      const registryMutation = n === "coop" ? ["propose", "cancel"].includes(sub)
        : ["union-offer", "union-cooperation"].includes(n) ? true
        : n === "union" ? (group === "member" ? ["add", "edit", "remove"].includes(sub) : ["create", "settings", "leave", "propose"].includes(sub))
        : n === "editcurrency";
      if (outcome !== "unhandled" && registryMutation) {
        registries.syncAll().catch(e => console.error("registry refresh:", e.message));
      }
      if (outcome === "unhandled") continue;
      if (outcome === "missing-response") {
        console.error(`[cmd-route] /${n}${sub ? " " + sub : ""} ถูกส่งให้ตัวจัดการแล้ว แต่ไม่มีการส่งคำตอบ`);
        await say(`ระบบรับคำสั่ง /${[n, group, sub].filter(Boolean).join(" ")} แล้ว แต่ตัวจัดการไม่ได้ส่งผลลัพธ์กลับ (CMD_HANDLER_NO_REPLY) คำสั่งอาจยังไม่สมบูรณ์ กรุณาแจ้งผู้ดูแลระบบ`);
      } else if (lastReplyPromise) {
        // รอให้คำตอบจากโมดูลส่งสำเร็จก่อนออกจาก onCommand ป้องกัน fallback แข่งกับ editReply
        await lastReplyPromise;
      }
      return;
    }
    if (n === "help") {
      return say({ embeds: [buildHelpEmbed(false)] });
    }
    if (n === "helpadmin") {
      return say({ embeds: [buildHelpEmbed(true)] });
    }
    if (n === "rate") {
      const [c] = await q("select * from currencies where code=?", [i.options.getString("code").toUpperCase()]);
      return c ? say({ embeds: [await rateEmbed(c)] }) : say("ไม่พบสกุลเงินที่ระบุในระบบ");
    }
    if (n === "market") {
      const rs = await q("select c.code,c.name,c.rate,(select h.rate from rate_history h where h.code=c.code order by h.id desc limit 1 offset 1) as prev from currencies c where c.code!='USD' and coalesce(c.kind,'rp')!='gold'");
      if (!rs.length) return say("ยังไม่มีสกุลเงินในตลาด");
      const ms = rs.map(r => ({ ...r, p: r.prev ? pct(r.rate, r.prev) : 0 })).sort((a, b) => b.p - a.p);
      const top = [...ms.slice(0, 6), ...ms.slice(-6)].filter((x, k, arr) => arr.findIndex(y => y.code === x.code) === k);
      const line = x => `${x.code} ${fmt(x.rate)} USD (${dir(x.p)} ${sgn(x.p)})`;
      const e = new EmbedBuilder().setColor(COL.blue).setTitle("ภาวะตลาดสกุลเงิน AWB")
        .setDescription(`จำนวนสกุลเงินในระบบ ${rs.length} สกุล (สูญเสียมูลค่าทั้งหมด ${rs.filter(r => !(r.rate > 0)).length} สกุล)`)
        .addFields(
          { name: "สกุลเงินที่แข็งค่าสูงสุด", value: ms.slice(0, 5).filter(x => x.p > 0).map(line).join("\n") || "-" },
          { name: "สกุลเงินที่อ่อนค่าสูงสุด", value: ms.slice(-5).reverse().filter(x => x.p < 0).map(line).join("\n") || "-" },
          { name: "สกุลเงินที่มีมูลค่าสูงสุด", value: [...rs].sort((a, b) => b.rate - a.rate).slice(0, 5).map(x => `${x.code} ${fmt(x.rate)} USD`).join("\n") })
        .setImage(barURL(top.map(x => x.code), top.map(x => +x.p.toFixed(2)))).setFooter(foot()).setTimestamp();
      if (E.SITE_URL) e.setURL(E.SITE_URL);
      return say({ embeds: [e] });
    }
    if (n === "convert") {
      const amt = i.options.getNumber("amount");
      const [a] = await q("select * from currencies where code=?", [i.options.getString("from").toUpperCase()]);
      const [b] = await q("select * from currencies where code=?", [i.options.getString("to").toUpperCase()]);
      if (!a || !b) return say("ไม่พบสกุลเงินที่ระบุ (สกุลเงินจริงต้องให้ผู้ดูแลระบบเพิ่มด้วยคำสั่ง /addreal ก่อน)");
      if (!(b.rate > 0)) return say(`สกุลเงิน ${b.code} สูญเสียมูลค่าทั้งหมด ไม่สามารถแปลงเป็นสกุลเงินนี้ได้`);
      const r = a.rate / b.rate, pts = await pairPts(a, b), first = pts.find(v => v > 0), tr = first ? pct(pts.at(-1), first) : 0;
      return say({ embeds: [new EmbedBuilder().setColor(tr >= 0 ? COL.up : COL.down).setTitle(`ผลการแปลงสกุลเงิน · ${a.code} เป็น ${b.code}`)
        .setDescription(`## ${fmt(amt)} ${a.code} = ${fmt(amt * r)} ${b.code}`)
        .addFields({ name: "อัตราแลกเปลี่ยนที่ใช้อ้างอิง", value: `1 ${a.code} เท่ากับ ${fmt(r)} ${b.code}`, inline: true },
          { name: "อัตราผกผัน", value: r > 0 ? `1 ${b.code} เท่ากับ ${fmt(1 / r)} ${a.code}` : "-", inline: true },
          { name: "แนวโน้ม", value: `${dir(tr)} ${sgn(tr)}`, inline: true })
        .setImage(lineURL(pts, tr >= 0)).setFooter(foot()).setTimestamp()] });
    }
    if (n === "createcurrency") {
      const code = normalizeCurrencyCode(i.options.getString("code")), uid = i.user.id;
      if (!isValidCurrencyCode(code) || ["USD", "XAU"].includes(code)) return say("รหัสสกุลเงินต้องเป็นอักษรภาษาอังกฤษ 3 ตัว และไม่สามารถใช้รหัส USD หรือ XAU ได้");
      const p = { name: i.options.getString("name"), country: i.options.getString("country"), usd: i.options.getNumber("usd") };
      noteMember(i.user, i.member?.displayName);
      const r = await sendContract(uid, code, p);
      return say(r.sent
        ? { embeds: [new EmbedBuilder().setColor(COL.gold).setTitle("จัดส่งสัญญาทางข้อความส่วนตัวแล้ว")
            .setDescription(`กรุณากดยอมรับสัญญาในข้อความส่วนตัวเพื่อเปิดใช้งานสกุลเงิน **${code}** (${p.name})\nอัตราเริ่มต้น 1 ${code} เท่ากับ ${fmt(p.usd)} USD\nกำหนดตอบรับ <t:${Math.floor(Date.now() / 1000) + CONTRACT_HOURS * 3600}:R>`).setFooter(foot())] }
        : r.msg);
    }
    if (n === "mycurrency") {
      const want = i.options.getString("code")?.trim().toUpperCase() || null;
      const [c] = await q("select * from currencies where owner_id=? and (? is null or code=?) order by coalesce(kind,'rp')='union', code", [i.user.id, want, want]);
      if (!c && want) return say(`ท่านไม่ได้เป็นเจ้าของสกุลเงิน ${want}`);
      if (!c) return say("ท่านยังไม่มีสกุลเงิน สามารถยื่นคำขอได้ด้วยคำสั่ง /createcurrency");
      const e = await rateEmbed(c);
      const st = await q("select status,count(*) as n from awb_events where code=? group by status", [c.code]);
      const g = s => st.find(x => x.status === s)?.n || 0;
      const [k] = await q("select id,status,signed_at,version from contracts where user_id=? and code=? order by id desc limit 1", [i.user.id, c.code]);
      e.setTitle(`ข้อมูลสกุลเงินของท่าน · ${c.code} (${c.name})`);
      const more = await q("select code,name,kind from currencies where owner_id=? and code!=?", [i.user.id, c.code]);
      if (more.length) e.addFields({ name: "สกุลเงินอื่นของท่าน", value: more.map(x => `${x.code} · ${x.name}${x.kind === "union" ? " (สกุลเงินรวม ใช้ /union info)" : ""}`).join("\n").slice(0, 900) });
      e.addFields(
        { name: "สถิติเหตุการณ์", value: `ยอมรับ ${g("accepted")} · ปฏิเสธ ${g("declined")} · สิ้นสุดระยะเวลา ${g("expired")} · รอตอบรับ ${g("pending")}` },
        { name: "สถานะสัญญา", value: k?.status === "accepted" ? `ยอมรับแล้วเมื่อ <t:${unix(k.signed_at)}:D> (ฉบับที่ ${k.version})` : k?.status === "pending" ? "รอการยอมรับ (กดปุ่มด้านล่างเพื่อยอมรับ)" : "ยังไม่มีสัญญาที่ได้รับการยอมรับ ผู้ดูแลระบบจะจัดส่งให้ หรือโปรดตรวจสอบข้อความส่วนตัว" });
      if (g("accepted") + g("declined") + g("expired") > 0) e.setThumbnail(statURL(g("accepted"), g("declined"), g("expired")));
      return say(k?.status === "pending" ? { embeds: [e], components: [row(btn(`ct:y:${k.id}`, "ยอมรับสัญญา", ButtonStyle.Success), btn(`ct:n:${k.id}`, "ปฏิเสธ", ButtonStyle.Secondary))] } : { embeds: [e] });
    }
    if (n === "events") {
      const rs = await q("select code,title,impact,decided_at from awb_events where status='accepted' order by id desc limit 8");
      if (!rs.length) return say("ยังไม่มีเหตุการณ์ที่ได้รับการยอมรับ");
      return say({ embeds: [new EmbedBuilder().setColor(COL.blue).setTitle("เหตุการณ์ล่าสุดที่ได้รับการยอมรับ")
        .setDescription(rs.map(r => `${r.code} · ${r.title} (${dir(r.impact)} ${sgn(r.impact)}) <t:${unix(r.decided_at)}:R>`).join("\n"))
        .setImage(barURL(rs.map(r => r.code), rs.map(r => r.impact))).setFooter(foot()).setTimestamp()] });
    }
    if (n === "situation") {
      noteMember(i.user, i.member?.displayName);
      await q("insert into events (channel,author,content,author_id) values ('บันทึกสถานการณ์',?,?,?)",
        [i.member?.displayName || i.user.username, i.options.getString("text").trim().slice(0, 1500), i.user.id]);
      return say("บันทึกข้อมูลสถานการณ์เรียบร้อยแล้ว ระบบจะนำไปประกอบการวิเคราะห์ในรอบถัดไป");
    }
    if (n === "notify") {
      const on = i.options.getBoolean("on");
      await setMeta("dm:" + i.user.id, on ? "1" : "0");
      return say({ embeds: [new EmbedBuilder().setColor(on ? COL.up : COL.gray).setTitle(on ? "เปิดการแจ้งเตือนแล้ว" : "ปิดการแจ้งเตือนแล้ว")
        .setDescription(on ? "ท่านจะได้รับข้อเสนอเหตุการณ์ การแจ้งเตือนก่อนสิ้นสุดระยะเวลาตอบรับ และการแจ้งเมื่ออัตราแลกเปลี่ยนของท่านเปลี่ยนแปลงอย่างมีนัยสำคัญ ทางข้อความส่วนตัว"
          : "ท่านจะไม่ได้รับการแจ้งเตือนและข้อเสนอเหตุการณ์ทางข้อความส่วนตัว (สัญญายังคงจัดส่งทางข้อความส่วนตัวเนื่องจากต้องได้รับการยอมรับ)")] });
    }
    if (n === "audit") {
      if (!["code", "why", "run", "rollback", "deleterun"].includes(sub)) return await say("ไม่รู้จักคำสั่งย่อยของ /audit กรุณาเลือก code, why, run, rollback หรือ deleterun");
      if (sub === "code") {
        const code = i.options.getString("code").toUpperCase();
        const hs = (await q("select rate,reason,run_id,created_at from rate_history where code=? order by id desc limit 10", [code])).reverse();
        if (!hs.length) return say("ไม่พบประวัติของสกุลเงินที่ระบุ");
        const ch = hs.map((h, k) => (k ? pct(h.rate, hs[k - 1].rate) : 0));
        return say({ embeds: [new EmbedBuilder().setColor(COL.blue).setTitle(`บันทึกการเปลี่ยนแปลงอัตราแลกเปลี่ยน · ${code}`)
          .setDescription(hs.map((h, k) => k ? `<t:${unix(h.created_at)}:d> ${dir(ch[k])} **${sgn(ch[k])}** เป็น ${fmt(h.rate)} USD${h.run_id ? ` (รอบที่ ${h.run_id})` : ""}\n> ${(h.reason || "").slice(0, 90)}` : null).filter(Boolean).reverse().slice(0, 8).join("\n") || "ยังไม่มีการเปลี่ยนแปลง")
          .setImage(barURL(hs.slice(1).map(h => h.created_at.slice(5, 10)), ch.slice(1).map(v => +v.toFixed(2))))
          .setFooter({ text: "แหล่งข้อมูลและน้ำหนักปัจจัยของแต่ละรอบ ตรวจสอบได้ด้วยคำสั่ง /audit run (ผู้ดูแลระบบ)" })] });
      }
      if (sub === "why") {
        const code = i.options.getString("code").toUpperCase(), rid = i.options.getInteger("id");
        const [lg] = rid ? await q("select l.*,r.key,r.started_at from analysis_log l join analysis_runs r on r.id=l.run_id where l.run_id=? and l.code=?", [rid, code])
          : await q("select l.*,r.key,r.started_at from analysis_log l join analysis_runs r on r.id=l.run_id where l.code=? and l.old_rate!=l.new_rate order by l.run_id desc limit 1", [code]);
        if (!lg) return say("ไม่พบผลการวิเคราะห์ของสกุลเงินนี้ในรอบที่ระบุ (ระบุเลขรอบเองได้ หรือสกุลเงินนี้ยังไม่เคยมีการเปลี่ยนแปลง)");
        const ph = await q("select n,total,status,due_at,applied_rate from rate_phases where src=? and code=? order by n", ["r:" + lg.run_id, code]);
        const p = pct(lg.new_rate, lg.old_rate), e = new EmbedBuilder().setColor(lg.new_rate > 0 ? (p >= 0 ? COL.up : COL.down) : COL.gray)
          .setTitle(`เหตุผลการเปลี่ยนแปลง · ${code} · รอบที่ ${lg.run_id}`)
          .setDescription(`${dir(p)} **${sgn(p)}** จาก ${fmt(lg.old_rate)} เป็นเป้าหมาย ${fmt(lg.new_rate)} USD\nรอบ ${lg.key} · เริ่ม <t:${unix(lg.started_at)}:f>`)
          .addFields(explainFields(lg)).setFooter(foot());
        if (ph.length) e.addFields({ name: "ความคืบหน้าของเฟส", value: ph.map(f => `เฟส ${f.n}/${f.total}: ${f.status === "applied" ? `ปรับแล้ว (${fmt(f.applied_rate)} USD)` : f.status === "pending" ? `รอ <t:${unix(f.due_at)}:R>` : f.status}`).join("\n").slice(0, 1000) });
        return say({ embeds: [e] });
      }
      if (sub === "run") {
        const id = i.options.getInteger("id");
        const [r] = id ? await q("select * from analysis_runs where id=?", [id]) : await q("select * from analysis_runs order by id desc limit 1");
        if (!r) return say("ไม่พบรอบการวิเคราะห์ที่ระบุ");
        const lg = (await q("select code,old_rate as o,new_rate as n,severity,confidence,reason from analysis_log where run_id=?", [r.id])).map(x => ({ ...x, p: pct(x.n, x.o) }));
        const top = [...lg].sort((a, b) => Math.abs(b.p) - Math.abs(a.p)).filter(x => Math.abs(x.p) > RULES.valuation.reportMinPct).slice(0, 10);
        let iss = []; try { iss = JSON.parse(r.issues || "[]"); } catch { /* ignore */ }
        const e = new EmbedBuilder().setColor(COL.blue).setTitle(`บันทึกรอบการวิเคราะห์ที่ ${r.id} · ${r.key}`)
          .setDescription(`สถานะ **${r.status}** · ประเมิน ${lg.length} สกุลเงิน · ประมวลผลไม่สำเร็จ ${r.failed} ชุด\nแหล่งข้อมูล: ${r.sources || "-"}`)
          .setFooter(foot());
        if (iss.length) e.addFields({ name: "ประเด็นที่นำมาพิจารณา", value: iss.slice(0, 6).map(s => `- [${s.src}] ${s.headline} (ผลต่อ ${(s.affected || []).join(",") || "ทั่วไป"}, ความน่าเชื่อถือ ${s.credibility ?? "-"})`).join("\n").slice(0, 1000) });
        if (top.length) { e.addFields({ name: "สกุลเงินที่มีการเปลี่ยนแปลงสูงสุด", value: top.slice(0, 5).map(x => `${x.code} ${sgn(x.p)} · ${x.severity} · ความเชื่อมั่น ${x.confidence} · ${(x.reason || "").slice(0, 50)}`).join("\n").slice(0, 1000) }); e.setImage(barURL(top.map(x => x.code), top.map(x => +x.p.toFixed(2)))); }
        return say({ embeds: [e] });
      }
      if (sub === "deleterun") {
        const r = await admin.deleteRun(i.options.getInteger("id"), !!i.options.getBoolean("reprocess"));
        if (!r) return say("ไม่พบรอบการวิเคราะห์ที่ระบุ");
        return say(`ลบผลของรอบที่ ${i.options.getInteger("id")} (${r.key}) แล้ว: คืนอัตราและปรับประวัติ ${r.reverted} สกุลเงิน${r.skipped.length ? `\nไม่สามารถย้อนอัตโนมัติ (สูญเสียมูลค่าแล้วมีการเปลี่ยนแปลงต่อ): ${r.skipped.join(", ")} ใช้ /setrate หรือ /resetrate แล้วลองใหม่ รอบนี้จึงถูกทำเครื่องหมายว่าย้อนกลับแทนการลบ` : "\nลบรอบและบันทึกที่เกี่ยวข้องทั้งหมดแล้ว (รวมราคาทองคำท้องถิ่นของรอบนั้น)"}${i.options.getBoolean("reprocess") ? "\nข้อความและปฏิกิริยาของรอบนั้นถูกคืนเข้าคิววิเคราะห์ใหม่" : ""}`);
      }
      const id = i.options.getInteger("id");
      await phases.cancelSrc("r:" + id);                                     // หยุดเฟสที่ยังไม่ถึงเวลา แล้วย้อนเฉพาะรายการที่ค่าเงินยังเท่ากับผลของเฟสล่าสุดที่ปรับไป
      const all = await q("select l.code,l.old_rate,l.new_rate,c.rate as cur from analysis_log l join currencies c on c.code=l.code where l.run_id=? and l.old_rate!=l.new_rate", [id]);
      const lg = [];
      for (const x of all) {
        const [last] = await q("select applied_rate from rate_phases where src=? and code=? and status='applied' order by n desc limit 1", ["r:" + id, x.code]);
        const expect = last ? last.applied_rate : x.new_rate;
        if (Math.abs(x.cur - expect) <= Math.max(1e-12, Math.abs(expect) * 1e-9)) lg.push(x);
      }
      if (!lg.length) return say("ไม่มีรายการที่สามารถย้อนกลับได้ (รอบนี้ไม่มีการเปลี่ยนแปลง หรืออัตราถูกเปลี่ยนแปลงต่อมาแล้ว)");
      await q(lg.flatMap(x => [`update currencies set rate=${x.old_rate} where code=${sq(x.code)};`,
        `insert into rate_history (code,rate,forecast,reason) values (${sq(x.code)},${x.old_rate},${x.old_rate},${sq(`ผู้ดูแลระบบย้อนกลับผลของรอบที่ ${id}`)});`]).join("\n"));
      await q("update analysis_runs set status='rolledback' where id=?", [id]);
      return say(`ย้อนกลับอัตราแลกเปลี่ยนจำนวน ${lg.length} สกุลเงินของรอบที่ ${id} เรียบร้อยแล้ว (ข้อมูลของรอบนี้ถือว่าได้รับการวิเคราะห์แล้ว จะไม่ประมวลผลซ้ำ)`);
    }
    if (n === "analyze") {
      if (Date.now() - lastRun < 60000) return say("กรุณารอไม่น้อยกว่า 1 นาที ก่อนสั่งวิเคราะห์ครั้งต่อไป");
      lastRun = Date.now();
      await say("ระบบกำลังวิเคราะห์ อาจใช้เวลาหลายนาทีหากมีสกุลเงินจำนวนมาก กรุณารอสักครู่");
      const r = await runAnalysis("m:" + Date.now(), "manual");
      if (r.skipped) return say("ไม่มีรอบการวิเคราะห์ที่ต้องดำเนินการ");
      const emb = reportEmbed(r, "วิเคราะห์เร่งด่วนโดยผู้ดูแลระบบ");
      feed.afterRun(r, "วิเคราะห์เร่งด่วนโดยผู้ดูแลระบบ", i.channelId !== (await getMeta("announce")) ? emb : null);
      minerals.tick().catch(e => console.error("mineral.tick:", e.message));
      notifyChanges(r.changes);
      return say({ embeds: [emb] });
    }
    if (n === "setrate") {
      const code = i.options.getString("code").toUpperCase();
      if (code === "USD") return say("USD เป็นสกุลเงินกลาง ไม่สามารถปรับอัตราได้");
      const usd = i.options.getNumber("usd"), lock = i.options.getBoolean("lock") ? 1 : 0;
      const [c] = await q("select * from currencies where code=?", [code]);
      if (!c) return say("ไม่พบสกุลเงินที่ระบุในระบบ");
      await q([`update rate_phases set status='cancelled' where code=${sq(code)} and status in ('pending','applying');`,
        `update currencies set rate=${usd}, locked=${lock} where code=${sq(code)};`,
        `insert into rate_history (code,rate,forecast,reason,detail) values (${sq(code)},${usd},${usd},${sq(`ผู้ดูแลระบบกำหนดอัตรา${usd === 0 ? " (สูญเสียมูลค่าทั้งหมด)" : ""}`)},${sq(JSON.stringify({ sev: "admin", factors: [{ src: "system", label: "ผู้ดูแลระบบกำหนดอัตรา", effect_pct: +pct(usd, c.rate).toFixed(2), weight: 1 }] }))});`].join("\n"));
      registries.syncAll().catch(e => console.error("registry refresh after setrate:", e.message));
      return say({ embeds: [await rateEmbed({ ...c, rate: usd, locked: lock })] });
    }
    if (n === "delcurrency") {
      const code = i.options.getString("code").toUpperCase();
      if (code === "USD") return say("ไม่สามารถยกเลิกสกุลเงิน USD ได้");
      if (code === "XAU") return say("XAU เป็นราคาทองคำตลาดโลก ไม่สามารถยกเลิกได้ (ปิดการสุ่มราคาท้องถิ่นได้ด้วย /goldadmin toggle)");
      const [exists] = await q("select code from currencies where code=?", [code]);
      if (!exists) return say(`ไม่พบสกุลเงิน ${code} ในทะเบียน จึงไม่มีรายการให้ลบ`);
      try {
        const result = await admin.purgeCurrency(code);
        const [stillThere] = await q("select code from currencies where code=?", [code]);
        if (stillThere) return say(`ระบบดำเนินการลบ ${code} แล้ว แต่ยังพบข้อมูลสกุลเงินอยู่ จึงยังไม่ยืนยันว่าลบสำเร็จ กรุณาตรวจ Log [delcurrency:${code}]`);
        await registries.syncAll().catch(e => console.error("registry refresh after delete:", e.message));
        await feed.refreshBoardNow().catch(e => console.error("currency board after delete:", e.message));
        return say(`ลบสกุลเงิน ${code} และข้อมูลที่เกี่ยวข้องเรียบร้อยแล้ว${result?.rolesWarning ? `
หมายเหตุ: ลบข้อมูลในฐานข้อมูลแล้ว แต่ลบยศ Discord บางรายการไม่สำเร็จ: ${result.rolesWarning}` : ""}`);
      } catch (error) {
        console.error(`[delcurrency:${code}]`, error?.stack || error);
        return say(`ลบสกุลเงิน ${code} ไม่สำเร็จ ฐานข้อมูลยกเลิกชุดคำสั่งลบเพื่อป้องกันข้อมูลค้าง
สาเหตุ: ${String(error?.message || error).slice(0, 220)}
กรุณาส่งข้อความนี้ให้ผู้ดูแลระบบตรวจ Log [delcurrency:${code}]`);
      }
    }
    if (n === "addreal") {
      const code = normalizeCurrencyCode(i.options.getString("code"));
      if (!isValidCurrencyCode(code) || ["USD", "XAU"].includes(code)) return say("รหัสสกุลเงินจริงต้องเป็นอักษรภาษาอังกฤษ 3 ตัว และไม่สามารถใช้รหัส USD หรือ XAU ได้");
      const matches = await q("select code,coalesce(kind,'rp') as kind from currencies where upper(code)=? limit 2", [code]);
      if (matches.length > 1) return say(`พบข้อมูลรหัส ${code} ซ้ำอยู่ในทะเบียนเดิม กรุณาให้ผู้ดูแลระบบตรวจสอบก่อนเพิ่มสกุลเงินจริง`);
      const ex = matches[0];
      if (ex && ex.kind !== "real") return say(`รหัส ${code} ถูกใช้กับสกุลเงินประเภทอื่นอยู่แล้ว จึงไม่สามารถลงทะเบียนเป็นสกุลเงินจริงได้`);
      const d = await (await fetch(`${FX}/rate/USD/${code}`, { signal: AbortSignal.timeout(15000) })).json();
      if (!(Number(d.rate) > 0)) return say("ไม่พบสกุลเงินที่ระบุในบริการ Frankfurter");
      const usd = p8(1 / Number(d.rate)), name = new Intl.DisplayNames(["th"], { type: "currency" }).of(code), country = "สกุลเงินจริง (Frankfurter)";
      if (ex) await q("update currencies set code=?,name=?,country=?,rate=?,locked=1,kind='real' where upper(code)=?", [code, name, country, usd, code]);
      else await q("insert into currencies (code,name,country,rate,locked,kind) values (?,?,?,?,1,'real')", [code, name, country, usd]);
      try {
        const j = await (await fetch(`${FX}/rates?from=${sqlTime(Date.now() - 90 * 864e5).slice(0, 10)}&base=USD&quotes=${code}`, { signal: AbortSignal.timeout(15000) })).json();
        const vals = rows(j).filter(x => x.v > 0 && /^\d{4}-\d\d-\d\d/.test(x.d)).slice(-90)
          .map(x => { const u = p8(1 / x.v); return `(${sq(code)},${u},${u},'ข้อมูลจริงจาก Frankfurter',${sq(x.d.slice(0, 10) + " 12:00:00")})`; });
        await q("delete from rate_history where code=?", [code]);
        if (vals.length) await q(`insert into rate_history (code,rate,forecast,reason,created_at) values ${vals.join(",")}`);
      } catch (e) { console.error("backfill:", e.message); }
      await q("insert into rate_history (code,rate,forecast,reason) values (?,?,?,?)", [code, usd, usd, "ข้อมูลจริงจาก Frankfurter"]);
      registries.syncAll().catch(e => console.error("registry refresh after addreal:", e.message));
      return say({ embeds: [await rateEmbed({ code, name, country, rate: usd, locked: 1 })] });
    }
    if (n === "rep") {
      if (!["add", "remove", "list"].includes(sub)) return await say("ไม่รู้จักคำสั่งย่อยของ /rep กรุณาเลือก add, remove หรือ list");
      if (sub === "list") {
        const code = i.options.getString("code")?.toUpperCase();
        const rs = await q(`select r.user_id,r.code,r.role,m.username from representatives r left join members m on m.user_id=r.user_id ${code ? "where r.code=?" : ""} order by r.code limit 40`, code ? [code] : []);
        const ow = await q(`select owner_id,code from currencies where owner_id is not null ${code ? "and code=?" : ""} order by code limit 40`, code ? [code] : []);
        const lines = [...ow.map(o => `${o.code} · ${ROLE_TH.owner} · <@${o.owner_id}>`), ...rs.map(r => `${r.code} · ${ROLE_TH[r.role] || r.role} · <@${r.user_id}> (${r.username || "-"})`)];
        return say({ embeds: [new EmbedBuilder().setColor(COL.blue).setTitle("รายชื่อผู้แทนที่ได้รับการยืนยัน").setDescription(lines.join("\n").slice(0, 3900) || "ยังไม่มีรายการ").setFooter(foot())] });
      }
      const u = i.options.getUser("user"), code = i.options.getString("code").trim().toUpperCase();
      // สิทธิ์: ผู้ดูแลระบบจัดการได้ทุกสกุล; ผู้ใช้ทั่วไปจัดการได้เฉพาะสกุลเงินประเทศที่ตนเป็นเจ้าของ
      const [repCurrency] = await q("select code,owner_id,coalesce(kind,'rp') as kind from currencies where upper(code)=?", [code]);
      const isRepAdmin = hasAdmin(i);
      const isRepOwner = !!repCurrency?.owner_id && String(repCurrency.owner_id) === String(i.user.id);
      // ผู้ดูแลระบบถอนผู้แทนค้างของสกุลที่ถูกลบไปแล้วได้ ส่วนการเพิ่มและการใช้งานของเจ้าของต้องมีสกุล RP จริง
      if ((!repCurrency || repCurrency.kind !== "rp") && !(sub === "remove" && isRepAdmin)) return say("ไม่พบสกุลเงินในโลกโรลเพลย์ตามที่ระบุ");
      if (!isRepAdmin && !isRepOwner) return say(`ท่านไม่ใช่เจ้าของสกุลเงิน ${code} จึงเพิ่มหรือถอนผู้แทนของสกุลนี้ไม่ได้ (ผู้ดูแลระบบจัดการได้ทุกสกุล)`);
      if (sub === "remove") {
        await q("delete from representatives where user_id=? and upper(code)=?", [u.id, code]);
        roles.queueSync(code);
        return say(`ถอนสถานะผู้แทนของ <@${u.id}> สำหรับสกุลเงิน ${code} เรียบร้อยแล้ว`);
      }
      if (u.bot) return say("ไม่สามารถกำหนดบอทเป็นผู้แทนได้");
      if (!isRepAdmin) {
        if (String(u.id) === String(i.user.id)) return say("ท่านเป็นเจ้าของสกุลเงินนี้อยู่แล้ว ไม่ต้องเพิ่มตนเองเป็นผู้แทน");
        // จำกัดจำนวนผู้แทนที่เจ้าของเพิ่มเองต่อสกุล เพื่อไม่ให้สะสมน้ำหนักในระบบวิเคราะห์ (ผู้ดูแลระบบไม่ถูกจำกัด)
        const repLimit = Math.max(1, Math.min(20, Number(E.REP_OWNER_MAX) || 5));
        const [cnt] = await q("select count(*) as n from representatives where upper(code)=? and user_id!=?", [code, u.id]);
        if (Number(cnt?.n || 0) >= repLimit) return say(`สกุลเงิน ${code} มีผู้แทนครบ ${repLimit} คนแล้ว ถอนผู้แทนเดิมก่อน หรือให้ผู้ดูแลระบบเพิ่มให้`);
      }
      { const tb = await trade.roleBlock(u.id, [code]); if (tb) return say(tb); }       // ผู้ที่ถือสกุลเงินนี้ในบัญชีเทรดต้องขายก่อน
      const role = ["official", "rep"].includes(i.options.getString("role")) ? i.options.getString("role") : "rep";
      seen.delete(u.id); noteMember(u, i.options.getMember("user")?.displayName); await flush();
      await q("insert or replace into representatives (user_id,code,role,weight,verified_by) values (?,?,?,?,?)", [u.id, repCurrency.code, role, ROLE_W[role], i.user.id]);
      roles.queueSync(code);
      return say({ embeds: [new EmbedBuilder().setColor(COL.up).setTitle("ยืนยันผู้แทนเรียบร้อยแล้ว")
        .setDescription(`<@${u.id}> (${u.username}) เป็นผู้แทนของสกุลเงิน **${code}**\nบทบาท: ${ROLE_TH[role]} · น้ำหนัก ${ROLE_W[role]}\nยืนยันโดย <@${i.user.id}>`).setFooter(foot())] });
    }
    if (n === "contract") {
      if (!["pending", "resend", "cancel", "sendall"].includes(sub)) return await say("ไม่รู้จักคำสั่งย่อยของ /contract กรุณาเลือก pending, resend, cancel หรือ sendall");
      if (sub === "pending") {
        const rs = await q("select user_id,code,payload,expires_at from contracts where status='pending' order by id limit 20");
        const st = await q("select status,count(*) as n from contracts group by status");
        const g = s => st.find(x => x.status === s)?.n || 0;
        return say({ embeds: [new EmbedBuilder().setColor(COL.gold).setTitle(`สัญญาที่รอการยอมรับ${rs.length ? ` (${rs.length} รายการ)` : ""}`)
          .setDescription(rs.map(r => `<@${r.user_id}> · ${r.code} · ${r.payload ? "คำขอเปิดสกุลเงินใหม่" : "ยืนยันสกุลเงินเดิม"}${r.expires_at ? ` · กำหนดตอบรับ <t:${unix(r.expires_at)}:R>` : ""}`).join("\n") || "ไม่มีสัญญาที่รอการยอมรับ")
          .setImage(donutURL(["Accepted", "Pending", "Other"], [g("accepted"), g("pending"), g("declined") + g("cancelled") + g("expired") + g("terminated") + g("superseded") + g("failed")], ["#137333", "#f9ab00", "#9aa0a6"]))
          .setFooter(foot())] });
      }
      if (sub === "cancel") {
        const code = i.options.getString("code").toUpperCase();
        const rows = await q("update contracts set status='cancelled' where upper(code)=? and status='pending' returning id,user_id", [code]);
        if (!rows.length) return say(`ไม่พบสัญญาของ ${code} ที่ยังรอการยอมรับ`);
        return say(`ยกเลิกสัญญาที่รอการยอมรับของ ${code} แล้ว ${rows.length} รายการ ปุ่มยอมรับเดิมจะใช้งานไม่ได้\nหากเปิดใช้งานสกุลเงินไปแล้ว ให้ใช้ /delcurrency เพื่อลบสกุลเงินและข้อมูลที่เกี่ยวข้อง`);
      }
      if (sub === "resend") {
        const code = i.options.getString("code").toUpperCase();
        const [c] = await q("select code,owner_id from currencies where code=? and owner_id is not null", [code]);
        if (!c) return say("ไม่พบสกุลเงินที่มีเจ้าของตามที่ระบุ");
        await q("update contracts set status='superseded' where code=? and user_id=? and status='pending' and payload is null", [code, c.owner_id]);
        const r = await sendContract(c.owner_id, code, null);
        return say(r.sent ? `จัดส่งสัญญาให้ <@${c.owner_id}> ทางข้อความส่วนตัวเรียบร้อยแล้ว` : `ไม่สามารถจัดส่งข้อความส่วนตัวได้ กรุณาแจ้งให้ <@${c.owner_id}> ใช้คำสั่ง /mycurrency เพื่อยอมรับสัญญา`);
      }
      await say("กำลังส่งสัญญาฉบับปัจจุบันให้เจ้าของสกุลเงินที่ยังไม่ยอมรับ อาจใช้เวลาสักครู่");
      const r = await contractMod.rolloutAll({ force: !!i.options.getBoolean?.("force") });
      return say(`จัดส่งสัญญาฉบับที่ ${CONTRACT_VERSION} เรียบร้อยแล้ว ${r.sent} ราย (ข้ามที่ยอมรับแล้วหรือรออยู่ ${r.skipped})${r.fail.length ? `\nไม่สามารถจัดส่งข้อความส่วนตัวได้ (ให้ใช้คำสั่ง /terms): ${r.fail.join(" ")}` : ""}`);
    }
    if (n === "announce") {
      const ch = i.options.getChannel("channel");
      if (!ch) { await q("delete from meta where k='announce'"); return say("ยกเลิกการกำหนดช่องประกาศเรียบร้อยแล้ว"); }
      try {
        await (await i.guild.channels.fetch(ch.id)).send({ embeds: [new EmbedBuilder().setColor(COL.blue).setTitle("ช่องประกาศ AWB พร้อมใช้งาน")
          .setDescription("ประกาศเหตุการณ์และรายงานภาวะตลาดประจำวันจะเผยแพร่ในช่องนี้").setFooter(foot())] });
      } catch { return say(`ไม่สามารถส่งข้อความในช่อง <#${ch.id}> ได้ กรุณาให้บทบาทของบอทมีสิทธิ์ View Channel, Send Messages และ Embed Links เฉพาะช่องนี้ แล้วดำเนินการใหม่อีกครั้ง`); }
      await setMeta("announce", ch.id);
      return say(`กำหนดช่องประกาศเป็น <#${ch.id}> เรียบร้อยแล้ว`);
    }
    if (n === "watch") {
      if (!["add", "ignore", "remove", "list"].includes(sub)) return await say("ไม่รู้จักคำสั่งย่อยของ /watch กรุณาเลือก add, ignore, remove หรือ list");
      if (sub === "list") {
        const rs = await q("select id,kind,mode from watch_channels order by kind desc");
        if (!rs.length) return say("ยังไม่ได้กำหนดห้องที่ระบบใช้เป็นแหล่งข้อมูล ใช้คำสั่ง /watch add เพื่อเริ่มต้น");
        const f = m => rs.filter(r => r.mode === m).map(r => `${r.kind === "category" ? "หมวดหมู่" : "ห้อง"} <#${r.id}>`).join("\n") || "-";
        return say(`**รายการที่ระบบอ่านข้อมูล**\n${f("watch")}\n\n**รายการที่ยกเว้น**\n${f("ignore")}`);
      }
      const ch = await i.guild.channels.fetch(i.options.getChannel("channel").id);
      const kind = ch.type === ChannelType.GuildCategory ? "category" : "channel";
      if (sub === "remove") { await q("delete from watch_channels where id=?", [ch.id]); await loadWatch(); return say(`นำ <#${ch.id}> ออกจากรายการเรียบร้อยแล้ว`); }
      const mode = sub === "add" ? "watch" : "ignore";
      await q("insert or replace into watch_channels (id,name,kind,mode,added_by) values (?,?,?,?,?)", [ch.id, ch.name, kind, mode, i.user.id]);
      await loadWatch();
      let warn = "";
      if (mode === "watch") {
        const me = await i.guild.members.fetchMe();
        if (!ch.permissionsFor(me)?.has(PermissionFlagsBits.ViewChannel)) warn = "\nหมายเหตุ: บอทยังไม่สามารถมองเห็นช่องนี้ กรุณากำหนดสิทธิ์ View Channel ให้บทบาทของบอท";
      }
      return say(`${mode === "watch" ? "กำหนดให้ระบบอ่านข้อมูล" : "กำหนดให้ยกเว้น"}${kind === "category" ? "ทั้งหมวดหมู่ " : " "}<#${ch.id}> เรียบร้อยแล้ว${warn}`);
    }
    return await say(`ยังไม่พบตัวจัดการสำหรับคำสั่ง /${[n, group, sub].filter(Boolean).join(" ")} (CMD_ROUTE_NOT_FOUND) คำสั่งนี้ยังไม่ได้ดำเนินการ กรุณาแจ้งผู้ดูแลระบบ`);
  } catch (e) {
    console.error(`[cmd-error] /${n}${sub ? " " + sub : ""}`, e);
    try {
      return await say("ระบบไม่สามารถดำเนินการได้ในขณะนี้: " + String(e?.message || e).slice(0, 150));
    } catch (replyError) {
      console.error(`[cmd-reply-error] /${n} ส่งข้อความแจ้งข้อผิดพลาดไม่สำเร็จ`, replyError);
      return;
    }
  }
}

// ================= เริ่มทำงาน =================
bot = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent, GatewayIntentBits.GuildMessageReactions],
  partials: [Partials.Message, Partials.Channel, Partials.Reaction, Partials.User],
  // ใช้เพดาน 15 คำขอ/วินาที เผื่อ API อื่น/งานร่วม และให้ guard คิวคำขอไว้เมื่อเจอ global/Cloudflare block
  rest: { globalRequestsPerSecond: 15, invalidRequestWarningInterval: 250, makeRequest: createDiscordGuard(DefaultRestOptions.makeRequest).request },
});

ctx.bot = bot;

// วิเคราะห์ใหม่ทั้งระบบ: ต่อสายกับตัววิเคราะห์ตัวเดียวกับระบบจริง (มาตรฐานเดียวกัน)
const watchedSources = async g => {
  const out = [], seenIds = new Set();
  const add = (ch, name) => { if (ch && !seenIds.has(ch.id)) { seenIds.add(ch.id); out.push({ ch, name: name || ch.name || "?" }); } };
  for (const ch of (await g.channels.fetch()).values()) {
    if (!ch || ![ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildForum].includes(ch.type)) continue;
    if (String(ch.topic || "").startsWith("AWB-TICKET:")) continue;
    const ids = [ch.id, ch.parentId].filter(Boolean);
    if (ids.some(id => ignore.has(id))) continue;
    const isWorldForum = ch.type === ChannelType.GuildForum && countryForums.isMappedForum(g.id, ch.id);
    if (!isWorldForum && !ids.some(id => watch.has(id))) continue;
    if (ch.type !== ChannelType.GuildForum) add(ch, ch.name);
    try {                                                           // Forum หลัก: อ่านทุกกระทู้ย่อย แต่ติดป้ายประเทศแยกตาม Thread
      for (const t of (await ch.threads.fetchActive()).threads.values())
        add(t, isWorldForum ? countryForums.sourceLabel(g.id, t) : ch.name);
      let before; for (let k = 0; k < 10; k++) {
        const r = await ch.threads.fetchArchived({ type: "public", limit: 100, before });
        for (const t of r.threads.values())
          add(t, isWorldForum ? countryForums.sourceLabel(g.id, t) : ch.name);
        if (!r.hasMore || !r.threads.size) break; before = [...r.threads.values()].at(-1).id;
      }
    } catch (e) { console.warn("[reanalysis] เธรดของห้อง", ch.name, String(e.message).slice(0, 80)); }
  }
  return out;
};
ra.init({ replayRound, flush, sources: watchedSources, isAnalysisRunning: () => running, reconcile: () => admin.reconcileRates() });
let databaseReady = false;
let databaseStartupError = null;
const scheduledRunning = new WeakSet();
const invokeScheduled = (fn, args) => {
  if (scheduledRunning.has(fn)) return undefined; // รอบก่อนยังไม่จบ ไม่เปิดรอบซ้อนของงานเดียวกัน
  scheduledRunning.add(fn);
  const finish = () => scheduledRunning.delete(fn);
  try {
    const result = fn(...args);
    if (result && typeof result.then === "function") {
      return Promise.resolve(result)
        .catch(error => console.error(`[scheduled:${fn.name || "anonymous"}]`, error?.stack || error))
        .finally(finish);
    }
    finish();
    return result;
  } catch (error) {
    finish();
    console.error(`[scheduled:${fn.name || "anonymous"}]`, error?.stack || error);
    return undefined;
  }
};
const G = fn => (...a) => (!databaseReady || ra.isBusy() ? undefined : invokeScheduled(fn, a)); // timer รอ D1 พร้อม ห้ามรอบซ้อน และหยุดระหว่างวิเคราะห์ใหม่
const G_ALWAYS = fn => (...a) => (!databaseReady ? undefined : invokeScheduled(fn, a)); // งานควบคุม reanalysis ต้องเดินต่อแม้ระบบอื่นถูกล็อก

// คู่มือการใช้งานระบบ (ใช้ทั้ง /help และช่องอัตโนมัติหัวข้อ guide)
const buildHelpEmbed = (includeAdmin = false) => new EmbedBuilder().setColor(COL.blue).setTitle("คู่มือการใช้งานระบบ AWB (ธนาคารโลกอนิจิน)")
        .setDescription("ระบบกำหนดและเผยแพร่อัตราแลกเปลี่ยนของสกุลเงินในโลกโรลเพลย์ โดยอ้างอิงดอลลาร์สหรัฐ (USD) เป็นสกุลเงินกลาง ระบบวิเคราะห์สถานการณ์และปรับอัตราแลกเปลี่ยนทุก 1 ชั่วโมง และเมื่อผู้ดูแลระบบสั่งการ\nการอบรมทุกหลักสูตรเป็นทางเลือก ไม่กระทบสิทธิ์ใช้งานคำสั่ง")
        .addFields(
          { name: "คำสั่งสำหรับผู้ใช้งาน", value: "`/createcurrency` ยื่นคำขอเปิดสกุลเงิน\n`@อานี` ถามความรู้ AWB และคุยต่อเนื่องได้เหมือนแชต\n`/mycurrency` ข้อมูลสกุลเงิน สถิติ และสถานะสัญญา\n`/rate` อัตราแลกเปลี่ยนและแนวโน้ม\n`/convert` แปลงสกุลเงิน\n`/market` ภาวะตลาด\n`/situation` บันทึกสถานการณ์หรือประกาศ\n`/audit code` ตรวจสอบเหตุผลของการเปลี่ยนแปลง\n`/events` เหตุการณ์ล่าสุด · `/notify` การแจ้งเตือน" },
          { name: "ข้อมูลตลาดเชิงลึกและบริการผู้ใช้", value: "`/currencies` รายชื่อสกุลเงินพร้อมประเทศ · `/top` อันดับแข็งค่า/อ่อนค่า\n`/history` ประวัติและกราฟ · `/compare` เปรียบเทียบหลายสกุล · `/export` ไฟล์ CSV\n`/watchlist` รายการโปรด · `/alert` แจ้งเตือนราคา · `/whatif` จำลองมูลค่า\n`/phases` เฟสที่กำลังปรับ · `/news` ข่าวที่ใช้วิเคราะห์ · `/status` สถานะระบบ\n`/audit why` เหตุผลและที่มาของการเปลี่ยนแปลง · `/dispute submit` ยื่นข้อสงสัยหรืออุทธรณ์" },
          { name: "ธนาคารโลก", value: "`/worldbank score` คะแนนพื้นฐานเศรษฐกิจ · `/worldbank report` คำแนะนำการลงทุนล่าสุด\n`/history` ใส่ all เป็น true เพื่อดูกราฟตลอดกาล" },
          { name: "ความร่วมมือระหว่างประเทศ", value: "`/coop propose` เสนอความร่วมมือ · `/coop list` ดูข้อเสนอ · `/coop cancel` ยกเลิกข้อเสนอที่ตนเองส่งและยังรอตอบรับ\nความร่วมมือมีผลต่อค่าเงินเมื่ออีกฝ่ายกดยอมรับเท่านั้น การประกาศสนับสนุนฝ่ายเดียวไม่ทำให้ค่าเงินเปลี่ยน" },
          { name: "สงครามค่าเงิน (เกมวางกลยุทธ์ RP · เดิมพันด้วยมูลค่าค่าเงินจริง)", value: `\`/attack plan\` วางแผนทีละขั้น (กลยุทธ์ → เดิมพัน → แนวทาง → ยืนยัน) · \`/attack preview\` ดูโอกาสโดยไม่เสียอะไร · \`/attack defend\` เสี่ยงเปิดเกราะ · \`/attack status\` \`history\` \`stats\`\nเดิมพัน ${RULES.war.stakes.join("/")}% ของมูลค่าค่าเงินท่านเอง · ศึก ${RULES.war.rounds} ยก ชนะกี่ยกกำหนดผลต่อทั้งสองฝ่าย · พัก ${RULES.war.cooldownHours} ชม. · เดิมพันรวมไม่เกิน ${RULES.war.dailyStakeCap}% ต่อวัน\nเกราะ ${RULES.shield.hours} ชม. สำเร็จ ${RULES.shield.chance}% / ล้มเหลว ${100 - RULES.shield.chance}% เสียมูลค่า ${RULES.shield.costPct}% ทุกครั้งที่ลอง คูลดาวน์ ${RULES.shield.cooldownHours} ชม.` },
          { name: "ภูมิภาคและสัญญา", value: "`/region pick` เลือกภูมิภาค (ต้องเลือก) · `/terms` อ่านสัญญาฉบับปัจจุบันและกดยอมรับ · ผู้ที่ยังไม่ยอมรับฉบับปัจจุบันใช้ปฏิบัติการ ความร่วมมือ เทรด สหภาพ และรับเหตุการณ์ไม่ได้" },
          { name: "เศรษฐกิจประเทศ (ไม่ใช้ AI)", value: "`/economy setup` ตั้งค่าประเทศ (ต้องทำ: เลือกพรีเซ็ตคลิกเดียว) · `overview` ภาพรวม GDP/ประชากร/รายได้ต่อหัว/หนี้ · `budget` ภาษีและงบ · `rate` ดอกเบี้ย · `borrow` กู้ (ต้องระบุแหล่งเงินและวัตถุประสงค์) · `repay` · `print` พิมพ์เงิน (เงินเฟ้อ) · `loans` · `top` · `compare` · `history`\n1 วัน = 1 ไตรมาส เศรษฐกิจเดินเอง ผลต่อค่าเงินทยอยเป็นเฟส" },
          { name: "คลังเงิน ภาษี ศุลกากร และเศรษฐกิจโลก (v5.0)", value: "`/treasury money` กรอก/แก้ยอดเงินคงเหลือจริงในคลังได้ทุกเวลา (เช่น 100,000 ล้าน) รวมงบประมาณที่ยังอยู่ในคลังแล้ว ไม่ต้องบวกซ้ำ\n`/treasury fill` แก้ข้อมูลภาษี งบประมาณ และข้อมูลการคลัง · `/treasury report` ดูรายงาน\n`/economy treasury` เงินคลังสุทธิ (ไม่รวมกู้) เทียบเงินสดรวมทั้งหมด · ภาษีและศุลกากรสะสมปีปัจจุบัน\n`/economy world` ภาพรวม GDP หนี้สิน ภาษี ศุลกากร และผู้ส่งออก–ผู้นำเข้ารายใหญ่ทั่วโลก\nดีลส่งออก–นำเข้าจะบันทึกศุลกากรเข้าคลังผู้นำเข้าและเพิ่มทุนสำรองผู้ส่งออกทันที" },
          { name: "ตลาดการค้าโลกและการเจรจา (v5.0 · ต้องยอมรับ /dealterms)", value: "`/commerce post` ประกาศสินค้า (รูปเป็น URL · สเปค · ราคา USD · จำนวน · เลือกลับ/เปิดเผย)\n`/commerce list|view` ดูตลาด · `/commerce offer` เสนอซื้อเลือกโหมดเจรจาเอง (direct) หรือให้บอทกลางเจรจา (bot)\n`/commerce counter|note` ต่อรองราคา/ส่งเงื่อนไข · `/commerce sign` เซ็นสองฝ่าย · `/commerce execute` ส่งมอบจริงเข้าเศรษฐกิจ\n`/commerce mine|close|open|edit|remove` จัดการรายการของท่าน · `/commerce stats` ภาพรวมตลาด\nสินค้าลับ (secret=true) จะไม่ถูกประกาศลงช่องอัตโนมัติใดๆ คนที่ยังไม่ยอมรับสัญญา 5.0 จะค้าขายกับคนที่ยอมรับแล้วไม่ได้" },
          { name: "ตลาดเทรดจำลอง AWB Exchange", value: "`/trade register` เปิดบัญชี · `/trade buy` `/trade sell` · `/trade portfolio` `/trade history` `/trade leaderboard`\n`/trade rules` กติกาและมาตรการกันโกง · `/trade close` ปิดบัญชี\nเจ้าของสกุลเงินเทรดได้แต่ไม่ใช่สกุลของตนเอง และรับกำไรเพียงส่วนแบ่ง การเทรดไม่กระทบอัตราแลกเปลี่ยน" },
          { name: "สัญญารับรองอัตราแลกเปลี่ยน", value: "ระบบส่งสัญญาทางข้อความส่วนตัว (DM) ผู้ใช้งานต้องกดยอมรับด้วยตนเอง การยอมรับสัญญาไม่ถือเป็นการยอมรับเหตุการณ์" },
          { name: "เหตุการณ์", value: `ข้อเสนอเหตุการณ์ส่งทางข้อความส่วนตัว ต้องกดยอมรับเป็นรายเหตุการณ์ หากปฏิเสธหรือไม่ตอบรับภายใน ${OFFER_HOURS} ชั่วโมง เหตุการณ์จะไม่มีผลใดๆ` },
          ...(includeAdmin ? [
            { name: "แอดมิน", value: "`/region ...` · `/economy admin ...` · `/dbusage` · `/reanalyze schedule` วิเคราะห์ใหม่ทั้งระบบ (ล็อกพิมพ์ ปิดทุกคำสั่ง ย้อนอ่านตั้งแต่ข้อความแรก) · `/reanalyze status` ใครก็ดูได้" },
            { name: "คำสั่งสำหรับผู้ดูแลระบบ", value: "`/watch` ห้องที่ใช้เป็นแหล่งข้อมูล · `/analyze` วิเคราะห์ทันที\n`/audit run` `/audit rollback` ตรวจสอบและย้อนกลับ\n`/rep` ยืนยันผู้แทน · `/contract` สัญญา\n`/setrate` `/delcurrency` `/addreal` `/announce` `/autochannel`\n`/event state|multi|all|rate|toggle|status` เหตุการณ์ทั่วไป · `/event bubble` วิเคราะห์และเสนอเหตุการณ์ฟองสบู่แตกจากการแข็งค่าต่อเนื่อง\n`/reconcile` ตรวจและปรับยอดค่าเงินจากประวัติทั้งหมด (ไม่รีเซ็ตค่าเริ่มต้น) · `/resetrate` รีเซ็ตอัตราเป็นค่าเริ่มต้น\n`/test` โหมดทดสอบ (start/status/reset/end)\n`/audit deleterun` ลบผลเฉพาะรอบ · `/goldadmin` ควบคุมระบบทองคำ\n`/resetall` รีเซ็ตทั้งระบบเป็นสถานะเริ่มต้นจริง\n`/roles sync` ให้ยศทุกสกุลเงินทีเดียว · `/roles member role:@สมาชิก` ตั้งยศส่วนกลางอัตโนมัติให้เจ้าของสกุลเงินและสมาชิกสหภาพ · `/roles status|auto|clear|member-clear`\n`/บัญชี ตรวจสอบ|รายการ` ดูบัญชีและเจ้าของ · `/บัญชี ประวัติ` ดูประวัติการโอน · `/บัญชี โอนย้าย` บังคับโอนเจ้าของพร้อมบันทึกเหตุผล · `/บัญชี แจ้งเตือน` ตั้งค่า DM แทนผู้ใช้\n`/bubblecheck` ระบบลับ (ตอบเฉพาะผู้สั่ง ไม่แจ้งผู้เล่น): `review` `pop` `trim` ลดค่าเงินแบบเนียน · `trims` `untrim` `crisis` `resolve` `recover` (กู้คืนจากระบบฟองสบู่เก่า) `log` `list`" },
          ] : []),
          { name: "ระบบทองคำ", value: "`/gold price` ราคาทองในสกุลเงินที่เลือก (บาท/กรัม/ออนซ์/กิโลกรัม) · `/gold market` ภาพรวมตลาด · `/gold history` กราฟ\nราคาโลกเป็นข้อมูลจริง ส่วนต่างราคาท้องถิ่นระบบสุ่มตามสกุลเงินและสถานการณ์โลก" },
          { name: "สกุลเงินรวมและคลังสหภาพ", value: "`/union create` `/union info` `/union list` `/union settings` `/union leave`\n`/union member add|edit|remove|list` จัดการประเทศสมาชิก · `/union propose` `/union votes` `/union cohesion`\nคลังกลาง: `/union treasury info|ledger` ดูยอดและบัญชี · `source-add|source-list|source-edit|source-delete|source-restore|income` เพิ่ม/แก้ไข/ปิด/กู้คืนแหล่งรายได้และบันทึกรายได้ · `donate` สมาชิกบริจาคจากคลังประเทศ · `fee-set` กำหนดหรือแก้ค่าธรรมเนียม (เมื่อแก้จะขอความยินยอมสมาชิกใหม่) · `fee-consent|fee-status|fee-off` จัดการความยินยอม/ปิดการเก็บ · `policy` กำหนดหรือแก้หลักเกณฑ์ใช้เงินได้ทุกเวลา · `spend` ใช้เงินโครงการร่วม · `grant` สนับสนุนคลังประเทศสมาชิก\nคลังสหภาพแยกจากคลังประเทศ และจะแจ้งสมาชิกเมื่อมีการตั้งแหล่งเงิน รับเงิน หรือใช้จ่าย" },
          { name: "Forum สถานการณ์โลก", value: "ใช้ Forum Channel ใหญ่เพียงห้องเดียว แล้วสร้างกระทู้ย่อยแยกประเทศภายในห้องนั้น ตั้งค่าด้วย `/rpforum set forum:#สถานการณ์โลก` · ใส่รหัสประเทศในชื่อกระทู้ เช่น `[ZRF] สถานการณ์ซาเรเฟีย` เพื่อให้แยกอัตโนมัติ หรือเข้าไปในกระทู้นั้นแล้วใช้ `/rpforum bind code:ZRF` · `/rpforum list` ดูการผูก · `/rpforum unbind` ยกเลิกการผูกกระทู้ · `/rpforum remove` ยกเลิก Forum หลัก\nบอทอ่านแยกเป็นรายกระทู้ ไม่เหมารวมทุกประเทศเป็นประเทศเดียว กระทู้ที่ไม่รู้ประเทศจะถูกระบุว่าเป็นสถานการณ์โลกที่ยังไม่ระบุประเทศ" },
          { name: "จัดการข้อมูลของท่าน", value: "`/editcurrency` แก้ชื่อ รหัส หรือประเทศ · `/editlog` ประวัติการแก้ไข\nยศสกุลเงินมอบอัตโนมัติ (สกุลเงินรวมมียศ \"สมาชิก ชื่อสกุลเงิน\" ด้วย)\n`/transfer` โอนเจ้าของ · `/alert add|list|remove` แจ้งเตือนเมื่อราคาถึงเป้าหมาย" },
          { name: "เลือกหลายสกุลเงิน", value: "`/rate` `/events` `/gold price` รองรับหลายสกุล เช่น `THB,JPY` หรือ `ALL` `RP` `UNION` `MINE` และ `ALL -THB` เพื่อยกเว้น พิมพ์แล้วบอทจะแนะนำรหัสให้" })
        .setFooter(foot());
let CMD_JSON = [];
let guildRegistryReady = false;
const pendingGuildEvents = [];
const guildCommandRegistrationJobs = new Map();
async function registerGuildAccess(guild) {
  const id = String(guild.id);
  const active = guildCommandRegistrationJobs.get(id);
  if (active) return active;
  const job = (async () => {
    await serverAccess.ensureGuildRecord(guild);
    const payload = await serverAccess.commandPayloadForGuild(guild.id, CMD_JSON);
    const hash = crypto.createHash("sha1").update(JSON.stringify(payload)).digest("hex");
    const metaKey = `cmd_hash_guild:${id}`;
    if ((await getMeta(metaKey).catch(() => null)) === hash) {
      console.log(`[server-control] คำสั่งของ ${guild.name} (${id}) ไม่มีการเปลี่ยนแปลง ข้ามการลงทะเบียนซ้ำ`);
      return { skipped: true, count: payload.length };
    }
    await guild.commands.set(payload);
    await setMeta(metaKey, hash);
    console.log(`[server-control] ลงทะเบียนคำสั่ง ${payload.length} รายการใน ${guild.name} (${id})`);
    return { skipped: false, count: payload.length };
  })();
  guildCommandRegistrationJobs.set(id, job);
  try { return await job; }
  finally { if (guildCommandRegistrationJobs.get(id) === job) guildCommandRegistrationJobs.delete(id); }
}
async function handleGuildJoin(guild) {
  try { await registerGuildAccess(guild); }
  catch (e) { console.error(`[server-control] บันทึกเซิร์ฟเวอร์ ${guild.id} ไม่สำเร็จ:`, e.message); }
}
async function handleGuildLeave(guild) {
  try { await serverAccess.markGuildLeft(guild.id); }
  catch (e) { console.error(`[server-control] บันทึกการออกจาก ${guild.id} ไม่สำเร็จ:`, e.message); }
}
bot.once(Events.ClientReady, async () => {
  logger.start();
  databaseReady = false;
  databaseStartupError = null;
  try {            // ผู้สร้าง/เจ้าของ/ทีมของแอปบอทถือเป็นผู้ดูแลอัตโนมัติ (ไม่ต้องตั้งค่า)
    const app = await bot.application.fetch(), o = app.owner;
    addBotOwners(o?.members ? [...o.members.values()].map(m => m.user?.id || m.id).concat([o.ownerId]) : [o?.id]);
    console.log(`[perms] เจ้าของแอป: ${permConfig().appOwners.join(", ") || "-"}`);
  } catch (e) { console.error("[perms] ดึงเจ้าของแอปไม่สำเร็จ:", e.message); }
  if (!(await connectDatabase())) { scheduleDatabaseRetry(); return; }   // ห้ามปล่อยให้คำสั่งทำงานกับ schema ที่ migrate ไม่ครบ; ลองใหม่เองโดยไม่ต้อง restart
  await finishStartup();
});

// เริ่มระบบฐานข้อมูล: ตรวจ env ก่อน แล้ว migrate; คืน true เมื่อพร้อม
let databaseRetryTimer = null, databaseRetryCount = 0;
const dbErrorCode = e => e?.code || e?.cause?.code || "DB_STARTUP_NOT_READY";
async function connectDatabase() {
  databaseStartupError = null;
  try {
    const missing = d1ConfigProblems();
    if (missing.length) throw makeD1Error(`ยังไม่ได้ตั้งค่า environment variable: ${missing.join(", ")}`, { code: "D1_CONFIG_ERROR" });
    await ensureSchema();
    databaseReady = true;
    databaseRetryCount = 0;
    console.log("[startup] ฐานข้อมูลผ่านการตรวจสอบ เปิดรับคำสั่งแล้ว");
    return true;
  } catch (e) {
    databaseStartupError = e;
    if (!e.code && e.cause?.code) e.code = e.cause.code;
    databaseReady = false;
    console.error(`[startup] ฐานข้อมูลยังไม่พร้อม (${dbErrorCode(e)}) จึงระงับคำสั่งและงานอัตโนมัติ:`, e?.stack || e?.message || e);
    if (e?.details) console.error("[startup] รายละเอียดจาก D1:", e.details);
    return false;
  }
}
function scheduleDatabaseRetry() {
  const code = dbErrorCode(databaseStartupError);
  // ข้อผิดพลาดจากการตั้งค่า (env/สิทธิ์ token/ไม่พบฐานข้อมูล) แก้ได้เฉพาะที่ host จึงลองห่างขึ้น; ข้อผิดพลาดชั่วคราวลองถี่กว่า
  const slow = ["D1_CONFIG_ERROR", "D1_AUTH_ERROR", "D1_NOT_FOUND"].includes(code);
  const wait = Math.min(slow ? 300000 : 120000, 15000 * 2 ** Math.min(databaseRetryCount, 4));
  databaseRetryCount++;
  clearTimeout(databaseRetryTimer);
  databaseRetryTimer = setTimeout(async () => {
    if (await connectDatabase()) { await finishStartup(); return; }
    scheduleDatabaseRetry();
  }, wait);
  databaseRetryTimer.unref?.();
  console.log(`[startup] จะลองเชื่อมฐานข้อมูลอีกครั้งใน ${Math.round(wait / 1000)} วินาที (ครั้งที่ ${databaseRetryCount})`);
}
async function finishStartup() {
  try {
    if (!E.GUILD_ID) throw new Error("ไม่ได้กำหนด GUILD_ID ซึ่งเป็นเซิร์ฟเวอร์หลักของระบบ");
    const json = COMMANDS_WITH_VISIBILITY.map(c => localizeCommandJSON(c.toJSON()));
    CMD_JSON = json;
    docs.setSources({ commandsJson: json, helpEmbed: buildHelpEmbed });
    const g = await bot.guilds.fetch(E.GUILD_ID);
    await serverAccess.ensureGuildRecord(g);
    const payload = await serverAccess.commandPayloadForGuild(g.id, json);
    const h = crypto.createHash("sha1").update(JSON.stringify(payload)).digest("hex");
    // ลงทะเบียนใหม่เมื่อ hash เปลี่ยน หรือเมื่อรายการคำสั่งจริงบน Discord ไม่ตรงกับที่โค้ดต้องการ
    // (เช่น คำสั่งหายจากเมนู/สิทธิ์การมองเห็นเพี้ยน) ไม่เช่นนั้น hash เดิมจะทำให้ไม่ซิงก์ซ้ำตลอดไป
    const signature = list => list.map(c => `${c.name}:${c.default_member_permissions ?? c.defaultMemberPermissions?.bitfield ?? ""}`).sort().join("|");
    let liveDiffers = false;
    try {
      const live = await g.commands.fetch();
      liveDiffers = signature([...live.values()]) !== signature(payload);
      if (liveDiffers) console.warn(`[commands] รายการคำสั่งบน Discord (${live.size}) ไม่ตรงกับโค้ด (${payload.length}) จะซิงก์ใหม่`);
    } catch (e) { console.warn("[commands] ตรวจรายการคำสั่งบน Discord ไม่สำเร็จ:", e.message); }
    if (liveDiffers || (await getMeta("cmd_hash").catch(() => null)) !== h) { await g.commands.set(payload); await setMeta("cmd_hash", h).catch(() => {}); }
    // ใช้ hash เดียวกันกับตัวจัดการ GuildCreate/GuildAvailable เพื่อไม่ PUT ซ้ำให้เซิร์ฟเวอร์หลัก
    await setMeta(`cmd_hash_guild:${g.id}`, h).catch(() => {});
    // เก็บทะเบียนทุกเซิร์ฟเวอร์ที่บอทอยู่ แต่เซิร์ฟเวอร์อื่นมีเฉพาะคำสั่งจัดการของผู้สร้าง
    for (const other of bot.guilds.cache.values()) {
      if (other.id === g.id) continue;
      try { await registerGuildAccess(other); }
      catch (e) { console.error(`[server-control] ลงทะเบียน ${other.id} ไม่สำเร็จ:`, e.message); }
    }
    guildRegistryReady = true;
    for (const item of pendingGuildEvents.splice(0)) {
      if (item.type === "join") await handleGuildJoin(item.guild);
      else await handleGuildLeave(item.guild);
    }
    console.log(`ลงทะเบียนคำสั่งแล้ว: ${payload.length} รายการในเซิร์ฟเวอร์หลัก`);
  } catch (e) { console.error("ลงทะเบียนคำสั่งไม่สำเร็จ:", e.message); }
  try {
    await sitepages.publish(CMD_JSON).catch(e => console.error("sitepages:", e.message));   // เผยแพร่กฎ/รายการคำสั่งให้เว็บไซต์
    docs.setSources({ commandsJson: CMD_JSON, helpEmbed: buildHelpEmbed });
    docs.syncAll().then(r => { if (r.length) console.log("[docs] " + r.join(" · ")); }).catch(e => console.error("docs:", e.message));   // อัปเดตช่องคู่มือ/คำสั่ง/กฎ ถ้าเนื้อหาเปลี่ยน
    registries.syncAll().then(r => { if (r.length) console.log("[registry] " + r.join(" · ")); }).catch(e => console.error("registry:", e.message));
    await region.loadRegions();
    await economy.loadProfiled(true);
    await ra.ready();
    await loadAiModels();                                           // ค้นหาโมเดล AI ที่ผู้ให้บริการยังเปิดให้ใช้ (ปรับเองเมื่อโมเดลถูกยกเลิก)
    if ((await getMeta("rate_ledger_reconciled_v1")) !== "1") {
      const repair = await admin.reconcileRates();
      await setMeta("rate_ledger_reconciled_v1", "1");
      console.log(`ตรวจบัญชีอัตราครั้งแรก: ตรวจ ${repair.checked} สกุล ปรับ ${repair.repaired} สกุล ไม่มีประวัติ ${repair.missing} สกุล`);
    }
    await gold.syncGold(true).catch(e => console.error("gold:", e.message));
  } catch (e) { console.error("สร้างตาราง/ตรวจบัญชีอัตราไม่สำเร็จ:", e.message); }
  try {
    await loadWatch();
    await countryForums.refresh();
    console.log(`พร้อมใช้งาน: ${bot.user.tag} | ห้องที่อ่าน ${watch.size} | Forum สถานการณ์โลก ${countryForums.mappingCount()} | ยกเว้น ${ignore.size}`);
  } catch (e) { console.error("เชื่อมฐานข้อมูลไม่สำเร็จ:", e.message); }
  setTimeout(G(ensureDaily), 45000);
  setTimeout(G(events.tick), 90000);
  setTimeout(G(agentRuntime.tickAgentRuntime), 30000);
  setTimeout(G(contractMod.autoRollout), 150000);                 // ส่งสัญญาฉบับใหม่ให้ทุกคนย้อนหลังครั้งเดียวหลังอัปเกรด
  setTimeout(G(phases.tick), 20000);
  setTimeout(G(rest.sendUpgradeOffers), 12000);                 // แจ้งผู้ที่กำลังพักจากระบบเดิมให้เลือกขยายถึง 3 เดือน
}
bot.on(Events.GuildCreate, g => {
  if (guildRegistryReady) handleGuildJoin(g);
  else pendingGuildEvents.push({ type: "join", guild: g });
});
bot.on(Events.GuildDelete, g => {
  // Discord ส่งสถานะ unavailable ชั่วคราวได้ ไม่ถือว่าออกจากเซิร์ฟเวอร์จริง
  if (g?.unavailable) return;
  if (guildRegistryReady) handleGuildLeave(g);
  else pendingGuildEvents.push({ type: "leave", guild: g });
});
bot.on(Events.GuildAvailable, g => {
  if (guildRegistryReady) handleGuildJoin(g);
  else pendingGuildEvents.push({ type: "join", guild: g });
});
bot.on(Events.ChannelDelete, ch => {
  if (!databaseReady) return;
  q("delete from watch_channels where id=?", [ch.id]).then(loadWatch).catch(e => console.warn("[watch] ลบห้องจากรายการติดตามไม่สำเร็จ:", e.message));
});

const tracked = new Map();
async function isTracked(id) {
  if (tracked.get(id)) return true;
  const ok = !!(await q("select 1 as x from events where msg_id=? limit 1", [id]))[0];
  if (ok) { if (tracked.size > 5000) tracked.clear(); tracked.set(id, true); }
  return ok;
}
// ข้อความสำหรับวิเคราะห์: เนื้อหา + embed แบบ rich (เช่น Tupperbox/ประกาศจากบอท) + ข้อความที่ส่งต่อ ไม่รวมตัวอย่างลิงก์
function captureText(m) {
  const parts = [], embeds = [...(m.embeds || [])];
  const body = m.cleanContent?.trim();
  if (body) parts.push(body);
  for (const snap of m.messageSnapshots?.values?.() || []) {
    const forwarded = snap?.content?.trim();
    if (forwarded) parts.push(`[ข้อความที่ส่งต่อ] ${forwarded}`);
    embeds.push(...(snap?.embeds || []));
  }
  for (const e of embeds) {
    if (e.data?.type && e.data.type !== "rich") continue;
    const text = [e.title, e.description, ...(e.fields || []).map(f => `${f.name}: ${f.value}`), e.footer?.text].filter(Boolean).join(" · ");
    if (text) parts.push(text);
  }
  return parts.join("\n").trim();
}
function sourceOf(m, text) {
  const forumContext = countryForums.forumForMessage(m), th = m.channel.isThread();
  const sourceName = forumContext?.code
    ? `ประเทศ ${forumContext.country || forumContext.code} (${forumContext.code}) · ${m.channel.name}`
    : forumContext?.isWorld
      ? `สถานการณ์โลก · ยังไม่ระบุประเทศ · ${m.channel.name || "Forum สถานการณ์โลก"}`
      : (th && m.channel.parent?.type !== ChannelType.GuildForum ? m.channel.parent?.name : m.channel.name) || "?";
  const sourceText = forumContext?.code
    ? `[ประเทศ ${forumContext.country || forumContext.code} (${forumContext.code})] ${text}`
    : forumContext?.isWorld ? `[สถานการณ์โลก / ยังไม่ระบุประเทศ] ${text}` : text;
  return { forumContext, sourceName, content: sourceText.slice(0, MAX_MESSAGE_CHARS) };
}
// แก้ไขข้อความที่ยังไม่ถูกวิเคราะห์: ใช้เนื้อหาล่าสุด (ข้อความที่วิเคราะห์ไปแล้วไม่ถูกเขียนทับ)
bot.on(Events.MessageUpdate, async (_old, updated) => {
  try {
    if (!databaseReady) return;
    const m = updated.partial ? await updated.fetch() : updated;
    if (m.guildId !== E.GUILD_ID || !m.author || m.author.id === bot.user.id || (m.author.bot && E.READ_BOTS !== "true")) return;
    if (m.mentions?.users?.has(bot.user.id)) return;
    const text = captureText(m);
    if (!text || !isWatched(m) || !(await isTracked(m.id))) return;
    const { content } = sourceOf(m, text);
    const queued = buf.find(row => row[4] === m.id);
    if (queued) queued[2] = content;
    else await q("update events set content=? where msg_id=? and analyzed=0", [content, m.id]);
  } catch (e) {
    console.error("[message-update] ประมวลผลข้อความที่แก้ไขไม่สำเร็จ:", e?.stack || e);
  }
});
bot.on(Events.MessageCreate, async m => {
  if (!databaseReady || m.guildId !== E.GUILD_ID || m.author.id === bot.user.id) return;
  // Enqueue an Ani mention before the asynchronous access-policy lookup. The
  // preflight itself runs inside Ani's FIFO worker, so event arrival order is kept.
  if (m.mentions?.users?.has(bot.user.id)) {
    await ani.handleMessage(m, async () => {
      const policy = await serverAccess.getGuildPolicy(m.guildId);
      if (policy.blocked || policy.error) return false;
      ra.onMessage(m);
      if (m.author.bot && E.READ_BOTS !== "true") return false;
      return true;
    });
    return; // คำถามกับอานีไม่ถูกนำไปปนกับข้อความสำหรับวิเคราะห์เศรษฐกิจ
  }
  try {
    const policy = await serverAccess.getGuildPolicy(m.guildId);
    if (policy.blocked || policy.error) return;
    ra.onMessage(m);                                                    // ระหว่างล็อกการพิมพ์: ใส่ยศ NoText ให้ผู้ที่ยังไม่มีทันที (ทุกห้อง)
    if (m.author.bot && E.READ_BOTS !== "true") return;
    const text = captureText(m);
    if (!text || !isWatched(m)) return;
    const { forumContext, sourceName, content } = sourceOf(m, text);
    if (tracked.size > 5000) tracked.clear();
    tracked.set(m.id, true);
    noteMember(m.author, m.member?.displayName);
    treasury.onRpMessage(m, forumContext?.code || null).catch(e => console.error("[treasury] ประมวลผลข้อความโรลไม่สำเร็จ:", e?.stack || e));
    buf.push([sourceName, m.member?.displayName || m.author.username,
      content, m.author.id, m.id, m.reference?.messageId || null, m.channelId]);
  } catch (e) {
    console.error("[message-create] ประมวลผลข้อความไม่สำเร็จ:", e?.stack || e);
  }
});
for (const [ev, t] of [[Events.MessageReactionAdd, 1], [Events.MessageReactionRemove, -1]]) {
  bot.on(ev, async (r, u) => {
    try {
      if (!databaseReady || u.bot || r.message.guildId !== E.GUILD_ID) return;
      const policy = await serverAccess.getGuildPolicy(r.message.guildId);
      if (policy.blocked || policy.error || !(await isTracked(r.message.id))) return;
      rbuf.push([t, r.message.id, u.id, r.emoji.name || r.emoji.id]);
      if (t === 1 && !u.partial) noteMember(u, null);
    } catch (e) { console.error("reaction:", e.message); }
  });
}

// ---------- ผู้ช่วยส่วนตัว (/agent): รันคำสั่งของบอทแทนผู้ใช้ ผ่านตัวจัดการและด่านสิทธิ์เดียวกับที่ผู้ใช้พิมพ์เอง ----------
let agentCatalog = null;
const getAgentCatalog = () => (agentCatalog ||= buildCatalog(COMMANDS_WITH_VISIBILITY.map(c => c.toJSON())));
async function runCommandAsUser(base, prepared) {
  const call = prepared.call, path = [call.command, call.group, call.subcommand].filter(Boolean).join(" ");
  try {
    if (!databaseReady) return { ok: false, text: "ระบบฐานข้อมูลยังไม่พร้อม" };
    if (ra.isBusy()) return { ok: false, text: ra.maintenanceText() };
    if (base.guildId !== E.GUILD_ID) return { ok: false, text: "คำสั่งนี้ใช้ได้เฉพาะในเซิร์ฟเวอร์หลักของ AWB" };
    const policy = await serverAccess.getGuildPolicy(base.guildId);
    const decision = serverAccess.guildInteractionDecision(base.guildId, base.user?.id, call.command, policy);
    if (!decision.allowed) return { ok: false, text: decision.message };
    const { facade, replies } = createCommandFacade(base, call, { users: await resolveUsers(base, call) });
    console.log(`[agent-cmd] ${base.user?.tag || base.user?.id} (${base.user?.id}) /${path}`);
    let timer;
    const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("คำสั่งใช้เวลานานเกิน 100 วินาที")), 100_000); });
    try { await Promise.race([withTimeBudget(90_000, () => onCommand(facade)), timeout]); } finally { clearTimeout(timer); }
    return { ok: true, text: summarizeReplies(replies) };
  } catch (e) {
    console.error(`[agent-cmd] /${path}:`, e?.message || e);
    return { ok: false, text: `คำสั่งล้มเหลว: ${String(e?.message || e).slice(0, 300)}` };
  }
}
agentActions.setCommandRunner({ catalog: getAgentCatalog, run: runCommandAsUser });

bot.on(Events.InteractionCreate, async i => {
  const interactionStartedAt = Date.now();
  let policyElapsedMs = 0;
  let ackElapsedMs = 0;
  try {
    // Autocomplete ไม่มี deferReply ตามข้อกำหนด Discord: ทำเฉพาะเซิร์ฟเวอร์หลัก
    // และไม่เรียก D1 gate เพราะไม่มี side effect; คำสั่งจริงยังผ่าน gate ด้านล่างเสมอ
    if (i.isAutocomplete?.()) {
      if (!databaseReady || i.guildId !== E.GUILD_ID) return await i.respond([]).catch(() => {});
      if (ra.isBusy()) return await i.respond([]).catch(() => {});
      if (i.commandName === "region") await region.autocomplete(i);
      else if (i.commandName === "mineral") await minerals.autocomplete(i);
      else if (["union-cooperation", "union-offer"].includes(i.commandName)) await unionCooperation.autocomplete(i);
      else if (["diplomatic-communique", "state-visit"].includes(i.commandName)) await diplomaticRp.autocomplete(i);
      else await acHandler(i);
      return;
    }

    // สำคัญ: ตอบรับ Slash Command ทันที ก่อน network / Cloudflare D1 / policy lookup
    // มิฉะนั้น D1 ที่ช้าจะทำให้ Discord หมดเวลาและผู้ใช้เห็น "กำลังคิด" โดยไม่มีคำตอบ
    if (i.isChatInputCommand?.() && !i.deferred && !i.replied) {
      const commandSub = (() => { try { return i.options.getSubcommand(false); } catch { return ""; } })();
      const adminOnly = ADMIN_CMDS.has(i.commandName) || (i.commandName === "audit" && !["code", "why"].includes(commandSub));
      const deniedAdmin = adminOnly && !hasAdmin(i);
      // รักษาความเป็นส่วนตัวเดิมของคำสั่งแอดมินที่ถูกปฏิเสธ และข้อความช่วง maintenance
      const privateReply = EPH.has(i.commandName) || (i.commandName === "union-agreement" && ["list", "cancel", "cancel-offer"].includes(commandSub)) || deniedAdmin || ra.isBusy() || (i.commandName === "union" && union.isEph(i));
      await i.deferReply(privateReply ? eph : {});
      ackElapsedMs = Date.now() - interactionStartedAt;
    }
    // แบบฟอร์มคลังมีการเรียก AI/D1 นานเกิน 3 วินาทีได้ ต้องตอบรับ Discord ก่อน (กัน 10062 Unknown interaction)
    if (i.isModalSubmit?.() && i.customId.startsWith("trm:") && !i.deferred && !i.replied) await i.deferReply(eph);

    // ปุ่มเหตุการณ์: ตอบรับก่อนอ่าน D1 เพื่อไม่ให้เกินเส้นตาย 3 วินาทีของ Discord
    if (i.isButton?.() && i.customId.startsWith("ev:") && databaseReady && !ra.isBusy()) await i.deferUpdate();

    // ป้องกันคำสั่ง/ปุ่มที่ค้างอยู่ใน Discord จากการเข้าถึงตารางระหว่าง migration
    if (!databaseReady) {
      const trace = dbErrorCode(databaseStartupError);
      const payload = { content: `ระบบฐานข้อมูลยังไม่พร้อม จึงยังดำเนินการนี้ไม่ได้ (รหัส: ${trace}) กรุณาแจ้งผู้ดูแลระบบ`, allowedMentions: { parse: [] } };
      if (i.deferred || i.replied) return await i.editReply(payload).catch(() => {});
      return await i.reply({ ...payload, ...eph }).catch(() => {});
    }

    // ด่านกลาง: ทุกคำสั่ง ปุ่ม และเมนูในเซิร์ฟเวอร์ที่บล็อก/ไม่รองรับจะถูกปฏิเสธก่อนเข้าระบบย่อย
    if (i.guildId) {
      const policyStartedAt = Date.now();
      const policy = await serverAccess.getGuildPolicy(i.guildId);
      policyElapsedMs = Date.now() - policyStartedAt;
      const commandName = i.isChatInputCommand?.() ? i.commandName : "";
      const decision = serverAccess.guildInteractionDecision(i.guildId, i.user?.id, commandName, policy);
      if (!decision.allowed) {
        const payload = { content: decision.message, ...eph };
        if (i.deferred && i.isChatInputCommand?.()) return await i.editReply(payload).catch(() => {});
        if (i.deferred || i.replied) return await i.followUp(payload).catch(() => {});
        return await i.reply(payload).catch(() => {});
      }
    }
    // ปุ่ม เมนู และแบบฟอร์มใช้งานได้ตามสิทธิ์ปกติ การอบรมไม่ใช่เงื่อนไขเข้าถึง

    // ระหว่างวิเคราะห์ใหม่ทั้งระบบ: ทุกคำสั่ง ปุ่ม เมนู ปิดหมด (เหลือเฉพาะ /reanalyze)
    if (ra.isBusy() && !(i.isChatInputCommand?.() && ["reanalyze", "serveradmin"].includes(i.commandName))) {
      if (i.deferred) return await i.editReply({ content: ra.maintenanceText() }).catch(() => {});
      return await i.reply({ content: ra.maintenanceText(), ...eph }).catch(() => {});
    }
    if (i.isButton()) {
      const [kind, act, arg] = i.customId.split(":");
      console.log(`[btn] ${i.user?.tag || i.user?.id} (${i.user?.id}) ${i.customId}`);
      if (kind === "agent") return await agent.onButton(i);
      if (kind === "rc") return await recheck.onButton(i, act, arg);
      if (kind === "ev") return await events.onButton(i, act, arg);
      if (kind === "coop") return await coop.onButton(i, act, arg);
      if (kind === "tk") return await tickets.onButton(i, act, arg);
      if (kind === "atk") return await attack.onButton(i);
      if (kind === "rest") return await rest.onButton(i, act, arg);
      if (kind === "ec") return await economy.onButton(i, act, ...i.customId.split(":").slice(2));
      if (kind === "tr") return await treasury.onButton(i, act, arg);
      if (kind === "ct" && (i.guildId === E.GUILD_ID || !i.guildId)) return await onContract(i, act, arg);
      if (kind === "fc" && (i.guildId === E.GUILD_ID || !i.guildId)) return await featc.onButton(i, act);
      if (kind === "cm" && (i.guildId === E.GUILD_ID || !i.guildId)) return await commerce.onButton(i, act, arg);
      if (kind === "learn") return await training.onButton(i, act, arg);
      if (kind === "ut") return await union.onTreasuryButton(i, act, arg);
      if (kind === "uc") return await unionCooperation.onButton(i, act, arg);
      return;
    }
    if (i.isModalSubmit?.() && i.customId.startsWith("agent:key:")) return await agent.onModal(i);
    if (i.isModalSubmit?.() && i.customId.startsWith("learn:")) return await training.onModal(i);
    if (i.isModalSubmit?.() && i.customId.startsWith("trm:")) return await treasury.onModal(i);
    if (i.isStringSelectMenu?.() && i.customId.startsWith("rg:")) return await region.onSelect(i);
    if (i.isStringSelectMenu?.() && i.customId.startsWith("ec:")) return await economy.onSelect(i);
    if (!i.isChatInputCommand()) return;
    if (i.guildId !== E.GUILD_ID && i.commandName !== "serveradmin") {
      // v5.0.6: คำสั่งถูก defer ไปแล้วด้านบน ต้องตอบเสมอ ไม่เช่นนั้นผู้ใช้เห็น "กำลังคิด" ค้าง
      if (i.deferred && !i.replied) await i.editReply({ content: "คำสั่งนี้ใช้ได้เฉพาะในเซิร์ฟเวอร์หลักของ AWB", allowedMentions: { parse: [] } }).catch(() => {});
      return;
    }
    const t0 = Date.now(), sub = (() => { try { return i.options.getSubcommand(false) || ""; } catch { return ""; } })();
    // Agent prompts may contain private text or credentials: never copy option values into logs.
    const opts = ["agent", "ผู้ช่วย"].includes(i.commandName) ? "" : (i.options?.data || []).flatMap(o => o.options ? o.options : [o]).map(o => `${o.name}=${String(o.value ?? "").replace(/\s+/g, " ").slice(0, 60)}`).join(" ");
    console.log(`[cmd] ${i.user?.tag || i.user?.id} (${i.user?.id}) /${i.commandName}${sub ? " " + sub : ""}${opts ? " " + opts : ""} | ack=${ackElapsedMs}ms policy=${policyElapsedMs}ms`);
    // v5.0.6: กันค้าง "กำลังคิด": หากเกิน 25 วินาทียังไม่ตอบ แจ้งผู้ใช้ว่ากำลังประมวลผล (คำตอบจริงจะมาแทนที่ข้อความนี้)
    const watchdog = setTimeout(() => {
      if (i.deferred && !i.replied) i.editReply({ content: "กำลังประมวลผล ใช้เวลานานกว่าปกติเล็กน้อย กรุณารอสักครู่ ผลจะแสดงที่ข้อความนี้", allowedMentions: { parse: [] } }).catch(() => {});
    }, 25000);
    // เพดานเวลาสูงสุดของคำสั่ง: หากตัวจัดการค้างจริง (เช่น ผู้ให้บริการภายนอกไม่ตอบ) ต้องแจ้งผู้ใช้เสมอ
    // ผลจริงที่มาถึงทีหลังจะเขียนทับข้อความนี้เอง จึงไม่ยกเลิกงานที่ยังทำอยู่
    // /agent ทำงานหลายขั้นและรายงานความคืบหน้าเอง (token ของ interaction ใช้ได้ 15 นาที) จึงมีเพดานแยก
    const isAgentCmd = ["agent", "ผู้ช่วย"].includes(i.commandName);
    const hardLimitMs = isAgentCmd ? 840_000 : Math.max(30_000, Math.min(600_000, Number(E.COMMAND_HARD_TIMEOUT_MS) || 120_000));
    const hardTimer = setTimeout(() => {
      if (i.deferred && !i.replied) {
        console.error(`[cmd-timeout] /${i.commandName}${sub ? " " + sub : ""} ยังไม่ตอบหลัง ${Math.round(hardLimitMs / 1000)} วินาที`);
        i.editReply({ content: `คำสั่ง /${i.commandName}${sub ? " " + sub : ""} ใช้เวลานานผิดปกติ (เกิน ${Math.round(hardLimitMs / 1000)} วินาที) อาจเป็นเพราะบริการภายนอกหรือฐานข้อมูลตอบช้า กรุณาลองใหม่อีกครั้ง หากเกิดซ้ำให้แจ้งผู้ดูแลระบบพร้อมรหัส CMD_TIMEOUT`, allowedMentions: { parse: [] } }).catch(() => {});
      }
    }, hardLimitMs);
    // งบเวลาการเรียก AI ของคำสั่งนี้ต้องหมดก่อนเพดานเสมอ เพื่อให้ผู้ใช้ได้ข้อความสาเหตุที่ชัดเจนแทน CMD_TIMEOUT
    const aiBudgetMs = isAgentCmd ? hardLimitMs - 30_000 : Math.max(15_000, hardLimitMs - 20_000);
    try { await withTimeBudget(aiBudgetMs, () => onCommand(i)); } finally { clearTimeout(watchdog); clearTimeout(hardTimer); }
    if (i.deferred && !i.replied) {
      console.error(`[cmd-route] /${i.commandName}${sub ? " " + sub : ""} ออกจาก onCommand โดยไม่มีการตอบกลับ`);
      await i.editReply({ content: "ระบบรับคำสั่งแล้ว แต่ยังไม่มีผลลัพธ์จากตัวจัดการ (CMD_NO_FINAL_REPLY) กรุณาแจ้งผู้ดูแลระบบ", allowedMentions: { parse: [] } }).catch(() => {});
    }
    console.log(`[cmd] /${i.commandName}${sub ? " " + sub : ""} เสร็จใน ${Date.now() - t0}ms (รวมรับคำสั่ง ${Date.now() - interactionStartedAt}ms)`);
  } catch (e) {
    console.error("interaction:", e?.stack || e?.message || e);
    if (i.isChatInputCommand?.() && i.deferred) {
      // งบเวลา AI หมด = บอกสาเหตุตรง ๆ แทนข้อความกว้าง ๆ
      await i.editReply({ content: e?.budget ? e.message : "ระบบใช้เวลาประมวลผลเกินกำหนดหรือบริการฐานข้อมูลขัดข้อง กรุณาลองอีกครั้งในภายหลัง", allowedMentions: { parse: [] } }).catch(() => {});
    } else if (i.isButton?.() || i.isStringSelectMenu?.() || i.isModalSubmit?.()) {
      const failed = { content: "ระบบไม่สามารถดำเนินการได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง หรือแจ้งผู้ดูแลระบบ", ...eph };
      // ยังไม่ได้ตอบ = reply · แบบฟอร์มที่ defer ไว้ = editReply (ไม่ให้ค้าง "กำลังคิด") · อื่น ๆ = followUp
      const send = !i.deferred && !i.replied ? i.reply(failed)
        : i.isModalSubmit?.() && i.deferred && !i.replied ? i.editReply({ content: failed.content }) : i.followUp(failed);
      send.catch(() => {});
    }
  }
});

cron.schedule("0 * * * *", G(ensureDaily), { timezone: TZN });           // วิเคราะห์ทุกต้นชั่วโมง
setInterval(G(events.tick), 10 * 60e3);                                   // สุ่มเหตุการณ์ตามแผน (รัฐ/หลายประเทศ/ทุกประเทศ) ตรวจทุก 10 นาที
setInterval(G(phases.tick), 60e3);
setInterval(G(union.tickTreasury), 60e3);                           // เรียกเก็บค่าธรรมเนียมสหภาพตามรอบปีอนิจิน (ต้องได้รับความยินยอมก่อน)
setInterval(G(agent.tickReminders), 60e3);
setInterval(G(agentRuntime.tickAgentRuntime), 15e3);                 // Persistent Personal Agent queue: daily routines and concurrent jobs
setInterval(G(unionCooperation.tick), 10 * 60e3);                     // หมดอายุและปิดแผ่นสัญญาร่วมของสหภาพ
setInterval(G(treasury.sweepPending), 60e3);
setTimeout(G(() => cleanupInboxes()), 20e3);                                // ลบช่องส่วนตัวที่บอทเคยสร้างเกินจำเป็น (ครั้งแรกหลังอัปเดต)
setInterval(G(() => cleanupInboxes()), 10 * 60e3);                               // แล้วลบช่องที่หมดอายุทุก 10 นาที
setTimeout(G(() => treasury.promptTick()), 45e3);                              // ส่งแบบกรอกเงินในคลัง/ภาษี/งบประมาณประจำปี ให้ผู้ที่ยังไม่กรอก ทันทีหลังบอทเริ่มทำงาน
setInterval(G(() => treasury.promptTick()), 3600e3);                            // แล้วทวงซ้ำเป็นระยะ (แต่ละคนไม่เกิน 1 ครั้งต่อ 3 วัน)                                    // โรลที่ใช้เงินแล้วไม่กดยืนยันภายในเวลาที่กำหนด = ไม่เกิด ไม่มีผล
setInterval(G(region.loadRegions), 10 * 60e3);
cron.schedule("2 0,12 * * *", G(() => economy.tick()), { timezone: TZN });          // 1 ไตรมาสอนิจิน = 12 ชั่วโมงจริง (1 ปีอนิจิน = 2 วัน)
cron.schedule("12 0,12 * * *", G(() => treasury.tick()), { timezone: TZN });        // v5.4 รายงานเงินในคลังอัตโนมัติ (หลังรอบเศรษฐกิจรายวัน)        // เศรษฐกิจประเทศ: 1 วัน = 1 ไตรมาส (สูตรล้วน ไม่เรียก AI)
setTimeout(G(() => economy.tick()), 120000);
setTimeout(G(() => treasury.tick()), 240000);                                   // ตามให้ทันถ้าบอทปิดอยู่ (ไม่ซ้ำภายในวันเดียวกัน)                                  // ตามให้ทันถ้าบอทปิดอยู่ตอนเที่ยงคืน (ไม่ซ้ำภายในวันเดียวกัน)
setInterval(G(region.tick), 3 * 3600e3);
setInterval(G(contractMod.tick), 6 * 3600e3);
setInterval(G_ALWAYS(ra.tick), 60e3);                                       // วิเคราะห์ใหม่ทั้งระบบ: ประกาศ/เริ่ม/หยุดพัก/ทำต่อ (เดินต่อได้แม้ระบบอื่นหยุดอยู่)
setTimeout(G_ALWAYS(ra.tick), 20000);
setInterval(G(coop.tick), 10 * 60e3);                                       // หมดอายุ/เตือนข้อเสนอความร่วมมือ
setInterval(G(worldbank.tick), 30 * 60e3);                                    // ธนาคารโลกทบทวนพื้นฐานเศรษฐกิจทุก 6-8 วัน
setTimeout(G(worldbank.tick), 5 * 60e3);
setInterval(G(drift.tick), drift.DRIFT_MIN * 60e3);                          // ความผันผวนระหว่างรอบ และการอ่อนตัวเมื่อเงียบนาน
setTimeout(G(drift.tick), 3 * 60e3);                                         // ทยอยปรับค่าเงินตามเฟสทุกนาที
setInterval(G(recheck.monthlyTick), 5 * 60e3);                         // ประเมินสมดุลทุกเดือน ส่งข้อเสนอส่วนตัวให้ Admin ยืนยัน
setTimeout(G(recheck.monthlyTick), 60e3);                                    // ตรวจรอบเดือนเมื่อบอตเริ่มทำงาน
phases.onApplied(async () => {
  try { await feed.refreshBoard(); } catch (e) { console.warn("[phases] รีเฟรชกระดานไม่สำเร็จ:", e.message); }
  try { await admin.checkAlerts(); } catch (e) { console.warn("[phases] ตรวจการแจ้งเตือนไม่สำเร็จ:", e.message); }
});
setInterval(G(gold.tickGold), 30 * 60e3);
setTimeout(G(gold.tickGold), 120000);
// v5.0 ตลาดการค้าโลก: หมดอายุรายการ/ดีล ประกาศรายวัน และแจ้งเตือนโปรโมชั่นลงช่องอัตโนมัติ
setInterval(G(commerce.tick), 10 * 60e3);
setTimeout(G(commerce.tick), 240000);
// v5.0 สัญญาฉบับ 5.0: ส่งให้ทุกคนย้อนหลังครั้งเดียว และเตือนผู้ยังไม่ยอมรับเป็นระยะ
setInterval(G(featc.tick), 6 * 3600e3);
setTimeout(G(featc.autoRollout), 240000);
setInterval(G(bw.tick), 15 * 60e3);                                   // v5.2 ฟองสบู่ลับ + แผนลดค่าเงินลับ (ทุก 15 นาที)
setTimeout(G(bw.tick), 300000);
let loginError = null;
http.createServer((req, res) => {
  if (String(req.url || "").split("?", 1)[0] === "/ready") {
    const ready = databaseReady && bot.isReady();
    res.statusCode = ready ? 200 : 503;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ ready, databaseReady, discordReady: bot.isReady(), loginError, databaseError: databaseReady ? null : (databaseStartupError ? dbErrorCode(databaseStartupError) : null) }));
    return;
  }
  res.statusCode = 200;
  res.end("ok");
}).listen(E.PORT || 3000);
process.on("unhandledRejection", e => console.error(e));
process.on("SIGTERM", async () => { await flush().catch(() => {}); process.exit(0); });
// เข้าสู่ระบบ Discord: แจ้งสาเหตุให้ชัด และลองใหม่เองเมื่อไม่สำเร็จ (เดิมถ้าล้มเหลว เว็บยังตอบ ok แต่บอทออฟไลน์เงียบ ๆ)
async function loginDiscord(attempt = 1) {
  const token = String(E.DISCORD_TOKEN || "").trim().replace(/^["']|["']$/g, "").replace(/^Bot\s+/i, "");
  console.log(`[login] กำลังเชื่อมต่อ Discord (ครั้งที่ ${attempt}) | token ${token ? "ตั้งค่าแล้ว" : "ไม่ได้ตั้งค่า DISCORD_TOKEN"}`);
  // ถามก่อนว่า Discord รับคำขอไหม: ถ้ายังบล็อกอยู่ ห้ามล็อกอิน ให้รอจนครบ retry-after
  const check = await fetch("https://discord.com/api/v10/gateway/bot", { headers: { Authorization: `Bot ${token}` }, signal: AbortSignal.timeout(15000) })
    .catch(e => { console.error(`[login-check] ติดต่อ Discord ไม่ได้: ${e.cause?.code || e.message}`); return null; });
  if (check) console.log(`[login-check] HTTP ${check.status} | retry-after=${check.headers.get("retry-after") ?? "-"}`);
  if (!check || !check.ok) {
    loginError = check ? `HTTP ${check.status}` : "NETWORK";
    const retryAfter = Number(check?.headers.get("retry-after")) || 0;
    const wait = retryAfter ? retryAfter + 10 : check?.status === 401 ? 900 : Math.min(900, 30 * 2 ** Math.min(attempt - 1, 5));
    if (check?.status === 401) console.error("[login] โทเคนไม่ถูกต้อง: ออกโทเคนใหม่แล้วใส่ใน DISCORD_TOKEN");
    console.log(`[login] จะลองใหม่เองใน ${Math.ceil(wait)} วินาที (ไม่ต้อง Deploy หรือ Restart)`);
    setTimeout(() => loginDiscord(attempt + 1), wait * 1000);
    return;
  }
  const slow = setTimeout(() => {
    if (!bot.isReady()) console.error("[login] ผ่านไป 60 วินาทีแล้วยังเชื่อมต่อไม่ได้: อาจถูก Discord จำกัดการเชื่อมต่อ (429) หรือเครือข่ายของโฮสต์มีปัญหา");
  }, 60000);
  slow.unref?.();
  bot.login(token).then(() => { loginError = null; }).catch(e => {
    clearTimeout(slow);
    loginError = String(e?.code || e?.message || e);
    const hint = /TokenInvalid|invalid token/i.test(loginError) ? "โทเคนผิดหรือถูกรีเซ็ต: ออกโทเคนใหม่ใน Developer Portal แล้วใส่ใน DISCORD_TOKEN"
      : /disallowed intents/i.test(String(e?.message)) ? "เปิด Message Content Intent ใน Developer Portal > Bot"
      : "ตรวจเครือข่ายของโฮสต์และสถานะ Discord";
    const wait = Math.min(900, 30 * 2 ** Math.min(attempt - 1, 5));
    console.error(`[login] เข้าสู่ระบบไม่สำเร็จ (${loginError}): ${hint} | ลองใหม่ใน ${wait} วินาที`);
    setTimeout(() => loginDiscord(attempt + 1), wait * 1000);
  });
}
bot.on(Events.Error, e => console.error("[discord]", e?.message || e));
bot.on(Events.ShardDisconnect, ev => console.error(`[discord] หลุดการเชื่อมต่อ รหัส ${ev?.code}`));
bot.rest.on("rateLimited", r => console.warn(`[discord] Rate limit route=${r.route} scope=${r.scope || "unknown"} global=${!!r.global} รอ ${r.retryAfter}ms`));
bot.rest.on("invalidRequestWarning", r => console.warn(`[discord] INVALID REQUEST WARNING: ${r.count} ครั้งในหน้าต่าง 10 นาที · เหลือเวลา ${Math.ceil(r.remainingTime / 1000)} วินาที`));
loginDiscord();

// สำหรับการทดสอบอัตโนมัติ
export const _test = { processRun, runAnalysis, collect };

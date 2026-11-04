import http from "http";
import crypto from "crypto";
import { createSerialQueue } from "./analysis-queue.js";
import { ANALYSIS_BATCH_SIZE, MAX_ACCEPTED_EVENTS_PER_CURRENCY, MAX_ACCEPTED_EVENTS_PER_RUN, MAX_MESSAGES_PER_SOURCE, MAX_MESSAGES_PER_RUN, MAX_GLOBAL_EVENT_OFFERS_PER_TICK, analysisSlotKey, chunkCurrencies, takePerKey, MAX_MESSAGE_CHARS, ISSUE_CHUNK_CHARS, ANALYSIS_AI_CONCURRENCY, URGENT_AI_CONCURRENCY, isUrgentKey, urgentKey } from "./analysis-policy.js";
import cron from "node-cron";
import { Client, GatewayIntentBits, Partials, Events, MessageFlags, ChannelType, EmbedBuilder, AttachmentBuilder,
  ActionRowBuilder, ButtonBuilder, ButtonStyle, SlashCommandBuilder, PermissionFlagsBits } from "discord.js";
import { ctx, E, ADMIN, eph, FX, TZN, ALERT_PCT, OFFER_HOURS, CONTRACT_HOURS, CONTRACT_VERSION, COL, sleep, clamp, fmt, p8, rd, pct, sgn, dir, today, sq, sqlTime, unix, foot, rows, UPCAP, DOWNCAP, ROLE_W, PUBLIC_W, MAX_REACT_MSGS, ROLE_TH, norm, SUP, OPP, q, getMeta, setMeta, chartURL, lineURL, barURL, donutURL, statURL, histPts, askAI, promptIssues, promptBatch, decide, rowSQL, dm, announce, routeMessage, broadcastRoute, withGuildContext } from "./lib.js";
import { AI_OPTS_NORMAL, AI_OPTS_URGENT, setAIMode } from "./lib.js";
import { ensureSchema } from "./schema.js";
import { filterInput, rebuild, chunkInput, mergeIssues, cleanIssue } from "./chatfilter.js";
import { chunkHistoricalItems, requestHistoryAIPieceAdaptive, expandHistoryReviewDocuments } from "./history-ai.js";
import { newsStories, formatNewsStories, formatWorldEvents } from "./news-format.js";
import * as economy from "./economy.js";
import { assessRemedies, applyRemedies } from "./remedy.js";
import * as gold from "./gold.js";
import * as union from "./union.js";
import * as admin from "./admin.js";
import * as multi from "./multi.js";
import * as roles from "./roles.js";
import * as community from "./community.js";
import * as autos from "./auto.js";
import * as panels from "./panels.js";
import * as insights from "./insights.js";
import { autocomplete as acHandler, multiOpt } from "./targets.js";
import { reserveGeneratedEvent, releaseGeneratedEvent, ensureGlobalEventOccurrence, seedGlobalEventLibrary } from "./event-catalog.js";
import { groupAcceptedGlobalEvents, sourceEventIdsForCurrency, selectGlobalEventRecipients } from "./global-event-library.js";
import { chunkD1Rows } from "./d1-batching.js";
// ================= สัญญารับรองอัตราแลกเปลี่ยน (แก้ข้อความได้ที่นี่) =================
const CONTRACT_TEXT = `**สัญญารับรองอัตราแลกเปลี่ยนสำหรับการโรลเพลย์ · ธนาคารโลกอนิจิน (AWB)**
คู่สัญญา: เจ้าของสกุลเงิน และ AWB
1. **ขอบเขตการยอมรับ** คู่สัญญายอมรับข้อมูลสกุลเงิน อัตราแลกเปลี่ยน และสถานะทางเศรษฐกิจที่เผยแพร่ในระบบ AWB เป็นข้อมูลอ้างอิงสำหรับการดำเนินบทบาทสมมติร่วมกัน
2. **วิธีอ้างอิงอัตราแลกเปลี่ยน** ใช้อัตราล่าสุดที่ปรากฏในระบบ (คำสั่ง /rate และเว็บไซต์ AWB) ณ เวลาที่ใช้ในการโรลเพลย์ ทุกสกุลเงินเทียบกับดอลลาร์สหรัฐ (USD) ซึ่งเป็นสกุลเงินกลาง
3. **ผลผูกพันภายในโรลเพลย์** การยอมรับนี้มีผลต่อการดำเนินบทบาทสมมติระหว่างคู่สัญญาเท่านั้น มิใช่การรับรองมูลค่าหรือสถานะทางกฎหมายในโลกแห่งความเป็นจริง
4. **การเปลี่ยนแปลงในอนาคต** ข้อมูลดังกล่าวอาจเปลี่ยนแปลงตามสถานการณ์ของโลกโรลเพลย์ ทั้งแข็งค่า อ่อนค่า ทรงตัว หรือสูญเสียมูลค่าทั้งหมด โดยทุกการเปลี่ยนแปลงมีบันทึกเหตุผลและตรวจสอบย้อนหลังได้
5. **การแก้ไขข้อพิพาท** แจ้งผู้ดูแลระบบ AWB พร้อมหลักฐาน ผู้ดูแลระบบจะพิจารณาและแจ้งผล หากมีการแก้ไขอัตราแลกเปลี่ยน จะบันทึกไว้ในบันทึกการตรวจสอบ
6. **การสิ้นสุดข้อตกลง** สิ้นสุดเมื่อสกุลเงินถูกยกเลิก หรือเมื่อฝ่ายใดฝ่ายหนึ่งแจ้งผู้ดูแลระบบเพื่อยุติ โดยไม่กระทบบันทึกการเปลี่ยนแปลงที่เกิดขึ้นแล้ว
7. **ไม่เกี่ยวข้องกับเหตุการณ์หรือประกาศใด** สัญญานี้ไม่ผูกกับเหตุการณ์ ประกาศ หรือข้อเสนอใดโดยเฉพาะ **การยอมรับสัญญาไม่ถือเป็นการยอมรับเหตุการณ์** เหตุการณ์ทุกรายการต้องได้รับการยอมรับแยกต่างหาก
8. **การยอมรับ** มีผลเมื่อคู่สัญญากดปุ่มยอมรับด้วยบัญชีของตนเองเท่านั้น การส่งหรืออ่านข้อความไม่ถือเป็นการยอมรับ`;

// ================= เหตุการณ์ที่สร้างโดย AI และจัดการผ่าน event-catalog.js =================
const STATUS = { accepted: "ได้รับการยอมรับแล้ว", declined: "ถูกปฏิเสธแล้ว", expired: "สิ้นสุดระยะเวลาตอบรับแล้ว" };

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

const publicReason = (value, limit = 500) => String(value || "")
  .replace(/(?:\s*[·|]\s*)?ผลกระทบตกค้างจากเหตุการณ์ก่อนหน้า[^\n]*/g, "")
  .trim().slice(0, limit);

async function rateEmbed(c) {
  const hs = await histPts(c.code, 30), pts = hs.map(h => h.rate), last = hs.at(-1), zero = !(c.rate > 0);
  const d = pts.length > 1 ? pct(c.rate, pts.at(-2)) : 0, tr = pts.length > 1 ? pct(c.rate, pts[0]) : 0;
  const latestReason = publicReason(last?.reason);
  const e = new EmbedBuilder().setColor(zero ? COL.gray : d >= 0 ? COL.up : COL.down)
    .setTitle(`รายงานอัตราแลกเปลี่ยน · ${c.code} (${c.name})`)
    .setDescription(`**อัตราแลกเปลี่ยนปัจจุบัน**\n# ${fmt(c.rate)} USD` +
      (zero ? "\nสกุลเงินนี้สูญเสียมูลค่าทั้งหมด" : `\n1 USD เท่ากับ ${fmt(1 / c.rate)} ${c.code}`) +
      (c.kind === "gold" ? "\nราคาตลาดโลกจริง (ต่อทรอยออนซ์) · ดูราคาท้องถิ่นด้วย /gold price" : c.locked ? "\nสถานะ: ผู้ดูแลระบบกำหนดอัตราคงที่" : ""))
    .addFields(
      { name: "การเปลี่ยนแปลงเมื่อเทียบกับรอบก่อนหน้า", value: `${dir(d)} ${sgn(d)}`, inline: true },
      { name: "แนวโน้ม (30 รายการล่าสุด)", value: `${dir(tr)} ${sgn(tr)}`, inline: true },
      { name: "ประเทศ", value: c.country || "-", inline: true });
  if (c.owner_id) e.addFields({ name: "เจ้าของสกุลเงิน", value: `<@${c.owner_id}>`, inline: true });
  if (c.kind === "union") { const ms = await q("select country from union_members where union_code=? and status='active'", [c.code]); if (ms.length) e.addFields({ name: "ประเทศสมาชิก", value: ms.map(m => m.country).join(", ").slice(0, 900) }); }
  if (latestReason) e.addFields({ name: "สรุปการเปลี่ยนแปลงล่าสุด", value: latestReason.slice(0, 500) });
  e.setImage(lineURL(pts.length ? pts : [c.rate], tr >= 0)).setFooter(foot()).setTimestamp();
  if (E.SITE_URL) e.setURL(E.SITE_URL);
  return e;
}

// ================= ห้องที่ระบบอ่านข้อมูล =================
let watchedChannelIds = new Set(), ignoredChannelIds = new Set();
async function loadWatch() {
  const rs = await q("select id,mode from watch_channels");
  watchedChannelIds = new Set(rs.filter(r => r.mode === "watch").map(r => String(r.id)));
  ignoredChannelIds = new Set(rs.filter(r => r.mode === "ignore").map(r => String(r.id)));
}
function isWatched(m) {
  const ch = m.channel, th = ch.isThread(), base = th ? ch.parent : ch;
  const ids = [m.channelId, th ? ch.parentId : null, base?.parentId].filter(Boolean);
  if (ids.some(id => ignoredChannelIds.has(String(id)))) return false;
  return ids.some(id => watchedChannelIds.has(String(id)));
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
async function flush() {
  const rs = buf.splice(0), ms = mbuf.splice(0), rr = rbuf.splice(0);
  try {
    for (const part of chunkD1Rows(rs, 7)) {
      await q(`insert into events (channel,author,content,author_id,msg_id,ref_id,created_at) values ${part.map(() => "(?,?,?,?,?,?,?)").join(",")}`,
        part.flatMap(r => r.slice(0, 6).concat(r[8] || null)));
    }
  } catch (e) { console.error("flush events:", e.message); buf = rs.concat(buf).slice(-2000); }
  // Persist every live watched message independently of the short-lived analysis queue.
  // This archive is the source for complete retrospective AI review.
  try {
    const archiveRows = rs.filter(r => r[4] && r[8]).map(r => [r[4], r[6] || null, r[7] || null, r[0], r[1], r[3] || null, r[2], r[5] || null, r[9] || "", r[8], "live"]);
    for (const part of chunkD1Rows(archiveRows, 11)) {
      await q(`insert into historical_messages (message_id,guild_id,channel_id,channel,author,author_id,content,ref_id,reaction_summary,created_at,source)
        values ${part.map(() => "(?,?,?,?,?,?,?,?,?,?,?)").join(",")}
        on conflict(message_id) do update set content=excluded.content,ref_id=excluded.ref_id,reaction_summary=excluded.reaction_summary`, part.flat());
    }
  } catch (e) { console.error("archive live messages:", e.message); }
  try {
    for (const part of chunkD1Rows(ms, 4)) {
      await q(`insert into members (user_id,username,display_name,mention) values ${part.map(() => "(?,?,?,?)").join(",")} on conflict(user_id) do update set username=excluded.username, display_name=excluded.display_name, updated_at=datetime('now')`, part.flat());
    }
  } catch (e) { console.error("flush members:", e.message); }
  try {
    let k = 0;
    while (k < rr.length) {
      const t = rr[k][0]; let j = k;
      while (j < rr.length && rr[j][0] === t && j - k < 30) j++;
      const group = rr.slice(k, j);
      if (t === 1) {
        for (const part of chunkD1Rows(group, 3)) {
          await q(`insert or ignore into reactions (msg_id,user_id,emoji) values ${part.map(() => "(?,?,?)").join(",")}`, part.flatMap(x => x.slice(1)));
        }
      } else await q(group.map(x => `delete from reactions where msg_id=${sq(x[1])} and user_id=${sq(x[2])} and emoji=${sq(x[3])};`).join("\n"));
      k = j;
    }
  } catch (e) { console.error("flush reactions:", e.message); rbuf = rr.concat(rbuf).slice(-2000); }
}
setInterval(flush, 10000);

let repsCache = null, repsCacheExpiresAt = 0, repsLoadInFlight = null;
async function loadReps() {
  if (repsCache && repsCacheExpiresAt > Date.now()) return repsCache;
  if (repsLoadInFlight) return repsLoadInFlight;
  repsLoadInFlight = (async () => {
    const map = new Map();
    const add = (u, code, role, w) => { if (!map.has(u)) map.set(u, []); map.get(u).push({ code, role, w }); };
    const [owners, representatives] = await Promise.all([
      q("select owner_id,code from currencies where owner_id is not null"),
      q("select user_id,code,role,weight from representatives")
    ]);
    owners.forEach(r => add(r.owner_id, r.code, "owner", ROLE_W.owner));
    representatives.forEach(r => add(r.user_id, r.code, r.role, Number(r.weight) || ROLE_W[r.role] || 1));
    repsCache = map;
    repsCacheExpiresAt = Date.now() + 5000;
    return map;
  })().finally(() => { repsLoadInFlight = null; });
  return repsLoadInFlight;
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

async function collect(run, reps) {
  const alreadyUsed = await q(`select e.id from events e where e.analyzed=0 and e.id<=?
    and exists (select 1 from event_remedy_messages rm where rm.msg_id=e.msg_id) order by e.id`, [run.to_id]);
  const allEvents = await q(`select id,author,author_id,channel,content,msg_id,ref_id,created_at from events e
    where analyzed=0 and id<=? and not exists (select 1 from event_remedy_messages rm where rm.msg_id=e.msg_id)
    order by id`, [run.to_id]);
  const ev = takePerKey(allEvents, e => e.author_id || e.author || "unknown", MAX_MESSAGES_PER_SOURCE, MAX_MESSAGES_PER_RUN);
  // Reactions may arrive after a parent message was consumed. Rehydrate only the
  // parent text as context (never as a new story) so those reactions cannot remain
  // stranded forever in D1 and cannot replay the original message's economic impact.
  const oldReactionParents = await q(`select e.id,e.msg_id,e.author_id,e.author,e.channel,e.content,e.ref_id,e.created_at
    from events e where e.analyzed=1 and e.msg_id is not null
      and exists (select 1 from reactions r where r.msg_id=e.msg_id and r.analyzed=0 and r.created_at<=?)
    order by e.id limit ?`, [run.started_at, MAX_MESSAGES_PER_RUN]);
  const idx = new Map(), items = [], info = new Map(), consumedEventIds = alreadyUsed.map(x => Number(x.id));
  let n = 0, notes = 0, sys = 0;
  for (const e of ev) {
    consumedEventIds.push(Number(e.id));
    if (e.author === "AWB EVENT") { sys++; continue; }       // เหตุการณ์ที่ปรับอัตราไปแล้วไม่ถูกนำมาวิเคราะห์เป็นข่าวซ้ำ (กันการนับซ้ำจนค่าเงินตกต่อ)
    const tag = tagOf(e.author_id, reps);
    n++;
    if (e.channel === "บันทึกสถานการณ์") notes++;
    if (e.msg_id) { idx.set(e.msg_id, n); info.set(e.msg_id, { n, author_id: e.author_id }); }
    const re = e.ref_id && idx.has(e.ref_id) ? ` (ตอบ #${idx.get(e.ref_id)})` : "";
    items.push({ n, content: e.content, author_id: e.author_id, author: e.author, channel: e.channel, ref_id: e.ref_id, created_at: e.created_at, msg_id: e.msg_id, keepAlways: e.channel === "บันทึกสถานการณ์", text: `#${n} [${e.channel}] ${e.author}${tag}${re}: ${e.content}` });
  }
  for (const e of oldReactionParents) {
    const id = Number(e.id);
    if (!Number.isInteger(id) || !e.msg_id) continue;
    consumedEventIds.push(id);
    info.set(e.msg_id, { n: -id, author_id: e.author_id, contextOnly: true, author: e.author, channel: e.channel, content: e.content });
  }
  const selectedIds = [...new Set(consumedEventIds.filter(Number.isInteger))];
  const rx = selectedIds.length
    ? await q(`select msg_id,user_id,emoji from reactions where analyzed=0 and created_at<=?
        and msg_id in (select msg_id from events where id in (${selectedIds.join(",")}) and msg_id is not null)`, [run.started_at])
    : [];
  const by = new Map();
  for (const r of rx) { if (!by.has(r.msg_id)) by.set(r.msg_id, []); by.get(r.msg_id).push(r); }
  // ปฏิกิริยาต่อข้อความเก่าที่เคยถูกวิเคราะห์ไปแล้วจะไม่ถูกนำกลับมาตีความใหม่ (ใช้ข้อมูลครั้งเดียว)
  const uc = new Map(), rlItems = [];
  for (const [id, list] of by) {
    const m = info.get(id);
    if (!m) continue;
    const t = tally(list, m.author_id, reps, uc);
    if (!t.sup.w && !t.opp.w) continue;
    if (m.contextOnly) {
      rlItems.push({ n: m.n, contextOnly: true, text: `↳ ปฏิกิริยารอบใหม่ต่อข้อความเดิมจาก ${String(m.author || "ผู้ใช้").slice(0, 50)} ในช่อง ${String(m.channel || "ไม่ทราบ").slice(0, 50)}: “${String(m.content || "").slice(0, 220)}” · สนับสนุน ${fx(t.sup)} | คัดค้าน ${fx(t.opp)}` });
    } else {
      rlItems.push({ n: m.n, text: `↳ ปฏิกิริยาต่อ #${m.n}: สนับสนุน ${fx(t.sup)} | คัดค้าน ${fx(t.opp)}` });
    }
  }
  return { items, rlItems, consumedEventIds, count: { messages: allEvents.length + alreadyUsed.length, selected: ev.length + alreadyUsed.length,
    deferredMessages: Math.max(0, allEvents.length - ev.length), reactionContext: oldReactionParents.length, used: n, reactions: rx.length, notes, system: sys } };
}

// ================= ผลกระทบทางเศรษฐกิจที่คงค้างข้ามรอบ =================
// ผลตรงของประเด็นใหม่คำนวณครั้งเดียว ส่วนผลคงค้างจะถูกปล่อยตามสูตรที่กำหนดและค่อย ๆ จางลง
async function loadCarryovers(runId, codes) {
  if (!codes.length) return new Map();
  const rs = await q(`select id,code,title,detail,kind,initial_pct,carry_pct,intensity,decay,rounds_left,active,source_event_id,issue_id,source_run_id,origin_at,last_run_id,last_refresh_run_id
    from economic_shocks where active=1 and rounds_left>0
    and code in (${codes.map(sq).join(",")})
    and (last_run_id is null or last_run_id<>?)
    and (source_run_id is null or source_run_id<>?)
    and (last_refresh_run_id is null or last_refresh_run_id<>?) order by id`, [runId, runId, runId]);
  const map = new Map();
  for (const x of rs) { if (!map.has(x.code)) map.set(x.code, []); map.get(x.code).push(x); }
  return map;
}

function carryoverSQL(runId, list, remedies = []) {
  const st = [];
  for (const x of list) {
    const base = clamp(Number(x.intensity) || 0, 0, 1);
    const remedy = remedies.find(r => Number(r.event_id) === Number(x.source_event_id));
    const effective = clamp(base * (remedy ? 1 - Number(remedy.share) : 1), 0, 1);
    const decay = clamp(Number(x.decay) || economy.SHOCK_DECAY, 0.35, 0.95);
    const after = +(effective * decay).toFixed(6);
    const left = Math.max(0, Number(x.rounds_left) - 1);
    const active = left > 0 && after >= 0.02 ? 1 : 0;
    st.push(`update economic_shocks set intensity=${after},rounds_left=${left},active=${active},last_run_id=${runId},updated_at=datetime('now') where id=${Number(x.id)} and active=1 and (last_run_id is null or last_run_id<>${runId});`);
    st.push(`insert or ignore into economic_shock_log (run_id,shock_id,code,pressure_pct,intensity_before,intensity_after,last_refresh_before,rounds_left_before,last_run_id_before) values (${runId},${Number(x.id)},${sq(x.code)},${+(Number(x.carry_pct) * effective).toFixed(4)},${base},${after},${x.last_refresh_run_id == null ? "null" : Number(x.last_refresh_run_id)},${Number(x.rounds_left)},${x.last_run_id == null ? "null" : Number(x.last_run_id)});`);
  }
  return st;
}

// ================= รอบการวิเคราะห์ =================
let scheduledAnalysisCheckRunning = false;
let activeAnalysisLockToken = null;
let activeAnalysisLeaseLost = false;
const ANALYSIS_LEASE_MINUTES = 5;
const ANALYSIS_HEARTBEAT_MS = 60_000;
const analysisQueue = createSerialQueue({
  onError: (error, key) => console.error(`[analysis queue ${key}]`, error?.message || error)
});
let analysisProgress = {
  key: null, kind: null, stage: "idle", startedAt: null, updatedAt: null,
  totalCurrencies: 0, processedCurrencies: 0, totalBatches: 0,
  completedBatches: 0, failedBatches: 0, currentBatch: 0,
  snapshotToId: null, snapshotStartedAt: null, acceptedEventIds: [], consumedEventIds: [], note: "ยังไม่มีงานวิเคราะห์"
};
let scheduledRetryTimer = null;
let scheduledRetryAt = 0;
function scheduleScheduledRetry(recent) {
  const completed = Date.parse(String(recent?.finished_at || recent?.started_at || "").replace(" ", "T") + "Z");
  const target = (Number.isFinite(completed) ? completed : Date.now()) + 2 * 60 * 60_000 + 1500;
  if (scheduledRetryTimer && scheduledRetryAt <= target) return;
  if (scheduledRetryTimer) clearTimeout(scheduledRetryTimer);
  scheduledRetryAt = target;
  scheduledRetryTimer = setTimeout(() => {
    scheduledRetryTimer = null;
    scheduledRetryAt = 0;
    ensureScheduledAnalysis().catch(error => console.error("scheduled cooldown retry:", error?.message || error));
  }, Math.max(1500, target - Date.now()));
  scheduledRetryTimer.unref?.();
}
function updateAnalysisProgress(patch) {
  analysisProgress = { ...analysisProgress, ...patch, updatedAt: Date.now() };
}
function nextAnalysisTime(now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", {
    timeZone: TZN, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  }).formatToParts(now).map(part => [part.type, part.value]));
  const hour = Number(parts.hour), minute = Number(parts.minute);
  let minutesAhead = (2 - (hour % 2)) * 60 - minute;
  if (minutesAhead <= 0) minutesAhead = 120;
  return new Intl.DateTimeFormat("th-TH", { timeZone: TZN, dateStyle: "medium", timeStyle: "short" })
    .format(new Date(now.getTime() + minutesAhead * 60_000));
}
function analysisQueueStatusText(key, backlog = {}) {
  const qState = analysisQueue.status();
  const pos = analysisQueue.positionOf(key);
  const rawProgress = analysisProgress.key === String(key) ? analysisProgress : null;
  const progressFresh = rawProgress && Date.now() - Number(rawProgress.updatedAt || 0) < 2 * 60_000;
  const p = progressFresh ? rawProgress : null;
  const remoteBusy = !!backlog.leaseExpiresAt;
  const activeLocal = Number(qState.active) > 0;
  const pendingLocal = Number(qState.pending) > 0;
  const recoverableRun = backlog.activeRun && ["running", "partial"].includes(backlog.activeRun.status);
  const stageLabels = {
    queued: "รอคิววิเคราะห์",
    waiting_lock: "รอสิทธิ์ประมวลผลจากฐานข้อมูลกลาง",
    collecting: "กำลังรวบรวมข้อมูลรอบนี้",
    analyzing: "กำลังวิเคราะห์ชุดข้อมูล",
    calculating: "กำลังคำนวณผลรายสกุลเงิน",
    committing: "กำลังบันทึกผลและตรวจสอบความครบถ้วน",
    completed: "เสร็จสิ้น",
    partial: "รอกู้คืนรอบที่ทำไม่ครบ",
    no_data: "ไม่มีข้อมูลใหม่ที่ต้องวิเคราะห์",
    cooldown: "ยังไม่ถึงรอบวิเคราะห์ถัดไป",
    error: "เกิดข้อผิดพลาด · งานหยุดเพื่อป้องกันการเขียนข้อมูลซ้ำ",
    idle: "รอรอบที่กำหนด"
  };
  // Never label an active local job as queued merely because its last progress
  // update is stale. A DB row without a live lease is a recovery candidate, not
  // evidence that an analysis is currently running.
  const stage = remoteBusy && !activeLocal && !pendingLocal
    ? "กำลังทำงานบน Worker อื่น"
    : activeLocal
      ? (p ? (stageLabels[p.stage] || "กำลังประมวลผล") : "กำลังประมวลผล · สถานะล่าสุดเกิน 2 นาที แต่ Worker ยังทำงานอยู่")
      : pendingLocal ? "รอคิววิเคราะห์"
        : recoverableRun && !remoteBusy ? "พบรอบค้าง · รอกู้คืน ไม่ได้กำลังวิเคราะห์อยู่"
          : stageLabels[p?.stage] || (pos ? "รอคิววิเคราะห์" : "ไม่มีงานที่กำลังทำ");
  const totalCurrencies = Number(p?.totalCurrencies) || 0;
  const processedCurrencies = Number(p?.processedCurrencies) || 0;
  const totalBatches = Number(p?.totalBatches) || 0;
  const completedBatches = Number(p?.completedBatches) || 0;
  const remaining = Math.max(0, totalCurrencies - processedCurrencies);
  const batchRemaining = Math.max(0, totalBatches - completedBatches);
  const queueLine = qState.activeKey === String(key)
    ? "คำขอนี้: กำลังประมวลผลอยู่"
    : pos ? `คำขอนี้: รอคิวลำดับที่ ${pos}`
      : remoteBusy ? `คำขอนี้: ไม่สร้างงานซ้ำ · D1 มีล็อกกลาง${backlog.activeRun ? ` ของรอบ #${backlog.activeRun.id}` : ""}`
        : "คำขอนี้: ไม่อยู่ในคิวแล้ว";
  const activeLine = qState.activeKey
    ? `งานที่กำลังทำอยู่ในโปรเซสนี้: ${qState.activeKey}`
    : remoteBusy ? (backlog.activeRun
      ? `งานที่กำลังทำใน D1: รอบ #${backlog.activeRun.id} (${backlog.activeRun.key}) · เริ่ม ${backlog.activeRun.started_at || "ไม่ทราบเวลา"}${backlog.leaseHeartbeatAt ? ` · Heartbeat ${backlog.leaseHeartbeatAt}` : ""} · Lock ถึง ${backlog.leaseExpiresAt}`
      : `D1 มีล็อกวิเคราะห์ใช้งานอยู่ถึง ${backlog.leaseExpiresAt}${backlog.leaseHeartbeatAt ? ` · Heartbeat ${backlog.leaseHeartbeatAt}` : ""}`)
      : recoverableRun ? `รอบ #${backlog.activeRun.id} (${backlog.activeRun.key}) สถานะ ${backlog.activeRun.status} · ไม่มีล็อกที่ยังใช้งาน จึงรอกู้คืนรอบนี้ก่อนเริ่มรอบใหม่`
        : "ไม่มีงานวิเคราะห์อื่นกำลังทำอยู่";
  const eventByCurrency = (backlog.eventsByCurrency || []).map(x => `${x.code} ${x.n}`).join(" · ");
  const messageByCurrency = (backlog.messagesByCurrency || []).map(x => `${x.code} ${x.n}`).join(" · ");
  const nextAt = backlog.nextAllowedAt || nextAnalysisTime();
  return [
    "**สถานะระบบวิเคราะห์ RP-BANK**",
    `สถานะคำขอนี้: **${stage}**`,
    queueLine,
    activeLine,
    `คิวในโปรเซสนี้: กำลังทำ ${qState.active} · รอ ${qState.pending} งาน`,
    `ความคืบหน้ารอบนี้: ${processedCurrencies}/${totalCurrencies} สกุลเงิน · เหลือ ${remaining}`,
    `ชุดประมวลผล: ${completedBatches}/${totalBatches} · เหลือ ${batchRemaining} ชุด (ไม่เกิน ${ANALYSIS_BATCH_SIZE} สกุล/ชุด)`,
    `ชุดที่ผิดพลาด: ${Number(p?.failedBatches) || 0}`,
    `ช่องรอรอบถัดไป (#2): ${Number(backlog.messages) || 0} ข้อความ · ${Number(backlog.reactions) || 0} ปฏิกิริยา · ${Number(backlog.events) || 0} Event ที่ยอมรับ`,
    messageByCurrency ? `ข้อความรอตามสกุลที่ผูกผู้ส่ง: ${messageByCurrency}${backlog.genericMessages ? ` · ข้อความทั่วไป ${backlog.genericMessages}` : ""}` : `ข้อความทั่วไป/ยังไม่ผูกสกุลเงิน: ${Number(backlog.genericMessages) || 0}`,
    eventByCurrency ? `Event รอแยกตามสกุล: ${eventByCurrency}${backlog.moreEventCurrencies ? ` · และอีก ${backlog.moreEventCurrencies} สกุล` : ""}` : "Event ที่รอแยกตามสกุล: ไม่มี",
    `เพดานต่อรอบ: ${MAX_MESSAGES_PER_SOURCE} ข้อความ/ผู้ส่ง · ${MAX_MESSAGES_PER_RUN} ข้อความรวม · ${MAX_ACCEPTED_EVENTS_PER_CURRENCY} Event/สกุลเงิน · ${MAX_ACCEPTED_EVENTS_PER_RUN} Event รวม`,
    `รอบถัดไปได้เร็วสุด: ${nextAt}`,
    `หมายเหตุ: ${p?.note || "รายการที่เกินเพดานหรือเข้ามาหลังจุดตัดจะยังคงอยู่ใน D1 เป็นคิวรอบ #2 ไม่ถูกลบหรือทำเครื่องหมายว่าเสร็จ"}`
  ].join("\n");
}
async function getAnalysisBacklog() {
  const consumedIds = (analysisProgress.consumedEventIds || []).map(Number).filter(Number.isInteger);
  const consumedSql = consumedIds.length ? ` and id not in (${consumedIds.join(",")})` : "";
  const acceptedIds = (analysisProgress.acceptedEventIds || []).map(Number).filter(Number.isInteger);
  const acceptedSql = acceptedIds.length ? ` and id not in (${acceptedIds.join(",")})` : "";
  // One grouped scan supplies both the top currencies and the totals; the old version
  // scanned awb_events three separate times for count, group-by and distinct-code count.
  const [authors, reactionRows, acceptedByCurrency, recentRows, activeRows, leaseRows] = await Promise.all([
    q(`select coalesce(author_id,'') as author_id,count(*) as n from events where analyzed=0${consumedSql} group by coalesce(author_id,'')`),
    q("select count(*) as n from reactions where analyzed=0"),
    q(`select code,count(*) as n,sum(count(*)) over() as total_n,count(*) over() as code_n
      from awb_events where status='accepted' and cross_effect_run_id is null${acceptedSql}
      group by code order by n desc,code limit 5`),
    q("select finished_at,started_at from analysis_runs where status='done' order by id desc limit 1"),
    q("select id,key,kind,status,started_at from analysis_runs where status in ('running','partial') order by id desc limit 1"),
    q("select expires_at,updated_at from system_locks where lock_key='analysis' and expires_at>datetime('now') limit 1")
  ]);
  const messages = authors.reduce((sum, row) => sum + (Number(row.n) || 0), 0);
  const acceptedTotal = Number(acceptedByCurrency[0]?.total_n) || 0;
  const acceptedCodeCount = Number(acceptedByCurrency[0]?.code_n) || 0;
  const reps = await loadReps().catch(() => new Map());
  const perCurrency = new Map();
  let genericMessages = 0;
  for (const row of authors) {
    const assigned = reps.get(String(row.author_id || "")) || [];
    if (!assigned.length) { genericMessages += Number(row.n) || 0; continue; }
    for (const code of new Set(assigned.map(x => String(x.code).toUpperCase()))) {
      perCurrency.set(code, (perCurrency.get(code) || 0) + (Number(row.n) || 0));
    }
  }
  const messagesByCurrency = [...perCurrency.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 5).map(([code, n]) => ({ code, n }));
  const recent = recentRows[0];
  const lastEnd = Date.parse(String(recent?.finished_at || recent?.started_at || "").replace(" ", "T") + "Z");
  const allowed = Number.isFinite(lastEnd) ? lastEnd + 2 * 60 * 60_000 : 0;
  const nextAllowedAt = allowed > Date.now()
    ? new Intl.DateTimeFormat("th-TH", { timeZone: TZN, dateStyle: "medium", timeStyle: "short" }).format(new Date(allowed))
    : nextAnalysisTime();
  return {
    messages,
    reactions: Number(reactionRows?.[0]?.n) || 0,
    events: acceptedTotal,
    eventsByCurrency: acceptedByCurrency.map(x => ({ code: x.code, n: Number(x.n) || 0 })),
    moreEventCurrencies: Math.max(0, acceptedCodeCount - acceptedByCurrency.length),
    messagesByCurrency,
    genericMessages,
    activeRun: activeRows[0] || null,
    leaseExpiresAt: leaseRows[0]?.expires_at || null,
    leaseHeartbeatAt: leaseRows[0]?.updated_at || null,
    nextAllowedAt
  };
}
async function assertAnalysisLease() {
  if (activeAnalysisLeaseLost) throw new Error("ระบบสูญเสียสิทธิ์ล็อกกลางระหว่างประมวลผล จึงหยุดเขียนข้อมูลเพื่อป้องกันผลซ้ำ; งานจะถูกกู้คืนจาก D1 ในรอบถัดไป");
  await renewSystemLock("analysis", activeAnalysisLockToken, ANALYSIS_LEASE_MINUTES);
}
async function markConsumedInputs(counts, run) {
  const hasExplicitQueue = Array.isArray(counts?.consumedEventIds);
  if (!hasExplicitQueue) {
    // Compatibility for a run started by v2.8.4 or earlier.
    await q("update events set analyzed=1 where analyzed=0 and id<=?", [run.to_id]);
    await q("update reactions set analyzed=1 where analyzed=0 and created_at<=?", [run.started_at]);
    return;
  }
  const ids = [...new Set(counts.consumedEventIds.map(Number).filter(x => Number.isInteger(x) && Number.isFinite(x)))];
  if (!ids.length) return;
  const sqlIds = ids.join(",");
  await q(`update events set analyzed=1 where analyzed=0 and id in (${sqlIds})`);
  await q(`update reactions set analyzed=1 where analyzed=0 and created_at<=?
    and msg_id in (select msg_id from events where id in (${sqlIds}) and msg_id is not null)`, [run.started_at]);
}

// D1-backed leases coordinate schedules across multiple bot workers/instances.
// A worker may renew only the lease it owns; expired leases can be reclaimed safely.
async function acquireSystemLock(lockKey, token, minutes = 15) {
  const duration = Math.max(1, Math.min(180, Math.trunc(Number(minutes) || 90)));
  const lease = await q(`insert into system_locks (lock_key,owner_token,expires_at,updated_at)
    values (?,?,datetime('now','+${duration} minutes'),datetime('now'))
    on conflict(lock_key) do update set owner_token=excluded.owner_token,
      expires_at=excluded.expires_at,updated_at=datetime('now')
    where datetime(system_locks.expires_at)<=datetime('now')
    returning owner_token`, [lockKey, token]);
  return lease[0]?.owner_token === token;
}

async function renewSystemLock(lockKey, token, minutes = 15) {
  if (!token) throw new Error(`ไม่พบ token ของ lease: ${lockKey}`);
  const duration = Math.max(1, Math.min(180, Math.trunc(Number(minutes) || 90)));
  const lease = await q(`update system_locks set expires_at=datetime('now','+${duration} minutes'),updated_at=datetime('now')
    where lock_key=? and owner_token=? returning owner_token`, [lockKey, token]);
  if (lease[0]?.owner_token !== token) throw new Error(`สูญเสียสิทธิ์ประมวลผลระหว่างทำงาน: ${lockKey}`);
  return true;
}

async function releaseSystemLock(lockKey, token) {
  if (!token) return;
  await q("delete from system_locks where lock_key=? and owner_token=?", [lockKey, token]);
}
// รับผลวิเคราะห์ของ AI ได้ทั้ง [..], {results:[..]}, {ชื่ออื่น:[..]} และ {THB:{..},EUR:{..}}
function extractBatchResults(o, slice) {
  if (Array.isArray(o)) return o;
  if (!o || typeof o !== "object") return [];
  if (Array.isArray(o.results)) return o.results;
  const arr = Object.values(o).find(v => Array.isArray(v) && v.some(x => x && typeof x === "object" && "code" in x));
  if (arr) return arr;
  if (typeof o.code === "string") return [o];
  const codes = new Set(slice.map(c => c.code));
  return Object.entries(o).filter(([k, v]) => codes.has(String(k).toUpperCase()) && v && typeof v === "object")
    .map(([k, v]) => ({ code: String(k).toUpperCase(), ...v }));
}

// When another bot process owns the D1 lease, wait for it to finish instead of
// rejecting the request. Expired leases are reclaimed by acquireSystemLock().
async function acquireSystemLockWithWait(lockKey, token, minutes = 15, maxWaitMs = 30 * 60_000, fast = false) {
  const startedAt = Date.now();
  let attempts = 0;
  let lastNoticeAt = startedAt;
  while (true) {
    if (await acquireSystemLock(lockKey, token, minutes)) {
      const waitedMs = Date.now() - startedAt;
      if (waitedMs >= 5000) console.log(`[${lockKey}] ได้รับสิทธิ์หลังรอคิว ${Math.round(waitedMs / 1000)} วินาที`);
      return true;
    }
    const elapsed = Date.now() - startedAt;
    if (elapsed >= maxWaitMs) {
      throw new Error(`คิววิเคราะห์รอสิทธิ์จาก worker อื่นเกิน ${Math.round(maxWaitMs / 60_000)} นาที ระบบยกเลิกคำขอนี้โดยไม่แทรกงานที่กำลังทำอยู่`);
    }
    if (Date.now() - lastNoticeAt >= 60_000) {
      console.log(`[${lockKey}] ยังมี worker อื่นกำลังวิเคราะห์อยู่ รอคิวต่อ (${Math.round(elapsed / 60_000)} นาที)`);
      lastNoticeAt = Date.now();
    }
    attempts++;
    await sleep(fast ? 1000 : Math.min(10_000, 1500 + attempts * 350));
  }
}

async function executeAnalysis(key, kind) {
  const urgent = isUrgentKey(key);
  setAIMode(urgent);          // chat filter / remedy / union / issue / batch calls all follow the round mode
  const token = crypto.randomUUID();
  let heartbeat = null;
  updateAnalysisProgress({ key, kind, stage: "waiting_lock", startedAt: Date.now(),
    totalCurrencies: 0, processedCurrencies: 0, totalBatches: 0, completedBatches: 0,
    failedBatches: 0, currentBatch: 0, snapshotToId: null, snapshotStartedAt: null,
    acceptedEventIds: [], consumedEventIds: [], note: "รอสิทธิ์ล็อกกลางเพื่อไม่ให้หลายโปรเซสเขียนผลพร้อมกัน" });
  try {
    await acquireSystemLockWithWait("analysis", token, ANALYSIS_LEASE_MINUTES, urgent ? 10 * 60_000 : 30 * 60_000, urgent);
    activeAnalysisLockToken = token;
    activeAnalysisLeaseLost = false;
    // Heartbeat keeps a live long analysis leased; a crashed worker releases naturally
    // after the 5-minute lease expires so the next worker can recover the run safely.
    let heartbeatInFlight = false;
    heartbeat = setInterval(() => {
      updateAnalysisProgress({ heartbeatAt: Date.now() });
      if (heartbeatInFlight) return;
      heartbeatInFlight = true;
      renewSystemLock("analysis", token, ANALYSIS_LEASE_MINUTES)
        .catch(e => { activeAnalysisLeaseLost = true; console.error("analysis lock heartbeat:", e.message); })
        .finally(() => { heartbeatInFlight = false; });
    }, ANALYSIS_HEARTBEAT_MS);
    heartbeat.unref?.();
    await flush();
    // Recover an unfinished round before applying the two-hour cooldown. The old order
    // could postpone a partial/running recovery for another two hours and make the queue
    // appear stuck even though the worker had already released its lease.
    const open = (await q("select * from analysis_runs where status in ('running','partial') order by id limit 1"))[0];
    let recoveredFirst = null;
    if (open) {
      const recovered = await processRun(open);
      // Scheduled work stops after recovery (one unit per tick). An urgent request recovers the
      // stuck round first and then continues straight into its own round, so the admin never has
      // to press the command twice.
      if (!urgent || recovered.failed) return { ...recovered, recoveredOnly: true, recoveredRuns: [recovered] };
      recoveredFirst = recovered;
    }
    const recent = (await q(`select id,key,kind,status,started_at,finished_at from analysis_runs
      where status='done' and coalesce(finished_at,started_at) > datetime('now','-120 minutes') and key not like 'urgent:%'
      order by coalesce(finished_at,started_at) desc,id desc limit 1`))[0];
    // Urgent rounds ignore the two-hour cooldown, and never start one for the next scheduled slot.
    if (!urgent && recent && recent.key !== key) {
      updateAnalysisProgress({ stage: "cooldown", note: `รอบล่าสุด #${recent.id} เสร็จเมื่อ ${recent.finished_at || recent.started_at}; เริ่มรอบใหม่ได้เมื่อครบ 2 ชั่วโมงหลังเสร็จ` });
      return { skipped: true, cooldown: true, recent };
    }
    let run = (await q("select * from analysis_runs where key=?", [key]))[0];
    if (run && ["done", "rolledback"].includes(run.status)) {
      updateAnalysisProgress({ stage: "completed", note: `รอบ ${key} ถูกประมวลผลไปแล้ว ไม่เรียก AI ซ้ำ` });
      return { skipped: true };
    }
    if (!run) {
      const to = (await q("select max(id) as m from events"))[0]?.m || 0;
      await q("insert or ignore into analysis_runs (key,kind,to_id) values (?,?,?)", [key, kind, to]);
      run = (await q("select * from analysis_runs where key=?", [key]))[0];
    }
    const current = await processRun(run);
    return recoveredFirst ? { ...current, recoveredRuns: [recoveredFirst] } : current;
  } catch (error) {
    updateAnalysisProgress({ stage: "error", note: String(error?.message || error).slice(0, 350) });
    throw error;
  } finally {
    if (heartbeat) clearInterval(heartbeat);
    setAIMode(false);
    // Ensure local state is released even if D1 is temporarily unavailable.
    await releaseSystemLock("analysis", token).catch(e => console.error("release analysis lock:", e.message));
    if (activeAnalysisLockToken === token) { activeAnalysisLockToken = null; activeAnalysisLeaseLost = false; }
    if (["waiting_lock", "collecting", "analyzing", "calculating", "committing"].includes(analysisProgress.stage)
      && analysisProgress.key === key) {
      updateAnalysisProgress({ stage: "partial", note: "งานจบก่อนรายงานสถานะสุดท้าย โปรดตรวจบันทึกรอบวิเคราะห์" });
    }
  }
}

// FIFO queue prevents overlapping work in this process. The key-based map also
// collapses duplicate triggers (e.g. cron catch-up + hourly cron) into one run.
function runAnalysis(key, kind) {
  // Urgent (/analyze) jobs jump ahead of queued scheduled jobs; they never interrupt a running one.
  return analysisQueue.enqueue(key, () => executeAnalysis(key, kind), { priority: isUrgentKey(key) });
}

// Recent momentum per currency (last 5 rounds, newest first) so the model can avoid double-counting a story
// the market already priced in and can judge overshoot. One bounded query per round, not per batch.
async function loadRecentMoves(codes) {
  const out = new Map();
  if (!codes.length) return out;
  const [m] = await q("select max(id) as m from analysis_runs");
  const from = Math.max(0, (Number(m?.m) || 0) - 6);
  const found = await q(`select run_id,code,change_pct from analysis_log where run_id>? and code in (${codes.map(sq).join(",")}) order by run_id desc`, [from]);
  for (const r of found) {
    const list = out.get(r.code) || [];
    if (list.length < 5) { list.push(+Number(r.change_pct || 0).toFixed(2)); out.set(r.code, list); }
  }
  return out;
}

// ทะเบียนนโยบาย: บันทึกนโยบายที่ AI สกัดได้ (ต่อสกุลเงินที่ได้รับผลโดยตรง) นโยบายที่ใช้บังคับแล้วคงอยู่จนกว่าจะถูกยกเลิก
async function recordPolicies(run, issues, validCodes) {
  const keep = (v, n) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
  const stmts = [];
  for (const x of issues) {
    const type = String(x.policy_type || "").toLowerCase();
    if (!type || type === "none") continue;
    const status = ["proposed", "enacted", "in_force", "repealed"].includes(String(x.policy_status)) ? String(x.policy_status) : "proposed";
    const codes = [...new Set((Array.isArray(x.affected) ? x.affected : []).map(c => String(c).toUpperCase()))].filter(c => validCodes.has(c)).slice(0, 3);
    for (const code of codes) {
      stmts.push(`insert into country_policies (code,policy_type,headline,detail,status,active,first_run_id,last_run_id)
        values (${sq(code)},${sq(type)},${sq(keep(x.headline, 140))},${sq(keep(x.detail || x.news, 300))},${sq(status)},${status === "repealed" ? 0 : 1},${Number(run.id) || 0},${Number(run.id) || 0})
        on conflict(code,policy_type,headline) do update set status=excluded.status,detail=excluded.detail,last_run_id=excluded.last_run_id,
        active=${status === "repealed" ? 0 : 1},updated_at=datetime('now');`);
    }
  }
  if (stmts.length) await q(stmts.join("\n"));
}

// นโยบายที่ยังมีผลของแต่ละสกุลเงิน (ใช้เป็นบริบทพื้นฐานของการวิเคราะห์): in_force คงอยู่ ส่วนที่เสนอ/ผ่านแล้วเก็บไว้ราว 40 รอบหลังเห็นล่าสุด
async function loadStandingPolicies(codes) {
  const out = new Map();
  if (!codes.length) return out;
  const [m] = await q("select max(id) as m from analysis_runs");
  const from = Math.max(0, (Number(m?.m) || 0) - 40);
  const rows = await q(`select code,policy_type,status,headline from country_policies where active=1 and code in (${codes.map(sq).join(",")})
    and (status='in_force' or last_run_id>=?) order by case status when 'in_force' then 0 when 'enacted' then 1 else 2 end,last_run_id desc`, [from]);
  for (const r of rows) {
    const list = out.get(r.code) || [];
    if (list.length < 5) { list.push({ type: r.policy_type, status: r.status, headline: r.headline }); out.set(r.code, list); }
  }
  return out;
}

async function processRun(run) {
  const urgent = isUrgentKey(run.key);
  // Every AI call in a round shares these options: one repair round for rejected JSON, and for
  // urgent rounds a hedged race across providers so a slow/limited primary never blocks the admin.
  const aiOpts = urgent ? AI_OPTS_URGENT : AI_OPTS_NORMAL;
  updateAnalysisProgress({ key: run.key, kind: run.kind, stage: "collecting",
    snapshotToId: Number(run.to_id) || 0, snapshotStartedAt: run.started_at || null, consumedEventIds: [],
    note: `กำลังจับภาพข้อมูลถึงรายการ #${Number(run.to_id) || 0}; ข้อมูลใหม่กว่านี้จะอยู่ในช่องรอรอบ #2` });
  await assertAnalysisLease();
  // v3.4.0 Fix 2: advance any pending phased rate adjustment by one sub-phase this tick.
  // Idempotent + restart-safe (state in rate_phase_queue). Locked currencies are skipped.
  try { await economy.applyPendingRatePhases(); } catch (e) { console.warn("apply phased rate:", e?.message || e); }
  const all = await q("select code,name,country,rate,locked,coalesce(kind,'rp') as kind from currencies order by code");
  // Accepted owner events are separate from chat messages: the source rate is already changed,
  // but the event still needs one AI pass for its indirect effects on other countries.
  const eventRunId = run.kind === "event" && /^event:\d+$/.test(String(run.key || ""))
    ? Number(String(run.key).slice("event:".length)) : null;
  const pendingAcceptedEvents = await q(`with ranked_events as (
      select e.id,e.code,e.global_event_id,e.title,e.body,e.impact,e.decided_at,e.created_at,c.name,c.country,
        row_number() over (partition by e.code order by e.id) as currency_position
      from awb_events e left join currencies c on c.code=e.code
        left join global_event_occurrences g on g.id=e.global_event_id
      where e.status='accepted' and e.cross_effect_run_id is null
        and (e.global_event_id is null or g.cross_effect_run_id is null)
        and (? is null or e.id=?)
        and datetime(coalesce(e.decided_at,e.created_at)) <= datetime(?)
    ), eligible_events as (
      select * from ranked_events where currency_position <= ?
    ), ranked_groups as (
      select case when global_event_id is null then 'legacy:'||id else 'global:'||global_event_id end as group_key,
        min(id) as first_id
      from eligible_events
      group by case when global_event_id is null then 'legacy:'||id else 'global:'||global_event_id end
      order by first_id limit ?
    )
    select e.id,e.code,e.global_event_id,e.title,e.body,e.impact,e.decided_at,e.name,e.country
    from eligible_events e
    join ranked_groups g on g.group_key=case when e.global_event_id is null then 'legacy:'||e.id else 'global:'||e.global_event_id end
    order by e.id`, [eventRunId, eventRunId, run.started_at, MAX_ACCEPTED_EVENTS_PER_CURRENCY, MAX_ACCEPTED_EVENTS_PER_RUN]);
  updateAnalysisProgress({ acceptedEventIds: pendingAcceptedEvents.map(e => Number(e.id)).filter(Number.isInteger) });
  const acceptedEventContext = pendingAcceptedEvents.map(e => ({
    source_event_id: Number(e.id), global_event_id: Number(e.global_event_id) || null,
    source_code: e.code, country: e.country || "",
    currency_name: e.name || "", title: String(e.title || "").slice(0, 90),
    detail: String(e.body || "").slice(0, 180), impact_already_applied_pct: Number(e.impact) || 0,
    accepted_at: e.decided_at || ""
  }));
  const acceptedEventPromptContext = groupAcceptedGlobalEvents(acceptedEventContext);
  const done = new Set((await q("select code from analysis_log where run_id=?", [run.id])).map(r => r.code));
  let todo = all.filter(c => !c.locked && c.rate > 0 && !done.has(c.code) && c.kind === "rp" && c.code !== "USD");
  let issues = [], world = (await getMeta("world")) || "(ยังไม่มี)", counts = {};
  if (run.issues) {
    issues = JSON.parse(run.issues); world = run.world || world; counts = JSON.parse(run.sources || "{}");
    updateAnalysisProgress({ consumedEventIds: Array.isArray(counts.consumedEventIds) ? counts.consumedEventIds : [] });
  }
  else {
    const reps = await loadReps();
    const collected = await collect(run, reps);
    const inp0 = await filterInput(collected);   // คัดกรองคุยเล่นก่อนสกัดประเด็น
    await assertAnalysisLease();
    // ประเมินการสวมบทบาทแก้สถานการณ์หลังเหตุการณ์ ข้อความที่ใช้แล้วถูกตัดออกจากข่าว (ใช้ครั้งเดียว)
    const rem = await assessRemedies(inp0.kept, pendingAcceptedEvents.map(e => Number(e.id)).filter(Number.isInteger));
    await assertAnalysisLease();
    const inp = rem.used.size ? { ...inp0, ...rebuild(inp0, rem.used) } : inp0;
    counts = { ...inp0.count, consumedEventIds: inp0.consumedEventIds || [], runStartedAt: run.started_at, remedies: rem.results };
    updateAnalysisProgress({ consumedEventIds: counts.consumedEventIds });
    const chunks = chunkInput(inp0, rem.used, ISSUE_CHUNK_CHARS);
    if (chunks.length) {
      const catalog = [...all.filter(c => !c.locked && c.kind === "rp" && c.code !== "USD").map(c => `${c.country}=${c.code}`), ...(await union.unionCatalog())].join(", ");
      const prev = JSON.parse((await getMeta("issues_ongoing")) || "[]");
      const roster = await rosterText(reps);
      // The whole filtered window is read: it is split into ~14k-character chunks that are extracted in
      // parallel and merged, instead of one request whose story was cut to the newest 40,000 characters.
      updateAnalysisProgress({ stage: "extracting", note: `กำลังสกัดประเด็นจากข้อความ ${inp0.kept.length} ข้อความ แบ่งเป็น ${chunks.length} ชุด` });
      const settled = [];
      let nextChunk = 0;
      await Promise.all(Array.from({ length: Math.min(chunks.length, urgent ? URGENT_AI_CONCURRENCY : ANALYSIS_AI_CONCURRENCY) }, async () => {
        while (nextChunk < chunks.length) {
          const at = nextChunk++, chunk = chunks[at];
          try {
            settled[at] = await askAI(promptIssues(world, prev, catalog, roster, chunk.story, chunk.react), true,
              value => !!value && typeof value === "object" && Array.isArray(value.issues) &&
                typeof value.summary === "string" && value.summary.trim().length >= 8 && value.issues.some(cleanIssue) === (value.issues.length > 0),
              "สกัดประเด็นโลก", aiOpts);
          } catch (error) { settled[at] = { error }; }
        }
      }));
      const failedChunk = settled.find(x => x?.error);
      if (failedChunk) throw failedChunk.error;        // nothing is consumed; the whole window is retried safely
      await assertAnalysisLease();
      // ประเด็นต้องมีข้อความใหม่ที่ผ่านการคัดกรองรองรับ และมีความน่าเชื่อถือ×ความเกี่ยวข้องไม่ต่ำเกินไป (กันประเด็นที่ AI ดึงจากข้อมูลเก่า)
      issues = mergeIssues(settled.flatMap((o, at) => (Array.isArray(o.issues) ? o.issues : []).filter(cleanIssue)
        .filter(x => x.msgs.some(m => chunks[at].valid.has(Number(m))))))
        .filter(x => (Number(x.credibility) || 0) * (Number(x.relevance) || 0) >= 0.10)
        .map((x, n) => ({ ...x, id: n + 1, ongoing: x.ongoing === true }));
      world = settled.map(o => String(o.summary || "").trim()).filter(Boolean).join(" ").slice(0, 800) || world;
      await recordPolicies(run, issues, new Set(all.map(c => String(c.code).toUpperCase()))).catch(error => console.warn("บันทึกทะเบียนนโยบายไม่สำเร็จ:", error?.message || error));
      // Commit shared world/news context only after every currency in this run succeeds.
      // The marker survives a partial-run restart so the resumed run can commit it later.
      counts.worldUpdated = true;
    }
    await q("update analysis_runs set issues=?, world=?, sources=? where id=?", [JSON.stringify(issues), world, JSON.stringify(counts), run.id]);
  }
  const overview = all.filter(c => c.kind !== "gold").map(c => `${c.code}:${fmt(c.rate)}`).join(" ");
  const usesAIInputs = !!(issues.length || acceptedEventContext.length);
  const hasFreshInputs = !!(usesAIInputs || (counts.remedies || []).length);
  const shockRows = await q("select distinct code from economic_shocks where active=1 and rounds_left>0");
  const shockCodes = new Set(shockRows.map(x => String(x.code).toUpperCase()));
  if (!hasFreshInputs && !shockCodes.size) {
    await assertAnalysisLease();
    if (counts.worldUpdated) {
      await setMeta("world", world);
      await setMeta("issues_ongoing", JSON.stringify(issues.filter(x => x.ongoing).slice(0, 8)));
    }
    await markConsumedInputs(counts, run);
    await assertAnalysisLease();
    await q("update analysis_runs set status='done',finished_at=datetime('now'),n=0,failed=0 where id=?", [run.id]);
    const [noDataRun] = await q("select * from analysis_runs where id=?", [run.id]);
    updateAnalysisProgress({ stage: "no_data", totalCurrencies: 0, processedCurrencies: 0,
      totalBatches: 0, completedBatches: 0, failedBatches: 0,
      note: counts.worldUpdated
        ? "ตรวจข้อมูลใหม่แล้ว แต่ไม่พบประเด็นที่ผ่านเกณฑ์กระทบค่าเงิน จึงไม่ส่งคำขอวิเคราะห์รายสกุลและไม่ปรับอัตรา"
        : "ไม่มีข้อมูลใหม่หรือแรงกระทบคงค้าง จึงข้าม AI และไม่ปรับอัตราเงินโดยไม่มีเหตุผล" });
    return { run: noDataRun || run, n: 0, events: counts.messages || 0, failed: 0,
      changes: [], evts: [], world: "", issues: [], counts, skipped: true, noData: true };
  }
  if (!hasFreshInputs) todo = todo.filter(c => shockCodes.has(c.code));
  const recentMoves = hasFreshInputs ? await loadRecentMoves(todo.map(c => c.code)).catch(() => new Map()) : new Map();
  const standingPolicies = await loadStandingPolicies(todo.map(c => c.code)).catch(() => new Map());
  const batches = chunkCurrencies(todo, ANALYSIS_BATCH_SIZE);
  updateAnalysisProgress({ stage: usesAIInputs ? "analyzing" : "calculating",
    totalCurrencies: todo.length, processedCurrencies: 0, totalBatches: batches.length,
    completedBatches: 0, failedBatches: 0, currentBatch: 0,
    note: hasFreshInputs ? "กำลังประมวลผลข้อมูลใหม่ แบ่งเป็นชุดละ 12 สกุลเงินเพื่อจำกัดขนาดคำขอ" : "ไม่มีข่าวใหม่ กำลังคำนวณเฉพาะสกุลเงินที่มีแรงกระทบคงค้างด้วยสูตร" });
  let failed = 0, processedCurrencies = 0, failedBatches = 0;
  // ---- per-currency result validation (shared by every attempt) ----
  const SEVERITIES = ["none", "minor", "moderate", "major", "severe", "collapse"];
  const itemOk = item => {
    const change = Number(item?.change_pct), confidence = Number(item?.confidence);
    const factorsValid = Array.isArray(item?.factors) && item.factors.every(factor => factor &&
      typeof factor.label === "string" && factor.label.trim().length > 0 &&
      Number.isFinite(Number(factor.effect_pct)) && Number.isFinite(Number(factor.weight)));
    return !!item && Number.isFinite(change) && SEVERITIES.includes(String(item.severity)) &&
      Number.isFinite(confidence) && confidence >= 0 && confidence <= 1 && factorsValid &&
      (Math.abs(change) <= 0.005 || item.factors.length > 0) &&
      typeof item.reason === "string" && item.reason.trim().length >= 5 &&
      typeof item.analysis === "string" && item.analysis.trim().length >= 40 &&
      typeof item.outlook === "string" && item.outlook.trim().length >= 2;
  };
  const validItems = (value, subset) => {
    const wanted = new Set(subset.map(c => c.code)), found = new Map();
    for (const item of extractBatchResults(value, subset)) {
      const code = String(item?.code || "").toUpperCase();
      if (wanted.has(code) && !found.has(code) && itemOk(item)) found.set(code, item);
    }
    return found;
  };
  const relOf = slice => {
    const codes = new Set(slice.map(c => c.code));
    return issues.filter(s => {
      const targets = [...(Array.isArray(s.affected) ? s.affected : []), ...(Array.isArray(s.related) ? s.related : [])]
        .map(a => String(a).toUpperCase());
      return !targets.length || targets.some(code => codes.has(code));
    });
  };
  // Partial-credit batches: a provider answer that is valid for only some currencies is KEPT, and only the
  // missing/invalid currencies are asked again (up to 3 rounds). Previously one bad item discarded the
  // whole 12-currency answer and every provider was re-asked for all 12.
  const analyzeBatchAI = async (slice, rel) => {
    const found = new Map();
    let remaining = slice;
    for (let attempt = 1; attempt <= 3 && remaining.length; attempt++) {
      const subset = remaining;
      let o;
      try {
        o = await askAI(promptBatch(world, overview, rel, subset.map(c => ({ code: c.code, name: c.name, country: c.country, rate: c.rate, ...(recentMoves.get(c.code)?.length ? { recent_rounds_pct: recentMoves.get(c.code) } : {}), ...(standingPolicies.get(c.code)?.length ? { standing_policies: standingPolicies.get(c.code) } : {}) })), acceptedEventPromptContext), true,
          value => validItems(value, subset).size > 0, "วิเคราะห์ผลกระทบรายสกุลเงิน", aiOpts);
      } catch (error) {
        if (!found.size) throw error;
        console.warn(`ชุดวิเคราะห์ได้ผลบางส่วน ${found.size}/${slice.length} และผู้ให้บริการ AI ตอบรอบเสริมไม่ได้: ${String(error?.message || error).slice(0, 200)}`);
        break;
      }
      for (const [code, item] of validItems(o, subset)) found.set(code, item);
      remaining = subset.filter(c => !found.has(c.code));
      if (remaining.length) console.warn(`AI ตอบครบ ${found.size}/${slice.length} สกุลเงิน; ถามซ้ำเฉพาะ ${remaining.map(c => c.code).join(",")} (รอบที่ ${attempt}/3)`);
    }
    return { out: [...found.values()], missing: remaining.map(c => c.code) };
  };
  // ---- bounded parallel AI: batches are requested concurrently, but results are committed in order ----
  const aiNeeded = batches.map(slice => relOf(slice).length > 0 || acceptedEventContext.length > 0);
  const concurrency = Math.max(1, urgent ? URGENT_AI_CONCURRENCY : ANALYSIS_AI_CONCURRENCY);
  const jobs = new Array(batches.length).fill(null);
  let launched = 0, running = 0;
  const pump = () => {
    while (running < concurrency && launched < batches.length) {
      const no = launched++;
      if (!aiNeeded[no]) { jobs[no] = Promise.resolve({ out: [], missing: [] }); continue; }
      running++;
      const job = analyzeBatchAI(batches[no], relOf(batches[no])).finally(() => { running--; pump(); });
      job.catch(() => {});          // the in-order loop below owns error handling for each batch
      jobs[no] = job;
    }
  };
  pump();
  for (let batchNo = 0; batchNo < batches.length; batchNo++) {
    const k = batchNo * ANALYSIS_BATCH_SIZE;
    await assertAnalysisLease();
    const slice = batches[batchNo];
    updateAnalysisProgress({ stage: usesAIInputs ? "analyzing" : "calculating", currentBatch: batchNo + 1,
      note: `${hasFreshInputs ? "กำลังวิเคราะห์" : "กำลังคำนวณ"}ชุด ${batchNo + 1}/${batches.length} · ${slice.length} สกุลเงิน${urgent && batches.length > 1 ? ` · ประมวลผลขนานสูงสุด ${concurrency} ชุด` : ""}` });
    let missing = new Set();
    try {
      let out = [];
      if (aiNeeded[batchNo]) {
        const result = await jobs[batchNo];
        await assertAnalysisLease();
        out = result.out;
        missing = new Set(result.missing);
        if (!out.length) console.warn(`ชุดที่ ${batchNo + 1}: AI ไม่ส่งผลรายสกุลเงินที่อ่านได้`);
      }
      const carried = await loadCarryovers(run.id, slice.map(c => c.code));
      const stmts = [];
      for (const c of slice) {
        if (missing.has(c.code)) continue;      // no valid AI answer: leave unlogged, recovery retries only these
        let aiResult = out.find(x => String(x.code).toUpperCase() === c.code);
        // A direct AWB impact is already booked into its source currency at acceptance.
        // Remove any model factor that tries to apply that same event to the source code again.
        const sourceEventIds = sourceEventIdsForCurrency(acceptedEventContext, c.code);
        if (aiResult && sourceEventIds.size && Array.isArray(aiResult.factors)) {
          const duplicate = aiResult.factors.filter(f => sourceEventIds.has(Number(f.source_event_id)));
          if (duplicate.length) {
            const remaining = aiResult.factors.filter(f => !sourceEventIds.has(Number(f.source_event_id)));
            if (!remaining.length) {
              aiResult = { ...aiResult, change_pct: 0, severity: "none", confidence: 1,
                reason: "ผลโดยตรงของเหตุการณ์นี้ถูกปรับเข้าสกุลเงินต้นทางแล้ว จึงไม่ปรับซ้ำ",
                factors: [] };
            } else {
              const duplicatedPct = duplicate.reduce((sum, f) => sum + (Number(f.effect_pct) || 0), 0);
              aiResult = { ...aiResult, change_pct: (Number(aiResult.change_pct) || 0) - duplicatedPct, factors: remaining };
            }
          }
        }
        const base = decide(c, aiResult, issues, acceptedEventContext);
        const shocks = carried.get(c.code) || [];
        const remedies = (counts.remedies || []).filter(r => r.code === c.code);
        const carryItems = shocks.map(x => {
          const remedy = remedies.find(r => Number(r.event_id) === Number(x.source_event_id));
          const mitigation = remedy ? clamp(Number(remedy.share) || 0, 0, 1) : 0;
          const intensity = clamp(Number(x.intensity) || 0, 0, 1);
          const contribution = Number(x.carry_pct) * intensity * (1 - mitigation);
          return { ...x, mitigation, contribution };
        });
        const rawPressure = carryItems.reduce((sum, x) => sum + x.contribution, 0);
        const pressure = clamp(rawPressure, -3, 3); // จำกัดผลคงค้างรวมไม่เกิน ±3% ต่อสกุลเงินต่อรอบ
        const pressureScale = Math.abs(rawPressure) > 1e-9 ? pressure / rawPressure : 1;
        const carryFactors = carryItems.filter(x => Math.abs(x.contribution * pressureScale) >= 0.005).slice(0, 6).map(x => ({
          src: "carryover", kind: "carryover", source_event_id: x.source_event_id || null, issue_id: x.issue_id || null,
          shock_id: Number(x.id), event_title: String(x.title || "").slice(0, 120),
          detail: String(x.detail || "").slice(0, 240),
          label: `แรงกดดันคงค้าง: ${String(x.title || "สถานการณ์เดิม").slice(0, 76)}`.slice(0, 120),
          effect_pct: +(x.contribution * pressureScale).toFixed(4), carry_pct: Number(x.carry_pct) || 0,
          intensity: Number(x.intensity) || 0, rounds_left: Number(x.rounds_left) || 0,
          decay: Number(x.decay) || economy.SHOCK_DECAY, mitigation_pct: +(x.mitigation * 100).toFixed(1),
          weight: +Number(x.intensity).toFixed(2)
        }));
        const carryNarrative = carryItems.filter(x => Math.abs(x.contribution * pressureScale) >= 0.005).slice(0, 4).map(x =>
          `สถานการณ์ “${String(x.title || "สถานการณ์เดิม").slice(0, 90)}” ยังส่งผ่านแรงกดดัน ${sgn(x.contribution * pressureScale)} ในรอบนี้ เหลือ ${Number(x.rounds_left) || 0} รอบ โดยความเข้มข้นปัจจุบัน ${(Number(x.intensity || 0) * 100).toFixed(1)}%${x.mitigation ? ` และลดแรงกดดันจากมาตรการแก้ไขแล้ว ${(x.mitigation * 100).toFixed(1)}%` : ""}${x.detail ? ` รายละเอียดต้นเหตุ: ${String(x.detail).slice(0, 180)}` : ""}`
        ).join(" ");
        const d = !base.zero && Math.abs(pressure) >= 0.01 ? {
          ...base,
          ch: +clamp(base.ch + pressure, -80, 40).toFixed(3),
          reason: Math.abs(base.ch) < 0.005
            ? `การเปลี่ยนแปลงรอบนี้มาจากแรงกดดันคงค้าง ${sgn(pressure)} ไม่ใช่เหตุการณ์ใหม่`
            : `${base.reason ? base.reason + " · " : ""}รวมแรงกดดันคงค้าง ${sgn(pressure)}`.slice(0, 200),
          analysis: [Math.abs(base.ch) < 0.005 ? "การประเมินปัจจัยใหม่รอบนี้ไม่พบเหตุการณ์ใหม่ที่สร้างแรงเปลี่ยนแปลงโดยตรง อย่างไรก็ตาม อัตราเป้าหมายของสกุลเงินยังเปลี่ยนจากผลตกค้างของสถานการณ์ที่เกิดขึ้นก่อนหน้า จึงไม่ควรตีความว่าเป็นข่าวใหม่หรือผลโดยตรงที่เกิดซ้ำ" : base.analysis, carryNarrative].filter(Boolean).join("\n\n").slice(0, 900),
          factors: [...(base.factors || []), ...carryFactors]
        } : base;
        // v3.4.0 Fix 2: large news-driven moves (base.ch) are phased over several ticks;
        // carryover pressure and this-tick remedy recovery apply immediately.
        if (!d.zero && Math.abs(Number(base.ch)) >= 0.5) d.phaseNewsPct = Number(base.ch);
        const ap = applyRemedies(run.id, d, remedies);
        stmts.push(...rowSQL(run.id, c, ap.d), ...ap.sql, ...carryoverSQL(run.id, shocks, remedies));
      }
      await assertAnalysisLease();
      if (stmts.length) await q(stmts.join("\n"));
      if (missing.size) { failed++; failedBatches++; console.error(`ชุดที่ ${batchNo + 1}: ยังไม่ได้ผลที่ใช้ได้จาก AI สำหรับ ${[...missing].join(",")} (บันทึกสกุลอื่นในชุดแล้ว)`); }
    } catch (e) { failed++; failedBatches++; console.error("ชุดที่", batchNo + 1, e.message); }
    processedCurrencies += slice.length - missing.size;
    updateAnalysisProgress({ processedCurrencies, completedBatches: batchNo + 1,
      failedBatches, note: `จบชุด ${batchNo + 1}/${batches.length} · เหลือ ${Math.max(0, todo.length - processedCurrencies)} สกุลเงิน` });
  }
  updateAnalysisProgress({ stage: "committing", note: "กำลังตรวจสอบผลและบันทึกประวัติ" });
  await assertAnalysisLease();
  { const U = await union.analyzeUnions(run, { issues, world, done, loadCarryovers, carryoverSQL, acceptedEvents: acceptedEventContext, remedies: counts.remedies || [], applyRemedies, aiOpts, urgent }); failed += U.failed; }
  // Do not activate carryover shocks from a partial run. A same-run shock must never
  // feed back into the spot calculation that created it.
  if (!failed) {
    try {
      const created = await economy.captureRunShocks(run.id, issues);
      if (created) console.log(`สร้างแรงกระทบต่อเนื่อง ${created} รายการจากรอบ ${run.id}`);
    } catch (e) { failed++; console.error("บันทึกแรงกระทบเศรษฐกิจ:", e.message); }
  }
  if (!failed && counts.worldUpdated) {
    await setMeta("world", world);
    await setMeta("issues_ongoing", JSON.stringify(issues.filter(x => x.ongoing).slice(0, 8)));
  }
  if (!failed) {
    await assertAnalysisLease();
    if (pendingAcceptedEvents.length) {
      const ids = pendingAcceptedEvents.map(e => Number(e.id)).filter(Number.isInteger);
      const globalIds = [...new Set(pendingAcceptedEvents.map(e => Number(e.global_event_id)).filter(Number.isInteger))];
      if (globalIds.length) {
        await q(`update global_event_occurrences set cross_effect_run_id=? where cross_effect_run_id is null and id in (${globalIds.join(",")})`, [run.id]);
        // Consume every accepted offer for this one incident, including approvals
        // that arrived while the round was running; the same global shock is not replayed.
        await q(`update awb_events set cross_effect_run_id=? where status='accepted' and cross_effect_run_id is null and global_event_id in (${globalIds.join(",")})`, [run.id]);
      }
      const legacyIds = pendingAcceptedEvents.filter(e => !Number(e.global_event_id)).map(e => Number(e.id)).filter(Number.isInteger);
      if (legacyIds.length) await q(`update awb_events set cross_effect_run_id=? where cross_effect_run_id is null and id in (${legacyIds.join(",")})`, [run.id]);
    }
    await markConsumedInputs(counts, run);
    await q("delete from events where analyzed=1 and created_at < datetime('now','-7 day') and not exists (select 1 from reactions r where r.msg_id=events.msg_id and r.analyzed=0)");
    await q("delete from reactions where analyzed=1 and created_at < datetime('now','-14 day')");
    await assertAnalysisLease();
  }
  if (!failed && !counts.remedyNotified) {
    for (const r of counts.remedies || []) if (r.owner_id) dm(r.owner_id, { embeds: [new EmbedBuilder().setColor(r.score >= 0.5 ? COL.up : COL.gold).setTitle(`ผลประเมินการแก้ไขสถานการณ์ · ${r.code}`)
      .setDescription(`เหตุการณ์ **${r.title}**\nคะแนนการแก้ไข **${Math.round(r.score * 100)}/100** · ค่าเงินฟื้นกลับ ${sgn(r.ch)} (แก้ไขสะสม ${Math.round(r.recovered * 100)}%)\n${r.reason}${r.gaps ? `\nสิ่งที่ยังไม่ได้แก้: ${r.gaps}` : ""}`).setFooter(foot())] }).catch(() => {});
    if ((counts.remedies || []).length) { counts.remedyNotified = true; await q("update analysis_runs set sources=? where id=?", [JSON.stringify(counts), run.id]); }
  }
  const changes = await q(`select a.code,c.name,c.country,a.old_rate as o,a.new_rate as n,a.severity,a.confidence,a.reason,a.factors
    from analysis_log a left join currencies c on c.code=a.code where a.run_id=?`, [run.id]);
  const evts = await q(`select e.id,e.global_event_id,e.code,c.country,e.title,e.body,e.impact,e.decided_at
    from awb_events e left join currencies c on c.code=e.code
    where e.status='accepted' and e.cross_effect_run_id=?
    order by e.id desc limit 10`, [run.id]);
  await assertAnalysisLease();
  await q("update analysis_runs set status=?, finished_at=datetime('now'), n=?, failed=? where id=?", [failed ? "partial" : "done", changes.length, failed, run.id]);
  const [finalRun] = await q("select * from analysis_runs where id=?", [run.id]);
  // Optional post-processing must not leave a completed FX run marked done but unpublished.
  // Record the failures separately; the core analysis/report pipeline continues.
  await gold.goldAfterRun(finalRun || run, changes).catch(e => console.error("goldAfterRun:", e.message));
  await admin.checkAlerts().catch(e => console.error("checkAlerts:", e.message));
  updateAnalysisProgress({ stage: failed ? "partial" : "completed", note: failed
    ? `ประมวลผลเสร็จบางส่วน มี ${failedBatches} ชุดผิดพลาด ข้อมูลชุดดังกล่าวยังไม่ถูกทำเครื่องหมายว่าเสร็จ`
    : "บันทึกผลครบแล้ว ข้อมูลที่เข้าหลังเริ่มรอบถูกเก็บไว้สำหรับรอบ 2 ชั่วโมงถัดไป" });
  return { run: finalRun || { ...run, status: failed ? "partial" : "done" }, n: changes.length, events: counts.messages || 0, failed, changes, evts, world: issues.length ? world : "", issues, counts };
}

async function ensureScheduledAnalysis() {
  if (!guildSetupReady || scheduledAnalysisCheckRunning) return;
  scheduledAnalysisCheckRunning = true;
  try {
    // One analysis slot per two local clock hours. Delivery recovery is housekeeping only.
    // Retry pending deliveries and restore report jobs if the process stopped after
    // committing an analysis run but before every guild/route job reached the outbox.
    await dispatchPendingAnalysisDeliveries({ limit: 100 }).catch(e => console.error("analysis delivery retry:", e.message));
    await recoverRecentAnalysisDeliveries().catch(e => console.error("analysis delivery recovery:", e.message));
    if ((await getMeta("real_sync")) !== today()) {
      try {
        await syncReal();
        await setMeta("real_sync", today());
      } catch (e) {
        console.error("syncReal:", e.message);
        // Do not mark the daily sync complete on failure; the next hourly slot retries it.
      }
    }
    await gold.syncGold(true).catch(e => console.error("syncGold:", e.message));
    gold.pruneGold();

    // A durable unique key for each two-hour slot prevents startup/manual/cron duplicates.
    const key = analysisSlotKey(new Date(), TZN);
    const r = await runAnalysis(key, "scheduled");
    await publishRecoveredAnalysisRuns(r);
    // A recovered run is the only unit of work for this scheduler invocation.
    // Do not publish the same recovered result a second time as the new slot result.
    if (r.recoveredOnly) {
      if (r.failed) console.error(`รอบค้าง #${r.run?.id || key} กู้คืนได้บางส่วน: ${r.failed} ชุด จะลองอีกครั้งในรอบถัดไป`);
      else if (r.noData) console.log(`กู้คืนรอบค้าง #${r.run?.id || key} แล้ว: ไม่มีข้อมูลใหม่ที่ต้องเรียก AI`);
      else console.log(`กู้คืนรอบค้าง #${r.run?.id || key} สำเร็จ; ไม่สร้างรอบใหม่ซ้อนในครั้งเดียวกัน`);
      return;
    }
    if (r.skipped) {
      if (r.cooldown) {
        console.log(`รอบ ${key} เลื่อนออกไปจนกว่าจะครบ 2 ชั่วโมงจากรอบก่อน (${r.recent?.key || "unknown"})`);
        scheduleScheduledRetry(r.recent);
      }
      if (r.noData) console.log(`รอบ ${key}: ไม่มีข้อมูลใหม่ ไม่มีการเรียก AI`);
      return;
    }
    if (r.failed) {
      console.error(`รอบวิเคราะห์ ${r.run?.id || key} ยังไม่สมบูรณ์: ${r.failed} ชุด จะกู้คืนในรอบ 2 ชั่วโมงถัดไป`);
      return;
    }
    console.log("วิเคราะห์อัตโนมัติทุก 2 ชั่วโมง:", r.n, "สกุลเงิน ล้มเหลว", r.failed);
    await publishAnalysisRound(r, "ทุก 2 ชั่วโมง");
  } catch (e) { console.error("ensureScheduledAnalysis:", e.message); }
  finally { scheduledAnalysisCheckRunning = false; }
}

async function syncReal() {
  let changed = false;
  for (const r of await q("select code from currencies where kind='real'")) {
    const d = await (await fetch(`${FX}/rate/USD/${r.code}`)).json();
    if (!(Number(d.rate) > 0)) continue;
    const u = p8(1 / Number(d.rate));
    const [before] = await q("select rate from currencies where code=?", [r.code]);
    await q([`update currencies set rate=${u} where code=${sq(r.code)};`,
      `insert into rate_history (code,rate,forecast,reason) values (${sq(r.code)},${u},${u},'ข้อมูลจริงจาก Frankfurter');`].join("\n"));
    if (Number(before?.rate) !== Number(u)) changed = true;
  }
  if (changed) await autos.publishLiveRoutes(["rates", "market", "history"]);
}

// ================= การแจ้งเตือน ประกาศ และรายงาน =================
let bot;


function reportEmbed(r, title) {
  const ch = (r.changes || []).map(x => ({ ...x, p: pct(x.n, x.o) }));
  const up = ch.filter(x => x.p > 0.05).length, dn = ch.filter(x => x.p < -0.05 && x.n > 0).length, zero = ch.filter(x => x.n === 0).length;
  const movers = [...ch].sort((a, b) => Math.abs(b.p) - Math.abs(a.p)).filter(x => Math.abs(x.p) > 0.005);
  const top = movers.slice(0, 5); // สรุปอันดับแรก 5 สกุล แต่รายละเอียดจะแสดงครบทุกสกุลที่เปลี่ยน
  const parseMeta = value => {
    try {
      const x = typeof value === "string" ? JSON.parse(value || "{}") : (value || {});
      if (Array.isArray(x)) return { factors: x };
      return x && typeof x === "object" ? x : {};
    } catch { return {}; }
  };
  const phaseTH = { proposal: "ข้อเสนอ", announced: "ประกาศแล้ว", approved: "อนุมัติแล้ว", implementing: "กำลังดำเนินงาน", operational: "เริ่มดำเนินงาน", realized: "เกิดผลจริง" };
  const flowTH = { intent: "ความตั้งใจ", planned: "แผนที่ยังไม่เกิดผล", execution: "เริ่มปฏิบัติ", observed: "พบผลจริง", quantified: "มีตัวเลขยืนยัน" };
  const effectText = f => Number.isFinite(Number(f.effect_pct)) && Number(f.effect_pct) !== 0 ? sgn(Number(f.effect_pct)) : "ผลเชิงคุณภาพ";
  const summary = new EmbedBuilder().setColor(COL.blue).setTitle(`รายงานภาวะตลาดสกุลเงิน · ${title}`)
    .setDescription(`สกุลเงินที่ประเมิน **${r.n ?? ch.length}** สกุล\nแข็งค่า ${up} · อ่อนค่า ${dn} · ทรงตัว ${ch.length - up - dn - zero} · สูญเสียมูลค่าทั้งหมด ${zero}\n\nรายงานแยกผลจากปัจจัยใหม่ ผลตกค้างจากสถานการณ์เดิม และมาตรการแก้ไขเหตุการณ์ เพื่อให้เห็นว่าการเปลี่ยนแปลงเกิดจากกลไกใดและไม่เกิดการนับเหตุการณ์ซ้ำ`)
    .setFooter({ text: "AWB · รายงานข้อมูลตลาดและกลไกเศรษฐกิจ" }).setTimestamp();

  if (r.evts?.length) {
    const eventGroups = groupAcceptedGlobalEvents(r.evts.map(x => ({
      source_event_id: x.id, global_event_id: x.global_event_id, source_code: x.code, country: x.country,
      title: x.title, detail: x.body, impact_already_applied_pct: x.impact, accepted_at: x.decided_at
    })));
    const eventLines = eventGroups.slice(0, 4).map(group => {
      const accepted = group.accepted_sources.map(source => `${source.source_code}${source.country ? ` (${source.country})` : ""} ${sgn(source.impact_already_applied_pct)}`).join(", ");
      return `**${group.global_event_id ? `🌐 เหตุการณ์โลก #${group.global_event_id}` : "เหตุการณ์เดิม"} · ${group.title}**\n${accepted ? `ประเทศที่ยอมรับแล้ว: ${accepted}\n` : ""}${String(group.detail || "").slice(0, 160)}\nผลตรงถูกบันทึกที่สกุลเงินต้นทางแล้ว; ประเมินเฉพาะผลทางอ้อมต่อประเทศอื่น`;
    }).join("\n\n");
    summary.addFields({ name: "เหตุการณ์โลกที่เจ้าของสกุลเงินยอมรับแล้ว", value: eventLines.slice(0, 950) });
  }
  if (r.world && r.world !== "(ยังไม่มี)") summary.addFields({ name: "บริบทสถานการณ์โลก", value: String(r.world).slice(0, 700) });
  if (top.length) {
    summary.addFields({ name: "สกุลเงินที่มีการเปลี่ยนแปลงสูงสุด", value: top.map(x =>
      `**${x.code}** ${dir(x.p)} ${sgn(x.p)} · อัตราเป้าหมาย ${fmt(x.n)} USD`
    ).join("\n").slice(0, 900) });
  } else {
    summary.addFields({ name: "ผลการประเมินรอบนี้", value: "ทุกสกุลเงินที่ประเมินไม่มีการเปลี่ยนแปลงที่ผ่านเกณฑ์การรายงานในรอบนี้ ระบบไม่สร้างเหตุการณ์หรือทิศทางตลาดขึ้นเอง และจะคงแยกติดตามแรงกดดันต่อเนื่องตามข้อมูลที่บันทึกไว้" });
  }
  const remedies = Array.isArray(r.counts?.remedies) ? r.counts.remedies : [];
  if (remedies.length) {
    const lines = remedies.slice(0, 4).map(x =>
      `**${x.code} · ${x.title}**\nคะแนนความสำเร็จ ${Math.round(Number(x.score || 0) * 100)}/100 · ผลต่ออัตรารอบนี้ ${sgn(Number(x.ch || 0))} · ฟื้นกลับสะสม ${Math.round(Number(x.recovered || 0) * 100)}%\n${String(x.reason || "ไม่มีคำอธิบายเพิ่มเติม").slice(0, 150)}${x.gaps ? `\nยังเหลือ: ${String(x.gaps).slice(0, 90)}` : ""}`
    ).join("\n\n");
    summary.addFields({ name: "ผลประเมินมาตรการแก้ไขสถานการณ์", value: lines.slice(0, 950) });
  }
  if (top.length) summary.setImage(barURL(top.map(x => x.code), top.map(x => +x.p.toFixed(2))));

  const detailEmbeds = movers.map(x => {
    const meta = parseMeta(x.factors), factors = Array.isArray(meta.factors) ? meta.factors : [];
    const ordinary = factors.filter(f => f.kind !== "carryover" && f.kind !== "remedy");
    const carry = factors.filter(f => f.kind === "carryover");
    const remedy = factors.filter(f => f.kind === "remedy");
    let analysis = String(meta.analysis || "").trim();
    if (!analysis && Math.abs(x.p) > 0.005 && carry.length && !ordinary.length) {
      analysis = "รอบนี้ไม่พบปัจจัยใหม่ที่ทำให้เกิดแรงเปลี่ยนแปลงโดยตรง แต่ค่าเงินยังเคลื่อนไหวจากแรงกดดันของสถานการณ์เดิมที่ระบบบันทึกไว้ ผลนี้จึงเป็นการส่งผ่านผลสะสม ไม่ใช่การเกิดเหตุการณ์เดิมขึ้นใหม่";
    }
    if (!analysis) analysis = publicReason(x.reason, 900) || "ระบบไม่พบคำอธิบายเชิงสาเหตุเพิ่มเติมที่บันทึกไว้สำหรับรายการนี้";
    const detail = new EmbedBuilder().setColor(x.p >= 0 ? COL.up : COL.down)
      .setTitle(`บทวิเคราะห์ AI · ${x.code}${x.country ? ` (${x.country})` : ""}`)
      .setDescription(`**${dir(x.p)} ${sgn(x.p)}** · อัตราเป้าหมาย ${fmt(x.n)} USD\n\n**บทวิเคราะห์เชิงลึก**\n${analysis.slice(0, 2500)}`)
      .setFooter({ text: "บทวิเคราะห์รายสกุลเงิน · แยกเหตุการณ์ใหม่และผลสะสม" });

    const factorLines = [];
    for (const f of ordinary.slice(0, 5)) {
      const phase = f.economic_stage || f.stage, flow = f.economic_flow || f.flow_evidence;
      const score = Number.isFinite(Number(f.economic_score)) ? ` · คะแนนนัยสำคัญ FX ${Number(f.economic_score)}/100` : "";
      const phaseText = phase ? ` · ${phaseTH[phase] || phase}` : "";
      const flowText = flow ? ` · หลักฐาน: ${flowTH[flow] || flow}` : "";
      const basis = f.economic_basis ? `\n  เกณฑ์ประเมิน: ${String(f.economic_basis).slice(0, 145)}` : "";
      factorLines.push(`• **${String(f.label || "กลไกเศรษฐกิจ").slice(0, 130)}**: ${effectText(f)}${score}${phaseText}${flowText}${basis}`);
    }
    for (const f of carry.slice(0, 5)) {
      const more = f.rounds_left != null ? ` · เหลือ ${f.rounds_left} รอบ` : "";
      const intensity = f.intensity != null ? ` · ความเข้มข้น ${(Number(f.intensity) * 100).toFixed(1)}%` : "";
      const mitigated = Number(f.mitigation_pct) > 0 ? ` · ลดแรงกดดันแล้ว ${Number(f.mitigation_pct).toFixed(1)}%` : "";
      factorLines.push(`• **ผลตกค้าง: ${String(f.event_title || f.label || "สถานการณ์เดิม").slice(0, 110)}**: ${effectText(f)}${more}${intensity}${mitigated}${f.detail ? `\n  ต้นเหตุ: ${String(f.detail).slice(0, 200)}` : ""}`);
    }
    for (const f of remedy.slice(0, 5)) {
      factorLines.push(`• **มาตรการแก้ไข: ${String(f.event_title || f.label || "เหตุการณ์").slice(0, 100)}** · คะแนน ${Math.round(Number(f.remedy_score || f.weight || 0) * 100)}/100 · ผลต่ออัตรารอบนี้ ${effectText(f)} · ฟื้นกลับสะสม ${Math.round(Number(f.recovered_pct || 0) * 100)}%${f.remedy_reason ? `\n  ผลประเมิน: ${String(f.remedy_reason).slice(0, 180)}` : ""}${f.remaining_gaps ? `\n  ประเด็นที่ยังเหลือ: ${String(f.remaining_gaps).slice(0, 130)}` : ""}`);
    }
    if (factorLines.length) detail.addFields({ name: "กลไกอุปสงค์-อุปทานและคะแนนความมีนัยสำคัญ", value: factorLines.join("\n").slice(0, 1020) });
    else detail.addFields({ name: "กลไกอุปสงค์-อุปทาน", value: "ไม่มีปัจจัยใหม่ที่ผ่านเกณฑ์ FX ในรอบนี้" });
    if (meta.outlook) detail.addFields({ name: "แนวโน้มระยะถัดไป", value: String(meta.outlook).slice(0, 800) });
    return detail;
  });
  return [summary, ...detailEmbeds];
}

// Discord จำกัดข้อความรวมของ Embed หนึ่งข้อความไว้ที่ 6,000 ตัวอักษร
// แยกเป็นชุดขนาดต่ำกว่าเพดาน เพื่อไม่ให้รายงานบทวิเคราะห์ยาวถูกปฏิเสธทั้งชุด
function embedTextLength(embed) {
  const e = typeof embed?.toJSON === "function" ? embed.toJSON() : (embed?.data || embed || {});
  return String(e.title || "").length + String(e.description || "").length
    + (Array.isArray(e.fields) ? e.fields.reduce((n, f) => n + String(f.name || "").length + String(f.value || "").length, 0) : 0)
    + String(e.footer?.text || "").length + String(e.author?.name || "").length;
}
function splitReportEmbeds(embeds, maxChars = 5400, maxEmbeds = 8) {
  const batches = []; let current = [], used = 0;
  for (const embed of embeds || []) {
    const size = embedTextLength(embed);
    if (current.length && (current.length >= maxEmbeds || used + size > maxChars)) {
      batches.push(current); current = []; used = 0;
    }
    current.push(embed); used += size;
  }
  if (current.length) batches.push(current);
  return batches;
}
function plainEmbed(embed) {
  return typeof embed?.toJSON === "function" ? embed.toJSON() : (embed?.data || embed || {});
}

async function queueAnalysisDelivery(runId, guildId, routeKey, batchNo, payload) {
  await q(`insert or ignore into analysis_run_deliveries
    (run_id,guild_id,route_key,batch_no,payload_json,status,attempts,next_attempt_at,created_at)
    values (?,?,?,?,?,'pending',0,datetime('now'),datetime('now'))`,
    [runId, guildId, routeKey, batchNo, JSON.stringify(payload)]);
}

// At-least-once delivery: successful route/batch rows are never sent again; failures retry
// with bounded backoff. The outbox survives process restarts and uses the guild ID explicitly.
async function dispatchPendingAnalysisDeliveries({ runId = null, guildIds = null, limit = 100 } = {}) {
  if (!ctx.bot?.isReady?.()) return { sent: 0, pending: 0 };
  const token = crypto.randomUUID();
  if (!(await acquireSystemLock("analysis-deliveries", token, 10).catch(() => false))) return { sent: 0, pending: 0, busy: true };
  try {
    const clauses = ["status='pending'", "(next_attempt_at is null or datetime(next_attempt_at)<=datetime('now'))"];
    const params = [];
    if (runId != null) { clauses.push("run_id=?"); params.push(runId); }
    if (guildIds?.length) {
      clauses.push(`guild_id in (${guildIds.map(() => "?").join(",")})`);
      params.push(...guildIds);
    }
    params.push(Math.max(1, Math.min(300, Math.trunc(Number(limit) || 100))));
    const pending = await q(`select run_id,guild_id,route_key,batch_no,payload_json,attempts
      from analysis_run_deliveries where ${clauses.join(" and ")}
      order by run_id,created_at,batch_no limit ?`, params);
    let sent = 0;
    for (const [index, job] of pending.entries()) {
      if (index && index % 10 === 0) await renewSystemLock("analysis-deliveries", token, 10);
      let payload;
      try { payload = JSON.parse(job.payload_json); }
      catch {
        await q(`update analysis_run_deliveries set status='failed',last_error='invalid_payload',updated_at=datetime('now')
          where run_id=? and guild_id=? and route_key=? and batch_no=?`, [job.run_id, job.guild_id, job.route_key, job.batch_no]).catch(() => {});
        continue;
      }
      const ok = await routeMessage(job.route_key, payload, job.guild_id);
      if (ok) {
        await q(`update analysis_run_deliveries set status='delivered',delivered_at=datetime('now'),last_error=null,updated_at=datetime('now')
          where run_id=? and guild_id=? and route_key=? and batch_no=?`, [job.run_id, job.guild_id, job.route_key, job.batch_no]);
        sent++;
      } else {
        const attempts = Number(job.attempts || 0) + 1;
        const delay = Math.min(60, Math.max(2, 2 ** Math.min(attempts, 5)));
        await q(`update analysis_run_deliveries set attempts=?,last_error='route_unavailable_or_send_failed',
          next_attempt_at=datetime('now',?),updated_at=datetime('now')
          where run_id=? and guild_id=? and route_key=? and batch_no=?`,
          [attempts, `+${delay} minutes`, job.run_id, job.guild_id, job.route_key, job.batch_no]);
      }
    }
    const [remaining] = await q(`select count(*) as n from analysis_run_deliveries where status='pending'`);
    return { sent, pending: Number(remaining?.n) || 0 };
  } finally {
    await releaseSystemLock("analysis-deliveries", token);
  }
}

function analysisRoundTitle(kind, key = "") {
  if (isUrgentKey(key)) return "วิเคราะห์ด่วนโดยผู้ดูแลระบบ";
  if (kind === "scheduled" || kind === "manual") return "ตามรอบ 2 ชั่วโมง";
  if (kind === "hourly") return "ประจำชั่วโมง (รอบเก่า)";
  if (kind === "event") return "วิเคราะห์เหตุการณ์";
  return "รอบวิเคราะห์";
}

// ข่าวที่เผยแพร่ในช่องข่าว: รายงานข้อเท็จจริงของสถานการณ์โลกเท่านั้น (ไม่แสดงสกุลเงินที่ได้รับผลกระทบ ผลต่ออัตรา หรือสถานะรอบวิเคราะห์)
function newsRoundEmbed(r) {
  const stories = newsStories(r.issues, 12);
  const worldEvents = formatWorldEvents(groupAcceptedGlobalEvents((Array.isArray(r.evts) ? r.evts : []).map(x => ({
    source_event_id: x.id, global_event_id: x.global_event_id, source_code: x.code, country: x.country,
    title: x.title, detail: x.body, impact_already_applied_pct: x.impact, accepted_at: x.decided_at
  }))), 5);
  const sections = [formatNewsStories(stories), worldEvents].filter(Boolean);
  const body = sections.length ? sections.join("\n\n") : "ไม่มีข่าวใหม่ในช่วงนี้";
  return new EmbedBuilder().setColor(COL.gold)
    .setTitle("ข่าวสถานการณ์โลก")
    .setDescription(body.slice(0, 3900))
    .setFooter({ text: "RP-BANK · ข่าวสถานการณ์โลก" }).setTimestamp();
}

// Every analysis entry point uses the same publisher and the same per-guild routing.
// When an operation has no interaction guild (e.g. accepted via DM), publish to each
// server's own route instead of a single legacy/global announcement channel.
async function publishAnalysisRound(r, title, { guildIds = null, notify = true, refreshBoards = true } = {}) {
  const embeds = reportEmbed(r, title);
  const batches = splitReportEmbeds(embeds);
  const newsPost = { embeds: [plainEmbed(newsRoundEmbed(r))] };
  const worldPost = r.world && r.world !== "(ยังไม่มี)"
    ? { embeds: [plainEmbed(new EmbedBuilder().setColor(COL.blue).setTitle("สรุปสถานการณ์โลก")
        .setDescription(String(r.world).slice(0, 3200)).setFooter({ text: "RP-BANK · สถานการณ์โลก" }).setTimestamp())] }
    : null;
  const logPost = { content: `รอบวิเคราะห์ ${r.run?.id || "-"} (${r.run?.kind || "analysis"}) เสร็จสิ้น · เปลี่ยนแปลง ${r.changes?.length || 0} สกุลเงิน · ข้อความที่รวบรวม ${r.events || 0} · ข้อผิดพลาด ${r.failed || 0}` };
  const targetGuilds = guildIds?.length
    ? guildIds.map(id => bot.guilds.cache.get(id)).filter(Boolean)
    : [...bot.guilds.cache.values()];
  // The full AI analysis report is NOT posted into the rate, market or history channels: those channels hold
  // pure data boards. It goes to the dedicated analysis channel, or to announcements when none is bound.
  const analysisRoutes = ["analysis", "announcements"];
  const singleJobs = [
    ["economy_news", newsPost],
    ...(worldPost ? [["world", worldPost]] : []),
    ["logs", logPost],
  ];

  // Stage only routes configured for that exact guild. Payloads are persisted before send,
  // so one server's failure never redirects the message to another server's channel.
  for (const guild of targetGuilds) {
    const neededRoutes = [...analysisRoutes, ...singleJobs.map(([route]) => route)];
    const configured = new Set((await q(`select route_key from guild_channel_routes where guild_id=?
      and route_key in (${neededRoutes.map(() => "?").join(",")})`, [guild.id, ...neededRoutes])).map(x => x.route_key));
    const reportRoute = analysisRoutes.find(route => configured.has(route));
    if (reportRoute) {
      for (let n = 0; n < batches.length; n++) {
        await queueAnalysisDelivery(r.run.id, guild.id, reportRoute, n, { embeds: batches[n].map(plainEmbed) });
      }
    }
    for (const [routeKey, payload] of singleJobs) {
      if (configured.has(routeKey)) await queueAnalysisDelivery(r.run.id, guild.id, routeKey, 0, payload);
    }
  }

  const delivery = await dispatchPendingAnalysisDeliveries({ runId: r.run.id, guildIds: targetGuilds.map(g => g.id), limit: 300 });
  if (notify) await notifyChanges(r.changes || []);
  // Live boards are data-driven and guild-scoped; refresh each guild's own configured board.
  if (refreshBoards) await autos.publishLiveRoutes(["rates", "market", "analysis", "history", "economy_news", "world", "economic_events"]);
  return { embeds, batches, delivery };
}

async function restoreCompletedAnalysisResult(run) {
  const changes = await q(`select a.code,c.name,c.country,a.old_rate as o,a.new_rate as n,a.severity,a.confidence,a.reason,a.factors
    from analysis_log a left join currencies c on c.code=a.code where a.run_id=?`, [run.id]);
  const evts = await q(`select e.id,e.global_event_id,e.code,c.country,e.title,e.body,e.impact,e.decided_at
    from awb_events e left join currencies c on c.code=e.code
    where e.status='accepted' and e.cross_effect_run_id=?
    order by e.id desc limit 10`, [run.id]);
  let issues = [], counts = {};
  try { issues = JSON.parse(run.issues || "[]"); } catch {}
  try { counts = JSON.parse(run.sources || "{}"); } catch {}
  if (!Array.isArray(issues)) issues = [];
  if (!counts || typeof counts !== "object" || Array.isArray(counts)) counts = {};
  return { run, n: Number(run.n) || changes.length, events: Number(counts.messages) || 0, failed: 0,
    changes, evts, world: issues.length ? String(run.world || "") : "", issues, counts };
}

async function recoverRecentAnalysisDeliveries() {
  // A bounded look-back restores recent completed reports without replaying old history.
  const recent = await q(`select * from analysis_runs where status='done'
    and finished_at >= datetime('now','-4 hour') order by id desc limit 30`);
  for (const run of recent) {
    const restored = await restoreCompletedAnalysisResult(run);
    await publishAnalysisRound(restored, analysisRoundTitle(run.kind, run.key), { notify: false, refreshBoards: false });
  }
}

async function publishRecoveredAnalysisRuns(result) {
  for (const recovered of result?.recoveredRuns || []) {
    if (!recovered?.run || recovered.failed || recovered.noData || recovered.skipped) continue;
    await publishAnalysisRound(recovered, analysisRoundTitle(recovered.run.kind, recovered.run.key));
  }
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
        .setDescription(`**อัตราแลกเปลี่ยนปัจจุบัน**\n# ${fmt(x.n)} USD\n${dir(p)} ${sgn(p)} (อัตราเดิม ${fmt(x.o)} USD)\nเหตุผล: ${publicReason(x.reason, 200) || "-"}`)
        .setImage(lineURL(pts, p >= 0, 560, 220)).setFooter({ text: "ปิดการแจ้งเตือนได้ด้วยคำสั่ง /notify · ตรวจสอบรายละเอียดด้วยคำสั่ง /audit" })] });
      if (ok) { sent++; await sleep(1000); }
    }
  } catch (e) { console.error("notifyChanges:", e.message); }
}

// ================= ระบบเหตุการณ์ (ต้องยอมรับเป็นรายเหตุการณ์ ไม่ผูกกับสัญญา) =================
const row = (...b) => new ActionRowBuilder().addComponents(...b);
const btn = (id, label, style) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);

async function offerPayload(ev, c) {
  const pts = (await histPts(c.code, 30)).map(h => h.rate), nr = p8(c.rate * (1 + ev.impact / 100));
  return { embeds: [new EmbedBuilder().setColor(COL.gold).setTitle(`ข้อเสนอเหตุการณ์โลก #${ev.global_event_id || ev.id} · ${c.code}`)
    .setDescription(`## ${ev.title}\n${ev.body}\n\n🌐 เหตุการณ์นี้เป็นเหตุการณ์ร่วมระดับโลก รหัสเดียวกันอาจปรากฏในหลายประเทศ ผลกระทบข้ามประเทศจะประเมินจากความเชื่อมโยงทางเศรษฐกิจจริง`)
    .addFields(
      { name: "ผลต่ออัตราแลกเปลี่ยนหากยอมรับเหตุการณ์", value: `${dir(ev.impact)} ${sgn(ev.impact)}\n${fmt(c.rate)} USD เป็น ${fmt(nr)} USD`, inline: true },
      { name: "กำหนดตอบรับ", value: `<t:${unix(ev.expires_at)}:R>`, inline: true })
    .setImage(lineURL(pts, ev.impact >= 0, 560, 220))
    .setFooter({ text: "การยอมรับต้องทำแยกแต่ละประเทศ ผลตรงเกิดกับสกุลเงินผู้ยอมรับ ส่วนผลต่อประเทศอื่นจะเข้ารอบวิเคราะห์ถัดไป" })],
    components: [row(btn(`ev:a:${ev.id}`, "ยอมรับเหตุการณ์", ButtonStyle.Success), btn(`ev:d:${ev.id}`, "ปฏิเสธ", ButtonStyle.Danger))] };
}

async function createOffer(c, preferredGuildId = null, sharedOccurrence = null) {
  const code = String(c.code || "").toUpperCase();
  const lockKey = `event-offer:${code.replace(/[^A-Z0-9_-]/g, "").slice(0, 16)}`;
  const token = crypto.randomUUID();
  if (!(await acquireSystemLock(lockKey, token, 15).catch(() => false))) return "pending";
  let generated = null, eventId = null;
  try {
    // Re-check under the per-currency lease. This closes the race between the hourly
    // scheduler and an administrator manually requesting an offer for the same currency.
    const [pending] = await q("select id from awb_events where code=? and status='pending' and expires_at>datetime('now') limit 1", [code]);
    if (pending) return "pending";

    const occurrence = sharedOccurrence || await ensureGlobalEventOccurrence(analysisSlotKey(new Date(), TZN));
    const [sameIncident] = await q("select id from awb_events where code=? and global_event_id=? and status<>'undelivered' limit 1", [code, occurrence.id]);
    if (sameIncident) return "pending"; // one currency must not accept the same global incident twice
    generated = await reserveGeneratedEvent(c.country, code, occurrence);
    await renewSystemLock(lockKey, token, 15);
    const impact = Math.round((generated.impactMin + Math.random() * (generated.impactMax - generated.impactMin)) * 10) / 10;
    await q("insert into awb_events (code,owner_id,type,title,body,impact,expires_at,global_event_id) values (?,?,?,?,?,?,?,?)",
      [code, c.owner_id, generated.type, generated.title, generated.body, impact, sqlTime(Date.now() + OFFER_HOURS * 3600e3), generated.globalEventId]);
    const [ev] = await q("select * from awb_events where code=? and owner_id=? and type=? order by id desc limit 1", [code, c.owner_id, generated.type]);
    if (!ev) throw new Error("ไม่สามารถบันทึกข้อเสนอเหตุการณ์ AI ลงฐานข้อมูลได้");
    eventId = ev.id;
    const payload = await offerPayload(ev, c);
    if (await dm(c.owner_id, payload)) return "dm";
    // หากส่ง DM ไม่ได้ ให้เลือกเฉพาะ Server ที่เจ้าของสกุลเงินเป็นสมาชิก และใช้ช่องประกาศของ Server นั้น
    const guildOrder = preferredGuildId
      ? [...bot.guilds.cache.values()].filter(g => g.id === preferredGuildId)
      : [...bot.guilds.cache.values()];
    for (const guild of guildOrder) {
      const member = await guild.members.fetch(c.owner_id).catch(() => null);
      if (!member) continue;
      const sent = await withGuildContext(guild.id, () => announce({
        content: `<@${c.owner_id}> ขอแจ้งข้อเสนอเหตุการณ์สำหรับสกุลเงิน ${code}`,
        ...payload,
        allowedMentions: { users: [c.owner_id] },
      }));
      if (sent) return "channel";
    }
    await q("update awb_events set status='undelivered',decided_at=datetime('now') where id=? and status='pending'", [eventId]);
    await releaseGeneratedEvent(generated.eventKey, generated.countryKey);
    return "none";
  } catch (error) {
    if (eventId) await q("update awb_events set status='undelivered',decided_at=datetime('now') where id=? and status='pending'", [eventId]).catch(() => {});
    if (generated) await releaseGeneratedEvent(generated.eventKey, generated.countryKey).catch(() => {});
    throw error;
  } finally {
    await releaseSystemLock(lockKey, token);
  }
}

async function tickEvents() {
  if (!guildSetupReady) return;
  const token = crypto.randomUUID();
  if (!(await acquireSystemLock("event-scheduler", token, 15).catch(() => false))) return;
  try {
    const [analysisLease] = await q("select owner_token from system_locks where lock_key='analysis' and expires_at>datetime('now') limit 1");
    if (analysisLease) {
      console.log("ข้าม Event scheduler รอบนี้: ระบบวิเคราะห์ค่าเงินกำลังทำงานอยู่");
      return;
    }
    await q("update contracts set status='expired' where status='pending' and expires_at is not null and expires_at < datetime('now')");
    if ((await getMeta("events_on")) === "0") return;
    await q("update awb_events set status='expired', decided_at=datetime('now') where status='pending' and expires_at < datetime('now')");
    for (const ev of await q("select * from awb_events where status='pending' and reminded=0 and expires_at < datetime('now','+8 hour')")) {
      await q("update awb_events set reminded=1 where id=?", [ev.id]);
      await dm(ev.owner_id, { content: `ขอเรียนแจ้งว่าข้อเสนอเหตุการณ์ "${ev.title}" ของสกุลเงิน **${ev.code}** จะสิ้นสุดระยะเวลาตอบรับภายใน 8 ชั่วโมง หากไม่ตอบรับ เหตุการณ์จะไม่มีผลใดๆ` });
    }
    const cand = await q(`select c.code,c.name,c.country,c.rate,c.owner_id from currencies c
      where c.owner_id is not null and c.locked=0 and c.rate>0 and coalesce(c.kind,'rp')='rp'
      and c.created_at <= datetime('now','-3 day')
      and exists (select 1 from contracts k where k.user_id=c.owner_id and k.code=c.code and k.status='accepted')
      and not exists (select 1 from awb_events e where e.code=c.code and e.status<>'undelivered' and (e.status='pending' or e.created_at > datetime('now','-5 day')))`);
    const notificationReady = [];
    for (const c of cand) {
      if ((await getMeta("dm:" + c.owner_id)) !== "0") notificationReady.push(c);
    }
    if (!notificationReady.length) return;
    const occurrence = await ensureGlobalEventOccurrence(analysisSlotKey(new Date(), TZN));
    const recipients = selectGlobalEventRecipients(notificationReady, occurrence.id, MAX_GLOBAL_EVENT_OFFERS_PER_TICK);
    let delivered = 0, skipped = 0;
    for (const c of recipients) {
      await renewSystemLock("event-scheduler", token, 15);
      const result = await createOffer(c, null, occurrence); // same Global Event ID, title, and body for every recipient
      if (result === "dm" || result === "channel") delivered++;
      else skipped++;
      await sleep(650); // keep Discord delivery comfortably below burst limits
    }
    console.log(`[RP-BANK] Global Event #${occurrence.id}: ส่งถึง ${delivered}/${recipients.length} ประเทศ; ผู้มีสิทธิ์ ${notificationReady.length}; ข้าม ${skipped}`);
  } catch (e) { console.error("tickEvents:", e.message); }
  finally { await releaseSystemLock("event-scheduler", token); }
}

// Accepted events are intentionally not analyzed immediately. Their cross-currency
// effects are collected by processRun() during the next scheduled two-hour round.

async function onEventButton(i, act, id) {
  await i.deferUpdate();
  const [ev] = await q("select *, (expires_at < datetime('now')) as late from awb_events where id=?", [id]);
  if (!ev) return i.followUp({ content: "ไม่พบเหตุการณ์ที่ระบุ", ...eph });
  if (i.user.id !== ev.owner_id) return i.followUp({ content: "เหตุการณ์นี้ไม่ใช่ของท่าน", ...eph });
  if (ev.status !== "pending") return i.followUp({ content: `เหตุการณ์นี้${STATUS[ev.status] || "ได้รับการดำเนินการแล้ว"}`, ...eph });
  const old = i.message.embeds.map(e => EmbedBuilder.from(e));
  if (ev.late) {
    await q("update awb_events set status='expired', decided_at=datetime('now') where id=?", [id]);
    return i.editReply({ content: "ข้อเสนอนี้สิ้นสุดระยะเวลาตอบรับแล้ว ไม่มีผลต่ออัตราแลกเปลี่ยน", embeds: old, components: [] });
  }
  if (act === "d") {
    await q("update awb_events set status='declined', decided_at=datetime('now') where id=?", [id]);
    return i.editReply({ content: "ท่านได้ปฏิเสธเหตุการณ์นี้ ไม่มีผลต่ออัตราแลกเปลี่ยน", embeds: old, components: [] });
  }
  const [c] = await q("select * from currencies where code=?", [ev.code]);
  if (!c || !(c.rate > 0) || c.locked) {
    await q("update awb_events set status='expired', decided_at=datetime('now') where id=?", [id]);
    return i.editReply({ content: "สกุลเงินนี้ไม่อยู่ในสถานะที่รับเหตุการณ์ได้ในขณะนี้ ข้อเสนอจึงสิ้นสุดลง", embeds: old, components: [] });
  }
  const claim = await q("update awb_events set status='accepted', decided_at=datetime('now') where id=? and status='pending' returning id", [id]);
  if (!claim.length) return i.followUp({ content: "เหตุการณ์นี้ได้รับการดำเนินการแล้ว", ...eph });
  try {   // บันทึกค่าเงิน ประวัติ และบริบทของรอบวิเคราะห์ในคำสั่งเดียว คำนวณจากอัตราปัจจุบัน ณ เวลาบันทึก
    const reason = `เหตุการณ์: ${ev.title} (${sgn(ev.impact)})`.slice(0, 200);
    const detail = JSON.stringify({ sev: "event", factors: [{ src: "system", label: ev.title, effect_pct: ev.impact, weight: 1 }] });
    const ctx = `[AWB GLOBAL EVENT #${ev.global_event_id || ev.id}] สกุลเงิน ${c.code}: ${ev.title} - ${ev.body} (ปรับอัตราต้นทางแล้ว ${sgn(ev.impact)} ใช้เป็นบริบทสำหรับผลข้ามประเทศ ไม่ต้องปรับซ้ำ)`;
    const evTotal = 1 + Number(ev.impact) / 100;
    // รุ่นนี้ปิดระบบทยอยปรับทุก 5 นาที: บันทึกอัตราเป้าหมายทันทีในธุรกรรมเดียว
    const rateSQL = [
      `update currencies set rate=${evTotal > 0 ? `cast(printf('%.8g',rate*${evTotal.toPrecision(11)}) as real)` : "0"} where code=${sq(c.code)} and rate>0 and locked=0;`,
      `insert into rate_history (code,rate,forecast,reason,detail) select code,rate,rate,${sq(reason)},${sq(detail)} from currencies where code=${sq(c.code)};`,
    ];
    await q([
      ...rateSQL,
      `insert or ignore into economic_shocks (fingerprint,code,source_event_id,title,detail,kind,initial_pct,carry_pct,intensity,decay,rounds_left,active) values (${sq("awb:" + id)},${sq(c.code)},${id},${sq(ev.title)},${sq(ev.body)},${sq(ev.type || "event")},${ev.impact},${clamp(ev.impact * 0.10,-1.25,1.25)},1,${economy.SHOCK_DECAY},${economy.SHOCK_HORIZON},1);`,
      `insert into events (channel,author,content,analyzed) values ('AWB','AWB EVENT',${sq(ctx)},1);`,
      `update awb_events set cross_effect_run_id=(select cross_effect_run_id from global_event_occurrences where id=global_event_id) where id=${Number(ev.id)} and global_event_id is not null and exists(select 1 from global_event_occurrences where id=global_event_id and cross_effect_run_id is not null);`,
    ].join("\n"));
  } catch (e) {
    await q("update awb_events set status='pending', decided_at=null where id=?", [id]).catch(() => {});
    throw e;
  }
  const [now] = await q("select rate from currencies where code=?", [c.code]);
  const [globalImpactState] = ev.global_event_id ? await q("select cross_effect_run_id from global_event_occurrences where id=?", [ev.global_event_id]) : [];
  const crossImpactMessage = globalImpactState?.cross_effect_run_id
    ? `ผลกระทบข้ามประเทศของเหตุการณ์โลกนี้ประเมินไปแล้วในรอบ #${globalImpactState.cross_effect_run_id}; การยอมรับครั้งนี้จึงไม่สร้างแรงกระทบซ้ำ`
    : `ผลกระทบต่อประเทศอื่นจากเหตุการณ์โลก #${ev.global_event_id || ev.id} จะถูกรวมในการวิเคราะห์อัตโนมัติรอบถัดไป`;
  const target = Number(c.rate) * Math.max(0, 1 + Number(ev.impact) / 100);
  const pts = (await histPts(c.code, 30)).map(h => h.rate), up = ev.impact >= 0;
  await i.editReply({ content: "", components: [], embeds: [new EmbedBuilder().setColor(up ? COL.up : COL.down)
    .setTitle(`เหตุการณ์โลก #${ev.global_event_id || ev.id} · ${ev.title} · ${c.code}`)
    .setDescription(`${ev.body}\n\n**อัตราแลกเปลี่ยนปัจจุบัน**\n# ${fmt(now.rate)} USD\n${dir(ev.impact)} ${sgn(ev.impact)} ระบบบันทึกอัตราเป้าหมาย **${fmt(target)} USD** ทันที\n\n${crossImpactMessage}`)
    .setImage(lineURL(pts, up, 560, 220)).setFooter(foot())] });
  const eventNotice = { embeds: [new EmbedBuilder().setColor(up ? COL.up : COL.down)
    .setTitle(`ประกาศเหตุการณ์โลก #${ev.global_event_id || ev.id} · ${ev.title}`)
    .setDescription(`**${c.name} (${c.code})** · ${c.country}\n${ev.body}\n\nอัตราแลกเปลี่ยน${dir(ev.impact)} ${sgn(ev.impact)} ระบบบันทึกอัตราเป้าหมาย **${fmt(target)} USD** ทันที`)
    .setImage(lineURL(pts, up, 560, 220)).setFooter(foot()).setTimestamp()] };
  if (ev.global_event_id) {
    const related = await q("select code,status from awb_events where global_event_id=? order by id limit 20", [ev.global_event_id]);
    const members = [...new Set(related.map(x => x.code).filter(Boolean))];
    if (members.length) eventNotice.embeds[0].addFields({ name: "ประเทศ/สกุลเงินที่เชื่อมกับเหตุการณ์เดียวกัน", value: members.join(", ").slice(0, 1000) });
  }
  await announce(eventNotice);
  if (i.guildId) {
    await routeMessage("economic_events", eventNotice, i.guildId);
    await routeMessage("history", eventNotice, i.guildId);
  } else {
    await broadcastRoute("economic_events", eventNotice);
    await broadcastRoute("history", eventNotice);
  }
  // The accepted event has already changed its source rate; update live boards before the next two-hour cross-impact analysis.
  await autos.publishLiveRoutes(["rates", "market", "history"]);
  console.log(`[AWB event ${id}] accepted; cross-currency impact queued for the next two-hour analysis`);
}

// ================= สัญญารับรองอัตราแลกเปลี่ยน (ส่งทาง DM ต้องกดยอมรับเอง) =================
function contractPayload(id, p, code) {
  return { embeds: [new EmbedBuilder().setColor(COL.gold).setTitle("สัญญารับรองอัตราแลกเปลี่ยนสำหรับการโรลเพลย์ · AWB")
    .setDescription(CONTRACT_TEXT)
    .addFields(p ? { name: "สกุลเงินที่ขอเปิดใช้งาน", value: `**${code}** · ${p.name} (${p.country})\n1 ${code} เท่ากับ ${fmt(p.usd)} USD` } : { name: "สกุลเงิน", value: `**${code}**` })
    .setFooter({ text: `สัญญาฉบับที่ ${CONTRACT_VERSION} · ต้องกดยอมรับด้วยบัญชีของท่านเอง` })],
    components: [row(btn(`ct:y:${id}`, "ยอมรับสัญญา", ButtonStyle.Success), btn(`ct:n:${id}`, "ปฏิเสธ", ButtonStyle.Secondary))] };
}

async function onContract(i, act, id) {
  await i.deferUpdate();
  const [ct] = await q("select *, (expires_at is not null and expires_at < datetime('now')) as late from contracts where id=?", [id]);
  if (!ct) return i.followUp({ content: "ไม่พบสัญญาที่ระบุ", ...eph });
  if (i.user.id !== ct.user_id) return i.followUp({ content: "สัญญานี้ไม่ใช่ของท่าน", ...eph });
  if (ct.status !== "pending") return i.followUp({ content: "สัญญานี้ไม่อยู่ในสถานะรอการยอมรับแล้ว", ...eph });
  if (ct.late) {
    await q("update contracts set status='expired' where id=?", [id]);
    return i.editReply({ content: "สัญญานี้สิ้นสุดระยะเวลาตอบรับแล้ว กรุณายื่นคำขอใหม่ด้วยคำสั่ง /createcurrency", embeds: [], components: [] });
  }
  if (act === "n") {
    await q("update contracts set status='declined' where id=?", [id]);
    return i.editReply({ content: "ท่านได้ปฏิเสธสัญญา ระบบจึงไม่เปิดใช้งานสกุลเงินดังกล่าว", embeds: [], components: [] });
  }
  const p = ct.payload ? JSON.parse(ct.payload) : null;
  if (p) {
    const pk = p.kind === "union" ? "union" : null;
    const [mine] = pk ? [] : await q("select code from currencies where owner_id=? and coalesce(kind,'rp')='rp'", [ct.user_id]);
    if (mine) { await q("update contracts set status='failed' where id=?", [id]); return i.editReply({ content: `ท่านมีสกุลเงิน ${mine.code} อยู่แล้ว`, embeds: [], components: [] }); }
    try { await q("insert into currencies (code,name,country,rate,owner_id,kind) values (?,?,?,?,?,?)", [ct.code, p.name, p.country, p.usd, ct.user_id, pk]); }
    catch { await q("update contracts set status='failed' where id=?", [id]); return i.editReply({ content: "รหัสสกุลเงินนี้ถูกใช้งานแล้ว กรุณายื่นคำขอใหม่ด้วยรหัสอื่น", embeds: [], components: [] }); }
    await q("insert into rate_history (code,rate,forecast,reason) values (?,?,?,?)", [ct.code, p.usd, p.usd, "อัตราเริ่มต้นที่เจ้าของสกุลเงินกำหนด"]);
    if (pk) await q("insert or ignore into unions (code,utype) values (?,?)", [ct.code, p.utype || "union"]);
    roles.queueSync(ct.code);                                  // สร้างยศและมอบให้เจ้าของอัตโนมัติ
  } else {
    const [c] = await q("select code from currencies where code=? and owner_id=?", [ct.code, ct.user_id]);
    if (!c) { await q("update contracts set status='terminated' where id=?", [id]); return i.editReply({ content: "ไม่พบสกุลเงินที่เกี่ยวข้องกับสัญญานี้", embeds: [], components: [] }); }
  }
  await q("update contracts set status='accepted', signed_at=datetime('now') where id=?", [id]);
  const [c] = await q("select * from currencies where code=?", [ct.code]);
  await i.editReply({ content: "", components: [], embeds: [new EmbedBuilder().setColor(COL.up).setTitle(`สัญญามีผลใช้บังคับ · ${ct.code}`)
    .setDescription(`**${c.name}** · ${c.country}\n**อัตราแลกเปลี่ยนปัจจุบัน**\n# ${fmt(c.rate)} USD\nการยอมรับสัญญามิใช่การยอมรับเหตุการณ์ใดๆ ข้อเสนอเหตุการณ์แต่ละรายการต้องได้รับการยอมรับแยกต่างหาก`).setFooter(foot())] });
  if (p) await announce({ embeds: [new EmbedBuilder().setColor(COL.blue).setTitle(p.kind === "union" ? "ประกาศเปิดใช้งานสกุลเงินรวมใหม่" : "ประกาศเปิดใช้งานสกุลเงินใหม่")
    .setDescription(`# ${c.code}\n**${c.name}** · ${c.country}\nอัตราแลกเปลี่ยนเริ่มต้น 1 ${c.code} เท่ากับ **${fmt(c.rate)} USD**\nเจ้าของสกุลเงิน <@${ct.user_id}>`)
    .setImage(lineURL([c.rate, c.rate], true, 560, 160)).setFooter(foot()).setTimestamp()] });
}

// ================= คำสั่ง =================
const codeOpt = o => o.setName("code").setDescription("รหัสสกุลเงิน เช่น USD").setRequired(true);
const chOpt = o => o.setName("channel").setDescription("ห้อง หมวดหมู่ หรือฟอรัม").setRequired(true)
  .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildForum, ChannelType.GuildCategory);
const usdOpt = o => o.setName("usd").setDescription("อัตราแลกเปลี่ยนต่อ 1 หน่วย เป็นดอลลาร์สหรัฐ").setRequired(true).setMinValue(0.0001).setMaxValue(10000);
const commands = [
  new SlashCommandBuilder().setName("help").setDescription("แสดงคู่มือการใช้งานระบบ AWB"),
  new SlashCommandBuilder().setName("rules").setDescription("แสดงกฎระเบียบการใช้งานระบบ AWB"),
  new SlashCommandBuilder().setName("rate").setDescription("ตรวจสอบอัตราแลกเปลี่ยนและแนวโน้ม (เลือกได้หลายสกุลหรือทั้งตลาด)")
    .addStringOption(multiOpt(false, "สกุลเงิน หลายสกุลได้ เช่น THB,JPY หรือ ALL (เว้นว่าง = ทั้งตลาด)"))
    .addStringOption(o => o.setName("sort").setDescription("เรียงลำดับเมื่อแสดงหลายสกุล").addChoices({ name: "การเปลี่ยนแปลงมากสุด", value: "change" }, { name: "รหัส", value: "code" }, { name: "อัตรา", value: "rate" }, { name: "แนวโน้ม 7 วัน", value: "week" }))
    .addIntegerOption(o => o.setName("limit").setDescription("จำนวนที่แสดง 5 ถึง 40 (ค่าเริ่มต้น 25)").setMinValue(5).setMaxValue(40)),
  new SlashCommandBuilder().setName("market").setDescription("แสดงภาวะตลาดสกุลเงินโดยสรุป"),
  new SlashCommandBuilder().setName("convert").setDescription("แปลงสกุลเงินพร้อมแสดงแนวโน้มของคู่สกุลเงิน")
    .addNumberOption(o => o.setName("amount").setDescription("จำนวนเงิน").setRequired(true))
    .addStringOption(o => o.setName("from").setDescription("สกุลเงินต้นทาง").setRequired(true))
    .addStringOption(o => o.setName("to").setDescription("สกุลเงินปลายทาง").setRequired(true)),
  new SlashCommandBuilder().setName("createcurrency").setDescription("ยื่นคำขอเปิดสกุลเงิน (ระบบส่งสัญญาทางข้อความส่วนตัว)")
    .addStringOption(o => o.setName("code").setDescription("รหัสสกุลเงิน 3 ตัวอักษร เช่น XYZ").setRequired(true).setMinLength(3).setMaxLength(3))
    .addStringOption(o => o.setName("name").setDescription("ชื่อสกุลเงิน").setRequired(true).setMaxLength(40))
    .addStringOption(o => o.setName("country").setDescription("ประเทศ").setRequired(true).setMaxLength(40))
    .addNumberOption(usdOpt),
  new SlashCommandBuilder().setName("mycurrency").setDescription("แสดงข้อมูลสกุลเงิน สถิติเหตุการณ์ และสถานะสัญญาของท่าน").addStringOption(multiOpt(false, "สกุลเงินที่จะดู หลายสกุลได้ หรือ ALL = สรุปทุกสกุลของท่าน")),
  new SlashCommandBuilder().setName("events").setDescription("แสดงเหตุการณ์ล่าสุดที่เจ้าของสกุลเงินยอมรับแล้ว").addStringOption(multiOpt(false, "กรองตามสกุลเงิน หลายสกุลได้ (เว้นว่าง = ทั้งหมด)"))
    .addStringOption(o => o.setName("status").setDescription("สถานะเหตุการณ์ (ค่าเริ่มต้น ที่ยอมรับแล้ว)").addChoices({ name: "ยอมรับแล้ว", value: "accepted" }, { name: "ปฏิเสธ", value: "declined" }, { name: "สิ้นสุดระยะเวลา", value: "expired" }, { name: "รอตอบรับ", value: "pending" }, { name: "ทั้งหมด", value: "all" })),
  new SlashCommandBuilder().setName("situation").setDescription("บันทึกสถานการณ์หรือประกาศที่เกี่ยวข้อง")
    .addStringOption(o => o.setName("text").setDescription("ข้อความสถานการณ์หรือประกาศ").setRequired(true).setMaxLength(1500)),
  new SlashCommandBuilder().setName("notify").setDescription("ตั้งค่าการรับการแจ้งเตือนทางข้อความส่วนตัว")
    .addBooleanOption(o => o.setName("on").setDescription("เปิดการแจ้งเตือน").setRequired(true)),
  new SlashCommandBuilder().setName("audit").setDescription("ตรวจสอบเหตุผลและประวัติการเปลี่ยนแปลงอัตราแลกเปลี่ยน")
    .addSubcommand(s => s.setName("code").setDescription("ประวัติการเปลี่ยนแปลงของสกุลเงิน").addStringOption(codeOpt))
    .addSubcommand(s => s.setName("run").setDescription("สรุปรอบการวิเคราะห์ (ผู้ดูแลระบบ)").addIntegerOption(o => o.setName("id").setDescription("เลขรอบ (เว้นว่าง = ล่าสุด)")))
    .addSubcommand(s => s.setName("rollback").setDescription("ย้อนกลับผลของรอบการวิเคราะห์ (ผู้ดูแลระบบ)").addIntegerOption(o => o.setName("id").setDescription("เลขรอบ").setRequired(true)))
    .addSubcommand(s => s.setName("deleterun").setDescription("ลบผลและบันทึกของรอบเฉพาะรอบ เช่นรอบทดสอบ (ผู้ดูแลระบบ)").addIntegerOption(o => o.setName("id").setDescription("เลขรอบ").setRequired(true))
      .addBooleanOption(o => o.setName("reprocess").setDescription("คืนข้อความและปฏิกิริยาของรอบนั้นเข้าคิวเพื่อวิเคราะห์ใหม่"))),
  new SlashCommandBuilder().setName("analyze").setDescription("วิเคราะห์ด่วนทันที ข้ามรอบ 2 ชั่วโมงและแทรกคิว (ผู้ดูแลระบบ)").setDefaultMemberPermissions(ADMIN),
  new SlashCommandBuilder().setName("setrate").setDescription("กำหนดอัตราแลกเปลี่ยนโดยตรง (ผู้ดูแลระบบ)").setDefaultMemberPermissions(ADMIN)
    .addStringOption(multiOpt(true, "สกุลเงินที่จะปรับ หลายสกุลได้ เช่น THB,JPY หรือ ALL (ALL -THB = ยกเว้น)"))
    .addNumberOption(o => o.setName("usd").setDescription("อัตราใหม่ต่อ 1 หน่วยเป็นดอลลาร์ (0 = สูญเสียมูลค่า) ใช้กับสกุลเดียว").setMinValue(0).setMaxValue(10000))
    .addNumberOption(o => o.setName("percent").setDescription("หรือปรับเป็นร้อยละ เช่น -10 หรือ 5 (ใช้กับหลายสกุลได้)").setMinValue(-100).setMaxValue(1000))
    .addBooleanOption(o => o.setName("lock").setDescription("ล็อกอัตราไม่ให้ระบบวิเคราะห์ปรับเปลี่ยน"))
    .addStringOption(o => o.setName("reason").setDescription("เหตุผลที่บันทึกในประวัติ").setMaxLength(100))
    .addBooleanOption(o => o.setName("confirm").setDescription("ยืนยันเมื่อปรับมากกว่า 5 สกุลเงิน")),
  new SlashCommandBuilder().setName("delcurrency").setDescription("ยกเลิกสกุลเงิน (ผู้ดูแลระบบ)").setDefaultMemberPermissions(ADMIN).addStringOption(codeOpt),
  new SlashCommandBuilder().setName("addreal").setDescription("เพิ่มสกุลเงินจริงจาก Frankfurter (ผู้ดูแลระบบ)").setDefaultMemberPermissions(ADMIN).addStringOption(codeOpt),
  new SlashCommandBuilder().setName("rep").setDescription("ยืนยันผู้แทนของประเทศหรือองค์กร (ผู้ดูแลระบบ)").setDefaultMemberPermissions(ADMIN)
    .addSubcommand(s => s.setName("add").setDescription("ยืนยันผู้ใช้เป็นผู้แทนของสกุลเงิน")
      .addUserOption(o => o.setName("user").setDescription("ผู้แทน").setRequired(true)).addStringOption(codeOpt)
      .addStringOption(o => o.setName("role").setDescription("บทบาท").addChoices({ name: "เจ้าหน้าที่รัฐ", value: "official" }, { name: "ผู้แทน", value: "rep" })))
    .addSubcommand(s => s.setName("remove").setDescription("ถอนสถานะผู้แทน").addUserOption(o => o.setName("user").setDescription("ผู้แทน").setRequired(true)).addStringOption(codeOpt))
    .addSubcommand(s => s.setName("list").setDescription("แสดงรายชื่อผู้แทน").addStringOption(o => o.setName("code").setDescription("รหัสสกุลเงิน (เว้นว่าง = ทั้งหมด)"))),
  new SlashCommandBuilder().setName("contract").setDescription("จัดการสัญญารับรองอัตราแลกเปลี่ยน (ผู้ดูแลระบบ)").setDefaultMemberPermissions(ADMIN)
    .addSubcommand(s => s.setName("pending").setDescription("แสดงสัญญาที่รอการยอมรับ"))
    .addSubcommand(s => s.setName("resend").setDescription("ส่งสัญญาให้เจ้าของสกุลเงินอีกครั้ง").addStringOption(codeOpt))
    .addSubcommand(s => s.setName("sendall").setDescription("ส่งสัญญาฉบับปัจจุบันให้เจ้าของสกุลเงินที่ยังไม่ได้ยอมรับ")),
  new SlashCommandBuilder().setName("announce").setDescription("กำหนดช่องประกาศข่าวและรายงานตลาด (ผู้ดูแลระบบ)").setDefaultMemberPermissions(ADMIN)
    .addChannelOption(o => o.setName("channel").setDescription("ช่องประกาศ (เว้นว่าง = ยกเลิก)").addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)),
  new SlashCommandBuilder().setName("event").setDescription("ควบคุมระบบเหตุการณ์ (ผู้ดูแลระบบ)").setDefaultMemberPermissions(ADMIN)
    .addSubcommand(s => s.setName("trigger").setDescription("ส่งข้อเสนอเหตุการณ์ให้สกุลเงินที่ระบุทันที (หลายสกุลหรือทั้งหมดได้)").addStringOption(multiOpt(true, "สกุลเงินที่จะส่งข้อเสนอ หลายสกุลได้ หรือ ALL")).addBooleanOption(o => o.setName("confirm").setDescription("ยืนยันเมื่อส่งมากกว่า 5 สกุลเงิน")))
    .addSubcommand(s => s.setName("toggle").setDescription("เปิดหรือปิดการสุ่มเหตุการณ์").addBooleanOption(o => o.setName("on").setDescription("เปิดระบบ").setRequired(true)))
    .addSubcommand(s => s.setName("status").setDescription("แสดงสถานะระบบเหตุการณ์")),
  new SlashCommandBuilder().setName("watch").setDescription("กำหนดห้องที่ระบบใช้เป็นแหล่งข้อมูล (ผู้ดูแลระบบ)").setDefaultMemberPermissions(ADMIN)
    .addSubcommand(s => s.setName("add").setDescription("กำหนดให้ระบบอ่านห้องหรือหมวดหมู่นี้").addChannelOption(chOpt))
    .addSubcommand(s => s.setName("ignore").setDescription("ยกเว้นห้องหรือหมวดหมู่นี้ (มีผลเหนือการอ่านทั้งหมวด)").addChannelOption(chOpt))
    .addSubcommand(s => s.setName("remove").setDescription("นำออกจากรายการ").addChannelOption(chOpt))
    .addSubcommand(s => s.setName("list").setDescription("แสดงรายการทั้งหมด")),
  ...gold.commands, ...union.commands, ...admin.commands, ...roles.commands, ...community.commands, ...autos.commands, ...panels.commands, ...insights.commands,
].map(c => c.setDMPermission(false));

const ADMIN_CMDS = new Set(["roles", "channels", "request-admin", "support-admin", "feedback-admin", "reconcile", "reanalyze", "reanalyze-status", "reanalyze-impact", "resetall", "goldadmin", "resetrate", "test", "analyze", "setrate", "delcurrency", "addreal", "announce", "event", "watch", "rep", "contract", "auto", "broadcast", "market-panel", "service-panel"]);
// คำสั่งที่ควรตอบกลับแบบส่วนตัว: ข้อมูลบัญชี/คำร้อง/การตั้งค่าส่วนบุคคล
// และคำสั่งผู้ดูแลที่เปลี่ยนข้อมูลหรือการตั้งค่าร่วมของระบบ/Server
// คำสั่งอ่านข้อมูลทั่วไป (เช่น help, rules, rate, market, registry, history) ให้ตอบในช่องตามปกติ
const PRIVATE_CMDS = new Set([
  "mycurrency", "createcurrency", "editcurrency", "transfer", "alert", "notify", "situation",
  "request", "request-admin", "support", "support-admin", "feedback", "feedback-admin",
  "roles", "channels", "watch", "announce", "event", "rep", "contract", "auto", "broadcast",
  "reconcile", "reanalyze", "reanalyze-status", "reanalyze-impact", "resetall", "goldadmin", "resetrate", "test", "analyze", "setrate", "delcurrency", "addreal",
  "market-panel", "service-panel",
]);
function isPrivateCommand(i) {
  const n = i.commandName;
  // /audit code เป็นประวัติสาธารณะ ส่วนคำสั่งบริหารใน /audit เป็นการอ่าน/แก้ข้อมูลระบบ
  if (n === "audit") return i.options.getSubcommand(false) !== "code";
  // /union info/list/propose/votes/cohesion ต้องแสดงให้สมาชิกเห็น; การตั้งค่าและจัดการสมาชิกเป็นส่วนตัว
  if (n === "union") return union.isEph(i);
  return PRIVATE_CMDS.has(n);
}
let lastRun = 0;

async function sendContract(uid, code, payload) {
  await q("insert into contracts (user_id,code,version,status,payload,expires_at,signed_at) values (?,?,?,?,?,?,NULL)",
    [uid, code, CONTRACT_VERSION, "pending", payload ? JSON.stringify(payload) : null, payload ? sqlTime(Date.now() + CONTRACT_HOURS * 3600e3) : null]);
  const [ct] = await q("select id from contracts where user_id=? and code=? order by id desc limit 1", [uid, code]);
  const msg = contractPayload(ct.id, payload, code);
  return { id: ct.id, msg, sent: await dm(uid, msg, true) };
}

async function onCommand(i) {
  const n = i.commandName;
  const sub = i.options.getSubcommand(false);
  if ((ADMIN_CMDS.has(n) || (n === "audit" && sub !== "code")) && !i.memberPermissions?.has(ADMIN)) return i.reply({ content: "คำสั่งนี้สงวนสิทธิ์สำหรับผู้ดูแลระบบ", ...eph });
  // ตรวจช่องที่กำหนดก่อนตอบ: ถ้าฐานข้อมูลช้า/ผิดพลาด ต้องไม่ทำให้คำสั่งค้างจน Discord หมดเวลา (3 วินาที)
  try {
    const required = await Promise.race([community.requiredRoute(i), new Promise(r => setTimeout(() => r(null), 2000))]);
    if (required) {
      const [dest] = await Promise.race([
        q("select channel_id from guild_channel_routes where guild_id=? and route_key=?", [i.guildId, required]),
        new Promise(r => setTimeout(() => r([]), 1500))]);
      if (dest?.channel_id && dest.channel_id !== i.channelId) return i.reply({ content: `คำสั่งนี้ใช้ในช่อง <#${dest.channel_id}> เพื่อให้ข้อมูลอยู่ในหมวดที่ถูกต้อง`, ...eph });
    }
  } catch (e) { console.error("route check:", e.message); }
  await i.deferReply(isPrivateCommand(i) ? eph : {});
  const say = c => i.editReply(typeof c === "string"
    ? { content: c.slice(0, 1990), allowedMentions: { parse: [] } }
    : { content: null, ...c, allowedMentions: { parse: [] } });
  try {
    // Keep full-history commands in the core command router. This avoids accidental
    // interception by unrelated feature handlers and makes their dependencies explicit.
    if (n === "reanalyze") {
      if (!i.memberPermissions?.has(ADMIN)) return say("คำสั่งนี้ใช้ได้เฉพาะผู้ดูแลระบบ");
      const started = await startFullHistoryReview(i.user.id, i.guildId);
      if (!started?.job) return say("ไม่สามารถเริ่มงานวิเคราะห์ย้อนหลังได้ กรุณาตรวจสอบฐานข้อมูลและรายการ /watch");
      const job = started.job;
      const title = started.resumed ? "ดำเนินการวิเคราะห์ย้อนหลังต่อจากเดิม" : started.existing ? "มีงานวิเคราะห์ย้อนหลังทำงานอยู่แล้ว" : "เริ่มวิเคราะห์ย้อนหลังทั้งระบบแล้ว";
      return say({ embeds: [new EmbedBuilder().setColor(COL.blue).setTitle(title)
        .setDescription(`งานหมายเลข **${job.id}**\n\nAI จะไล่อ่านข้อความตั้งแต่เก่าสุดที่ Discord ยังอนุญาตให้บอตเข้าถึงได้ในทุกห้อง/หมวดหมู่ที่ตั้งค่า \`/watch\` ไว้ รวมถึงกระทู้ที่อ่านได้ แล้ววิเคราะห์เรียงตามเวลาเป็นรายงานเดียว ไม่จำกัดเฉพาะรอบล่าสุด\n\n**ขอบเขต:** ทุกข้อความในห้องที่ติดตาม พร้อมเหตุการณ์ นโยบาย ปฏิกิริยา และบัญชีประวัติเศรษฐกิจของระบบ\n**ข้อจำกัด:** กู้คืนข้อความที่ถูกลบ ช่องที่ไม่ได้ตั้ง watch หรือข้อมูลที่ Discord ไม่อนุญาตสิทธิ์ให้บอตอ่านไม่ได้; บอตทั่วไปเป็นไปตามค่า READ_BOTS\n**ความปลอดภัย:** อ่านและวิเคราะห์ย้อนหลังเท่านั้น ไม่ปรับค่าเงินและไม่ replay ผลทางการเงินเดิม\n\nตรวจความคืบหน้าด้วย \`/reanalyze-status\``).setFooter(foot()).setTimestamp()] });
    }
    if (n === "reanalyze-status") {
      if (!i.memberPermissions?.has(ADMIN)) return say("คำสั่งนี้ใช้ได้เฉพาะผู้ดูแลระบบ");
      const status = await getFullHistoryReviewStatus();
      if (!status) return say("ยังไม่มีประวัติการวิเคราะห์ย้อนหลัง ใช้ /reanalyze เพื่อเริ่มงาน");
      const phaseName = ({ scanning: "กำลังรวบรวมประวัติ Discord", analyzing: "AI กำลังอ่านและวิเคราะห์ข้อความตามลำดับเวลา", finalizing: "กำลังสังเคราะห์ภาพรวมทั้งระบบ", completed: "เสร็จสมบูรณ์" })[status.phase] || status.phase;
      const progress = status.phase === "scanning"
        ? `${Number(status.channelState?.done) || 0}/${Number(status.channelState?.total) || 0} ห้อง`
        : `${Number(status.analyzed_messages) || 0}/${Number(status.messages_total) || 0} ข้อความ`;
      const desc = `งานหมายเลข **${status.id}** · สถานะ **${status.status}**\nขั้นตอน: ${phaseName}\nความคืบหน้า: **${progress}**\nห้องที่อ่านไม่ได้: **${Number(status.channels_failed) || 0}**\nชุดข้อมูลที่ AI วิเคราะห์แล้ว: **${status.chunks}**\nช่วงประวัติที่เก็บได้: ${status.archive?.oldest || "-"} ถึง ${status.archive?.newest || "-"}${status.error ? `\n\nข้อผิดพลาด: ${String(status.error).slice(0, 700)}` : ""}`;
      const embeds = [new EmbedBuilder().setColor(status.status === "done" ? COL.up : status.status === "paused" ? COL.gold : COL.blue)
        .setTitle("สถานะการวิเคราะห์ย้อนหลังทั้งระบบ").setDescription(desc).setFooter(foot()).setTimestamp()];
      const files = status.status === "done" && status.final_report
        ? [new AttachmentBuilder(Buffer.from(status.final_report, "utf8"), { name: `RP-BANK-history-review-${status.id}.md` })] : [];
      return say({ embeds, files });
    }

    const deps = { sendContract, noteMember, flush, rateEmbed, createOffer,
      startFullHistoryReview, getFullHistoryReviewStatus,
      refreshMarket: () => autos.publishLiveRoutes(["rates", "market", "history"]) };
    for (const m of [panels, multi, gold, union, admin, roles, community, autos, insights]) if ((await m.handle(i, say, deps)) !== false) return;
    if (n === "rules") {
      return say({ embeds: [new EmbedBuilder().setColor(COL.blue).setTitle("กฎระเบียบการใช้งานระบบ AWB")
        .setDescription("ระบบนี้เป็นเครื่องมือจำลองเศรษฐกิจสำหรับโลกโรลเพลย์ ไม่ใช่คำแนะนำการลงทุนหรือข้อมูลอัตราแลกเปลี่ยนเงินจริง")
        .addFields(
          { name: "1 · ความถูกต้องของบทบาท", value: "ส่งข้อมูลและมาตรการในบริบทโรลเพลย์ให้ชัดเจน แยก OOC/เรื่องส่วนตัวออกจากสถานการณ์เศรษฐกิจ และห้ามปลอมแปลงประกาศจากธนาคาร" },
          { name: "2 · เหตุการณ์และอัตราแลกเปลี่ยน", value: "การเปลี่ยนแปลงอัตราแลกเปลี่ยนต้องมีข้อมูลประกอบและสามารถตรวจสอบย้อนหลังได้" },
          { name: "3 · การแก้ไขวิกฤต", value: "ข้อเสนอควรระบุสาเหตุ มาตรการ ผู้รับผิดชอบ ทรัพยากร และผลที่คาดหมายให้ชัดเจน" },
          { name: "4 · ความเป็นธรรม", value: "งดส่งข้อความซ้ำหรือดำเนินการใด ๆ ที่รบกวนการใช้งานระบบ" },
          { name: "5 · การยื่นเรื่อง", value: "ใช้ /request เพื่อยื่นคำร้อง /support เพื่อแจ้งปัญหา และ /feedback เพื่อเสนอแนะ ตรวจสถานะคำร้องได้ด้วย /request mine" }
        ).setFooter(foot()).setTimestamp()] });
    }
    if (n === "help") {
      return say({ embeds: [new EmbedBuilder().setColor(COL.blue).setTitle("คู่มือการใช้งานระบบ AWB (ธนาคารโลกอนิจิน)")
        .setDescription("ศูนย์ข้อมูลเศรษฐกิจสำหรับโลกโรลเพลย์ ติดตามอัตราแลกเปลี่ยน ภาวะตลาด ข่าวเศรษฐกิจ และข้อมูลสกุลเงินได้ในที่เดียว")
        .addFields(
          { name: "คำสั่งสำหรับผู้ใช้งาน", value: "`/createcurrency` ยื่นคำขอเปิดสกุลเงิน\n`/mycurrency` ดูข้อมูลสกุลเงินของตนเอง\n`/rate` อัตราแลกเปลี่ยน · `/convert` แปลงสกุลเงิน\n`/market` ภาพรวมตลาด · `/gold price|market|history` ราคาทองคำ\n`/situation` ส่งรายงานสถานการณ์ · `/events` ดูเหตุการณ์ที่ยอมรับแล้ว\n`/world` สถานการณ์โลกและประเด็นต่อเนื่อง · `/news` ข่าวเศรษฐกิจล่าสุด\n`/history` ประวัติตลาด · `/audit code` ประวัติสกุลเงิน\n`/registry country|currency|union` ทะเบียนข้อมูล\n`/request submit|mine` คำร้อง · `/support open|mine|close` แจ้งปัญหา\n`/feedback send` ข้อเสนอแนะ · `/notify` การแจ้งเตือน" },
          { name: "สัญญารับรองอัตราแลกเปลี่ยน", value: "ระบบส่งสัญญาทางข้อความส่วนตัว (DM) ผู้ใช้งานต้องกดยอมรับด้วยตนเอง การยอมรับสัญญาไม่ถือเป็นการยอมรับเหตุการณ์" },
          { name: "แผงบริการแบบกดปุ่ม", value: "ผู้ดูแลติดตั้ง /market-panel setup สำหรับตรวจค่าเงิน และ /service-panel setup type:support หรือ feedback สำหรับเปิด Ticket/ส่งข้อเสนอแนะ สมาชิกกดปุ่มและกรอกแบบฟอร์มได้โดยไม่ต้องพิมพ์คำสั่ง" },
          { name: "เหตุการณ์", value: `ข้อเสนอเหตุการณ์ส่งทางข้อความส่วนตัว ต้องกดยอมรับเป็นรายเหตุการณ์ หากปฏิเสธหรือไม่ตอบรับภายใน ${OFFER_HOURS} ชั่วโมง เหตุการณ์จะไม่มีผลใดๆ` },
          { name: "คำสั่งสำหรับผู้ดูแลระบบ", value: "`/market-panel setup` ติดตั้งแผงเช็กค่าเงิน · `/service-panel setup` ติดตั้งแผง Ticket/ข้อเสนอแนะ\n`/watch` ห้องที่ใช้เป็นแหล่งข้อมูล · `/analyze` วิเคราะห์ทันที\n`/audit run` `/audit rollback` ตรวจสอบและย้อนกลับ\n`/rep` ยืนยันผู้แทน · `/contract` สัญญา\n`/setrate` `/delcurrency` `/addreal` `/announce` `/event`\n`/reconcile` ตรวจและปรับยอดค่าเงินจากประวัติทั้งหมด (ไม่รีเซ็ตค่าเริ่มต้น) · `/resetrate` รีเซ็ตอัตราเป็นค่าเริ่มต้น\n`/test` โหมดทดสอบ (start/status/reset/end)\n`/audit deleterun` ลบผลเฉพาะรอบ · `/goldadmin` ควบคุมระบบทองคำ\n`/resetall` รีเซ็ตทั้งระบบเป็นสถานะเริ่มต้นจริง\n`/roles sync` ให้ยศทุกสกุลเงินทีเดียว (ไม่ต้องระบุ) · `/roles status|auto|clear`\n`/auto preset` ตั้งค่าทุกช่อง · `/auto configure` ตั้งรายช่อง · `/auto status|run|pause|resume|remove|global|clear` · `/broadcast` ส่งประกาศทางการ" },
          { name: "ระบบทองคำ", value: "`/gold price` ราคาทองในสกุลเงินที่เลือก (บาท/กรัม/ออนซ์/กิโลกรัม) · `/gold market` ภาพรวมตลาด · `/gold history` กราฟและประวัติราคา" },
          { name: "สกุลเงินรวม (สหภาพ/ทวีป/ใช้ร่วมหลายประเทศ)", value: "`/union create` `/union info` `/union list` `/union settings` `/union leave`\n`/union member add|edit|remove|list` จัดการรายชื่อประเทศสมาชิก\n`/union propose` `/union votes` `/union cohesion` ติดตามข้อเสนอ ผลโหวต และความสามัคคีของสมาชิก" },
          { name: "จัดการข้อมูลของท่าน", value: "`/editcurrency` แก้ชื่อ รหัส หรือประเทศ · `/editlog` ประวัติการแก้ไข\nยศสกุลเงินมอบอัตโนมัติ (สกุลเงินรวมมียศ \"สมาชิก ชื่อสกุลเงิน\" ด้วย)\n`/transfer` โอนเจ้าของ · `/alert add|list|remove` แจ้งเตือนเมื่อราคาถึงเป้าหมาย" },
          { name: "เลือกหลายสกุลเงิน", value: "`/rate` `/events` `/gold price` `/setrate` `/event trigger` `/resetrate` รองรับหลายสกุล เช่น `THB,JPY` หรือ `ALL` `RP` `UNION` `MINE` และ `ALL -THB` เพื่อยกเว้น พิมพ์แล้วบอทจะแนะนำรหัสให้" })
        .setFooter(foot())] });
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
      const code = i.options.getString("code").toUpperCase(), uid = i.user.id;
      if (!/^[A-Z]{3}$/.test(code) || code === "USD") return say("รหัสสกุลเงินต้องเป็นอักษรภาษาอังกฤษ 3 ตัว และไม่สามารถใช้รหัส USD ได้");
      const [mine] = await q("select code from currencies where owner_id=? and coalesce(kind,'rp')='rp'", [uid]);
      if (mine) return say(`ท่านมีสกุลเงิน ${mine.code} อยู่แล้ว (1 บัญชีต่อ 1 สกุลเงิน)`);
      const [pend] = await q("select code from contracts where user_id=? and status='pending' and payload is not null", [uid]);
      if (pend) return say(`ท่านมีสัญญารอการยอมรับสำหรับสกุลเงิน ${pend.code} อยู่แล้ว กรุณาตรวจสอบข้อความส่วนตัว หรือใช้คำสั่ง /mycurrency`);
      const [dup] = await q("select code from currencies where code=?", [code]);
      const [dup2] = await q("select code from contracts where code=? and status='pending' and payload is not null", [code]);
      if (dup || dup2) return say("รหัสสกุลเงินนี้ถูกใช้งานแล้วหรือมีผู้ยื่นคำขออยู่");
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
      const rs = await q("select code,title,impact,decided_at,global_event_id from awb_events where status='accepted' order by id desc limit 8");
      if (!rs.length) return say("ยังไม่มีเหตุการณ์ที่ได้รับการยอมรับ");
      return say({ embeds: [new EmbedBuilder().setColor(COL.blue).setTitle("เหตุการณ์ล่าสุดที่ได้รับการยอมรับ")
        .setDescription(rs.map(r => `${r.global_event_id ? `🌐 #${r.global_event_id} · ` : ""}${r.code} · ${r.title} (${dir(r.impact)} ${sgn(r.impact)}) <t:${unix(r.decided_at)}:R>`).join("\n"))
        .setImage(barURL(rs.map(r => r.code), rs.map(r => r.impact))).setFooter(foot()).setTimestamp()] });
    }
    if (n === "situation") {
      noteMember(i.user, i.member?.displayName);
      await q("insert into events (channel,author,content,author_id) values ('บันทึกสถานการณ์',?,?,?)",
        [i.member?.displayName || i.user.username, i.options.getString("text").trim().slice(0, 1500), i.user.id]);
      return say("บันทึกข้อมูลสถานการณ์เรียบร้อยแล้ว");
    }
    if (n === "notify") {
      const on = i.options.getBoolean("on");
      await setMeta("dm:" + i.user.id, on ? "1" : "0");
      return say({ embeds: [new EmbedBuilder().setColor(on ? COL.up : COL.gray).setTitle(on ? "เปิดการแจ้งเตือนแล้ว" : "ปิดการแจ้งเตือนแล้ว")
        .setDescription(on ? "ท่านจะได้รับข้อเสนอเหตุการณ์ การแจ้งเตือนก่อนสิ้นสุดระยะเวลาตอบรับ และการแจ้งเมื่ออัตราแลกเปลี่ยนของท่านเปลี่ยนแปลงอย่างมีนัยสำคัญ ทางข้อความส่วนตัว"
          : "ท่านจะไม่ได้รับการแจ้งเตือนและข้อเสนอเหตุการณ์ทางข้อความส่วนตัว (สัญญายังคงจัดส่งทางข้อความส่วนตัวเนื่องจากต้องได้รับการยอมรับ)")] });
    }
    if (n === "audit") {
      if (sub === "code") {
        const code = i.options.getString("code").toUpperCase();
        const hs = (await q("select rate,reason,run_id,created_at from rate_history where code=? order by id desc limit 10", [code])).reverse();
        if (!hs.length) return say("ไม่พบประวัติของสกุลเงินที่ระบุ");
        const ch = hs.map((h, k) => (k ? pct(h.rate, hs[k - 1].rate) : 0));
        return say({ embeds: [new EmbedBuilder().setColor(COL.blue).setTitle(`บันทึกการเปลี่ยนแปลงอัตราแลกเปลี่ยน · ${code}`)
          .setDescription(hs.map((h, k) => k ? `<t:${unix(h.created_at)}:d> ${dir(ch[k])} **${sgn(ch[k])}** เป็น ${fmt(h.rate)} USD${h.run_id ? ` (รอบที่ ${h.run_id})` : ""}\n> ${publicReason(h.reason, 90)}` : null).filter(Boolean).reverse().slice(0, 8).join("\n") || "ยังไม่มีการเปลี่ยนแปลง")
          .setImage(barURL(hs.slice(1).map(h => h.created_at.slice(5, 10)), ch.slice(1).map(v => +v.toFixed(2))))
          .setFooter(foot())] });
      }
      if (sub === "run") {
        const id = i.options.getInteger("id");
        const [r] = id ? await q("select * from analysis_runs where id=?", [id]) : await q("select * from analysis_runs order by id desc limit 1");
        if (!r) return say("ไม่พบรอบการวิเคราะห์ที่ระบุ");
        const lg = (await q("select code,old_rate as o,new_rate as n,severity,confidence,reason,factors from analysis_log where run_id=?", [r.id])).map(x => ({ ...x, p: pct(x.n, x.o) }));
        const top = [...lg].sort((a, b) => Math.abs(b.p) - Math.abs(a.p)).filter(x => Math.abs(x.p) > 0.005).slice(0, 10);
        let iss = []; try { iss = JSON.parse(r.issues || "[]"); } catch { /* ignore */ }
        const e = new EmbedBuilder().setColor(COL.blue).setTitle(`บันทึกรอบการวิเคราะห์ที่ ${r.id} · ${r.key}`)
          .setDescription(`สถานะ **${r.status}** · ประเมิน ${lg.length} สกุลเงิน · ประมวลผลไม่สำเร็จ ${r.failed} ชุด\nแหล่งข้อมูล: ${r.sources || "-"}`)
          .setFooter(foot());
        if (iss.length) e.addFields({ name: "ประเด็นที่นำมาพิจารณา", value: iss.slice(0, 6).map(s => `- [${s.src}] ${s.headline} (ผลต่อ ${(s.affected || []).join(",") || "ทั่วไป"}, ความน่าเชื่อถือ ${s.credibility ?? "-"})`).join("\n").slice(0, 1000) });
        if (top.length) {
          e.addFields({ name: "สกุลเงินที่มีการเปลี่ยนแปลงสูงสุด", value: top.slice(0, 5).map(x => `${x.code} ${sgn(x.p)} · ${x.severity} · ความเชื่อมั่น ${x.confidence} · ${(x.reason || "").slice(0, 90)}`).join("\n").slice(0, 1000) });
          const detail = top.slice(0, 5).map(x => {
            let factors = [];
            try { const raw = JSON.parse(x.factors || "{}"); factors = Array.isArray(raw) ? raw : (Array.isArray(raw?.factors) ? raw.factors : []); } catch {}
            const causes = factors.slice(0, 2).map(f => f.label ? `• ${String(f.label).slice(0, 100)} · FX ${Number(f.economic_score) || 0}/100 · ผลหลังถ่วง ${sgn(Number(f.effect_pct) || 0)}` : "").filter(Boolean).join("\n");
            return `**${x.code} · ${sgn(x.p)}**\n${String(x.reason || "ไม่มีคำอธิบายเพิ่มเติม").slice(0, 150)}${causes ? `\n${causes}` : ""}`;
          }).join("\n\n");
          if (detail) e.addFields({ name: "กลไกทางเศรษฐกิจ", value: detail.slice(0, 1024) });
          e.setImage(barURL(top.map(x => x.code), top.map(x => +x.p.toFixed(2))));
        }
        return say({ embeds: [e] });
      }
      if (sub === "deleterun") {
        const r = await admin.deleteRun(i.options.getInteger("id"), !!i.options.getBoolean("reprocess"));
        if (!r) return say("ไม่พบรอบการวิเคราะห์ที่ระบุ");
        return say(`ลบผลของรอบที่ ${i.options.getInteger("id")} (${r.key}) แล้ว: คืนอัตราและปรับประวัติ ${r.reverted} สกุลเงิน${r.skipped.length ? `\nไม่สามารถย้อนอัตโนมัติ (สูญเสียมูลค่าแล้วมีการเปลี่ยนแปลงต่อ): ${r.skipped.join(", ")} ใช้ /setrate หรือ /resetrate แล้วลองใหม่ รอบนี้จึงถูกทำเครื่องหมายว่าย้อนกลับแทนการลบ` : "\nลบรอบและบันทึกที่เกี่ยวข้องทั้งหมดแล้ว (รวมราคาทองคำท้องถิ่นของรอบนั้น)"}${i.options.getBoolean("reprocess") ? "\nข้อความและปฏิกิริยาของรอบนั้นถูกคืนเข้าคิววิเคราะห์ใหม่" : ""}`);
      }
      const id = i.options.getInteger("id");
      const lg = await q("select l.code,l.old_rate,l.new_rate from analysis_log l join currencies c on c.code=l.code where l.run_id=? and l.old_rate!=l.new_rate and (c.rate=l.new_rate or exists (select 1 from fx_forecast_ticks t where t.cycle_key=? and t.code=l.code))", [id, "G" + id]);
      if (!lg.length) return say("ไม่มีรายการที่สามารถย้อนกลับได้ (รอบนี้ไม่มีการเปลี่ยนแปลง หรืออัตราถูกเปลี่ยนแปลงต่อมาแล้ว)");
      await q("delete from fx_forecast_ticks where cycle_key=? and applied_at is null", ["G" + id]);   // หยุดการทยอยปรับที่ยังค้าง
      await q(lg.flatMap(x => [`update currencies set rate=${x.old_rate} where code=${sq(x.code)};`,
        `insert into rate_history (code,rate,forecast,reason) values (${sq(x.code)},${x.old_rate},${x.old_rate},${sq(`ผู้ดูแลระบบย้อนกลับผลของรอบที่ ${id}`)});`]).join("\n"));
      await q("update analysis_runs set status='rolledback' where id=?", [id]);
      await autos.publishLiveRoutes(["rates", "market", "history"]);
      return say(`ย้อนกลับอัตราแลกเปลี่ยนจำนวน ${lg.length} สกุลเงินของรอบที่ ${id} เรียบร้อยแล้ว (ข้อมูลของรอบนี้ถือว่าได้รับการวิเคราะห์แล้ว จะไม่ประมวลผลซ้ำ)`);
    }
    if (n === "analyze") {
      // ---- วิเคราะห์ด่วน (v3.0) ----
      // ไม่ติดเวลาเว้นระยะ 2 ชั่วโมง ไม่ติดคีย์รอบที่เสร็จแล้ว แทรกคิวก่อนงานตามรอบ และส่งผลทางช่องแชทแทน
      // หากโทเคนของคำสั่ง (15 นาที) หมดอายุระหว่างรอ AI
      if (Date.now() - lastRun < 5000) return say("คำขอเพิ่งถูกส่งไป ระบบไม่สร้างงานซ้ำ กรุณาดูสถานะจากข้อความก่อนหน้า");
      const deliver = async content => {
        try { return await say(content); }
        catch (error) {
          const expired = [10015, 10062, 50027, 40060].includes(error?.code) || /Invalid Webhook Token|Unknown (Webhook|Interaction)/i.test(String(error?.message));
          if (!expired || !i.channel?.send) throw error;
          const payload = typeof content === "string" ? { content: content.slice(0, 1990) } : { ...content, content: undefined };
          return i.channel.send({ ...payload, allowedMentions: { parse: [] } });
        }
      };
      const sendMore = async embeds => {
        try { await i.followUp({ embeds, ephemeral: isPrivateCommand(i), allowedMentions: { parse: [] } }); }
        catch (error) { if (i.channel?.send) await i.channel.send({ embeds, allowedMentions: { parse: [] } }); else throw error; }
      };
      let backlog = await getAnalysisBacklog().catch(() => ({ messages: 0, reactions: 0, events: 0, activeRun: null, leaseExpiresAt: null }));
      const localQueue = analysisQueue.status();
      const existingUrgent = [localQueue.activeKey, ...(localQueue.pendingKeys || [])].find(isUrgentKey);
      if (existingUrgent) return say(`มีคำสั่งวิเคราะห์ด่วนกำลังทำงานหรือรอคิวอยู่แล้ว ระบบไม่สร้างซ้ำ\n\n${analysisQueueStatusText(existingUrgent, backlog)}`);
      const busyNow = localQueue.active > 0 || localQueue.pending > 0 || !!backlog.leaseExpiresAt;
      const key = urgentKey();
      lastRun = Date.now();
      const task = runAnalysis(key, "manual");
      backlog = await getAnalysisBacklog().catch(() => backlog);
      const banner = busyNow
        ? "**รับคำสั่งวิเคราะห์ด่วนแล้ว** · มีรอบอื่นกำลังทำอยู่ รอบด่วนแทรกคิวและเริ่มทันทีเมื่อรอบนั้นจบ (ไม่รอรอบ 2 ชั่วโมง)"
        : "**รับคำสั่งวิเคราะห์ด่วนแล้ว** · เริ่มทันที ไม่รอรอบ 2 ชั่วโมงและไม่ติดช่วงเว้นระยะ";
      await say(`${banner}\n\n${analysisQueueStatusText(key, backlog)}`);
      let refreshAlive = true;
      const refresh = setInterval(async () => {
        if (!refreshAlive) return;
        try {
          backlog = await getAnalysisBacklog().catch(() => backlog);
          await say(`${banner}\n\n${analysisQueueStatusText(key, backlog)}`);
        } catch (error) { refreshAlive = false; console.warn("analysis status refresh:", error?.message || error); }
      }, 15_000);
      refresh.unref?.();
      try {
        const r = await task;
        refreshAlive = false;
        await publishRecoveredAnalysisRuns(r);
        if (r.recoveredOnly) {
          if (r.failed) return deliver(`พบรอบค้างและพยายามกู้คืนแล้ว แต่ยังไม่สมบูรณ์ ${r.failed} ชุด ระบบจึงยังไม่เริ่มรอบด่วนซ้อน ข้อมูลที่เหลือยังอยู่ใน D1 ลองสั่ง /analyze อีกครั้งเพื่อกู้คืนต่อ\n\n${analysisQueueStatusText(key, backlog)}`);
          return deliver(`กู้คืนรอบค้างแล้ว\n\n${analysisQueueStatusText(key, backlog)}`);
        }
        if (r.noData) return deliver(`ตรวจคิวเสร็จแล้ว: ไม่มีข้อความ ปฏิกิริยา หรือเหตุการณ์ใหม่ที่ผ่านเกณฑ์ และไม่มีแรงกระทบคงค้าง จึงไม่เรียก AI และไม่เปลี่ยนค่าเงินโดยไม่มีเหตุผล\n\n${analysisQueueStatusText(key, backlog)}`);
        if (r.skipped) return deliver(`ไม่มีงานใหม่ให้ดำเนินการ ระบบไม่เรียก AI ซ้ำ\n\n${analysisQueueStatusText(key, backlog)}`);
        if (r.failed) return deliver(`รอบด่วนเสร็จบางส่วน: ${r.failed} ชุดยังไม่สมบูรณ์ · ${r.n} สกุลเงินมีผลบันทึกแล้ว\nสกุลที่ยังไม่ได้ผลจะถูกกู้คืนอัตโนมัติ (หรือสั่ง /analyze ซ้ำเพื่อกู้คืนทันที)\n${analysisQueueStatusText(key, backlog)}`);
        const published = await publishAnalysisRound(r, "วิเคราะห์ด่วนโดยผู้ดูแลระบบ", { guildIds: [i.guildId] });
        for (const batch of published.batches.slice(1)) await sendMore(batch);
        return deliver({ embeds: published.batches[0] || [] });
      } catch (error) {
        refreshAlive = false;
        const detail = String(error?.message || error).slice(0, 450);
        updateAnalysisProgress({ stage: "error", note: detail });
        return deliver(`การวิเคราะห์ด่วนหยุดทำงาน: ${detail}\n\nระบบไม่ได้เริ่มงานซ้อน ข้อมูลที่ยังไม่เสร็จคงอยู่ใน D1 และสั่ง /analyze ซ้ำเพื่อกู้คืนได้ทันที\n${analysisQueueStatusText(key, backlog)}`).catch(() => {});
      } finally { clearInterval(refresh); }
    }
    if (n === "setrate") {
      const code = i.options.getString("code").toUpperCase();
      if (code === "USD") return say("USD เป็นสกุลเงินกลาง ไม่สามารถปรับอัตราได้");
      const usd = i.options.getNumber("usd"), lock = i.options.getBoolean("lock") ? 1 : 0;
      const [c] = await q("select * from currencies where code=?", [code]);
      if (!c) return say("ไม่พบสกุลเงินที่ระบุในระบบ");
      await q([`update currencies set rate=${usd}, locked=${lock} where code=${sq(code)};`,
        `insert into rate_history (code,rate,forecast,reason,detail) values (${sq(code)},${usd},${usd},${sq(`ผู้ดูแลระบบกำหนดอัตรา${usd === 0 ? " (สูญเสียมูลค่าทั้งหมด)" : ""}`)},${sq(JSON.stringify({ sev: "admin", factors: [{ src: "system", label: "ผู้ดูแลระบบกำหนดอัตรา", effect_pct: +pct(usd, c.rate).toFixed(2), weight: 1 }] }))});`].join("\n"));
      await autos.publishLiveRoutes(["rates", "market", "history"]);
      return say({ embeds: [await rateEmbed({ ...c, rate: usd, locked: lock })] });
    }
    if (n === "delcurrency") {
      const code = i.options.getString("code").toUpperCase();
      if (code === "USD") return say("ไม่สามารถยกเลิกสกุลเงิน USD ได้");
      if (code === "XAU") return say("XAU เป็นราคาทองคำตลาดโลก ไม่สามารถยกเลิกได้ (ปิดการสุ่มราคาท้องถิ่นได้ด้วย /goldadmin toggle)");
      await admin.purgeCurrency(code);
      await autos.publishLiveRoutes(["rates", "market", "history"]);
      return say(`ยกเลิกสกุลเงิน ${code} เรียบร้อยแล้ว (สัญญาที่เกี่ยวข้องถูกบันทึกว่าสิ้นสุด)`);
    }
    if (n === "addreal") {
      const code = i.options.getString("code").toUpperCase();
      if (!/^[A-Z]{3}$/.test(code) || code === "USD") return say("รหัสสกุลเงินต้องเป็นอักษรภาษาอังกฤษ 3 ตัว และไม่สามารถใช้รหัส USD ได้");
      const [ex] = await q("select coalesce(kind,'rp') as kind from currencies where code=?", [code]);
      if (ex && ex.kind !== "real") return say("รหัสนี้เป็นสกุลเงินในโลกโรลเพลย์อยู่แล้ว");
      const d = await (await fetch(`${FX}/rate/USD/${code}`)).json();
      if (!(Number(d.rate) > 0)) return say("ไม่พบสกุลเงินที่ระบุในบริการ Frankfurter");
      const usd = p8(1 / Number(d.rate)), name = new Intl.DisplayNames(["th"], { type: "currency" }).of(code), country = "สกุลเงินจริง (Frankfurter)";
      await q("insert or replace into currencies (code,name,country,rate,locked,kind) values (?,?,?,?,1,'real')", [code, name, country, usd]);
      try {
        const j = await (await fetch(`${FX}/rates?from=${sqlTime(Date.now() - 90 * 864e5).slice(0, 10)}&base=USD&quotes=${code}`)).json();
        const vals = rows(j).filter(x => x.v > 0 && /^\d{4}-\d\d-\d\d/.test(x.d)).slice(-90)
          .map(x => { const u = p8(1 / x.v); return `(${sq(code)},${u},${u},'ข้อมูลจริงจาก Frankfurter',${sq(x.d.slice(0, 10) + " 12:00:00")})`; });
        await q("delete from rate_history where code=?", [code]);
        if (vals.length) await q(`insert into rate_history (code,rate,forecast,reason,created_at) values ${vals.join(",")}`);
      } catch (e) { console.error("backfill:", e.message); }
      await q("insert into rate_history (code,rate,forecast,reason) values (?,?,?,?)", [code, usd, usd, "ข้อมูลจริงจาก Frankfurter"]);
      await autos.publishLiveRoutes(["rates", "market", "history"]);
      return say({ embeds: [await rateEmbed({ code, name, country, rate: usd, locked: 1 })] });
    }
    if (n === "rep") {
      if (sub === "list") {
        const code = i.options.getString("code")?.toUpperCase();
        const rs = await q(`select r.user_id,r.code,r.role,m.username from representatives r left join members m on m.user_id=r.user_id ${code ? "where r.code=?" : ""} order by r.code limit 40`, code ? [code] : []);
        const ow = await q(`select owner_id,code from currencies where owner_id is not null ${code ? "and code=?" : ""} order by code limit 40`, code ? [code] : []);
        const lines = [...ow.map(o => `${o.code} · ${ROLE_TH.owner} · <@${o.owner_id}>`), ...rs.map(r => `${r.code} · ${ROLE_TH[r.role] || r.role} · <@${r.user_id}> (${r.username || "-"})`)];
        return say({ embeds: [new EmbedBuilder().setColor(COL.blue).setTitle("รายชื่อผู้แทนที่ได้รับการยืนยัน").setDescription(lines.join("\n").slice(0, 3900) || "ยังไม่มีรายการ").setFooter(foot())] });
      }
      const u = i.options.getUser("user"), code = i.options.getString("code").toUpperCase();
      if (sub === "remove") {
        await q("delete from representatives where user_id=? and code=?", [u.id, code]);
        roles.queueSync(code);
        return say(`ถอนสถานะผู้แทนของ <@${u.id}> สำหรับสกุลเงิน ${code} เรียบร้อยแล้ว`);
      }
      const [c] = await q("select code,coalesce(kind,'rp') as kind from currencies where code=?", [code]);
      if (!c || c.kind !== "rp") return say("ไม่พบสกุลเงินในโลกโรลเพลย์ตามที่ระบุ");
      if (u.bot) return say("ไม่สามารถกำหนดบอทเป็นผู้แทนได้");
      const role = i.options.getString("role") || "rep";
      seen.delete(u.id); noteMember(u, i.options.getMember("user")?.displayName); await flush();
      await q("insert or replace into representatives (user_id,code,role,weight,verified_by) values (?,?,?,?,?)", [u.id, code, role, ROLE_W[role], i.user.id]);
      roles.queueSync(code);
      return say({ embeds: [new EmbedBuilder().setColor(COL.up).setTitle("ยืนยันผู้แทนเรียบร้อยแล้ว")
        .setDescription(`<@${u.id}> (${u.username}) ได้รับการยืนยันเป็น${ROLE_TH[role]}ของสกุลเงิน **${code}**\nยืนยันโดย <@${i.user.id}>`).setFooter(foot())] });
    }
    if (n === "contract") {
      if (sub === "pending") {
        const rs = await q("select user_id,code,payload,expires_at from contracts where status='pending' order by id limit 20");
        const st = await q("select status,count(*) as n from contracts group by status");
        const g = s => st.find(x => x.status === s)?.n || 0;
        return say({ embeds: [new EmbedBuilder().setColor(COL.gold).setTitle(`สัญญาที่รอการยอมรับ${rs.length ? ` (${rs.length} รายการ)` : ""}`)
          .setDescription(rs.map(r => `<@${r.user_id}> · ${r.code} · ${r.payload ? "คำขอเปิดสกุลเงินใหม่" : "ยืนยันสกุลเงินเดิม"}${r.expires_at ? ` · กำหนดตอบรับ <t:${unix(r.expires_at)}:R>` : ""}`).join("\n") || "ไม่มีสัญญาที่รอการยอมรับ")
          .setImage(donutURL(["Accepted", "Pending", "Other"], [g("accepted"), g("pending"), g("declined") + g("expired") + g("terminated") + g("superseded") + g("failed")], ["#137333", "#f9ab00", "#9aa0a6"]))
          .setFooter(foot())] });
      }
      if (sub === "resend") {
        const code = i.options.getString("code").toUpperCase();
        const [c] = await q("select code,owner_id from currencies where code=? and owner_id is not null", [code]);
        if (!c) return say("ไม่พบสกุลเงินที่มีเจ้าของตามที่ระบุ");
        await q("update contracts set status='superseded' where code=? and user_id=? and status='pending' and payload is null", [code, c.owner_id]);
        const r = await sendContract(c.owner_id, code, null);
        return say(r.sent ? `จัดส่งสัญญาให้ <@${c.owner_id}> ทางข้อความส่วนตัวเรียบร้อยแล้ว` : `ไม่สามารถจัดส่งข้อความส่วนตัวได้ กรุณาแจ้งให้ <@${c.owner_id}> ใช้คำสั่ง /mycurrency เพื่อยอมรับสัญญา`);
      }
      const cs = await q("select code,owner_id from currencies where owner_id is not null and coalesce(kind,'rp')='rp'");
      let sent = 0; const fail = [];
      for (const c of cs) {
        const [ok] = await q("select id from contracts where code=? and user_id=? and status in ('accepted','pending') limit 1", [c.code, c.owner_id]);
        if (ok) continue;
        const r = await sendContract(c.owner_id, c.code, null);
        if (r.sent) sent++; else fail.push(`<@${c.owner_id}>`);
        await sleep(1000);
      }
      return say(`จัดส่งสัญญาเรียบร้อยแล้ว ${sent} ราย${fail.length ? `\nไม่สามารถจัดส่งข้อความส่วนตัวได้ (ให้ใช้คำสั่ง /mycurrency): ${fail.join(" ")}` : ""}`);
    }
    if (n === "announce") {
      const ch = i.options.getChannel("channel");
      if (!ch) {
        await q("delete from guild_channel_routes where guild_id=? and route_key='announcements'", [i.guildId]);
        return say("ยกเลิกการกำหนดช่องประกาศของ Server นี้เรียบร้อยแล้ว");
      }
      if (ch.guildId !== i.guildId) return say("กรุณาเลือกช่องที่อยู่ใน Server นี้เท่านั้น");
      try {
        await ch.send({ embeds: [new EmbedBuilder().setColor(COL.blue).setTitle("ช่องประกาศ AWB พร้อมใช้งาน")
          .setDescription("ประกาศเหตุการณ์และรายงานภาวะตลาดประจำวันจะเผยแพร่ในช่องนี้").setFooter(foot())] });
      } catch { return say(`ไม่สามารถส่งข้อความในช่อง <#${ch.id}> ได้ กรุณาให้บทบาทของบอทมีสิทธิ์ View Channel, Send Messages และ Embed Links เฉพาะช่องนี้ แล้วดำเนินการใหม่อีกครั้ง`); }
      await q(`insert into guild_channel_routes (guild_id,route_key,channel_id,updated_by,updated_at)
        values (?, 'announcements', ?, ?, datetime('now'))
        on conflict(guild_id,route_key) do update set channel_id=excluded.channel_id,updated_by=excluded.updated_by,updated_at=datetime('now')`,
        [i.guildId, ch.id, i.user.id]);
      return say(`กำหนดช่องประกาศของ Server นี้เป็น <#${ch.id}> เรียบร้อยแล้ว`);
    }
    if (n === "event") {
      if (sub === "toggle") {
        const on = i.options.getBoolean("on");
        await setMeta("events_on", on ? "1" : "0");
        return say(on ? "เปิดระบบสุ่มเหตุการณ์เรียบร้อยแล้ว" : "ปิดระบบสุ่มเหตุการณ์เรียบร้อยแล้ว (ข้อเสนอที่ส่งไปแล้วยังสามารถตอบรับได้)");
      }
      if (sub === "status") {
        const on = (await getMeta("events_on")) !== "0";
        const [ann] = await q("select channel_id from guild_channel_routes where guild_id=? and route_key='announcements'", [i.guildId]);
        const st = await q("select status,count(*) as n from awb_events group by status");
        const g = s => st.find(x => x.status === s)?.n || 0;
        return say({ embeds: [new EmbedBuilder().setColor(on ? COL.up : COL.gray).setTitle("สถานะระบบเหตุการณ์")
          .setDescription(`สถานะระบบ: **${on ? "เปิดใช้งาน" : "ปิดใช้งาน"}** · สูงสุด ${MAX_GLOBAL_EVENT_OFFERS_PER_TICK} ประเทศต่อรอบ 2 ชั่วโมง · ประเทศเดิมเว้นอย่างน้อย 5 วัน\nช่องประกาศ: ${ann?.channel_id ? `<#${ann.channel_id}>` : "ยังไม่ได้กำหนด (คำสั่ง /announce)"}`)
          .addFields({ name: "สถิติข้อเสนอทั้งหมด", value: `ยอมรับ ${g("accepted")} · ปฏิเสธ ${g("declined")} · สิ้นสุดระยะเวลา ${g("expired")} · รอตอบรับ ${g("pending")}` })
          .setImage(statURL(g("accepted"), g("declined"), g("expired"))).setFooter(foot())] });
      }
      const [c] = await q("select code,name,country,rate,owner_id,locked,coalesce(kind,'rp') as kind from currencies where code=?", [i.options.getString("code").toUpperCase()]);
      if (!c || !c.owner_id || c.kind !== "rp" || c.locked || !(c.rate > 0)) return say("สกุลเงินต้องมีเจ้าของ ไม่ถูกล็อกอัตรา และยังมีมูลค่า");
      const [k] = await q("select id from contracts where user_id=? and code=? and status='accepted'", [c.owner_id, c.code]);
      if (!k) return say("เจ้าของสกุลเงินนี้ยังไม่ได้ยอมรับสัญญารับรองอัตราแลกเปลี่ยน");
      const [pd] = await q("select id from awb_events where code=? and status='pending'", [c.code]);
      if (pd) return say("สกุลเงินนี้มีข้อเสนอที่รอการตอบรับอยู่แล้ว");
      if ((await getMeta("dm:" + c.owner_id)) === "0") return say("เจ้าของสกุลเงินปิดการแจ้งเตือนไว้ จึงไม่สามารถส่งข้อเสนอได้");
      const how = await createOffer(c, i.guildId);
      return say(how === "pending" ? `สกุลเงิน ${c.code} มีข้อเสนอที่รอการตอบรับอยู่แล้ว หรือมีงานสร้างข้อเสนออีกชุดกำลังดำเนินการ` : how === "dm" ? `จัดส่งข้อเสนอเหตุการณ์ให้เจ้าของสกุลเงิน ${c.code} ทางข้อความส่วนตัวเรียบร้อยแล้ว` : how === "channel" ? "จัดส่งข้อเสนอเหตุการณ์ในช่องประกาศเรียบร้อยแล้ว (ไม่สามารถส่งข้อความส่วนตัวได้)" : "ไม่สามารถจัดส่งได้ (ข้อความส่วนตัวถูกปิดและยังไม่ได้กำหนดช่องประกาศ)");
    }
    if (n === "watch") {
      if (sub === "list") {
        const rs = await q("select id,kind,mode from watch_channels where guild_id=? order by kind desc", [i.guildId]);
        if (!rs.length) return say("ยังไม่ได้กำหนดห้องที่ระบบใช้เป็นแหล่งข้อมูล ใช้คำสั่ง /watch add เพื่อเริ่มต้น");
        const f = m => rs.filter(r => r.mode === m).map(r => `${r.kind === "category" ? "หมวดหมู่" : "ห้อง"} <#${r.id}>`).join("\n") || "-";
        return say(`**รายการที่ระบบอ่านข้อมูล**\n${f("watch")}\n\n**รายการที่ยกเว้น**\n${f("ignore")}`);
      }
      const ch = await i.guild.channels.fetch(i.options.getChannel("channel").id);
      const kind = ch.type === ChannelType.GuildCategory ? "category" : "channel";
      if (sub === "remove") { await q("delete from watch_channels where id=? and guild_id=?", [ch.id, i.guildId]); await loadWatch(); return say(`นำ <#${ch.id}> ออกจากรายการเรียบร้อยแล้ว`); }
      const mode = sub === "add" ? "watch" : "ignore";
      await q("insert or replace into watch_channels (id,name,kind,mode,added_by,guild_id) values (?,?,?,?,?,?)", [ch.id, ch.name, kind, mode, i.user.id, i.guildId]);
      await loadWatch();
      let warn = "";
      if (mode === "watch") {
        const me = await i.guild.members.fetchMe();
        if (!ch.permissionsFor(me)?.has(PermissionFlagsBits.ViewChannel)) warn = "\nหมายเหตุ: บอทยังไม่สามารถมองเห็นช่องนี้ กรุณากำหนดสิทธิ์ View Channel ให้บทบาทของบอท";
      }
      return say(`${mode === "watch" ? "กำหนดให้ระบบอ่านข้อมูล" : "กำหนดให้ยกเว้น"}${kind === "category" ? "ทั้งหมวดหมู่ " : " "}<#${ch.id}> เรียบร้อยแล้ว${warn}`);
    }
  } catch (e) {
    console.error(`[slash-command /${n}]`, e?.stack || e);
    const detail = String(e?.message || e).slice(0, 150);
    say("ระบบไม่สามารถดำเนินการได้ในขณะนี้: " + detail).catch(() => {});
  }
}

// ================= เริ่มทำงาน =================
bot = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent, GatewayIntentBits.GuildMessageReactions],
  partials: [Partials.Message, Partials.Channel, Partials.Reaction, Partials.User],
});

ctx.bot = bot;

let guildSetupReady = false;
const pendingGuildSetup = new Map();

async function migrateLegacyGuildSettings() {
  if ((await getMeta("multi_guild_settings_migrated_v3").catch(() => null)) === "1") return;
  // ย้ายค่าตั้งค่าเดิมโดยดู Guild จาก Channel/Role ID จริง ไม่เดา GUILD_ID
  const legacyWatch = await q("select id from watch_channels where guild_id is null").catch(() => []);
  for (const row of legacyWatch) {
    const channel = await bot.channels.fetch(row.id).catch(() => null);
    if (channel?.guildId) await q("update watch_channels set guild_id=? where id=? and guild_id is null", [channel.guildId, row.id]);
  }
  const legacyAnnounceId = await getMeta("announce").catch(() => null);
  if (legacyAnnounceId) {
    const channel = await bot.channels.fetch(legacyAnnounceId).catch(() => null);
    if (channel?.guildId) {
      await q(`insert or ignore into guild_channel_routes (guild_id,route_key,channel_id,updated_by,updated_at)
        values (?, 'announcements', ?, 'legacy', datetime('now'))`, [channel.guildId, channel.id]);
    }
  }

  const oldRoutes = await q("select route_key,channel_id,updated_by,updated_at from channel_routes").catch(() => []);
  for (const row of oldRoutes) {
    const channel = await bot.channels.fetch(row.channel_id).catch(() => null);
    if (!channel?.guildId) continue;
    await q(`insert or ignore into guild_channel_routes (guild_id,route_key,channel_id,updated_by,updated_at)
      values (?,?,?,?,?)`, [channel.guildId, row.route_key, row.channel_id, row.updated_by || "legacy", row.updated_at || null]);
  }

  const oldPosts = await q("select * from auto_posts").catch(() => []);
  for (const row of oldPosts) {
    let channelId = row.channel_id;
    if (!channelId) channelId = oldRoutes.find(x => x.route_key === row.route_key)?.channel_id || null;
    if (!channelId) continue;
    const channel = await bot.channels.fetch(channelId).catch(() => null);
    if (!channel?.guildId) continue;
    await q(`insert or ignore into guild_auto_posts
      (guild_id,route_key,enabled,channel_id,interval_minutes,layout,delivery,last_fingerprint,message_id,last_sent_at,next_run_at,last_status,last_error,updated_by,updated_at)
      values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, [channel.guildId, row.route_key, row.enabled ?? 0, channelId,
      row.interval_minutes ?? 60, row.layout || "detailed", row.delivery || "board", row.last_fingerprint || null,
      row.message_id || null, row.last_sent_at || null, row.next_run_at || null, row.last_status || null,
      row.last_error || null, row.updated_by || null, row.updated_at || null]);
  }

  // Remove route records that point to a channel belonging to another guild.
  // routeMessage also enforces this at send time; this migration repairs bad legacy rows.
  const existingRoutes = await q("select guild_id,route_key,channel_id from guild_channel_routes").catch(() => []);
  for (const row of existingRoutes) {
    const channel = await bot.channels.fetch(row.channel_id).catch(() => null);
    if (channel?.guildId && channel.guildId !== row.guild_id) {
      await q("delete from guild_channel_routes where guild_id=? and route_key=? and channel_id=?", [row.guild_id, row.route_key, row.channel_id]);
      await q(`update guild_auto_posts set enabled=0,next_run_at=null,last_status='invalid_guild_channel',
        last_error='configured channel belongs to another Discord server',updated_at=datetime('now')
        where guild_id=? and route_key=? and channel_id=?`, [row.guild_id, row.route_key, row.channel_id]);
      console.warn(`ลบ route ที่ชี้ข้าม Server: guild ${row.guild_id} · ${row.route_key} · channel ${row.channel_id}`);
    }
  }

  // Some previous auto-board configurations stored only guild_auto_posts.channel_id.
  // Promote those valid same-guild channels into the canonical route table without
  // overwriting a channel explicitly configured through /channels set.
  const configuredBoards = await q("select guild_id,route_key,channel_id from guild_auto_posts where channel_id is not null").catch(() => []);
  for (const row of configuredBoards) {
    const channel = await bot.channels.fetch(row.channel_id).catch(() => null);
    if (!channel?.guildId || channel.guildId !== row.guild_id) continue;
    await q(`insert or ignore into guild_channel_routes (guild_id,route_key,channel_id,updated_by,updated_at)
      values (?,?,?,'auto-migration',datetime('now'))`, [row.guild_id, row.route_key, row.channel_id]);
  }

  const oldRoles = await q("select code,kind,role_id from currency_roles").catch(() => []);
  for (const row of oldRoles) {
    if (!(await q("select 1 as ok from currencies where code=?", [row.code]))[0]) continue;
    let ownerGuild = null;
    for (const guild of bot.guilds.cache.values()) {
      const role = guild.roles.cache.get(row.role_id) || await guild.roles.fetch(row.role_id).catch(() => null);
      if (role) { ownerGuild = guild; break; }
    }
    if (!ownerGuild) continue;
    await q("insert or ignore into guild_currency_roles (guild_id,code,kind,role_id) values (?,?,?,?)",
      [ownerGuild.id, row.code, row.kind, row.role_id]);
    const grants = await q("select user_id from role_grants where code=? and kind=?", [row.code, row.kind]);
    for (const grant of grants) await q("insert or ignore into guild_role_grants (guild_id,code,kind,user_id) values (?,?,?,?)",
      [ownerGuild.id, row.code, row.kind, grant.user_id]);
  }
  await setMeta("multi_guild_settings_migrated_v3", "1");
}

async function setupGuild(guild) {
  try {
    const json = commands.map(c => c.toJSON());
    const hash = crypto.createHash("sha1").update(JSON.stringify(json)).digest("hex");
    const key = `cmd_hash:${guild.id}`;
    if ((await getMeta(key).catch(() => null)) !== hash) {
      await guild.commands.set(json);
      await setMeta(key, hash).catch(() => {});
    }
    const binding = await community.autoBindChannels(guild);
    console.log(`Server พร้อมใช้งาน: ${guild.name} (${guild.id}) · ลงทะเบียน ${json.length} คำสั่ง · ผูกช่อง ${binding.bound} · เพิ่มแหล่งวิเคราะห์ ${binding.watched}`);
  } catch (e) {
    console.error(`ตั้งค่า Server ${guild.id} ไม่สำเร็จ:`, e.message);
  }
}

bot.on(Events.GuildCreate, guild => {
  if (!guildSetupReady) { pendingGuildSetup.set(guild.id, guild); return; }
  setupGuild(guild).catch(e => console.error(`GuildCreate ${guild.id}:`, e.message));
});

bot.once(Events.ClientReady, async () => {
  try {
    await ensureSchema();
    const seededEvents = await seedGlobalEventLibrary();
    console.log(`คลังเหตุการณ์โลกพร้อมใช้งาน ${seededEvents} รายการ`);
    await migrateLegacyGuildSettings();
    // A prior scan may have paused on the old oversized INSERT. Resume it once after deploy;
    // the per-channel cursor is only advanced after all idempotent message batches are stored.
    const [activeReview] = await q("select id from history_reviews where status='running' order by id desc limit 1");
    if (!activeReview) {
      const [pausedReview] = await q("select id from history_reviews where status='paused' order by id desc limit 1");
      if (pausedReview?.id) {
        await q("update history_reviews set status='running',error=null,updated_at=datetime('now') where id=?", [pausedReview.id]);
        console.log(`[RP-BANK] Resuming paused full-history review #${pausedReview.id}`);
      }
    }
  } catch (e) { console.error("เตรียมฐานข้อมูล/ย้ายค่าตั้งค่า Server ไม่สำเร็จ:", e.message); }

  for (const guild of bot.guilds.cache.values()) await setupGuild(guild);
  for (const guild of pendingGuildSetup.values()) await setupGuild(guild);
  pendingGuildSetup.clear();
  guildSetupReady = true;
  setTimeout(historyReviewWorkerTick, 3000).unref?.();
  setInterval(historyReviewWorkerTick, HISTORY_REVIEW_INTERVAL_MS).unref?.();

  try {
    if ((await getMeta("economic_engine_reconciled_v6")) !== "1") {
      const repair = await economy.reconcileEconomicState();
      await setMeta("economic_engine_reconciled_v6", "1");
      console.log(`ซ่อมบัญชีเศรษฐกิจรุ่น 6: ตรวจ ${repair.checked} สกุล ปรับ ${repair.corrected} สกุล ใช้ analysis log เป็นฐานสำรอง ${repair.analysisAnchors} สกุล ไม่มีหลักฐานเพียงพอ ${repair.missingHistory} สกุล กู้รายการที่ขาด ${repair.recoveredUnlogged} รายการ สร้างผลคงค้างจาก AWB ${repair.eventsBackfilled} / วิเคราะห์ ${repair.analysesBackfilled} รายการ (active ${repair.activeShocks}/${repair.totalShocks})`);
    }
    await gold.syncGold(true).catch(e => console.error("gold:", e.message));
  } catch (e) { console.error("ตรวจบัญชีอัตราไม่สำเร็จ:", e.message); }
  try {
    await loadWatch();
    console.log(`พร้อมใช้งาน: ${bot.user.tag} | Server ${bot.guilds.cache.size} แห่ง | ห้องที่อ่าน ${watchedChannelIds.size} | ยกเว้น ${ignoredChannelIds.size}`);
  } catch (e) { console.error("เชื่อมฐานข้อมูลไม่สำเร็จ:", e.message); }
  // Do not run analysis immediately at startup; wait for the next two-hour clock slot.
  await q("delete from fx_forecast_ticks where applied_at is null").catch(e => console.warn("disable pending five-minute forecasts:", e.message));
});
bot.on(Events.ChannelDelete, ch => {
  Promise.all([
    q("delete from watch_channels where id=?", [ch.id]),
    q("delete from guild_channel_routes where channel_id=?", [ch.id]),
    q("delete from guild_market_panels where channel_id=?", [ch.id]),
    q("delete from guild_service_panels where channel_id=?", [ch.id]),
    q("update guild_auto_posts set enabled=0,channel_id=null,next_run_at=null,last_status='channel_deleted',updated_at=datetime('now') where channel_id=?", [ch.id]),
  ]).then(loadWatch).catch(() => {});
});

const tracked = new Map();
async function isTracked(id) {
  if (tracked.get(id)) return true;
  const ok = !!(await q("select 1 as x from events where msg_id=? limit 1", [id]))[0];
  if (ok) { if (tracked.size > 5000) tracked.clear(); tracked.set(id, true); }
  return ok;
}
// Everything readable in a roleplay post, not only the plain text: webhook/bot embeds (many RP bots post as embeds),
// forwarded messages, and attachment names. Plain user link previews are ignored to avoid website noise.
function captureText(m) {
  const parts = [];
  const body = m.cleanContent?.trim();
  if (body) parts.push(body);
  if (m.webhookId || m.author?.bot) {
    for (const e of m.embeds || []) {
      const bits = [e.title, e.description, ...(e.fields || []).map(f => `${f.name}: ${f.value}`), e.footer?.text]
        .map(x => String(x || "").trim()).filter(Boolean);
      if (bits.length) parts.push(`[embed] ${bits.join(" | ")}`);
    }
  }
  const snaps = m.messageSnapshots?.values ? [...m.messageSnapshots.values()] : [];
  for (const snap of snaps) { const c = String(snap?.content || "").trim(); if (c) parts.push(`[ข้อความที่ส่งต่อ] ${c}`); }
  const files = m.attachments?.values ? [...m.attachments.values()].map(a => a.name).filter(Boolean) : [];
  if (files.length) parts.push(`[แนบไฟล์: ${files.slice(0, 8).join(", ")}]`);
  return parts.join("\n").slice(0, MAX_MESSAGE_CHARS);
}
bot.on(Events.MessageCreate, m => {
  if (!m.guildId || m.author.id === bot.user.id) return;
  // Webhook roleplay is valid source material even though Discord marks webhook authors as bots.
  // Ordinary bot messages remain ignored unless READ_BOTS=true.
  if (m.author.bot && !m.webhookId && E.READ_BOTS !== "true") return;
  const text = captureText(m);
  if (!text || !isWatched(m)) return;
  const th = m.channel.isThread();
  if (tracked.size > 5000) tracked.clear();
  tracked.set(m.id, true);
  if (!m.webhookId) noteMember(m.author, m.member?.displayName);
  const authorLabel = m.member?.displayName || (m.webhookId ? `Webhook: ${m.author.username}` : m.author.username);
  const reactionSummary = [...(m.reactions?.cache?.values?.() || [])]
    .map(r => `${r.emoji?.name || r.emoji?.id || "reaction"}:${Number(r.count) || 0}`).join(", ");
  buf.push([(th ? m.channel.parent?.name : m.channel.name) || "?", authorLabel,
    text, m.webhookId ? null : m.author.id, m.id, m.reference?.messageId || null,
    m.guildId, m.channelId, m.createdAt?.toISOString?.() || new Date().toISOString(), reactionSummary]);
});
// Edited roleplay posts used to be lost: the stored text stayed as the first draft. An edit replaces the text
// while the message is still unanalysed (queued in memory or already in D1); analysed rows are never replayed.
// ================= การวิเคราะห์ย้อนหลังแบบเต็มตั้งแต่ข้อความแรก =================
// This is a read-only AI review: it archives every message from watched Discord channels,
// scans the full timeline in chronological batches, and never re-applies historical FX moves.
let historyReviewTickRunning = false;
const HISTORY_SCAN_PAGES_PER_TICK = 3;
const HISTORY_ANALYSIS_BATCH_SIZE = 80;
const HISTORY_ISSUE_CHUNK_CHARS = 3200;
const HISTORY_AI_OPTIONS = Object.freeze({ ...AI_OPTS_NORMAL, maxTokens: 1800 });
const HISTORY_SYNTHESIS_OPTIONS = Object.freeze({ ...AI_OPTS_NORMAL, maxTokens: 1800 });
const HISTORY_FINAL_OPTIONS = Object.freeze({ ...AI_OPTS_NORMAL, maxTokens: 2600 });
const HISTORY_REVIEW_INTERVAL_MS = 15_000;

function historyMessageText(m) {
  const parts = [];
  const body = m.cleanContent?.trim();
  if (body) parts.push(body);
  if (m.webhookId || m.author?.bot) {
    for (const e of m.embeds || []) {
      const bits = [e.title, e.description, ...(e.fields || []).map(f => `${f.name}: ${f.value}`), e.footer?.text]
        .map(x => String(x || "").trim()).filter(Boolean);
      if (bits.length) parts.push(`[embed] ${bits.join(" | ")}`);
    }
  }
  const snaps = m.messageSnapshots?.values ? [...m.messageSnapshots.values()] : [];
  for (const snap of snaps) {
    const content = String(snap?.content || "").trim();
    if (content) parts.push(`[ข้อความที่ส่งต่อ] ${content}`);
  }
  const files = m.attachments?.values ? [...m.attachments.values()].map(a => a.name).filter(Boolean) : [];
  if (files.length) parts.push(`[แนบไฟล์: ${files.slice(0, 8).join(", ")}]`);
  return parts.join("\n").slice(0, MAX_MESSAGE_CHARS);
}

async function insertHistoricalMessages(records, source = "backfill") {
  const filtered = records.filter(r => r?.message_id && r?.created_at && String(r.content || "").trim());
  for (const part of chunkD1Rows(filtered, 11)) {
    const values = part.map(() => "(?,?,?,?,?,?,?,?,?,?,?)").join(",");
    const params = part.flatMap(r => [r.message_id, r.guild_id || null, r.channel_id || null,
      r.channel || "?", r.author || "?", r.author_id || null, r.content, r.ref_id || null,
      r.reaction_summary || "", r.created_at, source]);
    await q(`insert into historical_messages
      (message_id,guild_id,channel_id,channel,author,author_id,content,ref_id,reaction_summary,created_at,source)
      values ${values} on conflict(message_id) do update set guild_id=coalesce(excluded.guild_id,historical_messages.guild_id),
        channel_id=coalesce(excluded.channel_id,historical_messages.channel_id),channel=excluded.channel,
        author=excluded.author,author_id=coalesce(excluded.author_id,historical_messages.author_id),
        content=excluded.content,ref_id=excluded.ref_id,reaction_summary=excluded.reaction_summary,
        created_at=excluded.created_at,source=excluded.source`, params);
  }
  return filtered.length;
}

async function discoverHistoricalReviewChannels() {
  const rules = await q("select id,kind,guild_id,mode from watch_channels order by guild_id,id");
  const watched = rules.filter(r => r.mode === "watch");
  const ignored = new Set(rules.filter(r => r.mode === "ignore").map(r => r.id));
  const channels = new Map();
  const excluded = channel => {
    const ids = [channel?.id, channel?.parentId, channel?.parent?.id,
      channel?.parent?.parentId].filter(Boolean);
    return ids.some(id => ignored.has(id));
  };
  const add = channel => {
    if (!channel?.id || !channel.guildId || excluded(channel) || typeof channel.messages?.fetch !== "function") return;
    channels.set(channel.id, { id: channel.id, guild_id: channel.guildId,
      name: channel.name || channel.id });
  };
  for (const item of watched) {
    const selected = await bot.channels.fetch(item.id).catch(() => null);
    if (!selected) {
      // Keep inaccessible configured channels in the job so they are reported, not silently omitted.
      channels.set(item.id, { id: item.id, guild_id: item.guild_id || null, name: item.id, inaccessible: true });
      continue;
    }
    if (item.kind === "category" || selected.type === ChannelType.GuildCategory) {
      const members = await selected.guild.channels.fetch().catch(() => selected.guild.channels.cache);
      for (const ch of members.values()) if (ch.parentId === selected.id) add(ch);
    } else add(selected);
  }
  // Read active and accessible archived threads under every watched parent. Discord permissions
  // decide which private threads are visible; ignored channels/categories remain excluded.
  for (const parent of [...channels.values()]) {
    const channel = await bot.channels.fetch(parent.id).catch(() => null);
    if (!channel?.threads) continue;
    const active = await channel.threads.fetchActive?.().catch(() => null);
    for (const thread of active?.threads?.values?.() || []) add(thread);
    for (const type of ["public", "private"]) {
      let before;
      for (let page = 0; page < 20; page++) {
        const options = { type, limit: 100 };
        if (before) options.before = before;
        const archived = await channel.threads.fetchArchived?.(options).catch(() => null);
        const list = [...(archived?.threads?.values?.() || [])];
        for (const thread of list) add(thread);
        if (!archived?.hasMore || list.length < 100) break;
        const oldest = list.reduce((a, b) => (a.archiveTimestamp || Infinity) < (b.archiveTimestamp || Infinity) ? a : b);
        if (!oldest?.archiveTimestamp) break;
        before = new Date(oldest.archiveTimestamp).toISOString();
      }
    }
  }
  return [...channels.values()];
}

export async function startFullHistoryReview(requestedBy, guildId) {
  const active = (await q("select * from history_reviews where status='running' order by id desc limit 1"))[0];
  if (active) return { job: active, existing: true };
  const paused = (await q("select * from history_reviews where status='paused' order by id desc limit 1"))[0];
  if (paused) {
    await q("update history_reviews set status='running',error=null,updated_at=datetime('now') where id=?", [paused.id]);
    setTimeout(historyReviewWorkerTick, 1000).unref?.();
    return { job: { ...paused, status: "running" }, resumed: true };
  }

  await flush();
  // Recover anything still present in the ordinary queue before it can be purged there.
  await q(`insert into historical_messages
    (message_id,channel,author,author_id,content,ref_id,created_at,source)
    select msg_id,channel,author,author_id,content,ref_id,coalesce(strftime('%Y-%m-%dT%H:%M:%fZ',created_at),strftime('%Y-%m-%dT%H:%M:%fZ','now')),'existing_events'
    from events where msg_id is not null and trim(coalesce(content,''))<>''
    on conflict(message_id) do nothing`);
  const channels = await discoverHistoricalReviewChannels();
  await q("insert into history_reviews (status,phase,requested_by,guild_id,channels_total,messages_total) values ('running','scanning',?,?,?,(select count(*) from historical_messages))",
    [String(requestedBy || ""), String(guildId || ""), channels.length]);
  const [job] = await q("select * from history_reviews order by id desc limit 1");
  for (const part of chunkD1Rows(channels, 4)) {
    await q(`insert or ignore into history_review_channels (review_id,channel_id,guild_id,channel_name)
      values ${part.map(() => "(?,?,?,?)").join(",")}`,
      part.flatMap(c => [job.id, c.id, c.guild_id, c.name]));
  }
  setTimeout(historyReviewWorkerTick, 1000).unref?.();
  return { job, channels: channels.length, resumed: false };
}

export async function getFullHistoryReviewStatus() {
  const [job] = await q("select * from history_reviews order by id desc limit 1");
  if (!job) return null;
  const [channelState] = await q(`select count(*) as total,
    sum(case when done=1 then 1 else 0 end) as done,
    sum(case when failed=1 then 1 else 0 end) as failed
    from history_review_channels where review_id=?`, [job.id]);
  const [archive] = await q(`select count(*) as n,min(h.created_at) as oldest,max(h.created_at) as newest
    from historical_messages h where h.channel_id is null or exists (
      select 1 from history_review_channels c where c.review_id=? and c.channel_id=h.channel_id)`, [job.id]);
  const [chunks] = await q("select count(*) as n from history_review_chunks where review_id=?", [job.id]);
  return { ...job, channelState: channelState || {}, archive: archive || {}, chunks: Number(chunks?.n) || 0 };
}

async function scanHistoricalReviewPage(job) {
  const [channelState] = await q(`select * from history_review_channels
    where review_id=? and done=0 and failed=0 order by channel_id limit 1`, [job.id]);
  if (!channelState) {
    const [remaining] = await q("select count(*) as n from history_review_channels where review_id=? and done=0 and failed=0", [job.id]);
    if (!Number(remaining?.n)) {
      await q(`update history_reviews set phase='analyzing',messages_total=(
      select count(*) from historical_messages h where h.channel_id is null or exists (
        select 1 from history_review_channels c where c.review_id=? and c.channel_id=h.channel_id)
      ),updated_at=datetime('now') where id=?`, [job.id, job.id]);
    }
    return;
  }
  const channel = await bot.channels.fetch(channelState.channel_id).catch(() => null);
  if (!channel || typeof channel.messages?.fetch !== "function") {
    await q("update history_review_channels set done=1,failed=1,error=?,updated_at=datetime('now') where review_id=? and channel_id=?",
      ["ไม่พบช่องหรือบอตไม่มีสิทธิ์อ่านประวัติข้อความ", job.id, channelState.channel_id]);
    await q("update history_reviews set channels_done=channels_done+1,channels_failed=channels_failed+1,updated_at=datetime('now') where id=?", [job.id]);
    return;
  }
  let pages = 0;
  while (pages < HISTORY_SCAN_PAGES_PER_TICK) {
    const options = { limit: 100 };
    if (channelState.before_id) options.before = channelState.before_id;
    let batch;
    try {
      batch = await channel.messages.fetch(options);
    } catch (error) {
      const reason = String(error?.message || error).slice(0, 300);
      await q("update history_review_channels set done=1,failed=1,error=?,updated_at=datetime('now') where review_id=? and channel_id=?",
        [reason, job.id, channelState.channel_id]);
      await q("update history_reviews set channels_done=channels_done+1,channels_failed=channels_failed+1,updated_at=datetime('now') where id=?", [job.id]);
      return;
    }
    pages++;
    if (!batch.size) {
      await q("update history_review_channels set done=1,updated_at=datetime('now') where review_id=? and channel_id=?", [job.id, channel.id]);
      await q("update history_reviews set channels_done=channels_done+1,updated_at=datetime('now') where id=?", [job.id]);
      break;
    }
    const messages = [...batch.values()].sort((a, b) => a.createdTimestamp - b.createdTimestamp);
    const records = [];
    for (const m of messages) {
      if (!m.guildId || !m.author || m.author.id === bot.user.id) continue;
      if (m.author.bot && !m.webhookId && E.READ_BOTS !== "true") continue;
      const content = historyMessageText(m);
      if (!content) continue;
      const reactions = [...(m.reactions?.cache?.values?.() || [])]
        .map(r => `${r.emoji?.name || r.emoji?.id || "reaction"}:${Number(r.count) || 0}`).join(", ");
      records.push({ message_id: m.id, guild_id: m.guildId, channel_id: m.channelId,
        channel: channelState.channel_name || channel.name || "?",
        author: m.member?.displayName || (m.webhookId ? `Webhook: ${m.author.username}` : m.author.username),
        author_id: m.webhookId ? null : m.author.id, content,
        ref_id: m.reference?.messageId || null, reaction_summary: reactions,
        created_at: m.createdAt?.toISOString?.() || new Date(m.createdTimestamp).toISOString() });
    }
    await insertHistoricalMessages(records, "discord_backfill");
    const oldestId = messages[0].id;
    const complete = batch.size < 100;
    await q(`update history_review_channels set before_id=?,scanned_messages=scanned_messages+?,
      done=?,updated_at=datetime('now') where review_id=? and channel_id=?`,
      [oldestId, records.length, complete ? 1 : 0, job.id, channel.id]);
    await q(`update history_reviews set messages_total=(
      select count(*) from historical_messages h where h.channel_id is null or exists (
        select 1 from history_review_channels c where c.review_id=? and c.channel_id=h.channel_id)
      ),updated_at=datetime('now') where id=?`, [job.id, job.id]);
    if (complete) {
      await q("update history_reviews set channels_done=channels_done+1,updated_at=datetime('now') where id=?", [job.id]);
      break;
    }
    channelState.before_id = oldestId;
  }
}

async function historicalSystemContext() {
  const [currencies, events, activePolicies, activeShocks, runStats, runKinds,
    logStats, logByCurrency, rateStats, rateByCurrency, policyStats, policyHistory,
    shockStats, remedyStats, goldStats, recentAnalysis, recentRates, recentEvents] = await Promise.all([
    q("select code,name,country,rate,coalesce(kind,'rp') as kind from currencies order by code").catch(() => []),
    q("select code,title,body,impact,decided_at from awb_events where status='accepted' order by id desc limit 100").catch(() => []),
    q("select code,policy_type,status,headline,detail from country_policies where active=1 order by code,last_run_id").catch(() => []),
    q("select code,title,detail,initial_pct,carry_pct,intensity,rounds_left,active from economic_shocks where active=1 order by code,id").catch(() => []),
    q("select count(*) as total,min(started_at) as first_at,max(started_at) as last_at from analysis_runs").catch(() => []),
    q("select kind,status,count(*) as total from analysis_runs group by kind,status order by kind,status").catch(() => []),
    q("select count(*) as total,count(distinct l.code) as currencies,min(r.started_at) as first_at,max(r.started_at) as last_at from analysis_log l left join analysis_runs r on r.id=l.run_id").catch(() => []),
    q("select l.code,count(*) as total,round(avg(l.change_pct),4) as average_change_pct,min(r.started_at) as first_at,max(r.started_at) as last_at from analysis_log l left join analysis_runs r on r.id=l.run_id group by l.code order by l.code").catch(() => []),
    q("select count(*) as total,min(created_at) as first_at,max(created_at) as last_at from rate_history").catch(() => []),
    q("select code,count(*) as total,min(rate) as low_rate,max(rate) as high_rate,min(created_at) as first_at,max(created_at) as last_at from rate_history group by code order by code").catch(() => []),
    q("select code,policy_type,status,active,count(*) as total,min(created_at) as first_at,max(updated_at) as last_at from country_policies group by code,policy_type,status,active order by code,policy_type,status").catch(() => []),
    q("select id,code,policy_type,headline,status,active,first_run_id,last_run_id,created_at,updated_at from country_policies order by id desc limit 100").catch(() => []),
    q("select count(*) as total,count(distinct code) as currencies,min(created_at) as first_at,max(created_at) as last_at from economic_shock_log").catch(() => []),
    q("select count(*) as total,count(distinct code) as currencies,min(created_at) as first_at,max(created_at) as last_at from event_remedy_log").catch(() => []),
    q("select count(*) as total,count(distinct code) as currencies,min(created_at) as first_at,max(created_at) as last_at from gold_log").catch(() => []),
    q("select l.run_id,l.code,l.old_rate,l.change_pct,l.new_rate,l.severity,l.confidence,l.reason,r.started_at as created_at from analysis_log l left join analysis_runs r on r.id=l.run_id order by l.run_id desc,l.code limit 100").catch(() => []),
    q("select id,code,rate,forecast,reason,run_id,created_at from rate_history order by id desc limit 150").catch(() => []),
    q("select code,title,impact,decided_at,status from awb_events order by id desc limit 100").catch(() => []),
  ]);
  return {
    coverage: {
      analysis_runs: runStats[0] || { total: 0 }, run_kinds: runKinds,
      analysis_log: logStats[0] || { total: 0 }, analysis_by_currency: logByCurrency,
      rate_history: rateStats[0] || { total: 0 }, rates_by_currency: rateByCurrency,
      policy_history: policyStats, shock_history: shockStats[0] || { total: 0 },
      remedy_history: remedyStats[0] || { total: 0 }, gold_history: goldStats[0] || { total: 0 },
    },
    currencies: currencies.map(c => ({ code: c.code, name: c.name, country: c.country, current_rate: c.rate, type: c.kind })),
    accepted_events: events.map(e => ({ code: e.code, title: e.title, impact: e.impact, at: e.decided_at, detail: String(e.body || "").slice(0, 300) })),
    recent_events: recentEvents,
    active_policies: activePolicies.map(p => ({ code: p.code, type: p.policy_type, status: p.status, title: p.headline, detail: String(p.detail || "").slice(0, 300) })),
    policy_history: policyHistory,
    active_economic_pressures: activeShocks.map(x => ({ code: x.code, title: x.title, initial_pct: x.initial_pct, carry_pct: x.carry_pct, intensity: x.intensity, rounds_left: x.rounds_left, detail: String(x.detail || "").slice(0, 300) })),
    recent_analysis: recentAnalysis.map(x => ({ ...x, reason: String(x.reason || "").slice(0, 300) })),
    recent_rate_history: recentRates.map(x => ({ ...x, reason: String(x.reason || "").slice(0, 220) })),
    current_world: (await getMeta("world").catch(() => "")) || ""
  };
}

async function analyzeHistoricalBatch(job, lockToken) {
  const rows = await q(`select h.message_id,h.guild_id,h.channel_id,h.channel,h.author,h.author_id,h.content,h.ref_id,h.reaction_summary,h.created_at
    from historical_messages h
    where (h.channel_id is null or exists (
      select 1 from history_review_channels c where c.review_id=? and c.channel_id=h.channel_id))
      and (h.created_at>coalesce(?, '1970-01-01T00:00:00.000Z')
      or (h.created_at=coalesce(?, '1970-01-01T00:00:00.000Z') and h.message_id>coalesce(?,'') ))
    order by h.created_at,h.message_id limit ?`,
    [job.id, job.cursor_created_at, job.cursor_created_at, job.cursor_message_id, HISTORY_ANALYSIS_BATCH_SIZE]);
  if (!rows.length) {
    await q("update history_reviews set phase='finalizing',updated_at=datetime('now') where id=?", [job.id]);
    return;
  }
  const base = Number(job.analyzed_messages) || 0;
  const items = rows.map((r, i) => {
    const n = base + i + 1;
    const reaction = r.reaction_summary ? ` · ปฏิกิริยา ${r.reaction_summary}` : "";
    return { n, content: String(r.content || ""), author_id: r.author_id, author: r.author,
      channel: r.channel, ref_id: r.ref_id, msg_id: r.message_id, created_at: r.created_at,
      text: `#${n} [${String(r.created_at || "").slice(0, 16)}] [${r.channel || "?"}] ${r.author || "?"}: ${String(r.content || "")}${reaction}` };
  });
  const filtered = await filterInput({ items, rlItems: [], consumedEventIds: [], count: { messages: rows.length } });
  const extracted = [];
  const batchSummaries = [];
  // Use smaller, chronological prompts for free-tier TPM limits. If every configured
  // provider (Groq -> OpenRouter -> Gemini) fails the same piece, split that piece and
  // dispatch the smaller work through the full provider chain again. No source text is dropped.
  const aiChunks = chunkHistoricalItems(filtered.kept, HISTORY_ISSUE_CHUNK_CHARS);
  if (aiChunks.length) {
    const currencies = await q("select code,country from currencies order by code");
    const catalog = currencies.map(c => `${c.country || c.code}=${c.code}`).join(", ").slice(0, 2500);
    const reps = await q("select r.user_id,r.code,r.role,country from representatives r left join currencies c on c.code=r.code order by r.code").catch(() => []);
    const roster = reps.map(r => `${r.user_id}:${r.role} ${r.code}`).join("; ").slice(0, 1800);
    const prevRows = await q("select issues_json from history_review_chunks where review_id=? order by chunk_no desc limit 1", [job.id]);
    let prev = [];
    try { prev = JSON.parse(prevRows[0]?.issues_json || "[]").slice(0, 8).map(x => ({ headline: String(x.headline || "").slice(0, 180) })); } catch {}
    const world = String((await getMeta("world").catch(() => "")) || "(ตรวจสอบจากประวัติข้อความทั้งหมด ไม่มีบริบทโลกเดิม)").slice(0, 1800);
    for (const chunk of aiChunks) {
      const completedPieces = await requestHistoryAIPieceAdaptive(chunk, async (piece, retry) => {
        const result = await askAI(promptIssues(world, prev, catalog, roster, piece.story, piece.react), true,
          value => !!value && typeof value === "object" && Array.isArray(value.issues) && typeof value.summary === "string",
          "สกัดประเด็นย้อนหลังทั้งระบบ", { ...HISTORY_AI_OPTIONS, adaptiveDepth: retry.depth });
        if (lockToken) await renewSystemLock("historical-review", lockToken, 10);
        return result;
      }, { minChars: 850, maxDepth: 6, onSplit: event => {
        console.warn(`[RP-BANK][history-review] AI failover exhausted for ${event.beforeChars} chars/${event.beforeMessages} messages; retrying smaller pieces: ${event.afterChars.join("+")}`);
      } });
      for (const completedPiece of completedPieces) {
        const result = completedPiece.result;
        if (result.summary) batchSummaries.push(String(result.summary).trim());
        const valid = completedPiece.chunk.valid;
        for (const issue of (Array.isArray(result.issues) ? result.issues : [])) {
          if (!cleanIssue(issue)) continue;
          const msgs = issue.msgs.map(Number).filter(n => valid.has(n));
          if (msgs.length) extracted.push({ ...issue, msgs });
        }
      }
    }
  }
  const merged = mergeIssues(extracted, 60);
  // Persist every sub-piece summary as structured data. Final synthesis expands all of them
  // alongside the extracted issue records; it must not keep only the first part of a long batch.
  const summary = JSON.stringify({ format: "rpbank-history-batch-v1",
    batch_summaries: batchSummaries.map(x => String(x || "").trim()).filter(Boolean) });
  const [lastChunk] = await q("select coalesce(max(chunk_no),0) as n from history_review_chunks where review_id=?", [job.id]);
  const last = rows.at(-1);
  await q(`insert into history_review_chunks (review_id,chunk_no,message_count,from_created_at,to_created_at,cursor_message_id,summary,issues_json)
    values (?,?,?,?,?,?,?,?) on conflict(review_id,cursor_message_id) do nothing`, [job.id, Number(lastChunk?.n || 0) + 1, rows.length,
    rows[0].created_at, last.created_at, last.message_id, summary, JSON.stringify(merged)]);
  await q(`update history_reviews set analyzed_messages=analyzed_messages+?,cursor_created_at=?,cursor_message_id=?,
    messages_total=(select count(*) from historical_messages h where h.channel_id is null or exists (
      select 1 from history_review_channels c where c.review_id=? and c.channel_id=h.channel_id)),
    updated_at=datetime('now') where id=?`,
    [rows.length, last.created_at, last.message_id, job.id, job.id]);
}

async function finalizeHistoricalReview(job, lockToken) {
  const chunks = await q("select chunk_no,message_count,from_created_at,to_created_at,summary,issues_json from history_review_chunks where review_id=? order by chunk_no", [job.id]);
  const context = await historicalSystemContext();
  // Include every saved sub-summary and every extracted issue, not just the first 900 chars
  // of a whole 80-message batch. The helper keeps each document small enough for synthesis.
  let documents = expandHistoryReviewDocuments(chunks);
  // Hierarchical synthesis uses small groups so backup models receive bounded prompts too.
  // The process repeats until every chronological document is represented in <=2 final inputs.
  while (documents.length > 2) {
    const next = [];
    for (let k = 0; k < documents.length; k += 4) {
      const group = documents.slice(k, k + 4);
      const result = await askAI(`คุณเป็นนักวิเคราะห์ประวัติศาสตร์เศรษฐกิจและการเมืองของโลกโรลเพลย์ ให้สังเคราะห์เอกสารทุกชิ้นตามลำดับเวลา ห้ามทิ้งเหตุการณ์สำคัญ นโยบาย การตอบโต้ ความเชื่อมโยงข้ามประเทศ หรือข้อขัดแย้ง ห้ามแต่งข้อมูลเพิ่ม ตอบ JSON: {"summary":"สรุปสาระทั้งหมดเป็นภาษาไทย ไม่เกิน 1200 ตัวอักษร"}\n\n${group.join("\n\n")}`,
        true, value => !!value && typeof value.summary === "string" && value.summary.trim().length >= 20,
        "สังเคราะห์ประวัติย้อนหลัง", HISTORY_SYNTHESIS_OPTIONS);
      if (lockToken) await renewSystemLock("historical-review", lockToken, 10);
      next.push(String(result.summary).slice(0, 1200));
    }
    documents = next;
  }
  const promptContext = {
    coverage: {
      analysis_runs: context.coverage?.analysis_runs,
      run_kinds: (context.coverage?.run_kinds || []).slice(0, 20),
      analysis_log: context.coverage?.analysis_log,
      analysis_by_currency: (context.coverage?.analysis_by_currency || []).slice(0, 50),
      rate_history: context.coverage?.rate_history,
      rates_by_currency: (context.coverage?.rates_by_currency || []).slice(0, 50),
      policy_history: (context.coverage?.policy_history || []).slice(0, 30),
      shock_history: context.coverage?.shock_history,
      remedy_history: context.coverage?.remedy_history,
      gold_history: context.coverage?.gold_history,
    },
    currencies: (context.currencies || []).slice(0, 60),
    accepted_events: (context.accepted_events || []).slice(0, 20),
    recent_events: (context.recent_events || []).slice(0, 20),
    active_policies: (context.active_policies || []).slice(0, 25),
    policy_history: (context.policy_history || []).slice(0, 30),
    active_economic_pressures: (context.active_economic_pressures || []).slice(0, 20),
    recent_analysis: (context.recent_analysis || []).slice(0, 20),
    recent_rate_history: (context.recent_rate_history || []).slice(0, 20),
    current_world: String(context.current_world || "").slice(0, 1200),
  };
  const prompt = `คุณคือคณะนักวิเคราะห์ภาพรวมของระบบ RP-BANK ให้ทำรายงานวิเคราะห์ย้อนหลังจากข้อความทุกชุดตั้งแต่ข้อความเก่าสุดที่ระบบกู้คืนได้จนถึงล่าสุด ครอบคลุมทุกห้อง/หมวดที่ผู้ดูแลตั้งค่า watch ไว้ รวมถึงกระทู้ที่บอตเข้าถึงได้ และบัญชีประวัติทางเศรษฐกิจ/นโยบายทุกชุดที่แนบมา ข้อความทุกช่วงผ่านการอ่าน/คัดกรองด้วย AI และสกัดประเด็นตามลำดับเวลาแล้ว ส่วนเอกสารสังเคราะห์ต้องครอบคลุมทุกช่วง ห้ามเลือกเฉพาะเหตุการณ์ใหม่หรือเฉพาะรอบล่าสุด ห้ามอ้างว่าข้อมูลที่กู้คืนไม่ได้มีอยู่จริง ห้ามนำผลย้อนหลังไปปรับอัตราซ้ำ และห้ามแต่งข้อเท็จจริง

รายงานต้องครอบคลุม: (1) พัฒนาการตั้งแต่ข้อความแรก (2) ลำดับเหตุการณ์ตลอดช่วงเวลา ไม่ละเว้นช่วงต้น (3) นโยบาย/กฎหมาย/ประกาศและการเปลี่ยนสถานะ (4) เศรษฐกิจ การค้า การเงิน อัตราแลกเปลี่ยน ทองคำ และผลกระทบทุกประเทศ/สกุลเงิน (5) ความเชื่อมโยงระหว่างข้อความ เหตุการณ์ นโยบาย และบัญชีการเงิน (6) เหตุการณ์ซ้ำ/ข้อความขัดแย้ง/ช่องว่างหลักฐาน (7) สถานการณ์ที่ยังดำเนินอยู่ (8) ข้อเสนอแนะเพื่อการวิเคราะห์รอบถัดไป

สถานะระบบปัจจุบัน (ข้อมูลประกอบ ไม่ใช่เหตุการณ์ใหม่):\n${JSON.stringify(promptContext).slice(0, 7000)}

สังเคราะห์จากประวัติทุกช่วง:\n${documents.join("\n\n")}

ตอบ JSON: {"overview":"ภาพรวมทั้งหมด", "timeline":["เหตุการณ์ตามลำดับเวลา"], "policies":["นโยบายและสถานะ"], "countries":["ประเทศ/สกุลเงินและผลกระทบ"], "cross_system":["ความเชื่อมโยงข้ามระบบ/ประเทศ"], "ongoing":["ประเด็นที่ยังดำเนินอยู่"], "data_gaps":["ข้อจำกัดหรือข้อมูลที่ขัดแย้ง"], "recommendations":["ข้อเสนอแนะ"]}`;
  const result = await askAI(prompt, true,
    value => !!value && typeof value.overview === "string" && Array.isArray(value.timeline) && Array.isArray(value.policies) && Array.isArray(value.countries),
    "รายงานวิเคราะห์ย้อนหลังทั้งระบบ", HISTORY_FINAL_OPTIONS);
  if (lockToken) await renewSystemLock("historical-review", lockToken, 10);
  const section = (title, rows) => `## ${title}\n${(Array.isArray(rows) ? rows : []).map(x => `- ${String(x)}`).join("\n") || "- ไม่มีข้อมูลเพียงพอ"}`;
  const report = [
    `# รายงานวิเคราะห์ย้อนหลัง RP-BANK · งานที่ ${job.id}`,
    `ช่วงข้อมูล: ${chunks[0]?.from_created_at || "ไม่ทราบ"} ถึง ${chunks.at(-1)?.to_created_at || "ไม่ทราบ"}`,
    `ตรวจวิเคราะห์ ${job.analyzed_messages} ข้อความ · ${chunks.length} ชุด · ${job.channels_failed} ช่องที่เข้าถึงไม่ได้`,
    "ขอบเขตข้อมูล: ทุกห้อง/หมวดที่อยู่ในรายการ watch ของระบบทุก Server และประวัติกระทู้ที่ Discord อนุญาตให้บอตอ่านได้ โดยเรียงตั้งแต่เก่าสุดถึงล่าสุด",
    `ข้อจำกัดการกู้คืน: ข้อความที่ถูกลบก่อนเก็บ ช่องที่ไม่ได้ตั้ง watch ช่องที่ถูกลบ และกระทู้ private/archive ที่ Discord ไม่อนุญาตสิทธิ์ให้บอตเข้าถึงจะกู้คืนไม่ได้; บอตทั่วไปอ่านตามค่า READ_BOTS=${E.READ_BOTS === "true" ? "true" : "false"} และไม่นำข้อความที่ RP-BANK ส่งเองกลับมาวิเคราะห์เพื่อป้องกันการนับผลซ้ำ`,
    String(result.overview || ""), section("ลำดับเหตุการณ์สำคัญ", result.timeline),
    section("นโยบายและสถานะ", result.policies), section("ประเทศและสกุลเงิน", result.countries),
    section("ความเชื่อมโยงข้ามระบบ", result.cross_system), section("ประเด็นที่ยังดำเนินอยู่", result.ongoing),
    section("ข้อจำกัดและช่องว่างข้อมูล", result.data_gaps), section("ข้อเสนอแนะ", result.recommendations),
    "หมายเหตุ: รายงานนี้เป็นการประเมินย้อนหลังแบบอ่านอย่างเดียว ไม่ได้ปรับอัตราแลกเปลี่ยนหรือ replay ผลทางการเงินเดิม"
  ].join("\n\n");
  await q("update history_reviews set status='done',phase='completed',final_report=?,error=null,finished_at=datetime('now'),updated_at=datetime('now') where id=?", [report.slice(0, 24000), job.id]);
}

async function historyReviewWorkerTick() {
  if (historyReviewTickRunning || !bot?.isReady?.()) return;
  historyReviewTickRunning = true;
  const token = crypto.randomUUID();
  try {
    if (!(await acquireSystemLock("historical-review", token, 10))) return;
    const [job] = await q("select * from history_reviews where status='running' order by id desc limit 1");
    if (!job) return;
    if (job.phase === "scanning") await scanHistoricalReviewPage(job);
    else if (job.phase === "analyzing") await analyzeHistoricalBatch(job, token);
    else if (job.phase === "finalizing") await finalizeHistoricalReview(job, token);
  } catch (error) {
    const [job] = await q("select id from history_reviews where status='running' order by id desc limit 1").catch(() => []);
    if (job?.id) await q("update history_reviews set status='paused',error=?,updated_at=datetime('now') where id=?", [String(error?.message || error).slice(0, 800), job.id]).catch(() => {});
    console.error("historical AI review:", error?.stack || error);
  } finally {
    await releaseSystemLock("historical-review", token).catch(() => {});
    historyReviewTickRunning = false;
  }
}

bot.on(Events.MessageUpdate, async (_old, next) => {
  try {
    const m = next.partial ? await next.fetch() : next;
    if (!m.guildId || !m.author || m.author.id === bot.user.id) return;
    if (m.author.bot && !m.webhookId && E.READ_BOTS !== "true") return;
    if (!isWatched(m)) return;
    const text = captureText(m);
    if (!text) return;
    const queued = buf.find(r => r[4] === m.id);
    if (queued) { queued[2] = text; return; }
    if (await isTracked(m.id)) await q("update events set content=? where msg_id=? and analyzed=0", [text, m.id]);
    await q("update historical_messages set content=? where message_id=?", [text, m.id]).catch(() => {});
  } catch (e) { console.error("message edit:", e.message); }
});
for (const [ev, t] of [[Events.MessageReactionAdd, 1], [Events.MessageReactionRemove, -1]]) {
  bot.on(ev, async (r, u) => {
    try {
      if (u.bot || !(await isTracked(r.message.id))) return;
      rbuf.push([t, r.message.id, u.id, r.emoji.name || r.emoji.id]);
      if (t === 1 && !u.partial) noteMember(u, null);
    } catch (e) { console.error("reaction:", e.message); }
  });
}

bot.on(Events.InteractionCreate, i => withGuildContext(i.guildId, async () => {
  try {
    if (i.isButton?.() || i.isModalSubmit?.() || i.isStringSelectMenu?.()) {
      if (await panels.handleComponent(i, { rateEmbed })) return;
      if (i.isButton?.()) {
        const [kind, act, arg] = i.customId.split(":");
        if (kind === "ev") return await onEventButton(i, act, arg);
        if (kind === "ct") return await onContract(i, act, arg);
      }
      return;
    }
    if (i.isAutocomplete?.()) { await acHandler(i); return; }
    if (!i.isChatInputCommand() || !i.guildId) return;
    await onCommand(i);
  } catch (e) {
    console.error("interaction:", e.message);
    if (i.isButton?.() || i.isModalSubmit?.() || i.isStringSelectMenu?.()) {
      const payload = { content: "ระบบไม่สามารถดำเนินการได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง หรือแจ้งผู้ดูแลระบบ", ...eph };
      if (i.deferred || i.replied) i.followUp(payload).catch(() => {});
      else i.reply(payload).catch(() => {});
    }
  }
}));

cron.schedule("0 */2 * * *", ensureScheduledAnalysis, { timezone: TZN }); // วิเคราะห์อัตโนมัติทุก 2 ชั่วโมง (สูงสุด 12 รอบ/วัน)
cron.schedule("10 */2 * * *", tickEvents, { timezone: TZN }); // ตรวจ Event ทุก 2 ชั่วโมง ไม่รัน AI ตอนเริ่มบอต
setInterval(gold.tickGold, 30 * 60e3);
cron.schedule(autos.AUTO_SYNC_CRON, autos.tickAuto, { timezone: autos.AUTO_SYNC_TIMEZONE }); // ตรวจ D1/กระดาน Auto ข้ามโปรเซสวันละ 4 เวลา
setTimeout(gold.tickGold, 120000);
http.createServer((_, res) => res.end("ok")).listen(E.PORT || 3000);
process.on("unhandledRejection", e => console.error(e));
process.on("SIGTERM", async () => { await flush().catch(() => {}); process.exit(0); });
bot.login(E.DISCORD_TOKEN);

// สำหรับการทดสอบอัตโนมัติ
export const _test = { processRun, runAnalysis, collect, analysisSlotKey, publishAnalysisRound, analysisQueue, analysisQueueStatusText };

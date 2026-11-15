// ระบบเหตุการณ์ 3 ระดับ แยกคำสั่ง แยกอัตราการออก (สุ่มทั้งหมด)
//   state  เหตุการณ์ระดับรัฐ     สุ่มวันละ 1-3 รัฐ (ไม่ซ้ำรัฐเดิมภายในช่วงพัก)
//   multi  เหตุการณ์ระดับโลกแบบหลายประเทศ  สัปดาห์ละ 1-3 ครั้ง (สุ่ม 2-6 ประเทศต่อครั้ง)
//   all    เหตุการณ์ระดับโลกแบบทุกประเทศ  ทุก 2 สัปดาห์ ครั้งละ 1-3 เหตุการณ์ (ทุกประเทศที่มีสิทธิ์)
// หลักการโลกโรลเพลย์เดิมยังอยู่: ทุกเหตุการณ์ต้องให้เจ้าของสกุลเงินกดยอมรับเอง เมื่อยอมรับแล้วค่าเงินจะทยอยปรับเป็นเฟส
import { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, SlashCommandBuilder } from "discord.js";
import { ctx, q, sq, getMeta, setMeta, dm, COL, foot, fmt, p8, sgn, dir, unix, sqlTime, histPts, lineURL, statURL, OFFER_HOURS, TZN, sleep, ADMIN, clamp } from "./lib.js";
import * as feed from "./feed.js";
import * as phases from "./phases.js";
import { multiOpt, resolveTargets, problems } from "./targets.js";

const STATE_COOLDOWN_DAYS = Number(process.env.STATE_COOLDOWN_DAYS) || 5;     // รัฐเดิมต้องเว้นอย่างน้อยกี่วันจึงสุ่มเจอได้อีก
const NEW_CURRENCY_DAYS = Number(process.env.EVENT_MIN_AGE_DAYS) || 3;        // สกุลเงินใหม่ต้องมีอายุอย่างน้อยกี่วันจึงมีเหตุการณ์ได้
const eph = () => ({ flags: 64 });
const STATUS = { accepted: "ได้รับการยอมรับแล้ว", declined: "ถูกปฏิเสธแล้ว", expired: "สิ้นสุดระยะเวลาตอบรับแล้ว" };

// ================= รายการเหตุการณ์ =================
export const STATE_EVENTS = [
  { id: "harvest", w: 10, imp: [3, 8], title: "ผลผลิตทางการเกษตรเพิ่มขึ้นเกินความคาดหมาย", desc: "ผลผลิตทางการเกษตรของ {c} เพิ่มขึ้นเกินความคาดหมาย ส่งผลให้ปริมาณการส่งออกสินค้าเกษตรเพิ่มสูงขึ้น" },
  { id: "resource", w: 5, imp: [6, 14], title: "การค้นพบแหล่งทรัพยากรใหม่", desc: "การสำรวจพบแหล่งแร่และพลังงานขนาดใหญ่ใน {c} ซึ่งได้รับความสนใจจากนักลงทุน" },
  { id: "trade", w: 8, imp: [4, 10], title: "ข้อตกลงการค้าฉบับใหม่", desc: "{c} บรรลุข้อตกลงการค้ากับหลายประเทศ ส่งผลให้ตลาดส่งออกขยายตัว" },
  { id: "tourism", w: 8, imp: [3, 7], title: "ภาคการท่องเที่ยวขยายตัว", desc: "จำนวนนักท่องเที่ยวที่เดินทางเข้า {c} เพิ่มขึ้นอย่างมีนัยสำคัญ รายได้จากภาคการท่องเที่ยวเพิ่มสูงขึ้น" },
  { id: "tech", w: 6, imp: [5, 12], title: "นวัตกรรมเทคโนโลยีครั้งสำคัญ", desc: "ภาคเอกชนชั้นนำของ {c} เปิดตัวนวัตกรรมที่ดึงดูดเงินลงทุนจากต่างประเทศ" },
  { id: "invest", w: 7, imp: [4, 9], title: "เงินลงทุนต่างชาติไหลเข้า", desc: "นักลงทุนต่างชาติเพิ่มสัดส่วนการถือครองสินทรัพย์ใน {c}" },
  { id: "reserve", w: 6, imp: [2, 6], title: "ธนาคารกลางเพิ่มทุนสำรองระหว่างประเทศ", desc: "ธนาคารกลางของ {c} ประกาศเพิ่มทุนสำรองระหว่างประเทศ ส่งผลให้ความเชื่อมั่นของตลาดเพิ่มขึ้น" },
  { id: "disaster", w: 7, imp: [-12, -4], title: "ภัยพิบัติทางธรรมชาติ", desc: "เกิดภัยพิบัติทางธรรมชาติครั้งใหญ่ใน {c} สร้างความเสียหายต่อโครงสร้างพื้นฐานและห่วงโซ่อุปทาน" },
  { id: "inflation", w: 8, imp: [-9, -3], title: "อัตราเงินเฟ้อปรับตัวสูงขึ้น", desc: "ระดับราคาสินค้าใน {c} เพิ่มขึ้นเร็วกว่าที่คาดการณ์ ส่งผลให้อำนาจซื้อของประชาชนลดลง" },
  { id: "scandal", w: 5, imp: [-12, -5], title: "การเปิดเผยการทุจริตในหน่วยงานการเงิน", desc: "มีการเปิดเผยการทุจริตในหน่วยงานด้านการเงินของ {c} ส่งผลให้ความเชื่อมั่นลดลง" },
  { id: "strike", w: 6, imp: [-8, -3], title: "การนัดหยุดงานในวงกว้าง", desc: "แรงงานใน {c} นัดหยุดงานในวงกว้าง ส่งผลให้ภาคการผลิตและการขนส่งหยุดชะงัก" },
  { id: "plague", w: 4, imp: [-11, -5], title: "การแพร่ระบาดของโรคในภูมิภาค", desc: "เกิดการแพร่ระบาดของโรคใน {c} ส่งผลให้การค้าและการเดินทางถูกจำกัด" },
  { id: "panic", w: 5, imp: [-14, -6], title: "เงินทุนไหลออกอย่างรวดเร็ว", desc: "นักลงทุนเร่งจำหน่ายสินทรัพย์ใน {c} ส่งผลให้เงินทุนไหลออกอย่างรวดเร็ว" },
  { id: "cyber", w: 4, imp: [-10, -4], title: "การโจมตีทางไซเบอร์ต่อระบบธนาคาร", desc: "ระบบธนาคารของ {c} ถูกโจมตีทางไซเบอร์ ส่งผลให้การชำระเงินหยุดชะงักชั่วคราว" },
];
// ระดับโลกแบบหลายประเทศ: imp = ค่ากลางของเหตุการณ์ (แต่ละประเทศได้ 60%-140% ของค่านี้ จึงไม่เท่ากันทุกประเทศ)
export const MULTI_EVENTS = [
  { id: "m_pact", w: 8, imp: [3, 9], title: "ข้อตกลงความร่วมมือเศรษฐกิจระหว่างหลายประเทศ", desc: "กลุ่มประเทศลงนามข้อตกลงความร่วมมือทางเศรษฐกิจ ลดอุปสรรคทางการค้าและดึงดูดเงินลงทุนร่วมกัน" },
  { id: "m_corridor", w: 6, imp: [4, 10], title: "โครงการเส้นทางคมนาคมข้ามพรมแดน", desc: "โครงการถนน รถไฟ และท่าเรือเชื่อมหลายประเทศเปิดใช้งาน ช่วยให้การขนส่งสินค้าเติบโต" },
  { id: "m_boom", w: 5, imp: [3, 8], title: "ภาคอุตสาหกรรมของภูมิภาคเติบโตพร้อมกัน", desc: "ความต้องการสินค้าจากภูมิภาคเพิ่มสูงขึ้น ส่งผลดีต่อภาคการผลิตของหลายประเทศ" },
  { id: "m_drought", w: 7, imp: [-9, -3], title: "ภัยแล้งและภัยพิบัติข้ามพรมแดน", desc: "ภัยธรรมชาติขนาดใหญ่กระทบหลายประเทศในภูมิภาคพร้อมกัน ผลผลิตและการขนส่งเสียหาย" },
  { id: "m_plague", w: 5, imp: [-11, -4], title: "โรคระบาดแพร่ข้ามประเทศ", desc: "โรคระบาดแพร่กระจายข้ามพรมแดน หลายประเทศจำกัดการค้าและการเดินทาง" },
  { id: "m_energy", w: 6, imp: [-12, -4], title: "วิกฤตพลังงานในภูมิภาค", desc: "ราคาพลังงานในภูมิภาคพุ่งสูง ต้นทุนการผลิตของหลายประเทศเพิ่มขึ้นอย่างรวดเร็ว" },
  { id: "m_contagion", w: 5, imp: [-14, -5], title: "ความตื่นตระหนกทางการเงินลุกลามข้ามประเทศ", desc: "ความตื่นตระหนกของนักลงทุนลุกลามจากตลาดหนึ่งไปยังอีกหลายตลาด เงินทุนไหลออกพร้อมกัน" },
  { id: "m_tension", w: 5, imp: [-10, -4], title: "ความตึงเครียดทางการทูตในภูมิภาค", desc: "ความขัดแย้งทางการทูตและการปิดพรมแดนบางส่วน ทำให้การค้าระหว่างประเทศชะงัก" },
  { id: "m_refugee", w: 3, imp: [-8, -3], title: "วิกฤตผู้อพยพข้ามพรมแดน", desc: "การอพยพของประชาชนจำนวนมากสร้างแรงกดดันต่องบประมาณและเศรษฐกิจของหลายประเทศ" },
];
// ระดับโลกแบบทุกประเทศ
export const ALL_EVENTS = [
  { id: "a_recovery", w: 7, imp: [3, 8], title: "เศรษฐกิจโลกฟื้นตัวทั่วโลก", desc: "ตัวเลขเศรษฐกิจโลกดีกว่าคาด ความเชื่อมั่นของนักลงทุนทั่วโลกเพิ่มขึ้น" },
  { id: "a_tech", w: 5, imp: [4, 10], title: "การปฏิวัติเทคโนโลยีระดับโลก", desc: "นวัตกรรมใหม่ยกระดับผลิตภาพของเศรษฐกิจทั่วโลก ดึงดูดเงินลงทุนไหลเข้าทุกตลาด" },
  { id: "a_peace", w: 4, imp: [3, 8], title: "ข้อตกลงสันติภาพและความร่วมมือระดับโลก", desc: "ประชาคมโลกบรรลุข้อตกลงลดความขัดแย้ง ลดความเสี่ยงทางภูมิรัฐศาสตร์ทั่วโลก" },
  { id: "a_liquidity", w: 5, imp: [3, 7], title: "สภาพคล่องทางการเงินโลกเพิ่มขึ้น", desc: "ธนาคารกลางหลักทั่วโลกผ่อนคลายนโยบาย สภาพคล่องล้นระบบ เงินทุนไหลสู่ทุกตลาด" },
  { id: "a_recession", w: 7, imp: [-11, -4], title: "เศรษฐกิจโลกถดถอย", desc: "อุปสงค์ทั่วโลกหดตัวลง การค้าและการลงทุนชะลอตัวพร้อมกันทุกภูมิภาค" },
  { id: "a_crisis", w: 5, imp: [-16, -6], title: "วิกฤตการเงินโลก", desc: "ระบบการเงินโลกสั่นคลอน เงินทุนไหลออกจากทุกตลาด ความเชื่อมั่นลดลงอย่างรวดเร็ว" },
  { id: "a_oil", w: 6, imp: [-10, -3], title: "ราคาพลังงานโลกพุ่งสูง", desc: "ราคาน้ำมันและพลังงานทั่วโลกพุ่งสูงอย่างรวดเร็ว ต้นทุนการผลิตและการขนส่งเพิ่มขึ้นทุกประเทศ" },
  { id: "a_pandemic", w: 4, imp: [-13, -5], title: "โรคระบาดใหญ่ทั่วโลก", desc: "โรคระบาดแพร่ไปทั่วโลก การเดินทาง การค้า และการผลิตหยุดชะงักในทุกประเทศ" },
  { id: "a_tradewar", w: 5, imp: [-10, -4], title: "สงครามการค้าระดับโลก", desc: "ประเทศใหญ่ขึ้นภาษีและกีดกันการค้า ห่วงโซ่อุปทานโลกปั่นป่วน" },
  { id: "a_climate", w: 4, imp: [-10, -4], title: "ภัยพิบัติด้านภูมิอากาศระดับโลก", desc: "สภาพอากาศสุดขั้วทั่วโลก ผลผลิตทางการเกษตรและโครงสร้างพื้นฐานเสียหายในทุกภูมิภาค" },
  { id: "a_cyber", w: 3, imp: [-9, -4], title: "การโจมตีทางไซเบอร์ต่อระบบการเงินโลก", desc: "ระบบชำระเงินระหว่างประเทศถูกโจมตี การโอนเงินและการค้าทั่วโลกหยุดชะงักชั่วคราว" },
];
const CATALOG = { state: STATE_EVENTS, multi: MULTI_EVENTS, all: ALL_EVENTS };
const SCOPE_TH = { state: "ระดับรัฐ", multi: "ระดับโลก · หลายประเทศ", all: "ระดับโลก · ทุกประเทศ", wb: "คำแนะนำของธนาคารโลก" };

const pickWeighted = list => { let r = Math.random() * list.reduce((s, e) => s + e.w, 0); return list.find(e => (r -= e.w) < 0) || list[0]; };
const between = ([a, b]) => Math.round((a + Math.random() * (b - a)) * 10) / 10;
const shuffle = a => { const x = [...a]; for (let i = x.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [x[i], x[j]] = [x[j], x[i]]; } return x; };

// ================= เวลาท้องถิ่น (ตาม TZ_NAME) =================
function localNow() {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: TZN, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date()).map(x => [x.type, x.value]));
  const y = +p.year, mo = +p.month, d = +p.day, h = +p.hour, mi = +p.minute;
  const dayIdx = Math.floor(Date.UTC(y, mo - 1, d) / 86400000);
  const offsetMs = Date.UTC(y, mo - 1, d, h, mi) - Math.floor(Date.now() / 60000) * 60000;
  return { dayIdx, hour: h + mi / 60, offsetMs };
}
// ช่วงเวลาของแต่ละระดับ: state = วัน · multi = สัปดาห์ (เริ่มวันจันทร์) · all = 14 วัน
const PERIOD = {
  state: { days: 1, win: [9, 22], gap: 0, def: [1, 3], th: "วันละ" },
  multi: { days: 7, win: [8, 7 * 24 - 4], gap: 18, def: [1, 3], th: "สัปดาห์ละ" },
  all: { days: 14, win: [8, 14 * 24 - 6], gap: 48, def: [1, 3], th: "ทุก 2 สัปดาห์" },
};
function periodStart(scope, dayIdx) {
  const L = PERIOD[scope].days;
  if (L === 1) return dayIdx;
  if (L === 7) return dayIdx - ((dayIdx + 3) % 7);          // จันทร์ = 0 (1970-01-01 เป็นวันพฤหัสบดี)
  return dayIdx - (dayIdx % 14);
}
async function cfgOf(scope) {
  const raw = (await getMeta("ev_cfg:" + scope)) || "", m = raw.match(/^(\d+)-(\d+)$/), d = PERIOD[scope].def;
  const lo = m ? +m[1] : d[0], hi = m ? +m[2] : d[1];
  return { lo: Math.min(lo, hi), hi: Math.max(lo, hi) };
}
// จำนวนครั้งในช่วงเวลา: สุ่มระหว่าง lo-hi โดยค่าน้อยออกบ่อยกว่า (ครั้งน้อยพบบ่อย ครั้งมากพบน้อย)
function rollCount(lo, hi) {
  const ks = []; for (let k = lo; k <= hi; k++) ks.push({ k, w: hi - k + 1 });
  return pickWeighted(ks).k;
}
function makePlan(scope, cfg, from = 0, keep = null) {
  const P = PERIOD[scope], n = rollCount(cfg.lo, cfg.hi), a = Math.max(P.win[0], from), b = P.win[1];
  const kept = keep ? keep.times.filter((_, k) => keep.fired.includes(k)) : [], times = [...kept];
  const want = Math.max(0, n - kept.length);
  for (let tries = 0, added = 0; added < want && a < b && tries < 200; tries++) {
    const t = Math.round((a + Math.random() * (b - a)) * 4) / 4;
    if (times.every(x => Math.abs(x - t) >= P.gap)) { times.push(t); added++; }
  }
  const fresh = times.slice(kept.length).sort((x, y) => x - y), all = [...kept, ...fresh];
  return { n: all.length, times: all, fired: kept.map((_, k) => k) };
}
async function planOf(scope, create = true) {
  const { dayIdx, hour } = localNow(), start = periodStart(scope, dayIdx), key = `ev_plan:${scope}:${start}`;
  let plan = null; try { plan = JSON.parse((await getMeta(key)) || "null"); } catch { plan = null; }
  const elapsed = (dayIdx - start) * 24 + hour;
  if (!plan && create) { plan = makePlan(scope, await cfgOf(scope), elapsed + 0.25); await setMeta(key, JSON.stringify(plan)); }   // สร้างแผนกลางช่วงเวลาจะวางเวลาเฉพาะในอนาคต ไม่ยิงรวดเดียว
  return { plan, key, start, elapsed };
}

// ================= คำเสนอเหตุการณ์ =================
const row = (...b) => new ActionRowBuilder().addComponents(...b);
const btn = (id, label, style) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);

async function offerPayload(ev, c) {
  const pts = (await histPts(c.code, 30)).map(h => h.rate), nr = p8(c.rate * (1 + ev.impact / 100)), scope = ev.scope || "state";
  const e = new EmbedBuilder().setColor(scope === "state" ? COL.gold : COL.blue)
    .setTitle(`${scope === "state" ? "ข้อเสนอเหตุการณ์" : scope === "wb" ? "ข้อเสนอจากธนาคารโลก" : "ข้อเสนอเหตุการณ์ระดับโลก"} · ${c.code}`)
    .setDescription(`## ${ev.title}\n${ev.body}`)
    .addFields(
      { name: "ผลต่ออัตราแลกเปลี่ยนหากยอมรับเหตุการณ์", value: `${dir(ev.impact)} ${sgn(ev.impact)}\n${fmt(c.rate)} USD เป็น ${fmt(nr)} USD (ทยอยปรับเป็นเฟส)`, inline: true },
      { name: "กำหนดตอบรับ", value: `<t:${unix(ev.expires_at)}:R>`, inline: true });
  if (scope !== "state") e.addFields({ name: "ประเภท", value: SCOPE_TH[scope], inline: true });
  e.setImage(lineURL(pts, ev.impact >= 0, 560, 220))
    .setFooter({ text: "การยอมรับสัญญาไม่ถือเป็นการยอมรับเหตุการณ์ หากปฏิเสธหรือไม่ตอบรับภายในกำหนด เหตุการณ์จะไม่มีผลใดๆ" });
  return { embeds: [e], components: [row(btn(`ev:a:${ev.id}`, "ยอมรับเหตุการณ์", ButtonStyle.Success), btn(`ev:d:${ev.id}`, "ปฏิเสธ", ButtonStyle.Danger))] };
}

// สร้างข้อเสนอให้สกุลเงินหนึ่ง: opts = { event (ที่เลือกไว้แล้ว), scope, group_id, impact, body }
export async function createOffer(c, opts = {}) {
  const scope = opts.scope || "state", e = opts.event || pickWeighted(STATE_EVENTS);
  const impact = opts.impact ?? between(e.imp), body = opts.body || e.desc.replace("{c}", c.country);
  await q("insert into awb_events (code,owner_id,type,title,body,impact,expires_at,scope,group_id) values (?,?,?,?,?,?,?,?,?)",
    [c.code, c.owner_id, e.id, e.title, body, impact, sqlTime(Date.now() + OFFER_HOURS * 3600e3), scope, opts.group_id ?? null]);
  const [ev] = await q("select * from awb_events where code=? order by id desc limit 1", [c.code]);
  const payload = await offerPayload(ev, c);
  console.log(`[event] ข้อเสนอ ${scope} ${c.code} "${e.title}" ${sgn(impact)} (id ${ev.id})`);
  if (await dm(c.owner_id, payload)) return "dm";
  try {
    const id = await feed.channelOf("events") || await getMeta("announce");
    if (id) {
      const ch = await ctx.bot.channels.fetch(id);
      await ch.send({ content: `<@${c.owner_id}> ขอแจ้งข้อเสนอเหตุการณ์สำหรับสกุลเงิน ${c.code}`, ...payload, allowedMentions: { users: [c.owner_id] } });
      return "channel";
    }
  } catch (err) { console.error("offer channel:", err.message); }
  return "none";
}

// สกุลเงินที่มีสิทธิ์รับเหตุการณ์: มีเจ้าของ ไม่ล็อก ยังมีมูลค่า เจ้าของยอมรับสัญญาแล้ว ไม่มีข้อเสนอค้าง และเจ้าของไม่ปิดการแจ้งเตือน
async function eligible({ minAgeDays = NEW_CURRENCY_DAYS, cooldownDays = 0 } = {}) {
  const rs = await q(`select c.code,c.name,c.country,c.rate,c.owner_id from currencies c
    where c.owner_id is not null and c.locked=0 and c.rate>0 and coalesce(c.kind,'rp')='rp'
    and c.created_at <= datetime('now','-${Math.floor(minAgeDays)} day')
    and exists (select 1 from contracts k where k.user_id=c.owner_id and k.code=c.code and k.status='accepted')
    and not exists (select 1 from awb_events e where e.code=c.code and e.status='pending')
    ${cooldownDays > 0 ? `and not exists (select 1 from awb_events e where e.code=c.code and e.created_at > datetime('now','-${Math.floor(cooldownDays)} day'))` : ""}`);
  if (!rs.length) return [];
  const off = new Set((await q(`select k from meta where v='0' and k like 'dm:%'`)).map(x => x.k));
  return rs.filter(c => !off.has("dm:" + c.owner_id));
}

// ================= เหตุการณ์ระดับรัฐ =================
export async function fireState() {
  const pool = await eligible({ cooldownDays: STATE_COOLDOWN_DAYS });
  if (!pool.length) return { sent: 0, why: "ไม่มีรัฐที่มีสิทธิ์" };
  const c = pool[Math.floor(Math.random() * pool.length)];
  return { sent: (await createOffer(c)) !== "none" ? 1 : 0, code: c.code };
}

// ================= เหตุการณ์ระดับโลก (หลายประเทศ / ทุกประเทศ) =================
// opts: { eventId, codes (เฉพาะ multi), manual }
export async function fireWorld(scope, opts = {}) {
  const list = CATALOG[scope], e = (opts.eventId && list.find(x => x.id === opts.eventId)) || pickWeighted(list);
  let pool = await eligible();
  if (opts.codes?.length) { const want = new Set(opts.codes); pool = pool.filter(c => want.has(c.code)); }
  if (scope === "multi") {
    if (pool.length < 2) return { sent: 0, why: "ต้องมีสกุลเงินที่มีสิทธิ์อย่างน้อย 2 สกุล" };
    if (!opts.codes?.length) pool = shuffle(pool).slice(0, Math.min(pool.length, 2 + Math.floor(Math.random() * Math.min(5, Math.max(1, Math.ceil(pool.length * 0.4))))));
  } else if (!pool.length) return { sent: 0, why: "ไม่มีสกุลเงินที่มีสิทธิ์" };
  await q("insert into world_events (scope,type,title,body,n_targets) values (?,?,?,?,?)", [scope, e.id, e.title, e.desc, pool.length]);
  const [w] = await q("select id from world_events order by id desc limit 1");
  const sent = [], fail = [];
  const head = new EmbedBuilder().setColor(COL.blue).setTitle(`เหตุการณ์${SCOPE_TH[scope]} · ${e.title}`)
    .setDescription(`${e.desc}\n\n**${scope === "all" ? "ทุกประเทศที่มีสิทธิ์" : "ประเทศที่เกี่ยวข้อง"} (${pool.length})**\n${pool.map(c => `${c.country} (${c.code})`).join(" · ").slice(0, 1500)}\n\nเจ้าของสกุลเงินแต่ละประเทศจะได้รับข้อเสนอ และต้องกดยอมรับเองภายใน ${OFFER_HOURS} ชั่วโมง ผลต่อค่าเงินของแต่ละประเทศไม่เท่ากัน`)
    .setFooter(foot()).setTimestamp();
  await feed.post("events", { embeds: [head] });
  for (const c of pool) {
    const factor = 0.6 + Math.random() * 0.8, base = between(e.imp);
    let impact = Math.round(base * factor * 10) / 10; if (Math.abs(impact) < 0.5) impact = Math.sign(base) * 0.5;
    const how = await createOffer(c, { event: e, scope, group_id: w.id, impact, body: `${e.desc} (ผลกระทบต่อ ${c.country})` }).catch(() => "none");
    (how === "none" ? fail : sent).push(c.code);
    await sleep(500);                                         // เว้นจังหวะ ไม่ชนข้อจำกัดอัตราการส่งข้อความของ Discord
  }
  await q("update world_events set n_targets=? where id=?", [sent.length, w.id]);
  if (!sent.length) await q("update world_events set status='closed', summarized=1 where id=?", [w.id]);
  return { sent: sent.length, fail, id: w.id, title: e.title, targets: pool.length };
}

// ปิดเหตุการณ์ระดับโลกเมื่อทุกข้อเสนอมีผลตอบรับหรือหมดเวลาแล้ว แล้วโพสต์สรุปเป็นข้อความเดียว
async function closeWorld() {
  for (const w of await q("select * from world_events where status='open'")) {
    const [pd] = await q("select count(*) as n from awb_events where group_id=? and status='pending'", [w.id]);
    if (pd.n > 0) continue;
    const rs = await q("select code,status,impact from awb_events where group_id=? order by impact desc", [w.id]);
    const acc = rs.filter(r => r.status === "accepted"), dec = rs.filter(r => r.status === "declined").length, exp = rs.filter(r => r.status === "expired").length;
    const e = new EmbedBuilder().setColor(w.scope === "all" ? COL.gray : COL.blue).setTitle(`สรุปเหตุการณ์${SCOPE_TH[w.scope]} · ${w.title}`)
      .setDescription(`ยอมรับ **${acc.length}** · ปฏิเสธ **${dec}** · หมดเวลา **${exp}** จาก ${rs.length} ประเทศ`);
    if (acc.length) e.addFields({ name: "ประเทศที่ยอมรับ (ค่าเงินกำลังทยอยปรับเป็นเฟส)", value: acc.map(r => `${r.code} ${sgn(r.impact)}`).join(" · ").slice(0, 1000) });
    e.setFooter(foot()).setTimestamp();
    await q("update world_events set status='closed', summarized=1 where id=?", [w.id]);
    await feed.post("events", { embeds: [e] });
  }
}

// ================= ตัวตั้งเวลา: ทำงานทุก 10 นาที =================
export async function tick() {
  try {
    await q("update contracts set status='expired' where status='pending' and expires_at is not null and expires_at < datetime('now')");
    if ((await getMeta("events_on")) === "0") return;
    await q("update awb_events set status='expired', decided_at=datetime('now') where status='pending' and expires_at < datetime('now')");
    for (const ev of await q("select * from awb_events where status='pending' and reminded=0 and expires_at < datetime('now','+8 hour')")) {
      await q("update awb_events set reminded=1 where id=?", [ev.id]);
      await dm(ev.owner_id, { content: `ขอเรียนแจ้งว่าข้อเสนอเหตุการณ์ "${ev.title}" ของสกุลเงิน **${ev.code}** จะสิ้นสุดระยะเวลาตอบรับภายใน 8 ชั่วโมง หากไม่ตอบรับ เหตุการณ์จะไม่มีผลใดๆ` });
    }
    for (const scope of ["state", "multi", "all"]) {
      const { plan, key, elapsed } = await planOf(scope);
      let changed = false;
      for (let k = 0; k < plan.times.length; k++) {
        if (plan.fired.includes(k) || elapsed < plan.times[k]) continue;
        plan.fired.push(k); changed = true;
        await setMeta(key, JSON.stringify(plan));                      // บันทึกก่อนส่ง กันส่งซ้ำเมื่อบอทเริ่มใหม่
        try { const r = scope === "state" ? await fireState() : await fireWorld(scope); console.log(`event ${scope}:`, JSON.stringify(r)); }
        catch (e) { console.error(`event ${scope}:`, e.message); }
      }
      if (changed) await setMeta(key, JSON.stringify(plan));
    }
    await closeWorld();
  } catch (e) { console.error("events.tick:", e.message); }
}

// ================= กดยอมรับ/ปฏิเสธ =================
export async function onButton(i, act, id) {
  await i.deferUpdate();
  const [ev] = await q("select *, (expires_at < datetime('now')) as late from awb_events where id=?", [id]);
  if (!ev) return i.followUp({ content: "ไม่พบเหตุการณ์ที่ระบุ", ...eph() });
  if (i.user.id !== ev.owner_id) return i.followUp({ content: "เหตุการณ์นี้ไม่ใช่ของท่าน", ...eph() });
  if (ev.status !== "pending") return i.followUp({ content: `เหตุการณ์นี้${STATUS[ev.status] || "ได้รับการดำเนินการแล้ว"}`, ...eph() });
  const old = i.message.embeds.map(e => EmbedBuilder.from(e));
  if (ev.late) {
    await q("update awb_events set status='expired', decided_at=datetime('now') where id=?", [id]);
    return i.editReply({ content: "ข้อเสนอนี้สิ้นสุดระยะเวลาตอบรับแล้ว ไม่มีผลต่ออัตราแลกเปลี่ยน", embeds: old, components: [] });
  }
  console.log(`[event] ${i.user.tag || i.user.id} ${act === "a" ? "ยอมรับ" : "ปฏิเสธ"}เหตุการณ์ #${id} ${ev.code} "${ev.title}" ${sgn(ev.impact)}`);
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
  if (!claim.length) return i.followUp({ content: "เหตุการณ์นี้ได้รับการดำเนินการแล้ว", ...eph() });
  let nPh = 0, tgt = null;
  try {
    nPh = await phases.scheduleEvent(ev.id, c.code, ev.impact, ev.title, ev.body);
    const target = p8(c.rate * (1 + ev.impact / 100));
    const ctxText = `[AWB EVENT] สกุลเงิน ${c.code}: ${ev.title} - ${ev.body} (กำลังทยอยปรับ ${sgn(ev.impact)} เป็น ${nPh} เฟส ใช้เป็นบริบท ไม่ต้องปรับซ้ำ)`;
    await q(`insert into events (channel,author,content,analyzed) values ('AWB','AWB EVENT',${sq(ctxText)},0);`);
    await phases.tick();                                              // เฟสแรกมีผลทันที เฟสถัดไปตามเวลา
    tgt = target;
  } catch (e) {
    await q("update awb_events set status='pending', decided_at=null where id=?", [id]).catch(() => {});
    await q("update rate_phases set status='cancelled' where src=? and status in ('pending','applying')", ["e:" + ev.id]).catch(() => {});
    throw e;
  }
  const [now] = await q("select rate from currencies where code=?", [c.code]);
  const pts = (await histPts(c.code, 30)).map(h => h.rate), up = ev.impact >= 0;
  await i.editReply({ content: "", components: [], embeds: [new EmbedBuilder().setColor(up ? COL.up : COL.down)
    .setTitle(`${ev.title} · ${c.code}`)
    .setDescription(`${ev.body}\n\n**อัตราแลกเปลี่ยนปัจจุบัน**\n# ${fmt(now.rate)} USD\nเป้าหมายของเหตุการณ์: ${dir(ev.impact)} ${sgn(ev.impact)} เป็น ${fmt(tgt)} USD\nค่าเงินจะทยอยปรับเป็น **${nPh || 1} เฟส** ห่างกันราว 10 นาที ติดตามสดที่กระดานอัตราแลกเปลี่ยน`)
    .setImage(lineURL(pts, up, 560, 220)).setFooter(foot())] });
  if (!["multi", "all"].includes(ev.scope || "state")) {            // เหตุการณ์ระดับโลกโพสต์เป็นสรุปรวมเมื่อทุกประเทศตอบแล้ว
    await feed.post("events", { embeds: [new EmbedBuilder().setColor(up ? COL.up : COL.down)
      .setTitle(`${ev.scope === "wb" ? "ประกาศจากธนาคารโลก" : "ประกาศเหตุการณ์ระดับรัฐ"} · ${ev.title}`)
      .setDescription(`**${c.name} (${c.code})** · ${c.country}\n${ev.body}\n\nเป้าหมายอัตราแลกเปลี่ยน ${dir(ev.impact)} ${sgn(ev.impact)} เป็น **${fmt(tgt)} USD** (กำลังทยอยปรับ ${nPh || 1} เฟส)`)
      .setImage(lineURL(pts, up, 560, 220)).setFooter(foot()).setTimestamp()] });
  }
}

// ================= คำสั่ง /event =================
const worldChoices = list => list.map(e => ({ name: e.title.slice(0, 100), value: e.id }));
export const command = new SlashCommandBuilder().setName("event").setDescription("ควบคุมระบบเหตุการณ์ (ผู้ดูแลระบบ)").setDefaultMemberPermissions(ADMIN)
  .addSubcommand(s => s.setName("state").setDescription("ส่งข้อเสนอเหตุการณ์ระดับรัฐให้สกุลเงินที่ระบุทันที (หลายสกุลหรือทั้งหมดได้)")
    .addStringOption(multiOpt(true, "สกุลเงินที่จะส่งข้อเสนอ หลายสกุลได้ หรือ ALL")).addBooleanOption(o => o.setName("confirm").setDescription("ยืนยันเมื่อส่งมากกว่า 5 สกุลเงิน")))
  .addSubcommand(s => s.setName("multi").setDescription("สั่งเหตุการณ์ระดับโลกแบบหลายประเทศทันที")
    .addStringOption(multiOpt(false, "ประเทศที่เกี่ยวข้อง (เว้นว่าง = ระบบสุ่ม 2-6 ประเทศ)"))
    .addStringOption(o => o.setName("event").setDescription("เลือกเหตุการณ์ (เว้นว่าง = สุ่ม)").addChoices(...worldChoices(MULTI_EVENTS))))
  .addSubcommand(s => s.setName("all").setDescription("สั่งเหตุการณ์ระดับโลกแบบทุกประเทศทันที")
    .addBooleanOption(o => o.setName("confirm").setDescription("ยืนยันการส่งข้อเสนอให้ทุกประเทศ").setRequired(true))
    .addStringOption(o => o.setName("event").setDescription("เลือกเหตุการณ์ (เว้นว่าง = สุ่ม)").addChoices(...worldChoices(ALL_EVENTS))))
  .addSubcommand(s => s.setName("rate").setDescription("ตั้งความถี่การสุ่มของแต่ละระดับ (จำนวนครั้งต่อช่วงเวลา)")
    .addStringOption(o => o.setName("scope").setDescription("ระดับเหตุการณ์").setRequired(true).addChoices({ name: "state · ระดับรัฐ (ต่อวัน)", value: "state" }, { name: "multi · หลายประเทศ (ต่อสัปดาห์)", value: "multi" }, { name: "all · ทุกประเทศ (ต่อ 2 สัปดาห์)", value: "all" }))
    .addIntegerOption(o => o.setName("min").setDescription("จำนวนครั้งต่ำสุด").setMinValue(0).setMaxValue(10).setRequired(true))
    .addIntegerOption(o => o.setName("max").setDescription("จำนวนครั้งสูงสุด").setMinValue(0).setMaxValue(10).setRequired(true)))
  .addSubcommand(s => s.setName("toggle").setDescription("เปิดหรือปิดการสุ่มเหตุการณ์").addBooleanOption(o => o.setName("on").setDescription("เปิดระบบ").setRequired(true)))
  .addSubcommand(s => s.setName("status").setDescription("แสดงสถานะ แผนการสุ่ม และสถิติของระบบเหตุการณ์"));

export async function handle(i, say) {
  if (i.commandName !== "event") return false;
  const sub = i.options.getSubcommand();
  if (sub === "state") return false;                                  // ให้ multi.js จัดการ (รองรับหลายสกุล/ALL)
  if (sub === "toggle") {
    const on = i.options.getBoolean("on");
    await setMeta("events_on", on ? "1" : "0");
    return say(on ? "เปิดระบบสุ่มเหตุการณ์เรียบร้อยแล้ว" : "ปิดระบบสุ่มเหตุการณ์เรียบร้อยแล้ว (ข้อเสนอที่ส่งไปแล้วยังสามารถตอบรับได้)");
  }
  if (sub === "rate") {
    const scope = i.options.getString("scope"), lo = i.options.getInteger("min"), hi = i.options.getInteger("max");
    if (lo > hi) return say("ค่าต่ำสุดต้องไม่มากกว่าค่าสูงสุด");
    await setMeta("ev_cfg:" + scope, `${lo}-${hi}`);
    const { plan: old, key, elapsed } = await planOf(scope);
    await setMeta(key, JSON.stringify(makePlan(scope, { lo, hi }, elapsed + 0.25, old)));    // เก็บครั้งที่ออกไปแล้ว สุ่มเฉพาะครั้งที่เหลือในอนาคต
    return say(`ตั้งความถี่ของเหตุการณ์${SCOPE_TH[scope]}เป็น ${PERIOD[scope].th} ${lo}-${hi} ครั้ง (สุ่มภายในช่วงนี้ ค่าน้อยออกบ่อยกว่า) มีผลกับแผนของช่วงเวลาปัจจุบันทันที ครั้งที่ออกไปแล้วยังนับรวมอยู่`);
  }
  if (sub === "multi" || sub === "all") {
    if (sub === "all" && !i.options.getBoolean("confirm")) return say("เหตุการณ์ทุกประเทศจะส่งข้อเสนอให้เจ้าของสกุลเงินทุกคน กรุณาระบุ confirm เป็น true เพื่อยืนยัน");
    let codes = null;
    if (sub === "multi" && i.options.getString("code")) {
      const r = await resolveTargets(i.options.getString("code"), { all: ["rp"], allow: ["rp"] });
      if (!r.rows.length) return say(problems(r) || "ไม่พบสกุลเงินที่ระบุ");
      codes = r.rows.map(x => x.code);
    }
    await say("กำลังสร้างเหตุการณ์และส่งข้อเสนอให้เจ้าของสกุลเงิน อาจใช้เวลาสักครู่");
    const r = await fireWorld(sub, { eventId: i.options.getString("event"), codes });
    if (!r.sent) return say(`ไม่สามารถสร้างเหตุการณ์ได้: ${r.why || "ไม่สามารถส่งข้อเสนอให้ผู้ใดได้ (ข้อความส่วนตัวถูกปิดและยังไม่ได้ตั้งช่องเหตุการณ์)"}`);
    return say(`สร้างเหตุการณ์${SCOPE_TH[sub]} **${r.title}** แล้ว · ส่งข้อเสนอสำเร็จ ${r.sent} จาก ${r.targets} ประเทศ${r.fail?.length ? `\nส่งไม่ได้: ${r.fail.join(", ")}` : ""}`);
  }
  // status
  const on = (await getMeta("events_on")) !== "0", evCh = await feed.channelOf("events"), legacy = await getMeta("announce");
  const e = new EmbedBuilder().setColor(on ? COL.up : COL.gray).setTitle("สถานะระบบเหตุการณ์")
    .setDescription(`สถานะระบบ: **${on ? "เปิดใช้งาน" : "ปิดใช้งาน"}**\nช่องเหตุการณ์: ${evCh ? `<#${evCh}>` : legacy ? `<#${legacy}> (ช่องประกาศเดิม)` : "ยังไม่ได้กำหนด (/autochannel set topic:events)"}`);
  const { offsetMs } = localNow();
  for (const scope of ["state", "multi", "all"]) {
    const cfg = await cfgOf(scope), { plan, start, elapsed } = await planOf(scope);
    const lines = plan.times.map((t, k) => `${plan.fired.includes(k) ? "ส่งแล้ว" : "รอ"} · <t:${Math.floor((start * 86400000 + t * 3600000 - offsetMs) / 1000)}:f>`);
    e.addFields({ name: `${SCOPE_TH[scope]} · ${PERIOD[scope].th} ${cfg.lo}-${cfg.hi} ครั้ง`, value: `แผนของช่วงนี้ ${plan.n} ครั้ง${lines.length ? "\n" + lines.join("\n") : ""}`.slice(0, 1000) });
  }
  const st = await q("select scope,status,count(*) as n from awb_events group by scope,status");
  const g = (sc, s) => st.filter(x => (x.scope || "state") === sc && x.status === s).reduce((a, b) => a + b.n, 0);
  e.addFields({ name: "สถิติข้อเสนอทั้งหมด", value: ["state", "multi", "all"].map(sc => `${SCOPE_TH[sc]}: ยอมรับ ${g(sc, "accepted")} · ปฏิเสธ ${g(sc, "declined")} · หมดเวลา ${g(sc, "expired")} · รอ ${g(sc, "pending")}`).join("\n") });
  const A = st.reduce((a, x) => a + (x.status === "accepted" ? x.n : 0), 0), D = st.reduce((a, x) => a + (x.status === "declined" ? x.n : 0), 0), X = st.reduce((a, x) => a + (x.status === "expired" ? x.n : 0), 0);
  e.setImage(statURL(A, D, X)).setFooter(foot());
  return say({ embeds: [e] });
}

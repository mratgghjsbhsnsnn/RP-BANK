// คำสั่งที่รองรับหลายสกุลเงิน / ทุกสกุลเงิน: /rate /event trigger /setrate /events /mycurrency (หลายสกุล)
// ประสิทธิภาพ: ทุกคำสั่งดึงข้อมูลทั้งชุดด้วย SQL เดียว เขียนผลเป็นชุดคำสั่งเดียว (แบ่งทีละ 60) แทนการวนทีละสกุล
import { EmbedBuilder } from "discord.js";
import { q, sq, getMeta, p8, pct, sgn, dir, fmt, COL, foot, unix, ADMIN, sleep, barURL, CONTRACT_VERSION, REGION, hasAdmin } from "../core/lib.js";
import { regionOf } from "./region.js";
import * as economy from "../economy/economy.js";
import { resolveTargets, problems, labelOf } from "../discord/targets.js";

const inList = rows => rows.map(r => sq(r.code)).join(",");
const chunk = async (st, n = 60) => { for (let k = 0; k < st.length; k += n) await q(st.slice(k, k + n).join("\n")); };
const CONFIRM_OVER = 5;

async function movers(rows) {
  if (!rows.length) return [];
  return q(`select c.code,c.name,c.rate,coalesce(c.kind,'rp') as kind,
    (select h.rate from rate_history h where h.code=c.code order by h.id desc limit 1 offset 1) as prev,
    (select h.rate from rate_history h where h.code=c.code and h.created_at<=datetime('now','-7 day') order by h.id desc limit 1) as d7
    from currencies c where c.code in (${inList(rows)})`);
}
const withPct = ms => ms.map(m => ({ ...m, p: m.prev > 0 ? pct(m.rate, m.prev) : m.prev === 0 && m.rate > 0 ? 0 : (m.prev ? -100 : 0), p7: m.d7 > 0 ? pct(m.rate, m.d7) : null }));
const lineOf = m => `${dir(m.p)} **${m.code}** ${m.rate > 0 ? fmt(m.rate) + " USD" : "สูญเสียมูลค่า"} · ${sgn(m.p)}${m.p7 != null ? ` · 7 วัน ${sgn(m.p7)}` : ""}`;
const SORTS = {
  change: (a, b) => Math.abs(b.p) - Math.abs(a.p), code: (a, b) => a.code.localeCompare(b.code), rate: (a, b) => b.rate - a.rate, week: (a, b) => Math.abs(b.p7 ?? 0) - Math.abs(a.p7 ?? 0),
};
const SORT_TH = { change: "การเปลี่ยนแปลงมากสุด", code: "รหัส", rate: "อัตรา", week: "แนวโน้ม 7 วัน" };

function summaryEmbed(title, ms, { sort = "change", limit = 25, note = "" } = {}) {
  const sorted = [...ms].sort(SORTS[sort] || SORTS.change), shown = sorted.slice(0, limit), avg = ms.length ? ms.reduce((a, b) => a + b.p, 0) / ms.length : 0;
  const top = [...sorted].filter(x => x.p).slice(0, 12);
  const e = new EmbedBuilder().setColor(avg >= 0 ? COL.up : COL.down).setTitle(title)
    .setDescription(`${shown.map(lineOf).join("\n").slice(0, 3700)}${ms.length > shown.length ? `\n… และอีก ${ms.length - shown.length} สกุลเงิน (ปรับ limit หรือเลือกสกุลเงินให้แคบลง)` : ""}`)
    .setFooter({ text: `AWB · เฉลี่ย ${sgn(avg)} · เรียงตาม${SORT_TH[sort] || SORT_TH.change}${note ? " · " + note : ""}` }).setTimestamp();
  if (top.length) e.setImage(barURL(top.map(x => x.code), top.map(x => +x.p.toFixed(2))));
  return e;
}

export async function handle(i, say, deps) {
  const n = i.commandName, sub = i.options.getSubcommand(false), uid = i.user.id, isAdmin = hasAdmin(i);

  // ---------- /rate : หลายสกุลหรือทั้งตลาด ----------
  if (n === "rate") {
    const input = i.options.getString("code");
    if (input && input.trim().toUpperCase() === "USD") return false;                    // USD ใช้เส้นทางเดิม
    const r = await resolveTargets(input, { all: ["rp", "union", "real", "gold"], userId: uid, emptyMeansAll: true }), pb = problems(r);
    if (!r.rows.length) return say(pb || "ไม่พบสกุลเงินที่ระบุในระบบ");
    if (r.rows.length === 1 && !r.keyword) return say({ embeds: [await deps.rateEmbed(r.rows[0])], ...(pb ? { content: pb } : {}) });
    const ms = withPct(await movers(r.rows));
    return say({ ...(pb ? { content: pb } : {}), embeds: [summaryEmbed(`อัตราแลกเปลี่ยน · ${labelOf(r, input)}`, ms, { sort: i.options.getString("sort") || "change", limit: i.options.getInteger("limit") || 25 })] });
  }

  // ---------- /events : กรองตามสกุลเงิน/สถานะ ----------
  if (n === "events") {
    const input = i.options.getString("code"), st = i.options.getString("status") || "accepted";
    const r = await resolveTargets(input, { all: ["rp", "union", "real", "gold"], userId: uid, emptyMeansAll: true });
    if (!r.rows.length) return say(problems(r) || "ไม่พบสกุลเงินที่ระบุในระบบ");
    const whole = r.keyword && !input, where = [`status ${st === "all" ? "!= 'zzz'" : "=" + sq(st)}`, whole ? "1=1" : `code in (${inList(r.rows)})`].join(" and ");
    const rs = await q(`select code,title,impact,decided_at,created_at,status,coalesce(scope,'state') as scope from awb_events where ${where} order by id desc limit 12`);
    const TH = { accepted: "ที่ได้รับการยอมรับ", declined: "ที่ถูกปฏิเสธ", expired: "ที่สิ้นสุดระยะเวลา", pending: "ที่รอการตอบรับ", all: "ทั้งหมด" };
    if (!rs.length) return say(`ยังไม่มีเหตุการณ์${TH[st]}${whole ? "" : ` ของ ${labelOf(r, input)}`}`);
    return say({ embeds: [new EmbedBuilder().setColor(COL.blue).setTitle(`เหตุการณ์ล่าสุด${TH[st]}${whole ? "" : ` · ${labelOf(r, input)}`}`)
      .setDescription(rs.map(x => `${x.code} · ${x.title} (${dir(x.impact)} ${sgn(x.impact)})${x.scope === "multi" ? " [หลายประเทศ]" : x.scope === "all" ? " [ทุกประเทศ]" : x.scope === "wb" ? " [ธนาคารโลก]" : ""}${st === "all" ? ` [${x.status}]` : ""} <t:${unix(x.decided_at || x.created_at)}:R>`).join("\n"))
      .setImage(barURL(rs.map(x => x.code), rs.map(x => x.impact))).setFooter(foot()).setTimestamp()] });
  }

  // ---------- /mycurrency : ระบุหลายสกุล หรือ ALL = สรุปทุกสกุลของท่าน (สกุลเดียวใช้เส้นทางเดิม) ----------
  if (n === "mycurrency") {
    const input = i.options.getString("code");
    if (!input) return false;
    const r = await resolveTargets(input, { all: ["rp", "union"], allow: ["rp", "union"], userId: uid });
    const own = r.rows.filter(x => x.owner_id === uid || isAdmin), deny = r.rows.filter(x => !own.includes(x)).map(x => x.code);
    if (own.length <= 1 && !r.keyword && !deny.length && !r.missing.length) return false;   // สกุลเดียวที่ถูกต้อง: ใช้หน้าจอเดิมที่ละเอียดกว่า
    if (!own.length) return say([deny.length ? `ไม่ใช่สกุลเงินของท่าน: ${deny.join(", ")}` : "", problems(r)].filter(Boolean).join(" · ") || "ท่านไม่มีสกุลเงินตามที่ระบุ");
    const ms = withPct(await movers(own)), st = await q(`select code,status,count(*) as n from awb_events where code in (${inList(own)}) group by code,status`);
    const g = (c, s) => st.find(x => x.code === c && x.status === s)?.n || 0;
    const e = summaryEmbed(`สกุลเงินของท่าน (${own.length})`, ms, { sort: "code", limit: 40 });
    e.addFields({ name: "สถิติเหตุการณ์", value: own.map(c => `**${c.code}** ยอมรับ ${g(c.code, "accepted")} · ปฏิเสธ ${g(c.code, "declined")} · หมดเวลา ${g(c.code, "expired")} · รอ ${g(c.code, "pending")}`).join("\n").slice(0, 1000) });
    return say({ embeds: [e], ...(deny.length || r.missing.length ? { content: [deny.length ? `ไม่ใช่สกุลเงินของท่าน: ${deny.join(", ")}` : "", problems(r)].filter(Boolean).join(" · ") } : {}) });
  }

  // ---------- /event state : ส่งข้อเสนอเหตุการณ์ระดับรัฐให้หลายสกุล/ทุกสกุล ----------
  if (n === "event" && (sub === "state" || sub === "trigger")) {
    const input = i.options.getString("code"), r = await resolveTargets(input, { all: ["rp"], allow: ["rp"] }), pb = problems(r);
    if (!r.rows.length) return say(pb || "ไม่พบสกุลเงินที่ระบุ");
    if (r.rows.length > CONFIRM_OVER && !i.options.getBoolean("confirm")) return say(`จะส่งข้อเสนอเหตุการณ์ถึง ${r.rows.length} สกุลเงิน (${r.rows.slice(0, 12).map(x => x.code).join(", ")}${r.rows.length > 12 ? "…" : ""}) กรุณาระบุ confirm เป็น true เพื่อยืนยัน`);
    const info = await q(`select c.code,
      exists(select 1 from contracts k where k.user_id=c.owner_id and k.code=c.code and k.status='accepted' and k.version='${CONTRACT_VERSION}') as signed,
      exists(select 1 from awb_events e where e.code=c.code and e.status='pending') as pend
      from currencies c where c.code in (${inList(r.rows)})`);
    const owners = [...new Set(r.rows.map(x => x.owner_id).filter(Boolean))];
    const off = new Set(owners.length ? (await q(`select k from meta where v='0' and k in (${owners.map(o => sq("dm:" + o)).join(",")})`)).map(x => x.k) : []);
    const inf = new Map(info.map(x => [x.code, x])), skip = {}, sent = { dm: [], channel: [], none: [] };
    const why = (k, c) => (skip[k] ||= []).push(c);
    for (const c of r.rows) {
      const x = inf.get(c.code);
      if (!c.owner_id) { why("ไม่มีเจ้าของ", c.code); continue; }
      if (c.locked || !(c.rate > 0)) { why("ล็อกอัตราหรือสูญเสียมูลค่า", c.code); continue; }
      if (!x?.signed) { why("เจ้าของยังไม่ยอมรับสัญญาฉบับปัจจุบัน", c.code); continue; }
      if (REGION.on && regionOf(c.code) == null) { why("ยังไม่ได้เลือกภูมิภาค", c.code); continue; }
      if ((await economy.economyOn()) && !economy.hasProfile(c.code)) { why("ยังไม่ได้ตั้งค่าข้อมูลเศรษฐกิจประเทศ", c.code); continue; }
      if (x.pend) { why("มีข้อเสนอรอตอบรับอยู่แล้ว", c.code); continue; }
      if (off.has("dm:" + c.owner_id)) { why("เจ้าของปิดการแจ้งเตือน", c.code); continue; }
      sent[await deps.createOffer(c)]?.push(c.code);
      if (r.rows.length > 1) await sleep(400);                                    // เว้นจังหวะเพื่อไม่ชนข้อจำกัดอัตราการส่งข้อความของ Discord
    }
    const total = sent.dm.length + sent.channel.length;
    const lines = [`จัดส่งข้อเสนอเหตุการณ์สำเร็จ **${total}** จาก ${r.rows.length} สกุลเงิน`,
      sent.dm.length ? `ทางข้อความส่วนตัว (${sent.dm.length}): ${sent.dm.join(", ")}` : "", sent.channel.length ? `ในช่องประกาศ (${sent.channel.length}): ${sent.channel.join(", ")}` : "",
      sent.none.length ? `ส่งไม่ได้ (${sent.none.length}): ${sent.none.join(", ")}` : "", ...Object.entries(skip).map(([k, v]) => `ข้าม · ${k} (${v.length}): ${v.join(", ")}`), pb].filter(Boolean);
    return say(lines.join("\n").slice(0, 1900));
  }

  // ---------- /setrate : หลายสกุล/ทุกสกุล ด้วยอัตราโดยตรง (สกุลเดียว) หรือเป็นร้อยละ ----------
  if (n === "setrate") {
    const input = i.options.getString("code"), usd = i.options.getNumber("usd"), p = i.options.getNumber("percent"), lockOpt = i.options.getBoolean("lock"), reason = i.options.getString("reason")?.trim();
    if ((usd == null) === (p == null)) return say("กรุณาระบุอย่างใดอย่างหนึ่ง: usd (อัตราใหม่ต่อ 1 หน่วย) หรือ percent (ปรับเป็นร้อยละ)");
    const r = await resolveTargets(input, { all: ["rp", "union"], allow: ["rp", "union", "real"] }), pb = problems(r);
    if (!r.rows.length) return say(pb || "ไม่พบสกุลเงินที่ระบุในระบบ");
    if (usd != null && r.rows.length > 1) return say("การกำหนดอัตราโดยตรงใช้ได้ทีละสกุลเงิน หากต้องการปรับหลายสกุลพร้อมกัน ให้ใช้ percent");
    if (r.rows.length > CONFIRM_OVER && !i.options.getBoolean("confirm")) return say(`จะปรับ ${r.rows.length} สกุลเงิน (${p >= 0 ? "+" : ""}${p}%) กรุณาระบุ confirm เป็น true เพื่อยืนยัน`);
    const st = [], done = [], skipped = [];
    for (const c of r.rows) {
      const next = usd != null ? usd : p8(Math.min(10000, c.rate * (1 + p / 100)));
      if (usd == null && !(c.rate > 0)) { skipped.push(c.code); continue; }          // สกุลที่สูญเสียมูลค่าแล้วปรับเป็นร้อยละไม่ได้ ต้องใช้ usd
      const lock = lockOpt != null ? (lockOpt ? 1 : 0) : usd != null && r.rows.length === 1 ? 0 : c.locked ? 1 : 0;   // สกุลเดียวใช้พฤติกรรมเดิม (ไม่ระบุ = ปลดล็อก)
      const why = `ผู้ดูแลระบบ${usd != null ? "กำหนดอัตรา" : "ปรับอัตรา " + sgn(p)}${next === 0 ? " (สูญเสียมูลค่าทั้งหมด)" : ""}${reason ? ": " + reason : ""}`;
      st.push(`update currencies set rate=${next}, locked=${lock} where code=${sq(c.code)};`,
        `insert into rate_history (code,rate,forecast,reason,detail) values (${sq(c.code)},${next},${next},${sq(why)},${sq(JSON.stringify({ sev: "admin", factors: [{ src: "system", label: why.slice(0, 80), effect_pct: +pct(next, c.rate).toFixed(2), weight: 1 }] }))});`);
      done.push({ ...c, rate: next, locked: lock, prev: c.rate, p: pct(next, c.rate), p7: null });
    }
    if (!done.length) return say(`ไม่มีสกุลเงินที่ปรับได้${skipped.length ? ` (สูญเสียมูลค่าแล้ว ต้องใช้ usd: ${skipped.join(", ")})` : ""}`);
    await chunk(st);
    await q(`update rate_phases set status='cancelled' where status in ('pending','applying') and code in (${done.map(x => sq(x.code)).join(",")})`).catch(() => {});   // ผู้ดูแลกำหนดค่าตรง: ยกเลิกเฟสที่ค้าง
    if (done.length === 1 && r.rows.length === 1) return say({ embeds: [await deps.rateEmbed(done[0])] });
    return say({ ...(pb || skipped.length ? { content: [pb, skipped.length ? `ข้าม (สูญเสียมูลค่าแล้ว): ${skipped.join(", ")}` : ""].filter(Boolean).join(" · ") } : {}),
      embeds: [summaryEmbed(`ปรับอัตรา ${sgn(p)} · ${labelOf(r, input)}`, done, { limit: 30, note: `ปรับแล้ว ${done.length} สกุล` })] });
  }
  return false;
}

// ระบบทองคำ
//  - ราคาตลาดโลก (USD ต่อทรอยออนซ์) ดึงจากราคาจริง ณ ปัจจุบัน เก็บเป็นสกุลเงินรหัส XAU (kind = 'gold')
//  - ราคาในสกุลเงินอื่นทั้งหมด = ราคาโลก ÷ อัตราแลกเปลี่ยนของสกุลเงินนั้น × (1 + ส่วนต่างท้องถิ่น)
//    ส่วนต่างท้องถิ่น (premium) ระบบสุ่มแบบเดินสุ่มที่ดึงกลับสู่ค่ากลาง โดยนำสถานการณ์โลก (ดัชนีความตึงเครียด)
//    และการเคลื่อนไหวของสกุลเงินนั้นในรอบวิเคราะห์มาประกอบ สกุลเงินจริงและ USD ใช้ราคาแปลงตรง ไม่สุ่ม
import { SlashCommandBuilder, EmbedBuilder } from "discord.js";
import { E, q, sq, getMeta, setMeta, fmt, p8, pct, sgn, dir, COL, foot, lineURL, barURL, clamp, liteMode } from "../core/lib.js";
import { checkAlerts } from "../discord/admin.js";
import { resolveTargets, problems, multiOpt } from "../discord/targets.js";

const OZ_G = 31.1034768, BAHT_G = 15.244;
const GOLD_URL = E.GOLD_API_URL || "https://api.gold-api.com/price/XAU";
const UNITS = { baht: { l: "บาททองคำ", g: BAHT_G, p: 0.965 }, gram: { l: "กรัม", g: 1, p: 1 }, oz: { l: "ทรอยออนซ์", g: OZ_G, p: 1 }, kg: { l: "กิโลกรัม", g: 1000, p: 1 } };
const PURITY = { "9999": { l: "ทองคำบริสุทธิ์ 99.99%", p: 0.9999 }, "965": { l: "ทองรูปพรรณ/ทองแท่งไทย 96.5%", p: 0.965 }, "750": { l: "ทอง 18 กะรัต 75%", p: 0.75 }, "585": { l: "ทอง 14 กะรัต 58.5%", p: 0.585 } };
const KIND_W = { war: 1, sanction: 0.7, crisis: 0.8, disaster: 0.5, finance: 0.6, politics: 0.3, trade: 0.2, policy: 0.1, other: 0.1 };
const SIM_KINDS = "('rp','union')";

const gauss = () => Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());

// ---------- ราคาโลก ----------
const cache = { t: 0, usd: 0, at: null, src: "" };
const pick = j => [j?.price, j?.priceUsd, j?.data?.XAU?.price, j?.items?.[0]?.xauPrice, j?.rates?.XAU, j?.XAU?.price].map(Number).find(x => x > 0);

export async function fetchWorldGold(force = false) {
  if (!force && cache.usd && Date.now() - cache.t < 120000) return { ...cache, stale: false };
  try {
    const r = await fetch(GOLD_URL, { headers: E.GOLD_API_KEY ? { "x-access-token": E.GOLD_API_KEY } : {}, signal: AbortSignal.timeout(10000) });
    const j = await r.json(), price = pick(j);
    if (!(price > 300 && price < 100000)) throw new Error("ราคาที่ได้รับผิดปกติ: " + JSON.stringify(j).slice(0, 120));
    Object.assign(cache, { t: Date.now(), usd: price, at: j.updatedAt || new Date().toISOString(), src: new URL(GOLD_URL).host });
    return { ...cache, stale: false };
  } catch (e) {
    console.error("gold fetch:", e.message);
    if (!cache.usd) { const [c] = await q("select rate from currencies where code='XAU'"); if (c?.rate > 0) { cache.usd = c.rate; cache.src = "ค่าที่บันทึกล่าสุด"; } }
    return { ...cache, stale: true };
  }
}

// ซิงก์ราคาโลกเข้าตาราง currencies (XAU) พร้อมประวัติ เพื่อให้ /rate /convert และเว็บใช้งานได้
export async function syncGold(force = false) {
  const w = await fetchWorldGold(force);
  if (!(w.usd > 0) || w.stale) return w;
  const u = p8(w.usd), [c] = await q("select rate from currencies where code='XAU'");
  const why = `ราคาทองคำตลาดโลก (${w.src})`;
  if (!c) {
    await q("insert or ignore into currencies (code,name,country,rate,locked,kind) values ('XAU','ทองคำ','ตลาดโลก (ต่อทรอยออนซ์)',?,1,'gold')", [u]);
    await q("insert into rate_history (code,rate,forecast,reason) values ('XAU',?,?,?)", [u, u, why]);
  } else if (Math.abs(u / c.rate - 1) > 0.00005) {
    await q([`update currencies set rate=${u} where code='XAU';`, `insert into rate_history (code,rate,forecast,reason) values ('XAU',${u},${u},${sq(why)});`].join("\n"));
  }
  return w;
}

async function ensureState() {
  const miss = await q(`select code from currencies where coalesce(kind,'rp') in ${SIM_KINDS} and code!='USD' and code not in (select code from gold_state)`);
  if (!miss.length) return;
  const vals = miss.map(m => `(${sq(m.code)},${(gauss() * 1.2).toFixed(3)},${(0.7 + Math.random() * 0.8).toFixed(2)},datetime('now'))`).join(",");
  await q(`insert or ignore into gold_state (code,premium,vol,updated_at) values ${vals}`);
}

// ดัชนีความตึงเครียดของโลก 0..1 จากประเด็นในรอบวิเคราะห์ล่าสุด และสัดส่วนสกุลเงินที่อ่อนค่าแรง
export async function stressIndex() {
  const [run] = await q("select id,issues from analysis_runs where status in ('done','partial') order by id desc limit 1");
  let s = 0, frac = 0;
  if (run) {
    let iss = []; try { iss = JSON.parse(run.issues || "[]"); } catch { /* ignore */ }
    for (const x of iss) s += (KIND_W[x.kind] ?? 0.1) * clamp(Number(x.credibility) || 0.5, 0, 1) * clamp(Number(x.relevance) || 0.5, 0, 1);
    const lg = await q("select change_pct from analysis_log where run_id=?", [run.id]);
    if (lg.length) frac = lg.filter(x => x.change_pct <= -5).length / lg.length;
  }
  return +clamp(1 - Math.exp(-s / 3) + 0.5 * frac, 0, 1).toFixed(3);
}

// หนึ่งก้าวของการสุ่มราคาทองท้องถิ่น (key ซ้ำจะไม่ทำซ้ำ จึงรันซ้ำหลังเกิดข้อผิดพลาดได้อย่างปลอดภัย)
export async function goldStep(key, { changes = {}, scale = 1 } = {}) {
  if ((await q("select 1 as x from gold_log where key=? limit 1", [key])).length) return { skipped: true };
  lastStepAt = Date.now();
  const w = await syncGold();
  if (!(w.usd > 0)) throw new Error("ไม่สามารถดึงราคาทองคำตลาดโลกได้");
  await ensureState();
  const cs = await q(`select c.code,c.rate,g.premium,g.vol from currencies c join gold_state g on g.code=c.code where coalesce(c.kind,'rp') in ${SIM_KINDS} and c.code!='USD'`);
  const stress = await stressIndex(), st = [];
  for (const c of cs) {
    const ch = Number(changes[c.code]) || 0;
    let prem = c.premium * 0.85 + gauss() * 0.9 * c.vol * scale + stress * 1.2 * scale + (ch < 0 ? -ch * 0.12 * scale : 0);
    prem = +clamp(prem, -10, 30).toFixed(4);
    const local = c.rate > 0 ? p8(w.usd / c.rate * (1 + prem / 100)) : "null";
    st.push(`insert or ignore into gold_log (key,code,world_usd,premium,local_oz) values (${sq(key)},${sq(c.code)},${w.usd},${prem},${local});`,
      `update gold_state set premium=${prem}, updated_at=datetime('now') where code=${sq(c.code)};`);
  }
  for (let k = 0; k < st.length; k += 60) await q(st.slice(k, k + 60).join("\n"));
  return { n: cs.length, stress, world: w.usd };
}

export async function goldAfterRun(run, changes) {
  try {
    if ((await getMeta("gold_sim")) === "0") return;
    const map = {}; for (const x of changes || []) map[x.code] = pct(x.n, x.o);
    await goldStep("g:" + run.id, { changes: map });
  } catch (e) { console.error("goldAfterRun:", e.message); }
}

let lastStepAt = 0;                                           // ก้าวราคาล่าสุด (หลังรอบวิเคราะห์หรือรายชั่วโมง) กันเขียนซ้ำภายในชั่วโมงเดียวกัน
export async function tickGold() {
  try {
    await syncGold(true);
    const skipStep = liteMode() || Date.now() - lastStepAt < 45 * 60e3;    // โหมดประหยัดโควตา D1 หรือเพิ่งก้าวหลังรอบวิเคราะห์
    if (!skipStep && (await getMeta("gold_sim")) !== "0") await goldStep("h:" + new Date().toISOString().slice(0, 13), { scale: 0.35 });
    await checkAlerts();
  } catch (e) { console.error("tickGold:", e.message); }
}
export const pruneGold = () => q("delete from gold_log where created_at < datetime('now','-45 day')").catch(() => {});

// ---------- การคำนวณราคา ----------
function view(c, st, world) {
  const prem = st ? st.premium : 0;
  if (!(c.rate > 0)) return null;
  const oz = world / c.rate * (1 + prem / 100), spread = 1.2 + Math.abs(prem) * 0.08;   // ร้อยละส่วนต่างซื้อ-ขาย
  return { oz, gram: oz / OZ_G, prem, spread, sell: 1 + spread / 200, buy: 1 - spread / 200 };
}
const stateOf = async code => (await q("select premium,vol from gold_state where code=?", [code]))[0];

async function resolve(code) {
  const [c] = await q("select code,name,country,rate,coalesce(kind,'rp') as kind from currencies where code=?", [code]);
  return c;
}

// ---------- คำสั่ง ----------
const unitOpt = o => o.setName("unit").setDescription("หน่วยน้ำหนัก (ค่าเริ่มต้น บาททองคำ)").addChoices(...Object.entries(UNITS).map(([v, x]) => ({ name: x.l, value: v })));
export const commands = [
  new SlashCommandBuilder().setName("gold").setDescription("ราคาทองคำ ราคาโลกจริงและราคาในสกุลเงินต่าง ๆ")
    .addSubcommand(s => s.setName("price").setDescription("ราคาทองคำในสกุลเงินที่ระบุ")
      .addStringOption(o => o.setName("currency").setDescription("สกุลเงิน หลายสกุลได้ เช่น THB,JPY หรือ ALL (เว้นว่าง = USD)").setAutocomplete(true))
      .addNumberOption(o => o.setName("amount").setDescription("จำนวน (ค่าเริ่มต้น 1)").setMinValue(0.0001).setMaxValue(1e9))
      .addStringOption(unitOpt)
      .addStringOption(o => o.setName("purity").setDescription("ความบริสุทธิ์").addChoices(...Object.entries(PURITY).map(([v, x]) => ({ name: x.l, value: v })))))
    .addSubcommand(s => s.setName("market").setDescription("ภาพรวมตลาดทองคำ ราคาโลก และสกุลเงินที่ทองแพง/ถูกที่สุด"))
    .addSubcommand(s => s.setName("history").setDescription("กราฟราคาทองคำในสกุลเงินที่ระบุ").addStringOption(o => o.setName("currency").setDescription("รหัสสกุลเงิน (เว้นว่าง = USD)").setAutocomplete(true))),
  new SlashCommandBuilder().setName("goldadmin").setDescription("ควบคุมระบบทองคำ (ผู้ดูแลระบบ)").setDefaultMemberPermissions(1n << 3n)
    .addSubcommand(s => s.setName("refresh").setDescription("ดึงราคาโลกใหม่ทันที"))
    .addSubcommand(s => s.setName("setpremium").setDescription("กำหนดส่วนต่างราคาทองท้องถิ่นของสกุลเงิน")
      .addStringOption(multiOpt(true))
      .addNumberOption(o => o.setName("percent").setDescription("ส่วนต่างร้อยละ (−10 ถึง 30)").setRequired(true).setMinValue(-10).setMaxValue(30)))
    .addSubcommand(s => s.setName("reset").setDescription("รีเซ็ตส่วนต่างราคาทองท้องถิ่นเป็น 0 (เว้นว่าง = ทุกสกุลเงิน)").addStringOption(multiOpt(false)))
    .addSubcommand(s => s.setName("toggle").setDescription("เปิดหรือปิดการสุ่มราคาทองท้องถิ่น").addBooleanOption(o => o.setName("on").setDescription("เปิดการสุ่ม").setRequired(true)))
    .addSubcommand(s => s.setName("status").setDescription("สถานะระบบทองคำ")),
];

const chunkQ = async (st, n = 60) => { for (let k = 0; k < st.length; k += n) await q(st.slice(k, k + n).join("\n")); };
const readOpts = i => { const uk = i.options.getString("unit") || "baht"; return { unit: UNITS[uk], pur: PURITY[i.options.getString("purity") || (uk === "baht" ? "965" : "9999")], amt: i.options.getNumber("amount") ?? 1 }; };

// ราคาทองหลายสกุลเงินพร้อมกัน: ดึงข้อมูลทั้งชุดด้วย SQL เดียว
async function multiPrice(i, say, R) {
  const w = await syncGold();
  if (!(w.usd > 0)) return say("ไม่สามารถดึงราคาทองคำตลาดโลกได้ในขณะนี้ กรุณาลองใหม่ภายหลัง");
  await ensureState();
  const sts = new Map((await q(`select code,premium from gold_state where code in (${R.rows.map(r => sq(r.code)).join(",")})`)).map(x => [x.code, x.premium]));
  const { unit, pur, amt } = readOpts(i);
  const rows = R.rows.filter(r => r.rate > 0).map(r => { const sim = ["rp", "union"].includes(r.kind), v = view(r, sim ? { premium: sts.get(r.code) ?? 0 } : null, w.usd); return { r, v, sim, base: amt * unit.g * pur.p * v.gram }; }).sort((a, b) => b.v.prem - a.v.prem);
  const lost = R.rows.filter(r => !(r.rate > 0)).map(r => r.code);
  const e = new EmbedBuilder().setColor(COL.gold).setTitle(`ราคาทองคำ · ${R.rows.length} สกุลเงิน`)
    .setDescription(`**${fmt(amt)} ${unit.l} · ${pur.l}**\nราคาโลก ${fmt(w.usd)} USD ต่อทรอยออนซ์${w.stale ? " (ค่าล่าสุดที่บันทึกไว้)" : ""}\n\n` +
      rows.slice(0, 30).map(x => `**${x.r.code}** ${fmt(x.base * x.v.sell)} ${x.sim ? `· ส่วนต่าง ${sgn(x.v.prem)}` : "· ราคาจริง"}`).join("\n") +
      (rows.length > 30 ? `\n… และอีก ${rows.length - 30} สกุลเงิน` : "") + (lost.length ? `\nสูญเสียมูลค่า: ${lost.join(", ")}` : ""))
    .setFooter({ text: "AWB · เรียงตามส่วนต่างราคาท้องถิ่นจากมากไปน้อย · ราคาขายออก" }).setTimestamp();
  return say({ embeds: [e] });
}

export async function handle(i, say) {
  const n = i.commandName, sub = i.options.getSubcommand(false);
  if (n === "gold") {
    if (sub === "market") {
      const w = await syncGold(), [old] = await q("select rate from rate_history where code='XAU' and created_at <= datetime('now','-1 day') order by id desc limit 1");
      if (!(w.usd > 0)) return say("ไม่สามารถดึงราคาทองคำตลาดโลกได้ในขณะนี้ กรุณาลองใหม่ภายหลัง");
      const rs = await q(`select c.code,c.rate,g.premium from currencies c join gold_state g on g.code=c.code where coalesce(c.kind,'rp') in ${SIM_KINDS} and c.rate>0 and c.code!='USD' order by g.premium desc`);
      const stress = await stressIndex(), d = old ? pct(w.usd, old.rate) : 0;
      const line = x => `${x.code} ${sgn(x.premium)} · ${fmt(w.usd / x.rate * (1 + x.premium / 100) / OZ_G * BAHT_G * 0.965)} ต่อบาททองคำ`;
      const top = [...rs.slice(0, 5), ...rs.slice(-5)].filter((x, k, a) => a.findIndex(y => y.code === x.code) === k);
      const e = new EmbedBuilder().setColor(d >= 0 ? COL.up : COL.down).setTitle("ภาวะตลาดทองคำ AWB")
        .setDescription(`**ราคาทองคำตลาดโลก**\n# ${fmt(w.usd)} USD ต่อทรอยออนซ์\n${dir(d)} ${sgn(d)} ใน 24 ชั่วโมง${w.stale ? "\nหมายเหตุ: ไม่สามารถดึงราคาล่าสุดได้ ใช้ค่าที่บันทึกไว้ล่าสุดแทน" : ""}`)
        .addFields({ name: "ดัชนีความตึงเครียดของโลก", value: `${Math.round(stress * 100)}% (ยิ่งสูง ราคาทองท้องถิ่นยิ่งมีแนวโน้มสูงกว่าราคาโลก)` });
      if (rs.length) {
        e.addFields({ name: "ทองแพงกว่าราคาโลกมากที่สุด", value: rs.slice(0, 5).map(line).join("\n").slice(0, 1000) },
          { name: "ทองถูกกว่า/ใกล้ราคาโลกที่สุด", value: rs.slice(-5).reverse().map(line).join("\n").slice(0, 1000) });
        e.setImage(barURL(top.map(x => x.code), top.map(x => +x.premium.toFixed(2))));
      }
      return say({ embeds: [e.setFooter({ text: `AWB · ราคาโลกอ้างอิง ${w.src || "-"} · ราคาท้องถิ่นเป็นค่าจำลอง` }).setTimestamp()] });
    }
    const input = i.options.getString("currency") || "USD";
    const R = await resolveTargets(input, { all: ["rp", "union", "real"], allow: ["rp", "union", "real", "base"], userId: i.user.id });
    if (!R.rows.length) return say(problems(R) || "ไม่พบสกุลเงินที่ระบุในระบบ");
    if (R.rows.length > 1) return sub === "history" ? say("กราฟราคาทองแสดงได้ทีละสกุลเงิน กรุณาระบุสกุลเงินเดียว") : multiPrice(i, say, R);
    const code = R.rows[0].code;
    const c = code === "USD" ? { code: "USD", name: "ดอลลาร์สหรัฐ", rate: 1, kind: "base" } : await resolve(code);
    if (!c || c.kind === "gold") return say("ไม่พบสกุลเงินที่ระบุในระบบ");
    if (!(c.rate > 0)) return say(`สกุลเงิน ${c.code} สูญเสียมูลค่าทั้งหมด ไม่สามารถคำนวณราคาทองคำได้`);
    const w = await syncGold();
    if (!(w.usd > 0)) return say("ไม่สามารถดึงราคาทองคำตลาดโลกได้ในขณะนี้ กรุณาลองใหม่ภายหลัง");
    await ensureState();
    const sim = ["rp", "union"].includes(c.kind) && c.code !== "USD", st = sim ? await stateOf(c.code) : null, v = view(c, st, w.usd);
    if (sub === "history") {
      const pts = sim ? (await q("select local_oz from gold_log where code=? order by created_at desc, rowid desc limit 40", [c.code])).reverse().map(x => x.local_oz).filter(x => x > 0)
        : (await q("select rate from rate_history where code='XAU' order by id desc limit 40")).reverse().map(x => x.rate / c.rate);
      if (pts.length < 2) pts.push(v.oz, v.oz);
      pts[pts.length - 1] = v.oz;
      const tr = pct(pts.at(-1), pts[0]);
      return say({ embeds: [new EmbedBuilder().setColor(tr >= 0 ? COL.up : COL.down).setTitle(`แนวโน้มราคาทองคำ · ${c.code}`)
        .setDescription(`**ราคาปัจจุบัน**\n# ${fmt(v.oz)} ${c.code} ต่อทรอยออนซ์\n${dir(tr)} ${sgn(tr)} ในช่วงข้อมูลที่แสดง`)
        .setImage(lineURL(pts, tr >= 0)).setFooter(foot()).setTimestamp()] });
    }
    const { unit, pur, amt } = readOpts(i);
    const base = amt * unit.g * pur.p * v.gram;    // ราคากลางของปริมาณทองที่ระบุ
    const pts = sim ? (await q("select local_oz from gold_log where code=? order by created_at desc, rowid desc limit 30", [c.code])).reverse().map(x => x.local_oz).filter(x => x > 0) : [];
    const tr = pts.length > 1 ? pct(v.oz, pts[0]) : 0;
    const e = new EmbedBuilder().setColor(tr >= 0 ? COL.up : COL.down).setTitle(`ราคาทองคำ · ${c.code} (${c.name})`)
      .setDescription(`**${fmt(amt)} ${unit.l} · ${pur.l}**\n# ${fmt(base * v.sell)} ${c.code}\nราคาขายออก (ราคารับซื้อ ${fmt(base * v.buy)} ${c.code})`)
      .addFields(
        { name: "ราคากลางต่อทรอยออนซ์", value: `${fmt(v.oz)} ${c.code}`, inline: true },
        { name: "ส่วนต่างจากราคาโลก", value: sim ? `${sgn(v.prem)} (ค่าจำลอง)` : "ไม่มี (แปลงตามอัตราจริง)", inline: true },
        { name: "ส่วนต่างซื้อ-ขาย", value: `${v.spread.toFixed(2)}%`, inline: true },
        { name: "ราคาทองคำตลาดโลกอ้างอิง", value: `${fmt(w.usd)} USD ต่อทรอยออนซ์${w.stale ? " (ค่าล่าสุดที่บันทึกไว้)" : ""}` });
    if (pts.length > 1) e.setImage(lineURL([...pts.slice(0, -1), v.oz], tr >= 0));
    return say({ embeds: [e.setFooter({ text: "AWB · ราคาโลกเป็นข้อมูลจริง ส่วนต่างท้องถิ่นเป็นค่าจำลองตามสถานการณ์โลก" }).setTimestamp()] });
  }
  if (n === "goldadmin") {
    if (sub === "refresh") {
      const w = await syncGold(true);
      return say(w.usd > 0 && !w.stale ? `ดึงราคาโลกสำเร็จ: ${fmt(w.usd)} USD ต่อทรอยออนซ์ (${w.src})` : "ไม่สามารถดึงราคาโลกได้ กรุณาตรวจสอบ GOLD_API_URL หรือการเชื่อมต่อ");
    }
    if (sub === "setpremium") {
      const p = i.options.getNumber("percent"), R = await resolveTargets(i.options.getString("code"), { all: ["rp", "union"], allow: ["rp", "union"] });
      const rows = R.rows.filter(r => r.code !== "USD");
      if (!rows.length) return say(problems(R) || "กำหนดได้เฉพาะสกุลเงินในโลกโรลเพลย์หรือสกุลเงินรวม");
      await ensureState();
      const w = await fetchWorldGold(), st = [`update gold_state set premium=${p}, updated_at=datetime('now') where code in (${rows.map(r => sq(r.code)).join(",")});`];
      const key = sq(`adm:${Date.now()}`);
      if (w.usd > 0) for (const c of rows) if (c.rate > 0) st.push(`insert or replace into gold_log (key,code,world_usd,premium,local_oz) values (${key},${sq(c.code)},${w.usd},${p},${p8(w.usd / c.rate * (1 + p / 100))});`);
      await chunkQ(st);
      return say(`กำหนดส่วนต่างราคาทองคำเป็น ${sgn(p)} ให้ ${rows.length === 1 ? rows[0].code : rows.length + " สกุลเงิน"} เรียบร้อยแล้ว (ระบบสุ่มจะค่อย ๆ ดึงค่ากลับสู่ภาวะปกติในรอบถัดไป)${problems(R) ? "\n" + problems(R) : ""}`);
    }
    if (sub === "reset") {
      const input = i.options.getString("code");
      if (!input) { await q("update gold_state set premium=0, updated_at=datetime('now')"); return say("รีเซ็ตส่วนต่างราคาทองคำท้องถิ่นของทุกสกุลเงินเป็น 0 เรียบร้อยแล้ว"); }
      const R = await resolveTargets(input, { all: ["rp", "union"], allow: ["rp", "union"] });
      if (!R.rows.length) return say(problems(R) || "ไม่พบสกุลเงินที่ระบุ");
      await q(`update gold_state set premium=0, updated_at=datetime('now') where code in (${R.rows.map(r => sq(r.code)).join(",")})`);
      return say(`รีเซ็ตส่วนต่างราคาทองคำของ ${R.rows.length === 1 ? R.rows[0].code : R.rows.length + " สกุลเงิน"} เป็น 0 เรียบร้อยแล้ว`);
    }
    if (sub === "toggle") {
      const on = i.options.getBoolean("on");
      await setMeta("gold_sim", on ? "1" : "0");
      return say(on ? "เปิดการสุ่มราคาทองคำท้องถิ่นแล้ว" : "ปิดการสุ่มราคาทองคำท้องถิ่นแล้ว (ราคาโลกยังคงอัปเดตตามปกติ)");
    }
    const w = await fetchWorldGold(), [cnt] = await q("select count(*) as n from gold_state"), [lg] = await q("select max(created_at) as t, count(*) as n from gold_log");
    return say({ embeds: [new EmbedBuilder().setColor(COL.gold).setTitle("สถานะระบบทองคำ")
      .setDescription(`ราคาโลก: **${w.usd > 0 ? fmt(w.usd) + " USD" : "ไม่พร้อมใช้งาน"}**${w.stale ? " (ค่าล่าสุดที่บันทึกไว้)" : ""}\nแหล่งข้อมูล: ${GOLD_URL}\nการสุ่มราคาท้องถิ่น: **${(await getMeta("gold_sim")) === "0" ? "ปิด" : "เปิด"}**\nสกุลเงินที่มีสถานะ ${cnt.n} · บันทึกราคา ${lg.n} รายการ · ล่าสุด ${lg.t || "-"}\nดัชนีความตึงเครียด ${Math.round((await stressIndex()) * 100)}%`).setFooter(foot())] });
  }
  return false;
}

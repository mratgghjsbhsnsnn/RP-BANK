// v5.1 เฝ้าระวังฟองสบู่ค่าเงินแบบลับ (bubblewatch)
// หลักการ (เพิ่มทับระบบเดิม ไม่ลบฟีเจอร์เก่า):
//  1) rate > 20 USD/หน่วย → "เรียกสอบลับ": ดึงประวัติเศรษฐกิจย้อนหลัง + ปัจจัยพื้นฐาน มาวิเคราะห์ด้วยเกณฑ์เฉพาะ แล้วปรับค่าเงินขึ้น/ลงสู่มูลค่าที่สะท้อนตลาดจริง (รอบช้าได้ ไม่รีบ)
//  2) rate 40–50 → ช่วงเสี่ยงฟองสบู่ ระบบประเมินเปราะบาง/แข็งแรง และอาจส่งสัญญาณ "ฟองสบู่แตก" แพร่กระจายผลกระทบไปคู่ภูมิภาคและโลก
//  3) rate ≥ 60 → บังคับฟองสบู่แตกทันที (event บังคับ) แพร่พินาศตามแผนภูมิภาค
//  ความลับ: การสอบและคะแนนในขั้น 1 ส่งเฉพาะ DM เจ้าของประเทศ/ผู้ดูแล ไม่ลงฟีดสาธารณะ ส่วนการแตกเป็นเหตุการณ์สาธารณะตามระบบเหตุการณ์เดิม
import { SlashCommandBuilder, EmbedBuilder } from "discord.js";
import { q, dm, COL, foot, fmt, sgn, getMeta, setMeta, sleep, clamp } from "./lib.js";
import { RULES } from "./rules.js";
import * as economy from "./economy.js";
import * as feed from "./feed.js";
import * as region from "./region.js";

const B = RULES.bubblewatch;
const usd = n => `$${fmt(n)}`;
const between = (a, b) => a + Math.random() * (b - a);

// ================= เกณฑ์เฉพาะวิเคราะห์ย้อนหลัง (ไม่ใช้ราคาเดียวตัดสิน) =================
function assess(code, c, e, history, debtTotal = 0) {
  const reasons = [];
  let score = 50;
  const gdp = Number(e?.gdp) || 0;
  const debt = Number(debtTotal) || 0;
  const reserves = Number(e?.reserves) || 0;
  const growth = Number(e?.growth);
  const infl = Number(e?.infl);
  const stab = Number(e?.stab);
  const tradeBal = Number(e?.trade_bal) || 0;

  if (Number.isFinite(growth)) {
    if (growth >= 3) { score += 8; reasons.push(`เติบโต ${growth.toFixed(1)}% รองรับมูลค่า (+8)`); }
    else if (growth < 0) { score -= 14; reasons.push(`หดตัว ${growth.toFixed(1)}% ขณะค่าเงินสูง (-14)`); }
    else { score -= 3; reasons.push(`เติบโตอ่อน ${growth.toFixed(1)}% (-3)`); }
  }
  if (Number.isFinite(infl)) {
    if (infl >= 8) { score -= 16; reasons.push(`เงินเฟ้อ ${infl.toFixed(1)}% สูง กดความเชื่อมั่น (-16)`); }
    else if (infl >= 5) { score -= 8; reasons.push(`เงินเฟ้อ ${infl.toFixed(1)}% ค่อนสูง (-8)`); }
    else if (infl <= 2 && (growth || 0) > 0) { score += 4; reasons.push(`เงินเฟ้อยู่กรอบ ${infl.toFixed(1)}% (+4)`); }
  }
  if (Number.isFinite(stab)) {
    if (stab >= 60) { score += 6; reasons.push(`เสถียรภาพ ${stab.toFixed(0)}/100 (+6)`); }
    else if (stab < 45) { score -= 12; reasons.push(`เสถียรภาพต่ำ ${stab.toFixed(0)}/100 (-12)`); }
  }
  if (gdp > 0) {
    const debtPct = debt / gdp * 100, resPct = reserves / gdp * 100;
    if (debtPct >= 80) { score -= 10; reasons.push(`หนี้/GDP ${debtPct.toFixed(0)}% สูง (-10)`); }
    else if (debtPct >= 50) { score -= 5; reasons.push(`หนี้/GDP ${debtPct.toFixed(0)}% ค่อนสูง (-5)`); }
    if (resPct < 5) { score -= 10; reasons.push(`ทุนสำรอง/GDP ${resPct.toFixed(1)}% บาง (-10)`); }
    else if (resPct < 12) { score -= 4; reasons.push(`ทุนสำรอง/GDP ${resPct.toFixed(1)}% พอใช้แต่ไม่มาก (-4)`); }
  }
  if (tradeBal < 0) { score -= 6; reasons.push(`ดุลการค้าติดลบ ${sgn(tradeBal)} USD (-6)`); }

  // ประวัติย้อนหลัง: แนวโน้มเติบโตสะสมและความผันผวน
  const rows = history.slice(0, B.historyDays);
  if (rows.length >= 3) {
    const gAvg = rows.reduce((a, r) => a + (Number(r.growth) || 0), 0) / rows.length;
    const inflAvg = rows.reduce((a, r) => a + (Number(r.infl) || 0), 0) / rows.length;
    const stabAvg = rows.reduce((a, r) => a + (Number(r.stab) || 0), 0) / rows.length;
    if (gAvg >= 2 && inflAvg < 6) { score += 8; reasons.push(`ประวัติ ${rows.length} ช่วง: โตเฉลี่ย ${gAvg.toFixed(1)}% เงินเฟ้อคุมได้ (+8)`); }
    else if (gAvg < 0 || inflAvg >= 10) { score -= 8; reasons.push(`ประวัติ ${rows.length} ช่วง: โตเฉลี่ย ${gAvg.toFixed(1)}% เงินเฟ้อเฉลี่ย ${inflAvg.toFixed(1)}% (-8)`); }
    if (stabAvg < 45) score -= 6;
  } else {
    reasons.push("ประวัติย้อนหลังน้อย ใช้น้ำหนักปัจจุบันเป็นหลัก (ลดความมั่นใจ)");
    score -= 6;
  }
  // เทียบฐานเริ่มต้น: แข็งเกินฐานมากเท่าไร
  const base = Number(c.initial_rate) || Number(c.rate) || 0;
  const ratio = base > 0 ? Number(c.rate) / base : 1;
  if (ratio >= 1.5) { score -= 12; reasons.push(`ราคาแกว่งถึง ${ratio.toFixed(2)} เท่าของฐานเริ่มต้น สะท้อนฟองสบู่ (-12)`); }
  else if (ratio >= 1.25) { score -= 6; reasons.push(`ราคา ${ratio.toFixed(2)} เท่าฐานเริ่มต้น ค่อนสูงผิดปกติ (-6)`); }

  score = clamp(Math.round(score), 0, 100);
  return { score, reasons, ratio, gdp, debt, reserves };
}

const watchRow = async code => (await q("select * from bubble_watch where code=?", [String(code).toUpperCase()]))[0] || null;

async function upsertWatch(payload) {
  const { code, reviewCount, lastScore, lastAction, latestRate, evidence, pop = false } = payload;
  await q(`insert into bubble_watch (code,last_review_at,review_count,last_score,last_action,last_pop_at,pop_count,latest_rate,evidence,updated_at)
    values (?,datetime('now'),?,?,?,null,?,?,?,datetime('now'))
    on conflict(code) do update set
      last_review_at=datetime('now'), review_count=excluded.review_count, last_score=excluded.last_score,
      last_action=excluded.last_action,
      last_pop_at=case when excluded.pop_count>0 then datetime('now') else bubble_watch.last_pop_at end,
      pop_count=bubble_watch.pop_count + excluded.pop_count,
      latest_rate=excluded.latest_rate, evidence=excluded.evidence, updated_at=datetime('now')`,
    [code, reviewCount, lastScore, lastAction, pop ? 1 : 0, latestRate, evidence || ""]);
}

// ================= การเรียกสอบลับ (ระดับ >20) =================
export async function secretReview(code, { manual = false } = {}) {
  const c = (await q("select * from currencies where code=? and coalesce(kind,'rp')='rp'", [code.toUpperCase()]))[0];
  if (!c) return { ok: false, why: "ไม่พบสกุลเงิน" };
  const row = await watchRow(code);
  const cooling = row?.last_review_at && !manual;
  if (cooling) {
    const since = Date.now() - new Date(row.last_review_at + "Z").getTime();
    if (since < B.reviewCooldownH * 3600e3) return { ok: false, why: "อยู่ในช่วงพักสอบลับ", code };
  }
  const e = await economy.loadEco(code);
  const debts = await economy.loadDebts(code);
  const history = await q("select day,gdp,growth,infl,stab,reserves from econ_history where code=? order by day desc limit ?", [code, B.historyDays]);
  const { score, reasons, ratio } = assess(code, c, e, history, economy.debtSum(debts));

  let action = "hold", pct = 0, newRate = Number(c.rate);
  const trimNeeded = score < B.fairLo || ratio >= 1.5;
  const liftAllowed = score > B.fairHi && ratio < 1.15;
  if (trimNeeded) {
    pct = clamp(Math.max(1, (1.5 - ratio) * 6 + (B.fairLo - score) * 0.18), 1, B.reviewAdjPct);
    newRate = Number(c.rate) * (1 - pct / 100);
    action = "trim";
  } else if (liftAllowed) {
    pct = clamp((score - B.fairHi) * 0.10, 0.5, 3);
    newRate = Number(c.rate) * (1 + pct / 100);
    action = "lift";
  }
  if (Number(c.locked) === 0 && pct > 0) {
    await q("update currencies set rate=? where code=? and locked=0", [+newRate.toFixed(8), code]);
  } else if (pct > 0) {
    action = "hold"; reasons.push("สกุลเงินถูกล็อก ระงับการปรับอัตโนมัติ"); pct = 0;
  }
  await q("insert into econ_log (code,kind,amount,detail) values (?,?,?,?)",
    [code, "bubble_review", score, `สอบลับ score=${score} action=${action} pct=${pct.toFixed(2)}% ratio=${ratio.toFixed(2)} :: ${reasons.join(" | ").slice(0, 900)}`]);
  await upsertWatch({
    code, reviewCount: (row?.review_count || 0) + 1, lastScore: score, lastAction: action,
    latestRate: newRate, evidence: JSON.stringify({ score, reasons, ratio, action, pct, history: history.length }),
  });
  if (c.owner_id) {
    const ebd = new EmbedBuilder().setColor(action === "trim" ? COL.warn || COL.gold : COL.blue)
      .setTitle(`🔒 การเรียกสอบลับสกุลเงิน ${code} (AI ตรวจย้อนหลังอัตโนมัติ)`)
      .setDescription(`ระดับราคาปัจจุบัน ${usd(Number(c.rate))}/หน่วย · ฐานเริ่มต้น ${ratio.toFixed(2)} เท่า · คะแนนความสมเหตุสมผล **${score}/100**\nผล: **${{ hold: "คงระดับไว้รอรอบถัดไป", trim: `ปรับลดตามเกณฑ์ −${pct.toFixed(2)}% → ${usd(newRate)}`, lift: `ปรับเพิ่มตามปัจจัยรองรับ +${pct.toFixed(2)}% → ${usd(newRate)}` }[action]}**`)
      .addFields({ name: "เกณฑ์เฉพาะที่ใช้วิเคราะห์", value: reasons.join("\n").slice(0, 1500) || "ไม่มีข้อมูลเพียงพอ" })
      .setFooter({ text: "รายงานลับภายในผู้ถือสกุลเงิน · ไม่ประกาศลงช่องสาธารณะ · รอบถัดไปหลังผ่านเกณฑ์เวลาที่กำหนด" }).setTimestamp();
    await dm(c.owner_id, { embeds: [ebd] }, true).catch(() => {});
  }
  return { ok: true, code, score, action, pct, ratio, newRate, reasons };
}

// ================= ฟองสบู่แตก (40–50 อาจแตก · ≥60 บังคับแตก) แพร่กระจายโลก =================
export async function burst(code, forced = false) {
  const c = (await q("select * from currencies where code=? and coalesce(kind,'rp')='rp'", [code.toUpperCase()]))[0];
  if (!c) return { ok: false, why: "ไม่พบสกุลเงิน" };
  const e = await economy.loadEco(code);
  const debts = await economy.loadDebts(code);
  const row = await watchRow(code);
  const history = await q("select day,gdp,growth,infl,stab,reserves from econ_history where code=? order by day desc limit ?", [code, B.historyDays]);
  const { score, reasons, ratio } = assess(code, c, e, history, economy.debtSum(debts));
  const shrink = between(forced ? B.forcedShrinkLo : B.popShrinkLo, forced ? B.forcedShrinkHi : B.popShrinkHi);
  const oldRate = Number(c.rate) || 0;
  const newRate = Math.max(oldRate * (1 - shrink), oldRate * 0.2);
  if (Number(c.locked) === 0) await q("update currencies set rate=? where code=? and locked=0", [+newRate.toFixed(8), code]);
  if (e) {
    await q("update economies set reserves=max(0,coalesce(reserves,0)*0.82),cash=coalesce(cash,0)*0.90 where code=?", [code]);
    await economy.shock(code, forced ? -5.2 : -3.4, "bubble_burst");
  }
  const impactPct = -Math.round(shrink * 1000) / 10;
  await q("insert into currency_bubble_events (code,trigger_type,risk_score,confidence,impact_pct,evidence,status) values (?,?,?,?,?,?,'sent')",
    [code, forced ? "forced" : "natural", score, forced ? 0.95 : clamp(score / 100, 0.4, 0.9), impactPct,
      JSON.stringify({ forced, ratio, reasons, oldRate, newRate })]);
  await upsertWatch({
    code, reviewCount: (row?.review_count || 0) + 1, lastScore: score,
    lastAction: forced ? "burst_forced" : "burst_natural", latestRate: newRate, pop: true,
    evidence: JSON.stringify({ oldRate, newRate, shrink, forced, reasons }),
  });

  // แพร่กระจาย: คู่ภูมิภาค (ถ้าไม่มีภูมิภาคใช้สกุลอื่นแบบสุ่มไม่เกินเพดาน)
  let peers = region.peersOf(code);
  if (!peers.length) {
    peers = (await q("select code,owner_id,rate from currencies where coalesce(kind,'rp')='rp' and code!=? and locked=0 order by random() limit ?", [code, B.maxPeers])).map(x => x.code);
  } else peers = peers.slice(0, B.maxPeers);
  const touched = [];
  for (const pc of peers) {
    const pr = (await q("select code,owner_id,rate,locked from currencies where code=?", [pc]))[0];
    if (!pr) continue;
    const shock = between(B.peerShockLo, B.peerShockHi);
    await economy.shock(pc, shock, "bubble_contagion");
    if (Number(pr.locked) === 0) {
      const cut = between(0.01, B.peerRateCut);
      await q("update currencies set rate=? where code=? and locked=0", [+(Number(pr.rate) * (1 - cut)).toFixed(8), pc]);
    }
    await q("insert into econ_log (code,kind,amount,detail) values (?,?,?,?)", [pc, "bubble_contagion", shock, `ผลกระทบแพร่กระจายจากฟองสบู่แตกของ ${code}`]);
    if (pr.owner_id) await dm(pr.owner_id, { content: `🌊 ผลกระทบการค้า–การเงินจากฟองสบู่แตกของสกุลเงิน **${code}** ส่งถึง **${pc}** แล้ว: ค่าเงินและความเชื่อมั่นปรับตัวลงชั่วคราว (ติดตามได้ใน /economy overview)` }, true).catch(() => {});
    touched.push(pc);
    await sleep(250);
  }

  // บันทึกเหตุการณ์โลกและประกาศช่อง events (ระบบเหตุการณ์เดิม)
  const title = forced ? `🚨 ฟองสบู่ค่าเงินบังคับแตก: ${code} (ระดับวิกฤต ≥${B.forcedAt})` : `💥 ฟองสบู่ค่าเงินแตก: ${code} (ระดับสูงเกินปัจจัยรองรับ)`;
  const body = `${code} ปรับฐานจาก ${usd(oldRate)} เหลือ ${usd(newRate)} (−${(shrink * 100).toFixed(1)}%) หลังคะแนนความสมเหตุสมผลอยู่ที่ ${score}/100 และสัดส่วน ${ratio.toFixed(2)} เท่าฐานเริ่มต้น ผลกระทบแพร่สู่ ${touched.length} สกุลเงินคู่เส้นทางการค้า`;
  await q("insert into world_events (scope,type,title,body,n_targets,origin_code,cause,status) values (?,?,?,?,?,?,?,'open')",
    [forced ? "all" : "multi", "bubble_burst", title, body, touched.length + 1, code, reasons.slice(0, 3).join(" · ").slice(0, 400) || "ระดับราคาสูงเกินปัจจัยพื้นฐาน"]);
  const feedE = new EmbedBuilder().setColor(COL.red || COL.gold).setTitle(title)
    .setDescription(`${body}\n\n**สาเหตุเชิงระบบ:**\n${reasons.slice(0, 5).map(r => `• ${r}`).join("\n").slice(0, 1200)}`)
    .addFields({ name: "สกุลเงินที่ได้รับผลกระทบรองลงมา", value: touched.length ? touched.map(t => `• ${t}`).join("\n") : "ไม่มีคู่เส้นทางในรอบนี้", inline: true })
    .setFooter({ text: "ระบบปรับฐานตามรอบตลาดอัตโนมัติ · ติดตามสถานะด้วย /economy overview และ /economy treasury" }).setTimestamp();
  await feed.post("events", { embeds: [feedE] }).catch(() => {});
  if (c.owner_id) {
    await dm(c.owner_id, { embeds: [new EmbedBuilder().setColor(COL.red || COL.gold).setTitle(`ฟองสบู่แตกของ ${code}`)
      .setDescription(`${body}\nคะแนนสอบลับก่อนแตก ${score}/100 · สาเหตุ: ${reasons.slice(0, 4).join(" | ").slice(0, 800)}`).setFooter(foot()).setTimestamp()] }, true).catch(() => {});
  }
  console.log(`[bubblewatch] ${forced ? "FORCED" : "natural"} burst ${code} ${oldRate}→${newRate.toFixed(4)} score=${score} peers=${touched.length}`);
  return { ok: true, code, score, forced, oldRate, newRate, peers: touched };
}

// ================= รอบอัตโนมัติ =================
export async function tick() {
  try {
    const rows = await q("select code,owner_id,rate,locked,initial_rate from currencies where coalesce(kind,'rp')='rp' and rate>0 and code!='USD' order by rate desc");
    for (const c of rows) {
      const rate = Number(c.rate) || 0;
      if (rate >= B.forcedAt) { await burst(c.code, true); await sleep(600); continue; }
      if (rate >= B.reviewAt) {
        const r = await secretReview(c.code);
        if (r.ok) await sleep(400);
      }
      if (rate >= B.cautionLo && rate <= B.cautionHi && (await getMeta("events_on")) !== "0") {
        const row = await watchRow(c.code);
        const recentPop = row?.last_pop_at && Date.now() - new Date(row.last_pop_at + "Z").getTime() < 24 * 3600e3;
        if (!recentPop) {
          const frag = clamp((100 - (row?.last_score ?? 50)) / 60, 0.2, 1);
          const chance = B.cautionBaseChance * frag * (rate >= B.cautionHi ? 1.8 : 1);
          if (Math.random() < chance) { await burst(c.code, false); await sleep(600); }
        }
      }
    }
  } catch (e) { console.error("bubblewatch.tick:", e.message); }
}

// ================= คำสั่งผู้ดูแลระบบ (แอดมินเท่านั้นตาม ADMIN_CMDS) =================
export const commands = [
  new SlashCommandBuilder().setName("bubblecheck").setDescription("ตรวจสอบฟองสบู่ค่าเงินแบบลับ (ผู้ดูแลระบบ)")
    .addSubcommand(s => s.setName("review").setDescription("เรียกสอบลับสกุลเงินที่เลือกทันที (ไม่ระบุ = ทุกสกุลที่ถึงเกณฑ์)")
      .addStringOption(o => o.setName("code").setDescription("รหัสสกุลเงิน เช่น THB")))
    .addSubcommand(s => s.setName("pop").setDescription("บังคับฟองสบู่แตกของสกุลเงิน (ระดับวิกฤต)")
      .addStringOption(o => o.setName("code").setDescription("รหัสสกุลเงิน").setRequired(true)))
    .addSubcommand(s => s.setName("list").setDescription("ดูสถานะเฝ้าระวังลับทุกสกุลเงิน")),
];

export async function handle(i, say) {
  if (i.commandName !== "bubblecheck") return false;
  const sub = i.options.getSubcommand();
  if (sub === "review") {
    const code = i.options.getString("code");
    if (code) {
      const r = await secretReview(code, { manual: true });
      if (!r.ok) return say(r.why);
      return say({ embeds: [new EmbedBuilder().setColor(COL.blue).setTitle(`ผลสอบลับ ${r.code}`)
        .setDescription(`คะแนน **${r.score}/100** · สัดส่วน ${r.ratio.toFixed(2)} เท่าฐาน · ผล: **${r.action}**${r.pct ? ` (${r.pct.toFixed(2)}%)` : ""} → ราคาใหม่ ${usd(r.newRate)}`)
        .addFields({ name: "เกณฑ์", value: r.reasons.join("\n").slice(0, 1800) }).setFooter(foot()).setTimestamp()] });
    }
    const targets = await q("select code from currencies where coalesce(kind,'rp')='rp' and rate>=? and code!='USD'", [B.reviewAt]);
    const out = [];
    for (const t of targets) { const r = await secretReview(t.code, { manual: true }); if (r.ok) out.push(`${r.code} score=${r.score} ${r.action}`); await sleep(300); }
    return say(`เรียกสอบลับทั้งหมด ${targets.length} สกุลแล้ว:\n${out.join("\n") || "ไม่มีสกุลที่ถึงเกณฑ์"}`);
  }
  if (sub === "pop") {
    const code = i.options.getString("code").toUpperCase();
    const r = await burst(code, true);
    if (!r.ok) return say(r.why);
    return say({ embeds: [new EmbedBuilder().setColor(COL.red || COL.gold).setTitle(`บังคับฟองสบู่แตก: ${r.code}`)
      .setDescription(`${usd(r.oldRate)} → ${usd(r.newRate)} · คะแนนสอบ ${r.score}/100 · แพร่กระจาย ${r.peers.length} สกุล`).setFooter(foot()).setTimestamp()] });
  }
  // list
  const rowsW = await q("select w.*, c.rate, c.owner_id from bubble_watch w left join currencies c on c.code=w.code order by latest_rate desc limit 30");
  if (!rowsW.length) return say("ยังไม่มีสกุลที่เข้าสังเกตการณ์ (เริ่มอัตโนมัติเมื่อ rate ≥20)");
  const e = new EmbedBuilder().setColor(COL.blue).setTitle("สถานะเฝ้าระวังฟองสบู่ (ลับภายในแอดมิน)")
    .setDescription(rowsW.map(r => `**${r.code}** rate=${usd(r.latest_rate || 0)} · score=${r.last_score} · ${r.last_action || "-"} · สอบ ${r.review_count || 0} ครั้ง · แตก ${r.pop_count || 0}`).join("\n").slice(0, 3500))
    .setFooter({ text: `เกณฑ์: สอบลับ ≥${B.reviewAt} · เสี่ยงแตก ${B.cautionLo}–${B.cautionHi} · บังคับแตก ≥${B.forcedAt}` }).setTimestamp();
  return say({ embeds: [e] });
}

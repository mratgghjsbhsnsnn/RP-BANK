// โจมตีค่าเงิน (แบบพนัน): เจ้าของสกุลเงินใช้เศรษฐกิจของตนเองเป็นเดิมพันเพื่อลองโจมตีค่าเงินประเทศอื่น
//  - วางเดิมพัน 3 ระดับ: เล็ก 2% · กลาง 4% · ใหญ่ 8% ของมูลค่าสกุลเงินตนเอง (เสียทันทีและเสียฟรีไม่ว่าผลเป็นอย่างไร)
//  - โอกาสสำเร็จราว 15-25% กับเป้าหมายที่ขยับต่อเนื่อง และ 30-50% กับเป้าหมายที่นิ่งเฉยหรืออ่อนแอ (ต่ำสุด 12% สูงสุด 50%) ขึ้นกับความเปราะบางของเป้าหมาย (อิงแบบจำลองการโจมตีค่าเงิน: ประเทศที่นิ่งเฉย/อ่อนแอถูกโจมตีสำเร็จง่ายกว่า)
//    และเดิมพันที่วาง ต่ำแต่ไม่หลอกลวง: แพ้ติดกันจะมี "โบนัสโชคร้าย" +3% ต่อครั้ง (สูงสุด +9%) รีเซ็ตเมื่อชนะ และเปิดสถิติจริงให้ดูได้ที่ /attack stats
//  - สำเร็จ: สุ่มความแรง 0.9 ถึง 2.9 เท่าของเดิมพัน (มีเพดานตามระดับ) ค่าเงินเป้าหมายลดลงทยอยเป็นเฟส · ไม่สำเร็จ: เสียเดิมพันฟรี
//  - ค่าคาดหวังความเสียหายต่อเป้าหมายน้อยกว่าเดิมพันที่ผู้โจมตีเสียเสมอ (เหมือนการพนัน) จึงไม่ใช่เครื่องมือเอาเปรียบ
//  ป้องกันการใช้ในทางที่ผิด: พักผู้โจมตี 12 ชม./สูงสุด 3 ครั้งต่อวัน · เป้าหมายถูกโจมตีไม่เกิน 3 ครั้งต่อวัน เสียหายสะสมไม่เกิน 30% ต่อวัน
//  และคุ้มครอง 12 ชม.หลังถูกโจมตีสำเร็จ · โจมตีคู่ความร่วมมือ/ประเทศในสหภาพเดียวกันไม่ได้ · ผู้เกี่ยวข้องกับการโจมตีเทรดสกุลเงินของกันและกันไม่ได้ 7 วัน
import { SlashCommandBuilder, EmbedBuilder } from "discord.js";
import { q, getMeta, setMeta, dm, COL, foot, fmt, sgn, dir, unix, clamp, ADMIN } from "./lib.js";
import * as phases from "./phases.js";
import * as feed from "./feed.js";

const num = (k, d) => (Number(process.env[k]) > 0 ? Number(process.env[k]) : d);
const CFG = { COOLDOWN_H: num("ATTACK_COOLDOWN_H", 12), MAX_DAY: num("ATTACK_MAX_PER_DAY", 3), TARGET_MAX_DAY: num("ATTACK_TARGET_MAX_DAY", 3), TARGET_CAP: num("ATTACK_TARGET_CAP_PCT", 30), PROTECT_H: num("ATTACK_PROTECT_H", 12) };
const TIERS = { small: { th: "เล็ก", stake: 2, bonus: 0, cap: 6 }, medium: { th: "กลาง", stake: 4, bonus: 0.02, cap: 12 }, large: { th: "ใหญ่", stake: 8, bonus: 0.04, cap: 22 } };
const MULT_LO = 0.9, MULT_SPAN = 2.0;                                  // ความแรงเมื่อสำเร็จ = เดิมพัน × (0.9 ถึง 2.9)
const PITY_STEP = 0.03, PITY_MAX = 0.09;                               // โบนัสโชคร้ายเมื่อแพ้ติดกัน
const days = s => (Date.now() - new Date(String(s).replace(" ", "T") + "Z").getTime()) / 86400000;
const hrs = s => days(s) * 24;

const mine = async uid => (await q("select code,name,country,rate,owner_id,created_at,locked from currencies where owner_id=? and coalesce(kind,'rp')='rp'", [uid]))[0];
const tgt = async code => (await q("select code,name,country,rate,owner_id,created_at,locked from currencies where code=? and coalesce(kind,'rp')='rp'", [String(code).toUpperCase()]))[0];

// ความเปราะบางของเป้าหมาย (ตัวเลขดิบไม่เปิดเผยเป็นรายองค์ประกอบ เพราะรวมข้อมูลเบื้องหลังของระบบ)
async function odds(t, tierKey, attackerCode) {
  const [ds] = await q("select last_active from drift_state where code=?", [t.code]);
  const idle = ds?.last_active ? days(ds.last_active) : days(t.created_at);
  const [pr] = await q("select coalesce(sum(units),0) as u from pressures where code=? and status='active'", [t.code]).catch(() => [{ u: 0 }]);
  const [w] = await q("select rate from rate_history where code=? and created_at<=datetime('now','-7 day') order by id desc limit 1", [t.code]);
  const [m] = await q("select rate from rate_history where code=? and created_at<=datetime('now','-30 day') order by id desc limit 1", [t.code]);
  let p = 0.22, vuln = 0;
  vuln += idle > 14 ? 0.12 : idle > 7 ? 0.08 : 0;
  vuln += pr.u >= 10 ? 0.08 : pr.u >= 3 ? 0.04 : 0;
  vuln += w?.rate > 0 && t.rate / w.rate <= 0.95 ? 0.04 : 0;
  p += vuln;
  p -= idle <= 2 ? 0.05 : 0;
  p -= m?.rate > 0 && t.rate / m.rate >= 1.05 ? 0.04 : 0;
  p += TIERS[tierKey].bonus;
  // โบนัสโชคร้าย: แพ้ติดกันกี่ครั้งล่าสุด (นับจากการโจมตีล่าสุดย้อนไปจนเจอครั้งที่ชนะ)
  let pity = 0;
  if (attackerCode) { const last = await q("select success from attacks where attacker_code=? order by id desc limit 6", [attackerCode]); let f = 0; for (const r of last) { if (r.success) break; f++; } pity = Math.min(PITY_MAX, f * PITY_STEP); }
  return { p: clamp(p + pity, 0.12, 0.50), vuln, pity };
}
const range = p => { const lo = Math.floor(p * 20) * 5; return `${lo}-${lo + 5}%`; };

export const commands = [
  new SlashCommandBuilder().setName("attack").setDescription("โจมตีค่าเงินแบบพนัน: วางเดิมพันเศรษฐกิจตนเอง สำเร็จหรือเสียฟรี")
    .addSubcommand(s => s.setName("launch").setDescription("โจมตีค่าเงินประเทศอื่น (เสียเดิมพันทันทีไม่ว่าผลเป็นอย่างไร)")
      .addStringOption(o => o.setName("target").setDescription("รหัสสกุลเงินเป้าหมาย").setRequired(true).setMaxLength(8))
      .addStringOption(o => o.setName("stake").setDescription("ระดับเดิมพัน").setRequired(true).addChoices({ name: "เล็ก · เสีย 2% ของค่าเงินตนเอง", value: "small" }, { name: "กลาง · เสีย 4%", value: "medium" }, { name: "ใหญ่ · เสีย 8%", value: "large" })))
    .addSubcommand(s => s.setName("odds").setDescription("ดูระดับโอกาสสำเร็จคร่าวๆ ก่อนตัดสินใจ")
      .addStringOption(o => o.setName("target").setDescription("รหัสสกุลเงินเป้าหมาย").setRequired(true).setMaxLength(8))
      .addStringOption(o => o.setName("stake").setDescription("ระดับเดิมพัน").setRequired(true).addChoices({ name: "เล็ก", value: "small" }, { name: "กลาง", value: "medium" }, { name: "ใหญ่", value: "large" })))
    .addSubcommand(s => s.setName("history").setDescription("ประวัติการโจมตีของท่าน"))
    .addSubcommand(s => s.setName("stats").setDescription("สถิติจริงของการโจมตีทั้งหมดใน 30 วัน (โปร่งใส)"))
    .addSubcommand(s => s.setName("toggle").setDescription("เปิดหรือปิดระบบโจมตีค่าเงิน (ผู้ดูแลระบบ)").addBooleanOption(o => o.setName("on").setDescription("เปิดระบบ").setRequired(true))),
];

export async function handle(i, say) {
  if (i.commandName !== "attack") return false;
  const sub = i.options.getSubcommand(), uid = i.user.id;
  if (sub === "toggle") {
    if (!i.memberPermissions?.has(ADMIN)) return say("คำสั่งนี้สงวนสิทธิ์สำหรับผู้ดูแลระบบ");
    const on = i.options.getBoolean("on"); await setMeta("attack_on", on ? "1" : "0");
    return say(on ? "เปิดระบบโจมตีค่าเงินแล้ว" : "ปิดระบบโจมตีค่าเงินแล้ว");
  }
  if (sub === "stats") {
    const [s] = await q("select count(*) as n, coalesce(sum(success),0) as w, coalesce(avg(p),0) as ap, coalesce(avg(case when success=1 then damage_pct end),0) as ad, coalesce(sum(stake_pct),0) as st from attacks where created_at>=datetime('now','-30 day')");
    if (!s.n) return say("ยังไม่มีการโจมตีใน 30 วันที่ผ่านมา");
    return say({ embeds: [new EmbedBuilder().setColor(COL.blue).setTitle("สถิติการโจมตีค่าเงิน 30 วันล่าสุด")
      .setDescription(`โจมตีทั้งหมด **${s.n}** ครั้ง · สำเร็จ **${s.w}** ครั้ง (**${(s.w / s.n * 100).toFixed(1)}%**)\nโอกาสเฉลี่ยที่ระบบคำนวณให้ **${(s.ap * 100).toFixed(1)}%** · ความเสียหายเฉลี่ยเมื่อสำเร็จ ${fmt(s.ad)}%\nรวมเดิมพันที่ทุกคนเสียไป ${fmt(s.st)}% ของค่าเงินตนเอง (สะสม)`)
      .setFooter({ text: "อัตราสำเร็จจริงควรใกล้เคียงโอกาสเฉลี่ย หากต่างกันมากผิดปกติ ผู้ดูแลระบบตรวจสอบได้จากตาราง attacks" })] });
  }
  const a = await mine(uid);
  if (sub === "history") {
    if (!a) return say("เฉพาะเจ้าของสกุลเงินเท่านั้นที่ใช้ระบบนี้ได้");
    const rs = await q("select target_code,tier,success,damage_pct,stake_pct,created_at from attacks where attacker_code=? order by id desc limit 8", [a.code]);
    if (!rs.length) return say("ท่านยังไม่เคยโจมตีค่าเงิน");
    const win = rs.filter(r => r.success).length;
    return say({ embeds: [new EmbedBuilder().setColor(COL.blue).setTitle(`ประวัติการโจมตีของ ${a.code}`)
      .setDescription(rs.map(r => `<t:${unix(r.created_at)}:d> → **${r.target_code}** เดิมพัน${TIERS[r.tier]?.th || ""} (-${r.stake_pct}%) · ${r.success ? `สำเร็จ ทำให้เป้าหมายลด ${r.damage_pct}%` : "ล้มเหลว เสียเดิมพันฟรี"}`).join("\n"))
      .setFooter({ text: `สำเร็จ ${win}/${rs.length} ครั้งล่าสุด` })] });
  }
  if ((await getMeta("attack_on")) === "0") return say("ระบบโจมตีค่าเงินปิดใช้งานอยู่ในขณะนี้");
  if (!a) return say("เฉพาะเจ้าของสกุลเงินเท่านั้นที่ใช้ระบบนี้ได้ (ต้องใช้เศรษฐกิจของประเทศตนเองเป็นเดิมพัน)");
  if (a.locked || !(a.rate > 0)) return say("สกุลเงินของท่านอยู่ในสถานะที่โจมตีไม่ได้ในขณะนี้");
  if (days(a.created_at) < 3) return say("สกุลเงินเปิดใหม่ ต้องมีอายุครบ 3 วันจึงโจมตีได้");
  const t = await tgt(i.options.getString("target"));
  if (!t) return say("ไม่พบสกุลเงินเป้าหมาย");
  if (t.code === a.code) return say("ไม่สามารถโจมตีสกุลเงินของตนเองได้");
  if (!t.owner_id || t.locked || !(t.rate > 0) || days(t.created_at) < 3) return say("เป้าหมายนี้โจมตีไม่ได้ (ไม่มีเจ้าของ ถูกล็อก สูญเสียมูลค่าแล้ว หรือเพิ่งเปิดใหม่)");
  const tier = i.options.getString("stake"), T = TIERS[tier];
  // ความสัมพันธ์ที่ห้ามโจมตี
  const [pa] = await q(`select 1 as x from coop_proposals where ((proposer_code=? and target_code=?) or (proposer_code=? and target_code=?)) and (status='pending' or (status='accepted' and decided_at>=datetime('now','-14 day'))) limit 1`, [a.code, t.code, t.code, a.code]);
  if (pa) return say("ไม่สามารถโจมตีประเทศที่เป็นคู่ความร่วมมือ (ตอบรับภายใน 14 วันหรือยังรอตอบรับ)");
  const unionQ = [["select 1 as x from union_members x join union_members y on y.union_code=x.union_code and y.status='active' where x.status='active' and x.member_code=? and y.member_code=? limit 1", [a.code, t.code]],
    ["select 1 as x from union_members where union_code=? and member_code=? and status='active' limit 1", [a.code, t.code]], ["select 1 as x from union_members where union_code=? and member_code=? and status='active' limit 1", [t.code, a.code]]];
  let un = null; for (const [sql, p] of unionQ) { const [r] = await q(sql, p); if (r) { un = r; break; } }
  if (un) return say("ไม่สามารถโจมตีประเทศในสหภาพเดียวกันได้");
  if (sub === "odds") {
    const o = await odds(t, tier, a.code);
    return say({ embeds: [new EmbedBuilder().setColor(COL.blue).setTitle(`ประเมินการโจมตี ${t.code} · ${t.country || t.name}`)
      .setDescription(`โอกาสสำเร็จ: ราว **${range(o.p)}**${o.pity ? `\n(รวมโบนัสโชคร้ายจากแพ้ติดกัน +${Math.round(o.pity * 100)}%)` : ""}\nเดิมพัน${T.th}: ค่าเงิน ${a.code} ลด **${T.stake}%** ทันที เสียฟรีไม่ว่าผลเป็นอย่างไร\nถ้าสำเร็จ: ค่าเงิน ${t.code} ลดประมาณ ${fmt(T.stake * MULT_LO)}% ถึง ${Math.min(T.cap, +(T.stake * (MULT_LO + MULT_SPAN)).toFixed(1))}% (สุ่ม)\nความเสียหายที่คาดหวังน้อยกว่าเดิมพันที่ท่านเสียเสมอ เหมือนการพนัน ดูสถิติจริงทั้งระบบด้วย /attack stats`).setFooter({ text: "ความเปราะบางของเป้าหมายประเมินจากความเคลื่อนไหวและสถานะเศรษฐกิจโดยรวม" })] });
  }
  // ข้อจำกัดการใช้
  const [last] = await q("select created_at from attacks where attacker_code=? order by id desc limit 1", [a.code]);
  if (last && hrs(last.created_at) < CFG.COOLDOWN_H) return say(`ต้องพัก ${CFG.COOLDOWN_H} ชั่วโมงระหว่างการโจมตี (โจมตีได้ใหม่ <t:${Math.floor(new Date(last.created_at.replace(" ", "T") + "Z").getTime() / 1000 + CFG.COOLDOWN_H * 3600)}:R>)`);
  const [d1] = await q("select count(*) as n from attacks where attacker_code=? and created_at>=datetime('now','-1 day')", [a.code]);
  if (d1.n >= CFG.MAX_DAY) return say(`โจมตีได้ไม่เกิน ${CFG.MAX_DAY} ครั้งต่อวัน`);
  const [tn] = await q("select count(*) as n, coalesce(sum(case when success=1 then damage_pct else 0 end),0) as dmg, max(case when success=1 then created_at end) as lastHit from attacks where target_code=? and created_at>=datetime('now','-1 day')", [t.code]);
  if (tn.n >= CFG.TARGET_MAX_DAY) return say("เป้าหมายนี้ถูกโจมตีครบจำนวนสูงสุดต่อวันแล้ว");
  if (tn.lastHit && hrs(tn.lastHit) < CFG.PROTECT_H) return say(`เป้าหมายอยู่ในช่วงคุ้มครองหลังถูกโจมตีสำเร็จ (ถึง <t:${Math.floor(new Date(tn.lastHit.replace(" ", "T") + "Z").getTime() / 1000 + CFG.PROTECT_H * 3600)}:R>)`);
  const room = CFG.TARGET_CAP - tn.dmg;
  if (room < 0.5) return say("เป้าหมายนี้เสียหายสะสมถึงเพดานต่อวันแล้ว");
  // ประมวลผล: เสียเดิมพันทันที แล้วสุ่มผล
  const o = await odds(t, tier, a.code), win = Math.random() < o.p;
  const dmg = win ? +Math.min(T.stake * (MULT_LO + Math.random() * MULT_SPAN), T.cap, room).toFixed(1) : 0;
  await q("insert into attacks (attacker_code,attacker_owner,target_code,tier,stake_pct,p,success,damage_pct) values (?,?,?,?,?,?,?,?)", [a.code, uid, t.code, tier, T.stake, +o.p.toFixed(3), win ? 1 : 0, dmg]);
  const [row] = await q("select id from attacks order by id desc limit 1");
  await phases.scheduleSrc(`a:${row.id}`, a.code, -T.stake, `เดิมพันโจมตีค่าเงิน ${t.code}`, "การโจมตีค่าเงิน");
  if (win && dmg > 0) await phases.scheduleSrc(`a:${row.id}`, t.code, -dmg, `ถูกโจมตีค่าเงินจาก ${a.code}`, "การโจมตีค่าเงิน");
  console.log(`[attack] ${a.code} -> ${t.code} เดิมพัน${T.th} (${T.stake}%) โอกาส ${(o.p * 100).toFixed(1)}%${o.pity ? ` (โบนัส ${(o.pity * 100).toFixed(0)}%)` : ""} ผล ${win ? `สำเร็จ ${dmg}%` : "ล้มเหลว"}`);
  await phases.tick();
  const e = new EmbedBuilder().setColor(win ? COL.down : COL.gray).setTitle(`การโจมตีค่าเงิน · ${a.code} → ${t.code}`)
    .setDescription(win ? `**สำเร็จ** ค่าเงิน ${t.code} (${t.country || t.name}) ถูกกดดันลง **${dmg}%** (ทยอยปรับเป็นเฟส)\nผู้โจมตีเสียเดิมพัน ${T.stake}%` : `**ล้มเหลว** ค่าเงิน ${t.code} ไม่ได้รับผลกระทบ\nผู้โจมตี ${a.code} เสียเดิมพัน ${T.stake}% ฟรี`)
    .setFooter(foot()).setTimestamp();
  await feed.post("events", { embeds: [e] });
  dm(t.owner_id, { embeds: [new EmbedBuilder().setColor(win ? COL.down : COL.gray).setTitle(`ค่าเงิน ${t.code} ถูกโจมตี`).setDescription(`${a.code} เดิมพัน${T.th}เพื่อโจมตีค่าเงินของท่าน ผล: ${win ? `สำเร็จ ค่าเงินถูกกดดันลง ${dmg}% (ทยอยปรับเป็นเฟส)` : "ล้มเหลว ค่าเงินของท่านไม่ได้รับผลกระทบ"}`)] }).catch(() => {});
  return say(win ? `โจมตีสำเร็จ ค่าเงิน ${t.code} ลด ${dmg}% ท่านเสียเดิมพัน ${T.stake}% ของค่าเงิน ${a.code}` : `โจมตีล้มเหลว ท่านเสียเดิมพัน ${T.stake}% ของค่าเงิน ${a.code} ฟรี`);
}

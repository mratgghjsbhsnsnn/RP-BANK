// โจมตีค่าเงิน (แบบพนัน): เจ้าของสกุลเงินใช้เศรษฐกิจของตนเองเป็นเดิมพันเพื่อลองโจมตีค่าเงินประเทศอื่น
//  - วางเดิมพัน 3 ระดับ: เล็ก 2% · กลาง 4% · ใหญ่ 8% ของมูลค่าสกุลเงินตนเอง (เสียทันทีและเสียฟรีไม่ว่าผลเป็นอย่างไร)
//  - โอกาสสำเร็จ 10% ถึง 60% ขึ้นกับความเปราะบางของเป้าหมาย (อิงแบบจำลองการโจมตีค่าเงิน: ประเทศที่นิ่งเฉย/อ่อนแอถูกโจมตีสำเร็จง่ายกว่า) และเดิมพันที่วาง
//  - สำเร็จ: สุ่มความแรง 0.8 ถึง 3.0 เท่าของเดิมพัน (มีเพดานตามระดับ) ค่าเงินเป้าหมายลดลงทยอยเป็นเฟส · ไม่สำเร็จ: เสียเดิมพันฟรี
//  - ค่าคาดหวังของผู้โจมตีติดลบเสมอ (เหมือนการพนัน) จึงไม่ใช่เครื่องมือเอาเปรียบ
//  ป้องกันการใช้ในทางที่ผิด: พักผู้โจมตี 12 ชม./สูงสุด 3 ครั้งต่อวัน · เป้าหมายถูกโจมตีไม่เกิน 3 ครั้งต่อวัน เสียหายสะสมไม่เกิน 30% ต่อวัน
//  และคุ้มครอง 12 ชม.หลังถูกโจมตีสำเร็จ · โจมตีคู่ความร่วมมือ/ประเทศในสหภาพเดียวกันไม่ได้ · ผู้เกี่ยวข้องกับการโจมตีเทรดสกุลเงินของกันและกันไม่ได้ 7 วัน
import { SlashCommandBuilder, EmbedBuilder } from "discord.js";
import { q, getMeta, setMeta, dm, COL, foot, fmt, sgn, dir, unix, clamp, ADMIN } from "./lib.js";
import * as phases from "./phases.js";
import * as feed from "./feed.js";

const num = (k, d) => (Number(process.env[k]) > 0 ? Number(process.env[k]) : d);
const CFG = { COOLDOWN_H: num("ATTACK_COOLDOWN_H", 12), MAX_DAY: num("ATTACK_MAX_PER_DAY", 3), TARGET_MAX_DAY: num("ATTACK_TARGET_MAX_DAY", 3), TARGET_CAP: num("ATTACK_TARGET_CAP_PCT", 30), PROTECT_H: num("ATTACK_PROTECT_H", 12) };
const TIERS = { small: { th: "เล็ก", stake: 2, bonus: 0, cap: 6 }, medium: { th: "กลาง", stake: 4, bonus: 0.03, cap: 12 }, large: { th: "ใหญ่", stake: 8, bonus: 0.06, cap: 22 } };
const days = s => (Date.now() - new Date(String(s).replace(" ", "T") + "Z").getTime()) / 86400000;
const hrs = s => days(s) * 24;

const mine = async uid => (await q("select code,name,country,rate,owner_id,created_at,locked from currencies where owner_id=? and coalesce(kind,'rp')='rp'", [uid]))[0];
const tgt = async code => (await q("select code,name,country,rate,owner_id,created_at,locked from currencies where code=? and coalesce(kind,'rp')='rp'", [String(code).toUpperCase()]))[0];

// ความเปราะบางของเป้าหมาย (ตัวเลขดิบไม่เปิดเผยเป็นรายองค์ประกอบ เพราะรวมข้อมูลเบื้องหลังของระบบ)
async function odds(t, tierKey) {
  const [ds] = await q("select last_active from drift_state where code=?", [t.code]);
  const idle = ds?.last_active ? days(ds.last_active) : days(t.created_at);
  const [pr] = await q("select coalesce(sum(units),0) as u from pressures where code=? and status='active'", [t.code]).catch(() => [{ u: 0 }]);
  const [w] = await q("select rate from rate_history where code=? and created_at<=datetime('now','-7 day') order by id desc limit 1", [t.code]);
  const [m] = await q("select rate from rate_history where code=? and created_at<=datetime('now','-30 day') order by id desc limit 1", [t.code]);
  let p = 0.22, vuln = 0;
  vuln += idle > 14 ? 0.15 : idle > 7 ? 0.10 : 0;
  vuln += pr.u >= 10 ? 0.10 : pr.u >= 3 ? 0.05 : 0;
  vuln += w?.rate > 0 && t.rate / w.rate <= 0.95 ? 0.05 : 0;
  p += vuln;
  p -= idle <= 2 ? 0.06 : 0;
  p -= m?.rate > 0 && t.rate / m.rate >= 1.05 ? 0.04 : 0;
  p += TIERS[tierKey].bonus;
  return { p: clamp(p, 0.10, 0.60), vuln };
}
const band = p => (p < 0.35 ? "ต่ำ" : p < 0.5 ? "กลาง" : "สูง");

export const commands = [
  new SlashCommandBuilder().setName("attack").setDescription("โจมตีค่าเงินแบบพนัน: วางเดิมพันเศรษฐกิจตนเอง สำเร็จหรือเสียฟรี")
    .addSubcommand(s => s.setName("launch").setDescription("โจมตีค่าเงินประเทศอื่น (เสียเดิมพันทันทีไม่ว่าผลเป็นอย่างไร)")
      .addStringOption(o => o.setName("target").setDescription("รหัสสกุลเงินเป้าหมาย").setRequired(true).setMaxLength(8))
      .addStringOption(o => o.setName("stake").setDescription("ระดับเดิมพัน").setRequired(true).addChoices({ name: "เล็ก · เสีย 2% ของค่าเงินตนเอง", value: "small" }, { name: "กลาง · เสีย 4%", value: "medium" }, { name: "ใหญ่ · เสีย 8%", value: "large" })))
    .addSubcommand(s => s.setName("odds").setDescription("ดูระดับโอกาสสำเร็จคร่าวๆ ก่อนตัดสินใจ")
      .addStringOption(o => o.setName("target").setDescription("รหัสสกุลเงินเป้าหมาย").setRequired(true).setMaxLength(8))
      .addStringOption(o => o.setName("stake").setDescription("ระดับเดิมพัน").setRequired(true).addChoices({ name: "เล็ก", value: "small" }, { name: "กลาง", value: "medium" }, { name: "ใหญ่", value: "large" })))
    .addSubcommand(s => s.setName("history").setDescription("ประวัติการโจมตีของท่าน"))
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
    const o = await odds(t, tier);
    return say({ embeds: [new EmbedBuilder().setColor(COL.blue).setTitle(`ประเมินการโจมตี ${t.code} · ${t.country || t.name}`)
      .setDescription(`โอกาสสำเร็จ: **${band(o.p)}**\nเดิมพัน${T.th}: ค่าเงิน ${a.code} ลด **${T.stake}%** ทันที เสียฟรีไม่ว่าผลเป็นอย่างไร\nถ้าสำเร็จ: ค่าเงิน ${t.code} ลดประมาณ ${fmt(T.stake * 0.8)}% ถึง ${T.cap}% (สุ่ม)\nค่าคาดหวังของผู้โจมตีติดลบเสมอ เหมือนการพนัน`).setFooter({ text: "ความเปราะบางของเป้าหมายประเมินจากความเคลื่อนไหวและสถานะเศรษฐกิจโดยรวม" })] });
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
  const o = await odds(t, tier), win = Math.random() < o.p;
  const dmg = win ? +Math.min(T.stake * (0.8 + Math.random() * 2.2), T.cap, room).toFixed(1) : 0;
  await q("insert into attacks (attacker_code,attacker_owner,target_code,tier,stake_pct,p,success,damage_pct) values (?,?,?,?,?,?,?,?)", [a.code, uid, t.code, tier, T.stake, +o.p.toFixed(3), win ? 1 : 0, dmg]);
  const [row] = await q("select id from attacks order by id desc limit 1");
  await phases.scheduleSrc(`a:${row.id}`, a.code, -T.stake, `เดิมพันโจมตีค่าเงิน ${t.code}`, "การโจมตีค่าเงิน");
  if (win && dmg > 0) await phases.scheduleSrc(`a:${row.id}`, t.code, -dmg, `ถูกโจมตีค่าเงินจาก ${a.code}`, "การโจมตีค่าเงิน");
  await phases.tick();
  const e = new EmbedBuilder().setColor(win ? COL.down : COL.gray).setTitle(`การโจมตีค่าเงิน · ${a.code} → ${t.code}`)
    .setDescription(win ? `**สำเร็จ** ค่าเงิน ${t.code} (${t.country || t.name}) ถูกกดดันลง **${dmg}%** (ทยอยปรับเป็นเฟส)\nผู้โจมตีเสียเดิมพัน ${T.stake}%` : `**ล้มเหลว** ค่าเงิน ${t.code} ไม่ได้รับผลกระทบ\nผู้โจมตี ${a.code} เสียเดิมพัน ${T.stake}% ฟรี`)
    .setFooter(foot()).setTimestamp();
  await feed.post("events", { embeds: [e] });
  dm(t.owner_id, { embeds: [new EmbedBuilder().setColor(win ? COL.down : COL.gray).setTitle(`ค่าเงิน ${t.code} ถูกโจมตี`).setDescription(`${a.code} เดิมพัน${T.th}เพื่อโจมตีค่าเงินของท่าน ผล: ${win ? `สำเร็จ ค่าเงินถูกกดดันลง ${dmg}% (ทยอยปรับเป็นเฟส)` : "ล้มเหลว ค่าเงินของท่านไม่ได้รับผลกระทบ"}`)] }).catch(() => {});
  return say(win ? `โจมตีสำเร็จ ค่าเงิน ${t.code} ลด ${dmg}% ท่านเสียเดิมพัน ${T.stake}% ของค่าเงิน ${a.code}` : `โจมตีล้มเหลว ท่านเสียเดิมพัน ${T.stake}% ของค่าเงิน ${a.code} ฟรี`);
}

// ระบบภูมิภาค (v2.5.0)
//  - ผู้ดูแลระบบสร้างภูมิภาคได้หลายภูมิภาค (/region create) แล้วส่งแบบเลือกภูมิภาคให้เจ้าของสกุลเงินทุกคนย้อนหลัง (/region broadcast)
//  - เจ้าของสกุลเงินต้องเลือกภูมิภาคของตนเอง (เมนูเลือกในข้อความส่วนตัว หรือ /region pick) จึงจะใช้ระบบปฏิสัมพันธ์ได้ (ปฏิบัติการ ความร่วมมือ เทรด สหภาพ)
//  - ภูมิภาคเดียวกันรับผลเต็ม · ข้ามภูมิภาคผลทางอ้อมลดลง (ตัวคูณ REGION.cross ปรับได้ด้วย /region cross) · ยังไม่เลือกใช้ตัวคูณ REGION.unset
//  - เหตุการณ์ระดับหลายประเทศเลือกประเทศจากภูมิภาคเดียวกัน เหตุการณ์ระดับโลกรับผลเต็มในภูมิภาคต้นเหตุ และลดลงในภูมิภาคอื่น
import { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, StringSelectMenuBuilder } from "discord.js";
import { q, getMeta, setMeta, dm, COL, foot, ADMIN, REGION, sleep, clamp } from "./lib.js";

const eph = { flags: 64 };
const CHANGE_DAYS = 14;                                 // เจ้าของเปลี่ยนภูมิภาคเองได้ไม่เกินหนึ่งครั้งต่อกี่วัน (ผู้ดูแลระบบเปลี่ยนให้ได้เสมอ)
const REMIND_EVERY_H = 24, REMIND_MAX = 3;

// ---------- แคชแผนที่ภูมิภาค ----------
export const regionNames = new Map();                    // id -> { name, emoji }
export async function loadRegions() {
  try {
    const rs = await q("select id,name,emoji from regions order by id");
    regionNames.clear();
    for (const r of rs) regionNames.set(r.id, { name: r.name, emoji: r.emoji || "" });
    const cr = await q("select code,region_id from currency_regions");
    REGION.map.clear();
    for (const r of cr) if (regionNames.has(r.region_id)) REGION.map.set(String(r.code).toUpperCase(), r.region_id);
    REGION.on = rs.length > 0;
    const c = Number(await getMeta("region_cross")), u = Number(await getMeta("region_unset"));
    if (c > 0 && c <= 1) REGION.cross = c;
    if (u > 0 && u <= 1) REGION.unset = u;
  } catch (e) { console.error("region.load:", e.message); }
  return REGION.on;
}
export const regionOf = code => REGION.map.get(String(code || "").toUpperCase()) ?? null;
export const labelOf = id => { const r = regionNames.get(id); return r ? `${r.emoji ? r.emoji + " " : ""}${r.name}` : "ยังไม่ได้เลือก"; };
export const sameRegion = (a, b) => { const x = regionOf(a), y = regionOf(b); return x != null && x === y; };
// สกุลเงินทั้งหมดที่อยู่ภูมิภาคเดียวกับ code
export const peersOf = code => { const r = regionOf(code); return r == null ? [] : [...REGION.map].filter(([c, id]) => id === r && c !== String(code).toUpperCase()).map(([c]) => c); };

// ---------- การบังคับเลือกภูมิภาค ----------
// คืนรหัสสกุลเงิน RP ของผู้ใช้ที่ยังไม่ได้เลือกภูมิภาค (เมื่อมีการตั้งภูมิภาคในระบบแล้ว) หรือ null
export async function missingRegion(uid) {
  if (!REGION.on) return null;
  const cs = await q("select code from currencies where owner_id=? and coalesce(kind,'rp')='rp'", [uid]);
  for (const c of cs) if (regionOf(c.code) == null) return c.code;
  return null;
}
export const blockText = code => `ท่านยังไม่ได้เลือกภูมิภาคของสกุลเงิน **${code}** ระบบต้องทราบภูมิภาคก่อนจึงจะคำนวณผลข้ามภูมิภาคได้ถูกต้อง กรุณาเลือกด้วย \`/region pick\` หรือจากข้อความส่วนตัวที่ระบบส่งให้`;

// ---------- เมนูเลือกภูมิภาค ----------
function pickerPayload(code, extra = "") {
  const opts = [...regionNames].slice(0, 25).map(([id, r]) => ({ label: r.name.slice(0, 100), value: String(id), description: `เลือกภูมิภาคนี้ให้สกุลเงิน ${code}`.slice(0, 100), ...(r.emoji && !/^\d+$/.test(r.emoji) ? { emoji: r.emoji } : {}) }));
  const menu = new StringSelectMenuBuilder().setCustomId(`rg:pick:${code}`).setPlaceholder("เลือกภูมิภาคของท่าน").addOptions(opts);
  return { embeds: [new EmbedBuilder().setColor(COL.blue).setTitle(`เลือกภูมิภาคของสกุลเงิน ${code}`)
    .setDescription(`ระบบ AWB แบ่งโลกโรลเพลย์เป็นภูมิภาค เพื่อให้ผลกระทบข้ามภูมิภาคเบาลงและแยกแยะได้ชัดเจน\n\n- ประเทศในภูมิภาคเดียวกันรับผลจากกันเต็มที่\n- ข้ามภูมิภาคผลทางอ้อมลดเหลือราว ${Math.round(REGION.cross * 100)}%\n- เหตุการณ์ระดับหลายประเทศจะเกิดภายในภูมิภาค\n- เปลี่ยนภูมิภาคเองได้ทุก ${CHANGE_DAYS} วัน (ผู้ดูแลระบบเปลี่ยนให้ได้)\n\n**ต้องเลือกก่อน** จึงจะใช้ปฏิบัติการ ความร่วมมือ เทรด และสหภาพได้${extra ? "\n\n" + extra : ""}`)
    .addFields({ name: "ภูมิภาคที่เปิดให้เลือก", value: [...regionNames].map(([, r]) => `${r.emoji ? r.emoji + " " : ""}${r.name}`).join("\n").slice(0, 1000) || "-" })
    .setFooter(foot())], components: [new ActionRowBuilder().addComponents(menu)] };
}
export async function promptOwner(code, uid, note = "") {
  if (!regionNames.size) return false;
  const ok = await dm(uid, pickerPayload(code, note), true);
  await q("insert into region_prompts (user_id) values (?) on conflict(user_id) do update set sent_at=datetime('now')", [uid]).catch(() => {});
  return ok;
}
// เรียกหลังเจ้าของยอมรับสัญญา: ถ้ายังไม่มีภูมิภาคให้ส่งเมนูเลือกทันที
export async function promptIfNeeded(uid) {
  try { const code = await missingRegion(uid); if (code) await promptOwner(code, uid); } catch (e) { console.error("region.promptIfNeeded:", e.message); }
}

async function setRegion(code, regionId, by) {
  await q("insert or replace into currency_regions (code,region_id,set_by,set_at) values (?,?,?,datetime('now'))", [code, regionId, by]);
  await loadRegions();
}

export async function onSelect(i) {
  const [, , code] = i.customId.split(":");
  const rid = Number(i.values?.[0]);
  const [c] = await q("select code,country,owner_id from currencies where code=? and coalesce(kind,'rp')='rp'", [code]);
  if (!c || c.owner_id !== i.user.id) return i.reply({ content: "สกุลเงินนี้ไม่ใช่ของท่าน", ...eph });
  if (!regionNames.has(rid)) return i.reply({ content: "ไม่พบภูมิภาคนี้แล้ว อาจถูกผู้ดูแลระบบเปลี่ยนแปลง กรุณาใช้ /region pick ใหม่", ...eph });
  const [cur] = await q("select region_id,set_by,set_at from currency_regions where code=?", [code]);
  if (cur && cur.region_id !== rid && !String(cur.set_by || "").startsWith("admin:")) {
    const days = (Date.now() - Date.parse(String(cur.set_at).replace(" ", "T") + "Z")) / 86400000;
    if (days < CHANGE_DAYS) return i.reply({ content: `เปลี่ยนภูมิภาคเองได้ทุก ${CHANGE_DAYS} วัน (เปลี่ยนได้อีกใน ${Math.ceil(CHANGE_DAYS - days)} วัน) หรือขอให้ผู้ดูแลระบบเปลี่ยนให้`, ...eph });
  }
  await setRegion(code, rid, i.user.id);
  console.log(`[region] ${i.user.tag || i.user.id} เลือกภูมิภาค ${labelOf(rid)} ให้ ${code}`);
  const peers = peersOf(code);
  const done = { embeds: [new EmbedBuilder().setColor(COL.up).setTitle(`บันทึกภูมิภาคแล้ว · ${code}`)
    .setDescription(`**${c.country || code}** อยู่ในภูมิภาค **${labelOf(rid)}**\nประเทศในภูมิภาคเดียวกัน: ${peers.length ? peers.join(", ") : "ยังไม่มีประเทศอื่น"}`).setFooter(foot())], components: [] };
  return i.update({ content: "", ...done }).catch(() => i.reply({ ...done, ...eph }));
}

// ---------- ตัวตั้งเวลา: เตือนคนที่ยังไม่เลือก (วันละไม่เกิน 1 ครั้ง สูงสุด 3 ครั้ง) ----------
export async function tick() {
  try {
    if (!REGION.on) return;
    const rs = await q(`select c.code,c.owner_id from currencies c where c.owner_id is not null and coalesce(c.kind,'rp')='rp'
      and c.code not in (select code from currency_regions)`);
    for (const c of rs) {
      const [p] = await q("select reminders,last_remind,sent_at from region_prompts where user_id=?", [c.owner_id]);
      if (!p) continue;                                                     // ยังไม่เคยส่ง (ผู้ดูแลต้องสั่ง /region broadcast ก่อน)
      if (p.reminders >= REMIND_MAX) continue;
      const last = Date.parse(String(p.last_remind || p.sent_at).replace(" ", "T") + "Z");
      if (Date.now() - last < REMIND_EVERY_H * 3600e3) continue;
      await q("update region_prompts set reminders=reminders+1,last_remind=datetime('now') where user_id=?", [c.owner_id]);
      await dm(c.owner_id, pickerPayload(c.code, "นี่คือข้อความเตือน ท่านยังไม่ได้เลือกภูมิภาค ระบบปฏิสัมพันธ์ของท่านถูกระงับไว้จนกว่าจะเลือก"), true);
      await sleep(800);
    }
  } catch (e) { console.error("region.tick:", e.message); }
}

// ---------- คำสั่ง /region ----------
export const commands = [
  new SlashCommandBuilder().setName("region").setDescription("ระบบภูมิภาคของโลกโรลเพลย์")
    .addSubcommand(s => s.setName("pick").setDescription("เลือกภูมิภาคของสกุลเงินท่าน"))
    .addSubcommand(s => s.setName("mine").setDescription("ดูภูมิภาคของท่านและประเทศในภูมิภาคเดียวกัน"))
    .addSubcommand(s => s.setName("list").setDescription("แสดงภูมิภาคทั้งหมดและประเทศในแต่ละภูมิภาค"))
    .addSubcommand(s => s.setName("create").setDescription("สร้างภูมิภาคใหม่ (ผู้ดูแลระบบ)")
      .addStringOption(o => o.setName("name").setDescription("ชื่อภูมิภาค").setRequired(true).setMaxLength(40))
      .addStringOption(o => o.setName("emoji").setDescription("อิโมจิประจำภูมิภาค (ไม่บังคับ)").setMaxLength(8))
      .addStringOption(o => o.setName("description").setDescription("คำอธิบาย (ไม่บังคับ)").setMaxLength(200)))
    .addSubcommand(s => s.setName("rename").setDescription("เปลี่ยนชื่อภูมิภาค (ผู้ดูแลระบบ)")
      .addStringOption(o => o.setName("region").setDescription("ภูมิภาคเดิม").setRequired(true).setAutocomplete(true))
      .addStringOption(o => o.setName("name").setDescription("ชื่อใหม่").setRequired(true).setMaxLength(40))
      .addStringOption(o => o.setName("emoji").setDescription("อิโมจิใหม่").setMaxLength(8)))
    .addSubcommand(s => s.setName("delete").setDescription("ลบภูมิภาค (สกุลเงินในภูมิภาคนั้นต้องเลือกใหม่) (ผู้ดูแลระบบ)")
      .addStringOption(o => o.setName("region").setDescription("ภูมิภาค").setRequired(true).setAutocomplete(true))
      .addBooleanOption(o => o.setName("confirm").setDescription("ยืนยันการลบ").setRequired(true)))
    .addSubcommand(s => s.setName("assign").setDescription("กำหนดภูมิภาคให้สกุลเงิน (ผู้ดูแลระบบ)")
      .addStringOption(o => o.setName("code").setDescription("รหัสสกุลเงิน หลายสกุลคั่นด้วย , ได้").setRequired(true))
      .addStringOption(o => o.setName("region").setDescription("ภูมิภาค").setRequired(true).setAutocomplete(true)))
    .addSubcommand(s => s.setName("unassign").setDescription("ถอนภูมิภาคของสกุลเงิน ให้เจ้าของเลือกใหม่ (ผู้ดูแลระบบ)")
      .addStringOption(o => o.setName("code").setDescription("รหัสสกุลเงิน").setRequired(true)))
    .addSubcommand(s => s.setName("broadcast").setDescription("ส่งแบบเลือกภูมิภาคให้เจ้าของสกุลเงินทุกคนย้อนหลัง (ผู้ดูแลระบบ)")
      .addBooleanOption(o => o.setName("everyone").setDescription("ส่งให้ทุกคนแม้เลือกแล้ว (ค่าเริ่มต้น เฉพาะคนที่ยังไม่เลือก)")))
    .addSubcommand(s => s.setName("pending").setDescription("ดูเจ้าของสกุลเงินที่ยังไม่ได้เลือกภูมิภาค (ผู้ดูแลระบบ)"))
    .addSubcommand(s => s.setName("cross").setDescription("ตั้งตัวคูณผลข้ามภูมิภาค 0.1-1 (1 = ไม่แยกภูมิภาค) (ผู้ดูแลระบบ)")
      .addNumberOption(o => o.setName("value").setDescription("ตัวคูณผลข้ามภูมิภาค").setRequired(true).setMinValue(0.1).setMaxValue(1))
      .addNumberOption(o => o.setName("unset").setDescription("ตัวคูณสำหรับประเทศที่ยังไม่เลือกภูมิภาค 0.1-1").setMinValue(0.1).setMaxValue(1))),
];

export async function autocomplete(i) {
  const f = String(i.options.getFocused() || "").toLowerCase();
  const list = [...regionNames].filter(([, r]) => r.name.toLowerCase().includes(f)).slice(0, 25).map(([id, r]) => ({ name: `${r.emoji ? r.emoji + " " : ""}${r.name}`.slice(0, 100), value: String(id) }));
  return i.respond(list);
}
const findRegion = input => {
  const v = String(input || "").trim();
  if (regionNames.has(Number(v))) return Number(v);
  const hit = [...regionNames].find(([, r]) => r.name.toLowerCase() === v.toLowerCase());
  return hit ? hit[0] : null;
};

export async function handle(i, say) {
  if (i.commandName !== "region") return false;
  const sub = i.options.getSubcommand();
  const adminOnly = ["create", "rename", "delete", "assign", "unassign", "broadcast", "pending", "cross"];
  if (adminOnly.includes(sub) && !i.memberPermissions?.has(ADMIN)) return say("คำสั่งนี้สงวนสิทธิ์สำหรับผู้ดูแลระบบ");

  if (sub === "pick") {
    if (!regionNames.size) return say("ผู้ดูแลระบบยังไม่ได้สร้างภูมิภาค");
    const [c] = await q("select code from currencies where owner_id=? and coalesce(kind,'rp')='rp' order by created_at limit 1", [i.user.id]);
    if (!c) return say("ท่านยังไม่ได้เป็นเจ้าของสกุลเงิน RP");
    return say(pickerPayload(c.code));
  }
  if (sub === "mine") {
    const [c] = await q("select code,country from currencies where owner_id=? and coalesce(kind,'rp')='rp' order by created_at limit 1", [i.user.id]);
    if (!c) return say("ท่านยังไม่ได้เป็นเจ้าของสกุลเงิน RP");
    const id = regionOf(c.code), peers = peersOf(c.code);
    return say({ embeds: [new EmbedBuilder().setColor(COL.blue).setTitle(`ภูมิภาคของ ${c.code}`)
      .setDescription(`ภูมิภาค: **${labelOf(id)}**\nประเทศในภูมิภาคเดียวกัน: ${peers.length ? peers.join(", ") : "-"}\nตัวคูณผลข้ามภูมิภาคปัจจุบัน ×${REGION.cross} · ยังไม่เลือกภูมิภาค ×${REGION.unset}`).setFooter(foot())] });
  }
  if (sub === "list") {
    if (!regionNames.size) return say("ยังไม่มีภูมิภาคในระบบ");
    const lines = [...regionNames].map(([id, r]) => {
      const cs = [...REGION.map].filter(([, rid]) => rid === id).map(([c]) => c);
      return `**${r.emoji ? r.emoji + " " : ""}${r.name}** (${cs.length})\n${cs.join(", ") || "ยังไม่มีสกุลเงิน"}`;
    });
    const none = (await q("select code from currencies where coalesce(kind,'rp')='rp' and owner_id is not null and code not in (select code from currency_regions)")).map(x => x.code);
    return say({ embeds: [new EmbedBuilder().setColor(COL.blue).setTitle("ภูมิภาคของโลกโรลเพลย์").setDescription(lines.join("\n\n").slice(0, 3800))
      .addFields({ name: "ยังไม่ได้เลือกภูมิภาค", value: none.join(", ").slice(0, 900) || "ไม่มี" }).setFooter(foot())] });
  }
  if (sub === "create") {
    const name = i.options.getString("name").trim();
    try { await q("insert into regions (name,emoji,description,created_by) values (?,?,?,?)", [name, i.options.getString("emoji") || null, i.options.getString("description") || null, i.user.id]); }
    catch { return say("มีภูมิภาคชื่อนี้อยู่แล้ว"); }
    await loadRegions();
    return say(`สร้างภูมิภาค **${name}** แล้ว (ตอนนี้มี ${regionNames.size} ภูมิภาค)\nขั้นต่อไป: ใช้ \`/region broadcast\` เพื่อส่งแบบเลือกภูมิภาคให้เจ้าของสกุลเงินทุกคนย้อนหลัง หรือ \`/region assign\` เพื่อกำหนดให้เอง`);
  }
  if (sub === "rename") {
    const id = findRegion(i.options.getString("region")); if (id == null) return say("ไม่พบภูมิภาคนี้");
    try { await q("update regions set name=?, emoji=coalesce(?,emoji) where id=?", [i.options.getString("name").trim(), i.options.getString("emoji") || null, id]); }
    catch { return say("มีภูมิภาคชื่อนี้อยู่แล้ว"); }
    await loadRegions(); return say("เปลี่ยนชื่อภูมิภาคแล้ว");
  }
  if (sub === "delete") {
    const id = findRegion(i.options.getString("region")); if (id == null) return say("ไม่พบภูมิภาคนี้");
    if (!i.options.getBoolean("confirm")) return say("กรุณาระบุ confirm เป็น true เพื่อยืนยันการลบ");
    const n = [...REGION.map].filter(([, r]) => r === id).length;
    await q("delete from currency_regions where region_id=?", [id]);
    await q("delete from regions where id=?", [id]);
    await loadRegions();
    return say(`ลบภูมิภาคแล้ว · สกุลเงิน ${n} สกุลต้องเลือกภูมิภาคใหม่ (ใช้ /region broadcast เพื่อส่งแบบเลือกให้อีกครั้ง)`);
  }
  if (sub === "assign") {
    const id = findRegion(i.options.getString("region")); if (id == null) return say("ไม่พบภูมิภาคนี้");
    const codes = [...new Set(i.options.getString("code").toUpperCase().split(/[\s,]+/).filter(Boolean))];
    const done = [], bad = [];
    for (const code of codes) {
      const [c] = await q("select code,coalesce(kind,'rp') as kind from currencies where code=?", [code]);
      if (!c || !["rp", "union"].includes(c.kind)) { bad.push(code); continue; }
      await q("insert or replace into currency_regions (code,region_id,set_by,set_at) values (?,?,?,datetime('now'))", [code, id, "admin:" + i.user.id]);
      done.push(code);
    }
    await loadRegions();
    return say(`กำหนดภูมิภาค **${labelOf(id)}** ให้ ${done.join(", ") || "-"}${bad.length ? `\nไม่พบหรือใช้ไม่ได้: ${bad.join(", ")}` : ""}`);
  }
  if (sub === "unassign") {
    const code = i.options.getString("code").toUpperCase();
    await q("delete from currency_regions where code=?", [code]); await loadRegions();
    return say(`ถอนภูมิภาคของ ${code} แล้ว เจ้าของต้องเลือกใหม่`);
  }
  if (sub === "pending") {
    if (!REGION.on) return say("ยังไม่มีภูมิภาคในระบบ");
    const rs = await q("select code,owner_id from currencies where owner_id is not null and coalesce(kind,'rp')='rp' and code not in (select code from currency_regions) order by code");
    return say(rs.length ? `ยังไม่ได้เลือกภูมิภาค ${rs.length} ราย\n${rs.map(r => `${r.code} · <@${r.owner_id}>`).join("\n")}`.slice(0, 1900) : "ทุกคนเลือกภูมิภาคครบแล้ว");
  }
  if (sub === "cross") {
    const v = i.options.getNumber("value"), u = i.options.getNumber("unset");
    await setMeta("region_cross", String(v)); if (u != null) await setMeta("region_unset", String(u));
    await loadRegions();
    return say(`ตั้งตัวคูณผลข้ามภูมิภาคเป็น ×${REGION.cross}${u != null ? ` · ยังไม่เลือกภูมิภาค ×${REGION.unset}` : ""} (มีผลกับการวิเคราะห์ เหตุการณ์ และปฏิบัติการรอบถัดไป)`);
  }
  if (sub === "broadcast") {
    if (!regionNames.size) return say("ยังไม่มีภูมิภาค กรุณาสร้างด้วย /region create ก่อน");
    const everyone = !!i.options.getBoolean("everyone");
    await say("กำลังส่งแบบเลือกภูมิภาคให้เจ้าของสกุลเงิน อาจใช้เวลาสักครู่");
    const rs = await q(`select code,owner_id from currencies where owner_id is not null and coalesce(kind,'rp')='rp'
      ${everyone ? "" : "and code not in (select code from currency_regions)"} order by code`);
    let ok = 0; const fail = [];
    for (const c of rs) {
      if (await promptOwner(c.code, c.owner_id)) ok++; else fail.push(`${c.code} <@${c.owner_id}>`);
      await sleep(900);
    }
    return say(`ส่งแบบเลือกภูมิภาคแล้ว ${ok}/${rs.length} ราย${fail.length ? `\nส่งข้อความส่วนตัวไม่ได้ (ให้ใช้ /region pick): ${fail.join(" · ")}`.slice(0, 1500) : ""}`);
  }
  return say("ไม่รู้จักคำสั่งย่อยนี้");
}

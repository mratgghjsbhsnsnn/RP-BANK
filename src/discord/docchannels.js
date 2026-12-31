// ช่องเอกสารอัตโนมัติ (ตั้งผ่าน /autochannel เหมือนช่องอื่น): guide คู่มือการใช้งาน · commands คำสั่งทั้งหมด · rules ข้อกำหนดและกฎ · faq คำถามที่พบบ่อย
//  - เนื้อหาสร้างจากระบบจริงทุกครั้ง: guide จาก /help · commands จากคำสั่งที่ลงทะเบียนจริง · rules จากสัญญา AWB (ตัวเลขดึงจาก rules.js)
//  - เก็บรหัสข้อความไว้ใน meta (doc:<หัวข้อ>) แล้ว "แก้ไขข้อความเดิม" เมื่อเนื้อหาเปลี่ยน (เทียบแฮช) ไม่โพสต์ซ้ำท่วมช่อง
//  - อัปเดตอัตโนมัติทุกครั้งที่บอทเริ่มทำงาน และเมื่อสั่ง /autochannel refresh
import crypto from "node:crypto";
import { ctx, getMeta, setMeta, q, COL, foot } from "../core/lib.js";
import { rulesMarkdown, commandsMarkdown } from "../features/sitepages.js";

export const DOC_TOPICS = {
  guide:    { th: "คู่มือการใช้งาน", about: "คู่มือการใช้งานระบบ AWB ฉบับเต็ม (ข้อความในช่องถูกแก้ไขให้ตรงกับระบบเสมอ)" },
  commands: { th: "คำสั่งทั้งหมด", about: "รายการคำสั่งของบอททุกคำสั่ง ชื่อไทยและอังกฤษ พร้อมคำอธิบายและตัวเลือก" },
  rules:    { th: "ข้อกำหนดและกฎ", about: "สัญญาและกติกากลางของโลกโรลเพลย์ (ตัวเลขตรงกับที่ระบบใช้คำนวณจริง)" },
  faq:      { th: "คำถามที่พบบ่อย", about: "คำตอบสำหรับคำถามที่พบบ่อยเกี่ยวกับบอทและเว็บไซต์" },
};
let SRC = { commandsJson: [], helpEmbed: null };
export const setSources = s => { SRC = { ...SRC, ...s }; };

const sha = s => crypto.createHash("sha1").update(s).digest("hex");
const WEB = () => (process.env.WEB_URL || "").replace(/\/$/, "");
const EMBED_BODY = 2800; // เผื่อพื้นที่ให้ title/footer และหลีกเลี่ยงเพดานรวมของ Discord

// ---------- เนื้อหา ----------
const FAQ = [
  ["ทั่วไป", [
    ["ระบบนี้ทำอะไร?", "AWB (ธนาคารโลกอนิจิน) กำหนดและเผยแพร่อัตราแลกเปลี่ยนของสกุลเงินในโลกโรลเพลย์ โดยอ้างอิง USD วิเคราะห์ข้อความโรลเพลย์แล้วปรับอัตราตามกติกาในสัญญา ทุกอย่างเป็นกลไกสมมุติ ไม่ใช่เงินจริง"],
    ["เริ่มต้นอย่างไร?", "ยื่นคำขอเปิดสกุลเงินด้วย `/createcurrency` แล้วเลือกภูมิภาคด้วย `/region pick` และอ่านกดยอมรับสัญญาด้วย `/terms` จากนั้นตั้งค่าเศรษฐกิจประเทศด้วย `/economy setup`"],
    ["ดูอัตราและกราฟได้ที่ไหน?", "ใช้ `/rate` `/history` `/market` `/top` หรือดูกระดานอัตราแบบสดในช่องที่ผู้ดูแลระบบตั้งไว้ และดูบนเว็บไซต์ได้เช่นกัน"],
  ]],
  ["ค่าเงินและการวิเคราะห์", [
    ["ทำไมค่าเงินขยับตลอดเวลา?", "นอกจากผลวิเคราะห์เหตุการณ์ ระบบจำลองความผันผวนของตลาดโลกเล็กน้อยทุกไม่กี่นาที ตามที่ระบุในสัญญา AWB หมวดความผันผวน"],
    ["ทำไมข้อความของฉันไม่ทำให้ค่าเงินขยับมาก?", "ผลขึ้นกับสถานะความเป็นจริงของเรื่อง (เกิดขึ้นแล้วมีน้ำหนักมากกว่าประกาศหรือพูดลอย ๆ) คุณภาพหลักฐาน และความน่าเชื่อถือของแหล่งข่าว ถ้อยคำของเจ้าของสกุลเงินฝ่ายเดียวมีเพดานต่ำ ดูตัวเลขจริงในช่องข้อกำหนดและกฎ"],
    ["ดูเหตุผลของการเปลี่ยนแปลงได้อย่างไร?", "ใช้ `/audit why` หรือ `/audit code` ดูเหตุผล ปัจจัย และที่มา หากไม่เห็นด้วยยื่น `/dispute submit`"],
    ["ผลจากเหตุการณ์ทำไมทยอยเข้า?", "ผลสำคัญถูกแบ่งเป็นเฟสทยอยปรับ ดูที่ `/phases` เพื่อให้ตลาดไม่กระโดดผิดธรรมชาติ"],
  ]],
  ["สัญญา เหตุการณ์ และบัญชี", [
    ["ทำไมใช้บางคำสั่งไม่ได้ ขึ้นว่าต้องยอมรับสัญญา?", "ปฏิบัติการ ความร่วมมือ เทรด สหภาพ และรับเหตุการณ์ ต้องยอมรับสัญญาฉบับปัจจุบันก่อน ใช้ `/terms` ตรวจสอบและกดยอมรับ"],
    ["ไม่ตอบรับเหตุการณ์จะเป็นอย่างไร?", "ข้อเสนอเหตุการณ์ส่งทาง DM ต้องกดยอมรับเป็นรายเหตุการณ์ ถ้าปฏิเสธหรือไม่ตอบภายในเวลาที่กำหนด เหตุการณ์จะไม่มีผลใด ๆ"],
    ["โอนสกุลเงินให้คนอื่นได้ไหม?", "ได้ด้วย `/transfer` ประวัติการโอนตรวจได้ที่ `/editlog` ผู้ดูแลระบบบังคับโอนได้เมื่อมีเหตุผลและบันทึกไว้"],
    ["ตลาดเทรดจำลองเป็นอย่างไร?", "ใช้ `/trade register` เปิดบัญชี แล้ว `/trade buy` `/trade sell` ดูกติกาที่ `/trade rules` การเทรดไม่กระทบอัตราแลกเปลี่ยน"],
  ]],
  ["เว็บไซต์", [
    ["สมัครบัญชีเว็บอย่างไร?", "พิมพ์ `/web link` (ชื่อไทย `/เว็บ เชื่อมบัญชี`) รับรหัสที่ใช้ได้ครั้งเดียวและหมดอายุใน 10 นาที แล้วกรอกที่หน้าสมัครของเว็บไซต์พร้อมตั้งรหัสผ่านใหม่"],
    ["ลืมรหัสผ่านทำอย่างไร?", "ขอรหัสใหม่ด้วย `/web link` แล้วสมัครซ้ำที่หน้าเดิม รหัสผ่านใหม่จะแทนของเดิมและออกจากระบบทุกเครื่อง"],
    ["ยกเลิกบัญชีเว็บได้ไหม?", "ได้ด้วย `/web revoke` (ชื่อไทย `/เว็บ ยกเลิกบัญชี`)"],
    ["ชื่อคำสั่งเป็นภาษาไทยได้ไหม?", "ได้ ตั้งภาษา Discord เป็นไทย (ตั้งค่า → ภาษา → ไทย) แล้ว Discord จะแสดงชื่อคำสั่งภาษาไทยทุกคำสั่ง"],
  ]],
];
function faqSections() {
  const web = WEB();
  return FAQ.map(([title, items]) => ({ title, body: items.map(([q_, a]) => `**${q_}**\n${a}`).join("\n\n") }))
    .concat(web ? [{ title: "ลิงก์เว็บไซต์", body: web }] : []);
}
// markdown (## หัวข้อ) -> ส่วน ๆ ; ### ถูกแปลงเป็นตัวหนาเพราะ embed แสดงหัวข้อย่อยไม่สม่ำเสมอ
function mdSections(md, firstTitle) {
  const out = []; let cur = { title: firstTitle, body: [] };
  for (const raw of String(md).split("\n")) {
    const h2 = raw.match(/^##\s+(.+)$/), h3 = raw.match(/^###\s+(.+)$/);
    if (h2) { if (cur.body.join("").trim()) out.push({ title: cur.title, body: cur.body.join("\n").trim() }); cur = { title: h2[1].trim(), body: [] }; }
    else cur.body.push(h3 ? `**${h3[1].trim()}**` : raw);
  }
  if (cur.body.join("").trim()) out.push({ title: cur.title, body: cur.body.join("\n").trim() });
  return out;
}
function guideSections() {
  if (!SRC.helpEmbed) return [{ title: "คู่มือการใช้งาน", body: "ใช้ `/help` เพื่อดูคู่มือการใช้งานระบบ" }];
  const j = SRC.helpEmbed().toJSON();
  const out = [{ title: j.title || "คู่มือการใช้งาน", body: j.description || "" }];
  for (const f of j.fields || []) out.push({ title: f.name, body: f.value });
  const web = WEB();
  out.push({ title: "เว็บไซต์", body: `ดูอัตรา กราฟ เศรษฐกิจประเทศ อันดับผู้เทรด คู่มือ และกฎได้ที่เว็บไซต์${web ? `\n${web}` : ""}\nสมัคร/เชื่อมบัญชีเว็บด้วย \`/web link\` (ชื่อไทย \`/เว็บ เชื่อมบัญชี\`)` });
  return out;
}
function sectionsOf(topic) {
  if (topic === "guide") return guideSections();
  if (topic === "commands") return mdSections(commandsMarkdown(SRC.commandsJson || []), "คำสั่งทั้งหมด");
  if (topic === "rules") return mdSections(rulesMarkdown(), "ข้อกำหนดและกฎ");
  return faqSections();
}

// ---------- แปลงเป็น embed / ข้อความ ----------
// แบ่งข้อความแบบรักษาทุกอักขระ: ไม่ตัด ไม่ย่อ และไม่ทิ้ง newline ระหว่างหน้า
function chunk(text, max) {
  const source = String(text ?? "");
  if (!source.length) return [""];
  const out = [];
  let start = 0;
  while (start < source.length) {
    let end = Math.min(start + max, source.length);
    if (end < source.length) {
      // พยายามจบหน้าที่ท้ายบรรทัด หากบรรทัดยาวเกินไปจึงแบ่งตามขนาดที่กำหนด
      const newline = source.lastIndexOf("\n", end - 1);
      if (newline >= start + Math.floor(max * 0.4)) end = newline + 1;
    }
    out.push(source.slice(start, end));
    start = end;
  }
  return out;
}
export function buildMessages(topic) {
  const msgs = [];
  for (const section of sectionsOf(topic)) {
    const body = String(section.body ?? "");
    const parts = chunk(body, EMBED_BODY);
    const fullTitle = String(section.title ?? "เอกสาร");
    parts.forEach((description, k) => {
      const suffix = parts.length > 1 ? ` (${k + 1}/${parts.length})` : "";
      const titleLimit = 256 - suffix.length;
      const title = fullTitle.slice(0, titleLimit) + suffix;
      // หนึ่งข้อความต่อหนึ่ง Embed เพื่อไม่ให้ผลรวมหลาย Embed เกิน 6,000 ตัวอักษร
      msgs.push({ embeds: [{ color: COL.blue, title, description }] });
    });
  }
  if (msgs.length) msgs[msgs.length - 1].embeds[0].footer = foot();
  return msgs;
}

// ---------- ซิงก์ลง Discord ----------
const state = async topic => { try { return JSON.parse((await getMeta("doc:" + topic)) || "{}"); } catch { return {}; } };
async function deleteIds(ch, ids) { for (const id of ids || []) { try { await (await ch.messages.fetch(id)).delete(); } catch { /* ข้อความหายไปแล้ว */ } } }

export async function syncDoc(topic, { force = false } = {}) {
  const chId = await getMeta("ch:" + topic);
  if (!chId) return { skipped: true };
  const msgs = buildMessages(topic), hash = sha(JSON.stringify(msgs));
  const st = await state(topic);
  const same = st.ch === chId && Array.isArray(st.ids) && st.ids.length === msgs.length;
  if (!force && same && st.hash === hash) return { unchanged: true, n: msgs.length };
  const ch = await ctx.bot.channels.fetch(chId);
  const out = []; let broken = false;
  for (let k = 0; k < msgs.length; k++) {
    let m = null;
    if (!broken && st.ch === chId && st.ids?.[k]) {
      try { m = await (await ch.messages.fetch(st.ids[k])).edit({ ...msgs[k], content: null }); }
      catch { broken = true; await deleteIds(ch, st.ids.slice(k + 1)); }   // ข้อความถูกลบ: ลบที่เหลือแล้วโพสต์ใหม่ตามลำดับ เพื่อไม่ให้ซ้ำหรือสลับลำดับ
    }
    if (!m) m = await ch.send({ ...msgs[k], allowedMentions: { parse: [] } });
    out.push(m.id);
  }
  if (!broken && st.ch === chId) await deleteIds(ch, (st.ids || []).slice(msgs.length));
  await setMeta("doc:" + topic, JSON.stringify({ ch: chId, ids: out, hash }));
  return { n: out.length, updated: true };
}
export async function removeDoc(topic) {
  const st = await state(topic);
  if (st.ch && st.ids?.length) { try { await deleteIds(await ctx.bot.channels.fetch(st.ch), st.ids); } catch { /* ช่องถูกลบแล้ว */ } }
  await q("delete from meta where k=?", ["doc:" + topic]);
}
export async function syncAll(force = false) {
  const out = [];
  for (const topic of Object.keys(DOC_TOPICS)) {
    try { const r = await syncDoc(topic, { force }); if (!r.skipped) out.push(`${topic}: ${r.unchanged ? "เดิม" : `อัปเดต ${r.n} ข้อความ`}`); }
    catch (e) { out.push(`${topic}: ผิดพลาด ${String(e.message).slice(0, 80)}`); console.error(`docs.sync(${topic}):`, e.message); }
  }
  return out;
}

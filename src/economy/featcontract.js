// สัญญาระบบตลาดการค้าโลกและเศรษฐกิจขยาย ฉบับ 5.0 (แยกจากสัญญาหลัก CONTRACT_VERSION เดิม)
// หลักการ:
//  1) เพิ่มเติมบนระบบเดิม — ฟีเจอร์เดิมทุกอย่างยังคงใช้ได้ สัญญาหลัก v4.0 ยังมีผลเหมือนเดิม
//  2) ผู้ที่ไม่ยอมรับฉบับ 5.0 ใช้คำสั่งใหม่ที่อยู่ภายใต้สัญญานี้ไม่ได้ (/commerce และระบบการค้า/เจรจาใหม่)
//  3) ผู้ที่ยอมรับแล้วจะไม่ทำดีลหรือเจรจากับผู้ที่ยังไม่ยอมรับได้ (กันความขัดแย้งของกติกาใหม่)
//  4) ปฏิเสธได้ และกลับมากดยอมรับใหม่ได้ด้วย /dealterms เสมอ
import { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } from "discord.js";
import { q, dm, COL, foot, getMeta, setMeta, sleep } from "../core/lib.js";

export const FEAT_VERSION = "5.0";
const FEAT_KEY = "feat_rollout_" + FEAT_VERSION;

// ================= เนื้อหาสัญญา (แก้ตัวเลขให้ตรงกับ rules.js) =================
const C = RULES => RULES.commerce;
export const FEAT_PAGES = [
`**สัญญาระบบตลาดการค้าโลกและเศรษฐกิจขยาย · ฉบับที่ ${FEAT_VERSION}** · หน้า 1/7

**หมวด 1 ขอบเขตและสถานะของฉบับนี้**
1.1 ฉบับนี้เป็นสัญญาเพิ่มเติมบนฐานระบบ AWB เดิม ทุกฟีเจอร์และคำสั่งเดิมยังคงทำงานเหมือนเดิม การยอมรับฉบับนี้ไม่ยกเลิกสัญญาหลักฉบับก่อนหน้า
1.2 เนื้อหาทั้งหมดเป็นกลไกสมมุติในโลกโรลเพลย์เท่านั้น ไม่เกี่ยวข้องกับเงิน ตลาด หรือธุรกรรมจริง และไม่ใช่คำแนะนำทางการเงินหรือกฎหมาย
1.3 ระบบใหม่ที่อยู่ภายใต้สัญญานี้ ได้แก่ ตลาดการค้าโลก (\`/commerce\`) การเจรจาต่อรองระหว่างประเทศ คลังเงิน ภาษี ศุลกากร และรายงานเศรษฐกิจโลกเชื่อมโยง
1.4 ผู้เล่นมีสิทธิ์ปฏิเสธสัญญาได้เสมอ และสามารถกลับมากดยอมรับใหม่ภายหลังได้ด้วยคำสั่ง \`/dealterms\``,

`**สัญญาฉบับที่ ${FEAT_VERSION}** · หน้า 2/7

**หมวด 2 ตลาดการค้าโลก (/commerce)**
2.1 เจ้าของประเทศที่ตั้งค่าเศรษฐกิจแล้วสามารถประกาศสินค้าเพื่อขายระหว่างประเทศได้ในตลาดกลาง ระบุได้ครบ: ชื่อสินค้า รายละเอียด/สเปค รูปภาพ (กรอกเป็น URL ลิงก์รูปโดยตรง) หมวดหมู่ หน่วยนับ ราคา (USD ต่อหน่วย) และจำนวนคงเหลือ
2.2 ผู้ขายเลือกได้ว่าจะ **เปิดขาย** หรือ **หยุดขายชั่วคราว** รายการใดก็ได้ และแก้ไขราคา จำนวน รายละเอียด หรือลบรายการได้ตลอดอายุประกาศ
2.3 ผู้ซื้อเสนอซื้อระบุจำนวนและราคาที่เสนอได้ ระบบบันทึกสถานะดีลชัดเจน: เสนอราคา → ตกลงราคา → เซ็นสัญญาสองฝ่าย → ส่งมอบ
2.4 เมื่อส่งมอบสัญญา ระบบบันทึกมูลค่าจริงเข้าเศรษฐกิจของทั้งสองประเทศ: ผู้ขายได้รับเงินและสะสมทุนสำรอง ผู้ซื้อจ่ายเงินและบันทึกการนำเข้า
2.5 ตลาดมีระบบอัตโนมัติแจ้งสินค้าใหม่และโปรโมชั่นลงช่องเฉพาะหัวข้อ (auto channel) เมื่อผู้ดูแลระบบตั้งช่องไว้`,

`**สัญญาฉบับที่ ${FEAT_VERSION}** · หน้า 3/7

**หมวด 3 ความลับของการค้า (secret)**
3.1 ทุกดีลและประกาศสินค้ามีตัวเลือก **ความลับ**: เลือกลับ (secret = จริง) เมื่อไร ระบบจะ **ไม่ประกาศรายการหรือดีลนั้นลงช่องอัตโนมัติใดๆ ทั้งสิ้น** แม้แต่ช่องตลาดสินค้า และจะแสดงเฉพาะคู่สัญญาที่เกี่ยวข้องเท่านั้น
3.2 เลือกไม่ลับ (secret = เท็จ) รายการและดีลที่ส่งมอบแล้วจะถูกประกาศลงช่องหัวข้อ "ตลาดการค้าโลก" ตามปกติ
3.3 ข้อความเจรจาในดีลลับจะถูกเก็บในบันทึกส่วนตัวระหว่างคู่สัญญาและบอทกลางเท่านั้น ผู้ดูแลระบบตรวจสอบได้เฉพาะกรณีข้อพิพาท`,

`**สัญญาฉบับที่ ${FEAT_VERSION}** · หน้า 4/7

**หมวด 4 การเจรจาต่อรอง (สองทางเลือก)**
4.1 **โหมดเจรจาเอง (direct)**: คู่สัญญาเสนอราคา/จำนวน/เงื่อนไขผ่านข้อเสนอซึ่งกันและกันทางข้อความส่วนตัว กดตกลงเมื่อพอใจ แล้วจึงร่วมเซ็นสัญญา
4.2 **โหมดบอทกลาง (bot)**: บอททำหน้าที่ตัวกลางรับ-ส่งข้อความและข้อเสนอราคาใน DM ของทั้งสองฝ่าย และเสนอราคากลาง (จุดกึ่งกลางระหว่างฝ่ายเสนอซื้อกับฝ่ายขาย) ให้พิจารณาโดยอัตโนมัติ ทุกข้อความและราคาในโหมดนี้ถูกบันทึกเป็นบันทึกการเจรจาของดีล
4.3 ทั้งสองโหมดต้องได้รับการยอมรับจากทั้งสองฝ่ายจึงจะตกลงราคาได้ ฝ่ายเดียวไม่สามารถผูกมัดอีกฝ่ายได้
4.4 ดีลหมดอายุอัตโนมัติหากไม่ตกลงภายในระยะเวลาที่ระบบกำหนด และไม่มีผลทางการเงินใดๆ จนกว่าจะเซ็นและส่งมอบ`,

`**สัญญาฉบับที่ ${FEAT_VERSION}** · หน้า 5/7

**หมวด 5 คลังเงิน ภาษี ศุลกากร และเศรษฐกิจโลกที่โยงใยกัน**
5.1 ระบบแยกเงินของรัฐเป็นสองชุดให้เห็นจริง: **เงินคลังสุทธิ** (สะสมจากรายได้ภาษีจริง ไม่รวมเงินกู้และเงินพิมพ์) กับ **เงินสดรวม** (ทุกบัญชีรัฐรวมทั้งเงินกู้และเงินที่พิมพ์)
5.2 ภาษีสรรพากรที่จัดเก็บได้สะสมเป็นรายปี (1 ปี = 4 ไตรมาส) และศุลกากรขาเข้าเก็บจากมูลค่าสินค้านำเข้าที่ส่งมอบจริง เข้าคลังของประเทศผู้นำเข้า
5.3 ทุกดีลส่งออก–นำเข้าจะปรับยอดส่งออก/นำเข้าสะสมปี ทุนสำรอง และกระแสเงินสดของทั้งสองประเทศ เชื่อมโยงสู่รายงาน \`/economy treasury\` และ \`/economy world\`
5.4 รายงานโลกแสดง GDP รวม หนี้สาธารณะรวม ภาษีและศุลกากรรวม และผู้ส่งออก–ผู้นำเข้ารายใหญ่ เพื่อให้เห็นเศรษฐกิจโลกที่โยงใยถึงกัน`,

`**สัญญาฉบับที่ ${FEAT_VERSION}** · หน้า 6/7

**หมวด 6 สิทธิ ข้อจำกัด และผลของการไม่ยอมรับ**
6.1 **ผู้ที่ยังไม่ยอมรับฉบับนี้** จะใช้คำสั่งใหม่ภายใต้สัญญานี้ไม่ได้ (ตลาดการค้าโลก การเจรจาใหม่ และรายงานเศรษฐกิจใหม่บางส่วน) ส่วนคำสั่งเดิมทุกคำสั่งยังใช้ได้ตามปกติ
6.2 **ผู้ที่ยอมรับแล้ว** จะไม่สามารถเปิดดีล เจรจา หรือทำสัญญาการค้ากับประเทศที่เจ้าของยังไม่ยอมรับฉบับนี้ได้ เพื่อไม่ให้ฝ่ายหนึ่งอยู่นอกกติกาใหม่
6.3 คำสั่งตลาดเดิม (\`/trade\` ค้าสมมติ), สงครามค่าเงิน ความร่วมมือ สหภาพ และทุกระบบเดิมไม่ถูกเพิกถอนหรือเปลี่ยนแปลงเส้นทางหลัก การปรับปรุงเพิ่มประสิทธิภาพไม่กระทบกฎเดิม
6.4 การค้าทุกดีลต้องมีประเทศผู้ซื้อและผู้ขายที่ตั้งค่าเศรษฐกิจแล้ว หากฝ่ายใดมีเงินไม่พอชำระ ระบบจะไม่ส่งมอบและคืนสถานะดีล
6.5 ข้อพิพาทจากดีล เจรจา หรือข้อมูลการค้า แจ้งผู้ดูแลระบบพร้อมหมายเลขดีล; การตัดสินของผู้ดูแลระบบเป็นที่สุดในโลกโรลเพลย์`,

`**สัญญาฉบับที่ ${FEAT_VERSION}** · หน้า 7/7

**หมวด 7 การยอมรับและการสิ้นสุด**
7.1 สัญญามีผลเมื่อกดปุ่ม "ยอมรับสัญญาใหม่" ด้วยบัญชีของตนเอง การอ่านอย่างเดียวหรือเงียบไม่ถือเป็นการยอมรับ
7.2 ปุ่ม "ปฏิเสธ" จะบันทึกว่าไม่ยอมรับในขณะนั้น และผู้ใช้สามารถกลับมาใช้ \`/dealterms\` เพื่อกดยอมรับใหม่ได้ตลอดเวลา
7.3 เมื่อผู้ดูแลระบบออกฉบับใหม่ในอนาคต ระบบจะส่งสัญญาฉบับใหม่ให้ยอมรับซ้ำ และฉบับก่อนหน้าสิ้นสุดลงสำหรับคำสั่งใหม่
7.4 สัญญานี้สิ้นสุดลงสำหรับผู้ใช้เมื่อสกุลเงิน/ประเทศถูกยกเลิก หรือเมื่อแจ้งผู้ดูแลระบบเพื่อยุติ โดยไม่กระทบบันทึกดีลที่ส่งมอบแล้ว

กดปุ่มด้านล่างเพื่อยอมรับหรือปฏิเสธสัญญาฉบับที่ ${FEAT_VERSION}`,
];

const row = (...b) => new ActionRowBuilder().addComponents(...b);
const btn = (id, label, style) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);

export function featMessages() {
  return FEAT_PAGES.map((t, k) => {
    const e = new EmbedBuilder().setColor(COL.gold).setDescription(t.slice(0, 4000));
    if (k === 0) e.setTitle("สัญญาระบบตลาดการค้าโลกและเศรษฐกิจขยาย · ฉบับที่ " + FEAT_VERSION);
    if (k === FEAT_PAGES.length - 1) e.setFooter({ text: `ฉบับที่ ${FEAT_VERSION} · กดยอมรับด้วยบัญชีของท่านเอง · สัญญาหลัก v4.0 ยังคงมีผล` });
    return { embeds: [e] };
  });
}

// ================= สถานะการยอมรับ =================
let cache = { t: 0, users: new Set(), codes: new Set() };
export const invalidate = () => { cache.t = 0; };
async function load() {
  if (cache.t > Date.now()) return cache;
  const rs = await q("select f.user_id,c.code from feat_acks f join currencies c on c.owner_id=f.user_id where f.version=? and f.status='accepted'", [FEAT_VERSION]);
  cache = { t: Date.now() + 45000, users: new Set(rs.map(r => r.user_id)), codes: new Set(rs.map(r => String(r.code).toUpperCase())) };
  return cache;
}
export const isFeatSigned = async uid => (await load()).users.has(uid);
export const isCodeFeatSigned = async code => (await load()).codes.has(String(code || "").toUpperCase());

// ตรวจคู่ค้า: คืนข้อความปฏิเสธ หรือ null เมื่อทั้งสองฝ่ายยอมรับแล้ว
export async function pairFeatBlock(aCode, bCode) {
  const c = await load();
  if (!c.codes.has(String(aCode).toUpperCase())) return `ประเทศ ${aCode} ยังไม่ได้ยอมรับสัญญาระบบใหม่ฉบับที่ ${FEAT_VERSION} (/dealterms) จึงทำการค้าไม่ได้`;
  if (bCode && !c.codes.has(String(bCode).toUpperCase())) return `ประเทศ ${bCode} ยังไม่ได้ยอมรับสัญญาระบบใหม่ฉบับที่ ${FEAT_VERSION} จึงไม่สามารถทำสัญญาการค้ากับท่านได้`;
  return null;
}

// คำสั่งใหม่ที่ต้องยอมรับฉบับนี้ก่อนใช้
export const GATED = new Set(["commerce"]);
export const gateText = `ท่านยังไม่ได้ยอมรับสัญญาระบบใหม่ฉบับที่ ${FEAT_VERSION} (ตลาดการค้าโลก/เศรษฐกิจขยาย) จึงใช้คำสั่งนี้ไม่ได้\nใช้ /dealterms เพื่ออ่านสัญญาแล้วกดยอมรับในข้อความส่วนตัวหรือในคำสั่ง`;

// ================= จัดส่งสัญญาย้อนหลัง =================
export async function sendTo(uid, code) {
  const msgs = featMessages();
  msgs[msgs.length - 1].components = [row(btn("fc:y", "ยอมรับสัญญาใหม่", ButtonStyle.Success), btn("fc:n", "ปฏิเสธ", ButtonStyle.Secondary))];
  let ok = true;
  for (let k = 0; k < msgs.length; k++) {
    const sent = await dm(uid, msgs[k], true);
    if (!sent) { ok = false; break; }
    if (k < msgs.length - 1) await sleep(600);
  }
  if (ok) await q("insert or replace into feat_acks (user_id,code,version,status,accepted_at) values (?,?,?,?,datetime('now'))", [uid, code, FEAT_VERSION, "pending"]).catch(() => {});
  return ok;
}
export async function rolloutAll({ force = false } = {}) {
  const cs = await q("select code,owner_id from currencies where owner_id is not null and coalesce(kind,'rp')='rp'");
  let sent = 0, skipped = 0; const fail = [];
  for (const c of cs) {
    const [rowAck] = await q("select status from feat_acks where user_id=? and version=?", [c.owner_id, FEAT_VERSION]);
    if (rowAck && (rowAck.status === "accepted" || (!force && rowAck.status === "pending"))) { skipped++; continue; }
    const ok = await sendTo(c.owner_id, c.code);
    if (ok) sent++; else fail.push(`<@${c.owner_id}>`);
    await sleep(1200);
  }
  invalidate();
  return { sent, skipped, fail, total: cs.length };
}
export async function autoRollout() {
  try {
    if ((await getMeta(FEAT_KEY)) === FEAT_VERSION) return;
    await setMeta(FEAT_KEY, FEAT_VERSION);
    const r = await rolloutAll();
    console.log(`[featcontract] ส่งสัญญาฉบับ ${FEAT_VERSION}: ส่งแล้ว ${r.sent} ข้าม ${r.skipped} ส่งไม่ได้ ${r.fail.length}`);
  } catch (e) { console.error("featcontract.autoRollout:", e.message); }
}
// เตือนผู้ที่ยังไม่ยอมรับ: วันละไม่เกินหนึ่งครั้ง สูงสุด 3 ครั้ง
export async function tick() {
  try {
    const rs = await q(`select c.owner_id,c.code from currencies c where c.owner_id is not null and coalesce(c.kind,'rp')='rp'
      and not exists (select 1 from feat_acks f where f.user_id=c.owner_id and f.version=? and f.status='accepted')`, [FEAT_VERSION]);
    for (const c of rs) {
      const key = "fcrem:" + c.owner_id, st = (await getMeta(key)) || "0:0";
      const [n, last] = st.split(":").map(Number);
      if (n >= 3 || Date.now() - (last || 0) < 86400e3) continue;
      await setMeta(key, `${n + 1}:${Date.now()}`);
      await dm(c.owner_id, { content: `เตือน: ประเทศ **${c.code}** ยังไม่ยอมรับสัญญาระบบใหม่ฉบับที่ ${FEAT_VERSION} จึงใช้ /commerce (ตลาดการค้าโลก) และระบบเจรจาใหม่ไม่ได้ ใช้ /dealterms เพื่ออ่านและกดยอมรับ (คำสั่งเดิมทุกอย่างยังใช้ได้ตามปกติ)` }, true);
      await sleep(700);
    }
  } catch (e) { console.error("featcontract.tick:", e.message); }
}

// ================= คำสั่ง /dealterms =================
export const commands = [
  new SlashCommandBuilder().setName("dealterms").setDescription(`อ่านสัญญาระบบใหม่ฉบับที่ ${FEAT_VERSION} (ตลาดการค้าโลก เจรจา คลังเงิน ภาษี ศุลกากร) และกดยอมรับ`),
];
export async function handle(i, say) {
  if (i.commandName !== "dealterms") return false;
  const signed = await isFeatSigned(i.user.id);
  const [mine] = await q("select code from currencies where owner_id=? and coalesce(kind,'rp')='rp' order by created_at limit 1", [i.user.id]);
  const msgs = featMessages();
  msgs[msgs.length - 1].components = [row(btn("fc:y", "ยอมรับสัญญาใหม่", ButtonStyle.Success), btn("fc:n", "ปฏิเสธ", ButtonStyle.Secondary))];
  const status = signed ? `ท่านยอมรับสัญญาฉบับที่ ${FEAT_VERSION} แล้ว ใช้ /commerce ได้ทันที`
    : mine ? "ท่านยังไม่ได้ยอมรับฉบับนี้ กดปุ่มยอมรับที่หน้าสุดท้าย (สัญญาหลัก v4.0 ยังมีผลแยกต่างหาก)"
      : "ท่านยังไม่มีสกุลเงิน สัญญานี้จะมีผลใช้คำสั่งใหม่เมื่อท่านเป็นเจ้าของประเทศที่ตั้งค่าเศรษฐกิจแล้ว";
  await say({ embeds: msgs[0].embeds, content: `สถานะ: ${status}` });
  for (let k = 1; k < msgs.length; k++) await i.followUp({ ...msgs[k], flags: 64 });
  return true;
}

// ================= ปุ่ม fc:y / fc:n =================
export async function onButton(i, act) {
  await i.deferUpdate().catch(() => {});
  if (act === "y") {
    await q("insert or replace into feat_acks (user_id,code,version,status,accepted_at) values (?,?,?,?,datetime('now'))",
      [i.user.id, (await q("select code from currencies where owner_id=? and coalesce(kind,'rp')='rp' order by created_at limit 1", [i.user.id]))[0]?.code || null, FEAT_VERSION, "accepted"]);
    invalidate();
    await i.editReply({ content: `ยอมรับสัญญาระบบใหม่ฉบับที่ ${FEAT_VERSION} แล้ว · เปิดใช้งาน /commerce (ตลาดการค้าโลก) และระบบเศรษฐกิจขยายได้ทันที`, embeds: [], components: [] }).catch(() => {});
    await dm(i.user.id, { embeds: [new EmbedBuilder().setColor(COL.up).setTitle("ยอมรับสัญญาฉบับใหม่แล้ว")
      .setDescription(`พร้อมใช้คำสั่งใหม่:\n\`/commerce post\` ประกาศสินค้าในตลาดโลก (ใส่รูปเป็น URL สเปค ราคา จำนวนได้)\n\`/commerce offer\` เสนอซื้อและเลือกโหมดเจรจาเอง (direct) หรือให้บอทกลางเจรจา (bot)\n\`/economy treasury\` ดูคลังสุทธิไม่รวมกู้ เงินรวม ภาษีและศุลกากรปีนี้\n\`/economy world\` สรุปเศรษฐกิจโลกเชื่อมโยงกัน\nการค้าลับ (secret) จะไม่ถูกประกาศลงช่องอัตโนมัติ`).setFooter(foot())] }).catch(() => {});
    return true;
  }
  await q("insert or replace into feat_acks (user_id,code,version,status,accepted_at) values (?,?,?,?,datetime('now'))", [i.user.id, null, FEAT_VERSION, "declined"]);
  invalidate();
  await i.editReply({ content: `บันทึกว่าปฏิเสธสัญญาฉบับที่ ${FEAT_VERSION} ไว้ชั่วคราว · คำสั่งเดิมทุกอย่างยังใช้ได้ปกติ และท่านสามารถกลับมากดยอมรับใหม่ได้ด้วย /dealterms เมื่อพร้อม`, embeds: [], components: [] }).catch(() => {});
  return true;
}

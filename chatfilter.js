// ด่านคัดกรอง "คุยเล่น/นอกบทบาท" ก่อนสกัดประเด็น
// เหตุผล: คำพูดติดปาก เช่น "เออลืมเลย" เคยถูกตีความเป็นเหตุการณ์ในโลกจนค่าเงินตกผิดปกติ
// ลำดับ: (1) กรองข้อความสั้น/ไร้เนื้อหาด้วยกฎ (2) ให้ AI แยกเหตุการณ์ในโลกออกจากคุยเล่น (ไม่แน่ใจ = คุยเล่น)
import { askGemini, sleep } from "./lib.js";

const FILLER = /^(?:5{2,}\+*|ฮ่า+|ฮา+|เออ+|อ่า+|อ๋อ+|อืม+|เอ่อ+|หึ+|โอเค|ok|okay|ได้|ครับ|ค่ะ|คับ|จ้า|จ้ะ|ลืมเลย|เออลืมเลย|จริงดิ|เหรอ|หรอ|ขอบคุณ|ขอบใจ|555)+$/i;
export function substantive(text) {
  const t = String(text || "").replace(/<[@#:&][^>]*>/g, "").replace(/https?:\/\/\S+/g, "").replace(/[\p{Extended_Pictographic}\s.,!?~…"'()\-_+*]+/gu, "");
  return t.length >= 4 && !FILLER.test(t);
}

const promptChat = lines => `คุณคือผู้คัดกรองข้อความของห้องโรลเพลย์ งานเดียวของคุณคือแยก "เหตุการณ์ในโลกโรลเพลย์" ออกจาก "การคุยเล่น/นอกบทบาท" ก่อนที่ระบบจะนำไปคำนวณอัตราแลกเปลี่ยน ความผิดพลาดที่ร้ายแรงที่สุดคือการตีความคำพูดติดปากเป็นเหตุการณ์จริง จนค่าเงินเปลี่ยนโดยไม่สมควร

เหตุการณ์ในโลก (ic): การประกาศ ลงนาม ตัดสินใจ หรือลงมือของประเทศ รัฐบาล องค์กร หรือบุคคลในบทบาท ที่มีสาระทางเศรษฐกิจ การเมือง การค้า การทหาร ภัยพิบัติ หรือการเงิน และระบุผู้กระทำหรือประเทศ/สกุลเงินที่เกี่ยวข้องได้
- ข่าว/ประกาศที่มีผู้กระทำ การตัดสินใจ มาตรการ กฎหมาย นโยบาย เหตุการณ์ทางทหาร หรือผลต่อเศรษฐกิจชัดเจน ต้องจัดเป็น ic แม้ไม่ได้ระบุร้อยละหรือค่าเงินโดยตรง
คุยเล่น (ไม่ต้องรายงาน): ทักทาย หัวเราะ คำอุทาน คำพูดติดปาก ("เออลืมเลย" "ช่างมัน" "พังแล้ว" "ตายแล้ว" "ไม่เอาแล้ว" ที่ไม่ได้พูดถึงเรื่องในโลก) คำถามเรื่องกติกา/ระบบ/บอท การนัดเวลา การคุยนอกบทบาท มุกตลก ข้อความสั้นที่ไม่มีเนื้อหาเหตุการณ์ และการพูดถึงสิ่งที่ผู้พิมพ์ลืมหรือพลาดในชีวิตจริง
กติกา:
- ไม่แน่ใจ ให้ถือเป็นคุยเล่น
- คำเชิงอารมณ์ เช่น ลืม เลิก พัง ล่ม ไม่ใช่เหตุการณ์ เว้นแต่ระบุเรื่องในโลกอย่างชัดเจน
- ข้อความตอบกลับ (ตอบ #n) ให้ตัดสินจากความหมายรวมกับข้อความที่ถูกตอบ
- ข้อความที่ไม่ใช่เหตุการณ์ แต่จำเป็นต่อการเข้าใจข้อความ ic ที่ตอบอยู่ ให้ใส่ใน ctx

ข้อความ:
${lines}

ตอบเป็น JSON object เดียว: {"ic":[เลขข้อความที่เป็นเหตุการณ์ในโลก],"ctx":[เลขข้อความบริบทที่จำเป็น]}`;

export async function classifyChat(items) {
  const keep = new Set();
  let first = true;
  for (let k = 0; k < items.length;) {
    let size = 0, chunk = [];
    while (k < items.length && chunk.length < 80 && size < 9000) { chunk.push(items[k]); size += items[k].text.length; k++; }
    if (!first) await sleep(7000);
    first = false;
    const o = await askGemini(promptChat(chunk.map(i => i.text).join("\n")));
    const valid = new Set(chunk.map(i => i.n));
    for (const key of ["ic", "ctx"]) for (const n of Array.isArray(o[key]) ? o[key] : []) if (valid.has(Number(n))) keep.add(Number(n));
  }
  return keep;
}

// รับผลจาก collect() คืน story/react ที่ผ่านการคัดกรองแล้ว (เลขข้อความเดิมไม่ถูกเปลี่ยน)
export async function filterInput(raw) {
  const pre = raw.items.filter(it => it.keepAlways || substantive(it.content));
  // ประกาศเชิงนโยบาย/เหตุการณ์สำคัญไม่ควรถูกตัวกรองบทสนทนาตัดทิ้งเพียงเพราะ AI ไม่แน่ใจ
  const highSignal = it => /(รัฐประหาร|ยึดอำนาจ|สงคราม|รุกราน|คว่ำบาตร|มาตรการ|นโยบาย|กฎหมาย|พระราชโองการ|คำสั่งรัฐบาล|ธนาคารกลาง|ผิดนัดชำระหนี้|ปิดพรมแดน|ขึ้นภาษี|ลดภาษี|ประกาศ.{0,25}(?:ภาวะฉุกเฉิน|ยุบสภา|เลือกตั้ง|ปิด|ระงับ)|รัฐสภา.{0,20}(?:ผ่าน|รับรอง))/i.test(String(it.content || ""));
  const forced = new Set(pre.filter(it => it.keepAlways || highSignal(it)).map(it => it.n));
  const toCheck = pre.filter(it => !forced.has(it.n));
  const keep = toCheck.length ? await classifyChat(toCheck) : new Set();
  const kept = pre.filter(it => forced.has(it.n) || keep.has(it.n));
  return { ...rebuild({ kept, rlItems: raw.rlItems }, new Set()), kept, rlItems: raw.rlItems, count: { ...raw.count, kept: kept.length, chat: raw.items.length - kept.length } };
}

// สร้าง story/react ใหม่โดยตัดข้อความที่ถูกนำไปใช้แล้ว (เช่น ใช้ประเมินการแก้ไขสถานการณ์) เพื่อไม่ให้ใช้ซ้ำ
export function rebuild(inp, used) {
  const kept = inp.kept.filter(i => !used.has(i.n)), valid = new Set(kept.map(i => i.n));
  return {
    story: kept.map(i => i.text).join("\n").slice(-40000),
    react: inp.rlItems.filter(r => valid.has(r.n)).slice(0, 40).map(r => r.text).join("\n"),
    valid,
  };
}

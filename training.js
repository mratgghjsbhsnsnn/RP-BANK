// ระบบอบรมบังคับก่อนใช้คำสั่ง RP-BANK
// ผู้ใช้ทั่วไปต้องเรียนครบทุกบทและผ่านแบบทดสอบก่อน ระบบจึงปลดล็อกคำสั่ง
// ห้องเรียนเป็น Private Thread และการจำลองไม่เขียนผลไปยังระบบเศรษฐกิจจริง
import {
  SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle,
  ModalBuilder, TextInputBuilder, TextInputStyle, ChannelType, MessageFlags,
} from "discord.js";
import { q, getMeta, setMeta, isBotOwner, foot } from "./lib.js";
import { parseDiscordIdSet, isTrainingBypassed, requiresTraining } from "./training-policy.js";

const BLUE = 0x1a73e8, GREEN = 0x137333, GOLD = 0xf9ab00, RED = 0xc5221f;
const TRAINING_ADMIN_IDS = parseDiscordIdSet(process.env.ADMIN_USER_IDS, process.env.TRAINING_BYPASS_USER_IDS);
export function isTrainingExempt(value) {
  const id = typeof value === "string" ? value : value?.user?.id;
  return isTrainingBypassed(id, TRAINING_ADMIN_IDS, new Set(isBotOwner(id) ? [String(id)] : []));
}
const ownerSetFor = userId => new Set(isBotOwner(userId) ? [String(userId)] : []);
export function requiresTrainingForUser(commandName, userId, passed) {
  return requiresTraining(commandName, userId, passed, TRAINING_ADMIN_IDS, ownerSetFor(userId));
}
export async function isAccessBlocked(commandName, userId) {
  // ตัดคำสั่งข้อยกเว้น/ผู้ดูแลก่อนเรียก D1 เพื่อลดการอ่านฐานข้อมูลที่ไม่จำเป็น
  if (!requiresTraining(commandName, userId, false, TRAINING_ADMIN_IDS, ownerSetFor(userId))) return false;
  return !(await hasPassed(userId));
}
export async function hasPassed(userId) {
  if (!userId) return false;
  return !!(await q("select 1 as ok from training_completions where user_id=? limit 1", [String(userId)]))[0];
}

const LESSONS = [
  {
    title: "เริ่มต้นใช้งานและกติกาหลัก",
    body: "**เป้าหมายของระบบ**\nRP-BANK เป็นระบบธนาคารและตลาดค่าเงินของโลกโรลเพลย์ ข้อมูลที่ผู้เล่นประกาศในห้อง RP เป็นวัตถุดิบให้ระบบตรวจสอบและวิเคราะห์ ไม่ใช่ทุกข้อความจะทำให้ค่าเงินเปลี่ยนทันที\n\n**เริ่มใช้งานครั้งแรก**\n1. พิมพ์ `/learn` ในห้องข้อความของเซิร์ฟเวอร์หลัก ระบบจะสร้าง Private Thread ส่วนตัวให้\n2. อ่านบทเรียนตามลำดับ กดปุ่มใต้บทเรียนเพื่อทำแบบทดสอบประจำบท หากตอบผิดจะมีคำอธิบายและให้ลองอีกครั้ง\n3. ในบททดลอง ให้ส่งตัวอย่างข้อความของตนเองและกดดูการจำลองครบทั้ง 6 ขั้นตอน การทดสอบนี้ไม่แตะข้อมูลจริง\n4. เมื่อเรียนครบ 13 บท จะสอบท้ายหลักสูตร 8 ข้อ ต้องได้อย่างน้อย 6 ข้อ (75%)\n5. เมื่อผ่าน ระบบบันทึกผล ปลดล็อกคำสั่งและมอบยศ `ผ่านการอบรม` หากบอทมีสิทธิ์ Manage Roles\n6. หลังผ่านแล้วจึงใช้ `/terms` อ่านและยอมรับสัญญาเมื่อได้รับคำขอ และ `/region pick` เลือกภูมิภาคตามที่ระบบกำหนด\n\n**ข้อควรจำ**: ก่อนผ่านการอบรม ใช้คำสั่งอื่นไม่ได้ ยกเว้นผู้ดูแลที่ระบุ ID ไว้ใน Render และเจ้าของบอท ห้ามส่งข้อมูลปลอมเพื่อหวังปั่นค่าเงิน ห้ามสวมรอยเป็นผู้แทน และห้ามกดรับข้อเสนอที่ไม่เข้าใจ",
    question: "หลังเริ่มใช้งาน ควรทำอะไรเพื่อให้เข้าใจข้อตกลงและตั้งค่าพื้นฐาน?",
    choices: ["ยอมรับ /terms และเลือกภูมิภาคตามที่ระบบกำหนด", "เริ่มซื้อขายทันที", "ส่งข้อความซ้ำหลายห้องเพื่อให้ระบบเห็น"], answer: 0,
    explain: "ต้องอ่านสัญญาและตั้งค่าพื้นฐานก่อน คำสั่งหลายระบบจะตรวจเงื่อนไขเหล่านี้ก่อนอนุญาตให้ทำงาน",
  },
  {
    title: "การเปิดสกุลเงินประเทศของตนเอง",
    body: "**คำสั่งหลัก: `/createcurrency`**\nใช้สำหรับยื่นคำขอเปิดสกุลเงินประเทศของตนเอง เมื่อเรียกคำสั่ง Discord จะแสดงช่องให้กรอกทีละช่อง\n1. `code` รหัสภาษาอังกฤษ 3 ตัว ต้องไม่ซ้ำ เช่น `ABC`\n2. `name` ชื่อสกุลเงิน เช่น `Aster Dollar`\n3. `country` ชื่อประเทศ เช่น `Asteria`\n4. `usd` มูลค่าเริ่มต้นของ **1 หน่วยสกุลเงินนั้นเมื่อเทียบเป็น USD** เช่น `0.25` หมายถึง 1 ABC = 0.25 USD\n\n**หลังส่งคำขอ**\n1. ตรวจว่าบอทตอบว่าส่งสัญญาทาง DM แล้วหรือไม่\n2. เปิดข้อความส่วนตัวจากบอท อ่านรหัส ชื่อ ประเทศ อัตราเริ่มต้น และเงื่อนไขให้ครบ\n3. หากข้อมูลถูกต้อง กดปุ่มยอมรับสัญญาด้วยบัญชีเจ้าของเอง หากไม่ถูกต้องอย่ากดยอมรับ ให้ติดต่อผู้ดูแล\n4. หลังยอมรับแล้วตรวจด้วย `/mycurrency` และ `/rate` ตามรหัส เช่น `/rate ABC`\n\n**โควตาเจ้าของ**: สกุลเงินประเทศ 1 สกุล และสกุลเงินสหภาพไม่เกิน 2 สกุล แยกตามประเภท ไม่ใช่รวมทั้งหมดเพียงหนึ่งสกุล การส่งคำขอซ้ำไม่ทำให้อนุมัติเร็วขึ้น",
    question: "หลัง `/createcurrency` ส่งคำขอแล้ว ขั้นตอนใดทำให้สกุลเงินเปิดใช้งาน?",
    choices: ["รอให้คนอื่นกดแทน", "เจ้าของตรวจและกดยอมรับสัญญาที่ส่งทาง DM", "ส่งคำสั่งเดิมซ้ำหลายครั้ง"], answer: 1,
    explain: "เจ้าของต้องยอมรับสัญญาด้วยตนเอง การส่งคำขออย่างเดียวไม่เปิดใช้งานสกุลเงิน",
  },
  {
    title: "ห้อง RP และการส่งข้อความให้ระบบอ่าน",
    body: "**ส่งข้อความที่ไหน?**\nใช้ห้องที่ผู้ดูแลกำหนดให้เป็นแหล่งข้อมูล RP เท่านั้น (ห้องที่ระบบไม่ได้รับอนุญาตให้อ่านจะไม่ถูกนำไปวิเคราะห์) คำสั่ง `/situation` ใช้ส่งสถานการณ์ผ่านแบบฟอร์ม `text` แต่ถ้าระบบกำหนดให้ติดตามข้อความในห้อง RP ให้ส่งในห้องนั้นตามปกติ\n\n**โครงสร้างข้อความที่แนะนำ**\n1. ประเทศ/หน่วยงาน: ใครเป็นผู้ดำเนินการ\n2. เหตุการณ์: ทำอะไร ที่ไหน และเมื่อใด\n3. รายละเอียด: งบประมาณ ปริมาณ หน่วย หรือจำนวนที่ตรวจสอบได้\n4. แหล่งเงิน/ทรัพยากร: ใช้งบเดิม กู้เงิน เก็บภาษี หรือเงินลงทุนจากที่ใด\n5. ผลลัพธ์: ส่งผลต่อการผลิต การส่งออก การจ้างงาน รายได้รัฐ หนี้ หรือความเชื่อมั่นอย่างไร\n6. สถานะ: ดำเนินการแล้ว กำลังดำเนินการ หรือเป็นเพียงแผน\n\n**ตัวอย่างรูปแบบ**\n`รัฐบาลประเทศ A อนุมัติงบประมาณ 2,000 ล้าน USD จากงบลงทุนเดิม เพื่อขยายท่าเรือ คาดว่าจะเพิ่มกำลังขนส่งสินค้า 15% เมื่อโครงการแล้วเสร็จใน RP ไตรมาสที่ 3`\n\nอย่าส่งข้อความเดียวกันซ้ำเพื่อหวังเพิ่มน้ำหนัก ระบบมีการตรวจข้อความซ้ำและการวิเคราะห์อาจรวมข้อความที่เกี่ยวข้องเข้าด้วยกัน",
    question: "ข้อความแบบใดช่วยให้ระบบวิเคราะห์ได้ชัดที่สุด?",
    choices: ["พิมพ์ว่าเศรษฐกิจดีขึ้น โดยไม่ให้รายละเอียด", "ส่งข้อความเดิมซ้ำสิบครั้ง", "ระบุประเทศ เหตุการณ์ ข้อมูลเชิงปริมาณ และผลทางเศรษฐกิจ"], answer: 2,
    explain: "ข้อมูลที่ระบุแหล่งที่มา ตัวเลข และผลต่อเศรษฐกิจช่วยให้ตรวจสอบได้ดีกว่าคำกล่าวกว้าง ๆ หรือการส่งซ้ำ",
  },
  {
    title: "ทดลองส่งข้อความจำลอง",
    simulation: true,
    body: "บทนี้จะให้คุณส่งข้อความตัวอย่างในหน้าต่างทดสอบส่วนตัว เพื่อดูว่าระบบรับข้อมูลและแยกประเด็นอย่างไร\n\n**วิธีทำ**\n1. กดปุ่ม “ส่งข้อความจำลอง”\n2. เขียนตัวอย่าง RP สั้น ๆ เช่น ประเทศประกาศลงทุนสร้างท่าเรือและระบุงบประมาณ\n3. ส่งแบบฟอร์ม ระบบจะเปิดลำดับการจำลองให้ดูทีละขั้น\n4. กด “ขั้นตอนถัดไป” เพื่ออ่านการรับข้อความ การแยกประเด็น และการประเมิน\n\n**ข้อสำคัญ**: ข้อความนี้อยู่ในห้องอบรมเท่านั้น ไม่ถูกส่งไปยังห้อง RP ไม่สร้างเหตุการณ์จริง ไม่เรียกวิเคราะห์จริง และไม่เปลี่ยนอัตราแลกเปลี่ยน",
    question: "ข้อความที่กรอกในหน้าทดสอบนี้จะส่งผลต่อค่าเงินจริงหรือไม่?",
    choices: ["ไม่ส่งผล เป็นตัวอย่างจำลองในห้องอบรมเท่านั้น", "เปลี่ยนค่าเงินทันที", "ส่งประกาศไปทุกประเทศ"], answer: 0,
    explain: "เป็นการเรียนรู้แบบไม่เปลี่ยนข้อมูลระบบจริง การวิเคราะห์และผลทางเศรษฐกิจจริงเกิดจากกระบวนการปกติในระบบ RP",
  },
  {
    title: "ระบบวิเคราะห์ทำงานอย่างไร",
    body: "**ลำดับโดยสรุปของระบบจริง**\n1. รับข้อความจากช่องที่อนุญาต และตรวจ ID ข้อความเพื่อป้องกันการบันทึกซ้ำ\n2. คัดกรองข้อความที่ไม่เกี่ยวข้องหรือไม่เหมาะกับการวิเคราะห์\n3. แยกประเด็น เหตุการณ์ ประเทศต้นทาง ประเทศที่ได้รับผลโดยตรงและทางอ้อม\n4. ตรวจข้อมูลเศรษฐกิจเดิม ประวัติการเปลี่ยนแปลง และบริบทของประเทศ\n5. ประเมินผลดี/ผลเสีย ความน่าเชื่อถือ ขนาดผลกระทบ และระยะเวลาของผล\n6. คำนวณผลต่อสกุลเงินภายใต้เพดานและกฎที่กำหนด\n7. บันทึกผลและประวัติ แล้วอัปเดตรายงาน/กระดานที่เกี่ยวข้อง\n\n**อย่าตีความว่า** ทุกข้อความต้องทำให้ค่าเงินขึ้นหรือลง การวิเคราะห์อาจสรุปว่าไม่มีผลชัดเจน หรือข้อมูลยังไม่เพียงพอได้",
    question: "หากข้อความหนึ่งไม่มีหลักฐานหรือผลกระทบทางเศรษฐกิจชัดเจน ระบบควรทำอย่างไร?",
    choices: ["ปรับค่าเงินขึ้นให้เสมอ", "ประเมินตามหลักฐาน และอาจสรุปว่าไม่มีผลชัดเจน", "สุ่มประเทศที่ได้ผล"], answer: 1,
    explain: "ระบบควรยึดข้อมูลและหลักฐาน ไม่จำเป็นต้องเปลี่ยนค่าเงินทุกครั้งที่มีข้อความ",
  },
  {
    title: "ปฏิกิริยาและน้ำหนักของผู้มีส่วนร่วม",
    body: "**ปฏิกิริยาไม่ได้มีน้ำหนักเท่ากันทุกคน**\nระบบมีน้ำหนักตามบทบาทที่ยืนยันไว้ เช่น เจ้าของสกุลเงิน เจ้าหน้าที่รัฐ ผู้แทน และผู้เล่นทั่วไป (น้ำหนักพื้นฐานในระบบปัจจุบัน: เจ้าของ 3, เจ้าหน้าที่รัฐ 2, ผู้แทน 1, บุคคลทั่วไป 0.2)\n\n1. ผู้แทนต้องได้รับการยืนยันจากระบบก่อน เช่น ผ่านคำสั่ง `/rep` โดยผู้ดูแล\n2. ปฏิกิริยาสนับสนุน/คัดค้านเป็นข้อมูลประกอบ ไม่ใช่คำสั่งให้เปลี่ยนค่าเงินโดยตรง\n3. ห้ามใช้บัญชีหลายบัญชีหรือชวนกดปฏิกิริยาซ้ำเพื่อหลอกระบบ\n4. หากมีข้อสงสัยเรื่องผลวิเคราะห์ ดู `/audit why` หรือยื่นข้อโต้แย้งตามระบบที่เปิดให้ใช้",
    question: "การกด ✅ จำนวนมากทำให้ค่าเงินเพิ่มขึ้นโดยอัตโนมัติหรือไม่?",
    choices: ["ใช่ ทุกครั้ง", "ไม่ใช่ เป็นเพียงข้อมูลประกอบตามน้ำหนักและบริบท", "ใช่ เฉพาะคนทั่วไป"], answer: 1,
    explain: "ปฏิกิริยามีผลเป็นข้อมูลสนับสนุน/คัดค้านตามน้ำหนัก แต่ระบบยังต้องประเมินหลักฐานและปัจจัยอื่น",
  },
  {
    title: "อ่านค่าเงินและตลาด",
    body: "**คำสั่งที่ใช้บ่อย**\n- `/rate` ดูอัตราและแนวโน้มของหนึ่งสกุลหรือหลายสกุล ใช้ `ALL` เพื่อดูทั้งตลาด\n- `/market` ดูภาพรวมตลาด\n- `/convert` คำนวณแปลงจำนวนเงินระหว่างสองสกุล\n- `/currencies` ค้นหาทะเบียนสกุลเงิน\n- `/history` ดูประวัติและกราฟ\n- `/audit code` ดูประวัติการเปลี่ยนแปลงของสกุลเงิน\n\nอัตราของระบบอ้างอิง USD เป็นหน่วยกลาง ค่าเงินที่แสดงเป็นอัตราต่อ 1 หน่วยของสกุลนั้น อย่าสับสนกับจำนวนหน่วยที่เท่ากับ 1 USD และตรวจวัน/รอบของข้อมูลก่อนนำไปอ้างอิง",
    question: "ต้องการดูอัตราปัจจุบันและแนวโน้มของ ABC ควรใช้คำสั่งใด?",
    choices: ["/rate ABC", "/coop cancel", "/trade close"], answer: 0,
    explain: "ใช้ `/rate` ตามด้วยรหัสสกุลเงินที่ต้องการดู",
  },
  {
    title: "ข้อเสนอความร่วมมือระหว่างประเทศ",
    body: "**คำสั่ง `/coop` สำหรับความร่วมมือระหว่างประเทศ**\nก่อนใช้ต้องเป็นเจ้าของสกุลเงินประเทศที่ยังใช้งานได้ ไม่ล็อก และมีมูลค่า\n1. เรียก `/coop propose`\n2. `target` ใส่รหัสสกุลเงินประเทศปลายทาง เช่น `XYZ`\n3. `kind` เลือกประเภท เช่น การค้า พันธมิตรเศรษฐกิจ ความช่วยเหลือ การร่วมลงทุน หรือความมั่นคง\n4. `detail` เขียนสิ่งที่ทั้งสองฝ่ายจะทำให้ชัดเจน ไม่เกิน 500 ตัวอักษร\n5. `size` เลือกเล็ก/ปานกลาง/ใหญ่ ให้เหมาะกับขอบเขตจริง\n6. ส่งคำสั่งแล้วใช้ `/coop list` ตรวจรายการและเลข ID\n7. เจ้าของประเทศปลายทางจะได้รับข้อเสนอทาง DM และเป็นผู้ตัดสินใจกดยอมรับหรือปฏิเสธเอง\n8. หากเป็นผู้เสนอและต้องการถอน ให้ใช้ `/coop cancel` แล้วใส่ `id` จาก `/coop list` ได้เฉพาะรายการที่ยังรอการตอบรับ\n\nข้อเสนอจะมีผลเมื่ออีกฝ่ายตอบรับเท่านั้น การประกาศฝ่ายเดียวไม่ถือเป็นข้อตกลง และไม่ทำให้ค่าเงินเปลี่ยนทันที",
    question: "เมื่อส่งข้อเสนอความร่วมมือแล้ว จะมีผลเมื่อใด?",
    choices: ["ทันทีที่ผู้เสนอส่ง", "เมื่ออีกฝ่ายตอบรับข้อเสนอ", "เมื่อมีคนกดไลก์"], answer: 1,
    explain: "ข้อเสนอจะมีผลเมื่อฝ่ายเป้าหมายตอบรับตามขั้นตอน",
  },
  {
    title: "สหภาพและทะเบียนสมาชิก",
    body: "**สร้างสกุลเงินรวม/สหภาพ**\n1. เจ้าของเรียก `/union create`\n2. `code` ใส่รหัสสกุลเงินรวม 3 ตัวที่ยังไม่ถูกใช้\n3. `name` ใส่ชื่อสกุลเงินรวม\n4. `region` ใส่ชื่อสหภาพ ทวีป หรือกลุ่มประเทศ\n5. `usd` ใส่อัตราเริ่มต้นต่อ 1 หน่วยเป็น USD\n6. `type` เลือกประเภทตามตัวเลือกที่แสดง (ถ้าไม่เลือกจะใช้ค่าเริ่มต้นของระบบ)\n7. เปิด DM อ่านสัญญาและกดยอมรับเอง เมื่อเปิดใช้แล้วตรวจด้วย `/union info` หรือ `/union list`\n\n**เพิ่มประเทศสมาชิก**\n1. เจ้าของสหภาพเรียก `/union member add`\n2. `code` ใส่รหัสสกุลเงินรวม เช่น `XYZ`\n3. `user` เลือกบัญชี Discord ของผู้แทนประเทศสมาชิก\n4. `country` ใส่ชื่อประเทศ\n5. `currency` ใส่รหัสสกุลเงินประเทศ หากประเทศนั้นมีสกุลเงินอยู่ในระบบ (ไม่บังคับ)\n6. `weight` ใส่น้ำหนักเสียง 0.1–10 (ไม่กรอกจะใช้ 1)\n7. ก่อนเพิ่ม สมาชิกต้องยอมรับสัญญาฉบับปัจจุบัน และประเทศที่เชื่อมสกุลเงินต้องผ่านเงื่อนไขของระบบ\n8. ใช้ `/union member list code:XYZ` ตรวจสอบรายชื่อ และ `/union info code:XYZ` ดูภาพรวม\n\n**ดูแลสมาชิกและมติ**: ใช้ `/union member edit` แก้ชื่อประเทศ/สกุลเงิน/น้ำหนัก, `/union member remove` ถอดสมาชิก, `/union leave` ถอนตัวเอง, `/union propose` เสนอข้อความให้โหวต และ `/union votes` ดูผลโหวต\n\n**ยศสมาชิก**: เมื่อเพิ่ม/ถอดสมาชิก ระบบจะซิงก์ยศสหภาพและยศสมาชิกส่วนกลางที่ผู้ดูแลตั้งค่าไว้โดยอัตโนมัติ",
    question: "เจ้าของสหภาพต้องใช้คำสั่งใดเพื่อเพิ่มประเทศสมาชิก?",
    choices: ["/union member add", "/createcurrency", "/rate"], answer: 0,
    explain: "ใช้ `/union member add` เพื่อบันทึกสมาชิกในทะเบียนและให้ระบบซิงก์ยศที่เกี่ยวข้อง",
  },
  {
    title: "บัญชีเทรดจำลองและการจัดการความเสี่ยง",
    body: "**เริ่มจากอ่านกติกาก่อน**\n1. `/trade rules` อ่านเงินตั้งต้น ค่าธรรมเนียม ข้อจำกัด การล็อกสินทรัพย์ และมาตรการป้องกันการโกง\n2. `/trade register` เปิดบัญชีเทรดจำลอง (ไม่มีช่องกรอก)\n3. `/trade buy` กรอก `code` เป็นรหัสสกุลเงินที่ต้องการซื้อ และ `usd` เป็นจำนวน USD จำลองที่ต้องการใช้ซื้อ ตรวจยอดเงินและราคาก่อนส่ง\n4. `/trade sell` กรอก `code` และเลือกใส่ `qty` เป็นจำนวนหน่วยที่จะขาย หรือเปิด `all` เพื่อขายทั้งหมดที่ขายได้ ตรวจให้แน่ใจว่าไม่ได้ระบุจำนวนขัดกัน\n5. `/trade portfolio` ดูเงินสด สินทรัพย์ที่ถือ มูลค่าปัจจุบัน และกำไร/ขาดทุน\n6. `/trade history` ตรวจรายการซื้อขายย้อนหลัง และ `/trade leaderboard` ดูอันดับผลตอบแทน\n7. `/trade close` ปิดบัญชีได้เมื่อขายสินทรัพย์ทั้งหมดตามเงื่อนไขแล้ว\n\nการเทรดนี้เป็นระบบจำลองภายใน RP ไม่ใช่บัญชีเงินจริง เจ้าของสกุลเงินไม่สามารถเทรดสกุลของตนเองได้ และการซื้อขายไม่ใช่กลไกเปลี่ยนอัตราแลกเปลี่ยนของระบบ",
    question: "ก่อนเริ่มซื้อขายควรอ่านอะไร?",
    choices: ["อ่าน `/trade rules` และตรวจเงื่อนไขบัญชี", "ซื้อจำนวนมากทันที", "ใช้ `/setrate`"], answer: 0,
    explain: "อ่านกติกาก่อนเพื่อทราบข้อจำกัดและวิธีใช้บัญชีอย่างถูกต้อง",
  },
  {
    title: "เศรษฐกิจประเทศ คลัง ภาษี และรายงาน",
    body: "**ตั้งค่าพื้นฐานประเทศด้วย `/economy setup`**\n1. เลือก `preset` ลักษณะประเทศให้ใกล้เคียงประเทศของตนที่สุด\n2. หากต้องการแทนค่าพรีเซ็ต ใส่ `population` ประชากร และ `income` รายได้ต่อหัวต่อปีเป็น USD\n3. ใส่ `tax` รายได้รัฐเป็นเปอร์เซ็นต์ GDP และ `debt` หนี้สาธารณะเริ่มต้นเป็นเปอร์เซ็นต์ GDP หากทราบ\n4. ใส่สัดส่วน `agri` ภาคเกษตร และ `industry` ภาคอุตสาหกรรมให้สมเหตุสมผล\n5. เลือก `government` และกรอก `capital` เมืองหลวงได้\n6. เรียก `/economy overview` เพื่อตรวจ GDP ประชากร รายได้ต่อหัว หนี้ การเติบโต และตัวชี้วัดอื่น\n\n**งบประมาณ**: `/economy budget` ใช้ `tax` รายได้รัฐ % GDP, `spend` รายจ่ายรัฐ % GDP และสัดส่วนงบ `education`, `health`, `infrastructure`, `defense`, `welfare`, `admin` แต่ละสัดส่วนเป็นเปอร์เซ็นต์ ตรวจให้ยอดสัดส่วนเหมาะสมก่อนส่ง เปลี่ยนได้ไตรมาสละครั้ง (12 ชั่วโมงจริง)\n\n**ดูเงินคลัง**: `/economy treasury` ดูภาพรวมสุทธิ ส่วน `/treasury` มีคำสั่งย่อย เช่น `report`, `mine`, `fill`, `money`, `draw`, `deposit`, `withdraw`, `transfer` ให้อ่านคำอธิบายแต่ละช่องก่อนยืนยัน โดย `draw` เป็นการเบิกเงินจริงในระบบ RP และจะถูกหักจากคลังทันที\n\nตัวเลขต้องใช้หน่วยและช่วงเวลาที่ถูกต้อง แยกรายได้กับรายจ่าย และอย่ากรอกยอดเดิมซ้ำเป็นยอดใหม่",
    question: "การกรอกข้อมูลภาษีและงบประมาณควรทำอย่างไร?",
    choices: ["ใช้ตัวเลขพร้อมหน่วยและช่วงเวลาให้ชัดเจน", "รวมรายรับกับรายจ่ายเป็นยอดเดียว", "กรอกตัวเลขสุ่ม"], answer: 0,
    explain: "ข้อมูลการคลังต้องแยกรายการ ใช้หน่วยและช่วงเวลาที่ชัดเจนเพื่อป้องกันการนับซ้ำหรือเข้าใจผิด",
  },
  {
    title: "การแจ้งเตือน ประวัติ และการขอความช่วยเหลือ",
    body: "**ตรวจสอบก่อนแจ้งปัญหา**\n1. `/mycurrency` ตรวจข้อมูลและสถานะของตนเอง\n2. `/audit code` หรือ `/audit why` ตรวจว่าอัตราเปลี่ยนเมื่อใดและเพราะอะไร\n3. `/events` ดูเหตุการณ์ที่เกี่ยวข้อง\n4. `/alert add` ตั้งการแจ้งเตือนราคา และใช้ `/alert list` หรือ `/alert remove` จัดการ\n5. `/dispute submit` ใช้ยื่นข้อสงสัย/อุทธรณ์เมื่อข้อมูลหรือผลวิเคราะห์อาจผิด\n6. หากคำสั่ง error ให้เก็บข้อความ error, เวลา, trace ID และคำสั่งที่ใช้ส่งให้ผู้ดูแล ห้ามส่ง Token หรือ Secret ในแชต\n\nอย่าลองคำสั่งแอดมิน เช่น `/setrate`, `/delcurrency`, `/roles` หากไม่มีสิทธิ์ เพราะสงวนไว้สำหรับผู้ดูแล",
    question: "เมื่อพบว่าค่าเงินเปลี่ยนผิดปกติ ควรเริ่มตรวจจากอะไร?",
    choices: ["ใช้ `/audit why` และตรวจประวัติ/เหตุการณ์", "สร้างสกุลเงินใหม่ทันที", "พิมพ์ Token ให้ผู้ดูแล"], answer: 0,
    explain: "ตรวจประวัติและเหตุผลก่อน แล้วจึงยื่นข้อสงสัยพร้อมข้อมูลที่จำเป็น ห้ามเปิดเผย Token",
  },
  {
    title: "ความปลอดภัยและการใช้งานอย่างรับผิดชอบ",
    body: "**หลักปฏิบัติสำคัญ**\n- ใช้บัญชี Discord ของตนเองเท่านั้น ห้ามขอรหัสผ่านหรือ Token ของผู้อื่น\n- ห้ามแอบอ้างเป็นประเทศหรือเจ้าหน้าที่อื่น\n- ห้ามใช้การส่งข้อความ/รีแอ็กชันซ้ำเพื่อปั่นผล\n- อ่านสัญญาและข้อเสนอทุกครั้งก่อนกดยอมรับ\n- ใช้คำสั่งเฉพาะกับข้อมูลที่ตนมีสิทธิ์ดูแล\n- การทดสอบในห้องอบรมไม่มีผลจริง ส่วนคำสั่งในห้องระบบจริงอาจบันทึกข้อมูลและเปลี่ยนสถานะได้\n\nเมื่อเรียนครบทุกบท จะเข้าสู่การสอบท้ายหลักสูตร ต้องได้คะแนนอย่างน้อย 75% จึงได้รับยศ “ผ่านการอบรม” และปลดล็อกคำสั่งทั้งหมด",
    question: "ข้อใดเป็นแนวทางที่ถูกต้อง?",
    choices: ["แชร์ Token ให้คนอื่นช่วยตั้งค่า", "อ่านรายละเอียดก่อนยืนยัน และใช้เฉพาะสิทธิ์ของตน", "ส่งข้อความซ้ำเพื่อเร่งผลวิเคราะห์"], answer: 1,
    explain: "รักษาข้อมูลบัญชี อ่านรายละเอียดก่อนยืนยัน และไม่ใช้ระบบเพื่อปั่นข้อมูล",
  },
];

const SIM_STAGES = [
  { title: "ขั้นที่ 1/6 · รับข้อความ", text: "ระบบจริงเริ่มจากตรวจว่าข้อความมาจากเซิร์ฟเวอร์/ห้องที่ได้รับอนุญาตหรือไม่ ตรวจ ID ข้อความเพื่อป้องกันการบันทึกซ้ำ และเก็บข้อมูลผู้ส่ง เวลา ห้อง และเนื้อหา\n\n**สิ่งที่ระบบจะตรวจ**: ข้อความมีอยู่จริงหรือไม่ เป็นข้อความซ้ำหรือไม่ และอยู่ในพื้นที่ที่ระบบติดตามหรือไม่" },
  { title: "ขั้นที่ 2/6 · คัดกรองและทำความสะอาด", text: "ระบบตรวจข้อความที่ไม่เกี่ยวข้อง ข้อความว่าง หรือรูปแบบที่ไม่สามารถใช้วิเคราะห์ได้ จากนั้นเตรียมเนื้อหาให้เป็นข้อมูลอ่านง่าย\n\n**สิ่งที่ผู้เล่นควรทำ**: เขียนให้ตรงประเด็น ไม่ใช้ข้อความกำกวม และแยกประกาศหลายเรื่องออกจากกันเมื่อจำเป็น" },
  { title: "ขั้นที่ 3/6 · แยกประเด็นและประเทศที่เกี่ยวข้อง", text: "ระบบพยายามจำแนกว่าเป็นข่าว เศรษฐกิจ นโยบาย การค้า ความร่วมมือ หรือเหตุการณ์ประเภทอื่น แล้วระบุประเทศต้นทาง ผู้ได้รับผลโดยตรง และผู้ได้รับผลทางอ้อม\n\n**ตัวอย่าง**: สร้างท่าเรืออาจเกี่ยวกับประเทศผู้ลงทุน ผู้ส่งออก ผู้ขนส่ง และประเทศคู่ค้า แต่ไม่ใช่ทุกประเทศในโลกจะได้รับผลเท่ากัน" },
  { title: "ขั้นที่ 4/6 · ตรวจหลักฐานและบริบท", text: "ระบบนำรายละเอียดในข้อความไปเทียบกับข้อมูลเศรษฐกิจ ประวัติเดิม ขนาดโครงการ และบริบทของประเทศ พิจารณาทั้งข้อดี ข้อเสีย ความเสี่ยง และความน่าเชื่อถือ\n\n**ตัวอย่าง**: โครงการลงทุนขนาดใหญ่ต้องดูทั้งเงินทุน แหล่งรายได้ หนี้ ระยะเวลาก่อสร้าง และผลต่อการผลิต ไม่ใช่ดูวงเงินอย่างเดียว" },
  { title: "ขั้นที่ 5/6 · ประเมินผลต่อค่าเงิน", text: "ผลที่ประเมินได้จะถูกแปลงเป็นผลกระทบตามหลักเกณฑ์ของระบบ โดยมีข้อจำกัด เพดาน และเงื่อนไขประกอบ ผลอาจเป็นบวก ลบ หรือไม่มีนัยสำคัญ\n\n**สำคัญ**: การประกาศตัวเลขสูงไม่ได้แปลว่าค่าเงินต้องแข็งค่าเสมอ ต้องพิจารณาว่าเงินมาจากไหน ใช้ทำอะไร และสร้างผลผลิตจริงหรือไม่" },
  { title: "ขั้นที่ 6/6 · บันทึกและรายงานผล", text: "ระบบจริงจะบันทึกรอบวิเคราะห์ ประวัติอัตรา และเหตุผลประกอบ จากนั้นปรับปรุงกระดาน/รายงานที่เกี่ยวข้องตามช่องที่ตั้งค่าไว้\n\n**ผลของการจำลองนี้**: แสดงวิธีคิดเพื่อการเรียนเท่านั้น ไม่มีการเขียนผลลง currencies หรือ rate_history และไม่ส่งประกาศสาธารณะ" },
];

const EXAM = [
  { q: "คำสั่งใดใช้ยื่นขอเปิดสกุลเงินประเทศ?", a: ["/createcurrency", "/rate", "/market"], c: 0 },
  { q: "การเปิดใช้งานสกุลเงินต้องทำอะไรหลังได้รับสัญญา?", a: ["ส่งซ้ำ", "เจ้าของกดยอมรับ", "ให้บุคคลอื่นกดแทน"], c: 1 },
  { q: "ข้อความ RP ควรส่งที่ใด?", a: ["ทุกห้อง", "ห้องที่ระบบได้รับอนุญาตให้อ่าน", "DM ของบอท"], c: 1 },
  { q: "ปฏิกิริยาสนับสนุนทำให้ค่าเงินขึ้นอัตโนมัติหรือไม่?", a: ["ใช่", "ไม่ใช่ เป็นข้อมูลประกอบ", "ขึ้นเฉพาะวันหยุด"], c: 1 },
  { q: "ข้อเสนอความร่วมมือมีผลเมื่อใด?", a: ["เมื่ออีกฝ่ายตอบรับ", "เมื่อผู้เสนอส่ง", "เมื่อมีคนดู"], c: 0 },
  { q: "ต้องการเพิ่มสมาชิกสหภาพใช้คำสั่งใด?", a: ["/union member add", "/trade buy", "/alert add"], c: 0 },
  { q: "เมื่อสงสัยว่าค่าเงินผิดปกติควรตรวจจากอะไร?", a: ["/audit why", "/setrate", "/delcurrency"], c: 0 },
  { q: "ข้อความในแบบจำลองการอบรมเปลี่ยนค่าเงินจริงหรือไม่?", a: ["เปลี่ยน", "ไม่เปลี่ยน", "เปลี่ยนถ้าพิมพ์ตัวเลข"], c: 1 },
];
const PASS_SCORE = Math.ceil(EXAM.length * 0.75);
const row = buttons => new ActionRowBuilder().addComponents(buttons);
const button = (id, label, style = ButtonStyle.Primary) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);
const truncate = (s, n = 900) => String(s || "").slice(0, n);

function embedFor(session) {
  const step = LESSONS[Number(session.step) || 0];
  const progress = `บทเรียน ${Math.min(Number(session.step) + 1, LESSONS.length)}/${LESSONS.length}`;
  if (session.phase === "lesson") {
    return new EmbedBuilder().setColor(BLUE).setTitle(`หลักสูตรอบรม RP-BANK · ${step.title}`)
      .setDescription(`${step.body}\n\n**ความคืบหน้า:** ${progress}\nอ่านเนื้อหาให้ครบ แล้วกดปุ่มด้านล่างเพื่อทำแบบทดสอบ`)
      .setFooter(foot());
  }
  if (session.phase === "quiz") {
    return new EmbedBuilder().setColor(GOLD).setTitle(`แบบทดสอบ · ${step.title}`)
      .setDescription(`**${step.question}**\n\nเลือกคำตอบที่ถูกต้อง 1 ข้อ หากตอบผิด ระบบจะอธิบายและให้ลองใหม่\n\n${progress}`)
      .setFooter(foot());
  }
  if (session.phase === "simulation") {
    const stage = SIM_STAGES[Math.min(Number(session.sim_stage) || 0, SIM_STAGES.length - 1)];
    const sample = truncate(session.sample_text, 500).replace(/@/g, "@\u200b").replace(/`/g, "ˋ");
    return new EmbedBuilder().setColor(BLUE).setTitle(`ห้องทดลองวิเคราะห์ · ${stage.title}`)
      .setDescription(`**ข้อความตัวอย่างของคุณ**\n> ${sample.replace(/\n/g, "\n> ")}\n\n${stage.text}`)
      .setFooter({ text: "โหมดจำลองเท่านั้น · ไม่มีการเปลี่ยนแปลงข้อมูลเศรษฐกิจจริง" });
  }
  if (session.phase === "exam") {
    const item = EXAM[Number(session.exam_index) || 0];
    return new EmbedBuilder().setColor(GOLD).setTitle(`สอบท้ายหลักสูตร · ข้อ ${(Number(session.exam_index) || 0) + 1}/${EXAM.length}`)
      .setDescription(`**${item.q}**\n\nคะแนนปัจจุบัน: ${Number(session.exam_score) || 0}\nต้องได้อย่างน้อย ${PASS_SCORE}/${EXAM.length} คะแนนจึงจะผ่าน`)
      .setFooter(foot());
  }
  return new EmbedBuilder().setColor(GREEN).setTitle("ผ่านการอบรม RP-BANK แล้ว")
    .setDescription(`คุณเรียนครบทุกบทและผ่านแบบทดสอบท้ายหลักสูตรแล้ว\n\n**คำสั่งทั้งหมดถูกปลดล็อก**\nยศ “ผ่านการอบรม” จะถูกมอบให้อัตโนมัติ หากบอทมีสิทธิ์จัดการยศ`) .setFooter(foot());
}

function componentsFor(session) {
  const step = LESSONS[Number(session.step) || 0];
  if (session.phase === "lesson") {
    if (step.simulation && !session.sample_text) return [row([button("learn:sample", "ส่งข้อความจำลอง", ButtonStyle.Success)])];
    return [row([button("learn:quiz", "เริ่มแบบทดสอบบทนี้", ButtonStyle.Primary)])];
  }
  if (session.phase === "quiz") {
    return [row(step.choices.map((choice, index) => button(`learn:answer:${index}`, `${index + 1}. ${choice}`, ButtonStyle.Secondary)))];
  }
  if (session.phase === "simulation") {
    const stage = Number(session.sim_stage) || 0;
    return [row([button(stage >= SIM_STAGES.length - 1 ? "learn:simdone" : "learn:simnext", stage >= SIM_STAGES.length - 1 ? "จบการจำลองและทำแบบทดสอบ" : "ดูขั้นตอนถัดไป", ButtonStyle.Primary)])];
  }
  if (session.phase === "exam") {
    const item = EXAM[Number(session.exam_index) || 0];
    return [row(item.a.map((choice, index) => button(`learn:exam:${index}`, `${index + 1}. ${choice}`, ButtonStyle.Secondary)))];
  }
  return [];
}

async function getSession(userId, guildId) {
  const [s] = await q("select * from training_sessions where user_id=? and guild_id=? and status='active'", [String(userId), String(guildId)]);
  return s || null;
}
async function saveSession(session) {
  await q(`update training_sessions set phase=?,step=?,sim_stage=?,sample_text=?,exam_index=?,exam_score=?,updated_at=datetime('now') where user_id=? and guild_id=?`,
    [session.phase, Number(session.step) || 0, Number(session.sim_stage) || 0, session.sample_text || null, Number(session.exam_index) || 0, Number(session.exam_score) || 0, String(session.user_id), String(session.guild_id)]);
}
async function updatePanel(i, session) {
  const payload = { embeds: [embedFor(session)], components: componentsFor(session), allowedMentions: { parse: [] } };
  await i.message.edit(payload);
  await saveSession(session);
}

async function ensurePassedRole(guild) {
  let roleId = process.env.TRAINING_PASSED_ROLE_ID || await getMeta("training_passed_role_id");
  let role = roleId ? await guild.roles.fetch(roleId).catch(() => null) : null;
  if (!role) role = guild.roles.cache.find(r => r.name === "ผ่านการอบรม") || null;
  if (!role) role = await guild.roles.create({ name: "ผ่านการอบรม", color: 0x2ecc71, mentionable: false, reason: "สร้างยศอัตโนมัติสำหรับผู้ผ่านหลักสูตรอบรม RP-BANK" });
  await setMeta("training_passed_role_id", role.id);
  return role;
}
async function completeTraining(i, session, score) {
  await q("insert or replace into training_completions (user_id,guild_id,score,total,thread_id,completed_at) values (?,?,?,?,?,datetime('now'))",
    [String(session.user_id), String(session.guild_id), Number(score), EXAM.length, String(session.thread_id)]);
  await q("update training_sessions set status='passed',phase='passed',updated_at=datetime('now') where user_id=? and guild_id=?", [String(session.user_id), String(session.guild_id)]);
  session.phase = "passed";
  let roleText = "";
  try {
    const role = await ensurePassedRole(i.guild);
    const member = await i.guild.members.fetch(session.user_id);
    if (!member.roles.cache.has(role.id)) await member.roles.add(role, "ผ่านการอบรม RP-BANK");
    roleText = `\nได้รับยศ <@&${role.id}> แล้ว`;
  } catch (error) {
    console.error("[training] มอบยศผู้ผ่านการอบรมไม่สำเร็จ:", error?.stack || error);
    roleText = "\nระบบบันทึกว่าผ่านแล้ว แต่ยังมอบยศไม่ได้ กรุณาให้ผู้ดูแลตรวจสิทธิ์ Manage Roles และลำดับยศของบอท";
  }
  await i.message.edit({ embeds: [embedFor(session)], components: [], allowedMentions: { parse: [] } });
  await i.followUp({ content: `ยินดีด้วย คุณผ่านการอบรมด้วยคะแนน **${score}/${EXAM.length}** คำสั่ง RP-BANK ถูกปลดล็อกแล้ว${roleText}`, flags: MessageFlags.Ephemeral }).catch(() => {});
}

export const commands = [
  new SlashCommandBuilder().setName("learn").setDescription("เริ่ม/ทำต่อหลักสูตรอบรม RP-BANK ในห้องส่วนตัวก่อนใช้งานคำสั่งอื่น"),
];

export async function handle(i, say) {
  if (i.commandName !== "learn") return false;
  if (!i.guild || !i.guildId) return say("หลักสูตรอบรมต้องเริ่มจากเซิร์ฟเวอร์หลักของ RP-BANK");
  if (await hasPassed(i.user.id)) {
    try {
      const role = await ensurePassedRole(i.guild);
      const member = await i.guild.members.fetch(i.user.id);
      if (!member.roles.cache.has(role.id)) await member.roles.add(role, "ซ่อมการมอบยศผู้ผ่านการอบรมที่เคยทำไม่สำเร็จ");
      return say(`คุณผ่านการอบรมแล้ว คำสั่งทั้งหมดถูกปลดล็อกเรียบร้อยแล้ว และตรวจยศ <@&${role.id}> ให้แล้ว`);
    } catch (error) {
      console.error("[training] ซ่อมยศผู้ผ่านการอบรมไม่สำเร็จ:", error?.message || error);
      return say("คุณผ่านการอบรมแล้วและใช้คำสั่งได้ทั้งหมด แต่ยังมอบยศไม่สำเร็จ กรุณาให้ผู้ดูแลตรวจสิทธิ์ Manage Roles และลำดับยศบอท");
    }
  }
  let existing = await getSession(i.user.id, i.guildId);
  if (existing) {
    const oldThread = await i.guild.channels.fetch(existing.thread_id).catch(() => null);
    if (oldThread?.isThread?.()) {
      if (oldThread.archived) await oldThread.setArchived(false).catch(() => {});
      const oldMessage = existing.message_id ? await oldThread.messages.fetch(existing.message_id).catch(() => null) : null;
      if (!oldMessage) {
        const message = await oldThread.send({ embeds: [embedFor(existing)], components: componentsFor(existing), allowedMentions: { parse: [] } });
        await q("update training_sessions set message_id=? where user_id=? and guild_id=?", [message.id, String(i.user.id), String(i.guildId)]);
      }
      return say(`คุณมีหลักสูตรที่ยังเรียนไม่จบอยู่แล้ว ดำเนินการต่อได้ที่ ${oldThread}`);
    }
  }
  let parent = null;
  if (process.env.TRAINING_CHANNEL_ID) parent = await i.guild.channels.fetch(process.env.TRAINING_CHANNEL_ID).catch(() => null);
  if (!parent) parent = i.channel?.isThread?.() ? i.channel.parent : i.channel;
  if (!parent || parent.type !== ChannelType.GuildText || !parent.threads?.create) {
    return say("ไม่สามารถสร้างห้องอบรมส่วนตัวจากช่องนี้ได้ กรุณาใช้ /learn ในห้องข้อความปกติของเซิร์ฟเวอร์ หรือกำหนด TRAINING_CHANNEL_ID ใน Render ให้เป็น ID ของห้องข้อความ");
  }
  let thread;
  try {
    thread = await parent.threads.create({ name: `อบรม RP-BANK · ${i.user.username}`.slice(0, 100), type: ChannelType.PrivateThread, invitable: false, autoArchiveDuration: 10080, reason: `ห้องอบรมส่วนตัวสำหรับ ${i.user.id}` });
    await thread.members.add(i.user.id);
  } catch (error) {
    console.error("[training] สร้าง Private Thread ไม่สำเร็จ:", error?.stack || error);
    return say("สร้างห้องอบรมส่วนตัวไม่สำเร็จ กรุณาให้บอทมีสิทธิ์ Create Private Threads, Manage Threads และ Send Messages in Threads แล้วลองใหม่");
  }
  const session = { user_id: String(i.user.id), guild_id: String(i.guildId), thread_id: String(thread.id), step: 0, phase: "lesson", sim_stage: 0, sample_text: null, exam_index: 0, exam_score: 0 };
  await q(`insert or replace into training_sessions (user_id,guild_id,thread_id,phase,step,sim_stage,sample_text,exam_index,exam_score,status,started_at,updated_at)
    values (?,?,?,'lesson',0,0,null,0,0,'active',datetime('now'),datetime('now'))`, [session.user_id, session.guild_id, session.thread_id]);
  const message = await thread.send({ embeds: [embedFor(session)], components: componentsFor(session), allowedMentions: { parse: [] } });
  await q("update training_sessions set message_id=? where user_id=? and guild_id=?", [message.id, session.user_id, session.guild_id]);
  return say(`สร้างห้องอบรมส่วนตัวแล้ว: ${thread}\nเรียนตามลำดับในห้องนั้น ระบบจะปลดล็อกคำสั่งเมื่อผ่านบทเรียนและแบบทดสอบครบ`);
}

export async function onButton(i, action, arg) {
  // Modal ต้องเป็นการตอบรับครั้งแรกของปุ่ม ห้าม deferUpdate ก่อน showModal
  if (action === "sample") {
    // ตรวจเจ้าของ session และข้อความปัจจุบันก่อนเปิด Modal เพื่อไม่ให้ปุ่มเก่าหรือปุ่มที่ถูกส่งต่อเริ่มแบบฝึกแทนกันได้
    const current = await getSession(i.user.id, i.guildId);
    if (!current || current.phase !== "lesson" || Number(current.step) !== 3 ||
        String(current.thread_id) !== String(i.channelId) || String(current.message_id) !== String(i.message?.id)) {
      return i.reply({ content: "ปุ่มนี้ไม่ใช่แบบฝึกหัดล่าสุดของคุณ กรุณาเปิดห้องอบรมจาก /learn แล้วใช้ปุ่มในข้อความล่าสุด", flags: MessageFlags.Ephemeral }).catch(() => {});
    }
    const modal = new ModalBuilder().setCustomId("learn:sample").setTitle("ส่งข้อความ RP จำลอง");
    const input = new TextInputBuilder().setCustomId("sample_text").setLabel("ข้อความตัวอย่าง (ไม่เกิน 1,000 ตัวอักษร)")
      .setStyle(TextInputStyle.Paragraph).setRequired(true).setMinLength(20).setMaxLength(1000)
      .setPlaceholder("เช่น รัฐบาลประกาศลงทุนสร้างท่าเรือ มูลค่า 2,000 ล้าน USD เพื่อเพิ่มกำลังส่งออก...");
    modal.addComponents(new ActionRowBuilder().addComponents(input));
    return i.showModal(modal);
  }
  await i.deferUpdate().catch(() => {});
  const session = await getSession(i.user.id, i.guildId);
  if (!session || session.status !== "active") return i.followUp({ content: "ไม่พบหลักสูตรที่กำลังเรียนอยู่ ให้ใช้ /learn เพื่อเริ่มใหม่", flags: MessageFlags.Ephemeral }).catch(() => {});
  if (String(session.thread_id) !== String(i.channelId) || String(session.message_id) !== String(i.message.id)) {
    return i.followUp({ content: "ปุ่มนี้เป็นของบทเรียนเก่าหรือห้องอื่น กรุณาใช้ข้อความบทเรียนล่าสุดในห้องส่วนตัว", flags: MessageFlags.Ephemeral }).catch(() => {});
  }
  if (action === "quiz") {
    if (LESSONS[session.step]?.simulation && !session.sample_text) return i.followUp({ content: "กรุณาส่งข้อความจำลองและดูขั้นตอนทั้ง 6 ให้ครบก่อน", flags: MessageFlags.Ephemeral });
    session.phase = "quiz";
    await saveSession(session);
    return i.message.edit({ embeds: [embedFor(session)], components: componentsFor(session) });
  }
  if (action === "simnext") {
    session.sim_stage = Math.min((Number(session.sim_stage) || 0) + 1, SIM_STAGES.length - 1);
    return updatePanel(i, session);
  }
  if (action === "simdone") {
    if (Number(session.sim_stage) < SIM_STAGES.length - 1) return i.followUp({ content: "ยังดูขั้นตอนจำลองไม่ครบ", flags: MessageFlags.Ephemeral });
    session.phase = "quiz";
    return updatePanel(i, session);
  }
  if (action === "answer") {
    const choice = Number(arg), step = LESSONS[Number(session.step)];
    if (session.phase !== "quiz" || !Number.isInteger(choice) || !step) return i.followUp({ content: "สถานะบทเรียนเปลี่ยนไปแล้ว กรุณาใช้ปุ่มจากบทเรียนล่าสุด", flags: MessageFlags.Ephemeral });
    if (choice !== step.answer) return i.followUp({ content: `คำตอบยังไม่ถูกต้อง\nคำอธิบาย: ${step.explain}\nลองอ่านบทนี้อีกครั้งแล้วเลือกใหม่`, flags: MessageFlags.Ephemeral });
    session.step = Number(session.step) + 1;
    session.phase = session.step >= LESSONS.length ? "exam" : "lesson";
    session.sim_stage = 0;
    session.sample_text = null;
    session.exam_index = 0;
    session.exam_score = 0;
    if (session.phase === "exam") {
      await saveSession(session);
      return i.message.edit({ embeds: [embedFor(session)], components: componentsFor(session) });
    }
    return updatePanel(i, session);
  }
  if (action === "exam") {
    if (session.phase !== "exam") return i.followUp({ content: "ยังไม่ถึงขั้นสอบท้ายหลักสูตร", flags: MessageFlags.Ephemeral });
    const item = EXAM[Number(session.exam_index)];
    const choice = Number(arg);
    if (!item || !Number.isInteger(choice) || choice < 0 || choice > 2) return i.followUp({ content: "ตัวเลือกนี้ไม่ถูกต้อง", flags: MessageFlags.Ephemeral });
    if (choice === item.c) session.exam_score = Number(session.exam_score) + 1;
    session.exam_index = Number(session.exam_index) + 1;
    if (session.exam_index >= EXAM.length) {
      if (session.exam_score >= PASS_SCORE) return completeTraining(i, session, session.exam_score);
      session.phase = "exam";
      session.exam_index = 0;
      session.exam_score = 0;
      await saveSession(session);
      await i.message.edit({ embeds: [new EmbedBuilder().setColor(RED).setTitle("ยังไม่ผ่านแบบทดสอบ")
        .setDescription(`คะแนนไม่ถึงเกณฑ์ ${PASS_SCORE}/${EXAM.length} ไม่เป็นไร คุณยังไม่ถูกปลดล็อกคำสั่ง\n\nกลับไปทบทวนบทเรียนได้โดยใช้ /learn และสอบใหม่ได้ทันที`) .setFooter(foot())], components: [row([button("learn:retry", "สอบใหม่", ButtonStyle.Primary)])] });
      return;
    }
    await saveSession(session);
    return i.message.edit({ embeds: [embedFor(session)], components: componentsFor(session) });
  }
  if (action === "retry") {
    session.phase = "exam"; session.exam_index = 0; session.exam_score = 0;
    return updatePanel(i, session);
  }
  return i.followUp({ content: "ไม่รู้จักขั้นตอนนี้ในหลักสูตร", flags: MessageFlags.Ephemeral }).catch(() => {});
}

export async function onModal(i) {
  if (i.customId !== "learn:sample") return false;
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  const session = await getSession(i.user.id, i.guildId);
  if (!session || session.phase !== "lesson" || Number(session.step) !== 3 ||
      String(session.thread_id) !== String(i.channelId)) {
    return i.editReply("ไม่พบแบบฝึกหัดนี้หรือห้องไม่ตรงกับหลักสูตรปัจจุบัน ใช้ /learn เพื่อตรวจสอบสถานะ");
  }
  const text = i.fields.getTextInputValue("sample_text").trim().replace(/\u0000/g, "");
  if (text.length < 20) return i.editReply("ข้อความสั้นเกินไป กรุณาใส่ตัวอย่างอย่างน้อย 20 ตัวอักษร");
  session.sample_text = text.slice(0, 1000);
  session.phase = "simulation";
  session.sim_stage = 0;
  await saveSession(session);
  const thread = await i.guild.channels.fetch(session.thread_id).catch(() => null);
  if (!thread?.isThread?.()) return i.editReply("ไม่พบห้องอบรมเดิม ให้ใช้ /learn เพื่อสร้างห้องใหม่");
  const message = await thread.send({ embeds: [embedFor(session)], components: componentsFor(session), allowedMentions: { parse: [] } });
  await q("update training_sessions set message_id=? where user_id=? and guild_id=?", [message.id, session.user_id, session.guild_id]);
  return i.editReply(`รับข้อความจำลองแล้ว ดูการทำงานทีละขั้นตอนได้ที่ ${thread}`);
}

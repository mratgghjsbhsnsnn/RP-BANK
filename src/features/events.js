// ระบบเหตุการณ์ 3 ระดับ แยกคำสั่ง แยกอัตราการออก (สุ่มทั้งหมด)
//   state  เหตุการณ์ระดับรัฐ     สุ่มวันละ 1-3 รัฐ (ไม่ซ้ำรัฐเดิมภายในช่วงพัก)
//   multi  เหตุการณ์ระดับโลกแบบหลายประเทศ  สัปดาห์ละ 1-3 ครั้ง (สุ่ม 2-6 ประเทศต่อครั้ง)
//   all    เหตุการณ์ระดับโลกแบบทุกประเทศ  ทุก 2 สัปดาห์ ครั้งละ 1-3 เหตุการณ์ (ทุกประเทศที่มีสิทธิ์)
// หลักการโลกโรลเพลย์เดิมยังอยู่: ทุกเหตุการณ์ต้องให้เจ้าของสกุลเงินกดยอมรับเอง เมื่อยอมรับแล้วค่าเงินจะทยอยปรับเป็นเฟส
import * as crisis from "./bubble-crisis.js";
import { CRISIS_PUBLIC } from "./bubble-crisis.js";
import { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, SlashCommandBuilder } from "discord.js";
import { ctx, q, sq, getMeta, setMeta, dm, COL, foot, fmt, p8, sgn, dir, unix, sqlTime, histPts, lineURL, statURL, OFFER_HOURS, TZN, sleep, ADMIN, clamp, REGION, regionFactor, askGemini } from "../core/lib.js";
import { SIGNED_SQL } from "../economy/contract.js";
import { regionOf, labelOf, regionNames } from "./region.js";
import { RULES } from "./rules.js";
import * as economy from "../economy/economy.js";
import { restingNow, frozenCodesNow, isCurrencyFrozen, sweepExpiredStints } from "../core/rest.js";
import * as feed from "./feed.js";
import * as phases from "./phases.js";
import { multiOpt, resolveTargets, problems } from "../discord/targets.js";

const STATE_COOLDOWN_DAYS = Number(process.env.STATE_COOLDOWN_DAYS) || 5;     // รัฐเดิมต้องเว้นอย่างน้อยกี่วันจึงสุ่มเจอได้อีก
const NEW_CURRENCY_DAYS = Number(process.env.EVENT_MIN_AGE_DAYS) || 3;        // สกุลเงินใหม่ต้องมีอายุอย่างน้อยกี่วันจึงมีเหตุการณ์ได้
const eph = () => ({ flags: 64 });
const STATUS = { accepted: "ได้รับการยอมรับแล้ว", declined: "ถูกปฏิเสธแล้ว", expired: "สิ้นสุดระยะเวลาตอบรับแล้ว" };

// ================= รายการเหตุการณ์ =================
// ทุกเหตุการณ์ต้องมี "ต้นเหตุ" (cause): ผู้กระทำที่เป็นประเทศจริงในระบบ ({a} = ประเทศผู้ก่อเหตุ/คู่กรณี) หรือเหตุภายในประเทศ/ธรรมชาติที่ระบุชัดว่าไม่มีผู้กระทำ
//   {c} = ประเทศที่ได้รับข้อเสนอ · {a} = ประเทศต้นเหตุ (ระบบสุ่มจากประเทศที่ยอมรับสัญญาและเลือกภูมิภาคแล้ว ภูมิภาคเดียวกันก่อน) · {r} = ภูมิภาค
//   af = ผลต่อประเทศต้นเหตุเทียบกับเป้าหมาย (เช่น ขึ้นภาษีใส่ประเทศอื่น ผู้ขึ้นภาษีได้ผลตรงข้ามเล็กน้อย = ค่าติดลบ)
//   mutual = ประเทศต้นเหตุได้รับข้อเสนอของตนเองด้วย (เฉพาะระดับรัฐ) · ad = คำอธิบายฝั่งประเทศต้นเหตุ
export const STATE_EVENTS = [
  { id: "harvest", w: 9, imp: [3, 8], title: "ผลผลิตทางการเกษตรเพิ่มขึ้นเกินความคาดหมาย", desc: "ผลผลิตทางการเกษตรของ {c} เพิ่มขึ้นเกินความคาดหมาย ส่งผลให้ปริมาณการส่งออกสินค้าเกษตรเพิ่มสูงขึ้น", cause: "สภาพอากาศเอื้ออำนวยและโครงการอุดหนุนเกษตรของรัฐบาล {c} เอง (ไม่เกี่ยวกับประเทศอื่น)" },
  { id: "resource", w: 5, imp: [6, 14], title: "การค้นพบแหล่งทรัพยากรใหม่", desc: "การสำรวจพบแหล่งแร่และพลังงานขนาดใหญ่ใน {c} ซึ่งได้รับความสนใจจากนักลงทุน", cause: "ผลสำรวจของหน่วยงานธรณีวิทยาและบริษัทพลังงานภายใน {c}" },
  { id: "trade", w: 8, imp: [4, 10], title: "ข้อตกลงการค้าฉบับใหม่", desc: "{c} ลงนามข้อตกลงการค้ากับ {a} ลดภาษีนำเข้าและเปิดตลาดให้กันและกัน ส่งผลให้ตลาดส่งออกของ {c} ขยายตัว", cause: "ข้อตกลงทวิภาคีระหว่าง {c} และ {a}", mutual: true, af: 0.7, ad: "{a} ลงนามข้อตกลงการค้ากับ {c} ลดภาษีนำเข้าและเปิดตลาดให้กันและกัน" },
  { id: "tourism", w: 7, imp: [3, 7], title: "ภาคการท่องเที่ยวขยายตัว", desc: "จำนวนนักท่องเที่ยวที่เดินทางเข้า {c} เพิ่มขึ้นอย่างมีนัยสำคัญ รายได้จากภาคการท่องเที่ยวเพิ่มสูงขึ้น", cause: "แคมเปญท่องเที่ยวและการผ่อนปรนวีซ่าของรัฐบาล {c}" },
  { id: "tech", w: 6, imp: [5, 12], title: "นวัตกรรมเทคโนโลยีครั้งสำคัญ", desc: "ภาคเอกชนชั้นนำของ {c} เปิดตัวนวัตกรรมที่ดึงดูดเงินลงทุนจากต่างประเทศ", cause: "ภาคเอกชนใน {c} ได้รับการลดหย่อนภาษีวิจัยและพัฒนาจากรัฐบาล" },
  { id: "invest", w: 6, imp: [4, 9], title: "เงินลงทุนต่างชาติไหลเข้า", desc: "กองทุนและบริษัทจาก {a} เพิ่มสัดส่วนการถือครองสินทรัพย์ใน {c}", cause: "นักลงทุนจาก {a} ตัดสินใจย้ายเงินทุนเข้า {c}", af: -0.1 },
  { id: "reserve", w: 6, imp: [2, 6], title: "ธนาคารกลางเพิ่มทุนสำรองระหว่างประเทศ", desc: "ธนาคารกลางของ {c} ประกาศเพิ่มทุนสำรองระหว่างประเทศ ส่งผลให้ความเชื่อมั่นของตลาดเพิ่มขึ้น", cause: "มติคณะกรรมการนโยบายการเงินของ {c} เอง" },
  { id: "taxcut", w: 5, imp: [2, 6], title: "รัฐบาลลดภาษีนิติบุคคล", desc: "รัฐบาล {c} ประกาศลดภาษีนิติบุคคลเพื่อดึงดูดการลงทุน ภาคธุรกิจขยายกิจการเพิ่มขึ้น", cause: "นโยบายของรัฐบาล {c} เอง (ผู้ตัดสินใจ: รัฐบาลของประเทศนี้)" },
  { id: "taxhike", w: 5, imp: [-7, -2], title: "รัฐบาลขึ้นภาษีมูลค่าเพิ่ม", desc: "รัฐบาล {c} ประกาศขึ้นภาษีมูลค่าเพิ่มเพื่อลดการขาดดุลงบประมาณ ผู้บริโภคชะลอการใช้จ่าย", cause: "การตัดสินใจของรัฐบาล {c} เองเพื่ออุดการขาดดุลงบประมาณ (ผู้เพิ่มภาษี: รัฐบาลของประเทศนี้)" },
  { id: "tariff", w: 6, imp: [-9, -3], title: "ถูกขึ้นภาษีนำเข้า", desc: "{a} ประกาศขึ้นภาษีนำเข้าสินค้าจาก {c} ผู้ส่งออกของ {c} เสียความสามารถในการแข่งขัน", cause: "{a} เป็นผู้ประกาศขึ้นภาษีนำเข้าเพื่อปกป้องอุตสาหกรรมในประเทศของตน", mutual: true, af: -0.25, ad: "{a} ประกาศขึ้นภาษีนำเข้าสินค้าจาก {c} เพื่อปกป้องอุตสาหกรรมในประเทศ รายได้ภาษีเพิ่มขึ้นแต่เสี่ยงถูกตอบโต้" },
  { id: "sanction", w: 4, imp: [-11, -4], title: "ถูกคว่ำบาตรทางการเงิน", desc: "{a} ประกาศมาตรการคว่ำบาตรทางการเงินต่อ {c} จำกัดการเข้าถึงระบบชำระเงินและสินเชื่อ", cause: "{a} เป็นผู้ประกาศคว่ำบาตรจากข้อพิพาทกับ {c}", mutual: true, af: 0.3, ad: "{a} ประกาศคว่ำบาตรทางการเงินต่อ {c} ต้นทุนการค้าและความเสี่ยงตอบโต้ทำให้ค่าเงินของ {a} อ่อนลงเล็กน้อย" },
  { id: "border", w: 4, imp: [-8, -3], title: "ถูกปิดด่านพรมแดน", desc: "{a} ปิดด่านพรมแดนกับ {c} การขนส่งสินค้าและการท่องเที่ยวชะงัก", cause: "{a} เป็นผู้สั่งปิดด่านจากข้อพิพาทด้านความมั่นคงกับ {c}", mutual: true, af: 0.3, ad: "{a} สั่งปิดด่านพรมแดนกับ {c} การค้าชายแดนของ {a} เองสะดุดตามไปด้วย" },
  { id: "disaster", w: 6, imp: [-12, -4], title: "ภัยพิบัติทางธรรมชาติ", desc: "เกิดภัยพิบัติทางธรรมชาติครั้งใหญ่ใน {c} สร้างความเสียหายต่อโครงสร้างพื้นฐานและห่วงโซ่อุปทาน", cause: "ภัยธรรมชาติที่เกิดขึ้นเอง ไม่มีประเทศหรือบุคคลใดเป็นผู้ก่อ" },
  { id: "inflation", w: 7, imp: [-9, -3], title: "อัตราเงินเฟ้อปรับตัวสูงขึ้น", desc: "ระดับราคาสินค้าใน {c} เพิ่มขึ้นเร็วกว่าที่คาดการณ์ ส่งผลให้อำนาจซื้อของประชาชนลดลง", cause: "ธนาคารกลางของ {c} เพิ่มปริมาณเงินเพื่อชดเชยงบประมาณ ร่วมกับต้นทุนนำเข้าที่สูงขึ้น" },
  { id: "scandal", w: 5, imp: [-12, -5], title: "การเปิดเผยการทุจริตในหน่วยงานการเงิน", desc: "มีการเปิดเผยการทุจริตในหน่วยงานด้านการเงินของ {c} ส่งผลให้ความเชื่อมั่นลดลง", cause: "รายงานของหน่วยงานตรวจสอบภายใน {c} พบหลักฐานการทุจริต" },
  { id: "strike", w: 6, imp: [-8, -3], title: "การนัดหยุดงานในวงกว้าง", desc: "แรงงานใน {c} นัดหยุดงานในวงกว้าง ส่งผลให้ภาคการผลิตและการขนส่งหยุดชะงัก", cause: "สหภาพแรงงานใน {c} ประท้วงเรื่องค่าจ้างและมาตรการรัดเข็มขัดของรัฐบาล" },
  { id: "plague", w: 4, imp: [-11, -5], title: "การแพร่ระบาดของโรค", desc: "เกิดการแพร่ระบาดของโรคใน {c} ส่งผลให้การค้าและการเดินทางถูกจำกัด", cause: "การระบาดที่เริ่มขึ้นภายใน {c} เอง" },
  { id: "panic", w: 5, imp: [-14, -6], title: "เงินทุนไหลออกอย่างรวดเร็ว", desc: "นักลงทุนเร่งจำหน่ายสินทรัพย์ใน {c} ส่งผลให้เงินทุนไหลออกอย่างรวดเร็ว", cause: "ตัวเลขการขาดดุลที่สูงกว่าคาดของ {c} ทำให้นักลงทุนเร่งขาย" },
  { id: "cyber", w: 4, imp: [-10, -4], title: "การโจมตีทางไซเบอร์ต่อระบบธนาคาร", desc: "ระบบธนาคารของ {c} ถูกโจมตีทางไซเบอร์ ส่งผลให้การชำระเงินหยุดชะงักชั่วคราว", cause: "กลุ่มแฮกเกอร์ที่ไม่ทราบฝ่ายโจมตีระบบธนาคารของ {c} (ยังไม่มีประเทศใดถูกระบุว่าอยู่เบื้องหลัง)" },
];
// ระดับหลายประเทศ: เกิดภายในภูมิภาคเดียวกัน · ประเทศต้นเหตุ {a} อยู่ในกลุ่มและได้ข้อเสนอด้วย (af = ตัวคูณของประเทศต้นเหตุ)
export const MULTI_EVENTS = [
  { id: "m_pact", w: 8, imp: [3, 9], title: "ข้อตกลงความร่วมมือเศรษฐกิจระหว่างหลายประเทศ", desc: "กลุ่มประเทศในภูมิภาค {r} ลงนามข้อตกลงความร่วมมือทางเศรษฐกิจ ลดอุปสรรคทางการค้าและดึงดูดเงินลงทุนร่วมกัน", cause: "{a} เป็นผู้ริเริ่มและเป็นเจ้าภาพร่างข้อตกลง", af: 1.2 },
  { id: "m_corridor", w: 6, imp: [4, 10], title: "โครงการเส้นทางคมนาคมข้ามพรมแดน", desc: "โครงการถนน รถไฟ และท่าเรือเชื่อมหลายประเทศในภูมิภาค {r} เปิดใช้งาน ช่วยให้การขนส่งสินค้าเติบโต", cause: "{a} เป็นผู้ลงทุนก่อสร้างหลักและผู้ริเริ่มโครงการ", af: 1.3 },
  { id: "m_boom", w: 5, imp: [3, 8], title: "ภาคอุตสาหกรรมของภูมิภาคเติบโตพร้อมกัน", desc: "ความต้องการสินค้าจากภูมิภาค {r} เพิ่มสูงขึ้น ส่งผลดีต่อภาคการผลิตของหลายประเทศ", cause: "ความต้องการนำเข้าที่เพิ่มขึ้นจาก {a} ซึ่งเป็นตลาดใหญ่ในภูมิภาค", af: 1.1 },
  { id: "m_drought", w: 7, imp: [-9, -3], title: "ภัยแล้งและภัยพิบัติข้ามพรมแดน", desc: "ภัยธรรมชาติขนาดใหญ่กระทบหลายประเทศในภูมิภาค {r} พร้อมกัน ผลผลิตและการขนส่งเสียหาย", cause: "ภัยธรรมชาติที่เกิดขึ้นเอง ไม่มีประเทศใดเป็นผู้ก่อ" },
  { id: "m_plague", w: 5, imp: [-11, -4], title: "โรคระบาดแพร่ข้ามประเทศ", desc: "โรคระบาดแพร่กระจายข้ามพรมแดนในภูมิภาค {r} หลายประเทศจำกัดการค้าและการเดินทาง", cause: "การระบาดเริ่มต้นที่ {a} และแพร่ตามเส้นทางการค้า", af: 1.3 },
  { id: "m_energy", w: 6, imp: [-12, -4], title: "วิกฤตพลังงานในภูมิภาค", desc: "ราคาพลังงานในภูมิภาค {r} พุ่งสูง ต้นทุนการผลิตของหลายประเทศเพิ่มขึ้นอย่างรวดเร็ว", cause: "{a} ผู้ผลิตพลังงานหลักของภูมิภาค ลดกำลังการผลิตและขึ้นราคาส่งออก", af: -0.3 },
  { id: "m_contagion", w: 5, imp: [-14, -5], title: "ความตื่นตระหนกทางการเงินลุกลามข้ามประเทศ", desc: "ความตื่นตระหนกของนักลงทุนลุกลามในภูมิภาค {r} เงินทุนไหลออกจากหลายตลาดพร้อมกัน", cause: "การล้มของธนาคารพาณิชย์รายใหญ่ใน {a} ทำให้ความเชื่อมั่นพังลุกลาม", af: 1.3 },
  { id: "m_tension", w: 5, imp: [-10, -4], title: "ความตึงเครียดทางการทูตในภูมิภาค", desc: "ความขัดแย้งทางการทูตในภูมิภาค {r} และการปิดพรมแดนบางส่วน ทำให้การค้าระหว่างประเทศชะงัก", cause: "{a} เป็นผู้ปิดด่านและประกาศภาษีตอบโต้ในข้อพิพาทกับประเทศเพื่อนบ้าน", af: 0.6 },
  { id: "m_refugee", w: 3, imp: [-8, -3], title: "วิกฤตผู้อพยพข้ามพรมแดน", desc: "การอพยพของประชาชนจำนวนมากในภูมิภาค {r} สร้างแรงกดดันต่องบประมาณและเศรษฐกิจของหลายประเทศ", cause: "ความไม่สงบภายใน {a} ทำให้ประชาชนอพยพข้ามพรมแดน", af: 1.2 },
];
// ระดับทุกประเทศ: {a} = ประเทศต้นกำเนิดของเหตุการณ์ (ภูมิภาคของ {a} รับผลเต็ม ภูมิภาคอื่นลดลงตามตัวคูณข้ามภูมิภาค)
export const ALL_EVENTS = [
  { id: "a_recovery", w: 7, imp: [3, 8], title: "เศรษฐกิจโลกฟื้นตัวทั่วโลก", desc: "ตัวเลขเศรษฐกิจโลกดีกว่าคาด ความเชื่อมั่นของนักลงทุนทั่วโลกเพิ่มขึ้น", cause: "ตัวเลข GDP และการบริโภคของ {a} เกินคาด เป็นจุดเปลี่ยนความเชื่อมั่นระดับโลก", af: 1.3 },
  { id: "a_tech", w: 5, imp: [4, 10], title: "การปฏิวัติเทคโนโลยีระดับโลก", desc: "นวัตกรรมใหม่ยกระดับผลิตภาพของเศรษฐกิจทั่วโลก ดึงดูดเงินลงทุนไหลเข้าทุกตลาด", cause: "{a} เป็นผู้เปิดตัวนวัตกรรมและเปิดสิทธิ์การใช้งานให้ทั่วโลก", af: 1.4 },
  { id: "a_peace", w: 4, imp: [3, 8], title: "ข้อตกลงสันติภาพและความร่วมมือระดับโลก", desc: "ประชาคมโลกบรรลุข้อตกลงลดความขัดแย้ง ลดความเสี่ยงทางภูมิรัฐศาสตร์ทั่วโลก", cause: "{a} เป็นเจ้าภาพการประชุมสุดยอดและผู้ไกล่เกลี่ยหลัก", af: 1.2 },
  { id: "a_liquidity", w: 5, imp: [3, 7], title: "สภาพคล่องทางการเงินโลกเพิ่มขึ้น", desc: "ธนาคารกลางหลักผ่อนคลายนโยบาย สภาพคล่องล้นระบบ เงินทุนไหลสู่ทุกตลาด", cause: "ธนาคารกลางของ {a} ลดอัตราดอกเบี้ยและอัดฉีดสภาพคล่อง ธนาคารกลางอื่นทำตาม", af: 1.2 },
  { id: "a_recession", w: 7, imp: [-11, -4], title: "เศรษฐกิจโลกถดถอย", desc: "อุปสงค์ทั่วโลกหดตัวลง การค้าและการลงทุนชะลอตัวพร้อมกัน", cause: "การหดตัวของอุปสงค์และการผิดนัดชำระหนี้ภาคเอกชนใน {a} ลุกลามไปทั่วโลก", af: 1.4 },
  { id: "a_crisis", w: 5, imp: [-16, -6], title: "วิกฤตการเงินโลก", desc: "ระบบการเงินโลกสั่นคลอน เงินทุนไหลออกจากทุกตลาด ความเชื่อมั่นลดลงอย่างรวดเร็ว", cause: "การล้มละลายของสถาบันการเงินรายใหญ่ใน {a} ทำให้ตลาดตื่นตระหนก", af: 1.5 },
  { id: "a_oil", w: 6, imp: [-10, -3], title: "ราคาพลังงานโลกพุ่งสูง", desc: "ราคาน้ำมันและพลังงานทั่วโลกพุ่งสูงอย่างรวดเร็ว ต้นทุนการผลิตและการขนส่งเพิ่มขึ้นทุกประเทศ", cause: "{a} ผู้ผลิตรายใหญ่ ประกาศลดกำลังผลิตน้ำมัน (ผู้ผลิตได้ประโยชน์จากราคาที่สูงขึ้น)", af: -0.3 },
  { id: "a_pandemic", w: 4, imp: [-13, -5], title: "โรคระบาดใหญ่ทั่วโลก", desc: "โรคระบาดแพร่ไปทั่วโลก การเดินทาง การค้า และการผลิตหยุดชะงัก", cause: "ตรวจพบต้นตอการระบาดครั้งแรกใน {a} ก่อนแพร่ตามเส้นทางการเดินทางทั่วโลก", af: 1.3 },
  { id: "a_tradewar", w: 5, imp: [-10, -4], title: "สงครามการค้าระดับโลก", desc: "ภาษีนำเข้าถูกขึ้นเป็นลูกโซ่ ห่วงโซ่อุปทานโลกปั่นป่วน", cause: "{a} ประกาศขึ้นภาษีนำเข้าเป็นวงกว้าง ประเทศคู่ค้าตอบโต้ตามกัน (ผู้ขึ้นภาษีรับผลตอบโต้ด้วย)", af: 0.5 },
  { id: "a_climate", w: 4, imp: [-10, -4], title: "ภัยพิบัติด้านภูมิอากาศระดับโลก", desc: "สภาพอากาศสุดขั้วทั่วโลก ผลผลิตทางการเกษตรและโครงสร้างพื้นฐานเสียหายในทุกภูมิภาค", cause: "ปรากฏการณ์ภูมิอากาศที่เกิดขึ้นเอง ไม่มีประเทศใดเป็นผู้ก่อ" },
  { id: "a_cyber", w: 3, imp: [-9, -4], title: "การโจมตีทางไซเบอร์ต่อระบบการเงินโลก", desc: "ระบบชำระเงินระหว่างประเทศถูกโจมตี การโอนเงินและการค้าทั่วโลกหยุดชะงักชั่วคราว", cause: "ผู้โจมตีเจาะผ่านโครงสร้างพื้นฐานชำระเงินที่ตั้งอยู่ใน {a} (ยังไม่ระบุผู้อยู่เบื้องหลัง)", af: 1.2 },
];
const CATALOG = { state: STATE_EVENTS, multi: MULTI_EVENTS, all: ALL_EVENTS };
const needsActor = e => /\{a\}/.test(`${e.desc} ${e.cause}`);
const fill = (t, v) => String(t || "").replaceAll("{c}", v.c || "").replaceAll("{a}", v.a || "").replaceAll("{r}", v.r || "");
const SCOPE_TH = { state: "ระดับรัฐ", multi: "ระดับโลก · หลายประเทศ", all: "ระดับโลก · ทุกประเทศ", wb: "คำแนะนำของธนาคารโลก" };

const pickWeighted = list => { let r = Math.random() * list.reduce((s, e) => s + e.w, 0); return list.find(e => (r -= e.w) < 0) || list[0]; };
const between = ([a, b]) => Math.round((a + Math.random() * (b - a)) * 10) / 10;
const shuffle = a => { const x = [...a]; for (let i = x.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [x[i], x[j]] = [x[j], x[i]]; } return x; };

// ================= เวลาท้องถิ่น (ตาม TZ_NAME) =================
function localNow() {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: TZN, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date()).map(x => [x.type, x.value]));
  const y = +p.year, mo = +p.month, d = +p.day, h = +p.hour, mi = +p.minute;
  const dayIdx = Math.floor(Date.UTC(y, mo - 1, d) / 86400000);
  const offsetMs = Date.UTC(y, mo - 1, d, h, mi) - Math.floor(Date.now() / 60000) * 60000;
  return { dayIdx, hour: h + mi / 60, offsetMs };
}
// ช่วงเวลาของแต่ละระดับ: state = วัน · multi = สัปดาห์ (เริ่มวันจันทร์) · all = 14 วัน
const PERIOD = {
  state: { days: 1, win: [9, 22], gap: 0, def: [1, 3], th: "วันละ" },
  multi: { days: 7, win: [8, 7 * 24 - 4], gap: 18, def: [1, 3], th: "สัปดาห์ละ" },
  all: { days: 14, win: [8, 14 * 24 - 6], gap: 48, def: [1, 3], th: "ทุก 2 สัปดาห์" },
};
function periodStart(scope, dayIdx) {
  const L = PERIOD[scope].days;
  if (L === 1) return dayIdx;
  if (L === 7) return dayIdx - ((dayIdx + 3) % 7);          // จันทร์ = 0 (1970-01-01 เป็นวันพฤหัสบดี)
  return dayIdx - (dayIdx % 14);
}
async function cfgOf(scope) {
  const raw = (await getMeta("ev_cfg:" + scope)) || "", m = raw.match(/^(\d+)-(\d+)$/), d = PERIOD[scope].def;
  const lo = m ? +m[1] : d[0], hi = m ? +m[2] : d[1];
  return { lo: Math.min(lo, hi), hi: Math.max(lo, hi) };
}
// จำนวนครั้งในช่วงเวลา: สุ่มระหว่าง lo-hi โดยค่าน้อยออกบ่อยกว่า (ครั้งน้อยพบบ่อย ครั้งมากพบน้อย)
function rollCount(lo, hi) {
  const ks = []; for (let k = lo; k <= hi; k++) ks.push({ k, w: hi - k + 1 });
  return pickWeighted(ks).k;
}
function makePlan(scope, cfg, from = 0, keep = null) {
  const P = PERIOD[scope], n = rollCount(cfg.lo, cfg.hi), a = Math.max(P.win[0], from), b = P.win[1];
  const kept = keep ? keep.times.filter((_, k) => keep.fired.includes(k)) : [], times = [...kept];
  const want = Math.max(0, n - kept.length);
  for (let tries = 0, added = 0; added < want && a < b && tries < 200; tries++) {
    const t = Math.round((a + Math.random() * (b - a)) * 4) / 4;
    if (times.every(x => Math.abs(x - t) >= P.gap)) { times.push(t); added++; }
  }
  const fresh = times.slice(kept.length).sort((x, y) => x - y), all = [...kept, ...fresh];
  return { n: all.length, times: all, fired: kept.map((_, k) => k) };
}
async function planOf(scope, create = true) {
  const { dayIdx, hour } = localNow(), start = periodStart(scope, dayIdx), key = `ev_plan:${scope}:${start}`;
  let plan = null; try { plan = JSON.parse((await getMeta(key)) || "null"); } catch { plan = null; }
  const elapsed = (dayIdx - start) * 24 + hour;
  if (!plan && create) { plan = makePlan(scope, await cfgOf(scope), elapsed + 0.25); await setMeta(key, JSON.stringify(plan)); }   // สร้างแผนกลางช่วงเวลาจะวางเวลาเฉพาะในอนาคต ไม่ยิงรวดเดียว
  return { plan, key, start, elapsed };
}

// ================= คำเสนอเหตุการณ์ =================
const row = (...b) => new ActionRowBuilder().addComponents(...b);
const btn = (id, label, style) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);

async function offerPayload(ev, c) {
  const pts = (await histPts(c.code, 30)).map(h => h.rate), nr = p8(c.rate * (1 + ev.impact / 100)), scope = ev.scope || "state";
  const e = new EmbedBuilder().setColor(scope === "state" ? COL.gold : COL.blue)
    .setTitle(`${scope === "state" ? "ข้อเสนอเหตุการณ์" : scope === "wb" ? "ข้อเสนอจากธนาคารโลก" : "ข้อเสนอเหตุการณ์ระดับโลก"} · ${c.code}`)
    .setDescription(`## ${ev.title}\n${ev.body}`)
    .addFields(
      { name: "ผลต่ออัตราแลกเปลี่ยนหากยอมรับเหตุการณ์", value: `${dir(ev.impact)} ${sgn(ev.impact)}\n${fmt(c.rate)} USD เป็น ${fmt(nr)} USD (ทยอยปรับเป็นเฟส)`, inline: true },
      { name: "กำหนดตอบรับ", value: `<t:${unix(ev.expires_at)}:R>`, inline: true });
  if (ev.cause) e.addFields({ name: "ต้นเหตุ / ที่มา", value: String(ev.cause).slice(0, 900) });
  if (scope !== "state") e.addFields({ name: "ประเภท", value: SCOPE_TH[scope] + (ev.region_id ? ` · ภูมิภาค ${labelOf(ev.region_id)}` : ""), inline: true });
  e.setImage(lineURL(pts, ev.impact >= 0, 560, 220))
    .setFooter({ text: "การยอมรับสัญญาไม่ถือเป็นการยอมรับเหตุการณ์ หากปฏิเสธหรือไม่ตอบรับภายในกำหนด เหตุการณ์จะไม่มีผลใดๆ" });
  return { embeds: [e], components: [row(btn(`ev:a:${ev.id}`, "ยอมรับเหตุการณ์", ButtonStyle.Success), btn(`ev:d:${ev.id}`, "ปฏิเสธ", ButtonStyle.Danger))] };
}

// ผู้มีสิทธิ์เป็นประเทศต้นเหตุ/คู่กรณี: ต้องมีเจ้าของที่ยอมรับสัญญาฉบับปัจจุบัน ไม่ล็อก ยังมีมูลค่า และเลือกภูมิภาคแล้ว (ถ้าระบบมีภูมิภาค)
async function actorPool(excludeCodes = []) {
  const ex = new Set(excludeCodes.map(x => String(x).toUpperCase()));
  const rs = await q(`select c.code,c.name,c.country,c.rate,c.owner_id from currencies c
    where c.owner_id is not null and c.locked=0 and c.rate>0 and coalesce(c.kind,'rp')='rp'
    and c.created_at <= datetime('now','-${Math.floor(NEW_CURRENCY_DAYS)} day') and ${SIGNED_SQL("c")}`);
  await economy.loadProfiled();
  const needEco = await economy.economyOn();
  return rs.filter(c => !ex.has(c.code) && (!REGION.on || regionOf(c.code) != null) && (!needEco || economy.hasProfile(c.code)));
}
// เลือกประเทศต้นเหตุ: ภูมิภาคเดียวกับเป้าหมาย 80% (ถ้ามี) ที่เหลือสุ่มข้ามภูมิภาค
function chooseActor(target, pool) {
  if (!pool.length) return null;
  const same = pool.filter(p => REGION.on && regionOf(p.code) != null && regionOf(p.code) === regionOf(target.code));
  const use = same.length && (Math.random() < 0.8 || same.length === pool.length) ? same : pool;
  return use[Math.floor(Math.random() * use.length)];
}

// สร้างข้อเสนอให้สกุลเงินหนึ่ง: opts = { event, scope, group_id, impact, body, actor (แถวสกุลเงิน), cause, regionId, noMutual }
// ทุกข้อเสนอเก็บ cause และ actor_code ไว้ในฐานข้อมูลและแสดงให้เจ้าของเห็น เหตุการณ์ที่ต้องมีผู้กระทำจะไม่ถูกสร้างถ้าหาผู้กระทำจริงไม่ได้
export async function createOffer(c, opts = {}) {
  const scope = opts.scope || "state";
  let e = opts.event, actor = opts.actor || null;
  if (!e) {
    const pool = await actorPool([c.code]);
    const list = STATE_EVENTS.filter(x => !needsActor(x) || pool.length);
    e = pickWeighted(list);
    if (needsActor(e)) actor = chooseActor(c, pool);
  } else if (needsActor(e) && !actor && e.id !== "wb") {
    actor = chooseActor(c, await actorPool([c.code]));
    if (!actor) return "none";                                              // ไม่มีต้นเหตุที่เป็นประเทศจริง จึงไม่สร้างเหตุการณ์ที่อ้างถึงผู้กระทำ
  }
  const vars = { c: c.country || c.code, a: actor ? (actor.country || actor.code) : "", r: opts.regionId ? labelOf(opts.regionId) : "" };
  const requestedImpact = Number(opts.impact ?? between(e.imp));
  // เหตุการณ์ทั่วไปถูกลดความชันแบบไม่เป็นเส้นตรงก่อนใช้เพดาน เพื่อไม่ให้ข่าวครั้งเดียวสร้างช็อกสูงเกินจริง
  // เช่น ผลดิบ 12% จะกลายเป็น 4% ส่วนเหตุการณ์ Bubble Burst ใช้กรอบการปรับฐานเฉพาะและไม่ผ่านการบีบนี้
  const softenedImpact = Math.sign(requestedImpact) * (Math.abs(requestedImpact) / (1 + Math.abs(requestedImpact) / RULES.valuation.offerEventScale));
  const impact = e.id === "bubble_burst"
    ? -clamp(Math.abs(requestedImpact), RULES.bubble.minImpactPct, RULES.bubble.maxImpactPct)
    : clamp(softenedImpact, -RULES.valuation.offerEventMaxPct, RULES.valuation.offerEventMaxPct);
  const body = opts.body || fill(e.desc, vars);
  const cause = opts.cause ?? (e.cause ? fill(e.cause, vars) : "");
  await q("insert into awb_events (code,owner_id,type,title,body,impact,expires_at,scope,group_id,actor_code,cause,region_id) values (?,?,?,?,?,?,?,?,?,?,?,?)",
    [c.code, c.owner_id, e.id, e.title, body, impact, sqlTime(Date.now() + OFFER_HOURS * 3600e3), scope, opts.group_id ?? null, actor?.code || null, cause || null, opts.regionId ?? null]);
  const [ev] = await q("select * from awb_events where code=? order by id desc limit 1", [c.code]);
  const payload = await offerPayload(ev, c);
  console.log(`[event] ข้อเสนอ ${scope} ${c.code} "${e.title}" ${sgn(impact)} ต้นเหตุ ${actor?.code || "-"} (id ${ev.id})`);
  let how = "none";
  if (await dm(c.owner_id, payload)) how = "dm";
  else {
    try {
      const id = await feed.channelOf("events") || await getMeta("announce");
      if (id) {
        const ch = await ctx.bot.channels.fetch(id);
        await ch.send({ content: `<@${c.owner_id}> ขอแจ้งข้อเสนอเหตุการณ์สำหรับสกุลเงิน ${c.code}`, ...payload, allowedMentions: { users: [c.owner_id] } });
        how = "channel";
      }
    } catch (err) { console.error("offer channel:", err.message); }
  }
  // เหตุการณ์ระดับรัฐที่มีคู่กรณี: ประเทศต้นเหตุได้ข้อเสนอของตนเองด้วย (ต้องกดยอมรับเอง)
  if (how !== "none" && scope === "state" && e.mutual && actor && !opts.noMutual) {
    try {
      const [pend] = await q("select 1 as x from awb_events where code=? and status='pending' limit 1", [actor.code]);
      if (!pend) {
        const aImp = Math.round(impact * (e.af ?? 0.5) * 10) / 10;
        if (Math.abs(aImp) >= 0.1) await createOffer(actor, { event: { ...e, id: e.id + "_a", title: e.title + " (ฝั่งผู้ดำเนินการ)" }, scope: "state", impact: aImp, body: fill(e.ad || e.desc, { c: c.country || c.code, a: actor.country || actor.code }), cause: fill(e.cause, vars), actor: c, noMutual: true });
      }
    } catch (err) { console.error("mutual offer:", err.message); }
  }
  return how;
}

// ส่งข้อเสนอที่ยังรอการตอบรับให้เจ้าของใหม่อีกครั้งหลังการโอนบัญชี
export async function resendPendingOwnerOffers(code, ownerId) {
  const C = String(code || "").toUpperCase();
  const [c] = await q("select code,name,country,rate from currencies where code=?", [C]);
  if (!c) return { sent: 0, total: 0 };
  const pending = await q("select * from awb_events where code=? and owner_id=? and status='pending' order by id", [C, String(ownerId)]);
  let sent = 0;
  for (const ev of pending) {
    const payload = await offerPayload(ev, c);
    let ok = await dm(ownerId, payload);
    if (!ok) {
      try {
        const id = await feed.channelOf("events") || await getMeta("announce");
        if (id) {
          const ch = await ctx.bot.channels.fetch(id);
          await ch.send({ content: `<@${ownerId}> มีข้อเสนอเหตุการณ์ที่ยังรอการตอบรับสำหรับสกุลเงิน ${C}`, ...payload, allowedMentions: { users: [String(ownerId)] } });
          ok = true;
        }
      } catch (err) { console.error("event owner transfer offer:", err.message); }
    }
    if (ok) sent++;
  }
  return { sent, total: pending.length };
}

// สกุลเงินที่มีสิทธิ์รับเหตุการณ์: มีเจ้าของ ไม่ล็อก ยังมีมูลค่า เจ้าของยอมรับสัญญาฉบับปัจจุบัน เลือกภูมิภาคแล้ว ไม่มีข้อเสนอค้าง และเจ้าของไม่ปิดการแจ้งเตือน
async function eligible({ minAgeDays = NEW_CURRENCY_DAYS, cooldownDays = 0 } = {}) {
  const rs = await q(`select c.code,c.name,c.country,c.rate,c.owner_id from currencies c
    where c.owner_id is not null and c.locked=0 and c.rate>0 and coalesce(c.kind,'rp')='rp'
    and c.created_at <= datetime('now','-${Math.floor(minAgeDays)} day')
    and ${SIGNED_SQL("c")}
    and not exists (select 1 from awb_events e where e.code=c.code and e.status='pending')
    ${cooldownDays > 0 ? `and not exists (select 1 from awb_events e where e.code=c.code and e.created_at > datetime('now','-${Math.floor(cooldownDays)} day'))` : ""}`);
  if (!rs.length) return [];
  const off = new Set((await q(`select k from meta where v='0' and k like 'dm:%'`)).map(x => x.k));
  await economy.loadProfiled();
  const needEco = await economy.economyOn();
  const resting = await restingNow();
  const frozen = await frozenCodesNow();
  return rs.filter(c => !off.has("dm:" + c.owner_id) && !resting.has(c.owner_id) && !frozen.has(String(c.code).toUpperCase())
    && (!REGION.on || regionOf(c.code) != null) && (!needEco || economy.hasProfile(c.code)));
}

// ================= เหตุการณ์ระดับรัฐ =================
export async function fireState() {
  const pool = await eligible({ cooldownDays: STATE_COOLDOWN_DAYS });
  if (!pool.length) return { sent: 0, why: "ไม่มีรัฐที่มีสิทธิ์" };
  const c = pool[Math.floor(Math.random() * pool.length)];
  return { sent: (await createOffer(c)) !== "none" ? 1 : 0, code: c.code };
}

// ================= เหตุการณ์ระดับโลก (หลายประเทศ / ทุกประเทศ) =================
// multi: เลือกภูมิภาคที่มีประเทศมีสิทธิ์ตั้งแต่ 2 ประเทศ แล้วสุ่ม 2-6 ประเทศจากภูมิภาคนั้น (ถ้าระบบยังไม่มีภูมิภาคจะสุ่มจากทั้งหมด)
// all: ทุกประเทศที่มีสิทธิ์ · ประเทศต้นกำเนิดรับผลเต็ม ภูมิภาคเดียวกันเต็ม ภูมิภาคอื่นลดตามตัวคูณข้ามภูมิภาค
// opts: { eventId, codes (เฉพาะ multi), manual }
export async function fireWorld(scope, opts = {}) {
  const list = CATALOG[scope];
  let pool = await eligible();
  if (opts.codes?.length) { const want = new Set(opts.codes); pool = pool.filter(c => want.has(c.code)); }
  let regionId = null;
  if (scope === "multi") {
    if (pool.length < 2) return { sent: 0, why: "ต้องมีสกุลเงินที่มีสิทธิ์อย่างน้อย 2 สกุล" };
    if (!opts.codes?.length) {
      if (REGION.on) {
        const groups = new Map();
        for (const c of pool) { const r = regionOf(c.code); if (r != null) (groups.get(r) || groups.set(r, []).get(r)).push(c); }
        const ok = [...groups].filter(([, v]) => v.length >= 2);
        if (!ok.length) return { sent: 0, why: "ไม่มีภูมิภาคที่มีประเทศมีสิทธิ์อย่างน้อย 2 ประเทศ (ตรวจ /region list และการยอมรับสัญญา)" };
        const total = ok.reduce((a, [, v]) => a + v.length, 0); let r = Math.random() * total, pick = ok[0];
        for (const g of ok) { r -= g[1].length; if (r < 0) { pick = g; break; } }
        regionId = pick[0]; pool = shuffle(pick[1]).slice(0, Math.min(pick[1].length, 2 + Math.floor(Math.random() * 5)));
      } else pool = shuffle(pool).slice(0, Math.min(pool.length, 2 + Math.floor(Math.random() * Math.min(5, Math.max(1, Math.ceil(pool.length * 0.4))))));
    } else if (REGION.on) {
      const rs = new Set(pool.map(c => regionOf(c.code))); if (rs.size === 1) regionId = [...rs][0];
    }
  } else if (!pool.length) return { sent: 0, why: "ไม่มีสกุลเงินที่มีสิทธิ์" };

  // ต้นเหตุ: เลือกประเทศจริง (multi: จากสมาชิกในกลุ่ม · all: จากประเทศที่ยอมรับสัญญา) เหตุการณ์ที่ต้องมีผู้กระทำจะไม่ถูกเลือกถ้าไม่มีผู้กระทำ
  const actors = scope === "multi" ? pool : await actorPool();
  const usable = list.filter(x => !needsActor(x) || actors.length);
  const e = (opts.eventId && list.find(x => x.id === opts.eventId && (!needsActor(x) || actors.length))) || pickWeighted(usable);
  const actor = needsActor(e) ? actors[Math.floor(Math.random() * actors.length)] : null;
  const vars = { c: "", a: actor ? (actor.country || actor.code) : "", r: regionId ? labelOf(regionId) : "" };
  const desc = fill(e.desc, vars), cause = fill(e.cause, vars);
  await q("insert into world_events (scope,type,title,body,n_targets,origin_code,cause) values (?,?,?,?,?,?,?)", [scope, e.id, e.title, desc, pool.length, actor?.code || null, cause]);
  const [w] = await q("select id from world_events order by id desc limit 1");
  const sent = [], fail = [];
  const head = new EmbedBuilder().setColor(COL.blue).setTitle(`เหตุการณ์${SCOPE_TH[scope]} · ${e.title}`)
    .setDescription(`${desc}\n\n**ต้นเหตุ:** ${cause}${regionId ? `\n**ภูมิภาค:** ${labelOf(regionId)}` : ""}\n\n**${scope === "all" ? "ทุกประเทศที่มีสิทธิ์" : "ประเทศที่เกี่ยวข้อง"} (${pool.length})**\n${pool.map(c => `${c.country} (${c.code})`).join(" · ").slice(0, 1400)}\n\nเจ้าของสกุลเงินแต่ละประเทศจะได้รับข้อเสนอ และต้องกดยอมรับเองภายใน ${RULES.offerHours} ชั่วโมง ผลต่อแต่ละประเทศไม่เท่ากัน`)
    .setFooter(foot()).setTimestamp();
  await feed.post("events", { embeds: [head] });
  for (const c of pool) {
    const isActor = actor && c.code === actor.code;
    const factor = 0.6 + Math.random() * 0.8, base = between(e.imp);
    // ภูมิภาค: ต้นเหตุและประเทศภูมิภาคเดียวกันรับเต็ม · ภูมิภาคอื่น (เฉพาะเหตุการณ์ทุกประเทศ) ลดลงตามตัวคูณข้ามภูมิภาค
    const reg = scope === "all" && actor ? 0.5 + 0.5 * regionFactor([actor.code], c.code) : 1;
    let impact = Math.round(base * factor * (isActor ? (e.af ?? 1) : 1) * reg * 10) / 10;
    if (Math.abs(impact) < 0.5 && !(isActor && (e.af ?? 1) < 0)) impact = Math.sign(base) * 0.5;
    const body = isActor ? `${desc} (ผลกระทบต่อ ${c.country} ในฐานะประเทศต้นเหตุ)` : `${desc} (ผลกระทบต่อ ${c.country})`;
    const how = await createOffer(c, { event: e, scope, group_id: w.id, impact, body, cause, actor: actor && !isActor ? actor : (isActor ? actor : null), regionId }).catch(() => "none");
    (how === "none" ? fail : sent).push(c.code);
    await sleep(500);                                         // เว้นจังหวะ ไม่ชนข้อจำกัดอัตราการส่งข้อความของ Discord
  }
  await q("update world_events set n_targets=? where id=?", [sent.length, w.id]);
  if (!sent.length) await q("update world_events set status='closed', summarized=1 where id=?", [w.id]);
  return { sent: sent.length, fail, id: w.id, title: e.title, targets: pool.length, actor: actor?.code || null, region: regionId ? labelOf(regionId) : null };
}

// ================= Currency Bubble Burst =================
// ตรวจจากการแข็งค่าติดต่อกันหลายรอบ + ความเปราะบางมหภาค ไม่ใช้ราคา USD ต่อหน่วยเป็นตัวตัดสิน
const BUBBLE = RULES.bubble;
const monthKey = () => new Date().toLocaleDateString("sv-SE", { timeZone: TZN }).slice(0, 7);
const cleanAI = (v, max = 700) => String(v || "").replace(/@everyone|@here|<@!?\d+>/g, "[mention]").replace(/[<>]/g, "").replace(/\s+/g, " ").trim().slice(0, max);

export function bubbleMomentum(history = []) {
  const recent = [...history].slice(0, 12);
  let streak = 0, sharpGains = 0, largeGains = 0, product = 1;
  for (const row of recent) {
    const ch = Number(row.change_pct);
    if (!Number.isFinite(ch) || ch <= 0) break;
    streak++;
    product *= 1 + ch / 100;
    if (ch >= BUBBLE.sharpGainPct) sharpGains++;
    if (ch >= BUBBLE.largeGainPct) largeGains++;
  }
  const cumulativePct = (product - 1) * 100;
  const naturalQualified = streak >= BUBBLE.minConsecutiveGains && sharpGains >= BUBBLE.minSharpGains &&
    largeGains >= 2 && cumulativePct >= BUBBLE.minCumulativePct;
  return { streak, sharpGains, largeGains, cumulativePct: +cumulativePct.toFixed(2), naturalQualified };
}

async function bubbleCandidatePool({ natural = false, forced = false } = {}) {
  const pool = await eligible({ minAgeDays: BUBBLE.minAgeDays });
  if (!pool.length) return [];
  const since = `-${BUBBLE.lookbackDays} day`;
  const logs = await q(`select l.code,l.change_pct,r.started_at,r.kind from analysis_log l
    join analysis_runs r on r.id=l.run_id
    where r.started_at>=datetime('now',?) and coalesce(r.kind,'')!='recheck'
    order by r.started_at desc limit 1800`, [since]);
  const byCode = new Map();
  for (const row of logs) {
    const key = String(row.code).toUpperCase();
    if (!byCode.has(key)) byCode.set(key, []);
    const a = byCode.get(key);
    if (a.length < 12) a.push({ change_pct: Number(row.change_pct) || 0, started_at: row.started_at });
  }
  const econRows = await q(`select e.code,e.gdp,e.growth,e.infl,e.unemp,e.stab,e.reserves,e.rating,e.trade_bal,
      coalesce((select sum(d.principal) from econ_debts d where d.code=e.code and d.status='active'),0) as debt
    from economies e`);
  const econ = new Map(econRows.map(x => [String(x.code).toUpperCase(), x]));
  const cooldown = await q(`select distinct code from currency_bubble_events where created_at>=datetime('now',?) and status!='undelivered'`, [`-${BUBBLE.cooldownDays} day`]);
  const cooling = new Set(cooldown.map(x => String(x.code).toUpperCase()));
  const out = [];
  for (const c of pool) {
    if (cooling.has(c.code) && !forced) continue;      // แอดมินสั่งบังคับไม่ติดช่วงพัก
    const h = byCode.get(c.code) || [];
    const momentum = bubbleMomentum(h);
    if (natural && !momentum.naturalQualified) continue;
    const e = econ.get(c.code) || null;
    const gdp = Number(e?.gdp) || 0, debt = Number(e?.debt) || 0, reserves = Number(e?.reserves) || 0;
    const macro = {
      gdp_usd: gdp || null,
      growth_pct: e ? Number(e.growth) : null,
      inflation_pct: e ? Number(e.infl) : null,
      unemployment_pct: e ? Number(e.unemp) : null,
      stability: e ? Number(e.stab) : null,
      debt_gdp_pct: gdp > 0 ? +(debt / gdp * 100).toFixed(1) : null,
      reserves_gdp_pct: gdp > 0 ? +(reserves / gdp * 100).toFixed(1) : null,
      rating: e?.rating || null,
      trade_balance_usd: e ? Number(e.trade_bal) : null,
    };
    let fragility = 0;
    if (macro.inflation_pct != null && macro.inflation_pct >= 8) fragility += 12;
    if (macro.growth_pct != null && macro.growth_pct < 0) fragility += 12;
    if (macro.stability != null && macro.stability < 45) fragility += 12;
    if (macro.debt_gdp_pct != null && macro.debt_gdp_pct >= 80) fragility += 8;
    if (macro.reserves_gdp_pct != null && macro.reserves_gdp_pct < 5) fragility += 8;
    const momentumScore = Math.min(60, momentum.streak * 7 + momentum.sharpGains * 7 + Math.max(0, momentum.cumulativePct) * 0.55);
    out.push({ code: c.code, name: c.name, country: c.country, owner_id: c.owner_id, rate: Number(c.rate),
      momentum, macro, preRisk: Math.min(100, Math.round(momentumScore + fragility)) });
  }
  return out.sort((a, b) => b.preRisk - a.preRisk || b.momentum.cumulativePct - a.momentum.cumulativePct).slice(0, BUBBLE.maxCandidates);
}

const bubblePrompt = (candidates, forced) => `คุณคือคณะผู้ประเมินความเสี่ยงมูลค่าค่าเงินในระบบเศรษฐกิจจำลอง
ภารกิจ: เลือกประเทศเดียวที่มีความเสี่ยงต่อการปรับฐาน/ฟองสบู่แตกสูงที่สุดจากข้อมูลที่ให้มา
${forced ? 'เป็นการเรียกเหตุการณ์โดยผู้ดูแลระบบ ให้เลือกผู้ที่มีความเสี่ยงสูงสุดในกลุ่ม แม้ยังไม่ถึงระดับวิกฤตเต็มรูปแบบ และปรับความรุนแรงให้เหมาะสม' : 'เป็นการตรวจตามธรรมชาติ ต้องเลือกเฉพาะกรณีที่มีสัญญาณรุนแรงและสอดคล้องหลายด้าน หากไม่มีผู้เข้าเกณฑ์ให้ส่ง target_code เป็น null'}
หลักเกณฑ์สำคัญ:
- ห้ามใช้ราคาแลกเปลี่ยน USD ต่อหนึ่งหน่วยเป็นเหตุผลว่าค่าเงินแพงหรือเป็นฟองสบู่ เพราะหน่วยเงินแต่ละประเทศต่างกัน
- ให้น้ำหนักกับการแข็งค่าติดต่อกันหลายรอบ (consecutive gains), การเพิ่มขึ้นสะสม และความเร็วที่เพิ่มขึ้น
- เปรียบเทียบการแข็งค่ากับการเติบโต ผลิตภาพ ดุลการค้า ทุนสำรอง เงินเฟ้อ หนี้ ความมั่นคง และความสามารถรองรับเงินทุน
- การแข็งค่าหลายครั้งอย่างเดียวเป็นสัญญาณเตือน ไม่ใช่ข้อพิสูจน์ฟองสบู่ ต้องพิจารณาว่าปัจจัยพื้นฐานรองรับหรือไม่
- หากไม่มีข้อมูลเศรษฐกิจ ให้ลดความเชื่อมั่นและอย่าสมมติว่าข้อมูลที่ขาดหายเป็นปัจจัยลบ
- เลือกเพียงหนึ่งประเทศจากรายการเท่านั้น ห้ามสร้างรหัสประเทศใหม่
- ประเมินขนาดการปรับฐานอย่างมีสัดส่วน ไม่ใช้ความเสียหายรุนแรงเกินจำเป็น
ข้อมูลผู้สมัคร: ${JSON.stringify(candidates)}
ตอบ JSON เดียว: {"target_code":"รหัสจากรายการหรือ null","risk_score":0-100,"confidence":0-1,"correction_pct":3-9,"reason":"เหตุผลสั้น ๆ ที่ชี้ทั้งแรงแข็งค่าและความเปราะบาง/ปัจจัยพื้นฐานที่รองรับ","event_body":"ข้อความเหตุการณ์ภาษาไทยไม่เกิน 350 ตัวอักษร"}`;

// บังคับใช้ฟองสบู่แตกทันที (ไม่ผ่านข้อเสนอ): บันทึกเป็นเหตุการณ์ที่เกิดแล้ว ทยอยปรับเป็นเฟส แล้วแจ้งเจ้าของและฟีดหลังเกิดเหตุเท่านั้น
async function applyForcedBubble(c, { title, body, cause, impact }) {
  const [cur] = await q("select * from currencies where code=?", [c.code]);
  if (!cur || !(Number(cur.rate) > 0) || cur.locked) return "none";
  if (await crisis.isActive(c.code)) return "none";          // อยู่ในวิกฤตฟองสบู่อยู่แล้ว ไม่ซ้อน
  // บันทึกกราฟ/ประวัติของระบบต้องเขียนชัดว่าฟองสบู่แตกและจะดิ่งต่อเนื่องจนกว่ารัฐจะแก้ไข
  title = "ฟองสบู่แตก: ค่าเงินปรับฐานต่อเนื่องจนกว่ารัฐจะมีนโยบายแก้ไข";
  body = `${body}\n${CRISIS_PUBLIC}`;
  await q("insert into awb_events (code,owner_id,type,title,body,impact,expires_at,scope,cause,status,decided_at) values (?,?,?,?,?,?,datetime('now'),'state',?,'accepted',datetime('now'))",
    [c.code, c.owner_id, "bubble_burst", title, body, impact, cause || null]);
  const [ev] = await q("select * from awb_events where code=? and type='bubble_burst' order by id desc limit 1", [c.code]);
  let nPh = 0, spread = [];
  try {
    nPh = await phases.scheduleEvent(ev.id, c.code, impact, title, body);
    await crisis.startCrisis(c.code, "event", { startRate: Number(cur.rate) });
    spread = await crisis.spreadBubble(c.code);
    economy.shock(c.code, impact, "bubble_burst");
    const ctxText = `[AWB EVENT] สกุลเงิน ${c.code}: ${title} - ${body}${cause ? ` ต้นเหตุ: ${cause}` : ""} (กำลังทยอยปรับ ${sgn(impact)} เป็น ${nPh} เฟส ใช้เป็นบริบท ไม่ต้องปรับซ้ำ)`;
    await q(`insert into events (channel,author,content,analyzed) values ('AWB','AWB EVENT',${sq(ctxText)},0);`);
    await phases.tick();
  } catch (err) {
    console.error("forced bubble:", err.message);
    await q("update rate_phases set status='cancelled' where src=? and status in ('pending','applying')", ["e:" + ev.id]).catch(() => {});
    await q("delete from awb_events where id=?", [ev.id]).catch(() => {});
    return "none";
  }
  const target = p8(Number(cur.rate) * (1 + impact / 100));
  const pts = (await histPts(c.code, 30)).map(h => h.rate);
  const emb = new EmbedBuilder().setColor(COL.down).setTitle(`💥 ฟองสบู่ค่าเงินแตก · ${c.code}`)
    .setDescription(`**${c.country || c.name || c.code}** (${c.code})\n${body}\n\nเป้าหมายอัตราแลกเปลี่ยน ${dir(impact)} ${sgn(impact)} เป็น **${fmt(target)} USD** (ทยอยปรับ ${nPh || 1} เฟส)\nผลกระทบแพร่ถึงทุกประเทศทั่วโลก ${spread.length} สกุลเงิน (ภูมิภาคเดียวกันโดนหนักกว่า)\n${CRISIS_PUBLIC}`)
    .setImage(lineURL(pts, false, 560, 220)).setFooter({ text: "แจ้งหลังเกิดเหตุ · ผู้ดูแลสกุลเงินดำเนินนโยบายแก้ไขได้ตามบทบาทสมมติ" }).setTimestamp();
  await feed.post("events", { embeds: [emb] }).catch(() => {});
  if (c.owner_id) await dm(c.owner_id, { embeds: [emb] }, true).catch(() => {});
  console.log(`[event] ฟองสบู่แตกบังคับ ${c.code} ${sgn(impact)} (event ${ev.id})`);
  return "forced";
}

async function assessBubble({ forced = false, natural = false } = {}) {
  const candidates = await bubbleCandidatePool({ natural, forced });
  if (!candidates.length) return { sent: false, why: natural ? "ไม่มีประเทศที่มีการแข็งค่าติดต่อกันถึงเกณฑ์คัดกรอง" : "ไม่มีสกุลเงินที่มีสิทธิ์รับเหตุการณ์" };
  const ai = await askGemini(bubblePrompt(candidates, forced), true, { deep: false, spread: true });
  const target = String(ai?.target_code || '').toUpperCase();
  const chosen = candidates.find(c => c.code === target);
  if (!chosen) return { sent: false, why: "AI ไม่ได้เลือกสกุลเงินจากรายชื่อที่ตรวจสอบได้" };
  const risk = clamp(Number(ai.risk_score) || 0, 0, 100);
  const confidence = clamp(Number(ai.confidence) || 0, 0, 1);
  if (!forced && (risk < BUBBLE.naturalRiskMin || confidence < 0.7)) {
    return { sent: false, why: "ผลประเมินยังไม่ถึงระดับความเสี่ยงที่กำหนดสำหรับการเกิดตามธรรมชาติ", code: chosen.code, risk };
  }
  const requested = Number(ai.correction_pct);
  const magnitude = clamp(Number.isFinite(requested) && requested > 0 ? requested : 3 + Math.max(0, risk - 60) * 0.12,
    BUBBLE.minImpactPct, BUBBLE.maxImpactPct);
  const impact = -Math.round(magnitude * 10) / 10;
  const title = "การปรับฐานมูลค่าค่าเงินหลังแรงแข็งค่าสะสม";
  const fallbackBody = `ค่าเงิน ${chosen.code} แข็งค่าขึ้นอย่างรวดเร็วต่อเนื่องหลายรอบ ทำให้ผู้ลงทุนเริ่มทบทวนมูลค่าและความคาดหวังต่อเศรษฐกิจ เกิดแรงขายและการปรับฐานของตลาด`;
  const body = cleanAI(ai.event_body, 350) || fallbackBody;
  const reason = cleanAI(ai.reason, 500) || "พบสัญญาณการแข็งค่ารวดเร็วร่วมกับความเสี่ยงด้านปัจจัยพื้นฐาน";
  await q(`insert into currency_bubble_events (code,trigger_type,risk_score,confidence,impact_pct,evidence,status)
    values (?,?,?,?,?,?,'dispatching')`, [chosen.code, forced ? 'admin' : 'natural', risk, confidence, impact,
    JSON.stringify({ momentum: chosen.momentum, macro: chosen.macro, reason })]);
  const [log] = await q("select id from currency_bubble_events where code=? order by id desc limit 1", [chosen.code]);
  // ฟองสบู่แตกเป็นเหตุการณ์บังคับ: ไม่มีข้อเสนอให้กดยอมรับ/ปฏิเสธ ค่าเงินทยอยปรับทันที แล้วแจ้งหลังเกิดเหตุ (ไม่มีการแจ้งเตือนระหว่างกระบวนการ)
  const how = await applyForcedBubble(chosen, { title, body, cause: reason, impact });
  const [sentEvent] = await q("select id from awb_events where code=? and type='bubble_burst' order by id desc limit 1", [chosen.code]);
  await q("update currency_bubble_events set event_id=?,status=? where id=?", [sentEvent?.id || null, how === 'none' ? 'undelivered' : 'sent', log.id]);
  if (how === 'none') return { sent: false, why: "สกุลเงินไม่อยู่ในสถานะที่รับเหตุการณ์ได้ (ล็อกหรือไม่มีมูลค่า) จึงไม่มีผลต่อค่าเงิน", code: chosen.code, risk };
  console.log(`[bubble] ${forced ? 'admin' : 'natural'} target=${chosen.code} risk=${risk} impact=${impact} offer=${sentEvent?.id || '-'}`);
  return { sent: true, code: chosen.code, country: chosen.country, risk, impact, reason, how, eventId: sentEvent?.id || null };
}

export async function triggerBubbleBurst() {
  return assessBubble({ forced: true, natural: false });
}

async function tickNaturalBubble() {
  if ((await getMeta('events_on')) === '0') return;
  const month = monthKey(), key = `bubble:natural:${month}`;
  const old = await getMeta(key);
  if (old === 'done' || (old && old.startsWith('running:') && Date.now() - Number(old.slice(8)) < 30 * 60e3)) return;
  await setMeta(key, `running:${Date.now()}`);
  try {
    if (Math.random() >= BUBBLE.monthlyChance) { await setMeta(key, 'done'); return; }
    const result = await assessBubble({ forced: false, natural: true });
    console.log('[bubble] monthly natural check:', JSON.stringify(result));
  } catch (e) {
    console.error('[bubble] monthly check failed:', e.message);
  } finally {
    await setMeta(key, 'done');
  }
}

// ปิดเหตุการณ์ระดับโลกเมื่อทุกข้อเสนอมีผลตอบรับหรือหมดเวลาแล้ว แล้วโพสต์สรุปเป็นข้อความเดียว
async function closeWorld() {
  for (const w of await q("select * from world_events where status='open'")) {
    const [pd] = await q("select count(*) as n from awb_events where group_id=? and status='pending'", [w.id]);
    if (pd.n > 0) continue;
    const rs = await q("select code,status,impact from awb_events where group_id=? order by impact desc", [w.id]);
    const acc = rs.filter(r => r.status === "accepted"), dec = rs.filter(r => r.status === "declined").length, exp = rs.filter(r => r.status === "expired").length;
    const e = new EmbedBuilder().setColor(w.scope === "all" ? COL.gray : COL.blue).setTitle(`สรุปเหตุการณ์${SCOPE_TH[w.scope]} · ${w.title}`)
      .setDescription(`ยอมรับ **${acc.length}** · ปฏิเสธ **${dec}** · หมดเวลา **${exp}** จาก ${rs.length} ประเทศ`);
    if (acc.length) e.addFields({ name: "ประเทศที่ยอมรับ (ค่าเงินกำลังทยอยปรับเป็นเฟส)", value: acc.map(r => `${r.code} ${sgn(r.impact)}`).join(" · ").slice(0, 1000) });
    e.setFooter(foot()).setTimestamp();
    await q("update world_events set status='closed', summarized=1 where id=?", [w.id]);
    await feed.post("events", { embeds: [e] });
  }
}

// ================= ตัวตั้งเวลา: ทำงานทุก 10 นาที =================
export async function tick() {
  try {
    await sweepExpiredStints().catch(e => console.error("events.rest-resume:", e.message));
    await q(`update contracts set status='expired' where status='pending' and expires_at is not null and expires_at < datetime('now')
      and not exists (select 1 from rest_stints r where (r.currency_code=contracts.code or (r.currency_code is null and r.user_id=contracts.user_id))
        and r.started_at<=datetime('now') and r.ends_at>datetime('now')
        and (r.ended_at is null or r.ended_at>datetime('now')))`);
    if ((await getMeta("events_on")) === "0") return;
    await q(`update awb_events set status='expired', decided_at=datetime('now')
      where status='pending' and expires_at < datetime('now')
        and not exists (select 1 from rest_stints r where (r.currency_code=awb_events.code or (r.currency_code is null and r.user_id=awb_events.owner_id))
          and r.started_at<=datetime('now') and r.ends_at>datetime('now')
          and (r.ended_at is null or r.ended_at>datetime('now')))`);
    for (const ev of await q(`select * from awb_events where status='pending' and reminded=0 and expires_at < datetime('now','+8 hour')
      and not exists (select 1 from rest_stints r where (r.currency_code=awb_events.code or (r.currency_code is null and r.user_id=awb_events.owner_id))
        and r.started_at<=datetime('now') and r.ends_at>datetime('now')
        and (r.ended_at is null or r.ended_at>datetime('now')))`)) {
      await q("update awb_events set reminded=1 where id=?", [ev.id]);
      await dm(ev.owner_id, { content: `ขอเรียนแจ้งว่าข้อเสนอเหตุการณ์ "${ev.title}" ของสกุลเงิน **${ev.code}** จะสิ้นสุดระยะเวลาตอบรับภายใน 8 ชั่วโมง หากไม่ตอบรับ เหตุการณ์จะไม่มีผลใดๆ` });
    }
    for (const scope of ["state", "multi", "all"]) {
      const { plan, key, elapsed } = await planOf(scope);
      let changed = false;
      for (let k = 0; k < plan.times.length; k++) {
        if (plan.fired.includes(k) || elapsed < plan.times[k]) continue;
        plan.fired.push(k); changed = true;
        await setMeta(key, JSON.stringify(plan));                      // บันทึกก่อนส่ง กันส่งซ้ำเมื่อบอทเริ่มใหม่
        try { const r = scope === "state" ? await fireState() : await fireWorld(scope); console.log(`event ${scope}:`, JSON.stringify(r)); }
        catch (e) { console.error(`event ${scope}:`, e.message); }
      }
      if (changed) await setMeta(key, JSON.stringify(plan));
    }
    await tickNaturalBubble();
    await closeWorld();
  } catch (e) { console.error("events.tick:", e.message); }
}

// ================= กดยอมรับ/ปฏิเสธ =================
export async function onButton(i, act, id) {
  if (!i.deferred && !i.replied) await i.deferUpdate();
  const [ev] = await q("select *, (expires_at < datetime('now')) as late from awb_events where id=?", [id]);
  if (!ev) return i.followUp({ content: "ไม่พบเหตุการณ์ที่ระบุ", ...eph() });
  if (await isCurrencyFrozen(ev.code))
    return i.followUp({ content: `สกุลเงิน ${ev.code} ถูกแช่แข็งอยู่ คำขอเหตุการณ์จะยังไม่ถูกดำเนินการระหว่างพัก`, ...eph() });
  if (i.user.id !== ev.owner_id) return i.followUp({ content: "เหตุการณ์นี้ไม่ใช่ของท่าน", ...eph() });
  if (ev.status !== "pending") return i.followUp({ content: `เหตุการณ์นี้${STATUS[ev.status] || "ได้รับการดำเนินการแล้ว"}`, ...eph() });
  const old = i.message.embeds.map(e => EmbedBuilder.from(e));
  if (ev.late) {
    await q("update awb_events set status='expired', decided_at=datetime('now') where id=?", [id]);
    return i.editReply({ content: "ข้อเสนอนี้สิ้นสุดระยะเวลาตอบรับแล้ว ไม่มีผลต่ออัตราแลกเปลี่ยน", embeds: old, components: [] });
  }
  console.log(`[event] ${i.user.tag || i.user.id} ${act === "a" ? "ยอมรับ" : "ปฏิเสธ"}เหตุการณ์ #${id} ${ev.code} "${ev.title}" ${sgn(ev.impact)}`);
  if (act === "d") {
    await q("update awb_events set status='declined', decided_at=datetime('now') where id=?", [id]);
    return i.editReply({ content: "ท่านได้ปฏิเสธเหตุการณ์นี้ ไม่มีผลต่ออัตราแลกเปลี่ยน", embeds: old, components: [] });
  }
  const [c] = await q("select * from currencies where code=?", [ev.code]);
  if (!c || !(c.rate > 0) || c.locked) {
    await q("update awb_events set status='expired', decided_at=datetime('now') where id=?", [id]);
    return i.editReply({ content: "สกุลเงินนี้ไม่อยู่ในสถานะที่รับเหตุการณ์ได้ในขณะนี้ ข้อเสนอจึงสิ้นสุดลง", embeds: old, components: [] });
  }
  const claim = await q("update awb_events set status='accepted', decided_at=datetime('now') where id=? and status='pending' returning id", [id]);
  if (!claim.length) return i.followUp({ content: "เหตุการณ์นี้ได้รับการดำเนินการแล้ว", ...eph() });
  let nPh = 0, tgt = null;
  try {
    nPh = await phases.scheduleEvent(ev.id, c.code, ev.impact, ev.title, ev.body);
    economy.shock(c.code, ev.impact, ev.type);                      // เหตุการณ์ที่ยอมรับแล้วเป็นช็อกต่อการเติบโตของเศรษฐกิจด้วย (ไม่รอผลเพียงค่าเงิน)
    const target = p8(c.rate * (1 + ev.impact / 100));
    const ctxText = `[AWB EVENT] สกุลเงิน ${c.code}: ${ev.title} - ${ev.body}${ev.cause ? ` ต้นเหตุ: ${ev.cause}` : ""} (กำลังทยอยปรับ ${sgn(ev.impact)} เป็น ${nPh} เฟส ใช้เป็นบริบท ไม่ต้องปรับซ้ำ)`;
    await q(`insert into events (channel,author,content,analyzed) values ('AWB','AWB EVENT',${sq(ctxText)},0);`);
    await phases.tick();                                              // เฟสแรกมีผลทันที เฟสถัดไปตามเวลา
    tgt = target;
  } catch (e) {
    await q("update awb_events set status='pending', decided_at=null where id=?", [id]).catch(() => {});
    await q("update rate_phases set status='cancelled' where src=? and status in ('pending','applying')", ["e:" + ev.id]).catch(() => {});
    throw e;
  }
  const [now] = await q("select rate from currencies where code=?", [c.code]);
  const pts = (await histPts(c.code, 30)).map(h => h.rate), up = ev.impact >= 0;
  await i.editReply({ content: "", components: [], embeds: [new EmbedBuilder().setColor(up ? COL.up : COL.down)
    .setTitle(`${ev.title} · ${c.code}`)
    .setDescription(`${ev.body}\n\n**อัตราแลกเปลี่ยนปัจจุบัน**\n# ${fmt(now.rate)} USD\nเป้าหมายของเหตุการณ์: ${dir(ev.impact)} ${sgn(ev.impact)} เป็น ${fmt(tgt)} USD\nค่าเงินจะทยอยปรับเป็น **${nPh || 1} เฟส** ห่างกันราว ${RULES.phaseMinutes} นาที ติดตามสดที่กระดานอัตราแลกเปลี่ยน`)
    .setImage(lineURL(pts, up, 560, 220)).setFooter(foot())] });
  if (!["multi", "all"].includes(ev.scope || "state")) {            // เหตุการณ์ระดับโลกโพสต์เป็นสรุปรวมเมื่อทุกประเทศตอบแล้ว
    await feed.post("events", { embeds: [new EmbedBuilder().setColor(up ? COL.up : COL.down)
      .setTitle(`${ev.scope === "wb" ? "ประกาศจากธนาคารโลก" : "ประกาศเหตุการณ์ระดับรัฐ"} · ${ev.title}`)
      .setDescription(`**${c.name} (${c.code})** · ${c.country}\n${ev.body}\n\nเป้าหมายอัตราแลกเปลี่ยน ${dir(ev.impact)} ${sgn(ev.impact)} เป็น **${fmt(tgt)} USD** (กำลังทยอยปรับ ${nPh || 1} เฟส)`)
      .setImage(lineURL(pts, up, 560, 220)).setFooter(foot()).setTimestamp()] });
  }
}

// ================= คำสั่ง /event =================
const worldChoices = list => list.map(e => ({ name: e.title.slice(0, 100), value: e.id }));
export const command = new SlashCommandBuilder().setName("event").setDescription("ควบคุมระบบเหตุการณ์ (ผู้ดูแลระบบ)").setDefaultMemberPermissions(ADMIN)
  .addSubcommand(s => s.setName("state").setDescription("ส่งข้อเสนอเหตุการณ์ระดับรัฐให้สกุลเงินที่ระบุทันที (หลายสกุลหรือทั้งหมดได้)")
    .addStringOption(multiOpt(true, "สกุลเงินที่จะส่งข้อเสนอ หลายสกุลได้ หรือ ALL")).addBooleanOption(o => o.setName("confirm").setDescription("ยืนยันเมื่อส่งมากกว่า 5 สกุลเงิน")))
  .addSubcommand(s => s.setName("multi").setDescription("สั่งเหตุการณ์ระดับโลกแบบหลายประเทศทันที")
    .addStringOption(multiOpt(false, "ประเทศที่เกี่ยวข้อง (เว้นว่าง = ระบบสุ่ม 2-6 ประเทศ)"))
    .addStringOption(o => o.setName("event").setDescription("เลือกเหตุการณ์ (เว้นว่าง = สุ่ม)").addChoices(...worldChoices(MULTI_EVENTS))))
  .addSubcommand(s => s.setName("all").setDescription("สั่งเหตุการณ์ระดับโลกแบบทุกประเทศทันที")
    .addBooleanOption(o => o.setName("confirm").setDescription("ยืนยันการส่งข้อเสนอให้ทุกประเทศ").setRequired(true))
    .addStringOption(o => o.setName("event").setDescription("เลือกเหตุการณ์ (เว้นว่าง = สุ่ม)").addChoices(...worldChoices(ALL_EVENTS))))
  .addSubcommand(s => s.setName("bubble").setDescription("สั่งวิเคราะห์และบังคับฟองสบู่แตกกับประเทศที่เสี่ยงสูงสุด แจ้งหลังเกิดเหตุ (ผู้ดูแลระบบ)"))
  .addSubcommand(s => s.setName("rate").setDescription("ตั้งความถี่การสุ่มของแต่ละระดับ (จำนวนครั้งต่อช่วงเวลา)")
    .addStringOption(o => o.setName("scope").setDescription("ระดับเหตุการณ์").setRequired(true).addChoices({ name: "state · ระดับรัฐ (ต่อวัน)", value: "state" }, { name: "multi · หลายประเทศ (ต่อสัปดาห์)", value: "multi" }, { name: "all · ทุกประเทศ (ต่อ 2 สัปดาห์)", value: "all" }))
    .addIntegerOption(o => o.setName("min").setDescription("จำนวนครั้งต่ำสุด").setMinValue(0).setMaxValue(10).setRequired(true))
    .addIntegerOption(o => o.setName("max").setDescription("จำนวนครั้งสูงสุด").setMinValue(0).setMaxValue(10).setRequired(true)))
  .addSubcommand(s => s.setName("toggle").setDescription("เปิดหรือปิดการสุ่มเหตุการณ์").addBooleanOption(o => o.setName("on").setDescription("เปิดระบบ").setRequired(true)))
  .addSubcommand(s => s.setName("status").setDescription("แสดงสถานะ แผนการสุ่ม และสถิติของระบบเหตุการณ์"));

export async function handle(i, say) {
  if (i.commandName !== "event") return false;
  const sub = i.options.getSubcommand();
  if (sub === "state") return false;                                  // ให้ multi.js จัดการ (รองรับหลายสกุล/ALL)
  if (sub === "bubble") {
    await say("กำลังประเมินแนวโน้มค่าเงินและความเปราะบางทางเศรษฐกิจของประเทศที่มีสิทธิ์...");
    const result = await triggerBubbleBurst();
    if (!result.sent) return say(`ยังไม่ส่งเหตุการณ์ฟองสบู่แตก: ${result.why || "ไม่พบประเทศที่เหมาะสม"}`);
    return say({ embeds: [new EmbedBuilder().setColor(COL.gold).setTitle("ฟองสบู่แตกบังคับใช้แล้ว")
      .setDescription(`**ประเทศเป้าหมาย:** ${result.country} (${result.code})
**การปรับฐานที่เสนอ:** ${sgn(result.impact)}
**ระดับความเสี่ยงจากการประเมิน:** ${result.risk}/100
**สถานะ:** บังคับใช้แล้ว ค่าเงินกำลังทยอยปรับเป็นเฟส และแจ้งเจ้าของกับฟีดหลังเกิดเหตุแล้ว

${result.reason}`)
      .setFooter(foot()).setTimestamp()] });
  }
  if (sub === "toggle") {
    const on = i.options.getBoolean("on");
    await setMeta("events_on", on ? "1" : "0");
    return say(on ? "เปิดระบบสุ่มเหตุการณ์เรียบร้อยแล้ว" : "ปิดระบบสุ่มเหตุการณ์เรียบร้อยแล้ว (ข้อเสนอที่ส่งไปแล้วยังสามารถตอบรับได้)");
  }
  if (sub === "rate") {
    const scope = i.options.getString("scope"), lo = i.options.getInteger("min"), hi = i.options.getInteger("max");
    if (lo > hi) return say("ค่าต่ำสุดต้องไม่มากกว่าค่าสูงสุด");
    await setMeta("ev_cfg:" + scope, `${lo}-${hi}`);
    const { plan: old, key, elapsed } = await planOf(scope);
    await setMeta(key, JSON.stringify(makePlan(scope, { lo, hi }, elapsed + 0.25, old)));    // เก็บครั้งที่ออกไปแล้ว สุ่มเฉพาะครั้งที่เหลือในอนาคต
    return say(`ตั้งความถี่ของเหตุการณ์${SCOPE_TH[scope]}เป็น ${PERIOD[scope].th} ${lo}-${hi} ครั้ง (สุ่มภายในช่วงนี้ ค่าน้อยออกบ่อยกว่า) มีผลกับแผนของช่วงเวลาปัจจุบันทันที ครั้งที่ออกไปแล้วยังนับรวมอยู่`);
  }
  if (sub === "multi" || sub === "all") {
    if (sub === "all" && !i.options.getBoolean("confirm")) return say("เหตุการณ์ทุกประเทศจะส่งข้อเสนอให้เจ้าของสกุลเงินทุกคน กรุณาระบุ confirm เป็น true เพื่อยืนยัน");
    let codes = null;
    if (sub === "multi" && i.options.getString("code")) {
      const r = await resolveTargets(i.options.getString("code"), { all: ["rp"], allow: ["rp"] });
      if (!r.rows.length) return say(problems(r) || "ไม่พบสกุลเงินที่ระบุ");
      codes = r.rows.map(x => x.code);
    }
    await say("กำลังสร้างเหตุการณ์และส่งข้อเสนอให้เจ้าของสกุลเงิน อาจใช้เวลาสักครู่");
    const r = await fireWorld(sub, { eventId: i.options.getString("event"), codes });
    if (!r.sent) return say(`ไม่สามารถสร้างเหตุการณ์ได้: ${r.why || "ไม่สามารถส่งข้อเสนอให้ผู้ใดได้ (ข้อความส่วนตัวถูกปิดและยังไม่ได้ตั้งช่องเหตุการณ์)"}`);
    return say(`สร้างเหตุการณ์${SCOPE_TH[sub]} **${r.title}** แล้ว · ส่งข้อเสนอสำเร็จ ${r.sent} จาก ${r.targets} ประเทศ${r.fail?.length ? `\nส่งไม่ได้: ${r.fail.join(", ")}` : ""}`);
  }
  // status
  const on = (await getMeta("events_on")) !== "0", evCh = await feed.channelOf("events"), legacy = await getMeta("announce");
  const e = new EmbedBuilder().setColor(on ? COL.up : COL.gray).setTitle("สถานะระบบเหตุการณ์")
    .setDescription(`สถานะระบบ: **${on ? "เปิดใช้งาน" : "ปิดใช้งาน"}**\nช่องเหตุการณ์: ${evCh ? `<#${evCh}>` : legacy ? `<#${legacy}> (ช่องประกาศเดิม)` : "ยังไม่ได้กำหนด (/autochannel set topic:events)"}`);
  const { offsetMs } = localNow();
  for (const scope of ["state", "multi", "all"]) {
    const cfg = await cfgOf(scope), { plan, start, elapsed } = await planOf(scope);
    const lines = plan.times.map((t, k) => `${plan.fired.includes(k) ? "ส่งแล้ว" : "รอ"} · <t:${Math.floor((start * 86400000 + t * 3600000 - offsetMs) / 1000)}:f>`);
    e.addFields({ name: `${SCOPE_TH[scope]} · ${PERIOD[scope].th} ${cfg.lo}-${cfg.hi} ครั้ง`, value: `แผนของช่วงนี้ ${plan.n} ครั้ง${lines.length ? "\n" + lines.join("\n") : ""}`.slice(0, 1000) });
  }
  const st = await q("select scope,status,count(*) as n from awb_events group by scope,status");
  const g = (sc, s) => st.filter(x => (x.scope || "state") === sc && x.status === s).reduce((a, b) => a + b.n, 0);
  e.addFields({ name: "สถิติข้อเสนอทั้งหมด", value: ["state", "multi", "all"].map(sc => `${SCOPE_TH[sc]}: ยอมรับ ${g(sc, "accepted")} · ปฏิเสธ ${g(sc, "declined")} · หมดเวลา ${g(sc, "expired")} · รอ ${g(sc, "pending")}`).join("\n") });
  const A = st.reduce((a, x) => a + (x.status === "accepted" ? x.n : 0), 0), D = st.reduce((a, x) => a + (x.status === "declined" ? x.n : 0), 0), X = st.reduce((a, x) => a + (x.status === "expired" ? x.n : 0), 0);
  e.setImage(statURL(A, D, X)).setFooter(foot());
  return say({ embeds: [e] });
}

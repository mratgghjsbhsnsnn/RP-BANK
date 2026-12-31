// Pure helpers shared by Ani message handling and tests.
// Detect a direct insult aimed at Ani so both the primary and fallback
// providers can receive a context-specific (tsundere-style) reaction instruction.
export function getToneDirective(question) {
  const text = String(question || "").trim();
  const opensWithInsult = /^(?:อี(?:\s|ngo|เหี้ย|ควาย|สัส|โง่|กาก)|ไอ้(?:\s|เหี้ย|สัส|ควาย|โง่|กาก)|เหี้ย|สัส|ควาย|ngo\b|bitch\b|idiot\b|stupid\b|fuck\b)/iu.test(text);
  const directedInsult = /(?:อานี|\bani\b|มึง|แก).{0,28}(?:เหี้ย|สัส|ควาย|โง่|กาก|บ้า|ngo|bitch|idiot|stupid|fuck)/iu.test(text);
  if (!opensWithInsult && !directedInsult) return "";
  return "คำกำกับเฉพาะข้อความล่าสุด: ผู้ใช้เปิดมาด้วยคำด่าหรือยั่วยุอานี ให้ตอบแบบซึนเดเระที่ฉุนและปากแข็งใน 1–2 ประโยค (เช่น ทำเป็นไม่แคร์แต่ตวาดกลับสั้น ๆ) ไม่ขอโทษ ไม่เทศนา ไม่ด่าสาดหรือใช้คำหยาบรุนแรง และห้ามโจมตีอัตลักษณ์ ครอบครัว สุขภาพ รูปร่าง หรือปมส่วนตัว จากนั้นถามหรือเสนอช่วยเรื่องที่ผู้ใช้ต้องการจริง ๆ อย่าคัดประโยคตัวอย่างเดิมซ้ำ";
}

// คำที่บ่งว่าผู้ใช้กำลังถามเรื่อง AWB/เศรษฐกิจ/คำสั่งของระบบ ถ้าไม่มีคำเหล่านี้เลยถือเป็นการคุยเล่นทั่วไป
// (ไม่ดึงเอกสาร AWB/ข้อมูลเศรษฐกิจมายัดใส่ และห้ามพยายามโยงกลับเข้าเรื่องเศรษฐกิจ)
const AWB_TOPIC = /(?:awb|anijin|อนิจิน|ธนาคารโลก|สกุลเงิน|ค่าเงิน|เศรษฐกิจ|gdp|จีดีพี|คลัง|งบประมาณ|ภาษี|หนี้|ดอกเบี้ย|เงินเฟ้อ|ว่างงาน|สนธิสัญญา|ข้อตกลง|ความร่วมมือ|สหภาพ|ตลาด|เทรด|สินค้า|โรลเพลย์|roleplay|ประเทศ|ผู้แทน|ยศ|คำสั่ง|\/[a-z][a-z-]{1,}|สัญญา|ภูมิภาค|ทองคำ|อัตรา|แลกเงิน|เหตุการณ์|สถานการณ์|ปฏิบัติการ|สงครามค่าเงิน|อุทธรณ์|agent|api key|ทะเบียน|เปิดสกุล|หลักสูตร|ทุนสำรอง|พันธบัตร|ส่งออก|นำเข้า|ธนาคารกลาง|นโยบายการเงิน|ประชากร|รัฐบาล|ค่าเงิน|exchange rate|currency|economy|treasury|budget|inflation|treaty)/iu;
export function isCasualChat(question) {
  const text = String(question || "").trim();
  if (!text) return true;
  return !AWB_TOPIC.test(text);
}
export const CASUAL_DIRECTIVE = "คำกำกับเฉพาะข้อความล่าสุด: นี่เป็นการคุยเล่นทั่วไป ไม่ใช่คำถามเรื่อง AWB ให้ตอบตรงกับสิ่งที่ผู้ใช้พูดแบบเป็นธรรมชาติและสั้น ห้ามโยงเข้าเรื่องเศรษฐกิจ ค่าเงิน หรือ AWB เอง ห้ามแนะนำคำสั่ง ห้ามเสนอให้ช่วยเรื่องอื่น และห้ามถามกลับว่าอยากให้ช่วยอะไร ยกเว้นผู้ใช้ขอเอง";

export const messageKey = message => `${message.guildId}:${message.channelId}:${message.author.id}`;
export const stripAniMention = (content, botId) => String(content || "")
  .replace(new RegExp(`<@!?${String(botId).replace(/[^0-9]/g, "")}>`, "g"), " ")
  .replace(/\s{2,}/g, " ").trim();


// Discord does not render GitHub-flavoured Markdown tables. Convert table blocks
// into readable per-row sections while leaving fenced code examples untouched.
function splitMarkdownTableRow(line) {
  let value = String(line || '').trim();
  if (!value.includes('|')) return null;
  if (value.startsWith('|')) value = value.slice(1);
  if (value.endsWith('|') && !value.endsWith('\\|')) value = value.slice(0, -1);
  const placeholder = '\u0000ANI_ESCAPED_PIPE\u0000';
  return value.replace(/\\\|/g, placeholder).split('|')
    .map(cell => cell.replaceAll(placeholder, '|').trim());
}

function isMarkdownTableSeparator(cells) {
  return Array.isArray(cells) && cells.length >= 2 && cells.every(cell => /^:?-{3,}:?$/.test(cell));
}

export function discordSafeMarkdown(input) {
  const lines = String(input || '').replace(/\r\n?/g, '\n').split('\n');
  const output = [];
  let inFence = false;

  for (let index = 0; index < lines.length;) {
    const line = lines[index];
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      output.push(line);
      index += 1;
      continue;
    }
    if (inFence) {
      output.push(line);
      index += 1;
      continue;
    }

    const headers = splitMarkdownTableRow(line);
    const separator = splitMarkdownTableRow(lines[index + 1]);
    if (!headers || !isMarkdownTableSeparator(separator) || headers.length !== separator.length) {
      output.push(line);
      index += 1;
      continue;
    }

    const rows = [];
    let cursor = index + 2;
    while (cursor < lines.length) {
      const rowLine = lines[cursor];
      if (!rowLine.trim()) break;
      const cells = splitMarkdownTableRow(rowLine);
      if (!cells || cells.length !== headers.length) break;
      rows.push(cells);
      cursor += 1;
    }

    if (!rows.length) {
      output.push(line);
      index += 1;
      continue;
    }

    if (output.length && output.at(-1).trim()) output.push('');
    rows.forEach((cells, rowIndex) => {
      const title = cells[0] || `รายการ ${rowIndex + 1}`;
      const titleIsBold = /^\*\*.+\*\*$/.test(title);
      output.push(titleIsBold ? title : `**${title}**`);
      for (let cellIndex = 1; cellIndex < headers.length; cellIndex += 1) {
        const value = cells[cellIndex];
        if (!value) continue;
        const label = headers[cellIndex] || `รายละเอียด ${cellIndex}`;
        output.push(`- **${label}:** ${value}`);
      }
      if (rowIndex < rows.length - 1) output.push('');
    });
    index = cursor;
  }

  return output.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

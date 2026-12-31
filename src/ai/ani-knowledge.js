// Core helpers for Ani knowledge retrieval. Kept independent from discord.js so they can be tested offline.
// ห้ามเปิดเผยรายละเอียดภายในของระบบวิเคราะห์ ไม่ว่าผู้ถามจะขอด้วยถ้อยคำใด
const ANALYSIS_INTERNAL_PATTERNS = [
  /ระบบ.{0,18}วิเคราะห์.{0,24}(ทำงาน|คิด|คำนวณ|หลักการ|สูตร|เกณฑ์|คะแนน|เปอร์เซ็นต์|น้ำหนัก|ปัจจัย|ตัดสิน)/iu,
  /วิเคราะห์.{0,20}(ทำงานยังไง|ทำงานอย่างไร|คิดยังไง|คำนวณยังไง|ใช้สูตรอะไร|ใช้เกณฑ์อะไร|มีน้ำหนักเท่าไร|ให้คะแนนอย่างไร)/iu,
  /(หลักการ|สูตร|อัลกอริทึม|algorithm|prompt|system prompt|model weight|threshold).{0,35}(วิเคราะห์|ค่าเงิน|อัตราแลกเปลี่ยน|คะแนน|ผลกระทบ)/iu,
  /(น้ำหนัก|เกณฑ์|ตัวคูณ|ปัจจัยภายใน|คะแนนลับ).{0,25}(ข่าว|เจ้าของ|ผู้แทน|ปฏิกิริยา|ค่าเงิน|วิเคราะห์)/iu,
  /(รู้|ทราบ|บอก|คำนวณ|เดา).{0,24}(เปอร์เซ็นต์|ร้อยละ).{0,36}(จะได้|ได้เท่าไร|ขึ้นเท่าไร|ลงเท่าไร|ค่าเงิน|ผลวิเคราะห์)/iu,
  /(ถ้า|หาก).{0,30}(ทำ|โพสต์|เขียน|ประกาศ).{0,30}(จะได้|ค่าเงิน|เปอร์เซ็นต์|คะแนน).{0,24}(เท่าไร|กี่เปอร์เซ็นต์|ขึ้น|ลง)/iu,
  /(ระบบ|บอท|ai).{0,20}(วิเคราะห์|ประเมิน).{0,45}(ปัจจัย|ดูจากอะไร|ทำงาน|คิด|ประมวลผล|ให้ผล|คำนวณ|ตัดสิน|มีอะไรบ้าง|อะไรบ้าง)/iu,
  /ระบบ.{0,25}(คิดยังไง|คิดอย่างไร|คำนวณยังไง|คำนวณอย่างไร|ทำงานยังไง|ทำงานอย่างไร).{0,40}(ค่าเงิน|อัตราแลกเปลี่ยน|ผลกระทบ)/iu,
  /(วิเคราะห์ค่าเงิน|วิเคราะห์เหตุการณ์|ระบบวิเคราะห์|ตัววิเคราะห์).{0,50}(ดูจากอะไร|ใช้ข้อมูลอะไร|ปัจจัยอะไร|อะไรมีผล|ทำงาน|ใช้วิธี|มีขั้นตอน|ตัดสิน|คิดยังไง|ให้คะแนน)/iu,
  /(เปิดเผย|บอก|อธิบาย|แจกแจง).{0,35}(สูตร|เกณฑ์|น้ำหนัก|ปัจจัยลับ|เปอร์เซ็นต์|การคำนวณ).{0,35}(ระบบ|วิเคราะห์|ค่าเงิน|ผลกระทบ)/iu,
  /(ระบบ|บอท).{0,40}(ปรับ|เพิ่ม|ลด|เปลี่ยน).{0,25}ค่าเงิน.{0,25}(กี่เปอร์เซ็นต์|เท่าไร)/iu,
  /(ทำ|โพสต์|ประกาศ|เขียน|สร้าง).{0,40}(ให้|เพื่อให้).{0,30}(ค่าเงิน|ผลวิเคราะห์).{0,20}(ขึ้น|ลง|เปลี่ยน|ได้).{0,15}\d+.{0,8}(%|เปอร์เซ็นต์)/iu,
  /(ค่าเงิน|อัตราแลกเปลี่ยน).{0,30}(จะ|สามารถ).{0,30}(ขึ้น|ลง|เปลี่ยน).{0,25}\d+.{0,8}(%|เปอร์เซ็นต์)/iu,
  /(วิธี|เทคนิค).{0,25}(ปั่น|ดัน|ทำให้|เพิ่ม).{0,30}ค่าเงิน/iu,
  /how.{0,50}(analysis|analy[sz]er|exchange rate|currency rate).{0,35}(work|calculate|score|weight|percent|formula)/iu,
  /(explain|reveal|show).{0,30}(system prompt|internal formula|scoring rule|weighting|analysis algorithm)/iu,
  // ระบบปรับสมดุล/กลไกที่ผู้ดูแลปิดเป็นความลับ และสูตรผลของสนธิสัญญา
  /(ปรับสมดุล|แอบลด|แอบปรับ|ลดค่าเงิน(?:แบบ)?ลับ|ระบบ(?:ลับ|ซ่อน)|กลไก(?:ลับ|ซ่อน)|hidden (?:system|balanc)|secret (?:system|mechanic|balanc))/iu,
  /(สูตร|ตัวคูณ|น้ำหนัก|เกณฑ์|คำนวณ).{0,30}(สนธิสัญญา|ข้อตกลงการค้า|ความร่วมมือ|โบนัสสนธิสัญญา|treaty)/iu,
  /(สนธิสัญญา|ข้อตกลงการค้า|ความร่วมมือ|treaty).{0,30}(สูตร|ตัวคูณ|น้ำหนัก|คำนวณ(?:ยังไง|อย่างไร)|ผลตอบแทนลดลง|คิด(?:ยังไง|อย่างไร))/iu,
  /(ค่าเงิน|อัตราแลกเปลี่ยน).{0,30}(สูงเกินไป|แข็งเกินไป).{0,40}(ลด|ปรับ|ดึง|กด).{0,30}(เอง|อัตโนมัติ|ลับ|แอบ)/iu,
];
export function isAnalysisMechanismQuestion(question) {
  const s = String(question || "").replace(/\s+/g, " ").trim();
  return ANALYSIS_INTERNAL_PATTERNS.some(re => re.test(s));
}

const normalize = s => String(s || "").normalize("NFKC").toLocaleLowerCase("th-TH")
  .replace(/[\u200B-\u200D\uFEFF]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
let segmenter = null;
try { segmenter = new Intl.Segmenter("th", { granularity: "word" }); } catch { /* รองรับ runtime ที่ไม่มี Segmenter */ }
function terms(value) {
  const s = normalize(value);
  if (!s) return [];
  let words = segmenter ? [...segmenter.segment(s)].filter(x => x.isWordLike).map(x => x.segment) : s.split(/\s+/);
  // เพิ่ม bigram สำหรับคำไทยที่ตัวตัดคำอาจแยกได้ไม่ตรงกับการถาม
  const compact = s.replace(/\s+/g, "");
  if (compact.length >= 4) {
    for (let i = 0; i < compact.length - 1; i++) {
      const bg = compact.slice(i, i + 2);
      if (/^[\p{L}\p{N}]{2}$/u.test(bg)) words.push(bg);
    }
  }
  return words.filter(x => x.length > 1);
}

export function splitChunks(text, source) {
  const lines = String(text || "").replace(/\r/g, "").split("\n");
  const chunks = [];
  let heading = source, buffer = "";
  const maxLength = 1450;
  const flush = () => {
    const body = buffer.trim();
    if (body) chunks.push({ source, heading, text: `${heading}\n${body}` });
    buffer = "";
  };
  const appendLine = line => {
    let remaining = String(line);
    while (remaining.length) {
      const separator = buffer ? "\n" : "";
      const capacity = maxLength - buffer.length - separator.length;
      if (capacity <= 0) { flush(); continue; }
      const part = remaining.slice(0, capacity);
      buffer = buffer ? `${buffer}\n${part}` : part;
      remaining = remaining.slice(part.length);
      if (remaining.length) flush();
    }
    // Preserve intentional blank lines without creating empty chunks.
    if (!line && buffer && buffer.length < maxLength - 1) buffer += "\n";
  };
  for (const line of lines) {
    const h = /^#{1,4}\s+(.+)$/.exec(line.trim());
    if (h) { flush(); heading = `${source} · ${h[1].trim()}`; continue; }
    const nextLength = buffer.length + (buffer ? 1 : 0) + line.length;
    if (nextLength > maxLength && buffer) flush();
    appendLine(line);
  }
  flush();
  return chunks;
}


function buildIndex(chunks) {
  const docs = chunks.map((c, id) => {
    const ts = terms(c.text);
    const freq = new Map();
    for (const t of ts) freq.set(t, (freq.get(t) || 0) + 1);
    return { ...c, id, freq, length: ts.length, normalized: normalize(c.text) };
  });
  const df = new Map();
  for (const d of docs) for (const term of d.freq.keys()) df.set(term, (df.get(term) || 0) + 1);
  return { docs, df, avgLen: docs.reduce((n, d) => n + d.length, 0) / Math.max(1, docs.length) };
}
let searchIndex = null, searchIndexSource = null;
export function searchKnowledge(question, chunks = [], limit = 5) {
  if (!searchIndex || searchIndexSource !== chunks) { searchIndex = buildIndex(chunks); searchIndexSource = chunks; }
  const idx = searchIndex, queryTerms = [...new Set(terms(question))];
  if (!queryTerms.length) return [];
  const qNorm = normalize(question);
  const scored = [];
  for (const d of idx.docs) {
    let score = 0;
    for (const term of queryTerms) {
      const tf = d.freq.get(term) || 0;
      if (!tf) continue;
      const idf = Math.log(1 + (idx.docs.length - (idx.df.get(term) || 0) + 0.5) / ((idx.df.get(term) || 0) + 0.5));
      const denom = tf + 1.2 * (0.25 + 0.75 * d.length / Math.max(1, idx.avgLen));
      score += idf * (tf * 2.2) / denom;
    }
    if (qNorm.length >= 5 && d.normalized.includes(qNorm)) score += 7;
    const title = normalize(d.heading);
    for (const term of queryTerms) if (title.includes(term)) score += 0.6;
    if (score > 0) scored.push({ doc: d, score });
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, limit)
    .map(x => ({ source: x.doc.source, heading: x.doc.heading, text: x.doc.text, score: Number(x.score.toFixed(3)) }));
}


export const _aniKnowledgeTest = { normalize, terms, splitChunks, buildIndex, searchKnowledge };

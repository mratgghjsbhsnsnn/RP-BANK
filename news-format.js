// รูปแบบ "ข่าว" ที่เผยแพร่สู่สาธารณะ: รายงานข้อเท็จจริงของสถานการณ์โลกเท่านั้น
// ไม่ใช่บทวิเคราะห์ ไม่แสดงสกุลเงินที่ได้รับผลกระทบ ตัวเลขผลต่ออัตรา หรือค่าความน่าเชื่อถือภายในระบบ
const MENTIONS = /@everyone|@here|<@[&!]?\d+>/g;
const FX_WORDS = /ค่าเงิน|อัตราแลกเปลี่ยน|แข็งค่า|อ่อนค่า|เงินเฟ้อค่าเงิน|\bFX\b|forex/i;
export const clip = (value, max) => String(value ?? "").replace(MENTIONS, "").replace(/\s+/g, " ").trim().slice(0, max);

/** เนื้อข่าวที่ AI เขียนเป็นข่าวจริง; รอบเก่าที่ไม่มีฟิลด์ news ใช้ detail แต่ตัดเมื่อมีแต่ผลต่อค่าเงิน */
export function newsBody(issue, max = 320) {
  const news = clip(issue?.news, max);
  if (news && !FX_WORDS.test(news)) return news;
  const detail = clip(issue?.detail || issue?.support, max);
  return detail && !FX_WORDS.test(detail) ? detail : "";
}

export function newsHeadline(issue, max = 140) {
  const headline = clip(issue?.headline || issue?.title, max);
  return FX_WORDS.test(headline) ? "" : headline;
}

const weight = x => (Number(x?.credibility) || 0) * (Number(x?.relevance) || 0);

/** ข่าวที่เรียงตามน้ำหนักข่าว ไม่รวมประเด็นที่ไม่มีพาดหัวหรือเนื้อข่าวที่เป็นข่าวได้ */
export function newsStories(issues, limit = 10) {
  return (Array.isArray(issues) ? issues : [])
    .map(x => ({ headline: newsHeadline(x), body: newsBody(x), weight: weight(x) }))
    .filter(x => x.headline && x.body)
    .sort((a, b) => b.weight - a.weight)
    .slice(0, limit);
}

export function formatNewsStories(stories) {
  return stories.map(x => `**${x.headline}**\n${x.body}`).join("\n\n");
}

/** เหตุการณ์โลกที่ผู้เล่นยอมรับแล้ว แสดงเฉพาะตัวเหตุการณ์ ไม่แสดงผลกระทบต่ออัตราแลกเปลี่ยน */
export function formatWorldEvents(groups, limit = 5) {
  return (groups || []).slice(0, limit).map(group => {
    const id = group.global_event_id ? ` #${group.global_event_id}` : "";
    const title = clip(group.title, 130), detail = clip(group.detail, 240);
    return `**เหตุการณ์โลก${id}: ${title}**${detail ? `\n${detail}` : ""}`;
  }).join("\n\n");
}

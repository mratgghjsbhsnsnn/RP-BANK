import assert from "node:assert/strict";
import { nextRoutineRun, localDateKey, parseNewsRss } from "../src/ai/agent-runtime-utils.js";

const before = Date.parse("2026-12-20T10:59:00.000Z"); // 17:59 Asia/Bangkok
assert.equal(new Date(nextRoutineRun("18:00", before)).toISOString(), "2026-12-20T11:00:00.000Z");
const after = Date.parse("2026-12-20T11:01:00.000Z");
assert.equal(new Date(nextRoutineRun("18:00", after)).toISOString(), "2026-12-21T11:00:00.000Z");
assert.equal(localDateKey(Date.parse("2026-12-20T11:00:00.000Z")), "2026-12-20");
assert.throws(() => nextRoutineRun("25:00", before), /ROUTINE_TIME_INVALID/);
const rss = `<?xml version="1.0"?><rss><channel><item>
  <title><![CDATA[ข่าวทดสอบ &amp; เหตุการณ์]]></title>
  <link>https://news.example.com/story/1</link>
  <pubDate>Sun, 20 Dec 2026 10:00:00 GMT</pubDate>
  <source>Example News</source>
  <description><![CDATA[รายละเอียด <b>สาธารณะ</b>]]></description>
</item></channel></rss>`;
const rows = parseNewsRss(rss);
assert.equal(rows.length, 1);
assert.match(rows[0].title, /ข่าวทดสอบ & เหตุการณ์/);
assert.equal(rows[0].link, "https://news.example.com/story/1");
assert.match(rows[0].description, /รายละเอียด สาธารณะ/);
console.log("PASS agent runtime: Thai daily schedule, date roll-over and public RSS parsing");

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { newsStories, formatNewsStories, formatWorldEvents, newsBody } from "./news-format.js";

const read = name => readFile(new URL(`./${name}`, import.meta.url), "utf8");
const [index, auto, panels, roles, community, schema, lib] = await Promise.all(["index.js", "auto.js", "panels.js", "roles.js", "community.js", "schema.js", "lib.js"].map(read));

// ---- ข่าวต้องเป็นข่าวจริง ไม่ใช่บทวิเคราะห์ ----
{
  const issues = [
    { headline: "ประเทศ A ประกาศปิดช่องแคบ", news: "ประเทศ A ประกาศปิดช่องแคบขนส่งน้ำมันตั้งแต่วันนี้ เรือสินค้าถูกสั่งให้อ้อมเส้นทาง", detail: "ค่าเงิน AAA จะอ่อนค่า", affected: ["AAA"], credibility: 0.9, relevance: 0.9 },
    { headline: "ค่าเงิน BBB อ่อนค่าลง", news: "ค่าเงิน BBB อ่อนค่า", detail: "x", credibility: 0.99, relevance: 0.99 },
    { headline: "รัฐบาล C เปิดสนามบินใหม่", news: "", detail: "รัฐบาล C เปิดใช้สนามบินนานาชาติแห่งที่สองอย่างเป็นทางการ", credibility: 0.5, relevance: 0.5 },
    { headline: "รัฐบาล D แถลงงบประมาณ", news: "รัฐบาล D แถลงงบประมาณ แล้วคาดว่าเงินจะแข็งค่า", detail: "แข็งค่า", credibility: 0.7, relevance: 0.7 },
  ];
  const stories = newsStories(issues);
  assert.equal(stories.length, 2, "ประเด็นที่เป็นการวิเคราะห์ค่าเงินไม่ถูกนำมาเป็นข่าว");
  assert.match(stories[0].headline, /ปิดช่องแคบ/);
  assert.match(stories[1].body, /สนามบิน/, "รอบเก่าที่ไม่มีฟิลด์ news ใช้ detail ที่เป็นข้อเท็จจริง");
  const text = formatNewsStories(stories);
  assert.doesNotMatch(text, /กระทบ|ค่าเงิน|อัตราแลกเปลี่ยน|AAA/);
  assert.equal(newsBody({ news: "<@123> @everyone ข่าว" }), "ข่าว");
  const events = formatWorldEvents([{ global_event_id: 7, title: "พายุใหญ่", detail: "พายุถล่มชายฝั่ง", accepted_sources: [{ source_code: "AAA", impact_already_applied_pct: -3 }] }]);
  assert.match(events, /พายุใหญ่/);
  assert.doesNotMatch(events, /AAA|%|ผลตรง/);
}

// ---- รายงานวิเคราะห์ไม่ถูกส่งเข้าช่องอัตราแลกเปลี่ยน/ภาพรวมตลาด/ประวัติ ----
assert.match(index, /const analysisRoutes = \["analysis", "announcements"\]/);
assert.doesNotMatch(index, /reportRoutes/);
assert.match(index, /analysisRoutes\.find\(route => configured\.has\(route\)\)/);
assert.match(community, /key: "analysis"/);
assert.match(index, /function newsRoundEmbed\(r\)[\s\S]{0,900}newsStories\(r\.issues/);
assert.doesNotMatch(index.slice(index.indexOf("function newsRoundEmbed"), index.indexOf("// Every analysis entry point")), /กระทบ|affected/);
assert.match(lib, /"news":"เนื้อข่าว 2-3 ประโยค/);

// ---- กระดานอัตราแลกเปลี่ยนล้วน ๆ ----
{
  const ratesBlock = auto.slice(auto.indexOf('if (routeKey === "rates") {'), auto.indexOf("const moved = rows.map"));
  assert.match(ratesBlock, /localeCompare/);
  assert.doesNotMatch(ratesBlock, /reason|dir\(|sgn\(|pctChange|publicReason/);
}

// ---- แผงตรวจสอบค่าเงินเป็นตัวเลือก ไม่ต้องกรอกเอง ----
assert.match(panels, /StringSelectMenuBuilder/);
assert.match(panels, /customId === "rpbank:fx:open"[\s\S]{0,400}fxPicker\(0\)/);
assert.doesNotMatch(panels.slice(panels.indexOf('if (i.customId === "rpbank:fx:open")'), panels.indexOf('if (i.customId.startsWith("rpbank:fx:page:")')), /showModal/);
assert.match(panels, /rpbank:fx:page:/);
assert.match(index, /i\.isStringSelectMenu\?\.\(\)/);

// ---- Ticket เป็นช่องส่วนตัวจริง แท็กยศเจ้าหน้าที่ ----
assert.doesNotMatch(panels, /PrivateThread|threads\.create/);
assert.match(panels, /guild\.channels\.create\(/);
assert.match(panels, /deny: \[P\.ViewChannel\]/);
assert.match(panels, /staff\.map\(roleId => `<@&\$\{roleId\}>`\)/);
assert.match(panels, /allowedMentions: \{ users: \[userId\], roles: staff \}/);
assert.match(panels, /staff-add/);
assert.match(schema, /guild_ticket_staff/);
assert.match(community, /openTicketFromCommand/);
assert.match(community, /closeTicketChannel/);

// ---- ยศ ชื่อเล่น ----
assert.match(roles, /const nameOf = \(kind, c\) => \(kind === "member" \? `สมาชิก \$\{c\.code\}` : c\.code\)/);
assert.match(roles, /export const BANK_ROLE_NAME = "สมาชิกธนาคาร"/);
assert.match(roles, /export async function syncBankMembers/);
assert.match(roles, /syncBankMembers\(\{ dry, guildId \}\)/);
assert.match(roles, /setNickname\(nick/);
assert.match(roles, /String\(d\.c\.country\)/);
assert.match(roles, /roles_nickname/);
assert.match(auto, /country,owner_id/, "การเปลี่ยนชื่อประเทศทำให้ซิงก์ยศ/ชื่อเล่นใหม่");
console.log("PASS auto channels: pure boards, real news, analysis routing, picker panel, private ticket channels, roles and nicknames");

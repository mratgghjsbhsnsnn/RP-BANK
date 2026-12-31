import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { newsStories, formatNewsStories, formatWorldEvents, newsBody } from "../src/features/news-format.js";

const read = name => readFile(new URL(`./${name}`, import.meta.url), "utf8");
const [index, tickets, roles, schema, union] = await Promise.all(["index.js", "tickets.js", "roles.js", "schema.js", "union.js"].map(read));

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

// ---- Ticket เป็นช่องส่วนตัวจริง ทีมงานเข้าถึงได้ และแท็กเจ้าหน้าที่ตามที่ตั้งค่า ----
assert.doesNotMatch(tickets, /PrivateThread|threads\.create/);
assert.match(tickets, /i\.guild\.channels\.create\(/);
assert.match(tickets, /put\(guild\.roles\.everyone\.id, 0, "0", PermissionFlagsBits\.ViewChannel\.toString\(\)\)/, "ทุกคนมองไม่เห็นห้อง");
assert.match(tickets, /category\.permissionOverwrites\.cache\.values\(\)/, "ทีมงานที่มีสิทธิ์ในหมวดหมู่ Ticket เข้าห้องได้");
assert.match(tickets, /ch:ticket_ping_role/);
assert.match(tickets, /allowedMentions: \{ parse: \[\], users: \[i\.user\.id, \.\.\.\(pingUser \? \[pingUser\] : \[\]\)\], roles: pingRole \? \[pingRole\] : \[\] \}/);
assert.match(tickets, /from ticket_rooms/, "Ticket ใช้ตารางของตัวเอง ไม่ชนกับ support_tickets รุ่นเก่า");
assert.doesNotMatch(tickets, /support_tickets/);
assert.match(schema, /create table if not exists ticket_rooms/);
assert.match(schema, /drop index if exists ix_support_ticket_active/);
assert.match(index, /startsWith\("AWB-TICKET:"\)\) return false/, "ข้อความในห้อง Ticket ไม่ถูกนำไปวิเคราะห์เป็นข่าว");

// ---- ยศสกุลเงินและยศสมาชิก ----
assert.match(roles, /const nameOf = \(kind, c, mode = "code"\) => \(kind === "member" \? `สมาชิก \$\{baseName\(c, mode\)\}` : baseName\(c, mode\)\)/);
assert.match(roles, /export const NAMING = /);
assert.match(roles, /export async function syncMembershipRole/);
assert.match(roles, /export function queueSync/);
assert.match(roles, /AWB มอบยศสมาชิกอัตโนมัติ/);
assert.match(union, /queueSync\(code\)/, "เพิ่ม/ถอดสมาชิกสหภาพแล้วซิงก์ยศใหม่");
assert.match(union, /เฉพาะประธานสหภาพ/, "ถอดสมาชิกสหภาพได้เฉพาะประธาน");
console.log("PASS auto channels: real news text, private ticket channels, ticket staff access, currency and member roles");

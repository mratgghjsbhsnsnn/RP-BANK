import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const index = await readFile(new URL("../index.js", import.meta.url), "utf8");
const routing = await readFile(new URL("../src/discord/command-routing.js", import.meta.url), "utf8");

// /reanalyze อยู่ในโมดูล reanalysis (ra): ลงทะเบียนคำสั่ง ส่งต่อให้ตัวจัดการ และเปิดให้ใช้ได้แม้ระหว่างล็อกระบบ
assert.match(index, /\.\.\.ra\.commands/, "ต้องลงทะเบียนคำสั่ง reanalyze");
assert.match(index, /COMMAND_HANDLERS = \[[^\]]*\bra\b[^\]]*\]/, "ต้องมี ra ในรายชื่อโมดูลที่รับคำสั่ง");
const lockStart = index.indexOf("if (ra.isBusy() && !(i.isChatInputCommand?.()");
assert.ok(lockStart >= 0, "ระหว่างวิเคราะห์ใหม่ทั้งระบบต้องปิดคำสั่งอื่น");
assert.match(index.slice(lockStart, lockStart + 120), /\["reanalyze", "serveradmin"\]/);
assert.match(index, /const EPH = new Set\(\[[^\]]*"reanalyze"/, "คำตอบ /reanalyze เป็นส่วนตัว");

// สถานะห้องที่ติดตามต้องถูกประกาศและกำหนดค่าเริ่มต้นไว้ก่อนใช้งาน ห้ามมีตัวแปรที่ไม่ได้ผูก
assert.match(index, /let watch = new Set\(\), ignore = new Set\(\)/, "watch state must be initialized");
assert.match(index, /ids\.some\(id => watch\.has\(id\)\)/, "message filter must use initialized watched-channel state");
assert.doesNotMatch(index, /\bwatchedChannelIds\b/, "ไม่มีชื่อตัวแปรรุ่นเก่าที่ไม่ได้ผูกเหลือ");
assert.match(index, /AWB-TICKET:/, "ห้อง Ticket ต้องไม่ถูกนำไปวิเคราะห์เป็นข่าว");
assert.match(routing, /export /, "command-routing ต้องส่งออกตัวตรวจเส้นทางคำสั่ง");
console.log("PASS reanalyze dispatch: registration, lockout exemption, initialized watch state");

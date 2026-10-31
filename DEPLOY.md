# RP-BANK Discord Bot v2.4.5 — Multi-Server

โปรเจกต์นี้มีเฉพาะ Discord Bot สำหรับรันบน Node.js host (Node.js 20+) เท่านั้น ไม่ใช่ Cloudflare Worker และไม่ต้องนำไฟล์เว็บไซต์มารวมในโฟลเดอร์นี้

## ติดตั้ง

1. สำรอง Cloudflare D1 และโค้ดบอทเดิมก่อนอัปเดต
2. อัปโหลด/แตก ZIP นี้ในโปรเจกต์หรือบริการโฮสต์บอทของคุณ โดยให้ `package.json` และ `index.js` อยู่ที่ root ของโปรเจกต์
3. ตั้ง Environment Variables ในหน้าโฮสต์: `DISCORD_TOKEN`, `CF_ACCOUNT`, `CF_DB`, `CF_TOKEN`, `GROQ_API_KEY` (ไม่ต้องตั้ง `GUILD_ID` แล้ว)
4. ตั้ง `CF_DB` เป็น Database ID ของ D1 ที่เว็บไซต์ใช้ด้วย (ดู `database_id` ใน ZIP เว็บไซต์ `wrangler.jsonc`)
5. ติดตั้งและเริ่มระบบด้วย `npm install` และ `npm start`
6. ตรวจ log การสร้าง/ย้าย schema และ `ซ่อมบัญชีเศรษฐกิจรุ่น 6` จากนั้นใช้ `/reconcile` ตรวจผล และ `/channels list` ตรวจการผูกช่อง Discord

## เชิญบอทเข้า Discord Server

1. เปิด Discord Developer Portal แล้วเลือก Application เดียวกับ Token ที่ตั้งใน Render
2. ใน Bot Settings เปิด `Public Bot` หากต้องการให้เจ้าของ Server อื่นเชิญบอทได้ และเปิด Privileged Gateway Intent `Message Content Intent` เพื่อให้ระบบอ่านข้อความที่กำหนดเป็นแหล่งวิเคราะห์ได้
3. ไปที่ OAuth2 → URL Generator เลือก Scopes: `bot` และ `applications.commands`
4. เลือก Permissions ตามการใช้งาน: `View Channels`, `Send Messages`, `Embed Links`, `Read Message History`, `Add Reactions` และ `Manage Roles` (ใช้เมื่อเปิดระบบยศอัตโนมัติ)
5. เปิด Generated URL แล้วเลือก Server ที่ต้องการ โดยบัญชีผู้เชิญต้องมีสิทธิ์จัดการ Server

เมื่อบอทเข้าร่วม Server ใหม่ จะลงทะเบียน Slash Commands และตรวจจับ/ผูกช่องที่มีชื่อเหมาะสมให้เองใน log จะเห็น `Server พร้อมใช้งาน: ...` และจำนวนคำสั่งที่ลงทะเบียน ไม่มีการสั่งให้บอทออกจาก Server อื่นอีกต่อไป

## การตั้งค่าหลังเชิญเข้า Server เพิ่มเติม

ค่าช่องประกาศและกระดานอัตโนมัติถูกแยกตาม Server ใช้ `/channels list` ตรวจสอบ, `/channels set` กำหนดเอง และ `/auto configure` หรือ `/auto preset` ตั้งกระดานของ Server นั้น ๆ ส่วนข้อมูลสกุลเงิน/บัญชีเศรษฐกิจยังใช้ D1 กลางเดียวร่วมกันทุก Server เพื่อคงข้อมูล RP-BANK เป็นชุดเดียวกัน

## AI Configuration

- Provider: Groq API
- Model: `llama-3.3-70b-versatile`
- API endpoint: `https://api.groq.com/openai/v1/chat/completions`
- Required secret: `GROQ_API_KEY`
- ชื่อโมเดลกำหนดไว้ใน `lib.js` ไม่ต้องตั้ง `GROQ_MODEL`

## Environment Variables

จำเป็น: `DISCORD_TOKEN`, `CF_ACCOUNT`, `CF_DB`, `CF_TOKEN`, `GROQ_API_KEY`

เลิกใช้ `GUILD_ID` แล้ว บอทจะลงทะเบียนคำสั่งแยกในทุก Server ที่ติดตั้งบอทโดยอัตโนมัติ หาก Render มีตัวแปร `GUILD_ID` เดิมอยู่ สามารถลบออกได้หรือปล่อยไว้ก็ได้ เพราะรุ่นนี้ไม่อ่านค่านั้น

ไม่บังคับ/มีค่าเริ่มต้น: `TZ_NAME` (Asia/Bangkok), `EVENT_DAYS`, `ALERT_PCT`, `SITE_URL`, `PORT`, `READ_BOTS`, `GOLD_API_URL`, `GOLD_API_KEY`, `UNION_MAX`, `UNION_MEMBER_MAX`, `UNION_OUTSIDER_W`, `UNION_OUTSIDER_CAP`, `REMEDY_DAYS`, `REMEDY_MAX_SHARE`, `REMEDY_MAX_CH`

## การเชื่อมต่อเว็บไซต์

เว็บไซต์เป็นอีกโปรเจกต์หนึ่งและ deploy แยกบน Cloudflare Workers โปรเจกต์บอทไม่ต้องมีไฟล์เว็บไซต์อยู่ข้างใน ทั้งสองระบบจะเห็นข้อมูลตรงกันเมื่อ `CF_DB` ของบอทเท่ากับ `database_id` ที่ผูกกับ binding `DB` ของเว็บไซต์

## ข้อควรระวัง

- อย่าใส่ Token หรือ API Key ลงใน ZIP หรือ GitHub
- สำรองฐานข้อมูลก่อน migration/reconciliation
- อย่าใช้ `/resetrate`, `/resetall` หรือ `/test reset` เพื่อแก้ข้อมูลคลาดเคลื่อน ให้ใช้ `/reconcile`
- ZIP นี้ไม่มี `node_modules` ต้องรัน `npm install` บนโฮสต์

# RP-BANK Discord Bot v2.4.4 — ติดตั้งแยกจากเว็บไซต์

โปรเจกต์นี้มีเฉพาะ Discord Bot สำหรับรันบน Node.js host (Node.js 20+) เท่านั้น ไม่ใช่ Cloudflare Worker และไม่ต้องนำไฟล์เว็บไซต์มารวมในโฟลเดอร์นี้

## ติดตั้ง

1. สำรอง Cloudflare D1 และโค้ดบอทเดิมก่อนอัปเดต
2. อัปโหลด/แตก ZIP นี้ในโปรเจกต์หรือบริการโฮสต์บอทของคุณ โดยให้ `package.json` และ `index.js` อยู่ที่ root ของโปรเจกต์
3. ตั้ง Environment Variables ต่อไปนี้ในหน้าโฮสต์: `DISCORD_TOKEN`, `GUILD_ID`, `CF_ACCOUNT`, `CF_DB`, `CF_TOKEN`, `GROQ_API_KEY`
4. ตั้ง `CF_DB` เป็น Database ID ของ D1 ที่เว็บไซต์ใช้ด้วย (ดู `database_id` ใน ZIP เว็บไซต์ `wrangler.jsonc`)
5. ติดตั้งและเริ่มระบบด้วย `npm install` และ `npm start`
6. ตรวจ log การสร้าง/ย้าย schema และ `ซ่อมบัญชีเศรษฐกิจรุ่น 6` จากนั้นใช้ `/reconcile` ตรวจผล และ `/channels list` ตรวจการผูกช่อง Discord

## AI Configuration

- Provider: Groq API
- Model: `llama-3.3-70b-versatile`
- API endpoint: `https://api.groq.com/openai/v1/chat/completions`
- Required secret: `GROQ_API_KEY`
- ชื่อโมเดลกำหนดไว้ใน `lib.js` ไม่ต้องตั้ง `GROQ_MODEL`

## Environment Variables

จำเป็น: `DISCORD_TOKEN`, `GUILD_ID`, `CF_ACCOUNT`, `CF_DB`, `CF_TOKEN`, `GROQ_API_KEY`

ไม่บังคับ/มีค่าเริ่มต้น: `TZ_NAME` (Asia/Bangkok), `EVENT_DAYS`, `ALERT_PCT`, `SITE_URL`, `PORT`, `READ_BOTS`, `GOLD_API_URL`, `GOLD_API_KEY`, `UNION_MAX`, `UNION_MEMBER_MAX`, `UNION_OUTSIDER_W`, `UNION_OUTSIDER_CAP`, `REMEDY_DAYS`, `REMEDY_MAX_SHARE`, `REMEDY_MAX_CH`

## การเชื่อมต่อเว็บไซต์

เว็บไซต์เป็นอีกโปรเจกต์หนึ่งและ deploy แยกบน Cloudflare Workers โปรเจกต์บอทไม่ต้องมีไฟล์เว็บไซต์อยู่ข้างใน ทั้งสองระบบจะเห็นข้อมูลตรงกันเมื่อ `CF_DB` ของบอทเท่ากับ `database_id` ที่ผูกกับ binding `DB` ของเว็บไซต์

## ข้อควรระวัง

- อย่าใส่ Token หรือ API Key ลงใน ZIP หรือ GitHub
- สำรองฐานข้อมูลก่อน migration/reconciliation
- อย่าใช้ `/resetrate`, `/resetall` หรือ `/test reset` เพื่อแก้ข้อมูลคลาดเคลื่อน ให้ใช้ `/reconcile`
- ZIP นี้ไม่มี `node_modules` ต้องรัน `npm install` บนโฮสต์

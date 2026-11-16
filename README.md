# RP-BANK Bot · v2.4.2

โปรเจกต์เต็มของบอทธนาคารโลกอนิจิน (AWB) สำหรับ Discord ไม่ใช่ไฟล์แพตช์

## สิ่งที่รวมอยู่ในชุดนี้

- ระบบธนาคารและอัตราแลกเปลี่ยนจำลอง พร้อมบันทึกประวัติและกราฟ
- ความผันผวนค่าเงินทุก 20 นาที
- ระบบวิเคราะห์ข่าวและสรุปสถานการณ์โลกจากประเด็นข่าวชุดเดียวกัน
- ระบบ AI หลายโมเดล: Groq GPT-OSS 20B, Qwen 3.8 27B และ GPT-OSS 120B พร้อม Gemini / OpenRouter เมื่อกำหนด API Key
- การพักโมเดลเมื่อ Rate Limit, retry/fallback และการแยก JSON จากคำตอบ
- ระบบ Ticket: สอบถามและแจ้งปัญหา / ข้อเสนอแนะ
- ระบบฐานข้อมูล Cloudflare D1 พร้อม migration รองรับตาราง Ticket รุ่นเดิม
- ระบบสหภาพ ความร่วมมือ ทองคำ เหตุการณ์ แรงกดดัน และตลาดเทรดจำลอง

> หมายเหตุ: คำสั่งวางเดิมพัน/โจมตีค่าเงินถูกปิดและไม่นำมาใช้ในรุ่นนี้ ส่วนข้อมูลตาราง `attacks` เดิมใน D1 ไม่ถูกลบ เพื่อไม่ทำลายข้อมูลเก่า

## ข้อกำหนด

- Node.js 20 หรือใหม่กว่า
- Discord Bot Token และสิทธิ์ที่บอทต้องใช้ในเซิร์ฟเวอร์
- Cloudflare Account ID, D1 Database ID และ API Token ที่มีสิทธิ์เข้าถึง D1

## Environment Variables

**จำเป็น**

- `DISCORD_TOKEN` — Token ของ Discord Bot
- `CF_ACCOUNT` — Cloudflare Account ID
- `CF_DB` — D1 Database ID
- `CF_TOKEN` — Cloudflare API Token ที่มีสิทธิ์อ่าน/เขียน D1

**AI (แนะนำให้ตั้งอย่างน้อยหนึ่ง Provider)**

- `GROQ_API_KEY` — ใช้โมเดล Groq ตามลำดับเริ่มต้น
- `GROQ_MODELS` — ไม่บังคับ; กำหนดรายชื่อ Model ID คั่นด้วย comma
- `GEMINI_API_KEY` และ `GEMINI_MODEL` — ไม่บังคับ; เปิด Gemini fallback
- `OPENROUTER_API_KEY` และ `OPENROUTER_MODEL` — ไม่บังคับ; เปิด OpenRouter fallback

**ตัวเลือกอื่น**

- `GUILD_ID` — ระบุเซิร์ฟเวอร์ Discord เมื่อใช้การลงทะเบียนคำสั่งแบบเฉพาะเซิร์ฟเวอร์
- `TZ_NAME` — เขตเวลา; ค่าเริ่มต้น `Asia/Bangkok`
- `PORT` — พอร์ต HTTP หากใช้งานบนโฮสต์ที่กำหนดพอร์ต
- `ALERT_PCT`, `DRIFT_SIGMA_PCT`, `DRIFT_GLOBAL_SIGMA_PCT`, `DRIFT_JUMP_PROB` และตัวแปรปรับแต่งอื่น ๆ ตามที่อ่านจากไฟล์โค้ด

อย่าใส่ API Key หรือ Token ลงในไฟล์ที่เผยแพร่สาธารณะ ให้ตั้งผ่าน Environment / Secrets ของโฮสต์

## ติดตั้งและรัน

```bash
npm install
npm start
```

บน Render ให้ตั้ง Build Command เป็น `npm install` และ Start Command เป็น `npm start` (ใช้ Node.js 20+)

## วิธีแทนอัปเดตจาก ZIP นี้

1. ดาวน์โหลดและแตกไฟล์ ZIP
2. เปิดโฟลเดอร์ `RP-BANK-main`
3. นำ **ไฟล์และโฟลเดอร์ทั้งหมดภายใน** ไปแทนที่ไฟล์ใน GitHub Repository ที่ Render ใช้งานอยู่ โดยรักษาโครงสร้างระดับรากให้ตรงกับ `package.json`
4. Commit และ Push การเปลี่ยนแปลง แล้วให้ Render Deploy ใหม่
5. ตรวจ Logs หลังเริ่มระบบ และตรวจว่าเชื่อมต่อ Discord กับ Cloudflare D1 สำเร็จ

อย่าวางโฟลเดอร์ `RP-BANK-main` ซ้อนลงใน Repository หาก Render ตั้ง Root Directory ไว้ที่ราก Repository; ให้อัปโหลดเนื้อหาข้างในโฟลเดอร์แทน

## การตั้งค่า Discord หลัง Deploy

- Ticket: ใช้ `/autochannel set` เลือก `tickets` เพื่อกำหนดช่องแสดงแผง และ `ticket_category` เพื่อกำหนดหมวดหมู่ห้อง Ticket
- สรุปสถานการณ์โลก: ใช้ `/autochannel set` เลือก `world` แล้วกำหนด Text Channel หรือ Announcement Channel
- ข่าว: ตั้งหัวข้อ `news` แยกได้ตามต้องการ

Migration ของ `support_tickets.ticket_type` ทำงานจากโค้ดเมื่อเริ่มระบบ ไม่ต้องลบ D1 และไม่ต้องสร้างฐานข้อมูลใหม่

## ไฟล์หลัก

- `index.js` — จุดเริ่มต้นและตัวประสานระบบ Discord
- `lib.js` — ฐานข้อมูล D1, AI providers, การคำนวณ และ helpers
- `schema.js` — ตารางและ migration
- `feed.js` — ช่องข่าว สถานการณ์โลก และ `/autochannel`
- `tickets.js` — ระบบ Ticket
- `drift.js` — ความผันผวนค่าเงิน 20 นาที
- `trade.js`, `union.js`, `coop.js`, `events.js`, `pressure.js`, `gold.js`, `worldbank.js` — ระบบเศรษฐกิจและเหตุการณ์


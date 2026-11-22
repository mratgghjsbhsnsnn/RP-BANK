# RP-BANK Bot · v3.2.0

**รุ่น 3.2.0:** ยกระดับกติกาวิเคราะห์รอบปกติใหม่ทั้งเส้นทาง ใช้กรอบมหภาค 10 มิติจากแนวทางเผยแพร่ของสภาพัฒน์ ธนาคารโลก และ ธปท. พร้อมตรวจหลักฐานอิสระ ปัจจัยหักล้าง การรับรู้ของตลาด และป้องกันคำกล่าวอ้างจากเจ้าของประเทศสร้างคะแนนสูงโดยลำพัง — อ่าน `CHANGELOG-3.2.0.md`

**การเปลี่ยนแปลงรอบปกติ:** ผลเบื้องต้นเกิน 4% จะเข้าสู่การตรวจสอบ AI ขั้นที่สองโดยเฉพาะ; หากผ่านหลักฐานหลายแหล่งและข้อมูลเศรษฐกิจรองรับ จึงเปลี่ยนได้สูงสุด ±12% ต่อรอบ หากตรวจสอบไม่ผ่านหรือ AI ขัดข้อง จะจำกัดไว้ที่ ±4%

**รุ่น 2.9.0:** ปรับเพดานการประเมินให้สอดคล้องทั้งระบบ เพิ่มการตรวจจับการแข็งค่าต่อเนื่องและเหตุการณ์ Currency Bubble Burst ที่เกิดยาก มีคำสั่ง `/event bubble` สำหรับผู้ดูแล และ `/recheck` ยังคงยืนยันก่อนปรับอัตรา — อ่าน `CHANGELOG-2.9.0.md`

**รุ่น 2.6.0:** เศรษฐกิจประเทศ (`ECONOMY.md` · ไม่ใช้ AI) · สัญญา 4.0 · วิเคราะห์ใหม่ทั้งระบบ `/reanalyze` (`REANALYSIS.md`) — อ่าน `CHANGELOG-2.6.0.md`

# (รุ่น 2.5.0)

**รุ่นนี้ (2.5.0):** สงครามค่าเงินเดิมพันด้วยมูลค่าจริง · เหตุการณ์มีต้นเหตุ · ภูมิภาค · สัญญา v3 + บล็อกผู้ไม่ยอมรับ · ลดการใช้โควตา D1 — อ่าน `CHANGELOG-2.5.0.md` `ATTACK_STRATEGY.md` `REGIONS.md` · ทดสอบออฟไลน์ `npm test` (Node 22+)


โปรเจกต์เต็มของบอทธนาคารโลกอนิจิน (AWB) สำหรับ Discord ไม่ใช่ไฟล์แพตช์

## สิ่งที่รวมอยู่ในชุดนี้

- ระบบธนาคารและอัตราแลกเปลี่ยนจำลอง พร้อมบันทึกประวัติและกราฟ
- ความผันผวนค่าเงินทุก 20 นาที
- ระบบวิเคราะห์ข่าวและสรุปสถานการณ์โลกจากประเด็นข่าวชุดเดียวกัน
- ระบบ AI หลายโมเดล: Groq GPT-OSS 20B, Qwen 3.8 27B และ GPT-OSS 120B พร้อม Gemini / OpenRouter เมื่อกำหนด API Key
- การพักโมเดลเมื่อ Rate Limit, retry/fallback และการแยก JSON จากคำตอบ
- ระบบ Ticket: สอบถามและแจ้งปัญหา / ข้อเสนอแนะ พร้อมคูลดาวน์รายผู้ใช้และการกำหนด Role/ผู้ใช้ที่ถูกแท็กหรือเข้าถึงห้อง
- ระบบวางกลยุทธ์ค่าเงินแบบหลายขั้น: AI วิเคราะห์ผ่านผู้ให้บริการสำรอง (ข้าม provider หลักตัวแรก), ผู้เล่นเลือกกลยุทธ์/ระดับ/แนวทาง และยืนยันก่อนเริ่ม พร้อมบันทึกแผนใน D1
- เกราะป้องกันแบบเสี่ยง: สำเร็จ 70% / ล้มเหลว 30%, ทำงาน 6 ชั่วโมง, คูลดาวน์ 48 ชั่วโมง และเสียมูลค่าค่าเงิน 0.8% ทุกครั้งที่พยายาม (ไม่ใช้แต้มอีกต่อไป)
- ระบบฐานข้อมูล Cloudflare D1 พร้อมตารางแผนกลยุทธ์และ migration ที่สร้างตารางใหม่โดยไม่ลบข้อมูลเดิม
- ระบบสหภาพ ความร่วมมือ ทองคำ เหตุการณ์ แรงกดดัน และตลาดเทรดจำลอง

> ระบบปฏิบัติการค่าเงินเป็นกลไกสมมุติภายในโลก RP เท่านั้น ไม่เชื่อมโยงตลาดหรือธุรกรรมการเงินจริง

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
- `GEMINI_API_KEY` และ `GEMINI_MODEL` / `GEMINI_LITE_MODEL` — ไม่บังคับ; เปิด Gemini fallback (ไม่ตั้งชื่อโมเดล ระบบเลือกรุ่นล่าสุดที่เปิดอยู่ให้เอง)
- `OPENROUTER_API_KEY` และ `OPENROUTER_MODEL` — ไม่บังคับ; เปิด OpenRouter fallback (ไม่ตั้งชื่อโมเดล ระบบเลือกรุ่นฟรีที่เหมาะสุดให้เอง) · ดู/รีเฟรชด้วย `/aimodels`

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
- Ticket: ตั้ง `ticket_ping_role` / `ticket_ping_user` เพื่อแท็ก และ `ticket_access_role` / `ticket_access_user` เพื่อเพิ่มผู้ที่เข้าถึง Ticket ได้ (ทุกหัวข้อปล่อยว่างได้)
- เกมกลยุทธ์: ใช้ `/attack plan` เพื่อวางกลยุทธ์ทีละขั้น, `/attack preview` ดูผลจำลอง, `/attack defend` ทดลองเปิดเกราะ, `/attack status` และ `/attack history` ติดตามผล

ตาราง `strategic_plans` และ `strategic_shield_locks` สร้างอัตโนมัติจาก `schema.js` เมื่อเริ่มระบบ โดยไม่ลบข้อมูลเดิม

Migration ของ `support_tickets.ticket_type` และคอลัมน์เกราะรุ่นเดิมทำงานจากโค้ดเมื่อเริ่มระบบ ไม่ต้องลบ D1 และไม่ต้องสร้างฐานข้อมูลใหม่

## ไฟล์หลัก

- `index.js` — จุดเริ่มต้นและตัวประสานระบบ Discord
- `lib.js` — ฐานข้อมูล D1, AI providers, การคำนวณ และ helpers
- `schema.js` — ตารางและ migration
- `feed.js` — ช่องข่าว สถานการณ์โลก และ `/autochannel`
- `tickets.js` — ระบบ Ticket
- `attack.js` — ระบบวางกลยุทธ์หลายขั้น นักวิเคราะห์ AI และเกราะป้องกันแบบ 70/30
- `drift.js` — ความผันผวนค่าเงิน 20 นาที
- `trade.js`, `union.js`, `coop.js`, `events.js`, `pressure.js`, `gold.js`, `worldbank.js` — ระบบเศรษฐกิจและเหตุการณ์


## รายงานการทดสอบ

อ่านผลตรวจออฟไลน์และข้อจำกัดของรุ่นนี้ได้ที่ `TEST-REPORT-2.4.5.md` การทดสอบเชื่อมต่อ Discord, D1 และ AI Provider จริงต้องตรวจหลัง Deploy ด้วย Environment ของผู้ดูแล


### Monthly currency stabilization (v3.2.1)

Set `RECHECK_ADMIN_ID` to the Discord user ID that should privately receive monthly review proposals. On the first day of each month (Thailand time), the bot prepares one currency proposal per scheduler tick and sends it by DM. No exchange rate changes until that administrator confirms. If the DM cannot be delivered, the item remains pending and the scheduler pauses for administrator attention. Adjustments are capped at 25% per monthly review and applied in phases spaced 20 minutes apart. The initial creation rate is not treated as a permanent floor.

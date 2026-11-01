# RP-BANK Discord Bot v2.8.6 — GPT-OSS 120B

โปรเจกต์นี้มีเฉพาะ Discord Bot สำหรับรันบน Node.js host (Node.js 20+) เท่านั้น ไม่ใช่ Cloudflare Worker และไม่ต้องนำไฟล์เว็บไซต์มารวมในโฟลเดอร์นี้

## อัปเดต v2.8.6: คิว 2 ชั่วโมงแบบจำกัดขนาด

- วิเคราะห์ AI ตามตารางทุก 2 ชั่วโมง สูงสุด 12 รอบ/วัน และไม่เริ่มงานใหม่ทันทีเมื่อบอตรีสตาร์ต
- ปิด worker/cron ตลาด 5 นาทีทั้งหมด; ไม่สร้าง forecast tick และบันทึกอัตราเป้าหมายทันที
- จำกัดคำขอ AI ชุดละ 12 สกุลเงิน, Event ข้ามประเทศ 12 รายการ/สกุล และ 48 รายการรวม/รอบ, ข้อความ 12 ข้อความ/ผู้ส่ง และสูงสุด 120 ข้อความ/รอบ; รายการที่เกินเพดานเก็บรอต่อใน D1
- แสดงสถานะคิว Worker ปัจจุบันและจำนวนคงเหลือแยกตามข้อความ/ปฏิกิริยา/Event ใน `/analyze`; คำสั่งซ้ำไม่สร้างงานซ้อน
- กู้คืนรอบ `running/partial` ก่อน cooldown; เว้น 2 ชั่วโมงจากเวลาที่รอบก่อนเสร็จจริง และป้องกันการเขียนผลโดย worker ที่สูญเสีย D1 lease
- งานที่ไม่มีประเด็นเศรษฐกิจใหม่หรือแรงกระทบคงค้างจะถูกข้ามโดยไม่เรียก AI และไม่เปลี่ยนอัตรา
- ไม่ต้องล้าง D1 หรือเพิ่ม Environment Variables; ตาราง forecast เดิมคงไว้เพื่อความเข้ากันได้แต่ไม่มี worker นำไปใช้

## แก้ไข v2.8.6: คิว 2 ชั่วโมงแบบจำกัดขนาด

- จำกัดข้อความ 12/ผู้ส่งและ 120/รอบ, Event 12/สกุลและ 48/รอบ; คิวเกินเพดานยังคงใน D1
- ไม่เพิ่มคิวเมื่อ Worker กำลังทำงาน; แสดงสถานะของ Worker ภายนอก
- ป้องกันปฏิกิริยาที่มาทีหลังค้างหลังข้อความถูกวิเคราะห์
- ลด timeout คำขอ AI เหลือ 60 วินาที และเลื่อน Event scheduler เป็นทุก 2 ชั่วโมง

## แก้ไข v2.8.1: Discord Embed Image URL

รุ่นนี้แก้ข้อผิดพลาด `Invalid Form Body` ที่เกิดจาก URL รูปกราฟใน Embed ยาวเกิน 2,048 ตัวอักษร โดยรวมการย่อข้อมูลกราฟไว้ที่ตัวสร้าง QuickChart กลาง ครอบคลุมกราฟเส้น กราฟแท่ง กราฟโดนัท และภาพสถิติ ไม่ต้องเพิ่ม Environment Variable หรือแก้ฐานข้อมูล หลัง Deploy สามารถตรวจด้วย `npm run test:charts` ได้

## ติดตั้ง

1. สำรอง Cloudflare D1 และโค้ดบอทเดิมก่อนอัปเดต
2. อัปโหลด/แตก ZIP นี้ในโปรเจกต์หรือบริการโฮสต์บอทของคุณ โดยให้ `package.json` และ `index.js` อยู่ที่ root ของโปรเจกต์
3. ตั้ง Environment Variables ในหน้าโฮสต์: `DISCORD_TOKEN`, `CF_ACCOUNT`, `CF_DB`, `CF_TOKEN`, `GROQ_API_KEY` (ไม่ต้องตั้ง `GUILD_ID` แล้ว)
4. ตั้ง `CF_DB` เป็น Database ID ของ D1 ที่เว็บไซต์ใช้ด้วย (ดู `database_id` ใน ZIP เว็บไซต์ `wrangler.jsonc`)
5. ติดตั้งและเริ่มระบบด้วย `npm install` และ `npm start`
6. ตรวจ log การสร้าง/ย้าย schema และ `ซ่อมบัญชีเศรษฐกิจรุ่น 6` จากนั้นใช้ `/reconcile` ตรวจผล และ `/channels list` ตรวจการผูกช่อง Discord
7. ตรวจนโยบายรอบ 2 ชั่วโมงด้วย `npm run test:policy`, คิวด้วย `npm run test:queue` และตรรกะเดิมด้วย `npm run test:scoring`; ไม่จำเป็นต้องรันคำสั่ง reset หรือแก้ D1

## เชิญบอทเข้า Discord Server

1. เปิด Discord Developer Portal แล้วเลือก Application เดียวกับ Token ที่ตั้งใน Render
2. ใน Bot Settings เปิด `Public Bot` หากต้องการให้เจ้าของ Server อื่นเชิญบอทได้ และเปิด Privileged Gateway Intent `Message Content Intent` เพื่อให้ระบบอ่านข้อความที่กำหนดเป็นแหล่งวิเคราะห์ได้
3. ไปที่ OAuth2 → URL Generator เลือก Scopes: `bot` และ `applications.commands`
4. เลือก Permissions ตามการใช้งาน: `View Channels`, `Send Messages`, `Embed Links`, `Read Message History`, `Add Reactions`, `Create Private Threads`, `Send Messages in Threads`, `Manage Threads` และ `Manage Roles` (ใช้เมื่อเปิดระบบยศอัตโนมัติ)
5. เปิด Generated URL แล้วเลือก Server ที่ต้องการ โดยบัญชีผู้เชิญต้องมีสิทธิ์จัดการ Server

เมื่อบอทเข้าร่วม Server ใหม่ จะลงทะเบียน Slash Commands และตรวจจับ/ผูกช่องที่มีชื่อเหมาะสมให้เองใน log จะเห็น `Server พร้อมใช้งาน: ...` และจำนวนคำสั่งที่ลงทะเบียน ไม่มีการสั่งให้บอทออกจาก Server อื่นอีกต่อไป

## การตั้งค่าหลังเชิญเข้า Server เพิ่มเติม

ค่าช่องประกาศและกระดานอัตโนมัติถูกแยกตาม Server ใช้ `/channels list` ตรวจสอบ, `/channels set` กำหนดเอง และ `/auto configure` หรือ `/auto preset` ตั้งกระดานของ Server นั้น ๆ ส่วนข้อมูลสกุลเงิน/บัญชีเศรษฐกิจยังใช้ D1 กลางเดียวร่วมกันทุก Server เพื่อคงข้อมูล RP-BANK เป็นชุดเดียวกัน

### ตรวจสอบหลาย Server หลังอัปเดต v2.8.0

1. เข้าแต่ละ Server แล้วใช้ `/channels list` ตรวจว่าช่องประกาศ/ข่าว/ตลาดชี้ไปยัง Channel ID ของ Server นั้นเอง
2. ใช้ `/channels test route:announcements` และทดสอบ route ข่าว/ตลาดที่ใช้งานจริงจากแต่ละ Server
3. หากใช้ `/auto configure` พร้อมเลือก channel โดยตรง รุ่นนี้จะซิงก์ channel กลับไปยัง route ของ Server เดียวกันด้วย; การตั้งค่า Auto เก่าจะถูกย้ายเข้าตาราง route แบบแยก Server โดยตรวจ Guild ID จริง
4. ตรวจรายงานรอบอัตโนมัติทุก 2 ชั่วโมงตามเวลาไทยในช่องประกาศของแต่ละ Server; `/analyze` ใช้ตรวจ/เริ่มงานด้วยตนเองได้ แต่ยังใช้ D1 lock และ cooldown 2 ชั่วโมงร่วมกับ scheduler จึงไม่สามารถข้ามรอบหรือสร้างงานซ้อนได้
5. หากมี Event ที่กดยอมรับจาก DM รายงานเศรษฐกิจส่วนกลางอาจเผยแพร่ไปยังแต่ละ Server ตาม route ของ Server นั้น แต่จะไม่ส่ง Channel ID ของ Server หนึ่งไปยังอีก Server หนึ่ง; หากผู้ดูแลสร้าง Event จากคำสั่งใน Server ระบบ fallback จะจำกัดอยู่ใน Server ต้นทางเท่านั้น
6. ทดสอบ Event ที่กดยอมรับระหว่างรอบ 2 ชั่วโมง: อัตราสกุลต้นทางใช้ผล Event ได้ทันที ส่วนผลกระทบต่อสกุลอื่นต้องเข้ารอบวิเคราะห์รอบ 2 ชั่วโมงถัดไป โดยไม่เกิดรอบ AI เพิ่มทันที

ข้อมูลเศรษฐกิจ/สกุลเงินเป็นข้อมูลกลางร่วมกันโดยตั้งใจ ส่วนช่องประกาศและกระดานเป็นข้อมูลแยกตาม Server หากเว็บไซต์และบอทใช้ D1 คนละ Database ID ข้อมูลข่าว/อัตราจะไม่ตรงกัน ต้องตรวจ `CF_DB` ให้ตรงกับ `database_id` ของเว็บไซต์

## AI Configuration

- Provider: Groq API
- Model: `openai/gpt-oss-120b`
- API endpoint: `https://api.groq.com/openai/v1/chat/completions`
- Required secret: `GROQ_API_KEY`
- ชื่อโมเดลกำหนดไว้ใน `lib.js` ไม่ต้องตั้ง `GROQ_MODEL`


## ตรวจสอบโมเดลหลัง Deploy

เมื่อเริ่มระบบ Log ต้องแสดงบรรทัดนี้:

```text
[RP-BANK] Groq model configured: openai/gpt-oss-120b
```

หากยังพบ `llama-3.3-70b-versatile` ในข้อผิดพลาด หรือไม่มีบรรทัด Log ข้างต้น แสดงว่าโฮสต์กำลังรัน Source/Commit เก่า ให้แทนที่ไฟล์โปรเจกต์ด้วยรุ่นนี้และ Deploy Commit ล่าสุดของ Branch ที่บริการใช้งานอยู่ หากยังไม่เปลี่ยน ให้สั่ง Clear build cache แล้ว Deploy ใหม่ ตรวจสอบด้วยว่า Log ระบุโมเดลตามบรรทัดข้างต้น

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


## ฟีเจอร์เพิ่มเติม v2.5.1

- รุ่น v2.8.6 วิเคราะห์ AI ทุก 2 ชั่วโมง (สูงสุด 12 รอบ/วัน); worker ตลาดทุก 5 นาทีถูกนำออกจากแพ็กเกจ; Event scheduler ทำงานทุก 2 ชั่วโมงและไม่เริ่มทันทีตอนเปิดบอต
- ติดตั้งแผงเช็กค่าเงินด้วย `/market-panel setup` ในช่องอัตราแลกเปลี่ยน
- ติดตั้งแผง Ticket/ข้อเสนอแนะด้วย `/service-panel setup type:support` และ `/service-panel setup type:feedback`
- Ticket สร้าง Private Thread; ให้สิทธิ์บอท `Create Private Threads`, `Send Messages in Threads` และ `Manage Threads` ในช่องบริการ
- ไม่ต้องเพิ่ม Environment Variable ใหม่ ใช้ `GROQ_API_KEY` และ Cloudflare D1 ชุดเดิม


### ตรวจสอบหลัง Deploy v2.5.1

1. ใช้ไฟล์ Source Code ทั้งชุดจาก ZIP รุ่นนี้ แล้ว Deploy Latest Commit บนโฮสต์
2. ตรวจ Log ว่า Groq ใช้ `openai/gpt-oss-120b` และไม่มีการอ้าง `llama-3.3-70b-versatile`
3. ตรวจว่ารอบที่ยอมรับเหตุการณ์แสดงทั้งเหตุการณ์ต้นทาง สรุปภาพรวม และบทวิเคราะห์ AI แยกตามสกุลเงิน
4. ตรวจว่าข้อความจาก Webhook ในห้องที่ติดตามถูกบันทึกเป็นแหล่งข้อมูล (ให้บอทมีสิทธิ์ View Channel และ Read Message History)
5. เปิด Auto รวมด้วย `/auto global enabled:true` และตั้งค่า route ตามต้องการ; กระดานทุกหมวดจะซิงก์ทันทีเมื่อข้อมูลต้นทางเปลี่ยน ไม่จำกัดแค่ `rates`/`market` และมีตัวตรวจ fingerprint ทุก 30 วินาทีเป็น fallback สำหรับ D1 ที่ถูกแก้จากภายนอก ส่วน delivery แบบ `alert` จะส่งเมื่อข้อมูลต่างจากครั้งก่อน
6. ตรวจ log ว่าไม่มี `tickVolatility` หรือ forecast tick ที่ยังรอใช้งาน และตรวจ `/analyze` ว่าแสดงจำนวนคิว/ชุดที่เหลือ

ไม่มี Environment Variable ใหม่ที่ต้องเพิ่ม ใช้ `GROQ_API_KEY`, Cloudflare D1 และค่าตั้งต้นเดิม

## RP-BANK 5.0.27 — แก้ D1_HTTP_ERROR

1. แทนที่ไฟล์ทั้งชุด รัน `npm ci` แล้ว Restart บอต
2. ตรวจ `.env`/Environment ของ host: `CF_ACCOUNT` = Cloudflare Account ID, `CF_DB` = D1 Database ID (UUID, ไม่ใช่ชื่อฐานข้อมูล), `CF_TOKEN` = API Token ที่มีสิทธิ์ D1 Edit
3. ดู Log บรรทัด `[D1 HTTP error]` และ `[startup] ฐานข้อมูลยังไม่พร้อม (รหัส)`: 401/403 = token/สิทธิ์ผิด · 404 = Account ID หรือ Database ID ผิด · 400 = ดูรายละเอียด SQL ที่ Log แสดง · 429/5xx = ชั่วคราว บอทจะลองใหม่เอง
4. สำรอง D1 ก่อน Deploy ตามปกติ

## RP-BANK 5.0.24 — All training optional

1. สำรอง Cloudflare D1 ก่อน Deploy ทุกครั้ง
2. แทนที่ Source Code ทั้งชุดด้วย v5.0.24 แล้วรัน `npm ci` และ Restart บอท
3. ระบบใช้ `training_version=2026.12.06-competency-all-training-optional-1`; การอบรมทั้งสามหลักสูตรเป็นทางเลือก ผู้เล่นใช้คำสั่ง ปุ่ม เมนู และแบบฟอร์มได้ตามสิทธิ์ปกติโดยไม่ต้องผ่านการอบรม
4. เปิดใช้ AI อย่างน้อย 2 รายการในรายการ provider/model ที่ระบบโหลดได้ เพราะผู้ประเมินหลักสูตรบังคับข้าม provider ตัวแรก หากมีเพียงหนึ่งรายการ การส่งงานจะถูกบันทึกรอตรวจ ไม่มีการให้คะแนนผ่านอัตโนมัติ ตรวจสถานะและรายการโมเดลด้วย `/aimodels status` และตั้ง API Keys ตาม README
5. ให้บอทมีสิทธิ์ `Create Private Threads`, `Manage Threads`, `Send Messages in Threads` และ `Manage Roles`; ยศบอทต้องอยู่สูงกว่ายศ `ผ่านการอบรม`
6. สมัครเรียน/เรียนต่อหลักสูตรเสริมตามความสมัครใจด้วย `/learn` ในช่องข้อความปกติ หรือกำหนดช่องอบรมเฉพาะด้วย `TRAINING_CHANNEL_ID`; เมื่อเรียนครั้งที่ 1 จบ ระบบเสนอให้เรียนครั้งที่ 2 ต่อในห้องเดิม โดยผู้เรียนเลือกหยุดได้ทุกเมื่อ
7. ผู้เรียนแต่ละเคสต้องส่งงาน 4 ช่องในรอบแรก และ 5 ช่องในรอบสอง โดยมีชิ้นงานสวมบทบาทจริงในทั้งสองรอบ; ระบบตรวจคำสั่งและจำลองบัญชีฝึกก่อนให้ AI สำรองประเมิน
8. หาก AI สำรองไม่พร้อม ให้ผู้เรียนกด `ให้ AI สำรองตรวจอีกครั้ง` ในห้อง Private Thread; ไม่ต้องเขียนคำตอบซ้ำและห้ามปรับฐานข้อมูลเพื่อให้ผ่าน
9. ตรวจรายละเอียดงาน เกณฑ์คะแนน และข้อจำกัดของบัญชีฝึกที่ `TRAINING-DESIGN.md`
10. ตรวจยศ `ผ่านการอบรม` หลังผู้เรียนผ่านครั้งที่ 2; ครั้งที่ 3 สมัครได้ด้วย `/learn course:analysis` และข้ามได้โดยไม่กระทบสิทธิ์ใช้งาน


## RP-BANK 5.0.17 — ยกเลิกข้อเสนอ · ลบสกุลเงิน · ทะเบียน Auto Channel

1. สำรอง Cloudflare D1 ก่อน Deploy
2. แทนที่ Source Code ทั้งชุดด้วยรุ่น 5.0.17 ติดตั้ง Dependencies (`npm ci`) และ Restart บอท
3. หากเป็นสกุลเงินที่เปิดใช้งานแล้ว ให้ผู้ดูแลใช้ `/delcurrency` พร้อมรหัส เช่น `ABC`; คำสั่งจะลบข้อมูลที่เกี่ยวข้องผ่าน D1 batch และลบสกุลเงินเป็นขั้นตอนสุดท้าย
4. หากเป็นเพียงสัญญาที่ยังรอการยอมรับ ใช้ `/contract cancel` พร้อมรหัส เช่น `ABC`; คำสั่งนี้ยกเลิกสัญญาค้าง ไม่ได้ลบสกุลเงินที่เปิดใช้งานแล้ว
5. ตั้งช่องทะเบียนด้วย `/autochannel set` และเลือกหัวข้อ `cooperation`, `union_registry`, `currency_registry`
6. ใช้ `/autochannel refresh` เพื่ออัปเดตข้อความทะเบียนทันที และ `/autochannel list` เพื่อตรวจสอบช่องที่ตั้งไว้
7. ตรวจ Log หลังลบสกุลเงินว่าไม่มี D1 batch error และลอง `/currencies` หรือ `/union list` เพื่อตรวจว่ารายการถูกนำออกแล้ว

ทะเบียนจะอัปเดตเมื่อเริ่มบอท, เมื่อสั่ง refresh, หลังคำสั่งสหภาพ/ความร่วมมือ, หลังยอมรับสัญญา, หลังลบสกุลเงิน และหลังรอบวิเคราะห์ โดยแก้ไขข้อความเดิมแทนการโพสต์ซ้ำ

# RP-BANK Discord Bot v3.3.0 — Policy-Aware Analysis, Clean Channels, Private Tickets


### RP-BANK 5.0.15 — โควตาเจ้าของสกุลเงิน
- กติกาคงที่: เจ้าของ 1 คนมีสกุลเงินประเทศ (`rp`) ได้ 1 สกุล และสกุลเงินสหภาพ (`union`) ได้ไม่เกิน 2 สกุล (รวมสูงสุด 3 หากมีทั้งสองประเภท)
- ตรวจ log ตอนเริ่มระบบว่ามี `trg_currency_owner_union_limit`, `trg_currency_owner_rp_limit` และ `ux_currencies_owner_rp` ครบ
- หากยังพบ `UNIQUE(owner_id)` แบบ global ระบบจะไม่เปิดรับคำสั่งและแสดงชื่อ index ที่ต้องแก้ ไม่ปล่อยให้เกิด `SQLITE_CONSTRAINT_UNIQUE` ตอนกดยอมรับ
- หลัง Deploy ทดสอบเจ้าของเดียวกัน: สร้าง RP 1 รายการ, Union 2 รายการให้สำเร็จ; Union รายการที่ 3 และ RP รายการที่ 2 ต้องถูกปฏิเสธด้วยข้อความครบโควตา


โปรเจกต์นี้มีเฉพาะ Discord Bot สำหรับรันบน Node.js host (Node.js 20+) เท่านั้น ไม่ใช่ Cloudflare Worker และไม่ต้องนำไฟล์เว็บไซต์มารวมในโฟลเดอร์นี้

## อัปเดต v3.3.0 (ดู CHANGELOG-3.3.0.md)
- วิเคราะห์นโยบายจริง: นโยบายที่บังคับใช้แล้วมีน้ำหนักต่อค่าเงิน, ทะเบียนนโยบายข้ามรอบ (ตาราง country_policies สร้างอัตโนมัติ), ข้อเสนอเชิงนโยบายที่อนุมัติเข้าสู่การวิเคราะห์

## อัปเดต v3.2.0 (ดู CHANGELOG-3.2.0.md)
- ช่องอัตราแลกเปลี่ยน/ภาพรวมตลาด/ข่าว เป็นข้อมูลจริงล้วน ๆ; รายงานวิเคราะห์ไปช่อง "บทวิเคราะห์ตลาด" (ผูกด้วย /channels set route:บทวิเคราะห์ตลาด)
- Ticket เป็นช่องส่วนตัวจริง แท็กยศเจ้าหน้าที่ (/service-panel staff-add) · แผงตรวจสอบค่าเงินเป็นรายการเลือก
- ยศเป็นรหัสสกุลเงิน + ยศสมาชิกธนาคารอัตโนมัติ + ชื่อเล่นตามประเทศ (/roles nickname) · บอทต้องมีสิทธิ์ Manage Channels, Manage Roles, Manage Nicknames

## อัปเดต v3.1.0 (ดู CHANGELOG-3.1.0.md)
- อ่านข้อความแชทครบขึ้น: ข้อความยาว 4,000 ตัวอักษร, ข้อความที่แก้ไข, embed/forward, เพดานต่อรอบ 40/400
- ตัวกรองแชทรักษาโพสต์ต่อเนื่อง/ตอบกลับ และสกัดประเด็นแบบแบ่งชุดขนานแล้วรวมผล ไม่ตัดข้อความเก่าทิ้ง

## อัปเดต v3.0.0 (รายละเอียดเต็มใน CHANGELOG-3.0.0.md)
- `/analyze` เป็นวิเคราะห์ด่วนจริง: ข้ามช่วงเว้นระยะ 2 ชั่วโมง แทรกคิวก่อนงานตามตาราง กู้คืนรอบค้างแล้วทำต่อทันที และส่งผลลงช่องแชทหากโทเคนคำสั่งหมดอายุ
- AI ประมวลผลหลายชุดพร้อมกัน, ตัดการหน่วง 2.5/7 วินาที, Hedged Race เฉพาะรอบด่วน, Repair Round, Partial-credit batch
- Prompt วิเคราะห์เพิ่มหลักสอบเทียบขนาดและข้อมูลการเคลื่อนไหว 5 รอบล่าสุด
- ไม่เปลี่ยน schema ไม่ลบข้อมูล ไม่ต้องรัน SQL เพิ่ม
- Environment Variable เสริม (ไม่บังคับ): `AI_CONCURRENCY` (ค่าเริ่มต้น 2, สูงสุด 6) และ `AI_URGENT_CONCURRENCY` (ค่าเริ่มต้น 4, สูงสุด 8) — หากโควตา AI ฟรีโดน 429 บ่อย ให้ลดค่านี้
- วิธีอัปเดต: แทนที่ไฟล์ทั้งหมดในโฟลเดอร์บอตด้วยไฟล์ใน ZIP นี้ → `npm install` → รีสตาร์ตบอต → ทดสอบด้วย `/analyze` และดู Log บรรทัด `[RP-BANK][AI]`

## อัปเดต v2.9.2
- ลดการตรวจ Auto/Role/Price Alert/config จาก D1 ภายนอกเหลือ 4 รอบ/วัน: 00:30, 06:30, 12:30 และ 18:30 น. (Asia/Bangkok)
- ไม่มี Auto bulk scan ตอน Startup/Deploy และตัด full role sync ที่ซ้ำหลังงาน AI
- Event hook ในบอตและคำสั่งผู้ดูแลที่สั่งซิงก์ยังทำงานทันที
- ใช้ D1 เดิม ไม่มีการลบข้อมูลหรือ reset Lock

## อัปเดต v2.8.8: Shared Global Event System

- เพิ่มคลังเหตุการณ์ระดับโลก 270 รายการ; ระบบจะติดตั้งคลังลง D1 อัตโนมัติเมื่อเริ่มบอต
- ระบบอัตโนมัติส่งเหตุการณ์เดียวกัน (Global Event ID/ชื่อ/เนื้อหาเดียวกัน) ให้สูงสุด 6 ประเทศต่อรอบ 2 ชั่วโมง โดยหมุนเวียนประเทศและเว้นประเทศเดิมอย่างน้อย 5 วัน
- ประเทศต้องกดยอมรับแยกกัน; ผลโดยตรงปรับเฉพาะสกุลเงินของผู้ยอมรับ และผลข้ามประเทศจะเข้ารอบวิเคราะห์ 2 ชั่วโมงถัดไป
- AI รวมการยอมรับที่มี Global Event ID เดียวกันเป็นเหตุการณ์เดียว ป้องกันการนับซ้ำและไม่นำผลตรงไปปรับสกุลต้นทางซ้ำ พร้อมพิจารณาผลทางอ้อมตามความเชื่อมโยงทางเศรษฐกิจ
- เพิ่มตาราง `global_event_library`, `global_event_catalog_usage`, `global_event_occurrences` และคอลัมน์ `awb_events.global_event_id` โดย migration แบบเพิ่มคอลัมน์/ตาราง ไม่ลบประวัติเดิม
- Seed คลังด้วย batch 15 รายการ (90 bindings/statement) โดยเว้นระยะจากขีดจำกัด Cloudflare D1 100 bound parameters/query
- ไม่ต้องเพิ่ม Environment Variable หรือเปลี่ยน API Key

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
3. ตั้ง Environment Variables ในหน้าโฮสต์: `DISCORD_TOKEN`, `CF_ACCOUNT`, `CF_DB`, `CF_TOKEN`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, `GEMINI_API_KEY` (API สำรองสองตัวแนะนำให้ตั้งค่า; ไม่ต้องตั้ง `GUILD_ID` แล้ว)
4. ตั้ง `CF_DB` เป็น Database ID ของ D1 ที่เว็บไซต์ใช้ด้วย (ดู `database_id` ใน ZIP เว็บไซต์ `wrangler.jsonc`)
5. ติดตั้งและเริ่มระบบด้วย `npm install` และ `npm start`
6. ตรวจ log การสร้าง/ย้าย schema และ `ซ่อมบัญชีเศรษฐกิจรุ่น 6` จากนั้นใช้ `/reconcile` ตรวจผล และ `/channels list` ตรวจการผูกช่อง Discord
7. ตรวจ AI failover ด้วย `npm run test:ai-fallback`, นโยบายรอบ 2 ชั่วโมงด้วย `npm run test:policy`, คิวด้วย `npm run test:queue`, และตรรกะเดิมด้วย `npm run test:scoring` กับ `npm run test:global-events`; ไม่จำเป็นต้องรันคำสั่ง reset หรือแก้ D1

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
4. ตรวจรายงานรอบอัตโนมัติทุก 2 ชั่วโมงตามเวลาไทยในช่องประกาศของแต่ละ Server; `/analyze` (v3.0.0) เป็นรอบด่วนที่ข้ามช่วงเว้นระยะ 2 ชั่วโมง (ยังใช้ D1 lock เดียวกับ scheduler จึงไม่เขียนทับกัน) — หมายเหตุเดิมของ v2.9.2: ไม่สามารถข้ามรอบหรือสร้างงานซ้อนได้
5. หากมี Event ที่กดยอมรับจาก DM รายงานเศรษฐกิจส่วนกลางอาจเผยแพร่ไปยังแต่ละ Server ตาม route ของ Server นั้น แต่จะไม่ส่ง Channel ID ของ Server หนึ่งไปยังอีก Server หนึ่ง; หากผู้ดูแลสร้าง Event จากคำสั่งใน Server ระบบ fallback จะจำกัดอยู่ใน Server ต้นทางเท่านั้น
6. ทดสอบ Event ที่กดยอมรับระหว่างรอบ 2 ชั่วโมง: อัตราสกุลต้นทางใช้ผล Event ได้ทันที ส่วนผลกระทบต่อสกุลอื่นต้องเข้ารอบวิเคราะห์รอบ 2 ชั่วโมงถัดไป โดยไม่เกิดรอบ AI เพิ่มทันที

ข้อมูลเศรษฐกิจ/สกุลเงินเป็นข้อมูลกลางร่วมกันโดยตั้งใจ ส่วนช่องประกาศและกระดานเป็นข้อมูลแยกตาม Server หากเว็บไซต์และบอทใช้ D1 คนละ Database ID ข้อมูลข่าว/อัตราจะไม่ตรงกัน ต้องตรวจ `CF_DB` ให้ตรงกับ `database_id` ของเว็บไซต์

## D1 Read Optimization (v2.9.1–v2.9.2)

- เวอร์ชันนี้จะสร้าง Partial Index เพิ่มแบบ additive เมื่อพบตาราง/คอลัมน์ที่ตรงกัน; ไม่ลบข้อมูลและไม่ต้องสร้าง D1 ใหม่
- แนะนำให้สำรอง D1 ก่อน Deploy ตามปกติ; การสร้าง Index ครั้งแรกอาจใช้เวลาตามขนาดตารางเดิม
- การตรวจ Auto/Role/Price Alert/config ข้ามโปรเซสทำวันละ 4 เวลา: 00:30, 06:30, 12:30 และ 18:30 น. (Asia/Bangkok); ไม่มี Auto bulk scan ตอน Startup/Deploy; การเขียนผ่านบอตยังรีเฟรชตาม event hook ทันที
- Log `[RP-BANK][D1] high row reads` แสดง Query ที่อ่านตั้งแต่ 5,000 แถวขึ้นไป; ใช้ระบุจุดที่ควรเพิ่มดัชนีหรือปรับ Query ในรอบถัดไป
- แนะนำให้ดู Cloudflare D1 Usage หลัง Deploy เพื่อเปรียบเทียบ Rows Read จริง; การทดสอบในเครื่องไม่สามารถยืนยันการใช้โควตาจริงของบัญชีได้

## AI Configuration (v2.9.0)

เรียกตามลำดับ Groq → OpenRouter Free Router → Gemini:

| ลำดับ | Provider / Model ID เริ่มต้น | Environment Secret |
|---|---|---|
| หลัก | `openai/gpt-oss-120b` ผ่าน Groq | `GROQ_API_KEY` |
| สำรอง 1 | `openrouter/free` ผ่าน OpenRouter (เลือกโมเดลฟรีที่เข้ากันได้อัตโนมัติ) | `OPENROUTER_API_KEY` |
| สำรอง 2 | `gemini-3.8-flash` ผ่าน Gemini API | `GEMINI_API_KEY` หรือ `GOOGLE_API_KEY` |

ระบบเปลี่ยน provider เมื่อ HTTP/API error, 429, timeout, คำตอบว่าง/ถูกตัด, JSON เสีย หรือ schema ไม่ผ่าน ทุกผลต้องผ่านตัวตรวจ schema เฉพาะงานก่อนใช้จริง

- Timeout: Groq 60 วินาที; OpenRouter 90 วินาที; Gemini 120 วินาที
- Circuit Breaker: เมื่อเกิด 429 จะอ่าน `Retry-After`/เวลาที่ผู้ให้บริการระบุ และพัก provider นั้นก่อนลองใหม่; 401/403/404 จะพัก provider ชั่วคราวเพื่อไม่ยิงซ้ำทุก Batch
- D1 analysis lease: อายุ 5 นาที, Heartbeat ทุก 60 วินาที และตรวจสิทธิ์เจ้าของล็อกก่อนจุดบันทึกสำคัญ; เมื่อ Worker หยุดจริงจะกู้คืนได้หลัง lease หมดอายุ โดยไม่ล้างข้อมูลคิว
- ไม่ต้องเปลี่ยน D1 schema, ล้างฐานข้อมูล หรือเพิ่มตารางใหม่สำหรับรุ่นนี้
- OpenRouter Free Router ไม่ได้มีโควตาไม่จำกัด: Free usage โดยทั่วไป 20 requests/minute และ 50 requests/day; ขีดจำกัดขึ้นกับนโยบาย/บัญชี OpenRouter
- ชื่อโมเดลตั้งค่าได้ผ่าน `GROQ_MODEL`, `OPENROUTER_MODEL`, `GEMINI_MODEL` หากไม่กำหนดจะใช้ค่าเริ่มต้นในตาราง
- API Key ต้องอยู่ใน Environment/Secrets เท่านั้น ห้ามใส่ใน ZIP หรือ repository

## ตรวจสอบ AI หลัง Deploy

เมื่อเริ่มระบบ Log ควรแสดงลำดับโมเดลและสถานะ API Key เช่น:

```text
[RP-BANK] AI order: Groq primary/openai/gpt-oss-120b · OpenRouter backup 1/openrouter/free · Gemini backup 2/gemini-3.8-flash
[RP-BANK] AI keys configured: Groq=true, OpenRouter=true, Gemini=true
```

เมื่อเกิด 429/Timeout จะเห็นเวลาพักของ provider และระบบจะข้าม provider นั้นในคำขอถัดไปจนกว่าจะครบเวลา หาก Gemini timeout ที่ 120 วินาที ระบบจะพัก Gemini 90 วินาที ก่อนลองใหม่ในงานถัดไป

## Environment Variables

จำเป็น: `DISCORD_TOKEN`, `CF_ACCOUNT`, `CF_DB`, `CF_TOKEN`, `GROQ_API_KEY`; แนะนำให้ตั้ง `OPENROUTER_API_KEY` และ `GEMINI_API_KEY` เพื่อให้มี AI สำรองครบสองชั้น

เลิกใช้ `GUILD_ID` แล้ว บอทจะลงทะเบียนคำสั่งแยกในทุก Server ที่ติดตั้งบอทโดยอัตโนมัติ หาก Render มีตัวแปร `GUILD_ID` เดิมอยู่ สามารถลบออกได้หรือปล่อยไว้ก็ได้ เพราะรุ่นนี้ไม่อ่านค่านั้น

ไม่บังคับ/มีค่าเริ่มต้น: `GROQ_MODEL`, `OPENROUTER_MODEL`, `GEMINI_MODEL`, `TZ_NAME` (Asia/Bangkok), `EVENT_DAYS`, `ALERT_PCT`, `SITE_URL`, `PORT`, `READ_BOTS`, `GOLD_API_URL`, `GOLD_API_KEY`, `UNION_MAX`, `UNION_MEMBER_MAX`, `UNION_OUTSIDER_W`, `UNION_OUTSIDER_CAP`, `REMEDY_DAYS`, `REMEDY_MAX_SHARE`, `REMEDY_MAX_CH`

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
- ใช้ AI failover ตามหัวข้อ AI Configuration ด้านบน; `GROQ_API_KEY` เป็นตัวหลักและ API สำรองใช้ `OPENROUTER_API_KEY` / `GEMINI_API_KEY`


### ตรวจสอบหลัง Deploy v2.5.1

1. ใช้ไฟล์ Source Code ทั้งชุดจาก ZIP รุ่นนี้ แล้ว Deploy Latest Commit บนโฮสต์
2. ตรวจ Log ว่า Groq ใช้ `openai/gpt-oss-120b` และไม่มีการอ้าง `llama-3.3-70b-versatile`
3. ตรวจว่ารอบที่ยอมรับเหตุการณ์แสดงทั้งเหตุการณ์ต้นทาง สรุปภาพรวม และบทวิเคราะห์ AI แยกตามสกุลเงิน
4. ตรวจว่าข้อความจาก Webhook ในห้องที่ติดตามถูกบันทึกเป็นแหล่งข้อมูล (ให้บอทมีสิทธิ์ View Channel และ Read Message History)
5. เปิด Auto รวมด้วย `/auto global enabled:true` และตั้งค่า route ตามต้องการ; กระดานทุกหมวดจะซิงก์ทันทีเมื่อข้อมูลต้นทางเปลี่ยน ไม่จำกัดแค่ `rates`/`market` และมีตัวตรวจ fingerprint วันละ 4 เวลา (00:30, 06:30, 12:30, 18:30 เวลาไทย) เป็น fallback สำหรับ D1 ที่ถูกแก้จากภายนอก ส่วน delivery แบบ `alert` จะส่งเมื่อข้อมูลต่างจากครั้งก่อน
6. ตรวจ log ว่าไม่มี `tickVolatility` หรือ forecast tick ที่ยังรอใช้งาน และตรวจ `/analyze` ว่าแสดงจำนวนคิว/ชุดที่เหลือ

v2.8.9 เพิ่ม `OPENROUTER_API_KEY` และ `GEMINI_API_KEY` สำหรับ AI สำรอง; `GROQ_API_KEY` ยังเป็น AI หลักและคง Cloudflare D1 ชุดเดิม


## v2.9.2: ตารางตรวจ D1 แบบประหยัด
- Auto/Role/Price Alert/config fallback และการสแกนกระดานจากข้อมูลภายนอกทำงาน 4 รอบ/วัน: 00:30, 06:30, 12:30, 18:30 น. เวลา `Asia/Bangkok`
- ไม่สแกนกระดาน Auto ทั้งหมดตอนเริ่มโปรเซสหรือหลัง Deploy
- Event hook ภายในบอตและคำสั่ง `/auto run` ยังคงทำงานทันที; ตาราง 4 เวลาใช้สำหรับตรวจจับการเปลี่ยนแปลงที่เกิดจากโปรเซส/เครื่องมือภายนอก
- รัน `npm run test:d1` เพื่อตรวจนโยบายเวลาและการลด polling


## RP-BANK 5.0.13 — Currency registration concurrency migration

ก่อน Deploy ให้สำรอง D1 ก่อนหนึ่งครั้ง เนื่องจากรุ่นนี้ตรวจและปรับ legacy constraint ของ `currencies.owner_id` โดยคงแถวข้อมูลเดิมทั้งหมด และย้ายข้อจำกัดเป็น partial unique index เฉพาะสกุลเงิน RP

หลัง Restart ให้ตรวจ Log ว่า:
- `ux_contract_pending_owner` ถูกสร้างสำเร็จ เพื่อป้องกันคำขอเปิดสกุลเงินซ้อนกันของเจ้าของคนเดียว
- `ux_currencies_owner_rp` ถูกสร้างสำเร็จ เพื่อคุมหนึ่งสกุลเงินประเทศต่อเจ้าของ
- หากพบ `FOREIGN KEY` อ้างอิง `currencies` ระบบจะไม่ rebuild แบบเสี่ยงและจะระงับการเปิดรับคำสั่งจนกว่าจะตรวจ schema ให้ปลอดภัย
- ถอด index เดิมบน `currencies.owner_id` ได้เฉพาะเมื่อเป็น explicit index หรือ migration ลบ table/column constraint ได้โดยไม่มี foreign-key reference

ทดสอบหลัง Deploy: ส่งคำขอเปิดสกุลเงินหนึ่งรายการ แล้วลองส่งคำขอที่สองจากบัญชีเดียวกันก่อนยอมรับรายการแรก ระบบควรปฏิเสธคำขอที่สองและยังคงมี contract pending เพียงรายการเดียว; จากนั้นยอมรับคำขอแรกและตรวจว่ามี currency, rate_history และข้อมูล union (ถ้าเป็นสหภาพ) อย่างละชุดเดียว


## RP-BANK 5.0.14 — Distributed currency registration lock

- สำรอง Cloudflare D1 ก่อน Deploy ตามปกติ
- อัปโหลดไฟล์รุ่น 5.0.14 ทั้งชุด แล้วติดตั้ง Dependencies และ Restart bot
- ตรวจ log ว่า `[schema] D1 schema, migrations, currency guards และตารางสำคัญพร้อมใช้งาน` และตรวจว่าตาราง `currency_action_locks` ถูกสร้างแล้ว
- เมื่อกดยอมรับสัญญา การยืนยันสกุลเงินจะผ่าน D1 lock กลางทีละรายการ หากมีการยืนยันอีกคำขออยู่ ระบบจะแจ้งให้กดใหม่ภายหลังแทนการทำรายการซ้อน
- ลองส่ง `/createcurrency` หรือ `/union create` ด้วยคำขอเดิมซ้ำ: ระบบควรนำสัญญาเดิมกลับมาใช้ ไม่สร้าง contract ใหม่
- ตรวจ D1 ด้วยคำสั่ง `SELECT lock_key, locked_at FROM currency_action_locks;` ควรว่างหลังจบงาน; หากบอทหยุดกลางคัน lock จะหมดอายุและถูกล้างเมื่อมีการเริ่ม/ดำเนินการครั้งถัดไป
- หากพบ `SQLITE_CONSTRAINT_UNIQUE` อีก ให้เก็บบรรทัด `[contract:<trace>]` เต็มบรรทัดจาก log ด้วย เพราะข้อความ error ของ SQLite จะระบุชื่อ index/คอลัมน์ที่ชนได้ ส่วนรหัส trace เพียงอย่างเดียวไม่พอระบุสาเหตุ


หลังติดตั้ง dependencies สามารถตรวจชุดทดสอบของโปรเจกต์ได้ด้วย `npm test` ไฟล์ทดสอบอยู่ในโฟลเดอร์ `test/` และไม่จำเป็นต่อการเริ่มบอท


## KLIPY GIF / Sticker Provider (Ani)

ดู `ANI-MEDIA.md` สำหรับวิธีสร้าง App Key และการตั้งค่า Render การเรียก API จากเซิร์ฟเวอร์บอตต้องได้รับการอนุมัติจาก KLIPY ก่อน ตั้ง `KLIPY_SERVER_SIDE_APPROVED=true` หลังได้รับอนุมัติเป็นลายลักษณ์อักษรเท่านั้น

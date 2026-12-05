# RP-BANK 5.0.5 — Reliability, D1 safety, and registration recovery

วันที่จัดชุดแก้ไข: 5 ธันวาคม 2026

## ฐานข้อมูล Cloudflare D1

- เพิ่ม `qBatch()` เพื่อส่งหลาย SQL statements ผ่าน D1 batch API ใน HTTP request เดียว ลดรอบการเชื่อมต่อระหว่างติดตั้ง schema และงานที่ต้องทำต่อเนื่อง
- เพิ่ม timeout และแยกข้อผิดพลาดของ D1 เป็น network, timeout, authentication, rate-limit, HTTP และ SQL error พร้อม trace/log ที่ไม่พิมพ์ค่า parameter
- retry อัตโนมัติเฉพาะคำสั่งอ่านที่จำแนกได้อย่างปลอดภัย; ไม่ retry คำสั่งเขียนหรือ batch เมื่อผลลัพธ์อาจ commit ไปแล้วแต่การตอบกลับขาดหาย
- จำกัดตัวจำแนก read-only ให้ปฏิเสธ `WITH`, PRAGMA ที่ไม่อยู่ใน allowlist และ SQL หลายคำสั่งในข้อความเดียว

## Schema และ migration

- เปลี่ยน migration จากการกลบ error เป็นตรวจคอลัมน์ที่มีอยู่จริง เพิ่มเฉพาะคอลัมน์ที่ขาด และตรวจซ้ำหลังทำเสร็จ
- ยก `currencies.initial_rate` และ `contracts.created_at` เป็นเงื่อนไขสำคัญก่อนเปิดรับคำสั่ง
- ตรวจตาราง/คอลัมน์สำคัญและ trigger ป้องกันรหัสซ้ำก่อนตั้งสถานะฐานข้อมูลพร้อมใช้งาน
- หาก schema ยังไม่พร้อม ระบบจะ fail closed: ไม่เปิดคำสั่งและงานอัตโนมัติ และ `/ready` จะตอบสถานะ 503
- ปรับ migration `currency_recheck.payload` ให้ไม่กลบข้อผิดพลาดที่ไม่ใช่กรณีเพิ่มคอลัมน์พร้อมกัน

## การสร้างสกุลเงินและสหภาพ

- ลดการตรวจรหัสซ้ำและคำขอค้างของ `/union create` เหลือจุดตรวจกลางใน `sendContract()`
- ทำ preflight การจองรหัสและล้างคำขอหมดอายุใน D1 batch เดียว
- เมื่อการเขียนสกุลเงินเกิด timeout/เครือข่ายขาด ให้ตรวจสถานะจริงก่อนสรุปผล และไม่ส่งคำสั่งเขียนซ้ำโดยอัตโนมัติ
- เมื่อทะเบียนสกุลเงินถูกบันทึกแล้ว แต่การเตรียมประวัติ/ตารางสหภาพสะดุด ให้กดรับสัญญาซ้ำเพื่อทำขั้นตอนที่เหลือต่อได้โดยไม่สร้างรายการซ้ำ
- ใช้ conditional `UPDATE ... WHERE status='pending' RETURNING` ป้องกันการกดยอมรับสัญญาซ้ำหรือแข่งขันกันหลาย instance
- ปรับข้อความผิดพลาดให้บอกประเภทปัญหา พร้อมรหัสตรวจสอบสำหรับผู้ดูแล

## การตอบสนองและงานเบื้องหลัง

- Slash command จะ defer ก่อนอ่าน policy หรือเรียก D1; บันทึกเวลา acknowledge, policy และเวลาจบคำสั่ง
- ป้องกัน scheduler job ชนิดเดียวกันทำงานซ้อน และจับ sync/async errors ให้เห็นใน log
- ป้องกัน `flush()` ซ้อนกัน, ทำ event insert ให้ idempotent ตาม Discord `msg_id` และนำบัฟเฟอร์กลับเข้าคิวเมื่อเกิดข้อผิดพลาด
- ลดการหน่วงคงที่ระหว่างส่งหน้าสัญญา โดยปล่อยให้ discord.js จัดการ rate limit
- เพิ่ม endpoint `/ready` สำหรับตรวจว่า Discord และ D1 พร้อมใช้งาน

## เวอร์ชันและติดตั้ง

- อัปเดต `package.json` และ `package-lock.json` เป็น `5.0.5`
- เปลี่ยน URL แพ็กเกจใน lockfile ไปยัง `registry.npmjs.org` และเพิ่ม `.gitignore` สำหรับ secrets, dependencies และ log files
- เพิ่มชุดทดสอบสำหรับ D1 safety, schema startup และ D1 HTTP wrapper

> การอัปเดตนี้ไม่ลบตารางหรือข้อมูลสกุลเงินเดิม แต่มี migration เพิ่ม/สร้างดัชนีและ trigger ควรสำรอง Cloudflare D1 ก่อน deploy ทุกครั้ง

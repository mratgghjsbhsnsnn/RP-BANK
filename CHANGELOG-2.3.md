# RP BANK 2.3 — ระบบทองคำ · สกุลเงินรวม · เครื่องมือแอดมิน

ไม่ต้องรัน SQL เอง: บอทสร้างตารางใหม่ให้อัตโนมัติตอนเริ่มทำงาน (`schema.js`) ไม่กระทบตารางเดิม

## ไฟล์
- `lib.js` ตัวช่วยกลาง (ย้ายออกจาก index.js ไม่เปลี่ยนพฤติกรรม) · `gold.js` · `union.js` · `admin.js` · `schema.js`

## ตัวแปรสภาพแวดล้อมใหม่ (ไม่บังคับ)
- `GOLD_API_URL` (ค่าเริ่มต้น https://api.gold-api.com/price/XAU), `GOLD_API_KEY`
- `UNION_MAX` (สกุลเงินรวมต่อคน, 3), `UNION_MEMBER_MAX` (สมาชิกต่อสหภาพ, 30)

## คำสั่งใหม่
ทองคำ: /gold price|market|history · /goldadmin refresh|setpremium|reset|toggle|status
สกุลเงินรวม: /union create|info|list|settings|leave|propose|votes|cohesion · /union member add|edit|remove|list
จัดการ: /editcurrency (ชื่อ รหัส ประเทศ) · /editlog · /transfer · /alert add|list|remove
แอดมินทดสอบ: /test start|status|reset|end · /resetrate · /audit deleterun

## แก้ไขรอบ 2
- สกุลเงินรวม: สมาชิก = ผู้ที่ผู้สร้างเพิ่ม Discord ID ไว้ในระบบ น้ำหนักเท่ากันไม่ว่าลงทะเบียนก่อนหรือหลังกดปฏิกิริยา
  บุคคลภายนอกมีน้ำหนักต่ำมาก (`UNION_OUTSIDER_W` = 0.1, เพดานรวมต่อข้อความ `UNION_OUTSIDER_CAP` = 0.5) เพิ่มได้สูงสุด 0.3 เมื่อสมาชิกรับรอง และไม่นับในการโหวตมติ
- `chatfilter.js`: คัดกรองคุยเล่น/นอกบทบาทก่อนสกัดประเด็น (กฎ + AI, ไม่แน่ใจ = คุยเล่น)
- ลดการผสมข้อมูลเก่า: ประเด็นต้องอ้างข้อความใหม่ที่ผ่านการคัดกรอง · ไม่ตีความปฏิกิริยาต่อประกาศเก่าซ้ำ ·
  สรุปโลกเดิมเหลือ 500 ตัวอักษรเป็นพื้นหลังเท่านั้น · ประเด็นค้างส่งเฉพาะหัวข้อ · สกุลเงินรวมไม่ใช้แนวโน้ม 7 วัน และใช้มติ/การถอนตัวครั้งเดียว

## รอบ 3
- `/resetall confirm_text:"RESET ALL"` รีเซ็ตทั้งระบบเป็นสถานะเริ่มต้นจริง (ค่าเงิน ประวัติอัตรา ข้อความ ปฏิกิริยา การวิเคราะห์ ราคาทองท้องถิ่น) ตัวเลือก keep_chat

## รอบ 4: เลือกหลายสกุลเงิน / ทุกสกุลเงิน
- `targets.js` ตัวเลือกสกุลเงินกลาง: `THB,JPY` · `ALL` · `RP` `UNION` `REAL` `MINE` · `ALL -THB` (ยกเว้น) พร้อมแนะนำรหัสอัตโนมัติขณะพิมพ์
- `multi.js` รองรับหลายสกุล: `/rate` (สรุปทั้งตลาด เรียง/จำกัดจำนวนได้) · `/events` (กรองสกุลเงิน/สถานะ) · `/event trigger` · `/setrate` (ปรับเป็นร้อยละได้ + เหตุผล) · `/mycurrency` (ALL)
- ปรับให้หลายสกุล: `/gold price` · `/goldadmin setpremium|reset` · `/resetrate`
- คำสั่งที่กระทบหลายสกุลมาก (เกิน 5 สกุล) ต้องระบุ `confirm: true`

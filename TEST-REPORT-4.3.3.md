# รายงานการตรวจสอบ RP-BANK Bot 4.3.3

วันที่ตรวจ: 29 พฤศจิกายน 2569

## ขอบเขตที่ตรวจในรุ่นนี้

- ตรวจไวยากรณ์ไฟล์ JavaScript และ MJS ทุกไฟล์
- ตรวจนโยบายสิทธิ์เริ่มต้นของคำสั่งหลักจาก `command-visibility.js`
- ตรวจการตั้งค่า owner-only สำหรับ `/serveradmin` ทั้งตอนลงทะเบียนชุดคำสั่งหลักและตอนลงทะเบียนคำสั่งเดี่ยวในเซิร์ฟเวอร์อื่น
- ตรวจว่า `/aimodels` และคำสั่งแอดมินถูกเพิ่มในนโยบายเดียวกับ runtime authorization
- ตรวจว่า `/help` แสดงเฉพาะหมวดทั่วไป และ `/helpadmin` เป็นคำสั่งแอดมิน
- ตรวจการแปลชื่อคำสั่งใหม่และความยาวชื่อภาษาไทย
- ตรวจ regression tests ของทะเบียนเซิร์ฟเวอร์และ Interaction acknowledgement

## ผลการตรวจ

- Syntax Check: ผ่านไฟล์ JavaScript 36 ไฟล์ และ MJS tests 16 ไฟล์
- `t13-server-control`: ผ่าน 19 ข้อ
- `t14-interaction-ack`: ผ่าน 8 ข้อ
- `t15-command-visibility`: ผ่าน 7 ข้อ
- `t12-command-locales`: ผ่าน 11 ข้อ
- รวมผลทดสอบที่รันในรอบนี้: ผ่าน 45 ข้อ ไม่มี FAIL

## สิ่งที่แก้

- รวมรายชื่อคำสั่งผู้ดูแลไว้ใน `command-visibility.js` และใช้รายชื่อเดียวกันสำหรับ default command permissions กับ runtime administrator check
- กำหนดคำสั่งผู้ดูแลระบบให้ต้องมี Discord Administrator เป็นค่าเริ่มต้น
- กำหนด `/serveradmin` เป็น default permission `0` และคงการตรวจ Discord ID ผู้สร้างบอทที่ handler
- เพิ่ม `/helpadmin` สำหรับคู่มือแอดมิน และซ่อนข้อมูลคำสั่งแอดมินออกจาก `/help` ปกติ
- เพิ่มคู่มือ `COMMAND-PERMISSIONS.md` สำหรับตั้ง Role/Member ใน Discord Integrations

## ข้อจำกัดที่ยังต้องทราบ

1. Discord ไม่ให้ Bot Token แก้ไข Application Command Permissions แบบ Role/User; ต้องใช้ Server Settings → Integrations โดยผู้ดูแลที่มีสิทธิ์ตามที่ Discord กำหนด
2. Discord กำหนดสิทธิ์ในระดับคำสั่งหลัก ไม่ใช่ระดับ Subcommand ดังนั้นคำสั่งที่มีทั้งงานสาธารณะและงานแอดมิน เช่น `/audit`, `/economy`, `/attack`, `/worldbank`, `/reanalyze`, `/dispute`, `/region` และ `/transfer` ยังแสดงคำสั่งหลัก แต่ branch ที่สงวนสิทธิ์ยังถูกตรวจในโค้ด
3. Discord อนุญาตให้สมาชิกที่มี Administrator เห็นคำสั่งทั้งหมดได้ แม้ค่าเริ่มต้นจะเป็น `0`; `/serveradmin` จึงยังตรวจ Discord ID ผู้สร้างบอทที่ฝั่ง handler เพื่อปฏิเสธผู้ดูแลเซิร์ฟเวอร์คนอื่น
4. การทดสอบรอบนี้เป็น Offline Tests ไม่ใช่การยืนยัน UI จริงของ Discord ในเซิร์ฟเวอร์ผู้ใช้ หลัง Deploy ต้องตรวจหน้า Integrations และทดสอบด้วยบัญชีสมาชิก/บัญชีที่ได้รับ Role จริง

## หมายเหตุ

การตั้งค่า Role ใน Discord เป็นรายการ Role ที่อนุญาตเป็นรายคำสั่ง ไม่ได้ตีความว่า Role ที่อยู่สูงกว่าจะได้รับสิทธิ์อัตโนมัติ ต้องเพิ่ม Role ทุกระดับที่ต้องการให้ใช้คำสั่งนั้น ดูวิธีทำใน `COMMAND-PERMISSIONS.md`

# RP-BANK Discord Bot v2.4.5 — Multi-Server Fix

## แก้ไข
- ยกเลิกการบังคับใช้ `GUILD_ID` เดียว และยกเลิกการสั่งให้บอทออกจาก Server อื่น
- ลงทะเบียน Slash Commands แยกตามทุก Server ที่บอทอยู่ พร้อมบันทึก hash แยกตาม Guild
- เปิดรับข้อความและ Interaction จากทุก Server ที่ติดตั้งบอท
- แยก Channel Routes, Auto Posts, Currency Roles และ Role Grants ตาม `guild_id` เพื่อไม่ให้การตั้งค่าของ Server หนึ่งทับอีก Server
- ย้ายค่าตั้งค่าเดิมจากตารางแบบ Server เดียวไปยังตารางใหม่ โดยตรวจ Guild จาก Channel ID/Role ID จริงและเก็บตารางเดิมไว้
- กระจายรายงานรอบวิเคราะห์ไปยังเส้นทางที่ตั้งค่าในแต่ละ Server โดยป้องกันการส่งข้าม Server
- เมื่อบอทเข้า Server ใหม่ จะลงทะเบียนคำสั่งและตรวจจับช่องให้อัตโนมัติ

## สิ่งที่ต้องตั้งใน Discord/Render
- ลบ `GUILD_ID` จาก Environment ได้ ไม่จำเป็นต่อรุ่นนี้
- สร้าง invite URL ด้วย OAuth2 Scopes `bot` และ `applications.commands`
- เปิด Public Bot หากต้องการให้ Server อื่นเชิญได้
- เปิด Message Content Intent หากต้องการให้ระบบอ่านข้อความ RP ที่เลือกเป็นแหล่งวิเคราะห์
- ข้อมูลเศรษฐกิจยังใช้ Cloudflare D1 ชุดเดิมร่วมกันทุก Server

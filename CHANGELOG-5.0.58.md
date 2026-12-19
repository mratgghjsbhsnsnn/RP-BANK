# RP-BANK 5.0.58

- Ticket: ใช้ตารางใหม่ ticket_rooms (ตาราง support_tickets เดิมบังคับ subject NOT NULL ทำให้บันทึกไม่ได้และไม่สร้างห้อง)
- แบบฟอร์มคลัง: ตอบรับ Discord ก่อนประมวลผล แก้ DiscordAPIError 10062
- /union member remove: ใช้รหัสสกุลเงิน (หรือชื่อประเทศ) เฉพาะประธานสหภาพ
- ใหม่: /mineral price | history | analyze | create | edit | delete | set | update | settings (ตลาดปรับวันละครั้ง มีประวัติและกราฟ)

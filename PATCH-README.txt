RP-BANK 5.0.54 - AI Agent Provider Choice Label Fix

เหตุผล:
เมนู /agent setup แสดง "ตัวเลือกอื่น" แทนชื่อผู้ให้บริการ เพราะระบบ localization ใช้ fallback สำหรับ choice ที่เป็นภาษาอังกฤษ

ไฟล์ที่ต้องอัปเดตบน GitHub:
1) command-locales.js (จำเป็น) - วางทับไฟล์เดิมที่ root ของโปรเจกต์

ไฟล์ทดสอบเพิ่มเติม (ไม่จำเป็นต่อ runtime):
2) test/test-union-cooperation.js - วางทับไฟล์เดิมในโฟลเดอร์ test

การแก้ไข:
- เพิ่มชื่อ localization ที่ระบุชัดเจนสำหรับ openrouter, google, groq
- แสดงชื่อแบรนด์จริง OpenRouter, Google AI Studio และ Groq ในเมนูภาษาไทยและอังกฤษ
- ไม่เปลี่ยนค่า value ภายในที่ handler ใช้ (openrouter/google/groq)

ทดสอบ:
node --check command-locales.js
node --test test/test-union-cooperation.js
ผล: 18/18 ผ่าน

# RP-BANK Bot 4.3.3

## ซ่อนคำสั่งตามสิทธิ์ Discord

- เพิ่ม `command-visibility.js` เป็นแหล่งกำหนดสิทธิ์คำสั่งหลักจุดเดียว ลดปัญหาคำสั่งที่ตรวจสิทธิ์ตอนใช้งานแต่ไม่ได้ตั้งค่าการมองเห็นไว้ใน Discord
- กำหนด `default_member_permissions` เป็น Administrator ให้คำสั่งที่เป็นเครื่องมือผู้ดูแลระบบทั้งหมด รวม `/aimodels` ที่ก่อนหน้านี้พึ่งการตรวจสิทธิ์ใน handler เท่านั้น
- กำหนด `/serveradmin` เป็นสิทธิ์เริ่มต้น `0` ทั้งในเซิร์ฟเวอร์หลักและตอนลงทะเบียนคำสั่งเดี่ยวในเซิร์ฟเวอร์อื่น เพื่อซ่อนคำสั่งจากสมาชิกทั่วไป เว้นแต่สมาชิกที่ได้รับอนุญาตผ่าน Discord Integrations (ผู้มี Administrator ยังมองเห็นตามข้อกำหนด Discord แต่ handler ปฏิเสธผู้ที่ไม่ใช่ผู้สร้างบอท); handler ยังคงตรวจ Discord ID ผู้สร้างบอททุกครั้ง
- เพิ่ม `/helpadmin` สำหรับคู่มือผู้ดูแล และซ่อนหมวดคำสั่งแอดมินจาก `/help` ของสมาชิกทั่วไป
- คงคำสั่งหลักที่มีทั้ง subcommand สาธารณะและแอดมินไว้ เช่น `/audit`, `/economy`, `/attack`, `/worldbank`, `/reanalyze`, `/dispute`, `/region`, `/transfer` เพราะ Discord กำหนดสิทธิ์ระดับคำสั่งหลัก ไม่ใช่ราย subcommand; ส่วนงานที่จำกัดสิทธิ์ยังตรวจ Administrator ในโค้ดเหมือนเดิม
- เพิ่ม `COMMAND-PERMISSIONS.md` อธิบายการอนุญาต Role/Member ผ่าน Server Settings → Integrations และข้อจำกัดของ Discord
- เพิ่มการแปลชื่อ `/helpadmin` เป็นภาษาไทย
- เพิ่ม `test/t15-command-visibility.mjs` สำหรับตรวจ default permissions, owner-only command, คำสั่งสาธารณะ และคู่มือแอดมิน

## วิธีตั้งค่าบทบาท

Discord ไม่อนุญาตให้บอทแก้ Application Command Permissions ด้วย Bot Token ดังนั้นการอนุญาต Role เฉพาะเซิร์ฟเวอร์ต้องทำใน **Server Settings → Integrations → Bots and Apps → RP-BANK → Manage** โดยเพิ่ม Role ให้คำสั่งที่ต้องการ ผู้ที่ไม่มีสิทธิ์จะไม่เห็นคำสั่งใน Command Picker ตาม UI ของ Discord ดูขั้นตอนเต็มใน `COMMAND-PERMISSIONS.md`

## ความเข้ากันได้

- ไม่เปลี่ยน schema หรือข้อมูล Cloudflare D1
- ไม่เปลี่ยนสูตรค่าเงิน AI หรือกติกาเศรษฐกิจ
- ไม่เปลี่ยนชื่อ handler ภายในของคำสั่งเดิม; เพิ่มเฉพาะ `/helpadmin`

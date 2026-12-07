# อานี: อีโมจิ สติกเกอร์ และ GIF จริงจาก KLIPY

เรียกอานีด้วยการ `@mention` บอตในห้องข้อความ แล้วพิมพ์คำถามต่อท้าย อานีตอบเป็นข้อความปกติ รองรับ Markdown และส่งสื่อแยกจากคำตอบเมื่อเข้ากับบริบท

บุคลิก: ตัวแม่สายฟาด ปากแซ่บ มั่นหน้า จิกกัดเก่ง ประชดเป็น และมีไหวพริบ รักษาคาแรกเตอร์ให้สม่ำเสมอทุกคำตอบ หากผู้ใช้แท็กอานีแล้วเปิดมาด้วยคำด่าหรือยั่วยุ ให้สวนกลับทันทีด้วยคำหยาบแรงเชิงมุก 1–3 ประโยคที่คิดใหม่ตามบริบท โดยโฟกัสคำพูด/พฤติกรรม ไม่โจมตีครอบครัวจริง อัตลักษณ์ หรือปมส่วนตัว หากผู้ใช้จริงจังหรือขอให้หยุด ให้ลดระดับและช่วยเหลืออย่างเหมาะสม

## สื่อที่รองรับ

- อีโมจิมาตรฐาน Unicode ใช้ในข้อความได้โดยตรง
- อีโมจิเฉพาะของเซิร์ฟเวอร์ อ่านจากเซิร์ฟเวอร์ที่เรียกอานีและส่งด้วยรูปแบบ Discord custom emoji
- สติกเกอร์ Discord ของเซิร์ฟเวอร์ เลือกเฉพาะสติกเกอร์ที่อยู่ในเซิร์ฟเวอร์เดียวกัน
- GIF และสติกเกอร์เคลื่อนไหวจาก **KLIPY** ค้นจากคลังจริงตามคำค้นและสถานการณ์ ไม่ใช่ไฟล์ภาพซ้ำที่แค่เปลี่ยนสี/ชื่อ

## การส่งและการแสดงที่มา

- อานีตัดสินใจก่อนว่าควรส่งสื่อหรือไม่: บทสนทนาเล่น ๆ/แซวกันอาจสุ่มส่งเป็นบางครั้ง (เป้าหมายราว 1 ใน 4 ข้อความ ไม่ใช่ทุกข้อความ); เรื่องจริงจัง การเงิน ธุรกรรม งานวิชาการ และเรื่องละเอียดอ่อนให้งดสื่อ
- เมื่อเลือกส่ง จะสุ่มสลับ GIF, สติกเกอร์เคลื่อนไหวจาก KLIPY หรือสติกเกอร์ Discord ของเซิร์ฟเวอร์ โดยต้องสัมพันธ์กับมุก/อารมณ์และหลีกเลี่ยงรายการที่เพิ่งส่งไป
- ส่ง URL สื่อจากผล API ไปยัง Discord โดยตรง ไม่ดาวน์โหลดสื่อมาเก็บ ไม่ proxy และไม่ดัดแปลง URL
- Embed ที่แสดงสื่อจะมีข้อความระบุ `Powered by KLIPY`
- เมื่อส่งสำเร็จ จะเรียก Share endpoint เพื่อบันทึกการแชร์ โดยใช้ customer ID ที่ hash แล้ว ไม่ส่ง Discord User ID ดิบ
- ตั้งค่า content filter เริ่มต้นเป็น `high` และ locale เป็นประเทศไทย
- หาก KLIPY ยังไม่เปิดใช้งาน อานีจะไม่ย้อนกลับไปใช้ชุด GIF เก่าที่ซ้ำกัน แต่ยังใช้ custom emoji และสติกเกอร์ของเซิร์ฟเวอร์ได้ตามปกติ

## เปิดใช้ KLIPY บน Render

1. สมัคร/เข้าสู่ระบบที่ [KLIPY Partner Panel](https://partner.klipy.com/) แล้วสร้าง platform และ App Key
2. **ก่อนเปิดใช้ในบอต Discord ต้องติดต่อ `developers@klipy.com` เพื่อขออนุมัติการเรียก API จากฝั่งเซิร์ฟเวอร์** เนื่องจากเอกสาร KLIPY กำหนดให้การติดตั้งแบบ server-side, proxy หรือ custom integration ต้องได้รับคำแนะนำ/อนุมัติล่วงหน้า
3. เมื่อได้รับอนุมัติเป็นลายลักษณ์อักษรแล้ว ให้เพิ่ม Environment Variables ใน Render:
   - `KLIPY_APP_KEY` — App Key จาก Partner Panel
   - `KLIPY_SERVER_SIDE_APPROVED` — ตั้งเป็น `true` เฉพาะหลังได้รับอนุมัติจาก KLIPY แล้วเท่านั้น
   - `KLIPY_CONTENT_FILTER` — ไม่บังคับ; ค่าเริ่มต้น `high` (เลือกได้ `off`, `low`, `medium`, `high` ตามที่ KLIPY รองรับ)
4. Deploy ใหม่ แล้วทดสอบด้วยการแท็กอานี เช่น `@อานี ส่ง GIF แมวทำหน้าตกใจหน่อย`
5. App Key โหมด Testing จำกัด 100 API requests ต่อชั่วโมงตามเอกสารผู้ให้บริการ; ก่อนใช้งานจริงให้ยื่นขอ Production access ใน Partner Panel

**สำคัญ:** อย่าตั้ง `KLIPY_SERVER_SIDE_APPROVED=true` จนกว่าจะได้รับอนุมัติจากผู้ให้บริการจริง และอย่าโพสต์ App Key ใน Discord, GitHub หรือไฟล์ ZIP

### ข้อความสำหรับขออนุมัติจาก KLIPY

ส่งอีเมลไปที่ `developers@klipy.com` โดยระบุว่าเป็น Discord bot integration และขอให้ยืนยันข้อกำหนดการใช้งานแบบ server-side ก่อนเปิดจริง:

- Product: RP-BANK Discord bot — Ani conversational assistant
- Use case: Search and post KLIPY GIFs / animated stickers in Discord channels in response to relevant conversation context or user requests
- Architecture: server-side API search from the bot host, direct use of returned media URLs in Discord embeds, no downloading, proxying, or local media cache
- Analytics: call the KLIPY share endpoint after the bot successfully posts a result; use a hashed customer ID
- Safety: set the content filter to `high` and use Thai locale
- Ask KLIPY to confirm whether the `Powered by KLIPY` embed attribution is sufficient for a Discord bot and how to satisfy any search-placeholder requirements where users invoke media through `@mention` rather than a dedicated search box

## หมายเหตุเรื่องผู้ให้บริการ

ชื่อที่มักนึกถึงคือ Tenor แต่ Google แจ้งว่า Tenor API ไม่รับ API client รายใหม่ตั้งแต่มกราคม 2026 ดังนั้นรุ่นนี้เตรียม adapter สำหรับ KLIPY ซึ่งมี API สำหรับ GIF/สติกเกอร์และมีการใช้งานบน Discord อยู่แล้ว

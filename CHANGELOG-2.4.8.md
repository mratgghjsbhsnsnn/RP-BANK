# RP-BANK Discord Bot v2.4.8 — GPT-OSS 120B

## AI model update
- เปลี่ยนโมเดล AI จาก `llama-3.3-70b-versatile` เป็น `openai/gpt-oss-120b` ผ่าน Groq API
- คง endpoint และ Environment Secret เดิม (`GROQ_API_KEY`) ไม่ต้องเปลี่ยนผู้ให้บริการ
- เปลี่ยนพารามิเตอร์จำกัดผลลัพธ์เป็น `max_completion_tokens` ตาม API รุ่นปัจจุบัน
- อัปเดตเอกสาร README และ DEPLOY ให้ตรงกับโมเดลใหม่

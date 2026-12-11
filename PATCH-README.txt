RP-BANK 5.0.57 patch (รวมการแก้ของ 5.0.55 และ 5.0.56) — วางทับไฟล์ตามโครงสร้างโฟลเดอร์เดิม แล้ว deploy ใหม่

5.0.57: อานีคุยเล่นได้ ไม่โยงเศรษฐกิจ ไม่แนะนำเอง รู้สกุลเงินของผู้ถามจากเจ้าของ/ผู้แทน/ยศ และคลังความรู้เพิ่ม
โฟลเดอร์ knowledge/ มีไฟล์ใหม่หลายไฟล์ + manifest.json ต้องวางตามโฟลเดอร์ด้วย
Environment ใหม่ (ไม่บังคับ): AI_HTTP_TIMEOUT_MS, COMMAND_HARD_TIMEOUT_MS, REP_OWNER_MAX
ทดสอบ: node --test test-agent-core.js test-ani-upgrade.js

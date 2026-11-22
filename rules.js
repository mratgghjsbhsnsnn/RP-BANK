// กติกากลางของระบบ (v3.2.0): ตัวเลขชุดเดียวที่โมดูลวิเคราะห์ เหตุการณ์ และตรวจย้อนหลังใช้ร่วมกัน
// แก้ตัวเลขที่นี่ที่เดียว สัญญาและคู่มือจะเปลี่ยนตามอัตโนมัติ จึงไม่มีข้อความสัญญาที่ขัดกับกติกาจริง
export const RULES = Object.freeze({
  offerHours: 48,                    // เวลาตอบรับข้อเสนอเหตุการณ์/ความร่วมมือ
  phaseMinutes: 5,                   // ระยะห่างระหว่างเฟสการปรับค่าเงิน
  driftMinutes: 20,                  // รอบความผันผวนระหว่างรอบวิเคราะห์
  regionChangeDays: 14,              // เจ้าของเปลี่ยนภูมิภาคเองได้ทุกกี่วัน
  war: Object.freeze({
    stakes: [1, 2, 3, 5],            // เดิมพันเป็นร้อยละของมูลค่าค่าเงินตนเอง
    rounds: 3,
    dailyStakeCap: 10,               // เดิมพันรวมต่อ 24 ชั่วโมงไม่เกินร้อยละนี้ของค่าเงินตนเอง
    cooldownHours: 4,                // พักระหว่างปฏิบัติการของผู้โจมตี
    targetProtectHours: 6,           // ช่วงคุ้มครองเป้าหมายหลังถูกโจมตี
    targetMax24h: 3,                 // เป้าหมายถูกโจมตีได้กี่ครั้งต่อ 24 ชั่วโมง
    targetCap24h: 8,                 // ผลลดค่าเงินรวมของเป้าหมายต่อ 24 ชั่วโมงไม่เกินร้อยละนี้
    minAgeDays: 3,
    pairDecay: 0.7,                  // โจมตีคู่เดิมซ้ำใน 7 วัน ผลกับเป้าหมายคูณค่านี้ต่อครั้งที่ซ้ำ
    scoutCostPct: 0.3,               // สอดแนมลึก: เสียมูลค่าค่าเงินตนเองร้อยละนี้
    // ผลตามจำนวนยกที่ชนะ: t = ผลต่อเป้าหมาย (เท่าของเดิมพัน) a = ผลต่อผู้โจมตี (เท่าของเดิมพัน)
    outcomes: Object.freeze({
      3: { name: "ชัยชนะเด็ดขาด", t: -1.8, a: 1.0 },
      2: { name: "ชนะสูสี", t: -1.0, a: 0.35 },
      1: { name: "แพ้สูสี", t: -0.25, a: -0.5 },
      0: { name: "พ่ายยับเยิน", t: 0.15, a: -1.0 },
    }),
  }),
  // เศรษฐกิจประเทศ (v2.6.0): ทุกอย่างคำนวณด้วยสูตรในโค้ด ไม่เรียก AI (ไม่กินเครดิต) · 1 วันจริง = 1 ไตรมาสของโลก RP
  economy: Object.freeze({
    tickLabel: "1 วัน = 1 ไตรมาส",
    setupLockHours: 24,              // แก้ข้อมูลประเทศตอนตั้งค่าได้ภายในกี่ชั่วโมงแรก (หลังจากนั้นเปลี่ยนผ่านระบบในเกมเท่านั้น)
    borrowCapPct: 10,                // กู้ครั้งเดียวไม่เกินร้อยละของ GDP
    printCapPct: 3,                  // พิมพ์เงินรวมต่อ 24 ชม. ไม่เกินร้อยละของ GDP
    awbCapPct: 3, awbCooldownDays: 3,// เงินกู้ธนาคารโลก AWB: ครั้งละไม่เกินร้อยละของ GDP และพักกี่วัน
    loanReserveShare: 30,            // ประเทศผู้ให้กู้ให้กู้ได้ไม่เกินร้อยละของทุนสำรองต่อสัญญา
    loanOfferHours: 48,
    minRate: 0, maxRate: 25,         // ช่วงดอกเบี้ยนโยบาย
    taxMin: 5, taxMax: 60, spendMin: 5, spendMax: 80,
  }),
  // การประเมินมูลค่า: เพดานยืดหยุ่น มีการตรวจ AI ซ้ำเฉพาะผลเกิน 4%
  valuation: Object.freeze({
    maxAbsPct: 12,
    highReviewPct: 4,
    eventScale: 36,
    offerEventScale: 4.5,
    offerEventMaxPct: 4,
    maxIssueDirectPct: 5.0,
    directTotalPct: 16.0,
    indirectPerFactorPct: 0.6,
    indirectTotalPct: 1.2,
    singleIssuePct: 3.5,
    ownerOnlyPct: 0.65,
    noProfilePct: 3.5,
    evidenceFallback: 0.25,
    sourceTrust: Object.freeze({ owner: 0.45, rep: 0.72, public: 0.58, reaction: 0.25, system: 1, world: 0.62 }),
  }),
  bubble: Object.freeze({
    monthlyChance: 0.01,             // สุ่มทั่วโลกเดือนละครั้ง โอกาสเริ่มตรวจ 1%
    naturalRiskMin: 86,              // ต้องผ่านทั้งเกณฑ์แนวโน้มและคะแนนความเสี่ยงของ AI
    minAgeDays: 7,
    lookbackDays: 60,
    maxCandidates: 12,
    minConsecutiveGains: 3,
    minSharpGains: 2,
    sharpGainPct: 8,
    largeGainPct: 10,
    minCumulativePct: 22,
    cooldownDays: 90,
    minImpactPct: 3,
    maxImpactPct: 9,
  }),
  // วิเคราะห์ใหม่ทั้งระบบ (v2.6.0): คำสั่งระดับโลก ใช้มาตรฐานการวิเคราะห์ปัจจุบันชุดเดียวกับทั้งประวัติ
  reanalysis: Object.freeze({
    noticeMinutes: 60, urgentMinutes: 5,         // แจ้งล่วงหน้า (ขั้นต่ำ 60 นาที เว้นแต่ผู้ดูแลระบบระบุ urgent)
    noticeSteps: [60, 30, 10, 5, 1],             // ประกาศซ้ำเมื่อเหลือกี่นาที
    roleName: "NoText",
    bucketHours: 3, maxBucketHours: 12,          // ขนาดรอบวิเคราะห์ย้อนหลัง (ชั่วโมง) ค่ายิ่งเล็กยิ่งละเอียดและกินเครดิต AI มาก
    autoResumeMinutes: 20,
    maxEventsPerRound: 60,                       // ข้อความต่อหนึ่งรอบ AI สูงสุด (ช่วงที่คนคุยเยอะแบ่งเป็นหลายรอบ ไม่ให้คำสั่งใหญ่เกินที่ AI รับได้)
    aiWaitMinutes: 15,                           // ทุก AI พักพร้อมกัน: รอตัวที่กลับมาก่อนไม่เกินกี่นาที ก่อนนับเป็นล้มเหลว
    failPause: 2,                                // รอบที่ AI ล้มเหลวติดกันกี่ครั้งจึงหยุดพัก
    quotaPause: 0.9,                             // หยุดพักเมื่อโควตาเขียน D1 วันนี้ถึงสัดส่วนนี้
  }),
  shield: Object.freeze({ chance: 70, hours: 6, cooldownHours: 48, costPct: 0.8, strength: 0.35 }),
  // ตรวจสกุลเงินเดียวย้อนหลัง (/recheck, v2.7.0): มาตรฐานเข้มข้น เดือนละครั้งต่อสกุล ไม่ประกาศ ไม่แจ้งเจ้าของหรือผู้เล่น
  recheck: Object.freeze({
    defaultDays: 90, minDays: 7, maxDays: 365,
    maxRows: 80,                        // ตรวจประวัติได้ละเอียดขึ้น
    minRowAbsPct: 0.05,                 // ไม่ทิ้งรอบเล็กที่อาจมีผลสะสม
    chunk: 20,                          // แบ่งข้อมูลเพื่อลด token ต่อคำขอ
    confirmMinutes: 1440,               // ผู้ดูแลมีเวลา 24 ชั่วโมงในการยืนยันข้อเสนอประจำเดือน
    minMovePct: 0.05,                   // เกณฑ์ตัดการเปลี่ยนแปลงที่เล็กมาก
    maxMovePct: 25,                     // จำกัดแรงกระแทกสุทธิต่อรอบประจำเดือน
    minConfidence: 0.55,                // ความเชื่อมั่นต่ำกว่านี้ไม่ปรับค่าเงิน
    // การปรับอ้างอิงปัจจัยพื้นฐาน ไม่ใช้ initial_rate เป็นราคาขั้นต่ำ
  }),
  // ประเมินการแก้ไขสถานการณ์ (remedy.js, v2.7.0): เข้มขึ้น และจำกัดคะแนนเมื่อไม่มีหลักฐานการลงมือทำ
  remedy: Object.freeze({ days: 7, maxShare: 0.35, maxCh: 8, noEvidenceCap: 0.4 }),
});

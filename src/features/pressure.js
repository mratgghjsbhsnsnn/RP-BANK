// แรงกดดันตกค้าง (Residual Pressure): ผลพวงของเหตุการณ์ที่เกิดขึ้นแล้ว (เช่น รัฐประหาร สงคราม วิกฤต) ที่ยังส่งผลต่อค่าเงินต่อเนื่องในเบื้องหลัง
//
//  หลักการ
//   1) เหตุการณ์ที่เกิดขึ้นแล้วและมีผลพวงยาว จะถูกบันทึกเป็น "แรงกดดัน" มีหน่วยเป็น "รอบ" (ทศนิยมได้) เช่น รัฐประหาร = 10 รอบ
//      หน่วยนี้คือผลพวงส่วนที่เหลือ นอกเหนือจากผลทันทีที่ปรับค่าเงินไปแล้ว (ห้ามนับซ้ำ)
//   2) แรงกดดันไม่ลดลงตามเวลา แต่ลดลงเมื่อประเทศนั้น "ลงมือแก้ไขจริง" ในการโรลเพลย์เท่านั้น
//      ปริมาณที่ลดขึ้นกับคุณภาพของการกระทำ (เกิดขึ้นแล้ว/กำลังทำ/เพียงประกาศ) ประเทศไม่โรลเพลย์ ค่าคงเดิม
//   3) เหตุการณ์ใหม่บวกสะสมได้ (เช่น รัฐประหารอีกครั้ง 9.5 → 19)
//   4) ทุกรอบวิเคราะห์ แรงกดดันที่ค้างอยู่กดค่าเงินเล็กน้อยในเบื้องหลัง (ตามหน่วยที่เหลือ) ไม่ประกาศในช่องและไม่ถูกนับเป็นข่าวใหม่
//      ข้อความเก่าไม่ถูกนำมาวิเคราะห์ซ้ำเป็นเหตุการณ์ใหม่
//   5) การทบทวนแรงกดดันวิกฤตสะสม: เมื่อแรงกดดันถึงเพดานและไม่มีการแก้ไขหลายรอบ ระบบเรียกคณะวิเคราะห์เพื่อประเมินการปรับฐาน
//      กลไกนี้แยกจาก Currency Bubble Burst ที่ตรวจการแข็งค่าต่อเนื่อง และผลต่อรอบต้องอยู่ในเพดานมาตรฐาน
//   6) ข่าวดีของประเทศที่ยังมีแรงกดดันสูงถูกลดน้ำหนัก (ตลาดไม่เชื่อมั่นเต็มที่ระหว่างวิกฤตยังไม่คลี่คลาย)
import { idleDaysFor as restIdleDays, restingNow, frozenCodesNow, isCurrencyFrozen } from "../core/rest.js";
import * as crisis from "./bubble-crisis.js";
import { CRISIS_TAIL } from "./bubble-crisis.js";
import { SlashCommandBuilder, EmbedBuilder, PermissionFlagsBits } from "discord.js";
import { q, sq, E, COL, foot, fmt, sgn, unix, clamp, askGemini, REAL_MULT, sleep } from "../core/lib.js";

const num = (k, d) => (Number(E[k]) > 0 ? Number(E[k]) : d);
export const PCFG = {
  MAX_UNITS: num("PRESSURE_MAX_UNITS", 25),              // หน่วยสูงสุดต่อหนึ่งแรงกดดัน
  MAX_DRAG: num("PRESSURE_MAX_DRAG_PCT", 0.3),           // แรงกดต่อรอบสูงสุดต่อหนึ่งแรงกดดัน (ร้อยละ)
  ROUND_DRAG_CAP: num("PRESSURE_ROUND_CAP_PCT", 0.8),    // แรงกดรวมต่อรอบต่อหนึ่งสกุลเงิน
  BUBBLE_UNITS: num("PRESSURE_BUBBLE_UNITS", 30),        // เพดานฟองสบู่ (หน่วยรวม)
  BUBBLE_IDLE: num("PRESSURE_BUBBLE_IDLE_ROUNDS", 12),   // ต้องไม่มีการแก้ไขติดต่อกันอย่างน้อยกี่รอบ
  REVIEW_COOLDOWN: num("PRESSURE_REVIEW_COOLDOWN", 12),  // ถ้าคณะไม่ให้แตก รออีกกี่รอบจึงทบทวนใหม่
  DAMP_MAX: num("PRESSURE_DAMP_MAX", 0.4),               // ลดน้ำหนักข่าวดีสูงสุด (สัดส่วน)
};
const RELIEF_CAP = { done: 3, in_progress: 1, announced: 0.1, rhetoric: 0.03 };      // เพดานการลดแรงกดดันต่อรอบตามสถานะของการกระทำ
const LINGER_KINDS = new Set(["coup", "war", "sanction", "crisis", "disaster", "finance", "politics", "policy", "trade", "other"]);
const U = x => String(x || "").toUpperCase();
const r2 = x => Math.round(x * 100) / 100;

// ---------- อ่านสถานะ ----------
export async function activeMap() {
  const rs = await q("select * from pressures where status='active' order by id");
  const m = new Map();
  for (const p of rs) { const o = m.get(p.code) || { rows: [], U: 0 }; o.rows.push(p); o.U += p.units; m.set(p.code, o); }
  return m;
}
export async function activeCodesFor(authorIds) {
  const ids = [...new Set((authorIds || []).filter(Boolean))]; if (!ids.length) return new Set();
  const list = ids.map(sq).join(",");
  const a = await q(`select code from currencies where owner_id in (${list})`), b = await q(`select code from representatives where user_id in (${list})`);
  return new Set([...a, ...b].map(r => r.code));
}
// แรงกดต่อรอบของสกุลเงิน (ร้อยละ ติดลบ) จากแรงกดดันที่ค้างอยู่ (ไม่นับที่เพิ่งเกิดในรอบนี้ เพราะผลทันทีถูกคิดไปแล้ว)
export function dragOf(entry, runId) {
  if (!entry) return 0;
  let d = 0;
  for (const p of entry.rows) { if (p.created_run === runId) continue; d += p.drag_pct * (p.units0 > 0 ? clamp(p.units / p.units0, 0, 1.5) : 0); }
  return clamp(d, -PCFG.ROUND_DRAG_CAP, 0);
}

// ---------- ขั้นประเมินแรงกดดัน (สร้าง/ลด) เรียกหลังสกัดประเด็น ----------
const promptPressure = (issues, existing, activeList) => `คุณคือคณะผู้วิเคราะห์ระดับโลกที่ดูแล "แรงกดดันตกค้าง" ของค่าเงินในโลกโรลเพลย์สมมติ ใช้ภาษาไทยทางการ ไม่ใช้อิโมจิ

แรงกดดันตกค้าง = ผลพวงระยะยาวของเหตุการณ์ที่เกิดขึ้นแล้ว (เช่น รัฐประหาร สงคราม คว่ำบาตรที่บังคับใช้ วิกฤตการเงิน ภัยพิบัติใหญ่) ที่ยังกดดันค่าเงินต่อไปหลังจากผลทันทีถูกปรับไปแล้ว วัดเป็น "หน่วย" (ทศนิยมได้) แต่ละหน่วยแทนหนึ่งรอบที่ผลพวงยังคงอยู่ หน่วยจะลดลงเมื่อประเทศนั้นลงมือแก้ไขจริงเท่านั้น ไม่ลดตามเวลา

ประเด็นของรอบนี้ (JSON: i = หมายเลขประเด็น): ${JSON.stringify(issues)}
แรงกดดันที่ค้างอยู่ของประเทศที่เกี่ยวข้อง (JSON): ${JSON.stringify(existing)}
ประเทศที่มีเจ้าของหรือผู้แทนโพสต์ในรอบนี้ (ถือว่ามีการสวมบทบาท): ${activeList.join(", ") || "-"}

งานที่ 1 สร้างแรงกดดันใหม่ ("new") เฉพาะเมื่อ:
- ประเด็นมีสถานะ realization เป็น done หรือ in_progress เท่านั้น (คำพูด/แผนที่ยังไม่ลงมือทำไม่สร้างแรงกดดัน)
- เป็นเหตุการณ์ด้านลบที่มีผลพวงต่อเนื่องจริง และเป็นผลต่อสกุลเงินที่อยู่ใน affected ของประเด็นโดยตรง
- units = จำนวนรอบที่ผลพวงควรคงอยู่ถ้าไม่มีการแก้ไข (0.5 ถึง ${PCFG.MAX_UNITS}) ใช้เกณฑ์: รัฐประหารที่สำเร็จ 8-15 · สงครามกลางเมือง 15-25 · สงคราม/การรุกราน 8-18 · คว่ำบาตรที่บังคับใช้ 6-12 · ผิดนัดชำระหนี้/วิกฤตการเงิน 10-20 · ภัยพิบัติใหญ่ 3-8 · เรื่องอื้อฉาวสถาบันการเงิน 2-5 · เหตุที่เล็กกว่านี้ไม่ต้องสร้าง
- drag_pct = แรงกดต่อค่าเงินต่อหนึ่งรอบ ขณะที่หน่วยยังเต็ม (ค่าติดลบ ระหว่าง -0.02 ถึง -${PCFG.MAX_DRAG}) ผลพวงที่หนักกว่ากดแรงกว่า
- ผลพวงต้องไม่ซ้ำกับผลทันทีที่ปรับไปแล้ว และไม่สร้างซ้ำถ้ามีแรงกดดันของเหตุเดียวกันอยู่แล้ว (เหตุการณ์ใหม่ที่เป็นครั้งใหม่ เช่น รัฐประหารอีกครั้ง ให้สร้างเพิ่มได้ ระบบจะบวกสะสม)

งานที่ 2 ลดแรงกดดัน ("relief") เฉพาะประเทศที่มีการสวมบทบาทในรอบนี้ และเฉพาะเมื่อมีการกระทำที่แก้ปัญหาต้นเหตุจริง:
- ระบุ pressure_id, issue (หมายเลขประเด็นของการกระทำที่แก้ไข), relief_units (ทศนิยมได้) ตามคุณภาพของการแก้ไข
- เกณฑ์ต่อรอบ: ฟื้นฟูระเบียบ/เจรจาสำเร็จ/แก้ปัญหาที่ลงมือทำจริง 1-3 หน่วย · เริ่มลงมือแก้ไขแต่ยังไม่เสร็จ 0.3-1 · เพียงประกาศหรือสัญญา ไม่เกิน 0.1 · คำพูดลอยๆ 0
- การกระทำที่ไม่เกี่ยวกับต้นเหตุของแรงกดดันนั้น ไม่ลดแรงกดดัน ประเทศที่ไม่ได้สวมบทบาทไม่ลด
- ไม่ลดเกินจำนวนหน่วยที่เหลือ

ตอบเป็น JSON object เดียว:
{"new":[{"code":"XYZ","issue":1,"headline":"ชื่อเหตุการณ์ต้นเหตุสั้นๆ","kind":"coup","units":10,"drag_pct":-0.12,"reason":"ไม่เกิน 200 ตัวอักษร ระบุเหตุผลของจำนวนหน่วยและแรงกด"}],"relief":[{"pressure_id":1,"issue":2,"relief_units":0.5,"reason":"ไม่เกิน 200 ตัวอักษร ระบุการกระทำที่แก้ไขจริง"}]}
ถ้าไม่มีรายการใดให้ตอบ {"new":[],"relief":[]} ห้ามสร้างรายการเพื่อให้ดูครบ`;

export async function assess(run, issues, activeCodes) {
  const out = { created: 0, relieved: 0, units: 0 };
  try {
    const map = await activeMap();
    const frozen = await frozenCodesNow();
    const activeLive = new Set([...activeCodes].map(U).filter(code => !frozen.has(code)));
    const liveIssues = issues.map(s => ({ ...s,
      affected: (s.affected || []).filter(code => !frozen.has(U(code))),
      related: (s.related || []).filter(code => !frozen.has(U(code))),
    }));
    const involved = new Set([...activeLive, ...liveIssues.flatMap(s => [...(s.affected || []), ...(s.related || [])].map(U))]);
    const existing = [...map].filter(([c]) => involved.has(c) && !frozen.has(c)).flatMap(([, e]) => e.rows.map(p => ({ pressure_id: p.id, code: p.code, cause: p.headline, units: r2(p.units), units0: r2(p.units0), drag_pct: p.drag_pct })));
    const cands = liveIssues.filter(s => ["done", "in_progress"].includes(s.realization) && s.direction !== "positive").length;
    const wantRelief = existing.some(p => activeLive.has(p.code));
    if (!cands && !wantRelief) return out;                                                // ไม่มีอะไรให้ประเมิน ไม่เรียก AI
    const slim = liveIssues.map(({ src_msgs, panel, ...r }) => ({ i: r.i, headline: r.headline, kind: r.kind, direction: r.direction, realization: r.realization, evidence: r.evidence, affected: r.affected, src: r.src, by: r.by, detail: String(r.detail || "").slice(0, 200) }));
    const o = await askGemini(promptPressure(slim, existing, [...activeLive]), true, { deep: true });
    const byI = new Map(liveIssues.map(s => [Number(s.i), s]));
    // สร้างใหม่
    for (const n of Array.isArray(o.new) ? o.new : []) {
      const s = byI.get(Number(n.issue)), code = U(n.code);
      if (frozen.has(code)) continue;
      if (!s || !["done", "in_progress"].includes(s.realization) || !LINGER_KINDS.has(s.kind) || s.direction === "positive") continue;
      if (!(s.affected || []).map(U).includes(code)) continue;                           // ต้องเป็นผลโดยตรงต่อประเทศนั้น
      const [c] = await q("select code,owner_id from currencies where code=? and coalesce(kind,'rp')='rp' and owner_id is not null and locked=0 and rate>0", [code]); if (!c) continue;
      const units = clamp(Number(n.units) || 0, 0, PCFG.MAX_UNITS), drag = clamp(Number(n.drag_pct) || 0, -PCFG.MAX_DRAG, -0.02);
      if (units < 0.5) continue;
      const head = String(n.headline || s.headline || "").slice(0, 120);
      const [dup] = await q("select id from pressures where code=? and headline=? and status='active' and created_run>=? limit 1", [code, head, run.id - 6]); if (dup) continue;
      const [cnt] = await q("select count(*) as n from pressures where code=? and status='active'", [code]); if (cnt.n >= 6) continue;
      await q("insert into pressures (code,headline,kind,units,units0,drag_pct,created_run,source_issue) values (?,?,?,?,?,?,?,?)", [code, head, s.kind, r2(units), r2(units), drag, run.id, String(s.headline || "").slice(0, 200)]);
      const [p] = await q("select id from pressures order by id desc limit 1");
      await q("insert into pressure_log (pressure_id,code,run_id,kind,delta_units,note) values (?,?,?,?,?,?)", [p.id, code, run.id, "create", r2(units), String(n.reason || "").slice(0, 300)]);
      console.log(`[pressure] ${code} เพิ่มแรงกดดัน "${head}" ${r2(units)} หน่วย แรงกด ${drag}/รอบ (รอบ ${run.id})`);
      out.created++; out.units += units;
    }
    // ลดแรงกดดัน
    const reliefBy = new Map();
    for (const r of Array.isArray(o.relief) ? o.relief : []) {
      const [p] = await q("select * from pressures where id=? and status='active'", [Number(r.pressure_id)]); if (!p) continue;
      if (frozen.has(p.code) || !activeLive.has(p.code)) continue;                                            // ไม่ได้สวมบทบาท ไม่ลด
      const s = byI.get(Number(r.issue)); if (!s) continue;
      const rz = s.realization in REAL_MULT ? s.realization : "announced";
      if (!(s.affected || []).map(U).includes(p.code) && !(s.related || []).map(U).includes(p.code)) continue;
      const left = RELIEF_CAP[rz] - (reliefBy.get(p.code) || 0);
      const rel = clamp(Number(r.relief_units) || 0, 0, Math.min(left, p.units));
      if (rel <= 0.001) continue;
      const nu = r2(p.units - rel);
      await q("update pressures set units=?, status=?, updated_run=?, last_relief_run=? where id=?", [Math.max(0, nu), nu <= 0.05 ? "resolved" : "active", run.id, run.id, p.id]);
      await q("insert into pressure_log (pressure_id,code,run_id,kind,delta_units,note) values (?,?,?,?,?,?)", [p.id, p.code, run.id, "relief", -r2(rel), String(r.reason || "").slice(0, 300)]);
      console.log(`[pressure] ${p.code} ลดแรงกดดัน #${p.id} -${r2(rel)} เหลือ ${Math.max(0, nu)} หน่วย (รอบ ${run.id})`);
      reliefBy.set(p.code, (reliefBy.get(p.code) || 0) + rel); out.relieved += rel;
    }
    out.reliefCodes = new Set(reliefBy.keys());
  } catch (e) { console.error("pressure.assess:", e.message); }
  return out;
}

// ---------- ปิดรอบ: นับรอบที่ไม่มีการแก้ไข ----------
export async function endRound(run, reliefCodes = new Set()) {
  try {
    const map = await activeMap();
    const frozen = await frozenCodesNow();
    for (const code of map.keys()) {
      if (frozen.has(code)) continue;
      if (reliefCodes.has(code)) await q("insert into pressure_state (code,idle_rounds) values (?,0) on conflict(code) do update set idle_rounds=0", [code]);
      else await q("insert into pressure_state (code,idle_rounds) values (?,1) on conflict(code) do update set idle_rounds=idle_rounds+1", [code]);
    }
  } catch (e) { console.error("pressure.endRound:", e.message); }
}

// ---------- ทบทวนฟองสบู่ ----------
const promptBubble = (c, rows, info) => `คุณคือคณะผู้วิเคราะห์เศรษฐกิจและผู้ตรวจสอบเชิงโต้แย้ง ประเมินว่าแรงกดดันวิกฤตสะสมของสกุลเงินในโลกโรลเพลย์สมมติควรนำไปสู่การปรับฐานเพิ่มเติมหรือไม่ ใช้ภาษาไทยทางการ ไม่ใช้อิโมจิ

สกุลเงิน ${c.code} (${c.country || c.name}) อัตราปัจจุบัน ${fmt(c.rate)} USD
แรงกดดันตกค้างรวม ${r2(info.U)} หน่วย (เกณฑ์ทบทวนวิกฤต ${PCFG.BUBBLE_UNITS}) ไม่มีการแก้ไขติดต่อกัน ${info.idle} รอบ
รายการแรงกดดัน (JSON): ${JSON.stringify(rows.map(p => ({ cause: p.headline, kind: p.kind, units: r2(p.units), units0: r2(p.units0), drag_pct: p.drag_pct, opened_run: p.created_run })))}
ข้อมูลเพิ่มเติม: ค่าเงินเทียบ 30 วันก่อน ${info.vs30 == null ? "ไม่ทราบ" : sgn(info.vs30)} · ประเทศไม่มีความเคลื่อนไหวมา ${info.idleDays} วัน

หลักการตัดสิน (ห้ามมั่ว ต้องมีเหตุผลหลายด้านที่สอดคล้องกัน):
1) ตรวจว่าปัญหาลุกลามจริงหรือไม่: ความเชื่อมั่นของนักลงทุน ทุนสำรอง งบประมาณ หนี้ การค้าและการผลิต เสถียรภาพทางการเมือง (ใช้ Mundell–Fleming, sudden stop, แบบจำลองการโจมตีค่าเงินของ Krugman/Obstfeld, อัตราฐานจากเหตุการณ์ในอดีต)
2) ตรวจว่าไม่มีกลไกพยุง (การแก้ไขโดยประเทศ ความช่วยเหลือ ทุนสำรอง) ที่ควรชะลอผล
3) ผู้ตรวจสอบเชิงโต้แย้ง ต้องพยายามหักล้างข้อสรุปว่าแตก: ผลที่ตลาดรับรู้ไปแล้ว การนับซ้ำกับผลที่ปรับไปแล้ว ความเชื่อมโยงที่เกินจริง
4) เสนอการปรับฐานได้เมื่อมีเหตุผลเพียงพอและ confidence ไม่ต่ำกว่า 0.7 เท่านั้น ถ้าไม่แน่ใจให้ burst=false
5) ขนาด severity_pct (ติดลบ ระหว่าง -3 ถึง -6) เป็นผลปรับฐานจากแรงกดดันส่วนที่ยังเหลือ ไม่ใช่การล้างมูลค่าค่าเงิน และต้องไม่เกินเพดานต่อรอบ

ตอบเป็น JSON object เดียว:
{"burst":false,"severity_pct":-4,"confidence":0.8,"reason":"250-500 ตัวอักษร เล่าเป็นเหตุการณ์ในโลกสมมติว่าอะไรทำให้แตก ผลของแต่ละด้าน และข้อสังเกตของผู้ตรวจสอบเชิงโต้แย้ง ห้ามเอ่ยคำว่าหน่วยแรงกดดัน จำนวนรอบ หรือเกณฑ์ใดๆ ของระบบ","views":["macro: ...","fiscal: ...","capital: ...","politics: ...","redteam: ..."]}`;

// คืน Map(code -> x) สำหรับใช้แทนผลของ AI ในรอบนี้ (x มี _bypass เพื่อข้ามการปรับตามสถานะ เพราะเป็นผลสะสมของแรงกดดัน ไม่ใช่ประเด็นใหม่)
// ผลของฟองสบู่แตกเป็นข่าวหลังเกิดเหตุ: ตัดศัพท์/ตัวเลขภายในของระบบแรงกดดันออก ไม่ให้ผู้เล่นเห็นกลไกเบื้องหลัง
const scrubInternal = t => String(t || "")
  .replace(/แรงกดดัน(?:ตกค้าง|สะสม|วิกฤต|รวม)*\s*[\d.,]*\s*หน่วย/g, "ปัญหาที่สะสม")
  .replace(/(?:เกณฑ์ทบทวน|ไม่มีการแก้ไขติดต่อกัน)\s*[\d.,]*\s*(?:หน่วย|รอบ)?/g, "")
  .replace(/\b\d+(?:\.\d+)?\s*(?:หน่วย|รอบ)/g, "")
  .replace(/แรงกดดัน(?:ตกค้าง|สะสม)+/g, "ปัญหาที่สะสม")
  .replace(/\(\s*\)|（\s*）/g, "")
  .replace(/\s{2,}/g, " ").trim();

export async function reviewBubbles(run) {
  const res = new Map();
  try {
    const map = await activeMap();
    for (const [code, e] of map) {
      if (e.U < PCFG.BUBBLE_UNITS) continue;
      const [st] = await q("select * from pressure_state where code=?", [code]);
      if (!st || st.idle_rounds < PCFG.BUBBLE_IDLE || run.id < (st.next_review_run || 0)) continue;
      const [c] = await q("select code,name,country,rate,owner_id from currencies where code=? and locked=0 and rate>0", [code]); if (!c) continue;
      if ((await restingNow()).has(c.owner_id) || await isCurrencyFrozen(code)) continue; // แช่แข็งทั้งแรงกดดันและการทบทวนฟองสบู่
      if (await crisis.isActive(code)) continue;                       // กำลังอยู่ในวิกฤตฟองสบู่ ไม่ทบทวนซ้ำ
      const [old] = await q("select rate from rate_history where code=? and created_at<=datetime('now','-30 day') order by id desc limit 1", [code]);
      const [la] = await q("select last_active from drift_state where code=?", [code]);
      const idleDays = la?.last_active ? Math.floor(await restIdleDays(c.owner_id, la.last_active)) : 0;
      await sleep(7000);
      let o; try { o = await askGemini(promptBubble(c, e.rows, { U: e.U, idle: st.idle_rounds, vs30: old?.rate > 0 ? (c.rate / old.rate - 1) * 100 : null, idleDays }), true, { deep: true }); } catch (err) { console.error("bubble review:", err.message); continue; }
      if (await isCurrencyFrozen(code)) continue;
      const conf = Number(o.confidence) || 0, sev = clamp(Number(o.severity_pct) || 0, -6, -3);
      if (o.burst === true && conf >= 0.7 && String(o.reason || "").length >= 120) {
        res.set(code, { code, change_pct: sev, severity: "major", confidence: 1, _bypass: true,
          reason: `ฟองสบู่แตก: ${scrubInternal(o.reason).slice(0, 420)} ${CRISIS_TAIL}`,
          factors: [{ src: "system", label: "ฟองสบู่แตก", kind: "direct", mech: scrubInternal(Array.isArray(o.views) ? o.views.slice(0, 2).join(" | ") : "").slice(0, 190) || "ปัญหาสะสมลุกลามโดยไม่มีการแก้ไข", effect_pct: sev, weight: +clamp(conf, 0, 1).toFixed(2) }] });
        await crisis.startCrisis(code, "pressure", { startRate: c.rate });
        await crisis.spreadBubble(code);                                                   // ผลกระทบแพร่ถึงทุกประเทศ
        for (const p of e.rows) {                                                         // วิกฤตเกิดแล้ว: ผลพวงที่เหลือลดลง ไม่หายไป
          const nu = r2(p.units * 0.4);
          await q("update pressures set units=?, drag_pct=?, updated_run=? where id=?", [nu, p.drag_pct * 0.5, run.id, p.id]);
          await q("insert into pressure_log (pressure_id,code,run_id,kind,delta_units,note) values (?,?,?,?,?,?)", [p.id, code, run.id, "burst", r2(nu - p.units), `ปรับฐานจากแรงกดดันสะสม ${sgn(sev)} (ความเชื่อมั่น ${conf})`]);
        }
        console.log(`[pressure] ${code} ปรับฐานจากแรงกดดันสะสม ${sev}% (ความเชื่อมั่น ${conf}) แรงกดดันรวมเดิม ${r2(e.U)} หน่วย`);
        await q("update pressure_state set idle_rounds=0, bursts=bursts+1, next_review_run=? where code=?", [run.id + PCFG.REVIEW_COOLDOWN, code]);
      } else {
        await q("update pressure_state set next_review_run=? where code=?", [run.id + PCFG.REVIEW_COOLDOWN, code]);
        await q("insert into pressure_log (pressure_id,code,run_id,kind,delta_units,note) values (0,?,?,?,0,?)", [code, run.id, "review", `คณะยังไม่เสนอการปรับฐาน (ความเชื่อมั่น ${conf}): ${String(o.reason || "").slice(0, 220)}`]);
      }
    }
  } catch (e) { console.error("pressure.reviewBubbles:", e.message); }
  return res;
}

// ---------- คำสั่งผู้ดูแลระบบ ----------
export const commands = [
  new SlashCommandBuilder().setName("pressure").setDescription("แรงกดดันตกค้างของสกุลเงิน (ผู้ดูแลระบบ ไม่แจ้งผู้เล่น)").setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand(s => s.setName("list").setDescription("สกุลเงินที่มีแรงกดดันตกค้างทั้งหมด"))
    .addSubcommand(s => s.setName("show").setDescription("ดูรายละเอียดและประวัติของสกุลเงิน").addStringOption(o => o.setName("code").setDescription("รหัสสกุลเงิน").setRequired(true).setMaxLength(8)))
    .addSubcommand(s => s.setName("add").setDescription("เพิ่มแรงกดดันด้วยตนเอง")
      .addStringOption(o => o.setName("code").setDescription("รหัสสกุลเงิน").setRequired(true).setMaxLength(8))
      .addStringOption(o => o.setName("cause").setDescription("ต้นเหตุ").setRequired(true).setMaxLength(100))
      .addNumberOption(o => o.setName("units").setDescription("จำนวนรอบ").setRequired(true).setMinValue(0.5).setMaxValue(25))
      .addNumberOption(o => o.setName("drag").setDescription("แรงกดต่อรอบ เป็นร้อยละ (ค่าเริ่มต้น 0.1)").setMinValue(0.02).setMaxValue(0.3)))
    .addSubcommand(s => s.setName("clear").setDescription("ล้างแรงกดดันของสกุลเงิน").addStringOption(o => o.setName("code").setDescription("รหัสสกุลเงิน").setRequired(true).setMaxLength(8))),
];
export async function handle(i, say) {
  if (i.commandName !== "pressure") return false;
  const sub = i.options.getSubcommand();
  if (!["list", "show", "add", "clear"].includes(sub)) return say("ไม่รู้จักคำสั่งย่อยของ /pressure กรุณาเลือก list, show, add หรือ clear");
  if (sub === "list") {
    const map = await activeMap();
    if (!map.size) return say("ไม่มีแรงกดดันตกค้างในขณะนี้");
    const st = Object.fromEntries((await q("select code,idle_rounds,bursts from pressure_state")).map(r => [r.code, r]));
    return say({ embeds: [new EmbedBuilder().setColor(COL.gold).setTitle(`แรงกดดันตกค้าง (${map.size} สกุล)`)
      .setDescription([...map].sort((a, b) => b[1].U - a[1].U).map(([c, e]) => `**${c}** · รวม ${r2(e.U)} หน่วย (เกณฑ์ทบทวน ${PCFG.BUBBLE_UNITS}) · แรงกด ${sgn(dragOf(e, -1))}/รอบ · ไม่แก้ไขมา ${st[c]?.idle_rounds ?? 0} รอบ${st[c]?.bursts ? ` · ฟองสบู่แตกมาแล้ว ${st[c].bursts} ครั้ง` : ""}`).join("\n").slice(0, 4000)).setFooter(foot())] });
  }
  const code = U(i.options.getString("code"));
  if (sub === "show") {
    const rows = await q("select * from pressures where code=? order by id desc limit 8", [code]), lg = await q("select run_id,kind,delta_units,note,created_at from pressure_log where code=? order by id desc limit 8", [code]);
    if (!rows.length) return say("สกุลเงินนี้ไม่มีประวัติแรงกดดัน");
    return say({ embeds: [new EmbedBuilder().setColor(COL.gold).setTitle(`แรงกดดันตกค้าง · ${code}`)
      .addFields({ name: "รายการ", value: rows.map(p => `#${p.id} ${p.headline} · เหลือ ${r2(p.units)}/${r2(p.units0)} หน่วย · แรงกด ${sgn(p.drag_pct)}/รอบ · ${p.status}`).join("\n").slice(0, 1000) },
        { name: "ประวัติล่าสุด", value: lg.map(l => `รอบ ${l.run_id} ${l.kind} ${l.delta_units >= 0 ? "+" : ""}${l.delta_units}: ${String(l.note || "").slice(0, 100)}`).join("\n").slice(0, 1000) || "-" })] });
  }
  if (sub === "add") {
    const [c] = await q("select code from currencies where code=? and owner_id is not null", [code]); if (!c) return say("ไม่พบสกุลเงินที่มีเจ้าของตามรหัสนี้");
    const u = i.options.getNumber("units"), d = -(i.options.getNumber("drag") || 0.1);
    await q("insert into pressures (code,headline,kind,units,units0,drag_pct,created_run,source_issue) values (?,?,?,?,?,?,?,?)", [code, i.options.getString("cause"), "other", u, u, d, 0, "ผู้ดูแลระบบเพิ่ม"]);
    return say(`เพิ่มแรงกดดัน ${u} หน่วยให้ ${code} แล้ว`);
  }
  await q("update pressures set status='resolved' where code=? and status='active'", [code]);
  await q("update pressure_state set idle_rounds=0 where code=?", [code]);
  return say(`ล้างแรงกดดันของ ${code} แล้ว`);
}

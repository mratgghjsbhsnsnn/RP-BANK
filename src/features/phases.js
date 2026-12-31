// ระบบปรับค่าเงินเป็นเฟส
//  - ทุกการเปลี่ยนแปลง (รอบวิเคราะห์ / เหตุการณ์) ถูกแบ่งเป็น 2-10 เฟส เก็บในตาราง rate_phases
//  - ตัวตั้งเวลา tick() ทำงานทุกนาที ปรับหนึ่งเฟสต่อสกุลเงินต่อครั้ง จึงขึ้น/ลงเป็นขั้นบันได ไม่กระโดดทีเดียว
//  - แต่ละเฟสเขียนค่าเงินและประวัติ (rate_history) ในคำสั่งเดียว กราฟและ /audit จึงเห็นทุกเฟสตามเวลาจริง
import { q, sq, p8, sgn, pct, planPhases, phaseSQL, PHASE_MIN } from "../core/lib.js";

let running = false;
const listeners = [];
export const onApplied = fn => listeners.push(fn);

// ---------- ตั้งแผนเฟสให้เหตุการณ์ (ใช้ตอนเจ้าของกดยอมรับ) ----------
// คืนจำนวนเฟส (0 = ไม่มีการเปลี่ยนแปลง) ทำซ้ำไม่ได้เพราะ unique (src, code, n)
export async function scheduleSrc(src, code, impactPct, title, label = "เหตุการณ์") {
  const muls = planPhases(impactPct, false, `${src}:${code}`);
  if (!muls.length) return 0;
  const reason = sq(`${label}: ${title} (${sgn(impactPct)})`.slice(0, 190));
  const detail = sq(JSON.stringify({ sev: "event", factors: [{ src: "system", label: String(title).slice(0, 80), effect_pct: +Number(impactPct).toFixed(2), weight: 1 }] }));
  await q(phaseSQL(src, code, null, muls, reason, detail, "").join("\n"));
  return muls.length;
}
export const scheduleEvent = (evId, code, impactPct, title) => scheduleSrc(`e:${evId}`, code, impactPct, title, "เหตุการณ์");

// ---------- ปรับเฟสที่ถึงกำหนด ----------
export async function tick() {
  if (running) return [];
  running = true;
  const done = [];
  try {
    // เฟสที่ถึงกำหนดและเป็นเฟสแรกสุดที่ค้างของสกุลเงินนั้น (หนึ่งเฟสต่อสกุลต่อรอบ)
    // ประหยัดโควตา D1: ดึงเฟสที่ถึงกำหนดทั้งหมดด้วยดัชนี (status,due_at) แล้วเลือกเฟสแรกสุดต่อสกุลเงินในหน่วยความจำ
    // (เดิมใช้ not exists ซ้อนต่อแถว ซึ่งสแกนเฟสค้างซ้ำทุกแถวทุกนาที) · เฟสที่ค้างของสกุลเดียวกันที่ยังไม่ถึงกำหนดไม่มีทางมาก่อนเฟสที่ถึงกำหนดแล้ว
    const dueAll = await q(`select * from rate_phases where status='pending' and due_at<=datetime('now') order by due_at,id limit 600`);
    const seen = new Set(), due = [];
    for (const r of dueAll) { if (seen.has(r.code)) continue; seen.add(r.code); due.push(r); if (due.length >= 300) break; }
    for (const p of due) {
      const claim = await q("update rate_phases set status='applying' where id=? and status='pending' returning id", [p.id]);
      if (!claim.length) continue;
      try {
        const [c] = await q("select code,rate,locked from currencies where code=?", [p.code]);
        if (!c || c.locked || !(c.rate > 0)) { await q("update rate_phases set status='cancelled' where id=?", [p.id]); continue; }
        let detail = p.detail; try { const d = JSON.parse(p.detail || "{}"); d.phase = { n: p.n, total: p.total }; detail = JSON.stringify(d); } catch { /* ใช้ค่าเดิม */ }
        const why = `เฟส ${p.n}/${p.total} · ${p.reason || ""}`.slice(0, 220);
        const C = sq(p.code), newRate = p.mul === 0 ? "0.0" : `cast(printf('%.8g', rate*${p.mul}) as real)`;
        await q([
          `update currencies set rate=${newRate} where code=${C} and rate>0 and locked=0;`,
          `insert into rate_history (code,rate,forecast,reason,detail,run_id) select code,rate,rate,${sq(why)},${sq(detail)},${p.run_id == null ? "null" : p.run_id} from currencies where code=${C};`,
          `update rate_phases set status='applied', applied_at=datetime('now'), applied_rate=(select rate from currencies where code=${C}) where id=${p.id};`,
        ].join("\n"));
        done.push({ code: p.code, n: p.n, total: p.total, mul: p.mul, src: p.src });
      } catch (e) {
        console.error("phase:", p.code, e.message);
        await q("update rate_phases set status='pending' where id=? and status='applying'", [p.id]).catch(() => {});
      }
    }
  } catch (e) { console.error("phases.tick:", e.message); }
  finally { running = false; }
  if (done.length) console.log(`[phase] ปรับเฟส ${done.length} รายการ: ${done.slice(0, 10).map(d => `${d.code} ${d.n}/${d.total}`).join(", ")}${done.length > 10 ? " ..." : ""}`);
  if (done.length) for (const fn of listeners) { try { await fn(done); } catch (e) { console.error("phase listener:", e.message); } }
  return done;
}

// ---------- สถานะเฟสที่ค้างอยู่ (ใช้แสดงในรายงาน/กระดานอัตรา) ----------
export async function pendingMap() {
  const rs = await q("select code,mul,total,due_at from rate_phases where status in ('pending','applying') order by code,n");
  const out = new Map();
  for (const r of rs) {
    const o = out.get(r.code) || { left: 0, total: r.total, next_due: r.due_at, prod: 1, zero: false };
    o.left++; o.prod *= r.mul; if (r.mul === 0) o.zero = true; out.set(r.code, o);
  }
  for (const o of out.values()) { o.pct = o.zero ? -100 : (o.prod - 1) * 100; delete o.prod; }
  return out;
}

// ---------- ยกเลิกเฟสที่ค้างของรอบ/เหตุการณ์ และคำนวณผลที่ปรับไปแล้ว (ใช้ตอนย้อนกลับ/ลบรอบ) ----------
export const cancelSrc = src => q("update rate_phases set status='cancelled' where src=? and status in ('pending','applying')", [src]);
export async function appliedFactor(src, code) {
  const rs = await q("select mul from rate_phases where src=? and code=? and status='applied'", [src, code]);
  if (!rs.length) return 1;
  if (rs.some(r => r.mul === 0)) return 0;
  return rs.reduce((a, r) => a * r.mul, 1);
}
export const cancelAll = codes => codes?.length
  ? q(`update rate_phases set status='cancelled' where status in ('pending','applying') and code in (${codes.map(sq).join(",")})`)
  : q("update rate_phases set status='cancelled' where status in ('pending','applying')");

export { PHASE_MIN };

// โหมดวิเคราะห์ย้อนหลัง: นำผลของรอบไปใช้ทันทีโดยไม่ทยอยเป็นเฟส และบันทึกจุดกราฟด้วยเวลาในอดีตของรอบนั้น
export async function collapseRun(runId, atSql) {
  const R = Number(runId);
  await q([
    `update currencies set rate=(select l.new_rate from analysis_log l where l.run_id=${R} and l.code=currencies.code) where locked=0 and code in (select code from analysis_log where run_id=${R} and new_rate!=old_rate);`,
    `insert into rate_history (code,rate,forecast,reason,detail,run_id,created_at) select code,new_rate,new_rate,reason,factors,run_id,${atSql} from analysis_log where run_id=${R} and new_rate!=old_rate and not exists (select 1 from rate_history h where h.run_id=${R} and h.code=analysis_log.code);`,
    `update rate_phases set status='cancelled' where run_id=${R} and status='pending';`,
  ].join("\n"));
}

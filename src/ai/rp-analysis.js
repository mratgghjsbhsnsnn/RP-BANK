// กติกาช่วยประเมินแรงสนับสนุนระหว่างประเทศจากปฏิกิริยาของผู้แทนที่ลงทะเบียน
// ปฏิกิริยาเป็นสัญญาณสนับสนุน ไม่ใช่หลักฐานยืนยันว่าเหตุการณ์เกิดขึ้นจริง
export function externalSupport(supported = [], opposed = [], origin = []) {
  const norm = values => new Set((Array.isArray(values) ? values : [])
    .map(value => String(value || "").trim().toUpperCase())
    .filter(value => /^[A-Z0-9]{2,8}$/.test(value)));
  const yes = norm(supported), no = norm(opposed), own = norm(origin);
  const countries = [...yes].filter(code => !no.has(code) && !own.has(code)).sort();
  return { countries, count: countries.length };
}

export function supportMultiplier(count = 0) {
  const n = Math.max(0, Math.floor(Number(count) || 0));
  if (n < 2) return 1;
  return Math.min(1.54, 1 + 0.18 * (n - 1));
}

export function positiveSupportCap(count = 0, baseCap = 4.5) {
  const n = Math.max(0, Math.floor(Number(count) || 0));
  if (n >= 3) return 15;
  if (n >= 2) return 10;
  return baseCap;
}

export function exceptionalMoveAllowed({ supportCount = 0, independentIssues = 0, confidence = 0,
  hasEconomyProfile = false, allImplemented = false } = {}) {
  return Number(supportCount) >= 3 && Number(independentIssues) >= 3 && Number(confidence) >= 0.92 &&
    hasEconomyProfile === true && allImplemented === true;
}

// ใช้ค่าประมาณรายประเทศจากคณะผู้เชี่ยวชาญเป็นฐาน ไม่ให้ค่าจาก batch ที่สรุปซ้ำกดทิศทาง/ขนาดลงอีกชั้น
export function panelGroundedEffect(base, high, limit = 15) {
  const b = Number(base), cap = Math.max(0, Number(limit) || 15);
  if (!Number.isFinite(b) || Math.abs(b) < 0.001 || cap <= 0) return 0;
  const h = Number(high);
  const bound = Math.min(cap, Number.isFinite(h) && Math.abs(h) > 0 ? Math.max(Math.abs(b), Math.abs(h)) : Math.abs(b) * 1.15);
  return Math.sign(b) * Math.min(Math.abs(b), bound);
}

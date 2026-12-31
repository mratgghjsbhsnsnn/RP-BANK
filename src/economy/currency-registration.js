// โควตาการถือครองสกุลเงินต่อเจ้าของ: ประเทศ 1 สกุล, สหภาพไม่เกิน 2 สกุล
export const OWNER_COUNTRY_CURRENCY_LIMIT = 1;
export const OWNER_UNION_CURRENCY_LIMIT = 2;

export function ownerCurrencyLimit(kind = "rp") {
  return kind === "union" ? OWNER_UNION_CURRENCY_LIMIT : OWNER_COUNTRY_CURRENCY_LIMIT;
}

export function effectiveOwnerCurrencyLimit(kind = "rp", configuredLimit = undefined) {
  const hardLimit = ownerCurrencyLimit(kind);
  if (kind !== "union" || configuredLimit === undefined || configuredLimit === null || configuredLimit === "") return hardLimit;
  const requested = Number(configuredLimit);
  if (!Number.isFinite(requested) || requested <= 0) return hardLimit;
  return Math.min(hardLimit, Math.max(1, Math.floor(requested)));
}

// Helpers สำหรับแยกสาเหตุ UNIQUE constraint ในเส้นทางจอง/เปิดสกุลเงิน
// SQLite/D1 ระบุคอลัมน์หรือชื่อ index ในข้อความ error จึงไม่ควรตีความ UNIQUE ทุกชนิดว่าเป็นรหัสสกุลเงินซ้ำ
export function classifyCurrencyUniqueFailure(error) {
  const raw = [error?.code, error?.message,
    typeof error?.details === "string" ? error.details : JSON.stringify(error?.details || "")]
    .filter(Boolean).join(" ");
  if (!/unique constraint failed|SQLITE_CONSTRAINT_UNIQUE|constraint_unique/i.test(raw)) return "other";
  if (/ux_currencies_code_ci|currencies\.code|currencies\(upper\(code\)\)/i.test(raw)) return "currency_code";
  if (/ux_currencies_owner_rp|currencies\.owner_id/i.test(raw)) return "owner_currency";
  if (/ux_contract_pending_owner|contracts\.user_id/i.test(raw)) return "pending_owner";
  if (/ux_contract_pending_currency_code|contracts\.code/i.test(raw)) return "pending_code";
  return "other_unique";
}

export function classifyCurrencyRegistrationState({
  codeRow = null, ownerRpRow = null, pendingCodeRow = null, pendingOwnerRow = null,
  userId, code, kind = "rp", payloadText = null,
} = {}) {
  if (codeRow) {
    const same = String(codeRow.owner_id ?? "") === String(userId ?? "")
      && String(codeRow.code ?? "").toUpperCase() === String(code ?? "").toUpperCase()
      && (codeRow.kind || "rp") === (kind || "rp");
    return same ? "already_registered_same" : "code_registered";
  }
  if (kind !== "union" && ownerRpRow && String(ownerRpRow.code).toUpperCase() !== String(code).toUpperCase()) {
    return "owner_has_rp_currency";
  }
  const pending = pendingOwnerRow || pendingCodeRow;
  if (pending) {
    if (String(pending.user_id ?? "") === String(userId ?? "")
      && String(pending.code ?? "").toUpperCase() === String(code ?? "").toUpperCase()
      && (!payloadText || pending.payload === payloadText)) return "resume_same_request";
    if (pendingOwnerRow && String(pendingOwnerRow.user_id ?? "") === String(userId ?? "")) return "owner_has_pending_request";
    return "code_reserved";
  }
  return null;
}

export function registrationStateMessage(state, { code, existingCode = null, pendingId = null, ownerCode = null } = {}) {
  switch (state) {
    case "already_registered_same": return `สกุลเงิน ${code} ถูกเปิดใช้งานแล้ว ระบบจะดำเนินการกู้คืนขั้นตอนที่เหลือจากรายการเดิม`;
    case "code_registered": return `รหัส ${code} ถูกใช้ในทะเบียนแล้ว${existingCode ? ` โดย ${existingCode}` : ""} กรุณาใช้รหัสอื่น`;
    case "owner_has_rp_currency": return `ท่านมีสกุลเงินประเทศ ${ownerCode || "เดิม"} อยู่แล้ว จึงไม่สามารถเปิด ${code} เพิ่มได้`;
    case "owner_has_pending_request": return `ท่านมีคำขอเปิดสกุลเงิน ${ownerCode || code} ที่ยังรอการยอมรับอยู่ กรุณาดำเนินการคำขอเดิมก่อน`;
    case "resume_same_request": return `พบคำขอ ${code} เดิมที่บันทึกไว้แล้ว ระบบจะใช้คำขอเดิมต่อโดยไม่สร้างรายการซ้ำ`;
    case "code_reserved": return `รหัส ${code} ถูกจองโดยคำขออื่น${pendingId ? ` (คำขอที่ ${pendingId})` : ""} กรุณาใช้รหัสอื่น`;
    default: return null;
  }
}

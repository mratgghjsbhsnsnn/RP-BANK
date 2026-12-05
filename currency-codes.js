// Helpers shared by every path that reserves or registers currency codes.
// Currency codes are a single global namespace (RP, unions, real currencies and gold).
import { GATED } from "./contract.js";

// A union is an onboarding path: users who own an RP currency but have not signed
// the current terms must still be able to submit /union create and receive the
// contract. Without this exception, the central gate prevents the action needed
// to start the union flow. Member registration continues to enforce signatures
// in union.js, and all other gated commands stay protected.
GATED.delete("union");

export const normalizeCurrencyCode = value => String(value ?? "").trim().toUpperCase();
export const isValidCurrencyCode = value => /^[A-Z]{3}$/.test(normalizeCurrencyCode(value));
export const normalizeCurrencyKind = kind => kind || "rp";

const KIND_LABEL = {
  rp: "สกุลเงินประเทศ",
  union: "สกุลเงินรวม/สหภาพ",
  real: "สกุลเงินจริง",
  gold: "สินทรัพย์ทองคำ",
};

export function isSameCurrencyRegistration(row, ownerId, kind, payload = null) {
  return !!row
    && String(row.owner_id ?? "") === String(ownerId ?? "")
    && normalizeCurrencyKind(row.kind) === normalizeCurrencyKind(kind)
    && (!payload || (
      String(row.name ?? "") === String(payload.name ?? "")
      && String(row.country ?? "") === String(payload.country ?? "")
    ));
}

export function currencyCodeConflictText(code, row) {
  const normalized = normalizeCurrencyCode(code);
  if (!row) return `รหัสสกุลเงิน ${normalized} ถูกจองหรือใช้งานอยู่แล้ว กรุณาใช้รหัสอื่น`;
  const kind = normalizeCurrencyKind(row.kind);
  const type = KIND_LABEL[kind] || `สกุลเงินประเภท ${kind}`;
  const name = row.name ? ` · ${String(row.name).slice(0, 80)}` : "";
  const owner = row.owner_id ? ` · เจ้าของ <@${row.owner_id}>` : "";
  return `รหัส ${normalized} ถูกใช้ในทะเบียนแล้ว (${type}${name}${owner}) รหัสสกุลเงินทุกประเภทใช้ร่วมกัน`;
}

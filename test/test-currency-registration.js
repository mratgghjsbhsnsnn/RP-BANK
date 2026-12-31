import assert from "node:assert/strict";
import {
  classifyCurrencyUniqueFailure,
  classifyCurrencyRegistrationState,
  registrationStateMessage,
  ownerCurrencyLimit,
  effectiveOwnerCurrencyLimit,
} from "../src/economy/currency-registration.js";

assert.equal(classifyCurrencyUniqueFailure({ message: "UNIQUE constraint failed: currencies.code" }), "currency_code");
assert.equal(classifyCurrencyUniqueFailure({ message: "UNIQUE constraint failed: index 'ux_currencies_code_ci'" }), "currency_code");
assert.equal(classifyCurrencyUniqueFailure({ message: "UNIQUE constraint failed: currencies.owner_id" }), "owner_currency");
assert.equal(classifyCurrencyUniqueFailure({ message: "UNIQUE constraint failed: index 'ux_contract_pending_owner'" }), "pending_owner");
assert.equal(classifyCurrencyUniqueFailure({ message: "UNIQUE constraint failed: contracts.code" }), "pending_code");
assert.equal(classifyCurrencyUniqueFailure({ message: "UNIQUE constraint failed: random_table.key" }), "other_unique");
assert.equal(classifyCurrencyUniqueFailure({
  code: "D1_QUERY_ERROR",
  message: `D1 query failed: [{"code":1555,"message":"UNIQUE constraint failed: index 'ux_currencies_code_ci'"}]`,
  details: [{ code: 1555, message: "UNIQUE constraint failed: index 'ux_currencies_code_ci'" }],
}), "currency_code");
assert.equal(classifyCurrencyUniqueFailure({ message: "CHECK constraint failed" }), "other");

const sameRequest = { user_id: "u1", code: "ABC", payload: '{"name":"A"}' };
assert.equal(classifyCurrencyRegistrationState({
  pendingOwnerRow: sameRequest, userId: "u1", code: "ABC", payloadText: sameRequest.payload,
}), "resume_same_request");
assert.equal(classifyCurrencyRegistrationState({
  pendingOwnerRow: { ...sameRequest, code: "XYZ" }, userId: "u1", code: "ABC", payloadText: sameRequest.payload,
}), "owner_has_pending_request");
assert.equal(classifyCurrencyRegistrationState({
  pendingCodeRow: { user_id: "u2", code: "ABC", payload: "{}" }, userId: "u1", code: "ABC",
}), "code_reserved");
assert.equal(classifyCurrencyRegistrationState({
  ownerRpRow: { code: "XYZ" }, userId: "u1", code: "ABC", kind: "rp",
}), "owner_has_rp_currency");
assert.equal(classifyCurrencyRegistrationState({
  ownerRpRow: { code: "XYZ" }, userId: "u1", code: "ABC", kind: "union",
}), null);
assert.match(registrationStateMessage("owner_has_rp_currency", { code: "ABC", ownerCode: "XYZ" }), /XYZ/);
console.log("PASS currency registration conflict classification and owner concurrency guards");


assert.equal(ownerCurrencyLimit("rp"), 1, "one country currency per owner");
assert.equal(ownerCurrencyLimit("union"), 2, "at most two union currencies per owner");
assert.equal(ownerCurrencyLimit("unknown"), 1, "unknown kind must not accidentally receive union quota");
console.log("PASS owner currency quotas: 1 country + 2 union");

assert.equal(effectiveOwnerCurrencyLimit("union", 3), 2, "environment cannot raise the union limit above two");
assert.equal(effectiveOwnerCurrencyLimit("union", 2), 2);
assert.equal(effectiveOwnerCurrencyLimit("union", 1), 1, "environment may lower but not raise the union limit");
assert.equal(effectiveOwnerCurrencyLimit("union", undefined), 2, "default union limit is two");
assert.equal(effectiveOwnerCurrencyLimit("rp", 3), 1, "environment cannot raise the country currency limit");
console.log("PASS runtime owner quota clamps UNION_MAX to a hard maximum of two");

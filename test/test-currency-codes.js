import assert from "node:assert/strict";
import {
  currencyCodeConflictText,
  isSameCurrencyRegistration,
  isValidCurrencyCode,
  normalizeCurrencyCode,
} from "../src/economy/currency-codes.js";

assert.equal(normalizeCurrencyCode("  eur "), "EUR");
assert.equal(isValidCurrencyCode("xyz"), true);
assert.equal(isValidCurrencyCode("US1"), false);
assert.equal(isValidCurrencyCode("EURO"), false);

const union = { code: "EUR", name: "Union Euro", country: "Example Union", owner_id: "123", kind: "union" };
assert.equal(isSameCurrencyRegistration(union, "123", "union", { name: "Union Euro", country: "Example Union" }), true);
assert.equal(isSameCurrencyRegistration(union, "456", "union", { name: "Union Euro", country: "Example Union" }), false);
assert.equal(isSameCurrencyRegistration(union, "123", "rp", { name: "Union Euro", country: "Example Union" }), false);
assert.match(currencyCodeConflictText("eur", union), /EUR/);
console.log("PASS currency code normalization and registration conflict checks");

import assert from "node:assert/strict";
import { GATED } from "../src/economy/contract.js";
import "../src/economy/currency-codes.js";

assert.equal(GATED.has("union"), false, "union onboarding must be reachable before accepting terms");
assert.equal(GATED.has("attack"), true, "other contract-gated commands must remain protected");
console.log("PASS union creation onboarding is reachable while other contract gates remain active");

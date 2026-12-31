import test from "node:test";
import assert from "node:assert/strict";
import { coopCancellationDecision } from "../src/economy/coop-cancel-guard.js";

test("only the current owner of the proposing currency can cancel a pending offer", () => {
  assert.deepEqual(coopCancellationDecision({ id: 4, status: "pending" }, "123", "123"), { ok: true, reason: "allowed" });
  assert.equal(coopCancellationDecision({ id: 4, status: "pending" }, "123", "456").reason, "not_owner");
});

test("only pending proposals can be cancelled", () => {
  for (const status of ["accepted", "declined", "expired", "cancelled"]) {
    assert.equal(coopCancellationDecision({ id: 4, status }, "123", "123").reason, "not_pending");
  }
  assert.equal(coopCancellationDecision(null, "123", "123").reason, "not_found");
});

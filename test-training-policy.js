import test from "node:test";
import assert from "node:assert/strict";
import { requiresTraining } from "./training-policy.js";

test("only /learn is available before completing the current course", () => {
  assert.equal(requiresTraining("learn", "12345678901234567", false), false);
  assert.equal(requiresTraining("rate", "12345678901234567", false), true);
  assert.equal(requiresTraining("rate", "12345678901234567", true), false);
});

test("training requirement is not role or account dependent", () => {
  assert.equal(requiresTraining("union", "12345678901234567", false), true);
  assert.equal(requiresTraining("union", "22345678901234567", false), true);
  assert.equal(requiresTraining("interaction", "33345678901234567", false), true);
});

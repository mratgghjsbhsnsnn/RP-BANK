import test from "node:test";
import assert from "node:assert/strict";
import { requiresTraining } from "../src/ai/training-policy.js";

// นโยบายปัจจุบัน (training-policy.js, TRAINING-DESIGN.md): ทุกหลักสูตรเป็นทางเลือก ไม่บล็อกคำสั่งใด ๆ
test("no command is blocked by training, including /learn", () => {
  assert.equal(requiresTraining("learn", "12345678901234567", false), false);
  assert.equal(requiresTraining("rate", "12345678901234567", false), false);
  assert.equal(requiresTraining("rate", "12345678901234567", true), false);
});

test("training requirement is not role or account dependent", () => {
  assert.equal(requiresTraining("union", "12345678901234567", false), false);
  assert.equal(requiresTraining("union", "22345678901234567", false), false);
  assert.equal(requiresTraining("interaction", "33345678901234567", false), false);
});

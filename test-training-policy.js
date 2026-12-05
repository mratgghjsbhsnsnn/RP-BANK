import test from "node:test";
import assert from "node:assert/strict";
import { parseDiscordIdSet, isTrainingBypassed, requiresTraining } from "./training-policy.js";

test("parses one or many Discord IDs from Render environment formats", () => {
  const ids = parseDiscordIdSet("12345678901234567, 22345678901234567", "32345678901234567;invalid");
  assert.equal(ids.size, 3);
  assert.ok(ids.has("12345678901234567"));
  assert.ok(!ids.has("invalid"));
});

test("only /learn is open to a user who has not completed training", () => {
  const admins = new Set();
  assert.equal(requiresTraining("learn", "12345678901234567", false, admins), false);
  assert.equal(requiresTraining("rate", "12345678901234567", false, admins), true);
  assert.equal(requiresTraining("rate", "12345678901234567", true, admins), false);
});

test("registered Render admins and bot owners bypass the course gate", () => {
  const admins = new Set(["12345678901234567"]);
  const owners = new Set(["22345678901234567"]);
  assert.ok(isTrainingBypassed("12345678901234567", admins, owners));
  assert.equal(requiresTraining("rate", "12345678901234567", false, admins, owners), false);
  assert.equal(requiresTraining("rate", "22345678901234567", false, admins, owners), false);
  assert.equal(requiresTraining("rate", "32345678901234567", false, admins, owners), true);
});

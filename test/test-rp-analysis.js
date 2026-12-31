import test from "node:test";
import assert from "node:assert/strict";
import { externalSupport, supportMultiplier, positiveSupportCap, exceptionalMoveAllowed, panelGroundedEffect } from "../src/ai/rp-analysis.js";

test("foreign support counts distinct countries and excludes origin and opposing countries", () => {
  assert.deepEqual(externalSupport(["AAA", "BBB", "BBB", "CCC"], ["CCC"], ["AAA"]), {
    countries: ["BBB"], count: 1,
  });
});

test("two or more foreign supporters increase positive impact without creating a flat bonus", () => {
  assert.equal(supportMultiplier(0), 1);
  assert.equal(supportMultiplier(1), 1);
  assert.equal(supportMultiplier(2), 1.18);
  assert.equal(positiveSupportCap(1), 4.5);
  assert.equal(positiveSupportCap(2), 10);
  assert.equal(positiveSupportCap(3), 15);
});

test("moves above 12 percent require exceptional evidence and three-country support", () => {
  const good = { supportCount: 3, independentIssues: 3, confidence: 0.94, hasEconomyProfile: true, allImplemented: true };
  assert.equal(exceptionalMoveAllowed(good), true);
  assert.equal(exceptionalMoveAllowed({ ...good, supportCount: 2 }), false);
  assert.equal(exceptionalMoveAllowed({ ...good, confidence: 0.91 }), false);
  assert.equal(exceptionalMoveAllowed({ ...good, allImplemented: false }), false);
});


test("country panel estimate controls sign and magnitude instead of a weaker batch summary", () => {
  assert.equal(panelGroundedEffect(3.2, 4.1, 15), 3.2);
  assert.equal(panelGroundedEffect(-2.4, -3.1, 15), -2.4);
  assert.equal(panelGroundedEffect(0, 1, 15), 0);
  assert.equal(panelGroundedEffect(20, 25, 15), 15);
});

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  isRegisteredSubcommand,
  commandHandlerOutcome,
  findUnroutedCommands,
} from "../src/discord/command-routing.js";

test("accepts a root command with ordinary options", () => {
  assert.equal(isRegisteredSubcommand({ options: [{ type: 3, name: "code" }] }), true);
});

test("validates direct subcommands", () => {
  const definition = { options: [
    { type: 1, name: "status" },
    { type: 1, name: "remove" },
  ] };
  assert.equal(isRegisteredSubcommand(definition, { subcommand: "status" }), true);
  assert.equal(isRegisteredSubcommand(definition, { subcommand: "remove" }), true);
  assert.equal(isRegisteredSubcommand(definition, { subcommand: "unknown" }), false);
  assert.equal(isRegisteredSubcommand(definition), false);
});

test("validates subcommands inside groups", () => {
  const definition = { options: [{
    type: 2,
    name: "member",
    options: [{ type: 1, name: "add" }, { type: 1, name: "remove" }],
  }] };
  assert.equal(isRegisteredSubcommand(definition, { group: "member", subcommand: "add" }), true);
  assert.equal(isRegisteredSubcommand(definition, { group: "member", subcommand: "delete" }), false);
  assert.equal(isRegisteredSubcommand(definition, { group: "other", subcommand: "add" }), false);
});

test("distinguishes unhandled, handled, and missing-response modules", () => {
  assert.equal(commandHandlerOutcome(false, false), "unhandled");
  assert.equal(commandHandlerOutcome(undefined, true), "handled");
  assert.equal(commandHandlerOutcome(undefined, false), "missing-response");
});

test("finds missing top-level command routes", () => {
  assert.deepEqual(findUnroutedCommands(["help", "rate", "web", "web"], new Set(["help", "rate"])), ["web"]);
});


test("qBatch named import is wired into the main command module", () => {
  const indexSource = readFileSync(new URL("../index.js", import.meta.url), "utf8");
  const libSource = readFileSync(new URL("../src/core/lib.js", import.meta.url), "utf8");
  const imports = [...indexSource.matchAll(/import\s*\{([^}]+)\}\s*from\s*["']\.\/src\/core\/lib\.js["']/g)];
  assert.match(libSource, /export\s+async\s+function\s+qBatch\b/);
  assert.ok(imports.some((match) => match[1].split(",").some((name) => name.trim() === "qBatch")),
    "index.js must import qBatch from lib.js before calling it");
});

import test from "node:test";
import assert from "node:assert/strict";
import { expandCurrencyKindCheck, renameCurrenciesCreateSql, quoteSqlIdentifier, removeOwnerUniqueConstraint, isCorrectCountryOwnerUniqueIndex } from "../src/economy/currency-schema-compat.js";

test("adds union to a legacy kind IN check without removing other constraints", () => {
  const source = `CREATE TABLE currencies (code TEXT PRIMARY KEY, kind TEXT CHECK (kind IN ('rp','real','gold')), rate REAL CHECK(rate >= 0))`;
  const result = expandCurrencyKindCheck(source);
  assert.equal(result.changed, true);
  assert.equal(result.unsupported, false);
  assert.match(result.sql, /kind IN \('rp','real','gold','union'\)/i);
  assert.match(result.sql, /CHECK\(rate >= 0\)/i);
});

test("does not rewrite a table that already supports union", () => {
  const source = `CREATE TABLE currencies (kind TEXT CHECK(kind IN ('rp','union','real','gold'))) `;
  const result = expandCurrencyKindCheck(source);
  assert.equal(result.changed, false);
  assert.equal(result.sql, source);
});

test("does not guess at unsupported kind checks", () => {
  const source = `CREATE TABLE currencies (kind TEXT CHECK(kind <> 'blocked'))`;
  const result = expandCurrencyKindCheck(source);
  assert.equal(result.changed, false);
  assert.equal(result.unsupported, true);
});

test("renames quoted and unquoted currencies table declarations", () => {
  assert.match(renameCurrenciesCreateSql('CREATE TABLE currencies (code TEXT)'), /CREATE TABLE "currencies_union_migration"/);
  assert.match(renameCurrenciesCreateSql('CREATE TABLE IF NOT EXISTS `currencies` (code TEXT)'), /CREATE TABLE IF NOT EXISTS "currencies_union_migration"/);
  assert.equal(renameCurrenciesCreateSql('CREATE VIEW currencies AS SELECT 1'), null);
  assert.equal(quoteSqlIdentifier('column"name'), '"column""name"');
});

test("supports quoted kind identifiers", () => {
  const result = expandCurrencyKindCheck(`CREATE TABLE currencies (kind TEXT CHECK ("kind" IN ('rp','real')))`);
  assert.equal(result.changed, true);
  assert.equal(result.unsupported, false);
  assert.match(result.sql, /"kind" IN \('rp','real','union'\)/i);
});

test("removes a trailing comma before appending union", () => {
  const result = expandCurrencyKindCheck(`CREATE TABLE currencies (kind TEXT CHECK (kind IN ('rp','real',)))`);
  assert.equal(result.changed, true);
  assert.equal(result.unsupported, false);
  assert.match(result.sql, /kind IN \('rp','real','union'\)/i);
});

const ownerColumnUnique = removeOwnerUniqueConstraint(`CREATE TABLE currencies (code TEXT PRIMARY KEY, owner_id TEXT UNIQUE, kind TEXT)`);
assert.equal(ownerColumnUnique.changed, true);
assert.doesNotMatch(ownerColumnUnique.sql, /owner_id TEXT UNIQUE/i);
const ownerTableUnique = removeOwnerUniqueConstraint(`CREATE TABLE currencies (code TEXT PRIMARY KEY, owner_id TEXT, kind TEXT, UNIQUE(owner_id))`);
assert.equal(ownerTableUnique.changed, true);
assert.doesNotMatch(ownerTableUnique.sql, /UNIQUE\s*\(owner_id\)/i);
const compoundOwnerUnique = removeOwnerUniqueConstraint(`CREATE TABLE currencies (owner_id TEXT, kind TEXT, UNIQUE(owner_id, kind))`);
assert.equal(compoundOwnerUnique.changed, false);
console.log("PASS currency owner UNIQUE migration helper");

const quotedOwnerUnique = removeOwnerUniqueConstraint(`CREATE TABLE currencies (code TEXT PRIMARY KEY, "owner_id" TEXT UNIQUE, kind TEXT)`);
assert.equal(quotedOwnerUnique.changed, true);
assert.doesNotMatch(quotedOwnerUnique.sql, /"owner_id"\s+TEXT\s+UNIQUE/i);


assert.equal(isCorrectCountryOwnerUniqueIndex("CREATE UNIQUE INDEX ux_currencies_owner_rp ON currencies(owner_id) WHERE owner_id IS NOT NULL AND COALESCE(kind,'rp')='rp'"), true);
assert.equal(isCorrectCountryOwnerUniqueIndex("CREATE UNIQUE INDEX ux_currencies_owner_rp ON currencies(owner_id)"), false);
assert.equal(isCorrectCountryOwnerUniqueIndex("CREATE UNIQUE INDEX ux_currencies_owner_rp ON currencies(owner_id) WHERE kind='union'"), false);
console.log("PASS country owner index must be partial for RP only, never global");


const namedColumnUnique = removeOwnerUniqueConstraint(`CREATE TABLE currencies (owner_id TEXT NOT NULL CONSTRAINT uq_owner UNIQUE ON CONFLICT ABORT, kind TEXT)`);
assert.equal(namedColumnUnique.changed, true);
assert.doesNotMatch(namedColumnUnique.sql, /CONSTRAINT\s+uq_owner\s+UNIQUE/i);
console.log("PASS named column-level owner UNIQUE migration");

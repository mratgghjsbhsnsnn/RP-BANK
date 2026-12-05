import test from "node:test";
import assert from "node:assert/strict";
import { expandCurrencyKindCheck, renameCurrenciesCreateSql, quoteSqlIdentifier } from "./currency-schema-compat.js";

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

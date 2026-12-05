// Compatibility helpers for legacy D1 currencies tables.
// Older deployments may have CHECK(kind IN (...)) constraints that predate union currencies.

export function expandCurrencyKindCheck(createSql) {
  const sql = String(createSql || "");
  const checkRe = /\bCHECK\s*\(/ig;
  let match;
  let output = "";
  let cursor = 0;
  let changed = false;
  let unsupported = false;

  while ((match = checkRe.exec(sql))) {
    const open = checkRe.lastIndex - 1;
    let depth = 1;
    let quote = null;
    let close = open + 1;
    for (; close < sql.length && depth > 0; close++) {
      const ch = sql[close];
      if (quote) {
        if (ch === quote) {
          if (sql[close + 1] === quote) { close++; continue; }
          quote = null;
        } else if (ch === "\\") close++;
        continue;
      }
      if (ch === "'" || ch === '"' || ch === "`") { quote = ch; continue; }
      if (ch === "[") { quote = "]"; continue; }
      if (ch === "(") depth++;
      else if (ch === ")") depth--;
    }
    if (depth !== 0) { unsupported = true; break; }
    const end = close;
    const body = sql.slice(open + 1, end - 1);
    if (!/\bkind\b/i.test(body) || /['"]union['"]/i.test(body)) continue;

    // SQLite accepts quoted identifiers (kind, "kind", `kind`, [kind]).
    // Allow whitespace and a trailing comma in legacy hand-written CHECK lists.
    const inMatch = body.match(/((?:"kind"|`kind`|\[kind\]|\bkind\b)\s+IN\s*\()([^()]*)\)/i);
    if (!inMatch) { unsupported = true; continue; }
    const values = inMatch[2].trim().replace(/,\s*$/, "");
    if (!values || !/^'[^']*'(?:\s*,\s*'[^']*')*$/i.test(values)) { unsupported = true; continue; }
    const replacement = `${inMatch[1]}${values},'union')`;
    const rewrittenBody = body.slice(0, inMatch.index) + replacement + body.slice(inMatch.index + inMatch[0].length);
    output += sql.slice(cursor, open + 1) + rewrittenBody + ")";
    cursor = end;
    checkRe.lastIndex = end;
    changed = true;
  }

  if (!changed) return { sql, changed: false, unsupported };
  output += sql.slice(cursor);
  return { sql: output, changed: true, unsupported };
}

export function renameCurrenciesCreateSql(createSql, replacement = "currencies_union_migration") {
  const sql = String(createSql || "");
  const renamed = sql.replace(
    /^(\s*CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?)(?:"currencies"|`currencies`|\[currencies\]|currencies)(?=\s|\()/i,
    `$1"${replacement}"`,
  );
  return renamed === sql ? null : renamed;
}


export function isCorrectCountryOwnerUniqueIndex(indexSql) {
  const normalized = String(indexSql || "").toLowerCase().replace(/["`\[\]\s]/g, "");
  return normalized.includes("oncurrencies(owner_id)whereowner_idisnotnullandcoalesce(kind,'rp')='rp'");
}

export function quoteSqlIdentifier(value) {
  return `"${String(value).replace(/"/g, '""')}"`;
}


// The RP system permits one country currency per owner, while union owners may
// create several union currencies. A legacy unconditional UNIQUE(owner_id)
// silently blocks every second currency type. Remove only a single-column
// owner_id UNIQUE constraint; compound constraints are left untouched.
export function removeOwnerUniqueConstraint(createSql) {
  const sql = String(createSql || "");
  const open = sql.indexOf("(");
  if (open < 0) return { sql, changed: false, unsupported: true };
  let depth = 1, quote = null, close = open + 1;
  for (; close < sql.length && depth > 0; close++) {
    const ch = sql[close];
    if (quote) {
      if (ch === quote) {
        if (sql[close + 1] === quote) { close++; continue; }
        quote = null;
      } else if (ch === "\\") close++;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`" ) { quote = ch; continue; }
    if (ch === "[") { quote = "]"; continue; }
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
  }
  if (depth !== 0) return { sql, changed: false, unsupported: true };
  const end = close - 1;
  const body = sql.slice(open + 1, end);
  const parts = [];
  let start = 0; depth = 0; quote = null;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (quote) {
      if (ch === quote) {
        if (body[i + 1] === quote) { i++; continue; }
        quote = null;
      } else if (ch === "\\") i++;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") { quote = ch; continue; }
    if (ch === "[") { quote = "]"; continue; }
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    else if (ch === "," && depth === 0) { parts.push(body.slice(start, i)); start = i + 1; }
  }
  parts.push(body.slice(start));
  const kept = [];
  let changed = false, unsupported = false;
  for (const part of parts) {
    const trimmed = part.trim();
    const tableUnique = /^(?:CONSTRAINT\s+[\w"`[\]]+\s+)?UNIQUE\s*\(\s*(?:"owner_id"|`owner_id`|\[owner_id\]|owner_id)\s*\)(?:\s+ON\s+CONFLICT\s+\w+)?$/i.test(trimmed);
    if (tableUnique) { changed = true; continue; }
    if (/^(?:"owner_id"|`owner_id`|\[owner_id\]|owner_id)(?=\s|$)/i.test(trimmed)) {
      let next = trimmed.replace(/\s+CONSTRAINT\s+[\w"`\[\]]+\s+UNIQUE\b(?:\s+ON\s+CONFLICT\s+\w+)?/i, "");
      next = next.replace(/\bUNIQUE\b(?:\s+ON\s+CONFLICT\s+\w+)?/i, "");
      if (next !== trimmed) { kept.push(next); changed = true; continue; }
    }
    if (/^CONSTRAINT\s+[\w"`[\]]+\s+UNIQUE\s*\(/i.test(trimmed) && /owner_id/i.test(trimmed)) unsupported = true;
    kept.push(part);
  }
  if (!changed) return { sql, changed: false, unsupported };
  const rewritten = sql.slice(0, open + 1) + kept.join(",") + sql.slice(end);
  return { sql: rewritten, changed: true, unsupported };
}

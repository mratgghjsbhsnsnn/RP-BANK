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

export function quoteSqlIdentifier(value) {
  return `"${String(value).replace(/"/g, '""')}"`;
}

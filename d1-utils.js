// Pure helpers for Cloudflare D1 request handling. Kept dependency-free so they
// can be tested without loading Discord.js or the bot runtime.
export function isReadOnlyD1(sql) {
  const source = String(sql ?? "").replace(/^(?:\s|--[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)+/g, "").trim();
  // Be deliberately conservative: WITH can contain writes, and most PRAGMA
  // statements mutate connection/database state. Only one known read-only
  // statement is eligible for automatic retry. A semicolon followed by more
  // SQL disables retry so a SELECT+WRITE string can never be replayed.
  const statement = source.replace(/;\s*$/, "").trim();
  if (statement.includes(";")) return false;
  return /^(?:select\b|explain\b|pragma\s+(?:table_info|table_xinfo|index_list|index_info|foreign_key_list|database_list)\b)/i.test(statement);
}

export function makeD1Error(message, {
  code = "D1_ERROR",
  httpStatus = null,
  details = null,
  outcomeUnknown = false,
  cause = null,
} = {}) {
  const error = new Error(String(message || "Cloudflare D1 request failed"), cause ? { cause } : undefined);
  error.name = "D1Error";
  error.code = code;
  error.httpStatus = httpStatus;
  error.details = details;
  error.outcomeUnknown = Boolean(outcomeUnknown);
  return error;
}

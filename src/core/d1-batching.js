// Keep multi-row D1 statements below SQLite/D1's bound-variable ceiling.
// Cloudflare D1 commonly enforces a 100-variable limit per prepared statement;
// reserve headroom so schema/query additions cannot push a batch over it.
export const D1_SAFE_BIND_VARIABLES = 90;

export function chunkD1Rows(rows, columnsPerRow, maxVariables = D1_SAFE_BIND_VARIABLES) {
  if (!Array.isArray(rows)) throw new TypeError("rows must be an array");
  if (!Number.isInteger(columnsPerRow) || columnsPerRow < 1) {
    throw new TypeError("columnsPerRow must be a positive integer");
  }
  if (!Number.isInteger(maxVariables) || maxVariables < columnsPerRow) {
    throw new RangeError("maxVariables must fit at least one complete row");
  }
  const rowsPerBatch = Math.max(1, Math.floor(maxVariables / columnsPerRow));
  const batches = [];
  for (let i = 0; i < rows.length; i += rowsPerBatch) {
    batches.push(rows.slice(i, i + rowsPerBatch));
  }
  return batches;
}

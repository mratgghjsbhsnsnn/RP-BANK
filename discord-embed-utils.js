// Small pure helpers for Discord embed field limits (field.value <= 1024, <= 25 fields/embed).
export function splitEmbedFieldValue(value, maxLength = 950) {
  const limit = Math.max(1, Math.min(1024, Math.floor(Number(maxLength) || 950)));
  let remaining = String(value ?? "");
  if (!remaining) return ["—"];
  const output = [];

  while (remaining.length > limit) {
    let splitAt = remaining.lastIndexOf("\n", limit - 1);
    if (splitAt < Math.floor(limit * 0.45)) splitAt = remaining.lastIndexOf(" ", limit - 1);
    // Keep the separator at the end of the preceding chunk so joining chunks
    // reconstructs the original text exactly (no lost spaces or newlines).
    const cut = splitAt >= Math.floor(limit * 0.45) ? splitAt + 1 : limit;
    output.push(remaining.slice(0, cut));
    remaining = remaining.slice(cut);
  }
  if (remaining) output.push(remaining);
  return output.length ? output : ["—"];
}

export function paginateEmbedFields(fields, {
  maxFieldLength = 950,
  maxFieldsPerPage = 5,
  maxTotalChars = 5300,
} = {}) {
  const normalized = [];
  for (const field of Array.isArray(fields) ? fields : []) {
    const name = String(field?.name || "ข้อมูล").slice(0, 256);
    const chunks = splitEmbedFieldValue(field?.value, maxFieldLength);
    chunks.forEach((value, index) => normalized.push({
      name: chunks.length > 1 ? `${name.slice(0, 220)} (ต่อ ${index + 1}/${chunks.length})` : name,
      value,
      inline: false,
    }));
  }

  const pages = [];
  let page = [], chars = 0;
  for (const field of normalized) {
    const fieldChars = field.name.length + field.value.length;
    if (page.length && (page.length >= maxFieldsPerPage || chars + fieldChars > maxTotalChars)) {
      pages.push(page);
      page = [];
      chars = 0;
    }
    page.push(field);
    chars += fieldChars;
  }
  if (page.length) pages.push(page);
  return pages;
}

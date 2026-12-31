// Pure routing helpers for the single world Forum and country threads.
const codeValue = value => String(value || "").trim().toUpperCase();

export function detectCountryFromTitle(title, countries = []) {
  const text = String(title || "").trim();
  if (!text) return null;
  const list = Array.isArray(countries) ? countries : [];
  // Exact country-code token: [ZRF], (ZRF), or ZRF | title.
  for (const country of list) {
    const code = codeValue(country.code);
    if (!code) continue;
    const escaped = code.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (new RegExp(`(^|[^A-Z0-9])${escaped}($|[^A-Z0-9])`, "i").test(text)) {
      return { ...country, code, source: "title" };
    }
  }
  // Country names are matched as full phrases; ambiguous matches are not auto-assigned.
  const matches = list.filter(country => [country.country, country.name].filter(Boolean).some(alias => {
    const value = String(alias).trim();
    return value.length >= 3 && text.toLocaleLowerCase().includes(value.toLocaleLowerCase());
  }));
  return matches.length === 1 ? { ...matches[0], code: codeValue(matches[0].code), source: "title" } : null;
}

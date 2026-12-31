/**
 * Split text into Discord-safe message pieces without dropping long lines.
 * Newlines are preferred boundaries; an individual oversized line is hard-split.
 */
export function splitDiscordText(value, maxLength = 1800) {
  const max = Math.max(1, Math.floor(Number(maxLength) || 1800));
  const input = String(value ?? "");
  if (!input) return [];

  const chunks = [];
  let current = "";
  const pushCurrent = () => {
    if (current) chunks.push(current);
    current = "";
  };

  for (const line of input.split("\n")) {
    if (line.length > max) {
      pushCurrent();
      for (let offset = 0; offset < line.length; offset += max) {
        chunks.push(line.slice(offset, offset + max));
      }
      continue;
    }

    const candidate = current ? `${current}\n${line}` : line;
    if (candidate.length > max) {
      pushCurrent();
      current = line;
    } else {
      current = candidate;
    }
  }

  pushCurrent();
  return chunks;
}

/** Split an embed list across messages to keep aggregate embed payloads small. */
export function splitDiscordEmbeds(embeds, maxEmbedsPerMessage = 1) {
  const list = Array.isArray(embeds) ? embeds.filter(Boolean) : [];
  const size = Math.max(1, Math.min(10, Math.floor(Number(maxEmbedsPerMessage) || 1)));
  const pages = [];
  for (let index = 0; index < list.length; index += size) pages.push(list.slice(index, index + size));
  return pages;
}

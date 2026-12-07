// Pure helpers shared by Ani message handling and tests.
export const messageKey = message => `${message.guildId}:${message.channelId}:${message.author.id}`;
export const stripAniMention = (content, botId) => String(content || "")
  .replace(new RegExp(`<@!?${String(botId).replace(/[^0-9]/g, "")}>`, "g"), " ")
  .replace(/\s{2,}/g, " ").trim();


// Discord does not render GitHub-flavoured Markdown tables. Convert table blocks
// into readable per-row sections while leaving fenced code examples untouched.
function splitMarkdownTableRow(line) {
  let value = String(line || '').trim();
  if (!value.includes('|')) return null;
  if (value.startsWith('|')) value = value.slice(1);
  if (value.endsWith('|') && !value.endsWith('\\|')) value = value.slice(0, -1);
  const placeholder = '\u0000ANI_ESCAPED_PIPE\u0000';
  return value.replace(/\\\|/g, placeholder).split('|')
    .map(cell => cell.replaceAll(placeholder, '|').trim());
}

function isMarkdownTableSeparator(cells) {
  return Array.isArray(cells) && cells.length >= 2 && cells.every(cell => /^:?-{3,}:?$/.test(cell));
}

export function discordSafeMarkdown(input) {
  const lines = String(input || '').replace(/\r\n?/g, '\n').split('\n');
  const output = [];
  let inFence = false;

  for (let index = 0; index < lines.length;) {
    const line = lines[index];
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      output.push(line);
      index += 1;
      continue;
    }
    if (inFence) {
      output.push(line);
      index += 1;
      continue;
    }

    const headers = splitMarkdownTableRow(line);
    const separator = splitMarkdownTableRow(lines[index + 1]);
    if (!headers || !isMarkdownTableSeparator(separator) || headers.length !== separator.length) {
      output.push(line);
      index += 1;
      continue;
    }

    const rows = [];
    let cursor = index + 2;
    while (cursor < lines.length) {
      const rowLine = lines[cursor];
      if (!rowLine.trim()) break;
      const cells = splitMarkdownTableRow(rowLine);
      if (!cells || cells.length !== headers.length) break;
      rows.push(cells);
      cursor += 1;
    }

    if (!rows.length) {
      output.push(line);
      index += 1;
      continue;
    }

    if (output.length && output.at(-1).trim()) output.push('');
    rows.forEach((cells, rowIndex) => {
      const title = cells[0] || `รายการ ${rowIndex + 1}`;
      const titleIsBold = /^\*\*.+\*\*$/.test(title);
      output.push(titleIsBold ? title : `**${title}**`);
      for (let cellIndex = 1; cellIndex < headers.length; cellIndex += 1) {
        const value = cells[cellIndex];
        if (!value) continue;
        const label = headers[cellIndex] || `รายละเอียด ${cellIndex}`;
        output.push(`- **${label}:** ${value}`);
      }
      if (rowIndex < rows.length - 1) output.push('');
    });
    index = cursor;
  }

  return output.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

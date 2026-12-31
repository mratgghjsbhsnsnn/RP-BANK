/**
 * Adaptive chunking for full-history AI review.
 * Every source character is retained; when all configured providers reject or time out
 * on a request, the same work is retried as smaller chronological pieces.
 */
function makePiece(items) {
  const list = [...items];
  return {
    items: list,
    story: list.map(item => String(item.text || "")).join("\n"),
    react: "",
    valid: new Set(list.map(item => Number(item.n)).filter(Number.isFinite)),
  };
}

function splitLongItem(item, maxChars) {
  const text = String(item?.text || "");
  if (text.length <= maxChars) return [item];
  const match = text.match(/^(#\d+\s+\[[^\]]*\]\s+\[[^\]]*\]\s+[^:]*:\s*)/);
  const prefix = match?.[1] || `#${Number(item.n) || "?"} [ข้อความต่อเนื่อง] `;
  const body = text.slice(prefix.length);
  const width = Math.max(500, maxChars - prefix.length - 28);
  const segments = [];
  for (let i = 0; i < body.length; i += width) segments.push(body.slice(i, i + width));
  return segments.map((segment, index) => ({
    ...item,
    text: `${prefix}[ส่วนต่อเนื่อง ${index + 1}/${segments.length}] ${segment}`,
  }));
}

export function chunkHistoricalItems(items, maxChars = 3200) {
  const limit = Math.max(900, Math.trunc(Number(maxChars) || 3200));
  const expanded = (items || []).flatMap(item => splitLongItem(item, limit));
  const groups = [];
  let current = [], length = 0;
  for (const item of expanded) {
    const size = String(item.text || "").length + 1;
    if (current.length && length + size > limit) {
      groups.push(makePiece(current));
      current = [];
      length = 0;
    }
    current.push(item);
    length += size;
  }
  if (current.length) groups.push(makePiece(current));
  return groups;
}

function canShrinkAfterFailure(error) {
  const message = String(error?.message || error || "");
  return /http_413|tokens per minute|request too large|prompt too large|context length|timed?\s*out|timeout|aborterror|schema_validation_error|truncated_completion|response_truncated_json/i.test(message);
}

function splitPiece(piece, minChars) {
  const items = Array.isArray(piece?.items) ? piece.items : [];
  if (items.length > 1) {
    const middle = Math.ceil(items.length / 2);
    return [makePiece(items.slice(0, middle)), makePiece(items.slice(middle))];
  }
  if (items.length !== 1) return null;
  const item = items[0];
  const text = String(item.text || "");
  if (text.length <= minChars * 2) return null;
  const match = text.match(/^(#\d+\s+\[[^\]]*\]\s+\[[^\]]*\]\s+[^:]*:\s*)/);
  const prefix = match?.[1] || `#${Number(item.n) || "?"} [ข้อความต่อเนื่อง] `;
  const body = text.slice(prefix.length);
  if (body.length <= minChars * 2) return null;
  const middle = Math.floor(body.length / 2);
  return [
    makePiece([{ ...item, text: `${prefix}[ส่วนต่อเนื่อง 1/2] ${body.slice(0, middle)}` }]),
    makePiece([{ ...item, text: `${prefix}[ส่วนต่อเนื่อง 2/2] ${body.slice(middle)}` }]),
  ];
}

/**
 * request(piece) must use the normal configured provider failover chain.
 * The helper only splits after every configured provider has failed the current piece.
 * It returns every successful leaf request with its own original message-ID allow-list.
 */
export async function requestHistoryAIPieceAdaptive(piece, request, {
  minChars = 850,
  maxDepth = 6,
  depth = 0,
  onSplit = null,
} = {}) {
  if (typeof request !== "function") throw new TypeError("request callback is required");
  try {
    const result = await request(piece, { depth });
    return [{ chunk: piece, result }];
  } catch (error) {
    // Do not multiply calls for missing keys, invalid credentials, daily quotas, or
    // unrelated application errors. Only size/TPM/timeout/response-complexity failures shrink.
    if (!canShrinkAfterFailure(error)) throw error;
    const children = depth < maxDepth ? splitPiece(piece, minChars) : null;
    if (!children) throw error;
    onSplit?.({ depth: depth + 1, beforeChars: String(piece.story || "").length,
      beforeMessages: piece.valid?.size || 0, afterChars: children.map(x => x.story.length) });
    const completed = [];
    // Sequential retries avoid multiplying TPM pressure on free-tier providers.
    for (const child of children) {
      completed.push(...await requestHistoryAIPieceAdaptive(child, request, {
        minChars, maxDepth, depth: depth + 1, onSplit,
      }));
    }
    return completed;
  }
}


/**
 * Expand persisted per-piece summaries and extracted issues into bounded documents.
 * This prevents a long history batch from being cut to the first 900 characters at finalization.
 * Legacy plain-text summaries are also split without dropping their tail.
 */
export function expandHistoryReviewDocuments(chunks) {
  const documents = [];
  for (const chunk of chunks || []) {
    const range = `ช่วง ${chunk.from_created_at || "?"} ถึง ${chunk.to_created_at || "?"}`;
    let payload = null;
    try {
      const parsed = JSON.parse(chunk.summary || "null");
      if (parsed?.format === "rpbank-history-batch-v1" && Array.isArray(parsed.batch_summaries)) payload = parsed;
    } catch {}

    if (payload) {
      const summaries = payload.batch_summaries.map(x => String(x || "").trim()).filter(Boolean);
      const summaryParts = [];
      summaries.forEach((summary, index) => {
        const parts = [];
        for (let offset = 0; offset < summary.length; offset += 1400) parts.push(summary.slice(offset, offset + 1400));
        parts.forEach((part, partIndex) => summaryParts.push(`สรุปย่อย ${index + 1}${parts.length > 1 ? ` (ส่วน ${partIndex + 1}/${parts.length})` : ""}: ${part}`));
      });
      for (let i = 0; i < summaryParts.length; i += 2) {
        documents.push(`${range} · สรุปข้อความย่อย ${i + 1}-${Math.min(i + 2, summaryParts.length)}:\n${summaryParts.slice(i, i + 2).join("\n")}`);
      }
    } else {
      const legacy = String(chunk.summary || "").trim();
      for (let i = 0; i < legacy.length; i += 1800) {
        documents.push(`${range} · สรุปเดิม:\n${legacy.slice(i, i + 1800)}`);
      }
    }

    let issues = [];
    try { issues = JSON.parse(chunk.issues_json || "[]"); } catch {}
    if (Array.isArray(issues) && issues.length) {
      const rows = [];
      for (const issue of issues) {
        const headline = String(issue?.headline || "ประเด็นไม่ระบุ");
        const detail = String(issue?.detail || issue?.news || "");
        const affected = Array.isArray(issue?.affected) ? issue.affected.map(x => String(x)).join(",") : "";
        const refs = Array.isArray(issue?.msgs) ? issue.msgs.map(Number).filter(Number.isFinite).map(x => `#${x}`).join(",") : "";
        const prefix = `- ${headline}${affected ? ` · ประเทศ ${affected}` : ""}${refs ? ` · ข้อความ ${refs}` : ""}`;
        if (!detail) rows.push(prefix);
        else for (let offset = 0; offset < detail.length; offset += 1400) {
          rows.push(`${prefix}${offset ? " (รายละเอียดต่อเนื่อง)" : ""}: ${detail.slice(offset, offset + 1400)}`);
        }
      }
      for (let i = 0; i < rows.length; i += 3) {
        documents.push(`${range} · ประเด็นที่สกัดจากข้อความต้นทาง:\n${rows.slice(i, i + 3).join("\n")}`);
      }
    }
    if ((!payload || !payload.batch_summaries.length) && !String(chunk.summary || "").trim() && (!Array.isArray(issues) || !issues.length)) {
      documents.push(`${range}: ไม่มีประเด็นที่ผ่านเกณฑ์ในชุดข้อความนี้`);
    }
  }
  return documents.length ? documents : ["ไม่พบข้อความที่สามารถอ่านได้จากแหล่งประวัติที่เข้าถึงได้"];
}

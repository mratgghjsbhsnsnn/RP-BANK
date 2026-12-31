// Pure helpers for collective union cooperation contracts.
const hasSide = (signer, side) => signer.side === side || signer.side === "both";
const clean = value => String(value ?? "").trim();

export function buildSignerRoster({ sourceMembers = [], targetMembers = [], targetOwnerId = null } = {}) {
  const roster = new Map();
  const add = (userId, side, country = "", memberCode = null, isOwner = false) => {
    const id = clean(userId);
    if (!id) return;
    const existing = roster.get(id);
    if (existing) {
      existing.side = existing.side === side ? existing.side : "both";
      existing.is_owner ||= Boolean(isOwner);
      if (country && (!existing.country || side === "source")) existing.country = String(country).slice(0, 80);
      if (memberCode && (!existing.member_code || side === "source")) existing.member_code = String(memberCode).trim().toUpperCase().slice(0, 12);
      return;
    }
    roster.set(id, {
      user_id: id,
      side,
      country: String(country || "").slice(0, 80),
      member_code: memberCode ? String(memberCode).trim().toUpperCase().slice(0, 12) : null,
      is_owner: isOwner ? 1 : 0,
    });
  };
  for (const member of sourceMembers) add(member.user_id, "source", member.country, member.member_code);
  for (const member of targetMembers) add(member.user_id, "target", member.country, member.member_code);
  if (targetOwnerId) add(targetOwnerId, "target", "ผู้แทนฝ่ายเป้าหมาย", null, true);
  return [...roster.values()];
}

/** Resolve an explicitly selected set of union member countries. Each token must identify exactly one member. */
export function selectSourceMembers(sourceMembers = [], input = "") {
  const tokens = String(input || "").split(/[,;\n]+/u).map(clean).filter(Boolean);
  if (!tokens.length) return { ok: false, reason: "selection_required", members: [], unknown: [] };
  if (tokens.length > 25) return { ok: false, reason: "selection_limit", members: [], unknown: [] };
  const selected = new Map();
  const unknown = [];
  for (const token of tokens) {
    const matches = sourceMembers.filter(member =>
      String(member.member_code || "").toUpperCase() === token.toUpperCase()
      || String(member.country || "").toLocaleLowerCase() === token.toLocaleLowerCase());
    const unique = [...new Map(matches.map(member => [String(member.user_id), member])).values()];
    if (unique.length !== 1) {
      unknown.push(token);
      continue;
    }
    selected.set(String(unique[0].user_id), unique[0]);
  }
  if (unknown.length) return { ok: false, reason: "unknown_members", members: [], unknown };
  return { ok: true, reason: "selected", members: [...selected.values()], unknown: [] };
}

export function decideSigner({ contractStatus, signerStatus, decision }) {
  if (contractStatus !== "pending") return { ok: false, reason: "contract_closed" };
  if (signerStatus !== "pending") return { ok: false, reason: "already_decided" };
  if (!(decision === "signed" || decision === "declined")) return { ok: false, reason: "invalid_decision" };
  return { ok: true, nextStatus: decision };
}

export function summarizeSigners(signers = []) {
  return signers.reduce((acc, signer) => {
    acc.total++;
    if (signer.status === "signed") acc.signed++;
    else if (signer.status === "declined") acc.declined++;
    else acc.pending++;
    return acc;
  }, { total: 0, signed: 0, declined: 0, pending: 0 });
}

export function beneficiaryCodes(signers = []) {
  return [...new Set(signers
    .filter(signer => hasSide(signer, "source") && signer.status === "signed" && signer.member_code)
    .map(signer => String(signer.member_code).trim().toUpperCase())
    .filter(Boolean))];
}

/**
 * all: every source member and counterparty must sign; one refusal ends the whole agreement.
 * selected: only invited source members are considered. A refusal removes that member's benefit,
 * while the treaty may activate for the source members who signed once every invite is decided
 * and all counterparty signers have signed. At expiry, pending source invites count as non-signers.
 */
export function collectiveOutcome(signers = [], scopeMode = "all", expired = false) {
  if (!signers.length) return "declined";
  const mode = scopeMode === "selected" ? "selected" : "all";
  if (mode === "all") {
    if (signers.some(s => s.status === "declined")) return "declined";
    if (signers.some(s => s.status !== "signed")) return expired ? "expired" : "pending";
    return "accepted";
  }
  const source = signers.filter(s => hasSide(s, "source"));
  const target = signers.filter(s => hasSide(s, "target"));
  if (!source.length || !target.length) return "declined";
  if (target.some(s => s.status === "declined")) return "declined";
  const sourceSigned = source.some(s => s.status === "signed");
  const sourcePending = source.some(s => s.status === "pending");
  const targetSigned = target.every(s => s.status === "signed");
  if (!sourceSigned && !sourcePending) return "declined";
  if (sourceSigned && targetSigned && (!sourcePending || expired)) return "accepted";
  return expired ? "expired" : "pending";
}

export function shouldRatify(signers = [], scopeMode = "all", expired = false) {
  return collectiveOutcome(signers, scopeMode, expired) === "accepted";
}

export const _test = { hasSide };

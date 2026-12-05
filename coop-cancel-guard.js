// Pure authorization/state checks for withdrawing a cooperation proposal.
export function coopCancellationDecision(proposal, currentOwnerId, actorId) {
  if (!proposal) return { ok: false, reason: "not_found" };
  if (proposal.status !== "pending") return { ok: false, reason: "not_pending" };
  if (!currentOwnerId || String(currentOwnerId) !== String(actorId)) return { ok: false, reason: "not_owner" };
  return { ok: true, reason: "allowed" };
}

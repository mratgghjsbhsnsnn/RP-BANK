// Centralized, ordered SQL plan for removing a currency and its dependent records.
// The currencies row is always deleted last so any failure leaves the primary row intact.
export function buildCurrencyPurgeStatements(code) {
  const C = `'${String(code ?? "").replace(/'/g, "''")}'`;
  return [
    `delete from rate_history where code=${C}`,
    `delete from analysis_log where code=${C}`,
    `delete from event_remedy_log where code=${C}`,
    `delete from rate_phases where code=${C}`,
    `delete from representatives where code=${C}`,
    `delete from union_members where union_code=${C}`,
    `delete from union_proposals where union_code=${C}`,
    `delete from unions where code=${C}`,
    `update union_members set member_code=null where member_code=${C}`,
    `delete from gold_state where code=${C}`,
    `delete from gold_log where code=${C}`,
    `delete from alerts where code=${C}`,
    `delete from pressure_log where code=${C}`,
    `delete from pressure_state where code=${C}`,
    `delete from pressures where code=${C}`,
    `delete from drift_state where code=${C}`,
    `delete from user_watch where code=${C}`,
    `delete from disputes where code=${C}`,
    `delete from currency_roles where code=${C}`,
    `delete from role_grants where code=${C}`,
    `update awb_events set status='expired' where code=${C} and status='pending'`,
    `update contracts set status='terminated' where code=${C} and status in ('pending','accepted')`,
    `update coop_proposals set status='cancelled', decided_at=datetime('now') where proposer_code=${C} or target_code=${C}`,
    `delete from trade_chat where deal_id in (select id from trade_deals where seller_code=${C} or buyer_code=${C})`,
    `delete from trade_deals where seller_code=${C} or buyer_code=${C}`,
    `delete from trade_listings where seller_code=${C}`,
    `delete from trade_events where actor_code=${C}`,
    `delete from currencies where code=${C}`,
  ];
}

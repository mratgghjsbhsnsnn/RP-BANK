// Dynamic macroeconomic network for RP-BANK.
// Builds relationships from live database records; no country/union codes are hard-coded.
// Domestic input-output links shape the size of cross-border spillovers. External links
// connect countries through unions, credit, cooperation, regions, trade and capital flows.
import { q, qBatch, sq } from "../core/lib.js";
import { clamp, codeOf, countryNode, unionNode, regionNode, parseNode,
  buildDomesticSectorGraph, domesticSectorMultiplier, propagateEconomicNetwork } from "./economic-network-core.js";
export { buildDomesticSectorGraph, domesticSectorMultiplier, propagateEconomicNetwork } from "./economic-network-core.js";

const num = value => Number.isFinite(Number(value)) ? String(+Number(value).toPrecision(12)) : "0";

const EVENT_MULTIPLIER = {
  public_spending: 0.78,
  commercial_investment: 1.0,
  trade: 0.76,
  cross_border_credit: 0.62,
  capital_transfer: 0.48,
  debt_repayment: 0.42,
  union_project: 0.86,
  union_policy: 0.72,
  aid: 0.68,
  crisis: 1.0,
  sanction: 0.88,
  economic_policy: 0.56,
};

function dynamicEdge(from, to, relation, weight, sourceRef, expires = null) {
  if (!from || !to || from === to) return null;
  return { from_node: from, to_node: to, relation, weight: clamp(weight, 0.01, 0.9), source_ref: sourceRef, expires_at: expires };
}

async function storeEdges(edges) {
  const valid = edges.filter(Boolean);
  if (!valid.length) return 0;
  const statements = valid.map(edge => `insert into economic_network_edges
    (from_node,to_node,relation,weight,source_ref,expires_at,active,updated_at)
    values (${sq(edge.from_node)},${sq(edge.to_node)},${sq(edge.relation)},${num(edge.weight)},${sq(edge.source_ref)},${edge.expires_at ? sq(edge.expires_at) : "NULL"},1,datetime('now'))
    on conflict(from_node,to_node,relation,source_ref) do update set weight=excluded.weight,expires_at=excluded.expires_at,active=1,updated_at=datetime('now');`);
  for (let offset = 0; offset < statements.length; offset += 150) await qBatch(statements.slice(offset, offset + 150));
  return valid.length;
}

let lastGraphSyncAt = 0;
/** Rebuilds the live graph from relations that already exist in RP-BANK's database. */
export async function syncEconomicNetworkEdges({ force = false } = {}) {
  if (!force && Date.now() - lastGraphSyncAt < 30000) return 0;
  const [unions, debts, coops, regions, economies] = await Promise.all([
    q(`select m.union_code,m.member_code,m.weight from union_members m
      join currencies u on u.code=m.union_code and u.kind='union'
      join economies e on e.code=m.member_code
      where m.status='active' and m.member_code is not null`),
    q(`select d.code as borrower,d.lender,d.principal,e.gdp as borrower_gdp,coalesce(l.kind,'rp') as lender_kind
      from econ_debts d join economies e on e.code=d.code
      left join currencies l on l.code=d.lender
      where d.status='active' and d.kind='country' and d.lender is not null`),
    q(`select c.proposer_code,c.target_code,c.impact_proposer,c.impact_target,
        coalesce(p.kind,'rp') as proposer_kind,coalesce(t.kind,'rp') as target_kind,'cooperation' as relation
      from coop_proposals c left join currencies p on p.code=c.proposer_code
      left join currencies t on t.code=c.target_code
      where c.status='accepted' and c.proposer_code<>c.target_code
      union all
      select c.source_union_code as proposer_code,c.target_code,0 as impact_proposer,0 as impact_target,
        'union' as proposer_kind,coalesce(t.kind,c.target_kind,'rp') as target_kind,'union_cooperation' as relation
      from union_cooperation_contracts c left join currencies t on t.code=c.target_code
      where c.status='accepted' and c.source_union_code<>c.target_code and coalesce(c.signing_scope,'all')='all'
      union all
      select s.member_code as proposer_code,c.target_code,0 as impact_proposer,0 as impact_target,
        'rp' as proposer_kind,coalesce(t.kind,c.target_kind,'rp') as target_kind,'union_cooperation_selected' as relation
      from union_cooperation_contracts c
      join union_cooperation_signers s on s.contract_id=c.id
      left join currencies t on t.code=c.target_code
      where c.status='accepted' and coalesce(c.signing_scope,'all')='selected'
        and s.status='signed' and s.side in ('source','both') and s.member_code is not null
        and c.source_union_code<>c.target_code`),
    q(`select cr.region_id,cr.code,coalesce(c.kind,'rp') as kind from currency_regions cr
      join currencies c on c.code=cr.code order by cr.region_id,cr.code`),
    q("select code,gdp from economies where gdp>0"),
  ]);
  const gdp = new Map(economies.map(row => [codeOf(row.code), Math.max(1, Number(row.gdp) || 1)]));
  const edges = [];
  for (const row of unions) {
    const union = unionNode(row.union_code), country = countryNode(row.member_code);
    const membership = clamp(Number(row.weight) || 1, 0.1, 3);
    const forward = clamp(0.42 + 0.06 * Math.log1p(membership), 0.35, 0.62);
    edges.push(dynamicEdge(union, country, "union_member", forward, `member:${row.union_code}:${row.member_code}`));
    edges.push(dynamicEdge(country, union, "union_member", forward * 0.82, `member:${row.union_code}:${row.member_code}:reverse`));
  }
  for (const row of debts) {
    const principalRatio = Number(row.principal || 0) / (gdp.get(codeOf(row.borrower)) || Number(row.borrower_gdp) || 1);
    const strength = clamp(0.18 + Math.sqrt(Math.max(0, principalRatio)) * 0.16, 0.18, 0.58);
    const lenderNode = row.lender_kind === "union" ? unionNode(row.lender) : countryNode(row.lender);
    const borrowerNode = countryNode(row.borrower);
    edges.push(dynamicEdge(lenderNode, borrowerNode, "foreign_credit", strength, `debt:${row.lender}:${row.borrower}`));
    edges.push(dynamicEdge(borrowerNode, lenderNode, "foreign_credit", strength * 0.78, `debt:${row.lender}:${row.borrower}:reverse`));
  }
  for (const row of coops) {
    const strength = clamp(0.22 + (Math.abs(Number(row.impact_proposer) || 0) + Math.abs(Number(row.impact_target) || 0)) * 0.015, 0.2, 0.5);
    const selectedUnionBeneficiary = row.relation === "union_cooperation_selected";
    const proposerNode = selectedUnionBeneficiary ? countryNode(row.proposer_code)
      : row.proposer_kind === "union" ? unionNode(row.proposer_code) : countryNode(row.proposer_code);
    const targetNode = row.target_kind === "union" ? unionNode(row.target_code) : countryNode(row.target_code);
    const relation = String(row.relation || "") .startsWith("union_cooperation") ? "union_cooperation" : "cooperation";
    const edgeWeight = selectedUnionBeneficiary ? clamp(strength * 0.92, 0.18, 0.46) : strength;
    edges.push(dynamicEdge(proposerNode, targetNode, relation, edgeWeight, `${relation}:${row.proposer_code}:${row.target_code}`));
    edges.push(dynamicEdge(targetNode, proposerNode, relation, edgeWeight, `${relation}:${row.proposer_code}:${row.target_code}:reverse`));
  }
  // Region nodes act as hubs (hyper-edges). This connects every currency in a region
  // without an O(n²) pairwise edge explosion or an arbitrary 80-country cutoff.
  for (const row of regions) {
    const region = regionNode(row.region_id);
    const member = row.kind === "union" ? unionNode(row.code) : countryNode(row.code);
    edges.push(dynamicEdge(member, region, "regional", 0.16, `region:${row.region_id}:${row.code}:in`));
    edges.push(dynamicEdge(region, member, "regional", 0.16, `region:${row.region_id}:${row.code}:out`));
  }
  await q("update economic_network_edges set active=0 where relation in ('union_member','foreign_credit','cooperation','union_cooperation','regional')");
  await storeEdges(edges);
  await q("update economic_network_edges set active=0 where expires_at is not null and expires_at<=datetime('now')");
  await q("delete from economic_network_edges where active=0 and expires_at is not null and expires_at<=datetime('now','-180 days')");
  lastGraphSyncAt = Date.now();
  return edges.filter(Boolean).length;
}

function eventRelation(type) {
  if (type === "trade") return "trade_flow";
  if (type === "cross_border_credit" || type === "debt_repayment") return "credit_flow";
  if (type === "commercial_investment") return "investment_flow";
  if (type === "capital_transfer" || type === "aid") return "capital_flow";
  return null;
}

async function nodeGdp(parsed) {
  if (!parsed) return 1;
  if (parsed.type === "country") {
    const row = (await q("select gdp from economies where code=?", [parsed.code]))[0];
    return Math.max(1, Number(row?.gdp) || 1);
  }
  if (parsed.type === "union") {
    const row = (await q(`select coalesce(sum(e.gdp),0) as gdp from union_members m
      join economies e on e.code=m.member_code where m.union_code=? and m.status='active'`, [parsed.code]))[0];
    return Math.max(1, Number(row?.gdp) || 1);
  }
  return 1;
}

async function linkEventCounterparties(event) {
  const source = parseNode(event.origin_node), target = parseNode(event.counterparty_node);
  const relation = eventRelation(event.event_type);
  if (!relation || !source || !target || !["country", "union"].includes(source.type) || !["country", "union"].includes(target.type)) return;
  const [sourceGdp, targetGdp] = await Promise.all([nodeGdp(source), nodeGdp(target)]);
  const base = Math.min(sourceGdp, targetGdp);
  const intensity = Math.sqrt(Math.max(0, Number(event.amount_usd) || 0) / base);
  const weight = clamp(0.18 + intensity * 0.12, 0.18, 0.68);
  const expires = "datetime('now','+120 days')";
  await qBatch([
    `insert into economic_network_edges (from_node,to_node,relation,weight,source_ref,expires_at,active,updated_at)
      values (${sq(event.origin_node)},${sq(event.counterparty_node)},${sq(relation)},${num(weight)},${sq(`event:${event.ref}`)},${expires},1,datetime('now'))
      on conflict(from_node,to_node,relation,source_ref) do update set weight=excluded.weight,expires_at=excluded.expires_at,active=1,updated_at=datetime('now');`,
    `insert into economic_network_edges (from_node,to_node,relation,weight,source_ref,expires_at,active,updated_at)
      values (${sq(event.counterparty_node)},${sq(event.origin_node)},${sq(relation)},${num(weight * 0.92)},${sq(`event:${event.ref}:reverse`)},${expires},1,datetime('now'))
      on conflict(from_node,to_node,relation,source_ref) do update set weight=excluded.weight,expires_at=excluded.expires_at,active=1,updated_at=datetime('now');`,
  ]);
}

async function applyNetworkEvent(event, { edges = null } = {}) {
  if (!event || event.status !== "pending") return { applied: false, duplicate: true, effects: 0 };
  const graphEdges = edges || (await q("select from_node,to_node,relation,weight,active from economic_network_edges where active=1"));
  const economies = await q("select code,gdp,pop,agri,ind,serv,unemp,stab,spend,money,a_edu,a_health,a_infra,a_welfare from economies where gdp>0");
  const roots = [event.origin_node, event.counterparty_node].filter(Boolean);
  const directCodes = roots.map(parseNode).filter(x => x?.type === "country").map(x => x.code);
  let requestedSkip = [];
  try { requestedSkip = JSON.parse(event.skip_codes_json || "[]"); } catch { requestedSkip = []; }
  const candidates = propagateEconomicNetwork({ roots, edges: graphEdges, economies, skipCodes: [...directCodes, ...requestedSkip], maxDepth: 5, attenuation: 0.66 });
  const amount = Math.max(0, Number(event.amount_usd) || 0);
  const polarity = clamp(event.polarity, -1, 1);
  const multiplier = EVENT_MULTIPLIER[event.event_type] || 0.5;
  const category = String(event.category || "other").toLowerCase();
  const effects = [];
  for (const target of candidates) {
    const gdp = Math.max(1, Number(target.economy.gdp) || 1);
    const domestic = domesticSectorMultiplier(target.economy, category);
    // Exposure is a simulated supply/finance/demand transmission, not a cash credit.
    // The 1.5%-of-GDP ceiling and logarithmic response prevent a single RP post dominating a country.
    const exposure = Math.min(gdp * 0.015, amount * target.weight * multiplier * domestic);
    const ratio = exposure / gdp;
    if (!(ratio > 0)) continue;
    const shockDelta = clamp(Math.sign(polarity) * Math.log1p(ratio) * 5.0, -0.18, 0.18);
    if (Math.abs(shockDelta) < 0.00001) continue;
    const detail = `${event.event_type}/${event.origin_node}${event.counterparty_node ? `↔${event.counterparty_node}` : ""} · ${category} · ระยะ ${target.depth} · น้ำหนัก ${target.weight.toFixed(3)} · ผลส่งผ่าน ${polarity < 0 ? "ลบ" : "บวก"}`.slice(0, 300);
    effects.push({ code: target.code, depth: target.depth, weight: target.weight, exposure, shockDelta, detail });
  }
  const statements = [];
  for (const effect of effects) {
    statements.push(`insert or ignore into economic_network_effects
      (ref,target_code,depth,weight,exposure_usd,shock_delta,detail,status)
      values (${sq(event.ref)},${sq(effect.code)},${effect.depth},${num(effect.weight)},${num(effect.exposure)},${num(effect.shockDelta)},${sq(effect.detail)},'pending');`);
  }
  if (effects.length) {
    statements.push(`update economies set shock=max(-8,min(8,coalesce(shock,0)+(select coalesce(sum(shock_delta),0) from economic_network_effects n where n.ref=${sq(event.ref)} and n.target_code=economies.code and n.status='pending')))
      where exists (select 1 from economic_network_effects n where n.ref=${sq(event.ref)} and n.target_code=economies.code and n.status='pending');`);
    statements.push(`insert into econ_log (code,kind,amount,detail)
      select target_code,'network_spillover',exposure_usd,detail from economic_network_effects where ref=${sq(event.ref)} and status='pending';`);
    statements.push(`update economic_network_effects set status='applied',applied_at=datetime('now') where ref=${sq(event.ref)} and status='pending';`);
  }
  statements.push(`update economic_network_events set status='applied',processed_at=datetime('now'),result_json=${sq(JSON.stringify({ effects: effects.length, targets: effects.map(x => x.code) }).slice(0, 4000))} where ref=${sq(event.ref)} and status='pending';`);
  await qBatch(statements);
  return { applied: true, effects: effects.length, targets: effects.map(x => x.code) };
}

/** SQL form for inserting an event in the same D1 batch as the source transaction. */
export function economicNetworkEventSql({
  ref, originType = "country", originCode, counterpartyType = "country", counterpartyCode = null,
  eventType = "economic_policy", category = "other", amountUsd = 0, polarity = 1,
  skipCodes = [], details = "",
} = {}) {
  const key = String(ref || "").trim().slice(0, 180);
  const sourceCode = codeOf(originCode);
  const targetCode = codeOf(counterpartyCode);
  const amount = Number(amountUsd);
  if (!key || !sourceCode || !Number.isFinite(amount) || amount < 0 || amount > 1e30) throw new Error("ข้อมูลเหตุการณ์เครือข่ายไม่ครบหรือจำนวนเงินไม่ถูกต้อง");
  const sourceNode = originType === "union" ? unionNode(sourceCode) : countryNode(sourceCode);
  const targetNode = targetCode ? (counterpartyType === "union" ? unionNode(targetCode) : countryNode(targetCode)) : null;
  const skips = Array.isArray(skipCodes) ? [...new Set(skipCodes.map(codeOf).filter(Boolean))] : [];
  return `insert or ignore into economic_network_events
    (ref,origin_node,counterparty_node,event_type,category,amount_usd,polarity,skip_codes_json,details,status)
    values (${sq(key)},${sq(sourceNode)},${targetNode ? sq(targetNode) : "NULL"},${sq(String(eventType || "economic_policy").slice(0,40))},${sq(String(category || "other").slice(0,40))},${num(amount)},${num(clamp(polarity,-1,1))},${sq(JSON.stringify(skips))},${sq(String(details || "").slice(0,500))},'pending');`;
}

/** Records a completed economic action and propagates only its second-order effects. */
export async function recordEconomicNetworkEvent({
  ref, originType = "country", originCode, counterpartyType = "country", counterpartyCode = null,
  eventType = "economic_policy", category = "other", amountUsd = 0, polarity = 1,
  skipCodes = [], details = "",
} = {}) {
  const key = String(ref || "").trim().slice(0, 180);
  const sourceCode = codeOf(originCode);
  const targetCode = codeOf(counterpartyCode);
  const amount = Number(amountUsd);
  if (!key || !sourceCode || !Number.isFinite(amount) || amount < 0 || amount > 1e30) return { ok: false, why: "ข้อมูลเหตุการณ์เครือข่ายไม่ครบหรือจำนวนเงินไม่ถูกต้อง" };
  await q(economicNetworkEventSql({ ref: key, originType, originCode: sourceCode, counterpartyType, counterpartyCode: targetCode,
    eventType, category, amountUsd: amount, polarity, skipCodes, details }));
  const event = (await q("select * from economic_network_events where ref=?", [key]))[0];
  if (!event || event.status !== "pending") return { ok: true, duplicate: true, ref: key };
  await linkEventCounterparties(event);
  await syncEconomicNetworkEdges();
  const result = await applyNetworkEvent(event);
  return { ok: true, ref: key, ...result };
}

/** Retries events left pending by a temporary database/network failure. */
export async function sweepEconomicNetworkEvents(limit = 30) {
  await syncEconomicNetworkEdges();
  const events = await q("select * from economic_network_events where status='pending' order by created_at,ref limit ?", [Math.max(1, Math.min(100, Number(limit) || 30))]);
  let applied = 0, failed = 0, effects = 0;
  const linkable = new Set();
  for (const event of events) {
    try { await linkEventCounterparties(event); linkable.add(event.ref); }
    catch (error) {
      failed++;
      console.error(`[economic-network] retry link ${event.ref}:`, error?.message || error);
    }
  }
  const edges = await q("select from_node,to_node,relation,weight,active from economic_network_edges where active=1");
  for (const event of events) {
    if (!linkable.has(event.ref)) continue;
    try {
      const result = await applyNetworkEvent(event, { edges });
      if (result.applied) { applied++; effects += result.effects || 0; }
    } catch (error) {
      failed++;
      console.error(`[economic-network] retry ${event.ref}:`, error?.message || error);
    }
  }
  return { due: events.length, applied, effects, failed };
}

export const economicNetworkNode = Object.freeze({ country: countryNode, union: unionNode });

// Pure graph primitives separated from database operations for deterministic testing.
export const clamp = (value, min, max) => Math.min(max, Math.max(min, Number(value) || 0));
export const codeOf = value => String(value || "").trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "").slice(0, 12);
export const countryNode = code => `country:${codeOf(code)}`;
export const unionNode = code => `union:${codeOf(code)}`;
export const regionNode = id => `region:${String(id ?? "").trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "_").slice(0, 48)}`;
export const parseNode = node => {
  const match = String(node || "").match(/^(country|union):([A-Z0-9_-]+)$/i);
  return match ? { type: match[1].toLowerCase(), code: codeOf(match[2]) } : null;
};


const CATEGORY_SEED = {
  infra: "infrastructure", infrastructure: "infrastructure",
  edu: "education", education: "education",
  health: "health", welfare: "welfare", defense: "government",
  agriculture: "agriculture", agri: "agriculture", industry: "industry", ind: "industry",
  services: "services", service: "services", finance: "finance", resources: "resources",
  trade: "export", capital: "capital_market", policy: "government", other: "services",
  transport: "logistics", energy: "energy", tourism: "tourism", construction: "construction",
  research: "innovation", technology: "innovation", tax: "taxation", housing: "housing",
};
const PRODUCTIVE = new Set(["agriculture", "industry", "services", "households", "labor"]);

/**
 * Creates an intra-country input/output graph. These are modeled transmission channels,
 * not separate legal entities or additional cash accounts.
 */
export function buildDomesticSectorGraph(economy = {}) {
  const parts = [Math.max(0, Number(economy.agri) || 0), Math.max(0, Number(economy.ind) || 0), Math.max(0, Number(economy.serv) || 0)];
  const total = parts.reduce((sum, value) => sum + value, 0) || 100;
  const [agri, industry, services] = parts.map(value => value / total);
  const spend = clamp(economy.spend ?? 25, 0, 100) / 100;
  const ratio = key => clamp(economy[key] ?? 0, 0, 100) / 100;
  const gdp = Math.max(1, Number(economy.gdp) || 1);
  const moneyDepth = clamp((Number(economy.money) || 0) / gdp, 0, 2) / 2;
  const labor = clamp(1 - (Number(economy.unemp) || 0) / 100, 0.2, 1);
  const sectorWeights = {
    agriculture: agri, industry, services, households: 1, labor,
    government: spend, finance: moneyDepth,
    infrastructure: spend * ratio("a_infra"), education: spend * ratio("a_edu"),
    health: spend * ratio("a_health"), welfare: spend * ratio("a_welfare"),
    resources: clamp(0.65 * agri + 0.35 * industry, 0, 1),
    energy: clamp(0.55 * industry + 0.20 * agri + 0.25 * services, 0, 1),
    logistics: clamp(0.35 * industry + 0.30 * services + 0.35 * agri, 0, 1),
    export: clamp(0.45 * industry + 0.35 * services + 0.20 * agri, 0, 1),
    import: clamp(0.30 * industry + 0.30 * services + 0.40 * agri, 0, 1),
    capital_market: moneyDepth,
    taxation: spend,
    innovation: clamp(0.55 * industry + 0.30 * services + 0.15 * agri, 0, 1),
    construction: spend * ratio("a_infra"),
    housing: clamp(0.35 * services + 0.30 * industry + 0.35 * labor, 0, 1),
    tourism: services,
  };
  const raw = [
    ["agriculture", "industry", 0.34], ["industry", "agriculture", 0.16],
    ["industry", "services", 0.30], ["services", "industry", 0.20],
    ["services", "agriculture", 0.14], ["agriculture", "households", 0.20],
    ["industry", "households", 0.19], ["services", "households", 0.24],
    ["households", "services", 0.22], ["households", "industry", 0.12],
    ["households", "agriculture", 0.10], ["resources", "industry", 0.30],
    ["government", "infrastructure", 0.24], ["government", "education", 0.18],
    ["government", "health", 0.16], ["government", "welfare", 0.16],
    ["infrastructure", "agriculture", 0.22], ["infrastructure", "industry", 0.26],
    ["infrastructure", "services", 0.25], ["education", "labor", 0.32],
    ["health", "labor", 0.24], ["welfare", "households", 0.28],
    ["labor", "agriculture", 0.12], ["labor", "industry", 0.18],
    ["labor", "services", 0.20], ["finance", "agriculture", 0.12],
    ["finance", "industry", 0.18], ["finance", "services", 0.22],
    ["finance", "households", 0.12],
    ["resources", "energy", 0.30], ["energy", "industry", 0.34],
    ["energy", "logistics", 0.20], ["energy", "households", 0.13],
    ["logistics", "agriculture", 0.24], ["logistics", "industry", 0.28],
    ["logistics", "services", 0.25], ["logistics", "export", 0.18],
    ["import", "industry", 0.24], ["import", "services", 0.19],
    ["import", "agriculture", 0.16], ["industry", "export", 0.26],
    ["services", "export", 0.22], ["agriculture", "export", 0.16],
    ["export", "finance", 0.16], ["export", "households", 0.15],
    ["taxation", "government", 0.24], ["government", "taxation", 0.12],
    ["taxation", "infrastructure", 0.15], ["taxation", "welfare", 0.13],
    ["education", "innovation", 0.28], ["innovation", "industry", 0.25],
    ["innovation", "services", 0.25], ["innovation", "agriculture", 0.12],
    ["infrastructure", "logistics", 0.30], ["construction", "infrastructure", 0.28],
    ["construction", "industry", 0.18], ["construction", "labor", 0.20],
    ["housing", "construction", 0.22], ["housing", "households", 0.22],
    ["tourism", "services", 0.30], ["tourism", "households", 0.15],
  ];
  const edges = raw.map(([from, to, weight]) => ({
    from, to,
    weight: clamp(weight * Math.sqrt(Math.max(0.02, sectorWeights[from]) * Math.max(0.02, sectorWeights[to])), 0.005, 0.4),
  }));
  return { sectorWeights, edges };
}

/** A bounded input/output multiplier based on the country's actual sector structure. */
export function domesticSectorMultiplier(economy = {}, category = "other") {
  const graph = buildDomesticSectorGraph(economy);
  const seed = CATEGORY_SEED[String(category || "other").toLowerCase()] || "services";
  let frontier = new Map([[seed, 1]]);
  const reached = new Map([[seed, 1]]);
  for (let depth = 0; depth < 3; depth++) {
    const next = new Map();
    for (const [node, strength] of frontier) {
      for (const edge of graph.edges) {
        if (edge.from !== node) continue;
        const value = strength * edge.weight;
        if (value > (next.get(edge.to) || 0)) next.set(edge.to, value);
      }
    }
    for (const [node, strength] of next) {
      if (strength > (reached.get(node) || 0)) reached.set(node, strength);
    }
    frontier = next;
    if (!frontier.size) break;
  }
  const productiveReach = [...reached].reduce((sum, [node, strength]) => sum + (PRODUCTIVE.has(node) ? strength : 0), 0);
  const laborQuality = graph.sectorWeights.labor;
  return clamp(0.82 + Math.min(0.35, productiveReach * 0.22) + (laborQuality - 0.75) * 0.12, 0.72, 1.25);
}

/** Multi-hop graph walk. The strongest available route wins, so loops cannot multiply effects. */
export function propagateEconomicNetwork({ roots = [], edges = [], economies = [], skipCodes = [], maxDepth = 3, attenuation = 0.66 } = {}) {
  const adjacency = new Map();
  for (const edge of edges) {
    if (edge.active === 0 || edge.active === false) continue;
    const from = String(edge.from_node || edge.from || "");
    const to = String(edge.to_node || edge.to || "");
    const weight = clamp(edge.weight, 0, 1);
    if (!from || !to || from === to || weight <= 0) continue;
    if (!adjacency.has(from)) adjacency.set(from, []);
    adjacency.get(from).push({ node: to, weight });
  }
  const best = new Map(), depthOf = new Map(), queue = [];
  for (const item of roots) {
    const node = typeof item === "string" ? item : item.node;
    const weight = typeof item === "string" ? 1 : clamp(item.weight ?? 1, 0, 1);
    if (!node || weight <= 0 || weight <= (best.get(node) || 0)) continue;
    best.set(node, weight); depthOf.set(node, 0); queue.push({ node, weight, depth: 0 });
  }
  for (let cursor = 0; cursor < queue.length; cursor++) {
    const current = queue[cursor];
    if (current.depth >= Math.max(1, Math.min(5, Number(maxDepth) || 3))) continue;
    for (const edge of adjacency.get(current.node) || []) {
      const weight = current.weight * edge.weight * Math.pow(clamp(attenuation, 0.1, 0.95), current.depth);
      if (weight < 0.004 || weight <= (best.get(edge.node) || 0) + 1e-9) continue;
      best.set(edge.node, weight);
      depthOf.set(edge.node, current.depth + 1);
      queue.push({ node: edge.node, weight, depth: current.depth + 1 });
    }
  }
  const economyMap = new Map(economies.map(row => [codeOf(row.code), row]));
  const blocked = new Set((Array.isArray(skipCodes) ? skipCodes : []).map(codeOf));
  const rootCodes = new Set(roots.map(item => parseNode(typeof item === "string" ? item : item.node)).filter(Boolean).filter(x => x.type === "country").map(x => x.code));
  const out = [];
  for (const [node, weight] of best) {
    const parsed = parseNode(node);
    if (!parsed || parsed.type !== "country" || rootCodes.has(parsed.code) || blocked.has(parsed.code)) continue;
    const economy = economyMap.get(parsed.code);
    if (!economy || !(Number(economy.gdp) > 0)) continue;
    out.push({ code: parsed.code, depth: depthOf.get(node) || 1, weight, economy });
  }
  return out.sort((a, b) => b.weight - a.weight || a.code.localeCompare(b.code));
}


// ตัวเลือก "สกุลเงินเป้าหมาย" กลางที่ทุกคำสั่งใช้ร่วมกัน
//   THB            สกุลเดียว            THB,JPY หรือ THB JPY   หลายสกุล
//   ALL / *        ทุกสกุลตามขอบเขตของคำสั่ง   RP / UNION / REAL / GOLD  ตามประเภท   MINE  สกุลเงินของผู้ใช้
//   ALL -THB       ทั้งหมดยกเว้น THB (ใส่ - หรือ ! นำหน้าเพื่อยกเว้น)
// อ่านฐานข้อมูลเพียงหนึ่งคำสั่งต่อการเรียก และคืนแถวข้อมูลสกุลเงินพร้อมใช้ เพื่อไม่ให้แต่ละคำสั่งต้อง query ซ้ำทีละสกุล
import { q } from "../core/lib.js";

const KIND_KW = { RP: "rp", UNION: "union", REAL: "real", GOLD: "gold" };
const KW_TH = { ALL: "ทุกสกุลเงิน", RP: "โลกโรลเพลย์", UNION: "สกุลเงินรวม", REAL: "สกุลเงินจริง", MINE: "ของท่าน" };
export const HELP = "รหัสสกุลเงิน เลือกหลายสกุลได้ เช่น THB,JPY หรือ ALL, RP, UNION (ใส่ - เพื่อยกเว้น)";
export const multiOpt = (required = false, desc = HELP) => o => o.setName("code").setDescription(desc).setRequired(required).setAutocomplete(true);

export async function resolveTargets(input, { all = ["rp", "union"], allow = ["rp", "union", "real", "gold"], userId = null, emptyMeansAll = false } = {}) {
  const tokens = String(input || "").split(/[\s,;]+/).filter(Boolean).map(t => t.toUpperCase());
  if (!tokens.length) { if (!emptyMeansAll) return { rows: [], missing: [], blocked: [], empty: true, keyword: false }; tokens.push("ALL"); }
  const rows = await q("select code,name,country,rate,owner_id,locked,case when code='USD' then 'base' else coalesce(kind,'rp') end as kind from currencies order by code");
  const byCode = new Map(rows.map(r => [r.code, r]));
  const inc = new Map(), exc = new Set(), missing = [], blocked = [];
  let keyword = false;
  const expand = t => t === "ALL" || t === "*" || t === "ทั้งหมด" ? rows.filter(r => all.includes(r.kind))
    : KIND_KW[t] ? rows.filter(r => r.kind === KIND_KW[t] && allow.includes(r.kind))
    : t === "MINE" ? rows.filter(r => r.owner_id && r.owner_id === userId && allow.includes(r.kind)) : null;
  for (let t of tokens) {
    const neg = t[0] === "-" || t[0] === "!";
    if (neg) t = t.slice(1);
    const set = expand(t);
    if (set) { keyword = true; for (const r of set) neg ? exc.add(r.code) : inc.set(r.code, r); continue; }
    const r = /^[A-Z]{3}$/.test(t) ? byCode.get(t) : null;
    if (!r) { missing.push(t); continue; }
    if (!allow.includes(r.kind)) { blocked.push(t); continue; }
    neg ? exc.add(t) : inc.set(t, r);
  }
  return { rows: [...inc.values()].filter(r => !exc.has(r.code)), missing, blocked, empty: false, keyword };
}
export const problems = r => [r.missing.length ? `ไม่พบสกุลเงิน: ${r.missing.join(", ")}` : "", r.blocked.length ? `คำสั่งนี้ไม่รองรับสกุลเงิน: ${r.blocked.join(", ")}` : ""].filter(Boolean).join(" · ");
export const labelOf = (r, input) => r.rows.length === 1 ? r.rows[0].code : r.keyword && /^\s*(all|\*|ทั้งหมด)\s*$/i.test(input || "all") ? `ทุกสกุลเงิน (${r.rows.length})` : `${r.rows.length} สกุลเงิน`;

// ---------- แนะนำรหัสอัตโนมัติ (รองรับการพิมพ์ต่อหลายสกุล) ----------
const ac = { t: 0, rows: [] };
export async function autocomplete(i) {
  try {
    if (Date.now() - ac.t > 30000) { ac.rows = await q("select code,name,country from currencies where code!='USD' order by code"); ac.t = Date.now(); }
    const v = String(i.options.getFocused() ?? ""), m = v.match(/^([\s\S]*?)([^\s,;]*)$/), head = m[1], neg = /^[-!]/.test(m[2]) ? m[2][0] : "", L = m[2].replace(/^[-!]/, "").toUpperCase();
    const kw = L.length <= 5 ? Object.keys(KW_TH).filter(k => k.startsWith(L)).map(k => [k, `${k} · ${KW_TH[k]}`]) : [];
    const cs = ac.rows.filter(r => !L || r.code.startsWith(L) || (r.name || "").toUpperCase().includes(L) || (r.country || "").toUpperCase().includes(L)).slice(0, 25).map(r => [r.code, `${r.code} · ${r.name}`]);
    await i.respond([...kw, ...cs].slice(0, 25).map(([val, name]) => ({ name: (head + neg + name).slice(0, 100), value: (head + neg + val).slice(0, 100) })));
  } catch { await i.respond([]).catch(() => {}); }
}
export const invalidateCache = () => { ac.t = 0; };

// นโยบายคำสั่งสำหรับ /agent (ฟังก์ชันล้วน ทดสอบได้)
// Agent เรียกคำสั่งของบอท "แทนผู้ใช้" ผ่านตัวจัดการเดียวกับที่ผู้ใช้พิมพ์เอง ด้วยสิทธิ์ของผู้ใช้คนนั้น ไม่มีสิทธิ์เหนือกว่า
//   read    อ่านอย่างเดียว              -> ทำทันที
//   safe    ปรับค่าส่วนตัวผลกระทบต่ำ    -> ทำทันทีเมื่อผู้ใช้เปิดโหมด auto ไม่เช่นนั้นรออนุมัติ
//   danger  เงิน/ความเป็นเจ้าของ/สัญญา/ประกาศ/คำสั่งที่ไม่รู้จัก -> รออนุมัติจากผู้ใช้ทุกครั้ง
//   blocked คำสั่งผู้ดูแลระบบ ความลับ และ /agent เอง -> ไม่ทำเลย แม้ผู้ใช้จะเป็นแอดมิน (แอดมินพิมพ์คำสั่งเองได้)
import { ADMIN_ONLY_COMMANDS } from "../discord/command-visibility.js";

const ALL = "*";
const BLOCKED_COMMANDS = new Set([...ADMIN_ONLY_COMMANDS, "agent", "ผู้ช่วย", "serveradmin", "web", "test", "reanalyze", "editlog"]);
const BLOCKED_PATHS = new Set(["audit run", "audit rollback", "audit deleterun", "economy admin", "mineral set", "mineral update", "mineral settings",
  "rest list", "rest revoke", "rest settings"]);

const READ = {
  help: ALL, rate: ALL, market: ALL, convert: ALL, events: ALL, situation: ALL, currencies: ALL, top: ALL, history: ALL, compare: ALL,
  phases: ALL, news: ALL, status: ALL, export: ALL, whatif: ALL, permcheck: ALL, anijintime: ALL, terms: ALL, mycurrency: ALL, dealterms: ALL,
  gold: ["price", "market", "history"], mineral: ["price", "history"], watchlist: ["show"], alert: ["list"], rep: ["list"],
  region: ["list", "mine"], economy: ["overview", "rate", "loans", "top", "compare", "history", "treasury", "world"],
  treasury: ["report", "world", "mine", "ledger", "status"], trade: ["portfolio", "history", "leaderboard", "rules"],
  coop: ["view", "list"], dispute: ["mine", "list"], worldbank: ["score", "report"], commerce: ["list", "view", "mine", "deals", "deal", "stats"],
  attack: ["preview", "odds", "status", "history", "stats"], rest: ["status"], audit: ["code", "why"], "union-agreement": ["list"],
  union: ["info", "list", "cohesion", "votes", "member list", "treasury info", "treasury ledger", "treasury source-list", "treasury fee-status"],
};
const SAFE = {
  watchlist: ["add", "remove"], alert: ["add", "remove"], notify: ALL, rest: ["start", "end"],
  mineral: ["analyze", "create", "edit", "delete"], region: ["pick"], dispute: ["submit"],
};

const matches = (table, command, path) => {
  const rule = table[command];
  return rule === ALL || (Array.isArray(rule) && rule.includes(path));
};

/** ระดับความเสี่ยงของ "คำสั่ง กลุ่ม คำสั่งย่อย" ที่ไม่รู้จักถือเป็น danger (ต้องอนุมัติ) */
export function classify(command, group = null, sub = null) {
  const name = String(command || "").toLowerCase();
  const path = [group, sub].filter(Boolean).join(" ");
  if (BLOCKED_COMMANDS.has(name) || BLOCKED_PATHS.has([name, path].filter(Boolean).join(" "))) return "blocked";
  if (matches(READ, name, path)) return "read";
  if (matches(SAFE, name, path)) return "safe";
  return "danger";
}

/** ต้องรออนุมัติหรือไม่ ตามระดับและโหมดของผู้ใช้ (ask | auto) */
export function needsApproval(level, autonomy = "ask") {
  if (level === "read") return false;
  if (level === "safe") return autonomy !== "auto";
  return true;
}

// ---------- แค็ตตาล็อกคำสั่งจาก JSON ที่ลงทะเบียนกับ Discord ----------
const T = { SUB: 1, GROUP: 2, STRING: 3, INTEGER: 4, BOOLEAN: 5, USER: 6, CHANNEL: 7, ROLE: 8, MENTION: 9, NUMBER: 10, ATTACH: 11 };
const TYPE_NAME = { 3: "string", 4: "integer", 5: "boolean", 6: "user (Discord ID หรือ @mention)", 10: "number", 7: "channel", 8: "role", 9: "mentionable", 11: "attachment" };
const short = (s, n = 90) => String(s || "").replace(/\s+/g, " ").trim().slice(0, n);

const optionInfo = o => ({
  name: o.name, type: o.type, typeName: TYPE_NAME[o.type] || "unknown", required: !!o.required, description: short(o.description, 110),
  ...(o.choices?.length ? { choices: o.choices.map(c => ({ name: short(c.name, 40), value: c.value })) } : {}),
  ...(o.min_value != null ? { min: o.min_value } : {}), ...(o.max_value != null ? { max: o.max_value } : {}),
  ...(o.min_length != null ? { minLength: o.min_length } : {}), ...(o.max_length != null ? { maxLength: o.max_length } : {}),
});

/** commandsJson: อาร์เรย์ของ SlashCommandBuilder.toJSON() -> Map(ชื่อคำสั่ง -> โครงสร้าง) */
export function buildCatalog(commandsJson) {
  const catalog = new Map();
  for (const c of commandsJson || []) {
    const entry = { name: c.name, description: short(c.description), paths: new Map() };
    const top = c.options || [];
    if (!top.some(o => o.type === T.SUB || o.type === T.GROUP)) entry.paths.set("", { group: null, sub: null, description: entry.description, options: top.map(optionInfo) });
    for (const o of top) {
      if (o.type === T.SUB) entry.paths.set(o.name, { group: null, sub: o.name, description: short(o.description), options: (o.options || []).map(optionInfo) });
      if (o.type === T.GROUP) for (const s of o.options || []) entry.paths.set(`${o.name} ${s.name}`, { group: o.name, sub: s.name, description: short(s.description), options: (s.options || []).map(optionInfo) });
    }
    catalog.set(c.name, entry);
  }
  return catalog;
}

const pathLabel = (name, p) => [name, p.group, p.sub].filter(Boolean).join(" ");

/** รายการสำหรับให้โมเดลค้นหา: ไม่มี query = ชื่อคำสั่งหลักทั้งหมด (ไม่รวม blocked) มี query = คำสั่งย่อยที่ตรงคำค้น */
export function listCommands(catalog, query = "") {
  const terms = String(query || "").toLowerCase().split(/\s+/).filter(Boolean);
  const out = [];
  for (const [name, entry] of catalog) {
    if (!terms.length) {
      const levels = [...entry.paths.values()].map(p => classify(name, p.group, p.sub));
      if (levels.every(l => l === "blocked")) continue;
      out.push({ command: name, description: entry.description, subcommands: [...entry.paths.keys()].filter(Boolean).length || undefined });
      continue;
    }
    for (const [key, p] of entry.paths) {
      const level = classify(name, p.group, p.sub);
      if (level === "blocked") continue;
      const hay = `${pathLabel(name, p)} ${p.description} ${entry.description}`.toLowerCase();
      if (terms.every(t => hay.includes(t))) out.push({ command: pathLabel(name, p), description: p.description, access: level });
      if (out.length >= 25) return out;
    }
  }
  return out.slice(0, terms.length ? 25 : 120);
}

/** ตัดข้อความ "union member add" เป็น { name, key } โดยจับคู่เส้นทางที่ยาวที่สุดที่มีอยู่จริง */
export function parseCommandPath(catalog, text) {
  const tokens = String(text || "").trim().replace(/^\/+/, "").toLowerCase().split(/\s+/).filter(Boolean);
  const name = tokens[0];
  const entry = catalog.get(name) || [...catalog.values()].find(e => e.name.toLowerCase() === name);
  if (!entry) return null;
  const rest = tokens.slice(1);
  for (let n = Math.min(2, rest.length); n >= 0; n--) {
    const key = rest.slice(0, n).join(" ");
    if (entry.paths.has(key)) return { entry, key, path: entry.paths.get(key), extra: rest.slice(n) };
  }
  return { entry, key: null, path: null, extra: rest };
}

export function describeCommand(catalog, text) {
  const parsed = parseCommandPath(catalog, text);
  if (!parsed) return { found: false, error: "ไม่พบคำสั่งนี้ ใช้ list_commands เพื่อค้นหา" };
  const { entry, path } = parsed;
  if (!path) {
    const subs = [...entry.paths.entries()].filter(([k]) => k).map(([k, p]) => ({ command: pathLabel(entry.name, p), description: p.description, access: classify(entry.name, p.group, p.sub) })).filter(s => s.access !== "blocked");
    return subs.length ? { found: true, command: entry.name, description: entry.description, needs_subcommand: true, subcommands: subs.slice(0, 40) }
      : { found: false, error: "คำสั่งนี้ไม่เปิดให้ Agent ใช้ (สงวนไว้ให้ผู้ใช้พิมพ์เองหรือผู้ดูแลระบบ)" };
  }
  const access = classify(entry.name, path.group, path.sub);
  if (access === "blocked") return { found: false, error: "คำสั่งนี้ไม่เปิดให้ Agent ใช้ (สงวนไว้ให้ผู้ใช้พิมพ์เองหรือผู้ดูแลระบบ)" };
  return { found: true, command: pathLabel(entry.name, path), description: path.description, access, options: path.options.map(({ type, ...o }) => o),
    approval: access === "read" ? "ไม่ต้องอนุมัติ" : access === "safe" ? "ทำทันทีเมื่อผู้ใช้เปิดโหมด auto ไม่เช่นนั้นรออนุมัติ" : "ต้องรอผู้ใช้กดอนุมัติทุกครั้ง" };
}

const SNOWFLAKE = /^\d{17,20}$/;
const userId = v => String(v ?? "").trim().replace(/^<@!?(\d{17,20})>$/, "$1");

function coerce(def, raw) {
  const v = typeof raw === "string" ? raw.trim() : raw;
  switch (def.type) {
    case T.STRING: {
      const s = String(v ?? "");
      if (def.minLength != null && s.length < def.minLength) return { error: `ยาวอย่างน้อย ${def.minLength} ตัวอักษร` };
      if (def.maxLength != null && s.length > def.maxLength) return { error: `ยาวเกิน ${def.maxLength} ตัวอักษร` };
      return { value: s };
    }
    case T.INTEGER: case T.NUMBER: {
      const n = typeof v === "number" ? v : Number(String(v).replace(/,/g, ""));
      if (!Number.isFinite(n) || (def.type === T.INTEGER && !Number.isInteger(n))) return { error: def.type === T.INTEGER ? "ต้องเป็นจำนวนเต็ม" : "ต้องเป็นตัวเลข" };
      if (def.min != null && n < def.min) return { error: `ต้องไม่น้อยกว่า ${def.min}` };
      if (def.max != null && n > def.max) return { error: `ต้องไม่เกิน ${def.max}` };
      return { value: n };
    }
    case T.BOOLEAN: {
      if (typeof v === "boolean") return { value: v };
      if (/^(true|yes|y|1|เปิด|ใช่)$/i.test(String(v))) return { value: true };
      if (/^(false|no|n|0|ปิด|ไม่)$/i.test(String(v))) return { value: false };
      return { error: "ต้องเป็น true หรือ false" };
    }
    case T.USER: { const id = userId(v); return SNOWFLAKE.test(id) ? { value: id } : { error: "ต้องเป็น Discord user ID (ตัวเลข 17-20 หลัก) หรือ @mention" }; }
    default: return { error: `ตัวเลือกชนิด ${def.typeName} ใช้ผ่าน Agent ไม่ได้ ให้ผู้ใช้พิมพ์คำสั่งเอง` };
  }
}

/**
 * ตรวจและแปลงการเรียกคำสั่งจากโมเดล: { command: "economy overview", options: [{name,value}] }
 * คืน { ok, level, call: { command, group, subcommand, options: [{name,type,value}] }, display } หรือ { ok:false, error }
 */
export function prepareCall(catalog, { command, options = [] } = {}) {
  const parsed = parseCommandPath(catalog, command);
  if (!parsed) return { ok: false, error: "ไม่พบคำสั่งนี้ ใช้ list_commands เพื่อค้นหา" };
  if (!parsed.path) return { ok: false, error: `ต้องระบุคำสั่งย่อย ใช้ describe_command ดูรายการของ /${parsed.entry.name}` };
  if (parsed.extra.length) return { ok: false, error: `ข้อความหลังชื่อคำสั่งไม่ใช่คำสั่งย่อย (${parsed.extra.join(" ")}) ใส่ค่าในช่อง options เท่านั้น` };
  const { entry, path } = parsed;
  const level = classify(entry.name, path.group, path.sub);
  if (level === "blocked") return { ok: false, error: "คำสั่งนี้ไม่เปิดให้ Agent ใช้ (สงวนไว้ให้ผู้ใช้พิมพ์เองหรือผู้ดูแลระบบ)" };
  const pairs = Array.isArray(options) ? options : Object.entries(options && typeof options === "object" ? options : {}).map(([name, value]) => ({ name, value }));
  const defs = new Map(path.options.map(o => [o.name, o]));
  const values = [], seen = new Set();
  for (const pair of pairs) {
    const name = String(pair?.name ?? "").trim();
    const def = defs.get(name);
    if (!def) return { ok: false, error: `ไม่มีตัวเลือก "${name}" ในคำสั่งนี้ (มี: ${[...defs.keys()].join(", ") || "ไม่มี"})` };
    if (seen.has(name)) return { ok: false, error: `ตัวเลือก "${name}" ซ้ำ` };
    seen.add(name);
    const c = coerce(def, pair.value);
    if (c.error) return { ok: false, error: `ตัวเลือก "${name}": ${c.error}` };
    if (def.choices && !def.choices.some(ch => String(ch.value) === String(c.value))) return { ok: false, error: `ตัวเลือก "${name}" ต้องเป็นหนึ่งใน: ${def.choices.map(ch => ch.value).join(", ")}` };
    values.push({ name, type: def.type, value: c.value });
  }
  const missing = path.options.filter(o => o.required && !seen.has(o.name)).map(o => o.name);
  if (missing.length) return { ok: false, error: `ขาดตัวเลือกที่จำเป็น: ${missing.join(", ")}` };
  const call = { command: entry.name, group: path.group, subcommand: path.sub, options: values };
  const shown = values.map(v => `${v.name}:${typeof v.value === "string" && v.type === T.USER ? `<@${v.value}>` : String(v.value).slice(0, 80)}`).join(" ");
  return { ok: true, level, call, display: `/${pathLabel(entry.name, path)}${shown ? " " + shown : ""}` };
}

export const _agentPolicyTest = { BLOCKED_COMMANDS, BLOCKED_PATHS, READ, SAFE, T };

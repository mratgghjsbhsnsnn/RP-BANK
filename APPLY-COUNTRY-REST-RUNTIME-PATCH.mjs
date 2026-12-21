/**
 * RP-BANK 5.0.66 — runtime integration for full country-time freeze.
 * Run once from the RP-BANK project root:
 *   node APPLY-COUNTRY-REST-RUNTIME-PATCH.mjs
 * The script is idempotent. It refuses to write unless every expected anchor is found.
 */
import { readFileSync, writeFileSync } from "node:fs";

const changes = new Map();
function load(file) {
  if (!changes.has(file)) changes.set(file, readFileSync(file, "utf8"));
  return changes.get(file);
}
function save(file, value) { changes.set(file, value); }
function patch(file, label, anchor, replacement, sentinel = null) {
  let source = load(file);
  if (sentinel && source.includes(sentinel)) return;
  if (typeof anchor === "string") {
    const count = source.split(anchor).length - 1;
    if (count !== 1) throw new Error(`${file}: expected one anchor for ${label}, found ${count}`);
    source = source.replace(anchor, replacement);
  } else {
    const matches = [...source.matchAll(anchor)];
    if (matches.length !== 1) throw new Error(`${file}: expected one regex anchor for ${label}, found ${matches.length}`);
    source = source.replace(anchor, replacement);
  }
  save(file, source);
}

// ----- economy.js -----
patch("economy.js", "import rest module",
  'import { recordEconomicNetworkEvent, economicNetworkEventSql, sweepEconomicNetworkEvents } from "./economic-network.js";\n',
  'import { recordEconomicNetworkEvent, economicNetworkEventSql, sweepEconomicNetworkEvents } from "./economic-network.js";\nimport * as rest from "./rest.js";\n',
  'import * as rest from "./rest.js";');
patch("economy.js", "skip frozen country in quarter cycles",
  '    const priorDay = await getMeta("eco_day");\n    const es = await q("select * from economies");',
  '    const priorDay = await getMeta("eco_day");\n    const frozenCodes = await rest.frozenCodesNow();\n    const es = (await q("select * from economies")).filter(row => !frozenCodes.has(String(row.code).toUpperCase()));',
  'const frozenCodes = await rest.frozenCodesNow();');
patch("economy.js", "block country setup while frozen",
  '  if (!c) return say("ท่านยังไม่ได้เป็นเจ้าของสกุลเงินโลกโรลเพลย์");\n  const old = await loadEco(c.code);',
  '  if (!c) return say("ท่านยังไม่ได้เป็นเจ้าของสกุลเงินโลกโรลเพลย์");\n  if (await rest.isCurrencyFrozen(c.code)) return say(`ประเทศ ${c.code} อยู่ในสถานะ (พัก) จึงไม่สามารถตั้งค่าหรือแก้ไขเศรษฐกิจได้จนกว่าจะสิ้นสุดการพัก`);\n  const old = await loadEco(c.code);',
  'if (await rest.isCurrencyFrozen(c.code)) return say(`ประเทศ ${c.code} อยู่ในสถานะ (พัก)');
patch("economy.js", "block country economy commands while frozen",
  '  const me = await ownEco(i.user.id);\n  if (me.error) return say(me.error);',
  '  const me = await ownEco(i.user.id);\n  if (me.error) return say(me.error);\n  if (await rest.isCurrencyFrozen(me.c.code)) return say(`ประเทศ ${me.c.code} อยู่ในสถานะ (พัก) ระบบเศรษฐกิจ คลัง และธุรกรรมหยุดชั่วคราวจนกว่าจะกลับมา`);',
  'if (await rest.isCurrencyFrozen(me.c.code)) return say(`ประเทศ ${me.c.code} อยู่ในสถานะ (พัก)');
patch("economy.js", "block admin edits while frozen",
  '  const action = i.options.getString("action"), code = (i.options.getString("code") || "").trim().toUpperCase();',
  '  const action = i.options.getString("action"), code = (i.options.getString("code") || "").trim().toUpperCase();\n  if (code && await rest.isCurrencyFrozen(code)) return say(`ประเทศ ${code} อยู่ในสถานะ (พัก) ผู้ดูแลระบบไม่สามารถเปลี่ยนข้อมูลระหว่างพักได้`);',
  'if (code && await rest.isCurrencyFrozen(code))');
patch("economy.js", "block bilateral trade flow involving frozen country",
  'export async function applyTradeFlow(sellerCode, buyerCode, totalUsd, opts = {}) {\n  const tariffPct',
  'export async function applyTradeFlow(sellerCode, buyerCode, totalUsd, opts = {}) {\n  if (await rest.isCurrencyFrozen(sellerCode) || await rest.isCurrencyFrozen(buyerCode)) return { error: "คู่ค้าฝ่ายหนึ่งอยู่ในสถานะ (พัก) จึงยังส่งมอบหรือโอนเงินไม่ได้" };\n  const tariffPct',
  'if (await rest.isCurrencyFrozen(sellerCode) || await rest.isCurrencyFrozen(buyerCode))');
patch("economy.js", "exclude paused countries from global aggregates",
  'export async function worldSummary() {\n  const [agg] = await q(`select coalesce(sum(gdp),0) gdp, coalesce(sum(cash),0) cash, coalesce(sum(reserves),0) reserves,\n    coalesce(sum(money),0) money, coalesce(sum(treasury),0) treasury, coalesce(sum(tax_year),0) tax_year,\n    coalesce(sum(tariff_year),0) tariff_year, coalesce(sum(export_year),0) export_year, coalesce(sum(import_year),0) import_year,\n    count(*) n from economies`);\n  const byKind = await q("select kind,coalesce(sum(principal),0) d from econ_debts where status=\'active\' group by kind");',
  'export async function worldSummary() {\n  const frozen = await rest.frozenCodesNow();\n  const exclusion = frozen.size ? ` where code not in (${[...frozen].map(sq).join(",")})` : "";\n  const [agg] = await q(`select coalesce(sum(gdp),0) gdp, coalesce(sum(cash),0) cash, coalesce(sum(reserves),0) reserves,\n    coalesce(sum(money),0) money, coalesce(sum(treasury),0) treasury, coalesce(sum(tax_year),0) tax_year,\n    coalesce(sum(tariff_year),0) tariff_year, coalesce(sum(export_year),0) export_year, coalesce(sum(import_year),0) import_year,\n    count(*) n from economies${exclusion}`);\n  const debtExclusion = frozen.size ? ` and code not in (${[...frozen].map(sq).join(",")})` : "";\n  const byKind = await q(`select kind,coalesce(sum(principal),0) d from econ_debts where status=\'active\'${debtExclusion} group by kind`);',
  'const frozen = await rest.frozenCodesNow();');
patch("economy.js", "include paused country count in global summary",
  '  return { ...agg, debts: byKind, debtTotal: byKind.reduce((a, x) => a + Number(x.d), 0) };',
  '  return { ...agg, debts: byKind, debtTotal: byKind.reduce((a, x) => a + Number(x.d), 0), paused: frozen.size };',
  'paused: frozen.size');
patch("economy.js", "mark paused country in economy overview",
  '  return say({ embeds: [overviewEmbed(c, e, await loadDebts(c.code))] });',
  '  const overview = overviewEmbed(c, e, await loadDebts(c.code));\n  if (await rest.isCurrencyFrozen(c.code)) overview.setTitle(`${c.country || c.code} (${c.code}) (พัก) · เศรษฐกิจ`);\n  return say({ embeds: [overview] });',
  'overview.setTitle(`${c.country || c.code} (${c.code}) (พัก) · เศรษฐกิจ`)');
patch("economy.js", "show pause count in economy world report",
  '    .setDescription(`${w.n} ประเทศที่ตั้งค่าเศรษฐกิจ · ทุกตัวเลขหน่วย USD (ดอลลาร์กลาง)`)\n',
  '    .setDescription(`${w.n} ประเทศที่เดินระบบ · (พัก ${w.paused || 0} ประเทศ ไม่รวมในยอดรวม) · ทุกตัวเลขหน่วย USD (ดอลลาร์กลาง)`)\n',
  'พัก ${w.paused || 0} ประเทศ');
patch("economy.js", "block debt repayment to a paused foreign lender",
  '  for (const [l, p] of byLender) st.push(`update economies set reserves=reserves+${num(p)} where code=${sq(l)};`);',
  '  for (const [l] of byLender) if (await rest.isCurrencyFrozen(l)) return say(`เจ้าหนี้ ${l} อยู่ในสถานะ (พัก) จึงยังไถ่ถอนหนี้ข้ามประเทศไม่ได้`);\n  for (const [l, p] of byLender) st.push(`update economies set reserves=reserves+${num(p)} where code=${sq(l)};`);',
  'await rest.isCurrencyFrozen(l)) return say(`เจ้าหนี้');

patch("economy.js", "block country-to-country loan proposals involving a paused country",
  'async function borrowFromCountry(i, say, { c, e, rating, amount, purpose }) {\n  const lenderIn = (i.options.getString("lender") || "").trim().toUpperCase();',
  'async function borrowFromCountry(i, say, { c, e, rating, amount, purpose }) {\n  const lenderIn = (i.options.getString("lender") || "").trim().toUpperCase();\n  if (await rest.isCurrencyFrozen(c.code) || await rest.isCurrencyFrozen(lenderIn)) return say("ผู้กู้หรือผู้ให้กู้อยู่ในสถานะ (พัก) จึงสร้างข้อเสนอเงินกู้ไม่ได้");',
  'await rest.isCurrencyFrozen(lenderIn)');
patch("economy.js", "insert lending pause guard after pending loan lookup",
  '  if (!ln || ln.status !== "pending") return i.followUp({ content: "ข้อเสนอนี้ถูกตอบแล้วหรือหมดอายุ", ...eph });',
  '  if (!ln || ln.status !== "pending") return i.followUp({ content: "ข้อเสนอนี้ถูกตอบแล้วหรือหมดอายุ", ...eph });\n  if (await rest.isCurrencyFrozen(ln.borrower) || await rest.isCurrencyFrozen(ln.lender)) return i.followUp({ content: "ประเทศผู้กู้หรือผู้ให้กู้อยู่ในสถานะ (พัก) จึงยอมรับ ปฏิเสธ หรือหมดอายุข้อเสนอนี้ไม่ได้ระหว่างพัก", ...eph });',
  'await rest.isCurrencyFrozen(ln.borrower)');
patch("economy.js", "prevent setup select for paused currency",
  '  if (!c || c.owner_id !== i.user.id) return i.reply({ content: "สกุลเงินนี้ไม่ใช่ของท่าน", ...eph });',
  '  if (!c || c.owner_id !== i.user.id) return i.reply({ content: "สกุลเงินนี้ไม่ใช่ของท่าน", ...eph });\n  if (await rest.isCurrencyFrozen(code)) return i.reply({ content: `ประเทศ ${code} อยู่ในสถานะ (พัก) จึงตั้งค่าเศรษฐกิจไม่ได้`, ...eph });',
  'if (await rest.isCurrencyFrozen(code)) return i.reply({ content: `ประเทศ ${code} อยู่ในสถานะ (พัก)');
patch("economy.js", "prevent economic shocks to paused country",
  '    code = String(code || "").trim().toUpperCase();\n    if (!hasProfile(code)) await loadProfiled();',
  '    code = String(code || "").trim().toUpperCase();\n    if (await rest.isCurrencyFrozen(code)) return false;\n    if (!hasProfile(code)) await loadProfiled();',
  'if (await rest.isCurrencyFrozen(code)) return false;');
patch("economy.js", "exclude paused countries from economy leaderboard",
  '  const rows = await q("select e.*,c.country from economies e join currencies c on c.code=e.code");',
  '  const frozen = await rest.frozenCodesNow();\n  const rows = (await q("select e.*,c.country from economies e join currencies c on c.code=e.code")).filter(r => !frozen.has(String(r.code).toUpperCase()));',
  'const frozen = await rest.frozenCodesNow();');
patch("economy.js", "exclude paused countries from trade leaderboard in world report",
  '  const exp = await q("select code,coalesce(export_year,0) v from economies order by export_year desc limit 6");\n  const imp = await q("select code,coalesce(import_year,0) v from economies order by import_year desc limit 6");',
  '  const frozen = await rest.frozenCodesNow();\n  const exp = (await q("select code,coalesce(export_year,0) v from economies order by export_year desc")).filter(r => !frozen.has(String(r.code).toUpperCase())).slice(0,6);\n  const imp = (await q("select code,coalesce(import_year,0) v from economies order by import_year desc")).filter(r => !frozen.has(String(r.code).toUpperCase())).slice(0,6);',
  'const frozen = await rest.frozenCodesNow();');

patch("economy.js", "label paused country in individual fiscal report",
  '  const e2 = new EmbedBuilder().setColor(net >= 0 ? COL.up : COL.down).setTitle(`คลังเงินและภาษี · ${c.code}${c.country ? ` (${c.country})` : ""}`)',
  '  const paused = await rest.isCurrencyFrozen(c.code);\n  const e2 = new EmbedBuilder().setColor(net >= 0 ? COL.up : COL.down).setTitle(`คลังเงินและภาษี · ${c.code}${paused ? " (พัก)" : ""}${c.country ? ` (${c.country})` : ""}`)',
  'const paused = await rest.isCurrencyFrozen(c.code);');

// ----- treasury.js -----
patch("treasury.js", "import rest module",
  'import * as ledger from "./treasury-ledger.js";\n',
  'import * as ledger from "./treasury-ledger.js";\nimport * as rest from "./rest.js";\n',
  'import * as rest from "./rest.js";');
patch("treasury.js", "annotate paused countries in world treasury report",
  '  if (!es.length) return [];\n  const benchmarks = weightedFiscalBenchmarks(es);',
  '  if (!es.length) return [];\n  const frozen = await rest.frozenCodesNow();\n  const benchmarks = weightedFiscalBenchmarks(es.filter(e => !frozen.has(String(e.code).toUpperCase())));',
  'const frozen = await rest.frozenCodesNow();');
patch("treasury.js", "add paused flag to world summary rows",
  '    return { code: e.code, rating: e.rating, treasury: e.treasury, gdp: e.gdp, debt: d,\n      revenue, spending: fiscal.spendAnnual, balance, tax: fiscal.taxAnnual };',
  '    return { code: e.code, paused: frozen.has(String(e.code).toUpperCase()), rating: e.rating, treasury: e.treasury, gdp: e.gdp, debt: d,\n      revenue, spending: fiscal.spendAnnual, balance, tax: fiscal.taxAnnual };',
  'paused: frozen.has(String(e.code).toUpperCase())');
patch("treasury.js", "show paused marker in treasury table",
  '  const tableA = list => block([` ${padR("CODE", 4)} ${padR("RT", 3)} ${padL("TREASURY", 8)} ${padL("BAL", 7)} ${padL("DEBT", 6)}`,\n    ...list.map(r => `${mark(r)}${padR(r.code, 4)} ${padR(r.rating, 3)} ${padL(usd(r.treasury), 8)} ${padL(pct(r), 7)} ${padL(f1(r.debt / Math.max(1, r.gdp) * 100) + "%", 6)}`)]);\n  const tableB = list => block([`${padR("CODE", 4)}  ${padL("REV/YR", 9)} ${padL("SPEND/YR", 10)}`,\n    ...list.map(r => `${padR(r.code, 4)}  ${padL(usd(r.revenue), 9)} ${padL(usd(r.spending), 10)}`)]);\n  const tot = rows.reduce((a, r) => ({ gdp: a.gdp + Number(r.gdp || 0), tr: a.tr + Number(r.treasury || 0), rev: a.rev + r.revenue, spend: a.spend + r.spending }), { gdp: 0, tr: 0, rev: 0, spend: 0 });',
  '  const tableA = list => block([` ${padR("CODE/STATUS", 13)} ${padR("RT", 3)} ${padL("TREASURY", 8)} ${padL("BAL", 7)} ${padL("DEBT", 6)}`,\n    ...list.map(r => `${mark(r)}${padR(r.paused ? `${r.code}(พัก)` : r.code, 13)} ${padR(r.rating, 3)} ${padL(usd(r.treasury), 8)} ${padL(pct(r), 7)} ${padL(f1(r.debt / Math.max(1, r.gdp) * 100) + "%", 6)}`)]);\n  const tableB = list => block([`${padR("CODE/STATUS", 13)}  ${padL("REV/YR", 9)} ${padL("SPEND/YR", 10)}`,\n    ...list.map(r => `${padR(r.paused ? `${r.code}(พัก)` : r.code, 13)}  ${padL(usd(r.revenue), 9)} ${padL(usd(r.spending), 10)}`)]);\n  const activeRows = rows.filter(r => !r.paused);\n  const pausedCount = rows.length - activeRows.length;\n  const tot = activeRows.reduce((a, r) => ({ gdp: a.gdp + Number(r.gdp || 0), tr: a.tr + Number(r.treasury || 0), rev: a.rev + r.revenue, spend: a.spend + r.spending }), { gdp: 0, tr: 0, rev: 0, spend: 0 });',
  'padR("CODE/STATUS", 13)');
patch("treasury.js", "active world total ignores frozen countries",
  '    if (k === 0) emb.setDescription(`**${es.length}** ประเทศ · GDP รวม **${usd(tot.gdp)}** · คลังสุทธิรวม **${usd(tot.tr)}**\\nรายรับรวม ${usd(tot.rev)}/ปี · รายจ่ายรวม ${usd(tot.spend)}/ปี`);',
  '    if (k === 0) emb.setDescription(`**${es.length}** ประเทศ · พัก **${pausedCount}** ประเทศ (แสดง (พัก) และไม่รวมในยอดรวม)\\nประเทศที่เดินระบบ: GDP รวม **${usd(tot.gdp)}** · คลังสุทธิรวม **${usd(tot.tr)}**\\nรายรับรวม ${usd(tot.rev)}/ปี · รายจ่ายรวม ${usd(tot.spend)}/ปี`);',
  'พัก **${pausedCount}** ประเทศ');
patch("treasury.js", "skip individual automatic reports while paused",
  'export async function postDetails() {\n  const es = await q("select code from economies order by gdp desc"); let n = 0;',
  'export async function postDetails() {\n  const frozen = await rest.frozenCodesNow();\n  const es = (await q("select code from economies order by gdp desc")).filter(x => !frozen.has(String(x.code).toUpperCase())); let n = 0;',
  'const frozen = await rest.frozenCodesNow();');
patch("treasury.js", "skip treasury prompts for paused owners",
  '    const rs = await q("select code,owner_id,country from currencies where owner_id is not null and owner_id!=\'\' and coalesce(kind,\'rp\')=\'rp\' order by code");\n    await economy.loadProfiled(true);',
  '    const frozen = await rest.frozenCodesNow();\n    const rs = (await q("select code,owner_id,country from currencies where owner_id is not null and owner_id!=\'\' and coalesce(kind,\'rp\')=\'rp\' order by code")).filter(c => !frozen.has(String(c.code).toUpperCase()));\n    await economy.loadProfiled(true);',
  'const frozen = await rest.frozenCodesNow();');
patch("treasury.js", "block treasury actor mutations during pause",
  '  if (!c) { await say(want ? `ไม่พบสกุลเงิน RP รหัส ${want}` : "ท่านยังไม่ได้เป็นเจ้าของสกุลเงินโลกโรลเพลย์"); return null; }\n  if (sign && !admin && !(await isSigned(uid)))',
  '  if (!c) { await say(want ? `ไม่พบสกุลเงิน RP รหัส ${want}` : "ท่านยังไม่ได้เป็นเจ้าของสกุลเงินโลกโรลเพลย์"); return null; }\n  if (await rest.isCurrencyFrozen(c.code)) { await say(`ประเทศ ${c.code} อยู่ในสถานะ (พัก) จึงไม่สามารถแก้ไขคลังหรือทำธุรกรรมได้`); return null; }\n  if (sign && !admin && !(await isSigned(uid)))',
  'if (await rest.isCurrencyFrozen(c.code)) { await say(`ประเทศ ${c.code} อยู่ในสถานะ (พัก)');
patch("treasury.js", "block direct treasury writes while paused",
  '  const sub = i.options.getSubcommand();\n  if (sub === "report") {',
  '  const sub = i.options.getSubcommand();\n  if (!["report", "world", "mine", "notes", "status", "ledger"].includes(sub)) {\n    const own = await ownCurrency(i.user.id);\n    if (own && await rest.isCurrencyFrozen(own.code)) return say(`ประเทศ ${own.code} อยู่ในสถานะ (พัก) การแก้ไขคลังและธุรกรรมหยุดจนกว่าจะกลับมา`);\n  }\n  if (sub === "report") {',
  'if (!["report", "world", "mine", "notes", "status", "ledger"].includes(sub))');
patch("treasury.js", "block treasury modal buttons while paused",
  '  if (!c) return i.reply({ content: "ท่านยังไม่ได้เป็นเจ้าของสกุลเงินโลกโรลเพลย์", ...eph });\n  if (!(await isSigned(i.user.id)))',
  '  if (!c) return i.reply({ content: "ท่านยังไม่ได้เป็นเจ้าของสกุลเงินโลกโรลเพลย์", ...eph });\n  if (await rest.isCurrencyFrozen(c.code)) return i.reply({ content: `ประเทศ ${c.code} อยู่ในสถานะ (พัก) จึงแก้ไขคลังระหว่างพักไม่ได้`, ...eph });\n  if (!(await isSigned(i.user.id)))',
  'if (await rest.isCurrencyFrozen(c.code)) return i.reply({ content: `ประเทศ ${c.code} อยู่ในสถานะ (พัก)');

// ----- treasury-ledger.js: guard every country ledger path and cross-border transfer -----
patch("treasury-ledger.js", "import rest module",
  'import { recordEconomicNetworkEvent, economicNetworkEventSql } from "./economic-network.js";\n',
  'import { recordEconomicNetworkEvent, economicNetworkEventSql } from "./economic-network.js";\nimport * as rest from "./rest.js";\n',
  'import * as rest from "./rest.js";');
patch("treasury-ledger.js", "block all direct ledger writes for paused countries",
  '  code = String(code).toUpperCase();\n  signed = Number(signed);',
  '  code = String(code).toUpperCase();\n  if (await rest.isCurrencyFrozen(code)) return { ok: false, why: `ประเทศ ${code} อยู่ในสถานะ (พัก) จึงทำธุรกรรมคลังไม่ได้` };\n  signed = Number(signed);',
  'if (await rest.isCurrencyFrozen(code)) return { ok: false, why: `ประเทศ ${code} อยู่ในสถานะ (พัก)');
patch("treasury-ledger.js", "block manual treasury calibration while paused",
  '  code = String(code || "").trim().toUpperCase();\n  target = Number(target);',
  '  code = String(code || "").trim().toUpperCase();\n  if (await rest.isCurrencyFrozen(code)) return { ok: false, why: `ประเทศ ${code} อยู่ในสถานะ (พัก) จึงแก้ยอดเงินคลังไม่ได้` };\n  target = Number(target);',
  'if (await rest.isCurrencyFrozen(code)) return { ok: false, why: `ประเทศ ${code} อยู่ในสถานะ (พัก) จึงแก้ยอดเงินคลังไม่ได้`');
patch("treasury-ledger.js", "block roleplay spending deductions while paused",
  '  if (!code || !(amount > 0) || !Number.isFinite(amount) || !ref) return { ok: false, why: "ข้อมูลรายจ่ายจากโรลไม่ครบหรือจำนวนเงินไม่ถูกต้อง" };',
  '  if (!code || !(amount > 0) || !Number.isFinite(amount) || !ref) return { ok: false, why: "ข้อมูลรายจ่ายจากโรลไม่ครบหรือจำนวนเงินไม่ถูกต้อง" };\n  if (await rest.isCurrencyFrozen(code)) return { ok: false, why: `ประเทศ ${code} อยู่ในสถานะ (พัก) จึงหักเงินจากโรลไม่ได้` };',
  'if (await rest.isCurrencyFrozen(code)) return { ok: false, why: `ประเทศ ${code} อยู่ในสถานะ (พัก) จึงหักเงินจากโรลไม่ได้`');
patch("treasury-ledger.js", "block treasury-to-cash withdrawal while paused",
  '  if (!code || !Number.isFinite(amount) || amount <= 0 || amount > 1e18) {\n    return { ok: false, why: "จำนวนเงินที่ถอนต้องมากกว่า 0 และไม่เกิน 1e18 USD" };\n  }',
  '  if (!code || !Number.isFinite(amount) || amount <= 0 || amount > 1e18) {\n    return { ok: false, why: "จำนวนเงินที่ถอนต้องมากกว่า 0 และไม่เกิน 1e18 USD" };\n  }\n  if (await rest.isCurrencyFrozen(code)) return { ok: false, why: `ประเทศ ${code} อยู่ในสถานะ (พัก) จึงถอนเงินจากคลังไม่ได้` };',
  'if (await rest.isCurrencyFrozen(code)) return { ok: false, why: `ประเทศ ${code} อยู่ในสถานะ (พัก) จึงถอนเงินจากคลังไม่ได้`');
patch("treasury-ledger.js", "block FX intervention while paused",
  '  code = String(code || "").toUpperCase();\n  const e = await economy.loadEco(code);',
  '  code = String(code || "").toUpperCase();\n  if (await rest.isCurrencyFrozen(code)) return { ok: false, why: `ประเทศ ${code} อยู่ในสถานะ (พัก) จึงทำ FX intervention ไม่ได้` };\n  const e = await economy.loadEco(code);',
  'if (await rest.isCurrencyFrozen(code)) return { ok: false, why: `ประเทศ ${code} อยู่ในสถานะ (พัก) จึงทำ FX intervention ไม่ได้`');
patch("treasury-ledger.js", "block debt paydown while paused",
  'export async function payDown(code, amount) {\n  const debts =',
  'export async function payDown(code, amount) {\n  code = String(code || "").toUpperCase();\n  if (await rest.isCurrencyFrozen(code)) return 0;\n  const debts =',
  'if (await rest.isCurrencyFrozen(code)) return 0;');
patch("treasury-ledger.js", "prevent partial transfers to/from paused country",
  '  if (from === to) return { ok: false, why: "โอนให้ตัวเองไม่ได้" };',
  '  if (from === to) return { ok: false, why: "โอนให้ตัวเองไม่ได้" };\n  if (await rest.isCurrencyFrozen(from) || await rest.isCurrencyFrozen(to)) return { ok: false, why: "ประเทศผู้โอนหรือผู้รับอยู่ในสถานะ (พัก) จึงโอนเงินข้ามประเทศไม่ได้" };',
  'if (await rest.isCurrencyFrozen(from) || await rest.isCurrencyFrozen(to))');
patch("treasury-ledger.js", "exclude paused members from union project spillovers",
  '  const members = await q(`select distinct e.code,e.gdp from union_members m join economies e on e.code=m.member_code\n    where m.union_code=? and m.status=\'active\' and e.gdp>0`, [unionCode]);',
  '  const allMembers = await q(`select distinct e.code,e.gdp from union_members m join economies e on e.code=m.member_code\n    where m.union_code=? and m.status=\'active\' and e.gdp>0`, [unionCode]);\n  const members = [];\n  for (const member of allMembers) if (!(await rest.isCurrencyFrozen(member.code))) members.push(member);',
  'const allMembers = await q(`select distinct e.code,e.gdp');

// ----- union-treasury.js: stop country-side union fees/donations/grants while frozen -----
patch("union-treasury.js", "import rest module",
  'import { economicNetworkEventSql, recordEconomicNetworkEvent } from "./economic-network.js";\n',
  'import { economicNetworkEventSql, recordEconomicNetworkEvent } from "./economic-network.js";\nimport * as rest from "./rest.js";\n',
  'import * as rest from "./rest.js";');
patch("union-treasury.js", "block donations from paused national treasury",
  '    if (!cur || String(cur.owner_id) !== String(i.user.id)) return say("ไม่พบคลังประเทศที่ท่านมีสิทธิ์จัดการสำหรับสมาชิกนี้ จึงไม่สามารถตัดเงินได้");\n    const ref = `union-donate:${code}:${randomUUID()}`;',
  '    if (!cur || String(cur.owner_id) !== String(i.user.id)) return say("ไม่พบคลังประเทศที่ท่านมีสิทธิ์จัดการสำหรับสมาชิกนี้ จึงไม่สามารถตัดเงินได้");\n    if (await rest.isCurrencyFrozen(member.member_code)) return say(`ประเทศ ${member.member_code} อยู่ในสถานะ (พัก) จึงบริจาคจากคลังประเทศไม่ได้`);\n    const ref = `union-donate:${code}:${randomUUID()}`;',
  'if (await rest.isCurrencyFrozen(member.member_code)) return say(`ประเทศ ${member.member_code} อยู่ในสถานะ (พัก) จึงบริจาคจากคลังประเทศไม่ได้`)');
patch("union-treasury.js", "block grants into paused national treasury",
  '    if (!cur || String(cur.owner_id) !== String(recipient.id)) return say("ผู้รับไม่มีสิทธิ์รับเงินเข้าคลังประเทศที่ผูกไว้ หรือยังไม่มีสกุลเงินประเทศ");\n    const ref = `union-grant:${code}:${randomUUID()}`;',
  '    if (!cur || String(cur.owner_id) !== String(recipient.id)) return say("ผู้รับไม่มีสิทธิ์รับเงินเข้าคลังประเทศที่ผูกไว้ หรือยังไม่มีสกุลเงินประเทศ");\n    if (await rest.isCurrencyFrozen(member.member_code)) return say(`ประเทศ ${member.member_code} อยู่ในสถานะ (พัก) จึงรับเงินสนับสนุนจากสหภาพไม่ได้`);\n    const ref = `union-grant:${code}:${randomUUID()}`;',
  'if (await rest.isCurrencyFrozen(member.member_code)) return say(`ประเทศ ${member.member_code} อยู่ในสถานะ (พัก) จึงรับเงินสนับสนุนจากสหภาพไม่ได้`)');
patch("union-treasury.js", "skip union membership fee while country paused without backfill",
  '        if (!member.member_code) {\n          await q("insert or ignore into union_treasury_fee_runs (union_code,user_id,period_key,amount,national_code,status,note) values (?,?,?,?,?,\'unpaid\',\'ยังไม่ได้ผูกรหัสสกุลเงินประเทศ\')", [code, member.user_id, period, account.fee_amount, null]);\n          unpaid++; continue;\n        }\n        const cur =',
  '        if (!member.member_code) {\n          await q("insert or ignore into union_treasury_fee_runs (union_code,user_id,period_key,amount,national_code,status,note) values (?,?,?,?,?,\'unpaid\',\'ยังไม่ได้ผูกรหัสสกุลเงินประเทศ\')", [code, member.user_id, period, account.fee_amount, null]);\n          unpaid++; continue;\n        }\n        if (await rest.isCurrencyFrozen(member.member_code)) {\n          await q("insert or ignore into union_treasury_fee_runs (union_code,user_id,period_key,amount,national_code,status,note) values (?,?,?,?,?,\'skipped\',\'ประเทศอยู่ในสถานะพัก จึงไม่เรียกเก็บย้อนหลัง\')", [code, member.user_id, period, account.fee_amount, member.member_code]);\n          skipped++; continue;\n        }\n        const cur =',
  'if (await rest.isCurrencyFrozen(member.member_code)) {\n          await q("insert or ignore into union_treasury_fee_runs');

// ----- union-cooperation.js: freeze collective signing/expiry when any country signatory is paused -----
patch("union-cooperation.js", "import rest module",
  'import {\n  buildSignerRoster, selectSourceMembers, decideSigner, summarizeSigners,\n  collectiveOutcome, beneficiaryCodes,\n} from "./union-cooperation-core.js";\n',
  'import {\n  buildSignerRoster, selectSourceMembers, decideSigner, summarizeSigners,\n  collectiveOutcome, beneficiaryCodes,\n} from "./union-cooperation-core.js";\nimport * as rest from "./rest.js";\n',
  'import * as rest from "./rest.js";');
patch("union-cooperation.js", "add collective pause predicate",
  String.raw`async function loadSigners(id) {
  return q("select * from union_cooperation_signers where contract_id=? order by case side when 'source' then 0 when 'both' then 1 else 2 end, country, signer_id", [id]);
}
`,
  String.raw`async function loadSigners(id) {
  return q("select * from union_cooperation_signers where contract_id=? order by case side when 'source' then 0 when 'both' then 1 else 2 end, country, signer_id", [id]);
}
async function contractHasPausedParticipant(contract) {
  if (await rest.isCurrencyFrozen(contract.target_code)) return true;
  const members = await q("select member_code from union_cooperation_signers where contract_id=? and member_code is not null", [contract.id]);
  for (const member of members) if (await rest.isCurrencyFrozen(member.member_code)) return true;
  return false;
}
`,
  'async function contractHasPausedParticipant(contract) {');
patch("union-cooperation.js", "block contract action while any participant is paused",
  '  if (!contract) return i.followUp({ content: "ไม่พบสัญญาความร่วมมือนี้", ...eph });\n  if (contract.status !== "pending") {',
  '  if (!contract) return i.followUp({ content: "ไม่พบสัญญาความร่วมมือนี้", ...eph });\n  if (await contractHasPausedParticipant(contract)) return i.followUp({ content: "ประเทศหนึ่งในสัญญานี้อยู่ในสถานะ (พัก) การลงนามและการหมดอายุของสัญญาจะหยุดจนกว่าประเทศนั้นจะกลับมา", ...eph });\n  if (contract.status !== "pending") {',
  'if (await contractHasPausedParticipant(contract)) return i.followUp({ content: "ประเทศหนึ่งในสัญญานี้อยู่ในสถานะ (พัก)');
patch("union-cooperation.js", "skip collective contract expiry while any participant is paused",
  '    for (const row of expired) {\n      const outcome = await resolveContract(row.id, row.signing_scope, true);',
  '    for (const row of expired) {\n      const contract = await loadContract(row.id);\n      if (contract && await contractHasPausedParticipant(contract)) continue;\n      const outcome = await resolveContract(row.id, row.signing_scope, true);',
  'if (contract && await contractHasPausedParticipant(contract)) continue;');

// ----- trade.js -----
patch("trade.js", "import rest module",
  'import { q, sq, dm, getMeta, COL, foot, fmt, pct, sgn, unix, ADMIN, E, hasAdmin } from "./lib.js";\n',
  'import { q, sq, dm, getMeta, COL, foot, fmt, pct, sgn, unix, ADMIN, E, hasAdmin } from "./lib.js";\nimport * as rest from "./rest.js";\n',
  'import * as rest from "./rest.js";');
patch("trade.js", "block buy/sell when currency paused",
  'async function freezeReason(c) {\n  if (c.kind !== "rp")',
  'async function freezeReason(c) {\n  if (await rest.isCurrencyFrozen(c.code)) return "สกุลเงินนี้อยู่ในสถานะ (พัก) ตลาดซื้อขายจึงหยุดทำงานจนกว่าจะกลับมา";\n  if (c.kind !== "rp")',
  'if (await rest.isCurrencyFrozen(c.code)) return "สกุลเงินนี้อยู่ในสถานะ (พัก)');
patch("trade.js", "block selling zero-valued frozen currency",
  '  const lots = await q("select id,qty,price,bought_at from trade_lots where user_id=? and code=? order by id", [uid, code]);',
  '  if (await rest.isCurrencyFrozen(code)) return { err: "สกุลเงินนี้อยู่ในสถานะ (พัก) จึงซื้อขายไม่ได้จนกว่าจะกลับมา" };\n  const lots = await q("select id,qty,price,bought_at from trade_lots where user_id=? and code=? order by id", [uid, code]);',
  'if (await rest.isCurrencyFrozen(code)) return { err: "สกุลเงินนี้อยู่ในสถานะ (พัก)');

// ----- commerce.js -----
patch("commerce.js", "import rest module",
  'import * as economy from "./economy.js";\n',
  'import * as economy from "./economy.js";\nimport * as rest from "./rest.js";\n',
  'import * as rest from "./rest.js";');
patch("commerce.js", "block offers involving paused countries",
  '  if (!l) return say("ไม่พบรายการที่เปิดขายด้วยรหัสนี้");\n  if (l.seller_id === i.user.id)',
  '  if (!l) return say("ไม่พบรายการที่เปิดขายด้วยรหัสนี้");\n  if (await rest.isCurrencyFrozen(l.seller_code) || await rest.isCurrencyFrozen(g.c.code)) return say("ประเทศผู้ซื้อหรือผู้ขายอยู่ในสถานะ (พัก) จึงเปิดดีลใหม่ไม่ได้");\n  if (l.seller_id === i.user.id)',
  'if (await rest.isCurrencyFrozen(l.seller_code) || await rest.isCurrencyFrozen(g.c.code))');
patch("commerce.js", "block signing deals involving paused country",
  '  if (!d) return say("ไม่พบดีลนี้");\n  if (d.status !== "agreed")',
  '  if (!d) return say("ไม่พบดีลนี้");\n  if (await rest.isCurrencyFrozen(d.buyer_code) || await rest.isCurrencyFrozen(d.seller_code)) return say("คู่สัญญาฝ่ายหนึ่งอยู่ในสถานะ (พัก) จึงเซ็นหรือเปลี่ยนสถานะดีลไม่ได้");\n  if (d.status !== "agreed")',
  'if (await rest.isCurrencyFrozen(d.buyer_code) || await rest.isCurrencyFrozen(d.seller_code))');
patch("commerce.js", "block delivery involving paused country",
  '  if (!d) return say("ดีลนี้ไม่ใช่ของท่านในฐานะผู้ขาย");\n  if (d.status !== "signed")',
  '  if (!d) return say("ดีลนี้ไม่ใช่ของท่านในฐานะผู้ขาย");\n  if (await rest.isCurrencyFrozen(d.buyer_code) || await rest.isCurrencyFrozen(d.seller_code)) return say("คู่สัญญาฝ่ายหนึ่งอยู่ในสถานะ (พัก) จึงส่งมอบหรือโอนเงินไม่ได้");\n  if (d.status !== "signed")',
  'if (await rest.isCurrencyFrozen(d.buyer_code) || await rest.isCurrencyFrozen(d.seller_code))');
patch("commerce.js", "block all deal button interactions during pause",
  '  if (!d) return i.reply({ content: "ไม่พบดีลนี้", flags: 64 });\n  const isParty = [String(d.buyer_id), String(d.seller_id)].includes(String(i.user.id));',
  '  if (!d) return i.reply({ content: "ไม่พบดีลนี้", flags: 64 });\n  if (await rest.isCurrencyFrozen(d.buyer_code) || await rest.isCurrencyFrozen(d.seller_code)) return i.reply({ content: "คู่สัญญาฝ่ายหนึ่งอยู่ในสถานะ (พัก) การเปลี่ยนสถานะหรือส่งมอบดีลจะหยุดชั่วคราว", flags: 64 });\n  const isParty = [String(d.buyer_id), String(d.seller_id)].includes(String(i.user.id));',
  'if (await rest.isCurrencyFrozen(d.buyer_code) || await rest.isCurrencyFrozen(d.seller_code)) return i.reply({ content: "คู่สัญญาฝ่ายหนึ่งอยู่ในสถานะ (พัก)');

// ----- coop.js -----
patch("coop.js", "import rest module",
  'import { parseAmount } from "./treasury-amount.js";\n',
  'import { parseAmount } from "./treasury-amount.js";\nimport * as rest from "./rest.js";\n',
  'import * as rest from "./rest.js";');
patch("coop.js", "block acceptance/decline involving paused country",
  '  if (!p) return i.followUp({ content: "ไม่พบข้อเสนอที่ระบุ", ...eph() });\n  if (i.user.id !== p.target_owner)',
  '  if (!p) return i.followUp({ content: "ไม่พบข้อเสนอที่ระบุ", ...eph() });\n  if (await rest.isCurrencyFrozen(p.target_code) || await rest.isCurrencyFrozen(p.proposer_code)) return i.followUp({ content: "ประเทศคู่สัญญาฝ่ายหนึ่งอยู่ในสถานะ (พัก) ข้อเสนอนี้จะยังไม่ถูกยอมรับ ปฏิเสธ หรือหมดอายุระหว่างพัก", ...eph() });\n  if (i.user.id !== p.target_owner)',
  'if (await rest.isCurrencyFrozen(p.target_code) || await rest.isCurrencyFrozen(p.proposer_code))');

// Validate all source edits before writing any file.
for (const [file, content] of changes) writeFileSync(file, content, "utf8");
console.log(`Country-time freeze runtime integration applied to ${changes.size} files.`);

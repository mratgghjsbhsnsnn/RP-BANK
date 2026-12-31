// เผยแพร่เนื้อหาที่สร้างจากกติกาจริงของบอทให้เว็บไซต์ (ตาราง site_pages) เพื่อให้เว็บตรงกับบอทเสมอ
//  - rules    : กฎและสัญญา AWB (ประกอบจาก contract.js ซึ่งดึงตัวเลขจาก rules.js)
//  - commands : รายการคำสั่งทั้งหมด ชื่ออังกฤษ/ไทย คำอธิบาย ตัวเลือก (ประกอบจากคำสั่งที่ลงทะเบียนจริง)
// เขียนเฉพาะเมื่อเนื้อหาเปลี่ยน (เทียบแฮช) จึงไม่เพิ่มภาระฐานข้อมูลเมื่อรีสตาร์ท
import crypto from "node:crypto";
import { q, CONTRACT_VERSION } from "../core/lib.js";
import { CONTRACT_PAGES } from "../economy/contract.js";

const sha = s => crypto.createHash("sha1").update(s).digest("hex");

export function rulesMarkdown() {
  const out = [];
  for (const page of CONTRACT_PAGES) {
    for (let line of String(page).split("\n")) {
      line = line.trim();
      if (!line) continue;
      if (/^\*\*สัญญา.*หน้า \d+\/\d+/.test(line)) continue;                       // ส่วนหัวของแต่ละหน้าใน Discord
      if (/^กดปุ่มด้านล่าง/.test(line)) { out.push("ยอมรับสัญญาได้ใน Discord ด้วยคำสั่ง `/terms` (ชื่อไทย `/ข้อตกลง`) ผ่านปุ่มยอมรับในข้อความ"); continue; }
      const h = line.match(/^\*\*(หมวด[^*]+)\*\*$/);
      out.push(h ? "## " + h[1].trim() : line);
    }
  }
  return `สัญญานี้เป็นกติกากลางของโลกโรลเพลย์ ตัวเลขทั้งหมดดึงจากระบบจริงของบอท จึงตรงกับที่ใช้คำนวณเสมอ\n\n` + out.join("\n\n");
}

const SECRET_CMDS = new Set(["bubblecheck", "pressure"]);   // คำสั่งลับ: ไม่แสดงในหน้าเว็บ/ห้องเอกสาร
export function commandsMarkdown(json) {
  json = json.filter(c => !SECRET_CMDS.has(c.name));
  const th = n => n?.name_localizations?.th;
  const name = n => (th(n) && th(n) !== n.name ? `\`${n.name}\` · ${th(n)}` : `\`${n.name}\``);
  const isAdmin = c => c.default_member_permissions != null && c.default_member_permissions !== "0" && String(c.default_member_permissions) !== "";
  const flat = c => {                              // ทำให้คำสั่งย่อย/กลุ่มคำสั่งย่อยเป็นรายการเดียว
    const rows = [];
    for (const o of c.options || []) {
      if (o.type === 1) rows.push({ path: [o], o });
      else if (o.type === 2) for (const s of o.options || []) rows.push({ path: [o, s], o: s });
    }
    return rows;
  };
  const optLine = o => (o.options || []).filter(x => x.type > 2).map(x => `${th(x) || x.name}${x.required ? "*" : ""}`).join(", ");
  const sec = list => list.map(c => {
    const head = `### /${th(c) && th(c) !== c.name ? `${th(c)} · ${c.name}` : c.name}\n\n${c.description || ""}`;
    const subs = flat(c).map(r => `- ${r.path.map(name).join(" ")} — ${r.o.description || ""}${optLine(r.o) ? ` (ตัวเลือก: ${optLine(r.o)})` : ""}`);
    const own = (c.options || []).filter(x => x.type > 2).length ? `ตัวเลือก: ${optLine(c)}` : "";
    return [head, own, subs.join("\n")].filter(Boolean).join("\n\n");
  }).join("\n\n");
  const pub = json.filter(c => !isAdmin(c)).sort((a, b) => a.name.localeCompare(b.name));
  const adm = json.filter(isAdmin).sort((a, b) => a.name.localeCompare(b.name));
  return `รายการคำสั่งของบอท AWB ทั้งหมด ชื่ออังกฤษและชื่อไทยใช้แทนกันได้ (Discord จะแสดงชื่อไทยเมื่อตั้งภาษา Discord เป็นไทย) เครื่องหมาย * คือตัวเลือกที่ต้องกรอก\n\n## คำสั่งสำหรับทุกคน (${pub.length})\n\n${sec(pub)}\n\n## คำสั่งสำหรับผู้ดูแลระบบ (${adm.length})\n\nคำสั่งเหล่านี้ใช้ได้เฉพาะผู้ที่มีสิทธิ์ผู้ดูแลระบบ\n\n${sec(adm)}`;
}

async function put(slug, title, body) {
  const hash = sha(title + "\u0000" + body);
  const [r] = await q("select hash from site_pages where slug=?", [slug]).catch(() => []);
  if (r && r.hash === hash) return false;
  await q("insert or replace into site_pages (slug,title,body,hash,updated_at) values (?,?,?,?,datetime('now'))", [slug, title, body, hash]);
  return true;
}
export async function publish(json = []) {
  const a = await put("rules", `กฎและสัญญา AWB ฉบับที่ ${CONTRACT_VERSION}`, rulesMarkdown());
  const b = json.length ? await put("commands", "คำสั่งของบอททั้งหมด", commandsMarkdown(json)) : false;
  if (a || b) console.log(`[sitepages] เผยแพร่ให้เว็บไซต์: กฎ ${a ? "อัปเดต" : "เดิม"} · คำสั่ง ${b ? "อัปเดต" : "เดิม"}`);
}

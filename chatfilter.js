// ด่านคัดกรอง "คุยเล่น/นอกบทบาท" ก่อนสกัดประเด็น
// เหตุผล: คำพูดติดปาก เช่น "เออลืมเลย" เคยถูกตีความเป็นเหตุการณ์ในโลกจนค่าเงินตกผิดปกติ
// ลำดับ: (1) กรองข้อความสั้น/ไร้เนื้อหาด้วยกฎ (2) ให้ AI แยกเหตุการณ์ในโลกออกจากคุยเล่น (ไม่แน่ใจ = คุยเล่น)
import { askAI, sleep, aiPacing } from "./lib.js";

const FILLER = /^(?:5{2,}\+*|ฮ่า+|ฮา+|เออ+|อ่า+|อ๋อ+|อืม+|เอ่อ+|หึ+|โอเค|ok|okay|ได้|ครับ|ค่ะ|คับ|จ้า|จ้ะ|ลืมเลย|เออลืมเลย|จริงดิ|เหรอ|หรอ|ขอบคุณ|ขอบใจ|555)+$/i;
export function substantive(text) {
  const t = String(text || "").replace(/<[@#:&][^>]*>/g, "").replace(/https?:\/\/\S+/g, "").replace(/[\p{Extended_Pictographic}\s.,!?~…"'()\-_+*]+/gu, "");
  return t.length >= 4 && !FILLER.test(t);
}

const promptChat = lines => `คุณคือผู้คัดกรองข้อความของห้องโรลเพลย์ งานของคุณคือตัด "การคุยนอกบทบาทที่ชัดเจน" ออกก่อนที่ระบบจะสกัดประเด็นเศรษฐกิจ โดยต้องไม่ทำให้เหตุการณ์ในโลกโรลเพลย์ตกหล่น (ระบบขั้นถัดไปยังตรวจซ้ำอีกชั้นหนึ่ง)

เหตุการณ์ในโลก (ic): การประกาศ ลงนาม ตัดสินใจ ลงมือ หรือผลที่เกิดขึ้นของประเทศ รัฐบาล องค์กร กองทัพ บริษัท หรือบุคคลในบทบาท ที่เกี่ยวกับเศรษฐกิจ การเมือง การค้า การทหาร ภัยพิบัติ ทรัพยากร หรือการเงิน รวมถึงการบรรยายฉาก/เหตุการณ์ยาว ๆ ที่เล่าความเปลี่ยนแปลงของโลก
คุยเล่น (ตัดทิ้ง): ทักทาย หัวเราะ คำอุทาน คำพูดติดปาก ("เออลืมเลย" "ช่างมัน" "พังแล้ว" "ตายแล้ว" ที่ไม่ได้พูดถึงเรื่องในโลก) คำถามเรื่องกติกา/ระบบ/บอท การนัดเวลา การคุยนอกบทบาท มุกตลก และการพูดถึงสิ่งที่ผู้พิมพ์ลืมหรือพลาดในชีวิตจริง
กติกา:
- ข้อความที่ยาวหรือระบุประเทศ สกุลเงิน ตัวเลข สนธิสัญญา การกระทำ ผู้มีอำนาจ หรือผลลัพธ์ ถ้าไม่แน่ใจให้ถือเป็น ic
- ข้อความสั้น เป็นอารมณ์ หรือไม่มีเนื้อหาเหตุการณ์ ถ้าไม่แน่ใจให้ถือเป็นคุยเล่น
- คำเชิงอารมณ์ เช่น ลืม เลิก พัง ล่ม ไม่ใช่เหตุการณ์ เว้นแต่ระบุเรื่องในโลกอย่างชัดเจน
- ข้อความตอบกลับ (ตอบ #n) ให้ตัดสินจากความหมายรวมกับข้อความที่ถูกตอบ
- ข้อความต่อเนื่องของผู้เขียนคนเดียวกันที่เล่าเหตุการณ์เดียวกัน ให้ถือเป็น ic ทั้งชุด
- ข้อความที่ไม่ใช่เหตุการณ์ แต่จำเป็นต่อการเข้าใจข้อความ ic ให้ใส่ใน ctx

ข้อความ:
${lines}

ตอบเป็น JSON object เดียว: {"ic":[เลขข้อความที่เป็นเหตุการณ์ในโลก],"ctx":[เลขข้อความบริบทที่จำเป็น]}`;

async function pool(list, limit, fn) {
  const out = new Array(list.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(Math.max(1, limit), list.length) }, async () => {
    while (next < list.length) { const i = next++; out[i] = await fn(list[i], i); }
  }));
  return out;
}

export async function classifyChat(items) {
  const keep = new Set();
  const chunks = [];
  for (let k = 0; k < items.length;) {
    let size = 0; const chunk = [];
    while (k < items.length && chunk.length < 100 && size < 12000) { chunk.push(items[k]); size += items[k].text.length; k++; }
    chunks.push(chunk);
  }
  await pool(chunks, aiPacing.conc || 2, async (chunk, index) => {
    if (index > 0 && aiPacing.ms > 0) await sleep(Math.min(aiPacing.ms, 800));
    try {
      const o = await askAI(promptChat(chunk.map(i => i.text).join("\n")), true,
        value => !!value && typeof value === "object" && Array.isArray(value.ic) && Array.isArray(value.ctx),
        "คัดกรองข้อความโรลเพลย์");
      const valid = new Set(chunk.map(i => i.n));
      for (const key of ["ic", "ctx"]) for (const n of Array.isArray(o[key]) ? o[key] : []) if (valid.has(Number(n))) keep.add(Number(n));
    } catch (error) {
      // Never drop a whole chunk of roleplay because every AI provider was busy: keep the substantial messages
      // and let the stricter issue-extraction step (which also ignores OOC) decide.
      console.warn(`คัดกรองแชทด้วย AI ไม่สำเร็จ ใช้กฎสำรองกับ ${chunk.length} ข้อความ: ${String(error?.message || error).slice(0, 160)}`);
      for (const it of chunk) if (String(it.content || "").trim().length >= 40) keep.add(it.n);
    }
  });
  return keep;
}

// เพิ่มข้อความข้างเคียงที่ต้องอ่านคู่กัน: โพสต์ต่อเนื่องของผู้เขียนคนเดียวกันในห้องเดียวกัน และห่วงโซ่การตอบกลับ
export function expandNeighbors(order, keep) {
  const add = new Set(keep);
  const byMsg = new Map(order.filter(i => i.msg_id).map(i => [i.msg_id, i]));
  const same = (a, b) => a.channel === b.channel && (a.author_id ? a.author_id === b.author_id : (!b.author_id && a.author === b.author));
  order.forEach((it, i) => {
    if (!keep.has(it.n)) return;
    for (const d of [-2, -1, 1, 2]) {
      const nb = order[i + d];
      if (nb && !nb.keepAlways && same(nb, it) && substantive(nb.content)) add.add(nb.n);
    }
    const parent = it.ref_id && byMsg.get(it.ref_id);
    if (parent && substantive(parent.content)) add.add(parent.n);
  });
  const ics = new Set(keep);
  for (const it of order) {
    const parent = it.ref_id && byMsg.get(it.ref_id);
    if (parent && ics.has(parent.n) && substantive(it.content)) add.add(it.n);   // replies to an event
  }
  return add;
}

// รับผลจาก collect() คืน story/react ที่ผ่านการคัดกรองแล้ว (เลขข้อความเดิมไม่ถูกเปลี่ยน)
export async function filterInput(raw) {
  const pre = raw.items.filter(it => it.keepAlways || substantive(it.content));
  const toCheck = pre.filter(it => !it.keepAlways);
  const keep = toCheck.length ? await classifyChat(toCheck) : new Set();
  const expanded = expandNeighbors(pre, keep);
  const kept = pre.filter(it => it.keepAlways || expanded.has(it.n));
  return { ...rebuild({ kept, rlItems: raw.rlItems }, new Set()), kept, rlItems: raw.rlItems, consumedEventIds: raw.consumedEventIds || [], count: { ...raw.count, kept: kept.length, chat: raw.items.length - kept.length } };
}

// แบ่งข้อความที่ผ่านคัดกรองเป็นชุดสำหรับสกัดประเด็นแบบขนาน (เดิมรวมเป็นก้อนเดียวและตัดทิ้งส่วนเก่าเกิน 40,000 ตัวอักษร)
export function chunkInput(inp, used = new Set(), maxChars = 14_000) {
  const kept = inp.kept.filter(i => !used.has(i.n));
  const groups = [];
  let cur = [], size = 0;
  for (const it of kept) {
    const len = it.text.length + 1;
    if (cur.length && size + len > maxChars) { groups.push(cur); cur = []; size = 0; }
    cur.push(it); size += len;
  }
  if (cur.length) groups.push(cur);
  const rl = inp.rlItems || [], ctxOnly = rl.filter(r => r.contextOnly);
  if (!groups.length && ctxOnly.length) groups.push([]);
  return groups.map((items, i) => {
    const last = i === groups.length - 1, ns = new Set(items.map(x => x.n));
    return {
      story: items.map(x => x.text).join("\n"),
      react: rl.filter(r => (r.contextOnly ? last : ns.has(r.n))).slice(0, 40).map(r => r.text).join("\n"),
      valid: new Set([...ns, ...(last ? ctxOnly.map(r => r.n) : [])]),
    };
  }).filter(c => c.story || c.react);
}

const num = v => Number(v);
export function cleanIssue(x) {
  return !!x && typeof x === "object" && typeof x.headline === "string" && x.headline.trim().length >= 3 &&
    Array.isArray(x.msgs) && x.msgs.length > 0 &&
    Number.isFinite(num(x.credibility)) && num(x.credibility) >= 0 && num(x.credibility) <= 1 &&
    Number.isFinite(num(x.relevance)) && num(x.relevance) >= 0 && num(x.relevance) <= 1;
}

// รวมประเด็นซ้ำที่ AI หลายชุดสกัดได้จากข้อความต่างช่วงของเหตุการณ์เดียวกัน
export function mergeIssues(list, limit = 40) {
  const norm = s => String(s || "").toLowerCase().replace(/[\s\p{P}]+/gu, "");
  const out = [];
  for (const x of list) {
    const msgs = new Set((x.msgs || []).map(Number).filter(Number.isFinite));
    const aff = [...new Set((Array.isArray(x.affected) ? x.affected : []).map(a => String(a).toUpperCase()))].sort().join(",");
    const hit = out.find(o => o.kind === x.kind && (norm(o.headline) === norm(x.headline) || (o._aff === aff && [...msgs].some(m => o._msgs.has(m)))));
    if (hit) {
      for (const m of msgs) hit._msgs.add(m);
      hit.credibility = Math.max(num(hit.credibility), num(x.credibility));
      hit.relevance = Math.max(num(hit.relevance), num(x.relevance));
      if (String(x.detail || "").length > String(hit.detail || "").length) hit.detail = x.detail;
      if (String(x.news || "").length > String(hit.news || "").length) hit.news = x.news;
      const rank = v => ({ in_force: 3, enacted: 2, proposed: 1, repealed: 4 }[String(v)] || 0);
      if (rank(x.policy_status) > rank(hit.policy_status)) hit.policy_status = x.policy_status;
      if (!hit.policy_type || hit.policy_type === "none") hit.policy_type = x.policy_type;
      hit.related = [...new Set([...(hit.related || []), ...(x.related || [])])];
      continue;
    }
    out.push({ ...x, credibility: num(x.credibility), relevance: num(x.relevance), _msgs: msgs, _aff: aff });
  }
  return out.sort((a, b) => b.credibility * b.relevance - a.credibility * a.relevance).slice(0, limit)
    .map(({ _msgs, _aff, ...rest }) => ({ ...rest, msgs: [..._msgs].sort((p, q) => p - q) }));
}

// สร้าง story/react ใหม่โดยตัดข้อความที่ถูกนำไปใช้แล้ว (เช่น ใช้ประเมินการแก้ไขสถานการณ์) เพื่อไม่ให้ใช้ซ้ำ
export function rebuild(inp, used) {
  const kept = inp.kept.filter(i => !used.has(i.n));
  // Context-only entries represent new reactions to already-processed messages.
  // They may support a fresh issue, but the original message itself is never replayed.
  const contextOnly = (inp.rlItems || []).filter(r => r.contextOnly);
  const valid = new Set([...kept.map(i => i.n), ...contextOnly.map(r => r.n)]);
  return {
    story: kept.map(i => i.text).join("\n").slice(-40000),
    react: inp.rlItems.filter(r => r.contextOnly || valid.has(r.n)).slice(0, 40).map(r => r.text).join("\n"),
    valid,
  };
}

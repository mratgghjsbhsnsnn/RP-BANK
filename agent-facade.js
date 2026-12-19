// ตัวจำลอง interaction สำหรับให้ Agent รันคำสั่งของบอทแทนผู้ใช้
// สืบทอดจาก interaction จริงของผู้ใช้ (สิทธิ์ ผู้ใช้ ช่อง เซิร์ฟเวอร์เป็นของเขาเอง) แต่ตัวเลือกมาจาก Agent
// และคำตอบถูก "จับ" ไว้ส่งกลับให้โมเดลอ่าน แทนการส่งเข้า Discord
const T = { SUB: 1, GROUP: 2, STRING: 3, INTEGER: 4, BOOLEAN: 5, USER: 6, NUMBER: 10 };

const clip = (s, n) => (String(s).length > n ? `${String(s).slice(0, n - 1)}…` : String(s));

/** แปลง payload ของ Discord (content + embeds) เป็นข้อความล้วน */
export function payloadToText(payload) {
  const p = typeof payload === "string" ? { content: payload } : payload || {};
  const parts = [];
  if (p.content) parts.push(String(p.content));
  for (const raw of p.embeds || []) {
    const e = typeof raw?.toJSON === "function" ? raw.toJSON() : raw || {};
    const lines = [];
    if (e.title) lines.push(`# ${e.title}`);
    if (e.description) lines.push(e.description);
    for (const f of e.fields || []) lines.push(`${f.name}: ${f.value}`);
    if (e.footer?.text) lines.push(`(${e.footer.text})`);
    if (lines.length) parts.push(lines.join("\n"));
  }
  const buttons = (p.components || []).flatMap(row => row?.components || row?.toJSON?.().components || []).length;
  if (buttons) parts.push(`[มีปุ่มกด ${buttons} ปุ่มที่ต้องกดเองใน Discord]`);
  return parts.join("\n\n").trim();
}

function makeOptions(call, users) {
  const byName = new Map(call.options.map(o => [o.name, o]));
  const get = (name, required) => {
    const o = byName.get(name);
    if (!o && required) throw new Error(`ขาดตัวเลือก ${name}`);
    return o ?? null;
  };
  const value = (name, required) => get(name, required)?.value ?? null;
  const data = call.options.map(o => ({ name: o.name, type: o.type, value: o.value }));
  const subData = call.subcommand ? [{ name: call.subcommand, type: T.SUB, options: data }] : data;
  return {
    data: call.group ? [{ name: call.group, type: T.GROUP, options: subData }] : subData,
    getSubcommand: required => { if (!call.subcommand && required !== false) throw new Error("ไม่มีคำสั่งย่อย"); return call.subcommand ?? null; },
    getSubcommandGroup: required => { if (!call.group && required !== false) throw new Error("ไม่มีกลุ่มคำสั่ง"); return call.group ?? null; },
    get: name => get(name, false),
    getString: (name, required) => { const v = value(name, required); return v == null ? null : String(v); },
    getInteger: (name, required) => { const v = value(name, required); return v == null ? null : Math.trunc(Number(v)); },
    getNumber: (name, required) => { const v = value(name, required); return v == null ? null : Number(v); },
    getBoolean: (name, required) => { const v = value(name, required); return v == null ? null : Boolean(v); },
    getUser: (name, required) => { const v = value(name, required); return v == null ? null : users.get(String(v)) ?? { id: String(v), bot: false, username: String(v) }; },
    getMember: name => { const v = value(name, false); return v == null ? null : users.members?.get(String(v)) ?? null; },
    getChannel: () => null, getRole: () => null, getAttachment: () => null, getMentionable: () => null, getFocused: () => "",
  };
}

/**
 * base: interaction จริง (คำสั่ง /agent หรือปุ่มอนุมัติ)  call: ผลจาก prepareCall().call
 * คืน { facade, replies } ; replies คือ payload ทุกข้อความที่ตัวจัดการพยายามส่ง
 */
export function createCommandFacade(base, call, { users = new Map() } = {}) {
  const replies = [];
  const capture = async payload => { replies.push(payload); return { id: "agent-facade", url: "" }; };
  const state = { deferred: true, replied: false };
  const facade = Object.create(base, {
    commandName: { value: call.command, enumerable: true },
    options: { value: makeOptions(call, users), enumerable: true },
    deferred: { get: () => state.deferred, set: v => { state.deferred = v; } },
    replied: { get: () => state.replied, set: v => { state.replied = v; } },
    ephemeral: { value: true, writable: true },
    isChatInputCommand: { value: () => true },
    isButton: { value: () => false },
    isModalSubmit: { value: () => false },
    isStringSelectMenu: { value: () => false },
    isAutocomplete: { value: () => false },
    isRepliable: { value: () => true },
    deferReply: { value: async () => { state.deferred = true; } },
    reply: { value: async p => { state.replied = true; return capture(p); } },
    editReply: { value: async p => { state.replied = true; return capture(p); } },
    followUp: { value: async p => { state.replied = true; return capture(p); } },
    fetchReply: { value: async () => ({ id: "agent-facade", url: "" }) },
    showModal: { value: async () => { throw new Error("คำสั่งนี้ต้องกรอกแบบฟอร์มด้วยตนเองใน Discord Agent กรอกแทนไม่ได้"); } },
  });
  return { facade, replies };
}

/** ข้อความผลลัพธ์รวมของการรันคำสั่ง (ย่อให้พอดีบริบทของโมเดล) */
export function summarizeReplies(replies, max = 3500) {
  const text = replies.map(payloadToText).filter(Boolean).join("\n\n---\n\n");
  return clip(text || "(คำสั่งทำงานแล้วแต่ไม่มีข้อความตอบกลับ)", max);
}

/** ดึง User จริงของ option ชนิด user เพื่อให้ตัวจัดการได้ออบเจ็กต์เหมือนที่ Discord ส่งมา */
export async function resolveUsers(base, call) {
  const users = new Map();
  for (const o of call.options) {
    if (o.type !== T.USER) continue;
    const user = await base.client?.users?.fetch?.(String(o.value)).catch(() => null);
    if (user) users.set(String(o.value), user);
  }
  return users;
}

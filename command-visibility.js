// Centralized Discord command visibility policy.
// Admin-only commands remain available to Discord Administrators by default;
// server administrators may explicitly grant additional roles in
// Server Settings > Integrations > RP-BANK > Manage.
// The bot cannot write role-specific command overwrites with a bot token.

// หมายเหตุ: /rep ไม่อยู่ในรายการนี้แล้ว (v5.0.55) เจ้าของสกุลเงินต้องเพิ่ม/ถอนผู้แทนของประเทศตนเองได้
// สิทธิ์ละเอียดตรวจในตัวจัดการ: เจ้าของสกุลเงินจัดการได้เฉพาะสกุลของตน ผู้ดูแลระบบจัดการได้ทุกสกุล
export const ADMIN_ONLY_COMMANDS = Object.freeze([
  "recheck", "dbusage", "roles", "reconcile", "resetall", "goldadmin",
  "resetrate", "test", "analyze", "setrate", "delcurrency", "addreal",
  "announce", "autochannel", "event", "watch", "contract",
  "tradeadmin", "pressure", "logs", "บัญชี", "aimodels", "helpadmin", "bubblecheck", "aniroom",
]);

// Bot-creator-only command. Set to zero so it is hidden by default; the creator
// should be explicitly added as an allowed member in the Discord Integrations UI.
export const OWNER_ONLY_COMMANDS = Object.freeze(["serveradmin"]);

const ADMIN_SET = new Set(ADMIN_ONLY_COMMANDS);
const OWNER_SET = new Set(OWNER_ONLY_COMMANDS);

export function applyCommandVisibility(commands, adminPermission = 8n) {
  return commands.map(command => {
    const name = command.toJSON().name;
    // SHOW_ADMIN_COMMANDS=1: แสดงคำสั่งผู้ดูแลให้ทุกคนเห็นในเมนู (บอทยังตรวจสิทธิ์ก่อนทำงานทุกครั้ง) เหมาะเมื่อผู้ดูแลไม่ได้มีสิทธิ์ Administrator ใน Discord
    if (process.env.SHOW_ADMIN_COMMANDS === "1") { /* ไม่ซ่อน */ }
    else if (OWNER_SET.has(name)) command.setDefaultMemberPermissions(0n);
    else if (ADMIN_SET.has(name)) command.setDefaultMemberPermissions(adminPermission);
    command.setDMPermission(false);
    return command;
  });
}

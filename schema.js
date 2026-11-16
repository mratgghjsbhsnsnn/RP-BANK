// ตารางใหม่ของระบบเงินรวม ทองคำ โหมดทดสอบ การแจ้งเตือนราคา และบันทึกการแก้ไข
// บอทสร้างให้อัตโนมัติเมื่อเริ่มทำงาน (create table if not exists) ไม่กระทบตารางเดิม
import { q } from "./lib.js";

export const SCHEMA = [
  // ข้อมูลเฉพาะของสกุลเงินรวม (ตัวสกุลเงินอยู่ในตาราง currencies โดย kind = 'union')
  `create table if not exists unions (
     code text primary key,
     utype text default 'union',           -- union | continent | shared
     description text,
     quorum real default 0.3,              -- สัดส่วนน้ำหนักสมาชิกขั้นต่ำที่ต้องเข้าร่วมจึงนับผลปฏิกิริยา
     vote_hours integer default 24,
     created_at text default (datetime('now')),
     updated_at text
   );`,
  // สมาชิกที่ลงทะเบียนด้วย Discord ID (เฉพาะคนกลุ่มนี้ที่ปฏิกิริยา/การตอบโต้มีน้ำหนัก)
  `create table if not exists union_members (
     id integer primary key autoincrement,
     union_code text not null,
     user_id text not null,
     country text not null,
     member_code text,                     -- รหัสสกุลเงินของประเทศนี้ (ถ้ามี)
     weight real default 1,
     status text default 'active',         -- active | left
     joined_at text default (datetime('now')),
     left_at text,
     added_by text
   );`,
  `create index if not exists ix_um_union on union_members(union_code, status);`,
  `create index if not exists ix_um_user on union_members(user_id);`,
  `create table if not exists union_proposals (
     id integer primary key autoincrement,
     union_code text not null,
     proposer_id text not null,
     text text not null,
     msg_id text,
     channel_id text,
     created_at text default (datetime('now')),
     closes_at text,
     status text default 'open'            -- open | passed | failed | lapsed
   );`,
  `create index if not exists ix_up_union on union_proposals(union_code, id);`,
  // ทองคำ: ส่วนต่างราคาท้องถิ่น (premium) ของแต่ละสกุลเงินที่ระบบสุ่ม
  `create table if not exists gold_state (
     code text primary key,
     premium real default 0,               -- ร้อยละที่ราคาทองในสกุลนั้นสูง/ต่ำกว่าราคาโลกที่แปลงตามอัตรา
     vol real default 1,                   -- ความผันผวนประจำสกุลเงิน
     updated_at text
   );`,
  `create table if not exists gold_log (
     key text not null,
     code text not null,
     world_usd real,
     premium real,
     local_oz real,
     created_at text default (datetime('now')),
     primary key (key, code)
   );`,
  `create index if not exists ix_gl_code on gold_log(code, created_at);`,
  // สแนปช็อตสำหรับโหมดทดสอบของผู้ดูแลระบบ
  `create table if not exists snapshots (
     k text primary key,
     data text,
     created_at text default (datetime('now'))
   );`,
  `create table if not exists alerts (
     id integer primary key autoincrement,
     user_id text not null,
     code text not null,
     dir text not null,                    -- above | below
     target real not null,
     created_at text default (datetime('now')),
     fired_at text
   );`,
  `create table if not exists edit_log (
     id integer primary key autoincrement,
     code text not null,
     by_id text,
     field text,
     old_v text,
     new_v text,
     created_at text default (datetime('now'))
   );`,
  // ยศอัตโนมัติ: ยศที่ระบบสร้าง และรายการที่ระบบเป็นผู้มอบ (ถอนเฉพาะที่ตัวเองมอบ)
  `create table if not exists currency_roles (
     code text not null,
     kind text not null,                   -- cur | member
     role_id text not null,
     primary key (code, kind)
   );`,
  `create table if not exists role_grants (
     code text not null,
     kind text not null,
     user_id text not null,
     primary key (code, kind, user_id)
   );`,
  // การประเมินการแก้ไขสถานการณ์หลังเหตุการณ์ (ใช้คำนวณสัดส่วนที่ฟื้นกลับสะสมต่อเหตุการณ์)
  `create table if not exists event_remedy_log (
     id integer primary key autoincrement,
     run_id integer,
     event_id integer not null,
     code text not null,
     score real,                           -- คะแนนการแก้ไข 0-1 จาก AI
     share real,                           -- สัดส่วนของส่วนที่เสียหายที่ฟื้นกลับในรอบนี้
     ch_pct real,
     note text,
     created_at text default (datetime('now'))
   );`,
  `create index if not exists ix_erl_event on event_remedy_log(event_id);`,
  `create index if not exists ix_erl_run on event_remedy_log(run_id);`,
  // ระบบปรับค่าเงินเป็นเฟส: แต่ละการเปลี่ยนแปลงถูกแบ่งเป็นหลายเฟสทยอยปรับตามเวลา (src = r:<รอบ> | e:<เหตุการณ์>)
  `create table if not exists rate_phases (
     id integer primary key autoincrement,
     src text not null,
     code text not null,
     n integer not null,
     total integer not null,
     mul real not null,                    -- ตัวคูณของเฟสนี้ (0 = ลดเหลือศูนย์)
     reason text,
     detail text,
     due_at text not null,
     status text default 'pending',        -- pending | applying | applied | cancelled
     applied_at text,
     applied_rate real,
     run_id integer,
     unique (src, code, n)
   );`,
  `create index if not exists ix_rp_due on rate_phases(status, due_at);`,
  `create index if not exists ix_rp_code on rate_phases(code, status);`,
  `create table if not exists traders (
     user_id text primary key, cash real not null, start_cash real not null,
     status text default 'active',          -- active | review | suspended | closed
     note text, created_at text default (datetime('now')), closed_at text
   );`,
  `create table if not exists trade_lots (
     id integer primary key autoincrement, user_id text not null, code text not null,
     qty real not null, price real not null, bought_at text default (datetime('now'))
   );`,
  `create index if not exists ix_lots_user on trade_lots(user_id, code);`,
  `create table if not exists trades (
     id integer primary key autoincrement, user_id text not null, code text not null, side text not null,
     qty real, price real, usd real, fee real, pnl real, rate_now real, created_at text default (datetime('now'))
   );`,
  `create index if not exists ix_trades_user on trades(user_id, id);`,
  `create index if not exists ix_trades_code on trades(code, created_at);`,
  `create table if not exists trade_flags (
     id integer primary key autoincrement, user_id text not null, code text, kind text not null, detail text,
     run_id integer default 0, status text default 'open', reviewed_by text, created_at text default (datetime('now')),
     unique (user_id, code, kind, run_id)
   );`,
  `create table if not exists attacks (
     id integer primary key autoincrement,
     attacker_code text not null, attacker_owner text, target_code text not null,
     tier text, stake_pct real, p real, success integer default 0, damage_pct real default 0,
     created_at text default (datetime('now'))
   );`,
  `create index if not exists ix_attacks_target on attacks(target_code, created_at);`,
  `create index if not exists ix_attacks_attacker on attacks(attacker_code, created_at);`,
  `create table if not exists wb_log (
     id integer primary key autoincrement, code text not null, score integer, parts text,
     strong integer default 0, impact real, event_id integer, sent integer default 0,
     created_at text default (datetime('now'))
   );`,
  `create table if not exists pressures (
     id integer primary key autoincrement,
     code text not null, headline text, kind text,
     units real not null, units0 real not null, drag_pct real not null,   -- units = รอบที่เหลือ (ทศนิยมได้) · drag_pct = แรงกดต่อรอบขณะหน่วยเต็ม (ติดลบ)
     status text default 'active',                                          -- active | resolved
     created_run integer default 0, updated_run integer, last_relief_run integer,
     source_issue text, created_at text default (datetime('now'))
   );`,
  `create index if not exists ix_pressures_code on pressures(code, status);`,
  `create table if not exists pressure_log (
     id integer primary key autoincrement, pressure_id integer, code text, run_id integer,
     kind text, delta_units real, note text, created_at text default (datetime('now'))
   );`,
  `create table if not exists pressure_state (
     code text primary key, idle_rounds integer default 0, next_review_run integer default 0, bursts integer default 0
   );`,
  `create table if not exists coop_proposals (
     id integer primary key autoincrement,
     kind text, title text not null, detail text,
     proposer_code text not null, target_code text not null, target_owner text,
     impact_proposer real default 0, impact_target real default 0,
     status text default 'pending',           -- pending | accepted | declined | expired
     source text default 'analysis',          -- analysis (ตรวจพบจากข้อความ) | command (/coop propose)
     run_id integer, reminded integer default 0,
     expires_at text, decided_at text, created_at text default (datetime('now'))
   );`,
  `create index if not exists ix_coop_target on coop_proposals(target_code, status);`,
  `create table if not exists drift_state (
     code text primary key, offset real default 0, decay real default 0,
     last_active text, updated_at text default (datetime('now'))
   );`,
  `create table if not exists user_watch (
     user_id text not null, code text not null, created_at text default (datetime('now')),
     primary key (user_id, code)
   );`,
  `create table if not exists disputes (
     id integer primary key autoincrement,
     user_id text not null, user_tag text, code text not null, run_id integer,
     reason text not null, status text default 'open', answer text, answered_by text, answered_at text,
     created_at text default (datetime('now'))
   );`,
  // Ticket สำหรับสอบถาม/แจ้งปัญหา และข้อเสนอแนะ
  `create table if not exists support_tickets (
     id text primary key,
     guild_id text not null,
     channel_id text,
     user_id text not null,
     ticket_type text not null,            -- help | suggestion
     status text not null default 'creating', -- creating | open | closed | failed
     created_at text default (datetime('now')),
     closed_at text,
     closed_by text
   );`,
  // เหตุการณ์ระดับโลก: หลายประเทศ (multi) / ทุกประเทศ (all)
  `create table if not exists world_events (
     id integer primary key autoincrement,
     scope text not null,                  -- multi | all
     type text,
     title text not null,
     body text,
     n_targets integer default 0,
     status text default 'open',           -- open | closed
     summarized integer default 0,
     created_at text default (datetime('now'))
   );`,

];

// คอลัมน์ใหม่ของตารางเดิม (เพิ่มได้ครั้งเดียว: ถ้ามีอยู่แล้วให้ข้าม)
const ALTERS = [
  "alter table awb_events add column scope text default 'state'",      // state | multi | all
  "alter table awb_events add column group_id integer",                // world_events.id (ถ้าเป็นเหตุการณ์ระดับโลก)
];

// ตรวจและเพิ่มคอลัมน์ให้ตาราง Ticket ที่มีอยู่ก่อนหน้า โดยไม่ลบหรือสร้างตารางทับข้อมูลเดิม
async function ensureSupportTicketColumns() {
  const columns = await q("pragma table_info(support_tickets)");
  const names = new Set(columns.map(c => c.name));

  // ฐานข้อมูลบางชุดมี support_tickets จากรุ่นก่อนที่ยังไม่มี ticket_type
  // กำหนดข้อมูลเดิมเป็น help เพื่อให้แถวเก่ายังคงอ่านได้และไม่ถูกลบทิ้ง
  if (!names.has("ticket_type")) {
    try {
      await q("alter table support_tickets add column ticket_type text not null default 'help'");
    } catch (e) {
      // ป้องกันกรณีที่อีก instance เพิ่มคอลัมน์พร้อมกันระหว่างตรวจและ ALTER
      const refreshed = await q("pragma table_info(support_tickets)").catch(() => []);
      if (!refreshed.some(c => c.name === "ticket_type")) throw e;
    }
  }
}

export async function ensureSchema() {
  // สร้างตารางก่อน จากนั้น migrate คอลัมน์เก่า แล้วจึงสร้าง index ที่อ้างถึงคอลัมน์นั้น
  for (const s of SCHEMA) await q(s);
  await ensureSupportTicketColumns();
  await q("create unique index if not exists ix_support_ticket_active on support_tickets(guild_id,user_id,ticket_type) where status in ('creating','open')");
  await q("create index if not exists ix_support_ticket_channel on support_tickets(channel_id)");

  for (const a of ALTERS) { try { await q(a); } catch { /* มีคอลัมน์อยู่แล้ว */ } }
  await q("create index if not exists ix_awb_group on awb_events(group_id)").catch(() => {});
}

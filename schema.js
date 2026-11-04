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
  // ป้องกันข้อความ roleplay ที่ใช้แก้สถานการณ์แล้วถูกนำกลับไปวิเคราะห์เป็นข่าวใหม่เมื่อรอบก่อนล้มเหลวบางส่วน
  `create table if not exists event_remedy_messages (
     msg_id text primary key,
     run_id integer,
     event_id integer not null,
     code text not null,
     created_at text default (datetime('now'))
   );`,
  `create index if not exists ix_erm_run on event_remedy_messages(run_id);`,
  // แรงกระทบคงค้างข้ามรอบ แยกจากผลโดยตรงของข่าวใหม่
  `create table if not exists economic_shocks (
     id integer primary key autoincrement,
     fingerprint text not null,
     code text not null,
     issue_id integer,
     source_event_id integer,
     title text not null,
     detail text,
     kind text default 'other',
     initial_pct real default 0,
     carry_pct real default 0,
     intensity real default 1,
     decay real default 0.84,
     rounds_left integer default 20,
     active integer default 1,
     source_run_id integer,
     origin_at text,
     last_run_id integer,
     last_refresh_run_id integer,
     created_at text default (datetime('now')),
     updated_at text,
     unique(code, fingerprint)
   );`,
  `create index if not exists ix_es_active on economic_shocks(code, active, rounds_left);`,
  `create index if not exists ix_es_source_event on economic_shocks(source_event_id);`,
  `create table if not exists economic_shock_log (
     run_id integer not null,
     shock_id integer not null,
     code text not null,
     pressure_pct real not null,
     intensity_before real not null,
     intensity_after real not null,
     last_refresh_before integer,
     rounds_left_before integer,
     last_run_id_before integer,
     created_at text default (datetime('now')),
     primary key(run_id, shock_id)
   );`,
  // v3.4.0 Fix 2: pending phased rate adjustments. One row per currency; a restart
  // resumes from here so a large target delta is never lost. Applied one phase per
  // analysis/cron tick by economy.applyPendingRatePhases() (which recomputes the
  // per-tick step from remaining_pct, so concurrent adjustments simply accumulate).
  `create table if not exists rate_phase_queue (
     code text primary key,
     remaining_pct real not null,
     target_pct real default 0,
     source_run_id integer,
     reason text,
     created_at text default (datetime('now')),
     updated_at text default (datetime('now'))
   );`,
  // ช่องทาง Discord ที่ผูกกับหมวดการทำงานของธนาคาร
  `create table if not exists channel_routes (
     route_key text primary key,
     channel_id text not null,
     updated_by text,
     updated_at text default (datetime('now'))
   );`,
  // Multi-server settings: each Discord guild owns its own routing and scheduled boards.
  `create table if not exists watch_channels (
     id text primary key,
     name text,
     kind text default 'channel',
     mode text not null,
     added_by text,
     guild_id text
   );`,
  `create table if not exists guild_channel_routes (
     guild_id text not null,
     route_key text not null,
     channel_id text not null,
     updated_by text,
     updated_at text default (datetime('now')),
     primary key (guild_id, route_key)
   );`,
  `create index if not exists ix_gcr_channel on guild_channel_routes(channel_id);`,
  `create table if not exists guild_auto_posts (
     guild_id text not null,
     route_key text not null,
     enabled integer not null default 0,
     channel_id text,
     interval_minutes integer not null default 60,
     layout text not null default 'detailed',
     delivery text not null default 'board',
     last_fingerprint text,
     message_id text,
     last_sent_at text,
     next_run_at text,
     last_status text,
     last_error text,
     updated_by text,
     updated_at text default (datetime('now')),
     primary key (guild_id, route_key)
   );`,
  `create index if not exists ix_guild_auto_due on guild_auto_posts(enabled,next_run_at);`,
  `create table if not exists guild_currency_roles (
     guild_id text not null,
     code text not null,
     kind text not null,
     role_id text not null,
     primary key (guild_id, code, kind)
   );`,
  `create table if not exists guild_role_grants (
     guild_id text not null,
     code text not null,
     kind text not null,
     user_id text not null,
     primary key (guild_id, code, kind, user_id)
   );`,
  // ตาราง Forecast รุ่นเก่า (คงไว้เพื่ออ่านประวัติ; worker 5 นาทีถูกปิดใน v2.8.4)
  `create table if not exists fx_hourly_cycles (
     cycle_key text primary key,
     status text not null default 'generating',
     model text,
     source_run_id integer,
     currency_count integer default 0,
     ai_count integer default 0,
     fallback_count integer default 0,
     error text,
     created_at text default (datetime('now')),
     updated_at text
   );`,
  `create table if not exists fx_forecast_ticks (
     cycle_key text not null,
     tick_no integer not null,
     apply_at text not null,
     code text not null,
     change_pct real not null,
     base_rate real not null,
     forecast_rate real not null,
     applied_rate real,
     reason text,
     created_at text default (datetime('now')),
     applied_at text,
     primary key(cycle_key,tick_no,code)
   );`,
  `create index if not exists ix_fx_ticks_due on fx_forecast_ticks(applied_at,apply_at);`,
  `create index if not exists ix_fx_ticks_code on fx_forecast_ticks(code,apply_at);`,
  // แผงโต้ตอบสำหรับเช็กค่าเงินและเปิด Ticket โดยไม่ต้องพิมพ์ Slash Command ในช่องบริการ
  `create table if not exists guild_market_panels (
     guild_id text primary key,
     channel_id text not null,
     panel_message_id text,
     result_message_id text,
     updated_by text,
     updated_at text default (datetime('now'))
   );`,
  // ทะเบียนนโยบายของแต่ละสกุลเงิน/ประเทศ: นโยบายที่ยังมีผลบังคับใช้เป็นบริบทของการวิเคราะห์ทุกรอบ ไม่ถูกลืมหลังรอบที่ประกาศ
  `create table if not exists country_policies (
     id integer primary key autoincrement,
     code text not null,
     policy_type text not null,
     headline text not null,
     detail text,
     status text not null default 'proposed',
     active integer not null default 1,
     first_run_id integer,
     last_run_id integer,
     created_at text default (datetime('now')),
     updated_at text default (datetime('now'))
   );`,
  `create unique index if not exists ux_country_policies_key on country_policies(code,policy_type,headline);`,
  `create index if not exists ix_country_policies_active on country_policies(active,code,last_run_id);`,
  // ยศเจ้าหน้าที่ของระบบ Ticket: เห็นช่อง Ticket ใหม่และถูกแท็ก (route_key = all | support | feedback)
  `create table if not exists guild_ticket_staff (
     guild_id text not null,
     route_key text not null,
     role_id text not null,
     primary key(guild_id,route_key,role_id)
   );`,
  `create table if not exists guild_service_panels (
     guild_id text not null,
     route_key text not null,
     channel_id text not null,
     panel_message_id text,
     updated_by text,
     updated_at text default (datetime('now')),
     primary key(guild_id,route_key)
   );`,
  // ระบบคำร้อง/ข้อเสนอ, ศูนย์ช่วยเหลือ และข้อเสนอแนะ
  `create table if not exists bank_requests (
     id integer primary key autoincrement,
     user_id text not null,
     request_type text not null,
     subject text not null,
     body text not null,
     status text default 'pending',
     staff_id text,
     staff_note text,
     created_at text default (datetime('now')),
     updated_at text
   );`,
  `create index if not exists ix_br_user on bank_requests(user_id, id desc);`,
  `create index if not exists ix_br_status on bank_requests(status, id desc);`,
  `create table if not exists support_tickets (
     id integer primary key autoincrement,
     user_id text not null,
     subject text not null,
     body text not null,
     status text default 'open',
     assigned_to text,
     closed_by text,
     created_at text default (datetime('now')),
     updated_at text
   );`,
  `create index if not exists ix_st_user on support_tickets(user_id, id desc);`,
  `create index if not exists ix_st_status on support_tickets(status, id desc);`,
  `create table if not exists feedback_entries (
     id integer primary key autoincrement,
     user_id text not null,
     body text not null,
     status text default 'new',
     created_at text default (datetime('now'))
   );`,
  `create index if not exists ix_fb_created on feedback_entries(id desc);`,
  // กระดานอัตโนมัติรายช่อง: แก้ไขข้อความเดิมแทนการส่งซ้ำเพื่อไม่ให้ช่องรก
  `create table if not exists auto_posts (
     route_key text primary key,
     enabled integer not null default 0,
     channel_id text,
     interval_minutes integer not null default 60,
     layout text not null default 'detailed',
     delivery text not null default 'board',
     last_fingerprint text,
     message_id text,
     last_sent_at text,
     next_run_at text,
     last_status text,
     last_error text,
     updated_by text,
     updated_at text default (datetime('now'))
   );`,
  `create index if not exists ix_auto_posts_due on auto_posts(enabled,next_run_at);`,
  // Distributed leases prevent duplicate analysis/event jobs across multiple bot instances.
  `create table if not exists system_locks (
     lock_key text primary key,
     owner_token text not null,
     expires_at text not null,
     updated_at text default (datetime('now'))
   );`,
  `create index if not exists ix_system_locks_expiry on system_locks(expires_at);`,
  // Durable outbox: completed analysis rounds retry Discord delivery after temporary API/network failures.
  `create table if not exists analysis_run_deliveries (
     run_id integer not null,
     guild_id text not null,
     route_key text not null,
     batch_no integer not null default 0,
     payload_json text not null,
     status text not null default 'pending',
     attempts integer not null default 0,
     next_attempt_at text default (datetime('now')),
     last_error text,
     created_at text default (datetime('now')),
     updated_at text default (datetime('now')),
     delivered_at text,
     primary key (run_id,guild_id,route_key,batch_no)
   );`,
  `create index if not exists ix_analysis_deliveries_pending on analysis_run_deliveries(status,next_attempt_at);`,
  // AI-generated event concepts. Each concept can be offered at most 10 times to one country.
  `create table if not exists event_catalog (
     event_key text primary key,
     category text not null,
     title text not null,
     body text not null,
     impact_min real not null,
     impact_max real not null,
     active integer not null default 1,
     expires_at text not null,
     created_at text default (datetime('now'))
   );`,
  `create index if not exists ix_event_catalog_active on event_catalog(active,expires_at,created_at);`,
  `create table if not exists event_catalog_usage (
     event_key text not null,
     country_key text not null,
     use_count integer not null default 0,
     last_used_at text,
     primary key(event_key,country_key)
   );`,
  `create index if not exists ix_event_catalog_usage_country on event_catalog_usage(country_key,use_count);`,
  // Permanent message archive used by full AI retrospective analysis. Unlike `events`,
  // rows here are never purged after the ordinary analysis queue consumes them.
  `create table if not exists historical_messages (
     message_id text primary key,
     guild_id text,
     channel_id text,
     channel text,
     author text,
     author_id text,
     content text not null,
     ref_id text,
     reaction_summary text,
     created_at text not null,
     source text not null default 'live',
     archived_at text default (datetime('now'))
   );`,
  `create index if not exists ix_historical_messages_time on historical_messages(created_at,message_id);`,
  `create index if not exists ix_historical_messages_channel on historical_messages(channel_id,created_at,message_id);`,
  // Durable, resumable whole-history AI review. Channel cursors and analysis cursors
  // are persisted so large Discord histories continue after process restarts.
  `create table if not exists history_reviews (
     id integer primary key autoincrement,
     status text not null default 'running',
     phase text not null default 'scanning',
     requested_by text,
     guild_id text,
     channels_total integer not null default 0,
     channels_done integer not null default 0,
     channels_failed integer not null default 0,
     messages_total integer not null default 0,
     analyzed_messages integer not null default 0,
     cursor_created_at text,
     cursor_message_id text,
     final_report text,
     error text,
     started_at text default (datetime('now')),
     updated_at text default (datetime('now')),
     finished_at text
   );`,
  `create index if not exists ix_history_reviews_status on history_reviews(status,id);`,
  `create table if not exists history_review_channels (
     review_id integer not null,
     channel_id text not null,
     guild_id text,
     channel_name text,
     before_id text,
     done integer not null default 0,
     failed integer not null default 0,
     scanned_messages integer not null default 0,
     error text,
     updated_at text default (datetime('now')),
     primary key(review_id,channel_id)
   );`,
  `create index if not exists ix_history_review_channels_pending on history_review_channels(review_id,done,failed);`,
  `create table if not exists history_review_chunks (
     review_id integer not null,
     chunk_no integer not null,
     message_count integer not null default 0,
     from_created_at text,
     to_created_at text,
     cursor_message_id text,
     summary text,
     issues_json text not null default '[]',
     created_at text default (datetime('now')),
     primary key(review_id,chunk_no)
   );`,
  `create unique index if not exists ux_history_review_chunks_cursor on history_review_chunks(review_id,cursor_message_id);`,
  // Shared world incidents: one canonical occurrence per two-hour slot, reused by country offers.
  `create table if not exists global_event_library (
     event_key text primary key,
     category text not null,
     title text not null,
     body text not null,
     impact_min real not null,
     impact_max real not null,
     active integer not null default 1,
     created_at text default (datetime('now'))
   );`,
  `create index if not exists ix_global_event_library_active on global_event_library(active,event_key);`,
  `create table if not exists global_event_catalog_usage (
     event_key text primary key,
     use_count integer not null default 0,
     last_used_at text
   );`,
  `create table if not exists global_event_occurrences (
     id integer primary key autoincrement,
     slot_key text not null unique,
     event_key text not null,
     category text not null,
     title text not null,
     body text not null,
     impact_min real not null,
     impact_max real not null,
     cross_effect_run_id integer,
     created_at text default (datetime('now'))
   );`,
  `create index if not exists ix_global_event_occurrences_created on global_event_occurrences(created_at);`,

];

export async function ensureSchema() {
  // Migration that preserves data from the incompatible prototype schema shipped in an earlier test build.
  // Rename, do not drop: the original rows remain available for audit/recovery.
  const shockCols = await q("select name from pragma_table_info('economic_shocks')");
  if (shockCols.length) {
    const cols = new Set(shockCols.map(x => x.name));
    const required = ["fingerprint", "code", "carry_pct", "intensity", "rounds_left"];
    if (!required.every(x => cols.has(x))) {
      const [archive] = await q("select name from sqlite_master where type='table' and name='economic_shocks_legacy_v3'");
      if (!archive) {
        await q("alter table economic_shocks rename to economic_shocks_legacy_v3");
        // index names are database-global; remove only the archived table's indexes so the new table gets fresh indexes
        await q("drop index if exists ix_es_active");
        await q("drop index if exists ix_es_source_event");
      }
    }
  }

  const requestCols = await q("select name from pragma_table_info('bank_requests')");
  if (requestCols.length && !requestCols.some(x => x.name === "request_type")) {
    const [archive] = await q("select name from sqlite_master where type='table' and name='bank_requests_legacy_v3'");
    if (!archive) {
      await q("alter table bank_requests rename to bank_requests_legacy_v3");
      await q("drop index if exists ix_br_user");
      await q("drop index if exists ix_br_status");
    }
  }

  for (const s of SCHEMA) await q(s);
  // Track which accepted owner events have already been evaluated for cross-border effects.
  const awbCols = new Set((await q("select name from pragma_table_info('awb_events')")).map(x => x.name));
  if (awbCols.size && !awbCols.has("cross_effect_run_id")) await q("alter table awb_events add column cross_effect_run_id integer");
  if (awbCols.size && !awbCols.has("global_event_id")) await q("alter table awb_events add column global_event_id integer");
  if (awbCols.size) await q("create index if not exists ix_awb_global_event on awb_events(global_event_id,status)");
  const globalOccurrenceCols = new Set((await q("select name from pragma_table_info('global_event_occurrences')")).map(x => x.name));
  if (globalOccurrenceCols.size && !globalOccurrenceCols.has("cross_effect_run_id")) await q("alter table global_event_occurrences add column cross_effect_run_id integer");
  // Additive migrations: keep every existing support/feedback row and its status.
  const supportCols = new Set((await q("select name from pragma_table_info('support_tickets')")).map(x => x.name));
  if (!supportCols.has("guild_id")) await q("alter table support_tickets add column guild_id text");
  if (!supportCols.has("channel_id")) await q("alter table support_tickets add column channel_id text");
  if (!supportCols.has("thread_id")) await q("alter table support_tickets add column thread_id text");
  if (!supportCols.has("closed_by")) await q("alter table support_tickets add column closed_by text");
  const feedbackCols = new Set((await q("select name from pragma_table_info('feedback_entries')")).map(x => x.name));
  if (!feedbackCols.has("guild_id")) await q("alter table feedback_entries add column guild_id text");
  if (!feedbackCols.has("channel_id")) await q("alter table feedback_entries add column channel_id text");
  if (!feedbackCols.has("thread_id")) await q("alter table feedback_entries add column thread_id text");
  if (!feedbackCols.has("closed_by")) await q("alter table feedback_entries add column closed_by text");
  const watchCols = new Set((await q("select name from pragma_table_info('watch_channels')")).map(x => x.name));
  if (watchCols.size && !watchCols.has("guild_id")) await q("alter table watch_channels add column guild_id text");
  const autoCols = new Set((await q("select name from pragma_table_info('auto_posts')")).map(x => x.name));
  if (!autoCols.has("delivery")) await q("alter table auto_posts add column delivery text not null default 'board'");
  if (!autoCols.has("last_fingerprint")) await q("alter table auto_posts add column last_fingerprint text");
  const currentShockCols = new Set((await q("select name from pragma_table_info('economic_shocks')")).map(x => x.name));
  if (!currentShockCols.has("last_refresh_run_id")) await q("alter table economic_shocks add column last_refresh_run_id integer");
  const currentShockLogCols = new Set((await q("select name from pragma_table_info('economic_shock_log')")).map(x => x.name));
  if (!currentShockLogCols.has("last_refresh_before")) await q("alter table economic_shock_log add column last_refresh_before integer");
  if (!currentShockLogCols.has("rounds_left_before")) await q("alter table economic_shock_log add column rounds_left_before integer");
  if (!currentShockLogCols.has("last_run_id_before")) await q("alter table economic_shock_log add column last_run_id_before integer");

  // D1 read optimization: partial indexes keep queue/status lookups on the small
  // unprocessed subset instead of repeatedly scanning the historical tables.
  // Check table/column existence first so older or partially migrated databases remain safe.
  const tableNames = new Set((await q("select name from sqlite_master where type='table'")).map(x => x.name));
  const ensureReadIndex = async (table, requiredColumns, sql) => {
    if (!tableNames.has(table)) return;
    const columns = new Set((await q(`pragma table_info('${table}')`)).map(x => x.name));
    if (requiredColumns.every(column => columns.has(column))) await q(sql);
  };
  await ensureReadIndex("events", ["id", "analyzed"],
    "create index if not exists ix_v291_events_pending_id on events(id) where analyzed=0");
  await ensureReadIndex("events", ["author_id", "id", "analyzed"],
    "create index if not exists ix_v291_events_pending_author on events(author_id,id) where analyzed=0");
  await ensureReadIndex("events", ["msg_id", "analyzed"],
    "create index if not exists ix_v291_events_analyzed_msg on events(msg_id) where analyzed=1 and msg_id is not null");
  await ensureReadIndex("reactions", ["msg_id", "created_at", "analyzed"],
    "create index if not exists ix_v291_reactions_pending_msg on reactions(msg_id,created_at) where analyzed=0");
  await ensureReadIndex("analysis_runs", ["status", "id"],
    "create index if not exists ix_v291_analysis_runs_status on analysis_runs(status,id)");
  await ensureReadIndex("analysis_runs", ["key"],
    "create index if not exists ix_v291_analysis_runs_key on analysis_runs(key)");
  await ensureReadIndex("analysis_log", ["run_id", "code"],
    "create index if not exists ix_v291_analysis_log_run_code on analysis_log(run_id,code)");
  await ensureReadIndex("awb_events", ["status", "cross_effect_run_id", "code", "id"],
    "create index if not exists ix_v291_awb_events_pending on awb_events(code,id) where status='accepted' and cross_effect_run_id is null");
  await ensureReadIndex("rate_history", ["code", "id"],
    "create index if not exists ix_v291_rate_history_code_id on rate_history(code,id desc)");
  await ensureReadIndex("alerts", ["fired_at", "code"],
    "create index if not exists ix_v291_alerts_open_code on alerts(code) where fired_at is null");
  await ensureReadIndex("representatives", ["user_id", "code"],
    "create index if not exists ix_v291_representatives_user_code on representatives(user_id,code)");
  await ensureReadIndex("currencies", ["owner_id", "code"],
    "create index if not exists ix_v291_currencies_owner on currencies(owner_id,code) where owner_id is not null");
  await ensureReadIndex("guild_auto_posts", ["enabled", "guild_id", "route_key"],
    "create index if not exists ix_v291_auto_enabled_order on guild_auto_posts(enabled,guild_id,route_key) where enabled=1");
  await ensureReadIndex("analysis_run_deliveries", ["status", "next_attempt_at", "run_id", "created_at", "batch_no"],
    "create index if not exists ix_v291_delivery_pending_order on analysis_run_deliveries(status,next_attempt_at,run_id,created_at,batch_no)");

  // Preserve old shock budgets without replaying their original spot-rate changes.
  const [legacyShocks] = await q("select name from sqlite_master where type='table' and name='economic_shocks_legacy_v3'");
  if (legacyShocks) {
    const old = await q("select * from economic_shocks_legacy_v3 order by id");
    for (const x of old) {
      const key = String(x.shock_key || `legacy:${x.id}`);
      const remaining = Number(x.remaining_pct ?? 0);
      const carry = Math.max(-1.25, Math.min(1.25, remaining * 0.18));
      await q(`insert or ignore into economic_shocks
        (fingerprint,code,source_event_id,title,detail,kind,initial_pct,carry_pct,intensity,decay,rounds_left,active,origin_at)
        values (?,?,?,?,?,?,?,?,1,0.72,8,?,?)`, [key, x.code, x.source_type === "awb" ? Number(x.source_id) || null : null,
        x.title || "ผลกระทบเศรษฐกิจเดิม", x.detail || "ย้ายมาจากบัญชีผลกระทบรุ่นก่อน โดยคงอัตรา spot เดิมไว้",
        x.kind || "other", Number(x.initial_change_pct) || 0, carry, Number(x.active) ? 1 : 0, x.created_at || null]);
    }
  }

  const [legacyRequests] = await q("select name from sqlite_master where type='table' and name='bank_requests_legacy_v3'");
  const [requestsMigrated] = await q("select v from meta where k='bank_requests_legacy_migrated_v3'");
  if (legacyRequests && requestsMigrated?.v !== "1") {
    await q(`insert into bank_requests (user_id,request_type,subject,body,status,staff_note,created_at,updated_at)
      select user_id,coalesce(category,'other'),coalesce(title,'คำร้องเดิม'),coalesce(body,''),
      case when status='accepted' then 'accepted' when status='rejected' then 'rejected' else 'pending' end,
      resolution,created_at,updated_at from bank_requests_legacy_v3 where user_id is not null`);
    await q("insert or replace into meta (k,v) values ('bank_requests_legacy_migrated_v3','1')");
  }
}

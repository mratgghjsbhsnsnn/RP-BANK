// ตารางใหม่ของระบบเงินรวม ทองคำ โหมดทดสอบ การแจ้งเตือนราคา และบันทึกการแก้ไข
// บอทสร้างให้อัตโนมัติเมื่อเริ่มทำงาน (create table if not exists) ไม่กระทบตารางเดิม
import { q, qBatch } from "./lib.js";
import { expandCurrencyKindCheck, removeOwnerUniqueConstraint, renameCurrenciesCreateSql, quoteSqlIdentifier, isCorrectCountryOwnerUniqueIndex } from "./currency-schema-compat.js";

export const SCHEMA = [
  // ล็อกการยอมรับสัญญาเปิดสกุลเงินแบบกระจายศูนย์ ป้องกันบอทหลาย instance ทำงานพร้อมกัน
  `create table if not exists currency_action_locks (
     lock_key text primary key,
     lock_token text not null,
     locked_at text not null
   );`,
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
  // ตารางเดิมของการผูก Forum แยกประเทศ (เก็บไว้รองรับฐานข้อมูลเก่า; ระบบใหม่ใช้ world_forums + country_forum_threads)
  `create table if not exists country_forums (
     guild_id text not null,
     code text not null,
     forum_channel_id text not null,
     created_by text not null,
     created_at text default (datetime('now')),
     updated_at text default (datetime('now')),
     primary key (guild_id, code),
     unique (guild_id, forum_channel_id)
   );`,
  `create index if not exists ix_country_forums_channel on country_forums(guild_id, forum_channel_id);`,
  // Forum สถานการณ์โลกหนึ่งห้องต่อเซิร์ฟเวอร์ และกำหนดประเทศเป็นรายกระทู้ย่อย (Thread)
  `create table if not exists world_forums (
     guild_id text primary key,
     forum_channel_id text not null,
     created_by text not null,
     created_at text default (datetime('now')),
     updated_at text default (datetime('now'))
   );`,
  `create unique index if not exists ux_world_forums_channel on world_forums(guild_id,forum_channel_id);`,
  `create table if not exists country_forum_threads (
     guild_id text not null,
     thread_id text not null,
     code text not null,
     created_by text not null,
     created_at text default (datetime('now')),
     updated_at text default (datetime('now')),
     primary key (guild_id,thread_id)
   );`,
  `create index if not exists ix_country_forum_threads_code on country_forum_threads(guild_id,code);`,
  // คลังกลางของสหภาพ แยกจากคลังประเทศสมาชิกอย่างเด็ดขาด
  `create table if not exists union_treasury_accounts (
     union_code text primary key,
     balance real not null default 0 check(balance >= 0),
     fee_enabled integer not null default 0,
     fee_amount real not null default 0,
     fee_revision integer not null default 0,
     next_fee_at text,
     spending_policy text default 'owner_report',
     spending_rules text,
     updated_at text default (datetime('now'))
   );`,
  `create table if not exists union_treasury_sources (
     id integer primary key autoincrement,
     union_code text not null,
     source_type text not null,
     name text not null,
     description text,
     active integer not null default 1,
     created_by text,
     created_at text default (datetime('now'))
   );`,
  `create index if not exists ix_uts_union on union_treasury_sources(union_code, active, id);`,
  `create table if not exists union_treasury_members (
     union_code text not null,
     user_id text not null,
     fee_consent integer not null default 0,
     fee_amount real not null default 0,
     consented_at text,
     updated_at text default (datetime('now')),
     primary key (union_code,user_id)
   );`,
  `create table if not exists union_treasury_ledger (
     id integer primary key autoincrement,
     union_code text not null,
     kind text not null,
     amount real not null,
     signed real not null,
     balance_after real not null,
     source_type text,
     source_name text,
     purpose text,
     counter text,
     by_id text,
     ref text,
     created_at text default (datetime('now'))
   );`,
  `create unique index if not exists ix_utl_ref on union_treasury_ledger(ref) where ref is not null;`,
  `create index if not exists ix_utl_union on union_treasury_ledger(union_code,id);`,
  `create table if not exists union_treasury_investments (
     id integer primary key autoincrement,
     union_code text not null,
     source_ref text not null,
     principal real not null,
     immediate_return real not null default 0,
     quarterly_return real not null default 0,
     quarters_total integer not null default 0,
     quarters_paid integer not null default 0,
     next_due_at text,
     status text not null default 'active',
     purpose text,
     by_id text,
     created_at text default (datetime('now')),
     updated_at text default (datetime('now')),
     unique(source_ref)
   );`,
  `create index if not exists ix_utinv_due on union_treasury_investments(status,next_due_at);`,
  `create table if not exists union_treasury_fee_runs (
     id integer primary key autoincrement,
     union_code text not null,
     user_id text not null,
     period_key text not null,
     amount real not null,
     national_code text,
     status text not null,
     note text,
     created_at text default (datetime('now')),
     unique(union_code,user_id,period_key)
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
  // One shared, multi-party treaty sheet for a union and a country/another union.
  `create table if not exists union_cooperation_contracts (
     id integer primary key autoincrement,
     source_union_code text not null,
     target_code text not null,
     target_kind text not null default 'rp',
     proposer_id text not null,
     signing_scope text not null default 'all', -- all | selected: selected scope grants benefits only to signed source members
     status text not null default 'pending', -- pending | accepted | declined | expired | cancelled
     required_signatures integer not null default 0,
     message_id text,
     channel_id text,
     expires_at text not null,
     signed_at text,
     created_at text default (datetime('now')),
     updated_at text default (datetime('now'))
   );`,
  `create index if not exists ix_ucc_user_source on union_cooperation_contracts(source_union_code,id);`,
  `create index if not exists ix_ucc_target on union_cooperation_contracts(target_code,status,id);`,
  `create unique index if not exists ux_ucc_pending_pair on union_cooperation_contracts(source_union_code,target_code) where status='pending';`,
  `create table if not exists union_cooperation_signers (
     id integer primary key autoincrement,
     contract_id integer not null,
     signer_id text not null,
     side text not null default 'source', -- source | target | both
     country text,
     member_code text,
     is_owner integer not null default 0,
     status text not null default 'pending', -- pending | signed | declined
     decided_at text,
     created_at text default (datetime('now')),
     unique(contract_id,signer_id)
   );`,
  `create index if not exists ix_ucc_signer on union_cooperation_signers(signer_id,status,contract_id);`,
  `create index if not exists ix_ucc_signer_contract on union_cooperation_signers(contract_id,status);`,
  `create table if not exists union_economic_ledger (
     id integer primary key autoincrement,
     proposal_id integer not null,
     union_code text not null,
     member_code text not null,
     gdp_before real not null,
     gdp_after real not null,
     gdp_pct real not null default 0,
     growth_before real not null,
     growth_after real not null,
     reason text,
     created_at text default (datetime('now')),
     unique(proposal_id,member_code)
   );`,
  `create index if not exists ix_uel_union on union_economic_ledger(union_code,id);`,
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
  `create table if not exists account_admin_log (
     id integer primary key autoincrement,
     actor_id text not null,
     action text not null,
     code text not null,
     old_owner_id text,
     new_owner_id text not null,
     reason text not null,
     created_at text default (datetime('now'))
   );`,
  `create index if not exists ix_account_admin_code on account_admin_log(code,id);`,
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
  // ระบบกลยุทธ์โจมตี/ป้องกันค่าเงินในโลก RP ใช้แต้มปฏิบัติการแทนการเดิมพัน
  `create table if not exists strategic_operations (
     id integer primary key autoincrement,
     attacker_code text not null, attacker_owner text not null, target_code text not null,
     strategy text not null, intensity integer not null,
     points real not null, impact_pct real not null, profile text,
     status text default 'creating', created_at text default (datetime('now'))
   );`,
  `create index if not exists ix_strategy_ops_attacker on strategic_operations(attacker_code, created_at);`,
  `create index if not exists ix_strategy_ops_target on strategic_operations(target_code, created_at);`,
  `create table if not exists strategy_actions (
     id integer primary key autoincrement,
     code text not null, owner_id text not null, action text not null,
     points real not null, target_code text,
     created_at text default (datetime('now'))
   );`,
  `create index if not exists ix_strategy_actions_code on strategy_actions(code, created_at);`,
  `create table if not exists strategic_shields (
     code text primary key, strength real not null default 0.35, shield_type text not null default 'all',
     expires_at text not null, activated_by text, created_at text default (datetime('now'))
   );`,
  `create table if not exists strategic_plans (
     plan_id text primary key, owner_id text not null, attacker_code text not null,
     target_code text not null, stage text not null default 'strategy',
     strategy text, intensity integer, doctrine text, profile text, ai_analysis text,
     expires_at text not null, created_at text default (datetime('now')),
     updated_at text default (datetime('now'))
   );`,
  `create index if not exists ix_strategic_plans_owner on strategic_plans(owner_id,stage,created_at);`,
  `create table if not exists strategic_shield_locks (
     code text primary key, locked_until text not null, created_at text default (datetime('now'))
   );`,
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
     created_by text,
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
  // หลักสูตรอบรมก่อนใช้งาน: เก็บความคืบหน้าและผลผ่านแยกจากข้อมูลเศรษฐกิจจริง
  `create table if not exists training_sessions (
     user_id text not null, guild_id text not null, thread_id text not null, message_id text,
     phase text not null default 'lesson', step integer not null default 0,
     sim_stage integer not null default 0, sample_text text, feedback_text text,
     course_type text not null default 'full', training_version text, scenario_id text,
     practical_score integer not null default 0, case_scores text not null default '{}',
     exam_index integer not null default 0, exam_score integer not null default 0,
     status text not null default 'active', started_at text default (datetime('now')),
     updated_at text default (datetime('now')), primary key (user_id,guild_id)
   );`,
  `create index if not exists ix_training_thread on training_sessions(thread_id,status);`,
  `create table if not exists training_attempts (
     id integer primary key autoincrement, user_id text not null, guild_id text not null,
     training_version text not null, course_type text not null, scenario_id text not null,
     stage integer not null, attempt integer not null default 1, response_json text not null,
     assessment_json text not null, score integer not null, command_audit_json text,
     created_at text default (datetime('now'))
   );`,
  `create index if not exists ix_training_attempts_user on training_attempts(user_id,guild_id,training_version,created_at);`,
  `create table if not exists training_completions (
     user_id text primary key, guild_id text not null, score integer not null,
     total integer not null, thread_id text, training_version text default '', completed_at text default (datetime('now'))
   );`,
  // ผลการอบรมแยกตามหลักสูตร: mandatory1 + mandatory2 ปลดล็อกระบบ; analysis เป็นทางเลือก
  `create table if not exists training_course_completions (
     user_id text not null, guild_id text not null, course_id text not null,
     score integer not null, total integer not null default 100, thread_id text,
     training_version text not null, completed_at text default (datetime('now')),
     primary key (user_id,guild_id,course_id,training_version)
   );`,
  `create index if not exists ix_training_course_user on training_course_completions(user_id,guild_id,training_version);`,
  // ยศสมาชิกส่วนกลาง: ถอนเฉพาะยศที่บอทเป็นผู้มอบเท่านั้น
  `create table if not exists shared_role_grants (
     user_id text primary key, granted_at text default (datetime('now'))
   );`,
  // ผู้ช่วยส่วนตัว (/agent): บันทึกถาวร · เตือนความจำ · โหมดสั่งงาน
  `create table if not exists agent_notes (
     id integer primary key autoincrement,
     guild_id text not null, user_id text not null, text text not null,
     created_at text default (datetime('now'))
   );`,
  "create index if not exists ix_agent_notes_user on agent_notes(guild_id,user_id,id)",
  `create table if not exists agent_reminders (
     id integer primary key autoincrement,
     guild_id text not null, user_id text not null, channel_id text, text text not null,
     due_at text not null, status text not null default 'pending',
     created_at text default (datetime('now'))
   );`,
  "create index if not exists ix_agent_reminders_due on agent_reminders(status,due_at)",
  `create table if not exists agent_prefs (
     guild_id text not null, user_id text not null, autonomy text not null default 'ask',
     updated_at text default (datetime('now')),
     primary key (guild_id,user_id)
   );`,
  // API compatibility endpoint and personal Agent profiles are separate from Ani's knowledge assistant.
  `create table if not exists agent_api_settings (
     guild_id text not null, user_id text not null,
     provider text not null check(provider in ('openrouter','google','groq','custom')),
     api_base_url text,
     updated_at text default (datetime('now')),
     primary key (guild_id,user_id)
   );`,
  `create table if not exists agent_profiles (
     guild_id text not null, user_id text not null, profile_key text not null,
     name text not null, instructions text not null default '',
     created_at text default (datetime('now')), updated_at text default (datetime('now')),
     primary key (guild_id,user_id,profile_key)
   );`,
  `create table if not exists agent_profile_prefs (
     guild_id text not null, user_id text not null, active_profile_key text not null default 'main',
     updated_at text default (datetime('now')),
     primary key (guild_id,user_id)
   );`,
  `create table if not exists agent_routines (
     id integer primary key autoincrement,
     guild_id text not null, user_id text not null, name text not null,
     channel_id text not null, profile_key text not null default 'main',
     local_time text not null, timezone text not null default 'Asia/Bangkok',
     prompt text not null default '', enabled integer not null default 1,
     next_run_at text not null, created_at text default (datetime('now')),
     updated_at text default (datetime('now'))
   );`,
  `create index if not exists ix_agent_routines_due on agent_routines(enabled,next_run_at);`,
  `create index if not exists ix_agent_routines_owner on agent_routines(guild_id,user_id,id);`,
  `create table if not exists agent_jobs (
     id integer primary key autoincrement,
     routine_id integer not null, guild_id text not null, user_id text not null,
     profile_key text not null default 'main', channel_id text not null,
     prompt_snapshot text not null default '', dedupe_key text not null unique,
     scheduled_for text not null, status text not null default 'queued'
       check(status in ('queued','running','completed','failed','cancelled','skipped')),
     attempts integer not null default 0, run_after text not null default (datetime('now')),
     locked_at text, result_text text, message_id text, error_code text,
     created_at text default (datetime('now')), completed_at text
   );`,
  `create index if not exists ix_agent_jobs_due on agent_jobs(status,run_after,id);`,
  `create index if not exists ix_agent_jobs_routine on agent_jobs(routine_id,created_at);`,
  // พักโรลชั่วคราว: หนึ่งแถวต่อหนึ่งช่วงพัก (ended_at = กลับมาก่อนกำหนด วันที่เหลือคืนโควต้า)
  `create table if not exists rest_stints (
     id integer primary key autoincrement,
     user_id text not null,
     started_at text not null,
     ends_at text not null,
     ended_at text,
     currency_code text,
     frozen_rate real,
     created_at text default (datetime('now'))
   );`,
  "create index if not exists ix_rest_user on rest_stints(user_id,id)",
  `create table if not exists rest_upgrade_offers (
     id integer primary key autoincrement,
     user_id text not null,
     stint_id integer not null unique,
     status text not null default 'pending',
     sent_at text default (datetime('now')),
     responded_at text
   );`,
  `create table if not exists rest_resumptions (
     stint_id integer primary key,
     user_id text not null,
     started_at text not null,
     resumed_at text not null,
     processed_at text
   );`,
  `create table if not exists rest_annual_rewards (
     user_id text not null,
     earned_year integer not null,
     bonus_days integer not null default 10,
     created_at text default (datetime('now')),
     primary key (user_id,earned_year)
   );`,
  `create table if not exists rest_roll_months (
     user_id text not null,
     code text not null,
     year integer not null,
     month integer not null,
     first_event_at text not null,
     primary key (user_id,code,year,month)
   );`,
  `create index if not exists ix_rest_roll_months_year on rest_roll_months(user_id,code,year);`,
  // ห้อง Ticket จากปุ่มแผง: ใช้ตารางของตัวเอง เพราะฐานข้อมูลเดิมมี support_tickets โครงสร้างเก่า (subject NOT NULL)
  `create table if not exists ticket_rooms (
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
  // ราคาแร่ (Beta): แถวในตารางนี้มีผลเหนือราคาอ้างอิงในโค้ด
  `create table if not exists minerals (
     key text primary key, name text not null, unit text not null,
     price real not null, base real not null, prev real,
     origin text not null default 'catalog', -- catalog | ai | custom
     description text, creator_id text, analysis text, analyzed_at text,
     created_at text default (datetime('now'))
   );`,
  `create table if not exists mineral_history (
     id integer primary key autoincrement,
     key text not null, price real not null, source text,
     at text default (datetime('now'))
   );`,
  "create index if not exists ix_mineral_history_key on mineral_history(key,id)",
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
  // บันทึกการคัดกรองความเสี่ยงฟองสบู่ค่าเงิน (ทั้งการสุ่มตามธรรมชาติและคำสั่งผู้ดูแล)
  `create table if not exists currency_bubble_events (
     id integer primary key autoincrement,
     code text not null,
     trigger_type text not null,              -- natural | admin
     risk_score real not null,
     confidence real not null,
     impact_pct real not null,
     evidence text,
     event_id integer,
     status text default 'dispatching',       -- dispatching | sent | undelivered
     created_at text default (datetime('now'))
   );`,
  `create index if not exists ix_bubble_code_date on currency_bubble_events(code, created_at);`,
  `create index if not exists ix_bubble_created on currency_bubble_events(created_at);`,
  // v5.1 สถานะเฝ้าระวังฟองสบู่แบบลับต่อสกุลเงิน (เก็บเฉพาะฝั่งระบบ/แอดมิน ไม่ประกาศสาธารณะ)
  `create table if not exists bubble_watch (
     code text primary key,
     last_review_at text,
     review_count integer default 0,
     last_score real default 50,
     last_action text,                     -- hold | trim | lift | burst_fragile | burst_signs | burst_forced | burst_admin
     last_pop_at text,
     pop_count integer default 0,
     latest_rate real,
     evidence text,
     updated_at text default (datetime('now'))
   );`,
  `create index if not exists ix_bw_score on bubble_watch(last_score, latest_rate);`,
  // v5.2 แผนลดค่าเงินลับของผู้ดูแล (แบ่งก้าวเล็กๆ กระจายเวลา · เห็นเฉพาะแอดมิน)
  `create table if not exists bubble_trims (
     id integer primary key autoincrement,
     code text not null,
     total_pct real not null,
     steps_total integer not null,
     steps_done integer not null default 0,
     plan text not null,                   -- JSON ตัวคูณของแต่ละก้าว
     interval_min real default 60,
     next_due text,
     status text not null default 'active', -- active | done | cancelled
     by_id text,
     created_at text default (datetime('now')),
     finished_at text
   );`,
  `create index if not exists ix_bt_status_due on bubble_trims(status, next_due);`,
  // v5.3 บันทึกการจิ้มสกุลเงินด้วยมือของแอดมิน (ใช้บังคับพัก/เพดานรายสัปดาห์ และตรวจสอบย้อนหลัง)
  `create table if not exists bubble_admin_log (
     id integer primary key autoincrement,
     code text not null,
     kind text not null,                   -- pop | trim
     pct real not null,
     reason text,
     by_id text,
     created_at text default (datetime('now'))
   );`,
  `create index if not exists ix_bal_code on bubble_admin_log(code, created_at);`,
  // v5.4 ข้อมูลการคลังละเอียดที่ผู้เล่นรายงานเพิ่ม (/treasury fill) · รายงานคลังอัตโนมัติใช้เทียบกับที่ระบบคำนวณ
  `create table if not exists econ_ext (
     code text primary key,
     tax_total_year real,
     tax_personal_year real,
     tax_corp_year real,
     tax_vat_year real,
     note_p1 text,
     customs_year real,
     tax_property_year real,
     resource_year real,
     soe_year real,
     note_p2 text,
     fees_year real,
     aid_in_year real,
     aid_out_year real,
     interest_year real,
     note_p3 text,
     budget_total_year real,
     budget_revenue_year real,
     budget_capex_year real,
     budget_contingency_year real,
     note_p4 text,
     salary_year real,
     civil_servants real,
     pension_year real,
     subsidy_year real,
     note_p5 text,
     defense_year real,
     edu_year real,
     health_year real,
     infra_year real,
     note_p6 text,
     cash_now real,
     fx_reserves real,
     gold_tonnes real,
     wealth_fund real,
     note_p7 text,
     state_assets real,
     debt_dom real,
     debt_for real,
     debt_avg_rate real,
     note_p8 text,
     arrears real,
     guarantees real,
     labor_force real,
     avg_wage_year real,
     note_p9 text,
     rate_income real,
     rate_corp real,
     rate_vat real,
     exports_year real,
     note_p10 text,
     imports_year real,
     fdi_year real,
     remit_year real,
     tourism_year real,
     note_p11 text,
     tax_policy_note text,
     budget_plan text,
     notes text,
     note_assumptions text,
     note_changes text,
     updated_at text,
     by_id text
   );`,
  // v5.5 บัญชีเคลื่อนไหวเงินคลัง (เบิก ถอน ฝาก โอน หักจากการโรลอัตโนมัติ ปรับยอด) · ยอดคงเหลืออยู่ที่ economies.treasury
  `create table if not exists treasury_ledger (
     id integer primary key autoincrement,
     code text not null,
     kind text not null,                   -- draw | withdraw | deposit | transfer_out | transfer_in | rp_spend | calibrate | credit | debit | refund
     amount real not null,                 -- จำนวนเงินบวกเสมอ (USD)
     signed real not null,                 -- ผลต่อเงินคลังสุทธิ (+ เข้า / − ออก)
     balance_after real,
     category text, purpose text, counter text, by_id text,
     source text,                          -- cmd | rp | admin | system
     ref text,                             -- กันบันทึกซ้ำ (เช่น รหัสข้อความโรล)
     circulation real not null default 0, -- ผลต่อเงินหมุนเวียนนอกภาครัฐ (+ คืนสู่ตลาด / - ดูดกลับด้วยภาษี)
     refunded integer not null default 0,
     created_at text default (datetime('now'))
   );`,
  `create unique index if not exists ix_tl_ref on treasury_ledger(ref) where ref is not null;`,
  `create index if not exists ix_tl_code on treasury_ledger(code, id);`,
  // รายงานปิดปีงบประมาณและป้องกันประมวลผลไตรมาสซ้ำเมื่อ D1 สะดุดระหว่างทำงาน
  `create table if not exists economy_fiscal_years (
     code text not null, fiscal_year integer not null,
     tax_total real not null default 0, tariff_total real not null default 0,
     export_total real not null default 0, import_total real not null default 0,
     spend_total real not null default 0, interest_total real not null default 0,
     gdp real, population real, closed_at text default (datetime('now')),
     primary key (code, fiscal_year)
   );`,
  `create table if not exists economy_tick_runs (
     code text not null, cycle_key text not null,
     pct real not null default 0, locked integer not null default 0,
     old_rating text, new_rating text, growth real, infl real, gdp real,
     forced real not null default 0, reserve_crisis integer not null default 0,
     phase_done integer not null default 0,
     processed_at text default (datetime('now')),
     primary key (code, cycle_key)
   );`,
  `create index if not exists ix_etr_cycle on economy_tick_runs(cycle_key, phase_done);`,
  `create table if not exists economy_lender_payments (
     debtor_code text not null, cycle_key text not null, lender_code text not null,
     amount real not null default 0, applied integer not null default 0,
     primary key (debtor_code, cycle_key, lender_code)
   );`,
  `create index if not exists ix_elp_pending on economy_lender_payments(cycle_key, applied, lender_code);`,
  // สำเนาประวัติก่อนคำสั่งลบ เพื่อให้ผู้ดูแลกู้คืนได้ภายหลัง
  `create table if not exists history_archives (
     id integer primary key autoincrement,
     archive_id text not null, code text not null, table_name text not null,
     row_id integer, payload text not null, archived_by text,
     reason text, archived_at text default (datetime('now')), restored_at text
   );`,
  `create index if not exists ix_history_archives_lookup on history_archives(code, table_name, archived_at);`,
  // v5.6 บันทึกสถานะ/กันประมวลผลซ้ำของรายจ่ายจากโรล (ประมวลผลและหักเงินทันที)
  `create table if not exists treasury_pending (
     id integer primary key autoincrement,
     ref text not null,                    -- msg:<รหัสข้อความโรล>
     code text not null, user_id text not null,
     channel_id text, message_id text, msg_url text,
     amount real not null, category text, summary text, is_debt integer not null default 0,
     status text not null default 'pending',   -- pending (ระหว่างประมวลผล) | confirmed | failed | expired (คำขอรุ่นเก่า)
     investment_json text,
     investment_registered integer not null default 0,
     prompt_channel_id text, prompt_message_id text,
     expires_at text, decided_at text, result text,
     created_at text default (datetime('now'))
   );`,
  `create unique index if not exists ix_tp_ref on treasury_pending(ref);`,
  `create index if not exists ix_tp_status on treasury_pending(status, expires_at);`,
  `create table if not exists treasury_investments (
     id integer primary key autoincrement,
     code text not null,
     source_ref text not null,
     principal real not null,
     immediate_return real not null default 0,
     quarterly_return real not null default 0,
     quarters_total integer not null default 0,
     quarters_paid integer not null default 0,
     next_due_at text,
     status text not null default 'active',
     purpose text,
     by_id text,
     created_at text default (datetime('now')),
     updated_at text default (datetime('now')),
     unique(source_ref)
   );`,
  `create index if not exists ix_tinv_due on treasury_investments(status,next_due_at);`,
  `create table if not exists union_rp_impacts (
     id integer primary key autoincrement,
     ref text not null unique,
     union_code text not null,
     amount real not null,
     category text,
     purpose text,
     status text not null default 'pending',
     applied_at text,
     investment_json text,
     investment_registered integer not null default 0,
     created_at text default (datetime('now'))
   );`,
  `create index if not exists ix_urpi_status on union_rp_impacts(status,id);`,
  `create table if not exists union_rp_pending (
     id integer primary key autoincrement,
     ref text not null,
     union_code text not null,
     member_code text,
     user_id text not null,
     amount real not null,
     category text,
     purpose text,
     channel_id text,
     message_id text not null,
     msg_url text,
     status text not null default 'pending',
     investment_json text,
     approved_by text,
     ledger_id integer,
     created_at text default (datetime('now')),
     decided_at text
   );`,
  `create unique index if not exists ix_urp_ref on union_rp_pending(ref);`,
  `create index if not exists ix_urp_status on union_rp_pending(union_code,status,id);`,
  `create table if not exists fiscal_review_log (
     id integer primary key autoincrement,
     code text not null,
     source_json text not null,
     adjusted_json text not null,
     reasons text,
     reviewer text,
     created_at text default (datetime('now'))
   );`,
  `create index if not exists ix_frl_code on fiscal_review_log(code,id);`,
  `create table if not exists bubble_contagion_log (
     event_id integer not null, origin_code text not null, target_code text not null,
     created_at text default (datetime('now')), primary key(event_id,target_code)
   );`,
  // v5.3 วิกฤตฟองสบู่: ดิ่งต่อเนื่องจนกว่ารัฐจะมีนโยบายแก้ไข
  `create table if not exists bubble_crisis (
     code text primary key,
     status text not null default 'active',   -- active | resolved
     source text,                              -- fragile | signs | forced | event | pressure
     start_rate real,
     started_at text default (datetime('now')),
     last_step_at text,
     steps integer not null default 0,
     start_policy_rate real, start_tax real, start_spend real,
     ok_streak integer not null default 0,
     score integer not null default 0,
     resolved_at text, resolved_by text, note text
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

  // ===== v2.5.0 ภูมิภาค =====
  `create table if not exists regions (
     id integer primary key autoincrement,
     name text not null unique,
     emoji text,
     description text,
     created_by text,
     created_at text default (datetime('now'))
   );`,
  `create table if not exists currency_regions (
     code text primary key,
     region_id integer not null,
     set_by text,                          -- user id ผู้เลือกเอง หรือ admin:<id> เมื่อผู้ดูแลระบบกำหนดให้
     set_at text default (datetime('now'))
   );`,
  `create index if not exists ix_cr_region on currency_regions(region_id);`,
  // บันทึกการส่งแบบสอบถามภูมิภาคให้ทุกคน (ส่งย้อนหลัง) เพื่อเตือนซ้ำเฉพาะคนที่ยังไม่เลือก
  `create table if not exists region_prompts (
     user_id text primary key,
     sent_at text default (datetime('now')),
     reminders integer default 0,
     last_remind text
   );`,
  // ===== v2.5.0 สงครามค่าเงิน (เดิมพันด้วยมูลค่าค่าเงินจริง ไม่ใช้แต้ม) =====
  `create table if not exists war_ops (
     id integer primary key autoincrement,
     attacker_code text not null, attacker_owner text not null, target_code text not null,
     strategy text not null, doctrine text, stake_pct real not null,
     wins integer default 0, outcome text,
     target_pct real default 0, attacker_pct real default 0,
     p_rounds text, detail text,
     status text default 'creating',        -- creating | applied | failed
     created_at text default (datetime('now'))
   );`,
  `create index if not exists ix_war_attacker on war_ops(attacker_code, created_at);`,
  `create index if not exists ix_war_target on war_ops(target_code, created_at);`,
  `create unique index if not exists ix_war_one_creating on war_ops(attacker_code) where status='creating';`,
  // ===== v2.5.0 สัญญา: บันทึกว่าผู้ใช้อ่านครบทุกหน้า และข้อกำหนดที่ยอมรับ =====
  `create table if not exists contract_acks (
     contract_id integer primary key,
     user_id text not null,
     version text not null,
     accepted_at text default (datetime('now'))
   );`,

  // ===== v2.6.0 เศรษฐกิจประเทศ =====
  `create table if not exists economies (
     code text primary key,
     pop real not null, gdp real not null,                    -- ประชากร (คน) · GDP รายปี (USD)
     agri real default 10, ind real default 30, serv real default 60,   -- สัดส่วนภาคเศรษฐกิจ (%)
     growth real default 3, infl real default 2.5, unemp real default 5, stab real default 65,
     policy_rate real default 3, tax real default 25, spend real default 26,   -- ดอกเบี้ยนโยบาย · รายได้รัฐ/รายจ่ายรัฐ (% GDP)
     a_edu real default 20, a_health real default 15, a_infra real default 20, a_def real default 10, a_welfare real default 25, a_admin real default 10,
     cash real default 0, reserves real default 0, money real default 0, invest_pool real default 0, shock real default 0, printed_q real default 0,
     score real default 0, rate_prev real, rating text default 'BBB', printed_total real default 0, trade_bal real default 0,
     gov text, capital text, setup_at text default (datetime('now')), setup_locked integer default 0,
     last_tick text, ticks integer default 0, flags text
   );`,
  `create table if not exists econ_debts (
     id integer primary key autoincrement,
     code text not null, kind text not null,                  -- domestic | foreign | awb | country
     lender text, principal real not null, rate real not null, purpose text,
     status text default 'active', created_at text default (datetime('now'))
   );`,
  `create index if not exists ix_ed_code on econ_debts(code, status);`,
  `create index if not exists ix_ed_lender on econ_debts(lender, status);`,
  `create table if not exists econ_loans (
     id integer primary key autoincrement,
     borrower text not null, lender text not null, amount real not null, rate real not null, purpose text,
     status text default 'pending', created_at text default (datetime('now')), expires_at text, decided_at text
   );`,
  `create index if not exists ix_el_status on econ_loans(status, expires_at);`,
  `create table if not exists econ_history (
     code text not null, day text not null, gdp real, pop real, growth real, infl real, unemp real,
     debt real, reserves real, rating text, stab real,
     primary key (code, day)
   );`,
  `create table if not exists econ_log (
     id integer primary key autoincrement,
     code text not null, kind text not null, amount real, detail text, created_at text default (datetime('now'))
   );`,
  `create index if not exists ix_elog_code on econ_log(code, kind, created_at);`,
  // เครือข่ายเศรษฐกิจหลายชั้น: ประเทศ/สหภาพ/ความสัมพันธ์/เหตุการณ์/ผลส่งผ่าน (รหัสทั้งหมด dynamic)
  `create table if not exists economic_network_edges (
     id integer primary key autoincrement,
     from_node text not null, to_node text not null,
     relation text not null, weight real not null default 0.1,
     source_ref text not null,
     expires_at text,
     active integer not null default 1,
     updated_at text default (datetime('now')),
     unique(from_node,to_node,relation,source_ref)
   );`,
  `create index if not exists ix_ene_from on economic_network_edges(from_node,active);`,
  `create index if not exists ix_ene_to on economic_network_edges(to_node,active);`,
  `create table if not exists economic_network_events (
     ref text primary key,
     origin_node text not null,
     counterparty_node text,
     event_type text not null,
     category text,
     amount_usd real not null default 0,
     polarity real not null default 1,
     skip_codes_json text,
     details text,
     status text not null default 'pending',
     result_json text,
     created_at text default (datetime('now')),
     processed_at text
   );`,
  `create index if not exists ix_enev_status on economic_network_events(status,created_at);`,
  `create table if not exists economic_network_effects (
     id integer primary key autoincrement,
     ref text not null,
     target_code text not null,
     depth integer not null default 1,
     weight real not null default 0,
     exposure_usd real not null default 0,
     shock_delta real not null default 0,
     detail text,
     status text not null default 'pending',
     applied_at text,
     unique(ref,target_code)
   );`,
  `create index if not exists ix_enee_status on economic_network_effects(ref,status);`,
  // ===== v3.4.0 บัญชีเว็บ =====
  `create table if not exists site_pages (slug text primary key, title text not null, body text not null, hash text, updated_at text default (datetime('now')));`,
  `create table if not exists web_accounts (user_id text primary key, salt text not null, pw_hash text not null, is_admin integer default 0, disabled integer default 0, created_at text default (datetime('now')), last_login text);`,
  `create table if not exists web_codes (user_id text primary key, code_hash text not null, is_admin integer default 0, issued_by text, expires_at text not null);`,
  `create table if not exists web_sessions (token_hash text primary key, user_id text not null, expires_at text not null, created_at text default (datetime('now')));`,
  `create index if not exists ix_ws_user on web_sessions(user_id);`,
  `create table if not exists web_audit (id integer primary key autoincrement, user_id text, kind text, detail text, created_at text default (datetime('now')));`,
  `create index if not exists ix_wa_user on web_audit(user_id, kind, created_at);`,
  // ทะเบียนเซิร์ฟเวอร์ Discord ที่บอทเคยเข้าร่วม และสถานะบล็อกถาวรโดยผู้สร้างบอท
  `create table if not exists bot_guilds (
     guild_id text primary key,
     guild_name text not null,
     owner_id text,
     member_count integer,
     present integer not null default 1,
     blocked integer not null default 0,
     block_reason text,
     blocked_by text,
     blocked_at text,
     first_joined_at text default (datetime('now')),
     last_seen_at text default (datetime('now')),
     left_at text
   );`,
  `create index if not exists ix_bot_guilds_present on bot_guilds(present, blocked);`,
  `create table if not exists bot_guild_audit (
     id integer primary key autoincrement,
     guild_id text not null,
     action text not null,
     actor_id text not null,
     reason text,
     created_at text default (datetime('now'))
   );`,
  `create index if not exists ix_bot_guild_audit_guild on bot_guild_audit(guild_id, id);`,

  // ===== v5.0 ตลาดการค้าโลก (สินค้า รูปภาพ สเปค ราคา จำนวน ดีล และการเจรจา) =====
  `create table if not exists trade_listings (
     id integer primary key autoincrement,
     seller_code text not null, seller_id text not null,
     title text not null, detail text, spec text,
     image_url text,                       -- รูปสินค้าเก็บเป็น URL ตรงตามข้อกำหนด
     category text default 'other', unit text default 'unit',
     price real not null,                  -- ราคา USD ต่อหน่วย
     qty real not null, qty_sold real default 0,
     secret integer default 0,            -- 1 = ขายลับ ไม่ประกาศลงช่อง auto channel
     promo integer default 0, promo_until text,
     status text default 'active',         -- active | closed | sold | expired
     created_at text default (datetime('now')), updated_at text, expires_at text
   );`,
  `create index if not exists ix_tl_seller on trade_listings(seller_code, status);`,
  `create index if not exists ix_tl_public on trade_listings(status, secret, category);`,
  `create table if not exists trade_deals (
     id integer primary key autoincrement,
     listing_id integer not null,
     buyer_code text not null, buyer_id text not null,
     seller_code text not null, seller_id text not null,
     qty real not null, unit_price real not null, total_usd real not null,
     mode text default 'direct',           -- direct = เจรจาเอง · bot = บอทเป็นตัวกลางเจรจา
     secret integer default 0,
     status text default 'proposed',       -- proposed | counter | agreed | signed | executed | declined | cancelled | expired
     terms text, notes text,
     buyer_ok integer default 0, seller_ok integer default 0,
     bot_round integer default 0,
     created_at text default (datetime('now')), updated_at text, expires_at text, signed_at text, exec_at text
   );`,
  `create index if not exists ix_td_buyer on trade_deals(buyer_id, status);`,
  `create index if not exists ix_td_seller on trade_deals(seller_id, status);`,
  `create index if not exists ix_td_listing on trade_deals(listing_id, status);`,
  `create table if not exists trade_chat (
     id integer primary key autoincrement,
     deal_id integer not null,
     party text not null,                  -- buyer | seller | bot
     via text default 'direct',            -- direct | bot
     message text not null, price real, qty real,
     created_at text default (datetime('now'))
   );`,
  `create index if not exists ix_tc_deal on trade_chat(deal_id, id);`,
  `create table if not exists trade_events (
     id integer primary key autoincrement,
     deal_id integer, listing_id integer,
     actor_code text, actor_id text, kind text not null, detail text, amount real,
     created_at text default (datetime('now'))
   );`,
  `create index if not exists ix_te_deal on trade_events(deal_id, id);`,
  // สัญญาระบบใหม่ฉบับ 5.0 (ตลาดโลก/เศรษฐกิจขยาย): แยกตารางจากสัญญาหลักเพื่อไม่กระทบข้อมูลเดิม
  `create table if not exists feat_acks (
     user_id text not null, code text, version text not null,
     status text default 'accepted',         -- accepted | declined
     accepted_at text default (datetime('now')),
     primary key (user_id, version)
   );`,
  `create index if not exists ix_fa_version on feat_acks(version, status);`,
  // API credentials for each user's personal AI Agent. The API key is AES-256-GCM ciphertext only.
  `create table if not exists agent_credentials (
     guild_id text not null,
     user_id text not null,
     provider text not null check(provider in ('openrouter','google','groq')),
     model text not null,
     encrypted_key text,
     created_at text default (datetime('now')),
     updated_at text default (datetime('now')),
     primary key (guild_id,user_id)
   );`,
  `create index if not exists ix_agent_credentials_updated on agent_credentials(updated_at);`,
  // Agent write operations are staged as single-use approvals. Payloads contain action data only, never provider credentials.
  `create table if not exists agent_action_approvals (
     id integer primary key autoincrement,
     guild_id text not null,
     requester_id text not null,
     action_type text not null,
     payload_json text not null,
     status text not null default 'pending' check(status in ('pending','executing','executed','rejected','expired','failed')),
     result_text text,
     created_at text default (datetime('now')),
     expires_at text not null,
     approved_at text,
     approved_by text,
     executed_at text
   );`,
  `create index if not exists ix_agent_approvals_owner on agent_action_approvals(guild_id,requester_id,status,id);`,
  `create index if not exists ix_agent_approvals_expiry on agent_action_approvals(status,expires_at);`,

];

// คอลัมน์ใหม่ของตารางเดิม (เพิ่มได้ครั้งเดียว: ถ้ามีอยู่แล้วให้ข้าม)
const ALTERS = [
  "alter table union_treasury_sources add column updated_at text",
  "alter table union_treasury_sources add column updated_by text",
  "alter table treasury_pending add column investment_json text",
  "alter table treasury_pending add column investment_registered integer not null default 0",
  "alter table union_rp_pending add column investment_json text",
  "alter table union_rp_impacts add column investment_json text",
  "alter table union_rp_impacts add column investment_registered integer not null default 0",
  "alter table currencies add column initial_rate real", // มูลค่าเริ่มต้น ณ วันที่สร้างสกุลเงิน ใช้เป็นพื้นขั้นต่ำถาวร
  "alter table econ_ext add column note_p1 text",
  "alter table econ_ext add column note_p2 text",
  "alter table econ_ext add column note_p3 text",
  "alter table econ_ext add column budget_total_year real",
  "alter table econ_ext add column budget_revenue_year real",
  "alter table econ_ext add column budget_capex_year real",
  "alter table econ_ext add column budget_contingency_year real",
  "alter table econ_ext add column note_p4 text",
  "alter table econ_ext add column note_p5 text",
  "alter table econ_ext add column note_p6 text",
  "alter table econ_ext add column note_p7 text",
  "alter table econ_ext add column note_p8 text",
  "alter table econ_ext add column note_p9 text",
  "alter table econ_ext add column note_p10 text",
  "alter table econ_ext add column note_p11 text",
  "alter table econ_ext add column note_assumptions text",
  "alter table econ_ext add column note_changes text",
  "alter table econ_ext add column bound_at text",
  "alter table econ_ext add column bound_tax_at text",
  "alter table econ_ext add column bound_alloc_at text",
  "alter table econ_ext add column bound_stock_at text",
  "alter table econ_ext add column bound_debt_at text",
  "alter table awb_events add column scope text default 'state'",      // state | multi | all
  "alter table awb_events add column group_id integer",                // world_events.id (ถ้าเป็นเหตุการณ์ระดับโลก)
  "alter table awb_events add column actor_code text",                 // ประเทศผู้ก่อเหตุ/ต้นเหตุ (เช่น ประเทศที่ขึ้นภาษี) ถ้ามี
  "alter table awb_events add column cause text",                      // ที่มา/ต้นเหตุของเหตุการณ์ที่แสดงให้เจ้าของสกุลเงินเห็น
  "alter table awb_events add column region_id integer",
  "alter table world_events add column origin_code text",
  "alter table world_events add column cause text",
  "alter table strategic_plans add column stake real",
  "alter table strategic_plans add column scouted integer default 0",
  "alter table contracts add column created_at text",          // เวลาที่ออกสัญญา (v4.0.0: contract.tick และ /audit อ้างคอลัมน์นี้)
  "alter table rest_stints add column currency_code text",
  "alter table rest_stints add column frozen_rate real",
  // v5.0 เศรษฐกิจขยาย: คลังสุทธิ ภาษี/ศุลกากร/ส่งออก/นำเข้า สะสมปีงบประมาณ (4 ไตรมาส)
  "alter table economies add column treasury real default 0",
  "alter table economies add column tax_year real default 0",
  "alter table economies add column tariff_year real default 0",
  "alter table economies add column export_year real default 0",
  "alter table economies add column import_year real default 0",
  "alter table economies add column spend_year real default 0",
  "alter table economies add column interest_year real default 0",
  "alter table treasury_ledger add column circulation real not null default 0",
  "alter table training_sessions add column feedback_text text",
  "alter table training_sessions add column course_type text not null default 'full'",
  "alter table training_sessions add column training_version text",
  "alter table training_sessions add column scenario_id text",
  "alter table training_sessions add column practical_score integer not null default 0",
  "alter table training_sessions add column case_scores text not null default '{}'",
  "alter table training_completions add column training_version text default ''",
  "alter table union_treasury_accounts add column fee_revision integer not null default 0",
  // v5.0.31: แยกการยอมรับราคา (buyer_ok/seller_ok) ออกจากลายเซ็นสัญญา
  "alter table trade_deals add column buyer_signed integer not null default 0",
  "alter table trade_deals add column seller_signed integer not null default 0",
  "alter table events add column channel_id text", // ใช้เรียกคืนข้อความ Discord เพื่อทำเครื่องหมายเมื่อวิเคราะห์เสร็จ
  // v5.0.51: ขอบเขตผู้ลงนามและรหัสประเทศผู้รับสิทธิประโยชน์ในสัญญาร่วมสหภาพ
  "alter table union_cooperation_contracts add column signing_scope text not null default 'all'",
  "alter table union_cooperation_signers add column member_code text",
  "alter table coop_proposals add column created_by text",
  // v5.0.52: เงื่อนไขสนธิสัญญา (ประเภท ขนาด ระยะเวลา ภาคเศรษฐกิจ วงเงิน ฯลฯ) ผลวิเคราะห์ และวันสิ้นสุดข้อตกลง
  "alter table coop_proposals add column terms text",
  "alter table coop_proposals add column analysis text",
  "alter table coop_proposals add column ends_at text",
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

async function ensureStrategicShieldColumns() {
  const columns = await q("pragma table_info(strategic_shields)");
  if (!columns.some(c => c.name === "shield_type")) {
    try { await q("alter table strategic_shields add column shield_type text not null default 'all'"); }
    catch (e) {
      const refreshed = await q("pragma table_info(strategic_shields)").catch(() => []);
      if (!refreshed.some(c => c.name === "shield_type")) throw e;
    }
  }
}


// ---------- ดัชนีของตารางหลัก (v2.5.0) ----------
// สาเหตุหลักที่ D1 ติดลิมิตเร็ว: ตารางหลัก (rate_history, events, analysis_log, reactions, awb_events, contracts) ไม่มีดัชนีเลย
// ทุกคำสั่งที่กรองด้วย code / msg_id / status จึงสแกนทั้งตาราง และ D1 นับทุกแถวที่สแกนเป็น "rows read"
// ตัวสร้างนี้ตรวจดัชนีที่มีอยู่แล้วก่อน (ไม่สร้างซ้ำ) และข้ามตารางที่ไม่มี โดยไม่ลบข้อมูลใดๆ
const WANT_INDEXES = [
  ["rate_history", ["code", "id"], "ix_rh_code_id"],
  ["events", ["msg_id"], "ix_ev_msg"],
  ["analysis_log", ["run_id", "code"], "ix_al_run_code"],
  ["analysis_log", ["code", "run_id"], "ix_al_code_run"],
  ["reactions", ["msg_id"], "ix_rx_msg"],
  ["awb_events", ["code", "status"], "ix_awbe_code_status"],
  ["awb_events", ["status", "expires_at"], "ix_awbe_status_exp"],
  ["contracts", ["user_id", "code", "status"], "ix_ct_user_code"],
  ["contracts", ["status", "expires_at"], "ix_ct_status_exp"],
  ["representatives", ["code"], "ix_rep_code"],
  ["currencies", ["owner_id"], "ix_cur_owner"],
  ["gold_log", ["created_at"], "ix_gl_created"],
];
export async function ensureIndexes() {
  const tables = [...new Set(WANT_INDEXES.map(([table]) => table))];
  const infos = await qBatch(tables.map(table => `pragma table_info(${table})`));
  const columnsByTable = new Map(tables.map((table, index) => [table, new Set((infos[index] || []).map(column => column.name))]));
  const names = WANT_INDEXES.map(([, , name]) => name).concat("ix_rx_pending");
  const existingRows = await q(`select name from sqlite_master where type='index' and name in (${names.map(() => "?").join(",")})`, names);
  const existing = new Set(existingRows.map(item => item.name));
  const statements = [];
  for (const [table, cols, name] of WANT_INDEXES) {
    const columns = columnsByTable.get(table) || new Set();
    if (existing.has(name) || !cols.every(column => columns.has(column))) continue;
    statements.push(`create index if not exists ${name} on ${table}(${cols.join(",")})`);
  }
  const reactionColumns = columnsByTable.get("reactions") || new Set();
  if (!existing.has("ix_rx_pending") && reactionColumns.has("created_at") && reactionColumns.has("analyzed")) {
    statements.push("create index if not exists ix_rx_pending on reactions(created_at) where analyzed=0");
  }
  for (let offset = 0; offset < statements.length; offset += 18) await qBatch(statements.slice(offset, offset + 18));
  if (statements.length) console.log("[schema] สร้างดัชนีเพื่อลดการสแกน D1:", statements.length);
  return statements.map(sql => sql.match(/index if not exists ([a-z0-9_]+)/i)?.[1]).filter(Boolean);
}

async function ensureUnionCurrencyKindCompatibility() {
  const [table] = await q("select sql from sqlite_master where type='table' and name='currencies'");
  if (!table?.sql) throw new Error("ไม่พบตาราง currencies ใน D1");
  const expanded = expandCurrencyKindCheck(table.sql);
  const ownerCompat = removeOwnerUniqueConstraint(expanded.sql);
  if (expanded.unsupported || ownerCompat.unsupported) {
    console.warn("[schema] ตรวจพบข้อกำหนด currencies.kind/owner_id รูปแบบที่ยังแก้ให้อัตโนมัติไม่ได้; ข้าม migration เพื่อไม่เสี่ยงทำลายข้อกำหนดเดิม");
    return { migrated: false, unsupported: true };
  }
  if (!expanded.changed && !ownerCompat.changed) return { migrated: false, unsupported: false };

  // การ rebuild ตารางที่มีตารางอื่นอ้าง FK อยู่ไม่ปลอดภัยใน D1 จึงตรวจและหยุดก่อน
  const references = await q(`select name from sqlite_master
    where type='table' and sql is not null and lower(sql) like '%references%currencies%'`);
  if (references.length) {
    console.warn(`[schema] ข้าม currencies migration เพราะพบ foreign key อ้างอิงจาก: ${references.map(row => row.name).join(", ")}`);
    return { migrated: false, blockedByForeignKeys: references.map(row => row.name) };
  }

  const createSql = renameCurrenciesCreateSql(ownerCompat.sql);
  if (!createSql) {
    console.warn("[schema] ข้าม currencies migration เพราะไม่สามารถปรับชื่อ CREATE TABLE ได้อย่างปลอดภัย");
    return { migrated: false, unsupported: true };
  }
  const columns = await q("pragma table_info(currencies)");
  const names = columns.map(column => column.name).filter(Boolean);
  if (!names.length) throw new Error("ไม่สามารถอ่านคอลัมน์ currencies เพื่อทำ migration สหภาพได้");
  const columnList = names.map(quoteSqlIdentifier).join(",");
  const dependents = await q(`select type,sql from sqlite_master
    where tbl_name='currencies' and type in ('index','trigger') and sql is not null order by type,name`);
  const temp = "currencies_compat_migration";
  const statements = [
    `drop table if exists ${quoteSqlIdentifier(temp)}`,
    createSql,
    `insert into ${quoteSqlIdentifier(temp)} (${columnList}) select ${columnList} from currencies`,
    "drop table currencies",
    `alter table ${quoteSqlIdentifier(temp)} rename to currencies`,
    ...dependents.map(row => row.sql),
  ];
  try {
    // D1 batch transaction: คัดลอกทุกแถวและคืน index/trigger ก่อน commit
    await qBatch(statements);
  } catch (error) {
    const [current] = await q("select sql from sqlite_master where type='table' and name='currencies'").catch(() => []);
    const check = expandCurrencyKindCheck(current?.sql || "");
    const ownerCheck = removeOwnerUniqueConstraint(check.sql);
    if (!check.changed && !check.unsupported && !ownerCheck.changed && !ownerCheck.unsupported) {
      console.warn("[schema] currencies migration เสร็จแล้วจาก instance อื่น");
      return { migrated: false, concurrent: true };
    }
    throw new Error(`ปรับข้อกำหนด currencies.kind/owner_id ไม่สำเร็จ: ${error.message}`, { cause: error });
  }
  const [count] = await q("select count(*) as n from currencies");
  console.log(`[schema] ปรับโครงสร้าง currencies แล้ว · รองรับ union และไม่บังคับ owner_id ให้ unique ทั่วทั้งตาราง · คงข้อมูล ${Number(count?.n || 0)} แถว`);
  return { migrated: true, rows: Number(count?.n || 0) };
}

async function ensureCurrencyOwnerIndexes() {
  // ตรวจนิยามของ index ชื่อมาตรฐานด้วย ไม่เชื่อชื่ออย่างเดียว:
  // ฐานข้อมูลเก่าบางชุดอาจใช้ชื่อ ux_currencies_owner_rp กับ UNIQUE(owner_id) แบบ global
  // ซึ่งทำให้เจ้าของสร้าง Union ไม่ได้ แม้โค้ดปัจจุบันจะตั้งใจใช้ partial index เฉพาะ RP
  const [namedOwnerIndex] = await q("select sql from sqlite_master where type='index' and name='ux_currencies_owner_rp'");
  if (namedOwnerIndex && !isCorrectCountryOwnerUniqueIndex(namedOwnerIndex.sql)) {
    await q("drop index if exists ux_currencies_owner_rp");
    console.warn("[schema] พบ ux_currencies_owner_rp เป็น global UNIQUE(owner_id) หรือมีเงื่อนไขไม่ถูกต้อง; ถอดและสร้างใหม่เป็น partial index เฉพาะสกุลเงินประเทศ");
  }
  // รองรับฐานข้อมูลที่เคยสร้าง UNIQUE(owner_id) เป็น index แยกต่างหาก
  // ความเป็นเจ้าของ RP คุมด้วย partial unique index ส่วนเจ้าของ union มีได้ไม่เกินสองสกุล
  const indexes = await q("pragma index_list(currencies)");
  for (const index of indexes.filter(x => Number(x.unique) === 1 && x.name !== "ux_currencies_owner_rp")) {
    const columns = await q(`pragma index_info(${quoteSqlIdentifier(index.name)})`);
    const names = columns.map(x => String(x.name || "").toLowerCase());
    if (names.length !== 1 || names[0] !== "owner_id") continue;
    if (index.origin === "c") {
      await q(`drop index if exists ${quoteSqlIdentifier(index.name)}`);
      console.warn(`[schema] ถอด unique index เดิม ${index.name} บน currencies.owner_id แล้ว; ใช้ข้อจำกัดเฉพาะสกุล RP แทน`);
    } else {
      throw new Error(`พบข้อกำหนด UNIQUE(owner_id) แบบฝังใน CREATE TABLE currencies (${index.name}) ซึ่งต้อง migration ตารางก่อนเปิดใช้งานสกุลเงินรวม`);
    }
  }
}

async function ensureCurrencyCodeGuards() {
  // ปิดคำขอที่หมดอายุแต่ไม่มีสกุลเงินถูกสร้างค้างอยู่ก่อน แล้วตรวจข้อมูลซ้ำ
  // ใน batch เดียวเพื่อลด round trips ระหว่างเริ่มระบบ
  const [_, __, currencyDuplicates, pendingDuplicates, pendingOwnerDuplicates, rpOwnerDuplicates] = await qBatch([
    { sql: `update contracts set status='expired'
      where status='pending' and payload is not null
        and expires_at is not null and expires_at<=datetime('now')
        and not exists (
          select 1 from currencies c
          where upper(c.code)=upper(contracts.code) and c.owner_id=contracts.user_id
        )` },
    // คำขอเปิดสกุลเงินของเจ้าของเดียวกันควรมีได้ครั้งละหนึ่งคำขอเท่านั้น
    // เก็บคำขอล่าสุดไว้ ส่วนรายการเก่าที่ซ้อนกันให้จบสถานะเป็น superseded โดยไม่ลบประวัติ
    { sql: `update contracts set status='superseded'
      where status='pending' and payload is not null
        and id <> coalesce((select k.id from contracts k
          where k.user_id=contracts.user_id and k.status='pending' and k.payload is not null
          order by case when exists (select 1 from currencies c
            where upper(c.code)=upper(k.code) and c.owner_id=k.user_id) then 1 else 0 end desc, k.id desc
          limit 1),-1)` },
    { sql: `select upper(code) as code, count(*) as n from currencies
      group by upper(code) having count(*)>1 limit 1` },
    { sql: `select upper(code) as code, count(*) as n from contracts
      where status='pending' and payload is not null
      group by upper(code) having count(*)>1 limit 1` },
    { sql: `select user_id, count(*) as n from contracts
      where status='pending' and payload is not null
      group by user_id having count(*)>1 limit 1` },
    { sql: `select owner_id, count(*) as n from currencies
      where owner_id is not null and coalesce(kind,'rp')='rp'
      group by owner_id having count(*)>1 limit 1` },
  ]);
  const statements = [];
  if (!currencyDuplicates[0]) statements.push("create unique index if not exists ux_currencies_code_ci on currencies(upper(code))");
  else console.warn(`[schema] พบ currency code ซ้ำเมื่อไม่สนตัวพิมพ์: ${currencyDuplicates[0].code} (${currencyDuplicates[0].n} แถว) — ข้าม unique index เพื่อรักษาข้อมูลเดิม`);
  if (!pendingDuplicates[0]) statements.push(`create unique index if not exists ux_contract_pending_currency_code
    on contracts(upper(code)) where status='pending' and payload is not null`);
  else console.warn(`[schema] พบคำขอรหัสสกุลเงินซ้ำที่ยังรออยู่: ${pendingDuplicates[0].code} (${pendingDuplicates[0].n} คำขอ) — ข้าม unique index เพื่อรักษาคำขอเดิม`);
  if (!pendingOwnerDuplicates[0]) statements.push(`create unique index if not exists ux_contract_pending_owner
    on contracts(user_id) where status='pending' and payload is not null`);
  else console.warn(`[schema] ยังมีคำขอเปิดสกุลเงินซ้อนกันของผู้ใช้ ${pendingOwnerDuplicates[0].user_id} (${pendingOwnerDuplicates[0].n} คำขอ) — ไม่สร้างดัชนีเจ้าของคำขอ`);
  if (!rpOwnerDuplicates[0]) statements.push(`create unique index if not exists ux_currencies_owner_rp
    on currencies(owner_id) where owner_id is not null and coalesce(kind,'rp')='rp'`);
  else console.warn(`[schema] พบเจ้าของที่มีสกุลเงิน RP ซ้ำ ${rpOwnerDuplicates[0].owner_id} (${rpOwnerDuplicates[0].n} สกุล) — ข้าม unique index เพื่อไม่แก้ข้อมูลเดิมอัตโนมัติ`);

  statements.push(
    `create trigger if not exists trg_contract_currency_code_guard
      before insert on contracts
      when new.status='pending' and new.payload is not null
       and (
         exists (select 1 from currencies c where upper(c.code)=upper(new.code))
         or exists (select 1 from contracts k where k.status='pending' and k.payload is not null and upper(k.code)=upper(new.code))
       )
      begin select raise(abort, 'CURRENCY_CODE_ALREADY_RESERVED'); end`,
    `create trigger if not exists trg_currency_code_unique_guard
      before insert on currencies
      when exists (select 1 from currencies c where upper(c.code)=upper(new.code))
      begin select raise(abort, 'CURRENCY_CODE_ALREADY_REGISTERED'); end`,
    `create trigger if not exists trg_currency_update_unique_guard
      before update of code on currencies
      when upper(new.code)<>upper(old.code)
       and exists (select 1 from currencies c where c.code<>old.code and upper(c.code)=upper(new.code))
      begin select raise(abort, 'CURRENCY_CODE_ALREADY_REGISTERED'); end`,
    `create trigger if not exists trg_currency_pending_code_guard
      before insert on currencies
      when exists (
        select 1 from contracts k
        where k.status='pending' and k.payload is not null
          and upper(k.code)=upper(new.code)
          and coalesce(k.user_id,'')<>coalesce(new.owner_id,'')
      )
      begin select raise(abort, 'CURRENCY_CODE_RESERVED_BY_PENDING_REQUEST'); end`,
    `create trigger if not exists trg_currency_update_pending_code_guard
      before update of code on currencies
      when upper(new.code)<>upper(old.code)
       and exists (
         select 1 from contracts k
         where k.status='pending' and k.payload is not null and upper(k.code)=upper(new.code)
       )
      begin select raise(abort, 'CURRENCY_CODE_RESERVED_BY_PENDING_REQUEST'); end`,
    `create trigger if not exists trg_currency_owner_union_limit
      before insert on currencies
      when new.owner_id is not null and coalesce(new.kind,'rp')='union'
       and (select count(*) from currencies c where c.owner_id=new.owner_id and coalesce(c.kind,'rp')='union') >= 2
      begin select raise(abort, 'OWNER_UNION_QUOTA_REACHED'); end`,
    `create trigger if not exists trg_currency_owner_rp_limit
      before insert on currencies
      when new.owner_id is not null and coalesce(new.kind,'rp')='rp'
       and exists (select 1 from currencies c where c.owner_id=new.owner_id and coalesce(c.kind,'rp')='rp')
      begin select raise(abort, 'OWNER_RP_QUOTA_REACHED'); end`,
    `create trigger if not exists trg_currency_update_owner_union_limit
      before update of owner_id,kind,code on currencies
      when new.owner_id is not null and coalesce(new.kind,'rp')='union'
       and (new.owner_id is not old.owner_id or coalesce(new.kind,'rp')<>coalesce(old.kind,'rp') or new.code<>old.code)
       and (select count(*) from currencies c where c.owner_id=new.owner_id
         and coalesce(c.kind,'rp')='union' and c.code<>old.code) >= 2
      begin select raise(abort, 'OWNER_UNION_QUOTA_REACHED'); end`,
    `create trigger if not exists trg_currency_update_owner_rp_limit
      before update of owner_id,kind,code on currencies
      when new.owner_id is not null and coalesce(new.kind,'rp')='rp'
       and (new.owner_id is not old.owner_id or coalesce(new.kind,'rp')<>coalesce(old.kind,'rp') or new.code<>old.code)
       and exists (select 1 from currencies c where c.owner_id=new.owner_id
         and coalesce(c.kind,'rp')='rp' and c.code<>old.code)
      begin select raise(abort, 'OWNER_RP_QUOTA_REACHED'); end`,
  );
  await qBatch(statements);
  const [rpIndex] = await q("select sql from sqlite_master where type='index' and name='ux_currencies_owner_rp'");
  if (!rpIndex || !isCorrectCountryOwnerUniqueIndex(rpIndex.sql)) throw new Error("ไม่สามารถติดตั้ง partial index คุมโควตาสกุลเงินประเทศ 1 สกุลต่อเจ้าของได้");
  // ปฏิเสธการเริ่มระบบหากยังมี UNIQUE(owner_id) แบบ global เพราะจะบล็อก Union ทุกสกุลหลังรายการแรก
  const finalIndexes = await q("pragma index_list(currencies)");
  for (const index of finalIndexes.filter(item => Number(item.unique) === 1 && item.name !== "ux_currencies_owner_rp")) {
    const cols = await q(`pragma index_info(${quoteSqlIdentifier(index.name)})`);
    const names = cols.map(item => String(item.name || "").toLowerCase());
    if (names.length === 1 && names[0] === "owner_id") {
      throw new Error(`ยังพบ UNIQUE(owner_id) ที่ขัดกับโควตาสกุลเงินประเทศ 1 + สหภาพ 2 (${index.name}); ระบบหยุดรับคำสั่งเพื่อป้องกันการบันทึกผิดพลาด`);
    }
  }
}

async function readColumnMaps(tables) {
  const names = [...new Set(tables)];
  const results = await qBatch(names.map(table => `pragma table_info(${table})`));
  return new Map(names.map((table, index) => [table, new Set((results[index] || []).map(column => column.name))]));
}

async function ensureAlterColumns() {
  const migrations = ALTERS.map(sql => {
    const match = sql.match(/^alter\s+table\s+([a-z_][a-z0-9_]*)\s+add\s+column\s+([a-z_][a-z0-9_]*)/i);
    if (!match) throw new Error(`รูปแบบ migration ไม่ถูกต้อง: ${sql}`);
    return { sql, table: match[1], column: match[2] };
  });
  const tables = [...new Set(migrations.map(item => item.table))];
  let columns = await readColumnMaps(tables);
  const missing = migrations.filter(item => !columns.get(item.table)?.has(item.column));
  if (missing.length) {
    try {
      // D1 batch เป็น transaction เดียว ลดจำนวน HTTP round trips และไม่ปล่อยให้
      // migration ครึ่งชุดสำเร็จโดยไม่ตั้งใจ
      await qBatch(missing.map(item => item.sql));
    } catch (migrationError) {
      // รองรับการเริ่มบอทหลาย instance พร้อมกัน: อีก instance อาจเพิ่มคอลัมน์
      // เดียวกันเสร็จระหว่างที่ instance นี้กำลังทำงาน จึงตรวจสถานะจริงก่อนตัดสิน
      columns = await readColumnMaps(tables);
      const stillMissing = missing.filter(item => !columns.get(item.table)?.has(item.column));
      if (stillMissing.length) {
        const details = stillMissing.map(item => `${item.table}.${item.column}`).join(", ");
        throw new Error(`ติดตั้งคอลัมน์ฐานข้อมูลไม่สำเร็จ (${details}): ${migrationError.message}`, { cause: migrationError });
      }
    }
  }
  columns = await readColumnMaps(tables);
  const notInstalled = migrations.filter(item => !columns.get(item.table)?.has(item.column));
  if (notInstalled.length) throw new Error(`คอลัมน์ฐานข้อมูลยังไม่ครบ: ${notInstalled.map(item => `${item.table}.${item.column}`).join(", ")}`);
}

async function verifyCriticalSchema() {
  const required = {
    currencies: ["code", "name", "country", "rate", "initial_rate", "owner_id", "kind"],
    training_sessions: ["user_id", "guild_id", "phase", "sim_stage", "scenario_id", "practical_score", "case_scores"],
    training_attempts: ["id", "user_id", "guild_id", "training_version", "scenario_id", "stage", "response_json", "assessment_json", "score"],
    training_course_completions: ["user_id", "guild_id", "course_id", "score", "total", "training_version", "completed_at"],
    contracts: ["id", "user_id", "code", "version", "status", "payload", "expires_at", "signed_at", "created_at"],
    rate_history: ["id", "code", "rate", "forecast", "reason"],
    meta: ["k", "v"],
    unions: ["code", "utype"],
    union_members: ["union_code", "user_id", "country", "weight", "status"],
    union_cooperation_contracts: ["id", "source_union_code", "target_code", "signing_scope", "status", "required_signatures", "expires_at"],
    union_cooperation_signers: ["contract_id", "signer_id", "side", "country", "member_code", "status"],
    coop_proposals: ["id", "proposer_code", "target_code", "status", "created_by"],
    economies: ["treasury", "tax_year", "tariff_year", "export_year", "import_year", "spend_year", "interest_year"],
    treasury_ledger: ["circulation", "ref", "signed", "balance_after"],
    events: ["msg_id", "channel_id"],
    currency_action_locks: ["lock_key", "lock_token", "locked_at"],
  };
  const columns = await readColumnMaps(Object.keys(required));
  const missing = [];
  for (const [table, names] of Object.entries(required)) {
    const actual = columns.get(table) || new Set();
    for (const name of names) if (!actual.has(name)) missing.push(`${table}.${name}`);
  }
  if (missing.length) throw new Error(`ตรวจโครงสร้าง D1 ไม่ผ่าน ขาดคอลัมน์: ${missing.join(", ")}`);

  const guardNames = [
    "trg_contract_currency_code_guard",
    "trg_currency_code_unique_guard",
    "trg_currency_update_unique_guard",
    "trg_currency_pending_code_guard",
    "trg_currency_update_pending_code_guard",
    "trg_currency_owner_union_limit",
    "trg_currency_owner_rp_limit",
    "trg_currency_update_owner_union_limit",
    "trg_currency_update_owner_rp_limit",
    "trg_events_msg_id_dedupe",
  ];
  const guards = await q(`select name from sqlite_master where type='trigger' and name in (${guardNames.map(() => "?").join(",")})`, guardNames);
  const installed = new Set(guards.map(item => item.name));
  const missingGuards = guardNames.filter(name => !installed.has(name));
  if (missingGuards.length) throw new Error(`ติดตั้งตัวป้องกันรหัสสกุลเงินไม่ครบ: ${missingGuards.join(", ")}`);
  const [pendingOwnerIndex] = await q("select name from sqlite_master where type='index' and name='ux_contract_pending_owner'");
  if (!pendingOwnerIndex) throw new Error("ยังไม่ได้ติดตั้งดัชนีป้องกันคำขอเปิดสกุลเงินซ้อนกันของเจ้าของ (ux_contract_pending_owner)");
}

const REST_FREEZE_COLUMNS = Object.freeze({
  economies: ["code"], econ_ext: ["code"], econ_debts: ["code", "lender"], econ_loans: ["borrower", "lender"],
  econ_history: ["code"], econ_log: ["code"], treasury_ledger: ["code"], economy_fiscal_years: ["code"],
  economy_tick_runs: ["code"], economy_lender_payments: ["debtor_code", "lender_code"], treasury_pending: ["code"],
  treasury_investments: ["code"], economic_network_events: ["origin_node", "counterparty_node"],
  economic_network_effects: ["target_code"], economic_network_edges: ["from_node", "to_node"],
  pressures: ["code"], pressure_log: ["code"], pressure_state: ["code"], wb_log: ["code"],
  fiscal_review_log: ["code"], bubble_contagion_log: ["origin_code", "target_code"], bubble_crisis: ["code"], war_ops: ["attacker_code", "target_code"],
  event_remedy_log: ["code"], currency_bubble_events: ["code"], disputes: ["code"], drift_state: ["code"],
  rate_phases: ["code"], strategic_shield_locks: ["code"], strategic_shields: ["code"],
  strategic_plans: ["attacker_code", "target_code"], strategic_operations: ["attacker_code", "target_code"],
  strategy_actions: ["code", "target_code"], attacks: ["attacker_code", "target_code"],
  awb_events: ["code"], coop_proposals: ["proposer_code", "target_code"], contracts: ["code"],
  gold_state: ["code"], gold_log: ["code"], bubble_trims: ["code"], bubble_admin_log: ["code"],
  trade_listings: ["seller_code"], trade_deals: ["buyer_code", "seller_code"], trade_events: ["actor_code"],
  trade_lots: ["code"], trades: ["code"], trade_flags: ["code"],
  currency_regions: ["code"], account_admin_log: ["code"], history_archives: ["code"],
  union_members: ["member_code"], union_cooperation_contracts: ["target_code"],
  union_cooperation_signers: ["member_code"], union_economic_ledger: ["member_code"], union_rp_pending: ["member_code"],
  currency_roles: ["code"], role_grants: ["code"], edit_log: ["code"],
});

function restFreezeTerm(alias, column) {
  return `(${alias}.${column} is not null and exists (
    select 1 from rest_stints r left join currencies c on c.owner_id=r.user_id and coalesce(c.kind,'rp')='rp'
    where upper(coalesce(r.currency_code,c.code))=upper(${alias}.${column})
      and r.started_at<=datetime('now') and r.ends_at>datetime('now')
      and (r.ended_at is null or r.ended_at>datetime('now'))))`;
}

async function ensureRestWorldFreezeTriggers() {
  const statements = [];
  for (const [table, columns] of Object.entries(REST_FREEZE_COLUMNS)) {
    const oldSet = `(${columns.map(c => restFreezeTerm("old", c)).join(" or ")})`;
    const newSet = `(${columns.map(c => restFreezeTerm("new", c)).join(" or ")})`;
    const safe = table.replace(/[^a-z0-9_]/gi, "_");
    statements.push(
      `create trigger if not exists trg_rest_world_stop_${safe}_insert before insert on ${table}
       when ${newSet} begin select raise(ignore); end`,
      `create trigger if not exists trg_rest_world_stop_${safe}_update before update on ${table}
       when ${oldSet} or ${newSet} begin select raise(ignore); end`,
      `create trigger if not exists trg_rest_world_stop_${safe}_delete before delete on ${table}
       when ${oldSet} begin select raise(ignore); end`,
    );
  }
  for (let offset = 0; offset < statements.length; offset += 18) await qBatch(statements.slice(offset, offset + 18));
}

export async function ensureSchema() {
  // สร้างตาราง/ดัชนีตามลำดับเดิมเป็นกลุ่ม ลดคำขอ HTTP จากหนึ่งครั้งต่อคำสั่ง
  // ทุก statement ในชุดนี้เป็น CREATE ... IF NOT EXISTS จึงเรียกซ้ำได้อย่างปลอดภัย
  const SCHEMA_BATCH_SIZE = 18;
  for (let offset = 0; offset < SCHEMA.length; offset += SCHEMA_BATCH_SIZE) {
    await qBatch(SCHEMA.slice(offset, offset + SCHEMA_BATCH_SIZE));
  }
  await ensureSupportTicketColumns();
  await ensureStrategicShieldColumns();
  await qBatch([
    "drop index if exists ix_support_ticket_active",
    "create unique index if not exists ix_ticket_room_active on ticket_rooms(guild_id,user_id,ticket_type) where status in ('creating','open')",
    "create index if not exists ix_ticket_room_channel on ticket_rooms(channel_id)",
    "update strategic_operations set status='failed' where status='creating' and created_at<datetime('now','-10 minutes')",
    `update strategic_operations set status='failed' where status='creating'
      and id not in (select max(id) from strategic_operations where status='creating' group by attacker_code)`,
    "create unique index if not exists ix_strategy_one_creating_per_attacker on strategic_operations(attacker_code) where status='creating'",
  ]);

  await ensureAlterColumns();
  // ช่วงพักที่สร้างจากรุ่นก่อนยังไม่มีรหัสสกุลเงิน/อัตราที่ตรึงไว้:
  // backfill เฉพาะช่วงที่ยัง active ด้วยอัตราปัจจุบัน ณ เวลาติดตั้งรุ่นใหม่นี้ แล้วใช้ต่อทันที
  await q(`update rest_stints set
      currency_code=(select c.code from currencies c where c.owner_id=rest_stints.user_id and coalesce(c.kind,'rp')='rp' limit 1),
      frozen_rate=(select c.rate from currencies c where c.owner_id=rest_stints.user_id and coalesce(c.kind,'rp')='rp' limit 1)
    where currency_code is null and started_at<=datetime('now') and ends_at>datetime('now')
      and (ended_at is null or ended_at>datetime('now'))
      and exists (select 1 from currencies c where c.owner_id=rest_stints.user_id and coalesce(c.kind,'rp')='rp')`);
  // บันทึกเวลาตัดรุ่นหนึ่งครั้ง เพื่อส่ง DM เฉพาะคนที่กำลังพักอยู่ก่อนอัปเกรด ไม่ส่งซ้ำให้ช่วงพักใหม่
  await q("insert or ignore into meta (k,v) values ('rest_upgrade_cutoff',datetime('now'))");
  // สร้างดัชนีนี้หลัง migration เพราะฐานข้อมูลเก่าอาจยังไม่มี investment_registered
  await q("create index if not exists ix_urpi_investment on union_rp_impacts(investment_registered,id)");
  // ดีลที่เป็น signed/executed อยู่ก่อนแยกคอลัมน์ถือว่าคู่สัญญาเซ็นครบแล้วตามสถานะเดิม
  // ไม่ backfill สถานะ agreed เพราะ buyer_ok/seller_ok ในสถานะนั้นหมายถึงการยอมรับราคา ไม่ใช่ลายเซ็น
  await q("update trade_deals set buyer_signed=1,seller_signed=1 where status in ('signed','executed') and (coalesce(buyer_signed,0)=0 or coalesce(seller_signed,0)=0)");
  await ensureUnionCurrencyKindCompatibility();
  await ensureCurrencyOwnerIndexes();
  // Backfill ค่าเริ่มต้นต้องสำเร็จก่อนเปิดรับการสร้างสกุลเงิน เพราะ onContract ใช้คอลัมน์นี้
  await q(`update currencies set initial_rate = coalesce(
    (select rate from rate_history rh where rh.code=currencies.code order by rh.id asc limit 1),
    rate
  ) where initial_rate is null or initial_rate <= 0`);
  await q("update contracts set created_at = coalesce(signed_at, datetime('now')) where created_at is null");
  await ensureCurrencyCodeGuards();
  // แช่แข็งระดับฐานข้อมูล: ป้องกันทุกเส้นทางที่พยายามเปลี่ยนอัตรา/สร้างประวัติ/บันทึกผลวิเคราะห์
  // ช่วงพักจาก rest_stints รุ่นเก่ายังคงมีผลทันที ไม่ต้อง migrate หรือตั้งเวลาพักใหม่
  await qBatch([
    `create trigger if not exists trg_rest_freeze_currency_row
      before update on currencies
      when coalesce(old.kind,'rp')='rp' and old.code!='USD'
        and exists (select 1 from rest_stints r where
          (r.currency_code=old.code or (r.currency_code is null and r.user_id=old.owner_id))
          and r.started_at<=datetime('now') and r.ends_at>datetime('now')
          and (r.ended_at is null or r.ended_at>datetime('now')))
      begin select raise(ignore); end`,
    `create trigger if not exists trg_rest_freeze_currency_delete
      before delete on currencies
      when coalesce(old.kind,'rp')='rp' and old.code!='USD'
        and exists (select 1 from rest_stints r where
          (r.currency_code=old.code or (r.currency_code is null and r.user_id=old.owner_id))
          and r.started_at<=datetime('now') and r.ends_at>datetime('now')
          and (r.ended_at is null or r.ended_at>datetime('now')))
      begin select raise(ignore); end`,
    `create trigger if not exists trg_rest_freeze_rate_history
      before insert on rate_history
      when exists (select 1 from rest_stints r left join currencies c on c.owner_id=r.user_id and coalesce(c.kind,'rp')='rp'
        where coalesce(r.currency_code,c.code)=new.code
          and r.started_at<=datetime('now') and r.ends_at>datetime('now')
          and (r.ended_at is null or r.ended_at>datetime('now')))
      begin select raise(ignore); end`,
    `create trigger if not exists trg_rest_freeze_analysis_log
      before insert on analysis_log
      when exists (select 1 from rest_stints r left join currencies c on c.owner_id=r.user_id and coalesce(c.kind,'rp')='rp'
        where coalesce(r.currency_code,c.code)=new.code
          and r.started_at<=datetime('now') and r.ends_at>datetime('now')
          and (r.ended_at is null or r.ended_at>datetime('now')))
      begin select raise(ignore); end`,
    `create trigger if not exists trg_rest_freeze_rate_history_delete
      before delete on rate_history
      when exists (select 1 from rest_stints r left join currencies c on c.owner_id=r.user_id and coalesce(c.kind,'rp')='rp'
        where coalesce(r.currency_code,c.code)=old.code
          and r.started_at<=datetime('now') and r.ends_at>datetime('now')
          and (r.ended_at is null or r.ended_at>datetime('now')))
      begin select raise(ignore); end`,
    `create trigger if not exists trg_rest_freeze_analysis_log_update
      before update on analysis_log
      when exists (select 1 from rest_stints r left join currencies c on c.owner_id=r.user_id and coalesce(c.kind,'rp')='rp'
        where coalesce(r.currency_code,c.code)=old.code
          and r.started_at<=datetime('now') and r.ends_at>datetime('now')
          and (r.ended_at is null or r.ended_at>datetime('now')))
      begin select raise(ignore); end`,
    `create trigger if not exists trg_rest_freeze_analysis_log_delete
      before delete on analysis_log
      when exists (select 1 from rest_stints r left join currencies c on c.owner_id=r.user_id and coalesce(c.kind,'rp')='rp'
        where coalesce(r.currency_code,c.code)=old.code
          and r.started_at<=datetime('now') and r.ends_at>datetime('now')
          and (r.ended_at is null or r.ended_at>datetime('now')))
      begin select raise(ignore); end`,
    `create trigger if not exists trg_rest_freeze_phase_insert
      before insert on rate_phases
      when exists (select 1 from rest_stints r left join currencies c on c.owner_id=r.user_id and coalesce(c.kind,'rp')='rp'
        where coalesce(r.currency_code,c.code)=new.code
          and r.started_at<=datetime('now') and r.ends_at>datetime('now')
          and (r.ended_at is null or r.ended_at>datetime('now')))
      begin select raise(ignore); end`,
    `create trigger if not exists trg_rest_freeze_phase_claim
      before update of status on rate_phases
      when new.status!='pending' and new.status!=old.status and exists (select 1 from rest_stints r left join currencies c on c.owner_id=r.user_id and coalesce(c.kind,'rp')='rp'
        where coalesce(r.currency_code,c.code)=new.code
          and r.started_at<=datetime('now') and r.ends_at>datetime('now')
          and (r.ended_at is null or r.ended_at>datetime('now')))
      begin select raise(ignore); end`,
    `create trigger if not exists trg_rest_freeze_awb_expiry
      before update of status on awb_events
      when new.status!='pending' and new.status!=old.status and exists (select 1 from rest_stints r left join currencies c on c.owner_id=r.user_id and coalesce(c.kind,'rp')='rp'
        where coalesce(r.currency_code,c.code)=old.code
          and r.started_at<=datetime('now') and r.ends_at>datetime('now')
          and (r.ended_at is null or r.ended_at>datetime('now')))
      begin select raise(ignore); end`,
    `create trigger if not exists trg_rest_freeze_contract_expiry
      before update of status on contracts
      when new.status!='pending' and new.status!=old.status and exists (select 1 from rest_stints r left join currencies c on c.owner_id=r.user_id and coalesce(c.kind,'rp')='rp'
        where coalesce(r.currency_code,c.code)=old.code
          and r.started_at<=datetime('now') and r.ends_at>datetime('now')
          and (r.ended_at is null or r.ended_at>datetime('now')))
      begin select raise(ignore); end`,
    `create trigger if not exists trg_rest_freeze_coop_expiry
      before update of status on coop_proposals
      when new.status!='pending' and new.status!=old.status and exists (select 1 from rest_stints r left join currencies c on c.owner_id=r.user_id and coalesce(c.kind,'rp')='rp'
        where (coalesce(r.currency_code,c.code)=old.proposer_code or coalesce(r.currency_code,c.code)=old.target_code)
          and r.started_at<=datetime('now') and r.ends_at>datetime('now')
          and (r.ended_at is null or r.ended_at>datetime('now')))
      begin select raise(ignore); end`,
    `create trigger if not exists trg_rest_freeze_plan_delete
      before delete on strategic_plans
      when exists (select 1 from rest_stints r left join currencies c on c.owner_id=r.user_id and coalesce(c.kind,'rp')='rp'
        where (coalesce(r.currency_code,c.code)=old.attacker_code or coalesce(r.currency_code,c.code)=old.target_code)
          and r.started_at<=datetime('now') and r.ends_at>datetime('now')
          and (r.ended_at is null or r.ended_at>datetime('now')))
      begin select raise(ignore); end`,
    `create trigger if not exists trg_rest_requeue_applying_phases
      after update of ended_at on rest_stints
      when new.ended_at is not null
      begin
        update rate_phases set status='pending'
          where status='applying'
            and code=coalesce(new.currency_code,(select c.code from currencies c where c.owner_id=new.user_id and coalesce(c.kind,'rp')='rp' limit 1))
            and not exists (select 1 from rest_stints r where (r.currency_code=rate_phases.code or (r.currency_code is null and r.user_id=new.user_id))
              and r.started_at<=datetime('now') and r.ends_at>datetime('now') and (r.ended_at is null or r.ended_at>datetime('now')));
      end`,
    `create trigger if not exists trg_rest_requeue_deleted_stint_phases
      after delete on rest_stints
      begin
        update rate_phases set status='pending'
          where status='applying'
            and code=coalesce(old.currency_code,(select c.code from currencies c where c.owner_id=old.user_id and coalesce(c.kind,'rp')='rp' limit 1))
            and not exists (select 1 from rest_stints r where (r.currency_code=rate_phases.code or (r.currency_code is null and r.user_id=old.user_id))
              and r.started_at<=datetime('now') and r.ends_at>datetime('now') and (r.ended_at is null or r.ended_at>datetime('now')));
      end`,
  ]);
  await ensureRestWorldFreezeTriggers();
  await q("delete from currency_action_locks where locked_at <= datetime('now','-5 minutes')");
  // บันทึกข้อความ Discord แบบ idempotent: ถ้า request timeout หลัง D1 commit แล้ว
  // การส่ง batch เดิมซ้ำต้องไม่สร้าง event ซ้ำจาก msg_id เดิม
  await q(`create trigger if not exists trg_events_msg_id_dedupe
    before insert on events
    when new.msg_id is not null and exists (select 1 from events e where e.msg_id=new.msg_id)
    begin select raise(ignore); end`);
  await verifyCriticalSchema();
  await q("create index if not exists ix_awb_group on awb_events(group_id)").catch(e => console.warn("[schema] ข้าม ix_awb_group:", e.message));
  const [indexVersion] = await q("select v from meta where k='schema_idx'");
  if (indexVersion?.v !== "2.6.0") {
    await ensureIndexes();
    await q("insert or replace into meta (k,v) values ('schema_idx','2.6.0')");
  }
  console.log("[schema] D1 schema, migrations, currency guards และตารางสำคัญพร้อมใช้งาน");
}

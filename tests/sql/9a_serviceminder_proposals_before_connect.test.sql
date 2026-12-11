-- ServiceMinder proposals before ServiceMinder is connected (20261207000001_serviceminder_proposals.sql),
-- on production's shape at the release: the 13 booked jobs came from the office's CSV import of
-- ServiceMinder bookings (#22), 7 estimate visits are the estimator's, and no key is saved yet, so
-- nothing reads ServiceMinder. Koala says a link or a proposal is being read only when an update
-- will read it (serviceminder_updates_read: ServiceMinder connected, automatic updates on, and the
-- last update did not stop on something only a person can fix, such as a key ServiceMinder refused).
--   A. no key saved: no job is being read, none asks, nothing is listed or offered, no crew scope, and
--      the office cannot choose: the jobs are as origin/main shows them;
--   B. a key saved, automatic updates still off: the same;
--   C. automatic updates on: every job is being read (none asks) until the first whole read of the
--      appointment list;
--   D. ServiceMinder refused the key: nothing is being read (no update tries it on its own); a new key,
--      tested and turned on: being read again;
--   E. the first complete read: ServiceMinder's record (8 of 13 installs name their proposal; one Koala
--      does not have yet is being read), else the office's one tap;
--   F. disconnected: what was read stays (sold price, lines, crew scope); nothing is being read, nothing
--      asks or is offered, the office cannot choose but can remove its own choice; a booking imported
--      since is not being read; a proposal named but never read is not read, its price not known;
--   G. connected again with automatic updates on: being read again where Koala has not read.
-- The estimator reads their visits' customers' proposals throughout; a crew reads no proposal. No
-- appointment, quote, job or booking row changes from the proposals (md5). Made-up customers, streets
-- and 555 numbers. Every id here is new: bookings PCxx on a source of their own (serviceminder.pc9a),
-- customers PC-1xx and PC-2xx, proposals 6401xx and 6402xx.

\set owner  '00000000-0000-0000-0000-00000000e9a1'
\set office '00000000-0000-0000-0000-00000000e9a2'
\set est    '00000000-0000-0000-0000-00000000e9a3'
\set crewa  '00000000-0000-0000-0000-00000000e9a4'
\set crew2  '00000000-0000-0000-0000-00000000e9a5'
insert into auth.users (id) values (:'owner'), (:'office'), (:'est'), (:'crewa'), (:'crew2');
insert into profiles (id, role, full_name) values
  (:'owner', 'owner', 'Owner PC9A'), (:'office', 'office', 'Office PC9A'), (:'est', 'estimator', 'Estimator PC9A'),
  (:'crewa', 'crew', 'Crew Lead PC9A'), (:'crew2', 'crew', 'Crew Member PC9A');
insert into crews (id, name, size, blended_hourly_cost) values ('e9a00000-0000-0000-0000-00000000000a', 'Crew PC9A-A', 2, 35);
insert into crew_members (crew_id, profile_id, is_lead) values
  ('e9a00000-0000-0000-0000-00000000000a', :'crewa', true), ('e9a00000-0000-0000-0000-00000000000a', :'crew2', false);
insert into app_settings (key, value) values ('schedule.source', '"serviceminder"') on conflict (key) do update set value = excluded.value;
select set_config('px.source', 'serviceminder.pc9a', false), set_config('px.office', :'office', false),
       set_config('px.crewa', :'crewa', false), set_config('px.crewb', :'crewa', false),
       set_config('px.crew_a_id', 'e9a00000-0000-0000-0000-00000000000a', false),
       set_config('px.crew_b_id', 'e9a00000-0000-0000-0000-00000000000a', false),
       set_config('pc.owner', :'owner', false), set_config('pc.est', :'est', false) \gset
\ir proposal_links_helpers.psql
-- The crew's sample scope, as a crew reads it (the baffles under Sales; no rebate, no Sales money line, no price).
select set_config('px.sample_scope', 'Residential Retrofit | Fiberglass Install fiberglass blown-in to R-49 1050SQFT | Insulation Removal and Disposal Remove and dispose of the old attic insulation 1050SQFT | Home Air Sealing | Sales Baffle attic space at the eaves | Closed Cell 2" LP Closed cell foam on the basement rim joists 130LNFT | Closed Cell 2" LP Closed cell foam on the crawl space walls 210SQFT', false) \gset

-- Production as it is at the release: no key saved, automatic updates never on, the proposals never
-- read (the helpers above took an update's lock: given back).
delete from serviceminder_connection;
update appointment_sync_state
   set connected = false, auto_sync = false, auto_changed_by = null, auto_changed_at = null, connection_saved_at = null,
       test_ok_at = null, test_columns = null, expected_columns = null, last_attempt_at = null, last_finished_at = null,
       last_success_at = null, last_status = null, last_trigger = null, last_via = null, last_complete = null, last_counts = '{}',
       last_error_kind = null, last_error = null, failures = 0, pending_download = null, running_since = null, run_id = null
 where source = 'serviceminder';
update serviceminder_proposal_sync
   set last_attempt_at = null, last_finished_at = null, last_success_at = null, last_status = null, last_mode = null,
       last_trigger = null, last_counts = '{}', last_error_kind = null, last_error = null, failures = 0, changes_from = null,
       full_at = null, key_saved_at = null, run_id = null, run_until = null, run_trigger = null, run_started_at = null,
       roots_read_from = null
 where source = 'serviceminder';

-- ---------------------------------------------------------------------------
-- The office's CSV import of ServiceMinder's bookings: 13 installs on Crew A over four weeks, and 7
-- estimate visits for the estimator.
-- ---------------------------------------------------------------------------
create function pg_temp.visit(p_ext text, p_contact text, p_day int, p_street text) returns void language sql as $$
  insert into px_file (ext, r) values (p_ext, jsonb_build_object(
    'external_id', p_ext, 'external_contact_id', p_contact, 'service', 'Home Evaluation', 'kind', 'estimate',
    'starts_at', to_char(((current_date + p_day)::timestamp + interval '14 hours') at time zone 'America/New_York' at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'duration_minutes', 90, 'duration_text', '1.5 hours', 'timeframe', null,
    'customer_name', 'Visit Customer ' || p_contact, 'email', null, 'phone', '555-010-07' || right(p_ext, 2),
    'street', p_street, 'street2', null, 'city', 'Testville', 'state', 'PA', 'zip', '19001',
    'parts', '[]'::jsonb, 'crew_parts', '[]'::jsonb, 'agent_name', null, 'additional_agents', '[]'::jsonb,
    'assigned_profile_id', current_setting('pc.est'), 'crew_id', null,
    'notes', null, 'flash_message', null, 'constraints_text', null, 'custom_fields', '{}'::jsonb))
  on conflict (ext) do update set r = excluded.r
$$;
-- The office imports the download by hand (the CSV import: the server's appointments_apply_import).
create function pg_temp.csv() returns jsonb language plpgsql as $$
declare v jsonb;
begin
  set local role service_role;
  select appointments_apply_import(jsonb_build_object('source', current_setting('px.source'), 'filename', 'appointments.csv',
           'window_start', current_date - 30, 'window_end', current_date + 60, 'tz', 'America/New_York'),
           (select coalesce(jsonb_agg(r order by ext), '[]') from px_file)) into v;
  reset role;
  return v;
end $$;
select pg_temp.book('PC01', 'PC-101', -8, '1 Invented Road'), pg_temp.book('PC02', 'PC-102', -6, '3 Invented Road'),
       pg_temp.book('PC03', 'PC-103', -4, '5 Invented Road'), pg_temp.book('PC04', 'PC-104', -2, '7 Invented Road'),
       pg_temp.book('PC05', 'PC-105', 0, '9 Invented Road'), pg_temp.book('PC06', 'PC-106', 1, '11 Invented Road'),
       pg_temp.book('PC07', 'PC-107', 3, '13 Invented Road'), pg_temp.book('PC08', 'PC-108', 5, '15 Invented Road'),
       pg_temp.book('PC09', 'PC-109', 7, '17 Invented Road'), pg_temp.book('PC10', 'PC-110', 9, '19 Invented Road'),
       pg_temp.book('PC11', 'PC-111', 11, '21 Invented Road'), pg_temp.book('PC12', 'PC-112', 13, '23 Invented Road'),
       pg_temp.book('PC13', 'PC-113', 19, '25 Invented Road');
select pg_temp.visit('PCV1', 'PC-201', -9, '2 Madeup Court'), pg_temp.visit('PCV2', 'PC-202', -7, '4 Madeup Court'),
       pg_temp.visit('PCV3', 'PC-203', -5, '6 Madeup Court'), pg_temp.visit('PCV4', 'PC-204', -1, '8 Madeup Court'),
       pg_temp.visit('PCV5', 'PC-205', 2, '10 Madeup Court'), pg_temp.visit('PCV6', 'PC-206', 4, '12 Madeup Court'),
       pg_temp.visit('PCV7', 'PC-207', 8, '14 Madeup Court');
select pg_temp.csv() is not null as imported \gset

-- The 13 jobs (one per install), read once here.
create temp table pc_jobs as
  select a.external_id as ext, b.job_id from job_bookings b join appointments a on a.id = b.appointment_id
   where a.source = current_setting('px.source');
grant select on pc_jobs to public;
do $$ begin
  assert (select count(*) from pc_jobs) = 13 and (select count(distinct job_id) from pc_jobs) = 13, 'each of the 13 installs is a booked job of its own';
  assert (select count(*) from appointments where source = current_setting('px.source') and kind = 'estimate') = 7, 'the 7 estimate visits';
  assert (select count(*) from jobs j where j.id in (select job_id from pc_jobs) and j.quote_id is null) = 13, 'none has a quote in Koala';
end $$;

-- What the owner and the office read of the 13 jobs (the Jobs list and the job pages), in one line.
-- (not_read: a proposal named on a job that no update will read: its price not known.)
create function pg_temp.board(p_who text default null) returns text language plpgsql as $$
declare v text;
begin
  perform pg_temp.as_user(coalesce(p_who, current_setting('px.office')));
  set local role authenticated;
  select format('jobs %s, being read %s, links being read %s, asking %s, sold %s, not read %s, listed %s, offered %s',
           count(*), count(*) filter (where s.reading), count(*) filter (where s.links_reading), count(*) filter (where s.asks),
           count(*) filter (where s.sold_total is not null), count(*) filter (where to_jsonb(s)->>'not_read' is not null),
           (select count(*) from serviceminder_job_listed l where l.job_id in (select job_id from pc_jobs)),
           (select count(*) from serviceminder_job_offers o where o.job_id in (select job_id from pc_jobs)))
    into v
    from serviceminder_job_summary s where s.job_id in (select job_id from pc_jobs);
  reset role;
  return v;
end $$;
-- What the crew reads of the 13 jobs on its phone: how many lines of work on its cards, and how many lines
-- at the customer's prices (every counted line: the work, the rebates, the money lines).
create function pg_temp.crew_lines() returns text language plpgsql as $$
declare v text;
begin
  perform pg_temp.as_user(current_setting('px.crewa'));
  set local role authenticated;
  select count(*) filter (where part is not null or description is not null) || ' of work, ' || count(*) || ' priced' into v
    from crew_serviceminder_scope_view where job_id in (select job_id from pc_jobs);
  reset role;
  return v;
end $$;
-- Whether an update will read ServiceMinder, as a signed-in user asks it.
create function pg_temp.updating(p_who text) returns boolean language plpgsql as $$
declare v boolean;
begin
  perform pg_temp.as_user(p_who);
  set local role authenticated;
  select serviceminder_updates_read() into v;
  reset role;
  return v;
end $$;
-- The ServiceMinder proposals the estimator reads (of this test's).
create function pg_temp.est_reads() returns text language plpgsql as $$
declare v text;
begin
  perform pg_temp.as_user(current_setting('pc.est'));
  set local role authenticated;
  select coalesce(string_agg(id::text, ',' order by id), '(none)') into v from serviceminder_proposals where id between 640100 and 640299;
  reset role;
  return v;
end $$;
-- The office's tap refused, and why (its message), or 'chosen'.
create function pg_temp.tap(p_ext text, p_proposal bigint) returns text language plpgsql as $$
begin
  perform pg_temp.use(p_ext, p_proposal);
  return 'chosen';
exception when others then
  return sqlstate || ': ' || sqlerrm;
end $$;
-- The owner's own steps on the Schedule page: save a key (sealed by the server), the server's record
-- of a good Test connection for it, Turn on, Disconnect.
create function pg_temp.owner_saves_key() returns void language plpgsql as $$
begin
  perform pg_temp.as_user(current_setting('pc.owner'));
  set local role authenticated;
  perform serviceminder_save_connection('v1.aW52ZW50ZWQ.aW52ZW50ZWQ.aW52ZW50ZWQ', 'nted', '4242');
  reset role;
end $$;
create function pg_temp.owner_tests_and_turns_on() returns void language plpgsql as $$
declare v_saved timestamptz;
begin
  select saved_at into v_saved from serviceminder_connection;
  set local role service_role;
  perform appointment_sync_record_test('{"ok": true, "columns": null}', v_saved);
  reset role;
  perform pg_temp.as_user(current_setting('pc.owner'));
  set local role authenticated;
  perform appointment_sync_set_auto(true);
  reset role;
end $$;
create function pg_temp.owner_disconnects() returns void language plpgsql as $$
begin
  perform pg_temp.as_user(current_setting('pc.owner'));
  set local role authenticated;
  perform serviceminder_disconnect();
  reset role;
end $$;
-- An update takes the lock (as the server's claim does); its result recorded.
create function pg_temp.claim() returns uuid language plpgsql as $$
declare v uuid;
begin
  set local role service_role;
  v := appointment_sync_claim('now', 0, 0, 300);
  reset role;
  perform set_config('px.run', v::text, false);
  return v;
end $$;
create function pg_temp.finish(p jsonb) returns boolean language plpgsql as $$
declare v boolean;
begin
  set local role service_role;
  v := appointment_sync_finish(current_setting('px.run')::uuid, p);
  reset role;
  return v;
end $$;

select pg_temp.rows_md5() as md5_before \gset

-- ---------------------------------------------------------------------------
-- A. No key saved (production now): nothing is being read, nothing asks, nothing to choose
-- ---------------------------------------------------------------------------
do $$
declare b text := pg_temp.board();
begin
  assert b = 'jobs 13, being read 0, links being read 0, asking 0, sold 0, not read 0, listed 0, offered 0',
    'A: with no key saved, nothing is being read and nothing asks (as origin/main shows the jobs): ' || b;
  assert pg_temp.board(current_setting('pc.owner')) = b, 'A: the owner reads the same';
  assert pg_temp.crew_lines() = '0 of work, 0 priced', 'A: no scope and no price on the crew''s phone';
  assert pg_temp.est_reads() = '(none)', 'A: the estimator reads no proposal';
end $$;
do $$
declare t text := pg_temp.tap('PC01', null);
begin
  assert t ~ '^55000: .*automatic updates from ServiceMinder are not running', 'A: the office cannot choose: nothing reads ServiceMinder: ' || t;
end $$;
do $$ begin
  assert not pg_temp.updating(current_setting('px.office')) and not pg_temp.updating(current_setting('pc.owner'))
     and not pg_temp.updating(current_setting('pc.est')) and not pg_temp.updating(current_setting('px.crewa')),
    'A: no update will read ServiceMinder (every signed-in user may ask)';
end $$;
set role anon;
do $$ begin
  begin perform serviceminder_updates_read(); assert false, 'the public asked whether ServiceMinder is read';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- ---------------------------------------------------------------------------
-- B. The owner saves a key: automatic updates stay off until it is tested and turned on: the same
-- ---------------------------------------------------------------------------
select pg_temp.owner_saves_key();
do $$
declare b text := pg_temp.board();
begin
  assert (select connected and not auto_sync from appointment_sync_state where source = 'serviceminder'), 'B: connected, updates off';
  assert b = 'jobs 13, being read 0, links being read 0, asking 0, sold 0, not read 0, listed 0, offered 0',
    'B: a key saved but automatic updates off: nothing is being read: ' || b;
  assert not pg_temp.updating(current_setting('px.office')), 'B: no update will read ServiceMinder';
  assert pg_temp.tap('PC01', null) ~ '^55000: .*not running', 'B: the office cannot choose';
end $$;

-- ---------------------------------------------------------------------------
-- C. Tested and turned on: the first update reads the appointment list, so every job is being read
-- until then (none asks, and the office cannot choose before ServiceMinder says)
-- ---------------------------------------------------------------------------
select pg_temp.owner_tests_and_turns_on();
do $$
declare b text := pg_temp.board();
begin
  assert pg_temp.updating(current_setting('px.office')) and pg_temp.updating(current_setting('pc.est')), 'C: an update will read ServiceMinder';
  assert b = 'jobs 13, being read 13, links being read 13, asking 0, sold 0, not read 0, listed 0, offered 0',
    'C: automatic updates on, before the first whole read of the appointment list: every job is being read: ' || b;
  assert pg_temp.tap('PC01', null) ~ '^55000: .*being read', 'C: the office cannot choose while being read';
end $$;

-- ---------------------------------------------------------------------------
-- D. ServiceMinder refuses the key: no update tries it on its own, so nothing is being read; the
-- owner pastes a new key: off until tested and turned on, then being read again
-- ---------------------------------------------------------------------------
select pg_temp.claim() is not null as claimed \gset
select pg_temp.finish('{"status": "failed", "via": null, "complete": null, "error_kind": "bad_key", "error": "ServiceMinder did not accept the API key.", "counts": null}');
do $$
declare b text := pg_temp.board();
begin
  assert not pg_temp.updating(current_setting('px.office')), 'D: the key refused: no update will read ServiceMinder';
  assert b = 'jobs 13, being read 0, links being read 0, asking 0, sold 0, not read 0, listed 0, offered 0',
    'D: the key refused: nothing is being read: ' || b;
  assert pg_temp.tap('PC01', null) ~ '^55000: .*not running', 'D: the office cannot choose';
end $$;
select pg_temp.owner_saves_key();
do $$ begin
  assert pg_temp.board() = 'jobs 13, being read 0, links being read 0, asking 0, sold 0, not read 0, listed 0, offered 0', 'D: a new key, not tested yet';
end $$;
select pg_temp.owner_tests_and_turns_on();
do $$ begin
  assert pg_temp.board() = 'jobs 13, being read 13, links being read 13, asking 0, sold 0, not read 0, listed 0, offered 0', 'D: the new key turned on: being read';
end $$;

-- ---------------------------------------------------------------------------
-- E. The first update: its appointments recorded, then the appointment list (8 of 13 installs name
-- their proposal; PC08's Koala does not have yet), then the proposals, a complete read
-- ---------------------------------------------------------------------------
select pg_temp.claim() is not null as claimed \gset
set role service_role;
select serviceminder_proposals_claim(current_setting('px.run')::uuid, 300) as proposals_claimed \gset
reset role;
select pg_temp.finish('{"status": "ok", "via": "query", "complete": true, "error_kind": null, "error": null, "counts": {"row_count": 20, "added": 0, "updated": 0, "unchanged": 20, "removed": 0, "held": 0, "cancelled": 0, "problems": 0}}');
select pg_temp.roots('{"PC01": 640101, "PC02": 640102, "PC03": 640103, "PC04": 640104, "PC05": 640105, "PC06": 640106, "PC07": 640107,
                       "PC08": 640108, "PC09": 0, "PC10": 0, "PC11": null, "PC12": 0, "PC13": 0,
                       "PCV1": 0, "PCV2": 0, "PCV3": 0, "PCV4": 0, "PCV5": 0, "PCV6": 0, "PCV7": 0}') as roots \gset
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(640101, 'PC-101', current_date - 20, pg_temp.sample()),
  pg_temp.pr(640102, 'PC-102', current_date - 19, pg_temp.one('Fiberglass', 1900.00, 'Attic 800SQFT')),
  pg_temp.pr(640103, 'PC-103', current_date - 18, pg_temp.one('Home Air Sealing', 950.00, 'Whole house')),
  pg_temp.pr(640104, 'PC-104', current_date - 17, pg_temp.one('Fiberglass', 2100.00, 'Attic 900SQFT')),
  pg_temp.pr(640105, 'PC-105', current_date - 16, pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT')),
  pg_temp.pr(640106, 'PC-106', current_date - 15, pg_temp.one('Fiberglass', 1500.00, 'Attic 600SQFT')),
  pg_temp.pr(640107, 'PC-107', current_date - 14, pg_temp.one('Home Air Sealing', 800.00, 'Whole house')),
  pg_temp.pr(640110, 'PC-110', current_date - 13, pg_temp.one('Fiberglass', 1750.00, 'Attic 700SQFT')),
  pg_temp.pr(640111, 'PC-111', null, pg_temp.one('Fiberglass', 1650.00, 'Attic 650SQFT')),
  pg_temp.pr(640201, 'PC-201', null, pg_temp.one('Fiberglass', 1400.00, 'Attic 550SQFT')),
  pg_temp.pr(640202, 'PC-202', current_date - 3, pg_temp.one('Home Air Sealing', 700.00, 'Whole house'))),
  jsonb_build_object('last', true)) as applied \gset
set role service_role;
select serviceminder_proposals_finish(current_setting('px.run')::uuid,
         jsonb_build_object('status', 'ok', 'mode', 'full', 'complete', true, 'full', true, 'changes_from', now(),
                            'counts', jsonb_build_object('listed', 11, 'roots_listed', 20, 'roots_named', 8, 'roots_read', true))) as finished \gset
reset role;
do $$
declare b text := pg_temp.board();
begin
  assert (select roots_read_from is not null and run_id is null from serviceminder_proposal_sync where source = 'serviceminder'), 'E: the first whole read of the list recorded, the lock free';
  assert b = 'jobs 13, being read 1, links being read 0, asking 1, sold 7, not read 0, listed 8, offered 1',
    'E: ServiceMinder''s record: 7 sold, PC08''s proposal being read, PC10 asks (its customer accepted one): ' || b;
  assert pg_temp.state('PC01') = '640101:root:counted | 4510.00 | ' || current_setting('px.sample_scope'),
    'E: PC01 is the sample, 4,510.00, its scope on the crew''s phone: ' || pg_temp.state('PC01');
  assert pg_temp.listed('PC08') = '640108:root:reading' and pg_temp.jobs_row('PC08') = 'being read', 'E: PC08''s proposal is being read';
  assert pg_temp.jobs_row('PC09') = '-' and pg_temp.offers('PC09') = '(none)', 'E: PC09 names none and its customer accepted nothing: nothing to ask';
  assert pg_temp.jobs_row('PC10') = '- asks' and pg_temp.offers('PC10') = 'possible:640110', 'E: PC10 names none: the office is asked';
  assert pg_temp.offers('PC11') = '(none)', 'E: an open proposal is not offered (it is on Estimates)';
  assert pg_temp.crew_lines() = '13 of work, 18 priced',
    'E: the crew reads the scope of the 7 sold jobs (7 sample lines, the baffles under Sales among them, and 6 single lines), '
    || 'and every line at its price (the sample''s 4 rebates and its Sales line about money too): ' || pg_temp.crew_lines();
  assert pg_temp.est_reads() = '640201,640202', 'E: the estimator reads their visits'' customers'' proposals only';
end $$;
-- The office's one tap.
do $$
declare t text := pg_temp.tap('PC10', 640110);
begin
  assert t = 'chosen', 'E: the office uses 640110 for PC10: ' || t;
  assert pg_temp.board() = 'jobs 13, being read 1, links being read 0, asking 0, sold 8, not read 0, listed 9, offered 0', 'E: PC10 sold by the office''s tap';
  assert pg_temp.listed('PC10') = '640110:office:counted' and pg_temp.jobs_row('PC10') = '1750.00', 'E: PC10 at 1,750.00';
end $$;
select pg_temp.rows_md5() = :'md5_before' as rows_same_after_read \gset
\if :rows_same_after_read
\else
  \echo 'E: the proposals changed an appointment, a quote, a job or a booking'
  select 1 / 0;
\endif

-- ---------------------------------------------------------------------------
-- F. The owner disconnects ServiceMinder: what was read stays as read; nothing is being read or asks
-- ---------------------------------------------------------------------------
select pg_temp.owner_disconnects();
do $$
declare b text := pg_temp.board();
begin
  assert not pg_temp.updating(current_setting('px.office')), 'F: no update will read ServiceMinder';
  assert b = 'jobs 13, being read 0, links being read 0, asking 0, sold 8, not read 1, listed 9, offered 0',
    'F: disconnected: the 8 sold jobs keep their price, PC08''s proposal is not read (not "being read"), nothing asks: ' || b;
  assert pg_temp.state('PC01') = '640101:root:counted | 4510.00 | ' || current_setting('px.sample_scope'), 'F: PC01 as read, its scope too';
  assert pg_temp.listed('PC08') = '640108:root:reading' and pg_temp.jobs_row('PC08') = '-', 'F: PC08 named a proposal Koala never read: its price not known, not "being read"';
  assert pg_temp.crew_lines() = '14 of work, 19 priced', 'F: the crew still reads the scope and prices read before (and PC10''s, chosen by the office): ' || pg_temp.crew_lines();
  assert pg_temp.est_reads() = '640201,640202', 'F: the estimator still reads what was read';
  assert pg_temp.tap('PC09', null) ~ '^55000: .*not running', 'F: the office cannot choose';
end $$;
-- The office can still take its own choice off (Remove); nothing asks for PC10 meanwhile.
select pg_temp.remove('PC10', 640110) is not null as removed \gset
do $$ begin
  assert pg_temp.board() = 'jobs 13, being read 0, links being read 0, asking 0, sold 7, not read 1, listed 8, offered 0', 'F: PC10''s choice removed, and it does not ask';
end $$;
-- An install the office imports after the disconnect (the CSV import goes on as before): not being read.
select pg_temp.book('PC14', 'PC-114', 21, '27 Invented Road');
select pg_temp.csv() is not null as imported_again \gset
insert into pc_jobs select a.external_id, b.job_id from job_bookings b join appointments a on a.id = b.appointment_id
 where a.source = current_setting('px.source') and a.external_id = 'PC14';
select pg_temp.rows_md5() as md5_after_import \gset
do $$ begin
  assert (select count(*) from pc_jobs) = 14, 'F: PC14 is a booked job of its own';
  assert pg_temp.board() = 'jobs 14, being read 0, links being read 0, asking 0, sold 7, not read 1, listed 8, offered 0',
    'F: the install imported after the disconnect is not being read: ' || pg_temp.board();
  assert pg_temp.jobs_row('PC14') = '-', 'F: PC14 shows no sale';
end $$;

-- ---------------------------------------------------------------------------
-- G. Connected again, tested and turned on: being read again where Koala has not read (PC14's link,
-- PC08's proposal); PC10 asks again
-- ---------------------------------------------------------------------------
select pg_temp.owner_saves_key();
select pg_temp.owner_tests_and_turns_on();
do $$
declare b text := pg_temp.board();
begin
  assert b = 'jobs 14, being read 2, links being read 1, asking 1, sold 7, not read 0, listed 8, offered 1',
    'G: updates on again: PC14''s link and PC08''s proposal are being read, PC10 asks again: ' || b;
  assert pg_temp.jobs_row('PC14') = 'being read' and pg_temp.jobs_row('PC08') = 'being read' and pg_temp.jobs_row('PC10') = '- asks', 'G: each as it is';
  assert pg_temp.tap('PC14', null) ~ '^55000: .*being read', 'G: the office cannot choose for PC14 before ServiceMinder says';
end $$;

-- The hard rule: none of the proposals' steps changed an appointment, a quote, a job or a booking.
select pg_temp.rows_md5() = :'md5_after_import' as rows_same \gset
\if :rows_same
\else
  \echo 'the proposals changed an appointment, a quote, a job or a booking'
  select 1 / 0;
\endif

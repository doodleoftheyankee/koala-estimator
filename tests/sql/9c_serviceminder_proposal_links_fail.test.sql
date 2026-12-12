-- ServiceMinder proposals while the read of where each booking came from does not work
-- (20261207000001_serviceminder_proposals.sql: serviceminder_links_read). Koala says a link is being read
-- only when an update will read it: an update reads ServiceMinder, and its read of ServiceMinder's
-- appointment list works. On production's shape: the booked jobs came from the office's CSV import, so
-- no link was ever read when the owner connects.
--   A. connected, automatic updates on, no update yet: every link is being read (the first one reads them);
--   B. the first update's proposals step fails before it reads the list (counts null: ServiceMinder
--      refused its proposals): no link is being read, nothing waits, and the office's tap works;
--   C. the next update reads the proposals but not the list (ServiceMinder's appointment list answers
--      HTTP 503): still none is being read; each job says its link could not be read and asks, with the
--      customer's accepted proposals; Use for this job works;
--   D. an update reads the list whole: ServiceMinder's record, plus the office's choices; nothing could
--      not be read any more;
--   E. a booking imported after that, and one update whose read of the list does not get through: being
--      read (one is taken as passing: the job waits, the tap is refused); a second in a row: not being
--      read, the job asks and the tap works;
--   F. the proposals wait after failures (an update that starts on its own): the list is still read and
--      recorded on its own (mode roots): the proposals' status, counts and failures stay as they were;
--   G. disconnected: nothing is being read, nothing could not be read, nothing asks (as before connecting).
-- No appointment, quote, job or booking row changes from the proposals (md5). Made-up customers, streets
-- and 555 numbers. Every id here is new: bookings PDxx on a source of their own (serviceminder.pd9c),
-- customers PD-1xx, proposals 6601xx.

\set owner  '00000000-0000-0000-0000-0000000ec101'
\set office '00000000-0000-0000-0000-0000000ec102'
\set crewa  '00000000-0000-0000-0000-0000000ec103'
insert into auth.users (id) values (:'owner'), (:'office'), (:'crewa');
insert into profiles (id, role, full_name) values
  (:'owner', 'owner', 'Owner PD9C'), (:'office', 'office', 'Office PD9C'), (:'crewa', 'crew', 'Crew Lead PD9C');
insert into crews (id, name, size, blended_hourly_cost) values ('ec100000-0000-0000-0000-00000000000a', 'Crew PD9C-A', 2, 35);
insert into crew_members (crew_id, profile_id, is_lead) values ('ec100000-0000-0000-0000-00000000000a', :'crewa', true);
insert into app_settings (key, value) values ('schedule.source', '"serviceminder"') on conflict (key) do update set value = excluded.value;
select set_config('px.source', 'serviceminder.pd9c', false), set_config('px.office', :'office', false),
       set_config('px.crewa', :'crewa', false), set_config('px.crewb', :'crewa', false),
       set_config('px.crew_a_id', 'ec100000-0000-0000-0000-00000000000a', false),
       set_config('px.crew_b_id', 'ec100000-0000-0000-0000-00000000000a', false),
       set_config('pd.owner', :'owner', false) \gset
\ir proposal_links_helpers.psql

-- Production at the release: no key saved, automatic updates never on, nothing read from ServiceMinder
-- (the helpers above took an update's lock: given back; tests before this one leave their own reads).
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
       roots_read_from = null, roots_failures = 0
 where source = 'serviceminder';

-- The office imports ServiceMinder's bookings by hand (the CSV import: appointments_apply_import).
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
-- The owner's steps on the Schedule page: save a key, the server's record of a good Test connection,
-- Turn on; Disconnect.
create function pg_temp.owner_connects() returns void language plpgsql as $$
declare v_saved timestamptz;
begin
  perform pg_temp.as_user(current_setting('pd.owner'));
  set local role authenticated;
  perform serviceminder_save_connection('v1.aW52ZW50ZWQ.aW52ZW50ZWQ.aW52ZW50ZWQ', 'nted', '4242');
  reset role;
  select saved_at into v_saved from serviceminder_connection;
  set local role service_role;
  perform appointment_sync_record_test('{"ok": true, "columns": null}', v_saved);
  reset role;
  perform pg_temp.as_user(current_setting('pd.owner'));
  set local role authenticated;
  perform appointment_sync_set_auto(true);
  reset role;
end $$;
create function pg_temp.owner_disconnects() returns void language plpgsql as $$
begin
  perform pg_temp.as_user(current_setting('pd.owner'));
  set local role authenticated;
  perform serviceminder_disconnect();
  reset role;
end $$;
-- An update takes both locks (the appointments', then the proposals'), records its appointments, and then
-- its proposals step: p_result as lib/proposals/sync.ts sends it.
create function pg_temp.update_begins() returns void language plpgsql as $$
begin
  set local role service_role;
  perform set_config('px.run', appointment_sync_claim('now', 0, 0, 300)::text, false);
  perform serviceminder_proposals_claim(current_setting('px.run')::uuid, 300);
  perform appointment_sync_finish(current_setting('px.run')::uuid, '{"status": "ok", "via": "download", "complete": true, "counts": {}}');
  reset role;
end $$;
create function pg_temp.update_ends(p_result jsonb) returns boolean language plpgsql as $$
declare v boolean;
begin
  set local role service_role;
  v := serviceminder_proposals_finish(current_setting('px.run')::uuid, p_result);
  reset role;
  return v;
end $$;
-- What the office reads of this test's jobs, in one line.
create function pg_temp.board() returns text language plpgsql as $$
declare v text;
begin
  perform pg_temp.as_user(current_setting('px.office'));
  set local role authenticated;
  select format('being read %s, links being read %s, links not read %s, asking %s, sold %s',
           count(*) filter (where s.reading), count(*) filter (where s.links_reading), count(*) filter (where s.links_not_read),
           count(*) filter (where s.asks), count(*) filter (where s.sold_total is not null))
    into v
    from serviceminder_job_summary s
   where s.job_id in (select b.job_id from job_bookings b join appointments a on a.id = b.appointment_id where a.source = current_setting('px.source'));
  reset role;
  return v;
end $$;
-- The office's tap, as the job page sends it: 'chosen', or the error's code and words.
create function pg_temp.tap(p_ext text, p_proposal bigint) returns text language plpgsql as $$
begin
  perform pg_temp.use(p_ext, p_proposal);
  return 'chosen';
exception when others then
  return sqlstate || ': ' || sqlerrm;
end $$;
-- Whether the office reads that the job's link could not be read.
create function pg_temp.not_read(p_ext text) returns boolean language plpgsql as $$
declare v boolean;
begin
  perform pg_temp.as_user(current_setting('px.office'));
  set local role authenticated;
  select s.links_not_read into v from serviceminder_job_summary s where s.job_id = pg_temp.job_of(p_ext);
  reset role;
  return v;
end $$;

select pg_temp.book('PD01', 'PD-101', 3, '1 Sample Row'), pg_temp.book('PD02', 'PD-102', 5, '3 Sample Row'),
       pg_temp.book('PD03', 'PD-103', 7, '5 Sample Row'), pg_temp.book('PD04', 'PD-104', 9, '7 Sample Row');
select pg_temp.csv() is not null as imported \gset
select pg_temp.rows_md5() as md5_before \gset

-- ---------------------------------------------------------------------------
-- A. Connected, automatic updates on, no update yet: the first one reads every link
-- ---------------------------------------------------------------------------
do $$ begin
  assert pg_temp.board() = 'being read 0, links being read 0, links not read 0, asking 0, sold 0', 'A: no key: nothing read, as before: ' || pg_temp.board();
end $$;
select pg_temp.owner_connects();
do $$ begin
  assert pg_temp.board() = 'being read 4, links being read 4, links not read 0, asking 0, sold 0', 'A: turned on: the first update reads the links: ' || pg_temp.board();
  assert pg_temp.tap('PD02', null) ~ '^55000: .*being read', 'A: the office waits for the first read';
end $$;

-- ---------------------------------------------------------------------------
-- B. The first update's proposals step fails before it reads the list
-- ---------------------------------------------------------------------------
select pg_temp.update_begins();
select pg_temp.update_ends('{"status": "failed", "mode": "full", "complete": false, "counts": null, "error_kind": "refused",
                             "error": "ServiceMinder refused its proposal list."}') as ended_b \gset
do $$ begin
  assert (select roots_read_from is null and roots_failures = 1 from serviceminder_proposal_sync where source = 'serviceminder'), 'B: no whole read of the list';
  assert pg_temp.board() = 'being read 0, links being read 0, links not read 4, asking 0, sold 0',
    'B: nothing reads the links now: none is being read; each job says its link could not be read: ' || pg_temp.board();
  assert pg_temp.tap('PD04', null) = 'chosen', 'B: the office''s tap works (No proposal for this job): ' || pg_temp.tap('PD04', null);
  assert pg_temp.jobs_row('PD04') = '- none', 'B: PD04 as the office said';
end $$;

-- ---------------------------------------------------------------------------
-- C. The next update reads the proposals, not the list (its appointment list answered HTTP 503)
-- ---------------------------------------------------------------------------
select pg_temp.update_begins();
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(660101, 'PD-101', current_date - 20, pg_temp.sample()),
  pg_temp.pr(660102, 'PD-102', current_date - 15, pg_temp.one('Fiberglass', 1900.00, 'Attic 800SQFT')),
  pg_temp.pr(660103, 'PD-103', current_date - 12, pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT')))) is not null as saved_c \gset
select pg_temp.update_ends('{"status": "partial", "mode": "full", "complete": true, "full": true, "error_kind": "roots_unread",
                             "error": "The proposal links were not read this time.", "counts": {"roots_read": false}}') as ended_c \gset
do $$ begin
  assert pg_temp.board() = 'being read 0, links being read 0, links not read 4, asking 3, sold 0',
    'C: the links still could not be read: the jobs ask, nothing waits: ' || pg_temp.board();
  assert pg_temp.not_read('PD02') and pg_temp.offers('PD02') = 'possible:660102', 'C: PD02 says its link could not be read, and offers its customer''s accepted proposal';
  assert pg_temp.tap('PD02', 660102) = 'chosen', 'C: Use for this job works';
  assert pg_temp.state('PD02') = '660102:office:counted | 1900.00 | Fiberglass Attic 800SQFT', 'C: PD02 sold by the office''s tap: ' || pg_temp.state('PD02');
end $$;

-- ---------------------------------------------------------------------------
-- D. An update reads the list whole: ServiceMinder's record (and the office's choices)
-- ---------------------------------------------------------------------------
select pg_temp.update_begins();
select pg_temp.roots('{"PD01": 660101, "PD02": 0, "PD03": 660103, "PD04": 0}') is not null as read_d \gset
select pg_temp.update_ends('{"status": "ok", "mode": "changes", "complete": true, "counts": {"roots_read": true, "roots_listed": 4, "roots_named": 2}}') as ended_d \gset
do $$ begin
  assert (select roots_read_from is not null and roots_failures = 0 from serviceminder_proposal_sync where source = 'serviceminder'), 'D: the whole read recorded';
  assert pg_temp.board() = 'being read 0, links being read 0, links not read 0, asking 0, sold 3', 'D: ServiceMinder''s record: ' || pg_temp.board();
  assert pg_temp.state('PD01') = '660101:root:counted | 4510.00 | Residential Retrofit | Fiberglass Install fiberglass blown-in to R-49 1050SQFT | '
       || 'Insulation Removal and Disposal Remove and dispose of the old attic insulation 1050SQFT | Home Air Sealing | '
       || 'Sales Baffle attic space at the eaves | Closed Cell 2" LP Closed cell foam on the basement rim joists 130LNFT | Closed Cell 2" LP Closed cell foam on the crawl space walls 210SQFT',
    'D: PD01 the sample, 4,510.00: ' || pg_temp.state('PD01');
  assert pg_temp.state('PD02') = '660102:office:counted | 1900.00 | Fiberglass Attic 800SQFT', 'D: PD02 (booked by hand) keeps the office''s choice';
  assert pg_temp.state('PD03') = '660103:root:counted | 1200.00 | Closed Cell 2" LP Crawl space walls 210SQFT', 'D: PD03: ' || pg_temp.state('PD03');
  assert pg_temp.counted_once(), 'D: no proposal counted twice';
end $$;

-- ---------------------------------------------------------------------------
-- E. One update whose read of the list does not get through is taken as passing; two in a row are not
-- ---------------------------------------------------------------------------
select pg_temp.book('PD05', 'PD-105', 11, '9 Sample Row');
select pg_temp.csv() is not null as imported_e \gset
select pg_temp.rows_md5() as md5_e \gset
select pg_temp.update_begins();
select pg_temp.apply(jsonb_build_array(pg_temp.pr(660105, 'PD-105', current_date - 8, pg_temp.one('Fiberglass', 2200.00, 'Attic 900SQFT')))) is not null as saved_e \gset
select pg_temp.update_ends('{"status": "partial", "mode": "changes", "complete": true, "error_kind": "roots_unread",
                             "error": "The proposal links were not read this time.", "counts": {"roots_read": false}}') as ended_e1 \gset
do $$ begin
  assert pg_temp.board() = 'being read 1, links being read 1, links not read 0, asking 0, sold 3',
    'E: one read that did not get through: PD05''s link is being read by the next update: ' || pg_temp.board();
  assert pg_temp.tap('PD05', 660105) ~ '^55000: .*being read', 'E: the office waits for it';
end $$;
select pg_temp.update_begins();
select pg_temp.update_ends('{"status": "partial", "mode": "changes", "complete": true, "error_kind": "roots_unread",
                             "error": "The proposal links were not read this time.", "counts": {"roots_read": false}}') as ended_e2 \gset
do $$ begin
  assert pg_temp.board() = 'being read 0, links being read 0, links not read 1, asking 1, sold 3',
    'E: two in a row: PD05''s link is not being read; it says so and asks: ' || pg_temp.board();
  assert pg_temp.not_read('PD05') and not pg_temp.not_read('PD01'), 'E: only PD05 could not be read';
  assert pg_temp.listed('PD01') = '660101:root:counted' and pg_temp.jobs_row('PD01') = '4510.00', 'E: what was read stays';
  assert pg_temp.tap('PD05', 660105) = 'chosen', 'E: the office''s tap works';
end $$;

-- ---------------------------------------------------------------------------
-- F. The proposals wait after failures: the list is still read, recorded on its own
-- ---------------------------------------------------------------------------
select pg_temp.update_begins();
select pg_temp.update_ends('{"status": "failed", "mode": "changes", "complete": false, "error_kind": "unavailable",
                             "error": "ServiceMinder is having trouble right now (HTTP 503).", "counts": {"roots_read": true}}') as ended_f1 \gset
select pg_temp.update_begins();
select pg_temp.update_ends('{"status": "partial", "mode": "roots", "complete": false, "error_kind": "roots_unread",
                             "error": "The proposal links were not read this time.", "counts": {"roots_read": false}}') as ended_f2 \gset
do $$ begin
  assert (select last_status = 'failed' and last_error_kind = 'unavailable' and failures = 1 and last_mode = 'changes' and roots_failures = 1 and run_id is null
            from serviceminder_proposal_sync where source = 'serviceminder'),
    'F: the list alone, recorded: the proposals'' own status stays; the lock is free';
end $$;
select pg_temp.update_begins();
select pg_temp.update_ends('{"status": "ok", "mode": "roots", "complete": false, "counts": {"roots_read": true, "roots_listed": 5, "roots_named": 2}}') as ended_f3 \gset
do $$ begin
  assert (select last_status = 'failed' and failures = 1 and roots_failures = 0 and roots_read_from is not null
            from serviceminder_proposal_sync where source = 'serviceminder'),
    'F: a whole read of the list while the proposals wait: the links work again';
end $$;

-- ---------------------------------------------------------------------------
-- G. Disconnected: nothing is being read, nothing could not be read, nothing asks
-- ---------------------------------------------------------------------------
update serviceminder_proposal_sync set roots_failures = 2 where source = 'serviceminder';
select pg_temp.owner_disconnects();
do $$ begin
  assert pg_temp.board() = 'being read 0, links being read 0, links not read 0, asking 0, sold 4',
    'G: disconnected: what was read stays, nothing else is said: ' || pg_temp.board();
  assert pg_temp.tap('PD04', 660102) ~ '^55000: .*not running', 'G: the office cannot choose';
end $$;

-- The hard rule: none of the proposals' steps changed an appointment, a quote, a job or a booking.
select pg_temp.rows_md5() = :'md5_e' as rows_same \gset
\if :rows_same
\else
  \echo 'the proposals changed an appointment, a quote, a job or a booking'
  select 1 / 0;
\endif
delete from app_settings where key = 'schedule.source';
\echo '  ok'

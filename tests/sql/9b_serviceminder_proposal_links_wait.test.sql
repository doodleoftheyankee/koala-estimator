-- ServiceMinder proposals while a booking's link is not known yet (20261207000001_serviceminder_proposals.sql).
-- A link is where ServiceMinder says a booking was booked from (RootProposalId). One the last read of
-- ServiceMinder's appointment list did not reach (a 429, the time was up, the office's own CSV import
-- between updates) is not known yet, never "names none". Koala never guesses meanwhile:
--   A. the customer's other job (booked by hand, read: names none) does not ask and is offered nothing
--      while the customer's new install's link is being read, and the office's tap is refused there; once
--      read, the proposal is the new install's alone (never counted on the other job, never on its crew's
--      scope);
--   B. the same for "Also accepted" on a customer's job that has a proposal of its own; once read, the
--      customer's other accepted proposals are offered again;
--   C. a job of two crews, the second crew's day added in an update whose read of the list did not get
--      through: that crew reads none of the other crew's proposal as its scope, until the next read
--      says what its day was booked from;
--   D. the same after a disconnect (no update reads ServiceMinder): a day added since the last read
--      brings no proposal; once read and named none (booked by hand), it brings the whole job's.
-- Driven through the real paths, as an update and the office do them. No quote, appointment, job or
-- booking row changes from the proposals (md5). Made-up customers, streets and 555 numbers. Every id
-- here is new: bookings 9Bxx on a source of their own (serviceminder.px9b), customers PX-B0x,
-- proposals 6501xx to 6504xx.

\set office '00000000-0000-0000-0000-0000000eb101'
\set crewa  '00000000-0000-0000-0000-0000000eb102'
\set crewb  '00000000-0000-0000-0000-0000000eb103'
insert into auth.users (id) values (:'office'), (:'crewa'), (:'crewb');
insert into profiles (id, role, full_name) values
  (:'office', 'office', 'Office PX9B'), (:'crewa', 'crew', 'Crew Lead PX9B-A'), (:'crewb', 'crew', 'Crew Lead PX9B-B');
insert into crews (id, name, size, blended_hourly_cost) values
  ('eb100000-0000-0000-0000-00000000000a', 'Crew PX9B-A', 2, 35), ('eb100000-0000-0000-0000-00000000000b', 'Crew PX9B-B', 2, 35);
insert into crew_members (crew_id, profile_id, is_lead) values
  ('eb100000-0000-0000-0000-00000000000a', :'crewa', true), ('eb100000-0000-0000-0000-00000000000b', :'crewb', true);
insert into app_settings (key, value) values ('schedule.source', '"serviceminder"') on conflict (key) do update set value = excluded.value;
select set_config('px.source', 'serviceminder.px9b', false), set_config('px.office', :'office', false),
       set_config('px.crewa', :'crewa', false), set_config('px.crewb', :'crewb', false),
       set_config('px.crew_a_id', 'eb100000-0000-0000-0000-00000000000a', false),
       set_config('px.crew_b_id', 'eb100000-0000-0000-0000-00000000000b', false) \gset
\ir proposal_links_helpers.psql

select set_config('px.sample_scope', 'Residential Retrofit | Fiberglass Install fiberglass blown-in to R-49 1050SQFT | Insulation Removal and Disposal Remove and dispose of the old attic insulation 1050SQFT | Home Air Sealing | Sales Baffle attic space at the eaves | Closed Cell 2" LP Closed cell foam on the basement rim joists 130LNFT | Closed Cell 2" LP Closed cell foam on the crawl space walls 210SQFT', false) \gset

-- One update ends (its proposals recorded; its read of the appointment list whole, or not) and the
-- next one takes the lock, as the server does.
create function pg_temp.next_run(p_roots_read boolean) returns void language plpgsql as $$
begin
  set local role service_role;
  perform serviceminder_proposals_finish(current_setting('px.run')::uuid, jsonb_build_object(
    'status', case when p_roots_read then 'ok' else 'partial' end, 'mode', 'changes', 'complete', true,
    'error_kind', case when p_roots_read then null else 'roots_unread' end,
    'counts', jsonb_build_object('roots_read', p_roots_read)));
  perform appointment_sync_finish(current_setting('px.run')::uuid, '{"status": "ok", "via": "download", "complete": true, "counts": {}}');
  perform set_config('px.run', appointment_sync_claim('now', 0, 0, 300)::text, false);
  reset role;
end $$;
-- The office's tap, as the job page sends it: the error's code and words, or "saved".
create function pg_temp.tap(p_ext text, p_proposal bigint) returns text language plpgsql as $$
begin
  perform pg_temp.use(p_ext, p_proposal);
  return 'saved';
exception when others then
  return sqlstate || ': ' || sqlerrm;
end $$;
-- What the job page reads beside it: its own links being read, and the customer's other ones.
create function pg_temp.waits(p_ext text) returns text language plpgsql as $$
declare v text;
begin
  perform pg_temp.as_user(current_setting('px.office'));
  set local role authenticated;
  select format('own %s, customer %s, asks %s', links_reading::text, customer_links_reading::text, asks::text) into v
    from serviceminder_job_summary where job_id = pg_temp.job_of(p_ext);
  reset role;
  return coalesce(v, '(no row)');
end $$;

-- ---------------------------------------------------------------------------
-- A. The customer's other job, while the new install's link is being read
-- ---------------------------------------------------------------------------
-- PX-B01: the crawl space booked by hand in ServiceMinder (9B02, day 3): it names no proposal, read.
-- PX-B02: an attic sold from 650201 (9B03, day 5), read; an accepted add-on 650203 on no job.
select pg_temp.book('9B02', 'PX-B01', 3, '51 Invented Road');
select pg_temp.book('9B03', 'PX-B02', 5, '53 Invented Road');
select pg_temp.sync() is not null as booked_a \gset
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(650101, 'PX-B01', current_date - 10, pg_temp.sample()),
  pg_temp.pr(650201, 'PX-B02', current_date - 12, pg_temp.one('Fiberglass', 2700.00, 'Attic 1050SQFT')),
  pg_temp.pr(650202, 'PX-B02', current_date - 8, pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT')),
  pg_temp.pr(650203, 'PX-B02', current_date - 6, pg_temp.one('Cellulose', 900.00, 'Garage attic 400SQFT')))) is not null as saved_a \gset
select pg_temp.roots('{"9B02": 0, "9B03": 650201}') is not null as read_a \gset
select pg_temp.next_run(true);
do $$ begin
  assert pg_temp.state('9B02') = '(none) | - asks | (none)' and pg_temp.offers('9B02') = 'possible:650101',
    'A: booked by hand, read: the office is asked, the customer''s accepted proposal offered: ' || pg_temp.state('9B02') || ' ' || pg_temp.offers('9B02');
  assert pg_temp.state('9B03') = '650201:root:counted | 2700.00 | Fiberglass Attic 1050SQFT' and pg_temp.offers('9B03') = 'also:650202,650203',
    'B: sold from its own proposal; the customer''s other accepted ones beside it: ' || pg_temp.state('9B03') || ' ' || pg_temp.offers('9B03');
end $$;

-- ServiceMinder books PX-B01's attic from 650101 (9B01, day 30) and PX-B02's crawl space from 650202
-- (9B04, day 40). The update that brings them does not get through ServiceMinder's appointment list.
select pg_temp.book('9B01', 'PX-B01', 30, '51 Invented Road');
select pg_temp.book('9B04', 'PX-B02', 40, '53 Invented Road');
select pg_temp.sync() is not null as booked_a2 \gset
select pg_temp.next_run(false);
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
do $$ begin
  assert pg_temp.job_of('9B01') <> pg_temp.job_of('9B02') and pg_temp.job_of('9B03') <> pg_temp.job_of('9B04'), 'four jobs';
  assert pg_temp.state('9B01') = '(none) | being read | (none)' and pg_temp.offers('9B01') = '(none)',
    'A: the new install''s link is being read: no asking, nothing offered: ' || pg_temp.state('9B01');
  -- The customer's other job waits too: what it could be offered may be the new install's.
  assert pg_temp.state('9B02') = '(none) | - | (none)' and pg_temp.offers('9B02') = '(none)',
    'A: the customer''s other job does not ask and is offered nothing meanwhile: ' || pg_temp.state('9B02') || ' ' || pg_temp.offers('9B02');
  assert pg_temp.waits('9B02') = 'own false, customer true, asks false', 'A: the job page says the customer''s other link is being read: ' || pg_temp.waits('9B02');
  assert pg_temp.waits('9B01') = 'own true, customer false, asks false', 'A: the new install says its own link is being read: ' || pg_temp.waits('9B01');
  -- B. A job with its own proposal keeps it, its price and its scope; "Also accepted" waits.
  assert pg_temp.state('9B03') = '650201:root:counted | 2700.00 | Fiberglass Attic 1050SQFT' and pg_temp.offers('9B03') = '(none)',
    'B: its own sale stays; nothing offered beside it meanwhile: ' || pg_temp.state('9B03') || ' ' || pg_temp.offers('9B03');
end $$;
-- A page opened before the update: the office's tap is refused on every job of the customer, with the reason.
do $$ begin
  assert pg_temp.tap('9B02', 650101) ~ '^55000: .*being read', 'A: Use for this job refused meanwhile: ' || pg_temp.tap('9B02', 650101);
  assert pg_temp.tap('9B02', null) ~ '^55000: .*being read', 'A: No proposal for this job refused meanwhile';
  assert pg_temp.tap('9B03', 650202) ~ '^55000: .*being read', 'B: Also accepted refused meanwhile: ' || pg_temp.tap('9B03', 650202);
  assert pg_temp.tap('9B03', 650203) ~ '^55000: .*being read', 'B: the customer''s other add-on refused meanwhile too';
  assert not exists (select 1 from serviceminder_job_choices where contact_id in ('PX-B01', 'PX-B02')), 'A, B: no choice kept';
end $$;

-- The next update reads the list: 9B01 was booked from 650101, 9B04 from 650202.
select pg_temp.roots('{"9B01": 650101, "9B02": 0, "9B03": 650201, "9B04": 650202}') is not null as read_a3 \gset
select pg_temp.next_run(true);
do $$ begin
  assert pg_temp.state('9B01') = '650101:root:counted | 4510.00 | ' || current_setting('px.sample_scope'),
    'A: read: the new install''s own proposal, 4,510.00, its scope: ' || pg_temp.state('9B01');
  assert pg_temp.state('9B02') = '(none) | - | (none)' and pg_temp.offers('9B02') = '(none)',
    'A: the other job: nothing counted, no other crew''s scope, nothing to offer (650101 is the new install''s): ' || pg_temp.state('9B02');
  assert pg_temp.waits('9B02') = 'own false, customer false, asks false', 'A: nothing waits any more: ' || pg_temp.waits('9B02');
  assert pg_temp.tap('9B02', 650101) ~ '^23505: .*already on another job', 'A: a tap now names the job it is on: ' || pg_temp.tap('9B02', 650101);
  assert pg_temp.state('9B04') = '650202:root:counted | 1200.00 | Closed Cell 2" LP Crawl space walls 210SQFT', 'B: read: ' || pg_temp.state('9B04');
  assert pg_temp.offers('9B03') = 'also:650203' and pg_temp.offers('9B04') = 'also:650203',
    'B: the customer''s accepted add-on on no job is offered again beside each: ' || pg_temp.offers('9B03') || ' ' || pg_temp.offers('9B04');
  assert pg_temp.counted_once(), 'no proposal counted twice';
  assert pg_temp.rows_md5() = current_setting('px.rows'), 'A, B: no quote, appointment, job or booking changed by the proposals';
end $$;

-- ---------------------------------------------------------------------------
-- C. A job of two crews: the second crew's day added while the read of the list does not get through
-- ---------------------------------------------------------------------------
select pg_temp.book('9B05', 'PX-B03', 7, '57 Invented Road', 'A');
select pg_temp.sync() is not null as booked_c \gset
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(650301, 'PX-B03', current_date - 10, pg_temp.one('Fiberglass', 2700.00, 'Attic 1050SQFT')),
  pg_temp.pr(650302, 'PX-B03', current_date - 9, pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT')))) is not null as saved_c \gset
select pg_temp.roots('{"9B05": 650301}') is not null as read_c \gset
select pg_temp.next_run(true);
do $$ begin
  assert pg_temp.scope('9B05', 'A') = 'Fiberglass Attic 1050SQFT', 'C: Crew A reads its attic: ' || pg_temp.scope('9B05', 'A');
end $$;
-- ServiceMinder adds Crew B's crawl space day to the same install, booked from 650302; this update's
-- read of the list does not get through.
select pg_temp.book('9B06', 'PX-B03', 7, '57 Invented Road', 'B');
select pg_temp.sync() is not null as booked_c2 \gset
select pg_temp.next_run(false);
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
do $$ begin
  assert pg_temp.job_of('9B05') = pg_temp.job_of('9B06'), 'C: one job of two crews';
  assert pg_temp.state('9B05') = '650301:root:counted | being read | Fiberglass Attic 1050SQFT',
    'C: the office: its total being read meanwhile: ' || pg_temp.state('9B05');
  assert pg_temp.scope('9B05', 'A') = 'Fiberglass Attic 1050SQFT', 'C: Crew A keeps its own: ' || pg_temp.scope('9B05', 'A');
  assert pg_temp.scope('9B06', 'B') = '(none)', 'C: Crew B never reads Crew A''s attic as its own work: ' || pg_temp.scope('9B06', 'B');
end $$;
select pg_temp.roots('{"9B05": 650301, "9B06": 650302}') is not null as read_c2 \gset
select pg_temp.next_run(true);
do $$ begin
  assert pg_temp.state('9B05') = '650301:root:counted,650302:root:counted | 3900.00 | Fiberglass Attic 1050SQFT', 'C: read: ' || pg_temp.state('9B05');
  assert pg_temp.scope('9B06', 'B') = 'Closed Cell 2" LP Crawl space walls 210SQFT', 'C: read: Crew B its crawl space: ' || pg_temp.scope('9B06', 'B');
  assert pg_temp.scope('9B05', 'A') = 'Fiberglass Attic 1050SQFT', 'C: Crew A its attic only: ' || pg_temp.scope('9B05', 'A');
  assert pg_temp.rows_md5() = current_setting('px.rows'), 'C: no quote, appointment, job or booking changed by the proposals';
end $$;

-- ---------------------------------------------------------------------------
-- D. The same after a disconnect: no update reads ServiceMinder, so a day added since is not known
-- ---------------------------------------------------------------------------
select pg_temp.book('9B07', 'PX-B04', 9, '59 Invented Road', 'A');
select pg_temp.sync() is not null as booked_d \gset
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(650401, 'PX-B04', current_date - 10, pg_temp.one('Fiberglass', 2700.00, 'Attic 1050SQFT')))) is not null as saved_d \gset
select pg_temp.roots('{"9B07": 650401}') is not null as read_d \gset
select pg_temp.next_run(true);
update appointment_sync_state set connected = false, auto_sync = false where source = 'serviceminder';
-- The office imports ServiceMinder's bookings by hand: Crew B's day is added to the same install.
select pg_temp.book('9B08', 'PX-B04', 9, '59 Invented Road', 'B');
select pg_temp.sync() is not null as booked_d2 \gset
do $$ begin
  assert pg_temp.job_of('9B07') = pg_temp.job_of('9B08'), 'D: one job of two crews';
  assert pg_temp.state('9B07') = '650401:root:counted | 2700.00 | Fiberglass Attic 1050SQFT',
    'D: the office: what was read stays, nothing being read: ' || pg_temp.state('9B07');
  assert pg_temp.scope('9B08', 'B') = '(none)', 'D: Crew B never reads Crew A''s attic as its own work: ' || pg_temp.scope('9B08', 'B');
  assert pg_temp.tap('9B07', null) ~ '^55000: .*not running', 'D: nothing to choose while no update reads ServiceMinder';
end $$;
-- Connected again: the next update reads the list; Crew B's day was booked by hand (names none), so
-- it brings the whole job's.
update appointment_sync_state set connected = true, auto_sync = true, last_status = null, last_error_kind = null where source = 'serviceminder';
select pg_temp.roots('{"9B07": 650401, "9B08": 0}') is not null as read_d2 \gset
select pg_temp.next_run(true);
do $$ begin
  assert pg_temp.scope('9B08', 'B') = 'Fiberglass Attic 1050SQFT', 'D: read, named none: the whole job''s: ' || pg_temp.scope('9B08', 'B');
  assert pg_temp.counted_once(), 'no proposal counted twice';
end $$;

-- The update finishes (frees the lock) as the server does.
set role service_role;
select appointment_sync_finish(current_setting('px.run')::uuid, '{"status": "ok", "via": "download", "complete": true, "counts": {}}') as done \gset
reset role;
delete from app_settings where key = 'schedule.source';
\echo '  ok'

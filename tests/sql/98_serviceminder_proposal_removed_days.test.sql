-- A day ServiceMinder no longer books (20261207000001_serviceminder_proposals.sql): the office's Remove
-- sticks, and a started job keeps a cancelled day's proposal only when the work on that day was begun.
-- Driven through the real paths: the automatic update's appointments (appointments_apply_sync),
-- ServiceMinder's record of where each booking came from (serviceminder_roots_apply), the proposals
-- (serviceminder_proposals_apply), the office's one tap and Remove (serviceminder_office_choose,
-- serviceminder_office_remove) and a crew's Start and Complete (crew_set_job_status). Per job: what is
-- listed, the Jobs list's price and prompt, the crew's scope; no appointment, quote, job or booking
-- row changes from the proposals (md5).
--   A. the office's Remove on a two-day install booked by hand whose second day ServiceMinder
--      cancelled: the removed proposal stays off when the crew taps Start, and when ServiceMinder books
--      that day again under the same Id;
--   B. the same, the day booked again with no Start;
--   C. two installs made one job (the attic yesterday, the crawl space today, each booked from its own
--      proposal); the crew started yesterday; ServiceMinder cancels today's crawl space: only the attic
--      counts and is on the crew's scope, after Complete too; the crawl space booked again by hand is
--      asked about, and its proposal can be used there;
--   D. the same, the crawl space booked again from its proposal: counted on its new job;
--   E. a day ServiceMinder cancelled before the crew tapped Start is no day of the work: its proposal
--      is not the job's;
--   F. a day the work was begun on (the crew started it), then cancelled: the job keeps its proposal.
-- Made-up customers, streets and 555 numbers. Every id here is new: bookings 98xx on a source of their
-- own (serviceminder.px98), customers PX-8xx, proposals 980xx.

\set office '00000000-0000-0000-0000-00000000e981'
\set crewa  '00000000-0000-0000-0000-00000000e982'
\set crewb  '00000000-0000-0000-0000-00000000e983'
insert into auth.users (id) values (:'office'), (:'crewa'), (:'crewb');
insert into profiles (id, role, full_name) values
  (:'office', 'office', 'Office PX98'), (:'crewa', 'crew', 'Crew Lead PX98-A'), (:'crewb', 'crew', 'Crew Lead PX98-B');
insert into crews (id, name, size, blended_hourly_cost) values
  ('e9800000-0000-0000-0000-00000000000a', 'Crew PX98-A', 2, 35), ('e9800000-0000-0000-0000-00000000000b', 'Crew PX98-B', 2, 35);
insert into crew_members (crew_id, profile_id, is_lead) values
  ('e9800000-0000-0000-0000-00000000000a', :'crewa', true), ('e9800000-0000-0000-0000-00000000000b', :'crewb', true);
insert into app_settings (key, value) values ('schedule.source', '"serviceminder"') on conflict (key) do update set value = excluded.value;
select set_config('px.source', 'serviceminder.px98', false), set_config('px.office', :'office', false),
       set_config('px.crewa', :'crewa', false), set_config('px.crewb', :'crewb', false),
       set_config('px.crew_a_id', 'e9800000-0000-0000-0000-00000000000a', false),
       set_config('px.crew_b_id', 'e9800000-0000-0000-0000-00000000000b', false) \gset
\ir proposal_links_helpers.psql

-- The crew tapped Start at 9:30 on the day of booking p_ext (the test's clock is now: the tap is set
-- back to that day).
create function pg_temp.started_on_day_of(p_ext text) returns void language sql as $$
  update jobs set started_at = (select a.starts_at from appointments a where a.id = pg_temp.booking(p_ext)) + interval '30 minutes'
   where id = pg_temp.job_of(p_ext)
$$;
-- Crew A's lead taps Complete.
create function pg_temp.complete(p_ext text) returns void language plpgsql as $$
begin
  perform pg_temp.as_user(current_setting('px.crewa'));
  set local role authenticated;
  perform crew_set_job_status(pg_temp.job_of(p_ext), 'completed');
  reset role;
end $$;

select pg_temp.book('9801', 'PX-801', 0, '30 Sample Lane');                          -- A: today ...
select pg_temp.book('9802', 'PX-801', 1, '30 Sample Lane');                          -- A: ... and tomorrow, by hand
select pg_temp.book('9803', 'PX-803', 5, '32 Sample Lane');                          -- B: two days by hand
select pg_temp.book('9804', 'PX-803', 6, '32 Sample Lane');
select pg_temp.book('9811', 'PX-811', -1, '40 Sample Lane');                         -- C: the attic yesterday
select pg_temp.book('9812', 'PX-811', 0, '40 Sample Lane', 'A', 'Crawl Space');      -- C: the crawl space today
select pg_temp.book('9821', 'PX-821', -1, '42 Sample Lane');                         -- D: the attic yesterday
select pg_temp.book('9822', 'PX-821', 0, '42 Sample Lane', 'A', 'Crawl Space');      -- D: the crawl space today
select pg_temp.book('9831', 'PX-831', -1, '44 Sample Lane');                         -- E: the attic yesterday
select pg_temp.book('9832', 'PX-831', 0, '44 Sample Lane', 'A', 'Crawl Space');      -- E: the crawl space today
select pg_temp.book('9841', 'PX-841', -1, '46 Sample Lane');                         -- F: one day
select pg_temp.sync() is not null as booked \gset
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(98001, 'PX-801', current_date - 10, pg_temp.one('Fiberglass', 2700.00, 'Attic 1050SQFT')),
  pg_temp.pr(98002, 'PX-801', current_date - 9, pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT')),
  pg_temp.pr(98003, 'PX-803', current_date - 10, pg_temp.one('Fiberglass', 2700.00, 'Attic 1050SQFT')),
  pg_temp.pr(98004, 'PX-803', current_date - 9, pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT')),
  pg_temp.pr(98011, 'PX-811', current_date - 10, pg_temp.one('Fiberglass', 2700.00, 'Attic 1050SQFT')),
  pg_temp.pr(98012, 'PX-811', current_date - 9, pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT')),
  pg_temp.pr(98021, 'PX-821', current_date - 10, pg_temp.one('Fiberglass', 2700.00, 'Attic 1050SQFT')),
  pg_temp.pr(98022, 'PX-821', current_date - 9, pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT')),
  pg_temp.pr(98031, 'PX-831', current_date - 10, pg_temp.one('Fiberglass', 2700.00, 'Attic 1050SQFT')),
  pg_temp.pr(98032, 'PX-831', current_date - 9, pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT')),
  pg_temp.pr(98041, 'PX-841', current_date - 10, pg_temp.one('Fiberglass', 2700.00, 'Attic 1050SQFT')))) is not null as saved \gset
select pg_temp.roots('{"9801": 0, "9802": 0, "9803": 0, "9804": 0, "9811": 98011, "9812": 98012, "9821": 98021, "9822": 98022,
                       "9831": 98031, "9832": 98032, "9841": 98041}') is not null as r1 \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset

-- ---------------------------------------------------------------------------
-- A. Remove on a two-day install whose second day ServiceMinder cancelled; the crew taps Start; the day comes back
-- ---------------------------------------------------------------------------
do $$ begin
  assert pg_temp.job_of('9801') = pg_temp.job_of('9802'), 'one job';
  assert pg_temp.state('9801') = '(none) | - asks | (none)' and pg_temp.offers('9801') = 'possible:98001,98002', 'booked by hand: asked';
end $$;
select pg_temp.use('9801', 98001) is not null as used_a \gset
select pg_temp.cancel('9802');
select pg_temp.sync() is not null as cancelled_a \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
do $$ begin
  assert pg_temp.state('9801') = '98001:office:counted | 2700.00 | Fiberglass Attic 1050SQFT', 'the attic, as the office chose: ' || pg_temp.state('9801');
end $$;
-- The attic was the wrong one: Remove, then Use the crawl space.
select pg_temp.remove('9801', 98001) is not null as removed_a \gset
select pg_temp.use('9801', 98002) is not null as used_crawl_a \gset
do $$ begin
  assert pg_temp.state('9801') = '98002:office:counted | 1200.00 | Closed Cell 2" LP Crawl space walls 210SQFT', 'the crawl space: ' || pg_temp.state('9801');
  assert not exists (select 1 from serviceminder_job_choices where proposal_id = 98001), 'the removed choice is gone, on no booking of the job';
  assert pg_temp.rows_md5() = current_setting('px.rows'), 'the office''s taps change no quote, appointment, job or booking';
end $$;
select pg_temp.crew('9801', false) is not null as started_a \gset
do $$ begin
  assert pg_temp.state('9801') = '98002:office:counted | 1200.00 | Closed Cell 2" LP Crawl space walls 210SQFT',
    'the crew''s Start brings back nothing the office removed: ' || pg_temp.state('9801');
end $$;
select pg_temp.book('9802', 'PX-801', 1, '30 Sample Lane');
select pg_temp.sync() is not null as back_a \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
do $$ begin
  assert pg_temp.job_of('9801') = pg_temp.job_of('9802'), 'the day is back on the job';
  assert pg_temp.state('9801') = '98002:office:counted | 1200.00 | Closed Cell 2" LP Crawl space walls 210SQFT',
    'nor does the day booked again: ' || pg_temp.state('9801');
  assert pg_temp.offers('9801') = 'also:98001', 'the attic is offered again, never counted: ' || pg_temp.offers('9801');
end $$;

-- ---------------------------------------------------------------------------
-- B. The same, the cancelled day booked again with no Start
-- ---------------------------------------------------------------------------
select pg_temp.use('9803', 98003) is not null as used_b \gset
select pg_temp.cancel('9804');
select pg_temp.sync() is not null as cancelled_b \gset
select pg_temp.remove('9803', 98003) is not null as removed_b \gset
do $$ begin
  assert pg_temp.state('9803') = '(none) | - asks | (none)' and pg_temp.offers('9803') = 'possible:98003,98004', 'removed: asked again: ' || pg_temp.state('9803');
end $$;
select pg_temp.use('9803', 98004) is not null as used_crawl_b \gset
select pg_temp.book('9804', 'PX-803', 6, '32 Sample Lane');
select pg_temp.sync() is not null as back_b \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
do $$ begin
  assert pg_temp.job_of('9803') = pg_temp.job_of('9804'), 'the day is back on the job';
  assert pg_temp.state('9803') = '98004:office:counted | 1200.00 | Closed Cell 2" LP Crawl space walls 210SQFT',
    'the day booked again brings back nothing the office removed: ' || pg_temp.state('9803');
  assert pg_temp.counted_once(), 'no proposal counted twice';
end $$;

-- ---------------------------------------------------------------------------
-- C. Two installs made one job; started yesterday; today's crawl space cancelled
-- ---------------------------------------------------------------------------
do $$ begin
  assert pg_temp.job_of('9811') = pg_temp.job_of('9812'), 'one job';
  assert pg_temp.state('9811') = '98011:root:counted,98012:root:counted | 3900.00 | Fiberglass Attic 1050SQFT | Closed Cell 2" LP Crawl space walls 210SQFT', 'both';
end $$;
select pg_temp.crew('9811', false) is not null as started_c \gset
select pg_temp.started_on_day_of('9811');
select pg_temp.cancel('9812');
select pg_temp.sync() is not null as cancelled_c \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
do $$ begin
  assert (select status from jobs where id = pg_temp.job_of('9811')) = 'in_progress', 'the attic job goes on';
  assert pg_temp.state('9811') = '98011:root:counted | 2700.00 | Fiberglass Attic 1050SQFT',
    'only the attic counts and is on the crew''s scope: ' || pg_temp.state('9811');
end $$;
select pg_temp.complete('9811');
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
do $$ begin
  assert pg_temp.state('9811') = '98011:root:counted | 2700.00 | Fiberglass Attic 1050SQFT', 'Complete brings back nothing: ' || pg_temp.state('9811');
end $$;
-- The crawl space booked again by hand next week: asked about, and its proposal can be used there.
select pg_temp.book('9813', 'PX-811', 7, '40 Sample Lane', 'A', 'Crawl Space');
select pg_temp.sync() is not null as rebooked_c \gset
select pg_temp.roots('{"9813": 0}') is not null as r_c \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
do $$ begin
  assert pg_temp.job_of('9813') <> pg_temp.job_of('9811'), 'a job of its own';
  assert pg_temp.state('9813') = '(none) | - asks | (none)' and pg_temp.offers('9813') = 'possible:98012',
    'the crawl space job asks, offering its proposal: ' || pg_temp.state('9813') || ' / ' || pg_temp.offers('9813');
end $$;
select pg_temp.use('9813', 98012) is not null as used_c \gset
do $$ begin
  assert pg_temp.state('9813') = '98012:office:counted | 1200.00 | Closed Cell 2" LP Crawl space walls 210SQFT', 'used: ' || pg_temp.state('9813');
  assert pg_temp.state('9811') = '98011:root:counted | 2700.00 | Fiberglass Attic 1050SQFT', 'the attic job keeps its own: ' || pg_temp.state('9811');
  assert pg_temp.counted_once(), 'no proposal counted twice';
  assert pg_temp.rows_md5() = current_setting('px.rows'), 'no quote, appointment, job or booking changed by the proposals';
end $$;

-- ---------------------------------------------------------------------------
-- D. The same, the crawl space booked again from its proposal (Crew B, next week)
-- ---------------------------------------------------------------------------
select pg_temp.crew('9821', false) is not null as started_d \gset
select pg_temp.started_on_day_of('9821');
select pg_temp.cancel('9822');
select pg_temp.book('9824', 'PX-821', 7, '42 Sample Lane', 'B', 'Crawl Space');
select pg_temp.sync() is not null as rebooked_d \gset
select pg_temp.roots('{"9821": 98021, "9822": 98022, "9824": 98022}') is not null as r_d \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
do $$ begin
  assert pg_temp.job_of('9824') <> pg_temp.job_of('9821'), 'a job of its own';
  assert pg_temp.state('9821') = '98021:root:counted | 2700.00 | Fiberglass Attic 1050SQFT', 'the attic job: the attic only: ' || pg_temp.state('9821');
  assert pg_temp.listed('9824') = '98022:root:counted' and pg_temp.jobs_row('9824') = '1200.00'
     and pg_temp.scope('9824', 'B') = 'Closed Cell 2" LP Crawl space walls 210SQFT',
    'the crawl space counts on its new job, on Crew B''s scope: ' || pg_temp.listed('9824') || ' / ' || pg_temp.jobs_row('9824');
  assert pg_temp.counted_once(), 'no proposal counted twice';
end $$;

-- ---------------------------------------------------------------------------
-- E. Yesterday's attic cancelled before the crew tapped Start on today's crawl space
-- ---------------------------------------------------------------------------
select pg_temp.cancel('9831');
select pg_temp.sync() is not null as cancelled_e \gset
select pg_temp.crew('9832', false) is not null as started_e \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
do $$ begin
  assert pg_temp.state('9832') = '98032:root:counted | 1200.00 | Closed Cell 2" LP Crawl space walls 210SQFT',
    'a day cancelled before the Start is no day of the work: ' || pg_temp.state('9832');
  assert pg_temp.offers('9832') = 'also:98031', 'the attic is offered, never counted: ' || pg_temp.offers('9832');
end $$;

-- ---------------------------------------------------------------------------
-- F. The crew started the day; ServiceMinder then cancels it: the work was begun, the job keeps its proposal
-- ---------------------------------------------------------------------------
select pg_temp.crew('9841', false) is not null as started_f \gset
select pg_temp.started_on_day_of('9841');
select pg_temp.cancel('9841');
select pg_temp.sync() is not null as cancelled_f \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
do $$ begin
  assert pg_temp.state('9841') = '98041:root:counted | 2700.00 | Fiberglass Attic 1050SQFT', 'the started day keeps its proposal: ' || pg_temp.state('9841');
  assert pg_temp.counted_once(), 'no proposal counted twice';
  assert pg_temp.rows_md5() = current_setting('px.rows'), 'no quote, appointment, job or booking changed by the proposals';
end $$;

set role service_role;
select appointment_sync_finish(current_setting('px.run')::uuid, '{"status": "ok", "via": "download", "complete": true, "counts": {}}') as done \gset
reset role;
delete from app_settings where key = 'schedule.source';
\echo '  ok'

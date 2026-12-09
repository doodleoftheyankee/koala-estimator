-- A job's proposals follow its bookings with no code of their own (20261207000001_serviceminder_proposals.sql:
-- a view over the bookings each live job holds now). Booked jobs make, merge, split and cancel jobs
-- (20261205000001_booked_jobs.sql); ServiceMinder's record of where each booking came from stays on the
-- booking. Driven through the real paths: the automatic update's appointments (appointments_apply_sync),
-- the office's Split (split_job_booking), a crew's Start and Complete (crew_set_job_status), the roots
-- and the proposals. Per job: what is listed, the Jobs list's price and prompt, the crew's scope; no
-- appointment, quote, job or booking row changes from the proposals (md5).
--   A. two installs made one job (ServiceMinder moves one next to the other), then Split again;
--   B. two crews on one job, each crew's scope its own booking's proposal (as each crew's card has its own
--      days and parts); Crew A taps Complete: Crew B's later day is a job of its own;
--   C. a second crew booked from the same proposal: listed on both, counted once, on both crews' scope;
--   D. ServiceMinder cancels the install: nothing on a cancelled job;
--   E. cancelled and booked again from the same proposal: the new install's;
--   F. cancelled and booked again by hand: the office is asked;
--   G. a booking moved to another house of the same customer: ServiceMinder's record stays;
--   H. a started job whose later day ServiceMinder cancels: the job keeps its proposal;
--   I. two jobs made one where one half's root is still being read: no total until it is read;
--   J. two crews on one job on the same day, each booked from its own proposal: each crew's scope its own;
--   K. two crews on one job booked by hand: the office's choice for the job is on both crews' scope.
-- Made-up customers, streets and 555 numbers. Every id here is new: bookings 95xx on a source of their
-- own (serviceminder.px95), customers PX-5xx, proposals 950xx.

\set office '00000000-0000-0000-0000-00000000e951'
\set crewa  '00000000-0000-0000-0000-00000000e952'
\set crewb  '00000000-0000-0000-0000-00000000e953'
insert into auth.users (id) values (:'office'), (:'crewa'), (:'crewb');
insert into profiles (id, role, full_name) values
  (:'office', 'office', 'Office PX95'), (:'crewa', 'crew', 'Crew Lead PX95-A'), (:'crewb', 'crew', 'Crew Lead PX95-B');
insert into crews (id, name, size, blended_hourly_cost) values
  ('e9500000-0000-0000-0000-00000000000a', 'Crew PX95-A', 2, 35), ('e9500000-0000-0000-0000-00000000000b', 'Crew PX95-B', 2, 35);
insert into crew_members (crew_id, profile_id, is_lead) values
  ('e9500000-0000-0000-0000-00000000000a', :'crewa', true), ('e9500000-0000-0000-0000-00000000000b', :'crewb', true);
insert into app_settings (key, value) values ('schedule.source', '"serviceminder"') on conflict (key) do update set value = excluded.value;
select set_config('px.source', 'serviceminder.px95', false), set_config('px.office', :'office', false),
       set_config('px.crewa', :'crewa', false), set_config('px.crewb', :'crewb', false),
       set_config('px.crew_a_id', 'e9500000-0000-0000-0000-00000000000a', false),
       set_config('px.crew_b_id', 'e9500000-0000-0000-0000-00000000000b', false) \gset
\ir proposal_links_helpers.psql

-- What the office reads of the job's scope (the whole job's), signed in.
create function pg_temp.office_scope(p_ext text) returns text language plpgsql as $$
declare v text;
begin
  perform pg_temp.as_user(current_setting('px.office'));
  set local role authenticated;
  select coalesce(string_agg(part || coalesce(' ' || description, ''), ' | ' order by sort, proposal_id, line_no), '(none)') into v
    from crew_serviceminder_scope_view where job_id = pg_temp.job_of(p_ext);
  reset role;
  return v;
end $$;

select pg_temp.book('9501', 'PX-501', 10, '10 Sample Court');          -- A: the attic
select pg_temp.book('9502', 'PX-501', 30, '10 Sample Court');          -- A: the crawl space
select pg_temp.book('9503', 'PX-503', 0, '12 Sample Court');           -- B: Crew A today
select pg_temp.book('9504', 'PX-503', 1, '12 Sample Court', 'B');      -- B: Crew B tomorrow
select pg_temp.book('9505', 'PX-505', 0, '14 Sample Court');           -- C: Crew A today
select pg_temp.book('9506', 'PX-505', 1, '14 Sample Court', 'B');      -- C: Crew B tomorrow, from the same proposal
select pg_temp.book('9507', 'PX-507', 20, '16 Sample Court');          -- D
select pg_temp.book('9508', 'PX-508', 21, '18 Sample Court');          -- E
select pg_temp.book('9510', 'PX-510', 22, '20 Sample Court');          -- F
select pg_temp.book('9512', 'PX-512', 23, '22 Sample Court');          -- G
select pg_temp.book('9513', 'PX-513', -1, '24 Sample Court');          -- H: yesterday ...
select pg_temp.book('9514', 'PX-513', 0, '24 Sample Court');           -- H: ... and today
select pg_temp.book('9515', 'PX-515', 25, '26 Sample Court');          -- I: the attic
select pg_temp.book('9516', 'PX-515', 45, '26 Sample Court');          -- I: the crawl space
select pg_temp.book('9517', 'PX-517', 2, '28 Sample Court');           -- J: Crew A ...
select pg_temp.book('9518', 'PX-517', 2, '28 Sample Court', 'B');      -- J: ... and Crew B, the same day
select pg_temp.book('9519', 'PX-519', 3, '30 Sample Court');           -- K: Crew A ...
select pg_temp.book('9520', 'PX-519', 3, '30 Sample Court', 'B');      -- K: ... and Crew B, booked by hand
select pg_temp.sync() is not null as booked \gset
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(95001, 'PX-501', current_date - 10, pg_temp.one('Fiberglass', 2700.00, 'Attic 1050SQFT')),
  pg_temp.pr(95002, 'PX-501', current_date - 4, pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT')),
  pg_temp.pr(95003, 'PX-503', current_date - 10, pg_temp.one('Fiberglass', 2700.00, 'Attic 1050SQFT')),
  pg_temp.pr(95004, 'PX-503', current_date - 9, pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT')),
  pg_temp.pr(95005, 'PX-505', current_date - 10, pg_temp.sample()),
  pg_temp.pr(95006, 'PX-507', current_date - 8, pg_temp.one('Fiberglass', 1900.00, 'Attic 800SQFT')),
  pg_temp.pr(95007, 'PX-508', current_date - 8, pg_temp.one('Fiberglass', 2200.00, 'Attic 900SQFT')),
  pg_temp.pr(95008, 'PX-510', current_date - 8, pg_temp.one('Fiberglass', 1500.00, 'Attic 600SQFT')),
  pg_temp.pr(95009, 'PX-512', current_date - 8, pg_temp.one('Fiberglass', 1300.00, 'Attic 500SQFT')),
  pg_temp.pr(95010, 'PX-513', current_date - 12, pg_temp.one('Fiberglass', 2700.00, 'Attic 1050SQFT')),
  pg_temp.pr(95011, 'PX-515', current_date - 12, pg_temp.one('Fiberglass', 2700.00, 'Attic 1050SQFT')),
  pg_temp.pr(95013, 'PX-517', current_date - 12, pg_temp.one('Fiberglass', 2700.00, 'Attic 1050SQFT')),
  pg_temp.pr(95014, 'PX-517', current_date - 11, pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT')),
  pg_temp.pr(95015, 'PX-519', current_date - 12, pg_temp.one('Fiberglass', 1900.00, 'Attic 800SQFT')))) as saved \gset
select pg_temp.roots('{"9501": 95001, "9502": 95002, "9503": 95003, "9504": 95004, "9505": 95005, "9506": 95005, "9507": 95006,
                       "9508": 95007, "9510": 95008, "9512": 95009, "9513": 95010, "9514": 95010, "9515": 95011, "9516": 95012,
                       "9517": 95013, "9518": 95014, "9519": 0, "9520": 0}') is not null as r1 \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset

-- ---------------------------------------------------------------------------
-- A. Two installs made one job, then Split again
-- ---------------------------------------------------------------------------
do $$ begin
  assert pg_temp.job_of('9501') <> pg_temp.job_of('9502'), 'two jobs';
  assert pg_temp.state('9501') = '95001:root:counted | 2700.00 | Fiberglass Attic 1050SQFT'
     and pg_temp.state('9502') = '95002:root:counted | 1200.00 | Closed Cell 2" LP Crawl space walls 210SQFT', 'each its own';
end $$;
select pg_temp.book('9502', 'PX-501', 11, '10 Sample Court');
select pg_temp.sync() is not null as merged_a \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
do $$ begin
  assert pg_temp.job_of('9501') = pg_temp.job_of('9502'), 'one job';
  assert pg_temp.state('9501') = '95001:root:counted,95002:root:counted | 3900.00 | Fiberglass Attic 1050SQFT | Closed Cell 2" LP Crawl space walls 210SQFT',
    'both proposals on the one job, the price both: ' || pg_temp.state('9501');
end $$;
select pg_temp.split('9502') is not null as split_a \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
do $$ begin
  assert pg_temp.job_of('9501') <> pg_temp.job_of('9502'), 'two jobs again';
  assert pg_temp.state('9501') = '95001:root:counted | 2700.00 | Fiberglass Attic 1050SQFT'
     and pg_temp.state('9502') = '95002:root:counted | 1200.00 | Closed Cell 2" LP Crawl space walls 210SQFT',
    'each back to its own: ' || pg_temp.state('9501') || ' / ' || pg_temp.state('9502');
end $$;

-- ---------------------------------------------------------------------------
-- B. Two crews on one job; Crew A taps Complete: Crew B's later day is a job of its own
-- ---------------------------------------------------------------------------
do $$ begin
  assert pg_temp.job_of('9503') = pg_temp.job_of('9504'), 'one job of two crews';
  assert pg_temp.listed('9503') = '95003:root:counted,95004:root:counted' and pg_temp.jobs_row('9503') = '3900.00', 'both proposals';
  -- Each crew has the house on its own day only (crew_booked_job_view), and the scope of its own booking only.
  assert pg_temp.scope('9503', 'A') = 'Fiberglass Attic 1050SQFT', 'Crew A''s scope is its own booking''s: ' || pg_temp.scope('9503', 'A');
  assert pg_temp.scope('9503', 'B') = 'Closed Cell 2" LP Crawl space walls 210SQFT', 'Crew B''s scope is its own booking''s: ' || pg_temp.scope('9503', 'B');
  assert pg_temp.office_scope('9503') = 'Fiberglass Attic 1050SQFT | Closed Cell 2" LP Crawl space walls 210SQFT', 'the office reads the whole job''s';
end $$;
select pg_temp.crew('9503', true) is not null as completed_b \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
do $$ begin
  assert pg_temp.job_of('9503') <> pg_temp.job_of('9504'), 'Crew B''s day is a job of its own';
  assert pg_temp.state('9503') = '95003:root:counted | 2700.00 | Fiberglass Attic 1050SQFT', 'the completed job keeps its own: ' || pg_temp.state('9503');
  assert pg_temp.listed('9504') = '95004:root:counted' and pg_temp.jobs_row('9504') = '1200.00'
     and pg_temp.scope('9504', 'B') = 'Closed Cell 2" LP Crawl space walls 210SQFT', 'Crew B''s job has its own: ' || pg_temp.listed('9504');
end $$;

-- ---------------------------------------------------------------------------
-- C. A second crew's day booked from the same proposal; Crew A taps Complete
-- ---------------------------------------------------------------------------
select pg_temp.crew('9505', true) is not null as completed_c \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
do $$ begin
  assert pg_temp.job_of('9505') <> pg_temp.job_of('9506'), 'two jobs';
  assert pg_temp.listed('9505') = '95005:root:counted' and pg_temp.listed('9506') = '95005:root:elsewhere',
    'listed on both, counted on the first day''s job: ' || pg_temp.listed('9506');
  assert pg_temp.jobs_row('9505') = '4510.00' and pg_temp.jobs_row('9506') = '-', 'the Jobs list counts 4,510.00 once';
  assert pg_temp.scope('9506', 'B') = pg_temp.scope('9505') and pg_temp.scope('9505') <> '(none)', 'both crews see the scope';
  assert pg_temp.counted_once(), 'no proposal counted twice';
end $$;

-- ---------------------------------------------------------------------------
-- D-F. Cancelled; cancelled and booked again from the same proposal; cancelled and booked again by hand
-- ---------------------------------------------------------------------------
select pg_temp.cancel('9507');
select pg_temp.cancel('9508');
select pg_temp.book('9509', 'PX-508', 35, '18 Sample Court');
select pg_temp.cancel('9510');
select pg_temp.book('9511', 'PX-510', 36, '20 Sample Court');
select pg_temp.sync() is not null as rebooked \gset
select pg_temp.roots('{"9509": 95007, "9511": 0}') is not null as r2 \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
do $$ begin
  assert (select status from jobs where id = pg_temp.job_of('9507')) = 'cancelled' and pg_temp.listed('9507') = '(none)'
     and pg_temp.jobs_row('9507') = '(no row)' and pg_temp.scope('9507') = '(none)', 'a cancelled job shows nothing, no crew scope';
  assert pg_temp.job_of('9509') <> pg_temp.job_of('9508') and pg_temp.state('9509') = '95007:root:counted | 2200.00 | Fiberglass Attic 900SQFT',
    'booked again from the same proposal: the new install''s: ' || pg_temp.state('9509');
  assert pg_temp.listed('9508') = '(none)', 'never on the cancelled one too';
  assert pg_temp.state('9511') = '(none) | - asks | (none)' and pg_temp.offers('9511') = 'possible:95008',
    'booked again by hand: the office is asked, the old proposal offered: ' || pg_temp.offers('9511');
end $$;

-- ---------------------------------------------------------------------------
-- G. A booking moved to the same customer's other house: ServiceMinder's record stays
-- ---------------------------------------------------------------------------
select pg_temp.book('9512', 'PX-512', 23, '23 Sample Court');
select pg_temp.sync() is not null as moved_g \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
do $$ begin
  assert pg_temp.state('9512') = '95009:root:counted | 1300.00 | Fiberglass Attic 500SQFT', 'the booking''s own proposal: ' || pg_temp.state('9512');
end $$;

-- ---------------------------------------------------------------------------
-- H. The crew started yesterday; ServiceMinder cancels today's day: the started job keeps it
-- ---------------------------------------------------------------------------
do $$ begin assert pg_temp.job_of('9513') = pg_temp.job_of('9514'), 'one job'; end $$;
select pg_temp.crew('9513', false) is not null as started_h \gset
select pg_temp.cancel('9514');
select pg_temp.sync() is not null as cancelled_h \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
do $$ begin
  assert pg_temp.state('9513') = '95010:root:counted | 2700.00 | Fiberglass Attic 1050SQFT', 'the started job keeps its proposal: ' || pg_temp.state('9513');
end $$;

-- ---------------------------------------------------------------------------
-- I. Two jobs made one while one half's root is still being read: no total (never a smaller one) until it is
-- ---------------------------------------------------------------------------
select pg_temp.book('9516', 'PX-515', 26, '26 Sample Court');
select pg_temp.sync() is not null as merged_i \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
do $$ begin
  assert pg_temp.job_of('9515') = pg_temp.job_of('9516'), 'one job';
  assert pg_temp.state('9515') = '95011:root:counted,95012:root:reading | being read | Fiberglass Attic 1050SQFT',
    'the price is being read, not 2,700.00: ' || pg_temp.state('9515');
end $$;
select pg_temp.apply(jsonb_build_array(pg_temp.pr(95012, 'PX-515', current_date - 400, pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT')))) is not null as read_i \gset
do $$ begin
  assert pg_temp.state('9515') = '95011:root:counted,95012:root:counted | 3900.00 | Fiberglass Attic 1050SQFT | Closed Cell 2" LP Crawl space walls 210SQFT',
    'read: both: ' || pg_temp.state('9515');
end $$;

-- ---------------------------------------------------------------------------
-- J. Two crews on the same day, each booked from its own proposal
-- ---------------------------------------------------------------------------
do $$ begin
  assert pg_temp.job_of('9517') = pg_temp.job_of('9518'), 'J: one job';
  assert pg_temp.listed('9517') = '95013:root:counted,95014:root:counted' and pg_temp.jobs_row('9517') = '3900.00', 'J: both on the job, both counted';
  assert pg_temp.scope('9517', 'A') = 'Fiberglass Attic 1050SQFT' and pg_temp.scope('9518', 'B') = 'Closed Cell 2" LP Crawl space walls 210SQFT',
    'J: each crew its own: ' || pg_temp.scope('9517', 'A') || ' / ' || pg_temp.scope('9518', 'B');
end $$;

-- ---------------------------------------------------------------------------
-- K. Two crews on one job booked by hand: the office's choice is the whole job's
-- ---------------------------------------------------------------------------
do $$ begin
  assert pg_temp.job_of('9519') = pg_temp.job_of('9520'), 'K: one job';
  assert pg_temp.scope('9519', 'A') = '(none)' and pg_temp.scope('9520', 'B') = '(none)' and pg_temp.offers('9519') = 'possible:95015', 'K: the office is asked';
end $$;
select pg_temp.use('9519', 95015) is not null as used_k \gset
do $$ begin
  assert pg_temp.scope('9519', 'A') = 'Fiberglass Attic 800SQFT' and pg_temp.scope('9520', 'B') = 'Fiberglass Attic 800SQFT',
    'K: the office chose it for the job: on both crews'' scope: ' || pg_temp.scope('9519', 'A') || ' / ' || pg_temp.scope('9520', 'B');
  assert pg_temp.counted_once(), 'no proposal counted twice';
  assert pg_temp.rows_md5() = current_setting('px.rows'), 'no quote, appointment, job or booking changed by the proposals';
end $$;

set role service_role;
select appointment_sync_finish(current_setting('px.run')::uuid, '{"status": "ok", "via": "download", "complete": true, "counts": {}}') as done \gset
reset role;
delete from app_settings where key = 'schedule.source';
\echo '  ok'

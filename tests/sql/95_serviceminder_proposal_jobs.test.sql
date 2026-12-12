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
--   K. two crews on one job booked by hand: the office's choice for the job is on both crews' scope;
--   L. two crews today, Crew A taps Start, ServiceMinder then cancels Crew B's day (still the job's: begun)
--      and books it again next week: Crew A's scope stays its own;
--   M. the same with Crew A's day cancelled after its Start: Crew B's scope tomorrow stays its own;
--   N. the office's choice on a job booked by hand, then a second crew's day added by hand: on both crews'
--      scope, no second tap;
--   O. one crew's day booked from the proposal, the other's by hand: the day by hand reads the job's scope;
--   P. two crews on one day, each booked from its own proposal; ServiceMinder adds Crew A a second day by
--      hand: Crew A's scope stays its own (its own day names its proposal), never Crew B's;
--   Q. the same with a cleanup day booked by hand with no crew: each crew's scope stays its own.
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

-- "Today" is the business's day in New York, not the database's UTC date: from 7 PM to midnight in New
-- York (the evening, UTC's next day) the UTC date is New York's tomorrow, a day not begun yet. The days a
-- crew starts on (B, C, H, L, M) are booked from New York's today (ny0: 0, or -1 in a New York evening),
-- so the suite reads the same whenever it runs.
select (now() at time zone 'America/New_York')::date - current_date as ny0 \gset

select pg_temp.book('9501', 'PX-501', 10, '10 Sample Court');          -- A: the attic
select pg_temp.book('9502', 'PX-501', 30, '10 Sample Court');          -- A: the crawl space
select pg_temp.book('9503', 'PX-503', :ny0 + 0, '12 Sample Court');           -- B: Crew A today
select pg_temp.book('9504', 'PX-503', :ny0 + 1, '12 Sample Court', 'B');      -- B: Crew B tomorrow
select pg_temp.book('9505', 'PX-505', :ny0 + 0, '14 Sample Court');           -- C: Crew A today
select pg_temp.book('9506', 'PX-505', :ny0 + 1, '14 Sample Court', 'B');      -- C: Crew B tomorrow, from the same proposal
select pg_temp.book('9507', 'PX-507', 20, '16 Sample Court');          -- D
select pg_temp.book('9508', 'PX-508', 21, '18 Sample Court');          -- E
select pg_temp.book('9510', 'PX-510', 22, '20 Sample Court');          -- F
select pg_temp.book('9512', 'PX-512', 23, '22 Sample Court');          -- G
select pg_temp.book('9513', 'PX-513', :ny0 - 1, '24 Sample Court');          -- H: yesterday ...
select pg_temp.book('9514', 'PX-513', :ny0 + 0, '24 Sample Court');           -- H: ... and today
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

-- ---------------------------------------------------------------------------
-- L. Two crews on one job today, each booked from its own proposal; Crew A taps Start; ServiceMinder then
--    cancels Crew B's day (the crawl space postponed) and books it again next week from its proposal. The
--    cancelled day is still the job's (its day was begun), so the job is still one of two crews: Crew A's
--    scope stays its own, never the cancelled day's.
-- ---------------------------------------------------------------------------
select pg_temp.book('9521', 'PX-521', :ny0 + 0, '32 Sample Court', 'A');      -- L: the attic, from 95016
select pg_temp.book('9522', 'PX-521', :ny0 + 0, '32 Sample Court', 'B');      -- L: the crawl space, from 95017
select pg_temp.sync() is not null as booked_l \gset
select pg_temp.roots('{"9521": 95016, "9522": 95017}') is not null as roots_l \gset
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(95016, 'PX-521', current_date - 10, pg_temp.one('Fiberglass', 2700.00, 'Attic 1050SQFT')),
  pg_temp.pr(95017, 'PX-521', current_date - 9, pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT')))) is not null as saved_l \gset
do $$ begin
  assert pg_temp.job_of('9521') = pg_temp.job_of('9522'), 'L: one job';
  assert pg_temp.scope('9521', 'A') = 'Fiberglass Attic 1050SQFT' and pg_temp.scope('9522', 'B') = 'Closed Cell 2" LP Crawl space walls 210SQFT',
    'L: each crew its own: ' || pg_temp.scope('9521', 'A') || ' / ' || pg_temp.scope('9522', 'B');
end $$;
select pg_temp.crew('9521', false) is not null as started_l \gset
select pg_temp.cancel('9522');
select pg_temp.sync() is not null as cancelled_l \gset
do $$ begin
  assert pg_temp.job_of('9521') = pg_temp.job_of('9522') and (select status from jobs where id = pg_temp.job_of('9521')) = 'in_progress', 'L: the started job';
  assert pg_temp.listed('9521') = '95016:root:counted,95017:root:counted', 'L: the day begun is still the job''s: ' || pg_temp.listed('9521');
  assert pg_temp.scope('9521', 'A') = 'Fiberglass Attic 1050SQFT', 'L: Crew A''s scope is still its own, never the cancelled crawl space: ' || pg_temp.scope('9521', 'A');
end $$;
select pg_temp.book('9523', 'PX-521', :ny0 + 7, '32 Sample Court', 'B');      -- L: the crawl space booked again next week
select pg_temp.sync() is not null as rebooked_l \gset
select pg_temp.roots('{"9523": 95017}') is not null as roots_l2 \gset
do $$ begin
  assert pg_temp.job_of('9523') <> pg_temp.job_of('9521'), 'L: next week''s day is a job of its own';
  assert pg_temp.scope('9521', 'A') = 'Fiberglass Attic 1050SQFT', 'L: Crew A''s scope today is still its own: ' || pg_temp.scope('9521', 'A');
  assert pg_temp.scope('9523', 'B') = 'Closed Cell 2" LP Crawl space walls 210SQFT', 'L: Crew B''s scope next week: ' || pg_temp.scope('9523', 'B');
  assert pg_temp.counted_once(), 'L: no proposal counted twice';
end $$;

-- ---------------------------------------------------------------------------
-- M. Two crews on one job: Crew A the attic today, Crew B the crawl space tomorrow; Crew A taps Start, then
--    ServiceMinder cancels Crew A's day. It is still the job's (begun), so Crew B's scope tomorrow is its own,
--    and Crew A's stays its own.
-- ---------------------------------------------------------------------------
select pg_temp.book('9524', 'PX-524', :ny0 + 0, '34 Sample Court', 'A');      -- M: the attic today, from 95018
select pg_temp.book('9525', 'PX-524', :ny0 + 1, '34 Sample Court', 'B');      -- M: the crawl space tomorrow, from 95019
select pg_temp.sync() is not null as booked_m \gset
select pg_temp.roots('{"9524": 95018, "9525": 95019}') is not null as roots_m \gset
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(95018, 'PX-524', current_date - 10, pg_temp.one('Fiberglass', 2700.00, 'Attic 1050SQFT')),
  pg_temp.pr(95019, 'PX-524', current_date - 9, pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT')))) is not null as saved_m \gset
select pg_temp.crew('9524', false) is not null as started_m \gset
select pg_temp.cancel('9524');
select pg_temp.sync() is not null as cancelled_m \gset
do $$ begin
  assert pg_temp.job_of('9524') = pg_temp.job_of('9525'), 'M: one job';
  assert pg_temp.listed('9525') = '95018:root:counted,95019:root:counted', 'M: the day begun is still the job''s: ' || pg_temp.listed('9525');
  assert pg_temp.scope('9525', 'B') = 'Closed Cell 2" LP Crawl space walls 210SQFT', 'M: Crew B''s scope is its own, never the cancelled attic: ' || pg_temp.scope('9525', 'B');
  assert pg_temp.scope('9524', 'A') = 'Fiberglass Attic 1050SQFT', 'M: Crew A''s scope is its own: ' || pg_temp.scope('9524', 'A');
end $$;

-- ---------------------------------------------------------------------------
-- N. An install booked by hand for Crew A; the office uses the customer's proposal for the job; ServiceMinder
--    then adds Crew B's day by hand to the same install. The office's choice is the whole job's: on both
--    crews' scope, with no second tap.
-- ---------------------------------------------------------------------------
select pg_temp.book('9526', 'PX-526', 3, '36 Sample Court', 'A');
select pg_temp.sync() is not null as booked_n \gset
select pg_temp.roots('{"9526": 0}') is not null as roots_n \gset
select pg_temp.apply(jsonb_build_array(pg_temp.pr(95020, 'PX-526', current_date - 10, pg_temp.sample()))) is not null as saved_n \gset
select pg_temp.use('9526', 95020) is not null as used_n \gset
select pg_temp.book('9527', 'PX-526', 4, '36 Sample Court', 'B');
select pg_temp.sync() is not null as booked_n2 \gset
select pg_temp.roots('{"9526": 0, "9527": 0}') is not null as roots_n2 \gset
do $$ begin
  assert pg_temp.job_of('9526') = pg_temp.job_of('9527'), 'N: one job';
  assert pg_temp.listed('9526') = '95020:office:counted' and pg_temp.jobs_row('9526') = '4510.00', 'N: the office''s choice, counted: ' || pg_temp.listed('9526');
  assert pg_temp.scope('9526', 'A') = pg_temp.office_scope('9526') and pg_temp.office_scope('9526') <> '(none)', 'N: Crew A reads it';
  assert pg_temp.scope('9527', 'B') = pg_temp.office_scope('9526'), 'N: Crew B reads it too, with no second tap: ' || pg_temp.scope('9527', 'B');
  assert (pg_temp.use('9527', 95020)->>'already')::boolean, 'N: a second tap changes nothing';
end $$;

-- ---------------------------------------------------------------------------
-- O. Crew A's day booked from the proposal in ServiceMinder, Crew B's day added by hand (none named): Crew B's
--    booking brings no proposal of its own, so Crew B reads the job's (never no scope at all). The same with
--    the crews the other way round.
-- ---------------------------------------------------------------------------
select pg_temp.book('9528', 'PX-528', 3, '38 Sample Court', 'A');
select pg_temp.book('9529', 'PX-528', 4, '38 Sample Court', 'B');
select pg_temp.book('9530', 'PX-530', 3, '40 Sample Court', 'A');
select pg_temp.book('9531', 'PX-530', 4, '40 Sample Court', 'B');
select pg_temp.sync() is not null as booked_o \gset
select pg_temp.roots('{"9528": 95021, "9529": 0, "9530": 0, "9531": 95022}') is not null as roots_o \gset
select pg_temp.apply(jsonb_build_array(pg_temp.pr(95021, 'PX-528', current_date - 10, pg_temp.sample()),
                                       pg_temp.pr(95022, 'PX-530', current_date - 10, pg_temp.sample()))) is not null as saved_o \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
do $$ begin
  assert pg_temp.job_of('9528') = pg_temp.job_of('9529') and pg_temp.job_of('9530') = pg_temp.job_of('9531'), 'O: one job each';
  assert pg_temp.state('9528') = '95021:root:counted | 4510.00 | ' || pg_temp.office_scope('9528'), 'O: the proposal, counted: ' || pg_temp.state('9528');
  assert pg_temp.scope('9529', 'B') = pg_temp.office_scope('9528') and pg_temp.office_scope('9528') <> '(none)',
    'O: Crew B''s day by hand reads the job''s scope: ' || pg_temp.scope('9529', 'B');
  assert pg_temp.scope('9530', 'A') = pg_temp.office_scope('9530') and pg_temp.scope('9531', 'B') = pg_temp.office_scope('9530'),
    'O: the other way round: ' || pg_temp.scope('9530', 'A');
  assert pg_temp.offers('9528') = '(none)' and pg_temp.offers('9530') = '(none)', 'O: nothing to ask';
  assert pg_temp.counted_once(), 'no proposal counted twice';
  assert pg_temp.rows_md5() = current_setting('px.rows'), 'no quote, appointment, job or booking changed by the proposals';
end $$;

-- ---------------------------------------------------------------------------
-- P, Q. Two crews on one day, each booked from its own proposal; then a day booked by hand: for Crew A (P), or
--    with no crew yet (Q). A crew whose own day names its proposal reads that one only: a day by hand adds
--    nothing of the other crew's. A day with no crew is no crew's own: it brings what it names (none here).
-- ---------------------------------------------------------------------------
select pg_temp.book('9532', 'PX-532', 5, '42 Sample Court', 'A');      -- P: the attic, from 95023
select pg_temp.book('9533', 'PX-532', 5, '42 Sample Court', 'B');      -- P: the crawl space, from 95024
select pg_temp.book('9535', 'PX-535', 5, '44 Sample Court', 'A');      -- Q: the attic, from 95025
select pg_temp.book('9536', 'PX-535', 5, '44 Sample Court', 'B');      -- Q: the crawl space, from 95026
select pg_temp.sync() is not null as booked_p \gset
select pg_temp.roots('{"9532": 95023, "9533": 95024, "9535": 95025, "9536": 95026}') is not null as roots_p \gset
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(95023, 'PX-532', current_date - 10, pg_temp.one('Fiberglass', 2700.00, 'Attic R-49 1050SQFT')),
  pg_temp.pr(95024, 'PX-532', current_date - 9, pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT')),
  pg_temp.pr(95025, 'PX-535', current_date - 10, pg_temp.one('Fiberglass', 2700.00, 'Attic R-49 1050SQFT')),
  pg_temp.pr(95026, 'PX-535', current_date - 9, pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT')))) is not null as saved_p \gset
do $$ begin
  assert pg_temp.job_of('9532') = pg_temp.job_of('9533') and pg_temp.job_of('9535') = pg_temp.job_of('9536'), 'P, Q: one job each';
  assert pg_temp.scope('9532', 'A') = 'Fiberglass Attic R-49 1050SQFT' and pg_temp.scope('9533', 'B') = 'Closed Cell 2" LP Crawl space walls 210SQFT',
    'P: each crew its own: ' || pg_temp.scope('9532', 'A') || ' / ' || pg_temp.scope('9533', 'B');
end $$;
select pg_temp.book('9534', 'PX-532', 6, '42 Sample Court', 'A');      -- P: the attic runs over: a second day for Crew A, by hand
select pg_temp.book('9537', 'PX-535', 6, '44 Sample Court', 'none');   -- Q: a cleanup day by hand, no crew yet
select pg_temp.sync() is not null as booked_p2 \gset
select pg_temp.roots('{"9534": 0, "9537": 0}') is not null as roots_p2 \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
do $$ begin
  assert pg_temp.job_of('9534') = pg_temp.job_of('9532') and pg_temp.job_of('9537') = pg_temp.job_of('9535'), 'P, Q: the day by hand is on the same job';
  assert pg_temp.listed('9532') = '95023:root:counted,95024:root:counted' and pg_temp.jobs_row('9532') = '3900.00', 'P: the job''s proposals, as before';
  assert pg_temp.scope('9532', 'A') = 'Fiberglass Attic R-49 1050SQFT',
    'P: Crew A''s second day by hand brings nothing of Crew B''s: ' || pg_temp.scope('9532', 'A');
  assert pg_temp.scope('9533', 'B') = 'Closed Cell 2" LP Crawl space walls 210SQFT', 'P: Crew B''s stays its own: ' || pg_temp.scope('9533', 'B');
  assert pg_temp.office_scope('9532') = 'Fiberglass Attic R-49 1050SQFT | Closed Cell 2" LP Crawl space walls 210SQFT', 'P: the office reads the whole job''s';
  assert pg_temp.scope('9535', 'A') = 'Fiberglass Attic R-49 1050SQFT',
    'Q: a day with no crew brings nothing of Crew B''s to Crew A: ' || pg_temp.scope('9535', 'A');
  assert pg_temp.scope('9536', 'B') = 'Closed Cell 2" LP Crawl space walls 210SQFT',
    'Q: nor of Crew A''s to Crew B: ' || pg_temp.scope('9536', 'B');
  assert pg_temp.counted_once(), 'no proposal counted twice';
  assert pg_temp.rows_md5() = current_setting('px.rows'), 'no quote, appointment, job or booking changed by the proposals';
end $$;

set role service_role;
select appointment_sync_finish(current_setting('px.run')::uuid, '{"status": "ok", "via": "download", "complete": true, "counts": {}}') as done \gset
reset role;
delete from app_settings where key = 'schedule.source';
\echo '  ok'

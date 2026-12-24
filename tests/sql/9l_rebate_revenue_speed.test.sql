-- Rebate revenue, with a few thousand proposals in the database (the fourth review): every read the
-- Jobs list, a job's page and Admin > Rebate programs make stays quick, on Postgres's own settings.
-- What went wrong: the reads were views that read every proposal line Koala held, whatever job was
-- asked for, and Postgres, once its cost estimate for such a query passed a threshold (between 3,000
-- and 4,000 proposals), compiled the whole plan before running it ("jit"). The compile took 13 to 17
-- seconds for a query that runs in under one: past the 8 seconds the API allows a signed-in user, so
-- Jobs lost its rebate amounts, a job's page said "could not read" and the owner's list did not load.
-- Now they are functions (20261223000001_rebate_revenue.sql) that read only the proposals asked for
-- and the ones they are read with, and carry "jit = off".
-- This test: 300 booked jobs sold from the owner's sample (12 lines), half of them with a change order
-- that takes the air sealing off and its rebate back, among more than 5,000 proposals in all. As the
-- owner, with jit on as Postgres ships it, each read must answer in under 2 seconds, with the right
-- sums; a statement the API would cancel (8 seconds) is far off. (Each read takes a few tenths of a
-- second at most; with the views, each took 13 to 17 seconds.)
-- The jobs' proposals go through the real paths, as tests 93 to 9k drive them. The 4,700 proposals of
-- other customers, on no job, are copies of one saved that way, written straight to the two tables
-- (saving each through the sync would add a minute to this file for rows no job reads).
-- Then 2,000 change orders more, each with lines under "Sales" (a bonus rebate taken back, work that
-- mentions a rebate, a coupon): the list is as quick. A change order's lines are read with what is under
-- "Sales" on its own proposals, never compared with every other's (which took 10 seconds).
-- Made-up customers and streets. Every id here is new: bookings SP0001 to SP0300 on a source of their
-- own (serviceminder.pk9l), customers SP-n, proposals 900001 to 905000, change orders 990001 to
-- 990150 and 995001 to 997000. This file runs last: nothing after it pays for its rows.

\set office '00000000-0000-0000-0000-0000000f1601'
\set owner  '00000000-0000-0000-0000-0000000f1602'
\set crewa  '00000000-0000-0000-0000-0000000f1603'
\set crewb  '00000000-0000-0000-0000-0000000f1604'
insert into auth.users (id) values (:'office'), (:'owner'), (:'crewa'), (:'crewb');
insert into profiles (id, role, full_name) values
  (:'office', 'office', 'Office PK9L'), (:'owner', 'owner', 'Owner PK9L'), (:'crewa', 'crew', 'Crew Lead PK9L-A'), (:'crewb', 'crew', 'Crew Lead PK9L-B');
insert into crews (id, name, size, blended_hourly_cost) values
  ('f1600000-0000-0000-0000-00000000000a', 'Crew PK9L-A', 2, 35), ('f1600000-0000-0000-0000-00000000000b', 'Crew PK9L-B', 2, 35);
insert into crew_members (crew_id, profile_id, is_lead) values
  ('f1600000-0000-0000-0000-00000000000a', :'crewa', true), ('f1600000-0000-0000-0000-00000000000b', :'crewb', true);
insert into app_settings (key, value) values ('schedule.source', '"serviceminder"') on conflict (key) do update set value = excluded.value;
select set_config('px.source', 'serviceminder.pk9l', false), set_config('px.office', :'office', false), set_config('px.owner', :'owner', false),
       set_config('px.crewa', :'crewa', false), set_config('px.crewb', :'crewb', false),
       set_config('px.crew_a_id', 'f1600000-0000-0000-0000-00000000000a', false),
       set_config('px.crew_b_id', 'f1600000-0000-0000-0000-00000000000b', false) \gset
\ir proposal_links_helpers.psql

-- 300 installs, each sold from the sample; the first 150 with a change order that takes the air
-- sealing off and its rebate back (the customer pays 3,560.00, the program 2,600.00); the other 150
-- as sold (4,510.00 and 3,500.00).
select count(pg_temp.book('SP' || lpad(i::text, 4, '0'), 'SP-' || i, 1 + (i % 200), i || ' Sample Court')) as booked from generate_series(1, 300) i \gset
select pg_temp.sync() is not null as synced \gset
select pg_temp.apply((select jsonb_agg(pg_temp.pr(900000 + i, 'SP-' || i, current_date - 10, pg_temp.sample())) from generate_series(1, 300) i)) is not null as sold \gset
select pg_temp.apply((select jsonb_agg(pg_temp.pr(990000 + i, 'SP-' || i, current_date - 1,
         jsonb_build_array(pg_temp.ln(0, 'Home Air Sealing', -1850.00, 'Customer removed the air sealing'), pg_temp.ln(1, 'Air Seal Rebate', 900.00, 'Rebate reversed')),
         jsonb_build_object('change_order_for', 900000 + i))) from generate_series(1, 150) i)) is not null as changed \gset
select pg_temp.roots((select jsonb_object_agg('SP' || lpad(i::text, 4, '0'), 900000 + i) from generate_series(1, 300) i)) is not null as rooted \gset
-- The other customers' proposals: one open proposal saved as the sync saves it, and 4,699 copies of
-- its row and of its 12 lines.
select pg_temp.apply(jsonb_build_array(pg_temp.pr(900301, 'SP-301', null, pg_temp.sample()))) is not null as one_more \gset
insert into serviceminder_proposals
select (jsonb_populate_record(p, jsonb_build_object('id', 900000 + i, 'contact_id', 'SP-' || i, 'title', 'Proposal ' || (900000 + i)))).*
  from serviceminder_proposals p, generate_series(302, 5000) i
 where p.id = 900301;
insert into serviceminder_proposal_lines
select (jsonb_populate_record(l, jsonb_build_object('proposal_id', 900000 + i))).*
  from serviceminder_proposal_lines l, generate_series(302, 5000) i
 where l.proposal_id = 900301;
analyze;

-- Postgres as it ships: jit on, its thresholds at their defaults (whatever this server is set to).
set jit = on;
set jit_above_cost = 100000;
set jit_inline_above_cost = 500000;
set jit_optimize_above_cost = 500000;

-- One read as the app makes it: its answer (one text value) and how long it took. A read that comes
-- out slow is made once more and the faster of the two counts, so a pause of the machine is not taken
-- for a slow read (a plan Postgres compiles first is slow every time).
create function pg_temp.timed(p_sql text, out answer text, out took interval) language plpgsql as $$
declare t0 timestamptz; again interval;
begin
  t0 := clock_timestamp();
  execute p_sql into answer;
  took := clock_timestamp() - t0;
  if took >= interval '2 seconds' then
    t0 := clock_timestamp();
    execute p_sql into answer;
    again := clock_timestamp() - t0;
    took := least(took, again);
  end if;
end $$;

do $$
declare
  owner text := current_setting('px.owner'); crew text := current_setting('px.crewa');
  jobs uuid[]; counted bigint[]; r record; slowest interval := '0'; what text := ''; n bigint;
  sums constant text := 'select count(*) || '' | '' || sum(r.sold_total) || '' | '' || sum(r.program_rebates) || '' | '' || sum(r.revenue) from serviceminder_job_revenue(%L::uuid[]) r';
begin
  assert (select count(*) from serviceminder_proposals where id between 900001 and 990150) = 5150, 'the proposals are saved';
  assert (select count(*) from serviceminder_proposal_lines where proposal_id between 900001 and 990150) = 5000 * 12 + 150 * 2, 'and their lines';
  select array_agg(b.job_id order by a.external_id) into jobs
    from job_bookings b join appointments a on a.id = b.appointment_id where a.source = current_setting('px.source');
  assert cardinality(jobs) = 300, 'the installs are jobs: ' || cardinality(jobs);

  perform pg_temp.as_user(owner);
  set local role authenticated;

  -- The Jobs list: the revenue of the jobs listed, 200 at a time (lib/proposals/data.ts loadJobsSold).
  -- The first 150 jobs have the change order (3,560.00 and 2,600.00 each), the others not (4,510.00 and 3,500.00).
  r := pg_temp.timed(format(sums, jobs[1:200]));
  if r.took > slowest then slowest := r.took; what := 'the revenue of 200 jobs'; end if;
  assert r.answer = '200 | 759500.00 | 565000.00 | 1324500.00', 'the first 200 jobs: ' || r.answer;
  r := pg_temp.timed(format(sums, jobs[201:300]));
  if r.took > slowest then slowest := r.took; what := 'the revenue of 100 jobs'; end if;
  assert r.answer = '100 | 451000.00 | 350000.00 | 801000.00', 'the other 100 jobs: ' || r.answer;
  -- Together: 1,210,500.00 from the customers, 915,000.00 from the program, revenue 2,125,500.00.

  -- A job's page: its revenue row, and the lines of the proposals counted on it (loadJobSold).
  r := pg_temp.timed(format('select r.sold_total || '' | '' || r.program_rebates || '' | '' || r.sales_tax || '' | '' || r.revenue from serviceminder_job_revenue(%L::uuid[]) r', jobs[1:1]));
  if r.took > slowest then slowest := r.took; what := 'the revenue of one job'; end if;
  assert r.answer = '3560.00 | 2600.00 | 0.00 | 6160.00', 'a job with its change order: ' || r.answer;
  select array_agg(l.proposal_id order by l.proposal_id) into counted from serviceminder_job_listed l where l.job_id = jobs[1] and l.in_total;
  assert cardinality(counted) = 2, 'the proposal and its change order count on the job';
  r := pg_temp.timed(format('select string_agg(l.proposal_id || '':'' || l.line_no || '':'' || l.reads_as || '':'' || l.amount, '','' order by l.proposal_id, l.line_no)
                               from serviceminder_rebate_lines(%L::bigint[]) l where l.reads_as in (''program'', ''reversal'')', counted));
  if r.took > slowest then slowest := r.took; what := 'the rebate lines of one job'; end if;
  assert r.answer = '900001:7:program:900.00,900001:8:program:1100.00,900001:9:program:200.00,900001:10:program:600.00,900001:11:program:700.00,990001:1:reversal:-900.00',
    'its lines the program pays, and the one taken back: ' || r.answer;

  -- Admin > Rebate programs: the owner's list (read by the page, and again by Save).
  r := pg_temp.timed('select p.proposals::text from serviceminder_rebate_parts() p where p.part_key = ''air seal rebate''');
  if r.took > slowest then slowest := r.took; what := 'the owner''s list of rebate lines'; end if;
  assert r.answer::int >= 5000, 'the list counts every proposal with the part: ' || r.answer;

  reset role;
  raise notice 'slowest read: % (%)', what, slowest;
  assert slowest < interval '2 seconds',
    'every read answers in under 2 seconds with 5,000 proposals, jit on as Postgres ships it; the slowest was ' || what || ': ' || slowest;

  -- A crew still reads none of it, however many rows there are.
  perform pg_temp.as_user(crew);
  set local role authenticated;
  select (select count(*) from serviceminder_job_revenue(jobs)) + (select count(*) from serviceminder_rebate_lines(counted)) + (select count(*) from serviceminder_rebate_parts()) into n;
  reset role;
  assert n = 0, 'a crew reads no revenue, no rebate line and no list: ' || n;
end $$;

-- 2,000 change orders more, of the open proposals, each with four lines under "Sales".
insert into serviceminder_proposals
select (jsonb_populate_record(p, jsonb_build_object('id', 995000 + i, 'contact_id', 'SP-' || (400 + i), 'change_order_for', 900400 + i))).*
  from serviceminder_proposals p, generate_series(1, 2000) i
 where p.id = 990001;
insert into serviceminder_proposal_lines
select (jsonb_populate_record(l, jsonb_build_object('proposal_id', 995000 + i, 'line_no', v.n, 'part_name', 'Sales', 'line_total', v.amount, 'description', v.words))).*
  from serviceminder_proposal_lines l, generate_series(1, 2000) i,
       (values (0, 700.00, 'Bonus taken back'), (1, -50.00, 'Bonus Rebate, a little more'), (2, 200.00, 'Vent two bath fans'), (3, 90.00, 'Baffles required by rebate 20 EA')) v(n, amount, words)
 where l.proposal_id = 990001 and l.line_no = 0;
analyze;
do $$
declare r record; n text;
begin
  perform pg_temp.as_user(current_setting('px.owner'));
  set local role authenticated;
  -- The bonus rebates under Sales: on the 5,000 proposals and the 2,000 change orders.
  r := pg_temp.timed('select p.proposals::text from serviceminder_rebate_parts() p where p.part_key = ''sales: rebate''');
  assert r.answer::int >= 7000, 'the list counts every bonus rebate: ' || r.answer;
  reset role;
  raise notice 'the list with 2,000 change orders more: %', r.took;
  assert r.took < interval '2 seconds', 'the owner''s list answers in under 2 seconds with 2,000 change orders with Sales lines: ' || r.took;
  select string_agg(x.reads_as || ':' || x.lines, ',' order by x.reads_as) into n
    from (select coalesce(y.reads_as, 'nothing') as reads_as, count(*) as lines from serviceminder_rebate_line_reads(null) y where y.proposal_id between 995001 and 997000 group by 1) x;
  assert n = 'nothing:4000,program:2000,reversal:2000', 'the bonus taken back, the bonus given and the Sales work, on each: ' || n;
end $$;

-- Each of the four carries "jit = off" itself. Whether the compile starts depends on Postgres's cost
-- estimate, which this data may stay under (with 15,500 proposals the list took 6.7 seconds without
-- the setting and 1.4 with it), so the setting itself is checked too.
do $$
declare v_without text;
begin
  select string_agg(p.proname, ', ' order by p.proname) into v_without
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace
     and p.proname in ('serviceminder_job_revenue', 'serviceminder_rebate_lines', 'serviceminder_rebate_parts', 'serviceminder_rebate_line_reads')
     and not coalesce('jit=off' = any (p.proconfig), false);
  assert v_without is null, 'a read of the rebate lines runs without "jit = off": ' || v_without;
end $$;

reset jit;
reset jit_above_cost;
reset jit_inline_above_cost;
reset jit_optimize_above_cost;
delete from app_settings where key = 'schedule.source';
\echo '  ok'

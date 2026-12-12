-- ServiceMinder's own record wins over the office's tap (20261210000001_serviceminder_proposals_fixes.sql).
-- Which job a proposal is on: ServiceMinder's record (the proposal each booking was booked from), else
-- the office's one tap. While the read of ServiceMinder's appointment list does not work, a link Koala
-- does not know is not being read: the jobs ask and the office's tap works (20261207000001,
-- serviceminder_links_read). A tap then may name the proposal ServiceMinder in fact booked the
-- customer's other install from. Once a read says so, ServiceMinder's record wins:
--   A. production's shape (no whole read of the list ever, the first one fails): the office taps the
--      install's proposal on the customer's other job; the next whole read names it on the install.
--      The install counts it and its crew reads its scope; the tapped job lists the tap, not counted,
--      nothing on its crew's scope, says where ServiceMinder booked it (serviceminder_job_listed
--      overruled_on) and asks again (Remove works; a new tap is refused naming the install's day).
--      While the read fails, a job whose customer has another job with a link Koala could not read
--      says so (customer_links_not_read).
--   B. the same with a whole read first, then two failed reads (a return visit booked by hand).
--   C. the office's tap of the proposal ServiceMinder also names on the same job (the office booked it
--      by hand and tapped, then linked it in ServiceMinder; or tapped while the list failed): the
--      office still sees its choice (Remove), and a second crew booked from its own proposal reads only
--      its own scope (the tap is no longer "the whole job's": ServiceMinder names it on a day).
--   D. the office's tap on a two-booking job, split apart, with ServiceMinder naming the proposal on one of
--      the tap's own bookings: they agree, so the other job keeps it (listed and on its crew's scope,
--      counted once).
--   E. a change order that gives the work free ("No charge", "Waived", "Goodwill", "Complimentary",
--      "N/C") under the work's own part is money, never a take-off: the crew keeps the work.
-- Driven through the real paths, as an update and the office do them. No quote, appointment, job or
-- booking row changes from the proposals (md5). Made-up customers, streets and 555 numbers. Every id
-- here is new: bookings PExx on a source of their own (serviceminder.pe9d), customers PE-1xx, proposals
-- 6701xx to 6710xx.

\set office '00000000-0000-0000-0000-0000000ed101'
\set crewa  '00000000-0000-0000-0000-0000000ed102'
\set crewb  '00000000-0000-0000-0000-0000000ed103'
insert into auth.users (id) values (:'office'), (:'crewa'), (:'crewb');
insert into profiles (id, role, full_name) values
  (:'office', 'office', 'Office PE9D'), (:'crewa', 'crew', 'Crew Lead PE9D-A'), (:'crewb', 'crew', 'Crew Lead PE9D-B');
insert into crews (id, name, size, blended_hourly_cost) values
  ('ed100000-0000-0000-0000-00000000000a', 'Crew PE9D-A', 2, 35), ('ed100000-0000-0000-0000-00000000000b', 'Crew PE9D-B', 2, 35);
insert into crew_members (crew_id, profile_id, is_lead) values
  ('ed100000-0000-0000-0000-00000000000a', :'crewa', true), ('ed100000-0000-0000-0000-00000000000b', :'crewb', true);
insert into app_settings (key, value) values ('schedule.source', '"serviceminder"') on conflict (key) do update set value = excluded.value;
select set_config('px.source', 'serviceminder.pe9d', false), set_config('px.office', :'office', false),
       set_config('px.crewa', :'crewa', false), set_config('px.crewb', :'crewb', false),
       set_config('px.crew_a_id', 'ed100000-0000-0000-0000-00000000000a', false),
       set_config('px.crew_b_id', 'ed100000-0000-0000-0000-00000000000b', false) \gset
\ir proposal_links_helpers.psql

select set_config('px.sample_scope', 'Residential Retrofit | Fiberglass Install fiberglass blown-in to R-49 1050SQFT | Insulation Removal and Disposal Remove and dispose of the old attic insulation 1050SQFT | Home Air Sealing | Sales Baffle attic space at the eaves | Closed Cell 2" LP Closed cell foam on the basement rim joists 130LNFT | Closed Cell 2" LP Closed cell foam on the crawl space walls 210SQFT', false) \gset

-- One update ends and the next one takes the lock, as the server does: the update takes the proposals'
-- lock, records its appointments (saved), then its proposals (its read of the appointment list whole,
-- or not).
create function pg_temp.next_run(p_roots_read boolean) returns void language plpgsql as $$
begin
  set local role service_role;
  perform serviceminder_proposals_claim(current_setting('px.run')::uuid, 300);
  perform appointment_sync_finish(current_setting('px.run')::uuid, '{"status": "ok", "via": "download", "complete": true, "counts": {}}');
  perform serviceminder_proposals_finish(current_setting('px.run')::uuid, jsonb_build_object(
    'status', case when p_roots_read then 'ok' else 'partial' end, 'mode', 'changes', 'complete', true,
    'error_kind', case when p_roots_read then null else 'roots_unread' end,
    'counts', jsonb_build_object('roots_read', p_roots_read)));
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
-- What the office's job page reads of each listed proposal: how it is on the job, whether the
-- office's choice is on it (Remove), and where ServiceMinder's record puts it when that is another
-- job (its first day, in days from today).
create function pg_temp.page(p_ext text) returns text language plpgsql as $$
declare v text;
begin
  perform pg_temp.as_user(current_setting('px.office'));
  set local role authenticated;
  select coalesce(string_agg(l.proposal_id || ':' || l.via
           || case when l.choice_id is not null then ':office choice' else '' end
           || case when l.overruled_on is not null then ':booked for day ' || (l.overruled_on_day - current_date) else '' end,
           ', ' order by l.proposal_id), '(none)') into v
    from serviceminder_job_listed l where l.job_id = pg_temp.job_of(p_ext);
  reset role;
  return v;
end $$;
-- What the Jobs list and the job page read of the job beside its sale.
create function pg_temp.flags(p_ext text) returns text language plpgsql as $$
declare v text;
begin
  perform pg_temp.as_user(current_setting('px.office'));
  set local role authenticated;
  select format('title %s, overruled %s on day %s, links not read %s, customer links not read %s',
                coalesce(s.title, '-'), coalesce(s.overruled_proposal::text, '-'),
                coalesce((s.overruled_on_day - current_date)::text, '-'), s.links_not_read::text, s.customer_links_not_read::text) into v
    from serviceminder_job_summary s where s.job_id = pg_temp.job_of(p_ext);
  reset role;
  return coalesce(v, '(no row)');
end $$;

-- ---------------------------------------------------------------------------
-- A. Production's shape: no whole read of the list ever, and the first update's read of it fails
-- ---------------------------------------------------------------------------
-- PE-101: the crawl space booked by hand in ServiceMinder (PE02, day 3, Crew B); the attic install
-- ServiceMinder booked from 670101 (PE01, day 30, Crew A). The customer also accepted the crawl space
-- proposal 670102, on no job.
update serviceminder_proposal_sync set roots_read_from = null, roots_failures = 0 where source = 'serviceminder';
select pg_temp.book('PE02', 'PE-101', 3, '11 Invented Lane', 'B');
select pg_temp.book('PE01', 'PE-101', 30, '11 Invented Lane', 'A');
select pg_temp.sync() is not null as booked_a \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(670101, 'PE-101', current_date - 10, pg_temp.sample()),
  pg_temp.pr(670102, 'PE-101', current_date - 8, pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT')))) is not null as saved_a \gset
select pg_temp.next_run(false);
do $$ begin
  assert not serviceminder_links_read(), 'A: the first read of the list failed: no link is being read';
  assert pg_temp.job_of('PE01') <> pg_temp.job_of('PE02'), 'A: two jobs';
  -- (#84 stays fixed: the jobs ask, and the tap works.)
  assert pg_temp.offers('PE02') = 'possible:670101,670102' and pg_temp.offers('PE01') = 'possible:670101,670102',
    'A: both jobs ask, with the customer''s accepted proposals: ' || pg_temp.offers('PE02') || ' ' || pg_temp.offers('PE01');
  assert pg_temp.flags('PE02') = 'title -, overruled - on day -, links not read true, customer links not read true',
    'A: the crawl space says the customer''s other install could not be read either: ' || pg_temp.flags('PE02');
  assert pg_temp.tap('PE02', 670101) = 'saved', 'A: the office''s tap works while the list cannot be read';
end $$;
-- The next update reads the list whole: the attic (PE01) was booked from 670101; the crawl space names none.
select pg_temp.roots('{"PE01": 670101, "PE02": 0}') is not null as read_a \gset
select pg_temp.next_run(true);
do $$ begin
  assert pg_temp.state('PE01') = '670101:root:counted | 4510.00 | ' || current_setting('px.sample_scope'),
    'A: ServiceMinder''s record wins: the attic counts its proposal (4,510.00) and its crew reads its scope: ' || pg_temp.state('PE01');
  assert pg_temp.scope('PE02', 'B') = '(none)', 'A: Crew B''s crawl space card never carries the attic''s scope: ' || pg_temp.scope('PE02', 'B');
  assert pg_temp.state('PE02') = '670101:office:listed | - asks | (none)',
    'A: the crawl space job: the office''s tap listed, not counted; it asks again: ' || pg_temp.state('PE02');
  assert pg_temp.offers('PE02') = 'possible:670102' and pg_temp.offers('PE01') = 'also:670102',
    'A: the customer''s proposal on no job is offered: ' || pg_temp.offers('PE02') || ' ' || pg_temp.offers('PE01');
  assert pg_temp.counted_once(), 'A: no proposal counted twice';
  assert pg_temp.page('PE02') = '670101:office:office choice:booked for day 30',
    'A: the job page says where ServiceMinder booked it, and the office can Remove its tap: ' || pg_temp.page('PE02');
  assert pg_temp.flags('PE02') = 'title -, overruled 670101 on day 30, links not read false, customer links not read false',
    'A: the Jobs list flags it: ' || pg_temp.flags('PE02');
  assert pg_temp.page('PE01') = '670101:root', 'A: the attic: ServiceMinder''s record: ' || pg_temp.page('PE01');
  assert pg_temp.tap('PE02', 670101) ~ ('^23505: .*the job of ' || to_char(current_date + 30, 'Dy, FMMon FMDD')),
    'A: tapping it again is refused, naming the attic''s day (never "already"): ' || pg_temp.tap('PE02', 670101);
end $$;
-- The office removes its tap: a new tap of the attic's proposal is refused, naming the attic's day; the
-- crawl space proposal is used for the crawl space job.
select pg_temp.remove('PE02', 670101) is not null as removed_a \gset
do $$ begin
  assert pg_temp.page('PE02') = '(none)' and pg_temp.jobs_row('PE02') = '- asks', 'A: removed: ' || pg_temp.page('PE02') || ' ' || pg_temp.jobs_row('PE02');
  assert not exists (select 1 from serviceminder_job_choices where contact_id = 'PE-101'), 'A: no choice kept';
  assert pg_temp.tap('PE02', 670101) ~ ('^23505: .*the job of ' || to_char(current_date + 30, 'Dy, FMMon FMDD')),
    'A: a tap now is refused, naming the attic''s day: ' || pg_temp.tap('PE02', 670101);
  assert pg_temp.tap('PE02', 670102) = 'saved', 'A: the crawl space proposal used for the crawl space job';
  assert pg_temp.listed('PE02') = '670102:office:counted' and pg_temp.jobs_row('PE02') = '1200.00'
     and pg_temp.scope('PE02', 'B') = 'Closed Cell 2" LP Crawl space walls 210SQFT', 'A: the crawl space job: ' || pg_temp.state('PE02');
  assert pg_temp.state('PE01') = '670101:root:counted | 4510.00 | ' || current_setting('px.sample_scope'), 'A: the attic as it was';
  assert pg_temp.rows_md5() = current_setting('px.rows'), 'A: no quote, appointment, job or booking changed by the proposals';
end $$;

-- ---------------------------------------------------------------------------
-- B. A whole read first, then two failed reads in a row: a return visit booked by hand
-- ---------------------------------------------------------------------------
-- PE-102: a return visit booked by hand (PE11, day 4), read: it names none.
update serviceminder_proposal_sync set roots_read_from = now() - interval '1 day', roots_failures = 0 where source = 'serviceminder';
select pg_temp.book('PE11', 'PE-102', 4, '13 Invented Lane', 'A');
select pg_temp.sync() is not null as booked_b \gset
select pg_temp.apply(jsonb_build_array(pg_temp.pr(670201, 'PE-102', current_date - 10, pg_temp.sample()))) is not null as saved_b \gset
select pg_temp.roots('{"PE11": 0}') is not null as read_b \gset
select pg_temp.next_run(true);
-- ServiceMinder books the attic install from 670201 (PE12, day 20). The next two updates do not get
-- through ServiceMinder's appointment list.
select pg_temp.book('PE12', 'PE-102', 20, '13 Invented Lane', 'A');
select pg_temp.sync() is not null as booked_b2 \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
select pg_temp.next_run(false);
select pg_temp.next_run(false);
do $$ begin
  assert not serviceminder_links_read(), 'B: two in a row: no link is being read';
  assert pg_temp.job_of('PE11') <> pg_temp.job_of('PE12'), 'B: two jobs';
  assert pg_temp.offers('PE11') = 'possible:670201' and pg_temp.offers('PE12') = 'possible:670201', 'B: both ask';
  -- The return visit says the customer's other install could not be read: what it is offered may be that install's.
  assert pg_temp.flags('PE11') = 'title -, overruled - on day -, links not read false, customer links not read true',
    'B: the return visit says the customer''s other link could not be read: ' || pg_temp.flags('PE11');
  assert pg_temp.flags('PE12') = 'title -, overruled - on day -, links not read true, customer links not read false',
    'B: the install says its own could not be read: ' || pg_temp.flags('PE12');
  assert pg_temp.tap('PE11', 670201) = 'saved', 'B: the office taps it on the return visit';
end $$;
select pg_temp.roots('{"PE11": 0, "PE12": 670201}') is not null as read_b2 \gset
select pg_temp.next_run(true);
do $$ begin
  assert pg_temp.state('PE12') = '670201:root:counted | 4510.00 | ' || current_setting('px.sample_scope'),
    'B: the install (day 20) counts its proposal and its crew reads its scope: ' || pg_temp.state('PE12');
  assert pg_temp.state('PE11') = '670201:office:listed | - | (none)', 'B: the return visit: listed, not counted, no scope: ' || pg_temp.state('PE11');
  assert pg_temp.page('PE11') = '670201:office:office choice:booked for day 20', 'B: the conflict is said: ' || pg_temp.page('PE11');
  assert pg_temp.flags('PE11') = 'title -, overruled 670201 on day 20, links not read false, customer links not read false', 'B: ' || pg_temp.flags('PE11');
  assert pg_temp.counted_once(), 'B: no proposal counted twice';
  assert pg_temp.rows_md5() = current_setting('px.rows'), 'B: no quote, appointment, job or booking changed by the proposals';
end $$;

-- ---------------------------------------------------------------------------
-- C. The office's tap of the proposal ServiceMinder also names on the same job
-- ---------------------------------------------------------------------------
-- (a) PE-103: the attic booked by hand (PE21, day 5, Crew A), read: names none. The office taps the
-- attic proposal; then in ServiceMinder the appointment is linked to it, and Crew B's crawl space day
-- is added from its own proposal.
update serviceminder_proposal_sync set roots_read_from = now() - interval '1 day', roots_failures = 0 where source = 'serviceminder';
select pg_temp.book('PE21', 'PE-103', 5, '15 Invented Lane', 'A');
select pg_temp.sync() is not null as booked_c \gset
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(670301, 'PE-103', current_date - 10, pg_temp.one('Fiberglass', 2700.00, 'Attic R-38 1050SQFT')),
  pg_temp.pr(670302, 'PE-103', current_date - 9, pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT')))) is not null as saved_c \gset
select pg_temp.roots('{"PE21": 0}') is not null as read_c \gset
select pg_temp.next_run(true);
do $$ begin
  assert pg_temp.offers('PE21') = 'possible:670301,670302', 'C: asks: ' || pg_temp.offers('PE21');
  assert pg_temp.tap('PE21', 670301) = 'saved', 'C: the office taps the attic proposal';
end $$;
select pg_temp.roots('{"PE21": 670301}') is not null as read_c2 \gset
select pg_temp.next_run(true);
select pg_temp.book('PE22', 'PE-103', 5, '15 Invented Lane', 'B');
select pg_temp.sync() is not null as booked_c2 \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
select pg_temp.roots('{"PE21": 670301, "PE22": 670302}') is not null as read_c3 \gset
select pg_temp.next_run(true);
do $$ begin
  assert pg_temp.job_of('PE21') = pg_temp.job_of('PE22'), 'C: one job of two crews';
  assert pg_temp.scope('PE22', 'B') = 'Closed Cell 2" LP Crawl space walls 210SQFT',
    'C: Crew B reads only its own crawl space, never Crew A''s attic: ' || pg_temp.scope('PE22', 'B');
  assert pg_temp.scope('PE21', 'A') = 'Fiberglass Attic R-38 1050SQFT', 'C: Crew A its attic: ' || pg_temp.scope('PE21', 'A');
  assert pg_temp.state('PE21') = '670301:root:counted,670302:root:counted | 3900.00 | Fiberglass Attic R-38 1050SQFT', 'C: the office: ' || pg_temp.state('PE21');
  assert pg_temp.page('PE21') = '670301:root:office choice, 670302:root', 'C: the office still sees its choice beside ServiceMinder''s record (Remove): ' || pg_temp.page('PE21');
end $$;
select pg_temp.remove('PE21', 670301) is not null as removed_c \gset
do $$ begin
  assert pg_temp.page('PE21') = '670301:root, 670302:root', 'C: removed: ServiceMinder''s record stays: ' || pg_temp.page('PE21');
  assert pg_temp.state('PE21') = '670301:root:counted,670302:root:counted | 3900.00 | Fiberglass Attic R-38 1050SQFT', 'C: as before: ' || pg_temp.state('PE21');
  assert not exists (select 1 from serviceminder_job_choices where contact_id = 'PE-103'), 'C: no choice kept';
end $$;
-- (b) PE-104: two crews the same day (PE31 Crew A, PE32 Crew B); two updates in a row do not get
-- through the list; the office taps the attic proposal; then a whole read names both days.
select pg_temp.book('PE31', 'PE-104', 6, '17 Invented Lane', 'A');
select pg_temp.book('PE32', 'PE-104', 6, '17 Invented Lane', 'B');
select pg_temp.sync() is not null as booked_c4 \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(670401, 'PE-104', current_date - 10, pg_temp.one('Fiberglass', 2700.00, 'Attic R-38 1050SQFT')),
  pg_temp.pr(670402, 'PE-104', current_date - 9, pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT')))) is not null as saved_c4 \gset
select pg_temp.next_run(false);
select pg_temp.next_run(false);
do $$ begin
  assert pg_temp.job_of('PE31') = pg_temp.job_of('PE32'), 'C: one job of two crews';
  assert pg_temp.offers('PE31') = 'possible:670401,670402', 'C: the list cannot be read: the job asks';
  assert pg_temp.tap('PE31', 670401) = 'saved', 'C: the office taps the attic proposal';
end $$;
select pg_temp.roots('{"PE31": 670401, "PE32": 670402}') is not null as read_c4 \gset
select pg_temp.next_run(true);
do $$ begin
  assert pg_temp.scope('PE32', 'B') = 'Closed Cell 2" LP Crawl space walls 210SQFT', 'C: read: Crew B its own only: ' || pg_temp.scope('PE32', 'B');
  assert pg_temp.scope('PE31', 'A') = 'Fiberglass Attic R-38 1050SQFT', 'C: read: Crew A its own only: ' || pg_temp.scope('PE31', 'A');
  assert pg_temp.page('PE31') = '670401:root:office choice, 670402:root', 'C: the office''s choice still shows: ' || pg_temp.page('PE31');
  assert pg_temp.counted_once(), 'C: no proposal counted twice';
  assert pg_temp.rows_md5() = current_setting('px.rows'), 'C: no quote, appointment, job or booking changed by the proposals';
end $$;

-- ---------------------------------------------------------------------------
-- D. The tap and ServiceMinder's record agree: the tap's own booking is the one ServiceMinder names
-- ---------------------------------------------------------------------------
-- PE-105: one install of two days by two crews (PE41 Crew A day 8, PE42 Crew B day 8), booked by hand
-- (read: names none). The office taps 670501 for the job, then splits Crew B's day off. ServiceMinder
-- later names 670501 on PE41: on one of the tap's own bookings. Both jobs keep it (R4: listed on each,
-- on each crew's card, counted once on the earliest).
select pg_temp.book('PE41', 'PE-105', 8, '19 Invented Lane', 'A');
select pg_temp.book('PE42', 'PE-105', 8, '19 Invented Lane', 'B');
select pg_temp.sync() is not null as booked_d \gset
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(670501, 'PE-105', current_date - 10, pg_temp.one('Fiberglass', 2700.00, 'Attic 1050SQFT')))) is not null as saved_d \gset
select pg_temp.roots('{"PE41": 0, "PE42": 0}') is not null as read_d \gset
select pg_temp.next_run(true);
do $$ begin
  assert pg_temp.job_of('PE41') = pg_temp.job_of('PE42'), 'D: one job';
  assert pg_temp.tap('PE41', 670501) = 'saved', 'D: the office taps it';
end $$;
select pg_temp.split('PE42') is not null as split_d \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
select pg_temp.roots('{"PE41": 670501, "PE42": 0}') is not null as read_d2 \gset
select pg_temp.next_run(true);
do $$ begin
  assert pg_temp.job_of('PE41') <> pg_temp.job_of('PE42'), 'D: split';
  assert pg_temp.page('PE42') = '670501:office:office choice', 'D: the split-off day keeps the office''s choice (not overruled): ' || pg_temp.page('PE42');
  assert pg_temp.scope('PE42', 'B') = 'Fiberglass Attic 1050SQFT', 'D: on its crew''s card: ' || pg_temp.scope('PE42', 'B');
  assert pg_temp.scope('PE41', 'A') = 'Fiberglass Attic 1050SQFT', 'D: and on the other''s: ' || pg_temp.scope('PE41', 'A');
  assert pg_temp.counted_once(), 'D: counted once';
  assert pg_temp.rows_md5() = current_setting('px.rows'), 'D: no quote, appointment, job or booking changed by the proposals';
end $$;

-- ---------------------------------------------------------------------------
-- E. A change order that gives the work free is money, never a take-off
-- ---------------------------------------------------------------------------
-- Each install sold from the sample (4,510.00); after acceptance an accepted change order of one line,
-- Home Air Sealing -1,850.00, whose words say the work is free. The air sealing is still to be done.
-- The control (no words at all) takes the air sealing off.
select pg_temp.book('PE51', 'PE-151', 10, '51 Invented Court', 'A');
select pg_temp.book('PE52', 'PE-152', 11, '52 Invented Court', 'A');
select pg_temp.book('PE53', 'PE-153', 12, '53 Invented Court', 'A');
select pg_temp.book('PE54', 'PE-154', 13, '54 Invented Court', 'A');
select pg_temp.book('PE55', 'PE-155', 14, '55 Invented Court', 'A');
select pg_temp.book('PE56', 'PE-156', 15, '56 Invented Court', 'A');
select pg_temp.sync() is not null as booked_e \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(670601, 'PE-151', current_date - 20, pg_temp.sample()),
  pg_temp.pr(670602, 'PE-151', current_date - 2, pg_temp.one('Home Air Sealing', -1850.00, 'No charge: air sealing free for this customer'), '{"change_order_for": 670601}'),
  pg_temp.pr(670701, 'PE-152', current_date - 20, pg_temp.sample()),
  pg_temp.pr(670702, 'PE-152', current_date - 2, pg_temp.one('Home Air Sealing', -1850.00, 'Waived'), '{"change_order_for": 670701}'),
  pg_temp.pr(670801, 'PE-153', current_date - 20, pg_temp.sample()),
  pg_temp.pr(670802, 'PE-153', current_date - 2, pg_temp.one('Home Air Sealing', -1850.00, 'Goodwill'), '{"change_order_for": 670801}'),
  pg_temp.pr(670901, 'PE-154', current_date - 20, pg_temp.sample()),
  pg_temp.pr(670902, 'PE-154', current_date - 2, pg_temp.one('Home Air Sealing', -1850.00, 'Complimentary'), '{"change_order_for": 670901}'),
  pg_temp.pr(671001, 'PE-155', current_date - 20, pg_temp.sample()),
  pg_temp.pr(671002, 'PE-155', current_date - 2, pg_temp.one('Home Air Sealing', -1850.00, 'N/C per office'), '{"change_order_for": 671001}'),
  pg_temp.pr(671101, 'PE-156', current_date - 20, pg_temp.sample()),
  pg_temp.pr(671102, 'PE-156', current_date - 2, pg_temp.one('Home Air Sealing', -1850.00, null), '{"change_order_for": 671101}'))) is not null as saved_e \gset
select pg_temp.roots('{"PE51": 670601, "PE52": 670701, "PE53": 670801, "PE54": 670901, "PE55": 671001, "PE56": 671101}') is not null as read_e \gset
select pg_temp.next_run(true);
do $$ begin
  assert pg_temp.state('PE51') = '670601:root:counted,670602:change_order:counted | 2660.00 | ' || current_setting('px.sample_scope'),
    'E: "No charge": the owner''s total 2,660.00, and the crew keeps the air sealing: ' || pg_temp.state('PE51');
  assert pg_temp.scope('PE52') = current_setting('px.sample_scope'), 'E: "Waived": the crew keeps the air sealing: ' || pg_temp.scope('PE52');
  assert pg_temp.scope('PE53') = current_setting('px.sample_scope'), 'E: "Goodwill": the crew keeps the air sealing: ' || pg_temp.scope('PE53');
  assert pg_temp.scope('PE54') = current_setting('px.sample_scope'), 'E: "Complimentary": the crew keeps the air sealing: ' || pg_temp.scope('PE54');
  assert pg_temp.scope('PE55') = current_setting('px.sample_scope'), 'E: "N/C": the crew keeps the air sealing: ' || pg_temp.scope('PE55');
  assert pg_temp.scope('PE56') = replace(current_setting('px.sample_scope'), 'Home Air Sealing | ', '') || ' | Taken off: Home Air Sealing',
    'E: no words: the change order takes the air sealing off: ' || pg_temp.scope('PE56');
  assert pg_temp.rows_md5() = current_setting('px.rows'), 'E: no quote, appointment, job or booking changed by the proposals';
end $$;

-- The update finishes (frees the lock) as the server does.
set role service_role;
select appointment_sync_finish(current_setting('px.run')::uuid, '{"status": "ok", "via": "download", "complete": true, "counts": {}}') as done \gset
reset role;
delete from app_settings where key = 'schedule.source';
\echo '  ok'

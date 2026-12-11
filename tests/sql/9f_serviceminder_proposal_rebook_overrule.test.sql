-- ServiceMinder's record outranks a tap made without it as of the first whole read after the tap,
-- whatever ServiceMinder did with the install meanwhile; an overruled tap holds nothing anywhere; words
-- that give work free count as money only in their money sense (20261210000001_serviceminder_proposals_fixes.sql).
--   A. Production's shape (no whole read of the list ever, the first one fails): the office taps the
--      attic proposal on the customer's crawl space job. Before the next whole read, ServiceMinder
--      moves the attic install the way it moves one: it cancels it and books it again from the same
--      proposal (A1: two days later, Koala keeps the same job; A2: weeks later, a job of its own). The
--      next whole read names the proposal on the new booking: ServiceMinder's record wins. The attic
--      job counts it (4,510.00) and its crew reads its scope; the crawl space job lists the tap, not
--      counted, nothing on Crew B's card, and asks for its own proposal (possible).
--   B. The same after a whole read and then two failed reads in a row.
--   C. A tap made while the list could not be read, settled by the next whole read (the other install
--      names none: the tap was right). A second phase ServiceMinder books from that proposal later is
--      R4, never an overrule: listed on both jobs, its scope on both crews' cards, counted once on the
--      earliest (the tapped job).
--   D. An overruled tap holds nothing anywhere: once ServiceMinder cancels the install it was booked
--      for and the office books that install again by hand, the customer's jobs are offered the
--      proposal (the rebooked install and the tapped job alike), the office uses it for the rebooked
--      install (never "already on another job"), it counts there and its crew reads its scope; the
--      tapped job keeps the tap listed, not counted, and is offered the rest.
--   E. The customer's only accepted proposal, its overruled tap alone on the crawl space job, the attic
--      install cancelled: the crawl space job is offered it and asks (the Jobs list too); Use for this
--      job takes the overruled tap's place and counts it.
--   F. A change order's take-off line whose words merely mention waiving or "on the house" ("Homeowner
--      waived the removal ...", "... on the house side of the garage removed 130LNFT") takes the work off
--      the crew's card, as on 20261207000001; words that waive the money ("Removal fee waived", "Waived
--      the charge ...", "Waived per office", "On the house") are money: the crew keeps the work.
--   G. A day ServiceMinder adds to the tapped job itself from the tapped proposal (they agree), then
--      cancels, never overrules the tap: it stays counted, on its crew's card.
-- Driven through the real paths, as an update and the office do them. No quote, appointment, job or
-- booking row changes from the proposals (md5). Made-up customers, streets and 555 numbers. Every id
-- here is new: bookings PGxx on a source of their own (serviceminder.pg9f), customers PG-3xx,
-- proposals 6730xx to 6739xx.

\set office '00000000-0000-0000-0000-0000000ef101'
\set crewa  '00000000-0000-0000-0000-0000000ef102'
\set crewb  '00000000-0000-0000-0000-0000000ef103'
insert into auth.users (id) values (:'office'), (:'crewa'), (:'crewb');
insert into profiles (id, role, full_name) values
  (:'office', 'office', 'Office PG9F'), (:'crewa', 'crew', 'Crew Lead PG9F-A'), (:'crewb', 'crew', 'Crew Lead PG9F-B');
insert into crews (id, name, size, blended_hourly_cost) values
  ('ef100000-0000-0000-0000-00000000000a', 'Crew PG9F-A', 2, 35), ('ef100000-0000-0000-0000-00000000000b', 'Crew PG9F-B', 2, 35);
insert into crew_members (crew_id, profile_id, is_lead) values
  ('ef100000-0000-0000-0000-00000000000a', :'crewa', true), ('ef100000-0000-0000-0000-00000000000b', :'crewb', true);
insert into app_settings (key, value) values ('schedule.source', '"serviceminder"') on conflict (key) do update set value = excluded.value;
select set_config('px.source', 'serviceminder.pg9f', false), set_config('px.office', :'office', false),
       set_config('px.crewa', :'crewa', false), set_config('px.crewb', :'crewb', false),
       set_config('px.crew_a_id', 'ef100000-0000-0000-0000-00000000000a', false),
       set_config('px.crew_b_id', 'ef100000-0000-0000-0000-00000000000b', false) \gset
\ir proposal_links_helpers.psql

select set_config('px.sample_scope', 'Residential Retrofit | Fiberglass Install fiberglass blown-in to R-49 1050SQFT | Insulation Removal and Disposal Remove and dispose of the old attic insulation 1050SQFT | Home Air Sealing | Sales Baffle attic space at the eaves | Closed Cell 2" LP Closed cell foam on the basement rim joists 130LNFT | Closed Cell 2" LP Closed cell foam on the crawl space walls 210SQFT', false) \gset
select set_config('px.crawl_scope', 'Closed Cell 2" LP Crawl space walls 210SQFT', false) \gset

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
-- The office's tap, as the job page sends it: "saved", "already" (nothing changed), or the error's
-- code and words.
create function pg_temp.tap(p_ext text, p_proposal bigint) returns text language plpgsql as $$
declare v jsonb;
begin
  v := pg_temp.use(p_ext, p_proposal);
  return case when (v->>'already')::boolean then 'already' else 'saved' end;
exception when others then
  return sqlstate || ': ' || sqlerrm;
end $$;
-- What the office's job page reads of each listed proposal: how it is on the job, whether the office's
-- choice is on it (Remove), and, for an office choice ServiceMinder's record overrules, where
-- ServiceMinder booked it (that job's first day, in days from today; or an install no longer booked).
create function pg_temp.page(p_ext text) returns text language plpgsql as $$
declare v text;
begin
  perform pg_temp.as_user(current_setting('px.office'));
  set local role authenticated;
  select coalesce(string_agg(l.proposal_id || ':' || l.via
           || case when l.choice_id is not null then ':office choice' else '' end
           || case when l.overruled then ':booked for ' || coalesce('day ' || (l.overruled_on_day - current_date), 'an install no longer booked') else '' end,
           ', ' order by l.proposal_id), '(none)') into v
    from serviceminder_job_listed l where l.job_id = pg_temp.job_of(p_ext);
  reset role;
  return v;
end $$;
-- What the Jobs list reads beside the sale: an office choice ServiceMinder's record overrules, and the
-- first day of the job ServiceMinder booked it for ("-" when that install is no longer booked).
create function pg_temp.flags(p_ext text) returns text language plpgsql as $$
declare v text;
begin
  perform pg_temp.as_user(current_setting('px.office'));
  set local role authenticated;
  select format('overruled %s on day %s', coalesce(s.overruled_proposal::text, '-'), coalesce((s.overruled_on_day - current_date)::text, '-')) into v
    from serviceminder_job_summary s where s.job_id = pg_temp.job_of(p_ext);
  reset role;
  return coalesce(v, '(no row)');
end $$;
-- The job's first day, in days from today.
create function pg_temp.day(p_ext text) returns int language sql security definer as $$
  select min(h.day) - current_date from serviceminder_held_bookings h where h.job_id = pg_temp.job_of(p_ext)
$$;

-- ---------------------------------------------------------------------------
-- A. Production's shape: the other install cancelled and booked again before the next whole read
-- ---------------------------------------------------------------------------
-- PG-301 (A1): the crawl space booked by hand (PG02, day 3, Crew B); the attic install ServiceMinder
-- booked from 673001 (PG01, day 30, Crew A); the crawl space proposal 673002 on no job.
-- PG-311 (A2): the same (PG12 crawl space day 4; PG11 attic from 673101, day 31).
update serviceminder_proposal_sync set roots_read_from = null, roots_failures = 0 where source = 'serviceminder';
select pg_temp.book('PG02', 'PG-301', 3, '41 Invented Lane', 'B');
select pg_temp.book('PG01', 'PG-301', 30, '41 Invented Lane', 'A');
select pg_temp.book('PG12', 'PG-311', 4, '43 Invented Lane', 'B');
select pg_temp.book('PG11', 'PG-311', 31, '43 Invented Lane', 'A');
select pg_temp.sync() is not null as booked_a \gset
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(673001, 'PG-301', current_date - 10, pg_temp.sample()),
  pg_temp.pr(673002, 'PG-301', current_date - 8, pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT')),
  pg_temp.pr(673101, 'PG-311', current_date - 10, pg_temp.sample()),
  pg_temp.pr(673102, 'PG-311', current_date - 8, pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT')))) is not null as saved_a \gset
select pg_temp.next_run(false);
do $$ begin
  assert not serviceminder_links_read(), 'A: the first read of the list failed';
  assert pg_temp.offers('PG02') = 'possible:673001,673002', 'A: the crawl space job asks: ' || pg_temp.offers('PG02');
  assert pg_temp.tap('PG02', 673001) = 'saved', 'A1: the office taps the attic proposal on the crawl space job';
  assert pg_temp.tap('PG12', 673101) = 'saved', 'A2: and on PG-311''s';
end $$;
-- Still before a whole read: ServiceMinder moves the attic installs by cancelling them and booking
-- them again from the same proposal: PG-301's two days later (PG03, day 32: Koala keeps the job),
-- PG-311's weeks later (PG13, day 60: a job of its own).
select set_config('px.a1_job', pg_temp.job_of('PG01')::text, false) is not null as kept_a1 \gset
select pg_temp.cancel('PG01');
select pg_temp.cancel('PG11');
select pg_temp.book('PG03', 'PG-301', 32, '41 Invented Lane', 'A');
select pg_temp.book('PG13', 'PG-311', 60, '43 Invented Lane', 'A');
select pg_temp.sync() is not null as moved_a \gset
select pg_temp.next_run(false);
do $$ begin
  assert pg_temp.job_of('PG03') = current_setting('px.a1_job')::uuid, 'A1: Koala keeps the attic job for the booking made again';
  assert pg_temp.job_of('PG13') <> pg_temp.job_of('PG12'), 'A2: the attic booked again weeks later is a job of its own';
end $$;
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
-- The next update reads the list whole: the crawl spaces name none; the attics booked again name their
-- proposal (the cancelled bookings are not on the list).
select pg_temp.roots('{"PG02": 0, "PG03": 673001, "PG12": 0, "PG13": 673101}') is not null as read_a \gset
select pg_temp.next_run(true);
do $$ begin
  assert serviceminder_links_read(), 'A: the list was read whole';
  -- A1: ServiceMinder's record wins.
  assert pg_temp.state('PG03') = '673001:root:counted | 4510.00 | ' || current_setting('px.sample_scope'),
    'A1: the attic job counts its proposal and its crew reads its scope: ' || pg_temp.state('PG03');
  assert pg_temp.scope('PG02', 'B') = '(none)', 'A1: Crew B''s crawl space card never carries the attic''s scope: ' || pg_temp.scope('PG02', 'B');
  assert pg_temp.state('PG02') = '673001:office:listed | - asks | (none)', 'A1: the crawl space job: the tap listed, not counted; it asks: ' || pg_temp.state('PG02');
  assert pg_temp.page('PG02') = '673001:office:office choice:booked for day 32', 'A1: the page says where ServiceMinder booked it: ' || pg_temp.page('PG02');
  assert pg_temp.flags('PG02') = 'overruled 673001 on day 32', 'A1: the Jobs list flags it: ' || pg_temp.flags('PG02');
  assert pg_temp.offers('PG02') = 'possible:673002', 'A1: the crawl space job is offered its own proposal: ' || pg_temp.offers('PG02');
  assert pg_temp.tap('PG02', 673001) ~ ('^23505: .*the job of ' || to_char(current_date + 32, 'Dy, FMMon FMDD')),
    'A1: a tap of the attic''s proposal is refused, naming the attic''s day: ' || pg_temp.tap('PG02', 673001);
  -- A2: the same, the attic a job of its own.
  assert pg_temp.state('PG13') = '673101:root:counted | 4510.00 | ' || current_setting('px.sample_scope'), 'A2: the attic job: ' || pg_temp.state('PG13');
  assert pg_temp.state('PG12') = '673101:office:listed | - asks | (none)' and pg_temp.scope('PG12', 'B') = '(none)', 'A2: the crawl space job: ' || pg_temp.state('PG12');
  assert pg_temp.page('PG12') = '673101:office:office choice:booked for day 60', 'A2: ' || pg_temp.page('PG12');
  assert pg_temp.offers('PG12') = 'possible:673102', 'A2: ' || pg_temp.offers('PG12');
  assert pg_temp.counted_once(), 'A: counted once';
  assert pg_temp.rows_md5() = current_setting('px.rows'), 'A: no quote, appointment, job or booking changed by the proposals';
end $$;
-- The office uses the crawl space proposal for the crawl space job.
do $$ begin
  assert pg_temp.tap('PG02', 673002) = 'saved', 'A1: the crawl space proposal used for the crawl space job';
  assert pg_temp.listed('PG02') = '673001:office:listed,673002:office:counted' and pg_temp.jobs_row('PG02') = '1200.00'
     and pg_temp.scope('PG02', 'B') = current_setting('px.crawl_scope'), 'A1: ' || pg_temp.state('PG02');
  assert pg_temp.state('PG03') = '673001:root:counted | 4510.00 | ' || current_setting('px.sample_scope'), 'A1: the attic as it was';
end $$;

-- ---------------------------------------------------------------------------
-- B. A whole read, then two failed reads: the other install cancelled and booked again before the next
-- ---------------------------------------------------------------------------
-- PG-321: the crawl space booked by hand (PG21, day 5, Crew B), read: none. ServiceMinder books the attic
-- from 673201 (PG22, day 30); two updates in a row do not get through the list.
update serviceminder_proposal_sync set roots_read_from = now() - interval '1 day', roots_failures = 0 where source = 'serviceminder';
select pg_temp.book('PG21', 'PG-321', 5, '45 Invented Lane', 'B');
select pg_temp.sync() is not null as booked_b \gset
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(673201, 'PG-321', current_date - 10, pg_temp.sample()),
  pg_temp.pr(673202, 'PG-321', current_date - 8, pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT')))) is not null as saved_b \gset
select pg_temp.roots('{"PG21": 0}') is not null as read_b0 \gset
select pg_temp.next_run(true);
select pg_temp.book('PG22', 'PG-321', 30, '45 Invented Lane', 'A');
select pg_temp.sync() is not null as booked_b2 \gset
select pg_temp.next_run(false);
select pg_temp.next_run(false);
do $$ begin
  assert not serviceminder_links_read(), 'B: two failed reads in a row';
  assert pg_temp.tap('PG21', 673201) = 'saved', 'B: the office taps the attic proposal on the crawl space job';
end $$;
select pg_temp.cancel('PG22');
select pg_temp.book('PG23', 'PG-321', 31, '45 Invented Lane', 'A');
select pg_temp.sync() is not null as moved_b \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
select pg_temp.roots('{"PG21": 0, "PG23": 673201}') is not null as read_b \gset
select pg_temp.next_run(true);
do $$ begin
  assert pg_temp.state('PG23') = '673201:root:counted | 4510.00 | ' || current_setting('px.sample_scope'), 'B: the attic job: ' || pg_temp.state('PG23');
  assert pg_temp.state('PG21') = '673201:office:listed | - asks | (none)' and pg_temp.scope('PG21', 'B') = '(none)', 'B: the crawl space job: ' || pg_temp.state('PG21');
  assert pg_temp.page('PG21') = '673201:office:office choice:booked for day 31', 'B: ' || pg_temp.page('PG21');
  assert pg_temp.offers('PG21') = 'possible:673202', 'B: asks for its own: ' || pg_temp.offers('PG21');
  assert pg_temp.tap('PG21', 673202) = 'saved', 'B: and the office uses it';
  assert pg_temp.jobs_row('PG21') = '1200.00' and pg_temp.scope('PG21', 'B') = current_setting('px.crawl_scope'), 'B: ' || pg_temp.state('PG21');
  assert pg_temp.counted_once(), 'B: counted once';
  assert pg_temp.rows_md5() = current_setting('px.rows'), 'B: no quote, appointment, job or booking changed by the proposals';
end $$;

-- ---------------------------------------------------------------------------
-- C. A tap settled by the next whole read: a second phase booked from it later is R4
-- ---------------------------------------------------------------------------
-- PG-331: the install booked by hand (PG31, day 3, Crew A) and a return visit booked by hand (PG32,
-- day 20, Crew B). Before a whole read the office taps the customer's proposal on the install.
update serviceminder_proposal_sync set roots_read_from = null, roots_failures = 0 where source = 'serviceminder';
select pg_temp.book('PG31', 'PG-331', 3, '47 Invented Lane', 'A');
select pg_temp.book('PG32', 'PG-331', 20, '47 Invented Lane', 'B');
select pg_temp.sync() is not null as booked_c \gset
select pg_temp.apply(jsonb_build_array(pg_temp.pr(673301, 'PG-331', current_date - 10, pg_temp.sample()))) is not null as saved_c \gset
select pg_temp.next_run(false);
do $$ begin
  assert pg_temp.tap('PG31', 673301) = 'saved', 'C: the office taps it on the install while the list cannot be read';
end $$;
-- The next whole read: both name none. The tap was right.
select pg_temp.roots('{"PG31": 0, "PG32": 0}') is not null as read_c \gset
select pg_temp.next_run(true);
do $$ begin
  assert pg_temp.state('PG31') = '673301:office:counted | 4510.00 | ' || current_setting('px.sample_scope'), 'C: the install: ' || pg_temp.state('PG31');
  assert pg_temp.state('PG32') = '(none) | - | (none)', 'C: the return visit: nothing: ' || pg_temp.state('PG32');
end $$;
-- Weeks later ServiceMinder books a second phase from the same proposal (PG33, day 50, Crew B), and a
-- later update reads it.
select pg_temp.book('PG33', 'PG-331', 50, '47 Invented Lane', 'B');
select pg_temp.sync() is not null as booked_c2 \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
select pg_temp.roots('{"PG31": 0, "PG32": 0, "PG33": 673301}') is not null as read_c2 \gset
select pg_temp.next_run(true);
do $$ begin
  assert pg_temp.job_of('PG33') <> pg_temp.job_of('PG31'), 'C: the second phase is a job of its own';
  assert pg_temp.state('PG31') = '673301:office:counted | 4510.00 | ' || current_setting('px.sample_scope'),
    'C: the install keeps the office''s tap, counted (the earliest): ' || pg_temp.state('PG31');
  assert pg_temp.page('PG31') = '673301:office:office choice' and pg_temp.flags('PG31') = 'overruled - on day -', 'C: nothing overruled: ' || pg_temp.page('PG31');
  assert pg_temp.listed('PG33') = '673301:root:elsewhere' and pg_temp.jobs_row('PG33') = '-' and pg_temp.scope('PG33', 'B') = current_setting('px.sample_scope'),
    'C: the second phase lists it, counted on the install, its scope on Crew B''s card: ' || pg_temp.state('PG33');
  assert pg_temp.counted_once(), 'C: counted once';
  assert pg_temp.rows_md5() = current_setting('px.rows'), 'C: no quote, appointment, job or booking changed by the proposals';
end $$;

-- ---------------------------------------------------------------------------
-- D. An overruled tap holds nothing anywhere: the install it was booked for cancelled, booked again by hand
-- ---------------------------------------------------------------------------
-- PG-341: the crawl space booked by hand (PG41, day 3, Crew B); the attic ServiceMinder booked from
-- 673401 (PG42, day 30, Crew A); the crawl space proposal 673402. Before a whole read, the office taps
-- the attic proposal on the crawl space job; the read overrules it.
update serviceminder_proposal_sync set roots_read_from = null, roots_failures = 0 where source = 'serviceminder';
select pg_temp.book('PG41', 'PG-341', 3, '49 Invented Lane', 'B');
select pg_temp.book('PG42', 'PG-341', 30, '49 Invented Lane', 'A');
select pg_temp.sync() is not null as booked_d \gset
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(673401, 'PG-341', current_date - 10, pg_temp.sample()),
  pg_temp.pr(673402, 'PG-341', current_date - 8, pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT')))) is not null as saved_d \gset
select pg_temp.next_run(false);
do $$ begin
  assert pg_temp.tap('PG41', 673401) = 'saved', 'D: the office taps the attic proposal on the crawl space job';
end $$;
select pg_temp.roots('{"PG41": 0, "PG42": 673401}') is not null as read_d \gset
select pg_temp.next_run(true);
do $$ begin
  assert pg_temp.page('PG41') = '673401:office:office choice:booked for day 30', 'D: overruled: ' || pg_temp.page('PG41');
  assert pg_temp.state('PG42') = '673401:root:counted | 4510.00 | ' || current_setting('px.sample_scope'), 'D: the attic: ' || pg_temp.state('PG42');
end $$;
-- ServiceMinder cancels the attic install; weeks later the office books it again by hand (PG43, day 75).
select pg_temp.cancel('PG42');
select pg_temp.book('PG43', 'PG-341', 75, '49 Invented Lane', 'A');
select pg_temp.sync() is not null as rebooked_d \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
select pg_temp.roots('{"PG41": 0, "PG43": 0}') is not null as read_d2 \gset
select pg_temp.next_run(true);
do $$ begin
  assert pg_temp.page('PG41') = '673401:office:office choice:booked for an install no longer booked', 'D: the tap stays overruled: ' || pg_temp.page('PG41');
  assert pg_temp.flags('PG41') = 'overruled 673401 on day -', 'D: ' || pg_temp.flags('PG41');
  -- Both jobs of the customer are offered both accepted proposals: the overruled tap holds nothing.
  assert pg_temp.offers('PG43') = 'possible:673401,673402', 'D: the attic booked again by hand is offered the attic proposal: ' || pg_temp.offers('PG43');
  assert pg_temp.offers('PG41') = 'possible:673401,673402', 'D: so is the crawl space job: ' || pg_temp.offers('PG41');
  assert pg_temp.jobs_row('PG41') = '- asks' and pg_temp.jobs_row('PG43') = '- asks', 'D: both ask: ' || pg_temp.jobs_row('PG41') || ' ; ' || pg_temp.jobs_row('PG43');
  -- The office uses it for the attic: never "already on another job".
  assert pg_temp.tap('PG43', 673401) = 'saved', 'D: used for the attic booked again: ' || pg_temp.tap('PG43', 673401);
  assert pg_temp.state('PG43') = '673401:office:counted | 4510.00 | ' || current_setting('px.sample_scope'), 'D: the attic counts it, its crew reads its scope: ' || pg_temp.state('PG43');
  assert pg_temp.listed('PG41') = '673401:office:listed' and pg_temp.scope('PG41', 'B') = '(none)', 'D: the crawl space keeps the tap listed, not counted: ' || pg_temp.state('PG41');
  assert pg_temp.offers('PG41') = 'possible:673402', 'D: and is offered the rest: ' || pg_temp.offers('PG41');
  assert pg_temp.tap('PG41', 673401) ~ ('^23505: .*the job of ' || to_char(current_date + 75, 'Dy, FMMon FMDD')),
    'D: a tap of it on the crawl space job now names the attic''s day: ' || pg_temp.tap('PG41', 673401);
  assert pg_temp.tap('PG41', 673402) = 'saved', 'D: the crawl space proposal used for the crawl space job';
  assert pg_temp.jobs_row('PG41') = '1200.00' and pg_temp.scope('PG41', 'B') = current_setting('px.crawl_scope'), 'D: ' || pg_temp.state('PG41');
  assert pg_temp.counted_once(), 'D: counted once';
  assert pg_temp.rows_md5() = current_setting('px.rows'), 'D: no quote, appointment, job or booking changed by the proposals';
end $$;

-- ---------------------------------------------------------------------------
-- E. The only accepted proposal: its overruled tap alone on the crawl space job, the attic cancelled
-- ---------------------------------------------------------------------------
update serviceminder_proposal_sync set roots_read_from = null, roots_failures = 0 where source = 'serviceminder';
select pg_temp.book('PG51', 'PG-351', 25, '51 Invented Lane', 'A');
select pg_temp.book('PG52', 'PG-351', 4, '51 Invented Lane', 'B', 'Crawl Space');
select pg_temp.sync() is not null as booked_e \gset
select pg_temp.apply(jsonb_build_array(pg_temp.pr(673501, 'PG-351', current_date - 9, pg_temp.sample()))) is not null as saved_e \gset
select pg_temp.next_run(false);
do $$ begin
  assert pg_temp.tap('PG52', 673501) = 'saved', 'E: the office taps it on the crawl space job';
end $$;
select pg_temp.roots('{"PG51": 673501, "PG52": 0}') is not null as read_e \gset
select pg_temp.next_run(true);
select pg_temp.cancel('PG51');
select pg_temp.sync() is not null as cancelled_e \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
select pg_temp.roots('{"PG52": 0}') is not null as read_e2 \gset
select pg_temp.next_run(true);
do $$ begin
  assert pg_temp.page('PG52') = '673501:office:office choice:booked for an install no longer booked', 'E: ' || pg_temp.page('PG52');
  assert pg_temp.offers('PG52') = 'possible:673501', 'E: the crawl space job is offered it: ' || pg_temp.offers('PG52');
  assert pg_temp.jobs_row('PG52') = '- asks', 'E: the Jobs list asks: ' || pg_temp.jobs_row('PG52');
  assert pg_temp.scope('PG52', 'B') = '(none)', 'E: nothing on Crew B''s card yet';
  assert pg_temp.tap('PG52', 673501) = 'saved', 'E: Use for this job';
  assert pg_temp.page('PG52') = '673501:office:office choice' and (select count(*) from serviceminder_job_choices where contact_id = 'PG-351') = 1,
    'E: the new tap took the overruled one''s place: ' || pg_temp.page('PG52');
  assert pg_temp.listed('PG52') = '673501:office:counted' and pg_temp.jobs_row('PG52') = '4510.00' and pg_temp.scope('PG52', 'B') = current_setting('px.sample_scope'),
    'E: counted, and on Crew B''s card: ' || pg_temp.listed('PG52') || ' ' || pg_temp.jobs_row('PG52') || ' ' || pg_temp.scope('PG52', 'B');
  assert pg_temp.rows_md5() = current_setting('px.rows'), 'E: no quote, appointment, job or booking changed by the proposals';
end $$;

-- ---------------------------------------------------------------------------
-- F. Words that give work free count as money only in their money sense
-- ---------------------------------------------------------------------------
-- Each customer: the attic install booked from the sample (Crew A), and an accepted change order of one
-- line under the work's own part.
update serviceminder_proposal_sync set roots_read_from = now() - interval '1 day', roots_failures = 0 where source = 'serviceminder';
select pg_temp.book('PG61', 'PG-361', 3, '61 Invented Lane', 'A');
select pg_temp.book('PG62', 'PG-362', 3, '62 Invented Lane', 'A');
select pg_temp.book('PG63', 'PG-363', 3, '63 Invented Lane', 'A');
select pg_temp.book('PG64', 'PG-364', 3, '64 Invented Lane', 'A');
select pg_temp.book('PG65', 'PG-365', 3, '65 Invented Lane', 'A');
select pg_temp.book('PG66', 'PG-366', 3, '66 Invented Lane', 'A');
select pg_temp.book('PG67', 'PG-367', 3, '67 Invented Lane', 'A');
select pg_temp.sync() is not null as booked_f \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
select pg_temp.apply(jsonb_build_array(
  -- The customer gave the removal up: taken off.
  pg_temp.pr(673601, 'PG-361', current_date - 10, pg_temp.sample()),
  pg_temp.pr(673602, 'PG-361', current_date - 2, pg_temp.one('Insulation Removal and Disposal', -1600.00, 'Homeowner waived the removal of the old insulation 1050SQFT'), '{"change_order_for": 673601}'),
  -- "on the house" names where the work is: taken off.
  pg_temp.pr(673611, 'PG-362', current_date - 10, pg_temp.sample()),
  pg_temp.pr(673612, 'PG-362', current_date - 2, pg_temp.one('Closed Cell 2" LP', -600.00, 'Basement rim joists on the house side of the garage removed 130LNFT'), '{"change_order_for": 673611}'),
  -- Words that waive the money: the crew keeps the work.
  pg_temp.pr(673621, 'PG-363', current_date - 10, pg_temp.sample()),
  pg_temp.pr(673622, 'PG-363', current_date - 2, pg_temp.one('Insulation Removal and Disposal', -1600.00, 'Removal fee waived'), '{"change_order_for": 673621}'),
  pg_temp.pr(673631, 'PG-364', current_date - 10, pg_temp.sample()),
  pg_temp.pr(673632, 'PG-364', current_date - 2, pg_temp.one('Home Air Sealing', -1850.00, 'Waived the charge for the air sealing'), '{"change_order_for": 673631}'),
  pg_temp.pr(673641, 'PG-365', current_date - 10, pg_temp.sample()),
  pg_temp.pr(673642, 'PG-365', current_date - 2, pg_temp.one('Home Air Sealing', -1850.00, 'Waived per office'), '{"change_order_for": 673641}'),
  pg_temp.pr(673651, 'PG-366', current_date - 10, pg_temp.sample()),
  pg_temp.pr(673652, 'PG-366', current_date - 2, pg_temp.one('Home Air Sealing', -1850.00, 'On the house'), '{"change_order_for": 673651}'),
  -- The customer waived the air sealing (no size words, the exact amount): taken off.
  pg_temp.pr(673661, 'PG-367', current_date - 10, pg_temp.sample()),
  pg_temp.pr(673662, 'PG-367', current_date - 2, pg_temp.one('Home Air Sealing', -1850.00, 'Customer waived the air sealing'), '{"change_order_for": 673661}')))
  is not null as saved_f \gset
select pg_temp.roots('{"PG61": 673601, "PG62": 673611, "PG63": 673621, "PG64": 673631, "PG65": 673641, "PG66": 673651, "PG67": 673661}') is not null as read_f \gset
select pg_temp.next_run(true);
do $$ begin
  assert pg_temp.jobs_row('PG61') = '2910.00', 'F: the owner''s total less the removal: ' || pg_temp.jobs_row('PG61');
  assert pg_temp.scope('PG61') = replace(current_setting('px.sample_scope'), 'Insulation Removal and Disposal Remove and dispose of the old attic insulation 1050SQFT | ', '')
                                  || ' | Taken off: Insulation Removal and Disposal Homeowner waived the removal of the old insulation 1050SQFT',
    'F: "Homeowner waived the removal": the removal is taken off the crew''s card: ' || pg_temp.scope('PG61');
  assert pg_temp.jobs_row('PG62') = '3910.00', 'F: ' || pg_temp.jobs_row('PG62');
  assert pg_temp.scope('PG62') = replace(current_setting('px.sample_scope'), 'Closed Cell 2" LP Closed cell foam on the basement rim joists 130LNFT | ', '')
                                  || ' | Taken off: Closed Cell 2" LP Basement rim joists on the house side of the garage removed 130LNFT',
    'F: "on the house side": the rim joists are taken off the crew''s card: ' || pg_temp.scope('PG62');
  assert pg_temp.jobs_row('PG63') = '2910.00' and pg_temp.scope('PG63') = current_setting('px.sample_scope'),
    'F: "Removal fee waived": money, the crew keeps the removal: ' || pg_temp.scope('PG63');
  assert pg_temp.jobs_row('PG64') = '2660.00' and pg_temp.scope('PG64') = current_setting('px.sample_scope'),
    'F: "Waived the charge for the air sealing": money: ' || pg_temp.scope('PG64');
  assert pg_temp.scope('PG65') = current_setting('px.sample_scope'), 'F: "Waived per office": money: ' || pg_temp.scope('PG65');
  assert pg_temp.scope('PG66') = current_setting('px.sample_scope'), 'F: "On the house": money: ' || pg_temp.scope('PG66');
  assert pg_temp.scope('PG67') = replace(current_setting('px.sample_scope'), 'Home Air Sealing | ', '') || ' | Taken off: Home Air Sealing Customer waived the air sealing',
    'F: "Customer waived the air sealing": taken off: ' || pg_temp.scope('PG67');
  assert pg_temp.rows_md5() = current_setting('px.rows'), 'F: no quote, appointment, job or booking changed by the proposals';
end $$;

-- ---------------------------------------------------------------------------
-- G. A day ServiceMinder adds to the tapped job itself, later cancelled, never overrules the tap
-- ---------------------------------------------------------------------------
-- PG-371: the crawl space booked by hand (PG71, day 3, Crew B); the attic ServiceMinder booked from
-- 673701 (PG72, day 30, Crew A). Before a whole read, the office taps the crawl space proposal 673702 on
-- the crawl space job; ServiceMinder then adds a second crawl space day from it (PG73, day 4, Crew B).
update serviceminder_proposal_sync set roots_read_from = null, roots_failures = 0 where source = 'serviceminder';
select pg_temp.book('PG71', 'PG-371', 3, '71 Invented Lane', 'B');
select pg_temp.book('PG72', 'PG-371', 30, '71 Invented Lane', 'A');
select pg_temp.sync() is not null as booked_g \gset
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(673701, 'PG-371', current_date - 10, pg_temp.sample()),
  pg_temp.pr(673702, 'PG-371', current_date - 8, pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT')))) is not null as saved_g \gset
select pg_temp.next_run(false);
do $$ begin
  assert pg_temp.tap('PG71', 673702) = 'saved', 'G: the office taps the crawl space proposal on the crawl space job';
end $$;
select pg_temp.book('PG73', 'PG-371', 4, '71 Invented Lane', 'B');
select pg_temp.sync() is not null as booked_g2 \gset
select pg_temp.roots('{"PG71": 0, "PG72": 673701, "PG73": 673702}') is not null as read_g \gset
select pg_temp.next_run(true);
do $$ begin
  assert pg_temp.job_of('PG73') = pg_temp.job_of('PG71'), 'G: the second crawl space day is on the crawl space job';
  assert pg_temp.listed('PG71') = '673702:root:counted' and pg_temp.page('PG71') = '673702:root:office choice', 'G: they agree: ' || pg_temp.page('PG71');
end $$;
-- The second day is not needed after all: ServiceMinder cancels it.
select pg_temp.cancel('PG73');
select pg_temp.sync() is not null as cancelled_g \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
select pg_temp.roots('{"PG71": 0, "PG72": 673701}') is not null as read_g2 \gset
select pg_temp.next_run(true);
do $$ begin
  assert pg_temp.page('PG71') = '673702:office:office choice' and pg_temp.flags('PG71') = 'overruled - on day -',
    'G: the office''s tap stands, never overruled by its own job''s cancelled day: ' || pg_temp.page('PG71') || ' ' || pg_temp.flags('PG71');
  assert pg_temp.listed('PG71') = '673702:office:counted' and pg_temp.jobs_row('PG71') = '1200.00' and pg_temp.scope('PG71', 'B') = current_setting('px.crawl_scope'),
    'G: counted, on Crew B''s card: ' || pg_temp.listed('PG71') || ' ' || pg_temp.jobs_row('PG71') || ' ' || pg_temp.scope('PG71', 'B');
  assert pg_temp.state('PG72') = '673701:root:counted | 4510.00 | ' || current_setting('px.sample_scope'), 'G: the attic: ' || pg_temp.state('PG72');
  assert pg_temp.rows_md5() = current_setting('px.rows'), 'G: no quote, appointment, job or booking changed by the proposals';
end $$;

-- The update finishes (frees the lock) as the server does.
set role service_role;
select appointment_sync_finish(current_setting('px.run')::uuid, '{"status": "ok", "via": "download", "complete": true, "counts": {}}') as done \gset
reset role;
delete from app_settings where key = 'schedule.source';
\echo '  ok'

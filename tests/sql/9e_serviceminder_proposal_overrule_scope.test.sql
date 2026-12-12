-- ServiceMinder's record overrules only the tap R5 would have refused, and for good; a change order's
-- copied take-off line is a take-off (20261210000001_serviceminder_proposals_fixes.sql).
-- A tap is overruled only when ServiceMinder's record names its proposal on a booking of the customer
-- whose link Koala did not know when the office tapped (serviceminder_job_choices.unknown_bookings: a
-- tap R5 would have refused had Koala known). Then it stays overruled whatever becomes of that booking.
--   A. A tap made while every link was read (the install booked by hand, ServiceMinder naming none),
--      then ServiceMinder books another appointment from the same proposal (a second phase, Crew B, day
--      40): R4, not an overrule. The proposal is listed on both jobs, its scope is on both crews'
--      cards, and it counts once, on the earliest (the install, started or not). Use for this job
--      again on the install changes nothing.
--   B. A tap made while the appointment list could not be read is overruled once a read names it on the
--      customer's other install; the office uses the crawl space proposal there. ServiceMinder then
--      cancels that install: the tap stays overruled (listed, not counted, nothing on the crawl space
--      crew's card), the page says the install it was booked for is no longer booked, and the Jobs list
--      keeps 1,200.00. Booked again from it, the new install counts it; the crawl space stays as it was.
--      With the install gone, the overruled tap holds nothing: the proposal is offered again (9f); the
--      office's Remove leaves it offered, and a new tap of it on the same job takes the place of the
--      overruled one.
--   C. A change order that takes work off by copying the work's own line (part, amount and words) is a
--      take-off whatever those words say ("formaldehyde-free", "Dust-free", "(formaldehyde free)",
--      "at no extra charge"); words that give the work free ("free of charge", "for free", "free for this
--      customer", "Free") on a line of their own are money: the crew keeps the work.
-- Driven through the real paths, as an update and the office do them. No quote, appointment, job or
-- booking row changes from the proposals (md5). Made-up customers, streets and 555 numbers. Every id
-- here is new: bookings PFxx on a source of their own (serviceminder.pf9e), customers PF-2xx,
-- proposals 6720xx to 6729xx.

\set office '00000000-0000-0000-0000-0000000ee101'
\set crewa  '00000000-0000-0000-0000-0000000ee102'
\set crewb  '00000000-0000-0000-0000-0000000ee103'
insert into auth.users (id) values (:'office'), (:'crewa'), (:'crewb');
insert into profiles (id, role, full_name) values
  (:'office', 'office', 'Office PF9E'), (:'crewa', 'crew', 'Crew Lead PF9E-A'), (:'crewb', 'crew', 'Crew Lead PF9E-B');
insert into crews (id, name, size, blended_hourly_cost) values
  ('ee100000-0000-0000-0000-00000000000a', 'Crew PF9E-A', 2, 35), ('ee100000-0000-0000-0000-00000000000b', 'Crew PF9E-B', 2, 35);
insert into crew_members (crew_id, profile_id, is_lead) values
  ('ee100000-0000-0000-0000-00000000000a', :'crewa', true), ('ee100000-0000-0000-0000-00000000000b', :'crewb', true);
insert into app_settings (key, value) values ('schedule.source', '"serviceminder"') on conflict (key) do update set value = excluded.value;
select set_config('px.source', 'serviceminder.pf9e', false), set_config('px.office', :'office', false),
       set_config('px.crewa', :'crewa', false), set_config('px.crewb', :'crewb', false),
       set_config('px.crew_a_id', 'ee100000-0000-0000-0000-00000000000a', false),
       set_config('px.crew_b_id', 'ee100000-0000-0000-0000-00000000000b', false) \gset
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
           || case when coalesce((to_jsonb(l)->>'overruled')::boolean, l.overruled_on is not null)
                   then ':booked for ' || coalesce('day ' || (l.overruled_on_day - current_date), 'an install no longer booked') else '' end,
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

-- ---------------------------------------------------------------------------
-- A. A tap made with every link read, then ServiceMinder books another appointment from it: R4
-- ---------------------------------------------------------------------------
-- PF-201: an install booked by hand today (PF01, Crew A); PF-203: one booked by hand in 3 days (PF03,
-- Crew A). Read: both name none. The office taps each customer's accepted proposal; Crew A starts
-- PF01.
update serviceminder_proposal_sync set roots_read_from = now() - interval '1 day', roots_failures = 0 where source = 'serviceminder';
select pg_temp.book('PF01', 'PF-201', 0, '21 Invented Lane', 'A');
select pg_temp.book('PF03', 'PF-203', 3, '23 Invented Lane', 'A');
select pg_temp.sync() is not null as booked_a \gset
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(672001, 'PF-201', current_date - 10, pg_temp.sample()),
  pg_temp.pr(672301, 'PF-203', current_date - 10, pg_temp.sample()))) is not null as saved_a \gset
select pg_temp.roots('{"PF01": 0, "PF03": 0}') is not null as read_a \gset
select pg_temp.next_run(true);
do $$ begin
  assert serviceminder_links_read(), 'A: the links are read';
  assert pg_temp.offers('PF01') = 'possible:672001' and pg_temp.offers('PF03') = 'possible:672301', 'A: both ask';
  assert pg_temp.tap('PF01', 672001) = 'saved', 'A: the office taps the install''s proposal';
  assert pg_temp.tap('PF03', 672301) = 'saved', 'A: and the other customer''s';
end $$;
select pg_temp.crew('PF01', false);
do $$ begin
  assert (select status::text from jobs where id = pg_temp.job_of('PF01')) = 'in_progress', 'A: Crew A started the install';
  assert pg_temp.state('PF01') = '672001:office:counted | 4510.00 | ' || current_setting('px.sample_scope'), 'A: the install: ' || pg_temp.state('PF01');
end $$;
-- Weeks later the office books a second phase from the same proposal in ServiceMinder (Crew B, day 40):
-- its RootProposalId is that proposal. Koala makes it a job of its own.
select pg_temp.book('PF02', 'PF-201', 40, '21 Invented Lane', 'B');
select pg_temp.book('PF04', 'PF-203', 40, '23 Invented Lane', 'B');
select pg_temp.sync() is not null as booked_a2 \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
select pg_temp.roots('{"PF01": 0, "PF02": 672001, "PF03": 0, "PF04": 672301}') is not null as read_a2 \gset
select pg_temp.next_run(true);
do $$ begin
  assert pg_temp.job_of('PF01') <> pg_temp.job_of('PF02') and pg_temp.job_of('PF03') <> pg_temp.job_of('PF04'), 'A: the second phases are jobs of their own';
  -- Started install: the office's tap stands; it counts here, the earliest.
  assert pg_temp.listed('PF01') = '672001:office:counted' and pg_temp.jobs_row('PF01') = '4510.00',
    'A: the started install keeps the office''s tap, counted: ' || pg_temp.listed('PF01') || ' ' || pg_temp.jobs_row('PF01');
  assert pg_temp.scope('PF01', 'A') = current_setting('px.sample_scope'), 'A: Crew A''s card keeps the scope: ' || pg_temp.scope('PF01', 'A');
  assert pg_temp.page('PF01') = '672001:office:office choice', 'A: nothing overruled on the install: ' || pg_temp.page('PF01');
  assert pg_temp.flags('PF01') = 'overruled - on day -', 'A: the Jobs list flags nothing: ' || pg_temp.flags('PF01');
  -- The second phase: listed, counted on the install (R4), its scope on Crew B's card.
  assert pg_temp.listed('PF02') = '672001:root:elsewhere' and pg_temp.jobs_row('PF02') = '-',
    'A: the second phase lists it, counted on the install: ' || pg_temp.listed('PF02') || ' ' || pg_temp.jobs_row('PF02');
  assert pg_temp.scope('PF02', 'B') = current_setting('px.sample_scope'), 'A: Crew B''s card carries the scope: ' || pg_temp.scope('PF02', 'B');
  -- Not started: the same.
  assert pg_temp.listed('PF03') = '672301:office:counted' and pg_temp.jobs_row('PF03') = '4510.00'
     and pg_temp.scope('PF03', 'A') = current_setting('px.sample_scope'), 'A: the install of day 3: ' || pg_temp.state('PF03');
  assert pg_temp.listed('PF04') = '672301:root:elsewhere' and pg_temp.scope('PF04', 'B') = current_setting('px.sample_scope'),
    'A: its second phase: ' || pg_temp.listed('PF04') || ' ' || pg_temp.scope('PF04', 'B');
  assert pg_temp.counted_once(), 'A: counted once';
  assert pg_temp.tap('PF01', 672001) = 'already', 'A: Use for this job again on the install: already: ' || pg_temp.tap('PF01', 672001);
  assert pg_temp.rows_md5() = current_setting('px.rows'), 'A: no quote, appointment, job or booking changed by the proposals';
  assert (select to_jsonb(c)->'unknown_bookings' from serviceminder_job_choices c where c.proposal_id = 672001) = '[]'::jsonb,
    'A: every link of the customer was known when the office tapped (kept with the tap)';
end $$;

-- ---------------------------------------------------------------------------
-- B. An overruled tap stays overruled when ServiceMinder cancels the install it was booked for
-- ---------------------------------------------------------------------------
-- Production's shape: no whole read of the list ever, and the first update's read of it fails.
-- PF-211: the crawl space booked by hand (PF12, day 3, Crew B); the attic install ServiceMinder booked
-- from 672101 (PF11, day 30, Crew A); the crawl space proposal 672102 on no job.
update serviceminder_proposal_sync set roots_read_from = null, roots_failures = 0 where source = 'serviceminder';
select pg_temp.book('PF12', 'PF-211', 3, '31 Invented Lane', 'B');
select pg_temp.book('PF11', 'PF-211', 30, '31 Invented Lane', 'A');
-- PF-221 (the same, to Remove and use again) and PF-231 (the same, to tap again).
select pg_temp.book('PF22', 'PF-221', 4, '33 Invented Lane', 'B');
select pg_temp.book('PF21', 'PF-221', 31, '33 Invented Lane', 'A');
select pg_temp.book('PF32', 'PF-231', 5, '35 Invented Lane', 'B');
select pg_temp.book('PF31', 'PF-231', 32, '35 Invented Lane', 'A');
select pg_temp.sync() is not null as booked_b \gset
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(672101, 'PF-211', current_date - 10, pg_temp.sample()),
  pg_temp.pr(672102, 'PF-211', current_date - 8, pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT')),
  pg_temp.pr(672201, 'PF-221', current_date - 10, pg_temp.sample()),
  pg_temp.pr(672401, 'PF-231', current_date - 10, pg_temp.sample()))) is not null as saved_b \gset
select pg_temp.next_run(false);
do $$ begin
  assert not serviceminder_links_read(), 'B: the first read of the list failed';
  assert pg_temp.tap('PF12', 672101) = 'saved', 'B: the office taps the attic proposal on the crawl space job';
  assert pg_temp.tap('PF22', 672201) = 'saved', 'B: and on PF-221''s';
  assert pg_temp.tap('PF32', 672401) = 'saved', 'B: and on PF-231''s';
end $$;
select pg_temp.roots('{"PF11": 672101, "PF12": 0, "PF21": 672201, "PF22": 0, "PF31": 672401, "PF32": 0}') is not null as read_b \gset
select pg_temp.next_run(true);
do $$ begin
  assert pg_temp.page('PF12') = '672101:office:office choice:booked for day 30', 'B: ServiceMinder''s record wins: ' || pg_temp.page('PF12');
  assert pg_temp.tap('PF12', 672102) = 'saved', 'B: the office uses the crawl space proposal for the crawl space job, as the job asks';
  assert pg_temp.listed('PF12') = '672101:office:listed,672102:office:counted' and pg_temp.jobs_row('PF12') = '1200.00'
     and pg_temp.scope('PF12', 'B') = 'Closed Cell 2" LP Crawl space walls 210SQFT', 'B: the crawl space job: ' || pg_temp.state('PF12');
end $$;
-- The customers postpone their attics: ServiceMinder cancels them; the next update reads the list.
select pg_temp.cancel('PF11');
select pg_temp.cancel('PF21');
select pg_temp.cancel('PF31');
select pg_temp.sync() is not null as cancelled_b \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
select pg_temp.roots('{"PF12": 0, "PF22": 0, "PF32": 0}') is not null as read_b2 \gset
select pg_temp.next_run(true);
do $$ begin
  assert (select j.status::text from jobs j where j.id = (select b.job_id from job_bookings b where b.appointment_id = pg_temp.booking('PF11'))) = 'cancelled',
    'B: the attic job is cancelled';
  assert pg_temp.listed('PF12') = '672101:office:listed,672102:office:counted' and pg_temp.jobs_row('PF12') = '1200.00',
    'B: the tap stays overruled: listed, not counted; the crawl space job keeps 1,200.00: ' || pg_temp.listed('PF12') || ' ' || pg_temp.jobs_row('PF12');
  assert pg_temp.scope('PF12', 'B') = 'Closed Cell 2" LP Crawl space walls 210SQFT',
    'B: Crew B''s card never carries the cancelled attic''s scope: ' || pg_temp.scope('PF12', 'B');
  assert pg_temp.page('PF12') = '672101:office:office choice:booked for an install no longer booked, 672102:office:office choice',
    'B: the page says the install it was booked for is no longer booked: ' || pg_temp.page('PF12');
  assert pg_temp.flags('PF12') = 'overruled 672101 on day -', 'B: the Jobs list still flags it: ' || pg_temp.flags('PF12');
  -- The overruled tap holds nothing (9f): with the attic install gone, its proposal is on no job and
  -- the customer's jobs are offered it.
  assert pg_temp.offers('PF12') = 'also:672101', 'B: the attic proposal is offered again (also): ' || pg_temp.offers('PF12');
  -- PF-221: the overruled tap alone: listed, out of scope; the job asks, offered the proposal.
  assert pg_temp.listed('PF22') = '672201:office:listed' and pg_temp.jobs_row('PF22') = '- asks' and pg_temp.offers('PF22') = 'possible:672201' and pg_temp.scope('PF22', 'B') = '(none)',
    'B: PF-221''s crawl space: ' || pg_temp.listed('PF22') || ' ' || pg_temp.jobs_row('PF22') || ' ' || pg_temp.scope('PF22', 'B');
  assert pg_temp.counted_once(), 'B: counted once';
  assert pg_temp.rows_md5() = current_setting('px.rows'), 'B: no quote, appointment, job or booking changed by the proposals';
  assert (select to_jsonb(c)->'unknown_bookings' from serviceminder_job_choices c where c.proposal_id = 672101) = to_jsonb(array[pg_temp.booking('PF11')]),
    'B: the attic''s link was not known when the office tapped (kept with the tap)';
end $$;
-- PF-221: the office removes its tap; with the attic gone the proposal is on no job: offered, and used.
select pg_temp.remove('PF22', 672201) is not null as removed_b \gset
do $$ begin
  assert pg_temp.page('PF22') = '(none)' and pg_temp.offers('PF22') = 'possible:672201', 'B: removed, offered: ' || pg_temp.page('PF22') || ' ' || pg_temp.offers('PF22');
  assert pg_temp.tap('PF22', 672201) = 'saved', 'B: used for the crawl space job';
  assert pg_temp.listed('PF22') = '672201:office:counted' and pg_temp.jobs_row('PF22') = '4510.00'
     and pg_temp.scope('PF22', 'B') = current_setting('px.sample_scope'), 'B: ' || pg_temp.listed('PF22') || ' ' || pg_temp.scope('PF22', 'B');
end $$;
-- PF-231: the office taps it again on the same job: the new tap takes the overruled one's place.
do $$ begin
  assert pg_temp.tap('PF32', 672401) = 'saved', 'B: tapped again on the crawl space job, the attic gone';
  assert pg_temp.page('PF32') = '672401:office:office choice', 'B: one choice, not overruled: ' || pg_temp.page('PF32');
  assert (select count(*) from serviceminder_job_choices where contact_id = 'PF-231') = 1, 'B: the overruled tap is gone';
  assert pg_temp.listed('PF32') = '672401:office:counted' and pg_temp.jobs_row('PF32') = '4510.00'
     and pg_temp.scope('PF32', 'B') = current_setting('px.sample_scope'), 'B: ' || pg_temp.listed('PF32') || ' ' || pg_temp.scope('PF32', 'B');
end $$;
-- PF-211: the attic is booked again from 672101 (PF13, day 45, Crew A).
select pg_temp.book('PF13', 'PF-211', 45, '31 Invented Lane', 'A');
select pg_temp.sync() is not null as rebooked_b \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
select pg_temp.roots('{"PF12": 0, "PF13": 672101}') is not null as read_b3 \gset
select pg_temp.next_run(true);
do $$ begin
  assert pg_temp.state('PF13') = '672101:root:counted | 4510.00 | ' || current_setting('px.sample_scope'), 'B: the attic again counts it: ' || pg_temp.state('PF13');
  assert pg_temp.listed('PF12') = '672101:office:listed,672102:office:counted' and pg_temp.jobs_row('PF12') = '1200.00'
     and pg_temp.scope('PF12', 'B') = 'Closed Cell 2" LP Crawl space walls 210SQFT', 'B: the crawl space as it was: ' || pg_temp.state('PF12');
  assert pg_temp.page('PF12') = '672101:office:office choice:booked for day 45, 672102:office:office choice', 'B: ' || pg_temp.page('PF12');
  assert pg_temp.counted_once(), 'B: counted once';
  assert pg_temp.rows_md5() = current_setting('px.rows'), 'B: no quote, appointment, job or booking changed by the proposals';
end $$;

-- ---------------------------------------------------------------------------
-- C. A change order that copies the work's own line takes it off, whatever its words
-- ---------------------------------------------------------------------------
update serviceminder_proposal_sync set roots_read_from = now() - interval '1 day', roots_failures = 0 where source = 'serviceminder';
create function pg_temp.lines(p_fiber text, p_removal text) returns jsonb language sql as $$
  select jsonb_build_array(
    pg_temp.ln(0, 'Residential Retrofit', 0.00),
    pg_temp.ln(1, 'Fiberglass', 2700.00, p_fiber),
    pg_temp.ln(2, 'Insulation Removal and Disposal', 1600.00, p_removal),
    pg_temp.ln(3, 'Home Air Sealing', 1850.00),
    pg_temp.ln(4, 'Sales', 60.00, 'Baffle attic space at the eaves'),
    pg_temp.ln(5, 'Closed Cell 2" LP', 600.00, 'Closed cell foam on the basement rim joists 130LNFT'),
    pg_temp.ln(6, 'Closed Cell 2" LP', 1200.00, 'Closed cell foam on the crawl space walls 210SQFT'),
    pg_temp.ln(7, 'Air Seal Rebate', -900.00, '20% Reduction'),
    pg_temp.ln(8, 'R-30 Rebate', -1100.00),
    pg_temp.ln(9, 'Rim Joist Rebate', -200.00),
    pg_temp.ln(10, 'Foundation Wall Rebate', -600.00),
    pg_temp.ln(11, 'Sales', -700.00, 'Bonus Rebate (Valid Until 12/31)'))
$$;
select set_config('px.rest', 'Home Air Sealing | Sales Baffle attic space at the eaves | Closed Cell 2" LP Closed cell foam on the basement rim joists 130LNFT | Closed Cell 2" LP Closed cell foam on the crawl space walls 210SQFT', false) \gset
select pg_temp.book('PF41', 'PF-241', 10, '41 Invented Court', 'A');
select pg_temp.book('PF42', 'PF-242', 11, '42 Invented Court', 'A');
select pg_temp.book('PF43', 'PF-243', 12, '43 Invented Court', 'A');
select pg_temp.book('PF44', 'PF-244', 13, '44 Invented Court', 'A');
select pg_temp.book('PF45', 'PF-245', 14, '45 Invented Court', 'A');
select pg_temp.book('PF46', 'PF-246', 15, '46 Invented Court', 'A');
select pg_temp.book('PF47', 'PF-247', 16, '47 Invented Court', 'A');
select pg_temp.sync() is not null as booked_c \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
select pg_temp.apply(jsonb_build_array(
  -- The customer drops the attic: the fiberglass and the removal, lines copied with the minus sign.
  pg_temp.pr(672501, 'PF-241', current_date - 20, pg_temp.lines('Install formaldehyde-free fiberglass blown-in to R-49 1050SQFT', 'Dust-free vacuum removal of the old attic insulation 1050SQFT')),
  pg_temp.pr(672502, 'PF-241', current_date - 2, jsonb_build_array(
     pg_temp.ln(0, 'Fiberglass', -2700.00, 'Install formaldehyde-free fiberglass blown-in to R-49 1050SQFT'),
     pg_temp.ln(1, 'Insulation Removal and Disposal', -1600.00, 'Dust-free vacuum removal of the old attic insulation 1050SQFT')), '{"change_order_for": 672501}'),
  pg_temp.pr(672601, 'PF-242', current_date - 20, pg_temp.lines('Install fiberglass blown-in to R-49 1050SQFT (formaldehyde free)', 'Remove and dispose of the old attic insulation 1050SQFT')),
  pg_temp.pr(672602, 'PF-242', current_date - 2, pg_temp.one('Fiberglass', -2700.00, 'Install fiberglass blown-in to R-49 1050SQFT (formaldehyde free)'), '{"change_order_for": 672601}'),
  -- The work's own words say "at no extra charge": copied, the line is a take-off.
  pg_temp.pr(672701, 'PF-243', current_date - 20, jsonb_build_array(
     pg_temp.ln(0, 'Fiberglass', 2700.00, 'Attic 1050SQFT'),
     pg_temp.ln(1, 'Home Air Sealing', 1850.00, 'Seal the top plates; attic hatch weatherstripped at no extra charge'))),
  pg_temp.pr(672702, 'PF-243', current_date - 2, pg_temp.one('Home Air Sealing', -1850.00, 'Seal the top plates; attic hatch weatherstripped at no extra charge'), '{"change_order_for": 672701}'),
  -- Words of their own that give the work free: money, the crew keeps the air sealing.
  pg_temp.pr(672801, 'PF-244', current_date - 20, pg_temp.sample()),
  pg_temp.pr(672802, 'PF-244', current_date - 2, pg_temp.one('Home Air Sealing', -1850.00, 'Air sealing free of charge'), '{"change_order_for": 672801}'),
  pg_temp.pr(672901, 'PF-245', current_date - 20, pg_temp.sample()),
  pg_temp.pr(672902, 'PF-245', current_date - 2, pg_temp.one('Home Air Sealing', -1850.00, 'Doing the air sealing for free'), '{"change_order_for": 672901}'),
  pg_temp.pr(672911, 'PF-246', current_date - 20, pg_temp.sample()),
  pg_temp.pr(672912, 'PF-246', current_date - 2, pg_temp.one('Home Air Sealing', -1850.00, 'Air sealing free for this customer'), '{"change_order_for": 672911}'),
  pg_temp.pr(672921, 'PF-247', current_date - 20, pg_temp.sample()),
  pg_temp.pr(672922, 'PF-247', current_date - 2, pg_temp.one('Home Air Sealing', -1850.00, 'Free'), '{"change_order_for": 672921}'))) is not null as saved_c \gset
select pg_temp.roots('{"PF41": 672501, "PF42": 672601, "PF43": 672701, "PF44": 672801, "PF45": 672901, "PF46": 672911, "PF47": 672921}') is not null as read_c \gset
select pg_temp.next_run(true);
do $$ begin
  assert pg_temp.jobs_row('PF41') = '210.00', 'C: the owner''s total: ' || pg_temp.jobs_row('PF41');
  assert pg_temp.scope('PF41') = 'Residential Retrofit | ' || current_setting('px.rest')
       || ' | Taken off: Fiberglass Install formaldehyde-free fiberglass blown-in to R-49 1050SQFT'
       || ' | Taken off: Insulation Removal and Disposal Dust-free vacuum removal of the old attic insulation 1050SQFT',
    'C: "formaldehyde-free", "Dust-free": the attic is taken off the crew''s card: ' || pg_temp.scope('PF41');
  assert pg_temp.jobs_row('PF42') = '1810.00', 'C: the owner''s total: ' || pg_temp.jobs_row('PF42');
  assert pg_temp.scope('PF42') = 'Residential Retrofit | Insulation Removal and Disposal Remove and dispose of the old attic insulation 1050SQFT | '
       || current_setting('px.rest') || ' | Taken off: Fiberglass Install fiberglass blown-in to R-49 1050SQFT (formaldehyde free)',
    'C: "(formaldehyde free)": the fiberglass is taken off: ' || pg_temp.scope('PF42');
  assert pg_temp.jobs_row('PF43') = '2700.00' and pg_temp.scope('PF43') = 'Fiberglass Attic 1050SQFT | Taken off: Home Air Sealing Seal the top plates; attic hatch weatherstripped at no extra charge',
    'C: the work''s own words copied: a take-off: ' || pg_temp.state('PF43');
  assert pg_temp.jobs_row('PF44') = '2660.00' and pg_temp.scope('PF44') = current_setting('px.sample_scope'),
    'C: "free of charge": money, the crew keeps the air sealing: ' || pg_temp.state('PF44');
  assert pg_temp.jobs_row('PF45') = '2660.00' and pg_temp.scope('PF45') = current_setting('px.sample_scope'),
    'C: "for free": money, the crew keeps the air sealing: ' || pg_temp.state('PF45');
  assert pg_temp.scope('PF46') = current_setting('px.sample_scope'), 'C: "free for this customer": money: ' || pg_temp.state('PF46');
  assert pg_temp.scope('PF47') = current_setting('px.sample_scope'), 'C: "Free": money: ' || pg_temp.state('PF47');
  assert pg_temp.rows_md5() = current_setting('px.rows'), 'C: no quote, appointment, job or booking changed by the proposals';
end $$;

-- The update finishes (frees the lock) as the server does.
set role service_role;
select appointment_sync_finish(current_setting('px.run')::uuid, '{"status": "ok", "via": "download", "complete": true, "counts": {}}') as done \gset
reset role;
delete from app_settings where key = 'schedule.source';
\echo '  ok'

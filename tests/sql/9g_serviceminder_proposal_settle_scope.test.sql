-- ServiceMinder's record overrules only the tap it would have refused, as of the first whole read after
-- the tap whose update saved its appointments; a change order's words decide the crew's scope only when
-- they say what happened to the work (20261210000001_serviceminder_proposals_fixes.sql).
--   A. A right tap made while the list could not be read stands when the first whole read lists an
--      install of the customer cancelled BEFORE the tap that ServiceMinder had booked from the proposal
--      (the office booked that install again by hand, and tapped it there): that install could never
--      have made Koala refuse the tap.
--   B. The same with a visit of another kind (a test-out, never a job) booked from the proposal.
--   C. A right tap made while the list could not be read, then ServiceMinder books a second visit from
--      the same proposal before the next whole read, beside the customer's other install (still
--      booked): R4, never an overrule. The tapped job keeps it counted (the earliest) and its crew's
--      scope; the second visit lists it, counted on the tapped job, its scope on its crew's card.
--   D. An update whose appointments were not saved (Koala could not save them, a column changed) reads
--      the list whole: the tap waits. ServiceMinder had moved the install the tap named (cancelled it
--      and booked it again from the same proposal); the next update saves the move and reads the list:
--      ServiceMinder's record overrules the tap there.
--   E. A change order's line that takes the work's whole amount off under the work's own part, with
--      words that are neither about money nor about removing the work ("On us", "Comp", "Covered by the
--      utility program", "Paid by the utility", "Covered under warranty", "Gratis", "Zero cost to
--      customer"): the crew keeps the work and reads the change order's words beside it.
--   F. Words that say the work is removed take it off even beside money words ("Credit - customer
--      removed the air sealing from the job", "Removed from scope (credit)", "Air sealing removed, price
--      adjusted", "Customer declined the air sealing, refund"), as without them.
--   G. A price cut under the work's own part (not its whole amount) is never "Taken off": the work's own
--      words copied at -270.00 are money; "Neighbor savings 1050SQFT" is money; words that say nothing
--      of money nor removal ("Half the attic 525SQFT") are a note beside the work.
-- Driven through the real paths, as an update and the office do them (an update takes the proposals'
-- lock, records its appointments, then its proposals). No quote, appointment, job or booking row
-- changes from the proposals (md5). Made-up customers, streets and 555 numbers. Every id here is new:
-- bookings PHxx on a source of their own (serviceminder.ph9g), customers PH-4xx, proposals 6740xx to
-- 6749xx.

\set office '00000000-0000-0000-0000-0000000f0101'
\set crewa  '00000000-0000-0000-0000-0000000f0102'
\set crewb  '00000000-0000-0000-0000-0000000f0103'
insert into auth.users (id) values (:'office'), (:'crewa'), (:'crewb');
insert into profiles (id, role, full_name) values
  (:'office', 'office', 'Office PH9G'), (:'crewa', 'crew', 'Crew Lead PH9G-A'), (:'crewb', 'crew', 'Crew Lead PH9G-B');
insert into crews (id, name, size, blended_hourly_cost) values
  ('f0100000-0000-0000-0000-00000000000a', 'Crew PH9G-A', 2, 35), ('f0100000-0000-0000-0000-00000000000b', 'Crew PH9G-B', 2, 35);
insert into crew_members (crew_id, profile_id, is_lead) values
  ('f0100000-0000-0000-0000-00000000000a', :'crewa', true), ('f0100000-0000-0000-0000-00000000000b', :'crewb', true);
insert into app_settings (key, value) values ('schedule.source', '"serviceminder"') on conflict (key) do update set value = excluded.value;
select set_config('px.source', 'serviceminder.ph9g', false), set_config('px.office', :'office', false),
       set_config('px.crewa', :'crewa', false), set_config('px.crewb', :'crewb', false),
       set_config('px.crew_a_id', 'f0100000-0000-0000-0000-00000000000a', false),
       set_config('px.crew_b_id', 'f0100000-0000-0000-0000-00000000000b', false) \gset
\ir proposal_links_helpers.psql

select set_config('px.sample_scope', 'Residential Retrofit | Fiberglass Install fiberglass blown-in to R-49 1050SQFT | Insulation Removal and Disposal Remove and dispose of the old attic insulation 1050SQFT | Home Air Sealing | Sales Baffle attic space at the eaves | Closed Cell 2" LP Closed cell foam on the basement rim joists 130LNFT | Closed Cell 2" LP Closed cell foam on the crawl space walls 210SQFT', false) \gset
select set_config('px.crawl_scope', 'Closed Cell 2" LP Crawl space walls 210SQFT', false) \gset

-- One update ends and the next one takes the lock, as the server does: the update takes the proposals'
-- lock, records its appointments (p_appointments: ok, or the error kind of an update that saved none),
-- then its proposals (its read of the appointment list whole, or not).
create function pg_temp.next_run(p_roots_read boolean, p_appointments text default 'ok') returns void language plpgsql as $$
begin
  set local role service_role;
  perform serviceminder_proposals_claim(current_setting('px.run')::uuid, 300);
  perform appointment_sync_finish(current_setting('px.run')::uuid, case when p_appointments = 'ok'
    then '{"status": "ok", "via": "download", "complete": true, "counts": {}}'::jsonb
    else jsonb_build_object('status', 'failed', 'via', 'download', 'complete', true, 'counts', '{}'::jsonb,
                            'error_kind', p_appointments, 'error', 'Koala could not save the update. Nothing was changed.') end);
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
-- choice is on it, and, for an office choice ServiceMinder's record overrules, where ServiceMinder
-- booked it (that job's first day, in days from today; or an install no longer booked).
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
-- A visit of another kind (a test-out: never a job), booked in ServiceMinder.
create function pg_temp.visit(p_ext text, p_contact text, p_day int, p_street text) returns void language sql as $$
  select pg_temp.book(p_ext, p_contact, p_day, p_street, null, 'Blower Door Test-Out', 120);
  update px_file set r = jsonb_set(r, '{kind}', '"other"') where ext = p_ext;
$$;
-- The taps ServiceMinder's record has settled (the first whole read after the tap with its update's
-- appointments saved), of the customer.
create function pg_temp.settled(p_contact text) returns text language sql security definer as $$
  select coalesce(string_agg(case when c.settled_at is null then 'waits' else 'settled' end, ',' order by c.made_at), '(none)')
    from serviceminder_job_choices c where c.contact_id = p_contact
$$;

-- ---------------------------------------------------------------------------
-- A. An install cancelled before the tap never overrules it
-- ---------------------------------------------------------------------------
-- PH-401: the attic install ServiceMinder booked from 674001 (PH01, day 5, Crew A); the crawl space
-- install from 674002 (PH03, day 40, Crew B). The list cannot be read (production's first read).
-- ServiceMinder cancels the attic install; weeks later the office books it again by hand (PH02, day 26).
update serviceminder_proposal_sync set roots_read_from = null, roots_failures = 0 where source = 'serviceminder';
select pg_temp.book('PH01', 'PH-401', 5, '401 Invented Lane', 'A');
select pg_temp.book('PH03', 'PH-401', 40, '401 Invented Lane', 'B');
select pg_temp.sync() is not null as booked_a \gset
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(674001, 'PH-401', current_date - 20, pg_temp.sample()),
  pg_temp.pr(674002, 'PH-401', current_date - 18, pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT')))) is not null as saved_a \gset
select pg_temp.next_run(false);
select pg_temp.cancel('PH01');
select pg_temp.book('PH02', 'PH-401', 26, '401 Invented Lane', 'A');
select pg_temp.sync() is not null as rebooked_a \gset
select pg_temp.next_run(false);
do $$ begin
  assert not serviceminder_links_read(), 'A: the list cannot be read';
  assert pg_temp.job_of('PH02') <> pg_temp.job_of('PH01'), 'A: the attic booked again by hand is a job of its own';
  assert not exists (select 1 from serviceminder_held_bookings h where h.booking_id = pg_temp.booking('PH01')), 'A: the cancelled attic is held by no job';
  assert pg_temp.offers('PH02') = 'possible:674001,674002', 'A: the rebooked attic asks: ' || pg_temp.offers('PH02');
  -- The right tap (R5: an install booked by hand; no live job holds 674001).
  assert pg_temp.tap('PH02', 674001) = 'saved', 'A: the office uses the attic proposal for the attic booked again';
end $$;
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
-- The next update reads the list whole: the cancelled attic is on it, with the proposal it was booked from.
select pg_temp.roots('{"PH01": 674001, "PH02": 0, "PH03": 674002}') is not null as read_a \gset
select pg_temp.next_run(true);
do $$ begin
  assert serviceminder_links_read(), 'A: the list was read whole';
  assert pg_temp.settled('PH-401') = 'settled', 'A: the tap is settled: ' || pg_temp.settled('PH-401');
  assert pg_temp.state('PH02') = '674001:office:counted | 4510.00 | ' || current_setting('px.sample_scope'),
    'A: the attic booked again keeps its sale and its crew''s scope: ' || pg_temp.state('PH02');
  assert pg_temp.page('PH02') = '674001:office:office choice' and pg_temp.flags('PH02') = 'overruled - on day -',
    'A: nothing overruled: ' || pg_temp.page('PH02') || ' ' || pg_temp.flags('PH02');
  assert pg_temp.listed('PH03') = '674002:root:counted' and pg_temp.jobs_row('PH03') = '1200.00' and pg_temp.scope('PH03', 'B') = current_setting('px.crawl_scope'),
    'A: the crawl space as ServiceMinder booked it: ' || pg_temp.state('PH03');
  assert pg_temp.tap('PH02', 674001) = 'already', 'A: a second tap changes nothing';
  assert pg_temp.counted_once(), 'A: counted once';
  assert pg_temp.rows_md5() = current_setting('px.rows'), 'A: no quote, appointment, job or booking changed by the proposals';
end $$;

-- ---------------------------------------------------------------------------
-- B. A visit of another kind booked from the proposal never overrules a tap
-- ---------------------------------------------------------------------------
-- PH-411: the attic install booked by hand (PH11, day 5, Crew A); the crawl space from 674102 (PH12,
-- day 40, Crew B); a test-out visit ServiceMinder booked from the attic proposal 674101 (PH13, day 30).
update serviceminder_proposal_sync set roots_read_from = null, roots_failures = 0 where source = 'serviceminder';
select pg_temp.book('PH11', 'PH-411', 5, '411 Invented Lane', 'A');
select pg_temp.book('PH12', 'PH-411', 40, '411 Invented Lane', 'B');
select pg_temp.visit('PH13', 'PH-411', 30, '411 Invented Lane');
select pg_temp.sync() is not null as booked_b \gset
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(674101, 'PH-411', current_date - 20, pg_temp.sample()),
  pg_temp.pr(674102, 'PH-411', current_date - 18, pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT')))) is not null as saved_b \gset
select pg_temp.next_run(false);
do $$ begin
  assert pg_temp.job_of('PH13') is null, 'B: the test-out is no job';
  assert pg_temp.tap('PH11', 674101) = 'saved', 'B: the office uses the attic proposal for the attic booked by hand';
end $$;
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
select pg_temp.roots('{"PH11": 0, "PH12": 674102, "PH13": 674101}') is not null as read_b \gset
select pg_temp.next_run(true);
do $$ begin
  assert pg_temp.state('PH11') = '674101:office:counted | 4510.00 | ' || current_setting('px.sample_scope'),
    'B: the attic keeps its sale and its crew''s scope: ' || pg_temp.state('PH11');
  assert pg_temp.page('PH11') = '674101:office:office choice' and pg_temp.flags('PH11') = 'overruled - on day -', 'B: nothing overruled: ' || pg_temp.page('PH11');
  assert pg_temp.jobs_row('PH12') = '1200.00', 'B: the crawl space: ' || pg_temp.state('PH12');
  assert pg_temp.rows_md5() = current_setting('px.rows'), 'B: no quote, appointment, job or booking changed by the proposals';
end $$;

-- ---------------------------------------------------------------------------
-- C. A second visit booked from the tapped proposal before the next whole read is R4
-- ---------------------------------------------------------------------------
-- PH-421: the crawl space booked by hand (PH21, day 3, Crew B, sold as 674202); the attic ServiceMinder
-- booked from 674201 (PH22, day 30, Crew A). PH-431 is the same, the second visit booked one update
-- later (after the whole read): both end alike.
update serviceminder_proposal_sync set roots_read_from = null, roots_failures = 0 where source = 'serviceminder';
select pg_temp.book('PH21', 'PH-421', 3, '421 Invented Lane', 'B');
select pg_temp.book('PH22', 'PH-421', 30, '421 Invented Lane', 'A');
select pg_temp.book('PH31', 'PH-431', 3, '431 Invented Lane', 'B');
select pg_temp.book('PH32', 'PH-431', 30, '431 Invented Lane', 'A');
select pg_temp.sync() is not null as booked_c \gset
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(674201, 'PH-421', current_date - 10, pg_temp.sample()),
  pg_temp.pr(674202, 'PH-421', current_date - 8, pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT')),
  pg_temp.pr(674301, 'PH-431', current_date - 10, pg_temp.sample()),
  pg_temp.pr(674302, 'PH-431', current_date - 8, pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT')))) is not null as saved_c \gset
select pg_temp.next_run(false);
do $$ begin
  assert pg_temp.tap('PH21', 674202) = 'saved', 'C: the office uses the crawl space proposal for the crawl space job';
  assert pg_temp.tap('PH31', 674302) = 'saved', 'C: and on PH-431''s';
end $$;
-- ServiceMinder books a second crawl space visit from it (PH23, day 20, Crew B) before the next whole read.
select pg_temp.book('PH23', 'PH-421', 20, '421 Invented Lane', 'B');
select pg_temp.sync() is not null as booked_c2 \gset
select pg_temp.roots('{"PH21": 0, "PH22": 674201, "PH23": 674202, "PH31": 0, "PH32": 674301}') is not null as read_c \gset
select pg_temp.next_run(true);
-- PH-431's second visit comes one update later.
select pg_temp.book('PH33', 'PH-431', 20, '431 Invented Lane', 'B');
select pg_temp.sync() is not null as booked_c3 \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
select pg_temp.roots('{"PH21": 0, "PH22": 674201, "PH23": 674202, "PH31": 0, "PH32": 674301, "PH33": 674302}') is not null as read_c2 \gset
select pg_temp.next_run(true);
do $$ begin
  assert pg_temp.job_of('PH23') <> pg_temp.job_of('PH21'), 'C: the second visit is a job of its own';
  assert pg_temp.state('PH21') = '674202:office:counted | 1200.00 | (none)' and pg_temp.scope('PH21', 'B') = current_setting('px.crawl_scope'),
    'C: the tapped job keeps it counted (the earliest), on Crew B''s card: ' || pg_temp.state('PH21') || ' ' || pg_temp.scope('PH21', 'B');
  assert pg_temp.page('PH21') = '674202:office:office choice' and pg_temp.flags('PH21') = 'overruled - on day -', 'C: nothing overruled: ' || pg_temp.page('PH21');
  assert pg_temp.offers('PH21') = '(none)', 'C: offered nothing: ' || pg_temp.offers('PH21');
  assert pg_temp.listed('PH23') = '674202:root:elsewhere' and pg_temp.jobs_row('PH23') = '-' and pg_temp.scope('PH23', 'B') = current_setting('px.crawl_scope'),
    'C: the second visit lists it, counted on the tapped job, its scope on its crew''s card: ' || pg_temp.state('PH23') || ' ' || pg_temp.scope('PH23', 'B');
  assert pg_temp.state('PH22') = '674201:root:counted | 4510.00 | ' || current_setting('px.sample_scope'), 'C: the attic: ' || pg_temp.state('PH22');
  assert pg_temp.tap('PH21', 674202) = 'already', 'C: a second tap changes nothing: ' || pg_temp.tap('PH21', 674202);
  -- The control: the second visit booked after the whole read ends alike.
  assert pg_temp.state('PH31') = '674302:office:counted | 1200.00 | (none)' and pg_temp.page('PH31') = '674302:office:office choice', 'C: control: ' || pg_temp.state('PH31');
  assert pg_temp.listed('PH33') = '674302:root:elsewhere' and pg_temp.scope('PH33', 'B') = current_setting('px.crawl_scope'), 'C: control: ' || pg_temp.state('PH33');
  assert pg_temp.counted_once(), 'C: counted once';
  assert pg_temp.rows_md5() = current_setting('px.rows'), 'C: no quote, appointment, job or booking changed by the proposals';
end $$;

-- ---------------------------------------------------------------------------
-- D. A whole read in an update whose appointments were not saved settles nothing
-- ---------------------------------------------------------------------------
-- PH-441 (Koala could not save the update) and PH-451 (a column changed): the crawl space booked by hand
-- (day 3, Crew B); the attic ServiceMinder booked from the sample (day 30, Crew A). The list cannot be
-- read; the office taps the attic proposal on the crawl space job (Koala could not read the attic's link).
update serviceminder_proposal_sync set roots_read_from = null, roots_failures = 0 where source = 'serviceminder';
select pg_temp.book('PH41', 'PH-441', 3, '441 Invented Lane', 'B');
select pg_temp.book('PH42', 'PH-441', 30, '441 Invented Lane', 'A');
select pg_temp.book('PH51', 'PH-451', 3, '451 Invented Lane', 'B');
select pg_temp.book('PH52', 'PH-451', 30, '451 Invented Lane', 'A');
select pg_temp.sync() is not null as booked_d \gset
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(674401, 'PH-441', current_date - 10, pg_temp.sample()),
  pg_temp.pr(674402, 'PH-441', current_date - 8, pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT')),
  pg_temp.pr(674501, 'PH-451', current_date - 10, pg_temp.sample()),
  pg_temp.pr(674502, 'PH-451', current_date - 8, pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT')))) is not null as saved_d \gset
select pg_temp.next_run(false);
do $$ begin
  assert pg_temp.tap('PH41', 674401) = 'saved', 'D: the office taps the attic proposal on the crawl space job';
  assert pg_temp.tap('PH51', 674501) = 'saved', 'D: and on PH-451''s';
end $$;
-- ServiceMinder moves the attics: cancels them and books them again from the same proposal (day 32).
select pg_temp.cancel('PH42');
select pg_temp.cancel('PH52');
select pg_temp.book('PH43', 'PH-441', 32, '441 Invented Lane', 'A');
select pg_temp.book('PH53', 'PH-451', 32, '451 Invented Lane', 'A');
-- The next update's appointments are not saved (no sync): one could not be saved, ...
select pg_temp.roots('{"PH41": 0, "PH43": 674401, "PH51": 0, "PH53": 674501}') is not null as read_d \gset
select pg_temp.next_run(true, 'apply_failed');
do $$ begin
  assert pg_temp.settled('PH-441') = 'waits', 'D: an update that saved no appointments settles nothing: ' || pg_temp.settled('PH-441');
end $$;
-- ... and the one after, a column changed.
select pg_temp.roots('{"PH41": 0, "PH43": 674401, "PH51": 0, "PH53": 674501}') is not null as read_d2 \gset
select pg_temp.next_run(true, 'columns_changed');
do $$ begin
  assert pg_temp.settled('PH-451') = 'waits', 'D: nor one whose columns changed: ' || pg_temp.settled('PH-451');
  assert serviceminder_links_read(), 'D: the list was read whole all the same';
end $$;
-- The next update saves the move and reads the list whole: ServiceMinder's record overrules the taps.
select pg_temp.sync() is not null as moved_d \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
select pg_temp.roots('{"PH41": 0, "PH43": 674401, "PH51": 0, "PH53": 674501}') is not null as read_d3 \gset
select pg_temp.next_run(true);
do $$ begin
  assert pg_temp.settled('PH-441') = 'settled' and pg_temp.settled('PH-451') = 'settled', 'D: settled now';
  assert pg_temp.job_of('PH43') = pg_temp.job_of('PH42'), 'D: Koala keeps the attic job for the booking made again';
  assert pg_temp.state('PH43') = '674401:root:counted | 4510.00 | ' || current_setting('px.sample_scope'), 'D: the attic counts it: ' || pg_temp.state('PH43');
  assert pg_temp.page('PH41') = '674401:office:office choice:booked for day 32', 'D: the tap is overruled: ' || pg_temp.page('PH41');
  assert pg_temp.state('PH41') = '674401:office:listed | - asks | (none)' and pg_temp.scope('PH41', 'B') = '(none)',
    'D: the crawl space job counts nothing and Crew B never reads the attic: ' || pg_temp.state('PH41') || ' ' || pg_temp.scope('PH41', 'B');
  assert pg_temp.offers('PH41') = 'possible:674402', 'D: it asks for its own: ' || pg_temp.offers('PH41');
  assert pg_temp.page('PH51') = '674501:office:office choice:booked for day 32' and pg_temp.scope('PH51', 'B') = '(none)', 'D: PH-451: ' || pg_temp.page('PH51');
  assert pg_temp.state('PH53') = '674501:root:counted | 4510.00 | ' || current_setting('px.sample_scope'), 'D: PH-451''s attic: ' || pg_temp.state('PH53');
  assert pg_temp.counted_once(), 'D: counted once';
  assert pg_temp.rows_md5() = current_setting('px.rows'), 'D: no quote, appointment, job or booking changed by the proposals';
end $$;

-- ---------------------------------------------------------------------------
-- E, F, G. What a change order's words say of the work, on the crew's card
-- ---------------------------------------------------------------------------
-- One customer per line: the install booked from the sample (Crew A), its accepted change order of one
-- line under a part of work.
update serviceminder_proposal_sync set roots_read_from = now() - interval '1 day', roots_failures = 0 where source = 'serviceminder';
create temp table ph_words (n int primary key, part text, amount numeric, words text);
insert into ph_words values
  -- E: the work's whole amount, words neither about money nor about removing it.
  (1, 'Home Air Sealing', -1850.00, 'On us'),
  (2, 'Home Air Sealing', -1850.00, 'Comp'),
  (3, 'Home Air Sealing', -1850.00, 'Covered by the utility program'),
  (4, 'Home Air Sealing', -1850.00, 'Paid by the utility'),
  (5, 'Home Air Sealing', -1850.00, 'Covered under warranty'),
  (6, 'Home Air Sealing', -1850.00, 'Gratis'),
  (7, 'Home Air Sealing', -1850.00, 'Zero cost to customer'),
  (8, 'Home Air Sealing', -1850.00, 'No charge'),
  -- F: words that say the work is removed, beside money words or not.
  (11, 'Home Air Sealing', -1850.00, 'Credit - customer removed the air sealing from the job'),
  (12, 'Home Air Sealing', -1850.00, 'Removed from scope (credit)'),
  (13, 'Home Air Sealing', -1850.00, 'Air sealing removed, price adjusted'),
  (14, 'Home Air Sealing', -1850.00, 'Customer declined the air sealing, refund'),
  (15, 'Home Air Sealing', -1850.00, 'Deduct: customer declined the air sealing'),
  (16, 'Home Air Sealing', -1850.00, 'Air sealing removed from the job'),
  (17, 'Home Air Sealing', -1850.00, 'Customer will do the air sealing themselves'),
  -- G: a price cut, not the work's whole amount.
  (21, 'Fiberglass', -270.00, 'Install fiberglass blown-in to R-49 1050SQFT'),
  (22, 'Fiberglass', -270.00, 'Neighbor savings 1050SQFT'),
  (23, 'Fiberglass', -1350.00, 'Half the attic 525SQFT');
select pg_temp.book('PH6' || lpad(n::text, 2, '0'), 'PH-6' || lpad(n::text, 2, '0'), 3 + n % 9, (600 + n) || ' Invented Lane', 'A') from ph_words;
select pg_temp.sync() is not null as booked_e \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
select pg_temp.apply((select jsonb_agg(x) from (
  select pg_temp.pr(674600 + n * 2, 'PH-6' || lpad(n::text, 2, '0'), current_date - 20, pg_temp.sample()) as x from ph_words
  union all
  select pg_temp.pr(674601 + n * 2, 'PH-6' || lpad(n::text, 2, '0'), current_date - 2, pg_temp.one(part, amount, words), jsonb_build_object('change_order_for', 674600 + n * 2))
    from ph_words) y)) is not null as saved_e \gset
select pg_temp.roots((select jsonb_object_agg('PH6' || lpad(n::text, 2, '0'), 674600 + n * 2) from ph_words)) is not null as read_e \gset
select pg_temp.next_run(true);
create function pg_temp.card(p_n int) returns text language sql as $$ select pg_temp.scope('PH6' || lpad(p_n::text, 2, '0'), 'A') $$;
create function pg_temp.total(p_n int) returns text language sql as $$ select pg_temp.jobs_row('PH6' || lpad(p_n::text, 2, '0')) $$;
do $$
declare
  r record;
  v_without_air text := replace(current_setting('px.sample_scope'), 'Home Air Sealing | ', '');
begin
  -- E: the crew keeps the air sealing and reads the change order's words beside it; "No charge" is money.
  for r in select * from ph_words where n between 1 and 7 loop
    assert pg_temp.total(r.n) = '2660.00', format('E %s: the owner''s total: %s', r.words, pg_temp.total(r.n));
    assert pg_temp.card(r.n) = current_setting('px.sample_scope') || ' | Changed by a change order: Home Air Sealing ' || r.words,
      format('E "%s": the crew keeps the air sealing, with the change order''s words beside it: %s', r.words, pg_temp.card(r.n));
  end loop;
  assert pg_temp.card(8) = current_setting('px.sample_scope'), 'E "No charge": money, the crew keeps the air sealing: ' || pg_temp.card(8);
  -- F: the air sealing is taken off the crew's card.
  for r in select * from ph_words where n between 11 and 17 loop
    assert pg_temp.total(r.n) = '2660.00', format('F %s: the owner''s total: %s', r.words, pg_temp.total(r.n));
    assert pg_temp.card(r.n) = v_without_air || ' | Taken off: Home Air Sealing ' || r.words,
      format('F "%s": the air sealing is taken off: %s', r.words, pg_temp.card(r.n));
  end loop;
  -- G: a price cut is never "Taken off".
  assert pg_temp.total(21) = '4240.00' and pg_temp.card(21) = current_setting('px.sample_scope'),
    'G: the work''s own words at -270.00: money: ' || pg_temp.card(21);
  assert pg_temp.card(22) = current_setting('px.sample_scope'), 'G: "Neighbor savings 1050SQFT": money: ' || pg_temp.card(22);
  assert pg_temp.total(23) = '3160.00' and pg_temp.card(23) = current_setting('px.sample_scope') || ' | Changed by a change order: Fiberglass Half the attic 525SQFT',
    'G: "Half the attic 525SQFT": the attic stays, the words beside it: ' || pg_temp.card(23);
  assert pg_temp.rows_md5() = current_setting('px.rows'), 'E-G: no quote, appointment, job or booking changed by the proposals';
end $$;
-- The owner and the office read the same marks; a note is never a line of work taken off.
do $$ begin
  perform pg_temp.as_user(current_setting('px.office'));
  set local role authenticated;
  assert (select count(*) from crew_serviceminder_scope_view s where s.changed and s.taken_off) = 0, 'a note is never taken off';
  assert (select string_agg(s.part, ',') from crew_serviceminder_scope_view s where s.job_id = pg_temp.job_of('PH601') and s.changed)
         = 'Changed by a change order: Home Air Sealing', 'the note is marked changed';
  reset role;
end $$;

-- The update finishes (frees the lock) as the server does.
set role service_role;
select appointment_sync_finish(current_setting('px.run')::uuid, '{"status": "ok", "via": "download", "complete": true, "counts": {}}') as done \gset
reset role;
delete from app_settings where key = 'schedule.source';
\echo '  ok'

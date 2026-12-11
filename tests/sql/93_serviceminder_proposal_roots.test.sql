-- ServiceMinder proposals on booked jobs by ServiceMinder's own record (20261207000001_serviceminder_proposals.sql):
-- each appointment names the customer proposal it was booked from (RootProposalId), each update keeps it
-- (serviceminder_roots_apply), and a job's proposals are the roots of the bookings it holds, as a view
-- over what is there now. Koala never guesses. Driven through the real paths: the automatic update's
-- appointments (appointments_apply_sync: its import makes and moves the booked jobs), the roots, the
-- proposals (serviceminder_proposals_apply). Per job: what is listed, the Jobs list's price and prompt,
-- the crew's scope; and no appointment, quote, job or booking row changes from the proposals (md5).
--   A. one install booked from its proposal (the owner's sample: 4,510.00); the same data again;
--   B. a two-day install booked from one proposal: counted once; a day cancelled;
--   C. two appointments made from one proposal on two jobs: listed on both, counted once (the earliest
--      first day), on both crews' scope; the first cancelled: counted on the other;
--   D. a root Koala does not have yet: "being read", never a guess, then read;
--   E. RootProposalId 0, null and missing: none named; a booking the list did not send keeps its root;
--   F. bookings moved in time, past the customer's other install: each keeps its own proposal;
--   G. a booking moved to another customer while ServiceMinder still names the old customer's
--      proposal: not that proposal; the office is asked with the new customer's;
--   H. only the update that holds the lock keeps the roots; counts only in the audit log;
--   I. a booking whose link is not read yet (the read of the list did not get through once, after it
--      worked before): not "none named": no asking, nothing offered, the total being read, no tap; once
--      read, ServiceMinder's record; one a complete read did not name: the office is asked. (When the
--      read does not work: 9c_serviceminder_proposal_links_fail.test.sql.)
-- Made-up customers, streets and 555 numbers. Every id here is new: bookings 93xx on a source of their
-- own (serviceminder.px93), customers PX-3xx, proposals 930xx.

\set office '00000000-0000-0000-0000-00000000e931'
\set crewa  '00000000-0000-0000-0000-00000000e932'
\set crewb  '00000000-0000-0000-0000-00000000e933'
insert into auth.users (id) values (:'office'), (:'crewa'), (:'crewb');
insert into profiles (id, role, full_name) values
  (:'office', 'office', 'Office PX93'), (:'crewa', 'crew', 'Crew Lead PX93-A'), (:'crewb', 'crew', 'Crew Lead PX93-B');
insert into crews (id, name, size, blended_hourly_cost) values
  ('e9300000-0000-0000-0000-00000000000a', 'Crew PX93-A', 2, 35), ('e9300000-0000-0000-0000-00000000000b', 'Crew PX93-B', 2, 35);
insert into crew_members (crew_id, profile_id, is_lead) values
  ('e9300000-0000-0000-0000-00000000000a', :'crewa', true), ('e9300000-0000-0000-0000-00000000000b', :'crewb', true);
insert into app_settings (key, value) values ('schedule.source', '"serviceminder"') on conflict (key) do update set value = excluded.value;
select set_config('px.source', 'serviceminder.px93', false), set_config('px.office', :'office', false),
       set_config('px.crewa', :'crewa', false), set_config('px.crewb', :'crewb', false),
       set_config('px.crew_a_id', 'e9300000-0000-0000-0000-00000000000a', false),
       set_config('px.crew_b_id', 'e9300000-0000-0000-0000-00000000000b', false) \gset
\ir proposal_links_helpers.psql

-- The crew's sample scope, as a crew reads it (the baffles under Sales; no rebate, no Sales money line, no price).
select set_config('px.sample_scope', 'Residential Retrofit | Fiberglass Install fiberglass blown-in to R-49 1050SQFT | Insulation Removal and Disposal Remove and dispose of the old attic insulation 1050SQFT | Home Air Sealing | Sales Baffle attic space at the eaves | Closed Cell 2" LP Closed cell foam on the basement rim joists 130LNFT | Closed Cell 2" LP Closed cell foam on the crawl space walls 210SQFT', false) \gset

-- ---------------------------------------------------------------------------
-- The bookings and the proposals
-- ---------------------------------------------------------------------------
select pg_temp.book('9301', 'PX-301', 10, '10 Fake Avenue');                  -- A
select pg_temp.book('9302', 'PX-302', 10, '12 Fake Avenue');                  -- B: two days
select pg_temp.book('9303', 'PX-302', 11, '12 Fake Avenue');
select pg_temp.book('9304', 'PX-303', 12, '14 Fake Avenue');                  -- C: attic, Crew A
select pg_temp.book('9305', 'PX-303', 40, '14 Fake Avenue', 'B');             -- C: crawl space, Crew B
select pg_temp.book('9306', 'PX-304', 14, '16 Fake Avenue');                  -- D
select pg_temp.book('9307', 'PX-305', 15, '18 Fake Avenue');                  -- E: 0
select pg_temp.book('9308', 'PX-306', 15, '20 Fake Avenue');                  -- E: null
select pg_temp.book('9309', 'PX-307', 15, '22 Fake Avenue');                  -- E: named, then not sent
select pg_temp.book('9310', 'PX-308', 16, '24 Fake Avenue');                  -- F: the attic
select pg_temp.book('9311', 'PX-308', 45, '24 Fake Avenue');                  -- F: the crawl space
select pg_temp.book('9312', 'PX-309', 17, '26 Fake Avenue');                  -- G
select pg_temp.sync() is not null as booked \gset
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(93001, 'PX-301', current_date - 10, pg_temp.sample()),
  pg_temp.pr(93002, 'PX-302', current_date - 8, pg_temp.one('Fiberglass', 2700.00, 'Attic 1050SQFT')),
  pg_temp.pr(93003, 'PX-303', current_date - 7, jsonb_build_array(pg_temp.ln(0, 'Fiberglass', 2700.00, 'Attic 1050SQFT'),
                                                                  pg_temp.ln(1, 'Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT'))),
  pg_temp.pr(93010, 'PX-304', current_date - 20, pg_temp.one('Cellulose', 1700.00, 'Garage attic 600SQFT')),
  pg_temp.pr(93011, 'PX-307', current_date - 6, pg_temp.one('Fiberglass', 900.00, 'Garage attic 400SQFT')),
  pg_temp.pr(93012, 'PX-308', current_date - 5, pg_temp.one('Fiberglass', 2700.00, 'Attic 1050SQFT')),
  pg_temp.pr(93013, 'PX-308', current_date - 4, pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT')),
  pg_temp.pr(93014, 'PX-305', current_date - 3, pg_temp.one('Fiberglass', 800.00, 'Attic 300SQFT')),
  pg_temp.pr(93015, 'PX-309', current_date - 9, pg_temp.one('Fiberglass', 2200.00, 'Attic 800SQFT')),
  pg_temp.pr(93016, 'PX-310', current_date - 2, pg_temp.one('Cellulose', 1300.00, 'Attic 500SQFT')))) as saved \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
select set_config('px.roots1', pg_temp.roots(jsonb_build_object(
  '9301', 93001, '9302', 93002, '9303', 93002, '9304', 93003, '9305', 93003, '9306', 93009,
  '9307', 0, '9308', null, '9309', 93011, '9310', 93012, '9311', 93013, '9312', 93015, '99999999', 93001))::text, false) \gset

-- ---------------------------------------------------------------------------
-- A. One install booked from its proposal
-- ---------------------------------------------------------------------------
do $$ begin
  assert current_setting('px.roots1')::jsonb = '{"listed": 13, "known": 12, "named": 10, "changed": 12}', 'the roots kept: ' || current_setting('px.roots1');
  assert pg_temp.listed('9301') = '93001:root:counted', 'the proposal it was booked from: ' || pg_temp.listed('9301');
  assert pg_temp.jobs_row('9301') = '4510.00', 'the Jobs list: the sample''s 4,510.00, not asked: ' || pg_temp.jobs_row('9301');
  assert pg_temp.scope('9301') = current_setting('px.sample_scope'), 'the crew''s scope: the baffles under Sales; no rebate, no Sales money line, no price: ' || pg_temp.scope('9301');
  assert pg_temp.offers('9301') = '(none)', 'nothing else offered';
  assert pg_temp.rows_md5() = current_setting('px.rows'), 'no quote, appointment, job or booking changed';
end $$;
-- The same data again changes nothing.
select set_config('px.again', pg_temp.roots(jsonb_build_object(
  '9301', 93001, '9302', 93002, '9303', 93002, '9304', 93003, '9305', 93003, '9306', 93009,
  '9307', 0, '9308', null, '9309', 93011, '9310', 93012, '9311', 93013, '9312', 93015))::text, false) \gset
do $$ begin
  assert (current_setting('px.again')::jsonb->>'changed') = '0', 'the same list again changes nothing: ' || current_setting('px.again');
  assert pg_temp.state('9301') = '93001:root:counted | 4510.00 | ' || current_setting('px.sample_scope'), 'the job as it was';
end $$;

-- ---------------------------------------------------------------------------
-- B. A two-day install booked from one proposal: one job, counted once; a day cancelled changes nothing
-- ---------------------------------------------------------------------------
do $$ begin
  assert pg_temp.job_of('9302') = pg_temp.job_of('9303'), 'the two days are one job';
  assert pg_temp.state('9302') = '93002:root:counted | 2700.00 | Fiberglass Attic 1050SQFT', 'listed once, counted once: ' || pg_temp.state('9302');
end $$;
select pg_temp.cancel('9303');
select pg_temp.sync() is not null as cancelled_b \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
do $$ begin
  assert pg_temp.state('9302') = '93002:root:counted | 2700.00 | Fiberglass Attic 1050SQFT', 'the install goes on: the same proposal: ' || pg_temp.state('9302');
end $$;

-- ---------------------------------------------------------------------------
-- C. Two appointments made from one proposal: the attic (Crew A) and, a month later, the crawl space (Crew B)
-- ---------------------------------------------------------------------------
do $$ begin
  assert pg_temp.job_of('9304') <> pg_temp.job_of('9305'), 'two jobs';
  assert pg_temp.listed('9304') = '93003:root:counted' and pg_temp.listed('9305') = '93003:root:elsewhere',
    'listed on both, counted on the job with the earliest first day: ' || pg_temp.listed('9304') || ' / ' || pg_temp.listed('9305');
  assert pg_temp.jobs_row('9304') = '3900.00' and pg_temp.jobs_row('9305') = '-', 'the Jobs list counts it once: ' || pg_temp.jobs_row('9304') || ' / ' || pg_temp.jobs_row('9305');
  assert (select counted_on = pg_temp.job_of('9304') and counted_on_day = current_date + 12 from serviceminder_job_listed where job_id = pg_temp.job_of('9305')),
    'the crawl space job says where it is counted (the job of its first day)';
  assert pg_temp.scope('9304') = 'Fiberglass Attic 1050SQFT | Closed Cell 2" LP Crawl space walls 210SQFT'
     and pg_temp.scope('9305', 'B') = 'Fiberglass Attic 1050SQFT | Closed Cell 2" LP Crawl space walls 210SQFT',
    'its scope on each crew''s card: ' || pg_temp.scope('9305', 'B');
  assert pg_temp.scope('9305') = '(none)' and pg_temp.scope('9304', 'B') = '(none)', 'never another crew''s job';
  assert pg_temp.counted_once(), 'no proposal counted twice';
end $$;
-- ServiceMinder cancels the attic day: the crawl space job counts it now.
select pg_temp.cancel('9304');
select pg_temp.sync() is not null as cancelled_c \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
do $$ begin
  assert pg_temp.listed('9304') = '(none)' and pg_temp.jobs_row('9304') = '(no row)', 'the cancelled job lists nothing';
  assert pg_temp.state('9305') = '93003:root:counted | 3900.00 | (none)' and pg_temp.scope('9305', 'B') <> '(none)',
    'counted on the job left: ' || pg_temp.state('9305');
end $$;

-- ---------------------------------------------------------------------------
-- D. A root Koala does not have yet: being read, never a guess; then read
-- ---------------------------------------------------------------------------
do $$ begin
  assert pg_temp.state('9306') = '93009:root:reading | being read | (none)', 'being read, nothing counted, no scope: ' || pg_temp.state('9306');
  assert pg_temp.offers('9306') = 'also:93010', 'the customer''s accepted proposal is offered beside it, not asked';
  assert exists (select 1 from serviceminder_roots_to_read where proposal_id = 93009), 'the next update reads it';
end $$;
select pg_temp.apply(jsonb_build_array(pg_temp.pr(93009, 'PX-304', current_date - 200, pg_temp.one('Spray Foam Walls', 2200.00, 'Basement walls 400SQFT')))) as read_d \gset
do $$ begin
  assert pg_temp.state('9306') = '93009:root:counted | 2200.00 | Spray Foam Walls Basement walls 400SQFT', 'read: counted (an older proposal, outside the window): ' || pg_temp.state('9306');
  assert not exists (select 1 from serviceminder_roots_to_read where proposal_id = 93009), 'nothing left to read';
  assert pg_temp.rows_md5() = current_setting('px.rows'), 'no quote, appointment, job or booking changed';
end $$;

-- ---------------------------------------------------------------------------
-- E. RootProposalId 0, null and missing
-- ---------------------------------------------------------------------------
do $$ begin
  assert pg_temp.listed('9307') = '(none)' and pg_temp.offers('9307') = 'possible:93014' and pg_temp.jobs_row('9307') = '- asks',
    '0 names none: the office is asked: ' || pg_temp.jobs_row('9307');
  assert pg_temp.listed('9308') = '(none)' and pg_temp.offers('9308') = '(none)' and pg_temp.jobs_row('9308') = '-',
    'null names none; no accepted proposal to offer: nothing to ask';
  assert pg_temp.listed('9309') = '93011:root:counted', 'named';
end $$;
-- The next list does not send 9309 (and sends 9308 with no root field at all): each keeps what it had.
select pg_temp.roots('{"9308": null}') is not null as e2 \gset
do $$ begin
  set local role service_role;
  perform serviceminder_roots_apply(current_setting('px.run')::uuid, '[{"appointment_id": "9308"}, {"appointment_id": 9307, "root_proposal_id": "0"}]');
end $$;
do $$ begin
  assert pg_temp.listed('9309') = '93011:root:counted', 'a booking the list did not send keeps its root';
  assert pg_temp.listed('9308') = '(none)' and pg_temp.listed('9307') = '(none)', 'a missing field and "0" name none';
end $$;
-- ServiceMinder says it names none now: the office is asked.
select pg_temp.roots('{"9309": 0}') is not null as e3 \gset
do $$ begin
  assert pg_temp.listed('9309') = '(none)' and pg_temp.offers('9309') = 'possible:93011' and pg_temp.jobs_row('9309') = '- asks',
    'none named now: the office is asked: ' || pg_temp.offers('9309');
end $$;

-- ---------------------------------------------------------------------------
-- F. Bookings moved in time: the attic moved past the crawl space, the crawl space moved earlier
-- ---------------------------------------------------------------------------
select pg_temp.book('9310', 'PX-308', 70, '24 Fake Avenue');
select pg_temp.book('9311', 'PX-308', 20, '24 Fake Avenue');
select pg_temp.sync() is not null as moved_f \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
do $$ begin
  assert pg_temp.job_of('9310') <> pg_temp.job_of('9311'), 'still two jobs';
  assert pg_temp.state('9310') = '93012:root:counted | 2700.00 | Fiberglass Attic 1050SQFT'
     and pg_temp.state('9311') = '93013:root:counted | 1200.00 | Closed Cell 2" LP Crawl space walls 210SQFT',
    'each install keeps its own proposal, price and scope: ' || pg_temp.state('9310') || ' / ' || pg_temp.state('9311');
end $$;

-- ---------------------------------------------------------------------------
-- G. ServiceMinder moves the booking to another customer and still names the old customer's proposal
-- ---------------------------------------------------------------------------
select pg_temp.book('9312', 'PX-310', 17, '26 Fake Avenue');
select pg_temp.sync() is not null as moved_g \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
do $$ begin
  assert pg_temp.listed('9312') = '(none)', 'not the old customer''s proposal: ' || pg_temp.listed('9312');
  assert pg_temp.offers('9312') = 'possible:93016' and pg_temp.jobs_row('9312') = '- asks' and pg_temp.scope('9312') = '(none)',
    'the office is asked with the new customer''s proposal; no scope meanwhile';
end $$;

-- ---------------------------------------------------------------------------
-- H. Only the update that holds the lock keeps the roots; the audit log gets counts only
-- ---------------------------------------------------------------------------
set role service_role;
do $$ begin
  begin perform serviceminder_roots_apply(gen_random_uuid(), '[]'); assert false, 'an update that does not hold the lock kept roots';
  exception when sqlstate '55000' then null; end;
  begin perform serviceminder_roots_apply(current_setting('px.run')::uuid, '{"9301": 1}'); assert false, 'roots that are not a list were kept';
  exception when sqlstate '22023' then null; end;
  begin perform serviceminder_roots_apply(current_setting('px.run')::uuid, '[{"root_proposal_id": 1}]'); assert false, 'a root with no appointment was kept';
  exception when sqlstate '22023' then null; end;
end $$;
reset role;
do $$ begin
  assert (select count(*) from audit_log where action = 'serviceminder.proposal_roots') >= 4
     and not exists (select 1 from audit_log where action = 'serviceminder.proposal_roots' and context::text ~ '(93[0-9]{3}|9[0-9]{3}"|PX-)'),
    'audited with counts only: no proposal, booking or customer';
  assert pg_temp.counted_once(), 'no proposal counted twice';
  assert pg_temp.rows_md5() = current_setting('px.rows'), 'no quote, appointment, job or booking changed by the proposals';
end $$;

-- ---------------------------------------------------------------------------
-- I. A booking whose link Koala has not read yet (the update saved the proposals, but its read of
--    ServiceMinder's appointment list did not get through: 429, a 5xx, the time was up). Never "none
--    named": the job does not ask, nothing is offered, its total is being read, and the office cannot
--    choose meanwhile. Once read, ServiceMinder's record, and nothing counted on top of it. A booking a
--    complete read of the list did not name (no record after it) is none named: the office is asked.
-- ---------------------------------------------------------------------------
-- An earlier update read ServiceMinder's appointment list whole (the read works); the next one takes the lock.
set role service_role;
select serviceminder_proposals_finish(current_setting('px.run')::uuid, '{"status": "ok", "mode": "changes", "counts": {"roots_read": true}}') as fin_i0 \gset
select appointment_sync_finish(current_setting('px.run')::uuid, '{"status": "ok", "via": "download", "complete": true, "counts": {}}') as done_i0 \gset
select set_config('px.run', appointment_sync_claim('now', 0, 0, 300)::text, false) is not null as claimed_i0 \gset
reset role;
select pg_temp.book('9313', 'PX-311', 18, '28 Fake Avenue');
select pg_temp.book('9314', 'PX-312', 19, '30 Fake Avenue');
select pg_temp.sync() is not null as booked_i \gset
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(93017, 'PX-311', current_date - 10, pg_temp.sample()),
  pg_temp.pr(93018, 'PX-311', current_date - 4, pg_temp.one('Spray Foam Walls', 2200.00, 'Garage walls 300SQFT')),
  pg_temp.pr(93019, 'PX-312', current_date - 6, pg_temp.one('Fiberglass', 1500.00, 'Attic 600SQFT')))) is not null as saved_i \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
do $$ begin
  assert not exists (select 1 from serviceminder_appointment_roots where booking_id in (pg_temp.booking('9313'), pg_temp.booking('9314'))), 'I: no record yet';
  assert pg_temp.state('9313') = '(none) | being read | (none)', 'I: the link is being read: not asked, the total being read: ' || pg_temp.state('9313');
  assert pg_temp.offers('9313') = '(none)' and pg_temp.offers('9314') = '(none)', 'I: nothing offered meanwhile: ' || pg_temp.offers('9313');
  assert (select links_reading and reading and not asks and sold_total is null from serviceminder_job_summary where job_id = pg_temp.job_of('9313')),
    'I: the Jobs list says the link is being read, never Choose the proposal';
end $$;
-- A page opened before the update: the office's tap is refused meanwhile, with the reason.
do $$ begin
  begin perform pg_temp.use('9313', 93018); assert false, 'I: a proposal was used while the link was being read';
  exception when sqlstate '55000' then assert sqlerrm ~ 'being read', sqlerrm; end;
  begin perform pg_temp.use('9313', null); assert false, 'I: no proposal was said while the link was being read';
  exception when sqlstate '55000' then null; end;
  assert not exists (select 1 from serviceminder_job_choices where contact_id = 'PX-311'), 'I: no choice kept';
end $$;
-- This update's proposals step ends with the links not read.
set role service_role;
select serviceminder_proposals_finish(current_setting('px.run')::uuid,
  '{"status": "partial", "mode": "changes", "error_kind": "roots_unread", "error": "The proposal links were not read this time.", "counts": {"roots_read": false}}') as fin_i1 \gset
select appointment_sync_finish(current_setting('px.run')::uuid, '{"status": "ok", "via": "download", "complete": true, "counts": {}}') as done_i1 \gset
-- The next update reads the whole list: 9313 was booked from 93017; 9314 is not named.
select set_config('px.run', appointment_sync_claim('now', 0, 0, 300)::text, false) is not null as claimed_i2 \gset
reset role;
do $$ begin
  assert pg_temp.state('9314') = '(none) | being read | (none)', 'I: still being read after one read that did not get through: ' || pg_temp.state('9314');
end $$;
select pg_temp.roots('{"9313": 93017}') is not null as read_i \gset
set role service_role;
select serviceminder_proposals_finish(current_setting('px.run')::uuid,
  '{"status": "ok", "mode": "changes", "counts": {"roots_read": true, "roots_listed": 1, "roots_named": 1}}') as fin_i2 \gset
reset role;
do $$ begin
  assert pg_temp.state('9313') = '93017:root:counted | 4510.00 | ' || current_setting('px.sample_scope'),
    'I: read: ServiceMinder''s record, the sample''s 4,510.00, nothing on top: ' || pg_temp.state('9313');
  assert pg_temp.offers('9313') = 'also:93018', 'I: the other accepted proposal is offered beside it, not asked';
  assert pg_temp.state('9314') = '(none) | - asks | (none)' and pg_temp.offers('9314') = 'possible:93019',
    'I: a complete read did not name it: none named, the office is asked: ' || pg_temp.state('9314');
  assert pg_temp.rows_md5() = current_setting('px.rows'), 'I: no quote, appointment, job or booking changed by the proposals';
end $$;
-- ServiceMinder changes 9314 after that read began (another day): being read again until the next read.
select pg_temp.book('9314', 'PX-312', 20, '30 Fake Avenue');
select pg_temp.sync() is not null as moved_i \gset
do $$ begin
  assert pg_temp.state('9314') = '(none) | being read | (none)' and pg_temp.offers('9314') = '(none)',
    'I: changed since the last read: being read again: ' || pg_temp.state('9314');
  assert pg_temp.counted_once(), 'no proposal counted twice';
end $$;

-- The update finishes (frees the lock) as the server does.
set role service_role;
select appointment_sync_finish(current_setting('px.run')::uuid, '{"status": "ok", "via": "download", "complete": true, "counts": {}}') as done \gset
reset role;
delete from app_settings where key = 'schedule.source';
\echo '  ok'

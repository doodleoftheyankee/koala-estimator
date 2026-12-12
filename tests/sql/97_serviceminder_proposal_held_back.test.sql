-- A job's ServiceMinder sale is never held back, and never hidden, by a proposal that cannot count on
-- it (20261207000001_serviceminder_proposals.sql): what the owner and the office read on the job page
-- and the Jobs list (serviceminder_job_listed, serviceminder_job_offers, serviceminder_job_summary) and
-- what a crew reads (crew_serviceminder_scope_view). Driven through the real paths
-- (appointments_apply_sync, serviceminder_roots_apply, serviceminder_proposals_apply,
-- serviceminder_office_choose, serviceminder_office_remove). No appointment, quote, job or booking row
-- changes from the proposals (md5).
--   A. the root ServiceMinder names but refuses to send (deleted there before Koala read it): said, asked
--      for again once a day, and never "being read" for good. Like a root ServiceMinder no longer has,
--      it holds nothing back: the job asks the office, offering the customer's accepted proposal; once
--      the office uses it, it is the job's sold price; refused again, and after a complete full read:
--      the same. Sent after all: it is the job's too, as ServiceMinder booked it (the office removes its
--      own choice);
--   B. a job made of two whose second root is refused: the first root's price (not "being read"), and the
--      Jobs list names the proposal ServiceMinder refused;
--   C. one proposal booked twice (the attic, then the crawl space two weeks later): the second job says
--      where it is counted (the first job and its day), never "no quote yet"; with a proposal of its own
--      counted there, its own price;
--   D. a proposal ServiceMinder lists (it has it) but whose lines it refuses to send, on a job made of two:
--      being read until ServiceMinder refuses, then never "being read" for good: the job shows the part
--      it knows (the other proposal's 2,700.00) and the Jobs list names the proposal whose lines were
--      refused, after a second refusal and a complete full read too; sent after all, the whole price. On
--      a job where it is the only proposal: no price, not being read, and it is named.
-- Made-up customers, streets and 555 numbers. Every id here is new: bookings 97xx on a source of their
-- own (serviceminder.px97), customers PX-7xx, proposals 970xx.

\set office '00000000-0000-0000-0000-00000000e971'
\set crewa  '00000000-0000-0000-0000-00000000e972'
\set crewb  '00000000-0000-0000-0000-00000000e973'
insert into auth.users (id) values (:'office'), (:'crewa'), (:'crewb');
insert into profiles (id, role, full_name) values
  (:'office', 'office', 'Office PX97'), (:'crewa', 'crew', 'Crew Lead PX97-A'), (:'crewb', 'crew', 'Crew Lead PX97-B');
insert into crews (id, name, size, blended_hourly_cost) values
  ('e9700000-0000-0000-0000-00000000000a', 'Crew PX97-A', 2, 35), ('e9700000-0000-0000-0000-00000000000b', 'Crew PX97-B', 2, 35);
insert into crew_members (crew_id, profile_id, is_lead) values
  ('e9700000-0000-0000-0000-00000000000a', :'crewa', true), ('e9700000-0000-0000-0000-00000000000b', :'crewb', true);
insert into app_settings (key, value) values ('schedule.source', '"serviceminder"') on conflict (key) do update set value = excluded.value;
select set_config('px.source', 'serviceminder.px97', false), set_config('px.office', :'office', false),
       set_config('px.crewa', :'crewa', false), set_config('px.crewb', :'crewb', false),
       set_config('px.crew_a_id', 'e9700000-0000-0000-0000-00000000000a', false),
       set_config('px.crew_b_id', 'e9700000-0000-0000-0000-00000000000b', false) \gset
\ir proposal_links_helpers.psql

-- The Jobs list's row as the office reads it (serviceminder_job_summary), without the job's id.
create function pg_temp.summary(p_ext text) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform pg_temp.as_user(current_setting('px.office'));
  set local role authenticated;
  -- (not_read is null while updates read ServiceMinder, as here: 9a_serviceminder_proposals_before_connect.test.sql reads it;
  -- customer_links_reading is false, no link being read here: 9b_serviceminder_proposal_links_wait.test.sql reads it;
  -- links_not_read is false, the read of the appointment list works here: 9c_serviceminder_proposal_links_fail.test.sql reads it;
  -- overruled_proposal, overruled_on, overruled_on_day and customer_links_not_read: no office choice here, and that read works:
  -- 9d_serviceminder_proposal_record_wins.test.sql reads them.)
  select to_jsonb(s) - 'job_id' - 'no_proposal' - 'title' - 'not_read' - 'customer_links_reading' - 'links_not_read'
                     - 'overruled_proposal' - 'overruled_on' - 'overruled_on_day' - 'customer_links_not_read' into v
    from serviceminder_job_summary s where s.job_id = pg_temp.job_of(p_ext);
  reset role;
  return v;
end $$;

select pg_temp.book('9701', 'PX-701', 10, '30 Example Bend');   -- A
select pg_temp.book('9703', 'PX-703', 5, '34 Example Bend');    -- C: the attic ...
select pg_temp.book('9704', 'PX-703', 19, '34 Example Bend');   -- C: ... and the crawl space, two weeks later
select pg_temp.book('9705', 'PX-705', 20, '36 Example Bend');   -- B: the attic ...
select pg_temp.book('9706', 'PX-705', 21, '36 Example Bend');   -- B: ... and the next day
select pg_temp.book('9707', 'PX-707', 24, '38 Example Bend');   -- D: the attic ...
select pg_temp.book('9708', 'PX-707', 25, '38 Example Bend');   -- D: ... and the crawl space the next day
select pg_temp.book('9709', 'PX-709', 27, '40 Example Bend');   -- D: a job of one proposal
select pg_temp.sync() is not null as booked \gset
create function pg_temp.all_proposals() returns jsonb language sql as $$
  select jsonb_build_array(
    pg_temp.pr(97001, 'PX-701', current_date - 6, pg_temp.sample()),
    pg_temp.pr(97030, 'PX-703', current_date - 10, pg_temp.sample()),
    pg_temp.pr(97031, 'PX-703', current_date - 3, pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT')),
    pg_temp.pr(97050, 'PX-705', current_date - 10, pg_temp.one('Fiberglass', 2700.00, 'Attic 1050SQFT')))
$$;
select pg_temp.apply(pg_temp.all_proposals()) is not null as saved \gset
select pg_temp.roots('{"9701": 97009, "9703": 97030, "9704": 97030, "9705": 97050, "9706": 97059}') is not null as r1 \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset

-- ---------------------------------------------------------------------------
-- A and B. Being read until ServiceMinder answers, never a guess
-- ---------------------------------------------------------------------------
do $$ begin
  assert pg_temp.state('9701') = '97009:root:reading | being read | (none)', 'A: being read, nothing counted, no scope: ' || pg_temp.state('9701');
  assert pg_temp.offers('9701') = 'also:97001', 'A: nothing asked while ServiceMinder''s proposal is being read: ' || pg_temp.offers('9701');
  assert pg_temp.job_of('9705') = pg_temp.job_of('9706'), 'B: one job';
  assert pg_temp.state('9705') = '97050:root:counted,97059:root:reading | being read | Fiberglass Attic 1050SQFT',
    'B: the price is being read, never a smaller one meanwhile: ' || pg_temp.state('9705');
end $$;

-- ServiceMinder refuses both (deleted there before Koala read them).
select pg_temp.apply('[]', '{"details_refused": [97009, 97059]}') ->> 'details_refused' as refused_1 \gset
do $$ begin
  assert (select count(*) from serviceminder_roots_to_read where proposal_id in (97009, 97059) and refusals = 1) = 2, 'remembered, asked for again in a day';
  -- A: said, and the job asks the office: the customer's accepted proposal is offered, the Jobs list says Choose the proposal.
  assert pg_temp.state('9701') = '97009:root:refused | - asks | (none)', 'A: refused: not being read for good, the job asks: ' || pg_temp.state('9701');
  assert pg_temp.offers('9701') = 'possible:97001', 'A: the customer''s accepted proposal is offered: ' || pg_temp.offers('9701');
  assert (select refused from serviceminder_job_listed where job_id = pg_temp.job_of('9701') and proposal_id = 97009), 'A: the job says ServiceMinder refused it';
  assert pg_temp.summary('9701') = '{"asks": true, "reading": false, "counted_on": null, "sold_total": null, "counted_on_day": null, "refused_proposal": 97009, "links_reading": false, "lines_refused": null}',
    'A: the Jobs list: Choose the proposal, and which one ServiceMinder refused: ' || pg_temp.summary('9701')::text;
  -- B: the first root's price; the Jobs list names the refused one.
  assert pg_temp.state('9705') = '97050:root:counted,97059:root:refused | 2700.00 | Fiberglass Attic 1050SQFT', 'B: ' || pg_temp.state('9705');
  assert pg_temp.summary('9705') = '{"asks": false, "reading": false, "counted_on": null, "sold_total": 2700.00, "counted_on_day": null, "refused_proposal": 97059, "links_reading": false, "lines_refused": null}',
    'B: ' || pg_temp.summary('9705')::text;
end $$;

-- A: the office uses the customer's proposal for the job.
select pg_temp.use('9701', 97001) is not null as used_a \gset
do $$ begin
  assert pg_temp.state('9701') = '97001:office:counted,97009:root:refused | 4510.00 | Residential Retrofit | Fiberglass Install fiberglass blown-in to R-49 1050SQFT'
    || ' | Insulation Removal and Disposal Remove and dispose of the old attic insulation 1050SQFT | Home Air Sealing'
    || ' | Sales Baffle attic space at the eaves | Closed Cell 2" LP Closed cell foam on the basement rim joists 130LNFT | Closed Cell 2" LP Closed cell foam on the crawl space walls 210SQFT',
    'A: the office''s proposal is the job''s sold price and the crew''s scope: ' || pg_temp.state('9701');
  assert (pg_temp.summary('9701') ->> 'sold_total') = '4510.00' and not (pg_temp.summary('9701') ->> 'reading')::boolean
     and not (pg_temp.summary('9701') ->> 'asks')::boolean, 'A: the Jobs list shows 4,510.00, never "being read": ' || pg_temp.summary('9701')::text;
end $$;

-- A day later ServiceMinder refuses again; then a complete full read (it never lists 97009).
update serviceminder_root_refusals set refused_at = now() - interval '25 hours' where proposal_id in (97009, 97059);
select pg_temp.apply('[]', '{"details_refused": [97009, 97059]}') ->> 'details_refused' as refused_2 \gset
select pg_temp.apply(pg_temp.all_proposals(), jsonb_build_object('full_read_since', now(), 'window_from', current_date - 180)) is not null as full_read \gset
do $$ begin
  assert (select refusals from serviceminder_roots_to_read where proposal_id = 97009) = 2, 'A: asked for again once a day';
  assert pg_temp.jobs_row('9701') = '4510.00' and pg_temp.jobs_row('9705') = '2700.00', 'A, B: the same after a second refusal and a full read';
  assert pg_temp.counted_once(), 'no proposal counted twice';
end $$;

-- A: ServiceMinder sends it after all (a passing fault): it is the job's, as ServiceMinder booked it.
select pg_temp.apply(jsonb_build_array(pg_temp.pr(97009, 'PX-701', current_date - 200, pg_temp.one('Fiberglass', 2900.00, 'Attic 1100SQFT')))) is not null as sent_a \gset
do $$ begin
  assert not exists (select 1 from serviceminder_root_refusals where proposal_id = 97009), 'A: nothing refused any more';
  assert pg_temp.listed('9701') = '97001:office:counted,97009:root:counted', 'A: ServiceMinder''s record and the office''s choice, both listed: ' || pg_temp.listed('9701');
  assert pg_temp.summary('9701') ->> 'refused_proposal' is null, 'A: the Jobs list names no refused proposal any more';
end $$;
select pg_temp.remove('9701', 97001) is not null as removed_a \gset
do $$ begin
  assert pg_temp.state('9701') = '97009:root:counted | 2900.00 | Fiberglass Attic 1100SQFT', 'A: the office removed its own: ' || pg_temp.state('9701');
  assert pg_temp.offers('9701') = 'also:97001', 'A: the customer''s other accepted one is offered again, without asking';
end $$;

-- ---------------------------------------------------------------------------
-- C. One proposal booked twice: counted once, and the other job says where
-- ---------------------------------------------------------------------------
do $$ begin
  assert pg_temp.job_of('9703') <> pg_temp.job_of('9704'), 'C: two jobs';
  assert pg_temp.listed('9703') = '97030:root:counted' and pg_temp.listed('9704') = '97030:root:elsewhere', 'C: counted once: ' || pg_temp.listed('9704');
  assert pg_temp.summary('9703') = '{"asks": false, "reading": false, "counted_on": null, "sold_total": 4510.00, "counted_on_day": null, "refused_proposal": null, "links_reading": false, "lines_refused": null}',
    'C: the first job: ' || pg_temp.summary('9703')::text;
  assert pg_temp.summary('9704') = jsonb_build_object('asks', false, 'reading', false, 'counted_on', pg_temp.job_of('9703'), 'sold_total', null,
                                                       'counted_on_day', current_date + 5, 'refused_proposal', null, 'links_reading', false, 'lines_refused', null),
    'C: the second job says where it is counted, never "no quote yet": ' || pg_temp.summary('9704')::text;
end $$;
select pg_temp.use('9704', 97031) is not null as used_c \gset
do $$ begin
  assert pg_temp.listed('9704') = '97030:root:elsewhere,97031:office:counted', 'C: ' || pg_temp.listed('9704');
  assert pg_temp.summary('9704') = '{"asks": false, "reading": false, "counted_on": null, "sold_total": 1200.00, "counted_on_day": null, "refused_proposal": null, "links_reading": false, "lines_refused": null}',
    'C: with a proposal of its own counted there, its own price: ' || pg_temp.summary('9704')::text;
end $$;

-- ---------------------------------------------------------------------------
-- D. A proposal ServiceMinder has but whose lines it refuses to send
-- ---------------------------------------------------------------------------
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(97070, 'PX-707', current_date - 20, pg_temp.one('Fiberglass', 2700.00, 'Attic 1050SQFT')),
  pg_temp.pr(97071, 'PX-707', current_date - 5, null),
  pg_temp.pr(97090, 'PX-709', current_date - 5, null))) is not null as listed_d \gset
select pg_temp.roots('{"9707": 97070, "9708": 97071, "9709": 97090}') is not null as r_d \gset
do $$ begin
  assert pg_temp.job_of('9707') = pg_temp.job_of('9708'), 'D: one job';
  assert pg_temp.state('9707') = '97070:root:counted,97071:root:counted | being read | Fiberglass Attic 1050SQFT',
    'D: its lines not read yet: being read, never a smaller price meanwhile: ' || pg_temp.state('9707');
  assert pg_temp.jobs_row('9709') = 'being read', 'D: the job of one proposal: being read';
end $$;
-- ServiceMinder refuses their details.
select pg_temp.apply(jsonb_build_array(pg_temp.pr(97071, 'PX-707', current_date - 5, null), pg_temp.pr(97090, 'PX-709', current_date - 5, null)),
                     '{"details_refused": [97071, 97090]}') ->> 'details_refused' as refused_d \gset
do $$ begin
  assert pg_temp.state('9707') = '97070:root:counted,97071:root:counted | 2700.00 | Fiberglass Attic 1050SQFT',
    'D: refused: the part Koala knows, never "being read" for good: ' || pg_temp.state('9707');
  assert pg_temp.summary('9707') = '{"asks": false, "reading": false, "counted_on": null, "sold_total": 2700.00, "counted_on_day": null, "refused_proposal": null, "links_reading": false, "lines_refused": 97071}',
    'D: the Jobs list names the proposal whose lines were refused: ' || pg_temp.summary('9707')::text;
  assert (select refused from serviceminder_job_listed where job_id = pg_temp.job_of('9707') and proposal_id = 97071), 'D: the job page says ServiceMinder refused its lines';
  assert pg_temp.summary('9709') = '{"asks": false, "reading": false, "counted_on": null, "sold_total": null, "counted_on_day": null, "refused_proposal": null, "links_reading": false, "lines_refused": 97090}',
    'D: the job of one proposal: no price, not being read, the proposal named: ' || pg_temp.summary('9709')::text;
end $$;
-- A day later refused again; a complete full read lists them (ServiceMinder has them: not gone).
update serviceminder_proposals set details_refused_at = now() - interval '25 hours' where id in (97071, 97090);
select pg_temp.apply(jsonb_build_array(pg_temp.pr(97070, 'PX-707', current_date - 20, null), pg_temp.pr(97071, 'PX-707', current_date - 5, null),
                                       pg_temp.pr(97090, 'PX-709', current_date - 5, null)),
                     jsonb_build_object('details_refused', jsonb_build_array(97071, 97090), 'full_read_since', now() - interval '1 minute',
                                        'window_from', current_date - 180)) is not null as full_read_d \gset
do $$ begin
  assert (select gone_at is null and details_refusals = 2 from serviceminder_proposals where id = 97071), 'D: listed: not gone, refused twice';
  assert pg_temp.state('9707') = '97070:root:counted,97071:root:counted | 2700.00 | Fiberglass Attic 1050SQFT', 'D: the same: ' || pg_temp.state('9707');
  assert (pg_temp.summary('9707') ->> 'lines_refused') = '97071' and (pg_temp.summary('9709') ->> 'lines_refused') = '97090', 'D: still named';
end $$;
-- ServiceMinder sends the lines after all.
select pg_temp.apply(jsonb_build_array(pg_temp.pr(97071, 'PX-707', current_date - 5, pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT')))) is not null as sent_d \gset
do $$ begin
  assert pg_temp.state('9707') = '97070:root:counted,97071:root:counted | 3900.00 | Fiberglass Attic 1050SQFT | Closed Cell 2" LP Crawl space walls 210SQFT',
    'D: the whole price: ' || pg_temp.state('9707');
  assert pg_temp.summary('9707') ->> 'lines_refused' is null, 'D: nothing named any more';
  assert pg_temp.counted_once(), 'no proposal counted twice';
  assert pg_temp.rows_md5() = current_setting('px.rows'), 'no quote, appointment, job or booking changed by the proposals';
end $$;

set role service_role;
select appointment_sync_finish(current_setting('px.run')::uuid, '{"status": "ok", "via": "download", "complete": true, "counts": {}}') as done \gset
reset role;
delete from app_settings where key = 'schedule.source';
\echo '  ok'

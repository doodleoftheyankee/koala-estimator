-- What goes with a job's proposals, and what a customer or ServiceMinder changes after booking
-- (20261207000001_serviceminder_proposals.sql): change orders and bundled proposals come with their
-- proposal and count only once the customer accepted them; a proposal declined or deleted after booking
-- is listed and never counted; a proposal on two jobs (a change order of one job's, ServiceMinder's root
-- on another) is counted once; a root ServiceMinder will not send is said, asked for once a day. Driven
-- through the real paths (appointments_apply_sync, serviceminder_roots_apply, serviceminder_proposals_apply,
-- serviceminder_office_choose). Per job: what is listed, the Jobs list's price and prompt, the crew's
-- scope; no appointment, quote, job or booking row changes from the proposals (md5).
--   A. a change order: not accepted yet, then accepted (counted), another one declined;
--   B. bundled proposals: the alternative the customer chose counts, the other is listed only;
--   C. the root declined after booking: listed, not counted, no scope; the customer's accepted ones offered;
--   D. the root deleted in ServiceMinder after its lines were read (a complete full read no longer lists
--      it): gone, listed, never counted; its corrected replacement offered and the Jobs list asks;
--      listed again: back;
--   E. the office's choice deleted in ServiceMinder: the same;
--   F. a change order of one job's proposal that ServiceMinder names as another job's root: counted once;
--   G. a root Koala does not have yet whose details ServiceMinder refuses: remembered, said, asked for at
--      most once a day.
-- Made-up customers, streets and 555 numbers. Every id here is new: bookings 96xx on a source of their
-- own (serviceminder.px96), customers PX-6xx, proposals 960xx.

\set office '00000000-0000-0000-0000-00000000e961'
\set crewa  '00000000-0000-0000-0000-00000000e962'
\set crewb  '00000000-0000-0000-0000-00000000e963'
insert into auth.users (id) values (:'office'), (:'crewa'), (:'crewb');
insert into profiles (id, role, full_name) values
  (:'office', 'office', 'Office PX96'), (:'crewa', 'crew', 'Crew Lead PX96-A'), (:'crewb', 'crew', 'Crew Lead PX96-B');
insert into crews (id, name, size, blended_hourly_cost) values
  ('e9600000-0000-0000-0000-00000000000a', 'Crew PX96-A', 2, 35), ('e9600000-0000-0000-0000-00000000000b', 'Crew PX96-B', 2, 35);
insert into crew_members (crew_id, profile_id, is_lead) values
  ('e9600000-0000-0000-0000-00000000000a', :'crewa', true), ('e9600000-0000-0000-0000-00000000000b', :'crewb', true);
insert into app_settings (key, value) values ('schedule.source', '"serviceminder"') on conflict (key) do update set value = excluded.value;
select set_config('px.source', 'serviceminder.px96', false), set_config('px.office', :'office', false),
       set_config('px.crewa', :'crewa', false), set_config('px.crewb', :'crewb', false),
       set_config('px.crew_a_id', 'e9600000-0000-0000-0000-00000000000a', false),
       set_config('px.crew_b_id', 'e9600000-0000-0000-0000-00000000000b', false) \gset
\ir proposal_links_helpers.psql

select pg_temp.book('9601', 'PX-601', 10, '10 Example Bend');   -- A
select pg_temp.book('9602', 'PX-602', 11, '12 Example Bend');   -- B
select pg_temp.book('9603', 'PX-603', 12, '14 Example Bend');   -- C
select pg_temp.book('9604', 'PX-604', 13, '16 Example Bend');   -- D
select pg_temp.book('9605', 'PX-605', 14, '18 Example Bend');   -- E
select pg_temp.book('9606', 'PX-606', 15, '20 Example Bend');   -- F: the main install
select pg_temp.book('9607', 'PX-606', 45, '20 Example Bend');   -- F: the change order's own day
select pg_temp.book('9608', 'PX-608', 16, '22 Example Bend');   -- G
select pg_temp.sync() is not null as booked \gset
create function pg_temp.all_proposals() returns jsonb language sql as $$
  select jsonb_build_array(
    pg_temp.pr(96001, 'PX-601', current_date - 10, pg_temp.one('Fiberglass', 2700.00, 'Attic 1050SQFT')),
    pg_temp.pr(96002, 'PX-601', null, pg_temp.one('Garage Ceiling Batts', 500.00, 'Garage ceiling 300SQFT'), '{"change_order_for": 96001}'),
    pg_temp.pr(96003, 'PX-601', null, pg_temp.one('Closed Cell 2" LP', 600.00, 'Rim joists 130LNFT'), '{"change_order_for": 96001, "status": "Declined", "is_open": false}'),
    pg_temp.pr(96010, 'PX-602', current_date - 10, pg_temp.one('Home Air Sealing', 1850.00, 'Seal the attic floor')),
    pg_temp.pr(96011, 'PX-602', current_date - 10, pg_temp.one('Fiberglass', 2700.00, 'Fiberglass to R-49 1050SQFT'), '{"bundle_with": 96010}'),
    pg_temp.pr(96012, 'PX-602', null, pg_temp.one('Cellulose', 3100.00, 'Cellulose to R-49 1050SQFT'), '{"bundle_with": 96010, "is_open": false, "status": "Bundled"}'),
    pg_temp.pr(96020, 'PX-603', current_date - 10, pg_temp.one('Fiberglass', 2700.00, 'Attic 1050SQFT')),
    pg_temp.pr(96021, 'PX-603', current_date - 30, pg_temp.one('Fiberglass', 900.00, 'Garage attic 400SQFT')),
    pg_temp.pr(96030, 'PX-604', current_date - 10, pg_temp.sample()),
    pg_temp.pr(96040, 'PX-605', current_date - 10, pg_temp.one('Fiberglass', 1500.00, 'Attic 600SQFT')),
    pg_temp.pr(96050, 'PX-606', current_date - 10, pg_temp.one('Fiberglass', 2700.00, 'Attic 1050SQFT')),
    pg_temp.pr(96051, 'PX-606', current_date - 5, pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT'), '{"change_order_for": 96050}'))
$$;
select pg_temp.apply(pg_temp.all_proposals()) as saved \gset
select pg_temp.roots('{"9601": 96001, "9602": 96010, "9603": 96020, "9604": 96030, "9605": 0, "9606": 96050, "9607": 96051, "9608": 96090}') is not null as r1 \gset
select pg_temp.use('9605', 96040) is not null as used_e \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset

-- ---------------------------------------------------------------------------
-- A. Change orders
-- ---------------------------------------------------------------------------
do $$ begin
  assert pg_temp.state('9601') = '96001:root:counted,96002:change_order:listed,96003:change_order:listed | 2700.00 | Fiberglass Attic 1050SQFT',
    'a change order not accepted yet and a declined one: listed, not counted, not on the scope: ' || pg_temp.state('9601');
end $$;
select pg_temp.apply(jsonb_build_array(pg_temp.pr(96002, 'PX-601', current_date - 1, pg_temp.one('Garage Ceiling Batts', 500.00, 'Garage ceiling 300SQFT'), '{"change_order_for": 96001}'))) is not null as acc_a \gset
do $$ begin
  assert pg_temp.state('9601') = '96001:root:counted,96002:change_order:counted,96003:change_order:listed | 3200.00 | Fiberglass Attic 1050SQFT | Garage Ceiling Batts Garage ceiling 300SQFT',
    'accepted later: counted and on the scope: ' || pg_temp.state('9601');
end $$;

-- ---------------------------------------------------------------------------
-- B. Bundled alternatives: the one the customer chose counts
-- ---------------------------------------------------------------------------
do $$ begin
  assert pg_temp.state('9602') = '96010:root:counted,96011:bundled:counted,96012:bundled:listed | 4550.00 | Home Air Sealing Seal the attic floor | Fiberglass Fiberglass to R-49 1050SQFT',
    'the chosen bundle counts, the other is listed only: ' || pg_temp.state('9602');
end $$;

-- ---------------------------------------------------------------------------
-- C. The root declined after booking
-- ---------------------------------------------------------------------------
select pg_temp.apply(jsonb_build_array(pg_temp.pr(96020, 'PX-603', null, pg_temp.one('Fiberglass', 2700.00, 'Attic 1050SQFT'), '{"status": "Declined", "is_open": false}'))) is not null as declined_c \gset
do $$ begin
  assert pg_temp.state('9603') = '96020:root:listed | - | (none)', 'listed, not counted, no scope: ' || pg_temp.state('9603');
  assert pg_temp.offers('9603') = 'also:96021', 'the customer''s accepted proposal offered (the office decides)';
end $$;

-- ---------------------------------------------------------------------------
-- D. The root deleted in ServiceMinder after its lines were read, and a corrected replacement
-- ---------------------------------------------------------------------------
select pg_temp.apply(jsonb_build_array(pg_temp.pr(96031, 'PX-604', current_date - 1, pg_temp.one('Fiberglass', 2900.00, 'Attic 1100SQFT')))) is not null as replaced_d \gset
do $$ begin
  assert pg_temp.state('9604') like '96030:root:counted | 4510.00 | %' and pg_temp.offers('9604') = 'also:96031', 'before: ' || pg_temp.state('9604');
end $$;
-- A complete full read lists every proposal but 96030 (and the office's choice 96040: E).
select set_config('px.read_start', clock_timestamp()::text, false) \gset
select pg_temp.apply((select jsonb_agg(x) from jsonb_array_elements(pg_temp.all_proposals()) x where (x->>'id')::bigint not in (96030, 96040))
                     || jsonb_build_array(pg_temp.pr(96031, 'PX-604', current_date - 1, pg_temp.one('Fiberglass', 2900.00, 'Attic 1100SQFT')),
                                          pg_temp.pr(96002, 'PX-601', current_date - 1, pg_temp.one('Garage Ceiling Batts', 500.00, 'Garage ceiling 300SQFT'), '{"change_order_for": 96001}'),
                                          pg_temp.pr(96020, 'PX-603', null, pg_temp.one('Fiberglass', 2700.00, 'Attic 1050SQFT'), '{"status": "Declined", "is_open": false}')),
                     jsonb_build_object('full_read_since', current_setting('px.read_start'), 'window_from', current_date - 180)) as full_d \gset
do $$ begin
  assert (select gone_at is not null from serviceminder_proposals where id = 96030), 'found gone';
  assert pg_temp.state('9604') = '96030:root:gone | - asks | (none)', 'listed as gone, never counted, no scope; the Jobs list asks: ' || pg_temp.state('9604');
  assert pg_temp.offers('9604') = 'possible:96031', 'the corrected replacement is offered';
end $$;
select pg_temp.apply(jsonb_build_array(pg_temp.pr(96030, 'PX-604', current_date - 10, pg_temp.sample()))) is not null as back_d \gset
do $$ begin
  assert pg_temp.state('9604') like '96030:root:counted | 4510.00 | %', 'listed again: back: ' || pg_temp.state('9604');
end $$;

-- ---------------------------------------------------------------------------
-- E. The office's choice deleted in ServiceMinder (the same full read found it gone)
-- ---------------------------------------------------------------------------
do $$ begin
  assert pg_temp.state('9605') = '96040:office:gone | - | (none)', 'listed as gone, never counted, no scope: ' || pg_temp.state('9605');
end $$;
select pg_temp.apply(jsonb_build_array(pg_temp.pr(96041, 'PX-605', current_date - 1, pg_temp.one('Fiberglass', 1600.00, 'Attic 650SQFT')))) is not null as replaced_e \gset
do $$ begin
  assert pg_temp.offers('9605') = 'possible:96041' and pg_temp.jobs_row('9605') = '- asks', 'its corrected replacement is offered, the Jobs list asks';
end $$;

-- ---------------------------------------------------------------------------
-- F. A change order of the main install's proposal, booked on a day of its own: counted once
-- ---------------------------------------------------------------------------
do $$ begin
  assert pg_temp.job_of('9606') <> pg_temp.job_of('9607'), 'two jobs';
  assert pg_temp.listed('9606') = '96050:root:counted,96051:change_order:counted' and pg_temp.listed('9607') = '96051:root:elsewhere',
    'with its proposal on the first job, ServiceMinder''s root on the second: counted once: ' || pg_temp.listed('9606') || ' / ' || pg_temp.listed('9607');
  assert pg_temp.jobs_row('9606') = '3900.00' and pg_temp.jobs_row('9607') = '-', 'the Jobs list counts it once';
  assert pg_temp.scope('9607') = 'Closed Cell 2" LP Crawl space walls 210SQFT', 'on the second crew''s card too';
  assert pg_temp.counted_once(), 'no proposal counted twice';
end $$;

-- ---------------------------------------------------------------------------
-- G. A root Koala does not have yet, whose details ServiceMinder refuses
-- ---------------------------------------------------------------------------
do $$ begin
  assert pg_temp.state('9608') = '96090:root:reading | being read | (none)', 'being read: ' || pg_temp.state('9608');
  assert (select refusals from serviceminder_roots_to_read where proposal_id = 96090) = 0, 'to read';
end $$;
select pg_temp.apply('[]', '{"details_refused": [96090]}') ->> 'details_refused' as refused_g \gset
do $$ begin
  assert (select refusals = 1 and refused_at is not null from serviceminder_roots_to_read where proposal_id = 96090), 'the refusal is remembered';
  assert (select refused from serviceminder_job_listed where job_id = pg_temp.job_of('9608')), 'the job says ServiceMinder refused it';
end $$;
select pg_temp.apply(jsonb_build_array(pg_temp.pr(96090, 'PX-608', current_date - 300, pg_temp.one('Fiberglass', 1800.00, 'Attic 700SQFT')))) is not null as read_g \gset
do $$ begin
  assert pg_temp.state('9608') = '96090:root:counted | 1800.00 | Fiberglass Attic 700SQFT', 'read at last: ' || pg_temp.state('9608');
  assert not exists (select 1 from serviceminder_root_refusals where proposal_id = 96090), 'nothing refused any more';
  assert pg_temp.counted_once(), 'no proposal counted twice';
  assert pg_temp.rows_md5() = current_setting('px.rows'), 'no quote, appointment, job or booking changed by the proposals';
end $$;

set role service_role;
select appointment_sync_finish(current_setting('px.run')::uuid, '{"status": "ok", "via": "download", "complete": true, "counts": {}}') as done \gset
reset role;
delete from app_settings where key = 'schedule.source';
\echo '  ok'

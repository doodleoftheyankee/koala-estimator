-- Booked installs are jobs (20261205000001_booked_jobs.sql): the scenarios a seventh review found
-- wrong, each as it now goes, installs scheduled in ServiceMinder. Each section names the defect it
-- shows fixed. Every quotes row is the same, md5 for md5, across every import, start, Undo start,
-- complete and backfill. Made-up people, 555 numbers and example streets only. Each section imports
-- bookings of its own source, on days counted from today (New York), so the file reads the same on
-- any day it runs.

\set office '00000000-0000-0000-0000-0000000009e2'
\set crewa  '00000000-0000-0000-0000-0000000009e4'
\set crewb  '00000000-0000-0000-0000-0000000009e5'
\set ca     'a9c00000-0000-0000-0000-000000000001'
\set cb     'a9c00000-0000-0000-0000-000000000002'

insert into auth.users (id) values (:'office'), (:'crewa'), (:'crewb');
insert into profiles (id, role, full_name) values
  (:'office', 'office', 'Office R7'), (:'crewa', 'crew', 'Crew Lead R7-A'), (:'crewb', 'crew', 'Crew Lead R7-B');
insert into crews (id, name, size, blended_hourly_cost) values (:'ca', 'Crew R7-A', 2, 35), (:'cb', 'Crew R7-B', 2, 35);
insert into crew_members (crew_id, profile_id, is_lead) values (:'ca', :'crewa', true), (:'cb', :'crewb', true);
insert into app_settings (key, value) values ('schedule.source', '"serviceminder"')
on conflict (key) do update set value = excluded.value;

create function pg_temp.quotes_md5() returns text language sql as $$
  select md5(coalesce(string_agg(row_to_json(q)::text, ',' order by q.id), '')) from quotes q
$$;
select set_config('r7.quotes', pg_temp.quotes_md5(), false);
create function pg_temp.quotes_same() returns boolean language sql as $$ select pg_temp.quotes_md5() = current_setting('r7.quotes') $$;

-- Today, and a day n days from today (New York), at noon there (or another hour), as a ServiceMinder start.
create function pg_temp.today() returns date language sql as $$ select (now() at time zone 'America/New_York')::date $$;
create function pg_temp.at(n int, p_hour int default 12) returns text language sql as $$
  select ((pg_temp.today() + n)::timestamp + make_interval(hours => p_hour)) at time zone 'America/New_York' || ''
$$;
create function pg_temp.day(n int) returns date language sql as $$ select pg_temp.today() + n $$;
-- How many days from today to the Monday at least a week away.
create function pg_temp.monday() returns int language sql as $$
  select 7 + (8 - extract(isodow from pg_temp.today())::int) % 7
$$;

create temp table r7_file (src text not null, ext text not null, seq serial, r jsonb not null, primary key (src, ext));
create function pg_temp.put(p_src text, p_ext text, p_contact text, p_day int, p_name text, p_phone text, p_street text,
                            p_crew text, p_extra jsonb default '{}', p_service text default 'Residential Retrofit')
returns void language sql as $$
  insert into r7_file (src, ext, r) values (p_src, p_ext, jsonb_build_object(
    'external_id', p_ext, 'external_contact_id', p_contact, 'service', p_service, 'kind', 'install',
    'starts_at', pg_temp.at(p_day), 'duration_minutes', 480, 'duration_text', '8 hours', 'timeframe', '7:00 AM - 7:30 AM',
    'customer_name', p_name, 'email', null, 'phone', p_phone, 'street', p_street, 'street2', null,
    'city', 'Newark', 'state', 'DE', 'zip', '19713', 'parts', '["Blown Cellulose R-49"]'::jsonb,
    'crew_parts', '["Blown Cellulose R-49"]'::jsonb, 'agent_name', 'Agent Example', 'additional_agents', '[]'::jsonb,
    'assigned_profile_id', null, 'crew_id', p_crew, 'notes', null, 'flash_message', null, 'constraints_text', null,
    'custom_fields', '{}'::jsonb) || p_extra)
  on conflict (src, ext) do update set r = excluded.r
$$;
create function pg_temp.mv(p_src text, p_ext text, p_patch jsonb) returns void language sql as $$
  update r7_file set r = r || p_patch where src = p_src and ext = p_ext
$$;
create function pg_temp.import(p_src text) returns jsonb language sql as $$
  select appointments_apply_import(
    jsonb_build_object('source', p_src, 'filename', p_src || '.csv', 'window_start', (pg_temp.today() - 30)::text,
                       'window_end', (pg_temp.today() + 60)::text, 'tz', 'America/New_York'),
    coalesce((select jsonb_agg(r order by seq) from r7_file where src = p_src), '[]'))
$$;
create function pg_temp.appt(p_src text, p_ext text) returns uuid language sql security definer as $$
  select id from public.appointments where source = p_src and external_id = p_ext
$$;
create function pg_temp.job_of(p_src text, p_ext text) returns uuid language sql security definer as $$
  select b.job_id from public.job_bookings b where b.appointment_id = pg_temp.appt(p_src, p_ext)
$$;
create function pg_temp.job(p_src text, p_ext text) returns jobs language sql as $$
  select j from jobs j where j.id = pg_temp.job_of(p_src, p_ext)
$$;
create function pg_temp.jobs_of(p_src text) returns uuid[] language sql security definer as $$
  select coalesce(array_agg(distinct b.job_id), '{}') from public.job_bookings b join public.appointments a on a.id = b.appointment_id where a.source = p_src
$$;
grant execute on function pg_temp.job_of(text, text), pg_temp.appt(text, text), pg_temp.jobs_of(text) to authenticated;
create function pg_temp.as_who(p_who text) returns void language sql as $$ select set_config('request.jwt.claim.sub', p_who, false) $$;
-- What a crew reads of a job on its phone: its schedule, its street and each booking's street.
create function pg_temp.crew_reads(p_job uuid) returns jsonb language sql as $$
  select jsonb_build_object('status', v.status, 'start', v.scheduled_start, 'days', v.scheduled_days, 'booking_days', to_jsonb(v.booking_days),
                            'street', v.street, 'street2', v.street2,
                            'streets', (select jsonb_agg(b->>'street' order by i) from jsonb_array_elements(v.bookings) with ordinality x(b, i)))
    from crew_booked_job_view v where v.job_id = p_job
$$;
-- The job a crew's phone shows a booking as (null: a booked install of its own).
create function pg_temp.shown_as(p_src text, p_ext text) returns uuid language sql as $$
  select v.job_id from crew_appointment_view v where v.appointment_id = pg_temp.appt(p_src, p_ext)
$$;
create function pg_temp.crew_job(p_job uuid, p_status job_status) returns void language plpgsql as $$
declare r jsonb; begin r := crew_set_job_status(p_job, p_status); end $$;

-- ---------------------------------------------------------------------------
-- R7 D1 "A booking ServiceMinder moves to another house (a landlord's other rental, or the other
-- customer with the same name) stays on the old house's job". The bookings of a job are all at one
-- place: the same ServiceMinder customer, house and unit (booking_same_place). An import that moves
-- a booking to another house or customer takes it off its job when it is no longer at the place of
-- the job's other bookings still booked: it goes to the job of its own install (sync_booked_jobs),
-- else a job of its own, as a first import of the file would put it. A started job keeps the day
-- it began on (the job is flagged for the office instead). Each booking on a job's card names its
-- own street.
-- ---------------------------------------------------------------------------
-- (a) Landlord R7-01, two days at 12 Elm Rd, crew A: one job. ServiceMinder corrects the second
-- day's location (the same booking) to the landlord's other rental, 48 Birch Ln (another ZIP).
select pg_temp.put('r7a', '87000001', 'R7-01', 6, 'Morgan Rentals', '555-010-0701', '12 Elm Rd', :'ca');
select pg_temp.put('r7a', '87000002', 'R7-01', 7, 'Morgan Rentals', '555-010-0701', '12 Elm Rd', :'ca', '{"crew_parts": ["Dense Pack Walls"]}');
select pg_temp.import('r7a');
do $$ begin
  assert pg_temp.job_of('r7a', '87000001') = pg_temp.job_of('r7a', '87000002'), 'one job of two days at 12 Elm Rd';
end $$;
select set_config('r7.elm', pg_temp.job_of('r7a', '87000001')::text, false);
select pg_temp.mv('r7a', '87000002', '{"street": "48 Birch Ln", "zip": "19702"}');
select pg_temp.import('r7a');
do $$ declare j jobs := pg_temp.job('r7a', '87000001'); n jobs := pg_temp.job('r7a', '87000002'); begin
  assert j.id = current_setting('r7.elm')::uuid, 'the first day keeps its job';
  assert n.id <> j.id, 'the day moved to 48 Birch Ln is no longer on 12 Elm Rd''s job';
  assert j.scheduled_start = pg_temp.day(6) and j.scheduled_days = 1, '12 Elm Rd: its one day: ' || row_to_json(j)::text;
  assert n.status = 'scheduled' and n.scheduled_start = pg_temp.day(7) and n.scheduled_days = 1 and n.crew_id = 'a9c00000-0000-0000-0000-000000000001',
    '48 Birch Ln: a job of its own on its day, crew A: ' || row_to_json(n)::text;
end $$;
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ declare v jsonb := pg_temp.crew_reads(pg_temp.job_of('r7a', '87000001')); w jsonb := pg_temp.crew_reads(pg_temp.job_of('r7a', '87000002')); begin
  assert v->>'street' = '12 Elm Rd' and v->'booking_days' = to_jsonb(array[pg_temp.day(6)]), 'crew A: 12 Elm Rd on its day only: ' || v::text;
  assert w->>'street' = '48 Birch Ln' and w->'booking_days' = to_jsonb(array[pg_temp.day(7)]), 'and 48 Birch Ln on its own: ' || coalesce(w::text, 'no row');
  assert pg_temp.shown_as('r7a', '87000002') = pg_temp.job_of('r7a', '87000002'), 'the moved booking is shown as its own job';
end $$;
reset role;
select pg_temp.as_who('');
-- (b) A started job: crew A starts landlord R7-02's two days at 14 Elm Rd; ServiceMinder moves the
-- second day to 50 Birch Ln. The started job keeps its first day; the second day is a job of its own.
select pg_temp.put('r7a', '87000011', 'R7-02', 0, 'Pat Rentals', '555-010-0702', '14 Elm Rd', :'ca');
select pg_temp.put('r7a', '87000012', 'R7-02', 1, 'Pat Rentals', '555-010-0702', '14 Elm Rd', :'ca');
select pg_temp.import('r7a');
set role authenticated;
select pg_temp.as_who(:'crewa');
select pg_temp.crew_job(pg_temp.job_of('r7a', '87000011'), 'in_progress');
reset role;
select pg_temp.as_who('');
select pg_temp.mv('r7a', '87000012', '{"street": "50 Birch Ln", "zip": "19702"}');
select pg_temp.import('r7a');
do $$ declare j jobs := pg_temp.job('r7a', '87000011'); n jobs := pg_temp.job('r7a', '87000012'); begin
  assert n.id <> j.id and n.status = 'scheduled' and n.scheduled_start = pg_temp.day(1), '50 Birch Ln: a job of its own: ' || row_to_json(n)::text;
  assert j.status = 'in_progress' and j.scheduled_start = pg_temp.day(0) and j.booking_flag is null, 'the started job keeps its day: ' || row_to_json(j)::text;
end $$;
-- (c) The day a started job began on moves to another house: the job keeps it (and its other
-- days), flagged for the office, and the crew's card names each day's own street.
select pg_temp.put('r7a', '87000021', 'R7-03', 0, 'Sam Rentals', '555-010-0703', '16 Elm Rd', :'ca');
select pg_temp.put('r7a', '87000022', 'R7-03', 1, 'Sam Rentals', '555-010-0703', '16 Elm Rd', :'ca');
select pg_temp.import('r7a');
set role authenticated;
select pg_temp.as_who(:'crewa');
select pg_temp.crew_job(pg_temp.job_of('r7a', '87000021'), 'in_progress');
reset role;
select pg_temp.as_who('');
select pg_temp.mv('r7a', '87000021', '{"street": "52 Birch Ln", "zip": "19702"}');
select pg_temp.import('r7a');
do $$ declare j jobs := pg_temp.job('r7a', '87000021'); begin
  assert pg_temp.job_of('r7a', '87000022') = j.id, 'the started job keeps the day it began on';
  assert j.status = 'in_progress' and j.booking_flag = 'changed_after_start', 'flagged for the office: ' || row_to_json(j)::text;
end $$;
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ declare v jsonb := pg_temp.crew_reads(pg_temp.job_of('r7a', '87000021')); begin
  assert v->'streets' = '["52 Birch Ln", "16 Elm Rd"]'::jsonb, 'each day of the card names its own house: ' || v::text;
end $$;
reset role;
select pg_temp.as_who('');
-- (d) Two customers named John Smith: the second day is booked on the wrong one (R7-11, 10 Maple
-- St), then corrected in ServiceMinder to R7-12 at 55 Oak Ave.
select pg_temp.put('r7b', '87100001', 'R7-11', 6, 'John Smith', '555-010-0711', '10 Maple St', :'ca');
select pg_temp.put('r7b', '87100002', 'R7-11', 7, 'John Smith', '555-010-0711', '10 Maple St', :'ca');
select pg_temp.import('r7b');
do $$ begin assert pg_temp.job_of('r7b', '87100001') = pg_temp.job_of('r7b', '87100002'), 'booked as one job'; end $$;
select pg_temp.mv('r7b', '87100002', '{"external_contact_id": "R7-12", "phone": "555-010-0712", "street": "55 Oak Ave"}');
select pg_temp.import('r7b');
do $$ declare n jobs := pg_temp.job('r7b', '87100002'); begin
  assert n.id <> pg_temp.job_of('r7b', '87100001'), 'the other John Smith''s day leaves the first one''s job';
  assert n.status = 'scheduled' and n.scheduled_start = pg_temp.day(7), 'a job of its own on its day: ' || row_to_json(n)::text;
  assert (pg_temp.job('r7b', '87100001')).scheduled_days = 1, 'the first John Smith''s job has its one day';
end $$;
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ begin
  assert (pg_temp.crew_reads(pg_temp.job_of('r7b', '87100002')))->>'street' = '55 Oak Ave', 'its card says 55 Oak Ave';
  assert (pg_temp.crew_reads(pg_temp.job_of('r7b', '87100001')))->'booking_days' = to_jsonb(array[pg_temp.day(6)]), '10 Maple St on its own day only';
end $$;
reset role;
select pg_temp.as_who('');
-- (e) A unit's booking ServiceMinder changes to another unit leaves the job of that unit (the
-- building's day, with no unit, stays).
select pg_temp.put('r7d3', '87320001', 'R7-33', 6, 'Lee Landlord', '555-010-0733', '34 Pine St', :'ca', '{"street2": "Unit A"}');
select pg_temp.put('r7d3', '87320002', 'R7-33', 7, 'Lee Landlord', '555-010-0733', '34 Pine St', :'ca');
select pg_temp.put('r7d3', '87320003', 'R7-33', 8, 'Lee Landlord', '555-010-0733', '34 Pine St', :'ca', '{"street2": "Unit A"}');
select pg_temp.import('r7d3');
do $$ begin assert cardinality(pg_temp.jobs_of('r7d3')) = 1, 'Unit A and the building: one job'; end $$;
select pg_temp.mv('r7d3', '87320003', '{"street2": "Unit B"}');
select pg_temp.import('r7d3');
do $$ begin
  assert pg_temp.job_of('r7d3', '87320003') <> pg_temp.job_of('r7d3', '87320001'), 'Unit B''s day leaves Unit A''s job';
  assert pg_temp.job_of('r7d3', '87320002') = pg_temp.job_of('r7d3', '87320001'), 'the building''s day stays';
end $$;
-- An import that changes nothing at the place leaves every job as it is.
select pg_temp.import('r7a');
select pg_temp.import('r7b');
do $$ begin
  assert pg_temp.job_of('r7a', '87000001') = current_setting('r7.elm')::uuid and pg_temp.job_of('r7a', '87000002') <> current_setting('r7.elm')::uuid,
    'the same jobs after the same file again';
  assert pg_temp.quotes_same(), 'no quote written';
end $$;
\echo '  ok R7 D1 a booking moved to another house or customer leaves the job; each day of a card names its house'

-- ---------------------------------------------------------------------------
-- R7 D2 "After the crew taps Complete, ServiceMinder moving the booking to the next day, or
-- lengthening it, leaves the crew no card for that day". A booking ServiceMinder changed (its date,
-- length or crew, or booked again) after the crew tapped Complete, whose days now run past the day
-- the job was completed, is not part of that work (booking_after_work): a job of its own when the
-- job has another booking, else the crew's phone has it as a booked install. The office sees the
-- job flagged.
-- ---------------------------------------------------------------------------
-- (a) Rory (R7-21) and Sam (R7-22): one-day installs today, crew A, who starts and completes both.
-- ServiceMinder moves Rory's booking to tomorrow and makes Sam's 2 days.
select pg_temp.put('r7c', '87200001', 'R7-21', 0, 'Rory Vance', '555-010-0721', '5 Quarry Ln', :'ca');
select pg_temp.put('r7c', '87200002', 'R7-22', 0, 'Sam Wells', '555-010-0722', '9 Ridge Rd', :'ca', '{"crew_parts": ["Dense Pack Walls"]}');
select pg_temp.import('r7c');
set role authenticated;
select pg_temp.as_who(:'crewa');
select pg_temp.crew_job(pg_temp.job_of('r7c', '87200001'), 'in_progress');
select pg_temp.crew_job(pg_temp.job_of('r7c', '87200001'), 'completed');
select pg_temp.crew_job(pg_temp.job_of('r7c', '87200002'), 'in_progress');
select pg_temp.crew_job(pg_temp.job_of('r7c', '87200002'), 'completed');
reset role;
select pg_temp.as_who('');
do $$ begin
  assert (pg_temp.job('r7c', '87200001')).status = 'completed' and (pg_temp.job('r7c', '87200002')).status = 'completed', 'both completed';
end $$;
select pg_temp.mv('r7c', '87200001', jsonb_build_object('starts_at', pg_temp.at(1)));
select pg_temp.mv('r7c', '87200002', '{"duration_minutes": 2880, "duration_text": "2 days"}');
select pg_temp.import('r7c');
do $$ declare r jobs := pg_temp.job('r7c', '87200001'); s jobs := pg_temp.job('r7c', '87200002'); begin
  assert r.status = 'completed' and r.booking_flag = 'changed_after_start', 'Rory''s job stays completed, flagged: ' || row_to_json(r)::text;
  assert s.status = 'completed' and s.booking_flag = 'changed_after_start', 'Sam''s too: lengthened after Complete: ' || row_to_json(s)::text;
end $$;
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ begin
  assert pg_temp.shown_as('r7c', '87200001') is null, 'crew A''s phone has Rory''s booking tomorrow as a booked install';
  assert pg_temp.shown_as('r7c', '87200002') is null, 'and Sam''s 2-day booking';
  assert (pg_temp.crew_reads(pg_temp.job_of('r7c', '87200001')))->>'status' = 'completed', 'Rory''s job is still completed on the phone';
end $$;
reset role;
select pg_temp.as_who('');
-- (b) Quinn (R7-23): a 2-day install booked as two days, crew A, completed on the first (finished
-- early: the second day stays on the job). ServiceMinder then moves the second day to the day after:
-- a job of its own, with crew A's card for its day.
select pg_temp.put('r7c', '87200011', 'R7-23', 0, 'Quinn Hale', '555-010-0723', '7 Quarry Ln', :'ca');
select pg_temp.put('r7c', '87200012', 'R7-23', 1, 'Quinn Hale', '555-010-0723', '7 Quarry Ln', :'ca', '{"crew_parts": ["Dense Pack Walls"]}');
select pg_temp.import('r7c');
set role authenticated;
select pg_temp.as_who(:'crewa');
select pg_temp.crew_job(pg_temp.job_of('r7c', '87200011'), 'in_progress');
select pg_temp.crew_job(pg_temp.job_of('r7c', '87200011'), 'completed');
reset role;
select pg_temp.as_who('');
do $$ begin
  assert pg_temp.job_of('r7c', '87200012') = pg_temp.job_of('r7c', '87200011'), 'finished early: the second day stays on the completed job';
end $$;
select pg_temp.mv('r7c', '87200012', jsonb_build_object('starts_at', pg_temp.at(2)));
select pg_temp.import('r7c');
do $$ declare j jobs := pg_temp.job('r7c', '87200011'); n jobs := pg_temp.job('r7c', '87200012'); begin
  assert n.id <> j.id and n.status = 'scheduled' and n.scheduled_start = pg_temp.day(2), 'the day moved after Complete: a job of its own: ' || row_to_json(n)::text;
  assert j.status = 'completed' and j.booking_flag is null, 'the completed job as the crew finished it: ' || row_to_json(j)::text;
end $$;
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ declare v jsonb := pg_temp.crew_reads(pg_temp.job_of('r7c', '87200012')); begin
  assert v->>'status' = 'scheduled' and v->'booking_days' = to_jsonb(array[pg_temp.day(2)]), 'crew A''s card for its day: ' || coalesce(v::text, 'no row');
end $$;
reset role;
select pg_temp.as_who('');
-- (c) Uma (R7-24): a booking ServiceMinder changes after Complete that stays on the day the job was
-- completed (a new arrival time) is still part of the work: no card, no flag.
select pg_temp.put('r7c', '87200021', 'R7-24', 0, 'Uma Reyes', '555-010-0724', '3 Linden Way', :'ca');
select pg_temp.import('r7c');
set role authenticated;
select pg_temp.as_who(:'crewa');
select pg_temp.crew_job(pg_temp.job_of('r7c', '87200021'), 'in_progress');
select pg_temp.crew_job(pg_temp.job_of('r7c', '87200021'), 'completed');
reset role;
select pg_temp.as_who('');
select pg_temp.mv('r7c', '87200021', jsonb_build_object('starts_at', pg_temp.at(0, 9), 'duration_minutes', 300));
select pg_temp.import('r7c');
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ begin
  assert pg_temp.shown_as('r7c', '87200021') = pg_temp.job_of('r7c', '87200021'), 'the same day: still the completed job''s';
end $$;
reset role;
select pg_temp.as_who('');
do $$ begin
  assert (pg_temp.job('r7c', '87200021')).booking_flag is null, 'no flag';
  assert pg_temp.quotes_same(), 'no quote written';
end $$;
-- (d) Bo (R7-25): a signed job crew A completes today; ServiceMinder then gives the booking to
-- crew B tomorrow. Crew B has it as a booked install, never crew A's signed scope or its actuals.
insert into auth.users (id) values ('00000000-0000-0000-0000-0000000009e6');
insert into profiles (id, role, full_name) values ('00000000-0000-0000-0000-0000000009e6', 'estimator', 'Estimator R7');
insert into customers (id, first_name, last_name, phone) values ('b9c00000-0000-0000-0000-000000000025', 'Bo', 'Sample', '(555) 010-0725');
insert into properties (id, customer_id, street, city, zip)
values ('b9c00000-0000-0000-0000-000000000125', 'b9c00000-0000-0000-0000-000000000025', '11 Quarry Ln', 'Newark', '19713');
insert into estimates (id, customer_id, property_id, estimator_id, status, coefficient_set_id, pricing_snapshot, pricing_snapshot_hash, crew_id)
values ('e9c00000-0000-0000-0000-000000000025', 'b9c00000-0000-0000-0000-000000000025', 'b9c00000-0000-0000-0000-000000000125',
        '00000000-0000-0000-0000-0000000009e6', 'sent', (select id from coefficient_sets where status = 'active'), '{}', 'r7-25', :'ca');
insert into estimate_areas (id, estimate_id, name, job_type, sqft)
values ('a9c10000-0000-0000-0000-000000000025', 'e9c00000-0000-0000-0000-000000000025', 'Main attic', 'attic', 900);
insert into quotes (id, estimate_id, version, status, pdf_path, pdf_sha256, snapshot, public_token_hash, expires_at, sent_by, sent_at)
values ('f9c00000-0000-0000-0000-000000000025', 'e9c00000-0000-0000-0000-000000000025', 1, 'sent', 'x/v1.pdf', 'sha-r7-25',
        '{"options": [{"tier": "better", "crewDays": 1, "price": 5000, "lines": [{"areaId": "a9c10000-0000-0000-0000-000000000025", "kind": "material", "product": "cellulose", "description": "Blown cellulose R-49", "qty": 30, "unit": "bag", "hours": 6}]}]}',
        'r7-token-25', now() + interval '30 days', '00000000-0000-0000-0000-0000000009e6', now() - interval '2 days');
-- Signed as the sign route writes it (the hard rule's mark moves with it).
update quotes set status = 'signed', signed_tier = 'better', signed_price = 5000, signed_at = now(), signer_name = 'Signer Sample'
 where id = 'f9c00000-0000-0000-0000-000000000025';
select set_config('r7.quotes', pg_temp.quotes_md5(), false);
select pg_temp.put('r7c', '87200031', 'R7-25', 0, 'Bo Sample', '555-010-0725', '11 Quarry Ln', :'ca');
select pg_temp.import('r7c');
set role authenticated;
select pg_temp.as_who(:'office');
do $$ declare r jsonb; begin r := link_job_quote(pg_temp.job_of('r7c', '87200031'), 'f9c00000-0000-0000-0000-000000000025'); end $$;
select pg_temp.as_who(:'crewa');
select pg_temp.crew_job(pg_temp.job_of('r7c', '87200031'), 'in_progress');
select pg_temp.crew_job(pg_temp.job_of('r7c', '87200031'), 'completed');
reset role;
select pg_temp.as_who('');
select pg_temp.mv('r7c', '87200031', jsonb_build_object('starts_at', pg_temp.at(1), 'crew_id', :'cb'));
select pg_temp.import('r7c');
set role authenticated;
select pg_temp.as_who(:'crewb');
do $$ begin assert not is_crew_job(pg_temp.job_of('r7c', '87200031')), 'crew B is no crew of crew A''s completed job'; end $$;
do $$ begin assert not exists (select 1 from crew_job_view where job_id = pg_temp.job_of('r7c', '87200031')), 'nor reads its signed scope'; end $$;
do $$ begin assert pg_temp.shown_as('r7c', '87200031') is null, 'crew B has the booking tomorrow as a booked install'; end $$;
select pg_temp.as_who(:'crewa');
do $$ begin
  assert exists (select 1 from crew_job_view where job_id = pg_temp.job_of('r7c', '87200031')), 'crew A still has its completed job''s scope';
end $$;
reset role;
select pg_temp.as_who('');
do $$ begin
  assert (pg_temp.job('r7c', '87200031')).status = 'completed' and (pg_temp.job('r7c', '87200031')).booking_flag = 'changed_after_start', 'flagged for the office';
  assert pg_temp.quotes_same(), 'no quote written';
end $$;
\echo '  ok R7 D2 a booking changed after Complete past the day of the work reaches the crew''s phone'

-- ---------------------------------------------------------------------------
-- R7 D3 "A booking with no unit joins two units' installs into one job". A booking with no unit
-- may join one unit's job, but never bridges two units: no job holds bookings of two units
-- (sync_booked_jobs and merge_booked_job check every booking still booked on both sides).
-- ---------------------------------------------------------------------------
-- (a) Landlord R7-31's duplex at 30 Pine St: Unit A on day 6 and Unit B on day 8 (two jobs), then
-- Air Sealing for the whole building, no unit, on day 7, the same crew.
select pg_temp.put('r7d', '87300001', 'R7-31', 6, 'Lee Landlord', '555-010-0731', '30 Pine St', :'ca', '{"street2": "Unit A"}');
select pg_temp.put('r7d', '87300003', 'R7-31', 8, 'Lee Landlord', '555-010-0731', '30 Pine St', :'ca', '{"street2": "Unit B"}');
select pg_temp.import('r7d');
do $$ begin assert pg_temp.job_of('r7d', '87300001') <> pg_temp.job_of('r7d', '87300003'), 'two units: two jobs'; end $$;
select pg_temp.put('r7d', '87300002', 'R7-31', 7, 'Lee Landlord', '555-010-0731', '30 Pine St', :'ca',
                   '{"parts": ["Air Sealing"], "crew_parts": ["Air Sealing"]}', 'Air Sealing');
select pg_temp.import('r7d');
do $$ declare a jobs := pg_temp.job('r7d', '87300001'); b jobs := pg_temp.job('r7d', '87300003'); begin
  assert b.id is not null and a.id <> b.id, 'still two jobs: the building''s day bridges no units';
  assert pg_temp.job_of('r7d', '87300002') in (a.id, b.id), 'the building''s day joins one of them';
  assert b.scheduled_start = pg_temp.day(8) and b.scheduled_days = 1, 'Unit B on its own day: ' || row_to_json(b)::text;
end $$;
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ declare v jsonb := pg_temp.crew_reads(pg_temp.job_of('r7d', '87300003')); begin
  assert v->>'street2' = 'Unit B' and v->'booking_days' = to_jsonb(array[pg_temp.day(8)]), 'crew A''s card: Unit B on its day: ' || v::text;
end $$;
reset role;
select pg_temp.as_who('');
-- (b) The same three bookings in a first import, in any order: the same two jobs.
select pg_temp.put('r7d2', '87310002', 'R7-32', 7, 'Lee Landlord', '555-010-0732', '32 Pine St', :'ca', '{}', 'Air Sealing');
select pg_temp.put('r7d2', '87310003', 'R7-32', 8, 'Lee Landlord', '555-010-0732', '32 Pine St', :'ca', '{"street2": "Unit B"}');
select pg_temp.put('r7d2', '87310001', 'R7-32', 6, 'Lee Landlord', '555-010-0732', '32 Pine St', :'ca', '{"street2": "Unit A"}');
select pg_temp.import('r7d2');
do $$ begin
  assert pg_temp.job_of('r7d2', '87310001') <> pg_temp.job_of('r7d2', '87310003'), 'a first import: two units, two jobs';
  assert pg_temp.job_of('r7d2', '87310002') = pg_temp.job_of('r7d2', '87310001'), 'the building''s day on the earlier unit''s job';
end $$;
do $$ begin assert pg_temp.quotes_same(), 'no quote written'; end $$;
\echo '  ok R7 D3 a booking with no unit never joins two units into one job'

-- ---------------------------------------------------------------------------
-- R7 D5 "A crew's Start then Undo start leaves the job marked as started for good". Undo start on
-- a job with nothing recorded (no actuals, no blower door test) and still booked clears its start:
-- the install's next day joins it as it would have without the tap.
-- ---------------------------------------------------------------------------
select pg_temp.put('r7f', '87500001', 'R7-51', 1, 'Tess Grant', '555-010-0751', '14 Willow Ct', :'ca');
select pg_temp.import('r7f');
set role authenticated;
select pg_temp.as_who(:'crewa');
select pg_temp.crew_job(pg_temp.job_of('r7f', '87500001'), 'in_progress');
select pg_temp.crew_job(pg_temp.job_of('r7f', '87500001'), 'scheduled');
reset role;
select pg_temp.as_who('');
do $$ declare j jobs := pg_temp.job('r7f', '87500001'); begin
  assert j.status = 'scheduled' and j.started_at is null, 'Undo start: not started: ' || row_to_json(j)::text;
end $$;
select pg_temp.put('r7f', '87500002', 'R7-51', 6, 'Tess Grant', '555-010-0751', '14 Willow Ct', :'ca', '{"crew_parts": ["Dense Pack Walls"]}');
select pg_temp.import('r7f');
do $$ declare j jobs := pg_temp.job('r7f', '87500001'); begin
  assert pg_temp.job_of('r7f', '87500002') = j.id, 'the install''s second day joins the job: one card';
  assert j.scheduled_days = 2, 'two days: ' || row_to_json(j)::text;
end $$;
-- A job with the crew's actuals keeps its start through Undo start.
select pg_temp.put('r7f', '87500011', 'R7-52', 1, 'Vic Grant', '555-010-0752', '16 Willow Ct', :'ca');
select pg_temp.import('r7f');
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ declare r jsonb; begin
  perform pg_temp.crew_job(pg_temp.job_of('r7f', '87500011'), 'in_progress');
  r := sync_job_actuals(gen_random_uuid(), pg_temp.job_of('r7f', '87500011'), jsonb_build_array(jsonb_build_object(
         'id', gen_random_uuid(), 'area_id', null, 'product', null, 'actual_drive_minutes', 20)));
  assert r->>'status' = 'applied', 'actuals saved: ' || r::text;
  perform pg_temp.crew_job(pg_temp.job_of('r7f', '87500011'), 'scheduled');
end $$;
reset role;
select pg_temp.as_who('');
do $$ declare j jobs := pg_temp.job('r7f', '87500011'); begin
  assert j.status = 'scheduled' and j.started_at is not null, 'with actuals the start stays: ' || row_to_json(j)::text;
  assert pg_temp.quotes_same(), 'no quote written';
end $$;
\echo '  ok R7 D5 Undo start with nothing recorded leaves the job not started'

-- ---------------------------------------------------------------------------
-- R7 D4 "The migration's backfill gives different jobs from a first import of the same file". The
-- backfill (production's path: December imported before the release) runs the same merge pass as an
-- import: one crew's Residential Retrofit on a Monday, Air Sealing on the Thursday and Residential
-- Retrofit on the Friday at one house are one job either way. (Last in the file: it runs the
-- migrations again, as the release does.)
-- ---------------------------------------------------------------------------
-- The same file as a first import, installs following ServiceMinder.
select pg_temp.put('r7e', '87400001', 'R7-41', pg_temp.monday(), 'Uma Linden', '555-010-0741', '3 Linden Way', :'ca');
select pg_temp.put('r7e', '87400002', 'R7-41', pg_temp.monday() + 3, 'Uma Linden', '555-010-0741', '3 Linden Way', :'ca',
                   '{"parts": ["Foam Kit"], "crew_parts": ["Foam Kit"]}', 'Air Sealing');
select pg_temp.put('r7e', '87400003', 'R7-41', pg_temp.monday() + 4, 'Uma Linden', '555-010-0741', '3 Linden Way', :'ca', '{"crew_parts": ["Dense Pack Walls"]}');
select pg_temp.import('r7e');
do $$ begin assert cardinality(pg_temp.jobs_of('r7e')) = 1, 'a first import: one job'; end $$;
-- Imported before the release, then the migrations.
update app_settings set value = '"koala"' where key = 'schedule.source';
insert into r7_file (src, ext, r)
select 'r7e2', ext, r || jsonb_build_object('external_contact_id', 'R7-42', 'street', '5 Linden Way') from r7_file where src = 'r7e';
select pg_temp.import('r7e2');
do $$ begin assert cardinality(pg_temp.jobs_of('r7e2')) = 0, 'no job before the release'; end $$;
update app_settings set value = '"serviceminder"' where key = 'schedule.source';
\ir ../../supabase/migrations/20261205000001_booked_jobs.sql
\ir ../../supabase/migrations/20261205000002_visit_links.sql
-- The crew views are the crew app migration's now (an estimator reads them): it runs after this one.
\ir ../../supabase/migrations/20261224000001_crew_app_roof_sheet.sql
do $$ declare j jobs := pg_temp.job('r7e2', '87400001'); begin
  assert cardinality(pg_temp.jobs_of('r7e2')) = 1, 'the backfill: one job, as the first import';
  assert j.scheduled_start = pg_temp.day(pg_temp.monday()) and j.scheduled_days = 3, 'Monday, Thursday and Friday: ' || row_to_json(j)::text;
end $$;
-- The unchanged file again after the release changes nothing.
select pg_temp.import('r7e2');
do $$ begin
  assert cardinality(pg_temp.jobs_of('r7e2')) = 1, 'still one job';
  assert pg_temp.quotes_same(), 'every quotes row as it was';
end $$;
\echo '  ok R7 D4 the backfill gives the jobs a first import gives'

delete from app_settings where key = 'schedule.source';
\echo '  ok'

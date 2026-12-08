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

delete from app_settings where key = 'schedule.source';
\echo '  ok'

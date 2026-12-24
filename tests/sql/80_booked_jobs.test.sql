-- Booked installs are jobs (20261205000001_booked_jobs.sql). Not scheduled in ServiceMinder (no
-- 'schedule.source' setting): Koala works as before (a booking is no job; signing makes a job with no
-- date, which the crews see once dated). Scheduled in ServiceMinder: the migration's backfill makes
-- one job per booked install and never writes an appointment; an import makes and moves jobs (the
-- same file twice changes nothing); a moved booking moves its job, a started job is flagged, not
-- moved; a removed booking cancels a job not started and a booking that comes back reopens it; a
-- 2-day booking and a second crew make one job; a row the emails made and the file then adopted
-- stays one job; signing makes no job: the quote waits, and goes on the customer's booked job only
-- through its estimate's ServiceMinder visit (else the office links it, and may unlink it); no job
-- is ever made, merged or deleted by a link; crews see their own booked jobs only, never a $ amount
-- or the revenue; crew status, actuals with no area and a test-out work on a booked job; the office
-- cannot change the date or crew of a booked job, may reopen one it cancelled, and a change in
-- ServiceMinder reopens it; every quotes row and every appointments row is the same, md5 for md5,
-- across all of it; and running the migration again changes nothing. Made-up people, 555 numbers
-- and example streets only. Runs after the earlier test files, so every id here is new; the
-- bookings are January 2027 rows of their own source ('bjsm'), so the other files' appointments are
-- not in their window.

\set owner  '00000000-0000-0000-0000-0000000008d1'
\set office '00000000-0000-0000-0000-0000000008d2'
\set est    '00000000-0000-0000-0000-0000000008d3'
\set crewa  '00000000-0000-0000-0000-0000000008d4'
\set crewb  '00000000-0000-0000-0000-0000000008d5'
\set crewc  '00000000-0000-0000-0000-0000000008d6'

insert into auth.users (id) values (:'owner'), (:'office'), (:'est'), (:'crewa'), (:'crewb'), (:'crewc');
insert into profiles (id, role, full_name) values
  (:'owner', 'owner', 'Owner BJ'), (:'office', 'office', 'Office BJ'), (:'est', 'estimator', 'Estimator BJ'),
  (:'crewa', 'crew', 'Crew Lead BJ-A'), (:'crewb', 'crew', 'Crew Lead BJ-B'), (:'crewc', 'crew', 'Crew Lead BJ-C');
insert into crews (id, name, size, blended_hourly_cost) values
  ('a8000000-0000-0000-0000-000000000001', 'Crew BJ-A', 2, 35),
  ('a8000000-0000-0000-0000-000000000002', 'Crew BJ-B', 2, 35),
  ('a8000000-0000-0000-0000-000000000003', 'Crew BJ-C', 2, 35);
insert into crew_members (crew_id, profile_id, is_lead) values
  ('a8000000-0000-0000-0000-000000000001', :'crewa', true),
  ('a8000000-0000-0000-0000-000000000002', :'crewb', true),
  ('a8000000-0000-0000-0000-000000000003', :'crewc', true);

-- The hard rule's proof: every appointments row and every quotes row, as one md5 each.
create function pg_temp.appts_md5() returns text language sql as $$
  select md5(coalesce(string_agg(row_to_json(a)::text, ',' order by a.id), '')) from appointments a
$$;
create function pg_temp.quotes_md5() returns text language sql as $$
  select md5(coalesce(string_agg(row_to_json(q)::text, ',' order by q.id), '')) from quotes q
$$;
create function pg_temp.jobs_md5() returns text language sql as $$
  select md5(coalesce((select string_agg(row_to_json(j)::text, ',' order by j.id) from jobs j), '') || '|' ||
             coalesce((select string_agg(row_to_json(b)::text, ',' order by b.appointment_id) from job_bookings b), ''))
$$;
create function pg_temp.mark(p_name text) returns void language sql as $$
  select set_config('bj.' || p_name || '_appts', pg_temp.appts_md5(), false),
         set_config('bj.' || p_name || '_quotes', pg_temp.quotes_md5(), false);
$$;
create function pg_temp.same(p_name text) returns boolean language sql as $$
  select pg_temp.appts_md5() = current_setting('bj.' || p_name || '_appts')
     and pg_temp.quotes_md5() = current_setting('bj.' || p_name || '_quotes')
$$;

-- The ServiceMinder download, as the import page builds it: one row per booking in bj_file, all of
-- them imported each time (the window is January: a row left out is removed).
create temp table bj_file (ext text primary key, r jsonb not null);
create function pg_temp.bj_put(p_ext text, p_contact text, p_service text, p_starts text, p_name text, p_phone text,
                               p_street text, p_zip text, p_crew text, p_kind text default 'install', p_extra jsonb default '{}')
returns void language sql as $$
  insert into bj_file (ext, r) values (p_ext, jsonb_build_object(
    'external_id', p_ext, 'external_contact_id', p_contact, 'service', p_service, 'kind', p_kind,
    'starts_at', p_starts, 'duration_minutes', 480, 'duration_text', '8 hours', 'timeframe', '8-10 AM',
    'customer_name', p_name, 'email', null, 'phone', p_phone, 'street', p_street, 'street2', null,
    'city', 'Newark', 'state', 'DE', 'zip', p_zip, 'parts', '["R-49 blown cellulose"]'::jsonb,
    'crew_parts', '["R-49 blown cellulose"]'::jsonb, 'agent_name', 'Agent Example', 'additional_agents', '[]'::jsonb,
    'assigned_profile_id', null, 'crew_id', p_crew, 'notes', null, 'flash_message', null, 'constraints_text', null,
    'custom_fields', '{}'::jsonb) || p_extra)
  on conflict (ext) do update set r = excluded.r
$$;
create function pg_temp.bj_set(p_ext text, p_patch jsonb) returns void language sql as $$
  update bj_file set r = r || p_patch where ext = p_ext
$$;
-- (Its jobs are made when the import commits: each call here is a statement of its own.)
create function pg_temp.bj_import() returns jsonb language sql as $$
  select appointments_apply_import(
    '{"source": "bjsm", "filename": "2027-January.csv", "window_start": "2027-01-01", "window_end": "2027-01-31", "tz": "America/New_York"}',
    coalesce((select jsonb_agg(r order by ext) from bj_file), '[]'))
$$;
-- (Security definer: the tests look a booking's ids up as any role; crews read neither table.)
create function pg_temp.appt(p_ext text) returns uuid language sql security definer as $$
  select id from public.appointments where source = 'bjsm' and external_id = p_ext
$$;
create function pg_temp.job_of(p_ext text) returns uuid language sql security definer as $$
  select b.job_id from public.job_bookings b where b.appointment_id = pg_temp.appt(p_ext)
$$;
create function pg_temp.job(p_ext text) returns jobs language sql as $$
  select j from jobs j where j.id = pg_temp.job_of(p_ext)
$$;
grant execute on function pg_temp.job_of(text), pg_temp.appt(text) to authenticated;
-- Whether a row a crew reads shows an amount: the amount anywhere in its words, but not inside an
-- id (job and booking ids are random here, and a random id holds any four digits now and then).
create function pg_temp.shows(p_row text, p_amount text) returns boolean language sql as $$
  select regexp_replace(p_row, '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', '', 'g') ~ p_amount
$$;
grant execute on function pg_temp.shows(text, text) to authenticated;
do $$ begin
  assert pg_temp.shows('{"price": 6100}', '6100') and pg_temp.shows('{"notes": "Paid $6100.00"}', '6100')
     and pg_temp.shows('{"total": "6100", "job_id": "0b6100aa-1111-4222-8333-444455556666"}', '6100'),
    'an amount shows wherever it is in the row';
  assert not pg_temp.shows('{"job_id": "0b6100aa-1111-4222-8333-444455556666", '
                           '"appointment_ids": ["1c2d3e4f-6100-4abc-8def-016100aabbcc"]}', '6100'),
    'an id that happens to hold the digits is not an amount';
end $$;

-- ---------------------------------------------------------------------------
-- Structure and grants
-- ---------------------------------------------------------------------------
do $$
declare p text; f text;
begin
  assert business_time_zone() = 'America/New_York', 'the business time zone (lib/format.ts BUSINESS_TIME_ZONE)';
  assert (select relrowsecurity from pg_class where oid = 'public.job_bookings'::regclass), 'RLS is on for job_bookings';
  -- The app (main's code too, during a release) embeds jobs' quote as quote:quotes(...): no other
  -- table may tie jobs to quotes, or PostgREST finds two relationships and refuses the embed.
  assert (select count(*) from pg_constraint c
           where c.contype = 'f' and c.conrelid <> 'public.jobs'::regclass
             and exists (select 1 from pg_constraint x where x.contype = 'f' and x.conrelid = c.conrelid and x.confrelid = 'public.jobs'::regclass)
             and c.confrelid = 'public.quotes'::regclass) = 0,
    'only jobs.quote_id ties a job to a quote (an unambiguous embed both ways)';
  foreach p in array array['select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger'] loop
    assert not has_table_privilege('anon', 'public.job_bookings', p), format('the public has no %s privilege on job_bookings', p);
    assert not has_table_privilege('anon', 'public.crew_booked_job_view', p), format('the public has no %s privilege on crew_booked_job_view', p);
  end loop;
  assert has_table_privilege('authenticated', 'public.job_bookings', 'select'), 'signed-in users read job_bookings (through RLS)';
  assert has_table_privilege('authenticated', 'public.crew_booked_job_view', 'select'), 'signed-in users read the crew view';
  foreach p in array array['insert', 'update', 'delete', 'truncate'] loop
    assert not has_table_privilege('authenticated', 'public.job_bookings', p), format('nobody signed in can %s job_bookings', p);
    assert not has_table_privilege('authenticated', 'public.crew_booked_job_view', p), format('nobody signed in can %s through the crew view', p);
  end loop;
  assert (select reloptions from pg_class where oid = 'public.crew_booked_job_view'::regclass) @> array['security_barrier=true'],
    'the crew view is a security barrier';
  assert (select count(*) from information_schema.columns where table_schema = 'public'
            and table_name in ('crew_booked_job_view', 'job_bookings', 'crew_appointment_view')
            and column_name ~ '(price|cost|margin|revenue|financ)') = 0, 'no money column in the booked job views';
  assert (select string_agg(column_name, ',' order by ordinal_position) from information_schema.columns
           where table_schema = 'public' and table_name = 'crew_booked_job_view') =
         'job_id,status,scheduled_start,scheduled_days,crew_id,started_at,completed_at,signed,booking_flag,booking_days,'
         'appointment_ids,appointment_id,starts_at,duration_minutes,duration_text,timeframe,service,customer_name,phone,'
         'street,street2,city,state,zip,crew_parts,notes,flash_message,custom_fields,job_crew_notes,bookings',
    'crew_booked_job_view: the columns the crew app reads';
  -- Only the import's trigger, signing and the office's two functions run the booking functions.
  foreach f in array array['sync_booked_jobs()', 'refresh_booked_job(uuid, boolean)', 'attach_booked_quotes(uuid[], uuid[])',
                           'booked_quote_pairs()', 'put_quote_on_job(uuid, uuid, text)', 'booking_same_install(appointments, appointments)',
                           'booking_same_house(text, text, text, text, text, text)', 'booked_job_first_day(uuid)'] loop
    assert not has_function_privilege('authenticated', f, 'execute'), format('signed-in users cannot run %s', f);
    assert not has_function_privilege('anon', f, 'execute'), format('nor can the public: %s', f);
  end loop;
  assert has_function_privilege('authenticated', 'link_job_quote(uuid, uuid)', 'execute')
     and has_function_privilege('authenticated', 'unlink_job_quote(uuid)', 'execute'), 'signed-in users call link and unlink (they check the role)';
  assert not has_function_privilege('anon', 'link_job_quote(uuid, uuid)', 'execute')
     and not has_function_privilege('anon', 'unlink_job_quote(uuid)', 'execute'), 'the public cannot';
  -- The office's link moves a quote, never a booking: the booking link functions are gone.
  assert to_regprocedure('link_job_booking(uuid, uuid)') is null and to_regprocedure('unlink_job_booking(uuid)') is null
     and to_regprocedure('merge_booked_job(uuid, uuid, uuid, text)') is null, 'no function moves a booking or merges a job';
  assert (select is_nullable from information_schema.columns where table_name = 'jobs' and column_name = 'quote_id') = 'YES'
     and (select is_nullable from information_schema.columns where table_name = 'jobs' and column_name = 'estimate_id') = 'YES',
    'a job may have no quote and no estimate';
  assert (select is_nullable from information_schema.columns where table_name = 'blower_door_tests' and column_name = 'estimate_id') = 'YES',
    'a reading may be on a job with no estimate';
  assert (select condeferrable and condeferred from pg_constraint where conname = 'appointments_booked_job'),
    'the import''s jobs are made when it commits (a deferred trigger)';
  -- The house keys (lib/appointments/matchKeys.ts is the same).
  assert booking_street_key('12 Example Road, Apt. 4', '19801-1234') = '12 example rd apt 4|19801'
     and booking_street_key('12 example rd apt 4', '19801') = '12 example rd apt 4|19801'
     and booking_street_key('12 Example Rd', '') is null, 'street: normalized, with the first 5 digits of the ZIP';
  assert booking_same_house('34 Fictional Ave', 'Apt 2', '19713', '34 Fictional Ave, Apt 2', null, '19713')
     and not booking_same_house('34 Fictional Ave', 'Apt 2', '19713', '34 Fictional Ave', 'Apt 3', '19713')
     and booking_same_house('34 Fictional Ave', null, '19713', '34 Fictional Avenue #2', null, '19713')
     and booking_same_house('1 Example Rd', null, '19801', '', null, '19801') is null, 'a house and its unit';
  assert not schedule_follows_serviceminder(), 'a database with no ServiceMinder import is not scheduled there';
end $$;

-- ---------------------------------------------------------------------------
-- Not scheduled in ServiceMinder: as before. A booking is no job; signing makes a job with no date
-- that the crews see once the office dates it (owner decision 6).
-- ---------------------------------------------------------------------------
-- Pat: a 2-day install on crew A. Robin: one booking, two crews (A and B) the same morning.
-- Casey: crew A. Jamie: crew B only. Jordan: an estimate visit (never a job).
select pg_temp.bj_put('BJ-1', 'K-1', 'Attic Insulation', '2027-01-11T13:00:00Z', 'Pat Example', '555-010-0101', '1 Example Rd', '19801', 'a8000000-0000-0000-0000-000000000001');
select pg_temp.bj_put('BJ-2', 'K-1', 'Attic Insulation', '2027-01-12T13:00:00Z', 'Pat Example', '555-010-0101', '1 Example Rd', '19801', 'a8000000-0000-0000-0000-000000000001');
select pg_temp.bj_put('BJ-3', 'K-2', 'Attic Insulation', '2027-01-13T14:00:00Z', 'Robin Sample', '555-010-0102', '2 Example Rd', '19801', 'a8000000-0000-0000-0000-000000000001');
select pg_temp.bj_put('BJ-4', 'K-2', 'Attic Insulation', '2027-01-13T14:00:00Z', 'Robin Sample', '555-010-0102', '2 Example Rd', '19801', 'a8000000-0000-0000-0000-000000000002');
-- Casey's booking text carries prices everywhere a crew reads (they never reach a crew).
select pg_temp.bj_put('BJ-5', 'K-3', 'Attic Insulation $2,400', '2027-01-20T14:00:00Z', 'Casey Example', '555-010-0103', '3 Example Rd', '19801', 'a8000000-0000-0000-0000-000000000001',
  'install', jsonb_build_object('timeframe', '8-10 AM ($50 trip)', 'duration_text', '$45 1 day',
    'crew_parts', jsonb_build_array('R-49 blown cellulose', 'Baffles ($120)', '$35'),
    'notes', E'Deposit $500 paid.\nGate code 4411.\nBalance due $  450 on completion.',
    'flash_message', 'Collect $1,200 at the door',
    'custom_fields', jsonb_build_object('Attic access', 'Hatch ($50 fee)', 'Price quoted', '4000', 'Pets', 'Dog')));
select pg_temp.bj_put('BJ-6', 'K-4', 'Home Evaluation', '2027-01-14T15:00:00Z', 'Jordan Example', '555-010-0104', '4 Example Rd', '19801', null, 'estimate');
select pg_temp.bj_put('BJ-7', 'K-9', 'Attic Insulation', '2027-01-15T14:00:00Z', 'Jamie Example', '555-010-0109', '9 Example Rd', '19801', 'a8000000-0000-0000-0000-000000000002');
select pg_temp.bj_import();

-- Koala customers. Uma signs while installs are not scheduled in ServiceMinder.
insert into customers (id, first_name, last_name, phone, email) values
  ('b8000000-0000-0000-0000-000000000001', 'Alex', 'Sample', '(555) 010-0120', 'alex@example.com'),
  ('b8000000-0000-0000-0000-000000000002', 'Sam', 'Sample', '(555) 010-0121', null),
  ('b8000000-0000-0000-0000-000000000003', 'Drew', 'Sample', '(555) 010-0122', null),
  ('b8000000-0000-0000-0000-000000000004', 'Bea', 'Sample', '(555) 010-0123', 'bea@example.com'),
  ('b8000000-0000-0000-0000-000000000005', 'Uma', 'Sample', '(555) 010-0124', null);
insert into properties (id, customer_id, street, city, zip) values
  ('b8000000-0000-0000-0000-000000000101', 'b8000000-0000-0000-0000-000000000001', '12 Example Road', 'Newark', '19806'),
  ('b8000000-0000-0000-0000-000000000102', 'b8000000-0000-0000-0000-000000000002', '13 Example Rd', 'Newark', '19806'),
  ('b8000000-0000-0000-0000-000000000103', 'b8000000-0000-0000-0000-000000000003', '14 Example Rd', 'Newark', '19806'),
  ('b8000000-0000-0000-0000-000000000104', 'b8000000-0000-0000-0000-000000000004', '15 Example Rd', 'Newark', '19806'),
  ('b8000000-0000-0000-0000-000000000105', 'b8000000-0000-0000-0000-000000000005', '16 Example Rd', 'Newark', '19806');
insert into estimates (id, customer_id, property_id, estimator_id, status, coefficient_set_id, pricing_snapshot, pricing_snapshot_hash, crew_id)
select ('e8000000-0000-0000-0000-00000000000' || n)::uuid, ('b8000000-0000-0000-0000-00000000000' || n)::uuid,
       ('b8000000-0000-0000-0000-00000000010' || n)::uuid, :'est', 'sent', (select id from coefficient_sets where status = 'active'), '{}', 'bj-' || n,
       'a8000000-0000-0000-0000-000000000003'
  from generate_series(1, 5) n;
insert into quotes (id, estimate_id, version, status, pdf_path, pdf_sha256, snapshot, public_token_hash, expires_at, sent_by, sent_at)
select ('f8000000-0000-0000-0000-00000000000' || n)::uuid, ('e8000000-0000-0000-0000-00000000000' || n)::uuid, 1, 'sent', 'x/v1.pdf', 'sha-bj-' || n,
       '{"options": [{"tier": "better", "crewDays": 3, "price": 6100}]}', 'bj-token-' || n, '2027-01-14T14:00:00Z', :'est', '2027-01-04T14:00:00Z'
  from generate_series(1, 5) n;
-- Uma's quote, with one area in its frozen input so crew_job_view has a row for it.
insert into estimate_areas (id, estimate_id, name, job_type, sqft)
values ('a8100000-0000-0000-0000-000000000005', 'e8000000-0000-0000-0000-000000000005', 'Main attic', 'attic', 900);
update quotes set status = 'signed', signed_tier = 'better', signed_price = 5200, signed_at = '2027-01-04T15:00:00Z'
 where id = 'f8000000-0000-0000-0000-000000000005';
select set_config('bj.uma', (select id::text from jobs where quote_id = 'f8000000-0000-0000-0000-000000000005'), false);
do $$ declare j jobs; begin
  assert (select count(*) from job_bookings where appointment_id in (select id from appointments where source = 'bjsm')) = 0,
    'not scheduled in ServiceMinder: a booking is no job';
  select * into j from jobs where id = nullif(current_setting('bj.uma'), '')::uuid;
  assert j.id is not null, 'signing makes the job, as before';
  assert j.scheduled_start is null and j.scheduled_days = 3 and j.crew_id = 'a8000000-0000-0000-0000-000000000003' and j.status = 'scheduled'
     and j.revenue = 5200, 'with no date, the quote''s days, the estimate''s crew and the price: ' || row_to_json(j)::text;
end $$;
set role authenticated;
select set_config('request.jwt.claim.sub', :'crewc', false);
do $$ begin
  assert (select count(*) from crew_job_view where job_id = current_setting('bj.uma')::uuid) = 0, 'no date: crew C does not see Uma''s job';
end $$;
select set_config('request.jwt.claim.sub', :'office', false);
do $$ begin
  assert (select count(*) from crew_job_view where job_id = current_setting('bj.uma')::uuid) = 1, 'the office does';
  assert (select count(*) from crew_appointment_view where appointment_id = pg_temp.appt('BJ-1') and job_id is null) = 1,
    'a booking stays a booking for the crew app';
end $$;
update jobs set scheduled_start = '2027-02-02' where id = current_setting('bj.uma')::uuid;
select set_config('request.jwt.claim.sub', :'crewc', false);
do $$ begin
  assert (select count(*) from crew_job_view where job_id = current_setting('bj.uma')::uuid) = 1, 'with a date, crew C sees it';
end $$;
reset role;
select set_config('request.jwt.claim.sub', '', false);

-- ---------------------------------------------------------------------------
-- Scheduled in ServiceMinder from now on. The backfill, as on production: the bookings were
-- imported before the migration, then the migration runs. One job per booked house; no appointment
-- and no quote written.
-- ---------------------------------------------------------------------------
insert into app_settings (key, value) values ('schedule.source', '"serviceminder"');
select pg_temp.mark('pre');
select set_config('bj.audit_pre', (select count(*)::text from audit_log where action = 'job.booked'), false);
select set_config('bj.uma_before', (select row_to_json(j)::text from jobs j where j.id = current_setting('bj.uma')::uuid), false);
\ir ../../supabase/migrations/20261205000001_booked_jobs.sql
do $$
declare j jobs;
begin
  assert schedule_follows_serviceminder(), 'scheduled in ServiceMinder';
  assert pg_temp.same('pre'), 'the migration and its backfill write no appointment and no quote (md5 of every row)';
  assert (select count(*) from job_bookings where appointment_id in (select id from appointments where source = 'bjsm')) = 6,
    'every install is on a job (the visit is not)';
  assert pg_temp.job_of('BJ-6') is null, 'an estimate visit is never a job';
  assert (select count(distinct job_id) from job_bookings where appointment_id in (select id from appointments where source = 'bjsm')) = 4,
    'four houses, four jobs';
  assert (select count(*) from audit_log where action = 'job.booked')
         >= current_setting('bj.audit_pre')::int + 4, 'each new job is audited';
  assert (select row_to_json(x)::text from jobs x where x.id = current_setting('bj.uma')::uuid) = current_setting('bj.uma_before'),
    'a job signed before is left as it is (no booking: the office''s)';

  j := pg_temp.job('BJ-1');
  assert pg_temp.job_of('BJ-2') = j.id, 'the 2-day booking is one job';
  assert j.quote_id is null and j.estimate_id is null and j.revenue is null and j.status = 'scheduled', 'a booked job: no quote, no price, scheduled';
  assert j.scheduled_start = '2027-01-11' and j.scheduled_days = 2 and j.crew_id = 'a8000000-0000-0000-0000-000000000001',
    'its first day, its two days and its crew: ' || row_to_json(j)::text;
  j := pg_temp.job('BJ-3');
  assert pg_temp.job_of('BJ-4') = j.id, 'a second crew on the same booking is the same job';
  assert j.scheduled_start = '2027-01-13' and j.scheduled_days = 1 and j.crew_id = 'a8000000-0000-0000-0000-000000000001',
    'one day, the first booking''s crew: ' || row_to_json(j)::text;
  assert (select scheduled_start from jobs where id = pg_temp.job_of('BJ-5')) = '2027-01-20', 'Casey''s job on its New York date';
  assert (select crew_id from jobs where id = pg_temp.job_of('BJ-7')) = 'a8000000-0000-0000-0000-000000000002', 'Jamie''s job on crew B';
  assert (select count(*) from appointments a where a.kind = 'install' and a.status = 'scheduled'
            and not exists (select 1 from job_bookings b where b.appointment_id = a.id)) = 0,
    'no install still booked is left without a job';
  assert (select count(*) from jobs x where exists (select 1 from job_bookings b where b.job_id = x.id)
            and x.status = 'scheduled'
            and x.scheduled_start <> (select min((a.starts_at at time zone 'America/New_York')::date)
                                        from job_bookings b join appointments a on a.id = b.appointment_id
                                       where b.job_id = x.id and a.kind = 'install' and a.status = 'scheduled')) = 0,
    'every booked job starts on its first booked New York day';
end $$;

-- Running the migration again changes nothing: no job, no booking link, no audit row, no appointment.
select set_config('bj.jobs_run1', pg_temp.jobs_md5(), false);
select set_config('bj.audit_run1', (select count(*)::text from audit_log), false);
\ir ../../supabase/migrations/20261205000001_booked_jobs.sql
-- The crew views are the crew app migration's now (an estimator reads them): it runs after this one.
\ir ../../supabase/migrations/20261224000001_crew_app_roof_sheet.sql
do $$ begin
  assert pg_temp.jobs_md5() = current_setting('bj.jobs_run1'), 'running the migration again changes no job and no link';
  assert (select count(*) from audit_log) = current_setting('bj.audit_run1')::int, 'and writes nothing to the audit log';
  assert pg_temp.same('pre'), 'and no appointment or quote';
  assert (select tgenabled from pg_trigger where tgname = 'appointments_booked_job') = 'O', 'the import keeps jobs up to date from now on';
end $$;

-- ---------------------------------------------------------------------------
-- Imports: the same file again changes nothing; a new 2-day booking is one job; the same contact
-- at another house is another job
-- ---------------------------------------------------------------------------
select set_config('bj.r1', pg_temp.bj_import()::text, false);
do $$ begin
  assert current_setting('bj.r1')::jsonb - 'import_id' = '{"added": 0, "updated": 0, "unchanged": 7, "removed": 0}', current_setting('bj.r1');
  assert pg_temp.jobs_md5() = current_setting('bj.jobs_run1'), 're-importing an unchanged file changes no job';
end $$;

select pg_temp.bj_put('BJ-8', 'K-5', 'Crawl Space', '2027-01-18T14:00:00Z', 'Morgan Example', '555-010-0105', '5 Example Rd', '19801', 'a8000000-0000-0000-0000-000000000001');
select pg_temp.bj_put('BJ-9', 'K-5', 'Crawl Space', '2027-01-19T14:00:00Z', 'Morgan Example', '555-010-0105', '5 Example Rd', '19801', 'a8000000-0000-0000-0000-000000000001');
-- The same contact and service at another house the same week is another job (one card per house).
select pg_temp.bj_put('BJ-10', 'K-5', 'Crawl Space', '2027-01-19T14:00:00Z', 'Morgan Example', '555-010-0105', '50 Other Rd', '19801', 'a8000000-0000-0000-0000-000000000002');
select set_config('bj.r2', pg_temp.bj_import()::text, false);
do $$
declare j jobs := pg_temp.job('BJ-8');
begin
  assert current_setting('bj.r2')::jsonb->>'added' = '3', current_setting('bj.r2');
  assert pg_temp.job_of('BJ-9') = j.id and j.scheduled_start = '2027-01-18' and j.scheduled_days = 2, 'an imported 2-day booking is one job of 2 days';
  assert pg_temp.job_of('BJ-10') <> j.id, 'the other house is its own job';
  assert (select count(*) from audit_log where action = 'job.booking_joined' and row_id = j.id::text) = 1,
    'the second day joining is audited';
end $$;

-- The import writes the appointments it always wrote, and nothing more: the same import with and
-- without the jobs trigger leaves every appointment the same (but its import id).
create function pg_temp.appts_md5_but_import() returns text language sql as $$
  select md5(coalesce(string_agg((row_to_json(a)::jsonb - 'last_import_id')::text, ',' order by a.id), '')) from appointments a
$$;
select pg_temp.bj_set('BJ-5', '{"starts_at": "2027-01-22T14:00:00Z"}');
do $$
declare v_without text;
begin
  begin
    alter table appointments disable trigger appointments_booked_job;
    perform pg_temp.bj_import();
    v_without := pg_temp.appts_md5_but_import();
    raise exception 'undo' using errcode = 'P0001';
  exception when raise_exception then null;
  end;
  assert (select tgenabled from pg_trigger where tgname = 'appointments_booked_job') = 'O', 'the trigger is back';
  perform pg_temp.bj_import();
  set constraints all immediate;
  assert pg_temp.appts_md5_but_import() = v_without, 'the jobs trigger writes no appointment during an import';
  -- A moved booking moves its job.
  assert (pg_temp.job('BJ-5')).scheduled_start = '2027-01-22', 'Casey''s booking moved to the 22nd, and the job with it';
end $$;

-- ---------------------------------------------------------------------------
-- A started job is flagged, not moved; moved back, the flag goes
-- ---------------------------------------------------------------------------
set role authenticated;
select set_config('request.jwt.claim.sub', :'crewa', false);
do $$ declare r jsonb; begin
  r := crew_set_job_status(pg_temp.job_of('BJ-5'), 'in_progress');
  assert r->>'status' = 'in_progress', 'crew A starts its booked job: ' || r::text;
end $$;
reset role;
select set_config('request.jwt.claim.sub', '', false);
select pg_temp.bj_set('BJ-5', '{"starts_at": "2027-01-25T14:00:00Z"}');
select pg_temp.bj_import();
do $$ declare j jobs := pg_temp.job('BJ-5'); begin
  assert j.scheduled_start = '2027-01-22' and j.status = 'in_progress' and j.booking_flag = 'changed_after_start',
    'a started job keeps its date and is flagged: ' || row_to_json(j)::text;
end $$;
select pg_temp.bj_set('BJ-5', '{"starts_at": "2027-01-22T14:00:00Z"}');
select pg_temp.bj_import();
do $$ begin
  assert (pg_temp.job('BJ-5')).booking_flag is null, 'the booking back on the job''s day clears the flag';
end $$;

-- ---------------------------------------------------------------------------
-- A removed booking cancels a job not started; back, it reopens. A started job is only flagged.
-- ---------------------------------------------------------------------------
delete from bj_file where ext in ('BJ-3', 'BJ-4', 'BJ-5');
select set_config('bj.r3', pg_temp.bj_import()::text, false);
do $$
declare j jobs := pg_temp.job('BJ-3');
begin
  assert current_setting('bj.r3')::jsonb->>'removed' = '3', current_setting('bj.r3');
  assert j.status = 'cancelled' and j.cancelled_by_booking, 'the removed booking cancels Robin''s job: ' || row_to_json(j)::text;
  j := pg_temp.job('BJ-5');
  assert j.status = 'in_progress' and j.booking_flag = 'booking_removed', 'Casey''s started job is only flagged: ' || row_to_json(j)::text;
  assert (select count(*) from audit_log where action = 'job.cancelled_by_booking' and row_id = pg_temp.job_of('BJ-3')::text) = 1, 'audited';
end $$;
select pg_temp.bj_put('BJ-3', 'K-2', 'Attic Insulation', '2027-01-13T14:00:00Z', 'Robin Sample', '555-010-0102', '2 Example Rd', '19801', 'a8000000-0000-0000-0000-000000000001');
select pg_temp.bj_put('BJ-4', 'K-2', 'Attic Insulation', '2027-01-13T14:00:00Z', 'Robin Sample', '555-010-0102', '2 Example Rd', '19801', 'a8000000-0000-0000-0000-000000000002');
select set_config('bj.robin', pg_temp.job_of('BJ-3')::text, false);
select pg_temp.bj_import();
do $$
declare j jobs := pg_temp.job('BJ-3');
begin
  assert j.id = current_setting('bj.robin')::uuid and j.status = 'scheduled' and not j.cancelled_by_booking
     and j.scheduled_start = '2027-01-13' and j.booking_flag is null, 'the booking back reopens the same job: ' || row_to_json(j)::text;
  assert (select count(*) from job_bookings where job_id = j.id) = 2, 'with both crews'' bookings';
end $$;

-- ---------------------------------------------------------------------------
-- A row the emails made, adopted by the download's row, stays one job. (The email feed's import,
-- branch claude/serviceminder-email, keeps the row's id and gives it the file's source and id.)
-- ---------------------------------------------------------------------------
select appointments_apply_import(
  '{"source": "bjsm.email", "window_start": "2027-01-21", "window_end": "2027-01-21", "tz": "America/New_York"}',
  jsonb_build_array(jsonb_build_object('external_id', 'UID-0001', 'external_contact_id', null, 'service', 'Attic Insulation',
    'kind', 'install', 'starts_at', '2027-01-21T14:00:00Z', 'customer_name', 'Lee Example', 'phone', '555-010-0106',
    'street', '6 Example Rd', 'city', 'Newark', 'state', 'DE', 'zip', '19801', 'crew_id', 'a8000000-0000-0000-0000-000000000001')));
select set_config('bj.lee_row', (select id::text from appointments where source = 'bjsm.email' and external_id = 'UID-0001'), false);
select set_config('bj.lee_job', (select job_id::text from job_bookings where appointment_id = current_setting('bj.lee_row')::uuid), false);
-- Adopted: the same row is the file's now (as the email branch's import writes it).
update appointments set source = 'bjsm', external_id = 'BJ-11', external_contact_id = 'K-6', status = 'scheduled'
 where id = current_setting('bj.lee_row')::uuid;
select pg_temp.bj_put('BJ-11', 'K-6', 'Attic Insulation', '2027-01-21T14:00:00Z', 'Lee Example', '555-010-0106', '6 Example Rd', '19801', 'a8000000-0000-0000-0000-000000000001');
select pg_temp.bj_import();
do $$ begin
  assert current_setting('bj.lee_job') <> '' and pg_temp.job_of('BJ-11') = current_setting('bj.lee_job')::uuid, 'the adopted row is on the job the emails'' row made';
  assert (select count(*) from jobs j where j.status <> 'cancelled' and exists (
            select 1 from job_bookings b join appointments a on a.id = b.appointment_id where b.job_id = j.id and a.customer_name = 'Lee Example')) = 1,
    'one job for Lee''s booking';
end $$;

-- ---------------------------------------------------------------------------
-- Crews: their own booked jobs only, never a price or the revenue
-- ---------------------------------------------------------------------------
set role authenticated;
select set_config('request.jwt.claim.sub', :'crewa', false);
do $$
declare v record;
begin
  assert (select count(*) from crew_booked_job_view where job_id = pg_temp.job_of('BJ-1')) = 1, 'one row per job, a 2-day job too';
  select * into v from crew_booked_job_view where job_id = pg_temp.job_of('BJ-1');
  assert v.customer_name = 'Pat Example' and v.street = '1 Example Rd' and v.crew_parts = array['R-49 blown cellulose']
     and v.booking_days = array['2027-01-11', '2027-01-12']::date[] and not v.signed and v.scheduled_days = 2,
    'the booking''s name, street, parts and days: ' || row_to_json(v)::text;
  assert v.appointment_id = pg_temp.appt('BJ-1') and v.appointment_ids @> array[pg_temp.appt('BJ-1'), pg_temp.appt('BJ-2')],
    'it shows the first day''s booking and names both';
  assert (select count(*) from crew_booked_job_view where job_id = pg_temp.job_of('BJ-7')) = 0, 'never crew B''s job';
  assert (select count(*) from crew_booked_job_view where job_id = pg_temp.job_of('BJ-10')) = 0, 'nor crew B''s other house';
  assert (select count(*) from crew_booked_job_view where job_id = pg_temp.job_of('BJ-3')) = 1, 'Robin''s job (its first booking is crew A''s)';
  -- Casey's text: every $ amount out, the money question left out.
  select * into v from crew_booked_job_view where job_id = pg_temp.job_of('BJ-5');
  assert v.service = 'Attic Insulation' and v.timeframe = '8-10 AM' and v.duration_text = '1 day', 'no price in the service, window or length: ' || row_to_json(v)::text;
  assert v.notes = E'Deposit paid.\nGate code 4411.\nBalance due on completion.' and v.flash_message = 'Collect at the door',
    'no price in the notes or the flash message: ' || coalesce(v.notes, '') || ' / ' || coalesce(v.flash_message, '');
  assert v.crew_parts = array['R-49 blown cellulose', 'Baffles'] and v.custom_fields = '{"Pets": "Dog", "Attic access": "Hatch"}'::jsonb,
    'no price in the parts or the questions: ' || row_to_json(v)::text;
  assert not exists (select 1 from crew_booked_job_view x where row_to_json(x)::text like '%$%'), 'no $ anywhere a crew reads';
  -- The bookings that are jobs say so on the crew's booking list (the crew app shows the job only).
  assert (select job_id from crew_appointment_view where appointment_id = pg_temp.appt('BJ-1')) = pg_temp.job_of('BJ-1'),
    'crew_appointment_view names the booking''s job';
  assert (select count(*) from crew_appointment_view where job_id is null and appointment_id in (select pg_temp.appt(e) from unnest(array['BJ-1','BJ-2','BJ-3','BJ-8','BJ-9','BJ-11']) e)) = 0,
    'every booked install of crew A is a job';
  -- Booked jobs carry no quote: crew_job_view (signed jobs) has none of them.
  assert (select count(*) from crew_job_view where job_id = pg_temp.job_of('BJ-1')) = 0, 'a booked job with no quote is not in crew_job_view';
  assert (select count(*) from jobs) = 0, 'crews still read no job directly';
  assert (select count(*) from job_bookings) = 0, 'nor which booking is which job';
end $$;

-- A second crew on the booking sees the job too; another crew sees nothing.
select set_config('request.jwt.claim.sub', :'crewb', false);
do $$ begin
  assert (select count(*) from crew_booked_job_view where job_id = pg_temp.job_of('BJ-4')) = 1, 'crew B (the second crew) sees Robin''s job';
  assert (select count(*) from crew_booked_job_view where job_id = pg_temp.job_of('BJ-7')) = 1, 'and its own';
  assert (select count(*) from crew_booked_job_view where job_id = pg_temp.job_of('BJ-1')) = 0, 'never crew A''s';
end $$;
select set_config('request.jwt.claim.sub', :'crewc', false);
do $$ declare ok boolean := false; begin
  assert (select count(*) from crew_booked_job_view where job_id in (select pg_temp.job_of(e) from unnest(array['BJ-1','BJ-3','BJ-5','BJ-7','BJ-8','BJ-10','BJ-11']) e)) = 0,
    'a crew with no booking sees none of these jobs';
  assert (select count(*) from crew_appointment_view where appointment_id in (select id from appointments where source = 'bjsm')) = 0, 'and none of the bookings';
  begin
    perform crew_set_job_status(pg_temp.job_of('BJ-1'), 'in_progress');
  exception when insufficient_privilege then ok := true;
  end;
  assert ok, 'and cannot start another crew''s job';
end $$;
-- The crew app is open to an estimator, to look only (20261224000001): every booked job, as the office.
select set_config('request.jwt.claim.sub', :'est', false);
do $$ begin
  assert (select count(*) from crew_booked_job_view where job_id in (pg_temp.job_of('BJ-1'), pg_temp.job_of('BJ-7'))) = 2,
    'an estimator reads every crew''s booked jobs in the crew app (crew A''s and crew B''s), as the office';
  assert (select count(*) from job_bookings) = 0, 'nor the links';
end $$;
select set_config('request.jwt.claim.sub', :'office', false);
do $$ begin
  assert (select count(*) from crew_booked_job_view where job_id = pg_temp.job_of('BJ-7')) = 1, 'the office reads every booked job';
  assert (select count(*) from job_bookings where appointment_id = pg_temp.appt('BJ-1')) = 1, 'and the links';
end $$;
reset role;
select set_config('request.jwt.claim.sub', '', false);

-- ---------------------------------------------------------------------------
-- On a booked job: crew status, actuals with no area, a test-out; nothing written to an appointment
-- ---------------------------------------------------------------------------
select pg_temp.mark('crew');
set role authenticated;
select set_config('request.jwt.claim.sub', :'crewb', false);
do $$
declare r jsonb; ok boolean := false; c jsonb;
begin
  -- Crew B is the second crew on Robin's job (crew A's by its first booking): it may work it.
  r := crew_set_job_status(pg_temp.job_of('BJ-4'), 'in_progress');
  assert r->>'status' = 'in_progress', 'the second crew starts the job: ' || r::text;
  r := sync_job_actuals('d8000000-0000-0000-0000-000000000001', pg_temp.job_of('BJ-4'), jsonb_build_array(
    jsonb_build_object('id', 'ad800000-0000-0000-0000-000000000001', 'area_id', null, 'product', null,
      'actual_hours', 14, 'actual_drive_minutes', 25, 'actual_days', 1, 'actual_crew_size', 2, 'base_row_version', null)));
  assert r->>'status' = 'applied' and (r->>'rows')::int = 1, 'job-level actuals on a booked job: ' || r::text;
  begin
    perform sync_job_actuals('d8000000-0000-0000-0000-000000000002', pg_temp.job_of('BJ-4'), jsonb_build_array(
      jsonb_build_object('id', 'ad800000-0000-0000-0000-000000000002', 'area_id', 'a8100000-0000-0000-0000-000000000001',
        'product', 'cellulose', 'actual_material_qty', 10, 'actual_material_unit', 'bag', 'base_row_version', null)));
  exception when invalid_parameter_value then ok := true;
  end;
  assert ok, 'a booked job has no areas: an area''s row is refused';
  r := sync_blower_door_test('d8000000-0000-0000-0000-000000000003', jsonb_build_object(
    'id', 'bd800000-0000-0000-0000-000000000001', 'kind', 'test_out', 'job_id', pg_temp.job_of('BJ-4'), 'estimate_id', null,
    'cfm', 3325, 'pa', 50.8, 'cfm50', 3290.87, 'exponent', 0.65, 'air_sealing_cost', 900, 'recorded_at', now()));
  assert r->>'status' = 'applied', 'a test-out on a booked job: ' || r::text;
  c := blower_door_context(pg_temp.job_of('BJ-4'), null);
  assert c->>'label' = 'Robin Sample, 2 Example Rd, Newark' and c->>'estimate_id' is null, 'the tool names the booking: ' || c::text;
  assert jsonb_array_length(c->'tests') = 1 and c->'tests'->0->>'kind' = 'test_out' and c->'tests'->0->>'air_sealing_cost' is null,
    'the reading, without a price: ' || c::text;
  r := crew_set_job_status(pg_temp.job_of('BJ-4'), 'completed');
  assert r->>'status' = 'completed', 'the crew completes it';
end $$;
reset role;
select set_config('request.jwt.claim.sub', '', false);
do $$ begin
  assert pg_temp.same('crew'), 'starting, actuals, a test-out and finishing write no appointment and no quote';
  assert (select estimate_id from blower_door_tests where id = 'bd800000-0000-0000-0000-000000000001') is null
     and (select air_sealing_cost from blower_door_tests where id = 'bd800000-0000-0000-0000-000000000001') is null,
    'the reading is on the job alone, and a crew''s price is not kept';
end $$;
-- The office verifies the actuals.
set role authenticated;
select set_config('request.jwt.claim.sub', :'office', false);
update job_actuals set verified_by = :'office', verified_at = now() where job_id = pg_temp.job_of('BJ-4');
do $$ begin
  assert (select count(*) from job_actuals where job_id = pg_temp.job_of('BJ-4') and verified_at is not null) = 1, 'the office verifies them';
end $$;
reset role;
select set_config('request.jwt.claim.sub', '', false);

-- ---------------------------------------------------------------------------
-- Signing makes no job. The quote goes on the customer's booked job by itself only through its
-- estimate's ServiceMinder visit (the same contact, at the same house, the job starting on the visit's
-- day or later, the only such job and quote); otherwise it waits for the office.
-- ---------------------------------------------------------------------------
-- Alex: visited (K-20, Jan 5, linked to Alex's estimate), install booked (BJ-20). Sam: no booking.
-- Drew: visited (K-21), two installs of the same contact (two services). Bea: visited (K-23), her
-- install is booked after she signs.
select pg_temp.bj_put('BJ-19', 'K-20', 'Home Evaluation', '2027-01-05T15:00:00Z', 'Alex Sample', '555.010.0120', '12 Example Road', '19806', null, 'estimate');
select pg_temp.bj_put('BJ-20', 'K-20', 'Attic Insulation', '2027-01-26T14:00:00Z', 'Alex Sample', '555.010.0120', '12 Example Road', '19806', 'a8000000-0000-0000-0000-000000000001');
select pg_temp.bj_put('BJ-24', 'K-21', 'Home Evaluation', '2027-01-05T16:00:00Z', 'Drew Sample', '555-010-0122', '14 Example Rd', '19806', null, 'estimate');
select pg_temp.bj_put('BJ-21', 'K-21', 'Attic Insulation', '2027-01-27T14:00:00Z', 'Drew Sample', '555-010-0122', '14 Example Rd', '19806', 'a8000000-0000-0000-0000-000000000001');
select pg_temp.bj_put('BJ-22', 'K-21', 'Crawl Space', '2027-01-27T14:00:00Z', 'Drew Sample', '555-010-0122', '14 Example Rd', '19806', 'a8000000-0000-0000-0000-000000000002');
select pg_temp.bj_put('BJ-25', 'K-23', 'Home Evaluation', '2027-01-05T17:00:00Z', 'B. Sample', '555 010 0199', '15 Example Rd.', '19806', null, 'estimate');
select pg_temp.bj_import();
select set_config('bj.alex', pg_temp.job_of('BJ-20')::text, false);
-- The office links each visit to its estimate (the Schedule's Link estimate).
set role authenticated;
select set_config('request.jwt.claim.sub', :'office', false);
do $$ begin
  assert link_appointment_estimate(pg_temp.appt('BJ-19'), 'e8000000-0000-0000-0000-000000000001')
     and link_appointment_estimate(pg_temp.appt('BJ-24'), 'e8000000-0000-0000-0000-000000000003')
     and link_appointment_estimate(pg_temp.appt('BJ-25'), 'e8000000-0000-0000-0000-000000000004'), 'the visits are linked';
end $$;
reset role;
select set_config('request.jwt.claim.sub', '', false);
do $$ begin
  assert (pg_temp.job('BJ-20')).quote_id is null, 'a visit linked to an estimate not signed yet changes no job';
end $$;

-- The quote's row as the sign route writes it, with and without the jobs trigger: the same.
select pg_temp.mark('sign');
select set_config('bj.jobs_sign', (select count(*)::text from jobs), false);
do $$
declare v_without text;
begin
  begin
    alter table quotes disable trigger quotes_signed_job;
    update quotes set status = 'signed', signed_tier = 'better', signed_price = 6100, signed_at = '2027-01-06T15:00:00Z', signer_name = 'Alex Sample'
     where id = 'f8000000-0000-0000-0000-000000000001';
    v_without := pg_temp.quotes_md5();
    raise exception 'undo' using errcode = 'P0001';
  exception when raise_exception then null;
  end;
  update quotes set status = 'signed', signed_tier = 'better', signed_price = 6100, signed_at = '2027-01-06T15:00:00Z', signer_name = 'Alex Sample'
   where id = 'f8000000-0000-0000-0000-000000000001';
  assert pg_temp.quotes_md5() = v_without, 'signing writes the quote as the sign route does, nothing more';
  assert pg_temp.appts_md5() = current_setting('bj.sign_appts'), 'and no appointment';
end $$;
do $$
declare j jobs := pg_temp.job('BJ-20');
begin
  assert (select count(*) from jobs)::text = current_setting('bj.jobs_sign'), 'signing makes no job';
  assert j.id = current_setting('bj.alex')::uuid, 'Alex''s booking stays on its job';
  assert j.quote_id = 'f8000000-0000-0000-0000-000000000001' and j.estimate_id = 'e8000000-0000-0000-0000-000000000001' and j.revenue = 6100,
    'the visit''s chain puts the quote, the estimate and the price on Alex''s booked job: ' || row_to_json(j)::text;
  assert j.scheduled_start = '2027-01-26' and j.scheduled_days = 1 and j.crew_id = 'a8000000-0000-0000-0000-000000000001',
    'its date, days and crew still follow the booking';
  assert (select count(*) from audit_log where action = 'job.quote_linked' and row_id = j.id::text and context->>'how' = 'visit') = 1, 'audited';
end $$;
-- Signed and booked, the job is in crew_job_view for its crew (and in the booked view, signed).
set role authenticated;
select set_config('request.jwt.claim.sub', :'crewa', false);
do $$ begin
  assert (select signed from crew_booked_job_view where job_id = current_setting('bj.alex')::uuid), 'the booked view says it is signed';
  assert not exists (select 1 from crew_booked_job_view x where pg_temp.shows(row_to_json(x)::text, '6100')), 'and never shows its price';
end $$;
reset role;
select set_config('request.jwt.claim.sub', '', false);

-- Sam: no booking. No job: the quote waits for its booking, and no crew sees anything.
update quotes set status = 'signed', signed_tier = 'better', signed_price = 5200, signed_at = '2027-01-06T15:00:00Z'
 where id = 'f8000000-0000-0000-0000-000000000002';
-- Drew: two booked jobs for the visit's contact. Not one: no automatic link.
update quotes set status = 'signed', signed_tier = 'better', signed_price = 7300, signed_at = '2027-01-06T15:00:00Z'
 where id = 'f8000000-0000-0000-0000-000000000003';
-- Bea signs first; her booking comes in the next download.
update quotes set status = 'signed', signed_tier = 'better', signed_price = 4800, signed_at = '2027-01-06T15:00:00Z'
 where id = 'f8000000-0000-0000-0000-000000000004';
do $$ begin
  assert (select count(*) from jobs where quote_id in ('f8000000-0000-0000-0000-000000000002', 'f8000000-0000-0000-0000-000000000003',
                                                       'f8000000-0000-0000-0000-000000000004')) = 0,
    'Sam, Drew and Bea signed: no job for any of them';
  assert (pg_temp.job('BJ-21')).quote_id is null and (pg_temp.job('BJ-22')).quote_id is null, 'neither of Drew''s booked jobs takes the quote';
  assert (select count(*) from jobs)::text = current_setting('bj.jobs_sign'), 'still no new job';
end $$;
select pg_temp.bj_put('BJ-23', 'K-23', 'Attic Insulation', '2027-01-28T14:00:00Z', 'B. Sample', '555 010 0199', '15 Example Rd.', '19806', 'a8000000-0000-0000-0000-000000000002',
  'install', '{"email": "Bea@Example.com"}');
select pg_temp.bj_import();
do $$ declare j jobs := pg_temp.job('BJ-23'); begin
  assert j.quote_id = 'f8000000-0000-0000-0000-000000000004' and j.revenue = 4800, 'Bea''s booked job, made by the import, takes her quote: ' || row_to_json(j)::text;
  assert j.scheduled_start = '2027-01-28' and j.crew_id = 'a8000000-0000-0000-0000-000000000002' and j.scheduled_days = 1,
    'with the booking''s date, crew and days';
  assert (select count(*) from jobs where estimate_id = 'e8000000-0000-0000-0000-000000000004') = 1, 'one job';
end $$;

-- ---------------------------------------------------------------------------
-- The office: date and crew of a booked job are ServiceMinder's; link and unlink a quote, audited.
-- A link changes the job's quote, estimate and price only: no job is made, merged or deleted.
-- ---------------------------------------------------------------------------
select pg_temp.mark('link');
select set_config('bj.jobs_link', (select string_agg(id::text, ',' order by id) from jobs), false);
set role authenticated;
select set_config('request.jwt.claim.sub', :'office', false);
do $$
declare ok boolean := false; n int; r jsonb; v_pat uuid := pg_temp.job_of('BJ-1');
begin
  begin
    update jobs set scheduled_start = '2027-02-01' where id = v_pat;
  exception when invalid_parameter_value then ok := true;
  end;
  assert ok, 'the office cannot move a booked job: change it in ServiceMinder';
  ok := false;
  begin
    update jobs set crew_id = 'a8000000-0000-0000-0000-000000000002' where id = v_pat;
  exception when invalid_parameter_value then ok := true;
  end;
  assert ok, 'nor give it another crew';
  update jobs set crew_notes = 'Park on the street.' where id = v_pat;
  get diagnostics n = row_count;
  assert n = 1, 'the notes for the crew are the office''s';

  -- Drew's quote onto his crawl space job (BJ-22).
  r := link_job_quote(pg_temp.job_of('BJ-22'), 'f8000000-0000-0000-0000-000000000003');
  assert (select quote_id from jobs where id = pg_temp.job_of('BJ-22')) = 'f8000000-0000-0000-0000-000000000003'
     and (select revenue from jobs where id = pg_temp.job_of('BJ-22')) = 7300, 'linked: the quote and its price: ' || r::text;
  assert (select scheduled_start from jobs where id = pg_temp.job_of('BJ-22')) = '2027-01-27', 'its date still the booking''s';
  -- Refused: a quote on another job; a job with a quote; a quote on a job signed in Koala.
  ok := false;
  begin perform link_job_quote(pg_temp.job_of('BJ-21'), 'f8000000-0000-0000-0000-000000000003');
  exception when invalid_parameter_value then ok := true; end;
  assert ok, 'a quote on another job is not taken from it';
  ok := false;
  begin perform link_job_quote(pg_temp.job_of('BJ-22'), 'f8000000-0000-0000-0000-000000000002');
  exception when invalid_parameter_value then ok := true; end;
  assert ok, 'a job with a quote takes no other';
  -- A quote on a job signed in Koala before installs followed ServiceMinder (no booking, never
  -- started, no actuals) still waits for its booking: Link puts it on the booked job, in that job's
  -- place (tests/sql/83 R3). Tried here, then undone: Uma's job is used below.
  ok := false;
  begin
    r := link_job_quote(pg_temp.job_of('BJ-21'), 'f8000000-0000-0000-0000-000000000005');
    ok := (select quote_id from jobs where id = pg_temp.job_of('BJ-21')) = 'f8000000-0000-0000-0000-000000000005'
          and not exists (select 1 from jobs where id = current_setting('bj.uma')::uuid);
    raise exception 'undo the link';
  exception when raise_exception then null;
  end;
  assert ok, 'a quote on a job signed in Koala before the bookings waits: Link takes it, in that job''s place';
  assert (select quote_id from jobs where id = current_setting('bj.uma')::uuid) = 'f8000000-0000-0000-0000-000000000005', '(undone)';
  -- Unlink, and link again on the other job.
  r := unlink_job_quote(pg_temp.job_of('BJ-22'));
  assert (select quote_id from jobs where id = pg_temp.job_of('BJ-22')) is null
     and (select revenue from jobs where id = pg_temp.job_of('BJ-22')) is null
     and (select scheduled_start from jobs where id = pg_temp.job_of('BJ-22')) = '2027-01-27'
     and (select status from jobs where id = pg_temp.job_of('BJ-22')) = 'scheduled', 'unlinked: the job keeps its booking, date and crew';
  r := link_job_quote(pg_temp.job_of('BJ-21'), 'f8000000-0000-0000-0000-000000000003');
  assert (select quote_id from jobs where id = pg_temp.job_of('BJ-21')) = 'f8000000-0000-0000-0000-000000000003', 'and linked to the attic job';
end $$;
select set_config('request.jwt.claim.sub', :'crewa', false);
do $$ declare ok boolean := false; begin
  begin
    perform link_job_quote(pg_temp.job_of('BJ-1'), 'f8000000-0000-0000-0000-000000000002');
  exception when insufficient_privilege then ok := true;
  end;
  assert ok, 'a crew cannot link';
  ok := false;
  begin
    perform unlink_job_quote(pg_temp.job_of('BJ-20'));
  exception when insufficient_privilege then ok := true;
  end;
  assert ok, 'or unlink';
end $$;
select set_config('request.jwt.claim.sub', :'est', false);
do $$ declare ok boolean := false; begin
  begin
    perform link_job_quote(pg_temp.job_of('BJ-1'), 'f8000000-0000-0000-0000-000000000002');
  exception when insufficient_privilege then ok := true;
  end;
  assert ok, 'nor an estimator';
end $$;
reset role;
select set_config('request.jwt.claim.sub', '', false);
do $$ begin
  assert pg_temp.same('link'), 'linking, unlinking and the office''s edits write no appointment and no quote';
  assert (select string_agg(id::text, ',' order by id) from jobs) = current_setting('bj.jobs_link'), 'no job made or deleted by linking';
  assert (select count(*) from audit_log where action = 'job.quote_unlinked' and actor_id = '00000000-0000-0000-0000-0000000008d2') = 1
     and (select count(*) from audit_log where action = 'job.quote_linked' and context->>'how' = 'office' and actor_id = '00000000-0000-0000-0000-0000000008d2') = 2,
    'every link and unlink is audited with who made it';
  assert (select 'f8000000-0000-0000-0000-000000000003' = any (unlinked_quote_ids) from jobs where id = pg_temp.job_of('BJ-22')),
    'Koala remembers the quote the office took off that job';
end $$;

-- ---------------------------------------------------------------------------
-- The office cancels a booked job; it reopens it (ServiceMinder still has it booked), and a change
-- in ServiceMinder reopens it too
-- ---------------------------------------------------------------------------
set role authenticated;
select set_config('request.jwt.claim.sub', :'office', false);
do $$ declare r jsonb; ok boolean := false; begin
  r := crew_set_job_status(pg_temp.job_of('BJ-7'), 'cancelled');
  assert r->>'status' = 'cancelled' and not (pg_temp.job('BJ-7')).cancelled_by_booking, 'the office cancels Jamie''s booked job';
  r := crew_set_job_status(pg_temp.job_of('BJ-7'), 'scheduled');
  assert r->>'status' = 'scheduled' and (pg_temp.job('BJ-7')).scheduled_start = '2027-01-15', 'and reopens it, on its booked day: ' || r::text;
  r := crew_set_job_status(pg_temp.job_of('BJ-7'), 'cancelled');
  -- Uma's job (signed in Koala, no booking) does not reopen.
  perform crew_set_job_status(current_setting('bj.uma')::uuid, 'cancelled');
  begin
    perform crew_set_job_status(current_setting('bj.uma')::uuid, 'scheduled');
  exception when invalid_parameter_value then ok := true;
  end;
  assert ok, 'a cancelled job with no booking stays cancelled';
end $$;
reset role;
select set_config('request.jwt.claim.sub', '', false);
select pg_temp.bj_import();
do $$ begin
  assert (pg_temp.job('BJ-7')).status = 'cancelled', 'the same download again leaves the office''s cancel alone';
end $$;
select pg_temp.bj_set('BJ-7', '{"starts_at": "2027-01-16T14:00:00Z"}');
select pg_temp.bj_import();
do $$ declare j jobs := pg_temp.job('BJ-7'); begin
  assert j.status = 'scheduled' and j.scheduled_start = '2027-01-16' and not j.cancelled_by_booking,
    'moved in ServiceMinder: the job is back, on its new day: ' || row_to_json(j)::text;
  assert (select count(*) from audit_log where action = 'job.reopened_by_booking' and row_id = j.id::text) = 1, 'audited';
end $$;

-- A job with no quote always has a booking; a booked appointment is never deleted.
do $$ declare ok boolean := false; begin
  begin
    delete from job_bookings where appointment_id = pg_temp.appt('BJ-7');
    set constraints all immediate;
  exception when check_violation then ok := true;
  end;
  assert ok, 'a job with no quote cannot lose its last booking';
  ok := false;
  begin
    delete from appointments where id = pg_temp.appt('BJ-7');
  exception when foreign_key_violation then ok := true;
  end;
  assert ok, 'a booking on a job is never deleted';
end $$;

-- ---------------------------------------------------------------------------
-- Every install still booked is on a job; the migration once more changes nothing
-- ---------------------------------------------------------------------------
select pg_temp.mark('end');
select set_config('bj.jobs_end', pg_temp.jobs_md5(), false);
select set_config('bj.audit_end', (select count(*)::text from audit_log), false);
\ir ../../supabase/migrations/20261205000001_booked_jobs.sql
-- The crew views are the crew app migration's now (an estimator reads them): it runs after this one.
\ir ../../supabase/migrations/20261224000001_crew_app_roof_sheet.sql
do $$ begin
  assert pg_temp.same('end') and pg_temp.jobs_md5() = current_setting('bj.jobs_end')
     and (select count(*) from audit_log) = current_setting('bj.audit_end')::int,
    'running the migration once more changes nothing';
  assert (select count(*) from appointments a where a.kind = 'install' and a.status = 'scheduled'
            and not exists (select 1 from job_bookings b where b.appointment_id = a.id)) = 0, 'no install still booked is without a job';
  assert (select count(*) from jobs j where j.quote_id is null and not exists (select 1 from job_bookings b where b.job_id = j.id)) = 0,
    'no job without a quote and without a booking';
end $$;
-- The later files decide for themselves where installs are scheduled.
delete from app_settings where key = 'schedule.source';
\echo '  ok'

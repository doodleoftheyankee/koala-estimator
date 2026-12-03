-- Booked installs are jobs (20261205000001_booked_jobs.sql), the rules a real week of bookings
-- tests: the same set of bookings makes the same jobs whatever order the download lists them in and
-- whichever download brings them, as the migration's backfill does. Every quotes row is the same, md5
-- for md5, across all of it, and the jobs trigger writes no appointment. Made-up people, 555 numbers
-- and example streets only. Each section imports bookings of its own source (a ServiceMinder
-- download each), in March to May 2027, so no other file's appointments are in its window.

\set office '00000000-0000-0000-0000-0000000008f2'
\set crewa  '00000000-0000-0000-0000-0000000008f4'
\set crewb  '00000000-0000-0000-0000-0000000008f5'

insert into auth.users (id) values (:'office'), (:'crewa'), (:'crewb');
insert into profiles (id, role, full_name) values
  (:'office', 'office', 'Office BR'), (:'crewa', 'crew', 'Crew Lead BR-A'), (:'crewb', 'crew', 'Crew Lead BR-B');
insert into crews (id, name, size, blended_hourly_cost) values
  ('a8200000-0000-0000-0000-000000000001', 'Crew BR-A', 2, 35),
  ('a8200000-0000-0000-0000-000000000002', 'Crew BR-B', 2, 35);
insert into crew_members (crew_id, profile_id, is_lead) values
  ('a8200000-0000-0000-0000-000000000001', :'crewa', true),
  ('a8200000-0000-0000-0000-000000000002', :'crewb', true);

-- The hard rule's proof: every quotes row (and every appointments row), as one md5 each.
create function pg_temp.quotes_md5() returns text language sql as $$
  select md5(coalesce(string_agg(row_to_json(q)::text, ',' order by q.id), '')) from quotes q
$$;
create function pg_temp.appts_md5() returns text language sql as $$
  select md5(coalesce(string_agg(row_to_json(a)::text, ',' order by a.id), '')) from appointments a
$$;
-- Every appointment but its import id (the import writes that on every row it reads) and its row id
-- (a new row gets a new one each time), by the booking's own key.
create function pg_temp.appts_md5_but_import() returns text language sql as $$
  select md5(coalesce(string_agg((row_to_json(a)::jsonb - 'last_import_id' - 'id')::text, ',' order by a.source, a.external_id), ''))
    from appointments a
$$;
create function pg_temp.jobs_md5() returns text language sql as $$
  select md5(coalesce((select string_agg(row_to_json(j)::text, ',' order by j.id) from jobs j), '') || '|' ||
             coalesce((select string_agg(row_to_json(b)::text, ',' order by b.appointment_id) from job_bookings b), ''))
$$;

-- A ServiceMinder download, as the import page builds it: its rows in the file's order (seq), the
-- window the file covers; every row of the source is imported each time (a row left out is removed).
create temp table br_file (src text not null, ext text not null, seq serial, r jsonb not null, primary key (src, ext));
create function pg_temp.put(p_src text, p_ext text, p_contact text, p_starts text, p_name text, p_phone text, p_street text,
                            p_crew text, p_extra jsonb default '{}', p_service text default 'Residential Retrofit')
returns void language sql as $$
  insert into br_file (src, ext, r) values (p_src, p_ext, jsonb_build_object(
    'external_id', p_ext, 'external_contact_id', p_contact, 'service', p_service, 'kind', 'install',
    'starts_at', p_starts, 'duration_minutes', 480, 'duration_text', '8 hours', 'timeframe', '7:00 AM - 7:30 AM',
    'customer_name', p_name, 'email', null, 'phone', p_phone, 'street', p_street, 'street2', null,
    'city', 'Newark', 'state', 'DE', 'zip', '19713', 'parts', '["Air Sealing"]'::jsonb,
    'crew_parts', '["Air Sealing"]'::jsonb, 'agent_name', 'Agent Example', 'additional_agents', '[]'::jsonb,
    'assigned_profile_id', null, 'crew_id', p_crew, 'notes', null, 'flash_message', null, 'constraints_text', null,
    'custom_fields', '{}'::jsonb) || p_extra)
  on conflict (src, ext) do update set r = excluded.r
$$;
create function pg_temp.import(p_src text, p_from text default '2027-03-01', p_to text default '2027-05-31') returns jsonb language sql as $$
  select appointments_apply_import(
    jsonb_build_object('source', p_src, 'filename', p_src || '.csv', 'window_start', p_from, 'window_end', p_to, 'tz', 'America/New_York'),
    coalesce((select jsonb_agg(r order by seq) from br_file where src = p_src), '[]'))
$$;
-- (Security definer: the tests look a booking's ids up as any role; crews read neither table.)
create function pg_temp.appt(p_src text, p_ext text) returns uuid language sql security definer as $$
  select id from public.appointments where source = p_src and external_id = p_ext
$$;
create function pg_temp.job_of(p_src text, p_ext text) returns uuid language sql security definer as $$
  select b.job_id from public.job_bookings b where b.appointment_id = pg_temp.appt(p_src, p_ext)
$$;
create function pg_temp.job(p_src text, p_ext text) returns jobs language sql as $$
  select j from jobs j where j.id = pg_temp.job_of(p_src, p_ext)
$$;
-- The jobs a source's bookings are on (cancelled ones too), and how many.
create function pg_temp.jobs_of(p_src text) returns uuid[] language sql security definer as $$
  select coalesce(array_agg(distinct b.job_id), '{}') from public.job_bookings b join public.appointments a on a.id = b.appointment_id where a.source = p_src
$$;
grant execute on function pg_temp.job_of(text, text), pg_temp.appt(text, text), pg_temp.jobs_of(text) to authenticated;
create function pg_temp.as_crew(p_who text) returns void language sql as $$
  select set_config('request.jwt.claim.sub', p_who, false)
$$;

select set_config('br.quotes', pg_temp.quotes_md5(), false);

-- ---------------------------------------------------------------------------
-- One house, one job, whatever the order. A 3-day install (Mon, Tue and Fri), the Tuesday booked
-- last: the download lists rows by ServiceMinder Id, so Mon, Fri, Tue.
-- ---------------------------------------------------------------------------
select pg_temp.put('bra', '81000023', 'K-31', '2027-03-08T12:00:00Z', 'Alex Sample', '(555) 010-0131', '112 Example Rd', 'a8200000-0000-0000-0000-000000000002');
select pg_temp.put('bra', '81000024', 'K-31', '2027-03-12T12:00:00Z', 'Alex Sample', '(555) 010-0131', '112 Example Rd', 'a8200000-0000-0000-0000-000000000002');
select pg_temp.put('bra', '81000025', 'K-31', '2027-03-09T12:00:00Z', 'Alex Sample', '(555) 010-0131', '112 Example Rd', 'a8200000-0000-0000-0000-000000000002');
do $$
declare v_without text; j jobs;
begin
  -- The same import with and without the jobs trigger: the same appointments (but the import id).
  begin
    alter table appointments disable trigger appointments_booked_job;
    perform pg_temp.import('bra');
    v_without := pg_temp.appts_md5_but_import();
    raise exception 'undo' using errcode = 'P0001';
  exception when raise_exception then null;
  end;
  perform pg_temp.import('bra');
  assert pg_temp.appts_md5_but_import() = v_without, 'the jobs trigger writes no appointment during the import';
  assert cardinality(pg_temp.jobs_of('bra')) = 1, 'Mon, Fri, Tue in the file: one job, not ' || cardinality(pg_temp.jobs_of('bra'));
  j := pg_temp.job('bra', '81000023');
  assert j.scheduled_start = '2027-03-08' and j.scheduled_days = 3 and j.crew_id = 'a8200000-0000-0000-0000-000000000002' and j.status = 'scheduled',
    'its first day, its three days and its crew: ' || row_to_json(j)::text;
  assert pg_temp.quotes_md5() = current_setting('br.quotes'), 'no quote written';
end $$;
-- The same file again changes nothing.
select set_config('br.jobs_a', pg_temp.jobs_md5(), false);
select pg_temp.import('bra');
do $$ begin
  assert pg_temp.jobs_md5() = current_setting('br.jobs_a'), 're-importing the same file changes no job';
end $$;
-- Crew B has one card for the house.
set role authenticated;
select pg_temp.as_crew(:'crewb');
do $$ begin
  assert (select count(*) from crew_booked_job_view where street = '112 Example Rd') = 1,
    'crew B reads one job for 112 Example Rd, not ' || (select count(*) from crew_booked_job_view where street = '112 Example Rd');
  assert (select booking_days from crew_booked_job_view where street = '112 Example Rd') = array['2027-03-08', '2027-03-09', '2027-03-12']::date[],
    'booked on Mon, Tue and Fri';
end $$;
reset role;
select pg_temp.as_crew('');

-- The same file imported before the migration (its backfill, oldest first): the same one job.
select pg_temp.put('brb', '81000033', 'K-32', '2027-03-08T12:00:00Z', 'Blair Sample', '(555) 010-0132', '114 Example Rd', 'a8200000-0000-0000-0000-000000000002');
select pg_temp.put('brb', '81000034', 'K-32', '2027-03-12T12:00:00Z', 'Blair Sample', '(555) 010-0132', '114 Example Rd', 'a8200000-0000-0000-0000-000000000002');
select pg_temp.put('brb', '81000035', 'K-32', '2027-03-09T12:00:00Z', 'Blair Sample', '(555) 010-0132', '114 Example Rd', 'a8200000-0000-0000-0000-000000000002');
alter table appointments disable trigger appointments_booked_job;
select pg_temp.import('brb');
\ir ../../supabase/migrations/20261205000001_booked_jobs.sql
do $$ declare j jobs := pg_temp.job('brb', '81000033'); begin
  assert cardinality(pg_temp.jobs_of('brb')) = 1 and j.scheduled_start = '2027-03-08' and j.scheduled_days = 3,
    'the backfill makes the same one job of 3 days: ' || row_to_json(j)::text;
  assert (select tgenabled from pg_trigger where tgname = 'appointments_booked_job') = 'O', 'the trigger is back';
end $$;

-- ---------------------------------------------------------------------------
-- A day booked in a later download joins the days already booked: Mon + Fri (a weekend between,
-- like a holiday), then Tue added. And the two days of an install split over a holiday (Thu +
-- Mon) are one job.
-- ---------------------------------------------------------------------------
select pg_temp.put('brc', '82000001', 'K-33', '2027-03-15T12:00:00Z', 'Casey Sample', '(555) 010-0133', '116 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.put('brc', '82000002', 'K-33', '2027-03-19T12:00:00Z', 'Casey Sample', '(555) 010-0133', '116 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.put('brc', '82000011', 'K-34', '2027-03-25T12:00:00Z', 'Dana Sample', '(555) 010-0134', '118 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.put('brc', '82000012', 'K-34', '2027-03-29T12:00:00Z', 'Dana Sample', '(555) 010-0134', '118 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.import('brc');
do $$ declare j jobs := pg_temp.job('brc', '82000011'); begin
  assert pg_temp.job_of('brc', '82000001') = pg_temp.job_of('brc', '82000002'), 'Mon + Fri of one install: one job';
  assert pg_temp.job_of('brc', '82000012') = j.id and j.scheduled_start = '2027-03-25' and j.scheduled_days = 2,
    'Thu + Mon over a holiday: one job of 2 days: ' || row_to_json(j)::text;
end $$;
select pg_temp.put('brc', '82000003', 'K-33', '2027-03-16T12:00:00Z', 'Casey Sample', '(555) 010-0133', '116 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.import('brc');
do $$ declare j jobs := pg_temp.job('brc', '82000001'); begin
  assert pg_temp.job_of('brc', '82000003') = j.id and j.scheduled_start = '2027-03-15' and j.scheduled_days = 3,
    'the Tuesday booked later joins: one job of 3 days: ' || row_to_json(j)::text;
  assert cardinality(pg_temp.jobs_of('brc')) = 2, 'two houses, two jobs';
end $$;

-- Two bookings far apart are two jobs; a day booked later between them joins them into one, as if
-- the three had come in one file (the emptied job goes, its office notes kept, audited).
select pg_temp.put('brd', '83000001', 'K-35', '2027-04-05T12:00:00Z', 'Emery Sample', '(555) 010-0135', '120 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.put('brd', '83000002', 'K-35', '2027-04-16T12:00:00Z', 'Emery Sample', '(555) 010-0135', '120 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.import('brd');
select set_config('br.emery_late', pg_temp.job_of('brd', '83000002')::text, false);
do $$ begin
  assert cardinality(pg_temp.jobs_of('brd')) = 2, 'eleven days apart: two jobs';
end $$;
update jobs set crew_notes = 'Side gate.' where id = current_setting('br.emery_late')::uuid;
select pg_temp.put('brd', '83000003', 'K-35', '2027-04-12T12:00:00Z', 'Emery Sample', '(555) 010-0135', '120 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.import('brd');
do $$ declare j jobs := pg_temp.job('brd', '83000001'); begin
  assert cardinality(pg_temp.jobs_of('brd')) = 1, 'the day between joins them: one job, not ' || cardinality(pg_temp.jobs_of('brd'));
  assert j.scheduled_start = '2027-04-05' and j.scheduled_days = 3 and j.crew_notes = 'Side gate.', 'three days, the notes kept: ' || row_to_json(j)::text;
  assert not exists (select 1 from jobs where id = current_setting('br.emery_late')::uuid), 'the emptied job goes';
  assert (select count(*) from audit_log where action = 'job.merged_into' and row_id = current_setting('br.emery_late')
            and context->>'job_id' = j.id::text and context->>'rule' = 'same_booking') = 1, 'audited';
end $$;

-- A job with work on it, or one the office put together, is never merged away: the day booked
-- between joins the other job.
select pg_temp.put('bre', '84000001', 'K-36', '2027-04-05T12:00:00Z', 'Finley Sample', '(555) 010-0136', '122 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.put('bre', '84000002', 'K-36', '2027-04-16T12:00:00Z', 'Finley Sample', '(555) 010-0136', '122 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.put('bre', '84000011', 'K-37', '2027-05-03T12:00:00Z', 'Gray Sample', '(555) 010-0137', '124 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.put('bre', '84000012', 'K-37', '2027-05-04T12:00:00Z', 'Gray Sample', '(555) 010-0137', '124 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.import('bre');
select set_config('br.finley_late', pg_temp.job_of('bre', '84000002')::text, false);
set role authenticated;
select pg_temp.as_crew(:'crewa');
select crew_set_job_status(current_setting('br.finley_late')::uuid, 'in_progress');
-- The office splits Gray's second day off (a job of its own).
select pg_temp.as_crew(:'office');
select set_config('br.gray_split', (unlink_job_booking(pg_temp.appt('bre', '84000012'))->>'job_id'), false);
reset role;
select pg_temp.as_crew('');
select pg_temp.put('bre', '84000003', 'K-36', '2027-04-12T12:00:00Z', 'Finley Sample', '(555) 010-0136', '122 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.put('bre', '84000013', 'K-37', '2027-05-05T12:00:00Z', 'Gray Sample', '(555) 010-0137', '124 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.import('bre');
do $$ begin
  assert (select status from jobs where id = current_setting('br.finley_late')::uuid) = 'in_progress'
     and pg_temp.job_of('bre', '84000002') = current_setting('br.finley_late')::uuid, 'the started job stays as it is';
  assert pg_temp.job_of('bre', '84000003') = pg_temp.job_of('bre', '84000001'), 'the new day joins the job not started';
  assert pg_temp.job_of('bre', '84000012') = current_setting('br.gray_split')::uuid, 'the day the office split off stays split';
  assert pg_temp.job_of('bre', '84000013') = pg_temp.job_of('bre', '84000011'), 'the new day joins the first day';
end $$;

-- Signing a Koala quote for that customer and house joins the one job (not a job of its own).
insert into customers (id, first_name, last_name, phone, email) values
  ('b8200000-0000-0000-0000-000000000001', 'Alex', 'Sample', '555-010-0131', null);
insert into properties (id, customer_id, street, city, zip) values
  ('b8200000-0000-0000-0000-000000000101', 'b8200000-0000-0000-0000-000000000001', '112 Example Road', 'Newark', '19713');
insert into estimates (id, customer_id, property_id, estimator_id, status, coefficient_set_id, pricing_snapshot, pricing_snapshot_hash, crew_id)
values ('e8200000-0000-0000-0000-000000000001', 'b8200000-0000-0000-0000-000000000001', 'b8200000-0000-0000-0000-000000000101', :'office', 'sent',
        (select id from coefficient_sets where status = 'active'), '{}', 'br-1', 'a8200000-0000-0000-0000-000000000001');
insert into quotes (id, estimate_id, version, status, pdf_path, pdf_sha256, snapshot, public_token_hash, expires_at, sent_by)
values ('f8200000-0000-0000-0000-000000000001', 'e8200000-0000-0000-0000-000000000001', 1, 'sent', 'x/v1.pdf', 'sha-br-1',
        '{"options": [{"tier": "better", "crewDays": 2, "price": 6100}]}', 'br-token-1', now() + interval '10 days', :'office');
select set_config('br.quotes', pg_temp.quotes_md5(), false);
select set_config('br.appts', pg_temp.appts_md5(), false);
update quotes set status = 'signed', signed_tier = 'better', signed_price = 6100, signed_at = now(), signer_name = 'Alex Sample'
 where id = 'f8200000-0000-0000-0000-000000000001';
do $$ begin
  assert (select array_agg(id) from jobs where estimate_id = 'e8200000-0000-0000-0000-000000000001') = pg_temp.jobs_of('bra'),
    'signing joins the one booked job for the house';
  assert pg_temp.appts_md5() = current_setting('br.appts'), 'signing writes no appointment';
end $$;
select set_config('br.quotes', pg_temp.quotes_md5(), false);

-- ---------------------------------------------------------------------------
-- The end: no quote written by anything above but the signing (as the sign route writes it), every
-- install still booked is on a job.
-- ---------------------------------------------------------------------------
do $$ begin
  assert pg_temp.quotes_md5() = current_setting('br.quotes'), 'every quotes row the same (md5)';
  assert (select count(*) from appointments a where a.kind = 'install' and a.status = 'scheduled'
            and not exists (select 1 from job_bookings b where b.appointment_id = a.id)) = 0, 'no install still booked is without a job';
  assert (select count(*) from jobs j where j.quote_id is null and not exists (select 1 from job_bookings b where b.job_id = j.id)) = 0,
    'no job without a quote and without a booking';
end $$;
\echo '  ok'

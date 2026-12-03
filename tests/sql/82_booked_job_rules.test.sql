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
-- A Koala quote sent to a customer for a house (ZIP 19713): customer, property, estimate (crew A)
-- and quote n (2 crew days, $5,000), sent at p_sent (Mar 1, 2027 by default), and the quote signed
-- as the sign route writes it.
create function pg_temp.quote(n int, p_first text, p_last text, p_phone text, p_email text, p_street text,
                              p_sent timestamptz default '2027-03-01T14:00:00Z') returns uuid
language plpgsql as $$
declare k text := lpad(n::text, 2, '0');
begin
  insert into customers (id, first_name, last_name, phone, email)
  values (('b8200000-0000-0000-0000-0000000000' || k)::uuid, p_first, p_last, p_phone, p_email);
  insert into properties (id, customer_id, street, city, zip)
  values (('b8200000-0000-0000-0000-0000000001' || k)::uuid, ('b8200000-0000-0000-0000-0000000000' || k)::uuid, p_street, 'Newark', '19713');
  insert into estimates (id, customer_id, property_id, estimator_id, status, coefficient_set_id, pricing_snapshot, pricing_snapshot_hash, crew_id)
  values (('e8200000-0000-0000-0000-0000000000' || k)::uuid, ('b8200000-0000-0000-0000-0000000000' || k)::uuid,
          ('b8200000-0000-0000-0000-0000000001' || k)::uuid, '00000000-0000-0000-0000-0000000008f2', 'sent',
          (select id from coefficient_sets where status = 'active'), '{}', 'br-' || k, 'a8200000-0000-0000-0000-000000000001');
  insert into quotes (id, estimate_id, version, status, pdf_path, pdf_sha256, snapshot, public_token_hash, expires_at, sent_by, sent_at)
  values (('f8200000-0000-0000-0000-0000000000' || k)::uuid, ('e8200000-0000-0000-0000-0000000000' || k)::uuid, 1, 'sent', 'x/v1.pdf',
          'sha-br-' || k, '{"options": [{"tier": "better", "crewDays": 2, "price": 5000}]}', 'br-token-' || k, p_sent + interval '30 days',
          '00000000-0000-0000-0000-0000000008f2', p_sent);
  return ('f8200000-0000-0000-0000-0000000000' || k)::uuid;
end $$;
create function pg_temp.estimate(n int) returns uuid language sql as $$
  select ('e8200000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid
$$;
-- Signs quote n at p_at; returns its job. Quotes are sent (quote) and signed on fixed days, by
-- default before every booking in this file: which booked job a quote joins depends on the day it
-- was sent, so the tests read the same on any day.
create function pg_temp.sign(n int, p_at timestamptz default '2027-03-01T15:00:00Z') returns uuid language plpgsql as $$
begin
  update quotes set status = 'signed', signed_tier = 'better', signed_price = 5000, signed_at = p_at, signer_name = 'Signer Sample'
   where id = ('f8200000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid;
  return (select id from jobs where estimate_id = pg_temp.estimate(n));
end $$;
grant execute on function pg_temp.estimate(int) to authenticated;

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
update quotes set status = 'signed', signed_tier = 'better', signed_price = 6100, signed_at = '2027-03-01T15:00:00Z', signer_name = 'Alex Sample'
 where id = 'f8200000-0000-0000-0000-000000000001';
do $$ begin
  assert (select array_agg(id) from jobs where estimate_id = 'e8200000-0000-0000-0000-000000000001') = pg_temp.jobs_of('bra'),
    'signing joins the one booked job for the house';
  assert pg_temp.appts_md5() = current_setting('br.appts'), 'signing writes no appointment';
end $$;
select set_config('br.quotes', pg_temp.quotes_md5(), false);

-- ---------------------------------------------------------------------------
-- A quote and a booking join only at the same house: the street and ZIP, or the ServiceMinder
-- contact when one of the two has no street to match. A phone or an email alone (a landlord with
-- two rentals, a family sharing one) is never the house.
-- ---------------------------------------------------------------------------
-- Quinn owns 140 and 142 Example Rd, one phone and one ServiceMinder contact for both. Only 142 is
-- booked (crew B); the visit at 140 is linked to the quote for 140, which is signed after the booking.
select pg_temp.put('brf', '85000001', 'K-41', '2027-05-17T12:00:00Z', 'Quinn Sample', '(555) 010-0141', '142 Example Rd', 'a8200000-0000-0000-0000-000000000002');
select pg_temp.put('brf', '85000002', 'K-41', '2027-05-10T14:00:00Z', 'Quinn Sample', '(555) 010-0141', '140 Example Rd', null,
  '{"kind": "estimate"}', 'Home Evaluation');
select pg_temp.import('brf');
select pg_temp.quote(11, 'Quinn', 'Sample', '(555) 010-0141', null, '140 Example Rd');
set role authenticated;
select pg_temp.as_crew(:'office');
select link_appointment_estimate(pg_temp.appt('brf', '85000002'), pg_temp.estimate(11));
reset role;
select pg_temp.as_crew('');
select set_config('br.appts', pg_temp.appts_md5(), false);
select set_config('br.quinn', pg_temp.sign(11)::text, false);
do $$ declare j jobs := pg_temp.job('brf', '85000001'); begin
  assert j.id <> current_setting('br.quinn')::uuid and j.quote_id is null, 'the quote for 140 does not take the booking for 142: ' || row_to_json(j)::text;
  assert (select scheduled_start from jobs where id = current_setting('br.quinn')::uuid) is null, 'the signed job for 140 has no date yet';
  assert pg_temp.appts_md5() = current_setting('br.appts'), 'signing writes no appointment';
end $$;
-- Robin owns 150 and 152 Example Rd, one phone. The quote for 150 is signed first; then 152 is booked.
select pg_temp.quote(12, 'Robin', 'Sample', '(555) 010-0142', null, '150 Example Rd');
select set_config('br.robin', pg_temp.sign(12)::text, false);
select set_config('br.quotes', pg_temp.quotes_md5(), false);
select pg_temp.put('brg', '85000011', 'K-42', '2027-05-18T12:00:00Z', 'Robin Sample', '(555) 010-0142', '152 Example Rd', 'a8200000-0000-0000-0000-000000000002');
select pg_temp.import('brg');
do $$ begin
  assert pg_temp.job_of('brg', '85000011') <> current_setting('br.robin')::uuid, 'the booking for 152 does not join the signed job for 150';
  assert (select scheduled_start from jobs where id = current_setting('br.robin')::uuid) is null
     and not exists (select 1 from job_bookings where job_id = current_setting('br.robin')::uuid), 'which keeps no date and no booking';
  assert pg_temp.quotes_md5() = current_setting('br.quotes'), 'the import writes no quote';
end $$;
-- Chris (quote for 160 Example Rd) and Pat (booked at 162 Example Rd) share only an email.
select pg_temp.put('brh', '85000021', 'K-43', '2027-05-19T12:00:00Z', 'Pat Sample', '(555) 010-0144', '162 Example Rd', 'a8200000-0000-0000-0000-000000000002',
  '{"email": "family@example.com"}');
select pg_temp.import('brh');
select pg_temp.quote(13, 'Chris', 'Sample', '(555) 010-0143', 'Family@Example.com', '160 Example Rd');
select set_config('br.chris', pg_temp.sign(13)::text, false);
do $$ begin
  assert pg_temp.job_of('brh', '85000021') <> current_setting('br.chris')::uuid and (pg_temp.job('brh', '85000021')).quote_id is null,
    'an email alone joins nothing';
end $$;
-- Crew B: the booked houses on their booked day, never the quoted houses.
set role authenticated;
select pg_temp.as_crew(:'crewb');
do $$ begin
  assert (select count(*) from crew_job_view where street in ('140 Example Rd', '150 Example Rd', '160 Example Rd')) = 0,
    'crew B is not sent to a quoted house on another house''s booking';
  assert (select count(*) from crew_booked_job_view where street in ('142 Example Rd', '152 Example Rd', '162 Example Rd') and not signed) = 3,
    'it has the three booked houses, each a job of its own';
end $$;
reset role;
select pg_temp.as_crew('');
-- The same house joins: Sky's booking has no ZIP (no street to match) but the contact of the visit
-- linked to the quote; Sam's booking writes the street another way and another phone.
select pg_temp.put('bri', '85000031', 'K-45', '2027-05-24T12:00:00Z', 'Sky Sample', '(555) 010-0145', '170 Example Rd', 'a8200000-0000-0000-0000-000000000002',
  '{"zip": null}');
select pg_temp.put('bri', '85000032', 'K-45', '2027-05-03T14:00:00Z', 'Sky Sample', '(555) 010-0145', '170 Example Rd', null,
  '{"kind": "estimate"}', 'Home Evaluation');
select pg_temp.put('bri', '85000041', 'K-46', '2027-05-25T12:00:00Z', 'Sam Sample', '(555) 010-0146', '180 Example Road', 'a8200000-0000-0000-0000-000000000002');
select pg_temp.import('bri');
select pg_temp.quote(14, 'Sky', 'Sample', '(555) 010-0199', null, '170 Example Rd');
select pg_temp.quote(15, 'Sam', 'Sample', '(555) 010-0147', null, '180 Example Rd');
set role authenticated;
select pg_temp.as_crew(:'office');
select link_appointment_estimate(pg_temp.appt('bri', '85000032'), pg_temp.estimate(14));
reset role;
select pg_temp.as_crew('');
select set_config('br.sky', pg_temp.sign(14)::text, false);
select set_config('br.sam', pg_temp.sign(15)::text, false);
do $$ begin
  assert pg_temp.job_of('bri', '85000031') = current_setting('br.sky')::uuid, 'the visit''s contact, with no ZIP on the booking: joined';
  assert pg_temp.job_of('bri', '85000041') = current_setting('br.sam')::uuid, 'the same street and ZIP, another phone: joined';
end $$;
select set_config('br.quotes', pg_temp.quotes_md5(), false);

-- ---------------------------------------------------------------------------
-- A signed job the office dated, which the crew started (or finished) before the download brought
-- its booking: the booking joins it, nothing else changes on it, and the office sees "Booking
-- moved" only when ServiceMinder has another date or crew. A booking at the house long after a
-- finished job is a new install, a job of its own.
-- ---------------------------------------------------------------------------
select pg_temp.quote(16, 'Jamie', 'Sample', '(555) 010-0151', null, '190 Example Rd');
select pg_temp.quote(17, 'Lee', 'Sample', '(555) 010-0152', null, '192 Example Rd');
select pg_temp.quote(18, 'Max', 'Sample', '(555) 010-0153', null, '194 Example Rd');
select set_config('br.jamie', pg_temp.sign(16)::text, false);
select set_config('br.lee', pg_temp.sign(17)::text, false);
select set_config('br.max', pg_temp.sign(18)::text, false);
select set_config('br.quotes', pg_temp.quotes_md5(), false);
set role authenticated;
select pg_temp.as_crew(:'office');
update jobs set scheduled_start = '2027-04-19', scheduled_days = 2 where id = current_setting('br.jamie')::uuid;
update jobs set scheduled_start = '2027-04-20', scheduled_days = 2 where id = current_setting('br.lee')::uuid;
update jobs set scheduled_start = '2027-03-01', scheduled_days = 2 where id = current_setting('br.max')::uuid;
select pg_temp.as_crew(:'crewa');
select crew_set_job_status(current_setting('br.jamie')::uuid, 'in_progress');
select crew_set_job_status(current_setting('br.lee')::uuid, 'in_progress');
select crew_set_job_status(current_setting('br.lee')::uuid, 'completed');
select crew_set_job_status(current_setting('br.max')::uuid, 'in_progress');
select crew_set_job_status(current_setting('br.max')::uuid, 'completed');
reset role;
select pg_temp.as_crew('');
select set_config('br.lee_job', row_to_json(j)::text, false) from jobs j where j.id = current_setting('br.lee')::uuid;
-- Jamie's two days as the office typed them, crew A; Lee's one day two days later, crew B; Max's
-- house booked again in May.
select pg_temp.put('brj', '86000001', 'K-51', '2027-04-19T12:00:00Z', 'Jamie Sample', '(555) 010-0151', '190 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.put('brj', '86000002', 'K-51', '2027-04-20T12:00:00Z', 'Jamie Sample', '(555) 010-0151', '190 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.put('brj', '86000011', 'K-52', '2027-04-22T12:00:00Z', 'Lee Sample', '(555) 010-0152', '192 Example Rd', 'a8200000-0000-0000-0000-000000000002');
select pg_temp.put('brj', '86000021', 'K-53', '2027-05-24T12:00:00Z', 'Max Sample', '(555) 010-0153', '194 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.import('brj');
do $$
declare j jobs; v_lee jsonb := current_setting('br.lee_job')::jsonb;
begin
  j := pg_temp.job('brj', '86000001');
  assert j.id = current_setting('br.jamie')::uuid, 'the booking joins the started signed job, not a second job: ' || row_to_json(j)::text;
  assert pg_temp.job_of('brj', '86000002') = j.id, 'both its days';
  assert j.status = 'in_progress' and j.scheduled_start = '2027-04-19' and j.scheduled_days = 2
     and j.crew_id = 'a8200000-0000-0000-0000-000000000001' and j.booking_flag is null,
    'still started, its dates as typed, which are the booking''s: no flag: ' || row_to_json(j)::text;
  j := pg_temp.job('brj', '86000011');
  assert j.id = current_setting('br.lee')::uuid, 'the booking joins the finished signed job: ' || row_to_json(j)::text;
  assert j.status = 'completed' and j.scheduled_start = '2027-04-20' and j.crew_id = 'a8200000-0000-0000-0000-000000000001'
     and j.started_at = (v_lee->>'started_at')::timestamptz and j.completed_at = (v_lee->>'completed_at')::timestamptz,
    'which keeps its status, dates, crew and times: ' || row_to_json(j)::text;
  assert j.booking_flag = 'changed_after_start', 'the booking has another date and crew: the office sees it';
  j := pg_temp.job('brj', '86000021');
  assert j.id <> current_setting('br.max')::uuid and j.quote_id is null, 'a booking weeks after the finished job is a new job';
  assert not exists (select 1 from job_bookings where job_id = current_setting('br.max')::uuid)
     and (select booking_flag from jobs where id = current_setting('br.max')::uuid) is null, 'the finished job is left as it was';
  assert (select count(*) from jobs where estimate_id in (pg_temp.estimate(16), pg_temp.estimate(17))) = 2
     and cardinality(pg_temp.jobs_of('brj')) = 3, 'three jobs for the four bookings';
  assert pg_temp.quotes_md5() = current_setting('br.quotes'), 'the import writes no quote';
end $$;
-- Imported again: nothing changes.
select set_config('br.jobs_j', pg_temp.jobs_md5(), false);
select pg_temp.import('brj');
do $$ begin
  assert pg_temp.jobs_md5() = current_setting('br.jobs_j'), 'the same file again changes no job';
end $$;

-- ---------------------------------------------------------------------------
-- One booking that lasts days ("2 days", "3 days" in ServiceMinder's Duration) is that many days in
-- a row from its date (New York); a job's days are every day any of its bookings covers, once.
-- ---------------------------------------------------------------------------
-- Mon Apr 26, 2027: 200 Example Rd, one 2-day booking. Thu Apr 29: 202, one 3-day booking. 206: a
-- 2-day booking on Monday May 3 and a 1-day one on the Wednesday; 208: a 2-day booking on Monday
-- May 3 and its Tuesday listed again as a booking of its own. 210: no duration at all.
select pg_temp.put('brk', '87000001', 'K-61', '2027-04-26T11:00:00Z', 'Noa Sample', '(555) 010-0161', '200 Example Rd', 'a8200000-0000-0000-0000-000000000002',
  '{"duration_minutes": 2880, "duration_text": "2 days"}');
select pg_temp.put('brk', '87000002', 'K-62', '2027-04-29T11:00:00Z', 'Ola Sample', '(555) 010-0162', '202 Example Rd', 'a8200000-0000-0000-0000-000000000002',
  '{"duration_minutes": 4320, "duration_text": "3 days"}');
select pg_temp.put('brk', '87000004', 'K-64', '2027-05-03T11:00:00Z', 'Pia Sample', '(555) 010-0164', '206 Example Rd', 'a8200000-0000-0000-0000-000000000002',
  '{"duration_minutes": 2880, "duration_text": "2 days"}');
select pg_temp.put('brk', '87000005', 'K-64', '2027-05-05T11:00:00Z', 'Pia Sample', '(555) 010-0164', '206 Example Rd', 'a8200000-0000-0000-0000-000000000002');
select pg_temp.put('brk', '87000006', 'K-65', '2027-05-03T11:00:00Z', 'Rae Sample', '(555) 010-0165', '208 Example Rd', 'a8200000-0000-0000-0000-000000000002',
  '{"duration_minutes": 2880, "duration_text": "2 days"}');
select pg_temp.put('brk', '87000007', 'K-65', '2027-05-04T11:00:00Z', 'Rae Sample', '(555) 010-0165', '208 Example Rd', 'a8200000-0000-0000-0000-000000000002');
select pg_temp.put('brk', '87000008', 'K-66', '2027-05-06T11:00:00Z', 'Sol Sample', '(555) 010-0166', '210 Example Rd', 'a8200000-0000-0000-0000-000000000002',
  '{"duration_minutes": null, "duration_text": null}');
-- 204: the quote (2 crew days) is signed first; its booking is one 3-day booking on Mon May 10.
select pg_temp.quote(19, 'Tam', 'Sample', '(555) 010-0163', null, '204 Example Rd');
select set_config('br.tam', pg_temp.sign(19)::text, false);
select set_config('br.quotes', pg_temp.quotes_md5(), false);
select pg_temp.put('brk', '87000003', 'K-63', '2027-05-10T11:00:00Z', 'Tam Sample', '(555) 010-0163', '204 Example Rd', 'a8200000-0000-0000-0000-000000000002',
  '{"duration_minutes": 4320, "duration_text": "3 days"}');
select pg_temp.import('brk');
do $$
declare j jobs;
begin
  j := pg_temp.job('brk', '87000001');
  assert j.scheduled_start = '2027-04-26' and j.scheduled_days = 2, 'a "2 days" booking is a 2-day job: ' || row_to_json(j)::text;
  j := pg_temp.job('brk', '87000002');
  assert j.scheduled_start = '2027-04-29' and j.scheduled_days = 3, 'a "3 days" booking is a 3-day job: ' || row_to_json(j)::text;
  j := pg_temp.job('brk', '87000004');
  assert pg_temp.job_of('brk', '87000005') = j.id and j.scheduled_start = '2027-05-03' and j.scheduled_days = 3,
    'Mon and Tue, then Wed: 3 days: ' || row_to_json(j)::text;
  j := pg_temp.job('brk', '87000006');
  assert pg_temp.job_of('brk', '87000007') = j.id and j.scheduled_days = 2, 'its Tuesday listed again is still 2 days: ' || row_to_json(j)::text;
  j := pg_temp.job('brk', '87000008');
  assert j.scheduled_start = '2027-05-06' and j.scheduled_days = 1, 'no duration: one day';
  j := pg_temp.job('brk', '87000003');
  assert j.id = current_setting('br.tam')::uuid and j.scheduled_start = '2027-05-10' and j.scheduled_days = 3,
    'the signed job takes the booking''s 3 days (the booking''s days are the schedule): ' || row_to_json(j)::text;
  assert pg_temp.quotes_md5() = current_setting('br.quotes'), 'the import writes no quote';
end $$;
-- Crew B reads the days booked, every one.
set role authenticated;
select pg_temp.as_crew(:'crewb');
do $$ begin
  assert (select booking_days from crew_booked_job_view where street = '200 Example Rd') = '{2027-04-26,2027-04-27}'::date[], 'crew B: Mon and Tue';
  assert (select booking_days from crew_booked_job_view where street = '202 Example Rd') = '{2027-04-29,2027-04-30,2027-05-01}'::date[], 'Thu, Fri, Sat';
  assert (select booking_days from crew_booked_job_view where street = '206 Example Rd') = '{2027-05-03,2027-05-04,2027-05-05}'::date[], 'Mon to Wed';
  assert (select booking_days from crew_booked_job_view where street = '208 Example Rd') = '{2027-05-03,2027-05-04}'::date[], 'Mon and Tue once';
  assert (select scheduled_days from crew_booked_job_view where street = '204 Example Rd') = 3, 'the signed job: 3 days';
end $$;
reset role;
select pg_temp.as_crew('');

-- ---------------------------------------------------------------------------
-- A signed job whose last booking the office takes off (unlinks, or links to another job) is a
-- signed job with no booking again: no date, the quote's crew days and the estimate's crew, so no
-- crew is sent to it on a day nobody booked. A started job keeps its dates.
-- ---------------------------------------------------------------------------
-- Vic's quote for 230 Example Rd and Wren's for 232 (crew A, 2 crew days) are signed; each house is
-- then booked for crew B on Mon May 17 for one day, and the booking joins the signed job. The office
-- finds Vic's booking is another house's, and links Wren's to a job of its own.
select pg_temp.quote(20, 'Vic', 'Sample', '(555) 010-0171', null, '230 Example Rd');
select pg_temp.quote(21, 'Wren', 'Sample', '(555) 010-0172', null, '232 Example Rd');
select pg_temp.quote(22, 'Xia', 'Sample', '(555) 010-0173', null, '234 Example Rd');
select set_config('br.vic', pg_temp.sign(20)::text, false);
select set_config('br.wren', pg_temp.sign(21)::text, false);
select set_config('br.xia', pg_temp.sign(22)::text, false);
select set_config('br.quotes', pg_temp.quotes_md5(), false);
select pg_temp.put('brl', '88000001', 'K-71', '2027-05-17T11:00:00Z', 'Vic Sample', '(555) 010-0171', '230 Example Rd', 'a8200000-0000-0000-0000-000000000002');
select pg_temp.put('brl', '88000002', 'K-72', '2027-05-17T11:00:00Z', 'Wren Sample', '(555) 010-0172', '232 Example Rd', 'a8200000-0000-0000-0000-000000000002');
select pg_temp.put('brl', '88000003', 'K-73', '2027-05-17T11:00:00Z', 'Xia Sample', '(555) 010-0173', '234 Example Rd', 'a8200000-0000-0000-0000-000000000002');
select pg_temp.put('brl', '88000004', 'K-74', '2027-05-18T11:00:00Z', 'Yan Sample', '(555) 010-0174', '236 Example Rd', 'a8200000-0000-0000-0000-000000000002');
select pg_temp.import('brl');
do $$ begin
  assert pg_temp.job_of('brl', '88000001') = current_setting('br.vic')::uuid and pg_temp.job_of('brl', '88000002') = current_setting('br.wren')::uuid
     and pg_temp.job_of('brl', '88000003') = current_setting('br.xia')::uuid, 'each booking joins its signed job';
  assert (select scheduled_start from jobs where id = current_setting('br.vic')::uuid) = '2027-05-17'
     and (select crew_id from jobs where id = current_setting('br.vic')::uuid) = 'a8200000-0000-0000-0000-000000000002', 'the booking''s day and crew';
end $$;
-- Xia's crew starts on the booked day.
set role authenticated;
select pg_temp.as_crew(:'crewb');
select crew_set_job_status(current_setting('br.xia')::uuid, 'in_progress');
select pg_temp.as_crew(:'office');
select unlink_job_booking(pg_temp.appt('brl', '88000001'));
select link_job_booking(pg_temp.job_of('brl', '88000004'), pg_temp.appt('brl', '88000002'));
select unlink_job_booking(pg_temp.appt('brl', '88000003'));
reset role;
select pg_temp.as_crew('');
do $$
declare j jobs;
begin
  foreach j in array array[(select x from jobs x where x.id = current_setting('br.vic')::uuid), (select x from jobs x where x.id = current_setting('br.wren')::uuid)] loop
    assert j.status = 'scheduled' and j.scheduled_start is null and j.scheduled_days = 2 and j.crew_id = 'a8200000-0000-0000-0000-000000000001'
       and j.booking_flag is null,
      'no booking: no date, the quote''s 2 days, the estimate''s crew A: ' || row_to_json(j)::text;
    assert not exists (select 1 from job_bookings b where b.job_id = j.id), 'and no booking';
    assert (select count(*) from audit_log where action = 'job.booking_schedule' and row_id = j.id::text and context->>'scheduled_start' is null) = 1,
      'audited';
  end loop;
  j := (select x from jobs x where x.id = current_setting('br.xia')::uuid);
  assert j.status = 'in_progress' and j.scheduled_start = '2027-05-17' and j.crew_id = 'a8200000-0000-0000-0000-000000000002',
    'a started job keeps its dates and crew: ' || row_to_json(j)::text;
  assert pg_temp.job_of('brl', '88000001') is not null and pg_temp.job_of('brl', '88000001') <> current_setting('br.vic')::uuid, 'the unlinked booking is a job of its own';
  assert pg_temp.job_of('brl', '88000002') = pg_temp.job_of('brl', '88000004'), 'the other is on the job it was linked to';
  assert pg_temp.quotes_md5() = current_setting('br.quotes'), 'no quote written';
end $$;
-- Crew B no longer sees Vic's or Wren's house (only the bookings, each a job of its own), and crew A
-- not before the office gives a date.
set role authenticated;
select pg_temp.as_crew(:'crewb');
do $$ begin
  assert (select count(*) from crew_job_view where job_id in (current_setting('br.vic')::uuid, current_setting('br.wren')::uuid)) = 0
     and (select count(*) from crew_booked_job_view where job_id in (current_setting('br.vic')::uuid, current_setting('br.wren')::uuid)) = 0,
    'crew B is not sent to the signed houses';
  assert (select count(*) from crew_booked_job_view where street = '230 Example Rd' and not signed) = 1, 'it has the booking at 230, unsigned';
end $$;
select pg_temp.as_crew(:'crewa');
do $$ begin
  assert (select count(*) from crew_job_view where job_id in (current_setting('br.vic')::uuid, current_setting('br.wren')::uuid)) = 0,
    'crew A has no date for them yet';
end $$;
reset role;
select pg_temp.as_crew('');

-- ---------------------------------------------------------------------------
-- A house with an Address2, or whose street the estimator corrected, joins its quote and its
-- booking: the estimate started from the visit (Start estimate writes the street as "street,
-- Address2", and the estimator may fix a typo), the install booked at the contact's address as
-- ServiceMinder has it. Whichever comes first. Another unit, or the contact's other house, does not.
-- ---------------------------------------------------------------------------
-- 240 Example Rd, Apt 2 (contact K-81): the visit, the estimate from it, signed; then the install.
select pg_temp.put('brm', '89000001', 'K-81', '2027-04-05T14:00:00Z', 'Uma Sample', '(555) 010-0181', '240 Example Rd', null,
  '{"kind": "estimate", "street2": "Apt 2"}', 'Home Evaluation');
-- 242 Example Rd, Unit 4 (K-82): the visit and the install are booked before the quote is signed.
select pg_temp.put('brm', '89000011', 'K-82', '2027-04-05T16:00:00Z', 'Val Sample', '(555) 010-0182', '242 Example Rd', null,
  '{"kind": "estimate", "street2": "Unit 4"}', 'Home Evaluation');
select pg_temp.put('brm', '89000012', 'K-82', '2027-04-21T12:00:00Z', 'Val Sample', '(555) 010-0182', '242 Example Rd', 'a8200000-0000-0000-0000-000000000002',
  '{"street2": "Unit 4"}');
-- 244 Example Rd (K-83): ServiceMinder has "244 Exmaple Rd"; the estimator corrected it on the estimate.
select pg_temp.put('brm', '89000021', 'K-83', '2027-04-06T14:00:00Z', 'Wes Sample', '(555) 010-0183', '244 Exmaple Rd', null,
  '{"kind": "estimate"}', 'Home Evaluation');
select pg_temp.import('brm');
select pg_temp.quote(23, 'Uma', 'Sample', '(555) 010-0181', null, '240 Example Rd, Apt 2');
select pg_temp.quote(24, 'Val', 'Sample', '(555) 010-0182', null, '242 Example Rd, Unit 4');
select pg_temp.quote(25, 'Wes', 'Sample', '(555) 010-0183', null, '244 Example Rd');
set role authenticated;
select pg_temp.as_crew(:'office');
select link_appointment_estimate(pg_temp.appt('brm', '89000001'), pg_temp.estimate(23));
select link_appointment_estimate(pg_temp.appt('brm', '89000011'), pg_temp.estimate(24));
select link_appointment_estimate(pg_temp.appt('brm', '89000021'), pg_temp.estimate(25));
reset role;
select pg_temp.as_crew('');
select set_config('br.appts', pg_temp.appts_md5(), false);
select set_config('br.uma', pg_temp.sign(23)::text, false);
select set_config('br.val', pg_temp.sign(24)::text, false);
select set_config('br.wes', pg_temp.sign(25)::text, false);
do $$ begin
  assert pg_temp.job_of('brm', '89000012') = current_setting('br.val')::uuid,
    'signing joins the install booked at the house with an Address2: ' || row_to_json(pg_temp.job('brm', '89000012'))::text;
  assert (select count(*) from jobs where estimate_id = pg_temp.estimate(24)) = 1 and cardinality(pg_temp.jobs_of('brm')) = 1, 'one job for it';
  assert pg_temp.appts_md5() = current_setting('br.appts'), 'signing writes no appointment';
end $$;
select set_config('br.quotes', pg_temp.quotes_md5(), false);
-- The download brings Uma's and Wes's installs, each after a booking at a house next to it: another
-- tenant's unit of Uma's building (Apt 3), and Wes's other house (246, the same contact).
select pg_temp.put('brm', '89000031', 'K-84', '2027-04-19T12:00:00Z', 'Yul Sample', '(555) 010-0184', '240 Example Rd', 'a8200000-0000-0000-0000-000000000002',
  '{"street2": "Apt 3"}');
select pg_temp.put('brm', '89000002', 'K-81', '2027-04-19T12:00:00Z', 'Uma Sample', '(555) 010-0181', '240 Example Rd', 'a8200000-0000-0000-0000-000000000002',
  '{"street2": "Apt 2"}');
select pg_temp.put('brm', '89000023', 'K-83', '2027-04-28T12:00:00Z', 'Wes Sample', '(555) 010-0183', '246 Exmaple Rd', 'a8200000-0000-0000-0000-000000000002');
select pg_temp.put('brm', '89000022', 'K-83', '2027-04-20T12:00:00Z', 'Wes Sample', '(555) 010-0183', '244 Exmaple Rd', 'a8200000-0000-0000-0000-000000000002');
select pg_temp.import('brm');
do $$ declare j jobs; begin
  j := pg_temp.job('brm', '89000002');
  assert j.id = current_setting('br.uma')::uuid and j.scheduled_start = '2027-04-19' and j.crew_id = 'a8200000-0000-0000-0000-000000000002',
    'Uma''s install joins her signed job, on its day and crew: ' || row_to_json(j)::text;
  j := pg_temp.job('brm', '89000022');
  assert j.id = current_setting('br.wes')::uuid and j.scheduled_start = '2027-04-20',
    'Wes''s install joins his signed job (the visit''s street, as ServiceMinder writes it): ' || row_to_json(j)::text;
  assert (pg_temp.job('brm', '89000031')).quote_id is null, 'the other unit of the building is a job of its own';
  assert (pg_temp.job('brm', '89000023')).quote_id is null, 'and the contact''s other house';
  assert cardinality(pg_temp.jobs_of('brm')) = 5 and (select count(*) from jobs where estimate_id in (pg_temp.estimate(23), pg_temp.estimate(24), pg_temp.estimate(25))) = 3,
    'five bookings, three quotes: five jobs';
  assert pg_temp.quotes_md5() = current_setting('br.quotes'), 'the import writes no quote';
end $$;
-- Crew B has one card for each house.
set role authenticated;
select pg_temp.as_crew(:'crewb');
do $$ begin
  assert (select count(*) from crew_booked_job_view where street = '240 Example Rd' and street2 = 'Apt 2') = 1
     and (select count(*) from crew_booked_job_view where street = '244 Exmaple Rd') = 1, 'one card for each house';
end $$;
reset role;
select pg_temp.as_crew('');
-- A house and its unit, apart: the unit is Address2, or what follows a comma, a "#", or apt,
-- apartment, unit, suite or ste. One house when both units are the same, or one side has none.
do $$ begin
  assert booking_house_key('34 Fictional Ave, Apt 2', '19713') = '34 fictional ave|19713'
     and booking_house_key('34 Fictional Avenue #2', '19713-0001') = '34 fictional ave|19713'
     and booking_house_key('34 Fictional Ave Apt2', '19713') = '34 fictional ave|19713'
     and booking_house_key('12 Aptos Rd', '19713') = '12 aptos rd|19713'
     and booking_house_key('Unit 4', '19713') is null, 'the house: the street before its unit';
  assert booking_unit_key('34 Fictional Ave, Apt 2', null) = '2' and booking_unit_key('34 Fictional Ave', 'Apt. 2') = '2'
     and booking_unit_key('34 Fictional Ave #2', '') = '2' and booking_unit_key('34 Fictional Ave Suite 200', null) = '200'
     and booking_unit_key('34 Fictional Ave', null) is null and booking_unit_key('12 Aptos Rd', ' ') is null, 'the unit, its word left out';
  assert booking_same_house('34 Fictional Ave', 'Apt 2', '19713', '34 Fictional Ave, Apt 2', null, '19713')
     and booking_same_house('34 Fictional Ave', 'Apt 2', '19713', '34 Fictional Ave #2', null, '19713'), 'the same unit, written two ways';
  assert booking_same_house('34 Fictional Ave', 'Apt 2', '19713', '34 Fictional Ave', null, '19713'), 'no unit on one side: the house';
  assert not booking_same_house('34 Fictional Ave', 'Apt 3', '19713', '34 Fictional Ave, Apt 2', null, '19713'), 'another unit';
  assert not booking_same_house('36 Fictional Ave', null, '19713', '34 Fictional Ave', null, '19713')
     and not booking_same_house('34 Fictional Ave', null, '19702', '34 Fictional Ave', null, '19713'), 'another street or ZIP';
  assert booking_same_house('34 Fictional Ave', null, null, '34 Fictional Ave', null, '19713') is null, 'nothing to match on: unknown';
end $$;

-- ---------------------------------------------------------------------------
-- A signed job whose booking was cancelled waits for its booking again: the customer rebooks, a new
-- ServiceMinder appointment two weeks later, and it joins the signed job (not a second job), also
-- when the office had typed the new date on the signed job meanwhile.
-- ---------------------------------------------------------------------------
-- 250 (contact K-91) and 252 Example Rd (K-92) are booked for Apr 5, then signed: each booking joins.
select pg_temp.put('brn', '90000001', 'K-91', '2027-04-05T12:00:00Z', 'Zed Sample', '(555) 010-0191', '250 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.put('brn', '90000011', 'K-92', '2027-04-05T12:00:00Z', 'Ari Sample', '(555) 010-0192', '252 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.import('brn');
select pg_temp.quote(26, 'Zed', 'Sample', '(555) 010-0191', null, '250 Example Rd');
select pg_temp.quote(27, 'Ari', 'Sample', '(555) 010-0192', null, '252 Example Rd');
select set_config('br.zed', pg_temp.sign(26)::text, false);
select set_config('br.ari', pg_temp.sign(27)::text, false);
select set_config('br.quotes', pg_temp.quotes_md5(), false);
do $$ begin
  assert pg_temp.job_of('brn', '90000001') = current_setting('br.zed')::uuid and pg_temp.job_of('brn', '90000011') = current_setting('br.ari')::uuid,
    'each booking is its signed job';
end $$;
-- Both customers cancel: the next download no longer has the bookings.
delete from br_file where src = 'brn';
select pg_temp.import('brn');
do $$ declare j jobs := (select x from jobs x where x.id = current_setting('br.zed')::uuid); begin
  assert j.status = 'scheduled' and j.scheduled_start is null and j.booking_flag = 'booking_removed', 'no date, "book it again": ' || row_to_json(j)::text;
end $$;
-- The office types Ari's new date (Apr 19, crew A) on the signed job, as the flag asks.
set role authenticated;
select pg_temp.as_crew(:'office');
update jobs set scheduled_start = '2027-04-19', scheduled_days = 2, crew_id = 'a8200000-0000-0000-0000-000000000001' where id = current_setting('br.ari')::uuid;
reset role;
select pg_temp.as_crew('');
-- Both are booked again in ServiceMinder for Apr 19 (new appointments), 14 days after the first.
select pg_temp.put('brn', '90000002', 'K-91', '2027-04-19T12:00:00Z', 'Zed Sample', '(555) 010-0191', '250 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.put('brn', '90000012', 'K-92', '2027-04-19T12:00:00Z', 'Ari Sample', '(555) 010-0192', '252 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.import('brn');
do $$ declare j jobs; begin
  j := pg_temp.job('brn', '90000002');
  assert j.id = current_setting('br.zed')::uuid, 'the new booking joins the signed job waiting for it, not a second job: ' || row_to_json(j)::text;
  assert j.status = 'scheduled' and j.scheduled_start = '2027-04-19' and j.scheduled_days = 1 and j.booking_flag is null,
    'on the booking''s day, the flag gone: ' || row_to_json(j)::text;
  j := pg_temp.job('brn', '90000012');
  assert j.id = current_setting('br.ari')::uuid and j.scheduled_start = '2027-04-19' and j.booking_flag is null,
    'Ari''s too, the date now the booking''s: ' || row_to_json(j)::text;
  assert cardinality(pg_temp.jobs_of('brn')) = 2, 'one job per house, not ' || cardinality(pg_temp.jobs_of('brn'));
  assert pg_temp.quotes_md5() = current_setting('br.quotes'), 'the import writes no quote';
end $$;
set role authenticated;
select pg_temp.as_crew(:'crewa');
do $$ begin
  assert (select count(*) from crew_booked_job_view where street = '250 Example Rd') = 1
     and (select count(*) from crew_booked_job_view where street = '252 Example Rd') = 1, 'crew A: one card for each house';
  assert (select bool_and(signed and scheduled_start = '2027-04-19') from crew_booked_job_view where street in ('250 Example Rd', '252 Example Rd')),
    'the signed job, on the day booked';
end $$;
reset role;
select pg_temp.as_crew('');

-- ---------------------------------------------------------------------------
-- An install booked, cancelled in ServiceMinder, the quote signed while it is cancelled, then booked
-- again: the house's one job is the signed job. A new appointment within 7 days of the cancelled
-- one, or the cancelled one coming back on another day, goes to the signed job, and the job the
-- cancellation closed goes into it (not reopened beside it).
-- ---------------------------------------------------------------------------
select pg_temp.put('bro', '91000001', 'K-95', '2027-04-05T12:00:00Z', 'Bo Sample', '(555) 010-0195', '260 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.put('bro', '91000011', 'K-96', '2027-04-05T12:00:00Z', 'Cy Sample', '(555) 010-0196', '262 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.import('bro');
select set_config('br.bo_booked', pg_temp.job_of('bro', '91000001')::text, false);
select set_config('br.cy_booked', pg_temp.job_of('bro', '91000011')::text, false);
delete from br_file where src = 'bro';
select pg_temp.import('bro');
select pg_temp.quote(28, 'Bo', 'Sample', '(555) 010-0195', null, '260 Example Rd');
select pg_temp.quote(29, 'Cy', 'Sample', '(555) 010-0196', null, '262 Example Rd');
select set_config('br.bo', pg_temp.sign(28)::text, false);
select set_config('br.cy', pg_temp.sign(29)::text, false);
select set_config('br.quotes', pg_temp.quotes_md5(), false);
do $$ begin
  assert (select status from jobs where id = current_setting('br.bo_booked')::uuid) = 'cancelled'
     and (select scheduled_start from jobs where id = current_setting('br.bo')::uuid) is null, 'cancelled, then signed: a signed job waiting for its booking';
end $$;
-- Bo books again 4 days after the cancelled day (a new appointment); Cy's cancelled one comes back on Apr 7.
select pg_temp.put('bro', '91000002', 'K-95', '2027-04-09T12:00:00Z', 'Bo Sample', '(555) 010-0195', '260 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.put('bro', '91000011', 'K-96', '2027-04-07T12:00:00Z', 'Cy Sample', '(555) 010-0196', '262 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.import('bro');
do $$ declare j jobs; begin
  j := pg_temp.job('bro', '91000002');
  assert j.id = current_setting('br.bo')::uuid, 'the new booking goes to the signed job: ' || row_to_json(j)::text;
  assert j.status = 'scheduled' and j.scheduled_start = '2027-04-09' and j.booking_flag is null, 'on its day: ' || row_to_json(j)::text;
  j := pg_temp.job('bro', '91000011');
  assert j.id = current_setting('br.cy')::uuid and j.status = 'scheduled' and j.scheduled_start = '2027-04-07',
    'the booking back goes to the signed job: ' || row_to_json(j)::text;
  assert pg_temp.job_of('bro', '91000001') = current_setting('br.bo')::uuid, 'with the cancelled booking';
  assert not exists (select 1 from jobs where id in (current_setting('br.bo_booked')::uuid, current_setting('br.cy_booked')::uuid)),
    'the jobs the cancellation closed went into them';
  assert (select count(*) from audit_log where action = 'job.merged_into' and row_id = current_setting('br.cy_booked')
            and context->>'job_id' = current_setting('br.cy') and context->>'rule' = 'signed_job') = 1, 'audited';
  assert cardinality(pg_temp.jobs_of('bro')) = 2, 'one job per house';
  assert pg_temp.quotes_md5() = current_setting('br.quotes'), 'the import writes no quote';
end $$;
set role authenticated;
select pg_temp.as_crew(:'crewa');
do $$ begin
  assert (select count(*) from crew_booked_job_view where street = '260 Example Rd') = 1
     and (select count(*) from crew_booked_job_view where street = '262 Example Rd') = 1
     and (select bool_and(signed) from crew_booked_job_view where street in ('260 Example Rd', '262 Example Rd')), 'crew A: one signed card per house';
end $$;
reset role;
select pg_temp.as_crew('');

-- ---------------------------------------------------------------------------
-- A quote signed after the crew started its booked install (at the door on install morning, or by
-- link once the job is done) goes on that job: one job, with the quote's scope and revenue and the
-- work the crew recorded. A quote sent after the install began is for other work: a job of its own,
-- which the install booked for it later joins. And the office can put a signed quote on a started
-- booked job by linking the booking on the signed job's page: the signed job, with nothing of its
-- own, goes.
-- ---------------------------------------------------------------------------
-- 270 (K-101, Apr 12) and 272 (K-102, Apr 13), quotes sent Apr 1; 274 (K-103, Apr 5), a quote sent
-- Apr 8 for more work; 276 (K-104, 3 days from Apr 14), a quote written at the door on Apr 15.
select pg_temp.put('brp', '92000001', 'K-101', '2027-04-12T12:00:00Z', 'Di Sample', '(555) 010-0201', '270 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.put('brp', '92000011', 'K-102', '2027-04-13T12:00:00Z', 'Ed Sample', '(555) 010-0202', '272 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.put('brp', '92000021', 'K-103', '2027-04-05T12:00:00Z', 'Flo Sample', '(555) 010-0203', '274 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.put('brp', '92000031', 'K-104', '2027-04-14T12:00:00Z', 'Gus Sample', '(555) 010-0204', '276 Example Rd', 'a8200000-0000-0000-0000-000000000001',
  '{"duration_minutes": 4320, "duration_text": "3 days"}');
select pg_temp.import('brp');
select pg_temp.quote(30, 'Di', 'Sample', '(555) 010-0201', null, '270 Example Rd', '2027-04-01T15:00:00Z');
select pg_temp.quote(31, 'Ed', 'Sample', '(555) 010-0202', null, '272 Example Rd', '2027-04-01T15:00:00Z');
select pg_temp.quote(32, 'Flo', 'Sample', '(555) 010-0203', null, '274 Example Rd', '2027-04-08T15:00:00Z');
select pg_temp.quote(33, 'Gus', 'Sample', '(555) 010-0204', null, '276 Example Rd', '2027-04-15T15:00:00Z');
select set_config('br.di_booked', pg_temp.job_of('brp', '92000001')::text, false);
select set_config('br.ed_booked', pg_temp.job_of('brp', '92000011')::text, false);
select set_config('br.flo_booked', pg_temp.job_of('brp', '92000021')::text, false);
select set_config('br.gus_booked', pg_temp.job_of('brp', '92000031')::text, false);
-- Crew A starts all four, finishes Ed's and Flo's, and logs Di's hours (whole job).
set role authenticated;
select pg_temp.as_crew(:'crewa');
select crew_set_job_status(pg_temp.job_of('brp', x), 'in_progress') from unnest(array['92000001', '92000011', '92000021', '92000031']) x;
select crew_set_job_status(pg_temp.job_of('brp', x), 'completed') from unnest(array['92000011', '92000021']) x;
reset role;
select pg_temp.as_crew('');
insert into job_actuals (id, job_id, actual_hours, actual_days, actual_crew_size, entered_by)
values ('a8200000-0000-0000-0000-0000000000f1', current_setting('br.di_booked')::uuid, 14, 1, 2, :'crewa');
select set_config('br.appts', pg_temp.appts_md5(), false);
select pg_temp.sign(30, '2027-04-12T16:00:00Z'), pg_temp.sign(31, '2027-04-13T23:00:00Z'), pg_temp.sign(32, '2027-04-09T15:00:00Z'),
       pg_temp.sign(33, '2027-04-15T18:00:00Z');
do $$ declare j jobs; begin
  j := pg_temp.job('brp', '92000001');
  assert j.id = current_setting('br.di_booked')::uuid and j.quote_id = 'f8200000-0000-0000-0000-000000000030' and j.estimate_id = pg_temp.estimate(30)
     and j.revenue = 5000 and j.status = 'in_progress' and j.scheduled_start = '2027-04-12',
    'signed at the door while the crew works: the quote goes on the started job: ' || row_to_json(j)::text;
  assert (select count(*) from jobs where estimate_id = pg_temp.estimate(30)) = 1, 'no second job';
  assert (select job_id from job_actuals where id = 'a8200000-0000-0000-0000-0000000000f1') = j.id, 'the hours stay on it';
  j := pg_temp.job('brp', '92000011');
  assert j.id = current_setting('br.ed_booked')::uuid and j.quote_id = 'f8200000-0000-0000-0000-000000000031' and j.status = 'completed',
    'signed once the job is done: the quote goes on the finished job: ' || row_to_json(j)::text;
  j := pg_temp.job('brp', '92000021');
  assert j.quote_id is null and (select count(*) from jobs where estimate_id = pg_temp.estimate(32) and scheduled_start is null) = 1,
    'a quote sent after the install began is a job of its own, no date yet: ' || row_to_json(j)::text;
  assert (pg_temp.job('brp', '92000031')).quote_id is null, 'Gus''s quote, sent on day 2, too';
  assert pg_temp.appts_md5() = current_setting('br.appts'), 'signing writes no appointment';
end $$;
select set_config('br.quotes', pg_temp.quotes_md5(), false);
-- Flo's new work is booked for Apr 26: it joins the signed job for it.
select pg_temp.put('brp', '92000022', 'K-103', '2027-04-26T12:00:00Z', 'Flo Sample', '(555) 010-0203', '274 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.import('brp');
do $$ declare j jobs := pg_temp.job('brp', '92000022'); begin
  assert j.estimate_id = pg_temp.estimate(32) and j.scheduled_start = '2027-04-26', 'the new install joins the signed job: ' || row_to_json(j)::text;
  assert pg_temp.job_of('brp', '92000021') = current_setting('br.flo_booked')::uuid
     and (select status from jobs where id = current_setting('br.flo_booked')::uuid) = 'completed', 'the finished job stays as it was';
end $$;
-- The office links Gus's booking on his signed job's page: the quote goes on the started job.
select set_config('br.gus', (select id::text from jobs where estimate_id = pg_temp.estimate(33)), false);
set role authenticated;
select pg_temp.as_crew(:'office');
select set_config('br.gus_link', link_job_booking(current_setting('br.gus')::uuid, pg_temp.appt('brp', '92000031'))::text, false);
reset role;
select pg_temp.as_crew('');
do $$ declare j jobs := pg_temp.job('brp', '92000031'); begin
  assert j.id = current_setting('br.gus_booked')::uuid and j.quote_id = 'f8200000-0000-0000-0000-000000000033' and j.estimate_id = pg_temp.estimate(33)
     and j.revenue = 5000 and j.status = 'in_progress' and j.scheduled_start = '2027-04-14' and j.scheduled_days = 3,
    'the started job has the quote, its days as booked: ' || row_to_json(j)::text;
  assert current_setting('br.gus_link')::jsonb->>'job_id' = j.id::text, 'the link answers the job the quote is on now';
  assert not exists (select 1 from jobs where id = current_setting('br.gus')::uuid), 'the empty signed job goes';
  assert (select count(*) from audit_log where action = 'job.quote_joined' and row_id = j.id::text
            and context->>'from_job' = current_setting('br.gus')) = 1, 'audited';
  assert pg_temp.quotes_md5() = current_setting('br.quotes'), 'no quote written';
end $$;
-- The crew has one card per house, the signed ones with the quote.
set role authenticated;
select pg_temp.as_crew(:'crewa');
do $$ begin
  assert (select count(*) from crew_booked_job_view where street = '270 Example Rd') = 1
     and (select count(*) from crew_booked_job_view where street = '276 Example Rd') = 1
     and (select bool_and(signed) from crew_booked_job_view where street in ('270 Example Rd', '272 Example Rd', '276 Example Rd')), 'one signed card per house';
end $$;
reset role;
select pg_temp.as_crew('');

-- ---------------------------------------------------------------------------
-- A quote joins a booked job only when it was sent before the job's first booked day or on it (New
-- York days). A house's past install, never marked done in Koala, is not the job of a quote sent
-- after it: that quote is for other work. Its job waits for its own booking, which joins it, also
-- when that booking is within 7 days of the past one. A quote sent before the install is its quote,
-- even signed once the work is done.
-- ---------------------------------------------------------------------------
-- 280 (K-105): Apr 1, never marked done; a quote for more work sent Apr 6, signed Apr 7; its
-- install booked Apr 21. 282 (K-106): booked Apr 7, the quote written at the door at 10 PM that day
-- (Apr 8 in UTC). 284 (K-107): 3 days from Apr 5, quote sent Mar 25, signed on the last day.
-- 286 (K-108): Apr 2, quote sent Mar 25, signed Apr 7 once the work was done. 288 (K-109): Apr 1
-- and Apr 2, never marked done; a quote sent and signed Apr 3; its install booked Apr 6.
-- 290 (K-110): Apr 1; a quote sent and signed Apr 5; a day added to the old install on Apr 4.
select pg_temp.put('brq', '93000001', 'K-105', '2027-04-01T12:00:00Z', 'Hal Sample', '(555) 010-0205', '280 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.put('brq', '93000011', 'K-106', '2027-04-07T12:00:00Z', 'Ivy Sample', '(555) 010-0206', '282 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.put('brq', '93000021', 'K-107', '2027-04-05T12:00:00Z', 'Jo Sample', '(555) 010-0207', '284 Example Rd', 'a8200000-0000-0000-0000-000000000001',
  '{"duration_minutes": 4320, "duration_text": "3 days"}');
select pg_temp.put('brq', '93000031', 'K-108', '2027-04-02T12:00:00Z', 'Kit Sample', '(555) 010-0208', '286 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.put('brq', '93000041', 'K-109', '2027-04-01T12:00:00Z', 'Lu Sample', '(555) 010-0209', '288 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.put('brq', '93000042', 'K-109', '2027-04-02T12:00:00Z', 'Lu Sample', '(555) 010-0209', '288 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.put('brq', '93000051', 'K-110', '2027-04-01T12:00:00Z', 'Mo Sample', '(555) 010-0210', '290 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.import('brq');
select set_config('br.hal_old', pg_temp.job_of('brq', '93000001')::text, false);
select set_config('br.lu_old', pg_temp.job_of('brq', '93000041')::text, false);
select set_config('br.mo_old', pg_temp.job_of('brq', '93000051')::text, false);
select pg_temp.quote(34, 'Hal', 'Sample', '(555) 010-0205', null, '280 Example Rd', '2027-04-06T15:00:00Z');
select pg_temp.quote(35, 'Ivy', 'Sample', '(555) 010-0206', null, '282 Example Rd', '2027-04-08T02:00:00Z');
select pg_temp.quote(36, 'Jo', 'Sample', '(555) 010-0207', null, '284 Example Rd', '2027-03-25T15:00:00Z');
select pg_temp.quote(37, 'Kit', 'Sample', '(555) 010-0208', null, '286 Example Rd', '2027-03-25T15:00:00Z');
select pg_temp.quote(38, 'Lu', 'Sample', '(555) 010-0209', null, '288 Example Rd', '2027-04-03T15:00:00Z');
select pg_temp.quote(39, 'Mo', 'Sample', '(555) 010-0210', null, '290 Example Rd', '2027-04-05T15:00:00Z');
select set_config('br.appts', pg_temp.appts_md5(), false);
select set_config('br.hal', pg_temp.sign(34, '2027-04-07T14:00:00Z')::text, false);
select set_config('br.ivy', pg_temp.sign(35, '2027-04-08T02:05:00Z')::text, false);
select set_config('br.jo', pg_temp.sign(36, '2027-04-07T20:00:00Z')::text, false);
select set_config('br.kit', pg_temp.sign(37, '2027-04-07T14:00:00Z')::text, false);
select set_config('br.lu', pg_temp.sign(38, '2027-04-03T16:00:00Z')::text, false);
select set_config('br.mo', pg_temp.sign(39, '2027-04-05T16:00:00Z')::text, false);
do $$ declare j jobs; begin
  j := (select x from jobs x where x.id = current_setting('br.hal')::uuid);
  assert j.id <> current_setting('br.hal_old')::uuid and j.scheduled_start is null and j.scheduled_days = 2,
    'a quote sent after the install is not its quote: a signed job with no date: ' || row_to_json(j)::text;
  assert (pg_temp.job('brq', '93000001')).quote_id is null and (pg_temp.job('brq', '93000001')).scheduled_start = '2027-04-01',
    'the past job is left as it was';
  assert pg_temp.job_of('brq', '93000011') = current_setting('br.ivy')::uuid, 'a quote sent on the first day (New York) joins';
  assert pg_temp.job_of('brq', '93000021') = current_setting('br.jo')::uuid, 'a quote sent before a 3-day install joins on its last day';
  assert pg_temp.job_of('brq', '93000031') = current_setting('br.kit')::uuid and (pg_temp.job('brq', '93000031')).scheduled_start = '2027-04-02',
    'a quote sent before the install joins it, signed once the work is done';
  assert current_setting('br.lu')::uuid <> current_setting('br.lu_old')::uuid and pg_temp.job_of('brq', '93000042') = current_setting('br.lu_old')::uuid,
    'Lu''s quote (sent after the 2-day install began) is a job of its own';
  assert current_setting('br.mo')::uuid <> current_setting('br.mo_old')::uuid, 'Mo''s too';
  assert pg_temp.appts_md5() = current_setting('br.appts'), 'signing writes no appointment';
end $$;
select set_config('br.quotes', pg_temp.quotes_md5(), false);
-- The installs booked for the quotes: Hal's Apr 21, Lu's Apr 6 (within 7 days of the past one).
-- Mo's old install gets a day on Apr 4, before his quote was sent: still the old install's.
select pg_temp.put('brq', '93000002', 'K-105', '2027-04-21T12:00:00Z', 'Hal Sample', '(555) 010-0205', '280 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.put('brq', '93000043', 'K-109', '2027-04-06T12:00:00Z', 'Lu Sample', '(555) 010-0209', '288 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.put('brq', '93000052', 'K-110', '2027-04-04T12:00:00Z', 'Mo Sample', '(555) 010-0210', '290 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.import('brq');
do $$ declare j jobs; begin
  j := pg_temp.job('brq', '93000002');
  assert j.id = current_setting('br.hal')::uuid and j.scheduled_start = '2027-04-21' and j.scheduled_days = 1,
    'Hal''s install joins his signed job: ' || row_to_json(j)::text;
  assert pg_temp.job_of('brq', '93000001') = current_setting('br.hal_old')::uuid, 'the past job keeps its booking';
  j := pg_temp.job('brq', '93000043');
  assert j.id = current_setting('br.lu')::uuid and j.scheduled_start = '2027-04-06' and j.scheduled_days = 1,
    'Lu''s install, 5 days after the past one, joins his signed job: ' || row_to_json(j)::text;
  j := (select x from jobs x where x.id = current_setting('br.lu_old')::uuid);
  assert j.quote_id is null and j.status = 'scheduled' and j.scheduled_start = '2027-04-01' and j.scheduled_days = 2,
    'the past job keeps its two days: ' || row_to_json(j)::text;
  assert pg_temp.job_of('brq', '93000052') = current_setting('br.mo_old')::uuid
     and (select scheduled_start from jobs where id = current_setting('br.mo')::uuid) is null,
    'a day booked before the quote was sent stays with the old install; the signed job still waits';
  assert cardinality(pg_temp.jobs_of('brq')) = 8, 'eight jobs: two each at 280, 288 and 290, one each at 282, 284 and 286';
  assert pg_temp.quotes_md5() = current_setting('br.quotes'), 'the import writes no quote';
end $$;
set role authenticated;
select pg_temp.as_crew(:'crewa');
do $$ begin
  assert (select count(*) from crew_booked_job_view where street = '280 Example Rd' and scheduled_start = '2027-04-21' and signed) = 1,
    'crew A goes to 280 on Apr 21 with the signed job';
  assert (select count(*) from crew_booked_job_view where street = '288 Example Rd' and scheduled_start = '2027-04-06' and signed) = 1,
    'and to 288 on Apr 6';
end $$;
reset role;
select pg_temp.as_crew('');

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

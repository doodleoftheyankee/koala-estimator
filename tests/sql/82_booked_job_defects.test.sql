-- Booked installs are jobs (20261205000001_booked_jobs.sql): the scenarios two reviews of the first
-- design found wrong, each as it now goes, installs scheduled in ServiceMinder. Each section names
-- the defect it shows fixed. Every quotes row is the same, md5 for md5, across every import, link
-- and unlink (signing writes the quote as the sign route does, nothing more), and no function here
-- writes an appointment but the imports and the visit's empty-to-set estimate link. Made-up people,
-- 555 numbers and example streets only. Each section imports bookings of its own source (a
-- ServiceMinder download each), in March to May 2027, so no other file's appointments are in its
-- window.

\set office '00000000-0000-0000-0000-0000000008f2'
\set crewa  '00000000-0000-0000-0000-0000000008f4'
\set crewb  '00000000-0000-0000-0000-0000000008f5'
\set est    '00000000-0000-0000-0000-0000000008f6'

insert into auth.users (id) values (:'office'), (:'crewa'), (:'crewb'), (:'est');
insert into profiles (id, role, full_name) values
  (:'office', 'office', 'Office BD'), (:'crewa', 'crew', 'Crew Lead BD-A'), (:'crewb', 'crew', 'Crew Lead BD-B'), (:'est', 'estimator', 'Estimator BD');
insert into crews (id, name, size, blended_hourly_cost) values
  ('a8200000-0000-0000-0000-000000000001', 'Crew BD-A', 2, 35),
  ('a8200000-0000-0000-0000-000000000002', 'Crew BD-B', 2, 35);
insert into crew_members (crew_id, profile_id, is_lead) values
  ('a8200000-0000-0000-0000-000000000001', :'crewa', true),
  ('a8200000-0000-0000-0000-000000000002', :'crewb', true);
-- Installs are scheduled in ServiceMinder in this file.
insert into app_settings (key, value) values ('schedule.source', '"serviceminder"')
on conflict (key) do update set value = excluded.value;

-- The hard rule's proof: every quotes row, as one md5.
create function pg_temp.quotes_md5() returns text language sql as $$
  select md5(coalesce(string_agg(row_to_json(q)::text, ',' order by q.id), '')) from quotes q
$$;
-- Every appointment but its import id (the import writes that on every row it reads) and its row id
-- (a new row gets a new one each time), by the booking's own key.
create function pg_temp.appts_md5_but_import() returns text language sql as $$
  select md5(coalesce(string_agg((row_to_json(a)::jsonb - 'last_import_id' - 'id')::text, ',' order by a.source, a.external_id), ''))
    from appointments a
$$;

-- A ServiceMinder download, as the import page builds it: its rows in the file's order (seq), the
-- window the file covers; every row of the source is imported each time (a row left out is removed).
-- Its jobs are made when the import commits (each call is a statement of its own).
create temp table bd_file (src text not null, ext text not null, seq serial, r jsonb not null, primary key (src, ext));
create function pg_temp.put(p_src text, p_ext text, p_contact text, p_starts text, p_name text, p_phone text, p_street text,
                            p_crew text, p_extra jsonb default '{}', p_service text default 'Residential Retrofit')
returns void language sql as $$
  insert into bd_file (src, ext, r) values (p_src, p_ext, jsonb_build_object(
    'external_id', p_ext, 'external_contact_id', p_contact, 'service', p_service, 'kind', 'install',
    'starts_at', p_starts, 'duration_minutes', 480, 'duration_text', '8 hours', 'timeframe', '7:00 AM - 7:30 AM',
    'customer_name', p_name, 'email', null, 'phone', p_phone, 'street', p_street, 'street2', null,
    'city', 'Newark', 'state', 'DE', 'zip', '19713', 'parts', '["Air Sealing"]'::jsonb,
    'crew_parts', '["Air Sealing"]'::jsonb, 'agent_name', 'Agent Example', 'additional_agents', '[]'::jsonb,
    'assigned_profile_id', null, 'crew_id', p_crew, 'notes', null, 'flash_message', null, 'constraints_text', null,
    'custom_fields', '{}'::jsonb) || p_extra)
  on conflict (src, ext) do update set r = excluded.r
$$;
-- An estimate visit (ServiceMinder's evaluation) of a contact, at a street.
create function pg_temp.visit(p_src text, p_ext text, p_contact text, p_starts text, p_name text, p_phone text, p_street text,
                              p_extra jsonb default '{}') returns void language sql as $$
  select pg_temp.put(p_src, p_ext, p_contact, p_starts, p_name, p_phone, p_street, null,
                     jsonb_build_object('kind', 'estimate', 'service', 'Home Evaluation', 'duration_minutes', 60) || p_extra, 'Home Evaluation')
$$;
create function pg_temp.import(p_src text, p_from text default '2027-03-01', p_to text default '2027-05-31') returns jsonb language sql as $$
  select appointments_apply_import(
    jsonb_build_object('source', p_src, 'filename', p_src || '.csv', 'window_start', p_from, 'window_end', p_to, 'tz', 'America/New_York'),
    coalesce((select jsonb_agg(r order by seq) from bd_file where src = p_src), '[]'))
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
-- The jobs a source's bookings are on (cancelled ones too).
create function pg_temp.jobs_of(p_src text) returns uuid[] language sql security definer as $$
  select coalesce(array_agg(distinct b.job_id), '{}') from public.job_bookings b join public.appointments a on a.id = b.appointment_id where a.source = p_src
$$;
grant execute on function pg_temp.job_of(text, text), pg_temp.appt(text, text), pg_temp.jobs_of(text) to authenticated;
-- How many job cards a crew's phone lists for a source's houses: each job it reads (booked or
-- signed) once, scheduled or in progress (what the crew app shows as to do).
create function pg_temp.crew_cards(p_src text) returns int language sql as $$
  select count(distinct x.job_id)::int
    from (select v.job_id from crew_booked_job_view v where v.status in ('scheduled', 'in_progress')
          union all
          select v.job_id from crew_job_view v where v.status in ('scheduled', 'in_progress')) x
   where x.job_id = any (pg_temp.jobs_of(p_src))
$$;
create function pg_temp.as_who(p_who text) returns void language sql as $$
  select set_config('request.jwt.claim.sub', p_who, false)
$$;
-- A Koala quote sent to a customer for a house (ZIP 19713): customer, property, estimate (crew A,
-- one area: the crew reads its signed scope) and quote n (2 crew days, $5,000), sent at p_sent
-- (Mar 1, 2027 by default).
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
          ('b8200000-0000-0000-0000-0000000001' || k)::uuid, '00000000-0000-0000-0000-0000000008f6', 'sent',
          (select id from coefficient_sets where status = 'active'), '{}', 'bd-' || k, 'a8200000-0000-0000-0000-000000000001');
  insert into estimate_areas (id, estimate_id, name, job_type, sqft)
  values (('a8300000-0000-0000-0000-0000000000' || k)::uuid, ('e8200000-0000-0000-0000-0000000000' || k)::uuid, 'Main attic', 'attic', 900);
  insert into quotes (id, estimate_id, version, status, pdf_path, pdf_sha256, snapshot, public_token_hash, expires_at, sent_by, sent_at)
  values (('f8200000-0000-0000-0000-0000000000' || k)::uuid, ('e8200000-0000-0000-0000-0000000000' || k)::uuid, 1, 'sent', 'x/v1.pdf',
          'sha-bd-' || k, '{"options": [{"tier": "better", "crewDays": 2, "price": 5000}]}', 'bd-token-' || k, p_sent + interval '30 days',
          '00000000-0000-0000-0000-0000000008f6', p_sent);
  return ('f8200000-0000-0000-0000-0000000000' || k)::uuid;
end $$;
create function pg_temp.estimate(n int) returns uuid language sql as $$
  select ('e8200000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid
$$;
create function pg_temp.qid(n int) returns uuid language sql as $$
  select ('f8200000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid
$$;
-- Quote n signed at p_at, as the sign route writes it. Returns the job it is on (null: it waits).
create function pg_temp.sign(n int, p_at timestamptz default '2027-03-02T15:00:00Z') returns uuid language plpgsql as $$
begin
  update quotes set status = 'signed', signed_tier = 'better', signed_price = 5000, signed_at = p_at, signer_name = 'Signer Sample'
   where id = pg_temp.qid(n);
  return (select id from jobs where quote_id = pg_temp.qid(n));
end $$;
-- The visit's estimate link, as link_appointment_estimate writes it (only while the visit has none).
create function pg_temp.link_visit(p_src text, p_ext text, n int) returns void language sql as $$
  update appointments set estimate_id = pg_temp.estimate(n) where id = pg_temp.appt(p_src, p_ext) and estimate_id is null
$$;
create function pg_temp.quote_job(n int) returns uuid language sql as $$
  select id from jobs where quote_id = pg_temp.qid(n) and status <> 'cancelled'
$$;
grant execute on function pg_temp.estimate(int), pg_temp.qid(int) to authenticated;

select set_config('bd.quotes', pg_temp.quotes_md5(), false);

-- ---------------------------------------------------------------------------
-- R1 "One multi-day install becomes 2 or 3 jobs (cards) for one house; the result depends on file
-- order and differs from the backfill". One install, one job, whatever the order: the download
-- lists rows by ServiceMinder Id, and an import puts them on jobs when it commits, oldest first.
-- ---------------------------------------------------------------------------
-- 3 Example Rd: Mon Mar 1, Tue Mar 2 and Fri Mar 5, the Tuesday booked last (Mon, Fri, Tue).
select pg_temp.put('d0a', '80000001', 'K-01', '2027-03-01T12:00:00Z', 'Alex Sample 1', '555-010-0101', '3 Example Rd', 'a8200000-0000-0000-0000-000000000002');
select pg_temp.put('d0a', '80000002', 'K-01', '2027-03-05T12:00:00Z', 'Alex Sample 1', '555-010-0101', '3 Example Rd', 'a8200000-0000-0000-0000-000000000002');
select pg_temp.put('d0a', '80000003', 'K-01', '2027-03-02T12:00:00Z', 'Alex Sample 1', '555-010-0101', '3 Example Rd', 'a8200000-0000-0000-0000-000000000002');
-- 5 Example Rd: a 2-day install over a holiday, Thu Mar 25 and Mon Mar 29 (4 days apart).
select pg_temp.put('d0a', '80000004', 'K-02', '2027-03-25T12:00:00Z', 'Alex Sample 2', '555-010-0102', '5 Example Rd', 'a8200000-0000-0000-0000-000000000002');
select pg_temp.put('d0a', '80000005', 'K-02', '2027-03-29T12:00:00Z', 'Alex Sample 2', '555-010-0102', '5 Example Rd', 'a8200000-0000-0000-0000-000000000002');
-- 7 Example Rd: days 8 days apart (Apr 1, Apr 9) and one between them (Apr 5), listed last.
select pg_temp.put('d0a', '80000006', 'K-03', '2027-04-01T12:00:00Z', 'Alex Sample 3', '555-010-0103', '7 Example Rd', 'a8200000-0000-0000-0000-000000000002');
select pg_temp.put('d0a', '80000007', 'K-03', '2027-04-09T12:00:00Z', 'Alex Sample 3', '555-010-0103', '7 Example Rd', 'a8200000-0000-0000-0000-000000000002');
select pg_temp.put('d0a', '80000008', 'K-03', '2027-04-05T12:00:00Z', 'Alex Sample 3', '555-010-0103', '7 Example Rd', 'a8200000-0000-0000-0000-000000000002');
select pg_temp.import('d0a');
do $$
declare j jobs;
begin
  j := pg_temp.job('d0a', '80000001');
  assert pg_temp.job_of('d0a', '80000002') = j.id and pg_temp.job_of('d0a', '80000003') = j.id, '3 Example Rd: Mon, Fri and Tue are one job';
  assert j.scheduled_start = '2027-03-01' and j.scheduled_days = 3, 'its first day and its three days: ' || row_to_json(j)::text;
  assert pg_temp.job_of('d0a', '80000004') = pg_temp.job_of('d0a', '80000005'), '5 Example Rd: Thu and the Monday after the holiday are one job';
  assert pg_temp.job_of('d0a', '80000006') = pg_temp.job_of('d0a', '80000007') and pg_temp.job_of('d0a', '80000008') = pg_temp.job_of('d0a', '80000006'),
    '7 Example Rd: the day between joins the days 8 days apart into one job, in the same import';
  assert cardinality(pg_temp.jobs_of('d0a')) = 3, 'three houses, three jobs';
end $$;
-- Crew B has one card for each house.
set role authenticated;
select pg_temp.as_who(:'crewb');
do $$ begin
  assert pg_temp.crew_cards('d0a') = 3, 'crew B: three cards, one per house';
end $$;
reset role;
select pg_temp.as_who('');
-- The same file imported again changes nothing.
select set_config('bd.d0a_jobs', array_to_string(pg_temp.jobs_of('d0a'), ','), false);
select pg_temp.import('d0a');
do $$ begin
  assert array_to_string(pg_temp.jobs_of('d0a'), ',') = current_setting('bd.d0a_jobs'), 'the same file again: the same jobs';
end $$;
-- The same bookings in the other order, and the same file put on jobs at once, as the migration's
-- backfill does (the trigger off during the import): the same jobs.
insert into bd_file (src, ext, r)
select 'd0b', ext, r || jsonb_build_object('customer_name', (r->>'customer_name') || 'b') from bd_file where src = 'd0a' order by ext desc;
insert into bd_file (src, ext, r)
select 'd0c', ext, r from bd_file where src = 'd0a' order by seq;
select pg_temp.import('d0b');
alter table appointments disable trigger appointments_booked_job;
select pg_temp.import('d0c');
alter table appointments enable trigger appointments_booked_job;
select sync_booked_jobs();
do $$
declare s text;
begin
  foreach s in array array['d0b', 'd0c'] loop
    assert cardinality(pg_temp.jobs_of(s)) = 3, s || ': three jobs';
    assert pg_temp.job_of(s, '80000001') = pg_temp.job_of(s, '80000003') and pg_temp.job_of(s, '80000002') = pg_temp.job_of(s, '80000001'), s || ': 3 Example Rd one job';
    assert pg_temp.job_of(s, '80000006') = pg_temp.job_of(s, '80000008') and pg_temp.job_of(s, '80000007') = pg_temp.job_of(s, '80000006'), s || ': 7 Example Rd one job';
    assert (pg_temp.job(s, '80000001')).scheduled_days = 3, s || ': three days';
  end loop;
end $$;
-- A day booked in a later download joins the days already booked: Mon + Fri, then the Tuesday.
select pg_temp.put('d0d', '80000011', 'K-04', '2027-04-12T12:00:00Z', 'Alex Sample 4', '555-010-0104', '9 Example Rd', 'a8200000-0000-0000-0000-000000000002');
select pg_temp.put('d0d', '80000012', 'K-04', '2027-04-16T12:00:00Z', 'Alex Sample 4', '555-010-0104', '9 Example Rd', 'a8200000-0000-0000-0000-000000000002');
select pg_temp.import('d0d');
select pg_temp.put('d0d', '80000013', 'K-04', '2027-04-13T12:00:00Z', 'Alex Sample 4', '555-010-0104', '9 Example Rd', 'a8200000-0000-0000-0000-000000000002');
select pg_temp.import('d0d');
do $$ begin
  assert cardinality(pg_temp.jobs_of('d0d')) = 1 and (pg_temp.job('d0d', '80000011')).scheduled_days = 3, 'the Tuesday booked later joins: one job of three days';
  assert pg_temp.quotes_md5() = current_setting('bd.quotes'), 'no quote changed';
end $$;
\echo '  ok R1 one multi-day install is one job, whatever the order'

-- ---------------------------------------------------------------------------
-- R1 "A quote for one house joins a booking at another house that shares the phone or email
-- (landlord or family)". A quote goes on a booked job by itself only through its estimate's visit
-- of the same ServiceMinder contact at the same house: a landlord's other house, or a family's
-- shared email, is at most a suggestion the office sees.
-- ---------------------------------------------------------------------------
-- Quinn (contact K-11) owns 40 and 42 Example Rd, one phone. The visit was at 40, and the estimate
-- made from it is signed; ServiceMinder books an install at 42 only (Quinn's rental). In both orders.
select pg_temp.quote(11, 'Quinn', 'Sample', '(555) 010-0141', null, '40 Example Rd');
select pg_temp.quote(12, 'Quinn', 'Sample', '(555) 010-0141', null, '40 Example Rd');
select pg_temp.visit('d1a', '81100001', 'K-11', '2027-03-08T15:00:00Z', 'Quinn Sample', '555-010-0141', '40 Example Rd');
select pg_temp.visit('d1b', '81100011', 'K-12', '2027-03-08T15:00:00Z', 'Quinn Sample', '555-010-0141', '40 Example Rd');
select pg_temp.import('d1a');
select pg_temp.import('d1b');
select pg_temp.link_visit('d1a', '81100001', 11);
select pg_temp.link_visit('d1b', '81100011', 12);
-- (a) Signed, then the install at 42 is booked.
select pg_temp.sign(11);
select pg_temp.put('d1a', '81100002', 'K-11', '2027-03-29T12:00:00Z', 'Quinn Sample', '555-010-0141', '42 Example Rd', 'a8200000-0000-0000-0000-000000000002');
select pg_temp.import('d1a');
-- (b) The install at 42 is booked, then the quote is signed.
select pg_temp.put('d1b', '81100012', 'K-12', '2027-03-29T12:00:00Z', 'Quinn Sample', '555-010-0141', '42 Example Rd', 'a8200000-0000-0000-0000-000000000002');
select pg_temp.import('d1b');
select pg_temp.sign(12);
-- Chris (quote for 60 Example Rd) and Pat (booked at 62 Example Rd) share only an email.
select pg_temp.quote(13, 'Chris', 'Sample', '(555) 010-0143', 'family@example.com', '60 Example Rd');
select pg_temp.sign(13);
select pg_temp.put('d1c', '81100021', 'K-13', '2027-03-30T12:00:00Z', 'Pat Sample', '555-010-0144', '62 Example Rd', 'a8200000-0000-0000-0000-000000000002',
                   '{"email": "Family@Example.com"}');
select pg_temp.import('d1c');
do $$
declare s text;
begin
  foreach s in array array['d1a', 'd1b', 'd1c'] loop
    assert cardinality(pg_temp.jobs_of(s)) = 1, s || ': the install at the other house is one job';
    assert (pg_temp.job(s, case s when 'd1a' then '81100002' when 'd1b' then '81100012' else '81100021' end)).quote_id is null,
      s || ': the other house''s job takes no quote';
  end loop;
  assert pg_temp.quote_job(11) is null and pg_temp.quote_job(12) is null and pg_temp.quote_job(13) is null,
    'each quote waits for its own booking: no job for 40 or 60 Example Rd';
  assert (pg_temp.job('d1a', '81100002')).scheduled_start = '2027-03-29', '42 is booked on its own day';
end $$;
-- Crew B has the booked house on its booked day, and never a quoted house.
set role authenticated;
select pg_temp.as_who(:'crewb');
do $$ begin
  assert (select string_agg(street || '@' || scheduled_start, ',' order by street) from crew_booked_job_view
           where job_id = any (pg_temp.jobs_of('d1a') || pg_temp.jobs_of('d1b') || pg_temp.jobs_of('d1c'))) =
         '42 Example Rd@2027-03-29,42 Example Rd@2027-03-29,62 Example Rd@2027-03-30', 'crew B: the booked houses only';
  assert not exists (select 1 from crew_job_view where street in ('40 Example Rd', '60 Example Rd')), 'never a quoted house on a crew phone';
end $$;
reset role;
select pg_temp.as_who('');
\echo '  ok R1 a landlord''s or a family''s other house never takes the quote'

-- ---------------------------------------------------------------------------
-- R1 "A signed job the office dated and the crew started before the weekly download gets a second
-- job when its booking is imported". Signing makes no job: there is nothing for the office to date
-- or a crew to start. The download's booking is the house's one job, and the quote goes on it.
-- ---------------------------------------------------------------------------
-- Sam (contact K-21) at 26 Example Rd: the visit, the estimate made from it, signed on Mar 2.
select pg_temp.quote(21, 'Sam', 'Sample', '(555) 010-0121', null, '26 Example Rd');
select pg_temp.visit('d2', '82100001', 'K-21', '2027-03-01T15:00:00Z', 'Sam Sample', '555-010-0121', '26 Example Rd');
select pg_temp.import('d2');
select pg_temp.link_visit('d2', '82100001', 21);
select set_config('bd.d2_jobs', (select count(*)::text from jobs), false);
do $$ begin
  assert pg_temp.sign(21) is null, 'signed: no job (it waits for its booking)';
  assert (select count(*) from jobs)::text = current_setting('bd.d2_jobs'), 'no job at all';
end $$;
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ begin
  assert not exists (select 1 from crew_job_view where street = '26 Example Rd'), 'no crew sees anything for 26 Example Rd yet';
end $$;
reset role;
select pg_temp.as_who('');
-- The weekly download brings the install (crew A, Mar 9).
select pg_temp.put('d2', '82100002', 'K-21', '2027-03-09T12:00:00Z', 'Sam Sample', '555-010-0121', '26 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.import('d2');
do $$ declare j jobs := pg_temp.job('d2', '82100002'); begin
  assert cardinality(pg_temp.jobs_of('d2')) = 1, 'one job for the house';
  assert j.quote_id = pg_temp.qid(21) and j.scheduled_start = '2027-03-09' and j.crew_id = 'a8200000-0000-0000-0000-000000000001',
    'the booked job has the signed quote, on the booked day and crew: ' || row_to_json(j)::text;
  assert (select count(*) from jobs where estimate_id = pg_temp.estimate(21)) = 1, 'and is the only job with that estimate';
end $$;
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ begin
  assert pg_temp.crew_cards('d2') = 1, 'crew A: one card for 26 Example Rd';
  assert (select count(distinct job_id) from crew_job_view where street = '26 Example Rd') = 1, 'with the signed scope on it';
end $$;
reset role;
select pg_temp.as_who('');
\echo '  ok R1 a signed quote waits: the booking is the house''s one job'

-- ---------------------------------------------------------------------------
-- R1 "A booked job on non-consecutive days (Fri + Mon) is treated as consecutive". A job's days are
-- the days its bookings cover: the crew view names each (booking_days), and the crew app's day
-- logic and load list follow them (lib/jobs/loadList.test.ts).
-- ---------------------------------------------------------------------------
select pg_temp.put('d3', '83100001', 'K-31', '2027-03-12T12:00:00Z', 'Lee Sample', '555-010-0131', '14 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.put('d3', '83100002', 'K-31', '2027-03-15T12:00:00Z', 'Lee Sample', '555-010-0131', '14 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.import('d3');
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ declare v record; begin
  select * into v from crew_booked_job_view where job_id = pg_temp.job_of('d3', '83100001');
  assert v.scheduled_start = '2027-03-12' and v.scheduled_days = 2 and v.booking_days = array['2027-03-12', '2027-03-15']::date[],
    'Friday and Monday, not Friday and Saturday: ' || row_to_json(v)::text;
end $$;
reset role;
select pg_temp.as_who('');
\echo '  ok R1 a Friday and Monday job is on site Friday and Monday'

-- ---------------------------------------------------------------------------
-- R1 "A single ServiceMinder appointment of 'Duration 2 days' or '3 days' becomes a 1-day job;
-- joining it overwrites the signed quote's crew days". A booking covers as many days as it lasts,
-- and a quote linked to the job leaves its days to the bookings.
-- ---------------------------------------------------------------------------
select pg_temp.put('d4', '84100001', 'K-41', '2027-03-15T12:00:00Z', 'Max Sample', '555-010-0141', '16 Example Rd', 'a8200000-0000-0000-0000-000000000001',
                   '{"duration_minutes": 2880, "duration_text": "2 days"}');
select pg_temp.quote(41, 'Ana', 'Sample', '(555) 010-0142', null, '18 Example Rd');
select pg_temp.visit('d4', '84100010', 'K-42', '2027-03-02T15:00:00Z', 'Ana Sample', '555-010-0142', '18 Example Rd');
select pg_temp.put('d4', '84100002', 'K-42', '2027-03-16T12:00:00Z', 'Ana Sample', '555-010-0142', '18 Example Rd', 'a8200000-0000-0000-0000-000000000001',
                   '{"duration_minutes": 4320, "duration_text": "3 days"}');
select pg_temp.import('d4');
select pg_temp.link_visit('d4', '84100010', 41);
select pg_temp.sign(41);
do $$ declare j jobs; begin
  j := pg_temp.job('d4', '84100001');
  assert j.scheduled_start = '2027-03-15' and j.scheduled_days = 2, 'a "2 days" booking is a 2-day job: ' || row_to_json(j)::text;
  j := pg_temp.job('d4', '84100002');
  assert j.quote_id = pg_temp.qid(41) and j.scheduled_days = 3, 'a "3 days" booking with a quote of 2 crew days on it stays 3 days: ' || row_to_json(j)::text;
end $$;
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ begin
  assert (select booking_days from crew_booked_job_view where job_id = pg_temp.job_of('d4', '84100002'))
         = array['2027-03-16', '2027-03-17', '2027-03-18']::date[], 'the crew reads its three days';
end $$;
reset role;
select pg_temp.as_who('');
\echo '  ok R1 a booking lasting days is that many days, quote or not'

-- ---------------------------------------------------------------------------
-- R1 "Unlinking (or moving away) a signed job's last booking leaves that booking's date and crew on
-- the signed job: a phantom job on the crew phone". Bookings never leave their job, and a job is
-- its bookings: Unlink takes off the quote only, and the job keeps the booked house, day and crew.
-- ---------------------------------------------------------------------------
select pg_temp.quote(51, 'Vic', 'Sample', '(555) 010-0151', null, '30 Example Rd');
select pg_temp.sign(51);
select pg_temp.put('d5', '85100001', 'K-51', '2027-03-22T12:00:00Z', 'Wren Sample', '555-010-0152', '32 Example Rd', 'a8200000-0000-0000-0000-000000000002');
select pg_temp.import('d5');
select set_config('bd.d5_jobs', (select string_agg(id::text, ',' order by id) from jobs), false);
set role authenticated;
select pg_temp.as_who(:'office');
do $$ declare r jsonb; j jobs; begin
  -- The office links Vic's quote to the booking at 32 (the wrong house), then unlinks it.
  r := link_job_quote(pg_temp.job_of('d5', '85100001'), pg_temp.qid(51));
  r := unlink_job_quote(pg_temp.job_of('d5', '85100001'));
  j := pg_temp.job('d5', '85100001');
  assert j.quote_id is null and j.status = 'scheduled' and j.scheduled_start = '2027-03-22' and j.crew_id = 'a8200000-0000-0000-0000-000000000002',
    'the job keeps its booking''s day and crew: ' || row_to_json(j)::text;
  assert (select count(*) from jobs where estimate_id = pg_temp.estimate(51)) = 0, 'Vic''s quote is on no job: it waits again';
  assert (select count(*) from job_bookings where job_id = j.id) = 1, 'and the booking is still the job''s';
end $$;
select pg_temp.as_who(:'crewb');
do $$ begin
  assert pg_temp.crew_cards('d5') = 1 and not exists (select 1 from crew_job_view where street = '30 Example Rd'),
    'crew B: the booked house on its day, and no phantom job at 30 Example Rd';
end $$;
reset role;
select pg_temp.as_who('');
do $$ begin
  assert (select string_agg(id::text, ',' order by id) from jobs) = current_setting('bd.d5_jobs'), 'no job made or deleted by the link and unlink';
end $$;
\echo '  ok R1 unlinking leaves no phantom job'

-- ---------------------------------------------------------------------------
-- R1 "A return visit booked within 3 days of a completed install is absorbed into the completed
-- job". A completed job takes no new booking: the return visit is a job of its own, and the crew
-- has a card for it.
-- ---------------------------------------------------------------------------
select pg_temp.put('d6', '86100001', 'K-61', '2027-03-01T12:00:00Z', 'Lee Sample', '555-010-0161', '22 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.import('d6');
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ begin
  perform crew_set_job_status(pg_temp.job_of('d6', '86100001'), 'in_progress');
  perform crew_set_job_status(pg_temp.job_of('d6', '86100001'), 'completed');
end $$;
reset role;
select pg_temp.as_who('');
-- The office books a return visit on Mar 3, the same contact and service.
select pg_temp.put('d6', '86100002', 'K-61', '2027-03-03T12:00:00Z', 'Lee Sample', '555-010-0161', '22 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.import('d6');
do $$ declare j jobs := pg_temp.job('d6', '86100002'); begin
  assert j.id <> pg_temp.job_of('d6', '86100001'), 'the return visit is a job of its own';
  assert j.status = 'scheduled' and j.scheduled_start = '2027-03-03', 'scheduled on its day: ' || row_to_json(j)::text;
  assert (pg_temp.job('d6', '86100001')).status = 'completed' and (pg_temp.job('d6', '86100001')).booking_flag is null,
    'the completed job is left as it was';
end $$;
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ begin
  assert (select scheduled_start from crew_booked_job_view where job_id = pg_temp.job_of('d6', '86100002')) = '2027-03-03',
    'crew A has a card for the return visit on Mar 3';
end $$;
reset role;
select pg_temp.as_who('');
\echo '  ok R1 a return visit after a completed install is a job of its own'

-- ---------------------------------------------------------------------------
-- R1 "Signing does not join the customer's booked job after a cancel-then-rebook, or when an older
-- booked install was never marked done: two jobs for one house". (a) Robin's booking is cancelled,
-- Robin signs, then rebooks two days later under a new Id: the cancelled job comes back with the
-- rebooking and takes the quote, one job. (b) Morgan has a past install never marked done and an
-- install booked after the visit for new work: the quote goes on the new one.
-- ---------------------------------------------------------------------------
-- (a) Robin (K-71), 24 Example Rd: visit Mar 1, install Mar 16; the customer cancels.
select pg_temp.quote(71, 'Robin', 'Sample', '(555) 010-0171', null, '24 Example Rd');
select pg_temp.visit('d7a', '87100001', 'K-71', '2027-03-01T15:00:00Z', 'Robin Sample', '555-010-0171', '24 Example Rd');
select pg_temp.put('d7a', '87100002', 'K-71', '2027-03-16T12:00:00Z', 'Robin Sample', '555-010-0171', '24 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.import('d7a');
select pg_temp.link_visit('d7a', '87100001', 71);
select set_config('bd.robin', pg_temp.job_of('d7a', '87100002')::text, false);
delete from bd_file where src = 'd7a' and ext = '87100002';
select pg_temp.import('d7a');
do $$ begin
  assert (select status = 'cancelled' and cancelled_by_booking from jobs where id = current_setting('bd.robin')::uuid), 'cancelled in ServiceMinder: the job is cancelled';
  assert pg_temp.sign(71) is null, 'Robin signs while it is cancelled: the quote waits';
end $$;
select pg_temp.put('d7a', '87100003', 'K-71', '2027-03-18T12:00:00Z', 'Robin Sample', '555-010-0171', '24 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.import('d7a');
do $$ declare j jobs := pg_temp.job('d7a', '87100003'); begin
  assert j.id = current_setting('bd.robin')::uuid, 'the rebooking brings the same job back';
  assert j.status = 'scheduled' and j.scheduled_start = '2027-03-18' and j.quote_id = pg_temp.qid(71),
    'on the new day, with Robin''s quote: ' || row_to_json(j)::text;
  assert (select count(*) from jobs where id = any (pg_temp.jobs_of('d7a')) and status <> 'cancelled') = 1, 'one job for the house';
end $$;
-- (b) Morgan (K-72), 28 Example Rd: an install Mar 1 the office never marked done; a visit Mar 8 for
-- more work, its estimate signed Mar 9; the new install booked Mar 22.
select pg_temp.quote(72, 'Morgan', 'Sample', '(555) 010-0172', null, '28 Example Rd', '2027-03-08T18:00:00Z');
select pg_temp.put('d7b', '87200001', 'K-72', '2027-03-01T12:00:00Z', 'Morgan Sample', '555-010-0172', '28 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.visit('d7b', '87200002', 'K-72', '2027-03-08T15:00:00Z', 'Morgan Sample', '555-010-0172', '28 Example Rd');
select pg_temp.put('d7b', '87200003', 'K-72', '2027-03-22T12:00:00Z', 'Morgan Sample', '555-010-0172', '28 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.import('d7b');
select pg_temp.link_visit('d7b', '87200002', 72);
select pg_temp.sign(72, '2027-03-09T15:00:00Z');
do $$ begin
  assert (pg_temp.job('d7b', '87200003')).quote_id = pg_temp.qid(72), 'the quote goes on the install booked after the visit';
  assert (pg_temp.job('d7b', '87200001')).quote_id is null and (pg_temp.job('d7b', '87200001')).status = 'scheduled',
    'the past install never marked done is left as it was';
end $$;
\echo '  ok R1 cancel, sign, rebook: one job with the quote; a past install never takes new work'

-- ---------------------------------------------------------------------------
-- R1 "Once the office cancels a booked job it can never be reopened, and a later reschedule of the
-- same ServiceMinder booking disappears from the crew phone". The office may reopen a cancelled
-- job ServiceMinder still has booked, and a change to its booking in ServiceMinder reopens it.
-- ---------------------------------------------------------------------------
select pg_temp.put('d8', '88100001', 'K-81', '2027-04-14T12:00:00Z', 'Alex Sample 6', '555-010-0181', '36 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.put('d8', '88100002', 'K-82', '2027-04-15T12:00:00Z', 'Alex Sample 5', '555-010-0182', '38 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.import('d8');
set role authenticated;
select pg_temp.as_who(:'office');
do $$ declare r jsonb; begin
  -- Both customers call to cancel; the office cancels both jobs in Koala.
  r := crew_set_job_status(pg_temp.job_of('d8', '88100001'), 'cancelled');
  r := crew_set_job_status(pg_temp.job_of('d8', '88100002'), 'cancelled');
  -- Alex Sample 5 changes their mind: the office reopens the job here.
  r := crew_set_job_status(pg_temp.job_of('d8', '88100002'), 'scheduled');
  assert r->>'status' = 'scheduled', 'the office reopens a cancelled job ServiceMinder still has: ' || r::text;
end $$;
reset role;
select pg_temp.as_who('');
-- The same download again leaves the cancel; then Alex Sample 6 is rescheduled in ServiceMinder.
select pg_temp.import('d8');
do $$ begin
  assert (pg_temp.job('d8', '88100001')).status = 'cancelled', 'the same download leaves the office''s cancel alone';
end $$;
select pg_temp.put('d8', '88100001', 'K-81', '2027-04-16T12:00:00Z', 'Alex Sample 6', '555-010-0181', '36 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.import('d8');
do $$ declare j jobs := pg_temp.job('d8', '88100001'); begin
  assert j.status = 'scheduled' and j.scheduled_start = '2027-04-16', 'rescheduled in ServiceMinder: the job is back on the new day: ' || row_to_json(j)::text;
  assert (pg_temp.job('d8', '88100002')).status = 'scheduled' and (pg_temp.job('d8', '88100002')).scheduled_start = '2027-04-15', 'the reopened one on its day';
end $$;
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ begin
  assert pg_temp.crew_cards('d8') = 2, 'crew A has both installs again';
  assert (select scheduled_start from crew_booked_job_view where job_id = pg_temp.job_of('d8', '88100001')) = '2027-04-16', 'on the new day';
end $$;
reset role;
select pg_temp.as_who('');
\echo '  ok R1 a booked job the office cancelled can be reopened, and comes back when rescheduled'

-- ---------------------------------------------------------------------------
-- R2 "A house with an Address2 (or a street the estimator corrected) never joins its signed quote
-- to its booking, even when the visit is linked to the estimate". The chain compares the visit and
-- the install as ServiceMinder writes them both (street, Address2 and ZIP): the estimate's own
-- street ("34 Fictional Ave, Apt 2", or a typo fixed) does not matter. Another unit does not join.
-- ---------------------------------------------------------------------------
-- 34 Fictional Ave, Apt 2 (K-111): signed first, then booked. 36 Fictional Ave, Unit 4 (K-112):
-- booked first, then signed. 12 Exmaple Rd (K-113): ServiceMinder's typo, corrected on the estimate.
select pg_temp.quote(31, 'Sam', 'Placeholder', '(555) 010-0131', null, '34 Fictional Ave, Apt 2');
select pg_temp.quote(32, 'Ira', 'Placeholder', '(555) 010-0132', null, '36 Fictional Ave Unit 4');
select pg_temp.quote(33, 'Jo', 'Placeholder', '(555) 010-0133', null, '12 Example Rd');
select pg_temp.visit('d11', '81110001', 'K-111', '2027-03-02T15:00:00Z', 'Sam Placeholder', '555-010-0131', '34 Fictional Ave', '{"street2": "Apt 2"}');
select pg_temp.visit('d11', '81110002', 'K-112', '2027-03-02T16:00:00Z', 'Ira Placeholder', '555-010-0132', '36 Fictional Ave', '{"street2": "Unit 4"}');
select pg_temp.visit('d11', '81110003', 'K-113', '2027-03-02T17:00:00Z', 'Jo Placeholder', '555-010-0133', '12 Exmaple Rd');
select pg_temp.put('d11', '81110012', 'K-112', '2027-03-15T12:00:00Z', 'Ira Placeholder', '555-010-0132', '36 Fictional Ave', 'a8200000-0000-0000-0000-000000000001', '{"street2": "Unit 4"}');
select pg_temp.import('d11');
select pg_temp.link_visit('d11', '81110001', 31);
select pg_temp.link_visit('d11', '81110002', 32);
select pg_temp.link_visit('d11', '81110003', 33);
select pg_temp.sign(31);
select pg_temp.sign(32);
select pg_temp.sign(33);
select pg_temp.put('d11', '81110011', 'K-111', '2027-03-14T12:00:00Z', 'Sam Placeholder', '555-010-0131', '34 Fictional Ave', 'a8200000-0000-0000-0000-000000000001', '{"street2": "Apt 2"}');
select pg_temp.put('d11', '81110013', 'K-113', '2027-03-16T12:00:00Z', 'Jo Placeholder', '555-010-0133', '12 Exmaple Rd', 'a8200000-0000-0000-0000-000000000001');
-- The same contact's other unit at 34 is booked too (another tenant's job): never Sam's quote.
select pg_temp.put('d11', '81110014', 'K-111', '2027-03-21T12:00:00Z', 'Sam Placeholder', '555-010-0131', '34 Fictional Ave', 'a8200000-0000-0000-0000-000000000001', '{"street2": "Apt 3"}');
select pg_temp.import('d11');
do $$ begin
  assert (pg_temp.job('d11', '81110011')).quote_id = pg_temp.qid(31), 'Apt 2: the install takes the quote (signed first)';
  assert (pg_temp.job('d11', '81110012')).quote_id = pg_temp.qid(32), 'Unit 4: the install booked first takes it when signed';
  assert (pg_temp.job('d11', '81110013')).quote_id = pg_temp.qid(33), 'the typo ServiceMinder kept: the install still takes the corrected estimate''s quote';
  assert (pg_temp.job('d11', '81110014')).quote_id is null, 'Apt 3, the other unit: no quote';
  assert (select count(*) from jobs where quote_id in (pg_temp.qid(31), pg_temp.qid(32), pg_temp.qid(33))) = 3, 'one job per quote';
end $$;
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ begin
  assert pg_temp.crew_cards('d11') = 4, 'crew A: one card per booked house or unit, four';
  assert (select count(distinct job_id) from crew_job_view where job_id = any (pg_temp.jobs_of('d11'))) = 3, 'three with their signed scope';
end $$;
reset role;
select pg_temp.as_who('');
\echo '  ok R2 a unit''s Address2 or a corrected street still joins through the visit'

-- ---------------------------------------------------------------------------
-- R2 "A signed job whose ServiceMinder booking is cancelled and rebooked as a new appointment more
-- than 7 days later gets a second job; once the office re-dates the flagged job, the crew has two
-- cards". The cancelled job is cancelled (no crew card, no date to type); the rebooking is a job of
-- its own, and the quote moves onto it with the visit's chain. One card for the house.
-- ---------------------------------------------------------------------------
select pg_temp.quote(34, 'Ari', 'Sample', '(555) 010-0134', null, '50 Example Rd');
select pg_temp.visit('d12', '81200001', 'K-121', '2027-03-01T15:00:00Z', 'Ari Sample', '555-010-0134', '50 Example Rd');
select pg_temp.put('d12', '81200002', 'K-121', '2027-04-05T12:00:00Z', 'Ari Sample', '555-010-0134', '50 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.import('d12');
select pg_temp.link_visit('d12', '81200001', 34);
select pg_temp.sign(34);
select set_config('bd.ari_first', pg_temp.job_of('d12', '81200002')::text, false);
do $$ begin
  assert (pg_temp.job('d12', '81200002')).quote_id = pg_temp.qid(34), 'signed: the quote is on the booked job';
end $$;
-- The customer cancels: the next download no longer has the booking.
delete from bd_file where src = 'd12' and ext = '81200002';
select pg_temp.import('d12');
do $$ declare j jobs := pg_temp.job('d12', '81200002'); begin
  assert j.status = 'cancelled' and j.cancelled_by_booking, 'cancelled with its booking: ' || row_to_json(j)::text;
end $$;
-- The office types the new date on the cancelled job, as the old design's flag asked: it stays
-- cancelled (only a booking still booked reopens a job), so no crew sees it.
set role authenticated;
select pg_temp.as_who(:'office');
update jobs set scheduled_start = '2027-04-19' where id = current_setting('bd.ari_first')::uuid;
do $$ declare ok boolean := false; begin
  begin
    perform crew_set_job_status(current_setting('bd.ari_first')::uuid, 'scheduled');
  exception when invalid_parameter_value then ok := true;
  end;
  assert ok, 'a job whose booking is gone cannot be reopened by hand';
end $$;
reset role;
select pg_temp.as_who('');
-- Booked again 14 days later as a new appointment.
select pg_temp.put('d12', '81200003', 'K-121', '2027-04-19T12:00:00Z', 'Ari Sample', '555-010-0134', '50 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.import('d12');
do $$ declare j jobs := pg_temp.job('d12', '81200003'); begin
  assert j.id <> current_setting('bd.ari_first')::uuid, 'the rebooking is a job of its own';
  assert j.quote_id = pg_temp.qid(34) and j.scheduled_start = '2027-04-19', 'and the quote moved onto it: ' || row_to_json(j)::text;
  assert (select quote_id from jobs where id = current_setting('bd.ari_first')::uuid) is null
     and (select status from jobs where id = current_setting('bd.ari_first')::uuid) = 'cancelled', 'the cancelled job let it go, still cancelled';
end $$;
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ begin
  assert pg_temp.crew_cards('d12') = 1, 'crew A: one card for 50 Example Rd';
end $$;
reset role;
select pg_temp.as_who('');
\echo '  ok R2 cancelled and rebooked two weeks later: one card, the quote on the new booking'

-- ---------------------------------------------------------------------------
-- R2 "Customer cancels a booked install, then signs the Koala quote, then rebooks: rule (i) reopens
-- the cancelled booked job and ignores the signed job, leaving two jobs for one house". Signing
-- makes no job, so there is no second one: the rebooking (5 days after the cancelled day) reopens
-- the house's job, and the quote goes on it. The other order (cancel, rebook, sign) gives the same.
-- ---------------------------------------------------------------------------
select pg_temp.quote(35, 'Hale', 'Sample', '(555) 010-0135', null, '60 Example Rd');
select pg_temp.quote(36, 'Bo', 'Sample', '(555) 010-0136', null, '62 Example Rd');
select pg_temp.visit('d13', '81300001', 'K-131', '2027-03-01T15:00:00Z', 'Hale Sample', '555-010-0135', '60 Example Rd');
select pg_temp.visit('d13', '81300011', 'K-132', '2027-03-01T16:00:00Z', 'Bo Sample', '555-010-0136', '62 Example Rd');
select pg_temp.put('d13', '81300002', 'K-131', '2027-04-07T12:00:00Z', 'Hale Sample', '555-010-0135', '60 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.put('d13', '81300012', 'K-132', '2027-04-07T12:00:00Z', 'Bo Sample', '555-010-0136', '62 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.import('d13');
select pg_temp.link_visit('d13', '81300001', 35);
select pg_temp.link_visit('d13', '81300011', 36);
-- Both cancel.
delete from bd_file where src = 'd13' and ext in ('81300002', '81300012');
select pg_temp.import('d13');
-- Hale: signs, then rebooks Apr 12. Bo: rebooks Apr 12, then signs.
select pg_temp.sign(35);
select pg_temp.put('d13', '81300003', 'K-131', '2027-04-12T12:00:00Z', 'Hale Sample', '555-010-0135', '60 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.put('d13', '81300013', 'K-132', '2027-04-12T12:00:00Z', 'Bo Sample', '555-010-0136', '62 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.import('d13');
select pg_temp.sign(36);
do $$
declare r record;
begin
  for r in select * from (values ('81300002', '81300003', 35), ('81300012', '81300013', 36)) v(old_ext, new_ext, n) loop
    assert pg_temp.job_of('d13', r.old_ext) = pg_temp.job_of('d13', r.new_ext), r.n || ': the rebooking reopens the house''s job';
    assert (pg_temp.job('d13', r.new_ext)).status = 'scheduled' and (pg_temp.job('d13', r.new_ext)).scheduled_start = '2027-04-12'
       and (pg_temp.job('d13', r.new_ext)).quote_id = pg_temp.qid(r.n), r.n || ': on the new day, with the quote';
    assert (select count(*) from jobs where estimate_id = pg_temp.estimate(r.n)) = 1, r.n || ': one job';
  end loop;
end $$;
\echo '  ok R2 cancel, sign, rebook (and cancel, rebook, sign): one job with the quote'

-- ---------------------------------------------------------------------------
-- R2 "A customer who signs after the crew pressed Start on their booked install gets a second,
-- dateless signed job, and the office cannot link the two". Signing makes no job: with the visit's
-- chain the quote goes on the started job by itself; without it, the office links it there. The
-- crew's job, its actuals and its card stay as they are.
-- ---------------------------------------------------------------------------
-- Pat (K-141): visited, the estimate linked to the visit. Di (K-142): a quote written at the door
-- on install morning (no visit).
select pg_temp.quote(37, 'Pat', 'Sample', '(555) 010-0137', null, '70 Example Rd');
select pg_temp.quote(38, 'Di', 'Sample', '(555) 010-0138', null, '72 Example Rd', '2027-04-12T13:00:00Z');
select pg_temp.visit('d14', '81400001', 'K-141', '2027-03-01T15:00:00Z', 'Pat Sample', '555-010-0137', '70 Example Rd');
select pg_temp.put('d14', '81400002', 'K-141', '2027-04-12T12:00:00Z', 'Pat Sample', '555-010-0137', '70 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.put('d14', '81400003', 'K-142', '2027-04-12T12:00:00Z', 'Di Sample', '555-010-0138', '72 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.import('d14');
select pg_temp.link_visit('d14', '81400001', 37);
select set_config('bd.d14_jobs', (select string_agg(id::text, ',' order by id) from jobs), false);
-- Crew A starts both and logs Di's whole-job hours.
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ declare r jsonb; begin
  perform crew_set_job_status(pg_temp.job_of('d14', '81400002'), 'in_progress');
  perform crew_set_job_status(pg_temp.job_of('d14', '81400003'), 'in_progress');
  r := sync_job_actuals('d8200000-0000-0000-0000-000000000141', pg_temp.job_of('d14', '81400003'), jsonb_build_array(
    jsonb_build_object('id', 'ad820000-0000-0000-0000-000000000141', 'area_id', null, 'product', null,
      'actual_hours', 9, 'actual_drive_minutes', 15, 'actual_days', 1, 'actual_crew_size', 2, 'base_row_version', null)));
  assert r->>'status' = 'applied', 'Di''s whole-job hours: ' || r::text;
end $$;
reset role;
select pg_temp.as_who('');
-- Both customers sign that afternoon.
select pg_temp.sign(37, '2027-04-12T19:00:00Z');
select pg_temp.sign(38, '2027-04-12T19:00:00Z');
do $$ begin
  assert (pg_temp.job('d14', '81400002')).quote_id = pg_temp.qid(37) and (pg_temp.job('d14', '81400002')).status = 'in_progress',
    'Pat''s started job takes the quote through the visit, still in progress';
  assert (pg_temp.job('d14', '81400003')).quote_id is null and pg_temp.quote_job(38) is null, 'Di''s quote (no visit) waits for the office';
  assert (select string_agg(id::text, ',' order by id) from jobs) = current_setting('bd.d14_jobs'), 'no second job for either house';
end $$;
-- The office links Di's quote to the started job.
set role authenticated;
select pg_temp.as_who(:'office');
do $$ declare r jsonb; begin
  r := link_job_quote(pg_temp.job_of('d14', '81400003'), pg_temp.qid(38));
  assert (pg_temp.job('d14', '81400003')).quote_id = pg_temp.qid(38) and (pg_temp.job('d14', '81400003')).revenue = 5000,
    'the started job has Di''s quote and price: ' || r::text;
end $$;
reset role;
select pg_temp.as_who('');
do $$ begin
  assert (select count(*) from job_actuals where job_id = pg_temp.job_of('d14', '81400003') and actual_hours = 9) = 1, 'the crew''s hours are still on it';
  assert (select string_agg(id::text, ',' order by id) from jobs) = current_setting('bd.d14_jobs'), 'still no job made or deleted';
end $$;
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ begin
  assert pg_temp.crew_cards('d14') = 2, 'crew A: one card per house';
end $$;
reset role;
select pg_temp.as_who('');
\echo '  ok R2 signed after the crew started: the quote goes on the started job, one job'

-- ---------------------------------------------------------------------------
-- R2 "With production's never-marked-done past installs, a new quote for the same house joins the
-- old past job; the real install booked later becomes a job with no quote". The chain only takes a
-- job that starts on the visit's day or later: the past install is not the new estimate's.
-- ---------------------------------------------------------------------------
-- Quinn (K-151), 80 Example Rd: an install Mar 1, done but never marked done; a visit Mar 2 for more
-- work, its estimate signed Mar 3; the new install booked Mar 22 in a later download.
select pg_temp.quote(39, 'Quinn', 'Sample', '(555) 010-0139', null, '80 Example Rd', '2027-03-02T20:00:00Z');
select pg_temp.put('d15', '81500001', 'K-151', '2027-03-01T12:00:00Z', 'Quinn Sample', '555-010-0139', '80 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.visit('d15', '81500002', 'K-151', '2027-03-02T15:00:00Z', 'Quinn Sample', '555-010-0139', '80 Example Rd');
select pg_temp.import('d15');
select pg_temp.link_visit('d15', '81500002', 39);
select pg_temp.sign(39, '2027-03-03T15:00:00Z');
do $$ begin
  assert (pg_temp.job('d15', '81500001')).quote_id is null and (pg_temp.job('d15', '81500001')).scheduled_start = '2027-03-01',
    'the past install never marked done does not take the new quote';
  assert pg_temp.quote_job(39) is null, 'the quote waits for its own booking';
end $$;
select pg_temp.put('d15', '81500003', 'K-151', '2027-03-22T12:00:00Z', 'Quinn Sample', '555-010-0139', '80 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.import('d15');
do $$ begin
  assert pg_temp.job_of('d15', '81500003') <> pg_temp.job_of('d15', '81500001'), 'the new install is a job of its own (three weeks on)';
  assert (pg_temp.job('d15', '81500003')).quote_id = pg_temp.qid(39), 'and takes the quote';
end $$;
\echo '  ok R2 a past install never marked done does not take a new quote'

-- ---------------------------------------------------------------------------
-- R2 "Which of two install bookings at a house a waiting signed job takes depends on file order,
-- and differs from the migration's backfill". The quote goes on a job by itself only when it is the
-- only one the chain allows, decided when the import commits: two installs at the house (Apr 8 and
-- Apr 28, two jobs) in one download leave it to the office, in either file order and in the
-- backfill alike.
-- ---------------------------------------------------------------------------
select pg_temp.quote(43, 'Gus', 'Sample', '(555) 010-0140', null, '90 Example Rd');
select pg_temp.quote(44, 'Gus', 'Sample', '(555) 010-0140', null, '90 Example Rd');
select pg_temp.quote(45, 'Gus', 'Sample', '(555) 010-0140', null, '90 Example Rd');
select pg_temp.visit('d16a', '81600001', 'K-161', '2027-03-01T15:00:00Z', 'Gus Sample', '555-010-0140', '90 Example Rd');
select pg_temp.visit('d16b', '81600001', 'K-162', '2027-03-01T15:00:00Z', 'Gus Sample', '555-010-0140', '90 Example Rd');
select pg_temp.visit('d16c', '81600001', 'K-163', '2027-03-01T15:00:00Z', 'Gus Sample', '555-010-0140', '90 Example Rd');
select pg_temp.import('d16a');
select pg_temp.import('d16b');
select pg_temp.import('d16c');
select pg_temp.link_visit('d16a', '81600001', 43);
select pg_temp.link_visit('d16b', '81600001', 44);
select pg_temp.link_visit('d16c', '81600001', 45);
select pg_temp.sign(43);
select pg_temp.sign(44);
select pg_temp.sign(45);
-- (a) The file lists Apr 28 first (booked first, a lower Id); (b) Apr 8 first; (c) the backfill.
select pg_temp.put('d16a', '81600002', 'K-161', '2027-04-28T12:00:00Z', 'Gus Sample', '555-010-0140', '90 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.put('d16a', '81600003', 'K-161', '2027-04-08T12:00:00Z', 'Gus Sample', '555-010-0140', '90 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.put('d16b', '81600003', 'K-162', '2027-04-08T12:00:00Z', 'Gus Sample', '555-010-0140', '90 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.put('d16b', '81600002', 'K-162', '2027-04-28T12:00:00Z', 'Gus Sample', '555-010-0140', '90 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.put('d16c', '81600002', 'K-163', '2027-04-28T12:00:00Z', 'Gus Sample', '555-010-0140', '90 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.put('d16c', '81600003', 'K-163', '2027-04-08T12:00:00Z', 'Gus Sample', '555-010-0140', '90 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.import('d16a');
select pg_temp.import('d16b');
alter table appointments disable trigger appointments_booked_job;
select pg_temp.import('d16c');
alter table appointments enable trigger appointments_booked_job;
select attach_booked_quotes('{}', sync_booked_jobs());
do $$
declare s text; n int;
begin
  foreach s in array array['d16a', 'd16b', 'd16c'] loop
    n := case s when 'd16a' then 43 when 'd16b' then 44 else 45 end;
    assert cardinality(pg_temp.jobs_of(s)) = 2, s || ': two installs three weeks apart, two jobs';
    assert (pg_temp.job(s, '81600002')).quote_id is null and (pg_temp.job(s, '81600003')).quote_id is null,
      s || ': neither takes the quote by itself';
    assert pg_temp.quote_job(n) is null, s || ': the quote waits for the office (Possible match on Jobs)';
  end loop;
end $$;
-- The office links each to the Apr 8 install.
set role authenticated;
select pg_temp.as_who(:'office');
do $$ declare r jsonb; begin
  r := link_job_quote(pg_temp.job_of('d16a', '81600003'), pg_temp.qid(43));
  r := link_job_quote(pg_temp.job_of('d16b', '81600003'), pg_temp.qid(44));
  r := link_job_quote(pg_temp.job_of('d16c', '81600003'), pg_temp.qid(45));
end $$;
reset role;
select pg_temp.as_who('');
do $$ begin
  assert (pg_temp.job('d16a', '81600003')).quote_id = pg_temp.qid(43) and (pg_temp.job('d16b', '81600003')).quote_id = pg_temp.qid(44)
     and (pg_temp.job('d16c', '81600003')).quote_id = pg_temp.qid(45), 'linked: the same in every order';
end $$;
\echo '  ok R2 two installs at the house: the same, whatever the file order, and the office links'

-- ---------------------------------------------------------------------------
-- R2 "Office link merge deletes the booked job while a crew phone holds unsynced actuals for it".
-- A link only puts the quote on the crew's job: the job keeps its id, so the actuals the crew typed
-- offline reach it when the phone is back online.
-- ---------------------------------------------------------------------------
-- Alex Sample 10 (K-171), 20 Example Rd, booked for crew A; the signed quote has a ZIP typo, so
-- nothing links it by itself.
select pg_temp.quote(46, 'Alex', 'Sample 10', '(555) 010-0146', null, '20 Example Rd');
update properties set zip = '19771' where id = 'b8200000-0000-0000-0000-000000000146';
select pg_temp.sign(46);
select pg_temp.put('d17', '81700001', 'K-171', '2027-04-21T12:00:00Z', 'Alex Sample 10', '555-010-0146', '20 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.import('d17');
select set_config('bd.k', pg_temp.job_of('d17', '81700001')::text, false);
select set_config('bd.d17_jobs', (select string_agg(id::text, ',' order by id) from jobs), false);
-- (The crew types actuals on job K with no signal; meanwhile) the office links the quote to K.
set role authenticated;
select pg_temp.as_who(:'office');
do $$ declare r jsonb; begin
  r := link_job_quote(current_setting('bd.k')::uuid, pg_temp.qid(46));
  assert r->>'job_id' = current_setting('bd.k'), 'linked on the crew''s own job: ' || r::text;
end $$;
-- Back online, the crew's phone sends the actuals it typed for job K.
select pg_temp.as_who(:'crewa');
do $$ declare r jsonb; begin
  assert (select count(*) from crew_booked_job_view where job_id = current_setting('bd.k')::uuid) = 1, 'job K is still on crew A''s phone';
  r := sync_job_actuals('d8200000-0000-0000-0000-000000000171', current_setting('bd.k')::uuid, jsonb_build_array(
    jsonb_build_object('id', 'ad820000-0000-0000-0000-000000000171', 'area_id', null, 'product', null,
      'actual_hours', 11, 'actual_drive_minutes', 20, 'actual_days', 1, 'actual_crew_size', 2, 'base_row_version', null)));
  assert r->>'status' = 'applied', 'the actuals typed offline reach the job: ' || r::text;
  assert pg_temp.crew_cards('d17') = 1, 'one card for the house';
end $$;
reset role;
select pg_temp.as_who('');
do $$ begin
  assert (select string_agg(id::text, ',' order by id) from jobs) = current_setting('bd.d17_jobs'), 'no job made or deleted by the link';
  assert (select quote_id from jobs where id = current_setting('bd.k')::uuid) = pg_temp.qid(46), 'job K has the quote';
end $$;
\echo '  ok R2 a link never deletes the crew''s job: actuals typed offline still arrive'

-- ---------------------------------------------------------------------------
-- R2 "Quote signed after the crew started a booked job: the README/UI remedy (link the booking to
-- the signed job) is refused, there is no Unlink, and dating the signed job gives the crew two
-- cards". The remedy now works: Link puts the signed quote on the started job; Unlink takes it off
-- again; there is no signed job to date, so the crew has one card throughout.
-- ---------------------------------------------------------------------------
select pg_temp.quote(47, 'Alex', 'Sample 3', '(555) 010-0147', null, '13 Example Rd');
select pg_temp.put('d18', '81800001', 'K-181', '2027-04-26T12:00:00Z', 'Alex Sample 3', '555-010-0147', '13 Example Rd', 'a8200000-0000-0000-0000-000000000001');
select pg_temp.import('d18');
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ begin perform crew_set_job_status(pg_temp.job_of('d18', '81800001'), 'in_progress'); end $$;
reset role;
select pg_temp.as_who('');
select pg_temp.sign(47, '2027-04-26T18:00:00Z');
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ begin
  assert pg_temp.crew_cards('d18') = 1 and not exists (select 1 from crew_job_view where street = '13 Example Rd'),
    'signed: still one card for 13 Example Rd (the started job), no signed job beside it';
end $$;
select pg_temp.as_who(:'office');
do $$ declare r jsonb; begin
  r := link_job_quote(pg_temp.job_of('d18', '81800001'), pg_temp.qid(47));
  assert (pg_temp.job('d18', '81800001')).quote_id = pg_temp.qid(47) and (pg_temp.job('d18', '81800001')).status = 'in_progress',
    'Link: the started job has the quote, still in progress';
  r := unlink_job_quote(pg_temp.job_of('d18', '81800001'));
  assert (pg_temp.job('d18', '81800001')).quote_id is null and (pg_temp.job('d18', '81800001')).status = 'in_progress', 'Unlink: taken off again';
  r := link_job_quote(pg_temp.job_of('d18', '81800001'), pg_temp.qid(47));
end $$;
select pg_temp.as_who(:'crewa');
do $$ begin
  assert pg_temp.crew_cards('d18') = 1, 'crew A: one card throughout';
  assert (select count(distinct job_id) from crew_job_view where street = '13 Example Rd') = 1, 'with the signed scope on it';
end $$;
reset role;
select pg_temp.as_who('');
do $$ begin
  assert (select count(*) from jobs where estimate_id = pg_temp.estimate(47)) = 1, 'one job for the house';
  assert not exists (select 1 from job_quote_unlinks where job_id = pg_temp.job_of('d18', '81800001')), 'linked again: Koala no longer keeps it off';
end $$;
\echo '  ok R2 signed after the crew started: Link and Unlink work on the started job'

-- ---------------------------------------------------------------------------
delete from app_settings where key = 'schedule.source';
\echo '  ok'

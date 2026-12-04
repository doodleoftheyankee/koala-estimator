-- Booked installs are jobs (20261205000001_booked_jobs.sql): the scenarios a fifth review found
-- wrong, each as it now goes, installs scheduled in ServiceMinder. Each section names the defect it
-- shows fixed. Every quotes row is the same, md5 for md5, across every import, link, split, merge,
-- start, complete and cancel (signing writes the quote as the sign route does, nothing more), and
-- every appointments row across what is not an import or a visit's link. Made-up people, 555
-- numbers and example streets only. Each section imports bookings of its own source, on days
-- counted from today (New York), so the file reads the same on any day it runs.

\set office '00000000-0000-0000-0000-0000000009c2'
\set crewa  '00000000-0000-0000-0000-0000000009c4'
\set crewb  '00000000-0000-0000-0000-0000000009c5'
\set est    '00000000-0000-0000-0000-0000000009c6'
\set ca     'a8a00000-0000-0000-0000-000000000001'
\set cb     'a8a00000-0000-0000-0000-000000000002'

insert into auth.users (id) values (:'office'), (:'crewa'), (:'crewb'), (:'est');
insert into profiles (id, role, full_name) values
  (:'office', 'office', 'Office R5'), (:'crewa', 'crew', 'Crew Lead R5-A'), (:'crewb', 'crew', 'Crew Lead R5-B'), (:'est', 'estimator', 'Estimator R5');
insert into crews (id, name, size, blended_hourly_cost) values (:'ca', 'Crew R5-A', 2, 35), (:'cb', 'Crew R5-B', 2, 35);
insert into crew_members (crew_id, profile_id, is_lead) values (:'ca', :'crewa', true), (:'cb', :'crewb', true);
insert into app_settings (key, value) values ('schedule.source', '"serviceminder"')
on conflict (key) do update set value = excluded.value;

create function pg_temp.quotes_md5() returns text language sql as $$
  select md5(coalesce(string_agg(row_to_json(q)::text, ',' order by q.id), '')) from quotes q
$$;
create function pg_temp.mark() returns void language sql as $$ select set_config('r5.quotes', pg_temp.quotes_md5(), false) $$;
create function pg_temp.quotes_same() returns boolean language sql as $$ select pg_temp.quotes_md5() = current_setting('r5.quotes') $$;

-- Today, and a day n days from today (New York), at noon there, as a ServiceMinder start.
create function pg_temp.today() returns date language sql as $$ select (now() at time zone 'America/New_York')::date $$;
create function pg_temp.at(n int, p_hour int default 12) returns text language sql as $$
  select ((pg_temp.today() + n)::timestamp + make_interval(hours => p_hour)) at time zone 'America/New_York' || ''
$$;
create function pg_temp.day(n int) returns date language sql as $$ select pg_temp.today() + n $$;

create temp table r5_file (src text not null, ext text not null, seq serial, r jsonb not null, primary key (src, ext));
create function pg_temp.put(p_src text, p_ext text, p_contact text, p_day int, p_name text, p_phone text, p_street text,
                            p_crew text, p_extra jsonb default '{}', p_service text default 'Residential Retrofit')
returns void language sql as $$
  insert into r5_file (src, ext, r) values (p_src, p_ext, jsonb_build_object(
    'external_id', p_ext, 'external_contact_id', p_contact, 'service', p_service, 'kind', 'install',
    'starts_at', pg_temp.at(p_day), 'duration_minutes', 480, 'duration_text', '8 hours', 'timeframe', '7:00 AM - 7:30 AM',
    'customer_name', p_name, 'email', null, 'phone', p_phone, 'street', p_street, 'street2', null,
    'city', 'Newark', 'state', 'DE', 'zip', '19713', 'parts', '["Blown Cellulose R-49"]'::jsonb,
    'crew_parts', '["Blown Cellulose R-49"]'::jsonb, 'agent_name', 'Agent Example', 'additional_agents', '[]'::jsonb,
    'assigned_profile_id', null, 'crew_id', p_crew, 'notes', null, 'flash_message', null, 'constraints_text', null,
    'custom_fields', '{}'::jsonb) || p_extra)
  on conflict (src, ext) do update set r = excluded.r
$$;
create function pg_temp.visit(p_src text, p_ext text, p_contact text, p_day int, p_name text, p_phone text, p_street text)
returns void language sql as $$
  select pg_temp.put(p_src, p_ext, p_contact, p_day, p_name, p_phone, p_street, null,
                     jsonb_build_object('kind', 'estimate', 'service', 'Home Evaluation', 'duration_minutes', 60), 'Home Evaluation')
$$;
create function pg_temp.mv(p_src text, p_ext text, p_patch jsonb) returns void language sql as $$
  update r5_file set r = r || p_patch where src = p_src and ext = p_ext
$$;
create function pg_temp.drop_row(p_src text, p_ext text) returns void language sql as $$
  delete from r5_file where src = p_src and ext = p_ext
$$;
create function pg_temp.import(p_src text) returns jsonb language sql as $$
  select appointments_apply_import(
    jsonb_build_object('source', p_src, 'filename', p_src || '.csv', 'window_start', (pg_temp.today() - 30)::text,
                       'window_end', (pg_temp.today() + 60)::text, 'tz', 'America/New_York'),
    coalesce((select jsonb_agg(r order by seq) from r5_file where src = p_src), '[]'))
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
-- The job cards (booked or signed) a crew's phone lists as to do for a source's houses.
create function pg_temp.crew_cards(p_src text) returns int language sql as $$
  select count(distinct x.job_id)::int
    from (select v.job_id from crew_booked_job_view v where v.status in ('scheduled', 'in_progress')
          union all
          select v.job_id from crew_job_view v where v.status in ('scheduled', 'in_progress')) x
   where x.job_id = any (pg_temp.jobs_of(p_src))
$$;
create function pg_temp.as_who(p_who text) returns void language sql as $$ select set_config('request.jwt.claim.sub', p_who, false) $$;
-- Quote n, sent, for a customer at a street (ZIP 19713), on an estimate with one area and a
-- material line, made now (before the bookings imported after it).
create function pg_temp.quote(n int, p_first text, p_phone text, p_street text) returns uuid language plpgsql as $$
declare k text := lpad(n::text, 2, '0');
begin
  insert into customers (id, first_name, last_name, phone) values (('b8a00000-0000-0000-0000-0000000000' || k)::uuid, p_first, 'Sample', p_phone);
  insert into properties (id, customer_id, street, city, zip)
  values (('b8a00000-0000-0000-0000-0000000001' || k)::uuid, ('b8a00000-0000-0000-0000-0000000000' || k)::uuid, p_street, 'Newark', '19713');
  insert into estimates (id, customer_id, property_id, estimator_id, status, coefficient_set_id, pricing_snapshot, pricing_snapshot_hash, crew_id)
  values (('e8a00000-0000-0000-0000-0000000000' || k)::uuid, ('b8a00000-0000-0000-0000-0000000000' || k)::uuid,
          ('b8a00000-0000-0000-0000-0000000001' || k)::uuid, '00000000-0000-0000-0000-0000000009c6', 'sent',
          (select id from coefficient_sets where status = 'active'), '{}', 'r5-' || k, 'a8a00000-0000-0000-0000-000000000001');
  insert into estimate_areas (id, estimate_id, name, job_type, sqft)
  values (('a8a10000-0000-0000-0000-0000000000' || k)::uuid, ('e8a00000-0000-0000-0000-0000000000' || k)::uuid, 'Main attic', 'attic', 900);
  insert into quotes (id, estimate_id, version, status, pdf_path, pdf_sha256, snapshot, public_token_hash, expires_at, sent_by, sent_at)
  values (('f8a00000-0000-0000-0000-0000000000' || k)::uuid, ('e8a00000-0000-0000-0000-0000000000' || k)::uuid, 1, 'sent', 'x/v1.pdf',
          'sha-r5-' || k, ('{"options": [{"tier": "better", "crewDays": 2, "price": 5000, "lines": [{"areaId": "a8a10000-0000-0000-0000-0000000000' || k
                           || '", "kind": "material", "product": "cellulose", "description": "Blown cellulose R-49", "qty": 30, "unit": "bag", "hours": 6}]}]}')::jsonb,
          'r5-token-' || k, now() + interval '30 days', '00000000-0000-0000-0000-0000000009c6', now() - interval '2 days');
  return ('f8a00000-0000-0000-0000-0000000000' || k)::uuid;
end $$;
create function pg_temp.estimate(n int) returns uuid language sql as $$ select ('e8a00000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid $$;
create function pg_temp.qid(n int) returns uuid language sql as $$ select ('f8a00000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid $$;
grant execute on function pg_temp.estimate(int), pg_temp.qid(int) to authenticated;
-- Quote n signed, as the sign route writes it (the hard rule's mark moves with it).
create function pg_temp.sign(n int) returns void language plpgsql as $$
begin
  update quotes set status = 'signed', signed_tier = 'better', signed_price = 5000, signed_at = now(), signer_name = 'Signer Sample'
   where id = pg_temp.qid(n);
  perform pg_temp.mark();
end $$;
-- The office links the visit to the estimate, as the Schedule does.
create function pg_temp.link_visit(p_src text, p_ext text, n int) returns boolean language plpgsql as $$
declare ok boolean;
begin
  perform pg_temp.as_who('00000000-0000-0000-0000-0000000009c2');
  set local role authenticated;
  ok := link_appointment_estimate(pg_temp.appt(p_src, p_ext), pg_temp.estimate(n));
  reset role;
  assert ok, 'the visit is linked';
  perform pg_temp.as_who('');
  return ok;
end $$;
create function pg_temp.quote_job(n int) returns uuid language sql as $$ select id from jobs where quote_id = pg_temp.qid(n) $$;
-- What a crew reads of a job on its phone: its schedule as the booked job view gives it.
create function pg_temp.crew_reads(p_job uuid) returns jsonb language sql as $$
  select jsonb_build_object('status', v.status, 'start', v.scheduled_start, 'days', v.scheduled_days, 'booking_days', to_jsonb(v.booking_days))
    from crew_booked_job_view v where v.job_id = p_job
$$;

select pg_temp.mark();

-- ---------------------------------------------------------------------------
-- R5 D1 "A signed quote moves by itself onto another install of the same customer (another
-- project, weeks later, even another service), including one the office linked by hand". Every
-- install the visit's chain leads to counts (two: the quote waits for the office), and one takes
-- the quote by itself only when it was booked for it: a quote its closed job lets wait follows only
-- the install booked again (imported since that job's last booking left ServiceMinder, of the same
-- service); one the office linked waits for the office; and an install already in Koala before the
-- estimate was started is never the quote's by itself.
-- ---------------------------------------------------------------------------
-- (a) Kim (R5-01, 41 Lark Ln): the attic estimate from the visit, signed; the attic booked in 17
-- days takes the quote. A crawlspace (another project, same service) is booked in 40 days. The
-- customer postpones the attic: ServiceMinder drops it.
select pg_temp.quote(1, 'Kim', '(555) 010-0501', '41 Lark Ln');
select pg_temp.visit('r5a', '85000001', 'R5-01', -5, 'Kim Sample', '555-010-0501', '41 Lark Ln');
select pg_temp.import('r5a');
select pg_temp.link_visit('r5a', '85000001', 1);
select pg_temp.sign(1);
select pg_temp.put('r5a', '85000002', 'R5-01', 17, 'Kim Sample', '555-010-0501', '41 Lark Ln', :'ca', '{"notes": "Attic"}');
select pg_temp.import('r5a');
do $$ begin assert (pg_temp.job('r5a', '85000002')).quote_id = pg_temp.qid(1), 'the attic install takes the quote by itself'; end $$;
select pg_temp.put('r5a', '85000003', 'R5-01', 40, 'Kim Sample', '555-010-0501', '41 Lark Ln', :'ca',
                   '{"notes": "Crawlspace (separate project)", "parts": ["Encapsulation"], "crew_parts": ["Encapsulation"], "duration_minutes": 2880, "duration_text": "2 days"}');
select pg_temp.import('r5a');
select set_config('r5.kim_attic', pg_temp.job_of('r5a', '85000002')::text, false);
select pg_temp.drop_row('r5a', '85000002');
select pg_temp.import('r5a');
do $$ declare a jobs := (select j from jobs j where j.id = current_setting('r5.kim_attic')::uuid); begin
  assert a.status = 'cancelled' and a.cancelled_by_booking, 'the attic job is cancelled with its booking';
  assert (pg_temp.job('r5a', '85000003')).quote_id is null, 'the crawlspace job does not take the attic quote: ' || row_to_json(pg_temp.job('r5a', '85000003'))::text;
  assert pg_temp.quote_job(1) = a.id and job_lets_quote_wait(a), 'the quote waits on Jobs, on the cancelled attic job';
end $$;
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ begin
  assert not exists (select 1 from crew_job_view where job_id = pg_temp.job_of('r5a', '85000003')), 'crew A has no attic scope on the crawlspace card';
end $$;
reset role;
select pg_temp.as_who('');
-- The attic is booked again (a new appointment): two installs to go on, so the office links it.
select pg_temp.put('r5a', '85000004', 'R5-01', 52, 'Kim Sample', '555-010-0501', '41 Lark Ln', :'ca', '{"notes": "Attic (booked again)"}');
select pg_temp.import('r5a');
do $$ begin
  assert (pg_temp.job('r5a', '85000004')).quote_id is null and (pg_temp.job('r5a', '85000003')).quote_id is null
     and pg_temp.quote_job(1) = current_setting('r5.kim_attic')::uuid, 'the quote waits for the office';
end $$;
set role authenticated;
select pg_temp.as_who(:'office');
do $$ declare r jsonb; begin
  r := link_job_quote(pg_temp.job_of('r5a', '85000004'), pg_temp.qid(1));
  assert r->>'from_job' = current_setting('r5.kim_attic') and (pg_temp.job('r5a', '85000004')).quote_id = pg_temp.qid(1),
    'Link puts it on the attic booked again: ' || r::text;
end $$;
reset role;
select pg_temp.as_who('');
do $$ begin
  assert (pg_temp.job('r5a', '85000003')).quote_id is null, 'the crawlspace still has none';
  assert pg_temp.quotes_same(), 'no quote written';
end $$;
-- Kay (R5-04, 43 Lark Ln): only the attic, postponed and booked again (a new appointment, a later
-- import): the quote follows it by itself.
select pg_temp.quote(4, 'Kay', '(555) 010-0504', '43 Lark Ln');
select pg_temp.visit('r5a', '85000011', 'R5-04', -5, 'Kay Sample', '555-010-0504', '43 Lark Ln');
select pg_temp.import('r5a');
select pg_temp.link_visit('r5a', '85000011', 4);
select pg_temp.sign(4);
select pg_temp.put('r5a', '85000012', 'R5-04', 17, 'Kay Sample', '555-010-0504', '43 Lark Ln', :'ca');
select pg_temp.import('r5a');
select pg_temp.drop_row('r5a', '85000012');
select pg_temp.import('r5a');
select pg_temp.put('r5a', '85000013', 'R5-04', 40, 'Kay Sample', '555-010-0504', '43 Lark Ln', :'ca');
select pg_temp.import('r5a');
do $$ begin
  assert (pg_temp.job('r5a', '85000013')).quote_id = pg_temp.qid(4), 'the attic booked again takes the quote by itself';
  assert pg_temp.quotes_same(), 'no quote written';
end $$;
-- (b) Ivy (R5-02, 12 Kestrel Ct): the attic and an air sealing job are both booked after the
-- visit, so the quote waits; the office links it to the attic. The attic is dropped in
-- ServiceMinder: the quote waits for the office again, even once the attic is booked again (more
-- than 7 days later: a job of its own).
select pg_temp.quote(2, 'Ivy', '(555) 010-0502', '12 Kestrel Ct');
select pg_temp.visit('r5b', '85100001', 'R5-02', -5, 'Ivy Sample', '555-010-0502', '12 Kestrel Ct');
select pg_temp.put('r5b', '85100002', 'R5-02', 18, 'Ivy Sample', '555-010-0502', '12 Kestrel Ct', :'ca', '{"notes": "Attic"}');
select pg_temp.put('r5b', '85100003', 'R5-02', 45, 'Ivy Sample', '555-010-0502', '12 Kestrel Ct', :'ca',
                   '{"notes": "Air sealing", "parts": ["Air Sealing"], "crew_parts": ["Air Sealing"]}', 'Air Sealing');
select pg_temp.import('r5b');
select pg_temp.link_visit('r5b', '85100001', 2);
select pg_temp.sign(2);
do $$ begin assert pg_temp.quote_job(2) is null, 'two installs since the visit: the quote waits for the office'; end $$;
set role authenticated;
select pg_temp.as_who(:'office');
do $$ declare r jsonb; begin r := link_job_quote(pg_temp.job_of('r5b', '85100002'), pg_temp.qid(2)); end $$;
reset role;
select pg_temp.as_who('');
select set_config('r5.ivy_attic', pg_temp.job_of('r5b', '85100002')::text, false);
select pg_temp.drop_row('r5b', '85100002');
select pg_temp.import('r5b');
do $$ begin
  assert (pg_temp.job('r5b', '85100003')).quote_id is null, 'the air sealing job does not take the quote the office linked to the attic';
  assert pg_temp.quote_job(2) = current_setting('r5.ivy_attic')::uuid
     and job_lets_quote_wait((select j from jobs j where j.id = current_setting('r5.ivy_attic')::uuid)), 'it waits for the office';
end $$;
select pg_temp.put('r5b', '85100004', 'R5-02', 30, 'Ivy Sample', '555-010-0502', '12 Kestrel Ct', :'ca', '{"notes": "Attic (booked again)"}');
select pg_temp.import('r5b');
do $$ begin
  assert (pg_temp.job('r5b', '85100004')).quote_id is null, 'the office linked it: the office links it again';
end $$;
set role authenticated;
select pg_temp.as_who(:'office');
do $$ declare r jsonb; begin
  r := link_job_quote(pg_temp.job_of('r5b', '85100004'), pg_temp.qid(2));
  assert r->>'from_job' = current_setting('r5.ivy_attic'), 'Link takes it from the cancelled attic job: ' || r::text;
end $$;
reset role;
select pg_temp.as_who('');
do $$ begin assert pg_temp.quotes_same(), 'no quote written'; end $$;
-- (c) Lou (R5-03, 77 Wren Ct): an air sealing job is already booked when the estimator makes the
-- attic estimate at the visit. Signing does not put the attic quote on it; the attic install
-- booked after the estimate takes it.
select pg_temp.visit('r5c', '85200001', 'R5-03', -5, 'Lou Sample', '555-010-0503', '77 Wren Ct');
select pg_temp.put('r5c', '85200002', 'R5-03', 11, 'Lou Sample', '555-010-0503', '77 Wren Ct', :'ca',
                   '{"notes": "Utility program air sealing", "parts": ["Air Sealing"], "crew_parts": ["Air Sealing"]}', 'Air Sealing');
select pg_temp.import('r5c');
select pg_temp.quote(3, 'Lou', '(555) 010-0503', '77 Wren Ct');
select pg_temp.link_visit('r5c', '85200001', 3);
select pg_temp.sign(3);
do $$ begin
  assert (pg_temp.job('r5c', '85200002')).quote_id is null and pg_temp.quote_job(3) is null,
    'signing does not put the attic quote on the air sealing booked before the estimate';
end $$;
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ begin
  assert not exists (select 1 from crew_job_view where job_id = pg_temp.job_of('r5c', '85200002')), 'crew A has no attic scope on the air sealing card';
end $$;
reset role;
select pg_temp.as_who('');
select pg_temp.put('r5c', '85200003', 'R5-03', 30, 'Lou Sample', '555-010-0503', '77 Wren Ct', :'ca', '{"notes": "Attic"}');
select pg_temp.import('r5c');
do $$ begin
  assert pg_temp.quote_job(3) is null, 'two installs since the visit: the quote waits for the office';
end $$;
set role authenticated;
select pg_temp.as_who(:'office');
do $$ declare r jsonb; begin r := link_job_quote(pg_temp.job_of('r5c', '85200003'), pg_temp.qid(3)); end $$;
reset role;
select pg_temp.as_who('');
do $$ begin
  assert (pg_temp.job('r5c', '85200003')).quote_id = pg_temp.qid(3) and (pg_temp.job('r5c', '85200002')).quote_id is null,
    'the office links the attic; the air sealing job still has none';
  assert pg_temp.quotes_same(), 'no quote written';
end $$;
-- (d) Gus (R5-05, 9 Heron Way): the visit and the attic install came in one file before the
-- estimate was made; a crawlspace is booked after it. The quote waits for the office: the attic
-- was booked before the estimate, and the crawlspace is a second install.
select pg_temp.visit('r5e', '85250001', 'R5-05', -5, 'Gus Sample', '555-010-0505', '9 Heron Way');
select pg_temp.put('r5e', '85250002', 'R5-05', 18, 'Gus Sample', '555-010-0505', '9 Heron Way', :'ca', '{"notes": "Attic"}');
select pg_temp.import('r5e');
select pg_temp.quote(5, 'Gus', '(555) 010-0505', '9 Heron Way');
select pg_temp.link_visit('r5e', '85250001', 5);
select pg_temp.sign(5);
select pg_temp.put('r5e', '85250003', 'R5-05', 45, 'Gus Sample', '555-010-0505', '9 Heron Way', :'ca',
                   '{"notes": "Crawlspace", "parts": ["Encapsulation"], "crew_parts": ["Encapsulation"]}');
select pg_temp.import('r5e');
do $$ begin
  assert pg_temp.quote_job(5) is null and (pg_temp.job('r5e', '85250003')).quote_id is null,
    'the crawlspace does not take the attic quote; it waits for the office';
  assert pg_temp.quotes_same(), 'no quote written';
end $$;
\echo '  ok R5 D1 a signed quote never moves by itself onto another install of the customer'

-- ---------------------------------------------------------------------------
-- R5 D2 and D6 "On a two-crew install each crew's phone shows the whole job's days". A crew reads
-- the job's first day, days and booked days from the bookings it may read (its own crew's and
-- those with no crew); the owner and the office read the whole job.
-- ---------------------------------------------------------------------------
-- Pat (R5-11, 10 Maple Rd): crew A in 3 days, crew B the day after; one job.
select pg_temp.put('r5t', '85300001', 'R5-11', 3, 'Pat Twocrew', '555-010-0511', '10 Maple Rd', :'ca', '{"notes": "Day 1 attic"}');
select pg_temp.put('r5t', '85300002', 'R5-11', 4, 'Pat Twocrew', '555-010-0511', '10 Maple Rd', :'cb',
                   '{"notes": "Day 2 walls, crew B", "parts": ["Dense Pack Walls"], "crew_parts": ["Dense Pack Walls"]}');
select pg_temp.import('r5t');
do $$ begin
  assert pg_temp.job_of('r5t', '85300001') = pg_temp.job_of('r5t', '85300002'), 'one job of both crews'' days';
end $$;
set role authenticated;
select pg_temp.as_who(:'crewb');
do $$ declare v jsonb := pg_temp.crew_reads(pg_temp.job_of('r5t', '85300002')); begin
  assert v->>'start' = pg_temp.day(4)::text and (v->>'days')::numeric = 1 and v->'booking_days' = to_jsonb(array[pg_temp.day(4)]),
    'crew B reads its own day only: ' || v::text;
end $$;
select pg_temp.as_who(:'crewa');
do $$ declare v jsonb := pg_temp.crew_reads(pg_temp.job_of('r5t', '85300001')); begin
  assert v->>'start' = pg_temp.day(3)::text and (v->>'days')::numeric = 1 and v->'booking_days' = to_jsonb(array[pg_temp.day(3)]),
    'crew A reads its own day only: ' || v::text;
end $$;
select pg_temp.as_who(:'office');
do $$ declare v jsonb := pg_temp.crew_reads(pg_temp.job_of('r5t', '85300001')); begin
  assert v->>'start' = pg_temp.day(3)::text and (v->>'days')::numeric = 2 and v->'booking_days' = to_jsonb(array[pg_temp.day(3), pg_temp.day(4)]),
    'the office reads the whole job: ' || v::text;
end $$;
reset role;
select pg_temp.as_who('');
-- A job of one crew reads as before (its days as the job has them).
select pg_temp.put('r5t', '85300011', 'R5-12', 3, 'Sky Onecrew', '555-010-0512', '12 Maple Rd', :'ca');
select pg_temp.put('r5t', '85300012', 'R5-12', 4, 'Sky Onecrew', '555-010-0512', '12 Maple Rd', null);
select pg_temp.import('r5t');
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ declare v jsonb := pg_temp.crew_reads(pg_temp.job_of('r5t', '85300011')); begin
  assert v->>'start' = pg_temp.day(3)::text and (v->>'days')::numeric = 2 and v->'booking_days' = to_jsonb(array[pg_temp.day(3), pg_temp.day(4)]),
    'one crew, and a day with no crew: both days: ' || v::text;
end $$;
reset role;
select pg_temp.as_who('');
\echo '  ok R5 D2 D6 each crew reads its own days of a two-crew install'

-- ---------------------------------------------------------------------------
-- R5 D2 and D5 "Crew A completing a two-crew install closes crew B's later booked day". Another
-- crew's booking on a day after the job is completed is that crew's work still to do: it goes on a
-- job of its own, which that crew can start. The completing crew's own next day stays.
-- ---------------------------------------------------------------------------
-- Lee (R5-21, 20 Maple Rd): crew A today and tomorrow, crew B tomorrow.
select pg_temp.put('r5d', '85400001', 'R5-21', 0, 'Lee Twocrew', '555-010-0521', '20 Maple Rd', :'ca', '{"notes": "Day 1 attic"}');
select pg_temp.put('r5d', '85400003', 'R5-21', 1, 'Lee Twocrew', '555-010-0521', '20 Maple Rd', :'ca', '{"notes": "Crew A clean-up"}');
select pg_temp.put('r5d', '85400002', 'R5-21', 1, 'Lee Twocrew', '555-010-0521', '20 Maple Rd', :'cb',
                   '{"notes": "Day 2 walls, crew B", "parts": ["Dense Pack Walls"], "crew_parts": ["Dense Pack Walls"]}');
select pg_temp.import('r5d');
do $$ begin
  assert cardinality(pg_temp.jobs_of('r5d')) = 1, 'one job';
end $$;
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ declare r jsonb; begin
  r := crew_set_job_status(pg_temp.job_of('r5d', '85400001'), 'in_progress');
  r := crew_set_job_status(pg_temp.job_of('r5d', '85400001'), 'completed');
  assert r->>'status' = 'completed', 'crew A completes its day';
end $$;
reset role;
select pg_temp.as_who('');
do $$ declare a jobs := pg_temp.job('r5d', '85400001'); b jobs := pg_temp.job('r5d', '85400002'); begin
  assert b.id <> a.id, 'crew B''s day is a job of its own';
  assert b.status = 'scheduled' and b.scheduled_start = pg_temp.day(1) and b.crew_id = 'a8a00000-0000-0000-0000-000000000002',
    'scheduled on its day, crew B''s: ' || row_to_json(b)::text;
  assert pg_temp.job_of('r5d', '85400003') = a.id, 'crew A''s own next day stays on the completed job';
  assert (select count(*) from audit_log where action = 'job.bookings_split' and row_id = a.id::text) = 1, 'audited';
end $$;
set role authenticated;
select pg_temp.as_who(:'crewb');
do $$ declare r jsonb; begin
  assert pg_temp.crew_cards('r5d') = 1 and (pg_temp.crew_reads(pg_temp.job_of('r5d', '85400002')))->>'status' = 'scheduled',
    'crew B''s phone has its day to do';
  assert not exists (select 1 from crew_booked_job_view where job_id = pg_temp.job_of('r5d', '85400001')), 'not crew A''s completed job';
  r := crew_set_job_status(pg_temp.job_of('r5d', '85400002'), 'in_progress');
  assert r->>'status' = 'in_progress', 'crew B starts it';
end $$;
reset role;
select pg_temp.as_who('');
-- An import after it changes nothing.
select pg_temp.import('r5d');
do $$ begin
  assert pg_temp.job_of('r5d', '85400002') <> pg_temp.job_of('r5d', '85400001') and (pg_temp.job('r5d', '85400001')).status = 'completed'
     and (pg_temp.job('r5d', '85400002')).status = 'in_progress', 'two jobs, as they were';
  assert pg_temp.quotes_same(), 'no quote written';
end $$;
\echo '  ok R5 D2 D5 one crew''s Complete never closes another crew''s day still to come'

-- ---------------------------------------------------------------------------
-- R5 D3 "A booking ServiceMinder moves after the crew tapped Complete disappears from the crew's
-- phone". A booking moved past a completed job's work (not carrying it on from the day it was
-- completed) goes on a job of its own, as on Complete; when it is the job's only booking (the job
-- keeps it: its customer and house), the crew's phone shows it as a booked install.
-- ---------------------------------------------------------------------------
-- (a) Rae (R5-31, 30 Maple Rd): today and tomorrow, completed today; ServiceMinder moves the
-- second day to next week.
select pg_temp.put('r5m', '85500001', 'R5-31', 0, 'Rae Moved', '555-010-0531', '30 Maple Rd', :'ca');
select pg_temp.put('r5m', '85500002', 'R5-31', 1, 'Rae Moved', '555-010-0531', '30 Maple Rd', :'ca');
select pg_temp.import('r5m');
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ declare r jsonb; begin
  r := crew_set_job_status(pg_temp.job_of('r5m', '85500001'), 'in_progress');
  r := crew_set_job_status(pg_temp.job_of('r5m', '85500001'), 'completed');
end $$;
reset role;
select pg_temp.as_who('');
do $$ begin assert pg_temp.job_of('r5m', '85500002') = pg_temp.job_of('r5m', '85500001'), 'tomorrow carries the work on: it stays'; end $$;
select pg_temp.mv('r5m', '85500002', jsonb_build_object('starts_at', pg_temp.at(8)));
select pg_temp.import('r5m');
do $$ declare a jobs := pg_temp.job('r5m', '85500001'); b jobs := pg_temp.job('r5m', '85500002'); begin
  assert b.id <> a.id and b.status = 'scheduled' and b.scheduled_start = pg_temp.day(8), 'the moved day is a job of its own: ' || row_to_json(b)::text;
  assert a.status = 'completed' and a.booking_flag is null, 'the completed job as it was: ' || row_to_json(a)::text;
end $$;
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ begin
  assert (pg_temp.crew_reads(pg_temp.job_of('r5m', '85500002')))->>'start' = pg_temp.day(8)::text, 'crew A has a card on the new day';
end $$;
reset role;
select pg_temp.as_who('');
-- (b) Quinn (R5-32, 32 Maple Rd): one booking, completed 5 days ago; ServiceMinder moves it to
-- tomorrow. The completed job keeps it (its only booking); the crew's phone gets it as a booked
-- install on its new day.
select pg_temp.put('r5m', '85500011', 'R5-32', -5, 'Quinn Moved', '555-010-0532', '32 Maple Rd', :'ca');
select pg_temp.import('r5m');
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ declare r jsonb; begin
  r := crew_set_job_status(pg_temp.job_of('r5m', '85500011'), 'in_progress');
  r := crew_set_job_status(pg_temp.job_of('r5m', '85500011'), 'completed');
end $$;
reset role;
select pg_temp.as_who('');
update jobs set started_at = now() - interval '5 days', completed_at = now() - interval '5 days' where id = pg_temp.job_of('r5m', '85500011');
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ begin
  assert not exists (select 1 from crew_appointment_view where appointment_id = pg_temp.appt('r5m', '85500011') and job_id is null),
    'before the move: the job''s booking';
end $$;
reset role;
select pg_temp.as_who('');
select pg_temp.mv('r5m', '85500011', jsonb_build_object('starts_at', pg_temp.at(1)));
select pg_temp.import('r5m');
do $$ declare a jobs := pg_temp.job('r5m', '85500011'); begin
  assert a.status = 'completed' and a.booking_flag = 'changed_after_start', 'the completed job keeps it, flagged for the office: ' || row_to_json(a)::text;
end $$;
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ begin
  assert exists (select 1 from crew_appointment_view where appointment_id = pg_temp.appt('r5m', '85500011') and job_id is null
                                                       and (starts_at at time zone 'America/New_York')::date = pg_temp.day(1)),
    'crew A''s phone gets the booking on its new day';
  assert not exists (select 1 from crew_booked_job_view
                      where job_id = pg_temp.job_of('r5m', '85500011') and pg_temp.appt('r5m', '85500011') = any (appointment_ids)),
    'and does not hide it under the completed job';
end $$;
reset role;
select pg_temp.as_who('');
do $$ begin
  assert pg_temp.quotes_same(), 'no quote written';
  assert not has_function_privilege('authenticated', 'booked_job_work_end(uuid)', 'execute')
     and not has_function_privilege('anon', 'booked_job_work_end(uuid)', 'execute'), 'a job''s last day of work: the server''s own';
  assert has_function_privilege('authenticated', 'booking_after_work(uuid, appointments)', 'execute')
     and not has_function_privilege('anon', 'booking_after_work(uuid, appointments)', 'execute'), 'the crew views'' check: signed-in users only';
end $$;
\echo '  ok R5 D3 a booking moved past a completed job''s work reaches the crew''s phone'

-- ---------------------------------------------------------------------------
-- R5 D4 "An office-cancelled job that a ServiceMinder change brings back beside a later job of the
-- same install the crew already started is never joined". A started job takes a job of its install
-- not started that falls on its days, whichever begins first.
-- ---------------------------------------------------------------------------
-- Ari (R5-41, 5 Finch Way): booked in 3 days; the office cancels in Koala only; the customer is
-- booked again in 5 days (a new appointment, a job of its own) and the crew starts it; the office
-- then moves the old appointment onto that day too.
select pg_temp.put('r5f', '85600001', 'R5-41', 3, 'Ari Sample', '555-010-0541', '5 Finch Way', :'ca');
select pg_temp.import('r5f');
set role authenticated;
select pg_temp.as_who(:'office');
do $$ begin perform crew_set_job_status(pg_temp.job_of('r5f', '85600001'), 'cancelled'); end $$;
reset role;
select pg_temp.as_who('');
select pg_temp.put('r5f', '85600002', 'R5-41', 5, 'Ari Sample', '555-010-0541', '5 Finch Way', :'ca');
select pg_temp.import('r5f');
select set_config('r5.ari_old', pg_temp.job_of('r5f', '85600001')::text, false);
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ begin perform crew_set_job_status(pg_temp.job_of('r5f', '85600002'), 'in_progress'); end $$;
reset role;
select pg_temp.as_who('');
select pg_temp.mv('r5f', '85600001', jsonb_build_object('starts_at', pg_temp.at(5)));
select pg_temp.import('r5f');
do $$ declare s jobs := pg_temp.job('r5f', '85600002'); begin
  assert pg_temp.job_of('r5f', '85600001') = s.id, 'the old appointment joins the started job';
  assert s.status = 'in_progress' and s.scheduled_start = pg_temp.day(5) and s.booking_flag is null, 'started, on its day: ' || row_to_json(s)::text;
  assert current_setting('r5.ari_old')::uuid = any (s.merged_job_ids) and not exists (select 1 from jobs where id = current_setting('r5.ari_old')::uuid),
    'the reopened job is merged into it (a phone holding it forwards)';
end $$;
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ begin assert pg_temp.crew_cards('r5f') = 1, 'crew A: one card for 5 Finch Way'; end $$;
reset role;
select pg_temp.as_who('');
do $$ begin assert pg_temp.quotes_same(), 'no quote written'; end $$;
\echo '  ok R5 D4 a job brought back beside the started job of its install joins it'

-- ---------------------------------------------------------------------------
do $$ begin assert pg_temp.quotes_same(), 'every quotes row as it was after the last signing'; end $$;
delete from app_settings where key = 'schedule.source';
\echo '  ok'

-- Booked installs are jobs (20261205000001_booked_jobs.sql): the scenarios a sixth review found
-- wrong, each as it now goes, installs scheduled in ServiceMinder. Each section names the defect it
-- shows fixed. Every quotes row is the same, md5 for md5, across every import, link, start,
-- complete, cancel and actuals sync (signing writes the quote as the sign route does, nothing
-- more). Made-up people, 555 numbers and example streets only. Each section imports bookings of
-- its own source, on days counted from today (New York), so the file reads the same on any day it
-- runs.

\set office '00000000-0000-0000-0000-0000000009d2'
\set crewa  '00000000-0000-0000-0000-0000000009d4'
\set crewb  '00000000-0000-0000-0000-0000000009d5'
\set est    '00000000-0000-0000-0000-0000000009d6'
\set ca     'a9b00000-0000-0000-0000-000000000001'
\set cb     'a9b00000-0000-0000-0000-000000000002'

insert into auth.users (id) values (:'office'), (:'crewa'), (:'crewb'), (:'est');
insert into profiles (id, role, full_name) values
  (:'office', 'office', 'Office R6'), (:'crewa', 'crew', 'Crew Lead R6-A'), (:'crewb', 'crew', 'Crew Lead R6-B'), (:'est', 'estimator', 'Estimator R6');
insert into crews (id, name, size, blended_hourly_cost) values (:'ca', 'Crew R6-A', 2, 35), (:'cb', 'Crew R6-B', 2, 35);
insert into crew_members (crew_id, profile_id, is_lead) values (:'ca', :'crewa', true), (:'cb', :'crewb', true);
insert into app_settings (key, value) values ('schedule.source', '"serviceminder"')
on conflict (key) do update set value = excluded.value;

create function pg_temp.quotes_md5() returns text language sql as $$
  select md5(coalesce(string_agg(row_to_json(q)::text, ',' order by q.id), '')) from quotes q
$$;
create function pg_temp.mark() returns void language sql as $$ select set_config('r6.quotes', pg_temp.quotes_md5(), false) $$;
create function pg_temp.quotes_same() returns boolean language sql as $$ select pg_temp.quotes_md5() = current_setting('r6.quotes') $$;

-- Today, and a day n days from today (New York), at noon there, as a ServiceMinder start.
create function pg_temp.today() returns date language sql as $$ select (now() at time zone 'America/New_York')::date $$;
create function pg_temp.at(n int, p_hour int default 12) returns text language sql as $$
  select ((pg_temp.today() + n)::timestamp + make_interval(hours => p_hour)) at time zone 'America/New_York' || ''
$$;
create function pg_temp.day(n int) returns date language sql as $$ select pg_temp.today() + n $$;

create temp table r6_file (src text not null, ext text not null, seq serial, r jsonb not null, primary key (src, ext));
create function pg_temp.put(p_src text, p_ext text, p_contact text, p_day int, p_name text, p_phone text, p_street text,
                            p_crew text, p_extra jsonb default '{}', p_service text default 'Residential Retrofit')
returns void language sql as $$
  insert into r6_file (src, ext, r) values (p_src, p_ext, jsonb_build_object(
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
  update r6_file set r = r || p_patch where src = p_src and ext = p_ext
$$;
create function pg_temp.drop_row(p_src text, p_ext text) returns void language sql as $$
  delete from r6_file where src = p_src and ext = p_ext
$$;
create function pg_temp.import(p_src text) returns jsonb language sql as $$
  select appointments_apply_import(
    jsonb_build_object('source', p_src, 'filename', p_src || '.csv', 'window_start', (pg_temp.today() - 30)::text,
                       'window_end', (pg_temp.today() + 60)::text, 'tz', 'America/New_York'),
    coalesce((select jsonb_agg(r order by seq) from r6_file where src = p_src), '[]'))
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
  insert into customers (id, first_name, last_name, phone) values (('b9b00000-0000-0000-0000-0000000000' || k)::uuid, p_first, 'Sample', p_phone);
  insert into properties (id, customer_id, street, city, zip)
  values (('b9b00000-0000-0000-0000-0000000001' || k)::uuid, ('b9b00000-0000-0000-0000-0000000000' || k)::uuid, p_street, 'Newark', '19713');
  insert into estimates (id, customer_id, property_id, estimator_id, status, coefficient_set_id, pricing_snapshot, pricing_snapshot_hash, crew_id)
  values (('e9b00000-0000-0000-0000-0000000000' || k)::uuid, ('b9b00000-0000-0000-0000-0000000000' || k)::uuid,
          ('b9b00000-0000-0000-0000-0000000001' || k)::uuid, '00000000-0000-0000-0000-0000000009d6', 'sent',
          (select id from coefficient_sets where status = 'active'), '{}', 'r6-' || k, 'a9b00000-0000-0000-0000-000000000001');
  insert into estimate_areas (id, estimate_id, name, job_type, sqft)
  values (('a9b10000-0000-0000-0000-0000000000' || k)::uuid, ('e9b00000-0000-0000-0000-0000000000' || k)::uuid, 'Main attic', 'attic', 900);
  insert into quotes (id, estimate_id, version, status, pdf_path, pdf_sha256, snapshot, public_token_hash, expires_at, sent_by, sent_at)
  values (('f9b00000-0000-0000-0000-0000000000' || k)::uuid, ('e9b00000-0000-0000-0000-0000000000' || k)::uuid, 1, 'sent', 'x/v1.pdf',
          'sha-r6-' || k, ('{"options": [{"tier": "better", "crewDays": 2, "price": 5000, "lines": [{"areaId": "a9b10000-0000-0000-0000-0000000000' || k
                           || '", "kind": "material", "product": "cellulose", "description": "Blown cellulose R-49", "qty": 30, "unit": "bag", "hours": 6}]}]}')::jsonb,
          'r6-token-' || k, now() + interval '30 days', '00000000-0000-0000-0000-0000000009d6', now() - interval '2 days');
  return ('f9b00000-0000-0000-0000-0000000000' || k)::uuid;
end $$;
create function pg_temp.estimate(n int) returns uuid language sql as $$ select ('e9b00000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid $$;
create function pg_temp.qid(n int) returns uuid language sql as $$ select ('f9b00000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid $$;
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
  perform pg_temp.as_who('00000000-0000-0000-0000-0000000009d2');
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
-- Crew actuals as the crew app sends them (sync_job_actuals), as whoever is signed in.
create function pg_temp.actuals(p_job uuid, p_rows jsonb) returns jsonb language sql as $$
  select sync_job_actuals(gen_random_uuid(), p_job, p_rows)
$$;

-- ---------------------------------------------------------------------------
-- R6 D1 "ServiceMinder moves a started job's booking to another day (or crew): crew phones keep the
-- old day, the new day has no card, and a 2-day job shows a phantom Saturday". A crew reads an open
-- job's schedule from its bookings still booked (on a job of two crews, its own): a started job's
-- card is on the days still booked, with the crew they are booked to. The job keeps the day it
-- began on and its flag for the office, which can set it back to Scheduled to follow ServiceMinder.
-- ---------------------------------------------------------------------------
-- (a) Jo (R6-01, 77 Birch Rd): one day, today, crew A, who starts it; ServiceMinder gives the
-- booking to crew B in 5 days.
select pg_temp.put('r6a', '86000001', 'R6-01', 0, 'Jo Moss', '555-010-0601', '77 Birch Rd', :'ca');
select pg_temp.import('r6a');
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ begin perform crew_set_job_status(pg_temp.job_of('r6a', '86000001'), 'in_progress'); end $$;
reset role;
select pg_temp.as_who('');
select pg_temp.mv('r6a', '86000001', jsonb_build_object('starts_at', pg_temp.at(5), 'crew_id', :'cb'));
select pg_temp.import('r6a');
do $$ declare j jobs := pg_temp.job('r6a', '86000001'); begin
  assert j.status = 'in_progress' and j.booking_flag = 'changed_after_start' and j.scheduled_start = pg_temp.day(0)
     and j.crew_id = 'a9b00000-0000-0000-0000-000000000001', 'the office sees the job as crew A started it, flagged: ' || row_to_json(j)::text;
end $$;
set role authenticated;
select pg_temp.as_who(:'crewb');
do $$ declare v jsonb := pg_temp.crew_reads(pg_temp.job_of('r6a', '86000001')); begin
  assert v->>'start' = pg_temp.day(5)::text and (v->>'days')::numeric = 1 and v->'booking_days' = to_jsonb(array[pg_temp.day(5)]),
    'crew B has the house on the day booked to it: ' || coalesce(v::text, 'no row');
end $$;
select pg_temp.as_who(:'crewa');
do $$ declare v jsonb := pg_temp.crew_reads(pg_temp.job_of('r6a', '86000001')); begin
  assert v is not null and is_crew_job(pg_temp.job_of('r6a', '86000001')), 'crew A, which started it, keeps the job (and can send its actuals)';
  assert v->>'start' is null and v->'booking_days' = '[]'::jsonb, 'on no day of its own: the day is crew B''s now: ' || v::text;
end $$;
select pg_temp.as_who(:'office');
do $$ declare v jsonb := pg_temp.crew_reads(pg_temp.job_of('r6a', '86000001')); begin
  assert v->>'start' = pg_temp.day(5)::text and v->'booking_days' = to_jsonb(array[pg_temp.day(5)]), 'the office reads the booked day too: ' || v::text;
end $$;
-- The office's Back to scheduled follows ServiceMinder: crew B's job on its day.
do $$ declare r jsonb; begin r := crew_set_job_status(pg_temp.job_of('r6a', '86000001'), 'scheduled'); end $$;
reset role;
select pg_temp.as_who('');
do $$ declare j jobs := pg_temp.job('r6a', '86000001'); begin
  assert j.status = 'scheduled' and j.scheduled_start = pg_temp.day(5) and j.crew_id = 'a9b00000-0000-0000-0000-000000000002'
     and j.booking_flag is null, 'back to scheduled: the booking''s day and crew: ' || row_to_json(j)::text;
end $$;
-- (b) Lee (R6-02, 88 Cedar Rd): two days apart (day 1 and day 3), crew A, who starts on day 1;
-- ServiceMinder moves day 1 to day 4. Crew A's phone has the house on days 3 and 4, not on day 1
-- and the day after it.
select pg_temp.put('r6a', '86000011', 'R6-02', 1, 'Lee Park', '555-010-0602', '88 Cedar Rd', :'ca');
select pg_temp.put('r6a', '86000012', 'R6-02', 3, 'Lee Park', '555-010-0602', '88 Cedar Rd', :'ca', '{"crew_parts": ["Dense Pack Walls"]}');
select pg_temp.import('r6a');
do $$ begin assert pg_temp.job_of('r6a', '86000011') = pg_temp.job_of('r6a', '86000012'), 'one job of two days'; end $$;
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ begin perform crew_set_job_status(pg_temp.job_of('r6a', '86000011'), 'in_progress'); end $$;
reset role;
select pg_temp.as_who('');
select pg_temp.mv('r6a', '86000011', jsonb_build_object('starts_at', pg_temp.at(4)));
select pg_temp.import('r6a');
do $$ declare j jobs := pg_temp.job('r6a', '86000011'); begin
  assert j.status = 'in_progress' and j.booking_flag = 'changed_after_start' and j.scheduled_start = pg_temp.day(1), 'flagged for the office: ' || row_to_json(j)::text;
end $$;
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ declare v jsonb := pg_temp.crew_reads(pg_temp.job_of('r6a', '86000011')); begin
  assert v->>'start' = pg_temp.day(3)::text and (v->>'days')::numeric = 2 and v->'booking_days' = to_jsonb(array[pg_temp.day(3), pg_temp.day(4)]),
    'crew A reads the days still booked: ' || v::text;
end $$;
reset role;
select pg_temp.as_who('');
do $$ begin assert pg_temp.quotes_same(), 'no quote written'; end $$;
\echo '  ok R6 D1 a started job''s card is on the days still booked, with the crew they are booked to'

-- ---------------------------------------------------------------------------
-- R6 D2 "One house, one day, two ServiceMinder services (Air Sealing + Residential Retrofit) become
-- two jobs; Cancel on the extra job is undone by the next time change". Bookings of the same
-- customer at the same house for the same crew (or one with no crew) whose days touch (the same
-- day, or one carries the other on) are one job whatever their service: there is no extra job to
-- cancel, and a time change keeps the one job as it is.
-- ---------------------------------------------------------------------------
-- (a) Robin (R6-11, 15 Ash St): the visit linked, the quote signed; ServiceMinder books Air
-- Sealing at 7 AM for 4 hours and Residential Retrofit at 11 AM for 6 hours on day 8, crew A.
select pg_temp.quote(11, 'Robin', '(555) 010-0611', '15 Ash St');
select pg_temp.visit('r6b', '86100001', 'R6-11', -5, 'Robin Hale', '555-010-0611', '15 Ash St');
select pg_temp.import('r6b');
select pg_temp.link_visit('r6b', '86100001', 11);
select pg_temp.sign(11);
select pg_temp.put('r6b', '86100002', 'R6-11', 8, 'Robin Hale', '555-010-0611', '15 Ash St', :'ca',
                   jsonb_build_object('starts_at', pg_temp.at(8, 7), 'duration_minutes', 240, 'duration_text', '4 hours',
                                      'parts', '["Air Sealing"]'::jsonb, 'crew_parts', '["Air Sealing"]'::jsonb), 'Air Sealing');
select pg_temp.put('r6b', '86100003', 'R6-11', 8, 'Robin Hale', '555-010-0611', '15 Ash St', :'ca',
                   jsonb_build_object('starts_at', pg_temp.at(8, 11), 'duration_minutes', 360, 'duration_text', '6 hours'));
select pg_temp.import('r6b');
do $$ declare j jobs := pg_temp.job('r6b', '86100003'); begin
  assert pg_temp.job_of('r6b', '86100002') = j.id, 'one house, one day: one job, whatever the service';
  assert j.scheduled_start = pg_temp.day(8) and j.scheduled_days = 1, 'on its day: ' || row_to_json(j)::text;
  assert j.quote_id = pg_temp.qid(11) and j.quote_linked_by = 'visit', 'the signed quote goes on it by itself';
end $$;
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ begin
  assert pg_temp.crew_cards('r6b') = 1, 'crew A has the house once';
  assert (select jsonb_array_length(bookings) from crew_booked_job_view where job_id = pg_temp.job_of('r6b', '86100002')) = 2,
    'its card says what each booking says';
end $$;
reset role;
select pg_temp.as_who('');
-- Two services a week apart, or two crews on two services the same day, are two jobs, as before.
select pg_temp.put('r6b2', '86100011', 'R6-12', 8, 'Ash Twoservice', '555-010-0612', '19 Ash St', :'ca', '{}', 'Air Sealing');
select pg_temp.put('r6b2', '86100012', 'R6-12', 15, 'Ash Twoservice', '555-010-0612', '19 Ash St', :'ca');
select pg_temp.put('r6b2', '86100021', 'R6-14', 8, 'Ash Twocrew', '555-010-0614', '21 Ash St', :'ca');
select pg_temp.put('r6b2', '86100022', 'R6-14', 8, 'Ash Twocrew', '555-010-0614', '21 Ash St', :'cb', '{}', 'Crawl Space');
select pg_temp.import('r6b2');
do $$ begin
  assert pg_temp.job_of('r6b2', '86100011') <> pg_temp.job_of('r6b2', '86100012'), 'another service a week later: a job of its own';
  assert pg_temp.job_of('r6b2', '86100021') <> pg_temp.job_of('r6b2', '86100022'), 'another crew on another service: each crew''s own job';
end $$;
-- (b) ServiceMinder moves the air sealing arrival from 7 AM to 8 AM: still one job, with its
-- quote, and one card (no second job comes back for the office to cancel).
select pg_temp.mv('r6b', '86100002', jsonb_build_object('starts_at', pg_temp.at(8, 8), 'timeframe', '8:00 AM - 8:30 AM'));
select pg_temp.import('r6b');
do $$ declare j jobs := pg_temp.job('r6b', '86100002'); begin
  assert pg_temp.job_of('r6b', '86100003') = j.id and j.status = 'scheduled' and j.quote_id = pg_temp.qid(11),
    'a new arrival time: the same one job, with its quote: ' || row_to_json(j)::text;
end $$;
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ begin assert pg_temp.crew_cards('r6b') = 1, 'crew A: one card for 15 Ash St'; end $$;
reset role;
select pg_temp.as_who('');
do $$ begin assert pg_temp.quotes_same(), 'no quote written'; end $$;
\echo '  ok R6 D2 one customer, one house, one day, one crew: one job whatever the service'

-- ---------------------------------------------------------------------------
-- R6 D3 "The visit chain puts the signed quote on whatever install of the customer is booked first
-- after the estimate (a 2-hour Return Trip, or the Air Sealing day)". A quote goes on a job by
-- itself only when one of its bookings is of a service quotes go on (app_settings
-- schedule.quote_services when the owner set it; else a service named as an install, a retrofit or
-- insulation): a Return Trip or an Air Sealing day never takes it by itself, and still counts, so
-- the quote waits for the office.
-- ---------------------------------------------------------------------------
-- (a) Morgan (R6-21, 21 Fir St): the visit linked, the quote signed; a 2-hour Return Trip (an older
-- job's touch-up) is booked on day 9, then the 2-day attic install on day 21.
select pg_temp.quote(21, 'Morgan', '(555) 010-0621', '21 Fir St');
select pg_temp.visit('r6d', '86300001', 'R6-21', -5, 'Morgan Vale', '555-010-0621', '21 Fir St');
select pg_temp.import('r6d');
select pg_temp.link_visit('r6d', '86300001', 21);
select pg_temp.sign(21);
select pg_temp.put('r6d', '86300002', 'R6-21', 9, 'Morgan Vale', '555-010-0621', '21 Fir St', :'ca',
                   '{"duration_minutes": 120, "duration_text": "2 hours", "parts": [], "crew_parts": []}', 'Return Trip');
select pg_temp.import('r6d');
do $$ begin
  assert (pg_temp.job('r6d', '86300002')).quote_id is null and pg_temp.quote_job(21) is null, 'the return trip takes no quote: it waits';
end $$;
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ begin
  assert not exists (select 1 from crew_job_view where job_id = pg_temp.job_of('r6d', '86300002')), 'no attic scope on the return trip''s card';
end $$;
reset role;
select pg_temp.as_who('');
select pg_temp.put('r6d', '86300003', 'R6-21', 21, 'Morgan Vale', '555-010-0621', '21 Fir St', :'ca', '{"duration_minutes": 2880, "duration_text": "2 days"}');
select pg_temp.import('r6d');
do $$ begin
  assert (pg_temp.job('r6d', '86300002')).quote_id is null, 'the return trip still has none';
  assert (select bool_and(not by_itself) from booked_quote_pairs() where quote_id = pg_temp.qid(21) and job_id = pg_temp.job_of('r6d', '86300002'))
     and (select bool_and(by_itself) from booked_quote_pairs() where quote_id = pg_temp.qid(21) and job_id = pg_temp.job_of('r6d', '86300003')),
    'the install may take it, the return trip never by itself';
  assert pg_temp.quote_job(21) is null, 'two installs since the visit: the quote waits for the office';
end $$;
set role authenticated;
select pg_temp.as_who(:'office');
do $$ declare r jsonb; begin r := link_job_quote(pg_temp.job_of('r6d', '86300003'), pg_temp.qid(21)); end $$;
reset role;
select pg_temp.as_who('');
do $$ begin assert (pg_temp.job('r6d', '86300003')).quote_id = pg_temp.qid(21), 'the office links the install'; end $$;
-- (b) Sky (R6-22, 22 Fir St): Air Sealing on day 10 in one import, Residential Retrofit on day 11
-- in the next. The air sealing day takes no quote; the retrofit carries it on (one job), which takes it.
select pg_temp.quote(22, 'Sky', '(555) 010-0622', '22 Fir St');
select pg_temp.visit('r6e', '86310001', 'R6-22', -5, 'Sky Noor', '555-010-0622', '22 Fir St');
select pg_temp.import('r6e');
select pg_temp.link_visit('r6e', '86310001', 22);
select pg_temp.sign(22);
select pg_temp.put('r6e', '86310002', 'R6-22', 10, 'Sky Noor', '555-010-0622', '22 Fir St', :'ca',
                   '{"duration_minutes": 240, "duration_text": "4 hours", "parts": ["Air Sealing"], "crew_parts": ["Air Sealing"]}', 'Air Sealing');
select pg_temp.import('r6e');
do $$ begin assert pg_temp.quote_job(22) is null, 'the air sealing day takes no quote by itself'; end $$;
select pg_temp.put('r6e', '86310003', 'R6-22', 11, 'Sky Noor', '555-010-0622', '22 Fir St', :'ca');
select pg_temp.import('r6e');
do $$ declare j jobs := pg_temp.job('r6e', '86310003'); begin
  assert pg_temp.job_of('r6e', '86310002') = j.id and j.scheduled_start = pg_temp.day(10) and j.scheduled_days = 2,
    'the retrofit carries the air sealing day on: one job of two days: ' || row_to_json(j)::text;
  assert j.quote_id = pg_temp.qid(22), 'the job with the retrofit takes the quote';
end $$;
-- (c) The owner's list: a service the owner lists takes a quote by itself; one not listed does not.
insert into app_settings (key, value) values ('schedule.quote_services', '["Crawlspace Encapsulation"]')
on conflict (key) do update set value = excluded.value;
select pg_temp.quote(23, 'Kit', '(555) 010-0623', '23 Fir St');
select pg_temp.visit('r6f', '86320001', 'R6-23', -5, 'Kit Sample', '555-010-0623', '23 Fir St');
select pg_temp.import('r6f');
select pg_temp.link_visit('r6f', '86320001', 23);
select pg_temp.sign(23);
select pg_temp.put('r6f', '86320002', 'R6-23', 12, 'Kit Sample', '555-010-0623', '23 Fir St', :'ca', '{}', 'Crawlspace  encapsulation');
select pg_temp.quote(24, 'Kat', '(555) 010-0624', '24 Fir St');
select pg_temp.visit('r6f', '86320011', 'R6-24', -5, 'Kat Sample', '555-010-0624', '24 Fir St');
select pg_temp.import('r6f');
select pg_temp.link_visit('r6f', '86320011', 24);
select pg_temp.sign(24);
select pg_temp.put('r6f', '86320012', 'R6-24', 12, 'Kat Sample', '555-010-0624', '24 Fir St', :'ca');
select pg_temp.import('r6f');
do $$ begin
  assert (pg_temp.job('r6f', '86320002')).quote_id = pg_temp.qid(23), 'a listed service takes the quote by itself';
  assert (pg_temp.job('r6f', '86320012')).quote_id is null and pg_temp.quote_job(24) is null,
    'with the owner''s list, a service not on it (Residential Retrofit) does not';
  assert not has_function_privilege('authenticated', 'booking_takes_quote(text)', 'execute')
     and not has_function_privilege('anon', 'booking_takes_quote(text)', 'execute'), 'the server''s own';
end $$;
delete from app_settings where key = 'schedule.quote_services';
do $$ begin assert pg_temp.quotes_same(), 'no quote written'; end $$;
\echo '  ok R6 D3 a return trip or an air sealing day never takes the install''s quote by itself'

-- ---------------------------------------------------------------------------
-- R6 D4 "When ServiceMinder moves a completed job's booking to another crew, that crew gets the
-- first crew's completed job on its phone and can overwrite its actuals". A booking after a
-- completed job's work (booking_after_work) makes no crew a crew of that job: the other crew has
-- the booking as a booked install, and cannot read or write the job.
-- ---------------------------------------------------------------------------
-- (a) Alex (R6-31, 11 Example Rd): one booking today, crew A starts it, enters the whole job's
-- actuals and completes it; ServiceMinder gives the booking to crew B in 6 days.
select pg_temp.put('r6g', '86400001', 'R6-31', 0, 'Alex Sample', '555-010-0631', '11 Example Rd', :'ca');
select pg_temp.import('r6g');
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ declare r jsonb; begin
  perform crew_set_job_status(pg_temp.job_of('r6g', '86400001'), 'in_progress');
  r := pg_temp.actuals(pg_temp.job_of('r6g', '86400001'), jsonb_build_array(jsonb_build_object(
         'id', gen_random_uuid(), 'area_id', null, 'product', null, 'actual_hours', 14, 'actual_drive_minutes', 25,
         'actual_days', 1, 'actual_crew_size', 2, 'notes', 'Crew A whole attic done')));
  assert r->>'status' = 'applied', 'crew A''s actuals: ' || r::text;
  perform crew_set_job_status(pg_temp.job_of('r6g', '86400001'), 'completed');
end $$;
reset role;
select pg_temp.as_who('');
select pg_temp.mv('r6g', '86400001', jsonb_build_object('starts_at', pg_temp.at(6), 'crew_id', :'cb'));
select pg_temp.import('r6g');
do $$ declare j jobs := pg_temp.job('r6g', '86400001'); begin
  assert j.status = 'completed' and j.crew_id = 'a9b00000-0000-0000-0000-000000000001', 'crew A''s completed job: ' || row_to_json(j)::text;
end $$;
set role authenticated;
select pg_temp.as_who(:'crewb');
do $$ declare ok boolean := false; begin
  assert not is_crew_job(pg_temp.job_of('r6g', '86400001')), 'crew B is no crew of crew A''s completed job';
  assert not exists (select 1 from crew_booked_job_view where job_id = pg_temp.job_of('r6g', '86400001')), 'nor on crew B''s phone';
  assert exists (select 1 from crew_appointment_view where appointment_id = pg_temp.appt('r6g', '86400001') and job_id is null
                                                       and (starts_at at time zone 'America/New_York')::date = pg_temp.day(6)),
    'crew B has the booking as a booked install on its day';
  begin
    perform pg_temp.actuals(pg_temp.job_of('r6g', '86400001'), jsonb_build_array(jsonb_build_object(
              'id', gen_random_uuid(), 'area_id', null, 'product', null, 'actual_hours', 6, 'actual_drive_minutes', 35,
              'actual_days', 1, 'actual_crew_size', 1, 'notes', 'Crew B')));
  exception when insufficient_privilege then ok := true;
  end;
  assert ok, 'crew B cannot write crew A''s actuals';
  begin
    perform crew_set_job_status(pg_temp.job_of('r6g', '86400001'), 'in_progress');
    ok := false;
  exception when insufficient_privilege then ok := true;
  end;
  assert ok, 'nor change its status';
end $$;
select pg_temp.as_who(:'crewa');
do $$ begin
  assert (select status from crew_booked_job_view where job_id = pg_temp.job_of('r6g', '86400001')) = 'completed', 'crew A still has its completed job';
end $$;
reset role;
select pg_temp.as_who('');
do $$ begin
  assert (select actual_hours = 14 and actual_drive_minutes = 25 and actual_crew_size = 2 and notes = 'Crew A whole attic done'
            from job_actuals where job_id = pg_temp.job_of('r6g', '86400001') and area_id is null), 'crew A''s actuals as it entered them';
end $$;
-- (b) Bo (R6-32, 13 Example Rd): the same with a signed quote the office linked: crew B reads none
-- of its scope.
select pg_temp.quote(32, 'Bo', '(555) 010-0632', '13 Example Rd');
select pg_temp.put('r6g', '86410001', 'R6-32', 0, 'Bo Sample', '555-010-0632', '13 Example Rd', :'ca');
select pg_temp.import('r6g');
select pg_temp.sign(32);
set role authenticated;
select pg_temp.as_who(:'office');
do $$ declare r jsonb; begin r := link_job_quote(pg_temp.job_of('r6g', '86410001'), pg_temp.qid(32)); end $$;
select pg_temp.as_who(:'crewa');
do $$ begin
  perform crew_set_job_status(pg_temp.job_of('r6g', '86410001'), 'in_progress');
  perform crew_set_job_status(pg_temp.job_of('r6g', '86410001'), 'completed');
end $$;
reset role;
select pg_temp.as_who('');
select pg_temp.mv('r6g', '86410001', jsonb_build_object('starts_at', pg_temp.at(6), 'crew_id', :'cb'));
select pg_temp.import('r6g');
set role authenticated;
select pg_temp.as_who(:'crewb');
do $$ begin
  assert not exists (select 1 from crew_job_view where job_id = pg_temp.job_of('r6g', '86410001')), 'crew B reads none of crew A''s signed scope';
end $$;
select pg_temp.as_who(:'crewa');
do $$ begin
  assert exists (select 1 from crew_job_view where job_id = pg_temp.job_of('r6g', '86410001')), 'crew A still does';
end $$;
reset role;
select pg_temp.as_who('');
do $$ begin assert pg_temp.quotes_same(), 'no quote written'; end $$;
\echo '  ok R6 D4 a booking moved past a completed job''s work makes no other crew its crew'

-- ---------------------------------------------------------------------------
-- R6 D5 "A crew's Undo start on a started job whose booking left ServiceMinder cancels it for
-- good". A started job is never cancelled because its booking is gone: back to scheduled, it stays
-- open, flagged for the office. A crew cannot set such a job back to scheduled (the office
-- decides), and a job with the crew's actuals on the quote's areas never lets its quote wait.
-- ---------------------------------------------------------------------------
-- Pat (R6-41, 15 Example Rd): quote 41 linked by the office; crew A starts and saves the attic's
-- actuals; ServiceMinder no longer lists the booking.
select pg_temp.quote(41, 'Pat', '(555) 010-0641', '15 Example Rd');
select pg_temp.put('r6h', '86600001', 'R6-41', 0, 'Pat Sample', '555-010-0641', '15 Example Rd', :'ca');
select pg_temp.import('r6h');
select pg_temp.sign(41);
select set_config('r6.pat', pg_temp.job_of('r6h', '86600001')::text, false);
set role authenticated;
select pg_temp.as_who(:'office');
do $$ declare r jsonb; begin r := link_job_quote(current_setting('r6.pat')::uuid, pg_temp.qid(41)); end $$;
select pg_temp.as_who(:'crewa');
do $$ declare r jsonb; begin
  perform crew_set_job_status(current_setting('r6.pat')::uuid, 'in_progress');
  r := pg_temp.actuals(current_setting('r6.pat')::uuid, jsonb_build_array(jsonb_build_object(
         'id', gen_random_uuid(), 'area_id', 'a9b10000-0000-0000-0000-000000000041', 'product', 'cellulose',
         'actual_material_qty', 58, 'actual_material_unit', 'bag', 'actual_hours', 11)));
  assert r->>'status' = 'applied' and (r->>'rows')::int = 1, 'the attic''s actuals: ' || r::text;
end $$;
reset role;
select pg_temp.as_who('');
select pg_temp.drop_row('r6h', '86600001');
select pg_temp.import('r6h');
do $$ declare j jobs := (select j from jobs j where j.id = current_setting('r6.pat')::uuid); begin
  assert j.status = 'in_progress' and j.booking_flag = 'booking_removed', 'started, flagged: ' || row_to_json(j)::text;
end $$;
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ declare ok boolean := false; begin
  begin
    perform crew_set_job_status(current_setting('r6.pat')::uuid, 'scheduled');
  exception when object_not_in_prerequisite_state then ok := true;
  end;
  assert ok, 'the crew cannot undo the start of a job whose booking left ServiceMinder';
  assert (select status from crew_booked_job_view where job_id = current_setting('r6.pat')::uuid) = 'in_progress', 'still in progress';
end $$;
-- The office sets it back to scheduled: open, flagged, with its quote; never cancelled.
select pg_temp.as_who(:'office');
do $$ declare r jsonb; begin r := crew_set_job_status(current_setting('r6.pat')::uuid, 'scheduled'); end $$;
reset role;
select pg_temp.as_who('');
do $$ declare j jobs := (select j from jobs j where j.id = current_setting('r6.pat')::uuid); begin
  assert j.status = 'scheduled' and not j.cancelled_by_booking and j.booking_flag = 'booking_removed' and j.quote_id = pg_temp.qid(41),
    'back to scheduled, never cancelled by the booking: ' || row_to_json(j)::text;
  assert not job_lets_quote_wait(j), 'its quote stays on it';
  -- A job cancelled by its booking with the crew's actuals on the quote's areas never lets the quote wait.
  j.status := 'cancelled'; j.cancelled_by_booking := true;
  assert not job_lets_quote_wait(j), 'actuals on the quote''s areas keep the quote';
end $$;
-- An import after it changes nothing; the crew still has it.
select pg_temp.import('r6h');
do $$ begin
  assert (select status from jobs where id = current_setting('r6.pat')::uuid) = 'scheduled', 'still open';
end $$;
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ begin
  assert exists (select 1 from crew_booked_job_view where job_id = current_setting('r6.pat')::uuid and booking_flag = 'booking_removed'),
    'on the crew''s phone, flagged';
end $$;
select pg_temp.as_who(:'office');
do $$ declare r jsonb; begin
  r := crew_set_job_status(current_setting('r6.pat')::uuid, 'in_progress');
  assert r->>'status' = 'in_progress', 'and the office can put it back in progress';
end $$;
reset role;
select pg_temp.as_who('');
do $$ begin assert pg_temp.quotes_same(), 'no quote written'; end $$;
\echo '  ok R6 D5 a started job is never cancelled because its booking left ServiceMinder'

-- ---------------------------------------------------------------------------
do $$ begin assert pg_temp.quotes_same(), 'every quotes row as it was after the last signing'; end $$;
delete from app_settings where key = 'schedule.source';
\echo '  ok'

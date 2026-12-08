-- Booked installs are jobs (20261205000001_booked_jobs.sql): the scenarios a fourth review found
-- wrong, each as it now goes, installs scheduled in ServiceMinder. Each section names the defect it
-- shows fixed. Every quotes row is the same, md5 for md5, across every import, link, split, merge and
-- cancel (signing writes the quote as the sign route does, nothing more), and every appointments row
-- across what is not an import or a visit's link. Made-up people, 555 numbers and example streets
-- only. Each section imports bookings of its own source, on days counted from today (New York); a
-- section about a weekend counts from the next Friday or Monday, so the file reads the same on any
-- day it runs.

\set office '00000000-0000-0000-0000-0000000009b2'
\set crewa  '00000000-0000-0000-0000-0000000009b4'
\set crewb  '00000000-0000-0000-0000-0000000009b5'
\set est    '00000000-0000-0000-0000-0000000009b6'
\set ca     'a8900000-0000-0000-0000-000000000001'
\set cb     'a8900000-0000-0000-0000-000000000002'

insert into auth.users (id) values (:'office'), (:'crewa'), (:'crewb'), (:'est');
insert into profiles (id, role, full_name) values
  (:'office', 'office', 'Office R4'), (:'crewa', 'crew', 'Crew Lead R4-A'), (:'crewb', 'crew', 'Crew Lead R4-B'), (:'est', 'estimator', 'Estimator R4');
insert into crews (id, name, size, blended_hourly_cost) values (:'ca', 'Crew R4-A', 2, 35), (:'cb', 'Crew R4-B', 2, 35);
insert into crew_members (crew_id, profile_id, is_lead) values (:'ca', :'crewa', true), (:'cb', :'crewb', true);
insert into app_settings (key, value) values ('schedule.source', '"serviceminder"')
on conflict (key) do update set value = excluded.value;

create function pg_temp.quotes_md5() returns text language sql as $$
  select md5(coalesce(string_agg(row_to_json(q)::text, ',' order by q.id), '')) from quotes q
$$;
create function pg_temp.appts_md5() returns text language sql as $$
  select md5(coalesce(string_agg(row_to_json(a)::text, ',' order by a.id), '')) from appointments a
$$;
create function pg_temp.mark() returns void language sql as $$
  select set_config('r4.quotes', pg_temp.quotes_md5(), false), set_config('r4.appts', pg_temp.appts_md5(), false)
$$;
create function pg_temp.quotes_same() returns boolean language sql as $$ select pg_temp.quotes_md5() = current_setting('r4.quotes') $$;
create function pg_temp.appts_same() returns boolean language sql as $$ select pg_temp.appts_md5() = current_setting('r4.appts') $$;

-- Today, and a day n days from today (New York), at noon there (or another hour), as a ServiceMinder start.
create function pg_temp.today() returns date language sql as $$ select (now() at time zone 'America/New_York')::date $$;
create function pg_temp.at(n int, p_hour int default 12) returns text language sql as $$
  select ((pg_temp.today() + n)::timestamp + make_interval(hours => p_hour)) at time zone 'America/New_York' || ''
$$;
create function pg_temp.day(n int) returns date language sql as $$ select pg_temp.today() + n $$;
-- Days from today to the next given weekday (ISO: 1 Monday ... 5 Friday), at least 3 days away.
create function pg_temp.next_dow(p_dow int) returns int language sql as $$
  select 3 + ((p_dow - extract(isodow from pg_temp.today() + 3)::int + 7) % 7)
$$;

create temp table r4_file (src text not null, ext text not null, seq serial, r jsonb not null, primary key (src, ext));
create function pg_temp.put(p_src text, p_ext text, p_contact text, p_day int, p_name text, p_phone text, p_street text,
                            p_crew text, p_extra jsonb default '{}', p_service text default 'Residential Retrofit')
returns void language sql as $$
  insert into r4_file (src, ext, r) values (p_src, p_ext, jsonb_build_object(
    'external_id', p_ext, 'external_contact_id', p_contact, 'service', p_service, 'kind', 'install',
    'starts_at', pg_temp.at(p_day), 'duration_minutes', 480, 'duration_text', '8 hours', 'timeframe', '7:00 AM - 7:30 AM',
    'customer_name', p_name, 'email', null, 'phone', p_phone, 'street', p_street, 'street2', null,
    'city', 'Newark', 'state', 'DE', 'zip', '19713', 'parts', '["Air Sealing"]'::jsonb,
    'crew_parts', '["Air Sealing"]'::jsonb, 'agent_name', 'Agent Example', 'additional_agents', '[]'::jsonb,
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
  update r4_file set r = r || p_patch where src = p_src and ext = p_ext
$$;
create function pg_temp.drop_row(p_src text, p_ext text) returns void language sql as $$
  delete from r4_file where src = p_src and ext = p_ext
$$;
create function pg_temp.import(p_src text) returns jsonb language sql as $$
  select appointments_apply_import(
    jsonb_build_object('source', p_src, 'filename', p_src || '.csv', 'window_start', (pg_temp.today() - 30)::text,
                       'window_end', (pg_temp.today() + 60)::text, 'tz', 'America/New_York'),
    coalesce((select jsonb_agg(r order by seq) from r4_file where src = p_src), '[]'))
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
-- Quote n, sent, for a customer at a street (ZIP 19713), on an estimate with one area.
create function pg_temp.quote(n int, p_first text, p_phone text, p_street text) returns uuid language plpgsql as $$
declare k text := lpad(n::text, 2, '0');
begin
  insert into customers (id, first_name, last_name, phone) values (('b8900000-0000-0000-0000-0000000000' || k)::uuid, p_first, 'Sample', p_phone);
  insert into properties (id, customer_id, street, city, zip)
  values (('b8900000-0000-0000-0000-0000000001' || k)::uuid, ('b8900000-0000-0000-0000-0000000000' || k)::uuid, p_street, 'Newark', '19713');
  insert into estimates (id, customer_id, property_id, estimator_id, status, coefficient_set_id, pricing_snapshot, pricing_snapshot_hash, crew_id)
  values (('e8900000-0000-0000-0000-0000000000' || k)::uuid, ('b8900000-0000-0000-0000-0000000000' || k)::uuid,
          ('b8900000-0000-0000-0000-0000000001' || k)::uuid, '00000000-0000-0000-0000-0000000009b6', 'sent',
          (select id from coefficient_sets where status = 'active'), '{}', 'r4-' || k, 'a8900000-0000-0000-0000-000000000001');
  insert into estimate_areas (id, estimate_id, name, job_type, sqft)
  values (('a8910000-0000-0000-0000-0000000000' || k)::uuid, ('e8900000-0000-0000-0000-0000000000' || k)::uuid, 'Main attic', 'attic', 900);
  insert into quotes (id, estimate_id, version, status, pdf_path, pdf_sha256, snapshot, public_token_hash, expires_at, sent_by, sent_at)
  values (('f8900000-0000-0000-0000-0000000000' || k)::uuid, ('e8900000-0000-0000-0000-0000000000' || k)::uuid, 1, 'sent', 'x/v1.pdf',
          'sha-r4-' || k, '{"options": [{"tier": "better", "crewDays": 2, "price": 5000}]}', 'r4-token-' || k, now() + interval '30 days',
          '00000000-0000-0000-0000-0000000009b6', now() - interval '2 days');
  return ('f8900000-0000-0000-0000-0000000000' || k)::uuid;
end $$;
create function pg_temp.estimate(n int) returns uuid language sql as $$ select ('e8900000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid $$;
create function pg_temp.qid(n int) returns uuid language sql as $$ select ('f8900000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid $$;
create function pg_temp.area(n int) returns uuid language sql as $$ select ('a8910000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid $$;
grant execute on function pg_temp.estimate(int), pg_temp.qid(int), pg_temp.area(int) to authenticated;
-- Quote n signed, as the sign route writes it (the hard rule's mark moves with it).
create function pg_temp.sign(n int) returns uuid language plpgsql as $$
begin
  update quotes set status = 'signed', signed_tier = 'better', signed_price = 5000, signed_at = now(), signer_name = 'Signer Sample'
   where id = pg_temp.qid(n);
  perform pg_temp.mark();
  return (select id from jobs where quote_id = pg_temp.qid(n));
end $$;
-- The office links a visit to an estimate, as the Schedule does.
create function pg_temp.link_visit(p_src text, p_ext text, n int) returns boolean language plpgsql as $$
declare ok boolean;
begin
  perform pg_temp.as_who('00000000-0000-0000-0000-0000000009b2');
  set local role authenticated;
  ok := link_appointment_estimate(pg_temp.appt(p_src, p_ext), pg_temp.estimate(n));
  reset role;
  perform pg_temp.as_who('');
  perform set_config('r4.appts', pg_temp.appts_md5(), false);
  return ok;
end $$;
create function pg_temp.quote_job(n int) returns uuid language sql as $$ select id from jobs where quote_id = pg_temp.qid(n) $$;

select pg_temp.mark();

-- ---------------------------------------------------------------------------
-- R4 "A carry-on day booked after the crew started (Friday install, Monday finish) becomes a
-- second job and a second crew card for the same house". A job under way takes a day that carries
-- the install on: within 2 working days after its last booked day (a weekend in between does not
-- count). A day that bridges the gap to a later job of the install, booked meanwhile, makes the two
-- one job, the started one, whatever order the days were imported in.
-- ---------------------------------------------------------------------------
-- (a) 99 Example Ter: a Friday install; the crew starts it; it runs over, and the office books the
-- Monday, then the Tuesday, and later a return visit the Monday after.
select set_config('r4.fri', pg_temp.next_dow(5)::text, false);
select pg_temp.put('r4a', '84000001', 'R4-01', current_setting('r4.fri')::int, 'Robin Sample', '555-010-0401', '99 Example Ter', :'ca');
select pg_temp.import('r4a');
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ begin perform crew_set_job_status(pg_temp.job_of('r4a', '84000001'), 'in_progress'); end $$;
reset role;
select pg_temp.as_who('');
select pg_temp.put('r4a', '84000002', 'R4-01', current_setting('r4.fri')::int + 3, 'Robin Sample', '555-010-0401', '99 Example Ter', :'ca');
select pg_temp.import('r4a');
do $$ begin
  assert pg_temp.job_of('r4a', '84000002') = pg_temp.job_of('r4a', '84000001'),
    'the Monday after the started Friday install carries it on: one job';
end $$;
select pg_temp.put('r4a', '84000003', 'R4-01', current_setting('r4.fri')::int + 4, 'Robin Sample', '555-010-0401', '99 Example Ter', :'ca');
select pg_temp.put('r4a', '84000004', 'R4-01', current_setting('r4.fri')::int + 10, 'Robin Sample', '555-010-0401', '99 Example Ter', :'ca',
                   '{"notes": "Return visit: garage ceiling missed"}');
select pg_temp.import('r4a');
do $$ declare j jobs := pg_temp.job('r4a', '84000001'); begin
  assert pg_temp.job_of('r4a', '84000003') = j.id, 'the Tuesday too';
  assert pg_temp.job_of('r4a', '84000004') <> j.id, 'a return visit the Monday after is a job of its own';
  assert j.status = 'in_progress' and j.scheduled_start = pg_temp.day(current_setting('r4.fri')::int), 'the started job keeps its first day: ' || row_to_json(j)::text;
end $$;
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ begin
  assert pg_temp.crew_cards('r4a') = 2, 'crew A: one card for the install, one for the return visit';
  assert (select booking_days from crew_booked_job_view where job_id = pg_temp.job_of('r4a', '84000001'))
         = array[pg_temp.day(current_setting('r4.fri')::int), pg_temp.day(current_setting('r4.fri')::int + 3), pg_temp.day(current_setting('r4.fri')::int + 4)],
    'the install''s card has Friday, Monday and Tuesday';
end $$;
reset role;
select pg_temp.as_who('');
-- (b) 97 Example Ter: a Monday install, started; a Thursday day is booked (a job of its own: 3 days
-- after), then the Tuesday that carries the install on to it. One job, as if read in another order.
select set_config('r4.mon', pg_temp.next_dow(1)::text, false);
select pg_temp.put('r4b', '84100001', 'R4-02', current_setting('r4.mon')::int, 'Sam Sample', '555-010-0402', '97 Example Ter', :'ca');
select pg_temp.import('r4b');
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ begin perform crew_set_job_status(pg_temp.job_of('r4b', '84100001'), 'in_progress'); end $$;
reset role;
select pg_temp.as_who('');
select pg_temp.put('r4b', '84100003', 'R4-02', current_setting('r4.mon')::int + 3, 'Sam Sample', '555-010-0402', '97 Example Ter', :'ca');
select pg_temp.import('r4b');
do $$ begin
  assert pg_temp.job_of('r4b', '84100003') <> pg_temp.job_of('r4b', '84100001'), 'the Thursday alone does not carry Monday on';
end $$;
select set_config('r4.thu_job', pg_temp.job_of('r4b', '84100003')::text, false);
select pg_temp.put('r4b', '84100002', 'R4-02', current_setting('r4.mon')::int + 1, 'Sam Sample', '555-010-0402', '97 Example Ter', :'ca');
select pg_temp.import('r4b');
do $$ declare j jobs := pg_temp.job('r4b', '84100001'); begin
  assert cardinality(pg_temp.jobs_of('r4b')) = 1, 'the Tuesday bridges Monday and Thursday: one job';
  assert j.status = 'in_progress' and j.scheduled_start = pg_temp.day(current_setting('r4.mon')::int) and j.scheduled_days = 3,
    'the started job, of three days: ' || row_to_json(j)::text;
  assert (select count(*) from audit_log where action = 'job.merged' and row_id = j.id::text) = 1, 'audited';
end $$;
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ begin assert pg_temp.crew_cards('r4b') = 1, 'crew A: one card for 97 Example Ter'; end $$;
reset role;
select pg_temp.as_who('');
-- (c) 95 Example Ter: a Monday install, started; a Thursday day and a day 9 days later booked
-- (two jobs of their own); the later one moves to the Saturday. The started job cannot take it, but
-- the Thursday job can: one job of the Thursday and the Saturday, beside the started one.
select pg_temp.put('r4b3', '84110001', 'R4-03', current_setting('r4.mon')::int, 'Tay Sample', '555-010-0403', '95 Example Ter', :'ca');
select pg_temp.import('r4b3');
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ begin perform crew_set_job_status(pg_temp.job_of('r4b3', '84110001'), 'in_progress'); end $$;
reset role;
select pg_temp.as_who('');
select pg_temp.put('r4b3', '84110002', 'R4-03', current_setting('r4.mon')::int + 3, 'Tay Sample', '555-010-0403', '95 Example Ter', :'ca');
select pg_temp.put('r4b3', '84110003', 'R4-03', current_setting('r4.mon')::int + 12, 'Tay Sample', '555-010-0403', '95 Example Ter', :'ca');
select pg_temp.import('r4b3');
do $$ begin assert cardinality(pg_temp.jobs_of('r4b3')) = 3, 'three jobs: the started Monday, the Thursday, 9 days after it'; end $$;
select pg_temp.mv('r4b3', '84110003', jsonb_build_object('starts_at', pg_temp.at(current_setting('r4.mon')::int + 5)));
select pg_temp.import('r4b3');
do $$ begin
  assert pg_temp.job_of('r4b3', '84110003') = pg_temp.job_of('r4b3', '84110002') and pg_temp.job_of('r4b3', '84110002') <> pg_temp.job_of('r4b3', '84110001'),
    'the Saturday joins the Thursday job; the started Monday stays as it is';
end $$;
do $$ begin assert pg_temp.quotes_same(), 'no quote written'; end $$;
\echo '  ok R4 a carry-on day after a weekend joins the started job; a day that bridges the gap makes one job'

-- ---------------------------------------------------------------------------
-- R4 "A second signed quote for the same house, installed the same week, can never go on any job".
-- The office makes a booking a job of its own (split_job_booking), and links the second quote to
-- it; an import never puts the two together again.
-- ---------------------------------------------------------------------------
-- Rory (R4-11), 100 Juliet St: the attic estimate made from the visit, a crawlspace estimate at the
-- door. Both signed; the attic booked in 10 days and the crawlspace 2 days later, same service.
select pg_temp.quote(11, 'Rory', '(555) 010-0411', '100 Juliet St');
select pg_temp.quote(12, 'Rory', '(555) 010-0411', '100 Juliet St');
select pg_temp.visit('r4g', '84200001', 'R4-11', -5, 'Rory Sample', '555-010-0411', '100 Juliet St');
select pg_temp.import('r4g');
select pg_temp.link_visit('r4g', '84200001', 11);
select pg_temp.sign(11);
select pg_temp.sign(12);
select pg_temp.put('r4g', '84200002', 'R4-11', 10, 'Rory Sample', '555-010-0411', '100 Juliet St', :'ca', '{"notes": "Attic"}');
select pg_temp.put('r4g', '84200003', 'R4-11', 12, 'Rory Sample', '555-010-0411', '100 Juliet St', :'ca', '{"notes": "Crawlspace"}');
select pg_temp.import('r4g');
do $$ begin
  assert pg_temp.job_of('r4g', '84200002') = pg_temp.job_of('r4g', '84200003') and (pg_temp.job('r4g', '84200002')).quote_id = pg_temp.qid(11),
    'one job of both days, with the attic quote (the visit''s)';
end $$;
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ declare ok boolean := false; begin
  begin
    perform split_job_booking(pg_temp.job_of('r4g', '84200002'), pg_temp.appt('r4g', '84200003'));
  exception when insufficient_privilege then ok := true;
  end;
  assert ok, 'a crew cannot split a job';
end $$;
select pg_temp.as_who(:'office');
do $$ declare v_new uuid; r jsonb; begin
  v_new := split_job_booking(pg_temp.job_of('r4g', '84200002'), pg_temp.appt('r4g', '84200003'));
  assert v_new = pg_temp.job_of('r4g', '84200003') and v_new <> pg_temp.job_of('r4g', '84200002'), 'the crawlspace day is a job of its own';
  assert (pg_temp.job('r4g', '84200003')).scheduled_start = pg_temp.day(12) and (pg_temp.job('r4g', '84200003')).quote_id is null,
    'on its day, with no quote yet';
  assert (pg_temp.job('r4g', '84200002')).scheduled_days = 1 and (pg_temp.job('r4g', '84200002')).quote_id = pg_temp.qid(11),
    'the attic job keeps its day and its quote';
  r := link_job_quote(v_new, pg_temp.qid(12));
  assert (pg_temp.job('r4g', '84200003')).quote_id = pg_temp.qid(12), 'Link: the crawlspace quote goes on it';
end $$;
do $$ declare ok boolean := false; begin
  begin
    perform split_job_booking(pg_temp.job_of('r4g', '84200003'), pg_temp.appt('r4g', '84200003'));
  exception when invalid_parameter_value then ok := true;
  end;
  assert ok, 'a job keeps at least one booking';
end $$;
reset role;
select pg_temp.as_who('');
-- The office unlinks the crawlspace quote; ServiceMinder moves the crawlspace a day earlier; the
-- office cancels, reopens and links again: never one job again.
set role authenticated;
select pg_temp.as_who(:'office');
do $$ declare r jsonb; begin r := unlink_job_quote(pg_temp.job_of('r4g', '84200003')); end $$;
reset role;
select pg_temp.as_who('');
select pg_temp.mv('r4g', '84200003', jsonb_build_object('starts_at', pg_temp.at(11)));
select pg_temp.import('r4g');
do $$ begin
  assert pg_temp.job_of('r4g', '84200003') <> pg_temp.job_of('r4g', '84200002'), 'moved, with no quote: still a job of its own';
end $$;
set role authenticated;
select pg_temp.as_who(:'office');
do $$ declare r jsonb; begin
  r := crew_set_job_status(pg_temp.job_of('r4g', '84200003'), 'cancelled');
  r := crew_set_job_status(pg_temp.job_of('r4g', '84200003'), 'scheduled');
  r := link_job_quote(pg_temp.job_of('r4g', '84200003'), pg_temp.qid(12));
end $$;
select pg_temp.as_who(:'crewa');
do $$ begin
  assert pg_temp.crew_cards('r4g') = 2, 'crew A: a card for each quote''s day';
  assert (select count(distinct job_id) from crew_job_view where job_id = any (pg_temp.jobs_of('r4g'))) = 2, 'each with its signed scope';
end $$;
reset role;
select pg_temp.as_who('');
do $$ begin
  assert pg_temp.job_of('r4g', '84200003') <> pg_temp.job_of('r4g', '84200002') and (pg_temp.job('r4g', '84200003')).scheduled_start = pg_temp.day(11)
     and (pg_temp.job('r4g', '84200003')).quote_id = pg_temp.qid(12), 'still two jobs, the crawlspace on its new day with its quote';
  assert (select count(*) from audit_log where action = 'job.booking_split' and row_id = pg_temp.job_of('r4g', '84200002')::text) = 1, 'audited';
  assert pg_temp.quotes_same(), 'no quote written';
end $$;
\echo '  ok R4 the office gives a second quote''s booking a job of its own'

-- ---------------------------------------------------------------------------
-- R4 "After the office cancels a job in Koala and the customer later rebooks, the signed quote is
-- stuck on the cancelled job". A job the office cancelled whose bookings ServiceMinder no longer has
-- lets its quote wait, as one cancelled by its booking's removal does: the visit's chain puts it on
-- the job booked again, or the office links it.
-- ---------------------------------------------------------------------------
-- Dana (R4-21, 70 Golf St): the estimate made from the visit. Ely (R4-22, 72 Golf St): no visit;
-- the office linked the quote.
select pg_temp.quote(21, 'Dana', '(555) 010-0421', '70 Golf St');
select pg_temp.quote(22, 'Ely', '(555) 010-0422', '72 Golf St');
select pg_temp.visit('r4c', '84300001', 'R4-21', -5, 'Dana Sample', '555-010-0421', '70 Golf St');
select pg_temp.put('r4c', '84300002', 'R4-21', 10, 'Dana Sample', '555-010-0421', '70 Golf St', :'ca');
select pg_temp.put('r4c', '84300012', 'R4-22', 10, 'Ely Sample', '555-010-0422', '72 Golf St', :'ca');
select pg_temp.import('r4c');
select pg_temp.link_visit('r4c', '84300001', 21);
select pg_temp.sign(21);
select pg_temp.sign(22);
select set_config('r4.dana_old', pg_temp.job_of('r4c', '84300002')::text, false);
select set_config('r4.ely_old', pg_temp.job_of('r4c', '84300012')::text, false);
set role authenticated;
select pg_temp.as_who(:'office');
do $$ declare r jsonb; begin
  assert (pg_temp.job('r4c', '84300002')).quote_id = pg_temp.qid(21), 'Dana''s quote on the job by itself';
  r := link_job_quote(pg_temp.job_of('r4c', '84300012'), pg_temp.qid(22));
  -- The customers call to cancel: the office cancels in Koala, and in ServiceMinder.
  r := crew_set_job_status(pg_temp.job_of('r4c', '84300002'), 'cancelled');
  r := crew_set_job_status(pg_temp.job_of('r4c', '84300012'), 'cancelled');
end $$;
reset role;
select pg_temp.as_who('');
select pg_temp.drop_row('r4c', '84300002');
select pg_temp.drop_row('r4c', '84300012');
select pg_temp.import('r4c');
-- They change their minds: new appointments two days later.
select pg_temp.put('r4c', '84300003', 'R4-21', 12, 'Dana Sample', '555-010-0421', '70 Golf St', :'ca');
select pg_temp.put('r4c', '84300013', 'R4-22', 12, 'Ely Sample', '555-010-0422', '72 Golf St', :'ca');
select pg_temp.import('r4c');
do $$ begin
  assert (pg_temp.job('r4c', '84300003')).quote_id = pg_temp.qid(21), 'Dana: the visit''s chain puts the quote on the job booked again';
  assert (select quote_id from jobs where id = current_setting('r4.dana_old')::uuid) is null, 'and off the cancelled one';
  assert job_lets_quote_wait((select j from jobs j where j.id = current_setting('r4.ely_old')::uuid)), 'Ely''s quote waits for the office';
end $$;
set role authenticated;
select pg_temp.as_who(:'office');
do $$ declare r jsonb; begin
  r := link_job_quote(pg_temp.job_of('r4c', '84300013'), pg_temp.qid(22));
  assert r->>'from_job' = current_setting('r4.ely_old'), 'Ely: Link takes the quote from the cancelled job: ' || r::text;
  assert (pg_temp.job('r4c', '84300013')).quote_id = pg_temp.qid(22), 'on the job booked again';
end $$;
select pg_temp.as_who(:'crewa');
do $$ begin
  assert (select count(*) from crew_job_view where job_id in (pg_temp.job_of('r4c', '84300003'), pg_temp.job_of('r4c', '84300013'))) = 2,
    'crew A has both houses with their signed scope';
end $$;
reset role;
select pg_temp.as_who('');
-- A job the office cancelled that ServiceMinder still has keeps its quote (Reopen it, or cancel in ServiceMinder).
select pg_temp.quote(23, 'Fay', '(555) 010-0423', '74 Golf St');
select pg_temp.sign(23);
select pg_temp.put('r4c', '84300021', 'R4-23', 10, 'Fay Sample', '555-010-0423', '74 Golf St', :'ca');
select pg_temp.import('r4c');
set role authenticated;
select pg_temp.as_who(:'office');
do $$ declare r jsonb; ok boolean := false; begin
  r := link_job_quote(pg_temp.job_of('r4c', '84300021'), pg_temp.qid(23));
  r := crew_set_job_status(pg_temp.job_of('r4c', '84300021'), 'cancelled');
end $$;
reset role;
select pg_temp.as_who('');
select pg_temp.put('r4c', '84300022', 'R4-23', 25, 'Fay Sample', '555-010-0423', '74 Golf St', :'ca');
select pg_temp.import('r4c');
set role authenticated;
select pg_temp.as_who(:'office');
do $$ declare r jsonb; ok boolean := false; begin
  begin
    r := link_job_quote(pg_temp.job_of('r4c', '84300022'), pg_temp.qid(23));
  exception when invalid_parameter_value then ok := true;
  end;
  assert ok, 'Fay: still booked in ServiceMinder, the cancelled job keeps the quote';
end $$;
reset role;
select pg_temp.as_who('');
do $$ begin assert pg_temp.quotes_same(), 'no quote written'; end $$;
\echo '  ok R4 a quote on a job the office cancelled waits once ServiceMinder no longer has the booking'

-- ---------------------------------------------------------------------------
-- R4 "Cancel and rebook in ServiceMinder more than 7 days later, saved in ONE import: the new job
-- never gets the quote". A quote its job's cancellation frees is put on its job in the same import.
-- ---------------------------------------------------------------------------
select pg_temp.quote(31, 'Casey', '(555) 010-0431', '50 Echo St');
select pg_temp.visit('r4d', '84400001', 'R4-31', -5, 'Casey Sample', '555-010-0431', '50 Echo St');
select pg_temp.import('r4d');
select pg_temp.link_visit('r4d', '84400001', 31);
select pg_temp.sign(31);
select pg_temp.put('r4d', '84400002', 'R4-31', 10, 'Casey Sample', '555-010-0431', '50 Echo St', :'ca');
select pg_temp.import('r4d');
do $$ begin assert (pg_temp.job('r4d', '84400002')).quote_id = pg_temp.qid(31), 'the quote on the install by itself'; end $$;
select set_config('r4.casey_old', pg_temp.job_of('r4d', '84400002')::text, false);
-- One import: the install off, and booked again 14 days later as a new appointment.
select pg_temp.drop_row('r4d', '84400002');
select pg_temp.put('r4d', '84400003', 'R4-31', 24, 'Casey Sample', '555-010-0431', '50 Echo St', :'ca');
select pg_temp.import('r4d');
do $$ begin
  assert (select status from jobs where id = current_setting('r4.casey_old')::uuid) = 'cancelled', 'the old job is cancelled';
  assert (pg_temp.job('r4d', '84400003')).quote_id = pg_temp.qid(31), 'the job booked again has the quote, in the same import';
  assert not exists (select 1 from booked_quote_pairs() where quote_id = pg_temp.qid(31)), 'nothing left waiting';
  assert pg_temp.quotes_same(), 'no quote written';
end $$;
-- Drew (52 Echo St): the crew started today's install; the customer stopped it, and ServiceMinder
-- dropped it and booked it again in 3 weeks. The started job keeps the quote (flagged) until the
-- office cancels it: then the quote goes on the install booked again.
select pg_temp.quote(32, 'Drew', '(555) 010-0432', '52 Echo St');
select pg_temp.visit('r4d', '84400011', 'R4-32', -5, 'Drew Sample', '555-010-0432', '52 Echo St');
select pg_temp.put('r4d', '84400012', 'R4-32', 0, 'Drew Sample', '555-010-0432', '52 Echo St', :'ca');
select pg_temp.import('r4d');
select pg_temp.link_visit('r4d', '84400011', 32);
select pg_temp.sign(32);
select set_config('r4.drew_old', pg_temp.job_of('r4d', '84400012')::text, false);
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ begin perform crew_set_job_status(pg_temp.job_of('r4d', '84400012'), 'in_progress'); end $$;
reset role;
select pg_temp.as_who('');
select pg_temp.drop_row('r4d', '84400012');
select pg_temp.put('r4d', '84400013', 'R4-32', 21, 'Drew Sample', '555-010-0432', '52 Echo St', :'ca');
select pg_temp.import('r4d');
do $$ begin
  assert pg_temp.quote_job(32) = current_setting('r4.drew_old')::uuid
     and (select booking_flag from jobs where id = current_setting('r4.drew_old')::uuid) = 'booking_removed', 'the started job keeps the quote, flagged';
end $$;
set role authenticated;
select pg_temp.as_who(:'office');
do $$ begin perform crew_set_job_status(current_setting('r4.drew_old')::uuid, 'cancelled'); end $$;
reset role;
select pg_temp.as_who('');
do $$ begin
  assert (pg_temp.job('r4d', '84400013')).quote_id = pg_temp.qid(32), 'cancelled by the office: the quote goes on the install booked again';
  assert pg_temp.quotes_same(), 'no quote written';
end $$;
\echo '  ok R4 cancelled and booked again in one import: the quote follows'

-- ---------------------------------------------------------------------------
-- R4 "A visit linked to another house's estimate still carries that quote onto this install when
-- the house number and ZIP match on a different street". Another street name is another house; a
-- street spelled another way (one or two letters) is still the same.
-- ---------------------------------------------------------------------------
select pg_temp.quote(41, 'Lane', '(555) 010-0441', '12 Elm Street');
select pg_temp.visit('r4h', '84500001', 'R4-41', -3, 'Lane Sample', '555-010-0441', '12 Oak St');
select pg_temp.visit('r4h', '84500002', 'R4-41', -3, 'Lane Sample', '555-010-0441', '12 Elm St');
select pg_temp.import('r4h');
select pg_temp.link_visit('r4h', '84500001', 41);
select pg_temp.sign(41);
select pg_temp.put('r4h', '84500003', 'R4-41', 12, 'Lane Sample', '555-010-0441', '12 Oak St', :'ca');
select pg_temp.import('r4h');
do $$ begin
  assert (pg_temp.job('r4h', '84500003')).quote_id is null, 'the install at 12 Oak St does not take the quote for 12 Elm Street';
  assert booking_house_close('12 Elm Street', null, '19713', '12 Oak St', null, '19713') is false, 'Elm and Oak: two houses';
  assert booking_house_close('27 Birch Lane', null, '19713', '27 Beech Ln', null, '19713') is false, 'Birch and Beech: two houses';
  assert booking_house_close('44 Example Rd', null, '19713', '44 Exmaple Rd', null, '19713'), 'a typo: one house';
  assert booking_house_close('8 Willowbrook Drive', null, '19713', '8 Wilowbrok Dr', null, '19713'), 'two letters out of a long name: one house';
  assert booking_house_close('5 Pine St', null, '19713', '5 Pine Ave', null, '19713') is false, 'another street type: another house';
  assert booking_house_close('5 N Main St', null, '19713', '5 S Main St', null, '19713') is false, 'another direction: another house';
  assert booking_text_distance('kitten', 'sitting') = 3 and booking_text_distance('example', 'exmaple') = 1
     and booking_text_distance('', 'oak') = 3 and booking_text_distance('elm', 'elm') = 0, 'letters apart';
end $$;
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ begin
  assert not exists (select 1 from crew_job_view where street = '12 Elm Street'), 'crew A is never sent to 12 Elm Street';
end $$;
reset role;
select pg_temp.as_who('');
do $$ begin assert pg_temp.quotes_same(), 'no quote written'; end $$;
\echo '  ok R4 the same house number on another street is another house'

-- ---------------------------------------------------------------------------
-- R4 "A late visit link puts the install's signed quote on a later return-visit job, because the
-- install was already completed". The chain takes only the first install of the visit's customer
-- at that house since the visit: when that one is done with no quote, the office links it.
-- ---------------------------------------------------------------------------
select pg_temp.quote(51, 'Harper', '(555) 010-0451', '80 Hotel St');
select pg_temp.sign(51);
select pg_temp.visit('r4e', '84600001', 'R4-51', -14, 'Harper Sample', '555-010-0451', '80 Hotel St');
select pg_temp.put('r4e', '84600002', 'R4-51', -3, 'Harper Sample', '555-010-0451', '80 Hotel St', :'ca');
select pg_temp.import('r4e');
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ begin
  perform crew_set_job_status(pg_temp.job_of('r4e', '84600002'), 'in_progress');
  perform crew_set_job_status(pg_temp.job_of('r4e', '84600002'), 'completed');
end $$;
reset role;
select pg_temp.as_who('');
select pg_temp.put('r4e', '84600003', 'R4-51', 4, 'Harper Sample', '555-010-0451', '80 Hotel St', :'ca', '{"duration_minutes": 120, "duration_text": "2 hours"}');
select pg_temp.import('r4e');
do $$ begin assert pg_temp.job_of('r4e', '84600003') <> pg_temp.job_of('r4e', '84600002'), 'the touch-up is a job of its own'; end $$;
-- The office tidies the Schedule's "Visited, no estimate yet": links the visit to the estimate.
select pg_temp.link_visit('r4e', '84600001', 51);
do $$ begin
  assert (pg_temp.job('r4e', '84600003')).quote_id is null, 'the touch-up does not take the install''s quote';
  assert pg_temp.quote_job(51) is null, 'the quote waits for the office';
end $$;
set role authenticated;
select pg_temp.as_who(:'office');
do $$ declare r jsonb; begin
  r := link_job_quote(pg_temp.job_of('r4e', '84600002'), pg_temp.qid(51));
  assert (pg_temp.job('r4e', '84600002')).quote_id = pg_temp.qid(51) and (pg_temp.job('r4e', '84600002')).status = 'completed',
    'the office links it to the completed install';
end $$;
reset role;
select pg_temp.as_who('');
do $$ begin assert pg_temp.quotes_same(), 'no quote written'; end $$;
\echo '  ok R4 a late visit link never puts the install''s quote on a return visit'

-- ---------------------------------------------------------------------------
-- R4 "Adding a day to a started job sets a permanent 'Booking moved' flag that nobody can clear".
-- A started job keeps its first day; days added or taken off after it follow the bookings, and only
-- a moved first day or another crew is flagged.
-- ---------------------------------------------------------------------------
select pg_temp.put('r4f', '84700001', 'R4-61', 3, 'Gil Sample', '555-010-0461', '30 Example Ter', :'ca');
select pg_temp.put('r4f', '84700011', 'R4-62', 3, 'Hal Sample', '555-010-0462', '32 Example Ter', :'ca');
select pg_temp.import('r4f');
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ begin
  perform crew_set_job_status(pg_temp.job_of('r4f', '84700001'), 'in_progress');
  perform crew_set_job_status(pg_temp.job_of('r4f', '84700011'), 'in_progress');
end $$;
reset role;
select pg_temp.as_who('');
-- Gil: a second day booked; Hal: the booking lengthened to 2 days.
select pg_temp.put('r4f', '84700002', 'R4-61', 4, 'Gil Sample', '555-010-0461', '30 Example Ter', :'ca');
select pg_temp.mv('r4f', '84700011', '{"duration_minutes": 2880, "duration_text": "2 days"}');
select pg_temp.import('r4f');
do $$ declare j jobs; begin
  j := pg_temp.job('r4f', '84700001');
  assert pg_temp.job_of('r4f', '84700002') = j.id, 'Gil: the day joins the started job';
  assert j.status = 'in_progress' and j.scheduled_start = pg_temp.day(3) and j.scheduled_days = 2 and j.booking_flag is null,
    'Gil: two days, no flag: ' || row_to_json(j)::text;
  j := pg_temp.job('r4f', '84700011');
  assert j.scheduled_days = 2 and j.booking_flag is null, 'Hal: two days, no flag: ' || row_to_json(j)::text;
end $$;
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ begin
  assert (select booking_flag from crew_booked_job_view where job_id = pg_temp.job_of('r4f', '84700001')) is null, 'the crew phone says nothing moved';
  perform crew_set_job_status(pg_temp.job_of('r4f', '84700001'), 'completed');
end $$;
reset role;
select pg_temp.as_who('');
do $$ begin
  assert (pg_temp.job('r4f', '84700001')).booking_flag is null and (pg_temp.job('r4f', '84700001')).scheduled_days = 2, 'completed: two days, no flag';
end $$;
-- Hal: another crew, or the first day moved: flagged; back as it was: the flag goes.
select pg_temp.mv('r4f', '84700011', jsonb_build_object('crew_id', :'cb'));
select pg_temp.import('r4f');
do $$ begin assert (pg_temp.job('r4f', '84700011')).booking_flag = 'changed_after_start', 'another crew: flagged'; end $$;
select pg_temp.mv('r4f', '84700011', jsonb_build_object('crew_id', :'ca', 'starts_at', pg_temp.at(5)));
select pg_temp.import('r4f');
do $$ begin
  assert (pg_temp.job('r4f', '84700011')).booking_flag = 'changed_after_start' and (pg_temp.job('r4f', '84700011')).scheduled_start = pg_temp.day(3),
    'the first day moved: flagged, the job keeps its day';
end $$;
select pg_temp.mv('r4f', '84700011', jsonb_build_object('starts_at', pg_temp.at(3)));
select pg_temp.import('r4f');
do $$ begin
  assert (pg_temp.job('r4f', '84700011')).booking_flag is null and (pg_temp.job('r4f', '84700011')).scheduled_days = 2, 'back on its day: no flag';
  assert pg_temp.quotes_same(), 'no quote written';
end $$;
\echo '  ok R4 a day added to a started job is not a moved booking'

-- ---------------------------------------------------------------------------
-- R4 "An office Reopen, or an import alone, merges away (deletes) the booked job a crew is working
-- offline: its actuals never arrive". A job merged into another is remembered on the job that stays
-- (merged_job_ids): a crew phone's actuals and blower door test for it land on that job.
-- ---------------------------------------------------------------------------
-- (a) 74 Test Ln: X in 2 days, cancelled by the office in Koala only; the customer is booked again
-- for today as a new appointment (Y). Crew A opens Y with no signal and types the whole-job actuals
-- and a blower door test-out. The office taps Reopen on X: one job, X.
select pg_temp.put('r4m', '84800001', 'R4-71', 2, 'Kit Sample', '555-010-0471', '74 Test Ln', :'ca');
select pg_temp.import('r4m');
set role authenticated;
select pg_temp.as_who(:'office');
do $$ begin perform crew_set_job_status(pg_temp.job_of('r4m', '84800001'), 'cancelled'); end $$;
reset role;
select pg_temp.as_who('');
select pg_temp.put('r4m', '84800002', 'R4-71', 0, 'Kit Sample', '555-010-0471', '74 Test Ln', :'ca');
select pg_temp.import('r4m');
select set_config('r4.x', pg_temp.job_of('r4m', '84800001')::text, false);
select set_config('r4.y', pg_temp.job_of('r4m', '84800002')::text, false);
do $$ begin assert current_setting('r4.x') <> current_setting('r4.y'), 'two jobs before the Reopen'; end $$;
set role authenticated;
select pg_temp.as_who(:'office');
do $$ declare r jsonb; begin
  r := crew_set_job_status(current_setting('r4.x')::uuid, 'scheduled');
  assert r->>'id' = current_setting('r4.x'), 'Reopen: X stays';
end $$;
reset role;
select pg_temp.as_who('');
do $$ begin
  assert not exists (select 1 from jobs where id = current_setting('r4.y')::uuid), 'Y is merged into X';
  assert (select current_setting('r4.y')::uuid = any (merged_job_ids) from jobs where id = current_setting('r4.x')::uuid), 'X remembers Y';
end $$;
-- Back online: the phone sends Y's actuals and test.
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ declare r jsonb; begin
  r := sync_job_actuals('d8900000-0000-0000-0000-000000000071', current_setting('r4.y')::uuid, jsonb_build_array(
    jsonb_build_object('id', 'ad890000-0000-0000-0000-000000000071', 'area_id', null, 'product', null,
                       'actual_hours', 15, 'actual_drive_minutes', 25, 'actual_days', 1, 'actual_crew_size', 2, 'base_row_version', null)));
  assert r->>'status' = 'applied' and (r->>'rows')::int = 1, 'Y''s actuals are applied: ' || r::text;
  r := sync_blower_door_test('d8900000-0000-0000-0000-000000000072', jsonb_build_object(
    'id', 'bd890000-0000-0000-0000-000000000071', 'job_id', current_setting('r4.y'), 'kind', 'test_out',
    'cfm', 1800, 'pa', 50, 'exponent', 0.65, 'cfm50', 1800, 'recorded_at', now()));
  assert r->>'status' = 'applied', 'and its blower door test: ' || r::text;
end $$;
reset role;
select pg_temp.as_who('');
do $$ begin
  assert (select actual_hours = 15 and actual_drive_minutes = 25 and actual_crew_size = 2 from job_actuals
           where job_id = current_setting('r4.x')::uuid and area_id is null), 'Y''s actuals are on X';
  assert (select job_id from blower_door_tests where id = 'bd890000-0000-0000-0000-000000000071') = current_setting('r4.x')::uuid, 'and the test';
end $$;
-- (b) 76 Test Ln, with no office action: X2 cancelled in Koala yesterday's install, Y2 booked again
-- for today; ServiceMinder changes X2's arrival time, which reopens X2 beside Y2.
select pg_temp.put('r4m', '84800011', 'R4-72', -1, 'Lin Sample', '555-010-0472', '76 Test Ln', :'ca');
select pg_temp.import('r4m');
set role authenticated;
select pg_temp.as_who(:'office');
do $$ begin perform crew_set_job_status(pg_temp.job_of('r4m', '84800011'), 'cancelled'); end $$;
reset role;
select pg_temp.as_who('');
select pg_temp.put('r4m', '84800012', 'R4-72', 0, 'Lin Sample', '555-010-0472', '76 Test Ln', :'ca');
select pg_temp.import('r4m');
select set_config('r4.y2', pg_temp.job_of('r4m', '84800012')::text, false);
select pg_temp.mv('r4m', '84800011', jsonb_build_object('starts_at', pg_temp.at(-1, 14)));
select pg_temp.import('r4m');
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ declare r jsonb; begin
  r := sync_job_actuals('d8900000-0000-0000-0000-000000000073', current_setting('r4.y2')::uuid, jsonb_build_array(
    jsonb_build_object('id', 'ad890000-0000-0000-0000-000000000073', 'area_id', null, 'product', null,
                       'actual_hours', 11, 'actual_drive_minutes', 10, 'actual_days', 1, 'actual_crew_size', 2, 'base_row_version', null)));
  assert r->>'status' = 'applied', 'Y2''s actuals are applied: ' || r::text;
end $$;
reset role;
select pg_temp.as_who('');
do $$ begin
  assert cardinality(pg_temp.jobs_of('r4m')) = 2, 'one job per house';
  assert (select actual_hours from job_actuals where job_id = pg_temp.job_of('r4m', '84800012') and area_id is null) = 11,
    'Y2''s actuals are on the job that stays';
end $$;
-- (c) The started job of R4 (b) above took the Thursday job: its id leads there too.
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ declare r jsonb; begin
  r := sync_job_actuals('d8900000-0000-0000-0000-000000000074', current_setting('r4.thu_job')::uuid, jsonb_build_array(
    jsonb_build_object('id', 'ad890000-0000-0000-0000-000000000074', 'area_id', null, 'product', null,
                       'actual_hours', 30, 'actual_drive_minutes', 15, 'actual_days', 3, 'actual_crew_size', 2, 'base_row_version', null)));
  assert r->>'status' = 'applied', 'the Thursday job''s actuals are applied: ' || r::text;
end $$;
reset role;
select pg_temp.as_who('');
do $$ begin
  assert (select actual_hours from job_actuals where job_id = pg_temp.job_of('r4b', '84100001') and area_id is null) = 30, 'on the started job';
  assert pg_temp.quotes_same(), 'no quote written';
end $$;
\echo '  ok R4 a merged job''s offline actuals and tests land on the job that stays'

-- ---------------------------------------------------------------------------
-- R4 "A crew phone still running main's app wipes a booked job's whole-job person-hours with its
-- next edit". An actuals row that leaves out the person-hours keeps those stored (the server leaves
-- them out for an app that never shows them); the app that shows them may still clear them.
-- ---------------------------------------------------------------------------
select pg_temp.put('r4p', '84900001', 'R4-81', 0, 'Quinn Sample', '555-010-0481', '90 Example Ter', :'ca');
select pg_temp.import('r4p');
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ declare r jsonb; v int; begin
  r := sync_job_actuals('d8900000-0000-0000-0000-000000000081', pg_temp.job_of('r4p', '84900001'), jsonb_build_array(
    jsonb_build_object('id', 'ad890000-0000-0000-0000-000000000081', 'area_id', null, 'product', null,
                       'actual_hours', 14, 'actual_drive_minutes', 20, 'actual_days', 1, 'actual_crew_size', 2, 'base_row_version', null)));
  v := (r->'saved'->0->>'row_version')::int;
  -- The second phone, on main's app: drive 25; no person-hours in the row.
  r := sync_job_actuals('d8900000-0000-0000-0000-000000000082', pg_temp.job_of('r4p', '84900001'), jsonb_build_array(
    jsonb_build_object('id', 'ad890000-0000-0000-0000-000000000081', 'area_id', null, 'product', null,
                       'actual_drive_minutes', 25, 'actual_days', 1, 'actual_crew_size', 2, 'base_row_version', v)));
  assert r->>'status' = 'applied' and (r->>'rows')::int = 1, 'the old phone''s edit is applied: ' || r::text;
end $$;
reset role;
select pg_temp.as_who('');
do $$ begin
  assert (select actual_hours = 14 and actual_drive_minutes = 25 from job_actuals where job_id = pg_temp.job_of('r4p', '84900001') and area_id is null),
    'the person-hours stay; the drive is 25';
end $$;
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ declare r jsonb; begin
  r := sync_job_actuals('d8900000-0000-0000-0000-000000000083', pg_temp.job_of('r4p', '84900001'), jsonb_build_array(
    jsonb_build_object('id', 'ad890000-0000-0000-0000-000000000081', 'area_id', null, 'product', null, 'actual_hours', null,
                       'actual_drive_minutes', 25, 'actual_days', 1, 'actual_crew_size', 2,
                       'base_row_version', (select row_version from crew_actuals_view where job_id = pg_temp.job_of('r4p', '84900001') and area_id is null))));
end $$;
reset role;
select pg_temp.as_who('');
do $$ begin
  assert (select actual_hours from job_actuals where job_id = pg_temp.job_of('r4p', '84900001') and area_id is null) is null,
    'the app that shows the person-hours clears them when the crew does';
end $$;
\echo '  ok R4 a row without the person-hours keeps them'

-- ---------------------------------------------------------------------------
do $$ declare f text; begin
  foreach f in array array['booking_carries_on(date, date)', 'booked_job_forward(uuid)', 'job_lets_quote_wait(jobs)', 'booking_text_distance(text, text)', 'booking_street_name(text)'] loop
    assert not has_function_privilege('authenticated', f, 'execute'), format('signed-in users cannot run %s', f);
    assert not has_function_privilege('anon', f, 'execute'), format('nor can the public: %s', f);
  end loop;
  assert has_function_privilege('authenticated', 'split_job_booking(uuid, uuid)', 'execute')
     and not has_function_privilege('anon', 'split_job_booking(uuid, uuid)', 'execute'), 'split_job_booking: signed-in users only (the office and the owner, inside)';
end $$;
\echo '  ok R4 the new functions are the server''s own'

do $$ begin assert pg_temp.quotes_same(), 'every quotes row as it was after the last signing'; end $$;
delete from app_settings where key = 'schedule.source';
\echo '  ok'

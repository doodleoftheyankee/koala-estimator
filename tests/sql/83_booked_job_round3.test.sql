-- Booked installs are jobs (20261205000001_booked_jobs.sql): the scenarios a third review found
-- wrong, each as it now goes, installs scheduled in ServiceMinder. Each section names the defect it
-- shows fixed. Every quotes row is the same, md5 for md5, across every import, link, merge and split
-- (signing writes the quote as the sign route does, nothing more), and every appointments row across
-- what is not an import. Made-up people, 555 numbers and example streets only. Each section imports
-- bookings of its own source, on days counted from today (New York), so the file reads the same on
-- any day it runs.

\set office '00000000-0000-0000-0000-0000000008a2'
\set crewa  '00000000-0000-0000-0000-0000000008a4'
\set crewb  '00000000-0000-0000-0000-0000000008a5'
\set est    '00000000-0000-0000-0000-0000000008a6'
\set ca     'a8600000-0000-0000-0000-000000000001'
\set cb     'a8600000-0000-0000-0000-000000000002'

insert into auth.users (id) values (:'office'), (:'crewa'), (:'crewb'), (:'est');
insert into profiles (id, role, full_name) values
  (:'office', 'office', 'Office R3'), (:'crewa', 'crew', 'Crew Lead R3-A'), (:'crewb', 'crew', 'Crew Lead R3-B'), (:'est', 'estimator', 'Estimator R3');
insert into crews (id, name, size, blended_hourly_cost) values (:'ca', 'Crew R3-A', 2, 35), (:'cb', 'Crew R3-B', 2, 35);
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
  select set_config('r3.quotes', pg_temp.quotes_md5(), false), set_config('r3.appts', pg_temp.appts_md5(), false)
$$;
create function pg_temp.quotes_same() returns boolean language sql as $$ select pg_temp.quotes_md5() = current_setting('r3.quotes') $$;
create function pg_temp.appts_same() returns boolean language sql as $$ select pg_temp.appts_md5() = current_setting('r3.appts') $$;

-- Today, and a day n days from today (New York), at noon there, as a ServiceMinder start.
create function pg_temp.today() returns date language sql as $$ select (now() at time zone 'America/New_York')::date $$;
create function pg_temp.at(n int, p_hour int default 12) returns text language sql as $$
  select ((pg_temp.today() + n)::timestamp + make_interval(hours => p_hour)) at time zone 'America/New_York' || ''
$$;
create function pg_temp.day(n int) returns date language sql as $$ select pg_temp.today() + n $$;

create temp table r3_file (src text not null, ext text not null, seq serial, r jsonb not null, primary key (src, ext));
create function pg_temp.put(p_src text, p_ext text, p_contact text, p_day int, p_name text, p_phone text, p_street text,
                            p_crew text, p_extra jsonb default '{}', p_service text default 'Residential Retrofit')
returns void language sql as $$
  insert into r3_file (src, ext, r) values (p_src, p_ext, jsonb_build_object(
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
  update r3_file set r = r || p_patch where src = p_src and ext = p_ext
$$;
create function pg_temp.import(p_src text) returns jsonb language sql as $$
  select appointments_apply_import(
    jsonb_build_object('source', p_src, 'filename', p_src || '.csv', 'window_start', (pg_temp.today() - 30)::text,
                       'window_end', (pg_temp.today() + 60)::text, 'tz', 'America/New_York'),
    coalesce((select jsonb_agg(r order by seq) from r3_file where src = p_src), '[]'))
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
  insert into customers (id, first_name, last_name, phone) values (('b8600000-0000-0000-0000-0000000000' || k)::uuid, p_first, 'Sample', p_phone);
  insert into properties (id, customer_id, street, city, zip)
  values (('b8600000-0000-0000-0000-0000000001' || k)::uuid, ('b8600000-0000-0000-0000-0000000000' || k)::uuid, p_street, 'Newark', '19713');
  insert into estimates (id, customer_id, property_id, estimator_id, status, coefficient_set_id, pricing_snapshot, pricing_snapshot_hash, crew_id)
  values (('e8600000-0000-0000-0000-0000000000' || k)::uuid, ('b8600000-0000-0000-0000-0000000000' || k)::uuid,
          ('b8600000-0000-0000-0000-0000000001' || k)::uuid, '00000000-0000-0000-0000-0000000008a6', 'sent',
          (select id from coefficient_sets where status = 'active'), '{}', 'r3-' || k, 'a8600000-0000-0000-0000-000000000001');
  insert into estimate_areas (id, estimate_id, name, job_type, sqft)
  values (('a8700000-0000-0000-0000-0000000000' || k)::uuid, ('e8600000-0000-0000-0000-0000000000' || k)::uuid, 'Main attic', 'attic', 900);
  insert into quotes (id, estimate_id, version, status, pdf_path, pdf_sha256, snapshot, public_token_hash, expires_at, sent_by, sent_at)
  values (('f8600000-0000-0000-0000-0000000000' || k)::uuid, ('e8600000-0000-0000-0000-0000000000' || k)::uuid, 1, 'sent', 'x/v1.pdf',
          'sha-r3-' || k, '{"options": [{"tier": "better", "crewDays": 2, "price": 5000}]}', 'r3-token-' || k, now() + interval '30 days',
          '00000000-0000-0000-0000-0000000008a6', now() - interval '2 days');
  return ('f8600000-0000-0000-0000-0000000000' || k)::uuid;
end $$;
create function pg_temp.estimate(n int) returns uuid language sql as $$ select ('e8600000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid $$;
create function pg_temp.qid(n int) returns uuid language sql as $$ select ('f8600000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid $$;
create function pg_temp.area(n int) returns uuid language sql as $$ select ('a8700000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid $$;
grant execute on function pg_temp.estimate(int), pg_temp.qid(int), pg_temp.area(int) to authenticated;
-- Quote n signed, as the sign route writes it (the hard rule's mark moves with it).
create function pg_temp.sign(n int) returns uuid language plpgsql as $$
begin
  update quotes set status = 'signed', signed_tier = 'better', signed_price = 5000, signed_at = now(), signer_name = 'Signer Sample'
   where id = pg_temp.qid(n);
  perform pg_temp.mark();
  return (select id from jobs where quote_id = pg_temp.qid(n));
end $$;
create function pg_temp.link_visit(p_src text, p_ext text, n int) returns void language sql as $$
  update appointments set estimate_id = pg_temp.estimate(n) where id = pg_temp.appt(p_src, p_ext) and estimate_id is null
$$;

select pg_temp.mark();

-- ---------------------------------------------------------------------------
-- R3 "A return visit booked before the first install is tapped Complete is absorbed into that
-- job, and the crew loses it". A job the crew started, or one whose days were over when the booking
-- came in, takes only a day that carries the install on (within 2 days): a return visit is a job of
-- its own. A job completed or cancelled while a later booking of it is still booked lets that
-- booking go to a job of its own, so the crew keeps a card for it.
-- ---------------------------------------------------------------------------
-- (a) 14 Example Rd: the install in 4 days; crew A starts it; a return visit 6 days later is booked
-- and imported before the crew taps Complete (5 days after the day that carries it on: never within
-- 2 working days, whatever weekday). A day booked right after the install carries it on.
select pg_temp.put('r3a', '83000001', 'R3-01', 4, 'Bo Sample', '555-010-0102', '14 Example Rd', :'ca');
select pg_temp.import('r3a');
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ begin perform crew_set_job_status(pg_temp.job_of('r3a', '83000001'), 'in_progress'); end $$;
reset role;
select pg_temp.as_who('');
select pg_temp.put('r3a', '83000002', 'R3-01', 10, 'Bo Sample', '555-010-0102', '14 Example Rd', :'ca', '{"notes": "Return visit: garage ceiling missed"}');
select pg_temp.put('r3a', '83000003', 'R3-01', 5, 'Bo Sample', '555-010-0102', '14 Example Rd', :'ca');
select pg_temp.import('r3a');
do $$ declare j jobs := pg_temp.job('r3a', '83000002'); begin
  assert j.id <> pg_temp.job_of('r3a', '83000001'), 'the return visit is a job of its own, not the started one';
  assert j.status = 'scheduled' and j.scheduled_start = pg_temp.day(10) and j.booking_flag is null, 'on its own day: ' || row_to_json(j)::text;
  assert pg_temp.job_of('r3a', '83000003') = pg_temp.job_of('r3a', '83000001'), 'the day right after the started install carries it on';
end $$;
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ begin
  assert pg_temp.crew_cards('r3a') = 2, 'crew A: the started job and the return visit';
  assert (select notes from crew_booked_job_view where job_id = pg_temp.job_of('r3a', '83000002')) = 'Return visit: garage ceiling missed',
    'the return visit''s card says what its booking says';
  perform crew_set_job_status(pg_temp.job_of('r3a', '83000001'), 'completed');
  assert pg_temp.crew_cards('r3a') = 1 and (select status from crew_booked_job_view where job_id = pg_temp.job_of('r3a', '83000002')) = 'scheduled',
    'completed: the return visit is still on crew A''s phone';
end $$;
reset role;
select pg_temp.as_who('');
-- (b) 12 Example Rd, as production after the release: an install 2 days ago the crew never tapped
-- (still scheduled); today the office books a return visit in 3 days and imports again.
select pg_temp.put('r3b', '83100001', 'R3-02', -2, 'Alex Sample', '555-010-0101', '12 Example Rd', :'ca');
select pg_temp.import('r3b');
select pg_temp.put('r3b', '83100002', 'R3-02', 3, 'Alex Sample', '555-010-0101', '12 Example Rd', :'ca', '{"notes": "Return visit: garage ceiling missed"}');
select pg_temp.import('r3b');
do $$ begin
  assert pg_temp.job_of('r3b', '83100002') <> pg_temp.job_of('r3b', '83100001'), 'the return visit does not join the past install''s job';
  assert (pg_temp.job('r3b', '83100001')).scheduled_days = 1 and (pg_temp.job('r3b', '83100002')).scheduled_start = pg_temp.day(3),
    'each on its own day';
end $$;
set role authenticated;
select pg_temp.as_who(:'office');
do $$ begin perform crew_set_job_status(pg_temp.job_of('r3b', '83100001'), 'cancelled'); end $$;
select pg_temp.as_who(:'crewa');
do $$ begin
  assert pg_temp.crew_cards('r3b') = 1 and (select notes from crew_booked_job_view where job_id = pg_temp.job_of('r3b', '83100002')) = 'Return visit: garage ceiling missed',
    'the office tidies the past job away: crew A still has the return visit, with its notes';
end $$;
reset role;
select pg_temp.as_who('');
-- The same two bookings read together (one download, as the backfill reads them): one install.
insert into r3_file (src, ext, r) select 'r3b2', ext, r from r3_file where src = 'r3b' order by seq;
select pg_temp.import('r3b2');
do $$ begin
  assert cardinality(pg_temp.jobs_of('r3b2')) = 1, 'read together, the days 5 apart are one install, as before';
end $$;
-- (c) 16 Example Rd: one install booked tomorrow and in 5 days (one job of two days); the crew
-- finishes tomorrow's work today and taps Complete. The day in 5 days goes to a job of its own.
select pg_temp.put('r3c', '83200001', 'R3-03', 1, 'Cy Sample', '555-010-0103', '16 Example Rd', :'ca');
select pg_temp.put('r3c', '83200002', 'R3-03', 5, 'Cy Sample', '555-010-0103', '16 Example Rd', :'ca');
select pg_temp.import('r3c');
select pg_temp.mark();
do $$ begin
  assert cardinality(pg_temp.jobs_of('r3c')) = 1 and (pg_temp.job('r3c', '83200001')).scheduled_days = 2, 'one job of two days';
end $$;
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ begin
  perform crew_set_job_status(pg_temp.job_of('r3c', '83200001'), 'in_progress');
  perform crew_set_job_status(pg_temp.job_of('r3c', '83200001'), 'completed');
  assert pg_temp.job_of('r3c', '83200002') <> pg_temp.job_of('r3c', '83200001'), 'the later day left the completed job';
  assert (select status from crew_booked_job_view where job_id = pg_temp.job_of('r3c', '83200002')) = 'scheduled'
     and (select scheduled_start from crew_booked_job_view where job_id = pg_temp.job_of('r3c', '83200002')) = pg_temp.day(5),
    'crew A has a card for it, on its day';
end $$;
reset role;
select pg_temp.as_who('');
do $$ begin
  assert (pg_temp.job('r3c', '83200001')).status = 'completed', 'the completed job stays completed';
  assert (select count(*) from audit_log where action = 'job.bookings_split' and row_id = pg_temp.job_of('r3c', '83200001')::text) = 1, 'audited';
  assert pg_temp.appts_same() and pg_temp.quotes_same(), 'no appointment and no quote written';
end $$;
-- (d) 18 Example Rd: one job booked in 1 and 5 days; ServiceMinder moves the first day to
-- yesterday (the install began). The office cancels the job: the day in 5 days goes to a job of its
-- own. 19 Example Rd: a job whose days are all to come, cancelled: the whole install is off.
select pg_temp.put('r3d', '83300001', 'R3-04', 1, 'Di Sample', '555-010-0104', '18 Example Rd', :'ca');
select pg_temp.put('r3d', '83300002', 'R3-04', 5, 'Di Sample', '555-010-0104', '18 Example Rd', :'ca');
select pg_temp.put('r3d', '83300011', 'R3-05', 3, 'Ed Sample', '555-010-0105', '19 Example Rd', :'ca');
select pg_temp.put('r3d', '83300012', 'R3-05', 4, 'Ed Sample', '555-010-0105', '19 Example Rd', :'ca');
select pg_temp.import('r3d');
select pg_temp.mv('r3d', '83300001', jsonb_build_object('starts_at', pg_temp.at(-1)));
select pg_temp.import('r3d');
set role authenticated;
select pg_temp.as_who(:'office');
do $$ begin
  assert pg_temp.job_of('r3d', '83300001') = pg_temp.job_of('r3d', '83300002'), 'one job, begun yesterday';
  perform crew_set_job_status(pg_temp.job_of('r3d', '83300001'), 'cancelled');
  perform crew_set_job_status(pg_temp.job_of('r3d', '83300011'), 'cancelled');
end $$;
reset role;
select pg_temp.as_who('');
do $$ begin
  assert pg_temp.job_of('r3d', '83300002') <> pg_temp.job_of('r3d', '83300001') and (pg_temp.job('r3d', '83300002')).status = 'scheduled',
    'the later day is a job of its own';
  assert pg_temp.job_of('r3d', '83300011') = pg_temp.job_of('r3d', '83300012') and (pg_temp.job('r3d', '83300012')).status = 'cancelled',
    'a cancelled job none of whose days has come keeps all of them';
end $$;
\echo '  ok R3 a return visit is a job of its own; a completed or cancelled job lets a later booking go'

-- ---------------------------------------------------------------------------
-- R3 "The Schedule's Link picker preselects another house's estimate on phone alone; the chain then
-- puts that quote on this house's install". The chain also needs the estimate's own house: a visit
-- linked to another house's estimate never carries its quote to this house's install.
-- ---------------------------------------------------------------------------
-- Quinn (R3-11) owns 40 and 42 Example Rd, one phone. An estimate for 40 written at the door; a
-- visit at 42 linked to it; the quote signed; the install booked at 42.
select pg_temp.quote(11, 'Quinn', '(555) 010-0191', '40 Example Rd');
select pg_temp.visit('r3h', '83400001', 'R3-11', 1, 'Quinn Sample', '555-010-0191', '42 Example Rd');
select pg_temp.import('r3h');
select pg_temp.link_visit('r3h', '83400001', 11);
select pg_temp.sign(11);
select pg_temp.put('r3h', '83400002', 'R3-11', 13, 'Quinn Sample', '555-010-0191', '42 Example Rd', :'ca');
select pg_temp.import('r3h');
do $$ begin
  assert (pg_temp.job('r3h', '83400002')).quote_id is null, 'the install at 42 does not take the quote for 40';
  assert not exists (select 1 from jobs where quote_id = pg_temp.qid(11)), 'the quote for 40 waits for its own booking';
  assert pg_temp.quotes_same(), 'no quote written';
end $$;
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ begin
  assert not exists (select 1 from crew_job_view where street = '40 Example Rd'), 'crew A is never sent to 40 Example Rd';
end $$;
reset role;
select pg_temp.as_who('');
-- The same house with the street spelled another way (ServiceMinder's typo) still carries it.
select pg_temp.quote(12, 'Jo', '(555) 010-0192', '44 Example Rd');
select pg_temp.visit('r3h', '83400011', 'R3-12', 1, 'Jo Sample', '555-010-0192', '44 Exmaple Rd');
select pg_temp.import('r3h');
select pg_temp.link_visit('r3h', '83400011', 12);
select pg_temp.sign(12);
select pg_temp.put('r3h', '83400012', 'R3-12', 14, 'Jo Sample', '555-010-0192', '44 Exmaple Rd', :'ca');
select pg_temp.import('r3h');
do $$ begin
  assert (pg_temp.job('r3h', '83400012')).quote_id = pg_temp.qid(12), 'the typo ServiceMinder kept: the install still takes the quote';
end $$;
\echo '  ok R3 a visit linked to another house''s estimate never carries its quote'

-- ---------------------------------------------------------------------------
-- R3 "One install split across two jobs (two crew cards) after incremental imports, unlike the
-- backfill". Two jobs of one install that come within 7 days of one another (ServiceMinder moved a
-- day, or a job came back beside one booked meanwhile) become one, as a first import makes them.
-- ---------------------------------------------------------------------------
-- (A) 20 Example Rd: days 8 apart (two jobs), then the first moved to 4 days before the second.
select pg_temp.put('r3m', '83500001', 'R3-21', 4, 'Al Sample', '555-010-0121', '20 Example Rd', :'ca');
select pg_temp.put('r3m', '83500002', 'R3-21', 12, 'Al Sample', '555-010-0121', '20 Example Rd', :'ca');
select pg_temp.import('r3m');
do $$ begin assert cardinality(pg_temp.jobs_of('r3m')) = 2, 'days 8 apart: two jobs'; end $$;
select pg_temp.mv('r3m', '83500001', jsonb_build_object('starts_at', pg_temp.at(8)));
select pg_temp.import('r3m');
do $$ declare j jobs := pg_temp.job('r3m', '83500001'); begin
  assert cardinality(pg_temp.jobs_of('r3m')) = 1, 'moved within 4 days: one job';
  assert j.status = 'scheduled' and j.scheduled_start = pg_temp.day(8) and j.scheduled_days = 2, 'its two days: ' || row_to_json(j)::text;
  assert (select count(*) from audit_log where action = 'job.merged' and row_id = j.id::text) = 1, 'audited';
end $$;
-- The same final state read once: the same one job.
insert into r3_file (src, ext, r) select 'r3m2', ext, r from r3_file where src = 'r3m' order by seq;
select pg_temp.import('r3m2');
do $$ begin
  assert cardinality(pg_temp.jobs_of('r3m2')) = 1 and (pg_temp.job('r3m2', '83500001')).scheduled_days = 2, 'read once: one job of two days';
end $$;
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ begin assert pg_temp.crew_cards('r3m') = 1, 'crew A: one card for 20 Example Rd'; end $$;
reset role;
select pg_temp.as_who('');
-- (B) 22 Example Rd: the office cancels the job in Koala (ServiceMinder still has it); a second day
-- is booked (a new job); the office taps Reopen job. 24 Example Rd: the same, but ServiceMinder
-- changes the first booking's time instead of Reopen.
select pg_temp.put('r3n', '83600001', 'R3-22', 11, 'Kim Sample', '555-010-0122', '22 Example Rd', :'ca');
select pg_temp.put('r3n', '83600011', 'R3-23', 11, 'Lu Sample', '555-010-0123', '24 Example Rd', :'ca');
select pg_temp.import('r3n');
set role authenticated;
select pg_temp.as_who(:'office');
do $$ begin
  perform crew_set_job_status(pg_temp.job_of('r3n', '83600001'), 'cancelled');
  perform crew_set_job_status(pg_temp.job_of('r3n', '83600011'), 'cancelled');
end $$;
reset role;
select pg_temp.as_who('');
select set_config('r3.kim', pg_temp.job_of('r3n', '83600001')::text, false);
select pg_temp.put('r3n', '83600002', 'R3-22', 12, 'Kim Sample', '555-010-0122', '22 Example Rd', :'ca');
select pg_temp.put('r3n', '83600012', 'R3-23', 12, 'Lu Sample', '555-010-0123', '24 Example Rd', :'ca');
select pg_temp.import('r3n');
set role authenticated;
select pg_temp.as_who(:'office');
do $$ declare r jsonb; begin
  r := crew_set_job_status(pg_temp.job_of('r3n', '83600001'), 'scheduled');
  assert r->>'id' = current_setting('r3.kim') and r->>'status' = 'scheduled', 'Reopen job: the job the office reopened stays: ' || r::text;
end $$;
reset role;
select pg_temp.as_who('');
select pg_temp.mv('r3n', '83600011', jsonb_build_object('starts_at', pg_temp.at(11, 14)));
select pg_temp.import('r3n');
do $$ begin
  assert pg_temp.job_of('r3n', '83600002') = current_setting('r3.kim')::uuid, '22 Example Rd: one job';
  assert (pg_temp.job('r3n', '83600001')).scheduled_days = 2, 'of two days';
  assert pg_temp.job_of('r3n', '83600011') = pg_temp.job_of('r3n', '83600012') and (pg_temp.job('r3n', '83600011')).status = 'scheduled'
     and (pg_temp.job('r3n', '83600011')).scheduled_days = 2, '24 Example Rd: the change in ServiceMinder reopens it, one job of two days';
end $$;
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ begin assert pg_temp.crew_cards('r3n') = 2, 'crew A: one card per house'; end $$;
reset role;
select pg_temp.as_who('');
-- (C) 26 Example Rd: the first job has the signed quote (linked); the later day moves within 4
-- days: one job, with the quote. 28 Example Rd: the first job started, the later day moved to 5
-- days after it (within 7, but never within 2 working days): not merged.
select pg_temp.quote(21, 'Mo', '(555) 010-0124', '26 Example Rd');
select pg_temp.sign(21);
select pg_temp.put('r3p', '83700001', 'R3-24', 20, 'Mo Sample', '555-010-0124', '26 Example Rd', :'ca');
select pg_temp.put('r3p', '83700002', 'R3-24', 30, 'Mo Sample', '555-010-0124', '26 Example Rd', :'ca');
select pg_temp.put('r3p', '83700011', 'R3-25', 6, 'Ned Sample', '555-010-0125', '28 Example Rd', :'ca');
select pg_temp.put('r3p', '83700012', 'R3-25', 16, 'Ned Sample', '555-010-0125', '28 Example Rd', :'ca');
select pg_temp.import('r3p');
set role authenticated;
select pg_temp.as_who(:'office');
do $$ declare r jsonb; begin r := link_job_quote(pg_temp.job_of('r3p', '83700001'), pg_temp.qid(21)); end $$;
select pg_temp.as_who(:'crewa');
do $$ begin perform crew_set_job_status(pg_temp.job_of('r3p', '83700011'), 'in_progress'); end $$;
reset role;
select pg_temp.as_who('');
select pg_temp.mv('r3p', '83700002', jsonb_build_object('starts_at', pg_temp.at(24)));
select pg_temp.mv('r3p', '83700012', jsonb_build_object('starts_at', pg_temp.at(11)));
select pg_temp.import('r3p');
do $$ begin
  assert pg_temp.job_of('r3p', '83700002') = pg_temp.job_of('r3p', '83700001') and (pg_temp.job('r3p', '83700002')).quote_id = pg_temp.qid(21),
    '26 Example Rd: one job, with the quote';
  assert pg_temp.job_of('r3p', '83700012') <> pg_temp.job_of('r3p', '83700011'), '28 Example Rd: a started job takes no later job that does not carry it on';
  assert pg_temp.quotes_same(), 'no quote written';
end $$;
\echo '  ok R3 two jobs of one install that come within 7 days become one'

-- ---------------------------------------------------------------------------
-- R3 "A crew card shows only the first booking's parts and notes; a second day's or second crew's
-- booking never reaches the crew". The crew view gives each booking still booked, with its own
-- days, parts and notes, and shows the reading crew's own booking first.
-- ---------------------------------------------------------------------------
select pg_temp.put('r3g', '83800001', 'R3-31', 14, 'Oz Sample', '555-010-0131', '72 Example Rd', :'ca',
                   '{"crew_parts": ["Home Air Sealing", "Fiberglass"], "parts": ["Home Air Sealing", "Fiberglass"], "notes": "Day 1: attic air sealing and blow"}');
select pg_temp.put('r3g', '83800002', 'R3-31', 15, 'Oz Sample', '555-010-0131', '72 Example Rd', :'ca',
                   '{"crew_parts": ["Closed Cell 2\" LP", "Closed Cell 2\" LP"], "parts": ["Closed Cell 2\" LP", "Closed Cell 2\" LP"], "notes": "Day 2: spray the crawlspace walls, bring the rig"}');
-- 70 Example Rd: two crews the same morning, crew B on the rim joists (listed first), crew A in the attic.
select pg_temp.put('r3g', '83800011', 'R3-32', 9, 'Ned Sample', '555-010-0132', '70 Example Rd', :'cb',
                   '{"crew_parts": ["Closed Cell 2\" LP"], "parts": ["Closed Cell 2\" LP"], "notes": "Rim joists only, basement door on the left"}');
select pg_temp.put('r3g', '83800012', 'R3-32', 9, 'Ned Sample', '555-010-0132', '70 Example Rd', :'ca',
                   '{"crew_parts": ["Fiberglass", "Attic-Hatch Master"], "parts": ["Fiberglass", "Attic-Hatch Master"], "notes": "Attic: pull-down stairs in the hall closet"}');
select pg_temp.import('r3g');
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ declare v record; begin
  select * into v from crew_booked_job_view where job_id = pg_temp.job_of('r3g', '83800001');
  assert jsonb_array_length(v.bookings) = 2, 'both days'' bookings: ' || v.bookings::text;
  assert v.bookings->0->'days' = to_jsonb(array[pg_temp.day(14)]) and v.bookings->0->>'notes' = 'Day 1: attic air sealing and blow'
     and v.bookings->0->'crew_parts' = '["Home Air Sealing", "Fiberglass"]', 'day 1 says what its booking says';
  assert v.bookings->1->'days' = to_jsonb(array[pg_temp.day(15)]) and v.bookings->1->>'notes' = 'Day 2: spray the crawlspace walls, bring the rig'
     and v.bookings->1->'crew_parts' = '["Closed Cell 2\" LP", "Closed Cell 2\" LP"]', 'and day 2 what its own says';
  select * into v from crew_booked_job_view where job_id = pg_temp.job_of('r3g', '83800012');
  assert v.notes = 'Attic: pull-down stairs in the hall closet' and v.crew_parts = array['Fiberglass', 'Attic-Hatch Master'],
    'crew A''s card shows crew A''s own booking: ' || row_to_json(v)::text;
  assert jsonb_array_length(v.bookings) = 1 and v.bookings->0->>'notes' = 'Attic: pull-down stairs in the hall closet', 'and only crew A''s';
  assert not (v.bookings::text ~ '\$'), 'never a price';
end $$;
select pg_temp.as_who(:'crewb');
do $$ declare v record; begin
  select * into v from crew_booked_job_view where job_id = pg_temp.job_of('r3g', '83800011');
  assert v.notes = 'Rim joists only, basement door on the left' and jsonb_array_length(v.bookings) = 1, 'crew B''s card shows crew B''s booking';
end $$;
select pg_temp.as_who(:'office');
do $$ begin
  assert jsonb_array_length((select bookings from crew_booked_job_view where job_id = pg_temp.job_of('r3g', '83800011'))) = 2, 'the office reads both';
end $$;
reset role;
select pg_temp.as_who('');
\echo '  ok R3 a crew card has each booking''s days, parts and notes, its own crew''s first'

-- ---------------------------------------------------------------------------
-- R3 "A quote signed before the release (or in 'koala' mode) can never be joined to its booked job:
-- Link, Unlink and Cancel are all refused". A job signed in Koala with no booking, never started and
-- with no actuals still waits for its booking: Link (or the visit's chain) puts the quote on the
-- booked job, which takes that job's place.
-- ---------------------------------------------------------------------------
delete from app_settings where key = 'schedule.source';
-- Before the release: four customers sign in Koala, a job each (the old way); their installs are
-- already in the ServiceMinder download. Lou's job is dated by the office, Max's cancelled by the
-- office, Ola's started by the crew; Pat's estimate came from Pat's ServiceMinder visit.
select pg_temp.put('r3e', '83900001', 'R3-41', 13, 'Lou Sample', '555-010-0141', '50 Example Rd', :'ca');
select pg_temp.put('r3e', '83900011', 'R3-42', 13, 'Max Sample', '555-010-0142', '52 Example Rd', :'ca');
select pg_temp.put('r3e', '83900021', 'R3-43', 13, 'Ola Sample', '555-010-0143', '54 Example Rd', :'ca');
select pg_temp.visit('r3e', '83900030', 'R3-44', -3, 'Pat Sample', '555-010-0144', '56 Example Rd');
select pg_temp.put('r3e', '83900031', 'R3-44', 13, 'Pat Sample', '555-010-0144', '56 Example Rd', :'ca');
select pg_temp.import('r3e');
select pg_temp.quote(41, 'Lou', '(555) 010-0141', '50 Example Rd');
select pg_temp.quote(42, 'Max', '(555) 010-0142', '52 Example Rd');
select pg_temp.quote(43, 'Ola', '(555) 010-0143', '54 Example Rd');
select pg_temp.quote(44, 'Pat', '(555) 010-0144', '56 Example Rd');
select pg_temp.link_visit('r3e', '83900030', 44);
do $$ begin
  assert pg_temp.sign(41) is not null and pg_temp.sign(42) is not null and pg_temp.sign(43) is not null and pg_temp.sign(44) is not null,
    'before the release, signing makes a job';
  assert cardinality(pg_temp.jobs_of('r3e')) = 0, 'and a booking is no job';
end $$;
update jobs set scheduled_start = pg_temp.day(13), crew_id = :'ca' where quote_id = pg_temp.qid(41);
update jobs set status = 'cancelled' where quote_id = pg_temp.qid(42);
update jobs set scheduled_start = pg_temp.day(13), crew_id = :'ca', status = 'in_progress', started_at = now() where quote_id = pg_temp.qid(43);
select set_config('r3.lou_koala', (select id::text from jobs where quote_id = pg_temp.qid(41)), false);
-- The release: the migration turns scheduling in ServiceMinder on and runs its backfill.
insert into app_settings (key, value) values ('schedule.source', '"serviceminder"') on conflict (key) do update set value = excluded.value;
select attach_booked_quotes('{}', sync_booked_jobs());
do $$ begin
  assert (pg_temp.job('r3e', '83900031')).quote_id = pg_temp.qid(44), 'Pat: the visit''s chain puts the quote on the booked job by itself';
  assert (select count(*) from jobs where estimate_id = pg_temp.estimate(44)) = 1, 'one job for Pat''s house';
end $$;
set role authenticated;
select pg_temp.as_who(:'crewa');
do $$ begin
  assert (select count(*) from (select job_id from crew_booked_job_view where street = '50 Example Rd'
                                union select job_id from crew_job_view where street = '50 Example Rd') x) = 2,
    'before the office links, crew A has Lou''s house twice (the booking and the dated job)';
end $$;
select pg_temp.as_who(:'office');
do $$ declare r jsonb; ok boolean := false; begin
  r := link_job_quote(pg_temp.job_of('r3e', '83900001'), pg_temp.qid(41));
  assert r->>'from_job' = current_setting('r3.lou_koala'), 'Link: Lou''s quote goes on the booked job: ' || r::text;
  r := link_job_quote(pg_temp.job_of('r3e', '83900011'), pg_temp.qid(42));
  assert (pg_temp.job('r3e', '83900011')).quote_id = pg_temp.qid(42), 'Max: the job the office cancelled gives way too';
  begin
    r := link_job_quote(pg_temp.job_of('r3e', '83900021'), pg_temp.qid(43));
  exception when invalid_parameter_value then ok := true;
  end;
  assert ok, 'Ola: a job the crew started keeps its quote';
end $$;
select pg_temp.as_who(:'crewa');
do $$ begin
  assert (select count(*) from (select job_id from crew_booked_job_view where street = '50 Example Rd' and status in ('scheduled', 'in_progress')
                                union select job_id from crew_job_view where street = '50 Example Rd' and status in ('scheduled', 'in_progress')) x) = 1,
    'crew A has Lou''s house once, with the signed scope';
  assert (select count(*) from crew_job_view where street = '50 Example Rd' and job_id = pg_temp.job_of('r3e', '83900001')) = 1, 'on the booked job';
end $$;
reset role;
select pg_temp.as_who('');
do $$ begin
  assert not exists (select 1 from jobs where id = current_setting('r3.lou_koala')::uuid), 'the job signed before the release is gone';
  assert (select count(*) from jobs where estimate_id in (pg_temp.estimate(41), pg_temp.estimate(42))) = 2, 'one job per house';
  assert pg_temp.quotes_same(), 'no quote written';
end $$;
\echo '  ok R3 a quote signed before the release goes on its booked job, which takes the old job''s place'

-- ---------------------------------------------------------------------------
-- R3 "Unlink passes its 'no area actuals' guard while a crew phone holds area actuals offline; the
-- crew's whole batch is then refused". A row of an area the job no longer has is skipped and named;
-- the rest of the batch is saved.
-- ---------------------------------------------------------------------------
select pg_temp.put('r3f', '84000001', 'R3-51', 0, 'Mo Sample', '555-010-0151', '60 Example Rd', :'ca');
select pg_temp.import('r3f');
select pg_temp.quote(51, 'Mo', '(555) 010-0151', '60 Example Rd');
select pg_temp.sign(51);
set role authenticated;
select pg_temp.as_who(:'office');
do $$ declare r jsonb; begin r := link_job_quote(pg_temp.job_of('r3f', '84000001'), pg_temp.qid(51)); end $$;
select pg_temp.as_who(:'crewa');
do $$ begin
  perform crew_set_job_status(pg_temp.job_of('r3f', '84000001'), 'in_progress');
  assert (select count(*) from crew_job_view where job_id = pg_temp.job_of('r3f', '84000001') and area_id = pg_temp.area(51)) = 1,
    'the crew phone has the signed scope';
end $$;
-- No signal in the attic; meanwhile the office unlinks (the server has no area actuals yet).
select pg_temp.as_who(:'office');
do $$ declare r jsonb; begin r := unlink_job_quote(pg_temp.job_of('r3f', '84000001')); end $$;
select pg_temp.as_who(:'crewa');
do $$ declare r jsonb; begin
  r := sync_job_actuals('d8600000-0000-0000-0000-000000000051', pg_temp.job_of('r3f', '84000001'), jsonb_build_array(
    jsonb_build_object('id', 'ad860000-0000-0000-0000-000000000051', 'area_id', pg_temp.area(51), 'product', 'cellulose',
                       'actual_hours', 10, 'actual_material_qty', 40, 'actual_material_unit', 'bag', 'base_row_version', null),
    jsonb_build_object('id', 'ad860000-0000-0000-0000-000000000052', 'area_id', null, 'product', null,
                       'actual_hours', 12, 'actual_drive_minutes', 20, 'actual_days', 1, 'actual_crew_size', 2, 'base_row_version', null)));
  assert r->>'status' = 'applied' and (r->>'rows')::int = 1, 'back online: the batch is applied: ' || r::text;
  assert r->'skipped' = jsonb_build_array(jsonb_build_object('area_id', pg_temp.area(51), 'product', 'cellulose')),
    'the row of the area the job no longer has is skipped and named';
end $$;
reset role;
select pg_temp.as_who('');
do $$ begin
  assert (select count(*) from job_actuals where job_id = pg_temp.job_of('r3f', '84000001')) = 1
     and (select actual_hours = 12 and actual_drive_minutes = 20 and actual_crew_size = 2 from job_actuals where job_id = pg_temp.job_of('r3f', '84000001')),
    'the whole-job row is saved: person-hours, drive, days and crew size';
end $$;
\echo '  ok R3 a row of an area the job no longer has is skipped; the rest of the batch is saved'

-- ---------------------------------------------------------------------------
-- The new booking functions are the server's own: no signed-in user or the public runs them. The
-- crew view's booking card is read as the reader (signed-in users only).
do $$ declare f text; begin
  foreach f in array array['booking_today()', 'booked_job_takes(uuid, appointments)', 'merge_booked_job(uuid, boolean)', 'split_booked_job(uuid)',
                           'booking_house_close(text, text, text, text, text, text)', 'job_signed_before_bookings(jobs)'] loop
    assert not has_function_privilege('authenticated', f, 'execute'), format('signed-in users cannot run %s', f);
    assert not has_function_privilege('anon', f, 'execute'), format('nor can the public: %s', f);
  end loop;
  assert has_function_privilege('authenticated', 'booking_crew_card(appointments)', 'execute')
     and not has_function_privilege('anon', 'booking_crew_card(appointments)', 'execute'), 'the crew view''s booking card: signed-in users only';
end $$;
\echo '  ok R3 the new functions are the server''s own'

do $$ begin assert pg_temp.quotes_same(), 'every quotes row as it was after the last signing'; end $$;
delete from app_settings where key = 'schedule.source';
\echo '  ok'

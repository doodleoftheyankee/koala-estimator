-- Automatic updates make jobs as the CSV import does (20261205000001_booked_jobs.sql and
-- 20261206000001_serviceminder_sync.sql together). Every write an update makes to appointments goes
-- through appointments_apply_sync, called by the server (the service role), and the booked jobs
-- trigger turns it into jobs at commit, as it does for a manual import. The same bookings are sent
-- both ways, an update on source 'sjsync' and the owner's CSV import on source 'sjcsv', and the jobs
-- of the two must be the same after every step: a new install is a job; a moved date, crew or length
-- moves its job; a booking left out of complete data cancels its job (data not known to be complete
-- changes no job); a booking listed again brings its job back; a multi-day install whose days come
-- in over several updates is one job; the same update again changes nothing. What an update holds
-- (a booking changed since its data was asked for, the Ids outside the part of a download it read,
-- who is on a booking when the data does not say) leaves its job alone. The locks: an update takes
-- the import's lock, then the booked jobs lock at commit; no booked jobs function takes the import's
-- lock, and crew_set_job_status takes the booked jobs lock before the job's row, so a crew's
-- Complete and an update at the same moment both finish (two sessions, through dblink, where the
-- server has it). With installs not scheduled in ServiceMinder an update makes no job, as an import
-- makes none. No quote and no other source's appointment changes. Made-up people, 555 numbers and example streets only; every id here is new,
-- and the bookings are 20 to 70 days ahead, on sources of their own.

\set owner '00000000-0000-0000-0000-0000000009f1'
\set crewa '00000000-0000-0000-0000-0000000009f2'
\set crewb '00000000-0000-0000-0000-0000000009f3'

insert into auth.users (id) values (:'owner'), (:'crewa'), (:'crewb');
insert into profiles (id, role, full_name) values
  (:'owner', 'owner', 'Owner SJ'), (:'crewa', 'crew', 'Crew Lead SJ-A'), (:'crewb', 'crew', 'Crew Lead SJ-B');
insert into crews (id, name, size, blended_hourly_cost) values
  ('a9f00000-0000-0000-0000-00000000000a', 'Crew SJ-A', 2, 35),
  ('a9f00000-0000-0000-0000-00000000000b', 'Crew SJ-B', 2, 35);
insert into crew_members (crew_id, profile_id, is_lead) values
  ('a9f00000-0000-0000-0000-00000000000a', :'crewa', true),
  ('a9f00000-0000-0000-0000-00000000000b', :'crewb', true);

-- The hard rule (no quote changes) and every other source's appointments, before anything here.
select set_config('sj.quotes', (select md5(coalesce(string_agg(row_to_json(q)::text, ',' order by q.id), '')) from quotes q), false);
create function pg_temp.others_md5() returns text language sql as $$
  select md5(coalesce(string_agg(row_to_json(a)::text, ',' order by a.id), '')) from appointments a where a.source not like 'sj%'
$$;
select set_config('sj.others', pg_temp.others_md5(), false);

-- Installs are scheduled in ServiceMinder (as on production once a download is in).
insert into app_settings (key, value) values ('schedule.source', '"serviceminder"') on conflict (key) do update set value = excluded.value;

-- The bookings, as both the update and the import page send them: one row per booking.
create temp table sj_file (ext text primary key, r jsonb not null);
create function pg_temp.sj_put(p_ext text, p_contact text, p_day int, p_minutes int, p_crew text, p_street text,
                               p_kind text default 'install', p_service text default 'Attic Insulation')
returns void language sql as $$
  insert into sj_file (ext, r) values (p_ext, jsonb_build_object(
    'external_id', p_ext, 'external_contact_id', p_contact, 'service', p_service, 'kind', p_kind,
    'starts_at', to_char(((current_date + p_day)::timestamp + interval '9 hours') at time zone 'America/New_York' at time zone 'UTC',
                         'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'duration_minutes', p_minutes, 'duration_text', null, 'timeframe', null,
    'customer_name', 'Seam Customer ' || p_contact, 'email', null, 'phone', '555-010-09' || right(p_ext, 2),
    'street', p_street, 'street2', null, 'city', 'Newark', 'state', 'DE', 'zip', '19801',
    'parts', '["R-49 blown cellulose"]'::jsonb, 'crew_parts', '["R-49 blown cellulose"]'::jsonb,
    'agent_name', null, 'additional_agents', '[]'::jsonb, 'assigned_profile_id', null,
    'crew_id', case p_crew when 'A' then 'a9f00000-0000-0000-0000-00000000000a' when 'B' then 'a9f00000-0000-0000-0000-00000000000b' end,
    'notes', null, 'flash_message', null, 'constraints_text', null, 'custom_fields', '{}'::jsonb))
  on conflict (ext) do update set r = excluded.r
$$;
create function pg_temp.sj_rows(p_only text[] default null) returns jsonb language sql as $$
  select coalesce(jsonb_agg(r order by ext), '[]') from sj_file where p_only is null or ext = any (p_only)
$$;
create function pg_temp.sj_header(p_source text) returns jsonb language sql as $$
  select jsonb_build_object('source', p_source, 'filename', case when p_source = 'sjsync' then 'ServiceMinder automatic update' else 'seam.csv' end,
                            'window_start', current_date + 20, 'window_end', current_date + 70, 'tz', 'America/New_York')
$$;
-- A source's jobs, in words: status, first day (days from today), days, crew, flag, cancelled by its
-- booking's removal, and its bookings (Id and status), the jobs in the order of their first Id.
create function pg_temp.sj_jobs(p_source text) returns text language sql as $$
  select coalesce(string_agg(format('%s %s+%s %s %s %s [%s]', j.status, j.scheduled_start - current_date, j.scheduled_days::int,
                                    coalesce(c.name, 'no crew'), coalesce(j.booking_flag, '-'), j.cancelled_by_booking, k.ids),
                             '; ' order by k.first), '')
    from jobs j
    left join crews c on c.id = j.crew_id
    cross join lateral (select string_agg(a.external_id || ':' || a.status, ',' order by a.external_id) as ids, min(a.external_id) as first
                          from job_bookings b join appointments a on a.id = b.appointment_id
                         where b.job_id = j.id and a.source = p_source) k
   where k.ids is not null
$$;
create function pg_temp.sj_job(p_source text, p_ext text) returns jobs language sql as $$
  select j from jobs j join job_bookings b on b.job_id = j.id join appointments a on a.id = b.appointment_id
   where a.source = p_source and a.external_id = p_ext
$$;
create function pg_temp.sj_jobs_md5() returns text language sql as $$
  select md5(coalesce((select string_agg(row_to_json(j)::text, ',' order by j.id) from jobs j
                        where exists (select 1 from job_bookings b join appointments a on a.id = b.appointment_id
                                       where b.job_id = j.id and a.source in ('sjsync', 'sjcsv'))), '') || '|' ||
             coalesce((select string_agg(row_to_json(b)::text, ',' order by b.appointment_id)
                         from job_bookings b join appointments a on a.id = b.appointment_id where a.source in ('sjsync', 'sjcsv')), ''))
$$;

-- ---------------------------------------------------------------------------
-- The locks, as written: only the two imports take the import's lock, and crew_set_job_status takes
-- the booked jobs lock before it locks the job's row (as the import's trigger does)
-- ---------------------------------------------------------------------------
do $$
declare src text := (select prosrc from pg_proc where proname = 'crew_set_job_status' and pronamespace = 'public'::regnamespace);
begin
  assert (select string_agg(proname, ',' order by proname) from pg_proc
           where pronamespace = 'public'::regnamespace and prosrc like '%appointments_apply_import:%') = 'appointments_apply_import,appointments_apply_sync',
    'no booked jobs function takes the import''s lock: an update''s lock, then the booked jobs lock at commit, is the only order';
  assert position('koala.booked_jobs' in src) > 0 and position('koala.booked_jobs' in src) < position('for update' in src),
    'crew_set_job_status takes the booked jobs lock before the job''s row';
  assert (select prosecdef and pg_get_userbyid(proowner) = (select pg_get_userbyid(p.proowner) from pg_proc p where p.proname = 'appointments_apply_import')
            from pg_proc where proname = 'tg_appointments_booked_job'),
    'the trigger runs as the owner of the import functions (security definer), whoever the caller is: the server too';
  assert (select tgdeferrable and tginitdeferred from pg_trigger where tgname = 'appointments_booked_job'), 'at commit, as for an import';
end $$;

-- ---------------------------------------------------------------------------
-- 1. New bookings: each install is a job, the visit none; the update's jobs are the import's
-- ---------------------------------------------------------------------------
select pg_temp.sj_put('9101', 'k91', 30, 480, 'A', '11 Example Rd');
select pg_temp.sj_put('9102', 'k92', 32, 480, 'B', '12 Example Rd');
select pg_temp.sj_put('9103', 'k93', 31, 60, null, '13 Example Rd', 'estimate', 'Home Evaluation');
select pg_temp.sj_rows() as rows, pg_temp.sj_header('sjsync') as synchdr, pg_temp.sj_header('sjcsv') as csvhdr \gset
set role service_role;
select appointments_apply_sync(:'synchdr', :'rows', true, '{}') as res \gset
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', :'owner', false);
select import_appointments(:'csvhdr', :'rows') as csvres \gset
reset role;
select set_config('request.jwt.claim.sub', '', false);
do $$
declare j jobs;
begin
  assert pg_temp.sj_jobs('sjsync') <> '', 'the update made jobs';
  assert pg_temp.sj_jobs('sjsync') = pg_temp.sj_jobs('sjcsv'), 'the update''s jobs are the import''s: ' || pg_temp.sj_jobs('sjsync') || ' / ' || pg_temp.sj_jobs('sjcsv');
  assert pg_temp.sj_jobs('sjsync') = 'scheduled 30+1 Crew SJ-A - f [9101:scheduled]; scheduled 32+1 Crew SJ-B - f [9102:scheduled]',
    'one job per install, on its day and crew; the visit is no job: ' || pg_temp.sj_jobs('sjsync');
  j := pg_temp.sj_job('sjsync', '9101');
  assert j.quote_id is null and j.revenue is null, 'a booked job: no quote, no price';
  assert (select bool_and(l.actor_id is null) and count(*) = 2 from audit_log l
           where l.action = 'job.booked' and l.row_id in ((pg_temp.sj_job('sjsync', '9101')).id::text, (pg_temp.sj_job('sjsync', '9102')).id::text)),
    'audited, by the server (no one signed in)';
  assert (select bool_and(l.actor_id = '00000000-0000-0000-0000-0000000009f1') and count(*) = 2 from audit_log l
           where l.action = 'job.booked' and l.row_id in ((pg_temp.sj_job('sjcsv', '9101')).id::text, (pg_temp.sj_job('sjcsv', '9102')).id::text)),
    'the import''s by the owner who imported';
end $$;
select set_config('sj.job1', (pg_temp.sj_job('sjsync', '9101')).id::text, false),
       set_config('sj.job2', (pg_temp.sj_job('sjsync', '9102')).id::text, false);

-- ---------------------------------------------------------------------------
-- 2. The same update again, and the same file again: nothing changes
-- ---------------------------------------------------------------------------
select set_config('sj.jobs_md5', pg_temp.sj_jobs_md5(), false),
       set_config('sj.audit', (select count(*)::text from audit_log where action like 'job.%'), false),
       set_config('sj.updated', (select max(updated_at)::text from appointments where source in ('sjsync', 'sjcsv')), false);
set role service_role;
select appointments_apply_sync(:'synchdr', :'rows', true, '{}') as res \gset
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', :'owner', false);
select import_appointments(:'csvhdr', :'rows') as csvres \gset
reset role;
select set_config('request.jwt.claim.sub', '', false);
select set_config('sj.res', :'res', false);
do $$ begin
  assert (current_setting('sj.res')::jsonb->>'unchanged') = '3' and (current_setting('sj.res')::jsonb->>'added') = '0',
    'the same update again: 3 unchanged, nothing added: ' || current_setting('sj.res');
  assert pg_temp.sj_jobs_md5() = current_setting('sj.jobs_md5'), 'the same update again changes no job and no booking link';
  assert (select count(*)::text from audit_log where action like 'job.%') = current_setting('sj.audit'), 'and audits no job change';
  assert (select max(updated_at)::text from appointments where source in ('sjsync', 'sjcsv')) = current_setting('sj.updated'), 'and changes no appointment';
end $$;

-- ---------------------------------------------------------------------------
-- 3. ServiceMinder moves a date, a crew and a length: the same jobs follow
-- ---------------------------------------------------------------------------
select pg_temp.sj_put('9101', 'k91', 33, 480, 'A', '11 Example Rd');
select pg_temp.sj_put('9102', 'k92', 32, 2880, 'A', '12 Example Rd');
select pg_temp.sj_rows() as rows \gset
set role service_role;
select appointments_apply_sync(:'synchdr', :'rows', true, '{}') as res \gset
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', :'owner', false);
select import_appointments(:'csvhdr', :'rows') as csvres \gset
reset role;
select set_config('request.jwt.claim.sub', '', false);
do $$ begin
  assert pg_temp.sj_jobs('sjsync') = pg_temp.sj_jobs('sjcsv'), 'moved the same way: ' || pg_temp.sj_jobs('sjsync') || ' / ' || pg_temp.sj_jobs('sjcsv');
  assert pg_temp.sj_jobs('sjsync') = 'scheduled 33+1 Crew SJ-A - f [9101:scheduled]; scheduled 32+2 Crew SJ-A - f [9102:scheduled]',
    'the moved day, the other crew, two days: ' || pg_temp.sj_jobs('sjsync');
  assert (pg_temp.sj_job('sjsync', '9101')).id::text = current_setting('sj.job1') and (pg_temp.sj_job('sjsync', '9102')).id::text = current_setting('sj.job2'),
    'the same jobs, moved (no new job)';
end $$;

-- ---------------------------------------------------------------------------
-- 4. A multi-day install whose second day comes in with a later update (data not known to be
-- complete: it adds and changes only) is one job, as with a second import of the whole file
-- ---------------------------------------------------------------------------
select pg_temp.sj_put('9104', 'k94', 40, 480, 'A', '14 Example Rd');
select pg_temp.sj_rows() as rows \gset
set role service_role;
select appointments_apply_sync(:'synchdr', :'rows', true, '{}') as res \gset
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', :'owner', false);
select import_appointments(:'csvhdr', :'rows') as csvres \gset
reset role;
select set_config('request.jwt.claim.sub', '', false);
select pg_temp.sj_put('9105', 'k94', 41, 480, 'A', '14 Example Rd');
select pg_temp.sj_rows(array['9105']) as part, pg_temp.sj_rows() as rows \gset
set role service_role;
select appointments_apply_sync(:'synchdr', :'part', false, '{}') as res \gset
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', :'owner', false);
select import_appointments(:'csvhdr', :'rows') as csvres \gset
reset role;
select set_config('request.jwt.claim.sub', '', false);
do $$ begin
  assert pg_temp.sj_jobs('sjsync') = pg_temp.sj_jobs('sjcsv'), 'the second day joins the same way: ' || pg_temp.sj_jobs('sjsync') || ' / ' || pg_temp.sj_jobs('sjcsv');
  assert (pg_temp.sj_job('sjsync', '9104')).id = (pg_temp.sj_job('sjsync', '9105')).id, 'one install, one job, over two updates';
  assert pg_temp.sj_jobs('sjsync') like '%scheduled 40+2 Crew SJ-A - f [9104:scheduled,9105:scheduled]%', 'its two days: ' || pg_temp.sj_jobs('sjsync');
  assert (select count(*) from appointments where source = 'sjsync' and status = 'removed') = 0, 'data not known to be complete removed nothing';
end $$;

-- ---------------------------------------------------------------------------
-- 5. A booking ServiceMinder no longer has. Data not known to be complete leaves its job alone;
-- complete data marks it removed and cancels its job, as a file without it does
-- ---------------------------------------------------------------------------
delete from sj_file where ext = '9102';
select pg_temp.sj_rows(array['9101']) as part, pg_temp.sj_rows() as rows \gset
set role service_role;
select appointments_apply_sync(:'synchdr', :'part', false, '{}') as res \gset
reset role;
do $$ begin
  assert (pg_temp.sj_job('sjsync', '9102')).status = 'scheduled', 'data not known to be complete cancels no job';
  assert pg_temp.sj_jobs('sjsync') = pg_temp.sj_jobs('sjcsv'), 'still the import''s jobs';
end $$;
set role service_role;
select appointments_apply_sync(:'synchdr', :'rows', true, '{}') as res \gset
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', :'owner', false);
select import_appointments(:'csvhdr', :'rows') as csvres \gset
reset role;
select set_config('request.jwt.claim.sub', '', false);
do $$
declare j jobs;
begin
  assert pg_temp.sj_jobs('sjsync') = pg_temp.sj_jobs('sjcsv'), 'removed the same way: ' || pg_temp.sj_jobs('sjsync') || ' / ' || pg_temp.sj_jobs('sjcsv');
  j := pg_temp.sj_job('sjsync', '9102');
  assert j.id::text = current_setting('sj.job2') and j.status = 'cancelled' and j.cancelled_by_booking,
    'the job no crew started is cancelled by its booking''s removal: ' || row_to_json(j)::text;
  assert (select count(*) from audit_log where action = 'job.cancelled_by_booking' and row_id = j.id::text and actor_id is null) = 1, 'audited, by the server';
end $$;

-- ---------------------------------------------------------------------------
-- 6. The booking is listed again: its job comes back
-- ---------------------------------------------------------------------------
select pg_temp.sj_put('9102', 'k92', 32, 2880, 'A', '12 Example Rd');
select pg_temp.sj_rows() as rows \gset
set role service_role;
select appointments_apply_sync(:'synchdr', :'rows', true, '{}') as res \gset
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', :'owner', false);
select import_appointments(:'csvhdr', :'rows') as csvres \gset
reset role;
select set_config('request.jwt.claim.sub', '', false);
do $$
declare j jobs;
begin
  assert pg_temp.sj_jobs('sjsync') = pg_temp.sj_jobs('sjcsv'), 'back the same way: ' || pg_temp.sj_jobs('sjsync') || ' / ' || pg_temp.sj_jobs('sjcsv');
  j := pg_temp.sj_job('sjsync', '9102');
  assert j.id::text = current_setting('sj.job2') and j.status = 'scheduled' and not j.cancelled_by_booking and j.scheduled_start = current_date + 32,
    'the same job, scheduled again on its day: ' || row_to_json(j)::text;
  assert pg_temp.sj_jobs('sjsync') = 'scheduled 33+1 Crew SJ-A - f [9101:scheduled]; scheduled 32+2 Crew SJ-A - f [9102:scheduled]; scheduled 40+2 Crew SJ-A - f [9104:scheduled,9105:scheduled]',
    'every job as the file says: ' || pg_temp.sj_jobs('sjsync');
end $$;

-- ---------------------------------------------------------------------------
-- 7. What an update holds leaves its job alone: a booking changed since the data was asked for (an
-- older download, kept), and, for part of a download, the bookings outside its Ids
-- ---------------------------------------------------------------------------
select set_config('sj.jobs_md5', pg_temp.sj_jobs_md5(), false);
select pg_temp.sj_put('9101', 'k91', 36, 480, 'B', '11 Example Rd');
select pg_temp.sj_rows() as older, jsonb_build_object('as_of', now() - interval '1 hour') as hold \gset
set role service_role;
select appointments_apply_sync(:'synchdr', :'older', true, :'hold') as res \gset
reset role;
select pg_temp.sj_put('9101', 'k91', 33, 480, 'A', '11 Example Rd');
select pg_temp.sj_rows(array['9104', '9105']) as part \gset
set role service_role;
select appointments_apply_sync(:'synchdr', :'part', true, '{"from_id": 9104, "to_id": 9105}') as res2 \gset
reset role;
select set_config('sj.res', :'res', false);
do $$ begin
  assert (current_setting('sj.res')::jsonb->>'held')::int >= 1, 'the older data holds the bookings changed since: ' || current_setting('sj.res');
  assert pg_temp.sj_jobs_md5() = current_setting('sj.jobs_md5'),
    'older data held (the booking changed since it was asked for) and part of a download (Ids 9104 to 9105) change no job: ' || pg_temp.sj_jobs('sjsync');
  assert (select count(*) from appointments where source = 'sjsync' and status = 'removed') = 0, 'and remove no booking';
end $$;

-- ---------------------------------------------------------------------------
-- 8. A crew's Complete and an update at the same moment both finish. Three sessions: this one holds
-- the booked jobs lock, an update (the server's) waits for it at commit, then a Complete (the
-- owner's) of the job whose booking the update changes; this one lets go. Before
-- crew_set_job_status took the booked jobs lock first, the Complete locked the job's row, the
-- update took the lock and waited for the row, and Postgres stopped the Complete (deadlock).
-- Needs dblink (Postgres's contrib, as the test server and CI have it); skipped where it is not.
-- ---------------------------------------------------------------------------
select exists (select 1 from pg_available_extensions where name = 'dblink') as has_dblink \gset
\if :has_dblink
create schema sj_dblink;
create extension dblink schema sj_dblink;
create temp table sj_lock_rows (ext text primary key, r jsonb not null);
insert into sj_lock_rows (ext, r)
select x.ext, jsonb_build_object('external_id', x.ext, 'external_contact_id', 'k99', 'service', 'Attic Insulation', 'kind', 'install',
         'starts_at', to_char(((current_date + x.d)::timestamp + interval '9 hours') at time zone 'America/New_York' at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
         'duration_minutes', 480, 'customer_name', 'Seam Customer k99', 'phone', '555-010-0999', 'street', '19 Example Rd', 'city', 'Newark',
         'state', 'DE', 'zip', '19801', 'crew_id', x.crew)
  from (values ('9901', 0, 'a9f00000-0000-0000-0000-00000000000a'), ('9902', 1, 'a9f00000-0000-0000-0000-00000000000b')) x(ext, d, crew);
select jsonb_build_object('source', 'sjlock', 'filename', 'ServiceMinder automatic update', 'window_start', current_date - 1,
                          'window_end', current_date + 5, 'tz', 'America/New_York') as lockhdr,
       (select jsonb_agg(r order by ext) from sj_lock_rows) as lockrows,
       (select jsonb_agg(case when ext = '9902' then r || '{"duration_minutes": 2880}' else r end order by ext) from sj_lock_rows) as lockrows2 \gset
set role service_role;
select appointments_apply_sync(:'lockhdr', :'lockrows', true, '{}') as res \gset
reset role;
-- One install of two crews (today crew A, tomorrow crew B) is one job; crew A started it today.
select set_config('sj.lockjob', (j).id::text, false) from (select pg_temp.sj_job('sjlock', '9901') as j) x;
do $$ begin
  assert (pg_temp.sj_job('sjlock', '9902')).id::text = current_setting('sj.lockjob'), 'the two crews'' days are one job';
end $$;
update jobs set status = 'in_progress', started_at = now() where id = current_setting('sj.lockjob')::uuid;
select set_config('sj.conn', format('host=%s port=%s dbname=%s user=%s', split_part(current_setting('unix_socket_directories'), ',', 1),
                                    current_setting('port'), current_database(), current_user), false);
select sj_dblink.dblink_connect('sj_update', current_setting('sj.conn')), sj_dblink.dblink_connect('sj_crew', current_setting('sj.conn'));
select * from sj_dblink.dblink('sj_update', 'set role service_role') as t(x text);
select * from sj_dblink.dblink('sj_crew', format('select set_config(''request.jwt.claim.sub'', %L, false)', :'owner')) as t(x text);
select * from sj_dblink.dblink('sj_crew', 'set role authenticated') as t(x text);
begin;
select pg_advisory_xact_lock(hashtext('koala.booked_jobs'));
-- The update lengthens crew B's day to two; at commit its trigger waits for the booked jobs lock.
select sj_dblink.dblink_send_query('sj_update', format('select appointments_apply_sync(%L::jsonb, %L::jsonb, true, ''{}'')::text', :'lockhdr', :'lockrows2'));
select pg_sleep(0.5);
-- The owner taps Complete on the job (crew B's later day then goes to a job of its own).
select sj_dblink.dblink_send_query('sj_crew', format('select crew_set_job_status(%L, ''completed'')::text', current_setting('sj.lockjob')));
select pg_sleep(0.5);
commit;
do $$
declare v text; v_update text := 'ok'; v_crew text := 'ok';
begin
  begin
    select x into v from sj_dblink.dblink_get_result('sj_update') as t(x text);
  exception when others then v_update := sqlstate || ' ' || sqlerrm;
  end;
  begin
    select x into v from sj_dblink.dblink_get_result('sj_crew') as t(x text);
  exception when others then v_crew := sqlstate || ' ' || sqlerrm;
  end;
  assert v_update = 'ok' and v_crew = 'ok', format('both finish, no deadlock: the update %s, the Complete %s', v_update, v_crew);
  assert (select status from jobs where id = current_setting('sj.lockjob')::uuid) = 'completed', 'the job is completed';
  assert (select a.duration_minutes from appointments a where a.source = 'sjlock' and a.external_id = '9902') = 2880, 'the update is in';
  assert (pg_temp.sj_job('sjlock', '9902')).id::text <> current_setting('sj.lockjob')
     and (pg_temp.sj_job('sjlock', '9902')).status = 'scheduled' and (pg_temp.sj_job('sjlock', '9902')).scheduled_days = 2,
    'crew B''s later day went to a job of its own, two days long, as Complete does';
end $$;
select sj_dblink.dblink_disconnect('sj_update'), sj_dblink.dblink_disconnect('sj_crew');
drop extension dblink;
drop schema sj_dblink;
\else
\echo '  (no dblink here: the two-session Complete and update check is skipped; the lock order is checked above)'
\endif

-- ---------------------------------------------------------------------------
-- 9. An update that keeps who is on its bookings (data without the lead's or the helpers' column:
-- p_hold.fields holds the people, the team member and the crew) changes no job. The update keeps
-- each booking's kind too (lib/appointments/sync/plan.ts): who is on an install service's booking
-- decides it, and the data does not say. 9107 is an install the estimator leads with crew A on it;
-- 9108 is the estimator's visit under an install service. The database keeps no kind: a kind
-- decided from the people the data lacks would cancel 9107's job, and make 9108 a job no crew sees.
-- ---------------------------------------------------------------------------
\set est '00000000-0000-0000-0000-0000000009f4'
insert into auth.users (id) values (:'est');
insert into profiles (id, role, full_name) values (:'est', 'estimator', 'Estimator SJ');
select pg_temp.sj_put('9107', 'k97', 44, 480, 'A', '47 Held Lane');
select pg_temp.sj_put('9108', 'k98', 45, 60, null, '48 Held Lane', 'estimate');
update sj_file set r = r || jsonb_build_object('agent_name', 'Estimator SJ', 'assigned_profile_id', :'est', 'additional_agents', jsonb_build_array('Crew Lead SJ-A'))
 where ext = '9107';
update sj_file set r = r || jsonb_build_object('agent_name', 'Estimator SJ', 'assigned_profile_id', :'est', 'crew_parts', '[]'::jsonb) where ext = '9108';
select pg_temp.sj_rows() as rows \gset
set role service_role;
select appointments_apply_sync(:'synchdr', :'rows', true, '{}') as res \gset
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', :'owner', false);
select import_appointments(:'csvhdr', :'rows') as csvres \gset
reset role;
select set_config('request.jwt.claim.sub', '', false);
do $$ begin
  assert pg_temp.sj_jobs('sjsync') = pg_temp.sj_jobs('sjcsv'), 'the update''s jobs are the import''s: ' || pg_temp.sj_jobs('sjsync') || ' / ' || pg_temp.sj_jobs('sjcsv');
  assert pg_temp.sj_jobs('sjsync') like '%scheduled 44+1 Crew SJ-A - f [9107:scheduled]%', 'the install the estimator leads is crew A''s job: ' || pg_temp.sj_jobs('sjsync');
  assert pg_temp.sj_job('sjsync', '9108') is null, 'the estimator''s visit is no job';
end $$;
select set_config('sj.jobs_md5', pg_temp.sj_jobs_md5(), false),
       set_config('sj.audit', (select count(*)::text from audit_log where action like 'job.%'), false),
       set_config('sj.updated', (select max(updated_at)::text from appointments where source = 'sjsync'), false);
-- The update from the list without the helpers (9107) and without the lead (9108), as plan.ts writes
-- it: the people the data has, the crew those people give (none), the kind Koala has.
select jsonb_agg(case x.e->>'external_id'
                   when '9107' then x.e || '{"additional_agents": [], "crew_id": null}'
                   when '9108' then x.e || '{"agent_name": null, "assigned_profile_id": null}'
                   else x.e end order by x.i) as held_rows,
       '{"fields": ["agent_name", "assigned_profile_id", "additional_agents", "crew_id", "custom_fields"]}' as hold
  from jsonb_array_elements(:'rows'::jsonb) with ordinality x(e, i) \gset
set role service_role;
select appointments_apply_sync(:'synchdr', :'held_rows', true, :'hold') as res \gset
reset role;
select set_config('sj.res', :'res', false);
do $$ begin
  assert (current_setting('sj.res')::jsonb->>'updated') = '0' and (current_setting('sj.res')::jsonb->>'removed') = '0',
    'who is on each booking is kept: nothing changed: ' || current_setting('sj.res');
  assert pg_temp.sj_jobs_md5() = current_setting('sj.jobs_md5'), 'an update that keeps who is on its bookings changes no job: ' || pg_temp.sj_jobs('sjsync');
  assert (select count(*)::text from audit_log where action like 'job.%') = current_setting('sj.audit'), 'and audits no job change';
  assert (select max(updated_at)::text from appointments where source = 'sjsync') = current_setting('sj.updated'), 'and changes no appointment';
  assert (select a.crew_id = 'a9f00000-0000-0000-0000-00000000000a' and a.additional_agents = array['Crew Lead SJ-A'] from appointments a
           where a.source = 'sjsync' and a.external_id = '9107'), 'the install keeps its people and crew A';
  assert (select a.agent_name = 'Estimator SJ' and a.kind = 'estimate' from appointments a where a.source = 'sjsync' and a.external_id = '9108'),
    'the visit keeps its estimator';
end $$;
-- Why the kind is kept: the same update with the kind decided from the people the data lacks (the
-- install made the estimator's visit, the visit made an install) cancels the install's job and makes
-- the visit a job no crew sees. Its booked jobs trigger runs at once here (set constraints), and
-- all of it is undone.
begin;
select jsonb_agg(case x.e->>'external_id' when '9107' then x.e || '{"kind": "estimate"}' when '9108' then x.e || '{"kind": "install"}' else x.e end
                 order by x.i) as guessed_rows
  from jsonb_array_elements(:'held_rows'::jsonb) with ordinality x(e, i) \gset
set role service_role;
select appointments_apply_sync(:'synchdr', :'guessed_rows', true, :'hold') as res \gset
reset role;
set constraints appointments_booked_job immediate;
do $$ begin
  assert (pg_temp.sj_job('sjsync', '9107')).status = 'cancelled' and (pg_temp.sj_job('sjsync', '9107')).cancelled_by_booking,
    'a kind from the people the data lacks cancels the install''s job: ' || pg_temp.sj_jobs('sjsync');
  assert (pg_temp.sj_job('sjsync', '9108')).status = 'scheduled' and (pg_temp.sj_job('sjsync', '9108')).crew_id is null,
    'and makes the estimator''s visit a job no crew sees: ' || pg_temp.sj_jobs('sjsync');
end $$;
rollback;
do $$ begin
  assert pg_temp.sj_jobs_md5() = current_setting('sj.jobs_md5'), 'undone';
end $$;

-- ---------------------------------------------------------------------------
-- 10. Installs not scheduled in ServiceMinder: an update makes no job, as an import makes none
-- ---------------------------------------------------------------------------
delete from app_settings where key = 'schedule.source';
select pg_temp.sj_put('9106', 'k96', 50, 480, 'A', '16 Example Rd');
select pg_temp.sj_rows(array['9106']) as part \gset
set role service_role;
select appointments_apply_sync(:'synchdr', :'part', false, '{}') as res \gset
reset role;
do $$ begin
  assert (select status from appointments where source = 'sjsync' and external_id = '9106') = 'scheduled', 'the booking is in';
  assert pg_temp.sj_job('sjsync', '9106') is null, 'and is no job: installs are not scheduled in ServiceMinder';
end $$;

-- ---------------------------------------------------------------------------
-- Nothing else changed: no quote, no other source's appointment
-- ---------------------------------------------------------------------------
do $$ begin
  assert (select md5(coalesce(string_agg(row_to_json(q)::text, ',' order by q.id), '')) from quotes q) = current_setting('sj.quotes'),
    'no quote changed (md5 of every quotes row)';
  assert pg_temp.others_md5() = current_setting('sj.others'), 'no other source''s appointment changed';
end $$;
\echo '  ok'

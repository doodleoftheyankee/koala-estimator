-- Checks after supabase/migrations/20261224000001_crew_app_roof_sheet.sql is applied.
-- Read only: one SELECT, it writes nothing and shows counts and names of database objects, never a
-- customer. Run it in Supabase (SQL Editor) right after the last part (release-notes.txt, step 2);
-- before the migration it stops with an error.
-- Every line must say ok. A line that says FAIL: stop, do not merge the code, and send the result to
-- whoever runs the release.
with v(n) as (select unnest(array['crew_job_view','crew_booked_job_view','crew_appointment_view','crew_serviceminder_scope_view','crew_signed_quote_view','crew_actuals_view','crew_job_roof_view'])),
c(k, what, got, want) as (
  select 1, 'the seven crew views are there, each a security barrier', (select count(*) from v join pg_class p on p.relname = v.n and p.relnamespace = 'public'::regnamespace and p.relkind = 'v' and 'security_barrier=true' = any (p.reloptions)), 7
  union all select 2, 'each of them reads for an estimator too', (select count(*) from v where pg_get_viewdef(to_regclass('public.' || n)) like '%''estimator''%'), 7
  union all select 3, 'the public reads none of them', (select count(*) from v where has_table_privilege('anon', 'public.' || n, 'select')), 0
  union all select 4, 'signed-in users read all seven', (select count(*) from v where has_table_privilege('authenticated', 'public.' || n, 'select')), 7
  union all select 5, 'signed-in users write through none of them', (select count(*) from v where has_table_privilege('authenticated', 'public.' || n, 'insert, update, delete')), 0
  union all select 6, 'job_roof_lookups has row security on', (select count(*) from pg_class where oid = to_regclass('public.job_roof_lookups') and relrowsecurity), 1
  union all select 7, 'and nobody signed in, nor the public, has a right on it', (select count(*) from unnest(array['anon','authenticated']) r where has_table_privilege(r, 'public.job_roof_lookups', 'select, insert, update, delete')), 0
  union all select 8, 'the server reads and writes it', (select count(*) from unnest(array['select','insert','update']) p where has_table_privilege('service_role', 'public.job_roof_lookups', p)), 3
  union all select 9, 'only the server may claim a paid lookup', (select count(*) from unnest(array['anon','authenticated']) r where has_function_privilege(r, 'public.job_roof_claim(uuid, text, uuid, boolean, uuid)', 'execute')), 0
  union all select 10, 'and the server may', (select count(*) where has_function_privilege('service_role', 'public.job_roof_claim(uuid, text, uuid, boolean, uuid)', 'execute')), 1
  union all select 11, 'one lookup at a time per house (unique index)', (select count(*) from pg_index where indexrelid = to_regclass('public.job_roof_lookups_one_per_house') and indisunique and indisvalid), 1
  union all select 12, 'Try again taps allowed per job per day', job_roof_retries_a_day()::bigint, 2
  union all select 13, 'a crew reads no lookup row (restrictive policy)', (select count(*) from pg_policies where schemaname = 'public' and tablename = 'roof_lookups' and policyname = 'roof_lookups_not_crew' and permissive = 'RESTRICTIVE' and cmd = 'SELECT'), 1
  union all select 14, 'an estimator reads the always-bring list setting', (select count(*) from pg_policies where schemaname = 'public' and tablename = 'app_settings' and policyname = 'app_settings_estimator_load_list'), 1
  union all select 15, 'jobs with a paid lookup before the new app is live', (select count(*) from job_roof_lookups where auto_at is not null), 0
  -- The columns the access check went over (release-notes.txt, "Who sees what"): the address, which
  -- lookup and how it stands. Any other column was not looked at.
  union all select 16, 'crew_job_roof_view has the 15 columns checked and no other', (select count(*) filter (where a.attname = any (array['job_id','status','street','street2','city','state','zip','estimate_lookups','roof_state','lookup_id','source','stamp','fail_code','auto_used','retries_left'])) - count(*) filter (where a.attname <> all (array['job_id','status','street','street2','city','state','zip','estimate_lookups','roof_state','lookup_id','source','stamp','fail_code','auto_used','retries_left'])) from pg_attribute a where a.attrelid = to_regclass('public.crew_job_roof_view') and a.attnum > 0 and not a.attisdropped), 15
)
select k as n, what as "check", got || ' (must be ' || want || ')' as result,
       case when got = want then 'ok' else 'FAIL' end as status
  from c
 order by k;

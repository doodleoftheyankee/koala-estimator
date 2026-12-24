-- Checks after supabase/migrations/20261225000001_quote_check.sql is applied.
-- Read only: one SELECT, it writes nothing and shows counts, never a customer. Run it in Supabase (SQL
-- Editor) right after the migration (release-notes.txt, step 3); before the migration it stops with an error.
-- Every line must say ok. A line that says FAIL: stop, do not merge the code, and send the result to
-- whoever runs the release. Lines 7 to 9 say ok only until the owner has saved something on Quote check.
with t(n) as (values ('quote_check_settings'), ('quote_check_lines'), ('quote_check_quotes')),
f(id) as (select 'public.quote_check_read(date,date,integer,integer,bigint[])'::regprocedure),
c(k, what, got, want) as (
  select 1, 'the three tables are there', (select count(*) from t where to_regclass('public.' || n) is not null), 3
  union all select 2, 'row security is on for each', (select count(*) from t join pg_class p on p.oid = to_regclass('public.' || n) where p.relrowsecurity), 3
  union all select 3, 'each has a rule that lets the owner alone read and write', (select count(*) from pg_policies where schemaname = 'public' and tablename in (select n from t) and cmd = 'ALL' and roles = '{authenticated}' and replace(qual, 'public.', '') = 'has_role(VARIADIC ARRAY[''owner''::user_role])' and replace(with_check, 'public.', '') = 'has_role(VARIADIC ARRAY[''owner''::user_role])'), 3
  union all select 4, 'and no other rule', (select count(*) from pg_policies where schemaname = 'public' and tablename in (select n from t)), 3
  union all select 5, 'triggers on them (who changed it, and the audit log)', (select count(*) from pg_trigger where not tgisinternal and tgrelid in (select to_regclass('public.' || n) from t)), 6
  union all select 6, 'rows of settings', (select count(*) from quote_check_settings), 1
  union all select 7, 'the settings are at their starting values', (select count(*) from quote_check_settings where crew_hourly = 30 and keep_share = 0.4 and rim_height_ft = 1 and drive_minutes = 20), 1
  union all select 8, 'typed sizes', (select count(*) from quote_check_lines), 0
  union all select 9, 'notes and quotes left out', (select count(*) from quote_check_quotes), 0
  union all select 10, 'the public has no right on any of them', (select count(*) from t where has_table_privilege('anon', 'public.' || n, 'select, insert, update, delete, truncate')), 0
  union all select 11, 'signed-in users can neither add nor delete the settings row', (select count(*) from unnest(array['insert', 'delete', 'truncate']) p where has_table_privilege('authenticated', 'public.quote_check_settings', p)), 0
  union all select 12, 'the public cannot call the read', (select count(*) from f where has_function_privilege('anon', id, 'execute')), 0
  union all select 13, 'signed-in users can (it gives quotes to the owner only)', (select count(*) from f where has_function_privilege('authenticated', id, 'execute')), 1
  union all select 14, 'the read asks for the owner, writes nothing and has its search path set', (select count(*) from f join pg_proc p on p.oid = f.id where p.prosrc like '%has_role(''owner'')%' and p.provolatile = 's' and 'search_path=public, pg_temp' = any (p.proconfig)), 1
  union all select 15, 'nobody signed in, nor the public, can call the trigger''s function', (select count(*) from unnest(array['anon', 'authenticated']) r where has_function_privilege(r, 'public.tg_quote_check_touch()', 'execute')), 0
  union all select 16, 'the read runs, and counts no more quotes than there are proposals', (select count(*) where (quote_check_read('1900-01-01', '2999-12-31', 1) ->> 'total')::bigint between 0 and (select count(*) from serviceminder_proposals where gone_at is null)), 1
)
select k as n, what as "check", got || ' (must be ' || want || ')' as result,
       case when got = want then 'ok' else 'FAIL' end as status
  from c
 order by k;

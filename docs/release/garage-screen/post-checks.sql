-- Checks after supabase/migrations/20261226000001_garage_screen.sql is applied.
-- Read only: one SELECT, it writes nothing and shows counts, never a customer. Run it in Supabase (SQL
-- Editor) right after the migration (release-notes.txt, step 3); before the migration it stops with an error.
-- Every line must say ok. A line that says FAIL: stop, do not merge the code, and send the result to
-- whoever runs the release. Lines 16 to 18 say ok only until the owner has made the link or a message is saved.
with t(n) as (values ('garage_screen'), ('garage_messages'), ('garage_work')),
f(n, id, staff) as (values
  ('read', 'public.garage_screen_read(text)'::regprocedure, false),
  ('link', 'public.garage_screen_set_link(text)'::regprocedure, true),
  ('save', 'public.garage_screen_save(boolean, boolean, boolean)'::regprocedure, true),
  ('clean', 'public.garage_clean_text(text, text)'::regprocedure, false),
  ('name', 'public.garage_last_name(text, boolean)'::regprocedure, false),
  ('limit', 'public.tg_garage_messages()'::regprocedure, false)),
c(k, what, got, want) as (
  select 1, 'the three tables are there', (select count(*) from t where to_regclass('public.' || n) is not null), 3
  union all select 2, 'row security is on for each', (select count(*) from t join pg_class p on p.oid = to_regclass('public.' || n) where p.relrowsecurity), 3
  union all select 3, 'the owner alone reads the screen''s settings', (select count(*) from pg_policies where schemaname = 'public' and tablename = 'garage_screen' and cmd = 'SELECT' and roles = '{authenticated}' and qual ~ 'has_role' and qual ~ 'owner' and qual !~ 'office|estimator|crew'), 1
  union all select 4, 'the owner and the office alone read and write the messages', (select count(*) from pg_policies where schemaname = 'public' and tablename = 'garage_messages' and cmd = 'ALL' and roles = '{authenticated}' and qual ~ 'has_role' and qual ~ 'owner' and qual ~ 'office' and qual !~ 'estimator|crew' and with_check = qual), 1
  union all select 5, 'and there is no other rule on the three tables', (select count(*) from pg_policies where schemaname = 'public' and tablename in (select n from t)), 2
  union all select 6, 'the public has no right on any of them', (select count(*) from t where has_table_privilege('anon', 'public.' || n, 'select, insert, update, delete, truncate') or has_any_column_privilege('anon', 'public.' || n, 'select, insert, update')), 0
  union all select 7, 'nobody signed in can read the link''s hash', (select count(*) where has_column_privilege('authenticated', 'public.garage_screen', 'token_hash', 'select')), 0
  union all select 8, 'nor write the screen''s settings past their functions', (select count(*) where has_table_privilege('authenticated', 'public.garage_screen', 'insert, update, delete, truncate') or has_any_column_privilege('authenticated', 'public.garage_screen', 'insert, update')), 0
  union all select 9, 'nor touch the kept part names', (select count(*) where has_table_privilege('authenticated', 'public.garage_work', 'select, insert, update, delete, truncate') or has_any_column_privilege('authenticated', 'public.garage_work', 'select, insert, update')), 0
  union all select 10, 'the public can call none of the six functions', (select count(*) from f where has_function_privilege('anon', id, 'execute')), 0
  union all select 11, 'signed-in users can call only the owner''s two', (select count(*) from f where has_function_privilege('authenticated', id, 'execute') = staff), 6
  union all select 12, 'the server''s own key can call the read', (select count(*) from f where n = 'read' and has_function_privilege('service_role', id, 'execute')), 1
  union all select 13, 'each function has its search path set', (select count(*) from f join pg_proc p on p.oid = f.id where 'search_path=public, pg_temp' = any (p.proconfig)), 6
  union all select 14, 'the owner''s two ask for the owner', (select count(*) from f join pg_proc p on p.oid = f.id where f.staff and p.prosrc like '%has_role(''owner'')%'), 2
  union all select 15, 'triggers on the messages (ten at most, and the audit log)', (select count(*) from pg_trigger where not tgisinternal and tgrelid = 'public.garage_messages'::regclass), 2
  union all select 16, 'no link yet', (select count(*) from garage_screen), 0
  union all select 17, 'no messages yet', (select count(*) from garage_messages), 0
  union all select 18, 'no kept part names yet', (select count(*) from garage_work), 0
  union all select 19, 'a link that does not exist gives "off" and nothing else', (select count(*) where garage_screen_read(repeat('0', 64)) = '{"on": false}'::jsonb), 1
  union all select 20, 'the text cleaner keeps a street and drops a price, a phone number and a gate code', (select count(*) where garage_clean_text('4 Gate Lane', 'place') = '4 Gate Lane' and garage_clean_text('Gate code 1234', 'place') is null and garage_clean_text('Call 555-010-0000', 'message') is null and coalesce(garage_clean_text('Owes $10', 'message'), '') !~ '10'), 1
)
select k as n, what as "check", got || ' (must be ' || want || ')' as result,
       case when got = want then 'ok' else 'FAIL' end as status
  from c
 order by k;

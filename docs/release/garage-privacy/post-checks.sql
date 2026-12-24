-- Checks after supabase/migrations/20261227000001_garage_screen_privacy.sql is applied.
-- Read only: one SELECT, it writes nothing and shows counts, never a customer. Every line must say ok.
with c(k, what, got, want) as (
  select 1, 'the public and signed-in users can call none of the three functions', (select count(*) from (values ('public.garage_screen_read(text)'::regprocedure), ('public.garage_clean_text(text, text)'::regprocedure), ('public.garage_last_name(text, boolean)'::regprocedure)) f(id) where has_function_privilege('anon', id, 'execute') or has_function_privilege('authenticated', id, 'execute')), 0
  union all select 2, 'the server''s own key can call the read', (select count(*) where has_function_privilege('service_role', 'public.garage_screen_read(text)', 'execute')), 1
  union all select 3, 'a link that does not exist gives "off" and nothing else', (select count(*) where garage_screen_read(repeat('0', 64)) = '{"on": false}'::jsonb), 1
  union all select 4, 'a note after a street is cut off', (select count(*) where garage_clean_text('12 Test St, ask for Pat, spare key on porch', 'place') = '12 Test St'), 1
  union all select 5, 'a code in a street is left out', (select count(*) where garage_clean_text('12 Test St, pin 4451', 'place') is null and garage_clean_text('12 Test St gatecode 4451', 'place') is null), 1
  union all select 6, 'a code or a phone number in a message is left out', (select count(*) where garage_clean_text('Safe is 4451', 'message') is null and garage_clean_text('Call 302 - 555 - 0142', 'message') is null), 1
  union all select 7, 'an ordinary street and message stay whole', (select count(*) where garage_clean_text('4 Gate Lane', 'place') = '4 Gate Lane' and garage_clean_text('Safety meeting Friday 7:30 AM', 'message') = 'Safety meeting Friday 7:30 AM'), 1
  union all select 8, 'a second person''s first name is never the last name', (select count(*) where garage_last_name('Pat Lee - Sam', true) = 'Lee' and garage_last_name('Pat Lee n Sam', true) = 'Lee'), 1
)
select k as n, what as "check", got || ' (must be ' || want || ')' as result,
       case when got = want then 'ok' else 'FAIL' end as status
  from c
 order by k;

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
  union all select 9, 'an ordinary customer''s last name still shows', (select count(*) where garage_last_name('Pat Lee', true) = 'Lee'), 1
  union all select 10, 'a company or a family trust gives no last name', (select count(*) where garage_last_name('Test Homes LLC', true) is null and garage_last_name('Lee Family Trust', true) is null), 1
  union all select 11, 'a title and one word may be a first name: left out', (select count(*) where garage_last_name('Mrs. Pat', true) is null), 1
  union all select 12, 'a part about money never shows as the work', (select count(*) where garage_clean_text('Energy Incentive', 'words') is null and garage_clean_text('Bonus Rebate', 'words') is null and garage_clean_text('Fiberglass', 'words') = 'Fiberglass'), 1
  union all select 13, 'each of the three functions has its search path set', (select count(*) from pg_proc where oid in ('public.garage_screen_read(text)'::regprocedure, 'public.garage_clean_text(text, text)'::regprocedure, 'public.garage_last_name(text, boolean)'::regprocedure) and 'search_path=public, pg_temp' = any (proconfig)), 3
  union all select 14, 'the owner''s two functions are still there for signed-in users', (select count(*) where has_function_privilege('authenticated', 'public.garage_screen_set_link(text)', 'execute') and has_function_privilege('authenticated', 'public.garage_screen_save(boolean, boolean, boolean)', 'execute')), 1
  union all select 15, 'nobody signed in can read the link''s hash', (select count(*) where has_column_privilege('authenticated', 'public.garage_screen', 'token_hash', 'select')), 0
  union all select 16, 'one link at most, ten messages at most', (select count(*) where (select count(*) from garage_screen) <= 1 and (select count(*) from garage_messages) <= 10), 1
  union all select 17, 'a street keeps the last word of its name', (select count(*) where garage_clean_text('18 Fox Run Ridge', 'place') = '18 Fox Run Ridge' and garage_clean_text('4 Mill Run Estates, ask for Pat', 'place') = '4 Mill Run Estates'), 1
  union all select 18, 'a ZIP without its state does not hide the street or the town', (select count(*) where garage_clean_text('12 Test St 19711', 'place') = '12 Test St' and garage_clean_text('Wilmington 19803', 'place') = 'Wilmington'), 1
  union all select 19, 'a street field with only a number stops nothing', (select count(*) where garage_clean_text('12', 'place') is null), 1
  union all select 20, 'ordinary parts show', (select count(*) where garage_clean_text('Bonus Room') = 'Bonus Room' and garage_clean_text('Garage Ceiling 1,200 sq ft') = 'Garage Ceiling 1,200 sq ft' and garage_clean_text('Sound Reduction Batts') = 'Sound Reduction Batts'), 1
  union all select 21, 'ordinary numbers in a message show', (select count(*) where garage_clean_text('Truck 205 door is broken', 'message') is not null and garage_clean_text('Open 24/7', 'message') is not null and garage_clean_text('Front door is at 1412 Main St', 'message') is not null), 1
  union all select 22, 'a code far after the word code, and other ways to get in, are left out', (select count(*) where garage_clean_text('New gate code starting Monday 12/28 is 4451', 'message') is null and garage_clean_text('4451 gets you in', 'message') is null and garage_clean_text('Key is under the mat', 'message') is null), 1
  union all select 23, 'a last name of two parts stays whole after a title', (select count(*) where garage_last_name('Mr. Van Dyke', true) = 'Van Dyke' and garage_last_name('Dr. & Mrs. Lee', true) = 'Lee'), 1
  union all select 24, 'a person called Church has a name, a church has none', (select count(*) where garage_last_name('Pat Church', true) = 'Church' and garage_last_name('Church', false) = 'Church' and garage_last_name('Grace Church', true) is null and garage_last_name('Pastor Pat', true) is null), 1
  union all select 25, 'a street called Gate or Key keeps its name, a gate''s note does not show', (select count(*) where garage_clean_text('5 Kings Gate', 'place') = '5 Kings Gate' and garage_clean_text('5 Golden Key, Newark, DE 19711', 'place') = '5 Golden Key, Newark, DE 19711' and garage_clean_text('12 Broadway key on porch', 'place') = '12 Broadway' and garage_clean_text('5 Kings Gate 4451', 'place') is null), 1
)
select k as n, what as "check", got || ' (must be ' || want || ')' as result,
       case when got = want then 'ok' else 'FAIL' end as status
  from c
 order by k;

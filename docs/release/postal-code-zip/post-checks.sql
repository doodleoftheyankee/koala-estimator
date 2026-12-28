-- Checks after supabase/migrations/20261228000001_postal_code_zip.sql is applied.
-- Read only: one SELECT, it writes nothing and shows counts, never a customer. Every line must say ok.
with sm as (
  select *, btrim(custom_fields ->> 'Postal Code') as answer from appointments where source = 'serviceminder'
), c(k, what, got, want) as (
  select 1, 'no booking has a ZIP in its answers and none in its address', (select count(*) from sm where answer ~ '^\d{5}(-\d{4})?$' and nullif(btrim(zip), '') is null), 0::bigint
  union all select 2, 'no ZIP differs from its answer', (select count(*) from sm where answer ~ '^\d{5}(-\d{4})?$' and left(zip, 5) <> left(answer, 5)), 0
  union all select 3, 'every ZIP filled in is a ZIP', (select count(*) from sm where answer is not null and nullif(zip, '') is not null and zip !~ '^\d{5}(-\d{4})?$'), 0
  union all select 4, 'no 4-digit answer (a lost first 0) is left without its ZIP', (select count(*) from sm where answer ~ '^\d{4}$' and nullif(btrim(zip), '') is null), 0
  union all select 5, 'no open job''s booking lacks a ZIP its answers have', (select count(*) from jobs j join job_bookings b on b.job_id = j.id join sm on sm.id = b.appointment_id where j.status in ('scheduled', 'in_progress') and sm.answer ~ '^\d{4,5}(-\d{4})?$' and nullif(btrim(sm.zip), '') is null), 0
  union all select 6, 'every booking on a job is an appointment', (select count(*) from job_bookings b where not exists (select 1 from appointments a where a.id = b.appointment_id)), 0
  union all select 7, 'every booking on a job has its job', (select count(*) from job_bookings b where not exists (select 1 from jobs j where j.id = b.job_id)), 0
  union all select 8, 'no booking is on two jobs', (select count(*) from (select appointment_id from job_bookings group by 1 having count(distinct job_id) > 1) x), 0
  union all select 9, 'no ServiceMinder booking is there twice', (select count(*) from (select external_id from sm where external_id is not null group by 1 having count(*) > 1) x), 0
  union all select 10, 'the booked jobs'' trigger is there and on', (select count(*) from pg_trigger where tgrelid = 'public.appointments'::regclass and tgname = 'appointments_booked_job' and tgenabled = 'O'), 1
  union all select 11, 'it still waits for the end of an import', (select count(*) from pg_trigger where tgrelid = 'public.appointments'::regclass and tgname = 'appointments_booked_job' and tgdeferrable and tginitdeferred), 1
  union all select 12, 'appointments keep their row rules', (select count(*) from pg_class where oid = 'public.appointments'::regclass and relrowsecurity), 1
  union all select 13, 'the public cannot read appointments', (select count(*) where has_table_privilege('anon', 'public.appointments', 'select') and exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'appointments' and 'anon' = any (roles))), 0
  union all select 14, 'the public cannot read the roof card''s view', (select count(*) where has_table_privilege('anon', 'public.crew_job_roof_view', 'select')), 0
  union all select 15, 'the roof card''s view gives the ZIP', (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'crew_job_roof_view' and column_name = 'zip'), 1
)
select k as n, what as "check", got || ' (must be ' || want || ')' as result,
       case when got = want then 'ok' else 'FAIL' end as status
  from c order by k;

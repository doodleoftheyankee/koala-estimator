-- Checks after supabase/migrations/20261228000001_booking_zip.sql is applied.
-- Read only: one SELECT, it writes nothing and shows counts, never a customer. Every line must say ok.
with c(k, what, got, want) as (
  select 1, 'bookings with no ZIP whose ZIP is still among the answers',
         (select count(*) from appointments a where a.source = 'serviceminder' and coalesce(btrim(a.zip), '') = ''
             and exists (select 1 from jsonb_each_text(a.custom_fields) f
                          where regexp_replace(lower(f.key), '[^a-z0-9]', '', 'g') in ('postalcode', 'zipcode') and btrim(f.value) ~ '^[0-9]{5}(-[0-9]{4})?$')), 0
  union all
  select 2, 'booked installs on no job',
         (select count(*) from appointments a where a.kind = 'install' and a.status = 'scheduled' and not exists (select 1 from job_bookings b where b.appointment_id = a.id)), 0
)
select k as n, what as "check", got || ' (must be ' || want || ')' as result, case when got = want then 'ok' else 'FAIL' end as status from c order by k;

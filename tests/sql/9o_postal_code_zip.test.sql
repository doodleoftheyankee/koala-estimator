-- An empty ZIP is filled from the "Postal Code" answer kept with the appointment
-- (20261228000001_postal_code_zip.sql): old bookings too, never over a ZIP, never from anything that
-- is no ZIP or another source, no job changed, and nothing the second time.
insert into app_settings (key, value) values ('schedule.source', '"serviceminder"') on conflict (key) do update set value = excluded.value;
begin;
insert into appointments (id, source, external_id, external_contact_id, service, kind, status, starts_at, customer_name, street, city, state, zip, custom_fields, content_hash)
select ('9e000000-0000-0000-0000-00000000000' || n)::uuid, src, '9900000' || n, '9910000' || n, 'Attic Insulation', 'install', 'scheduled',
       now() - n * interval '9 days', 'Zip Customer ' || n, n || ' Example Rd', 'Testville', 'DE', zip, fields::jsonb, 'zip-' || n
  from (values (1, 'serviceminder', null, '{"Postal Code": "19001", "Gate": "left"}'),
               (2, 'serviceminder', '', '{"Postal Code": " 7030 "}'),
               (3, 'serviceminder', '19002', '{"Postal Code": "19009"}'),
               (4, 'serviceminder', null, '{"Postal Code": "ask"}'),
               (5, 'serviceminder', null, '{}'),
               (6, 'zipother', null, '{"Postal Code": "19001"}'),
               (7, 'serviceminder', null, '{"Postal Code": "19001-1234"}')) x(n, src, zip, fields);
commit;
create temp table zip_before as select id, to_jsonb(a) - 'zip' - 'updated_at' as r from appointments a;
create temp table zip_jobs as select to_jsonb(j) as r from jobs j union all select to_jsonb(b) from job_bookings b;
\ir ../../supabase/migrations/20261228000001_postal_code_zip.sql
create temp table zip_once as select to_jsonb(a) as r from appointments a;
\ir ../../supabase/migrations/20261228000001_postal_code_zip.sql
do $$
begin
  assert (select array_agg(coalesce(zip, '-') order by id) from appointments where id::text like '9e000000-%')
       = array['19001', '07030', '19002', '-', '-', '-', '19001-1234'], 'the ZIPs';
  assert exists (select 1 from job_bookings where appointment_id = '9e000000-0000-0000-0000-000000000002'), 'the old booking is on a job';
  assert not exists (select 1 from appointments a join zip_before b using (id) where to_jsonb(a) - 'zip' - 'updated_at' <> b.r), 'nothing but the ZIP';
  assert not exists ((select to_jsonb(j) from jobs j union all select to_jsonb(b) from job_bookings b) except select r from zip_jobs), 'no job changed';
  assert not exists (select to_jsonb(a) from appointments a except select r from zip_once), 'again: nothing';
end $$;
delete from app_settings where key = 'schedule.source';
\echo '  ok'

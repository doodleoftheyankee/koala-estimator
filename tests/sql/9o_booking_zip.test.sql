-- The ZIP of the bookings Koala already has (20261228000001_booking_zip.sql): moved from the "Postal
-- Code" answer to the address, only when the booking has none and it is a real one; the crew app's roof
-- view then has the job's full address. Run twice, it changes nothing.
\set ON_ERROR_STOP on
begin;
insert into appointments (source, external_id, external_contact_id, service, kind, status, starts_at, customer_name, street, city, state, zip, custom_fields, content_hash) values
  ('serviceminder', 'zip-1', 'zc-1', 'Attic Insulation', 'install', 'scheduled', now() - interval '40 days', 'Zip One', '1 Zip Test Rd', 'Newark', 'DE', null, '{"Postal Code": "19711", "Attic access": "Hatch"}', 'x'),
  ('serviceminder', 'zip-2', 'zc-2', 'Attic Insulation', 'install', 'scheduled', now() + interval '20 days', 'Zip Two', '2 Zip Test Rd', 'Newark', 'DE', '19702', '{"Postal Code": "19711"}', 'x'),
  ('serviceminder', 'zip-3', 'zc-3', 'Attic Insulation', 'install', 'scheduled', now() + interval '30 days', 'Zip Three', '3 Zip Test Rd', 'Newark', 'DE', null, '{"Postal Code": "ask"}', 'x');
\ir ../../supabase/migrations/20261228000001_booking_zip.sql
do $$
begin
  if (select (zip, custom_fields, content_hash = appointment_content_hash(a)) from appointments a where external_id = 'zip-1')
     is distinct from ('19711'::text, '{"Attic access": "Hatch"}'::jsonb, true) then
    raise exception 'the ZIP was not moved to the address'; end if;
  if (select (zip, custom_fields) from appointments where external_id = 'zip-2') is distinct from ('19702'::text, '{"Postal Code": "19711"}'::jsonb) then
    raise exception 'a ZIP already there was changed'; end if;
  if (select (zip, custom_fields) from appointments where external_id = 'zip-3') is distinct from (null::text, '{"Postal Code": "ask"}'::jsonb) then
    raise exception 'words were taken for a ZIP'; end if;
end $$;
create temp table before as select md5(string_agg(a::text, ',' order by id)) as m from appointments a;
\ir ../../supabase/migrations/20261228000001_booking_zip.sql
do $$ begin
  if (select m from before) is distinct from (select md5(string_agg(a::text, ',' order by id)) from appointments a) then
    raise exception 'a second run changed a booking'; end if;
end $$;
rollback;

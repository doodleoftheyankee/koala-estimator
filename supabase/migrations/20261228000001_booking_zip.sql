-- =============================================================================
-- The ZIP of the bookings Koala already has.
--
-- ServiceMinder's automatic download names the ZIP column "Postal Code", which Koala kept as one of the
-- business's own questions (custom_fields) instead of the address's ZIP. Without a ZIP no job's roof is
-- looked up (docs/crew-app-roof.md). The app now reads the column (lib/appointments/serviceminder.ts), so
-- the next update puts the ZIP on every booking on its days (14 days back to 180 ahead). This does the
-- same, once, for all bookings, the older ones no update reaches any more included.
--
-- Only a booking with no ZIP and a real one (5 digits, or ZIP+4) under "Postal Code" or "Zip Code" is
-- changed: the ZIP is moved to its place, exactly as the update writes it. No other field, no function,
-- table or permission changes. The booking's own trigger then runs as for any update of its address.
-- Running it again changes nothing.
-- =============================================================================
do $$
declare v_ids uuid[];
begin
  with found as (
    select a.id, min(btrim(f.value)) as zip, array_agg(f.key) as labels
      from appointments a, jsonb_each_text(a.custom_fields) f
     where a.source = 'serviceminder' and coalesce(btrim(a.zip), '') = ''
       and regexp_replace(lower(f.key), '[^a-z0-9]', '', 'g') in ('postalcode', 'zipcode')
       and btrim(f.value) ~ '^[0-9]{5}(-[0-9]{4})?$'
     group by a.id
    having count(distinct btrim(f.value)) = 1
  ), moved as (
    update appointments a
       set zip = found.zip, custom_fields = a.custom_fields - found.labels, updated_at = now()
      from found where a.id = found.id
    returning a.id
  )
  select array_agg(id) into v_ids from moved;
  update appointments a set content_hash = appointment_content_hash(a) where a.id = any (v_ids);
end $$;

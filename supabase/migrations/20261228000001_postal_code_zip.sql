-- ServiceMinder's download names the ZIP "Postal Code". Until lib/appointments/serviceminder.ts
-- OTHER_NAMES, Koala kept it as an answer to a question and left appointments.zip empty. An update
-- only rewrites the days from 14 back, so an older booking whose job is still open would never get
-- its ZIP, and its Roof card could not look the roof up. This fills an empty ZIP from the answer kept
-- with the same appointment. Nothing else is written: the jobs and which booking is on which job must
-- come out the same, or the whole of it is undone. Again: nothing left to fill.
do $$
declare v_before text; v_after text; n int;
begin
  perform pg_advisory_xact_lock(hashtext('koala.booked_jobs'));
  select md5(coalesce((select string_agg(to_jsonb(j)::text, ',' order by j.id) from jobs j), '')
          || coalesce((select string_agg(to_jsonb(b)::text, ',' order by b.appointment_id) from job_bookings b), '')) into v_before;
  update appointments a set zip = z.zip, updated_at = now()
    from (select id, case when v ~ '^\d{4}$' then '0' || v else v end as zip
            from (select id, btrim(custom_fields ->> 'Postal Code') as v from appointments
                   where source = 'serviceminder' and nullif(btrim(zip), '') is null) x
           where v ~ '^\d{4,5}$' or v ~ '^\d{5}-\d{4}$') z
   where a.id = z.id;
  get diagnostics n = row_count;
  -- The booked jobs' trigger waits for the commit: run it now, to see what it did.
  set constraints appointments_booked_job immediate;
  select md5(coalesce((select string_agg(to_jsonb(j)::text, ',' order by j.id) from jobs j), '')
          || coalesce((select string_agg(to_jsonb(b)::text, ',' order by b.appointment_id) from job_bookings b), '')) into v_after;
  if n > 0 and v_before <> v_after then raise exception 'postal code: filling the ZIPs would change a job, so nothing was changed'; end if;
  set constraints appointments_booked_job deferred;
  raise notice 'postal code: % ZIPs filled', n;
end $$;

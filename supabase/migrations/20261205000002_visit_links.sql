-- =============================================================================
-- Visits connect to estimates.
--
-- An estimate visit booked in the scheduling system (ServiceMinder, imported into appointments) is
-- tied to the Koala estimate made for it (appointments.estimate_id), so the office sees which
-- visits still need an estimate and a booked job finds the customer's estimate.
--
--   * link_appointment_estimate(p_appointment, p_estimate): who may link which estimate to which
--     visit.
--       - The owner and the office: any estimate, to any estimate visit (the Schedule's Link
--         estimate, and an estimate they start from a visit on the field app).
--       - An estimator: an estimate of theirs, to an estimate visit assigned to them (the field
--         app, when the phone syncs an estimate started from the visit or one that matches it).
--     Only an estimate visit (not an install or other booking), and still only while the visit has
--     no estimate: a linked visit keeps it (linking the same one again answers true). Audited.
--
-- The link is the only appointment column written anywhere outside the imports, and this function
-- is the only writer of it; an import never touches it. Nothing else in this file writes a table.
-- Replaces the function from 20261201000001_appointments.sql, which let the owner and the office
-- link only their own estimates (to any booking), and let an estimator link one to a visit assigned
-- to nobody. Idempotent: running it twice changes nothing.
-- =============================================================================

create or replace function link_appointment_estimate(p_appointment uuid, p_estimate uuid)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v appointments;
  v_staff boolean := has_role('owner', 'office');
begin
  if not has_role('owner', 'office', 'estimator') then
    raise exception 'this role cannot link appointments to estimates' using errcode = '42501';
  end if;
  if p_appointment is null or p_estimate is null then return false; end if;
  -- The estimate: any for the owner and the office; an estimator's own otherwise.
  if not exists (select 1 from estimates e where e.id = p_estimate and (v_staff or e.estimator_id = auth.uid())) then
    return false;
  end if;
  select * into v from appointments a where a.id = p_appointment for update;
  if not found then return false; end if;
  -- An estimate visit: any for the owner and the office; one assigned to the estimator otherwise.
  if v.kind <> 'estimate' then return false; end if;
  -- (coalesce: a visit assigned to nobody is not the estimator's. The earlier function let an
  -- estimator link one, its null comparison passing the check.)
  if not (v_staff or coalesce(v.assigned_profile_id = auth.uid(), false)) then return false; end if;
  if v.estimate_id is not null then return v.estimate_id = p_estimate; end if;
  update appointments set estimate_id = p_estimate where id = p_appointment;
  perform log_event('appointments.link_estimate', 'appointments', p_appointment::text,
                    jsonb_build_object('estimate_id', p_estimate));
  return true;
end $$;
comment on function link_appointment_estimate(uuid, uuid) is
  'Links an estimate to an estimate visit while the visit has none: the owner and the office any estimate to any visit, an estimator their own estimate to a visit assigned to them.';
revoke all on function link_appointment_estimate(uuid, uuid) from public, anon;
grant execute on function link_appointment_estimate(uuid, uuid) to authenticated;

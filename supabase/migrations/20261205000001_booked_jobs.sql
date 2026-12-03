-- =============================================================================
-- Booked installs are jobs.
--
-- Every install booked in the scheduling system (ServiceMinder, imported into appointments) is a
-- job on Jobs and on the crew's phone: one job per house and booking, whose date and crew follow
-- the booking. A quote signed in Koala for the same customer joins that job instead of making a
-- second one (owner decision 5). A job signed in Koala reaches the crews only once it has a date,
-- from its booking or typed by the office (owner decision 6).
--
--   * jobs: quote_id and estimate_id may be null (a booked job nobody has quoted in Koala yet),
--     both or neither. booking_flag tells the office that the booking moved after the crew started
--     ('changed_after_start') or is gone ('booking_removed'); cancelled_by_booking marks a job the
--     booking's removal cancelled (it reopens when the booking comes back).
--   * job_bookings: which bookings make up which job. The appointment is the key, so a booking
--     belongs to one job at most. A job with no quote always has a booking (checked at commit).
--     Owner and office read it; crews only through the views below.
--   * sync_booked_job(appointment): runs after every insert of an appointment and every change of
--     its kind, status, start or crew (the import), and once over every install below. An install
--     still booked and not yet on a job joins
--       (i)  the job that already has a booking of the same ServiceMinder contact and service, at
--            the same street (or one of the two has none), within 7 days: a multi-day install
--            (a weekend or a holiday between its days too), a second crew, the same booking read
--            twice. When several jobs are that install (its days came out of order, or a day
--            booked later falls between days already on two jobs), it joins the first (one not
--            started, a signed one first, else the earliest) and the others merge into it unless
--            something is recorded on them or the office put them together: the same bookings
--            make the same jobs whatever order they arrive in, as the backfill makes them. When
--            every one is a job with no quote its booking's removal cancelled (the customer signed
--            while the install was cancelled), or one whose first day is before the day the
--            quote of rule (ii)'s signed job was sent while this booking is on that day or later
--            (other work), the signed job takes the booking instead; the cancelled jobs go into
--            it, the others are left as they are; else
--       (ii) the one job signed in Koala with no booking still booked (never had one, or it was
--            cancelled) for the same house
--            (booking_matches_estimate: a visit of the same contact linked to its estimate at the
--            booking's street, Address2 and ZIP; else the estimate's street and ZIP, a unit on
--            one side only still the house; or, when one of the two has no street to match, a
--            visit of the same contact linked to its estimate; never a phone or an email alone,
--            which a landlord or a family shares across houses), not
--            cancelled, and, when the crew already started it on a day the office typed, within
--            7 days of that day (it keeps its dates; "Booking moved" if they differ); else
--       a new job with no quote (scheduled, no revenue).
--     Then the job's schedule follows its bookings still booked: the first day (New York date),
--     the number of days (every day one of them covers, once: a booking lasting "2 days" covers
--     its date and the next; booking_day_list), the crew of the earliest one that names a crew. Only while the job is
--     scheduled: a started job keeps its dates and gets booking_flag 'changed_after_start'. With
--     no booking left: a job with no quote not started is cancelled (cancelled_by_booking); a
--     signed job not started loses its date ('booking_removed', the crews no longer see it); a
--     started job only gets the flag. A booking that comes back reopens what it cancelled, unless
--     that is a job with no quote and the house has a signed job waiting for its booking (rule
--     (ii)): the cancelled job then goes into the signed job. A
--     signed job not started whose last booking the office takes off (unlink, or link to another
--     job) is as signing made it: no date, the quote's crew days, the estimate's crew.
--   * Date and crew of a job with a booking still booked are read-only for signed-in users
--     ("change it in ServiceMinder"); the import keeps them.
--   * tg_quote_signed_job: signing joins the one booked job at the same house with no quote whose
--     first booked day (booked_job_first_day) is the day the quote was sent or later, and that
--     has not started and has no actuals or tests, or that the crew already started (or
--     finished): the quote written at the door, or signed once the job is done; it keeps its
--     dates and the work recorded. A quote sent after that day is for other work, also when the
--     install was never marked done. The job gets the quote, the estimate and the revenue; date,
--     crew and days keep following the booking. Otherwise the job is made as before, and takes
--     the one install booking at the house not yet on a job, if exactly one.
--   * link_job_booking / unlink_job_booking: the office's corrections, audited. Linking the
--     booking of a started job with no quote on a signed job with nothing of its own puts the
--     quote on the started job, and the signed job goes.
--   * Crews: is_crew_job and crew_set_job_status also count the crew of a booking still booked
--     (a second crew); crew_job_view shows a crew a job only once it has a date or has started;
--     crew_booked_job_view (new) is every job with a booking as a crew reads it, its words through
--     the booking strippers, never a price or the revenue; crew_appointment_view gains job_id, so
--     the crew app shows a booking that is a job as the job only.
--   * blower_door_tests: a test-out on a booked job with no estimate is kept on the job alone.
--
-- Appointments and quotes are only read here: no statement in this file, and no function it
-- makes, writes either table. Additive and idempotent: running it twice changes nothing.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Jobs: a booked job may have no quote yet
-- -----------------------------------------------------------------------------
alter table jobs alter column quote_id drop not null;
alter table jobs alter column estimate_id drop not null;
alter table jobs drop constraint if exists jobs_quote_with_estimate;
alter table jobs add constraint jobs_quote_with_estimate check ((quote_id is null) = (estimate_id is null));
alter table jobs add column if not exists booking_flag text;
alter table jobs drop constraint if exists jobs_booking_flag_check;
alter table jobs add constraint jobs_booking_flag_check check (booking_flag in ('changed_after_start', 'booking_removed'));
alter table jobs add column if not exists cancelled_by_booking boolean not null default false;
comment on column jobs.booking_flag is
  'Set when the ServiceMinder booking moved after the job started (changed_after_start) or is no longer booked (booking_removed). Cleared when the booking matches again.';
comment on column jobs.cancelled_by_booking is
  'The job was cancelled because its booking was removed in ServiceMinder; it reopens if the booking comes back.';

-- -----------------------------------------------------------------------------
-- The bookings of a job
-- -----------------------------------------------------------------------------
create table if not exists job_bookings (
  appointment_id uuid primary key references appointments(id) on delete restrict,
  job_id         uuid not null references jobs(id) on delete cascade,
  linked_at      timestamptz not null default now(),
  linked_by      uuid references profiles(id)          -- null: the import or the signing linked it
);
create index if not exists job_bookings_job_idx on job_bookings (job_id);
comment on table job_bookings is
  'Which ServiceMinder bookings make up which job (one job per booking at most). Written only by the booking functions.';

alter table job_bookings enable row level security;
-- Production grants every new table to the API roles (default privileges): the public gets nothing,
-- signed-in users only read (owner and office, by the policy). Revoking again changes nothing.
revoke all on table job_bookings from anon;
revoke insert, update, delete, truncate, references, trigger on table job_bookings from authenticated;
drop policy if exists job_bookings_read on job_bookings;
create policy job_bookings_read on job_bookings for select
  using (not has_role('crew') and has_role('owner', 'office'));

-- A job with no quote is a booking: it always has one (checked when the transaction commits).
create or replace function tg_job_needs_booking() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_job uuid;
begin
  if tg_table_name = 'jobs' then v_job := new.id; else v_job := old.job_id; end if;
  if exists (select 1 from jobs j where j.id = v_job and j.quote_id is null)
     and not exists (select 1 from job_bookings b where b.job_id = v_job) then
    raise exception 'a job with no quote needs a booking' using errcode = '23514';
  end if;
  return null;
end $$;
drop trigger if exists jobs_need_booking on jobs;
create constraint trigger jobs_need_booking after insert or update of quote_id on jobs
deferrable initially deferred for each row execute function tg_job_needs_booking();
drop trigger if exists job_bookings_keep_one on job_bookings;
create constraint trigger job_bookings_keep_one after delete or update of job_id on job_bookings
deferrable initially deferred for each row execute function tg_job_needs_booking();

-- -----------------------------------------------------------------------------
-- The business's time zone: a booking's day is its New York date (lib/format.ts BUSINESS_TIME_ZONE)
-- -----------------------------------------------------------------------------
create or replace function business_time_zone() returns text
language sql immutable set search_path = public as $$ select 'America/New_York'::text $$;
comment on function business_time_zone() is 'The business''s time zone (the same as lib/format.ts BUSINESS_TIME_ZONE).';
revoke all on function business_time_zone() from public, anon;
grant execute on function business_time_zone() to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- Matching a booking to a customer: the last 10 digits of a phone, an email in lower case, a street
-- (lower case, punctuation out, common words shortened) with the first 5 digits of the ZIP. Null
-- when there is too little to match on. lib/appointments/matchKeys.ts is the same in TypeScript.
-- -----------------------------------------------------------------------------
create or replace function booking_phone_key(p text) returns text
language sql immutable set search_path = public as $$
  select case when length(d) >= 10 then right(d, 10) end
    from (select regexp_replace(coalesce(p, ''), '[^0-9]', '', 'g') as d) x
$$;

create or replace function booking_email_key(p text) returns text
language sql immutable set search_path = public as $$
  select case when position('@' in e) > 1 then e end from (select lower(btrim(coalesce(p, ''))) as e) x
$$;

create or replace function booking_street_key(p_street text, p_zip text) returns text
language sql immutable set search_path = public as $$
  select case when s <> '' and z is not null then s || '|' || z end
    from (select
            (select coalesce(string_agg(case w
                       when 'street' then 'st' when 'road' then 'rd' when 'avenue' then 'ave' when 'av' then 'ave'
                       when 'drive' then 'dr' when 'lane' then 'ln' when 'court' then 'ct' when 'place' then 'pl'
                       when 'boulevard' then 'blvd' when 'circle' then 'cir' when 'terrace' then 'ter'
                       when 'parkway' then 'pkwy' when 'highway' then 'hwy' when 'square' then 'sq' when 'trail' then 'trl'
                       when 'north' then 'n' when 'south' then 's' when 'east' then 'e' when 'west' then 'w'
                       else w end, ' ' order by i), '')
               from regexp_split_to_table(btrim(regexp_replace(lower(coalesce(p_street, '')), '[^a-z0-9]+', ' ', 'g')), ' ')
                    with ordinality t(w, i)
              where w <> '') as s,
            substring(regexp_replace(coalesce(p_zip, ''), '[^0-9]', '', 'g') from '^[0-9]{5}') as z) x
$$;

-- A house and its unit, apart. The unit is ServiceMinder's Address2 (street2), and what follows a
-- comma, a "#" or the word apt, apartment, unit, suite or ste in the street: "34 Fictional Ave, Apt
-- 2" (as Start estimate writes a visit's street and Address2), "34 Fictional Ave #2" and "34
-- Fictional Ave" with Address2 "Apt 2" are the house "34 fictional ave|19713", unit "2". Two
-- addresses are one house when the house is the same and so is the unit, or one of the two has no
-- unit; null when one of them has no house to match on (booking_street_key). The same in
-- lib/appointments/matchKeys.ts (houseKey, unitKey, sameHouse).
create or replace function booking_house_key(p_street text, p_zip text) returns text
language sql immutable set search_path = public as $$
  select booking_street_key(regexp_replace(lower(coalesce(p_street, '')),
                                           '(,|#|\m(apt|apartment|unit|suite|ste)(\M|(?=[0-9]))).*$', ''), p_zip)
$$;

create or replace function booking_unit_key(p_street text, p_street2 text) returns text
language sql immutable set search_path = public as $$
  select nullif(btrim(regexp_replace(regexp_replace(u, '\m(apt|apartment|unit|suite|ste)(\M|(?=[0-9]))|#', ' ', 'g'),
                                     '[^a-z0-9]+', ' ', 'g')), '')
    from (select coalesce(substring(lower(coalesce(p_street, '')) from '(?:,|#|\m(?:apt|apartment|unit|suite|ste)(?:\M|(?=[0-9]))).*$'), '')
                 || ' ' || lower(coalesce(p_street2, '')) as u) x
$$;

create or replace function booking_same_house(p_street text, p_street2 text, p_zip text,
                                              q_street text, q_street2 text, q_zip text) returns boolean
language sql immutable set search_path = public as $$
  select case when h1 is null or h2 is null then null
              else h1 = h2 and (u1 is null or u2 is null or u1 = u2) end
    from (select booking_house_key(p_street, p_zip) as h1, booking_unit_key(p_street, p_street2) as u1,
                 booking_house_key(q_street, q_zip) as h2, booking_unit_key(q_street, q_street2) as u2) x
$$;

revoke all on function booking_phone_key(text) from public, anon;
revoke all on function booking_email_key(text) from public, anon;
revoke all on function booking_street_key(text, text) from public, anon;
revoke all on function booking_house_key(text, text) from public, anon;
revoke all on function booking_unit_key(text, text) from public, anon;
revoke all on function booking_same_house(text, text, text, text, text, text) from public, anon;
grant execute on function booking_phone_key(text) to authenticated, service_role;
grant execute on function booking_email_key(text) to authenticated, service_role;
grant execute on function booking_street_key(text, text) to authenticated, service_role;
grant execute on function booking_house_key(text, text) to authenticated, service_role;
grant execute on function booking_unit_key(text, text) to authenticated, service_role;
grant execute on function booking_same_house(text, text, text, text, text, text) to authenticated, service_role;

-- Is a booking at the house an estimate is for? A quote and a booking join on their house only:
--   * a visit of the same ServiceMinder contact linked to the estimate is at the booking's house
--     (booking_same_house): both as ServiceMinder writes them, so a street the estimator corrected
--     on the estimate still joins; else
--   * the booking's street, Address2 and ZIP and the estimate's street and ZIP are the same house
--     (booking_same_house: "34 Fictional Ave" with Address2 "Apt 2" is "34 Fictional Ave, Apt 2");
--     else, when one of the two has no house to match on,
--   * the ServiceMinder contact of a visit linked to the estimate.
-- A phone or an email alone never joins them: a landlord with two rentals, or a family sharing one
-- phone or email, books other houses (the office links those by hand on the job page, which lists
-- them first).
create or replace function booking_contact_key(a appointments) returns text
language sql immutable set search_path = public as $$
  select split_part(a.source, '.', 1) || ':' || nullif(btrim(a.external_contact_id), '')
$$;

create or replace function booking_matches_estimate(a appointments, p_estimate uuid) returns boolean
language sql stable set search_path = public as $$
  select case
           when exists (select 1 from appointments v
                         where v.estimate_id = p_estimate
                           and booking_contact_key(v) = booking_contact_key(a)
                           and booking_same_house(v.street, v.street2, v.zip, a.street, a.street2, a.zip)) then true
           when x.same is not null then x.same
           else coalesce(booking_contact_key(a) in (select booking_contact_key(v) from appointments v
                                                     where v.estimate_id = p_estimate
                                                       and nullif(btrim(v.external_contact_id), '') is not null), false)
         end
    from (select (select booking_same_house(a.street, a.street2, a.zip, p.street, null, p.zip)
                    from estimates e join properties p on p.id = e.property_id
                   where e.id = p_estimate) as same) x
$$;

-- Is any booking of this job at the estimate's house?
create or replace function booked_job_matches_estimate(p_job uuid, p_estimate uuid) returns boolean
language sql stable set search_path = public as $$
  select exists (select 1 from job_bookings b join appointments a on a.id = b.appointment_id
                  where b.job_id = p_job and booking_matches_estimate(a, p_estimate))
$$;

revoke all on function booking_contact_key(appointments) from public, anon, authenticated;
revoke all on function booking_matches_estimate(appointments, uuid) from public, anon, authenticated;
revoke all on function booked_job_matches_estimate(uuid, uuid) from public, anon, authenticated;

-- A booking that is still booked and is an install: the ones a job's schedule follows.
create or replace function booking_is_active(a appointments) returns boolean
language sql immutable set search_path = public as $$ select a.kind = 'install' and a.status = 'scheduled' $$;
-- (The crew views call it, so signed-in users may.)
revoke all on function booking_is_active(appointments) from public, anon;
grant execute on function booking_is_active(appointments) to authenticated, service_role;

-- The days a booking covers: its New York date, and as many days in a row as its length in whole
-- days ("2 days", 2880 minutes: its date and the next; a few hours, or no length: its date alone).
-- At most 14 (the import takes no longer booking). The crew views call it too.
create or replace function booking_day_list(a appointments) returns date[]
language sql immutable set search_path = public as $$
  select array(select (a.starts_at at time zone business_time_zone())::date + i
                 from generate_series(0, greatest(1, least(14, ceil(coalesce(a.duration_minutes, 0) / 1440.0)::int)) - 1) i
                order by i)
$$;
revoke all on function booking_day_list(appointments) from public, anon;
grant execute on function booking_day_list(appointments) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- A job's schedule follows its bookings (see the header). Changes only what differs; each change is
-- in the audit log. The jobs_booked_schedule trigger below lets these updates through.
-- -----------------------------------------------------------------------------
create or replace function refresh_booked_job(p_job uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  j jobs;
  v_any boolean; v_start date; v_days int; v_crew uuid;
  v_status job_status; v_sched date; v_sdays numeric; v_jcrew uuid; v_flag text; v_by_booking boolean;
begin
  select * into j from jobs where id = p_job for update;
  if not found then return; end if;
  select exists (select 1 from job_bookings b where b.job_id = p_job) into v_any;
  -- (A job with no quote always has a booking: with none, it is being merged away.)
  if not v_any and j.quote_id is null then return; end if;

  select min(x.d), count(distinct x.d) into v_start, v_days
    from (select d
            from job_bookings b join appointments a on a.id = b.appointment_id, unnest(booking_day_list(a)) d
           where b.job_id = p_job and booking_is_active(a)) x;
  select a.crew_id into v_crew
    from job_bookings b join appointments a on a.id = b.appointment_id
   where b.job_id = p_job and booking_is_active(a) and a.crew_id is not null
   order by a.starts_at, a.source, a.external_id
   limit 1;

  v_status := j.status; v_sched := j.scheduled_start; v_sdays := j.scheduled_days; v_jcrew := j.crew_id;
  v_flag := j.booking_flag; v_by_booking := j.cancelled_by_booking;

  if not v_any then
    -- A signed job whose last booking the office took off (unlinked, or linked to another job): its
    -- date, days and crew were the booking's. Not started, it is a signed job waiting for its date
    -- again, as signing made it: no date, the signed quote's crew days, the estimate's crew (the
    -- crews no longer see it; the office schedules it). Started, it keeps its dates. No flag.
    v_flag := null;
    if j.status = 'scheduled' then
      select coalesce((select (o->>'crewDays')::numeric from jsonb_array_elements(coalesce(q.snapshot->'options', '[]')) o
                        where o->>'tier' = q.signed_tier::text limit 1),
                      (select o.crew_days from estimate_options o where o.estimate_id = q.estimate_id and o.tier = q.signed_tier)),
             e.crew_id
        into v_sdays, v_jcrew
        from quotes q join estimates e on e.id = q.estimate_id
       where q.id = j.quote_id;
      v_sched := null;
    end if;
  elsif v_start is not null then
    if j.status = 'cancelled' and j.cancelled_by_booking then
      v_status := 'scheduled'; v_by_booking := false;
    end if;
    if v_status = 'scheduled' then
      v_sched := v_start; v_sdays := v_days; v_jcrew := v_crew; v_flag := null;
    elsif v_status in ('in_progress', 'completed') then
      v_flag := case when (j.scheduled_start, j.scheduled_days, j.crew_id) is not distinct from (v_start, v_days::numeric, v_crew)
                     then null else 'changed_after_start' end;
    end if;
  else
    if j.status = 'scheduled' and j.quote_id is null then
      v_status := 'cancelled'; v_by_booking := true; v_flag := null;
    elsif j.status = 'scheduled' then
      v_sched := null; v_flag := 'booking_removed';
    elsif j.status in ('in_progress', 'completed') then
      v_flag := 'booking_removed';
    end if;
  end if;

  if (v_status, v_sched, v_sdays, v_jcrew, v_flag, v_by_booking)
     is distinct from (j.status, j.scheduled_start, j.scheduled_days, j.crew_id, j.booking_flag, j.cancelled_by_booking) then
    perform set_config('koala.booked_job_sync', 'on', true);
    update jobs set status = v_status, scheduled_start = v_sched, scheduled_days = v_sdays, crew_id = v_jcrew,
                    booking_flag = v_flag, cancelled_by_booking = v_by_booking
     where id = p_job;
    perform set_config('koala.booked_job_sync', '', true);
    perform log_event(case when v_status = 'cancelled' and j.status <> 'cancelled' then 'job.cancelled_by_booking'
                           when v_status = 'scheduled' and j.status = 'cancelled' then 'job.reopened_by_booking'
                           else 'job.booking_schedule' end,
                      'jobs', p_job::text,
                      jsonb_build_object('status', v_status, 'scheduled_start', v_sched, 'scheduled_days', v_sdays,
                                         'crew_id', v_jcrew, 'booking_flag', v_flag));
  end if;
end $$;
revoke all on function refresh_booked_job(uuid) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- Merging one booked job into another: its bookings and the office's notes move, it goes, audited.
-- Mergeable without the office: a job with no quote, not started, nothing recorded on it (actuals,
-- a test), and not put together by the office (no booking it linked or unlinked).
-- -----------------------------------------------------------------------------
create or replace function booked_job_mergeable(p_job uuid) returns boolean
language sql stable set search_path = public as $$
  select exists (select 1 from jobs j
                  where j.id = p_job and j.quote_id is null and j.started_at is null
                    and (j.status = 'scheduled' or (j.status = 'cancelled' and j.cancelled_by_booking)))
     and not exists (select 1 from job_actuals x where x.job_id = p_job)
     and not exists (select 1 from blower_door_tests t where t.job_id = p_job)
     and not exists (select 1 from job_bookings b where b.job_id = p_job and b.linked_by is not null)
$$;
revoke all on function booked_job_mergeable(uuid) from public, anon, authenticated;

create or replace function merge_booked_job(p_from uuid, p_into uuid, p_by uuid, p_rule text default null) returns uuid[]
language plpgsql security definer set search_path = public, pg_temp as $$
declare k jobs; v_moved uuid[];
begin
  select * into k from jobs where id = p_from for update;
  select array_agg(b.appointment_id order by b.appointment_id) into v_moved from job_bookings b where b.job_id = p_from;
  update job_bookings set job_id = p_into, linked_at = now(), linked_by = p_by where job_id = p_from;
  if k.crew_notes is not null then
    update jobs set crew_notes = left(concat_ws(E'\n', crew_notes, k.crew_notes), 2000) where id = p_into;
  end if;
  delete from jobs where id = p_from;
  perform log_event('job.merged_into', 'jobs', p_from::text,
                    jsonb_build_object('job_id', p_into, 'appointments', to_jsonb(v_moved))
                    || case when p_rule is null then '{}'::jsonb else jsonb_build_object('rule', p_rule) end);
  return v_moved;
end $$;
revoke all on function merge_booked_job(uuid, uuid, uuid, text) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- The signed jobs at a booking's house waiting for their booking (rule (ii) in the header): signed
-- in Koala, with no booking still booked (never had one, or ServiceMinder cancelled it and the
-- customer booked again), not cancelled; not yet started, or started (or finished) by the crew on
-- a day the office typed within 7 days of the booking (the booking was downloaded late; later on,
-- the house is booked for new work).
-- -----------------------------------------------------------------------------
create or replace function booked_job_waiting_signed(a appointments) returns uuid[]
language sql stable set search_path = public as $$
  select coalesce(array_agg(j.id order by j.id), '{}')
    from jobs j
   where j.quote_id is not null
     and (j.status = 'scheduled'
          or (j.status in ('in_progress', 'completed')
              and abs((a.starts_at at time zone business_time_zone())::date
                      - coalesce(j.scheduled_start,
                                 (j.started_at at time zone business_time_zone())::date,
                                 (j.completed_at at time zone business_time_zone())::date)) <= 7))
     and not exists (select 1 from job_bookings b join appointments o on o.id = b.appointment_id
                      where b.job_id = j.id and booking_is_active(o))
     and booking_matches_estimate(a, j.estimate_id)
$$;
revoke all on function booked_job_waiting_signed(appointments) from public, anon, authenticated;

-- A job with no quote that its bookings' removal cancelled: nothing of it is still booked.
create or replace function booked_job_closed_by_booking(p_job uuid) returns boolean
language sql stable set search_path = public as $$
  select exists (select 1 from jobs j where j.id = p_job and j.quote_id is null and j.status = 'cancelled' and j.cancelled_by_booking)
$$;
revoke all on function booked_job_closed_by_booking(uuid) from public, anon, authenticated;

-- A booked job's first day (New York date): of its bookings still booked; once the crew started it,
-- of every booking it had (the day its install began). A quote sent after this day is for other
-- work: signing never joins such a job, and its bookings do not take the signed job's.
create or replace function booked_job_first_day(p_job uuid) returns date
language sql stable set search_path = public as $$
  select min((a.starts_at at time zone business_time_zone())::date)
    from jobs j join job_bookings b on b.job_id = j.id join appointments a on a.id = b.appointment_id
   where j.id = p_job and (j.started_at is not null or booking_is_active(a))
$$;
revoke all on function booked_job_first_day(uuid) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- A booking's job (see the header): link a booked install not yet on a job, then bring its job's
-- schedule up to date. Returns the job (null: not an install still booked, nor on a job). Only
-- reads the appointment.
-- -----------------------------------------------------------------------------
create or replace function sync_booked_job(p_appointment uuid) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  a appointments; v_job uuid; v_cands uuid[]; v_day date; v_street text; v_rule text;
  v_other uuid; v_live boolean; v_waiting uuid[]; v_sent date;
begin
  -- One at a time: two imports at once must not both make a job for the same house.
  perform pg_advisory_xact_lock(hashtext('koala.booked_jobs'));
  select * into a from appointments where id = p_appointment;
  if not found then return null; end if;

  select b.job_id into v_job from job_bookings b where b.appointment_id = a.id;
  if v_job is not null then
    -- A booking back in ServiceMinder whose removal had cancelled its job (no quote): when the
    -- customer signed a Koala quote for the house meanwhile, the signed job waiting for its booking
    -- is the house's job. The cancelled job goes into it, with its bookings, instead of reopening
    -- beside it.
    if booking_is_active(a) and booked_job_closed_by_booking(v_job) and booked_job_mergeable(v_job) then
      v_waiting := booked_job_waiting_signed(a);
      if cardinality(v_waiting) = 1 then
        perform merge_booked_job(v_job, v_waiting[1], null, 'signed_job');
        v_job := v_waiting[1];
      end if;
    end if;
  else
    if not booking_is_active(a) then return null; end if;
    v_day := (a.starts_at at time zone business_time_zone())::date;
    v_street := booking_street_key(a.street, a.zip);

    -- (i) The same install: same contact and service, the same street, within 7 days of one of a
    -- job's bookings. Not a job the office cancelled. Several such jobs are one install whose days
    -- arrived out of order: the first (not started, signed, still scheduled, earliest booked) takes
    -- the booking, and the others merge into it when they may (booked_job_mergeable).
    if nullif(btrim(a.external_contact_id), '') is not null then
      select array_agg(c.id order by c.live desc, c.signed desc, c.scheduled desc, c.first_at, c.id) into v_cands
        from (select j.id, j.quote_id is not null as signed, j.status = 'scheduled' as scheduled,
                     (j.status = 'scheduled' or (j.status = 'cancelled' and j.cancelled_by_booking)) as live,
                     (select min(x.starts_at) from job_bookings xb join appointments x on x.id = xb.appointment_id
                       where xb.job_id = j.id) as first_at
                from jobs j
               where (j.status <> 'cancelled' or j.cancelled_by_booking)
                 and exists (select 1 from job_bookings b join appointments o on o.id = b.appointment_id
                              where b.job_id = j.id
                                and o.kind = 'install'
                                and split_part(o.source, '.', 1) = split_part(a.source, '.', 1)
                                and btrim(o.external_contact_id) = btrim(a.external_contact_id)
                                and lower(btrim(o.service)) = lower(btrim(a.service))
                                and (v_street is null or booking_street_key(o.street, o.zip) is null
                                     or booking_street_key(o.street, o.zip) = v_street)
                                and abs((o.starts_at at time zone business_time_zone())::date - v_day) <= 7)) c;
      if cardinality(v_cands) > 0 then
        -- The customer signed a Koala quote for the house, and its job waits for its booking (rule
        -- (ii)): when every one is a job with no quote that its booking's removal cancelled, or one
        -- whose first day is before the quote was sent (other work, as at signing) while this
        -- booking is on or after that day, the booking is the signed job's. The cancelled jobs go
        -- into it; the others are left as they are.
        v_waiting := booked_job_waiting_signed(a);
        if cardinality(v_waiting) = 1 then
          select (q.sent_at at time zone business_time_zone())::date into v_sent
            from jobs j join quotes q on q.id = j.quote_id where j.id = v_waiting[1];
          if not exists (select 1 from unnest(v_cands) c(id)
                          where not booked_job_closed_by_booking(c.id)
                            and not coalesce(v_day >= v_sent
                                             and exists (select 1 from jobs x where x.id = c.id and x.quote_id is null)
                                             and booked_job_first_day(c.id) < v_sent, false)) then
            v_job := v_waiting[1]; v_rule := 'signed_job';
            foreach v_other in array v_cands loop
              if booked_job_closed_by_booking(v_other) and booked_job_mergeable(v_other) then
                perform merge_booked_job(v_other, v_job, null, 'signed_job');
              end if;
            end loop;
          end if;
        end if;
        if v_job is null then
          v_job := v_cands[1]; v_rule := 'same_booking';
          select (j.status = 'scheduled' or (j.status = 'cancelled' and j.cancelled_by_booking)) into v_live from jobs j where j.id = v_job;
          -- Only into a job whose schedule still follows its bookings: a started job keeps its days.
          if v_live then
            foreach v_other in array v_cands[2:] loop
              if booked_job_mergeable(v_other) then perform merge_booked_job(v_other, v_job, null, 'same_booking'); end if;
            end loop;
          end if;
        end if;
      end if;
    end if;

    -- (ii) The one job signed in Koala for this house that is waiting for its booking
    -- (booked_job_waiting_signed).
    if v_job is null then
      v_waiting := booked_job_waiting_signed(a);
      if cardinality(v_waiting) = 1 then v_job := v_waiting[1]; v_rule := 'signed_job'; end if;
    end if;

    if v_job is null then
      insert into jobs (quote_id, estimate_id, crew_id, status, scheduled_start, scheduled_days, revenue)
      values (null, null, a.crew_id, 'scheduled', v_day, 1, null)
      returning id into v_job;
      v_rule := 'new_job';
    end if;
    insert into job_bookings (appointment_id, job_id, linked_by) values (a.id, v_job, null);
    perform log_event(case when v_rule = 'new_job' then 'job.booked' else 'job.booking_joined' end, 'jobs', v_job::text,
                      jsonb_build_object('appointment_id', a.id, 'rule', v_rule));
  end if;

  perform refresh_booked_job(v_job);
  return v_job;
end $$;
comment on function sync_booked_job(uuid) is
  'Puts a booked install on its job (the same booking, else the one job signed in Koala for the house, else a new job) and keeps the job''s date and crew on its bookings. Only reads the appointment.';
revoke all on function sync_booked_job(uuid) from public, anon, authenticated;
grant execute on function sync_booked_job(uuid) to service_role;

create or replace function tg_appointments_booked_job() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform sync_booked_job(new.id);
  return null;
end $$;
drop trigger if exists appointments_booked_job on appointments;
create trigger appointments_booked_job after insert or update of kind, status, starts_at, crew_id on appointments
for each row execute function tg_appointments_booked_job();

-- -----------------------------------------------------------------------------
-- The date and crew of a job with a booking still booked follow ServiceMinder: a signed-in user
-- cannot change them (the booking functions above can; so can the server, with no user).
-- -----------------------------------------------------------------------------
create or replace function tg_jobs_booked_schedule() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null
     and coalesce(current_setting('koala.booked_job_sync', true), '') <> 'on'
     and (new.scheduled_start, new.scheduled_days, new.crew_id) is distinct from (old.scheduled_start, old.scheduled_days, old.crew_id)
     and exists (select 1 from job_bookings b join appointments a on a.id = b.appointment_id
                  where b.job_id = new.id and booking_is_active(a)) then
    raise exception 'this job''s date and crew follow its ServiceMinder booking: change it in ServiceMinder' using errcode = '22023';
  end if;
  return new;
end $$;
drop trigger if exists jobs_booked_schedule on jobs;
create trigger jobs_booked_schedule before update of scheduled_start, scheduled_days, crew_id on jobs
for each row execute function tg_jobs_booked_schedule();

-- -----------------------------------------------------------------------------
-- Signing: join the booked job at the house, else make the job as before (and take its booking).
-- The quote is only read.
-- -----------------------------------------------------------------------------
create or replace function tg_quote_signed_job() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_job uuid; v_cands uuid[]; v_days numeric;
begin
  if new.status = 'signed' and old.status is distinct from 'signed' then
    perform pg_advisory_xact_lock(hashtext('koala.booked_jobs'));
    if not exists (select 1 from jobs where quote_id = new.id) then
      -- The booked jobs at the house with no quote whose first day is the day the quote was sent or
      -- later (booked_job_first_day): one not started with nothing recorded on it, or one the crew
      -- already started (or finished): the quote written at the door, or signed by link once the
      -- job is done. A quote sent after the install began is for other work, also when the install
      -- was never marked done.
      select array_agg(j.id) into v_cands
        from jobs j
       where j.quote_id is null
         and ((j.status = 'scheduled' and j.started_at is null
               and not exists (select 1 from job_actuals x where x.job_id = j.id)
               and not exists (select 1 from blower_door_tests t where t.job_id = j.id))
              or (j.status in ('in_progress', 'completed') and j.started_at is not null))
         and booked_job_first_day(j.id) >= (new.sent_at at time zone business_time_zone())::date
         and booked_job_matches_estimate(j.id, new.estimate_id);
      if cardinality(v_cands) = 1 then
        -- The booked job becomes this quote's job: date, crew and days keep following the booking
        -- (a started job keeps its dates, its status and the work recorded on it).
        v_job := v_cands[1];
        update jobs set quote_id = new.id, estimate_id = new.estimate_id, revenue = new.signed_price where id = v_job;
        perform log_event('job.quote_joined', 'jobs', v_job::text, jsonb_build_object('quote_id', new.id, 'estimate_id', new.estimate_id));
      else
        -- Crew days come from the signed quote's frozen options: the estimate may have been revised
        -- after the quote was sent. (The live option is only a fallback for snapshots without it.)
        v_days := coalesce((select (o->>'crewDays')::numeric from jsonb_array_elements(coalesce(new.snapshot->'options', '[]')) o
                             where o->>'tier' = new.signed_tier::text limit 1),
                           (select o.crew_days from estimate_options o where o.estimate_id = new.estimate_id and o.tier = new.signed_tier));
        insert into jobs (quote_id, estimate_id, crew_id, status, revenue, scheduled_days)
        select new.id, new.estimate_id, e.crew_id, 'scheduled', new.signed_price, v_days
          from estimates e where e.id = new.estimate_id
        on conflict (quote_id) do nothing
        returning id into v_job;
        -- Its booking, when exactly one install still booked and on no job is at the house.
        if v_job is not null then
          select array_agg(a.id) into v_cands
            from appointments a
           where booking_is_active(a)
             and not exists (select 1 from job_bookings b where b.appointment_id = a.id)
             and booking_matches_estimate(a, new.estimate_id);
          if cardinality(v_cands) = 1 then
            insert into job_bookings (appointment_id, job_id, linked_by) values (v_cands[1], v_job, null);
            perform log_event('job.booking_joined', 'jobs', v_job::text, jsonb_build_object('appointment_id', v_cands[1], 'rule', 'signed_job'));
            perform refresh_booked_job(v_job);
          end if;
        end if;
      end if;
    end if;
    update estimates set decided_at = coalesce(decided_at, now()) where id = new.estimate_id;
  end if;
  return new;
end $$;

-- -----------------------------------------------------------------------------
-- The office's corrections (owner and office): put a booking on another job, or on a job of its own.
-- Moving the booking of a job with no quote moves the whole job: its other bookings come along and
-- the emptied job goes, which it may only when nothing was recorded on it (actuals, tests, a start).
-- When something was, and this job is a signed one with nothing of its own (signed after the crew
-- started), the quote goes on that job instead and this one goes. Moving a signed job's booking
-- moves that booking alone. Every change is in the audit log.
-- -----------------------------------------------------------------------------
create or replace function link_job_booking(p_job uuid, p_appointment uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare j jobs; k jobs; a appointments; v_from uuid; v_moved uuid[];
begin
  if not has_role('owner', 'office') then
    raise exception 'only the office or the owner can link bookings' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtext('koala.booked_jobs'));
  select * into j from jobs where id = p_job for update;
  if not found then raise exception 'job not found' using errcode = 'P0002'; end if;
  select * into a from appointments where id = p_appointment;
  if not found then raise exception 'booking not found' using errcode = 'P0002'; end if;
  if a.kind <> 'install' then raise exception 'only an install booking can be a job''s booking' using errcode = '22023'; end if;
  if j.status = 'cancelled' then raise exception 'this job is cancelled' using errcode = '22023'; end if;

  select b.job_id into v_from from job_bookings b where b.appointment_id = a.id;
  if v_from = p_job then
    return jsonb_build_object('job_id', p_job, 'moved', '[]'::jsonb);
  end if;

  if v_from is null then
    insert into job_bookings (appointment_id, job_id, linked_by) values (a.id, p_job, auth.uid());
    v_moved := array[a.id];
  else
    select * into k from jobs where id = v_from for update;
    if k.quote_id is null then
      if k.started_at is not null or k.status in ('in_progress', 'completed')
         or exists (select 1 from job_actuals x where x.job_id = k.id)
         or exists (select 1 from blower_door_tests t where t.job_id = k.id) then
        -- The crew already works the booked job, and this is a signed job with nothing of its own
        -- (no booking, not started, nothing recorded; signed after the crew started): the signed
        -- quote goes on the booked job (its estimate, revenue and the office's notes), and the
        -- signed job goes. The answer's job_id is the job the quote and the booking are on now.
        if j.quote_id is not null and j.status = 'scheduled' and j.started_at is null
           and not exists (select 1 from job_bookings b where b.job_id = j.id)
           and not exists (select 1 from job_actuals x where x.job_id = j.id)
           and not exists (select 1 from blower_door_tests t where t.job_id = j.id) then
          delete from jobs where id = j.id;
          update jobs set quote_id = j.quote_id, estimate_id = j.estimate_id, revenue = j.revenue,
                          crew_notes = case when j.crew_notes is null then crew_notes
                                            else left(concat_ws(E'\n', crew_notes, j.crew_notes), 2000) end
           where id = k.id;
          perform log_event('job.quote_joined', 'jobs', k.id::text,
                            jsonb_build_object('quote_id', j.quote_id, 'estimate_id', j.estimate_id, 'from_job', j.id, 'appointment_id', a.id));
          perform log_event('job.merged_into', 'jobs', j.id::text, jsonb_build_object('job_id', k.id, 'quote_id', j.quote_id));
          return jsonb_build_object('job_id', k.id, 'moved', '[]'::jsonb, 'from_job', j.id);
        end if;
        raise exception 'the booking''s job has work recorded on it' using errcode = '22023';
      end if;
      v_moved := merge_booked_job(k.id, p_job, auth.uid());
    else
      update job_bookings set job_id = p_job, linked_at = now(), linked_by = auth.uid() where appointment_id = a.id;
      v_moved := array[a.id];
      perform refresh_booked_job(k.id);
    end if;
  end if;
  perform log_event('job.link_booking', 'jobs', p_job::text,
                    jsonb_build_object('appointment_id', a.id, 'from_job', v_from, 'appointments', to_jsonb(v_moved)));
  perform refresh_booked_job(p_job);
  return jsonb_build_object('job_id', p_job, 'moved', to_jsonb(v_moved), 'from_job', v_from);
end $$;
comment on function link_job_booking(uuid, uuid) is
  'Office and owner: puts an install booking on this job (a job with no quote comes along whole and goes; a signed job''s booking moves alone; a started job with no quote takes this empty signed job''s quote, and this job goes). Answers the job it is on. Audited.';
revoke all on function link_job_booking(uuid, uuid) from public, anon;
grant execute on function link_job_booking(uuid, uuid) to authenticated;

create or replace function unlink_job_booking(p_appointment uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare j jobs; a appointments; v_job uuid; v_new uuid;
begin
  if not has_role('owner', 'office') then
    raise exception 'only the office or the owner can unlink bookings' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtext('koala.booked_jobs'));
  select * into a from appointments where id = p_appointment;
  if not found then raise exception 'booking not found' using errcode = 'P0002'; end if;
  select b.job_id into v_job from job_bookings b where b.appointment_id = a.id;
  if v_job is null then return jsonb_build_object('job_id', null); end if;
  select * into j from jobs where id = v_job for update;
  if j.quote_id is null and not exists (select 1 from job_bookings b where b.job_id = v_job and b.appointment_id <> a.id) then
    raise exception 'this is the job''s only booking' using errcode = '22023';
  end if;
  -- The booking becomes a job of its own (every booked install is a job).
  insert into jobs (quote_id, estimate_id, crew_id, status, scheduled_start, scheduled_days, revenue)
  values (null, null, a.crew_id, 'scheduled', (a.starts_at at time zone business_time_zone())::date, 1, null)
  returning id into v_new;
  update job_bookings set job_id = v_new, linked_at = now(), linked_by = auth.uid() where appointment_id = a.id;
  perform log_event('job.unlink_booking', 'jobs', v_job::text, jsonb_build_object('appointment_id', a.id, 'to_job', v_new));
  perform refresh_booked_job(v_job);
  perform refresh_booked_job(v_new);
  return jsonb_build_object('job_id', v_new, 'from_job', v_job);
end $$;
comment on function unlink_job_booking(uuid) is
  'Office and owner: takes a booking off its job and makes it a job of its own (not the only booking of a job with no quote). Audited.';
revoke all on function unlink_job_booking(uuid) from public, anon;
grant execute on function unlink_job_booking(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- Crews: a job is a crew's when it is assigned to the crew, or one of its bookings still booked is
-- (a second crew on the same install). has_role() also checks profiles.active.
-- -----------------------------------------------------------------------------
create or replace function is_crew_job(p_job_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select has_role('crew') and exists (
    select 1 from crew_members cm
     where cm.profile_id = auth.uid()
       and (cm.crew_id = (select j.crew_id from jobs j where j.id = p_job_id)
            or cm.crew_id in (select a.crew_id from job_bookings b join appointments a on a.id = b.appointment_id
                               where b.job_id = p_job_id and booking_is_active(a))))
$$;
revoke all on function is_crew_job(uuid) from public, anon;
grant execute on function is_crew_job(uuid) to authenticated;

-- As before, with the crew check through is_crew_job (a second crew too). A job set back to
-- scheduled takes its booking's date and crew again.
create or replace function crew_set_job_status(p_job_id uuid, p_status job_status)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v jobs;
begin
  select * into v from jobs where id = p_job_id for update;
  if not found then raise exception 'job not found' using errcode = 'P0002'; end if;
  if not (has_role('owner', 'office') or is_crew_job(p_job_id)) then
    raise exception 'not your job' using errcode = '42501';
  end if;
  if not ((v.status = 'scheduled' and p_status = 'in_progress')
       or (v.status = 'in_progress' and p_status in ('completed', 'scheduled'))
       or (v.status = 'completed' and p_status = 'in_progress' and has_role('owner', 'office'))
       or (p_status = 'cancelled' and has_role('owner', 'office'))) then
    raise exception 'cannot move a job from % to %', v.status, p_status using errcode = '22023';
  end if;
  update jobs set
    status       = p_status,
    started_at   = case when p_status = 'in_progress' then coalesce(started_at, now()) else started_at end,
    completed_at = case when p_status = 'completed' then now() else null end
  where id = p_job_id
  returning * into v;
  perform log_event('job.status', 'jobs', p_job_id::text, jsonb_build_object('status', p_status));
  if p_status = 'scheduled' and exists (select 1 from job_bookings b where b.job_id = p_job_id) then
    perform refresh_booked_job(p_job_id);
    select * into v from jobs where id = p_job_id;
  end if;
  return jsonb_build_object('id', v.id, 'status', v.status, 'started_at', v.started_at, 'completed_at', v.completed_at);
end $$;
revoke all on function crew_set_job_status(uuid, job_status) from public, anon;
grant execute on function crew_set_job_status(uuid, job_status) to authenticated;

-- -----------------------------------------------------------------------------
-- crew_job_view: the crew load list migration's definition, word for word, with two changes in who
-- reads a row: a crew reads the jobs of its bookings too (a second crew, as is_crew_job), and only
-- once the job has a date or has started (owner decision 6). Same columns, same order. (The check is
-- written out, not a call to is_crew_job: the public, which may select from this view and reads no
-- row, cannot run that function.)
-- -----------------------------------------------------------------------------
create or replace view crew_job_view with (security_barrier = true) as
with signed as (
  select j.id, j.status, j.scheduled_start, j.scheduled_days, j.crew_id, j.started_at, j.completed_at, j.estimate_id,
         j.crew_notes,
         q.signed_tier, q.snapshot,
         (select o from jsonb_array_elements(coalesce(q.snapshot->'options', '[]')) o
           where o->>'tier' = q.signed_tier::text limit 1) as opt
    from jobs j
    join quotes q on q.id = j.quote_id
   where has_role('owner', 'office')
      or (has_role('crew')
          and (j.scheduled_start is not null or j.status <> 'scheduled')
          and exists (select 1 from crew_members cm
                       where cm.profile_id = auth.uid()
                         and (cm.crew_id = j.crew_id
                              or exists (select 1 from job_bookings b join appointments a on a.id = b.appointment_id
                                          where b.job_id = j.id and a.crew_id = cm.crew_id
                                            and a.kind = 'install' and a.status = 'scheduled'))))
), signed_areas as (
  select s.id as job_id, (sa.v->>'id')::uuid as area_id, sa.v->>'name' as area_name,
         (sa.v->>'jobType')::job_type_code as job_type, (sa.v->>'sqft')::numeric as sqft,
         (sa.v->>'accessLevel')::access_code as access_level, sa.i::int as ord
    from signed s, jsonb_array_elements(s.snapshot->'input'->'areas') with ordinality sa(v, i)
   where jsonb_typeof(s.snapshot->'input'->'areas') = 'array'
  union all
  select s.id, a.id, a.name, a.job_type, a.sqft, a.access_level, a.sort_order
    from signed s join estimate_areas a on a.estimate_id = s.estimate_id
   where jsonb_typeof(s.snapshot->'input'->'areas') is distinct from 'array'
)
select s.id as job_id, s.status, s.scheduled_start, s.scheduled_days, s.crew_id, s.started_at, s.completed_at,
       p.street, p.city, p.zip, p.lat, p.lng,
       c.first_name, c.last_name, c.phone,
       sa.area_id, sa.area_name, sa.job_type, sa.sqft, a.current_r, a.target_r,
       sa.access_level, a.removal_needed, a.prep_notes, a.hazards, a.hazard_disposition, sa.ord as area_sort,
       s.signed_tier,
       (select jsonb_agg(jsonb_build_object('product', l.v->>'product', 'kind', l.v->>'kind', 'description', crew_text_without_prices(l.v->>'description'),
                                            'qty', (l.v->>'qty')::numeric, 'unit', l.v->>'unit',
                                            'hours', (l.v->>'hours')::numeric) order by l.i)
          from jsonb_array_elements(coalesce(s.opt->'lines', '[]')) with ordinality l(v, i)
         where l.v->>'areaId' = sa.area_id::text and l.v->>'kind' in ('material', 'labor', 'removal')) as scope,
       crew_notes_without_prices(case when jsonb_typeof(e.client_doc->'crewNotes') = 'string' then e.client_doc->>'crewNotes' end) as estimate_crew_notes,
       crew_notes_without_prices(s.crew_notes) as job_crew_notes
from signed s
join estimates e            on e.id = s.estimate_id
join properties p           on p.id = e.property_id
join customers c            on c.id = e.customer_id
join signed_areas sa        on sa.job_id = s.id
left join estimate_areas a  on a.id = sa.area_id;

-- -----------------------------------------------------------------------------
-- crew_booked_job_view: every job with a booking, one row per job, as a crew reads it: the job's
-- status and schedule, and the booking it shows (the earliest still booked, else the latest) with
-- every text through the booking strippers (as crew_appointment_view). booking_days: every day its
-- bookings still booked cover (booking_day_list); appointment_ids: every booking of the job (the crew app hides them as bookings). No price
-- and no revenue anywhere. Owner and office read every job; a crew its own (is_crew_job) once it
-- has a date or has started.
-- -----------------------------------------------------------------------------
create or replace view crew_booked_job_view with (security_barrier = true) as
with jb as (
  select j.id, j.status, j.scheduled_start, j.scheduled_days, j.crew_id, j.started_at, j.completed_at,
         j.quote_id is not null as signed, j.booking_flag, j.crew_notes,
         (select b.appointment_id
            from job_bookings b join appointments a on a.id = b.appointment_id
           where b.job_id = j.id
           order by booking_is_active(a) desc,
                    case when booking_is_active(a) then a.starts_at end asc,
                    a.starts_at desc, a.source, a.external_id
           limit 1) as appointment_id,
         array(select distinct d
                 from job_bookings b join appointments a on a.id = b.appointment_id, unnest(booking_day_list(a)) d
                where b.job_id = j.id and booking_is_active(a)
                order by 1) as booking_days,
         array(select b.appointment_id from job_bookings b where b.job_id = j.id order by b.appointment_id) as appointment_ids
    from jobs j
   where exists (select 1 from job_bookings b where b.job_id = j.id)
     and (has_role('owner', 'office')
          or (is_crew_job(j.id) and (j.scheduled_start is not null or j.status <> 'scheduled')))
)
select jb.id as job_id, jb.status, jb.scheduled_start, jb.scheduled_days, jb.crew_id, jb.started_at, jb.completed_at,
       jb.signed, jb.booking_flag, jb.booking_days, jb.appointment_ids, jb.appointment_id,
       a.starts_at, a.duration_minutes,
       nullif(appointment_crew_text(a.duration_text), '') as duration_text,
       nullif(appointment_crew_text(a.timeframe), '') as timeframe,
       appointment_crew_text(a.service) as service,
       appointment_crew_text(a.customer_name) as customer_name, appointment_crew_text(a.phone) as phone,
       appointment_crew_text(a.street) as street, appointment_crew_text(a.street2) as street2,
       appointment_crew_text(a.city) as city, appointment_crew_text(a.state) as state, appointment_crew_text(a.zip) as zip,
       array(select p.part
               from (select appointment_crew_text(u.part) as part, u.i
                       from unnest(a.crew_parts) with ordinality u(part, i)) p
              where p.part <> ''
              order by p.i) as crew_parts,
       appointment_crew_notes(a.notes) as notes,
       appointment_crew_notes(a.flash_message) as flash_message,
       coalesce((select jsonb_object_agg(f.label, f.answer)
                   from (select appointment_crew_text(c.key) as label, appointment_crew_notes(c.value) as answer
                           from jsonb_each_text(a.custom_fields) c
                          where c.key !~* '(price|cost|revenue|margin|financ)') f
                  where f.answer is not null and f.label <> ''), '{}'::jsonb) as custom_fields,
       crew_notes_without_prices(jb.crew_notes) as job_crew_notes
  from jb
  join appointments a on a.id = jb.appointment_id;
comment on view crew_booked_job_view is
  'Every job with a ServiceMinder booking, one row per job, as a crew reads it (owner and office: every job): the job''s status and schedule and its booking''s words without prices. Read only.';
revoke all on table crew_booked_job_view from anon, authenticated;
grant select on table crew_booked_job_view to authenticated;

-- -----------------------------------------------------------------------------
-- crew_appointment_view: the appointments migration's definition, word for word, with job_id
-- appended (the job the booking is on, null when none). The crew app shows a booking that is a job
-- as the job only; the code already running reads the same columns as before.
-- -----------------------------------------------------------------------------
create or replace view crew_appointment_view with (security_barrier = true) as
select a.id as appointment_id, a.starts_at, a.duration_minutes,
       nullif(appointment_crew_text(a.duration_text), '') as duration_text,
       nullif(appointment_crew_text(a.timeframe), '') as timeframe,
       appointment_crew_text(a.service) as service,
       appointment_crew_text(a.customer_name) as customer_name, appointment_crew_text(a.phone) as phone,
       appointment_crew_text(a.street) as street, appointment_crew_text(a.street2) as street2,
       appointment_crew_text(a.city) as city, appointment_crew_text(a.state) as state, appointment_crew_text(a.zip) as zip,
       array(select p.part
               from (select appointment_crew_text(u.part) as part, u.i
                       from unnest(a.crew_parts) with ordinality u(part, i)) p
              where p.part <> ''
              order by p.i) as crew_parts,
       appointment_crew_notes(a.notes) as notes,
       appointment_crew_notes(a.flash_message) as flash_message,
       coalesce((select jsonb_object_agg(f.label, f.answer)
                   from (select appointment_crew_text(c.key) as label, appointment_crew_notes(c.value) as answer
                           from jsonb_each_text(a.custom_fields) c
                          where c.key !~* '(price|cost|revenue|margin|financ)') f
                  where f.answer is not null and f.label <> ''), '{}'::jsonb) as custom_fields,
       a.crew_id, a.updated_at,
       (select b.job_id from job_bookings b where b.appointment_id = a.id) as job_id
  from appointments a
 where a.kind = 'install' and a.status = 'scheduled'
   and (has_role('owner', 'office')
        or (has_role('crew') and exists (select 1 from crew_members cm where cm.crew_id = a.crew_id and cm.profile_id = auth.uid())));

-- -----------------------------------------------------------------------------
-- Blower door: a test-out on a booked job with no estimate belongs to the job alone.
-- -----------------------------------------------------------------------------
alter table blower_door_tests alter column estimate_id drop not null;
alter table blower_door_tests drop constraint if exists blower_door_tests_job_or_estimate;
alter table blower_door_tests add constraint blower_door_tests_job_or_estimate check (estimate_id is not null or job_id is not null);

-- The blower door migration's definition, with a booked job's label (its booking, without prices
-- for a crew) and readings (on the job) when the job has no estimate.
create or replace function blower_door_context(p_job_id uuid, p_estimate_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_job uuid; v_est uuid; v_label text; v_tests jsonb; v_prices boolean;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if (p_job_id is null) = (p_estimate_id is null) then
    raise exception 'give a job or an estimate' using errcode = '22023';
  end if;

  if p_job_id is not null then
    select j.id, j.estimate_id into v_job, v_est from jobs j where j.id = p_job_id;
    if not found or not can_see_blower_door(v_job, v_est) then return null; end if;
  else
    select e.id into v_est from estimates e where e.id = p_estimate_id;
    if not found or not can_see_blower_door(null, v_est) then return null; end if;
  end if;

  v_prices := not has_role('crew');

  if v_est is not null then
    select nullif(trim(concat_ws(', ', nullif(trim(concat_ws(' ', c.first_name, c.last_name)), ''), nullif(p.street, ''), nullif(p.city, ''))), '')
      into v_label
      from estimates e join customers c on c.id = e.customer_id join properties p on p.id = e.property_id
     where e.id = v_est;
  else
    select nullif(trim(concat_ws(', ', nullif(btrim(appointment_crew_text(a.customer_name)), ''),
                                       nullif(btrim(appointment_crew_text(a.street)), ''),
                                       nullif(btrim(appointment_crew_text(a.city)), ''))), '')
      into v_label
      from job_bookings b join appointments a on a.id = b.appointment_id
     where b.job_id = v_job
     order by booking_is_active(a) desc, a.starts_at
     limit 1;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', t.id, 'job_id', t.job_id, 'estimate_id', t.estimate_id, 'kind', t.kind,
           'cfm', t.cfm, 'pa', t.pa, 'exponent', t.exponent, 'cfm50', t.cfm50,
           'program_key', t.program_key, 'program', t.program,
           'air_sealing_cost', case when v_prices then t.air_sealing_cost end,
           'bas_audit', t.bas_audit, 'volume', t.volume, 'occupants', t.occupants, 'stories', t.stories,
           'n_factor', t.n_factor, 'recorded_by', t.recorded_by, 'recorded_by_name', pr.full_name,
           'recorded_at', t.recorded_at) order by t.recorded_at desc, t.created_at desc), '[]')
    into v_tests
    from blower_door_tests t left join profiles pr on pr.id = t.recorded_by
   where ((v_est is not null and t.estimate_id = v_est and (v_job is null or t.job_id = v_job or t.job_id is null))
          or (v_job is not null and t.job_id = v_job))
     and can_see_blower_door(t.job_id, t.estimate_id);

  return jsonb_build_object('job_id', v_job, 'estimate_id', v_est, 'label', v_label, 'tests', v_tests);
end $$;
revoke all on function blower_door_context(uuid, uuid) from public, anon;
grant execute on function blower_door_context(uuid, uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- Every install already imported: one job per booked house (the rules above, oldest first). Reads
-- the appointments; running it again changes nothing.
-- -----------------------------------------------------------------------------
do $$
declare r record;
begin
  for r in select id from appointments where kind = 'install' order by starts_at, source, external_id loop
    perform sync_booked_job(r.id);
  end loop;
end $$;

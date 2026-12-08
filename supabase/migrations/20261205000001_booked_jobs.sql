-- =============================================================================
-- Booked installs are jobs (when the franchise schedules in ServiceMinder).
--
-- app_settings 'schedule.source' says where installs are scheduled. This migration sets it to
-- "serviceminder" when a ServiceMinder download (or email) is already in Koala; otherwise it is left
-- unset, and Koala works as before.
--
-- Scheduled in ServiceMinder ('schedule.source' = "serviceminder"):
--   * A job comes only from ServiceMinder: each install booking is on one job. Bookings of the same
--     ServiceMinder contact and service, at the same house, within 7 days of one another are one
--     job (a multi-day install, a weekend or a holiday between its days, a second crew, the same
--     booking read twice), and so are one crew's bookings of other services there on days that
--     touch (Air Sealing at 7 AM and Residential Retrofit at 11 AM, or the next day). A job's
--     bookings still booked are all at one place (booking_same_place: one customer, house and unit;
--     a booking with no unit joins one unit's job, never two units'), and a booking ServiceMinder
--     moves to another house, unit or customer leaves its job for the job of its own install, or a
--     job of its own (split_booking_elsewhere; the day a started job began on stays, flagged). The
--     bookings of an import are put on jobs at commit, oldest first, then merged as below, so a
--     file gives the same jobs whatever order its rows are in, and the migration's backfill gives
--     the jobs a first import gives. A completed job or one the office cancelled never takes a new
--     booking, and a job under way (started, or its booked days over when the booking came in)
--     takes only a day that carries the install on (booked_job_takes: within 2 working days of its
--     last day, so a Monday carries a Friday on): a return visit is a job of its own. Completing or
--     cancelling a job lets a booking after the work go to a job of its own (split_booked_job), and
--     so does ServiceMinder moving a completed job's booking past its work, or changing it after
--     Complete (to the next day, longer, another crew) so that its days run past the day of the
--     work (booking_after_work, job_bookings.changed_at; one the job keeps, its only booking,
--     reaches the crew's phone as a booked install, and the job is flagged for the office). On
--     Complete, a booking of another crew on a later day (a second crew's day still to come) goes
--     to a job of its own too, which that crew starts. Two jobs of one install that come within 7
--     days of one another (a moved day, a job reopened beside one booked meanwhile) become one
--     while neither is started, as a first import makes them, and a started job takes a later job
--     of its install once a day booked between carries it on, or a job not started that falls on
--     its days, whichever begins first (merge_booked_job). The job that stays remembers the
--     other's id (merged_job_ids): a crew phone that still holds it sends its actuals and blower
--     door tests there (booked_job_forward).
--   * The job's date, days and crew follow its bookings still booked (read-only in Koala): the
--     first New York day, every day they cover (a booking lasting "2 days" covers two), the crew of
--     the earliest one that names a crew. A started job keeps its first day and crew for the
--     office, and is flagged ('changed_after_start') when ServiceMinder moves that day or changes
--     the crew; a day added or taken off after the first is no move (a job under way follows its
--     days). The crews' phones follow the bookings still booked, started or not
--     (crew_booked_job_view): the house is on the days booked, on the phone of the crew booked for
--     them; the office's Set back to Scheduled follows them in Koala too. With no booking left: a
--     job no crew started, with no actuals, is cancelled (cancelled_by_booking; it reopens if the
--     booking comes back, or when a booking of the same install is made again within 7 days; Undo
--     start with nothing recorded leaves a job not started); a
--     started job is flagged ('booking_removed') and never cancelled for it, set back to scheduled
--     too (a crew cannot set it back). A job the office cancelled reopens when ServiceMinder
--     changes its booking (date, crew, length, booked again): ServiceMinder still has it.
--   * Signing a quote in Koala makes no job. The signed estimate waits on Jobs ("Signed, waiting
--     for a booking") until it is on a booked job, and no crew sees it. It goes on a booked job by
--     itself only through an exact chain: the estimate is linked to a ServiceMinder estimate visit
--     (appointments.estimate_id), the install booking is of the same ServiceMinder contact at the
--     same house as that visit (both as ServiceMinder writes them), its job has no quote, is
--     scheduled or in progress and starts on the visit's day or later (and no install of that
--     customer at that house completed with no quote since the visit came before it: a return visit
--     never takes the install's quote), and that is the only such job for the quote and the only
--     such quote for the job, and the job was booked for it: a booking of a service quotes go on
--     (booking_takes_quote: the owner's list, app_settings 'schedule.quote_services', else an
--     install, a retrofit or insulation by name; a Return Trip or an Air Sealing day alone takes no
--     quote by itself, and still counts as one of the customer's installs); not an install already
--     in Koala when the estimate was started (another project, unless the quote was signed in Koala
--     before installs followed ServiceMinder); for a quote its closed job let go, only that install
--     booked again (imported since the closed job's last booking left ServiceMinder, of the same
--     service); never a quote the office linked (jobs.quote_linked_by), which waits for the office
--     again. Every such job counts, so two leave the quote to the office. Checked when the quote is
--     signed, when the visit is linked, and when a booked job is made, moved or reopened; the
--     estimate's own house must be the install's too (booking_house_close: the same house number
--     and ZIP on the same street, spelled another way at most). A quote on a job closed for good
--     (cancelled by its booking's removal, or by the office once ServiceMinder no longer has the
--     booking either) waits again (job_lets_quote_wait), unless the crew entered actuals on its
--     areas. Otherwise the office links it (link_job_quote; Jobs suggests the possible matches by
--     phone, email and house) and can unlink it (unlink_job_quote; Koala never puts that quote back
--     on that job by itself). A second signed quote for the same house, booked the same week, goes
--     on a booking the office makes a job of its own (split_job_booking; never merged back).
--     Linking only sets the job's quote, estimate and price; unlinking only clears them. No booked
--     job is ever merged, deleted or cancelled by linking, so a crew phone's job never disappears.
--     A job signed in Koala before installs followed ServiceMinder (no booking, never started, no
--     actuals) still lets its quote wait: putting it on the booked job takes that job's place
--     (job_signed_before_bookings).
--
-- Not scheduled in ServiceMinder (the setting unset, or "koala"): signing makes the job as before
-- (no date; the office dates it). A job signed in Koala reaches the crews only once it has a date
-- or has started (owner decision 6), in both modes.
--
--   * jobs: quote_id and estimate_id may be null (a booked job with no quote linked yet), both or
--     neither; booking_flag, cancelled_by_booking and quote_linked_by as above.
--   * job_bookings: which bookings make up which job (the appointment is the key: one job per
--     booking), and when ServiceMinder last changed each one's date, crew or length (changed_at).
--     Written only by the booking functions here. A job with no quote always has one.
--   * jobs.unlinked_quote_ids: the quotes the office took off the job, never put back on it by
--     Koala. (A column, not a table: a table naming both a job and a quote would give PostgREST two
--     ways from jobs to quotes, and the app's quote:quotes(...) embed, main's code too, would
--     fail.)
--   * Crews: is_crew_job and crew_set_job_status also count the crew of a booking still booked (a
--     second crew), never one ServiceMinder moved past a completed job's work (booking_after_work:
--     that crew has the booking as a booked install, never the first crew's job or actuals);
--     crew_booked_job_view is every job with a booking as a crew reads it (its words through the
--     booking strippers, each booking's own with its street and unit, the crew's first, never a
--     price or the revenue; on a job of two crews, the reading crew's own days);
--     crew_appointment_view gains job_id, so the crew app shows a booking that is a job as the job
--     only. The owner and the office may reopen a cancelled job ServiceMinder still has booked.
--     sync_job_actuals skips (and names) a row of an area of a quote the office took off the job,
--     and saves the rest of the batch.
--   * blower_door_tests: a test-out on a booked job with no estimate is kept on the job alone.
--
-- Appointments and quotes are only read here: no statement in this file, and no function it makes,
-- writes either table. Additive and idempotent: running it twice changes nothing.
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
alter table jobs add column if not exists unlinked_quote_ids uuid[] not null default '{}';
alter table jobs add column if not exists merged_job_ids uuid[] not null default '{}';
alter table jobs add column if not exists kept_apart_from uuid[] not null default '{}';
alter table jobs add column if not exists quote_linked_by text;
alter table jobs drop constraint if exists jobs_quote_linked_by_check;
alter table jobs add constraint jobs_quote_linked_by_check check (quote_linked_by in ('visit', 'office'));
create index if not exists jobs_merged_job_ids_idx on jobs using gin (merged_job_ids);
comment on column jobs.booking_flag is
  'Set when the ServiceMinder booking moved after the job started (changed_after_start) or is no longer booked (booking_removed). Cleared when the booking matches again.';
comment on column jobs.cancelled_by_booking is
  'The job was cancelled because its booking was removed in ServiceMinder; it reopens if the booking comes back.';
comment on column jobs.unlinked_quote_ids is
  'Signed quotes the office took off this booked job: Koala never puts one of them back on it by itself (the office may, with Link).';
comment on column jobs.merged_job_ids is
  'The jobs that became this one (one install, one job; a job signed before installs followed ServiceMinder): a crew phone that still holds one sends its actuals and blower door tests here.';
comment on column jobs.kept_apart_from is
  'The jobs the office made of the same install, one per signed quote (split_job_booking): never merged with this one.';
comment on column jobs.quote_linked_by is
  'How the quote went on this booked job: by the visit''s chain (visit) or the office''s Link (office). A quote the office linked waits for the office again when its job closes.';

-- -----------------------------------------------------------------------------
-- The bookings of a job
-- -----------------------------------------------------------------------------
create table if not exists job_bookings (
  appointment_id uuid primary key references appointments(id) on delete restrict,
  job_id         uuid not null references jobs(id) on delete cascade,
  linked_at      timestamptz not null default now(),
  changed_at     timestamptz
);
alter table job_bookings add column if not exists changed_at timestamptz;
create index if not exists job_bookings_job_idx on job_bookings (job_id);
comment on table job_bookings is
  'Which ServiceMinder bookings make up which job (one job per booking). Written only by the booking functions.';
comment on column job_bookings.changed_at is
  'When an import last changed the booking''s date, crew or length (or booked it again) while it was on this job. A booking changed after the crew tapped Complete whose days run past the work is no day of that job (booking_after_work).';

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

-- The install bookings not yet on a job are found at every import.
create index if not exists appointments_booked_install_idx on appointments (starts_at) where kind = 'install' and status = 'scheduled';

-- -----------------------------------------------------------------------------
-- Where installs are scheduled (app_settings 'schedule.source'), and the business's time zone
-- -----------------------------------------------------------------------------
create or replace function schedule_follows_serviceminder() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select s.value #>> '{}' from app_settings s where s.key = 'schedule.source'), '') = 'serviceminder'
$$;
comment on function schedule_follows_serviceminder() is
  'True when installs are scheduled in ServiceMinder (app_settings schedule.source): jobs then come from the install bookings only.';
revoke all on function schedule_follows_serviceminder() from public, anon;
grant execute on function schedule_follows_serviceminder() to authenticated, service_role;

-- A booking's day is its New York date (lib/format.ts BUSINESS_TIME_ZONE).
create or replace function business_time_zone() returns text
language sql immutable set search_path = public as $$ select 'America/New_York'::text $$;
comment on function business_time_zone() is 'The business''s time zone (the same as lib/format.ts BUSINESS_TIME_ZONE).';
revoke all on function business_time_zone() from public, anon;
grant execute on function business_time_zone() to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- A house: a street (lower case, punctuation out, common words shortened) with the first 5 digits
-- of the ZIP, apart from its unit. The unit is ServiceMinder's Address2 (street2), and what follows
-- a comma, a "#" or the word apt, apartment, unit, suite or ste in the street. Two addresses are one
-- house when the house is the same and so is the unit, or one of the two has no unit; null when one
-- of them has no house to match on. lib/appointments/matchKeys.ts is the same in TypeScript.
-- -----------------------------------------------------------------------------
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

revoke all on function booking_street_key(text, text) from public, anon, authenticated;
revoke all on function booking_house_key(text, text) from public, anon, authenticated;
revoke all on function booking_unit_key(text, text) from public, anon, authenticated;
revoke all on function booking_same_house(text, text, text, text, text, text) from public, anon, authenticated;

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

-- Does a day carry on an install whose last booked day is p_last? Within 2 working days after it: a
-- Saturday and a Sunday in between do not count (a Friday install finished on the Monday or the
-- Tuesday; a Wednesday one on the Thursday or the Friday). Later is another visit.
create or replace function booking_carries_on(p_last date, p_day date) returns boolean
language sql immutable set search_path = public as $$
  select p_day <= p_last + case extract(isodow from p_last)::int when 4 then 4 when 5 then 4 when 6 then 3 else 2 end
$$;
revoke all on function booking_carries_on(date, date) from public, anon, authenticated;

-- Is booking o the same install as booking a: an install of the same ServiceMinder contact (the
-- download's or the emails' rows alike), at the same house and unit (Address2; or one of the two
-- has no address to tell), and either of the same service within 7 days of it, or of another
-- service for the same crew (or one of the two with no crew) on days that touch it: the same day,
-- or one carries the other on (booking_carries_on). The franchise books one crew's install as
-- several services (Air Sealing at 7 AM, Residential Retrofit at 11 AM, or the next day): one
-- house, one job, one card. Two crews on two services are two jobs, each crew's own.
create or replace function booking_same_install(o appointments, a appointments) returns boolean
language sql immutable set search_path = public as $$
  select o.kind = 'install'
     and nullif(btrim(a.external_contact_id), '') is not null
     and split_part(o.source, '.', 1) = split_part(a.source, '.', 1)
     and btrim(o.external_contact_id) = btrim(a.external_contact_id)
     and coalesce(booking_same_house(o.street, o.street2, o.zip, a.street, a.street2, a.zip), true)
     and ((lower(btrim(o.service)) = lower(btrim(a.service))
           and abs((o.starts_at at time zone business_time_zone())::date - (a.starts_at at time zone business_time_zone())::date) <= 7)
          or (coalesce(o.crew_id = a.crew_id, true)
              and booking_carries_on((select max(d) from unnest(booking_day_list(o)) d), (a.starts_at at time zone business_time_zone())::date)
              and booking_carries_on((select max(d) from unnest(booking_day_list(a)) d), (o.starts_at at time zone business_time_zone())::date)))
$$;
revoke all on function booking_same_install(appointments, appointments) from public, anon, authenticated;

-- Are bookings o and a at one place: the same ServiceMinder contact (the download's or the emails'
-- rows alike), at the same house and unit (a booking with no unit, or no address to tell, is at any
-- unit of the house)? The bookings still booked on a job are all at one place, each with every
-- other: a booking with no unit (Air Sealing for the whole building) may join one unit's job, never
-- two units' (sync_booked_jobs, merge_booked_job), and a booking ServiceMinder moves to a landlord's
-- other rental, to another unit, or to the other customer of the same name leaves the job
-- (split_booking_elsewhere).
create or replace function booking_same_place(o appointments, a appointments) returns boolean
language sql immutable set search_path = public as $$
  select split_part(o.source, '.', 1) = split_part(a.source, '.', 1)
     and coalesce(btrim(o.external_contact_id) = btrim(a.external_contact_id), false)
     and coalesce(booking_same_house(o.street, o.street2, o.zip, a.street, a.street2, a.zip), true)
$$;
revoke all on function booking_same_place(appointments, appointments) from public, anon, authenticated;

-- Today in the business's time zone.
create or replace function booking_today() returns date
language sql stable set search_path = public as $$ select (now() at time zone business_time_zone())::date $$;
revoke all on function booking_today() from public, anon, authenticated;

-- May job p_job take booking a of the same install? Not once the install is under way and a came in
-- after it: a job the crew started, or one whose booked days were all over when a was imported (in
-- an import after the job's own bookings: the backfill and a first import read a file's bookings
-- together), takes only a booking that carries the install on (booking_carries_on: within 2 working
-- days after the last day its bookings cover). A return visit booked after the install is a job of
-- its own. Any other job takes it (a multi-day install whose days arrive in any order, in any number
-- of imports).
create or replace function booked_job_takes(p_job uuid, a appointments) returns boolean
language plpgsql stable set search_path = public as $$
declare v_started timestamptz; v_last date; v_active_last date; v_newest timestamptz;
begin
  select j.started_at into v_started from jobs j where j.id = p_job;
  select max(d), max(d) filter (where booking_is_active(x)), max(x.created_at) filter (where booking_is_active(x))
    into v_last, v_active_last, v_newest
    from job_bookings b join appointments x on x.id = b.appointment_id, unnest(booking_day_list(x)) d
   where b.job_id = p_job;
  if v_started is null
     and not (v_active_last is not null and v_newest < a.created_at
              and v_active_last < (a.created_at at time zone business_time_zone())::date) then
    return true;
  end if;
  return booking_carries_on(coalesce(v_active_last, v_last), (a.starts_at at time zone business_time_zone())::date);
end $$;
revoke all on function booked_job_takes(uuid, appointments) from public, anon, authenticated;

-- How many one-letter edits (a letter added, dropped or changed, or two side by side swapped) make
-- one text the other.
create or replace function booking_text_distance(a text, b text) returns int
language plpgsql immutable set search_path = public as $$
declare la int := length(coalesce(a, '')); lb int := length(coalesce(b, '')); w int; d int[]; i int; j int;
begin
  if a is not distinct from b then return 0; end if;
  if la = 0 or lb = 0 then return greatest(la, lb); end if;
  w := lb + 1;
  d := array_fill(0, array[(la + 1) * w]);
  for i in 0..la loop d[i * w + 1] := i; end loop;
  for j in 0..lb loop d[j + 1] := j; end loop;
  for i in 1..la loop
    for j in 1..lb loop
      d[i * w + j + 1] := least(d[(i - 1) * w + j + 1] + 1, d[i * w + j] + 1,
                                d[(i - 1) * w + j] + case when substr(a, i, 1) = substr(b, j, 1) then 0 else 1 end);
      if i > 1 and j > 1 and substr(a, i, 1) = substr(b, j - 1, 1) and substr(a, i - 1, 1) = substr(b, j, 1) then
        d[i * w + j + 1] := least(d[i * w + j + 1], d[(i - 2) * w + j - 1] + 1);
      end if;
    end loop;
  end loop;
  return d[la * w + lb + 1];
end $$;
revoke all on function booking_text_distance(text, text) from public, anon, authenticated;

-- A house key's street after its house number: its direction and type words (n, st, ave...), and
-- the rest, its name.
create or replace function booking_street_name(p_key text, out tags text[], out name text)
language sql immutable set search_path = public as $$
  select array(select u.w from unnest(x.words[2:]) with ordinality u(w, i) where u.w = any (x.kinds) order by u.i),
         array_to_string(array(select u.w from unnest(x.words[2:]) with ordinality u(w, i) where not (u.w = any (x.kinds)) order by u.i), ' ')
    from (select regexp_split_to_array(split_part(coalesce(p_key, ''), '|', 1), ' ') as words,
                 array['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw', 'st', 'rd', 'ave', 'dr', 'ln', 'ct', 'pl', 'blvd', 'cir',
                       'ter', 'pkwy', 'hwy', 'sq', 'trl', 'way'] as kinds) x
$$;
revoke all on function booking_street_name(text) from public, anon, authenticated;

-- The house of a signed estimate and the house of a booked install: the same house
-- (booking_same_house), or the same house number in the same ZIP with no other unit, on the same
-- street spelled another way (a typo ServiceMinder kept and the estimator corrected): the same
-- direction and street type, and a name at most one letter off (two for a name of 8 letters or
-- more). Another house number, ZIP, unit or street (12 Elm St and 12 Oak St, a landlord's two
-- rentals) is another house. Null when one has no house to compare.
create or replace function booking_house_close(p_street text, p_street2 text, p_zip text,
                                               q_street text, q_street2 text, q_zip text) returns boolean
language sql immutable set search_path = public as $$
  select case when same is null then null
              when same then true
              else n1 is not null and n1 = n2 and split_part(h1, '|', 2) = split_part(h2, '|', 2)
                   and (u1 is null or u2 is null or u1 = u2)
                   and (s1).tags = (s2).tags
                   and booking_text_distance((s1).name, (s2).name)
                       <= case when least(length((s1).name), length((s2).name)) >= 8 then 2 else 1 end
         end
    from (select booking_same_house(p_street, p_street2, p_zip, q_street, q_street2, q_zip) as same,
                 booking_house_key(p_street, p_zip) as h1, booking_house_key(q_street, q_zip) as h2,
                 substring(booking_house_key(p_street, p_zip) from '^([0-9]+[a-z]?) ') as n1,
                 substring(booking_house_key(q_street, q_zip) from '^([0-9]+[a-z]?) ') as n2,
                 booking_street_name(booking_house_key(p_street, p_zip)) as s1,
                 booking_street_name(booking_house_key(q_street, q_zip)) as s2,
                 booking_unit_key(p_street, p_street2) as u1, booking_unit_key(q_street, q_street2) as u2) x
$$;
revoke all on function booking_house_close(text, text, text, text, text, text) from public, anon, authenticated;

-- A booked job's first day (New York date): of its bookings still booked; once the crew started it,
-- of every booking it had (the day its install began).
create or replace function booked_job_first_day(p_job uuid) returns date
language sql stable set search_path = public as $$
  select min((a.starts_at at time zone business_time_zone())::date)
    from jobs j join job_bookings b on b.job_id = j.id join appointments a on a.id = b.appointment_id
   where j.id = p_job and (j.started_at is not null or booking_is_active(a))
$$;
revoke all on function booked_job_first_day(uuid) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- A job's schedule follows its bookings (see the header). Changes only what differs; each change is
-- in the audit log. The jobs_booked_schedule trigger below lets these updates through.
-- p_changed: ServiceMinder just changed one of its bookings still booked (its date, crew, length,
-- or booked it again): a job the office cancelled, not started, reopens. True when the job reopened.
-- -----------------------------------------------------------------------------
create or replace function refresh_booked_job(p_job uuid, p_changed boolean default false) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  j jobs;
  v_start date; v_days int; v_crew uuid;
  v_status job_status; v_sched date; v_sdays numeric; v_jcrew uuid; v_flag text; v_by_booking boolean;
begin
  select * into j from jobs where id = p_job for update;
  if not found then return false; end if;
  -- A job signed in Koala with no booking (before installs followed ServiceMinder) is the office's.
  if not exists (select 1 from job_bookings b where b.job_id = p_job) then return false; end if;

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

  if v_start is not null then
    -- Booked: a job its booking's removal cancelled reopens; so does one the office cancelled
    -- before it started, when ServiceMinder changes its booking (ServiceMinder still has it).
    if j.status = 'cancelled' and (j.cancelled_by_booking or (p_changed and j.started_at is null)) then
      v_status := 'scheduled'; v_by_booking := false;
    end if;
    if v_status = 'scheduled' then
      v_sched := v_start; v_sdays := v_days; v_jcrew := v_crew; v_flag := null;
    elsif v_status in ('in_progress', 'completed') then
      -- A started job keeps the day it began on and its crew: only a moved first day or another
      -- crew is a moved booking. A day added (or taken off) after the first is not: a job under way
      -- follows its days; a completed one keeps them as they were. The day it began on moved to
      -- another house, unit or customer is a moved booking too: it stays on the job
      -- (split_booking_elsewhere), whose bookings are then at two places. So is a completed job's
      -- only booking ServiceMinder moved, lengthened or gave another crew after Complete, past the
      -- work: the job keeps it, and the crew's phone has it as a booked install (booking_after_work).
      if (j.scheduled_start, j.crew_id) is not distinct from (v_start, v_crew) then
        v_flag := case when exists (select 1
                                      from job_bookings b1 join appointments a1 on a1.id = b1.appointment_id,
                                           job_bookings b2 join appointments a2 on a2.id = b2.appointment_id
                                     where b1.job_id = p_job and b2.job_id = p_job and a1.id < a2.id
                                       and booking_is_active(a1) and booking_is_active(a2) and not booking_same_place(a1, a2))
                            or (v_status = 'completed'
                                and exists (select 1 from job_bookings b join appointments a on a.id = b.appointment_id
                                             where b.job_id = p_job and booking_changed_after_complete(p_job, a) and booking_after_work(p_job, a)))
                       then 'changed_after_start' end;
        if v_status = 'in_progress' then v_sdays := v_days; end if;
      else
        v_flag := 'changed_after_start';
      end if;
    end if;
  else
    -- Nothing booked any more: a job no crew started, with no actuals, is cancelled (its quote, if
    -- any, waits again for a booking). A job the crew started is never cancelled for it (set back to
    -- scheduled after its start, too, or with actuals): it stays open, flagged for the office.
    if j.status = 'scheduled' and j.started_at is null and not exists (select 1 from job_actuals x where x.job_id = p_job) then
      v_status := 'cancelled'; v_by_booking := true; v_flag := null;
    elsif j.status in ('scheduled', 'in_progress', 'completed') then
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
  return j.status = 'cancelled' and v_status = 'scheduled';
end $$;
revoke all on function refresh_booked_job(uuid, boolean) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- Every install still booked and not on a job, oldest first: onto the job of the same install
-- (booking_same_install with one of its bookings; scheduled, in progress, or cancelled by its
-- booking's removal; one that takes it, booked_job_takes; none of its bookings still booked at
-- another place, booking_same_place; the nearest first), else a new job with no quote. Then the
-- merge pass of an import: each job a booking went on joins another open job of its install it
-- now comes within 7 days of (merge_booked_job: a Friday nearest the Thursday's job, and the
-- Monday's job of the same service, are one job), the earliest first, so the migration's backfill,
-- a booking let go on Complete or Cancel, and an import give the same jobs. Returns the jobs it
-- made or reopened, as they are after the merge. Does nothing unless installs are scheduled in
-- ServiceMinder. Only reads appointments.
-- -----------------------------------------------------------------------------
create or replace function sync_booked_jobs() returns uuid[]
language plpgsql security definer set search_path = public, pg_temp as $$
declare a appointments; v_job uuid; v_day date; v_out uuid[] := '{}'; v_touched uuid[] := '{}';
begin
  if not schedule_follows_serviceminder() then return v_out; end if;
  -- One at a time: two imports at once must not both make a job for the same house.
  perform pg_advisory_xact_lock(hashtext('koala.booked_jobs'));
  for a in select x.* from appointments x
            where x.kind = 'install' and x.status = 'scheduled'
              and not exists (select 1 from job_bookings b where b.appointment_id = x.id)
            order by x.starts_at, x.source, x.external_id
  loop
    v_day := (a.starts_at at time zone business_time_zone())::date;
    select j.id into v_job
      from jobs j
     where (j.status in ('scheduled', 'in_progress') or (j.status = 'cancelled' and j.cancelled_by_booking))
       and exists (select 1 from job_bookings b join appointments o on o.id = b.appointment_id
                    where b.job_id = j.id and booking_same_install(o, a))
       -- One place: never a job with a booking still booked at another house, unit or customer (a
       -- booking with no unit joins one unit's job, never a second unit's).
       and not exists (select 1 from job_bookings b join appointments o on o.id = b.appointment_id
                        where b.job_id = j.id and booking_is_active(o) and not booking_same_place(o, a))
       and booked_job_takes(j.id, a)
     order by j.status = 'cancelled',
              (select min(abs((o.starts_at at time zone business_time_zone())::date - v_day))
                 from job_bookings b join appointments o on o.id = b.appointment_id
                where b.job_id = j.id and booking_same_install(o, a)),
              (select min(o.starts_at) from job_bookings b join appointments o on o.id = b.appointment_id where b.job_id = j.id),
              j.id
     limit 1;
    if v_job is null then
      insert into jobs (quote_id, estimate_id, crew_id, status, scheduled_start, scheduled_days, revenue)
      values (null, null, a.crew_id, 'scheduled', v_day, 1, null)
      returning id into v_job;
      insert into job_bookings (appointment_id, job_id) values (a.id, v_job);
      perform log_event('job.booked', 'jobs', v_job::text, jsonb_build_object('appointment_id', a.id));
      perform refresh_booked_job(v_job);
      v_out := v_out || v_job;
    else
      insert into job_bookings (appointment_id, job_id) values (a.id, v_job);
      perform log_event('job.booking_joined', 'jobs', v_job::text, jsonb_build_object('appointment_id', a.id));
      if refresh_booked_job(v_job) then v_out := v_out || v_job; end if;
    end if;
    v_touched := v_touched || v_job;
  end loop;
  -- One install, one job, as a first import makes it (a job merged away meanwhile is passed over).
  foreach v_job in array array(select x.id from jobs x where x.id = any (v_touched)
                                order by (select min(o.starts_at) from job_bookings b join appointments o on o.id = b.appointment_id
                                           where b.job_id = x.id and booking_is_active(o)), x.id)
  loop
    perform merge_booked_job(v_job);
  end loop;
  return array(select distinct booked_job_forward(x) from unnest(v_out) x);
end $$;
comment on function sync_booked_jobs() is
  'Puts every install still booked and not on a job on its job (the same install, else a new job), oldest first. Only reads the appointments.';
revoke all on function sync_booked_jobs() from public, anon, authenticated;
grant execute on function sync_booked_jobs() to service_role;

-- -----------------------------------------------------------------------------
-- A job merged into another, or replaced by the booked job its quote went on (put_quote_on_job), is
-- gone, but a crew phone may still hold it: its id leads to the job that took it. Any other id is
-- itself.
create or replace function booked_job_forward(p_job uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select coalesce((select j.id from jobs j where j.id = p_job),
                  (select j.id from jobs j where j.merged_job_ids @> array[p_job] order by j.id limit 1),
                  p_job)
$$;
revoke all on function booked_job_forward(uuid) from public, anon, authenticated;


-- -----------------------------------------------------------------------------
-- One install, one job, as a first import of the same bookings makes it: when ServiceMinder moves a
-- booking so that two jobs of one install are within 7 days of one another, a job comes back
-- (reopened by the office or by a change in ServiceMinder) beside another job of the install booked
-- meanwhile, or a day is booked that carries a started job on to a later job of its install booked
-- before it, or a job not started falls on a started job's days (whichever begins first: one
-- brought back beside the job the crew started meanwhile), the two become one, while at most one is
-- started and at most one has a quote and their bookings still booked are at one place
-- (booking_same_place: never two units of a house), unless the office made them two jobs
-- (split_job_booking: one per signed quote). The bookings of the later job go on the earlier one
-- (on the started one; else on the one with the quote, if either has it; on p_job when p_keep, as
-- the office's Reopen does);
-- the emptied job, which has no actuals and no blower door test on the server, is removed, its
-- notes for the crew kept on the job that stays, and its id too (merged_job_ids): a crew phone
-- that still holds it, with actuals or a test typed offline, sends them to the job that stays
-- (booked_job_forward). Audited. Returns the job that stays. Only reads appointments.
-- -----------------------------------------------------------------------------
create or replace function merge_booked_job(p_job uuid, p_keep boolean default false) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_job uuid := p_job; k jobs; o jobs; v_early jobs; v_late jobs; v_keep jobs; v_drop jobs; v_late_first appointments;
  v_moved uuid[]; v_found boolean;
begin
  loop
    select * into k from jobs where id = v_job;
    if not found or k.status not in ('scheduled', 'in_progress') then return v_job; end if;
    -- The other open jobs of the install, the earliest first: the first that can become one with k.
    v_found := false;
    for o in
      select x.*
        from jobs x
       where x.id <> k.id and x.status in ('scheduled', 'in_progress')
         and (x.started_at is null or k.started_at is null)
         and (x.quote_id is null or k.quote_id is null)
         and not (x.id = any (k.kept_apart_from)) and not (k.id = any (x.kept_apart_from))
         and exists (select 1
                       from job_bookings b1 join appointments a1 on a1.id = b1.appointment_id,
                            job_bookings b2 join appointments a2 on a2.id = b2.appointment_id
                      where b1.job_id = k.id and b2.job_id = x.id and booking_is_active(a1) and booking_is_active(a2)
                        and booking_same_install(a2, a1))
         -- One place: every booking still booked of the one with every one of the other (a booking
         -- with no unit never bridges two units' jobs).
         and not exists (select 1
                           from job_bookings b1 join appointments a1 on a1.id = b1.appointment_id,
                                job_bookings b2 join appointments a2 on a2.id = b2.appointment_id
                          where b1.job_id = k.id and b2.job_id = x.id and booking_is_active(a1) and booking_is_active(a2)
                            and not booking_same_place(a2, a1))
       order by (select min(a.starts_at) from job_bookings b join appointments a on a.id = b.appointment_id
                  where b.job_id = x.id and booking_is_active(a)), x.id
    loop
      if (k.started_at is null) <> (o.started_at is null) then
        -- One of the two is started: it stays, whichever begins first, and takes the other (with no
        -- quote) when that one falls on its days or carries it on (booked_job_takes: on or before its
        -- last day, or within 2 working days after it), and, beginning before it, ends within 2
        -- working days of its first day (a job brought back, by the office or a ServiceMinder change,
        -- beside the job the crew started meanwhile).
        if k.started_at is not null then v_keep := k; v_drop := o; else v_keep := o; v_drop := k; end if;
        continue when v_drop.quote_id is not null;
        select a.* into v_late_first
          from job_bookings b join appointments a on a.id = b.appointment_id
         where b.job_id = v_drop.id and booking_is_active(a)
         order by a.starts_at, a.source, a.external_id
         limit 1;
        continue when not booked_job_takes(v_keep.id, v_late_first);
        continue when (v_late_first.starts_at at time zone business_time_zone())::date
                        < (select min((a.starts_at at time zone business_time_zone())::date)
                             from job_bookings b join appointments a on a.id = b.appointment_id
                            where b.job_id = v_keep.id and booking_is_active(a))
                  and not booking_carries_on((select max(d)
                                                from job_bookings b join appointments a on a.id = b.appointment_id, unnest(booking_day_list(a)) d
                                               where b.job_id = v_drop.id and booking_is_active(a)),
                                             (select min((a.starts_at at time zone business_time_zone())::date)
                                                from job_bookings b join appointments a on a.id = b.appointment_id
                                               where b.job_id = v_keep.id and booking_is_active(a)));
      else
        -- Neither started: the earlier job (by its first booking still booked) must take the later
        -- one's first booking.
        if (select min(a.starts_at) from job_bookings b join appointments a on a.id = b.appointment_id where b.job_id = o.id and booking_is_active(a))
           < (select min(a.starts_at) from job_bookings b join appointments a on a.id = b.appointment_id where b.job_id = k.id and booking_is_active(a)) then
          v_early := o; v_late := k;
        else
          v_early := k; v_late := o;
        end if;
        select a.* into v_late_first
          from job_bookings b join appointments a on a.id = b.appointment_id
         where b.job_id = v_late.id and booking_is_active(a)
         order by a.starts_at, a.source, a.external_id
         limit 1;
        continue when not booked_job_takes(v_early.id, v_late_first);
        if o.quote_id is not null or (k.quote_id is null and not p_keep and v_early.id = o.id) then
          v_keep := o; v_drop := k;
        else
          v_keep := k; v_drop := o;
        end if;
      end if;
      continue when exists (select 1 from job_actuals x where x.job_id = v_drop.id)
                 or exists (select 1 from blower_door_tests t where t.job_id = v_drop.id);
      v_found := true;
      exit;
    end loop;
    if not v_found then return v_job; end if;
    perform pg_advisory_xact_lock(hashtext('koala.booked_jobs'));
    with moved as (update job_bookings set job_id = v_keep.id where job_id = v_drop.id returning appointment_id)
    select array_agg(appointment_id order by appointment_id) into v_moved from moved;
    if nullif(btrim(v_drop.crew_notes), '') is not null or cardinality(v_drop.unlinked_quote_ids) > 0 then
      update jobs
         set crew_notes = left(concat_ws(E'\n\n', nullif(btrim(v_keep.crew_notes), ''), nullif(btrim(v_drop.crew_notes), '')), 2000),
             unlinked_quote_ids = array(select distinct u from unnest(v_keep.unlinked_quote_ids || v_drop.unlinked_quote_ids) u order by u)
       where id = v_keep.id;
    end if;
    update jobs set merged_job_ids = array(select distinct u from unnest(v_keep.merged_job_ids || v_drop.merged_job_ids || v_drop.id) u order by u),
                    kept_apart_from = array(select distinct u from unnest(v_keep.kept_apart_from || v_drop.kept_apart_from) u order by u)
     where id = v_keep.id;
    delete from jobs where id = v_drop.id;
    perform log_event('job.merged', 'jobs', v_keep.id::text,
                      jsonb_build_object('merged_job', v_drop.id, 'appointment_ids', to_jsonb(v_moved)));
    perform refresh_booked_job(v_keep.id);
    v_job := v_keep.id;
  end loop;
end $$;
revoke all on function merge_booked_job(uuid, boolean) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- Did ServiceMinder change booking a (its date, crew or length, or book it again) after the crew
-- tapped Complete on its job p_job (job_bookings.changed_at, from the import's trigger)? False for a
-- job not completed.
-- -----------------------------------------------------------------------------
create or replace function booking_changed_after_complete(p_job uuid, a appointments) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select b.changed_at > j.completed_at
                     from job_bookings b join jobs j on j.id = b.job_id
                    where b.appointment_id = a.id and b.job_id = p_job and j.status = 'completed'), false)
$$;
revoke all on function booking_changed_after_complete(uuid, appointments) from public, anon, authenticated;

-- The last day of a completed job's work: the day it was completed, or a later day a booking that
-- began by then covers (a 2-day booking finished early), as it was booked when the crew tapped
-- Complete (a booking ServiceMinder lengthened after it does not lengthen the work). Null for a job
-- not completed.
create or replace function booked_job_work_end(p_job uuid) returns date
language sql stable security definer set search_path = public as $$
  select greatest(x.done,
                  (select max(d)
                     from job_bookings b join appointments a on a.id = b.appointment_id, unnest(booking_day_list(a)) d
                    where b.job_id = x.id and booking_is_active(a) and (a.starts_at at time zone business_time_zone())::date <= x.done
                      and not booking_changed_after_complete(x.id, a)))
    from (select j.id, coalesce((j.completed_at at time zone business_time_zone())::date, booking_today()) as done
            from jobs j where j.id = p_job and j.status = 'completed') x
$$;
revoke all on function booked_job_work_end(uuid) from public, anon, authenticated;

-- Is booking a, still booked, after the work of its job p_job, a completed job: it does not carry
-- the work on (booking_carries_on) from its last day (booked_job_work_end), or ServiceMinder changed
-- it after the crew tapped Complete (moved to the next day, lengthened, given to another crew, booked
-- again) and its days now run past that day? It is no day of that job's work. It goes on a job of
-- its own (split_booked_job); one the job keeps (its only booking: the job's customer and house,
-- flagged for the office) reaches the crew's phone as a booked install (crew_appointment_view.job_id
-- is null), as before bookings were jobs. False for a job not completed. (The crew views call it,
-- so signed-in users may; it says nothing but this.)
create or replace function booking_after_work(p_job uuid, a appointments) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(booking_is_active(a)
                  and (not booking_carries_on(booked_job_work_end(p_job), (a.starts_at at time zone business_time_zone())::date)
                       or (booking_changed_after_complete(p_job, a)
                           and (select max(d) from unnest(booking_day_list(a)) d) > booked_job_work_end(p_job))),
                  false)
$$;
revoke all on function booking_after_work(uuid, appointments) from public, anon;
grant execute on function booking_after_work(uuid, appointments) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- A job completed or cancelled while ServiceMinder still books it later: the bookings after the
-- work are not part of it. For a completed job: those after its work (booking_after_work, from the
-- day it was completed), and another crew's booking on a later day (a second crew's day still to
-- come: another crew than the one that completed it, or than the job's crew when the office did).
-- For a cancelled job: those that do not carry on the last day booked up to today. They go on a job
-- of their own (sync_booked_jobs), so the crew still has a card for them: a return visit, a later
-- day the office has not taken off in ServiceMinder yet, or one ServiceMinder moved there after the
-- crew tapped Complete (tg_appointments_booked_job). A cancelled job none of whose days has come
-- keeps every booking (the whole install is off), and a job always keeps at least one. Audited.
-- Returns the jobs made. Only reads appointments.
-- -----------------------------------------------------------------------------
create or replace function split_booked_job(p_job uuid) returns uuid[]
language plpgsql security definer set search_path = public, pg_temp as $$
declare j jobs; v_today date := booking_today(); v_done date; v_anchor date; v_crews uuid[]; v_moved uuid[]; v_new uuid[];
begin
  if not schedule_follows_serviceminder() then return '{}'; end if;
  select * into j from jobs where id = p_job;
  if not found or j.status not in ('completed', 'cancelled') then return '{}'; end if;
  if j.status = 'completed' then
    v_done := coalesce((j.completed_at at time zone business_time_zone())::date, v_today);
    -- The crews whose work it was: the completing crew member's, else (the office) the job's crew.
    v_crews := case when has_role('crew') then array(select cm.crew_id from crew_members cm where cm.profile_id = auth.uid())
                    else array[j.crew_id] end;
    select array_agg(a.id order by a.starts_at) into v_moved
      from job_bookings b join appointments a on a.id = b.appointment_id
     where b.job_id = p_job and booking_is_active(a)
       and (booking_after_work(p_job, a)
            or (a.crew_id is not null and not (a.crew_id = any (v_crews))
                and (a.starts_at at time zone business_time_zone())::date > v_done));
  else
    select max(d) into v_anchor
      from job_bookings b join appointments a on a.id = b.appointment_id, unnest(booking_day_list(a)) d
     where b.job_id = p_job and booking_is_active(a) and (a.starts_at at time zone business_time_zone())::date <= v_today;
    if v_anchor is null then return '{}'; end if;
    select array_agg(a.id order by a.starts_at) into v_moved
      from job_bookings b join appointments a on a.id = b.appointment_id
     where b.job_id = p_job and booking_is_active(a) and not booking_carries_on(v_anchor, (a.starts_at at time zone business_time_zone())::date);
  end if;
  if v_moved is null or cardinality(v_moved) >= (select count(*) from job_bookings b where b.job_id = p_job) then
    return '{}';
  end if;
  perform pg_advisory_xact_lock(hashtext('koala.booked_jobs'));
  delete from job_bookings where job_id = p_job and appointment_id = any (v_moved);
  perform log_event('job.bookings_split', 'jobs', p_job::text, jsonb_build_object('status', j.status, 'appointment_ids', to_jsonb(v_moved)));
  -- Its flag follows the bookings it keeps.
  perform refresh_booked_job(p_job);
  v_new := sync_booked_jobs();
  perform attach_booked_quotes('{}', v_new);
  return v_new;
end $$;
revoke all on function split_booked_job(uuid) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- A booking ServiceMinder moved to another place (the office corrected it to the landlord's other
-- rental, to another unit, or to the other customer of the same name), or booked again there: when
-- another booking still booked on its job is at the old place (booking_same_place), it is no longer
-- part of that job. It goes to the job of its own install, else a job of its own (sync_booked_jobs),
-- as a first import of the file would put it, so the crew's card for that day names its house. For
-- a job scheduled, in progress or completed (one the office cancelled keeps its bookings); the job
-- keeps its other bookings, and a started job keeps the day it began on (refresh_booked_job flags it
-- for the office instead). Audited. Returns the jobs made or reopened. Only reads appointments.
-- -----------------------------------------------------------------------------
create or replace function split_booking_elsewhere(p_job uuid, p_appointment uuid) returns uuid[]
language plpgsql security definer set search_path = public, pg_temp as $$
declare j jobs; a appointments;
begin
  if not schedule_follows_serviceminder() then return '{}'; end if;
  select * into j from jobs where id = p_job;
  if not found or j.status not in ('scheduled', 'in_progress', 'completed') then return '{}'; end if;
  select x.* into a from job_bookings b join appointments x on x.id = b.appointment_id
   where b.job_id = p_job and b.appointment_id = p_appointment;
  if not found or not booking_is_active(a) then return '{}'; end if;
  if not exists (select 1 from job_bookings b join appointments o on o.id = b.appointment_id
                  where b.job_id = p_job and o.id <> a.id and booking_is_active(o) and not booking_same_place(o, a)) then
    return '{}';
  end if;
  if j.started_at is not null
     and a.starts_at <= (select min(o.starts_at) from job_bookings b join appointments o on o.id = b.appointment_id
                          where b.job_id = p_job and booking_is_active(o)) then
    return '{}';
  end if;
  perform pg_advisory_xact_lock(hashtext('koala.booked_jobs'));
  delete from job_bookings where appointment_id = a.id;
  perform log_event('job.booking_moved_away', 'jobs', p_job::text, jsonb_build_object('appointment_id', a.id));
  perform refresh_booked_job(p_job);
  return sync_booked_jobs();
end $$;
revoke all on function split_booking_elsewhere(uuid, uuid) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- A signed quote and its booked job: the exact chain (see the header). booked_quote_pairs lists
-- every (quote, job) the chain leads to, and whether the job may take the quote by itself
-- (by_itself); attach_booked_quotes puts a quote on its job when the pair is the only one of both
-- and the job may take it, for the given quotes or jobs.
-- -----------------------------------------------------------------------------
-- A job Koala made when a quote was signed before installs followed ServiceMinder (or while the
-- setting was "koala"): it has no booking, no crew started it and it has no actuals. Its quote still
-- waits for the booked install, and putting the quote there takes this job's place.
create or replace function job_signed_before_bookings(j jobs) returns boolean
language sql stable security definer set search_path = public as $$
  select j.quote_id is not null and j.started_at is null and j.status in ('scheduled', 'cancelled')
     and not exists (select 1 from job_bookings b where b.job_id = j.id)
     and not exists (select 1 from job_actuals x where x.job_id = j.id)
$$;
revoke all on function job_signed_before_bookings(jobs) from public, anon, authenticated;

-- Does the job let its quote wait for a booking (on Jobs, under Signed, waiting for a booking)? When
-- the job is closed for good with no actuals on the quote's areas: cancelled by its booking's
-- removal, or by the office with no booking still booked in ServiceMinder (the customer cancelled
-- there too); or signed in Koala before installs followed ServiceMinder
-- (job_signed_before_bookings). The visit's chain or the office's Link then puts it on the install
-- booked again, and the closed job lets it go.
create or replace function job_lets_quote_wait(j jobs) returns boolean
language sql stable security definer set search_path = public as $$
  select j.quote_id is not null
     and ((j.status = 'cancelled' and j.cancelled_by_booking
           and not exists (select 1 from job_actuals x where x.job_id = j.id and x.area_id is not null))
          or (j.status = 'cancelled'
              and exists (select 1 from job_bookings b where b.job_id = j.id)
              and not exists (select 1 from job_bookings b join appointments a on a.id = b.appointment_id
                               where b.job_id = j.id and booking_is_active(a))
              and not exists (select 1 from job_actuals x where x.job_id = j.id and x.area_id is not null))
          or job_signed_before_bookings(j))
$$;
revoke all on function job_lets_quote_wait(jobs) from public, anon, authenticated;

-- Is a ServiceMinder service one a signed quote goes on by itself: the install the customer signed
-- for, not a visit after it (a Return Trip) or work booked as a service of its own (Air Sealing)?
-- The owner's list when there is one (app_settings 'schedule.quote_services', a JSON array of
-- service names, spaces and capitals aside); else a service named as an install, a retrofit,
-- insulation or a project, and not as a return, a trip, a touch-up, a warranty visit or a repair.
-- Any other service still counts as one of the customer's installs: the quote waits for the office.
create or replace function booking_takes_quote(p_service text) returns boolean
language sql stable set search_path = public as $$
  select case when jsonb_typeof(s.value) = 'array'
              then exists (select 1 from jsonb_array_elements(s.value) x
                            where jsonb_typeof(x) = 'string'
                              and lower(regexp_replace(btrim(x #>> '{}'), '\s+', ' ', 'g')) = lower(regexp_replace(btrim(coalesce(p_service, '')), '\s+', ' ', 'g')))
              else coalesce(p_service, '') ~* '(install|retrofit|insulat|project)'
                   and coalesce(p_service, '') !~* '(return|trip|touch|warrant|repair|call ?back|punch|redo)'
         end
    from (select (select a.value from app_settings a where a.key = 'schedule.quote_services') as value) s
$$;
revoke all on function booking_takes_quote(text) from public, anon, authenticated;

-- The pairs: the visit's customer's installs at that house since the visit, open and with no quote,
-- for each signed quote that waits. Every one of them counts, so a quote with two installs to go on
-- waits for the office. One may take the quote by itself (by_itself) only when one of its bookings
-- still booked is of a service quotes go on (booking_takes_quote), and when it was booked for it:
--   * an install already in Koala when the estimate was started (on the phone, or on the server)
--     was booked before there was a quote to book it for (an air sealing job booked before the
--     attic estimate): it is another project of the customer, unless the quote was signed in Koala
--     before installs followed ServiceMinder (the office booked its install with no chain to follow,
--     in whatever order Koala heard of the two);
--   * a quote its closed booked job let go follows only that install booked again: a job of the same
--     service whose bookings all came into Koala since the closed job's last booking left
--     ServiceMinder (in the same import, or a later one), never the customer's other install already
--     booked (a crawlspace a month later); and a quote the office linked by hand waits for the office.
drop function if exists booked_quote_pairs();
create function booked_quote_pairs() returns table (quote_id uuid, job_id uuid, by_itself boolean)
language sql stable security definer set search_path = public as $$
  select q.id, j.id,
         bool_or(
           (booked.at >= least(e.created_at, coalesce(e.client_created_at, e.created_at))
            or (h.id is not null and job_signed_before_bookings(h)))
           and (h.id is null or job_signed_before_bookings(h)
                or (h.quote_linked_by is distinct from 'office'
                    and booked.at >= (select max(x.updated_at)
                                        from job_bookings xb join appointments x on x.id = xb.appointment_id
                                       where xb.job_id = h.id)
                    and exists (select 1
                                  from job_bookings xb join appointments x on x.id = xb.appointment_id
                                 where xb.job_id = h.id and lower(btrim(x.service)) = lower(btrim(a.service))))))
         -- A booking of the install the quote is for (not a return trip or an air sealing day alone).
         and bool_or(booking_is_active(a) and booking_takes_quote(a.service))
    from quotes q
    join estimates e on e.id = q.estimate_id
    join properties p on p.id = e.property_id
    join appointments v on v.estimate_id = q.estimate_id
    join appointments a on a.kind = 'install'
                       and split_part(a.source, '.', 1) = split_part(v.source, '.', 1)
                       and btrim(a.external_contact_id) = btrim(v.external_contact_id)
    join job_bookings b on b.appointment_id = a.id
    join jobs j on j.id = b.job_id
    -- When the job's bookings came into Koala (the earliest of them).
    cross join lateral (select min(x.created_at) as at
                          from job_bookings xb join appointments x on x.id = xb.appointment_id
                         where xb.job_id = j.id) booked
    -- The job the quote is on now, if any (one at most).
    left join jobs h on h.quote_id = q.id
   where q.status = 'signed'
     and v.kind = 'estimate' and nullif(btrim(v.external_contact_id), '') is not null
     and coalesce(booking_same_house(v.street, v.street2, v.zip, a.street, a.street2, a.zip), false)
     -- The estimate's own house too (a visit linked to another house's estimate never carries it).
     and coalesce(booking_house_close(p.street, null, p.zip, a.street, a.street2, a.zip), true)
     and j.quote_id is null and j.status in ('scheduled', 'in_progress')
     and booked_job_first_day(j.id) >= (v.starts_at at time zone business_time_zone())::date
     -- The first install of the visit's customer at that house since the visit: one completed with
     -- no quote before this job (the visit's install, done before the visit was linked) leaves the
     -- quote to the office, never to a later booking (a return visit).
     and not exists (select 1
                       from job_bookings b2 join appointments a2 on a2.id = b2.appointment_id join jobs j2 on j2.id = b2.job_id
                      where j2.id <> j.id and j2.status = 'completed' and j2.quote_id is null and a2.kind = 'install'
                        and split_part(a2.source, '.', 1) = split_part(v.source, '.', 1)
                        and btrim(a2.external_contact_id) = btrim(v.external_contact_id)
                        and coalesce(booking_same_house(v.street, v.street2, v.zip, a2.street, a2.street2, a2.zip), false)
                        and booked_job_first_day(j2.id) >= (v.starts_at at time zone business_time_zone())::date
                        and booked_job_first_day(j2.id) < booked_job_first_day(j.id))
     -- The quote waits for a booking: on no job, or on a job that lets it wait (job_lets_quote_wait).
     and (h.id is null or job_lets_quote_wait(h))
     and not (q.id = any (j.unlinked_quote_ids))
   group by q.id, j.id
$$;
revoke all on function booked_quote_pairs() from public, anon, authenticated;

-- Puts a signed quote on a booked job: the job's quote, estimate and price (date, days and crew keep
-- following the bookings). A cancelled job that lets the quote wait (job_lets_quote_wait) lets it
-- go. A job signed before installs followed ServiceMinder gives way to the booked job: its notes for
-- the crew and any blower door test go with the quote, and it is removed (it has no booking, no
-- start, no actuals), so the crew has the house once. Audited.
create or replace function put_quote_on_job(p_quote uuid, p_job uuid, p_how text) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare q quotes; h jobs; v_from uuid; v_replaced boolean := false;
begin
  select * into q from quotes where id = p_quote;
  select * into h from jobs where quote_id = p_quote and id <> p_job;
  if found then
    if not job_lets_quote_wait(h) then
      raise exception 'this quote is on another job' using errcode = '22023';
    end if;
    update jobs set quote_id = null, estimate_id = null, revenue = null, quote_linked_by = null where id = h.id;
    v_from := h.id; v_replaced := job_signed_before_bookings(h);
  end if;
  update jobs set quote_id = q.id, estimate_id = q.estimate_id, revenue = q.signed_price, quote_linked_by = p_how,
                  unlinked_quote_ids = array_remove(unlinked_quote_ids, q.id)
   where id = p_job;
  if v_replaced then
    update blower_door_tests set job_id = p_job where job_id = h.id;
    if nullif(btrim(h.crew_notes), '') is not null then
      update jobs set crew_notes = left(concat_ws(E'\n\n', nullif(btrim(crew_notes), ''), btrim(h.crew_notes)), 2000) where id = p_job;
    end if;
    -- A crew phone that held the old job (it had a date) sends what it saved there to this one.
    update jobs set merged_job_ids = array(select distinct u from unnest(merged_job_ids || h.merged_job_ids || h.id) u order by u)
     where id = p_job;
    delete from jobs where id = h.id;
  end if;
  perform log_event('job.quote_linked', 'jobs', p_job::text,
                    jsonb_build_object('quote_id', q.id, 'estimate_id', q.estimate_id, 'how', p_how, 'from_job', v_from,
                                       'replaced_job', case when v_replaced then h.id end));
  return v_from;
end $$;
revoke all on function put_quote_on_job(uuid, uuid, text) from public, anon, authenticated;

create or replace function attach_booked_quotes(p_quotes uuid[], p_jobs uuid[]) returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare r record; n int := 0;
begin
  if not schedule_follows_serviceminder()
     or (coalesce(cardinality(p_quotes), 0) = 0 and coalesce(cardinality(p_jobs), 0) = 0) then
    return 0;
  end if;
  for r in
    with p as materialized (select * from booked_quote_pairs())
    select p.quote_id, p.job_id from p
     where (p.quote_id = any (coalesce(p_quotes, '{}')) or p.job_id = any (coalesce(p_jobs, '{}')))
       and p.by_itself
       and (select count(*) from p x where x.quote_id = p.quote_id) = 1
       and (select count(*) from p x where x.job_id = p.job_id) = 1
     order by p.job_id
  loop
    perform put_quote_on_job(r.quote_id, r.job_id, 'visit');
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function attach_booked_quotes(uuid[], uuid[]) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- The import's trigger: at commit (so a file's rows are all in, whatever their order), every
-- install not yet on a job goes on one; a booking moved to another house, unit or customer leaves a
-- job whose other bookings are at the old one (split_booking_elsewhere); the job of the changed
-- booking follows it; and a quote goes on its job when the chain allows (a job made or reopened, a
-- visit linked to an estimate, a quote its job's cancellation let go: cancelled and booked again in
-- one import, whichever row comes first).
-- -----------------------------------------------------------------------------
create or replace function tg_appointments_booked_job() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_jobs uuid[]; v_job uuid; v_from uuid; v_quotes uuid[] := '{}'; v_changed boolean := false;
begin
  if not schedule_follows_serviceminder() then return null; end if;
  perform pg_advisory_xact_lock(hashtext('koala.booked_jobs'));
  v_jobs := sync_booked_jobs();
  if tg_op = 'UPDATE' then
    -- ServiceMinder changed a booking still booked: its date, crew or length, or booked it again.
    v_changed := booking_is_active(new)
                 and (old.kind, old.status, old.starts_at, old.crew_id, old.duration_minutes)
                     is distinct from (new.kind, new.status, new.starts_at, new.crew_id, new.duration_minutes);
    -- A visit just linked to an estimate: its signed quote may go on the customer's booked job.
    if new.kind = 'estimate' and old.estimate_id is null and new.estimate_id is not null then
      v_quotes := array(select q.id from quotes q where q.estimate_id = new.estimate_id and q.status = 'signed');
    end if;
  end if;
  -- A booking ServiceMinder moved to another place (or booked again there): off a job whose other
  -- bookings are at the old one, onto the job of its own install or a job of its own.
  if tg_op = 'UPDATE' then
    select b.job_id into v_from from job_bookings b where b.appointment_id = new.id;
    if v_from is not null then
      v_jobs := v_jobs || split_booking_elsewhere(v_from, new.id);
    end if;
  end if;
  select b.job_id into v_job from job_bookings b where b.appointment_id = new.id;
  -- When ServiceMinder changed it (after the crew tapped Complete, past the work, it is no day of that work).
  if v_job is not null and v_changed then
    update job_bookings set changed_at = clock_timestamp() where appointment_id = new.id;
  end if;
  if v_job is not null and refresh_booked_job(v_job, v_changed) then
    v_jobs := v_jobs || v_job;
  end if;
  -- A booking ServiceMinder moved past a completed job's work (the crew tapped Complete, the work
  -- goes on another day, or the next day too): a job of its own, as on Complete, so the crew has a
  -- card for that day.
  if v_job is not null and (select j.status from jobs j where j.id = v_job) = 'completed' then
    v_jobs := v_jobs || split_booked_job(v_job);
  end if;
  -- The job of the changed booking let its quote go (its last booking removed): the quote may go on
  -- the job booked again, made by this import's sync above.
  v_quotes := v_quotes || array(select j.quote_id from jobs j where j.id = v_job and job_lets_quote_wait(j));
  -- One install, one job: the job of the changed booking, and a job made or reopened, joins another
  -- open job of the same install it is now within 7 days of (merge_booked_job).
  v_jobs := array(select distinct merge_booked_job(x) from unnest(v_jobs || v_job || v_from) x where x is not null);
  perform attach_booked_quotes(v_quotes, v_jobs);
  return null;
end $$;
drop trigger if exists appointments_booked_job on appointments;
create constraint trigger appointments_booked_job
after insert or update of kind, status, starts_at, crew_id, duration_minutes, estimate_id, external_contact_id, street, street2, zip
on appointments deferrable initially deferred for each row execute function tg_appointments_booked_job();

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
-- Signing. Scheduled in ServiceMinder: no job is made; the quote goes on its booked job when the
-- chain allows, and otherwise waits for the office. Otherwise as before: the job, with no date.
-- The quote is only read.
-- -----------------------------------------------------------------------------
create or replace function tg_quote_signed_job() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'signed' and old.status is distinct from 'signed' then
    if schedule_follows_serviceminder() then
      perform pg_advisory_xact_lock(hashtext('koala.booked_jobs'));
      perform attach_booked_quotes(array[new.id], '{}');
    else
      -- Crew days come from the signed quote's frozen options: the estimate may have been revised
      -- after the quote was sent. (The live option is only a fallback for snapshots without it.)
      insert into jobs (quote_id, estimate_id, crew_id, status, revenue, scheduled_days)
      select new.id, new.estimate_id, e.crew_id, 'scheduled', new.signed_price,
             coalesce((select (o->>'crewDays')::numeric from jsonb_array_elements(coalesce(new.snapshot->'options', '[]')) o
                        where o->>'tier' = new.signed_tier::text limit 1),
                      (select o.crew_days from estimate_options o where o.estimate_id = new.estimate_id and o.tier = new.signed_tier))
        from estimates e where e.id = new.estimate_id
      on conflict (quote_id) do nothing;
    end if;
    update estimates set decided_at = coalesce(decided_at, now()) where id = new.estimate_id;
  end if;
  return new;
end $$;

-- -----------------------------------------------------------------------------
-- The office's link (owner and office): a signed quote onto a booked job, or off it again. Only the
-- job's quote, estimate and price change; no booked job is made, merged, cancelled or deleted (a job
-- signed before installs followed ServiceMinder gives way, put_quote_on_job). Audited.
-- -----------------------------------------------------------------------------
create or replace function link_job_quote(p_job uuid, p_quote uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare j jobs; q quotes; h jobs; v_from uuid;
begin
  if not has_role('owner', 'office') then
    raise exception 'only the office or the owner can link a quote to a job' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtext('koala.booked_jobs'));
  select * into j from jobs where id = p_job for update;
  if not found then raise exception 'job not found' using errcode = 'P0002'; end if;
  select * into q from quotes where id = p_quote;
  if not found then raise exception 'quote not found' using errcode = 'P0002'; end if;
  if j.quote_id = q.id then return jsonb_build_object('job_id', j.id, 'quote_id', q.id, 'from_job', null); end if;
  if q.status <> 'signed' then raise exception 'only a signed quote goes on a job' using errcode = '22023'; end if;
  if j.quote_id is not null then raise exception 'this job already has a quote' using errcode = '22023'; end if;
  if j.status = 'cancelled' then raise exception 'this job is cancelled' using errcode = '22023'; end if;
  select * into h from jobs where quote_id = q.id;
  if found and not job_lets_quote_wait(h) then
    raise exception 'this quote is on another job' using errcode = '22023';
  end if;
  v_from := put_quote_on_job(q.id, j.id, 'office');
  return jsonb_build_object('job_id', j.id, 'quote_id', q.id, 'from_job', v_from);
end $$;
comment on function link_job_quote(uuid, uuid) is
  'Office and owner: puts a signed quote (waiting for a booking) on a booked job with none. Only the job''s quote, estimate and price change. Audited.';
revoke all on function link_job_quote(uuid, uuid) from public, anon;
grant execute on function link_job_quote(uuid, uuid) to authenticated;

create or replace function unlink_job_quote(p_job uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare j jobs;
begin
  if not has_role('owner', 'office') then
    raise exception 'only the office or the owner can unlink a quote' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtext('koala.booked_jobs'));
  select * into j from jobs where id = p_job for update;
  if not found then raise exception 'job not found' using errcode = 'P0002'; end if;
  if j.quote_id is null then return jsonb_build_object('job_id', j.id, 'quote_id', null); end if;
  if not exists (select 1 from job_bookings b where b.job_id = j.id) then
    raise exception 'a job signed in Koala with no booking keeps its quote' using errcode = '22023';
  end if;
  if exists (select 1 from job_actuals x where x.job_id = j.id and x.area_id is not null) then
    raise exception 'the crew recorded actuals on the quote''s areas' using errcode = '22023';
  end if;
  update jobs set quote_id = null, estimate_id = null, revenue = null, quote_linked_by = null,
                  unlinked_quote_ids = array_append(array_remove(unlinked_quote_ids, j.quote_id), j.quote_id)
   where id = j.id;
  perform log_event('job.quote_unlinked', 'jobs', j.id::text, jsonb_build_object('quote_id', j.quote_id, 'estimate_id', j.estimate_id));
  return jsonb_build_object('job_id', j.id, 'quote_id', j.quote_id);
end $$;
comment on function unlink_job_quote(uuid) is
  'Office and owner: takes the quote off a booked job (it waits for a booking again; Koala never puts it back on this job by itself). Audited.';
revoke all on function unlink_job_quote(uuid) from public, anon;
grant execute on function unlink_job_quote(uuid) to authenticated;

-- The office's split (owner and office): one booking of an open job goes on a job of its own, with
-- no quote, so a second signed quote for the same house (the crawlspace booked two days after the
-- attic) can be linked to it. The two are never merged again (kept_apart_from). The job keeps at
-- least one booking still booked, and a started job keeps the day it began on. No job is deleted:
-- a crew phone keeps the job it has, and gets the new one at its next pull. Audited.
create or replace function split_job_booking(p_job uuid, p_appointment uuid) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare j jobs; a appointments; v_new uuid;
begin
  if not has_role('owner', 'office') then
    raise exception 'only the office or the owner can make a booking a job of its own' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtext('koala.booked_jobs'));
  select * into j from jobs where id = p_job for update;
  if not found then raise exception 'job not found' using errcode = 'P0002'; end if;
  select x.* into a from job_bookings b join appointments x on x.id = b.appointment_id
   where b.job_id = p_job and b.appointment_id = p_appointment;
  if not found then raise exception 'that booking is not on this job' using errcode = 'P0002'; end if;
  if j.status not in ('scheduled', 'in_progress') then
    raise exception 'only a job not completed or cancelled is split' using errcode = '22023';
  end if;
  if not booking_is_active(a) then
    raise exception 'that booking is no longer in ServiceMinder' using errcode = '22023';
  end if;
  if not exists (select 1 from job_bookings b join appointments x on x.id = b.appointment_id
                  where b.job_id = p_job and b.appointment_id <> p_appointment and booking_is_active(x)) then
    raise exception 'a job keeps at least one booking' using errcode = '22023';
  end if;
  if j.started_at is not null
     and a.starts_at <= (select min(x.starts_at) from job_bookings b join appointments x on x.id = b.appointment_id
                          where b.job_id = p_job and booking_is_active(x)) then
    raise exception 'a started job keeps the day it began on' using errcode = '22023';
  end if;
  insert into jobs (quote_id, estimate_id, crew_id, status, scheduled_start, scheduled_days, revenue, kept_apart_from)
  values (null, null, a.crew_id, 'scheduled', (a.starts_at at time zone business_time_zone())::date, 1, null, array[p_job])
  returning id into v_new;
  update job_bookings set job_id = v_new where appointment_id = p_appointment;
  update jobs set kept_apart_from = array_append(array_remove(kept_apart_from, v_new), v_new) where id = p_job;
  perform log_event('job.booking_split', 'jobs', p_job::text, jsonb_build_object('appointment_id', p_appointment, 'new_job', v_new));
  perform log_event('job.booked', 'jobs', v_new::text, jsonb_build_object('appointment_id', p_appointment, 'split_from', p_job));
  perform refresh_booked_job(p_job);
  perform refresh_booked_job(v_new);
  perform attach_booked_quotes('{}', array[v_new]);
  return v_new;
end $$;
comment on function split_job_booking(uuid, uuid) is
  'Office and owner: one booking of an open booked job becomes a job of its own (for a second signed quote at the house); the two are never merged. Audited.';
revoke all on function split_job_booking(uuid, uuid) from public, anon;
grant execute on function split_job_booking(uuid, uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- Crews: a job is a crew's when it is assigned to the crew, or one of its bookings still booked is
-- (a second crew on the same install), unless ServiceMinder moved that booking past the work of the
-- completed job (booking_after_work: another crew booked to finish next week reads the booking as
-- a booked install, never the first crew's completed job or its actuals). has_role() also checks
-- profiles.active.
-- -----------------------------------------------------------------------------
create or replace function is_crew_job(p_job_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select has_role('crew') and exists (
    select 1 from crew_members cm
     where cm.profile_id = auth.uid()
       and (cm.crew_id = (select j.crew_id from jobs j where j.id = p_job_id)
            or cm.crew_id in (select a.crew_id from job_bookings b join appointments a on a.id = b.appointment_id
                               where b.job_id = p_job_id and booking_is_active(a) and not booking_after_work(p_job_id, a))))
$$;
revoke all on function is_crew_job(uuid) from public, anon;
grant execute on function is_crew_job(uuid) to authenticated;

-- As before, with the crew check through is_crew_job (a second crew too). A job set back to
-- scheduled takes its booking's date and crew again. Undo start (set back to scheduled) with
-- nothing recorded, no actuals and no blower door test, on a job still booked (or one with no
-- booking) is no start at all: started_at is cleared, so the install's next day booked later joins
-- the job as it would have without the tap (booked_job_takes, merge_booked_job). The owner and the
-- office may reopen a cancelled job ServiceMinder still has booked. A crew cannot set back to
-- scheduled a started job ServiceMinder no longer books (the office decides what becomes of it);
-- the office can, and the job stays open, flagged, its start kept (refresh_booked_job never cancels
-- a job the crew started).
create or replace function crew_set_job_status(p_job_id uuid, p_status job_status)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v jobs;
begin
  select * into v from jobs where id = p_job_id for update;
  if not found then raise exception 'job not found' using errcode = 'P0002'; end if;
  if not (has_role('owner', 'office') or is_crew_job(p_job_id)) then
    raise exception 'not your job' using errcode = '42501';
  end if;
  if v.status = 'in_progress' and p_status = 'scheduled' and not has_role('owner', 'office')
     and exists (select 1 from job_bookings b where b.job_id = p_job_id)
     and not exists (select 1 from job_bookings b join appointments a on a.id = b.appointment_id
                      where b.job_id = p_job_id and booking_is_active(a)) then
    raise exception 'this job''s booking is no longer in ServiceMinder: the office decides what becomes of it' using errcode = '55000';
  end if;
  if not ((v.status = 'scheduled' and p_status = 'in_progress')
       or (v.status = 'in_progress' and p_status in ('completed', 'scheduled'))
       or (v.status = 'completed' and p_status = 'in_progress' and has_role('owner', 'office'))
       or (p_status = 'cancelled' and has_role('owner', 'office'))
       or (v.status = 'cancelled' and p_status = 'scheduled' and has_role('owner', 'office')
           and exists (select 1 from job_bookings b join appointments a on a.id = b.appointment_id
                        where b.job_id = p_job_id and booking_is_active(a)))) then
    raise exception 'cannot move a job from % to %', v.status, p_status using errcode = '22023';
  end if;
  update jobs set
    status       = p_status,
    started_at   = case when p_status = 'in_progress' then coalesce(started_at, now())
                        -- Undo start with nothing recorded: never started.
                        when v.status = 'in_progress' and p_status = 'scheduled'
                             and not exists (select 1 from job_actuals x where x.job_id = p_job_id)
                             and not exists (select 1 from blower_door_tests t where t.job_id = p_job_id)
                             and (not exists (select 1 from job_bookings b where b.job_id = p_job_id)
                                  or exists (select 1 from job_bookings b join appointments a on a.id = b.appointment_id
                                              where b.job_id = p_job_id and booking_is_active(a))) then null
                        else started_at end,
    completed_at = case when p_status = 'completed' then now() else null end,
    -- The office's own cancel or reopen: no longer the booking's doing.
    cancelled_by_booking = case when p_status = status then cancelled_by_booking else false end
  where id = p_job_id
  returning * into v;
  perform log_event('job.status', 'jobs', p_job_id::text, jsonb_build_object('status', p_status));
  if exists (select 1 from job_bookings b where b.job_id = p_job_id) then
    if p_status = 'scheduled' then
      -- Back to its booking's date and crew, and one job with another of the install booked meanwhile.
      perform refresh_booked_job(p_job_id);
      select * into v from jobs where id = merge_booked_job(p_job_id, true);
    elsif p_status in ('completed', 'cancelled') then
      -- A later booking (a return visit) is a job of its own, still on the crew's phone.
      perform split_booked_job(p_job_id);
      -- Cancelled with nothing booked in ServiceMinder: its quote may go on the install booked again.
      perform attach_booked_quotes(array(select j.quote_id from jobs j where j.id = p_job_id and job_lets_quote_wait(j)), '{}');
    end if;
  end if;
  return jsonb_build_object('id', v.id, 'status', v.status, 'started_at', v.started_at, 'completed_at', v.completed_at);
end $$;
revoke all on function crew_set_job_status(uuid, job_status) from public, anon;
grant execute on function crew_set_job_status(uuid, job_status) to authenticated;

-- -----------------------------------------------------------------------------
-- crew_job_view: the crew load list migration's definition, word for word, with two changes in who
-- reads a row: a crew reads the jobs of its bookings too (a second crew, as is_crew_job: not a
-- booking ServiceMinder moved past a completed job's work), and only once the job has a date or
-- has started (owner decision 6). Same columns, same order. (The check is written out, not a call
-- to is_crew_job or booking_after_work, the New York day and the carry-on days included: the
-- public, which may select from this view and reads no row, cannot run those functions.)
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
    -- A completed job's last day of work (booked_job_work_end: not a booking changed after Complete).
    cross join lateral (
      select case when j.status = 'completed' then
               greatest(x.done,
                        (select max((a.starts_at at time zone 'America/New_York')::date + i)
                           from job_bookings b join appointments a on a.id = b.appointment_id,
                                generate_series(0, greatest(1, least(14, ceil(coalesce(a.duration_minutes, 0) / 1440.0)::int)) - 1) i
                          where b.job_id = j.id and a.kind = 'install' and a.status = 'scheduled'
                            and (a.starts_at at time zone 'America/New_York')::date <= x.done
                            and not coalesce(b.changed_at > j.completed_at, false)))
             end as work_end
        from (select coalesce((j.completed_at at time zone 'America/New_York')::date, (now() at time zone 'America/New_York')::date) as done) x
    ) w
   where has_role('owner', 'office')
      or (has_role('crew')
          and (j.scheduled_start is not null or j.status <> 'scheduled')
          and exists (select 1 from crew_members cm
                       where cm.profile_id = auth.uid()
                         and (cm.crew_id = j.crew_id
                              or exists (select 1 from job_bookings b join appointments a on a.id = b.appointment_id
                                          where b.job_id = j.id and a.crew_id = cm.crew_id
                                            and a.kind = 'install' and a.status = 'scheduled'
                                            -- Part of the work (not booking_after_work): carries it on from its last day,
                                            -- and, changed after Complete, does not run past it.
                                            and (w.work_end is null
                                                 or ((a.starts_at at time zone 'America/New_York')::date
                                                     <= w.work_end + case extract(isodow from w.work_end)::int
                                                                       when 4 then 4 when 5 then 4 when 6 then 3 else 2 end
                                                     and not coalesce(b.changed_at > j.completed_at
                                                                      and (a.starts_at at time zone 'America/New_York')::date
                                                                          + greatest(1, least(14, ceil(coalesce(a.duration_minutes, 0) / 1440.0)::int)) - 1
                                                                          > w.work_end, false)))))))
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
-- One booking as a crew reads it on its job's card: its days and arrival, its street and unit (a
-- day of the job at another house says so), and its words through the booking strippers (as
-- crew_appointment_view), never a price. (The crew view calls it, so signed-in users may.)
-- -----------------------------------------------------------------------------
create or replace function booking_crew_card(a appointments) returns jsonb
language sql stable set search_path = public as $$
  select jsonb_build_object(
    'appointment_id', a.id,
    'starts_at', a.starts_at,
    'street', nullif(appointment_crew_text(a.street), ''),
    'street2', nullif(appointment_crew_text(a.street2), ''),
    'days', to_jsonb(booking_day_list(a)),
    'duration_minutes', a.duration_minutes,
    'duration_text', nullif(appointment_crew_text(a.duration_text), ''),
    'timeframe', nullif(appointment_crew_text(a.timeframe), ''),
    'service', appointment_crew_text(a.service),
    'crew_parts', to_jsonb(array(select p.part
                                   from (select appointment_crew_text(u.part) as part, u.i
                                           from unnest(a.crew_parts) with ordinality u(part, i)) p
                                  where p.part <> ''
                                  order by p.i)),
    'notes', appointment_crew_notes(a.notes),
    'flash_message', appointment_crew_notes(a.flash_message),
    'custom_fields', coalesce((select jsonb_object_agg(f.label, f.answer)
                                 from (select appointment_crew_text(c.key) as label, appointment_crew_notes(c.value) as answer
                                         from jsonb_each_text(a.custom_fields) c
                                        where c.key !~* '(price|cost|revenue|margin|financ)') f
                                where f.answer is not null and f.label <> ''), '{}'::jsonb))
$$;
revoke all on function booking_crew_card(appointments) from public, anon;
grant execute on function booking_crew_card(appointments) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- crew_booked_job_view: every job with a booking, one row per job, as a crew reads it: the job's
-- status and schedule, and the booking it shows (the earliest still booked, the reading crew's own
-- first; else the latest) with every text through the booking strippers (as crew_appointment_view).
-- booking_days: every day its bookings still booked cover (booking_day_list); appointment_ids: every
-- booking of the job (the crew app hides them as bookings); bookings: each booking still booked, in
-- day order, with its own days, parts, notes, flash message and answers (booking_crew_card), so a
-- second day or a second crew's booking says what it says: a crew reads its own crew's and those
-- with no crew (any, when none of them is), the owner and the office every one. On a job of two
-- crews (a booking of another crew still booked), a crew's first day, days and booking_days are
-- those of the bookings it reads, so each crew has the house on its own days only (its card, its
-- load list); the owner and the office read the whole job's. A booking ServiceMinder moved past a
-- completed job's work (booking_after_work) is none of these: the job keeps it, and the crew's phone
-- has it as a booked install. No price and no revenue anywhere. Owner and office read every job; a
-- crew its own (is_crew_job) once it has a date or has started.
-- -----------------------------------------------------------------------------
create or replace view crew_booked_job_view with (security_barrier = true) as
with jb as (
  select j.id, j.status, j.scheduled_start, j.scheduled_days, j.crew_id, j.started_at, j.completed_at,
         j.quote_id is not null as signed, j.booking_flag, j.crew_notes,
         (select b.appointment_id
            from job_bookings b join appointments a on a.id = b.appointment_id
           where b.job_id = j.id
           order by booking_is_active(a) desc,
                    exists (select 1 from crew_members cm where cm.profile_id = auth.uid() and cm.crew_id = a.crew_id) desc,
                    case when booking_is_active(a) then a.starts_at end asc,
                    a.starts_at desc, a.source, a.external_id
           limit 1) as appointment_id,
         array(select distinct d
                 from job_bookings b join appointments a on a.id = b.appointment_id, unnest(booking_day_list(a)) d
                where b.job_id = j.id and booking_is_active(a) and not booking_after_work(j.id, a)
                order by 1) as booking_days,
         -- The days of the bookings the reader reads, and whether another crew has a booking too.
         array(select distinct d
                 from job_bookings b join appointments a on a.id = b.appointment_id, unnest(booking_day_list(a)) d
                where b.job_id = j.id and booking_is_active(a) and not booking_after_work(j.id, a)
                  and (has_role('owner', 'office') or a.crew_id is null
                       or exists (select 1 from crew_members cm where cm.profile_id = auth.uid() and cm.crew_id = a.crew_id))
                order by 1) as own_days,
         exists (select 1
                   from job_bookings b join appointments a on a.id = b.appointment_id
                  where b.job_id = j.id and booking_is_active(a) and not booking_after_work(j.id, a)
                    and not (has_role('owner', 'office') or a.crew_id is null
                             or exists (select 1 from crew_members cm where cm.profile_id = auth.uid() and cm.crew_id = a.crew_id))) as shared,
         array(select b.appointment_id
                 from job_bookings b join appointments a on a.id = b.appointment_id
                where b.job_id = j.id and not booking_after_work(j.id, a)
                order by b.appointment_id) as appointment_ids,
         coalesce((select jsonb_agg(booking_crew_card(a) order by a.starts_at, a.source, a.external_id)
                     from job_bookings b join appointments a on a.id = b.appointment_id
                    where b.job_id = j.id and booking_is_active(a) and not booking_after_work(j.id, a)
                      and (has_role('owner', 'office') or a.crew_id is null
                           or exists (select 1 from crew_members cm where cm.profile_id = auth.uid() and cm.crew_id = a.crew_id))),
                  (select jsonb_agg(booking_crew_card(a) order by a.starts_at, a.source, a.external_id)
                     from job_bookings b join appointments a on a.id = b.appointment_id
                    where b.job_id = j.id and booking_is_active(a) and not booking_after_work(j.id, a)),
                  '[]'::jsonb) as bookings
    from jobs j
   where exists (select 1 from job_bookings b where b.job_id = j.id)
     and (has_role('owner', 'office')
          or (is_crew_job(j.id) and (j.scheduled_start is not null or j.status <> 'scheduled')))
), mine as (
  -- A crew on a job of two crews reads its own days. A job not completed or cancelled is on the
  -- days its bookings still book, started or not: a started job ServiceMinder moved (another day,
  -- another crew) is on the days still booked, with the crew they are booked to; the crew that
  -- started it, with no day booked to it any more, keeps the job on no day (its actuals, its
  -- Complete), and the job keeps the day it began on for the office (booking_flag).
  select jb.*, jb.shared and cardinality(jb.own_days) > 0 as own,
         jb.status in ('scheduled', 'in_progress') and (jb.shared or cardinality(jb.booking_days) > 0) as follows,
         case when jb.shared then jb.own_days else jb.booking_days end as days_read
    from jb
)
select mine.id as job_id, mine.status,
       case when mine.follows then mine.days_read[1] when mine.own then mine.own_days[1] else mine.scheduled_start end as scheduled_start,
       case when mine.follows then nullif(cardinality(mine.days_read), 0)::numeric(4,1)
            when mine.own then cardinality(mine.own_days)::numeric(4,1) else mine.scheduled_days end as scheduled_days,
       mine.crew_id, mine.started_at, mine.completed_at,
       mine.signed, mine.booking_flag,
       case when mine.follows or mine.own then mine.days_read else mine.booking_days end as booking_days,
       mine.appointment_ids, mine.appointment_id,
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
       crew_notes_without_prices(mine.crew_notes) as job_crew_notes,
       mine.bookings
  from mine
  join appointments a on a.id = mine.appointment_id;
comment on view crew_booked_job_view is
  'Every job with a ServiceMinder booking, one row per job, as a crew reads it (owner and office: every job): the job''s status and schedule (on a job of two crews, the reading crew''s own days), the booking it shows and each of its bookings, words without prices. Read only.';
revoke all on table crew_booked_job_view from anon, authenticated;
grant select on table crew_booked_job_view to authenticated;

-- -----------------------------------------------------------------------------
-- crew_appointment_view: the appointments migration's definition, word for word, with job_id
-- appended (the job the booking is on; null when none, or when ServiceMinder moved it past its
-- completed job's work, booking_after_work: the crew's phone shows it as a booked install). The
-- crew app shows a booking that is a job as the job only; the code already running reads the same
-- columns as before.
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
       (select b.job_id from job_bookings b where b.appointment_id = a.id and not booking_after_work(b.job_id, a)) as job_id
  from appointments a
 where a.kind = 'install' and a.status = 'scheduled'
   and (has_role('owner', 'office')
        or (has_role('crew') and exists (select 1 from crew_members cm where cm.crew_id = a.crew_id and cm.profile_id = auth.uid())));

-- -----------------------------------------------------------------------------
-- Crew actuals sync: the phase 2 definition, word for word, but for a row of an area that is no
-- longer part of the job: an area of a quote the office took off the booked job (Unlink, and maybe
-- another linked since) while a crew phone held that scope offline. Such a row is not saved and
-- comes back under 'skipped' ({area_id, product}); the batch's other rows (the whole-job row: drive,
-- days, crew size, person-hours) are saved as before. The phase 2 function refused the whole batch,
-- and the phone could never send it. An area that was never the job's is refused, as before. A job
-- merged into another (or replaced by the booked job its quote went on) while a crew phone held it
-- offline: its rows go to the job that took it (booked_job_forward). A row that leaves out
-- actual_hours keeps the person-hours stored: POST /api/crew/actuals leaves them out of the
-- whole-job row of a phone on the app from before bookings were jobs, which has no such field and
-- sent them blank, erasing what the crew entered on the new app.
-- -----------------------------------------------------------------------------
create or replace function sync_job_actuals(p_mutation_id uuid, p_job_id uuid, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_prev jsonb; v_by uuid; v_result jsonb;
  v_areas uuid[]; v_old uuid[]; v_item jsonb; r job_actuals; v_base int; v_cur job_actuals; v_new job_actuals;
  v_saved jsonb := '[]'; v_conflicts jsonb := '[]'; v_skipped jsonb := '[]';
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not has_role('owner', 'office', 'crew') then raise exception 'this role cannot enter actuals' using errcode = '42501'; end if;
  select result, profile_id into v_prev, v_by from sync_mutations where mutation_id = p_mutation_id;
  if found then
    if v_by is distinct from auth.uid() then
      return jsonb_build_object('status', 'rejected', 'error', 'This change was saved by someone else signed in on this phone.');
    end if;
    return v_prev;
  end if;
  p_job_id := booked_job_forward(p_job_id);
  if not (has_role('owner', 'office') or is_crew_job(p_job_id)) then
    raise exception 'job not found' using errcode = '42501';
  end if;
  if job_actuals_locked(p_job_id) then
    return jsonb_build_object('status', 'locked');
  end if;
  if jsonb_typeof(coalesce(p_rows, '[]')) <> 'array' then
    raise exception 'rows must be an array' using errcode = '22023';
  end if;

  -- The job's areas as the customer signed them (crew_job_view).
  select coalesce(array_agg(distinct area_id), '{}') into v_areas from crew_job_view where job_id = p_job_id;
  -- The areas of the quotes the office took off the job (its signed snapshot's, and its estimate's).
  select coalesce(array_agg(distinct x.id), '{}') into v_old
    from jobs j
    join quotes q on q.id = any (j.unlinked_quote_ids)
    cross join lateral (select (sa.v->>'id')::uuid as id
                          from jsonb_array_elements(case when jsonb_typeof(q.snapshot->'input'->'areas') = 'array'
                                                         then q.snapshot->'input'->'areas' else '[]'::jsonb end) sa(v)
                        union
                        select ea.id from estimate_areas ea where ea.estimate_id = q.estimate_id) x
   where j.id = p_job_id;

  for v_item in select value from jsonb_array_elements(coalesce(p_rows, '[]')) loop
    r := jsonb_populate_record(null::job_actuals, v_item);
    if r.area_id is not null and not (r.area_id = any(v_areas)) then
      if r.area_id = any(v_old) then
        v_skipped := v_skipped || jsonb_build_array(jsonb_build_object('area_id', r.area_id, 'product', r.product));
        continue;
      end if;
      raise exception 'area % is not part of this job', r.area_id using errcode = '22023';
    end if;
    v_base := (v_item->>'base_row_version')::int;

    select * into v_cur from job_actuals
     where job_id = p_job_id and area_id is not distinct from r.area_id and product is not distinct from r.product
     for update;
    if found then
      if v_base is distinct from v_cur.row_version then
        v_conflicts := v_conflicts || jsonb_build_array(jsonb_build_object(
          'id', v_cur.id, 'area_id', v_cur.area_id, 'product', v_cur.product, 'row_version', v_cur.row_version,
          'actual_material_qty', v_cur.actual_material_qty, 'actual_material_unit', v_cur.actual_material_unit,
          'actual_hours', v_cur.actual_hours, 'actual_crew_size', v_cur.actual_crew_size,
          'actual_drive_minutes', v_cur.actual_drive_minutes, 'actual_days', v_cur.actual_days,
          'notes', v_cur.notes, 'entered_by', v_cur.entered_by, 'entered_at', v_cur.entered_at));
        continue;
      end if;
      update job_actuals set
        actual_material_qty  = r.actual_material_qty,
        actual_material_unit = r.actual_material_unit,
        actual_hours         = case when v_item ? 'actual_hours' then r.actual_hours else v_cur.actual_hours end,
        actual_crew_size     = r.actual_crew_size,
        actual_drive_minutes = r.actual_drive_minutes,
        actual_days          = r.actual_days,
        notes                = r.notes,
        entered_by           = auth.uid(),
        entered_at           = now()
      where id = v_cur.id
      returning * into v_new;
    else
      insert into job_actuals (id, job_id, area_id, product, actual_material_qty, actual_material_unit, actual_hours,
                               actual_crew_size, actual_drive_minutes, actual_days, notes, entered_by)
      values (r.id, p_job_id, r.area_id, r.product, r.actual_material_qty, r.actual_material_unit, r.actual_hours,
              r.actual_crew_size, r.actual_drive_minutes, r.actual_days, r.notes, auth.uid())
      returning * into v_new;
    end if;
    v_saved := v_saved || jsonb_build_array(jsonb_build_object(
      'id', v_new.id, 'area_id', v_new.area_id, 'product', v_new.product, 'row_version', v_new.row_version));
  end loop;

  v_result := jsonb_build_object('status', 'applied', 'rows', jsonb_array_length(v_saved),
                                 'saved', v_saved, 'conflicts', v_conflicts, 'skipped', v_skipped);
  insert into sync_mutations (mutation_id, profile_id, entity, entity_id, result)
  values (p_mutation_id, auth.uid(), 'job_actuals', p_job_id, v_result);
  return v_result;
end $$;
revoke all on function sync_job_actuals(uuid, uuid, jsonb) from public, anon;
grant execute on function sync_job_actuals(uuid, uuid, jsonb) to authenticated;

-- -----------------------------------------------------------------------------
-- Blower door: a test-out on a booked job with no estimate belongs to the job alone.
-- -----------------------------------------------------------------------------
alter table blower_door_tests alter column estimate_id drop not null;
alter table blower_door_tests drop constraint if exists blower_door_tests_job_or_estimate;
alter table blower_door_tests add constraint blower_door_tests_job_or_estimate check (estimate_id is not null or job_id is not null);

-- The blower door migration's sync_blower_door_test, word for word, but for a reading of a job
-- merged into another (or replaced by the booked job its quote went on) while a crew phone held it
-- offline: it is stored on the job that took it (booked_job_forward), not refused.
create or replace function sync_blower_door_test(p_mutation_id uuid, p_test jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_prev jsonb; v_by uuid; v_result jsonb; v_program jsonb;
  r blower_door_tests; v_cur blower_door_tests; v_est uuid; v_at timestamptz;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not has_role('owner', 'office', 'estimator', 'crew') then
    raise exception 'this role cannot record blower door tests' using errcode = '42501';
  end if;
  if p_test is null or jsonb_typeof(p_test) <> 'object' then
    raise exception 'the reading must be an object' using errcode = '22023';
  end if;

  select result, profile_id into v_prev, v_by from sync_mutations where mutation_id = p_mutation_id;
  if found then
    if v_by is distinct from auth.uid() then
      return jsonb_build_object('status', 'rejected', 'error', 'This reading was saved by someone else signed in on this phone.');
    end if;
    return v_prev;
  end if;

  r := jsonb_populate_record(null::blower_door_tests, p_test);
  if r.id is null then raise exception 'the reading needs an id' using errcode = '22023'; end if;
  if r.job_id is not null then r.job_id := booked_job_forward(r.job_id); end if;

  -- Sent before, but the answer was lost: the reading is already stored.
  select * into v_cur from blower_door_tests where id = r.id;
  if found then
    if v_cur.recorded_by is distinct from auth.uid() then
      return jsonb_build_object('status', 'rejected', 'error', 'This reading was saved by someone else signed in on this phone.');
    end if;
    v_result := jsonb_build_object('status', 'applied', 'id', v_cur.id, 'recorded_at', v_cur.recorded_at);
    insert into sync_mutations (mutation_id, profile_id, entity, entity_id, result)
    values (p_mutation_id, auth.uid(), 'blower_door_test', v_cur.id, v_result);
    return v_result;
  end if;

  if r.job_id is not null then
    select estimate_id into v_est from jobs where id = r.job_id;
    if not found then
      return jsonb_build_object('status', 'refused', 'error', 'This job is no longer in the office system.');
    end if;
  else
    if r.estimate_id is null then raise exception 'the reading needs a job or an estimate' using errcode = '22023'; end if;
    if not exists (select 1 from estimates where id = r.estimate_id) then
      return jsonb_build_object('status', 'waiting');
    end if;
    v_est := r.estimate_id;
  end if;

  if not can_record_blower_door(r.job_id, v_est) then
    return jsonb_build_object('status', 'refused', 'error',
      case when r.job_id is not null then 'This job is not assigned to your crew.' else 'This estimate is not yours.' end);
  end if;

  -- A crew never sends a price (crews are never shown one), so a price sent by a crew is not kept:
  -- it would move the cost cap the office sees for the job (release review C SEC-1).
  if has_role('crew') then r.air_sealing_cost := null; end if;

  -- When it was taken, as the phone says (never in the future).
  v_at := least(coalesce(r.recorded_at, now()), now());

  -- The program as the franchise has it now (never the phone's copy, which anyone could make up).
  select p into v_program
    from app_settings s,
         jsonb_array_elements(case when jsonb_typeof(s.value->'programs') = 'array' then s.value->'programs' else '[]'::jsonb end) p
   where s.key = 'blower_door' and r.program_key is not null and p->>'key' = r.program_key
   limit 1;

  begin
    insert into blower_door_tests (id, estimate_id, job_id, kind, cfm, pa, exponent, cfm50, program_key, program,
                                   air_sealing_cost, bas_audit, volume, occupants, stories, n_factor, result,
                                   recorded_by, recorded_at)
    values (r.id, v_est, r.job_id, r.kind, r.cfm, r.pa, r.exponent, r.cfm50, r.program_key, v_program,
            r.air_sealing_cost, r.bas_audit, r.volume, r.occupants, r.stories, r.n_factor, r.result,
            auth.uid(), v_at)
    returning * into v_cur;
  exception when check_violation or not_null_violation or numeric_value_out_of_range then
    return jsonb_build_object('status', 'invalid', 'error', 'The reading is outside what a gauge can show: check the CFM and the pressure.');
  end;

  v_result := jsonb_build_object('status', 'applied', 'id', v_cur.id, 'recorded_at', v_cur.recorded_at);
  insert into sync_mutations (mutation_id, profile_id, entity, entity_id, result)
  values (p_mutation_id, auth.uid(), 'blower_door_test', v_cur.id, v_result);
  return v_result;
end $$;
revoke all on function sync_blower_door_test(uuid, jsonb) from public, anon;
grant execute on function sync_blower_door_test(uuid, jsonb) to authenticated;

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
-- A franchise with a ServiceMinder download (or email) already in Koala schedules there: every
-- install already imported goes on its job (the rules above, oldest first, and the merge pass of an
-- import: the backfill gives the jobs a first import of the same file gives). Reads the
-- appointments; running it again changes nothing.
-- -----------------------------------------------------------------------------
insert into app_settings (key, value, description)
select 'schedule.source', to_jsonb('serviceminder'::text),
       'Where installs are scheduled: "serviceminder" (each install booked in ServiceMinder is a job, and a quote signed in Koala waits for its booking) or "koala" (signing makes the job; the office dates it).'
 where exists (select 1 from appointment_imports i where split_part(i.source, '.', 1) = 'serviceminder')
    or exists (select 1 from appointments a where split_part(a.source, '.', 1) = 'serviceminder')
on conflict (key) do nothing;
do $$ begin perform attach_booked_quotes('{}', sync_booked_jobs()); end $$;

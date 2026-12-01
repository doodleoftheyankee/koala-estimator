-- =============================================================================
-- Booked appointments from the scheduling system (the office's appointment download, imported on
-- /appointments; later an API, a calendar feed or email can feed the same table the same way).
--
--   * appointment_imports: one row per import: the source, the file, who imported it and when, the
--     business days it covers (window_start..window_end, both inclusive) and what it did (rows,
--     added, updated, unchanged, removed) with the rows the file could not give (problems).
--   * appointments: one row per appointment, keyed by (source, external_id) so every import of the
--     same appointment updates the same row. kind (estimate visit, install, other), the estimator
--     it is assigned to and the crew doing it are worked out by the app from the owner's mappings
--     below; content_hash (md5 of the imported fields) tells an unchanged row from a changed one.
--     status 'removed': inside a later import's window but no longer in its file (reversible: the
--     row comes back as 'scheduled' when a file lists it again; an import never deletes a row).
--     estimate_id: the estimate started from the visit (link_appointment_estimate); an import never
--     touches it.
--     Who reads them: owner and office every row; an estimator only the estimate visits assigned
--     to them; a crew nothing (customer details and the office's notes), only crew_appointment_view.
--     Nobody signed in writes them: only the two import functions and the link function do.
--   * appointments_apply_import(p_import, p_rows): the one upsert every source goes through. Not
--     callable by signed-in users or the public (the server's service role, and the wrapper below).
--   * import_appointments(p_import, p_rows): the same, for the owner and the office from the
--     Import page, recording who imported.
--   * link_appointment_estimate(p_appointment, p_estimate): ties the estimate the estimator's phone
--     just synced to the visit it was started from (only when the visit has none yet).
--   * crew_appointment_view: a crew's installs (its own crew only, scheduled only), with prices
--     taken out of every text: the service, the parts, the notes, the flash message, the custom
--     questions and answers, the arrival window and the length as written (appointment_crew_text /
--     appointment_crew_notes: crew_text_without_prices / crew_notes_without_prices, as
--     crew_job_view uses, applied until nothing more comes out). Crews never see prices: no column
--     is named for money, and a custom answer whose label names money (price, cost, revenue,
--     margin, financing) is left out.
--   * appointment_service_kinds, appointment_people, appointment_hidden_parts: the owner's and the
--     office's mappings (service name -> kind, name in the file -> team member, part -> hidden from
--     crews or shown to them). Their own tables, not app_settings (which estimators read, the phone bundle
--     loads whole and the audit log copies): owner and office only, every change audited with who
--     made it. Nothing is seeded (the names are the business's data).
--
-- Additive and idempotent: new tables, functions and a new view; nothing existing changes
-- (crew_job_view, quotes, jobs, leads and sync_upsert_estimate are untouched), so the live app works
-- the same with this applied. Running it twice changes nothing.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Imports
-- -----------------------------------------------------------------------------
create table if not exists appointment_imports (
  id           uuid primary key default gen_random_uuid(),
  source       text not null check (source ~ '^[a-z][a-z0-9_.-]{0,39}$'),
  filename     text,
  imported_by  uuid references profiles(id) on delete set null,
  imported_at  timestamptz not null default now(),
  window_start date not null,
  window_end   date not null,
  row_count    int,
  added        int,
  updated      int,
  unchanged    int,
  removed      int,
  problems     jsonb not null default '[]' check (jsonb_typeof(problems) = 'array'),
  constraint appointment_imports_window check (window_end >= window_start)
);
comment on table appointment_imports is
  'One row per appointment import: source, file, who and when, the business days it covers (window_start..window_end inclusive) and what it did.';
comment on column appointment_imports.source is 'Where the appointments came from, as a short lower-case code (the app''s SOURCE).';
comment on column appointment_imports.window_start is 'First business day the import covers (inclusive).';
comment on column appointment_imports.window_end is
  'Last business day the import covers (inclusive). Scheduled appointments of the same source on these days that the file no longer lists are marked removed.';
comment on column appointment_imports.row_count is 'Appointments in the import.';
comment on column appointment_imports.problems is 'Rows of the file that could not be imported: [{line, message}].';
create index if not exists appointment_imports_at_idx on appointment_imports (imported_at desc);

-- -----------------------------------------------------------------------------
-- Appointments
-- -----------------------------------------------------------------------------
create table if not exists appointments (
  id                  uuid primary key default gen_random_uuid(),
  source              text not null check (source ~ '^[a-z][a-z0-9_.-]{0,39}$'),
  external_id         text not null check (external_id <> ''),
  external_contact_id text,
  service             text not null,
  kind                text not null check (kind in ('estimate', 'install', 'other')),
  status              text not null default 'scheduled' check (status in ('scheduled', 'removed')),
  starts_at           timestamptz not null,
  duration_minutes    int check (duration_minutes is null or duration_minutes >= 0),
  duration_text       text,
  timeframe           text,
  customer_name       text,
  email               text,
  phone               text,
  street              text,
  street2             text,
  city                text,
  state               text,
  zip                 text,
  parts               text[] not null default '{}',
  crew_parts          text[] not null default '{}',
  agent_name          text,
  additional_agents   text[] not null default '{}',
  assigned_profile_id uuid references profiles(id) on delete set null,
  crew_id             uuid references crews(id) on delete set null,
  notes               text,
  flash_message       text,
  constraints_text    text,
  custom_fields       jsonb not null default '{}' check (jsonb_typeof(custom_fields) = 'object'),
  estimate_id         uuid references estimates(id) on delete set null,
  last_import_id      uuid references appointment_imports(id),
  content_hash        text not null,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint appointments_source_external_id_key unique (source, external_id)
);
comment on table appointments is
  'Booked appointments from the scheduling system, one row per (source, external_id). Written only by appointments_apply_import (and link_appointment_estimate for estimate_id).';
comment on column appointments.kind is 'estimate (an estimate visit), install or other: from the owner''s service mapping.';
comment on column appointments.status is
  'scheduled, or removed: a later import covering its day no longer lists it (it comes back as scheduled when a file lists it again).';
comment on column appointments.starts_at is 'When it starts (the business-local time in the file, as an instant).';
comment on column appointments.parts is 'Parts as the file lists them (repeats kept, in order).';
comment on column appointments.crew_parts is 'The parts a crew sees: the hidden ones left out, repeats counted (crews read them through crew_appointment_view, without prices).';
comment on column appointments.assigned_profile_id is 'The team member the visit is assigned to (an estimate visit''s estimator), from the people mapping.';
comment on column appointments.crew_id is 'The crew doing an install, from the people mapping and crew membership.';
comment on column appointments.custom_fields is 'The business''s own questions and their answers: {label: answer}.';
comment on column appointments.estimate_id is 'The estimate started from this visit (link_appointment_estimate). Never changed by an import.';
comment on column appointments.last_import_id is 'The latest import that listed the appointment, or removed it.';
comment on column appointments.content_hash is
  'md5 of the imported fields (appointment_content_hash; not the key, the status, links or timestamps) as the latest import wrote them. An import compares the file with the row as it is now.';
comment on column appointments.updated_at is 'When an import last changed its fields or its status.';
create index if not exists appointments_starts_at_idx on appointments (starts_at);
create index if not exists appointments_assigned_idx on appointments (assigned_profile_id, starts_at);
create index if not exists appointments_crew_idx on appointments (crew_id, starts_at);
create index if not exists appointments_estimate_idx on appointments (estimate_id) where estimate_id is not null;

alter table appointment_imports enable row level security;
alter table appointments enable row level security;

-- Production grants every new table to the API roles when it is created (default privileges,
-- review B database-B5). The public gets nothing; a signed-in user only reads (through the
-- policies below): appointments and imports are written only through the functions below.
-- Revoking again changes nothing.
revoke all on table appointment_imports from anon;
revoke insert, update, delete, truncate, references, trigger on table appointment_imports from authenticated;
revoke all on table appointments from anon;
revoke insert, update, delete, truncate, references, trigger on table appointments from authenticated;

-- Owner and office read every appointment; an estimator the estimate visits assigned to them; a
-- crew none (crews read their installs through crew_appointment_view only).
drop policy if exists appointments_read on appointments;
create policy appointments_read on appointments for select
  using (not has_role('crew')
         and (has_role('owner', 'office')
              or (has_role('estimator') and kind = 'estimate' and assigned_profile_id = auth.uid())));

drop policy if exists appointment_imports_read on appointment_imports;
create policy appointment_imports_read on appointment_imports for select
  using (not has_role('crew') and has_role('owner', 'office'));

-- -----------------------------------------------------------------------------
-- An appointment's imported fields as one hash (md5 of a canonical jsonb: jsonb orders its keys, the
-- start is written in UTC whatever the session's zone). Not in it: the key (source, external_id),
-- the status, the estimate, the import and the timestamps. The app's preview compares the same
-- fields (lib/appointments/plan.ts CANONICAL_FIELDS).
-- -----------------------------------------------------------------------------
create or replace function appointment_content_hash(a appointments) returns text
language sql stable set search_path = public as $fn$
  select md5(jsonb_build_object(
    'external_contact_id', a.external_contact_id, 'service', a.service, 'kind', a.kind,
    'starts_at', to_char(a.starts_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'duration_minutes', a.duration_minutes, 'duration_text', a.duration_text, 'timeframe', a.timeframe,
    'customer_name', a.customer_name, 'email', a.email, 'phone', a.phone,
    'street', a.street, 'street2', a.street2, 'city', a.city, 'state', a.state, 'zip', a.zip,
    'parts', to_jsonb(a.parts), 'crew_parts', to_jsonb(a.crew_parts),
    'agent_name', a.agent_name, 'additional_agents', to_jsonb(a.additional_agents),
    'assigned_profile_id', a.assigned_profile_id, 'crew_id', a.crew_id,
    'notes', a.notes, 'flash_message', a.flash_message, 'constraints_text', a.constraints_text,
    'custom_fields', a.custom_fields)::text)
$fn$;
comment on function appointment_content_hash(appointments) is
  'md5 of an appointment''s imported fields: what tells an unchanged appointment from a changed one on import.';
revoke all on function appointment_content_hash(appointments) from public, anon, authenticated;
grant execute on function appointment_content_hash(appointments) to service_role;

-- -----------------------------------------------------------------------------
-- The import: the one way appointments get in (every source, now and later).
--   p_import: {source, filename?, window_start: 'YYYY-MM-DD', window_end: 'YYYY-MM-DD' (inclusive),
--              tz: the business time zone (IANA name) the window's days are in,
--              problems?: [{line, message}], imported_by?: uuid}
--   p_rows:   [{external_id, external_contact_id, service, kind, starts_at (ISO with an offset),
--               duration_minutes, duration_text, timeframe, customer_name, email, phone, street,
--               street2, city, state, zip, parts: [text], crew_parts: [text], agent_name,
--               additional_agents: [text], assigned_profile_id, crew_id, notes, flash_message,
--               constraints_text, custom_fields: {label: answer}}]
--             (other keys are ignored, as are id, source, status, estimate_id, last_import_id,
--             content_hash, created_at and updated_at: those are this function's)
--   Each row is upserted by (source, external_id): a new one is added; one listed again has its
--   imported fields replaced and goes back to scheduled (updated), or stays as it was when nothing
--   changed and it was scheduled (unchanged). estimate_id is never touched. Then every scheduled
--   appointment of the same source starting inside the window ([window_start 00:00, window_end + 1
--   day 00:00) in tz) that the file does not list is marked removed.
--   Returns {import_id, added, updated, unchanged, removed}. Bad input raises 22023 and stores
--   nothing.
-- -----------------------------------------------------------------------------
create or replace function appointments_apply_import(p_import jsonb, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_source text; v_filename text; v_by uuid; v_tz text; v_problems jsonb;
  v_start date; v_end date; v_from timestamptz; v_to timestamptz;
  v_recs appointments[]; r appointments; v_cur appointments; v_ids text[]; v_bad text; v_n int := 0;
  v_import uuid; v_hash text;
  v_added int := 0; v_updated int := 0; v_unchanged int := 0; v_removed int := 0;
begin
  if p_import is null or jsonb_typeof(p_import) <> 'object' then
    raise exception 'the import must be an object' using errcode = '22023';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'the rows must be an array' using errcode = '22023';
  end if;

  v_source := p_import->>'source';
  if v_source is null or v_source !~ '^[a-z][a-z0-9_.-]{0,39}$' then
    raise exception 'the source must be a short lower-case code' using errcode = '22023';
  end if;
  v_filename := nullif(btrim(p_import->>'filename'), '');
  v_tz := nullif(btrim(p_import->>'tz'), '');
  if v_tz is null then raise exception 'the import needs the business time zone (tz)' using errcode = '22023'; end if;
  v_problems := coalesce(p_import->'problems', '[]');
  if jsonb_typeof(v_problems) <> 'array' then raise exception 'problems must be an array' using errcode = '22023'; end if;
  begin
    v_by := (p_import->>'imported_by')::uuid;
    v_start := (p_import->>'window_start')::date;
    v_end := (p_import->>'window_end')::date;
    -- The window's days are business days: from window_start's midnight to the midnight after
    -- window_end, in the business time zone (an unknown zone raises 22023 here).
    v_from := v_start::timestamp at time zone v_tz;
    v_to := (v_end + 1)::timestamp at time zone v_tz;
  exception when data_exception then
    raise exception 'bad import: % (window_start and window_end are YYYY-MM-DD, tz an IANA time zone)', sqlerrm using errcode = '22023';
  end;
  if v_start is null or v_end is null then raise exception 'the import needs window_start and window_end' using errcode = '22023'; end if;
  if v_end < v_start then raise exception 'window_end is before window_start' using errcode = '22023'; end if;

  -- Every row once, each with its own id and a start that says its offset (never read in the
  -- session's time zone).
  select x.e::text into v_bad from jsonb_array_elements(p_rows) x(e) where jsonb_typeof(x.e) <> 'object' limit 1;
  if found then raise exception 'every row must be an object: %', left(v_bad, 80) using errcode = '22023'; end if;
  select coalesce(x.e->>'external_id', '(none)') into v_bad from jsonb_array_elements(p_rows) x(e)
   where nullif(btrim(x.e->>'external_id'), '') is null or nullif(btrim(x.e->>'service'), '') is null
      or x.e->>'starts_at' is null or x.e->>'starts_at' !~ '\d{2}:\d{2}(:\d{2}(\.\d+)?)?\s*([Zz]|[+-]\d{2}(:?\d{2})?)$'
   limit 1;
  if found then
    raise exception 'appointment %: every row needs an external_id, a service and a starts_at with its offset', v_bad using errcode = '22023';
  end if;
  select btrim(x.e->>'external_id') into v_bad from jsonb_array_elements(p_rows) x(e)
   group by btrim(x.e->>'external_id') having count(*) > 1 limit 1;
  if found then raise exception 'appointment % is listed twice', v_bad using errcode = '22023'; end if;

  begin
    -- Only the imported fields: the row's id, source, status, estimate, import, hash and times
    -- are this function's (a key naming one of them is dropped, whatever it holds).
    v_recs := array(select jsonb_populate_record(null::appointments, x.e - array['id', 'source', 'status', 'estimate_id',
                             'last_import_id', 'content_hash', 'created_at', 'updated_at'])
                      from jsonb_array_elements(p_rows) with ordinality x(e, i) order by x.i);
  exception when data_exception then
    raise exception 'bad row: %', sqlerrm using errcode = '22023';
  end;

  select x.external_id into v_bad from unnest(v_recs) x
   where x.kind is null or x.kind not in ('estimate', 'install', 'other') limit 1;
  if found then raise exception 'appointment %: kind is estimate, install or other', v_bad using errcode = '22023'; end if;
  select x.external_id into v_bad from unnest(v_recs) x
   where x.duration_minutes < 0 or (x.custom_fields is not null and jsonb_typeof(x.custom_fields) <> 'object') limit 1;
  if found then raise exception 'appointment %: a negative duration or custom fields that are not an object', v_bad using errcode = '22023'; end if;
  select x.external_id into v_bad from unnest(v_recs) x
   where x.assigned_profile_id is not null and not exists (select 1 from profiles p where p.id = x.assigned_profile_id) limit 1;
  if found then raise exception 'appointment %: assigned to someone not on the team', v_bad using errcode = '22023'; end if;
  select x.external_id into v_bad from unnest(v_recs) x
   where x.crew_id is not null and not exists (select 1 from crews c where c.id = x.crew_id) limit 1;
  if found then raise exception 'appointment %: a crew that does not exist', v_bad using errcode = '22023'; end if;

  -- One import of a source at a time (two at once would both add the same appointment).
  perform pg_advisory_xact_lock(hashtext('appointments_apply_import:' || v_source));

  v_ids := array(select btrim(x.e->>'external_id') from jsonb_array_elements(p_rows) x(e));
  insert into appointment_imports (source, filename, imported_by, window_start, window_end, row_count, problems)
  values (v_source, v_filename, v_by, v_start, v_end, coalesce(array_length(v_ids, 1), 0), v_problems)
  returning id into v_import;

  foreach r in array v_recs loop
    v_n := v_n + 1;
    r.external_id := btrim(r.external_id);
    r.parts := coalesce(array_remove(r.parts, null), '{}');
    r.crew_parts := coalesce(array_remove(r.crew_parts, null), '{}');
    r.additional_agents := coalesce(array_remove(r.additional_agents, null), '{}');
    r.custom_fields := coalesce(r.custom_fields, '{}');
    v_hash := appointment_content_hash(r);

    select a.* into v_cur from appointments a where a.source = v_source and a.external_id = r.external_id for update;
    if not found then
      insert into appointments (source, external_id, external_contact_id, service, kind, status, starts_at,
                                duration_minutes, duration_text, timeframe, customer_name, email, phone,
                                street, street2, city, state, zip, parts, crew_parts, agent_name,
                                additional_agents, assigned_profile_id, crew_id, notes, flash_message,
                                constraints_text, custom_fields, last_import_id, content_hash)
      values (v_source, r.external_id, r.external_contact_id, r.service, r.kind, 'scheduled', r.starts_at,
              r.duration_minutes, r.duration_text, r.timeframe, r.customer_name, r.email, r.phone,
              r.street, r.street2, r.city, r.state, r.zip, r.parts, r.crew_parts, r.agent_name,
              r.additional_agents, r.assigned_profile_id, r.crew_id, r.notes, r.flash_message,
              r.constraints_text, r.custom_fields, v_import, v_hash);
      v_added := v_added + 1;
    -- Compared with the stored row as it is now, not with the hash stored when it was imported: a
    -- team member or crew deleted since has set its id to null, and a file saying the same is
    -- unchanged (as the preview counts it).
    elsif appointment_content_hash(v_cur) = v_hash and v_cur.status = 'scheduled' then
      update appointments set last_import_id = v_import, content_hash = v_hash where id = v_cur.id;
      v_unchanged := v_unchanged + 1;
    else
      -- Every imported field replaced, back to scheduled; estimate_id (the visit's estimate) kept.
      update appointments
         set external_contact_id = r.external_contact_id, service = r.service, kind = r.kind,
             status = 'scheduled', starts_at = r.starts_at, duration_minutes = r.duration_minutes,
             duration_text = r.duration_text, timeframe = r.timeframe, customer_name = r.customer_name,
             email = r.email, phone = r.phone, street = r.street, street2 = r.street2, city = r.city,
             state = r.state, zip = r.zip, parts = r.parts, crew_parts = r.crew_parts,
             agent_name = r.agent_name, additional_agents = r.additional_agents,
             assigned_profile_id = r.assigned_profile_id, crew_id = r.crew_id, notes = r.notes,
             flash_message = r.flash_message, constraints_text = r.constraints_text,
             custom_fields = r.custom_fields, last_import_id = v_import, content_hash = v_hash,
             updated_at = now()
       where id = v_cur.id;
      v_updated := v_updated + 1;
    end if;
  end loop;

  -- Inside the window, no longer in the file: removed (never deleted; listed again, it comes back).
  update appointments
     set status = 'removed', last_import_id = v_import, updated_at = now()
   where source = v_source and status = 'scheduled'
     and starts_at >= v_from and starts_at < v_to
     and external_id <> all (v_ids);
  get diagnostics v_removed = row_count;

  update appointment_imports
     set added = v_added, updated = v_updated, unchanged = v_unchanged, removed = v_removed
   where id = v_import;

  perform log_event('appointments.import', 'appointment_imports', v_import::text, jsonb_build_object(
    'source', v_source, 'filename', v_filename, 'window_start', v_start, 'window_end', v_end,
    'row_count', v_n, 'added', v_added, 'updated', v_updated, 'unchanged', v_unchanged, 'removed', v_removed));

  return jsonb_build_object('import_id', v_import, 'added', v_added, 'updated', v_updated,
                            'unchanged', v_unchanged, 'removed', v_removed);
end $$;
comment on function appointments_apply_import(jsonb, jsonb) is
  'Upserts one import of appointments by (source, external_id) and marks the window''s missing ones removed. Server (service role) only; the owner and office use import_appointments.';
-- Production grants EXECUTE on every new function to the API roles: only the server may call it.
revoke all on function appointments_apply_import(jsonb, jsonb) from public, anon, authenticated;
grant execute on function appointments_apply_import(jsonb, jsonb) to service_role;

-- The Import page (owner and office), with the user's own session: who imported is the caller.
create or replace function import_appointments(p_import jsonb, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not has_role('owner', 'office') then
    raise exception 'only the owner or the office imports appointments' using errcode = '42501';
  end if;
  if p_import is null or jsonb_typeof(p_import) <> 'object' then
    raise exception 'the import must be an object' using errcode = '22023';
  end if;
  return appointments_apply_import(p_import || jsonb_build_object('imported_by', auth.uid()), p_rows);
end $$;
comment on function import_appointments(jsonb, jsonb) is
  'appointments_apply_import for the owner and the office (42501 for anyone else), recording the caller as imported_by.';
revoke all on function import_appointments(jsonb, jsonb) from public, anon;
grant execute on function import_appointments(jsonb, jsonb) to authenticated;

-- -----------------------------------------------------------------------------
-- The estimate started from a visit. The caller must own the estimate (the one their phone just
-- synced) and be the owner, the office or the estimator the visit is assigned to. Sets estimate_id
-- only while it has none. True when the visit is linked to that estimate (now or already); false
-- when it is not (not found, not the caller's, or already linked to another estimate). 42501 for a
-- role that never links (crew).
-- -----------------------------------------------------------------------------
create or replace function link_appointment_estimate(p_appointment uuid, p_estimate uuid)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare v appointments;
begin
  if not has_role('owner', 'office', 'estimator') then
    raise exception 'this role cannot link appointments to estimates' using errcode = '42501';
  end if;
  if p_appointment is null or p_estimate is null then return false; end if;
  if not exists (select 1 from estimates e where e.id = p_estimate and e.estimator_id = auth.uid()) then
    return false;
  end if;
  select * into v from appointments a where a.id = p_appointment for update;
  if not found then return false; end if;
  if not (has_role('owner', 'office') or (v.kind = 'estimate' and v.assigned_profile_id = auth.uid())) then
    return false;
  end if;
  if v.estimate_id is not null then return v.estimate_id = p_estimate; end if;
  update appointments set estimate_id = p_estimate where id = p_appointment;
  perform log_event('appointments.link_estimate', 'appointments', p_appointment::text,
                    jsonb_build_object('estimate_id', p_estimate));
  return true;
end $$;
comment on function link_appointment_estimate(uuid, uuid) is
  'Links the caller''s estimate to the visit it was started from (owner, office or the visit''s estimator), only when the visit has none.';
revoke all on function link_appointment_estimate(uuid, uuid) from public, anon;
grant execute on function link_appointment_estimate(uuid, uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- Booking text as a crew reads it, without prices: the existing strippers (crew_text_without_prices
-- for one line, crew_notes_without_prices line by line: a $ amount, or a bracketed note with a $ in
-- it) applied again until nothing more comes out, after every kind of space is written as a plain
-- one. Booking text is typed or pasted anywhere: a no-break space from a web page after a $ is not a
-- space to the stripper, and one pass can leave "$ 450" behind when it joins the two spaces after a
-- $ (or the spaces around an amount it took out). The same amounts the stripper takes out, nothing
-- more (the existing rule, not a stricter one). The app's copy (lib/jobs/crew.ts withoutPrices)
-- does the same.
-- -----------------------------------------------------------------------------
create or replace function appointment_crew_text(t text) returns text
language plpgsql immutable set search_path = public as $fn$
declare
  v_prev text;
  v_cur text := regexp_replace(t, E'[\\u00a0\\u1680\\u2000-\\u200a\\u202f\\u205f\\u3000\\ufeff]', ' ', 'g');
begin
  -- Each pass that changes the text makes it shorter, so this ends.
  loop
    v_prev := v_cur;
    v_cur := crew_text_without_prices(v_cur);
    exit when v_cur is not distinct from v_prev;
  end loop;
  return v_cur;
end $fn$;
comment on function appointment_crew_text(text) is
  'crew_text_without_prices until nothing more comes out, every kind of space read as a space: booking text as a crew reads it.';
revoke all on function appointment_crew_text(text) from public, anon;
grant execute on function appointment_crew_text(text) to authenticated, service_role;

create or replace function appointment_crew_notes(t text) returns text
language plpgsql immutable set search_path = public as $fn$
declare
  v_prev text;
  v_cur text := regexp_replace(t, E'[\\u00a0\\u1680\\u2000-\\u200a\\u202f\\u205f\\u3000\\ufeff]', ' ', 'g');
begin
  loop
    v_prev := v_cur;
    v_cur := crew_notes_without_prices(v_cur);
    exit when v_cur is not distinct from v_prev;
  end loop;
  return v_cur;
end $fn$;
comment on function appointment_crew_notes(text) is
  'crew_notes_without_prices until nothing more comes out, every kind of space read as a space: booking notes as a crew reads them (null when nothing is left).';
revoke all on function appointment_crew_notes(text) from public, anon;
grant execute on function appointment_crew_notes(text) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- What a crew reads: its own crew's scheduled installs, with no price anywhere. Owner and office
-- read every crew's (as on crew_job_view). Not security_invoker: the WHERE below is the access rule
-- (crews read no appointment row directly), and security_barrier keeps it ahead of the caller's.
-- Every text goes through the stripper, the custom questions (the answers' keys) and the arrival
-- window and length as written too: the app takes prices out again, but a crew's own session can
-- read this view directly.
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
       a.crew_id, a.updated_at
  from appointments a
 where a.kind = 'install' and a.status = 'scheduled'
   and (has_role('owner', 'office')
        or (has_role('crew') and exists (select 1 from crew_members cm where cm.crew_id = a.crew_id and cm.profile_id = auth.uid())));
comment on view crew_appointment_view is
  'A crew''s scheduled installs (owner and office: every crew''s), with prices taken out of every text: the service, parts, notes, flash message, custom questions and answers, arrival window and length. Read only.';
-- Read only for signed-in users (a one-table view could otherwise be written through), nothing for
-- the public. Revoking again changes nothing.
revoke all on table crew_appointment_view from anon, authenticated;
grant select on table crew_appointment_view to authenticated;

-- -----------------------------------------------------------------------------
-- The owner's and the office's mappings, written with their own session (so the audit log names
-- who changed what). Estimators and crews read none of them.
-- -----------------------------------------------------------------------------
create table if not exists appointment_service_kinds (
  name text primary key check (btrim(name) <> ''),
  kind text not null check (kind in ('estimate', 'install', 'other'))
);
comment on table appointment_service_kinds is
  'Service name in the scheduling system -> estimate (an estimate visit), install or other. Owner and office only.';

create table if not exists appointment_people (
  name       text primary key check (btrim(name) <> ''),
  profile_id uuid references profiles(id) on delete set null
);
comment on table appointment_people is
  'Name in the scheduling system -> team member (null: nobody on the team). Owner and office only.';

create table if not exists appointment_hidden_parts (
  name   text primary key check (btrim(name) <> ''),
  hidden boolean not null default true
);
-- A copy of this table made before the office's "crews see it" choice was kept: the column, every
-- row hidden as it was. Running it again changes nothing.
alter table appointment_hidden_parts add column if not exists hidden boolean not null default true;
comment on table appointment_hidden_parts is
  'The office''s choice for each part in the scheduling system: hidden from crews (sales lines, rebates, fees) or shown to them. A part with no row: the app''s default (lines about money hidden). Owner and office only.';
comment on column appointment_hidden_parts.hidden is
  'true: crews do not see this part; false: they do (the office chose to show it, even when its name is about money).';

alter table appointment_service_kinds enable row level security;
alter table appointment_people enable row level security;
alter table appointment_hidden_parts enable row level security;

revoke all on table appointment_service_kinds from anon;
revoke truncate, references, trigger on table appointment_service_kinds from authenticated;
revoke all on table appointment_people from anon;
revoke truncate, references, trigger on table appointment_people from authenticated;
revoke all on table appointment_hidden_parts from anon;
revoke truncate, references, trigger on table appointment_hidden_parts from authenticated;

drop policy if exists appointment_service_kinds_staff on appointment_service_kinds;
create policy appointment_service_kinds_staff on appointment_service_kinds for all
  using (has_role('owner', 'office')) with check (has_role('owner', 'office'));
drop policy if exists appointment_people_staff on appointment_people;
create policy appointment_people_staff on appointment_people for all
  using (has_role('owner', 'office')) with check (has_role('owner', 'office'));
drop policy if exists appointment_hidden_parts_staff on appointment_hidden_parts;
create policy appointment_hidden_parts_staff on appointment_hidden_parts for all
  using (has_role('owner', 'office')) with check (has_role('owner', 'office'));

drop trigger if exists appointment_service_kinds_audit on appointment_service_kinds;
create trigger appointment_service_kinds_audit after insert or update or delete on appointment_service_kinds
  for each row execute function tg_audit();
drop trigger if exists appointment_people_audit on appointment_people;
create trigger appointment_people_audit after insert or update or delete on appointment_people
  for each row execute function tg_audit();
drop trigger if exists appointment_hidden_parts_audit on appointment_hidden_parts;
create trigger appointment_hidden_parts_audit after insert or update or delete on appointment_hidden_parts
  for each row execute function tg_audit();

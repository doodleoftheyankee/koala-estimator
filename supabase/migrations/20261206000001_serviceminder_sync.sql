-- =============================================================================
-- ServiceMinder automatic updates: the booked appointments come from ServiceMinder's API on their
-- own, so nobody downloads and imports the CSV by hand (lib/appointments/sync,
-- docs/serviceminder-sync.md). Every update goes through the same import as the CSV
-- (appointments_apply_import), so it gives exactly what a manual import of the same download does.
--
--   * serviceminder_connection: the owner's ServiceMinder API key, sealed by the app (AES-256-GCM
--     with the server-only SERVICEMINDER_KEY_SECRET: the database never holds the key in the clear),
--     its last 4 characters (all the app ever shows) and the ServiceMinder user id downloads run as.
--     No signed-in user and not the public reads or writes it, not even the owner: only the server
--     (service role) reads it. The owner saves, replaces and disconnects it through the functions
--     below, which check the role and audit the change without the key.
--   * appointment_sync_state: one row per source: connected, automatic updates on or off (and who
--     changed that), the last test, the last run (when, how, what it did, the error in plain words,
--     the names that need the office's choice) and the lock that keeps one run at a time. The owner
--     and the office read it (the status); estimators, crews and the public nothing; nobody signed in
--     writes it.
--   * appointment_sync_claim(trigger, min_age, retry, lock): the single-flight lock: takes the row's
--     lock and answers a run id, or null when automatic updates are off, a run holds the lock, the
--     last success is fresher than min_age seconds, or the last run failed less than retry seconds
--     ago (for a run that starts on its own, retry doubled for each failure in a row, at most 4
--     hours; ServiceMinder's API guidelines: back off on errors), or, for a run that starts on its
--     own, ServiceMinder refused the key (until the owner replaces it). A lock older than `lock`
--     seconds (a run whose function was stopped) is taken over.
--   * appointment_sync_finish(run, result): records the run (only the run that holds the lock),
--     counts failures in a row (failures, for the claim's waits), and audits it with counts only (no
--     name, no customer, no key, not the error's words). With no columns expected yet (the list
--     answered the test), the download columns a run that worked sends (result.download_columns)
--     are kept as the ones later updates expect.
--   * appointment_sync_record_test(result, saved_at): what the owner's last "Test connection" saw,
--     recorded only for the key it tested (the connection saved at saved_at): a test that ends after
--     the key was replaced or disconnected counts for nothing. A test the appointment list answered
--     (the download was not ready) records no columns: the download's are not known yet, and the
--     first update that reads the download keeps its columns (appointment_sync_finish).
--   * appointments_apply_sync(import, rows, complete, hold): the import for an update. Complete data
--     (every page fetched, no error): appointments_apply_import, which marks the window's missing
--     appointments removed. Data not known to be complete: adds and changes only, nothing removed.
--     Either way an appointment changed after the data was asked for is left as it is (hold.as_of),
--     a stored one keeps its own values for the fields the data does not carry (hold.fields), and one
--     whose row the data has but could not be read is never marked removed (hold.keep), nor one
--     outside the Ids of the part of the download the data is (hold.from_id, hold.to_id); data that
--     cannot tell a cancelled appointment never books a removed one again (hold.keep_removed).
--   * serviceminder_save_connection, serviceminder_disconnect, appointment_sync_set_auto: the owner's.
--   * Booked jobs (20261205000001_booked_jobs.sql): an update is an import, so its installs become
--     jobs, move them and cancel them as a manual import's do, through the same trigger at commit.
--     crew_set_job_status takes the booked jobs lock before the job's row, as that trigger does, so
--     a crew's Complete and an update never deadlock (the end of this file).
--
-- Additive and idempotent: new tables and functions only; no existing table or view changes, and
-- one existing function: crew_set_job_status, word for word with one lock added
-- (appointments_apply_import is called, not replaced), so the live app works the same with this
-- applied. Appointments rows are still written only by the import functions (and the existing
-- estimate link). Running it twice changes nothing.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- The connection (server only)
-- -----------------------------------------------------------------------------
create table if not exists serviceminder_connection (
  id             boolean primary key default true check (id),
  api_key_sealed text not null check (api_key_sealed ~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$'),
  key_last4      text not null check (char_length(key_last4) between 1 and 4),
  sm_user_id     text not null check (btrim(sm_user_id) <> '' and char_length(sm_user_id) <= 100),
  saved_by       uuid references profiles(id) on delete set null,
  saved_at       timestamptz not null default now()
);
comment on table serviceminder_connection is
  'The ServiceMinder API key (sealed by the app with SERVICEMINDER_KEY_SECRET; never in the clear), its last 4 characters and the ServiceMinder user downloads run as. One row. Server (service role) only: no signed-in user reads or writes it.';
comment on column serviceminder_connection.api_key_sealed is 'v1.<iv>.<tag>.<ciphertext> (base64url, AES-256-GCM): only the server can open it.';
comment on column serviceminder_connection.key_last4 is 'The last 4 characters of the key: all the app shows of it.';
comment on column serviceminder_connection.sm_user_id is 'The ServiceMinder user (with Reports access) the downloads run as.';

alter table serviceminder_connection enable row level security;
-- No policy: even with a grant, no signed-in user would read a row. And no grant: production grants
-- every new table to the API roles when it is created (default privileges), so take it back.
revoke all on table serviceminder_connection from anon, authenticated;

-- -----------------------------------------------------------------------------
-- The status (owner and office read it)
-- -----------------------------------------------------------------------------
create table if not exists appointment_sync_state (
  source           text primary key check (source ~ '^[a-z][a-z0-9_.-]{0,39}$'),
  connected        boolean not null default false,
  auto_sync        boolean not null default false,
  auto_changed_by  uuid references profiles(id) on delete set null,
  auto_changed_at  timestamptz,
  connection_saved_at     timestamptz,
  test_ok_at       timestamptz,
  test_columns     text[],
  expected_columns text[],
  last_attempt_at  timestamptz,
  last_finished_at timestamptz,
  last_success_at  timestamptz,
  last_status      text check (last_status in ('ok', 'partial', 'failed')),
  last_trigger     text check (last_trigger in ('open', 'cron', 'now')),
  last_via         text check (last_via in ('download', 'query')),
  last_complete    boolean,
  last_counts      jsonb not null default '{}' check (jsonb_typeof(last_counts) = 'object'),
  last_error_kind  text check (last_error_kind ~ '^[a-z_]{1,40}$'),
  last_error       text check (char_length(last_error) <= 1000),
  failures         int not null default 0 check (failures >= 0),
  needs_choice     jsonb not null default '{"services": [], "people": []}' check (jsonb_typeof(needs_choice) = 'object'),
  last_import_id   uuid references appointment_imports(id) on delete set null,
  pending_download jsonb check (pending_download is null or jsonb_typeof(pending_download) = 'object'),
  running_since    timestamptz,
  run_id           uuid,
  updated_at       timestamptz not null default now()
);
comment on table appointment_sync_state is
  'Automatic appointment updates, one row per source: connected, on or off, the last test and run (counts, error in plain words, names needing a choice) and the one-run-at-a-time lock. Owner and office read it; only the server writes it.';
comment on column appointment_sync_state.test_ok_at is 'The last successful Test connection with the current key: automatic updates turn on only after one.';
comment on column appointment_sync_state.test_columns is
  'The columns of the download the last successful test read (the standard ones, the status column and the business''s own questions); null when the appointment list answered the test (the download''s columns not known yet).';
comment on column appointment_sync_state.expected_columns is
  'The download''s columns an update relies on, from the test when automatic updates were turned on (or, when the list answered that test, from the first update that read the download): an update whose download lost one of them writes nothing (it would clear that column, or book a cancelled appointment again). Null: not known yet.';
comment on column appointment_sync_state.last_success_at is 'The last run that read ServiceMinder and applied what it read: "Last updated".';
comment on column appointment_sync_state.last_complete is
  'Whether the last run''s data was known to be complete for every appointment. Only complete data marks anything removed; part of the download (last_error_kind part_checked) only among the Ids it holds.';
comment on column appointment_sync_state.needs_choice is
  '{services: [...], people: [...]}: names in ServiceMinder with no saved choice (a service''s kind, a person''s team member). Never guessed: their appointments wait for the office''s choice.';
comment on column appointment_sync_state.pending_download is
  'A download page ServiceMinder was still preparing when the last run stopped waiting: {id, rowId, page, queuedAt, asOf}. The next run reads on from it, holding what changed after asOf (when its run started).';
comment on column appointment_sync_state.running_since is 'Set while a run holds the lock (appointment_sync_claim).';
comment on column appointment_sync_state.failures is
  'Runs in a row that failed (appointment_sync_finish; 0 after one that worked, or a new key): a run that starts on its own waits longer after each.';

insert into appointment_sync_state (source) values ('serviceminder') on conflict (source) do nothing;

alter table appointment_sync_state enable row level security;
revoke all on table appointment_sync_state from anon;
revoke insert, update, delete, truncate, references, trigger on table appointment_sync_state from authenticated;
drop policy if exists appointment_sync_state_read on appointment_sync_state;
create policy appointment_sync_state_read on appointment_sync_state for select
  using (has_role('owner', 'office'));

-- -----------------------------------------------------------------------------
-- The owner's connection
-- -----------------------------------------------------------------------------
create or replace function serviceminder_save_connection(p_sealed text, p_last4 text, p_user_id text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_replaced boolean;
begin
  if not has_role('owner') then
    raise exception 'only the owner connects ServiceMinder' using errcode = '42501';
  end if;
  if p_sealed is null or p_sealed !~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$' then
    raise exception 'the key must be sealed by the server before it is stored' using errcode = '22023';
  end if;
  if p_last4 is null or char_length(p_last4) not between 1 and 4 then
    raise exception 'only the last 4 characters of the key are kept' using errcode = '22023';
  end if;
  if nullif(btrim(p_user_id), '') is null or char_length(btrim(p_user_id)) > 100 then
    raise exception 'the ServiceMinder user id is missing' using errcode = '22023';
  end if;
  v_replaced := exists (select 1 from serviceminder_connection);
  insert into serviceminder_connection (id, api_key_sealed, key_last4, sm_user_id, saved_by, saved_at)
  values (true, p_sealed, p_last4, btrim(p_user_id), auth.uid(), now())
  on conflict (id) do update
     set api_key_sealed = excluded.api_key_sealed, key_last4 = excluded.key_last4, sm_user_id = excluded.sm_user_id,
         saved_by = excluded.saved_by, saved_at = excluded.saved_at;
  -- A new key is tested again before automatic updates run with it.
  update appointment_sync_state
     set connected = true, connection_saved_at = now(), auto_sync = false, auto_changed_by = auth.uid(), auto_changed_at = now(),
         test_ok_at = null, test_columns = null, expected_columns = null, pending_download = null,
         last_error_kind = null, last_error = null, failures = 0, updated_at = now()
   where source = 'serviceminder';
  perform log_event('serviceminder.connect', 'serviceminder_connection', 'serviceminder', jsonb_build_object('replaced', v_replaced));
end $$;
comment on function serviceminder_save_connection(text, text, text) is
  'The owner saves or replaces the ServiceMinder key (sealed by the server) and user id; automatic updates go off until it is tested. Audited without the key.';
revoke all on function serviceminder_save_connection(text, text, text) from public, anon;
grant execute on function serviceminder_save_connection(text, text, text) to authenticated, service_role;

create or replace function serviceminder_disconnect()
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not has_role('owner') then
    raise exception 'only the owner disconnects ServiceMinder' using errcode = '42501';
  end if;
  delete from serviceminder_connection;
  update appointment_sync_state
     set connected = false, auto_sync = false, auto_changed_by = auth.uid(), auto_changed_at = now(), connection_saved_at = null,
         test_ok_at = null, test_columns = null, expected_columns = null, pending_download = null, failures = 0, updated_at = now()
   where source = 'serviceminder';
  perform log_event('serviceminder.disconnect', 'serviceminder_connection', 'serviceminder', '{}');
end $$;
comment on function serviceminder_disconnect() is 'The owner deletes the ServiceMinder key; automatic updates stop. Audited.';
revoke all on function serviceminder_disconnect() from public, anon;
grant execute on function serviceminder_disconnect() to authenticated, service_role;

create or replace function appointment_sync_set_auto(p_on boolean)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare s appointment_sync_state;
begin
  if not has_role('owner') then
    raise exception 'only the owner turns automatic updates on or off' using errcode = '42501';
  end if;
  if p_on is null then raise exception 'on or off?' using errcode = '22023'; end if;
  select * into s from appointment_sync_state where source = 'serviceminder' for update;
  if p_on and not (s.connected and s.test_ok_at is not null and s.connection_saved_at is not null and s.test_ok_at >= s.connection_saved_at) then
    raise exception 'test the connection first' using errcode = '22023';
  end if;
  update appointment_sync_state
     set auto_sync = p_on, auto_changed_by = auth.uid(), auto_changed_at = now(),
         expected_columns = case when p_on then test_columns else expected_columns end, updated_at = now()
   where source = 'serviceminder';
  perform log_event(case when p_on then 'serviceminder.auto_on' else 'serviceminder.auto_off' end, 'appointment_sync_state', 'serviceminder', '{}');
end $$;
comment on function appointment_sync_set_auto(boolean) is
  'The owner turns automatic updates on (only after a successful test with the current key; the columns it saw are kept) or off. Audited. Turned on again while on (Turn on again with this test), the latest test''s columns become the ones updates expect: the way back after the download changed.';
revoke all on function appointment_sync_set_auto(boolean) from public, anon;
grant execute on function appointment_sync_set_auto(boolean) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- The server's
-- -----------------------------------------------------------------------------
-- An earlier draft of this function took no saved_at (never released): one function only.
drop function if exists appointment_sync_record_test(jsonb);
create or replace function appointment_sync_record_test(p_result jsonb, p_saved_at timestamptz)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_result is null or jsonb_typeof(p_result) <> 'object' or jsonb_typeof(p_result->'ok') <> 'boolean' then
    raise exception 'the test result must say ok' using errcode = '22023';
  end if;
  -- The result speaks for the key the test opened (the connection saved at p_saved_at). A key saved
  -- since (Replace key in another tab while the test waited for ServiceMinder) or none at all is not
  -- what was tested: nothing is recorded, so neither an old success nor an old failure counts. The
  -- share lock makes a save of another key that comes now wait for this, then clear it.
  perform 1 from serviceminder_connection where saved_at = p_saved_at for share;
  if not found then return false; end if;
  -- columns: the download's; null (the appointment list answered the test) when not known.
  update appointment_sync_state
     set test_ok_at = case when (p_result->>'ok')::boolean then now() else null end,
         test_columns = case when (p_result->>'ok')::boolean and jsonb_typeof(p_result->'columns') = 'array'
                             then array(select jsonb_array_elements_text(p_result->'columns')) else null end,
         updated_at = now()
   where source = 'serviceminder';
  return true;
end $$;
comment on function appointment_sync_record_test(jsonb, timestamptz) is
  'What the owner''s last Test connection saw ({ok, columns}; columns null when the appointment list answered it), for the key it tested (the connection saved at p_saved_at; false and nothing recorded when that key is no longer the saved one). Server only.';
revoke all on function appointment_sync_record_test(jsonb, timestamptz) from public, anon, authenticated;
grant execute on function appointment_sync_record_test(jsonb, timestamptz) to service_role;

create or replace function appointment_sync_claim(p_trigger text, p_min_age_seconds int, p_retry_seconds int, p_lock_seconds int)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_run uuid;
begin
  if p_trigger is null or p_trigger not in ('open', 'cron', 'now') then
    raise exception 'the trigger is open, cron or now' using errcode = '22023';
  end if;
  -- One statement: the row lock makes two claims at once take turns, and the second sees the first's lock.
  -- After a failure, a run that starts on its own (an app opening, the nightly run) waits p_retry
  -- seconds doubled for each failure in a row before it (5, 10, 20, 40 ... minutes), at most 4 hours;
  -- Sync now (someone asking) waits p_retry seconds only. A key ServiceMinder refused is tried again
  -- only by Sync now, or once the owner has replaced it (serviceminder_save_connection clears it).
  update appointment_sync_state s
     set running_since = now(), run_id = gen_random_uuid(), last_attempt_at = now(), last_trigger = p_trigger, updated_at = now()
   where s.source = 'serviceminder' and s.connected and s.auto_sync
     and (s.running_since is null or s.running_since < now() - make_interval(secs => greatest(coalesce(p_lock_seconds, 300), 1)))
     and (coalesce(p_min_age_seconds, 0) <= 0 or s.last_success_at is null
          or s.last_success_at < now() - make_interval(secs => p_min_age_seconds))
     and (coalesce(p_retry_seconds, 0) <= 0 or s.last_finished_at is null or s.last_status is distinct from 'failed'
          or s.last_finished_at < now() - make_interval(secs => case when p_trigger = 'now' then p_retry_seconds
                                                                     else least(p_retry_seconds * power(2, least(greatest(s.failures, 1) - 1, 16)), 4 * 3600) end))
     and (p_trigger = 'now' or s.last_status is distinct from 'failed' or s.last_error_kind is distinct from 'bad_key')
  returning s.run_id into v_run;
  return v_run;
end $$;
comment on function appointment_sync_claim(text, int, int, int) is
  'Takes the one-run-at-a-time lock for an automatic update: a run id, or null (off, running, fresh enough, or just failed: a run that starts on its own waits longer after each failure in a row, up to 4 hours, and never retries a key ServiceMinder refused). Server only.';
revoke all on function appointment_sync_claim(text, int, int, int) from public, anon, authenticated;
grant execute on function appointment_sync_claim(text, int, int, int) to service_role;

create or replace function appointment_sync_finish(p_run uuid, p_result jsonb)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_status text := p_result->>'status';
  -- No counts (a run that read nothing sends JSON null): none.
  v_counts jsonb := case when p_result->'counts' is null or jsonb_typeof(p_result->'counts') = 'null' then '{}' else p_result->'counts' end;
  v_choice jsonb := p_result->'needs_choice';
  v_trigger text;
begin
  if p_result is null or jsonb_typeof(p_result) <> 'object' or v_status is null or v_status not in ('ok', 'partial', 'failed') then
    raise exception 'the result must say ok, partial or failed' using errcode = '22023';
  end if;
  if jsonb_typeof(v_counts) <> 'object' then raise exception 'counts must be an object' using errcode = '22023'; end if;
  update appointment_sync_state
     set running_since = null, run_id = null, last_finished_at = now(),
         last_success_at = case when v_status in ('ok', 'partial') then now() else last_success_at end,
         failures = case when v_status = 'failed' then failures + 1 else 0 end,
         last_status = v_status, last_via = p_result->>'via', last_complete = (p_result->>'complete')::boolean,
         last_counts = v_counts, last_error_kind = p_result->>'error_kind', last_error = left(p_result->>'error', 1000),
         -- A run that read nothing keeps the names still waiting for a choice.
         needs_choice = case when jsonb_typeof(v_choice) = 'object' then v_choice else needs_choice end,
         last_import_id = coalesce((p_result->>'import_id')::uuid, last_import_id),
         pending_download = case when jsonb_typeof(p_result->'pending_download') = 'object' then p_result->'pending_download' end,
         -- The download's columns were not known (the appointment list answered the test): the first
         -- run that read the download and worked keeps them, so a later download that loses one stops.
         expected_columns = case when expected_columns is null and auto_sync and v_status <> 'failed'
                                      and jsonb_typeof(p_result->'download_columns') = 'array'
                                 then array(select jsonb_array_elements_text(p_result->'download_columns'))
                                 else expected_columns end,
         updated_at = now()
   where source = 'serviceminder' and run_id = p_run
  returning last_trigger into v_trigger;
  if not found then return false; end if;
  -- Counts only: never a name, a customer, the key or the error's words.
  perform log_event('appointments.sync', 'appointment_sync_state', 'serviceminder', jsonb_build_object(
    'trigger', v_trigger, 'status', v_status, 'via', p_result->>'via', 'complete', (p_result->>'complete')::boolean,
    'row_count', (v_counts->>'row_count')::int, 'added', (v_counts->>'added')::int, 'updated', (v_counts->>'updated')::int,
    'unchanged', (v_counts->>'unchanged')::int, 'removed', (v_counts->>'removed')::int, 'held', (v_counts->>'held')::int,
    'cancelled', (v_counts->>'cancelled')::int,
    'problems', (v_counts->>'problems')::int,
    'needs_choice', case when jsonb_typeof(v_choice) = 'object'
                         then coalesce(jsonb_array_length(case when jsonb_typeof(v_choice->'services') = 'array' then v_choice->'services' end), 0)
                            + coalesce(jsonb_array_length(case when jsonb_typeof(v_choice->'people') = 'array' then v_choice->'people' end), 0) end,
    'error_kind', p_result->>'error_kind'));
  return true;
end $$;
comment on function appointment_sync_finish(uuid, jsonb) is
  'Records an automatic update (only the run holding the lock) and frees the lock; audited with counts only. With no columns expected yet, keeps the download columns a run that worked sends. Server only.';
revoke all on function appointment_sync_finish(uuid, jsonb) from public, anon, authenticated;
grant execute on function appointment_sync_finish(uuid, jsonb) to service_role;

-- -----------------------------------------------------------------------------
-- The import for an update. Complete data: appointments_apply_import itself. Data not known to be
-- complete: the import with its days moved to one on which this source has no booked appointment
-- (looked for under the import's own lock, so none can be added meanwhile), so it adds and changes
-- what it was given and can mark nothing removed. The import row says so in its name.
-- p_hold says what the update leaves as it is, whatever the data says (every key optional):
--   as_of: when the data was asked for (ServiceMinder's copy is no older). An appointment changed in
--          Koala after it (by a manual import or another update, from newer data) is left as it is:
--          its row in the data is not applied, a removed one is not booked again, and complete data
--          does not mark it removed. So data kept from an earlier run (a download ServiceMinder was
--          still preparing) never takes a booking back to an older time or removes one booked since.
--   fields: the import's fields the data does not carry (ServiceMinder's appointment list has none of
--          the business's own questions, maybe no notes): an appointment already stored keeps its own
--          values for them; a new one has what the data says.
--   keep:   Ids of rows the data has but that could not be read (a start that is not a date and
--          time, a comma out of place): complete data does not mark those appointments removed.
--   from_id, to_id: complete data for part of ServiceMinder's download only (its pages go in Id
--          order): the Ids it holds, both ends included (to_id null: no end). An appointment whose
--          Id is outside them, or not a number, is not marked removed.
--   keep_removed: the data cannot tell a cancelled appointment (the appointment list, without the
--          status column the update was turned on with): an appointment marked removed stays removed
--          and as it is, whatever the data says (held).
-- The answer adds held: how many appointments were left as they are (not counted as unchanged; the
-- import row counts the data's own rows).
-- -----------------------------------------------------------------------------
-- An earlier draft of this function had no p_hold (never released): one function only.
drop function if exists appointments_apply_sync(jsonb, jsonb, boolean);
create or replace function appointments_apply_sync(p_import jsonb, p_rows jsonb, p_complete boolean, p_hold jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_source text; v_tz text; v_day date := date '2000-01-01'; v_name text; v_res jsonb;
  v_hold jsonb := coalesce(p_hold, '{}'); v_as_of timestamptz; v_from timestamptz; v_to timestamptz; v_fields text[]; v_keep text[];
  v_from_id numeric; v_to_id numeric; v_part boolean; v_keep_removed boolean;
  v_rows jsonb; v_more jsonb; v_listed text[]; v_as_is int := 0; v_left_out int := 0; v_n int;
  -- The import's fields an update may keep as stored (not the key, the service, its kind or the start).
  c_fields constant text[] := array['external_contact_id', 'duration_minutes', 'duration_text', 'timeframe', 'customer_name',
    'email', 'phone', 'street', 'street2', 'city', 'state', 'zip', 'parts', 'crew_parts', 'agent_name', 'additional_agents',
    'assigned_profile_id', 'crew_id', 'notes', 'flash_message', 'constraints_text', 'custom_fields'];
begin
  if p_complete is null then raise exception 'say whether the data is complete' using errcode = '22023'; end if;
  if p_import is null or jsonb_typeof(p_import) <> 'object' then
    raise exception 'the import must be an object' using errcode = '22023';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'the rows must be an array' using errcode = '22023';
  end if;
  if jsonb_typeof(v_hold) <> 'object' then raise exception 'what is held must be an object' using errcode = '22023'; end if;
  v_source := p_import->>'source';
  v_tz := nullif(btrim(p_import->>'tz'), '');
  if v_source is null or v_source !~ '^[a-z][a-z0-9_.-]{0,39}$' or v_tz is null then
    raise exception 'the import needs its source and the business time zone (tz)' using errcode = '22023';
  end if;
  begin
    v_as_of := (v_hold->>'as_of')::timestamptz;
    v_fields := array(select jsonb_array_elements_text(coalesce(v_hold->'fields', '[]')));
    v_keep := array(select btrim(k) from jsonb_array_elements_text(coalesce(v_hold->'keep', '[]')) k where btrim(k) <> '');
    v_from_id := (v_hold->>'from_id')::numeric;
    v_to_id := (v_hold->>'to_id')::numeric;
    v_keep_removed := coalesce((v_hold->>'keep_removed')::boolean, false);
    v_from := (p_import->>'window_start')::date::timestamp at time zone v_tz;
    v_to := ((p_import->>'window_end')::date + 1)::timestamp at time zone v_tz;
  exception when data_exception then
    raise exception 'bad update: % (the window''s days are YYYY-MM-DD, tz an IANA time zone, as_of a time, fields and keep lists, from_id and to_id numbers, keep_removed true or false)', sqlerrm using errcode = '22023';
  end;
  v_part := v_from_id is not null or v_to_id is not null;
  if coalesce(v_from_id, 0) < 0 or coalesce(v_to_id, coalesce(v_from_id, 0)) < coalesce(v_from_id, 0) then
    raise exception 'the Ids the data holds run from from_id up to to_id' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(v_fields) f where f is null or f <> all (c_fields)) then
    raise exception 'an update keeps as stored only the import''s own fields: %', array_to_string(v_fields, ', ') using errcode = '22023';
  end if;

  -- The import's own lock, for the whole update (the import takes it again: an advisory lock held by
  -- this transaction is granted again), so nothing changes between the look below and the import.
  perform pg_advisory_xact_lock(hashtext('appointments_apply_import:' || v_source));

  -- The data's rows, in their order. One changed since as_of is held: listed as Koala has it when it
  -- is booked (so the import leaves it unchanged and cannot mark it removed), left out when removed;
  -- with keep_removed, any removed one is left out (it stays removed). Any other already stored keeps
  -- its own values for the fields the data does not carry.
  if v_as_of is null and cardinality(v_fields) = 0 and not v_keep_removed then
    v_rows := p_rows;
  else
    select coalesce(jsonb_agg(case when a.id is null then x.e
                                   when a.updated_at > v_as_of then to_jsonb(a)
                                   when cardinality(v_fields) > 0 then x.e || (select jsonb_object_agg(f, to_jsonb(a)->f) from unnest(v_fields) f)
                                   else x.e end order by x.i)
                      filter (where a.id is null
                                 or ((v_as_of is null or a.updated_at <= v_as_of or a.status = 'scheduled')
                                     and not (v_keep_removed and a.status = 'removed'))), '[]'),
           count(*) filter (where a.updated_at > v_as_of and a.status = 'scheduled'),
           count(*) filter (where a.status <> 'scheduled' and (a.updated_at > v_as_of or v_keep_removed))
      into v_rows, v_as_is, v_left_out
      from jsonb_array_elements(p_rows) with ordinality x(e, i)
      left join appointments a on a.source = v_source and a.external_id = btrim(x.e->>'external_id');
  end if;

  -- Complete data: a booked appointment on its days that it does not list, but that is held (changed
  -- since as_of, a row of the data that could not be read, or an Id outside the part of the download
  -- the data is), is listed as Koala has it too (so it is not marked removed).
  if p_complete and (v_as_of is not null or cardinality(v_keep) > 0 or v_part) then
    v_listed := array(select btrim(x.e->>'external_id') from jsonb_array_elements(v_rows) x(e) where x.e->>'external_id' is not null);
    select coalesce(jsonb_agg(to_jsonb(a) order by a.starts_at, a.external_id), '[]'), count(*) into v_more, v_n
      from appointments a
     where a.source = v_source and a.status = 'scheduled' and a.starts_at >= v_from and a.starts_at < v_to
       and (a.updated_at > v_as_of or a.external_id = any (v_keep)
            or (v_part and not coalesce(case when a.external_id ~ '^\d{1,30}$'
                                             then a.external_id::numeric between coalesce(v_from_id, 0) and coalesce(v_to_id, a.external_id::numeric) end, false)))
       and a.external_id not in (select l from unnest(v_listed) l);
    v_rows := v_rows || v_more;
    v_as_is := v_as_is + v_n;
  end if;

  if p_complete then
    v_res := appointments_apply_import(p_import, v_rows) || '{"complete": true}';
  else
    begin
      while exists (select 1 from appointments a where a.source = v_source and a.status = 'scheduled'
                      and a.starts_at >= v_day::timestamp at time zone v_tz and a.starts_at < (v_day + 1)::timestamp at time zone v_tz) loop
        v_day := v_day + 1;
      end loop;
    exception when data_exception then
      raise exception 'bad import: % (tz is an IANA time zone)', sqlerrm using errcode = '22023';
    end;
    v_name := left(coalesce(nullif(btrim(p_import->>'filename'), ''), 'Automatic update') || ' (adds and changes only)', 255);
    v_res := appointments_apply_import(
      p_import || jsonb_build_object('filename', v_name, 'window_start', v_day, 'window_end', v_day), v_rows);
    if (v_res->>'removed')::int <> 0 then
      raise exception 'an update whose data is not complete would have marked appointments removed' using errcode = 'P0001';
    end if;
    v_res := v_res || '{"complete": false}';
  end if;

  -- What was held is not the data's: the import row counts the data's own rows, and held ones are
  -- not counted as unchanged.
  if v_as_is + v_left_out > 0 then
    update appointment_imports set row_count = jsonb_array_length(p_rows), unchanged = unchanged - v_as_is
     where id = (v_res->>'import_id')::uuid;
    v_res := v_res || jsonb_build_object('unchanged', (v_res->>'unchanged')::int - v_as_is);
  end if;
  return v_res || jsonb_build_object('held', v_as_is + v_left_out);
end $$;
comment on function appointments_apply_sync(jsonb, jsonb, boolean, jsonb) is
  'appointments_apply_import for an automatic update: complete data marks the window''s missing appointments removed; data not known to be complete only adds and changes; p_hold.as_of leaves alone what changed after the data was asked for, p_hold.fields keeps the stored values of fields the data does not carry, p_hold.keep never removes the appointments whose rows could not be read, p_hold.from_id/to_id limit removal to the Ids of the part of the download read, p_hold.keep_removed never books a removed appointment again. Server only.';
revoke all on function appointments_apply_sync(jsonb, jsonb, boolean, jsonb) from public, anon, authenticated;
grant execute on function appointments_apply_sync(jsonb, jsonb, boolean, jsonb) to service_role;

-- -----------------------------------------------------------------------------
-- One lock order for booked jobs. Every update is an import, and its trigger
-- (tg_appointments_booked_job) takes the booked jobs lock, then the rows of the jobs it changes.
-- crew_set_job_status (20261205000001_booked_jobs.sql) took the job's row first and the lock after
-- (on Complete, Cancel or Undo start, when a booking moves to a job of its own or two jobs become
-- one). A crew tapping Complete while an update changed that job's booking could then deadlock:
-- Postgres stopped one of the two (the tap, or the update). Updates run on their own many times a
-- day (an app opening, the nightly run, Sync now), so this takes the lock first. The function is
-- the booked jobs migration's, word for word, with that one statement added.
-- -----------------------------------------------------------------------------
create or replace function crew_set_job_status(p_job_id uuid, p_status job_status)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v jobs;
begin
  -- The booked jobs lock first, then the job's row: the order the import's trigger takes them in.
  if schedule_follows_serviceminder() then
    perform pg_advisory_xact_lock(hashtext('koala.booked_jobs'));
  end if;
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

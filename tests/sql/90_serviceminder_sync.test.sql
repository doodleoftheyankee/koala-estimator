-- ServiceMinder automatic updates (20261206000001_serviceminder_sync.sql): the API key is stored
-- sealed (the app encrypts it; the database never sees it in the clear) in a table no signed-in user
-- and not the public can read or write, not even the owner; the owner saves, replaces and
-- disconnects it through functions that check the role and audit the change without the key; owner
-- and office read the sync's status, estimators, crews and the public nothing; nobody signed in
-- writes the status; automatic updates turn on only after a test with the current key; one run at a
-- time (the lock row), a fresh sync is not run again, a failure is not retried at once, a stale lock
-- is taken over; each finished run is audited with counts only; an update whose data is not known to
-- be complete adds and changes but marks nothing removed, a complete one is exactly the import; no
-- quote changes (md5 of every quotes row); running the migration twice changes nothing.
-- Made-up people and places only. Runs after the earlier test files, so every id here is new.

\set owner  '00000000-0000-0000-0000-0000000009a1'
\set office '00000000-0000-0000-0000-0000000009a2'
\set est    '00000000-0000-0000-0000-0000000009a3'
\set crew   '00000000-0000-0000-0000-0000000009a4'

-- The hard rule: a quote that was sent or signed never changes. Every quotes row, before anything here.
select set_config('sm.quotes_before', (select coalesce(string_agg(md5(q::text), ',' order by q.id), '') from quotes q), false);
do $$ begin
  assert (select count(*) from quotes where status in ('sent', 'signed')) > 0, 'earlier test files left sent and signed quotes to watch';
end $$;

insert into auth.users (id) values (:'owner'), (:'office'), (:'est'), (:'crew');
insert into profiles (id, role, full_name) values
  (:'owner', 'owner', 'Owner SM'), (:'office', 'office', 'Office SM'), (:'est', 'estimator', 'Estimator SM'), (:'crew', 'crew', 'Crew SM');

-- ---------------------------------------------------------------------------
-- Structure and grants
-- ---------------------------------------------------------------------------
do $$
declare p text; f text;
begin
  assert (select relrowsecurity from pg_class where oid = 'public.serviceminder_connection'::regclass), 'RLS is on for the connection';
  assert (select relrowsecurity from pg_class where oid = 'public.appointment_sync_state'::regclass), 'RLS is on for the sync state';
  assert (select count(*) from pg_policies where schemaname = 'public' and tablename = 'serviceminder_connection') = 0,
    'the connection has no policy: no signed-in user reads a row of it, whatever is granted';
  foreach p in array array['select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger'] loop
    assert not has_table_privilege('anon', 'public.serviceminder_connection', p), format('the public has no %s on the connection', p);
    assert not has_table_privilege('authenticated', 'public.serviceminder_connection', p), format('signed-in users have no %s on the connection', p);
    assert not has_table_privilege('anon', 'public.appointment_sync_state', p), format('the public has no %s on the sync state', p);
  end loop;
  assert not has_any_column_privilege('authenticated', 'public.serviceminder_connection', 'select'), 'not even one column of the connection';
  assert has_table_privilege('authenticated', 'public.appointment_sync_state', 'select'), 'signed-in users read the sync state (RLS decides who)';
  foreach p in array array['insert', 'update', 'delete', 'truncate'] loop
    assert not has_table_privilege('authenticated', 'public.appointment_sync_state', p), format('signed-in users have no %s on the sync state', p);
  end loop;
  foreach p in array array['select', 'insert', 'update', 'delete'] loop
    assert has_table_privilege('service_role', 'public.serviceminder_connection', p), format('the server can %s on the connection', p);
    assert has_table_privilege('service_role', 'public.appointment_sync_state', p), format('the server can %s on the sync state', p);
  end loop;

  foreach f in array array['appointment_sync_claim(text, integer, integer, integer)', 'appointment_sync_finish(uuid, jsonb)',
                           'appointment_sync_record_test(jsonb, timestamptz)', 'appointments_apply_sync(jsonb, jsonb, boolean, jsonb)'] loop
    assert not has_function_privilege('anon', f, 'execute'), format('the public cannot call %s', f);
    assert not has_function_privilege('authenticated', f, 'execute'), format('signed-in users cannot call %s (the server''s)', f);
    assert has_function_privilege('service_role', f, 'execute'), format('the server calls %s', f);
  end loop;
  foreach f in array array['serviceminder_save_connection(text, text, text)', 'serviceminder_disconnect()', 'appointment_sync_set_auto(boolean)'] loop
    assert not has_function_privilege('anon', f, 'execute'), format('the public cannot call %s', f);
    assert has_function_privilege('authenticated', f, 'execute'), format('signed-in users call %s (it checks for the owner)', f);
  end loop;
  assert (select bool_and(prosecdef) and count(*) = 7 from pg_proc where pronamespace = 'public'::regnamespace
            and proname in ('appointment_sync_claim', 'appointment_sync_finish', 'appointment_sync_record_test', 'appointments_apply_sync',
                            'serviceminder_save_connection', 'serviceminder_disconnect', 'appointment_sync_set_auto')),
    'the seven functions are security definer, one of each';
  assert (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'serviceminder_connection'
            and column_name ~ '(^api_key$|plain|secret)') = 0, 'no column holds the key in the clear';
  assert (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'appointment_sync_state'
            and column_name ~ '(key|sealed|user_id)') = 0, 'the status the office reads carries nothing of the key or the ServiceMinder user';
end $$;

do $$
declare s appointment_sync_state;
begin
  select * into s from appointment_sync_state;
  assert (select count(*) from appointment_sync_state) = 1 and s.source = 'serviceminder', 'one status row, for ServiceMinder';
  assert not s.connected and not s.auto_sync and s.running_since is null and s.last_success_at is null, 'not connected, automatic updates off, never run';
  assert (select count(*) from serviceminder_connection) = 0, 'no key saved';
end $$;

-- ---------------------------------------------------------------------------
-- Saving the connection: the owner only, sealed keys only, audited without the key
-- ---------------------------------------------------------------------------
set role anon;
do $$ begin
  begin
    perform serviceminder_save_connection('v1.aaaa.bbbb.cccc', 'WXYZ', '1001');
    assert false, 'the public saved a key';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', :'office', false);
do $$ begin
  begin
    perform serviceminder_save_connection('v1.aaaa.bbbb.cccc', 'WXYZ', '1001');
    assert false, 'the office saved a key';
  exception when sqlstate '42501' then null;
  end;
  begin
    perform serviceminder_disconnect();
    assert false, 'the office disconnected';
  exception when sqlstate '42501' then null;
  end;
  begin
    perform appointment_sync_set_auto(true);
    assert false, 'the office turned automatic updates on';
  exception when sqlstate '42501' then null;
  end;
end $$;
select set_config('request.jwt.claim.sub', :'est', false);
do $$ begin
  begin
    perform serviceminder_save_connection('v1.aaaa.bbbb.cccc', 'WXYZ', '1001');
    assert false, 'an estimator saved a key';
  exception when sqlstate '42501' then null;
  end;
end $$;
select set_config('request.jwt.claim.sub', :'crew', false);
do $$ begin
  begin
    perform serviceminder_save_connection('v1.aaaa.bbbb.cccc', 'WXYZ', '1001');
    assert false, 'a crew member saved a key';
  exception when sqlstate '42501' then null;
  end;
end $$;
select set_config('request.jwt.claim.sub', :'owner', false);
do $$ begin
  begin
    perform serviceminder_save_connection('sm-plain-key-1234', '1234', '1001');
    assert false, 'a key in the clear was stored';
  exception when sqlstate '22023' then null;
  end;
  begin
    perform serviceminder_save_connection('v1.aaaa.bbbb.cccc', 'WXYZ', '  ');
    assert false, 'a connection with no ServiceMinder user was stored';
  exception when sqlstate '22023' then null;
  end;
  begin
    perform serviceminder_save_connection('v1.aaaa.bbbb.cccc', 'TOO-LONG', '1001');
    assert false, 'more than the last 4 characters were stored';
  exception when sqlstate '22023' then null;
  end;
  begin
    perform appointment_sync_set_auto(true);
    assert false, 'automatic updates turned on with no key';
  exception when sqlstate '22023' then null;
  end;
end $$;
reset role;
do $$ begin
  assert (select count(*) from serviceminder_connection) = 0 and not (select connected from appointment_sync_state), 'nothing was saved';
end $$;

set role authenticated;
select set_config('request.jwt.claim.sub', :'owner', false);
select serviceminder_save_connection('v1.c2VhbGVkLWl2.c2VhbGVkLXRhZw.c2VhbGVkLWtleS1vbmU', 'K1AB', '1001');
-- Not even the owner reads it back: the key never comes back to any signed-in session.
do $$ begin
  begin
    perform 1 from serviceminder_connection;
    assert false, 'the owner read the stored key';
  exception when insufficient_privilege then null;
  end;
  begin
    update appointment_sync_state set auto_sync = true;
    assert false, 'the owner wrote the status directly';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
do $$
declare c serviceminder_connection; s appointment_sync_state;
begin
  select * into c from serviceminder_connection;
  select * into s from appointment_sync_state;
  assert c.api_key_sealed = 'v1.c2VhbGVkLWl2.c2VhbGVkLXRhZw.c2VhbGVkLWtleS1vbmU' and c.key_last4 = 'K1AB' and c.sm_user_id = '1001'
     and c.saved_by = '00000000-0000-0000-0000-0000000009a1', 'the sealed key, its last 4 characters, the user id and who saved it';
  assert s.connected and not s.auto_sync and s.connection_saved_at is not null and s.test_ok_at is null, 'connected, not yet tested, automatic updates still off';
  assert (select count(*) from audit_log where action = 'serviceminder.connect' and actor_id = '00000000-0000-0000-0000-0000000009a1'
            and context = '{"replaced": false}') = 1, 'the connection is audited with who saved it';
  assert (select count(*) from audit_log where (coalesce(context::text, '') || coalesce(after::text, '') || coalesce(before::text, ''))
            ~ '(c2VhbGVk|K1AB)') = 0, 'and the audit log has nothing of the key, not even its last 4 characters';
end $$;

-- ---------------------------------------------------------------------------
-- Who reads the status: owner and office; an estimator, a crew and the public nothing
-- ---------------------------------------------------------------------------
set role authenticated;
select set_config('request.jwt.claim.sub', :'owner', false);
do $$ begin assert (select count(*) from appointment_sync_state where connected) = 1, 'the owner reads the status'; end $$;
select set_config('request.jwt.claim.sub', :'office', false);
do $$ begin
  assert (select count(*) from appointment_sync_state where connected) = 1, 'the office reads the status';
  begin
    perform 1 from serviceminder_connection;
    assert false, 'the office read the stored key';
  exception when insufficient_privilege then null;
  end;
end $$;
select set_config('request.jwt.claim.sub', :'est', false);
do $$ begin assert (select count(*) from appointment_sync_state) = 0, 'an estimator reads no status'; end $$;
select set_config('request.jwt.claim.sub', :'crew', false);
do $$ begin assert (select count(*) from appointment_sync_state) = 0, 'a crew reads no status'; end $$;
reset role;
set role anon;
do $$ begin
  begin
    perform 1 from appointment_sync_state;
    assert false, 'the public read the status';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- ---------------------------------------------------------------------------
-- Turning automatic updates on: only after a test with the current key; a new key turns them off
-- ---------------------------------------------------------------------------
set role authenticated;
select set_config('request.jwt.claim.sub', :'owner', false);
do $$ begin
  begin
    perform appointment_sync_set_auto(true);
    assert false, 'automatic updates turned on before a test';
  exception when sqlstate '22023' then null;
  end;
end $$;
reset role;
set role service_role;
select appointment_sync_record_test('{"ok": false, "columns": []}', (select saved_at from serviceminder_connection));
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', :'owner', false);
do $$ begin
  begin
    perform appointment_sync_set_auto(true);
    assert false, 'automatic updates turned on after a failed test';
  exception when sqlstate '22023' then null;
  end;
end $$;
reset role;
set role service_role;
select appointment_sync_record_test('{"ok": true, "columns": ["Id", "Service", "ScheduledStart", "Notes", "Parts"]}', (select saved_at from serviceminder_connection));
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', :'owner', false);
select appointment_sync_set_auto(true);
reset role;
do $$
declare s appointment_sync_state;
begin
  select * into s from appointment_sync_state;
  assert s.auto_sync and s.auto_changed_by = '00000000-0000-0000-0000-0000000009a1' and s.auto_changed_at is not null, 'on, by the owner';
  assert s.expected_columns = array['Id', 'Service', 'ScheduledStart', 'Notes', 'Parts'], 'the columns the test saw are the ones later updates expect';
  assert (select count(*) from audit_log where action = 'serviceminder.auto_on' and actor_id = '00000000-0000-0000-0000-0000000009a1') = 1, 'audited';
end $$;

-- A new key: tested again before automatic updates run with it.
select set_config('sm.key1_saved', (select saved_at::text from serviceminder_connection), false);
set role authenticated;
select set_config('request.jwt.claim.sub', :'owner', false);
select serviceminder_save_connection('v1.bmV3LWl2.bmV3LXRhZw.bmV3LWtleQ', 'N2CD', '1002');
reset role;
do $$
declare s appointment_sync_state;
begin
  select * into s from appointment_sync_state;
  assert s.connected and not s.auto_sync and s.test_ok_at is null and s.expected_columns is null, 'a new key turns automatic updates off until it is tested';
  assert (select count(*) from serviceminder_connection) = 1 and (select key_last4 || sm_user_id from serviceminder_connection) = 'N2CD1002', 'one connection, the new one';
  assert (select count(*) from audit_log where action = 'serviceminder.connect' and context = '{"replaced": true}') = 1, 'audited as a replacement';
end $$;
-- A test of the old key that ends only now (it waited for ServiceMinder while the key was replaced in
-- another tab): it speaks for the key it tested, not the new one, so it is not recorded and automatic
-- updates still cannot be turned on with the untested key.
set role service_role;
select set_config('sm.late_ok', appointment_sync_record_test('{"ok": true, "columns": ["Id", "Service", "ScheduledStart", "Notes"]}',
                                                              current_setting('sm.key1_saved')::timestamptz)::text, false);
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', :'owner', false);
do $$ begin
  assert current_setting('sm.late_ok') = 'false', 'the old key''s test is not recorded';
  assert (select test_ok_at is null and test_columns is null from appointment_sync_state), 'the new key is still untested';
  begin
    perform appointment_sync_set_auto(true);
    assert false, 'automatic updates turned on with a key no test has tried';
  exception when sqlstate '22023' then null;
  end;
end $$;
reset role;
set role service_role;
select set_config('sm.new_ok', appointment_sync_record_test('{"ok": true, "columns": ["Id", "Service", "ScheduledStart"]}',
                                                             (select saved_at from serviceminder_connection))::text, false);
-- An old failure that ends after the new key's test worked does not clear it either.
select set_config('sm.late_fail', appointment_sync_record_test('{"ok": false, "columns": []}', current_setting('sm.key1_saved')::timestamptz)::text, false);
-- Nor does a test of no key at all.
select set_config('sm.no_key', appointment_sync_record_test('{"ok": false, "columns": []}', null)::text, false);
reset role;
do $$ begin
  assert current_setting('sm.new_ok') = 'true', 'the new key''s own test is recorded';
  assert current_setting('sm.late_fail') = 'false' and current_setting('sm.no_key') = 'false', 'an old failure, or a test of no key, is not';
  assert (select test_ok_at is not null and test_columns = array['Id', 'Service', 'ScheduledStart'] from appointment_sync_state), 'the new key stays tested';
end $$;
set role authenticated;
select set_config('request.jwt.claim.sub', :'owner', false);
select appointment_sync_set_auto(true);
reset role;

-- ---------------------------------------------------------------------------
-- One run at a time
-- ---------------------------------------------------------------------------
set role service_role;
select set_config('sm.run1', appointment_sync_claim('open', 900, 300, 300)::text, false);
select set_config('sm.run2', coalesce(appointment_sync_claim('open', 900, 300, 300)::text, ''), false);
select set_config('sm.run3', coalesce(appointment_sync_claim('now', 0, 0, 300)::text, ''), false);
reset role;
do $$ begin
  assert current_setting('sm.run1') <> '', 'the first claim gets the lock';
  assert current_setting('sm.run2') = '' and current_setting('sm.run3') = '', 'a second one, even Sync now, does not while it runs';
  assert (select running_since is not null and run_id::text = current_setting('sm.run1') and last_trigger = 'open' from appointment_sync_state), 'the lock row says who runs';
end $$;
set role service_role;
select set_config('sm.wrong', appointment_sync_finish('00000000-0000-0000-0000-00000000ffff', '{"status": "ok"}')::text, false);
select set_config('sm.fin1', appointment_sync_finish(current_setting('sm.run1')::uuid, jsonb_build_object(
  'status', 'ok', 'via', 'download', 'complete', true, 'import_id', null,
  'counts', jsonb_build_object('row_count', 3, 'added', 1, 'updated', 1, 'unchanged', 1, 'removed', 0, 'held', 2, 'cancelled', 0, 'problems', 0),
  'needs_choice', jsonb_build_object('services', jsonb_build_array('Attic Check'), 'people', jsonb_build_array('Jordan Placeholder'))))::text, false);
reset role;
do $$
declare s appointment_sync_state;
begin
  assert current_setting('sm.wrong') = 'false', 'a run that does not hold the lock cannot finish';
  assert current_setting('sm.fin1') = 'true', 'the run that holds it finishes';
  select * into s from appointment_sync_state;
  assert s.running_since is null and s.run_id is null and s.last_success_at is not null and s.last_status = 'ok' and s.last_via = 'download',
    'the lock is free again and the run is recorded';
  assert s.last_counts = '{"row_count": 3, "added": 1, "updated": 1, "unchanged": 1, "removed": 0, "held": 2, "cancelled": 0, "problems": 0}', 'with its counts';
  assert s.needs_choice = '{"services": ["Attic Check"], "people": ["Jordan Placeholder"]}', 'and the names that need a choice';
  assert (select count(*) from audit_log where action = 'appointments.sync' and table_name = 'appointment_sync_state') = 1, 'one audited run';
  assert (select context from audit_log where action = 'appointments.sync') =
         '{"trigger": "open", "status": "ok", "via": "download", "complete": true, "row_count": 3, "added": 1, "updated": 1, "unchanged": 1,
           "removed": 0, "held": 2, "cancelled": 0, "problems": 0, "needs_choice": 2, "error_kind": null}'::jsonb,
    'audited with counts only: no name, no customer, no key';
end $$;

-- Fresh: the next open does not run it again; Sync now does.
set role service_role;
select set_config('sm.run4', coalesce(appointment_sync_claim('open', 900, 300, 300)::text, ''), false);
select set_config('sm.run5', coalesce(appointment_sync_claim('now', 0, 0, 300)::text, ''), false);
reset role;
do $$ begin
  assert current_setting('sm.run4') = '', 'updated less than 15 minutes ago: opening the app does not run it again';
  assert current_setting('sm.run5') <> '', 'Sync now does';
end $$;
-- A failure: recorded in plain words, the last success kept, not retried at once on the next open.
set role service_role;
-- Exactly what the app sends for a run that read nothing (lib/appointments/sync/run.ts SyncResult): JSON nulls.
select set_config('sm.fin5', appointment_sync_finish(current_setting('sm.run5')::uuid,
  '{"status": "failed", "via": null, "complete": null, "error_kind": "unavailable", "error": "ServiceMinder did not answer.",
    "counts": null, "needs_choice": null, "import_id": null, "pending_download": null}')::text, false);
update appointment_sync_state set last_success_at = now() - interval '1 hour';
select set_config('sm.run6', coalesce(appointment_sync_claim('open', 900, 300, 300)::text, ''), false);
update appointment_sync_state set last_finished_at = now() - interval '6 minutes';
select set_config('sm.run7', coalesce(appointment_sync_claim('open', 900, 300, 300)::text, ''), false);
reset role;
do $$
declare s appointment_sync_state;
begin
  select * into s from appointment_sync_state;
  assert current_setting('sm.fin5') = 'true', 'a failed run with no counts finishes';
  assert s.last_status = 'failed' and s.last_error_kind = 'unavailable' and s.last_error = 'ServiceMinder did not answer.', 'the failure is recorded in plain words';
  assert s.last_counts = '{}' and s.last_via is null and s.last_complete is null, 'with no counts and no source read';
  assert s.needs_choice = '{"services": ["Attic Check"], "people": ["Jordan Placeholder"]}', 'a run that read nothing keeps the names still waiting for a choice';
  assert current_setting('sm.run6') = '', 'just failed: not tried again at the next open';
  assert current_setting('sm.run7') <> '', 'five minutes later it is';
  assert (select context->>'error_kind' from audit_log where action = 'appointments.sync' order by id desc limit 1) = 'unavailable'
     and (select count(*) from audit_log where action = 'appointments.sync' and context::text ~ 'did not answer') = 0,
    'the audit has the kind of error, not the words';
end $$;
-- A run that died (its function was stopped): the lock is taken over once it is older than the lock time.
set role service_role;
select set_config('sm.run8', coalesce(appointment_sync_claim('now', 0, 0, 300)::text, ''), false);
update appointment_sync_state set running_since = now() - interval '6 minutes';
select set_config('sm.run9', coalesce(appointment_sync_claim('now', 0, 0, 300)::text, ''), false);
select set_config('sm.late', appointment_sync_finish(current_setting('sm.run7')::uuid, '{"status": "ok"}')::text, false);
select appointment_sync_finish(current_setting('sm.run9')::uuid, '{"status": "ok", "via": "download", "complete": true}');
reset role;
do $$ begin
  assert current_setting('sm.run8') = '' and current_setting('sm.run9') <> '', 'a stale lock is taken over';
  assert current_setting('sm.late') = 'false', 'and the run that lost it cannot finish over the new one';
end $$;

-- Failures in a row (ServiceMinder's API guidelines: back off on errors): an app opening waits 5 minutes
-- after the first, then 10, 20, 40 ... at most 4 hours. Sync now (someone asking: the app sends 60,
-- 60) waits only its own minute, after a failure or a success alike. The arguments are the app's
-- (lib/appointments/sync/claim.ts CLAIM).
set role service_role;
update appointment_sync_state set last_success_at = now() - interval '2 hours';
select set_config('sm.b1', appointment_sync_claim('now', 60, 60, 300)::text, false);
select appointment_sync_finish(current_setting('sm.b1')::uuid, '{"status": "failed", "error_kind": "unavailable", "error": "ServiceMinder did not answer."}');
select set_config('sm.b_floor', coalesce(appointment_sync_claim('now', 60, 60, 300)::text, ''), false);
update appointment_sync_state set last_finished_at = now() - interval '2 minutes';
select set_config('sm.b2', coalesce(appointment_sync_claim('now', 60, 60, 300)::text, ''), false);
select appointment_sync_finish(current_setting('sm.b2')::uuid, '{"status": "failed", "error_kind": "unavailable", "error": "ServiceMinder did not answer."}');
update appointment_sync_state set last_finished_at = now() - interval '2 minutes';
select set_config('sm.b3', coalesce(appointment_sync_claim('now', 60, 60, 300)::text, ''), false);
select appointment_sync_finish(current_setting('sm.b3')::uuid, '{"status": "failed", "error_kind": "unavailable", "error": "ServiceMinder did not answer."}');
-- Three in a row: an app opening waits 20 minutes.
update appointment_sync_state set last_finished_at = now() - interval '19 minutes';
select set_config('sm.b_open19', coalesce(appointment_sync_claim('open', 3600, 300, 300)::text, ''), false);
update appointment_sync_state set last_finished_at = now() - interval '21 minutes';
select set_config('sm.b_open21', coalesce(appointment_sync_claim('open', 3600, 300, 300)::text, ''), false);
select appointment_sync_finish(current_setting('sm.b_open21')::uuid, '{"status": "failed", "error_kind": "unavailable", "error": "ServiceMinder did not answer."}');
select set_config('sm.b_failures', (select failures::text from appointment_sync_state), false);
-- However many: at most 4 hours.
update appointment_sync_state set failures = 30, last_finished_at = now() - interval '3 hours 59 minutes';
select set_config('sm.b_cap_no', coalesce(appointment_sync_claim('open', 3600, 300, 300)::text, ''), false);
update appointment_sync_state set last_finished_at = now() - interval '4 hours 1 minute';
select set_config('sm.b_cap', coalesce(appointment_sync_claim('open', 3600, 300, 300)::text, ''), false);
select appointment_sync_finish(current_setting('sm.b_cap')::uuid, '{"status": "ok", "via": "download", "complete": true}');
-- A run that worked starts again from nothing; Sync now a moment after it waits its minute.
select set_config('sm.b_after', (select failures::text from appointment_sync_state), false);
select set_config('sm.b_now_after_ok', coalesce(appointment_sync_claim('now', 60, 60, 300)::text, ''), false);
reset role;
do $$ begin
  assert current_setting('sm.b_floor') = '', 'Sync now a moment after a failure: not yet';
  assert current_setting('sm.b2') <> '' and current_setting('sm.b3') <> '', 'a minute later it is, after any number of failures';
  assert current_setting('sm.b_open19') = '' and current_setting('sm.b_open21') <> '', 'three failures in a row: an app opening waits 20 minutes';
  assert current_setting('sm.b_failures') = '4', 'failures in a row are counted';
  assert current_setting('sm.b_cap_no') = '' and current_setting('sm.b_cap') <> '', 'at most 4 hours, however many';
  assert current_setting('sm.b_after') = '0', 'a run that worked starts again from nothing';
  assert current_setting('sm.b_now_after_ok') = '', 'and Sync now a moment after it does not run again';
end $$;

-- A key ServiceMinder refused is not tried again on its own (an app opening, the nightly run), however
-- long ago, until the owner replaces it; Sync now (someone asking) still tries the saved one.
set role service_role;
update appointment_sync_state set last_success_at = now() - interval '2 hours', last_finished_at = now() - interval '2 hours';
select set_config('sm.k1', appointment_sync_claim('now', 60, 60, 300)::text, false);
select appointment_sync_finish(current_setting('sm.k1')::uuid, '{"status": "failed", "error_kind": "bad_key", "error": "ServiceMinder did not accept the API key."}');
update appointment_sync_state set last_finished_at = now() - interval '2 days', last_success_at = now() - interval '2 days';
select set_config('sm.k_open', coalesce(appointment_sync_claim('open', 3600, 300, 300)::text, ''), false);
select set_config('sm.k_cron', coalesce(appointment_sync_claim('cron', 900, 0, 300)::text, ''), false);
select set_config('sm.k_now', coalesce(appointment_sync_claim('now', 60, 60, 300)::text, ''), false);
select appointment_sync_finish(current_setting('sm.k_now')::uuid, '{"status": "failed", "error_kind": "bad_key", "error": "ServiceMinder did not accept the API key."}');
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', :'owner', false);
select serviceminder_save_connection('v1.a2V5My1pdg.a2V5My10YWc.a2V5My1rZXk', 'K3EY', '1003');
reset role;
do $$ begin
  assert (select failures = 0 and last_error_kind is null from appointment_sync_state), 'a new key starts again from nothing';
end $$;
set role service_role;
select appointment_sync_record_test('{"ok": true, "columns": ["Id", "Service", "ScheduledStart", "Status"]}', (select saved_at from serviceminder_connection));
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', :'owner', false);
select appointment_sync_set_auto(true);
reset role;
set role service_role;
update appointment_sync_state set last_success_at = now() - interval '2 days', last_finished_at = now() - interval '2 days';
select set_config('sm.k_new', coalesce(appointment_sync_claim('open', 3600, 300, 300)::text, ''), false);
select appointment_sync_finish(current_setting('sm.k_new')::uuid, '{"status": "ok", "via": "download", "complete": true}');
reset role;
do $$ begin
  assert current_setting('sm.k_open') = '' and current_setting('sm.k_cron') = '', 'a refused key: no app opening and no nightly run tries it again, two days on';
  assert current_setting('sm.k_now') <> '', 'Sync now still tries it';
  assert current_setting('sm.k_new') <> '', 'the key replaced, tested and turned on: an app opening runs again';
end $$;
-- Automatic updates off, or disconnected: nothing runs.
set role authenticated;
select set_config('request.jwt.claim.sub', :'owner', false);
select appointment_sync_set_auto(false);
reset role;
set role service_role;
select set_config('sm.run10', coalesce(appointment_sync_claim('now', 0, 0, 300)::text, ''), false);
reset role;
do $$ begin
  assert current_setting('sm.run10') = '', 'with automatic updates off nothing runs, not even Sync now';
  assert (select count(*) from audit_log where action = 'serviceminder.auto_off') = 1, 'turning them off is audited';
end $$;

-- A test the appointment list answered (ServiceMinder's download was not ready): the download's
-- columns are not known, so none is kept. Turned on, the first update that reads the download keeps
-- its columns as the ones later updates expect; a failed run, or one that read the list, does not.
set role service_role;
select appointment_sync_record_test('{"ok": true, "columns": null}', (select saved_at from serviceminder_connection));
reset role;
do $$ begin
  assert (select test_ok_at is not null and test_columns is null from appointment_sync_state), 'the list''s test works, with no columns known';
end $$;
set role authenticated;
select set_config('request.jwt.claim.sub', :'owner', false);
select appointment_sync_set_auto(true);
reset role;
do $$ begin
  assert (select auto_sync and expected_columns is null from appointment_sync_state), 'on, with no columns to expect yet';
end $$;
set role service_role;
select set_config('sm.run12', appointment_sync_claim('now', 0, 0, 300)::text, false);
select appointment_sync_finish(current_setting('sm.run12')::uuid,
  '{"status": "failed", "error_kind": "unavailable", "error": "ServiceMinder did not answer.", "download_columns": ["Id", "Service"]}');
select set_config('sm.run13', appointment_sync_claim('now', 0, 0, 300)::text, false);
select appointment_sync_finish(current_setting('sm.run13')::uuid, '{"status": "ok", "via": "query", "complete": true, "download_columns": null}');
reset role;
do $$ begin
  assert (select expected_columns is null from appointment_sync_state), 'a failed run, or one that read the list, keeps no columns';
end $$;
set role service_role;
select set_config('sm.run14', appointment_sync_claim('now', 0, 0, 300)::text, false);
select appointment_sync_finish(current_setting('sm.run14')::uuid,
  '{"status": "ok", "via": "download", "complete": true, "download_columns": ["Id", "Service", "ScheduledStart", "Status", "Attic access"]}');
select set_config('sm.run15', appointment_sync_claim('now', 0, 0, 300)::text, false);
select appointment_sync_finish(current_setting('sm.run15')::uuid, '{"status": "ok", "via": "download", "complete": true, "download_columns": ["Id", "Service"]}');
reset role;
do $$ begin
  assert (select expected_columns = array['Id', 'Service', 'ScheduledStart', 'Status', 'Attic access'] from appointment_sync_state),
    'the first download''s columns are kept as the ones later updates expect, and a later run does not change them';
end $$;

-- ServiceMinder's download changed (columns_changed) while automatic updates are on: the owner tests
-- again, and Turn on again with this test (appointment_sync_set_auto(true) while on) makes that test's
-- columns the ones updates expect, without turning them off first. A failed test is none to turn on with.
set role service_role;
select set_config('sm.run16', appointment_sync_claim('now', 0, 0, 300)::text, false);
select appointment_sync_finish(current_setting('sm.run16')::uuid,
  '{"status": "failed", "via": "download", "error_kind": "columns_changed", "error": "ServiceMinder''s download has no Attic access column any more, so nothing was updated."}');
select appointment_sync_record_test('{"ok": false, "columns": []}', (select saved_at from serviceminder_connection));
reset role;
select set_config('sm.auto_on_before', (select count(*) from audit_log where action = 'serviceminder.auto_on')::text, false);
set role authenticated;
select set_config('request.jwt.claim.sub', :'owner', false);
do $$ begin
  begin
    perform appointment_sync_set_auto(true);
    assert false, 'turned on again with a failed test';
  exception when sqlstate '22023' then null;
  end;
end $$;
reset role;
do $$ begin
  assert (select auto_sync and expected_columns = array['Id', 'Service', 'ScheduledStart', 'Status', 'Attic access'] from appointment_sync_state),
    'a failed test changes nothing: still on, expecting the columns they were turned on with';
end $$;
set role service_role;
select appointment_sync_record_test('{"ok": true, "columns": ["Id", "Service", "ScheduledStart", "Status"]}', (select saved_at from serviceminder_connection));
reset role;
do $$ begin
  assert (select auto_sync and expected_columns = array['Id', 'Service', 'ScheduledStart', 'Status', 'Attic access'] from appointment_sync_state),
    'a good test alone changes what updates expect no more than it writes appointments';
end $$;
set role authenticated;
select set_config('request.jwt.claim.sub', :'owner', false);
select appointment_sync_set_auto(true);
reset role;
do $$ begin
  assert (select auto_sync and expected_columns = array['Id', 'Service', 'ScheduledStart', 'Status'] from appointment_sync_state),
    'turned on again with the new test: still on, and its columns are the ones updates expect';
  assert (select count(*) from audit_log where action = 'serviceminder.auto_on') = current_setting('sm.auto_on_before')::int + 1, 'audited as turning on';
end $$;
set role authenticated;
select set_config('request.jwt.claim.sub', :'owner', false);
select appointment_sync_set_auto(false);
reset role;

-- ---------------------------------------------------------------------------
-- Applying an update: complete data is exactly the import; data not known to be complete adds and
-- changes only
-- ---------------------------------------------------------------------------
create function pg_temp.sm_row(p_ext text, p_starts text, p_name text, p_notes text default null) returns jsonb
language sql as $$
  select jsonb_build_object(
    'external_id', p_ext, 'external_contact_id', 'C-' || p_ext, 'service', 'Evaluation', 'kind', 'estimate',
    'starts_at', p_starts, 'duration_minutes', 60, 'duration_text', '1 hour', 'timeframe', null,
    'customer_name', p_name, 'email', null, 'phone', '(555) 010-0190', 'street', '12 Example Rd', 'street2', null,
    'city', 'Testville', 'state', 'PA', 'zip', '19001', 'parts', '[]'::jsonb, 'crew_parts', '[]'::jsonb,
    'agent_name', null, 'additional_agents', '[]'::jsonb, 'assigned_profile_id', null,
    'crew_id', null, 'notes', p_notes, 'flash_message', null, 'constraints_text', null, 'custom_fields', '{}'::jsonb)
$$;
select set_config('sm.import', '{"source": "smsynctest", "filename": "ServiceMinder automatic update", "window_start": "2027-03-01", "window_end": "2027-03-31", "tz": "America/New_York"}', false);

set role authenticated;
select set_config('request.jwt.claim.sub', :'owner', false);
do $$ begin
  begin
    perform appointments_apply_sync(current_setting('sm.import')::jsonb, '[]', true);
    assert false, 'a signed-in user called the server''s update';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

set role service_role;
select set_config('sm.a1', appointments_apply_sync(current_setting('sm.import')::jsonb, jsonb_build_array(
  pg_temp.sm_row('S-1', '2027-03-02T14:00:00Z', 'Alex Sample'), pg_temp.sm_row('S-2', '2027-03-03T14:00:00Z', 'Sam Placeholder'),
  pg_temp.sm_row('S-3', '2027-03-04T14:00:00Z', 'Pat Example')), true)::text, false);
-- Not known to be complete: S-1 changed, S-4 new, S-2 and S-3 not in the data.
select set_config('sm.a2', appointments_apply_sync(current_setting('sm.import')::jsonb, jsonb_build_array(
  pg_temp.sm_row('S-1', '2027-03-02T15:00:00Z', 'Alex Sample'), pg_temp.sm_row('S-4', '2027-03-05T14:00:00Z', 'Drew Sample')), false)::text, false);
reset role;
do $$
declare r1 jsonb := current_setting('sm.a1')::jsonb; r2 jsonb := current_setting('sm.a2')::jsonb; i appointment_imports;
begin
  assert r1 - 'import_id' = '{"added": 3, "updated": 0, "unchanged": 0, "removed": 0, "complete": true, "held": 0}', 'the first update adds the three: ' || r1::text;
  assert r2 - 'import_id' = '{"added": 1, "updated": 1, "unchanged": 0, "removed": 0, "complete": false, "held": 0}', 'incomplete data adds and changes, removes nothing: ' || r2::text;
  assert (select string_agg(external_id || ':' || status, ',' order by external_id) from appointments where source = 'smsynctest') =
         'S-1:scheduled,S-2:scheduled,S-3:scheduled,S-4:scheduled', 'S-2 and S-3 stay booked';
  assert (select starts_at from appointments where source = 'smsynctest' and external_id = 'S-1') = '2027-03-02 15:00:00+00', 'S-1 moved';
  select * into i from appointment_imports where id = (r2->>'import_id')::uuid;
  assert i.filename = 'ServiceMinder automatic update (adds and changes only)' and i.row_count = 2 and i.removed = 0,
    'the import row says it only added and changed';
  assert not exists (select 1 from appointments a where a.source = 'smsynctest' and a.status = 'scheduled'
                       and (a.starts_at at time zone 'America/New_York')::date between i.window_start and i.window_end),
    'its days hold none of this source''s booked appointments (so the import could not mark one removed)';
end $$;
set role service_role;
-- Complete data without S-2: exactly the import, which marks S-2 removed (and leaves S-3, S-4 listed).
select set_config('sm.a3', appointments_apply_sync(current_setting('sm.import')::jsonb, jsonb_build_array(
  pg_temp.sm_row('S-1', '2027-03-02T15:00:00Z', 'Alex Sample'), pg_temp.sm_row('S-3', '2027-03-04T14:00:00Z', 'Pat Example'),
  pg_temp.sm_row('S-4', '2027-03-05T14:00:00Z', 'Drew Sample')), true)::text, false);
reset role;
do $$
declare r3 jsonb := current_setting('sm.a3')::jsonb;
begin
  assert r3 - 'import_id' = '{"added": 0, "updated": 0, "unchanged": 3, "removed": 1, "complete": true, "held": 0}', 'complete data removes what it no longer lists: ' || r3::text;
  assert (select status from appointments where source = 'smsynctest' and external_id = 'S-2') = 'removed', 'S-2 is removed';
  assert (select filename from appointment_imports where id = (r3->>'import_id')::uuid) = 'ServiceMinder automatic update', 'the import row keeps its name';
end $$;
-- ---------------------------------------------------------------------------
-- Data asked for before Koala had newer data (a download kept from an earlier run, while an update
-- read the appointment list or the office imported a file): an appointment changed since is left as
-- it is (not taken back to the older data, not marked removed, not booked again)
-- ---------------------------------------------------------------------------
select set_config('sm.asked', clock_timestamp()::text, false);
select pg_sleep(0.01);
set role service_role;
-- Newer data: S-3 moved to March 6, S-5 booked, S-4 cancelled.
select set_config('sm.a4', appointments_apply_sync(current_setting('sm.import')::jsonb, jsonb_build_array(
  pg_temp.sm_row('S-1', '2027-03-02T15:00:00Z', 'Alex Sample'), pg_temp.sm_row('S-3', '2027-03-06T14:00:00Z', 'Pat Example'),
  pg_temp.sm_row('S-5', '2027-03-07T14:00:00Z', 'Robin Example')), true)::text, false);
reset role;
select set_config('sm.newer', (select string_agg(external_id || ':' || status || ':' || content_hash || ':' || starts_at || ':' || updated_at, ',' order by external_id)
                                 from appointments where source = 'smsynctest'), false);
set role service_role;
-- The older data (asked for before the newer came in): S-3 still on March 4, S-4 still booked, no S-5.
select set_config('sm.a5', appointments_apply_sync(current_setting('sm.import')::jsonb, jsonb_build_array(
  pg_temp.sm_row('S-1', '2027-03-02T15:00:00Z', 'Alex Sample'), pg_temp.sm_row('S-3', '2027-03-04T14:00:00Z', 'Pat Example'),
  pg_temp.sm_row('S-4', '2027-03-05T14:00:00Z', 'Drew Sample')), true, jsonb_build_object('as_of', current_setting('sm.asked')))::text, false);
-- The same older data, not known to be complete.
select set_config('sm.a6', appointments_apply_sync(current_setting('sm.import')::jsonb, jsonb_build_array(
  pg_temp.sm_row('S-3', '2027-03-04T14:00:00Z', 'Pat Example'), pg_temp.sm_row('S-4', '2027-03-05T14:00:00Z', 'Drew Sample')), false,
  jsonb_build_object('as_of', current_setting('sm.asked')))::text, false);
reset role;
do $$
declare r4 jsonb := current_setting('sm.a4')::jsonb; r5 jsonb := current_setting('sm.a5')::jsonb; r6 jsonb := current_setting('sm.a6')::jsonb; i appointment_imports;
begin
  assert r4 - 'import_id' = '{"added": 1, "updated": 1, "unchanged": 1, "removed": 1, "complete": true, "held": 0}', 'the newer data: ' || r4::text;
  assert r5 - 'import_id' = '{"added": 0, "updated": 0, "unchanged": 1, "removed": 0, "complete": true, "held": 3}', 'the older data changes nothing newer: ' || r5::text;
  assert r6 - 'import_id' = '{"added": 0, "updated": 0, "unchanged": 0, "removed": 0, "complete": false, "held": 2}', 'not complete, the same: ' || r6::text;
  assert (select string_agg(external_id || ':' || status || ':' || content_hash || ':' || starts_at || ':' || updated_at, ',' order by external_id)
            from appointments where source = 'smsynctest') = current_setting('sm.newer'),
    'every appointment is exactly as the newer data left it: S-3 on March 6, S-4 removed, S-5 booked';
  select * into i from appointment_imports where id = (r5->>'import_id')::uuid;
  assert i.row_count = 3 and i.unchanged = 1 and i.removed = 0 and i.window_start = '2027-03-01',
    'its import row counts the data''s 3 rows, 1 of them unchanged';
end $$;

-- ---------------------------------------------------------------------------
-- Data that does not carry some fields (ServiceMinder's appointment list: none of the business's own
-- questions, maybe no notes): an appointment already stored keeps its own values for them, and a new
-- one has what the data says
-- ---------------------------------------------------------------------------
set role service_role;
-- A download brought S-1's notes and the business's own question.
select set_config('sm.a7', appointments_apply_sync(current_setting('sm.import')::jsonb, jsonb_build_array(
  pg_temp.sm_row('S-1', '2027-03-02T15:00:00Z', 'Alex Sample', 'Side gate, dog in yard') || '{"custom_fields": {"Attic access": "Attic hatch in closet"}}'),
  false)::text, false);
-- The list: S-1 moved to 4 PM, with no notes and no questions; S-6 new.
select set_config('sm.a8', appointments_apply_sync(current_setting('sm.import')::jsonb, jsonb_build_array(
  pg_temp.sm_row('S-1', '2027-03-02T16:00:00Z', 'Alex Sample'), pg_temp.sm_row('S-6', '2027-03-08T14:00:00Z', 'Sam Placeholder')),
  false, '{"fields": ["notes", "custom_fields"]}')::text, false);
-- The list again, nothing new: unchanged.
select set_config('sm.a9', appointments_apply_sync(current_setting('sm.import')::jsonb, jsonb_build_array(
  pg_temp.sm_row('S-1', '2027-03-02T16:00:00Z', 'Alex Sample')), false, '{"fields": ["notes", "custom_fields"]}')::text, false);
reset role;
do $$
declare r7 jsonb := current_setting('sm.a7')::jsonb; r8 jsonb := current_setting('sm.a8')::jsonb; r9 jsonb := current_setting('sm.a9')::jsonb; a appointments;
begin
  assert r7 - 'import_id' = '{"added": 0, "updated": 1, "unchanged": 0, "removed": 0, "complete": false, "held": 0}', 'the download: ' || r7::text;
  assert r8 - 'import_id' = '{"added": 1, "updated": 1, "unchanged": 0, "removed": 0, "complete": false, "held": 0}', 'the list: ' || r8::text;
  assert r9 - 'import_id' = '{"added": 0, "updated": 0, "unchanged": 1, "removed": 0, "complete": false, "held": 0}', 'the list again: ' || r9::text;
  select * into a from appointments where source = 'smsynctest' and external_id = 'S-1';
  assert a.starts_at = '2027-03-02 16:00:00+00', 'S-1 moved as the list says';
  assert a.notes = 'Side gate, dog in yard' and a.custom_fields = '{"Attic access": "Attic hatch in closet"}', 'and kept its notes and its answer';
  select * into a from appointments where source = 'smsynctest' and external_id = 'S-6';
  assert a.status = 'scheduled' and a.notes is null and a.custom_fields = '{}', 'S-6 is new, as the list has it';
end $$;

-- ---------------------------------------------------------------------------
-- Complete data with a row that could not be read (its Id kept): that appointment is kept as it is,
-- never marked removed; without the Id kept, the same data marks it removed
-- ---------------------------------------------------------------------------
select set_config('sm.before_keep', (select string_agg(external_id || ':' || status || ':' || content_hash, ',' order by external_id) from appointments where source = 'smsynctest'), false);
set role service_role;
select set_config('sm.a10', appointments_apply_sync(current_setting('sm.import')::jsonb, jsonb_build_array(
  pg_temp.sm_row('S-1', '2027-03-02T16:00:00Z', 'Alex Sample', 'Side gate, dog in yard') || '{"custom_fields": {"Attic access": "Attic hatch in closet"}}',
  pg_temp.sm_row('S-3', '2027-03-06T14:00:00Z', 'Pat Example'), pg_temp.sm_row('S-5', '2027-03-07T14:00:00Z', 'Robin Example')),
  true, '{"keep": ["S-6", "S-1", "S-404"]}')::text, false);
reset role;
do $$
declare r jsonb := current_setting('sm.a10')::jsonb;
begin
  assert r - 'import_id' = '{"added": 0, "updated": 0, "unchanged": 3, "removed": 0, "complete": true, "held": 1}',
    'S-6 (not readable) is held, S-1 is in the data anyway, S-404 is not stored: ' || r::text;
  assert (select string_agg(external_id || ':' || status || ':' || content_hash, ',' order by external_id) from appointments where source = 'smsynctest')
         = current_setting('sm.before_keep'), 'nothing changed: S-6 is still booked as it was';
end $$;
set role service_role;
select set_config('sm.a11', appointments_apply_sync(current_setting('sm.import')::jsonb, jsonb_build_array(
  pg_temp.sm_row('S-1', '2027-03-02T16:00:00Z', 'Alex Sample', 'Side gate, dog in yard') || '{"custom_fields": {"Attic access": "Attic hatch in closet"}}',
  pg_temp.sm_row('S-3', '2027-03-06T14:00:00Z', 'Pat Example'), pg_temp.sm_row('S-5', '2027-03-07T14:00:00Z', 'Robin Example')),
  true)::text, false);
reset role;
do $$
declare r jsonb := current_setting('sm.a11')::jsonb;
begin
  assert r - 'import_id' = '{"added": 0, "updated": 0, "unchanged": 3, "removed": 1, "complete": true, "held": 0}', 'without it, S-6 is removed: ' || r::text;
  assert (select status from appointments where source = 'smsynctest' and external_id = 'S-6') = 'removed', 'S-6 removed';
end $$;

-- ---------------------------------------------------------------------------
-- Complete data for part of the download (its pages, in Id order): only an appointment whose Id is in
-- that range is marked removed; one outside it, or whose Id is not a number, is held
-- ---------------------------------------------------------------------------
set role service_role;
select set_config('sm.a12', appointments_apply_sync(current_setting('sm.import')::jsonb, jsonb_build_array(
  pg_temp.sm_row('7001', '2027-03-09T14:00:00Z', 'Lee Sample'), pg_temp.sm_row('7002', '2027-03-10T14:00:00Z', 'Kim Example'),
  pg_temp.sm_row('7003', '2027-03-11T14:00:00Z', 'Jo Placeholder'), pg_temp.sm_row('7004', '2027-03-12T14:00:00Z', 'Ash Sample')), false)::text, false);
-- Page 1 of the download (Ids up to 7003): it lists 7002 only.
select set_config('sm.a13', appointments_apply_sync(current_setting('sm.import')::jsonb, jsonb_build_array(
  pg_temp.sm_row('7002', '2027-03-10T14:00:00Z', 'Kim Example')), true, '{"from_id": 0, "to_id": 7003}')::text, false);
reset role;
do $$
declare r jsonb := current_setting('sm.a13')::jsonb;
begin
  assert r - 'import_id' = '{"added": 0, "updated": 0, "unchanged": 1, "removed": 2, "complete": true, "held": 4}',
    '7001 and 7003 removed; 7004 (a later page) and S-1, S-3, S-5 (not numbers) held: ' || r::text;
  assert (select string_agg(external_id || ':' || status, ',' order by external_id) from appointments where source = 'smsynctest' and external_id ~ '^\d+$')
         = '7001:removed,7002:scheduled,7003:removed,7004:scheduled', 'only the Ids page 1 holds were checked';
  assert (select count(*) from appointments where source = 'smsynctest' and external_id in ('S-1', 'S-3', 'S-5') and status = 'scheduled') = 3, 'S-1, S-3, S-5 stay booked';
end $$;
set role service_role;
-- The rest of the download (7004 on): it lists none of them now.
select set_config('sm.a14', appointments_apply_sync(current_setting('sm.import')::jsonb, '[]', true, '{"from_id": 7004, "to_id": null}')::text, false);
reset role;
do $$
declare r jsonb := current_setting('sm.a14')::jsonb;
begin
  assert r - 'import_id' = '{"added": 0, "updated": 0, "unchanged": 0, "removed": 1, "complete": true, "held": 4}', '7004 removed: ' || r::text;
  assert (select status from appointments where source = 'smsynctest' and external_id = '7004') = 'removed', '7004 removed';
  assert (select count(*) from appointments where source = 'smsynctest' and status = 'scheduled') = 4, '7002 and S-1, S-3, S-5 stay booked';
end $$;

-- ---------------------------------------------------------------------------
-- Data that cannot tell a cancelled appointment (the appointment list, without the status column the
-- update was turned on with): one marked removed stays removed, whatever the data says; the others
-- are applied as usual
-- ---------------------------------------------------------------------------
select set_config('sm.before_removed', (select string_agg(external_id || ':' || status || ':' || content_hash, ',' order by external_id) from appointments where source = 'smsynctest' and status = 'removed'), false);
set role service_role;
-- 7001 (removed) is listed again; 7002 (booked) moved an hour.
select set_config('sm.a15', appointments_apply_sync(current_setting('sm.import')::jsonb, jsonb_build_array(
  pg_temp.sm_row('7001', '2027-03-09T14:00:00Z', 'Lee Sample'), pg_temp.sm_row('7002', '2027-03-10T15:00:00Z', 'Kim Example')),
  false, '{"keep_removed": true}')::text, false);
reset role;
do $$
declare r jsonb := current_setting('sm.a15')::jsonb;
begin
  assert r - 'import_id' = '{"added": 0, "updated": 1, "unchanged": 0, "removed": 0, "complete": false, "held": 1}', '7001 held, 7002 moved: ' || r::text;
  assert (select string_agg(external_id || ':' || status || ':' || content_hash, ',' order by external_id) from appointments where source = 'smsynctest' and status = 'removed')
         = current_setting('sm.before_removed'), 'every removed appointment is still removed, as it was';
  assert (select starts_at from appointments where source = 'smsynctest' and external_id = '7002') = '2027-03-10 15:00:00+00', '7002 moved';
end $$;
set role service_role;
-- Without it, the same data books 7001 again (as the import does).
select set_config('sm.a16', appointments_apply_sync(current_setting('sm.import')::jsonb, jsonb_build_array(
  pg_temp.sm_row('7001', '2027-03-09T14:00:00Z', 'Lee Sample')), false)::text, false);
reset role;
do $$ begin
  assert (select status from appointments where source = 'smsynctest' and external_id = '7001') = 'scheduled', 'without keep_removed, 7001 is booked again';
end $$;

-- Bad input is refused as the import refuses it, and stores nothing.
set role service_role;
do $$ begin
  begin
    perform appointments_apply_sync(current_setting('sm.import')::jsonb, jsonb_build_array(pg_temp.sm_row('S-9', 'not a time', 'Lee Sample')), false);
    assert false, 'a row with no start was stored';
  exception when sqlstate '22023' then null;
  end;
  begin
    perform appointments_apply_sync(current_setting('sm.import')::jsonb, '[]', null);
    assert false, 'an update that does not say whether its data is complete ran';
  exception when sqlstate '22023' then null;
  end;
  begin
    perform appointments_apply_sync(current_setting('sm.import')::jsonb, '[]', true, '"hold everything"');
    assert false, 'a hold that is not an object was taken';
  exception when sqlstate '22023' then null;
  end;
  begin
    perform appointments_apply_sync(current_setting('sm.import')::jsonb, '[]', true, '{"as_of": "not a time"}');
    assert false, 'a hold with no time in as_of was taken';
  exception when sqlstate '22023' then null;
  end;
  begin
    perform appointments_apply_sync(current_setting('sm.import')::jsonb, '[]', true, '{"fields": ["notes", "status"]}');
    assert false, 'a hold that keeps a field the import does not fill (status) was taken';
  exception when sqlstate '22023' then null;
  end;
  begin
    perform appointments_apply_sync(current_setting('sm.import')::jsonb, '[]', true, '{"fields": "notes"}');
    assert false, 'fields that are not a list were taken';
  exception when sqlstate '22023' then null;
  end;
  begin
    perform appointments_apply_sync(current_setting('sm.import')::jsonb, '[]', true, '{"keep": {"S-1": true}}');
    assert false, 'Ids to keep that are not a list were taken';
  exception when sqlstate '22023' then null;
  end;
  begin
    perform appointments_apply_sync(current_setting('sm.import')::jsonb, '[]', true, '{"from_id": "page two"}');
    assert false, 'an Id range that is not numbers was taken';
  exception when sqlstate '22023' then null;
  end;
  begin
    perform appointments_apply_sync(current_setting('sm.import')::jsonb, '[]', true, '{"from_id": 9000, "to_id": 7000}');
    assert false, 'an Id range that ends before it starts was taken';
  exception when sqlstate '22023' then null;
  end;
  begin
    perform appointments_apply_sync(current_setting('sm.import')::jsonb, '[]', true, '{"keep_removed": "maybe"}');
    assert false, 'a keep_removed that is not yes or no was taken';
  exception when sqlstate '22023' then null;
  end;
end $$;
reset role;

-- ---------------------------------------------------------------------------
-- Disconnecting: the owner only; the key is gone and nothing runs
-- ---------------------------------------------------------------------------
set role authenticated;
select set_config('request.jwt.claim.sub', :'owner', false);
select appointment_sync_set_auto(true);
select serviceminder_disconnect();
reset role;
do $$
declare s appointment_sync_state;
begin
  select * into s from appointment_sync_state;
  assert (select count(*) from serviceminder_connection) = 0, 'the key is deleted';
  assert not s.connected and not s.auto_sync and s.test_ok_at is null and s.pending_download is null, 'not connected, automatic updates off';
  assert (select count(*) from audit_log where action = 'serviceminder.disconnect' and actor_id = '00000000-0000-0000-0000-0000000009a1') = 1, 'audited';
end $$;
set role service_role;
select set_config('sm.run11', coalesce(appointment_sync_claim('now', 0, 0, 300)::text, ''), false);
reset role;
do $$ begin assert current_setting('sm.run11') = '', 'disconnected: nothing runs'; end $$;

-- ---------------------------------------------------------------------------
-- Running the migration again changes nothing; no quote changed
-- ---------------------------------------------------------------------------
create function pg_temp.sm_state() returns text language sql as $$
  select concat_ws(' | ',
    (select string_agg(concat_ws(':', table_name, column_name, data_type, is_nullable, column_default), ',' order by table_name, ordinal_position)
       from information_schema.columns where table_schema = 'public' and table_name in ('serviceminder_connection', 'appointment_sync_state')),
    (select string_agg(conrelid::regclass || '.' || conname || ':' || pg_get_constraintdef(oid), ',' order by conrelid::regclass::text, conname)
       from pg_constraint where conrelid in ('public.serviceminder_connection'::regclass, 'public.appointment_sync_state'::regclass)),
    (select string_agg(relname || ':' || coalesce(array_to_string(relacl, ','), 'default') || ':' || relrowsecurity::text, ',' order by relname)
       from pg_class where relnamespace = 'public'::regnamespace and relname in ('serviceminder_connection', 'appointment_sync_state')),
    (select string_agg(concat_ws(':', tablename, policyname, cmd, qual, with_check), ',' order by tablename, policyname)
       from pg_policies where schemaname = 'public' and tablename in ('serviceminder_connection', 'appointment_sync_state')),
    (select string_agg(p.proname || ':' || md5(pg_get_functiondef(p.oid)) || ':' || coalesce(array_to_string(p.proacl, ','), 'default'), ',' order by p.proname)
       from pg_proc p where p.pronamespace = 'public'::regnamespace
        and p.proname in ('appointment_sync_claim', 'appointment_sync_finish', 'appointment_sync_record_test', 'appointments_apply_sync',
                          'serviceminder_save_connection', 'serviceminder_disconnect', 'appointment_sync_set_auto', 'appointments_apply_import')),
    (select string_agg(row_to_json(s)::text, ',') from appointment_sync_state s),
    (select count(*)::text from serviceminder_connection),
    (select count(*)::text from audit_log)
  )
$$;
select set_config('sm.before', pg_temp.sm_state(), false);
\ir ../../supabase/migrations/20261206000001_serviceminder_sync.sql
do $$ begin
  assert pg_temp.sm_state() = current_setting('sm.before'), 'running the migration again changes nothing (columns, constraints, grants, RLS, policies, functions, rows, audit log)';
  assert (select coalesce(string_agg(md5(q::text), ',' order by q.id), '') from quotes q) = current_setting('sm.quotes_before'),
    'no quote changed: md5 of every quotes row is as it was';
end $$;
\echo '  ok'

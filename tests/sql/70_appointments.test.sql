-- Booked appointments (20261201000001_appointments.sql): the public gets nothing; signed-in users
-- only read appointments (owner and office all, an estimator their own estimate visits, a crew
-- none) and cannot call the server's import; the owner and the office import through
-- import_appointments (recorded and audited); the same file twice changes nothing; a later file
-- marks what it no longer lists removed, only inside its window (business-local days) and only for
-- its own source, and a row listed again comes back; the visit's estimate survives every import;
-- link_appointment_estimate links only the caller's own estimate to a visit they may link; crews
-- read their own crew's scheduled installs through crew_appointment_view, never another crew's and
-- never a $ amount; the owner's and the office's mappings are theirs alone and audited; and running
-- the migration twice changes nothing. Made-up people, 555 numbers and fake streets only.
-- Runs after the earlier test files, so every id here is new.

\set owner  '00000000-0000-0000-0000-0000000007a1'
\set office '00000000-0000-0000-0000-0000000007a2'
\set est    '00000000-0000-0000-0000-0000000007a3'
\set est2   '00000000-0000-0000-0000-0000000007a4'
\set crewa  '00000000-0000-0000-0000-0000000007a5'
\set crewb  '00000000-0000-0000-0000-0000000007a6'
\set gone   '00000000-0000-0000-0000-0000000007a7'

insert into auth.users (id) values (:'owner'), (:'office'), (:'est'), (:'est2'), (:'crewa'), (:'crewb'), (:'gone');
insert into profiles (id, role, full_name) values
  (:'owner', 'owner', 'Owner AP'), (:'office', 'office', 'Office AP'), (:'est', 'estimator', 'Estimator AP'),
  (:'est2', 'estimator', 'Estimator Two AP'), (:'crewa', 'crew', 'Crew Lead AP-A'), (:'crewb', 'crew', 'Crew Lead AP-B'),
  (:'gone', 'estimator', 'Leaving AP');

insert into crews (id, name, size, blended_hourly_cost) values
  ('a7000000-0000-0000-0000-000000000001', 'Crew AP-A', 2, 35),
  ('a7000000-0000-0000-0000-000000000002', 'Crew AP-B', 2, 35);
insert into crew_members (crew_id, profile_id, is_lead) values
  ('a7000000-0000-0000-0000-000000000001', :'crewa', true),
  ('a7000000-0000-0000-0000-000000000002', :'crewb', true);

-- Estimates to link visits to: two of the estimator's, one of the second estimator's, one of the office's.
insert into customers (id, first_name, last_name) values
  ('b7000000-0000-0000-0000-000000000001', 'Pat', 'Example'),
  ('b7000000-0000-0000-0000-000000000002', 'Robin', 'Sample');
insert into properties (id, customer_id, street, city, zip) values
  ('b7000000-0000-0000-0000-000000000101', 'b7000000-0000-0000-0000-000000000001', '12 Sample St', 'Springfield', '62701'),
  ('b7000000-0000-0000-0000-000000000102', 'b7000000-0000-0000-0000-000000000002', '40 Test Ave', 'Springfield', '62702');
insert into estimates (id, customer_id, property_id, estimator_id, status, coefficient_set_id, pricing_snapshot, pricing_snapshot_hash)
select v.id::uuid, v.cust::uuid, v.prop::uuid, v.by::uuid, 'draft', (select id from coefficient_sets where status = 'active'), '{}', 'ap-' || v.n
  from (values ('c7000000-0000-0000-0000-000000000001', 'b7000000-0000-0000-0000-000000000001', 'b7000000-0000-0000-0000-000000000101', :'est', 1),
               ('c7000000-0000-0000-0000-000000000002', 'b7000000-0000-0000-0000-000000000001', 'b7000000-0000-0000-0000-000000000101', :'est', 2),
               ('c7000000-0000-0000-0000-000000000003', 'b7000000-0000-0000-0000-000000000002', 'b7000000-0000-0000-0000-000000000102', :'est2', 3),
               ('c7000000-0000-0000-0000-000000000004', 'b7000000-0000-0000-0000-000000000002', 'b7000000-0000-0000-0000-000000000102', :'office', 4)) v(id, cust, prop, by, n);

-- ---------------------------------------------------------------------------
-- Structure and grants: RLS on, the public has nothing, signed-in users cannot write appointments
-- or imports or call the server's import; the crew view is a read-only security barrier with no
-- money column
-- ---------------------------------------------------------------------------
do $$
declare t text; p text;
begin
  foreach t in array array['appointments', 'appointment_imports', 'appointment_service_kinds', 'appointment_people', 'appointment_hidden_parts'] loop
    assert (select relrowsecurity from pg_class where oid = ('public.' || t)::regclass), format('RLS is on for %s', t);
  end loop;
  foreach t in array array['appointments', 'appointment_imports', 'appointment_service_kinds', 'appointment_people', 'appointment_hidden_parts', 'crew_appointment_view'] loop
    foreach p in array array['select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger'] loop
      assert not has_table_privilege('anon', 'public.' || t, p), format('the public has no %s privilege on %s', p, t);
    end loop;
  end loop;
  foreach t in array array['appointments', 'appointment_imports'] loop
    assert has_table_privilege('authenticated', 'public.' || t, 'select'), format('signed-in users read %s (through RLS)', t);
    foreach p in array array['insert', 'update', 'delete', 'truncate'] loop
      assert not has_table_privilege('authenticated', 'public.' || t, p), format('signed-in users have no %s privilege on %s', p, t);
    end loop;
    foreach p in array array['select', 'insert', 'update', 'delete'] loop
      assert has_table_privilege('service_role', 'public.' || t, p), format('the server (service role) can %s on %s', p, t);
    end loop;
  end loop;
  foreach t in array array['appointment_service_kinds', 'appointment_people', 'appointment_hidden_parts'] loop
    foreach p in array array['select', 'insert', 'update', 'delete'] loop
      assert has_table_privilege('authenticated', 'public.' || t, p), format('signed-in users may %s on %s (RLS decides who)', p, t);
    end loop;
    assert not has_table_privilege('authenticated', 'public.' || t, 'truncate'), format('nobody signed in truncates %s', t);
    assert (select count(*) from pg_trigger where tgrelid = ('public.' || t)::regclass and not tgisinternal
              and tgfoid = 'public.tg_audit()'::regprocedure) = 1, format('every change to %s is audited', t);
  end loop;
  assert has_table_privilege('authenticated', 'public.crew_appointment_view', 'select'), 'signed-in users read the crew view';
  foreach p in array array['insert', 'update', 'delete', 'truncate'] loop
    assert not has_table_privilege('authenticated', 'public.crew_appointment_view', p), format('nobody signed in can %s through the crew view', p);
  end loop;

  assert not has_function_privilege('authenticated', 'appointments_apply_import(jsonb, jsonb)', 'execute'), 'signed-in users cannot call the server''s import';
  assert not has_function_privilege('anon', 'appointments_apply_import(jsonb, jsonb)', 'execute'), 'nor can the public';
  assert has_function_privilege('service_role', 'appointments_apply_import(jsonb, jsonb)', 'execute'), 'the server can';
  assert has_function_privilege('authenticated', 'import_appointments(jsonb, jsonb)', 'execute'), 'signed-in users call import_appointments (it checks the role)';
  assert not has_function_privilege('anon', 'import_appointments(jsonb, jsonb)', 'execute'), 'the public cannot';
  assert has_function_privilege('authenticated', 'link_appointment_estimate(uuid, uuid)', 'execute'), 'signed-in users call link_appointment_estimate';
  assert not has_function_privilege('anon', 'link_appointment_estimate(uuid, uuid)', 'execute'), 'the public cannot';
  foreach p in array array['appointment_crew_text(text)', 'appointment_crew_notes(text)'] loop
    assert not has_function_privilege('anon', p, 'execute'), format('the public cannot call %s', p);
    assert has_function_privilege('authenticated', p, 'execute'), format('signed-in users call %s (the crew view does)', p);
  end loop;
  assert not has_function_privilege('authenticated', 'appointment_content_hash(appointments)', 'execute')
     and not has_function_privilege('anon', 'appointment_content_hash(appointments)', 'execute'), 'the import''s hash is the server''s';
  assert (select count(*) from pg_proc where proname in ('appointment_crew_text', 'appointment_crew_notes', 'appointment_content_hash')
            and pronamespace = 'public'::regnamespace and not prosecdef) = 3, 'the stripper and hash helpers run as their caller';
  assert (select bool_and(prosecdef) from pg_proc where proname in ('appointments_apply_import', 'import_appointments', 'link_appointment_estimate')
            and pronamespace = 'public'::regnamespace), 'the three functions are security definer';
  assert (select count(*) from pg_proc where proname in ('appointments_apply_import', 'import_appointments', 'link_appointment_estimate')
            and pronamespace = 'public'::regnamespace) = 3, 'one of each';

  assert (select string_agg(column_name, ',' order by ordinal_position) from information_schema.columns
           where table_schema = 'public' and table_name = 'crew_appointment_view') =
         'appointment_id,starts_at,duration_minutes,duration_text,timeframe,service,customer_name,phone,street,street2,city,state,zip,'
         'crew_parts,notes,flash_message,custom_fields,crew_id,updated_at,job_id',
    'crew_appointment_view: the columns the crew app reads (job_id appended by the booked jobs migration)';
  assert (select reloptions from pg_class where oid = 'public.crew_appointment_view'::regclass) @> array['security_barrier=true'],
    'the crew view is a security barrier';
  assert (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'crew_appointment_view'
            and column_name ~ '(price|cost|margin|revenue|financ)') = 0, 'and has no money column';
  assert (select count(*) from information_schema.columns where table_schema = 'public'
            and table_name in ('appointments', 'appointment_imports') and column_name ~ '(price|cost|margin|revenue|financ)') = 0,
    'appointments carry no money column either';
  assert (select string_agg(pg_get_constraintdef(oid), ';') from pg_constraint
           where conrelid = 'public.appointments'::regclass and contype = 'u') = 'UNIQUE (source, external_id)', 'one row per source and id';
end $$;

-- ---------------------------------------------------------------------------
-- The file: nine appointments (built here, as the import page builds them from the CSV)
-- ---------------------------------------------------------------------------
create function pg_temp.ap_row(p_ext text, p_kind text, p_service text, p_starts text, p_name text,
                               p_assigned uuid, p_crew uuid, p_extra jsonb default '{}') returns jsonb
language sql as $$
  select jsonb_build_object(
    'external_id', p_ext, 'external_contact_id', 'C-' || p_ext, 'service', p_service, 'kind', p_kind,
    'starts_at', p_starts, 'duration_minutes', 90, 'duration_text', '1 hour 30 mins', 'timeframe', null,
    'customer_name', p_name, 'email', null, 'phone', '555-555-0100', 'street', '7 Fake Rd', 'street2', null,
    'city', 'Springfield', 'state', 'IL', 'zip', '62701', 'parts', '[]'::jsonb, 'crew_parts', '[]'::jsonb,
    'agent_name', 'Agent Example', 'additional_agents', '[]'::jsonb, 'assigned_profile_id', p_assigned,
    'crew_id', p_crew, 'notes', null, 'flash_message', null, 'constraints_text', null, 'custom_fields', '{}'::jsonb) || p_extra
$$;

select set_config('ap.file1', jsonb_build_array(
  -- The estimator's visit, the second estimator's visit.
  pg_temp.ap_row('SMT-1', 'estimate', 'Evaluation', '2026-12-02T14:00:00Z', 'Pat Example', :'est', null, '{"notes": "Ring twice."}'),
  pg_temp.ap_row('SMT-2', 'estimate', 'Evaluation', '2026-12-03T15:00:00Z', 'Robin Sample', :'est2', null),
  -- Crew A's install, with prices in its service, parts, notes, flash message, custom questions and
  -- answers, arrival window and length; amounts after two spaces or no-break spaces (text pasted
  -- from a web page) too.
  pg_temp.ap_row('SMT-3', 'install', 'Residential Retrofit $2,400', '2026-12-04T13:00:00Z', 'Casey Placeholder', null, 'a7000000-0000-0000-0000-000000000001',
    jsonb_build_object(
      'timeframe', '8-10 AM ($50 trip)',
      'duration_text', E'$45 1 day',
      'parts', jsonb_build_array('Closed Cell 2" LP', 'Closed Cell 2" LP', 'Sales', 'Utility Rebate'),
      'crew_parts', jsonb_build_array('Closed Cell 2" LP ×2', 'Vapor barrier ($120)', '$35', E'Ladder $  40'),
      'additional_agents', jsonb_build_array('Crew Lead AP-A'),
      'notes', E'Customer paid a $500 deposit (about $1,200 left).\nTotal 450.00\nGate code 4411.\nBalance due $  450 on completion.\nDeposit $  500 paid, $ 75 tip.',
      'flash_message', E'Collect $1,200 balance at the door, $  99 trip',
      'custom_fields', jsonb_build_object('Attic access', 'Hatch in closet ($50 fee)', 'Price quoted', '4000',
                                          'Deposit cost', '$100', 'Pets', 'Dog', 'Extra', '$75',
                                          'Paid the $99 inspection fee?', 'yes', E'Owes $  200', 'no'))),
  -- Crew B's install.
  pg_temp.ap_row('SMT-4', 'install', 'Residential Retrofit', '2026-12-04T13:00:00Z', 'Jamie Demo', null, 'a7000000-0000-0000-0000-000000000002',
    '{"crew_parts": ["Batts R-38"], "notes": "Crew B only"}'),
  -- Something else, assigned to the estimator (not an estimate visit: he does not see it).
  pg_temp.ap_row('SMT-5', 'other', 'Warranty visit', '2026-12-05T14:00:00Z', 'Alex Mock', :'est', null),
  -- Crew A's second install, inside the window.
  pg_temp.ap_row('SMT-6', 'install', 'Residential Retrofit', '2026-12-10T13:00:00Z', 'Morgan Fixture', null, 'a7000000-0000-0000-0000-000000000001',
    '{"notes": "Second install"}'),
  -- 11:30 PM on Dec 31 in the business zone (Jan 1 in UTC): the window's last day.
  pg_temp.ap_row('SMT-7', 'estimate', 'Evaluation', '2027-01-01T04:30:00Z', 'Late Example', :'est', null),
  -- 11:30 PM on Nov 30 in the business zone (Dec 1 in UTC): before the window.
  pg_temp.ap_row('SMT-8', 'estimate', 'Evaluation', '2026-12-01T04:30:00Z', 'Early Example', :'est', null),
  -- 12:30 AM on Jan 1 in the business zone: after the window.
  pg_temp.ap_row('SMT-9', 'estimate', 'Evaluation', '2027-01-01T05:30:00Z', 'New Year Example', :'est', null)
)::text, false);
select set_config('ap.import', jsonb_build_object('source', 'serviceminder', 'filename', '2026-December.csv',
  'window_start', '2026-12-01', 'window_end', '2026-12-31', 'tz', 'America/New_York',
  'problems', jsonb_build_array(jsonb_build_object('line', 11, 'message', 'No start time')))::text, false);

-- ---------------------------------------------------------------------------
-- Who may import: not the public, not an estimator or a crew, not even the owner through the
-- server's function; the office through import_appointments
-- ---------------------------------------------------------------------------
set role anon;
do $$ begin
  begin
    perform import_appointments(current_setting('ap.import')::jsonb, current_setting('ap.file1')::jsonb);
    assert false, 'the public imported';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', :'est', false);
do $$ begin
  begin
    perform import_appointments(current_setting('ap.import')::jsonb, current_setting('ap.file1')::jsonb);
    assert false, 'an estimator imported';
  exception when sqlstate '42501' then null;
  end;
end $$;
select set_config('request.jwt.claim.sub', :'crewa', false);
do $$ begin
  begin
    perform import_appointments(current_setting('ap.import')::jsonb, current_setting('ap.file1')::jsonb);
    assert false, 'a crew member imported';
  exception when sqlstate '42501' then null;
  end;
end $$;
select set_config('request.jwt.claim.sub', :'owner', false);
do $$ begin
  begin
    perform appointments_apply_import(current_setting('ap.import')::jsonb, current_setting('ap.file1')::jsonb);
    assert false, 'a signed-in user called the server''s import';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
do $$ begin
  assert (select count(*) from appointment_imports) = 0 and (select count(*) from appointments) = 0, 'nothing was imported';
end $$;

set role authenticated;
select set_config('request.jwt.claim.sub', :'office', false);
select set_config('ap.r1', import_appointments(current_setting('ap.import')::jsonb, current_setting('ap.file1')::jsonb)::text, false);
reset role;
do $$
declare r jsonb := current_setting('ap.r1')::jsonb; i appointment_imports;
begin
  assert r - 'import_id' = '{"added": 9, "updated": 0, "unchanged": 0, "removed": 0}', 'the first import adds all nine: ' || r::text;
  select * into i from appointment_imports where id = (r->>'import_id')::uuid;
  assert i.source = 'serviceminder' and i.filename = '2026-December.csv' and i.imported_by = '00000000-0000-0000-0000-0000000007a2'
     and i.window_start = '2026-12-01' and i.window_end = '2026-12-31' and i.row_count = 9
     and (i.added, i.updated, i.unchanged, i.removed) = (9, 0, 0, 0), 'the import is recorded, with who imported it';
  assert i.problems = '[{"line": 11, "message": "No start time"}]', 'with the rows the file could not give';
  assert (select count(*) from audit_log where action = 'appointments.import' and table_name = 'appointment_imports'
            and row_id = r->>'import_id' and actor_id = '00000000-0000-0000-0000-0000000007a2'
            and context->>'added' = '9' and context->>'removed' = '0') = 1, 'and audited, with who imported';
  assert (select count(*) from appointments where source = 'serviceminder' and status = 'scheduled'
            and last_import_id = (r->>'import_id')::uuid and estimate_id is null and length(content_hash) = 32) = 9,
    'nine scheduled appointments, from this import, no estimate yet';
  assert (select starts_at from appointments where external_id = 'SMT-7') = '2027-01-01 04:30:00+00', 'the start kept as the instant it was given';
  assert (select parts from appointments where external_id = 'SMT-3') = array['Closed Cell 2" LP', 'Closed Cell 2" LP', 'Sales', 'Utility Rebate'],
    'the parts kept as listed, repeats and quotes too';
  assert (select custom_fields->>'Pets' from appointments where external_id = 'SMT-3') = 'Dog', 'and the custom answers';
end $$;
select set_config('ap.smt2_updated', (select updated_at::text from appointments where external_id = 'SMT-2'), false);

-- ---------------------------------------------------------------------------
-- Who reads what: owner and office every appointment and import; an estimator only the estimate
-- visits assigned to them and no import; a crew nothing; the public nothing
-- ---------------------------------------------------------------------------
set role authenticated;
select set_config('request.jwt.claim.sub', :'owner', false);
do $$ begin
  assert (select count(*) from appointments) = 9 and (select count(*) from appointment_imports) = 1, 'the owner reads every appointment and import';
end $$;
select set_config('request.jwt.claim.sub', :'office', false);
do $$ begin
  assert (select count(*) from appointments) = 9 and (select count(*) from appointment_imports) = 1, 'the office reads every appointment and import';
end $$;
-- The crew app is open to an estimator, to look only (20261224000001): its booked installs are every
-- crew's, as the office reads them there. The appointments themselves stay the estimator's own visits.
reset role;
select set_config('t70.installs', (select count(*)::text from appointments where kind = 'install' and status = 'scheduled'), false);
set role authenticated;
select set_config('request.jwt.claim.sub', :'est', false);
do $$ begin
  assert (select array_agg(external_id order by external_id) from appointments) = array['SMT-1', 'SMT-7', 'SMT-8', 'SMT-9'],
    'the estimator reads his own estimate visits only (not the other kind assigned to him, not the other estimator''s)';
  assert (select count(*) from appointment_imports) = 0, 'and no import';
  assert (select count(*) from crew_appointment_view) = current_setting('t70.installs')::bigint and current_setting('t70.installs')::bigint > 0,
    'and, in the crew app, every crew''s booked installs (words without prices), as the office';
end $$;
select set_config('request.jwt.claim.sub', :'est2', false);
do $$ begin
  assert (select array_agg(external_id) from appointments) = array['SMT-2'], 'the second estimator reads his one visit';
end $$;
select set_config('request.jwt.claim.sub', :'crewa', false);
do $$ begin
  assert (select count(*) from appointments) = 0, 'a crew reads no appointment row (only its installs, through the view)';
  assert (select count(*) from appointment_imports) = 0, 'and no import';
end $$;
-- Nobody signed in writes appointments directly, the owner included.
select set_config('request.jwt.claim.sub', :'owner', false);
do $$ begin
  begin
    insert into appointments (source, external_id, service, kind, starts_at, content_hash)
    values ('serviceminder', 'X-1', 'Evaluation', 'estimate', now(), 'x');
    assert false, 'the owner inserted an appointment directly';
  exception when insufficient_privilege then null;
  end;
  begin
    update appointments set estimate_id = null;
    assert false, 'the owner updated appointments directly';
  exception when insufficient_privilege then null;
  end;
  begin
    delete from appointments;
    assert false, 'the owner deleted appointments';
  exception when insufficient_privilege then null;
  end;
  begin
    delete from appointment_imports;
    assert false, 'the owner deleted an import';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
select set_config('request.jwt.claim.sub', '', false);
set role anon;
do $$ begin
  begin
    perform count(*) from appointments;
    assert false, 'the public read appointments';
  exception when insufficient_privilege then null;
  end;
  begin
    perform count(*) from crew_appointment_view;
    assert false, 'the public read the crew view';
  exception when insufficient_privilege then null;
  end;
  begin
    perform count(*) from appointment_people;
    assert false, 'the public read the people mapping';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- ---------------------------------------------------------------------------
-- Crews: their own crew's scheduled installs, without a $ amount anywhere
-- ---------------------------------------------------------------------------
select set_config('ap.smt3', (select id::text from appointments where external_id = 'SMT-3'), false);
set role authenticated;
select set_config('request.jwt.claim.sub', :'crewa', false);
do $$
declare v crew_appointment_view;
begin
  assert (select count(*) from crew_appointment_view) = 2, 'crew A reads its two installs';
  select * into v from crew_appointment_view where appointment_id = current_setting('ap.smt3')::uuid;
  assert v.service = 'Residential Retrofit', 'the service without its price: ' || coalesce(v.service, 'null');
  assert v.crew_parts = array['Closed Cell 2" LP ×2', 'Vapor barrier', 'Ladder'], 'the parts without prices (a bare price is no part): ' || coalesce(v.crew_parts::text, 'null');
  assert v.notes = E'Customer paid a deposit.\nTotal 450.00\nGate code 4411.\nBalance due on completion.\nDeposit paid, tip.',
    'the notes without $ amounts (after two spaces or no-break spaces too), the lines kept: ' || coalesce(v.notes, 'null');
  assert v.flash_message = 'Collect balance at the door, trip', 'the flash message without its amounts: ' || coalesce(v.flash_message, 'null');
  assert v.custom_fields = '{"Attic access": "Hatch in closet", "Pets": "Dog", "Paid the inspection fee?": "yes", "Owes": "no"}',
    'the custom answers and questions without prices, and none whose question names money: ' || v.custom_fields::text;
  assert v.timeframe = '8-10 AM' and v.duration_text = '1 day', 'the arrival window and the length as written, without prices: '
    || coalesce(v.timeframe, 'null') || ' / ' || coalesce(v.duration_text, 'null');
  assert v.customer_name = 'Casey Placeholder' and v.phone = '555-555-0100' and v.street = '7 Fake Rd' and v.zip = '62701'
     and v.duration_minutes = 90 and v.crew_id = 'a7000000-0000-0000-0000-000000000001', 'with who, where and how long';
  assert (select count(*) from crew_appointment_view
           where service like '%$%' or notes like '%$%' or flash_message like '%$%' or custom_fields::text like '%$%'
              or array_to_string(crew_parts, '|') like '%$%' or timeframe like '%$%' or duration_text like '%$%') = 0, 'no $ in anything a crew reads';
  assert (select count(*) from crew_appointment_view cv
           where row_to_json(cv)::text ~ '\$[[:space:]   -   　﻿]*\d') = 0,
    'no $ amount anywhere in a row a crew reads, questions (the answers'' keys) included';
  assert (select count(*) from crew_appointment_view where crew_id = 'a7000000-0000-0000-0000-000000000002') = 0, 'never crew B''s install';
  begin
    update crew_appointment_view set starts_at = now();
    assert false, 'a crew wrote through the view';
  exception when insufficient_privilege then null;
  end;
  begin
    delete from crew_appointment_view;
    assert false, 'a crew deleted through the view';
  exception when insufficient_privilege then null;
  end;
end $$;
select set_config('request.jwt.claim.sub', :'crewb', false);
do $$ begin
  assert (select array_agg(customer_name) from crew_appointment_view) = array['Jamie Demo'], 'crew B reads its own install only';
  assert (select notes from crew_appointment_view) = 'Crew B only' and (select crew_parts from crew_appointment_view) = array['Batts R-38'], 'with its notes and parts';
end $$;
select set_config('request.jwt.claim.sub', :'office', false);
do $$ begin
  assert (select count(*) from crew_appointment_view) = 3, 'the office reads every crew''s installs (what the crews read)';
end $$;
reset role;

-- ---------------------------------------------------------------------------
-- The same file again changes nothing (whatever the session's time zone)
-- ---------------------------------------------------------------------------
set timezone = 'Asia/Tokyo';
set role authenticated;
select set_config('request.jwt.claim.sub', :'office', false);
select set_config('ap.r1b', import_appointments(current_setting('ap.import')::jsonb, current_setting('ap.file1')::jsonb)::text, false);
reset role;
reset timezone;
do $$
declare r jsonb := current_setting('ap.r1b')::jsonb;
begin
  assert r - 'import_id' = '{"added": 0, "updated": 0, "unchanged": 9, "removed": 0}', 'the same file again: nine unchanged: ' || r::text;
  assert (select updated_at::text from appointments where external_id = 'SMT-2') = current_setting('ap.smt2_updated'), 'an unchanged row is not touched';
  assert (select last_import_id from appointments where external_id = 'SMT-2') = (r->>'import_id')::uuid, 'but is marked as listed by the latest import';
  assert (select count(*) from appointment_imports) = 2, 'both imports recorded';
end $$;

-- ---------------------------------------------------------------------------
-- Linking the estimate started from a visit
-- ---------------------------------------------------------------------------
set role authenticated;
select set_config('request.jwt.claim.sub', :'crewa', false);
do $$ begin
  begin
    perform link_appointment_estimate((select appointment_id from crew_appointment_view limit 1), 'c7000000-0000-0000-0000-000000000001');
    assert false, 'a crew linked an estimate';
  exception when sqlstate '42501' then null;
  end;
end $$;
select set_config('request.jwt.claim.sub', :'est2', false);
do $$ begin
  assert not link_appointment_estimate((select id from appointments where external_id = 'SMT-2'), 'c7000000-0000-0000-0000-000000000001'),
    'not with someone else''s estimate, even on his own visit';
end $$;
select set_config('request.jwt.claim.sub', :'est', false);
do $$
declare smt1 uuid := (select id from appointments where external_id = 'SMT-1');
begin
  assert not link_appointment_estimate((select id from appointments where external_id = 'SMT-1'), 'c7000000-0000-0000-0000-000000000003'),
    'not with the other estimator''s estimate';
  assert link_appointment_estimate(smt1, 'c7000000-0000-0000-0000-000000000001'), 'his own estimate on his own visit';
  assert (select estimate_id from appointments where id = smt1) = 'c7000000-0000-0000-0000-000000000001', 'is linked';
  assert link_appointment_estimate(smt1, 'c7000000-0000-0000-0000-000000000001'), 'linking it again is fine (the sync may send it twice)';
  assert not link_appointment_estimate(smt1, 'c7000000-0000-0000-0000-000000000002'), 'but a linked visit keeps its estimate';
  assert (select estimate_id from appointments where id = smt1) = 'c7000000-0000-0000-0000-000000000001', 'the first one';
  assert not link_appointment_estimate('c7000000-0000-0000-0000-0000000000ff', 'c7000000-0000-0000-0000-000000000002'), 'no such visit';
  assert not link_appointment_estimate(smt1, 'c7000000-0000-0000-0000-0000000000ff'), 'no such estimate';
end $$;
reset role;
-- Not someone else's visit, nor a visit of another kind assigned to him.
select set_config('ap.smt2', (select id::text from appointments where external_id = 'SMT-2'), false);
select set_config('ap.smt5', (select id::text from appointments where external_id = 'SMT-5'), false);
set role authenticated;
select set_config('request.jwt.claim.sub', :'est', false);
do $$ begin
  assert not link_appointment_estimate(current_setting('ap.smt2')::uuid, 'c7000000-0000-0000-0000-000000000002'), 'not the other estimator''s visit';
  assert not link_appointment_estimate(current_setting('ap.smt5')::uuid, 'c7000000-0000-0000-0000-000000000002'), 'not a visit that is not an estimate visit';
end $$;
-- The office links its own estimate to any visit.
select set_config('request.jwt.claim.sub', :'office', false);
do $$ begin
  assert link_appointment_estimate(current_setting('ap.smt2')::uuid, 'c7000000-0000-0000-0000-000000000004'), 'the office links its own estimate';
end $$;
reset role;
do $$ begin
  assert (select estimate_id from appointments where external_id = 'SMT-2') = 'c7000000-0000-0000-0000-000000000004', 'linked';
  assert (select estimate_id from appointments where external_id = 'SMT-5') is null, 'and nothing else was';
  assert (select count(*) from audit_log where action = 'appointments.link_estimate') = 2, 'each link is audited';
  assert (select updated_at::text from appointments where external_id = 'SMT-2') = current_setting('ap.smt2_updated'),
    'a link is not an import change';
end $$;

-- ---------------------------------------------------------------------------
-- Another source (a later feed) through the server's function: same external id, its own row
-- ---------------------------------------------------------------------------
select set_config('ap.other', jsonb_build_array(
  pg_temp.ap_row('SMT-6', 'install', 'Calendar install', '2026-12-10T15:00:00Z', 'Other Feed Example', :'gone', 'a7000000-0000-0000-0000-000000000001',
    -- Fields that are the function's own are dropped, whatever a feed sends.
    '{"id": "not an id", "status": "removed", "estimate_id": "c7000000-0000-0000-0000-000000000003", "content_hash": "x", "source": "Fake"}'))::text, false);
select set_config('request.jwt.claim.sub', '', false);
set role service_role;
select set_config('ap.ro', appointments_apply_import(
  '{"source": "othercal", "window_start": "2026-12-01", "window_end": "2026-12-31", "tz": "America/New_York"}', current_setting('ap.other')::jsonb)::text, false);
reset role;
do $$
declare r jsonb := current_setting('ap.ro')::jsonb;
begin
  assert r - 'import_id' = '{"added": 1, "updated": 0, "unchanged": 0, "removed": 0}', 'another source adds its own row: ' || r::text;
  assert (select count(*) from appointments where external_id = 'SMT-6') = 2, 'next to the file''s row with the same id';
  assert (select status = 'scheduled' and estimate_id is null and length(content_hash) = 32 from appointments where source = 'othercal'),
    'scheduled, no estimate and its own hash, whatever the feed sent';
  assert (select imported_by from appointment_imports where id = (r->>'import_id')::uuid) is null, 'the server''s import names nobody';
  assert (select count(*) from audit_log where action = 'appointments.import' and row_id = r->>'import_id' and actor_id is null) = 1, 'and is audited';
end $$;

-- ---------------------------------------------------------------------------
-- A later file: a changed visit is updated (its estimate kept), a new one added, the ones it no
-- longer lists removed, only inside its window and only for its own source
-- ---------------------------------------------------------------------------
select set_config('ap.file2', (
  select jsonb_agg(case when e->>'external_id' = 'SMT-1' then e || '{"starts_at": "2026-12-02T16:00:00Z", "notes": "Ring twice. Moved to 11."}' else e end
                   order by o)
         || jsonb_build_array(pg_temp.ap_row('SMT-10', 'estimate', 'Evaluation', '2026-12-15T15:00:00Z', 'Sam Newcomer', :'est2', null))
    from jsonb_array_elements(current_setting('ap.file1')::jsonb) with ordinality x(e, o)
   where e->>'external_id' not in ('SMT-6', 'SMT-7', 'SMT-8', 'SMT-9'))::text, false);
set role authenticated;
select set_config('request.jwt.claim.sub', :'office', false);
select set_config('ap.r2', import_appointments(current_setting('ap.import')::jsonb, current_setting('ap.file2')::jsonb)::text, false);
reset role;
do $$
declare r jsonb := current_setting('ap.r2')::jsonb;
begin
  assert r - 'import_id' = '{"added": 1, "updated": 1, "unchanged": 4, "removed": 2}', 'one added, one updated, four unchanged, two removed: ' || r::text;
  assert (select starts_at from appointments where external_id = 'SMT-1') = '2026-12-02 16:00:00+00', 'the visit moved';
  assert (select estimate_id from appointments where external_id = 'SMT-1') = 'c7000000-0000-0000-0000-000000000001', 'and kept its estimate';
  assert (select estimate_id from appointments where external_id = 'SMT-2') = 'c7000000-0000-0000-0000-000000000004', 'as did the unchanged one';
  assert (select status from appointments where source = 'serviceminder' and external_id = 'SMT-6') = 'removed', 'an install no longer listed is removed';
  assert (select status from appointments where external_id = 'SMT-7') = 'removed', 'so is 11:30 PM on the window''s last business day';
  assert (select status from appointments where external_id = 'SMT-8') = 'scheduled', 'not 11:30 PM the day before the window (Dec 1 in UTC)';
  assert (select status from appointments where external_id = 'SMT-9') = 'scheduled', 'nor 12:30 AM the day after it';
  assert (select status from appointments where source = 'othercal' and external_id = 'SMT-6') = 'scheduled', 'nor another source''s appointment';
  assert (select last_import_id from appointments where external_id = 'SMT-7') = (r->>'import_id')::uuid, 'the removal names the import that made it';
  assert (select count(*) from appointments) = 11, 'nothing is ever deleted';
end $$;
set role authenticated;
select set_config('request.jwt.claim.sub', :'crewa', false);
do $$ begin
  assert (select array_agg(customer_name order by customer_name) from crew_appointment_view) = array['Casey Placeholder', 'Other Feed Example'],
    'crew A no longer reads the removed install (the other source''s is still there)';
end $$;
select set_config('request.jwt.claim.sub', :'office', false);
do $$ begin
  assert (select count(*) from appointments where status = 'removed') = 2, 'the office still reads the removed ones';
end $$;
reset role;

-- Listed again, a removed install comes back as scheduled (updated); the same file once more
-- changes nothing.
select set_config('ap.file3', (current_setting('ap.file2')::jsonb
  || (select jsonb_agg(e) from jsonb_array_elements(current_setting('ap.file1')::jsonb) e where e->>'external_id' = 'SMT-6'))::text, false);
set role authenticated;
select set_config('request.jwt.claim.sub', :'office', false);
select set_config('ap.r3', import_appointments(current_setting('ap.import')::jsonb, current_setting('ap.file3')::jsonb)::text, false);
select set_config('ap.r4', import_appointments(current_setting('ap.import')::jsonb, current_setting('ap.file3')::jsonb)::text, false);
reset role;
do $$ begin
  assert current_setting('ap.r3')::jsonb - 'import_id' = '{"added": 0, "updated": 1, "unchanged": 6, "removed": 0}',
    'the install listed again is updated, nothing removed twice: ' || current_setting('ap.r3');
  assert current_setting('ap.r4')::jsonb - 'import_id' = '{"added": 0, "updated": 0, "unchanged": 7, "removed": 0}',
    'the same file again: all unchanged: ' || current_setting('ap.r4');
  assert (select status from appointments where source = 'serviceminder' and external_id = 'SMT-6') = 'scheduled', 'back to scheduled';
  assert (select status from appointments where external_id = 'SMT-7') = 'removed', 'the one still missing stays removed';
  assert (select estimate_id from appointments where external_id = 'SMT-1') = 'c7000000-0000-0000-0000-000000000001', 'the estimate still kept';
end $$;
set role authenticated;
select set_config('request.jwt.claim.sub', :'crewa', false);
do $$ begin
  assert (select count(*) from crew_appointment_view) = 3, 'crew A reads it again';
end $$;
reset role;

-- A new mapping (the person now on the team) changes the row: it counts as updated.
select set_config('ap.file5', (select jsonb_agg(case when e->>'external_id' = 'SMT-5' then e || '{"assigned_profile_id": null}' else e end)
  from jsonb_array_elements(current_setting('ap.file3')::jsonb) e)::text, false);
set role authenticated;
select set_config('request.jwt.claim.sub', :'owner', false);
select set_config('ap.r5', import_appointments(current_setting('ap.import')::jsonb, current_setting('ap.file5')::jsonb)::text, false);
reset role;
do $$ begin
  assert current_setting('ap.r5')::jsonb - 'import_id' = '{"added": 0, "updated": 1, "unchanged": 6, "removed": 0}',
    'a changed assignment is an update: ' || current_setting('ap.r5');
  assert (select assigned_profile_id from appointments where external_id = 'SMT-5') is null, 'and is saved';
  assert (select imported_by from appointment_imports where id = (current_setting('ap.r5')::jsonb->>'import_id')::uuid) = '00000000-0000-0000-0000-0000000007a1',
    'the owner imports too';
end $$;

-- ---------------------------------------------------------------------------
-- The window's days are business days, across a change of clocks: on Sunday Mar 8 2026 the
-- business zone springs forward, so that day runs from 05:00 to 04:00 UTC the next day
-- ---------------------------------------------------------------------------
select set_config('ap.dst', jsonb_build_array(
  pg_temp.ap_row('D-1', 'estimate', 'Evaluation', '2026-03-08T05:30:00Z', 'Dst One', null, null),   -- 12:30 AM EST Mar 8
  pg_temp.ap_row('D-2', 'estimate', 'Evaluation', '2026-03-09T03:30:00Z', 'Dst Two', null, null),   -- 11:30 PM EDT Mar 8
  pg_temp.ap_row('D-3', 'estimate', 'Evaluation', '2026-03-09T04:30:00Z', 'Dst Three', null, null), -- 12:30 AM EDT Mar 9
  pg_temp.ap_row('D-4', 'estimate', 'Evaluation', '2026-03-08T04:30:00Z', 'Dst Four', null, null)   -- 11:30 PM EST Mar 7
)::text, false);
select set_config('request.jwt.claim.sub', '', false);
set role service_role;
select appointments_apply_import('{"source": "dsttest", "window_start": "2026-03-01", "window_end": "2026-03-31", "tz": "America/New_York"}',
                                 current_setting('ap.dst')::jsonb);
select set_config('ap.rd', appointments_apply_import(
  '{"source": "dsttest", "window_start": "2026-03-08", "window_end": "2026-03-08", "tz": "America/New_York"}', '[]')::text, false);
reset role;
do $$ begin
  assert current_setting('ap.rd')::jsonb->>'removed' = '2', 'an empty file for Mar 8 removes that day''s two: ' || current_setting('ap.rd');
  assert (select array_agg(external_id order by external_id) from appointments where source = 'dsttest' and status = 'removed') = array['D-1', 'D-2'],
    'the two on Mar 8 in the business zone';
  assert (select count(*) from appointments where source = 'dsttest' and status = 'scheduled') = 2, 'not the night before or the night after';
end $$;

-- ---------------------------------------------------------------------------
-- Bad input stores nothing (22023)
-- ---------------------------------------------------------------------------
select set_config('ap.imports_before', (select count(*)::text from appointment_imports), false);
select set_config('request.jwt.claim.sub', '', false);
set role service_role;
do $$
declare
  ok jsonb := '{"source": "serviceminder", "window_start": "2026-12-01", "window_end": "2026-12-31", "tz": "America/New_York"}';
  one jsonb := current_setting('ap.file1')::jsonb->0;
  t record;
begin
  for t in select * from (values
      ('no time zone', ok - 'tz', jsonb_build_array(one)),
      ('an unknown time zone', ok || '{"tz": "Mars/Olympus_Mons"}', jsonb_build_array(one)),
      ('a window that ends before it starts', ok || '{"window_end": "2026-11-30"}', jsonb_build_array(one)),
      ('a window day that is not a date', ok || '{"window_start": "next week"}', jsonb_build_array(one)),
      ('no window', ok - 'window_end', jsonb_build_array(one)),
      ('a source that is not a code', ok || '{"source": "Service Minder"}', jsonb_build_array(one)),
      ('problems that are not a list', ok || '{"problems": "none"}', jsonb_build_array(one)),
      ('rows that are not a list', ok, one),
      ('a row that is not an object', ok, '["SMT-1"]'::jsonb),
      ('the same appointment twice', ok, jsonb_build_array(one, one)),
      ('no external id', ok, jsonb_build_array(one - 'external_id')),
      ('no service', ok, jsonb_build_array(one || '{"service": " "}')),
      ('no start', ok, jsonb_build_array(one - 'starts_at')),
      ('a start with no offset', ok, jsonb_build_array(one || '{"starts_at": "2026-12-02 09:00"}')),
      ('a start that is not a time', ok, jsonb_build_array(one || '{"starts_at": "soon Z"}')),
      ('a start with no time of day', ok, jsonb_build_array(one || '{"starts_at": "2026-12-02"}')),
      ('a start that is not a real time', ok, jsonb_build_array(one || '{"starts_at": "2026-13-45T99:00:00Z"}')),
      ('an unknown kind', ok, jsonb_build_array(one || '{"kind": "party"}')),
      ('a negative duration', ok, jsonb_build_array(one || '{"duration_minutes": -5}')),
      ('custom fields that are not an object', ok, jsonb_build_array(one || '{"custom_fields": ["a"]}')),
      ('parts that are not a list', ok, jsonb_build_array(one || '{"parts": "Sales"}')),
      ('a person who is not on the team', ok, jsonb_build_array(one || '{"assigned_profile_id": "00000000-0000-0000-0000-00000000dead"}')),
      ('a crew that does not exist', ok, jsonb_build_array(one || '{"crew_id": "00000000-0000-0000-0000-00000000dead"}')),
      ('an id that is not an id', ok, jsonb_build_array(one || '{"crew_id": "crew A"}'))
    ) v(what, imp, rows_) loop
    begin
      perform appointments_apply_import(t.imp, t.rows_);
      assert false, 'imported ' || t.what;
    exception when sqlstate '22023' then null;
    end;
  end loop;
end $$;
reset role;
do $$ begin
  assert (select count(*)::text from appointment_imports) = current_setting('ap.imports_before'), 'a refused import records nothing';
  assert (select starts_at from appointments where external_id = 'SMT-1') = '2026-12-02 16:00:00+00', 'and changes nothing';
end $$;

-- ---------------------------------------------------------------------------
-- The mappings: the owner's and the office's alone, every change audited with who made it
-- ---------------------------------------------------------------------------
set role authenticated;
select set_config('request.jwt.claim.sub', :'office', false);
insert into appointment_service_kinds (name, kind) values ('Evaluation', 'estimate'), ('Residential Retrofit', 'other');
insert into appointment_service_kinds (name, kind) values ('Residential Retrofit', 'install')
  on conflict (name) do update set kind = excluded.kind;
insert into appointment_people (name, profile_id) values ('Leaving AP', :'gone'), ('Unknown Agent', null);
insert into appointment_hidden_parts (name) values ('Sales'), ('Utility Rebate');
-- Shown to crews on purpose (a line about money the office wants them to see): a choice too.
insert into appointment_hidden_parts (name, hidden) values ('Fall Rebate', false);
select set_config('request.jwt.claim.sub', :'owner', false);
delete from appointment_hidden_parts where name = 'Utility Rebate';
do $$ begin
  assert (select count(*) from appointment_service_kinds where name in ('Evaluation', 'Residential Retrofit')) = 2, 'the owner reads the office''s mappings';
  assert (select kind from appointment_service_kinds where name = 'Residential Retrofit') = 'install', 'an upsert changes a mapping';
  begin
    insert into appointment_service_kinds (name, kind) values ('Party', 'party');
    assert false, 'a kind that is not one';
  exception when check_violation then null;
  end;
  begin
    insert into appointment_hidden_parts (name) values ('  ');
    assert false, 'a part with no name';
  exception when check_violation then null;
  end;
end $$;
select set_config('request.jwt.claim.sub', :'est', false);
do $$ begin
  assert (select count(*) from appointment_service_kinds) + (select count(*) from appointment_people) + (select count(*) from appointment_hidden_parts) = 0,
    'an estimator reads no mapping';
  begin
    insert into appointment_service_kinds (name, kind) values ('Mine', 'estimate');
    assert false, 'an estimator wrote a mapping';
  exception when insufficient_privilege then null;
  end;
  update appointment_people set profile_id = '00000000-0000-0000-0000-0000000007a3';
  delete from appointment_hidden_parts;
end $$;
select set_config('request.jwt.claim.sub', :'crewa', false);
do $$ begin
  assert (select count(*) from appointment_service_kinds) + (select count(*) from appointment_people) + (select count(*) from appointment_hidden_parts) = 0,
    'a crew reads no mapping';
  begin
    insert into appointment_hidden_parts (name) values ('Ladder');
    assert false, 'a crew wrote a mapping';
  exception when insufficient_privilege then null;
  end;
  update appointment_service_kinds set kind = 'other';
end $$;
reset role;
do $$ begin
  assert (select profile_id from appointment_people where name = 'Leaving AP') = '00000000-0000-0000-0000-0000000007a7'
     and (select kind from appointment_service_kinds where name = 'Evaluation') = 'estimate'
     and (select array_agg(name order by name) from appointment_hidden_parts) = array['Fall Rebate', 'Sales'], 'only the owner and the office change the mappings';
  assert (select array_agg(name || ':' || hidden order by name) from appointment_hidden_parts) = array['Fall Rebate:false', 'Sales:true'],
    'a part is hidden unless the office chose to show it';
  assert (select count(*) from audit_log where table_name = 'appointment_hidden_parts' and action = 'INSERT'
            and actor_id = '00000000-0000-0000-0000-0000000007a2' and after->>'name' = 'Fall Rebate' and after->>'hidden' = 'false') = 1,
    'showing a part is audited with who chose it';
  assert (select count(*) from audit_log where table_name = 'appointment_service_kinds' and actor_id = '00000000-0000-0000-0000-0000000007a2') = 3,
    'every change audited with who made it (two added, one changed)';
  assert (select count(*) from audit_log where table_name = 'appointment_hidden_parts' and action = 'DELETE'
            and actor_id = '00000000-0000-0000-0000-0000000007a1' and before->>'name' = 'Utility Rebate') = 1, 'a removed mapping too';
end $$;

-- A person leaving the team leaves their visits and their mapping behind, assigned to nobody.
delete from profiles where id = :'gone';
do $$ begin
  assert (select assigned_profile_id from appointments where source = 'othercal') is null, 'the visit is kept, assigned to nobody';
  assert (select profile_id from appointment_people where name = 'Leaving AP') is null, 'and the name maps to nobody';
end $$;
-- The same file again, now that the person is gone (the app maps the name to nobody, as the row
-- already says): unchanged, as the preview counts it, not updated.
select set_config('ap.other_gone', (select jsonb_agg(e || '{"assigned_profile_id": null}') from jsonb_array_elements(current_setting('ap.other')::jsonb) e)::text, false);
select set_config('ap.other_updated', (select updated_at::text from appointments where source = 'othercal'), false);
set role service_role;
select set_config('ap.rg', appointments_apply_import(
  '{"source": "othercal", "window_start": "2026-12-01", "window_end": "2026-12-31", "tz": "America/New_York"}', current_setting('ap.other_gone')::jsonb)::text, false);
reset role;
do $$ begin
  assert current_setting('ap.rg')::jsonb - 'import_id' = '{"added": 0, "updated": 0, "unchanged": 1, "removed": 0}',
    'a row whose team member left is unchanged when the file says the same: ' || current_setting('ap.rg');
  assert (select updated_at::text from appointments where source = 'othercal') = current_setting('ap.other_updated'), 'and is not touched';
  assert (select content_hash = appointment_content_hash(a) from appointments a where source = 'othercal'), 'its hash is the row''s again';
end $$;

-- ---------------------------------------------------------------------------
-- Running the migration again changes nothing
-- ---------------------------------------------------------------------------
create function pg_temp.ap_state() returns text language sql as $$
  select concat_ws(' | ',
    (select string_agg(concat_ws(':', table_name, column_name, data_type, is_nullable, column_default), ',' order by table_name, ordinal_position)
       from information_schema.columns where table_schema = 'public'
        and table_name in ('appointments', 'appointment_imports', 'appointment_service_kinds', 'appointment_people', 'appointment_hidden_parts', 'crew_appointment_view')),
    (select string_agg(conrelid::regclass || '.' || conname || ':' || pg_get_constraintdef(oid), ',' order by conrelid::regclass::text, conname)
       from pg_constraint where conrelid in ('public.appointments'::regclass, 'public.appointment_imports'::regclass, 'public.appointment_service_kinds'::regclass,
                                             'public.appointment_people'::regclass, 'public.appointment_hidden_parts'::regclass)),
    (select string_agg(relname || ':' || coalesce(array_to_string(relacl, ','), 'default') || ':' || relrowsecurity::text || ':' || coalesce(array_to_string(reloptions, ','), ''), ',' order by relname)
       from pg_class where relnamespace = 'public'::regnamespace
        and relname in ('appointments', 'appointment_imports', 'appointment_service_kinds', 'appointment_people', 'appointment_hidden_parts', 'crew_appointment_view')),
    (select string_agg(concat_ws(':', tablename, policyname, cmd, qual, with_check), ',' order by tablename, policyname)
       from pg_policies where schemaname = 'public' and tablename like 'appointment%'),
    (select string_agg(indexdef, ',' order by indexname) from pg_indexes where schemaname = 'public' and tablename like 'appointment%'),
    (select string_agg(tgrelid::regclass || '.' || tgname, ',' order by tgrelid::regclass::text, tgname) from pg_trigger
       where not tgisinternal and tgrelid in ('public.appointment_service_kinds'::regclass, 'public.appointment_people'::regclass,
                                              'public.appointment_hidden_parts'::regclass, 'public.appointments'::regclass, 'public.appointment_imports'::regclass)),
    pg_get_viewdef('public.crew_appointment_view'::regclass),
    (select string_agg(p.proname || ':' || md5(pg_get_functiondef(p.oid)) || ':' || coalesce(array_to_string(p.proacl, ','), 'default') || ':' || coalesce(obj_description(p.oid, 'pg_proc'), ''), ',' order by p.proname)
       from pg_proc p where p.pronamespace = 'public'::regnamespace
        and p.proname in ('appointments_apply_import', 'import_appointments', 'link_appointment_estimate',
                          'appointment_content_hash', 'appointment_crew_text', 'appointment_crew_notes')),
    (select string_agg(c.relname || ':' || coalesce(obj_description(c.oid, 'pg_class'), ''), ',' order by c.relname) from pg_class c
       where c.relnamespace = 'public'::regnamespace and c.relname like 'appointment%' and c.relkind = 'r'),
    (select string_agg(concat_ws(':', a.attrelid::regclass, a.attname, col_description(a.attrelid, a.attnum)), ',' order by a.attrelid::regclass::text, a.attnum)
       from pg_attribute a where a.attrelid in ('public.appointments'::regclass, 'public.appointment_imports'::regclass) and a.attnum > 0),
    (select string_agg(row_to_json(a)::text, ',' order by a.source, a.external_id) from appointments a),
    (select string_agg(row_to_json(i)::text, ',' order by i.imported_at, i.id) from appointment_imports i),
    (select string_agg(row_to_json(m)::text, ',' order by m.name) from appointment_service_kinds m),
    (select string_agg(row_to_json(m)::text, ',' order by m.name) from appointment_people m),
    (select string_agg(row_to_json(m)::text, ',' order by m.name) from appointment_hidden_parts m),
    (select count(*)::text from audit_log)
  )
$$;
-- This file imported ServiceMinder bookings, so the booked jobs migration, run again below, would
-- now turn on scheduling in ServiceMinder ('schedule.source') and make their jobs. Installs are not
-- scheduled there in this file: it says so first, and the setting goes again after.
insert into app_settings (key, value) values ('schedule.source', '"koala"') on conflict (key) do nothing;
select set_config('ap.before', pg_temp.ap_state(), false);
-- The booked jobs migration appended job_id to crew_appointment_view, which the older statement
-- cannot take away: the view goes first, and the newer migrations put theirs back on top.
drop view crew_appointment_view;
\ir ../../supabase/migrations/20261201000001_appointments.sql
\ir reapply_booked.psql
do $$ begin
  assert pg_temp.ap_state() = current_setting('ap.before'),
    'running the migration again changes nothing (columns, constraints, grants, RLS, policies, indexes, triggers, view, functions, comments, rows, audit log)';
end $$;
delete from app_settings where key = 'schedule.source';
\echo '  ok'

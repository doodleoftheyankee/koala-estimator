-- Visits connect to estimates (20261205000002_visit_links.sql): link_appointment_estimate lets the
-- owner and the office link any estimate to any estimate visit, and an estimator only their own
-- estimate to a visit assigned to them; never an install or other booking; a linked visit keeps its
-- estimate; every link is audited; crews and the public cannot; the link writes appointments.
-- estimate_id of the one visit and nothing else (every other column of every appointments row, and
-- every quotes row, is the same md5 for md5); an import never touches the link; and running the
-- migration again changes nothing. Made-up people, 555 numbers and example streets only.
-- Runs after the earlier test files, so every id here is new; the visits are February 2027 rows of
-- their own source ('vlsm').

\set owner  '00000000-0000-0000-0000-0000000008e1'
\set office '00000000-0000-0000-0000-0000000008e2'
\set est    '00000000-0000-0000-0000-0000000008e3'
\set est2   '00000000-0000-0000-0000-0000000008e4'
\set crewa  '00000000-0000-0000-0000-0000000008e5'

insert into auth.users (id) values (:'owner'), (:'office'), (:'est'), (:'est2'), (:'crewa');
insert into profiles (id, role, full_name) values
  (:'owner', 'owner', 'Owner VL'), (:'office', 'office', 'Office VL'), (:'est', 'estimator', 'Estimator VL'),
  (:'est2', 'estimator', 'Estimator Two VL'), (:'crewa', 'crew', 'Crew Lead VL');
insert into crews (id, name, size, blended_hourly_cost) values ('a8100000-0000-0000-0000-000000000001', 'Crew VL', 2, 35);
insert into crew_members (crew_id, profile_id, is_lead) values ('a8100000-0000-0000-0000-000000000001', :'crewa', true);

-- Estimates: two of the estimator's, one of the second estimator's.
insert into customers (id, first_name, last_name, phone) values
  ('b8100000-0000-0000-0000-000000000001', 'Alex', 'Sample', '(555) 010-0161'),
  ('b8100000-0000-0000-0000-000000000002', 'Robin', 'Sample', '(555) 010-0162');
insert into properties (id, customer_id, street, city, zip) values
  ('b8100000-0000-0000-0000-000000000101', 'b8100000-0000-0000-0000-000000000001', '12 Example Rd', 'Newark', '19711'),
  ('b8100000-0000-0000-0000-000000000102', 'b8100000-0000-0000-0000-000000000002', '14 Example Rd', 'Newark', '19711');
insert into estimates (id, customer_id, property_id, estimator_id, status, coefficient_set_id, pricing_snapshot, pricing_snapshot_hash)
select v.id::uuid, v.cust::uuid, v.prop::uuid, v.by::uuid, 'draft', (select id from coefficient_sets where status = 'active'), '{}', 'vl-' || v.n
  from (values ('c8100000-0000-0000-0000-000000000001', 'b8100000-0000-0000-0000-000000000001', 'b8100000-0000-0000-0000-000000000101', :'est', 1),
               ('c8100000-0000-0000-0000-000000000002', 'b8100000-0000-0000-0000-000000000001', 'b8100000-0000-0000-0000-000000000101', :'est', 2),
               ('c8100000-0000-0000-0000-000000000003', 'b8100000-0000-0000-0000-000000000002', 'b8100000-0000-0000-0000-000000000102', :'est2', 3)) v(id, cust, prop, by, n);

-- The visits, through the import (the only other writer of appointments): VL-1 the estimator's,
-- VL-2 the second estimator's, VL-3 nobody's, VL-4 an install, VL-5 another of the estimator's.
create temp table vl_file (ext text primary key, r jsonb not null);
create function pg_temp.vl_put(p_ext text, p_kind text, p_assigned uuid, p_crew uuid, p_day text) returns void language sql as $$
  insert into vl_file (ext, r) values (p_ext, jsonb_build_object(
    'external_id', p_ext, 'external_contact_id', 'VLC-' || p_ext, 'service', case when p_kind = 'install' then 'Attic Insulation' else 'Evaluation' end,
    'kind', p_kind, 'starts_at', p_day || 'T14:00:00Z', 'duration_minutes', 60, 'duration_text', '1 hour', 'timeframe', '9-10 AM',
    'customer_name', 'Alex Sample', 'email', 'alex.sample@example.com', 'phone', '(555) 010-0161', 'street', '12 Example Rd',
    'street2', null, 'city', 'Newark', 'state', 'DE', 'zip', '19711', 'parts', '["Sales"]'::jsonb, 'crew_parts', '[]'::jsonb,
    'agent_name', 'Agent Example', 'additional_agents', '[]'::jsonb, 'assigned_profile_id', p_assigned, 'crew_id', p_crew,
    'notes', null, 'flash_message', null, 'constraints_text', null, 'custom_fields', '{}'::jsonb))
  on conflict (ext) do update set r = excluded.r
$$;
create function pg_temp.vl_import() returns jsonb language sql as $$
  select appointments_apply_import(
    '{"source": "vlsm", "filename": "2027-February.csv", "window_start": "2027-02-01", "window_end": "2027-02-28", "tz": "America/New_York"}',
    coalesce((select jsonb_agg(r order by ext) from vl_file), '[]'))
$$;
select pg_temp.vl_put('VL-1', 'estimate', :'est', null, '2027-02-02');
select pg_temp.vl_put('VL-2', 'estimate', :'est2', null, '2027-02-03');
select pg_temp.vl_put('VL-3', 'estimate', null, null, '2027-02-04');
select pg_temp.vl_put('VL-4', 'install', null, 'a8100000-0000-0000-0000-000000000001', '2027-02-05');
select pg_temp.vl_put('VL-5', 'estimate', :'est', null, '2027-02-06');
select pg_temp.vl_import();
create function pg_temp.vl(p_ext text) returns uuid language sql security definer as $$
  select id from public.appointments where source = 'vlsm' and external_id = p_ext
$$;
grant execute on function pg_temp.vl(text) to authenticated;

-- The proof: every appointments row with its estimate link left out, every quotes row, one md5 each;
-- and which visits are linked to what.
create function pg_temp.appts_md5() returns text language sql as $$
  select md5(coalesce(string_agg((to_jsonb(a) - 'estimate_id')::text, ',' order by a.id), '')) from appointments a
$$;
create function pg_temp.quotes_md5() returns text language sql as $$
  select md5(coalesce(string_agg(row_to_json(q)::text, ',' order by q.id), '')) from quotes q
$$;
create function pg_temp.links() returns text language sql as $$
  select coalesce(string_agg(a.id::text || '=' || coalesce(a.estimate_id::text, '-'), ',' order by a.id), '') from appointments a
$$;
select set_config('vl.appts', pg_temp.appts_md5(), false),
       set_config('vl.quotes', pg_temp.quotes_md5(), false),
       set_config('vl.links', pg_temp.links(), false),
       set_config('vl.audit', (select count(*)::text from audit_log where action = 'appointments.link_estimate'), false);

-- ---------------------------------------------------------------------------
-- Structure: one security definer function, signed-in users call it, the public cannot
-- ---------------------------------------------------------------------------
do $$ begin
  assert (select count(*) from pg_proc where proname = 'link_appointment_estimate' and pronamespace = 'public'::regnamespace) = 1, 'one function';
  assert (select prosecdef from pg_proc where proname = 'link_appointment_estimate' and pronamespace = 'public'::regnamespace), 'security definer';
  assert has_function_privilege('authenticated', 'link_appointment_estimate(uuid, uuid)', 'execute'), 'signed-in users call it (it checks the role)';
  assert not has_function_privilege('anon', 'link_appointment_estimate(uuid, uuid)', 'execute'), 'the public cannot';
  assert not has_table_privilege('authenticated', 'public.appointments', 'update'), 'nobody signed in updates appointments directly';
end $$;
\echo '  ok structure'

-- ---------------------------------------------------------------------------
-- Who may link what
-- ---------------------------------------------------------------------------
set role authenticated;
select set_config('request.jwt.claim.sub', :'crewa', false);
do $$ begin
  begin
    perform link_appointment_estimate(pg_temp.vl('VL-3'), 'c8100000-0000-0000-0000-000000000001');
    assert false, 'a crew linked an estimate';
  exception when sqlstate '42501' then null;
  end;
end $$;

select set_config('request.jwt.claim.sub', :'est', false);
do $$ begin
  assert not link_appointment_estimate(pg_temp.vl('VL-1'), 'c8100000-0000-0000-0000-000000000003'), 'not another estimator''s estimate, even on his own visit';
  assert not link_appointment_estimate(pg_temp.vl('VL-2'), 'c8100000-0000-0000-0000-000000000001'), 'not his estimate on another estimator''s visit';
  assert not link_appointment_estimate(pg_temp.vl('VL-3'), 'c8100000-0000-0000-0000-000000000001'), 'not a visit assigned to nobody';
  assert not link_appointment_estimate(pg_temp.vl('VL-4'), 'c8100000-0000-0000-0000-000000000001'), 'never an install';
  assert link_appointment_estimate(pg_temp.vl('VL-1'), 'c8100000-0000-0000-0000-000000000001'), 'his own estimate on his own visit';
  assert link_appointment_estimate(pg_temp.vl('VL-1'), 'c8100000-0000-0000-0000-000000000001'), 'again: true (the sync may send it twice)';
  assert not link_appointment_estimate(pg_temp.vl('VL-1'), 'c8100000-0000-0000-0000-000000000002'), 'a linked visit keeps its estimate';
  assert not link_appointment_estimate(null, 'c8100000-0000-0000-0000-000000000002'), 'no visit';
  assert not link_appointment_estimate(pg_temp.vl('VL-5'), null), 'no estimate';
  assert not link_appointment_estimate('c8100000-0000-0000-0000-0000000000ff', 'c8100000-0000-0000-0000-000000000002'), 'no such visit';
  assert not link_appointment_estimate(pg_temp.vl('VL-5'), 'c8100000-0000-0000-0000-0000000000ff'), 'no such estimate';
end $$;

-- The office: any estimate (here the second estimator's), to any estimate visit (here his).
select set_config('request.jwt.claim.sub', :'office', false);
do $$ begin
  assert link_appointment_estimate(pg_temp.vl('VL-2'), 'c8100000-0000-0000-0000-000000000003'), 'the office links an estimator''s estimate to his visit';
  assert not link_appointment_estimate(pg_temp.vl('VL-4'), 'c8100000-0000-0000-0000-000000000003'), 'never an install, for the office either';
  assert not link_appointment_estimate(pg_temp.vl('VL-1'), 'c8100000-0000-0000-0000-000000000002'), 'nor a visit that has its estimate';
end $$;

-- The owner: an estimator's estimate to a visit assigned to nobody.
select set_config('request.jwt.claim.sub', :'owner', false);
do $$ begin
  assert link_appointment_estimate(pg_temp.vl('VL-3'), 'c8100000-0000-0000-0000-000000000002'), 'the owner links any estimate to any estimate visit';
  assert not link_appointment_estimate(pg_temp.vl('VL-4'), 'c8100000-0000-0000-0000-000000000002'), 'never an install, for the owner either';
end $$;
reset role;

do $$ begin
  assert (select estimate_id from appointments where id = pg_temp.vl('VL-1')) = 'c8100000-0000-0000-0000-000000000001', 'VL-1 is the estimator''s first estimate''s';
  assert (select estimate_id from appointments where id = pg_temp.vl('VL-2')) = 'c8100000-0000-0000-0000-000000000003', 'VL-2 is the second estimator''s';
  assert (select estimate_id from appointments where id = pg_temp.vl('VL-3')) = 'c8100000-0000-0000-0000-000000000002', 'VL-3 is the estimator''s second';
  assert (select estimate_id from appointments where id = pg_temp.vl('VL-4')) is null, 'the install has none';
  assert (select estimate_id from appointments where id = pg_temp.vl('VL-5')) is null, 'VL-5 has none';
  assert (select count(*) from audit_log where action = 'appointments.link_estimate') = current_setting('vl.audit')::int + 3,
    'each of the three links is audited, and nothing else';
  assert (select count(*) from appointments where estimate_id is not null and source = 'vlsm') = 3, 'three links';
  assert pg_temp.links() <> current_setting('vl.links'), 'the links changed';
  -- Only appointments.estimate_id changed: every other column of every appointments row is the same.
  assert pg_temp.appts_md5() = current_setting('vl.appts'), 'no other appointments column changed (md5 of every row)';
  assert pg_temp.quotes_md5() = current_setting('vl.quotes'), 'no quotes row changed (md5 of every row)';
end $$;
\echo '  ok who may link'

-- ---------------------------------------------------------------------------
-- An import never touches the link, even when it changes the visit
-- ---------------------------------------------------------------------------
select set_config('vl.links', pg_temp.links(), false);
select pg_temp.vl_put('VL-1', 'estimate', :'est', null, '2027-02-09');
select pg_temp.vl_import();
do $$ begin
  assert (select starts_at from appointments where id = pg_temp.vl('VL-1')) = '2027-02-09T14:00:00Z', 'the import moved the visit';
  assert pg_temp.links() = current_setting('vl.links'), 'and kept every link';
  assert pg_temp.quotes_md5() = current_setting('vl.quotes'), 'no quotes row changed';
end $$;
\echo '  ok imports keep links'

-- ---------------------------------------------------------------------------
-- The house keys: the same examples as lib/appointments/matchKeys.test.ts, the same answers (a
-- booked job takes a signed quote by itself only when the estimate's visit and the install are at
-- the same house; phones and emails only suggest a match to the office, in the app)
-- ---------------------------------------------------------------------------
do $$ begin
  assert booking_street_key('12 Example Road', '19711-1234') = '12 example rd|19711', 'a street with a long ZIP';
  assert booking_street_key('12 Example Rd.', '19711') = '12 example rd|19711', 'punctuation out';
  assert booking_street_key('40  North Test Avenue, Apt 2', '19711') = '40 n test ave apt 2|19711', 'words shortened';
  assert booking_street_key('', '19711') is null and booking_street_key('12 Example Rd', '1971') is null and booking_street_key(null, null) is null,
    'no street or no 5-digit ZIP';
  assert booking_house_key('34 Fictional Ave, Apt 2', '19713') = '34 fictional ave|19713' and booking_unit_key('34 Fictional Ave', 'Apt. 2') = '2',
    'a house and its unit';
  assert booking_same_house('34 Fictional Ave', 'Apt 2', '19713', '34 Fictional Ave #2', null, '19713')
     and not booking_same_house('34 Fictional Ave', 'Apt 2', '19713', '34 Fictional Ave', 'Unit 3', '19713'), 'the same unit, not another';
end $$;
\echo '  ok match keys'

-- ---------------------------------------------------------------------------
-- Running the migration again changes nothing
-- ---------------------------------------------------------------------------
create function pg_temp.vl_state() returns text language sql as $$
  select concat_ws(' | ',
    (select string_agg(p.proname || ':' || md5(pg_get_functiondef(p.oid)) || ':' || coalesce(array_to_string(p.proacl, ','), 'default') || ':' || coalesce(obj_description(p.oid, 'pg_proc'), ''), ',' order by p.proname)
       from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'link_appointment_estimate'),
    pg_temp.appts_md5(), pg_temp.links(), pg_temp.quotes_md5(),
    (select count(*)::text from audit_log))
$$;
select set_config('vl.before', pg_temp.vl_state(), false);
\ir ../../supabase/migrations/20261205000002_visit_links.sql
do $$ begin
  assert pg_temp.vl_state() = current_setting('vl.before'), 'running the migration again changes nothing (function, grants, comment, rows, audit log)';
end $$;
\echo '  ok'

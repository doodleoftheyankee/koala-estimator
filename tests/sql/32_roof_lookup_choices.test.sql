-- Satellite roof lookups, part three (migration 20261202000001_roof_lookup_choices): a finished
-- lookup keeps the house check (who said the outline is on the right house, and when) and the
-- estimator's choices (the overhang, what is under each part of the roof, the faces left out), so
-- a reload, a saved lookup or a New lookup of the same house doesn't ask again. Signed-in people
-- change only those three columns: an estimator on their own lookups, the owner and the office on
-- every lookup, a crew on none; the public reads and writes nothing. Who checked the house is the
-- person who saved the check, never a name sent along with it; the server (service role) writes a
-- check as given (a New lookup of the same outline keeps who checked it and when).
-- Runs after the earlier test files, so every id here is new.

\set owner  '00000000-0000-0000-0000-0000000003a1'
\set office '00000000-0000-0000-0000-0000000003a2'
\set est1   '00000000-0000-0000-0000-0000000003a3'
\set est2   '00000000-0000-0000-0000-0000000003a4'
\set crew   '00000000-0000-0000-0000-0000000003a5'

insert into auth.users (id) values (:'owner'), (:'office'), (:'est1'), (:'est2'), (:'crew');
insert into profiles (id, role, full_name) values
  (:'owner', 'owner', 'Owner Check'), (:'office', 'office', 'Office Check'), (:'est1', 'estimator', 'Estimator Check One'),
  (:'est2', 'estimator', 'Estimator Check Two'), (:'crew', 'crew', 'Crew Check');

-- As the server: a finished lookup by each estimator, and one of est1's still running.
insert into roof_lookups (id, created_by, address, address_key, status, result) values
  ('f3200000-0000-0000-0000-000000000001', :'est1', '40 Test Ln, Newark, DE 19711', '40 test ln newark de 19711', 'done', '{"footprintM2": 217}'),
  ('f3200000-0000-0000-0000-000000000002', :'est2', '41 Test Ln, Newark, DE 19711', '41 test ln newark de 19711', 'done', '{"footprintM2": 180}'),
  ('f3200000-0000-0000-0000-000000000003', :'est1', '42 Test Ln, Newark, DE 19711', '42 test ln newark de 19711', 'pending', null);

do $$ begin
  assert (select confirmed_at is null and confirmed_by is null and choices is null from roof_lookups where id = 'f3200000-0000-0000-0000-000000000001'),
         'a new lookup has no house check and no choices';
  assert (select confdeltype from pg_constraint where conrelid = 'roof_lookups'::regclass and contype = 'f'
          and conkey = array[(select attnum from pg_attribute where attrelid = 'roof_lookups'::regclass and attname = 'confirmed_by')]) = 'n',
         'who checked the house points at the user, and is cleared (not the lookup deleted) when the user goes';
end $$;

-- What the database accepts: choices are a JSON object of a sane size, and only a finished lookup
-- has a check or choices.
do $$
begin
  begin
    update roof_lookups set choices = '[1, 2]' where id = 'f3200000-0000-0000-0000-000000000001';
    raise exception 'choices that are not an object should be refused';
  exception when check_violation then null;
  end;
  begin
    update roof_lookups set choices = jsonb_build_object('pad', repeat('x', 20001)) where id = 'f3200000-0000-0000-0000-000000000001';
    raise exception 'choices over 20,000 characters should be refused';
  exception when check_violation then null;
  end;
  begin
    update roof_lookups set confirmed_at = now() where id = 'f3200000-0000-0000-0000-000000000003';
    raise exception 'a lookup still running should not be checked';
  exception when check_violation then null;
  end;
  begin
    update roof_lookups set choices = '{"overhangIn": 12}' where id = 'f3200000-0000-0000-0000-000000000003';
    raise exception 'a lookup still running should not have choices';
  exception when check_violation then null;
  end;
  begin
    insert into roof_lookups (created_by, address, address_key, status, result, confirmed_by)
    values ('00000000-0000-0000-0000-0000000003a3', '43 Test Ln', '43 test ln', 'done', '{}', '00000000-0000-0000-0000-0000000003a3');
    raise exception 'who checked the house without when should be refused';
  exception when check_violation then null;
  end;
end $$;
-- An update that names a checker without a check is put right instead (no check, no checker).
update roof_lookups set confirmed_by = :'est1' where id = 'f3200000-0000-0000-0000-000000000001';
do $$ begin
  assert (select confirmed_by is null from roof_lookups where id = 'f3200000-0000-0000-0000-000000000001'), 'a checker without a check is cleared';
end $$;

set role authenticated;

-- est1 checks the house and saves the choices on their own lookup, naming someone else as the checker.
select set_config('request.jwt.claim.sub', :'est1', false);
update roof_lookups
   set confirmed_at = now(), confirmed_by = :'owner',
       choices = '{"overhangIn": 18, "roles": {"f3-4": "garage"}, "faces": {"house": {"excluded": [3, 4, 5], "unmatchedOut": false}}}'
 where id = 'f3200000-0000-0000-0000-000000000001';
-- ...and tries the other estimator's lookup: RLS finds no row, so nothing changes.
update roof_lookups set confirmed_at = now(), choices = '{"overhangIn": 6}' where id = 'f3200000-0000-0000-0000-000000000002';
-- Nothing else about a lookup can be changed, even on their own lookup.
do $$
begin
  begin
    update roof_lookups set status = 'failed' where id = 'f3200000-0000-0000-0000-000000000001';
    raise exception 'an estimator should not change a lookup''s status';
  exception when insufficient_privilege then null;
  end;
  begin
    update roof_lookups set result = '{"footprintM2": 1}' where id = 'f3200000-0000-0000-0000-000000000001';
    raise exception 'an estimator should not change a lookup''s result';
  exception when insufficient_privilege then null;
  end;
  begin
    update roof_lookups set created_by = '00000000-0000-0000-0000-0000000003a4' where id = 'f3200000-0000-0000-0000-000000000001';
    raise exception 'an estimator should not hand a lookup to someone else';
  exception when insufficient_privilege then null;
  end;
  begin
    update roof_lookups set address = '1 Other St', address_key = '1 other st' where id = 'f3200000-0000-0000-0000-000000000001';
    raise exception 'an estimator should not change a lookup''s address';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into roof_lookups (created_by, address, address_key, status) values ('00000000-0000-0000-0000-0000000003a3', '1 Other St', '1 other st', 'done');
    raise exception 'a direct insert should still be refused';
  exception when insufficient_privilege then null;
  end;
  begin
    delete from roof_lookups where id = 'f3200000-0000-0000-0000-000000000001';
    raise exception 'a direct delete should be refused';
  exception when insufficient_privilege then null;
  end;
end $$;
do $$ begin
  assert (select count(*) from roof_lookups where id::text like 'f3200000-%') = 2, 'est1 still sees only their own lookups';
end $$;

-- The office reads and updates every lookup (they work on every estimate).
select set_config('request.jwt.claim.sub', :'office', false);
do $$ begin
  assert (select count(*) from roof_lookups where id::text like 'f3200000-%') = 3, 'the office sees every lookup';
end $$;
update roof_lookups set choices = '{"overhangIn": 12, "roles": {}, "faces": {}}' where id = 'f3200000-0000-0000-0000-000000000002';

-- The owner too: the owner checks est2's house.
select set_config('request.jwt.claim.sub', :'owner', false);
update roof_lookups set confirmed_at = now() where id = 'f3200000-0000-0000-0000-000000000002';

-- A crew sees no lookup and changes none.
select set_config('request.jwt.claim.sub', :'crew', false);
do $$ begin
  assert (select count(*) from roof_lookups) = 0, 'a crew sees no lookup';
end $$;
update roof_lookups set confirmed_at = now(), choices = '{"overhangIn": 0}' where id::text like 'f3200000-%';

-- The public: nothing at all.
reset role;
select set_config('request.jwt.claim.sub', '', false);
set role anon;
do $$
begin
  begin
    perform 1 from roof_lookups;
    raise exception 'the public should not read lookups';
  exception when insufficient_privilege then null;
  end;
  begin
    update roof_lookups set choices = '{}' where id = 'f3200000-0000-0000-0000-000000000001';
    raise exception 'the public should not save choices';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

do $$ begin
  assert (select choices->>'overhangIn' from roof_lookups where id = 'f3200000-0000-0000-0000-000000000001') = '18', 'the estimator saved the choices on their own lookup';
  assert (select choices #>> '{roles,f3-4}' from roof_lookups where id = 'f3200000-0000-0000-0000-000000000001') = 'garage', 'with what is under each part';
  assert (select confirmed_at is not null from roof_lookups where id = 'f3200000-0000-0000-0000-000000000001'), 'and the house check';
  assert (select confirmed_by from roof_lookups where id = 'f3200000-0000-0000-0000-000000000001') = '00000000-0000-0000-0000-0000000003a3',
         'who checked the house is who saved the check, not who they said';
  assert (select status from roof_lookups where id = 'f3200000-0000-0000-0000-000000000001') = 'done', 'the status is unchanged';
  assert (select result from roof_lookups where id = 'f3200000-0000-0000-0000-000000000001') = '{"footprintM2": 217}', 'the result is unchanged';
  assert (select choices from roof_lookups where id = 'f3200000-0000-0000-0000-000000000002') = '{"overhangIn": 12, "roles": {}, "faces": {}}',
         'another estimator''s lookup has the office''s choices, not est1''s or the crew''s';
  assert (select confirmed_by from roof_lookups where id = 'f3200000-0000-0000-0000-000000000002') = '00000000-0000-0000-0000-0000000003a1', 'the owner checked it';
  assert (select confirmed_at is null and choices is null from roof_lookups where id = 'f3200000-0000-0000-0000-000000000003'), 'the running lookup is untouched';
end $$;

-- Saying it is not the house (Tap the right roof) clears who checked it too; and est1 still
-- cannot check another estimator's lookup.
set role authenticated;
select set_config('request.jwt.claim.sub', :'est1', false);
update roof_lookups set confirmed_at = null where id = 'f3200000-0000-0000-0000-000000000001';
update roof_lookups set confirmed_at = now() where id = 'f3200000-0000-0000-0000-000000000002';
reset role;
do $$ begin
  assert (select confirmed_at is null and confirmed_by is null from roof_lookups where id = 'f3200000-0000-0000-0000-000000000001'), 'not the house: no check, no checker';
  assert (select confirmed_by from roof_lookups where id = 'f3200000-0000-0000-0000-000000000002') = '00000000-0000-0000-0000-0000000003a1', 'est1 cannot check another estimator''s lookup';
end $$;
-- A choices-only save keeps who checked the house: the owner saves choices naming est1 as the checker.
set role authenticated;
select set_config('request.jwt.claim.sub', :'owner', false);
update roof_lookups set choices = '{"overhangIn": 6}', confirmed_by = :'est1' where id = 'f3200000-0000-0000-0000-000000000002';
reset role;
select set_config('request.jwt.claim.sub', '', false);
do $$ begin
  assert (select confirmed_by from roof_lookups where id = 'f3200000-0000-0000-0000-000000000002') = '00000000-0000-0000-0000-0000000003a1',
         'saving the choices keeps who checked the house (it cannot be rewritten without checking again)';
  assert (select choices->>'overhangIn' from roof_lookups where id = 'f3200000-0000-0000-0000-000000000002') = '6', 'the owner saved the choices';
end $$;

-- Who checked the house can't be erased while the check stays, and a check can't be backdated: the
-- estimator checks their own lookup again, then tries both straight through the API.
set role authenticated;
select set_config('request.jwt.claim.sub', :'est1', false);
update roof_lookups set confirmed_at = '2019-01-01T00:00:00Z' where id = 'f3200000-0000-0000-0000-000000000001';
reset role;
do $$ begin
  assert (select confirmed_at > now() - interval '1 minute' from roof_lookups where id = 'f3200000-0000-0000-0000-000000000001'),
         'a check is dated when it is saved, not when the phone says';
  assert (select confirmed_by from roof_lookups where id = 'f3200000-0000-0000-0000-000000000001') = '00000000-0000-0000-0000-0000000003a3', 'by who saved it';
end $$;
set role authenticated;
update roof_lookups set confirmed_by = null where id = 'f3200000-0000-0000-0000-000000000001';
update roof_lookups set confirmed_by = null, choices = '{"overhangIn": 12}' where id = 'f3200000-0000-0000-0000-000000000001';
reset role;
select set_config('request.jwt.claim.sub', '', false);
do $$ begin
  assert (select confirmed_at is not null and confirmed_by = '00000000-0000-0000-0000-0000000003a3' from roof_lookups where id = 'f3200000-0000-0000-0000-000000000001'),
         'who checked the house stays while the check does (it is cleared only with the check, or when that user is deleted)';
end $$;

-- The server (service role, no signed-in user) copies a check as it was: a New lookup of the same
-- outline keeps who checked the house and when.
insert into roof_lookups (id, created_by, address, address_key, status, result) values
  ('f3200000-0000-0000-0000-000000000004', :'est2', '41 Test Ln, Newark, DE 19711', '41 test ln newark de 19711', 'done', '{"footprintM2": 181}');
update roof_lookups n set confirmed_at = o.confirmed_at, confirmed_by = o.confirmed_by
  from roof_lookups o where o.id = 'f3200000-0000-0000-0000-000000000002' and n.id = 'f3200000-0000-0000-0000-000000000004';
do $$ begin
  assert (select n.confirmed_at = o.confirmed_at and n.confirmed_by = o.confirmed_by
          from roof_lookups n, roof_lookups o where n.id = 'f3200000-0000-0000-0000-000000000004' and o.id = 'f3200000-0000-0000-0000-000000000002'),
         'the server copies the check as it was';
end $$;

-- Deleting a user who checked someone else's lookup clears who checked it (on delete set null) and
-- keeps the check, also from a session that carries a signed-in user's claims (a function the API
-- calls, or SQL run as someone): who checked goes only with the user it names.
\set office2 '00000000-0000-0000-0000-0000000003a6'
\set office3 '00000000-0000-0000-0000-0000000003a7'
insert into auth.users (id) values (:'office2'), (:'office3');
insert into profiles (id, role, full_name) values (:'office2', 'office', 'Office Check Two'), (:'office3', 'office', 'Office Check Three');
insert into roof_lookups (id, created_by, address, address_key, status, result) values
  ('f3200000-0000-0000-0000-000000000005', :'est2', '44 Test Ln, Newark, DE 19711', '44 test ln newark de 19711', 'done', '{"footprintM2": 150}'),
  ('f3200000-0000-0000-0000-000000000006', :'est2', '45 Test Ln, Newark, DE 19711', '45 test ln newark de 19711', 'done', '{"footprintM2": 160}');
set role authenticated;
select set_config('request.jwt.claim.sub', :'office2', false);
update roof_lookups set confirmed_at = now() where id = 'f3200000-0000-0000-0000-000000000005';
select set_config('request.jwt.claim.sub', :'office3', false);
update roof_lookups set confirmed_at = now() where id = 'f3200000-0000-0000-0000-000000000006';
reset role;
do $$ begin
  assert (select confirmed_by from roof_lookups where id = 'f3200000-0000-0000-0000-000000000005') = '00000000-0000-0000-0000-0000000003a6', 'the office checked est2''s lookup';
  assert (select confirmed_by from roof_lookups where id = 'f3200000-0000-0000-0000-000000000006') = '00000000-0000-0000-0000-0000000003a7', 'and another office user another';
end $$;
-- The owner's claims on the session, as the per-claim setting: the first office user is deleted.
select set_config('request.jwt.claim.sub', :'owner', false);
delete from auth.users where id = :'office2';
-- As the JSON claims PostgREST sets: the second is deleted.
select set_config('request.jwt.claim.sub', '', false);
select set_config('request.jwt.claims', json_build_object('sub', :'owner', 'role', 'authenticated')::text, false);
delete from auth.users where id = :'office3';
select set_config('request.jwt.claims', '', false);
do $$ begin
  assert not exists (select 1 from auth.users where id in ('00000000-0000-0000-0000-0000000003a6', '00000000-0000-0000-0000-0000000003a7')), 'both users are deleted';
  assert (select confirmed_by is null and confirmed_at is not null from roof_lookups where id = 'f3200000-0000-0000-0000-000000000005'),
         'who checked is cleared with the user, and the check stays';
  assert (select confirmed_by is null and confirmed_at is not null from roof_lookups where id = 'f3200000-0000-0000-0000-000000000006'),
         'with the claims as JSON too';
end $$;
-- The other guarantees hold. Signed in as the owner: a check whose checker is gone can't be claimed
-- without checking again; who checked can't be erased or replaced while that user exists; and a
-- check made again (with a backdated time and someone else's name sent) is now, by who saved it.
set role authenticated;
select set_config('request.jwt.claim.sub', :'owner', false);
update roof_lookups set confirmed_by = :'owner' where id = 'f3200000-0000-0000-0000-000000000005';
update roof_lookups set confirmed_by = null, choices = '{"overhangIn": 9}' where id = 'f3200000-0000-0000-0000-000000000002';
update roof_lookups set confirmed_by = :'est2' where id = 'f3200000-0000-0000-0000-000000000002';
update roof_lookups set confirmed_at = '2019-01-01T00:00:00Z', confirmed_by = :'est2' where id = 'f3200000-0000-0000-0000-000000000006';
reset role;
select set_config('request.jwt.claim.sub', '', false);
do $$ begin
  assert (select confirmed_by is null and confirmed_at is not null from roof_lookups where id = 'f3200000-0000-0000-0000-000000000005'),
         'a check whose checker is gone can''t be claimed without checking again';
  assert (select confirmed_by from roof_lookups where id = 'f3200000-0000-0000-0000-000000000002') = '00000000-0000-0000-0000-0000000003a1'
     and (select choices->>'overhangIn' from roof_lookups where id = 'f3200000-0000-0000-0000-000000000002') = '9',
         'who checked stays while that user exists (the choices are saved)';
  assert (select confirmed_at > now() - interval '1 minute' and confirmed_by = '00000000-0000-0000-0000-0000000003a1'
          from roof_lookups where id = 'f3200000-0000-0000-0000-000000000006'),
         'checked again: dated when saved, by who saved it';
end $$;

-- The grants as production will have them (every new object is granted to the API roles).
do $$ begin
  assert not has_table_privilege('anon', 'roof_lookups', 'select'), 'the public cannot read lookups';
  assert not has_table_privilege('anon', 'roof_lookups', 'update') and not has_any_column_privilege('anon', 'roof_lookups', 'update'), 'nor change them';
  assert has_table_privilege('authenticated', 'roof_lookups', 'select'), 'signed-in people read lookups (RLS decides which)';
  assert not has_table_privilege('authenticated', 'roof_lookups', 'insert') and not has_table_privilege('authenticated', 'roof_lookups', 'delete'),
         'and never insert or delete one';
  assert has_column_privilege('authenticated', 'roof_lookups', 'confirmed_at', 'update')
     and has_column_privilege('authenticated', 'roof_lookups', 'confirmed_by', 'update')
     and has_column_privilege('authenticated', 'roof_lookups', 'choices', 'update'), 'they update the check and the choices';
  assert not has_column_privilege('authenticated', 'roof_lookups', 'status', 'update')
     and not has_column_privilege('authenticated', 'roof_lookups', 'result', 'update')
     and not has_column_privilege('authenticated', 'roof_lookups', 'created_by', 'update')
     and not has_column_privilege('authenticated', 'roof_lookups', 'matched_key', 'update'), 'and nothing else';
end $$;
\echo '  ok'

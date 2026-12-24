-- Garage screen (20261226000001_garage_screen.sql, 20261227000001_garage_screen_privacy.sql, docs/garage-screen.md): the day's jobs on a TV,
-- by a private link and no sign-in. What this holds:
--   1. Only the server's key runs garage_screen_read. Nobody signed in reads the link's hash; the owner
--      alone changes the link and the settings; the owner and the office alone read and write messages.
--   2. A link that is unknown, replaced or turned off gives exactly {"on": false}.
--   3. The answer holds only the listed keys, at every level, and nothing of the money, phones, emails,
--      first names, notes and codes seeded in every field a person types.
--   4. The function reads as the owner and puts the caller back: before, after, and after an error.
--   5. Its jobs are the crews' own: what crew A and crew B read on their phones, together with the jobs
--      no crew has; their days too.
--   6. The parts are read once, kept 15 minutes; nothing else in the database changes; it is quick.
-- Made-up customers, streets and 555 numbers. Every id here is new: bookings GS0x on a source of their
-- own (serviceminder.pk9g), customers GS-8xx, proposals 679xxx.

\set office '00000000-0000-0000-0000-0000000f1901'
\set owner  '00000000-0000-0000-0000-0000000f1902'
\set crewa  '00000000-0000-0000-0000-0000000f1903'
\set crewb  '00000000-0000-0000-0000-0000000f1904'
\set estim  '00000000-0000-0000-0000-0000000f1905'
delete from app_settings where key = 'schedule.source';
insert into auth.users (id) values (:'office'), (:'owner'), (:'crewa'), (:'crewb'), (:'estim');
insert into profiles (id, role, full_name) values
  (:'office', 'office', 'Office PK9G'), (:'owner', 'owner', 'Owner PK9G'), (:'crewa', 'crew', 'Crew Lead PK9G-A'), (:'crewb', 'crew', 'Crew Lead PK9G-B'),
  (:'estim', 'estimator', 'Estimator PK9G');
insert into crews (id, name, size, blended_hourly_cost) values
  ('f1900000-0000-0000-0000-00000000000a', 'Crew PK9G-A', 2, 35), ('f1900000-0000-0000-0000-00000000000b', 'Crew PK9G-B', 2, 35);
insert into crew_members (crew_id, profile_id, is_lead) values
  ('f1900000-0000-0000-0000-00000000000a', :'crewa', true), ('f1900000-0000-0000-0000-00000000000b', :'crewb', true);

-- A signed Koala quote, today, for crew A: its area is named by hand, its price and cost are in the quote.
insert into customers (id, first_name, last_name, email, phone, notes) values
  ('f1910000-0000-0000-0000-000000000001', 'Firstnamea', 'Garagetest', 'firstnamea@example.com', '555-010-7701', 'Secretnote one');
insert into properties (id, customer_id, street, city, state, zip) values
  ('f1920000-0000-0000-0000-000000000001', 'f1910000-0000-0000-0000-000000000001', '4 Gate Lane', 'Testville', 'PA', '19001');
insert into estimates (id, customer_id, property_id, estimator_id, status, coefficient_set_id, pricing_snapshot, pricing_snapshot_hash, crew_id, client_doc) values
  ('f1930000-0000-0000-0000-000000000001', 'f1910000-0000-0000-0000-000000000001', 'f1920000-0000-0000-0000-000000000001', :'estim', 'sent',
   (select id from coefficient_sets where status = 'active'), '{}', 'gs-1', 'f1900000-0000-0000-0000-00000000000a', '{"crewNotes": "Secretnote two, gate code 7788"}');
insert into quotes (id, estimate_id, version, status, pdf_path, pdf_sha256, snapshot, public_token_hash, expires_at, sent_by) values
  ('f1940000-0000-0000-0000-000000000001', 'f1930000-0000-0000-0000-000000000001', 1, 'sent', 'x/v1.pdf', 'gs-sha-1',
   '{"input": {"areas": [{"id": "f1950000-0000-0000-0000-000000000001", "name": "Secretnote three attic", "jobType": "attic", "sqft": 1000, "accessLevel": "easy"}]},
     "options": [{"tier": "better", "price": 4321.99, "lines": [
       {"areaId": "f1950000-0000-0000-0000-000000000001", "kind": "material", "product": "cellulose", "description": "Cellulose bags", "qty": 32, "unit": "bags", "cost": 654.32, "hours": 0},
       {"areaId": "f1950000-0000-0000-0000-000000000001", "kind": "material", "product": "accessories", "description": "Baffles $98.76, call 555-010-7702", "qty": 12, "unit": "each", "cost": 98.76, "hours": 0},
       {"areaId": "f1950000-0000-0000-0000-000000000001", "kind": "labor", "product": "cellulose", "description": "Secretnote four", "qty": 1, "unit": "hr", "cost": 321.09, "hours": 9}]}]}',
   'gs-token-1', now() + interval '10 days', :'estim');
update quotes set status = 'signed', signed_tier = 'better', signed_price = 4321.99, signed_at = now() where id = 'f1940000-0000-0000-0000-000000000001';
update jobs set crew_id = 'f1900000-0000-0000-0000-00000000000a', scheduled_start = booking_today(), scheduled_days = 1, crew_notes = 'Secretnote five'
 where quote_id = 'f1940000-0000-0000-0000-000000000001';

insert into app_settings (key, value) values ('schedule.source', '"serviceminder"') on conflict (key) do update set value = excluded.value;
select set_config('px.source', 'serviceminder.pk9g', false), set_config('px.office', :'office', false), set_config('px.owner', :'owner', false),
       set_config('px.crewa', :'crewa', false), set_config('px.crewb', :'crewb', false), set_config('px.estim', :'estim', false),
       set_config('px.crew_a_id', 'f1900000-0000-0000-0000-00000000000a', false), set_config('px.crew_b_id', 'f1900000-0000-0000-0000-00000000000b', false) \gset
\ir proposal_links_helpers.psql

-- A quiet shop until the last step: the installs the suite left in the database wait far away.
create temp table gs_away as select id, starts_at from appointments where kind = 'install' and starts_at > now() - interval '1 day';
set session_replication_role = replica;
update appointments a set starts_at = a.starts_at + interval '90 days' from gs_away w where w.id = a.id;
set session_replication_role = origin;

-- The bookings: GS01 crew A today, every typed field full of what must never show. GS02 the two-crew
-- job: crew A today, crew B tomorrow. GS03 crew B, three days from yesterday, started. GS04 crew A today,
-- done. GS05 no crew, tomorrow. GS06 crew B, moved from today to next week. GS07 cancelled. GS08 crew A,
-- far off. GS09 crew B, done two days ago.
select pg_temp.book('GS01', 'GS-801', 0, '1 Made Up Lane'), pg_temp.book('GS02A', 'GS-802', 0, '2 Made Up Lane'), pg_temp.book('GS02B', 'GS-802', 1, '2 Made Up Lane', 'B'),
       pg_temp.book('GS03', 'GS-803', -1, '3 Made Up Lane', 'B', 'Residential Retrofit', 4320), pg_temp.book('GS04', 'GS-804', 0, '4 Made Up Lane, ask for Firstnamed, spare key on porch'),
       pg_temp.book('GS05', 'GS-805', 1, '5 Made Up Lane', '-'), pg_temp.book('GS06', 'GS-806', 0, '6 Made Up Lane', 'B'), pg_temp.book('GS07', 'GS-807', 0, '7 Made Up Lane'),
       pg_temp.book('GS08', 'GS-808', 60, '8 Made Up Lane'), pg_temp.book('GS09', 'GS-809', -2, '9 Made Up Lane', 'B') \gset
update px_file set r = r || jsonb_build_object(
  'customer_name', 'Firstnameb & Firstnamec Weekday', 'email', 'firstnameb@example.com', 'phone', '555-010-7703',
  'notes', 'Secretnote six: gate code 7788, alarm 9911', 'flash_message', 'Secretnote seven owes $765.43', 'constraints_text', 'Secretnote eight',
  'custom_fields', '{"Gate code": "7788", "Secretnote nine": "Alarm 9911"}'::jsonb, 'service', 'Secretservice Retrofit for Firstnameb', 'timeframe', '8:00 AM - 10:00 AM',
  'crew_parts', '["Fiberglass", "Lockbox 7788", "Firstnameb pays $765.43 call 555-010-7704", "Bonus Rebate"]'::jsonb) where ext = 'GS01';
select pg_temp.sync() is not null as synced \gset
select pg_temp.book('GS06', 'GS-806', 7, '6 Made Up Lane', 'B'), pg_temp.cancel('GS07') \gset
select pg_temp.sync() is not null as synced \gset
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(679001, 'GS-801', current_date - 3, pg_temp.sample() || pg_temp.ln(12, 'Gate code 7788', 11.11) || pg_temp.ln(13, 'Duct Sealing', 222.22, 'Secretnote ten')))) is not null as sold \gset
select pg_temp.roots('{"GS01": 679001}') is not null as rooted \gset
select pg_temp.crew('GS03', false, 'B'), pg_temp.crew('GS04', true, 'A'), pg_temp.crew('GS09', true, 'B') \gset
update jobs set completed_at = now() - interval '2 days', started_at = now() - interval '2 days' where id = pg_temp.job_of('GS09');

-- What p_profile gets from p_sql: how many rows it touched, or the error's code.
create function pg_temp.try(p_profile text, p_sql text, p_role text default 'authenticated') returns text language plpgsql as $$
declare n int;
begin
  perform pg_temp.as_user(p_profile);
  perform set_config('role', p_role, true);
  begin
    execute p_sql;
    get diagnostics n = row_count;
  exception when others then
    reset role;
    return sqlstate;
  end;
  reset role;
  return n::text;
end $$;
create function pg_temp.screen(p_hash text) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  set local role service_role;
  v := garage_screen_read(p_hash);
  reset role;
  return v;
end $$;
create function pg_temp.key(p_job uuid, p_hash text) returns text language sql as $$ select left(md5(p_job || p_hash), 12) $$;
create function pg_temp.keys(v jsonb) returns text language sql as $$ select string_agg(k, ',' order by k) from jsonb_object_keys(v) k $$;
create function pg_temp.job(v jsonb, p_ext text) returns jsonb language sql as $$
  select j from jsonb_array_elements(v->'jobs') j where j->>'key' = pg_temp.key(pg_temp.job_of(p_ext), repeat('a', 64))
$$;
create function pg_temp.err(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql; return 'ran';
exception when others then return sqlstate;
end $$;

-- 1. Who may do what
do $$
declare o text := current_setting('px.owner'); f text := current_setting('px.office'); e text := current_setting('px.estim'); c text := current_setting('px.crewa'); r text;
        a64 text := repeat('a', 64);
begin
  foreach r in array array['anon', 'authenticated'] loop
    assert not has_function_privilege(r, 'garage_screen_read(text)', 'execute'), r || ' never runs the read';
    assert not has_table_privilege(r, 'garage_work', 'select') and not has_table_privilege(r, 'garage_work', 'insert'), r || ' never reads the kept parts';
    assert not has_column_privilege(r, 'garage_screen', 'token_hash', 'select') and not has_table_privilege(r, 'garage_screen', 'update')
       and not has_table_privilege(r, 'garage_screen', 'insert') and not has_table_privilege(r, 'garage_screen', 'delete'), r || ' never reads the hash nor writes the row';
  end loop;
  assert has_function_privilege('service_role', 'garage_screen_read(text)', 'execute');
  assert not has_table_privilege('anon', 'garage_messages', 'select') and not has_table_privilege('anon', 'garage_screen', 'select')
     and not has_function_privilege('anon', 'garage_screen_set_link(text)', 'execute') and not has_function_privilege('anon', 'garage_screen_save(boolean, boolean, boolean)', 'execute'),
    'the public has nothing';

  assert pg_temp.try(o, format('select garage_screen_save(true, true, true)')) = '22023', 'the screen cannot be on before it has a link';
  assert pg_temp.try(o, 'select garage_screen_set_link(''not a hash'')') = '22023';
  foreach r in array array[f, e, c, ''] loop
    assert pg_temp.try(r, format('select garage_screen_set_link(%L)', a64)) = '42501', 'only the owner makes the link';
    assert pg_temp.try(r, 'select garage_screen_save(false, false, false)') = '42501', 'only the owner changes the settings';
    assert pg_temp.try(r, 'select id, is_on from garage_screen') = '0', 'only the owner reads the settings';
  end loop;
  assert pg_temp.try(o, format('select garage_screen_set_link(%L)', a64)) = '1';
  assert pg_temp.try(o, 'select id, is_on, show_last_name, show_street, link_made_at from garage_screen') = '1', 'the owner reads the settings';
  assert pg_temp.try(o, 'select token_hash from garage_screen') = '42501' and pg_temp.try(o, 'select * from garage_screen') = '42501', 'not the hash';
  assert (select count(*) from audit_log l where l::text like '%' || a64 || '%') = 0, 'the hash is never in the audit log';
  assert exists (select 1 from audit_log where action = 'garage_screen.new_link'), 'who made the link is';

  assert pg_temp.try(o, 'insert into garage_messages (body) values (''Safety meeting Friday 7 AM'')') = '1' and pg_temp.try(f, 'insert into garage_messages (body, last_day) values (''Office says hi'', current_date + 1)') = '1';
  assert pg_temp.try(f, 'insert into garage_messages (body, last_day) values (''Long gone'', current_date - 5)') = '1';
  assert pg_temp.try(f, 'insert into garage_messages (body, created_by) values (''x'', null)') = '42501', 'who wrote it is the server''s to say';
  assert (select count(*) from garage_messages where created_by = f::uuid) = 2;
  assert pg_temp.try(e, 'insert into garage_messages (body) values (''x'')') = '42501' and pg_temp.try(c, 'insert into garage_messages (body) values (''x'')') = '42501';
  assert pg_temp.try(e, 'select 1 from garage_messages') = '0' and pg_temp.try(c, 'select 1 from garage_messages') = '0' and pg_temp.try(c, 'delete from garage_messages') = '0';
  foreach r in array array['', ' padded', repeat('x', 91), E'two\nlines'] loop
    assert pg_temp.try(f, format('insert into garage_messages (body) values (%L)', r)) = '23514', 'not a message: ' || r;
  end loop;
  for i in 1..7 loop assert pg_temp.try(f, format('insert into garage_messages (body) values (%L)', 'Filler ' || i)) = '1'; end loop;
  assert pg_temp.try(f, 'insert into garage_messages (body) values (''One too many'')') = 'P0001', 'at most 10';
  assert pg_temp.try(f, 'delete from garage_messages where body like ''Filler%''') = '7';
end $$;

-- 2 and 3. What a link gives
-- Every other table's contents, to prove a read changes only garage_work.
create function pg_temp.rest() returns text language plpgsql as $$
declare t text; one text; every text := '';
begin
  for t in select c.oid::regclass::text from pg_class c where c.relkind = 'r' and c.relnamespace = 'public'::regnamespace and c.relname <> 'garage_work' order by 1 loop
    execute format('select md5(coalesce(string_agg(md5(x::text), '''' order by md5(x::text)), '''')) from %s x', t) into one;
    every := every || one;
  end loop;
  return md5(every);
end $$;
do $$
declare a64 text := repeat('a', 64); b64 text := repeat('b', 64); v jsonb; j jsonb; n jsonb; w text; sweep text; before text := pg_temp.rest(); o text := current_setting('px.owner');
begin
  assert pg_temp.screen(b64) = '{"on": false}' and pg_temp.screen(null) = '{"on": false}' and pg_temp.screen('') = '{"on": false}', 'an unknown link says nothing';
  v := pg_temp.screen(a64);
  assert pg_temp.rest() = before, 'reading changes nothing but the kept parts';
  assert pg_temp.keys(v) = 'jobs,messages,on,show' and pg_temp.keys(v->'show') = 'last_name,street', pg_temp.keys(v);
  for j in select * from jsonb_array_elements(v->'jobs') loop
    assert pg_temp.keys(j)
      = 'booked,completed_at,crew,job_types,key,kind,last_name,materials,products,scheduled_days,scheduled_start,started_at,status,street,town,visits,work', 'a job''s keys: ' || pg_temp.keys(j);
    for n in select * from jsonb_array_elements(j->'visits') loop assert pg_temp.keys(n) = 'crew,days,parts,starts_at,street,timeframe,town', 'a visit''s keys: ' || pg_temp.keys(n); end loop;
    for n in select * from jsonb_array_elements(j->'materials') loop assert pg_temp.keys(n) = 'name,product,qty,unit', 'a material''s keys: ' || pg_temp.keys(n); end loop;
  end loop;
  -- (The made-up keys and the times of day are digits by chance: looked at above, left out of the sweep.)
  sweep := regexp_replace(v::text, '"(key|started_at|completed_at|starts_at)": "[^"]*"', '', 'g');
  foreach w in array array['firstname', 'spare key', 'secretnote', 'secretservice', '555', '@', '$', '7788', '9911', 'lockbox', 'alarm', 'rebate', 'code', '4321', '654.32', '98.76', '321.09', '765', '2700', '4510', '222.22', '11.11', 'LNFT'] loop
    assert position(lower(w) in lower(sweep)) = 0, format('%s is on the screen: %s', w, substr(sweep, greatest(1, position(lower(w) in lower(sweep)) - 80), 200));
  end loop;
  assert not exists (select 1 from jobs x where position(x.id::text in v::text) > 0), 'no real id leaves';

  j := pg_temp.job(v, 'GS01');
  assert j->>'last_name' = 'Weekday' and j->>'street' = '1 Made Up Lane' and j->>'town' = 'Testville' and j->>'crew' = 'Crew PK9G-A' and j->>'kind' = 'booked', j::text;
  assert j->'visits'->0->'parts' = '["Fiberglass"]' and j->'visits'->0->>'timeframe' = '8:00 AM - 10:00 AM', j::text;
  assert j->'work' @> '["Residential Retrofit", "Fiberglass", "Home Air Sealing", "Duct Sealing"]', 'the parts sold: ' || (j->>'work');
  select x into j from jsonb_array_elements(v->'jobs') x where x->>'last_name' = 'Garagetest';
  assert j->>'street' = '4 Gate Lane' and j->>'kind' = 'signed' and j->'job_types' = '["attic"]' and j->'products' = '["cellulose", "accessories"]', j::text;
  assert j->'materials' = '[{"qty": 32, "name": "Cellulose bags", "unit": "bags", "product": "cellulose"}, {"qty": 12, "name": null, "unit": "each", "product": "accessories"}]', j::text;
  assert v->'messages' = '["Safety meeting Friday 7 AM", "Office says hi"]', 'messages past their last day are left out: ' || (v->>'messages');

  assert pg_temp.job(v, 'GS02A') = pg_temp.job(v, 'GS02B') and jsonb_array_length(pg_temp.job(v, 'GS02A')->'visits') = 2, 'two crews, one job';
  assert (select string_agg(x->>'crew', '+' order by x->>'crew') from jsonb_array_elements(pg_temp.job(v, 'GS02A')->'visits') x) = 'Crew PK9G-A+Crew PK9G-B';
  assert pg_temp.job(v, 'GS03')->>'status' = 'in_progress' and jsonb_array_length(pg_temp.job(v, 'GS03')->'visits'->0->'days') = 3;
  assert pg_temp.job(v, 'GS04')->>'street' = '4 Made Up Lane' and pg_temp.job(v, 'GS04')->'visits'->0->>'street' = '4 Made Up Lane', 'the street without what was typed after it: ' || pg_temp.job(v, 'GS04')::text;
  assert pg_temp.job(v, 'GS04')->>'status' = 'completed' and pg_temp.job(v, 'GS09')->>'status' = 'completed' and pg_temp.job(v, 'GS05')->>'crew' is null;
  assert (pg_temp.job(v, 'GS06')->>'scheduled_start')::date >= booking_today() + 6, 'moved';
  assert pg_temp.job(v, 'GS07') is null and pg_temp.job(v, 'GS08') is null, 'cancelled, and far off, are not there';

  -- The switches take names and streets out here, not on the page.
  assert pg_temp.try(o, 'select garage_screen_save(true, false, true)') = '1';
  v := pg_temp.screen(a64);
  assert position('Garagetest' in v::text) = 0 and position('Weekday' in v::text) = 0 and position('Made Up Lane' in v::text) > 0, 'no names';
  assert pg_temp.try(o, 'select garage_screen_save(true, true, false)') = '1';
  v := pg_temp.screen(a64);
  assert position('Made Up Lane' in v::text) = 0 and position('Gate Lane' in v::text) = 0 and position('Weekday' in v::text) > 0, 'no streets';
  assert pg_temp.try(o, 'select garage_screen_save(false, true, true)') = '1';
  assert pg_temp.screen(a64) = '{"on": false}', 'turned off';
  assert pg_temp.try(o, 'select garage_screen_save(true, true, true)') = '1' and pg_temp.screen(a64)->>'on' = 'true', 'turned on again, the same link';
  assert pg_temp.try(o, format('select garage_screen_set_link(%L)', b64)) = '1' and pg_temp.screen(a64) = '{"on": false}' and pg_temp.screen(b64)->>'on' = 'true', 'a new link stops the old one';
  assert pg_temp.try(o, format('select garage_screen_set_link(%L)', a64)) = '1';
end $$;

-- 4. Who the caller is, before and after: nobody, or whoever it was; and after an error
do $$
declare a64 text := repeat('a', 64); who text; was text;
begin
  foreach who in array array['', current_setting('px.crewb')] loop
    perform set_config('request.jwt.claim.sub', who, true);
    was := (select count(*)::text from crew_booked_job_view);
    assert pg_temp.screen(a64)->>'on' = 'true';
    assert coalesce(current_setting('request.jwt.claim.sub', true), '') = who, 'the caller is put back';
    assert (select count(*)::text from crew_booked_job_view) = was and (who <> '' or was = '0'), 'and reads what it read before';
  end loop;
  perform set_config('request.jwt.claim.sub', '', true);
  -- An error in the middle of the read, once it reads as the owner.
  alter table garage_work add constraint garage_work_test check (cardinality(parts) < 0) not valid;
  delete from garage_work;
  assert pg_temp.err(format('select garage_screen_read(%L)', a64)) = '23514', 'the read fails';
  assert coalesce(current_setting('request.jwt.claim.sub', true), '') = '' and (select count(*) from crew_booked_job_view) = 0, 'an error leaves nobody signed in';
  alter table garage_work drop constraint garage_work_test;
  update profiles set active = false where role = 'owner';
  assert pg_temp.err(format('select garage_screen_read(%L)', a64)) = 'P0001', 'with no owner the read fails, and does not say the screen is off';
  assert pg_temp.err(format('select garage_screen_read(%L)', repeat('c', 64))) = 'ran';
  raise exception 'undo' using errcode = 'P0099';
exception when sqlstate 'P0099' then null;
end $$;

-- 5. The crews' own jobs: every job crew A or crew B reads and the screen would hold, and no other but
-- those with no crew; with the same start, days and status, and every day either crew has.
create temp table gs_phone (who text, job_id uuid, status text, days jsonb);
grant all on gs_phone to public;
do $$
declare who text; a64 text := repeat('a', 64); v jsonb; missing text; extra text;
begin
  foreach who in array array['px.crewa', 'px.crewb'] loop
    perform pg_temp.as_user(current_setting(who));
    set local role authenticated;
    insert into gs_phone select who, b.job_id, b.status::text, (select coalesce(jsonb_agg(d order by d), '[]') from jsonb_array_elements(b.bookings) x, jsonb_array_elements(x->'days') d) from crew_booked_job_view b;
    insert into gs_phone select who, s.job_id, min(s.status::text), jsonb_build_array(min(s.scheduled_start)) from crew_job_view s where not exists (select 1 from gs_phone p where p.job_id = s.job_id) group by s.job_id;
    reset role;
  end loop;
  v := pg_temp.screen(a64);
  select string_agg(p.job_id::text || p.days::text, ', ') into missing from gs_phone p
   where not exists (select 1 from jsonb_array_elements(v->'jobs') j where j->>'key' = pg_temp.key(p.job_id, a64) and j->>'status' = p.status
                        and p.days <@ (case when j->>'booked' = 'true' then (select jsonb_agg(d) from jsonb_array_elements(j->'visits') x, jsonb_array_elements(x->'days') d) else jsonb_build_array(j->'scheduled_start') end))
     and p.job_id <> pg_temp.job_of('GS08') and p.status <> 'cancelled';
  -- (A phone gets a cancelled job too, and lists it nowhere.)
  assert missing is null, 'on a phone and not on the screen: ' || missing;
  select string_agg(j::text, ', ') into extra from jsonb_array_elements(v->'jobs') j
   where j->'crew' <> 'null' and j->>'crew' like 'Crew PK9G%' and not exists (select 1 from gs_phone p where j->>'key' = pg_temp.key(p.job_id, a64));
  assert extra is null, 'on the screen and on no phone: ' || extra;
  assert (select count(distinct job_id) from gs_phone where status <> 'cancelled') = 8, 'GS01 to GS04, GS06, GS08, GS09 and the signed job: ' || (select count(distinct job_id) from gs_phone);
end $$;

-- 6. The parts are kept 15 minutes, a new job's are read at once
do $$
declare a64 text := repeat('a', 64); g uuid := pg_temp.job_of('GS01'); first timestamptz;
begin
  perform pg_temp.screen(a64);
  assert (select count(*) from garage_work) = (select count(*) from jsonb_array_elements(pg_temp.screen(a64)->'jobs') j where j->>'kind' <> 'loose' ), 'one row a job';
  update garage_work set read_at = now() - interval '14 minutes', parts = '{"Kept"}';
  assert pg_temp.job(pg_temp.screen(a64), 'GS01')->'work' = '["Kept"]', 'still the kept ones';
  update garage_work set read_at = now() - interval '16 minutes' where job_id = g;
  assert pg_temp.job(pg_temp.screen(a64), 'GS01')->'work' @> '["Duct Sealing"]' , 'read again';
  update garage_work set parts = '{"Kept"}';
  delete from garage_work where job_id = pg_temp.job_of('GS03');
  perform pg_temp.screen(a64);
  assert exists (select 1 from garage_work where job_id = pg_temp.job_of('GS03')), 'a new job is read at once';
  assert not exists (select 1 from garage_work where job_id in (select id from jobs where status = 'cancelled')), 'a job no longer wanted leaves';
end $$;

-- Customers' last names, and the words a visitor may read
do $$
declare r record;
begin
  for r in select * from (values
    ('Pat Lee', true, 'Lee'), ('Lee, Pat', true, 'Lee'), ('Pat & Sam Lee', true, 'Lee'), ('Pat and Sam Lee', true, 'Lee'), ('Pat Lee & Sam', true, 'Lee'), ('Pat', true, null),
    ('Mary Ann Smith', true, 'Smith'), ('Pat van der Berg', true, 'van der Berg'), ('Pat Lee Jr.', true, 'Lee'), ('Lee, Mary Ann', true, 'Lee'), ('Pat Lee (gate 1234)', true, 'Lee'),
    ('Pat Lee 555-010-7705', true, null), ('Pat Price', true, 'Price'), ('', true, null), (null, true, null), ('Pat & Sam', true, null),
    ('Lee', false, 'Lee'), ('van der Berg', false, 'van der Berg'), ('Lee & Cho', false, 'Lee'), ('Sam Lee', false, 'Lee'), ('Lee, Pat', false, 'Lee'),
    -- A second person or a note after the name, however it is set apart.
    ('Pat Lee - Sam', true, 'Lee'), ('Pat Lee – Sam', true, 'Lee'), ('Pat Lee: Sam', true, 'Lee'), ('Pat Lee [wife Sam]', true, 'Lee'), ('Pat Lee ''Sam''', true, 'Lee'), ('Pat Lee “Sam”', true, 'Lee'),
    ('Pat Lee c/o Sam', true, 'Lee'), ('Pat Lee care of Sam', true, 'Lee'), ('Pat Lee and son Sam', true, 'Lee'), ('Pat Lee wife Sam', true, 'Lee'), ('Pat Lee or Sam', true, 'Lee'), ('Pat Lee w/ Sam', true, 'Lee'),
    ('Pat Lee, Sam, Kim', true, 'Lee'), ('Pat Lee | Sam', true, 'Lee'), (E'Pat Lee\nSam', true, 'Lee'), ('Pat Lee, Jr. - Sam', true, 'Lee'), ('Pat [Sam] Lee', true, 'Lee'), ('van der Berg, Pat', true, 'van der Berg'),
    ('Pat Lee-Cho', true, 'Lee-Cho'), ('Pat O''Lee', true, 'O''Lee'), ('Lee, Mary A.', true, 'Lee'), ('Lee, Pat & Sam', true, 'Lee'),
    ('Pat Lee. Sam', true, 'Lee'), ('Pat Lee @ Sam', true, 'Lee'), ('Pat Lee \ Sam', true, 'Lee'), ('Pat Lee ‐ Sam', true, 'Lee'), ('Pat Lee − Sam', true, 'Lee'), ('Pat Lee Jr. Sam', true, 'Lee'), ('Pat Lee realtor Sam', true, 'Lee'),
    ('Pat Lee girlfriend Sam', true, 'Lee'), ('Pat Lee manager Sam', true, 'Lee'), ('Pat Lee Realtor Sam', true, 'Lee'), ('Lee realtor Sam', false, 'Lee'), ('Pat Lee‐Cho', true, 'Lee-Cho'), ('Pat St. John', true, 'St. John'), ('Wm. Lee', true, 'Lee'),
    -- A title is no first name.
    ('Mrs. Pat Lee', true, 'Lee'), ('Dr. Pat Lee', true, 'Lee'), ('Mr. & Mrs. Lee', true, 'Lee'), ('Mr and Mrs Pat Lee', true, 'Lee'), ('Lee, Dr. Pat', true, 'Lee'), ('Pat & Dr. Sam Lee', true, 'Lee'), ('Dr. Lee', false, 'Lee'),
    ('Mrs. Pat', true, null), ('Dr. Pat', true, null), ('Ms Pat', true, null), ('Mrs. Pat & Sam', true, null),
    ('Maria de los Santos', true, 'de los Santos'), ('pat lee', true, 'lee'), ('Mary Ann smith', true, 'smith'),
    -- Another word between the names, or too many: whose name comes last cannot be told.
    ('Pat Lee bookkeeper Sam', true, null), ('Pat Lee Bookkeeper Sam', true, null), ('Lee. Pat', true, null),
    -- Which word is the last name cannot be told: nothing shows.
    ('Pat, Sam Lee', true, null), ('Pat, Sam, Kim Lee', true, null), ('Pat, Sam & Kim Lee', true, null), ('Lee - Pat', true, null), ('Sam c/o Pat Lee', true, null), ('Pat & Kim, Sam', true, null),
    -- A company, a household or a tag is nobody's last name: the street leads instead.
    ('Lee Family Trust', true, null), ('Pat Lee Trust', true, null), ('The Lee Family', true, null), ('Lee Family', true, null), ('Pat Lee Estate', true, null), ('Pat Lee Residence', true, null), ('Pat Lee Living Trust', true, null), ('Pat Lee NEW', true, null), ('Pat Lee VIP', true, null), ('Pat Lee Rental', true, null), ('Pat Lee Deposit', true, null),
    ('Test Homes LLC', true, null), ('Test Homes, L.L.C.', true, null), ('Testerly LLC', false, null), ('Test Property Management', true, null), ('The Test Group', true, null), ('Koala Test Church', true, null), ('Test Plumbers Inc. - Pat', true, null), ('Lee Family Trust', false, null), ('The Test Homes', false, null),
    ('Pat Lee - VIP', true, 'Lee'), ('Pat Lee, Trust', true, 'Lee'), ('Pat Theodore', true, 'Theodore'), ('Pat Newton', true, 'Newton'),
    -- "n" and "y" for "and"; a middle initial is none.
    ('Pat Lee n Sam', true, 'Lee'), ('Pat Lee ''n'' Sam', true, 'Lee'), ('Pat n Sam Lee', true, 'Lee'), ('Pat Lee y Sam', true, 'Lee'), ('Pat Lee N Sam', true, null), ('Pat N Lee', true, 'Lee'), ('Pat N. Lee', true, 'Lee'), ('Pat n Sam', true, null),
    ('Pat & Sam Lee', false, 'Lee'), ('Lee - Pat', false, 'Lee'), ('Lee c/o Pat', false, 'Lee'), ('Lee [Pat]', false, 'Lee'), ('Pat, Sam Lee', false, null), ('van der Berg & Lee', false, 'van der Berg')) x(n, f, want) loop
    assert garage_last_name(r.n, r.f) is not distinct from r.want, format('%s: %s, not %s', r.n, garage_last_name(r.n, r.f), r.want);
  end loop;
  for r in select * from (values
    ('Fiberglass', 'words', 'Fiberglass'), ('Closed Cell 2" LP', 'words', 'Closed Cell 2" LP'), ('R-49', 'words', 'R-49'), ('8:00 AM - 10:00 AM', 'words', '8:00 AM - 10:00 AM'),
    ('Air Seal Rebate', 'words', null), ('Gate 12', 'words', null), ('Call 555-010-7706', 'words', null), ('555 010 7706', 'words', null), ('(555) 010-7706', 'words', null), ('a@example.com', 'words', null),
    ('2700.00', 'words', null), ('450 dollars', 'words', null), ('Key under mat', 'words', null),
    ('12 Gate Lane', 'place', '12 Gate Lane'), ('Gateway Ct', 'place', 'Gateway Ct'), ('12 Elm Rd gate code 12', 'place', null), ('12 Elm Rd gate #12', 'place', null), ('12 Elm Rd, alarm 9911', 'place', null),
    ('Safety meeting Friday 7 AM', 'message', 'Safety meeting Friday 7 AM'), ('Dress code Friday', 'message', 'Dress code Friday'), ('Alarm code 4411', 'message', null), ('Call 555-010-7706', 'message', null),
    ('12 Pin Oak Ln', 'place', '12 Pin Oak Ln'), ('1204 Elm Rd Apt 302', 'place', '1204 Elm Rd Apt 302'), ('12 Elm Rd, Testville, PA 19001', 'place', '12 Elm Rd, Testville, PA 19001'), ('1200 US-202', 'place', '1200 US-202'), ('12 Elm St #302', 'place', '12 Elm St #302'), ('412 County Road 412', 'place', '412 County Road 412'), ('4711 Route 100', 'place', '4711 Route 100'),
    ('12 Elm Rd, 4451 side door', 'place', null), ('12 Elm Rd lb 4451', 'place', null), ('12 Elm Rd pin: 44', 'place', null), ('12 Elm Rd *4451', 'place', null),
    ('Trucks washed by noon', 'message', 'Trucks washed by noon'), ('Closed 12/24/2026', 'message', 'Closed 12/24/2026'), ('The gate code for 12 Elm is 4451', 'message', null), ('4451 is the door code', 'message', null), ('Gate 4451', 'message', null)) x(t, k, want) loop
    assert garage_clean_text(r.t, r.k) is not distinct from r.want, format('%s: %s, not %s', r.t, garage_clean_text(r.t, r.k), r.want);
  end loop;
  -- A code to get in and a phone number, however they are written, on every kind of text.
  for r in select p || c as t, k from unnest(array['', '12 Elm Rd, ', 'Call ']) p, unnest(array['words', 'place', 'message']) k,
      unnest(array['pin 4451', 'PIN# 4451', 'pin4451', 'pin is 4451', 'gatecode 4451', 'gate-code 4451', 'lock-box 4451', 'lock box: 4451', 'lockbox – 4451', 'keycode 4451', 'key-pad 4451', 'passcode 4451', 'pass-code 4451', 'combination 4451', 'combo-4451',
                   '302 - 555 - 0142', '302–555–0142', '(302) 555–0142', '302 — 555 — 0142', '302‑555‑0142', '302.555.0142', '302 / 555 / 0142', '302/555/0142', '302 • 555 • 0142', '+1 302 555 0142', '555 - 0142', '3025550142']) c loop
    assert garage_clean_text(r.t, r.k) is null, format('%s as %s: %s', r.t, r.k, garage_clean_text(r.t, r.k));
  end loop;
  -- A part about money under any name (no proposal need be connected), and parts that are work.
  for r in select t from unnest(array[
      'Energize Delaware Incentive', '20% Reduction', 'Owes 1200', 'Spring Promo', 'Promotion', 'Referral Bonus', 'Instant Savings', 'Total 1200', 'Balance 1200', 'Balance Due', 'Amount 1200', '10 % off', 'Half off', 'Adjustment', 'Courtesy', 'Allowance', 'Extra charge', 'Loan 1200', 'Free of charge', 'Gift card', 'Commission', 'Side door 4451']) t loop
    assert garage_clean_text(r.t) is null, format('a part shows: %s', garage_clean_text(r.t));
  end loop;
  for r in select t from unnest(array[
      'Attic Insulation', 'Blown Cellulose R-60', 'Crawl Space Encapsulation', 'Air Sealing 1,200 sq ft', 'DC 315', 'Garage Ceiling R-19', 'Attic Door', 'Crew 12', 'Rim Joist 2x10', 'Knee Wall', 'Offcuts removal']) t loop
    assert garage_clean_text(r.t) = r.t, format('a part is left out: %s', r.t);
  end loop;
  -- A street shows only when every number in it is a house's, a flat's, a road's or a ZIP after its state.
  for r in select t from unnest(array[
      '14 Test St gate opens w/ 4451', '12 Test St, garage 44512', '12 Test St; 4-4-5-1', '12 Test St door 4 4 5 1', '12 Test St gate 44', '12 Test St opens at 4451', '12 Test St (4451)', '12 Test St Apt 3 4451', '4451 side door, 12 Test St', '12 Test St, garage door: 44', '12 Test St 4451#', '12 Test St - 4.4.5.1', '12 Test St w/4451', '12 Test St Testville 44512', '12 Test St 1st floor, entry 4 4', '12 Gate Lane 4451', '4451, 12 Test St', '4-4-5-1 12 Test St', '12 Test St Apt 4-4-5-1']) t loop
    assert garage_clean_text(r.t, 'place') is null, format('a street shows: %s', garage_clean_text(r.t, 'place'));
  end loop;
  for r in select t from unnest(array[
      '1907 Old Baltimore Pike', '12-14 Elm St', '12A Elm St', '12 1/2 Elm St', '1204 Elm Rd Unit B-302', '1204 Elm Rd, Apt. 3B', '12 Elm St 2nd Floor', '12 W 38th St', '4711 Rt. 896', '4 Gate Lane Apt 2', '12 Pin Oak Ln #3', '12 Elm Rd, Lot 4', '100 DE-52', '12 Elm Rd, Testville, Delaware 19801', '100 Garage Rd', '1204 Key Dr', '300 Access Rd', '4451 Elm St Bldg C Apt 210', 'PO Box 302', 'Testville', '12 Elm St 2']) t loop
    assert garage_clean_text(r.t, 'place') = r.t, format('a street is left out: %s', r.t);
  end loop;
  -- And only the street itself: a note, a person or how to get in, typed after it, is cut off; before it, nothing shows.
  for r in select * from (values
    ('12 Test St, ask for Pat, spare key on porch', '12 Test St'), ('12 Test St, back door unlocked', '12 Test St'), ('12 Test St, hidden key left of door', '12 Test St'), ('12 Test St - key on back porch', '12 Test St'),
    ('12 Test St c/o Pat', '12 Test St'), ('12 Test St Attn Pat', '12 Test St'), ('12 Test St - call Pat first', '12 Test St'), ('12 Test St, beware of dog, ask for Pat', '12 Test St'), ('12 Test St, balance due', '12 Test St'),
    ('12 Test St, Pat', '12 Test St'), ('12 Test St. Pat', '12 Test St'), ('12 Test St (Pat)', '12 Test St'), ('12 test st spare key on porch', '12 test st'), ('12 Test St; Pat, DE', '12 Test St'), ('12 Test St Apt 3B, ask for Pat', '12 Test St Apt 3B'), ('12 Test St #3 Pat', '12 Test St #3'),
    ('12 Test St N, back door unlocked', '12 Test St N'), ('4711 Route 100 ask for Pat', '4711 Route 100'), ('12 Broadway, ask for Pat', '12 Broadway'), ('12 Broadway ask for Pat', '12 Broadway'), ('12 Broadway. Ask for Pat', '12 Broadway'), ('12 Broadway key on porch', '12 Broadway'), ('12 Broadway back door unlocked', '12 Broadway'), ('12 Broadway c/o Pat', '12 Broadway'), ('12 Broadway w/ Pat', '12 Broadway'),
    ('12 Old Mill Rd, no dogs', '12 Old Mill Rd'), ('Testville, ask for Pat', 'Testville'), ('Testville c/o Pat', 'Testville'), ('Test Ct, back door unlocked', 'Test Ct'),
    ('Pat Lee, 12 Test St', null), ('Pat Lee 12 Test St', null), ('Pat Lee - 1204 Test St', null), ('Pat Lee, Test St', null), ('c/o Pat', null), ('Ask for Pat', null), ('Call Pat', null), ('12 ask for Pat', null)) x(t, want) loop
    assert garage_clean_text(r.t, 'place') is not distinct from r.want, format('%s: %s, not %s', r.t, garage_clean_text(r.t, 'place'), r.want);
  end loop;
  for r in select t from unnest(array[
      '12 Broadway', '1 Fox Run', '12 Old St Georges Rd', '12 St James Pl', '12 Court House Rd', '12 Mill Lane Farm Rd', '12 Dr Martin Luther King Blvd', '12 Key Largo Ct', '12 Red Door Ln', '12 Dog Leg Dr', '12 Avenue C', '12 Test St SW', '12 N Test Ave Ext', '12 Test St Rear', '12 Test St Suite 4-A', '12 Test St., Apt. B',
      '12 State Rd 52 North', '12 Lancaster Hwy 30', 'Key West', 'King of Prussia', 'St. Georges', 'Wilkes-Barre', 'Testville, DE', 'New Test City', '12 Overlook at Test Creek']) t loop
    assert garage_clean_text(r.t, 'place') = r.t, format('a street is cut: %s: %s', r.t, garage_clean_text(r.t, 'place'));
  end loop;
  -- Messages: the same lists as in lib/garage/screen.test.ts.
  for r in select t from unnest(array[
      'Alarm is now 4451', 'Alarm set to 4451', 'PIN: 4 4 5 1', 'Pin 4-4-5-1', 'Side gate - use 4451', 'gate code 44', 'Gate code 12/24', 'Pin is now 44', '4451 opens the side gate', 'Use 4451 for the alarm', '4 4 5 1 is the door code', 'Garage door 4451', 'Lock combo on shed 12-24-26', 'Padlock: 445', 'Dress code Friday, gate code 4451', 'Alarm 4451 from 7 AM', 'Gate opens w/ 4451 on 12/24/2026',
      'Use 4451 to get in', 'To get in use 4451', 'Safe is 4451', 'Safe: 4 4 5 1', 'The shop safe uses 4451', '4451 for the safe', '4451 opens the shop', '4451 unlocks the shed', 'Shed opens with 4451', 'To open the shed: 4451', 'Enter 4451 at the back', 'Garage 4451', 'Garage: 4 4 5 1', 'Side garage 4451', 'Garage opens with 4451', 'Garage is now 4451', '4451 is the garage', 'Key box 4451',
      '12.30 each', 'Cellulose at 12.30', 'Lunch at 12.30 each', 'Bags from 5.00', 'Owed 1,200.50 by Friday',
      'Closed 12/24/2026, call 302-555-0142', 'Dec 24 302 555 0142', '2026-12-24 302.555.0142', 'at 7 AM 3025550142', '12-24-302-5550']) t loop
    assert garage_clean_text(r.t, 'message') is null, format('a message shows: %s', garage_clean_text(r.t, 'message'));
  end loop;
  for r in select t from unnest(array[
      'Closed 12-24-2026', 'Closed 12.24.2026', 'Closed 2026-12-24 to 2026-12-26', 'Closed Dec 24-26 2026', 'Closed December 24 to January 2, 2027', 'Closed 12/24-12/26', 'Closed 12/24/26 - 1/2/27', 'Lunch at 12.30 today', 'Lunch 12.30 PM', 'Trucks back by 3.30', '5.00 stars', 'Alarm test Friday 7 AM', 'Gate closes at 5:30 PM', 'Side gate stays shut until 12/28/2026', 'Side gate shut Dec 24-26 2026', 'Dress code Friday 12/24', 'Blower door training Monday 7:30', 'Garage: 1200 bags to unload', '150 bags at the side door', 'Gate 2 is stuck', 'New gate code Monday, ask Greta', '4.9 stars, 212 reviews',
      'Drive safe, 1200 miles this week', 'Stay safe, 365 days with no accident', 'Garage sale at 1907 Old Baltimore Pike', 'New shop opens Monday at 1907 Old Baltimore Pike', 'Open house 12/24 at 5:30 PM', 'Garage swept by 3:30 PM', '1200 garage ceilings since May', 'Get in by 6:45 AM', 'Shop opens 6:30 AM', 'Open jobs: 124']) t loop
    assert garage_clean_text(r.t, 'message') = r.t, format('a plain message is left out: %s', r.t);
  end loop;
end $$;

-- 7. A busy shop: the suite's installs are back, and 60 more, a week and more from now. Every job of this
-- week is still read, and the next day's; past them and 40 installs nothing is.
set session_replication_role = replica;
update appointments a set starts_at = w.starts_at from gs_away w where w.id = a.id;
set session_replication_role = origin;
do $$
declare v jsonb; missing int; last date := booking_today() + 7; a64 text := repeat('a', 64); far uuid := pg_temp.job_of('GS06');
begin
  v := pg_temp.screen(a64);
  assert (pg_temp.job(v, 'GS06')->>'scheduled_start')::date = last
      or (select count(*) from appointments where kind = 'install' and status = 'scheduled' and starts_at > now() and starts_at < last::timestamp at time zone business_time_zone()) >= 40,
    'left out only past 40 installs';
  set local session_replication_role = replica;
  insert into appointments select (jsonb_populate_record(a, jsonb_build_object('id', gen_random_uuid(), 'external_id', 'GS-F' || n))).* from appointments a, generate_series(1, 60) n
   where a.id = (select b.appointment_id from job_bookings b join appointments x on x.id = b.appointment_id where b.job_id = far and x.status = 'scheduled' limit 1);
  update appointments set starts_at = starts_at - interval '1 day' where external_id like 'GS-F%';
  update appointments set starts_at = starts_at + interval '6 days' where id in (select appointment_id from job_bookings where job_id = far);
  set local session_replication_role = origin;
  v := pg_temp.screen(a64);
  assert not exists (select 1 from jsonb_array_elements(v->'jobs') j where j->>'key' = pg_temp.key(far, a64)), 'past this week and 40 installs nothing is read';
  select count(*) into missing from jobs j join job_bookings b on b.job_id = j.id join appointments a on a.id = b.appointment_id
   where j.status = 'scheduled' and a.kind = 'install' and a.status = 'scheduled'
     and (a.starts_at at time zone business_time_zone())::date between booking_today() and greatest(date_trunc('week', booking_today())::date + 6, booking_today() + 1)
     and not exists (select 1 from jsonb_array_elements(v->'jobs') x where x->>'key' = pg_temp.key(j.id, a64));
  assert missing = 0, 'every job of this week and tomorrow: ' || missing || ' missing';
  raise exception 'undo' using errcode = 'P0099';
exception when sqlstate 'P0099' then null;
end $$;

-- Quick, whatever the suite left in the database (9l's 5,000 proposals), with jit on as Postgres ships it.
\ir ../../supabase/migrations/20261226000001_garage_screen.sql
\ir ../../supabase/migrations/20261227000001_garage_screen_privacy.sql
set jit = on;
set jit_above_cost = 100000;
analyze;
do $$
declare t0 timestamptz; a interval; b interval;
begin
  assert (select count(*) from garage_screen) = 1 and (select count(*) from garage_messages) = 3, 'the migration again keeps the link and the messages';
  delete from garage_work;
  t0 := clock_timestamp(); perform pg_temp.screen(repeat('a', 64)); a := clock_timestamp() - t0;
  t0 := clock_timestamp(); perform pg_temp.screen(repeat('a', 64)); b := clock_timestamp() - t0;
  raise notice 'garage screen: % with the parts read, % without', a, b;
  assert a < interval '4 seconds' and b < interval '1 second', format('quick: %s, then %s', a, b);
end $$;
reset jit; reset jit_above_cost;
delete from garage_messages;
delete from garage_screen;
delete from garage_work;
delete from app_settings where key = 'schedule.source';
\echo '  ok'

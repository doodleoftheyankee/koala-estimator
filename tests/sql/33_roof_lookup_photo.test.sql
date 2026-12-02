-- Google's own photo of a looked-up house (Roof Takeoff contract 1.3) is kept in its own column:
-- only on a finished lookup, an object, not too big; read like the rest of the row (the person who
-- asked and the owner, not another estimator), and nobody writes it through the API.
-- Runs after the earlier test files, so every id here is new.

\set owner '00000000-0000-0000-0000-0000000032a1'
\set est1  '00000000-0000-0000-0000-0000000032a2'
\set est2  '00000000-0000-0000-0000-0000000032a3'

insert into auth.users (id) values (:'owner'), (:'est1'), (:'est2');
insert into profiles (id, role, full_name) values
  (:'owner', 'owner', 'Owner Photo'), (:'est1', 'estimator', 'Estimator Photo One'), (:'est2', 'estimator', 'Estimator Photo Two');

-- As the server: a finished lookup with its photo, and one from before contract 1.3 (none).
insert into roof_lookups (id, created_by, address, address_key, status, result, photo) values
  ('f5000000-0000-0000-0000-000000000001', :'est1', '9 Garage Ct, Newark, DE 19711', '9 garage ct newark de 19711', 'done', '{"footprintM2": 200.67}',
   '{"src": "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD", "width": 356, "height": 356, "metersPerPixel": 0.1,
     "bounds": {"sw": {"lat": 39.681378, "lng": -75.7461649}, "ne": {"lat": 39.6816987, "lng": -75.7457498}}, "imagery": {"year": 2024, "month": 5}}'),
  ('f5000000-0000-0000-0000-000000000002', :'est1', '3 Cross Gable Ct', '3 cross gable ct', 'done', '{"footprintM2": 179}', null);

do $$ begin
  assert (select data_type from information_schema.columns where table_name = 'roof_lookups' and column_name = 'photo') = 'jsonb', 'the photo column is jsonb';
  assert (select photo->>'width' from roof_lookups where id = 'f5000000-0000-0000-0000-000000000001') = '356', 'the photo is kept with its lookup';
  assert (select result ? 'photo' from roof_lookups where id = 'f5000000-0000-0000-0000-000000000001') = false, 'and not in the result';
  assert (select photo is null from roof_lookups where id = 'f5000000-0000-0000-0000-000000000002'), 'a lookup from before has none';
end $$;

-- Only on a finished lookup, an object, and not over about 2 MB.
do $$
declare
  est constant uuid := '00000000-0000-0000-0000-0000000032a2';
begin
  begin
    insert into roof_lookups (created_by, address, address_key, status, photo) values (est, 'x', 'x', 'pending', '{"src": "data:image/jpeg;base64,AAAA"}');
    raise exception 'a lookup that is not done should not have a photo';
  exception when check_violation then null;
  end;
  begin
    insert into roof_lookups (created_by, address, address_key, status, result, photo) values (est, 'x', 'x', 'done', '{}', '"data:image/jpeg;base64,AAAA"');
    raise exception 'a photo that is not an object should be refused';
  exception when check_violation then null;
  end;
  begin
    insert into roof_lookups (created_by, address, address_key, status, result, photo)
    values (est, 'x', 'x', 'done', '{}', jsonb_build_object('src', 'data:image/jpeg;base64,' || repeat('A', 2300000)));
    raise exception 'a photo over about 2 MB should be refused';
  exception when check_violation then null;
  end;
end $$;

-- A failed lookup stays failed without one; finishing it later with a photo is allowed.
update roof_lookups set status = 'done', result = '{"footprintM2": 179}', photo = '{"src": "data:image/png;base64,AAAA"}'
where id = 'f5000000-0000-0000-0000-000000000002';

set role authenticated;

select set_config('request.jwt.claim.sub', :'est1', false);
do $$ begin
  assert (select count(*) from roof_lookups where photo is not null and created_by = '00000000-0000-0000-0000-0000000032a2') = 2, 'the estimator reads the photos of their own lookups';
end $$;

select set_config('request.jwt.claim.sub', :'est2', false);
do $$ begin
  assert (select count(*) from roof_lookups where id in ('f5000000-0000-0000-0000-000000000001', 'f5000000-0000-0000-0000-000000000002')) = 0, 'another estimator does not see them';
end $$;

select set_config('request.jwt.claim.sub', :'owner', false);
do $$ begin
  assert (select count(*) from roof_lookups where photo is not null and id in ('f5000000-0000-0000-0000-000000000001', 'f5000000-0000-0000-0000-000000000002')) = 2, 'the owner reads every photo';
end $$;

-- Nobody writes a photo through the API. (Since migration 20261202000001 a signed-in user may save
-- only the house check and the choices, so the update is refused outright: tests/sql/32.)
select set_config('request.jwt.claim.sub', :'est1', false);
do $$
begin
  begin
    update roof_lookups set photo = null where id = 'f5000000-0000-0000-0000-000000000001';
  exception when insufficient_privilege then null;
  end;
end $$;

reset role;
select set_config('request.jwt.claim.sub', '', false);
do $$ begin
  assert (select photo is not null from roof_lookups where id = 'f5000000-0000-0000-0000-000000000001'), 'the creator cannot clear the photo';
end $$;
\echo '  ok'

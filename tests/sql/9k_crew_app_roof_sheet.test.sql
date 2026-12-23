-- The crew app for every role and the roof lookup on every tech sheet
-- (20261224000001_crew_app_roof_sheet.sql):
--   * an estimator reads through the crew views what the office reads (every crew's jobs), but never
--     a line ServiceMinder marks internal nor a total that counts one, and writes nothing: no start,
--     no complete, no actuals, no write through a view;
--   * a crew still reads its own crew's jobs only; a crew member on no crew reads none; the public
--     has no right on any of the views;
--   * crew_job_roof_view gives each job the reader may open its address, the lookups its estimate
--     used and where its roof lookup stands, and nothing of a lookup itself;
--   * job_roof_claim: at most one automatic lookup per job ever, one at a time per job and per house,
--     Try again at most twice a New York day, a claim never answered counts as failed;
--   * nobody signed in reads or writes job_roof_lookups or runs job_roof_claim;
--   * a crew reads no roof_lookups row, even one logged under its own name; an estimator still reads
--     its own, the office every one.
-- Runs after the earlier test files, so every id here is new.

\set owner  '00000000-0000-0000-0000-000000a9b0c1'
\set office '00000000-0000-0000-0000-000000a9b0c2'
\set est    '00000000-0000-0000-0000-000000a9b0c3'
\set crewa  '00000000-0000-0000-0000-000000a9b0c5'
\set crewb  '00000000-0000-0000-0000-000000a9b0c6'
\set crewx  '00000000-0000-0000-0000-000000a9b0c7'

-- Signing a quote makes its job here (the files before may have left installs scheduled in ServiceMinder).
delete from app_settings where key = 'schedule.source';

insert into auth.users (id) values (:'owner'), (:'office'), (:'est'), (:'crewa'), (:'crewb'), (:'crewx');
insert into profiles (id, role, full_name) values
  (:'owner', 'owner', 'Owner RS'), (:'office', 'office', 'Office RS'), (:'est', 'estimator', 'Estimator RS'),
  (:'crewa', 'crew', 'Crew Lead RS-A'), (:'crewb', 'crew', 'Crew Lead RS-B'), (:'crewx', 'crew', 'Crew Nobody RS');

insert into crews (id, name, size, blended_hourly_cost) values
  ('c9000000-0000-0000-0000-000000000001', 'Crew RS-A', 2, 35),
  ('c9000000-0000-0000-0000-000000000002', 'Crew RS-B', 2, 35);
insert into crew_members (crew_id, profile_id, is_lead) values
  ('c9000000-0000-0000-0000-000000000001', :'crewa', true),
  ('c9000000-0000-0000-0000-000000000002', :'crewb', true);

insert into customers (id, first_name, last_name) values
  ('c9100000-0000-0000-0000-000000000001', 'Robin', 'Rooftest'),
  ('c9100000-0000-0000-0000-000000000002', 'Sam', 'Otherroof');
insert into properties (id, customer_id, street, city, state, zip) values
  ('c9200000-0000-0000-0000-000000000001', 'c9100000-0000-0000-0000-000000000001', '4 Gable Test Ln', 'Newark', 'DE', '19711'),
  ('c9200000-0000-0000-0000-000000000002', 'c9100000-0000-0000-0000-000000000002', '8 Hip Test Rd', 'Newark', 'DE', '19711');

-- Two finished lookups the estimate of job 1 took numbers from (the newer one first), by the estimator.
insert into roof_lookups (id, created_by, address, address_key, status, result, created_at) values
  ('d9000000-0000-0000-0000-000000000001', :'est', '4 Gable Test Ln, Newark, DE 19711', '4 gable test ln newark de 19711', 'done', '{"format": 3}', now() - interval '3 days'),
  ('d9000000-0000-0000-0000-000000000002', :'est', '4 Gable Test Ln, Newark, DE 19711', '4 gable test ln newark de 19711', 'done', '{"format": 3}', now() - interval '1 day');

insert into estimates (id, customer_id, property_id, estimator_id, status, coefficient_set_id, pricing_snapshot, pricing_snapshot_hash, crew_id, client_doc)
values
  ('e9000000-0000-0000-0000-000000000001', 'c9100000-0000-0000-0000-000000000001', 'c9200000-0000-0000-0000-000000000001', :'est', 'sent',
   (select id from coefficient_sets where status = 'active'), '{}', 'rs-1', 'c9000000-0000-0000-0000-000000000001',
   jsonb_build_object('roofSources', jsonb_build_object(
     'a9000000-0000-0000-0000-000000000001', jsonb_build_object('lookupId', 'd9000000-0000-0000-0000-000000000001', 'at', '2026-12-01T10:00:00.000Z'),
     'a9000000-0000-0000-0000-0000000000aa', jsonb_build_object('lookupId', 'd9000000-0000-0000-0000-000000000002', 'at', '2026-12-05T10:00:00.000Z'),
     'a9000000-0000-0000-0000-0000000000bb', jsonb_build_object('lookupId', '', 'at', '2026-12-06T10:00:00.000Z')))),
  ('e9000000-0000-0000-0000-000000000002', 'c9100000-0000-0000-0000-000000000002', 'c9200000-0000-0000-0000-000000000002', :'est', 'sent',
   (select id from coefficient_sets where status = 'active'), '{}', 'rs-2', 'c9000000-0000-0000-0000-000000000002', '{"notes": ""}'),
  -- A second job at the first house (a return visit sold on its own estimate).
  ('e9000000-0000-0000-0000-000000000003', 'c9100000-0000-0000-0000-000000000001', 'c9200000-0000-0000-0000-000000000001', :'est', 'sent',
   (select id from coefficient_sets where status = 'active'), '{}', 'rs-3', 'c9000000-0000-0000-0000-000000000001', '{"notes": ""}');
insert into quotes (id, estimate_id, version, status, pdf_path, pdf_sha256, snapshot, public_token_hash, expires_at, sent_by)
select v.id::uuid, v.est::uuid, 1, 'sent', 'x/v1.pdf', 'rs-sha-' || v.n, jsonb_build_object(
         'options', '[]'::jsonb,
         'input', jsonb_build_object('areas', jsonb_build_array(jsonb_build_object(
           'id', v.area, 'name', 'Attic', 'jobType', 'attic', 'sqft', 1000, 'accessLevel', 'easy')))),
       'rs-token-' || v.n, now() + interval '10 days', :'est'
  from (values ('f9000000-0000-0000-0000-000000000001', 'e9000000-0000-0000-0000-000000000001', 'a9000000-0000-0000-0000-000000000001', 1),
               ('f9000000-0000-0000-0000-000000000002', 'e9000000-0000-0000-0000-000000000002', 'a9000000-0000-0000-0000-000000000002', 2),
               ('f9000000-0000-0000-0000-000000000003', 'e9000000-0000-0000-0000-000000000003', 'a9000000-0000-0000-0000-000000000003', 3)) v(id, est, area, n);
update quotes set status = 'signed', signed_tier = 'better', signed_price = 5000, signed_at = now()
 where id in ('f9000000-0000-0000-0000-000000000001', 'f9000000-0000-0000-0000-000000000002', 'f9000000-0000-0000-0000-000000000003');
select set_config('rs.job1', (select id::text from jobs where quote_id = 'f9000000-0000-0000-0000-000000000001'), false);
select set_config('rs.job2', (select id::text from jobs where quote_id = 'f9000000-0000-0000-0000-000000000002'), false);
select set_config('rs.job3', (select id::text from jobs where quote_id = 'f9000000-0000-0000-0000-000000000003'), false);
update jobs set crew_id = 'c9000000-0000-0000-0000-000000000001', scheduled_start = current_date where id in (current_setting('rs.job1')::uuid, current_setting('rs.job3')::uuid);
update jobs set crew_id = 'c9000000-0000-0000-0000-000000000002', scheduled_start = current_date where id = current_setting('rs.job2')::uuid;
insert into job_actuals (id, job_id, area_id, product, actual_hours, entered_by)
values ('d9300000-0000-0000-0000-000000000001', current_setting('rs.job1')::uuid, null, null, 6, :'crewa');

-- What each role may count, kept where the roles below can read it. The lines ServiceMinder marks
-- internal (every earlier test file's too): an estimator must never read one.
create temp table rs_internal as
  select l.proposal_id, l.line_no, l.counted and l.line_total is distinct from 0 as has_amount from serviceminder_proposal_lines l where coalesce(l.internal, false);
create temp table rs_counts (who text, view_name text, n bigint);
grant select on rs_internal to authenticated;
grant select, insert on rs_counts to authenticated;

-- ---------------------------------------------------------------------------
-- The views: still security barriers, read only, nothing for the public
-- ---------------------------------------------------------------------------
do $$
declare v text;
begin
  foreach v in array array['crew_job_view', 'crew_booked_job_view', 'crew_appointment_view', 'crew_serviceminder_scope_view',
                           'crew_signed_quote_view', 'crew_actuals_view', 'crew_job_roof_view'] loop
    assert (select reloptions from pg_class where oid = ('public.' || v)::regclass) @> array['security_barrier=true'], v || ' is a security barrier';
    assert has_table_privilege('authenticated', v, 'select'), 'signed-in users read ' || v;
    assert not has_table_privilege('authenticated', v, 'insert') and not has_table_privilege('authenticated', v, 'update')
       and not has_table_privilege('authenticated', v, 'delete'), 'nobody writes through ' || v;
    assert not has_table_privilege('anon', v, 'select'), 'the public reads nothing of ' || v;
  end loop;
  assert (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'crew_job_roof_view'
            and column_name ~ '(price|cost|margin|revenue|financ|pay|result|photo|choices)') = 0,
    'crew_job_roof_view has no money column and nothing of a lookup itself';
  assert not has_table_privilege('authenticated', 'job_roof_lookups', 'select') and not has_table_privilege('authenticated', 'job_roof_lookups', 'insert')
     and not has_table_privilege('authenticated', 'job_roof_lookups', 'update') and not has_table_privilege('anon', 'job_roof_lookups', 'select'),
    'nobody signed in, nor the public, reads or writes job_roof_lookups';
  assert not has_function_privilege('authenticated', 'job_roof_claim(uuid, text, uuid, boolean, uuid)', 'execute')
     and not has_function_privilege('anon', 'job_roof_claim(uuid, text, uuid, boolean, uuid)', 'execute')
     and has_function_privilege('service_role', 'job_roof_claim(uuid, text, uuid, boolean, uuid)', 'execute'),
    'only the server claims a job''s roof lookup';
end $$;

-- ---------------------------------------------------------------------------
-- An estimator reads what the office reads, through every crew view
-- ---------------------------------------------------------------------------
set role authenticated;
select set_config('request.jwt.claim.sub', :'office', false);
insert into rs_counts
  select 'office', 'crew_job_view', count(*) from crew_job_view union all
  select 'office', 'crew_booked_job_view', count(*) from crew_booked_job_view union all
  select 'office', 'crew_appointment_view', count(*) from crew_appointment_view union all
  select 'office', 'crew_signed_quote_view', count(*) from crew_signed_quote_view union all
  select 'office', 'crew_actuals_view', count(*) from crew_actuals_view union all
  select 'office', 'crew_job_roof_view', count(*) from crew_job_roof_view union all
  -- The scope: every line the office reads but those ServiceMinder marks internal.
  select 'office', 'crew_serviceminder_scope_view', count(*) from crew_serviceminder_scope_view x
   where not exists (select 1 from rs_internal i where i.proposal_id = x.proposal_id and i.line_no = x.line_no) and x.kind <> 'proposal';
create temp table rs_office_booked as select job_id, scheduled_start, booking_days, bookings from crew_booked_job_view;
grant select on rs_office_booked to authenticated;

select set_config('request.jwt.claim.sub', :'est', false);
insert into rs_counts
  select 'est', 'crew_job_view', count(*) from crew_job_view union all
  select 'est', 'crew_booked_job_view', count(*) from crew_booked_job_view union all
  select 'est', 'crew_appointment_view', count(*) from crew_appointment_view union all
  select 'est', 'crew_signed_quote_view', count(*) from crew_signed_quote_view union all
  select 'est', 'crew_actuals_view', count(*) from crew_actuals_view union all
  select 'est', 'crew_job_roof_view', count(*) from crew_job_roof_view union all
  select 'est', 'crew_serviceminder_scope_view', count(*) from crew_serviceminder_scope_view x where x.kind <> 'proposal';
do $$
declare r record;
begin
  for r in select o.view_name, o.n as office, e.n as est from rs_counts o join rs_counts e on e.view_name = o.view_name and e.who = 'est' where o.who = 'office' loop
    assert r.est = r.office, format('an estimator reads what the office reads through %s (office %s, estimator %s)', r.view_name, r.office, r.est);
  end loop;
  assert (select count(*) from rs_counts where who = 'est') = 7, 'every crew view was read';
  assert (select count(distinct job_id) from crew_job_view where job_id in (current_setting('rs.job1')::uuid, current_setting('rs.job2')::uuid)) = 2,
    'an estimator reads the jobs of both crews';
  assert (select count(*) from crew_actuals_view where job_id = current_setting('rs.job1')::uuid) = 1, 'and the hours a crew entered';
  assert (select count(*) from crew_signed_quote_view where job_id = current_setting('rs.job1')::uuid and price = 5000) = 1, 'and the price the customer signed';
  -- A job of two crews: the whole job's days and bookings, as the office reads them (not one crew's).
  assert not exists (select 1 from crew_booked_job_view v join rs_office_booked o on o.job_id = v.job_id
                      where v.scheduled_start is distinct from o.scheduled_start or v.booking_days is distinct from o.booking_days or v.bookings is distinct from o.bookings),
    'an estimator reads each booked job whole, as the office does';
  -- Never the crew's labor or pay: no line ServiceMinder marks internal, and no total that counts one.
  assert not exists (select 1 from crew_serviceminder_scope_view x join rs_internal i on i.proposal_id = x.proposal_id and i.line_no = x.line_no),
    'an estimator never reads a line ServiceMinder marks internal';
  assert not exists (select 1 from crew_serviceminder_scope_view x where x.total_office_only and x.total is not null),
    'nor a total that counts one';
  assert not exists (select 1 from crew_serviceminder_scope_view x
                      where x.total is not null
                        and exists (select 1 from rs_internal i where i.proposal_id = x.proposal_id and i.has_amount)
                        and x.total_office_only is not true),
    'a proposal with an internal line that carries an amount shows an estimator no total';
  assert (select count(*) from rs_internal where has_amount) = 0 or exists (select 1 from crew_serviceminder_scope_view x where x.total_office_only),
    'and says its total is the office''s only (the files before this one leave such a proposal)';
  assert (select value->'always_bring' from app_settings where key = 'load_list') is not null, 'an estimator reads the always-bring list';
  assert (select count(*) from app_settings where key not in ('load_list')) = (select count(*) from app_settings where key <> 'load_list'),
    'and other settings as before';
end $$;

-- ---------------------------------------------------------------------------
-- An estimator writes nothing
-- ---------------------------------------------------------------------------
do $$
declare ok boolean;
begin
  begin
    perform crew_set_job_status(current_setting('rs.job1')::uuid, 'in_progress');
    ok := false;
  exception when insufficient_privilege then ok := true;
  end;
  assert ok, 'an estimator cannot start a job';
  begin
    perform sync_job_actuals('d9100000-0000-0000-0000-000000000001', current_setting('rs.job1')::uuid,
      '[{"id": "d9200000-0000-0000-0000-000000000001", "area_id": null, "product": null, "actual_hours": 3, "base_version": null}]'::jsonb);
    ok := false;
  exception when insufficient_privilege then ok := true;
  end;
  assert ok, 'an estimator cannot enter actuals';
  begin
    update crew_actuals_view set actual_hours = 99 where job_id = current_setting('rs.job1')::uuid;
    ok := false;
  exception when insufficient_privilege then ok := true;
  end;
  assert ok, 'nor write through a crew view';
  begin
    insert into job_roof_lookups (job_id) values (current_setting('rs.job1')::uuid);
    ok := false;
  exception when insufficient_privilege then ok := true;
  end;
  assert ok, 'nor write which roof lookup a job shows';
  begin
    perform job_roof_claim(current_setting('rs.job1')::uuid, 'x', null, false);
    ok := false;
  exception when insufficient_privilege then ok := true;
  end;
  assert ok, 'nor claim a paid lookup';
end $$;
reset role;
do $$ begin
  assert (select status from jobs where id = current_setting('rs.job1')::uuid) = 'scheduled', 'the job is as it was';
  assert (select count(*) from job_actuals where job_id = current_setting('rs.job1')::uuid) = 1, 'and so are its actuals';
end $$;

-- ---------------------------------------------------------------------------
-- A crew reads its own crew's jobs only; a crew member on no crew reads none
-- ---------------------------------------------------------------------------
set role authenticated;
select set_config('request.jwt.claim.sub', :'crewa', false);
do $$ begin
  assert (select count(distinct job_id) from crew_job_view) = 2 and (select count(*) from crew_job_view where job_id = current_setting('rs.job2')::uuid) = 0,
    'crew A reads its own two jobs, never crew B''s';
  assert (select array_agg(job_id order by job_id) from crew_job_roof_view)
         = (select array_agg(x order by x) from unnest(array[current_setting('rs.job1')::uuid, current_setting('rs.job3')::uuid]) x),
    'and the roof of its own two jobs only';
  assert (select count(*) from crew_actuals_view where job_id = current_setting('rs.job2')::uuid) = 0
     and (select count(*) from crew_signed_quote_view where job_id = current_setting('rs.job2')::uuid) = 0, 'never crew B''s actuals or signed quote';
end $$;
select set_config('request.jwt.claim.sub', :'crewx', false);
do $$ begin
  assert (select count(*) from crew_job_view) = 0 and (select count(*) from crew_booked_job_view) = 0 and (select count(*) from crew_appointment_view) = 0
     and (select count(*) from crew_serviceminder_scope_view) = 0 and (select count(*) from crew_signed_quote_view) = 0
     and (select count(*) from crew_actuals_view) = 0 and (select count(*) from crew_job_roof_view) = 0,
    'a crew member on no crew reads no job at all';
end $$;
reset role;

-- ---------------------------------------------------------------------------
-- crew_job_roof_view: the job's address, the lookups its estimate used, no roof yet
-- ---------------------------------------------------------------------------
set role authenticated;
select set_config('request.jwt.claim.sub', :'crewa', false);
do $$
declare v record;
begin
  select * into v from crew_job_roof_view where job_id = current_setting('rs.job1')::uuid;
  assert v.street = '4 Gable Test Ln' and v.city = 'Newark' and v.state = 'DE' and v.zip = '19711', 'the job''s own address, state and all';
  assert v.estimate_lookups = array['d9000000-0000-0000-0000-000000000002', 'd9000000-0000-0000-0000-000000000001'],
    format('the lookups its estimate took numbers from, newest first, never an empty id (%s)', v.estimate_lookups);
  assert v.roof_state = 'none' and v.lookup_id is null and v.stamp is null and v.retries_left is null and not v.auto_used, 'no roof lookup yet';
end $$;
reset role;

-- ---------------------------------------------------------------------------
-- job_roof_claim: one automatic lookup per job, ever; one at a time per job and per house
-- ---------------------------------------------------------------------------
do $$
declare r jsonb; v_auto timestamptz;
begin
  r := job_roof_claim(current_setting('rs.job1')::uuid, '4 gable test ln newark de 19711', '00000000-0000-0000-0000-000000a9b0c5');
  assert (r->>'claimed')::boolean and (r->>'automatic')::boolean, 'the first open claims the job''s automatic lookup';
  select auto_at into v_auto from job_roof_lookups where job_id = current_setting('rs.job1')::uuid;
  r := job_roof_claim(current_setting('rs.job1')::uuid, '4 gable test ln newark de 19711', '00000000-0000-0000-0000-000000a9b0c5');
  assert not (r->>'claimed')::boolean and r->>'state' = 'pending', 'a second phone, a double tap: not claimed while it runs';
  r := job_roof_claim(current_setting('rs.job1')::uuid, '4 gable test ln newark de 19711', '00000000-0000-0000-0000-000000a9b0c5', true);
  assert not (r->>'claimed')::boolean and r->>'state' = 'pending', 'nor by Try again while it runs';
  -- The same house on another job (a return visit): not while the first runs.
  r := job_roof_claim(current_setting('rs.job3')::uuid, '4 gable test ln newark de 19711', '00000000-0000-0000-0000-000000a9b0c5');
  assert not (r->>'claimed')::boolean and r->>'state' = 'pending', 'never two lookups of one house at once';
  assert (select auto_at from job_roof_lookups where job_id = current_setting('rs.job3')::uuid) is null, 'and that job has not used its automatic lookup';
  assert (select count(*) from job_roof_lookups where state = 'pending' and house_key = '4 gable test ln newark de 19711') = 1, 'one claim holds the house';

  -- It failed ("house not found"): remembered, never paid again by opening the sheet.
  update job_roof_lookups set state = 'failed', fail_code = 'not_found' where job_id = current_setting('rs.job1')::uuid;
  r := job_roof_claim(current_setting('rs.job1')::uuid, '4 gable test ln newark de 19711', '00000000-0000-0000-0000-000000a9b0c5');
  assert not (r->>'claimed')::boolean and r->>'state' = 'failed' and (r->>'retries_left')::int = 2, 'opening the sheet again never pays again; two Try again taps are left today';
  -- Try again: twice a day.
  r := job_roof_claim(current_setting('rs.job1')::uuid, '4 gable test ln newark de 19711', '00000000-0000-0000-0000-000000a9b0c5', true);
  assert (r->>'claimed')::boolean and not (r->>'automatic')::boolean, 'Try again claims a lookup';
  update job_roof_lookups set state = 'failed', fail_code = 'timeout' where job_id = current_setting('rs.job1')::uuid;
  r := job_roof_claim(current_setting('rs.job1')::uuid, '4 gable test ln newark de 19711', '00000000-0000-0000-0000-000000a9b0c5', true);
  assert (r->>'claimed')::boolean, 'and a second time';
  update job_roof_lookups set state = 'failed', fail_code = 'timeout' where job_id = current_setting('rs.job1')::uuid;
  r := job_roof_claim(current_setting('rs.job1')::uuid, '4 gable test ln newark de 19711', '00000000-0000-0000-0000-000000a9b0c5', true);
  assert not (r->>'claimed')::boolean and (r->>'retries_left')::int = 0, 'never a third time the same day';
  assert (select auto_at from job_roof_lookups where job_id = current_setting('rs.job1')::uuid) = v_auto, 'the automatic lookup is still the one first made';
  -- The next day: two more.
  update job_roof_lookups set retry_day = retry_day - 1 where job_id = current_setting('rs.job1')::uuid;
  r := job_roof_claim(current_setting('rs.job1')::uuid, '4 gable test ln newark de 19711', '00000000-0000-0000-0000-000000a9b0c5', true);
  assert (r->>'claimed')::boolean and (select retries from job_roof_lookups where job_id = current_setting('rs.job1')::uuid) = 1, 'the next day Try again works again';

  -- A claim whose server never answered: failed for readers, and it no longer holds the house.
  update job_roof_lookups set started_at = now() - interval '10 minutes' where job_id = current_setting('rs.job1')::uuid;
  assert (select roof_state || ':' || fail_code from crew_job_roof_view where job_id = current_setting('rs.job1')::uuid) = 'failed:timeout',
    'a lookup never answered reads as failed';
  r := job_roof_claim(current_setting('rs.job3')::uuid, '4 gable test ln newark de 19711', '00000000-0000-0000-0000-000000a9b0c5');
  assert (r->>'claimed')::boolean and (r->>'automatic')::boolean, 'and the house can be looked up for the other job';
  assert (select state from job_roof_lookups where job_id = current_setting('rs.job1')::uuid) = 'failed', 'the stale claim is marked failed';

  -- Done: the job shows the lookup, and nothing claims again.
  update job_roof_lookups set state = 'done', lookup_id = 'd9000000-0000-0000-0000-000000000002', source = 'automatic' where job_id = current_setting('rs.job3')::uuid;
  r := job_roof_claim(current_setting('rs.job3')::uuid, '4 gable test ln newark de 19711', '00000000-0000-0000-0000-000000a9b0c5', true);
  assert not (r->>'claimed')::boolean and r->>'state' = 'done', 'a job that shows a lookup claims no other';
end $$;

-- A lookup saved for the job that is not finished (its save failed) or is no longer the job's (p_drop:
-- the address was corrected, or it does not read) never blocks Try again, and the limit still counts.
do $$
declare r jsonb; v_job uuid := current_setting('rs.job3')::uuid;
begin
  insert into roof_lookups (id, created_by, address, address_key, status) values
    ('d9000000-0000-0000-0000-000000000009', '00000000-0000-0000-0000-000000a9b0c3', '4 Gable Test Ln, Newark, DE 19711', '4 gable test ln newark de 19711', 'pending');
  update job_roof_lookups set state = 'done', lookup_id = 'd9000000-0000-0000-0000-000000000009', source = 'automatic' where job_id = v_job;
  r := job_roof_claim(v_job, '4 gable test ln newark de 19711', '00000000-0000-0000-0000-000000a9b0c5');
  assert not (r->>'claimed')::boolean and r->>'state' = 'failed' and (r->>'retries_left')::int = 2, format('a lookup never saved: opening the sheet pays nothing, and says it failed (%s)', r);
  r := job_roof_claim(v_job, '4 gable test ln newark de 19711', '00000000-0000-0000-0000-000000a9b0c5', true);
  assert (r->>'claimed')::boolean and (select lookup_id from job_roof_lookups where job_id = v_job) is null, 'Try again looks up again, and lets go of the one never saved';

  update job_roof_lookups set state = 'done', lookup_id = 'd9000000-0000-0000-0000-000000000002' where job_id = v_job;
  r := job_roof_claim(v_job, '77 other test rd newark de 19711', '00000000-0000-0000-0000-000000a9b0c5', true, 'd9000000-0000-0000-0000-000000000001');
  assert not (r->>'claimed')::boolean and r->>'state' = 'done', 'a job given another lookup meanwhile keeps it';
  r := job_roof_claim(v_job, '77 other test rd newark de 19711', '00000000-0000-0000-0000-000000a9b0c5', false, 'd9000000-0000-0000-0000-000000000002');
  assert not (r->>'claimed')::boolean and r->>'state' = 'failed' and (r->>'retries_left')::int = 1, 'the automatic lookup is used: only Try again';
  r := job_roof_claim(v_job, '77 other test rd newark de 19711', '00000000-0000-0000-0000-000000a9b0c5', true, 'd9000000-0000-0000-0000-000000000002');
  assert (r->>'claimed')::boolean and (select lookup_id from job_roof_lookups where job_id = v_job) is null, 'Try again for the corrected address';
  update job_roof_lookups set state = 'done', lookup_id = 'd9000000-0000-0000-0000-000000000002' where job_id = v_job;
  r := job_roof_claim(v_job, '77 other test rd newark de 19711', '00000000-0000-0000-0000-000000a9b0c5', true, 'd9000000-0000-0000-0000-000000000002');
  assert not (r->>'claimed')::boolean and (r->>'retries_left')::int = 0, 'never past the two a day';

  -- A free link dropped for a corrected address: the job still has its one automatic lookup.
  update job_roof_lookups set auto_at = null, retries = 0, retry_day = null, source = 'same_house' where job_id = v_job;
  r := job_roof_claim(v_job, '77 other test rd newark de 19711', '00000000-0000-0000-0000-000000a9b0c5', false, 'd9000000-0000-0000-0000-000000000002');
  assert (r->>'claimed')::boolean and (r->>'automatic')::boolean, 'its automatic lookup, for the address it has now';
  update job_roof_lookups set state = 'done', lookup_id = 'd9000000-0000-0000-0000-000000000002', source = 'automatic' where job_id = v_job;
  delete from roof_lookups where id = 'd9000000-0000-0000-0000-000000000009';
end $$;

-- The stamp follows the job's address (a phone then asks again, and never keeps the old house).
do $$
declare s1 text; s2 text;
begin
  select stamp into s1 from crew_job_roof_view where job_id = current_setting('rs.job3')::uuid;
  update properties set street = '77 Other Test Rd' where id = 'c9200000-0000-0000-0000-000000000001';
  select stamp into s2 from crew_job_roof_view where job_id = current_setting('rs.job3')::uuid;
  update properties set street = '4 Gable Test Ln' where id = 'c9200000-0000-0000-0000-000000000001';
  assert s1 <> s2, 'the stamp changes when the job''s address is corrected';
  assert s1 = (select stamp from crew_job_roof_view where job_id = current_setting('rs.job3')::uuid), 'and is the same again when it is put back';
end $$;

select set_config('request.jwt.claim.sub', :'owner', false);
-- A booked install's second address line (Apt B) is in the view, and in the stamp: two units of one
-- building are two homes. A job sold on an estimate has its unit in the estimate's own street.
insert into appointments (id, source, external_id, kind, status, starts_at, service, customer_name, street, street2, city, state, zip, content_hash)
values ('d9400000-0000-0000-0000-000000000001', 'rs9k', 'rs9k-1', 'install', 'scheduled', now() + interval '1 day', 'Attic Insulation', 'Robin Rooftest', '12 Main Test St', 'Apt B', 'Newark', 'DE', '19711', 'rs9k-1');
do $$
declare v record; v_job uuid; s1 text;
begin
  select job_id into v_job from job_bookings where appointment_id = 'd9400000-0000-0000-0000-000000000001';
  if v_job is null then
    insert into jobs (status) values ('scheduled') returning id into v_job;
    insert into job_bookings (job_id, appointment_id) values (v_job, 'd9400000-0000-0000-0000-000000000001');
  end if;
  insert into job_roof_lookups (job_id, state, lookup_id, source) values (v_job, 'done', 'd9000000-0000-0000-0000-000000000002', 'same_house');
  select * into v from crew_job_roof_view where job_id = v_job;
  assert v.street = '12 Main Test St' and v.street2 = 'Apt B' and v.zip = '19711', format('the booking''s unit (%s, %s)', v.street, v.street2);
  s1 := v.stamp;
  update appointments set street2 = 'Apt A' where id = 'd9400000-0000-0000-0000-000000000001';
  assert (select stamp from crew_job_roof_view where job_id = v_job) <> s1, 'the stamp changes when the unit is corrected';
  assert (select street2 from crew_job_roof_view where job_id = current_setting('rs.job3')::uuid) is null, 'none for a job whose street is its estimate''s';
  delete from job_bookings where job_id = v_job;
  delete from jobs where id = v_job;
  delete from appointments where id = 'd9400000-0000-0000-0000-000000000001';
end $$;
select set_config('request.jwt.claim.sub', :'crewa', false);

-- The stamp follows the lookup's house check and choices.
do $$
declare s1 text; s2 text; s3 text;
begin
  select stamp into s1 from crew_job_roof_view where job_id = current_setting('rs.job3')::uuid;
  assert s1 like 'd9000000-0000-0000-0000-000000000002:%' and (select roof_state from crew_job_roof_view where job_id = current_setting('rs.job3')::uuid) = 'done', 'done, with the lookup''s stamp';
  update roof_lookups set choices = '{"overhangIn": 18, "roles": {}, "faces": {}, "wastePct": null}' where id = 'd9000000-0000-0000-0000-000000000002';
  select stamp into s2 from crew_job_roof_view where job_id = current_setting('rs.job3')::uuid;
  update roof_lookups set confirmed_at = now(), confirmed_by = '00000000-0000-0000-0000-000000a9b0c3' where id = 'd9000000-0000-0000-0000-000000000002';
  select stamp into s3 from crew_job_roof_view where job_id = current_setting('rs.job3')::uuid;
  assert s1 <> s2 and s2 <> s3, 'the stamp changes with the choices and with the house check';
end $$;

-- ---------------------------------------------------------------------------
-- A crew reads no lookup row itself, even one logged under its own name
-- ---------------------------------------------------------------------------
insert into roof_lookups (id, created_by, address, address_key, status, result) values
  ('d9000000-0000-0000-0000-000000000003', :'crewa', '4 Gable Test Ln, Newark, DE 19711', '4 gable test ln newark de 19711', 'done', '{"format": 3}');
set role authenticated;
select set_config('request.jwt.claim.sub', :'crewa', false);
do $$ begin
  assert (select count(*) from roof_lookups) = 0, 'a crew reads no roof_lookups row, not even the automatic lookup logged under its name';
  assert (select lookup_id from crew_job_roof_view where job_id = current_setting('rs.job3')::uuid) = 'd9000000-0000-0000-0000-000000000002',
    'only which lookup its job shows';
end $$;
select set_config('request.jwt.claim.sub', :'est', false);
do $$ begin
  assert (select count(*) from roof_lookups where id in ('d9000000-0000-0000-0000-000000000001', 'd9000000-0000-0000-0000-000000000002')) = 2
     and (select count(*) from roof_lookups where id = 'd9000000-0000-0000-0000-000000000003') = 0, 'an estimator reads their own lookups, as before';
end $$;
select set_config('request.jwt.claim.sub', :'office', false);
do $$ begin
  assert (select count(*) from roof_lookups where id::text like 'd9000000-0000-0000-0000-00000000000_') = 3, 'the office reads every lookup, as before';
end $$;
reset role;

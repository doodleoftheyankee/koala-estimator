-- ServiceMinder proposals (20261207000001_serviceminder_proposals.sql): what each booked job was
-- sold for, saved only by the automatic update that holds the lock (serviceminder_proposals_apply,
-- the server), never with a cost; on booked jobs by ServiceMinder's own record (the proposal each
-- booking was booked from, serviceminder_roots_apply) or the office's one tap (two accepted and none
-- named: possible, the office chooses), the office's choices kept by every update; who reads what (owner and office everything; an estimator the proposals of the
-- customers of their own estimate visits, never the customer's link; a crew only what was sold on its
-- own jobs, through crew_serviceminder_scope_view: the work on its card (part, quantity, description)
-- and, since the owner's decision of Dec 2026, every line at the customer's price, rebates as negative
-- lines, and each proposal's total; never a cost or the customer's link). The owner's sample numbers (a 4,510.00 proposal: fiberglass, removal,
-- air sealing, closed cell, rebates and Sales lines) with made-up customers, streets and 555
-- numbers. No quote, appointment or job row changes (md5 of every row before and after). Every id
-- here is new; the bookings are on a source of their own (serviceminder.prtest), 5 to 50 days ahead.

\set owner  '00000000-0000-0000-0000-000000000d41'
\set office '00000000-0000-0000-0000-000000000d42'
\set est    '00000000-0000-0000-0000-000000000d43'
\set est2   '00000000-0000-0000-0000-000000000d44'
\set crewa  '00000000-0000-0000-0000-000000000d45'
\set crewb  '00000000-0000-0000-0000-000000000d46'

insert into auth.users (id) values (:'owner'), (:'office'), (:'est'), (:'est2'), (:'crewa'), (:'crewb');
insert into profiles (id, role, full_name) values
  (:'owner', 'owner', 'Owner PR'), (:'office', 'office', 'Office PR'), (:'est', 'estimator', 'Estimator PR'),
  (:'est2', 'estimator', 'Estimator PR Two'), (:'crewa', 'crew', 'Crew Lead PR-A'), (:'crewb', 'crew', 'Crew Lead PR-B');
insert into crews (id, name, size, blended_hourly_cost) values
  ('d4e00000-0000-0000-0000-00000000000a', 'Crew PR-A', 2, 35),
  ('d4e00000-0000-0000-0000-00000000000b', 'Crew PR-B', 2, 35);
insert into crew_members (crew_id, profile_id, is_lead) values
  ('d4e00000-0000-0000-0000-00000000000a', :'crewa', true),
  ('d4e00000-0000-0000-0000-00000000000b', :'crewb', true);
insert into app_settings (key, value) values ('schedule.source', '"serviceminder"') on conflict (key) do update set value = excluded.value;

-- ---------------------------------------------------------------------------
-- The bookings (an import, as the CSV or an update makes them): installs become jobs at commit
-- ---------------------------------------------------------------------------
create temp table pr_file (ext text primary key, r jsonb not null);
create function pg_temp.pr_book(p_ext text, p_contact text, p_day int, p_kind text, p_service text, p_crew text, p_street text, p_assigned uuid default null)
returns void language sql as $$
  insert into pr_file (ext, r) values (p_ext, jsonb_build_object(
    'external_id', p_ext, 'external_contact_id', p_contact, 'service', p_service, 'kind', p_kind,
    'starts_at', to_char(((current_date + p_day)::timestamp + interval '9 hours') at time zone 'America/New_York' at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'duration_minutes', 480, 'duration_text', '1 day', 'timeframe', null,
    'customer_name', 'Proposal Customer ' || p_contact, 'email', null, 'phone', '555-010-04' || right(p_ext, 2),
    'street', p_street, 'street2', null, 'city', 'Testville', 'state', 'PA', 'zip', '19001',
    'parts', '["Fiberglass"]'::jsonb, 'crew_parts', '["Fiberglass"]'::jsonb,
    'agent_name', null, 'additional_agents', '[]'::jsonb, 'assigned_profile_id', p_assigned,
    'crew_id', case p_crew when 'A' then 'd4e00000-0000-0000-0000-00000000000a' when 'B' then 'd4e00000-0000-0000-0000-00000000000b' end,
    'notes', null, 'flash_message', null, 'constraints_text', null, 'custom_fields', '{}'::jsonb))
$$;
select pg_temp.pr_book('9201', 'PR-501', 30, 'install', 'Residential Retrofit', 'A', '12 Sample Street');
select pg_temp.pr_book('9202', 'PR-502', 32, 'install', 'Attic Insulation', 'A', '34 Fictional Ave');
select pg_temp.pr_book('9203', 'PR-503', 34, 'install', 'Residential Retrofit', 'B', '56 Imaginary Rd');
select pg_temp.pr_book('9204', 'PR-504', 5, 'estimate', 'Evaluation', null, '78 Nowhere Lane', :'est');
select pg_temp.pr_book('9205', 'PR-505', 36, 'install', 'Air Sealing', 'A', '90 Pretend Court');
select pg_temp.pr_book('9206', 'PR-501', 50, 'install', 'Residential Retrofit', 'A', '12 Sample Street');
select coalesce(jsonb_agg(r order by ext), '[]') as rows from pr_file \gset
set role service_role;
select appointments_apply_import(jsonb_build_object('source', 'serviceminder.prtest', 'filename', 'proposals.csv',
         'window_start', current_date, 'window_end', current_date + 60, 'tz', 'America/New_York'), :'rows') as imported \gset
reset role;

-- Each booking's job, read once here (signed-in users below read no booking).
create temp table pr_jobs as
  select a.external_id as ext, b.job_id from job_bookings b join appointments a on a.id = b.appointment_id
   where a.source = 'serviceminder.prtest';
grant select on pr_jobs to public;
create function pg_temp.job_of(p_ext text) returns uuid language sql as $$
  select j.job_id from pr_jobs j where j.ext = p_ext
$$;
create function pg_temp.rows_md5() returns text language sql as $$
  select concat_ws('|',
    (select md5(coalesce(string_agg(row_to_json(q)::text, ',' order by q.id), '')) from quotes q),
    (select md5(coalesce(string_agg(row_to_json(a)::text, ',' order by a.id), '')) from appointments a),
    (select md5(coalesce(string_agg(row_to_json(j)::text, ',' order by j.id), '')) from jobs j),
    (select md5(coalesce(string_agg(row_to_json(b)::text, ',' order by b.appointment_id), '')) from job_bookings b))
$$;
do $$ begin
  assert pg_temp.job_of('9201') is not null and pg_temp.job_of('9202') is not null and pg_temp.job_of('9203') is not null
     and pg_temp.job_of('9205') is not null and pg_temp.job_of('9206') is not null, 'every install is a booked job';
  assert pg_temp.job_of('9201') <> pg_temp.job_of('9206'), 'the second install of PR-501, 20 days later, is a job of its own';
  assert pg_temp.job_of('9204') is null, 'the estimate visit is no job';
end $$;
-- The hard rule: proposals never change a quote, an appointment, a job or a booking.
select set_config('pr.rows', pg_temp.rows_md5(), false);

-- ---------------------------------------------------------------------------
-- The proposals, as the app sends them (lib/proposals/normalize.ts)
-- ---------------------------------------------------------------------------
create temp table pr_house (contact text primary key, street text not null);
insert into pr_house values ('PR-501', '12 Sample Street'), ('PR-502', '34 Fictional Ave'), ('PR-503', '56 Imaginary Rd'),
                            ('PR-504', '78 Nowhere Lane'), ('PR-505', '90 Pretend Court');
-- The server's role builds proposals with it below.
grant select on pr_house to public;
-- A line as ServiceMinder sends it, its raw copy with a unit cost (and a part with a cost) that must never be kept.
create function pg_temp.ln(p_no int, p_part text, p_total numeric, p_desc text default null, p_counted boolean default true) returns jsonb
language sql as $$
  select jsonb_build_object('line_no', p_no, 'line_id', 880000 + p_no, 'part_name', p_part, 'description', p_desc, 'notes', null,
    'quantity', 1, 'unit_price', p_total, 'discount', 0, 'line_total', p_total, 'line_tax', 0, 'taxable', false, 'internal', false,
    'option_id', null, 'option_name', null, 'option_selected', null, 'counted', p_counted,
    'raw', jsonb_build_object('Id', 880000 + p_no, 'Quantity', 1, 'UnitPrice', p_total, 'UnitCost', round(p_total * 0.4, 2),
                              'ExtendedTotal', p_total, 'LineDescription', p_desc,
                              'Part', jsonb_build_object('Id', 990 + p_no, 'Name', p_part, 'StandardCost', 12.5)))
$$;
create function pg_temp.pr(p_id bigint, p_contact text, p_accepted date, p_lines jsonb, p_extra jsonb default '{}') returns jsonb
language sql as $$
  select jsonb_build_object('id', p_id, 'contact_id', p_contact, 'customer_name', 'Proposal Customer ' || p_contact,
    'street', (select h.street from pr_house h where h.contact = p_contact), 'street2', null, 'city', 'Testville', 'state', 'PA', 'zip', '19001',
    'proposal_date', coalesce(p_accepted, current_date) - 5, 'status', case when p_accepted is null then 'Open' else 'Accepted' end,
    'accepted_on', p_accepted, 'is_open', p_accepted is null, 'title', 'Attic and basement ' || p_id, 'service_name', 'Residential Retrofit',
    'description', null, 'service_price', 0, 'tax', 0,
    'total', (select coalesce(sum((x->>'line_total')::numeric) filter (where (x->>'counted')::boolean), 0) from jsonb_array_elements(p_lines) x),
    'change_order_for', null, 'bundle_with', null, 'client_url', 'https://example.com/proposal/' || p_id,
    'head_hash', md5('head ' || p_id), 'lines', p_lines) || p_extra
$$;
-- The owner's sample: 0.00 + 2700 + 1600 + 1850 + 60 + 600 + 1200 - 900 - 1100 - 200 - 600 - 700 = 4510.00.
create function pg_temp.sample() returns jsonb language sql as $$
  select jsonb_build_array(
    pg_temp.ln(0, 'Fiberglass', 2700.00, 'Install fiberglass blown-in to R-49 1050SQFT'),
    pg_temp.ln(1, 'Insulation Removal and Disposal', 1600.00, 'Remove and dispose of the old attic insulation 1050SQFT'),
    pg_temp.ln(2, 'Home Air Sealing', 1850.00, 'Seal the attic bypasses and top plates'),
    pg_temp.ln(3, 'Sales', 60.00, 'Baffle attic space at the eaves'),
    pg_temp.ln(4, 'Closed Cell 2" LP', 600.00, 'Closed cell foam on the basement rim joists 130LNFT'),
    pg_temp.ln(5, 'Closed Cell 2" LP', 1200.00, 'Closed cell foam on the crawl space walls 210SQFT'),
    pg_temp.ln(6, 'Air Seal Rebate', -900.00, '20% Reduction'),
    pg_temp.ln(7, 'R-30 Rebate', -1100.00),
    pg_temp.ln(8, 'Rim Joist Rebate', -200.00),
    pg_temp.ln(9, 'Foundation Wall Rebate', -600.00),
    pg_temp.ln(10, 'Sales', -700.00, 'Bonus Rebate (Valid Until 12/31)'))
$$;
create function pg_temp.all_proposals() returns jsonb language sql as $$
  select jsonb_build_array(
    -- PR-501: the sold proposal, accepted 10 days ago; an accepted change order; a bundled one the
    -- customer accepted with it; a change order not accepted yet; and a later proposal accepted after
    -- the first install began. (A bundled one not accepted is not counted: 93_..._links, J.)
    pg_temp.pr(70001, 'PR-501', current_date - 10, pg_temp.sample()),
    pg_temp.pr(70002, 'PR-501', current_date - 8, jsonb_build_array(pg_temp.ln(0, 'Closed Cell 2" LP', 300.00, 'Extra rim joists 20LNFT')),
               jsonb_build_object('change_order_for', 70001, 'title', 'Change order: more rim joists')),
    pg_temp.pr(70003, 'PR-501', current_date - 10, jsonb_build_array(pg_temp.ln(0, 'Baffles', 120.00, 'Baffles at every rafter bay')),
               jsonb_build_object('bundle_with', 70001, 'is_open', false, 'status', 'Bundled')),
    pg_temp.pr(70004, 'PR-501', null, jsonb_build_array(pg_temp.ln(0, 'Garage Ceiling Batts', 500.00, 'Batts over the garage 300SQFT')),
               jsonb_build_object('change_order_for', 70001)),
    pg_temp.pr(70050, 'PR-501', current_date + 40, jsonb_build_array(pg_temp.ln(0, 'Fiberglass', 900.00, 'Top up the garage attic 400SQFT'))),
    -- PR-502: two accepted, not bundled: possible, the office chooses.
    pg_temp.pr(70010, 'PR-502', current_date - 20, jsonb_build_array(pg_temp.ln(0, 'Fiberglass', 1500.00, 'Attic 600SQFT'))),
    pg_temp.pr(70011, 'PR-502', current_date - 3, jsonb_build_array(pg_temp.ln(0, 'Cellulose', 1700.00, 'Attic 600SQFT'))),
    -- PR-503: one at another house (never linked) and one at the booking's house.
    pg_temp.pr(70020, 'PR-503', current_date - 6, jsonb_build_array(pg_temp.ln(0, 'Fiberglass', 800.00, 'Other house attic')),
               jsonb_build_object('street', '99 Elsewhere Way', 'zip', '19009')),
    pg_temp.pr(70021, 'PR-503', current_date - 4, jsonb_build_array(pg_temp.ln(0, 'Spray Foam Walls', 2200.00, 'Basement walls 400SQFT'))),
    -- PR-504: open, for the estimator's visit; PR-505: accepted, but its only booking is an air sealing day.
    pg_temp.pr(70030, 'PR-504', null, jsonb_build_array(pg_temp.ln(0, 'Fiberglass', 1900.00, 'Attic 800SQFT'))),
    pg_temp.pr(70040, 'PR-505', current_date - 2, jsonb_build_array(pg_temp.ln(0, 'Home Air Sealing', 950.00, 'Whole house'))))
$$;

-- An update holds the lock (as the server's claim takes it).
update appointment_sync_state
   set connected = true, auto_sync = true, running_since = null, run_id = null, last_status = null, last_finished_at = null,
       last_success_at = null, last_error_kind = null, failures = 0
 where source = 'serviceminder';
set role service_role;
select appointment_sync_claim('now', 0, 0, 300) as run \gset
select set_config('pr.run', :'run', false);
reset role;

-- ---------------------------------------------------------------------------
-- 1. Only the server's update that holds the lock writes proposals
-- ---------------------------------------------------------------------------
select pg_temp.all_proposals() as props \gset
set role anon;
do $$ begin
  begin perform 1 from serviceminder_proposals; assert false, 'the public read proposals';
  exception when insufficient_privilege then null; end;
  begin perform 1 from crew_serviceminder_scope_view; assert false, 'the public read the crew scope';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', :'owner', false);
do $$ begin
  begin
    perform serviceminder_proposals_apply(gen_random_uuid(), '[]', '{}');
    assert false, 'a signed-in user called the server''s apply';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into serviceminder_proposals (id, head_hash) values (79999, md5('x'));
    assert false, 'the owner wrote a proposal directly';
  exception when insufficient_privilege then null;
  end;
  begin
    perform serviceminder_roots_apply(gen_random_uuid(), '[]');
    assert false, 'a signed-in user wrote where bookings came from';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
set role service_role;
do $$ begin
  begin
    perform serviceminder_proposals_apply(gen_random_uuid(), '[]', '{}');
    assert false, 'an update that does not hold the lock saved proposals';
  exception when sqlstate '55000' then null;
  end;
end $$;
-- A total that is not the service line, the lines in it and the tax is refused: nothing saved.
do $$ begin
  begin
    perform serviceminder_proposals_apply(current_setting('pr.run')::uuid,
      jsonb_build_array(pg_temp.pr(70001, 'PR-501', current_date - 10, pg_temp.sample(), '{"total": 4511.00}')), '{}');
    assert false, 'a wrong total was saved';
  exception when sqlstate '22023' then null;
  end;
end $$;
reset role;
do $$ begin
  assert (select count(*) from serviceminder_proposals where id between 70000 and 79999) = 0, 'nothing saved by the refused calls';
end $$;

-- ---------------------------------------------------------------------------
-- 2. The update saves them: lines without any cost, the sample's total; and ServiceMinder's record of
--    where each booking came from (the first install of PR-501, its second install, PR-503's; none
--    named for PR-502's and the air sealing day: those ask the office)
-- ---------------------------------------------------------------------------
set role service_role;
select set_config('pr.roots', serviceminder_roots_apply(:'run', '[{"appointment_id": "9201", "root_proposal_id": 70001}, {"appointment_id": "9206", "root_proposal_id": 70050},
         {"appointment_id": "9202", "root_proposal_id": 0}, {"appointment_id": "9203", "root_proposal_id": 70021}, {"appointment_id": 9205, "root_proposal_id": null},
         {"appointment_id": "9204"}, {"appointment_id": "88889999", "root_proposal_id": 70001}]')::text, false);
select set_config('pr.first', serviceminder_proposals_apply(:'run', :'props', '{"open_ids": [70030, 70004]}')::text, false);
reset role;
do $$
declare
  c jsonb := current_setting('pr.first')::jsonb;
  j1 uuid := pg_temp.job_of('9201'); j1b uuid := pg_temp.job_of('9206'); j2 uuid := pg_temp.job_of('9202');
  j3 uuid := pg_temp.job_of('9203'); j5 uuid := pg_temp.job_of('9205');
begin
  assert c->>'added' = '11' and c->>'changed' = '0' and c->>'unchanged' = '0' and c->>'lines_read' = '11', 'eleven proposals added, their lines read: ' || c;
  assert (select total from serviceminder_proposals where id = 70001) = 4510.00, 'the sample''s total is 4,510.00';
  assert (select count(*) from serviceminder_proposal_lines where proposal_id = 70001) = 11, 'its eleven lines';
  assert (select string_agg(part_name || ' ' || line_total, '; ' order by line_no) from serviceminder_proposal_lines where proposal_id = 70001)
       = 'Fiberglass 2700.00; Insulation Removal and Disposal 1600.00; Home Air Sealing 1850.00; Sales 60.00; Closed Cell 2" LP 600.00; Closed Cell 2" LP 1200.00; Air Seal Rebate -900.00; R-30 Rebate -1100.00; Rim Joist Rebate -200.00; Foundation Wall Rebate -600.00; Sales -700.00',
    'every line in order, rebates negative';
  assert not exists (select 1 from serviceminder_proposal_lines l, jsonb_each(l.raw) e where e.key ~* 'cost')
     and not exists (select 1 from serviceminder_proposal_lines l where l.raw::text ~* 'cost'),
    'no line keeps a cost (UnitCost, nor a part''s cost)';
  assert (select raw->>'UnitPrice' from serviceminder_proposal_lines where proposal_id = 70001 and line_no = 0) = '2700.00'
     and (select raw->'Part'->>'Name' from serviceminder_proposal_lines where proposal_id = 70001 and line_no = 0) = 'Fiberglass',
    'the rest of the raw line is kept';
  assert (select client_url from serviceminder_proposal_urls where proposal_id = 70001) = 'https://example.com/proposal/70001', 'the customer''s link, apart';
  -- ServiceMinder's record: each booking Koala has (the one it does not have is left out), none named kept as none.
  assert current_setting('pr.roots')::jsonb = '{"listed": 7, "known": 6, "named": 3, "changed": 6}', 'the roots kept: ' || current_setting('pr.roots');
  assert (select count(*) from serviceminder_appointment_roots r join appointments a on a.id = r.booking_id where a.source = 'serviceminder.prtest') = 6
     and (select string_agg(a.external_id || ':' || coalesce(r.root_proposal_id::text, '-'), ',' order by a.external_id)
            from serviceminder_appointment_roots r join appointments a on a.id = r.booking_id where a.source = 'serviceminder.prtest')
       = '9201:70001,9202:-,9203:70021,9204:-,9205:-,9206:70050',
    'one row per booking, 0, null and missing all none named';
  -- The jobs.
  assert (select string_agg(proposal_id || ':' || via || ':' || in_total, ',' order by proposal_id) from serviceminder_job_listed where job_id = j1)
       = '70001:root:true,70002:change_order:true,70003:bundled:true,70004:change_order:false',
    'the first install of PR-501: the proposal it was booked from, its accepted change order and its bundled one; the open change order listed, not counted';
  assert (select sold_total from serviceminder_job_summary where job_id = j1) = 4930.00, 'the sold price: 4,510.00 + 300.00 + 120.00';
  assert (select string_agg(proposal_id || ':' || via, ',' order by proposal_id) from serviceminder_job_listed where job_id = j1b) = '70050:root',
    'the second install of PR-501: the proposal ServiceMinder says it came from';
  assert not exists (select 1 from serviceminder_job_listed where job_id = j2)
     and (select string_agg(kind || ':' || proposal_id, ',' order by proposal_id) from serviceminder_job_offers where job_id = j2) = 'possible:70010,possible:70011'
     and (select asks from serviceminder_job_summary where job_id = j2),
    'none named and two accepted: both possible, the Jobs list asks; never a guess';
  assert (select string_agg(proposal_id || ':' || via, ',' order by proposal_id) from serviceminder_job_listed where job_id = j3) = '70021:root'
     and (select string_agg(kind || ':' || proposal_id, ',') from serviceminder_job_offers where job_id = j3) = 'also:70020'
     and not (select asks from serviceminder_job_summary where job_id = j3),
    'PR-503: the one it was booked from; the other accepted one offered beside it, not asked';
  assert not exists (select 1 from serviceminder_job_listed where job_id = j5)
     and (select string_agg(kind || ':' || proposal_id, ',') from serviceminder_job_offers where job_id = j5) = 'possible:70040',
    'an air sealing day booked by hand takes no proposal by itself: the office is asked';
  assert c->>'linked' = '3' and c->>'possible' = '2', 'counted: 3 jobs with a sold price, 2 asking: ' || c;
  assert pg_temp.rows_md5() = current_setting('pr.rows'), 'no quote, appointment, job or booking changed';
  assert (select count(*) from audit_log where action = 'serviceminder.proposals') = 1
     and not exists (select 1 from audit_log where action like 'serviceminder.proposal%' and context::text ~* '(example|https|customer|street|sample|[0-9]{3,}\.[0-9]{2})'),
    'audited with counts only: no customer, link or price';
end $$;

-- The same data again changes nothing; a status change without its lines keeps them, flags them unread, no total.
set role service_role;
select set_config('pr.again', serviceminder_proposals_apply(:'run', :'props', '{}')::text, false);
select set_config('pr.headonly', serviceminder_proposals_apply(:'run', jsonb_build_array(pg_temp.pr(70001, 'PR-501', current_date - 10, pg_temp.sample(),
         jsonb_build_object('status', 'Won', 'head_hash', md5('head 70001 won'), 'lines', null))), '{"last": false}')::text, false);
reset role;
do $$ begin
  assert current_setting('pr.again')::jsonb @> '{"added": 0, "changed": 0, "unchanged": 11}', 'the same data again: all unchanged: ' || current_setting('pr.again');
  assert current_setting('pr.headonly')::jsonb @> '{"changed": 1, "lines_read": 0}', 'a change read without its lines';
  assert (select status = 'Won' and total is null and not lines_read from serviceminder_proposals where id = 70001)
     and (select count(*) from serviceminder_proposal_lines where proposal_id = 70001) = 11,
    'its lines are kept, flagged to read again; no total until they are';
  assert (select sold_total is null and reading from serviceminder_job_summary where job_id = pg_temp.job_of('9201')),
    'the Jobs list says the sold price is being read meanwhile (never a smaller price)';
end $$;
set role service_role;
select serviceminder_proposals_apply(:'run', jsonb_build_array(pg_temp.pr(70001, 'PR-501', current_date - 10, pg_temp.sample(),
         jsonb_build_object('status', 'Won', 'head_hash', md5('head 70001 won')))), '{}') as relined \gset
reset role;
do $$ begin
  assert (select total = 4510.00 and lines_read from serviceminder_proposals where id = 70001), 'read again: the total is back';
end $$;

-- A link that is not https is not kept.
set role service_role;
select serviceminder_proposals_apply(:'run', jsonb_build_array(pg_temp.pr(70040, 'PR-505', current_date - 2,
         jsonb_build_array(pg_temp.ln(0, 'Home Air Sealing', 950.00, 'Whole house')), '{"client_url": "javascript:alert(1)"}')), '{}') as badurl \gset
reset role;
do $$ begin
  assert not exists (select 1 from serviceminder_proposal_urls where proposal_id = 70040), 'a link that is not https is not kept';
end $$;

-- ---------------------------------------------------------------------------
-- 3. Who reads what
-- ---------------------------------------------------------------------------
set role authenticated;
select set_config('request.jwt.claim.sub', :'office', false);
do $$ begin
  assert (select count(*) from serviceminder_proposals where id between 70000 and 79999) = 11, 'the office reads every proposal';
  assert (select count(*) from serviceminder_proposal_lines where proposal_id between 70000 and 79999) = 21, 'and every line';
  assert (select count(*) from serviceminder_proposal_urls where proposal_id between 70000 and 79999) = 10, 'and the customers'' links';
  assert (select count(*) from serviceminder_job_listed where proposal_id between 70000 and 79999) = 6, 'and the proposals on jobs';
  assert (select count(*) from serviceminder_job_offers where proposal_id between 70000 and 79999) = 4, 'and the ones offered';
  assert (select sold_total from serviceminder_job_summary where job_id = pg_temp.job_of('9201')) = 4930.00, 'and the sold price of a job';
  assert (select count(*) from serviceminder_proposal_sync) = 1, 'and the proposals'' status';
  begin
    update serviceminder_proposals set total = 1 where id = 70001;
    assert false, 'the office changed a proposal';
  exception when insufficient_privilege then null;
  end;
end $$;
select set_config('request.jwt.claim.sub', :'est', false);
do $$ begin
  assert (select string_agg(id::text, ',' order by id) from serviceminder_proposals) = '70030', 'an estimator reads the proposals of their own visits'' customers only';
  assert (select count(*) from serviceminder_proposal_lines) = 1 and (select total from serviceminder_proposals where id = 70030) = 1900.00, 'with its lines and total';
  assert (select count(*) from serviceminder_proposal_urls) = 0, 'never the customer''s link';
  assert (select count(*) from serviceminder_job_listed) = 0 and (select count(*) from serviceminder_job_offers) = 0
     and (select count(*) from serviceminder_job_summary) = 0, 'nor the jobs';
  begin perform 1 from serviceminder_appointment_roots; assert false, 'an estimator read the roots';
  exception when insufficient_privilege then null; end;
  begin perform 1 from serviceminder_job_choices; assert false, 'an estimator read the office''s choices';
  exception when insufficient_privilege then null; end;
  -- The crew app is open to an estimator, to look only (20261224000001): the scope sold on every job at
  -- the customer's prices, as a crew reads its own (never a line ServiceMinder marks internal:
  -- tests/sql/9k_crew_app_roof_sheet.test.sql). The proposals themselves stay as above.
  assert (select count(*) from crew_serviceminder_scope_view) > 0, 'the crew app''s scope of every job, as a crew reads its own';
  assert (select count(*) from serviceminder_proposal_sync) = 0, 'nor the status';
end $$;
select set_config('request.jwt.claim.sub', :'est2', false);
do $$ begin
  assert (select count(*) from serviceminder_proposals) = 0, 'another estimator reads none of them';
end $$;
select set_config('request.jwt.claim.sub', :'crewa', false);
do $$
declare t text;
begin
  assert (select count(*) from serviceminder_proposals) = 0 and (select count(*) from serviceminder_proposal_lines) = 0
     and (select count(*) from serviceminder_proposal_urls) = 0 and (select count(*) from serviceminder_job_listed) = 0
     and (select count(*) from serviceminder_job_offers) = 0 and (select count(*) from serviceminder_job_summary) = 0
     and (select count(*) from serviceminder_proposal_sync) = 0,
    'a crew reads no proposal, line, link, job''s proposals, offer, sold price or status';
  begin perform 1 from serviceminder_job_tree; assert false, 'a crew read the private view';
  exception when insufficient_privilege then null; end;
  -- The work on its own job's card (the first columns): part, quantity, description; the Sales line of work; the rebates
  -- and the Sales line about money are no work (they come with their prices, below); the open change order and other
  -- jobs left out.
  assert (select string_agg(part || ' | ' || coalesce(description, '-'), '; ' order by sort, proposal_id, line_no) from crew_serviceminder_scope_view
           where job_id = pg_temp.job_of('9201'))
       = 'Fiberglass | Install fiberglass blown-in to R-49 1050SQFT; Insulation Removal and Disposal | Remove and dispose of the old attic insulation 1050SQFT; Home Air Sealing | Seal the attic bypasses and top plates; Sales | Baffle attic space at the eaves; Closed Cell 2" LP | Closed cell foam on the basement rim joists 130LNFT; Closed Cell 2" LP | Closed cell foam on the crawl space walls 210SQFT; Baffles | Baffles at every rafter bay; Closed Cell 2" LP | Extra rim joists 20LNFT',
    'crew A reads the scope sold on its job: the baffles under Sales, no rebate, no Sales money line, nothing not accepted';
  assert (select count(*) from crew_serviceminder_scope_view where job_id = pg_temp.job_of('9203')) = 0, 'never another crew''s job';
  -- The customer's prices with it (the owner's decision, Dec 2026): every counted line at its price, the rebates and the
  -- Sales line about money as negative lines, each proposal's total; the proposals counted on the job add up to the sold
  -- price the office reads (4,930.00). The words never carry an amount, a cost, the customer's link or the customer.
  select string_agg(concat_ws(' ', v.part, v.description, v.item, v.words, v.title, v.service_name), ' ') into t from crew_serviceminder_scope_view v;
  assert t !~ '\$' and t !~ '(2700|1600|1850|4510|4930|1100|1200|\.00|(^|\s)-[0-9])' and t !~* '(cost|https|customer)',
    'no amount, cost, link or customer in the words a crew reads: ' || t;
  assert (select string_agg(item || ' ' || line_total, '; ' order by line_no) from crew_serviceminder_scope_view
           where job_id = pg_temp.job_of('9201') and proposal_id = 70001 and kind = 'money')
       = 'Air Seal Rebate -900.00; R-30 Rebate -1100.00; Rim Joist Rebate -200.00; Foundation Wall Rebate -600.00; Sales -700.00',
    'the rebates and the Sales line about money at their prices, as negative lines';
  assert (select string_agg(item || ' ' || line_total, '; ' order by line_no) from crew_serviceminder_scope_view
           where job_id = pg_temp.job_of('9201') and proposal_id = 70001 and kind = 'work')
       = 'Fiberglass 2700.00; Insulation Removal and Disposal 1600.00; Home Air Sealing 1850.00; Sales 60.00; Closed Cell 2" LP 600.00; Closed Cell 2" LP 1200.00',
    'the work at its prices';
  assert (select sum(x.total) from (select distinct proposal_id, total from crew_serviceminder_scope_view where job_id = pg_temp.job_of('9201') and counted_here) x) = 4930.00
     and (select min(job_counted) from crew_serviceminder_scope_view where job_id = pg_temp.job_of('9201')) = 3,
    'the three proposals counted on the job, at their totals, add up to the sold price the office reads';
  assert (select string_agg(column_name, ',' order by ordinal_position) from information_schema.columns
           where table_schema = 'public' and table_name = 'crew_serviceminder_scope_view')
       = 'job_id,proposal_id,sort,line_no,part,quantity,description,taken_off,changed,kind,item,words,unit_price,line_total,title,service_name,service_price,tax,total,counted_here,counted_on_day,job_counted,'
         || 'total_office_only,discount',
    'the crew view''s columns: the work first, as older app code reads it; the customer''s prices appended; no cost, margin or link column';
  assert (select quantity from crew_serviceminder_scope_view where job_id = pg_temp.job_of('9201') and proposal_id = 70001 and line_no = 0) = 1, 'the line''s quantity';
end $$;
select set_config('request.jwt.claim.sub', :'crewb', false);
do $$ begin
  assert (select string_agg(part, ',') from crew_serviceminder_scope_view) = 'Spray Foam Walls', 'crew B reads its own job''s scope only';
end $$;
reset role;
select set_config('request.jwt.claim.sub', '', false);

-- The office's choice of a part of work hidden from crews applies (crew A reads it); a description's price with
-- cents is taken out.
insert into appointment_hidden_parts (name, hidden) values ('Home Air Sealing', true) on conflict (name) do update set hidden = excluded.hidden;
set role authenticated;
select set_config('request.jwt.claim.sub', :'crewa', false);
do $$ begin
  assert (select count(*) from crew_serviceminder_scope_view where job_id = pg_temp.job_of('9201') and part = 'Closed Cell 2" LP') = 3, '(crew A reads its job)';
  assert (select count(*) from crew_serviceminder_scope_view where job_id = pg_temp.job_of('9201') and part = 'Home Air Sealing') = 0
     and (select count(*) from crew_serviceminder_scope_view where job_id = pg_temp.job_of('9201') and (item = 'Home Air Sealing' or words ~ 'attic bypasses')) = 0,
    'a part of work the office hides is left out, its words too';
  assert (select count(*) from crew_serviceminder_scope_view where job_id = pg_temp.job_of('9201') and kind = 'other' and line_total = 1850.00) = 1,
    'its amount stays on the card (the lines still add up to the total)';
  assert serviceminder_crew_text('Fiberglass 2700.00 over 1050SQFT ($2,700), -1,100.00 off') = 'Fiberglass over 1050SQFT, off',
    'amounts with cents and $ amounts taken out, quantities kept: ' || serviceminder_crew_text('Fiberglass 2700.00 over 1050SQFT ($2,700), -1,100.00 off');
  assert serviceminder_crew_text('R-49 at 5.5 in, 12/31') = 'R-49 at 5.5 in, 12/31', 'R-values, inches and dates kept';
end $$;
reset role;
select set_config('request.jwt.claim.sub', '', false);
delete from appointment_hidden_parts where name = 'Home Air Sealing';

-- ---------------------------------------------------------------------------
-- 4. The office's one tap; every update keeps it
-- ---------------------------------------------------------------------------
set role authenticated;
select set_config('request.jwt.claim.sub', :'crewa', false);
do $$ begin
  begin perform serviceminder_office_choose(pg_temp.job_of('9202'), 70011); assert false, 'a crew chose a proposal';
  exception when sqlstate '42501' then null; end;
end $$;
select set_config('request.jwt.claim.sub', :'est', false);
do $$ begin
  begin perform serviceminder_office_choose(pg_temp.job_of('9202'), 70011); assert false, 'an estimator chose a proposal';
  exception when sqlstate '42501' then null; end;
end $$;
select set_config('request.jwt.claim.sub', :'office', false);
do $$ begin
  begin perform serviceminder_office_choose(pg_temp.job_of('9202'), 70021); assert false, 'another customer''s proposal went on the job';
  exception when sqlstate '22023' then null; end;
  begin perform serviceminder_office_choose(pg_temp.job_of('9202'), 70004); assert false, 'an open change order went on the job by itself';
  exception when sqlstate '22023' then null; end;
  perform serviceminder_office_choose(pg_temp.job_of('9202'), 70011);
  assert (select string_agg(proposal_id || ':' || via || ':' || in_total, ',' order by proposal_id) from serviceminder_job_listed where job_id = pg_temp.job_of('9202'))
       = '70011:office:true'
     and (select string_agg(kind || ':' || proposal_id, ',') from serviceminder_job_offers where job_id = pg_temp.job_of('9202')) = 'also:70010'
     and not (select asks from serviceminder_job_summary where job_id = pg_temp.job_of('9202')),
    'one tap: the office''s choice is the job''s, the other is offered beside it, the Jobs list no longer asks';
  perform serviceminder_office_choose(pg_temp.job_of('9205'), 70040);
  assert (select via || ':' || in_total from serviceminder_job_listed where job_id = pg_temp.job_of('9205') and proposal_id = 70040) = 'office:true',
    'the office puts a proposal on the air sealing day';
end $$;
reset role;
select set_config('request.jwt.claim.sub', '', false);
set role service_role;
select serviceminder_proposals_apply(:'run', :'props', '{}') as kept \gset
reset role;
do $$ begin
  assert (select string_agg(proposal_id || ':' || via, ',' order by proposal_id) from serviceminder_job_listed where job_id = pg_temp.job_of('9202')) = '70011:office',
    'an update keeps the office''s choice';
  assert (select count(*) from audit_log where action = 'serviceminder.proposal_used') = 2, 'each choice audited';
  assert pg_temp.rows_md5() = current_setting('pr.rows'), 'still no quote, appointment, job or booking changed';
end $$;

-- ---------------------------------------------------------------------------
-- 5. The open list and the read's status
-- ---------------------------------------------------------------------------
set role service_role;
select set_config('pr.closed', serviceminder_proposals_apply(:'run', '[]', '{"open_ids": []}')::text, false);
select set_config('pr.notmine', serviceminder_proposals_finish(gen_random_uuid(), '{"status": "ok", "mode": "full", "complete": true}')::text, false);
select set_config('pr.finished', serviceminder_proposals_finish(:'run', jsonb_build_object('status', 'ok', 'mode', 'full', 'complete', true, 'full', true,
         'changes_from', now() - interval '1 minute', 'key_saved_at', now() - interval '1 day',
         'counts', jsonb_build_object('listed', 11, 'added', 0, 'changed', 0, 'unchanged', 11, 'details', 3, 'details_left', 0, 'linked', 3, 'possible', 0,
                                      'roots_listed', 7, 'roots_named', 3, 'roots_read', true)))::text, false);
select set_config('pr.failed', serviceminder_proposals_finish(:'run', '{"status": "failed", "mode": "changes", "error_kind": "unavailable", "error": "ServiceMinder did not answer."}')::text, false);
reset role;
do $$
declare s serviceminder_proposal_sync;
begin
  assert current_setting('pr.closed')::jsonb->>'no_longer_open' = '2' and not (select bool_or(is_open) from serviceminder_proposals where id in (70030, 70004)),
    'a complete read of the open proposals that no longer lists one: not open any more';
  assert current_setting('pr.notmine') = 'false', 'an update that does not hold the lock records nothing';
  assert current_setting('pr.finished') = 'true' and current_setting('pr.failed') = 'true', 'the update holding the lock records its read';
  select * into s from serviceminder_proposal_sync where source = 'serviceminder';
  assert s.last_status = 'failed' and s.failures = 1 and s.last_error = 'ServiceMinder did not answer.' and s.last_success_at is not null
     and s.full_at is not null and s.changes_from is not null and s.key_saved_at is not null,
    'a failed read keeps where the next one starts, and counts the failure';
  assert not exists (select 1 from audit_log where action = 'serviceminder.proposals_read' and context::text ~* '(answer|example|https)'),
    'the read is audited with counts only, never the error''s words';
end $$;

-- ---------------------------------------------------------------------------
-- 6. Running the migration again changes nothing; still no quote, appointment, job or booking changed
--    (20261207000001 is in production and never runs again: the fixes on top of it,
--    20261210000001_serviceminder_proposals_fixes.sql, are what a release runs, so they run again here)
-- ---------------------------------------------------------------------------
create function pg_temp.pr_state() returns text language sql as $$
  select concat_ws(' | ',
    (select string_agg(concat_ws(':', table_name, column_name, data_type, is_nullable, column_default), ',' order by table_name, ordinal_position)
       from information_schema.columns where table_schema = 'public' and (table_name like 'serviceminder%' or table_name = 'crew_serviceminder_scope_view')),
    (select string_agg(relname || ':' || coalesce(array_to_string(relacl, ','), 'default') || ':' || relrowsecurity::text, ',' order by relname)
       from pg_class where relnamespace = 'public'::regnamespace and (relname like 'serviceminder%' or relname = 'crew_serviceminder_scope_view')),
    (select string_agg(concat_ws(':', tablename, policyname, cmd, qual), ',' order by tablename, policyname)
       from pg_policies where schemaname = 'public' and tablename like 'serviceminder%'),
    (select string_agg(p.proname || ':' || md5(pg_get_functiondef(p.oid)) || ':' || coalesce(array_to_string(p.proacl, ','), 'default'), ',' order by p.proname)
       from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'serviceminder%'),
    (select md5(string_agg(row_to_json(x)::text, ',' order by x.id)) from serviceminder_proposals x),
    (select md5(string_agg(row_to_json(x)::text, ',' order by x.proposal_id, x.line_no)) from serviceminder_proposal_lines x),
    (select md5(string_agg(row_to_json(x)::text, ',' order by x.job_id, x.proposal_id)) from serviceminder_job_listed x),
    (select md5(string_agg(row_to_json(x)::text, ',' order by x.booking_id)) from serviceminder_appointment_roots x),
    (select md5(string_agg(row_to_json(x)::text, ',' order by x.id)) from serviceminder_job_choices x),
    (select row_to_json(x)::text from serviceminder_proposal_sync x),
    (select count(*)::text from audit_log))
$$;
select set_config('pr.before', pg_temp.pr_state(), false);
\ir ../../supabase/migrations/20261210000001_serviceminder_proposals_fixes.sql
-- The crew views are the crew app migration's now (an estimator reads them): a release runs it after the fixes.
\ir ../../supabase/migrations/20261224000001_crew_app_roof_sheet.sql
do $$ begin
  assert pg_temp.pr_state() = current_setting('pr.before'), 'running the migration again changes nothing (columns, grants, RLS, policies, functions, rows, audit log)';
  assert pg_temp.rows_md5() = current_setting('pr.rows'), 'no quote, appointment, job or booking changed (md5 of every row)';
end $$;

-- The update finishes (frees the lock) as the server does.
set role service_role;
select appointment_sync_finish(:'run', '{"status": "ok", "via": "download", "complete": true, "counts": {}}') as done \gset
reset role;
delete from app_settings where key = 'schedule.source';
\echo '  ok'

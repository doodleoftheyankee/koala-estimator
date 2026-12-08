-- ServiceMinder proposals and booked jobs (20261207000001_serviceminder_proposals.sql), the cases a
-- sixth review found:
--   * an install ServiceMinder cancels and books again (a new appointment: a new job when it is more
--     than a week later, the same job within the week, also on a job made of two) keeps the office's
--     choice (sold or not this job) and Koala's own sale: each link goes to the booking that took the
--     cancelled one's place. Koala never sells the proposal the office passed over there;
--   * a link goes only onto a booking of a service quotes go on (never an air sealing day), and a job
--     whose only booking of such a service is cancelled takes no proposal by itself;
--   * Koala's own sale is kept only while a fresh read would still sell it (its own dates set aside):
--     a newer proposal accepted in time, or an older one that reaches the customer later, makes both
--     possible, whatever order the updates saw them in;
--   * on a job made of two installs, the office says which install a proposal is for (never a guess),
--     and an install's "choose" prompt stays beside the other install's sale;
--   * a job split from an install the office chose for takes nothing by itself;
--   * a booking moved to the landlord's other house leaves the office's choice at the proposal's house;
--   * a line that takes money off never reaches a crew, even once the office shows its part.
-- Made-up customers, streets and 555 numbers; the owner's sample numbers (4,510.00). No quote,
-- appointment, job or booking changes from the proposals (md5 of every row). Every id here is new:
-- bookings 97xx on a source of their own (serviceminder.pxtest), customers PX-1xx, proposals 970xx-971xx.

\set owner  '00000000-0000-0000-0000-000000000dd1'
\set office '00000000-0000-0000-0000-000000000dd2'
\set crewa  '00000000-0000-0000-0000-000000000dd3'
\set crewb  '00000000-0000-0000-0000-000000000dd4'

insert into auth.users (id) values (:'owner'), (:'office'), (:'crewa'), (:'crewb');
insert into profiles (id, role, full_name) values
  (:'owner', 'owner', 'Owner PX'), (:'office', 'office', 'Office PX'), (:'crewa', 'crew', 'Crew Lead PX-A'), (:'crewb', 'crew', 'Crew Lead PX-B');
insert into crews (id, name, size, blended_hourly_cost) values
  ('dde00000-0000-0000-0000-00000000000a', 'Crew PX-A', 2, 35), ('dde00000-0000-0000-0000-00000000000b', 'Crew PX-B', 2, 35);
insert into crew_members (crew_id, profile_id, is_lead) values
  ('dde00000-0000-0000-0000-00000000000a', :'crewa', true), ('dde00000-0000-0000-0000-00000000000b', :'crewb', true);
insert into app_settings (key, value) values ('schedule.source', '"serviceminder"') on conflict (key) do update set value = excluded.value;

-- ---------------------------------------------------------------------------
-- Bookings (an import, as the CSV or an update makes them) and proposals (as the app sends them)
-- ---------------------------------------------------------------------------
create temp table px_file (ext text primary key, r jsonb not null);
grant all on px_file to public;
create function pg_temp.px_book(p_ext text, p_contact text, p_day int, p_street text, p_service text default 'Residential Retrofit', p_crew text default 'a') returns void language sql as $$
  insert into px_file (ext, r) values (p_ext, jsonb_build_object(
    'external_id', p_ext, 'external_contact_id', p_contact, 'service', p_service, 'kind', 'install',
    'starts_at', to_char(((current_date + p_day)::timestamp + interval '9 hours') at time zone 'America/New_York' at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'duration_minutes', 480, 'duration_text', '1 day', 'timeframe', null,
    'customer_name', 'Rebook Customer ' || p_contact, 'email', null, 'phone', '555-010-09' || right(p_ext, 2),
    'street', p_street, 'street2', null, 'city', 'Testville', 'state', 'PA', 'zip', '19001',
    'parts', '["Fiberglass"]'::jsonb, 'crew_parts', '["Fiberglass"]'::jsonb,
    'agent_name', null, 'additional_agents', '[]'::jsonb, 'assigned_profile_id', null,
    'crew_id', 'dde00000-0000-0000-0000-00000000000' || p_crew,
    'notes', null, 'flash_message', null, 'constraints_text', null, 'custom_fields', '{}'::jsonb))
  on conflict (ext) do update set r = excluded.r
$$;
create function pg_temp.px_import() returns jsonb language plpgsql as $$
declare v jsonb;
begin
  set local role service_role;
  select appointments_apply_import(jsonb_build_object('source', 'serviceminder.pxtest', 'filename', 'rebooks.csv',
           'window_start', current_date - 30, 'window_end', current_date + 90, 'tz', 'America/New_York'),
           (select coalesce(jsonb_agg(r order by ext), '[]') from px_file)) into v;
  return v;
end $$;
create function pg_temp.job_of(p_ext text) returns uuid language sql security definer as $$
  select b.job_id from job_bookings b join appointments a on a.id = b.appointment_id
   where a.external_id = p_ext and a.source = 'serviceminder.pxtest'
$$;
create function pg_temp.booking(p_ext text) returns uuid language sql security definer as $$
  select a.id from appointments a where a.external_id = p_ext and a.source = 'serviceminder.pxtest'
$$;
create function pg_temp.rows_md5() returns text language sql as $$
  select concat_ws('|',
    (select md5(coalesce(string_agg(row_to_json(q)::text, ',' order by q.id), '')) from quotes q),
    (select md5(coalesce(string_agg(row_to_json(a)::text, ',' order by a.id), '')) from appointments a),
    (select md5(coalesce(string_agg(row_to_json(j)::text, ',' order by j.id), '')) from jobs j),
    (select md5(coalesce(string_agg(row_to_json(b)::text, ',' order by b.appointment_id), '')) from job_bookings b))
$$;
create function pg_temp.ln(p_no int, p_part text, p_total numeric, p_desc text default null) returns jsonb language sql as $$
  select jsonb_build_object('line_no', p_no, 'line_id', 970000 + p_no, 'part_name', p_part, 'description', p_desc, 'notes', null,
    'quantity', 1, 'unit_price', p_total, 'discount', 0, 'line_total', p_total, 'line_tax', 0, 'taxable', false, 'internal', false,
    'option_id', null, 'option_name', null, 'option_selected', null, 'counted', true, 'raw', jsonb_build_object('Id', 970000 + p_no))
$$;
-- The owner's sample: 0.00 + 2700 + 1600 + 1850 + 60 + 600 + 1200 - 900 - 1100 - 200 - 600 - 700 = 4510.00.
create function pg_temp.sample() returns jsonb language sql as $$
  select jsonb_build_array(
    pg_temp.ln(0, 'Residential Retrofit', 0.00),
    pg_temp.ln(1, 'Fiberglass', 2700.00, 'Install fiberglass blown-in to R-49 1050SQFT'),
    pg_temp.ln(2, 'Insulation Removal and Disposal', 1600.00, 'Remove and dispose of the old attic insulation 1050SQFT'),
    pg_temp.ln(3, 'Home Air Sealing', 1850.00),
    pg_temp.ln(4, 'Sales', 60.00, 'Baffle attic space at the eaves'),
    pg_temp.ln(5, 'Closed Cell 2" LP', 600.00, 'Closed cell foam on the basement rim joists 130LNFT'),
    pg_temp.ln(6, 'Closed Cell 2" LP', 1200.00, 'Closed cell foam on the crawl space walls 210SQFT'),
    pg_temp.ln(7, 'Air Seal Rebate', -900.00, '20% Reduction'),
    pg_temp.ln(8, 'R-30 Rebate', -1100.00),
    pg_temp.ln(9, 'Rim Joist Rebate', -200.00),
    pg_temp.ln(10, 'Foundation Wall Rebate', -600.00),
    pg_temp.ln(11, 'Sales', -700.00, 'Bonus Rebate (Valid Until 12/31)'))
$$;
-- A proposal: accepted on p_accepted (null: open), written on p_date (default: 5 days before it, or today).
create function pg_temp.pr(p_id bigint, p_contact text, p_accepted date, p_street text, p_lines jsonb, p_extra jsonb default '{}', p_date date default null)
returns jsonb language sql as $$
  select jsonb_build_object('id', p_id, 'contact_id', p_contact, 'customer_name', 'Rebook Customer ' || p_contact,
    'street', p_street, 'street2', null, 'city', 'Testville', 'state', 'PA', 'zip', '19001',
    'proposal_date', coalesce(p_date, coalesce(p_accepted, current_date) - 5), 'status', case when p_accepted is null then 'Open' else 'Accepted' end,
    'accepted_on', p_accepted, 'is_open', p_accepted is null, 'title', 'Proposal ' || p_id, 'service_name', 'Residential Retrofit',
    'description', null, 'service_price', 0, 'tax', 0,
    'total', (select coalesce(sum((x->>'line_total')::numeric), 0) from jsonb_array_elements(p_lines) x),
    'change_order_for', null, 'bundle_with', null, 'client_url', 'https://example.com/proposal/' || p_id,
    'head_hash', md5('px ' || p_id || ' ' || p_contact || ' ' || coalesce(p_accepted::text, 'open') || ' ' || coalesce(p_date::text, '') || ' ' || p_street || ' ' || p_extra::text),
    'lines', p_lines) || p_extra
$$;
create function pg_temp.one(p_part text, p_total numeric, p_desc text) returns jsonb language sql as $$
  select jsonb_build_array(pg_temp.ln(0, p_part, p_total, p_desc))
$$;
-- Saved as the update that holds the lock saves them (and links them).
create function pg_temp.apply(p jsonb) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  set local role service_role;
  select serviceminder_proposals_apply(current_setting('px.run')::uuid, p, '{}') into v;
  return v;
end $$;
-- A job's links ("97001:sold:koala,...") and its sold price.
create function pg_temp.links(p_ext text) returns text language sql as $$
  select coalesce(string_agg(proposal_id || ':' || state || ':' || set_by, ',' order by proposal_id), '(none)')
    from serviceminder_job_proposals where job_id = pg_temp.job_of(p_ext)
$$;
create function pg_temp.sold_total(p_ext text) returns numeric language sql as $$
  select sum(p.total) from serviceminder_job_sold_base b join serviceminder_proposals p on p.id = b.proposal_id
   where b.job_id = pg_temp.job_of(p_ext) and b.in_total
$$;
-- What a crew reads of a job, signed in as its lead (Crew PX-A by default).
create function pg_temp.crew_scope(p_ext text, p_lead uuid default '00000000-0000-0000-0000-000000000dd3') returns text language plpgsql as $$
declare v text;
begin
  perform set_config('request.jwt.claim.sub', p_lead::text, true);
  set local role authenticated;
  select coalesce(string_agg(part || ' ' || coalesce(description, ''), ' | ' order by sort, proposal_id, line_no), '(none)') into v
    from crew_serviceminder_scope_view where job_id = pg_temp.job_of(p_ext);
  reset role;
  return v;
end $$;
-- The office's choice, signed in as the office (p_install: the booking of the install it is for, on a
-- job made of two).
create function pg_temp.choose(p_ext text, p_proposal bigint, p_state text default 'sold', p_install text default null) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000dd2', true);
  set local role authenticated;
  if p_install is null then
    select serviceminder_job_choice(pg_temp.job_of(p_ext), p_proposal, p_state) into v;
  else
    select serviceminder_job_choice(pg_temp.job_of(p_ext), p_proposal, p_state, false, pg_temp.booking(p_install)) into v;
  end if;
  reset role;
  return v;
end $$;
-- The office splits a booking off its job (Split).
create function pg_temp.split(p_ext text) returns uuid language plpgsql as $$
declare v uuid;
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000dd2', true);
  set local role authenticated;
  select split_job_booking(pg_temp.job_of(p_ext), pg_temp.booking(p_ext)) into v;
  reset role;
  return v;
end $$;
create function pg_temp.counted_once() returns boolean language sql as $$
  select not exists (select proposal_id from serviceminder_job_sold_base where in_total group by proposal_id having count(*) > 1)
$$;

-- The bookings: each install a booked job of its own (two days of one install: one job).
select pg_temp.px_book('9701', 'PX-101', 10, '10 Sample Court');                          -- A: cancelled, booked again 3 weeks later
select pg_temp.px_book('9703', 'PX-102', 10, '12 Sample Court');                          -- B: a repeat customer, the same
select pg_temp.px_book('9705', 'PX-103', 10, '14 Sample Court');                          -- B: not this job, the same
select pg_temp.px_book('9707', 'PX-104', 10, '16 Sample Court');                          -- C: two installs made one, B booked again
select pg_temp.px_book('9708', 'PX-104', 40, '16 Sample Court');
select pg_temp.px_book('9710', 'PX-105', 10, '18 Sample Court');                          -- C: the same, the office chose for B
select pg_temp.px_book('9711', 'PX-105', 40, '18 Sample Court');
select pg_temp.px_book('9713', 'PX-106', 10, '20 Sample Court', 'Home Air Sealing');      -- D: air sealing and retrofit, one job
select pg_temp.px_book('9714', 'PX-106', 11, '20 Sample Court');
select pg_temp.px_book('9716', 'PX-107', 10, '22 Sample Court');                          -- E: the crawl space ...
select pg_temp.px_book('9717', 'PX-107', 40, '22 Sample Court');                          -- E: ... and the attic
select pg_temp.px_book('9718', 'PX-108', 10, '24 Sample Court');                          -- F: two installs made one, each with a sale
select pg_temp.px_book('9719', 'PX-108', 40, '24 Sample Court');
select pg_temp.px_book('9720', 'PX-109', 10, '26 Sample Court');                          -- G: install B still to choose, then made one
select pg_temp.px_book('9721', 'PX-109', 40, '26 Sample Court');
select pg_temp.px_book('9722', 'PX-110', 10, '28 Sample Court');                          -- H: a two-day install, the office chooses, Split
select pg_temp.px_book('9723', 'PX-110', 11, '28 Sample Court');
select pg_temp.px_book('9724', 'PX-111', 0, '30 Sample Court');                           -- H: two crews, Crew A completes its day
select pg_temp.px_book('9725', 'PX-111', 2, '30 Sample Court', 'Residential Retrofit', 'b');
select pg_temp.px_book('9726', 'PX-112', 10, '50 Sample Court');                          -- I: a landlord's two-day install
select pg_temp.px_book('9727', 'PX-112', 11, '50 Sample Court');
select pg_temp.px_book('9728', 'PX-113', 10, '32 Sample Court');                          -- J: Sales shown to crews
select pg_temp.px_book('9729', 'PX-114', 10, '34 Sample Court');                          -- K: an older proposal arrives later
select pg_temp.px_import() is not null as imported \gset
do $$ begin
  assert pg_temp.job_of('9713') = pg_temp.job_of('9714') and pg_temp.job_of('9722') = pg_temp.job_of('9723')
     and pg_temp.job_of('9724') = pg_temp.job_of('9725') and pg_temp.job_of('9726') = pg_temp.job_of('9727'), 'each two-day install is one job';
  assert pg_temp.job_of('9707') <> pg_temp.job_of('9708') and pg_temp.job_of('9718') <> pg_temp.job_of('9719'), 'the other installs are jobs of their own';
end $$;

-- An update holds the lock (as the server's claim takes it).
update appointment_sync_state
   set connected = true, auto_sync = true, running_since = null, run_id = null, last_status = null, last_finished_at = null,
       last_success_at = null, last_error_kind = null, failures = 0
 where source = 'serviceminder';
set role service_role;
select appointment_sync_claim('now', 0, 0, 300) as run \gset
reset role;
select set_config('px.run', :'run', false);

select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(97011, 'PX-101', current_date - 10, '10 Sample Court', pg_temp.sample(), '{"title": "Attic"}'),
  pg_temp.pr(97012, 'PX-101', current_date - 8, '10 Sample Court', pg_temp.one('Spray Foam Walls', 2200.00, 'Garage walls 300SQFT'), '{"title": "Garage walls"}'),
  pg_temp.pr(97021, 'PX-102', current_date - 50, '12 Sample Court', pg_temp.one('Closed Cell 2" LP', 600.00, 'Basement rim joists 130LNFT'), '{"title": "Last fall: basement rim joists"}'),
  pg_temp.pr(97022, 'PX-102', current_date - 5, '12 Sample Court', pg_temp.sample(), '{"title": "Attic, basement and crawl space"}'),
  pg_temp.pr(97031, 'PX-103', current_date - 5, '14 Sample Court', pg_temp.sample(), '{"title": "Attic for the rental unit"}'),
  pg_temp.pr(97041, 'PX-104', current_date, '16 Sample Court', pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT'), '{"title": "Crawl space"}'),
  pg_temp.pr(97042, 'PX-104', current_date + 20, '16 Sample Court', pg_temp.one('Fiberglass', 2700.00, 'Attic 1050SQFT'), '{"title": "Attic"}'),
  pg_temp.pr(97051, 'PX-105', current_date, '18 Sample Court', pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT'), '{"title": "Crawl space"}'),
  pg_temp.pr(97052, 'PX-105', current_date + 20, '18 Sample Court', pg_temp.one('Fiberglass', 2700.00, 'Attic 1050SQFT'), '{"title": "Attic"}'),
  pg_temp.pr(97053, 'PX-105', current_date + 21, '18 Sample Court', pg_temp.one('Cellulose', 3100.00, 'Attic cellulose 1050SQFT'), '{"title": "Attic: cellulose"}'),
  pg_temp.pr(97061, 'PX-106', current_date - 10, '20 Sample Court', pg_temp.sample(), '{"title": "Attic, basement and crawl space"}'),
  pg_temp.pr(97071, 'PX-107', current_date - 5, '22 Sample Court', pg_temp.one('Fiberglass', 2700.00, 'Attic 1050SQFT'), '{"title": "Attic"}'),
  pg_temp.pr(97072, 'PX-107', null, '22 Sample Court', pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT'), '{"title": "Crawl space"}', current_date - 3),
  pg_temp.pr(97081, 'PX-108', current_date, '24 Sample Court', pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT'), '{"title": "Crawl space"}'),
  pg_temp.pr(97082, 'PX-108', current_date + 20, '24 Sample Court', pg_temp.one('Fiberglass', 2700.00, 'Attic 1050SQFT'), '{"title": "Attic"}'),
  pg_temp.pr(97091, 'PX-109', current_date, '26 Sample Court', pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT'), '{"title": "Crawl space"}'),
  pg_temp.pr(97092, 'PX-109', current_date + 20, '26 Sample Court', pg_temp.one('Fiberglass', 2700.00, 'Attic 1050SQFT'), '{"title": "Attic"}'),
  pg_temp.pr(97093, 'PX-109', current_date + 22, '26 Sample Court', pg_temp.one('Cellulose', 3100.00, 'Attic cellulose 1050SQFT'), '{"title": "Attic: cellulose"}'),
  pg_temp.pr(97101, 'PX-110', current_date - 50, '28 Sample Court', pg_temp.one('Closed Cell 2" LP', 600.00, 'Basement rim joists 130LNFT'), '{"title": "Last fall: basement rim joists"}'),
  pg_temp.pr(97102, 'PX-110', current_date - 5, '28 Sample Court', pg_temp.sample(), '{"title": "Attic, basement and crawl space"}'),
  pg_temp.pr(97111, 'PX-111', current_date - 50, '30 Sample Court', pg_temp.one('Closed Cell 2" LP', 600.00, 'Basement rim joists 130LNFT'), '{"title": "Last fall: basement rim joists"}'),
  pg_temp.pr(97112, 'PX-111', current_date - 5, '30 Sample Court', pg_temp.sample(), '{"title": "Attic, basement and crawl space"}'),
  pg_temp.pr(97121, 'PX-112', current_date - 6, '50 Sample Court', pg_temp.sample(), '{"title": "50 Sample Court: attic"}'),
  pg_temp.pr(97122, 'PX-112', current_date - 4, '50 Sample Court', pg_temp.one('Home Air Sealing', 1850.00, 'Seal the attic bypasses'), '{"title": "50 Sample Court: air sealing"}'),
  pg_temp.pr(97131, 'PX-113', current_date - 5, '32 Sample Court', pg_temp.sample(), '{"title": "Attic, basement and crawl space"}'),
  pg_temp.pr(97141, 'PX-114', current_date - 5, '34 Sample Court', pg_temp.one('Home Air Sealing', 1850.00, 'Seal the attic bypasses'), '{"title": "Add-on: air sealing"}'),
  pg_temp.pr(97142, 'PX-199', current_date - 30, '34 Sample Court', pg_temp.sample(), '{"title": "Attic, basement and crawl space"}'))) as first \gset
do $$ begin
  assert pg_temp.links('9701') = '97011:possible:koala,97012:possible:koala', 'A: two accepted, both possible: ' || pg_temp.links('9701');
  assert pg_temp.links('9703') = '97021:possible:koala,97022:possible:koala', 'B: last fall''s and this install''s, both possible: ' || pg_temp.links('9703');
  assert pg_temp.links('9705') = '97031:sold:koala', 'B: sold: ' || pg_temp.links('9705');
  assert pg_temp.links('9707') = '97041:sold:koala' and pg_temp.links('9708') = '97042:sold:koala', 'C: one sale on each install';
  assert pg_temp.links('9711') = '97052:possible:koala,97053:possible:koala', 'C: two accepted for install B: ' || pg_temp.links('9711');
  assert pg_temp.links('9714') = '97061:sold:koala' and pg_temp.sold_total('9714') = 4510.00, 'D: sold on the one job, 4,510.00: ' || pg_temp.links('9714');
  assert pg_temp.links('9716') = '97071:sold:koala' and pg_temp.links('9717') = '(none)', 'E: the accepted one on the first install, the next one waits: ' || pg_temp.links('9716');
  assert pg_temp.links('9718') = '97081:sold:koala' and pg_temp.links('9719') = '97082:sold:koala', 'F: one sale on each install';
  assert pg_temp.links('9721') = '97092:possible:koala,97093:possible:koala', 'G: install B is to choose: ' || pg_temp.links('9721');
  assert pg_temp.links('9722') = '97101:possible:koala,97102:possible:koala', 'H: both possible: ' || pg_temp.links('9722');
  assert pg_temp.links('9724') = '97111:possible:koala,97112:possible:koala', 'H: both possible: ' || pg_temp.links('9724');
  assert pg_temp.links('9726') = '97121:possible:koala,97122:possible:koala', 'I: both possible: ' || pg_temp.links('9726');
  assert pg_temp.links('9728') = '97131:sold:koala', 'J: sold: ' || pg_temp.links('9728');
  assert pg_temp.links('9729') = '97141:sold:koala' and pg_temp.sold_total('9729') = 1850.00, 'K: the add-on, the only proposal Koala sees: ' || pg_temp.links('9729');
end $$;

-- ---------------------------------------------------------------------------
-- A. The office chose one of two; ServiceMinder cancels the install and books it again three weeks
--    later (a new appointment, a new job): the choice is on the new job, and Koala does not sell the
--    proposal the office passed over there
-- ---------------------------------------------------------------------------
select pg_temp.choose('9701', 97012) as a1 \gset
do $$ begin
  assert pg_temp.links('9701') = '97012:sold:office' and pg_temp.sold_total('9701') = 2200.00, 'the office chose the garage walls: ' || pg_temp.links('9701');
end $$;
-- ---------------------------------------------------------------------------
-- B. The same for a repeat customer (last fall's proposal and this install's), and for the office's
--    "not this job"
-- ---------------------------------------------------------------------------
select pg_temp.choose('9703', 97022) as b1 \gset
select pg_temp.choose('9705', 97031, 'not_this_job') as b2 \gset
do $$ begin
  assert pg_temp.links('9703') = '97022:sold:office' and pg_temp.sold_total('9703') = 4510.00, 'the office chose this install''s: ' || pg_temp.links('9703');
  assert pg_temp.links('9705') = '97031:not_this_job:office' and pg_temp.sold_total('9705') is null, 'not this job: ' || pg_temp.links('9705');
end $$;
select set_config('px.ja', pg_temp.job_of('9701')::text, false), set_config('px.jb', pg_temp.job_of('9703')::text, false),
       set_config('px.jb2', pg_temp.job_of('9705')::text, false);
delete from px_file where ext in ('9701', '9703', '9705');
select pg_temp.px_book('9702', 'PX-101', 31, '10 Sample Court');
select pg_temp.px_book('9704', 'PX-102', 31, '12 Sample Court');
select pg_temp.px_book('9706', 'PX-103', 31, '14 Sample Court');
select pg_temp.px_import() is not null as rebooked_ab \gset
select set_config('px.rows', pg_temp.rows_md5(), false);
select pg_temp.apply('[]') as ab1 \gset
do $$ begin
  assert (select status from jobs where id = current_setting('px.ja')::uuid) = 'cancelled' and pg_temp.job_of('9702') <> current_setting('px.ja')::uuid,
    'A: the old job is cancelled, the install booked again is a new job';
  assert pg_temp.links('9701') = '(none)', 'A: the cancelled job shows nothing: ' || pg_temp.links('9701');
  assert pg_temp.links('9702') = '97012:sold:office' and pg_temp.sold_total('9702') = 2200.00,
    'A: the office''s choice is on the install booked again, never the attic it passed over: ' || pg_temp.links('9702') || ' ' || coalesce(pg_temp.sold_total('9702')::text, 'no total');
  assert pg_temp.crew_scope('9702') = 'Spray Foam Walls Garage walls 300SQFT', 'A: its crew sees the garage walls: ' || pg_temp.crew_scope('9702');
  assert not exists (select 1 from serviceminder_job_proposals where proposal_id = 97011 and state <> 'not_this_job'), 'A: the attic is on no job';
  assert pg_temp.links('9704') = '97022:sold:office' and pg_temp.sold_total('9704') = 4510.00,
    'B: the office''s choice is on the new job, never last fall''s rim joists: ' || pg_temp.links('9704') || ' ' || coalesce(pg_temp.sold_total('9704')::text, 'no total');
  assert pg_temp.crew_scope('9704') !~ '^Closed Cell 2" LP Basement rim joists 130LNFT$' and pg_temp.crew_scope('9704') ~ 'Fiberglass',
    'B: its crew sees the attic job: ' || pg_temp.crew_scope('9704');
  assert pg_temp.links('9706') = '97031:not_this_job:office' and pg_temp.sold_total('9706') is null,
    'B: the office''s "not this job" holds for the install booked again: ' || pg_temp.links('9706');
  assert pg_temp.counted_once(), 'no proposal counted twice';
  assert pg_temp.rows_md5() = current_setting('px.rows'), 'no quote, appointment, job or booking changed by the proposals';
end $$;
select pg_temp.apply('[]') as ab2 \gset
do $$ begin
  assert pg_temp.links('9702') = '97012:sold:office' and pg_temp.links('9704') = '97022:sold:office' and pg_temp.links('9706') = '97031:not_this_job:office',
    'every later update keeps them: ' || pg_temp.links('9702') || ' / ' || pg_temp.links('9704') || ' / ' || pg_temp.links('9706');
end $$;

-- ---------------------------------------------------------------------------
-- C. Two installs made one; ServiceMinder cancels install B and books it again two days later (the
--    same week: the same job). Install B's sale stays on the job, Koala's or the office's.
-- ---------------------------------------------------------------------------
select pg_temp.choose('9711', 97053) as c1 \gset
select pg_temp.px_book('9708', 'PX-104', 12, '16 Sample Court');
select pg_temp.px_book('9711', 'PX-105', 12, '18 Sample Court');
select pg_temp.px_import() is not null as merged_c \gset
select pg_temp.apply('[]') as c2 \gset
do $$ begin
  assert pg_temp.job_of('9707') = pg_temp.job_of('9708') and pg_temp.job_of('9710') = pg_temp.job_of('9711'), 'one job each';
  assert pg_temp.links('9707') = '97041:sold:koala,97042:sold:koala' and pg_temp.sold_total('9707') = 3900.00, 'both sales: ' || pg_temp.links('9707');
  assert pg_temp.links('9710') = '97051:sold:koala,97053:sold:office' and pg_temp.sold_total('9710') = 4300.00, 'both sales: ' || pg_temp.links('9710');
end $$;
delete from px_file where ext in ('9708', '9711');
select pg_temp.px_book('9709', 'PX-104', 14, '16 Sample Court');
select pg_temp.px_book('9712', 'PX-105', 14, '18 Sample Court');
select pg_temp.px_import() is not null as rebooked_c \gset
select set_config('px.rows', pg_temp.rows_md5(), false);
select pg_temp.apply('[]') as c3 \gset
do $$ begin
  assert pg_temp.job_of('9709') = pg_temp.job_of('9707') and pg_temp.job_of('9712') = pg_temp.job_of('9710'), 'install B booked again is on the same job';
  assert pg_temp.links('9707') = '97041:sold:koala,97042:sold:koala' and pg_temp.sold_total('9707') = 3900.00,
    'Koala''s sale of install B stays: ' || pg_temp.links('9707') || ' ' || coalesce(pg_temp.sold_total('9707')::text, 'no total');
  assert pg_temp.crew_scope('9707') = 'Closed Cell 2" LP Crawl space walls 210SQFT | Fiberglass Attic 1050SQFT', 'the crew sees both: ' || pg_temp.crew_scope('9707');
  assert (select booking_id from serviceminder_proposal_links where proposal_id = 97042) = pg_temp.booking('9709'), 'kept on the booking that took the cancelled one''s place';
  assert pg_temp.links('9710') = '97051:sold:koala,97053:sold:office' and pg_temp.sold_total('9710') = 4300.00,
    'the office''s choice for install B stays: ' || pg_temp.links('9710') || ' ' || coalesce(pg_temp.sold_total('9710')::text, 'no total');
  assert pg_temp.counted_once(), 'no proposal counted twice';
  assert pg_temp.rows_md5() = current_setting('px.rows'), 'no quote, appointment, job or booking changed by the proposals';
end $$;
select pg_temp.apply('[]') as c4 \gset
do $$ begin
  assert pg_temp.links('9707') = '97041:sold:koala,97042:sold:koala' and pg_temp.links('9710') = '97051:sold:koala,97053:sold:office', 'and the next update';
end $$;

-- ---------------------------------------------------------------------------
-- D. Air sealing and a retrofit booked as one job; ServiceMinder cancels the retrofit and books it
--    again three weeks later: the sale goes with the retrofit, never onto the air sealing day
-- ---------------------------------------------------------------------------
delete from px_file where ext = '9714';
select pg_temp.px_book('9715', 'PX-106', 32, '20 Sample Court');
select pg_temp.px_import() is not null as rebooked_d \gset
select pg_temp.apply('[]') as d1 \gset
do $$ begin
  assert pg_temp.job_of('9715') <> pg_temp.job_of('9713'), 'the retrofit booked again is a job of its own';
  assert pg_temp.links('9713') = '(none)' and pg_temp.sold_total('9713') is null and pg_temp.crew_scope('9713') = '(none)',
    'the air sealing day takes no sale, and its crew no attic scope: ' || pg_temp.links('9713') || ' / ' || pg_temp.crew_scope('9713');
  assert pg_temp.links('9715') = '97061:sold:koala' and pg_temp.sold_total('9715') = 4510.00,
    'the retrofit''s job has its sale: ' || pg_temp.links('9715') || ' ' || coalesce(pg_temp.sold_total('9715')::text, 'no total');
  assert pg_temp.crew_scope('9715') ~ '^Residential Retrofit', 'and its crew the scope: ' || pg_temp.crew_scope('9715');
end $$;

-- ---------------------------------------------------------------------------
-- E. The attic proposal accepted first (sold on the first install, the crawl space one still open);
--    the crawl space one is accepted before the first install too: as a fresh read would, both are
--    possible on both installs (never each other's sale)
-- ---------------------------------------------------------------------------
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(97072, 'PX-107', current_date + 2, '22 Sample Court', pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT'), '{"title": "Crawl space"}', current_date - 3))) as e1 \gset
do $$ begin
  assert pg_temp.links('9716') = '97071:possible:koala,97072:possible:koala' and pg_temp.sold_total('9716') is null,
    'the crawl space install: both possible: ' || pg_temp.links('9716');
  assert pg_temp.links('9717') = '97071:possible:koala,97072:possible:koala' and pg_temp.sold_total('9717') is null,
    'the attic install: both possible: ' || pg_temp.links('9717');
  assert pg_temp.crew_scope('9716') = '(none)' and pg_temp.crew_scope('9717') = '(none)', 'no crew is sent to the other''s work';
end $$;

-- ---------------------------------------------------------------------------
-- F. Two installs made one, each with Koala's sale; the right proposal for install B comes later. The
--    office says which install it is for (never a guess), then Split: each job its own sale.
-- ---------------------------------------------------------------------------
select pg_temp.px_book('9719', 'PX-108', 12, '24 Sample Court');
select pg_temp.px_import() is not null as merged_f \gset
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(97083, 'PX-108', current_date + 30, '24 Sample Court', pg_temp.one('Cellulose', 3100.00, 'Attic cellulose 1050SQFT'), '{"title": "Attic: cellulose"}', current_date + 11))) as f1 \gset
do $$ begin
  assert pg_temp.job_of('9718') = pg_temp.job_of('9719') and pg_temp.links('9718') = '97081:sold:koala,97082:sold:koala', 'one job, both sales: ' || pg_temp.links('9718');
  begin
    perform pg_temp.choose('9718', 97083);
    assert false, 'a proposal was put on a job made of two without saying which install';
  exception when invalid_parameter_value then
    assert sqlerrm ~ 'which install', 'the office is asked which install: ' || sqlerrm;
  end;
  begin
    perform pg_temp.choose('9718', 97083, 'sold', '9707');
    assert false, 'a booking of another job was taken as this job''s install';
  exception when invalid_parameter_value then null;
  end;
  assert pg_temp.links('9718') = '97081:sold:koala,97082:sold:koala', 'nothing changed by the refused choices';
end $$;
select pg_temp.choose('9718', 97083, 'sold', '9719') as f2 \gset
do $$ begin
  -- (Accepted after install B's day: not one Koala could have picked there, so it goes beside Koala's
  -- pick, as an add-on would; the office then says the pick is not this job's.)
  assert pg_temp.links('9718') = '97081:sold:koala,97082:sold:koala,97083:sold:office' and pg_temp.sold_total('9718') = 7000.00,
    'the office''s choice for install B goes beside Koala''s pick there: ' || pg_temp.links('9718');
  assert (select booking_id from serviceminder_proposal_links where proposal_id = 97083) = pg_temp.booking('9719'), 'kept on install B''s booking';
end $$;
select pg_temp.choose('9718', 97082, 'not_this_job') as f3 \gset
select pg_temp.split('9719') is not null as split_f \gset
select pg_temp.apply('[]') as f4 \gset
do $$ begin
  assert pg_temp.job_of('9718') <> pg_temp.job_of('9719'), 'two jobs again';
  assert pg_temp.links('9718') = '97081:sold:koala,97082:not_this_job:office' and pg_temp.sold_total('9718') = 1200.00,
    'install A: its own sale only: ' || pg_temp.links('9718') || ' ' || coalesce(pg_temp.sold_total('9718')::text, 'no total');
  assert pg_temp.links('9719') = '97082:not_this_job:office,97083:sold:office' and pg_temp.sold_total('9719') = 3100.00,
    'install B: the office''s choice: ' || pg_temp.links('9719') || ' ' || coalesce(pg_temp.sold_total('9719')::text, 'no total');
  assert pg_temp.crew_scope('9718') = 'Closed Cell 2" LP Crawl space walls 210SQFT' and pg_temp.crew_scope('9719') = 'Cellulose Attic cellulose 1050SQFT',
    'each crew its own scope: ' || pg_temp.crew_scope('9718') || ' / ' || pg_temp.crew_scope('9719');
  assert pg_temp.counted_once(), 'no proposal counted twice';
end $$;

-- ---------------------------------------------------------------------------
-- G. Install B still has two possible proposals when ServiceMinder makes the two installs one: the
--    prompt stays beside install A's sale, and the office's choice goes with install B
-- ---------------------------------------------------------------------------
select pg_temp.px_book('9721', 'PX-109', 12, '26 Sample Court');
select pg_temp.px_import() is not null as merged_g \gset
select pg_temp.apply('[]') as g1 \gset
do $$ begin
  assert pg_temp.job_of('9720') = pg_temp.job_of('9721'), 'one job';
  assert pg_temp.links('9720') = '97091:sold:koala,97092:possible:koala,97093:possible:koala' and pg_temp.sold_total('9720') = 1200.00,
    'install B is still to choose, beside install A''s sale: ' || pg_temp.links('9720');
end $$;
select pg_temp.apply('[]') as g2 \gset
do $$ begin
  assert pg_temp.links('9720') = '97091:sold:koala,97092:possible:koala,97093:possible:koala', 'and every update: ' || pg_temp.links('9720');
end $$;
select pg_temp.choose('9720', 97093) as g3 \gset
select pg_temp.apply('[]') as g4 \gset
do $$ begin
  assert pg_temp.links('9720') = '97091:sold:koala,97093:sold:office' and pg_temp.sold_total('9720') = 4300.00, 'chosen: ' || pg_temp.links('9720');
  assert (select booking_id from serviceminder_proposal_links where proposal_id = 97093) = pg_temp.booking('9721'), 'kept on install B''s booking';
end $$;
select pg_temp.split('9721') is not null as split_g \gset
select pg_temp.apply('[]') as g5 \gset
do $$ begin
  assert pg_temp.links('9720') = '97091:sold:koala' and pg_temp.links('9721') = '97093:sold:office', 'each job its own: ' || pg_temp.links('9720') || ' / ' || pg_temp.links('9721');
end $$;

-- ---------------------------------------------------------------------------
-- H. The office chose on a two-day install; the job is then made two (the office's Split, or the
--    second crew's day split off when the first crew taps Complete). The other day's job takes
--    nothing by itself: never last fall's proposal the office passed over.
-- ---------------------------------------------------------------------------
select pg_temp.choose('9722', 97102) as h1 \gset
select pg_temp.choose('9724', 97112) as h2 \gset
select pg_temp.split('9723') is not null as split_h \gset
select set_config('request.jwt.claim.sub', :'crewa', false);
set role authenticated;
select crew_set_job_status(pg_temp.job_of('9724'), 'in_progress') is not null as started_h \gset
select crew_set_job_status(pg_temp.job_of('9724'), 'completed') is not null as completed_h \gset
reset role;
select set_config('request.jwt.claim.sub', '', false);
select set_config('px.rows', pg_temp.rows_md5(), false);
select pg_temp.apply('[]') as h3 \gset
do $$ begin
  assert pg_temp.job_of('9722') <> pg_temp.job_of('9723') and pg_temp.job_of('9724') <> pg_temp.job_of('9725'), 'two jobs each';
  assert pg_temp.links('9722') = '97102:sold:office' and pg_temp.sold_total('9722') = 4510.00, 'the first day keeps the office''s choice: ' || pg_temp.links('9722');
  assert pg_temp.links('9723') = '(none)' and pg_temp.sold_total('9723') is null and pg_temp.crew_scope('9723') = '(none)',
    'the day split off takes nothing by itself: ' || pg_temp.links('9723') || ' / ' || pg_temp.crew_scope('9723');
  assert pg_temp.links('9724') = '97112:sold:office', 'the completed day keeps the office''s choice: ' || pg_temp.links('9724');
  assert pg_temp.links('9725') = '(none)' and pg_temp.sold_total('9725') is null
     and pg_temp.crew_scope('9725', '00000000-0000-0000-0000-000000000dd4') = '(none)',
    'Crew B''s day takes nothing by itself: ' || pg_temp.links('9725') || ' / ' || pg_temp.crew_scope('9725', '00000000-0000-0000-0000-000000000dd4');
  assert pg_temp.rows_md5() = current_setting('px.rows'), 'no quote, appointment, job or booking changed by the proposals';
end $$;

-- ---------------------------------------------------------------------------
-- I. A landlord's two-day install: the office chose; ServiceMinder then corrects the first day's
--    address to the landlord's other house (a job of its own). The choice stays at its house.
-- ---------------------------------------------------------------------------
select pg_temp.choose('9726', 97121) as i1 \gset
select pg_temp.px_book('9726', 'PX-112', 10, '52 Sample Court');
select pg_temp.px_import() is not null as moved_i \gset
select pg_temp.apply('[]') as i2 \gset
do $$ begin
  assert pg_temp.job_of('9726') <> pg_temp.job_of('9727'), 'the day at the other house is a job of its own';
  assert pg_temp.links('9726') = '(none)' and pg_temp.sold_total('9726') is null and pg_temp.crew_scope('9726') = '(none)',
    'the other house''s job shows no sale and sends its crew to no attic: ' || pg_temp.links('9726') || ' / ' || pg_temp.crew_scope('9726');
  assert pg_temp.links('9727') = '97121:sold:office' and pg_temp.sold_total('9727') = 4510.00,
    'the office''s choice stays at its house, never the air sealing it passed over: ' || pg_temp.links('9727') || ' ' || coalesce(pg_temp.sold_total('9727')::text, 'no total');
end $$;

-- ---------------------------------------------------------------------------
-- J. The office shows the "Sales" part to crews (its baffles line): a Sales line that takes money off
--    still never reaches a crew
-- ---------------------------------------------------------------------------
create temp table px_hidden as select * from appointment_hidden_parts where name = 'Sales';
insert into appointment_hidden_parts (name, hidden) values ('Sales', false) on conflict (name) do update set hidden = excluded.hidden;
do $$ begin
  assert pg_temp.crew_scope('9728') ~ 'Sales Baffle attic space at the eaves', 'the shown Sales line reaches the crew: ' || pg_temp.crew_scope('9728');
  assert pg_temp.crew_scope('9728') !~ 'Bonus Rebate' and pg_temp.crew_scope('9728') !~ 'Reduction', 'no line that takes money off: ' || pg_temp.crew_scope('9728');
end $$;
update appointment_hidden_parts set hidden = true where name = 'Sales';
do $$ begin
  assert pg_temp.crew_scope('9728') !~ 'Sales', 'and Sales hidden again: ' || pg_temp.crew_scope('9728');
end $$;
-- The office's choice for Sales as it was before this test.
delete from appointment_hidden_parts where name = 'Sales';
insert into appointment_hidden_parts select * from px_hidden;

-- ---------------------------------------------------------------------------
-- K. The customer's main proposal sat on a duplicate contact; ServiceMinder merges the contacts: an
--    older accepted proposal now beside Koala's sale, both possible (as a fresh read says)
-- ---------------------------------------------------------------------------
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(97142, 'PX-114', current_date - 30, '34 Sample Court', pg_temp.sample(), '{"title": "Attic, basement and crawl space"}'))) as k1 \gset
do $$ begin
  assert pg_temp.links('9729') = '97141:possible:koala,97142:possible:koala' and pg_temp.sold_total('9729') is null,
    'both possible, the office chooses: ' || pg_temp.links('9729');
end $$;

-- The update finishes (frees the lock) as the server does.
set role service_role;
select appointment_sync_finish(:'run', '{"status": "ok", "via": "download", "complete": true, "counts": {}}') as done \gset
reset role;
delete from app_settings where key = 'schedule.source';
\echo '  ok'

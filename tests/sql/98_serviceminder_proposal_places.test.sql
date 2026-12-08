-- ServiceMinder proposals and booked jobs (20261207000001_serviceminder_proposals.sql): where a link
-- belongs once ServiceMinder changes the booking it is kept on. The cases a seventh review found:
--   * an install cancelled and booked again goes to the install booked in its place whatever its
--     service is called and whichever ServiceMinder showed first (the new booking, or the cancel):
--     the office's choice (sold or not this job) and Koala's own sale; Koala never sells the
--     proposal the office passed over there;
--   * a proposal new since the office chose makes the install booked again ask (possible), never
--     the office's old choice sold there by itself, also when it comes after the install was booked;
--   * on a job made of two, a cancelled day of one install keeps its sale on that install's next
--     day; the other install's day never takes it;
--   * a cancelled install's sale never goes onto another install of the customer (a day added to
--     it, or an install booked before it), and never unsettles that install's own sale;
--   * a booking ServiceMinder moves to another house or another customer takes no sale from where
--     it was; the job is worked out as any other (its own house's, its own customer's proposals);
--   * a change on the proposal's side (the customer's address in ServiceMinder) never takes a sale
--     off a job;
--   * the office's "not this job" left on a cancelled day of an install that goes on is no word about
--     the customer's next install; two installs booked after a cancelled one: Koala asks on both.
-- Made-up customers, streets and 555 numbers; the owner's sample numbers (4,510.00). No quote,
-- appointment, job or booking changes from the proposals (md5 of every row). Every id here is new:
-- bookings 98xx on a source of their own (serviceminder.pytest), customers PY-1xx, proposals 980xx-981xx.

\set owner  '00000000-0000-0000-0000-000000000de1'
\set office '00000000-0000-0000-0000-000000000de2'
\set crewa  '00000000-0000-0000-0000-000000000de3'

insert into auth.users (id) values (:'owner'), (:'office'), (:'crewa');
insert into profiles (id, role, full_name) values
  (:'owner', 'owner', 'Owner PY'), (:'office', 'office', 'Office PY'), (:'crewa', 'crew', 'Crew Lead PY-A');
insert into crews (id, name, size, blended_hourly_cost) values ('dee00000-0000-0000-0000-00000000000a', 'Crew PY-A', 2, 35);
insert into crew_members (crew_id, profile_id, is_lead) values ('dee00000-0000-0000-0000-00000000000a', :'crewa', true);
insert into app_settings (key, value) values ('schedule.source', '"serviceminder"') on conflict (key) do update set value = excluded.value;

-- ---------------------------------------------------------------------------
-- Bookings (an import, as the CSV or an update makes them) and proposals (as the app sends them)
-- ---------------------------------------------------------------------------
create temp table py_file (ext text primary key, r jsonb not null);
grant all on py_file to public;
create function pg_temp.py_book(p_ext text, p_contact text, p_day int, p_street text, p_service text default 'Residential Retrofit') returns void language sql as $$
  insert into py_file (ext, r) values (p_ext, jsonb_build_object(
    'external_id', p_ext, 'external_contact_id', p_contact, 'service', p_service, 'kind', 'install',
    'starts_at', to_char(((current_date + p_day)::timestamp + interval '9 hours') at time zone 'America/New_York' at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'duration_minutes', 480, 'duration_text', '1 day', 'timeframe', null,
    'customer_name', 'Place Customer ' || p_contact, 'email', null, 'phone', '555-010-07' || right(p_ext, 2),
    'street', p_street, 'street2', null, 'city', 'Testville', 'state', 'PA', 'zip', '19001',
    'parts', '["Fiberglass"]'::jsonb, 'crew_parts', '["Fiberglass"]'::jsonb,
    'agent_name', null, 'additional_agents', '[]'::jsonb, 'assigned_profile_id', null,
    'crew_id', 'dee00000-0000-0000-0000-00000000000a',
    'notes', null, 'flash_message', null, 'constraints_text', null, 'custom_fields', '{}'::jsonb))
  on conflict (ext) do update set r = excluded.r
$$;
-- An update's appointments: every booking in the file (one left out is cancelled).
create function pg_temp.py_import() returns jsonb language plpgsql as $$
declare v jsonb;
begin
  set local role service_role;
  select appointments_apply_import(jsonb_build_object('source', 'serviceminder.pytest', 'filename', 'places.csv',
           'window_start', current_date - 30, 'window_end', current_date + 240, 'tz', 'America/New_York'),
           (select coalesce(jsonb_agg(r order by ext), '[]') from py_file)) into v;
  return v;
end $$;
create function pg_temp.job_of(p_ext text) returns uuid language sql security definer as $$
  select b.job_id from job_bookings b join appointments a on a.id = b.appointment_id
   where a.external_id = p_ext and a.source = 'serviceminder.pytest'
$$;
create function pg_temp.booking(p_ext text) returns uuid language sql security definer as $$
  select a.id from appointments a where a.external_id = p_ext and a.source = 'serviceminder.pytest'
$$;
create function pg_temp.rows_md5() returns text language sql as $$
  select concat_ws('|',
    (select md5(coalesce(string_agg(row_to_json(q)::text, ',' order by q.id), '')) from quotes q),
    (select md5(coalesce(string_agg(row_to_json(a)::text, ',' order by a.id), '')) from appointments a),
    (select md5(coalesce(string_agg(row_to_json(j)::text, ',' order by j.id), '')) from jobs j),
    (select md5(coalesce(string_agg(row_to_json(b)::text, ',' order by b.appointment_id), '')) from job_bookings b))
$$;
create function pg_temp.ln(p_no int, p_part text, p_total numeric, p_desc text default null) returns jsonb language sql as $$
  select jsonb_build_object('line_no', p_no, 'line_id', 980000 + p_no, 'part_name', p_part, 'description', p_desc, 'notes', null,
    'quantity', 1, 'unit_price', p_total, 'discount', 0, 'line_total', p_total, 'line_tax', 0, 'taxable', false, 'internal', false,
    'option_id', null, 'option_name', null, 'option_selected', null, 'counted', true, 'raw', jsonb_build_object('Id', 980000 + p_no))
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
create function pg_temp.one(p_part text, p_total numeric, p_desc text) returns jsonb language sql as $$
  select jsonb_build_array(pg_temp.ln(0, p_part, p_total, p_desc))
$$;
-- A proposal: accepted on p_accepted (null: open), written on p_date (default: 5 days before it, or today).
create function pg_temp.pr(p_id bigint, p_contact text, p_accepted date, p_street text, p_lines jsonb, p_extra jsonb default '{}', p_date date default null)
returns jsonb language sql as $$
  select jsonb_build_object('id', p_id, 'contact_id', p_contact, 'customer_name', 'Place Customer ' || p_contact,
    'street', p_street, 'street2', null, 'city', 'Testville', 'state', 'PA', 'zip', '19001',
    'proposal_date', coalesce(p_date, coalesce(p_accepted, current_date) - 5), 'status', case when p_accepted is null then 'Open' else 'Accepted' end,
    'accepted_on', p_accepted, 'is_open', p_accepted is null, 'title', 'Proposal ' || p_id, 'service_name', 'Residential Retrofit',
    'description', null, 'service_price', 0, 'tax', 0,
    'total', (select coalesce(sum((x->>'line_total')::numeric), 0) from jsonb_array_elements(p_lines) x),
    'change_order_for', null, 'bundle_with', null, 'client_url', 'https://example.com/proposal/' || p_id,
    'head_hash', md5('py ' || p_id || ' ' || p_contact || ' ' || coalesce(p_accepted::text, 'open') || ' ' || coalesce(p_date::text, '') || ' ' || p_street || ' ' || p_extra::text),
    'lines', p_lines) || p_extra
$$;
-- Saved as the update that holds the lock saves them (and links them).
create function pg_temp.apply(p jsonb) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  set local role service_role;
  select serviceminder_proposals_apply(current_setting('py.run')::uuid, p, '{}') into v;
  return v;
end $$;
-- A job's links ("98011:sold:office,...") and its sold price.
create function pg_temp.links(p_ext text) returns text language sql as $$
  select coalesce(string_agg(proposal_id || ':' || state || ':' || set_by, ',' order by proposal_id), '(none)')
    from serviceminder_job_proposals where job_id = pg_temp.job_of(p_ext)
$$;
create function pg_temp.sold_total(p_ext text) returns numeric language sql as $$
  select sum(p.total) from serviceminder_job_sold_base b join serviceminder_proposals p on p.id = b.proposal_id
   where b.job_id = pg_temp.job_of(p_ext) and b.in_total
$$;
-- What the crew reads of a job, signed in as its lead.
create function pg_temp.crew_scope(p_ext text) returns text language plpgsql as $$
declare v text;
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000de3', true);
  set local role authenticated;
  select coalesce(string_agg(part || ' ' || coalesce(description, ''), ' | ' order by sort, proposal_id, line_no), '(none)') into v
    from crew_serviceminder_scope_view where job_id = pg_temp.job_of(p_ext);
  reset role;
  return v;
end $$;
-- The office's choice, signed in as the office.
create function pg_temp.choose(p_ext text, p_proposal bigint, p_state text default 'sold') returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000de2', true);
  set local role authenticated;
  select serviceminder_job_choice(pg_temp.job_of(p_ext), p_proposal, p_state) into v;
  reset role;
  return v;
end $$;
-- The crew taps Start, then Complete.
create function pg_temp.complete(p_ext text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000de3', true);
  set local role authenticated;
  perform crew_set_job_status(pg_temp.job_of(p_ext), 'in_progress');
  perform crew_set_job_status(pg_temp.job_of(p_ext), 'completed');
  reset role;
end $$;
create function pg_temp.counted_once() returns boolean language sql as $$
  select not exists (select proposal_id from serviceminder_job_sold_base where in_total group by proposal_id having count(*) > 1)
$$;

-- The bookings: each install a booked job of its own (two days of one install: one job).
select pg_temp.py_book('9801', 'PY-101', 10, '10 Sample Lane');                 -- A: cancelled, booked again as another service
select pg_temp.py_book('9803', 'PY-102', 10, '12 Sample Lane');                 -- B: booked again before the cancel (office's choice)
select pg_temp.py_book('9805', 'PY-103', 10, '14 Sample Lane');                 -- B: the same (office's "not this job")
select pg_temp.py_book('9807', 'PY-104', 10, '16 Sample Lane');                 -- B: the same (Koala's sale, 100 days out)
select pg_temp.py_book('9809', 'PY-105', 10, '18 Sample Lane');                 -- B: Koala's sale, the cancel and the new booking in one update
select pg_temp.py_book('9811', 'PY-106', 10, '20 Sample Lane');                 -- C: the attic, two days ...
select pg_temp.py_book('9812', 'PY-106', 11, '20 Sample Lane');
select pg_temp.py_book('9813', 'PY-106', 30, '20 Sample Lane');                 -- C: ... and the crawl space install
select pg_temp.py_book('9814', 'PY-107', 10, '22 Sample Lane');                 -- C: the attic, two days ...
select pg_temp.py_book('9815', 'PY-107', 11, '22 Sample Lane');
select pg_temp.py_book('9816', 'PY-107', 30, '22 Sample Lane');                 -- C: ... and the crawl space install
select pg_temp.py_book('9817', 'PY-108', 10, '24 Sample Lane');                 -- D: the attic (Koala's sales)
select pg_temp.py_book('9818', 'PY-108', 25, '24 Sample Lane');                 -- D: the crawl space
select pg_temp.py_book('9820', 'PY-109', 10, '26 Sample Lane');                 -- D: the attic (the office's choices)
select pg_temp.py_book('9821', 'PY-109', 25, '26 Sample Lane');                 -- D: the crawl space
select pg_temp.py_book('9823', 'PY-110', 5, '28 Sample Lane');                  -- E: cancelled; later another install
select pg_temp.py_book('9825', 'PY-111', 10, '30 Sample Lane');                 -- F: a landlord's install, corrected to the other house
select pg_temp.py_book('9826', 'PY-112', 6, '40 Sample Lane');                  -- G: the customer's address changes
select pg_temp.py_book('9827', 'PY-113', 0, '42 Sample Lane');                  -- G: the same, the job completed
select pg_temp.py_book('9828', 'PY-114', 10, '44 Sample Lane');                 -- H: moved to another customer
select pg_temp.py_book('9830', 'PY-116', 10, '46 Sample Lane');                 -- I: "not this job" on a two-day install ...
select pg_temp.py_book('9831', 'PY-116', 11, '46 Sample Lane');                 -- I: ... whose second day is cancelled
select pg_temp.py_book('9834', 'PY-117', 10, '48 Sample Lane');                 -- J: cancelled; two installs booked after it
select pg_temp.py_book('9837', 'PY-118', 5, '50 Sample Lane');                  -- E: cancelled; another install, its proposal later
select pg_temp.py_book('9840', 'PY-119', 10, '52 Sample Lane');                 -- D: the attic; the crawl space booked later
select pg_temp.py_import() is not null as imported \gset
do $$ begin
  assert pg_temp.job_of('9811') = pg_temp.job_of('9812') and pg_temp.job_of('9814') = pg_temp.job_of('9815'), 'each two-day install is one job';
  assert pg_temp.job_of('9811') <> pg_temp.job_of('9813') and pg_temp.job_of('9814') <> pg_temp.job_of('9816')
     and pg_temp.job_of('9817') <> pg_temp.job_of('9818') and pg_temp.job_of('9820') <> pg_temp.job_of('9821'), 'the other installs are jobs of their own';
end $$;

-- An update holds the lock (as the server's claim takes it).
update appointment_sync_state
   set connected = true, auto_sync = true, running_since = null, run_id = null, last_status = null, last_finished_at = null,
       last_success_at = null, last_error_kind = null, failures = 0
 where source = 'serviceminder';
set role service_role;
select appointment_sync_claim('now', 0, 0, 300) as run \gset
reset role;
select set_config('py.run', :'run', false);

select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(98011, 'PY-101', current_date - 20, '10 Sample Lane', pg_temp.sample(), '{"title": "Attic"}'),
  pg_temp.pr(98012, 'PY-101', current_date - 40, '10 Sample Lane', pg_temp.one('Spray Foam Walls', 2200.00, 'Garage walls 300SQFT'), '{"title": "Garage walls"}'),
  pg_temp.pr(98021, 'PY-102', current_date - 20, '12 Sample Lane', pg_temp.sample(), '{"title": "Attic"}'),
  pg_temp.pr(98022, 'PY-102', current_date - 40, '12 Sample Lane', pg_temp.one('Spray Foam Walls', 2200.00, 'Garage walls 300SQFT'), '{"title": "Garage walls"}'),
  pg_temp.pr(98031, 'PY-103', current_date - 10, '14 Sample Lane', pg_temp.sample(), '{"title": "Attic"}'),
  pg_temp.pr(98041, 'PY-104', current_date - 10, '16 Sample Lane', pg_temp.sample(), '{"title": "Attic"}'),
  pg_temp.pr(98051, 'PY-105', current_date - 10, '18 Sample Lane', pg_temp.sample(), '{"title": "Attic"}'),
  pg_temp.pr(98061, 'PY-106', current_date - 20, '20 Sample Lane', pg_temp.sample(), '{"title": "Attic"}'),
  pg_temp.pr(98062, 'PY-106', current_date + 15, '20 Sample Lane', pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT'), '{"title": "Crawl space"}', current_date + 14),
  pg_temp.pr(98071, 'PY-107', current_date - 20, '22 Sample Lane', pg_temp.sample(), '{"title": "Attic"}'),
  pg_temp.pr(98072, 'PY-107', current_date + 15, '22 Sample Lane', pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT'), '{"title": "Crawl space"}', current_date + 14),
  pg_temp.pr(98081, 'PY-108', current_date - 20, '24 Sample Lane', pg_temp.sample(), '{"title": "Attic"}'),
  pg_temp.pr(98082, 'PY-108', current_date + 15, '24 Sample Lane', pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT'), '{"title": "Crawl space"}', current_date + 14),
  pg_temp.pr(98091, 'PY-109', current_date - 20, '26 Sample Lane', pg_temp.sample(), '{"title": "Attic"}'),
  pg_temp.pr(98092, 'PY-109', current_date - 2, '26 Sample Lane', pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT'), '{"title": "Crawl space"}', current_date - 4),
  pg_temp.pr(98101, 'PY-110', current_date - 20, '28 Sample Lane', pg_temp.sample(), '{"title": "Attic"}'),
  pg_temp.pr(98102, 'PY-110', current_date - 10, '28 Sample Lane', pg_temp.one('Spray Foam Walls', 2200.00, 'Garage walls 300SQFT'), '{"title": "Garage walls"}'),
  pg_temp.pr(98111, 'PY-111', current_date - 20, '30 Sample Lane', pg_temp.sample(), '{"title": "30 Sample Lane: attic"}'),
  pg_temp.pr(98112, 'PY-111', current_date - 10, '30 Sample Lane', pg_temp.one('Spray Foam Walls', 2200.00, 'Garage walls 300SQFT'), '{"title": "30 Sample Lane: garage walls"}'),
  pg_temp.pr(98113, 'PY-111', current_date - 8, '32 Sample Lane', pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT'), '{"title": "32 Sample Lane: crawl space"}'),
  pg_temp.pr(98121, 'PY-112', current_date - 10, '40 Sample Lane', pg_temp.sample(), '{"title": "Attic"}'),
  pg_temp.pr(98131, 'PY-113', current_date - 10, '42 Sample Lane', pg_temp.sample(), '{"title": "Attic"}'),
  pg_temp.pr(98141, 'PY-114', current_date - 10, '44 Sample Lane', pg_temp.sample(), '{"title": "Attic"}'),
  pg_temp.pr(98142, 'PY-114', current_date - 8, '44 Sample Lane', pg_temp.one('Spray Foam Walls', 2200.00, 'Garage walls 300SQFT'), '{"title": "Garage walls"}'),
  pg_temp.pr(98143, 'PY-115', current_date - 6, '44 Sample Lane', pg_temp.one('Attic Fan', 950.00, 'Install a solar attic fan'), '{"title": "Attic fan"}'),
  pg_temp.pr(98161, 'PY-116', current_date - 10, '46 Sample Lane', pg_temp.sample(), '{"title": "Attic"}'),
  pg_temp.pr(98171, 'PY-117', current_date - 20, '48 Sample Lane', pg_temp.sample(), '{"title": "Attic"}'),
  pg_temp.pr(98172, 'PY-117', current_date - 10, '48 Sample Lane', pg_temp.one('Spray Foam Walls', 2200.00, 'Garage walls 300SQFT'), '{"title": "Garage walls"}'),
  pg_temp.pr(98181, 'PY-118', current_date - 20, '50 Sample Lane', pg_temp.sample(), '{"title": "Attic"}'),
  pg_temp.pr(98182, 'PY-118', current_date - 10, '50 Sample Lane', pg_temp.one('Spray Foam Walls', 2200.00, 'Garage walls 300SQFT'), '{"title": "Garage walls"}'),
  pg_temp.pr(98191, 'PY-119', current_date - 20, '52 Sample Lane', pg_temp.sample(), '{"title": "Attic"}'),
  pg_temp.pr(98192, 'PY-119', current_date + 15, '52 Sample Lane', pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT'), '{"title": "Crawl space"}', current_date + 14))) as first \gset
do $$ begin
  assert pg_temp.links('9801') = '98011:possible:koala,98012:possible:koala', 'A: two accepted, both possible: ' || pg_temp.links('9801');
  assert pg_temp.links('9803') = '98021:possible:koala,98022:possible:koala', 'B: two accepted, both possible: ' || pg_temp.links('9803');
  assert pg_temp.links('9805') = '98031:sold:koala' and pg_temp.links('9807') = '98041:sold:koala' and pg_temp.links('9809') = '98051:sold:koala', 'B: sold';
  assert pg_temp.links('9811') = '98061:sold:koala' and pg_temp.links('9813') = '98062:sold:koala', 'C: one sale on each install';
  assert pg_temp.links('9814') = '98071:sold:koala' and pg_temp.links('9816') = '98072:sold:koala', 'C: one sale on each install';
  assert pg_temp.links('9817') = '98081:sold:koala' and pg_temp.links('9818') = '98082:sold:koala', 'D: one sale on each install';
  assert pg_temp.links('9820') = '98091:possible:koala,98092:possible:koala' and pg_temp.links('9821') = '98091:possible:koala,98092:possible:koala',
    'D: both accepted before both installs: both possible on both: ' || pg_temp.links('9820') || ' / ' || pg_temp.links('9821');
  assert pg_temp.links('9823') = '98101:possible:koala,98102:possible:koala', 'E: two accepted, both possible: ' || pg_temp.links('9823');
  assert pg_temp.links('9825') = '98111:possible:koala,98112:possible:koala', 'F: the two at this house, both possible: ' || pg_temp.links('9825');
  assert pg_temp.links('9826') = '98121:sold:koala' and pg_temp.links('9827') = '98131:sold:koala', 'G: sold';
  assert pg_temp.links('9828') = '98141:possible:koala,98142:possible:koala', 'H: two accepted, both possible: ' || pg_temp.links('9828');
  assert pg_temp.job_of('9830') = pg_temp.job_of('9831') and pg_temp.links('9830') = '98161:sold:koala', 'I: sold on the two-day install';
  assert pg_temp.links('9834') = '98171:possible:koala,98172:possible:koala', 'J: two accepted, both possible: ' || pg_temp.links('9834');
  assert pg_temp.links('9837') = '98181:possible:koala,98182:possible:koala', 'E: two accepted, both possible: ' || pg_temp.links('9837');
  assert pg_temp.links('9840') = '98191:sold:koala', 'D: the attic sold: ' || pg_temp.links('9840');
end $$;
select pg_temp.choose('9801', 98011) as a_chose \gset
select pg_temp.choose('9803', 98021) as b_chose \gset
select pg_temp.choose('9805', 98031, 'not_this_job') as b_refused \gset
select pg_temp.choose('9820', 98091) as d_chose_attic \gset
select pg_temp.choose('9821', 98092) as d_chose_crawl \gset
select pg_temp.choose('9823', 98101) as e_chose \gset
select pg_temp.choose('9825', 98111) as f_chose \gset
select pg_temp.choose('9828', 98141) as h_chose \gset
select pg_temp.choose('9830', 98161, 'not_this_job') as i_refused \gset
select pg_temp.choose('9834', 98171) as j_chose \gset
select pg_temp.choose('9837', 98181) as e_chose_later \gset
do $$ begin
  assert pg_temp.links('9801') = '98011:sold:office' and pg_temp.links('9803') = '98021:sold:office' and pg_temp.links('9805') = '98031:not_this_job:office',
    'the office''s words: ' || pg_temp.links('9801') || ' / ' || pg_temp.links('9803') || ' / ' || pg_temp.links('9805');
  assert pg_temp.links('9820') = '98091:sold:office' and pg_temp.links('9821') = '98092:sold:office', 'D: the office chose each install''s';
  assert pg_temp.links('9823') = '98101:sold:office' and pg_temp.links('9825') = '98111:sold:office' and pg_temp.links('9828') = '98141:sold:office', 'chosen';
end $$;

-- ---------------------------------------------------------------------------
-- B. ServiceMinder shows the new booking first (the office books the new date, then deletes the old
--    one): the new install, a job of its own meanwhile, takes the customer's other proposal by itself
--    (the customer's next install); once the old booking is cancelled, the office's word and Koala's
--    own sale are the install booked again's, as when both come in one update.
-- ---------------------------------------------------------------------------
select pg_temp.py_book('9804', 'PY-102', 31, '12 Sample Lane');
select pg_temp.py_book('9806', 'PY-103', 31, '14 Sample Lane');
select pg_temp.py_book('9808', 'PY-104', 100, '16 Sample Lane');
select pg_temp.py_book('9841', 'PY-119', 30, '52 Sample Lane');                 -- D: the crawl space, booked after the attic
select pg_temp.py_import() is not null as booked_again_first \gset
select pg_temp.apply('[]') as b1 \gset
do $$ begin
  assert pg_temp.links('9803') = '98021:sold:office' and pg_temp.links('9804') = '98022:sold:koala', 'B: the next install takes the other one: ' || pg_temp.links('9804');
  assert pg_temp.links('9806') = '98031:sold:koala', 'B: the proposal the office said is not the old install''s, on the next one: ' || pg_temp.links('9806');
  assert pg_temp.links('9808') = '(none)', 'B: nothing by itself on the new install while the old one has the sale: ' || pg_temp.links('9808');
  assert pg_temp.links('9841') = '98192:sold:koala', 'D: the crawl space install''s own: ' || pg_temp.links('9841');
end $$;
-- A (the cancel, the install booked again later as another service), B (the old bookings cancelled),
-- and Koala's sale with the cancel and the new booking in one update.
delete from py_file where ext in ('9801', '9803', '9805', '9807', '9809');
select pg_temp.py_book('9810', 'PY-105', 100, '18 Sample Lane');
select pg_temp.py_import() is not null as cancelled_ab \gset
select set_config('py.rows', pg_temp.rows_md5(), false);
select pg_temp.apply('[]') as b2 \gset
do $$ begin
  assert pg_temp.links('9801') = '(none)' and pg_temp.sold_total('9801') is null, 'A: the cancelled job shows no sale: ' || pg_temp.links('9801');
  assert pg_temp.links('9804') = '98021:sold:office' and pg_temp.sold_total('9804') = 4510.00,
    'B: the office''s choice is on the install booked again, never the garage walls it passed over: ' || pg_temp.links('9804') || ' ' || coalesce(pg_temp.sold_total('9804')::text, 'no total');
  assert pg_temp.crew_scope('9804') ~ '^Residential Retrofit' and pg_temp.crew_scope('9804') !~ 'Garage', 'B: its crew sees the attic: ' || pg_temp.crew_scope('9804');
  assert pg_temp.links('9806') = '98031:not_this_job:office' and pg_temp.sold_total('9806') is null and pg_temp.crew_scope('9806') = '(none)',
    'B: the office''s "not this job" holds for the install booked again: ' || pg_temp.links('9806');
  assert pg_temp.links('9808') = '98041:sold:koala' and pg_temp.sold_total('9808') = 4510.00,
    'B: Koala''s sale is the install booked again''s, 100 days out: ' || pg_temp.links('9808');
  assert pg_temp.links('9810') = '98051:sold:koala' and pg_temp.sold_total('9810') = 4510.00,
    'B: the same in one update: ' || pg_temp.links('9810');
  assert pg_temp.counted_once(), 'no proposal counted twice';
  assert pg_temp.rows_md5() = current_setting('py.rows'), 'no quote, appointment, job or booking changed by the proposals';
end $$;
-- ---------------------------------------------------------------------------
-- A. Booked again three weeks later as another service quotes go on ("Attic Insulation Install")
-- ---------------------------------------------------------------------------
select pg_temp.py_book('9802', 'PY-101', 31, '10 Sample Lane', 'Attic Insulation Install');
select pg_temp.py_import() is not null as booked_again_a \gset
select pg_temp.apply('[]') as a1 \gset
select pg_temp.apply('[]') as a2 \gset
do $$ begin
  assert pg_temp.links('9802') = '98011:sold:office' and pg_temp.sold_total('9802') = 4510.00,
    'A: the office''s choice is on the install booked again, never the garage walls it passed over: ' || pg_temp.links('9802') || ' ' || coalesce(pg_temp.sold_total('9802')::text, 'no total');
  assert pg_temp.crew_scope('9802') ~ '^Residential Retrofit' and pg_temp.crew_scope('9802') !~ 'Garage', 'A: its crew sees the attic: ' || pg_temp.crew_scope('9802');
  assert pg_temp.links('9804') = '98021:sold:office' and pg_temp.links('9806') = '98031:not_this_job:office' and pg_temp.links('9808') = '98041:sold:koala',
    'B: every later update keeps them';
  assert pg_temp.counted_once(), 'no proposal counted twice';
end $$;
-- The office looks at the install booked again and says the garage walls are its: that takes the place
-- of the choice Koala brought over (as of Koala's own pick).
select pg_temp.choose('9802', 98012) as a3 \gset
select pg_temp.apply('[]') as a4 \gset
do $$ begin
  assert pg_temp.links('9802') = '98012:sold:office' and pg_temp.sold_total('9802') = 2200.00, 'A: the office''s word on this install: ' || pg_temp.links('9802');
end $$;

-- ---------------------------------------------------------------------------
-- C. Two installs made one (the crawl space install moved next to the attic's two days). ServiceMinder
--    cancels the attic's first day: the attic goes on, on its second day, and keeps its sale. When it
--    cancels the crawl space's only day instead, the attic's second day never takes the crawl space's.
-- ---------------------------------------------------------------------------
select pg_temp.py_book('9813', 'PY-106', 12, '20 Sample Lane');
select pg_temp.py_book('9816', 'PY-107', 12, '22 Sample Lane');
select pg_temp.py_import() is not null as merged_c \gset
select pg_temp.apply('[]') as c1 \gset
do $$ begin
  assert pg_temp.job_of('9811') = pg_temp.job_of('9813') and pg_temp.job_of('9814') = pg_temp.job_of('9816'), 'one job each';
  assert pg_temp.links('9811') = '98061:sold:koala,98062:sold:koala' and pg_temp.sold_total('9811') = 5710.00, 'both sales: ' || pg_temp.links('9811');
  assert pg_temp.links('9814') = '98071:sold:koala,98072:sold:koala' and pg_temp.sold_total('9814') = 5710.00, 'both sales: ' || pg_temp.links('9814');
end $$;
delete from py_file where ext in ('9811', '9816');
select pg_temp.py_import() is not null as cancelled_c \gset
select set_config('py.rows', pg_temp.rows_md5(), false);
select pg_temp.apply('[]') as c2 \gset
select pg_temp.apply('[]') as c3 \gset
do $$ begin
  assert pg_temp.job_of('9812') = pg_temp.job_of('9813'), 'still one job';
  assert pg_temp.links('9812') = '98061:sold:koala,98062:sold:koala' and pg_temp.sold_total('9812') = 5710.00,
    'the attic''s first day cancelled: both sales stay: ' || pg_temp.links('9812') || ' ' || coalesce(pg_temp.sold_total('9812')::text, 'no total');
  assert (select booking_id from serviceminder_proposal_links where proposal_id = 98061) = pg_temp.booking('9812'), 'kept on the attic''s next day';
  assert pg_temp.crew_scope('9812') ~ 'Fiberglass' and pg_temp.crew_scope('9812') ~ 'Crawl space walls 210SQFT$', 'its crew sees both: ' || pg_temp.crew_scope('9812');
  assert pg_temp.links('9814') = '98071:sold:koala' and pg_temp.sold_total('9814') = 4510.00,
    'the crawl space''s only day cancelled: the attic''s second day never takes its sale: ' || pg_temp.links('9814') || ' ' || coalesce(pg_temp.sold_total('9814')::text, 'no total');
  assert pg_temp.crew_scope('9814') !~ 'Crawl space walls 210SQFT$', 'and its crew is not sent to the crawl space: ' || pg_temp.crew_scope('9814');
  assert not exists (select 1 from serviceminder_job_proposals where proposal_id = 98072), 'the crawl space proposal is on no job while its install is cancelled';
  assert pg_temp.counted_once(), 'no proposal counted twice';
  assert pg_temp.rows_md5() = current_setting('py.rows'), 'no quote, appointment, job or booking changed by the proposals';
end $$;

-- ---------------------------------------------------------------------------
-- D. The attic install is called off and cancelled; the crawl space install gets a second day (a new
--    appointment). The crawl space job keeps its own sale only: never the cancelled attic, Koala's or
--    the office's, whether the cancel and the new day come in one update or two.
-- ---------------------------------------------------------------------------
delete from py_file where ext = '9817';
select pg_temp.py_book('9819', 'PY-108', 26, '24 Sample Lane');
delete from py_file where ext = '9820';
delete from py_file where ext = '9840';
select pg_temp.py_import() is not null as cancelled_d \gset
select pg_temp.apply('[]') as d1 \gset
select pg_temp.py_book('9822', 'PY-109', 26, '26 Sample Lane');
select pg_temp.py_import() is not null as day_added_d \gset
select set_config('py.rows', pg_temp.rows_md5(), false);
select pg_temp.apply('[]') as d2 \gset
select pg_temp.apply('[]') as d3 \gset
do $$ begin
  assert pg_temp.job_of('9818') = pg_temp.job_of('9819') and pg_temp.job_of('9821') = pg_temp.job_of('9822'), 'the new day is on the crawl space job';
  assert pg_temp.links('9818') = '98082:sold:koala' and pg_temp.sold_total('9818') = 1200.00,
    'Koala''s: the crawl space job keeps its own sale only: ' || pg_temp.links('9818') || ' ' || coalesce(pg_temp.sold_total('9818')::text, 'no total');
  assert pg_temp.crew_scope('9818') = 'Closed Cell 2" LP Crawl space walls 210SQFT', 'its crew sees the crawl space only: ' || pg_temp.crew_scope('9818');
  assert pg_temp.links('9821') = '98092:sold:office' and pg_temp.sold_total('9821') = 1200.00,
    'the office''s: the crawl space job keeps its own sale only: ' || pg_temp.links('9821') || ' ' || coalesce(pg_temp.sold_total('9821')::text, 'no total');
  assert pg_temp.crew_scope('9821') = 'Closed Cell 2" LP Crawl space walls 210SQFT', 'its crew sees the crawl space only: ' || pg_temp.crew_scope('9821');
  assert pg_temp.links('9841') = '98192:sold:koala' and pg_temp.sold_total('9841') = 1200.00,
    'the crawl space booked after the attic keeps its own sale, accepted after the attic''s day: ' || pg_temp.links('9841');
  assert not exists (select 1 from serviceminder_job_proposals where proposal_id in (98081, 98091, 98191)), 'the attic proposals are on no job';
  assert pg_temp.counted_once(), 'no proposal counted twice';
  assert pg_temp.rows_md5() = current_setting('py.rows'), 'no quote, appointment, job or booking changed by the proposals';
end $$;

-- ---------------------------------------------------------------------------
-- E. The office chose on an install ServiceMinder then cancels; weeks later the customer accepts a
--    new proposal and books another install: Koala cannot tell, so the office's old choice is possible
--    there beside the new one, never sold by itself
-- ---------------------------------------------------------------------------
delete from py_file where ext = '9823';
select pg_temp.py_import() is not null as cancelled_e \gset
select pg_temp.apply('[]') as e1 \gset
select pg_temp.py_book('9824', 'PY-110', 40, '28 Sample Lane');
select pg_temp.py_import() is not null as booked_e \gset
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(98103, 'PY-110', current_date - 1, '28 Sample Lane', pg_temp.one('Closed Cell 2" LP', 1800.00, 'Basement walls 300SQFT'), '{"title": "Basement"}', current_date - 3))) as e2 \gset
select pg_temp.apply('[]') as e3 \gset
do $$ begin
  assert pg_temp.links('9824') ~ '98101:possible:koala' and pg_temp.links('9824') ~ '98103:possible:koala' and pg_temp.links('9824') !~ ':sold:',
    'the office''s old choice is possible beside the new proposal: ' || pg_temp.links('9824');
  assert pg_temp.sold_total('9824') is null and pg_temp.crew_scope('9824') = '(none)', 'nothing sold, no crew scope: ' || pg_temp.crew_scope('9824');
end $$;
select pg_temp.choose('9824', 98103) as e4 \gset
select pg_temp.apply('[]') as e5 \gset
do $$ begin
  assert pg_temp.links('9824') = '98103:sold:office' and pg_temp.sold_total('9824') = 1800.00, 'the office chose: ' || pg_temp.links('9824');
end $$;
-- The same when the other install is booked first and its proposal is accepted at a later update: the
-- office's old choice goes onto it meanwhile (nothing new there yet), and Koala asks once the new one
-- comes.
delete from py_file where ext = '9837';
select pg_temp.py_import() is not null as cancelled_e2 \gset
select pg_temp.apply('[]') as e6 \gset
select pg_temp.py_book('9838', 'PY-118', 40, '50 Sample Lane');
select pg_temp.py_import() is not null as booked_e2 \gset
select pg_temp.apply('[]') as e7 \gset
do $$ begin
  assert pg_temp.links('9838') = '98181:sold:office' and pg_temp.sold_total('9838') = 4510.00, 'nothing new there: the office''s choice: ' || pg_temp.links('9838');
end $$;
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(98183, 'PY-118', current_date - 1, '50 Sample Lane', pg_temp.one('Closed Cell 2" LP', 1800.00, 'Basement walls 300SQFT'), '{"title": "Basement"}', current_date - 3))) as e8 \gset
select pg_temp.apply('[]') as e9 \gset
do $$ begin
  assert pg_temp.links('9838') ~ '98181:possible:koala' and pg_temp.links('9838') ~ '98183:possible:koala' and pg_temp.links('9838') !~ ':sold:',
    'a new proposal there: Koala asks: ' || pg_temp.links('9838');
  assert pg_temp.sold_total('9838') is null and pg_temp.crew_scope('9838') = '(none)', 'nothing sold, no crew scope';
end $$;

-- ---------------------------------------------------------------------------
-- F. A landlord (one customer, two rentals): the office chose at 30 Sample Lane; ServiceMinder corrects
--    the install's address to 32 Sample Lane. The job takes nothing from 30: 32's own proposal.
-- ---------------------------------------------------------------------------
select pg_temp.py_book('9825', 'PY-111', 10, '32 Sample Lane');
select pg_temp.py_import() is not null as moved_f \gset
select pg_temp.apply('[]') as f1 \gset
do $$ begin
  assert pg_temp.links('9825') !~ '9811[12]' and coalesce(pg_temp.sold_total('9825'), 0) <> 4510.00,
    'no sale from the other house on the job: ' || pg_temp.links('9825');
  assert pg_temp.crew_scope('9825') !~ 'Fiberglass', 'its crew is not sent to the other house''s attic: ' || pg_temp.crew_scope('9825');
  assert pg_temp.links('9825') = '98113:sold:koala' and pg_temp.sold_total('9825') = 1200.00, 'its own house''s proposal: ' || pg_temp.links('9825');
end $$;

-- ---------------------------------------------------------------------------
-- G. The customer's address changes in ServiceMinder (a zip fixed, a move): the proposals carry it,
--    the bookings keep the address they were booked at. The sale stays, scheduled or completed.
-- ---------------------------------------------------------------------------
select pg_temp.complete('9827');
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(98121, 'PY-112', current_date - 10, '40 Sample Lane', pg_temp.sample(), '{"title": "Attic", "zip": "19002"}'),
  pg_temp.pr(98131, 'PY-113', current_date - 10, '9 Other Lane', pg_temp.sample(), '{"title": "Attic"}'))) as g1 \gset
select pg_temp.apply('[]') as g2 \gset
do $$ begin
  assert (select status from jobs where id = pg_temp.job_of('9827')) = 'completed', 'the job is completed';
  assert pg_temp.links('9826') = '98121:sold:koala' and pg_temp.sold_total('9826') = 4510.00,
    'the zip fixed on the customer: the sale stays: ' || pg_temp.links('9826') || ' ' || coalesce(pg_temp.sold_total('9826')::text, 'no total');
  assert pg_temp.crew_scope('9826') ~ '^Residential Retrofit', 'and its crew scope: ' || pg_temp.crew_scope('9826');
  assert pg_temp.links('9827') = '98131:sold:koala' and pg_temp.sold_total('9827') = 4510.00,
    'the customer moved: the completed job keeps its sold price: ' || pg_temp.links('9827') || ' ' || coalesce(pg_temp.sold_total('9827')::text, 'no total');
end $$;

-- ---------------------------------------------------------------------------
-- H. A booking entered on the wrong one of two customers; ServiceMinder moves it to the right one:
--    the job takes nothing of the first customer's, and the right customer's own proposal is its
-- ---------------------------------------------------------------------------
select pg_temp.py_book('9828', 'PY-115', 10, '44 Sample Lane');
select pg_temp.py_import() is not null as moved_h \gset
select pg_temp.apply('[]') as h1 \gset
do $$ begin
  assert pg_temp.links('9828') !~ '9814[12]' and coalesce(pg_temp.sold_total('9828'), 0) <> 4510.00,
    'nothing of the first customer''s on the job: ' || pg_temp.links('9828');
  assert pg_temp.crew_scope('9828') !~ 'Fiberglass', 'its crew is not sent to the first customer''s attic: ' || pg_temp.crew_scope('9828');
  assert pg_temp.links('9828') = '98143:sold:koala' and pg_temp.sold_total('9828') = 950.00, 'the right customer''s own proposal: ' || pg_temp.links('9828');
  assert pg_temp.counted_once(), 'no proposal counted twice';
end $$;

-- ---------------------------------------------------------------------------
-- I. The office said "not this job" on a two-day install; ServiceMinder cancels its second day (the
--    install goes on). Weeks later the customer books another install: that one is no install booked
--    again, so it takes the proposal by itself (the office's word was about the first install).
-- ---------------------------------------------------------------------------
delete from py_file where ext = '9831';
select pg_temp.py_import() is not null as cancelled_i \gset
select pg_temp.apply('[]') as i1 \gset
select pg_temp.py_book('9832', 'PY-116', 40, '46 Sample Lane');
select pg_temp.py_import() is not null as booked_i \gset
select pg_temp.apply('[]') as i2 \gset
do $$ begin
  assert pg_temp.links('9830') = '98161:not_this_job:office', 'the first install keeps the office''s word: ' || pg_temp.links('9830');
  assert pg_temp.links('9832') = '98161:sold:koala' and pg_temp.sold_total('9832') = 4510.00, 'the other install takes it by itself: ' || pg_temp.links('9832');
  assert not exists (select 1 from serviceminder_proposal_links where booking_id = pg_temp.booking('9831')), 'nothing waits on the cancelled day';
end $$;

-- ---------------------------------------------------------------------------
-- J. The office chose on an install ServiceMinder then cancels; the customer books two installs after
--    it: Koala cannot tell which is the one booked again, so it asks on both, and sells nothing
-- ---------------------------------------------------------------------------
delete from py_file where ext = '9834';
select pg_temp.py_book('9835', 'PY-117', 30, '48 Sample Lane');
select pg_temp.py_book('9836', 'PY-117', 60, '48 Sample Lane');
select pg_temp.py_import() is not null as booked_j \gset
select pg_temp.apply('[]') as j1 \gset
do $$ begin
  assert pg_temp.job_of('9835') <> pg_temp.job_of('9836'), 'two installs';
  assert pg_temp.links('9835') = '98171:possible:koala,98172:possible:koala' and pg_temp.links('9836') = '98171:possible:koala,98172:possible:koala',
    'both possible on both: ' || pg_temp.links('9835') || ' / ' || pg_temp.links('9836');
  assert pg_temp.sold_total('9835') is null and pg_temp.sold_total('9836') is null, 'nothing sold';
end $$;
select pg_temp.choose('9836', 98171) as j2 \gset
select pg_temp.apply('[]') as j3 \gset
do $$ begin
  assert pg_temp.links('9836') = '98171:sold:office' and pg_temp.sold_total('9836') = 4510.00, 'the office chose: ' || pg_temp.links('9836');
  assert pg_temp.links('9835') = '98172:sold:koala', 'the other install takes the other one: ' || pg_temp.links('9835');
  assert not exists (select 1 from serviceminder_proposal_links where booking_id = pg_temp.booking('9834')), 'the cancelled install''s choice gave way';
  assert pg_temp.counted_once(), 'no proposal counted twice';
end $$;

-- The update finishes (frees the lock) as the server does.
set role service_role;
select appointment_sync_finish(:'run', '{"status": "ok", "via": "download", "complete": true, "counts": {}}') as done \gset
reset role;
delete from app_settings where key = 'schedule.source';
\echo '  ok'

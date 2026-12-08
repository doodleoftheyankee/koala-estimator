-- ServiceMinder proposals and booked jobs (20261207000001_serviceminder_proposals.sql): a link is
-- kept on the install's booking (an appointment id), not on a job id, so moves, merges and splits
-- need nothing. The cases that model has to get right:
--   * the first booking of a multi-day install cancelled while its other days go on: Koala's sale
--     stays on the job (even where the rules alone would now give it to the customer's other
--     install), and so does the office's choice when ServiceMinder books that day again;
--   * the office's "not this job" holds for every part of a job, also once the office splits a
--     booking off it;
--   * on a job made of two installs where only one had a sale, the office's choice for the other
--     install (the office says which) is added beside it (never in its place), and each goes with
--     its own install when the job is split again;
--   * a job ServiceMinder cancelled shows no sale, and nothing can be chosen on it;
--   * signed-in users never read the links themselves, only the owner's and office's view by job.
-- Made-up customers, streets and 555 numbers; the owner's sample numbers (4,510.00). No quote,
-- appointment, job or booking changes from the proposals (md5 of every row). Every id here is new:
-- bookings 96xx on a source of their own (serviceminder.pitest), customers PI-9xx, proposals 960xx.

\set owner  '00000000-0000-0000-0000-000000000dc1'
\set office '00000000-0000-0000-0000-000000000dc2'
\set crewa  '00000000-0000-0000-0000-000000000dc3'
\set est    '00000000-0000-0000-0000-000000000dc4'

insert into auth.users (id) values (:'owner'), (:'office'), (:'crewa'), (:'est');
insert into profiles (id, role, full_name) values
  (:'owner', 'owner', 'Owner PI'), (:'office', 'office', 'Office PI'), (:'crewa', 'crew', 'Crew Lead PI-A'), (:'est', 'estimator', 'Estimator PI');
insert into crews (id, name, size, blended_hourly_cost) values ('dce00000-0000-0000-0000-00000000000a', 'Crew PI-A', 2, 35);
insert into crew_members (crew_id, profile_id, is_lead) values ('dce00000-0000-0000-0000-00000000000a', :'crewa', true);
insert into app_settings (key, value) values ('schedule.source', '"serviceminder"') on conflict (key) do update set value = excluded.value;

-- ---------------------------------------------------------------------------
-- Bookings (an import, as the CSV or an update makes them) and proposals (as the app sends them)
-- ---------------------------------------------------------------------------
create temp table pi_file (ext text primary key, r jsonb not null);
grant all on pi_file to public;
create function pg_temp.pi_book(p_ext text, p_contact text, p_day int, p_street text) returns void language sql as $$
  insert into pi_file (ext, r) values (p_ext, jsonb_build_object(
    'external_id', p_ext, 'external_contact_id', p_contact, 'service', 'Residential Retrofit', 'kind', 'install',
    'starts_at', to_char(((current_date + p_day)::timestamp + interval '9 hours') at time zone 'America/New_York' at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'duration_minutes', 480, 'duration_text', '1 day', 'timeframe', null,
    'customer_name', 'Install Customer ' || p_contact, 'email', null, 'phone', '555-010-08' || right(p_ext, 2),
    'street', p_street, 'street2', null, 'city', 'Testville', 'state', 'PA', 'zip', '19001',
    'parts', '["Fiberglass"]'::jsonb, 'crew_parts', '["Fiberglass"]'::jsonb,
    'agent_name', null, 'additional_agents', '[]'::jsonb, 'assigned_profile_id', null,
    'crew_id', 'dce00000-0000-0000-0000-00000000000a',
    'notes', null, 'flash_message', null, 'constraints_text', null, 'custom_fields', '{}'::jsonb))
  on conflict (ext) do update set r = excluded.r
$$;
create function pg_temp.pi_import() returns jsonb language plpgsql as $$
declare v jsonb;
begin
  set local role service_role;
  select appointments_apply_import(jsonb_build_object('source', 'serviceminder.pitest', 'filename', 'installs.csv',
           'window_start', current_date - 30, 'window_end', current_date + 90, 'tz', 'America/New_York'),
           (select coalesce(jsonb_agg(r order by ext), '[]') from pi_file)) into v;
  return v;
end $$;
create function pg_temp.job_of(p_ext text) returns uuid language sql security definer as $$
  select b.job_id from job_bookings b join appointments a on a.id = b.appointment_id
   where a.external_id = p_ext and a.source = 'serviceminder.pitest'
$$;
create function pg_temp.booking(p_ext text) returns uuid language sql security definer as $$
  select a.id from appointments a where a.external_id = p_ext and a.source = 'serviceminder.pitest'
$$;
create function pg_temp.rows_md5() returns text language sql as $$
  select concat_ws('|',
    (select md5(coalesce(string_agg(row_to_json(q)::text, ',' order by q.id), '')) from quotes q),
    (select md5(coalesce(string_agg(row_to_json(a)::text, ',' order by a.id), '')) from appointments a),
    (select md5(coalesce(string_agg(row_to_json(j)::text, ',' order by j.id), '')) from jobs j),
    (select md5(coalesce(string_agg(row_to_json(b)::text, ',' order by b.appointment_id), '')) from job_bookings b))
$$;
create function pg_temp.ln(p_no int, p_part text, p_total numeric, p_desc text default null) returns jsonb language sql as $$
  select jsonb_build_object('line_no', p_no, 'line_id', 960000 + p_no, 'part_name', p_part, 'description', p_desc, 'notes', null,
    'quantity', 1, 'unit_price', p_total, 'discount', 0, 'line_total', p_total, 'line_tax', 0, 'taxable', false, 'internal', false,
    'option_id', null, 'option_name', null, 'option_selected', null, 'counted', true, 'raw', jsonb_build_object('Id', 960000 + p_no))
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
-- A proposal: accepted on p_accepted (null: open), written on p_date (default: 5 days before it, or today).
create function pg_temp.pr(p_id bigint, p_contact text, p_accepted date, p_street text, p_lines jsonb, p_extra jsonb default '{}', p_date date default null)
returns jsonb language sql as $$
  select jsonb_build_object('id', p_id, 'contact_id', p_contact, 'customer_name', 'Install Customer ' || p_contact,
    'street', p_street, 'street2', null, 'city', 'Testville', 'state', 'PA', 'zip', '19001',
    'proposal_date', coalesce(p_date, coalesce(p_accepted, current_date) - 5), 'status', case when p_accepted is null then 'Open' else 'Accepted' end,
    'accepted_on', p_accepted, 'is_open', p_accepted is null, 'title', 'Proposal ' || p_id, 'service_name', 'Residential Retrofit',
    'description', null, 'service_price', 0, 'tax', 0,
    'total', (select coalesce(sum((x->>'line_total')::numeric), 0) from jsonb_array_elements(p_lines) x),
    'change_order_for', null, 'bundle_with', null, 'client_url', 'https://example.com/proposal/' || p_id,
    'head_hash', md5('pi ' || p_id || ' ' || coalesce(p_accepted::text, 'open') || ' ' || coalesce(p_date::text, '') || ' ' || p_extra::text), 'lines', p_lines) || p_extra
$$;
create function pg_temp.one(p_part text, p_total numeric, p_desc text) returns jsonb language sql as $$
  select jsonb_build_array(pg_temp.ln(0, p_part, p_total, p_desc))
$$;
-- Saved as the update that holds the lock saves them (and links them).
create function pg_temp.apply(p jsonb) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  set local role service_role;
  select serviceminder_proposals_apply(current_setting('pi.run')::uuid, p, '{}') into v;
  return v;
end $$;
-- A job's links ("96001:sold:koala,...") and its sold price.
create function pg_temp.links(p_ext text) returns text language sql as $$
  select coalesce(string_agg(proposal_id || ':' || state || ':' || set_by, ',' order by proposal_id), '(none)')
    from serviceminder_job_proposals where job_id = pg_temp.job_of(p_ext)
$$;
create function pg_temp.sold_total(p_ext text) returns numeric language sql as $$
  select sum(p.total) from serviceminder_job_sold_base b join serviceminder_proposals p on p.id = b.proposal_id
   where b.job_id = pg_temp.job_of(p_ext) and b.in_total
$$;
-- What the crew reads of a job, signed in as the crew's lead.
create function pg_temp.crew_scope(p_ext text) returns text language plpgsql as $$
declare v text;
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000dc3', true);
  set local role authenticated;
  select coalesce(string_agg(part || ' ' || coalesce(description, ''), ' | ' order by sort, proposal_id, line_no), '(none)') into v
    from crew_serviceminder_scope_view where job_id = pg_temp.job_of(p_ext);
  reset role;
  return v;
end $$;
-- The office's choice, signed in as the office.
-- (p_install: the booking of the install it is for, on a job made of two.)
create function pg_temp.choose(p_ext text, p_proposal bigint, p_state text default 'sold', p_move boolean default false, p_install text default null) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000dc2', true);
  set local role authenticated;
  select serviceminder_job_choice(pg_temp.job_of(p_ext), p_proposal, p_state, p_move, pg_temp.booking(p_install)) into v;
  reset role;
  return v;
end $$;
-- The office splits a booking off its job (Split).
create function pg_temp.split(p_ext text) returns uuid language plpgsql as $$
declare v uuid;
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000dc2', true);
  set local role authenticated;
  select split_job_booking(pg_temp.job_of(p_ext), pg_temp.booking(p_ext)) into v;
  reset role;
  return v;
end $$;
create function pg_temp.counted_once() returns boolean language sql as $$
  select not exists (select proposal_id from serviceminder_job_sold_base where in_total group by proposal_id having count(*) > 1)
$$;

-- The bookings.
select pg_temp.pi_book('9601', 'PI-901', 10, '40 Made Up Lane');   -- A: a two-day install (days 10 and 11) ...
select pg_temp.pi_book('9602', 'PI-901', 11, '40 Made Up Lane');
select pg_temp.pi_book('9603', 'PI-901', 40, '40 Made Up Lane');   -- A: ... and the customer's next install
select pg_temp.pi_book('9611', 'PI-902', 15, '42 Made Up Lane');   -- B: a two-day install, the office chooses
select pg_temp.pi_book('9612', 'PI-902', 16, '42 Made Up Lane');
select pg_temp.pi_book('9621', 'PI-903', 20, '44 Made Up Lane');   -- C: a two-day install, not this job, then Split
select pg_temp.pi_book('9622', 'PI-903', 21, '44 Made Up Lane');
select pg_temp.pi_book('9631', 'PI-904', 10, '46 Made Up Lane');   -- D: the crawl space install ...
select pg_temp.pi_book('9632', 'PI-904', 25, '46 Made Up Lane');   -- D: ... and the attic install, later one job
select pg_temp.pi_book('9641', 'PI-905', 30, '48 Made Up Lane');   -- E: an install ServiceMinder cancels
select pg_temp.pi_import() is not null as imported \gset
do $$ begin
  assert pg_temp.job_of('9601') = pg_temp.job_of('9602') and pg_temp.job_of('9611') = pg_temp.job_of('9612')
     and pg_temp.job_of('9621') = pg_temp.job_of('9622'), 'each two-day install is one job';
  assert pg_temp.job_of('9601') <> pg_temp.job_of('9603') and pg_temp.job_of('9631') <> pg_temp.job_of('9632'), 'the other installs are jobs of their own';
end $$;

-- An update holds the lock (as the server's claim takes it).
update appointment_sync_state
   set connected = true, auto_sync = true, running_since = null, run_id = null, last_status = null, last_finished_at = null,
       last_success_at = null, last_error_kind = null, failures = 0
 where source = 'serviceminder';
set role service_role;
select appointment_sync_claim('now', 0, 0, 300) as run \gset
reset role;
select set_config('pi.run', :'run', false);

select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(96001, 'PI-901', current_date - 10, '40 Made Up Lane', pg_temp.sample(), '{"title": "Attic"}'),
  pg_temp.pr(96002, 'PI-901', null, '40 Made Up Lane', pg_temp.one('Spray Foam Walls', 2200.00, 'Garage walls 300SQFT'), '{"title": "Garage walls"}'),
  pg_temp.pr(96011, 'PI-902', current_date - 10, '42 Made Up Lane', pg_temp.one('Fiberglass', 2700.00, 'Attic 1050SQFT'), '{"title": "Attic"}'),
  pg_temp.pr(96012, 'PI-902', current_date - 8, '42 Made Up Lane', pg_temp.one('Cellulose', 3100.00, 'Attic cellulose 1050SQFT'), '{"title": "Attic: cellulose"}'),
  pg_temp.pr(96021, 'PI-903', current_date - 5, '44 Made Up Lane', pg_temp.one('Fiberglass', 1900.00, 'Attic 800SQFT'), '{"title": "Attic"}'),
  pg_temp.pr(96031, 'PI-904', current_date - 8, '46 Made Up Lane', pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT'), '{"title": "Crawl space"}'),
  pg_temp.pr(96032, 'PI-904', null, '46 Made Up Lane', pg_temp.one('Fiberglass', 2700.00, 'Attic 1050SQFT'), '{"title": "Attic"}', current_date - 6),
  pg_temp.pr(96041, 'PI-905', current_date - 3, '48 Made Up Lane', pg_temp.one('Batts', 500.00, 'Garage ceiling 300SQFT'), '{"title": "Garage ceiling"}'))) as first \gset
do $$ begin
  assert pg_temp.links('9601') = '96001:sold:koala' and pg_temp.sold_total('9601') = 4510.00 and pg_temp.links('9603') = '(none)',
    'A: the attic sold on the two-day install, 4,510.00: ' || pg_temp.links('9601') || ' / ' || pg_temp.links('9603');
  assert (select booking_id from serviceminder_proposal_links where proposal_id = 96001) = pg_temp.booking('9601'), 'kept on its first day''s booking';
  assert pg_temp.links('9611') = '96011:possible:koala,96012:possible:koala', 'B: two accepted, both possible: ' || pg_temp.links('9611');
  assert pg_temp.links('9621') = '96021:sold:koala', 'C: sold: ' || pg_temp.links('9621');
  assert pg_temp.links('9631') = '96031:sold:koala' and pg_temp.links('9632') = '(none)', 'D: the crawl space sold, the attic still open: ' || pg_temp.links('9631');
  assert pg_temp.links('9641') = '96041:sold:koala', 'E: sold: ' || pg_temp.links('9641');
end $$;

-- ---------------------------------------------------------------------------
-- A. ServiceMinder moves the two-day install past the customer's next one and cancels its first day:
--    the sale stays on the job (by the rules alone, the next install, now first, would take it)
-- ---------------------------------------------------------------------------
select set_config('pi.ja', pg_temp.job_of('9602')::text, false);
delete from pi_file where ext = '9601';
select pg_temp.pi_book('9602', 'PI-901', 61, '40 Made Up Lane');
select pg_temp.pi_import() is not null as moved_a \gset
select set_config('pi.rows', pg_temp.rows_md5(), false);
select pg_temp.apply('[]') as a1 \gset
do $$ begin
  assert pg_temp.job_of('9602') = current_setting('pi.ja')::uuid, 'the same job, its first day cancelled, its second 61 days out';
  assert pg_temp.links('9602') = '96001:sold:koala' and pg_temp.sold_total('9602') = 4510.00,
    'the job keeps its sale: ' || pg_temp.links('9602');
  assert (select booking_id from serviceminder_proposal_links where proposal_id = 96001) = pg_temp.booking('9602'), 'now kept on the day still booked';
  assert pg_temp.links('9603') = '(none)' and pg_temp.crew_scope('9603') = '(none)',
    'the customer''s next install does not take it, nor send its crew to the attic: ' || pg_temp.links('9603');
  assert pg_temp.rows_md5() = current_setting('pi.rows'), 'no quote, appointment, job or booking changed by the proposals';
end $$;

-- ---------------------------------------------------------------------------
-- B. The office chooses on a two-day install; ServiceMinder cancels the first day and books it again
--    (a new appointment): the choice stays on the job
-- ---------------------------------------------------------------------------
select pg_temp.choose('9611', 96012) as b1 \gset
select set_config('pi.jb', pg_temp.job_of('9611')::text, false);
delete from pi_file where ext = '9611';
select pg_temp.pi_book('9613', 'PI-902', 15, '42 Made Up Lane');
select pg_temp.pi_import() is not null as rebooked_b \gset
select set_config('pi.rows', pg_temp.rows_md5(), false);
select pg_temp.apply('[]') as b2 \gset
do $$ begin
  assert pg_temp.job_of('9613') = current_setting('pi.jb')::uuid and pg_temp.job_of('9612') = current_setting('pi.jb')::uuid,
    'the day booked again is on the same job';
  assert pg_temp.links('9612') = '96012:sold:office' and pg_temp.sold_total('9612') = 3100.00,
    'the office''s choice stays, and nothing is asked again: ' || pg_temp.links('9612');
  assert pg_temp.crew_scope('9612') = 'Cellulose Attic cellulose 1050SQFT', 'the crew sees the chosen scope: ' || pg_temp.crew_scope('9612');
  assert pg_temp.rows_md5() = current_setting('pi.rows'), 'no quote, appointment, job or booking changed by the proposals';
end $$;

-- ---------------------------------------------------------------------------
-- C. "Not this job" on a two-day install holds for both parts once the office splits one off
-- ---------------------------------------------------------------------------
select pg_temp.choose('9621', 96021, 'not_this_job') as c1 \gset
do $$ begin
  assert pg_temp.links('9621') = '96021:not_this_job:office' and pg_temp.sold_total('9621') is null, 'not this job: ' || pg_temp.links('9621');
end $$;
select pg_temp.split('9622') is not null as split_c \gset
select set_config('pi.rows', pg_temp.rows_md5(), false);
select pg_temp.apply('[]') as c2 \gset
do $$ begin
  assert pg_temp.job_of('9621') <> pg_temp.job_of('9622'), 'two jobs now';
  assert pg_temp.links('9621') = '96021:not_this_job:office' and pg_temp.links('9622') = '96021:not_this_job:office',
    'each part keeps the office''s word, and Koala sells it on neither: ' || pg_temp.links('9621') || ' / ' || pg_temp.links('9622');
  assert pg_temp.crew_scope('9621') = '(none)' and pg_temp.crew_scope('9622') = '(none)', 'no scope on either';
  assert pg_temp.rows_md5() = current_setting('pi.rows'), 'no quote, appointment, job or booking changed by the proposals';
end $$;

-- ---------------------------------------------------------------------------
-- D. Two installs made one, only one with a sale: the office's choice for the other is added beside
--    it, and each goes with its own install when the office splits them again
-- ---------------------------------------------------------------------------
select pg_temp.pi_book('9632', 'PI-904', 11, '46 Made Up Lane');
select pg_temp.pi_import() is not null as merged_d \gset
-- The attic is accepted more than 3 days after the attic install's day (too late for Koala to sell it
-- there by itself: each install of the one job is worked out by its own day).
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(96032, 'PI-904', current_date + 20, '46 Made Up Lane', pg_temp.one('Fiberglass', 2700.00, 'Attic 1050SQFT'), '{"title": "Attic"}', current_date - 6))) as d1 \gset
do $$ begin
  assert pg_temp.job_of('9631') = pg_temp.job_of('9632'), 'one job';
  assert pg_temp.links('9631') = '96031:sold:koala' and pg_temp.sold_total('9631') = 1200.00, 'the crawl space sale only: ' || pg_temp.links('9631');
end $$;
-- On a job made of two the office says which install the proposal is for (never a guess).
do $$ begin
  begin
    perform pg_temp.choose('9631', 96032);
    assert false, 'a proposal was put on a job made of two without saying which install';
  exception when invalid_parameter_value then null;
  end;
end $$;
select pg_temp.choose('9631', 96032, 'sold', false, '9632') as d2 \gset
select pg_temp.apply('[]') as d3 \gset
do $$ begin
  assert pg_temp.links('9631') = '96031:sold:koala,96032:sold:office' and pg_temp.sold_total('9631') = 3900.00,
    'the attic added beside the crawl space, after the next update too: ' || pg_temp.links('9631');
  assert (select booking_id from serviceminder_proposal_links where proposal_id = 96032 and state = 'sold') = pg_temp.booking('9632'),
    'kept on the attic install''s booking (the install the office named)';
end $$;
select pg_temp.split('9632') is not null as split_d \gset
select set_config('pi.rows', pg_temp.rows_md5(), false);
select pg_temp.apply('[]') as d4 \gset
do $$ begin
  assert pg_temp.job_of('9631') <> pg_temp.job_of('9632'), 'two jobs again';
  assert pg_temp.links('9631') = '96031:sold:koala' and pg_temp.sold_total('9631') = 1200.00, 'the crawl space job: ' || pg_temp.links('9631');
  assert pg_temp.links('9632') = '96032:sold:office' and pg_temp.sold_total('9632') = 2700.00, 'the attic job: ' || pg_temp.links('9632');
  assert pg_temp.crew_scope('9631') = 'Closed Cell 2" LP Crawl space walls 210SQFT' and pg_temp.crew_scope('9632') = 'Fiberglass Attic 1050SQFT',
    'each crew its own scope: ' || pg_temp.crew_scope('9631') || ' / ' || pg_temp.crew_scope('9632');
  assert pg_temp.counted_once(), 'no proposal counted twice';
  assert pg_temp.rows_md5() = current_setting('pi.rows'), 'no quote, appointment, job or booking changed by the proposals';
end $$;

-- ---------------------------------------------------------------------------
-- E. ServiceMinder cancels an install: its job shows no sale, and nothing is chosen on it
-- ---------------------------------------------------------------------------
select set_config('pi.je', pg_temp.job_of('9641')::text, false);
delete from pi_file where ext = '9641';
select pg_temp.pi_import() is not null as cancelled_e \gset
select pg_temp.apply('[]') as e1 \gset
do $$ begin
  assert (select status from jobs where id = current_setting('pi.je')::uuid) = 'cancelled', 'the job is cancelled';
  assert pg_temp.links('9641') = '(none)' and pg_temp.sold_total('9641') is null, 'no sale on it: ' || pg_temp.links('9641');
  -- (Koala's sale waits on the cancelled booking, on no job, for the install booked again.)
  assert not exists (select 1 from serviceminder_job_proposals where proposal_id = 96041), 'and Koala''s sale is on no job';
  assert (select booking_id from serviceminder_proposal_links where proposal_id = 96041 and state = 'sold') = pg_temp.booking('9641'),
    'it waits on the cancelled booking';
  begin
    perform pg_temp.choose('9641', 96041);
    assert false, 'a proposal was chosen on a job ServiceMinder cancelled';
  exception when sqlstate '55000' then null;
  end;
end $$;

-- ---------------------------------------------------------------------------
-- F. Signed-in users never read the links themselves; the owner and the office read them by job
-- ---------------------------------------------------------------------------
set role authenticated;
select set_config('request.jwt.claim.sub', :'office', false);
do $$ begin
  begin perform 1 from serviceminder_proposal_links; assert false, 'the office read the links table';
  exception when insufficient_privilege then null; end;
  begin perform 1 from serviceminder_job_links; assert false, 'the office read the private links view';
  exception when insufficient_privilege then null; end;
  assert (select count(*) from serviceminder_job_proposals where proposal_id between 96000 and 96099) = 6, 'the office reads the links by job';
end $$;
select set_config('request.jwt.claim.sub', :'crewa', false);
do $$ begin
  assert (select count(*) from serviceminder_job_proposals) = 0, 'a crew reads none';
end $$;
select set_config('request.jwt.claim.sub', :'est', false);
do $$ begin
  assert (select count(*) from serviceminder_job_proposals) = 0, 'an estimator reads none';
end $$;
reset role;
select set_config('request.jwt.claim.sub', '', false);

-- The update finishes (frees the lock) as the server does.
set role service_role;
select appointment_sync_finish(:'run', '{"status": "ok", "via": "download", "complete": true, "counts": {}}') as done \gset
reset role;
delete from app_settings where key = 'schedule.source';
\echo '  ok'

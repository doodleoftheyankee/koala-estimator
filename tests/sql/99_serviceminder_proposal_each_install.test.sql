-- ServiceMinder proposals and booked jobs (20261207000001_serviceminder_proposals.sql): each install
-- keeps its own sale, on a job made of two too. The cases an eighth review found:
--   * on a job made of two, every link of an install sits on that install's own booking: a cancelled
--     day of one install hands its sale (and the office's choices) to the same install's next day,
--     never by date order; the other install's day never takes it, also when the other install has
--     no sale yet;
--   * a day the office split off is its own install: a cancelled install's sale never goes onto it,
--     and it takes its own accepted proposal (never one the office passed over for the first day);
--   * a job made of two is worked out install by install: a new open quote never drops a sale, the
--     office's choice for one install never drops the other install's proposal, which it then takes
--     by itself;
--   * the same data again changes nothing, whatever the order the updates saw it: a sale Koala made
--     stays when a newer quote is only written (open), on a scheduled, started or completed job;
--   * an office choice ServiceMinder deleted, or the customer declined, is listed, never counted or
--     sent to a crew, and the job's other accepted proposals are offered beside it;
--   * the install booked again is one booked after the sale or the choice was made: the customer's
--     other install, booked before, keeps its own sale, and never takes the office's "not this job".
-- Made-up customers, streets and 555 numbers; the owner's sample numbers (4,510.00). No quote,
-- appointment, job or booking changes from the proposals (md5 of every row). Every id here is new:
-- bookings 99xx on a source of their own (serviceminder.pztest), customers PZ-2xx, proposals 990xx-991xx.

\set owner  '00000000-0000-0000-0000-000000000df1'
\set office '00000000-0000-0000-0000-000000000df2'
\set crewa  '00000000-0000-0000-0000-000000000df3'

insert into auth.users (id) values (:'owner'), (:'office'), (:'crewa');
insert into profiles (id, role, full_name) values
  (:'owner', 'owner', 'Owner PZ'), (:'office', 'office', 'Office PZ'), (:'crewa', 'crew', 'Crew Lead PZ-A');
insert into crews (id, name, size, blended_hourly_cost) values ('dfe00000-0000-0000-0000-00000000000a', 'Crew PZ-A', 2, 35);
insert into crew_members (crew_id, profile_id, is_lead) values ('dfe00000-0000-0000-0000-00000000000a', :'crewa', true);
insert into app_settings (key, value) values ('schedule.source', '"serviceminder"') on conflict (key) do update set value = excluded.value;

-- ---------------------------------------------------------------------------
-- Bookings (an import, as the CSV or an update makes them) and proposals (as the app sends them)
-- ---------------------------------------------------------------------------
create temp table pz_file (ext text primary key, r jsonb not null);
grant all on pz_file to public;
create function pg_temp.pz_book(p_ext text, p_contact text, p_day int, p_street text) returns void language sql as $$
  insert into pz_file (ext, r) values (p_ext, jsonb_build_object(
    'external_id', p_ext, 'external_contact_id', p_contact, 'service', 'Residential Retrofit', 'kind', 'install',
    'starts_at', to_char(((current_date + p_day)::timestamp + interval '9 hours') at time zone 'America/New_York' at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'duration_minutes', 480, 'duration_text', '1 day', 'timeframe', null,
    'customer_name', 'Install Customer ' || p_contact, 'email', null, 'phone', '555-010-08' || right(p_ext, 2),
    'street', p_street, 'street2', null, 'city', 'Testville', 'state', 'PA', 'zip', '19001',
    'parts', '["Fiberglass"]'::jsonb, 'crew_parts', '["Fiberglass"]'::jsonb,
    'agent_name', null, 'additional_agents', '[]'::jsonb, 'assigned_profile_id', null,
    'crew_id', 'dfe00000-0000-0000-0000-00000000000a',
    'notes', null, 'flash_message', null, 'constraints_text', null, 'custom_fields', '{}'::jsonb))
  on conflict (ext) do update set r = excluded.r
$$;
-- An update's appointments: every booking in the file (one left out is cancelled).
create function pg_temp.pz_import() returns jsonb language plpgsql as $$
declare v jsonb;
begin
  set local role service_role;
  select appointments_apply_import(jsonb_build_object('source', 'serviceminder.pztest', 'filename', 'installs.csv',
           'window_start', current_date - 30, 'window_end', current_date + 240, 'tz', 'America/New_York'),
           (select coalesce(jsonb_agg(r order by ext), '[]') from pz_file)) into v;
  return v;
end $$;
create function pg_temp.job_of(p_ext text) returns uuid language sql security definer as $$
  select b.job_id from job_bookings b join appointments a on a.id = b.appointment_id
   where a.external_id = p_ext and a.source = 'serviceminder.pztest'
$$;
create function pg_temp.booking(p_ext text) returns uuid language sql security definer as $$
  select a.id from appointments a where a.external_id = p_ext and a.source = 'serviceminder.pztest'
$$;
create function pg_temp.rows_md5() returns text language sql as $$
  select concat_ws('|',
    (select md5(coalesce(string_agg(row_to_json(q)::text, ',' order by q.id), '')) from quotes q),
    (select md5(coalesce(string_agg(row_to_json(a)::text, ',' order by a.id), '')) from appointments a),
    (select md5(coalesce(string_agg(row_to_json(j)::text, ',' order by j.id), '')) from jobs j),
    (select md5(coalesce(string_agg(row_to_json(b)::text, ',' order by b.appointment_id), '')) from job_bookings b))
$$;
create function pg_temp.ln(p_no int, p_part text, p_total numeric, p_desc text default null) returns jsonb language sql as $$
  select jsonb_build_object('line_no', p_no, 'line_id', 990000 + p_no, 'part_name', p_part, 'description', p_desc, 'notes', null,
    'quantity', 1, 'unit_price', p_total, 'discount', 0, 'line_total', p_total, 'line_tax', 0, 'taxable', false, 'internal', false,
    'option_id', null, 'option_name', null, 'option_selected', null, 'counted', true, 'raw', jsonb_build_object('Id', 990000 + p_no))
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
  select jsonb_build_object('id', p_id, 'contact_id', p_contact, 'customer_name', 'Install Customer ' || p_contact,
    'street', p_street, 'street2', null, 'city', 'Testville', 'state', 'PA', 'zip', '19001',
    'proposal_date', coalesce(p_date, coalesce(p_accepted, current_date) - 5), 'status', case when p_accepted is null then 'Open' else 'Accepted' end,
    'accepted_on', p_accepted, 'is_open', p_accepted is null, 'title', 'Proposal ' || p_id, 'service_name', 'Residential Retrofit',
    'description', null, 'service_price', 0, 'tax', 0,
    'total', (select coalesce(sum((x->>'line_total')::numeric), 0) from jsonb_array_elements(p_lines) x),
    'change_order_for', null, 'bundle_with', null, 'client_url', 'https://example.com/proposal/' || p_id,
    'head_hash', md5('pz ' || p_id || ' ' || p_contact || ' ' || coalesce(p_accepted::text, 'open') || ' ' || coalesce(p_date::text, '') || ' ' || p_street || ' ' || p_extra::text),
    'lines', p_lines) || p_extra
$$;
-- Saved as the update that holds the lock saves them (and links them).
create function pg_temp.apply(p jsonb, p_meta jsonb default '{}') returns jsonb language plpgsql as $$
declare v jsonb;
begin
  set local role service_role;
  select serviceminder_proposals_apply(current_setting('pz.run')::uuid, p, p_meta) into v;
  return v;
end $$;
-- Every proposal Koala has but these, as a list sends them again unchanged (no lines): what the rest
-- of a complete full read carries.
create function pg_temp.listed_all(p_except bigint[]) returns jsonb language sql as $$
  select coalesce(jsonb_agg((to_jsonb(p) - 'lines_read' - 'lines_hash' - 'details_at' - 'first_seen_at' - 'updated_at' - 'seen_at'
                                         - 'details_refusals' - 'details_refused_at' - 'gone_at')
                            || jsonb_build_object('client_url', u.client_url, 'lines', null) order by p.id), '[]')
    from serviceminder_proposals p left join serviceminder_proposal_urls u on u.proposal_id = p.id
   where not (p.id = any (p_except))
$$;
-- A job's links ("99011:sold:koala,...") and its sold price.
create function pg_temp.links(p_ext text) returns text language sql as $$
  select coalesce(string_agg(proposal_id || ':' || state || ':' || set_by, ',' order by proposal_id), '(none)')
    from serviceminder_job_proposals where job_id = pg_temp.job_of(p_ext)
$$;
create function pg_temp.sold_total(p_ext text) returns numeric language sql as $$
  select sum(p.total) from serviceminder_job_sold_base b join serviceminder_proposals p on p.id = b.proposal_id
   where b.job_id = pg_temp.job_of(p_ext) and b.in_total
$$;
-- What the owner reads of a job's sale (the Jobs list and the job page).
create function pg_temp.owner_sold(p_ext text) returns text language plpgsql as $$
declare v text;
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000df1', true);
  set local role authenticated;
  select coalesce(string_agg(proposal_id || ':' || role || ':' || in_total, ',' order by proposal_id), '(none)') into v
    from serviceminder_job_sold where job_id = pg_temp.job_of(p_ext);
  reset role;
  return v;
end $$;
-- What the crew reads of a job, signed in as its lead.
create function pg_temp.crew_scope(p_ext text) returns text language plpgsql as $$
declare v text;
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000df3', true);
  set local role authenticated;
  select coalesce(string_agg(part || ' ' || coalesce(description, ''), ' | ' order by sort, proposal_id, line_no), '(none)') into v
    from crew_serviceminder_scope_view where job_id = pg_temp.job_of(p_ext);
  reset role;
  return v;
end $$;
-- The office's choice, signed in as the office (on a job made of two: which install, by one of its days).
create function pg_temp.choose(p_ext text, p_proposal bigint, p_state text default 'sold', p_day_ext text default null) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000df2', true);
  set local role authenticated;
  select serviceminder_job_choice(pg_temp.job_of(p_ext), p_proposal, p_state, false, pg_temp.booking(p_day_ext)) into v;
  reset role;
  return v;
end $$;
-- The office's Split: the booking becomes a job of its own.
create function pg_temp.split(p_ext text) returns uuid language plpgsql as $$
declare v uuid;
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000df2', true);
  set local role authenticated;
  select split_job_booking(pg_temp.job_of(p_ext), pg_temp.booking(p_ext)) into v;
  reset role;
  return v;
end $$;
-- The crew taps Start (and Complete).
create function pg_temp.crew(p_ext text, p_complete boolean) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000df3', true);
  set local role authenticated;
  perform crew_set_job_status(pg_temp.job_of(p_ext), 'in_progress');
  if p_complete then perform crew_set_job_status(pg_temp.job_of(p_ext), 'completed'); end if;
  reset role;
end $$;
create function pg_temp.counted_once() returns boolean language sql as $$
  select not exists (select proposal_id from serviceminder_job_sold_base where in_total group by proposal_id having count(*) > 1)
$$;

-- The bookings: each install a booked job of its own (two days of one install: one job).
select pg_temp.pz_book('9901', 'PZ-201', 10, '10 Mock Street');   -- A: the attic, two days ...
select pg_temp.pz_book('9902', 'PZ-201', 11, '10 Mock Street');
select pg_temp.pz_book('9903', 'PZ-201', 30, '10 Mock Street');   -- A: ... and the crawl space, moved next to it
select pg_temp.pz_book('9904', 'PZ-202', 10, '12 Mock Street');   -- A: the same, the attic's second day cancelled
select pg_temp.pz_book('9905', 'PZ-202', 11, '12 Mock Street');
select pg_temp.pz_book('9906', 'PZ-202', 30, '12 Mock Street');
select pg_temp.pz_book('9907', 'PZ-203', 10, '14 Mock Street');   -- A: the attic on days 10 and 12, the crawl space moved to 11
select pg_temp.pz_book('9908', 'PZ-203', 12, '14 Mock Street');
select pg_temp.pz_book('9909', 'PZ-203', 30, '14 Mock Street');
select pg_temp.pz_book('9911', 'PZ-204', 10, '16 Mock Street');   -- B: the attic (its proposal still open) ...
select pg_temp.pz_book('9912', 'PZ-204', 11, '16 Mock Street');
select pg_temp.pz_book('9913', 'PZ-204', 30, '16 Mock Street');   -- B: ... and the crawl space, moved before it, then cancelled
select pg_temp.pz_book('9921', 'PZ-205', 10, '18 Mock Street');   -- C: the attic and the crawl space, one job, split by the office
select pg_temp.pz_book('9922', 'PZ-205', 15, '18 Mock Street');
select pg_temp.pz_book('9923', 'PZ-205', 16, '18 Mock Street');
select pg_temp.pz_book('9924', 'PZ-206', 10, '20 Mock Street');   -- C: the same, the office confirms the attic
select pg_temp.pz_book('9925', 'PZ-206', 15, '20 Mock Street');
select pg_temp.pz_book('9926', 'PZ-206', 16, '20 Mock Street');
select pg_temp.pz_book('9927', 'PZ-207', 10, '22 Mock Street');   -- C: split and cancelled between two updates
select pg_temp.pz_book('9928', 'PZ-207', 15, '22 Mock Street');
select pg_temp.pz_book('9931', 'PZ-208', 10, '24 Mock Street');   -- D: two installs made one, each with a sale ...
select pg_temp.pz_book('9932', 'PZ-208', 11, '24 Mock Street');
select pg_temp.pz_book('9933', 'PZ-208', 30, '24 Mock Street');
select pg_temp.pz_book('9941', 'PZ-209', 10, '26 Mock Street');   -- D: two installs, each with a sale, a new open quote
select pg_temp.pz_book('9942', 'PZ-209', 30, '26 Mock Street');
select pg_temp.pz_book('9951', 'PZ-210', 10, '28 Mock Street');   -- D: the attic sold, the crawl space still to sign, made one
select pg_temp.pz_book('9952', 'PZ-210', 30, '28 Mock Street');
select pg_temp.pz_book('9961', 'PZ-211', 10, '30 Mock Street');   -- E: the office's choice deleted in ServiceMinder
select pg_temp.pz_book('9962', 'PZ-212', 10, '32 Mock Street');   -- E: the office's choice declined
select pg_temp.pz_book('9971', 'PZ-213', 10, '34 Mock Street');   -- F: the office chose on the first install; the second booked before
select pg_temp.pz_book('9973', 'PZ-214', 10, '36 Mock Street');   -- F: the same with "not this job"
select pg_temp.pz_book('9981', 'PZ-215', -2, '38 Mock Street');   -- G: completed, then a new open quote
select pg_temp.pz_book('9982', 'PZ-216', -1, '40 Mock Street');   -- G: in progress (two days), then a new open quote
select pg_temp.pz_book('9983', 'PZ-216', 0, '40 Mock Street');
select pg_temp.pz_import() is not null as imported \gset
do $$ begin
  assert pg_temp.job_of('9901') = pg_temp.job_of('9902') and pg_temp.job_of('9901') <> pg_temp.job_of('9903'), 'A: the attic is one job, the crawl space another';
  assert pg_temp.job_of('9907') = pg_temp.job_of('9908') and pg_temp.job_of('9907') <> pg_temp.job_of('9909'), 'A: the attic''s two days (two days apart) are one job';
  assert pg_temp.job_of('9921') = pg_temp.job_of('9922') and pg_temp.job_of('9922') = pg_temp.job_of('9923'), 'C: one job of three days';
  assert pg_temp.job_of('9982') = pg_temp.job_of('9983'), 'G: one two-day job';
end $$;

-- An update holds the lock (as the server's claim takes it).
update appointment_sync_state
   set connected = true, auto_sync = true, running_since = null, run_id = null, last_status = null, last_finished_at = null,
       last_success_at = null, last_error_kind = null, failures = 0
 where source = 'serviceminder';
set role service_role;
select appointment_sync_claim('now', 0, 0, 300) as run \gset
reset role;
select set_config('pz.run', :'run', false);

select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(99011, 'PZ-201', current_date - 20, '10 Mock Street', pg_temp.sample(), '{"title": "Attic"}'),
  pg_temp.pr(99012, 'PZ-201', current_date + 15, '10 Mock Street', pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT'), '{"title": "Crawl space"}', current_date + 14),
  pg_temp.pr(99021, 'PZ-202', current_date - 20, '12 Mock Street', pg_temp.sample(), '{"title": "Attic"}'),
  pg_temp.pr(99022, 'PZ-202', current_date + 15, '12 Mock Street', pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT'), '{"title": "Crawl space"}', current_date + 14),
  pg_temp.pr(99031, 'PZ-203', current_date - 20, '14 Mock Street', pg_temp.sample(), '{"title": "Attic"}'),
  pg_temp.pr(99032, 'PZ-203', current_date + 15, '14 Mock Street', pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT'), '{"title": "Crawl space"}', current_date + 14),
  pg_temp.pr(99041, 'PZ-204', null, '16 Mock Street', pg_temp.sample(), '{"title": "Attic, signed on paper"}', current_date - 30),
  pg_temp.pr(99042, 'PZ-204', current_date + 15, '16 Mock Street', pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT'), '{"title": "Crawl space"}', current_date + 14),
  pg_temp.pr(99051, 'PZ-205', current_date - 20, '18 Mock Street', pg_temp.sample(), '{"title": "Attic"}'),
  pg_temp.pr(99061, 'PZ-206', current_date - 20, '20 Mock Street', pg_temp.sample(), '{"title": "Attic"}'),
  pg_temp.pr(99071, 'PZ-207', current_date - 20, '22 Mock Street', pg_temp.sample(), '{"title": "Attic"}'),
  pg_temp.pr(99081, 'PZ-208', current_date - 20, '24 Mock Street', pg_temp.sample(), '{"title": "Attic"}'),
  pg_temp.pr(99082, 'PZ-208', current_date + 15, '24 Mock Street', pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT'), '{"title": "Crawl space"}', current_date + 14),
  pg_temp.pr(99091, 'PZ-209', current_date - 20, '26 Mock Street', pg_temp.sample(), '{"title": "Attic"}'),
  pg_temp.pr(99092, 'PZ-209', current_date + 15, '26 Mock Street', pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT'), '{"title": "Crawl space"}', current_date + 14),
  pg_temp.pr(99101, 'PZ-210', current_date - 20, '28 Mock Street', pg_temp.sample(), '{"title": "Attic"}'),
  pg_temp.pr(99102, 'PZ-210', null, '28 Mock Street', pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT'), '{"title": "Crawl space"}', current_date - 25),
  pg_temp.pr(99111, 'PZ-211', current_date - 9, '30 Mock Street', pg_temp.sample(), '{"title": "Attic and basement"}'),
  pg_temp.pr(99113, 'PZ-211', current_date - 12, '30 Mock Street', pg_temp.one('Spray Foam Walls', 2200.00, 'Garage walls 300SQFT'), '{"title": "Garage walls"}'),
  pg_temp.pr(99121, 'PZ-212', current_date - 20, '32 Mock Street', pg_temp.sample(), '{"title": "Attic"}'),
  pg_temp.pr(99122, 'PZ-212', current_date - 10, '32 Mock Street', pg_temp.one('Spray Foam Walls', 2200.00, 'Garage walls 300SQFT'), '{"title": "Garage walls"}'),
  pg_temp.pr(99131, 'PZ-213', current_date - 20, '34 Mock Street', pg_temp.sample(), '{"title": "Attic"}'),
  pg_temp.pr(99132, 'PZ-213', current_date - 15, '34 Mock Street', pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT'), '{"title": "Crawl space"}'),
  pg_temp.pr(99141, 'PZ-214', current_date - 20, '36 Mock Street', pg_temp.sample(), '{"title": "Attic"}'),
  pg_temp.pr(99142, 'PZ-214', current_date - 15, '36 Mock Street', pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT'), '{"title": "Crawl space"}'),
  pg_temp.pr(99151, 'PZ-215', current_date - 20, '38 Mock Street', pg_temp.sample(), '{"title": "Attic"}'),
  pg_temp.pr(99161, 'PZ-216', current_date - 20, '40 Mock Street', pg_temp.sample(), '{"title": "Attic"}'))) as first \gset
do $$ begin
  assert pg_temp.links('9901') = '99011:sold:koala' and pg_temp.links('9903') = '99012:sold:koala', 'A: one sale on each install';
  assert pg_temp.links('9904') = '99021:sold:koala' and pg_temp.links('9906') = '99022:sold:koala', 'A: one sale on each install';
  assert pg_temp.links('9907') = '99031:sold:koala' and pg_temp.links('9909') = '99032:sold:koala', 'A: one sale on each install';
  assert pg_temp.links('9911') = '(none)' and pg_temp.links('9913') = '99042:sold:koala', 'B: the crawl space sold, the attic still open';
  assert pg_temp.links('9921') = '99051:sold:koala' and pg_temp.links('9924') = '99061:sold:koala' and pg_temp.links('9927') = '99071:sold:koala', 'C: sold';
  assert pg_temp.links('9931') = '99081:sold:koala' and pg_temp.links('9933') = '99082:sold:koala', 'D: one sale on each install';
  assert pg_temp.links('9941') = '99091:sold:koala' and pg_temp.links('9942') = '99092:sold:koala', 'D: one sale on each install';
  assert pg_temp.links('9951') = '99101:sold:koala' and pg_temp.links('9952') = '(none)', 'D: the attic sold, the crawl space still to sign';
  assert pg_temp.links('9961') = '99111:possible:koala,99113:possible:koala' and pg_temp.links('9962') = '99121:possible:koala,99122:possible:koala',
    'E: two accepted, both possible: ' || pg_temp.links('9961') || ' / ' || pg_temp.links('9962');
  assert pg_temp.links('9971') = '99131:possible:koala,99132:possible:koala' and pg_temp.links('9973') = '99141:possible:koala,99142:possible:koala',
    'F: two accepted, both possible';
  assert pg_temp.links('9981') = '99151:sold:koala' and pg_temp.links('9982') = '99161:sold:koala', 'G: sold';
end $$;

-- ServiceMinder moves the crawl space installs next to the attics (two jobs made one), and books the
-- second installs of F; the office splits C's attic day off its job.
select pg_temp.pz_book('9903', 'PZ-201', 12, '10 Mock Street');
select pg_temp.pz_book('9906', 'PZ-202', 12, '12 Mock Street');
select pg_temp.pz_book('9909', 'PZ-203', 11, '14 Mock Street');
select pg_temp.pz_book('9913', 'PZ-204', 9, '16 Mock Street');
select pg_temp.pz_book('9933', 'PZ-208', 12, '24 Mock Street');
select pg_temp.pz_book('9952', 'PZ-210', 12, '28 Mock Street');
select pg_temp.pz_book('9972', 'PZ-213', 25, '34 Mock Street');
select pg_temp.pz_book('9974', 'PZ-214', 25, '36 Mock Street');
select pg_temp.pz_import() is not null as moved \gset
select pg_temp.split('9921') is not null as split_c \gset
select pg_temp.split('9924') is not null as split_c2 \gset
select set_config('pz.rows', pg_temp.rows_md5(), false);
select pg_temp.apply('[]') as second \gset
do $$ begin
  assert pg_temp.job_of('9901') = pg_temp.job_of('9903') and pg_temp.job_of('9904') = pg_temp.job_of('9906')
     and pg_temp.job_of('9907') = pg_temp.job_of('9909') and pg_temp.job_of('9911') = pg_temp.job_of('9913')
     and pg_temp.job_of('9931') = pg_temp.job_of('9933') and pg_temp.job_of('9951') = pg_temp.job_of('9952'), 'two installs made one job each';
  assert pg_temp.job_of('9921') <> pg_temp.job_of('9922') and pg_temp.job_of('9924') <> pg_temp.job_of('9925'), 'C: the attic days are jobs of their own';
  assert pg_temp.links('9901') = '99011:sold:koala,99012:sold:koala' and pg_temp.sold_total('9901') = 5710.00, 'A: both sales: ' || pg_temp.links('9901');
  assert pg_temp.links('9907') = '99031:sold:koala,99032:sold:koala' and pg_temp.sold_total('9907') = 5710.00, 'A: both sales: ' || pg_temp.links('9907');
  assert pg_temp.links('9911') = '99042:sold:koala' and pg_temp.sold_total('9911') = 1200.00, 'B: the crawl space sale: ' || pg_temp.links('9911');
  assert pg_temp.links('9931') = '99081:sold:koala,99082:sold:koala' and pg_temp.sold_total('9931') = 5710.00, 'D: both sales: ' || pg_temp.links('9931');
  assert pg_temp.links('9951') = '99101:sold:koala' and pg_temp.sold_total('9951') = 4510.00, 'D: the attic''s sale: ' || pg_temp.links('9951');
  assert pg_temp.links('9971') = '99131:possible:koala,99132:possible:koala' and pg_temp.links('9972') = '99131:possible:koala,99132:possible:koala',
    'F: both possible on both installs: ' || pg_temp.links('9971') || ' / ' || pg_temp.links('9972');
  assert pg_temp.rows_md5() = current_setting('pz.rows'), 'no quote, appointment, job or booking changed by the proposals';
end $$;

-- ---------------------------------------------------------------------------
-- A. On a job made of two, each install's links sit on its own booking: a cancelled day hands them to
--    the same install's next day, never by date order
-- ---------------------------------------------------------------------------
-- A garage ceiling add-on for the attic (accepted after the attic's day: never the job's by itself).
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(99013, 'PZ-201', current_date + 20, '10 Mock Street', pg_temp.one('Batts', 500.00, 'Garage ceiling 300SQFT'), '{"title": "Garage ceiling"}', current_date + 18),
  pg_temp.pr(99023, 'PZ-202', current_date + 20, '12 Mock Street', pg_temp.one('Batts', 500.00, 'Garage ceiling 300SQFT'), '{"title": "Garage ceiling"}', current_date + 18))) as a1 \gset
do $$ begin
  assert pg_temp.links('9901') = '99011:sold:koala,99012:sold:koala', 'the add-on is not the job''s by itself: ' || pg_temp.links('9901');
end $$;
-- The office puts it on the attic install, naming the attic's second day: an add-on (accepted after the
-- install's day), so it goes beside Koala's pick there, on the install's first day where every link of
-- the install sits; the crawl space install's sale is untouched.
select pg_temp.choose('9901', 99013, 'sold', '9902') as a2 \gset
select pg_temp.choose('9904', 99023, 'sold', '9905') as a3 \gset
do $$ begin
  assert pg_temp.links('9901') = '99011:sold:koala,99012:sold:koala,99013:sold:office' and pg_temp.sold_total('9901') = 6210.00,
    'the attic, its add-on and the crawl space: ' || pg_temp.links('9901');
  assert (select booking_id from serviceminder_proposal_links where proposal_id = 99013) = pg_temp.booking('9901'), 'kept on the attic install''s first day';
  assert pg_temp.links('9904') = '99021:sold:koala,99022:sold:koala,99023:sold:office' and pg_temp.sold_total('9904') = 6210.00,
    'the same on the second customer''s job: ' || pg_temp.links('9904');
end $$;
-- ServiceMinder cancels the attic's first day (A), the attic's second day (the second customer), and
-- the attic's first day where the crawl space day sits between the attic's two (the third).
delete from pz_file where ext in ('9901', '9905', '9907');
select pg_temp.pz_import() is not null as cancelled_a \gset
select set_config('pz.rows', pg_temp.rows_md5(), false);
select pg_temp.apply('[]') as a6 \gset
select pg_temp.apply('[]') as a7 \gset
do $$ begin
  assert pg_temp.job_of('9902') = pg_temp.job_of('9903'), 'still one job';
  assert pg_temp.links('9902') = '99011:sold:koala,99012:sold:koala,99013:sold:office' and pg_temp.sold_total('9902') = 6210.00,
    'the attic goes on, on its second day, with its sale and its add-on: ' || pg_temp.links('9902') || ' ' || coalesce(pg_temp.sold_total('9902')::text, 'no total');
  assert (select string_agg(proposal_id::text, ',' order by proposal_id) from serviceminder_proposal_links where booking_id = pg_temp.booking('9902')) = '99011,99013',
    'the attic''s links are on its next day';
  assert pg_temp.crew_scope('9902') ~ 'Fiberglass' and pg_temp.crew_scope('9902') ~ 'Garage ceiling' and pg_temp.crew_scope('9902') ~ 'Crawl space walls 210SQFT',
    'its crew sees the attic, the add-on and the crawl space: ' || pg_temp.crew_scope('9902');
  assert pg_temp.links('9904') = '99021:sold:koala,99022:sold:koala,99023:sold:office' and pg_temp.sold_total('9904') = 6210.00,
    'the attic''s second day cancelled: nothing lost: ' || pg_temp.links('9904');
  assert pg_temp.links('9908') = '99031:sold:koala,99032:sold:koala' and pg_temp.sold_total('9908') = 5710.00,
    'the attic''s day 10 cancelled, the crawl space on day 11 between: the attic keeps its sale on day 12: ' || pg_temp.links('9908');
  assert (select booking_id from serviceminder_proposal_links where proposal_id = 99031) = pg_temp.booking('9908'), 'on the attic''s own next day';
  assert (select booking_id from serviceminder_proposal_links where proposal_id = 99032) = pg_temp.booking('9909'), 'the crawl space''s stays on its day';
  assert pg_temp.counted_once(), 'no proposal counted twice';
  assert pg_temp.rows_md5() = current_setting('pz.rows'), 'no quote, appointment, job or booking changed by the proposals';
end $$;

-- ---------------------------------------------------------------------------
-- B. The crawl space install cancelled on a job made of two: its sale never goes onto the attic's
--    days, though the attic has no sale yet
-- ---------------------------------------------------------------------------
delete from pz_file where ext = '9913';
select pg_temp.pz_import() is not null as cancelled_b \gset
select pg_temp.apply('[]') as b1 \gset
select pg_temp.apply('[]') as b2 \gset
do $$ begin
  assert pg_temp.links('9911') = '(none)' and pg_temp.sold_total('9911') is null and pg_temp.crew_scope('9911') = '(none)',
    'the attic job takes nothing of the cancelled crawl space: ' || pg_temp.links('9911') || ' / ' || pg_temp.crew_scope('9911');
  assert not exists (select 1 from serviceminder_job_proposals where proposal_id = 99042), 'the crawl space proposal is on no job while its install is cancelled';
end $$;

-- ---------------------------------------------------------------------------
-- C. A day the office split off is its own install: a cancelled install's sale never goes onto it, and
--    it takes its own proposal (never one the office passed over)
-- ---------------------------------------------------------------------------
select pg_temp.choose('9924', 99061) as c1 \gset
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(99052, 'PZ-205', current_date + 14, '18 Mock Street', pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT'), '{"title": "Crawl space"}', current_date + 12),
  pg_temp.pr(99062, 'PZ-206', current_date + 14, '20 Mock Street', pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT'), '{"title": "Crawl space"}', current_date + 12))) as c2 \gset
do $$ begin
  assert pg_temp.links('9921') = '99051:sold:koala' and pg_temp.links('9922') = '99052:sold:koala' and pg_temp.sold_total('9922') = 1200.00,
    'each job its own sale: ' || pg_temp.links('9921') || ' / ' || pg_temp.links('9922');
  assert pg_temp.links('9924') = '99061:sold:office' and pg_temp.links('9925') = '99062:sold:koala' and pg_temp.sold_total('9925') = 1200.00,
    'the office''s choice on the attic does not stop the crawl space job taking its own: ' || pg_temp.links('9924') || ' / ' || pg_temp.links('9925');
  assert pg_temp.crew_scope('9925') = 'Closed Cell 2" LP Crawl space walls 210SQFT', 'its crew sees the crawl space: ' || pg_temp.crew_scope('9925');
end $$;
-- The attic is called off (C), and another customer's attic day is split off and cancelled before
-- an update reads it.
select pg_temp.split('9927') is not null as split_c3 \gset
delete from pz_file where ext in ('9921', '9927');
select pg_temp.pz_import() is not null as cancelled_c \gset
select set_config('pz.rows', pg_temp.rows_md5(), false);
select pg_temp.apply('[]') as c3 \gset
select pg_temp.apply('[]') as c4 \gset
do $$ begin
  assert pg_temp.links('9922') = '99052:sold:koala' and pg_temp.sold_total('9922') = 1200.00 and pg_temp.crew_scope('9922') = 'Closed Cell 2" LP Crawl space walls 210SQFT',
    'the crawl space job keeps its own sale only: ' || pg_temp.links('9922') || ' / ' || pg_temp.crew_scope('9922');
  assert not exists (select 1 from serviceminder_job_proposals where proposal_id = 99051), 'the cancelled attic''s sale is on no job';
  assert pg_temp.links('9928') !~ 'sold' and pg_temp.sold_total('9928') is null and pg_temp.crew_scope('9928') = '(none)',
    'split off and cancelled before an update: the other day never takes the sale: ' || pg_temp.links('9928');
  assert pg_temp.counted_once(), 'no proposal counted twice';
  assert pg_temp.rows_md5() = current_setting('pz.rows'), 'no quote, appointment, job or booking changed by the proposals';
end $$;

-- ---------------------------------------------------------------------------
-- D. A new open quote never takes a sale away; a job made of two is worked out install by install;
--    the same data again changes nothing
-- ---------------------------------------------------------------------------
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(99083, 'PZ-208', null, '24 Mock Street', pg_temp.one('Spray Foam Walls', 2200.00, 'Basement walls 300SQFT'), '{"title": "Basement walls"}', current_date),
  pg_temp.pr(99093, 'PZ-209', null, '26 Mock Street', pg_temp.one('Spray Foam Walls', 2200.00, 'Basement walls 300SQFT'), '{"title": "Basement walls"}', current_date))) as d1 \gset
do $$ begin
  assert pg_temp.links('9931') = '99081:sold:koala,99082:sold:koala' and pg_temp.sold_total('9931') = 5710.00,
    'made one: a new open quote drops neither sale: ' || pg_temp.links('9931');
  assert pg_temp.links('9941') = '99091:sold:koala' and pg_temp.links('9942') = '99092:sold:koala', 'two jobs: neither sale drops';
end $$;
select pg_temp.apply('[]') as d2 \gset
do $$ begin
  assert pg_temp.links('9931') = '99081:sold:koala,99082:sold:koala' and pg_temp.links('9941') = '99091:sold:koala' and pg_temp.links('9942') = '99092:sold:koala',
    'the same data again: ' || pg_temp.links('9931') || ' / ' || pg_temp.links('9941') || ' / ' || pg_temp.links('9942');
end $$;
select pg_temp.apply('[]') as d3 \gset
do $$ begin
  assert pg_temp.links('9931') = '99081:sold:koala,99082:sold:koala' and pg_temp.sold_total('9931') = 5710.00
     and pg_temp.links('9941') = '99091:sold:koala' and pg_temp.sold_total('9941') = 4510.00
     and pg_temp.links('9942') = '99092:sold:koala' and pg_temp.sold_total('9942') = 1200.00,
    'and a third time: ' || pg_temp.links('9931') || ' / ' || pg_temp.links('9941') || ' / ' || pg_temp.links('9942');
end $$;
-- The crawl space proposal of the job made of two is accepted today: before both installs' days, so
-- Koala cannot tell which is which (both possible). The office says the attic install's is the attic
-- proposal: the crawl space install then takes its own by itself.
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(99102, 'PZ-210', current_date, '28 Mock Street', pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT'), '{"title": "Crawl space"}', current_date - 25))) as d4 \gset
do $$ begin
  assert pg_temp.links('9951') = '99101:possible:koala,99102:possible:koala' and pg_temp.sold_total('9951') is null,
    'both possible, the job asks: ' || pg_temp.links('9951');
end $$;
select pg_temp.choose('9951', 99101, 'sold', '9951') as d5 \gset
select pg_temp.apply('[]') as d6 \gset
do $$ begin
  assert pg_temp.links('9951') = '99101:sold:office,99102:sold:koala' and pg_temp.sold_total('9951') = 5710.00,
    'the crawl space install takes its own beside the office''s choice: ' || pg_temp.links('9951');
  assert (select booking_id from serviceminder_proposal_links where proposal_id = 99102) = pg_temp.booking('9952'), 'kept on the crawl space''s day';
end $$;

-- ---------------------------------------------------------------------------
-- E. The office's choice deleted in ServiceMinder, or declined: listed, never counted or sent to the
--    crew, and the job's other accepted proposals offered beside it
-- ---------------------------------------------------------------------------
select pg_temp.choose('9961', 99111) as e1 \gset
select pg_temp.choose('9962', 99121) as e2 \gset
do $$ begin
  assert pg_temp.links('9961') = '99111:sold:office' and pg_temp.sold_total('9961') = 4510.00, 'chosen: ' || pg_temp.links('9961');
  assert pg_temp.links('9962') = '99121:sold:office' and pg_temp.sold_total('9962') = 4510.00, 'chosen: ' || pg_temp.links('9962');
end $$;
-- The office deletes the attic proposal in ServiceMinder and writes a corrected one, which the customer
-- accepts; a complete full read no longer lists the old one. The other customer declines the attic.
select pg_temp.apply(pg_temp.listed_all(array[99111]::bigint[]) || jsonb_build_array(
  pg_temp.pr(99112, 'PZ-211', current_date - 1, '30 Mock Street', pg_temp.one('Fiberglass', 3100.00, 'Attic 1050SQFT, corrected'), '{"title": "Attic, corrected"}')),
  jsonb_build_object('full_read_since', now())) as e3 \gset
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(99121, 'PZ-212', null, '32 Mock Street', pg_temp.sample(), '{"title": "Attic", "status": "Declined", "is_open": false}', current_date - 25))) as e4 \gset
do $$ begin
  assert (select gone_at is not null from serviceminder_proposals where id = 99111), 'the deleted one is gone';
  assert pg_temp.links('9961') = '99111:sold:office,99112:possible:koala,99113:possible:koala',
    'the office''s old choice listed, the corrected one and the other offered: ' || pg_temp.links('9961');
  assert pg_temp.sold_total('9961') is null and pg_temp.owner_sold('9961') = '99111:sold:false', 'nothing counted: ' || pg_temp.owner_sold('9961');
  assert pg_temp.crew_scope('9961') = '(none)', 'no crew is sent to a deleted proposal: ' || pg_temp.crew_scope('9961');
  assert pg_temp.links('9962') = '99121:sold:office,99122:possible:koala', 'declined: listed, the other offered: ' || pg_temp.links('9962');
  assert pg_temp.sold_total('9962') is null and pg_temp.crew_scope('9962') = '(none)', 'declined: not counted, no crew scope: ' || pg_temp.crew_scope('9962');
end $$;
select pg_temp.choose('9961', 99112) as e5 \gset
do $$ begin
  assert pg_temp.links('9961') = '99111:sold:office,99112:sold:office' and pg_temp.sold_total('9961') = 3100.00,
    'the office chose the corrected one: ' || pg_temp.links('9961');
end $$;

-- ---------------------------------------------------------------------------
-- F. The install booked again is one booked after the sale or the choice: the customer's other
--    install, booked before, keeps its own sale and never takes "not this job"
-- ---------------------------------------------------------------------------
select pg_temp.choose('9971', 99131) as f1 \gset
select pg_temp.choose('9973', 99142, 'not_this_job') as f2 \gset
select pg_temp.apply('[]') as f3 \gset
do $$ begin
  assert pg_temp.links('9971') = '99131:sold:office' and pg_temp.links('9972') = '99132:sold:koala', 'each install its own: ' || pg_temp.links('9972');
  assert pg_temp.links('9973') = '99141:sold:koala,99142:not_this_job:office' and pg_temp.links('9974') = '99142:sold:koala',
    'each install its own: ' || pg_temp.links('9973') || ' / ' || pg_temp.links('9974');
end $$;
-- The customers postpone the first installs: ServiceMinder cancels them (not booked again).
delete from pz_file where ext in ('9971', '9973');
select pg_temp.pz_import() is not null as cancelled_f \gset
select set_config('pz.rows', pg_temp.rows_md5(), false);
select pg_temp.apply('[]') as f4 \gset
select pg_temp.apply('[]') as f5 \gset
do $$ begin
  assert pg_temp.links('9972') = '99132:sold:koala' and pg_temp.sold_total('9972') = 1200.00
     and pg_temp.crew_scope('9972') = 'Closed Cell 2" LP Crawl space walls 210SQFT',
    'the second install keeps its own sale: ' || pg_temp.links('9972') || ' / ' || pg_temp.crew_scope('9972');
  assert pg_temp.links('9974') = '99142:sold:koala' and pg_temp.sold_total('9974') = 1200.00,
    'and never takes the office''s "not this job" about the first: ' || pg_temp.links('9974');
  assert not exists (select 1 from serviceminder_job_proposals where proposal_id in (99131, 99141)), 'the first installs'' proposals wait on no job';
  assert pg_temp.counted_once(), 'no proposal counted twice';
  assert pg_temp.rows_md5() = current_setting('pz.rows'), 'no quote, appointment, job or booking changed by the proposals';
end $$;

-- ---------------------------------------------------------------------------
-- G. A quote written on site (still open) never takes the sale off a completed or started job
-- ---------------------------------------------------------------------------
select pg_temp.crew('9981', true);
select pg_temp.crew('9982', false);
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(99152, 'PZ-215', null, '38 Mock Street', pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT'), '{"title": "Next spring: crawl space"}', current_date),
  pg_temp.pr(99162, 'PZ-216', null, '40 Mock Street', pg_temp.one('Dehumidifier', 1400.00, 'Basement dehumidifier'), '{"title": "Dehumidifier"}', current_date))) as g1 \gset
select pg_temp.apply('[]') as g2 \gset
do $$ begin
  assert (select status from jobs where id = pg_temp.job_of('9981')) = 'completed' and (select status from jobs where id = pg_temp.job_of('9982')) = 'in_progress',
    'one completed, one in progress';
  assert pg_temp.links('9981') = '99151:sold:koala' and pg_temp.sold_total('9981') = 4510.00, 'the completed job keeps its sale: ' || pg_temp.links('9981');
  assert pg_temp.links('9982') = '99161:sold:koala' and pg_temp.sold_total('9982') = 4510.00 and pg_temp.crew_scope('9982') ~ '^Residential Retrofit',
    'the job in progress keeps its sale and its crew its scope: ' || pg_temp.links('9982');
end $$;

-- ---------------------------------------------------------------------------
-- H. A list of changes that carries a proposal again with the same head and no lines (its lines not
--    read this time) keeps its lines and its total: the sold price never goes blank for nothing
-- ---------------------------------------------------------------------------
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(99151, 'PZ-215', current_date - 20, '38 Mock Street', pg_temp.sample(), '{"title": "Attic"}') || '{"lines": null, "total": null}',
  pg_temp.pr(99161, 'PZ-216', current_date - 20, '40 Mock Street', pg_temp.sample(), '{"title": "Attic"}') || '{"lines": null, "total": null, "lines_stale": true}')) as h1 \gset
do $$ begin
  assert (select lines_read and total = 4510.00 from serviceminder_proposals where id = 99151), 'the lines and the total are kept';
  assert (select lines_read and total = 4510.00 from serviceminder_proposals where id = 99161), 'also when an older app says they may have changed';
  assert pg_temp.sold_total('9981') = 4510.00 and pg_temp.sold_total('9982') = 4510.00, 'the sold prices stay';
end $$;

set role service_role;
select appointment_sync_finish(:'run', '{"status": "ok", "via": "download", "complete": true, "counts": {}}') as done \gset
reset role;
delete from app_settings where key = 'schedule.source';
\echo '  ok'

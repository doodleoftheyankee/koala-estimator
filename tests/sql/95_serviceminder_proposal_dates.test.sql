-- ServiceMinder proposals and booked jobs (20261207000001_serviceminder_proposals.sql), the cases a
-- fourth review found:
--   * a proposal Koala sold on a booked job stays on it when ServiceMinder's accepted date moves past
--     the install (accepted again after an edit, or a paper signature entered later): it never moves
--     by itself to the customer's next install, nor sends that install's crew to its work;
--   * a proposal written before an install that has no sale yet, and accepted only after it (a paper
--     signature entered later), is never sold by itself on the customer's next install: possible on
--     both, the office chooses;
--   * a proposal ServiceMinder deleted after its lines were read: a complete full read that no longer
--     lists it (an open one, or one accepted in the read's window) marks it gone. A gone proposal is
--     no candidate, never a newer proposal that holds a job back, no kept link, and not counted as a
--     bundled proposal or a change order. Listed again, it is back.
-- Made-up customers, streets and 555 numbers; the owner's sample numbers (4,510.00). No quote,
-- appointment, job or booking changes from the proposals (md5 of every row). Every id here is new:
-- bookings 95xx on a source of their own (serviceminder.pdtest), customers PD-8xx, proposals 950xx.

\set owner  '00000000-0000-0000-0000-000000000db1'
\set office '00000000-0000-0000-0000-000000000db2'
\set crewa  '00000000-0000-0000-0000-000000000db3'

insert into auth.users (id) values (:'owner'), (:'office'), (:'crewa');
insert into profiles (id, role, full_name) values
  (:'owner', 'owner', 'Owner PD'), (:'office', 'office', 'Office PD'), (:'crewa', 'crew', 'Crew Lead PD-A');
insert into crews (id, name, size, blended_hourly_cost) values ('dbe00000-0000-0000-0000-00000000000a', 'Crew PD-A', 2, 35);
insert into crew_members (crew_id, profile_id, is_lead) values ('dbe00000-0000-0000-0000-00000000000a', :'crewa', true);
insert into app_settings (key, value) values ('schedule.source', '"serviceminder"') on conflict (key) do update set value = excluded.value;

-- ---------------------------------------------------------------------------
-- Bookings (an import, as the CSV or an update makes them) and proposals (as the app sends them)
-- ---------------------------------------------------------------------------
create temp table pd_file (ext text primary key, r jsonb not null);
grant all on pd_file to public;
create function pg_temp.pd_book(p_ext text, p_contact text, p_day int, p_street text) returns void language sql as $$
  insert into pd_file (ext, r) values (p_ext, jsonb_build_object(
    'external_id', p_ext, 'external_contact_id', p_contact, 'service', 'Residential Retrofit', 'kind', 'install',
    'starts_at', to_char(((current_date + p_day)::timestamp + interval '9 hours') at time zone 'America/New_York' at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'duration_minutes', 480, 'duration_text', '1 day', 'timeframe', null,
    'customer_name', 'Dates Customer ' || p_contact, 'email', null, 'phone', '555-010-07' || right(p_ext, 2),
    'street', p_street, 'street2', null, 'city', 'Testville', 'state', 'PA', 'zip', '19001',
    'parts', '["Fiberglass"]'::jsonb, 'crew_parts', '["Fiberglass"]'::jsonb,
    'agent_name', null, 'additional_agents', '[]'::jsonb, 'assigned_profile_id', null,
    'crew_id', 'dbe00000-0000-0000-0000-00000000000a',
    'notes', null, 'flash_message', null, 'constraints_text', null, 'custom_fields', '{}'::jsonb))
  on conflict (ext) do update set r = excluded.r
$$;
create function pg_temp.pd_import() returns jsonb language plpgsql as $$
declare v jsonb;
begin
  set local role service_role;
  select appointments_apply_import(jsonb_build_object('source', 'serviceminder.pdtest', 'filename', 'dates.csv',
           'window_start', current_date - 30, 'window_end', current_date + 90, 'tz', 'America/New_York'),
           (select coalesce(jsonb_agg(r order by ext), '[]') from pd_file)) into v;
  return v;
end $$;
create function pg_temp.job_of(p_ext text) returns uuid language sql security definer as $$
  select b.job_id from job_bookings b join appointments a on a.id = b.appointment_id
   where a.external_id = p_ext and a.source = 'serviceminder.pdtest'
$$;
create function pg_temp.rows_md5() returns text language sql as $$
  select concat_ws('|',
    (select md5(coalesce(string_agg(row_to_json(q)::text, ',' order by q.id), '')) from quotes q),
    (select md5(coalesce(string_agg(row_to_json(a)::text, ',' order by a.id), '')) from appointments a),
    (select md5(coalesce(string_agg(row_to_json(j)::text, ',' order by j.id), '')) from jobs j),
    (select md5(coalesce(string_agg(row_to_json(b)::text, ',' order by b.appointment_id), '')) from job_bookings b))
$$;
create function pg_temp.ln(p_no int, p_part text, p_total numeric, p_desc text default null) returns jsonb language sql as $$
  select jsonb_build_object('line_no', p_no, 'line_id', 950000 + p_no, 'part_name', p_part, 'description', p_desc, 'notes', null,
    'quantity', 1, 'unit_price', p_total, 'discount', 0, 'line_total', p_total, 'line_tax', 0, 'taxable', false, 'internal', false,
    'option_id', null, 'option_name', null, 'option_selected', null, 'counted', true, 'raw', jsonb_build_object('Id', 950000 + p_no))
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
  select jsonb_build_object('id', p_id, 'contact_id', p_contact, 'customer_name', 'Dates Customer ' || p_contact,
    'street', p_street, 'street2', null, 'city', 'Testville', 'state', 'PA', 'zip', '19001',
    'proposal_date', coalesce(p_date, coalesce(p_accepted, current_date) - 5), 'status', case when p_accepted is null then 'Open' else 'Accepted' end,
    'accepted_on', p_accepted, 'is_open', p_accepted is null, 'title', 'Proposal ' || p_id, 'service_name', 'Residential Retrofit',
    'description', null, 'service_price', 0, 'tax', 0,
    'total', case when p_lines is null then null else (select coalesce(sum((x->>'line_total')::numeric), 0) from jsonb_array_elements(p_lines) x) end,
    'change_order_for', null, 'bundle_with', null, 'client_url', 'https://example.com/proposal/' || p_id,
    'head_hash', md5('pd ' || p_id || ' ' || coalesce(p_accepted::text, 'open') || ' ' || coalesce(p_date::text, '') || ' ' || p_extra::text), 'lines', p_lines) || p_extra
$$;
create function pg_temp.one(p_part text, p_total numeric, p_desc text) returns jsonb language sql as $$
  select jsonb_build_array(pg_temp.ln(0, p_part, p_total, p_desc))
$$;
-- Every proposal Koala has but these, as a list sends them again unchanged (no lines): what the rest
-- of a complete full read carries.
create function pg_temp.listed_all(p_except bigint[]) returns jsonb language sql as $$
  select coalesce(jsonb_agg((to_jsonb(p) - 'lines_read' - 'lines_hash' - 'details_at' - 'first_seen_at' - 'updated_at' - 'seen_at'
                                         - 'details_refusals' - 'details_refused_at' - 'gone_at')
                            || jsonb_build_object('client_url', u.client_url, 'lines', null) order by p.id), '[]')
    from serviceminder_proposals p left join serviceminder_proposal_urls u on u.proposal_id = p.id
   where not (p.id = any (p_except))
$$;
-- Saved as the update that holds the lock saves them (and links them).
create function pg_temp.apply(p jsonb, p_meta jsonb default '{}') returns jsonb language plpgsql as $$
declare v jsonb;
begin
  set local role service_role;
  select serviceminder_proposals_apply(current_setting('pd.run')::uuid, p, p_meta) into v;
  return v;
end $$;
-- A complete full read that lists these and every other proposal Koala has but p_missing (started in
-- this transaction: what an earlier one saved was seen before it).
create function pg_temp.full_read(p jsonb, p_missing bigint[]) returns jsonb language plpgsql as $$
declare v_since timestamptz := now();
begin
  return pg_temp.apply(
    pg_temp.listed_all(p_missing || array(select (x->>'id')::bigint from jsonb_array_elements(p) x)) || p,
    jsonb_build_object('full_read_since', v_since, 'window_from', current_date - 180));
end $$;
-- A job's links ("95001:sold:koala,...") and its sold price.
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
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000db3', true);
  set local role authenticated;
  select coalesce(string_agg(part || ' ' || coalesce(description, ''), ' | ' order by sort, proposal_id, line_no), '(none)') into v
    from crew_serviceminder_scope_view where job_id = pg_temp.job_of(p_ext);
  reset role;
  return v;
end $$;
-- The office's choice, signed in as the office.
create function pg_temp.choose(p_ext text, p_proposal bigint, p_state text default 'sold', p_move boolean default false) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000db2', true);
  set local role authenticated;
  select serviceminder_job_choice(pg_temp.job_of(p_ext), p_proposal, p_state, p_move) into v;
  reset role;
  return v;
end $$;
create function pg_temp.counted_once() returns boolean language sql as $$
  select not exists (select proposal_id from serviceminder_job_sold_base where in_total group by proposal_id having count(*) > 1)
$$;

-- The bookings: each install a booked job of its own.
select pg_temp.pd_book('9501', 'PD-801', -10, '80 Invented Way');   -- A: the attic, done ten days ago
select pg_temp.pd_book('9502', 'PD-801', 20, '80 Invented Way');    -- A: the crawl space, in twenty days
select pg_temp.pd_book('9503', 'PD-802', -10, '82 Invented Way');   -- B: the same, paper signature entered late
select pg_temp.pd_book('9504', 'PD-802', 20, '82 Invented Way');
select pg_temp.pd_book('9505', 'PD-803', -10, '84 Invented Way');   -- C: the earlier install has its own sale
select pg_temp.pd_book('9506', 'PD-803', 20, '84 Invented Way');
select pg_temp.pd_book('9507', 'PD-804', 12, '86 Invented Way');    -- D: a proposal deleted and written again
select pg_temp.pd_book('9508', 'PD-805', 14, '88 Invented Way');    -- E: a change order deleted
select pg_temp.pd_import() is not null as imported \gset
do $$ begin
  assert (select count(distinct pg_temp.job_of(ext)) from pd_file) = 8, 'every install is a booked job of its own';
end $$;
select set_config('pd.rows', pg_temp.rows_md5(), false);

-- An update holds the lock (as the server's claim takes it).
update appointment_sync_state
   set connected = true, auto_sync = true, running_since = null, run_id = null, last_status = null, last_finished_at = null,
       last_success_at = null, last_error_kind = null, failures = 0
 where source = 'serviceminder';
set role service_role;
select appointment_sync_claim('now', 0, 0, 300) as run \gset
reset role;
select set_config('pd.run', :'run', false);

-- ---------------------------------------------------------------------------
-- A. The attic proposal, sold on the attic job, is accepted again after the install (after an edit,
--    or a paper signature entered later): it stays on the attic job
-- ---------------------------------------------------------------------------
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(95011, 'PD-801', current_date - 30, '80 Invented Way', pg_temp.sample(), '{"title": "Attic"}'),
  pg_temp.pr(95012, 'PD-801', null, '80 Invented Way', pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT'), '{"title": "Crawl space"}', current_date - 5))) as a1 \gset
do $$ begin
  assert pg_temp.links('9501') = '95011:sold:koala' and pg_temp.sold_total('9501') = 4510.00 and pg_temp.links('9502') = '(none)',
    'the attic proposal sold on the attic job: ' || pg_temp.links('9501') || ' / ' || pg_temp.links('9502');
end $$;
-- Its accepted date in ServiceMinder becomes today: ten days after the install.
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(95011, 'PD-801', current_date, '80 Invented Way', pg_temp.sample(), '{"title": "Attic"}', current_date - 35))) as a2 \gset
do $$ begin
  assert pg_temp.links('9501') = '95011:sold:koala' and pg_temp.sold_total('9501') = 4510.00,
    'the attic job keeps its sale: ' || pg_temp.links('9501') || ' ' || coalesce(pg_temp.sold_total('9501')::text, 'no total');
  assert pg_temp.links('9502') = '(none)' and pg_temp.sold_total('9502') is null,
    'the crawl space job does not take it: ' || pg_temp.links('9502');
  assert pg_temp.crew_scope('9502') = '(none)', 'the crawl space crew is not sent to the attic work: ' || pg_temp.crew_scope('9502');
  assert pg_temp.counted_once(), 'never counted twice';
end $$;
-- And every later update.
select pg_temp.apply('[]') as a3 \gset
do $$ begin
  assert pg_temp.links('9501') = '95011:sold:koala' and pg_temp.links('9502') = '(none)', 'still: ' || pg_temp.links('9501') || ' / ' || pg_temp.links('9502');
end $$;
-- The crawl space proposal is accepted: it is the crawl space job's.
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(95012, 'PD-801', current_date, '80 Invented Way', pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT'), '{"title": "Crawl space"}', current_date - 5))) as a4 \gset
do $$ begin
  assert pg_temp.links('9501') = '95011:sold:koala' and pg_temp.links('9502') = '95012:sold:koala' and pg_temp.sold_total('9502') = 1200.00,
    'each job its own sale: ' || pg_temp.links('9501') || ' / ' || pg_temp.links('9502');
end $$;

-- ---------------------------------------------------------------------------
-- B. The attic proposal was written before the attic install and signed on paper there; the office
--    enters the signature in ServiceMinder ten days later. Koala cannot tell it from a proposal for
--    the crawl space: possible on both, never sold on the crawl space by itself.
-- ---------------------------------------------------------------------------
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(95021, 'PD-802', null, '82 Invented Way', pg_temp.sample(), '{"title": "Attic"}', current_date - 40),
  pg_temp.pr(95022, 'PD-802', null, '82 Invented Way', pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT'), '{"title": "Crawl space"}', current_date - 5))) as b1 \gset
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(95021, 'PD-802', current_date, '82 Invented Way', pg_temp.sample(), '{"title": "Attic"}', current_date - 40))) as b2 \gset
do $$ begin
  assert pg_temp.links('9504') = '95021:possible:koala' and pg_temp.sold_total('9504') is null,
    'not sold on the crawl space job: ' || pg_temp.links('9504') || ' ' || coalesce(pg_temp.sold_total('9504')::text, 'no total');
  assert pg_temp.crew_scope('9504') = '(none)', 'the crawl space crew is not sent to the attic work: ' || pg_temp.crew_scope('9504');
  assert pg_temp.links('9503') = '95021:possible:koala', 'the attic job is asked too: ' || pg_temp.links('9503');
end $$;
-- The office chooses it for the attic job (one tap): the crawl space job is no longer asked.
select pg_temp.choose('9503', 95021) as b3 \gset
do $$ begin
  assert pg_temp.links('9503') = '95021:sold:office' and pg_temp.sold_total('9503') = 4510.00 and pg_temp.links('9504') = '(none)',
    'sold on the attic job: ' || pg_temp.links('9503') || ' / ' || pg_temp.links('9504');
end $$;
-- The crawl space proposal is accepted: Koala sells it on the crawl space job by itself.
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(95022, 'PD-802', current_date, '82 Invented Way', pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT'), '{"title": "Crawl space"}', current_date - 5))) as b4 \gset
do $$ begin
  assert pg_temp.links('9504') = '95022:sold:koala' and pg_temp.sold_total('9504') = 1200.00, 'the crawl space job''s own: ' || pg_temp.links('9504');
end $$;

-- ---------------------------------------------------------------------------
-- C. The same dates, but the earlier install has its own sale: the proposal written before it and
--    accepted after it is the next install's (sold by itself, as before)
-- ---------------------------------------------------------------------------
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(95031, 'PD-803', current_date - 30, '84 Invented Way', pg_temp.one('Fiberglass', 2700.00, 'Attic 1050SQFT'), '{"title": "Attic"}'),
  pg_temp.pr(95032, 'PD-803', null, '84 Invented Way', pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT'), '{"title": "Crawl space"}', current_date - 40))) as c1 \gset
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(95032, 'PD-803', current_date, '84 Invented Way', pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT'), '{"title": "Crawl space"}', current_date - 40))) as c2 \gset
do $$ begin
  assert pg_temp.links('9505') = '95031:sold:koala' and pg_temp.links('9506') = '95032:sold:koala',
    'each install its own sale: ' || pg_temp.links('9505') || ' / ' || pg_temp.links('9506');
  assert pg_temp.rows_md5() = current_setting('pd.rows'), 'no quote, appointment, job or booking changed by the proposals';
end $$;

-- ---------------------------------------------------------------------------
-- D. The office deletes the sold proposal in ServiceMinder (its lines were read) and writes a
--    corrected one, which the customer accepts. The next complete full read no longer lists the
--    first: gone. The job's sale is the new one.
-- ---------------------------------------------------------------------------
select pg_temp.full_read(jsonb_build_array(
  pg_temp.pr(95041, 'PD-804', current_date - 9, '86 Invented Way', pg_temp.sample(), '{"title": "Attic and basement"}')), '{}') as d1 \gset
do $$ begin
  assert pg_temp.links('9507') = '95041:sold:koala' and pg_temp.sold_total('9507') = 4510.00, 'sold: ' || pg_temp.links('9507');
end $$;
select pg_temp.full_read(jsonb_build_array(
  pg_temp.pr(95042, 'PD-804', current_date - 1, '86 Invented Way', pg_temp.one('Fiberglass', 3100.00, 'Attic 1050SQFT, corrected'), '{"title": "Attic, corrected"}')),
  array[95041]::bigint[]) as d2 \gset
select set_config('pd.d2', :'d2', false);
do $$ begin
  assert (select gone_at is not null and lines_read from serviceminder_proposals where id = 95041),
    'the deleted proposal is gone (its lines were read)';
  assert (current_setting('pd.d2')::jsonb -> 'gone_ids') = '[95041]', 'the update is told which one: ' || current_setting('pd.d2');
  assert pg_temp.links('9507') = '95042:sold:koala' and pg_temp.sold_total('9507') = 3100.00,
    'the job''s sale is the corrected proposal, nothing to choose: ' || pg_temp.links('9507') || ' ' || coalesce(pg_temp.sold_total('9507')::text, 'no total');
  assert pg_temp.crew_scope('9507') = 'Fiberglass Attic 1050SQFT, corrected', 'the crew sees the corrected scope: ' || pg_temp.crew_scope('9507');
  assert not exists (select 1 from serviceminder_link_candidates(pg_temp.job_of('9507'), 'PD-804', current_date + 12) c where c.proposal_id = 95041),
    'a gone proposal is no candidate';
end $$;
-- The office cannot have it counted by Koala again by itself; every later full read the same.
select pg_temp.full_read('[]', array[95041]::bigint[]) as d3 \gset
do $$ begin
  assert pg_temp.links('9507') = '95042:sold:koala', 'still the corrected one: ' || pg_temp.links('9507');
end $$;
-- A read of changes only (no full read) never marks anything gone.
select pg_temp.apply('[]', '{}') as d4 \gset
do $$ begin
  assert (select count(*) from serviceminder_proposals where id = 95042 and gone_at is null) = 1, 'the listed one is not gone';
end $$;
-- ServiceMinder lists the first one again: it is back (not gone).
select pg_temp.full_read(jsonb_build_array(
  pg_temp.pr(95041, 'PD-804', current_date - 9, '86 Invented Way', pg_temp.sample(), '{"title": "Attic and basement"}')), '{}') as d5 \gset
do $$ begin
  assert (select gone_at is null from serviceminder_proposals where id = 95041), 'listed again: not gone';
end $$;

-- ---------------------------------------------------------------------------
-- E. What a complete full read marks gone: an open proposal it does not list, one accepted in its
--    window it does not list; never one accepted before the window (the read does not ask for it)
-- ---------------------------------------------------------------------------
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(95051, 'PD-805', current_date - 20, '88 Invented Way', pg_temp.one('Fiberglass', 2700.00, 'Attic 1050SQFT'), '{"title": "Attic"}'),
  pg_temp.pr(95052, 'PD-805', current_date - 3, '88 Invented Way', pg_temp.one('Spray Foam Walls', 2200.00, 'Garage walls 300SQFT'),
             '{"title": "Garage walls", "change_order_for": 95051}'),
  pg_temp.pr(95053, 'PD-806', null, '90 Invented Way', pg_temp.one('Batts', 500.00, 'Garage ceiling 300SQFT'), '{"title": "Open, then deleted"}'),
  pg_temp.pr(95054, 'PD-807', current_date - 400, '92 Invented Way', pg_temp.one('Batts', 500.00, 'Garage ceiling 300SQFT'), '{"title": "Accepted long ago"}'))) as e1 \gset
do $$ begin
  assert pg_temp.links('9508') = '95051:sold:koala' and pg_temp.sold_total('9508') = 4900.00,
    'the job and its change order: ' || pg_temp.links('9508') || ' ' || coalesce(pg_temp.sold_total('9508')::text, 'no total');
end $$;
select pg_temp.full_read('[]', array[95052, 95053, 95054]::bigint[]) as e2 \gset
do $$ begin
  assert (select gone_at is not null from serviceminder_proposals where id = 95052), 'the change order the read no longer lists is gone';
  assert (select gone_at is not null from serviceminder_proposals where id = 95053), 'the open one the read no longer lists is gone';
  assert (select gone_at is null from serviceminder_proposals where id = 95054), 'one accepted before the read''s window is not gone (not asked for)';
  assert pg_temp.sold_total('9508') = 2700.00 and pg_temp.links('9508') = '95051:sold:koala',
    'a gone change order is not counted: ' || coalesce(pg_temp.sold_total('9508')::text, 'no total');
  assert pg_temp.crew_scope('9508') !~ 'Garage', 'nor on the crew''s scope: ' || pg_temp.crew_scope('9508');
  assert pg_temp.rows_md5() = current_setting('pd.rows'), 'no quote, appointment, job or booking changed by the proposals';
end $$;

delete from app_settings where key = 'schedule.source';
\echo '  ok'

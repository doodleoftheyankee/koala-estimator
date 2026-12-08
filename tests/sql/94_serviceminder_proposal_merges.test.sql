-- ServiceMinder proposals and booked jobs (20261207000001_serviceminder_proposals.sql), the cases a
-- second version got wrong:
--   * two booked jobs that become one (ServiceMinder moves one install next to the other) keep every
--     sale of both halves: Koala's own as Koala's (marked kept from the merge, so each stays beside
--     the other and beside the office's, and each still drops when the customer declines it), and
--     the office's "not this job" said about one half no longer hides what the other half had sold;
--   * a proposal is counted on one job only, also once ServiceMinder bundles it (or makes it a change
--     order) with a proposal sold on another job: it stays counted where it is sold, and one that
--     goes with sales on two jobs is listed on both, counted on neither, until the office chooses;
--   * a proposal whose details ServiceMinder refuses is remembered (how many times, when), and one
--     that a complete full read no longer lists is gone: its lines are not asked for again;
--   * two jobs made one, then parted again (the office's Split, a second crew's day split off when
--     the first crew taps Complete, a booking cancelled and booked again): each sale goes with the
--     bookings of its own install, never stays counted on the other job, never sends its crew there.
-- Made-up customers, streets and 555 numbers; the owner's sample numbers (4,510.00). No quote,
-- appointment, job or booking changes from the proposals (md5 of every row). Every id here is new:
-- bookings 94xx on a source of their own (serviceminder.pmtest), customers PM-7xx, proposals 940xx and 941xx.

\set owner  '00000000-0000-0000-0000-000000000da1'
\set office '00000000-0000-0000-0000-000000000da2'
\set crewa  '00000000-0000-0000-0000-000000000da3'

insert into auth.users (id) values (:'owner'), (:'office'), (:'crewa');
insert into profiles (id, role, full_name) values
  (:'owner', 'owner', 'Owner PM'), (:'office', 'office', 'Office PM'), (:'crewa', 'crew', 'Crew Lead PM-A');
insert into crews (id, name, size, blended_hourly_cost) values ('dae00000-0000-0000-0000-00000000000a', 'Crew PM-A', 2, 35);
insert into crew_members (crew_id, profile_id, is_lead) values ('dae00000-0000-0000-0000-00000000000a', :'crewa', true);
insert into app_settings (key, value) values ('schedule.source', '"serviceminder"') on conflict (key) do update set value = excluded.value;

-- ---------------------------------------------------------------------------
-- Bookings (an import, as the CSV or an update makes them) and proposals (as the app sends them)
-- ---------------------------------------------------------------------------
create temp table pm_file (ext text primary key, r jsonb not null);
grant all on pm_file to public;
create function pg_temp.pm_book(p_ext text, p_contact text, p_day int, p_street text) returns void language sql as $$
  insert into pm_file (ext, r) values (p_ext, jsonb_build_object(
    'external_id', p_ext, 'external_contact_id', p_contact, 'service', 'Residential Retrofit', 'kind', 'install',
    'starts_at', to_char(((current_date + p_day)::timestamp + interval '9 hours') at time zone 'America/New_York' at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'duration_minutes', 480, 'duration_text', '1 day', 'timeframe', null,
    'customer_name', 'Merge Customer ' || p_contact, 'email', null, 'phone', '555-010-06' || right(p_ext, 2),
    'street', p_street, 'street2', null, 'city', 'Testville', 'state', 'PA', 'zip', '19001',
    'parts', '["Fiberglass"]'::jsonb, 'crew_parts', '["Fiberglass"]'::jsonb,
    'agent_name', null, 'additional_agents', '[]'::jsonb, 'assigned_profile_id', null,
    'crew_id', 'dae00000-0000-0000-0000-00000000000a',
    'notes', null, 'flash_message', null, 'constraints_text', null, 'custom_fields', '{}'::jsonb))
  on conflict (ext) do update set r = excluded.r
$$;
create function pg_temp.pm_import() returns jsonb language plpgsql as $$
declare v jsonb;
begin
  set local role service_role;
  select appointments_apply_import(jsonb_build_object('source', 'serviceminder.pmtest', 'filename', 'merges.csv',
           'window_start', current_date - 30, 'window_end', current_date + 90, 'tz', 'America/New_York'),
           (select coalesce(jsonb_agg(r order by ext), '[]') from pm_file)) into v;
  return v;
end $$;
create function pg_temp.job_of(p_ext text) returns uuid language sql security definer as $$
  select b.job_id from job_bookings b join appointments a on a.id = b.appointment_id
   where a.external_id = p_ext and a.source = 'serviceminder.pmtest'
$$;
create function pg_temp.rows_md5() returns text language sql as $$
  select concat_ws('|',
    (select md5(coalesce(string_agg(row_to_json(q)::text, ',' order by q.id), '')) from quotes q),
    (select md5(coalesce(string_agg(row_to_json(a)::text, ',' order by a.id), '')) from appointments a),
    (select md5(coalesce(string_agg(row_to_json(j)::text, ',' order by j.id), '')) from jobs j),
    (select md5(coalesce(string_agg(row_to_json(b)::text, ',' order by b.appointment_id), '')) from job_bookings b))
$$;
create function pg_temp.ln(p_no int, p_part text, p_total numeric, p_desc text default null) returns jsonb language sql as $$
  select jsonb_build_object('line_no', p_no, 'line_id', 940000 + p_no, 'part_name', p_part, 'description', p_desc, 'notes', null,
    'quantity', 1, 'unit_price', p_total, 'discount', 0, 'line_total', p_total, 'line_tax', 0, 'taxable', false, 'internal', false,
    'option_id', null, 'option_name', null, 'option_selected', null, 'counted', true, 'raw', jsonb_build_object('Id', 940000 + p_no))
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
  select jsonb_build_object('id', p_id, 'contact_id', p_contact, 'customer_name', 'Merge Customer ' || p_contact,
    'street', p_street, 'street2', null, 'city', 'Testville', 'state', 'PA', 'zip', '19001',
    'proposal_date', coalesce(p_date, coalesce(p_accepted, current_date) - 5), 'status', case when p_accepted is null then 'Open' else 'Accepted' end,
    'accepted_on', p_accepted, 'is_open', p_accepted is null, 'title', 'Proposal ' || p_id, 'service_name', 'Residential Retrofit',
    'description', null, 'service_price', 0, 'tax', 0,
    'total', case when p_lines is null then null else (select coalesce(sum((x->>'line_total')::numeric), 0) from jsonb_array_elements(p_lines) x) end,
    'change_order_for', null, 'bundle_with', null, 'client_url', 'https://example.com/proposal/' || p_id,
    'head_hash', md5('pm ' || p_id || ' ' || coalesce(p_accepted::text, 'open') || ' ' || coalesce(p_date::text, '')), 'lines', p_lines) || p_extra
$$;
create function pg_temp.one(p_part text, p_total numeric, p_desc text) returns jsonb language sql as $$
  select jsonb_build_array(pg_temp.ln(0, p_part, p_total, p_desc))
$$;
-- Saved as the update that holds the lock saves them (and links them).
create function pg_temp.apply(p jsonb, p_meta jsonb default '{}') returns jsonb language plpgsql as $$
declare v jsonb;
begin
  set local role service_role;
  select serviceminder_proposals_apply(current_setting('pm.run')::uuid, p, p_meta) into v;
  return v;
end $$;
-- A job's links ("94001:sold:koala,...") and its sold price.
create function pg_temp.links(p_ext text) returns text language sql as $$
  select coalesce(string_agg(proposal_id || ':' || state || ':' || set_by, ',' order by proposal_id), '(none)')
    from serviceminder_job_proposals where job_id = pg_temp.job_of(p_ext)
$$;
create function pg_temp.sold_total(p_ext text) returns numeric language sql as $$
  select sum(p.total) from serviceminder_job_sold_base b join serviceminder_proposals p on p.id = b.proposal_id
   where b.job_id = pg_temp.job_of(p_ext) and b.in_total
$$;
-- What the crew reads of a job ("Fiberglass Attic 1050SQFT | ..."), signed in as the crew's lead.
create function pg_temp.crew_scope(p_ext text) returns text language plpgsql as $$
declare v text;
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000da3', true);
  set local role authenticated;
  select coalesce(string_agg(part || ' ' || coalesce(description, ''), ' | ' order by sort, proposal_id, line_no), '(none)') into v
    from crew_serviceminder_scope_view where job_id = pg_temp.job_of(p_ext);
  reset role;
  return v;
end $$;
-- What the office reads of a job's sale (serviceminder_job_sold: the Jobs list and the job page).
create function pg_temp.office_sold(p_ext text) returns text language plpgsql as $$
declare v text;
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000da2', true);
  set local role authenticated;
  select coalesce(string_agg(proposal_id || ':' || role || ':' || in_total, ',' order by proposal_id), '(none)') into v
    from serviceminder_job_sold where job_id = pg_temp.job_of(p_ext);
  reset role;
  return v;
end $$;
-- The office's choice, signed in as the office.
create function pg_temp.choose(p_ext text, p_proposal bigint, p_state text default 'sold', p_move boolean default false) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000da2', true);
  set local role authenticated;
  select serviceminder_job_choice(pg_temp.job_of(p_ext), p_proposal, p_state, p_move) into v;
  reset role;
  return v;
end $$;
-- No proposal counted in the sold price of two jobs (its price never counted twice).
create function pg_temp.counted_once() returns boolean language sql as $$
  select not exists (select proposal_id from serviceminder_job_sold_base where in_total group by proposal_id having count(*) > 1)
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

-- The bookings: each install a booked job of its own.
select pg_temp.pm_book('9401', 'PM-701', 10, '14 Invented Way');    -- A: the attic install (stays when the two become one)
select pg_temp.pm_book('9402', 'PM-701', 25, '14 Invented Way');    -- A: the crawl space install
select pg_temp.pm_book('9403', 'PM-702', 10, '16 Invented Way');    -- B: Koala sold one on each
select pg_temp.pm_book('9404', 'PM-702', 25, '16 Invented Way');
select pg_temp.pm_book('9405', 'PM-703', 10, '18 Invented Way');    -- C: Koala's on one, the office's on the other
select pg_temp.pm_book('9406', 'PM-703', 25, '18 Invented Way');
select pg_temp.pm_book('9407', 'PM-704', 5, '20 Invented Way');     -- D: a proposal later bundled with another job's
select pg_temp.pm_book('9408', 'PM-704', 20, '20 Invented Way');
select pg_temp.pm_book('9409', 'PM-705', 6, '22 Invented Way');     -- E: one that goes with sales on two jobs
select pg_temp.pm_book('9410', 'PM-705', 21, '22 Invented Way');
select pg_temp.pm_import() is not null as imported \gset
do $$ begin
  assert (select count(distinct pg_temp.job_of(ext)) from pm_file) = 10, 'every install is a booked job of its own';
end $$;

-- An update holds the lock (as the server's claim takes it).
update appointment_sync_state
   set connected = true, auto_sync = true, running_since = null, run_id = null, last_status = null, last_finished_at = null,
       last_success_at = null, last_error_kind = null, failures = 0
 where source = 'serviceminder';
set role service_role;
select appointment_sync_claim('now', 0, 0, 300) as run \gset
reset role;
select set_config('pm.run', :'run', false);

-- ---------------------------------------------------------------------------
-- A. The office's "not this job" on one install, Koala's sale on the other: the one job keeps both
-- ---------------------------------------------------------------------------
-- The crawl space is accepted first (the attic still open): Koala sells it on the first install.
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(94002, 'PM-701', current_date - 8, '14 Invented Way', pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT'), '{"title": "Crawl space"}'),
  pg_temp.pr(94001, 'PM-701', null, '14 Invented Way', pg_temp.one('Fiberglass', 2700.00, 'Attic 1050SQFT'), '{"title": "Attic"}', current_date - 6))) as a1 \gset
do $$ begin
  assert pg_temp.links('9401') = '94002:sold:koala' and pg_temp.links('9402') = '(none)', 'Koala sold the crawl space on the first install: ' || pg_temp.links('9401');
end $$;
-- The office, on the first install's page: the crawl space is not this job (it is the attic install).
select pg_temp.choose('9401', 94002, 'not_this_job') as a2 \gset
do $$ begin
  assert pg_temp.links('9401') = '94002:not_this_job:office' and pg_temp.links('9402') = '94002:sold:koala',
    'Koala then sold it on the second install: ' || pg_temp.links('9401') || ' / ' || pg_temp.links('9402');
end $$;
-- The attic is accepted: Koala sells it on the first install. Each job its own sold price.
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(94001, 'PM-701', current_date - 2, '14 Invented Way', pg_temp.one('Fiberglass', 2700.00, 'Attic 1050SQFT'), '{"title": "Attic"}', current_date - 6))) as a3 \gset
select set_config('pm.ja1', pg_temp.job_of('9401')::text, false), set_config('pm.ja2', pg_temp.job_of('9402')::text, false);
do $$ begin
  assert pg_temp.links('9401') = '94001:sold:koala,94002:not_this_job:office' and pg_temp.sold_total('9401') = 2700.00
     and pg_temp.links('9402') = '94002:sold:koala' and pg_temp.sold_total('9402') = 1200.00,
    'each job its own sale: ' || pg_temp.links('9401') || ' / ' || pg_temp.links('9402');
end $$;
-- ServiceMinder moves the crawl space install to the day after the attic: Koala makes them one job.
select pg_temp.pm_book('9402', 'PM-701', 11, '14 Invented Way');
select pg_temp.pm_import() is not null as merged_a \gset
select set_config('pm.rows', pg_temp.rows_md5(), false);
do $$ begin
  assert pg_temp.job_of('9401') = pg_temp.job_of('9402') and pg_temp.job_of('9401') = current_setting('pm.ja1')::uuid
     and not exists (select 1 from jobs where id = current_setting('pm.ja2')::uuid), 'one job now: the first one stays';
  assert pg_temp.links('9401') = '94001:sold:koala,94002:sold:koala' and pg_temp.sold_total('9401') = 3900.00,
    'both sales on the one job, as Koala''s: 2,700.00 + 1,200.00: ' || pg_temp.links('9401') || ' ' || coalesce(pg_temp.sold_total('9401')::text, 'no total');
  assert (select count(*) from serviceminder_job_proposals where job_id = current_setting('pm.ja1')::uuid and merged_at is not null) = 2,
    'each marked as kept from the merge';
  assert (select count(*) from audit_log where action = 'serviceminder.proposal_choices_moved' and row_id = current_setting('pm.ja1')
            and context->>'from_job' = current_setting('pm.ja2')
            and context->'moved' = '[{"proposal_id": 94002, "state": "sold", "set_by": "koala"}]'
            and context->'koala_kept' = '[94001, 94002]'
            and context->'not_this_job_cleared' = '[94002]') = 1,
    'audited on the job that stays: Koala''s sale moved over, both kept, the office''s "not this job" about the attic half cleared';
end $$;
-- The next update keeps them (nothing to choose: both were sold).
select pg_temp.apply('[]') as a4 \gset
do $$ begin
  assert pg_temp.links('9401') = '94001:sold:koala,94002:sold:koala' and pg_temp.sold_total('9401') = 3900.00,
    'and the next update keeps both: ' || pg_temp.links('9401');
  assert pg_temp.crew_scope('9401') = 'Fiberglass Attic 1050SQFT | Closed Cell 2" LP Crawl space walls 210SQFT',
    'the crew sees both scopes: ' || pg_temp.crew_scope('9401');
  assert pg_temp.office_sold('9401') = '94001:sold:true,94002:sold:true', 'the Jobs list counts both: ' || pg_temp.office_sold('9401');
  assert pg_temp.counted_once(), 'no proposal counted twice';
  assert pg_temp.rows_md5() = current_setting('pm.rows'), 'no quote, appointment, job or booking changed by the proposals';
end $$;

-- A sale kept from the merge with no bookings recorded (a database that ran an earlier copy of the
-- migration) stays where it is.
select set_config('pm.a1_bookings', (select booking_ids::text from serviceminder_job_proposals where proposal_id = 94001), false);
update serviceminder_job_proposals set booking_ids = null where proposal_id = 94001;
select pg_temp.apply('[]') as a5 \gset
do $$ begin
  assert current_setting('pm.a1_bookings') = (select array[a.id]::text from appointments a where a.source = 'serviceminder.pmtest' and a.external_id = '9401'),
    'the attic sale recorded the attic booking as its install: ' || current_setting('pm.a1_bookings');
  assert pg_temp.links('9401') = '94001:sold:koala,94002:sold:koala' and pg_temp.sold_total('9401') = 3900.00,
    'kept beside the other, as before: ' || pg_temp.links('9401');
end $$;
update serviceminder_job_proposals set booking_ids = current_setting('pm.a1_bookings')::uuid[] where proposal_id = 94001;

-- ---------------------------------------------------------------------------
-- B. Koala sold one proposal on each install (no office choice): the one job keeps both
-- ---------------------------------------------------------------------------
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(94011, 'PM-702', current_date - 10, '16 Invented Way', pg_temp.one('Fiberglass', 2700.00, 'Attic 1050SQFT'), '{"title": "Attic"}'),
  pg_temp.pr(94012, 'PM-702', null, '16 Invented Way', pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT'), '{"title": "Crawl space"}', current_date - 6))) as b1 \gset
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(94012, 'PM-702', current_date - 2, '16 Invented Way', pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT'), '{"title": "Crawl space"}', current_date - 6))) as b2 \gset
select set_config('pm.jb1', pg_temp.job_of('9403')::text, false), set_config('pm.jb2', pg_temp.job_of('9404')::text, false);
do $$ begin
  assert pg_temp.links('9403') = '94011:sold:koala' and pg_temp.sold_total('9403') = 2700.00
     and pg_temp.links('9404') = '94012:sold:koala' and pg_temp.sold_total('9404') = 1200.00,
    'Koala sold one on each install: ' || pg_temp.links('9403') || ' / ' || pg_temp.links('9404');
end $$;
select pg_temp.pm_book('9404', 'PM-702', 11, '16 Invented Way');
select pg_temp.pm_import() is not null as merged_b \gset
select set_config('pm.rows', pg_temp.rows_md5(), false);
select pg_temp.apply('[]') as b3 \gset
do $$ begin
  assert pg_temp.job_of('9403') = pg_temp.job_of('9404') and pg_temp.job_of('9403') = current_setting('pm.jb1')::uuid, 'one job now';
  assert pg_temp.links('9403') = '94011:sold:koala,94012:sold:koala' and pg_temp.sold_total('9403') = 3900.00,
    'both sales stay sold, nothing left to choose, after the next update too: ' || pg_temp.links('9403');
  assert pg_temp.crew_scope('9403') = 'Fiberglass Attic 1050SQFT | Closed Cell 2" LP Crawl space walls 210SQFT', 'the crew sees both: ' || pg_temp.crew_scope('9403');
end $$;
-- The office confirms the attic ("This is the one"): the crawl space stays sold beside it.
select pg_temp.choose('9403', 94011) as b4 \gset
select pg_temp.apply('[]') as b5 \gset
do $$ begin
  assert pg_temp.links('9403') = '94011:sold:office,94012:sold:koala' and pg_temp.sold_total('9403') = 3900.00,
    'the office''s choice takes nothing away: ' || pg_temp.links('9403');
end $$;
-- The office says the crawl space is not this job after all: it drops (and stays off).
select pg_temp.choose('9403', 94012, 'not_this_job') as b6 \gset
select pg_temp.apply('[]') as b7 \gset
do $$ begin
  assert pg_temp.links('9403') = '94011:sold:office,94012:not_this_job:office' and pg_temp.sold_total('9403') = 2700.00,
    'the office''s "not this job" on the one job is kept: ' || pg_temp.links('9403');
  assert pg_temp.rows_md5() = current_setting('pm.rows'), 'no quote, appointment, job or booking changed by the proposals';
end $$;

-- ---------------------------------------------------------------------------
-- C. Koala's sale on the job that stays, the office's on the one that goes; then the customer
--    declines Koala's: it drops out of the job, the sold price and the crew's scope
-- ---------------------------------------------------------------------------
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(94021, 'PM-703', current_date - 20, '18 Invented Way', pg_temp.one('Fiberglass', 2700.00, 'Attic 1050SQFT'), '{"title": "Attic"}'))) as c1 \gset
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(94022, 'PM-703', current_date - 1, '18 Invented Way', pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT'), '{"title": "Crawl space"}'))) as c2 \gset
select pg_temp.choose('9406', 94022) as c3 \gset
select set_config('pm.jc1', pg_temp.job_of('9405')::text, false), set_config('pm.jc2', pg_temp.job_of('9406')::text, false);
do $$ begin
  assert pg_temp.links('9405') = '94021:sold:koala' and pg_temp.links('9406') = '94022:sold:office',
    'Koala sold the attic on the first job, the office chose the crawl space for the second: ' || pg_temp.links('9405') || ' / ' || pg_temp.links('9406');
end $$;
select pg_temp.pm_book('9406', 'PM-703', 11, '18 Invented Way');
select pg_temp.pm_import() is not null as merged_c \gset
select set_config('pm.rows', pg_temp.rows_md5(), false);
select pg_temp.apply('[]') as c4 \gset
do $$ begin
  assert pg_temp.job_of('9405') = pg_temp.job_of('9406') and pg_temp.job_of('9405') = current_setting('pm.jc1')::uuid, 'one job now';
  assert pg_temp.links('9405') = '94021:sold:koala,94022:sold:office' and pg_temp.sold_total('9405') = 3900.00,
    'both sales stay, each as who made it: ' || pg_temp.links('9405');
  assert (select set_by_profile is null and merged_at is not null from serviceminder_job_proposals where job_id = current_setting('pm.jc1')::uuid and proposal_id = 94021),
    'Koala''s stays Koala''s: nobody chose it';
  assert (select set_by_profile = '00000000-0000-0000-0000-000000000da2'::uuid from serviceminder_job_proposals where job_id = current_setting('pm.jc1')::uuid and proposal_id = 94022),
    'the office''s choice keeps who made it';
end $$;
-- The customer declines the attic in ServiceMinder (no accepted date, closed).
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(94021, 'PM-703', null, '18 Invented Way', pg_temp.one('Fiberglass', 2700.00, 'Attic 1050SQFT'),
             '{"title": "Attic", "status": "Declined", "is_open": false}', current_date - 25))) as c5 \gset
do $$ begin
  assert pg_temp.links('9405') = '94022:sold:office' and pg_temp.sold_total('9405') = 1200.00,
    'the declined attic drops out of the job and its sold price: ' || pg_temp.links('9405') || ' ' || coalesce(pg_temp.sold_total('9405')::text, 'no total');
  assert pg_temp.office_sold('9405') = '94022:sold:true', 'and out of what the Jobs list counts: ' || pg_temp.office_sold('9405');
  assert pg_temp.crew_scope('9405') = 'Closed Cell 2" LP Crawl space walls 210SQFT', 'and off the crew''s scope: ' || pg_temp.crew_scope('9405');
  assert pg_temp.rows_md5() = current_setting('pm.rows'), 'no quote, appointment, job or booking changed by the proposals';
end $$;

-- ---------------------------------------------------------------------------
-- D. A proposal the office put on one job, later bundled in ServiceMinder with the proposal sold on
--    the other: counted where it is sold, once
-- ---------------------------------------------------------------------------
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(94030, 'PM-704', current_date - 10, '20 Invented Way', pg_temp.sample(), '{"title": "Attic, basement and crawl space"}'),
  pg_temp.pr(94031, 'PM-704', current_date - 3, '20 Invented Way', pg_temp.one('Spray Foam Walls', 2200.00, 'Garage walls 300SQFT'), '{"title": "Garage walls"}'))) as d1 \gset
select pg_temp.choose('9408', 94031) as d2 \gset
do $$ begin
  assert pg_temp.links('9407') = '94030:sold:koala' and pg_temp.sold_total('9407') = 4510.00
     and pg_temp.links('9408') = '94031:sold:office' and pg_temp.sold_total('9408') = 2200.00,
    'each job its own proposal: ' || pg_temp.links('9407') || ' / ' || pg_temp.links('9408');
end $$;
-- ServiceMinder bundles the garage proposal with the attic one (proposal/update BundleWithProposalId).
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(94031, 'PM-704', current_date - 3, '20 Invented Way', pg_temp.one('Spray Foam Walls', 2200.00, 'Garage walls 300SQFT'), '{"title": "Garage walls", "bundle_with": 94030}'))) as d3 \gset
do $$ begin
  assert pg_temp.sold_total('9407') = 4510.00 and pg_temp.sold_total('9408') = 2200.00,
    'still 4,510.00 and 2,200.00: ' || pg_temp.sold_total('9407') || ' / ' || pg_temp.sold_total('9408');
  assert pg_temp.counted_once(), 'no proposal counted on two jobs';
  assert pg_temp.office_sold('9407') = '94030:sold:true', 'the first job does not list the garage: ' || pg_temp.office_sold('9407');
  assert pg_temp.crew_scope('9407') !~ 'Garage', 'its crew is not sent to the garage walls on the attic day';
end $$;
-- The same as a change order of the attic proposal.
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(94031, 'PM-704', current_date - 3, '20 Invented Way', pg_temp.one('Spray Foam Walls', 2200.00, 'Garage walls 300SQFT'), '{"title": "Garage walls", "change_order_for": 94030}'))) as d4 \gset
do $$ begin
  assert pg_temp.sold_total('9407') = 4510.00 and pg_temp.sold_total('9408') = 2200.00 and pg_temp.counted_once(),
    'a change order too: ' || pg_temp.sold_total('9407') || ' / ' || pg_temp.sold_total('9408');
end $$;
-- Koala's own sale of it on the second job would not stay: once bundled it goes with the attic (as
-- before); the office's choice above is kept where the office put it.
do $$ begin
  assert pg_temp.links('9408') = '94031:sold:office', 'the office''s choice is kept: ' || pg_temp.links('9408');
end $$;

-- ---------------------------------------------------------------------------
-- E. A proposal that goes with sales on two jobs (bundled with one, a change order of the other):
--    listed on both, counted on neither, until the office chooses
-- ---------------------------------------------------------------------------
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(94041, 'PM-705', current_date - 12, '22 Invented Way', pg_temp.one('Fiberglass', 2700.00, 'Attic 1050SQFT'), '{"title": "Attic"}'),
  pg_temp.pr(94042, 'PM-705', current_date - 4, '22 Invented Way', pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT'), '{"title": "Crawl space"}'))) as e1 \gset
select pg_temp.choose('9409', 94041) as e2 \gset
select pg_temp.choose('9410', 94042) as e3 \gset
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(94043, 'PM-705', current_date - 1, '22 Invented Way', pg_temp.one('Batts', 500.00, 'Garage ceiling 300SQFT'),
             '{"title": "Garage ceiling", "bundle_with": 94041, "change_order_for": 94042}'))) as e4 \gset
do $$ begin
  assert pg_temp.office_sold('9409') = '94041:sold:true,94043:bundled:false' and pg_temp.office_sold('9410') = '94042:sold:true,94043:change_order:false',
    'listed on both, counted on neither: ' || pg_temp.office_sold('9409') || ' / ' || pg_temp.office_sold('9410');
  assert (select bool_and(shared) from serviceminder_job_sold_base where proposal_id = 94043), 'each says it goes with a sale on another job';
  assert pg_temp.sold_total('9409') = 2700.00 and pg_temp.sold_total('9410') = 1200.00 and pg_temp.counted_once(), 'never counted twice';
  assert pg_temp.crew_scope('9409') !~ 'Batts' and pg_temp.crew_scope('9410') !~ 'Batts', 'on neither crew''s scope yet';
  begin
    perform pg_temp.choose('9409', 94043);
    assert false, 'put on one job without asking';
  exception when unique_violation then null;
  end;
end $$;
-- The office puts it on the first job (moving it off the second, asked first).
select pg_temp.choose('9409', 94043, 'sold', true) as e5 \gset
do $$ begin
  assert pg_temp.sold_total('9409') = 3200.00 and pg_temp.sold_total('9410') = 1200.00 and pg_temp.counted_once(),
    'counted on the first job only: ' || pg_temp.sold_total('9409') || ' / ' || pg_temp.sold_total('9410');
  assert pg_temp.links('9410') = '94042:sold:office,94043:not_this_job:office', 'not the second job''s: ' || pg_temp.links('9410');
  assert pg_temp.crew_scope('9409') ~ 'Batts' and pg_temp.crew_scope('9410') !~ 'Batts', 'on the first crew''s scope only';
end $$;

-- ---------------------------------------------------------------------------
-- G. Two jobs made one, then the office splits the crawl space booking off again (Split): each sale
--    goes back with the bookings of its own install
-- ---------------------------------------------------------------------------
select pg_temp.pm_book('9411', 'PM-711', 10, '30 Invented Way');    -- the attic
select pg_temp.pm_book('9412', 'PM-711', 25, '30 Invented Way');    -- the crawl space
select pg_temp.pm_import() is not null as booked_g \gset
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(94111, 'PM-711', current_date - 10, '30 Invented Way', pg_temp.one('Fiberglass', 2700.00, 'Attic 1050SQFT'), '{"title": "Attic"}'),
  pg_temp.pr(94112, 'PM-711', null, '30 Invented Way', pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT'), '{"title": "Crawl space"}', current_date - 6))) as g1 \gset
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(94112, 'PM-711', current_date - 2, '30 Invented Way', pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT'), '{"title": "Crawl space"}', current_date - 6))) as g2 \gset
do $$ begin
  assert pg_temp.links('9411') = '94111:sold:koala' and pg_temp.links('9412') = '94112:sold:koala',
    'one sale on each install: ' || pg_temp.links('9411') || ' / ' || pg_temp.links('9412');
end $$;
-- ServiceMinder moves the crawl space to the day after the attic: one job with both sales.
select pg_temp.pm_book('9412', 'PM-711', 11, '30 Invented Way');
select pg_temp.pm_import() is not null as merged_g \gset
select pg_temp.apply('[]') as g3 \gset
do $$ begin
  assert pg_temp.job_of('9411') = pg_temp.job_of('9412'), 'one job';
  assert pg_temp.links('9411') = '94111:sold:koala,94112:sold:koala' and pg_temp.sold_total('9411') = 3900.00,
    'both sales on the one job: ' || pg_temp.links('9411');
end $$;
-- The office makes the crawl space booking a job of its own again.
select set_config('request.jwt.claim.sub', :'office', false);
set role authenticated;
select split_job_booking(pg_temp.job_of('9411'), (select id from appointments where source = 'serviceminder.pmtest' and external_id = '9412')) is not null as split_g \gset
reset role;
select set_config('request.jwt.claim.sub', '', false);
select set_config('pm.rows', pg_temp.rows_md5(), false);
select pg_temp.apply('[]') as g4 \gset
do $$ begin
  assert pg_temp.job_of('9411') <> pg_temp.job_of('9412'), 'two jobs again';
  assert pg_temp.links('9411') = '94111:sold:koala' and pg_temp.sold_total('9411') = 2700.00,
    'the attic job keeps the attic sale only: ' || pg_temp.links('9411') || ' ' || coalesce(pg_temp.sold_total('9411')::text, 'no total');
  assert pg_temp.links('9412') = '94112:sold:koala' and pg_temp.sold_total('9412') = 1200.00,
    'the crawl space sale goes with its booking: ' || pg_temp.links('9412') || ' ' || coalesce(pg_temp.sold_total('9412')::text, 'no total');
  assert pg_temp.crew_scope('9411') = 'Fiberglass Attic 1050SQFT', 'the attic crew sees the attic only: ' || pg_temp.crew_scope('9411');
  assert pg_temp.crew_scope('9412') = 'Closed Cell 2" LP Crawl space walls 210SQFT', 'the crawl space crew sees its own scope: ' || pg_temp.crew_scope('9412');
  assert pg_temp.office_sold('9411') = '94111:sold:true' and pg_temp.office_sold('9412') = '94112:sold:true',
    'the Jobs list counts each once: ' || pg_temp.office_sold('9411') || ' / ' || pg_temp.office_sold('9412');
  assert not exists (select 1 from serviceminder_job_proposals where proposal_id in (94111, 94112) and merged_at is not null),
    'neither is kept from the merge any more';
  assert pg_temp.counted_once(), 'no proposal counted twice';
  assert pg_temp.rows_md5() = current_setting('pm.rows'), 'no quote, appointment, job or booking changed by the proposals';
end $$;
select pg_temp.apply('[]') as g5 \gset
do $$ begin
  assert pg_temp.links('9411') = '94111:sold:koala' and pg_temp.links('9412') = '94112:sold:koala',
    'and the update after that: ' || pg_temp.links('9411') || ' / ' || pg_temp.links('9412');
end $$;

-- ---------------------------------------------------------------------------
-- H. Two crews' installs made one job, then Crew A taps Complete: Crew B's later day goes to a job of
--    its own (split_booked_job), and its sale with it
-- ---------------------------------------------------------------------------
insert into crews (id, name, size, blended_hourly_cost) values ('dae00000-0000-0000-0000-00000000000b', 'Crew PM-B', 2, 35);
select pg_temp.pm_book('9413', 'PM-712', 10, '32 Invented Way');    -- the attic, Crew A
select pg_temp.pm_book('9414', 'PM-712', 25, '32 Invented Way');    -- the crawl space, Crew B
update pm_file set r = r || '{"crew_id": "dae00000-0000-0000-0000-00000000000b"}' where ext = '9414';
select pg_temp.pm_import() is not null as booked_h \gset
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(94121, 'PM-712', current_date - 10, '32 Invented Way', pg_temp.one('Fiberglass', 2700.00, 'Attic 1050SQFT'), '{"title": "Attic"}'),
  pg_temp.pr(94122, 'PM-712', null, '32 Invented Way', pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT'), '{"title": "Crawl space"}', current_date - 6))) as h1 \gset
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(94122, 'PM-712', current_date - 2, '32 Invented Way', pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT'), '{"title": "Crawl space"}', current_date - 6))) as h2 \gset
do $$ begin
  assert pg_temp.links('9413') = '94121:sold:koala' and pg_temp.links('9414') = '94122:sold:koala',
    'one sale on each install: ' || pg_temp.links('9413') || ' / ' || pg_temp.links('9414');
end $$;
-- ServiceMinder moves the attic to today and the crawl space (still Crew B) to tomorrow: one job.
select pg_temp.pm_book('9413', 'PM-712', 0, '32 Invented Way');
select pg_temp.pm_book('9414', 'PM-712', 1, '32 Invented Way');
update pm_file set r = r || '{"crew_id": "dae00000-0000-0000-0000-00000000000b"}' where ext = '9414';
select pg_temp.pm_import() is not null as merged_h \gset
select pg_temp.apply('[]') as h3 \gset
do $$ begin
  assert pg_temp.job_of('9413') = pg_temp.job_of('9414'), 'one job';
  assert pg_temp.links('9413') = '94121:sold:koala,94122:sold:koala' and pg_temp.sold_total('9413') = 3900.00,
    'both sales on the one job: ' || pg_temp.links('9413');
end $$;
-- Crew A's lead starts and completes the attic today.
select set_config('request.jwt.claim.sub', :'crewa', false);
set role authenticated;
select crew_set_job_status(pg_temp.job_of('9413'), 'in_progress') is not null as started_h \gset
select crew_set_job_status(pg_temp.job_of('9413'), 'completed') is not null as completed_h \gset
reset role;
select set_config('request.jwt.claim.sub', '', false);
select set_config('pm.rows', pg_temp.rows_md5(), false);
select pg_temp.apply('[]') as h4 \gset
do $$ begin
  assert pg_temp.job_of('9413') <> pg_temp.job_of('9414'), 'Crew B''s day is a job of its own';
  assert (select status from jobs where id = pg_temp.job_of('9413')) = 'completed', 'the attic job is completed';
  assert pg_temp.links('9413') = '94121:sold:koala' and pg_temp.sold_total('9413') = 2700.00,
    'the completed attic job keeps the attic sale only: ' || pg_temp.links('9413') || ' ' || coalesce(pg_temp.sold_total('9413')::text, 'no total');
  assert pg_temp.links('9414') = '94122:sold:koala' and pg_temp.sold_total('9414') = 1200.00,
    'Crew B''s job has the crawl space sale: ' || pg_temp.links('9414') || ' ' || coalesce(pg_temp.sold_total('9414')::text, 'no total');
  assert pg_temp.crew_scope('9413') = 'Fiberglass Attic 1050SQFT', 'Crew A sees the attic only: ' || pg_temp.crew_scope('9413');
  assert pg_temp.counted_once(), 'no proposal counted twice';
  assert pg_temp.rows_md5() = current_setting('pm.rows'), 'no quote, appointment, job or booking changed by the proposals';
end $$;

-- ---------------------------------------------------------------------------
-- I. Part A's one job: ServiceMinder cancels the crawl space booking, then books it again three weeks
--    later as an install of its own. The crawl space sale leaves with its booking; the attic job is
--    back to the attic sale, and the new booking's job gets the crawl space sale.
-- ---------------------------------------------------------------------------
delete from pm_file where ext = '9402';
select pg_temp.pm_import() is not null as cancelled_i \gset
select set_config('pm.rows', pg_temp.rows_md5(), false);
select pg_temp.apply('[]') as i1 \gset
do $$ begin
  assert (select status from appointments where source = 'serviceminder.pmtest' and external_id = '9402') = 'removed', 'the crawl space booking is cancelled';
  assert pg_temp.links('9401') = '94001:sold:koala' and pg_temp.sold_total('9401') = 2700.00,
    'the attic job is back to the attic sale: ' || pg_temp.links('9401') || ' ' || coalesce(pg_temp.sold_total('9401')::text, 'no total');
  assert pg_temp.office_sold('9401') = '94001:sold:true', 'the Jobs list counts the attic only: ' || pg_temp.office_sold('9401');
  assert pg_temp.crew_scope('9401') = 'Fiberglass Attic 1050SQFT', 'the crew sees the attic only: ' || pg_temp.crew_scope('9401');
  assert not exists (select 1 from serviceminder_job_proposals where proposal_id = 94002), 'the crawl space sale is on no job while its install is cancelled';
  assert pg_temp.rows_md5() = current_setting('pm.rows'), 'no quote, appointment, job or booking changed by the proposals';
end $$;
select pg_temp.pm_book('9420', 'PM-701', 32, '14 Invented Way');
select pg_temp.pm_import() is not null as rebooked_i \gset
select set_config('pm.rows', pg_temp.rows_md5(), false);
select pg_temp.apply('[]') as i2 \gset
do $$ begin
  assert pg_temp.job_of('9420') <> pg_temp.job_of('9401'), 'the new booking is a job of its own';
  assert pg_temp.links('9401') = '94001:sold:koala' and pg_temp.sold_total('9401') = 2700.00,
    'the attic job keeps 2,700.00: ' || pg_temp.links('9401');
  assert pg_temp.links('9420') = '94002:sold:koala' and pg_temp.sold_total('9420') = 1200.00,
    'the new booking''s job gets the crawl space sale: ' || pg_temp.links('9420') || ' ' || coalesce(pg_temp.sold_total('9420')::text, 'no total');
  assert pg_temp.crew_scope('9420') = 'Closed Cell 2" LP Crawl space walls 210SQFT', 'its crew sees the crawl space: ' || pg_temp.crew_scope('9420');
  assert pg_temp.counted_once(), 'no proposal counted twice';
  assert pg_temp.rows_md5() = current_setting('pm.rows'), 'no quote, appointment, job or booking changed by the proposals';
end $$;

-- ---------------------------------------------------------------------------
-- J. The same with the attic accepted first: once the crawl space booking is cancelled, the attic job
--    has two accepted proposals and no other install. As when the crawl space was a job of its own
--    and ServiceMinder cancelled it: Koala cannot tell, so it guesses nothing (possible), never counts
--    the crawl space on the attic job, and never sends the attic crew to it.
-- ---------------------------------------------------------------------------
select pg_temp.pm_book('9415', 'PM-713', 10, '34 Invented Way');    -- the attic
select pg_temp.pm_book('9416', 'PM-713', 25, '34 Invented Way');    -- the crawl space
select pg_temp.pm_import() is not null as booked_j \gset
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(94131, 'PM-713', current_date - 10, '34 Invented Way', pg_temp.one('Fiberglass', 2700.00, 'Attic 1050SQFT'), '{"title": "Attic"}'),
  pg_temp.pr(94132, 'PM-713', null, '34 Invented Way', pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT'), '{"title": "Crawl space"}', current_date - 6))) as j1 \gset
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(94132, 'PM-713', current_date - 2, '34 Invented Way', pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT'), '{"title": "Crawl space"}', current_date - 6))) as j2 \gset
select pg_temp.pm_book('9416', 'PM-713', 11, '34 Invented Way');
select pg_temp.pm_import() is not null as merged_j \gset
select pg_temp.apply('[]') as j3 \gset
do $$ begin
  assert pg_temp.job_of('9415') = pg_temp.job_of('9416') and pg_temp.links('9415') = '94131:sold:koala,94132:sold:koala', 'one job, both sales: ' || pg_temp.links('9415');
end $$;
delete from pm_file where ext = '9416';
select pg_temp.pm_import() is not null as cancelled_j \gset
select pg_temp.apply('[]') as j4 \gset
do $$ begin
  assert coalesce(pg_temp.sold_total('9415'), 0) <> 3900.00 and pg_temp.office_sold('9415') !~ '94132:sold',
    'the cancelled crawl space is not counted on the attic job: ' || pg_temp.links('9415');
  assert pg_temp.crew_scope('9415') !~ 'Crawl', 'and its crew is not sent to the crawl space: ' || pg_temp.crew_scope('9415');
  assert pg_temp.links('9415') = '94131:possible:koala,94132:possible:koala', 'the office is asked which one: ' || pg_temp.links('9415');
end $$;

-- ---------------------------------------------------------------------------
-- K. One sale only: the crawl space job's sale goes onto the one job when the two merge, and back
--    with its booking when the office splits it off again
-- ---------------------------------------------------------------------------
select pg_temp.pm_book('9417', 'PM-714', 10, '36 Invented Way');    -- the attic, no proposal yet
select pg_temp.pm_book('9418', 'PM-714', 25, '36 Invented Way');    -- the crawl space
select pg_temp.pm_import() is not null as booked_k \gset
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(94141, 'PM-714', current_date - 2, '36 Invented Way', pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT'), '{"title": "Crawl space"}'))) as k1 \gset
select pg_temp.choose('9417', 94141, 'not_this_job') as k2 \gset
do $$ begin
  assert pg_temp.links('9417') = '94141:not_this_job:office' and pg_temp.links('9418') = '94141:sold:koala',
    'the crawl space sale on its own job: ' || pg_temp.links('9417') || ' / ' || pg_temp.links('9418');
end $$;
select pg_temp.pm_book('9418', 'PM-714', 11, '36 Invented Way');
select pg_temp.pm_import() is not null as merged_k \gset
select pg_temp.apply('[]') as k3 \gset
do $$ begin
  assert pg_temp.job_of('9417') = pg_temp.job_of('9418') and pg_temp.links('9417') = '94141:sold:koala' and pg_temp.sold_total('9417') = 1200.00,
    'one job with the crawl space sale: ' || pg_temp.links('9417');
end $$;
select set_config('request.jwt.claim.sub', :'office', false);
set role authenticated;
select split_job_booking(pg_temp.job_of('9417'), (select id from appointments where source = 'serviceminder.pmtest' and external_id = '9418')) is not null as split_k \gset
reset role;
select set_config('request.jwt.claim.sub', '', false);
select pg_temp.apply('[]') as k4 \gset
do $$ begin
  assert pg_temp.job_of('9417') <> pg_temp.job_of('9418'), 'two jobs again';
  assert pg_temp.links('9417') = '(none)' and pg_temp.sold_total('9417') is null, 'the attic job has no sale: ' || pg_temp.links('9417');
  assert pg_temp.links('9418') = '94141:sold:koala' and pg_temp.sold_total('9418') = 1200.00,
    'the crawl space sale went back with its booking: ' || pg_temp.links('9418');
  assert pg_temp.crew_scope('9417') = '(none)', 'the attic crew is not sent to the crawl space: ' || pg_temp.crew_scope('9417');
end $$;

-- ---------------------------------------------------------------------------
-- F. Details ServiceMinder refuses: remembered; a proposal a complete full read no longer lists is gone
-- ---------------------------------------------------------------------------
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(94051, 'PM-706', current_date - 3, '24 Invented Way', null, '{"title": "Lines not read yet"}'),
  pg_temp.pr(94052, 'PM-707', current_date - 3, '26 Invented Way', null, '{"title": "Lines not read yet either"}'))) as f1 \gset
do $$ begin
  assert (select count(*) from serviceminder_proposals where id in (94051, 94052) and not lines_read and details_refusals = 0 and details_refused_at is null and gone_at is null) = 2,
    'two proposals Koala has without their lines';
end $$;
-- An update asks for their details; ServiceMinder refuses both. A read of changes: nothing is gone.
select pg_temp.apply('[]', '{"details_refused": [94051, 94052]}') as f2 \gset
do $$ begin
  assert (select count(*) from serviceminder_proposals where id in (94051, 94052) and details_refusals = 1 and details_refused_at is not null and gone_at is null) = 2,
    'each refusal remembered, nothing gone yet';
end $$;
-- A complete full read, started after both were last seen, that lists the second one again (its
-- details refused again) and every other proposal Koala has, not the first.
select clock_timestamp() as full_since \gset
select pg_temp.apply(pg_temp.listed_all(array[94051, 94052]) || jsonb_build_array(
  pg_temp.pr(94052, 'PM-707', current_date - 3, '26 Invented Way', null, '{"title": "Lines not read yet either"}')),
  jsonb_build_object('details_refused', jsonb_build_array(94052), 'full_read_since', :'full_since', 'window_from', current_date - 180)) as f3 \gset
select set_config('pm.f3', :'f3', false);
do $$ begin
  assert (select gone_at is not null and details_refusals = 1 from serviceminder_proposals where id = 94051),
    'the first is gone: refused, and a complete full read no longer lists it';
  assert (select gone_at is null and details_refusals = 2 from serviceminder_proposals where id = 94052),
    'the second is not gone (listed), refused twice';
  assert (current_setting('pm.f3')::jsonb ->> 'gone') = '1' and (current_setting('pm.f3')::jsonb -> 'gone_ids') = '[94051]',
    'the update is told which one is gone: ' || current_setting('pm.f3');
  assert (select context ? 'gone' and not context ? 'gone_ids' from audit_log where action = 'serviceminder.proposals' order by id desc limit 1),
    'audited with counts only';
end $$;
-- ServiceMinder lists the first one again, now with its lines: no longer gone, refusals forgotten.
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(94051, 'PM-706', current_date - 3, '24 Invented Way', pg_temp.one('Batts', 800.00, 'Garage 300SQFT'), '{"title": "Lines not read yet"}'))) as f4 \gset
do $$ begin
  assert (select gone_at is null and lines_read and details_refusals = 0 and details_refused_at is null and total = 800.00 from serviceminder_proposals where id = 94051),
    'listed and read: not gone, nothing refused';
end $$;

delete from app_settings where key = 'schedule.source';
\echo '  ok'

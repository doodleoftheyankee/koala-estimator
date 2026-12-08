-- Which ServiceMinder proposal Koala links to which booked job (serviceminder_relink, in
-- 20261207000001_serviceminder_proposals.sql), the cases a first version got wrong:
--   * an install moved past a later install of the same customer keeps its sold proposal (Koala's
--     own link stays while it still fits its job), and the later install does not take it (once the
--     later install's own proposal is accepted before both days, both are possible: never a guess);
--   * a repeat customer's old accepted proposal (more than 90 days before the install, or older than
--     an open proposal written since) is never "sold" on a new install: possible, the office chooses;
--     once the new proposal is accepted too, the two are possible (never a guess), and a proposal
--     accepted a few days after the install day, with no other, is the sold one;
--   * two accepted proposals of one customer, not bundled, one of them over 90 days old: both
--     possible on each install, never the newer one sold by itself (two installs; or one install with
--     an old main proposal and a new add-on, which the office then puts on the job too);
--   * Koala's own sold link stays when ServiceMinder moves the install more than 90 days after the
--     proposal was accepted (90 days is for making a link, not for keeping one);
--   * a bundled proposal counts in the sold price, and goes on the crew's scope, only once it is
--     accepted (a declined one, or an alternative the customer did not choose, never);
--   * two booked jobs that become one keep the office's choices of both (moved, audited), and Koala's
--     own sale beside them as Koala's;
--   * a customer's second install (another house, or the same house once the office chose for the
--     first) gets its own accepted proposal: no "after the previous job's first day" bound;
--   * a proposal is sold on one job only: the office's choice on a second job is refused, or moves it
--     when asked (audited), never counted twice;
--   * the proposals of an update are saved under a lock of their own, taken while the update still
--     holds the appointments' lock, so the appointments are recorded first.
-- Made-up customers, streets and 555 numbers; the owner's sample numbers (4,510.00). No quote,
-- appointment, job or booking changes (md5 of every row). Every id here is new: bookings 93xx on a
-- source of their own (serviceminder.pltest), customers PL-6xx, proposals 930xx.

\set owner  '00000000-0000-0000-0000-000000000d91'
\set office '00000000-0000-0000-0000-000000000d92'
\set crewa  '00000000-0000-0000-0000-000000000d93'

insert into auth.users (id) values (:'owner'), (:'office'), (:'crewa');
insert into profiles (id, role, full_name) values
  (:'owner', 'owner', 'Owner PL'), (:'office', 'office', 'Office PL'), (:'crewa', 'crew', 'Crew Lead PL-A');
insert into crews (id, name, size, blended_hourly_cost) values ('d9e00000-0000-0000-0000-00000000000a', 'Crew PL-A', 2, 35);
insert into crew_members (crew_id, profile_id, is_lead) values ('d9e00000-0000-0000-0000-00000000000a', :'crewa', true);
insert into app_settings (key, value) values ('schedule.source', '"serviceminder"') on conflict (key) do update set value = excluded.value;

-- ---------------------------------------------------------------------------
-- Bookings (an import, as the CSV or an update makes them) and proposals (as the app sends them)
-- ---------------------------------------------------------------------------
create temp table pl_file (ext text primary key, r jsonb not null);
grant all on pl_file to public;
create function pg_temp.pl_book(p_ext text, p_contact text, p_day int, p_street text) returns void language sql as $$
  insert into pl_file (ext, r) values (p_ext, jsonb_build_object(
    'external_id', p_ext, 'external_contact_id', p_contact, 'service', 'Residential Retrofit', 'kind', 'install',
    'starts_at', to_char(((current_date + p_day)::timestamp + interval '9 hours') at time zone 'America/New_York' at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'duration_minutes', 480, 'duration_text', '1 day', 'timeframe', null,
    'customer_name', 'Link Customer ' || p_contact, 'email', null, 'phone', '555-010-05' || right(p_ext, 2),
    'street', p_street, 'street2', null, 'city', 'Testville', 'state', 'PA', 'zip', '19001',
    'parts', '["Fiberglass"]'::jsonb, 'crew_parts', '["Fiberglass"]'::jsonb,
    'agent_name', null, 'additional_agents', '[]'::jsonb, 'assigned_profile_id', null,
    'crew_id', 'd9e00000-0000-0000-0000-00000000000a',
    'notes', null, 'flash_message', null, 'constraints_text', null, 'custom_fields', '{}'::jsonb))
  on conflict (ext) do update set r = excluded.r
$$;
create function pg_temp.pl_import() returns jsonb language plpgsql as $$
declare v jsonb;
begin
  set local role service_role;
  select appointments_apply_import(jsonb_build_object('source', 'serviceminder.pltest', 'filename', 'links.csv',
           'window_start', current_date - 30, 'window_end', current_date + 90, 'tz', 'America/New_York'),
           (select coalesce(jsonb_agg(r order by ext), '[]') from pl_file)) into v;
  return v;
end $$;
create function pg_temp.job_of(p_ext text) returns uuid language sql security definer as $$
  select b.job_id from job_bookings b join appointments a on a.id = b.appointment_id
   where a.external_id = p_ext and a.source = 'serviceminder.pltest'
$$;
create function pg_temp.rows_md5() returns text language sql as $$
  select concat_ws('|',
    (select md5(coalesce(string_agg(row_to_json(q)::text, ',' order by q.id), '')) from quotes q),
    (select md5(coalesce(string_agg(row_to_json(a)::text, ',' order by a.id), '')) from appointments a),
    (select md5(coalesce(string_agg(row_to_json(j)::text, ',' order by j.id), '')) from jobs j),
    (select md5(coalesce(string_agg(row_to_json(b)::text, ',' order by b.appointment_id), '')) from job_bookings b))
$$;
create function pg_temp.ln(p_no int, p_part text, p_total numeric, p_desc text default null) returns jsonb language sql as $$
  select jsonb_build_object('line_no', p_no, 'line_id', 930000 + p_no, 'part_name', p_part, 'description', p_desc, 'notes', null,
    'quantity', 1, 'unit_price', p_total, 'discount', 0, 'line_total', p_total, 'line_tax', 0, 'taxable', false, 'internal', false,
    'option_id', null, 'option_name', null, 'option_selected', null, 'counted', true, 'raw', jsonb_build_object('Id', 930000 + p_no))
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
  select jsonb_build_object('id', p_id, 'contact_id', p_contact, 'customer_name', 'Link Customer ' || p_contact,
    'street', p_street, 'street2', null, 'city', 'Testville', 'state', 'PA', 'zip', '19001',
    'proposal_date', coalesce(p_date, coalesce(p_accepted, current_date) - 5), 'status', case when p_accepted is null then 'Open' else 'Accepted' end,
    'accepted_on', p_accepted, 'is_open', p_accepted is null, 'title', 'Proposal ' || p_id, 'service_name', 'Residential Retrofit',
    'description', null, 'service_price', 0, 'tax', 0,
    'total', (select coalesce(sum((x->>'line_total')::numeric), 0) from jsonb_array_elements(p_lines) x),
    'change_order_for', null, 'bundle_with', null, 'client_url', 'https://example.com/proposal/' || p_id,
    'head_hash', md5('pl ' || p_id || ' ' || coalesce(p_accepted::text, 'open') || ' ' || coalesce(p_date::text, '')), 'lines', p_lines) || p_extra
$$;
create function pg_temp.one(p_id bigint, p_part text, p_total numeric, p_desc text) returns jsonb language sql as $$
  select jsonb_build_array(pg_temp.ln(0, p_part, p_total, p_desc))
$$;
-- Saved as the update that holds the lock saves them (and links them).
create function pg_temp.apply(p jsonb, p_meta jsonb default '{}') returns jsonb language plpgsql as $$
declare v jsonb;
begin
  set local role service_role;
  select serviceminder_proposals_apply(current_setting('pl.run')::uuid, p, p_meta) into v;
  return v;
end $$;
-- A job's links ("93001:sold:koala,...") and its sold price.
create function pg_temp.links(p_ext text) returns text language sql as $$
  select coalesce(string_agg(proposal_id || ':' || state || ':' || set_by, ',' order by proposal_id), '(none)')
    from serviceminder_job_proposals where job_id = pg_temp.job_of(p_ext)
$$;
create function pg_temp.sold_total(p_ext text) returns numeric language sql as $$
  select sum(p.total) from serviceminder_job_sold_base b join serviceminder_proposals p on p.id = b.proposal_id
   where b.job_id = pg_temp.job_of(p_ext) and b.in_total
$$;
-- The office's choice, signed in as the office.
create function pg_temp.choose(p_ext text, p_proposal bigint, p_state text default 'sold', p_move boolean default false) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000d92', true);
  set local role authenticated;
  select serviceminder_job_choice(pg_temp.job_of(p_ext), p_proposal, p_state, p_move) into v;
  return v;
end $$;

-- The bookings: each install a booked job of its own.
select pg_temp.pl_book('9301', 'PL-601', 10, '66 Sample Row');    -- A: sold, then moved past the next install
select pg_temp.pl_book('9302', 'PL-601', 40, '66 Sample Row');    -- A: the customer's next install, its proposal still open
select pg_temp.pl_book('9303', 'PL-602', 7, '33 Sample Row');     -- B: a repeat customer, last summer's proposal
select pg_temp.pl_book('9304', 'PL-603', 7, '35 Sample Row');     -- B: an accepted proposal, then a newer open one
select pg_temp.pl_book('9305', 'PL-604', -3, '77 Sample Row');    -- C: installed 3 days ago, accepted yesterday
select pg_temp.pl_book('9306', 'PL-605', 10, '11 Sample Row');    -- D: one customer, two houses
select pg_temp.pl_book('9307', 'PL-605', 20, '22 Sample Row');
select pg_temp.pl_book('9308', 'PL-606', 5, '44 Sample Row');     -- E: two installs at one house, both sold before the first
select pg_temp.pl_book('9309', 'PL-606', 20, '44 Sample Row');
select pg_temp.pl_import() is not null as imported \gset
update jobs set status = 'in_progress', started_at = now() - interval '3 days' where id = pg_temp.job_of('9305');
do $$ begin
  assert (select count(distinct pg_temp.job_of(ext)) from pl_file) = 9, 'every install is a booked job of its own';
end $$;
-- The hard rule: proposals never change a quote, an appointment, a job or a booking.
select set_config('pl.rows', pg_temp.rows_md5(), false);

-- An update holds the lock (as the server's claim takes it).
update appointment_sync_state
   set connected = true, auto_sync = true, running_since = null, run_id = null, last_status = null, last_finished_at = null,
       last_success_at = null, last_error_kind = null, failures = 0
 where source = 'serviceminder';
set role service_role;
select appointment_sync_claim('now', 0, 0, 300) as run \gset
reset role;
select set_config('pl.run', :'run', false);

-- ---------------------------------------------------------------------------
-- A. An install moved past the customer's next install keeps its sold proposal
-- ---------------------------------------------------------------------------
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(93001, 'PL-601', current_date - 10, '66 Sample Row', pg_temp.sample(), '{"title": "Attic, basement and crawl space"}'),
  pg_temp.pr(93002, 'PL-601', null, '66 Sample Row', pg_temp.one(93002, 'Spray Foam Walls', 2200.00, 'Garage walls 300SQFT'), '{"title": "Garage walls"}'))) as a1 \gset
do $$ begin
  assert pg_temp.links('9301') = '93001:sold:koala' and pg_temp.sold_total('9301') = 4510.00,
    'the first install is sold on the accepted proposal, 4,510.00: ' || pg_temp.links('9301');
  assert pg_temp.links('9302') = '(none)', 'the next install waits for its own proposal (still open): ' || pg_temp.links('9302');
  assert pg_temp.rows_md5() = current_setting('pl.rows'), 'no quote, appointment, job or booking changed by the links';
end $$;
select pg_temp.job_of('9301') as ja, pg_temp.job_of('9302') as jb \gset
select set_config('pl.ja', :'ja', false), set_config('pl.jb', :'jb', false);
-- ServiceMinder moves the first install 60 days out, past the next one (40 days out). (The import
-- changes the booking and its job; the proposals change nothing from here on either.)
select pg_temp.pl_book('9301', 'PL-601', 60, '66 Sample Row');
select pg_temp.pl_import() is not null as moved \gset
select set_config('pl.rows', pg_temp.rows_md5(), false);
select pg_temp.apply('[]') as a2 \gset
do $$ begin
  assert pg_temp.job_of('9301') = current_setting('pl.ja')::uuid and pg_temp.job_of('9302') = current_setting('pl.jb')::uuid, 'still the same two jobs';
  assert pg_temp.links('9301') = '93001:sold:koala' and pg_temp.sold_total('9301') = 4510.00,
    'moved past the next install, the job keeps its sold proposal: ' || pg_temp.links('9301');
  assert pg_temp.links('9302') = '(none)' and pg_temp.sold_total('9302') is null,
    'and the next install does not take it: ' || pg_temp.links('9302');
end $$;
-- Its own proposal accepted, before either install's day: two accepted proposals, not bundled, for
-- two installs at one house. Koala keeps a sale only while a fresh read would still make it (tests/sql
-- 97 E): it cannot tell which is which, so both are possible on both installs (never one install's
-- proposal sold on the other). The office chooses once; the other install takes the one left.
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(93002, 'PL-601', current_date, '66 Sample Row', pg_temp.one(93002, 'Spray Foam Walls', 2200.00, 'Garage walls 300SQFT'), '{"title": "Garage walls"}'))) as a3 \gset
do $$ begin
  assert pg_temp.links('9301') = '93001:possible:koala,93002:possible:koala' and pg_temp.links('9302') = '93001:possible:koala,93002:possible:koala',
    'both possible on both installs, nothing sold by a guess: ' || pg_temp.links('9301') || ' / ' || pg_temp.links('9302');
end $$;
select pg_temp.choose('9301', 93001) as a4 \gset
do $$ begin
  assert pg_temp.links('9301') = '93001:sold:office' and pg_temp.links('9302') = '93002:sold:koala',
    'each install its own proposal: ' || pg_temp.links('9301') || ' / ' || pg_temp.links('9302');
end $$;

-- ---------------------------------------------------------------------------
-- B. A repeat customer: an old accepted proposal is never sold on the new install by itself
-- ---------------------------------------------------------------------------
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(93010, 'PL-602', current_date - 100, '33 Sample Row', pg_temp.one(93010, 'Closed Cell 2" LP', 2300.00, 'Crawl space walls 210SQFT'), '{"title": "Last summer: crawl space walls"}'),
  pg_temp.pr(93011, 'PL-602', null, '33 Sample Row', pg_temp.sample(), '{"title": "This month: attic"}', current_date - 20),
  pg_temp.pr(93020, 'PL-603', current_date - 40, '35 Sample Row', pg_temp.one(93020, 'Fiberglass', 1500.00, 'Attic 600SQFT'), '{"title": "Attic"}'),
  pg_temp.pr(93021, 'PL-603', null, '35 Sample Row', pg_temp.one(93021, 'Cellulose', 1700.00, 'Attic 600SQFT'), '{"title": "Attic again"}', current_date - 10))) as b1 \gset
do $$ begin
  assert pg_temp.links('9303') = '93010:possible:koala' and pg_temp.sold_total('9303') is null,
    'accepted 100 days before the install, with a newer proposal still open: possible, the office chooses: ' || pg_temp.links('9303');
  assert pg_temp.links('9304') = '93020:possible:koala' and pg_temp.sold_total('9304') is null,
    'a newer proposal written since it was accepted, still open: possible: ' || pg_temp.links('9304');
end $$;
-- What the crew reads of that job: nothing (no proposal is sold on it).
set role authenticated;
select set_config('request.jwt.claim.sub', :'crewa', false);
do $$ begin
  assert (select count(*) from crew_serviceminder_scope_view where job_id = pg_temp.job_of('9303')) = 0, 'the crew sees no crawl space scope on the attic job';
end $$;
reset role;
select set_config('request.jwt.claim.sub', '', false);
-- The new proposal accepted before the install: two accepted proposals, not bundled, one over 90
-- days old. Koala does not guess (it may be last summer's work, or this install's main proposal with
-- an add-on): both possible, the office chooses with one tap.
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(93011, 'PL-602', current_date - 1, '33 Sample Row', pg_temp.sample(), '{"title": "This month: attic"}', current_date - 20))) as b2 \gset
do $$ begin
  assert pg_temp.links('9303') = '93010:possible:koala,93011:possible:koala' and pg_temp.sold_total('9303') is null,
    'the new proposal accepted beside last summer''s: both possible, none sold by itself: ' || pg_temp.links('9303');
end $$;
select pg_temp.choose('9303', 93011) as b3 \gset
do $$ begin
  assert pg_temp.links('9303') = '93011:sold:office' and pg_temp.sold_total('9303') = 4510.00,
    'the office chose the new proposal: sold, 4,510.00; last summer''s is no longer possible: ' || pg_temp.links('9303');
end $$;
set role authenticated;
select set_config('request.jwt.claim.sub', :'crewa', false);
do $$ begin
  assert (select string_agg(part, ',' order by sort, proposal_id, line_no) from crew_serviceminder_scope_view where job_id = pg_temp.job_of('9303'))
       = 'Fiberglass,Insulation Removal and Disposal,Home Air Sealing,Closed Cell 2" LP,Closed Cell 2" LP',
    'the crew sees the attic scope, no rebate or Sales line';
end $$;
reset role;
select set_config('request.jwt.claim.sub', '', false);

-- ---------------------------------------------------------------------------
-- C. Installed 3 days ago, accepted in ServiceMinder yesterday (entered late)
-- ---------------------------------------------------------------------------
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(93031, 'PL-604', current_date - 1, '77 Sample Row', pg_temp.sample(), '{"title": "Attic"}', current_date - 20))) as c1 \gset
do $$ begin
  assert pg_temp.links('9305') = '93031:sold:koala' and pg_temp.sold_total('9305') = 4510.00,
    'accepted a day after the install began (within a few days): sold: ' || pg_temp.links('9305');
end $$;

-- ---------------------------------------------------------------------------
-- D. One customer, two houses: each install gets its own house's proposal
-- ---------------------------------------------------------------------------
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(93040, 'PL-605', current_date - 10, '11 Sample Row', pg_temp.sample(), '{"title": "First house"}'),
  pg_temp.pr(93041, 'PL-605', current_date - 5, '22 Sample Row', pg_temp.one(93041, 'Fiberglass', 1900.00, 'Attic 800SQFT'), '{"title": "Second house"}'))) as d1 \gset
do $$ begin
  assert pg_temp.links('9306') = '93040:sold:koala' and pg_temp.sold_total('9306') = 4510.00, 'the first house''s install: its proposal: ' || pg_temp.links('9306');
  assert pg_temp.links('9307') = '93041:sold:koala' and pg_temp.sold_total('9307') = 1900.00,
    'the second house''s install: its own, though accepted before the first install''s day: ' || pg_temp.links('9307');
end $$;

-- ---------------------------------------------------------------------------
-- E. Two installs at one house, both proposals accepted before the first: the office chooses for
--    the first, and the second takes the other one
-- ---------------------------------------------------------------------------
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(93050, 'PL-606', current_date - 10, '44 Sample Row', pg_temp.sample(), '{"title": "Attic"}'),
  pg_temp.pr(93051, 'PL-606', current_date - 8, '44 Sample Row', pg_temp.one(93051, 'Spray Foam Walls', 1800.00, 'Basement walls 300SQFT'),
             '{"title": "Basement"}'),
  pg_temp.pr(93052, 'PL-606', current_date - 7, '44 Sample Row', pg_temp.one(93052, 'Baffles', 120.00, 'Baffles at every rafter bay'),
             '{"title": "Change order: baffles", "change_order_for": 93050}'))) as e1 \gset
do $$ begin
  assert pg_temp.links('9308') = '93050:possible:koala,93051:possible:koala', 'two accepted for the first install: both possible: ' || pg_temp.links('9308');
end $$;
select pg_temp.choose('9308', 93050) as e2 \gset
select pg_temp.apply('[]') as e3 \gset
do $$ begin
  assert pg_temp.links('9308') = '93050:sold:office' and pg_temp.sold_total('9308') = 4630.00,
    'the office chose the attic for the first install (with its change order): ' || pg_temp.links('9308');
  assert pg_temp.links('9309') = '93051:sold:koala' and pg_temp.sold_total('9309') = 1800.00,
    'the second install takes the other one, and every update keeps it so: ' || pg_temp.links('9309');
end $$;

-- ---------------------------------------------------------------------------
-- F. A proposal is sold on one job only
-- ---------------------------------------------------------------------------
do $$ begin
  assert exists (select 1 from pg_indexes where indexname = 'serviceminder_proposal_links_one_sold'), 'one sold job per proposal (unique index)';
  begin
    perform pg_temp.choose('9309', 93050);
    assert false, 'a proposal the office chose for one job was sold on another too';
  exception when unique_violation then
    assert sqlerrm ~ 'already sold on another job' and sqlerrm ~ to_char(current_date + 5, 'FMMon FMDD'), 'the error names that job by its day: ' || sqlerrm;
  end;
  begin
    perform pg_temp.choose('9302', 93001);
    assert false, 'a proposal Koala sold on one job was put on another without asking';
  exception when unique_violation then null;
  end;
  -- A change order counted on another job is refused as well.
  begin
    perform pg_temp.choose('9309', 93052);
    assert false, 'a change order counted on one job was sold on another too';
  exception when unique_violation then null;
  end;
  assert pg_temp.links('9308') = '93050:sold:office' and pg_temp.links('9309') = '93051:sold:koala' and pg_temp.links('9302') = '93002:sold:koala',
    'nothing changed by the refused choices';
end $$;
-- Moved when asked: the other job no longer has it; audited on both jobs.
select pg_temp.choose('9309', 93050, 'sold', true) as moved \gset
do $$ begin
  assert pg_temp.links('9309') = '93050:sold:office', 'moved: the attic is sold on the second install: ' || pg_temp.links('9309');
  assert not exists (select 1 from serviceminder_job_proposals where job_id = pg_temp.job_of('9308') and proposal_id = 93050 and state = 'sold'),
    'and no longer on the first: ' || pg_temp.links('9308');
  assert pg_temp.links('9308') = '93051:sold:koala', 'the first install now takes the one left: ' || pg_temp.links('9308');
  assert (select count(*) from audit_log where action = 'serviceminder.proposal_moved' and row_id = pg_temp.job_of('9308')::text
            and context->>'proposal_id' = '93050' and context->>'to_job' = pg_temp.job_of('9309')::text) = 1,
    'the move is audited on the job it left';
  assert (select count(*) from audit_log where action = 'serviceminder.proposal_chosen' and row_id = pg_temp.job_of('9309')::text
            and context->>'proposal_id' = '93050' and context->'moved_from' = jsonb_build_array(pg_temp.job_of('9308'))) = 1,
    'and on the job it went to';
  assert not exists (select proposal_id from serviceminder_job_proposals where state = 'sold' group by proposal_id having count(*) > 1)
     and not exists (select proposal_id from serviceminder_job_sold_base group by proposal_id having count(*) > 1),
    'no proposal is sold, or counted, on two jobs';
end $$;
-- The change order moves out of the job it was counted on (not this job there).
select pg_temp.choose('9308', 93052, 'sold', true) as moved_co \gset
do $$ begin
  assert (select state || ':' || set_by from serviceminder_job_proposals where job_id = pg_temp.job_of('9309') and proposal_id = 93052) = 'not_this_job:office',
    'the change order is marked not this job on the job it was counted on';
  assert not exists (select proposal_id from serviceminder_job_sold_base group by proposal_id having count(*) > 1), 'still counted on one job only';
end $$;
do $$ begin
  assert pg_temp.rows_md5() = current_setting('pl.rows'), 'no quote, appointment, job or booking changed by links or choices';
end $$;

-- More installs, booked now (the import changes bookings and jobs; the proposals change none).
select pg_temp.pl_book('9310', 'PL-607', 10, '55 Sample Row');   -- H: two installs at one house
select pg_temp.pl_book('9311', 'PL-607', 40, '55 Sample Row');
select pg_temp.pl_book('9312', 'PL-608', 10, '57 Sample Row');   -- H: one install, an old main proposal and a new add-on
select pg_temp.pl_book('9313', 'PL-609', 10, '59 Sample Row');   -- I: sold, then moved 80 days out
select pg_temp.pl_book('9314', 'PL-610', 12, '61 Sample Row');   -- J: bundled proposals
select pg_temp.pl_book('9315', 'PL-611', 10, '63 Sample Row');   -- K: two jobs that become one
select pg_temp.pl_book('9316', 'PL-611', 25, '63 Sample Row');
select pg_temp.pl_import() is not null as booked_more \gset
do $$ begin
  assert (select count(distinct pg_temp.job_of(ext)) from pl_file where ext between '9310' and '9316') = 7, 'each new install a booked job of its own';
end $$;
select set_config('pl.rows', pg_temp.rows_md5(), false);

-- ---------------------------------------------------------------------------
-- H. Two accepted proposals, not bundled, one of them over 90 days old: never a guess
-- ---------------------------------------------------------------------------
select pg_temp.apply(jsonb_build_array(
  -- PL-607: the attic sold 95 days ago, the basement 2 days ago; two installs (day +10, day +40).
  pg_temp.pr(93060, 'PL-607', current_date - 95, '55 Sample Row', pg_temp.one(93060, 'Fiberglass', 2700.00, 'Attic R-49 1050SQFT'), '{"title": "Attic"}'),
  pg_temp.pr(93061, 'PL-607', current_date - 2, '55 Sample Row', pg_temp.one(93061, 'Closed Cell 2" LP', 1200.00, 'Basement walls 210SQFT'), '{"title": "Basement"}'),
  -- PL-608: the owner's sample sold 95 days ago, and a 300.00 add-on accepted yesterday as a proposal of its own.
  pg_temp.pr(93070, 'PL-608', current_date - 95, '57 Sample Row', pg_temp.sample(), '{"title": "Attic, basement and crawl space"}'),
  pg_temp.pr(93071, 'PL-608', current_date - 1, '57 Sample Row', pg_temp.one(93071, 'Bath Fan Vent', 300.00, 'Vent the bath fan to the roof'), '{"title": "Add-on: bath fan"}'))) as h1 \gset
do $$ begin
  assert pg_temp.links('9310') = '93060:possible:koala,93061:possible:koala' and pg_temp.sold_total('9310') is null,
    'the first install: both possible, the basement is not sold on the attic job: ' || pg_temp.links('9310');
  assert pg_temp.links('9311') = '93060:possible:koala,93061:possible:koala' and pg_temp.sold_total('9311') is null,
    'the second install: both possible too: ' || pg_temp.links('9311');
  assert pg_temp.links('9312') = '93070:possible:koala,93071:possible:koala' and pg_temp.sold_total('9312') is null,
    'the old main proposal and the new add-on: both possible, not the add-on sold alone at 300.00: ' || pg_temp.links('9312');
end $$;
set role authenticated;
select set_config('request.jwt.claim.sub', :'crewa', false);
do $$ begin
  assert (select count(*) from crew_serviceminder_scope_view where job_id in (pg_temp.job_of('9310'), pg_temp.job_of('9311'), pg_temp.job_of('9312'))) = 0,
    'the crew is told no scope until the office chooses (never the basement on the attic job)';
end $$;
reset role;
select set_config('request.jwt.claim.sub', '', false);
-- The office chooses: each install its own; the main proposal and the add-on both on the one install.
select pg_temp.choose('9310', 93060) as h2 \gset
do $$ begin
  assert pg_temp.links('9310') = '93060:sold:office' and pg_temp.sold_total('9310') = 2700.00, 'the attic on the first install: ' || pg_temp.links('9310');
  assert pg_temp.links('9311') = '93061:sold:koala' and pg_temp.sold_total('9311') = 1200.00,
    'and the second install takes the one left (no older one beside it now): ' || pg_temp.links('9311');
end $$;
select pg_temp.choose('9312', 93070) as h3 \gset
select pg_temp.choose('9312', 93071) as h4 \gset
select pg_temp.apply('[]') as h5 \gset
do $$ begin
  assert pg_temp.links('9312') = '93070:sold:office,93071:sold:office' and pg_temp.sold_total('9312') = 4810.00,
    'the main proposal and the add-on: 4,510.00 + 300.00, kept by the next update: ' || pg_temp.links('9312');
end $$;

-- ---------------------------------------------------------------------------
-- I. Koala's sold link stays when ServiceMinder moves the install more than 90 days after the sale
-- ---------------------------------------------------------------------------
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(93080, 'PL-609', current_date - 20, '59 Sample Row', pg_temp.one(93080, 'Fiberglass', 2000.00, 'Attic 800SQFT'), '{"title": "Attic"}'))) as i1 \gset
do $$ begin
  assert pg_temp.links('9313') = '93080:sold:koala' and pg_temp.sold_total('9313') = 2000.00, 'sold on the install: ' || pg_temp.links('9313');
end $$;
select set_config('pl.ji', pg_temp.job_of('9313')::text, false);
select pg_temp.pl_book('9313', 'PL-609', 80, '59 Sample Row');
select pg_temp.pl_import() is not null as moved_far \gset
select set_config('pl.rows', pg_temp.rows_md5(), false);
select pg_temp.apply('[]') as i2 \gset
do $$ begin
  assert pg_temp.job_of('9313') = current_setting('pl.ji')::uuid, 'the same job, 80 days out (100 days after the sale)';
  assert pg_temp.links('9313') = '93080:sold:koala' and pg_temp.sold_total('9313') = 2000.00,
    'nothing about the sale changed: still sold, 2,000.00, the crew''s scope kept: ' || pg_temp.links('9313');
end $$;

-- ---------------------------------------------------------------------------
-- J. A bundled proposal counts only once it is accepted (as a change order)
-- ---------------------------------------------------------------------------
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(93090, 'PL-610', current_date - 15, '61 Sample Row', pg_temp.one(93090, 'Fiberglass', 2700.00, 'Attic 1050SQFT'), '{"title": "Attic"}'),
  -- Bundled with it and declined by the customer.
  pg_temp.pr(93091, 'PL-610', null, '61 Sample Row', pg_temp.one(93091, 'Spray Foam Walls', 3500.00, 'Basement walls 400SQFT'),
             '{"title": "Basement walls", "bundle_with": 93090, "status": "Declined", "is_open": false}', current_date - 20),
  -- A change order the customer declined.
  pg_temp.pr(93092, 'PL-610', null, '61 Sample Row', pg_temp.one(93092, 'Garage Ceiling Batts', 500.00, 'Garage 300SQFT'),
             '{"title": "Change order: garage", "change_order_for": 93090, "status": "Declined", "is_open": false}', current_date - 10),
  -- Bundled with it as an alternative the customer has not chosen (still open, no accepted date).
  pg_temp.pr(93093, 'PL-610', null, '61 Sample Row', pg_temp.one(93093, 'Cellulose', 3100.00, 'Attic cellulose R-49 1050SQFT'),
             '{"title": "Attic: cellulose instead", "bundle_with": 93090}', current_date - 20))) as j1 \gset
do $$ begin
  assert pg_temp.links('9314') = '93090:sold:koala', 'the accepted proposal is sold: ' || pg_temp.links('9314');
  assert (select string_agg(proposal_id || ':' || role || ':' || in_total, ',' order by proposal_id) from serviceminder_job_sold_base where job_id = pg_temp.job_of('9314'))
       = '93090:sold:true,93091:bundled:false,93092:change_order:false,93093:bundled:false',
    'listed with it, not counted: the declined bundle, the declined change order, the alternative not chosen';
  assert pg_temp.sold_total('9314') = 2700.00, 'the sold price is the accepted one only: ' || pg_temp.sold_total('9314');
end $$;
set role authenticated;
select set_config('request.jwt.claim.sub', :'crewa', false);
do $$ begin
  assert (select string_agg(part, ',' order by sort, proposal_id, line_no) from crew_serviceminder_scope_view where job_id = pg_temp.job_of('9314')) = 'Fiberglass',
    'the crew is not told to spray the basement walls, nor to blow cellulose';
end $$;
reset role;
select set_config('request.jwt.claim.sub', '', false);
-- The customer accepts the bundled one too: now it counts, and the crew sees it.
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(93091, 'PL-610', current_date, '61 Sample Row', pg_temp.one(93091, 'Spray Foam Walls', 3500.00, 'Basement walls 400SQFT'),
             '{"title": "Basement walls", "bundle_with": 93090}', current_date - 20))) as j2 \gset
do $$ begin
  assert pg_temp.sold_total('9314') = 6200.00, 'accepted: 2,700.00 + 3,500.00: ' || pg_temp.sold_total('9314');
end $$;
set role authenticated;
select set_config('request.jwt.claim.sub', :'crewa', false);
do $$ begin
  assert (select string_agg(part, ',' order by sort, proposal_id, line_no) from crew_serviceminder_scope_view where job_id = pg_temp.job_of('9314')) = 'Fiberglass,Spray Foam Walls',
    'and on the crew''s scope';
end $$;
reset role;
select set_config('request.jwt.claim.sub', '', false);

-- ---------------------------------------------------------------------------
-- K. Two booked jobs that become one keep the office's choices of both
-- ---------------------------------------------------------------------------
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(93100, 'PL-611', current_date - 20, '63 Sample Row', pg_temp.one(93100, 'Fiberglass', 2700.00, 'Attic 1050SQFT'), '{"title": "Attic"}'),
  pg_temp.pr(93101, 'PL-611', current_date - 10, '63 Sample Row', pg_temp.one(93101, 'Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT'), '{"title": "Crawl space"}'))) as k1 \gset
select pg_temp.choose('9315', 93100) as k2 \gset
select pg_temp.choose('9316', 93101) as k3 \gset
select set_config('pl.jk1', pg_temp.job_of('9315')::text, false), set_config('pl.jk2', pg_temp.job_of('9316')::text, false);
do $$ begin
  assert pg_temp.links('9315') = '93100:sold:office' and pg_temp.links('9316') = '93101:sold:office', 'the office chose one for each job';
end $$;
-- ServiceMinder moves the second booking to the day after the first: Koala makes the two jobs one.
select pg_temp.pl_book('9316', 'PL-611', 11, '63 Sample Row');
select pg_temp.pl_import() is not null as merged \gset
select set_config('pl.rows', pg_temp.rows_md5(), false);
do $$ begin
  assert pg_temp.job_of('9315') = pg_temp.job_of('9316') and pg_temp.job_of('9315') = current_setting('pl.jk1')::uuid
     and not exists (select 1 from jobs where id = current_setting('pl.jk2')::uuid), 'one job now: the first one stays';
  assert pg_temp.links('9315') = '93100:sold:office,93101:sold:office' and pg_temp.sold_total('9315') = 3900.00,
    'both of the office''s choices on it (each kept on its own install''s booking): 2,700.00 + 1,200.00: ' || pg_temp.links('9315');
end $$;
select pg_temp.apply('[]') as k4 \gset
do $$ begin
  assert pg_temp.links('9315') = '93100:sold:office,93101:sold:office' and pg_temp.sold_total('9315') = 3900.00,
    'and the next update keeps them: ' || pg_temp.links('9315');
  assert pg_temp.rows_md5() = current_setting('pl.rows'), 'no quote, appointment, job or booking changed by the proposals';
end $$;
-- Koala's own sale on the job that stays, the office's choice on the one that goes: both stay sold,
-- each as who made it (Koala's kept from the merge: tests/sql/94 has the rest).
select pg_temp.pl_book('9317', 'PL-612', 10, '65 Sample Row');
select pg_temp.pl_book('9318', 'PL-612', 25, '65 Sample Row');
select pg_temp.pl_import() is not null as booked_k2 \gset
select set_config('pl.rows', pg_temp.rows_md5(), false);
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(93110, 'PL-612', current_date - 20, '65 Sample Row', pg_temp.one(93110, 'Fiberglass', 2700.00, 'Attic 1050SQFT'), '{"title": "Attic"}'))) as k5 \gset
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(93111, 'PL-612', current_date - 1, '65 Sample Row', pg_temp.one(93111, 'Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT'), '{"title": "Crawl space"}'))) as k6 \gset
select pg_temp.choose('9318', 93111) as k7 \gset
select set_config('pl.jk3', pg_temp.job_of('9317')::text, false), set_config('pl.jk4', pg_temp.job_of('9318')::text, false);
do $$ begin
  assert pg_temp.links('9317') = '93110:sold:koala' and pg_temp.links('9318') = '93111:sold:office',
    'Koala sold the attic on the first job, the office chose the crawl space for the second: ' || pg_temp.links('9317') || ' / ' || pg_temp.links('9318');
end $$;
select pg_temp.pl_book('9318', 'PL-612', 11, '65 Sample Row');
select pg_temp.pl_import() is not null as merged_k2 \gset
select set_config('pl.rows', pg_temp.rows_md5(), false);
select pg_temp.apply('[]') as k8 \gset
do $$ begin
  assert pg_temp.job_of('9317') = pg_temp.job_of('9318') and pg_temp.job_of('9317') = current_setting('pl.jk3')::uuid, 'one job now';
  assert pg_temp.links('9317') = '93110:sold:koala,93111:sold:office' and pg_temp.sold_total('9317') = 3900.00,
    'both sales stay on it, each as who made it, after the next update too: ' || pg_temp.links('9317');
end $$;
-- A job deleted outright: the choices stay with the install's bookings, and are on the job the
-- bookings are on next (the booking sync makes one for them, as the next import's change does).
delete from jobs where id = current_setting('pl.jk3')::uuid;
do $$ begin
  assert not exists (select 1 from serviceminder_job_proposals where job_id = current_setting('pl.jk3')::uuid), 'nothing left on the job';
  assert (select count(*) from serviceminder_proposal_links where proposal_id = 93111 and state = 'sold' and set_by = 'office') = 1,
    'the office''s choice is not lost';
end $$;
select cardinality(sync_booked_jobs()) as rebooked_k2 \gset
select set_config('pl.rows', pg_temp.rows_md5(), false);
do $$ begin
  assert pg_temp.job_of('9317') is not null and pg_temp.job_of('9317') <> current_setting('pl.jk3')::uuid, 'the bookings are on a job again';
  assert pg_temp.links('9317') = '93110:sold:koala,93111:sold:office' and pg_temp.links('9318') = pg_temp.links('9317'),
    'with both sales on it: ' || pg_temp.links('9317') || ' / ' || pg_temp.links('9318');
end $$;

-- ---------------------------------------------------------------------------
-- G. The proposals' own lock: taken while the update holds the appointments' lock, it lets the
--    update record its appointments first and save the proposals after
-- ---------------------------------------------------------------------------
set role service_role;
do $$
declare
  v_run uuid := current_setting('pl.run')::uuid;
  v_other uuid;
begin
  assert not serviceminder_proposals_claim(gen_random_uuid(), 300), 'an update that does not hold the appointments'' lock takes no proposals lock';
  assert serviceminder_proposals_claim(v_run, 300), 'the update holding the lock takes the proposals'' lock';
  assert appointment_sync_finish(v_run, '{"status": "ok", "via": "download", "complete": true, "counts": {}}'), 'the appointments are recorded (their lock freed)';
  -- Another update may run now; it does not get the proposals while the first one reads them.
  v_other := appointment_sync_claim('now', 0, 0, 300);
  assert v_other is not null, 'another update takes the appointments'' lock';
  assert not serviceminder_proposals_claim(v_other, 300), 'but not the proposals'' lock';
  begin
    perform serviceminder_proposals_apply(v_other, '[]', '{}');
    assert false, 'the other update saved proposals';
  exception when sqlstate '55000' then null;
  end;
  assert not serviceminder_proposals_finish(v_other, '{"status": "ok", "mode": "changes", "complete": true}'), 'nor records a read';
  -- The first update saves and records its proposals, then lets go.
  assert (serviceminder_proposals_apply(v_run, '[]', '{}')->>'listed') = '0', 'the first update saves its proposals after its appointments were recorded';
  assert serviceminder_proposals_finish(v_run, jsonb_build_object('status', 'ok', 'mode', 'changes', 'complete', true, 'changes_from', now())), 'and records the read';
  assert (select run_id is null and last_trigger = 'now' and last_status = 'ok' from serviceminder_proposal_sync where source = 'serviceminder'), 'its lock freed, the read recorded';
  assert not serviceminder_proposals_finish(v_run, '{"status": "ok", "mode": "changes", "complete": true}'), 'once only';
  -- The other update then may.
  assert serviceminder_proposals_claim(v_other, 300), 'the other update now takes the proposals'' lock';
  assert serviceminder_proposals_release(v_other), 'and lets it go without reading (waiting after failures)';
  assert (select run_id is null from serviceminder_proposal_sync where source = 'serviceminder'), 'freed';
  assert appointment_sync_finish(v_other, '{"status": "ok", "via": "download", "complete": true, "counts": {}}'), 'the other update finishes';
end $$;
reset role;
do $$ begin
  assert pg_temp.rows_md5() = current_setting('pl.rows'), 'no quote, appointment, job or booking changed';
end $$;
delete from app_settings where key = 'schedule.source';
\echo '  ok'

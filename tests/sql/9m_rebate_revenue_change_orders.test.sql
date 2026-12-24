-- Rebate revenue, change orders (20261223000001_rebate_revenue.sql; docs/rebate-revenue.md; the sixth review).
-- What a change order's lines say of the rebates the program pays, where 9k_rebate_revenue.test.sql stops:
--   A. Sales work a change order ADDS whose words mention the rebate ("Baffles required by rebate") is
--      work: it takes no rebate back, whether the proposal prices the same work or not, and a later
--      change order that takes some of it off takes off work; what says a rebate is taken back (its
--      words, a rebate given at that amount or in those words) still does;
--   B. a change order counted on a job of its own whose rebate lines depend on a proposal Koala has not
--      the lines of (ServiceMinder refused them, or they are not read yet, or the proposal is not read
--      at all): what the program pays and the revenue are not known, never a full figure without the
--      rebate taken back; a change order that says nothing of a rebate keeps its figure;
--   C. a change order the customer never accepted (open or declined) says nothing of how an accepted
--      one reads: it is not in the sold price;
--   D. work in a "bonus room" at the very amount of the bonus rebate is work.
-- Made-up customers, streets and 555 numbers. Every id here is new: bookings RW0x on a source of their
-- own (serviceminder.pk9m), customers RW-7xx, proposals 681xxx.

\set office '00000000-0000-0000-0000-0000000f1701'
\set owner  '00000000-0000-0000-0000-0000000f1702'
\set crewa  '00000000-0000-0000-0000-0000000f1703'
insert into auth.users (id) values (:'office'), (:'owner'), (:'crewa');
insert into profiles (id, role, full_name) values
  (:'office', 'office', 'Office PK9M'), (:'owner', 'owner', 'Owner PK9M'), (:'crewa', 'crew', 'Crew Lead PK9M-A');
insert into crews (id, name, size, blended_hourly_cost) values ('f1700000-0000-0000-0000-00000000000a', 'Crew PK9M-A', 2, 35);
insert into crew_members (crew_id, profile_id, is_lead) values ('f1700000-0000-0000-0000-00000000000a', :'crewa', true);
insert into app_settings (key, value) values ('schedule.source', '"serviceminder"') on conflict (key) do update set value = excluded.value;
select set_config('px.source', 'serviceminder.pk9m', false), set_config('px.office', :'office', false), set_config('px.owner', :'owner', false),
       set_config('px.crewa', :'crewa', false), set_config('px.crewb', :'crewa', false),
       set_config('px.crew_a_id', 'f1700000-0000-0000-0000-00000000000a', false),
       set_config('px.crew_b_id', 'f1700000-0000-0000-0000-00000000000a', false) \gset
\ir proposal_links_helpers.psql
select value::text as settings_before from app_settings where key = 'rebate_revenue' \gset
select set_config('px.settings', :'settings_before', false) \gset

-- What p_profile reads of the job of p_ext: "customer pays | the program pays | sales tax | revenue" ("-" for none).
create function pg_temp.money(p_ext text, p_profile text) returns text language plpgsql as $$
declare v text;
begin
  perform pg_temp.as_user(p_profile);
  set local role authenticated;
  select coalesce(max(coalesce(s.sold_total::text, '-') || ' | ' || coalesce(s.program_rebates::text, '-') || ' | ' || coalesce(s.sales_tax::text, '-')
                      || ' | ' || coalesce(s.revenue::text, '-')), '(no row)') into v
    from serviceminder_job_revenue(array[pg_temp.job_of(p_ext)]) s;
  reset role;
  return v;
end $$;
-- The lines of a proposal the program pays for (or takes back), as p_profile reads them: "7:program:900.00,...".
create function pg_temp.rebate_lines(p_proposal bigint, p_profile text) returns text language plpgsql as $$
declare v text;
begin
  perform pg_temp.as_user(p_profile);
  set local role authenticated;
  select coalesce(string_agg(l.line_no || ':' || l.reads_as || ':' || l.amount, ',' order by l.line_no), '(none)') into v
    from serviceminder_rebate_lines(array[p_proposal]) l;
  reset role;
  return v;
end $$;
-- The owner saves the choices (as the Rebate programs page does).
create function pg_temp.choose(p_profile text, p_parts jsonb) returns int language plpgsql as $$
declare n int;
begin
  perform pg_temp.as_user(p_profile);
  set local role authenticated;
  update app_settings set value = jsonb_build_object('payer', 'Energize Delaware', 'parts', p_parts) where key = 'rebate_revenue';
  get diagnostics n = row_count;
  reset role;
  return n;
end $$;
-- A part on the owner's list as p_profile reads it: "name|proposals|the rule's answer|choice|what holds|adds_only".
create function pg_temp.part(p_key text, p_profile text) returns text language plpgsql as $$
declare v text;
begin
  perform pg_temp.as_user(p_profile);
  set local role authenticated;
  select coalesce(max(p.name || '|' || p.proposals || '|' || p.default_paid_by || '|' || coalesce(p.choice, '-') || '|' || p.paid_by || '|' || p.adds_only), '(not listed)') into v
    from serviceminder_rebate_parts() p where p.part_key = p_key;
  reset role;
  return v;
end $$;

-- The proposal a job's revenue waits for ("-" for none).
create function pg_temp.waits_for(p_ext text) returns text language plpgsql as $$
declare v text;
begin
  perform pg_temp.as_user(current_setting('px.office'));
  set local role authenticated;
  select coalesce(max(s.waits_for::text), '-') into v from serviceminder_job_revenue(array[pg_temp.job_of(p_ext)]) s;
  reset role;
  return v;
end $$;

select pg_temp.book('RW01', 'RW-701', 5, '62 Specimen Court');
select pg_temp.book('RW02', 'RW-702', 6, '64 Specimen Court');
select pg_temp.book('RW03', 'RW-703', 7, '66 Specimen Court');
select pg_temp.book('RW04', 'RW-704', 8, '68 Specimen Court');
select pg_temp.book('RW05', 'RW-705', 9, '70 Specimen Court');
select pg_temp.book('RW06', 'RW-706', 10, '72 Specimen Court');
select pg_temp.book('RW07', 'RW-707', 11, '74 Specimen Court');
select pg_temp.book('RW08', 'RW-708', 12, '76 Specimen Court');
select pg_temp.book('RW09', 'RW-709', 13, '78 Specimen Court');
select pg_temp.book('RW10', 'RW-710', 14, '80 Specimen Court');
select pg_temp.book('RW11', 'RW-711', 15, '82 Specimen Court');
select pg_temp.book('RW12', 'RW-712', 16, '84 Specimen Court');
select pg_temp.book('RW13', 'RW-713', 17, '86 Specimen Court');
select pg_temp.book('RW14', 'RW-714', 18, '88 Specimen Court');
select pg_temp.book('RW15', 'RW-715', 60, '90 Specimen Court');
select pg_temp.book('RW16', 'RW-715', 35, '90 Specimen Court');
select pg_temp.book('RW17', 'RW-717', 61, '94 Specimen Court');
select pg_temp.book('RW18', 'RW-717', 36, '94 Specimen Court');
select pg_temp.book('RW19', 'RW-719', 62, '98 Specimen Court');
select pg_temp.book('RW20', 'RW-719', 37, '98 Specimen Court');
select pg_temp.book('RW21', 'RW-721', 63, '102 Specimen Court');
select pg_temp.book('RW22', 'RW-721', 38, '102 Specimen Court');
select pg_temp.sync() is not null as booked \gset
select pg_temp.apply(jsonb_build_array(
  -- A: the proposal prices the very same Sales work.
  pg_temp.pr(681011, 'RW-701', current_date - 10, jsonb_build_array(pg_temp.ln(0, 'Fiberglass', 3000.00, 'Attic 1200SQFT'), pg_temp.ln(1, 'R-30 Rebate', -1100.00, 'R-30'), pg_temp.ln(2, 'Sales', 200.00, 'Baffles required by rebate 20 EA'))),
  pg_temp.pr(681012, 'RW-701', current_date - 5, jsonb_build_array(pg_temp.ln(0, 'Sales', 200.00, 'Baffles required by rebate 20 EA')),
             '{"change_order_for": 681011}'),
  -- A: the same work in another size.
  pg_temp.pr(681021, 'RW-702', current_date - 10, jsonb_build_array(pg_temp.ln(0, 'Fiberglass', 3000.00, 'Attic 1200SQFT'), pg_temp.ln(1, 'R-30 Rebate', -1100.00, 'R-30'), pg_temp.ln(2, 'Sales', 200.00, 'Baffles required by rebate 20 EA'))),
  pg_temp.pr(681022, 'RW-702', current_date - 5, jsonb_build_array(pg_temp.ln(0, 'Sales', 100.00, 'Baffles required by rebate 10 EA')),
             '{"change_order_for": 681021}'),
  -- A: the proposal has no such work, and a bonus rebate.
  pg_temp.pr(681031, 'RW-703', current_date - 10, jsonb_build_array(pg_temp.ln(0, 'Fiberglass', 3000.00, 'Attic 1200SQFT'), pg_temp.ln(1, 'R-30 Rebate', -1100.00, 'R-30'), pg_temp.ln(2, 'Sales', -700.00, 'Bonus Rebate'))),
  pg_temp.pr(681032, 'RW-703', current_date - 5, jsonb_build_array(pg_temp.ln(0, 'Sales', 200.00, 'Baffles required by rebate 20 EA')),
             '{"change_order_for": 681031}'),
  -- A: added by one change order, some of it taken off by the next, and some added again.
  pg_temp.pr(681041, 'RW-704', current_date - 10, jsonb_build_array(pg_temp.ln(0, 'Fiberglass', 3000.00, 'Attic 1200SQFT'), pg_temp.ln(1, 'R-30 Rebate', -1100.00, 'R-30'))),
  pg_temp.pr(681042, 'RW-704', current_date - 5, jsonb_build_array(pg_temp.ln(0, 'Sales', 200.00, 'Baffles required by rebate 20 EA')),
             '{"change_order_for": 681041}'),
  pg_temp.pr(681043, 'RW-704', current_date - 4, jsonb_build_array(pg_temp.ln(0, 'Sales', -100.00, 'Baffles required by rebate 10 EA')),
             '{"change_order_for": 681041}'),
  pg_temp.pr(681044, 'RW-704', current_date - 3, jsonb_build_array(pg_temp.ln(0, 'Sales', 50.00, 'Baffles required by rebate 5 EA')),
             '{"change_order_for": 681041}'),
  -- A: words of removal that are about the work, not the rebate.
  pg_temp.pr(681051, 'RW-705', current_date - 10, jsonb_build_array(pg_temp.ln(0, 'Fiberglass', 3000.00, 'Attic 1200SQFT'), pg_temp.ln(1, 'Air Seal Rebate', -900.00, 'Air seal'))),
  pg_temp.pr(681052, 'RW-705', current_date - 5, jsonb_build_array(pg_temp.ln(0, 'Sales', 300.00, 'Remove the old insulation, required for the rebate')),
             '{"change_order_for": 681051}'),
  -- A: the rebate taken back: in words that say so.
  pg_temp.pr(681061, 'RW-706', current_date - 10, jsonb_build_array(pg_temp.ln(0, 'Fiberglass', 3000.00, 'Attic 1200SQFT'), pg_temp.ln(1, 'Air Seal Rebate', -900.00, 'Air seal'))),
  pg_temp.pr(681062, 'RW-706', current_date - 5, jsonb_build_array(pg_temp.ln(0, 'Sales', 300.00, 'Air seal rebate reduced')),
             '{"change_order_for": 681061}'),
  -- A: at the amount given.
  pg_temp.pr(681071, 'RW-707', current_date - 10, jsonb_build_array(pg_temp.ln(0, 'Fiberglass', 3000.00, 'Attic 1200SQFT'), pg_temp.ln(1, 'Air Seal Rebate', -900.00, 'Air seal'))),
  pg_temp.pr(681072, 'RW-707', current_date - 5, jsonb_build_array(pg_temp.ln(0, 'Sales', 900.00, 'Customer turned the utility rebate down')),
             '{"change_order_for": 681071}'),
  -- A: a line that names the rebate and nothing else.
  pg_temp.pr(681081, 'RW-708', current_date - 10, jsonb_build_array(pg_temp.ln(0, 'Fiberglass', 3000.00, 'Attic 1200SQFT'), pg_temp.ln(1, 'Air Seal Rebate', -900.00, 'Air seal'))),
  pg_temp.pr(681082, 'RW-708', current_date - 5, jsonb_build_array(pg_temp.ln(0, 'Sales', 250.00, 'Utility rebate')),
             '{"change_order_for": 681081}'),
  -- A: a rebate given under Sales on one change order and taken back in the same words, not all of it, by the next.
  pg_temp.pr(681091, 'RW-709', current_date - 10, jsonb_build_array(pg_temp.ln(0, 'Fiberglass', 3000.00, 'Attic 1200SQFT'))),
  pg_temp.pr(681092, 'RW-709', current_date - 5, jsonb_build_array(pg_temp.ln(0, 'Sales', -75.00, 'State rebate for the attic hatch')),
             '{"change_order_for": 681091}'),
  pg_temp.pr(681093, 'RW-709', current_date - 4, jsonb_build_array(pg_temp.ln(0, 'Sales', 50.00, 'State rebate for the attic hatch')),
             '{"change_order_for": 681091}'),
  -- A: Sales work at the very amount of a rebate, in the words the proposal sold it in.
  pg_temp.pr(681101, 'RW-710', current_date - 10, jsonb_build_array(pg_temp.ln(0, 'Fiberglass', 3000.00, 'Attic 1200SQFT'), pg_temp.ln(1, 'R-30 Rebate', -200.00, 'R-30'), pg_temp.ln(2, 'Sales', 200.00, 'Baffles required by rebate 20 EA'))),
  pg_temp.pr(681102, 'RW-710', current_date - 5, jsonb_build_array(pg_temp.ln(0, 'Sales', 200.00, 'Baffles required by rebate 20 EA')),
             '{"change_order_for": 681101}'),
  -- A: Sales work one change order adds, taken off by the next in words that do not mention the rebate.
  pg_temp.pr(681111, 'RW-711', current_date - 10, jsonb_build_array(pg_temp.ln(0, 'Fiberglass', 3000.00, 'Attic 1200SQFT'))),
  pg_temp.pr(681112, 'RW-711', current_date - 5, jsonb_build_array(pg_temp.ln(0, 'Sales', 200.00, 'Baffles required by rebate 20 EA')),
             '{"change_order_for": 681111}'),
  pg_temp.pr(681113, 'RW-711', current_date - 4, jsonb_build_array(pg_temp.ln(0, 'Sales', -200.00, 'Baffles not needed')),
             '{"change_order_for": 681111}'),
  -- D: the bonus room's floor at the bonus rebate's amount.
  pg_temp.pr(681121, 'RW-712', current_date - 10, jsonb_build_array(pg_temp.ln(0, 'Fiberglass', 3000.00, 'Attic 1200SQFT'), pg_temp.ln(1, 'Sales', -700.00, 'Bonus Rebate'))),
  pg_temp.pr(681122, 'RW-712', current_date - 1, jsonb_build_array(pg_temp.ln(0, 'Sales', 700.00, 'Bonus room floor')),
             '{"change_order_for": 681121}'),
  -- C: the first change order is still open.
  pg_temp.pr(681131, 'RW-713', current_date - 10, jsonb_build_array(pg_temp.ln(0, 'Fiberglass', 3000.00, 'Attic 1200SQFT'))),
  pg_temp.pr(681132, 'RW-713', null, jsonb_build_array(pg_temp.ln(0, 'Attic Rebate', 75.00, 'Attic')),
             '{"change_order_for": 681131}'),
  pg_temp.pr(681133, 'RW-713', current_date - 1, jsonb_build_array(pg_temp.ln(0, 'Attic Rebate', -300.00, 'Attic')),
             '{"change_order_for": 681131}'),
  -- C: the first change order was declined.
  pg_temp.pr(681141, 'RW-714', current_date - 10, jsonb_build_array(pg_temp.ln(0, 'Fiberglass', 3000.00, 'Attic 1200SQFT'))),
  pg_temp.pr(681142, 'RW-714', null, jsonb_build_array(pg_temp.ln(0, 'Attic Rebate', 75.00, 'Attic')),
             '{"change_order_for": 681141, "is_open": false, "status": "Declined"}'),
  pg_temp.pr(681143, 'RW-714', current_date - 1, jsonb_build_array(pg_temp.ln(0, 'Attic Rebate', -300.00, 'Attic')),
             '{"change_order_for": 681141}'),
  -- B: a change order with an install of its own; the proposal it changes is refused below.
  pg_temp.pr(681151, 'RW-715', current_date - 10, pg_temp.sample()),
  pg_temp.pr(681152, 'RW-715', current_date - 1, jsonb_build_array(pg_temp.ln(0, 'Home Air Sealing', -1850.00, 'Customer removed the air sealing'), pg_temp.ln(1, 'Air Seal Rebate', 900.00, 'Rebate reversed')),
             '{"change_order_for": 681151}'),
  -- B: the same, the proposal waiting to be read.
  pg_temp.pr(681171, 'RW-717', current_date - 10, pg_temp.sample()),
  pg_temp.pr(681172, 'RW-717', current_date - 1, jsonb_build_array(pg_temp.ln(0, 'Home Air Sealing', -1850.00, 'Customer removed the air sealing'), pg_temp.ln(1, 'Air Seal Rebate', 900.00, 'Rebate reversed')),
             '{"change_order_for": 681171}'),
  -- B: the same, the proposal never read at all.
  pg_temp.pr(681192, 'RW-719', current_date - 1, jsonb_build_array(pg_temp.ln(0, 'Home Air Sealing', -1850.00, 'Customer removed the air sealing'), pg_temp.ln(1, 'Air Seal Rebate', 900.00, 'Rebate reversed')),
             '{"change_order_for": 681191}'),
  -- B: a change order that says nothing of a rebate.
  pg_temp.pr(681211, 'RW-721', current_date - 10, pg_temp.sample()),
  pg_temp.pr(681212, 'RW-721', current_date - 1, jsonb_build_array(pg_temp.ln(0, 'Fiberglass', -500.00, 'Less attic')),
             '{"change_order_for": 681211}')))
  is not null as saved \gset
select pg_temp.roots('{"RW01": 681011, "RW02": 681021, "RW03": 681031, "RW04": 681041, "RW05": 681051, "RW06": 681061, "RW07": 681071, "RW08": 681081, "RW09": 681091, "RW10": 681101, "RW11": 681111, "RW12": 681121, "RW13": 681131, "RW14": 681141, "RW15": 681151, "RW16": 681152, "RW17": 681171, "RW18": 681172, "RW19": 681191, "RW20": 681192, "RW21": 681211, "RW22": 681212}')
  is not null as named \gset

do $$
declare office text := current_setting('px.office'); owner text := current_setting('px.owner'); r record; v_wrong text := '';
begin
  -- A. The words that say a rebate is taken back, and those of work that mentions one.
  select string_agg(x.d, ' / ') into v_wrong from unnest(array['Bonus Rebate (Valid until 12/31)', 'Rebate reversed', 'Air seal rebate taken back', 'Rebate was removed', 'Rebate: reduced',
      'Reversal of the attic rebate', 'Remove R-30 rebate', 'Adjustment to rebate', 'Rebate adjustment', 'Rebate no longer offered', 'Utility rebate', 'REBATE', 'Attic Rebate (2026)', 'Less utility rebate']) x(d)
   where not serviceminder_says_rebate_back(x.d);
  assert v_wrong is null, 'these say a rebate is taken back: ' || v_wrong;
  select string_agg(x.d, ' / ') into v_wrong from unnest(array['Baffles required by rebate 20 EA', 'Baffles the rebate asks for', 'Bath fan vent, needed for the rebate', 'Remove the old insulation, required for the rebate',
      'Remove old insulation for rebate', 'Bonus room baffles required by rebate', 'Vent for rebate', 'Baffles required by rebate, remove the old ones', 'Customer went with a smaller rebate plan']) x(d)
   where serviceminder_says_rebate_back(x.d);
  assert v_wrong is null, 'these are work: ' || v_wrong;
  assert not serviceminder_says_rebate_back(null) and not serviceminder_says_rebate_back(''), 'no words say nothing';
  v_wrong := '';
  -- Every case is looked at before any is refused, so a failure names them all.
  for r in select * from (values
    ('RW01', '2300.00 | 1100.00 | 0.00 | 3400.00', 'A: the proposal prices the very same Sales work'),
    ('RW02', '2200.00 | 1100.00 | 0.00 | 3300.00', 'A: the same work in another size'),
    ('RW03', '1400.00 | 1800.00 | 0.00 | 3200.00', 'A: the proposal has no such work, and a bonus rebate'),
    ('RW04', '2050.00 | 1100.00 | 0.00 | 3150.00', 'A: added by one change order, some of it taken off by the next, and some added again'),
    ('RW05', '2400.00 | 900.00 | 0.00 | 3300.00', 'A: words of removal that are about the work, not the rebate'),
    ('RW06', '2400.00 | 600.00 | 0.00 | 3000.00', 'A: the rebate taken back: in words that say so'),
    ('RW07', '3000.00 | 0.00 | 0.00 | 3000.00', 'A: at the amount given'),
    ('RW08', '2350.00 | 650.00 | 0.00 | 3000.00', 'A: a line that names the rebate and nothing else'),
    ('RW09', '2975.00 | 25.00 | 0.00 | 3000.00', 'A: a rebate given under Sales on one change order and taken back in the same words, not all of it, by the next'),
    ('RW10', '3200.00 | 200.00 | 0.00 | 3400.00', 'A: Sales work at the very amount of a rebate, in the words the proposal sold it in'),
    ('RW11', '3000.00 | 0.00 | 0.00 | 3000.00', 'A: Sales work one change order adds, taken off by the next in words that do not mention the rebate'),
    ('RW12', '3000.00 | 700.00 | 0.00 | 3700.00', 'D: work in the bonus room takes no bonus rebate back'),
    ('RW13', '2700.00 | 300.00 | 0.00 | 3000.00', 'C: an open change order says nothing of an accepted one'),
    ('RW14', '2700.00 | 300.00 | 0.00 | 3000.00', 'C: nor does a declined one')
  ) x(ext, wanted, what) loop
    if pg_temp.money(r.ext, office) <> r.wanted then
      v_wrong := v_wrong || E'\n  ' || r.what || ': ' || pg_temp.money(r.ext, office) || ', not ' || r.wanted;
    end if;
  end loop;
  assert v_wrong = '', 'the program''s money is wrong:' || v_wrong;
  -- The lines: work carries no tag; what takes a rebate back does.
  assert pg_temp.rebate_lines(681012, office) = '(none)' and pg_temp.rebate_lines(681022, office) = '(none)' and pg_temp.rebate_lines(681032, office) = '(none)'
     and pg_temp.rebate_lines(681042, office) = '(none)' and pg_temp.rebate_lines(681043, office) = '(none)' and pg_temp.rebate_lines(681044, office) = '(none)'
     and pg_temp.rebate_lines(681112, office) = '(none)' and pg_temp.rebate_lines(681113, office) = '(none)' and pg_temp.rebate_lines(681122, office) = '(none)',
    'A, D: a line of work is never tagged as a rebate or a rebate taken back';
  assert pg_temp.rebate_lines(681062, office) = '0:reversal:-300.00' and pg_temp.rebate_lines(681093, office) = '0:reversal:-50.00', 'A: a rebate taken back is tagged';
  -- C. An open change order on its own still says what it offers, read with the proposal it changes.
  assert pg_temp.rebate_lines(681133, office) = '0:program:300.00' and pg_temp.rebate_lines(681143, office) = '0:program:300.00', 'C: the accepted one''s rebate is tagged';

  -- A, with the other Sales lines set to the program: Sales work an earlier change order added is
  -- Sales work, though it mentions the rebate: a line that takes it off is no rebate.
  assert pg_temp.choose(owner, '{"sales": "program"}') = 1, 'the owner says the program pays the other Sales lines';
  assert pg_temp.money('RW11', office) = '3000.00 | 0.00 | 0.00 | 3000.00', 'A: work one change order adds and the next takes off is no rebate: ' || pg_temp.money('RW11', office);
  assert pg_temp.choose(owner, '{}') = 1, 'the owner clears the choices';

  -- B. Everything read: the rebate taken back comes off on the change order's own job.
  assert pg_temp.money('RW15', office) = '4510.00 | 3500.00 | 0.00 | 8010.00' and pg_temp.money('RW16', office) = '-950.00 | -900.00 | 0.00 | -1850.00',
    'B: with both read: ' || pg_temp.money('RW15', office) || ' / ' || pg_temp.money('RW16', office);
  assert pg_temp.waits_for('RW15') = '-' and pg_temp.waits_for('RW16') = '-', 'B: and neither waits for anything';
end $$;

-- B. ServiceMinder refuses the lines of the first proposal; those of the second and the last are still to be read.
delete from serviceminder_proposal_lines where proposal_id in (681151, 681171, 681211);
update serviceminder_proposals set lines_read = false, total = null, details_at = null,
       details_refused_at = case when id = 681151 then now() end, details_refusals = case when id = 681151 then 1 else 0 end
 where id in (681151, 681171, 681211);
do $$
declare office text := current_setting('px.office');
begin
  assert pg_temp.money('RW15', office) = '- | - | - | -', 'B: the job of the refused proposal has no figure: ' || pg_temp.money('RW15', office);
  assert pg_temp.money('RW16', office) = '-950.00 | - | 0.00 | -' and pg_temp.waits_for('RW16') = '681151',
    'B: nor is the change order''s revenue known: its rebate depends on the refused proposal: ' || pg_temp.money('RW16', office) || ' / ' || pg_temp.waits_for('RW16');
  assert pg_temp.money('RW18', office) = '-950.00 | - | 0.00 | -' and pg_temp.waits_for('RW18') = '681171',
    'B: the same while the proposal waits to be read: ' || pg_temp.money('RW18', office) || ' / ' || pg_temp.waits_for('RW18');
  assert pg_temp.money('RW20', office) = '-950.00 | - | 0.00 | -' and pg_temp.waits_for('RW20') = '681191',
    'B: and when Koala never read the proposal: ' || pg_temp.money('RW20', office) || ' / ' || pg_temp.waits_for('RW20');
  assert pg_temp.money('RW22', office) = '-500.00 | 0.00 | 0.00 | -500.00' and pg_temp.waits_for('RW22') = '-',
    'B: a change order that says nothing of a rebate keeps its figure: ' || pg_temp.money('RW22', office) || ' / ' || pg_temp.waits_for('RW22');
  assert pg_temp.jobs_row('RW16') = '-950.00', 'B: what the customer pays is as the Jobs list has it: ' || pg_temp.jobs_row('RW16');
end $$;
-- As the migration leaves it, for whatever runs after this file.
update app_settings set value = current_setting('px.settings')::jsonb where key = 'rebate_revenue';
delete from app_settings where key = 'schedule.source';
\echo '  ok'

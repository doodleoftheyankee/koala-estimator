-- The printed ServiceMinder proposal (app/jobs/[id]/proposal, lib/proposals/print.ts) crosses out what
-- the crew's scope view (crew_serviceminder_scope_view, 20261210000001_serviceminder_proposals_fixes.sql)
-- reads as taken off, and nothing else: a line of kind removed is crossed out, a line of kind taken_off is
-- the take-off, every other line prints as it is. The print has no rule of its own, so the customer's paper
-- and the crew's sheet never disagree about what work is done. This test pins what the owner and the office
-- read (the print page's own roles) for the cases a rule of the print's own got wrong (review, Dec 2026):
--   A. the crawl space walls taken off whole (-1,200.00, "Take off: ... 210SQFT"): the walls are removed,
--      the change order's line is the take-off;
--   B. half the crawl space walls (-600.00, "105SQFT", the rim joists' exact amount): no line is removed
--      (the size does not fit the rim joists' 130LNFT), the line is the take-off said;
--   C. "Courtesy credit - air sealing at no charge" at the air sealing's exact amount: money, nothing
--      removed;
--   D. a "Sales" line at the baffles' exact amount with no words: money, nothing removed (a wordless Sales
--      line never takes Sales work off);
--   E. a second change order taking off what the first one added (a bath fan vent): the first change
--      order's line is removed;
--   F. two lines the take-off fits alike (two 600.00 closed cell lines, a take-off with no words): neither
--      is removed (Koala never guesses), the line is the take-off;
--   G. "Utility rebate: 100% of air sealing, paid by the program" at the air sealing's exact amount: money,
--      nothing removed.
-- The owner reads the same as the office. Driven through the real paths, as test 99 drives them. Made-up
-- customers, streets and 555 numbers. Every id here is new: bookings PK0x on a source of their own
-- (serviceminder.pk9j), customers PK-6xx, proposals 6780xx.

\set office '00000000-0000-0000-0000-0000000f1301'
\set owner  '00000000-0000-0000-0000-0000000f1302'
\set crewa  '00000000-0000-0000-0000-0000000f1303'
\set crewb  '00000000-0000-0000-0000-0000000f1304'
insert into auth.users (id) values (:'office'), (:'owner'), (:'crewa'), (:'crewb');
insert into profiles (id, role, full_name) values
  (:'office', 'office', 'Office PK9J'), (:'owner', 'owner', 'Owner PK9J'), (:'crewa', 'crew', 'Crew Lead PK9J-A'), (:'crewb', 'crew', 'Crew Lead PK9J-B');
insert into crews (id, name, size, blended_hourly_cost) values
  ('f1300000-0000-0000-0000-00000000000a', 'Crew PK9J-A', 2, 35), ('f1300000-0000-0000-0000-00000000000b', 'Crew PK9J-B', 2, 35);
insert into crew_members (crew_id, profile_id, is_lead) values
  ('f1300000-0000-0000-0000-00000000000a', :'crewa', true), ('f1300000-0000-0000-0000-00000000000b', :'crewb', true);
insert into app_settings (key, value) values ('schedule.source', '"serviceminder"') on conflict (key) do update set value = excluded.value;
select set_config('px.source', 'serviceminder.pk9j', false), set_config('px.office', :'office', false), set_config('px.owner', :'owner', false),
       set_config('px.crewa', :'crewa', false), set_config('px.crewb', :'crewb', false),
       set_config('px.crew_a_id', 'f1300000-0000-0000-0000-00000000000a', false),
       set_config('px.crew_b_id', 'f1300000-0000-0000-0000-00000000000b', false) \gset
\ir proposal_links_helpers.psql

-- What the print page reads of the job of p_ext, signed in as p_profile: the lines of kind removed, and
-- every line of a change order with its kind.
create function pg_temp.print_kinds(p_ext text, p_profile text) returns text language plpgsql as $$
declare v text;
begin
  perform pg_temp.as_user(p_profile);
  set local role authenticated;
  select 'removed ' || coalesce(string_agg(s.proposal_id || ':' || s.line_no, ',' order by s.proposal_id, s.line_no) filter (where s.kind = 'removed'), 'none')
         || ' | change orders ' || coalesce(string_agg(s.proposal_id || ':' || s.line_no || ':' || s.kind, ',' order by s.proposal_id, s.line_no) filter (where s.sort = 2), 'none')
    into v
    from crew_serviceminder_scope_view s where s.job_id = pg_temp.job_of(p_ext);
  reset role;
  return v;
end $$;

select pg_temp.book('PK01', 'PK-601', 5, '40 Sample Court');                          -- A
select pg_temp.book('PK02', 'PK-602', 6, '42 Sample Court');                          -- B
select pg_temp.book('PK03', 'PK-603', 7, '44 Sample Court');                          -- C
select pg_temp.book('PK04', 'PK-604', 8, '46 Sample Court');                          -- D
select pg_temp.book('PK05', 'PK-605', 9, '48 Sample Court');                          -- E
select pg_temp.book('PK06', 'PK-606', 10, '50 Sample Court');                         -- F
select pg_temp.book('PK07', 'PK-607', 11, '52 Sample Court');                         -- G
select pg_temp.sync() is not null as booked \gset
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(678001, 'PK-601', current_date - 10, pg_temp.sample()),
  pg_temp.pr(678002, 'PK-601', current_date - 1, pg_temp.one('Closed Cell 2" LP', -1200.00, 'Take off: closed cell foam on the crawl space walls 210SQFT'),
             '{"change_order_for": 678001}'),
  pg_temp.pr(678011, 'PK-602', current_date - 10, pg_temp.sample()),
  pg_temp.pr(678012, 'PK-602', current_date - 1, pg_temp.one('Closed Cell 2" LP', -600.00, 'Take off: half of the crawl space walls 105SQFT'),
             '{"change_order_for": 678011}'),
  pg_temp.pr(678021, 'PK-603', current_date - 10, pg_temp.sample()),
  pg_temp.pr(678022, 'PK-603', current_date - 1, pg_temp.one('Home Air Sealing', -1850.00, 'Courtesy credit - air sealing at no charge'),
             '{"change_order_for": 678021}'),
  pg_temp.pr(678031, 'PK-604', current_date - 10, pg_temp.sample()),
  pg_temp.pr(678032, 'PK-604', current_date - 1, jsonb_build_array(pg_temp.ln(0, 'Sales', -60.00)), '{"change_order_for": 678031}'),
  pg_temp.pr(678041, 'PK-605', current_date - 10, pg_temp.one('Fiberglass', 1850.00, 'Attic 1050SQFT')),
  pg_temp.pr(678042, 'PK-605', current_date - 3, pg_temp.one('Bath Fan Vent', 250.00, 'Bath fan vent run to the outside'), '{"change_order_for": 678041}'),
  pg_temp.pr(678043, 'PK-605', current_date - 1, jsonb_build_array(pg_temp.ln(0, 'Bath Fan Vent', -250.00)), '{"change_order_for": 678041}'),
  pg_temp.pr(678051, 'PK-606', current_date - 10,
             jsonb_build_array(pg_temp.ln(0, 'Closed Cell 2" LP', 600.00, 'Closed cell foam on the basement rim joists 130LNFT'),
                               pg_temp.ln(1, 'Closed Cell 2" LP', 600.00, 'Closed cell foam on the crawl space walls 100SQFT'))),
  pg_temp.pr(678052, 'PK-606', current_date - 1, jsonb_build_array(pg_temp.ln(0, 'Closed Cell 2" LP', -600.00)), '{"change_order_for": 678051}'),
  pg_temp.pr(678061, 'PK-607', current_date - 10,
             jsonb_build_array(pg_temp.ln(0, 'Home Air Sealing', 900.00, 'Seal the attic bypasses and top plates'),
                               pg_temp.ln(1, 'Fiberglass', 1850.00, 'Attic 1050SQFT'))),
  pg_temp.pr(678062, 'PK-607', current_date - 1, pg_temp.one('Home Air Sealing', -900.00, 'Utility rebate: 100% of air sealing, paid by the program'),
             '{"change_order_for": 678061}')))
  is not null as saved \gset
select pg_temp.roots('{"PK01": 678001, "PK02": 678011, "PK03": 678021, "PK04": 678031, "PK05": 678041, "PK06": 678051, "PK07": 678061}')
  is not null as r1 \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset

do $$
declare office text := current_setting('px.office');
begin
  assert pg_temp.print_kinds('PK01', office) = 'removed 678001:6 | change orders 678002:0:taken_off',
    'A: the crawl space walls removed, the change order''s line the take-off: ' || pg_temp.print_kinds('PK01', office);
  assert pg_temp.print_kinds('PK02', office) = 'removed none | change orders 678012:0:taken_off',
    'B: half the walls: no line removed (never the rim joists at the same amount): ' || pg_temp.print_kinds('PK02', office);
  assert pg_temp.print_kinds('PK03', office) = 'removed none | change orders 678022:0:money',
    'C: a courtesy credit at no charge is money, the air sealing stays: ' || pg_temp.print_kinds('PK03', office);
  assert pg_temp.print_kinds('PK04', office) = 'removed none | change orders 678032:0:money',
    'D: a Sales line with no words never takes the baffles off: ' || pg_temp.print_kinds('PK04', office);
  assert pg_temp.print_kinds('PK05', office) = 'removed 678042:0 | change orders 678042:0:removed,678043:0:taken_off',
    'E: the vent the first change order added is removed by the second: ' || pg_temp.print_kinds('PK05', office);
  assert pg_temp.print_kinds('PK06', office) = 'removed none | change orders 678052:0:taken_off',
    'F: two lines fit alike: neither removed: ' || pg_temp.print_kinds('PK06', office);
  assert pg_temp.print_kinds('PK07', office) = 'removed none | change orders 678062:0:money',
    'G: a utility rebate of 100% of the air sealing is money, the air sealing stays: ' || pg_temp.print_kinds('PK07', office);
  -- The owner reads the same.
  for e in 1..7 loop
    assert pg_temp.print_kinds('PK0' || e, current_setting('px.owner')) = pg_temp.print_kinds('PK0' || e, office), 'the owner reads what the office reads: PK0' || e;
  end loop;
  assert pg_temp.rows_md5() = current_setting('px.rows'), 'no quote, appointment, job or booking changed by reading';
end $$;

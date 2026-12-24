-- Rebate revenue (20261223000001_rebate_revenue.sql; the owner's decision, 2026-12-23): the rebate
-- program (Energize Delaware) pays the business the rebates a ServiceMinder proposal takes off the
-- customer's price. So a job's revenue is what the customer pays (the sold total, unchanged) plus the
-- rebates the program pays, sales tax left out. This test pins the rule and the sums the owner and the
-- office read (the functions serviceminder_job_revenue: sold_total, program_rebates, sales_tax, revenue;
-- serviceminder_rebate_lines; serviceminder_rebate_parts), and who reads and writes what:
--   A. the owner's sample: the customer pays 4,510.00, the program pays 3,500.00 (the four rebate
--      parts, and the 700.00 "Bonus Rebate" under Sales: the owner's answer), revenue 8,010.00;
--   B. only a "Bonus Rebate" under Sales: the program pays it;
--   C. a change order takes the air sealing off and reverses its rebate (a positive line on the rebate
--      part): the take-off is no rebate, the program pays 900.00 less;
--   D. a change order's "20% Reduction" under the work's own part is the business's own discount; more
--      rebate on a rebate part there is the program's;
--   E. a line ServiceMinder marks internal counts as it does in the total;
--   F. a proposal Koala has not read yet: no customer total, so no program amount and no revenue;
--   G. sales tax is in what the customer pays and never in revenue; an option not chosen counts nothing;
--   H. a rebate reversed that was never given: the program's amount never goes below zero;
--   I. the owner's choices (app_settings rebate_revenue) override the rule, part by part: a rebate part
--      said to be the business's own discount, a part with no "rebate" in its name said to be paid by
--      the program; and a part of work the owner marks by mistake never turns a change order's take-off
--      into a rebate;
--   J. who reads and writes: the owner and the office read the sums, the lines and the parts; only the
--      owner writes the choices; a crew and an estimator read none of the sums, lines or parts, nor
--      the choices (an estimator still reads every other setting); the public nothing; the crew's own
--      view is as it was;
--   L. a change order counted on another job than the proposal it changes (ServiceMinder booked an
--      install of its own from it, on an earlier day): the rebate it takes back comes off there, so
--      the two jobs together give what the same two proposals give on one job (C); and never more
--      than the proposal it changes gave (nothing when it gave none);
--   M. a rebate part written both ways on one proposal (the rebate, and a line that adds some of it
--      back): the line that adds money back is a rebate taken back, the part is no part of work, and
--      a change order's lines under it still read as rebates; a part that only adds money (a fee with
--      "rebate" in its name) is nothing; a part of work with a promotion under it is still work;
--   N. what the program pays is never below zero for everything counted on a job together: a rebate
--      given on a bundled proposal and taken back by a change order of the main proposal comes off
--      (the bundle's work that change order takes off is work, never a discount); so does a rebate on
--      one of a job's two proposals taken back by a change order of the other; and when that change
--      order is counted on another job, it comes off there, by no more than the first job gives;
--   O. the lines under the part named "Sales" on a change order, once the owner says the program pays
--      Sales lines: Sales work taken off (the proposal it changes has Sales work) is never a rebate;
--      a line that adds back what a Sales line took off there (the same amount or the same words) is
--      a rebate taken back; Sales work added is nothing; with no Sales work to take off, a change
--      order's Sales line that takes money off is the program's, as the owner chose.
--   P. a line that adds money on a change order is a rebate taken back only when there is a rebate to
--      take back: under a part named a rebate, when a line under that part takes money off among the
--      proposals read with it (a fee with "rebate" in its name that a change order adds takes nothing
--      back); under a part of work the owner says the program pays (a utility rebate written under
--      "Home Air Sealing"), only when it fits a rebate written under that part there (the same amount
--      or the same words), so work a change order adds under that part is work, and a rebate it adds
--      beside the work is the program's; a part that holds money alone there, never work (an
--      incentive), is taken back by any line that adds money under it, as before, and that holds
--      when the incentive itself was given on a change order (the change order written first with a
--      line under the part takes money off: a later one that adds some back takes that much back);
--      a fee with "rebate" in its name that one change order adds and a later one takes off is a fee
--      both times, never a rebate taken back and a rebate;
--   Q. work a change order takes off is never a rebate, wherever the work was priced among what is
--      counted on the job with it and whatever the owner chose: on the job's other proposal (the one
--      the office added), or added by an earlier change order.
--   R. a change order that takes a rebate back under another part than the one that gave it (the
--      fourth review): a line that adds money under a part with "rebate" in its name ("Rebate
--      Reversal", another rebate's part) takes that much back when a rebate was given among the
--      proposals read with it; with no rebate given it takes nothing back; a part the proposal itself
--      prices as a charge is a charge; a part whose name says it is a fee is a fee until the owner
--      says otherwise; and the owner's list shows each such part with its choice (adds_only), which
--      decides: "own" makes the line a fee the business charges, "program" a rebate taken back.
--   S. a "Bonus Rebate" under Sales is the program's (the owner's answer): a Sales line that takes money
--      off and says "rebate" is paid by the program; every other Sales line that takes money off (a
--      coupon, a rebate paperwork fee waived) is the business's own discount, on the same proposal and on
--      a change order alike. A bonus rebate counts on a change order whatever Sales work there is; one
--      taken back, whole or in part, comes off; Sales work whose words mention the rebate is still work,
--      added on the proposal or taken off by a change order (in its own words, in those words with
--      "Remove" or another size, or at its own amount); and the owner switches the two kinds apart
--      (the choices "sales: rebate" and "sales").
-- Driven through the real paths, as tests 93 to 9j drive them. Made-up customers, streets and 555
-- numbers. Every id here is new: bookings RV0x on a source of their own (serviceminder.pk9k),
-- customers RV-7xx, proposals 679xxx.

\set office '00000000-0000-0000-0000-0000000f1401'
\set owner  '00000000-0000-0000-0000-0000000f1402'
\set crewa  '00000000-0000-0000-0000-0000000f1403'
\set crewb  '00000000-0000-0000-0000-0000000f1404'
\set estim  '00000000-0000-0000-0000-0000000f1405'
insert into auth.users (id) values (:'office'), (:'owner'), (:'crewa'), (:'crewb'), (:'estim');
insert into profiles (id, role, full_name) values
  (:'office', 'office', 'Office PK9K'), (:'owner', 'owner', 'Owner PK9K'), (:'crewa', 'crew', 'Crew Lead PK9K-A'), (:'crewb', 'crew', 'Crew Lead PK9K-B'),
  (:'estim', 'estimator', 'Estimator PK9K');
insert into crews (id, name, size, blended_hourly_cost) values
  ('f1400000-0000-0000-0000-00000000000a', 'Crew PK9K-A', 2, 35), ('f1400000-0000-0000-0000-00000000000b', 'Crew PK9K-B', 2, 35);
insert into crew_members (crew_id, profile_id, is_lead) values
  ('f1400000-0000-0000-0000-00000000000a', :'crewa', true), ('f1400000-0000-0000-0000-00000000000b', :'crewb', true);
insert into app_settings (key, value) values ('schedule.source', '"serviceminder"') on conflict (key) do update set value = excluded.value;
select set_config('px.source', 'serviceminder.pk9k', false), set_config('px.office', :'office', false), set_config('px.owner', :'owner', false),
       set_config('px.crewa', :'crewa', false), set_config('px.crewb', :'crewb', false), set_config('px.estim', :'estim', false),
       set_config('px.crew_a_id', 'f1400000-0000-0000-0000-00000000000a', false),
       set_config('px.crew_b_id', 'f1400000-0000-0000-0000-00000000000b', false) \gset
\ir proposal_links_helpers.psql

-- The settings as the migration leaves them (another test file never writes this key).
select value::text as settings_before from app_settings where key = 'rebate_revenue' \gset
select set_config('px.settings', :'settings_before', false) \gset

-- What p_profile reads of the job of p_ext on the Jobs list and the job page:
-- "customer pays | the program pays | sales tax | revenue" ("-" for none; "(no row)" for no row at all).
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
-- The owner's list on Admin > Rebate programs, as p_profile reads it, for the parts on this test's
-- proposals: "air seal rebate:program,sales:own,..." (how many proposals each is on counts every
-- proposal Koala has, other tests' too: asserted below for the parts only this test has).
create function pg_temp.parts(p_profile text) returns text language plpgsql as $$
declare v text;
begin
  perform pg_temp.as_user(p_profile);
  set local role authenticated;
  select coalesce(string_agg(p.part_key || ':' || p.paid_by, ',' order by p.part_key), '(none)') into v
    from serviceminder_rebate_parts() p
   where exists (select 1 from serviceminder_proposal_lines l where l.proposal_id between 679000 and 679999 and serviceminder_part_key(l.part_name) = replace(p.part_key, 'sales: rebate', 'sales'));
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

select pg_temp.book('RV01', 'RV-701', 5, '60 Sample Court');                          -- A
select pg_temp.book('RV02', 'RV-702', 6, '62 Sample Court');                          -- B
select pg_temp.book('RV03', 'RV-703', 7, '64 Sample Court');                          -- C
select pg_temp.book('RV04', 'RV-704', 8, '66 Sample Court');                          -- D
select pg_temp.book('RV05', 'RV-705', 9, '68 Sample Court');                          -- E
select pg_temp.book('RV06', 'RV-706', 10, '70 Sample Court');                         -- F
select pg_temp.book('RV07', 'RV-707', 11, '72 Sample Court');                         -- G
select pg_temp.book('RV08', 'RV-708', 12, '74 Sample Court');                         -- H
select pg_temp.book('RV09', 'RV-709', 13, '76 Sample Court');                         -- I
-- L: one customer, two installs; the change order's own install is on the earlier day.
select pg_temp.book('RV10', 'RV-710', 40, '78 Sample Court');
select pg_temp.book('RV11', 'RV-710', 25, '78 Sample Court');
select pg_temp.book('RV12', 'RV-711', 41, '80 Sample Court');
select pg_temp.book('RV13', 'RV-711', 26, '80 Sample Court');
select pg_temp.book('RV14', 'RV-712', 42, '82 Sample Court');
select pg_temp.book('RV15', 'RV-712', 27, '82 Sample Court');
-- M
select pg_temp.book('RV16', 'RV-713', 14, '84 Sample Court');
select pg_temp.book('RV17', 'RV-714', 15, '86 Sample Court');
select pg_temp.book('RV18', 'RV-715', 16, '88 Sample Court');
select pg_temp.book('RV19', 'RV-716', 17, '90 Sample Court');
-- N
select pg_temp.book('RV20', 'RV-717', 18, '92 Sample Court');
select pg_temp.book('RV21', 'RV-718', 19, '94 Sample Court');
select pg_temp.book('RV22', 'RV-719', 43, '96 Sample Court');
select pg_temp.book('RV23', 'RV-719', 28, '96 Sample Court');
-- O
select pg_temp.book('RV24', 'RV-720', 20, '98 Sample Court');
select pg_temp.book('RV25', 'RV-721', 21, '100 Sample Court');
select pg_temp.book('RV26', 'RV-722', 22, '102 Sample Court');
-- P
select pg_temp.book('RV27', 'RV-723', 23, '104 Sample Court');
select pg_temp.book('RV28', 'RV-724', 24, '106 Sample Court');
select pg_temp.book('RV29', 'RV-725', 29, '108 Sample Court');
select pg_temp.book('RV30', 'RV-726', 30, '110 Sample Court');
select pg_temp.book('RV31', 'RV-727', 31, '112 Sample Court');
select pg_temp.book('RV32', 'RV-728', 32, '114 Sample Court');
select pg_temp.book('RV35', 'RV-731', 35, '120 Sample Court');
select pg_temp.book('RV36', 'RV-732', 36, '122 Sample Court');
-- Q
select pg_temp.book('RV33', 'RV-729', 33, '116 Sample Court');
select pg_temp.book('RV34', 'RV-730', 34, '118 Sample Court');
-- R
select pg_temp.book('RV37', 'RV-733', 44, '124 Sample Court');
select pg_temp.book('RV38', 'RV-734', 45, '126 Sample Court');
select pg_temp.book('RV39', 'RV-735', 46, '128 Sample Court');
select pg_temp.book('RV40', 'RV-736', 47, '130 Sample Court');
select pg_temp.book('RV41', 'RV-737', 48, '132 Sample Court');
-- S
select pg_temp.book('RV42', 'RV-738', 49, '134 Sample Court');
select pg_temp.book('RV43', 'RV-739', 50, '136 Sample Court');
select pg_temp.book('RV44', 'RV-740', 51, '138 Sample Court');
select pg_temp.book('RV45', 'RV-741', 52, '140 Sample Court');
select pg_temp.book('RV46', 'RV-742', 53, '142 Sample Court');
select pg_temp.book('RV47', 'RV-743', 54, '144 Sample Court');
select pg_temp.book('RV48', 'RV-744', 55, '146 Sample Court');
select pg_temp.book('RV49', 'RV-745', 56, '148 Sample Court');
select pg_temp.book('RV50', 'RV-746', 57, '150 Sample Court');
select pg_temp.book('RV51', 'RV-747', 58, '152 Sample Court');
select pg_temp.book('RV52', 'RV-748', 59, '154 Sample Court');
select pg_temp.sync() is not null as booked \gset
select pg_temp.apply(jsonb_build_array(
  -- A
  pg_temp.pr(679001, 'RV-701', current_date - 10, pg_temp.sample()),
  -- B
  pg_temp.pr(679011, 'RV-702', current_date - 10,
             jsonb_build_array(pg_temp.ln(0, 'Fiberglass', 2000.00, 'Attic 800SQFT'), pg_temp.ln(1, 'Sales', -700.00, 'Bonus Rebate (Valid Until 12/31)'))),
  -- C
  pg_temp.pr(679021, 'RV-703', current_date - 10, pg_temp.sample()),
  pg_temp.pr(679022, 'RV-703', current_date - 1,
             jsonb_build_array(pg_temp.ln(0, 'Home Air Sealing', -1850.00, 'Customer removed the air sealing'),
                               pg_temp.ln(1, 'Air Seal Rebate', 900.00, 'Rebate reversed: the air sealing is off')),
             '{"change_order_for": 679021}'),
  -- D
  pg_temp.pr(679031, 'RV-704', current_date - 10, pg_temp.sample()),
  pg_temp.pr(679032, 'RV-704', current_date - 1,
             jsonb_build_array(pg_temp.ln(0, 'Home Air Sealing', -370.00, '20% Reduction'), pg_temp.ln(1, 'Air Seal Rebate', -200.00, 'More rebate')),
             '{"change_order_for": 679031}'),
  -- E
  pg_temp.pr(679041, 'RV-705', current_date - 10,
             jsonb_build_array(pg_temp.ln(0, 'Fiberglass', 2000.00, 'Attic 800SQFT'), pg_temp.ln(1, 'R-30 Rebate', -300.00),
                               pg_temp.ln(2, 'Labor', 400.00, 'Crew of 2') || '{"internal": true}',
                               pg_temp.ln(3, 'Rim Joist Rebate', -50.00, 'Kept off the customer''s copy') || '{"internal": true}')),
  -- G: 1,000.00 of work, a 200.00 rebate, 60.00 of tax: the customer pays 860.00.
  pg_temp.pr(679061, 'RV-707', current_date - 10,
             jsonb_build_array(pg_temp.ln(0, 'Fiberglass', 1000.00, 'Attic 400SQFT'), pg_temp.ln(1, 'R-30 Rebate', -200.00),
                               pg_temp.ln(2, 'Rim Joist Rebate', -150.00, 'Option not chosen') || '{"counted": false, "option_name": "Best", "option_selected": false}'),
             '{"tax": 60.00, "total": 860.00}'),
  -- H
  pg_temp.pr(679071, 'RV-708', current_date - 10, pg_temp.one('Fiberglass', 1500.00, 'Attic 600SQFT')),
  pg_temp.pr(679072, 'RV-708', current_date - 1, pg_temp.one('R-30 Rebate', 250.00, 'Rebate reversed'), '{"change_order_for": 679071}'),
  -- I: a part with no "rebate" in its name, and a discount part.
  pg_temp.pr(679081, 'RV-709', current_date - 10,
             jsonb_build_array(pg_temp.ln(0, 'Fiberglass', 3000.00, 'Attic 1200SQFT'), pg_temp.ln(1, 'Utility Incentive', -500.00),
                               pg_temp.ln(2, 'Veteran Discount', -100.00), pg_temp.ln(3, 'R-30 Rebate', -400.00))),
  -- An open proposal of the same customer, on no job: its parts are on the owner's list too (the same part, spelled another way).
  pg_temp.pr(679091, 'RV-709', null, jsonb_build_array(pg_temp.ln(0, 'Fiberglass', 900.00), pg_temp.ln(1, 'utility   INCENTIVE', -75.00))),
  -- L: the sample, and its change order (as C) that ServiceMinder books an install of its own from.
  pg_temp.pr(679101, 'RV-710', current_date - 10, pg_temp.sample()),
  pg_temp.pr(679102, 'RV-710', current_date - 1,
             jsonb_build_array(pg_temp.ln(0, 'Home Air Sealing', -1850.00, 'Customer removed the air sealing'),
                               pg_temp.ln(1, 'Air Seal Rebate', 900.00, 'Rebate reversed: the air sealing is off')),
             '{"change_order_for": 679101}'),
  -- L: a rebate taken back that the proposal it changes never gave.
  pg_temp.pr(679111, 'RV-711', current_date - 10, pg_temp.one('Fiberglass', 1500.00, 'Attic 600SQFT')),
  pg_temp.pr(679112, 'RV-711', current_date - 1, pg_temp.one('R-30 Rebate', 250.00, 'Rebate reversed'), '{"change_order_for": 679111}'),
  -- L: more taken back (500.00) than the proposal it changes gave (200.00).
  pg_temp.pr(679121, 'RV-712', current_date - 10, jsonb_build_array(pg_temp.ln(0, 'Fiberglass', 1500.00, 'Attic 600SQFT'), pg_temp.ln(1, 'R-30 Rebate', -200.00))),
  pg_temp.pr(679122, 'RV-712', current_date - 1, pg_temp.one('R-30 Rebate', 500.00, 'Rebate reversed'), '{"change_order_for": 679121}'),
  -- M: the rebate part both ways on the proposal (1,100.00 off, 100.00 back); the change order takes the rest back.
  pg_temp.pr(679131, 'RV-713', current_date - 10,
             jsonb_build_array(pg_temp.ln(0, 'Fiberglass', 3000.00, 'Attic 1200SQFT'), pg_temp.ln(1, 'R-30 Rebate', -1100.00), pg_temp.ln(2, 'R-30 Rebate', 100.00, 'Rebate corrected'))),
  pg_temp.pr(679132, 'RV-713', current_date - 1, pg_temp.one('R-30 Rebate', 1000.00, 'Rebate reversed'), '{"change_order_for": 679131}'),
  -- M: the same proposal; the change order gives 200.00 more rebate.
  pg_temp.pr(679141, 'RV-714', current_date - 10,
             jsonb_build_array(pg_temp.ln(0, 'Fiberglass', 3000.00, 'Attic 1200SQFT'), pg_temp.ln(1, 'R-30 Rebate', -1100.00), pg_temp.ln(2, 'R-30 Rebate', 100.00, 'Rebate corrected'))),
  pg_temp.pr(679142, 'RV-714', current_date - 1, pg_temp.one('R-30 Rebate', -200.00, 'More rebate'), '{"change_order_for": 679141}'),
  -- M: a part of work with a promotion under it (it still adds money); the change order takes work off.
  pg_temp.pr(679151, 'RV-715', current_date - 10,
             jsonb_build_array(pg_temp.ln(0, 'Fiberglass', 3000.00, 'Attic 1200SQFT'), pg_temp.ln(1, 'Fiberglass', -200.00, 'Spring promotion'), pg_temp.ln(2, 'R-30 Rebate', -400.00))),
  pg_temp.pr(679152, 'RV-715', current_date - 1, pg_temp.one('Fiberglass', -500.00, 'Less attic'), '{"change_order_for": 679151}'),
  -- M: a part that only adds money, with "rebate" in its name.
  pg_temp.pr(679161, 'RV-716', current_date - 10,
             jsonb_build_array(pg_temp.ln(0, 'Fiberglass', 1000.00, 'Attic 400SQFT'), pg_temp.ln(1, 'Rebate Paperwork Fee', 50.00))),
  -- N: the rebate is on the bundled proposal; a change order of the main proposal takes the walls off and the rebate back.
  pg_temp.pr(679201, 'RV-717', current_date - 10, pg_temp.one('Fiberglass', 2000.00, 'Attic 800SQFT')),
  pg_temp.pr(679202, 'RV-717', current_date - 9,
             jsonb_build_array(pg_temp.ln(0, 'Cellulose', 1000.00, 'Dense pack the walls 600SQFT'), pg_temp.ln(1, 'Wall Rebate', -300.00)), '{"bundle_with": 679201}'),
  pg_temp.pr(679203, 'RV-717', current_date - 1,
             jsonb_build_array(pg_temp.ln(0, 'Cellulose', -1000.00, 'Walls removed'), pg_temp.ln(1, 'Wall Rebate', 300.00, 'Rebate reversed')), '{"change_order_for": 679201}'),
  -- N: two proposals of the job's own (ServiceMinder's, and one the office adds); the change order of the second takes back some of the first's rebate.
  pg_temp.pr(679211, 'RV-718', current_date - 10, jsonb_build_array(pg_temp.ln(0, 'Fiberglass', 1500.00, 'Attic 600SQFT'), pg_temp.ln(1, 'R-30 Rebate', -400.00))),
  pg_temp.pr(679212, 'RV-718', current_date - 8, pg_temp.one('Cellulose', 1000.00, 'Dense pack the walls 600SQFT')),
  pg_temp.pr(679213, 'RV-718', current_date - 1, pg_temp.one('R-30 Rebate', 150.00, 'Rebate reversed'), '{"change_order_for": 679212}'),
  -- N: as the first, and ServiceMinder books an install of its own from the change order, on an earlier day.
  pg_temp.pr(679221, 'RV-719', current_date - 10, pg_temp.one('Fiberglass', 2000.00, 'Attic 800SQFT')),
  pg_temp.pr(679222, 'RV-719', current_date - 9,
             jsonb_build_array(pg_temp.ln(0, 'Cellulose', 1000.00, 'Dense pack the walls 600SQFT'), pg_temp.ln(1, 'Wall Rebate', -300.00)), '{"bundle_with": 679221}'),
  pg_temp.pr(679223, 'RV-719', current_date - 1, pg_temp.one('Wall Rebate', 300.00, 'Rebate reversed'), '{"change_order_for": 679221}'),
  -- O: the sample (Sales holds the baffles at 60.00 and the bonus at -700.00); the change order takes the baffles off.
  pg_temp.pr(679231, 'RV-720', current_date - 10, pg_temp.sample()),
  pg_temp.pr(679232, 'RV-720', current_date - 1, pg_temp.one('Sales', -60.00, 'Baffle attic space at the eaves'), '{"change_order_for": 679231}'),
  -- O: the sample; the change order takes the bonus back and adds Sales work.
  pg_temp.pr(679241, 'RV-721', current_date - 10, pg_temp.sample()),
  pg_temp.pr(679242, 'RV-721', current_date - 1,
             jsonb_build_array(pg_temp.ln(0, 'Sales', 700.00, 'Bonus Rebate (Valid Until 12/31)'), pg_temp.ln(1, 'Sales', 40.00, 'Bath fan duct and vent run to the exterior')),
             '{"change_order_for": 679241}'),
  -- O: no Sales work on the proposal: a coupon under Sales, and a second coupon on the change order.
  pg_temp.pr(679251, 'RV-722', current_date - 10, jsonb_build_array(pg_temp.ln(0, 'Fiberglass', 2000.00, 'Attic 800SQFT'), pg_temp.ln(1, 'Sales', -200.00, 'Coupon'))),
  pg_temp.pr(679252, 'RV-722', current_date - 1, pg_temp.one('Sales', -100.00, 'Second coupon'), '{"change_order_for": 679251}'),
  -- P: a utility rebate written under a part of work (this is what puts "Home Air Sealing" on the owner's list).
  pg_temp.pr(679301, 'RV-723', current_date - 10,
             jsonb_build_array(pg_temp.ln(0, 'Fiberglass', 2000.00, 'Attic 800SQFT'), pg_temp.ln(1, 'Home Air Sealing', 1850.00, 'Air seal the attic floor'),
                               pg_temp.ln(2, 'Home Air Sealing', -370.00, 'Utility rebate, paid by the program'), pg_temp.ln(3, 'R-30 Rebate', -500.00))),
  -- P: another customer's job; the change order adds air sealing the proposal never had.
  pg_temp.pr(679311, 'RV-724', current_date - 10, jsonb_build_array(pg_temp.ln(0, 'Fiberglass', 3000.00, 'Attic 1200SQFT'), pg_temp.ln(1, 'R-30 Rebate', -1100.00))),
  pg_temp.pr(679312, 'RV-724', current_date - 1, pg_temp.one('Home Air Sealing', 1850.00, 'Air seal the attic floor'), '{"change_order_for": 679311}'),
  -- P: the change order adds the work and its utility rebate under the same part.
  pg_temp.pr(679321, 'RV-725', current_date - 10, jsonb_build_array(pg_temp.ln(0, 'Fiberglass', 3000.00, 'Attic 1200SQFT'), pg_temp.ln(1, 'R-30 Rebate', -1100.00))),
  pg_temp.pr(679322, 'RV-725', current_date - 1,
             jsonb_build_array(pg_temp.ln(0, 'Home Air Sealing', 1850.00, 'Air seal the attic floor'), pg_temp.ln(1, 'Home Air Sealing', -370.00, 'Utility rebate, paid by the program')),
             '{"change_order_for": 679321}'),
  -- P: the change order adds a fee with "rebate" in its name.
  pg_temp.pr(679331, 'RV-726', current_date - 10, jsonb_build_array(pg_temp.ln(0, 'Fiberglass', 3000.00, 'Attic 1200SQFT'), pg_temp.ln(1, 'R-30 Rebate', -1100.00))),
  pg_temp.pr(679332, 'RV-726', current_date - 1, pg_temp.one('Rebate Paperwork Fee', 50.00, 'Filing the rebate forms'), '{"change_order_for": 679331}'),
  -- P: the work and its utility rebate under one part; the change order takes the rebate back (the same words) and adds more work.
  pg_temp.pr(679341, 'RV-727', current_date - 10,
             jsonb_build_array(pg_temp.ln(0, 'Fiberglass', 2000.00, 'Attic 800SQFT'), pg_temp.ln(1, 'Home Air Sealing', 1850.00, 'Air seal the attic floor'),
                               pg_temp.ln(2, 'Home Air Sealing', -370.00, 'Utility rebate, paid by the program'))),
  pg_temp.pr(679342, 'RV-727', current_date - 1,
             jsonb_build_array(pg_temp.ln(0, 'Home Air Sealing', 370.00, 'Utility rebate, paid by the program'), pg_temp.ln(1, 'Home Air Sealing', 400.00, 'Air seal the knee walls too')),
             '{"change_order_for": 679341}'),
  -- P: a part that only ever takes money off (an incentive); the change order takes some of it back.
  pg_temp.pr(679351, 'RV-728', current_date - 10, jsonb_build_array(pg_temp.ln(0, 'Fiberglass', 3000.00, 'Attic 1200SQFT'), pg_temp.ln(1, 'Program Incentive', -500.00))),
  pg_temp.pr(679352, 'RV-728', current_date - 1, pg_temp.one('Program Incentive', 200.00, 'Part of the incentive taken back'), '{"change_order_for": 679351}'),
  -- P: the incentive is given on a change order; a later change order takes some of it back.
  pg_temp.pr(679361, 'RV-731', current_date - 10, jsonb_build_array(pg_temp.ln(0, 'Fiberglass', 3000.00, 'Attic 1200SQFT'), pg_temp.ln(1, 'R-30 Rebate', -1100.00))),
  pg_temp.pr(679362, 'RV-731', current_date - 3, pg_temp.one('Program Incentive', -500.00, 'Incentive added'), '{"change_order_for": 679361}'),
  pg_temp.pr(679363, 'RV-731', current_date - 1, pg_temp.one('Program Incentive', 200.00, 'Part of the incentive taken back'), '{"change_order_for": 679361}'),
  -- P: one change order adds a fee with "rebate" in its name, a later one takes the fee off.
  pg_temp.pr(679371, 'RV-732', current_date - 10, jsonb_build_array(pg_temp.ln(0, 'Fiberglass', 3000.00, 'Attic 1200SQFT'), pg_temp.ln(1, 'R-30 Rebate', -1100.00))),
  pg_temp.pr(679372, 'RV-732', current_date - 3, pg_temp.one('Rebate Paperwork Fee', 50.00, 'Filing the rebate forms'), '{"change_order_for": 679371}'),
  pg_temp.pr(679373, 'RV-732', current_date - 1, pg_temp.one('Rebate Paperwork Fee', -50.00, 'Fee waived'), '{"change_order_for": 679371}'),
  -- Q: the air sealing is priced on the job's other proposal (the office adds it); a change order of the first takes it off.
  pg_temp.pr(679401, 'RV-729', current_date - 10, jsonb_build_array(pg_temp.ln(0, 'Fiberglass', 3000.00, 'Attic 1200SQFT'), pg_temp.ln(1, 'R-30 Rebate', -1100.00))),
  pg_temp.pr(679402, 'RV-729', current_date - 8, pg_temp.one('Home Air Sealing', 1850.00, 'Air seal the attic floor')),
  pg_temp.pr(679403, 'RV-729', current_date - 1, pg_temp.one('Home Air Sealing', -1850.00, 'Customer removed the air sealing'), '{"change_order_for": 679401}'),
  -- Q: one change order adds the air sealing, a later one takes it off.
  pg_temp.pr(679411, 'RV-730', current_date - 10, pg_temp.one('Fiberglass', 3000.00, 'Attic 1200SQFT')),
  pg_temp.pr(679412, 'RV-730', current_date - 3, pg_temp.one('Home Air Sealing', 1850.00, 'Air seal the attic floor'), '{"change_order_for": 679411}'),
  pg_temp.pr(679413, 'RV-730', current_date - 1, pg_temp.one('Home Air Sealing', -1850.00, 'Customer removed the air sealing'), '{"change_order_for": 679411}'),
  -- R: the sample; the change order takes the air sealing off and its rebate back under a part of its own.
  pg_temp.pr(679501, 'RV-733', current_date - 10, pg_temp.sample()),
  pg_temp.pr(679502, 'RV-733', current_date - 1,
             jsonb_build_array(pg_temp.ln(0, 'Home Air Sealing', -1850.00, 'Customer removed the air sealing'), pg_temp.ln(1, 'Rebate Reversal', 900.00, 'Air seal rebate taken back')),
             '{"change_order_for": 679501}'),
  -- R: the change order takes the attic off and its rebate back under another rebate's part.
  pg_temp.pr(679511, 'RV-734', current_date - 10, jsonb_build_array(pg_temp.ln(0, 'Fiberglass', 3000.00, 'Attic 1200SQFT'), pg_temp.ln(1, 'R-30 Rebate', -1100.00))),
  pg_temp.pr(679512, 'RV-734', current_date - 1,
             jsonb_build_array(pg_temp.ln(0, 'Fiberglass', -3000.00, 'Attic removed'), pg_temp.ln(1, 'Attic Rebate', 1100.00, 'Rebate taken back')),
             '{"change_order_for": 679511}'),
  -- R: no rebate was given: there is nothing to take back.
  pg_temp.pr(679521, 'RV-735', current_date - 10, pg_temp.one('Fiberglass', 1500.00, 'Attic 600SQFT')),
  pg_temp.pr(679522, 'RV-735', current_date - 1, pg_temp.one('Rebate Adjustment', 250.00, 'Adjustment'), '{"change_order_for": 679521}'),
  -- R: the proposal itself prices the part as a charge; the change order adds more of it.
  pg_temp.pr(679531, 'RV-736', current_date - 10,
             jsonb_build_array(pg_temp.ln(0, 'Fiberglass', 3000.00, 'Attic 1200SQFT'), pg_temp.ln(1, 'R-30 Rebate', -1100.00), pg_temp.ln(2, 'Rebate Processing', 75.00, 'Filing the forms'))),
  pg_temp.pr(679532, 'RV-736', current_date - 1, pg_temp.one('Rebate Processing', 25.00, 'A second form'), '{"change_order_for": 679531}'),
  -- R: a rebate taken back under a part of its own by one change order, and given again by a later one.
  pg_temp.pr(679541, 'RV-737', current_date - 10, jsonb_build_array(pg_temp.ln(0, 'Fiberglass', 3000.00, 'Attic 1200SQFT'), pg_temp.ln(1, 'R-30 Rebate', -1100.00))),
  pg_temp.pr(679542, 'RV-737', current_date - 3, pg_temp.one('Rebate Correction', 1100.00, 'Rebate taken back'), '{"change_order_for": 679541}'),
  pg_temp.pr(679543, 'RV-737', current_date - 1, pg_temp.one('Rebate Correction', -1100.00, 'Rebate given after all'), '{"change_order_for": 679541}'),
  -- S: both kinds of Sales line side by side on one proposal: work, a bonus rebate, a coupon, a rebate paperwork fee charged and waived.
  pg_temp.pr(679601, 'RV-738', current_date - 10,
             jsonb_build_array(pg_temp.ln(0, 'Fiberglass', 3000.00, 'Attic 1200SQFT'), pg_temp.ln(1, 'Sales', 60.00, 'Baffle attic space at the eaves'),
                               pg_temp.ln(2, 'Sales', -700.00, '25% Bonus Rebate'), pg_temp.ln(3, 'Sales', -200.00, 'Neighbor coupon'),
                               pg_temp.ln(4, 'Sales', -50.00, 'Rebate paperwork fee waived'), pg_temp.ln(5, 'Sales', 75.00, 'Rebate paperwork fee'))),
  -- S: both kinds on a change order, where the proposal has Sales work.
  pg_temp.pr(679611, 'RV-739', current_date - 10, jsonb_build_array(pg_temp.ln(0, 'Fiberglass', 3000.00, 'Attic 1200SQFT'), pg_temp.ln(1, 'Sales', 60.00, 'Baffle attic space at the eaves'))),
  pg_temp.pr(679612, 'RV-739', current_date - 1,
             jsonb_build_array(pg_temp.ln(0, 'Sales', -300.00, 'Bonus rebate'), pg_temp.ln(1, 'Sales', -100.00, 'Neighbor coupon')), '{"change_order_for": 679611}'),
  -- S: one change order takes part of the bonus rebate back; another takes the coupon back and adds Sales work.
  pg_temp.pr(679621, 'RV-740', current_date - 10,
             jsonb_build_array(pg_temp.ln(0, 'Fiberglass', 3000.00, 'Attic 1200SQFT'), pg_temp.ln(1, 'Sales', -700.00, 'Bonus Rebate(Valid Until 9/30)'), pg_temp.ln(2, 'Sales', -200.00, 'Neighbor coupon'))),
  pg_temp.pr(679622, 'RV-740', current_date - 3, pg_temp.one('Sales', 300.00, 'Bonus rebate reduced'), '{"change_order_for": 679621}'),
  pg_temp.pr(679623, 'RV-740', current_date - 1,
             jsonb_build_array(pg_temp.ln(0, 'Sales', 200.00, 'Coupon taken back'), pg_temp.ln(1, 'Sales', 400.00, 'Vent two bath fans')), '{"change_order_for": 679621}'),
  -- S: Sales work whose words mention the rebate; the change order takes that work off, and the bonus back without saying "rebate".
  pg_temp.pr(679631, 'RV-741', current_date - 10,
             jsonb_build_array(pg_temp.ln(0, 'Fiberglass', 3000.00, 'Attic 1200SQFT'), pg_temp.ln(1, 'Sales', 60.00, 'Baffles the rebate asks for'), pg_temp.ln(2, 'Sales', -700.00, 'Bonus Rebate'))),
  pg_temp.pr(679632, 'RV-741', current_date - 1,
             jsonb_build_array(pg_temp.ln(0, 'Sales', -60.00, 'Baffles the rebate asks for'), pg_temp.ln(1, 'Sales', 700.00, 'Bonus taken back')), '{"change_order_for": 679631}'),
  -- S: given by one change order, taken back by a later one.
  pg_temp.pr(679641, 'RV-742', current_date - 10, pg_temp.one('Fiberglass', 3000.00, 'Attic 1200SQFT')),
  pg_temp.pr(679642, 'RV-742', current_date - 3, pg_temp.one('Sales', -700.00, 'Bonus Rebate'), '{"change_order_for": 679641}'),
  pg_temp.pr(679643, 'RV-742', current_date - 1, pg_temp.one('Sales', 700.00, 'Bonus Rebate'), '{"change_order_for": 679641}'),
  -- S: no rebate was given: nothing to take back.
  pg_temp.pr(679651, 'RV-743', current_date - 10, pg_temp.one('Fiberglass', 1500.00, 'Attic 600SQFT')),
  pg_temp.pr(679652, 'RV-743', current_date - 1, pg_temp.one('Sales', 250.00, 'Rebate adjustment'), '{"change_order_for": 679651}'),
  -- S: the bonus rebate and a line correcting it, in the same words, on one proposal.
  pg_temp.pr(679661, 'RV-744', current_date - 10,
             jsonb_build_array(pg_temp.ln(0, 'Fiberglass', 3000.00, 'Attic 1200SQFT'), pg_temp.ln(1, 'Sales', -700.00, 'Bonus Rebate'), pg_temp.ln(2, 'Sales', 200.00, 'Bonus  rebate'))),
  -- S: Sales work that mentions the rebate, taken off in other words at its own amount; a bonus rebate of that very amount beside it.
  pg_temp.pr(679701, 'RV-745', current_date - 10,
             jsonb_build_array(pg_temp.ln(0, 'Fiberglass', 3000.00, 'Attic 1200SQFT'), pg_temp.ln(1, 'Sales', 140.00, 'Bath fan vent, needed for the rebate'))),
  pg_temp.pr(679702, 'RV-745', current_date - 1,
             jsonb_build_array(pg_temp.ln(0, 'Sales', -140.00, 'Customer has a vent, the rebate allows it'), pg_temp.ln(1, 'Sales', -140.00, 'Bonus Rebate')), '{"change_order_for": 679701}'),
  -- S: the same work, taken off as "Remove ...", at another amount, on a job with a rebate.
  pg_temp.pr(679711, 'RV-746', current_date - 10,
             jsonb_build_array(pg_temp.ln(0, 'Fiberglass', 3000.00, 'Attic 1200SQFT'), pg_temp.ln(1, 'R-30 Rebate', -1100.00, 'R-30'),
                               pg_temp.ln(2, 'Sales', 140.00, 'Bath fan vent, needed for the rebate'))),
  pg_temp.pr(679712, 'RV-746', current_date - 1, pg_temp.one('Sales', -120.00, 'Remove bath fan vent needed for the rebate'), '{"change_order_for": 679711}'),
  -- S: part of the work taken off, a smaller size in its words; a rebate in words of its own beside it.
  pg_temp.pr(679721, 'RV-747', current_date - 10,
             jsonb_build_array(pg_temp.ln(0, 'Fiberglass', 3000.00, 'Attic 1200SQFT'), pg_temp.ln(1, 'Sales', 200.00, 'Baffles required by rebate 20 EA'))),
  pg_temp.pr(679722, 'RV-747', current_date - 1,
             jsonb_build_array(pg_temp.ln(0, 'Sales', -100.00, 'Baffles required by rebate 10 EA'), pg_temp.ln(1, 'Sales', -75.00, 'Utility rebate')), '{"change_order_for": 679721}'),
  -- S: a bonus rebate is one whatever its percentage: a charge worded as a bonus rebate never makes it work.
  pg_temp.pr(679731, 'RV-748', current_date - 10,
             jsonb_build_array(pg_temp.ln(0, 'Fiberglass', 3000.00, 'Attic 1200SQFT'), pg_temp.ln(1, 'Sales', 100.00, '10% Bonus Rebate'))),
  pg_temp.pr(679732, 'RV-748', current_date - 1, pg_temp.one('Sales', -50.00, '5% Bonus Rebate'), '{"change_order_for": 679731}')))
  is not null as saved \gset
-- F names a proposal Koala has not read.
select pg_temp.roots('{"RV01": 679001, "RV02": 679011, "RV03": 679021, "RV04": 679031, "RV05": 679041, "RV06": 679051, "RV07": 679061, "RV08": 679071, "RV09": 679081,
                       "RV10": 679101, "RV11": 679102, "RV12": 679111, "RV13": 679112, "RV14": 679121, "RV15": 679122,
                       "RV16": 679131, "RV17": 679141, "RV18": 679151, "RV19": 679161,
                       "RV20": 679201, "RV21": 679211, "RV22": 679221, "RV23": 679223, "RV24": 679231, "RV25": 679241, "RV26": 679251,
                       "RV27": 679301, "RV28": 679311, "RV29": 679321, "RV30": 679331, "RV31": 679341, "RV32": 679351, "RV33": 679401, "RV34": 679411,
                       "RV35": 679361, "RV36": 679371, "RV37": 679501, "RV38": 679511, "RV39": 679521, "RV40": 679531, "RV41": 679541,
                       "RV42": 679601, "RV43": 679611, "RV44": 679621, "RV45": 679631, "RV46": 679641, "RV47": 679651, "RV48": 679661,
                       "RV49": 679701, "RV50": 679711, "RV51": 679721, "RV52": 679731}')
  is not null as r1 \gset
-- N: the office adds the customer's other accepted proposal to the job.
select pg_temp.use('RV21', 679212) is not null as added \gset
-- Q: and here.
select pg_temp.use('RV33', 679402) is not null as added_q \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
select pg_temp.scope('RV01') as crew_scope_before \gset
select set_config('px.crew_scope', :'crew_scope_before', false) \gset

do $$
declare office text := current_setting('px.office'); owner text := current_setting('px.owner'); crew text := current_setting('px.crewa');
        estim text := current_setting('px.estim'); n int; t text; x text;
begin
  -- The setting the migration adds: the payer's name, no choice yet.
  assert (select value from app_settings where key = 'rebate_revenue') = '{"payer": "Energize Delaware", "parts": {}}'::jsonb,
    'the migration adds the setting: Energize Delaware pays, no choice saved: ' || current_setting('px.settings');

  -- A. The owner's sample.
  assert pg_temp.money('RV01', office) = '4510.00 | 3500.00 | 0.00 | 8010.00', 'A: the sample: 4,510 from the customer, 3,500 from the program, revenue 8,010: ' || pg_temp.money('RV01', office);
  assert pg_temp.rebate_lines(679001, office) = '7:program:900.00,8:program:1100.00,9:program:200.00,10:program:600.00,11:program:700.00',
    'A: the four rebate parts and the "Bonus Rebate" under Sales are the program''s: ' || pg_temp.rebate_lines(679001, office);
  -- B. Only a "Bonus Rebate" under Sales.
  assert pg_temp.money('RV02', office) = '1300.00 | 700.00 | 0.00 | 2000.00', 'B: the program pays a "Bonus Rebate" under Sales: ' || pg_temp.money('RV02', office);
  -- C. A take-off with its rebate reversed: 4,510 - 1,850 + 900 = 3,560 from the customer; 3,500 - 900 = 2,600 from the program.
  assert pg_temp.money('RV03', office) = '3560.00 | 2600.00 | 0.00 | 6160.00', 'C: the take-off is no rebate, the reversed rebate comes off: ' || pg_temp.money('RV03', office);
  assert pg_temp.rebate_lines(679022, office) = '1:reversal:-900.00', 'C: the change order: only the reversed rebate reads as the program''s: ' || pg_temp.rebate_lines(679022, office);
  -- D. A reduction under the work's own part, and more rebate: 4,510 - 570 = 3,940; 3,500 + 200 = 3,700.
  assert pg_temp.money('RV04', office) = '3940.00 | 3700.00 | 0.00 | 7640.00', 'D: the reduction is the business''s own, the added rebate the program''s: ' || pg_temp.money('RV04', office);
  assert pg_temp.rebate_lines(679032, office) = '1:program:200.00', 'D: the reduction under Home Air Sealing is not listed as a rebate or a discount part: ' || pg_temp.rebate_lines(679032, office);
  -- E. Internal lines count as they do in the total: 2,000 - 300 + 400 - 50 = 2,050; the program pays 350.
  assert pg_temp.money('RV05', office) = '2050.00 | 350.00 | 0.00 | 2400.00', 'E: internal lines count as in the total: ' || pg_temp.money('RV05', office);
  -- F. Not read yet: nothing built on an unknown total.
  assert pg_temp.money('RV06', office) = '- | - | - | -', 'F: a proposal not read yet: no total, no program amount, no revenue: ' || pg_temp.money('RV06', office);
  -- G. Tax is in what the customer pays, never in revenue; an option not chosen counts nothing.
  assert pg_temp.money('RV07', office) = '860.00 | 200.00 | 60.00 | 1000.00', 'G: 860 from the customer, 60 of it tax, 200 from the program: revenue 1,000: ' || pg_temp.money('RV07', office);
  assert pg_temp.rebate_lines(679061, office) = '1:program:200.00', 'G: the option not chosen is no rebate: ' || pg_temp.rebate_lines(679061, office);
  -- H. A rebate reversed that was never given: never below zero.
  assert pg_temp.money('RV08', office) = '1750.00 | 0.00 | 0.00 | 1750.00', 'H: the program''s amount is never negative: ' || pg_temp.money('RV08', office);
  -- I, by the rule alone: only the part named a rebate.
  assert pg_temp.money('RV09', office) = '2000.00 | 400.00 | 0.00 | 2400.00', 'I: by the rule, only the R-30 Rebate is the program''s: ' || pg_temp.money('RV09', office);
  -- L. A change order counted on another job than the proposal it changes: its own install, on the
  -- earlier day. The sample stays whole on its job; the take-off and the rebate taken back are on the
  -- change order's job. Together: 3,560 from the customer, 2,600 from the program, revenue 6,160, as C.
  assert pg_temp.job_of('RV10') <> pg_temp.job_of('RV11'), 'L: two installs, two jobs';
  assert pg_temp.listed('RV10') = '679101:root:counted,679102:change_order:elsewhere' and pg_temp.listed('RV11') = '679102:root:counted',
    'L: the change order counts on its own install: ' || pg_temp.listed('RV10') || ' / ' || pg_temp.listed('RV11');
  assert pg_temp.money('RV10', office) = '4510.00 | 3500.00 | 0.00 | 8010.00', 'L: the proposal''s job keeps the whole rebate: ' || pg_temp.money('RV10', office);
  assert pg_temp.money('RV11', office) = '-950.00 | -900.00 | 0.00 | -1850.00', 'L: the rebate taken back comes off on the change order''s job: ' || pg_temp.money('RV11', office);
  -- Never given, so nothing to take back; and never more than was given (200.00 of the 500.00).
  assert pg_temp.money('RV12', office) = '1500.00 | 0.00 | 0.00 | 1500.00' and pg_temp.money('RV13', office) = '250.00 | 0.00 | 0.00 | 250.00',
    'L: a rebate never given is not taken back on another job either: ' || pg_temp.money('RV12', office) || ' / ' || pg_temp.money('RV13', office);
  assert pg_temp.money('RV14', office) = '1300.00 | 200.00 | 0.00 | 1500.00' and pg_temp.money('RV15', office) = '500.00 | -200.00 | 0.00 | 300.00',
    'L: no more is taken back than the proposal gave: ' || pg_temp.money('RV14', office) || ' / ' || pg_temp.money('RV15', office);
  -- M. A rebate part both ways on the proposal: 1,100 off and 100 back is 1,000 from the program; the
  -- change order takes that 1,000 back: the customer pays the whole 3,000 and the program nothing.
  assert pg_temp.rebate_lines(679131, office) = '1:program:1100.00,2:reversal:-100.00', 'M: the line that adds money back is a rebate taken back: ' || pg_temp.rebate_lines(679131, office);
  assert pg_temp.rebate_lines(679132, office) = '0:reversal:-1000.00', 'M: the change order''s line under the rebate part is a rebate taken back: ' || pg_temp.rebate_lines(679132, office);
  assert pg_temp.money('RV16', office) = '3000.00 | 0.00 | 0.00 | 3000.00', 'M: the rebate wholly taken back: ' || pg_temp.money('RV16', office);
  -- More rebate on the change order: 1,000 + 200 from the program; the customer pays 1,800.
  assert pg_temp.rebate_lines(679142, office) = '0:program:200.00', 'M: more rebate under the same part: ' || pg_temp.rebate_lines(679142, office);
  assert pg_temp.money('RV17', office) = '1800.00 | 1200.00 | 0.00 | 3000.00', 'M: and it counts: ' || pg_temp.money('RV17', office);
  -- A part of work with a promotion under it is still work: the change order's line is a take-off.
  assert pg_temp.rebate_lines(679152, office) = '(none)', 'M: work taken off is neither a rebate nor a discount part: ' || pg_temp.rebate_lines(679152, office);
  assert pg_temp.money('RV18', office) = '1900.00 | 400.00 | 0.00 | 2300.00', 'M: ' || pg_temp.money('RV18', office);
  -- A part that only adds money is nothing, whatever its name.
  assert pg_temp.rebate_lines(679161, office) = '(none)' and pg_temp.money('RV19', office) = '1050.00 | 0.00 | 0.00 | 1050.00',
    'M: a fee with rebate in its name takes nothing back: ' || pg_temp.rebate_lines(679161, office) || ' / ' || pg_temp.money('RV19', office);
  -- N. Never below zero for everything counted on the job together. The rebate is on the bundled
  -- proposal and the main proposal's change order takes it back: the customer pays 2,000.00 for
  -- 2,000.00 of work and the program nothing.
  assert pg_temp.listed('RV20') = '679201:root:counted,679202:bundled:counted,679203:change_order:counted', 'N: all three count on the job: ' || pg_temp.listed('RV20');
  assert pg_temp.money('RV20', office) = '2000.00 | 0.00 | 0.00 | 2000.00', 'N: a bundle''s rebate taken back by the main proposal''s change order comes off: ' || pg_temp.money('RV20', office);
  assert pg_temp.rebate_lines(679203, office) = '1:reversal:-300.00',
    'N: the bundle''s work the change order takes off is work, never a discount; the rebate line is a rebate taken back: ' || pg_temp.rebate_lines(679203, office);
  -- Two proposals of the job's own: 1,100 + 1,000 + 150 from the customer; 400 - 150 from the program.
  assert pg_temp.listed('RV21') = '679211:root:counted,679212:office:counted,679213:change_order:counted', 'N: the office''s proposal and its change order count too: ' || pg_temp.listed('RV21');
  assert pg_temp.money('RV21', office) = '2250.00 | 250.00 | 0.00 | 2500.00', 'N: a rebate on one proposal taken back by the other''s change order comes off: ' || pg_temp.money('RV21', office);
  -- The change order counted on its own install: the bundle's rebate stays whole on the first job and
  -- comes off on the change order's; together 3,000 from the customer and nothing from the program.
  assert pg_temp.listed('RV22') = '679221:root:counted,679222:bundled:counted,679223:change_order:elsewhere' and pg_temp.listed('RV23') = '679223:root:counted',
    'N: the change order counts on its own install: ' || pg_temp.listed('RV22') || ' / ' || pg_temp.listed('RV23');
  assert pg_temp.money('RV22', office) = '2700.00 | 300.00 | 0.00 | 3000.00' and pg_temp.money('RV23', office) = '300.00 | -300.00 | 0.00 | 0.00',
    'N: a bundle''s rebate taken back on the change order''s own job: ' || pg_temp.money('RV22', office) || ' / ' || pg_temp.money('RV23', office);
  -- O, by the rule alone: the baffles taken off (work); the bonus rebate taken back and Sales work
  -- added; a second coupon (the business's own).
  assert pg_temp.money('RV24', office) = '4450.00 | 3500.00 | 0.00 | 7950.00' and pg_temp.rebate_lines(679232, office) = '(none)',
    'O: Sales work taken off is neither a rebate nor a discount: ' || pg_temp.money('RV24', office) || ' / ' || pg_temp.rebate_lines(679232, office);
  assert pg_temp.money('RV25', office) = '5250.00 | 2800.00 | 0.00 | 8050.00' and pg_temp.rebate_lines(679242, office) = '0:reversal:-700.00',
    'O: a bonus rebate taken back comes off, Sales work added does not: ' || pg_temp.money('RV25', office) || ' / ' || pg_temp.rebate_lines(679242, office);
  assert pg_temp.money('RV26', office) = '1700.00 | 0.00 | 0.00 | 1700.00' and pg_temp.rebate_lines(679252, office) = '0:own:100.00',
    'O: a second coupon is the business''s own: ' || pg_temp.money('RV26', office) || ' / ' || pg_temp.rebate_lines(679252, office);
  -- P, by the rule alone. A utility rebate written under a part of work is the business's own until
  -- the owner says otherwise; work a change order adds is work.
  assert pg_temp.money('RV27', office) = '2980.00 | 500.00 | 0.00 | 3480.00' and pg_temp.rebate_lines(679301, office) = '2:own:370.00,3:program:500.00',
    'P: by the rule a discount under a part of work is the business''s own: ' || pg_temp.money('RV27', office) || ' / ' || pg_temp.rebate_lines(679301, office);
  assert pg_temp.money('RV28', office) = '3750.00 | 1100.00 | 0.00 | 4850.00' and pg_temp.rebate_lines(679312, office) = '(none)',
    'P: work a change order adds is work: ' || pg_temp.money('RV28', office) || ' / ' || pg_temp.rebate_lines(679312, office);
  assert pg_temp.money('RV29', office) = '3380.00 | 1100.00 | 0.00 | 4480.00' and pg_temp.rebate_lines(679322, office) = '1:own:370.00',
    'P: by the rule the discount beside the work a change order adds is the business''s own: ' || pg_temp.money('RV29', office) || ' / ' || pg_temp.rebate_lines(679322, office);
  -- A fee with "rebate" in its name that a change order adds takes nothing back: no line under that
  -- part takes money off among the proposals read with it. 3,000 - 1,100 + 50 from the customer.
  assert pg_temp.money('RV30', office) = '1950.00 | 1100.00 | 0.00 | 3050.00' and pg_temp.rebate_lines(679332, office) = '(none)',
    'P: a fee with rebate in its name that a change order adds takes no rebate back: ' || pg_temp.money('RV30', office) || ' / ' || pg_temp.rebate_lines(679332, office);
  assert pg_temp.money('RV31', office) = '4250.00 | 0.00 | 0.00 | 4250.00' and pg_temp.rebate_lines(679342, office) = '(none)',
    'P: by the rule nothing under a part of work is the program''s: ' || pg_temp.money('RV31', office) || ' / ' || pg_temp.rebate_lines(679342, office);
  assert pg_temp.money('RV32', office) = '2700.00 | 0.00 | 0.00 | 2700.00', 'P: by the rule an incentive is the business''s own: ' || pg_temp.money('RV32', office);
  -- The incentive given on a change order (3,000 - 1,100 - 500 + 200 from the customer): by the rule
  -- the business's own discount, and the line that adds some of it back is nothing.
  assert pg_temp.listed('RV35') = '679361:root:counted,679362:change_order:counted,679363:change_order:counted', 'P: all three count on the job: ' || pg_temp.listed('RV35');
  assert pg_temp.money('RV35', office) = '1600.00 | 1100.00 | 0.00 | 2700.00' and pg_temp.rebate_lines(679362, office) = '0:own:500.00' and pg_temp.rebate_lines(679363, office) = '(none)',
    'P: by the rule an incentive given on a change order is the business''s own: ' || pg_temp.money('RV35', office) || ' / ' || pg_temp.rebate_lines(679362, office) || ' / ' || pg_temp.rebate_lines(679363, office);
  -- A fee with "rebate" in its name that one change order adds and a later one takes off: a fee both
  -- times (3,000 - 1,100 + 50 - 50 from the customer), never a rebate taken back and a rebate.
  assert pg_temp.money('RV36', office) = '1900.00 | 1100.00 | 0.00 | 3000.00' and pg_temp.rebate_lines(679372, office) = '(none)' and pg_temp.rebate_lines(679373, office) = '(none)',
    'P: a fee one change order adds and a later one takes off is a fee both times: ' || pg_temp.money('RV36', office) || ' / ' || pg_temp.rebate_lines(679372, office) || ' / ' || pg_temp.rebate_lines(679373, office);
  -- Q, by the rule alone: the take-off is work taken off, never a discount of the business's either
  -- (the work is priced on the job's other proposal; an earlier change order added it).
  assert pg_temp.listed('RV33') = '679401:root:counted,679402:office:counted,679403:change_order:counted', 'Q: all three count on the job: ' || pg_temp.listed('RV33');
  assert pg_temp.money('RV33', office) = '1900.00 | 1100.00 | 0.00 | 3000.00' and pg_temp.rebate_lines(679403, office) = '(none)',
    'Q: work priced on the job''s other proposal and taken off by a change order is neither a rebate nor a discount: ' || pg_temp.money('RV33', office) || ' / ' || pg_temp.rebate_lines(679403, office);
  assert pg_temp.money('RV34', office) = '3000.00 | 0.00 | 0.00 | 3000.00' and pg_temp.rebate_lines(679412, office) = '(none)' and pg_temp.rebate_lines(679413, office) = '(none)',
    'Q: work one change order adds and a later one takes off is neither: ' || pg_temp.money('RV34', office) || ' / ' || pg_temp.rebate_lines(679412, office) || ' / ' || pg_temp.rebate_lines(679413, office);
  -- R, by the rule alone. A rebate taken back under a part of its own: the take-off is work, the
  -- line under "Rebate Reversal" takes the air seal rebate back. 3,560 from the customer, 3,500 - 900
  -- from the program: 6,160, as C.
  assert pg_temp.listed('RV37') = '679501:root:counted,679502:change_order:counted', 'R: both count on the job: ' || pg_temp.listed('RV37');
  assert pg_temp.money('RV37', office) = '3560.00 | 2600.00 | 0.00 | 6160.00' and pg_temp.rebate_lines(679502, office) = '1:reversal:-900.00',
    'R: a rebate taken back under a part of its own comes off what the program pays: ' || pg_temp.money('RV37', office) || ' / ' || pg_temp.rebate_lines(679502, office);
  -- Under another rebate's part: the attic and its rebate are both off, so the job earns nothing.
  assert pg_temp.money('RV38', office) = '0.00 | 0.00 | 0.00 | 0.00' and pg_temp.rebate_lines(679512, office) = '1:reversal:-1100.00',
    'R: a rebate taken back under another rebate''s part comes off: ' || pg_temp.money('RV38', office) || ' / ' || pg_temp.rebate_lines(679512, office);
  -- No rebate given among the proposals read with it: nothing to take back, the line is a charge.
  assert pg_temp.money('RV39', office) = '1750.00 | 0.00 | 0.00 | 1750.00' and pg_temp.rebate_lines(679522, office) = '(none)',
    'R: with no rebate given, a line under a rebate part takes nothing back: ' || pg_temp.money('RV39', office) || ' / ' || pg_temp.rebate_lines(679522, office);
  -- A part the proposal itself prices as a charge is a charge on the change order too: 3,000 - 1,100 + 75 + 25.
  assert pg_temp.money('RV40', office) = '2000.00 | 1100.00 | 0.00 | 3100.00' and pg_temp.rebate_lines(679532, office) = '(none)' and pg_temp.rebate_lines(679531, office) = '1:program:1100.00',
    'R: a part the proposal prices as a charge takes no rebate back: ' || pg_temp.money('RV40', office) || ' / ' || pg_temp.rebate_lines(679532, office);
  -- Taken back by one change order and given again by a later one: 3,000 - 1,100 + 1,100 - 1,100 from
  -- the customer, 1,100 - 1,100 + 1,100 from the program.
  assert pg_temp.listed('RV41') = '679541:root:counted,679542:change_order:counted,679543:change_order:counted', 'R: all three count on the job: ' || pg_temp.listed('RV41');
  assert pg_temp.money('RV41', office) = '1900.00 | 1100.00 | 0.00 | 3000.00' and pg_temp.rebate_lines(679542, office) = '0:reversal:-1100.00' and pg_temp.rebate_lines(679543, office) = '0:program:1100.00',
    'R: a rebate taken back and given again under the same part: ' || pg_temp.money('RV41', office) || ' / ' || pg_temp.rebate_lines(679542, office) || ' / ' || pg_temp.rebate_lines(679543, office);
  -- S, by the rule alone. Both kinds side by side: 3,000 + 60 - 700 - 200 - 50 + 75 from the customer;
  -- the bonus rebate from the program; the coupon and the fee waived the business's own.
  assert pg_temp.money('RV42', office) = '2185.00 | 700.00 | 0.00 | 2885.00' and pg_temp.rebate_lines(679601, office) = '2:program:700.00,3:own:200.00,4:own:50.00',
    'S: on one proposal the bonus rebate under Sales is the program''s, the coupon and the fee waived the business''s own: ' || pg_temp.money('RV42', office) || ' / ' || pg_temp.rebate_lines(679601, office);
  -- On a change order, beside Sales work: the bonus rebate counts; the coupon could be that work taken off.
  assert pg_temp.money('RV43', office) = '2660.00 | 300.00 | 0.00 | 2960.00' and pg_temp.rebate_lines(679612, office) = '0:program:300.00',
    'S: a bonus rebate on a change order counts whatever Sales work the proposal has, the coupon beside it does not: ' || pg_temp.money('RV43', office) || ' / ' || pg_temp.rebate_lines(679612, office);
  -- Taken back in part: 700 - 300. The coupon taken back and the Sales work added are nothing.
  assert pg_temp.money('RV44', office) = '3000.00 | 400.00 | 0.00 | 3400.00' and pg_temp.rebate_lines(679622, office) = '0:reversal:-300.00' and pg_temp.rebate_lines(679623, office) = '(none)',
    'S: part of the bonus rebate taken back comes off, a coupon taken back does not: ' || pg_temp.money('RV44', office) || ' / ' || pg_temp.rebate_lines(679622, office) || ' / ' || pg_temp.rebate_lines(679623, office);
  -- Sales work whose words mention the rebate is work, there and when a change order takes it off.
  assert pg_temp.money('RV45', office) = '3000.00 | 0.00 | 0.00 | 3000.00' and pg_temp.rebate_lines(679631, office) = '2:program:700.00' and pg_temp.rebate_lines(679632, office) = '1:reversal:-700.00',
    'S: Sales work that mentions the rebate is work, a bonus taken back at its amount comes off: ' || pg_temp.money('RV45', office) || ' / ' || pg_temp.rebate_lines(679631, office) || ' / ' || pg_temp.rebate_lines(679632, office);
  assert pg_temp.money('RV46', office) = '3000.00 | 0.00 | 0.00 | 3000.00' and pg_temp.rebate_lines(679642, office) = '0:program:700.00' and pg_temp.rebate_lines(679643, office) = '0:reversal:-700.00',
    'S: a bonus rebate one change order gives and a later one takes back: ' || pg_temp.money('RV46', office) || ' / ' || pg_temp.rebate_lines(679642, office) || ' / ' || pg_temp.rebate_lines(679643, office);
  assert pg_temp.money('RV47', office) = '1750.00 | 0.00 | 0.00 | 1750.00' and pg_temp.rebate_lines(679652, office) = '(none)',
    'S: with no rebate given there is nothing to take back: ' || pg_temp.money('RV47', office) || ' / ' || pg_temp.rebate_lines(679652, office);
  assert pg_temp.money('RV48', office) = '2500.00 | 500.00 | 0.00 | 3000.00' and pg_temp.rebate_lines(679661, office) = '1:program:700.00,2:reversal:-200.00',
    'S: a line correcting the bonus rebate on the same proposal, in the same words: ' || pg_temp.money('RV48', office) || ' / ' || pg_temp.rebate_lines(679661, office);
  -- Sales work that mentions the rebate, taken off in other words: work, never a rebate.
  assert pg_temp.money('RV49', office) = '2860.00 | 140.00 | 0.00 | 3000.00' and pg_temp.rebate_lines(679702, office) = '1:program:140.00',
    'S: work taken off at its own amount is work, a bonus rebate of that amount is a rebate: ' || pg_temp.money('RV49', office) || ' / ' || pg_temp.rebate_lines(679702, office);
  assert pg_temp.money('RV50', office) = '1920.00 | 1100.00 | 0.00 | 3020.00' and pg_temp.rebate_lines(679712, office) = '(none)',
    'S: work taken off as "Remove ..." is work: ' || pg_temp.money('RV50', office) || ' / ' || pg_temp.rebate_lines(679712, office);
  assert pg_temp.money('RV51', office) = '3025.00 | 75.00 | 0.00 | 3100.00' and pg_temp.rebate_lines(679722, office) = '1:program:75.00',
    'S: part of the work taken off is work, a rebate in words of its own is a rebate: ' || pg_temp.money('RV51', office) || ' / ' || pg_temp.rebate_lines(679722, office);
  assert pg_temp.money('RV52', office) = '3050.00 | 50.00 | 0.00 | 3100.00' and pg_temp.rebate_lines(679732, office) = '0:program:50.00',
    'S: a bonus rebate at another percentage is still a rebate: ' || pg_temp.money('RV52', office) || ' / ' || pg_temp.rebate_lines(679732, office);
  -- The owner reads the same, to the cent; and what the customer pays is the sold price the Jobs list
  -- has always read (serviceminder_job_summary, untouched), for every job.
  for e in 1..48 loop
    x := 'RV' || lpad(e::text, 2, '0');
    assert pg_temp.money(x, owner) = pg_temp.money(x, office), 'the owner reads what the office reads: ' || x;
    assert split_part(pg_temp.money(x, office), ' | ', 1) = split_part(pg_temp.jobs_row(x), ' ', 1)
        or (pg_temp.money(x, office) = '- | - | - | -' and pg_temp.jobs_row(x) like 'being read%'),
      'the customer pays what the Jobs list says the job was sold for: ' || x || ': ' || pg_temp.money(x, office) || ' / ' || pg_temp.jobs_row(x);
  end loop;
  assert not exists (select 1 from information_schema.columns where table_name = 'serviceminder_job_summary' and column_name in ('program_rebates', 'sales_tax', 'revenue')),
    'the summary the Jobs list has always read is as it was: no column added';

  -- The owner's list: each rebate or discount part seen on a line that takes money off, the rule's
  -- answer, and on how many proposals; never a part of work a change order took off or reduced. And
  -- each part with "rebate" in its name that a change order adds money under (R, and the fee of P):
  -- never one the proposal itself prices as a charge (Rebate Processing).
  t := pg_temp.parts(owner);
  assert t = 'air seal rebate:program,attic rebate:program,fiberglass:own,foundation wall rebate:program,home air sealing:own,program incentive:own,r-30 rebate:program,'
          || 'rebate adjustment:program,rebate correction:program,rebate paperwork fee:own,rebate reversal:program,rim joist rebate:program,sales:own,sales: rebate:program,utility incentive:own,veteran discount:own,wall rebate:program',
    'the owner''s list (never Cellulose: a change order took a bundled proposal''s walls off; never Rebate Processing: the proposal prices it as a charge): ' || t;
  x := split_part(pg_temp.part('home air sealing', owner), '|', 2);
  assert x = '3', 'Home Air Sealing is on the list for the three proposals with a discount written under it, never for the air sealing a change order took off (Q): ' || x;
  assert pg_temp.parts(office) = t, 'the office reads the same list';
  assert pg_temp.part('utility incentive', owner) = 'Utility Incentive|2|own|-|own|false' and pg_temp.part('veteran discount', owner) = 'Veteran Discount|1|own|-|own|false',
    'each part once however it is spelled, with how many proposals it is on (an open one too): ' || pg_temp.part('utility incentive', owner) || ' / ' || pg_temp.part('veteran discount', owner);
  -- R. A part a change order adds money under and no line takes money off under: listed for that
  -- (adds_only), on how many change orders, with the rule's answer: it takes a rebate back (program)
  -- unless its name says it is a fee (own).
  assert pg_temp.part('rebate reversal', owner) = 'Rebate Reversal|1|program|-|program|true' and pg_temp.part('attic rebate', owner) = 'Attic Rebate|1|program|-|program|true'
     and pg_temp.part('rebate adjustment', owner) = 'Rebate Adjustment|1|program|-|program|true',
    'R: a part a change order adds money under is on the list, by the rule a rebate taken back: ' || pg_temp.part('rebate reversal', owner) || ' / ' || pg_temp.part('attic rebate', owner)
    || ' / ' || pg_temp.part('rebate adjustment', owner);
  assert pg_temp.part('rebate paperwork fee', owner) = 'Rebate Paperwork Fee|2|own|-|own|true',
    'R: a part named a fee is on the list as a fee the business charges: ' || pg_temp.part('rebate paperwork fee', owner);
  assert pg_temp.part('rebate correction', owner) = 'Rebate Correction|1|program|-|program|false',
    'R: a part with a line that takes money off is listed for that line: ' || pg_temp.part('rebate correction', owner);
  assert pg_temp.part('rebate processing', owner) = '(not listed)', 'R: a part the proposal prices as a charge is not on the list: ' || pg_temp.part('rebate processing', owner);
  assert serviceminder_rebate_default('rebate paperwork fee') = 'own' and serviceminder_rebate_default('rebate fees') = 'own' and serviceminder_rebate_default('r-30 rebate') = 'program'
     and serviceminder_rebate_default('coffee rebate') = 'program' and serviceminder_rebate_default('sales') = 'own' and serviceminder_rebate_default('veteran discount') = 'own',
    'the rule: "rebate" in the name, not "Sales", and not a name that says it is a fee (the word, never part of another word)';

  assert pg_temp.part('sales: rebate', owner) like 'Sales|%|program|-|program|false' and pg_temp.part('sales', owner) like 'Sales|%|own|-|own|false',
    'S: the bonus rebates under Sales are a row of their own on the list, apart from the other Sales lines: ' || pg_temp.part('sales: rebate', owner) || ' / ' || pg_temp.part('sales', owner);
  assert serviceminder_rebate_line_key('Sales', 'Bonus Rebate') = 'sales: rebate' and serviceminder_rebate_line_key(' SALES ', '25% Bonus REBATE') = 'sales: rebate'
     and serviceminder_rebate_line_key('Sales', 'Bonus rebate') = 'sales: rebate' and serviceminder_rebate_line_key('Sales', 'Bonus Rebate (Valid until 12/31)') = 'sales: rebate'
     and serviceminder_rebate_line_key('Sales', 'Bonus Rebate(Valid Until 9/30)') = 'sales: rebate' and serviceminder_rebate_line_key('Sales', 'Rebate paperwork fee') = 'sales'
     and serviceminder_rebate_line_key('Sales', 'Coupon') = 'sales' and serviceminder_rebate_line_key('Sales', null) = 'sales'
     and serviceminder_rebate_line_key('Fiberglass', 'Bonus Rebate') = 'fiberglass' and serviceminder_rebate_default('sales: rebate') = 'program',
    'S: the words that make a Sales line a bonus rebate';

  -- I. The owner's choices override the rule; the office cannot save them.
  assert pg_temp.choose(office, '{"r-30 rebate": "own"}') = 0, 'the office changes no choice';
  assert pg_temp.money('RV09', office) = '2000.00 | 400.00 | 0.00 | 2400.00', 'and nothing changed';
  assert pg_temp.choose(owner, '{"r-30 rebate": "own", "utility incentive": "program", "home air sealing": "program", "not a choice": "maybe"}') = 1, 'the owner saves the choices';
  assert pg_temp.money('RV09', office) = '2000.00 | 500.00 | 0.00 | 2500.00', 'I: the R-30 Rebate is now the business''s own, the Utility Incentive the program''s: ' || pg_temp.money('RV09', office);
  assert pg_temp.money('RV01', office) = '4510.00 | 2400.00 | 0.00 | 6910.00', 'I: and on the sample too: 3,500 less the R-30 Rebate''s 1,100: ' || pg_temp.money('RV01', office);
  -- A part of work marked by mistake: the change order's take-off (C) and reduction (D) are still no rebate.
  assert pg_temp.money('RV03', office) = '3560.00 | 1500.00 | 0.00 | 5060.00', 'I: a take-off under a part of work is never a rebate, whatever the owner marked: ' || pg_temp.money('RV03', office);
  assert pg_temp.money('RV04', office) = '3940.00 | 2600.00 | 0.00 | 6540.00', 'I: nor a reduction under it: ' || pg_temp.money('RV04', office);
  assert pg_temp.parts(owner) like '%r-30 rebate:own,%utility incentive:program,%', 'the list shows the owner''s choices: ' || pg_temp.parts(owner);
  -- M, with a part of work marked by mistake that has a promotion under it on the proposal: the
  -- promotion is the owner's say, the change order's take-off is still no rebate.
  assert pg_temp.choose(owner, '{"fiberglass": "program"}') = 1, 'the owner marks a part of work';
  assert pg_temp.rebate_lines(679152, office) = '(none)' and pg_temp.money('RV18', office) = '1900.00 | 600.00 | 0.00 | 2500.00',
    'M: a take-off under a part of work with a promotion under it is never a rebate: ' || pg_temp.rebate_lines(679152, office) || ' / ' || pg_temp.money('RV18', office);
  -- P. The owner says the program pays the lines that take money off under Home Air Sealing (the
  -- utility rebate written under the work's own part) and under the incentive.
  assert pg_temp.choose(owner, '{"home air sealing": "program", "program incentive": "program"}') = 1, 'the owner says the program pays those lines';
  assert pg_temp.money('RV27', office) = '2980.00 | 870.00 | 0.00 | 3850.00' and pg_temp.rebate_lines(679301, office) = '2:program:370.00,3:program:500.00',
    'P: the utility rebate under the part of work is the program''s now: ' || pg_temp.money('RV27', office) || ' / ' || pg_temp.rebate_lines(679301, office);
  -- Work a change order adds under that part is still work: the job's R-30 rebate stays whole.
  assert pg_temp.rebate_lines(679312, office) = '(none)' and pg_temp.money('RV28', office) = '3750.00 | 1100.00 | 0.00 | 4850.00',
    'P: work a change order adds under a part the owner marked is no rebate taken back: ' || pg_temp.rebate_lines(679312, office) || ' / ' || pg_temp.money('RV28', office);
  -- The work and its utility rebate on the change order: 1,100 + 370 from the program.
  assert pg_temp.rebate_lines(679322, office) = '1:program:370.00' and pg_temp.money('RV29', office) = '3380.00 | 1470.00 | 0.00 | 4850.00',
    'P: a change order''s work and the rebate beside it: the work is work, the rebate the program''s: ' || pg_temp.rebate_lines(679322, office) || ' / ' || pg_temp.money('RV29', office);
  assert pg_temp.money('RV30', office) = '1950.00 | 1100.00 | 0.00 | 3050.00', 'P: the fee still takes nothing back: ' || pg_temp.money('RV30', office);
  -- The rebate under the part of work taken back by the change order (the same words): 370 - 370; the
  -- work it adds beside it is work.
  assert pg_temp.rebate_lines(679342, office) = '0:reversal:-370.00' and pg_temp.money('RV31', office) = '4250.00 | 0.00 | 0.00 | 4250.00',
    'P: a line that fits the rebate written under a part of work takes it back, the work added beside it does not: ' || pg_temp.rebate_lines(679342, office) || ' / ' || pg_temp.money('RV31', office);
  -- A part that holds money alone there, never work: any line that adds money under it takes the rebate back (500 - 200).
  assert pg_temp.rebate_lines(679352, office) = '0:reversal:-200.00' and pg_temp.money('RV32', office) = '2700.00 | 300.00 | 0.00 | 3000.00',
    'P: an incentive the program pays, part of it taken back by the change order: ' || pg_temp.rebate_lines(679352, office) || ' / ' || pg_temp.money('RV32', office);
  -- The same when the incentive itself was given on a change order: 1,100 + 500 - 200 from the program.
  assert pg_temp.rebate_lines(679362, office) = '0:program:500.00' and pg_temp.rebate_lines(679363, office) = '0:reversal:-200.00' and pg_temp.money('RV35', office) = '1600.00 | 1400.00 | 0.00 | 3000.00',
    'P: an incentive given on a change order is the program''s, and a later change order takes part of it back: ' || pg_temp.rebate_lines(679362, office) || ' / ' || pg_temp.rebate_lines(679363, office)
    || ' / ' || pg_temp.money('RV35', office);
  assert pg_temp.rebate_lines(679372, office) = '(none)' and pg_temp.rebate_lines(679373, office) = '(none)' and pg_temp.money('RV36', office) = '1900.00 | 1100.00 | 0.00 | 3000.00',
    'P: the fee added and taken off is still a fee both times: ' || pg_temp.rebate_lines(679372, office) || ' / ' || pg_temp.rebate_lines(679373, office) || ' / ' || pg_temp.money('RV36', office);
  -- Q. Work a change order takes off is never a rebate, wherever the work was priced on the job.
  assert pg_temp.rebate_lines(679403, office) = '(none)' and pg_temp.money('RV33', office) = '1900.00 | 1100.00 | 0.00 | 3000.00',
    'Q: work priced on the job''s other proposal, taken off by a change order, is never a rebate, whatever the owner marked: ' || pg_temp.rebate_lines(679403, office) || ' / ' || pg_temp.money('RV33', office);
  assert pg_temp.rebate_lines(679412, office) = '(none)' and pg_temp.rebate_lines(679413, office) = '(none)' and pg_temp.money('RV34', office) = '3000.00 | 0.00 | 0.00 | 3000.00',
    'Q: work one change order adds and a later one takes off is neither a rebate taken back nor a rebate: ' || pg_temp.rebate_lines(679412, office) || ' / ' || pg_temp.rebate_lines(679413, office) || ' / ' || pg_temp.money('RV34', office);
  -- R. The owner's choice decides a part a change order adds money under. "Rebate Reversal" said to be
  -- a fee the business charges (own): the line takes nothing back, and the sample's rebates stay whole.
  assert pg_temp.choose(owner, '{"rebate reversal": "own"}') = 1, 'the owner says Rebate Reversal is a fee';
  assert pg_temp.money('RV37', office) = '3560.00 | 3500.00 | 0.00 | 7060.00' and pg_temp.rebate_lines(679502, office) = '(none)',
    'R: a part the owner says is a fee takes no rebate back: ' || pg_temp.money('RV37', office) || ' / ' || pg_temp.rebate_lines(679502, office);
  assert pg_temp.part('rebate reversal', owner) = 'Rebate Reversal|1|program|own|own|true', 'R: and the list shows the choice: ' || pg_temp.part('rebate reversal', owner);
  -- "Rebate Paperwork Fee" said to take a rebate back (program): the 50.00 a change order adds comes
  -- off the R-30 rebate (P: 1,100 - 50); added by one change order and taken off by a later one, it is
  -- taken back and given again; on a proposal that is no change order it is still a charge (M).
  assert pg_temp.choose(owner, '{"rebate paperwork fee": "program"}') = 1, 'the owner says the fee''s part takes a rebate back';
  assert pg_temp.money('RV37', office) = '3560.00 | 2600.00 | 0.00 | 6160.00', 'R: and Rebate Reversal follows the rule again: ' || pg_temp.money('RV37', office);
  assert pg_temp.money('RV30', office) = '1950.00 | 1050.00 | 0.00 | 3000.00' and pg_temp.rebate_lines(679332, office) = '0:reversal:-50.00',
    'R: a part named a fee that the owner says takes a rebate back does: ' || pg_temp.money('RV30', office) || ' / ' || pg_temp.rebate_lines(679332, office);
  assert pg_temp.money('RV36', office) = '1900.00 | 1100.00 | 0.00 | 3000.00' and pg_temp.rebate_lines(679372, office) = '0:reversal:-50.00' and pg_temp.rebate_lines(679373, office) = '0:program:50.00',
    'R: taken back by one change order and given again by the next: ' || pg_temp.money('RV36', office) || ' / ' || pg_temp.rebate_lines(679372, office) || ' / ' || pg_temp.rebate_lines(679373, office);
  assert pg_temp.money('RV19', office) = '1050.00 | 0.00 | 0.00 | 1050.00' and pg_temp.rebate_lines(679161, office) = '(none)',
    'R: a charge on a proposal that is no change order is a charge whatever the owner chose: ' || pg_temp.money('RV19', office);
  -- S. The owner says the bonus rebates are the business's own discount: only they change.
  assert pg_temp.choose(owner, '{"sales: rebate": "own"}') = 1, 'the owner says the bonus rebates under Sales are the business''s own';
  assert pg_temp.money('RV01', office) = '4510.00 | 2800.00 | 0.00 | 7310.00', 'S: the sample''s bonus is the business''s own now: ' || pg_temp.money('RV01', office);
  assert pg_temp.money('RV42', office) = '2185.00 | 0.00 | 0.00 | 2185.00' and pg_temp.rebate_lines(679601, office) = '2:own:700.00,3:own:200.00,4:own:50.00',
    'S: and so are all three on one proposal: ' || pg_temp.money('RV42', office) || ' / ' || pg_temp.rebate_lines(679601, office);
  assert pg_temp.money('RV44', office) = '3000.00 | 0.00 | 0.00 | 3000.00' and pg_temp.rebate_lines(679622, office) = '(none)' and pg_temp.money('RV45', office) = '3000.00 | 0.00 | 0.00 | 3000.00',
    'S: and taking it back takes nothing from the program: ' || pg_temp.money('RV44', office) || ' / ' || pg_temp.money('RV45', office);
  assert pg_temp.part('sales: rebate', owner) like 'Sales|%|program|own|own|false' and pg_temp.part('sales', owner) like 'Sales|%|own|-|own|false', 'S: the list shows it on that row alone';
  -- O. The owner says the program pays the other lines under Sales too (a coupon): the bonus rebates stay the program's.
  assert pg_temp.choose(owner, '{"sales": "program"}') = 1, 'the owner says the program pays the other Sales lines';
  assert pg_temp.money('RV42', office) = '2185.00 | 950.00 | 0.00 | 3135.00' and pg_temp.rebate_lines(679601, office) = '2:program:700.00,3:program:200.00,4:program:50.00',
    'S: the coupon and the fee waived count too: ' || pg_temp.money('RV42', office) || ' / ' || pg_temp.rebate_lines(679601, office);
  -- The coupon taken back at its amount comes off (700 + 200 - 300 - 200); the Sales work beside it does not.
  assert pg_temp.rebate_lines(679623, office) = '0:reversal:-200.00' and pg_temp.money('RV44', office) = '3000.00 | 400.00 | 0.00 | 3400.00',
    'O: a Sales coupon the program pays, taken back by a change order, comes off: ' || pg_temp.rebate_lines(679623, office) || ' / ' || pg_temp.money('RV44', office);
  assert pg_temp.money('RV01', office) = '4510.00 | 3500.00 | 0.00 | 8010.00', 'O: the sample is as the rule has it: ' || pg_temp.money('RV01', office);
  -- Sales work a change order takes off is never a rebate: 2,800 + 700 from the program, not 60 more.
  assert pg_temp.rebate_lines(679232, office) = '(none)' and pg_temp.money('RV24', office) = '4450.00 | 3500.00 | 0.00 | 7950.00',
    'O: Sales work taken off by a change order is never a rebate, whatever the owner chose: ' || pg_temp.rebate_lines(679232, office) || ' / ' || pg_temp.money('RV24', office);
  -- The bonus taken back comes off what the program pays (2,800 + 700 - 700); the Sales work added is nothing.
  assert pg_temp.rebate_lines(679242, office) = '0:reversal:-700.00' and pg_temp.money('RV25', office) = '5250.00 | 2800.00 | 0.00 | 8050.00',
    'O: a Sales bonus the change order takes back comes off, Sales work added does not: ' || pg_temp.rebate_lines(679242, office) || ' / ' || pg_temp.money('RV25', office);
  -- No Sales work to take off: the change order's coupon is the program's, as the owner chose (200 + 100).
  assert pg_temp.rebate_lines(679252, office) = '0:program:100.00' and pg_temp.money('RV26', office) = '1700.00 | 300.00 | 0.00 | 2000.00',
    'O: with no Sales work to take off, a change order''s Sales line follows the owner''s choice: ' || pg_temp.rebate_lines(679252, office) || ' / ' || pg_temp.money('RV26', office);
  -- Back to the rule.
  assert pg_temp.choose(owner, '{}') = 1, 'the owner clears the choices';
  assert pg_temp.money('RV01', office) = '4510.00 | 3500.00 | 0.00 | 8010.00', 'and the rule decides again';

  -- J. Who reads what.
  assert pg_temp.money('RV01', crew) = '(no row)', 'a crew reads no revenue: ' || pg_temp.money('RV01', crew);
  assert pg_temp.rebate_lines(679001, crew) = '(none)', 'nor which lines the program pays';
  assert pg_temp.parts(crew) = '(none)', 'nor the owner''s list';
  assert pg_temp.money('RV01', estim) = '(no row)' and pg_temp.rebate_lines(679001, estim) = '(none)' and pg_temp.parts(estim) = '(none)', 'an estimator reads none of them either';
  perform pg_temp.as_user(crew);
  set local role authenticated;
  select count(*) into n from app_settings where key = 'rebate_revenue';
  reset role;
  assert n = 0, 'a crew does not read the owner''s choices';
  perform pg_temp.as_user(office);
  set local role authenticated;
  select count(*) into n from app_settings where key = 'rebate_revenue';
  reset role;
  assert n = 1, 'the office reads them';
  -- An estimator reads every other setting as before, and not this one.
  perform pg_temp.as_user(estim);
  set local role authenticated;
  select count(*) into n from app_settings where key = 'rebate_revenue';
  select count(*) into x from app_settings where key = 'schedule.source';
  update app_settings set value = '{"payer": "Somebody Else", "parts": {}}'::jsonb where key = 'rebate_revenue';
  reset role;
  assert n = 0, 'an estimator does not read the owner''s choices or the payer''s name';
  assert x = '1', 'an estimator reads the other settings as before';
  assert (select value ->> 'payer' from app_settings where key = 'rebate_revenue') = 'Energize Delaware', 'and writes nothing';
  perform pg_temp.as_user(owner);
  set local role authenticated;
  select count(*) into n from app_settings where key = 'rebate_revenue';
  reset role;
  assert n = 1, 'the owner reads them';
  assert pg_temp.choose(crew, '{"sales": "program"}') = 0, 'a crew changes no choice';
  -- The public has nothing; signed-in users only call the three functions they are given (which give
  -- a row to the owner and the office alone), and never the server's own.
  assert not has_function_privilege('anon', 'serviceminder_rebate_lines(bigint[])', 'execute') and not has_function_privilege('anon', 'serviceminder_rebate_parts()', 'execute')
     and not has_function_privilege('anon', 'serviceminder_job_revenue(uuid[])', 'execute') and not has_function_privilege('anon', 'serviceminder_rebate_line_reads(bigint[])', 'execute'),
    'the public reads none of it';
  assert not has_function_privilege('authenticated', 'serviceminder_rebate_line_reads(bigint[])', 'execute'), 'signed-in users never call the server''s own function';
  assert has_function_privilege('authenticated', 'serviceminder_rebate_lines(bigint[])', 'execute') and has_function_privilege('authenticated', 'serviceminder_rebate_parts()', 'execute')
     and has_function_privilege('authenticated', 'serviceminder_job_revenue(uuid[])', 'execute'), 'signed-in users call the three they are given';
  -- They only read (a function marked stable can write nothing), and each carries jit off: Postgres
  -- never spends seconds compiling the plan of a read this size (9l_rebate_revenue_speed.test.sql).
  assert (select count(*) from pg_proc f
           where f.pronamespace = 'public'::regnamespace
             and f.proname in ('serviceminder_rebate_line_reads', 'serviceminder_rebate_lines', 'serviceminder_rebate_parts', 'serviceminder_job_revenue')
             and f.provolatile = 's' and 'jit=off' = any(f.proconfig)) = 4, 'the four functions only read, with jit off';
  -- Nothing asked for, nothing read; a job or a proposal that is not there gives no row.
  perform pg_temp.as_user(office);
  set local role authenticated;
  select (select count(*) from serviceminder_job_revenue(null)) + (select count(*) from serviceminder_job_revenue('{}'))
       + (select count(*) from serviceminder_job_revenue(array['00000000-0000-4000-8000-00000000dead'::uuid]))
       + (select count(*) from serviceminder_rebate_lines(null)) + (select count(*) from serviceminder_rebate_lines('{}')) + (select count(*) from serviceminder_rebate_lines(array[1::bigint]))
    into n;
  reset role;
  assert n = 0, 'no job or proposal asked for, or one that is not there, gives no row: ' || n;
  -- The server's own role (the export, a script) reads through the same functions.
  set local role service_role;
  select (select count(*) from serviceminder_job_revenue(array[pg_temp.job_of('RV01')])) + (select count(*) from serviceminder_rebate_lines(array[679001::bigint]))
       + (select count(*) from serviceminder_rebate_parts() p where p.part_key = 'air seal rebate') into n;
  reset role;
  assert n = 1 + 5 + 1, 'the server''s own role reads the job''s row, the proposal''s five lines and the list: ' || n;
  -- The crew's card is as it was: the customer's prices, the rebates as lines that take money off, no new column.
  assert pg_temp.scope('RV01') = current_setting('px.crew_scope'), 'the crew''s scope is as it was';
  assert not exists (select 1 from information_schema.columns where table_name in ('crew_serviceminder_scope_view', 'crew_job_view', 'crew_signed_quote_view')
                       and column_name ~ '(revenue|program|payer)'), 'no crew view carries revenue or the program''s amounts';
  assert pg_temp.rows_md5() = current_setting('px.rows'), 'no quote, appointment, job or booking changed';
  assert pg_temp.counted_once(), 'no proposal counted on two jobs';
end $$;

-- K. Running the migration again changes nothing: the owner's saved choices and name stay as they are
--    (the setting is only added when there is none), and so does every number.
select pg_temp.choose(:'owner', '{"r-30 rebate": "own"}') as chosen \gset
update app_settings set value = jsonb_set(value, '{payer}', '"The Utility Program"') where key = 'rebate_revenue';
select value::text as settings_chosen from app_settings where key = 'rebate_revenue' \gset
select set_config('px.settings_chosen', :'settings_chosen', false) \gset
select pg_temp.money('RV01', :'office') as money_chosen \gset
select set_config('px.money_chosen', :'money_chosen', false) \gset
select count(*) as audit_before from audit_log \gset
select set_config('px.audit_before', :'audit_before', false) \gset
\ir ../../supabase/migrations/20261223000001_rebate_revenue.sql
do $$
begin
  assert (select value::text from app_settings where key = 'rebate_revenue') = current_setting('px.settings_chosen'),
    'the migration run again keeps the owner''s choices and the name they typed';
  assert pg_temp.money('RV01', current_setting('px.office')) = current_setting('px.money_chosen') and current_setting('px.money_chosen') = '4510.00 | 2400.00 | 0.00 | 6910.00',
    'and every number: ' || pg_temp.money('RV01', current_setting('px.office'));
  assert (select count(*) from audit_log)::text = current_setting('px.audit_before'), 'and writes nothing to the audit log';
  assert not has_function_privilege('authenticated', 'serviceminder_rebate_line_reads(bigint[])', 'execute') and not has_function_privilege('anon', 'serviceminder_rebate_lines(bigint[])', 'execute')
     and has_function_privilege('authenticated', 'serviceminder_rebate_lines(bigint[])', 'execute') and has_function_privilege('authenticated', 'serviceminder_rebate_parts()', 'execute')
     and not has_function_privilege('anon', 'serviceminder_rebate_parts()', 'execute')
     and has_function_privilege('authenticated', 'serviceminder_job_revenue(uuid[])', 'execute') and not has_function_privilege('anon', 'serviceminder_job_revenue(uuid[])', 'execute'),
    'and the grants are as they were';
end $$;
-- As the migration leaves it, for whatever runs after this file.
update app_settings set value = current_setting('px.settings')::jsonb where key = 'rebate_revenue';
delete from app_settings where key = 'schedule.source';
\echo '  ok'

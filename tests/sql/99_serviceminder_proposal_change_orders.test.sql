-- A change order that takes work off, or swaps one item for another (20261207000001_serviceminder_proposals.sql,
-- crew_serviceminder_scope_view): the work on the crew's Scope follows the change; its words never carry a
-- price (the customer's prices come in their own columns, 9i_serviceminder_proposal_crew_prices.test.sql). Driven through the
-- real paths: the automatic update's appointments (appointments_apply_sync), ServiceMinder's record of
-- where each booking came from (serviceminder_roots_apply) and the proposals (serviceminder_proposals_apply).
-- Per job: what is listed, the Jobs list's price, the crew's scope; no appointment, quote, job or booking
-- row changes from the proposals (md5).
--   A. the owner's sample (4,510.00), booked from it; the customer drops the crawl space walls: a change
--      order with one line that takes them off (-1,200.00). Not accepted yet: nothing changes. Accepted:
--      3,310.00, and the crew no longer reads the crawl space walls as work: it reads "Taken off: ...",
--      with no amount; the rim joists (the same part) stay;
--   B. a swap: the attic to R-38 (2,700.00), then a change order taking R-38 off and putting R-49 on
--      (3,100.00): the crew reads R-49 and "Taken off: ... R-38", never both depths as work;
--   C. a part taken off (half the crawl space walls, -600.00, the rim joists' amount): both lines of work
--      stay (no line is taken off whole) and the crew reads what was taken off;
--   D. money in a change order (a Bonus Rebate under Sales, shown to crews by the office; a rebate; a
--      discount on a line of work; the sample's "20% Reduction" written under the work's own part; a
--      goodwill amount in words of its own): never on the crew's scope, never "Taken off", nothing left
--      out. A change order's negative line is scope only when it reads as scope: it fits a line of work
--      whole, or its words say how much (1050SQFT); else it is money;
--   E. a second change order taking off what the first one added: the added line goes;
--   F. two lines a take-off fits alike: neither is left out (Koala never guesses), the take-off is shown;
--   G. a swap at no charge (R-38 off, R-49 on, both 2,700.00): only the line the change order changes
--      goes, never the one it puts on;
--   H. the crawl space walls taken off, then put back by a later change order: the later one is work;
--   I. a swap whose extra day ServiceMinder books from the change order itself (the next day: one job):
--      the change order is still the change order of the proposal it changes (what it is, not how it
--      reached the job), so the crew reads R-49 and "Taken off: ... R-38", never both depths as work.
--   J. the crawl space walls taken off by a line with the part and the exact amount but no words: it
--      fits the one line of work of that part and amount whole (3,310.00; the crew reads "Taken off:
--      Closed Cell 2\" LP" and no longer the crawl space walls; the rim joists stay);
--   K. the same, with words that do not repeat the size ("Customer removed crawl space walls");
--   L. a swap whose take-off line has no words (R-38 off, R-49 on at 3,400.00): the crew reads R-49 only.
-- Made-up customers, streets and 555 numbers. Every id here is new: bookings 99xx on a source of their
-- own (serviceminder.px99), customers PX-9xx, proposals 990xx.

\set office '00000000-0000-0000-0000-00000000e991'
\set crewa  '00000000-0000-0000-0000-00000000e992'
\set crewb  '00000000-0000-0000-0000-00000000e993'
insert into auth.users (id) values (:'office'), (:'crewa'), (:'crewb');
insert into profiles (id, role, full_name) values
  (:'office', 'office', 'Office PX99'), (:'crewa', 'crew', 'Crew Lead PX99-A'), (:'crewb', 'crew', 'Crew Lead PX99-B');
insert into crews (id, name, size, blended_hourly_cost) values
  ('e9900000-0000-0000-0000-00000000000a', 'Crew PX99-A', 2, 35), ('e9900000-0000-0000-0000-00000000000b', 'Crew PX99-B', 2, 35);
insert into crew_members (crew_id, profile_id, is_lead) values
  ('e9900000-0000-0000-0000-00000000000a', :'crewa', true), ('e9900000-0000-0000-0000-00000000000b', :'crewb', true);
insert into app_settings (key, value) values ('schedule.source', '"serviceminder"') on conflict (key) do update set value = excluded.value;
select set_config('px.source', 'serviceminder.px99', false), set_config('px.office', :'office', false),
       set_config('px.crewa', :'crewa', false), set_config('px.crewb', :'crewb', false),
       set_config('px.crew_a_id', 'e9900000-0000-0000-0000-00000000000a', false),
       set_config('px.crew_b_id', 'e9900000-0000-0000-0000-00000000000b', false) \gset
\ir proposal_links_helpers.psql

-- What crew A's lead reads of the job of p_ext, signed in: each row's part, quantity, description and
-- whether it was taken off, one per line.
create function pg_temp.crew_rows(p_ext text) returns text language plpgsql as $$
declare v text;
begin
  perform pg_temp.as_user(current_setting('px.crewa'));
  set local role authenticated;
  select coalesce(string_agg(concat_ws(' / ', part, trim_scale(quantity)::text, description, case when taken_off then 'taken off' end), E'\n'
                             order by sort, proposal_id, line_no), '(none)') into v
    from crew_serviceminder_scope_view where job_id = pg_temp.job_of(p_ext);
  reset role;
  return v;
end $$;
-- Everything a crew reads, in one text: never a price.
-- Every proposal on Crew A's cards whose priced lines (the service line, every line, the tax) do not add up
-- to its total ("ok": none).
create function pg_temp.crew_adds_up() returns text language plpgsql as $$
declare v text;
begin
  perform pg_temp.as_user(current_setting('px.crewa'));
  set local role authenticated;
  select coalesce(string_agg(job_id || ':' || proposal_id, ',') filter (where not ok), 'ok') into v
    from (select s.job_id, s.proposal_id, max(s.total) = max(coalesce(s.service_price, 0)) + sum(s.line_total) + max(coalesce(s.tax, 0)) as ok
            from crew_serviceminder_scope_view s group by s.job_id, s.proposal_id) x;
  reset role;
  return v;
end $$;
create function pg_temp.crew_text() returns text language plpgsql as $$
declare v text;
begin
  perform pg_temp.as_user(current_setting('px.crewa'));
  set local role authenticated;
  select coalesce(string_agg(concat_ws(' ', part, description), ' '), '') into v from crew_serviceminder_scope_view;
  reset role;
  return v;
end $$;

select pg_temp.book('9901', 'PX-901', 5, '10 Sample Court');                          -- A
select pg_temp.book('9911', 'PX-911', 6, '12 Sample Court');                          -- B
select pg_temp.book('9921', 'PX-921', 7, '14 Sample Court');                          -- C
select pg_temp.book('9931', 'PX-931', 8, '16 Sample Court');                          -- D
select pg_temp.book('9941', 'PX-941', 9, '18 Sample Court');                          -- E
select pg_temp.book('9951', 'PX-951', 10, '20 Sample Court');                         -- F
select pg_temp.book('9961', 'PX-961', 11, '22 Sample Court');                         -- G
select pg_temp.book('9971', 'PX-971', 12, '24 Sample Court');                         -- H
select pg_temp.book('9981', 'PX-981', 13, '26 Sample Court');                         -- I: the install ...
select pg_temp.book('9982', 'PX-981', 14, '26 Sample Court');                         -- I: ... and the R-49 day
select pg_temp.book('9991', 'PX-991', 15, '28 Sample Court');                         -- J
select pg_temp.book('9992', 'PX-992', 16, '30 Sample Court');                         -- K
select pg_temp.book('9993', 'PX-993', 17, '32 Sample Court');                         -- L
select pg_temp.sync() is not null as booked \gset
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(99001, 'PX-901', current_date - 10, pg_temp.sample()),
  -- A's change order, not accepted yet.
  pg_temp.pr(99002, 'PX-901', null, pg_temp.one('Closed Cell 2" LP', -1200.00, 'Take off: closed cell foam on the crawl space walls 210SQFT'),
             '{"change_order_for": 99001, "title": "Change order: no crawl space"}'),
  pg_temp.pr(99011, 'PX-911', current_date - 10, pg_temp.one('Fiberglass', 2700.00, 'Install fiberglass blown-in to R-38 1050SQFT')),
  pg_temp.pr(99012, 'PX-911', current_date - 1,
             jsonb_build_array(pg_temp.ln(0, 'Fiberglass', -2700.00, 'Take off: fiberglass blown-in to R-38 1050SQFT'),
                               pg_temp.ln(1, 'Fiberglass', 3100.00, 'Install fiberglass blown-in to R-49 1050SQFT')),
             '{"change_order_for": 99011, "title": "Change order: R-49 instead of R-38"}'),
  pg_temp.pr(99021, 'PX-921', current_date - 10, pg_temp.sample()),
  pg_temp.pr(99022, 'PX-921', current_date - 1, pg_temp.one('Closed Cell 2" LP', -600.00, 'Take off: half of the crawl space walls 105SQFT'),
             '{"change_order_for": 99021}'),
  pg_temp.pr(99031, 'PX-931', current_date - 10, pg_temp.sample()),
  pg_temp.pr(99032, 'PX-931', current_date - 1,
             jsonb_build_array(pg_temp.ln(0, 'Sales', -300.00, 'Bonus Rebate (Valid Until 1/31)'),
                               pg_temp.ln(1, 'Air Seal Rebate', -200.00, '20% Reduction'),
                               pg_temp.ln(2, 'Fiberglass', -150.00, 'Repeat customer discount'),
                               pg_temp.ln(3, 'Home Air Sealing', -370.00, '20% Reduction'),
                               pg_temp.ln(4, 'Fiberglass', -270.00, 'Goodwill for the late start')),
             '{"change_order_for": 99031}'),
  pg_temp.pr(99041, 'PX-941', current_date - 10, pg_temp.one('Fiberglass', 2700.00, 'Attic 1050SQFT')),
  pg_temp.pr(99042, 'PX-941', current_date - 3, pg_temp.one('Garage Ceiling Batts', 500.00, 'Garage ceiling 300SQFT'), '{"change_order_for": 99041}'),
  pg_temp.pr(99043, 'PX-941', current_date - 1, pg_temp.one('Garage Ceiling Batts', -500.00, 'Take off: garage ceiling 300SQFT'), '{"change_order_for": 99041}'),
  pg_temp.pr(99051, 'PX-951', current_date - 10,
             jsonb_build_array(pg_temp.ln(0, 'Closed Cell 2" LP', 600.00, 'North wall 100SQFT'),
                               pg_temp.ln(1, 'Closed Cell 2" LP', 600.00, 'South wall 100SQFT'))),
  pg_temp.pr(99052, 'PX-951', current_date - 1, pg_temp.one('Closed Cell 2" LP', -600.00, 'Take off: north wall 100SQFT'), '{"change_order_for": 99051}'),
  pg_temp.pr(99061, 'PX-961', current_date - 10, pg_temp.one('Fiberglass', 2700.00, 'Install fiberglass blown-in to R-38 1050SQFT')),
  pg_temp.pr(99062, 'PX-961', current_date - 1,
             jsonb_build_array(pg_temp.ln(0, 'Fiberglass', -2700.00, 'Take off: fiberglass blown-in to R-38 1050SQFT'),
                               pg_temp.ln(1, 'Fiberglass', 2700.00, 'Install fiberglass blown-in to R-49 1050SQFT')),
             '{"change_order_for": 99061}'),
  pg_temp.pr(99071, 'PX-971', current_date - 10, pg_temp.one('Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT')),
  pg_temp.pr(99072, 'PX-971', current_date - 3, pg_temp.one('Closed Cell 2" LP', -1200.00, 'Take off: crawl space walls 210SQFT'), '{"change_order_for": 99071}'),
  pg_temp.pr(99073, 'PX-971', current_date - 1, pg_temp.one('Closed Cell 2" LP', 1200.00, 'Put back: crawl space walls 210SQFT'), '{"change_order_for": 99071}'),
  pg_temp.pr(99081, 'PX-981', current_date - 10,
             jsonb_build_array(pg_temp.ln(0, 'Fiberglass', 2700.00, 'Attic to R-38 1050SQFT'),
                               pg_temp.ln(1, 'Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT'))),
  pg_temp.pr(99082, 'PX-981', current_date - 2,
             jsonb_build_array(pg_temp.ln(0, 'Fiberglass', -2700.00, 'Attic to R-38 1050SQFT'),
                               pg_temp.ln(1, 'Fiberglass', 3100.00, 'Attic to R-49 1050SQFT')),
             '{"change_order_for": 99081}'),
  pg_temp.pr(99091, 'PX-991', current_date - 10, pg_temp.sample()),
  pg_temp.pr(99092, 'PX-991', current_date - 2, jsonb_build_array(pg_temp.ln(0, 'Closed Cell 2" LP', -1200.00)), '{"change_order_for": 99091}'),
  pg_temp.pr(99093, 'PX-992', current_date - 10, pg_temp.sample()),
  pg_temp.pr(99094, 'PX-992', current_date - 2, pg_temp.one('Closed Cell 2" LP', -1200.00, 'Customer removed crawl space walls'),
             '{"change_order_for": 99093}'),
  pg_temp.pr(99095, 'PX-993', current_date - 10, pg_temp.one('Fiberglass', 2700.00, 'Install fiberglass blown-in to R-38 1050SQFT')),
  pg_temp.pr(99096, 'PX-993', current_date - 2,
             jsonb_build_array(pg_temp.ln(0, 'Fiberglass', -2700.00),
                               pg_temp.ln(1, 'Fiberglass', 3400.00, 'Install fiberglass blown-in to R-49 1050SQFT')),
             '{"change_order_for": 99095}')))
  is not null as saved \gset
select pg_temp.roots('{"9901": 99001, "9911": 99011, "9921": 99021, "9931": 99031, "9941": 99041, "9951": 99051, "9961": 99061, "9971": 99071,
                       "9981": 99081, "9982": 99082, "9991": 99091, "9992": 99093, "9993": 99095}')
  is not null as r1 \gset
-- The office shows the "Sales" part on booking cards: its lines of work (the 60.00 baffles) reach the
-- crew; never a line that takes money off.
insert into appointment_hidden_parts (name, hidden) values ('Sales', false) on conflict (name) do update set hidden = excluded.hidden;
select set_config('px.rows', pg_temp.rows_md5(), false) \gset

-- ---------------------------------------------------------------------------
-- A. The crawl space walls taken off
-- ---------------------------------------------------------------------------
do $$ begin
  assert pg_temp.state('9901') = '99001:root:counted,99002:change_order:listed | 4510.00 | Residential Retrofit | '
       || 'Fiberglass Install fiberglass blown-in to R-49 1050SQFT | Insulation Removal and Disposal Remove and dispose of the old attic insulation 1050SQFT | '
       || 'Home Air Sealing | Sales Baffle attic space at the eaves | Closed Cell 2" LP Closed cell foam on the basement rim joists 130LNFT | '
       || 'Closed Cell 2" LP Closed cell foam on the crawl space walls 210SQFT',
    'not accepted yet: the sample, whole: ' || pg_temp.state('9901');
end $$;
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(99002, 'PX-901', current_date - 1, pg_temp.one('Closed Cell 2" LP', -1200.00, 'Take off: closed cell foam on the crawl space walls 210SQFT'),
             '{"change_order_for": 99001, "title": "Change order: no crawl space"}'))) is not null as accepted_a \gset
do $$ begin
  assert pg_temp.state('9901') = '99001:root:counted,99002:change_order:counted | 3310.00 | Residential Retrofit | '
       || 'Fiberglass Install fiberglass blown-in to R-49 1050SQFT | Insulation Removal and Disposal Remove and dispose of the old attic insulation 1050SQFT | '
       || 'Home Air Sealing | Sales Baffle attic space at the eaves | Closed Cell 2" LP Closed cell foam on the basement rim joists 130LNFT | '
       || 'Taken off: Closed Cell 2" LP Take off: closed cell foam on the crawl space walls 210SQFT',
    'accepted: 3,310.00, the crawl space walls are no work of the crew''s, and it reads that they were taken off: ' || pg_temp.state('9901');
  assert pg_temp.crew_rows('9901') like '%' || E'\nTaken off: Closed Cell 2" LP / 1 / Take off: closed cell foam on the crawl space walls 210SQFT / taken off',
    'the crew''s row says taken off, with no amount: ' || pg_temp.crew_rows('9901');
end $$;

-- ---------------------------------------------------------------------------
-- B. R-49 instead of R-38
-- ---------------------------------------------------------------------------
do $$ begin
  assert pg_temp.state('9911') = '99011:root:counted,99012:change_order:counted | 3100.00 | '
       || 'Taken off: Fiberglass Take off: fiberglass blown-in to R-38 1050SQFT | Fiberglass Install fiberglass blown-in to R-49 1050SQFT',
    'the crew blows R-49 only, and reads that R-38 was taken off: ' || pg_temp.state('9911');
end $$;

-- ---------------------------------------------------------------------------
-- C. Half the crawl space walls taken off: no line of work is taken off whole
-- ---------------------------------------------------------------------------
do $$ begin
  assert pg_temp.state('9921') = '99021:root:counted,99022:change_order:counted | 3910.00 | Residential Retrofit | '
       || 'Fiberglass Install fiberglass blown-in to R-49 1050SQFT | Insulation Removal and Disposal Remove and dispose of the old attic insulation 1050SQFT | '
       || 'Home Air Sealing | Sales Baffle attic space at the eaves | Closed Cell 2" LP Closed cell foam on the basement rim joists 130LNFT | '
       || 'Closed Cell 2" LP Closed cell foam on the crawl space walls 210SQFT | Taken off: Closed Cell 2" LP Take off: half of the crawl space walls 105SQFT',
    'the rim joists (the same amount) and the crawl space walls stay; what was taken off is said: ' || pg_temp.state('9921');
end $$;

-- ---------------------------------------------------------------------------
-- D. Money in a change order: never on the crew's scope
-- ---------------------------------------------------------------------------
do $$ begin
  assert pg_temp.state('9931') = '99031:root:counted,99032:change_order:counted | 3220.00 | Residential Retrofit | '
       || 'Fiberglass Install fiberglass blown-in to R-49 1050SQFT | Insulation Removal and Disposal Remove and dispose of the old attic insulation 1050SQFT | '
       || 'Home Air Sealing | Sales Baffle attic space at the eaves | Closed Cell 2" LP Closed cell foam on the basement rim joists 130LNFT | '
       || 'Closed Cell 2" LP Closed cell foam on the crawl space walls 210SQFT',
    'a rebate, a Bonus Rebate under Sales (shown), a discount, 20% off the air sealing under its own part and a goodwill amount: '
    || 'in the total, never on the crew''s scope; the air sealing is still work: ' || pg_temp.state('9931');
  assert pg_temp.crew_rows('9931') !~* '(taken off|reduction|goodwill|%)', 'D: nothing of the money reads as taken off: ' || pg_temp.crew_rows('9931');
end $$;

-- ---------------------------------------------------------------------------
-- E. A second change order takes off what the first one added
-- ---------------------------------------------------------------------------
do $$ begin
  assert pg_temp.state('9941') = '99041:root:counted,99042:change_order:counted,99043:change_order:counted | 2700.00 | '
       || 'Fiberglass Attic 1050SQFT | Taken off: Garage Ceiling Batts Take off: garage ceiling 300SQFT',
    'the garage ceiling is no work of the crew''s: ' || pg_temp.state('9941');
end $$;

-- ---------------------------------------------------------------------------
-- F. Two lines the take-off fits alike: Koala never guesses which
-- ---------------------------------------------------------------------------
do $$ begin
  assert pg_temp.state('9951') = '99051:root:counted,99052:change_order:counted | 600.00 | '
       || 'Closed Cell 2" LP North wall 100SQFT | Closed Cell 2" LP South wall 100SQFT | Taken off: Closed Cell 2" LP Take off: north wall 100SQFT',
    'both walls stay, with what was taken off: ' || pg_temp.state('9951');
end $$;

-- ---------------------------------------------------------------------------
-- G. A swap at no charge
-- ---------------------------------------------------------------------------
do $$ begin
  assert pg_temp.state('9961') = '99061:root:counted,99062:change_order:counted | 2700.00 | '
       || 'Taken off: Fiberglass Take off: fiberglass blown-in to R-38 1050SQFT | Fiberglass Install fiberglass blown-in to R-49 1050SQFT',
    'R-49 stays, R-38 goes: ' || pg_temp.state('9961');
end $$;

-- ---------------------------------------------------------------------------
-- H. Taken off, then put back by a later change order
-- ---------------------------------------------------------------------------
do $$ begin
  assert pg_temp.state('9971') = '99071:root:counted,99072:change_order:counted,99073:change_order:counted | 1200.00 | '
       || 'Taken off: Closed Cell 2" LP Take off: crawl space walls 210SQFT | Closed Cell 2" LP Put back: crawl space walls 210SQFT',
    'the crawl space walls are work again, once: ' || pg_temp.state('9971');
end $$;

-- ---------------------------------------------------------------------------
-- I. The R-49 day booked from the change order itself (one job): still the change order of the attic
-- ---------------------------------------------------------------------------
do $$ begin
  assert pg_temp.job_of('9981') = pg_temp.job_of('9982'), 'I: one job';
  assert pg_temp.state('9981') = '99081:root:counted,99082:change_order:counted | 4300.00 | '
       || 'Closed Cell 2" LP Crawl space walls 210SQFT | Taken off: Fiberglass Attic to R-38 1050SQFT | Fiberglass Attic to R-49 1050SQFT',
    'I: the crew blows R-49 only and reads that R-38 was taken off, as when both days came from the attic: ' || pg_temp.state('9981');
  assert (select parent_id from serviceminder_job_listed where job_id = pg_temp.job_of('9981') and proposal_id = 99082) = 99081,
    'I: the owner''s card shows it as the attic''s change order';
end $$;

-- ---------------------------------------------------------------------------
-- J, K, L. A take-off line whose words do not say the size: the part and the exact amount
-- ---------------------------------------------------------------------------
do $$ begin
  assert pg_temp.state('9991') = '99091:root:counted,99092:change_order:counted | 3310.00 | Residential Retrofit | '
       || 'Fiberglass Install fiberglass blown-in to R-49 1050SQFT | Insulation Removal and Disposal Remove and dispose of the old attic insulation 1050SQFT | '
       || 'Home Air Sealing | Sales Baffle attic space at the eaves | Closed Cell 2" LP Closed cell foam on the basement rim joists 130LNFT | '
       || 'Taken off: Closed Cell 2" LP',
    'J: a take-off line with no words: the crawl space walls are no work of the crew''s, the rim joists stay: ' || pg_temp.state('9991');
  assert pg_temp.crew_rows('9991') like '%' || E'\nTaken off: Closed Cell 2" LP / 1 / taken off',
    'J: the crew''s row says taken off, with no amount: ' || pg_temp.crew_rows('9991');
  assert pg_temp.state('9992') = '99093:root:counted,99094:change_order:counted | 3310.00 | Residential Retrofit | '
       || 'Fiberglass Install fiberglass blown-in to R-49 1050SQFT | Insulation Removal and Disposal Remove and dispose of the old attic insulation 1050SQFT | '
       || 'Home Air Sealing | Sales Baffle attic space at the eaves | Closed Cell 2" LP Closed cell foam on the basement rim joists 130LNFT | '
       || 'Taken off: Closed Cell 2" LP Customer removed crawl space walls',
    'K: words that do not repeat the size: the same: ' || pg_temp.state('9992');
  assert pg_temp.state('9993') = '99095:root:counted,99096:change_order:counted | 3400.00 | '
       || 'Taken off: Fiberglass | Fiberglass Install fiberglass blown-in to R-49 1050SQFT',
    'L: a swap whose take-off line has no words: the crew blows R-49 only: ' || pg_temp.state('9993');
end $$;

-- ---------------------------------------------------------------------------
-- The work on the card never says a price; the customer's prices in their own columns add up; the crew
-- view's columns; nothing else changed
-- ---------------------------------------------------------------------------
do $$
declare t text := pg_temp.crew_text();
begin
  assert t !~ '\$' and t !~ '(2700|1600|1850|4510|3310|3100|3910|3860|3220|1200|\.00|(^|\s)-[0-9]|%)'
     and t !~* '(rebate|discount|reduction|goodwill|price|total|cost|https|link customer|px-9)',
    'the work on the crew''s card (the first columns): no price, rebate, discount, rate, total, cost, link or customer: ' || t;
  assert pg_temp.crew_adds_up() = 'ok', 'every proposal on the crew''s cards: its priced lines add up to its total, a change order''s too: ' || pg_temp.crew_adds_up();
  assert (select string_agg(column_name, ',' order by ordinal_position) from information_schema.columns
           where table_schema = 'public' and table_name = 'crew_serviceminder_scope_view')
       = 'job_id,proposal_id,sort,line_no,part,quantity,description,taken_off,changed,kind,item,words,unit_price,line_total,title,service_name,service_price,tax,total,counted_here,counted_on_day,job_counted,'
         || 'total_office_only,discount',
    'the crew view''s columns: the work first, as before; the customer''s prices appended';
  assert pg_temp.counted_once(), 'no proposal counted twice';
  assert pg_temp.rows_md5() = current_setting('px.rows'), 'no quote, appointment, job or booking changed by the proposals';
end $$;
delete from appointment_hidden_parts where name = 'Sales';

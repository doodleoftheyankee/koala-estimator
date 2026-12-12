-- Crews see the customer's pricing and rebates on their own jobs (the owner's decision, Dec 2026;
-- 20261210000001_serviceminder_proposals_fixes.sql). crew_serviceminder_scope_view keeps its first
-- columns as they were (the work on the crew's card, as older app code reads it) and appends, for every
-- counted line of the proposals on that crew's card, what it is (kind), its words (item, words), its
-- unit price and line total, and its proposal's service line, tax and total, whether that total counts
-- on this job (counted_here, or the day of the job it counts on: counted_on_day) and how many
-- proposals count on the job (job_counted). crew_signed_quote_view gives Koala's own signed quote on a
-- crew's job: the items the customer signed for, a price adjustment as a negative item, and the price
-- signed. Never Koala's own costs, margins or pay, never the Jobs list's money, never another crew's
-- job, and a crew never writes a price.
--   A. The owner's sample on Crew A's job, with production's saved part choices ("Sales" and the
--      rebates hidden on bookings): every counted line at its price (the work, the Sales line of work at
--      60.00, the four rebates and the "Bonus Rebate" under Sales as negative lines), the 4,510.00 the
--      office reads, and the lines add up to it. The first columns read as before.
--   B. Crew B, not on that job, reads nothing of it.
--   C. A change order takes the crawl space walls off, cuts the air sealing 20% and says the utility
--      covers 100.00 of it: the walls stay listed in the proposal, marked removed, at their price; the
--      change order's lines at their amounts (the take-off, the money line, the note); each proposal's
--      lines add up to its total, and both count on the job (2,840.00 as the office reads it).
--   C2. A change order with two take-offs that both fit the same line of work: that line is listed once,
--      removed, and the proposal's lines still add up to its total (the office's job page lists it once).
--   D. The office's saved part choices never hide a money line here ("Sales", the rebates); a part of
--      work it hides (Dumpster) keeps its words off the card and its amount on it ("other"), with a
--      service line and tax: the lines still add up to the office's total. The choices stay as saved.
--   D2. A rebate under a part the office hides whose name says nothing of money ("Mass Save Incentive",
--      "Instant Savings", "Utility Program"): a line that takes money off, or whose words are about
--      money, is a money line with its item and words; only the hidden part's work is an amount alone.
--   J. A line ServiceMinder marks internal (kept off the customer's proposal, where a franchise may write
--      its crew's labor or pay) never reaches a crew: no row, no words, no hours, rate or amount. Its
--      proposal's total counts it, so on the crew's card that total is the office's only (total null,
--      total_office_only): the labor cannot be worked out by subtraction. A proposal whose internal lines
--      carry no amount keeps its total. The office reads them all, at their prices.
--   E. Two crews on one job: each crew reads the prices of the proposal its own booking brings, never
--      the other's; once Crew A completes a job whose two days were booked from one proposal, Crew B's
--      day is a job of its own: its card says the price counts on the other job (counted_on_day, as the
--      office reads it), and no proposal counts there.
--   H. While the office reads the job's sold price as being read (a proposal on it Koala has not read
--      yet, or a booking whose link is being read), the crew's card has no proposal count (job_counted
--      null), so it never shows a Sold total; once read, the count comes back.
--   I. A proposal priced on its service line alone (no counted line: a bundled Blower Door Test, a sale
--      with no lines) is on the crew's card with its service line and total (kind "proposal": no line),
--      so the card's proposals match what the office counts; on a job of two crews, each crew its own.
--   F. Koala's own signed quote on Crew A's job: the signed option's items at their prices (the price
--      adjustment as a negative item) and the price signed, as the office's job page shows them; the
--      option the customer did not sign never; Crew B none; never the quote's costs or margin.
--   G. Nothing any signed-in crew member can read (every table and view, every column, every json key,
--      the blower door function) carries Koala's own costs, margins, pay, the price approvals or the
--      Jobs list's money; customer prices only through the two crew views; and a crew writes no price
--      (release review C SEC-1 keeps its own test in 50_blower_door.test.sql).
-- Driven through the real paths, as an update and the office do them. Made-up customers, streets and 555
-- numbers. Every id here is new: bookings PJxx on a source of their own (serviceminder.pi9i), customers
-- PJ-6xx, proposals 6760xx.

\set office '00000000-0000-0000-0000-0000000f1201'
\set crewa  '00000000-0000-0000-0000-0000000f1202'
\set crewb  '00000000-0000-0000-0000-0000000f1203'
insert into auth.users (id) values (:'office'), (:'crewa'), (:'crewb');
insert into profiles (id, role, full_name) values
  (:'office', 'office', 'Office PI9I'), (:'crewa', 'crew', 'Crew Lead PI9I-A'), (:'crewb', 'crew', 'Crew Lead PI9I-B');
insert into crews (id, name, size, blended_hourly_cost) values
  ('f1200000-0000-0000-0000-00000000000a', 'Crew PI9I-A', 2, 35), ('f1200000-0000-0000-0000-00000000000b', 'Crew PI9I-B', 2, 35);
insert into crew_members (crew_id, profile_id, is_lead) values
  ('f1200000-0000-0000-0000-00000000000a', :'crewa', true), ('f1200000-0000-0000-0000-00000000000b', :'crewb', true);

-- ---------------------------------------------------------------------------
-- F's job first: Koala's own quote, signed while installs are scheduled in Koala (a signed quote is a
-- job then). Its frozen snapshot holds the customer's document (items, price) beside Koala's own
-- pricing (costs, margin), as every sent quote's does.
-- ---------------------------------------------------------------------------
delete from app_settings where key = 'schedule.source';
insert into customers (id, first_name, last_name) values ('f1210000-0000-0000-0000-000000000001', 'Quinn', 'Madeup');
insert into properties (id, customer_id, street, city, zip) values
  ('f1220000-0000-0000-0000-000000000001', 'f1210000-0000-0000-0000-000000000001', '9 Invented Way', 'Testville', '19001');
insert into estimates (id, customer_id, property_id, estimator_id, status, coefficient_set_id, pricing_snapshot, pricing_snapshot_hash, crew_id, client_doc)
values ('f1230000-0000-0000-0000-000000000001', 'f1210000-0000-0000-0000-000000000001', 'f1220000-0000-0000-0000-000000000001', :'office', 'sent',
        (select id from coefficient_sets where status = 'active'), '{"materials": [{"cost_per_unit": 12.5}]}', 'pi9i-1', 'f1200000-0000-0000-0000-00000000000a',
        '{"notes": ""}');
insert into quotes (id, estimate_id, version, status, pdf_path, pdf_sha256, snapshot, public_token_hash, expires_at, sent_by)
values ('f1240000-0000-0000-0000-000000000001', 'f1230000-0000-0000-0000-000000000001', 1, 'sent', 'x/v1.pdf', 'sha-pi9i', jsonb_build_object(
  'document', jsonb_build_object('format', 2, 'options', jsonb_build_array(
    jsonb_build_object('tier', 'good', 'label', 'Attic to R-38', 'bullets', '[]'::jsonb, 'price', 3900, 'financing', null,
      'items', jsonb_build_array(jsonb_build_object('kind', 'work', 'areaName', 'Attic', 'description', 'Cellulose to R-38 (10 in), 1,000 sq ft', 'price', 3900))),
    jsonb_build_object('tier', 'better', 'label', 'Attic to R-49', 'bullets', '[]'::jsonb, 'price', 4780, 'financing', null,
      'items', jsonb_build_array(
        jsonb_build_object('kind', 'work', 'areaName', 'Attic', 'description', 'Cellulose to R-49 (13 in), 1,000 sq ft', 'price', 3900),
        jsonb_build_object('kind', 'travel', 'areaName', '', 'description', 'Travel and setup', 'price', 1080),
        jsonb_build_object('kind', 'adjustment', 'areaName', '', 'description', 'Price adjustment', 'price', -200))))),
  'options', jsonb_build_array(jsonb_build_object('tier', 'better', 'label', 'Attic to R-49', 'price', 4780, 'materialCost', 875,
    'laborCost', 610, 'loadedCost', 2480, 'directCost', 1700, 'marginPct', 0.48, 'crewDays', 1,
    'lines', jsonb_build_array(jsonb_build_object('areaId', 'f1250000-0000-0000-0000-000000000001', 'kind', 'material', 'product', 'cellulose',
      'description', 'Cellulose bag (25 lb)', 'qty', 70, 'unit', 'bag', 'hours', null, 'unitCost', 12.5, 'cost', 875)))),
  'input', jsonb_build_object('areas', jsonb_build_array(jsonb_build_object(
    'id', 'f1250000-0000-0000-0000-000000000001', 'name', 'Attic', 'jobType', 'attic', 'sqft', 1000, 'accessLevel', 'easy')))),
  'pi9i-token-1', now() + interval '10 days', :'office');
update quotes set status = 'signed', signed_tier = 'better', signed_price = 4780, signed_at = now() where id = 'f1240000-0000-0000-0000-000000000001';
select set_config('pj.quote_job', (select id::text from jobs where quote_id = 'f1240000-0000-0000-0000-000000000001'), false) is not null as signed \gset
update jobs set crew_id = 'f1200000-0000-0000-0000-00000000000a', scheduled_start = current_date + 3 where id = current_setting('pj.quote_job')::uuid;
-- Koala's own costs on that job: the crew's actuals as the office costs them, a blower door test-in with
-- the air sealing price, and a price the office was asked to approve.
insert into job_actuals (id, job_id, area_id, product, actual_material_qty, actual_material_unit, actual_hours,
                         actual_material_cost, actual_labor_cost, actual_other_cost, entered_by)
values ('f1260000-0000-0000-0000-000000000001', current_setting('pj.quote_job')::uuid, null, null, null, null, 9,
        880.00, 640.00, 25.00, :'crewa');
insert into blower_door_tests (id, job_id, kind, cfm, pa, exponent, cfm50, air_sealing_cost, recorded_by)
values ('f1270000-0000-0000-0000-000000000001', current_setting('pj.quote_job')::uuid, 'test_in', 3000, 50, 0.65, 3000, 2400.00, :'office');
insert into price_approvals (estimate_id, tier, price, model_price, requested_by)
values ('f1230000-0000-0000-0000-000000000001', 'better', 4780, 4980, :'office');

-- ---------------------------------------------------------------------------
-- The ServiceMinder side: installs booked in ServiceMinder, each booked from its proposal.
-- ---------------------------------------------------------------------------
insert into app_settings (key, value) values ('schedule.source', '"serviceminder"') on conflict (key) do update set value = excluded.value;
select set_config('px.source', 'serviceminder.pi9i', false), set_config('px.office', :'office', false),
       set_config('px.crewa', :'crewa', false), set_config('px.crewb', :'crewb', false),
       set_config('px.crew_a_id', 'f1200000-0000-0000-0000-00000000000a', false),
       set_config('px.crew_b_id', 'f1200000-0000-0000-0000-00000000000b', false) \gset
\ir proposal_links_helpers.psql

-- The office's saved part choices as production has them ("Sales" and the rebates hidden on bookings,
-- three parts shown), and a part of work this test's office hides (Dumpster). Taken out at the end.
create temp table pj_parts (name text primary key, hidden boolean not null);
insert into pj_parts values
  ('Sales', true), ('Air Seal Rebate', true), ('R-30 Rebate', true), ('Rim Joist Rebate', true),
  ('Fiberglass', false), ('Home Air Sealing', false), ('Attic-Hatch Master', false), ('Dumpster', true),
  ('Mass Save Incentive', true), ('Instant Savings', true), ('Utility Program', true);
insert into appointment_hidden_parts (name, hidden) select name, hidden from pj_parts
  on conflict (name) do update set hidden = excluded.hidden;
create function pg_temp.parts_md5() returns text language sql as $$
  select md5(coalesce(string_agg(name || '=' || hidden, ',' order by name), '')) from appointment_hidden_parts
$$;
select set_config('px.parts', pg_temp.parts_md5(), false) \gset

-- One update ends and the next one takes the lock, as the server does.
create function pg_temp.next_run() returns void language plpgsql as $$
begin
  set local role service_role;
  perform serviceminder_proposals_claim(current_setting('px.run')::uuid, 300);
  perform appointment_sync_finish(current_setting('px.run')::uuid, '{"status": "ok", "via": "download", "complete": true, "counts": {}}'::jsonb);
  perform serviceminder_proposals_finish(current_setting('px.run')::uuid,
    '{"status": "ok", "mode": "changes", "complete": true, "counts": {"roots_read": true}}'::jsonb);
  perform set_config('px.run', appointment_sync_claim('now', 0, 0, 300)::text, false);
  reset role;
end $$;
-- Signed in as p_who, the rows of the crew view on the job of p_ext as p_sql reads them (one text).
create function pg_temp.read_as(p_who text, p_ext text, p_sql text) returns text language plpgsql as $$
declare v text;
begin
  perform pg_temp.as_user(p_who);
  set local role authenticated;
  execute p_sql into v using pg_temp.job_of(p_ext);
  reset role;
  return coalesce(v, '(none)');
end $$;
-- Each priced line on the reader's card: "proposal:kind|item|words|unit price|line total".
create function pg_temp.priced(p_ext text, p_who text) returns text language sql as $$
  select pg_temp.read_as(p_who, p_ext, $q$
    select string_agg(s.proposal_id || ':' || concat_ws('|', s.kind, s.item, s.words, s.unit_price::text, s.line_total::text), ' / '
                      order by s.sort, s.proposal_id, s.line_no)
      from crew_serviceminder_scope_view s where s.job_id = $1 $q$)
$$;
-- Each proposal on the reader's card: "proposal:title|service|service price|tax|total|counted here|counted on|counted on the job".
create function pg_temp.heads(p_ext text, p_who text) returns text language sql as $$
  select pg_temp.read_as(p_who, p_ext, $q$
    select string_agg(h, ' / ' order by h)
      from (select distinct s.proposal_id || ':' || concat_ws('|', s.title, s.service_name, s.service_price::text, s.tax::text, s.total::text,
                                                             s.counted_here::text, coalesce(s.counted_on_day::text, '-'), s.job_counted::text) as h
              from crew_serviceminder_scope_view s where s.job_id = $1) x $q$)
$$;
-- Whether each proposal's lines on the reader's card add up to its total: its service line, every line,
-- the tax ("ok"), else the proposals that do not.
create function pg_temp.adds_up(p_ext text, p_who text) returns text language sql as $$
  select pg_temp.read_as(p_who, p_ext, $q$
    select coalesce(string_agg(proposal_id::text, ',' order by proposal_id) filter (where not ok), 'ok')
      from (select s.proposal_id, max(s.total) = max(coalesce(s.service_price, 0)) + coalesce(sum(s.line_total), 0) + max(coalesce(s.tax, 0)) as ok
              from crew_serviceminder_scope_view s where s.job_id = $1 group by s.proposal_id) x $q$)
$$;
-- How many proposals count on the job, as the reader's card says it (every row the same; "null": the
-- office reads the job's sold price as being read).
create function pg_temp.on_job(p_ext text, p_who text) returns text language sql as $$
  select pg_temp.read_as(p_who, p_ext, $q$
    select string_agg(distinct coalesce(s.job_counted::text, 'null'), ',') from crew_serviceminder_scope_view s where s.job_id = $1 $q$)
$$;
-- The reader's words on the card, every column that holds words (first columns and appended).
create function pg_temp.words_read(p_ext text, p_who text) returns text language sql as $$
  select pg_temp.read_as(p_who, p_ext, $q$
    select string_agg(concat_ws(' ', s.part, s.description, s.item, s.words, s.title, s.service_name), ' ')
      from crew_serviceminder_scope_view s where s.job_id = $1 $q$)
$$;
-- A sale of its own lines: (line_no, part, amount, words).
create function pg_temp.lines(p jsonb) returns jsonb language sql as $$
  select jsonb_agg(pg_temp.ln((x->>0)::int, x->>1, (x->>2)::numeric, x->>3) order by (x->>0)::int) from jsonb_array_elements(p) x
$$;

select set_config('px.sample_scope', 'Residential Retrofit | Fiberglass Install fiberglass blown-in to R-49 1050SQFT | Insulation Removal and Disposal Remove and dispose of the old attic insulation 1050SQFT | Home Air Sealing | Sales Baffle attic space at the eaves | Closed Cell 2" LP Closed cell foam on the basement rim joists 130LNFT | Closed Cell 2" LP Closed cell foam on the crawl space walls 210SQFT', false) \gset
select set_config('px.sample_priced',
  '676001:work|Residential Retrofit|0.00|0.00 / 676001:work|Fiberglass|Install fiberglass blown-in to R-49 1050SQFT|2700.00|2700.00'
  || ' / 676001:work|Insulation Removal and Disposal|Remove and dispose of the old attic insulation 1050SQFT|1600.00|1600.00'
  || ' / 676001:work|Home Air Sealing|1850.00|1850.00 / 676001:work|Sales|Baffle attic space at the eaves|60.00|60.00'
  || ' / 676001:work|Closed Cell 2" LP|Closed cell foam on the basement rim joists 130LNFT|600.00|600.00'
  || ' / 676001:work|Closed Cell 2" LP|Closed cell foam on the crawl space walls 210SQFT|1200.00|1200.00'
  || ' / 676001:money|Air Seal Rebate|20% Reduction|-900.00|-900.00 / 676001:money|R-30 Rebate|-1100.00|-1100.00'
  || ' / 676001:money|Rim Joist Rebate|-200.00|-200.00 / 676001:money|Foundation Wall Rebate|-600.00|-600.00'
  || ' / 676001:money|Sales|Bonus Rebate (Valid Until 12/31)|-700.00|-700.00', false) \gset

-- PJ-601: the sample (A, B). PJ-611: the sample and a change order (C). PJ-612: two take-offs that fit
-- one line (C2). PJ-621: a sale with a part the office hides, a service line and tax (D). PJ-622: rebates
-- under parts the office hides (D2). PJ-631: two crews on one job, each booking from its own proposal
-- (E). PJ-641: two crews' days booked from one proposal, Crew A's first (E). PJ-651: a day booked from
-- a proposal Koala has not read yet, beside the office's choice (H). PJ-661: a day whose link is being
-- read (H). PJ-671: a bundled proposal with no lines (I). PJ-675: a sale with no lines (I). PJ-681: two
-- crews, each booked from a proposal with no lines (I). PJ-691: a sale with lines ServiceMinder marks
-- internal, the crew's labor at its hours and rate (J). PJ-692: a sale whose internal line has no amount,
-- and a line with its own discount (J).
update serviceminder_proposal_sync set roots_read_from = now() - interval '1 day', roots_failures = 0 where source = 'serviceminder';
select pg_temp.book('PJ01', 'PJ-601', 4, '601 Invented Lane', 'A');
select pg_temp.book('PJ11', 'PJ-611', 5, '611 Invented Lane', 'A');
select pg_temp.book('PJ21', 'PJ-621', 6, '621 Invented Lane', 'A');
select pg_temp.book('PJ31', 'PJ-631', 8, '631 Invented Lane', 'A');
select pg_temp.book('PJ32', 'PJ-631', 8, '631 Invented Lane', 'B');
select pg_temp.book('PJ41', 'PJ-641', 0, '641 Invented Lane', 'A');
select pg_temp.book('PJ42', 'PJ-641', 1, '641 Invented Lane', 'B');
select pg_temp.book('PJ12', 'PJ-612', 7, '612 Invented Lane', 'A');
select pg_temp.book('PJ22', 'PJ-622', 9, '622 Invented Lane', 'A');
select pg_temp.book('PJ51', 'PJ-651', 10, '651 Invented Lane', 'A');
select pg_temp.book('PJ52', 'PJ-651', 11, '651 Invented Lane', 'A');
select pg_temp.book('PJ61', 'PJ-661', 12, '661 Invented Lane', 'A');
select pg_temp.book('PJ62', 'PJ-661', 13, '661 Invented Lane', 'A');
select pg_temp.book('PJ71', 'PJ-671', 14, '671 Invented Lane', 'A');
select pg_temp.book('PJ75', 'PJ-675', 15, '675 Invented Lane', 'A');
select pg_temp.book('PJ81', 'PJ-681', 16, '681 Invented Lane', 'A');
select pg_temp.book('PJ82', 'PJ-681', 16, '681 Invented Lane', 'B');
select pg_temp.book('PJ91', 'PJ-691', 17, '691 Invented Lane', 'A');
select pg_temp.book('PJ92', 'PJ-692', 18, '692 Invented Lane', 'A');
select pg_temp.sync() is not null as booked \gset
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(676001, 'PJ-601', current_date - 20, pg_temp.sample()),
  pg_temp.pr(676011, 'PJ-611', current_date - 20, pg_temp.sample()),
  pg_temp.pr(676012, 'PJ-611', current_date - 2, pg_temp.lines(jsonb_build_array(
    jsonb_build_array(0, 'Closed Cell 2" LP', -1200.00, 'Customer removed the crawl space walls 210SQFT'),
    jsonb_build_array(1, 'Home Air Sealing', -370.00, '20% Reduction'),
    jsonb_build_array(2, 'Home Air Sealing', -100.00, 'Covered by the utility program'))), '{"change_order_for": 676011}'),
  pg_temp.pr(676021, 'PJ-621', current_date - 20, pg_temp.lines(jsonb_build_array(
    jsonb_build_array(0, 'Fiberglass', 2700.00, 'Install fiberglass blown-in to R-49 1050SQFT'),
    jsonb_build_array(1, 'Dumpster', 300.00, 'Dumpster for the old insulation'),
    jsonb_build_array(2, 'Sales', -700.00, 'Bonus Rebate (Valid Until 12/31)'),
    jsonb_build_array(3, 'Air Seal Rebate', -900.00, null))), '{"service_price": 150.00, "tax": 45.00, "total": 1595.00}'),
  pg_temp.pr(676031, 'PJ-631', current_date - 20, pg_temp.lines(jsonb_build_array(
    jsonb_build_array(0, 'Fiberglass', 2700.00, 'Attic 1050SQFT'),
    jsonb_build_array(1, 'R-30 Rebate', -1100.00, null)))),
  pg_temp.pr(676032, 'PJ-631', current_date - 20, pg_temp.lines(jsonb_build_array(
    jsonb_build_array(0, 'Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT'),
    jsonb_build_array(1, 'Foundation Wall Rebate', -600.00, null)))),
  pg_temp.pr(676041, 'PJ-641', current_date - 20, pg_temp.lines(jsonb_build_array(
    jsonb_build_array(0, 'Fiberglass', 2700.00, 'Attic 1050SQFT'),
    jsonb_build_array(1, 'Rim Joist Rebate', -200.00, null)))),
  pg_temp.pr(676013, 'PJ-612', current_date - 20, pg_temp.lines(jsonb_build_array(
    jsonb_build_array(0, 'Fiberglass', 2700.00, 'Install fiberglass blown-in to R-49 1050SQFT'),
    jsonb_build_array(1, 'Closed Cell 2" LP', 1200.00, 'Closed cell foam on the crawl space walls 210SQFT')))),
  pg_temp.pr(676014, 'PJ-612', current_date - 2, pg_temp.lines(jsonb_build_array(
    jsonb_build_array(0, 'Closed Cell 2" LP', -1200.00, 'Customer removed the crawl space walls'),
    jsonb_build_array(1, 'Closed Cell 2" LP', 1200.00, 'Closed cell foam on the basement walls 210SQFT'),
    jsonb_build_array(2, 'Closed Cell 2" LP', -1200.00, 'Crawl space walls removed'))), '{"change_order_for": 676013}'),
  pg_temp.pr(676022, 'PJ-622', current_date - 20, pg_temp.lines(jsonb_build_array(
    jsonb_build_array(0, 'Fiberglass', 2700.00, 'Install fiberglass blown-in to R-49 1050SQFT'),
    jsonb_build_array(1, 'Mass Save Incentive', -900.00, 'Utility incentive for the attic'),
    jsonb_build_array(2, 'Instant Savings', -250.00, null),
    jsonb_build_array(3, 'Utility Program', -300.00, 'Instant rebate from the utility'),
    jsonb_build_array(4, 'Dumpster', 300.00, 'Dumpster for the old insulation')))),
  pg_temp.pr(676051, 'PJ-651', current_date - 20, pg_temp.lines(jsonb_build_array(jsonb_build_array(0, 'Fiberglass', 2700.00, 'Attic 1050SQFT')))),
  pg_temp.pr(676052, 'PJ-651', current_date - 19, pg_temp.lines(jsonb_build_array(jsonb_build_array(0, 'Closed Cell 2" LP', 1200.00, 'Crawl space walls 210SQFT')))),
  pg_temp.pr(676061, 'PJ-661', current_date - 20, pg_temp.lines(jsonb_build_array(jsonb_build_array(0, 'Fiberglass', 2700.00, 'Attic 1050SQFT')))),
  pg_temp.pr(676062, 'PJ-661', current_date - 2, pg_temp.lines(jsonb_build_array(jsonb_build_array(0, 'Fiberglass', 600.00, 'Garage ceiling 200SQFT'))),
             '{"change_order_for": 676061}'),
  pg_temp.pr(676071, 'PJ-671', current_date - 20, pg_temp.lines(jsonb_build_array(jsonb_build_array(0, 'Fiberglass', 2700.00, 'Attic 1050SQFT')))),
  pg_temp.pr(676072, 'PJ-671', current_date - 20, '[]'::jsonb,
             '{"bundle_with": 676071, "title": "Blower Door Test", "service_name": "Blower Door Test", "service_price": 350.00, "total": 350.00}'),
  pg_temp.pr(676075, 'PJ-675', current_date - 20, '[]'::jsonb, '{"service_name": "Attic Insulation", "service_price": 2500.00, "total": 2500.00}'),
  pg_temp.pr(676081, 'PJ-681', current_date - 20, '[]'::jsonb, '{"service_name": "Attic Insulation", "service_price": 1000.00, "total": 1000.00}'),
  pg_temp.pr(676082, 'PJ-681', current_date - 20, '[]'::jsonb, '{"service_name": "Crawl Space Insulation", "service_price": 800.00, "total": 800.00}'),
  pg_temp.pr(676091, 'PJ-691', current_date - 20, jsonb_build_array(
    pg_temp.ln(0, 'Fiberglass', 2700.00, 'Install fiberglass blown-in to R-49 1050SQFT'),
    pg_temp.ln(1, 'Installer Labor', 640.00, 'Crew of 2') || '{"internal": true, "quantity": 16, "unit_price": 40.00}',
    pg_temp.ln(2, 'R-30 Rebate', -1100.00),
    pg_temp.ln(3, 'Sales', 0.00, 'Crew pay 25 an hour, lead 30') || '{"internal": true, "quantity": 8, "unit_price": 25.00, "discount": 200.00}')),
  pg_temp.pr(676092, 'PJ-692', current_date - 20, jsonb_build_array(
    pg_temp.ln(0, 'Fiberglass', 2700.00, 'Attic 1050SQFT'),
    pg_temp.ln(1, 'Installer Labor', 0.00, 'Lead 30 an hour') || '{"internal": true, "quantity": 8, "unit_price": 30.00, "discount": 240.00}',
    pg_temp.ln(2, 'Bath Fan Vent', 250.00, 'Bath fan vent run to the exterior') || '{"quantity": 2, "unit_price": 150.00, "discount": 50.00}'))
)) is not null as saved \gset
-- PJ52 was booked from 676053, which Koala has not read yet; PJ62's link is not read yet (H).
select pg_temp.roots('{"PJ01": 676001, "PJ11": 676011, "PJ21": 676021, "PJ31": 676031, "PJ32": 676032, "PJ41": 676041, "PJ42": 676041,
                       "PJ12": 676013, "PJ22": 676022, "PJ51": 676051, "PJ52": 676053, "PJ61": 676061, "PJ71": 676071, "PJ75": 676075,
                       "PJ81": 676081, "PJ82": 676082, "PJ91": 676091, "PJ92": 676092}') is not null as read \gset
select pg_temp.next_run();
-- The office adds 676052 to PJ-651 (H).
select pg_temp.use('PJ51', 676052) is not null as chosen \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset

-- ---------------------------------------------------------------------------
-- A. The sample: every counted line at its price, rebates as negative lines, the office's total
-- ---------------------------------------------------------------------------
do $$ begin
  assert pg_temp.state('PJ01') = '676001:root:counted | 4510.00 | ' || current_setting('px.sample_scope'),
    'A: listed and counted as the office reads it; the work on the card (the first columns) as before: ' || pg_temp.state('PJ01');
  assert pg_temp.priced('PJ01', current_setting('px.crewa')) = current_setting('px.sample_priced'),
    'A: the crew reads every line at its price, the Sales line of work at 60.00, the rebates and the Bonus Rebate under Sales as negative lines: '
    || pg_temp.priced('PJ01', current_setting('px.crewa'));
  assert pg_temp.heads('PJ01', current_setting('px.crewa')) = '676001:Proposal 676001|Residential Retrofit|0.00|0.00|4510.00|true|-|1',
    'A: the proposal''s total, as the office reads it, counted on this job: ' || pg_temp.heads('PJ01', current_setting('px.crewa'));
  assert pg_temp.adds_up('PJ01', current_setting('px.crewa')) = 'ok', 'A: the lines add up to the total';
  assert pg_temp.priced('PJ01', current_setting('px.office')) = pg_temp.priced('PJ01', current_setting('px.crewa')),
    'A: the office reads the same lines and prices';
end $$;

-- ---------------------------------------------------------------------------
-- B. A crew not on the job reads nothing of it
-- ---------------------------------------------------------------------------
do $$ begin
  assert pg_temp.priced('PJ01', current_setting('px.crewb')) = '(none)' and pg_temp.heads('PJ01', current_setting('px.crewb')) = '(none)',
    'B: Crew B reads no line, price or total of Crew A''s job';
end $$;

-- ---------------------------------------------------------------------------
-- C. A change order: the walls taken off stay listed, removed, at their price; every number adds up
-- ---------------------------------------------------------------------------
do $$ begin
  assert pg_temp.listed('PJ11') = '676011:root:counted,676012:change_order:counted' and pg_temp.jobs_row('PJ11') = '2840.00',
    'C: the office counts both: ' || pg_temp.listed('PJ11') || ' ' || pg_temp.jobs_row('PJ11');
  assert pg_temp.priced('PJ11', current_setting('px.crewa')) like
           '%676011:removed|Closed Cell 2" LP|Closed cell foam on the crawl space walls 210SQFT|1200.00|1200.00 / 676011:money|Air Seal Rebate|%'
    and pg_temp.priced('PJ11', current_setting('px.crewa')) like
           '%676012:taken_off|Taken off: Closed Cell 2" LP|Customer removed the crawl space walls 210SQFT|-1200.00|-1200.00'
           || ' / 676012:money|Home Air Sealing|20% Reduction|-370.00|-370.00'
           || ' / 676012:changed|Changed by a change order: Home Air Sealing|Covered by the utility program|-100.00|-100.00',
    'C: the walls listed as removed at their price; the change order''s take-off, money line and note at their amounts: '
    || pg_temp.priced('PJ11', current_setting('px.crewa'));
  assert pg_temp.heads('PJ11', current_setting('px.crewa'))
         = '676011:Proposal 676011|Residential Retrofit|0.00|0.00|4510.00|true|-|2 / 676012:Proposal 676012|Residential Retrofit|0.00|0.00|-1670.00|true|-|2',
    'C: each proposal''s total, both counted on this job, two counted in all: ' || pg_temp.heads('PJ11', current_setting('px.crewa'));
  assert pg_temp.adds_up('PJ11', current_setting('px.crewa')) = 'ok', 'C: each proposal''s lines add up to its total';
  assert pg_temp.read_as(current_setting('px.crewa'), 'PJ11', $q$ select sum(distinct s.total)::text from crew_serviceminder_scope_view s where s.job_id = $1 and s.counted_here $q$)
         = pg_temp.jobs_row('PJ11'), 'C: the proposals counted on the card add up to the office''s sold price';
  assert pg_temp.scope('PJ11') = 'Residential Retrofit | Fiberglass Install fiberglass blown-in to R-49 1050SQFT | Insulation Removal and Disposal Remove and dispose of the old attic insulation 1050SQFT'
                                 || ' | Home Air Sealing | Sales Baffle attic space at the eaves | Closed Cell 2" LP Closed cell foam on the basement rim joists 130LNFT'
                                 || ' | Taken off: Closed Cell 2" LP Customer removed the crawl space walls 210SQFT'
                                 || ' | Changed by a change order: Home Air Sealing Covered by the utility program',
    'C: the work on the card (the first columns) as before: no crawl space walls to do: ' || pg_temp.scope('PJ11');
end $$;

-- ---------------------------------------------------------------------------
-- C2. Two take-offs that both fit one line of work: the line is listed once, and the lines add up
-- ---------------------------------------------------------------------------
do $$ begin
  assert pg_temp.listed('PJ12') = '676013:root:counted,676014:change_order:counted' and pg_temp.jobs_row('PJ12') = '2700.00',
    'C2: the office counts both: ' || pg_temp.listed('PJ12') || ' ' || pg_temp.jobs_row('PJ12');
  assert pg_temp.priced('PJ12', current_setting('px.crewa'))
         = '676013:work|Fiberglass|Install fiberglass blown-in to R-49 1050SQFT|2700.00|2700.00'
           || ' / 676013:removed|Closed Cell 2" LP|Closed cell foam on the crawl space walls 210SQFT|1200.00|1200.00'
           || ' / 676014:taken_off|Taken off: Closed Cell 2" LP|Customer removed the crawl space walls|-1200.00|-1200.00'
           || ' / 676014:work|Closed Cell 2" LP|Closed cell foam on the basement walls 210SQFT|1200.00|1200.00'
           || ' / 676014:taken_off|Taken off: Closed Cell 2" LP|Crawl space walls removed|-1200.00|-1200.00',
    'C2: the crawl space walls listed once, removed, at their price: ' || pg_temp.priced('PJ12', current_setting('px.crewa'));
  assert pg_temp.adds_up('PJ12', current_setting('px.crewa')) = 'ok', 'C2: each proposal''s lines add up to its total: ' || pg_temp.adds_up('PJ12', current_setting('px.crewa'));
  assert pg_temp.priced('PJ12', current_setting('px.office')) = pg_temp.priced('PJ12', current_setting('px.crewa')), 'C2: the office reads the same lines';
end $$;

-- ---------------------------------------------------------------------------
-- D. The office's part choices: money always shown; a part of work it hides is an amount only
-- ---------------------------------------------------------------------------
do $$ begin
  assert pg_temp.priced('PJ21', current_setting('px.crewa'))
         = '676021:work|Fiberglass|Install fiberglass blown-in to R-49 1050SQFT|2700.00|2700.00 / 676021:other|300.00|300.00'
           || ' / 676021:money|Sales|Bonus Rebate (Valid Until 12/31)|-700.00|-700.00 / 676021:money|Air Seal Rebate|-900.00|-900.00',
    'D: "Sales" and the rebates hidden on bookings, shown here; the Dumpster the office hides: its amount, never its words: '
    || pg_temp.priced('PJ21', current_setting('px.crewa'));
  assert pg_temp.words_read('PJ21', current_setting('px.crewa')) !~* 'dumpster', 'D: the hidden part''s words never reach the crew';
  assert pg_temp.heads('PJ21', current_setting('px.crewa')) = '676021:Proposal 676021|Residential Retrofit|150.00|45.00|1595.00|true|-|1',
    'D: the service line, the tax and the total: ' || pg_temp.heads('PJ21', current_setting('px.crewa'));
  assert pg_temp.adds_up('PJ21', current_setting('px.crewa')) = 'ok' and pg_temp.jobs_row('PJ21') = '1595.00',
    'D: the lines, the service line and the tax add up to the office''s total';
  assert pg_temp.scope('PJ21') = 'Fiberglass Install fiberglass blown-in to R-49 1050SQFT', 'D: the work on the card as before: ' || pg_temp.scope('PJ21');
  assert pg_temp.parts_md5() = current_setting('px.parts'), 'D: the office''s saved part choices are as they were';
end $$;

-- ---------------------------------------------------------------------------
-- D2. A rebate under a part the office hides, whose name says nothing of money: a money line, named
-- ---------------------------------------------------------------------------
do $$ begin
  assert pg_temp.priced('PJ22', current_setting('px.crewa'))
         = '676022:work|Fiberglass|Install fiberglass blown-in to R-49 1050SQFT|2700.00|2700.00'
           || ' / 676022:money|Mass Save Incentive|Utility incentive for the attic|-900.00|-900.00'
           || ' / 676022:money|Instant Savings|-250.00|-250.00'
           || ' / 676022:money|Utility Program|Instant rebate from the utility|-300.00|-300.00'
           || ' / 676022:other|300.00|300.00',
    'D2: every rebate with its item and words at its amount, whatever the office hides on bookings; the hidden Dumpster: its amount only: '
    || pg_temp.priced('PJ22', current_setting('px.crewa'));
  assert pg_temp.words_read('PJ22', current_setting('px.crewa')) !~* 'dumpster', 'D2: the hidden part of work''s words never reach the crew';
  assert pg_temp.adds_up('PJ22', current_setting('px.crewa')) = 'ok' and pg_temp.jobs_row('PJ22') = '1550.00',
    'D2: the lines add up to the office''s total: ' || pg_temp.jobs_row('PJ22');
  assert pg_temp.scope('PJ22') = 'Fiberglass Install fiberglass blown-in to R-49 1050SQFT', 'D2: the work on the card as before: ' || pg_temp.scope('PJ22');
end $$;

-- ---------------------------------------------------------------------------
-- J. A line ServiceMinder marks internal (kept off the customer's proposal, where a franchise may write
--    its crew's labor or pay) never reaches a crew: no row, no words, no hours, rate or amount. Its
--    proposal's total counts it, so on the crew's card that total is the office's only (total null,
--    total_office_only): the labor cannot be worked out by subtraction. A proposal whose internal lines
--    carry no amount keeps its total. The office reads them all, at their prices. A line's own discount
--    (ServiceMinder's Discount: its total is quantity times unit price less it) is on the crew's card.
-- ---------------------------------------------------------------------------
-- Every column of every row the reader reads on the job of p_ext that carries a number of a line or a
-- total: "proposal,line_no,quantity,unit_price,line_total,total,total_office_only,discount" (null left out).
create function pg_temp.numbers(p_ext text, p_who text) returns text language sql as $$
  select pg_temp.read_as(p_who, p_ext, $q$
    select string_agg(concat_ws(',', s.proposal_id, s.line_no, s.quantity::text, s.unit_price::text, s.line_total::text, s.total::text,
                                s.total_office_only::text, s.discount::text), ' / ' order by s.proposal_id, s.line_no)
      from crew_serviceminder_scope_view s where s.job_id = $1 $q$)
$$;
select set_config('pj.internal', (select string_agg(proposal_id || ':' || line_no, ',' order by proposal_id, line_no)
                                     from serviceminder_proposal_lines where internal), false) is not null as internal \gset
do $$ begin
  assert current_setting('pj.internal') = '676091:1,676091:3,676092:1', 'J: (the three internal lines: ' || current_setting('pj.internal') || ')';
  -- The crew: no internal line, nothing of it.
  assert pg_temp.priced('PJ91', current_setting('px.crewa'))
         = '676091:work|Fiberglass|Install fiberglass blown-in to R-49 1050SQFT|2700.00|2700.00 / 676091:money|R-30 Rebate|-1100.00|-1100.00',
    'J: the crew reads no internal line, not even as an amount: ' || pg_temp.priced('PJ91', current_setting('px.crewa'));
  assert pg_temp.numbers('PJ91', current_setting('px.crewa')) = '676091,0,1.0000,2700.00,2700.00,true,0.00 / 676091,2,1.0000,-1100.00,-1100.00,true,0.00',
    'J: no hours (16), rate (40.00), labor (640.00) or total that counts them (2,240.00) reaches the crew: '
    || pg_temp.numbers('PJ91', current_setting('px.crewa'));
  assert pg_temp.heads('PJ91', current_setting('px.crewa')) = '676091:Proposal 676091|Residential Retrofit|0.00|0.00|true|-|1',
    'J: the proposal''s total is the office''s only: ' || pg_temp.heads('PJ91', current_setting('px.crewa'));
  assert pg_temp.words_read('PJ91', current_setting('px.crewa')) !~* '(installer|labor|crew of|crew pay|lead)',
    'J: an internal line''s words never reach the crew: ' || pg_temp.words_read('PJ91', current_setting('px.crewa'));
  assert pg_temp.scope('PJ91') = 'Fiberglass Install fiberglass blown-in to R-49 1050SQFT', 'J: the work on the card, never an internal line: ' || pg_temp.scope('PJ91');
  -- An internal line with no amount: left off, and the proposal keeps its total (nothing to work out).
  -- A line's own discount: on the card with its price (2 x 150.00 less 50.00 is 250.00).
  assert pg_temp.priced('PJ92', current_setting('px.crewa'))
         = '676092:work|Fiberglass|Attic 1050SQFT|2700.00|2700.00 / 676092:work|Bath Fan Vent|Bath fan vent run to the exterior|150.00|250.00'
     and pg_temp.numbers('PJ92', current_setting('px.crewa'))
         = '676092,0,1.0000,2700.00,2700.00,2950.00,false,0.00 / 676092,2,2.0000,150.00,250.00,2950.00,false,50.00',
    'J: an internal line with no amount: left off, its rate and hours too; the total as the office reads it; the discount on its line: '
    || pg_temp.priced('PJ92', current_setting('px.crewa')) || ' ' || pg_temp.numbers('PJ92', current_setting('px.crewa'));
  assert pg_temp.adds_up('PJ92', current_setting('px.crewa')) = 'ok' and pg_temp.jobs_row('PJ92') = '2950.00',
    'J: its lines add up to the office''s total: ' || pg_temp.jobs_row('PJ92');
  -- The office reads them all, at their prices, and the total that counts them.
  assert pg_temp.priced('PJ91', current_setting('px.office'))
         = '676091:work|Fiberglass|Install fiberglass blown-in to R-49 1050SQFT|2700.00|2700.00 / 676091:other|40.00|640.00'
           || ' / 676091:money|R-30 Rebate|-1100.00|-1100.00 / 676091:other|25.00|0.00',
    'J: the office reads the internal lines at their prices: ' || pg_temp.priced('PJ91', current_setting('px.office'));
  assert pg_temp.heads('PJ91', current_setting('px.office')) = '676091:Proposal 676091|Residential Retrofit|0.00|0.00|2240.00|true|-|1'
     and pg_temp.adds_up('PJ91', current_setting('px.office')) = 'ok' and pg_temp.jobs_row('PJ91') = '2240.00',
    'J: the office reads the total and the lines add up to it: ' || pg_temp.heads('PJ91', current_setting('px.office'));
  assert pg_temp.numbers('PJ91', current_setting('px.office'))
         = '676091,0,1.0000,2700.00,2700.00,2240.00,false,0.00 / 676091,1,16.0000,40.00,640.00,2240.00,false'
           || ' / 676091,2,1.0000,-1100.00,-1100.00,2240.00,false,0.00 / 676091,3,8.0000,25.00,0.00,2240.00,false',
    'J: the office reads every number, and its totals are never kept from it: ' || pg_temp.numbers('PJ91', current_setting('px.office'));
end $$;
-- No internal line of any proposal reaches either crew, on any job of theirs.
create function pg_temp.internal_read(p_who text) returns text language plpgsql as $$
declare v text;
begin
  perform pg_temp.as_user(p_who);
  set local role authenticated;
  select coalesce(string_agg(s.proposal_id || ':' || s.line_no, ',' order by s.proposal_id, s.line_no), '') into v
    from crew_serviceminder_scope_view s
   where (s.proposal_id || ':' || s.line_no) = any (string_to_array(current_setting('pj.internal'), ','));
  reset role;
  return v;
end $$;
do $$ begin
  assert pg_temp.internal_read(current_setting('px.crewa')) = '' and pg_temp.internal_read(current_setting('px.crewb')) = '',
    'J: an internal line reaches a crew: ' || pg_temp.internal_read(current_setting('px.crewa')) || ' / ' || pg_temp.internal_read(current_setting('px.crewb'));
  assert pg_temp.internal_read(current_setting('px.office')) = current_setting('pj.internal'), 'J: (the office reads them)';
end $$;

-- ---------------------------------------------------------------------------
-- E. Two crews: each its own card's prices; a price that counts on another job says so
-- ---------------------------------------------------------------------------
do $$ begin
  assert pg_temp.job_of('PJ31') = pg_temp.job_of('PJ32') and pg_temp.jobs_row('PJ31') = '2200.00', 'E: one job of two crews, 2,200.00 as the office reads it';
  assert pg_temp.priced('PJ31', current_setting('px.crewa')) = '676031:work|Fiberglass|Attic 1050SQFT|2700.00|2700.00 / 676031:money|R-30 Rebate|-1100.00|-1100.00',
    'E: Crew A reads its own proposal''s prices only: ' || pg_temp.priced('PJ31', current_setting('px.crewa'));
  assert pg_temp.priced('PJ32', current_setting('px.crewb')) = '676032:work|Closed Cell 2" LP|Crawl space walls 210SQFT|1200.00|1200.00 / 676032:money|Foundation Wall Rebate|-600.00|-600.00',
    'E: Crew B reads its own: ' || pg_temp.priced('PJ32', current_setting('px.crewb'));
  assert pg_temp.heads('PJ31', current_setting('px.crewa')) = '676031:Proposal 676031|Residential Retrofit|0.00|0.00|1600.00|true|-|2'
     and pg_temp.heads('PJ32', current_setting('px.crewb')) = '676032:Proposal 676032|Residential Retrofit|0.00|0.00|600.00|true|-|2',
    'E: each its own proposal''s total; two proposals count on the job, so neither card is the whole job''s: '
    || pg_temp.heads('PJ31', current_setting('px.crewa')) || ' / ' || pg_temp.heads('PJ32', current_setting('px.crewb'));
  assert pg_temp.priced('PJ31', current_setting('px.office')) like '676031:%676032:%', 'E: the office reads both';
end $$;
select pg_temp.crew('PJ41', true) is not null as completed \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
do $$
declare v_on date;
begin
  assert pg_temp.job_of('PJ41') <> pg_temp.job_of('PJ42'), 'E: once Crew A completes, Crew B''s day is a job of its own';
  assert pg_temp.listed('PJ42') = '676041:root:elsewhere' and pg_temp.jobs_row('PJ42') = '-', 'E: the office counts it on Crew A''s job: ' || pg_temp.listed('PJ42');
  perform pg_temp.as_user(current_setting('px.office'));
  set local role authenticated;
  select l.counted_on_day into v_on from serviceminder_job_listed l where l.job_id = pg_temp.job_of('PJ42');
  reset role;
  assert pg_temp.heads('PJ42', current_setting('px.crewb')) = '676041:Proposal 676041|Residential Retrofit|0.00|0.00|2500.00|false|' || v_on || '|0',
    'E: Crew B''s card: the proposal''s total, counted on the job of the day the office reads, none counted here: ' || pg_temp.heads('PJ42', current_setting('px.crewb'));
  assert pg_temp.priced('PJ42', current_setting('px.crewb')) = '676041:work|Fiberglass|Attic 1050SQFT|2700.00|2700.00 / 676041:money|Rim Joist Rebate|-200.00|-200.00',
    'E: its lines at their prices: ' || pg_temp.priced('PJ42', current_setting('px.crewb'));
end $$;

-- ---------------------------------------------------------------------------
-- H. While the office reads the job's sold price as being read, the card has no proposal count
-- ---------------------------------------------------------------------------
do $$ begin
  assert pg_temp.listed('PJ51') = '676051:root:counted,676052:office:counted,676053:root:reading' and pg_temp.jobs_row('PJ51') = 'being read',
    'H: the office reads the job''s sold price as being read (676053 not read yet): ' || pg_temp.listed('PJ51') || ' ' || pg_temp.jobs_row('PJ51');
  assert pg_temp.heads('PJ51', current_setting('px.crewa')) like '676051:Proposal 676051|Residential Retrofit|0.00|0.00|2700.00|true|-%'
     and pg_temp.heads('PJ51', current_setting('px.crewa')) like '%676052:Proposal 676052|Residential Retrofit|0.00|0.00|1200.00|true|-%',
    'H: each proposal''s own total on the card: ' || pg_temp.heads('PJ51', current_setting('px.crewa'));
  assert pg_temp.on_job('PJ51', current_setting('px.crewa')) = 'null',
    'H: no proposal count while the office''s sold price is being read, so no Sold total: ' || pg_temp.on_job('PJ51', current_setting('px.crewa'));
  assert pg_temp.listed('PJ61') = '676061:root:counted,676062:change_order:counted' and pg_temp.jobs_row('PJ61') = 'being read',
    'H: a booking whose link is being read: ' || pg_temp.listed('PJ61') || ' ' || pg_temp.jobs_row('PJ61');
  assert pg_temp.on_job('PJ61', current_setting('px.crewa')) = 'null',
    'H: no proposal count while a booking''s link is being read: ' || pg_temp.on_job('PJ61', current_setting('px.crewa'));
end $$;
-- The next update reads 676053 and PJ62's link.
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(676053, 'PJ-651', current_date - 18, pg_temp.lines(jsonb_build_array(jsonb_build_array(0, 'Closed Cell 2" LP', 600.00, 'Basement rim joists 130LNFT')))))) is not null as saved \gset
select pg_temp.roots('{"PJ62": 676061}') is not null as read \gset
select pg_temp.next_run();
do $$ begin
  assert pg_temp.jobs_row('PJ51') = '4500.00' and pg_temp.on_job('PJ51', current_setting('px.crewa')) = '3',
    'H: once read, the count comes back with the office''s sold price: ' || pg_temp.jobs_row('PJ51') || ' ' || pg_temp.on_job('PJ51', current_setting('px.crewa'));
  assert pg_temp.read_as(current_setting('px.crewa'), 'PJ51', $q$ select sum(distinct s.total)::text from crew_serviceminder_scope_view s where s.job_id = $1 and s.counted_here $q$)
         = pg_temp.jobs_row('PJ51'), 'H: the proposals on the card add up to the office''s sold price';
  assert pg_temp.jobs_row('PJ61') = '3300.00' and pg_temp.on_job('PJ61', current_setting('px.crewa')) = '2',
    'H: once the link is read: ' || pg_temp.jobs_row('PJ61') || ' ' || pg_temp.on_job('PJ61', current_setting('px.crewa'));
end $$;

-- ---------------------------------------------------------------------------
-- I. A proposal priced on its service line alone is on the card with its service line and total
-- ---------------------------------------------------------------------------
do $$ begin
  assert pg_temp.listed('PJ71') = '676071:root:counted,676072:bundled:counted' and pg_temp.jobs_row('PJ71') = '3050.00',
    'I: the office counts the bundled Blower Door Test: ' || pg_temp.listed('PJ71') || ' ' || pg_temp.jobs_row('PJ71');
  assert pg_temp.heads('PJ71', current_setting('px.crewa'))
         = '676071:Proposal 676071|Residential Retrofit|0.00|0.00|2700.00|true|-|2 / 676072:Blower Door Test|Blower Door Test|350.00|0.00|350.00|true|-|2',
    'I: both proposals on the card, the Blower Door Test with its service line and total: ' || pg_temp.heads('PJ71', current_setting('px.crewa'));
  assert pg_temp.priced('PJ71', current_setting('px.crewa')) = '676071:work|Fiberglass|Attic 1050SQFT|2700.00|2700.00 / 676072:proposal',
    'I: the proposal with no line is one row of its own, with no line on it: ' || pg_temp.priced('PJ71', current_setting('px.crewa'));
  assert pg_temp.read_as(current_setting('px.crewa'), 'PJ71', $q$ select sum(distinct s.total)::text from crew_serviceminder_scope_view s where s.job_id = $1 and s.counted_here $q$)
         = pg_temp.jobs_row('PJ71'), 'I: the proposals on the card add up to the office''s sold price';
  assert pg_temp.adds_up('PJ71', current_setting('px.crewa')) = 'ok', 'I: each proposal adds up (the service line is the Blower Door Test''s price)';
  assert pg_temp.scope('PJ71') = 'Fiberglass Attic 1050SQFT', 'I: the work on the card (the first columns) as before: ' || pg_temp.scope('PJ71');
  assert pg_temp.jobs_row('PJ75') = '2500.00'
     and pg_temp.heads('PJ75', current_setting('px.crewa')) = '676075:Proposal 676075|Attic Insulation|2500.00|0.00|2500.00|true|-|1',
    'I: a sale with no lines is on the card at its service line''s price: ' || pg_temp.heads('PJ75', current_setting('px.crewa'));
  assert pg_temp.heads('PJ75', current_setting('px.crewb')) = '(none)', 'I: never on a card of a crew not on the job';
  assert pg_temp.job_of('PJ81') = pg_temp.job_of('PJ82') and pg_temp.jobs_row('PJ81') = '1800.00', 'I: one job of two crews: ' || pg_temp.jobs_row('PJ81');
  assert pg_temp.heads('PJ81', current_setting('px.crewa')) = '676081:Proposal 676081|Attic Insulation|1000.00|0.00|1000.00|true|-|2'
     and pg_temp.heads('PJ82', current_setting('px.crewb')) = '676082:Proposal 676082|Crawl Space Insulation|800.00|0.00|800.00|true|-|2',
    'I: on a job of two crews, each crew reads its own proposal with no lines, never the other''s: '
    || pg_temp.heads('PJ81', current_setting('px.crewa')) || ' / ' || pg_temp.heads('PJ82', current_setting('px.crewb'));
  assert pg_temp.heads('PJ81', current_setting('px.office')) like '676081:%676082:%', 'I: the office reads both';
end $$;
select set_config('px.rows', pg_temp.rows_md5(), false) \gset

-- ---------------------------------------------------------------------------
-- F. Koala's own signed quote on a crew's job
-- ---------------------------------------------------------------------------
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', :'crewa', false);
do $$
declare v record;
begin
  select * into v from crew_signed_quote_view where job_id = current_setting('pj.quote_job')::uuid;
  assert found, 'F: Crew A reads the price signed on its job';
  assert v.signed_tier = 'better' and v.label = 'Attic to R-49' and v.price = 4780.00,
    'F: the option signed and the price the customer signed: ' || row_to_json(v)::text;
  assert v.items = '[{"area": "Attic", "kind": "work", "price": 3900, "description": "Cellulose to R-49 (13 in), 1,000 sq ft"}, {"area": null, "kind": "travel", "price": 1080, "description": "Travel and setup"}, {"area": null, "kind": "adjustment", "price": -200, "description": "Price adjustment"}]'::jsonb,
    'F: the items signed for, the price adjustment as a negative item: ' || v.items::text;
  assert (select sum((i->>'price')::numeric) from jsonb_array_elements(v.items) i) = v.price, 'F: the items add up to the price signed';
  assert row_to_json(v)::text !~* '(cost|margin|loaded|R-38|3900\.00)', 'F: never the quote''s costs or margin, nor the option not signed: ' || row_to_json(v)::text;
  assert (select count(*) from crew_job_view where job_id = current_setting('pj.quote_job')::uuid) = 1, 'F: the job on Crew A''s phone';
end $$;
select set_config('request.jwt.claim.sub', :'crewb', false);
do $$ begin
  assert (select count(*) from crew_signed_quote_view) = 0, 'F: Crew B reads no price of Crew A''s job';
end $$;
select set_config('request.jwt.claim.sub', :'office', false);
do $$ begin
  assert (select price from crew_signed_quote_view where job_id = current_setting('pj.quote_job')::uuid) = 4780.00, 'F: the office reads it too';
end $$;
reset role;
do $$ begin
  assert not has_table_privilege('anon', 'crew_signed_quote_view', 'select') and not has_table_privilege('anon', 'crew_serviceminder_scope_view', 'select'),
    'F: the public reads neither crew view';
  assert (select c.reloptions @> array['security_barrier=true'] from pg_class c where c.relname = 'crew_signed_quote_view'), 'F: a security barrier view';
end $$;

-- ---------------------------------------------------------------------------
-- G. Nothing a crew can read carries Koala's own costs, margins, pay or the Jobs list's money; customer
--    prices only through the two crew views; a crew writes no price
-- ---------------------------------------------------------------------------
set role authenticated;
select set_config('request.jwt.claim.sub', :'crewa', false);
do $$
declare
  r record;
  n bigint;
  internal_cols text := '';
  json_keys text := '';
  priced_rels text := '';
  swept int := 0;
  internal constant text := '(^|_)(cost|costs|margin|loaded|wage|wages|hourly|profit|markup|overhead|revenue|snapshot|commission)(_|$)|^sold_total$|^model_';
  priced constant text := '(^|_)(price|prices|total|amount|rebate|tax|items)(_|$)';
begin
  -- Every table a signed-in user may read has row security; the only ones without are the earlier test
  -- files' own payloads (10_phase1, 20_phase2, 40_accuracy: an estimate's or the actuals' JSON, granted by
  -- those tests to drive the real functions), which no migration makes: they are set aside below.
  assert (select coalesce(string_agg(c.relname, ',' order by c.relname), '') from pg_class c
           where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'm') and not c.relrowsecurity
             and has_table_privilege(c.oid, 'select') and c.relname not in ('test_payload', 'p2_payload', 'p2_rows', 'flow_payload')) = '',
    'G: a table signed-in users may read with no row security';
  for r in select c.relname, a.attname, a.atttypid
             from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
            where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'm', 'p')
              and has_column_privilege(c.oid, a.attnum, 'select')
              and c.relname not in ('test_payload', 'p2_payload', 'p2_rows', 'flow_payload')
            order by c.relname, a.attnum
  loop
    begin
      if r.attname ~ internal then
        swept := swept + 1;
        execute format('select count(*) from %I where %I is not null', r.relname, r.attname) into n;
        if n > 0 then internal_cols := internal_cols || ' ' || r.relname || '.' || r.attname || '=' || n; end if;
      end if;
      if r.atttypid in ('json'::regtype, 'jsonb'::regtype) then
        -- (A rebate program's cost cap, "cost_cap_pct", is the program's rule a crew reads on the
        -- blower door tool: what share of the installed price the rebate pays at most. Not a cost.)
        execute format($s$select count(*) from %I where regexp_replace(%I::text, '"cost_cap_pct"', '', 'g')
                                                        ~* '"[a-z_]*(cost|margin|loaded|wage|hourly|profit|markup|overhead|revenue)[a-z_]*"\s*:\s*[-0-9"\[{tf]'$s$,
                       r.relname, r.attname) into n;
        if n > 0 then json_keys := json_keys || ' ' || r.relname || '.' || r.attname || '=' || n; end if;
      end if;
      if r.attname ~ priced and r.relname not in ('crew_serviceminder_scope_view', 'crew_signed_quote_view') then
        execute format('select count(*) from %I where %I is not null', r.relname, r.attname) into n;
        if n > 0 then priced_rels := priced_rels || ' ' || r.relname || '.' || r.attname || '=' || n; end if;
      end if;
    exception when insufficient_privilege then null;
    end;
  end loop;
  assert swept >= 15, 'G: (the sweep went over every cost, margin, pay and revenue column signed-in users may select: ' || swept || ')';
  assert internal_cols = '', 'G: a crew reads Koala''s own costs, margins, pay or the Jobs list''s money:' || internal_cols;
  assert json_keys = '', 'G: a crew reads a cost or margin inside a json column:' || json_keys;
  assert priced_rels = '', 'G: a crew reads a price outside the two crew views:' || priced_rels;
  assert (select count(*) from price_approvals) = 0, 'G: never the price approvals';
  assert (select count(*) from serviceminder_job_summary) = 0 and (select count(*) from serviceminder_job_listed) = 0, 'G: never the Jobs list''s money';
  assert (select count(*) from crew_serviceminder_scope_view) > 0 and (select count(*) from crew_signed_quote_view) > 0,
    'G: (the sweep read the crew''s own prices: the views answer)';
  assert jsonb_array_length(blower_door_context(current_setting('pj.quote_job')::uuid, null)->'tests') = 1
     and (blower_door_context(current_setting('pj.quote_job')::uuid, null))::text !~ '"air_sealing_cost": [0-9]',
    'G: the blower door test on the crew''s job, never with the air sealing price the office entered';
end $$;
-- A crew writes no price: not on the crew views, a proposal line, a quote or a job.
do $$
declare n bigint;
begin
  assert not has_table_privilege('crew_serviceminder_scope_view', 'update') and not has_table_privilege('crew_serviceminder_scope_view', 'insert')
     and not has_table_privilege('crew_signed_quote_view', 'update') and not has_table_privilege('crew_signed_quote_view', 'insert'),
    'G: the crew views are read only';
  begin update serviceminder_proposal_lines set line_total = 1 where proposal_id = 676001; get diagnostics n = row_count;
        assert n = 0, 'G: a crew changed a proposal line''s price';
  exception when insufficient_privilege then null; end;
  begin update quotes set signed_price = 1 where id = 'f1240000-0000-0000-0000-000000000001'; get diagnostics n = row_count;
        assert n = 0, 'G: a crew changed a signed price';
  exception when insufficient_privilege then null; end;
  begin update jobs set revenue = 1 where id = current_setting('pj.quote_job')::uuid; get diagnostics n = row_count;
        assert n = 0, 'G: a crew changed a job''s revenue';
  exception when insufficient_privilege then null; end;
  begin insert into price_approvals (estimate_id, tier, price, model_price, requested_by)
        values ('f1230000-0000-0000-0000-000000000001', 'better', 1, 1, current_setting('px.crewa')::uuid);
        assert false, 'G: a crew asked for a price';
  exception when insufficient_privilege or check_violation then null; end;
end $$;
-- G2. No view writes: a crew view is read only, for a crew and for the public (the anon key every
--     browser has). crew_actuals_view is a plain view of job_actuals, which Postgres would let write
--     through as the view's owner (past the table's row security): actuals feed the nightly learning
--     that changes Koala's prices, and verified ones only the owner may change. A crew writes its
--     actuals only through sync_job_actuals().
reset role;
select set_config('pj.b_job', (select id::text from jobs where crew_id = current_setting('px.crew_b_id')::uuid order by id limit 1), false) is not null as b_job \gset
set role authenticated;
do $$
declare
  b_job uuid := current_setting('pj.b_job')::uuid;
  writes text;
begin
  assert b_job is not null and not is_crew_job(b_job), 'G2: (Crew B''s job, not Crew A''s)';
  select coalesce(string_agg(c.relname || ':' || p.priv, ' ' order by c.relname, p.priv), '') into writes
    from pg_class c, unnest(array['insert', 'update', 'delete', 'truncate', 'references', 'trigger']) p(priv)
   where c.relnamespace = 'public'::regnamespace and c.relkind in ('v', 'm')
     and (has_table_privilege('authenticated', c.oid, p.priv) or has_table_privilege('anon', c.oid, p.priv));
  assert writes = '', 'G2: a view signed-in users or the public may write:' || writes;
  begin
    insert into crew_actuals_view (id, job_id, actual_hours, verified_at, entered_by)
    values ('f1260000-0000-0000-0000-0000000000f2', b_job, 40, now(), current_setting('px.crewb')::uuid);
    assert false, 'G2: Crew A wrote verified actuals onto Crew B''s job';
  exception when insufficient_privilege then null; end;
  begin
    update crew_actuals_view set verified_at = now() where id = 'f1260000-0000-0000-0000-000000000001';
    assert false, 'G2: Crew A marked its own actuals verified';
  exception when insufficient_privilege then null; end;
  begin
    update crew_actuals_view set job_id = b_job where id = 'f1260000-0000-0000-0000-000000000001';
    assert false, 'G2: Crew A moved its actuals onto another job';
  exception when insufficient_privilege then null; end;
  begin
    delete from crew_actuals_view where id = 'f1260000-0000-0000-0000-000000000001';
    assert false, 'G2: Crew A deleted actuals through the view';
  exception when insufficient_privilege then null; end;
  begin
    update crew_job_view set scheduled_days = 9 where job_id = current_setting('pj.quote_job')::uuid;
    assert false, 'G2: Crew A wrote through crew_job_view';
  exception when insufficient_privilege or object_not_in_prerequisite_state or feature_not_supported then null; end;
end $$;
reset role;
set role anon;
select set_config('request.jwt.claim.sub', '', false);
do $$ begin
  begin
    insert into crew_actuals_view (id, job_id, area_id, product, actual_hours, entered_by)
    values ('f1260000-0000-0000-0000-0000000000f3', current_setting('pj.quote_job')::uuid, 'f1250000-0000-0000-0000-000000000001', 'cellulose', 41,
            current_setting('px.crewa')::uuid);
    assert false, 'G2: the public wrote actuals with the anon key';
  exception when insufficient_privilege then null; end;
  begin
    perform 1 from crew_actuals_view;
    assert false, 'G2: the public reads crew_actuals_view';
  exception when insufficient_privilege then null; end;
  begin
    perform 1 from crew_job_view;
    assert false, 'G2: the public reads crew_job_view';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$ begin
  assert (select count(*) from job_actuals where id in ('f1260000-0000-0000-0000-0000000000f2', 'f1260000-0000-0000-0000-0000000000f3')) = 0
     and (select verified_at is null and job_id = current_setting('pj.quote_job')::uuid from job_actuals where id = 'f1260000-0000-0000-0000-000000000001'),
    'G2: the actuals as they were';
end $$;
set role authenticated;
select set_config('request.jwt.claim.sub', :'crewa', false);
reset role;
select set_config('request.jwt.claim.sub', '', false);
do $$ begin
  assert (select line_total from serviceminder_proposal_lines where proposal_id = 676001 and line_no = 1) = 2700.00
     and (select signed_price from quotes where id = 'f1240000-0000-0000-0000-000000000001') = 4780.00
     and (select count(*) from price_approvals where estimate_id = 'f1230000-0000-0000-0000-000000000001') = 1,
    'G: every price as it was';
  assert pg_temp.rows_md5() = current_setting('px.rows'), 'G: no quote, appointment, job or booking changed by what the crew read';
  assert pg_temp.parts_md5() = current_setting('px.parts'), 'G: the office''s saved part choices are as they were';
end $$;

-- The office's saved part choices out again; the update finishes (frees the lock) as the server does.
delete from appointment_hidden_parts where name in (select name from pj_parts);
set role service_role;
select appointment_sync_finish(current_setting('px.run')::uuid, '{"status": "ok", "via": "download", "complete": true, "counts": {}}') as done \gset
reset role;
delete from app_settings where key = 'schedule.source';
\echo '  ok'

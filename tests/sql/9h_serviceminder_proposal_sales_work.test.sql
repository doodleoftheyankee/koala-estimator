-- The work on a proposal's "Sales" lines is work on the crew's Scope; Sales lines about money are money
-- (20261210000001_serviceminder_proposals_fixes.sql, crew_serviceminder_scope_view). Franchises put real
-- add-on work on lines of the part named "Sales" (baffles at the eaves, a bath fan vent run, foam board
-- over the attic hatch) beside money lines on the same part (a "Bonus Rebate", a discount, financing).
-- A line of the Sales part is read by its own words and sign, never by the part's name: work when it
-- takes nothing off and its words name work and say nothing about money; money otherwise. Since the
-- owner's decision of Dec 2026 a crew sees the customer's prices: every Sales line comes at its price
-- (kind work or money, 9i_serviceminder_proposal_crew_prices.test.sql), and only the work is work on the
-- card (the view's first columns, what this test reads). The office's saved "Sales" choice
-- (appointment_hidden_parts, saved from the appointment import screen for the parts on booked
-- appointments) stays as it is and keeps working there; on the proposal it neither hides Sales work nor
-- makes Sales money work. Every other part's office choice works as before (a part of work it hides:
-- its amount only).
--   A. The owner's sample, with production's saved part choices ("Sales" hidden; the rebates hidden;
--      Fiberglass, Home Air Sealing, Attic-Hatch Master shown): the baffles at the eaves are work on the
--      card (part, quantity, words), at 60.00; the "Bonus Rebate (Valid Until 12/31)" is money, at -700.00.
--   B. A sale with many Sales lines: work at a price, at 0.00 (included), and under "  SALES " (the part
--      name read ignoring case and spaces, as every part name is) is work; a negative line (even with
--      words of work), a rebate, a discount, financing ("same as cash"), an offer "valid until", tax, a
--      deposit, "% off", a fee, a payment plan, a surcharge, a gift card, a line with no words (a
--      quantity only), a size or count only, or the part's own name only, is money. A part the office
--      hides (Dumpster) is an amount only, a part the office shows (even one named about money) is work,
--      and a part named about money that is not "Sales" (Sales Tax) is money as before.
--   C. The office's "Sales" choice switched to shown: Sales money lines stay money all the same.
--   D. Change orders on the Sales part: a line that repeats a Sales line of work's own words at its
--      amount takes it off; words that say the work is removed take it off; a line about money ("Holiday
--      bonus"), one with no words, or one with words that are neither, never takes Sales work off and is
--      money (never a note), even at a line's exact amount; a Sales line of work the change order adds is
--      work.
--   E. Money words on a change order under a part of work read as money too (financing): the crew keeps
--      the work, and no note.
--   F. The owner and the office read the same lines; the work first, the customer's prices appended.
-- Driven through the real paths, as an update and the office do them. No quote, appointment, job or
-- booking row changes from the proposals, and the office's saved part choices are never written (md5).
-- Made-up customers, streets and 555 numbers. Every id here is new: bookings PIxx on a source of their
-- own (serviceminder.pi9h), customers PI-5xx, proposals 6750xx.

\set office '00000000-0000-0000-0000-0000000f1101'
\set crewa  '00000000-0000-0000-0000-0000000f1102'
\set crewb  '00000000-0000-0000-0000-0000000f1103'
insert into auth.users (id) values (:'office'), (:'crewa'), (:'crewb');
insert into profiles (id, role, full_name) values
  (:'office', 'office', 'Office PI9H'), (:'crewa', 'crew', 'Crew Lead PI9H-A'), (:'crewb', 'crew', 'Crew Lead PI9H-B');
insert into crews (id, name, size, blended_hourly_cost) values
  ('f1100000-0000-0000-0000-00000000000a', 'Crew PI9H-A', 2, 35), ('f1100000-0000-0000-0000-00000000000b', 'Crew PI9H-B', 2, 35);
insert into crew_members (crew_id, profile_id, is_lead) values
  ('f1100000-0000-0000-0000-00000000000a', :'crewa', true), ('f1100000-0000-0000-0000-00000000000b', :'crewb', true);
insert into app_settings (key, value) values ('schedule.source', '"serviceminder"') on conflict (key) do update set value = excluded.value;
select set_config('px.source', 'serviceminder.pi9h', false), set_config('px.office', :'office', false),
       set_config('px.crewa', :'crewa', false), set_config('px.crewb', :'crewb', false),
       set_config('px.crew_a_id', 'f1100000-0000-0000-0000-00000000000a', false),
       set_config('px.crew_b_id', 'f1100000-0000-0000-0000-00000000000b', false) \gset
\ir proposal_links_helpers.psql

-- The office's saved part choices as production has them (part names only), and two of this test's
-- own: a part of work the office hides (Dumpster) and one named about money it shows (Tax Credit
-- Paperwork). Taken out again at the end.
create temp table pi_parts (name text primary key, hidden boolean not null);
insert into pi_parts values
  ('Sales', true), ('Air Seal Rebate', true), ('R-30 Rebate', true), ('Rim Joist Rebate', true),
  ('Fiberglass', false), ('Home Air Sealing', false), ('Attic-Hatch Master', false),
  ('Dumpster', true), ('Tax Credit Paperwork', false);
insert into appointment_hidden_parts (name, hidden) select name, hidden from pi_parts
  on conflict (name) do update set hidden = excluded.hidden;
create function pg_temp.parts_md5() returns text language sql as $$
  select md5(coalesce(string_agg(name || '=' || hidden, ',' order by name), '')) from appointment_hidden_parts
$$;
select set_config('px.parts', pg_temp.parts_md5(), false) \gset

-- One update ends and the next one takes the lock, as the server does (its appointments recorded, then
-- its proposals, with its whole read of the appointment list).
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
-- Each line as the reader reads it on the view's first columns (the work on the card): "part|quantity|description|taken_off|changed".
-- (A line that is no work on the card has no part or description there: "quantity|false|false".)
create function pg_temp.rows(p_ext text, p_who text) returns text language plpgsql as $$
declare v text;
begin
  perform pg_temp.as_user(p_who);
  set local role authenticated;
  select coalesce(string_agg(concat_ws('|', s.part, s.quantity::text, s.description, s.taken_off::text, s.changed::text), ' / '
                             order by s.sort, s.proposal_id, s.line_no), '(none)') into v
    from crew_serviceminder_scope_view s where s.job_id = pg_temp.job_of(p_ext);
  reset role;
  return v;
end $$;
-- The Sales lines at the customer's prices: "kind words line total" in order.
create function pg_temp.sales_priced(p_ext text, p_who text) returns text language plpgsql as $$
declare v text;
begin
  perform pg_temp.as_user(p_who);
  set local role authenticated;
  select coalesce(string_agg(concat_ws(' ', s.kind, s.words, s.line_total::text), ' | ' order by s.sort, s.proposal_id, s.line_no), '(none)') into v
    from crew_serviceminder_scope_view s where s.job_id = pg_temp.job_of(p_ext) and s.item ~ '(^|: )Sales$';
  reset role;
  return v;
end $$;
-- How many lines of each kind the reader reads at the customer's prices: "money 3, work 5".
create function pg_temp.kinds(p_ext text, p_who text) returns text language plpgsql as $$
declare v text;
begin
  perform pg_temp.as_user(p_who);
  set local role authenticated;
  select coalesce(string_agg(k.kind || ' ' || k.n, ', ' order by k.kind), '(none)') into v
    from (select s.kind, count(*) as n from crew_serviceminder_scope_view s where s.job_id = pg_temp.job_of(p_ext) group by s.kind) k;
  reset role;
  return v;
end $$;
-- A sale of its own lines: (line_no, part, amount, words).
create function pg_temp.lines(p jsonb) returns jsonb language sql as $$
  select jsonb_agg(pg_temp.ln((x->>0)::int, x->>1, (x->>2)::numeric, x->>3) order by (x->>0)::int) from jsonb_array_elements(p) x
$$;

select set_config('px.sample_scope', 'Residential Retrofit | Fiberglass Install fiberglass blown-in to R-49 1050SQFT | Insulation Removal and Disposal Remove and dispose of the old attic insulation 1050SQFT | Home Air Sealing | Sales Baffle attic space at the eaves | Closed Cell 2" LP Closed cell foam on the basement rim joists 130LNFT | Closed Cell 2" LP Closed cell foam on the crawl space walls 210SQFT', false) \gset

-- PI-501: the sample (A). PI-511: the sale with many Sales lines (B, C). PI-521: change orders on the
-- Sales part (D). PI-531: the sample with a change order about financing under the air sealing (E).
-- Each an install of its own on Crew A, booked from its proposal.
update serviceminder_proposal_sync set roots_read_from = now() - interval '1 day', roots_failures = 0 where source = 'serviceminder';
select pg_temp.book('PI01', 'PI-501', 4, '501 Invented Lane', 'A');
select pg_temp.book('PI11', 'PI-511', 5, '511 Invented Lane', 'A');
select pg_temp.book('PI21', 'PI-521', 6, '521 Invented Lane', 'A');
select pg_temp.book('PI31', 'PI-531', 7, '531 Invented Lane', 'A');
select pg_temp.sync() is not null as booked \gset
select set_config('px.rows', pg_temp.rows_md5(), false) \gset
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(675001, 'PI-501', current_date - 20, pg_temp.sample()),
  pg_temp.pr(675011, 'PI-511', current_date - 20, pg_temp.lines(jsonb_build_array(
    jsonb_build_array(0, 'Fiberglass', 2700.00, 'Install fiberglass blown-in to R-49 1050SQFT'),
    jsonb_build_array(1, 'Sales', 0.00, 'Baffle attic space at the eaves'),
    jsonb_build_array(2, 'Sales', 150.00, 'Bath fan duct and vent run to the exterior'),
    jsonb_build_array(3, '  SALES ', 95.00, 'Foam board over the attic hatch'),
    jsonb_build_array(4, 'Sales', -700.00, 'Bonus Rebate (Valid Until 12/31)'),
    jsonb_build_array(5, 'Sales', -250.00, 'Neighbor discount'),
    jsonb_build_array(6, 'Sales', -100.00, 'Attic hatch cover'),
    jsonb_build_array(7, 'Sales', 0.00, '12 months same as cash'),
    jsonb_build_array(8, 'Sales', 0.00, 'Special financing available'),
    jsonb_build_array(9, 'Sales', 0.00, 'Spring offer valid until 12/31'),
    jsonb_build_array(10, 'Sales', 45.00, 'Sales tax'),
    jsonb_build_array(11, 'Sales', 500.00, 'Deposit due at signing'),
    jsonb_build_array(12, 'Sales', 0.00, '10% off the attic work'),
    jsonb_build_array(13, 'Sales', 25.00, 'Trip fee'),
    jsonb_build_array(14, 'Sales', 0.00, 'Payment plan available'),
    jsonb_build_array(15, 'Sales', 30.00, 'Card surcharge'),
    jsonb_build_array(16, 'Sales', 75.00, 'Gift card for the homeowner'),
    jsonb_build_array(17, 'Sales', 0.00, 'Spring promo'),
    jsonb_build_array(18, 'Sales', 0.00, null),
    jsonb_build_array(19, 'Sales', 0.00, '2 EA'),
    jsonb_build_array(20, 'Sales', 0.00, '130LNFT'),
    jsonb_build_array(21, 'Sales', 0.00, 'Sales'),
    jsonb_build_array(22, 'Dumpster', 300.00, 'Dumpster for the old insulation'),
    jsonb_build_array(23, 'Tax Credit Paperwork', 0.00, 'Leave the tax credit form with the homeowner'),
    jsonb_build_array(24, 'Attic-Hatch Master', 350.00, 'Insulated attic hatch cover'),
    jsonb_build_array(25, 'Sales Tax', 45.00, 'Collected at signing'),
    jsonb_build_array(26, 'R-30 Rebate', -1100.00, null)))),
  pg_temp.pr(675021, 'PI-521', current_date - 20, pg_temp.lines(jsonb_build_array(
    jsonb_build_array(0, 'Fiberglass', 2700.00, 'Install fiberglass blown-in to R-49 1050SQFT'),
    jsonb_build_array(1, 'Sales', 150.00, 'Bath fan duct and vent run to the exterior'),
    jsonb_build_array(2, 'Sales', 95.00, 'Foam board over the attic hatch'),
    jsonb_build_array(3, 'Sales', 60.00, 'Baffle attic space at the eaves'),
    jsonb_build_array(4, 'Sales', 40.00, 'Seal the attic hatch')))),
  pg_temp.pr(675022, 'PI-521', current_date - 2, pg_temp.lines(jsonb_build_array(
    -- The bath fan vent's own words at its amount: taken off.
    jsonb_build_array(0, 'Sales', -150.00, 'Bath fan duct and vent run to the exterior'),
    -- Money at the foam board's exact amount: never takes it off.
    jsonb_build_array(1, 'Sales', -95.00, 'Holiday bonus'),
    -- No words at the baffles' exact amount: money, never takes them off.
    jsonb_build_array(2, 'Sales', -60.00, null),
    -- Words that say the work is removed: taken off.
    jsonb_build_array(3, 'Sales', -40.00, 'Customer will seal the attic hatch themselves'),
    -- Words neither about money nor removal: money on the Sales part, never shown.
    jsonb_build_array(4, 'Sales', -30.00, 'Covered by the utility program'),
    -- Work the change order adds under Sales.
    jsonb_build_array(5, 'Sales', 80.00, 'Baffle the north eaves too'))), '{"change_order_for": 675021}'),
  pg_temp.pr(675031, 'PI-531', current_date - 20, pg_temp.sample()),
  pg_temp.pr(675032, 'PI-531', current_date - 2, pg_temp.one('Home Air Sealing', -1850.00, 'Financing through the utility'), '{"change_order_for": 675031}')
)) is not null as saved \gset
select pg_temp.roots('{"PI01": 675001, "PI11": 675011, "PI21": 675021, "PI31": 675031}') is not null as read \gset
select pg_temp.next_run();

-- ---------------------------------------------------------------------------
-- A. The sample: the baffles at the eaves are work on the card; the Bonus Rebate is money
-- ---------------------------------------------------------------------------
do $$ begin
  assert (select hidden from appointment_hidden_parts where name = 'Sales'), 'A: the office''s saved choice hides "Sales"';
  assert pg_temp.state('PI01') = '675001:root:counted | 4510.00 | ' || current_setting('px.sample_scope'),
    'A: the baffles at the eaves are work on the crew''s card, never the Bonus Rebate: ' || pg_temp.state('PI01');
  assert pg_temp.rows('PI01', current_setting('px.crewa')) like '%Sales|1.0000|Baffle attic space at the eaves|false|false%',
    'A: the Sales line of work: its part, its quantity and its words: ' || pg_temp.rows('PI01', current_setting('px.crewa'));
  assert pg_temp.rows('PI01', current_setting('px.crewa')) !~ '(60|700)\.00|Rebate|Valid', 'A: the work on the card says no price and no rebate: ' || pg_temp.rows('PI01', current_setting('px.crewa'));
  assert pg_temp.sales_priced('PI01', current_setting('px.crewa')) = 'work Baffle attic space at the eaves 60.00 | money Bonus Rebate (Valid Until 12/31) -700.00',
    'A: the Sales lines at the customer''s prices: the work at 60.00, the Bonus Rebate as money at -700.00: ' || pg_temp.sales_priced('PI01', current_setting('px.crewa'));
end $$;

-- ---------------------------------------------------------------------------
-- B. Each Sales line by its own words and sign; every other part as before
-- ---------------------------------------------------------------------------
select set_config('px.b_scope', 'Fiberglass Install fiberglass blown-in to R-49 1050SQFT | Sales Baffle attic space at the eaves | Sales Bath fan duct and vent run to the exterior | SALES Foam board over the attic hatch | Tax Credit Paperwork Leave the tax credit form with the homeowner | Attic-Hatch Master Insulated attic hatch cover', false) \gset
do $$ begin
  assert pg_temp.scope('PI11') = current_setting('px.b_scope'),
    'B: Sales work shown (at a price, at 0.00, under "  SALES "); every Sales line about money, negative, or naming no work hidden; '
    || 'Dumpster hidden by the office, Tax Credit Paperwork shown by it, Sales Tax hidden by its name: ' || pg_temp.scope('PI11');
  assert pg_temp.rows('PI11', current_setting('px.crewa'))
         !~* '\$|\m(150|95|700|250|100|500|45|25|30|75|300|350)(\.00)?\M|rebate|discount|financ|same as cash|valid until|sales tax|deposit|% off|fee|payment|surcharge|gift|promo|dumpster|collected',
    'B: no price and no money words in the work on the crew''s card: ' || pg_temp.rows('PI11', current_setting('px.crewa'));
  assert pg_temp.kinds('PI11', current_setting('px.crewa')) = 'money 20, other 1, work 6',
    'B: every line at its price: the 6 lines of work, the 18 Sales lines about money (or naming no work), Sales Tax and the rebate as money, '
    || 'the Dumpster the office hides as an amount only: ' || pg_temp.kinds('PI11', current_setting('px.crewa'));
  assert pg_temp.jobs_row('PI11') = (select total::text from serviceminder_proposals where id = 675011),
    'B: the owner''s total counts every line, as before: ' || pg_temp.jobs_row('PI11');
end $$;

-- ---------------------------------------------------------------------------
-- C. The office's "Sales" choice shown: Sales money stays hidden all the same
-- ---------------------------------------------------------------------------
update appointment_hidden_parts set hidden = false where name = 'Sales';
do $$ begin
  assert pg_temp.scope('PI11') = current_setting('px.b_scope'), 'C: "Sales" shown by the office: the same lines: ' || pg_temp.scope('PI11');
  assert pg_temp.scope('PI01') = current_setting('px.sample_scope'), 'C: the sample the same: ' || pg_temp.scope('PI01');
end $$;
update appointment_hidden_parts set hidden = true where name = 'Sales';

-- ---------------------------------------------------------------------------
-- D. Change orders on the Sales part
-- ---------------------------------------------------------------------------
do $$ begin
  assert pg_temp.scope('PI21') = 'Fiberglass Install fiberglass blown-in to R-49 1050SQFT | Sales Foam board over the attic hatch | Sales Baffle attic space at the eaves'
                                 || ' | Taken off: Sales Bath fan duct and vent run to the exterior | Taken off: Sales Customer will seal the attic hatch themselves'
                                 || ' | Sales Baffle the north eaves too',
    'D: the bath fan vent and the hatch sealing taken off; the foam board and the baffles stay (money and no words never take work off); '
    || 'the north eaves added; no money line shown: ' || pg_temp.scope('PI21');
  assert pg_temp.rows('PI21', current_setting('px.crewa')) like '%Taken off: Sales|1.0000|Bath fan duct and vent run to the exterior|true|false%',
    'D: a take-off is marked, with no amount: ' || pg_temp.rows('PI21', current_setting('px.crewa'));
  assert pg_temp.rows('PI21', current_setting('px.crewa')) !~ 'bonus|utility|Changed by', 'D: never a money line or a note as work on the card: ' || pg_temp.rows('PI21', current_setting('px.crewa'));
  assert pg_temp.sales_priced('PI21', current_setting('px.crewa')) like
           '%taken_off Bath fan duct and vent run to the exterior -150.00 | money Holiday bonus -95.00 | money -60.00 | taken_off Customer will seal the attic hatch themselves -40.00 | money Covered by the utility program -30.00 | work Baffle the north eaves too 80.00',
    'D: the change order''s Sales lines at their amounts: two take-offs, the rest money (never a note): ' || pg_temp.sales_priced('PI21', current_setting('px.crewa'));
  assert pg_temp.jobs_row('PI21') = '2750.00', 'D: the owner''s total with the change order: ' || pg_temp.jobs_row('PI21');
end $$;

-- ---------------------------------------------------------------------------
-- E. Financing under a part of work: money; the crew keeps the air sealing, no note
-- ---------------------------------------------------------------------------
do $$ begin
  assert pg_temp.state('PI31') = '675031:root:counted,675032:change_order:counted | 2660.00 | ' || current_setting('px.sample_scope'),
    'E: "Financing through the utility": money, the crew keeps the air sealing: ' || pg_temp.state('PI31');
end $$;

-- ---------------------------------------------------------------------------
-- F. The owner and the office read the same lines; no money column; nothing written
-- ---------------------------------------------------------------------------
do $$ begin
  assert pg_temp.rows('PI11', current_setting('px.office')) = pg_temp.rows('PI11', current_setting('px.crewa')),
    'F: the office reads the crew''s lines: ' || pg_temp.rows('PI11', current_setting('px.office'));
  assert (select string_agg(column_name, ',' order by ordinal_position) from information_schema.columns
           where table_schema = 'public' and table_name = 'crew_serviceminder_scope_view')
         = 'job_id,proposal_id,sort,line_no,part,quantity,description,taken_off,changed,kind,item,words,unit_price,line_total,title,service_name,service_price,tax,total,counted_here,counted_on_day,job_counted,'
         || 'total_office_only,discount',
    'F: the work first, as before; the customer''s prices appended';
  assert pg_temp.sales_priced('PI11', current_setting('px.office')) = pg_temp.sales_priced('PI11', current_setting('px.crewa')),
    'F: the office reads the same prices';
  assert pg_temp.scope('PI11', 'B') = '(none)', 'F: another crew reads none of it';
  assert pg_temp.rows_md5() = current_setting('px.rows'), 'F: no quote, appointment, job or booking changed by the proposals';
  assert pg_temp.parts_md5() = current_setting('px.parts'), 'F: the office''s saved part choices are as they were';
end $$;

-- The office's saved part choices out again; the update finishes (frees the lock) as the server does.
delete from appointment_hidden_parts where name in (select name from pi_parts);
set role service_role;
select appointment_sync_finish(current_setting('px.run')::uuid, '{"status": "ok", "via": "download", "complete": true, "counts": {}}') as done \gset
reset role;
delete from app_settings where key = 'schedule.source';
\echo '  ok'

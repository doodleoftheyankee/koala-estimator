-- Quote check (20261225000001_quote_check.sql, docs/quote-check.md): the owner checks ServiceMinder's
-- quotes against the business's own cost. What this holds:
--   1. Owner only: the office, an estimator, a crew and the public read no quote, no setting, no typed
--      size and no note, and write none of them.
--   2. A quote is read with its accepted change orders, and with the proposals bundled with it once
--      both are accepted; one not accepted is listed and not counted. A change order whose original
--      Koala does not have says so; proposals that name each other are one quote; a proposal ServiceMinder no longer has is not read.
--   3. What the program pays is the one rule's answer (serviceminder_rebate_line_reads), with the owner's
--      choices: a quote on no job reads as the same quote sold on a job (serviceminder_job_revenue).
--   4. What the owner types is checked, kept, marked with who and when, and audited; nothing of
--      ServiceMinder's proposals and nothing of Pricing changes.
--   5. The migration again changes nothing; thousands of proposals read quickly, the list and one quote alike.
-- Made-up customers, streets and 555 numbers. Every id here is new: bookings QC0x on a source of their
-- own (serviceminder.pk9n), customers QC-7xx, proposals 689xxx.

\set office '00000000-0000-0000-0000-0000000f1801'
\set owner  '00000000-0000-0000-0000-0000000f1802'
\set crewa  '00000000-0000-0000-0000-0000000f1803'
\set crewb  '00000000-0000-0000-0000-0000000f1804'
\set estim  '00000000-0000-0000-0000-0000000f1805'
insert into auth.users (id) values (:'office'), (:'owner'), (:'crewa'), (:'crewb'), (:'estim');
insert into profiles (id, role, full_name) values
  (:'office', 'office', 'Office PK9N'), (:'owner', 'owner', 'Owner PK9N'), (:'crewa', 'crew', 'Crew Lead PK9N-A'), (:'crewb', 'crew', 'Crew Lead PK9N-B'),
  (:'estim', 'estimator', 'Estimator PK9N');
insert into crews (id, name, size, blended_hourly_cost) values
  ('f1800000-0000-0000-0000-00000000000a', 'Crew PK9N-A', 2, 35), ('f1800000-0000-0000-0000-00000000000b', 'Crew PK9N-B', 2, 35);
insert into app_settings (key, value) values ('schedule.source', '"serviceminder"') on conflict (key) do update set value = excluded.value;
select set_config('px.source', 'serviceminder.pk9n', false), set_config('px.office', :'office', false), set_config('px.owner', :'owner', false),
       set_config('px.crewa', :'crewa', false), set_config('px.crewb', :'crewb', false), set_config('px.estim', :'estim', false),
       set_config('px.crew_a_id', 'f1800000-0000-0000-0000-00000000000a', false), set_config('px.crew_b_id', 'f1800000-0000-0000-0000-00000000000b', false) \gset
\ir proposal_links_helpers.psql

-- Pricing as it is, to prove nothing here moves it.
create temp table px_before as
select (select md5(string_agg(a::text, '|' order by a.key)) from app_settings a where a.key <> 'rebate_revenue') as settings,
       (select md5(string_agg(c::text, '|' order by c.id)) from crews c) as crews,
       (select md5(string_agg(m::text, '|' order by m.id)) from materials m) as materials;

-- The quotes: the same sample sold on a job (689001) and on no job (689002); each with an accepted
-- change order that takes the air sealing off and its rebate back; 689002 also with an open change
-- order. 689010 is bundled with 689009: both accepted. 689012 with 689011: open. 689020 changes a
-- proposal Koala does not have. 689030 is gone. 689040 is older.
select pg_temp.book('QC01', 'QC-701', 5, '1 Made Up Lane') as booked \gset
select pg_temp.sync() is not null as synced \gset
create function pg_temp.change(p_id bigint, p_contact text, p_accepted date, p_for bigint) returns jsonb language sql as $$
  select pg_temp.pr(p_id, p_contact, p_accepted, jsonb_build_array(pg_temp.ln(0, 'Home Air Sealing', -1850.00, 'Customer removed the air sealing'), pg_temp.ln(1, 'Air Seal Rebate', 900.00, 'Rebate reversed')),
                    jsonb_build_object('change_order_for', p_for))
$$;
select pg_temp.apply(jsonb_build_array(
  pg_temp.pr(689001, 'QC-701', current_date - 3, pg_temp.sample()),
  pg_temp.change(689003, 'QC-701', current_date - 1, 689001),
  pg_temp.pr(689002, 'QC-702', current_date - 3, pg_temp.sample(), '{"tax": 100.00, "total": 4610.00, "service_price": 0}'),
  pg_temp.change(689004, 'QC-702', current_date - 1, 689002),
  pg_temp.pr(689005, 'QC-702', null, pg_temp.one('Fiberglass', 500.00, 'Adding R-19 300SQFT'), '{"change_order_for": 689002}'),
  pg_temp.pr(689009, 'QC-703', current_date - 3, pg_temp.one('Cellulose', 1500.00, 'Adding R-30 900SQFT')),
  pg_temp.pr(689010, 'QC-703', current_date - 3, pg_temp.one('Closed Cell 2" LP', 700.00, '140LNFT'), '{"bundle_with": 689009}'),
  pg_temp.pr(689011, 'QC-704', null, pg_temp.one('Cellulose', 1500.00, 'Adding R-30 900SQFT')),
  pg_temp.pr(689012, 'QC-704', null, pg_temp.one('Closed Cell 2" LP', 700.00, '140LNFT'), '{"bundle_with": 689011}'),
  pg_temp.pr(689020, 'QC-705', current_date - 3, pg_temp.one('Cellulose', 200.00, 'Adding R-13 200SQFT'), '{"change_order_for": 689999}'),
  pg_temp.pr(689030, 'QC-706', null, pg_temp.one('Cellulose', 200.00, 'Adding R-13 200SQFT')),
  pg_temp.pr(689040, 'QC-707', null, pg_temp.one('Cellulose', 200.00, 'Adding R-13 200SQFT'), jsonb_build_object('proposal_date', current_date - 400)))) is not null as saved \gset
select pg_temp.roots('{"QC01": 689001}') is not null as rooted \gset
update serviceminder_proposals set gone_at = now() where id = 689030;
create function pg_temp.sm() returns text language sql as $$
  select (select md5(string_agg(p::text, '|' order by p.id)) from serviceminder_proposals p) || (select md5(string_agg(l::text, '|' order by l.proposal_id, l.line_no)) from serviceminder_proposal_lines l)
$$;
select set_config('px.sm', pg_temp.sm(), false) \gset

-- What p_profile reads of Quote check (this test's quotes only), keyed by Id: page by page, as the app
-- reads it (9l leaves 5,000 proposals when the whole suite runs).
create function pg_temp.quotes(p_profile text, p_ids bigint[] default null) returns jsonb language plpgsql as $$
declare v jsonb; mine jsonb := '{}'; at int := 0;
begin
  perform pg_temp.as_user(p_profile);
  set local role authenticated;
  loop
    v := quote_check_read(current_date - 90, current_date, 1000, at, p_ids);
    mine := mine || (select coalesce(jsonb_object_agg(q->>'id', q), '{}') from jsonb_array_elements(v->'quotes') q where (q->>'id')::bigint between 689000 and 689999);
    exit when coalesce(jsonb_array_length(v->'quotes'), 0) < 1000;
    at := at + 1000;
  end loop;
  reset role;
  return mine;
end $$;
create function pg_temp.ids(q jsonb) returns text language sql as $$ select coalesce(string_agg(k, ',' order by k), '') from jsonb_object_keys(q) k $$;
-- Runs p_sql as p_profile: how many rows it touched, or the error's code.
create function pg_temp.try(p_profile text, p_sql text) returns text language plpgsql as $$
declare n int;
begin
  perform pg_temp.as_user(p_profile);
  begin
    set local role authenticated;
    execute p_sql;
    get diagnostics n = row_count;
    reset role;
    return n::text;
  exception when others then
    reset role;
    return sqlstate;
  end;
end $$;

-- 2 and 3. What the owner reads.
do $$
declare o text := current_setting('px.owner'); q jsonb; r record; v jsonb;
begin
  q := pg_temp.quotes(o);
  assert pg_temp.ids(q) = '689001,689002,689009,689011,689012,689020',
    'one row a quote: change orders and accepted bundles with theirs; no gone or older one: ' || pg_temp.ids(q);
  -- Sold on a job: what Koala's revenue says, to the cent.
  select * into r from serviceminder_job_revenue(array[pg_temp.job_of('QC01')]);
  assert r.sold_total = 3560.00 and r.program_rebates > 0, 'the job is sold with its change order: ' || coalesce(r.sold_total::text, 'none');
  assert (q#>>'{689001,customer_pays}')::numeric = r.sold_total and (q#>>'{689001,program_pays}')::numeric = r.program_rebates and (q#>>'{689001,tax}')::numeric = r.sales_tax,
    'a quote on a job reads as the job''s revenue does: ' || (q#>>'{689001,program_pays}') || ' and ' || r.program_rebates;
  -- The same quote on no job, with tax: the same rebates.
  assert (q#>>'{689002,customer_pays}')::numeric = 3660.00 and (q#>>'{689002,tax}')::numeric = 100.00 and (q#>>'{689002,program_pays}')::numeric = r.program_rebates,
    'the same quote on no job: the same rebates: ' || (q#>>'{689002,program_pays}');
  assert q#>'{689002,members}' @> '[{"id": 689004, "via": "change_order", "counted": true}, {"id": 689005, "via": "change_order", "counted": false}]',
    'an open change order is listed, not counted: ' || (q#>>'{689002,members}');
  assert jsonb_array_length(q#>'{689002,lines}') = 14 and not (q#>'{689002,lines}') @> '[{"proposal_id": 689005}]', 'its lines are those counted';
  assert (q#>'{689002,lines}') @> '[{"line_no": 7, "part": "Air Seal Rebate", "reads": "program", "change_order": false}, {"proposal_id": 689004, "line_no": 1, "reads": "reversal", "change_order": true}]',
    'each line says how it reads for revenue';
  assert (q#>'{689002,lines}') @> '[{"line_no": 11, "part": "Sales", "reads": "program"}, {"line_no": 4, "part": "Sales", "reads": null}]' and r.program_rebates = 2600.00,
    'the bonus rebate under Sales is the program''s here too, by the same rule; Sales work is not';
  assert (q#>>'{689009,customer_pays}')::numeric = 2200.00 and jsonb_array_length(q#>'{689009,lines}') = 2, 'bundled, both accepted: one quote';
  assert (q#>>'{689011,customer_pays}')::numeric = 1500.00 and q#>>'{689012,bundled_with}' = '689011', 'bundled, open: each on its own, and said';
  assert q#>>'{689020,original_missing}' = '689999' and q#>>'{689001,original_missing}' is null, 'a change order whose original Koala does not have says so';
  -- Asked for by Id: the quote a change order is part of, whatever its date.
  assert pg_temp.ids(pg_temp.quotes(o, array[689004, 689040])) = '689002,689040', 'asked for by Id';
  -- The owner's choice on Rebate programs moves it, as it moves a job's revenue.
  update app_settings set value = jsonb_set(value, '{parts}', '{"r-30 rebate": "own"}') where key = 'rebate_revenue';
  assert (pg_temp.quotes(o)#>>'{689002,program_pays}')::numeric = r.program_rebates - 1100, 'the owner''s choice for a part holds here';
  update app_settings set value = jsonb_set(value, '{parts}', '{}') where key = 'rebate_revenue';
  -- Pages, and how many there are in all.
  perform pg_temp.as_user(o);
  v := quote_check_read(current_date - 90, current_date, 1, 1);
  assert jsonb_array_length(v->'quotes') = 1 and (v->>'total')::int >= 6, 'a page of one, and how many there are';
end $$;

-- 4. What the owner types.
do $$
declare o text := current_setting('px.owner'); q jsonb;
begin
  assert pg_temp.try(o, 'update quote_check_settings set crew_hourly = 32, keep_share = 0.45') = '1', 'the owner changes the settings';
  assert pg_temp.try(o, 'insert into quote_check_lines (proposal_id, line_key, words_hash, size, unit, added_r) values (689009, ''id:770000'', md5(''x''), 900, ''sqft'', 30)') = '1', 'types a size';
  assert pg_temp.try(o, 'insert into quote_check_quotes (id, note, left_out, reason) values (689011, ''Ask about this one'', true, ''A test quote'')') = '1', 'leaves a quote out';
  assert pg_temp.try(o, 'insert into quote_check_quotes (id, left_out) values (689012, true)') = '23514', 'a quote left out needs a reason';
  assert pg_temp.try(o, 'update quote_check_settings set keep_share = 1') = '23514' and pg_temp.try(o, 'update quote_check_settings set crew_hourly = 0') = '23514', 'numbers out of range are refused';
  assert pg_temp.try(o, 'insert into quote_check_settings (id) values (''two'')') = '42501' and pg_temp.try(o, 'delete from quote_check_settings') = '42501', 'one row of settings, always';
  q := pg_temp.quotes(o);
  assert q#>'{689009,corrections}' @> '[{"proposal_id": 689009, "line_key": "id:770000", "size": 900, "unit": "sqft", "added_r": 30}]', 'the size comes with its quote';
  assert q#>>'{689011,review,note}' = 'Ask about this one' and (q#>>'{689011,review,left_out}')::boolean, 'and so does the note';
  assert (select bool_and(x.by::text = o) from (select updated_by as by from quote_check_settings union all select updated_by from quote_check_lines union all select updated_by from quote_check_quotes) x), 'who typed it';
  assert (select count(distinct table_name) from audit_log where table_name like 'quote_check%' and actor_id::text = o) = 3, 'all three are audited';
end $$;

-- A quote the owner left out, then bundled into another by ServiceMinder: what the owner said of it
-- comes with the quote it is now part of. (Changed and put back in one step, so nothing else moves.)
do $$
declare o text := current_setting('px.owner'); q jsonb;
begin
  begin
    update serviceminder_proposals set accepted_on = current_date where id in (689011, 689012);
    assert pg_temp.try(o, 'insert into quote_check_quotes (id, note, left_out, reason) values (689012, ''my note'', true, ''why'')') = '1', 'the owner leaves the second one out';
    q := pg_temp.quotes(o);
    assert not q ? '689012' and (q#>>'{689011,customer_pays}')::numeric = 2200.00, 'joined: one quote now';
    assert q#>'{689011,members}' @> '[{"id": 689012, "via": "bundled", "review": {"note": "my note", "left_out": true, "reason": "why"}}]',
      'what the owner said of the joined quote is not lost: ' || (q#>>'{689011,members}');
    assert q#>'{689002,members,0,review}' = 'null', 'a part the owner said nothing of says nothing';
    raise exception using errcode = 'P0777';
  exception when sqlstate 'P0777' then null;
  end;
end $$;

-- Proposals that name each other, all accepted: one quote on the lowest Id, whatever the loop is made
-- of, with everything that hangs on it. Never a sale that is on no quote. (Put back in one step.)
do $$
declare o text := current_setting('px.owner'); q jsonb;
begin
  begin
    update serviceminder_proposals set accepted_on = current_date, bundle_with = case id when 689011 then 689012 else 689011 end where id in (689011, 689012);
    q := pg_temp.quotes(o);
    assert q ? '689011' and not q ? '689012' and (q#>>'{689011,customer_pays}')::numeric = 2200.00, 'two bundled with each other: one quote: ' || pg_temp.ids(q);
    assert (q#>'{689011,members}') @> '[{"id": 689012, "via": "bundled", "counted": true}]' and jsonb_array_length(q#>'{689011,members}') = 1 and q#>>'{689011,bundled_with}' is null,
      'the other one is part of it, and nothing says it is checked on its own';
    assert pg_temp.ids(pg_temp.quotes(o, array[689012])) = '689011', 'asked for by the other Id: the same quote';
    -- A loop of three, one of them through a change order, and one more bundled with a part of it.
    update serviceminder_proposals set bundle_with = 689009 where id = 689012;
    update serviceminder_proposals set change_order_for = 689011 where id = 689009;
    q := pg_temp.quotes(o);
    assert q ? '689009' and not q ?| array['689010', '689011', '689012'] and (q#>>'{689009,customer_pays}')::numeric = 4400.00 and jsonb_array_length(q#>'{689009,members}') = 3,
      'a loop of three and what hangs on it: one quote: ' || pg_temp.ids(q);
    assert q#>>'{689009,original_missing}' is null, 'Koala has the quote it changes, so it is not said to be missing';
    raise exception using errcode = 'P0777';
  exception when sqlstate 'P0777' then null;
  end;
  -- Nine that name one another in a ring, more than are followed up: each is still on some quote.
  begin
    insert into serviceminder_proposals select (jsonb_populate_record(p, jsonb_build_object('id', 689100 + i, 'accepted_on', current_date, 'bundle_with', 689100 + i % 9 + 1))).*
      from serviceminder_proposals p, generate_series(1, 9) i where p.id = 689011;
    q := pg_temp.quotes(o);
    assert (select count(*) from (select k from jsonb_object_keys(q) k where k like '6891%' union select m->>'id' from jsonb_each(q) e, jsonb_array_elements(e.value->'members') m where m->>'id' like '6891%') x) = 9,
      'a long ring loses none: ' || pg_temp.ids(q);
    raise exception using errcode = 'P0777';
  exception when sqlstate 'P0777' then null;
  end;
end $$;

-- Work a change order takes off under another part name, or under Sales, reads as the business's own money
-- ("own"), flagged as a change order's: lib/quoteCheck/check.ts matches it to the work it takes off
-- (check.test.ts, "work a change order takes off under another name"). (Put back in one step.)
do $$
declare o text := current_setting('px.owner'); q jsonb;
begin
  begin
    perform pg_temp.apply(jsonb_build_array(
      pg_temp.pr(689050, 'QC-708', current_date - 3, jsonb_build_array(pg_temp.ln(0, 'Blown-In Insulation - Fiberglass', 2400.00, 'Adding R-30 to attic 1200SQFT'), pg_temp.ln(1, 'Closed Cell 2" LP', 2500.00, 'Crawl space walls 500SQFT'))),
      pg_temp.pr(689051, 'QC-708', current_date - 1, pg_temp.one('Fiberglass', -2400.00, 'Remove attic insulation from the job'), '{"change_order_for": 689050}'),
      pg_temp.pr(689052, 'QC-709', current_date - 3, pg_temp.one('Fiberglass', 2400.00, 'Adding R-30 to attic 1200SQFT')),
      pg_temp.pr(689053, 'QC-709', current_date - 1, pg_temp.one('Sales', -2400.00, 'Customer removed attic insulation 1200SQFT'), '{"change_order_for": 689052}')));
    q := pg_temp.quotes(o);
    assert (q#>'{689050,lines}') @> '[{"proposal_id": 689051, "reads": "own", "change_order": true}]' and (q#>>'{689050,customer_pays}')::numeric = 2500.00, 'another name for the part: ' || (q#>>'{689050,lines}');
    assert (q#>'{689052,lines}') @> '[{"proposal_id": 689053, "reads": "own", "change_order": true}]', 'under Sales: ' || (q#>>'{689052,lines}');
    raise exception using errcode = 'P0777';
  exception when sqlstate 'P0777' then null;
  end;
end $$;

-- A rebate a change order takes back can depend on another proposal of the same job (the office's "also
-- accepted" one) that Koala has not the lines of: what the program pays is then not known here either,
-- and the quote says which proposal it waits for. (Put back in one step.)
do $$
declare o text := current_setting('px.owner'); q jsonb;
begin
  begin
    update serviceminder_proposals set contact_id = 'QC-701' where id = 689009;
    perform pg_temp.use('QC01', 689001);
    perform pg_temp.use('QC01', 689009);
    update serviceminder_proposals set lines_read = false, total = null where id = 689009;
    perform pg_temp.as_user(o);
    assert (select r.revenue is null and r.program_rebates is null from serviceminder_job_revenue(array[pg_temp.job_of('QC01')]) r) is true, 'the job''s own revenue is not known';
    q := pg_temp.quotes(o);
    assert q#>>'{689001,waits_for}' = '689009' and q#>'{689001,program_pays}' = 'null', 'not known, never a figure: ' || coalesce(q#>>'{689001,program_pays}', '-') || ' / ' || coalesce(q#>>'{689001,waits_for}', '-');
    assert q#>'{689002,waits_for}' = 'null' and (q#>>'{689002,program_pays}')::numeric = 2600, 'the others are as they were';
    raise exception using errcode = 'P0777';
  exception when sqlstate 'P0777' then null;
  end;
end $$;

-- 1. Nobody else.
do $$
declare w text; t text;
begin
  foreach w in array array[current_setting('px.office'), current_setting('px.estim'), current_setting('px.crewa')] loop
    assert pg_temp.quotes(w) = '{}' and pg_temp.quotes(w, array[689001]) = '{}', 'no quote for ' || w;
    foreach t in array array['quote_check_settings', 'quote_check_lines', 'quote_check_quotes'] loop
      assert pg_temp.try(w, format('select * from %I', t)) = '0', w || ' reads nothing of ' || t;
    end loop;
    assert pg_temp.try(w, 'select * from audit_log where table_name like ''quote_check%''') = '0', w || ' reads none of it in the audit log';
    assert pg_temp.try(w, 'update quote_check_settings set crew_hourly = 1') = '0', w || ' changes no setting';
    assert pg_temp.try(w, 'update quote_check_quotes set left_out = false') = '0' and pg_temp.try(w, 'delete from quote_check_lines') = '0', w || ' changes nothing';
    assert pg_temp.try(w, 'insert into quote_check_quotes (id, note) values (689001, ''x'')') = '42501', w || ' adds nothing';
  end loop;
  foreach t in array array['quote_check_settings', 'quote_check_lines', 'quote_check_quotes'] loop
    assert not has_table_privilege('anon', t, 'select') and not has_table_privilege('anon', t, 'insert') and not has_table_privilege('authenticated', t, 'truncate')
       and (select relrowsecurity from pg_class where relname = t), 'the public has nothing on ' || t;
  end loop;
  assert not has_function_privilege('anon', 'quote_check_read(date, date, int, int, bigint[])', 'execute'), 'nor on the read';
  assert (select provolatile = 's' and 'jit=off' = any(proconfig) from pg_proc where proname = 'quote_check_read'), 'the read only reads, with jit off';
end $$;

-- 5. The migration again; nothing of ServiceMinder's or of Pricing moved.
create function pg_temp.kept() returns text language sql as $$
  select md5((select string_agg(s::text, '') from quote_check_settings s) || (select string_agg(l::text, '') from quote_check_lines l) || (select string_agg(x::text, '') from quote_check_quotes x)
             || (select count(*) from audit_log))
$$;
select set_config('px.kept', pg_temp.kept(), false) \gset
\ir ../../supabase/migrations/20261225000001_quote_check.sql
do $$
begin
  assert pg_temp.kept() = current_setting('px.kept'), 'the migration again changes nothing';
  assert pg_temp.sm() = current_setting('px.sm'), 'no proposal and no line changed';
  assert (select b.crews = (select md5(string_agg(c::text, '|' order by c.id)) from crews c) and b.materials = (select md5(string_agg(m::text, '|' order by m.id)) from materials m)
                 and b.settings = (select md5(string_agg(a::text, '|' order by a.key)) from app_settings a where a.key <> 'rebate_revenue')
            from px_before b), 'no crew cost, no material and no setting changed';
end $$;
-- Never fewer than 7,500 proposals, 2,000 of them change orders (9l leaves 5,000 when the whole suite runs).
insert into serviceminder_proposals
select (jsonb_populate_record(p, jsonb_build_object('id', 6000000 + i, 'contact_id', 'QCS-' || i, 'proposal_date', current_date - i % 80))).*
  from serviceminder_proposals p, generate_series(1, greatest(0, 5500 - (select count(*)::int from serviceminder_proposals))) i where p.id = 689011;
insert into serviceminder_proposals
select (jsonb_populate_record(p, jsonb_build_object('id', 6500000 + i, 'contact_id', 'QCT-' || i, 'proposal_date', current_date - i % 80, 'change_order_for', case when i > 2000 then 6500000 + i - 2000 end))).*
  from serviceminder_proposals p, generate_series(1, 4000) i where p.id = 689011;
insert into serviceminder_proposal_lines
select (jsonb_populate_record(l, jsonb_build_object('proposal_id', p.id))).* from serviceminder_proposal_lines l, serviceminder_proposals p where l.proposal_id = 689011 and p.id > 6000000;
analyze serviceminder_proposals;
analyze serviceminder_proposal_lines;
do $$
declare t0 timestamptz; took interval; v jsonb;
begin
  perform pg_temp.as_user(current_setting('px.owner'));
  set local role authenticated;
  t0 := clock_timestamp();
  v := quote_check_read(current_date - 1000, current_date, 1000, 0);
  took := clock_timestamp() - t0;
  reset role;
  raise notice 'a page of % of % quotes: %', jsonb_array_length(v->'quotes'), v->>'total', took;
  assert jsonb_array_length(v->'quotes') = 1000 and took < interval '3 seconds', 'a page of 1,000 of 5,000 quotes reads quickly: ' || took;
end $$;
-- One quote reads as quickly as it opens, with little memory for a sort or a hash too.
set work_mem = '2184kB';
do $$
declare t0 timestamptz; took interval; v jsonb;
begin
  perform pg_temp.as_user(current_setting('px.owner'));
  set local role authenticated;
  t0 := clock_timestamp();
  v := quote_check_read(null, null, 1000, 0, array[6502001, 6500007]::bigint[]);
  took := clock_timestamp() - t0;
  reset role;
  raise notice 'two quotes asked for by Id of % proposals: %', (select count(*) from serviceminder_proposals), took;
  assert (select string_agg(q->>'id', ',' order by q->>'id') from jsonb_array_elements(v->'quotes') q) = '6500001,6500007', 'a change order gives its quote: ' || (v->>'total');
  assert took < interval '1 second', 'one quote reads quickly, however many there are: ' || took;
end $$;
reset work_mem;

delete from serviceminder_proposals where id > 6000000;
delete from quote_check_lines;
delete from quote_check_quotes;
update quote_check_settings set crew_hourly = 30, keep_share = 0.40;
delete from app_settings where key = 'schedule.source';
\echo '  ok'

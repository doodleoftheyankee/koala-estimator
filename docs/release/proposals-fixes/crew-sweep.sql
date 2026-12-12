-- The crew leak sweep: everything a crew member can read or call, and whether any of it carries
-- Koala's own costs, margins, crew pay or the price approvals. Local only, on a copy with made-up data
-- (never production: it signs in as a person). Read only: it runs inside a transaction it rolls back.
--
-- Usage (a superuser, after every migration and the SQL tests, which leave made-up jobs, quotes with
-- their costs, actuals, price approvals and proposals in the database):
--   psql "$URL" -v crew=<profile id of a crew member> -f docs/release/proposals-fixes/crew-sweep.sql
--
-- First list, one row per table or view the crew member may select from (as Supabase's signed-in
-- role, with that person's sign-in): how many rows they read, and
--   internal  every column named for a cost, margin, pay, profit, markup, overhead, revenue,
--             commission or Koala's own model, and how many of the rows read have a value in it;
--   json      how many rows read hold such a key inside a json column (a rebate program's
--             cost_cap_pct, the share of the price a rebate pays at most, is the program's rule);
--   prices    every column named for a price, a total, an amount, a rebate, tax or items, and how many
--             rows read have a value in it (the customer's prices: only the two crew price views).
-- A table or view whose rows are all hidden from the crew reads 0 rows. Second list, one row per
-- function the crew member may call (not a trigger's): whether it runs with its owner's rights (security definer: it
-- can read past row security, so what it gives back is checked in release-notes.txt) and what it
-- returns.
\set ON_ERROR_STOP 1
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', :'crew', true) is not null as signed_in \gset
\pset footer off
\echo 'Tables and views a crew member may read'
with rel as (
  select c.oid, c.relname, c.relkind, c.relrowsecurity
    from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm')
     and has_any_column_privilege(c.oid, 'select')
     and not exists (select 1 from pg_depend d where d.objid = c.oid and d.deptype = 'e')
     -- The SQL tests' own scratch tables (no migration makes them).
     and c.relname not in ('test_payload', 'p2_payload', 'p2_rows', 'flow_payload')
),
col as (
  select r.oid, a.attname, a.atttypid
    from rel r join pg_attribute a on a.attrelid = r.oid and a.attnum > 0 and not a.attisdropped
   where has_column_privilege(r.oid, a.attnum, 'select')
),
cnt as (
  select r.oid, (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from public.%I', r.relname), false, true, '')))[1]::text::bigint as n
    from rel r
),
internal as (
  select c.oid, string_agg(c.attname || '=' || (xpath('/row/n/text()', query_to_xml(format('select count(%I) as n from public.%I', c.attname, r.relname), false, true, '')))[1]::text,
                           ' ' order by c.attname) as cols
    from col c join rel r on r.oid = c.oid
   where c.attname ~ '(^|_)(cost|costs|margin|loaded|wage|wages|hourly|pay|profit|markup|overhead|revenue|snapshot|commission)(_|$)|^sold_total$|^model_'
   group by c.oid
),
json as (
  select c.oid, sum((xpath('/row/n/text()', query_to_xml(format(
           $q$select count(*) as n from public.%I where regexp_replace(%I::text, '"cost_cap_pct"', '', 'g')
                ~* '"[a-z_]*(cost|margin|loaded|wage|hourly|profit|markup|overhead|revenue)[a-z_]*"\s*:\s*[-0-9"\[{tf]'$q$,
           r.relname, c.attname), false, true, '')))[1]::text::bigint) as n
    from col c join rel r on r.oid = c.oid
   where c.atttypid in ('json'::regtype, 'jsonb'::regtype)
   group by c.oid
),
priced as (
  select c.oid, string_agg(c.attname || '=' || (xpath('/row/n/text()', query_to_xml(format('select count(%I) as n from public.%I', c.attname, r.relname), false, true, '')))[1]::text,
                           ' ' order by c.attname) as cols
    from col c join rel r on r.oid = c.oid
   where c.attname ~ '(^|_)(price|prices|total|amount|rebate|tax|items)(_|$)'
   group by c.oid
)
select r.relname as relation,
       case r.relkind when 'v' then 'view' when 'm' then 'view' else 'table' end ||
         case when r.relkind in ('r', 'p') and r.relrowsecurity then ', row security' when r.relkind in ('r', 'p') then ', NO ROW SECURITY' else '' end as kind,
       n.n as rows_read,
       coalesce(i.cols, '') as internal,
       coalesce(j.n, 0) as json,
       coalesce(p.cols, '') as prices
  from rel r join cnt n on n.oid = r.oid
  left join internal i on i.oid = r.oid
  left join json j on j.oid = r.oid
  left join priced p on p.oid = r.oid
 order by r.relname collate "C";

\echo 'Functions a crew member may call'
select p.oid::regprocedure::text as function,
       case when p.prosecdef then 'security definer' else 'invoker' end as runs_as,
       pg_get_function_result(p.oid) as returns
  from pg_proc p
 where p.pronamespace = 'public'::regnamespace and p.prokind in ('f', 'p')
   and has_function_privilege(p.oid, 'execute')
   -- A trigger's function is never called by a person.
   and p.prorettype <> 'trigger'::regtype
   and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
 order by p.prosecdef desc, p.oid::regprocedure::text collate "C";
rollback;

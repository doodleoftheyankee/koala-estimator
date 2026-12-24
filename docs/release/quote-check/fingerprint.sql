-- Fingerprint of Koala's database, for the release of
-- supabase/migrations/20261225000001_quote_check.sql.
-- Read only: one SELECT, it writes nothing. Run it in Supabase (SQL Editor) right before the migration
-- and again right after it, and keep both results (release-notes.txt, steps 1 and 4). It shows counts
-- and md5s only, never a row.
--
-- What it gives, one row each:
--   schema | everything this release leaves as it is   the count and md5 of every function, view,
--          column, constraint, index, trigger, policy, row-security switch and grant in public that
--          this release does not add (an extension's own functions left out). The SAME before and after.
--   schema | <each thing this release adds>   none before; its definition's md5 after.
--          These are the only lines that change.
--   rows   | all tables, rows | <each table>   row counts and an md5 of every row. The SAME before and
--          after, unless someone used Koala in between (then only the tables they used may differ).
--          Quote check's own three tables and the audit lines about its settings row are left out.
with ext as (
  select d.objid from pg_depend d where d.deptype = 'e'
),
added_fn(name) as (
  values ('quote_check_read(date,date,integer,integer,bigint[])'), ('tg_quote_check_touch()')
),
added_rel(name) as (
  values ('quote_check_settings'), ('quote_check_lines'), ('quote_check_quotes')
),
rel as (
  select c.oid, c.relname, c.relkind from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm') and c.oid not in (select objid from ext)
),
obj as (
  select 'function' as kind, p.oid::regprocedure::text as own, p.oid::regprocedure::text as name, md5(pg_get_functiondef(p.oid)) as def
    from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind in ('f', 'p') and p.oid not in (select objid from ext)
  union all
  select 'function grant', p.oid::regprocedure::text, p.oid::regprocedure::text,
         coalesce(array_to_string(array(select regexp_replace(x::text, '/.*$', '') from unnest(p.proacl) x
                                         where x::text ~ '^(anon|authenticated|service_role)?=' order by 1), ','), '')
    from pg_proc p where p.pronamespace = 'public'::regnamespace and p.oid not in (select objid from ext)
  union all
  select 'view', r.relname, r.relname, md5(pg_get_viewdef(r.oid)) from rel r where r.relkind in ('v', 'm')
  union all
  select 'column', r.relname, r.relname || '.' || a.attname,
         md5(concat_ws('|', a.attnum, format_type(a.atttypid, a.atttypmod), a.attnotnull, pg_get_expr(d.adbin, d.adrelid)))
    from rel r join pg_attribute a on a.attrelid = r.oid and a.attnum > 0 and not a.attisdropped
    left join pg_attrdef d on d.adrelid = r.oid and d.adnum = a.attnum
  union all
  select 'column grant', r.relname, r.relname || '.' || a.attname,
         array_to_string(array(select regexp_replace(x::text, '/.*$', '') from unnest(a.attacl) x
                                where x::text ~ '^(anon|authenticated|service_role)?=' order by 1), ',')
    from rel r join pg_attribute a on a.attrelid = r.oid and a.attnum > 0 and not a.attisdropped and a.attacl is not null
  union all
  select 'grant', r.relname, r.relname,
         coalesce(array_to_string(array(select regexp_replace(x::text, '/.*$', '') from unnest(c.relacl) x
                                         where x::text ~ '^(anon|authenticated|service_role)?=' order by 1), ','), '')
    from rel r join pg_class c on c.oid = r.oid
  union all
  select 'row security', r.relname, r.relname, c.relrowsecurity::text || ',' || c.relforcerowsecurity::text
    from rel r join pg_class c on c.oid = r.oid where r.relkind in ('r', 'p')
  union all
  select 'constraint', conrelid::regclass::text, conrelid::regclass::text || '.' || conname, md5(pg_get_constraintdef(oid))
    from pg_constraint where connamespace = 'public'::regnamespace
  union all
  select 'index', tablename, indexname, md5(indexdef) from pg_indexes where schemaname = 'public'
  union all
  select 'trigger', tgrelid::regclass::text, tgrelid::regclass::text || '.' || tgname, md5(pg_get_triggerdef(oid))
    from pg_trigger where not tgisinternal and tgrelid in (select oid from rel)
  union all
  select 'policy', tablename, tablename || '.' || policyname, md5(concat_ws('|', permissive, roles::text, cmd, qual, with_check))
    from pg_policies where schemaname = 'public'
),
kept as (
  select * from obj o where o.own not in (select name from added_fn) and o.own not in (select name from added_rel)
),
counted as (
  select r.relname,
         (xpath('/row/n/text()', x))[1]::text as n,
         (xpath('/row/m/text()', x))[1]::text as m
    from rel r
    cross join lateral query_to_xml(format(
      $q$select count(*) as n, md5(coalesce(string_agg(r, '' order by r), '')) as m
           from (select md5(to_jsonb(t)::text) as r from public.%I t
                  where %L <> 'audit_log' or to_jsonb(t) ->> 'table_name' is distinct from 'quote_check_settings') s$q$, r.relname, r.relname), false, true, '') x
   where r.relkind in ('r', 'p') and r.relname not in (select name from added_rel)
)
select section, item, value from (
  select 1 as o, 'schema' as section, 'everything this release leaves as it is' as item,
         count(*) || ' objects, md5 ' || md5(string_agg(kind || ' ' || name || '=' || coalesce(def, ''), ',' order by kind collate "C", name collate "C")) as value
    from kept
  union all
  select 2, 'schema', 'function ' || f.name,
         coalesce((select 'definition md5 ' || o.def from obj o where o.kind = 'function' and o.name = f.name)
                  || '; grants ' || (select o.def from obj o where o.kind = 'function grant' and o.name = f.name), 'none')
    from added_fn f
  union all
  select 3, 'schema', 'table ' || t.name || ' (columns, rules, triggers, indexes and grants)',
         coalesce((select count(*) || ' objects, md5 ' || md5(string_agg(o.kind || ' ' || o.name || '=' || coalesce(o.def, ''), ',' order by o.kind collate "C", o.name collate "C"))
                     from obj o where o.own = t.name having count(*) > 0), 'none')
    from added_rel t
  union all
  select 6, 'rows', 'all tables', count(*) || ' tables, ' || sum(n::bigint) || ' rows, md5 ' || md5(string_agg(relname || '=' || n || ':' || m, ',' order by relname collate "C"))
    from counted
  union all
  select 7, 'rows', relname, n || ' rows, md5 ' || m from counted
) z
order by o, item collate "C";

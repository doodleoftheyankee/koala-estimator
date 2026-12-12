-- Fingerprint of Koala's database, for the release of
-- supabase/migrations/20261210000001_serviceminder_proposals_fixes.sql.
-- Read only: one SELECT, it writes nothing. Run it in Supabase (SQL Editor) right before the migration
-- and again right after it, and keep both results (release-notes.txt, steps 1 and 4).
--
-- What it gives, one row each:
--   schema | everything this release leaves as it is   the count and md5 of every function, view,
--          column, constraint, index, trigger, policy, row-security switch and grant in public that
--          this release does not change (an extension's own functions left out). Must be the SAME
--          before and after.
--   schema | <each thing this release changes>   its columns, its definition's md5 or its grants.
--          These are the only lines that change (release-notes.txt says to what).
--   rows   | all tables   how many tables and rows there are, and an md5 of every row of every table.
--          Must be the SAME before and after, unless someone used Koala in between (then compare the
--          rows lines table by table: only what they did may differ; the migration writes no row).
--   rows   | <each table>   its row count and the md5 of its rows (order does not matter). The two
--          columns the release adds to serviceminder_job_choices are left out, so a row the release
--          leaves alone reads the same.
with ext as (
  select d.objid from pg_depend d where d.deptype = 'e'
),
changed_view(name) as (
  values ('serviceminder_job_overruled'), ('serviceminder_job_tree'), ('serviceminder_job_listed'), ('serviceminder_job_offers'),
         ('serviceminder_job_summary'), ('crew_serviceminder_scope_view'), ('crew_signed_quote_view')
),
changed_fn(name) as (
  values ('serviceminder_office_choose(uuid,bigint)'), ('serviceminder_proposals_finish(uuid,jsonb)')
),
changed_grant(name) as (
  values ('crew_actuals_view'), ('crew_job_view'), ('crew_signed_quote_view'), ('serviceminder_job_overruled')
),
rel as (
  select c.oid, c.relname, c.relkind from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm') and c.oid not in (select objid from ext)
),
obj as (
  select 'function' as kind, p.oid::regprocedure::text as name, md5(pg_get_functiondef(p.oid)) as def
    from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind in ('f', 'p') and p.oid not in (select objid from ext)
  union all
  select 'function grant', p.oid::regprocedure::text,
         coalesce(array_to_string(array(select regexp_replace(x::text, '/.*$', '') from unnest(p.proacl) x
                                         where x::text ~ '^(anon|authenticated|service_role)?=' order by 1), ','), '')
    from pg_proc p where p.pronamespace = 'public'::regnamespace and p.oid not in (select objid from ext)
  union all
  select 'view', r.relname, md5(pg_get_viewdef(r.oid)) from rel r where r.relkind in ('v', 'm')
  union all
  select 'column', r.relname || '.' || a.attname,
         md5(concat_ws('|', a.attnum, format_type(a.atttypid, a.atttypmod), a.attnotnull, pg_get_expr(d.adbin, d.adrelid)))
    from rel r join pg_attribute a on a.attrelid = r.oid and a.attnum > 0 and not a.attisdropped
    left join pg_attrdef d on d.adrelid = r.oid and d.adnum = a.attnum
  union all
  select 'column grant', r.relname || '.' || a.attname,
         array_to_string(array(select regexp_replace(x::text, '/.*$', '') from unnest(a.attacl) x
                                where x::text ~ '^(anon|authenticated|service_role)?=' order by 1), ',')
    from rel r join pg_attribute a on a.attrelid = r.oid and a.attnum > 0 and not a.attisdropped and a.attacl is not null
  union all
  select 'grant', r.relname,
         coalesce(array_to_string(array(select regexp_replace(x::text, '/.*$', '') from unnest(c.relacl) x
                                         where x::text ~ '^(anon|authenticated|service_role)?=' order by 1), ','), '')
    from rel r join pg_class c on c.oid = r.oid
  union all
  select 'row security', r.relname, c.relrowsecurity::text || ',' || c.relforcerowsecurity::text
    from rel r join pg_class c on c.oid = r.oid where r.relkind in ('r', 'p')
  union all
  select 'constraint', conrelid::regclass::text || '.' || conname, md5(pg_get_constraintdef(oid))
    from pg_constraint where connamespace = 'public'::regnamespace
  union all
  select 'index', indexname, md5(indexdef) from pg_indexes where schemaname = 'public'
  union all
  select 'trigger', tgrelid::regclass::text || '.' || tgname, md5(pg_get_triggerdef(oid))
    from pg_trigger where not tgisinternal and tgrelid in (select oid from rel)
  union all
  select 'policy', tablename || '.' || policyname, md5(concat_ws('|', permissive, roles::text, cmd, qual, with_check))
    from pg_policies where schemaname = 'public'
),
kept as (
  select * from obj o
   where not (o.kind = 'view' and o.name in (select name from changed_view))
     and not (o.kind in ('column', 'column grant') and split_part(o.name, '.', 1) in (select name from changed_view))
     and not (o.kind in ('column', 'column grant') and o.name in ('serviceminder_job_choices.unknown_bookings', 'serviceminder_job_choices.settled_at'))
     and not (o.kind = 'function' and o.name in (select name from changed_fn))
     and not (o.kind = 'grant' and o.name in (select name from changed_grant))
),
counted as (
  select r.relname,
         (xpath('/row/n/text()', x))[1]::text as n,
         (xpath('/row/m/text()', x))[1]::text as m
    from rel r
    cross join lateral query_to_xml(format(
      $q$select count(*) as n, md5(coalesce(string_agg(r, '' order by r), '')) as m
           from (select md5((to_jsonb(t) - 'unknown_bookings' - 'settled_at')::text) as r from public.%I t) s$q$, r.relname), false, true, '') x
   where r.relkind in ('r', 'p')
)
select section, item, value from (
  select 1 as o, 'schema' as section, 'everything this release leaves as it is' as item,
         count(*) || ' objects, md5 ' || md5(string_agg(kind || ' ' || name || '=' || coalesce(def, ''), ',' order by kind collate "C", name collate "C")) as value
    from kept
  union all
  select 2, 'schema', 'view ' || v.name,
         coalesce((select 'columns ' || string_agg(a.attname, ',' order by a.attnum) || '; definition md5 ' || md5(pg_get_viewdef(r.oid))
                     from rel r join pg_attribute a on a.attrelid = r.oid and a.attnum > 0 and not a.attisdropped
                    where r.relname = v.name group by r.oid), 'none')
    from changed_view v
  union all
  select 3, 'schema', 'function ' || f.name, coalesce((select 'definition md5 ' || o.def from obj o where o.kind = 'function' and o.name = f.name), 'none')
    from changed_fn f
  union all
  select 4, 'schema', 'columns of serviceminder_job_choices',
         (select string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod), ', ' order by a.attnum)
            from pg_attribute a where a.attrelid = 'public.serviceminder_job_choices'::regclass and a.attnum > 0 and not a.attisdropped)
  union all
  select 5, 'schema', 'grants on ' || g.name, coalesce((select nullif(o.def, '') from obj o where o.kind = 'grant' and o.name = g.name), 'none')
    from changed_grant g
  union all
  select 6, 'rows', 'all tables', count(*) || ' tables, ' || sum(n::bigint) || ' rows, md5 ' || md5(string_agg(relname || '=' || n || ':' || m, ',' order by relname collate "C"))
    from counted
  union all
  select 7, 'rows', relname, n || ' rows, md5 ' || m from counted
) z
order by o, item collate "C";

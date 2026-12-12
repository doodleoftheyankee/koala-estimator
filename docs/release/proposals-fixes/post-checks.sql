-- Checks after supabase/migrations/20261210000001_serviceminder_proposals_fixes.sql is applied.
-- Read only: one SELECT, it writes nothing. Run it in Supabase (SQL Editor) right after the last part
-- (release-notes.txt, step 3). Every line must say ok. A line that says FAIL: stop, do not merge the
-- code, and send the result to whoever runs the release.
with
-- What a crew reads with prices (the owner's decision, Dec 2026): the first columns of the scope view
-- are the ones the app from before reads; the rest are appended.
scope_cols(expected) as (values (
  'job_id,proposal_id,sort,line_no,part,quantity,description,taken_off,changed,kind,item,words,unit_price,line_total,title,'
  || 'service_name,service_price,tax,total,counted_here,counted_on_day,job_counted,total_office_only,discount')),
quote_cols(expected) as (values ('job_id,signed_tier,label,items,price')),
cols as (
  select c.relname, string_agg(a.attname, ',' order by a.attnum) as names
    from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
   where c.relnamespace = 'public'::regnamespace and c.relname in ('crew_serviceminder_scope_view', 'crew_signed_quote_view')
   group by c.relname
),
ext as (select d.objid from pg_depend d where d.deptype = 'e'),
-- The crew leak sweep's lists (release-notes.txt, "Crew leak sweep"), taken on a copy built from the
-- same migrations: what signed-in users (a crew member among them) may read or call (the functions
-- listed with ';' between them). The database's own lists must be these: then everything a crew can
-- reach here was swept.
swept_rel(name) as (select unnest(string_to_array(
  'access_levels,app_settings,appointment_hidden_parts,appointment_imports,appointment_people,'
  || 'appointment_service_kinds,appointment_sync_state,appointments,audit_log,blower_door_tests,'
  || 'code_requirements,coefficient_changes,coefficient_sets,coefficients,crew_actuals_view,'
  || 'crew_appointment_view,crew_availability,crew_booked_job_view,crew_job_view,crew_members,'
  || 'crew_serviceminder_scope_view,crew_signed_quote_view,crews,customers,deviation_flags,estimate_areas,'
  || 'estimate_lines,estimate_options,estimate_rebates,estimates,followup_enrollments,followup_sequences,'
  || 'followup_steps,followup_variant_stats,job_actuals,job_bookings,job_types,jobs,labor_roles,'
  || 'lead_score_models,lead_sources,leads,learning_runs,materials,messages,opt_outs,photo_analyses,'
  || 'photo_corrections,photos,price_approvals,products,profiles,properties,quote_events,quotes,'
  || 'rebate_programs,roof_lookups,serviceminder_job_listed,serviceminder_job_offers,'
  || 'serviceminder_job_summary,serviceminder_proposal_lines,serviceminder_proposal_sync,'
  || 'serviceminder_proposal_urls,serviceminder_proposals,sync_mutations,tier_templates,weekly_reports,'
  || 'win_models', ','))),
swept_internal(name) as (select unnest(string_to_array(
  'blower_door_tests.air_sealing_cost,crews.blended_hourly_cost,deviation_flags.model_value,'
  || 'estimate_lines.cost,estimate_lines.model_cost,estimate_lines.model_hours,estimate_lines.model_qty,'
  || 'estimate_lines.unit_cost,estimate_options.direct_cost,estimate_options.loaded_cost,'
  || 'estimate_options.margin_pct,estimate_options.model_price,estimates.model_total_price,'
  || 'estimates.pricing_snapshot,estimates.pricing_snapshot_hash,job_actuals.actual_labor_cost,'
  || 'job_actuals.actual_material_cost,job_actuals.actual_other_cost,jobs.revenue,labor_roles.hourly_cost,'
  || 'lead_sources.cost_per_lead,materials.cost_per_unit,photo_analyses.cost_usd,'
  || 'price_approvals.loaded_cost,price_approvals.model_price,quotes.snapshot,'
  || 'serviceminder_job_summary.sold_total', ','))),
swept_definer(name) as (select unnest(string_to_array(
  'appointment_sync_set_auto(boolean);auth_role();blower_door_context(uuid,uuid);'
  || 'booking_after_work(uuid,appointments);can_edit_estimate(uuid);can_record_blower_door(uuid,uuid);'
  || 'can_see_blower_door(uuid,uuid);crew_set_job_status(uuid,job_status);estimator_can_see_customer(uuid);'
  || 'has_role(user_role[]);import_appointments(jsonb,jsonb);is_crew_job(uuid);job_actuals_locked(uuid);'
  || 'link_appointment_estimate(uuid,uuid);link_job_quote(uuid,uuid);log_event(text,text,text,jsonb);'
  || 'may_manage_coefficients();promote_coefficient_set(uuid,text);reject_coefficient_set(uuid,text);'
  || 'rollback_coefficient_set(uuid,text);schedule_follows_serviceminder();serviceminder_disconnect();'
  || 'serviceminder_estimator_contact(text);serviceminder_links_read();'
  || 'serviceminder_office_choose(uuid,bigint);serviceminder_office_remove(uuid,uuid);'
  || 'serviceminder_save_connection(text,text,text);serviceminder_updates_read();'
  || 'split_job_booking(uuid,uuid);sync_blower_door_test(uuid,jsonb);sync_job_actuals(uuid,uuid,jsonb);'
  || 'unlink_job_quote(uuid)', ';'))),
rel as (
  select c.oid, c.relname, c.relkind, c.relrowsecurity from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm') and c.oid not in (select objid from ext)
),
readable as (
  select r.relname from rel r where has_any_column_privilege('authenticated', r.oid, 'select')
),
internal as (
  select r.relname || '.' || a.attname as name
    from rel r join pg_attribute a on a.attrelid = r.oid and a.attnum > 0 and not a.attisdropped
   where has_column_privilege('authenticated', r.oid, a.attnum, 'select')
     and a.attname ~ '(^|_)(cost|costs|margin|loaded|wage|wages|hourly|pay|profit|markup|overhead|revenue|snapshot|commission)(_|$)|^sold_total$|^model_'
),
definer as (
  select p.oid::regprocedure::text as name from pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.prokind in ('f', 'p') and p.prosecdef
     and p.prorettype <> 'trigger'::regtype and p.oid not in (select objid from ext)
     and has_function_privilege('authenticated', p.oid, 'execute')
),
diff(what, extra, missing) as (
  select 'relations', (select string_agg(relname, ',' order by relname collate "C") from readable where relname not in (select name from swept_rel)),
                      (select string_agg(name, ',' order by name collate "C") from swept_rel where name not in (select relname from readable))
  union all
  select 'internal', (select string_agg(name, ',' order by name collate "C") from internal where name not in (select name from swept_internal)),
                     (select string_agg(name, ',' order by name collate "C") from swept_internal where name not in (select name from internal))
  union all
  select 'definer', (select string_agg(name, ',' order by name collate "C") from definer where name not in (select name from swept_definer)),
                    (select string_agg(name, ',' order by name collate "C") from swept_definer where name not in (select name from definer))
),
checks(n, name, result, ok) as (
  select 1, 'the two new columns on the office''s choices',
         (select string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod) || case when a.attnotnull then ' not null' else '' end
                            || coalesce(' default ' || pg_get_expr(d.adbin, d.adrelid), ''), '; ' order by a.attname)
            from pg_attribute a left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
           where a.attrelid = 'public.serviceminder_job_choices'::regclass and a.attname in ('unknown_bookings', 'settled_at') and not a.attisdropped),
         null::boolean
  union all
  select 2, 'no choice made before the release is marked (unknown bookings, settled)',
         (select count(*)::text from serviceminder_job_choices where unknown_bookings <> '{}' or settled_at is not null), null
  union all
  select 3, 'no office choice is overruled yet',
         (select count(*)::text from serviceminder_job_overruled), null
  union all
  select 4, 'the crew''s scope view: its columns (the first ones as before, the prices appended)',
         coalesce((select names from cols where relname = 'crew_serviceminder_scope_view'), 'none'),
         (select names from cols where relname = 'crew_serviceminder_scope_view') = (select expected from scope_cols)
  union all
  select 5, 'the crew''s signed quote view: its columns',
         coalesce((select names from cols where relname = 'crew_signed_quote_view'), 'none'),
         (select names from cols where relname = 'crew_signed_quote_view') = (select expected from quote_cols)
  union all
  select 6, 'both crew price views are security barrier views',
         (select string_agg(c.relname || '=' || coalesce(array_to_string(c.reloptions, ' '), 'none'), ', ' order by c.relname)
            from pg_class c where c.relnamespace = 'public'::regnamespace and c.relname in ('crew_serviceminder_scope_view', 'crew_signed_quote_view')),
         (select count(*) = 2 from pg_class c where c.relnamespace = 'public'::regnamespace
             and c.relname in ('crew_serviceminder_scope_view', 'crew_signed_quote_view') and c.reloptions @> array['security_barrier=true'])
  union all
  select 7, 'the crew''s views: signed-in users only read them, the public nothing',
         (select string_agg(v || ': ' || case when has_table_privilege('authenticated', v, 'select') then 'signed-in read' else 'signed-in NO READ' end
                            || case when has_table_privilege('anon', v, 'select') then ', PUBLIC READS' else '' end, '; ' order by v)
            from unnest(array['crew_serviceminder_scope_view', 'crew_signed_quote_view', 'crew_job_view', 'crew_actuals_view']) v),
         (select bool_and(has_table_privilege('authenticated', v, 'select') and not has_table_privilege('anon', v, 'select'))
            from unnest(array['crew_serviceminder_scope_view', 'crew_signed_quote_view', 'crew_job_view', 'crew_actuals_view']) v)
  union all
  select 8, 'no view the public or signed-in users can write (insert, update, delete, truncate, references, trigger)',
         coalesce((select string_agg(c.relname || ' ' || r || ' ' || p, ', ' order by c.relname, r, p)
                     from pg_class c, unnest(array['anon', 'authenticated']) r, unnest(array['insert', 'update', 'delete', 'truncate', 'references', 'trigger']) p
                    where c.relnamespace = 'public'::regnamespace and c.relkind in ('v', 'm') and has_table_privilege(r, c.oid, p)), 'none'),
         null
  union all
  select 9, 'the crew price views have no column named for a cost, margin, pay or revenue',
         coalesce((select string_agg(c.relname || '.' || a.attname, ', ')
                     from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
                    where c.relnamespace = 'public'::regnamespace and c.relname in ('crew_serviceminder_scope_view', 'crew_signed_quote_view')
                      and a.attname ~ '(cost|margin|loaded|wage|hourly|pay|profit|markup|overhead|revenue|commission|snapshot)'), 'none'),
         null
  union all
  select 10, 'the signed quote view reads the customer''s document only, never Koala''s pricing beside it',
         case when pg_get_viewdef('public.crew_signed_quote_view'::regclass) ~ '''document''' then 'reads the document' else 'DOES NOT READ THE DOCUMENT' end
         || case when pg_get_viewdef('public.crew_signed_quote_view'::regclass) ~* '(cost|margin|loaded|labor|wage|profit|markup)'
                   or pg_get_viewdef('public.crew_signed_quote_view'::regclass) ~ 'snapshot -> ''options''' then ', AND KOALA''S PRICING' else '' end,
         pg_get_viewdef('public.crew_signed_quote_view'::regclass) ~ '''document'''
           and pg_get_viewdef('public.crew_signed_quote_view'::regclass) !~* '(cost|margin|loaded|labor|wage|profit|markup)'
           and pg_get_viewdef('public.crew_signed_quote_view'::regclass) !~ 'snapshot -> ''options'''
  union all
  select 11, 'the scope view reads no line''s raw data and leaves the internal lines out for crews',
         case when pg_get_viewdef('public.crew_serviceminder_scope_view'::regclass) ~ '\.raw\M' then 'READS RAW' else 'no raw' end
         || case when pg_get_viewdef('public.crew_serviceminder_scope_view'::regclass) ~ 'internal' then ', internal lines kept from crews' else ', NO INTERNAL RULE' end,
         pg_get_viewdef('public.crew_serviceminder_scope_view'::regclass) !~ '\.raw\M'
           and pg_get_viewdef('public.crew_serviceminder_scope_view'::regclass) ~ 'internal'
  union all
  select 12, 'every table signed-in users may read has row security',
         coalesce((select string_agg(r.relname, ', ' order by r.relname) from rel r
                    where r.relkind in ('r', 'p') and not r.relrowsecurity and has_any_column_privilege('authenticated', r.oid, 'select')), 'none'),
         null
  union all
  select 13, 'tables and views signed-in users may read: the swept list',
         (select count(*) || case when extra is null and missing is null then ', as swept' else '' end
                 || coalesce('; NOT SWEPT: ' || extra, '') || coalesce('; GONE: ' || missing, '') from readable, diff where what = 'relations' group by extra, missing),
         (select extra is null and missing is null from diff where what = 'relations')
  union all
  select 14, 'columns named for a cost, margin, pay or revenue signed-in users may read: the swept list (row security or the view keeps them from crews)',
         (select count(*) || case when extra is null and missing is null then ', as swept' else '' end
                 || coalesce('; NOT SWEPT: ' || extra, '') || coalesce('; GONE: ' || missing, '') from internal, diff where what = 'internal' group by extra, missing),
         (select extra is null and missing is null from diff where what = 'internal')
  union all
  select 15, 'functions signed-in users may call that run with their owner''s rights: the swept list',
         (select count(*) || case when extra is null and missing is null then ', as swept' else '' end
                 || coalesce('; NOT SWEPT: ' || extra, '') || coalesce('; GONE: ' || missing, '') from definer, diff where what = 'definer' group by extra, missing),
         (select extra is null and missing is null from diff where what = 'definer')
)
select n, name as "check", result,
       case when coalesce(ok, case n when 1 then result = 'settled_at timestamp with time zone; unknown_bookings uuid[] not null default ''{}''::uuid[]'
                                     when 2 then result = '0' when 3 then result = '0' else result = 'none' end) then 'ok' else 'FAIL' end as status
  from checks
 order by n;

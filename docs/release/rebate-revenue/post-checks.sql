-- Checks after supabase/migrations/20261223000001_rebate_revenue.sql is applied.
-- Read only: one SELECT, it writes nothing and shows counts and names of database objects, never a
-- customer. Run it in Supabase (SQL Editor) right after the last part (release-notes.txt, step 3).
-- Every line must say ok. A line that says FAIL: stop, do not merge the code, and send the result to
-- whoever runs the release. Lines 4 to 15 are the last release's checks, with this release's three
-- functions for the owner and the office on the list of line 15.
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
  || 'serviceminder_estimator_contact(text);serviceminder_job_revenue(uuid[]);serviceminder_links_read();'
  || 'serviceminder_office_choose(uuid,bigint);serviceminder_office_remove(uuid,uuid);'
  || 'serviceminder_rebate_lines(bigint[]);serviceminder_rebate_parts();'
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
fns(rebate_fn) as (select array[
  'public.serviceminder_part_key(text)', 'public.serviceminder_rebate_line_key(text,text)', 'public.serviceminder_take_off_words(text)',
  'public.serviceminder_says_rebate_back(text)', 'public.serviceminder_rebate_default(text)', 'public.serviceminder_rebate_line_reads(bigint[])',
  'public.serviceminder_rebate_lines(bigint[])', 'public.serviceminder_rebate_parts()', 'public.serviceminder_job_revenue(uuid[])']),
rev as materialized (
  select * from serviceminder_job_revenue((select array_agg(job_id) from serviceminder_job_summary))
),
sales as materialized (
  select r.reads_as, r.reads_as is not distinct from
           case when l.description ~* 'rebate' and l.description !~* '\mfees?\M' then 'program' else 'own' end as right_way
    from serviceminder_rebate_line_reads(null) r
    join serviceminder_proposal_lines l on l.proposal_id = r.proposal_id and l.line_no = r.line_no
    join serviceminder_proposals p on p.id = r.proposal_id
   where p.change_order_for is null and r.line_total < 0 and lower(btrim(l.part_name)) = 'sales'
),
checks(n, name, result, ok) as (
  select 1, 'the nine new functions: who may call them (the public none; the rule itself the server only)',
         (select count(*) || ' functions' from pg_proc f where f.oid = any (array(select to_regprocedure(n)::oid from unnest(rebate_fn) n))),
         (select bool_and(to_regprocedure(n) is not null and not has_function_privilege('anon', to_regprocedure(n), 'execute')
                          and has_function_privilege('service_role', to_regprocedure(n), 'execute')
                          and has_function_privilege('authenticated', to_regprocedure(n), 'execute') = (n not like '%line_reads%')) from unnest(rebate_fn) n)
    from fns
  union all
  select 2, 'the setting is there: who pays the rebates, and no choice of the owner''s yet',
         coalesce((select value::text from app_settings where key = 'rebate_revenue'), 'none'),
         (select value = '{"payer": "Energize Delaware", "parts": {}}'::jsonb from app_settings where key = 'rebate_revenue')
  union all
  select 3, 'only the owner and the office read that setting (a restrictive policy, for reading only)',
         (select permissive || ' ' || cmd from pg_policies where schemaname = 'public' and tablename = 'app_settings' and policyname = 'app_settings_rebate_revenue_read'),
         (select permissive = 'RESTRICTIVE' and cmd = 'SELECT' from pg_policies where schemaname = 'public' and tablename = 'app_settings' and policyname = 'app_settings_rebate_revenue_read')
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
  union all
  select 16, 'every booked job of the sold summary has one revenue row, and its customer total is the sold price as before',
         (select count(*) || ' jobs, ' || count(*) filter (where v.job_id is null or v.sold_total is distinct from s.sold_total) || ' wrong'
            from serviceminder_job_summary s left join rev v on v.job_id = s.job_id),
         (select count(*) = (select count(*) from rev) and count(*) filter (where v.job_id is null or v.sold_total is distinct from s.sold_total) = 0
            from serviceminder_job_summary s left join rev v on v.job_id = s.job_id)
  union all
  select 17, 'on every one of them the revenue is the customer total plus the program''s rebates less the sales tax',
         (select count(*) filter (where revenue is not null) || ' known, ' || count(*) filter (where revenue is distinct from sold_total + program_rebates - sales_tax) || ' wrong' from rev),
         (select count(*) filter (where revenue is distinct from sold_total + program_rebates - sales_tax) = 0 from rev)
  union all
  select 18, 'every "Sales" line of a proposal (no change order) that takes money off is told apart by the word "rebate": the program''s, or the business''s own',
         (select count(*) filter (where reads_as = 'program') || ' rebates the program pays, ' || count(*) filter (where reads_as = 'own') || ' own discounts, ' || count(*) filter (where not right_way) || ' wrong' from sales),
         (select count(*) filter (where not right_way) = 0 from sales)
)
select n, name as "check", result,
       case when coalesce(ok, result = 'none') then 'ok' else 'FAIL' end as status
  from checks
 order by n;

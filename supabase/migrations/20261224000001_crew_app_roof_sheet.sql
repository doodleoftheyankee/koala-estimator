-- =============================================================================
-- The crew app for every role, and the roof lookup on every field tech sheet.
--
-- 1. An estimator opens the crew app (/crew) and reads what the office reads there: every crew's jobs,
--    their bookings, the scope sold at the customer's prices, Koala's signed quote and the actuals.
--    READ ONLY: nothing here lets an estimator start or complete a job or enter actuals
--    (crew_set_job_status and sync_job_actuals refuse the role, as before). Each crew view below is its
--    latest definition, word for word, with 'estimator' added where the owner and the office read every
--    row. Where a view keeps something for the owner and the office only (a line ServiceMinder marks
--    internal, where a franchise may write its crew's labor or pay, and a total that would show it),
--    an estimator reads what a crew reads: never that line, never that total. No view gains a column.
--    A crew still reads its own crew's jobs only; the public nothing.
--
-- 2. job_roof_lookups: which satellite roof lookup (roof_lookups) a job's tech sheet shows, and the
--    one automatic lookup a job may cause. One row per job, written by the server only (the service
--    role, after app/api/crew/jobs/[id]/roof has checked the caller reads the job):
--      * lookup_id, source: the lookup shown: one an estimate of the job used (estimate), the newest
--        finished lookup of the same house (same_house), or the job's own automatic lookup (automatic);
--      * auto_at: when the job's one automatic paid lookup was started. Set once, never cleared: a job
--        causes at most one automatic lookup, ever (job_roof_claim);
--      * state pending, started_at, house_key: a lookup running now. One at a time per job (the row),
--        and one at a time per house (the unique index on house_key while pending): two phones opening
--        the sheet together, a double tap, a retry, two jobs at one house: one paid call;
--      * fail_code: why the last try failed, kept so the sheet does not pay again on every open;
--      * retry_day, retries: "Try again" taps, at most 2 per job per New York day.
--    Nobody signed in reads or writes the table. People read crew_job_roof_view: one row per job the
--    reader may open in the crew app (owner, office, estimator: every job; a crew: its own crew's, as
--    on crew_booked_job_view), with the job's address (the server looks it up from here, never from a
--    request), the lookups its estimate used, and where the job's roof stands. A lookup's own figures,
--    outline and photo reach a crew only through the crew API, for a job this view gives them.
--
-- 3. roof_lookups: a crew reads no lookup row itself, whoever made it (a restrictive policy: the
--    automatic lookup of a crew's job is logged under the person who opened the sheet, so the hourly
--    limit counts it; that must not let the crew read the row past its job). Nothing else about who
--    reads or writes a lookup changes.
--
-- Additive and idempotent: views replaced with the same columns, one new table, one new view, one new
-- function, one new policy. Running it twice changes nothing.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- crew_job_view (20261205000001_booked_jobs.sql, word for word): an estimator reads every job too.
-- -----------------------------------------------------------------------------
create or replace view crew_job_view with (security_barrier = true) as
with signed as (
  select j.id, j.status, j.scheduled_start, j.scheduled_days, j.crew_id, j.started_at, j.completed_at, j.estimate_id,
         j.crew_notes,
         q.signed_tier, q.snapshot,
         (select o from jsonb_array_elements(coalesce(q.snapshot->'options', '[]')) o
           where o->>'tier' = q.signed_tier::text limit 1) as opt
    from jobs j
    join quotes q on q.id = j.quote_id
    -- A completed job's last day of work (booked_job_work_end: not a booking changed after Complete).
    cross join lateral (
      select case when j.status = 'completed' then
               greatest(x.done,
                        (select max((a.starts_at at time zone 'America/New_York')::date + i)
                           from job_bookings b join appointments a on a.id = b.appointment_id,
                                generate_series(0, greatest(1, least(14, ceil(coalesce(a.duration_minutes, 0) / 1440.0)::int)) - 1) i
                          where b.job_id = j.id and a.kind = 'install' and a.status = 'scheduled'
                            and (a.starts_at at time zone 'America/New_York')::date <= x.done
                            and not coalesce(b.changed_at > j.completed_at, false)))
             end as work_end
        from (select coalesce((j.completed_at at time zone 'America/New_York')::date, (now() at time zone 'America/New_York')::date) as done) x
    ) w
   where has_role('owner', 'office', 'estimator')
      or (has_role('crew')
          and (j.scheduled_start is not null or j.status <> 'scheduled')
          and exists (select 1 from crew_members cm
                       where cm.profile_id = auth.uid()
                         and (cm.crew_id = j.crew_id
                              or exists (select 1 from job_bookings b join appointments a on a.id = b.appointment_id
                                          where b.job_id = j.id and a.crew_id = cm.crew_id
                                            and a.kind = 'install' and a.status = 'scheduled'
                                            -- Part of the work (not booking_after_work): carries it on from its last day,
                                            -- and, changed after Complete, does not run past it.
                                            and (w.work_end is null
                                                 or ((a.starts_at at time zone 'America/New_York')::date
                                                     <= w.work_end + case extract(isodow from w.work_end)::int
                                                                       when 4 then 4 when 5 then 4 when 6 then 3 else 2 end
                                                     and not coalesce(b.changed_at > j.completed_at
                                                                      and (a.starts_at at time zone 'America/New_York')::date
                                                                          + greatest(1, least(14, ceil(coalesce(a.duration_minutes, 0) / 1440.0)::int)) - 1
                                                                          > w.work_end, false)))))))
), signed_areas as (
  select s.id as job_id, (sa.v->>'id')::uuid as area_id, sa.v->>'name' as area_name,
         (sa.v->>'jobType')::job_type_code as job_type, (sa.v->>'sqft')::numeric as sqft,
         (sa.v->>'accessLevel')::access_code as access_level, sa.i::int as ord
    from signed s, jsonb_array_elements(s.snapshot->'input'->'areas') with ordinality sa(v, i)
   where jsonb_typeof(s.snapshot->'input'->'areas') = 'array'
  union all
  select s.id, a.id, a.name, a.job_type, a.sqft, a.access_level, a.sort_order
    from signed s join estimate_areas a on a.estimate_id = s.estimate_id
   where jsonb_typeof(s.snapshot->'input'->'areas') is distinct from 'array'
)
select s.id as job_id, s.status, s.scheduled_start, s.scheduled_days, s.crew_id, s.started_at, s.completed_at,
       p.street, p.city, p.zip, p.lat, p.lng,
       c.first_name, c.last_name, c.phone,
       sa.area_id, sa.area_name, sa.job_type, sa.sqft, a.current_r, a.target_r,
       sa.access_level, a.removal_needed, a.prep_notes, a.hazards, a.hazard_disposition, sa.ord as area_sort,
       s.signed_tier,
       (select jsonb_agg(jsonb_build_object('product', l.v->>'product', 'kind', l.v->>'kind', 'description', crew_text_without_prices(l.v->>'description'),
                                            'qty', (l.v->>'qty')::numeric, 'unit', l.v->>'unit',
                                            'hours', (l.v->>'hours')::numeric) order by l.i)
          from jsonb_array_elements(coalesce(s.opt->'lines', '[]')) with ordinality l(v, i)
         where l.v->>'areaId' = sa.area_id::text and l.v->>'kind' in ('material', 'labor', 'removal')) as scope,
       crew_notes_without_prices(case when jsonb_typeof(e.client_doc->'crewNotes') = 'string' then e.client_doc->>'crewNotes' end) as estimate_crew_notes,
       crew_notes_without_prices(s.crew_notes) as job_crew_notes
from signed s
join estimates e            on e.id = s.estimate_id
join properties p           on p.id = e.property_id
join customers c            on c.id = e.customer_id
join signed_areas sa        on sa.job_id = s.id
left join estimate_areas a  on a.id = sa.area_id;
revoke all on table crew_job_view from public, anon, authenticated;
grant select on table crew_job_view to authenticated;

-- -----------------------------------------------------------------------------
-- crew_booked_job_view (20261205000001_booked_jobs.sql, word for word): an estimator reads every job
-- with a booking, whole, as the owner and the office do.
-- -----------------------------------------------------------------------------
create or replace view crew_booked_job_view with (security_barrier = true) as
with jb as (
  select j.id, j.status, j.scheduled_start, j.scheduled_days, j.crew_id, j.started_at, j.completed_at,
         j.quote_id is not null as signed, j.booking_flag, j.crew_notes,
         (select b.appointment_id
            from job_bookings b join appointments a on a.id = b.appointment_id
           where b.job_id = j.id
           order by booking_is_active(a) desc,
                    exists (select 1 from crew_members cm where cm.profile_id = auth.uid() and cm.crew_id = a.crew_id) desc,
                    case when booking_is_active(a) then a.starts_at end asc,
                    a.starts_at desc, a.source, a.external_id
           limit 1) as appointment_id,
         array(select distinct d
                 from job_bookings b join appointments a on a.id = b.appointment_id, unnest(booking_day_list(a)) d
                where b.job_id = j.id and booking_is_active(a) and not booking_after_work(j.id, a)
                order by 1) as booking_days,
         -- The days of the bookings the reader reads, and whether another crew has a booking too.
         array(select distinct d
                 from job_bookings b join appointments a on a.id = b.appointment_id, unnest(booking_day_list(a)) d
                where b.job_id = j.id and booking_is_active(a) and not booking_after_work(j.id, a)
                  and (has_role('owner', 'office', 'estimator') or a.crew_id is null
                       or exists (select 1 from crew_members cm where cm.profile_id = auth.uid() and cm.crew_id = a.crew_id))
                order by 1) as own_days,
         exists (select 1
                   from job_bookings b join appointments a on a.id = b.appointment_id
                  where b.job_id = j.id and booking_is_active(a) and not booking_after_work(j.id, a)
                    and not (has_role('owner', 'office', 'estimator') or a.crew_id is null
                             or exists (select 1 from crew_members cm where cm.profile_id = auth.uid() and cm.crew_id = a.crew_id))) as shared,
         array(select b.appointment_id
                 from job_bookings b join appointments a on a.id = b.appointment_id
                where b.job_id = j.id and not booking_after_work(j.id, a)
                order by b.appointment_id) as appointment_ids,
         coalesce((select jsonb_agg(booking_crew_card(a) order by a.starts_at, a.source, a.external_id)
                     from job_bookings b join appointments a on a.id = b.appointment_id
                    where b.job_id = j.id and booking_is_active(a) and not booking_after_work(j.id, a)
                      and (has_role('owner', 'office', 'estimator') or a.crew_id is null
                           or exists (select 1 from crew_members cm where cm.profile_id = auth.uid() and cm.crew_id = a.crew_id))),
                  (select jsonb_agg(booking_crew_card(a) order by a.starts_at, a.source, a.external_id)
                     from job_bookings b join appointments a on a.id = b.appointment_id
                    where b.job_id = j.id and booking_is_active(a) and not booking_after_work(j.id, a)),
                  '[]'::jsonb) as bookings
    from jobs j
   where exists (select 1 from job_bookings b where b.job_id = j.id)
     and (has_role('owner', 'office', 'estimator')
          or (is_crew_job(j.id) and (j.scheduled_start is not null or j.status <> 'scheduled')))
), mine as (
  -- A crew on a job of two crews reads its own days. A job not completed or cancelled is on the
  -- days its bookings still book, started or not: a started job ServiceMinder moved (another day,
  -- another crew) is on the days still booked, with the crew they are booked to; the crew that
  -- started it, with no day booked to it any more, keeps the job on no day (its actuals, its
  -- Complete), and the job keeps the day it began on for the office (booking_flag).
  select jb.*, jb.shared and cardinality(jb.own_days) > 0 as own,
         jb.status in ('scheduled', 'in_progress') and (jb.shared or cardinality(jb.booking_days) > 0) as follows,
         case when jb.shared then jb.own_days else jb.booking_days end as days_read
    from jb
)
select mine.id as job_id, mine.status,
       case when mine.follows then mine.days_read[1] when mine.own then mine.own_days[1] else mine.scheduled_start end as scheduled_start,
       case when mine.follows then nullif(cardinality(mine.days_read), 0)::numeric(4,1)
            when mine.own then cardinality(mine.own_days)::numeric(4,1) else mine.scheduled_days end as scheduled_days,
       mine.crew_id, mine.started_at, mine.completed_at,
       mine.signed, mine.booking_flag,
       case when mine.follows or mine.own then mine.days_read else mine.booking_days end as booking_days,
       mine.appointment_ids, mine.appointment_id,
       a.starts_at, a.duration_minutes,
       nullif(appointment_crew_text(a.duration_text), '') as duration_text,
       nullif(appointment_crew_text(a.timeframe), '') as timeframe,
       appointment_crew_text(a.service) as service,
       appointment_crew_text(a.customer_name) as customer_name, appointment_crew_text(a.phone) as phone,
       appointment_crew_text(a.street) as street, appointment_crew_text(a.street2) as street2,
       appointment_crew_text(a.city) as city, appointment_crew_text(a.state) as state, appointment_crew_text(a.zip) as zip,
       array(select p.part
               from (select appointment_crew_text(u.part) as part, u.i
                       from unnest(a.crew_parts) with ordinality u(part, i)) p
              where p.part <> ''
              order by p.i) as crew_parts,
       appointment_crew_notes(a.notes) as notes,
       appointment_crew_notes(a.flash_message) as flash_message,
       coalesce((select jsonb_object_agg(f.label, f.answer)
                   from (select appointment_crew_text(c.key) as label, appointment_crew_notes(c.value) as answer
                           from jsonb_each_text(a.custom_fields) c
                          where c.key !~* '(price|cost|revenue|margin|financ)') f
                  where f.answer is not null and f.label <> ''), '{}'::jsonb) as custom_fields,
       crew_notes_without_prices(mine.crew_notes) as job_crew_notes,
       mine.bookings
  from mine
  join appointments a on a.id = mine.appointment_id;
revoke all on table crew_booked_job_view from public, anon, authenticated;
grant select on table crew_booked_job_view to authenticated;

-- -----------------------------------------------------------------------------
-- crew_appointment_view (20261205000001_booked_jobs.sql, word for word): an estimator reads every
-- crew's booked installs, as the owner and the office do. Words without prices, as before.
-- -----------------------------------------------------------------------------
create or replace view crew_appointment_view with (security_barrier = true) as
select a.id as appointment_id, a.starts_at, a.duration_minutes,
       nullif(appointment_crew_text(a.duration_text), '') as duration_text,
       nullif(appointment_crew_text(a.timeframe), '') as timeframe,
       appointment_crew_text(a.service) as service,
       appointment_crew_text(a.customer_name) as customer_name, appointment_crew_text(a.phone) as phone,
       appointment_crew_text(a.street) as street, appointment_crew_text(a.street2) as street2,
       appointment_crew_text(a.city) as city, appointment_crew_text(a.state) as state, appointment_crew_text(a.zip) as zip,
       array(select p.part
               from (select appointment_crew_text(u.part) as part, u.i
                       from unnest(a.crew_parts) with ordinality u(part, i)) p
              where p.part <> ''
              order by p.i) as crew_parts,
       appointment_crew_notes(a.notes) as notes,
       appointment_crew_notes(a.flash_message) as flash_message,
       coalesce((select jsonb_object_agg(f.label, f.answer)
                   from (select appointment_crew_text(c.key) as label, appointment_crew_notes(c.value) as answer
                           from jsonb_each_text(a.custom_fields) c
                          where c.key !~* '(price|cost|revenue|margin|financ)') f
                  where f.answer is not null and f.label <> ''), '{}'::jsonb) as custom_fields,
       a.crew_id, a.updated_at,
       (select b.job_id from job_bookings b where b.appointment_id = a.id and not booking_after_work(b.job_id, a)) as job_id
  from appointments a
 where a.kind = 'install' and a.status = 'scheduled'
   and (has_role('owner', 'office', 'estimator')
        or (has_role('crew') and exists (select 1 from crew_members cm where cm.crew_id = a.crew_id and cm.profile_id = auth.uid())));
revoke all on table crew_appointment_view from public, anon, authenticated;
grant select on table crew_appointment_view to authenticated;

-- -----------------------------------------------------------------------------
-- crew_serviceminder_scope_view (20261210000001_serviceminder_proposals_fixes.sql, word for word): an
-- estimator reads every job's scope whole (not one crew's share of a job of two crews), at the
-- customer's prices, and, like a crew, never a line ServiceMinder marks internal nor a total that
-- counts one (total null, total_office_only): those stay the owner's and the office's.
-- -----------------------------------------------------------------------------
create or replace view crew_serviceminder_scope_view with (security_barrier = true) as
with tree as materialized (
  -- Each live job's proposals (serviceminder_job_tree), read once for every use below.
  select * from serviceminder_job_tree
), counted as (
  -- How many proposals count on each job (the office's sold price adds these up).
  select tree.job_id, count(*)::int as n from tree where tree.in_total group by tree.job_id
), reading as (
  -- The jobs whose sold price the office reads as being read (serviceminder_job_summary: sold_total
  -- null, "Total being read" on Jobs): a proposal on the job Koala has not read yet, or a counted one
  -- whose lines it has not read (never one ServiceMinder refused to send: the office reads what Koala
  -- knows then), or a booking whose link is being read. The card's proposals are not the job's sold
  -- price meanwhile: no count (job_counted null), so no Sold total.
  select tree.job_id from tree where not tree.refused and (not tree.is_read or (tree.in_total and tree.total is null))
  union
  select u.job_id from serviceminder_links_unread u
), ln as (
  select t.job_id, t.proposal_id, t.parent_id, t.via, t.path, t.in_total, t.counted_on_day,
         l.line_no, l.quantity, l.unit_price, l.discount, l.line_total,
         serviceminder_crew_text(l.part_name) as part,
         serviceminder_crew_text(l.description) as description,
         lower(regexp_replace(btrim(coalesce(l.part_name, '')), '\s+', ' ', 'g')) as part_key,
         serviceminder_quantity_words(l.description) as qty,
         coalesce(l.line_total, 0) < 0 or coalesce(l.unit_price, 0) < 0 as takes_off,
         -- A line ServiceMinder marks internal (IsInternal: kept off the customer's proposal, where a
         -- franchise may write its crew's labor or pay): the owner's and the office's only (other, its
         -- amount); a crew never reads it (see the where below).
         coalesce(l.internal, false) as internal,
         coalesce(l.part_name, '') ~* '(rebate|sales|discount|fee|deposit|tax|credit|financ|payment)' as money_part,
         -- The part named "Sales" (its name read as every part name is: ignoring case and spaces): its
         -- lines are read by their own words and sign, never by the part's name or the office's choice.
         lower(regexp_replace(btrim(coalesce(l.part_name, '')), '\s+', ' ', 'g')) = 'sales' as sales_part,
         -- Words that name work: a word left once numbers, sizes, counts and the word "Sales" are set
         -- aside (a line with no words, "2 EA", "130LNFT" or "Sales" alone names none).
         regexp_replace(regexp_replace(lower(coalesce(serviceminder_crew_text(l.description), '')), '[^a-z]+', ' ', 'g'),
           '\m(sales|sq|sqft|sf|square|ln|lnft|lin|linft|lf|linear|bd|bdft|board|ft|feet|foot|bags?|rolls?|sets?|ea|each|pcs?|pieces?|units?|qty|quantity|items?|x|of)\M',
           ' ', 'g') ~ '[a-z]{2}' as names_work,
         coalesce(l.description, '') ~* ('(\m(rebate|discount|coupon|promo|incentive|refund|credit|bonus|reduction|reduced|adjustment|courtesy|allowance|price|percent'
                                         || '|goodwill|complimentary|gift|savings)'
                                         -- Money of any other kind: financing, a fee, a deposit, tax, a
                                         -- payment, a charge, interest, a loan, a balance, a commission, an
                                         -- invoice or a bill, an offer and what it is valid until, "same as
                                         -- cash", "cash back", "$100 off".
                                         || '|\m(financ(e|ed|es|ing)|fees?|deposits?|tax(es|ed|able)?|payments?|pay(s|able)?|(sur)?charges?|interest|loans?|balance'
                                         || '|commissions?|invoic(e|ed|es|ing)|bill(ed|ing)|offers?|expir(e|es|ed|ing|ation|y)|pricing)\M'
                                         || '|\mvalid\s+(until|thru|through|till|to)\M|\msame\s+as\s+cash\M|\mcash\s*back\M|\$\s*[0-9][0-9,]*(\.[0-9]+)?\s*(off|back)\M'
                                         || '|\m(comped|comp''d|n/c)\M|\mno[\s-]+((extra|additional)\s+)?(charge|cost)'
                                         || '|^\s*free\M(?!-)|\mfree\s+of\s+(charge|cost)|\mfor\s+free\M|\mfree\s+(for|to)\s+(the\s+|this\s+|our\s+)?(customer|client|homeowner|owner)'
                                         -- Waived: the money (a fee, charge or cost waived; waived the charge ...), or
                                         -- "Waived" alone (or "Waived per ..."): never someone who waived the work.
                                         || '|\m(fees?|charges?|costs?|payments?|balance)\s+((is|are|was|were|been|being|has|have|had)\s+)*waived?\M'
                                         || '|\mwaiv(e|ed|es|ing)\s+((the|a|an|all|any|this|that|our|its|their|his|her)\s+)?(\S+\s+){0,2}(fees?|charges?|costs?|payments?|balance)\M'
                                         || '|^\W*waived?\M(\s+per\M.*)?\W*$'
                                         -- On the house: alone, or said of the line ("is on the house."), never a place.
                                         || '|^\W*on\s+the\s+house\W*$|\m(is|are|was|were|be|been)\s+on\s+the\s+house\s*([.!,;:)]|$)'
                                         || '|[0-9]\s*%)') as money_words,
         -- Words that say the work is removed, once what they say of money is set aside (a fee, a charge,
         -- a price removed or waived; "Waived" alone or "Waived per ..."): a customer who waived the work
         -- gave it up.
         regexp_replace(coalesce(l.description, ''),
           '\m(fees?|charges?|costs?|payments?|balance|prices?|pricing|amounts?|tax(es)?|deposits?|surcharges?|markups?|interest|discounts?|rebates?|credits?|refunds?'
           || '|promos?|promotions?|bonus(es)?|coupons?|incentives?|financing|offers?|loans?|commissions?)'
           || '\s+((is|are|was|were|been|being|has|have|had)\s+)*(removed|deleted|dropped|cancell?ed|eliminated|excluded|waived?|taken\s+off)\M'
           || '|\m(remov(e|ed|es|ing)|delet(e|ed|es|ing)|drop(s|ped|ping)?|cancel(s|led|ed|ling|ing)?|eliminat(e|ed|es|ing)|exclud(e|ed|es|ing)|waiv(e|ed|es|ing)|tak(e|es|en|ing)\s+off)'
           || '\s+((the|a|an|all|any|this|that|our|its|their|his|her)\s+)?(\S+\s+){0,2}(fees?|charges?|costs?|payments?|balance|prices?|pricing|amounts?|tax(es)?|deposits?|surcharges?|markups?|interest)\M'
           || '|^\W*waived?\M(\s+per\M.*)?\W*$', ' ', 'gi')
           ~* ('\m(removed|deleted|declined|cancell?ed|omitted|dropped|eliminated|excluded|withdrawn|skipped|skipping)\M'
               || '|\mtak(e|es|en|ing)\s+((it|this|that|them|these|those)\s+)?off\M'
               || '|\mnot\s+((be|being)\s+)?(needed|wanted|required|done|doing|installed|included|performed)\M'
               || '|\mno\s+longer\M|\m(won''?t|will\s+not|does\s*n''?t|do\s*n''?t|does\s+not|do\s+not)\s+(need|want)\M'
               || '|\mout\s+of\s+(the\s+)?scope\M|\moff\s+(the\s+)?(scope|job|contract|proposal)\M'
               || '|\m(customer|homeowner|owner|client)\s+(will|to|is\s+going\s+to|plans\s+to|wants\s+to)\s+(do|handle|complete|install)\M'
               || '|\m(themselves|himself|herself|diy)\M|\mwaiv(e|ed|es|ing)\M') as removal_words,
         lower(regexp_replace(btrim(coalesce(l.description, '')), '\s+', ' ', 'g')) as words_key,
         (select h.hidden from appointment_hidden_parts h
           where lower(regexp_replace(btrim(h.name), '\s+', ' ', 'g')) = lower(regexp_replace(btrim(coalesce(l.part_name, '')), '\s+', ' ', 'g'))
           limit 1) as office_hides
    from tree t
    join jobs j on j.id = t.job_id
    join serviceminder_proposal_lines l on l.proposal_id = t.proposal_id
   where t.in_scope and l.counted
     and (has_role('owner', 'office')
          -- An estimator looking at the crew app: every job, as the office, but never a line
          -- ServiceMinder marks internal (the crew's labor or pay is the owner's and the office's only).
          or (has_role('estimator') and not coalesce(l.internal, false))
          -- A crew: its own jobs, and never a line ServiceMinder marks internal (no row, no words, no
          -- quantity, rate or amount: the crew's labor or pay).
          or (is_crew_job(j.id) and (j.scheduled_start is not null or j.status <> 'scheduled') and not coalesce(l.internal, false)))
), work as (
  -- The lines of work, taking nothing off: of the Sales part, those whose words name work and say
  -- nothing about money (the office's choice for "Sales", made for the parts on booked appointments,
  -- neither hides nor shows them here); of any other part, those not hidden (the office's choice for
  -- the part, else a part about money is). The others are money (or, of a part of work the office
  -- hides, an amount only): see lines_out.
  select * from ln
   where not ln.takes_off and not ln.internal
     and case when ln.sales_part then ln.names_work and not ln.money_words
              else not coalesce(ln.office_hides, ln.money_part) end
), takes as (
  -- An accepted change order's line that takes something off, of a part of work or of the Sales part
  -- (it is in scope only once accepted, as what it changes).
  select * from ln
   where ln.via = 'change_order' and ln.takes_off and ln.part_key <> '' and not ln.internal
     and (ln.sales_part or (not coalesce(ln.office_hides, false) and not ln.money_part))
), fits as (
  -- Each line of work it fits whole, among what was there when it was written: the proposal it changes
  -- and that proposal's earlier change orders (a lower ServiceMinder Id). The same part and the exact
  -- amount; when its words say a size, the same size too. copy: its words are that line's own.
  select o.job_id, o.proposal_id as off_id, o.line_no as off_line, w.proposal_id, w.line_no, o.words_key = w.words_key as copy
    from takes o
    join work w on w.job_id = o.job_id
               and (w.proposal_id = o.parent_id or (w.via = 'change_order' and w.parent_id = o.parent_id and w.proposal_id < o.proposal_id))
               and w.part_key = o.part_key and w.line_total = -o.line_total and (o.qty is null or w.qty is not distinct from o.qty)
), copies as (
  -- A line whose words are a line of work's own (the same part, among what it changes): those words
  -- are that line's, not the change order's.
  select distinct o.job_id, o.proposal_id, o.line_no
    from takes o
    join work w on w.job_id = o.job_id
               and (w.proposal_id = o.parent_id or (w.via = 'change_order' and w.parent_id = o.parent_id and w.proposal_id < o.proposal_id))
               and w.part_key = o.part_key and w.words_key = o.words_key
   where o.words_key <> ''
), reads as (
  -- How each reads (see the header): off (a take-off), money, or note. Of the Sales part, where money
  -- lines are written beside the work: off only when its words say so and say nothing about money
  -- (the line's own words at its amount, words that remove the work, or a size that fits a line whole);
  -- any other is money, never a note: a Sales line about money never takes work off.
  select o.*, c.line_no is not null as copied,
         case
           when c.line_no is not null then
             case when exists (select 1 from fits f where f.job_id = o.job_id and f.off_id = o.proposal_id and f.off_line = o.line_no and f.copy)
                  then 'off' else 'money' end
           when o.sales_part then
             case when o.money_words then 'money'
                  when o.removal_words then 'off'
                  when o.qty is not null and exists (select 1 from fits f where f.job_id = o.job_id and f.off_id = o.proposal_id and f.off_line = o.line_no)
                    then 'off'
                  else 'money' end
           when o.removal_words then 'off'
           when (o.words_key = '' or (o.qty is not null and not o.money_words))
                and exists (select 1 from fits f where f.job_id = o.job_id and f.off_id = o.proposal_id and f.off_line = o.line_no) then 'off'
           when o.money_words or o.words_key = '' then 'money'
           else 'note'
         end as reads_as
    from takes o
    left join copies c on c.job_id = o.job_id and c.proposal_id = o.proposal_id and c.line_no = o.line_no
), gone as (
  -- The one line of work each take-off fits whole (a copy: the line it copies). Two lines that fit
  -- alike: neither leaves (Koala never guesses), and the crew reads what was taken off. Each line of
  -- work once, however many take-offs fit it (two that fit one line never list it twice).
  select distinct g.job_id, g.proposal_id, g.line_no
    from (select f.job_id, min(f.proposal_id) as proposal_id, min(f.line_no) as line_no
            from fits f
            join reads r on r.job_id = f.job_id and r.proposal_id = f.off_id and r.line_no = f.off_line
           where r.reads_as = 'off' and (f.copy or not r.copied)
           group by f.job_id, f.off_id, f.off_line
          having count(*) = 1) g
), heads as (
  -- A proposal on a job the reader reads with no counted line the reader reads once its lines are read
  -- (priced on its service line alone: a bundled Blower Door Test, a sale with no lines; for a crew, one
  -- whose only lines are internal): one row of its own (kind proposal, no line), so it is on the card
  -- with its service line and total.
  select t.job_id, t.proposal_id, t.via, t.path, t.in_total, t.counted_on_day
    from tree t
    join jobs j on j.id = t.job_id
    join serviceminder_proposals p on p.id = t.proposal_id
   where t.in_scope and p.lines_read
     and not exists (select 1 from serviceminder_proposal_lines l
                      where l.proposal_id = t.proposal_id and l.counted and (not coalesce(l.internal, false) or has_role('owner', 'office')))
     and (has_role('owner', 'office', 'estimator')
          or (is_crew_job(j.id) and (j.scheduled_start is not null or j.status <> 'scheduled')))
), lines_out as (
  -- Every counted line once, with what it is (see above).
  select l.job_id, l.proposal_id, l.via, l.path, l.in_total, l.counted_on_day, l.line_no, l.quantity, l.unit_price, l.discount, l.line_total,
         l.part, l.description,
         case
           -- A line ServiceMinder marks internal (the owner and the office only read it): its amount
           -- only, whatever it says or takes off.
           when l.internal then 'other'
           -- A part the office hides from crews: a line that takes money off or talks about money is a
           -- money line, named, whatever the part's name (a rebate under "Mass Save Incentive"); a line
           -- of its work keeps its words off the card, its amount on it.
           when not l.sales_part and not l.money_part and coalesce(l.office_hides, false) then
             case when l.takes_off or l.money_words then 'money' else 'other' end
           when w.line_no is not null and g.line_no is not null then 'removed'
           when w.line_no is not null then 'work'
           when r.reads_as = 'off' then 'taken_off'
           when r.reads_as = 'note' then 'changed'
           else 'money'
         end as kind0
    from ln l
    left join work w on w.job_id = l.job_id and w.proposal_id = l.proposal_id and w.line_no = l.line_no
    left join gone g on g.job_id = l.job_id and g.proposal_id = l.proposal_id and g.line_no = l.line_no
    left join reads r on r.job_id = l.job_id and r.proposal_id = l.proposal_id and r.line_no = l.line_no
), shown as (
  -- A line with no words left to say (once amounts are set aside), and a take-off or a note with no
  -- part to name: its amount only.
  select o.*,
         case when o.kind0 in ('taken_off', 'changed') and o.part is null then 'other'
              when o.kind0 in ('work', 'money', 'removed') and o.part is null and o.description is null then 'other'
              else o.kind0 end as kind
    from lines_out o
  union all
  select hd.job_id, hd.proposal_id, hd.via, hd.path, hd.in_total, hd.counted_on_day, null::int, null::numeric(14,4), null::numeric(12,2), null::numeric(12,2),
         null::numeric(12,2), null::text, null::text, 'proposal', 'proposal'
    from heads hd
), held as (
  -- The bookings each job the reading crew reads holds (where its proposals come from): whether each is
  -- the reader's crew's (own), or no crew's (no_crew: an unassigned day is no crew's own), the proposal
  -- ServiceMinder says it was booked from (root), and whether Koala knows that yet
  -- (serviceminder_links_unknown: not read yet, or changed since the last read). Never for the owner or
  -- the office.
  select h.job_id, h.booking_id,
         a.crew_id is not null and exists (select 1 from crew_members cm where cm.profile_id = auth.uid() and cm.crew_id = a.crew_id) as own,
         a.crew_id is null as no_crew,
         (select mb.proposal_id from serviceminder_job_main_bookings mb
           where mb.job_id = h.job_id and mb.booking_id = h.booking_id and mb.via = 'root' limit 1) as root,
         exists (select 1 from serviceminder_links_unknown k where k.booking_id = h.booking_id) as unknown
    from serviceminder_held_bookings h
    join appointments a on a.id = h.booking_id
   where not has_role('owner', 'office', 'estimator') and h.job_id in (select ln.job_id from ln union select hd.job_id from heads hd)
), own_only as (
  -- The jobs of two crews: a booking the job holds is another crew's.
  select distinct held.job_id from held where not held.own and not held.no_crew
)
select x.job_id, x.proposal_id,
       case x.via when 'root' then 0 when 'office' then 0 when 'bundled' then 1 else 2 end as sort,
       x.line_no,
       -- The work on the card, as before (null for a line that is no work on the card).
       case x.kind when 'work' then x.part when 'taken_off' then 'Taken off: ' || x.part
                   when 'changed' then 'Changed by a change order: ' || x.part end as part,
       (case x.kind when 'taken_off' then abs(x.quantity) when 'changed' then null else x.quantity end)::numeric(14,4) as quantity,
       case when x.kind in ('work', 'taken_off', 'changed') then x.description end as description,
       x.kind = 'taken_off' as taken_off,
       x.kind = 'changed' as changed,
       -- The customer's prices: every counted line once.
       x.kind,
       case x.kind when 'other' then null when 'taken_off' then 'Taken off: ' || x.part
                   when 'changed' then 'Changed by a change order: ' || x.part else x.part end as item,
       case when x.kind <> 'other' then x.description end as words,
       x.unit_price,
       x.line_total,
       serviceminder_crew_text(coalesce(p.title, p.service_name)) as title,
       serviceminder_crew_text(p.service_name) as service_name,
       p.service_price,
       p.tax,
       -- None on a crew's card when an internal line carries an amount (office_total).
       (case when not ot.office_total then p.total end)::numeric(12,2) as total,
       x.in_total as counted_here,
       case when not x.in_total then x.counted_on_day end as counted_on_day,
       -- None while the office reads the job's sold price as being read (reading).
       case when not exists (select 1 from reading r where r.job_id = x.job_id) then coalesce(n.n, 0) end as job_counted,
       -- The proposal's total is the office's only (office_total): its card says so, and shows none.
       ot.office_total as total_office_only,
       -- What ServiceMinder took off the line (its Discount: the line total is its quantity times its
       -- unit price less this), none for an amount only (other).
       (case when x.kind <> 'other' then x.discount end)::numeric(12,2) as discount
  from shown x
  join serviceminder_proposals p on p.id = x.proposal_id
  left join counted n on n.job_id = x.job_id
  -- The proposal's total is the owner's and the office's only, for a crew: a counted line ServiceMinder
  -- marks internal carries an amount (or none known). The total counts it, so the total less the lines
  -- on the card would be the crew's labor or pay: the card shows no total for it, never one that does
  -- not match the office's job page.
  cross join lateral (
    select not has_role('owner', 'office')
           and exists (select 1 from serviceminder_proposal_lines k
                        where k.proposal_id = x.proposal_id and k.counted and k.internal and k.line_total is distinct from 0) as office_total
  ) ot
 where (not exists (select 1 from own_only o where o.job_id = x.job_id)
        -- The office's choices are the whole job's: those the job shows as the office's (not one
        -- ServiceMinder also names on a day of the job: that is the day's, as any root).
        or exists (select 1 from tree m where m.job_id = x.job_id and m.depth = 0 and m.via = 'office' and m.proposal_id = x.path[1])
        -- What the reader's own bookings, and those with no crew, bring: the proposal each was booked from.
        or exists (select 1 from held h where h.job_id = x.job_id and (h.own or h.no_crew) and h.root = any (x.path))
        -- A crew whose own days on the job all name none (booked by hand, and known to be) reads the whole
        -- job's. One of its own days that names a proposal, or whose link Koala does not know yet, brings that
        -- (or nothing until it is read): a day by hand then adds nothing, never another crew's proposal.
        or exists (select 1 from held h where h.job_id = x.job_id and h.own having bool_and(h.root is null and not h.unknown)));
revoke all on table crew_serviceminder_scope_view from public, anon, authenticated;
grant select on table crew_serviceminder_scope_view to authenticated;

-- -----------------------------------------------------------------------------
-- crew_signed_quote_view (20261210000001_serviceminder_proposals_fixes.sql, word for word): an
-- estimator reads every job's signed quote (the customer's document, never Koala's own pricing).
-- -----------------------------------------------------------------------------
create or replace view crew_signed_quote_view with (security_barrier = true) as
select j.id as job_id, q.signed_tier,
       nullif(crew_text_without_prices(coalesce(d.o->>'label', initcap(q.signed_tier::text))), '') as label,
       coalesce((select jsonb_agg(jsonb_build_object(
                          'kind', coalesce(i.v->>'kind', 'work'),
                          'area', nullif(crew_text_without_prices(coalesce(i.v->>'areaName', '')), ''),
                          'description', nullif(crew_text_without_prices(coalesce(i.v->>'description', '')), ''),
                          'price', case when jsonb_typeof(i.v->'price') = 'number' then (i.v->>'price')::numeric end) order by i.n)
                   from jsonb_array_elements(case when jsonb_typeof(d.o->'items') = 'array' then d.o->'items' else '[]'::jsonb end) with ordinality i(v, n)
                  where jsonb_typeof(i.v) = 'object'), '[]'::jsonb) as items,
       coalesce(q.signed_price, case when jsonb_typeof(d.o->'price') = 'number' then (d.o->>'price')::numeric end)::numeric(12,2) as price
  from jobs j
  join quotes q on q.id = j.quote_id
  left join lateral (
    select x.o from jsonb_array_elements(case when jsonb_typeof(q.snapshot->'document'->'options') = 'array'
                                              then q.snapshot->'document'->'options' else '[]'::jsonb end) x(o)
     where x.o->>'tier' = q.signed_tier::text
     limit 1) d on true
 where q.signed_tier is not null
   and (has_role('owner', 'office', 'estimator')
        or (is_crew_job(j.id) and (j.scheduled_start is not null or j.status <> 'scheduled')));
revoke all on table crew_signed_quote_view from public, anon, authenticated;
grant select on table crew_signed_quote_view to authenticated;

-- -----------------------------------------------------------------------------
-- crew_actuals_view (20261021000001_phase2.sql, word for word): an estimator reads the hours and
-- quantities entered on every job (never a cost: the view has none). Read only, as since 20261210000001.
-- -----------------------------------------------------------------------------
create or replace view crew_actuals_view with (security_barrier = true) as
select a.id, a.job_id, a.area_id, a.product, a.actual_material_qty, a.actual_material_unit, a.actual_hours,
       a.actual_crew_size, a.actual_drive_minutes, a.actual_days, a.notes, a.entered_by, a.entered_at,
       a.verified_at, a.row_version
  from job_actuals a
 where has_role('owner', 'office', 'estimator') or is_crew_job(a.job_id);
revoke all on table crew_actuals_view from public, anon, authenticated;
grant select on table crew_actuals_view to authenticated;

-- The always-bring list (app_settings.load_list) shows on the crew app's load list: an estimator
-- looking at it reads that one key, as a crew does.
drop policy if exists app_settings_estimator_load_list on app_settings;
create policy app_settings_estimator_load_list on app_settings for select
  using (key = 'load_list' and has_role('estimator'));

-- -----------------------------------------------------------------------------
-- The roof lookup a job's tech sheet shows.
-- -----------------------------------------------------------------------------
create table if not exists job_roof_lookups (
  job_id       uuid primary key references jobs(id) on delete cascade,
  state        text not null default 'none' check (state in ('none', 'pending', 'done', 'failed')),
  lookup_id    uuid references roof_lookups(id) on delete set null,
  source       text check (source in ('estimate', 'same_house', 'automatic')),
  house_key    text check (char_length(house_key) <= 200),
  auto_at      timestamptz,
  started_at   timestamptz,
  started_by   uuid references auth.users(id) on delete set null,
  retry_day    date,
  retries      int not null default 0 check (retries >= 0),
  fail_code    text check (char_length(fail_code) <= 40),
  updated_at   timestamptz not null default now(),
  constraint job_roof_lookups_pending_has_house check (state <> 'pending' or (house_key is not null and started_at is not null))
);
comment on table job_roof_lookups is
  'Which satellite roof lookup a job''s tech sheet shows, and the job''s one automatic lookup (auto_at, set once). Written by the server only; read through crew_job_roof_view.';
comment on column job_roof_lookups.auto_at is 'When the job''s one automatic paid lookup was started. Never cleared: at most one per job, ever.';
comment on column job_roof_lookups.house_key is 'The key of the address (lib/roof/jobRoof houseKey: one for a house however its ZIP is written) of the house being looked up while pending: one lookup at a time per house.';

-- One lookup at a time per house, whichever job asks.
create unique index if not exists job_roof_lookups_one_per_house on job_roof_lookups (house_key) where state = 'pending';
create index if not exists job_roof_lookups_lookup_idx on job_roof_lookups (lookup_id) where lookup_id is not null;

alter table job_roof_lookups enable row level security;
-- No policies: nobody signed in reads or writes it (the server does, with the service role).
revoke all on table job_roof_lookups from public, anon, authenticated;

-- How long a lookup may run before its claim counts as failed: longer than the server waits on Roof
-- Takeoff (lib/roof/lookup LOOKUP_TIMEOUT_MS, 75 s) and than its route may run (90 s).
create or replace function job_roof_stale_after() returns interval
language sql immutable set search_path = public as $$ select interval '3 minutes' $$;
revoke all on function job_roof_stale_after() from public, anon;
grant execute on function job_roof_stale_after() to authenticated, service_role;

-- "Try again" taps a job may have a day (New York).
create or replace function job_roof_retries_a_day() returns int
language sql immutable set search_path = public as $$ select 2 $$;
revoke all on function job_roof_retries_a_day() from public, anon;
grant execute on function job_roof_retries_a_day() to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- job_roof_claim: the one place a paid lookup for a job starts. The server calls it (service role)
-- just before it calls Roof Takeoff, and calls Roof Takeoff only when it answers claimed. In one step,
-- under the job's row lock:
--   * a lookup of the job already running (not stale): not claimed (pending);
--   * the job already shows a finished lookup: not claimed (done). p_drop: the lookup the server found
--     to be the job's no longer (the job's address was corrected since, or it does not read): it does
--     not count, and the claim lets go of it;
--   * the automatic lookup: only when the job never had one (auto_at is null);
--   * p_retry ("Try again"): only after the automatic one, and at most job_roof_retries_a_day() a
--     New York day;
--   * a lookup of the same house running for another job: not claimed (pending): one at a time per
--     house (the unique index). The other job then shows the same lookup (same house), without paying.
-- A claim older than job_roof_stale_after() whose server never answered counts as a failed try.
-- -----------------------------------------------------------------------------
create or replace function job_roof_claim(p_job uuid, p_house text, p_by uuid, p_retry boolean default false, p_drop uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v job_roof_lookups;
  v_day date := (now() at time zone 'America/New_York')::date;
  v_used int;
begin
  if p_house is null or btrim(p_house) = '' then raise exception 'a house is needed' using errcode = '22023'; end if;
  insert into job_roof_lookups (job_id) values (p_job) on conflict (job_id) do nothing;
  select * into v from job_roof_lookups where job_id = p_job for update;
  if v.state = 'pending' and v.started_at > now() - job_roof_stale_after() then
    return jsonb_build_object('claimed', false, 'state', 'pending');
  end if;
  if v.state = 'done' and v.lookup_id is distinct from p_drop
     and exists (select 1 from roof_lookups l where l.id = v.lookup_id and l.status = 'done') then
    return jsonb_build_object('claimed', false, 'state', 'done');
  end if;
  v_used := case when v.retry_day = v_day then v.retries else 0 end;
  if v.auto_at is not null then
    if not coalesce(p_retry, false) then
      return jsonb_build_object('claimed', false, 'state', 'failed', 'retries_left', greatest(0, job_roof_retries_a_day() - v_used));
    end if;
    if v_used >= job_roof_retries_a_day() then
      return jsonb_build_object('claimed', false, 'state', 'failed', 'retries_left', 0);
    end if;
  end if;
  -- A claim on this house whose server never answered no longer holds the house.
  update job_roof_lookups set state = 'failed', fail_code = 'timeout', updated_at = now()
   where house_key = p_house and state = 'pending' and job_id <> p_job and started_at <= now() - job_roof_stale_after();
  begin
    update job_roof_lookups
       set state = 'pending', lookup_id = null, house_key = p_house, started_at = now(), started_by = p_by, fail_code = null, updated_at = now(),
           retry_day = case when v.auto_at is not null then v_day else retry_day end,
           retries = case when v.auto_at is not null then v_used + 1 else retries end,
           auto_at = coalesce(auto_at, now())
     where job_id = p_job;
  exception when unique_violation then
    return jsonb_build_object('claimed', false, 'state', 'pending');
  end;
  return jsonb_build_object('claimed', true, 'automatic', v.auto_at is null);
end $$;
comment on function job_roof_claim(uuid, text, uuid, boolean, uuid) is
  'Server only: claims a job''s paid roof lookup. At most one automatic lookup per job ever, Try again at most job_roof_retries_a_day() a day, one lookup at a time per job and per house.';
revoke all on function job_roof_claim(uuid, text, uuid, boolean, uuid) from public, anon, authenticated;
grant execute on function job_roof_claim(uuid, text, uuid, boolean, uuid) to service_role;

-- -----------------------------------------------------------------------------
-- crew_job_roof_view: one row per job the reader may open in the crew app, with where its roof
-- stands. The job's address is the house of its estimate, else of its booking (the earliest still
-- booked; words through the booking stripper, as the crew's job card has them; street2: the booking's
-- second address line, its unit, only with the booking's street). estimate_lookups: the
-- lookups the job's estimate took a number from (client_doc roofSources), newest first. roof_state:
-- none, pending (a lookup is running), done (lookup_id, stamp) or failed (fail_code); a claim whose
-- server never answered reads as failed. stamp changes when the lookup shown, its house check, its
-- saved choices or the job's address change, so a phone knows its saved copy is old (once the address is
-- corrected the server looks again whether the lookup is of that house: lib/roof/jobRoof.ts). retries_left: "Try again" taps left
-- today (null before the automatic lookup). No figure, outline or photo of a lookup, and no price.
-- -----------------------------------------------------------------------------
create or replace view crew_job_roof_view with (security_barrier = true) as
select j.id as job_id, j.status,
       coalesce(p.street, bk.street) as street,
       coalesce(p.city, bk.city) as city,
       coalesce(p.state, bk.state) as state,
       coalesce(p.zip, bk.zip) as zip,
       array(select s.value->>'lookupId'
               from jsonb_each(case when jsonb_typeof(e.client_doc->'roofSources') = 'object' then e.client_doc->'roofSources' else '{}'::jsonb end) s
              where s.value->>'lookupId' ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
              order by s.value->>'at' desc nulls last, s.key) as estimate_lookups,
       case when r.job_id is null then 'none'
            when r.state = 'pending' and r.started_at <= now() - job_roof_stale_after() then 'failed'
            when r.state = 'done' and l.id is null then 'none'
            else r.state end as roof_state,
       l.id as lookup_id,
       r.source,
       case when l.id is not null
            then l.id::text || ':' || md5(coalesce(l.choices::text, '') || '|' || coalesce(l.confirmed_at::text, '') || '|' || coalesce(l.confirmed_by::text, '')
                                         || '|' || concat_ws('|', coalesce(p.street, bk.street), case when p.street is null then bk.street2 end, coalesce(p.city, bk.city), coalesce(p.state, bk.state), coalesce(p.zip, bk.zip)))
       end as stamp,
       case when r.state = 'pending' and r.started_at <= now() - job_roof_stale_after() then 'timeout' else r.fail_code end as fail_code,
       r.auto_at is not null as auto_used,
       case when r.auto_at is not null
            then greatest(0, job_roof_retries_a_day() - case when r.retry_day = (now() at time zone 'America/New_York')::date then r.retries else 0 end)
       end as retries_left,
       case when p.street is null then bk.street2 end as street2
  from jobs j
  left join estimates e on e.id = j.estimate_id
  left join properties p on p.id = e.property_id
  left join lateral (
    select nullif(appointment_crew_text(a.street), '') as street, nullif(appointment_crew_text(a.street2), '') as street2, nullif(appointment_crew_text(a.city), '') as city,
           nullif(appointment_crew_text(a.state), '') as state, nullif(appointment_crew_text(a.zip), '') as zip
      from job_bookings b join appointments a on a.id = b.appointment_id
     where b.job_id = j.id
     order by booking_is_active(a) desc, a.starts_at, a.source, a.external_id
     limit 1) bk on true
  left join job_roof_lookups r on r.job_id = j.id
  left join roof_lookups l on l.id = r.lookup_id and l.status = 'done' and r.state = 'done'
 where has_role('owner', 'office', 'estimator')
    or (is_crew_job(j.id) and (j.scheduled_start is not null or j.status <> 'scheduled'));
comment on view crew_job_roof_view is
  'One row per job the reader may open in the crew app (owner, office, estimator: every job; a crew: its own crew''s, once it has a date or has started): the job''s address, the lookups its estimate used, and where its roof lookup stands (roof_state, lookup_id, stamp, fail_code, retries_left). Never a lookup''s figures, outline or photo, never a price. Read only.';
revoke all on table crew_job_roof_view from public, anon, authenticated;
grant select on table crew_job_roof_view to authenticated;

-- -----------------------------------------------------------------------------
-- A crew reads no roof_lookups row itself (restrictive: on top of the policies there, which stay).
-- Before this file a crew could never be a lookup's created_by; the automatic lookup of a job is
-- logged under whoever opened the sheet, so the hourly limit counts it, and that must not open the row
-- (the whole result, the full photo, the address of a house on a job since given to another crew).
-- -----------------------------------------------------------------------------
drop policy if exists roof_lookups_not_crew on roof_lookups;
create policy roof_lookups_not_crew on roof_lookups as restrictive for select
  using (not has_role('crew'));

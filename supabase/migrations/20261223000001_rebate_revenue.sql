-- =============================================================================
-- Rebate revenue (the owner's decision, 2026-12-23): the rebate program (Energize Delaware) pays the
-- business the rebates. The customer pays a ServiceMinder proposal's total, which has the rebates as
-- lines that take money off; the program pays those rebates to the business later. So what the
-- business earns on a job sold in ServiceMinder is what the customer pays PLUS the rebates the program
-- pays, with sales tax left out. Until now the customer's total alone was read as the job's revenue
-- (docs/rebate-revenue.md).
--
--   * Which lines are rebates the program pays (serviceminder_rebate_line_reads, the one place the
--     rule lives): a counted line that takes money off whose part is paid by the program. A part is
--     paid by the program when the owner says so (app_settings rebate_revenue, "parts": the part's
--     name in small letters, every run of space one space, to "program" or "own"), else when its name
--     has "rebate" in it and it is not the part named "Sales" (serviceminder_rebate_default). Every
--     other line that takes money off is the business's own discount: a "Sales" line (a bonus, a
--     coupon), a discount, a reduction.
--     On a change order: a line under a part of work (a part the proposal it changes prices as work: a
--     line that adds money there) is never a rebate, whatever the owner chose: it is work taken off or
--     a price cut. A line that adds money back under a part the program pays (a rebate reversed)
--     takes that much off what the program pays. A job's amount is never below zero.
--     An option the customer did not choose counts nothing (as in the total); a line ServiceMinder
--     marks internal counts as it does in the total.
--   * serviceminder_job_summary gains three columns, next to sold_total and under its rules (the same
--     proposals counted, each once; null whenever sold_total is null: being read, not known, none
--     counted; the part Koala knows when ServiceMinder refused a counted proposal's lines):
--       program_rebates  what the program pays the business for the job;
--       sales_tax        the tax in sold_total (Delaware has none: 0.00);
--       revenue          sold_total + program_rebates - sales_tax.
--     sold_total itself is unchanged: what the customer pays.
--   * serviceminder_rebate_lines: each proposal line that reads as a rebate the program pays (program),
--     one it takes back (reversal) or the business's own discount (own), for the job page's tags.
--   * serviceminder_rebate_parts: each rebate or discount part Koala has seen on a line that takes
--     money off, on how many proposals, the rule's answer, the owner's choice and what holds: the
--     owner's list on Admin > Rebate programs.
--   * app_settings rebate_revenue: who pays the rebates (shown in the app: "Energize Delaware") and
--     the owner's choices. The owner writes it, the office reads it, a crew does not (the policies
--     app_settings has had since 20261020000001: nothing new).
--
-- Owner and office only, as the sold price is: a crew and an estimator read none of the three views,
-- the public nothing. No crew view changes (crew_serviceminder_scope_view, crew_job_view,
-- crew_signed_quote_view): crews read the customer's prices, rebates as lines that take money off and
-- the customer's total, as before, never the business's revenue.
--
-- Additive and idempotent: one setting row (only when there is none), two functions, four new views,
-- and serviceminder_job_summary made again with three columns appended (its first columns as they
-- were, so main's code reads it as before). No table changes, no row of any proposal, quote,
-- appointment, job or booking changes, no trigger. Running it twice changes nothing.
-- =============================================================================

-- Who pays the rebates, and the owner's choices (none yet: the rule decides).
insert into app_settings (key, value, description) values
  ('rebate_revenue', '{"payer": "Energize Delaware", "parts": {}}'::jsonb,
   'Rebate lines from ServiceMinder: who pays the rebates, and which parts that program pays (Rebate programs page)')
on conflict (key) do nothing;

-- A part's name as the choices are kept by: small letters, every run of space one space (as every
-- part name is read: crew_serviceminder_scope_view part_key).
create or replace function serviceminder_part_key(p_name text) returns text
language sql immutable as $$
  select lower(regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g'))
$$;
comment on function serviceminder_part_key(text) is
  'A ServiceMinder part''s name in small letters, every run of space one space: what the owner''s rebate choices (app_settings rebate_revenue) are kept by.';
revoke all on function serviceminder_part_key(text) from public, anon;
grant execute on function serviceminder_part_key(text) to authenticated, service_role;

-- The rule, when the owner has not chosen: a part with "rebate" in its name is paid by the program;
-- the part named "Sales" (a bonus, a coupon) and every other part is the business's own discount.
create or replace function serviceminder_rebate_default(p_part_key text) returns text
language sql immutable as $$
  select case when p_part_key <> 'sales' and p_part_key like '%rebate%' then 'program' else 'own' end
$$;
comment on function serviceminder_rebate_default(text) is
  'Who pays for a line that takes money off under this part (serviceminder_part_key) when the owner has not chosen: program (its name has "rebate" in it and it is not "Sales") or own (the business''s own discount).';
revoke all on function serviceminder_rebate_default(text) from public, anon;
grant execute on function serviceminder_rebate_default(text) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- How each counted proposal line that moves money reads for revenue: the one place the rule lives.
-- reads_as: program (a rebate the program pays the business: amount, positive), reversal (a change
-- order's line that takes a rebate back: amount, negative), own (the business's own discount: amount,
-- positive), null (work, a fee, a line under a part of work on a change order: nothing). For the views
-- below and the server only.
-- -----------------------------------------------------------------------------
create or replace view serviceminder_rebate_line_reads as
with recursive up(id, at, depth) as (
  -- A change order's original proposal: what it changes, followed up (a change order of a change order).
  select p.id, p.change_order_for, 1 from serviceminder_proposals p where p.change_order_for is not null
  union all
  select up.id, q.change_order_for, up.depth + 1
    from up join serviceminder_proposals q on q.id = up.at
   where q.change_order_for is not null and q.change_order_for <> up.id and up.depth < 4
), orig as (
  select distinct on (up.id) up.id, up.at as original from up order by up.id, up.depth desc
), s as (
  select coalesce((select a.value -> 'parts' from app_settings a where a.key = 'rebate_revenue' and jsonb_typeof(a.value -> 'parts') = 'object'), '{}'::jsonb) as parts
), l as (
  select l.proposal_id, l.line_no, l.line_total, o.original,
         regexp_replace(btrim(l.part_name), '\s+', ' ', 'g') as part_name,
         serviceminder_part_key(l.part_name) as part_key
    from serviceminder_proposal_lines l
    left join orig o on o.id = l.proposal_id
   where l.counted and l.line_total is not null and l.line_total <> 0 and serviceminder_part_key(l.part_name) <> ''
), r as (
  select l.*,
         coalesce(case when s.parts ->> l.part_key in ('program', 'own') then s.parts ->> l.part_key end, serviceminder_rebate_default(l.part_key)) as paid_by
    from l cross join s
), w as (
  select r.*,
         -- On a change order, under a part of work: the proposal it changes prices that part as work
         -- (a line that adds money), or, for a part the program does not pay, another change order of
         -- the same proposal added it (work added, then taken off). "Sales" holds work and money side
         -- by side, so its lines are read by their sign alone.
         r.original is not null and r.part_key <> 'sales' and (
           exists (select 1 from serviceminder_proposal_lines x
                    where x.proposal_id = r.original and x.counted and x.line_total > 0 and serviceminder_part_key(x.part_name) = r.part_key)
           or (r.paid_by = 'own' and exists (
                 select 1 from orig o2 join serviceminder_proposal_lines x on x.proposal_id = o2.id
                  where o2.original = r.original and o2.id <> r.proposal_id and x.counted and x.line_total > 0
                    and serviceminder_part_key(x.part_name) = r.part_key))) as under_work
    from r
)
select w.proposal_id, w.line_no, w.part_key, w.part_name, w.line_total, w.paid_by,
       case when w.under_work then null
            when w.line_total < 0 then w.paid_by
            when w.original is not null and w.part_key <> 'sales' and w.paid_by = 'program' then 'reversal'
       end as reads_as,
       -w.line_total as amount
  from w;
comment on view serviceminder_rebate_line_reads is
  'How each counted ServiceMinder proposal line that moves money reads for revenue (the one place the rule lives): program (a rebate the program pays the business: its part is one the owner said the program pays, app_settings rebate_revenue, else one with "rebate" in its name that is not "Sales"), reversal (a change order''s line that adds money back under such a part: the rebate taken back), own (any other line that takes money off: the business''s own discount), null (nothing: work, a fee, or a change order''s line under a part of work on the proposal it changes: a take-off or a price cut, never a rebate). amount: the line''s total with its sign turned (what the program pays; negative for a reversal). For the views below and the server only.';
revoke all on table serviceminder_rebate_line_reads from public, anon, authenticated;

-- What the program pays the business for each proposal (a change order with a rebate reversed: negative).
create or replace view serviceminder_proposal_rebates as
select r.proposal_id, sum(r.amount) as program
  from serviceminder_rebate_line_reads r
 where r.reads_as in ('program', 'reversal')
 group by r.proposal_id;
comment on view serviceminder_proposal_rebates is
  'What the rebate program pays the business for each ServiceMinder proposal: its rebate lines less the rebates a change order takes back (serviceminder_rebate_line_reads). Only proposals with such a line. For serviceminder_job_summary and the server only.';
revoke all on table serviceminder_proposal_rebates from public, anon, authenticated;

-- What the owner and the office read: the lines, for the job page's tags.
create or replace view serviceminder_rebate_lines with (security_barrier = true) as
select r.proposal_id, r.line_no, r.reads_as, r.amount
  from serviceminder_rebate_line_reads r
 where r.reads_as is not null
   and (current_user not in ('anon', 'authenticated') or (has_role('owner', 'office') and not has_role('crew')));
comment on view serviceminder_rebate_lines is
  'Each ServiceMinder proposal line that reads as a rebate the program pays the business (program), a rebate a change order takes back (reversal) or the business''s own discount (own), with its amount (what the program pays; negative for a reversal). Owner and office only. Read only.';
revoke all on table serviceminder_rebate_lines from public, anon, authenticated;
grant select on table serviceminder_rebate_lines to authenticated;

-- The owner's list (Admin > Rebate programs): each rebate or discount part seen on a line that takes
-- money off, once however it is spelled (its most usual spelling), on how many proposals, the rule's
-- answer, the owner's choice (null: none) and what holds.
create or replace view serviceminder_rebate_parts with (security_barrier = true) as
with s as (
  select coalesce((select a.value -> 'parts' from app_settings a where a.key = 'rebate_revenue' and jsonb_typeof(a.value -> 'parts') = 'object'), '{}'::jsonb) as parts
), n as (
  select r.part_key, r.part_name, count(*) as lines
    from serviceminder_rebate_line_reads r
   where r.reads_as in ('program', 'own')
   group by r.part_key, r.part_name
), p as (
  select r.part_key, count(distinct r.proposal_id)::int as proposals
    from serviceminder_rebate_line_reads r
   where r.reads_as in ('program', 'own')
   group by r.part_key
)
select p.part_key,
       (select (array_agg(n.part_name order by n.lines desc, n.part_name collate "C"))[1] from n where n.part_key = p.part_key) as name,
       p.proposals,
       serviceminder_rebate_default(p.part_key) as default_paid_by,
       case when s.parts ->> p.part_key in ('program', 'own') then s.parts ->> p.part_key end as choice,
       coalesce(case when s.parts ->> p.part_key in ('program', 'own') then s.parts ->> p.part_key end, serviceminder_rebate_default(p.part_key)) as paid_by
  from p cross join s
 where current_user not in ('anon', 'authenticated') or (has_role('owner', 'office') and not has_role('crew'));
comment on view serviceminder_rebate_parts is
  'Each rebate or discount part Koala has seen on a ServiceMinder proposal line that takes money off (never a part of work a change order took off or reduced): its name as the choices are kept by (part_key), its most usual spelling, on how many proposals, the rule''s answer (default_paid_by: program or own), the owner''s saved choice (choice, null when none) and what holds (paid_by). Owner and office only. Read only.';
revoke all on table serviceminder_rebate_parts from public, anon, authenticated;
grant select on table serviceminder_rebate_parts to authenticated;

-- -----------------------------------------------------------------------------
-- Each live job in one row, for the Jobs list and the job page (as in 20261210000001: every column it
-- had, in the same order), and, appended: what the rebate program pays the business for the proposals
-- counted on the job (program_rebates), the sales tax in the sold price (sales_tax) and what the
-- business earns (revenue: sold_total + program_rebates - sales_tax). Null exactly when sold_total is.
-- -----------------------------------------------------------------------------
create or replace view serviceminder_job_summary with (security_barrier = true) as
with u as (
  select serviceminder_updates_read() as reads, serviceminder_links_read() as links
), k as (
  -- A booking whose link Koala does not know: being read while that read works (as
  -- serviceminder_links_unread), else, while updates run, not read (the job says so and asks).
  select h.job_id, bool_or(k.booking_id is not null) as links_unknown
    from serviceminder_held_bookings h
    left join serviceminder_links_unknown k on k.booking_id = h.booking_id and k.job_id = h.job_id
   group by h.job_id
), j as (
  select k.job_id, u.links and k.links_unknown as links_reading, u.reads and not u.links and k.links_unknown as links_not_read
    from k cross join u
), cu as (
  -- A booking of one of its customers on another live job whose link Koala does not know.
  select distinct h.job_id
    from serviceminder_held_bookings h
    join serviceminder_links_unknown k on k.contact_id = h.contact_id and k.job_id <> h.job_id
), t as (
  select x.job_id,
         bool_or(not x.refused and (not x.is_read or (x.in_total and x.total is null))) as pending,
         sum(x.total) filter (where x.in_total) as total,
         count(*) filter (where x.in_total) as counted,
         (array_agg(x.counted_on order by x.counted_on_day, x.counted_on) filter (where x.counted_on is not null))[1] as counted_on,
         min(x.counted_on_day) as counted_on_day,
         min(x.proposal_id) filter (where x.refused and not x.is_read) as refused_proposal,
         min(x.proposal_id) filter (where x.refused and x.is_read and x.in_total and x.total is null) as lines_refused,
         min(x.proposal_id) filter (where not x.refused and (not x.is_read or (x.in_total and x.total is null))) as pending_proposal,
         (array_agg(x.proposal_id order by x.overruled_on_day nulls last, x.proposal_id) filter (where x.overruled))[1] as overruled_proposal,
         (array_agg(x.overruled_on order by x.overruled_on_day nulls last, x.proposal_id) filter (where x.overruled))[1] as overruled_on,
         (array_agg(x.overruled_on_day order by x.overruled_on_day nulls last, x.proposal_id) filter (where x.overruled))[1] as overruled_on_day,
         -- Of the proposals whose totals make the sold price: the rebates the program pays (less any a
         -- change order takes back) and the tax.
         coalesce(sum(pr.program) filter (where x.in_total and x.total is not null), 0) as program,
         coalesce(sum(p.tax) filter (where x.in_total and x.total is not null), 0) as tax
    from serviceminder_job_tree x
    left join serviceminder_proposal_rebates pr on pr.proposal_id = x.proposal_id
    left join serviceminder_proposals p on p.id = x.proposal_id
   group by x.job_id
), v as (
  select j.job_id,
         case when coalesce(t.pending, false) or j.links_reading or coalesce(t.counted, 0) = 0 then null else t.total end as sold_total,
         greatest(coalesce(t.program, 0), 0)::numeric(12,2) as program,
         coalesce(t.tax, 0)::numeric(12,2) as tax
    from j left join t on t.job_id = j.job_id
)
select j.job_id,
       v.sold_total,
       u.reads and (coalesce(t.pending, false) or j.links_reading) as reading,
       exists (select 1 from serviceminder_job_offers o where o.job_id = j.job_id and o.kind = 'possible') as asks,
       (select min(x.choice_id::text)::uuid from serviceminder_job_mains x where x.job_id = j.job_id and x.via = 'office' and x.proposal_id is null) as no_proposal,
       (select coalesce(p.title, p.service_name)
          from serviceminder_job_tree x join serviceminder_proposals p on p.id = x.proposal_id
         where x.job_id = j.job_id and x.depth = 0 and not x.gone and not x.overruled
         order by x.in_total desc, (x.via = 'root') desc, p.accepted_on desc nulls last, p.id
         limit 1) as title,
       case when coalesce(t.counted, 0) = 0 then t.counted_on end as counted_on,
       case when coalesce(t.counted, 0) = 0 then t.counted_on_day end as counted_on_day,
       t.refused_proposal,
       t.lines_refused,
       j.links_reading,
       case when not u.reads then t.pending_proposal end as not_read,
       coalesce((select w.customers from serviceminder_jobs_waiting w where w.job_id = j.job_id), false) as customer_links_reading,
       j.links_not_read,
       t.overruled_proposal,
       t.overruled_on,
       t.overruled_on_day,
       u.reads and not u.links and cu.job_id is not null as customer_links_not_read,
       case when v.sold_total is not null then v.program end as program_rebates,
       case when v.sold_total is not null then v.tax end as sales_tax,
       (v.sold_total + v.program - v.tax)::numeric(12,2) as revenue
  from j cross join u left join t on t.job_id = j.job_id left join cu on cu.job_id = j.job_id left join v on v.job_id = j.job_id
 where current_user not in ('anon', 'authenticated') or (has_role('owner', 'office') and not has_role('crew'));
comment on view serviceminder_job_summary is
  'Each live booked job''s ServiceMinder sale in one row: the sold price, what the customer pays (null while a proposal on it or a booking''s link is being read, or none counts; the part Koala knows when ServiceMinder refused a counted proposal''s lines), being read (only while an update will read ServiceMinder), asks (possible proposals and no choice: Choose the proposal), the office''s no proposal for this job, a title, where its proposals count when none counts on it (counted_on, counted_on_day), a root ServiceMinder refused to send (refused_proposal), a counted proposal whose lines it refused to send (lines_refused), a booking whose link (the proposal it was booked from) is being read (links_reading: the job waits, never asks), and, while no update will read ServiceMinder, a proposal named on the job that Koala never read, or whose lines it never read (not_read: its price is not known); and whether a booking of its customer on another live job has a link being read (customer_links_reading: the job does not ask and is offered nothing until the next read); and, while updates run but their read of the appointment list does not work, a booking whose link Koala could not read (links_not_read: said plainly; the job asks the office); an office choice ServiceMinder''s record overrules (overruled_proposal; overruled_on, overruled_on_day: the job ServiceMinder booked it for, null when that install is no longer booked); and, while that read does not work, whether a booking of its customer on another live job has a link Koala could not read (customer_links_not_read: a proposal it is offered may be that install''s). And what the business earns (20261223000001): the rebates the rebate program pays the business for the proposals counted (program_rebates: serviceminder_rebate_line_reads; never below zero), the sales tax in the sold price (sales_tax) and revenue (sold_total + program_rebates - sales_tax); each null exactly when sold_total is. Owner and office only. Read only.';
revoke all on table serviceminder_job_summary from public, anon, authenticated;
grant select on table serviceminder_job_summary to authenticated;

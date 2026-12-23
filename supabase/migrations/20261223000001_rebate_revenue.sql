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
--     On a change order: a line under a part of work is never a rebate, whatever the owner chose: it
--     is work taken off or a price cut. A part of work is one whose lines add up to money added on
--     the proposal the change order changes or on a proposal bundled with it (its family: what it
--     hangs on, followed up through change orders and bundles). A line that adds money back under a
--     part the program pays (a rebate reversed) takes that much off what the program pays. On any
--     other proposal, a line that adds money back under a part the program pays does the same when
--     that part takes money off there on the whole (the rebate, and a line correcting it); a part
--     that only adds money is nothing.
--     The part named "Sales" holds work and money side by side (the baffles, a bonus), so on a change
--     order its lines are read with what is under Sales on the rest of the family: a line that takes
--     money off is never a rebate when there is Sales work it can be taking off (a Sales line that
--     adds money there), whatever the owner chose; with none, it follows the owner's choice. A line
--     that adds money is a rebate taken back only when the owner said the program pays Sales lines
--     and it fits a Sales line that takes money off there (the same amount, or the same words); any
--     other is Sales work added: nothing.
--     What the program pays is never below zero for everything counted on a job together (a
--     proposal, its bundled proposals, the office's other proposal and all their change orders): a
--     rebate taken back that was never given takes nothing back, and a rebate given on one of them
--     and taken back on another comes off. A change order counted on another job than the proposal it
--     changes (ServiceMinder booked an install of its own from it) takes its rebate back on its own
--     job, where its take-off counts too: that job's amount is then below zero, by no more than the
--     other job gives, so the two jobs together are right.
--     An option the customer did not choose counts nothing (as in the total); a line ServiceMinder
--     marks internal counts as it does in the total.
--   * serviceminder_job_revenue: one row a live job, beside serviceminder_job_summary and under its
--     rules (the same proposals counted, each once; null whenever the sold price is null: being read,
--     not known, none counted; the part Koala knows when ServiceMinder refused a counted proposal's
--     lines):
--       sold_total       what the customer pays, read from serviceminder_job_summary itself;
--       program_rebates  what the program pays the business for the job (below zero only on the job
--                        of a change order that takes back a rebate counted on another job);
--       sales_tax        the tax in sold_total (Delaware has none: 0.00; below zero on the job of a
--                        change order that takes taxed work off: tax given back);
--       revenue          sold_total + program_rebates - sales_tax.
--     serviceminder_job_summary is not touched: sold_total is what the customer pays, as before.
--   * serviceminder_rebate_lines: each proposal line that reads as a rebate the program pays (program),
--     one it takes back (reversal) or the business's own discount (own), for the job page's tags.
--   * serviceminder_rebate_parts: each rebate or discount part Koala has seen on a line that takes
--     money off, on how many proposals, the rule's answer, the owner's choice and what holds: the
--     owner's list on Admin > Rebate programs.
--   * app_settings rebate_revenue: who pays the rebates (shown in the app: "Energize Delaware") and
--     the owner's choices. The owner writes it, the office reads it; a crew does not (the policies
--     app_settings has had since 20261020000001), and neither does an estimator: one policy more on
--     app_settings (app_settings_rebate_revenue_read, restrictive) keeps this one row to the owner and
--     the office. Every other setting is read as before.
--
-- Owner and office only, as the sold price is: a crew and an estimator read none of the three views
-- nor the setting, the public nothing. No crew view changes (crew_serviceminder_scope_view, crew_job_view,
-- crew_signed_quote_view): crews read the customer's prices, rebates as lines that take money off and
-- the customer's total, as before, never the business's revenue.
--
-- Additive and idempotent: one setting row (only when there is none), one policy on app_settings that
-- touches that row alone, two functions and five new views. Nothing else that exists is made again or
-- altered: no table, no view production has, no row of any proposal, quote, appointment, job or
-- booking, no trigger. So the code on main works the same with this applied (it reads no such
-- setting), and every earlier migration still runs again as it did. Running it twice changes nothing.
-- =============================================================================

-- Who pays the rebates, and the owner's choices (none yet: the rule decides).
insert into app_settings (key, value, description) values
  ('rebate_revenue', '{"payer": "Energize Delaware", "parts": {}}'::jsonb,
   'Rebate lines from ServiceMinder: who pays the rebates, and which parts that program pays (Rebate programs page)')
on conflict (key) do nothing;

-- The owner and the office read it; an estimator, who reads the other settings, does not (a crew reads
-- no setting but its own two). Restrictive: it only narrows what the policies of 20261020000001 allow,
-- and only for this row. The owner writes it, as every setting (app_settings_owner_write).
drop policy if exists app_settings_rebate_revenue_read on app_settings;
create policy app_settings_rebate_revenue_read on app_settings as restrictive for select
  using (key <> 'rebate_revenue' or has_role('owner', 'office'));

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
-- reads_as: program (a rebate the program pays the business: amount, positive), reversal (a line that
-- takes a rebate back: amount, negative), own (the business's own discount: amount, positive), null
-- (work, a fee, a line under a part of work on a change order: nothing). family: what the proposal
-- hangs on, followed up through change orders and bundles (itself when it hangs on nothing): a change
-- order's lines are read with the rest of its family. For the views below and the server only.
-- -----------------------------------------------------------------------------
create or replace view serviceminder_rebate_line_reads as
with recursive up(id, at, depth) as (
  -- What a proposal hangs on, followed up: the proposal a change order changes, the proposal a
  -- bundled one is bundled with (a change order of a change order, a change order of a bundle).
  select p.id, coalesce(p.change_order_for, p.bundle_with), 1
    from serviceminder_proposals p where coalesce(p.change_order_for, p.bundle_with) is not null
  union all
  select up.id, coalesce(q.change_order_for, q.bundle_with), up.depth + 1
    from up join serviceminder_proposals q on q.id = up.at
   where coalesce(q.change_order_for, q.bundle_with) is not null and coalesce(q.change_order_for, q.bundle_with) <> up.id and up.depth < 8
), top as (
  select distinct on (up.id) up.id, up.at as family from up order by up.id, up.depth desc
), fam as (
  -- Every proposal's family, and whether it is a change order.
  select p.id, p.change_order_for is not null as change_order, coalesce(t.family, p.id) as family
    from serviceminder_proposals p left join top t on t.id = p.id
), s as (
  select coalesce((select a.value -> 'parts' from app_settings a where a.key = 'rebate_revenue' and jsonb_typeof(a.value -> 'parts') = 'object'), '{}'::jsonb) as parts
), l as (
  select l.proposal_id, l.line_no, l.line_total, f.family, f.change_order,
         regexp_replace(btrim(l.part_name), '\s+', ' ', 'g') as part_name,
         serviceminder_part_key(l.part_name) as part_key,
         serviceminder_part_key(l.description) as words_key
    from serviceminder_proposal_lines l
    join fam f on f.id = l.proposal_id
   where l.counted and l.line_total is not null and l.line_total <> 0 and serviceminder_part_key(l.part_name) <> ''
), pp as (
  -- Each part on each proposal: what its lines add up to, and whether any adds money or takes money off.
  select l.family, l.change_order, l.proposal_id, l.part_key,
         sum(l.line_total) as total, bool_or(l.line_total > 0) as adds, bool_or(l.line_total < 0) as takes
    from l group by l.family, l.change_order, l.proposal_id, l.part_key
), fp as (
  -- Each part in each family: priced as work on a proposal that is no change order (its lines there
  -- add up to money added), and the proposals (all; the change orders) with a line that adds money
  -- under it (how many, and one of them: "another than this one" is more than one, or one that is
  -- not this one).
  select pp.family, pp.part_key,
         coalesce(bool_or(not pp.change_order and pp.total > 0), false) as work,
         count(*) filter (where pp.adds) as adds_n, min(pp.proposal_id) filter (where pp.adds) as adds_one,
         count(*) filter (where pp.adds and pp.change_order) as co_adds_n, min(pp.proposal_id) filter (where pp.adds and pp.change_order) as co_adds_one
    from pp group by pp.family, pp.part_key
), r as (
  select l.*,
         coalesce(case when s.parts ->> l.part_key in ('program', 'own') then s.parts ->> l.part_key end, serviceminder_rebate_default(l.part_key)) as paid_by
    from l cross join s
), w as (
  select r.*,
         -- On a change order, under a part of work. A part other than "Sales": a proposal of the
         -- family that is no change order (the one it changes, one bundled with it) prices the part
         -- as work (its lines under the part add up to money added: work with a promotion under it is
         -- still work; a rebate with a line correcting it is not), or, for a part the program does not
         -- pay, another change order of the family added it (work added, then taken off). "Sales",
         -- which holds work and money side by side: a line that takes money off, when the rest of the
         -- family has Sales work it can be taking off (a Sales line that adds money).
         case when not r.change_order then false
              when r.part_key = 'sales' then r.line_total < 0 and (fp.adds_n > 1 or (fp.adds_n = 1 and fp.adds_one <> r.proposal_id))
              else fp.work or (r.paid_by = 'own' and (fp.co_adds_n > 1 or (fp.co_adds_n = 1 and fp.co_adds_one <> r.proposal_id)))
         end as under_work,
         -- A line that adds money back under a part the program pays: a rebate taken back.
         --   * On a change order, under a part other than "Sales": always (when it is no part of work).
         --   * On a change order, under "Sales": only when it fits a Sales line that takes money off
         --     on a proposal of the family that is no change order (the same amount, or the same
         --     words): the bonus taken back. Any other is Sales work added.
         --   * On a proposal that is no change order, under a part other than "Sales": when the part
         --     takes money off there on the whole (the rebate, and a line correcting it); nothing when
         --     the part only adds money (a fee, work). Under "Sales" there: never (Sales work).
         case when r.line_total < 0 or r.paid_by <> 'program' then false
              when r.change_order and r.part_key = 'sales' then exists (
                select 1 from l x
                 where x.family = r.family and not x.change_order and x.part_key = 'sales' and x.line_total < 0
                   and (x.line_total = -r.line_total or (r.words_key <> '' and x.words_key = r.words_key)))
              when r.change_order then true
              when r.part_key = 'sales' then false
              else own.takes and own.total <= 0
         end as takes_back
    from r
    join fp on fp.family = r.family and fp.part_key = r.part_key
    join pp own on own.proposal_id = r.proposal_id and own.part_key = r.part_key
)
select w.proposal_id, w.line_no, w.part_key, w.part_name, w.line_total, w.paid_by,
       case when w.under_work then null
            when w.line_total < 0 then w.paid_by
            when w.takes_back then 'reversal'
       end as reads_as,
       -w.line_total as amount,
       w.family
  from w;
comment on view serviceminder_rebate_line_reads is
  'How each counted ServiceMinder proposal line that moves money reads for revenue (the one place the rule lives): program (a rebate the program pays the business: its part is one the owner said the program pays, app_settings rebate_revenue, else one with "rebate" in its name that is not "Sales"), reversal (a line that adds money back under such a part: the rebate taken back; on a change order, or on a proposal where that part takes money off on the whole; under "Sales" on a change order only when it fits a Sales line that takes money off on the proposal it changes or one bundled with it: the same amount or the same words), own (any other line that takes money off: the business''s own discount), null (nothing: work, a fee, or a change order''s line under a part of work: a take-off or a price cut, never a rebate; a part of work is one whose lines add up to money added on the proposal the change order changes or one bundled with it; under "Sales", a change order''s line that takes money off when the rest of its family has a Sales line that adds money: Sales work it can be taking off). amount: the line''s total with its sign turned (what the program pays; negative for a reversal). family: what the proposal hangs on, followed up through change orders and bundles; itself when it hangs on nothing. For the views below and the server only.';
revoke all on table serviceminder_rebate_line_reads from public, anon, authenticated;

-- What the program pays the business for each proposal (a change order with a rebate reversed: negative).
create or replace view serviceminder_proposal_rebates as
select r.proposal_id, sum(r.amount) as program
  from serviceminder_rebate_line_reads r
 where r.reads_as in ('program', 'reversal')
 group by r.proposal_id;
comment on view serviceminder_proposal_rebates is
  'What the rebate program pays the business for each ServiceMinder proposal by its own lines: its rebate lines less the rebates it takes back (serviceminder_rebate_line_reads; below zero for a change order that takes a rebate back). Only proposals with such a line. For serviceminder_job_revenue and the server only.';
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
-- What each live job sold in ServiceMinder earns, one row a job, for the Jobs list and the job page:
-- the sold price as serviceminder_job_summary has it (sold_total: what the customer pays; read from
-- that view itself, so the two never differ), what the rebate program pays the business for the
-- proposals whose totals make that price (program_rebates), the sales tax in it (sales_tax) and the
-- revenue (sold_total + program_rebates - sales_tax). The three are null exactly when sold_total is:
-- being read, not known, none counted.
-- What the program pays is never below zero for everything counted on a job together: the proposal,
-- its bundled proposals, the office's other proposal and all their change orders (a rebate taken back
-- that was never given takes nothing back; a rebate one of them gives and another takes back comes
-- off). That is the job's amount, nearly always. When a proposal that hangs on a job is counted on
-- another (a change order ServiceMinder booked an install of its own from, on an earlier day), the
-- two jobs are read together: the rebate it takes back comes off on its own job, where its take-off
-- is counted too. That job's amount is below zero, by no more than the other job gives, and the two
-- jobs together give what the same proposals give on one job.
-- A view of its own, beside the summary: no view production has is made again (Postgres lets no
-- older file take a column back off a view, and 20261210000001 stays runnable as it is).
-- -----------------------------------------------------------------------------
create or replace view serviceminder_job_revenue with (security_barrier = true) as
with recursive tree as materialized (
  -- Each live job's proposals (serviceminder_job_tree), read once for every use below.
  select x.job_id, x.proposal_id, x.in_total, x.total, x.counted_on from serviceminder_job_tree x
), c as (
  -- The proposals whose totals make a sold price: counted on the job, each once, their lines read.
  select x.job_id, x.proposal_id from tree x where x.in_total and x.total is not null
), g as (
  -- What the program pays for everything counted on each job together (below zero: more taken back
  -- than given there).
  select c.job_id, sum(pr.program) as part
    from c join serviceminder_proposal_rebates pr on pr.proposal_id = c.proposal_id
   group by c.job_id
), e as (
  -- Jobs read together: a proposal that hangs on one is counted on the other.
  select x.job_id as a, x.counted_on as b from tree x where x.counted_on is not null
  union
  select x.counted_on, x.job_id from tree x where x.counted_on is not null
), reach(job_id, other) as (
  select g.job_id, g.job_id from g
  union
  select reach.job_id, e.b from reach join e on e.a = reach.other
), k as (
  select reach.job_id, min(reach.other::text) as together from reach group by reach.job_id
), h as (
  -- Never below zero for the jobs read together: what a job takes back is held to what the others
  -- give (job by job, in a fixed order, when more than one takes back). A job read alone: never
  -- below zero.
  select g.job_id,
         case when g.part >= 0 then g.part
              else -least(-g.part,
                          greatest(coalesce(sum(g.part) filter (where g.part > 0) over (partition by k.together), 0)
                                   - coalesce(sum(-g.part) filter (where g.part < 0)
                                                over (partition by k.together order by g.job_id rows between unbounded preceding and 1 preceding), 0),
                                   0))
         end as program
    from g join k on k.job_id = g.job_id
), t as (
  select c.job_id, coalesce(sum(p.tax), 0) as tax
    from c join serviceminder_proposals p on p.id = c.proposal_id
   group by c.job_id
)
select s.job_id,
       s.sold_total,
       case when s.sold_total is not null then coalesce(h.program, 0)::numeric(12,2) end as program_rebates,
       case when s.sold_total is not null then coalesce(t.tax, 0)::numeric(12,2) end as sales_tax,
       (s.sold_total + coalesce(h.program, 0) - coalesce(t.tax, 0))::numeric(12,2) as revenue
  from serviceminder_job_summary s
  left join h on h.job_id = s.job_id
  left join t on t.job_id = s.job_id
 where current_user not in ('anon', 'authenticated') or (has_role('owner', 'office') and not has_role('crew'));
comment on view serviceminder_job_revenue is
  'What each live booked job sold in ServiceMinder earns, one row a job: the sold price, what the customer pays (sold_total, as serviceminder_job_summary has it), the rebates the rebate program pays the business for the proposals whose totals make that price (program_rebates: serviceminder_rebate_line_reads; never below zero for everything counted on the job together, so below zero only on the job of a change order that takes back a rebate counted on another job, and by no more than that job gives), the sales tax in the price (sales_tax) and the revenue (sold_total + program_rebates - sales_tax); the three null exactly when sold_total is. With a counted proposal whose lines ServiceMinder refused (serviceminder_job_summary.lines_refused), each is only the part Koala knows. Owner and office only. Read only.';
revoke all on table serviceminder_job_revenue from public, anon, authenticated;
grant select on table serviceminder_job_revenue to authenticated;

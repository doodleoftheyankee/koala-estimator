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
--     A change order's lines are read with the proposals it is read with: its family (what it hangs
--     on, followed up through change orders and bundles, and everything else that hangs on that) and
--     everything in scope on a job it is listed on (the job's other proposal, the one the office
--     added, with its bundles and change orders).
--     A part holds money alone among those proposals, never work (a rebate, an incentive), when none
--     of them that is no change order prices it as work (its lines under the part add up to money
--     added) and one has it taking money off on the whole; or, when none that is no change order has
--     a line under it at all, when the change order written first with a line under it (ServiceMinder
--     numbers proposals as they are written: the lowest Id) has it taking money off on the whole (a
--     rebate given on a change order; a fee or work a change order adds is no such part).
--     A change order's line that takes money off under a part of work is never a rebate, whatever
--     the owner chose: it is work taken off or a price cut. A part of work is one that another of
--     those proposals prices as work (one that is no change order) or, unless the part holds money
--     alone, that another change order adds work under.
--     A change order's line that adds money is a rebate taken back only when there is a rebate to
--     take back. Under a part with "rebate" in its name: when the part holds money alone among those
--     proposals (else it is a fee or work added: nothing). Under a part the owner chose: when the
--     part holds money alone there (an incentive), or, for a part of work with a utility rebate
--     written under it, when the line fits a line that takes money off under that part on one of
--     those proposals that is no change order (the same amount, or the same words); any other is work
--     added: nothing. So work a change order adds under a part the owner marked is work, and the
--     rebate written beside it is the program's.
--     On any other proposal, a line that adds money back under a part the program pays is a rebate
--     taken back when that part takes money off there on the whole (the rebate, and a line
--     correcting it); a part that only adds money is nothing.
--     The part named "Sales" holds work and money side by side (the baffles, a bonus), so on a change
--     order its lines are read with what is under Sales on those proposals: a line that takes money
--     off is never a rebate when there is Sales work it can be taking off (a Sales line that adds
--     money there), whatever the owner chose; with none, it follows the owner's choice. A line that
--     adds money is a rebate taken back only when the owner said the program pays Sales lines and it
--     fits a Sales line that takes money off there (the same amount, or the same words); any other
--     is Sales work added: nothing.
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
-- hangs on, followed up through change orders and bundles (itself when it hangs on nothing).
-- A change order's lines are read with the proposals it is read with: its family, and everything in
-- scope on a job it is listed on (the job's other proposal, its bundles, every change order of them).
-- For the views below and the server only.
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
), tree as materialized (
  -- Each live job's proposals (serviceminder_job_tree), read once for the two uses below.
  select x.job_id, x.proposal_id, x.in_scope, x.overruled from serviceminder_job_tree x
), peer as (
  -- The proposals a proposal is read with (itself among them): its family, and everything in scope on
  -- a job it is listed on. A job's two proposals are two families: the office's "Also accepted" one
  -- and ServiceMinder's own, each with its bundles and change orders.
  select a.id, b.id as peer from fam a join fam b on b.family = a.family
  union
  select a.proposal_id, b.proposal_id from tree a join tree b on b.job_id = a.job_id
   where not a.overruled and b.in_scope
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
  select l.change_order, l.proposal_id, l.part_key,
         sum(l.line_total) as total, bool_or(l.line_total > 0) as adds, bool_or(l.line_total < 0) as takes
    from l group by l.change_order, l.proposal_id, l.part_key
), pk as (
  -- Each part among the proposals a proposal is read with (the proposal itself too):
  --   priced   one that is no change order prices it as work: its lines under the part add up to
  --            money added (work with a promotion under it is still work; a rebate with a line
  --            correcting it is not);
  --   added    one that is no change order has a line that adds money under it (for "Sales", which
  --            holds work and money side by side);
  --   money    the part holds money alone there, never work (a rebate, an incentive): none that is no
  --            change order prices it as work, and one has it taking money off on the whole (the
  --            rebate, and a line correcting it); or none that is no change order has a line under it
  --            at all, and the change order written first with a line under it (ServiceMinder numbers
  --            proposals as they are written: the lowest Id) has it taking money off on the whole (a
  --            rebate given on a change order; work or a fee a change order adds is no such part).
  select k.id, k.part_key, k.priced, k.added,
         not k.priced and (k.rebate_only or coalesce(k.first_change_order_takes, false)) as money
    from (
      select e.id, pp.part_key,
             bool_or(not pp.change_order and pp.total > 0) as priced,
             bool_or(not pp.change_order and pp.adds) as added,
             bool_or(not pp.change_order and pp.takes and pp.total <= 0) as rebate_only,
             (array_agg(pp.takes and pp.total <= 0 order by pp.proposal_id) filter (where pp.change_order))[1] as first_change_order_takes
        from peer e join pp on pp.proposal_id = e.peer
       group by e.id, pp.part_key
    ) k
), r as (
  -- named: the rule itself calls the part a rebate (its name says so). Any other part the program
  -- pays is one the owner chose: a part that can hold work and rebates side by side, as "Sales" does.
  select l.*,
         coalesce(case when s.parts ->> l.part_key in ('program', 'own') then s.parts ->> l.part_key end, serviceminder_rebate_default(l.part_key)) as paid_by,
         serviceminder_rebate_default(l.part_key) = 'program' as named
    from l cross join s
), fit as (
  -- A change order's line that adds money under a part the owner chose (or "Sales") and fits a line
  -- that takes money off under that part on a proposal it is read with that is no change order: the
  -- same amount, or the same words.
  select distinct r.proposal_id, r.line_no
    from r
    join peer e on e.id = r.proposal_id
    join l x on x.proposal_id = e.peer and x.part_key = r.part_key
   where r.change_order and r.line_total > 0 and r.paid_by = 'program' and not r.named
     and not x.change_order and x.line_total < 0
     and (x.line_total = -r.line_total or (r.words_key <> '' and x.words_key = r.words_key))
), v as (
  select r.*, pk.priced, pk.added, pk.money,
         -- A change order's line that adds money back under a part the program pays: a rebate taken
         -- back only when there is a rebate to take back.
         --   * Under "Sales": it fits a Sales line that takes money off on a proposal it is read with
         --     that is no change order (the same amount, or the same words). Any other is Sales work.
         --   * Under a part named a rebate: the part holds money alone among the proposals it is read
         --     with (the rebate given, here or there). Else it is a fee or work added.
         --   * Under a part the owner chose: the part holds money alone there (an incentive), or the
         --     line fits a line that takes money off under that part on one of them that is no change
         --     order (a utility rebate written under a part of work). Any other is work added.
         r.change_order and r.line_total > 0 and r.paid_by = 'program'
           and case when r.part_key = 'sales' then fit.proposal_id is not null
                    when r.named then pk.money
                    else pk.money or fit.proposal_id is not null
               end as takes_back
    from r
    join pk on pk.id = r.proposal_id and pk.part_key = r.part_key
    left join fit on fit.proposal_id = r.proposal_id and fit.line_no = r.line_no
), cw as (
  -- The change orders that add work under a part: a line that adds money and takes no rebate back.
  select distinct v.proposal_id, v.part_key from v where v.change_order and v.line_total > 0 and not v.takes_back
), cwk as (
  -- Each part another change order read with the proposal adds work under.
  select distinct e.id, cw.part_key from peer e join cw on cw.proposal_id = e.peer where e.peer <> e.id
), w as (
  select v.*, own.total as own_total, own.takes as own_takes,
         -- On a change order, under a part of work, whatever the owner chose: among the other
         -- proposals it is read with, one that is no change order prices the part as work, or, unless
         -- the part holds money alone there, a change order adds work under it. "Sales", which holds
         -- work and money side by side: one that is no change order has a Sales line that adds money,
         -- or a change order adds Sales work.
         v.change_order and case when v.part_key = 'sales' then v.added or cwk.id is not null
                                 else v.priced or (not v.money and cwk.id is not null) end as under_work
    from v
    join pp own on own.proposal_id = v.proposal_id and own.part_key = v.part_key
    left join cwk on cwk.id = v.proposal_id and cwk.part_key = v.part_key
)
select w.proposal_id, w.line_no, w.part_key, w.part_name, w.line_total, w.paid_by,
       case -- A change order's line that takes money off: work taken off or a price cut under a part of
            -- work (nothing); else a rebate or a discount, as the part is paid.
            when w.change_order and w.line_total < 0 then case when not w.under_work then w.paid_by end
            -- A change order's line that adds money: a rebate taken back, else work or a fee.
            when w.change_order then case when w.takes_back then 'reversal' end
            -- Any other proposal: a line that takes money off is a rebate or a discount, as the part is
            -- paid; a line that adds money back under a part the program pays is a rebate taken back
            -- when that part takes money off there on the whole (never under "Sales": Sales work).
            when w.line_total < 0 then w.paid_by
            when w.paid_by = 'program' and w.part_key <> 'sales' and w.own_takes and w.own_total <= 0 then 'reversal'
       end as reads_as,
       -w.line_total as amount,
       w.family
  from w;
comment on view serviceminder_rebate_line_reads is
  'How each counted ServiceMinder proposal line that moves money reads for revenue (the one place the rule lives): program (a rebate the program pays the business: a line that takes money off whose part is one the owner said the program pays, app_settings rebate_revenue, else one with "rebate" in its name that is not "Sales"), reversal (a line that adds money back under such a part: the rebate taken back), own (any other line that takes money off: the business''s own discount), null (nothing: work, a fee). A change order''s lines are read with the proposals it is read with (its family, and everything in scope on a job it is listed on). A part holds money alone among those proposals, never work, when none that is no change order prices it as work (its lines under the part add up to money added) and one has it taking money off on the whole, or, when none that is no change order has a line under it, when the change order written first with a line under it (the lowest Id) has it taking money off on the whole. A change order''s line that takes money off under a part of work is nothing, whatever the owner chose (a take-off or a price cut, never a rebate): a part of work is one that another of those proposals prices as work (one that is no change order; under "Sales": a Sales line that adds money) or, unless the part holds money alone, that another change order adds work under. Its line that adds money is a reversal only when there is a rebate to take back: under a part with "rebate" in its name, when the part holds money alone there; under a part the owner chose, when the part holds money alone there or the line fits a line that takes money off under that part on one of them that is no change order (the same amount or the same words); under "Sales", only when it fits so; any other is work or a fee added. On a proposal that is no change order, a line that adds money back under a part the program pays is a reversal when that part takes money off there on the whole. amount: the line''s total with its sign turned (what the program pays; negative for a reversal). family: what the proposal hangs on, followed up through change orders and bundles; itself when it hangs on nothing. For the views below and the server only.';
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

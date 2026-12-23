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
--     has "rebate" in it, it is not the part named "Sales" and its name does not say it is a fee (the
--     word "fee": a "Rebate Paperwork Fee" is a charge of the business's) (serviceminder_rebate_default).
--     The part named "Sales" is two kinds of line, each with a choice of its own. A Sales line that
--     takes money off and says "rebate" in its words ("Bonus Rebate (Valid until 12/31)", "25% Bonus
--     Rebate") is a bonus rebate, and the program pays it too (the owner's answer): it is kept by
--     "sales: rebate". Any other Sales line, and one whose words say it is a fee ("Rebate paperwork
--     fee"), is kept by "sales" (serviceminder_rebate_line_key).
--     Every other line that takes money off is the business's own discount: a coupon or a price cut
--     under "Sales", a discount, a reduction, a fee waived.
--     A change order's lines are read with the proposals it is read with: its family (what it hangs
--     on, followed up through change orders and bundles, and everything else that hangs on that) and
--     everything in scope on a job it is listed on (the job's other proposal, the one the office
--     added, with its bundles and change orders). An accepted change order is not read with
--     another one the customer never accepted: that one is in no sold price and says nothing of it.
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
--     take back. Under a part with "rebate" in its name that the program pays (by the rule, or the
--     owner said so): when the part holds money alone among those proposals; or when a rebate was
--     given among them under any part the program pays and none of them that is no change order
--     prices this part as work. So a rebate taken back under another part than the one that gave it
--     ("Rebate Reversal", "Rebate Adjustment", another rebate's part) comes off too. A part whose
--     name says it is a fee is not paid by the program until the owner says so: a fee a change order
--     adds is a fee. The owner's list shows each part with "rebate" in its name that a change order
--     adds money under this way, with the choice "This takes a rebate back" (the program: "program")
--     or "This is a fee we charge" (the business's own: "own").
--     Under any other part the owner chose: when the part holds money alone there (an incentive),
--     or, for a part of work with a utility rebate written under it, when the line fits a line that
--     takes money off under that part on one of those proposals that is no change order (the same
--     amount, or the same words); any other is work added: nothing. So work a change order adds
--     under a part the owner marked is work, and the rebate written beside it is the program's.
--     On any other proposal, a line that adds money back under a part the program pays is a rebate
--     taken back when that part takes money off there on the whole (the rebate, and a line
--     correcting it); a part that only adds money is nothing.
--     A bonus rebate under "Sales" is known by its own words, so on a change order it is a rebate
--     whatever Sales work there is, unless it takes off Sales work that mentions the rebate
--     ("Baffles the rebate asks for") on a proposal it is read with that is no change order: it has
--     that work line's words; or, when it does not say "bonus" (a bonus room aside), the same words
--     but for sizes and words of removal ("Remove baffles the rebate asks for"), or exactly that
--     work line's amount. Such work a change order added is told the same way. A change order's Sales
--     line that adds money and says "rebate" (and is no fee) is either: work, when it has that work's
--     words, or says nothing of a rebate taken back ("Baffles required by rebate"); a rebate taken back,
--     when a rebate was given among those proposals and it says so ("Bonus rebate", "Rebate reduced",
--     "Utility rebate": serviceminder_says_rebate_back), or is exactly the amount of a rebate given
--     there, or has the words that name one. One that does not say "rebate" is a bonus rebate taken back
--     when it is exactly the amount of a bonus rebate there and says "bonus" (not a bonus room) or
--     nothing. On any other proposal a Sales line that adds money corrects
--     a bonus rebate only with the same amount or the same words; any other is Sales work.
--     The other lines of the part named "Sales" are work and money side by side (the baffles, a
--     coupon), so on a change order they are read with what is under Sales on those proposals: a line
--     that takes money off is never a rebate when there is Sales work it can be taking off (a Sales
--     line that adds money there), whatever the owner chose; with none, it follows the owner's choice. A line that
--     adds money is a rebate taken back only when the owner said the program pays these lines and it
--     fits a Sales line that takes money off there (the same amount, or the same words); any other
--     is Sales work added: nothing.
--     What the program pays is never below zero for everything counted on a job together (a
--     proposal, its bundled proposals, the office's other proposal and all their change orders): a
--     rebate taken back that was never given takes nothing back, and a rebate given on one of them
--     and taken back on another comes off. A change order counted on another job than the proposal it
--     changes (ServiceMinder booked an install of its own from it) takes its rebate back on its own
--     job, where its take-off counts too: that job's amount is then below zero, by no more than the
--     other job gives, so the two jobs together are right. While Koala has not the lines of a
--     proposal such a line depends on (ServiceMinder refused them, or they are not read yet), what the
--     program pays on that job and its revenue are not known (null; waits_for says which proposal).
--     An option the customer did not choose counts nothing (as in the total); a line ServiceMinder
--     marks internal counts as it does in the total.
--   * serviceminder_job_revenue(jobs): one row for each live job asked for, beside
--     serviceminder_job_summary and under its rules (the same proposals counted, each once; null
--     whenever the sold price is null: being read, not known, none counted; the part Koala knows when
--     ServiceMinder refused a counted proposal's lines; program_rebates and revenue null too while
--     waits_for names a proposal):
--       sold_total       what the customer pays, read from serviceminder_job_summary itself;
--       program_rebates  what the program pays the business for the job (below zero only on the job
--                        of a change order that takes back a rebate counted on another job);
--       sales_tax        the tax in sold_total (Delaware has none: 0.00; below zero on the job of a
--                        change order that takes taxed work off: tax given back);
--       revenue          sold_total + program_rebates - sales_tax.
--     serviceminder_job_summary is not touched: sold_total is what the customer pays, as before.
--   * serviceminder_rebate_lines(proposals): each line of the proposals asked for that reads as a
--     rebate the program pays (program), one it takes back (reversal) or the business's own discount
--     (own), for the job page's tags.
--   * serviceminder_rebate_parts(): each rebate or discount part Koala has seen on a line that takes
--     money off, and each part with "rebate" in its name that a change order adds money under
--     (adds_only, when no line of it takes money off), on how many proposals, the rule's answer, the
--     owner's choice and what holds: the owner's list on Admin > Rebate programs.
--   * These are functions, never views, for two reasons. Each reads only the proposals it is asked
--     about and the ones they are read with, so a job's revenue costs the same however many
--     proposals Koala holds. And each carries "jit = off": Postgres otherwise compiles the plan of a
--     query this size before running it, once its cost estimate passes a threshold, and that compile
--     took 13 to 17 seconds where the query itself takes well under one (measured with 4,000
--     proposals; tests/sql/9l_rebate_revenue_speed.test.sql holds each read to 2 seconds with 5,000).
--     A view cannot carry a setting; a function can.
--   * app_settings rebate_revenue: who pays the rebates (shown in the app: "Energize Delaware") and
--     the owner's choices. The owner writes it, the office reads it; a crew does not (the policies
--     app_settings has had since 20261020000001), and neither does an estimator: one policy more on
--     app_settings (app_settings_rebate_revenue_read, restrictive) keeps this one row to the owner and
--     the office. Every other setting is read as before.
--
-- Owner and office only, as the sold price is: a crew and an estimator read nothing through the three
-- functions nor the setting, the public nothing. No crew view changes (crew_serviceminder_scope_view, crew_job_view,
-- crew_signed_quote_view): crews read the customer's prices, rebates as lines that take money off and
-- the customer's total, as before, never the business's revenue.
--
-- Additive and idempotent: one setting row (only when there is none), one policy on app_settings that
-- touches that row alone, and nine new functions. Nothing else that exists is made again or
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

-- What the owner's choice for a line is kept by: its part (serviceminder_part_key), and under the part
-- named "Sales" one of two: "sales: rebate" when the line's words say "rebate" and not that it is a fee
-- (a bonus rebate), else "sales" (a coupon, a price cut, a rebate paperwork fee, work).
create or replace function serviceminder_rebate_line_key(p_part_name text, p_description text) returns text
language sql immutable as $$
  select case when serviceminder_part_key(p_part_name) = 'sales' and p_description ~* 'rebate' and p_description !~* '\mfees?\M' then 'sales: rebate'
              else serviceminder_part_key(p_part_name) end
$$;
comment on function serviceminder_rebate_line_key(text, text) is
  'What the owner''s rebate choice for a ServiceMinder line is kept by: its part''s name (serviceminder_part_key), and for the part named "Sales": "sales: rebate" when the line''s words say "rebate" and not that it is a fee (a "Bonus Rebate"), else "sales".';
revoke all on function serviceminder_rebate_line_key(text, text) from public, anon;
grant execute on function serviceminder_rebate_line_key(text, text) to authenticated, service_role;

-- The words of a Sales line without what a change order says differently of the same work: small letters,
-- no numbers or signs, no words of removal ("remove", "credit for"), no joining words. So "Remove
-- baffles required by the rebate 10 EA" and "Baffles required by rebate 20 EA" are the same words.
create or replace function serviceminder_take_off_words(p_description text) returns text
language sql immutable as $$
  select btrim(regexp_replace(regexp_replace(regexp_replace(lower(coalesce(p_description, '')), '[^a-z]+', ' ', 'g'),
    '\m(remov(e|es|ed|ing|al)|delet(e|ed|ing)|tak(e|en|ing) (off|out)|took (off|out)|cancel|cancell?ed|omit|omitted|drop|dropped|deduct|deducted|credit|credited|reduc(e|ed|ing)|less|minus|fewer|no longer|partial|part of|for|of|the|a|an)\M', ' ', 'g'),
    '\s+', ' ', 'g'))
$$;
comment on function serviceminder_take_off_words(text) is
  'A ServiceMinder line''s words without numbers, signs, words of removal ("remove", "credit for") and joining words: how a change order''s line under "Sales" that takes work off is matched to that work when it says it in slightly different words.';
revoke all on function serviceminder_take_off_words(text) from public, anon;
grant execute on function serviceminder_take_off_words(text) to authenticated, service_role;

-- Whether a Sales line that says "rebate" and adds money on a change order says, in its own words, that a
-- rebate is taken back: it says "bonus" (a bonus rebate; a bonus room is a room); it says of the rebate
-- that it is reversed, reduced, taken back, adjusted ("Rebate reduced", "Reversal of the attic rebate");
-- or it names a rebate and nothing else ("Utility rebate"). "Remove the old insulation, required for the
-- rebate" says none of these: it is work.
create or replace function serviceminder_says_rebate_back(p_description text) returns boolean
language sql immutable as $$
  select coalesce(
    x.d ~ '\mbonus(?!\s+rooms?\M)'
    or x.d ~ '\mrebates?[ :(-]+((is|was|has|have|been|being|amount|now|the)[ ]+)*(revers|tak(en|e|ing) (back|off|out|away)|took back|reduc|remov|adjust|correct(ed|ion)|cancel|den(y|ied|ial)|declin|lost|refund|returned|void|withdr|revok|claw|expir|ended|no longer|not (given|paid|approved|allowed|eligible|offered|available)|lower|(less|off|gone)\M)'
    or x.d ~ ('\m(revers(e|ed|al|ing)|(tak(en|e|ing)|took) back|reduc(e|ed|ing|tion)|remov(e|ed|al|ing)|adjust(ed|ment|ing)?|correct(ed|ion|ing)?|cancel[a-z]*|den(y|ied|ial)|declined?|los(t|s|e)|refund(ed)?|returned|void(ed)?|withdr[a-z]+|revoked?|less|lower(ed)?|no longer|(adjustment|correction|change) (to|for)|not (eligible|approved) for)'
              || '[ ]+((of|the|a|an|this|part|some|all)[ ]+)*((air seal(ing)?|attic|walls?|rim joists?|crawl ?space|foundation|basement|floor|insulation|state|utility|program|energy|r[- ]?[0-9]+)[ ]+)*rebates?\M')
    or (x.named ~ '^([a-z0-9-]+ ){0,3}rebates?$' and x.named !~ '\m(for|by|per|with|to|from|on|in|as|under|require[sd]?|need(s|ed)?|asks?|asked|meets?|gets?)\M'), false)
    from (select regexp_replace(lower(coalesce(p_description, '')), '\s+', ' ', 'g') as d,
                 btrim(regexp_replace(regexp_replace(lower(coalesce(p_description, '')), '\([^)]*\)', ' ', 'g'), '[^a-z0-9-]+', ' ', 'g')) as named) x
$$;
comment on function serviceminder_says_rebate_back(text) is
  'Whether the words of a ServiceMinder line under "Sales" that says "rebate" and adds money on a change order say that a rebate is taken back: a bonus rebate, a rebate reversed, reduced, taken back or adjusted, or the name of a rebate and nothing else. Work whose words mention the rebate says none of these.';
revoke all on function serviceminder_says_rebate_back(text) from public, anon;
grant execute on function serviceminder_says_rebate_back(text) to authenticated, service_role;

-- The rule, when the owner has not chosen: a part with "rebate" in its name is paid by the program,
-- and so is a bonus rebate under "Sales" ("sales: rebate"); the other lines of the part named "Sales"
-- (a coupon, a price cut), a part whose name says it is a fee (the word "fee" or
-- "fees": a "Rebate Paperwork Fee" is a charge of the business's) and every other part is the
-- business's own.
create or replace function serviceminder_rebate_default(p_part_key text) returns text
language sql immutable as $$
  select case when p_part_key <> 'sales' and p_part_key like '%rebate%' and p_part_key !~ '\mfees?\M' then 'program' else 'own' end
$$;
comment on function serviceminder_rebate_default(text) is
  'Who pays for a line kept by this (serviceminder_rebate_line_key) when the owner has not chosen: program (it has "rebate" in it, which a bonus rebate under "Sales" has ("sales: rebate") and "sales" has not, and its name does not say it is a fee: the word "fee" or "fees") or own (the business''s own: a discount, a fee).';
revoke all on function serviceminder_rebate_default(text) from public, anon;
grant execute on function serviceminder_rebate_default(text) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- How each counted line of the proposals asked for (p_proposals; null: every proposal) that moves
-- money reads for revenue: the one place the rule lives.
-- reads_as: program (a rebate the program pays the business: amount, positive), reversal (a line that
-- takes a rebate back: amount, negative), own (the business's own discount: amount, positive), null
-- (work, a fee, a line under a part of work on a change order: nothing).
-- asks: a change order's line that adds money under a part with "rebate" in its name that neither
-- holds money alone nor is priced as work among the proposals it is read with: the owner's choice
-- for the part says whether it takes a rebate back or is a fee (the owner's list shows such parts).
-- A change order's lines are read with the proposals it is read with: its family (what it hangs on,
-- followed up through change orders and bundles, and everything else that hangs on that) and
-- everything in scope on a job it is listed on (the job's other proposal, its bundles, every change
-- order of them). Only change orders are read with other proposals: any other proposal's lines read
-- by themselves. So the lines read are those of the proposals asked for, of what their change orders
-- are read with, and of what those change orders are read with in turn: never every line Koala holds
-- to answer for one job.
-- part_key is what the owner's choice for the line is kept by (serviceminder_rebate_line_key: the part;
-- under "Sales", "sales: rebate" for a bonus rebate and "sales" for any other line).
-- part_name is the name as ServiceMinder wrote it.
-- waits_for: a change order's line whose reading depends on an accepted proposal it is read with that
-- Koala has not the lines of (ServiceMinder refused them, they are not read yet, or Koala never read
-- the proposal at all): that proposal's Id. How the line reads is then not known: a rebate it takes back
-- may be on that proposal. Null for every other line. For the functions below only.
--
-- Notes on its parts, kept here so that the function alone fits one part of the release (at most
-- 24,000 bytes: scripts/split-migration.mjs).
-- peer: The proposals each change order is read with (itself among them): its family, and everything in
-- scope on a job it is listed on. A job's two proposals are two families: the office's "Also
-- accepted" one and ServiceMinder's own, each with its bundles and change orders. An accepted change
-- order is read with what it changes, followed up, and with those of its family that are accepted too
-- (and still in ServiceMinder): another change order the customer never accepted is in no sold price,
-- and says nothing of how this one reads. One that is not accepted itself counts nothing: it is read
-- with its whole family, for the owner's list.
-- pk: Each part among the proposals a change order is read with (the change order itself too):
--   priced   one that is no change order prices it as work: its lines under the part add up to
--            money added (work with a promotion under it is still work; a rebate with a line
--            correcting it is not);
--   added    one that is no change order has a line that adds money under it (for "Sales", which
--            holds work and money side by side);
--   taken    one that is no change order has a line that takes money off under it;
--   money    the part holds money alone there, never work (a rebate, an incentive): none that is no
--            change order prices it as work, and one has it taking money off on the whole (the
--            rebate, and a line correcting it); or none that is no change order has a line under it
--            at all, and the change order written first with a line under it (ServiceMinder numbers
--            proposals as they are written: the lowest Id) has it taking money off on the whole (a
--            rebate given on a change order; work or a fee a change order adds is no such part).
-- The bonus rebates under "Sales" ("sales: rebate") are known by their words, never work: money
-- whenever one takes money off there.
-- v, takes_back: A line that adds money back under a part the program pays: a rebate taken back only when
-- there is a rebate to take back.
--   * Under "Sales", without saying "rebate": it is exactly the amount of a bonus rebate on a
--     proposal it is read with, and it says "bonus" or nothing; or, when the owner said the
--     program pays the other Sales lines, it fits one that takes money off on a proposal it is
--     read with that is no change order (the same amount, or the same words). Any other is
--     Sales work.
--   * Under a part named a rebate, or a Sales line that says "rebate" and takes one back (sb): the
--     part holds money alone among the proposals it is read with (the rebate given under this
--     part, here or there); or a rebate was given among them under any part the program pays, and
--     none that is no change order prices this part as work (a rebate taken back under another
--     part than the one that gave it).
--   * Under a part the owner chose: the part holds money alone there (an incentive), or the
--     line fits a line that takes money off under that part on one of them that is no change
--     order (a utility rebate written under a part of work). Any other is work added.
-- -----------------------------------------------------------------------------
create or replace function serviceminder_rebate_line_reads(p_proposals bigint[])
returns table (proposal_id bigint, line_no integer, part_key text, part_name text, line_total numeric, paid_by text, reads_as text, amount numeric, asks boolean, waits_for bigint)
language sql stable set search_path = public, pg_temp set jit = off as $$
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
  -- Every proposal's family, whether it is a change order, whether it holds (accepted, and still in
  -- ServiceMinder) and whether Koala has not its lines. never_read: what it hangs on in the end, when
  -- Koala never read that proposal.
  select p.id, p.change_order_for is not null as change_order, coalesce(t.family, p.id) as family,
         p.accepted_on is not null and p.gone_at is null as holds, p.total is null as unread,
         case when t.family is not null and f.id is null then t.family end as never_read
    from serviceminder_proposals p left join top t on t.id = p.id left join serviceminder_proposals f on f.id = t.family
), tree as materialized (
  -- Each live job's proposals (serviceminder_job_tree), read once for the two uses below.
  select x.job_id, x.proposal_id, x.in_scope, x.overruled from serviceminder_job_tree x
), peer as (
  -- The proposals each change order is read with (itself among them): the notes are above the function.
  select a.id, b.id as peer from fam a join fam b on b.family = a.family where a.change_order and (b.id = a.id or b.holds or not a.holds)
  union
  select up.id, b.id from up join fam a on a.id = up.id join fam b on b.id = up.at where a.change_order
  union
  select a.proposal_id, b.proposal_id
    from tree a join fam f on f.id = a.proposal_id join tree b on b.job_id = a.job_id
   where f.change_order and not a.overruled and b.in_scope
), want as (
  select f.id from fam f where p_proposals is null or f.id = any(p_proposals)
), near as (
  -- The proposals asked for, and what their change orders are read with.
  select w.id from want w
  union
  select e.peer from peer e join want w on w.id = e.id
), pe as (
  -- What each change order among those is read with. ("is true" makes Postgres look each row up in a
  -- hash table of the ids instead of joining. It does so only while it expects the list to be short,
  -- and its guess for near can be a thousand times too high; read out of an array the list always
  -- counts as short. Without the hash table it walks the whole list for every row: seconds, once
  -- there are thousands.)
  select e.id, e.peer from peer e
   where (e.id in (select unnest((select array_agg(n.id) from near n)))) is true
), far as (
  -- Every proposal whose lines are read, once, and why: asked for (wanted), one of near (its change
  -- order's lines are read), what a change order is read with (peered). The lines carry these three
  -- (l), so nothing below looks an id up in a list again.
  select x.id, bool_or(x.wanted) as wanted, bool_or(x.nearby) as nearby, bool_or(x.peered) as peered
    from (
      select w.id, true as wanted, true as nearby, false as peered from want w
      union all
      select n.id, false, true, false from near n
      union all
      select e.peer, false, false, true from pe e
    ) x
   group by x.id
), s as (
  select coalesce((select a.value -> 'parts' from app_settings a where a.key = 'rebate_revenue' and jsonb_typeof(a.value -> 'parts') = 'object'), '{}'::jsonb) as parts
), l as (
  -- Their counted lines that move money, found by proposal (never a read of every line Koala holds
  -- to answer for a few), each part's key worked out once. (far is joined on with a left join though
  -- every line has its row there: with an inner join Postgres expects one line or two in all, and
  -- then compares every line with every other.) On a proposal that is no change order, a
  -- Sales line that adds money and says "rebate" is Sales work ("Baffles the rebate asks for") unless
  -- it corrects a bonus rebate there: the same amount, or the same words.
  select q.proposal_id, q.line_no, q.line_total, q.change_order, q.part_name, q.description, q.wanted, q.nearby, q.peered,
         case when q.part <> 'sales' then q.part
              when q.line_total > 0 and not q.change_order and serviceminder_rebate_line_key(q.part_name, q.description) = 'sales: rebate'
                   and not exists (select 1 from serviceminder_proposal_lines y
                                    where y.proposal_id = q.proposal_id and y.counted and y.line_total < 0
                                      and serviceminder_rebate_line_key(y.part_name, y.description) = 'sales: rebate'
                                      and (y.line_total = -q.line_total or serviceminder_part_key(y.description) = serviceminder_part_key(q.description)))
                then 'sales'
              else serviceminder_rebate_line_key(q.part_name, q.description) end as part_key
    from (
      select l.proposal_id, l.line_no, l.line_total, p.change_order_for is not null as change_order, l.part_name, l.description,
             serviceminder_part_key(l.part_name) as part, f.wanted, f.nearby, f.peered
        from serviceminder_proposal_lines l
        join serviceminder_proposals p on p.id = l.proposal_id
        left join far f on f.id = l.proposal_id
       where l.proposal_id = any (coalesce((select array_agg(x.id) from far x), '{}'::bigint[]))
         and l.counted and l.line_total is not null and l.line_total <> 0
      offset 0
    ) q
   where q.part <> ''
), a as (
  -- Each line with who pays for its part: the owner's choice, else the rule (bonus_paid_by: who pays
  -- the bonus rebates under "Sales").
  -- named: the part's name says it is a rebate ("rebate" in it), or it is a bonus rebate under "Sales"
  -- ("sales: rebate"); never the other lines of the part named "Sales".
  -- Any other part the program pays is one the owner chose: a part that can hold work and rebates
  -- side by side, as "Sales" does.
  select l.*,
         coalesce(case when s.parts ->> l.part_key in ('program', 'own') then s.parts ->> l.part_key end, serviceminder_rebate_default(l.part_key)) as paid_by,
         coalesce(case when s.parts ->> 'sales: rebate' in ('program', 'own') then s.parts ->> 'sales: rebate' end, serviceminder_rebate_default('sales: rebate')) as bonus_paid_by,
         l.part_key <> 'sales' and l.part_key like '%rebate%' as named
    from l cross join s
), un as (
  -- The change orders read with an accepted proposal Koala has not the lines of, and which one.
  select x.id, min(x.waits_for) as waits_for
    from (
      select e.id, b.id as waits_for from pe e join fam b on b.id = e.peer where b.unread and b.holds and e.peer <> e.id
      union all
      select f.id, f.never_read from fam f where f.change_order and f.never_read is not null
    ) x
   group by x.id
), pp as (
  -- Each part on each proposal a change order is read with: what its lines add up to, and whether any
  -- adds money or takes money off. For the lines under "Sales" that say "rebate": the amounts of the
  -- bonus rebates given (bonuses); of the work that mentions one, the words (rebate_work), the words
  -- without sizes and words of removal (rebate_work_words) and the amounts (rebate_work_amounts); each
  -- between line ends. And of the rebates given there: the amounts of those the program pays
  -- (given_amounts) and the words that name them (given_words: the part's name, or a Sales line's words).
  -- A change order's Sales line that takes money off and does not say "bonus" may be work taken off: its
  -- words are read in fw, below.
  select l.change_order, l.proposal_id, l.part_key,
         sum(l.line_total) as total, bool_or(l.line_total > 0) as adds, bool_or(l.line_total < 0) as takes,
         string_agg(E'\n' || (-l.line_total)::numeric(14,2) || E'\n', '') filter (where l.part_key = 'sales: rebate' and l.line_total < 0) as bonuses,
         string_agg(E'\n' || serviceminder_part_key(l.description) || E'\n', '') filter (where l.part_key = 'sales' and l.line_total > 0 and not l.change_order and l.description ~* 'rebate') as rebate_work,
         string_agg(E'\n' || serviceminder_take_off_words(l.description) || E'\n', '') filter (where l.part_key = 'sales' and l.line_total > 0 and not l.change_order and l.description ~* 'rebate') as rebate_work_words,
         string_agg(E'\n' || l.line_total::numeric(14,2) || E'\n', '') filter (where l.part_key = 'sales' and l.line_total > 0 and not l.change_order and l.description ~* 'rebate') as rebate_work_amounts,
         string_agg(E'\n' || (-l.line_total)::numeric(14,2) || E'\n', '') filter (where l.line_total < 0 and l.paid_by = 'program' and l.part_key <> 'sales'
           and (not l.change_order or (l.named and (l.part_key <> 'sales: rebate' or l.description ~* '\mbonus(?!\s+rooms?\M)')))) as given_amounts,
         string_agg(E'\n' || serviceminder_take_off_words(case when l.part_key = 'sales: rebate' then l.description else l.part_name end) || E'\n', '')
           filter (where l.line_total < 0 and l.named and (not l.change_order or l.part_key <> 'sales: rebate')) as given_words
    from a l
   where l.peered
   group by l.change_order, l.proposal_id, l.part_key
), pk as (
  -- Each part among the proposals a change order is read with (the change order itself too): the notes
  -- on priced, added, taken and money are above the function.
  select k.id, k.part_key, k.priced and k.part_key <> 'sales: rebate' as priced, k.added, k.taken,
         case when k.part_key = 'sales: rebate' then k.any_takes
              else not k.priced and (k.rebate_only or coalesce(k.first_change_order_takes, false)) end as money
    from (
      select e.id, pp.part_key,
             bool_or(not pp.change_order and pp.total > 0) as priced,
             bool_or(not pp.change_order and pp.adds) as added,
             bool_or(not pp.change_order and pp.takes) as taken,
             bool_or(pp.takes) as any_takes,
             bool_or(not pp.change_order and pp.takes and pp.total <= 0) as rebate_only,
             (array_agg(pp.takes and pp.total <= 0 order by pp.proposal_id) filter (where pp.change_order))[1] as first_change_order_takes
        from pe e join pp on pp.proposal_id = e.peer
       group by e.id, pp.part_key
    ) k
), gs as (
  -- What the proposals a change order is read with say of rebates, all told (worked out here, once for
  -- each change order, so no line is ever compared with every other).
  select e.id, string_agg(pp.bonuses, '') as bonuses, string_agg(pp.rebate_work, '') as rebate_work,
         string_agg(pp.rebate_work_words, '') as rebate_work_words, string_agg(pp.rebate_work_amounts, '') as rebate_work_amounts,
         string_agg(pp.given_amounts, '') as given_amounts, string_agg(pp.given_words, '') as given_words
    from pe e join pp on pp.proposal_id = e.peer
   group by e.id
), sr as (
  -- The change orders' Sales lines that say "rebate" without saying a rebate is taken back, nor "bonus":
  -- a rebate given in words of its own, or work whose words mention the rebate.
  select a.proposal_id, a.line_no, a.line_total, serviceminder_take_off_words(a.description) as words
    from a
   where a.change_order and a.peered and a.part_key = 'sales: rebate' and not serviceminder_says_rebate_back(a.description)
), fw as (
  -- Those lines by their words, among the change orders each change order is read with: the one written
  -- first (the lowest Id) says what the words are: work when it adds money, a rebate when it takes money
  -- off (as first_change_order_takes says it of a part). amounts: what the other change orders add.
  select e.id, sr.words,
         (array_agg(sr.line_total order by sr.proposal_id, sr.line_no))[1] as first_total,
         string_agg(E'\n' || sr.line_total::numeric(14,2) || E'\n', '') filter (where sr.line_total > 0 and sr.proposal_id <> e.id) as amounts
    from pe e join sr on sr.proposal_id = e.peer
   group by e.id, sr.words
), cs as (
  -- The words of the Sales work change orders add that mentions the rebate (work_words; work_amounts),
  -- never at the amount or in the words of a rebate given there; and the words of the rebates they give.
  select fw.id,
         string_agg(E'\n' || fw.words || E'\n', '') filter (where fw.first_total > 0 and not g.given) as work_words,
         string_agg(fw.amounts, '') filter (where fw.first_total > 0 and not g.given) as work_amounts,
         string_agg(E'\n' || fw.words || E'\n', '') filter (where fw.first_total < 0) as given_words
    from fw left join gs on gs.id = fw.id
   cross join lateral (select coalesce(position(E'\n' || fw.first_total::numeric(14,2) || E'\n' in gs.given_amounts) > 0, false)
                           or coalesce(position(E'\n' || fw.words || E'\n' in gs.given_words) > 0, false) as given) g
   group by fw.id
), gv as (
  -- The change orders read with a rebate given: among the proposals one is read with, a part the
  -- program pays has a line that takes money off on one that is no change order, or holds money alone.
  select distinct k.id
    from pk k cross join s
   where coalesce(case when s.parts ->> k.part_key in ('program', 'own') then s.parts ->> k.part_key end, serviceminder_rebate_default(k.part_key)) = 'program'
     and (k.taken or k.money)
), r as (
  -- The lines of the change orders: those asked for, and those they are read with.
  select a.* from a where a.change_order and a.nearby
), fit as (
  -- A change order's line that adds money under a part the owner chose (or "Sales") and fits a line
  -- that takes money off under that part on a proposal it is read with that is no change order: the
  -- same amount, or the same words.
  select distinct r.proposal_id, r.line_no
    from r
    join pe e on e.id = r.proposal_id
    join l x on x.proposal_id = e.peer and x.part_key = r.part_key
   where r.line_total > 0 and r.paid_by = 'program' and not r.named
     and not x.change_order and x.line_total < 0
     and (x.line_total = -r.line_total
          or (serviceminder_part_key(r.description) <> '' and serviceminder_part_key(x.description) = serviceminder_part_key(r.description)))
), sb as (
  -- A change order's Sales line that adds money and says "rebate" (and is no fee): a rebate taken back
  -- (back), or work whose words mention the rebate. It is work when it has the words of Sales work that
  -- mentions the rebate, priced on a proposal it is read with that is no change order or added by a change
  -- order (work); one that says "bonus", only in that work's very words. Any other takes a rebate back
  -- when its own words say so (serviceminder_says_rebate_back), or it is exactly the amount of a rebate
  -- given there, or has the words that name one.
  select x.proposal_id, x.line_no, x.work, not x.work and (x.says or x.fits) as back
    from (
      select r.proposal_id, r.line_no, serviceminder_says_rebate_back(r.description) as says,
             coalesce(position(E'\n' || serviceminder_part_key(r.description) || E'\n' in gs.rebate_work) > 0, false)
             or (r.description !~* '\mbonus(?!\s+rooms?\M)'
                 and (coalesce(position(E'\n' || serviceminder_take_off_words(r.description) || E'\n' in gs.rebate_work_words) > 0, false)
                      or coalesce(position(E'\n' || serviceminder_take_off_words(r.description) || E'\n' in cs.work_words) > 0, false))) as work,
             coalesce(position(E'\n' || r.line_total::numeric(14,2) || E'\n' in gs.given_amounts) > 0, false)
             or coalesce(position(E'\n' || serviceminder_take_off_words(r.description) || E'\n' in gs.given_words) > 0, false)
             or coalesce(position(E'\n' || serviceminder_take_off_words(r.description) || E'\n' in cs.given_words) > 0, false) as fits
        from r
        left join gs on gs.id = r.proposal_id
        left join cs on cs.id = r.proposal_id
       where r.line_total > 0 and r.part_key = 'sales: rebate'
    ) x
), v as (
  select r.*, pk.priced, pk.added, pk.money, sb.back as sales_back, sb.work as sales_work,
         -- A rebate taken back: the notes on takes_back are above the function.
         coalesce(r.line_total > 0 and r.part_key = 'sales' and r.bonus_paid_by = 'program'
           and position(E'\n' || r.line_total::numeric(14,2) || E'\n' in gs.bonuses) > 0
           and (serviceminder_part_key(r.description) = '' or r.description ~* '\mbonus(?!\s+rooms?\M)'), false)
         or coalesce(r.line_total > 0 and r.paid_by = 'program'
           and case when r.part_key = 'sales' then fit.proposal_id is not null
                    when r.part_key = 'sales: rebate' and not sb.back then false
                    when r.named then pk.money or (not pk.priced and gv.id is not null)
                    else pk.money or fit.proposal_id is not null
               end, false) as takes_back,
         -- The owner's choice for the part decides this line: it adds money on a change order under a
         -- part named a rebate that neither holds money alone nor is priced as work there (never Sales
         -- work whose words mention the rebate).
         coalesce(r.line_total > 0 and r.named and not pk.priced and not pk.money and (r.part_key <> 'sales: rebate' or sb.back), false) as asks,
         -- A Sales line that says "rebate" and takes off a line of Sales work of a proposal it is read
         -- with: in that line's own words ("Baffles the rebate asks for"); or, unless it says "bonus"
         -- (a bonus rebate; a bonus room is a room), in those words but for sizes and words of removal,
         -- or at exactly that line's amount. The same for such work a change order added (cs).
         coalesce(r.line_total < 0 and r.part_key = 'sales: rebate'
           and (coalesce(position(E'\n' || serviceminder_part_key(r.description) || E'\n' in gs.rebate_work) > 0, false)
                or (r.description !~* '\mbonus(?!\s+rooms?\M)'
                    and (coalesce(position(E'\n' || serviceminder_take_off_words(r.description) || E'\n' in gs.rebate_work_words) > 0, false)
                         or coalesce(position(E'\n' || (-r.line_total)::numeric(14,2) || E'\n' in gs.rebate_work_amounts) > 0, false)
                         or coalesce(position(E'\n' || serviceminder_take_off_words(r.description) || E'\n' in cs.work_words) > 0, false)
                         or coalesce(position(E'\n' || (-r.line_total)::numeric(14,2) || E'\n' in cs.work_amounts) > 0, false)))), false) as takes_work_off
    from r
    join pk on pk.id = r.proposal_id and pk.part_key = r.part_key
    left join gs on gs.id = r.proposal_id
    left join cs on cs.id = r.proposal_id
    left join gv on gv.id = r.proposal_id
    left join sb on sb.proposal_id = r.proposal_id and sb.line_no = r.line_no
    left join fit on fit.proposal_id = r.proposal_id and fit.line_no = r.line_no
), cw as (
  -- The change orders that add work under a part: a line that adds money and takes no rebate back. Sales
  -- work whose words mention the rebate is Sales work ("sales").
  select distinct v.proposal_id, case when v.part_key = 'sales: rebate' then 'sales' else v.part_key end as part_key
    from v where v.line_total > 0 and not v.takes_back and not coalesce(v.sales_back, false)
), cwk as (
  -- Each part another change order read with the change order adds work under.
  select distinct e.id, cw.part_key from pe e join cw on cw.proposal_id = e.peer where e.peer <> e.id
), w as (
  select v.*,
         -- Under a part of work, whatever the owner chose: among the other proposals it is read with,
         -- one that is no change order prices the part as work, or, unless the part holds money alone
         -- there, a change order adds work under it. "Sales", which holds work and money side by
         -- side: one that is no change order has a Sales line that adds money, or a change order adds
         -- Sales work. A bonus rebate under "Sales" says what it is: only when it fits a line of
         -- Sales work that mentions the rebate is it that work taken off (takes_work_off).
         case when v.part_key = 'sales' then v.added or cwk.id is not null
              when v.part_key = 'sales: rebate' then v.takes_work_off
              else v.priced or (not v.money and cwk.id is not null) end as under_work
    from v
    left join cwk on cwk.id = v.proposal_id and cwk.part_key = v.part_key
   where v.wanted
), o as (
  -- The lines of the proposals asked for that are no change order.
  select a.* from a where not a.change_order and a.wanted
), ob as (
  -- On a proposal that is no change order, each part the program pays (never "sales": Sales work)
  -- that takes money off there on the whole and has a line that adds money back.
  select o.proposal_id, o.part_key
    from o
   where o.paid_by = 'program' and o.part_key <> 'sales'
   group by o.proposal_id, o.part_key
  having bool_or(o.line_total > 0) and bool_or(o.line_total < 0) and sum(o.line_total) <= 0
)
-- A change order's lines.
select w.proposal_id, w.line_no, w.part_key, w.part_name, w.line_total, w.paid_by,
       case -- A line that takes money off: work taken off or a price cut under a part of work
            -- (nothing); else a rebate or a discount, as the part is paid.
            when w.line_total < 0 then case when not w.under_work then w.paid_by end
            -- A line that adds money: a rebate taken back, else work or a fee.
            when w.takes_back then 'reversal'
       end as reads_as,
       -w.line_total as amount,
       w.asks,
       -- How it reads depends on a proposal Koala has not the lines of: a line that adds money and may
       -- take back a rebate given there; a line that takes money off under a part the owner chose, or
       -- under "Sales", and may take off work priced there.
       case when case when w.line_total > 0 and w.part_key = 'sales'
                        then w.paid_by = 'program'
                             or (w.bonus_paid_by = 'program' and (serviceminder_part_key(w.description) = '' or w.description ~* '\mbonus(?!\s+rooms?\M)'))
                      when w.line_total > 0 then w.paid_by = 'program' and not w.priced and not coalesce(w.sales_work, false)
                      when w.paid_by <> 'program' or w.under_work then false
                      when w.part_key = 'sales: rebate' then not serviceminder_says_rebate_back(w.description)
                      else not w.named end
            then un.waits_for end as waits_for
  from w
  left join un on un.id = w.proposal_id
union all
-- Any other proposal's lines, read by themselves: a line that takes money off is a rebate or a
-- discount, as the part is paid; a line that adds money back under a part the program pays is a
-- rebate taken back when that part takes money off there on the whole (under "Sales", only a line that
-- corrects a bonus rebate).
select o.proposal_id, o.line_no, o.part_key, o.part_name, o.line_total, o.paid_by,
       case when o.line_total < 0 then o.paid_by when ob.proposal_id is not null then 'reversal' end as reads_as,
       -o.line_total as amount,
       false as asks,
       null::bigint as waits_for
  from o
  left join ob on ob.proposal_id = o.proposal_id and ob.part_key = o.part_key
$$;
comment on function serviceminder_rebate_line_reads(bigint[]) is
  'How each counted line that moves money, of the ServiceMinder proposals asked for (null: every proposal), reads for revenue (the one place the rule lives): program (a rebate the program pays the business: a line that takes money off whose part is one the owner said the program pays, app_settings rebate_revenue, else one with "rebate" in its name that does not say it is a fee, or a line under "Sales" whose words say "rebate" and not a fee, part_key "sales: rebate"), reversal (a line that adds money back under such a part: the rebate taken back), own (any other line that takes money off: the business''s own discount), null (nothing: work, a fee). A change order''s lines are read with the proposals it is read with (its family, without the change orders never accepted when it is accepted itself, and everything in scope on a job it is listed on); any other proposal''s by themselves. A part holds money alone among those proposals, never work, when none that is no change order prices it as work (its lines under the part add up to money added) and one has it taking money off on the whole, or, when none that is no change order has a line under it, when the change order written first with a line under it (the lowest Id) has it taking money off on the whole. A change order''s line that takes money off under a part of work is nothing, whatever the owner chose (a take-off or a price cut, never a rebate): a part of work is one that another of those proposals prices as work (one that is no change order; under "Sales": a Sales line that adds money) or, unless the part holds money alone, that another change order adds work under. Its line that adds money is a reversal only when there is a rebate to take back: under a part with "rebate" in its name that the program pays, when the part holds money alone there, or when a rebate was given among them under any part the program pays and none that is no change order prices this part as work; under any other part the owner chose, when the part holds money alone there or the line fits a line that takes money off under that part on one of them that is no change order (the same amount or the same words); under "Sales", only when it fits so, or takes a rebate back: it says "rebate" and its words say so (serviceminder_says_rebate_back), or it is the amount of a rebate given there or has the words that name one, and it has not the words of Sales work that mentions the rebate; or it is exactly the amount of a bonus rebate and says "bonus" or nothing; any other is work or a fee added. A change order''s bonus rebate under "Sales" is a rebate whatever Sales work there is, unless it takes off Sales work that mentions the rebate on one of them that is no change order (that line''s words; or, when it does not say "bonus", those words but for sizes and words of removal, serviceminder_take_off_words, or exactly that line''s amount), or such work a change order added. On a proposal that is no change order, a line that adds money back under a part the program pays is a reversal when that part takes money off there on the whole. amount: the line''s total with its sign turned (what the program pays; negative for a reversal). asks: a change order''s line that adds money under a part with "rebate" in its name that neither holds money alone nor is priced as work there (the owner''s choice for the part decides it). waits_for: the accepted proposal it is read with whose lines Koala has not, when how the line reads depends on it. part_name: as ServiceMinder wrote it. Reads the lines of the proposals asked for and of the proposals their change orders are read with, with jit off (a plan this size otherwise takes many seconds to compile). For the functions below only.';
revoke all on function serviceminder_rebate_line_reads(bigint[]) from public, anon, authenticated;
grant execute on function serviceminder_rebate_line_reads(bigint[]) to service_role;

-- What the owner and the office read: the lines of the proposals asked for, for the job page's tags.
-- As the owner of the function (the tables under it are the server's), so it says itself who reads:
-- the owner and the office; anyone else signed in gets no row (current_setting('role') is the role
-- the API set: anon, authenticated or service_role; 'none' for the server's own connection).
create or replace function serviceminder_rebate_lines(p_proposals bigint[])
returns table (proposal_id bigint, line_no integer, reads_as text, amount numeric)
language sql stable security definer set search_path = public, pg_temp set jit = off as $$
  select r.proposal_id, r.line_no, r.reads_as, r.amount
    from serviceminder_rebate_line_reads(
           case when coalesce(current_setting('role', true), 'none') not in ('anon', 'authenticated') or (has_role('owner', 'office') and not has_role('crew'))
                then coalesce(p_proposals, '{}'::bigint[]) else '{}'::bigint[] end) r
   where r.reads_as is not null
$$;
comment on function serviceminder_rebate_lines(bigint[]) is
  'Each line of the ServiceMinder proposals asked for that reads as a rebate the program pays the business (program), a rebate a change order takes back (reversal) or the business''s own discount (own), with its amount (what the program pays; negative for a reversal). Owner and office only: no row for anyone else. Read only.';
revoke all on function serviceminder_rebate_lines(bigint[]) from public, anon, authenticated;
grant execute on function serviceminder_rebate_lines(bigint[]) to authenticated, service_role;

-- The owner's list (Admin > Rebate programs): each rebate or discount part seen on a line that takes
-- money off, once however it is spelled (its most usual spelling), on how many proposals, the rule's
-- answer, the owner's choice (null: none) and what holds. And each part with "rebate" in its name
-- that no line takes money off under but a change order adds money under (adds_only; proposals: how
-- many change orders): its choice says whether such a line takes a rebate back (program) or is a fee
-- the business charges (own). The part named "Sales" is two rows: "sales: rebate" (the lines that say
-- "rebate": bonus rebates) and "sales" (any other).
create or replace function serviceminder_rebate_parts()
returns table (part_key text, name text, proposals integer, default_paid_by text, choice text, paid_by text, adds_only boolean)
language sql stable security definer set search_path = public, pg_temp set jit = off as $$
with s as (
  select coalesce((select a.value -> 'parts' from app_settings a where a.key = 'rebate_revenue' and jsonb_typeof(a.value -> 'parts') = 'object'), '{}'::jsonb) as parts
), x as (
  select r.part_key, regexp_replace(btrim(r.part_name), '\s+', ' ', 'g') as part_name, r.proposal_id,
         coalesce(r.reads_as in ('program', 'own'), false) as takes
    from serviceminder_rebate_line_reads(
           case when coalesce(current_setting('role', true), 'none') not in ('anon', 'authenticated') or (has_role('owner', 'office') and not has_role('crew'))
                then null::bigint[] else '{}'::bigint[] end) r
   where r.reads_as in ('program', 'own') or r.asks
), p as (
  select x.part_key, bool_or(x.takes) as takes from x group by x.part_key
), y as (
  -- The lines a part is listed for: those that take money off; with none, those a change order adds.
  select x.part_key, x.part_name, x.proposal_id from x join p on p.part_key = x.part_key where x.takes = p.takes
), n as (
  select y.part_key, y.part_name, count(*) as lines from y group by y.part_key, y.part_name
), c as (
  select y.part_key, count(distinct y.proposal_id)::int as proposals from y group by y.part_key
)
select p.part_key,
       (select (array_agg(n.part_name order by n.lines desc, n.part_name collate "C"))[1] from n where n.part_key = p.part_key) as name,
       c.proposals,
       serviceminder_rebate_default(p.part_key) as default_paid_by,
       case when s.parts ->> p.part_key in ('program', 'own') then s.parts ->> p.part_key end as choice,
       coalesce(case when s.parts ->> p.part_key in ('program', 'own') then s.parts ->> p.part_key end, serviceminder_rebate_default(p.part_key)) as paid_by,
       not p.takes as adds_only
  from p join c on c.part_key = p.part_key cross join s
$$;
comment on function serviceminder_rebate_parts() is
  'Each rebate or discount part Koala has seen on a ServiceMinder proposal line that takes money off (never a part of work a change order took off or reduced), and each part with "rebate" in its name that no line takes money off under but a change order adds money under (adds_only: its choice says whether such a line takes a rebate back, program, or is a fee the business charges, own): its name as the choices are kept by (part_key; the part named "Sales" is two rows, "sales: rebate" for the lines that say "rebate" and "sales" for the others), its most usual spelling, on how many proposals, the rule''s answer (default_paid_by: program or own), the owner''s saved choice (choice, null when none) and what holds (paid_by). Owner and office only: no row for anyone else. Read only.';
revoke all on function serviceminder_rebate_parts() from public, anon, authenticated;
grant execute on function serviceminder_rebate_parts() to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- What each live job asked for (p_jobs) that is sold in ServiceMinder earns, one row a job, for the
-- Jobs list and the job page: the sold price as serviceminder_job_summary has it (sold_total: what
-- the customer pays; read from that view itself, so the two never differ), what the rebate program
-- pays the business for the proposals whose totals make that price (program_rebates), the sales tax
-- in it (sales_tax) and the revenue (sold_total + program_rebates - sales_tax). The three are null
-- when sold_total is: being read, not known, none counted. What the program pays and the revenue are null
-- too while a rebate line of a change order counted here depends on a proposal, counted on another job
-- or on none, that Koala has not the lines of: waits_for says which. Never a revenue without a rebate that
-- may be taken back.
-- What the program pays is never below zero for everything counted on a job together: the proposal,
-- its bundled proposals, the office's other proposal and all their change orders (a rebate taken back
-- that was never given takes nothing back; a rebate one of them gives and another takes back comes
-- off). That is the job's amount, nearly always. When a proposal that hangs on a job is counted on
-- another (a change order ServiceMinder booked an install of its own from, on an earlier day), the
-- two jobs are read together: the rebate it takes back comes off on its own job, where its take-off
-- is counted too. That job's amount is below zero, by no more than the other job gives, and the two
-- jobs together give what the same proposals give on one job. So the jobs read are those asked for
-- and the jobs read together with them, never every job.
-- A function of its own, beside the summary: no view production has is made again (Postgres lets no
-- older file take a column back off a view, and 20261210000001 stays runnable as it is). Owner and
-- office only, as serviceminder_rebate_lines above.
-- -----------------------------------------------------------------------------
create or replace function serviceminder_job_revenue(p_jobs uuid[])
returns table (job_id uuid, sold_total numeric, program_rebates numeric, sales_tax numeric, revenue numeric, waits_for bigint)
language sql stable security definer set search_path = public, pg_temp set jit = off as $$
with recursive sm as materialized (
  -- The jobs asked for, as the summary has them.
  select s.job_id, s.sold_total, s.lines_refused
    from serviceminder_job_summary s
   where s.job_id = any(p_jobs)
     and (coalesce(current_setting('role', true), 'none') not in ('anon', 'authenticated') or (has_role('owner', 'office') and not has_role('crew')))
), tree as materialized (
  -- Each live job's proposals (serviceminder_job_tree), read once for every use below.
  select x.job_id, x.proposal_id, x.in_total, x.total, x.counted_on from serviceminder_job_tree x
), e as (
  -- Jobs read together: a proposal that hangs on one is counted on the other.
  select x.job_id as a, x.counted_on as b from tree x where x.counted_on is not null
  union
  select x.counted_on, x.job_id from tree x where x.counted_on is not null
), reach(job_id, other) as (
  select sm.job_id, sm.job_id from sm
  union
  select reach.job_id, e.b from reach join e on e.a = reach.other
), k as (
  select reach.job_id, min(reach.other::text) as together from reach group by reach.job_id
), kk as (
  -- Every job read (those asked for and the jobs read together with them), with the jobs it is read with.
  select distinct reach.other as job_id, k.together from reach join k on k.job_id = reach.job_id
), c as (
  -- The proposals whose totals make a sold price: counted on the job, each once, their lines read.
  select x.job_id, x.proposal_id from tree x join kk on kk.job_id = x.job_id where x.in_total and x.total is not null
), lr as materialized (
  -- How the lines of those proposals read.
  select r.proposal_id, r.reads_as, r.amount, r.waits_for
    from serviceminder_rebate_line_reads(coalesce((select array_agg(distinct c.proposal_id) from c), '{}'::bigint[])) r
), wt as (
  -- The jobs asked for whose revenue is not known though the sold price is: a change order counted there
  -- has a line whose reading depends on a proposal (waits_for) Koala has not the lines of, which is
  -- counted on another job or on none. (A job that counts that proposal itself says so already: no sold
  -- price, or lines_refused.)
  select sm.job_id, min(lr.waits_for) as waits_for
    from sm join c on c.job_id = sm.job_id join lr on lr.proposal_id = c.proposal_id
   where sm.sold_total is not null and sm.lines_refused is null and lr.waits_for is not null
   group by sm.job_id
), pr as (
  -- What the program pays for each of those proposals by its own lines (a change order with a rebate
  -- reversed: negative).
  select r.proposal_id, sum(r.amount) as program
    from lr r
   where r.reads_as in ('program', 'reversal')
   group by r.proposal_id
), g as (
  -- What the program pays for everything counted on each job together (below zero: more taken back
  -- than given there).
  select c.job_id, sum(pr.program) as part
    from c join pr on pr.proposal_id = c.proposal_id
   group by c.job_id
), h as (
  -- Never below zero for the jobs read together: what a job takes back is held to what the others
  -- give (job by job, in a fixed order, when more than one takes back). A job read alone: never
  -- below zero.
  select g.job_id,
         case when g.part >= 0 then g.part
              else -least(-g.part,
                          greatest(coalesce(sum(g.part) filter (where g.part > 0) over (partition by kk.together), 0)
                                   - coalesce(sum(-g.part) filter (where g.part < 0)
                                                over (partition by kk.together order by g.job_id rows between unbounded preceding and 1 preceding), 0),
                                   0))
         end as program
    from g join kk on kk.job_id = g.job_id
), t as (
  select c.job_id, coalesce(sum(p.tax), 0) as tax
    from c join serviceminder_proposals p on p.id = c.proposal_id
   group by c.job_id
)
select s.job_id,
       s.sold_total,
       case when s.sold_total is not null and wt.waits_for is null then coalesce(h.program, 0)::numeric(12,2) end as program_rebates,
       case when s.sold_total is not null then coalesce(t.tax, 0)::numeric(12,2) end as sales_tax,
       case when wt.waits_for is null then (s.sold_total + coalesce(h.program, 0) - coalesce(t.tax, 0))::numeric(12,2) end as revenue,
       wt.waits_for
  from sm s
  left join h on h.job_id = s.job_id
  left join t on t.job_id = s.job_id
  left join wt on wt.job_id = s.job_id
$$;
comment on function serviceminder_job_revenue(uuid[]) is
  'What each live booked job asked for that is sold in ServiceMinder earns, one row a job: the sold price, what the customer pays (sold_total, as serviceminder_job_summary has it), the rebates the rebate program pays the business for the proposals whose totals make that price (program_rebates: serviceminder_rebate_line_reads; never below zero for everything counted on the job together, so below zero only on the job of a change order that takes back a rebate counted on another job, and by no more than that job gives), the sales tax in the price (sales_tax) and the revenue (sold_total + program_rebates - sales_tax); the three null when sold_total is. program_rebates and revenue are null too while a rebate line of a change order counted there depends on a proposal, counted elsewhere, whose lines Koala has not (waits_for: that proposal). With a counted proposal whose lines ServiceMinder refused (serviceminder_job_summary.lines_refused), each is only the part Koala knows. Reads the proposals of the jobs asked for and of the jobs read together with them, with jit off. Owner and office only: no row for anyone else. Read only.';
revoke all on function serviceminder_job_revenue(uuid[]) from public, anon, authenticated;
grant execute on function serviceminder_job_revenue(uuid[]) to authenticated, service_role;

-- =============================================================================
-- ServiceMinder proposals, fixes on top of 20261207000001_serviceminder_proposals.sql (applied in
-- production: that file is never edited). Which job a proposal is on stays "ServiceMinder's own record,
-- else the office's one tap; Koala never guesses". This makes the record outrank the tap wherever the
-- two meet, and a change order's words decide the crew's scope only by what they say of the work
-- (docs/serviceminder-sync.md "Proposals").
--
--   * ServiceMinder's record outranks the office's tap that R5 would have refused
--     (serviceminder_job_overruled). While updates run but their read of ServiceMinder's appointment
--     list does not work, a link Koala does not know is not being read: the jobs ask and the office's
--     tap works (20261207000001, serviceminder_links_read). Such a tap may name the proposal
--     ServiceMinder in fact booked the customer's other install from: the tap keeps the customer's
--     other bookings whose link Koala did not know then (serviceminder_job_choices.unknown_bookings),
--     and waits for the first whole read of the list recorded after it by an update that saved its
--     appointments (settled_at, stamped by serviceminder_proposals_finish; an update whose appointments
--     were not saved reads the list but settles nothing). What Koala learns of the customer's bookings
--     up to that read is what ServiceMinder's record says of the tap, and only an install that could
--     have made Koala refuse the tap counts: one of those bookings, or one ServiceMinder booked in place
--     of one of them (it moves an install by cancelling it and booking it again: Koala had the new one
--     only after the tap, and the old one is no longer held and its link was never read). Naming the
--     proposal, it overrules the tap, for good: listed on
--     its job with where ServiceMinder booked it (serviceminder_job_listed overruled, overruled_on,
--     overruled_on_day; the Jobs list: serviceminder_job_summary overruled_proposal, overruled_on,
--     overruled_on_day; no job when that install is no longer booked, cancelled or not), never in its
--     scope there (not counted, not on its crew's card, nothing that goes with it), and the office can
--     Remove it. It holds nothing anywhere: the job asks again, and the proposal is on no job by it (not
--     "already on another job" for a tap, offered on the customer's jobs once ServiceMinder no longer
--     books it). The proposal counts on ServiceMinder's job, as it would have had the tap been refused
--     then; and when ServiceMinder cancels that install the tap does not come back on its own (the
--     office uses the proposal for the job it was sold for; a tap of it on the overruled tap's job takes
--     the overruled one's place). A tap made while every link of the customer was known is never
--     overruled; nor by an install cancelled before the tap (on no live job then), a visit of another
--     kind (on no job), a booking Koala learns of after that first whole read, or one ServiceMinder
--     books from the same proposal beside the customer's other installs still booked (a second phase, a
--     return visit, before that read or after it): R4 (listed on each job, its scope on each crew's
--     card, counted once on the earliest), as is one where ServiceMinder names the proposal on one of
--     the tap's own bookings (the tapped job split since, a day booked again). The office's tap says,
--     when it is saved, whether a link of the customer was not known (links_unknown): its words never
--     promise that every update keeps it then.
--     While the read of the list does not work, a job whose customer has another live job with a link
--     Koala could not read says so (serviceminder_job_summary.customer_links_not_read): a proposal it is
--     offered may be that install's, and ServiceMinder's record wins once read.
--   * The office's tap of the proposal ServiceMinder also names on the same job: ServiceMinder's record
--     (root) is what the job shows, and the office's choice stays visible beside it
--     (serviceminder_job_listed.choice_id on the root's row: the office can Remove it). It is no longer
--     "the whole job's" on the crew's cards (crew_serviceminder_scope_view): the proposal is the scope of
--     the day ServiceMinder names it on, so on a job of two crews the other crew reads only its own.
--   * A change order's line that takes money off under a part of work reads by what its own words say
--     of the work (crew_serviceminder_scope_view), never by a list of ways to say "free" alone: a
--     take-off when they say the work is removed, even beside money words ("Credit - customer removed
--     the air sealing", "..., refund"), or when it fits a line of work whole and says nothing else (no
--     words, that line's own words, a size); money when they are about money (the work given free in
--     its money sense: "No charge", "Waived", "Goodwill", "fee waived", "On the house", ...; only in
--     their money sense: never "formaldehyde-free", a customer who waived the work, or "on the house
--     side of the garage"), when it has none, or when it repeats a line's words at another amount (a
--     price cut is never "Taken off"); else a note beside the work it leaves on the card ("Changed by a
--     change order: <part>", changed: "On us", "Covered by the utility program", ...).
--   * Use for this job of a proposal on another live job names ServiceMinder's job first (the job
--     whose booking was booked from it), else the earliest.
--   * The work on a proposal's "Sales" lines is work on the crew's card (crew_serviceminder_scope_view):
--     franchises write add-on work under the part named "Sales" (baffles at the eaves, a bath fan vent
--     run, foam board over the attic hatch) beside money (a "Bonus Rebate", a discount, financing). A
--     line of that part (its name read ignoring case and spaces, as every part name is) is read by its
--     own words and sign: work when it takes nothing off, its words name work (more than a size, a count
--     or "Sales") and they say nothing about money; money otherwise. The office's saved choice for
--     "Sales" (appointment_hidden_parts, made for the parts on booked appointments, where it stays in
--     force) neither hides nor shows these lines. Words about money are one list for every part: the
--     change orders' list, with financing, a fee, a deposit, tax, a payment, a charge, interest, a
--     loan, a balance, a commission, an invoice or bill, an offer, "valid until", "same as cash", "cash
--     back" and "$100 off" added. A change order's line under Sales takes work off only when it repeats
--     a Sales line of work's own words at its amount, its words say the work is removed and nothing about
--     money, or it says only a size that fits a line whole; any other is money (never a note): a Sales
--     line about money never takes work off.
--   * Crews see the customer's pricing and rebates on their own jobs (the owner's decision, Dec 2026),
--     the way ServiceMinder's field ticket shows them. crew_serviceminder_scope_view keeps its first
--     columns as they were (the work on the card: what code from before this file reads) and appends
--     every counted line of every proposal on the crew's card once at its price (kind: work, removed,
--     taken_off, changed, money, other; item, words, unit_price, line_total: a rebate is a negative
--     line; discount: what ServiceMinder took off the line itself), and each proposal's title, service
--     line, tax and total, where that total counts (counted_here, counted_on_day: "Counted on the job
--     of ...") and how many proposals count on the job (job_counted). A proposal's lines on the card add
--     up to its total, as on the office's job page: a line of work an accepted change order took off
--     whole stays listed (removed) at its price beside the change order's own line, and a part of work
--     the office hides from crews keeps its words off the card and its amount on it (other). A line
--     ServiceMinder marks internal (kept off the customer's proposal: where a franchise may write its
--     crew's labor or pay) is the owner's and the office's only: a crew never reads it (no row: no
--     words, hours, rate or amount), and a proposal whose total counts one with an amount has no total
--     on a crew's card (total null, total_office_only: the card says so), so the labor is never worked
--     out by subtraction; the office reads it as an amount (other). The office's saved part choices
--     never hide a line about money here (production hides "Sales" and the rebates on booked
--     appointments, where that stays as it is).
--     crew_signed_quote_view gives Koala's own signed quote on a crew's job: the items the customer
--     signed for (a price adjustment is a negative item) and the price signed, from the customer's
--     document only. Still the owner's and the office's only, as before: Koala's own costs, margins and
--     crew pay, the price approvals, the Jobs list's money and any job the crew is not on (no view a crew
--     reads carries them); and a crew still writes no price.
--   * The crew's older views are read only: crew_actuals_view and crew_job_view (20261021000001) kept
--     the write rights the database's defaults give a new view, and crew_actuals_view writes through to
--     job_actuals past its row security (anyone with the anon key could add verified actuals to any
--     job: they feed the learning that changes Koala's prices). Signed-in users now only read them, the
--     public nothing; a crew writes its actuals only through sync_job_actuals(), as before.
--
-- Additive and idempotent: two new columns on the office's choices (unknown_bookings, empty for any
-- choice made before; settled_at), two new views (serviceminder_job_overruled, the server's only;
-- crew_signed_quote_view, read only, a crew its own jobs), five views made again with columns only
-- appended (serviceminder_job_tree and serviceminder_job_listed: overruled_on, overruled_on_day,
-- overruled; serviceminder_job_summary: overruled_proposal, overruled_on, overruled_on_day,
-- customer_links_not_read; crew_serviceminder_scope_view: changed, kind, item, words, unit_price,
-- line_total, title, service_name, service_price, tax, total, counted_here, counted_on_day, job_counted,
-- total_office_only, discount, its first columns as they were for every line they showed, null for a
-- line priced only;
-- serviceminder_job_offers: the same columns), and two functions made again with the same arguments
-- (serviceminder_office_choose, whose answer gains links_unknown; serviceminder_proposals_finish).
-- The public's rights and signed-in users' write rights on crew_actuals_view and crew_job_view are taken
-- back (signed-in users read them as before; nothing in the app writes through them).
-- Nothing here writes quotes, appointments, jobs, job_bookings or the office's saved part choices
-- (appointment_hidden_parts), no row of those changes, and no trigger is put anywhere, so main's code (which reads
-- the views' first columns and calls the same functions) and the automatic updates' code work the same
-- with this applied. Running it twice changes nothing.

-- The customer's other bookings whose link (the proposal ServiceMinder says each was booked from) Koala
-- did not know when the office tapped (serviceminder_links_unknown then). Empty: every link was known,
-- and the tap is never overruled.
alter table serviceminder_job_choices add column if not exists unknown_bookings uuid[] not null default '{}';
comment on column serviceminder_job_choices.unknown_bookings is
  'The customer''s other bookings (not the choice''s own) whose link Koala did not know when the office tapped (serviceminder_links_unknown then). Empty: every link was known, and ServiceMinder''s record never overrules the tap. Else it may, by one of these or an install ServiceMinder booked in place of one of them, as read by the first whole read after the tap whose update saved its appointments (settled_at; serviceminder_job_overruled).';
-- When the first whole read of ServiceMinder's appointment list after such a tap was recorded by an
-- update that saved its appointments (serviceminder_proposals_finish): what Koala learned of the
-- customer's bookings up to then is what ServiceMinder's record says of the tap. Null: not yet (or
-- the tap had every link).
alter table serviceminder_job_choices add column if not exists settled_at timestamptz;
comment on column serviceminder_job_choices.settled_at is
  'For a tap made while a link of its customer was not known (unknown_bookings): when the first whole read of ServiceMinder''s appointment list after it was recorded by an update whose appointments were saved, complete, before it (serviceminder_proposals_finish). A booking whose link Koala learned of later (a second phase booked from the proposal, ...) never overrules the tap: R4. Null: not read whole since, or the tap had every link.';
-- =============================================================================

-- -----------------------------------------------------------------------------
-- The office's choices ServiceMinder's record overrules: the taps R5 would have refused had Koala known
-- the customer's links. The tap was made while a link of the customer was not known (unknown_bookings),
-- and ServiceMinder's record, as Koala has it by the first whole read after the tap whose update saved
-- its appointments (settled_at), names the chosen proposal on an install of the customer (a booking a
-- job holds or held: never a visit of another kind, never one of the choice's own bookings or of its own
-- job) that could have made Koala refuse the tap:
--   * one of those bookings whose link Koala did not know (it was on another live job then), or
--   * one ServiceMinder booked in place of one of them: Koala had it only after the tap, and one of
--     those bookings is no longer held while its own link was never read (ServiceMinder moves an install
--     by cancelling it and booking it again; the cancelled one may be off its list).
-- Whether a live job still holds it or not (cancelled since, moved away: the tap does not come back on
-- its own). An install cancelled before the tap was on no live job then (R5 would have taken the tap),
-- nor is a booking ServiceMinder makes from the proposal beside the customer's other installs still
-- booked (a second visit, a second phase, a return visit, before that read or after it): R4, listed on
-- each job, counted once on the earliest. Nothing is overruled where the two agree: the job the choice
-- is on has a booking booked from it, or ServiceMinder names it on one of the choice's own bookings.
-- root_job, root_day: the live job ServiceMinder booked from it (the earliest first day; a tie: the
-- lowest id) and its first day; null when none is booked now. For the views below and the server only.
-- -----------------------------------------------------------------------------
create or replace view serviceminder_job_overruled as
select y.job_id, y.proposal_id, y.choice_id, o.job_id as root_job, o.first_day as root_day
  from serviceminder_job_mains y
  join serviceminder_job_choices c on c.id = y.choice_id
  left join lateral (
    select r.job_id, min(h.day) as first_day
      from serviceminder_job_main_bookings r
      join serviceminder_held_bookings h on h.job_id = r.job_id
     where r.via = 'root' and r.proposal_id = y.proposal_id and r.job_id <> y.job_id
     group by r.job_id
     order by min(h.day), r.job_id
     limit 1) o on true
 where y.via = 'office' and y.proposal_id is not null
   and cardinality(c.unknown_bookings) > 0
   and exists (select 1 from serviceminder_appointment_roots r
                 join appointments a on a.id = r.booking_id
                where r.root_proposal_id = y.proposal_id
                  and not (r.booking_id = any (c.booking_ids))
                  -- Never a booking of the choice's own job, held now or not (a day ServiceMinder added
                  -- to it from the proposal and cancelled since): there the two agree.
                  and not exists (select 1 from job_bookings jb where jb.appointment_id = r.booking_id and jb.job_id = y.job_id)
                  and split_part(a.source, '.', 1) = 'serviceminder' and btrim(a.external_contact_id) = btrim(c.contact_id)
                  -- An install a job holds or held: a visit of another kind is on no job, so it could never
                  -- have made Koala refuse the tap.
                  and a.kind = 'install' and exists (select 1 from job_bookings jb where jb.appointment_id = r.booking_id)
                  -- As ServiceMinder's record stood by the first whole read after the tap that came with its
                  -- update's appointments saved.
                  and (c.settled_at is null or r.changed_at <= c.settled_at)
                  and (r.booking_id = any (c.unknown_bookings)
                       or (a.created_at > c.made_at
                           and exists (select 1 from unnest(c.unknown_bookings) u(booking_id)
                                        where not exists (select 1 from serviceminder_held_bookings h where h.booking_id = u.booking_id)
                                          and not exists (select 1 from serviceminder_appointment_roots ur
                                                           where ur.booking_id = u.booking_id
                                                             and (c.settled_at is null or ur.changed_at <= c.settled_at))))))
   and not exists (select 1 from serviceminder_job_mains s where s.job_id = y.job_id and s.proposal_id = y.proposal_id and s.via = 'root')
   and not exists (select 1 from serviceminder_appointment_roots a where a.booking_id = any (c.booking_ids) and a.root_proposal_id = y.proposal_id);
comment on view serviceminder_job_overruled is
  'The office''s choices ServiceMinder''s own record overrules: made while a link of the customer was not known (serviceminder_job_choices.unknown_bookings), the proposal is, by the first whole read after the tap whose update saved its appointments (settled_at), the root of an install of the customer that could have made Koala refuse the tap: one of those bookings, or one ServiceMinder booked in their place (Koala had it only after the tap, and one of those bookings is no longer held while its own link was never read); booked now or not. Never a visit of another kind, an install cancelled before the tap, a booking made beside the customer''s other installs still booked (R4), nor one of the choice''s own job. The choice''s job has none booked from it, and ServiceMinder names it on none of the choice''s own bookings. root_job, root_day: the live job ServiceMinder booked from it (the earliest) and its first day; null when none is booked now. For the views below and the server only.';
revoke all on table serviceminder_job_overruled from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- Each live job's proposals with their change orders and bundled proposals (as in 20261207000001), each
-- main once: ServiceMinder's record (root) over the office's choice of the same proposal on the same job,
-- the office's choice carried beside it (choice_id: Remove); an office choice ServiceMinder's record
-- overrules (serviceminder_job_overruled, every choice of it on the job: overruled) is listed, never in
-- scope (not counted, not on a crew's scope), with nothing under it, and says ServiceMinder's job
-- (overruled_on, overruled_on_day; null when that install is no longer booked).
-- -----------------------------------------------------------------------------
create or replace view serviceminder_job_tree as
with recursive f as (
  select h.job_id, min(h.day) as first_day from serviceminder_held_bookings h group by h.job_id
), m as (
  select x.job_id, x.proposal_id,
         case when bool_or(x.via = 'root') then 'root' else 'office' end as via,
         (min(x.choice_id::text) filter (where x.via = 'office'))::uuid as choice_id,
         not bool_or(x.via = 'root') and bool_and(o.choice_id is not null) as overruled,
         case when not bool_or(x.via = 'root') and bool_and(o.choice_id is not null)
              then (array_agg(o.root_job order by o.root_day, o.root_job) filter (where o.root_job is not null))[1] end as overruled_on
    from serviceminder_job_mains x
    left join serviceminder_job_overruled o on o.job_id = x.job_id and o.proposal_id = x.proposal_id and o.choice_id = x.choice_id
   where x.proposal_id is not null
   group by x.job_id, x.proposal_id
), t(job_id, proposal_id, parent_id, via, choice_id, depth, in_scope, path, overruled_on, overruled) as (
  select m.job_id, m.proposal_id, m.proposal_id, m.via, m.choice_id, 0,
         p.id is not null and p.accepted_on is not null and p.gone_at is null and not m.overruled, array[m.proposal_id], m.overruled_on, m.overruled
    from m left join serviceminder_proposals p on p.id = m.proposal_id
  union all
  select t.job_id, p.id, t.proposal_id,
         case when p.change_order_for = t.proposal_id then 'change_order' else 'bundled' end, null::uuid, t.depth + 1,
         t.in_scope and p.accepted_on is not null, t.path || p.id, null::uuid, false
    from t
    join serviceminder_proposals q on q.id = t.proposal_id and q.gone_at is null
    join serviceminder_proposals p on p.change_order_for = t.proposal_id or p.bundle_with = t.proposal_id
   where t.depth < 4 and not t.overruled and p.gone_at is null and not (p.id = any (t.path))
), d as (
  select distinct on (t.job_id, t.proposal_id) t.job_id, t.proposal_id, t.parent_id, t.via, t.choice_id, t.depth, t.in_scope, t.path, t.overruled_on, t.overruled
    from t
   order by t.job_id, t.proposal_id,
            (t.depth > 0 and not exists (select 1 from t u where u.job_id = t.job_id and u.proposal_id = t.path[1] and u.depth > 0)) desc,
            t.depth, t.in_scope desc, t.parent_id
), c as (
  select d.proposal_id, (array_agg(d.job_id order by f.first_day, d.job_id))[1] as job_id
    from d join f on f.job_id = d.job_id
   where d.in_scope
   group by d.proposal_id
)
select d.job_id, d.proposal_id, d.parent_id, d.via, d.choice_id, d.depth,
       p.id is not null as is_read,
       coalesce(p.gone_at is not null, false) as gone,
       case when p.id is null then exists (select 1 from serviceminder_root_refusals r where r.proposal_id = d.proposal_id and r.refused_at is not null)
            else not p.lines_read and p.details_refused_at is not null and p.gone_at is null end as refused,
       d.in_scope,
       d.in_scope and c.job_id = d.job_id as in_total,
       case when d.in_scope and c.job_id <> d.job_id then c.job_id end as counted_on,
       case when d.in_scope and c.job_id <> d.job_id then (select g.first_day from f g where g.job_id = c.job_id) end as counted_on_day,
       p.total,
       d.path,
       d.overruled_on,
       (select g.first_day from f g where g.job_id = d.overruled_on) as overruled_on_day,
       d.overruled
  from d
  left join serviceminder_proposals p on p.id = d.proposal_id
  left join c on c.proposal_id = d.proposal_id;
comment on view serviceminder_job_tree is
  'Each live job''s proposals (root, office; ServiceMinder''s record over the office''s choice of the same one, the choice carried for Remove) with their change orders and bundled proposals (one of those named as a root too goes with what it hangs on): read yet, gone, refused (it or its lines: asked for again once a day), in scope (accepted and still in ServiceMinder, as what it hangs on; never an office choice ServiceMinder''s record overrules: overruled, with ServiceMinder''s live job overruled_on, overruled_on_day, null when that install is no longer booked), counted here (in_total) or on the job with the earliest first day (counted_on), and the path it hangs on. For the views below and the server only.';
revoke all on table serviceminder_job_tree from public, anon, authenticated;

-- What the owner and the office read (as in 20261207000001), and where ServiceMinder's record puts an
-- office choice it overrules.
create or replace view serviceminder_job_listed with (security_barrier = true) as
select t.job_id, t.proposal_id, t.parent_id, t.via, t.choice_id, t.depth, t.is_read, t.gone, t.refused,
       t.in_scope, t.in_total, t.counted_on, t.counted_on_day, t.overruled_on, t.overruled_on_day, t.overruled
  from serviceminder_job_tree t
 where current_user not in ('anon', 'authenticated') or (has_role('owner', 'office') and not has_role('crew'));
comment on view serviceminder_job_listed is
  'Each booked job''s ServiceMinder proposals: how each is on the job (root: booked from it in ServiceMinder; office: added by the office; change_order, bundled: with the one it hangs on), the office''s choice of it (choice_id: Remove; beside ServiceMinder''s record too), read yet, gone, in scope, counted here or on another job (counted_on, counted_on_day), and an office choice ServiceMinder''s record overrules (overruled: listed, never in scope; overruled_on, overruled_on_day: the job ServiceMinder booked from it, null when that install is no longer booked). Owner and office only. Read only.';
revoke all on table serviceminder_job_listed from public, anon, authenticated;
grant select on table serviceminder_job_listed to authenticated;

-- The proposals offered on a live job (as in 20261207000001). An office choice ServiceMinder's record
-- overrules holds nothing anywhere: the job is offered what it would be without it, and the proposal is
-- on no job by it (once ServiceMinder no longer books it, the customer's jobs are offered it).
create or replace view serviceminder_job_offers with (security_barrier = true) as
with jobs as (
  select distinct h.job_id, h.contact_id from serviceminder_held_bookings h
   where h.contact_id is not null
     and not exists (select 1 from serviceminder_jobs_waiting w where w.job_id = h.job_id)
     and serviceminder_updates_read()
), has as (
  -- A root (read, or being read and not refused) or an office choice (none too) not overruled, of a
  -- proposal ServiceMinder still has.
  select distinct x.job_id
    from serviceminder_job_mains x left join serviceminder_proposals p on p.id = x.proposal_id
   where p.gone_at is null
     and not (p.id is null and x.proposal_id is not null
              and exists (select 1 from serviceminder_root_refusals f where f.proposal_id = x.proposal_id and f.refused_at is not null))
     and not exists (select 1 from serviceminder_job_overruled o where o.job_id = x.job_id and o.proposal_id = x.proposal_id and o.choice_id = x.choice_id)
), taken as (
  -- On a live job: ServiceMinder's record, or an office choice it does not overrule.
  select distinct x.proposal_id from serviceminder_job_mains x
   where x.proposal_id is not null
     and not exists (select 1 from serviceminder_job_overruled o where o.job_id = x.job_id and o.proposal_id = x.proposal_id and o.choice_id = x.choice_id)
)
select distinct j.job_id, p.id as proposal_id, case when h.job_id is null then 'possible' else 'also' end as kind
  from jobs j
  join serviceminder_proposals p on btrim(p.contact_id) = j.contact_id
  left join has h on h.job_id = j.job_id
 where p.accepted_on is not null and p.gone_at is null and p.change_order_for is null and p.bundle_with is null
   and not exists (select 1 from taken k where k.proposal_id = p.id)
   and (current_user not in ('anon', 'authenticated') or (has_role('owner', 'office') and not has_role('crew')));
comment on view serviceminder_job_offers is
  'The accepted proposals offered on each live booked job (never counted, never on a crew''s scope): possible (the job has no proposal and no office choice, an office choice ServiceMinder''s record overrules not counting: the office chooses) or also (it has one). Only those of the job''s customer, still in ServiceMinder, not a change order or bundled, and on no live job (an office choice ServiceMinder''s record overrules puts it on none); none while a link of the job''s or of its customer''s other bookings is being read (serviceminder_jobs_waiting), and none while no update will read ServiceMinder (serviceminder_updates_read). Owner and office only. Read only.';
revoke all on table serviceminder_job_offers from public, anon, authenticated;
grant select on table serviceminder_job_offers to authenticated;

-- Each live job in one row, for the Jobs list (as in 20261207000001), and: an office choice on it that
-- ServiceMinder's record overrules (overruled_proposal, the job ServiceMinder booked it for and its
-- first day: overruled_on, overruled_on_day, null when that install is no longer booked; the earliest
-- when more), never its title; and, while
-- updates run but their read of ServiceMinder's appointment list does not work, whether a booking of its
-- customer on another live job has a link Koala could not read (customer_links_not_read: a proposal it
-- is offered may be that install's).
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
         (array_agg(x.overruled_on_day order by x.overruled_on_day nulls last, x.proposal_id) filter (where x.overruled))[1] as overruled_on_day
    from serviceminder_job_tree x group by x.job_id
)
select j.job_id,
       case when coalesce(t.pending, false) or j.links_reading or coalesce(t.counted, 0) = 0 then null else t.total end as sold_total,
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
       u.reads and not u.links and cu.job_id is not null as customer_links_not_read
  from j cross join u left join t on t.job_id = j.job_id left join cu on cu.job_id = j.job_id
 where current_user not in ('anon', 'authenticated') or (has_role('owner', 'office') and not has_role('crew'));
comment on view serviceminder_job_summary is
  'Each live booked job''s ServiceMinder sale in one row: the sold price (null while a proposal on it or a booking''s link is being read, or none counts; the part Koala knows when ServiceMinder refused a counted proposal''s lines), being read (only while an update will read ServiceMinder), asks (possible proposals and no choice: Choose the proposal), the office''s no proposal for this job, a title, where its proposals count when none counts on it (counted_on, counted_on_day), a root ServiceMinder refused to send (refused_proposal), a counted proposal whose lines it refused to send (lines_refused), a booking whose link (the proposal it was booked from) is being read (links_reading: the job waits, never asks), and, while no update will read ServiceMinder, a proposal named on the job that Koala never read, or whose lines it never read (not_read: its price is not known); and whether a booking of its customer on another live job has a link being read (customer_links_reading: the job does not ask and is offered nothing until the next read); and, while updates run but their read of the appointment list does not work, a booking whose link Koala could not read (links_not_read: said plainly; the job asks the office); an office choice ServiceMinder''s record overrules (overruled_proposal; overruled_on, overruled_on_day: the job ServiceMinder booked it for, null when that install is no longer booked); and, while that read does not work, whether a booking of its customer on another live job has a link Koala could not read (customer_links_not_read: a proposal it is offered may be that install''s). Owner and office only. Read only.';
revoke all on table serviceminder_job_summary from public, anon, authenticated;
grant select on table serviceminder_job_summary to authenticated;

-- -----------------------------------------------------------------------------
-- What a crew reads (as in 20261207000001): the work on its card in the first columns (part,
-- quantity, description, taken_off, changed: what code from before this file reads, unchanged in
-- meaning), and, appended, the customer's prices (the owner's decision, Dec 2026: crews see the
-- customer's pricing and rebates on their own jobs, the way ServiceMinder's field ticket shows them):
-- every counted line of every proposal on the crew's card once, what it is (kind), its words (item,
-- words), its unit price, its own discount (discount: the line total is its quantity times its unit
-- price less it) and line total, and its proposal's service line (service_name,
-- service_price), tax and total, whether that total counts on this job (counted_here; else the first
-- day of the job it counts on, counted_on_day: "Counted on the job of ...") and how many proposals
-- count on the job (job_counted: the card's proposals add up to the office's sold price only when it
-- has every one of them; null while the office reads the job's sold price as being read, as
-- serviceminder_job_summary does: a proposal on the job Koala has not read yet, a counted one whose
-- lines it has not read, or a booking whose link is being read). A proposal on the card with no counted
-- line (priced on its service line alone: a bundled Blower Door Test, a sale with no lines) is one row
-- of its own (kind proposal: no line, its head columns only), so every proposal the office counts on
-- the card is there. A proposal's lines on the card always add up to its total, as on the office's
-- job page: its service line, every line and the tax. Never Koala's own costs, margins or pay: a
-- proposal line carries none (serviceminder_proposal_lines.raw has every cost key taken out). Nor a line
-- ServiceMinder marks internal (IsInternal: kept off the customer's proposal, where a franchise may
-- write its crew's labor or pay), to a crew: no row at all (no words, quantity, unit price or amount),
-- and a proposal whose total counts one that carries an amount has no total on a crew's card (total
-- null, total_office_only true): the total less the card's lines would be that labor. The owner and
-- the office read it, as an amount (other), and the total.
-- And, as before:
--   * the office's choices are the whole job's only where the job shows the office's choice
--     (serviceminder_job_tree via office): one ServiceMinder also names on a day of the job is that
--     day's, as any root (each crew its own scope); one ServiceMinder's record overrules is in no scope;
--   * kind, for each line:
--       - work: a line of work on the card (the first columns say it, as before);
--       - removed: a line of work an accepted change order took off whole: listed at its price, so the
--         proposal's lines still add up to its total, never work on the card (the first columns leave
--         it out, as before);
--       - taken_off, changed: an accepted change order's line that takes money off under a part of
--         work, read by what its own words say of the work (below): "Taken off: <part>" and "Changed by
--         a change order: <part>" in the first columns, as before, at its amount;
--       - money: a rebate, a discount, a credit, a fee, financing, tax, a deposit, a line about money
--         under "Sales", any line that takes money off and is no take-off or note, a change order's
--         line read as money: at its amount (a rebate is a negative line), never work on the card;
--       - money too: a line of a part the office hides from crews (appointment_hidden_parts) that takes
--         money off or whose words are about money, whatever the part's name ("Mass Save Incentive",
--         "Instant Savings"): the office's choices for the parts on booked appointments never hide a
--         rebate, a discount or any other money line here;
--       - other: a line of a part of work the office hides from crews that takes nothing off and says
--         nothing about money (never "Sales", never a part named about money: those are always shown
--         here; the proposal's scope before this file left such a part's lines off the crew's card), a
--         line ServiceMinder marks internal, for the owner and the office (a crew never reads it;
--         whatever it says or takes off, it is never work on the card nor a take-off), or one with no
--         words left once amounts are set aside: its amount only, never its words, so the lines still
--         add up;
--       - proposal: no line: a proposal on the card with no counted line, its head columns only;
--   * an accepted change order's line that takes money off under a part of work reads by what its own
--     words say of the work, never by a list of ways to say "free" alone:
--       - a take-off ("Taken off: <part>", taken_off; the one line of work it fits whole is removed)
--         when its words say the work is removed (removed, deleted, declined, cancelled, omitted,
--         dropped, taken off, not needed, no longer, out of scope, the customer will do it themselves, a
--         customer who waived the work), even beside words about money ("Credit - customer removed the
--         air sealing", "Air sealing removed, price adjusted", "declined ..., refund"); or when it fits a
--         line of work whole (the same part, the exact amount, the same size when it says one) and says
--         nothing else: no words, that line's own words (ServiceMinder fills a line's words from the
--         part's), or only a size. Words that remove money are not words that remove the work: "fee
--         waived", "waived the charge", "Waived" alone, "removed the trip charge";
--       - money when its words are about money (a rebate, a discount, a credit, a reduction, a
--         percentage; the work given free in its money sense: no charge, waived, goodwill,
--         complimentary, free of charge, on the house, ...; savings; financing, a fee, a deposit, tax, a
--         payment, a charge, interest, a loan, a balance, a commission, an invoice or bill, an offer,
--         valid until, same as cash, cash back, "$100 off"), when it has no words of its own, or when it
--         repeats a line of work's own words at another amount (a price cut of that line: "Install
--         fiberglass ... 1050SQFT" at -270.00): the work stays on the card;
--       - otherwise a note: the crew keeps the work and reads "Changed by a change order: <part>" and
--         the change order's words beside it (changed): words Koala does not read as removed work nor
--         as money ("On us", "Covered by the utility program", "Covered under warranty", "Half the
--         attic 525SQFT") never take work off the card silently, nor leave it there unsaid;
--   * a line of the part named "Sales" (ignoring case and spaces), where franchises write add-on work
--     beside money, is read by its own words and sign, never by the part's name nor the office's saved
--     choice for "Sales" (made for the parts on booked appointments, and in force there):
--       - work when it takes nothing off (no negative amount or unit price), its words name work (a
--         word left once numbers, sizes, counts and "Sales" are set aside: never no words, "2 EA",
--         "130LNFT" or "Sales" alone) and they say nothing about money (the same words as above):
--         "Baffle attic space at the eaves" at 60.00 or at 0.00 (included), "Bath fan duct and vent run
--         to the exterior", "Foam board over the attic hatch";
--       - money otherwise, at its amount: "Bonus Rebate (Valid Until 12/31)" at -700.00, a discount,
--         "12 months same as cash", tax, a deposit, "10% off", a fee, any negative line;
--       - in an accepted change order, a line that takes something off is a take-off only when its
--         words say so and say nothing about money: that line of work's own words at its amount, words
--         that say the work is removed, or only a size that fits a line whole; anything else is money
--         (never a note), so a Sales line about money, or one with no words, never takes Sales work off,
--         even at its exact amount.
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
     and (has_role('owner', 'office')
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
   where not has_role('owner', 'office') and h.job_id in (select ln.job_id from ln union select hd.job_id from heads hd)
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
comment on view crew_serviceminder_scope_view is
  'The scope sold in ServiceMinder as a crew reads it, with the customer''s prices. First columns, as before (what older app code reads): the work on the card, each line of work''s part, quantity and description; "Taken off: <part>" (taken_off) and "Changed by a change order: <part>" (changed) for an accepted change order''s line that takes money off under a part of work (a take-off when its words say the work is removed, or when it fits a line of work whole and says nothing else; money when its words are about money, it has none, or it repeats a line''s words at another amount; else a note beside the work it leaves on the card); a line of the part named "Sales" read by its own words and sign (work when it takes nothing off, its words name work and say nothing about money); never a line about money, nor the line of work a take-off takes off whole, nor a part of work the office hides, nor a line ServiceMinder marks internal. Appended: every counted line of every proposal on the card once (kind: work, removed, taken_off, changed, money, other), its words (item, words; none for other: a line of a part of work the office hides that takes nothing off and says nothing about money, for the owner and the office a line ServiceMinder marks internal (kept off the customer''s proposal), or no words), its unit price, its own discount (discount; none for other) and line total (a rebate is negative), and its proposal''s title, service line, tax and total, whether that total counts on this job (counted_here; else counted_on_day, the first day of the job it counts on) and how many proposals count on the job (job_counted; null while the office reads the job''s sold price as being read); a proposal with no counted line the reader reads is one row of its own (kind proposal: no line, its head columns only); a proposal''s lines add up to its total. A line ServiceMinder marks internal (where a franchise may write its crew''s labor or pay) never reaches a crew: no row, and a proposal whose total counts one that carries an amount has no total on a crew''s card (total null, total_office_only), so that labor is never worked out by subtraction. The office''s saved part choices (made for booked appointments) never hide a line about money here: a line that takes money off or talks about money is a money line, named, whatever its part. Never Koala''s own costs, margins or pay, never a link. A crew reads its own jobs (as on crew_booked_job_view); on a job of two crews (over the bookings the job holds) the proposals its own bookings and those with no crew bring (the proposal each was booked from; nothing for one whose link Koala does not know yet; the whole job''s for a crew whose own days all name none) and the office''s choices the job shows as the office''s (not one ServiceMinder also names on a day of it, nor one its record overrules); owner and office every job, whole. Read only.';
revoke all on table crew_serviceminder_scope_view from anon, authenticated;
grant select on table crew_serviceminder_scope_view to authenticated;

-- -----------------------------------------------------------------------------
-- Koala's own signed quote on a crew's job, with the customer's prices (the owner's decision, Dec
-- 2026): the option the customer signed (signed_tier, its label) and its items as the customer's
-- document shows them (quotes.snapshot document: kind, the area, the words, the price; a price
-- adjustment is a negative item), and the price signed (quotes.signed_price, else the option's price:
-- what the office's job page shows). Read from the customer's document only, never from Koala's own
-- pricing beside it (its costs, margin, crew cost), and every word through the crew's price stripper
-- (crew_text_without_prices: a material's name can carry its cost). A crew reads its own jobs, once they
-- have a date or have started, as on crew_job_view and crew_serviceminder_scope_view (is_crew_job: its
-- crew's job, or one a booking of its crew is on); owner and office every one. Read only.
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
   and (has_role('owner', 'office')
        or (is_crew_job(j.id) and (j.scheduled_start is not null or j.status <> 'scheduled')));
comment on view crew_signed_quote_view is
  'Koala''s own signed quote on a job as a crew reads it: the option signed, its items from the customer''s document (kind, area, description, price; a price adjustment is negative) and the price signed (quotes.signed_price, else the option''s price). Never Koala''s own pricing (costs, margin). A crew reads its own jobs (is_crew_job) once they have a date or have started, as on crew_job_view; owner and office every one. Read only.';
revoke all on table crew_signed_quote_view from public, anon, authenticated;
grant select on table crew_signed_quote_view to authenticated;

-- -----------------------------------------------------------------------------
-- The crew's older views read only (20261021000001_phase2.sql made them under the database's default
-- privileges, which give the public and signed-in users every right on a new view, and nothing took
-- the writes back). crew_actuals_view is a plain view of job_actuals, so Postgres writes through it as
-- the view's owner, past the table's row security: anyone with the anon key could add actuals to any
-- job, already verified, or move and delete a crew's own. Actuals feed the nightly learning that
-- changes Koala's prices, and verified ones only the owner may change. A crew writes its actuals only
-- through sync_job_actuals() and reads both views as before; the public reads neither (it never had a
-- row to read: the views answer the owner, the office and a crew's own jobs).
-- -----------------------------------------------------------------------------
revoke all on table crew_actuals_view from public, anon, authenticated;
grant select on table crew_actuals_view to authenticated;
revoke all on table crew_job_view from public, anon, authenticated;
grant select on table crew_job_view to authenticated;

-- -----------------------------------------------------------------------------
-- The owner's and the office's one tap (as in 20261207000001), and:
--   * it keeps the customer's other bookings whose link Koala does not know now (unknown_bookings): the
--     only ones ServiceMinder's record can overrule it by (serviceminder_job_overruled);
--   * a proposal already on another live job is refused naming ServiceMinder's job first (one holding a
--     booking booked from it), else the earliest; and so is one the office chose for this job that
--     ServiceMinder's record overrules while ServiceMinder's job is booked (never "already"). An office
--     choice ServiceMinder's record overrules puts the proposal on no job: once ServiceMinder no longer
--     books it, the office can use it for any job of the customer (the one it was sold for);
--   * on the overruled choice's own job, such a tap takes the overruled choice's place (the office's
--     Remove of it, then the new choice).
-- -----------------------------------------------------------------------------
create or replace function serviceminder_office_choose(p_job uuid, p_proposal bigint) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_bookings uuid[];
  v_contacts text[];
  v_contact text;
  p serviceminder_proposals;
  v_other uuid;
  v_id uuid;
  v_own boolean;
  v_unknown uuid[];
  v_old uuid;
begin
  if not (has_role('owner', 'office') and not has_role('crew')) then
    raise exception 'only the owner or the office chooses a job''s proposal' using errcode = '42501';
  end if;
  if p_job is null or not exists (select 1 from jobs j where j.id = p_job) then
    raise exception 'no such job' using errcode = 'P0002';
  end if;
  -- No update reads ServiceMinder (not connected yet, disconnected, automatic updates off): Koala does
  -- not know where the job's bookings came from now, and nothing is offered to choose from.
  if not serviceminder_updates_read() then
    raise exception 'automatic updates from ServiceMinder are not running, so Koala reads nothing from it now: choose once they run'
      using errcode = '55000';
  end if;
  -- The bookings do not change between this look and the choice (the booked jobs' lock, as an
  -- import takes it); nor do the proposals (theirs).
  perform pg_advisory_xact_lock(hashtext('koala.serviceminder_proposals'));
  if schedule_follows_serviceminder() then
    perform pg_advisory_xact_lock(hashtext('koala.booked_jobs'));
  end if;
  select array_agg(distinct h.booking_id order by h.booking_id), array_agg(distinct h.contact_id order by h.contact_id) filter (where h.contact_id is not null)
    into v_bookings, v_contacts
    from serviceminder_held_bookings h where h.job_id = p_job;
  if v_bookings is null then
    raise exception 'this job has no booking still booked in ServiceMinder' using errcode = '55000';
  end if;
  if coalesce(cardinality(v_contacts), 0) = 0 then
    raise exception 'this job has no ServiceMinder customer' using errcode = '22023';
  end if;
  -- Where a booking of the job came from is not read yet, or one of its customer's other bookings (a
  -- page opened before the update): the next read says, and a choice now could count on top of
  -- ServiceMinder's own record, here or on the customer's other install (serviceminder_jobs_waiting).
  select w.own into v_own from serviceminder_jobs_waiting w where w.job_id = p_job;
  if v_own then
    raise exception 'which proposal this install was booked from is being read: choose after the next update' using errcode = '55000';
  elsif not v_own then
    raise exception 'which proposal this customer''s other install was booked from is being read: choose after the next update' using errcode = '55000';
  end if;
  if p_proposal is null then
    if exists (select 1 from serviceminder_job_mains m where m.job_id = p_job and m.via = 'office' and m.proposal_id is null) then
      return jsonb_build_object('job_id', p_job, 'proposal_id', null, 'already', true);
    end if;
    v_contact := v_contacts[1];
  else
    select * into p from serviceminder_proposals x where x.id = p_proposal;
    if not found then
      raise exception 'no such proposal' using errcode = 'P0002';
    end if;
    v_contact := nullif(btrim(p.contact_id), '');
    if v_contact is null or not (v_contact = any (v_contacts)) then
      raise exception 'that proposal is for another ServiceMinder customer than this job''s booking' using errcode = '22023';
    end if;
    if p.gone_at is not null then
      raise exception 'ServiceMinder no longer has that proposal' using errcode = '22023';
    end if;
    if p.accepted_on is null then
      raise exception 'that proposal is not accepted' using errcode = '22023';
    end if;
    if p.change_order_for is not null or p.bundle_with is not null then
      raise exception 'that proposal goes with the proposal it is a change order of, or bundled into' using errcode = '22023';
    end if;
    -- Already on this job (an office choice ServiceMinder's record overrules is not: refused below).
    if exists (select 1 from serviceminder_job_mains m where m.job_id = p_job and m.proposal_id = p_proposal
                  and not exists (select 1 from serviceminder_job_overruled o
                                   where o.job_id = m.job_id and o.proposal_id = m.proposal_id and o.choice_id = m.choice_id)) then
      return jsonb_build_object('job_id', p_job, 'proposal_id', p_proposal, 'already', true);
    end if;
    -- On another live job: ServiceMinder's job first (its record outranks a tap), else the earliest. An
    -- office choice there that ServiceMinder's record overrules puts it on no job.
    select m.job_id into v_other
      from serviceminder_job_mains m join serviceminder_held_bookings h on h.job_id = m.job_id
     where m.proposal_id = p_proposal and m.job_id <> p_job
       and not exists (select 1 from serviceminder_job_overruled o
                        where o.job_id = m.job_id and o.proposal_id = m.proposal_id and o.choice_id = m.choice_id)
     group by m.job_id
     order by bool_or(m.via = 'root') desc, min(h.day), m.job_id
     limit 1;
    if v_other is not null then
      raise exception 'that proposal is already on another job (the job of %)',
        coalesce(to_char((select min(h.day) from serviceminder_held_bookings h where h.job_id = v_other), 'Dy, FMMon FMDD'), 'another day')
        using errcode = '23505', detail = v_other::text;
    end if;
    -- The office's earlier choice of it on this job ServiceMinder's record overrules, the install
    -- ServiceMinder booked from it no longer booked: this tap takes its place (as Remove, then the tap).
    for v_old in select o.choice_id from serviceminder_job_overruled o where o.job_id = p_job and o.proposal_id = p_proposal loop
      perform serviceminder_office_remove(p_job, v_old);
    end loop;
  end if;
  -- The customer's other bookings whose link Koala does not know now (none while the list is read:
  -- the job waits above): ServiceMinder's record of one of these may overrule this tap once read.
  select coalesce(array_agg(distinct k.booking_id order by k.booking_id), '{}') into v_unknown
    from serviceminder_links_unknown k
   where k.contact_id = v_contact and not (k.booking_id = any (v_bookings));
  insert into serviceminder_job_choices (proposal_id, contact_id, booking_ids, unknown_bookings, made_by)
  values (p_proposal, v_contact, v_bookings, v_unknown, auth.uid())
  returning id into v_id;
  perform log_event(case when p_proposal is null then 'serviceminder.proposal_none' else 'serviceminder.proposal_used' end,
                    'jobs', p_job::text, jsonb_build_object('proposal_id', p_proposal, 'choice_id', v_id, 'bookings', cardinality(v_bookings)));
  -- links_unknown: a link of the customer's other bookings Koala could not read: the office is told
  -- that ServiceMinder's record, once read, may overrule this tap (never "every update keeps it").
  return jsonb_build_object('job_id', p_job, 'proposal_id', p_proposal, 'choice_id', v_id, 'already', false,
                            'links_unknown', cardinality(v_unknown) > 0);
end $$;
comment on function serviceminder_office_choose(uuid, bigint) is
  'The owner''s or the office''s one tap: this accepted proposal of the job''s customer is the job''s (Use for this job), or none is (null: No proposal for this job). Kept on the bookings the job holds now and the customer, with the customer''s other bookings whose link Koala does not know now (unknown_bookings: ServiceMinder''s record may overrule the tap by those only, or one it booked in their place; links_unknown says so). One already on another live job is refused (23505), naming ServiceMinder''s job first (an office choice ServiceMinder''s record overrules puts it on none); a tap of one the office chose here that ServiceMinder''s record overrules takes that choice''s place once ServiceMinder''s install is no longer booked. Audited.';
revoke all on function serviceminder_office_choose(uuid, bigint) from public, anon;
grant execute on function serviceminder_office_choose(uuid, bigint) to authenticated;

-- -----------------------------------------------------------------------------
-- An update's record of its read (as in 20261207000001), and: a whole read of ServiceMinder's
-- appointment list (counts.roots_read) in an update whose appointments were saved, complete for its
-- window, before that read settles the office's taps made before it while a link of their customer
-- was not known (serviceminder_job_choices.settled_at): what Koala learned of the customer's bookings
-- up to that read is what ServiceMinder's record says of each such tap (serviceminder_job_overruled);
-- a booking it learns of later is R4. The update records its appointments first
-- (appointment_sync_finish, lib/appointments/sync/run.ts), so their record is there: this update's
-- (the one that took the proposals' lock, serviceminder_proposals_claim), ok or partial, complete.
-- An update whose appointments were not saved (Koala could not save them, a column changed, an empty
-- download, ...) still reads the list whole (links_read), but settles nothing: a move ServiceMinder
-- made before it (an install cancelled and booked again) comes in with the next one that saves them.
-- -----------------------------------------------------------------------------
create or replace function serviceminder_proposals_finish(p_run uuid, p_result jsonb)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_status text := p_result->>'status';
  v_counts jsonb := case when jsonb_typeof(p_result->'counts') = 'object' then p_result->'counts' else '{}' end;
  v_complete boolean;
  v_full boolean;
  v_roots boolean;
  v_from timestamptz;
  v_key timestamptz;
  v_settles boolean;
begin
  if p_result is null or jsonb_typeof(p_result) <> 'object' or v_status is null or v_status not in ('ok', 'partial', 'failed')
     or coalesce(p_result->>'mode', '') not in ('full', 'changes', 'roots') then
    raise exception 'the result must say ok, partial or failed, and full, changes or roots' using errcode = '22023';
  end if;
  begin
    v_complete := coalesce((p_result->>'complete')::boolean, false);
    v_full := coalesce((p_result->>'full')::boolean, false);
    v_roots := coalesce((v_counts->>'roots_read')::boolean, false);
    v_from := (p_result->>'changes_from')::timestamptz;
    v_key := (p_result->>'key_saved_at')::timestamptz;
  exception when data_exception then
    raise exception 'bad result: %', sqlerrm using errcode = '22023';
  end;
  if not serviceminder_proposals_run_holds(p_run) then
    return false;
  end if;
  -- A whole read of the list settles the taps only when this update's appointments were saved,
  -- complete for its window, before it: recorded already (the appointments' lock is free), as this
  -- update's (the run that took the proposals' lock, as of when it took the appointments' one).
  select v_roots and exists (
           select 1 from serviceminder_proposal_sync p join appointment_sync_state s on s.source = 'serviceminder'
            where p.source = 'serviceminder' and p.run_id = p_run
              and s.run_id is distinct from p_run
              and s.last_attempt_at is not distinct from p.run_started_at
              and s.last_finished_at >= s.last_attempt_at
              and s.last_status in ('ok', 'partial') and coalesce(s.last_complete, false))
    into v_settles;
  -- Only where each booking came from was read (the proposals wait after failures): that read is
  -- recorded, and the proposals' lock freed; their own status, counts and failures stay as they are.
  if p_result->>'mode' = 'roots' then
    update serviceminder_proposal_sync set
      roots_read_from = case when not v_roots then roots_read_from
                             when run_id = p_run then coalesce(run_started_at, now())
                             else coalesce((select s.last_attempt_at from appointment_sync_state s where s.source = 'serviceminder'), now()) end,
      roots_failures = case when v_roots then 0 else roots_failures + 1 end,
      run_id = case when run_id = p_run then null else run_id end,
      run_until = case when run_id = p_run then null else run_until end,
      run_trigger = case when run_id = p_run then null else run_trigger end,
      run_started_at = case when run_id = p_run then null else run_started_at end,
      updated_at = now()
     where source = 'serviceminder';
    -- The first whole read of the list recorded after a tap made while a link of its customer was not
    -- known, in an update that saved its appointments, settles the tap: what Koala learned of the
    -- customer's bookings up to now is what ServiceMinder's record says of it (serviceminder_job_overruled).
    if v_settles then
      update serviceminder_job_choices set settled_at = now()
       where settled_at is null and cardinality(unknown_bookings) > 0 and made_at < now();
    end if;
    perform log_event('serviceminder.proposal_links_read', 'serviceminder_proposal_sync', 'serviceminder', jsonb_build_object(
      'roots_listed', (v_counts->>'roots_listed')::int, 'roots_named', (v_counts->>'roots_named')::int, 'roots_read', v_roots, 'taps_settle', v_settles));
    return true;
  end if;
  update serviceminder_proposal_sync set
    last_attempt_at = case when run_id = p_run then coalesce(run_started_at, now())
                           else coalesce((select s.last_attempt_at from appointment_sync_state s where s.source = 'serviceminder'), now()) end,
    last_finished_at = now(),
    last_success_at = case when v_status in ('ok', 'partial') then now() else last_success_at end,
    last_status = v_status,
    last_mode = p_result->>'mode',
    last_trigger = case when run_id = p_run then run_trigger
                        else (select s.last_trigger from appointment_sync_state s where s.source = 'serviceminder') end,
    last_counts = v_counts,
    last_error_kind = p_result->>'error_kind',
    last_error = left(p_result->>'error', 1000),
    failures = case when v_status = 'failed' then failures + 1 else 0 end,
    changes_from = case when v_complete and v_status <> 'failed' and v_from is not null then v_from else changes_from end,
    full_at = case when v_complete and v_full and v_status <> 'failed' then now() else full_at end,
    key_saved_at = case when v_complete and v_status <> 'failed' and v_key is not null then v_key else key_saved_at end,
    -- The whole appointment list was read and kept (serviceminder_roots_apply): as of when the update
    -- began, so a booking ServiceMinder changed while it ran is read again by the next one.
    roots_read_from = case when not v_roots then roots_read_from
                           when run_id = p_run then coalesce(run_started_at, now())
                           else coalesce((select s.last_attempt_at from appointment_sync_state s where s.source = 'serviceminder'), now()) end,
    -- An update that did not read the list whole (it failed, it stopped before it, or the read of the
    -- proposals failed first): one more in a row (serviceminder_links_read).
    roots_failures = case when v_roots then 0 else roots_failures + 1 end,
    -- Recorded: the proposals' lock is free again.
    run_id = case when run_id = p_run then null else run_id end,
    run_until = case when run_id = p_run then null else run_until end,
    run_trigger = case when run_id = p_run then null else run_trigger end,
    run_started_at = case when run_id = p_run then null else run_started_at end,
    updated_at = now()
   where source = 'serviceminder';
  -- The first whole read of the list recorded after a tap made while a link of its customer was not
  -- known, in an update that saved its appointments, settles the tap: what Koala learned of the
  -- customer's bookings up to now is what ServiceMinder's record says of it (serviceminder_job_overruled).
  if v_settles then
    update serviceminder_job_choices set settled_at = now()
     where settled_at is null and cardinality(unknown_bookings) > 0 and made_at < now();
  end if;
  perform log_event('serviceminder.proposals_read', 'serviceminder_proposal_sync', 'serviceminder', jsonb_build_object(
    'status', v_status, 'mode', p_result->>'mode', 'complete', v_complete,
    'listed', (v_counts->>'listed')::int, 'added', (v_counts->>'added')::int, 'changed', (v_counts->>'changed')::int,
    'unchanged', (v_counts->>'unchanged')::int, 'details', (v_counts->>'details')::int, 'details_left', (v_counts->>'details_left')::int,
    'linked', (v_counts->>'linked')::int, 'possible', (v_counts->>'possible')::int,
    'roots_listed', (v_counts->>'roots_listed')::int, 'roots_named', (v_counts->>'roots_named')::int, 'roots_read', (v_counts->>'roots_read')::boolean,
    'taps_settle', v_settles, 'error_kind', p_result->>'error_kind'));
  return true;
end $$;
comment on function serviceminder_proposals_finish(uuid, jsonb) is
  'Records a read of the ServiceMinder proposals (only the update holding the lock): status, counts, error in plain words; a complete read moves where the next read of changes starts, and a complete read of the appointment list (counts.roots_read) when a booking with no record is none named (one that did not read it whole counts toward serviceminder_links_read). Mode roots: only where each booking came from was read (the proposals wait after failures): their own status stays. A complete read of the list in an update whose appointments were saved (recorded first, ok or partial, complete) settles the office''s taps made before it while a link of their customer was not known (serviceminder_job_choices.settled_at). Audited with counts only. Server only.';
revoke all on function serviceminder_proposals_finish(uuid, jsonb) from public, anon, authenticated;
grant execute on function serviceminder_proposals_finish(uuid, jsonb) to service_role;

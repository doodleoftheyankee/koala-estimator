-- =============================================================================
-- ServiceMinder proposals, fixes on top of 20261207000001_serviceminder_proposals.sql (applied in
-- production: that file is never edited). Which job a proposal is on stays "ServiceMinder's own record,
-- else the office's one tap; Koala never guesses". This makes the record outrank the tap wherever the
-- two meet, and a change order that gives work free is money (docs/serviceminder-sync.md "Proposals").
--
--   * ServiceMinder's record outranks the office's tap that R5 would have refused
--     (serviceminder_job_overruled). While updates run but their read of ServiceMinder's appointment
--     list does not work, a link Koala does not know is not being read: the jobs ask and the office's
--     tap works (20261207000001, serviceminder_links_read). Such a tap may name the proposal
--     ServiceMinder in fact booked the customer's other install from: the tap keeps the customer's
--     other bookings whose link Koala did not know then (serviceminder_job_choices.unknown_bookings).
--     Once a read names the proposal on one of those, the tap is overruled, for good: listed on its job
--     with where ServiceMinder booked it (serviceminder_job_listed overruled, overruled_on,
--     overruled_on_day; the Jobs list: serviceminder_job_summary overruled_proposal, overruled_on,
--     overruled_on_day; no job when that install is no longer booked, cancelled or not), never in its
--     scope there (not counted, not on its crew's card, nothing that goes with it), holding nothing back
--     (the job asks again when the customer has another accepted proposal on no job), and the office
--     can Remove it. The proposal counts on ServiceMinder's job, as it would have had the tap been
--     refused then; and when ServiceMinder cancels that install the tap does not come back on its own
--     (the office removes it, and may then use the proposal again; or taps it again on the job, which
--     takes the overruled one's place). A tap made while every link of the customer was known is never
--     overruled: a booking ServiceMinder makes later from the same proposal (a second phase, a return
--     visit) is R4 (listed on each job, its scope on each crew's card, counted once on the earliest), as
--     is one where ServiceMinder names the proposal on one of the tap's own bookings (the tapped job
--     split since, a day booked again).
--     While the read of the list does not work, a job whose customer has another live job with a link
--     Koala could not read says so (serviceminder_job_summary.customer_links_not_read): a proposal it is
--     offered may be that install's, and ServiceMinder's record wins once read.
--   * The office's tap of the proposal ServiceMinder also names on the same job: ServiceMinder's record
--     (root) is what the job shows, and the office's choice stays visible beside it
--     (serviceminder_job_listed.choice_id on the root's row: the office can Remove it). It is no longer
--     "the whole job's" on the crew's cards (crew_serviceminder_scope_view): the proposal is the scope of
--     the day ServiceMinder names it on, so on a job of two crews the other crew reads only its own.
--   * A change order's line that takes money off under the work's own part with words of its own that
--     give the work free ("No charge", "Waived", "Goodwill", "Complimentary", "N/C", "free of charge",
--     "for free", "free for the customer", "Free" first, "at no cost", ...) is money, never a take-off:
--     the crew keeps the work (crew_serviceminder_scope_view money words). Never "free" in the
--     product's words ("formaldehyde-free", "dust-free", "(formaldehyde free)"). And a take-off line that copies a line of
--     work it fits whole (the same part, the exact amount, the same words: ServiceMinder fills a line's
--     words from the part's) takes that work off whatever its words say.
--   * Use for this job of a proposal on another live job names ServiceMinder's job first (the job
--     whose booking was booked from it), else the earliest.
--
-- Additive and idempotent: one new column on the office's choices (unknown_bookings, empty for any
-- choice made before), one new view, views and one function made again with the same columns (columns
-- are only appended). Nothing here writes quotes, appointments, jobs or job_bookings, no row of those
-- changes, and no trigger is put anywhere, so main's code (which reads the views' first columns and
-- calls the same functions) and the automatic updates' code work the same with this applied. Running it
-- twice changes nothing.

-- The customer's other bookings whose link (the proposal ServiceMinder says each was booked from) Koala
-- did not know when the office tapped (serviceminder_links_unknown then): the bookings ServiceMinder's
-- record may overrule the tap by. Empty: every link was known, and the tap is never overruled.
alter table serviceminder_job_choices add column if not exists unknown_bookings uuid[] not null default '{}';
comment on column serviceminder_job_choices.unknown_bookings is
  'The customer''s other bookings (not the choice''s own) whose link Koala did not know when the office tapped (serviceminder_links_unknown then). ServiceMinder''s record overrules the tap only by one of these (serviceminder_job_overruled). Empty: every link was known.';
-- =============================================================================

-- -----------------------------------------------------------------------------
-- The office's choices ServiceMinder's record overrules: the taps R5 would have refused had Koala known
-- the customer's links. ServiceMinder names the chosen proposal as the root of a booking whose link Koala
-- did not know when the office tapped (unknown_bookings), whether a live job still holds that booking or
-- not (cancelled since, moved away: the tap does not come back on its own); the job the choice is on has
-- no booking booked from it; and ServiceMinder names it on none of the choice's own bookings (where they
-- agree, nothing is overruled). A booking ServiceMinder makes from it after the tap, or one whose link was
-- known then, never overrules it (R4: listed on each job, counted once). root_job, root_day: the live job
-- ServiceMinder booked from it (the earliest first day; a tie: the lowest id) and its first day; null when
-- none is booked now. For the views below and the server only.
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
   and exists (select 1 from serviceminder_appointment_roots a
                where a.booking_id = any (c.unknown_bookings) and not (a.booking_id = any (c.booking_ids))
                  and a.root_proposal_id = y.proposal_id)
   and not exists (select 1 from serviceminder_job_mains s where s.job_id = y.job_id and s.proposal_id = y.proposal_id and s.via = 'root')
   and not exists (select 1 from serviceminder_appointment_roots a where a.booking_id = any (c.booking_ids) and a.root_proposal_id = y.proposal_id);
comment on view serviceminder_job_overruled is
  'The office''s choices ServiceMinder''s own record overrules: the proposal is the root of a booking of the customer whose link Koala did not know when the office tapped (serviceminder_job_choices.unknown_bookings; booked now or not), the choice''s job has none booked from it, and ServiceMinder names it on none of the choice''s own bookings. root_job, root_day: the live job ServiceMinder booked from it (the earliest) and its first day; null when none is booked now. For the views below and the server only.';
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
-- overrules holds nothing back: the job is offered what it would be without it.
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
  select distinct x.proposal_id from serviceminder_job_mains x where x.proposal_id is not null
)
select distinct j.job_id, p.id as proposal_id, case when h.job_id is null then 'possible' else 'also' end as kind
  from jobs j
  join serviceminder_proposals p on btrim(p.contact_id) = j.contact_id
  left join has h on h.job_id = j.job_id
 where p.accepted_on is not null and p.gone_at is null and p.change_order_for is null and p.bundle_with is null
   and not exists (select 1 from taken k where k.proposal_id = p.id)
   and (current_user not in ('anon', 'authenticated') or (has_role('owner', 'office') and not has_role('crew')));
comment on view serviceminder_job_offers is
  'The accepted proposals offered on each live booked job (never counted, never on a crew''s scope): possible (the job has no proposal and no office choice, an office choice ServiceMinder''s record overrules not counting: the office chooses) or also (it has one). Only those of the job''s customer, still in ServiceMinder, not a change order or bundled, and on no live job; none while a link of the job''s or of its customer''s other bookings is being read (serviceminder_jobs_waiting), and none while no update will read ServiceMinder (serviceminder_updates_read). Owner and office only. Read only.';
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
-- What a crew reads (as in 20261207000001), but:
--   * the office's choices are the whole job's only where the job shows the office's choice
--     (serviceminder_job_tree via office): one ServiceMinder also names on a day of the job is that
--     day's, as any root (each crew its own scope); one ServiceMinder's record overrules is in no scope;
--   * words of a line's own that give the work free (no charge, waived, goodwill, complimentary, a gift,
--     N/C, free of charge, for free, free for the customer, words that start with "Free", at no cost,
--     comped, on the house) are words about money: such a line in a change order is money, never a
--     take-off. Never "free" in the product's words: "formaldehyde-free", "dust-free" or "(formaldehyde
--     free)" say what the product is;
--   * a change order's line that copies a line of work it fits whole (the same part, the exact amount
--     taken off, the same words: ServiceMinder fills a line's words from the part's default text) takes
--     that work off whatever its words say: the part's words cannot turn removed work into money.
-- -----------------------------------------------------------------------------
create or replace view crew_serviceminder_scope_view with (security_barrier = true) as
with ln as (
  select t.job_id, t.proposal_id, t.parent_id, t.via, t.path, l.line_no, l.quantity, l.line_total,
         serviceminder_crew_text(l.part_name) as part,
         serviceminder_crew_text(l.description) as description,
         lower(regexp_replace(btrim(coalesce(l.part_name, '')), '\s+', ' ', 'g')) as part_key,
         serviceminder_quantity_words(l.description) as qty,
         coalesce(l.line_total, 0) < 0 or coalesce(l.unit_price, 0) < 0 as takes_off,
         coalesce(l.part_name, '') ~* '(rebate|sales|discount|fee|deposit|tax|credit|financ|payment)' as money_part,
         coalesce(l.description, '') ~* ('(\m(rebate|discount|coupon|promo|incentive|refund|credit|bonus|reduction|reduced|adjustment|courtesy|allowance|price|percent'
                                         || '|waiv|goodwill|complimentary|gift)|\m(comped|comp''d|n/c)\M|\mno[\s-]+((extra|additional)\s+)?(charge|cost)'
                                         || '|^\s*free\M(?!-)|\mfree\s+of\s+(charge|cost)|\mfor\s+free\M|\mfree\s+(for|to)\s+(the\s+|this\s+|our\s+)?(customer|client|homeowner|owner)'
                                         || '|\mon\s+the\s+house\M|[0-9]\s*%)') as money_words,
         lower(regexp_replace(btrim(coalesce(l.description, '')), '\s+', ' ', 'g')) as words_key,
         (select h.hidden from appointment_hidden_parts h
           where lower(regexp_replace(btrim(h.name), '\s+', ' ', 'g')) = lower(regexp_replace(btrim(coalesce(l.part_name, '')), '\s+', ' ', 'g'))
           limit 1) as office_hides
    from serviceminder_job_tree t
    join jobs j on j.id = t.job_id
    join serviceminder_proposal_lines l on l.proposal_id = t.proposal_id
   where t.in_scope and l.counted
     and (has_role('owner', 'office')
          or (is_crew_job(j.id) and (j.scheduled_start is not null or j.status <> 'scheduled')))
), work as (
  -- The lines of work: not hidden (the office's choice for the part, else a part about money is), and
  -- taking nothing off.
  select * from ln where not ln.takes_off and not coalesce(ln.office_hides, ln.money_part)
), takes as (
  -- An accepted change order's line that takes something off, of a part of work (it is in scope only
  -- once accepted, as what it changes).
  select * from ln
   where ln.via = 'change_order' and ln.takes_off and ln.part_key <> ''
     and not coalesce(ln.office_hides, false) and not ln.money_part
), fits as (
  -- Each line of work it fits whole, among what was there when it was written: the proposal it changes
  -- and that proposal's earlier change orders (a lower ServiceMinder Id). The same part and the exact
  -- amount; when its words say a size, the same size too (words with no size, or none, say nothing
  -- against it: a take-off line is often written with the part alone). A line with words about money
  -- fits only a line of work whose words it repeats (a copy of that line).
  select o.job_id, o.proposal_id as off_id, o.line_no as off_line, w.proposal_id, w.line_no
    from takes o
    join work w on w.job_id = o.job_id
               and (w.proposal_id = o.parent_id or (w.via = 'change_order' and w.parent_id = o.parent_id and w.proposal_id < o.proposal_id))
               and w.part_key = o.part_key and w.line_total = -o.line_total and (o.qty is null or w.qty is not distinct from o.qty)
   where not o.money_words or o.words_key = w.words_key
), cand as (
  -- Those that may read as scope: words not about money, or a copy of a line of work it fits whole.
  select o.* from takes o
   where not o.money_words or exists (select 1 from fits f where f.job_id = o.job_id and f.off_id = o.proposal_id and f.off_line = o.line_no)
), off as (
  -- What it takes off, when it reads as scope: it fits a line of work whole, or its words say how much.
  select o.* from cand o
   where o.qty is not null or exists (select 1 from fits f where f.job_id = o.job_id and f.off_id = o.proposal_id and f.off_line = o.line_no)
), gone as (
  -- The one line of work each take-off fits whole.
  select f.job_id, min(f.proposal_id) as proposal_id, min(f.line_no) as line_no
    from fits f
   group by f.job_id, f.off_id, f.off_line
  having count(*) = 1
), lines_out as (
  select w.job_id, w.proposal_id, w.via, w.path, w.line_no, w.part, w.quantity, w.description, false as taken_off
    from work w
   where not exists (select 1 from gone g where g.job_id = w.job_id and g.proposal_id = w.proposal_id and g.line_no = w.line_no)
  union all
  select o.job_id, o.proposal_id, o.via, o.path, o.line_no, 'Taken off: ' || o.part, abs(o.quantity)::numeric(14,4), o.description, true
    from off o
   where o.part is not null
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
   where not has_role('owner', 'office') and h.job_id in (select ln.job_id from ln)
), own_only as (
  -- The jobs of two crews: a booking the job holds is another crew's.
  select distinct held.job_id from held where not held.own and not held.no_crew
)
select x.job_id, x.proposal_id,
       case x.via when 'root' then 0 when 'office' then 0 when 'bundled' then 1 else 2 end as sort,
       x.line_no, x.part, x.quantity, x.description, x.taken_off
  from lines_out x
 where (x.part is not null or x.description is not null)
   and (not exists (select 1 from own_only o where o.job_id = x.job_id)
        -- The office's choices are the whole job's: those the job shows as the office's (not one
        -- ServiceMinder also names on a day of the job: that is the day's, as any root).
        or exists (select 1 from serviceminder_job_tree m where m.job_id = x.job_id and m.depth = 0 and m.via = 'office' and m.proposal_id = x.path[1])
        -- What the reader's own bookings, and those with no crew, bring: the proposal each was booked from.
        or exists (select 1 from held h where h.job_id = x.job_id and (h.own or h.no_crew) and h.root = any (x.path))
        -- A crew whose own days on the job all name none (booked by hand, and known to be) reads the whole
        -- job's. One of its own days that names a proposal, or whose link Koala does not know yet, brings that
        -- (or nothing until it is read): a day by hand then adds nothing, never another crew's proposal.
        or exists (select 1 from held h where h.job_id = x.job_id and h.own having bool_and(h.root is null and not h.unknown)));
comment on view crew_serviceminder_scope_view is
  'The scope sold in ServiceMinder as a crew reads it: each in-scope line''s part, quantity and description, no price, no total, no link; hidden lines (rebates, Sales, money lines, the office''s choices) and options not chosen left out, and never a line that takes money off (words that give the work free are about money). What an accepted change order takes off as scope (it fits a line of work whole, or says how much) is said ("Taken off: <part>", taken_off), with no amount, and a line of work it takes off whole is left out. A crew reads its own jobs (as on crew_booked_job_view); on a job of two crews (over the bookings the job holds) the scope its own bookings and those with no crew bring (the proposal each was booked from; nothing for one whose link Koala does not know yet; the whole job''s for a crew whose own days all name none) and the office''s choices the job shows as the office''s (not one ServiceMinder also names on a day of it, nor one its record overrules); owner and office every job, whole. Read only.';
revoke all on table crew_serviceminder_scope_view from anon, authenticated;
grant select on table crew_serviceminder_scope_view to authenticated;

-- -----------------------------------------------------------------------------
-- The owner's and the office's one tap (as in 20261207000001), and:
--   * it keeps the customer's other bookings whose link Koala does not know now (unknown_bookings): the
--     only ones ServiceMinder's record can overrule it by (serviceminder_job_overruled);
--   * a proposal already on another live job is refused naming ServiceMinder's job first (one holding a
--     booking booked from it), else the earliest; and so is one the office chose for this job that
--     ServiceMinder's record overrules while ServiceMinder's job is booked (never "already");
--   * once that install is no longer booked, a tap of it on this job takes the overruled choice's place
--     (the office's Remove of it, then the new choice).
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
    -- On another live job: ServiceMinder's job first (its record outranks a tap), else the earliest.
    select m.job_id into v_other
      from serviceminder_job_mains m join serviceminder_held_bookings h on h.job_id = m.job_id
     where m.proposal_id = p_proposal and m.job_id <> p_job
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
  return jsonb_build_object('job_id', p_job, 'proposal_id', p_proposal, 'choice_id', v_id, 'already', false);
end $$;
comment on function serviceminder_office_choose(uuid, bigint) is
  'The owner''s or the office''s one tap: this accepted proposal of the job''s customer is the job''s (Use for this job), or none is (null: No proposal for this job). Kept on the bookings the job holds now and the customer, with the customer''s other bookings whose link Koala does not know now (unknown_bookings: ServiceMinder''s record may overrule the tap by those only). One already on another live job is refused (23505), naming ServiceMinder''s job first; a tap of one the office chose here that ServiceMinder''s record overrules takes that choice''s place once ServiceMinder''s install is no longer booked. Audited.';
revoke all on function serviceminder_office_choose(uuid, bigint) from public, anon;
grant execute on function serviceminder_office_choose(uuid, bigint) to authenticated;

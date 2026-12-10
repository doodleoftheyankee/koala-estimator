-- =============================================================================
-- ServiceMinder proposals: what each booked job was sold for, read from ServiceMinder in bulk, so
-- nobody downloads proposals one by one (lib/proposals, docs/serviceminder-sync.md "Proposals").
-- The franchise writes its proposals in ServiceMinder, not in Koala. Each automatic update reads
-- them with the same org API key, after the appointments, while it still holds the update's lock
-- (appointment_sync_state.run_id).
--
-- Which job a proposal is on: ServiceMinder's own record, else the office's one tap. Koala never
-- guesses.
--
--   * serviceminder_proposals: one row per ServiceMinder proposal (its Id is the key): the
--     customer (ServiceMinder contact id, name, service address), the proposal and accepted dates,
--     the status exactly as ServiceMinder shows it (its values are not documented: the accepted
--     date is what says accepted), the title, the service line, the tax and the total (the service
--     line, the lines in the total and the tax: rebates are negative lines). No email, no phone, no
--     cost. Owner and office read every one; an estimator only those of the customers of the
--     estimate visits assigned to them (the visits they wrote the proposals for, prices included, as
--     they see their own estimates); a crew none.
--   * serviceminder_proposal_lines: each line as ServiceMinder sends it (part, description, notes,
--     quantity, unit price, discount, line total, tax, option, internal), and the raw line minus
--     any cost (UnitCost and every other key that names a cost: never stored, never shown). Who
--     reads them: as for their proposal.
--   * serviceminder_proposal_urls: the customer-facing link to view and accept a proposal
--     (ClientUrl). Owner and office only: never an estimator, a crew or a log.
--   * serviceminder_appointment_roots: ServiceMinder's own record of where each booking came from.
--     Its appointment list names, for each appointment, the customer proposal it was booked from
--     (AppointmentSlot.RootProposalId). Each update reads it for the update's days and keeps it
--     here, one row per booking Koala has (0, null or missing: none named). A booking the list did
--     not send keeps what was kept. Only the server writes it (serviceminder_roots_apply). This is
--     a table of its own: no appointment, booking, job or quote row changes. A booking with no row
--     that ServiceMinder changed after the last complete read of the list began (or with none ever
--     complete: serviceminder_proposal_sync.roots_read_from) is not read yet, never "none named"
--     (serviceminder_links_unread); one with no row that such a read did not name is none named.
--   * serviceminder_job_choices: the office's one tap ("Use for this job", or "No proposal for this
--     job": a choice with no proposal). Kept on the bookings the job held when the office tapped
--     (their ids) and the customer's ServiceMinder contact id. It is on whichever live job holds any
--     of those bookings while they are still that customer's. When all of them are cancelled, or
--     moved to another customer, it is on no job (kept, shown nowhere): the install booked again
--     asks again. Only the owner and the office make or remove one (serviceminder_office_choose,
--     serviceminder_office_remove). Audited.
--   * serviceminder_root_refusals: a root proposal Koala does not have yet whose details
--     ServiceMinder refused: asked for again at most once a day.
--
-- The job's proposals are a view over what is there now. Nothing is stored per job, and no trigger
-- runs on jobs or bookings. So merges, splits, a crew's Complete, a second crew, cancels and
-- rebooks, and moves of day or house need no code of their own:
--   * serviceminder_held_bookings: the bookings each live job holds (not cancelled; still booked,
--     or, once the job is started, a day ServiceMinder took off after the Start whose work was begun:
--     on or before the day of the Start), each with its customer and day.
--   * A job's proposals (serviceminder_job_mains): the distinct root proposals of the bookings it
--     holds (a proposal of another customer than the booking's is not one), and the office's
--     choices on it.
--   * A booking whose link Koala does not know (serviceminder_links_unknown: the update's read of
--     the appointment list did not get through, or ServiceMinder changed it since) is not "none
--     named". While an update will read it and that read works (serviceminder_links_read,
--     serviceminder_links_unread), the job's total is being read; and as a customer's proposal is on a
--     job by the root of one of that customer's bookings, every job of that customer waits
--     (serviceminder_jobs_waiting): nothing is offered on it, it does not ask, and the office cannot
--     choose for it. The next update that reads the list says. While updates run but that read does not
--     work (it never got through and an update failed to read it, or two in a row failed since; the
--     proposals step failing too), it is not being read: the job says plainly that it could not be
--     read, holds nothing back and asks the office, and the office's tap works.
--     Connected or not, such a booking brings nothing onto its crew's scope until it is read.
--   * Being read only when an update will read it (serviceminder_updates_read: ServiceMinder
--     connected, automatic updates on, the last update not stopped on a refused key). Before the owner
--     connects ServiceMinder (production at this release: its booked jobs came from the office's CSV
--     import and nothing has read ServiceMinder), after a disconnect, and while automatic updates are
--     off, nothing is being read, no job asks, nothing is offered and the office cannot choose: a job
--     shows what Koala read (nothing, before the first read: as before this feature), and a proposal
--     named on it that Koala never read is not read (serviceminder_job_summary.not_read).
--   * Their change orders and bundled proposals go with them (serviceminder_job_tree), a change
--     order ServiceMinder also names as a booking's root too, on the job of what it changes: a
--     proposal is on a job as what it is. Each one
--     counts only once the customer accepted it (its accepted date) and what it hangs on counts:
--     one declined, not accepted yet, or an alternative the customer did not choose is listed, not
--     counted, and not on the crew's scope. A proposal ServiceMinder no longer has (gone) is listed
--     on its job and never counted; nothing goes with it.
--   * Counted once: a proposal on two or more live jobs (two bookings made from one proposal, a
--     split, an office choice) is listed on each, and its scope is on each crew's card, but its
--     price counts only on the job with the earliest first day (a tie: the lowest job id). The
--     others say where it is counted (on the job page and on the Jobs list).
--   * A root Koala does not have yet is being read (the job's total waits for it, nothing is
--     offered meanwhile) until ServiceMinder refuses to send it. Refused, it holds nothing back, as a
--     proposal ServiceMinder no longer has: listed and said, never counted, and the job asks if it
--     has nothing else. Koala asks for it again once a day; sent, it is the job's as any root. A
--     proposal ServiceMinder lists but whose lines it refuses to send holds nothing back either: the
--     job's sold price is the part Koala knows (lines_refused names it), never "being read" for good.
--   * Possible (serviceminder_job_offers): a live job with no root proposal (one being read
--     counts; one gone or refused does not) and no office choice is offered every accepted
--     proposal of its customer that ServiceMinder still has, is not a change order or bundled
--     into another, and is on no live job; the Jobs list asks for that job ("Choose the
--     proposal"). A job that has a proposal is
--     offered the same as "Also accepted", without asking. These are never counted and never on a
--     crew's scope. Open proposals are not offered (they are on Estimates). A job with a booking
--     whose link is being read, or whose customer has one on another job, is offered nothing until
--     it is read.
--   * serviceminder_job_listed, serviceminder_job_offers, serviceminder_job_summary: what the owner
--     and the office read (the job page, the Jobs list). crew_serviceminder_scope_view: what a crew
--     reads (its own jobs' scope: part, quantity, description, never a price; the hidden lines left
--     out: appointment_hidden_parts, rebates, Sales and other money lines; never a line that takes
--     money off as work; on a job of two crews, the scope its own bookings bring, over the bookings
--     the job holds, as the job's proposals are: the proposal each was booked from (a day with no crew
--     brings its own to every crew), nothing for one whose link Koala does not know yet, the whole
--     job's for a crew whose own days all name none, and the office's choices, which are the whole
--     job's). What an accepted
--     change order takes off as scope (it fits a line of work whole, or says how much) is scope, not
--     money: the crew reads "Taken off: <part>" with no amount, and a line of work it takes off whole
--     (the same part and amount, and the same size when its words say one; one line only) is left out,
--     so a swap (R-38 for R-49) shows only R-49. Any other negative line is money ("20% Reduction"), never on a crew's scope.
--
--   * serviceminder_proposal_sync: the proposals' own status (the last read, how it went in plain
--     words, counts, where the next read of changes starts) and their own lock (an update takes it
--     while it holds the appointments' lock, records its appointments, then reads the proposals:
--     serviceminder_proposals_claim / _release). Owner and office read it.
--   * serviceminder_proposals_apply(run, proposals, meta): the only way proposals are written:
--     the server (service role), for the update that holds the lock. Audited with counts only.
--   * serviceminder_roots_apply(run, roots): the only way the roots are written, the same way.
--   * serviceminder_proposals_finish(run, result): records the read, for that update only, and
--     frees the proposals' lock.
--   * Details ServiceMinder refuses are remembered (details_refusals, details_refused_at; for a
--     root Koala does not have yet, serviceminder_root_refusals): the app asks again at most once a
--     day. One that a complete full read no longer lists, and would have (open, or accepted in its
--     window, or its details refused), is gone (gone_at: deleted in ServiceMinder): not asked for
--     again, never counted, not offered, not on the Estimates list, unless ServiceMinder lists it
--     again.
--
-- Earlier drafts of this file (never in production) worked links out by rules of their own. Every
-- object they made is dropped below, if a database has one.
--
-- Additive and idempotent: new tables, views and functions only. No existing table, view or
-- function changes, nothing here writes quotes, appointments, jobs or job_bookings, and no trigger
-- is put on them, so main's code and the automatic updates' code work the same with this applied.
-- Running it twice changes nothing.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- What earlier drafts made, out (never in production: a no-op on a database that never had them).
-- Their views go first: the crew's scope view is made again below.
-- -----------------------------------------------------------------------------
do $$
declare r record;
begin
  -- (Looked up first: a trigger dropped by name would lock the jobs table even when it is not there.)
  if exists (select 1 from pg_trigger t where t.tgname = 'jobs_serviceminder_proposals_follow' and t.tgrelid = 'jobs'::regclass) then
    drop trigger jobs_serviceminder_proposals_follow on jobs;
  end if;
  for r in select c.relname, c.relkind from pg_class c
            where c.relnamespace = 'public'::regnamespace and c.relkind in ('v', 'r')
              and c.relname in ('serviceminder_job_sold', 'serviceminder_job_proposals', 'serviceminder_job_sold_base', 'serviceminder_job_links',
                                'serviceminder_proposal_links', 'serviceminder_booking_installs')
            order by c.relkind = 'r', c.relname
  loop
    execute format(case r.relkind when 'v' then 'drop view if exists %I cascade' else 'drop table if exists %I cascade' end, r.relname);
  end loop;
  for r in select p.oid::regprocedure::text as sig from pg_proc p
            where p.pronamespace = 'public'::regnamespace
              and p.proname in ('serviceminder_relink', 'serviceminder_job_choice', 'serviceminder_link_days', 'serviceminder_job_house',
                                'serviceminder_job_bookings', 'serviceminder_job_booking', 'serviceminder_job_booking_ids', 'serviceminder_job_holds',
                                'serviceminder_customer_jobs', 'serviceminder_customer_installs', 'serviceminder_job_installs',
                                'serviceminder_install', 'serviceminder_install_of', 'serviceminder_install_sold', 'serviceminder_installs_note',
                                'serviceminder_link_may_take', 'serviceminder_link_candidates', 'serviceminder_link_earlier', 'serviceminder_link_pick',
                                'serviceminder_link_sold_fits', 'serviceminder_link_at_house', 'serviceminder_sale_counts',
                                'serviceminder_proposal_links_house', 'serviceminder_job_proposals_follow_job')
  loop
    execute format('drop function if exists %s cascade', r.sig);
  end loop;
end $$;

-- -----------------------------------------------------------------------------
-- A line without any cost: every key that names a cost (UnitCost, Cost, ...) taken out, at any depth.
-- -----------------------------------------------------------------------------
create or replace function serviceminder_without_cost(j jsonb) returns jsonb
language plpgsql immutable set search_path = public as $fn$
begin
  if j is null then return null; end if;
  if jsonb_typeof(j) = 'object' then
    return coalesce((select jsonb_object_agg(e.key, serviceminder_without_cost(e.value)) from jsonb_each(j) e where e.key !~* 'cost'), '{}'::jsonb);
  elsif jsonb_typeof(j) = 'array' then
    return coalesce((select jsonb_agg(serviceminder_without_cost(x.v) order by x.i) from jsonb_array_elements(j) with ordinality x(v, i)), '[]'::jsonb);
  end if;
  return j;
end $fn$;
comment on function serviceminder_without_cost(jsonb) is 'The JSON with every key that names a cost (UnitCost, Cost, ...) taken out, at any depth: a proposal line as Koala keeps it.';
revoke all on function serviceminder_without_cost(jsonb) from public, anon, authenticated;
grant execute on function serviceminder_without_cost(jsonb) to service_role;

-- -----------------------------------------------------------------------------
-- Proposals
-- -----------------------------------------------------------------------------
create table if not exists serviceminder_proposals (
  id               bigint primary key check (id > 0),
  contact_id       text check (contact_id is null or (btrim(contact_id) <> '' and char_length(contact_id) <= 40)),
  customer_name    text check (char_length(customer_name) <= 200),
  street           text check (char_length(street) <= 200),
  street2          text check (char_length(street2) <= 200),
  city             text check (char_length(city) <= 100),
  state            text check (char_length(state) <= 50),
  zip              text check (char_length(zip) <= 20),
  proposal_date    date,
  status           text check (char_length(status) <= 100),
  accepted_on      date,
  is_open          boolean not null default false,
  title            text check (char_length(title) <= 500),
  service_name     text check (char_length(service_name) <= 300),
  description      text check (char_length(description) <= 4000),
  service_price    numeric(12,2),
  tax              numeric(12,2),
  total            numeric(12,2),
  change_order_for bigint check (change_order_for is null or change_order_for > 0),
  bundle_with      bigint check (bundle_with is null or bundle_with > 0),
  lines_read       boolean not null default false,
  head_hash        text not null check (head_hash ~ '^[0-9a-f]{32}$'),
  lines_hash       text check (lines_hash ~ '^[0-9a-f]{32}$'),
  details_at       timestamptz,
  first_seen_at    timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  seen_at          timestamptz not null default now(),
  constraint serviceminder_proposals_total_with_lines check (total is null or lines_read)
);
comment on table serviceminder_proposals is
  'ServiceMinder proposals (its Id is the key), read in bulk by the automatic updates. Owner and office read every one; an estimator those of the customers of their own estimate visits; a crew none. Written only by serviceminder_proposals_apply. No email, phone or cost.';
comment on column serviceminder_proposals.status is 'As ServiceMinder shows it (the values are not documented): the accepted date says accepted.';
comment on column serviceminder_proposals.accepted_on is 'The day the customer accepted it (AcceptedDate), or null.';
comment on column serviceminder_proposals.is_open is 'Not accepted and not closed: ServiceMinder lists it as open, or its status says nothing of declined, lost, cancelled or expired.';
comment on column serviceminder_proposals.service_price is 'The service line: its base price plus its unit price times its quantity.';
comment on column serviceminder_proposals.total is
  'The service line, the lines in the total (not an option left unchosen) and the tax; rebates are negative lines. Null while the lines are not read.';
comment on column serviceminder_proposals.lines_read is 'The lines are read (from the list, or the proposal''s own details). False: every update asks for them (listed or not) until they are read.';
comment on column serviceminder_proposals.head_hash is 'md5 of everything but the lines, as the app reads it: a change tells the next read to read the lines again.';
comment on column serviceminder_proposals.seen_at is 'When ServiceMinder last sent it (in a list, or its details).';
-- Details ServiceMinder refused (serviceminder_proposals_apply, meta details_refused): how many times
-- in a row and when last, so the app asks again at most once a day, after every other proposal; and
-- gone: refused, and a complete full read no longer lists it (ServiceMinder no longer has it): its
-- lines are not asked for again unless ServiceMinder lists it again.
alter table serviceminder_proposals add column if not exists details_refusals int not null default 0 check (details_refusals >= 0);
alter table serviceminder_proposals add column if not exists details_refused_at timestamptz;
alter table serviceminder_proposals add column if not exists gone_at timestamptz;
comment on column serviceminder_proposals.details_refusals is 'How many times in a row ServiceMinder refused this proposal''s details (its lines); 0 once they are read.';
comment on column serviceminder_proposals.details_refused_at is 'When ServiceMinder last refused its details: the app asks again at most once a day, after every other proposal.';
comment on column serviceminder_proposals.gone_at is 'ServiceMinder no longer has it: its details were refused and a complete full read no longer lists it. Its lines are not asked for again; cleared when ServiceMinder lists it again.';
create index if not exists serviceminder_proposals_contact_idx on serviceminder_proposals (btrim(contact_id));
create index if not exists serviceminder_proposals_change_order_idx on serviceminder_proposals (change_order_for) where change_order_for is not null;
create index if not exists serviceminder_proposals_bundle_idx on serviceminder_proposals (bundle_with) where bundle_with is not null;
create index if not exists serviceminder_proposals_list_idx on serviceminder_proposals (proposal_date desc, id desc);

create table if not exists serviceminder_proposal_lines (
  proposal_id      bigint not null references serviceminder_proposals(id) on delete cascade,
  line_no          int not null check (line_no between 0 and 999),
  line_id          bigint,
  part_name        text check (char_length(part_name) <= 300),
  description      text check (char_length(description) <= 4000),
  notes            text check (char_length(notes) <= 4000),
  quantity         numeric(14,4),
  unit_price       numeric(12,2),
  discount         numeric(12,2),
  line_total       numeric(12,2),
  line_tax         numeric(12,2),
  taxable          boolean,
  internal         boolean not null default false,
  option_id        bigint,
  option_name      text check (char_length(option_name) <= 200),
  option_selected  boolean,
  counted          boolean not null default true,
  raw              jsonb not null default '{}' check (jsonb_typeof(raw) = 'object' and raw = serviceminder_without_cost(raw)),
  primary key (proposal_id, line_no)
);
comment on table serviceminder_proposal_lines is
  'A proposal''s lines in ServiceMinder''s order, and each raw line without any cost. Read as their proposal is.';
comment on column serviceminder_proposal_lines.line_total is 'The line''s total (ExtendedTotal; else quantity times unit price less the discount). A rebate is negative.';
comment on column serviceminder_proposal_lines.counted is 'In the total: false for an option the customer did not choose.';
comment on column serviceminder_proposal_lines.raw is 'The line as ServiceMinder sent it, with every key that names a cost taken out.';

create table if not exists serviceminder_proposal_urls (
  proposal_id bigint primary key references serviceminder_proposals(id) on delete cascade,
  client_url  text not null check (client_url ~ '^https://[^\s]+$' and char_length(client_url) <= 2000)
);
comment on table serviceminder_proposal_urls is 'The customer-facing link to view and accept a proposal (ClientUrl). Owner and office only.';

create table if not exists serviceminder_proposal_sync (
  source           text primary key check (source = 'serviceminder'),
  last_attempt_at  timestamptz,
  last_finished_at timestamptz,
  last_success_at  timestamptz,
  last_status      text check (last_status in ('ok', 'partial', 'failed')),
  last_mode        text check (last_mode in ('full', 'changes')),
  last_trigger     text check (last_trigger in ('open', 'cron', 'now')),
  last_counts      jsonb not null default '{}' check (jsonb_typeof(last_counts) = 'object'),
  last_error_kind  text check (last_error_kind ~ '^[a-z_]{1,40}$'),
  last_error       text check (char_length(last_error) <= 1000),
  failures         int not null default 0 check (failures >= 0),
  changes_from     timestamptz,
  full_at          timestamptz,
  key_saved_at     timestamptz,
  updated_at       timestamptz not null default now()
);
comment on table serviceminder_proposal_sync is
  'The proposals'' own status: the last read (full or changes only), how it went in plain words, counts, failures in a row, and where the next read of changes starts. Owner and office read it; only the server writes it.';
comment on column serviceminder_proposal_sync.changes_from is 'When the last complete read started (the database''s clock): the next read asks for what changed since (less an overlap the app sets).';
comment on column serviceminder_proposal_sync.full_at is 'When the last complete full read finished: every open proposal, and every one changed or accepted in the last 180 days.';
comment on column serviceminder_proposal_sync.key_saved_at is 'The key those reads were made with (serviceminder_connection.saved_at): another key reads everything again.';
-- The proposals' own lock (serviceminder_proposals_claim): an update takes it while it still holds
-- the appointments' lock, records its appointments (which frees that lock), then reads the proposals.
alter table serviceminder_proposal_sync add column if not exists run_id uuid;
alter table serviceminder_proposal_sync add column if not exists run_until timestamptz;
alter table serviceminder_proposal_sync add column if not exists run_trigger text check (run_trigger in ('open', 'cron', 'now'));
alter table serviceminder_proposal_sync add column if not exists run_started_at timestamptz;
comment on column serviceminder_proposal_sync.run_id is 'The update reading the proposals now (serviceminder_proposals_claim), until run_until: no other update reads them meanwhile.';
comment on column serviceminder_proposal_sync.run_started_at is 'When that update took the appointments'' lock (the database''s clock): its read is recorded as of then.';
-- Where the links of bookings stand (serviceminder_links_unread): the last update whose read of
-- ServiceMinder's appointment list was complete, as of when it began.
alter table serviceminder_proposal_sync add column if not exists roots_read_from timestamptz;
comment on column serviceminder_proposal_sync.roots_read_from is
  'When the last update whose read of ServiceMinder''s appointment list (where each booking came from) was complete began (the database''s clock): a booking with no record that ServiceMinder changed after it is not read yet. Null: none was ever complete.';
-- How many updates in a row did not read that list whole (serviceminder_links_read): a link is "being
-- read" only while that read works.
alter table serviceminder_proposal_sync add column if not exists roots_failures int not null default 0 check (roots_failures >= 0);
comment on column serviceminder_proposal_sync.roots_failures is
  'How many updates in a row did not read ServiceMinder''s appointment list whole (0 once one does): a link Koala does not know is being read only while that read works (serviceminder_links_read).';
insert into serviceminder_proposal_sync (source) values ('serviceminder') on conflict (source) do nothing;


-- -----------------------------------------------------------------------------
-- ServiceMinder's own record: the proposal each booking was booked from
-- -----------------------------------------------------------------------------
create table if not exists serviceminder_appointment_roots (
  booking_id       uuid primary key references appointments(id) on delete cascade,
  root_proposal_id bigint check (root_proposal_id is null or root_proposal_id > 0),
  changed_at       timestamptz not null default now()
);
comment on table serviceminder_appointment_roots is
  'ServiceMinder''s own record of the customer proposal each booking was booked from (AppointmentSlot.RootProposalId), as the last update that read it found it. One row per booking Koala has; null: ServiceMinder names none. A booking ServiceMinder''s list did not send keeps what is here. Written only by serviceminder_roots_apply; no signed-in user reads it.';
comment on column serviceminder_appointment_roots.root_proposal_id is 'The proposal ServiceMinder says the appointment came from; null when it names none (0, null or missing).';
comment on column serviceminder_appointment_roots.changed_at is 'When an update last found it different.';
create index if not exists serviceminder_appointment_roots_root_idx on serviceminder_appointment_roots (root_proposal_id) where root_proposal_id is not null;

create table if not exists serviceminder_root_refusals (
  proposal_id bigint primary key check (proposal_id > 0),
  refusals    int not null default 0 check (refusals >= 0),
  refused_at  timestamptz
);
comment on table serviceminder_root_refusals is
  'A root proposal Koala does not have yet whose details ServiceMinder refused: how many times in a row, and when last (asked for again at most once a day). Gone once Koala has the proposal. Server only.';

-- The office's one tap.
create table if not exists serviceminder_job_choices (
  id          uuid primary key default gen_random_uuid(),
  proposal_id bigint references serviceminder_proposals(id) on delete cascade,
  contact_id  text not null check (btrim(contact_id) <> '' and char_length(contact_id) <= 40),
  booking_ids uuid[] not null check (cardinality(booking_ids) > 0),
  made_by     uuid references profiles(id) on delete set null,
  made_at     timestamptz not null default now()
);
comment on table serviceminder_job_choices is
  'The owner''s or the office''s choice for a booked job: this proposal is the job''s (Use for this job), or none is (proposal_id null: No proposal for this job). Kept on the bookings the job held then and the customer''s ServiceMinder contact id: it is on whichever live job holds any of those bookings while they are that customer''s, else on none. Written only by serviceminder_office_choose and serviceminder_office_remove; no signed-in user reads it directly.';
comment on column serviceminder_job_choices.booking_ids is 'The bookings the job held when the office chose (serviceminder_held_bookings). The office''s Remove leaves only those another live job holds and shows the choice on.';
comment on column serviceminder_job_choices.contact_id is 'The customer''s ServiceMinder contact id: the choice holds while those bookings are this customer''s.';
create index if not exists serviceminder_job_choices_bookings_idx on serviceminder_job_choices using gin (booking_ids);
create index if not exists serviceminder_job_choices_proposal_idx on serviceminder_job_choices (proposal_id) where proposal_id is not null;

-- -----------------------------------------------------------------------------
-- Who reads what. Production grants every new table to the API roles when it is created (default
-- privileges): the public gets nothing, signed-in users only read (through the policies). Revoking
-- again changes nothing.
-- -----------------------------------------------------------------------------
alter table serviceminder_proposals enable row level security;
alter table serviceminder_proposal_lines enable row level security;
alter table serviceminder_proposal_urls enable row level security;
alter table serviceminder_proposal_sync enable row level security;
alter table serviceminder_appointment_roots enable row level security;
alter table serviceminder_root_refusals enable row level security;
alter table serviceminder_job_choices enable row level security;
revoke all on table serviceminder_proposals, serviceminder_proposal_lines, serviceminder_proposal_urls,
                    serviceminder_proposal_sync from anon;
revoke insert, update, delete, truncate, references, trigger
    on table serviceminder_proposals, serviceminder_proposal_lines, serviceminder_proposal_urls,
             serviceminder_proposal_sync from authenticated;
-- The roots, the refusals and the office's choices themselves: no signed-in user (the owner and the
-- office read them by job, through the views below; no policy, so not even a grant would show a row).
revoke all on table serviceminder_appointment_roots, serviceminder_root_refusals, serviceminder_job_choices from anon, authenticated;

-- An estimator's customers: the ServiceMinder contacts of the estimate visits assigned to them.
create or replace function serviceminder_estimator_contact(p_contact text) returns boolean
language sql stable security definer set search_path = public as $$
  select has_role('estimator') and nullif(btrim(p_contact), '') is not null and exists (
    select 1 from appointments a
     where a.kind = 'estimate' and a.assigned_profile_id = auth.uid()
       and split_part(a.source, '.', 1) = 'serviceminder'
       and btrim(a.external_contact_id) = btrim(p_contact))
$$;
comment on function serviceminder_estimator_contact(text) is
  'True when the ServiceMinder contact is the customer of an estimate visit assigned to the signed-in estimator: the proposals they read.';
revoke all on function serviceminder_estimator_contact(text) from public, anon;
grant execute on function serviceminder_estimator_contact(text) to authenticated, service_role;

drop policy if exists serviceminder_proposals_read on serviceminder_proposals;
create policy serviceminder_proposals_read on serviceminder_proposals for select
  using (not has_role('crew') and (has_role('owner', 'office') or serviceminder_estimator_contact(contact_id)));
drop policy if exists serviceminder_proposal_lines_read on serviceminder_proposal_lines;
create policy serviceminder_proposal_lines_read on serviceminder_proposal_lines for select
  using (not has_role('crew') and exists (select 1 from serviceminder_proposals p where p.id = proposal_id));
drop policy if exists serviceminder_proposal_urls_read on serviceminder_proposal_urls;
create policy serviceminder_proposal_urls_read on serviceminder_proposal_urls for select
  using (not has_role('crew') and has_role('owner', 'office'));
drop policy if exists serviceminder_proposal_sync_read on serviceminder_proposal_sync;
create policy serviceminder_proposal_sync_read on serviceminder_proposal_sync for select
  using (has_role('owner', 'office'));

-- -----------------------------------------------------------------------------
-- Proposal words as a crew reads them: the booking strippers (appointment_crew_text:
-- crew_text_without_prices until nothing more comes out), after any amount written with cents
-- ("2700.00", "-1,100.00") is taken out: a proposal's words may carry its prices without a $.
-- Null when nothing is left. The app's copy: lib/proposals/scope.ts scopeWords.
-- -----------------------------------------------------------------------------
create or replace function serviceminder_crew_text(t text) returns text
language sql immutable set search_path = public as $fn$
  select nullif(btrim(appointment_crew_text(
    regexp_replace(coalesce(t, ''), '(^|[^0-9A-Za-z.])-?[0-9][0-9,]*\.[0-9][0-9](?![0-9])', '\1', 'g'))), '')
$fn$;
comment on function serviceminder_crew_text(text) is
  'Proposal words as a crew reads them: amounts with cents taken out, then the booking strippers (appointment_crew_text). Null when nothing is left.';
revoke all on function serviceminder_crew_text(text) from public, anon;
grant execute on function serviceminder_crew_text(text) to authenticated, service_role;

-- How much a line's words say, the first quantity with a unit ("1050SQFT" is "1050 sq ft", "130 LNFT"
-- is "130 linear ft"), or null: what tells two lines of the same part apart when a change order takes
-- one off. The app reads quantities the same way (lib/proposals/scope.ts quantityInWords).
create or replace function serviceminder_quantity_words(t text) returns text
language sql immutable set search_path = public as $fn$
  select trim_scale(replace(m[1], ',', '')::numeric)::text || ' ' ||
         case when m[2] ~* '^(sq|sf|square)' then 'sq ft' when m[2] ~* '^(ln|lin|lf)' then 'linear ft'
              when m[2] ~* '^(bd|board)' then 'board ft' when m[2] ~* '^bag' then 'bags' when m[2] ~* '^roll' then 'rolls' else 'sets' end
    from (select regexp_match(coalesce(t, ''),
            '(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(sq\.?\s*f(?:ee|oo)?t|sqft|sf|square\s*f(?:ee|oo)t|ln\.?\s*f(?:ee|oo)?t|lnft|lin\.?\s*f(?:ee|oo)?t|linft|lf|linear\s*f(?:ee|oo)t|bd\.?\s*f(?:ee|oo)?t|bdft|board\s*f(?:ee|oo)t|bags?|rolls?|sets?)(?![a-z])',
            'i') as m) x
   where m is not null
$fn$;
comment on function serviceminder_quantity_words(text) is
  'The first quantity with a unit in a line''s words ("1050 sq ft"), or null. Tells two lines of the same part apart when a change order takes one off.';
revoke all on function serviceminder_quantity_words(text) from public, anon;
grant execute on function serviceminder_quantity_words(text) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- Whether an update will read ServiceMinder: Koala says a link or a proposal is being read only then.
-- An update runs (the app opened, the nightly run, Sync now: appointment_sync_claim) only while
-- ServiceMinder is connected and automatic updates are on, and only the production deployment runs
-- one (serverEnv.serviceMinderSyncHere, VERCEL_ENV): a preview shares the database and reads this
-- same answer, and automatic updates can only be turned on where updates run (Test connection runs
-- there only). It reads nothing while the last update stopped on what only a person can fix: the key
-- ServiceMinder refused (no update tries it again on its own), a key the server cannot open, a server
-- not set up for it, or no key saved. So: false before the owner connects ServiceMinder, after a
-- disconnect, while automatic updates are off, and while such a stop lasts. Then nothing is being
-- read, nothing asks and nothing is offered, and the office cannot choose; what Koala read before
-- stays as it was read (the job's proposals, its sold price, the crew's scope).
-- -----------------------------------------------------------------------------
create or replace function serviceminder_updates_read() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from appointment_sync_state s
     where s.source = 'serviceminder' and s.connected and s.auto_sync
       and not (s.last_status is not distinct from 'failed'
                and coalesce(s.last_error_kind, '') in ('bad_key', 'key_unreadable', 'not_set_up', 'not_connected')))
$$;
comment on function serviceminder_updates_read() is
  'True when an automatic update will read ServiceMinder (connected, automatic updates on, and the last update did not stop on a refused key, a key the server cannot open, a server not set up, or no key): only then is a link or a proposal "being read", does a job ask, and can the office choose.';
revoke all on function serviceminder_updates_read() from public, anon;
grant execute on function serviceminder_updates_read() to authenticated, service_role;

-- Whether an update will read where each booking came from (ServiceMinder's appointment list): an
-- update will read ServiceMinder (serviceminder_updates_read), and that read works. It works until it
-- fails: before it ever got through whole, one update that did not read it says it does not (the
-- proposals step failed, or the list did not answer); after, two in a row do (one is taken as
-- passing: ServiceMinder asked Koala to slow down, the time was up). Only then is a link Koala does not
-- know "being read" (serviceminder_links_unread): else the job says plainly that it could not be read,
-- asks the office (nothing waits on it), and the office's tap works.
create or replace function serviceminder_links_read() returns boolean
language sql stable security definer set search_path = public as $$
  select serviceminder_updates_read() and coalesce((
    select s.roots_failures < case when s.roots_read_from is null then 1 else 2 end
      from serviceminder_proposal_sync s where s.source = 'serviceminder'), true)
$$;
comment on function serviceminder_links_read() is
  'True when an update will read where each booking came from: an update will read ServiceMinder (serviceminder_updates_read) and its read of the appointment list works (not failed before it ever got through whole; not failed twice in a row since). Only then is a link Koala does not know "being read".';
revoke all on function serviceminder_links_read() from public, anon;
grant execute on function serviceminder_links_read() to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- The job's proposals: views over what is there now (see the header). The first three are for the
-- views below and the server's functions only: no signed-in user reads them. (A signed-in user who
-- reads a view below runs the functions it calls, so those are ones signed-in users may run.)
-- -----------------------------------------------------------------------------
-- The bookings each live job holds: still booked; or, once the crew started the job, one
-- ServiceMinder no longer books whose work was begun: it was still booked when the crew tapped Start
-- (ServiceMinder took it off after: appointments.updated_at, when an import last changed it) and its
-- day is on or before the day of the tap. A day cancelled for later than that (or before the tap) is
-- no day of the work, as main's crew card drops it. A cancelled job holds none.
create or replace view serviceminder_held_bookings as
select b.job_id, b.appointment_id as booking_id,
       case when split_part(a.source, '.', 1) = 'serviceminder' then nullif(btrim(a.external_contact_id), '') end as contact_id,
       (a.starts_at at time zone business_time_zone())::date as day
  from job_bookings b
  join jobs j on j.id = b.job_id
  join appointments a on a.id = b.appointment_id
 where j.status <> 'cancelled'
   and (booking_is_active(a)
        or (j.started_at is not null and a.updated_at >= j.started_at
            and (a.starts_at at time zone business_time_zone())::date <= (j.started_at at time zone business_time_zone())::date));
comment on view serviceminder_held_bookings is
  'The bookings each live booked job holds (not cancelled; still booked, or, once the job is started, one taken off after the Start whose day is on or before the day of the Start: its work was begun), with the booking''s ServiceMinder customer and day. For the views below and the server only.';
revoke all on table serviceminder_held_bookings from public, anon, authenticated;

-- The bookings live jobs hold whose link Koala does not know: a ServiceMinder booking with no record
-- of where it came from, that ServiceMinder changed (appointments.updated_at, when an import last
-- changed it) after the last complete read of the appointment list began, or with none ever complete.
-- Never "none named" (that is a record with no root, or no record after a complete read): such a
-- booking brings no proposal onto a crew's scope, whether or not an update will read it.
create or replace view serviceminder_links_unknown as
select h.job_id, h.booking_id, h.contact_id
  from serviceminder_held_bookings h
  join appointments a on a.id = h.booking_id
 where split_part(a.source, '.', 1) = 'serviceminder'
   and not exists (select 1 from serviceminder_appointment_roots r where r.booking_id = h.booking_id)
   and coalesce(a.updated_at >= (select s.roots_read_from from serviceminder_proposal_sync s where s.source = 'serviceminder'), true);
comment on view serviceminder_links_unknown is
  'The bookings live booked jobs hold whose link (the proposal ServiceMinder says each was booked from) Koala does not know: no record, and changed after the last complete read of the appointment list began (or none was ever complete). Never none named. For the views below and the server only.';
revoke all on table serviceminder_links_unknown from public, anon, authenticated;

-- Those being read: while an update will read the list and that read works (serviceminder_links_read).
-- The job's total is being read, it does not ask, and nothing is offered on any job of the booking's
-- customer, nor can the office choose for one, until the next update reads the list
-- (serviceminder_jobs_waiting). A booking no read covers (a day before the update's days) is none named
-- once a complete read began after its last change: the office is asked. While no update will read the
-- list (before ServiceMinder is connected, after a disconnect, automatic updates off), none is being
-- read: such a booking is not known, and its job shows what Koala read of its other bookings, asks
-- nothing and offers nothing. While updates run but the read of the list does not work, none is being
-- read either: the job says it could not be read (serviceminder_job_summary.links_not_read) and asks.
create or replace view serviceminder_links_unread as
select k.job_id, k.booking_id, k.contact_id
  from serviceminder_links_unknown k
 where serviceminder_links_read();
comment on view serviceminder_links_unread is
  'The bookings live booked jobs hold whose link (the proposal ServiceMinder says each was booked from) is being read: not known (serviceminder_links_unknown) while an update will read the list and that read works (serviceminder_links_read). Never none named: the jobs of its customer wait for the next read. For the views below and the server only.';
revoke all on table serviceminder_links_unread from public, anon, authenticated;

-- The live jobs that wait for the next read of the appointment list: one holds a booking whose link
-- is being read (own), or a booking of one of its customers on another live job has one (customers).
-- A proposal is on a job by the root of a booking of its own customer, so which of a customer's
-- accepted proposals are on no live job is not known until every link of that customer is: nothing is
-- offered on the customer's jobs, none asks, and the office cannot choose for one meanwhile (never a
-- tap on top of what ServiceMinder says of the customer's other install).
create or replace view serviceminder_jobs_waiting as
select h.job_id, bool_or(u.job_id = h.job_id) as own, bool_or(u.job_id <> h.job_id) as customers
  from serviceminder_held_bookings h
  join serviceminder_links_unread u on u.job_id = h.job_id or u.contact_id = h.contact_id
 group by h.job_id;
comment on view serviceminder_jobs_waiting is
  'The live booked jobs that wait for the next read of ServiceMinder''s appointment list: a booking of their own (own) or of one of their customers on another live job (customers) has a link being read. Nothing is offered on them, none asks, and the office cannot choose for them meanwhile. For the views below and the server only.';
revoke all on table serviceminder_jobs_waiting from public, anon, authenticated;

-- Which booking brings which proposal onto its live job: the root proposal of each booking the job
-- holds (ServiceMinder's record; one Koala does not have yet too; never one of another customer than
-- the booking's), and each office choice on the bookings it was made on (proposal_id null: No proposal
-- for this job). A crew on a job of two crews reads the scope its own bookings bring.
create or replace view serviceminder_job_main_bookings as
select h.job_id, r.root_proposal_id as proposal_id, 'root'::text as via, null::uuid as choice_id, h.booking_id
  from serviceminder_held_bookings h
  join serviceminder_appointment_roots r on r.booking_id = h.booking_id
  left join serviceminder_proposals p on p.id = r.root_proposal_id
 where r.root_proposal_id is not null
   and (p.id is null or nullif(btrim(p.contact_id), '') is null or h.contact_id is null or btrim(p.contact_id) = h.contact_id)
union all
select h.job_id, c.proposal_id, 'office'::text, c.id, h.booking_id
  from serviceminder_job_choices c
  join serviceminder_held_bookings h on h.booking_id = any (c.booking_ids) and h.contact_id = btrim(c.contact_id);
comment on view serviceminder_job_main_bookings is
  'Each booking a live job holds and the proposal it brings onto the job: its root proposal (via root), or an office choice made on it (via office; proposal_id null: no proposal for this job). For the views below and the server only.';
revoke all on table serviceminder_job_main_bookings from public, anon, authenticated;

-- Each live job's proposals: the root proposal of each booking it holds and each office choice on it.
create or replace view serviceminder_job_mains as
select distinct m.job_id, m.proposal_id, m.via, m.choice_id from serviceminder_job_main_bookings m;
comment on view serviceminder_job_mains is
  'Each live job''s proposals: the root proposal of each booking it holds (via root) and the office''s choices on it (via office; proposal_id null: no proposal for this job). For the views below and the server only.';
revoke all on table serviceminder_job_mains from public, anon, authenticated;

-- Each live job's proposals with their change orders and bundled proposals, whether each is in its
-- scope (accepted, ServiceMinder still has it, and what it hangs on is in scope), and where it is
-- counted (the job with the earliest first day among those it is in scope on; a tie: the lowest id).
-- A proposal is on the job as what it is: a change order of (or one bundled with) a proposal on the
-- job goes with that proposal, even when ServiceMinder also names it as a booking's root (the extra
-- day booked from the change order itself). Only when that proposal is itself reached from another on
-- the job (a loop in ServiceMinder's data) does each stay on its own. Refused: ServiceMinder refused
-- to send it (a root Koala does not have yet) or its lines (one it lists): Koala asks again once a
-- day, and it holds nothing back. path: the proposals it hangs on, from the job's own one down to it.
create or replace view serviceminder_job_tree as
with recursive m as (
  select distinct on (x.job_id, x.proposal_id) x.job_id, x.proposal_id, x.via, x.choice_id
    from serviceminder_job_mains x
   where x.proposal_id is not null
   order by x.job_id, x.proposal_id, (x.via = 'root') desc, x.choice_id
), t(job_id, proposal_id, parent_id, via, choice_id, depth, in_scope, path) as (
  select m.job_id, m.proposal_id, m.proposal_id, m.via, m.choice_id, 0,
         p.id is not null and p.accepted_on is not null and p.gone_at is null, array[m.proposal_id]
    from m left join serviceminder_proposals p on p.id = m.proposal_id
  union all
  select t.job_id, p.id, t.proposal_id,
         case when p.change_order_for = t.proposal_id then 'change_order' else 'bundled' end, null::uuid, t.depth + 1,
         t.in_scope and p.accepted_on is not null, t.path || p.id
    from t
    join serviceminder_proposals q on q.id = t.proposal_id and q.gone_at is null
    join serviceminder_proposals p on p.change_order_for = t.proposal_id or p.bundle_with = t.proposal_id
   where t.depth < 4 and p.gone_at is null and not (p.id = any (t.path))
), d as (
  select distinct on (t.job_id, t.proposal_id) t.job_id, t.proposal_id, t.parent_id, t.via, t.choice_id, t.depth, t.in_scope, t.path
    from t
   order by t.job_id, t.proposal_id,
            (t.depth > 0 and not exists (select 1 from t u where u.job_id = t.job_id and u.proposal_id = t.path[1] and u.depth > 0)) desc,
            t.depth, t.in_scope desc, t.parent_id
), f as (
  select h.job_id, min(h.day) as first_day from serviceminder_held_bookings h group by h.job_id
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
       d.path
  from d
  left join serviceminder_proposals p on p.id = d.proposal_id
  left join c on c.proposal_id = d.proposal_id;
comment on view serviceminder_job_tree is
  'Each live job''s proposals (root, office) with their change orders and bundled proposals (one of those named as a root too goes with what it hangs on): read yet, gone, refused (it or its lines: asked for again once a day), in scope (accepted and still in ServiceMinder, as what it hangs on), counted here (in_total) or on the job with the earliest first day (counted_on), and the path it hangs on. For the views below and the server only.';
revoke all on table serviceminder_job_tree from public, anon, authenticated;

-- What the owner and the office read. (The database's own roles, which run the migrations, the
-- tests and the release checks, and the server read every row.)
create or replace view serviceminder_job_listed with (security_barrier = true) as
select t.job_id, t.proposal_id, t.parent_id, t.via, t.choice_id, t.depth, t.is_read, t.gone, t.refused,
       t.in_scope, t.in_total, t.counted_on, t.counted_on_day
  from serviceminder_job_tree t
 where current_user not in ('anon', 'authenticated') or (has_role('owner', 'office') and not has_role('crew'));
comment on view serviceminder_job_listed is
  'Each booked job''s ServiceMinder proposals: how each is on the job (root: booked from it in ServiceMinder; office: added by the office; change_order, bundled: with the one it hangs on), read yet, gone, in scope, and counted here or on another job (counted_on, counted_on_day). Owner and office only. Read only.';
revoke all on table serviceminder_job_listed from public, anon, authenticated;
grant select on table serviceminder_job_listed to authenticated;

-- The proposals offered on a live job: possible (it has no proposal and no office choice: the office
-- chooses), or also accepted (it has one). Each accepted proposal of the job's customer that
-- ServiceMinder still has, not a change order or bundled into another, and on no live job. A proposal
-- that cannot count on the job does not hold the office back: one ServiceMinder no longer has (gone),
-- and a root Koala does not have whose details ServiceMinder refused (asked for again once a day).
-- A job with a booking whose link Koala has not read yet, or whose customer has one on another live job
-- (serviceminder_jobs_waiting), is offered nothing until the next read says where it came from: the
-- proposal may be that booking's. While no update will read ServiceMinder (serviceminder_updates_read:
-- not connected, disconnected, automatic updates off) nothing is offered and no job asks: what was read
-- stays as it was, and the office chooses once updates run.
create or replace view serviceminder_job_offers with (security_barrier = true) as
with jobs as (
  select distinct h.job_id, h.contact_id from serviceminder_held_bookings h
   where h.contact_id is not null
     and not exists (select 1 from serviceminder_jobs_waiting w where w.job_id = h.job_id)
     and serviceminder_updates_read()
), has as (
  -- A root (read, or being read and not refused) or an office choice (none too), of a proposal ServiceMinder still has.
  select distinct x.job_id
    from serviceminder_job_mains x left join serviceminder_proposals p on p.id = x.proposal_id
   where p.gone_at is null
     and not (p.id is null and x.proposal_id is not null
              and exists (select 1 from serviceminder_root_refusals f where f.proposal_id = x.proposal_id and f.refused_at is not null))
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
  'The accepted proposals offered on each live booked job (never counted, never on a crew''s scope): possible (the job has no proposal and no office choice: the office chooses) or also (it has one). Only those of the job''s customer, still in ServiceMinder, not a change order or bundled, and on no live job; none while a link of the job''s or of its customer''s other bookings is being read (serviceminder_jobs_waiting), and none while no update will read ServiceMinder (serviceminder_updates_read). Owner and office only. Read only.';
revoke all on table serviceminder_job_offers from public, anon, authenticated;
grant select on table serviceminder_job_offers to authenticated;

-- Each live job in one row, for the Jobs list: the sold price (what counts on it: null while a
-- proposal on it is being read, or when nothing counts), being read, whether it asks the office
-- (possible proposals and no choice), the office's "No proposal for this job", a title; when nothing
-- counts on it because its proposals count on another job, that job and its first day (counted_on,
-- counted_on_day: sold, never "no quote yet"); a root ServiceMinder refused to send (Koala does not
-- have it: refused_proposal); and a proposal counted here whose lines ServiceMinder refused to send
-- (lines_refused: the sold price is then the part Koala knows, or none). Being read is a proposal on
-- it Koala does not have yet, or one counted here whose lines are not read, that ServiceMinder has not
-- refused: a refused one holds nothing back, as a gone one does. A booking whose link Koala has not
-- read yet (links_reading) holds the total back too, and the job does not ask meanwhile; one of its
-- customer's other bookings (customer_links_reading) holds back only the asking: what the job could be
-- offered may be that booking's (serviceminder_jobs_waiting). "Being read"
-- only while an update will read ServiceMinder (serviceminder_updates_read). While none will (not
-- connected yet, disconnected, automatic updates off), a job shows what Koala read: a proposal named on
-- it that Koala never read, or whose lines it never read, is not being read (not_read: its price is
-- not known, so the sold price is not either), and a booking whose link was never read holds nothing
-- back. A job nothing was read for then shows nothing: as before proposals were read. While updates
-- run but their read of ServiceMinder's appointment list does not work (serviceminder_links_read), a
-- booking whose link Koala does not know is not being read either (links_not_read): it holds nothing
-- back, the job says plainly that it could not be read, and it asks the office like a job booked by
-- hand (the office's tap works).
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
), t as (
  select x.job_id,
         bool_or(not x.refused and (not x.is_read or (x.in_total and x.total is null))) as pending,
         sum(x.total) filter (where x.in_total) as total,
         count(*) filter (where x.in_total) as counted,
         (array_agg(x.counted_on order by x.counted_on_day, x.counted_on) filter (where x.counted_on is not null))[1] as counted_on,
         min(x.counted_on_day) as counted_on_day,
         min(x.proposal_id) filter (where x.refused and not x.is_read) as refused_proposal,
         min(x.proposal_id) filter (where x.refused and x.is_read and x.in_total and x.total is null) as lines_refused,
         min(x.proposal_id) filter (where not x.refused and (not x.is_read or (x.in_total and x.total is null))) as pending_proposal
    from serviceminder_job_tree x group by x.job_id
)
select j.job_id,
       case when coalesce(t.pending, false) or j.links_reading or coalesce(t.counted, 0) = 0 then null else t.total end as sold_total,
       u.reads and (coalesce(t.pending, false) or j.links_reading) as reading,
       exists (select 1 from serviceminder_job_offers o where o.job_id = j.job_id and o.kind = 'possible') as asks,
       (select min(x.choice_id::text)::uuid from serviceminder_job_mains x where x.job_id = j.job_id and x.via = 'office' and x.proposal_id is null) as no_proposal,
       (select coalesce(p.title, p.service_name)
          from serviceminder_job_tree x join serviceminder_proposals p on p.id = x.proposal_id
         where x.job_id = j.job_id and x.depth = 0 and not x.gone
         order by x.in_total desc, (x.via = 'root') desc, p.accepted_on desc nulls last, p.id
         limit 1) as title,
       case when coalesce(t.counted, 0) = 0 then t.counted_on end as counted_on,
       case when coalesce(t.counted, 0) = 0 then t.counted_on_day end as counted_on_day,
       t.refused_proposal,
       t.lines_refused,
       j.links_reading,
       case when not u.reads then t.pending_proposal end as not_read,
       coalesce((select w.customers from serviceminder_jobs_waiting w where w.job_id = j.job_id), false) as customer_links_reading,
       j.links_not_read
  from j cross join u left join t on t.job_id = j.job_id
 where current_user not in ('anon', 'authenticated') or (has_role('owner', 'office') and not has_role('crew'));
comment on view serviceminder_job_summary is
  'Each live booked job''s ServiceMinder sale in one row: the sold price (null while a proposal on it or a booking''s link is being read, or none counts; the part Koala knows when ServiceMinder refused a counted proposal''s lines), being read (only while an update will read ServiceMinder), asks (possible proposals and no choice: Choose the proposal), the office''s no proposal for this job, a title, where its proposals count when none counts on it (counted_on, counted_on_day), a root ServiceMinder refused to send (refused_proposal), a counted proposal whose lines it refused to send (lines_refused), a booking whose link (the proposal it was booked from) is being read (links_reading: the job waits, never asks), and, while no update will read ServiceMinder, a proposal named on the job that Koala never read, or whose lines it never read (not_read: its price is not known); and whether a booking of its customer on another live job has a link being read (customer_links_reading: the job does not ask and is offered nothing until the next read); and, while updates run but their read of the appointment list does not work, a booking whose link Koala could not read (links_not_read: said plainly; the job asks the office). Owner and office only. Read only.';
revoke all on table serviceminder_job_summary from public, anon, authenticated;
grant select on table serviceminder_job_summary to authenticated;

-- What a crew reads: each in-scope line's part, quantity and description, words through the price
-- strippers, never a price, a total, a link or a customer detail; the lines hidden from crews left
-- out (appointment_hidden_parts, the office's choice for each part; a part never chosen about:
-- rebates, Sales and other money lines hidden); an option the customer did not choose left out. Only
-- the jobs the crew reads on its phone. A proposal counted on another job is on this crew's scope too.
-- On a job of two crews, a crew reads the scope its own bookings bring, as its card has its own days
-- and parts (crew_booked_job_view). Both are decided over the bookings the job holds, the ones its
-- proposals come from (serviceminder_held_bookings: a day ServiceMinder cancelled after the Start
-- whose work was begun is one): a job of two crews holds a booking of another crew. Each of the
-- reader's crew's bookings, and each with no crew (an unassigned day is no crew's own, so every crew
-- on the job reads what it names), brings the proposal it was booked from, with what goes with it. A
-- crew whose own days there all name none (ServiceMinder's record, or no record after a complete read
-- of the list since its last change: booked by hand) reads the whole job's, so a helper crew added by
-- hand is never sent out without a scope. Once one of its own days names a proposal, a day by hand
-- adds nothing (never another crew's proposal); one whose link Koala does not know
-- (serviceminder_links_unknown: not read yet, or changed since; connected or not) brings nothing until
-- it is read. A day with no crew booked by hand brings nothing. The office's choices are the whole
-- job's: every crew on it reads them. A crew with no day of its own there that brings something reads
-- the office's choices only. The owner and the office read the whole job's.
-- A line that takes money off is never work, whatever the office shows of its part: "shown" brings
-- back only that part's lines of work. In an accepted change order such a line, of a part of work (not
-- hidden, never a part about money) and with words not about money (a rebate, a discount, a reduction,
-- a percentage, ...), takes that work off when it reads as scope: it fits one line of work whole (the
-- same part and the same amount, and the same size when its words say one: a take-off line is often
-- written with the part alone, or words that do not repeat the size) of the proposal it changes or of
-- an earlier change order of it, or its words say how much (1050SQFT). Any other is money (20% off the air
-- sealing written under the work's own part, a goodwill amount): never on the crew's scope. A take-off
-- reads "Taken off: <part>" and its words, never its amount; the one line of work it fits whole is no
-- longer the crew's work and is left out. Two lines that fit alike: neither is left out (Koala never
-- guesses), and the crew reads what was taken off.
create or replace view crew_serviceminder_scope_view with (security_barrier = true) as
with ln as (
  select t.job_id, t.proposal_id, t.parent_id, t.via, t.path, l.line_no, l.quantity, l.line_total,
         serviceminder_crew_text(l.part_name) as part,
         serviceminder_crew_text(l.description) as description,
         lower(regexp_replace(btrim(coalesce(l.part_name, '')), '\s+', ' ', 'g')) as part_key,
         serviceminder_quantity_words(l.description) as qty,
         coalesce(l.line_total, 0) < 0 or coalesce(l.unit_price, 0) < 0 as takes_off,
         coalesce(l.part_name, '') ~* '(rebate|sales|discount|fee|deposit|tax|credit|financ|payment)' as money_part,
         coalesce(l.description, '') ~* '(\m(rebate|discount|coupon|promo|incentive|refund|credit|bonus|reduction|reduced|adjustment|courtesy|allowance|price|percent)|[0-9]\s*%)' as money_words,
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
), cand as (
  -- An accepted change order's line that takes something off, of a part of work, with words not about
  -- money (it is in scope only once accepted, as what it changes).
  select * from ln
   where ln.via = 'change_order' and ln.takes_off and ln.part_key <> ''
     and not coalesce(ln.office_hides, false) and not ln.money_part and not ln.money_words
), fits as (
  -- Each line of work it fits whole, among what was there when it was written: the proposal it changes
  -- and that proposal's earlier change orders (a lower ServiceMinder Id). The same part and the exact
  -- amount; when its words say a size, the same size too (words with no size, or none, say nothing
  -- against it: a take-off line is often written with the part alone).
  select o.job_id, o.proposal_id as off_id, o.line_no as off_line, w.proposal_id, w.line_no
    from cand o
    join work w on w.job_id = o.job_id
               and (w.proposal_id = o.parent_id or (w.via = 'change_order' and w.parent_id = o.parent_id and w.proposal_id < o.proposal_id))
               and w.part_key = o.part_key and w.line_total = -o.line_total and (o.qty is null or w.qty is not distinct from o.qty)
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
        -- The office's choices are the whole job's.
        or exists (select 1 from serviceminder_job_mains m where m.job_id = x.job_id and m.via = 'office' and m.proposal_id = any (x.path))
        -- What the reader's own bookings, and those with no crew, bring: the proposal each was booked from.
        or exists (select 1 from held h where h.job_id = x.job_id and (h.own or h.no_crew) and h.root = any (x.path))
        -- A crew whose own days on the job all name none (booked by hand, and known to be) reads the whole
        -- job's. One of its own days that names a proposal, or whose link Koala does not know yet, brings that
        -- (or nothing until it is read): a day by hand then adds nothing, never another crew's proposal.
        or exists (select 1 from held h where h.job_id = x.job_id and h.own having bool_and(h.root is null and not h.unknown)));
comment on view crew_serviceminder_scope_view is
  'The scope sold in ServiceMinder as a crew reads it: each in-scope line''s part, quantity and description, no price, no total, no link; hidden lines (rebates, Sales, money lines, the office''s choices) and options not chosen left out, and never a line that takes money off. What an accepted change order takes off as scope (it fits a line of work whole, or says how much) is said ("Taken off: <part>", taken_off), with no amount, and a line of work it takes off whole is left out. A crew reads its own jobs (as on crew_booked_job_view); on a job of two crews (over the bookings the job holds) the scope its own bookings and those with no crew bring (the proposal each was booked from; nothing for one whose link Koala does not know yet; the whole job''s for a crew whose own days all name none) and the office''s choices; owner and office every job, whole. Read only.';
revoke all on table crew_serviceminder_scope_view from anon, authenticated;
grant select on table crew_serviceminder_scope_view to authenticated;

-- The root proposals Koala does not have yet, of the bookings live jobs hold: the update reads them
-- with their details (the refused ones at most once a day). Server only.
create or replace view serviceminder_roots_to_read as
select r.root_proposal_id as proposal_id, coalesce(f.refusals, 0) as refusals, f.refused_at, min(h.day) as first_day
  from serviceminder_appointment_roots r
  join serviceminder_held_bookings h on h.booking_id = r.booking_id
  left join serviceminder_root_refusals f on f.proposal_id = r.root_proposal_id
 where r.root_proposal_id is not null
   and not exists (select 1 from serviceminder_proposals p where p.id = r.root_proposal_id)
 group by r.root_proposal_id, f.refusals, f.refused_at;
comment on view serviceminder_roots_to_read is
  'The root proposals of live jobs'' bookings Koala does not have yet: read with their details by the next update (one refused, at most once a day). Server only.';
revoke all on table serviceminder_roots_to_read from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- The proposals' own lock. An update reads the proposals after its appointments, and records the
-- appointments first (appointment_sync_finish, which frees the appointments' lock), so nothing the
-- proposals do (a slow ServiceMinder) holds the appointments back. Before it records them, while it
-- still holds the appointments' lock, it takes this one for p_lock_seconds (false: another update is
-- still reading the proposals, or this one does not hold the appointments' lock). The update that
-- holds it saves and records the proposals; recording them frees it (serviceminder_proposals_finish),
-- and so does serviceminder_proposals_release (it did not read them after all).
-- -----------------------------------------------------------------------------
create or replace function serviceminder_proposals_claim(p_run uuid, p_lock_seconds int) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_run is null then return false; end if;
  update serviceminder_proposal_sync p
     set run_id = p_run, run_until = now() + make_interval(secs => greatest(coalesce(p_lock_seconds, 300), 1)),
         run_trigger = s.last_trigger, run_started_at = s.last_attempt_at, updated_at = now()
    from appointment_sync_state s
   where p.source = 'serviceminder' and s.source = 'serviceminder' and s.run_id = p_run
     and (p.run_id is null or p.run_id = p_run or p.run_until is null or p.run_until < now());
  return found;
end $$;
comment on function serviceminder_proposals_claim(uuid, int) is
  'Takes the proposals'' own lock for the update holding the appointments'' lock (false: another update is reading the proposals). Server only.';
revoke all on function serviceminder_proposals_claim(uuid, int) from public, anon, authenticated;
grant execute on function serviceminder_proposals_claim(uuid, int) to service_role;

create or replace function serviceminder_proposals_release(p_run uuid) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update serviceminder_proposal_sync set run_id = null, run_until = null, run_trigger = null, run_started_at = null, updated_at = now()
   where source = 'serviceminder' and run_id = p_run;
  return found;
end $$;
comment on function serviceminder_proposals_release(uuid) is 'Frees the proposals'' lock the update holds, without recording a read. Server only.';
revoke all on function serviceminder_proposals_release(uuid) from public, anon, authenticated;
grant execute on function serviceminder_proposals_release(uuid) to service_role;

-- Whether the update may save or record proposals: it holds the proposals' lock, or it holds the
-- appointments' lock while no other update holds the proposals' one.
create or replace function serviceminder_proposals_run_holds(p_run uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select p_run is not null and (
    exists (select 1 from serviceminder_proposal_sync p where p.source = 'serviceminder' and p.run_id = p_run)
    or (exists (select 1 from appointment_sync_state s where s.source = 'serviceminder' and s.run_id = p_run)
        and not exists (select 1 from serviceminder_proposal_sync p
                         where p.source = 'serviceminder' and p.run_id is not null and p.run_id <> p_run and p.run_until >= now())))
$$;
comment on function serviceminder_proposals_run_holds(uuid) is
  'True when the update may save the proposals: it holds their lock, or the appointments'' lock while no other update holds theirs. Server only.';
revoke all on function serviceminder_proposals_run_holds(uuid) from public, anon, authenticated;
grant execute on function serviceminder_proposals_run_holds(uuid) to service_role;


-- -----------------------------------------------------------------------------
-- The server saves what an update read (only the update that holds the lock: the proposals' own,
-- or the appointments' one while no other update holds the proposals').
--   p_proposals: [{id, contact_id, customer_name, street, street2, city, state, zip, proposal_date,
--                  status, accepted_on, is_open, title, service_name, description, service_price,
--                  tax, total, change_order_for, bundle_with, client_url, head_hash,
--                  lines: null (not read this time: the stored ones are kept while the head is the
--                         same) | [{line_no, line_id, part_name, description, notes, quantity,
--                         unit_price, discount, line_total, line_tax, taxable, internal, option_id,
--                         option_name, option_selected, counted, raw}]}]
--   p_meta: {open_ids: [ids] (a complete read of every open proposal: any other stored as open is
--            not open any more), last: false (another part follows; the last one counts the jobs),
--            details_refused: [ids] (the update asked for their details and ServiceMinder refused:
--            remembered, so the app asks again at most once a day, after every other proposal; a
--            root proposal Koala does not have yet is remembered in serviceminder_root_refusals),
--            full_read_since: time (this update read every list whole, a full read, and started
--            then: a proposal it did not list that it would have, is gone: ServiceMinder no longer
--            has it), window_from: date (the first day that full read asked for: changed or accepted
--            on or after it; else 180 days back)}
-- A proposal new to Koala is added; one whose fields or lines differ is changed (its lines
-- replaced); the rest are unchanged (seen again). One listed is not gone; one whose lines are read
-- has nothing refused. A complete full read lists every open proposal and every one changed or
-- accepted in its window: one Koala has that it did not list, open or accepted after window_from
-- (or without its lines, its details refused), ServiceMinder deleted: gone. A gone proposal is never
-- counted, never offered and not on the Estimates list; listed again, it is back. The total must be
-- the service line, the lines in it and the tax: anything else is refused. A line keeps no cost.
-- Audited with counts only (the result also names the proposals found gone, for the update's own
-- words). Never writes quotes, appointments, jobs or bookings.
-- -----------------------------------------------------------------------------
create or replace function serviceminder_proposals_apply(p_run uuid, p_proposals jsonb, p_meta jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_meta jsonb := coalesce(p_meta, '{}');
  e jsonb;
  v serviceminder_proposals;
  o serviceminder_proposals;
  r record;
  v_lines jsonb;
  v_lines_hash text;
  v_sum numeric;
  v_unknown boolean;
  v_added int := 0;
  v_changed int := 0;
  v_unchanged int := 0;
  v_lines_read int := 0;
  v_closed int := 0;
  v_refused int := 0;
  v_gone int := 0;
  v_gone_ids jsonb := '[]';
  v_since timestamptz;
  v_window date;
  v_links jsonb := '{}';
  v_root_refused int := 0;
  v_counts jsonb;
begin
  if not serviceminder_proposals_run_holds(p_run) then
    raise exception 'only the automatic update that holds the lock saves proposals' using errcode = '55000';
  end if;
  if p_proposals is null or jsonb_typeof(p_proposals) <> 'array' then
    raise exception 'the proposals must be an array' using errcode = '22023';
  end if;
  if jsonb_typeof(v_meta) <> 'object' or (v_meta ? 'open_ids' and jsonb_typeof(v_meta->'open_ids') not in ('array', 'null'))
     or (v_meta ? 'details_refused' and jsonb_typeof(v_meta->'details_refused') not in ('array', 'null')) then
    raise exception 'meta must be an object, open_ids and details_refused lists' using errcode = '22023';
  end if;
  begin
    v_since := case when jsonb_typeof(v_meta->'full_read_since') = 'string' then (v_meta->>'full_read_since')::timestamptz end;
    v_window := coalesce(case when jsonb_typeof(v_meta->'window_from') = 'string' then (v_meta->>'window_from')::date end,
                         (now() at time zone business_time_zone())::date - 180);
  exception when data_exception then
    raise exception 'meta full_read_since must be a time, window_from a date' using errcode = '22023';
  end;
  perform pg_advisory_xact_lock(hashtext('koala.serviceminder_proposals'));

  for e in select x from jsonb_array_elements(p_proposals) x loop
    if jsonb_typeof(e) <> 'object' then raise exception 'each proposal must be an object' using errcode = '22023'; end if;
    begin
      select * into r from jsonb_to_record(e) as x(
        id bigint, contact_id text, customer_name text, street text, street2 text, city text, state text, zip text,
        proposal_date date, status text, accepted_on date, is_open boolean, title text, service_name text, description text,
        service_price numeric, tax numeric, total numeric, change_order_for bigint, bundle_with bigint, client_url text,
        head_hash text, lines jsonb);
    exception when data_exception then
      raise exception 'bad proposal: % (ids and amounts are numbers, dates YYYY-MM-DD)', sqlerrm using errcode = '22023';
    end;
    if r.id is null or r.id <= 0 or r.head_hash is null or r.head_hash !~ '^[0-9a-f]{32}$' then
      raise exception 'each proposal needs its ServiceMinder Id and head_hash' using errcode = '22023';
    end if;
    if r.lines is not null and jsonb_typeof(r.lines) not in ('array', 'null') then
      raise exception 'proposal %: lines must be a list', r.id using errcode = '22023';
    end if;

    -- Its lines as Koala keeps them (never a cost), and what they add up to.
    v_lines := null;
    v_lines_hash := null;
    if r.lines is not null and jsonb_typeof(r.lines) = 'array' then
      begin
        select coalesce(jsonb_agg(jsonb_build_object(
                 'line_no', l.line_no, 'line_id', l.line_id, 'part_name', nullif(btrim(l.part_name), ''),
                 'description', nullif(btrim(l.description), ''), 'notes', nullif(btrim(l.notes), ''),
                 'quantity', l.quantity, 'unit_price', l.unit_price, 'discount', l.discount, 'line_total', l.line_total,
                 'line_tax', l.line_tax, 'taxable', l.taxable, 'internal', coalesce(l.internal, false),
                 'option_id', l.option_id, 'option_name', nullif(btrim(l.option_name), ''), 'option_selected', l.option_selected,
                 'counted', coalesce(l.counted, true), 'raw', serviceminder_without_cost(coalesce(l.raw, '{}')))
               order by l.line_no), '[]')
          into v_lines
          from jsonb_to_recordset(r.lines) as l(line_no int, line_id bigint, part_name text, description text, notes text,
                                                quantity numeric, unit_price numeric, discount numeric, line_total numeric, line_tax numeric,
                                                taxable boolean, internal boolean, option_id bigint, option_name text, option_selected boolean,
                                                counted boolean, raw jsonb);
      exception when data_exception then
        raise exception 'proposal %: bad line: % (amounts are numbers)', r.id, sqlerrm using errcode = '22023';
      end;
      if exists (select 1 from jsonb_array_elements(v_lines) x where (x->>'line_no') is null or jsonb_typeof(x->'raw') <> 'object')
         or (select count(*) <> count(distinct x->>'line_no') from jsonb_array_elements(v_lines) x) then
        raise exception 'proposal %: each line needs its own line_no and raw object', r.id using errcode = '22023';
      end if;
      select coalesce(sum((x->>'line_total')::numeric) filter (where (x->>'counted')::boolean), 0),
             coalesce(bool_or((x->>'counted')::boolean and x->>'line_total' is null), false)
        into v_sum, v_unknown
        from jsonb_array_elements(v_lines) x;
      v_sum := v_sum + coalesce(r.service_price, 0) + coalesce(r.tax, 0);
      if (r.total is null) <> v_unknown or (r.total is not null and abs(r.total - v_sum) >= 0.005) then
        raise exception 'proposal %: the total % is not the service line, the lines in it and the tax (%)', r.id, r.total, case when v_unknown then 'not known' else v_sum::text end
          using errcode = '22023';
      end if;
      v_lines_hash := md5(v_lines::text);
    end if;

    select * into o from serviceminder_proposals p where p.id = r.id for update;
    v := o;
    v.id := r.id;
    v.details_refusals := coalesce(o.details_refusals, 0);
    v.contact_id := nullif(btrim(r.contact_id), '');
    v.customer_name := nullif(btrim(r.customer_name), '');
    v.street := nullif(btrim(r.street), '');
    v.street2 := nullif(btrim(r.street2), '');
    v.city := nullif(btrim(r.city), '');
    v.state := nullif(btrim(r.state), '');
    v.zip := nullif(btrim(r.zip), '');
    v.proposal_date := r.proposal_date;
    v.status := nullif(btrim(r.status), '');
    v.accepted_on := r.accepted_on;
    v.is_open := coalesce(r.is_open, false);
    v.title := nullif(btrim(r.title), '');
    v.service_name := nullif(btrim(r.service_name), '');
    v.description := nullif(btrim(r.description), '');
    v.service_price := r.service_price;
    v.tax := r.tax;
    v.change_order_for := r.change_order_for;
    v.bundle_with := r.bundle_with;
    v.head_hash := r.head_hash;
    v.seen_at := now();
    if v_lines is not null then
      v.total := r.total;
      v.lines_read := true;
      v.lines_hash := v_lines_hash;
      v.details_at := now();
      v_lines_read := v_lines_read + 1;
    elsif o.id is null then
      v.total := null;
      v.lines_read := false;
      v.lines_hash := null;
    elsif o.head_hash is distinct from r.head_hash then
      -- Changed, but its lines were not read this time: they (and the total) come with the next read.
      -- (The same head without its lines: Koala keeps the lines and the total it has.)
      v.total := null;
      v.lines_read := false;
    end if;

    if o.id is null then
      v.first_seen_at := now();
      v.updated_at := now();
      insert into serviceminder_proposals select v.*;
      -- A root proposal Koala did not have: what was refused of it before is moot now.
      delete from serviceminder_root_refusals where proposal_id = r.id;
      v_added := v_added + 1;
    elsif (to_jsonb(v) - 'seen_at' - 'details_at' - 'updated_at') is distinct from (to_jsonb(o) - 'seen_at' - 'details_at' - 'updated_at') then
      -- (details_refusals, details_refused_at and gone_at are v's as o's: set below, never a change.)
      v.updated_at := now();
      update serviceminder_proposals p set
        contact_id = v.contact_id, customer_name = v.customer_name, street = v.street, street2 = v.street2, city = v.city,
        state = v.state, zip = v.zip, proposal_date = v.proposal_date, status = v.status, accepted_on = v.accepted_on,
        is_open = v.is_open, title = v.title, service_name = v.service_name, description = v.description,
        service_price = v.service_price, tax = v.tax, total = v.total, change_order_for = v.change_order_for,
        bundle_with = v.bundle_with, lines_read = v.lines_read, head_hash = v.head_hash, lines_hash = v.lines_hash,
        details_at = v.details_at, updated_at = v.updated_at, seen_at = v.seen_at
       where p.id = v.id;
      v_changed := v_changed + 1;
    else
      update serviceminder_proposals p set seen_at = v.seen_at, details_at = v.details_at where p.id = v.id;
      v_unchanged := v_unchanged + 1;
    end if;

    -- Sent: ServiceMinder has it (not gone); its lines read: nothing refused any more.
    if o.id is not null and (o.gone_at is not null or (v_lines is not null and (o.details_refusals > 0 or o.details_refused_at is not null))) then
      update serviceminder_proposals p
         set gone_at = null,
             details_refusals = case when v_lines is not null then 0 else p.details_refusals end,
             details_refused_at = case when v_lines is not null then null else p.details_refused_at end
       where p.id = r.id;
    end if;

    if v_lines is not null and (o.id is null or o.lines_hash is distinct from v_lines_hash) then
      delete from serviceminder_proposal_lines where proposal_id = r.id;
      insert into serviceminder_proposal_lines (proposal_id, line_no, line_id, part_name, description, notes, quantity, unit_price,
                                                discount, line_total, line_tax, taxable, internal, option_id, option_name,
                                                option_selected, counted, raw)
      select r.id, l.line_no, l.line_id, l.part_name, l.description, l.notes, l.quantity, l.unit_price, l.discount, l.line_total,
             l.line_tax, l.taxable, l.internal, l.option_id, l.option_name, l.option_selected, l.counted, l.raw
        from jsonb_to_recordset(v_lines) as l(line_no int, line_id bigint, part_name text, description text, notes text,
                                             quantity numeric, unit_price numeric, discount numeric, line_total numeric, line_tax numeric,
                                             taxable boolean, internal boolean, option_id bigint, option_name text, option_selected boolean,
                                             counted boolean, raw jsonb);
    end if;

    -- The customer's link: an https address only, the owner's and the office's.
    if nullif(btrim(r.client_url), '') ~ '^https://[^\s]+$' and char_length(btrim(r.client_url)) <= 2000 then
      insert into serviceminder_proposal_urls (proposal_id, client_url) values (r.id, btrim(r.client_url))
      on conflict (proposal_id) do update set client_url = excluded.client_url
      where serviceminder_proposal_urls.client_url is distinct from excluded.client_url;
    else
      delete from serviceminder_proposal_urls where proposal_id = r.id;
    end if;
  end loop;

  -- Details ServiceMinder refused this time: remembered (how many times in a row, and when).
  if jsonb_typeof(v_meta->'details_refused') = 'array' then
    update serviceminder_proposals p set details_refusals = p.details_refusals + 1, details_refused_at = now()
     where not p.lines_read
       and p.id in (select (x #>> '{}')::bigint from jsonb_array_elements(v_meta->'details_refused') x
                     where jsonb_typeof(x) in ('number', 'string') and (x #>> '{}') ~ '^[0-9]{1,18}$');
    get diagnostics v_refused = row_count;
    -- A root proposal Koala does not have yet (serviceminder_roots_to_read): remembered on its own.
    insert into serviceminder_root_refusals (proposal_id, refusals, refused_at)
    select distinct (x #>> '{}')::bigint, 1, now() from jsonb_array_elements(v_meta->'details_refused') x
     where jsonb_typeof(x) in ('number', 'string') and (x #>> '{}') ~ '^[0-9]{1,18}$' and (x #>> '{}')::bigint > 0
       and not exists (select 1 from serviceminder_proposals p where p.id = (x #>> '{}')::bigint)
    on conflict (proposal_id) do update set refusals = serviceminder_root_refusals.refusals + 1, refused_at = excluded.refused_at;
    get diagnostics v_root_refused = row_count;
    v_refused := v_refused + v_root_refused;
  end if;
  -- A complete full read (it started at v_since) lists every open proposal and every one changed or
  -- accepted since window_from. One Koala has that it did not list, and that it would have (open as
  -- Koala has it, or accepted after window_from, a day's margin for ServiceMinder's clock), or one
  -- Koala lacks the lines of whose details ServiceMinder refused: ServiceMinder no longer has it
  -- (deleted there). Gone: not asked for again, never counted, not offered (unless listed again).
  if v_since is not null then
    with g as (
      update serviceminder_proposals p set gone_at = now()
       where p.gone_at is null and p.seen_at < v_since
         and (p.is_open or p.accepted_on > v_window or (not p.lines_read and p.details_refused_at is not null))
      returning p.id)
    select count(*), coalesce(jsonb_agg(g.id order by g.id), '[]') into v_gone, v_gone_ids from g;
  end if;

  -- A complete read of every open proposal: one stored as open that it did not list is not open now.
  if jsonb_typeof(v_meta->'open_ids') = 'array' then
    update serviceminder_proposals p set is_open = false, updated_at = now()
     where p.is_open
       and p.id not in (select (x #>> '{}')::bigint from jsonb_array_elements(v_meta->'open_ids') x where jsonb_typeof(x) in ('number', 'string'));
    get diagnostics v_closed = row_count;
  end if;

  -- The last part of a read: how many live jobs have a proposal counted, and how many ask the office.
  if coalesce((v_meta->>'last')::boolean, true) then
    v_links := jsonb_build_object(
      'linked', (select count(distinct t.job_id) from serviceminder_job_tree t where t.in_total),
      'possible', (select count(*) from serviceminder_job_summary s where s.asks));
  end if;
  v_counts := jsonb_build_object('listed', jsonb_array_length(p_proposals), 'added', v_added, 'changed', v_changed,
                                 'unchanged', v_unchanged, 'lines_read', v_lines_read, 'no_longer_open', v_closed,
                                 'details_refused', v_refused, 'gone', v_gone) || v_links;
  -- Counts only: never a customer, a price or a link.
  perform log_event('serviceminder.proposals', 'serviceminder_proposals', 'serviceminder', v_counts);
  return v_counts || jsonb_build_object('gone_ids', v_gone_ids);
end $$;
comment on function serviceminder_proposals_apply(uuid, jsonb, jsonb) is
  'Saves the proposals an automatic update read (only the update holding the lock): adds, changes, keeps; lines without any cost; refusals and proposals ServiceMinder no longer has remembered. Audited with counts only. Server only.';
revoke all on function serviceminder_proposals_apply(uuid, jsonb, jsonb) from public, anon, authenticated;
grant execute on function serviceminder_proposals_apply(uuid, jsonb, jsonb) to service_role;

-- -----------------------------------------------------------------------------
-- The server records a read of the proposals (only the update that holds the lock, as for apply),
-- and frees the proposals' lock. A complete read moves where the next read of changes starts
-- (changes_from) and, for a full one, full_at. Audited with counts only (never a customer, a price,
-- a link or the error's words).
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
    perform log_event('serviceminder.proposal_links_read', 'serviceminder_proposal_sync', 'serviceminder', jsonb_build_object(
      'roots_listed', (v_counts->>'roots_listed')::int, 'roots_named', (v_counts->>'roots_named')::int, 'roots_read', v_roots));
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
  perform log_event('serviceminder.proposals_read', 'serviceminder_proposal_sync', 'serviceminder', jsonb_build_object(
    'status', v_status, 'mode', p_result->>'mode', 'complete', v_complete,
    'listed', (v_counts->>'listed')::int, 'added', (v_counts->>'added')::int, 'changed', (v_counts->>'changed')::int,
    'unchanged', (v_counts->>'unchanged')::int, 'details', (v_counts->>'details')::int, 'details_left', (v_counts->>'details_left')::int,
    'linked', (v_counts->>'linked')::int, 'possible', (v_counts->>'possible')::int,
    'roots_listed', (v_counts->>'roots_listed')::int, 'roots_named', (v_counts->>'roots_named')::int, 'roots_read', (v_counts->>'roots_read')::boolean,
    'error_kind', p_result->>'error_kind'));
  return true;
end $$;
comment on function serviceminder_proposals_finish(uuid, jsonb) is
  'Records a read of the ServiceMinder proposals (only the update holding the lock): status, counts, error in plain words; a complete read moves where the next read of changes starts, and a complete read of the appointment list (counts.roots_read) when a booking with no record is none named (one that did not read it whole counts toward serviceminder_links_read). Mode roots: only where each booking came from was read (the proposals wait after failures): their own status stays. Audited with counts only. Server only.';
revoke all on function serviceminder_proposals_finish(uuid, jsonb) from public, anon, authenticated;
grant execute on function serviceminder_proposals_finish(uuid, jsonb) to service_role;

-- -----------------------------------------------------------------------------
-- The server keeps ServiceMinder's record of where each booking came from (only the update that
-- holds the lock, as for apply): p_roots is what ServiceMinder's appointment list sent for the
-- update's days, [{appointment_id: its ServiceMinder Id, root_proposal_id: RootProposalId (0, null or
-- missing: none named)}]. Each appointment Koala has (a ServiceMinder booking of that Id) gets it;
-- one Koala does not have is left out; a booking the list did not send keeps what was kept. Only a
-- change is written. Audited with counts only. Never writes quotes, appointments, jobs or bookings.
-- -----------------------------------------------------------------------------
create or replace function serviceminder_roots_apply(p_run uuid, p_roots jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_listed int;
  v_known int;
  v_named int;
  v_changed int;
  v_counts jsonb;
begin
  if not serviceminder_proposals_run_holds(p_run) then
    raise exception 'only the automatic update that holds the lock saves where bookings came from' using errcode = '55000';
  end if;
  if p_roots is null or jsonb_typeof(p_roots) <> 'array'
     or exists (select 1 from jsonb_array_elements(p_roots) x
                 where jsonb_typeof(x) <> 'object' or coalesce(jsonb_typeof(x->'appointment_id'), 'none') not in ('string', 'number')
                    or coalesce(btrim(x->>'appointment_id'), '') = '' or char_length(x->>'appointment_id') > 100
                    or (x ? 'root_proposal_id' and jsonb_typeof(x->'root_proposal_id') not in ('number', 'string', 'null'))) then
    raise exception 'the roots must be a list of {appointment_id, root_proposal_id}' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtext('koala.serviceminder_proposals'));
  with x as (
    -- One per appointment (the last one sent wins); a root that is not a positive whole number names none.
    select distinct on (btrim(e->>'appointment_id')) btrim(e->>'appointment_id') as ext,
           case when (e->>'root_proposal_id') ~ '^\s*[0-9]{1,18}\s*$' and btrim(e->>'root_proposal_id')::bigint > 0
                then btrim(e->>'root_proposal_id')::bigint end as root
      from jsonb_array_elements(p_roots) with ordinality as y(e, i)
     order by btrim(e->>'appointment_id'), i desc
  ), a as (
    select a.id as booking_id, x.root
      from x join appointments a on a.external_id = x.ext and split_part(a.source, '.', 1) = 'serviceminder'
  ), w as (
    insert into serviceminder_appointment_roots as r (booking_id, root_proposal_id, changed_at)
    select a.booking_id, a.root, now() from a
    on conflict (booking_id) do update set root_proposal_id = excluded.root_proposal_id, changed_at = excluded.changed_at
     where r.root_proposal_id is distinct from excluded.root_proposal_id
    returning 1
  )
  select (select count(*) from x), (select count(*) from a), (select count(*) from a where a.root is not null), (select count(*) from w)
    into v_listed, v_known, v_named, v_changed;
  v_counts := jsonb_build_object('listed', v_listed, 'known', v_known, 'named', v_named, 'changed', v_changed);
  -- Counts only: never a customer, an appointment or a proposal number.
  perform log_event('serviceminder.proposal_roots', 'serviceminder_appointment_roots', 'serviceminder', v_counts);
  return v_counts;
end $$;
comment on function serviceminder_roots_apply(uuid, jsonb) is
  'Keeps ServiceMinder''s record of the proposal each booking came from (RootProposalId), as an automatic update read it (only the update holding the lock). Audited with counts only. Server only.';
revoke all on function serviceminder_roots_apply(uuid, jsonb) from public, anon, authenticated;
grant execute on function serviceminder_roots_apply(uuid, jsonb) to service_role;

-- -----------------------------------------------------------------------------
-- The owner's and the office's one tap on a booked job (see the header):
--   * p_proposal: Use for this job. An accepted proposal ServiceMinder still has, of the customer of
--     a booking the job holds, not a change order or bundled into another (those go with their
--     proposal). One already on another live job (ServiceMinder's record there, or the office's
--     choice) is refused with that job's day (errcode 23505): never on two jobs by a tap. One
--     already on this job changes nothing.
--   * p_proposal null: No proposal for this job (the Jobs list stops asking).
-- Kept on the bookings the job holds now and the customer's ServiceMinder contact id. Only a job
-- that holds a booking (55000: none still booked, nothing to choose for), none whose link is being
-- read and no other booking of its customer's either (55000: being read; nothing is offered on the
-- customer's jobs meanwhile: serviceminder_jobs_waiting; a link the read of the list could not read is
-- not being read, so the tap works), and only while an update reads ServiceMinder (55000: not running;
-- serviceminder_updates_read). Audited. (The office's Remove of its
-- own choice works whatever the updates do.)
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
    if exists (select 1 from serviceminder_job_mains m where m.job_id = p_job and m.proposal_id = p_proposal) then
      return jsonb_build_object('job_id', p_job, 'proposal_id', p_proposal, 'already', true);
    end if;
    select m.job_id into v_other
      from serviceminder_job_mains m join serviceminder_held_bookings h on h.job_id = m.job_id
     where m.proposal_id = p_proposal and m.job_id <> p_job
     group by m.job_id
     order by min(h.day), m.job_id
     limit 1;
    if v_other is not null then
      raise exception 'that proposal is already on another job (the job of %)',
        coalesce(to_char((select min(h.day) from serviceminder_held_bookings h where h.job_id = v_other), 'Dy, FMMon FMDD'), 'another day')
        using errcode = '23505', detail = v_other::text;
    end if;
  end if;
  insert into serviceminder_job_choices (proposal_id, contact_id, booking_ids, made_by)
  values (p_proposal, v_contact, v_bookings, auth.uid())
  returning id into v_id;
  perform log_event(case when p_proposal is null then 'serviceminder.proposal_none' else 'serviceminder.proposal_used' end,
                    'jobs', p_job::text, jsonb_build_object('proposal_id', p_proposal, 'choice_id', v_id, 'bookings', cardinality(v_bookings)));
  return jsonb_build_object('job_id', p_job, 'proposal_id', p_proposal, 'choice_id', v_id, 'already', false);
end $$;
comment on function serviceminder_office_choose(uuid, bigint) is
  'The owner''s or the office''s one tap: this accepted proposal of the job''s customer is the job''s (Use for this job), or none is (null: No proposal for this job). Kept on the bookings the job holds now and the customer. One already on another live job is refused (23505). Audited.';
revoke all on function serviceminder_office_choose(uuid, bigint) from public, anon;
grant execute on function serviceminder_office_choose(uuid, bigint) to authenticated;

-- The office takes its own choice off a job (Remove): the choice keeps only the bookings another live
-- job holds now and shows it on (the same install split in two: it stays there); every other booking
-- leaves it, this job's own whether it holds them now or not (a day ServiceMinder cancelled that comes
-- back, or that the job holds again once the crew taps Start, brings nothing back). With none left,
-- it is gone. Audited.
create or replace function serviceminder_office_remove(p_job uuid, p_choice uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  c serviceminder_job_choices;
  v_left uuid[];
begin
  if not (has_role('owner', 'office') and not has_role('crew')) then
    raise exception 'only the owner or the office removes a choice' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtext('koala.serviceminder_proposals'));
  if schedule_follows_serviceminder() then
    perform pg_advisory_xact_lock(hashtext('koala.booked_jobs'));
  end if;
  if not exists (select 1 from serviceminder_job_mains m where m.job_id = p_job and m.choice_id = p_choice) then
    raise exception 'that choice is not on this job' using errcode = 'P0002';
  end if;
  select * into c from serviceminder_job_choices x where x.id = p_choice for update;
  v_left := array(select b from unnest(c.booking_ids) b
                   where b in (select h.booking_id from serviceminder_held_bookings h
                                where h.job_id <> p_job and h.contact_id = btrim(c.contact_id))
                   order by b);
  if cardinality(v_left) = 0 then
    delete from serviceminder_job_choices where id = p_choice;
  else
    update serviceminder_job_choices set booking_ids = v_left where id = p_choice;
  end if;
  perform log_event('serviceminder.proposal_removed', 'jobs', p_job::text,
                    jsonb_build_object('proposal_id', c.proposal_id, 'choice_id', p_choice, 'kept_elsewhere', cardinality(v_left) > 0));
  return jsonb_build_object('job_id', p_job, 'proposal_id', c.proposal_id, 'removed', true);
end $$;
comment on function serviceminder_office_remove(uuid, uuid) is
  'The owner''s or the office''s Remove: takes its choice off this job (it keeps only the bookings another live job holds now and shows it on; gone when none is left). Audited.';
revoke all on function serviceminder_office_remove(uuid, uuid) from public, anon;
grant execute on function serviceminder_office_remove(uuid, uuid) to authenticated;

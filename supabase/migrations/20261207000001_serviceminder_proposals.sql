-- =============================================================================
-- ServiceMinder proposals: what each booked job was sold for, read from ServiceMinder in bulk, so
-- nobody downloads proposals one by one (lib/proposals, docs/serviceminder-sync.md "Proposals").
-- The franchise writes its proposals in ServiceMinder, not in Koala. Each automatic update reads
-- them with the same org API key, after the appointments, while it still holds the update's lock
-- (appointment_sync_state.run_id).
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
--   * serviceminder_proposal_links: which proposal was sold on which install, and who said so. A link
--     is kept on a booking (an appointment id: the install's first booking still booked when the link
--     was made, a booking of a service quotes go on first), never on a job id: a booking stays the
--     same through moves, merges and splits, so a link needs nothing to follow it. It is on the job
--     that holds its booking now (job_bookings), while that booking is still booked or the job is
--     started, still of the proposal's customer, and at the house the link was put on (the booking's
--     then) or the proposal's (serviceminder_job_links): the customer's address changed in
--     ServiceMinder moves no link. A link whose booking ServiceMinder cancelled, or moved to another
--     customer or house, goes to its own install's booking still there, else waits on its booking (on
--     no job) for the install booked again (see below). The office's "not this job" is kept on each
--     booking of the job. A proposal is sold at most once (a unique index): its price is never
--     counted twice.
--   * serviceminder_booking_installs: which install each booking is of: the booked job it was on while
--     that job was one install. Booked jobs make two installs one job when ServiceMinder books them
--     close together (two jobs made one: jobs.merged_job_ids); Koala keeps them two installs, each its
--     own bookings, its own sale and its own questions. A day the office split off (Split) is an install
--     of its own. Koala works install by install: a job of one install is one install.
--   * serviceminder_job_proposals: those links by job, one row per job and proposal (sold over
--     possible over not this job: a "not this job" said about one install of a job made of two does
--     not hide the other install's sale). Owner and office only.
--     Koala links a proposal by itself (set_by koala) only through this rule, never a guess
--     (serviceminder_relink), for each customer's installs in date order:
--       - the install is on a booked job (scheduled, in progress or completed) and holds a booking of
--         the proposal's ServiceMinder contact of a service quotes go on (booking_takes_quote: an
--         install, a retrofit, insulation; not a return trip or an air sealing day on its own);
--       - a candidate is accepted (AcceptedDate) on or before the install's first booked day, or up
--         to late_days (3) after it (signed on the install day, entered later); is not a change order
--         or a proposal bundled into another; is not sold anywhere; is not refused by the office on
--         the job; is not at another house than the booking's (booking_same_house; unknown is no
--         objection); ServiceMinder still has it (not gone); and, on a day split off an install the
--         office chose for, is not one the office passed over there;
--       - it is sold on the install only when every candidate left is fresh (accepted within
--         stale_days (90) of the first day; at the job's house when one is) and exactly one of them is
--         left (on or before the day when one is), and no newer proposal of the customer may be the
--         install's own (one written since, still open, or one accepted since), unless the customer
--         has as many other installs still waiting for theirs. Else each candidate is possible, fresh
--         or older (two accepted, not bundled, one of them older: the older one may be this job's
--         main proposal and the newer an add-on, or the older one a repeat customer's earlier work;
--         Koala never guesses), and the owner or the office chooses (one tap). So is one written
--         before an earlier install of the customer that has no sale and accepted only after it (a
--         paper signature entered later): possible on both;
--       - Koala's possible links are worked out afresh at every update, and what it asked about for an
--         install still to choose stays asked while each still could be its own, whatever its dates say
--         now (ServiceMinder moved the install). Its sold link is kept, as a memory of where it sold the
--         proposal, while the same rule still sells it on the install that holds its booking, its own
--         dates set aside (serviceminder_link_pick p_kept): still accepted, at its house, not refused
--         by the office on that install, not gone, no other accepted proposal that could be the
--         install's, and nothing newer accepted that may be its own. A quote only written since (still
--         open: the customer's next project, or one written on site) never takes a sale away; it only
--         stops a new one. stale_days and late_days are for the other proposals, not for the one Koala
--         sold, so ServiceMinder moving an install keeps its sale and nothing moves a sale to the
--         customer's other install by itself; and the order in which updates saw the proposals never
--         matters (a newer one accepted in time, or an older one reaching the customer later: both
--         possible, as one read of the same data says; the same data again changes nothing). One that
--         no longer fits is let go: the rules above decide again. One whose booking no job holds waits
--         for the install booked again (below).
--     The owner's and the office's own choices (set_by office: this one, or not this job) are kept:
--     an update recomputes only Koala's own links. On a job made of two the office says which install
--     a proposal is for. When that install's only sale is Koala's pick and the office's choice could
--     have been Koala's pick there (not accepted after the install's day and late_days), it takes its
--     place: Koala picked the wrong one; else (an add-on, a change accepted later) it is added beside.
--     Moving a proposal sold on another job is their choice only, asked first
--     (serviceminder_job_choice p_move).
--     A job's sold proposals are the linked ones, their bundled proposals and their change orders
--     (serviceminder_job_sold_base); only those accepted count: a change order or a bundled proposal
--     not accepted yet, declined, or an alternative the customer did not choose is listed, not
--     counted, and not on the crew's scope; so is a sold one the customer declined or ServiceMinder
--     no longer has (the office's choice: Koala then asks about the install's other proposals beside
--     it). Never counted on two jobs: one sold on a job of its own stays counted there when
--     ServiceMinder later bundles it with another job's; one that goes with sales of two jobs is
--     listed on both, counted on neither, until the office chooses.
--   * serviceminder_job_sold: those, with each one's total, for the owner and the office (the Jobs
--     list's sold price, the job page's "Sold in ServiceMinder").
--   * crew_serviceminder_scope_view: what a crew reads of it: each sold line's part, quantity and
--     description, words through the price strippers (appointment_crew_text, and any amount with
--     cents), never a price, a total, a link or a customer detail; the lines hidden from crews left
--     out (appointment_hidden_parts, the office's choice for each part; a part never chosen about:
--     rebates, Sales and other money lines hidden); never a line that takes money off, whatever the
--     office shows of its part; an option the customer did not choose left out. Only the jobs the
--     crew reads on its phone.
--   * serviceminder_proposal_sync: the proposals' own status (the last read, how it went in plain
--     words, counts, where the next read of changes starts) and their own lock (an update takes it
--     while it holds the appointments' lock, records its appointments, then reads the proposals:
--     serviceminder_proposals_claim / _release). Owner and office read it.
--   * serviceminder_proposals_apply(run, proposals, meta): the only way proposals are written:
--     the server (service role), for the update that holds the lock. Audited with counts only.
--   * serviceminder_proposals_finish(run, result): records the read, for that update only, and
--     frees the proposals' lock.
--   * serviceminder_job_choice: the owner's and the office's choice on a job (audited).
--   * Two jobs made one (merge_booked_job), one job made two (the office's Split, a second crew's day on
--     Complete): nothing to do here. Each link stays on its booking, so it is on whichever job holds
--     that booking. A booking ServiceMinder cancels (or moves to another customer or house) takes its
--     links off the job; the next update puts them on the first booking still there of the same
--     install (serviceminder_relink step 2): the rest of a multi-day install, the install's day booked
--     again in the same week, or its booking left on another job when booked jobs split one off; never
--     another install's day (on a job made of two, or split off by the office), never an air sealing
--     day. With none, they wait on the booking (on no job) for the install booked again (step 3): the
--     customer's one booked job at that house all booked after the sale or the choice was made,
--     whatever its service is called and whichever ServiceMinder showed first. A "not this job" goes
--     there as it is; a sale only while nothing there is new to it (every other proposal that could be
--     that job's, and Koala's pick there, one the sale was made over), checked again at every update;
--     else Koala asks there (possible), and never sells a waiting sale's proposal by itself. The
--     customer's other install, booked before the sale or the choice, keeps its own sale.
--   * Details ServiceMinder refuses are remembered on the proposal (details_refusals,
--     details_refused_at: the app asks again at most once a day). One that a complete full read no
--     longer lists, and would have (open, or accepted in its window, or its details refused), is gone
--     (gone_at: deleted in ServiceMinder): not asked for again, no candidate, no newer proposal, no
--     kept link, not counted with another, not on the Estimates list, unless ServiceMinder lists it
--     again.
--
-- Additive and idempotent: new tables, views and functions only (one trigger, on its own links
-- table). No existing table, view or function changes, and nothing here writes quotes, appointments,
-- jobs or job_bookings, so main's code and the automatic updates' code work the same with this
-- applied. Running it twice changes nothing.
-- =============================================================================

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

create table if not exists serviceminder_proposal_links (
  booking_id     uuid not null references appointments(id) on delete cascade,
  proposal_id    bigint not null references serviceminder_proposals(id) on delete cascade,
  state          text not null check (state in ('sold', 'possible', 'not_this_job')),
  set_by         text not null check (set_by in ('koala', 'office')),
  set_by_profile uuid references profiles(id) on delete set null,
  set_at         timestamptz not null default now(),
  street         text,
  street2        text,
  zip            text,
  carried_from   uuid references appointments(id) on delete set null,
  primary key (booking_id, proposal_id),
  constraint serviceminder_proposal_links_possible_by_koala check (state <> 'possible' or set_by = 'koala'),
  constraint serviceminder_proposal_links_not_by_office check (state <> 'not_this_job' or set_by = 'office')
);
alter table serviceminder_proposal_links add column if not exists street text;
alter table serviceminder_proposal_links add column if not exists street2 text;
alter table serviceminder_proposal_links add column if not exists zip text;
alter table serviceminder_proposal_links add column if not exists carried_from uuid references appointments(id) on delete set null;
comment on table serviceminder_proposal_links is
  'Which ServiceMinder proposal was sold on which install: sold, possible (Koala could not tell: the office chooses) or not this job (the office''s). Kept on a booking (the install''s first booking still booked when the link was made), so moves, merges and splits need nothing: a link is on the job that holds its booking while that booking is still the proposal''s customer''s at its house (serviceminder_job_links); else it waits for the install booked again (serviceminder_relink). set_by koala: worked out again by every update; office: kept. Only the server''s functions read or write it.';
comment on column serviceminder_proposal_links.booking_id is
  'The appointment the link is about: the install''s first booking still booked (a booking of a service quotes go on first) when the link was made, or the booking it went to when that one was cancelled.';
comment on column serviceminder_proposal_links.carried_from is
  'For an office''s sale Koala put on the install booked again: the cancelled booking it was made on. Checked at every update (serviceminder_relink): a proposal new to the choice there makes Koala ask instead. Cleared when the office chooses it on that job.';
comment on column serviceminder_proposal_links.street is
  'The house the link is about (street, street2, zip): its booking''s when the link was put on it (serviceminder_proposal_links_house). The booking moved to another house takes the link off the job; the customer''s address changed on the proposal does not.';
create index if not exists serviceminder_proposal_links_proposal_idx on serviceminder_proposal_links (proposal_id);
-- A proposal is sold at most once: its price is never counted twice (serviceminder_job_choice moves it
-- from another job only when the owner or the office asks).
create unique index if not exists serviceminder_proposal_links_one_sold on serviceminder_proposal_links (proposal_id) where state = 'sold';
-- The house a link is about: its booking's when the link is put on it (made, or moved to another
-- booking). The office's new word on a link takes the booking's house again (serviceminder_job_choice).
create or replace function serviceminder_proposal_links_house() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' or new.booking_id is distinct from old.booking_id then
    select a.street, a.street2, a.zip into new.street, new.street2, new.zip from appointments a where a.id = new.booking_id;
  end if;
  return new;
end $$;
comment on function serviceminder_proposal_links_house() is 'Keeps on a proposal link the house of its booking when the link is put on it.';
revoke all on function serviceminder_proposal_links_house() from public, anon, authenticated;
drop trigger if exists serviceminder_proposal_links_house on serviceminder_proposal_links;
create trigger serviceminder_proposal_links_house before insert or update of booking_id on serviceminder_proposal_links
  for each row execute function serviceminder_proposal_links_house();

-- Which install each booking is of, for the proposals: the booked job it was on while that job was one
-- install (never two jobs made one). Booked jobs make two installs one job when ServiceMinder books them
-- close together; this keeps them apart, so each install keeps its own sale. A booking that joins such
-- a job later is of the install of the job's nearest booking in days. Written by serviceminder_relink
-- only (serviceminder_installs_note), never read by a signed-in user.
create table if not exists serviceminder_booking_installs (
  booking_id uuid primary key references appointments(id) on delete cascade,
  install_id uuid not null
);
comment on table serviceminder_booking_installs is
  'Which install each booking is of, for the proposals: the booked job it was on while that job was one install. Two jobs made one keep each booking''s install. Written by serviceminder_relink only.';
create index if not exists serviceminder_booking_installs_install_idx on serviceminder_booking_installs (install_id);
alter table serviceminder_booking_installs enable row level security;
revoke all on table serviceminder_booking_installs from anon, authenticated;

-- The install of a booking on job p_job (two jobs made one when p_merged is not empty): the job on a job
-- of one install, else the install noted for the booking (p_noted), else the job.
create or replace function serviceminder_install(p_job uuid, p_merged uuid[], p_noted uuid) returns uuid
language sql immutable set search_path = public as $$
  select case when cardinality(coalesce(p_merged, '{}')) = 0 then p_job else coalesce(p_noted, p_job) end
$$;
comment on function serviceminder_install(uuid, uuid[], uuid) is
  'The install of a booking on a job: the job on a job of one install, else the install noted for the booking.';
-- (The views the owner, the office and the crews read call it, so signed-in users may; it says nothing.)
revoke all on function serviceminder_install(uuid, uuid[], uuid) from public, anon;
grant execute on function serviceminder_install(uuid, uuid[], uuid) to authenticated, service_role;

-- Does a sold proposal count (its price, the crew's scope)? While ServiceMinder still has it (not gone)
-- and it is accepted, or still open (the office's word before the customer's): one the customer
-- declined, or one deleted in ServiceMinder, is listed on its job, never counted.
create or replace function serviceminder_sale_counts(p_gone_at timestamptz, p_accepted_on date, p_is_open boolean) returns boolean
language sql immutable set search_path = public as $$
  select p_gone_at is null and (p_accepted_on is not null or coalesce(p_is_open, false))
$$;
comment on function serviceminder_sale_counts(timestamptz, date, boolean) is
  'Whether a sold proposal counts: ServiceMinder still has it, and it is accepted or still open (declined or deleted: listed, not counted).';
revoke all on function serviceminder_sale_counts(timestamptz, date, boolean) from public, anon;
grant execute on function serviceminder_sale_counts(timestamptz, date, boolean) to authenticated, service_role;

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
insert into serviceminder_proposal_sync (source) values ('serviceminder') on conflict (source) do nothing;

-- -----------------------------------------------------------------------------
-- Who reads what. Production grants every new table to the API roles when it is created (default
-- privileges): the public gets nothing, signed-in users only read (through the policies). Revoking
-- again changes nothing.
-- -----------------------------------------------------------------------------
alter table serviceminder_proposals enable row level security;
alter table serviceminder_proposal_lines enable row level security;
alter table serviceminder_proposal_urls enable row level security;
alter table serviceminder_proposal_links enable row level security;
alter table serviceminder_proposal_sync enable row level security;
revoke all on table serviceminder_proposals, serviceminder_proposal_lines, serviceminder_proposal_urls,
                    serviceminder_proposal_links, serviceminder_proposal_sync from anon;
revoke insert, update, delete, truncate, references, trigger
    on table serviceminder_proposals, serviceminder_proposal_lines, serviceminder_proposal_urls,
             serviceminder_proposal_sync from authenticated;
-- The links themselves: no signed-in user (the owner and the office read them by job, through
-- serviceminder_job_proposals below; no policy, so not even a grant would show a row).
revoke all on table serviceminder_proposal_links from authenticated;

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

-- -----------------------------------------------------------------------------
-- The job each link is on: the job that holds its booking now (job_bookings), while that booking is
-- still booked or the job is started (as booked_job_first_day counts a job's days), still of the
-- proposal's customer, and still at the link's house (the booking's when the link was put on it) or
-- at the proposal's. Two jobs made one hold both jobs' bookings, so both jobs' links; one made two,
-- each its own. A booking ServiceMinder cancelled (its job not started), or moved to another customer
-- or another house, holds none: its link waits for the install booked again (serviceminder_relink).
-- The customer's address changed in ServiceMinder (the proposal's side) moves no link. For the
-- server's functions and the views below only (no signed-in user reads it).
-- -----------------------------------------------------------------------------
-- Is a booking (a_*) at a link's house: the house the link was put on (l_*), or its proposal's (p_*)?
-- Unknown is no objection. (The crew's scope view reads the links through it.)
create or replace function serviceminder_link_at_house(l_street text, l_street2 text, l_zip text,
                                                       p_street text, p_street2 text, p_zip text,
                                                       a_street text, a_street2 text, a_zip text) returns boolean
language sql immutable security definer set search_path = public as $$
  select case when l_street is not distinct from a_street and l_street2 is not distinct from a_street2 and l_zip is not distinct from a_zip then true
              else booking_same_house(l_street, l_street2, l_zip, a_street, a_street2, a_zip) is distinct from false
                   or booking_same_house(p_street, p_street2, p_zip, a_street, a_street2, a_zip) is distinct from false end
$$;
comment on function serviceminder_link_at_house(text, text, text, text, text, text, text, text, text) is
  'True when a booking is at a proposal link''s house: the house it was put on, or the proposal''s (unknown is no objection).';
revoke all on function serviceminder_link_at_house(text, text, text, text, text, text, text, text, text) from public, anon;
grant execute on function serviceminder_link_at_house(text, text, text, text, text, text, text, text, text) to authenticated, service_role;

create or replace view serviceminder_job_links as
select b.job_id, l.booking_id, l.proposal_id, l.state, l.set_by, l.set_by_profile, l.set_at,
       serviceminder_install(j.id, j.merged_job_ids, m.install_id) as install_id
  from serviceminder_proposal_links l
  join serviceminder_proposals p on p.id = l.proposal_id
  join job_bookings b on b.appointment_id = l.booking_id
  join jobs j on j.id = b.job_id
  join appointments a on a.id = l.booking_id
  left join serviceminder_booking_installs m on m.booking_id = l.booking_id
 where (j.started_at is not null or booking_is_active(a))
   and btrim(a.external_contact_id) = btrim(p.contact_id)
   and serviceminder_link_at_house(l.street, l.street2, l.zip, p.street, p.street2, p.zip, a.street, a.street2, a.zip);
comment on view serviceminder_job_links is
  'Each proposal link with the job that holds its booking now (still booked, or any once the job is started), while the booking is still the proposal''s customer''s, at the link''s house or the proposal''s; and the install of the job it is about. For the server''s functions and the views over it only.';
revoke all on table serviceminder_job_links from public, anon, authenticated;

-- Each booked job's links, one row per job and proposal: sold over possible over not this job (a "not
-- this job" the office said about one install of a job made of two does not hide what the other
-- install sold), the office's over Koala's. What the app reads of a job's links. Owner and office
-- only through the API (the database's own roles, which run the migrations, the tests and the
-- release checks, read every row, as row level security lets them). Read only.
create or replace view serviceminder_job_proposals with (security_barrier = true) as
select distinct on (x.job_id, x.proposal_id) x.job_id, x.proposal_id, x.state, x.set_by, x.set_by_profile, x.set_at
  from serviceminder_job_links x
 where current_user not in ('anon', 'authenticated') or (has_role('owner', 'office') and not has_role('crew'))
 order by x.job_id, x.proposal_id, case x.state when 'sold' then 0 when 'possible' then 1 else 2 end, x.set_by = 'office' desc, x.set_at desc;
comment on view serviceminder_job_proposals is
  'Which ServiceMinder proposal was sold on which booked job: sold, possible (the office chooses) or not this job, and who said so (koala: worked out by every update; office: kept). Owner and office only. Read only.';
revoke all on table serviceminder_job_proposals from public, anon, authenticated;
grant select on table serviceminder_job_proposals to authenticated;

-- -----------------------------------------------------------------------------
-- A job's sold proposals: those linked as sold, their bundled proposals and their change orders
-- (bundled with those, and so on), never a pair the office said is not this job. in_total: only what
-- the customer accepted is sold. A change order or a bundled proposal counts once it has its own
-- accepted date (and what it hangs on counts): one not accepted yet, declined, or an alternative the
-- customer did not choose (ServiceMinder bundles proposals so the customer can choose) is listed, not
-- counted, and is not on the crew's scope. A proposal's price is never counted on two jobs, also when
-- ServiceMinder bundles it (or makes it a change order) after it was sold: one sold on a job of its
-- own is counted there only (never followed from another job's sold proposal); one that goes with
-- sold proposals of two jobs (bundled with one, a change order of the other) is listed on both,
-- counted on neither (shared), until the office chooses (serviceminder_job_choice moves it). A bundled
-- proposal or a change order ServiceMinder no longer has (gone) is not followed. For the two views
-- below only (no signed-in user reads it).
-- -----------------------------------------------------------------------------
create or replace view serviceminder_job_sold_base as
with recursive s(job_id, proposal_id, root_id, role, depth, in_total) as (
  -- A sold one counts while ServiceMinder has it, accepted or still open (an office's choice the
  -- customer declined, or one deleted in ServiceMinder, is listed, not counted).
  select l.job_id, l.proposal_id, l.proposal_id, 'sold'::text, 0, serviceminder_sale_counts(p.gone_at, p.accepted_on, p.is_open)
    from serviceminder_job_links l
    join serviceminder_proposals p on p.id = l.proposal_id
   where l.state = 'sold'
  union all
  select s.job_id, p.id, s.root_id,
         case when p.change_order_for = s.proposal_id then 'change_order' else 'bundled' end, s.depth + 1,
         s.in_total and p.accepted_on is not null
    from s
    join serviceminder_proposals p on p.change_order_for = s.proposal_id or p.bundle_with = s.proposal_id
   where s.depth < 4 and p.id <> s.proposal_id
     -- One ServiceMinder no longer has (deleted there) goes with nothing.
     and p.gone_at is null
     and not exists (select 1 from serviceminder_job_links x where x.job_id = s.job_id and x.proposal_id = p.id and x.state = 'not_this_job')
     -- Sold on a job of its own (another one): counted there, not followed from here.
     and not exists (select 1 from serviceminder_job_links x where x.proposal_id = p.id and x.state = 'sold' and x.job_id <> s.job_id)
), d as (
  select distinct on (s.job_id, s.proposal_id)
         s.job_id, s.proposal_id, s.root_id, s.role, s.in_total
    from s
   order by s.job_id, s.proposal_id, s.depth, s.in_total desc
), c as (
  -- On more than one job: only ever as a bundled proposal or a change order (a sold one is not followed).
  select d.*, count(*) over (partition by d.proposal_id) > 1 as shared from d
)
select c.job_id, c.proposal_id, c.root_id, c.role, c.in_total and not c.shared as in_total, c.shared
  from c;
comment on view serviceminder_job_sold_base is
  'Each job''s sold proposals: linked as sold, their bundled proposals and change orders (in_total: counted only once accepted; one not accepted yet, declined or not chosen is listed, not counted). Never counted on two jobs: one sold on a job of its own is counted there only; one that goes with sold proposals of two jobs is listed on both, counted on neither (shared) until the office chooses. For serviceminder_job_sold and crew_serviceminder_scope_view only.';
revoke all on table serviceminder_job_sold_base from public, anon, authenticated;

create or replace view serviceminder_job_sold with (security_barrier = true) as
select b.job_id, b.proposal_id, b.root_id, b.role, b.in_total,
       p.total, p.lines_read, p.title, p.service_name, p.status, p.accepted_on, b.shared
  from serviceminder_job_sold_base b
  join serviceminder_proposals p on p.id = b.proposal_id
 where has_role('owner', 'office');
comment on view serviceminder_job_sold is
  'Each booked job''s sold ServiceMinder proposals with their totals (in_total: counted in the sold price; shared: it goes with sold proposals of two jobs, counted on neither until the office chooses). Owner and office only. Read only.';
revoke all on table serviceminder_job_sold from anon, authenticated;
grant select on table serviceminder_job_sold to authenticated;

create or replace view crew_serviceminder_scope_view with (security_barrier = true) as
select b.job_id, b.proposal_id,
       case b.role when 'sold' then 0 when 'bundled' then 1 else 2 end as sort,
       l.line_no,
       serviceminder_crew_text(l.part_name) as part,
       l.quantity,
       serviceminder_crew_text(l.description) as description
  from serviceminder_job_sold_base b
  join jobs j on j.id = b.job_id
  join serviceminder_proposal_lines l on l.proposal_id = b.proposal_id
 where b.in_total and l.counted
   -- A line that takes money off (a rebate, a discount) is never scope, whatever the office chose for
   -- its part: "shown" brings back only that part's lines of work.
   and coalesce(l.line_total, 0) >= 0 and coalesce(l.unit_price, 0) >= 0
   and not coalesce((select h.hidden from appointment_hidden_parts h
                      where lower(regexp_replace(btrim(h.name), '\s+', ' ', 'g')) = lower(regexp_replace(btrim(coalesce(l.part_name, '')), '\s+', ' ', 'g'))
                      limit 1),
                    coalesce(l.part_name, '') ~* '(rebate|sales|discount|fee|deposit|tax|credit|financ|payment)')
   and (serviceminder_crew_text(l.part_name) is not null or serviceminder_crew_text(l.description) is not null)
   and (has_role('owner', 'office')
        or (is_crew_job(j.id) and (j.scheduled_start is not null or j.status <> 'scheduled')));
comment on view crew_serviceminder_scope_view is
  'The scope sold in ServiceMinder as a crew reads it: each line''s part, quantity and description, no price, no total, no link; hidden lines (rebates, Sales, money lines, the office''s choices) and options not chosen left out, and never a line that takes money off. A crew reads its own jobs (as on crew_booked_job_view); owner and office every job. Read only.';
revoke all on table crew_serviceminder_scope_view from anon, authenticated;
grant select on table crew_serviceminder_scope_view to authenticated;

-- -----------------------------------------------------------------------------
-- How Koala links a proposal to a booked job by itself (see the header), in days:
--   stale_days: a proposal accepted more than this long before the job's first booked day is only
--               ever a possible one (a repeat customer's earlier work), never sold by itself (90);
--   late_days:  a proposal accepted up to this long after the job's first booked day is still the
--               job's (signed on the install day and entered in ServiceMinder later) (3).
-- The owner can change them in app_settings serviceminder.proposal_links ({"stale_days": 90,
-- "late_days": 3}); anything else there is ignored.
-- -----------------------------------------------------------------------------
create or replace function serviceminder_link_days(p_key text) returns int
language sql stable set search_path = public as $$
  select coalesce(
    (select case when jsonb_typeof(s.value -> p_key) = 'number' and (s.value ->> p_key)::numeric between 0 and 3650
                 then floor((s.value ->> p_key)::numeric)::int end
       from app_settings s where s.key = 'serviceminder.proposal_links'),
    case p_key when 'stale_days' then 90 when 'late_days' then 3 end)
$$;
comment on function serviceminder_link_days(text) is
  'How Koala links proposals by itself, in days (app_settings serviceminder.proposal_links): stale_days (90) and late_days (3).';
revoke all on function serviceminder_link_days(text) from public, anon, authenticated;
grant execute on function serviceminder_link_days(text) to service_role;

-- Whether a proposal's house is one of the job's bookings of that customer: true (at least one is
-- that house), null (cannot tell: an address missing), false (none is).
create or replace function serviceminder_job_house(p_job uuid, p_contact text, p_street text, p_street2 text, p_zip text) returns boolean
language sql stable set search_path = public as $$
  select case when bool_or(booking_same_house(p_street, p_street2, p_zip, a.street, a.street2, a.zip)) then true
              when bool_or(booking_same_house(p_street, p_street2, p_zip, a.street, a.street2, a.zip) is null) then null
              else false end
    from job_bookings b join appointments a on a.id = b.appointment_id
   where b.job_id = p_job and btrim(a.external_contact_id) = p_contact
$$;
comment on function serviceminder_job_house(uuid, text, text, text, text) is
  'True when the address is the house of one of the job''s bookings of that ServiceMinder customer, null when it cannot be told, false when it is none of them.';
revoke all on function serviceminder_job_house(uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function serviceminder_job_house(uuid, text, text, text, text) to service_role;

-- The bookings a job holds (still booked, or any once the crew started the job), its install's first
-- booking first: one of a service quotes go on, then by day. A link made on the job is kept on the
-- first (serviceminder_job_booking; null for a job that holds none, one ServiceMinder cancelled); the
-- office's "not this job" on each of them.
create or replace function serviceminder_job_bookings(p_job uuid) returns table (booking_id uuid, n bigint)
language sql stable set search_path = public as $$
  select a.id, row_number() over (order by booking_takes_quote(a.service) desc, a.starts_at, a.created_at, a.id)
    from job_bookings b join appointments a on a.id = b.appointment_id join jobs j on j.id = b.job_id
   where b.job_id = p_job and (j.started_at is not null or booking_is_active(a))
$$;
comment on function serviceminder_job_bookings(uuid) is
  'The bookings a job holds (still booked, or any once started), numbered from its install''s first booking (a service quotes go on, then by day).';
revoke all on function serviceminder_job_bookings(uuid) from public, anon, authenticated;
grant execute on function serviceminder_job_bookings(uuid) to service_role;

create or replace function serviceminder_job_booking(p_job uuid) returns uuid
language sql stable set search_path = public as $$
  select b.booking_id from serviceminder_job_bookings(p_job) b order by b.n limit 1
$$;
comment on function serviceminder_job_booking(uuid) is
  'The booking a link made on the job is kept on: its install''s first booking still booked (or any once started). Null when it holds none.';
revoke all on function serviceminder_job_booking(uuid) from public, anon, authenticated;
grant execute on function serviceminder_job_booking(uuid) to service_role;

-- The ServiceMinder customer's booked jobs a proposal goes on by itself (see the header), with each
-- one's first booked day: scheduled, in progress or completed, holding a booking of the customer of a
-- service quotes go on (still booked, or any once the job is started: an air sealing day whose
-- retrofit ServiceMinder cancelled takes none).
create or replace function serviceminder_customer_jobs(p_contact text)
returns table (job_id uuid, first_day date)
language sql stable set search_path = public as $$
  select j.id, coalesce(booked_job_first_day(j.id), min((a.starts_at at time zone business_time_zone())::date))
    from jobs j
    join job_bookings b on b.job_id = j.id
    join appointments a on a.id = b.appointment_id
   where j.status in ('scheduled', 'in_progress', 'completed')
     and split_part(a.source, '.', 1) = 'serviceminder'
     and btrim(a.external_contact_id) = p_contact
   group by j.id
  having bool_or(booking_takes_quote(a.service) and (j.started_at is not null or booking_is_active(a)))
$$;
comment on function serviceminder_customer_jobs(text) is
  'The ServiceMinder customer''s booked jobs a proposal goes on by itself (holding a booking of an install, a retrofit, insulation), each with its first booked day.';
revoke all on function serviceminder_customer_jobs(text) from public, anon, authenticated;
grant execute on function serviceminder_customer_jobs(text) to service_role;

-- The installs of the customer's booked jobs a proposal goes on by itself, the Koala's unit of a sale:
-- a job of one install is one; a job made of two installs (booked jobs made them one) is two, each its
-- own bookings (serviceminder_booking_installs). Each with its first booked day, and its first booking
-- (a service quotes go on first, then by day: a link made for the install is kept on it). Only installs
-- holding a booking of a service quotes go on (still booked, or any once the job is started).
create or replace function serviceminder_customer_installs(p_contact text)
returns table (job_id uuid, install_id uuid, first_day date, booking_id uuid)
language sql stable set search_path = public as $$
  select x.job_id, x.install_id, min(x.day) filter (where x.held),
         (array_agg(x.id order by booking_takes_quote(x.service) desc, x.starts_at, x.created_at, x.id) filter (where x.held))[1]
    from (select j.id as job_id, a.id, a.service, a.starts_at, a.created_at,
                 (a.starts_at at time zone business_time_zone())::date as day,
                 j.started_at is not null or booking_is_active(a) as held,
                 serviceminder_install(j.id, j.merged_job_ids, m.install_id) as install_id
            from jobs j
            join job_bookings b on b.job_id = j.id
            join appointments a on a.id = b.appointment_id
            left join serviceminder_booking_installs m on m.booking_id = a.id
           where j.status in ('scheduled', 'in_progress', 'completed')
             and split_part(a.source, '.', 1) = 'serviceminder'
             and btrim(a.external_contact_id) = p_contact) x
   group by x.job_id, x.install_id
  having bool_or(booking_takes_quote(x.service) and x.held)
$$;
comment on function serviceminder_customer_installs(text) is
  'The installs of the ServiceMinder customer''s booked jobs a proposal goes on by itself (a job made of two: each install), each with its first booked day and its first booking.';
revoke all on function serviceminder_customer_installs(text) from public, anon, authenticated;
grant execute on function serviceminder_customer_installs(text) to service_role;

-- The bookings a job holds (still booked, or any once started), each with its install, numbered from
-- its install's first booking (a service quotes go on first, then by day): what the office's choice on
-- a job made of two is kept on.
create or replace function serviceminder_job_installs(p_job uuid) returns table (booking_id uuid, install_id uuid, n bigint)
language sql stable set search_path = public as $$
  select x.id, x.install_id,
         row_number() over (partition by x.install_id order by booking_takes_quote(x.service) desc, x.starts_at, x.created_at, x.id)
    from (select a.id, a.service, a.starts_at, a.created_at, serviceminder_install(j.id, j.merged_job_ids, m.install_id) as install_id
            from job_bookings b join appointments a on a.id = b.appointment_id join jobs j on j.id = b.job_id
            left join serviceminder_booking_installs m on m.booking_id = a.id
           where b.job_id = p_job and (j.started_at is not null or booking_is_active(a))) x
$$;
comment on function serviceminder_job_installs(uuid) is
  'The bookings a job holds, each with its install, numbered from the install''s first booking.';
revoke all on function serviceminder_job_installs(uuid) from public, anon, authenticated;
grant execute on function serviceminder_job_installs(uuid) to service_role;

-- Has the install p_install of job p_job a sale that counts (serviceminder_sale_counts)?
create or replace function serviceminder_install_sold(p_job uuid, p_install uuid) returns boolean
language sql stable set search_path = public as $$
  select exists (select 1 from serviceminder_job_links x join serviceminder_proposals p on p.id = x.proposal_id
                  where x.job_id = p_job and x.install_id = p_install and x.state = 'sold'
                    and serviceminder_sale_counts(p.gone_at, p.accepted_on, p.is_open))
$$;
comment on function serviceminder_install_sold(uuid, uuid) is 'Whether an install of a job has a sale that counts.';
revoke all on function serviceminder_install_sold(uuid, uuid) from public, anon, authenticated;
grant execute on function serviceminder_install_sold(uuid, uuid) to service_role;

-- Notes the install of each booking on a job that has none yet (serviceminder_booking_installs), for
-- the given ServiceMinder contacts (null: all): the job's, for a job of one install; on a job made of
-- two, the install of its nearest booking in days. Writes serviceminder_booking_installs only.
create or replace function serviceminder_installs_note(p_contacts text[]) returns void
language sql set search_path = public as $$
  insert into serviceminder_booking_installs (booking_id, install_id)
  select a.id,
         case when cardinality(j.merged_job_ids) = 0 then j.id
              else coalesce((select m.install_id
                               from job_bookings ob join appointments oa on oa.id = ob.appointment_id
                               join serviceminder_booking_installs m on m.booking_id = oa.id
                              where ob.job_id = j.id
                              order by abs((oa.starts_at at time zone business_time_zone())::date - (a.starts_at at time zone business_time_zone())::date),
                                       oa.starts_at, oa.id
                              limit 1), j.id) end
    from job_bookings b join jobs j on j.id = b.job_id join appointments a on a.id = b.appointment_id
   where not exists (select 1 from serviceminder_booking_installs m where m.booking_id = a.id)
     and (p_contacts is null or btrim(a.external_contact_id) = any (p_contacts))
  on conflict (booking_id) do nothing
$$;
comment on function serviceminder_installs_note(text[]) is
  'Notes which install each booking on a job is of, for those that have none yet (a job made of two: the install of its nearest booking).';
revoke all on function serviceminder_installs_note(text[]) from public, anon, authenticated;
grant execute on function serviceminder_installs_note(text[]) to service_role;

-- May the customer's booked job p_job (one of serviceminder_customer_jobs) be the install booked again
-- for a link that waits (its booking cancelled, or moved to another house or customer, with no booking
-- of its install left where it was) and was set at p_since? At the link's house (p_street, p_street2,
-- p_zip), and every booking it holds booked in ServiceMinder after the link was set (the sale made, or
-- the office's choice). An install booked before that is another install, with its own proposal.
drop function if exists serviceminder_link_may_take(uuid, text, uuid, text, text, text);
create or replace function serviceminder_link_may_take(p_job uuid, p_contact text, p_since timestamptz,
                                                       p_street text, p_street2 text, p_zip text) returns boolean
language sql stable set search_path = public as $$
  select not exists (select 1 from serviceminder_job_bookings(p_job) x join appointments a on a.id = x.booking_id
                      where a.created_at <= p_since)
     and serviceminder_job_house(p_job, p_contact, p_street, p_street2, p_zip) is distinct from false
$$;
comment on function serviceminder_link_may_take(uuid, text, timestamptz, text, text, text) is
  'True when the customer''s booked job may be the install booked again for a link that waits: at the link''s house, every booking of it booked after the link was set.';
revoke all on function serviceminder_link_may_take(uuid, text, timestamptz, text, text, text) from public, anon, authenticated;
grant execute on function serviceminder_link_may_take(uuid, text, timestamptz, text, text, text) to service_role;

-- The customer's proposals that could be a job's (its first booked day p_day): accepted, not a change
-- order or bundled into another, accepted on or before the day (or up to late_days after), not sold
-- on a job, not one the office said is not this job (on any of its installs), not at another house,
-- and one ServiceMinder still has (not gone). Each with whether it is fresh (accepted within
-- stale_days of the day), on or before the day, and at the job's house. A sale waiting on a cancelled
-- install's booking (no job holds it) leaves its proposal a candidate (Koala never sells it by itself:
-- serviceminder_link_pick), but never against Koala's own sale of an install booked before that one,
-- nor against one accepted after that install's day (and late_days): that one is newer, the job's own.
-- On a day split off an install the office chose for, never a proposal the office passed over there.
-- p_asked: proposals Koala asked about for the install (its possible links), candidates whatever their
-- dates say now (ServiceMinder moved the install), as long as each still could be its own.
-- p_kept: Koala's own sale on the job's booking p_kept_booking, a candidate whatever its dates and its
-- house say now (so they were when Koala sold it; the house is the booking's: serviceminder_job_links),
-- unless the office refused it on that install.
drop function if exists serviceminder_link_candidates(uuid, text, date);
drop function if exists serviceminder_link_candidates(uuid, text, date, bigint, uuid);
create or replace function serviceminder_link_candidates(p_job uuid, p_contact text, p_day date, p_kept bigint default null, p_kept_booking uuid default null,
                                                         p_asked bigint[] default '{}')
returns table (proposal_id bigint, accepted_on date, fresh boolean, by_day boolean, same_house boolean)
language sql stable set search_path = public as $$
  select p.id, p.accepted_on,
         p.id is not distinct from p_kept or p.accepted_on > p_day - serviceminder_link_days('stale_days'),
         p.id is not distinct from p_kept or p.accepted_on <= p_day,
         p.id is not distinct from p_kept or serviceminder_job_house(p_job, p_contact, p.street, p.street2, p.zip) is true
    from serviceminder_proposals p
   where btrim(p.contact_id) = p_contact
     and p.change_order_for is null and p.bundle_with is null
     and p.accepted_on is not null and p.gone_at is null
     and case when p.id is not distinct from p_kept
              then not exists (select 1 from serviceminder_proposal_links x
                                where x.booking_id = p_kept_booking and x.proposal_id = p.id and x.state = 'not_this_job')
              else serviceminder_job_house(p_job, p_contact, p.street, p.street2, p.zip) is distinct from false
                   and (p.accepted_on <= p_day + serviceminder_link_days('late_days') or p.id = any (coalesce(p_asked, '{}')))
                   and not exists (
                     select 1 from serviceminder_proposal_links x
                      where x.proposal_id = p.id and x.state = 'sold'
                        and (exists (select 1 from serviceminder_job_links y where y.booking_id = x.booking_id and y.proposal_id = p.id)
                             or (p_kept is not null
                                 and (not serviceminder_link_may_take(p_job, p_contact, x.set_at, x.street, x.street2, x.zip)
                                      or (select k.accepted_on from serviceminder_proposals k where k.id = p_kept)
                                         > (select (xa.starts_at at time zone business_time_zone())::date from appointments xa where xa.id = x.booking_id)
                                           + serviceminder_link_days('late_days')))))
                   and not exists (select 1 from serviceminder_job_links x where x.proposal_id = p.id and x.job_id = p_job and x.state = 'not_this_job')
                   -- On a day split off an install the office chose for (another job of the same install,
                   -- booking_same_install), never a proposal the office passed over there: one Koala had as
                   -- it is when the office chose, that could have been that install's.
                   and not exists (
                     select 1
                       from serviceminder_job_links o
                       join job_bookings ob on ob.job_id = o.job_id join appointments oa on oa.id = ob.appointment_id join jobs oj on oj.id = o.job_id,
                            job_bookings tb join appointments ta on ta.id = tb.appointment_id join jobs tj on tj.id = tb.job_id
                      where o.state = 'sold' and o.set_by = 'office' and o.job_id <> p_job and tb.job_id = p_job
                        and (oj.started_at is not null or booking_is_active(oa)) and (tj.started_at is not null or booking_is_active(ta))
                        and booking_same_install(oa, ta)
                        and p.updated_at <= o.set_at
                        and p.accepted_on <= coalesce(booked_job_first_day(o.job_id), p_day) + serviceminder_link_days('late_days'))
         end
$$;
comment on function serviceminder_link_candidates(uuid, text, date, bigint, uuid, bigint[]) is
  'The ServiceMinder customer''s accepted proposals that could be the booked job''s (first booked day p_day): not sold on a job, not at another house, not refused by the office for this job, not gone from ServiceMinder; those Koala asked about (p_asked) and Koala''s own sale p_kept on its booking, whatever their dates.';
revoke all on function serviceminder_link_candidates(uuid, text, date, bigint, uuid, bigint[]) from public, anon, authenticated;
grant execute on function serviceminder_link_candidates(uuid, text, date, bigint, uuid, bigint[]) to service_role;

-- Of an install's candidates (p_proposals; the install is p_installs[p_i] of job p_jobs[p_i], and
-- p_days the first booked day of each of the customer's installs, in that order), each one written on
-- or before the first day of an earlier install of the customer (the k-th) that has no sale, and
-- accepted after that day, too late to be its candidate (late_days) but within stale_days of it: it
-- may be that install's, signed there on paper and entered in ServiceMinder later. With that earlier
-- install (at the proposal's house, not refused by the office on its job). Koala sells none of them by
-- itself on the later install: possible on both, the office chooses.
drop function if exists serviceminder_link_earlier(uuid[], date[], int, text, bigint[]);
create or replace function serviceminder_link_earlier(p_jobs uuid[], p_installs uuid[], p_days date[], p_i int, p_contact text, p_proposals bigint[])
returns table (k int, proposal_id bigint)
language sql stable set search_path = public as $$
  select e, p.id
    from unnest(p_proposals) c(x)
    join serviceminder_proposals p on p.id = c.x
    cross join generate_subscripts(p_jobs, 1) e
   where e < p_i
     and p.proposal_date <= p_days[e]
     and p.accepted_on > p_days[e] + serviceminder_link_days('late_days')
     and p.accepted_on <= p_days[e] + serviceminder_link_days('stale_days')
     and not serviceminder_install_sold(p_jobs[e], p_installs[e])
     and not exists (select 1 from serviceminder_job_links l where l.job_id = p_jobs[e] and l.proposal_id = p.id and l.state = 'not_this_job')
     and serviceminder_job_house(p_jobs[e], p_contact, p.street, p.street2, p.zip) is distinct from false
$$;
comment on function serviceminder_link_earlier(uuid[], uuid[], date[], int, text, bigint[]) is
  'Of an install''s candidates, those written before an earlier install of the customer with no sale and accepted after it (a paper signature entered later): possible on both, never sold by Koala by itself. With that earlier install (its number).';
revoke all on function serviceminder_link_earlier(uuid[], uuid[], date[], int, text, bigint[]) from public, anon, authenticated;
grant execute on function serviceminder_link_earlier(uuid[], uuid[], date[], int, text, bigint[]) to service_role;

-- What Koala says by itself of the customer's install p_installs[p_i] (of job p_jobs[p_i], first
-- booked day p_days[p_i]; the customer's installs a proposal goes on, by first day): the one proposal
-- sold on it (sold, or null), and its candidates (at the job's house when one is), each possible when
-- none is sold. A proposal is sold only when every candidate is fresh and exactly one is left (on or
-- before the day when one is), it is not one written before an earlier install of the customer that
-- has no sale and accepted only after it (serviceminder_link_earlier), no sale of it waits on a
-- cancelled install's booking (that is the office's word, or Koala's, for the install booked again),
-- and no more of the customer's newer proposals (not gone, not sold anywhere, not refused on the job,
-- not at another house: accepted since, by the day + late_days, or written since and still open) than
-- the customer has other installs still without a sale. The one rule makes and keeps a sale: Koala's
-- own sale p_kept (on its booking p_kept_booking) stays while this still says it, its own dates set
-- aside; a proposal only written since (still open: a quote for the customer's next project, written
-- on site or after) never takes it away, it only stops a new sale. So a newer proposal accepted in
-- time, or an older one that reaches the customer later, makes both possible, in whatever order the
-- updates saw them; a moved install, a later accepted date or a new open quote changes nothing.
drop function if exists serviceminder_link_pick(uuid[], date[], int, text, bigint, uuid);
drop function if exists serviceminder_link_pick(uuid[], uuid[], date[], int, text, bigint, uuid);
create or replace function serviceminder_link_pick(p_jobs uuid[], p_installs uuid[], p_days date[], p_i int, p_contact text,
                                                   p_kept bigint default null, p_kept_booking uuid default null, p_asked bigint[] default '{}',
                                                   out sold bigint, out candidates bigint[])
language plpgsql stable set search_path = public as $$
declare
  v_job uuid := p_jobs[p_i];
  v_day date := p_days[p_i];
  v_fresh bigint[];
  v_pool bigint[];
begin
  with c as (select * from serviceminder_link_candidates(v_job, p_contact, v_day, p_kept, p_kept_booking, p_asked)),
       h as (select * from c where c.same_house or not exists (select 1 from c x where x.same_house))
  select coalesce(array_agg(h.proposal_id order by h.accepted_on desc, h.proposal_id desc), '{}'),
         coalesce(array_agg(h.proposal_id order by h.accepted_on desc, h.proposal_id desc) filter (where h.fresh), '{}'),
         coalesce(array_agg(h.proposal_id order by h.accepted_on desc, h.proposal_id desc) filter (where h.fresh and h.by_day), '{}')
    into candidates, v_fresh, v_pool
    from h;
  -- An older one among them (a repeat customer's earlier work, this job's main proposal beside a
  -- newer add-on, a long wait), or none: never sold by itself.
  if cardinality(v_fresh) = 0 or cardinality(v_fresh) <> cardinality(candidates) then return; end if;
  if cardinality(v_pool) = 0 then v_pool := v_fresh; end if;
  if cardinality(v_pool) <> 1 then return; end if;
  if p_kept is null and exists (select 1 from serviceminder_link_earlier(p_jobs, p_installs, p_days, p_i, p_contact, v_pool)) then return; end if;
  -- A sale of it waits on a cancelled install's booking: the install booked again takes it
  -- (serviceminder_relink), else the office says; never Koala's pick by itself.
  if p_kept is null and exists (select 1 from serviceminder_proposal_links x where x.proposal_id = v_pool[1] and x.state = 'sold') then return; end if;
  if (select count(*) from serviceminder_proposals o, serviceminder_proposals p
       where p.id = v_pool[1] and btrim(o.contact_id) = p_contact and o.id <> p.id
         and o.change_order_for is null and o.bundle_with is null and o.gone_at is null
         and not exists (select 1 from serviceminder_proposal_links x where x.proposal_id = o.id and x.state = 'sold')
         and not exists (select 1 from serviceminder_job_links x where x.proposal_id = o.id and x.job_id = v_job and x.state = 'not_this_job')
         and serviceminder_job_house(v_job, p_contact, o.street, o.street2, o.zip) is distinct from false
         and ((p_kept is null and o.accepted_on is null and o.is_open and o.proposal_date > p.accepted_on and o.proposal_date <= v_day + serviceminder_link_days('late_days'))
              or (o.accepted_on > p.accepted_on and o.accepted_on <= v_day + serviceminder_link_days('late_days'))))
     > (select count(*) from generate_subscripts(p_jobs, 1) k
         where k <> p_i and not serviceminder_install_sold(p_jobs[k], p_installs[k])) then
    return;
  end if;
  sold := v_pool[1];
end $$;
comment on function serviceminder_link_pick(uuid[], uuid[], date[], int, text, bigint, uuid, bigint[]) is
  'What Koala says by itself of a customer''s install: the one proposal sold on it, or none (each candidate possible, those it asked about before among them, whatever their dates); the same rule keeps Koala''s own sale (p_kept), its dates set aside, and a quote only written since never takes it away.';
revoke all on function serviceminder_link_pick(uuid[], uuid[], date[], int, text, bigint, uuid, bigint[]) from public, anon, authenticated;
grant execute on function serviceminder_link_pick(uuid[], uuid[], date[], int, text, bigint, uuid, bigint[]) to service_role;

-- -----------------------------------------------------------------------------
-- Koala's own links, worked out again (see the header): for the given ServiceMinder contacts, or all
-- (null). The office's choices stay as they are and count first. Koala works install by install: a job
-- of one install is one; a job made of two installs is two, each with its own bookings
-- (serviceminder_booking_installs), each worked out as a job of its own would be.
--   0. A booking Koala has not seen yet is noted with its install (serviceminder_installs_note).
--   1. Koala's possible links go: they are worked out afresh below.
--   2. A link whose booking no job holds where it was (ServiceMinder cancelled it, or moved it to
--      another customer or another house: serviceminder_job_links) goes to the first booking still
--      there of its own install (a service quotes go on first, then by day), at the link's house, of the
--      proposal's customer: the rest of a multi-day install, the install's booking booked again in the
--      same week (on the same job), or its booking left on another job when booked jobs split one off.
--      Never another install's day: on a job made of two, each install is its own bookings, and a day
--      the office split off (Split) is an install of its own. Then each booking on a job of one install
--      is noted as of that job's install.
--   3. One still with no place waits on its booking (on no job) for the install booked again: the one
--      booked job of the customer at its house all of whose bookings were booked after the link was set
--      (the sale made, or the office's choice), with no sale of the office's
--      (serviceminder_link_may_take), whatever its service is called and whichever ServiceMinder
--      showed first. The customer's other install, booked before that, keeps its own. A "not this job"
--      goes there as it is. A sale goes there only when nothing there is new to it: every other
--      proposal that could be that job's, and Koala's pick there, is one the link was made over (Koala
--      had it as it is when the link was made, and it could have been the cancelled install's: accepted
--      by its day, or up to late_days after); Koala's pick there gives way to it. Else, or with two such
--      jobs, or two cancelled installs' sales for one job, it waits, and its proposal is possible on the
--      customer's installs still to choose (never sold by Koala by itself: serviceminder_link_pick). An
--      office's sale that went there (carried_from) is checked so at every update: once something
--      there is new to it, it is let go and Koala asks there (Koala's own is checked in step 4).
--   4. Each of Koala's sales on an install, the newest accepted first (an older one then sees a newer
--      one kept as sold), stays while serviceminder_link_pick would still sell it there, its own dates
--      and house set aside. One that no longer fits is let go: the proposal is free for step 5.
--   5. Then each of the customer's installs without a sale that counts, by its first booked day, takes
--      what serviceminder_link_pick says: the one sold, else each candidate possible (and possible on
--      the earlier install it may be, serviceminder_link_earlier), kept on the install's first booking.
--      An install whose only sales no longer count (the office's choice declined, or deleted in
--      ServiceMinder) has its candidates possible beside them: the office chooses again.
-- Takes the proposals lock, then the booked jobs lock (as the booking functions take it: none of them
-- takes the proposals lock), so a job is not merged or split while it is read. Writes
-- serviceminder_proposal_links and serviceminder_booking_installs only.
-- -----------------------------------------------------------------------------
drop function if exists serviceminder_install_of(uuid, appointments);
create or replace function serviceminder_relink(p_contacts text[] default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_contacts text[];
  v_c text;
  v_jobs uuid[];
  v_installs uuid[];
  v_days date[];
  v_bookings uuid[];
  v_asked jsonb;
  v_pick record;
  k record;
  i int;
  v_sold int := 0;
  v_possible int := 0;
begin
  perform pg_advisory_xact_lock(hashtext('koala.serviceminder_proposals'));
  if schedule_follows_serviceminder() then
    perform pg_advisory_xact_lock(hashtext('koala.booked_jobs'));
  end if;
  -- All: the customers with both a proposal and a booking on a job (no other has a link to make).
  v_contacts := coalesce(
    (select array_agg(distinct btrim(c)) from unnest(p_contacts) c where nullif(btrim(c), '') is not null),
    case when p_contacts is null then
      (select array_agg(distinct x.c)
         from (select btrim(a.external_contact_id) as c
                 from job_bookings b join appointments a on a.id = b.appointment_id
                where split_part(a.source, '.', 1) = 'serviceminder' and nullif(btrim(a.external_contact_id), '') is not null) x
        where exists (select 1 from serviceminder_proposals p where btrim(p.contact_id) = x.c)) end,
    '{}');

  -- 0. Each booking's install, for a booking Koala has not seen yet.
  perform serviceminder_installs_note(case when p_contacts is null then null else v_contacts end);

  -- 1. Koala's possible links are worked out afresh (what each install was asked about is kept in mind:
  --    step 5 asks about it again while it still could be the install's, whatever its dates say now).
  select coalesce(jsonb_agg(jsonb_build_object('job', x.job_id, 'install', x.install_id, 'proposal', x.proposal_id)), '[]')
    into v_asked
    from serviceminder_job_links x join serviceminder_proposals p on p.id = x.proposal_id
   where x.state = 'possible' and x.set_by = 'koala'
     and (p_contacts is null or btrim(p.contact_id) = any (v_contacts));
  delete from serviceminder_proposal_links l
   using serviceminder_proposals p
   where p.id = l.proposal_id and l.set_by = 'koala' and l.state = 'possible'
     and (p_contacts is null or btrim(p.contact_id) = any (v_contacts));

  -- 2. A link with no place goes to its own install's first booking still there.
  for k in
    with l as materialized (
      select l.booking_id, l.proposal_id, l.state, l.street, l.street2, l.zip, btrim(p.contact_id) as contact
        from serviceminder_proposal_links l
        join serviceminder_proposals p on p.id = l.proposal_id
       where l.state <> 'possible'
         and (p_contacts is null or btrim(p.contact_id) = any (v_contacts))
         and not exists (select 1 from serviceminder_job_links x where x.booking_id = l.booking_id and x.proposal_id = l.proposal_id))
    select distinct on (l.booking_id, l.proposal_id) l.booking_id, l.proposal_id, l.state, s.id as to_booking
      from l
      join appointments a on a.id = l.booking_id
      join serviceminder_booking_installs am on am.booking_id = a.id
      left join job_bookings ab on ab.appointment_id = a.id
      left join jobs aj on aj.id = ab.job_id
      join serviceminder_booking_installs sm on sm.install_id = am.install_id and sm.booking_id <> a.id
      join appointments s on s.id = sm.booking_id
      join job_bookings sb on sb.appointment_id = s.id
      join jobs sj on sj.id = sb.job_id
     where (sj.started_at is not null or booking_is_active(s))
       and btrim(s.external_contact_id) = l.contact
       and split_part(s.source, '.', 1) = split_part(a.source, '.', 1)
       and booking_takes_quote(s.service)
       and booking_same_house(l.street, l.street2, l.zip, s.street, s.street2, s.zip) is distinct from false
       -- (Never across the office's Split, before an update noted the day split off as its own install.)
       and not (sb.job_id = any (coalesce(aj.kept_apart_from, '{}')))
     order by l.booking_id, l.proposal_id, s.starts_at, s.created_at, s.id
  loop
    continue when not exists (select 1 from serviceminder_proposal_links o where o.booking_id = k.booking_id and o.proposal_id = k.proposal_id);
    if exists (select 1 from serviceminder_proposal_links o where o.booking_id = k.to_booking and o.proposal_id = k.proposal_id) then
      -- The office's "not this job" is on each booking of the install: the one left behind says no more.
      delete from serviceminder_proposal_links
       where booking_id = k.booking_id and proposal_id = k.proposal_id and k.state = 'not_this_job'
         and exists (select 1 from serviceminder_proposal_links o where o.booking_id = k.to_booking and o.proposal_id = k.proposal_id and o.state = 'not_this_job');
      continue;
    end if;
    update serviceminder_proposal_links set booking_id = k.to_booking where booking_id = k.booking_id and proposal_id = k.proposal_id;
  end loop;
  --    Each booking on a job of one install is of that job's install (a day the office split off is an
  --    install of its own from now on; two jobs made one keep what each booking was).
  update serviceminder_booking_installs m set install_id = b.job_id
    from job_bookings b join jobs j on j.id = b.job_id join appointments a on a.id = b.appointment_id
   where m.booking_id = b.appointment_id and cardinality(j.merged_job_ids) = 0 and m.install_id <> b.job_id
     and (p_contacts is null or btrim(a.external_contact_id) = any (v_contacts));

  -- 3. The install booked again. An office's sale Koala put there stays while nothing there is new to
  --    it, as when it went there; else Koala asks there (it goes, and step 5 lists it as possible).
  delete from serviceminder_proposal_links l
   using serviceminder_job_links x, serviceminder_proposals p, appointments cf
   where x.booking_id = l.booking_id and x.proposal_id = l.proposal_id
     and p.id = l.proposal_id and cf.id = l.carried_from
     and l.state = 'sold' and l.set_by = 'office'
     and (p_contacts is null or btrim(p.contact_id) = any (v_contacts))
     and exists (select 1 from serviceminder_link_candidates(x.job_id, btrim(p.contact_id), coalesce(booked_job_first_day(x.job_id), booking_today())) c
                   join serviceminder_proposals q on q.id = c.proposal_id
                  where c.proposal_id <> l.proposal_id
                    and not (q.updated_at <= l.set_at
                             and q.accepted_on <= (cf.starts_at at time zone business_time_zone())::date + serviceminder_link_days('late_days')));
  --    One still with no place goes there, when Koala can tell (as things are before any of them moves).
  for k in
    with l as materialized (
      -- (Only one with a booking of its customer booked after it was set can go anywhere.)
      select l.*, btrim(p.contact_id) as contact, a.starts_at
        from serviceminder_proposal_links l
        join serviceminder_proposals p on p.id = l.proposal_id
        join appointments a on a.id = l.booking_id
       where l.state <> 'possible'
         and (p_contacts is null or btrim(p.contact_id) = any (v_contacts))
         and not exists (select 1 from serviceminder_job_links x where x.booking_id = l.booking_id and x.proposal_id = l.proposal_id)
         and exists (select 1 from appointments s join job_bookings sb on sb.appointment_id = s.id
                      where btrim(s.external_contact_id) = btrim(p.contact_id) and s.created_at > l.set_at
                        and split_part(s.source, '.', 1) = split_part(a.source, '.', 1))
    ), r as (
      select l.booking_id, l.proposal_id, l.state, l.set_at, l.contact,
             (l.starts_at at time zone business_time_zone())::date + serviceminder_link_days('late_days') as by_day,
             (select array_agg(c.job_id) from serviceminder_customer_jobs(l.contact) c
               where serviceminder_link_may_take(c.job_id, l.contact, l.set_at, l.street, l.street2, l.zip)
                 and not exists (select 1 from serviceminder_job_links o where o.job_id = c.job_id and o.state = 'sold' and o.set_by = 'office')) as jobs
        from l
    ), t as (
      select r.*, r.jobs[1] as job_id from r where cardinality(r.jobs) = 1
    )
    select t.booking_id, t.proposal_id, t.state, t.job_id, serviceminder_job_booking(t.job_id) as to_booking
      from t
     where t.state = 'not_this_job'
        or (-- One cancelled install's sales for the job (two installs' would be a guess).
            (select count(distinct u.booking_id) from t u where u.job_id = t.job_id and u.state = 'sold') = 1
            -- Still a sale: accepted, still in ServiceMinder, not refused on that job.
            and exists (select 1 from serviceminder_proposals q where q.id = t.proposal_id and q.accepted_on is not null and q.gone_at is null)
            and not exists (select 1 from serviceminder_job_links x where x.job_id = t.job_id and x.proposal_id = t.proposal_id and x.state = 'not_this_job')
            -- Nothing there new to it: Koala's pick ...
            and not exists (select 1 from serviceminder_job_links x join serviceminder_proposals q on q.id = x.proposal_id
                             where x.job_id = t.job_id and x.state = 'sold'
                               and not (q.updated_at <= t.set_at and q.accepted_on <= t.by_day))
            -- ... or another proposal that could be that job's.
            and not exists (select 1 from serviceminder_link_candidates(t.job_id, t.contact, coalesce(booked_job_first_day(t.job_id), booking_today())) c
                              join serviceminder_proposals q on q.id = c.proposal_id
                             where c.proposal_id <> t.proposal_id
                               and not (q.updated_at <= t.set_at and q.accepted_on <= t.by_day)))
  loop
    continue when k.to_booking is null
               or not exists (select 1 from serviceminder_proposal_links o where o.booking_id = k.booking_id and o.proposal_id = k.proposal_id);
    -- Koala's pick there gives way to a sale; Koala's own link of the proposal there (a sale of the one
    -- the office said is not this install's) to the office's word.
    if k.state = 'sold' then
      delete from serviceminder_proposal_links l
       using serviceminder_job_links x
       where x.job_id = k.job_id and x.state = 'sold' and x.set_by = 'koala'
         and l.booking_id = x.booking_id and l.proposal_id = x.proposal_id;
    end if;
    delete from serviceminder_proposal_links where booking_id = k.to_booking and proposal_id = k.proposal_id and set_by = 'koala';
    if exists (select 1 from serviceminder_proposal_links o where o.booking_id = k.to_booking and o.proposal_id = k.proposal_id) then
      -- The same word is there already (a "not this job" said on each booking of the cancelled install).
      delete from serviceminder_proposal_links
       where booking_id = k.booking_id and proposal_id = k.proposal_id and k.state = 'not_this_job'
         and exists (select 1 from serviceminder_proposal_links o where o.booking_id = k.to_booking and o.proposal_id = k.proposal_id and o.state = 'not_this_job');
      continue;
    end if;
    update serviceminder_proposal_links
       set booking_id = k.to_booking,
           carried_from = case when state = 'sold' and set_by = 'office' then k.booking_id else carried_from end
     where booking_id = k.booking_id and proposal_id = k.proposal_id;
  end loop;

  -- 4. Koala's sales on an install, the newest accepted first: each stays while serviceminder_link_pick
  --    would still sell it there. (For given contacts: their proposals', and those on their jobs.)
  for k in
    select l.booking_id, l.proposal_id, btrim(p.contact_id) as contact, x.job_id, x.install_id
      from serviceminder_proposal_links l
      join serviceminder_proposals p on p.id = l.proposal_id
      join serviceminder_job_links x on x.booking_id = l.booking_id and x.proposal_id = l.proposal_id
     where l.set_by = 'koala' and l.state = 'sold'
       and (p_contacts is null
            or btrim(p.contact_id) = any (v_contacts)
            or exists (select 1 from job_bookings b join appointments a on a.id = b.appointment_id
                        where b.job_id = x.job_id and btrim(a.external_contact_id) = any (v_contacts)))
     order by p.accepted_on desc nulls last, p.id desc
  loop
    select coalesce(array_agg(c.job_id order by c.first_day, c.job_id, c.install_id), '{}'),
           coalesce(array_agg(c.install_id order by c.first_day, c.job_id, c.install_id), '{}'),
           coalesce(array_agg(c.first_day order by c.first_day, c.job_id, c.install_id), '{}')
      into v_jobs, v_installs, v_days
      from serviceminder_customer_installs(k.contact) c;
    i := (select u.n::int from unnest(v_jobs, v_installs) with ordinality u(j, s, n) where u.j = k.job_id and u.s = k.install_id);
    if i is not null
       and (select x.sold from serviceminder_link_pick(v_jobs, v_installs, v_days, i, k.contact, k.proposal_id, k.booking_id) x)
           is not distinct from k.proposal_id then
      v_sold := v_sold + 1;
    else
      delete from serviceminder_proposal_links where booking_id = k.booking_id and proposal_id = k.proposal_id;
    end if;
  end loop;

  -- 5. Each of the customer's installs still without a sale that counts, by its first booked day, takes
  --    what the rule says, on the install's first booking.
  foreach v_c in array v_contacts loop
    select coalesce(array_agg(c.job_id order by c.first_day, c.job_id, c.install_id), '{}'),
           coalesce(array_agg(c.install_id order by c.first_day, c.job_id, c.install_id), '{}'),
           coalesce(array_agg(c.first_day order by c.first_day, c.job_id, c.install_id), '{}'),
           coalesce(array_agg(c.booking_id order by c.first_day, c.job_id, c.install_id), '{}')
      into v_jobs, v_installs, v_days, v_bookings
      from serviceminder_customer_installs(v_c) c;
    continue when cardinality(v_jobs) = 0;
    for i in 1 .. cardinality(v_jobs) loop
      continue when v_bookings[i] is null or serviceminder_install_sold(v_jobs[i], v_installs[i]);
      select * into v_pick
        from serviceminder_link_pick(v_jobs, v_installs, v_days, i, v_c, null, null,
                                     array(select (e->>'proposal')::bigint from jsonb_array_elements(v_asked) e
                                            where (e->>'job')::uuid = v_jobs[i] and (e->>'install')::uuid = v_installs[i]));
      -- Those that may be an earlier install's instead (written before it, accepted after it):
      -- possible on that install too.
      insert into serviceminder_proposal_links (booking_id, proposal_id, state, set_by)
      select v_bookings[x.k], x.proposal_id, 'possible', 'koala'
        from serviceminder_link_earlier(v_jobs, v_installs, v_days, i, v_c, v_pick.candidates) x
       where v_bookings[x.k] is not null
      on conflict (booking_id, proposal_id) do nothing;
      -- (An install whose sale no longer counts, the office's choice declined or deleted in
      -- ServiceMinder, is the office's to choose again: each candidate possible beside it.)
      if v_pick.sold is not null
         and not exists (select 1 from serviceminder_job_links x where x.job_id = v_jobs[i] and x.install_id = v_installs[i] and x.state = 'sold') then
        insert into serviceminder_proposal_links (booking_id, proposal_id, state, set_by)
        values (v_bookings[i], v_pick.sold, 'sold', 'koala')
        on conflict (booking_id, proposal_id) do nothing;
        v_sold := v_sold + 1;
      else
        insert into serviceminder_proposal_links (booking_id, proposal_id, state, set_by)
        select v_bookings[i], x, 'possible', 'koala' from unnest(v_pick.candidates) x
        on conflict (booking_id, proposal_id) do nothing;
        v_possible := v_possible + cardinality(v_pick.candidates);
      end if;
    end loop;
  end loop;
  return jsonb_build_object('linked', v_sold, 'possible', v_possible);
end $$;
comment on function serviceminder_relink(text[]) is
  'Works out Koala''s own links of sold proposals to booked installs again for the given ServiceMinder contacts (null: all), keeping the office''s choices, moving a link whose booking was cancelled or moved to its own install''s booking still there, or to the install booked again when Koala can tell, and keeping each of Koala''s sales the rule still makes. Writes serviceminder_proposal_links and serviceminder_booking_installs only.';
revoke all on function serviceminder_relink(text[]) from public, anon, authenticated;
grant execute on function serviceminder_relink(text[]) to service_role;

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
--            not open any more), relink: false (another part follows; the last one relinks),
--            details_refused: [ids] (the update asked for their details and ServiceMinder refused:
--            remembered, so the app asks again at most once a day, after every other proposal),
--            full_read_since: time (this update read every list whole, a full read, and started
--            then: a proposal it did not list that it would have, is gone: ServiceMinder no longer
--            has it), window_from: date (the first day that full read asked for: changed or accepted
--            on or after it; else 180 days back)}
-- A proposal new to Koala is added; one whose fields or lines differ is changed (its lines
-- replaced); the rest are unchanged (seen again). One listed is not gone; one whose lines are read
-- has nothing refused. A complete full read lists every open proposal and every one changed or
-- accepted in its window: one Koala has that it did not list, open or accepted after window_from
-- (or without its lines, its details refused), ServiceMinder deleted: gone. A gone proposal is no
-- candidate, never a newer proposal that holds a job back, no kept link, not counted with another,
-- and not on the Estimates list; listed again, it is back. The total must be the service line, the lines in it and the tax: anything
-- else is refused. A line keeps no cost. Then Koala's links are recomputed. Audited with counts only
-- (the result also names the proposals found gone, for the update's own words). Never writes
-- quotes, appointments, jobs or bookings.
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
  end if;
  -- A complete full read (it started at v_since) lists every open proposal and every one changed or
  -- accepted since window_from. One Koala has that it did not list, and that it would have (open as
  -- Koala has it, or accepted after window_from, a day's margin for ServiceMinder's clock), or one
  -- Koala lacks the lines of whose details ServiceMinder refused: ServiceMinder no longer has it
  -- (deleted there). Gone: not asked for again, and out of the links and lists (unless listed again).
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

  if coalesce((v_meta->>'relink')::boolean, true) then
    v_links := serviceminder_relink(null);
  end if;
  v_counts := jsonb_build_object('listed', jsonb_array_length(p_proposals), 'added', v_added, 'changed', v_changed,
                                 'unchanged', v_unchanged, 'lines_read', v_lines_read, 'no_longer_open', v_closed,
                                 'details_refused', v_refused, 'gone', v_gone) || v_links;
  -- Counts only: never a customer, a price or a link.
  perform log_event('serviceminder.proposals', 'serviceminder_proposals', 'serviceminder', v_counts);
  return v_counts || jsonb_build_object('gone_ids', v_gone_ids);
end $$;
comment on function serviceminder_proposals_apply(uuid, jsonb, jsonb) is
  'Saves the proposals an automatic update read (only the update holding the lock): adds, changes, keeps; lines without any cost; then recomputes Koala''s links to booked jobs. Audited with counts only. Server only.';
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
  v_from timestamptz;
  v_key timestamptz;
begin
  if p_result is null or jsonb_typeof(p_result) <> 'object' or v_status is null or v_status not in ('ok', 'partial', 'failed')
     or coalesce(p_result->>'mode', '') not in ('full', 'changes') then
    raise exception 'the result must say ok, partial or failed, and full or changes' using errcode = '22023';
  end if;
  begin
    v_complete := coalesce((p_result->>'complete')::boolean, false);
    v_full := coalesce((p_result->>'full')::boolean, false);
    v_from := (p_result->>'changes_from')::timestamptz;
    v_key := (p_result->>'key_saved_at')::timestamptz;
  exception when data_exception then
    raise exception 'bad result: %', sqlerrm using errcode = '22023';
  end;
  if not serviceminder_proposals_run_holds(p_run) then
    return false;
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
    'linked', (v_counts->>'linked')::int, 'possible', (v_counts->>'possible')::int, 'error_kind', p_result->>'error_kind'));
  return true;
end $$;
comment on function serviceminder_proposals_finish(uuid, jsonb) is
  'Records a read of the ServiceMinder proposals (only the update holding the lock): status, counts, error in plain words; a complete read moves where the next read of changes starts. Audited with counts only. Server only.';
revoke all on function serviceminder_proposals_finish(uuid, jsonb) from public, anon, authenticated;
grant execute on function serviceminder_proposals_finish(uuid, jsonb) to service_role;

-- -----------------------------------------------------------------------------
-- The owner's and the office's choice on a booked job: this proposal was sold on it (one of the
-- possible ones, or another of the customer's), or not this job. Kept by every update. Only a
-- proposal of a ServiceMinder customer the job has a booking of, on a job that holds a booking still
-- booked (or that the crew started; else errcode 55000: nothing is booked to choose for).
--   * Sold: kept on the install it is about: the proposal's own sale on the job (the office confirms
--     it, where it is); else the install of the booking the office names (p_booking, any day of it
--     the job holds); else the install Koala asked about (its possible link); else the job's one
--     install. On a job made of two installs, the office says which (refused when nothing says it:
--     Koala never guesses it). Kept on that install's first booking, as every link of an install is.
--     When that install's only sale is Koala's pick, the office's choice takes its place, and the pick
--     is free for the customer's other installs; beside any other sale it is added. A proposal is sold on one job only: one already sold on another job (as its sold
--     proposal, or bundled with it or a change order of it) is refused with that job's day (errcode
--     23505), unless p_move: then it is taken off that job (its sold link deleted; a bundled one or a
--     change order marked not that job's) and the move is audited on both jobs. A sale of it that
--     rests on a booking ServiceMinder cancelled gives way.
--   * Not this job: on every booking the job holds (so it holds for each part of the job, also when
--     the office later splits it); a link of the proposal there (Koala's sale, a possible one) becomes
--     the office's "not this job".
-- Koala's own links are worked out again. Audited.
-- -----------------------------------------------------------------------------
drop function if exists serviceminder_job_choice(uuid, bigint, text, boolean);
create or replace function serviceminder_job_choice(p_job uuid, p_proposal bigint, p_state text, p_move boolean default false,
                                                    p_booking uuid default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_contact text;
  v_from uuid[] := '{}';
  v_booking uuid;
  v_install uuid;
  v_only record;
  o record;
begin
  if not has_role('owner', 'office') then
    raise exception 'only the owner or the office chooses a job''s proposal' using errcode = '42501';
  end if;
  if p_state is null or p_state not in ('sold', 'not_this_job') then
    raise exception 'sold or not this job?' using errcode = '22023';
  end if;
  select btrim(p.contact_id) into v_contact from serviceminder_proposals p where p.id = p_proposal;
  if v_contact is null or not exists (select 1 from jobs j where j.id = p_job) then
    raise exception 'no such job or proposal' using errcode = 'P0002';
  end if;
  if not exists (select 1 from job_bookings b join appointments a on a.id = b.appointment_id
                  where b.job_id = p_job and split_part(a.source, '.', 1) = 'serviceminder' and btrim(a.external_contact_id) = v_contact) then
    raise exception 'that proposal is for another ServiceMinder customer than this job''s booking' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtext('koala.serviceminder_proposals'));
  if schedule_follows_serviceminder() then
    perform pg_advisory_xact_lock(hashtext('koala.booked_jobs'));
  end if;
  if serviceminder_job_booking(p_job) is null then
    raise exception 'this job has no booking still booked in ServiceMinder' using errcode = '55000';
  end if;
  if p_booking is not null and not exists (select 1 from serviceminder_job_bookings(p_job) b where b.booking_id = p_booking) then
    raise exception 'that install is not one this job holds' using errcode = '22023';
  end if;
  perform serviceminder_installs_note(array[v_contact]);
  -- The install the choice is about: the proposal's own sale on this job (the office confirms it,
  -- where it is); else the install of the day the office named; else the install Koala asked about
  -- (its possible link); else the job's one install.
  select l.booking_id, l.install_id into v_booking, v_install
    from serviceminder_job_links l
   where l.job_id = p_job and l.proposal_id = p_proposal and l.state = 'sold'
   order by l.set_at desc
   limit 1;
  v_install := coalesce(v_install,
                        (select b.install_id from serviceminder_job_installs(p_job) b where b.booking_id = p_booking),
                        (select l.install_id from serviceminder_job_links l
                          where l.job_id = p_job and l.proposal_id = p_proposal and l.state = 'possible'
                          order by l.set_at desc limit 1),
                        (select min(b.install_id::text)::uuid from serviceminder_job_installs(p_job) b
                          having count(distinct b.install_id) = 1));
  if p_state = 'sold' and v_install is null then
    raise exception 'this job is two installs made one: say which install the proposal is for' using errcode = '22023';
  end if;
  if p_state = 'sold' then
    -- Sold (or counted with a sold one) on another job: moved only when asked.
    for o in
      select distinct on (b.job_id) b.job_id, b.role
        from serviceminder_job_sold_base b
       where b.proposal_id = p_proposal and b.job_id <> p_job
       order by b.job_id, (b.role = 'sold') desc
    loop
      if not coalesce(p_move, false) then
        raise exception 'that proposal is already sold on another job (the job of %): move it to this job?',
          coalesce(to_char(coalesce(booked_job_first_day(o.job_id), (select j.scheduled_start from jobs j where j.id = o.job_id)), 'Dy, FMMon FMDD'), 'no booked day')
          using errcode = '23505', detail = o.job_id::text;
      end if;
      if o.role = 'sold' then
        delete from serviceminder_proposal_links l
         using serviceminder_job_links x
         where x.job_id = o.job_id and x.proposal_id = p_proposal and x.state = 'sold'
           and l.booking_id = x.booking_id and l.proposal_id = p_proposal;
      else
        insert into serviceminder_proposal_links (booking_id, proposal_id, state, set_by, set_by_profile, set_at)
        select b.booking_id, p_proposal, 'not_this_job', 'office', auth.uid(), now() from serviceminder_job_bookings(o.job_id) b
        on conflict (booking_id, proposal_id) do update
           set state = 'not_this_job', set_by = 'office', set_by_profile = excluded.set_by_profile, set_at = excluded.set_at,
               street = excluded.street, street2 = excluded.street2, zip = excluded.zip;
      end if;
      perform log_event('serviceminder.proposal_moved', 'jobs', o.job_id::text, jsonb_build_object('proposal_id', p_proposal, 'to_job', p_job));
      v_from := v_from || o.job_id;
    end loop;
    -- A sale of it resting on a booking no job holds (ServiceMinder cancelled it): this choice is the
    -- office's word on it now.
    delete from serviceminder_proposal_links l
     where l.proposal_id = p_proposal and l.state = 'sold'
       and not exists (select 1 from serviceminder_job_links x where x.booking_id = l.booking_id and x.proposal_id = p_proposal);
    -- Koala's pick as the install's only sale: this choice takes its place when it could have been
    -- Koala's pick there (not accepted after the install's first day and late_days: the office says
    -- Koala picked the wrong one). One accepted later (an add-on, a change) is added beside it.
    if not exists (select 1 from serviceminder_job_links x where x.job_id = p_job and x.proposal_id = p_proposal and x.state = 'sold')
       and (select count(*) from serviceminder_job_links x where x.job_id = p_job and x.state = 'sold' and x.install_id = v_install) = 1
       and not coalesce((select q.accepted_on from serviceminder_proposals q where q.id = p_proposal)
                          > (select min((a.starts_at at time zone business_time_zone())::date)
                               from serviceminder_job_installs(p_job) b join appointments a on a.id = b.booking_id
                              where b.install_id = v_install) + serviceminder_link_days('late_days'), false) then
      select x.booking_id, x.proposal_id, x.set_by into v_only
        from serviceminder_job_links x where x.job_id = p_job and x.state = 'sold' and x.install_id = v_install;
      -- (Or the office's choice for a cancelled install that Koala put on this one: Koala's word, too.)
      if v_only.set_by = 'koala'
         or exists (select 1 from serviceminder_proposal_links c
                     where c.booking_id = v_only.booking_id and c.proposal_id = v_only.proposal_id and c.carried_from is not null) then
        delete from serviceminder_proposal_links where booking_id = v_only.booking_id and proposal_id = v_only.proposal_id;
      end if;
    end if;
    -- Kept on the install's first booking (every link of an install sits on it).
    v_booking := coalesce(v_booking, (select b.booking_id from serviceminder_job_installs(p_job) b where b.install_id = v_install and b.n = 1));
    -- The office's word now: no "not this job" of it stays on the job.
    delete from serviceminder_proposal_links l
     using serviceminder_job_links x
     where x.job_id = p_job and x.proposal_id = p_proposal and x.state = 'not_this_job' and x.booking_id <> v_booking
       and l.booking_id = x.booking_id and l.proposal_id = p_proposal;
    insert into serviceminder_proposal_links (booking_id, proposal_id, state, set_by, set_by_profile, set_at)
    values (v_booking, p_proposal, 'sold', 'office', auth.uid(), now())
    on conflict (booking_id, proposal_id) do update
       set state = 'sold', set_by = 'office', set_by_profile = excluded.set_by_profile, set_at = excluded.set_at,
           street = excluded.street, street2 = excluded.street2, zip = excluded.zip, carried_from = null;
  else
    insert into serviceminder_proposal_links (booking_id, proposal_id, state, set_by, set_by_profile, set_at)
    select b.booking_id, p_proposal, 'not_this_job', 'office', auth.uid(), now() from serviceminder_job_bookings(p_job) b
    on conflict (booking_id, proposal_id) do update
       set state = 'not_this_job', set_by = 'office', set_by_profile = excluded.set_by_profile, set_at = excluded.set_at,
           street = excluded.street, street2 = excluded.street2, zip = excluded.zip;
  end if;
  perform serviceminder_relink(array[v_contact]);
  perform log_event(case when p_state = 'sold' then 'serviceminder.proposal_chosen' else 'serviceminder.proposal_not_this_job' end,
                    'jobs', p_job::text,
                    jsonb_build_object('proposal_id', p_proposal) || case when cardinality(v_from) > 0 then jsonb_build_object('moved_from', to_jsonb(v_from)) else '{}' end);
  return jsonb_build_object('job_id', p_job, 'proposal_id', p_proposal, 'state', p_state, 'moved_from', to_jsonb(v_from));
end $$;
comment on function serviceminder_job_choice(uuid, bigint, text, boolean, uuid) is
  'The owner''s or the office''s choice: this ServiceMinder proposal was sold on this booked job (sold), or not (not_this_job), kept on the install it is about (p_booking: which install, on a job made of two). On an install whose only sale is Koala''s pick, a sale takes its place. A proposal sold on another job is refused (23505) unless p_move moves it (audited on both jobs). Kept by every update; Koala''s own links are worked out again. Audited.';
revoke all on function serviceminder_job_choice(uuid, bigint, text, boolean, uuid) from public, anon;
grant execute on function serviceminder_job_choice(uuid, bigint, text, boolean, uuid) to authenticated;

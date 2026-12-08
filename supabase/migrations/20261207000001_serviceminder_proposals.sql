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
--   * serviceminder_job_proposals: which proposal was sold on which booked job, and who said so. A
--     proposal is sold on one job at most (a unique index): its price is never counted twice.
--     Koala links a proposal by itself (set_by koala) only through this rule, never a guess
--     (serviceminder_relink), for each customer's booked jobs in date order:
--       - the job is a booked job (scheduled, in progress or completed) with a booking of the
--         proposal's ServiceMinder contact of a service quotes go on (booking_takes_quote: an
--         install, a retrofit, insulation; not a return trip or an air sealing day on its own);
--       - a candidate is accepted (AcceptedDate) on or before the job's first booked day, or up to
--         late_days (3) after it (signed on the install day, entered later); is not a change order
--         or a proposal bundled into another; is not sold on another job; is not at another house
--         than the booking's (booking_same_house; unknown is no objection); and ServiceMinder still
--         has it (not gone);
--       - it is sold on the job only when every candidate left is fresh (accepted within stale_days
--         (90) of the first day; at the job's house when one is) and exactly one of them is left
--         (on or before the day when one is), and no newer proposal of the customer may be the
--         job's own (one written since, still open, or one accepted since), unless the customer has
--         as many other booked jobs still waiting for theirs. Else each candidate is possible, fresh
--         or older (two accepted, not bundled, one of them older: the older one may be this job's
--         main proposal and the newer an add-on, or the older one a repeat customer's earlier work;
--         Koala never guesses), and the owner or the office chooses (one tap). So is one written
--         before an earlier install of the customer that has no sale and accepted only after it (a
--         paper signature entered later): possible on both jobs;
--       - Koala's own sold link stays at each update while it still fits its job (still accepted, at
--         its house, not refused by the office, not gone, and nothing newer that may be the job's
--         own), however long before the job's first day it was accepted and whatever ServiceMinder's
--         accepted date says now: stale_days and late_days are for making a link, not for keeping
--         one, so ServiceMinder moving an install months out keeps its sold proposal, a proposal
--         accepted again after its install stays on it, and nothing moves a proposal to the
--         customer's other install by itself. One kept when two jobs became one (merged_at) stays
--         beside the job's other sold proposals, on the same terms, while the job holds a booking of
--         its own install (booking_ids); when those leave the job (the office's Split, a second
--         crew's day split off on Complete, cancelled), the sale goes with them.
--     The owner's and the office's own choices (set_by office: this one, or not this job) are
--     kept: an update recomputes only Koala's own links. Moving a proposal sold on another job is
--     their choice only, asked first (serviceminder_job_choice p_move).
--     A job's sold proposals are the linked ones, their bundled proposals and their change orders
--     (serviceminder_job_sold_base); only those accepted count: a change order or a bundled proposal
--     not accepted yet, declined, or an alternative the customer did not choose is listed, not
--     counted, and not on the crew's scope. Never counted on two jobs: one sold on a job of its own
--     stays counted there when ServiceMinder later bundles it with another job's; one that goes with
--     sales of two jobs is listed on both, counted on neither, until the office chooses.
--   * serviceminder_job_sold: those, with each one's total, for the owner and the office (the Jobs
--     list's sold price, the job page's "Sold in ServiceMinder").
--   * crew_serviceminder_scope_view: what a crew reads of it: each sold line's part, quantity and
--     description, words through the price strippers (appointment_crew_text, and any amount with
--     cents), never a price, a total, a link or a customer detail; the lines hidden from crews left
--     out (appointment_hidden_parts, the office's choice for each part; a part never chosen about:
--     rebates, Sales and other money lines hidden, and so is any line that takes money off); an
--     option the customer did not choose left out. Only the jobs the crew reads on its phone.
--   * serviceminder_proposal_sync: the proposals' own status (the last read, how it went in plain
--     words, counts, where the next read of changes starts) and their own lock (an update takes it
--     while it holds the appointments' lock, records its appointments, then reads the proposals:
--     serviceminder_proposals_claim / _release). Owner and office read it.
--   * serviceminder_proposals_apply(run, proposals, meta): the only way proposals are written:
--     the server (service role), for the update that holds the lock. Audited with counts only.
--   * serviceminder_proposals_finish(run, result): records the read, for that update only, and
--     frees the proposals' lock.
--   * serviceminder_job_choice: the owner's and the office's choice on a job (audited).
--   * jobs_serviceminder_proposals_follow (before a job is removed: two jobs of one install made
--     one): the removed job's proposal links go to the job that takes its bookings; every sale of the
--     two stays on the one job, each as who made it (Koala's own kept from the merge, merged_at, with
--     its own install's bookings), and the office's "not this job" about one half no longer hides what
--     the other half had sold (audited).
--   * Details ServiceMinder refuses are remembered on the proposal (details_refusals,
--     details_refused_at: the app asks again at most once a day). One that a complete full read no
--     longer lists, and would have (open, or accepted in its window, or its details refused), is gone
--     (gone_at: deleted in ServiceMinder): not asked for again, no candidate, no newer proposal, no
--     kept link, not counted with another, not on the Estimates list, unless ServiceMinder lists it
--     again.
--
-- Additive and idempotent: new tables, views and functions, and one trigger on jobs that writes
-- serviceminder_job_proposals only. No existing table, view or function changes, and nothing here
-- writes quotes, appointments, jobs or job_bookings, so main's code and the automatic updates' code
-- work the same with this applied. Running it twice changes nothing.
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

create table if not exists serviceminder_job_proposals (
  job_id         uuid not null references jobs(id) on delete cascade,
  proposal_id    bigint not null references serviceminder_proposals(id) on delete cascade,
  state          text not null check (state in ('sold', 'possible', 'not_this_job')),
  set_by         text not null check (set_by in ('koala', 'office')),
  set_by_profile uuid references profiles(id) on delete set null,
  set_at         timestamptz not null default now(),
  primary key (job_id, proposal_id),
  constraint serviceminder_job_proposals_possible_by_koala check (state <> 'possible' or set_by = 'koala'),
  constraint serviceminder_job_proposals_not_by_office check (state <> 'not_this_job' or set_by = 'office')
);
comment on table serviceminder_job_proposals is
  'Which ServiceMinder proposal was sold on which booked job: sold, possible (Koala could not tell: the office chooses) or not this job (the office''s). set_by koala: recomputed by every update (serviceminder_relink); office: kept. Owner and office read it.';
-- Koala's own sold link kept when two booked jobs became one (serviceminder_job_proposals_follow_job):
-- the one job holds both installs' sales, so each stays beside the other and beside the office's
-- (serviceminder_relink step 1), and still drops when it no longer fits (declined, another house,
-- refused by the office). It stays Koala's: nobody chose it. It goes with the bookings of its own
-- install (booking_ids) when they leave the job, and is an ordinary link again once the job holds
-- only those.
alter table serviceminder_job_proposals add column if not exists merged_at timestamptz;
comment on column serviceminder_job_proposals.merged_at is
  'Koala''s own sold link kept when two booked jobs became one: it stays beside the job''s other sold proposals while it still fits. Null for any other link.';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'serviceminder_job_proposals_merged_koala_sold') then
    alter table serviceminder_job_proposals add constraint serviceminder_job_proposals_merged_koala_sold
      check (merged_at is null or (set_by = 'koala' and state = 'sold'));
  end if;
end $$;
-- The bookings of the install Koala sold a proposal on (its own sold links only): the job's bookings
-- when the update made or last kept the link; for one kept from a merge (merged_at), those of its own
-- half, kept as they were. When the job no longer holds any of them (the office split them off, a
-- second crew's day went to a job of its own on Complete, ServiceMinder cancelled them), the sale goes
-- with them (serviceminder_relink step 1).
alter table serviceminder_job_proposals add column if not exists booking_ids uuid[];
comment on column serviceminder_job_proposals.booking_ids is
  'Koala''s own sold link: the bookings (appointment ids) of the install it was sold on. One kept from a merge goes with them when they leave the job. Null for any other link.';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'serviceminder_job_proposals_bookings_koala_sold') then
    alter table serviceminder_job_proposals add constraint serviceminder_job_proposals_bookings_koala_sold
      check (booking_ids is null or (set_by = 'koala' and state = 'sold'));
  end if;
end $$;
create index if not exists serviceminder_job_proposals_proposal_idx on serviceminder_job_proposals (proposal_id);
-- A proposal is sold on one job at most: its price is never counted twice (serviceminder_job_choice
-- moves it from another job only when the owner or the office asks).
create unique index if not exists serviceminder_job_proposals_one_sold on serviceminder_job_proposals (proposal_id) where state = 'sold';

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
alter table serviceminder_job_proposals enable row level security;
alter table serviceminder_proposal_sync enable row level security;
revoke all on table serviceminder_proposals, serviceminder_proposal_lines, serviceminder_proposal_urls,
                    serviceminder_job_proposals, serviceminder_proposal_sync from anon;
revoke insert, update, delete, truncate, references, trigger
    on table serviceminder_proposals, serviceminder_proposal_lines, serviceminder_proposal_urls,
             serviceminder_job_proposals, serviceminder_proposal_sync from authenticated;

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
drop policy if exists serviceminder_job_proposals_read on serviceminder_job_proposals;
create policy serviceminder_job_proposals_read on serviceminder_job_proposals for select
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
  select l.job_id, l.proposal_id, l.proposal_id, 'sold'::text, 0, true
    from serviceminder_job_proposals l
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
     and not exists (select 1 from serviceminder_job_proposals x where x.job_id = s.job_id and x.proposal_id = p.id and x.state = 'not_this_job')
     -- Sold on a job of its own (another one): counted there, not followed from here.
     and not exists (select 1 from serviceminder_job_proposals x where x.proposal_id = p.id and x.state = 'sold' and x.job_id <> s.job_id)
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
   and not coalesce((select h.hidden from appointment_hidden_parts h
                      where lower(regexp_replace(btrim(h.name), '\s+', ' ', 'g')) = lower(regexp_replace(btrim(coalesce(l.part_name, '')), '\s+', ' ', 'g'))
                      limit 1),
                    coalesce(l.part_name, '') ~* '(rebate|sales|discount|fee|deposit|tax|credit|financ|payment)'
                    or coalesce(l.line_total, 0) < 0)
   and (serviceminder_crew_text(l.part_name) is not null or serviceminder_crew_text(l.description) is not null)
   and (has_role('owner', 'office')
        or (is_crew_job(j.id) and (j.scheduled_start is not null or j.status <> 'scheduled')));
comment on view crew_serviceminder_scope_view is
  'The scope sold in ServiceMinder as a crew reads it: each line''s part, quantity and description, no price, no total, no link; hidden lines (rebates, Sales, money lines, the office''s choices) and options not chosen left out. A crew reads its own jobs (as on crew_booked_job_view); owner and office every job. Read only.';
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

-- The customer's proposals that could be a job's: accepted, not a change order or bundled into
-- another, accepted on or before the job's first booked day (or up to late_days after), not sold on
-- any job, not one the office said is not this job, not at another house, and one ServiceMinder still
-- has (not gone). Each with whether it is fresh (accepted within stale_days of the day), on or before
-- the day, and at the job's house.
create or replace function serviceminder_link_candidates(p_job uuid, p_contact text, p_day date)
returns table (proposal_id bigint, accepted_on date, fresh boolean, by_day boolean, same_house boolean)
language sql stable set search_path = public as $$
  select p.id, p.accepted_on,
         p.accepted_on > p_day - serviceminder_link_days('stale_days'),
         p.accepted_on <= p_day,
         serviceminder_job_house(p_job, p_contact, p.street, p.street2, p.zip) is true
    from serviceminder_proposals p
   where btrim(p.contact_id) = p_contact
     and p.change_order_for is null and p.bundle_with is null
     and p.accepted_on is not null and p.accepted_on <= p_day + serviceminder_link_days('late_days')
     and p.gone_at is null
     and not exists (select 1 from serviceminder_job_proposals x where x.proposal_id = p.id and x.state = 'sold')
     and not exists (select 1 from serviceminder_job_proposals x where x.proposal_id = p.id and x.job_id = p_job and x.state = 'not_this_job')
     and serviceminder_job_house(p_job, p_contact, p.street, p.street2, p.zip) is distinct from false
$$;
comment on function serviceminder_link_candidates(uuid, text, date) is
  'The ServiceMinder customer''s accepted proposals that could be the booked job''s (first booked day p_day): not sold anywhere, not at another house, not refused by the office for this job, not gone from ServiceMinder.';
revoke all on function serviceminder_link_candidates(uuid, text, date) from public, anon, authenticated;
grant execute on function serviceminder_link_candidates(uuid, text, date) to service_role;

-- Whether Koala may say by itself that the proposal was sold on the job (its first booked day p_day;
-- p_jobs: the customer's booked jobs a sold proposal goes on). The office has not chosen for the job
-- (unless p_merged: a link Koala kept when two booked jobs became one stays beside the job's other
-- sold proposals); when Koala makes the link (p_keep false), the proposal is one of its candidates
-- and fresh (not accepted more than stale_days before the day); a link Koala already made (p_keep
-- true) stays while the proposal is still accepted, at the job's house, not refused by the office and
-- not gone, however long before the day it was accepted and whatever ServiceMinder's accepted date
-- says now (accepted again after an edit, a paper signature entered later: late_days is for making a
-- link, as stale_days is); and no more of the customer's proposals (not gone) were written (still
-- open) or accepted since it, for this house, than the customer has other booked jobs still without a
-- sold proposal to be theirs. Else the newer one may be this job's own (an open one not accepted yet,
-- or one accepted since): Koala says possible and the office chooses.
-- (Its first versions had no p_keep, then no p_merged: gone, so a call with five or six arguments is
-- this one.)
do $$ begin
  if to_regprocedure('serviceminder_link_sold_fits(uuid, text, bigint, date, uuid[])') is not null then
    drop function serviceminder_link_sold_fits(uuid, text, bigint, date, uuid[]);
  end if;
  if to_regprocedure('serviceminder_link_sold_fits(uuid, text, bigint, date, uuid[], boolean)') is not null then
    drop function serviceminder_link_sold_fits(uuid, text, bigint, date, uuid[], boolean);
  end if;
end $$;
create or replace function serviceminder_link_sold_fits(p_job uuid, p_contact text, p_proposal bigint, p_day date, p_jobs uuid[],
                                                        p_keep boolean default false, p_merged boolean default false) returns boolean
language sql stable set search_path = public as $$
  select (coalesce(p_merged, false) or not exists (select 1 from serviceminder_job_proposals x where x.job_id = p_job and x.state = 'sold'))
     and (exists (select 1 from serviceminder_link_candidates(p_job, p_contact, p_day) c where c.proposal_id = p_proposal and c.fresh)
          or (coalesce(p_keep, false) and exists (
                select 1 from serviceminder_proposals p
                 where p.id = p_proposal and btrim(p.contact_id) = p_contact
                   and p.accepted_on is not null and p.gone_at is null
                   and p.change_order_for is null and p.bundle_with is null
                   and not exists (select 1 from serviceminder_job_proposals x where x.proposal_id = p.id and x.state = 'sold')
                   and not exists (select 1 from serviceminder_job_proposals x where x.proposal_id = p.id and x.job_id = p_job and x.state = 'not_this_job')
                   and serviceminder_job_house(p_job, p_contact, p.street, p.street2, p.zip) is distinct from false)))
     and (select count(*) from serviceminder_proposals o, serviceminder_proposals p
           where p.id = p_proposal and btrim(o.contact_id) = p_contact and o.id <> p.id
             and o.change_order_for is null and o.bundle_with is null and o.gone_at is null
             and not exists (select 1 from serviceminder_job_proposals x where x.proposal_id = o.id and x.state = 'sold')
             and not exists (select 1 from serviceminder_job_proposals x where x.proposal_id = o.id and x.job_id = p_job and x.state = 'not_this_job')
             and serviceminder_job_house(p_job, p_contact, o.street, o.street2, o.zip) is distinct from false
             and ((o.accepted_on is null and o.is_open and o.proposal_date > p.accepted_on and o.proposal_date <= p_day + serviceminder_link_days('late_days'))
                  or (o.accepted_on > p.accepted_on and o.accepted_on <= p_day + serviceminder_link_days('late_days'))))
         <= (select count(*) from unnest(p_jobs) oj
              where oj <> p_job and not exists (select 1 from serviceminder_job_proposals x where x.job_id = oj and x.state = 'sold'))
$$;
comment on function serviceminder_link_sold_fits(uuid, text, bigint, date, uuid[], boolean, boolean) is
  'Whether Koala may link the proposal as sold on the booked job by itself: a fresh candidate when Koala makes the link (p_keep: a link Koala made stays while still accepted, at the house, not refused, not gone, whatever its accepted date; p_merged: one kept when two jobs became one stays beside the job''s other sold proposals), and no newer proposal of the customer (open, or accepted since) that may be this job''s own.';
revoke all on function serviceminder_link_sold_fits(uuid, text, bigint, date, uuid[], boolean, boolean) from public, anon, authenticated;
grant execute on function serviceminder_link_sold_fits(uuid, text, bigint, date, uuid[], boolean, boolean) to service_role;

-- The bookings a job holds, as its first day counts them (booked_job_first_day): still booked, or
-- any once the crew started it. What Koala's own sold link records (booking_ids), and whether the job
-- still holds one of a link's bookings.
create or replace function serviceminder_job_booking_ids(p_job uuid) returns uuid[]
language sql stable set search_path = public as $$
  select coalesce(array_agg(b.appointment_id order by b.appointment_id), '{}')
    from job_bookings b join appointments a on a.id = b.appointment_id join jobs j on j.id = b.job_id
   where b.job_id = p_job and (j.started_at is not null or booking_is_active(a))
$$;
comment on function serviceminder_job_booking_ids(uuid) is
  'The bookings a job holds (still booked, or any once the crew started it): what Koala''s own sold link records as its install.';
revoke all on function serviceminder_job_booking_ids(uuid) from public, anon, authenticated;
grant execute on function serviceminder_job_booking_ids(uuid) to service_role;

create or replace function serviceminder_job_holds(p_job uuid, p_bookings uuid[]) returns boolean
language sql stable set search_path = public as $$
  select coalesce(p_bookings && serviceminder_job_booking_ids(p_job), false)
$$;
comment on function serviceminder_job_holds(uuid, uuid[]) is
  'True when the job still holds one of these bookings (still booked, or any once the crew started it).';
revoke all on function serviceminder_job_holds(uuid, uuid[]) from public, anon, authenticated;
grant execute on function serviceminder_job_holds(uuid, uuid[]) to service_role;

-- Of a job's candidates (p_proposals; the job is p_jobs[p_i]), each one written on or before the first
-- day of an earlier booked job of the customer (p_jobs[e], first day p_days[e]) that has no sale, and
-- accepted after that day, too late to be its candidate (late_days) but within stale_days of it: it
-- may be that install's, signed there on paper and entered in ServiceMinder later. With the earlier
-- job (at the proposal's house, not refused by the office for it). Koala sells none of them by itself
-- on the later job: possible on both, the office chooses.
create or replace function serviceminder_link_earlier(p_jobs uuid[], p_days date[], p_i int, p_contact text, p_proposals bigint[])
returns table (job_id uuid, proposal_id bigint)
language sql stable set search_path = public as $$
  select p_jobs[e], p.id
    from unnest(p_proposals) c(x)
    join serviceminder_proposals p on p.id = c.x
    cross join generate_subscripts(p_jobs, 1) e
   where e < p_i
     and p.proposal_date <= p_days[e]
     and p.accepted_on > p_days[e] + serviceminder_link_days('late_days')
     and p.accepted_on <= p_days[e] + serviceminder_link_days('stale_days')
     and not exists (select 1 from serviceminder_job_proposals l where l.job_id = p_jobs[e] and l.state = 'sold')
     and not exists (select 1 from serviceminder_job_proposals l where l.job_id = p_jobs[e] and l.proposal_id = p.id and l.state = 'not_this_job')
     and serviceminder_job_house(p_jobs[e], p_contact, p.street, p.street2, p.zip) is distinct from false
$$;
comment on function serviceminder_link_earlier(uuid[], date[], int, text, bigint[]) is
  'Of a booked job''s candidates, those written before an earlier job of the customer with no sale and accepted after it (a paper signature entered later): possible on both, never sold by Koala by itself. With that earlier job.';
revoke all on function serviceminder_link_earlier(uuid[], date[], int, text, bigint[]) from public, anon, authenticated;
grant execute on function serviceminder_link_earlier(uuid[], date[], int, text, bigint[]) to service_role;

-- -----------------------------------------------------------------------------
-- Koala's own links, recomputed (see the header): for the given ServiceMinder contacts, or all
-- (null). The office's choices stay as they are and count first. For each customer, its booked jobs
-- a sold proposal goes on, by their first booked day:
--   1. each of Koala's sold links stays while it still fits its job (the job still booked, the
--      proposal still accepted, at its house, not refused by the office, not gone, and nothing newer
--      that may be the job's own), however long before the job's first day it was accepted and
--      whatever ServiceMinder's accepted date says now (stale_days and late_days are for making a
--      link): moving an install never takes its sold proposal away, nor moves it to the customer's
--      other install; one kept when two jobs became one (merged_at) stays beside the job's other sold
--      proposals, Koala's or the office's, while the job holds a booking of its own install
--      (booking_ids); once it holds none (the office split them off, a second crew's day went to a
--      job of its own on Complete, ServiceMinder cancelled them), the sale goes with them to the job
--      that holds them now, if it fits there, else it is dropped and step 2 sees it like any other
--      accepted proposal; and one on a job that holds only its own install's bookings again is an
--      ordinary sale of that job;
--   2. then each job without a sold proposal takes from what is left, at the job's house when one
--      is: when every candidate is fresh, exactly one that fits (on or before the day when one is)
--      is sold, else each is possible; when an older one is among them (or only older ones), each
--      candidate is possible, fresh or older: two accepted proposals, not bundled, are never a
--      guess (a repeat customer's earlier work, or this job's main proposal and a newer add-on).
--      Nor is one written before an earlier install of the customer that has no sale and accepted
--      only after it (serviceminder_link_earlier: a paper signature entered later): possible on both.
--      The office chooses among possible ones.
-- Takes the proposals lock, then the booked jobs lock (as the booking functions take it: none of
-- them takes the proposals lock), so a job is not merged or split while it is read. Writes
-- serviceminder_job_proposals only.
-- -----------------------------------------------------------------------------
create or replace function serviceminder_relink(p_contacts text[] default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_contacts text[];
  v_c text;
  v_kept jsonb;
  v_jobs uuid[];
  v_days date[];
  v_all bigint[];
  v_fresh bigint[];
  v_pool bigint[];
  v_late bigint[];
  v_merged boolean;
  k record;
  i int;
  v_sold int := 0;
  v_possible int := 0;
begin
  perform pg_advisory_xact_lock(hashtext('koala.serviceminder_proposals'));
  if schedule_follows_serviceminder() then
    perform pg_advisory_xact_lock(hashtext('koala.booked_jobs'));
  end if;
  -- All: the customers with both a proposal and a booked job (no other has a link to make).
  v_contacts := coalesce(
    (select array_agg(distinct btrim(c)) from unnest(p_contacts) c where nullif(btrim(c), '') is not null),
    case when p_contacts is null then
      (select array_agg(distinct x.c)
         from (select btrim(a.external_contact_id) as c
                 from job_bookings b join appointments a on a.id = b.appointment_id
                where split_part(a.source, '.', 1) = 'serviceminder' and nullif(btrim(a.external_contact_id), '') is not null) x
        where exists (select 1 from serviceminder_proposals p where btrim(p.contact_id) = x.c)) end,
    '{}');
  -- Koala's own sold links as they are now: each stays while it still fits its job (step 1); one
  -- kept when two jobs became one (merged_at) stays beside the job's other sold proposals, and goes
  -- with the bookings of its own install (booking_ids).
  select coalesce(jsonb_agg(jsonb_build_object('job', l.job_id, 'proposal', l.proposal_id, 'merged_at', l.merged_at,
                                               'booking_ids', to_jsonb(l.booking_ids))), '[]') into v_kept
    from serviceminder_job_proposals l where l.set_by = 'koala' and l.state = 'sold';
  if p_contacts is null then
    delete from serviceminder_job_proposals where set_by = 'koala';
  else
    delete from serviceminder_job_proposals l
     where l.set_by = 'koala'
       and (exists (select 1 from serviceminder_proposals p where p.id = l.proposal_id and btrim(p.contact_id) = any (v_contacts))
            or exists (select 1 from job_bookings b join appointments a on a.id = b.appointment_id
                        where b.job_id = l.job_id and btrim(a.external_contact_id) = any (v_contacts)));
  end if;

  foreach v_c in array v_contacts loop
    -- The contact's booked jobs that a sold proposal goes on, by their first booked day.
    select coalesce(array_agg(x.id order by x.d, x.id), '{}'), coalesce(array_agg(x.d order by x.d, x.id), '{}')
      into v_jobs, v_days
      from (select j.id, coalesce(booked_job_first_day(j.id), min((a.starts_at at time zone business_time_zone())::date)) as d
              from jobs j
              join job_bookings b on b.job_id = j.id
              join appointments a on a.id = b.appointment_id
             where j.status in ('scheduled', 'in_progress', 'completed')
               and split_part(a.source, '.', 1) = 'serviceminder'
               and btrim(a.external_contact_id) = v_c
             group by j.id
            having bool_or(booking_takes_quote(a.service))) x;
    continue when cardinality(v_jobs) = 0;

    -- 1. Koala's sold links that still fit their jobs stay (however long ago they were accepted); on
    --    a job that holds two jobs' sales, each of them (the newest first: an older one then sees the
    --    newer one as sold, not as a newer proposal that may be the job's own). One kept from a merge
    --    whose job holds none of its own install's bookings any more (left) is tried on the job that
    --    holds them now (on_job), in that job's turn, as an ordinary sale there; none: dropped.
    for k in
      with e as (
        select (x->>'job')::uuid as job_id, (x->>'proposal')::bigint as proposal_id, (x->>'merged_at')::timestamptz as merged_at,
               case when jsonb_typeof(x->'booking_ids') = 'array'
                    then array(select y::uuid from jsonb_array_elements_text(x->'booking_ids') y) end as booking_ids
          from jsonb_array_elements(v_kept) x
         where (x->>'job')::uuid = any (v_jobs)
      ), f as (
        -- (No bookings recorded, as a database that ran an earlier copy of this file may have: stays.)
        select e.*, coalesce(e.merged_at is not null and cardinality(e.booking_ids) > 0
                             and not serviceminder_job_holds(e.job_id, e.booking_ids), false) as left_job
          from e
      ), g as (
        select f.*, case when not f.left_job then f.job_id
                         else (select u.j from unnest(v_jobs) with ordinality u(j, n)
                                where u.j <> f.job_id and serviceminder_job_holds(u.j, f.booking_ids)
                                order by u.n limit 1) end as on_job
          from f
      )
      select g.job_id, g.proposal_id, g.merged_at, g.booking_ids, g.left_job, g.on_job
        from g left join serviceminder_proposals p on p.id = g.proposal_id
       where g.on_job is not null
       order by array_position(v_jobs, g.on_job), p.accepted_on desc nulls last, g.proposal_id desc
    loop
      v_merged := k.merged_at is not null and not k.left_job;
      if exists (select 1 from serviceminder_proposals p where p.id = k.proposal_id and btrim(p.contact_id) = v_c)
         and serviceminder_link_sold_fits(k.on_job, v_c, k.proposal_id, v_days[array_position(v_jobs, k.on_job)], v_jobs, true, v_merged) then
        insert into serviceminder_job_proposals (job_id, proposal_id, state, set_by, merged_at, booking_ids)
        values (k.on_job, k.proposal_id, 'sold', 'koala', case when v_merged then k.merged_at end,
                case when v_merged then k.booking_ids else serviceminder_job_booking_ids(k.on_job) end)
        on conflict (job_id, proposal_id) do nothing;
        v_sold := v_sold + 1;
      end if;
    end loop;
    -- A sale kept from a merge on a job that holds only its own install's bookings again (the other
    -- half left): an ordinary sale of that job, which records the job's bookings from now on.
    update serviceminder_job_proposals l
       set merged_at = null, booking_ids = serviceminder_job_booking_ids(l.job_id)
     where l.job_id = any (v_jobs) and l.set_by = 'koala' and l.state = 'sold' and l.merged_at is not null
       and cardinality(l.booking_ids) > 0
       and serviceminder_job_booking_ids(l.job_id) <@ l.booking_ids;

    -- 2. Each job still without a sold proposal, in date order, takes from what is left.
    for i in 1 .. cardinality(v_jobs) loop
      continue when exists (select 1 from serviceminder_job_proposals l where l.job_id = v_jobs[i] and l.state = 'sold');
      -- Every candidate, at the job's house when one is; and those of them that are fresh.
      select coalesce(array_agg(c.proposal_id order by c.accepted_on desc, c.proposal_id desc), '{}'),
             coalesce(array_agg(c.proposal_id order by c.accepted_on desc, c.proposal_id desc) filter (where c.fresh), '{}')
        into v_all, v_fresh
        from serviceminder_link_candidates(v_jobs[i], v_c, v_days[i]) c
       where c.same_house or not exists (select 1 from serviceminder_link_candidates(v_jobs[i], v_c, v_days[i]) h where h.same_house);
      -- Those that may be an earlier install's instead (written before it, accepted after it): never
      -- sold here by themselves, and possible on that install's job too.
      select coalesce(array_agg(distinct x.proposal_id), '{}') into v_late
        from serviceminder_link_earlier(v_jobs, v_days, i, v_c, v_all) x;
      if cardinality(v_late) > 0 then
        insert into serviceminder_job_proposals (job_id, proposal_id, state, set_by)
        select x.job_id, x.proposal_id, 'possible', 'koala' from serviceminder_link_earlier(v_jobs, v_days, i, v_c, v_all) x
        on conflict (job_id, proposal_id) do nothing;
      end if;
      if cardinality(v_fresh) > 0 and cardinality(v_fresh) = cardinality(v_all) then
        -- Only fresh ones: on or before the day, when one is.
        select coalesce(array_agg(c.proposal_id order by c.accepted_on desc, c.proposal_id desc), '{}') into v_pool
          from serviceminder_link_candidates(v_jobs[i], v_c, v_days[i]) c
         where c.proposal_id = any (v_fresh) and c.by_day;
        if cardinality(v_pool) = 0 then v_pool := v_fresh; end if;
        if cardinality(v_pool) = 1 and not (v_pool[1] = any (v_late)) and serviceminder_link_sold_fits(v_jobs[i], v_c, v_pool[1], v_days[i], v_jobs) then
          insert into serviceminder_job_proposals (job_id, proposal_id, state, set_by, booking_ids)
          values (v_jobs[i], v_pool[1], 'sold', 'koala', serviceminder_job_booking_ids(v_jobs[i]))
          on conflict (job_id, proposal_id) do nothing;
          v_sold := v_sold + 1;
        else
          insert into serviceminder_job_proposals (job_id, proposal_id, state, set_by)
          select v_jobs[i], x, 'possible', 'koala' from unnest(v_fresh) x
          on conflict (job_id, proposal_id) do nothing;
          v_possible := v_possible + cardinality(v_fresh);
        end if;
      else
        -- An older one among them, or only older ones (a repeat customer's earlier work, this job's
        -- main proposal beside a newer add-on, or a long wait): each possible, never sold by itself.
        insert into serviceminder_job_proposals (job_id, proposal_id, state, set_by)
        select v_jobs[i], x, 'possible', 'koala' from unnest(v_all) x
        on conflict (job_id, proposal_id) do nothing;
        v_possible := v_possible + cardinality(v_all);
      end if;
    end loop;
  end loop;
  return jsonb_build_object('linked', v_sold, 'possible', v_possible);
end $$;
comment on function serviceminder_relink(text[]) is
  'Recomputes Koala''s own links of sold proposals to booked jobs for the given ServiceMinder contacts (null: all), keeping the office''s choices and each of Koala''s sold links that still fits its job (one kept from a merge goes with its own install''s bookings). Writes serviceminder_job_proposals only.';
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
--                  lines: null (keep the stored ones) | [{line_no, line_id, part_name, description,
--                         notes, quantity, unit_price, discount, line_total, line_tax, taxable,
--                         internal, option_id, option_name, option_selected, counted, raw}],
--                  lines_stale: true when the lines may have changed but were not read}]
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
        head_hash text, lines jsonb, lines_stale boolean);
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
    elsif o.head_hash is distinct from r.head_hash or coalesce(r.lines_stale, false) then
      -- Changed, but its lines were not read this time: they (and the total) come with the next read.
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
-- proposal of a ServiceMinder customer the job has a booking of. A proposal is sold on one job only:
-- one already sold on another job (as its sold proposal, or bundled with it or a change order of it)
-- is refused with the job's day (errcode 23505), unless p_move: then it is taken off that job (its
-- sold link deleted; a bundled one or a change order marked not that job's) and the move is audited
-- on both jobs. Koala's own links are recomputed. Audited.
-- -----------------------------------------------------------------------------
-- (Its first version had no p_move: gone, so a call without it is this one.)
do $$ begin
  if to_regprocedure('serviceminder_job_choice(uuid, bigint, text)') is not null then
    drop function serviceminder_job_choice(uuid, bigint, text);
  end if;
end $$;
create or replace function serviceminder_job_choice(p_job uuid, p_proposal bigint, p_state text, p_move boolean default false) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_contact text;
  v_from uuid[] := '{}';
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
        delete from serviceminder_job_proposals where job_id = o.job_id and proposal_id = p_proposal;
      else
        insert into serviceminder_job_proposals (job_id, proposal_id, state, set_by, set_by_profile, set_at)
        values (o.job_id, p_proposal, 'not_this_job', 'office', auth.uid(), now())
        on conflict (job_id, proposal_id) do update
           set state = 'not_this_job', set_by = 'office', set_by_profile = excluded.set_by_profile, set_at = excluded.set_at,
               merged_at = null, booking_ids = null;
      end if;
      perform log_event('serviceminder.proposal_moved', 'jobs', o.job_id::text, jsonb_build_object('proposal_id', p_proposal, 'to_job', p_job));
      v_from := v_from || o.job_id;
    end loop;
  end if;
  insert into serviceminder_job_proposals (job_id, proposal_id, state, set_by, set_by_profile, set_at)
  values (p_job, p_proposal, p_state, 'office', auth.uid(), now())
  on conflict (job_id, proposal_id) do update
     set state = excluded.state, set_by = 'office', set_by_profile = excluded.set_by_profile, set_at = excluded.set_at,
         merged_at = null, booking_ids = null;
  perform serviceminder_relink(array[v_contact]);
  perform log_event(case when p_state = 'sold' then 'serviceminder.proposal_chosen' else 'serviceminder.proposal_not_this_job' end,
                    'jobs', p_job::text,
                    jsonb_build_object('proposal_id', p_proposal) || case when cardinality(v_from) > 0 then jsonb_build_object('moved_from', to_jsonb(v_from)) else '{}' end);
  return jsonb_build_object('job_id', p_job, 'proposal_id', p_proposal, 'state', p_state, 'moved_from', to_jsonb(v_from));
end $$;
comment on function serviceminder_job_choice(uuid, bigint, text, boolean) is
  'The owner''s or the office''s choice: this ServiceMinder proposal was sold on this booked job (sold), or not (not_this_job). A proposal sold on another job is refused (23505) unless p_move moves it (audited on both jobs). Kept by every update; Koala''s own links are recomputed. Audited.';
revoke all on function serviceminder_job_choice(uuid, bigint, text, boolean) from public, anon;
grant execute on function serviceminder_job_choice(uuid, bigint, text, boolean) to authenticated;

-- -----------------------------------------------------------------------------
-- A booked job that is removed (two jobs of one install become one: merge_booked_job; a job signed
-- before installs followed ServiceMinder gives way to the booked job: put_quote_on_job) hands its
-- proposals to the job that takes its bookings (the one whose merged_job_ids holds it). The one job
-- holds both halves' work, so every sale of the two stays, each as who made it:
--   * the office's "not this job" said about one half no longer holds for a proposal the other half
--     had sold or possible (that choice was about one half of what is now one job): taken away;
--   * Koala's own sold links of both are kept as Koala's, marked as kept from the merge (merged_at),
--     each with the bookings of its own install (booking_ids, as the update that made or last kept
--     it recorded them): each stays beside the other and beside the office's at every update, and
--     still drops when it no longer fits (the customer declines it, another house, the office says
--     not this job); when the job no longer holds its own install's bookings (split off again, or
--     cancelled), it goes with them (serviceminder_relink step 1). Never made the office's: nobody
--     chose them;
--   * the removed job's own rows move to that job: the office's (sold, not this job) and Koala's
--     sold ones. When that job has its own row for the same proposal, sold wins over not this job or
--     possible, then the office's over Koala's; else the row of the job that stays is kept. Koala's
--     possible ones are left to the next update, which recomputes them for the one job.
-- Audited on the job that stays (proposal ids, states and who had chosen; never a price or a
-- customer). When no job takes its bookings (a job deleted outright), the office's choices go with
-- it, and that is audited too. Writes serviceminder_job_proposals only.
-- -----------------------------------------------------------------------------
create or replace function serviceminder_job_proposals_follow_job() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_to uuid;
  v_moved jsonb;
  v_kept jsonb;
  v_cleared jsonb;
  v_dropped jsonb;
begin
  if not exists (select 1 from serviceminder_job_proposals where job_id = old.id) then
    return old;
  end if;
  select j.id into v_to from jobs j where j.id <> old.id and j.merged_job_ids @> array[old.id] order by j.id limit 1;
  if v_to is null then
    select jsonb_agg(jsonb_build_object('proposal_id', l.proposal_id, 'state', l.state) order by l.proposal_id) into v_dropped
      from serviceminder_job_proposals l where l.job_id = old.id and l.set_by = 'office';
    if v_dropped is not null then
      perform log_event('serviceminder.proposal_choices_dropped', 'jobs', old.id::text, jsonb_build_object('choices', v_dropped));
    end if;
    return old;
  end if;
  -- "Not this job" about one half, for a proposal the other half had sold or possible: taken away.
  with cleared as (
    delete from serviceminder_job_proposals n
     where n.job_id in (old.id, v_to) and n.state = 'not_this_job'
       and exists (select 1 from serviceminder_job_proposals o
                    where o.job_id in (old.id, v_to) and o.job_id <> n.job_id and o.proposal_id = n.proposal_id
                      and o.state in ('sold', 'possible'))
    returning n.proposal_id)
  select jsonb_agg(distinct c.proposal_id order by c.proposal_id) into v_cleared from cleared c;
  -- Two jobs' sales on one job: Koala's own sold links of both stay, as Koala's, kept from the merge,
  -- each with the bookings of its own install (booking_ids, kept as they are).
  with kept as (
    update serviceminder_job_proposals k set merged_at = coalesce(k.merged_at, now())
     where k.job_id in (old.id, v_to) and k.set_by = 'koala' and k.state = 'sold'
    returning k.proposal_id)
  select jsonb_agg(kept.proposal_id order by kept.proposal_id) into v_kept from kept;
  -- What moves: the office's rows and Koala's sold ones. The job that stays gives up its own row for
  -- the same proposal when the moving one wins (sold over not this job or possible, then the
  -- office's over Koala's).
  delete from serviceminder_job_proposals k
   using serviceminder_job_proposals d
   where k.job_id = v_to and d.job_id = old.id and d.proposal_id = k.proposal_id
     and (d.set_by = 'office' or d.state = 'sold')
     and (case when d.state = 'sold' then 2 else 0 end + case when d.set_by = 'office' then 1 else 0 end)
       > (case when k.state = 'sold' then 2 else 0 end + case when k.set_by = 'office' then 1 else 0 end);
  select jsonb_agg(jsonb_build_object('proposal_id', d.proposal_id, 'state', d.state, 'set_by', d.set_by) order by d.proposal_id) into v_moved
    from serviceminder_job_proposals d
   where d.job_id = old.id
     and (d.set_by = 'office' or d.state = 'sold')
     and not exists (select 1 from serviceminder_job_proposals k where k.job_id = v_to and k.proposal_id = d.proposal_id);
  update serviceminder_job_proposals d
     set job_id = v_to
   where d.job_id = old.id
     and (d.set_by = 'office' or d.state = 'sold')
     and not exists (select 1 from serviceminder_job_proposals k where k.job_id = v_to and k.proposal_id = d.proposal_id);
  if v_moved is not null or v_kept is not null or v_cleared is not null then
    perform log_event('serviceminder.proposal_choices_moved', 'jobs', v_to::text,
                      jsonb_build_object('from_job', old.id, 'moved', coalesce(v_moved, '[]'), 'koala_kept', coalesce(v_kept, '[]'),
                                         'not_this_job_cleared', coalesce(v_cleared, '[]')));
  end if;
  return old;
end $$;
comment on function serviceminder_job_proposals_follow_job() is
  'Before a job is removed: its proposals go to the job that takes its bookings. Every sale of the two stays, each as who made it (Koala''s own kept from the merge, merged_at, with its own install''s bookings), and the office''s "not this job" about one half no longer hides what the other half had sold or possible. Audited. Writes serviceminder_job_proposals only.';
revoke all on function serviceminder_job_proposals_follow_job() from public, anon, authenticated;
drop trigger if exists jobs_serviceminder_proposals_follow on jobs;
create trigger jobs_serviceminder_proposals_follow before delete on jobs
  for each row execute function serviceminder_job_proposals_follow_job();

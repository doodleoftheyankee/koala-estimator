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
--   * serviceminder_job_proposals: which proposal was sold on which booked job, and who said so.
--     Koala links a proposal by itself (set_by koala) only through this rule, never a guess:
--       - the job is a booked job (scheduled, in progress or completed) with a booking of the
--         proposal's ServiceMinder contact of a service quotes go on (booking_takes_quote: an
--         install, a retrofit, insulation; not a return trip or an air sealing day on its own);
--       - the proposal is accepted (AcceptedDate) on or before the job's first booked day, and
--         after the first day of that contact's previous such job (the latest acceptances: what was
--         accepted before an earlier install was that install's), is not a change order or a
--         proposal bundled into another, and is not sold on another job;
--       - its address is the booking's house when both have one (booking_same_house; unknown is
--         no objection);
--       - exactly one such proposal: it is sold on the job. Two or more (accepted, not bundled
--         together): each is a possible one, and the owner or the office chooses (one tap).
--     The owner's and the office's own choices (set_by office: this one, or not this job) are
--     kept: an update recomputes only Koala's own links (serviceminder_relink).
--     A job's sold proposals are the linked ones, their bundled proposals and their accepted change
--     orders (serviceminder_job_sold_base); a change order not accepted yet is listed, not counted.
--   * serviceminder_job_sold: those, with each one's total, for the owner and the office (the Jobs
--     list's sold price, the job page's "Sold in ServiceMinder").
--   * crew_serviceminder_scope_view: what a crew reads of it: each sold line's part, quantity and
--     description, words through the price strippers (appointment_crew_text, and any amount with
--     cents), never a price, a total, a link or a customer detail; the lines hidden from crews left
--     out (appointment_hidden_parts, the office's choice for each part; a part never chosen about:
--     rebates, Sales and other money lines hidden, and so is any line that takes money off); an
--     option the customer did not choose left out. Only the jobs the crew reads on its phone.
--   * serviceminder_proposal_sync: the proposals' own status (the last read, how it went in plain
--     words, counts, where the next read of changes starts). Owner and office read it.
--   * serviceminder_proposals_apply(run, proposals, meta): the only way proposals are written:
--     the server (service role), for the update that holds the lock. Audited with counts only.
--   * serviceminder_proposals_finish(run, result): records the read, for that update only.
--   * serviceminder_choose_proposal / serviceminder_not_this_job: the owner's and the office's
--     choice on a job (audited).
--
-- Additive and idempotent: new tables, views and functions only. No existing table, view or
-- function changes, and nothing here writes quotes, appointments, jobs or job_bookings, so main's
-- code and the automatic updates' code work the same with this applied. Running it twice changes
-- nothing.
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
comment on column serviceminder_proposals.lines_read is 'The lines are read (from the list, or the proposal''s own details). False: they come with the next update.';
comment on column serviceminder_proposals.head_hash is 'md5 of everything but the lines, as the app reads it: a change tells the next read to read the lines again.';
comment on column serviceminder_proposals.seen_at is 'When ServiceMinder last listed it.';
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
create index if not exists serviceminder_job_proposals_proposal_idx on serviceminder_job_proposals (proposal_id);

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
-- (bundled with those, and so on), never a pair the office said is not this job. in_total: a change
-- order not accepted yet is not sold yet. For the two views below only (no signed-in user reads it).
-- -----------------------------------------------------------------------------
create or replace view serviceminder_job_sold_base as
with recursive s(job_id, proposal_id, root_id, role, depth) as (
  select l.job_id, l.proposal_id, l.proposal_id, 'sold'::text, 0
    from serviceminder_job_proposals l
   where l.state = 'sold'
  union all
  select s.job_id, p.id, s.root_id,
         case when p.change_order_for = s.proposal_id then 'change_order' else 'bundled' end, s.depth + 1
    from s
    join serviceminder_proposals p on p.change_order_for = s.proposal_id or p.bundle_with = s.proposal_id
   where s.depth < 4 and p.id <> s.proposal_id
     and not exists (select 1 from serviceminder_job_proposals x where x.job_id = s.job_id and x.proposal_id = p.id and x.state = 'not_this_job')
)
select distinct on (s.job_id, s.proposal_id)
       s.job_id, s.proposal_id, s.root_id, s.role,
       (s.role <> 'change_order' or p.accepted_on is not null) as in_total
  from s
  join serviceminder_proposals p on p.id = s.proposal_id
 order by s.job_id, s.proposal_id, s.depth;
comment on view serviceminder_job_sold_base is
  'Each job''s sold proposals: linked as sold, their bundled proposals and change orders (in_total: a change order not accepted yet is not). For serviceminder_job_sold and crew_serviceminder_scope_view only.';
revoke all on table serviceminder_job_sold_base from public, anon, authenticated;

create or replace view serviceminder_job_sold with (security_barrier = true) as
select b.job_id, b.proposal_id, b.root_id, b.role, b.in_total,
       p.total, p.lines_read, p.title, p.service_name, p.status, p.accepted_on
  from serviceminder_job_sold_base b
  join serviceminder_proposals p on p.id = b.proposal_id
 where has_role('owner', 'office');
comment on view serviceminder_job_sold is
  'Each booked job''s sold ServiceMinder proposals with their totals (in_total: counted in the sold price). Owner and office only. Read only.';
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
-- Koala's own links, recomputed (see the header): for the given ServiceMinder contacts, or all
-- (null). The office's choices stay as they are and count first. Takes the proposals lock, then the
-- booked jobs lock (as the booking functions take it: none of them takes the proposals lock), so a
-- job is not merged or split while it is read. Writes serviceminder_job_proposals only.
-- -----------------------------------------------------------------------------
create or replace function serviceminder_relink(p_contacts text[] default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_contacts text[];
  v_c text;
  r record;
  v_prev date;
  v_ids bigint[];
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
    v_prev := null;
    -- The contact's booked jobs that a sold proposal goes on, by their first booked day.
    for r in
      select j.id, coalesce(booked_job_first_day(j.id), min((a.starts_at at time zone business_time_zone())::date)) as d
        from jobs j
        join job_bookings b on b.job_id = j.id
        join appointments a on a.id = b.appointment_id
       where j.status in ('scheduled', 'in_progress', 'completed')
         and split_part(a.source, '.', 1) = 'serviceminder'
         and btrim(a.external_contact_id) = v_c
       group by j.id
      having bool_or(booking_takes_quote(a.service))
       order by 2, 1
    loop
      -- The office chose for this job: Koala adds nothing.
      if not exists (select 1 from serviceminder_job_proposals l where l.job_id = r.id and l.state = 'sold' and l.set_by = 'office') then
        select coalesce(array_agg(p.id order by p.accepted_on desc, p.id desc), '{}') into v_ids
          from serviceminder_proposals p
         where btrim(p.contact_id) = v_c
           and p.change_order_for is null and p.bundle_with is null
           and p.accepted_on is not null and p.accepted_on <= r.d
           and (v_prev is null or p.accepted_on > v_prev)
           and not exists (select 1 from serviceminder_job_proposals x where x.proposal_id = p.id and x.state = 'sold' and x.job_id <> r.id)
           and not exists (select 1 from serviceminder_job_proposals x where x.proposal_id = p.id and x.job_id = r.id and x.state = 'not_this_job')
           and exists (select 1 from job_bookings b join appointments a on a.id = b.appointment_id
                        where b.job_id = r.id and btrim(a.external_contact_id) = v_c
                          and coalesce(booking_same_house(p.street, p.street2, p.zip, a.street, a.street2, a.zip), true));
        if cardinality(v_ids) = 1 then
          insert into serviceminder_job_proposals (job_id, proposal_id, state, set_by) values (r.id, v_ids[1], 'sold', 'koala')
          on conflict (job_id, proposal_id) do nothing;
          v_sold := v_sold + 1;
        elsif cardinality(v_ids) > 1 then
          insert into serviceminder_job_proposals (job_id, proposal_id, state, set_by)
          select r.id, x, 'possible', 'koala' from unnest(v_ids) x
          on conflict (job_id, proposal_id) do nothing;
          v_possible := v_possible + cardinality(v_ids);
        end if;
      end if;
      v_prev := r.d;
    end loop;
  end loop;
  return jsonb_build_object('linked', v_sold, 'possible', v_possible);
end $$;
comment on function serviceminder_relink(text[]) is
  'Recomputes Koala''s own links of sold proposals to booked jobs for the given ServiceMinder contacts (null: all), keeping the office''s choices. Writes serviceminder_job_proposals only.';
revoke all on function serviceminder_relink(text[]) from public, anon, authenticated;
grant execute on function serviceminder_relink(text[]) to service_role;

-- -----------------------------------------------------------------------------
-- The server saves what an update read (only the update that holds the lock).
--   p_proposals: [{id, contact_id, customer_name, street, street2, city, state, zip, proposal_date,
--                  status, accepted_on, is_open, title, service_name, description, service_price,
--                  tax, total, change_order_for, bundle_with, client_url, head_hash,
--                  lines: null (keep the stored ones) | [{line_no, line_id, part_name, description,
--                         notes, quantity, unit_price, discount, line_total, line_tax, taxable,
--                         internal, option_id, option_name, option_selected, counted, raw}],
--                  lines_stale: true when the lines may have changed but were not read}]
--   p_meta: {open_ids: [ids] (a complete read of every open proposal: any other stored as open is
--            not open any more), relink: false (another part follows; the last one relinks)}
-- A proposal new to Koala is added; one whose fields or lines differ is changed (its lines
-- replaced); the rest are unchanged (seen again). The total must be the service line, the lines
-- in it and the tax: anything else is refused. A line keeps no cost. Then Koala's links are
-- recomputed. Audited with counts only. Never writes quotes, appointments, jobs or bookings.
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
  v_links jsonb := '{}';
  v_counts jsonb;
begin
  if p_run is null or not exists (select 1 from appointment_sync_state s where s.source = 'serviceminder' and s.run_id = p_run) then
    raise exception 'only the automatic update that holds the lock saves proposals' using errcode = '55000';
  end if;
  if p_proposals is null or jsonb_typeof(p_proposals) <> 'array' then
    raise exception 'the proposals must be an array' using errcode = '22023';
  end if;
  if jsonb_typeof(v_meta) <> 'object' or (v_meta ? 'open_ids' and jsonb_typeof(v_meta->'open_ids') not in ('array', 'null')) then
    raise exception 'meta must be an object, open_ids a list' using errcode = '22023';
  end if;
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
                                 'unchanged', v_unchanged, 'lines_read', v_lines_read, 'no_longer_open', v_closed) || v_links;
  -- Counts only: never a customer, a price or a link.
  perform log_event('serviceminder.proposals', 'serviceminder_proposals', 'serviceminder', v_counts);
  return v_counts;
end $$;
comment on function serviceminder_proposals_apply(uuid, jsonb, jsonb) is
  'Saves the proposals an automatic update read (only the update holding the lock): adds, changes, keeps; lines without any cost; then recomputes Koala''s links to booked jobs. Audited with counts only. Server only.';
revoke all on function serviceminder_proposals_apply(uuid, jsonb, jsonb) from public, anon, authenticated;
grant execute on function serviceminder_proposals_apply(uuid, jsonb, jsonb) to service_role;

-- -----------------------------------------------------------------------------
-- The server records a read of the proposals (only the update that holds the lock). A complete read
-- moves where the next read of changes starts (changes_from) and, for a full one, full_at. Audited
-- with counts only (never a customer, a price, a link or the error's words).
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
  if p_run is null or not exists (select 1 from appointment_sync_state s where s.source = 'serviceminder' and s.run_id = p_run) then
    return false;
  end if;
  update serviceminder_proposal_sync set
    last_attempt_at = coalesce((select s.last_attempt_at from appointment_sync_state s where s.source = 'serviceminder'), now()),
    last_finished_at = now(),
    last_success_at = case when v_status in ('ok', 'partial') then now() else last_success_at end,
    last_status = v_status,
    last_mode = p_result->>'mode',
    last_trigger = (select s.last_trigger from appointment_sync_state s where s.source = 'serviceminder'),
    last_counts = v_counts,
    last_error_kind = p_result->>'error_kind',
    last_error = left(p_result->>'error', 1000),
    failures = case when v_status = 'failed' then failures + 1 else 0 end,
    changes_from = case when v_complete and v_status <> 'failed' and v_from is not null then v_from else changes_from end,
    full_at = case when v_complete and v_full and v_status <> 'failed' then now() else full_at end,
    key_saved_at = case when v_complete and v_status <> 'failed' and v_key is not null then v_key else key_saved_at end,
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
-- proposal of a ServiceMinder customer the job has a booking of. Audited.
-- -----------------------------------------------------------------------------
create or replace function serviceminder_job_choice(p_job uuid, p_proposal bigint, p_state text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_contact text;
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
  insert into serviceminder_job_proposals (job_id, proposal_id, state, set_by, set_by_profile, set_at)
  values (p_job, p_proposal, p_state, 'office', auth.uid(), now())
  on conflict (job_id, proposal_id) do update
     set state = excluded.state, set_by = 'office', set_by_profile = excluded.set_by_profile, set_at = excluded.set_at;
  perform serviceminder_relink(array[v_contact]);
  perform log_event(case when p_state = 'sold' then 'serviceminder.proposal_chosen' else 'serviceminder.proposal_not_this_job' end,
                    'jobs', p_job::text, jsonb_build_object('proposal_id', p_proposal));
  return jsonb_build_object('job_id', p_job, 'proposal_id', p_proposal, 'state', p_state);
end $$;
comment on function serviceminder_job_choice(uuid, bigint, text) is
  'The owner''s or the office''s choice: this ServiceMinder proposal was sold on this booked job (sold), or not (not_this_job). Kept by every update; Koala''s own links are recomputed. Audited.';
revoke all on function serviceminder_job_choice(uuid, bigint, text) from public, anon;
grant execute on function serviceminder_job_choice(uuid, bigint, text) to authenticated;

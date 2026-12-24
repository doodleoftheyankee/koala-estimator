-- Quote check (docs/quote-check.md): the owner checks the quotes that come in from ServiceMinder
-- against what the same work costs the business. Owner only, from the tables up: the office, an
-- estimator, a crew and the public read nothing here and write nothing here.
--
--   quote_check_settings  Quote check's own numbers (one row), apart from Pricing: changing them changes
--                         no price, no Koala quote and no job's costs.
--   quote_check_lines     A size the owner typed for a line Koala read wrongly or could not read.
--   quote_check_quotes    The owner's note on a quote, and a quote left out of the check with a reason.
--   quote_check_read      The quotes as the check reads them: each with its accepted change orders, its
--                         lines, and what the rebate program pays for it (serviceminder_rebate_line_reads,
--                         the one place that rule lives, so a proposal with no job reads as one with a job).
--
-- Nothing here writes to ServiceMinder's proposals or to anything else in Koala. Running this file
-- twice changes nothing the second time.

create table if not exists quote_check_settings (
  id            text primary key default 'quote_check' check (id = 'quote_check'),
  crew_hourly   numeric(8,2) not null default 30 check (crew_hourly between 1 and 500),
  keep_share    numeric(4,3) not null default 0.40 check (keep_share between 0 and 0.95),
  rim_height_ft numeric(5,2) not null default 1 check (rim_height_ft between 0.25 and 10),
  drive_minutes int not null default 20 check (drive_minutes between 0 and 300),
  updated_at    timestamptz not null default now(),
  updated_by    uuid references profiles(id)
);
comment on table quote_check_settings is
  'Quote check''s own numbers (one row, owner only), apart from Pricing: what a crew person costs an hour there, the share of a quote that should be left after job costs, how high a rim joist is taken to be, and the usual drive one way. Pricing, quotes and job costs never read it.';
insert into quote_check_settings (id) values ('quote_check') on conflict (id) do nothing;

create table if not exists quote_check_lines (
  id          uuid primary key default gen_random_uuid(),
  proposal_id bigint not null check (proposal_id > 0),
  line_key    text not null check (line_key ~ '^(id|no):[0-9]{1,18}$'),
  words_hash  text not null check (words_hash ~ '^[0-9a-f]{32}$'),
  size        numeric(9,2) not null check (size between 0 and 50000),
  unit        text not null check (unit in ('sqft', 'lnft')),
  added_r     numeric(5,1) check (added_r > 0 and added_r <= 100),
  inches      numeric(5,1) check (inches > 0 and inches <= 30),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  updated_by  uuid references profiles(id),
  unique (proposal_id, line_key)
);
comment on table quote_check_lines is
  'A size the owner typed on Quote check for one line of a ServiceMinder proposal (owner only). Koala only: never sent to ServiceMinder. words_hash is the line as it read then; once ServiceMinder changes the line the size is not used. A size of 0: no work on the line, only its price.';

create table if not exists quote_check_quotes (
  id         bigint primary key check (id > 0),
  note       text check (btrim(note) <> '' and char_length(note) <= 2000),
  left_out   boolean not null default false,
  reason     text check (btrim(reason) <> '' and char_length(reason) <= 300),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references profiles(id),
  constraint quote_check_quotes_reason check (not left_out or reason is not null)
);
comment on table quote_check_quotes is
  'The owner''s note on a ServiceMinder proposal (id is its Id) on Quote check, and whether it is left out of the check, with the reason. Owner only; Koala only.';

-- Who changed a row and when, whatever the app sends.
create or replace function tg_quote_check_touch() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end $$;
revoke all on function tg_quote_check_touch() from public, anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array['quote_check_settings', 'quote_check_lines', 'quote_check_quotes'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists %I on %I', t || '_owner', t);
    execute format('create policy %I on %I for all to authenticated using (has_role(''owner'')) with check (has_role(''owner''))', t || '_owner', t);
    execute format('revoke all on %I from public, anon, authenticated', t);
    execute format('drop trigger if exists %I on %I', t || '_touch', t);
    execute format('create trigger %I before insert or update on %I for each row execute function tg_quote_check_touch()', t || '_touch', t);
    execute format('drop trigger if exists %I on %I', t || '_audit', t);
    execute format('create trigger %I after insert or update or delete on %I for each row execute function tg_audit()', t || '_audit', t);
  end loop;
end $$;
grant select, update on quote_check_settings to authenticated;
grant select, insert, update, delete on quote_check_lines, quote_check_quotes to authenticated;

-- -----------------------------------------------------------------------------
-- The quotes to check: those dated p_from to p_through (newest first, p_limit from p_offset), or, with
-- p_ids, those of the proposals asked for (a change order's Id gives the quote it is part of).
-- A quote is a proposal with what hangs on it: its change orders (and theirs), and the proposals
-- bundled with it once both are accepted. Proposals that name each other are one quote. Only accepted ones besides the quote itself are counted.
-- Its money: the counted proposals' totals (what the customer pays, sales tax in), their tax, and what
-- the rebate program pays for them together (never below zero, as serviceminder_job_revenue has it).
-- A quote's date: ServiceMinder's, else the day it was accepted, else the day Koala first saw it.
-- One jsonb value ({total, quotes}), so Supabase's cap on rows a read never drops a quote.
-- Signed in, the owner alone reads anything; the server's own role reads all.
-- -----------------------------------------------------------------------------
create or replace function quote_check_read(p_from date, p_through date, p_limit int default 1000, p_offset int default 0, p_ids bigint[] default null)
returns jsonb
language sql stable security definer set search_path = public, pg_temp set jit = off as $$
with recursive p as materialized (
  select q.* from serviceminder_proposals q
   where q.gone_at is null
     and (coalesce(current_setting('role', true), 'none') not in ('anon', 'authenticated') or has_role('owner'))
), hangs as materialized (
  -- What each proposal hangs on, when Koala has it.
  select a.id, b.id as at, a.change_order_for is not null as change_order
    from p a join p b on b.id = coalesce(a.change_order_for, a.bundle_with)
   where b.id <> a.id and (a.change_order_for is not null or (a.accepted_on is not null and b.accepted_on is not null))
), up(id, at, depth) as (
  select h.id, h.at, 1 from hangs h
  union all
  select up.id, h.at, up.depth + 1 from up join hangs h on h.id = up.at where up.depth < 8 and up.at <> up.id
), ring as (
  -- Proposals that lead back to themselves (each bundled with the other): the lowest Id is their quote.
  select up.id, min(up.at) as quote from up group by up.id having bool_or(up.at = up.id)
), led as materialized (
  select distinct on (up.id) up.id, coalesce(r.quote, up.at) as quote
    from up left join ring r on r.id = up.at order by up.id, up.depth desc
), top as (
  -- Only onto a proposal that is a quote itself, so nothing is ever on no quote: one led to a proposal
  -- that hangs on yet another (a ring too long to follow) stays on its own.
  select l.id, l.quote from led l
   where l.quote <> l.id and not exists (select 1 from led o where o.id = l.quote and o.quote <> o.id)
), member as materialized (
  select p.id, coalesce(t.quote, p.id) as quote, p.accepted_on is not null or t.quote is null as counted,
         case when t.quote is null then null when h.change_order then 'change_order' else 'bundled' end as via
    from p left join top t on t.id = p.id left join hangs h on h.id = p.id
), head as materialized (
  select p.*, coalesce(p.proposal_date, p.accepted_on, (p.first_seen_at at time zone 'America/New_York')::date) as dated
    from p join member m on m.id = p.id and m.via is null
), wanted as materialized (
  select h.* from head h
   where case when p_ids is null then h.dated between p_from and p_through
              -- Worked out once, as one array: a plain "in (select ...)" is read again for every quote once
              -- Postgres expects more members than its memory holds, and one quote then takes seconds.
              else h.id = any((select array_agg(m.quote) from member m where m.id = any(p_ids))::bigint[]) end
), page as materialized (
  select w.* from wanted w order by w.dated desc, w.id desc
   limit least(greatest(coalesce(p_limit, 1000), 1), 2000) offset greatest(coalesce(p_offset, 0), 0)
), mine as materialized (
  select m.* from member m where (m.quote in (select g.id from page g)) is true
), reads as materialized (
  select r.proposal_id, r.line_no, r.reads_as, r.amount, r.waits_for
    from serviceminder_rebate_line_reads(coalesce((select array_agg(m.id) from mine m where m.counted), '{}'::bigint[])) r
), money as (
  select m.quote, bool_and(q.lines_read and q.total is not null) as lines_read, sum(q.total) as total, sum(coalesce(q.tax, 0)) as tax, sum(coalesce(q.service_price, 0)) as service_price
    from mine m join p q on q.id = m.id where m.counted group by m.quote
), pays as (
  -- waits_for: a rebate line that cannot be read before another proposal's lines are: the program's part is not known.
  select m.quote, greatest(sum(r.amount) filter (where r.reads_as in ('program', 'reversal')), 0) as program, min(r.waits_for) as waits_for
    from reads r join mine m on m.id = r.proposal_id group by m.quote
), lines as (
  select m.quote,
         jsonb_agg(jsonb_build_object('proposal_id', l.proposal_id, 'line_no', l.line_no, 'line_id', l.line_id, 'part', coalesce(l.part_name, ''), 'description', l.description,
                                      'notes', l.notes, 'quantity', l.quantity, 'total', coalesce(l.line_total, 0), 'reads', r.reads_as, 'change_order', q.change_order_for is not null)
                   order by m.id <> m.quote, l.proposal_id, l.line_no) as lines
    from mine m join p q on q.id = m.id
    join serviceminder_proposal_lines l on l.proposal_id = m.id and l.counted
    left join reads r on r.proposal_id = l.proposal_id and r.line_no = l.line_no
   where m.counted group by m.quote
), others as (
  select m.quote, jsonb_agg(jsonb_build_object('id', m.id, 'via', m.via, 'counted', m.counted, 'title', q.title,
                      -- What the owner said of it while it was still a quote of its own.
                      'review', case when v.id is not null then jsonb_build_object('note', v.note, 'left_out', v.left_out, 'reason', v.reason) end) order by m.id) as members
    from mine m join p q on q.id = m.id left join quote_check_quotes v on v.id = m.id where m.via is not null group by m.quote
), sizes as (
  select m.quote, jsonb_agg(jsonb_build_object('proposal_id', c.proposal_id, 'line_key', c.line_key, 'words_hash', c.words_hash, 'size', c.size, 'unit', c.unit, 'added_r', c.added_r, 'inches', c.inches)) as sizes
    from mine m join quote_check_lines c on c.proposal_id = m.id group by m.quote
)
select jsonb_build_object(
  'total', (select count(*) from wanted),
  'quotes', coalesce((select jsonb_agg(jsonb_build_object(
      'id', g.id, 'customer', g.customer_name, 'contact_id', g.contact_id,
      'address', nullif(concat_ws(', ', nullif(btrim(g.street), ''), nullif(btrim(g.street2), ''), nullif(btrim(g.city), '')), ''),
      'date', g.dated, 'status', g.status, 'accepted_on', g.accepted_on, 'is_open', g.is_open, 'title', g.title,
      'customer_pays', case when mo.lines_read then mo.total end, 'tax', mo.tax, 'program_pays', case when pa.waits_for is null then coalesce(pa.program, 0) end, 'waits_for', pa.waits_for, 'service_price', mo.service_price, 'lines_read', mo.lines_read,
      -- What it hangs on, when that is not counted here: not Koala's to read, or not accepted yet.
      'original_missing', case when g.change_order_for is not null and not exists (select 1 from hangs x where x.id = g.id) then g.change_order_for end,
      'bundled_with', case when g.change_order_for is null and not exists (select 1 from hangs x where x.id = g.id and exists (select 1 from member m where m.id = x.at and m.quote = g.id)) then g.bundle_with end,
      'members', coalesce(o.members, '[]'::jsonb), 'lines', coalesce(li.lines, '[]'::jsonb), 'corrections', coalesce(s.sizes, '[]'::jsonb),
      'review', case when v.id is not null then jsonb_build_object('note', v.note, 'left_out', v.left_out, 'reason', v.reason) end)
    order by g.dated desc, g.id desc)
    from page g
    join money mo on mo.quote = g.id
    left join pays pa on pa.quote = g.id
    left join lines li on li.quote = g.id
    left join others o on o.quote = g.id
    left join sizes s on s.quote = g.id
    left join quote_check_quotes v on v.id = g.id), '[]'::jsonb))
$$;
comment on function quote_check_read(date, date, int, int, bigint[]) is
  'The ServiceMinder quotes Quote check checks, dated p_from to p_through (or those of p_ids), newest first: each with its accepted change orders, its counted lines, what the customer pays, the tax and what the rebate program pays (serviceminder_rebate_line_reads), and the owner''s own sizes and note. Signed in, owner only: nothing for anyone else. Read only.';
revoke all on function quote_check_read(date, date, int, int, bigint[]) from public, anon, authenticated;
grant execute on function quote_check_read(date, date, int, int, bigint[]) to authenticated, service_role;

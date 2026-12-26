-- Undoes supabase/migrations/20261227000001_garage_screen_privacy.sql: the three functions as 20261226000001 made them.

create or replace function garage_clean_text(t text, p_kind text default 'words') returns text
language plpgsql immutable set search_path = public, pg_temp as $$
declare
  v text := btrim(regexp_replace(coalesce(appointment_crew_text(t), ''), '\s+', ' ', 'g'));
  -- What is checked: every dash a phone or Word puts in is "-", and nothing invisible is between.
  c text := regexp_replace(regexp_replace(v, E'[\\u00ad\\u200b-\\u200d\\u2060]', '', 'g'), E'[\\u2010-\\u2015\\u2212\\ufe58\\ufe63\\uff0d]', '-', 'g');
begin
  if v = '' then return null; end if;
  if c ~ '[$€£]' or c ~ '\d[\d,]*\.\d{2}(?!\d)' or c ~* '\m\d[\d,]*\s*(dollars?|bucks|usd)\M'
     or c ~ '\d([ ().-]{0,4}\d){6,}' or c ~ '\d{3}[\W_]{1,4}\d{3}[\W_]{1,4}\d{4}'
     or c ~* '[^\s@]+@[^\s@]+\.[a-z]{2,}' then return null; end if;
  if p_kind = 'message' then
    if c ~* '(codes?|\mpin|\mcombo|\mcombination|\mpass\W?word|\mlock\W?box|\mkey\W?pad)(?![a-z]).{0,25}\d{3}'
       or c ~* '\d{3,}\W+is\M\D{0,20}(codes?|\mpin|\mcombo|\mcombination|\mpass\W?word)\M'
       or c ~* '\m(gate|alarm)\W{0,3}(is\W{0,3})?\d{3}' then return null; end if;
    return left(v, 90);
  end if;
  if c ~* '(codes?|\malarm|\mlock\W?box|\mkey\W?pad|\mpass\W?word|\mcombo|\mcombination)(?![a-z])' or c ~* '\mkeys?\s+((is|are)\s+)?(under|in|behind|above|inside|with)\M'
     or c ~ '[*]\s*\d{3}' then return null; end if;
  if p_kind = 'place' then
    if c ~* '\m(gate|pin)\s*(#|:|=|no\.?\M|number|pin|is\M|\d)' then return null; end if;
    -- A number of three digits or more after a word is a code, unless the word says a flat, a road or a
    -- state, or it is a ZIP: "Apt 302", "#302" and "Route 100" are a place, "side door 4451" is not.
    if exists (select 1 from regexp_matches(regexp_replace(c, '#\s*\d{3}(?!\d)', '', 'g'), '((?:(?:county|state|township|twp|p\.?\s?o\.?)\s+)?[[:alpha:]]+)[^[:alnum:]]{0,3}(\d{3,})', 'gi') m
                where length(m[2]) <> 5
                  and m[1] !~* '^([a-z]|apt|apartment|unit|ste|suite|no|num|lot|bldg|building|floor|fl|room|rm|rt|rte|route|hwy|highway|sr|cr|us|de|pa|md|nj|(county|state|township|twp)\s+(road|rd|route|rt|hwy|highway)|p.{0,3}o\.?\s+box)$') then return null; end if;
  elsif c ~* '\m(gate|pin)(?![a-z])' then return null;
  end if;
  if p_kind = 'words' and c ~* '\m(rebates?|discounts?|deposits?|financ\w*|payments?|invoices?|refunds?|coupons?|credits?|pric(e|es|ing)|costs?|fees?|tax(es)?|paid|pay|margins?|commissions?)\M' then return null; end if;
  return left(v, 80);
end $$;
revoke all on function garage_clean_text(text, text) from public, anon, authenticated;

create or replace function garage_last_name(p_name text, p_full boolean) returns text
language plpgsql immutable set search_path = public, pg_temp as $$
declare
  k_suffix constant text := '[\s,]+(jr|sr|ii|iii|iv|llc|inc|corp|co|ltd|esq|md|dds|phd)\.?$';
  k_cut constant text := '\s*([,:|*<>=~!?_•·…\]\)}"”]|[–—]|--|\s-|-\s|\m(c/o|care of|attn|aka|a/k/a|w/|with|for|via|contact|ask|call|wife|husband|spouse|partner|son|daughter|mom|mother|dad|father|brother|sister|tenant|owner|landlord|agent)(?![[:alpha:]]))';
  v text; seg text; rest text; w text[]; i int; n int; out text; comma boolean; full_name boolean := p_full;
begin
  v := regexp_replace(coalesce(p_name, ''), '[\n\r\t]+', ' | ', 'g');
  v := btrim(regexp_replace(v, '\([^)]*\)?|\[[^\]]*\]?|\{[^}]*\}?|"[^"]*"?|“[^”]*”?|(^|\s)[''‘][^''’]*[''’]?(?=\s|$)', ' ', 'g'));
  v := garage_clean_text(v, 'name');
  if v is null then return null; end if;
  for i in 1..3 loop v := btrim(regexp_replace(v, k_suffix, '', 'i')); end loop;
  if v ~* k_cut then
    rest := substr(v, length(regexp_replace(v, k_cut || '.*$', '', 'i')) + 1);
    v := btrim(left(v, length(v) - length(rest)), ' ,.');
    comma := rest ~ '^\s*,';
    rest := btrim(regexp_replace(rest, '^' || k_cut, '', 'i'), ' ,.');
    for i in 1..3 loop v := btrim(regexp_replace(v, k_suffix, '', 'i')); end loop;
    if v !~ '\s' then
      -- "Lee, Pat", or a last name field with a note after it. (Ann: a second first name, not a last name.)
      if (full_name and not comma) or rest ~ ','
         or exists (select 1 from regexp_split_to_table(rest, '\s*(&|\+|/|;|\m(and|or)\M)\s*', 'i') x(s)
                     where x.s ~ '\S\s+\S' and x.s !~* '\s([a-z]\.?|ann|anne|beth|ellen|jane|jean|jo|joe|john|kay|lou|louise|lynn|lynne|marie|paul|rose|sue)$') then return null; end if;
      full_name := false;
    elsif comma and v !~* '[&+/;]|\m(and|or)\M' then full_name := false;
    end if;
  end if;
  -- Of two people, the last one with a whole name ("Pat & Sam Lee"); of two last names, the first.
  for seg in select x.s from regexp_split_to_table(v, '\s*(&|\+|/|;|\m(and|or)\M)\s*', 'i') with ordinality x(s, i)
              order by x.s ~ '\S\s+\S' desc, case when x.s ~ '\S\s+\S' then -x.i else x.i end loop
    seg := ' ' || btrim(seg, ' ,.');
    for i in 1..3 loop seg := regexp_replace(seg, k_suffix, '', 'i'); end loop;
    w := array_remove(regexp_split_to_array(btrim(seg, ' ,.'), '\s+'), '');
    n := coalesce(cardinality(w), 0);
    if n >= 2 or (n = 1 and not full_name) then
      out := w[n];
      i := n - 1;
      while i >= (case when full_name then 2 else 1 end) and w[i] ~* '^(van|von|de|del|della|di|da|dos|la|le|st\.?|mac|mc|den|der|ten|ter|bin|ibn|el|al)$' loop
        out := w[i] || ' ' || out;
        i := i - 1;
      end loop;
      if out ~ '\d' or out !~ '[[:alpha:]]{2}' then return null; end if;
      return left(out, 40);
    end if;
  end loop;
  return null;
end $$;
revoke all on function garage_last_name(text, boolean) from public, anon, authenticated;

create or replace function garage_screen_read(p_token_hash text) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp set jit = off set statement_timeout = '6s' as $$
declare
  s garage_screen;
  v_owner uuid;
  v_claim text := coalesce(current_setting('request.jwt.claim.sub', true), '');
  v_today date := booking_today();
  v_from timestamptz := (booking_today() - 31)::timestamp at time zone business_time_zone();
  v_last date;
  v_to timestamptz;
  v_jobs uuid[];
  v_loose uuid[];
  v_rows jsonb;
  v_loose_rows jsonb;
begin
  select * into s from garage_screen where token_hash = p_token_hash and is_on;
  if not found then return jsonb_build_object('on', false); end if;
  select p.id into v_owner from profiles p where p.role = 'owner' and p.active order by p.id limit 1;
  if v_owner is null then raise exception 'garage screen: no active owner to read as'; end if;

  -- How far ahead: two weeks, or in a busy shop this week and the 40th install to come (about 5 ms a job).
  select least(v_today + 14, greatest(date_trunc('week', v_today)::date + 6, coalesce(min(x.d) filter (where x.n >= 40), v_today + 14))) into v_last
    from (select d.d, sum(count(*)) over (order by d.d) as n
            from (select (a.starts_at at time zone business_time_zone())::date as d from appointments a where a.kind = 'install' and a.status = 'scheduled' and a.starts_at >= now()
                  union all
                  select j.scheduled_start from jobs j where j.status = 'scheduled' and j.quote_id is not null and not exists (select 1 from job_bookings b where b.job_id = j.id)) d
           where d.d between v_today + 1 and v_today + 14
           group by d.d) x;
  v_to := (v_last + 1)::timestamp at time zone business_time_zone();

  select coalesce(array_agg(j.id), '{}') into v_jobs from jobs j
   where j.status = 'in_progress'
      or (j.status = 'completed' and j.completed_at >= now() - interval '9 days')
      or (j.status = 'scheduled'
          and (j.scheduled_start between v_today - 31 and v_last
               or exists (select 1 from job_bookings b join appointments a on a.id = b.appointment_id
                           where b.job_id = j.id and a.kind = 'install' and a.status = 'scheduled' and a.starts_at >= v_from and a.starts_at < v_to)));
  select coalesce(array_agg(a.id), '{}') into v_loose from appointments a
   where a.kind = 'install' and a.status = 'scheduled' and a.starts_at >= v_from + interval '24 days' and a.starts_at < v_to
     and not exists (select 1 from job_bookings b join jobs j on j.id = b.job_id where b.appointment_id = a.id and j.status <> 'completed');

  perform set_config('request.jwt.claim.sub', v_owner::text, true);

  -- The parts sold, at most every 15 minutes or when a job is new here; one reader at a time does it.
  if exists (select 1 from unnest(v_jobs) x(id) where not exists (select 1 from garage_work w where w.job_id = x.id and w.read_at > now() - interval '15 minutes'))
     and pg_try_advisory_xact_lock(hashtext('garage_work')) then
    insert into garage_work (job_id, parts, read_at)
    select x.id, coalesce(p.parts, '{}'), now()
      from unnest(v_jobs) x(id)
      left join (select l.job_id, array_agg(l.part order by l.first) as parts
                   from (select v.job_id, garage_clean_text(v.part) as part, min(row_number) as first
                           from (select c.job_id, c.part, row_number() over (order by c.sort, c.proposal_id, c.line_no)
                                   from crew_serviceminder_scope_view c
                                  where c.job_id = any (v_jobs) and c.kind = 'work' and c.part is not null and c.taken_off is not true and c.changed is not true) v
                          group by 1, 2) l
                  where l.part is not null
                  group by l.job_id) p on p.job_id = x.id
    on conflict (job_id) do update set parts = excluded.parts, read_at = excluded.read_at;
    delete from garage_work w where w.job_id <> all (v_jobs);
  end if;

  with signed as (
    select v.job_id, min(v.status::text) as status, min(v.scheduled_start) as scheduled_start, min(v.scheduled_days) as scheduled_days,
           min(v.started_at) as started_at, min(v.completed_at) as completed_at, (array_agg(v.crew_id))[1] as crew_id,
           min(v.last_name) as last_name, min(v.street) as street, min(v.city) as city,
           array_agg(v.job_type::text order by v.area_sort, v.area_id) as job_types,
           jsonb_agg(coalesce(v.scope, '[]'::jsonb) order by v.area_sort, v.area_id) as scopes
      from crew_job_view v
     where v.job_id = any (v_jobs)
     group by v.job_id
  ), booked as (
    select * from crew_booked_job_view v where v.job_id = any (v_jobs)
  ), one as (
    -- A signed job's days are its booking's when it has one, as on the crew's phone (lib/jobs/crewBooked.ts withBookedJobs).
    select coalesce(g.job_id, b.job_id) as job_id, g.job_id is not null as is_signed, b.job_id is not null as is_booked,
           coalesce(b.status::text, g.status) as status,
           case when b.job_id is not null then b.scheduled_start else g.scheduled_start end as scheduled_start,
           case when b.job_id is not null then b.scheduled_days else g.scheduled_days end as scheduled_days,
           coalesce(b.started_at, g.started_at) as started_at, coalesce(b.completed_at, g.completed_at) as completed_at,
           coalesce(b.crew_id, g.crew_id) as crew_id,
           case when g.job_id is not null then garage_last_name(g.last_name, false) else garage_last_name(b.customer_name, true) end as last_name,
           case when g.job_id is not null then g.street else b.street end as street,
           case when g.job_id is not null then g.city else b.city end as city,
           g.job_types, g.scopes, coalesce(b.bookings, '[]'::jsonb) as bookings
      from signed g full join booked b on b.job_id = g.job_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'key', left(md5(o.job_id || s.token_hash), 12),
           'kind', case when o.is_signed then 'signed' else 'booked' end,
           'booked', o.is_booked,
           'status', o.status,
           'scheduled_start', o.scheduled_start,
           'scheduled_days', o.scheduled_days,
           'started_at', o.started_at,
           'completed_at', o.completed_at,
           'last_name', case when s.show_last_name then o.last_name end,
           'street', case when s.show_street then garage_clean_text(o.street, 'place') end,
           'town', garage_clean_text(o.city, 'place'),
           'crew', (select garage_clean_text(c.name) from crews c where c.id = o.crew_id),
           'job_types', coalesce((select jsonb_agg(x.t order by x.i) from (select t, min(i) as i from unnest(o.job_types) with ordinality u(t, i) group by t) x), '[]'),
           'products', coalesce((select jsonb_agg(x.p order by x.i)
                                   from (select l.v ->> 'product' as p, min(l.i) as i
                                           from jsonb_path_query(o.scopes, '$[*][*]') with ordinality l(v, i)
                                          where l.v ->> 'kind' in ('material', 'removal') and l.v ->> 'product' is not null group by 1) x), '[]'),
           'work', coalesce((select to_jsonb(w.parts) from garage_work w where w.job_id = o.job_id), '[]'),
           'materials', coalesce((select jsonb_agg(jsonb_build_object('product', l.v ->> 'product', 'name', garage_clean_text(l.v ->> 'description'),
                                                                      'qty', (l.v ->> 'qty')::numeric, 'unit', l.v ->> 'unit') order by l.i)
                                    from jsonb_path_query(o.scopes, '$[*][*]') with ordinality l(v, i)
                                   where o.status in ('scheduled', 'in_progress') and l.v ->> 'kind' = 'material' and l.v ->> 'product' is not null), '[]'),
           'visits', coalesce((select jsonb_agg(jsonb_build_object(
                                        'days', b.v -> 'days',
                                        'starts_at', b.v ->> 'starts_at',
                                        'timeframe', garage_clean_text(b.v ->> 'timeframe'),
                                        'street', case when s.show_street then garage_clean_text(b.v ->> 'street', 'place') end,
                                        'town', garage_clean_text(a.city, 'place'),
                                        'crew', (select garage_clean_text(c.name) from crews c where c.id = a.crew_id),
                                        'parts', coalesce((select jsonb_agg(q.part order by q.i) from (select garage_clean_text(p.t) as part, p.i from jsonb_array_elements_text(b.v -> 'crew_parts') with ordinality p(t, i)) q where q.part is not null), '[]'))
                                      order by b.i)
                                 from jsonb_array_elements(o.bookings) with ordinality b(v, i)
                                 left join appointments a on a.id = (b.v ->> 'appointment_id')::uuid), '[]')
         ) order by o.job_id), '[]')
    into v_rows from one o;

  -- The booked installs that are on no job, which the crew app lists too.
  select coalesce(jsonb_agg(jsonb_build_object(
           'key', left(md5(v.appointment_id || s.token_hash), 12), 'kind', 'loose', 'booked', true, 'status', 'scheduled',
           'scheduled_start', (v.starts_at at time zone business_time_zone())::date, 'scheduled_days', 1, 'started_at', null, 'completed_at', null,
           'last_name', case when s.show_last_name then garage_last_name(v.customer_name, true) end,
           'street', case when s.show_street then garage_clean_text(v.street, 'place') end,
           'town', garage_clean_text(v.city, 'place'),
           'crew', (select garage_clean_text(c.name) from crews c where c.id = v.crew_id),
           'job_types', '[]'::jsonb, 'products', '[]'::jsonb, 'work', '[]'::jsonb, 'materials', '[]'::jsonb,
           'visits', jsonb_build_array(jsonb_build_object(
             'days', jsonb_build_array((v.starts_at at time zone business_time_zone())::date), 'starts_at', v.starts_at, 'timeframe', garage_clean_text(v.timeframe),
             'street', null, 'town', null, 'crew', (select garage_clean_text(c.name) from crews c where c.id = v.crew_id),
             'parts', coalesce((select jsonb_agg(q.part order by q.i) from (select garage_clean_text(p.t) as part, p.i from unnest(v.crew_parts) with ordinality p(t, i)) q where q.part is not null), '[]')))
         ) order by v.starts_at, v.appointment_id), '[]')
    into v_loose_rows from crew_appointment_view v where v.appointment_id = any (v_loose) and v.job_id is null;

  perform set_config('request.jwt.claim.sub', v_claim, true);
  return jsonb_build_object(
    'on', true,
    'show', jsonb_build_object('last_name', s.show_last_name, 'street', s.show_street),
    'messages', coalesce((select jsonb_agg(m.body order by m.created_at, m.id)
                            from (select garage_clean_text(g.body, 'message') as body, g.created_at, g.id from garage_messages g where g.last_day is null or g.last_day >= v_today) m
                           where m.body is not null), '[]'),
    'jobs', v_rows || v_loose_rows);
end $$;


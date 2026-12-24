-- Garage screen (docs/garage-screen.md): the day's jobs on a TV in the garage, opened by a private link
-- that needs no sign-in. Visitors may see the TV, so what leaves the database for it is decided here,
-- in one function: never an amount, a phone, an email, a note, a code or a first name.
--
--   garage_screen     The one screen's settings: the hash of its link (never the link), on or off, and
--                     whether last names and streets show. The owner reads all of it but the hash.
--   garage_messages   Up to 10 short messages for the ticker. The owner and the office.
--   garage_work       The names of the parts sold in ServiceMinder for the jobs on the screen, kept 15
--                     minutes: working them out reads every proposal. Only the server's function uses it.
--   garage_screen_read      All the TV gets, for the hash of its link. Only the server's own key may call it.
--   garage_screen_set_link, garage_screen_save      The owner's buttons.
--
-- Which jobs there are, their days and their words come from the crew app's own views (crew_job_view,
-- crew_booked_job_view, crew_appointment_view, crew_serviceminder_scope_view), read as the owner reads
-- them (every crew's), so the TV and the crews' phones never disagree. Nothing here changes a job, a
-- booking or a proposal, or asks ServiceMinder for anything. Running this file twice changes nothing.

create table if not exists garage_screen (
  id             boolean primary key default true check (id),
  token_hash     text unique check (token_hash ~ '^[0-9a-f]{64}$'),
  is_on          boolean not null default false,
  show_last_name boolean not null default true,
  show_street    boolean not null default true,
  link_made_at   timestamptz,
  updated_at     timestamptz not null default now(),
  updated_by     uuid references profiles(id),
  constraint garage_screen_on_has_link check (not is_on or token_hash is not null)
);
comment on table garage_screen is
  'The garage TV''s settings (at most one row, made by the owner''s first save). token_hash is the sha256 of the link''s code: the link itself is never kept, and no signed-in user reads the hash.';

create table if not exists garage_messages (
  id         uuid primary key default gen_random_uuid(),
  body       text not null check (char_length(body) between 1 and 90 and body !~ '[\r\n]' and btrim(body) = body),
  last_day   date,
  created_at timestamptz not null default now(),
  created_by uuid references profiles(id)
);
comment on table garage_messages is 'Short messages for the garage TV''s ticker (at most 10): the owner and the office. last_day: the last day it shows; null, until it is removed.';

create table if not exists garage_work (
  job_id  uuid primary key references jobs(id) on delete cascade,
  parts   text[] not null default '{}',
  read_at timestamptz not null default now()
);
comment on table garage_work is 'The part names sold in ServiceMinder for the jobs on the garage TV, refreshed at most every 15 minutes by garage_screen_read. No amounts and no other words.';

alter table garage_screen enable row level security;
alter table garage_messages enable row level security;
alter table garage_work enable row level security;
revoke all on garage_screen, garage_messages, garage_work from public, anon, authenticated;

drop policy if exists garage_screen_owner on garage_screen;
create policy garage_screen_owner on garage_screen for select to authenticated using (has_role('owner'));
grant select (id, is_on, show_last_name, show_street, link_made_at, updated_at) on garage_screen to authenticated;

drop policy if exists garage_messages_staff on garage_messages;
create policy garage_messages_staff on garage_messages for all to authenticated
  using (has_role('owner', 'office')) with check (has_role('owner', 'office'));
grant select, delete on garage_messages to authenticated;
grant insert (body, last_day) on garage_messages to authenticated;

-- At most 10 messages, also when two people add one at the same moment; and who wrote it.
create or replace function tg_garage_messages() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform pg_advisory_xact_lock(hashtext('garage_messages'));
  if (select count(*) from garage_messages) >= 10 then
    raise exception 'There are 10 messages already. Remove one first.' using errcode = 'P0001', hint = 'garage_messages_full';
  end if;
  new.created_at := clock_timestamp();
  new.created_by := auth.uid();
  return new;
end $$;
revoke all on function tg_garage_messages() from public, anon, authenticated;
drop trigger if exists garage_messages_limit on garage_messages;
create trigger garage_messages_limit before insert on garage_messages for each row execute function tg_garage_messages();
drop trigger if exists garage_messages_audit on garage_messages;
create trigger garage_messages_audit after insert or delete on garage_messages for each row execute function tg_audit();

-- -----------------------------------------------------------------------------
-- The owner's buttons. The hash is never written to the audit log.
-- -----------------------------------------------------------------------------
create or replace function garage_screen_set_link(p_hash text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not has_role('owner') then raise exception 'Only the owner can make the garage screen''s link.' using errcode = '42501'; end if;
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then raise exception 'Not a link code.' using errcode = '22023'; end if;
  insert into garage_screen (id, token_hash, is_on, link_made_at, updated_at, updated_by) values (true, p_hash, true, now(), now(), auth.uid())
  on conflict (id) do update set token_hash = excluded.token_hash, is_on = true, link_made_at = now(), updated_at = now(), updated_by = auth.uid();
  perform log_event('garage_screen.new_link', 'garage_screen', 'garage');
end $$;

create or replace function garage_screen_save(p_on boolean, p_last_name boolean, p_street boolean) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not has_role('owner') then raise exception 'Only the owner can change the garage screen.' using errcode = '42501'; end if;
  if p_on is null or p_last_name is null or p_street is null then raise exception 'Not a setting.' using errcode = '22023'; end if;
  if p_on and not exists (select 1 from garage_screen where token_hash is not null) then
    raise exception 'Make the link first.' using errcode = '22023';
  end if;
  insert into garage_screen (id) values (true) on conflict (id) do nothing;
  update garage_screen set is_on = p_on, show_last_name = p_last_name, show_street = p_street, updated_at = now(), updated_by = auth.uid() where id;
  perform log_event('garage_screen.settings', 'garage_screen', 'garage', jsonb_build_object('on', p_on, 'last_names', p_last_name, 'streets', p_street));
end $$;
revoke all on function garage_screen_set_link(text) from public, anon;
revoke all on function garage_screen_save(boolean, boolean, boolean) from public, anon;
grant execute on function garage_screen_set_link(text), garage_screen_save(boolean, boolean, boolean) to authenticated;

-- -----------------------------------------------------------------------------
-- Words a visitor may read. The crew's own cleaner first (appointment_crew_text: no $ amounts), then:
-- nothing at all of a text that still says an amount, a phone number or an email, or how to get in (a
-- gate, alarm or lockbox code). ServiceMinder's fields are typed by hand and can hold anything, so
-- a text that looks wrong is left out whole, and the card falls back to plainer words.
--   words    a part, a crew, an arrival window: nothing about money either (a rebate, a discount, a fee)
--   name     a person: Price and Cost are names
--   place    a street or a town: "Gate Lane" is one, "gate code 12" is not; only the street, its flat and a
--            town with its state, never what is typed after them ("ask for Pat", "back door unlocked")
--   message  what the owner or the office typed for the ticker ("Dress code Friday" is fine)
-- -----------------------------------------------------------------------------
create or replace function garage_clean_text(t text, p_kind text default 'words') returns text
language plpgsql immutable set search_path = public, pg_temp as $$
declare
  v text := btrim(regexp_replace(coalesce(appointment_crew_text(t), ''), '\s+', ' ', 'g'));
  -- What is checked: every dash a phone or Word puts in is "-", and nothing invisible is between.
  c text := translate(v, E'\u2010\u2011\u2012\u2013\u2014\u2015\u2212\ufe58\ufe63\uff0d\u00ad\u200b\u200c\u200d\u2060', '----------');
  typed text;
  rx text;
  k_day constant text := '(0?[1-9]|[12]\d|3[01])';
  k_month constant text := '(0?[1-9]|1[0-2])';
  k_named constant text := '(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sept?(ember)?|oct(ober)?|nov(ember)?|dec(ember)?)\.?';
  k_hour constant text := '(0?[1-9]|1[0-2])([:.][0-5]\d)?';
  -- Days and times in a message, which are no price, phone number or code (the list in lib/garage/messages.ts).
  k_when constant text[] := array[
    '(^|[^\d./-])20\d\d[-/.]' || k_month || '[-/.]' || k_day || '(?!\d|[-/.]\d)',
    '(^|[^\d./-])' || k_month || '[-.]' || k_day || '[-.]20\d\d(?!\d|[-/.]\d)',
    '(^|[^\d/])' || k_month || '/' || k_day || '(/(20)?\d\d)?(?!\d|/\d)',
    '(^|[^a-z])' || k_named || '\s*' || k_day || '(st|nd|rd|th)?(\s*(-|to|and|&|through)\s*(' || k_named || '\s*)?' || k_day || '(st|nd|rd|th)?)?(,?\s*20\d\d)?(?!\d)',
    '(^|[^\d:.])' || k_hour || '(\s*(-|to)\s*' || k_hour || ')?\s*([ap]\.?m(?![a-z])|o.?clock)',
    '(^|[^\d:])([01]?\d|2[0-3]):[0-5]\d(?!\d|:\d)',
    '((^|[^a-z])(lunch|breakfast|dinner|meeting|training|closed?|closing|leave|leaving|back|here)[^\d.]{0,12}\s(at|by|until|till)\s+)(0?[1-9]|1[0-2])\.[0-5]\d(?!\d|\.\d|\s*(/|each|per|an?\s|dollars?|bucks|usd))',
    '(^|[^\d.])\d\.\d{1,2}(?=[\s-]*stars?(?![a-z]))'];
  k_code constant text := '(codes?|\mpins?|\mcombos?|\mcombination|\mpass\W?word|\mlock\W?box|\mkey\W?(pad|box))(?![a-z])';
  k_way_in constant text := '(' || k_code || '|\m(gates?|alarms?|doors?|entry|entrance|openers?|(pad|dead)?(locks?|bolts?))(?![a-z]))';
  k_door constant text := '\m((garage|side|front|back|rear)\s+)?(doors?|garage|entry|entrance|openers?|access|keys?)(?![a-z]|\s+(rd|road|st|street|dr|drive|ln|lane|ct|court|ave|avenue|way|pl|place|blvd|cir|circle)(?![a-z]))';
  -- Three digits or more, whatever stands between them: "4451", "4 4 5 1", "4-4-5-1".
  k_digits constant text := '\d([\W_]{0,3}\d){2,}';
  -- What the garage, a safe or a door opens with: "Garage 4451", "Safe is 4451", "Use 4451 to get in".
  k_opens constant text := '\m(garage|safe|opens?|unlocks?|enter)(?![a-z])(\W+(is|are|was|now|set|changed|to|the|new|still|uses?|using|with|w|by))*\W*' || k_digits
    || '|' || '\mto\s+(open|unlock|enter|get\s+in(to|side)?)(?![a-z])\W+(\w+\W+){0,2}' || k_digits
    || '|' || k_digits || '\W+(opens?|unlocks?)(?![a-z])'
    || '|' || k_digits || '\W+(\w+\W+)?to\s+(open|unlock|enter|get\s+in(to|side)?)(?![a-z])'
    || '|' || k_digits || '\W+((is|for|to)\W+(the\W+)?(garage|safe)(?![a-z])|(garage|safe)\W*$)';
  k_state constant text := '(de|pa|md|nj|delaware|pennsylvania|maryland|new\s+jersey)';
  k_road constant text[] := '{st,street,rd,road,ave,av,avenue,ln,lane,dr,drive,ct,court,cir,circle,blvd,boulevard,pl,place,pike,ter,terr,terrace,trl,trail,way,hwy,highway,pkwy,parkway,sq,square,aly,alley,loop,row,run,plz,plaza,tpke,turnpike,cv,cove,path,walk,crossing,xing}';
  k_side constant text[] := '{n,s,e,w,ne,nw,se,sw,north,south,east,west,ext,extension}';
  k_note constant text := '(c/o|w/|care of|(attn|attention|ask|asks|call|text|see|contact|leave|knock|ring|enter|use|using|with|for|under|behind|beware|please|notes?|hidden|spare|((side|front|back|rear|main)\s+)?(doors?|gates?|porch|deck|entry|entrance)|(un)?locked|keys?|dogs?|owner|tenant|renter|wife|husband|son|daughter|balance|due|owes?|paid|unpaid)(?![[:alnum:]]))';
  w text[];
  n int;
  whole text;
  house text;
  rest text;
begin
  if v = '' then return null; end if;
  if p_kind = 'message' then
    typed := regexp_replace(c, '(dress|zip)\W?codes?(?![a-z])', 'dress', 'gi');
    c := typed;
    foreach rx in array k_when loop c := regexp_replace(c, rx, '\1 then ', 'gi'); end loop;
  end if;
  -- (Postgres keeps the last 32 patterns ready and makes any other again, slowly: so most texts, with no
  -- number or none but the house's, are asked few of them.)
  if c <> translate(c, '$€£', '') or (position('@' in c) > 0 and c ~* '[^\s@]+@[^\s@]+\.[a-z]{2,}')
     or (c ~ '\d' and (c ~ '\d[\d,]*\.\d{2}(?!\d)' or c ~* '\m\d[\d,]*\s*(dollars?|bucks|usd)\M'
                       or c ~ '\d([ ().-]{0,4}\d){6,}' or c ~ '\d{3}[\W_]{1,4}\d{3}[\W_]{1,4}\d{4}' or (p_kind <> 'message' and c ~ '[*]\s*\d{3}'))) then return null; end if;
  if p_kind = 'message' then
    if typed ~* '\m\d[\d,]*\s*(dollars?|bucks|usd)\M' or typed ~* '[^\s@]+@[^\s@]+\.[a-z]{2,}'
       or typed ~* (k_code || '(\W+(is|are|was|now|set|changed|to|the|new|still|use))*\W*\d[\W_]{0,3}\d') then return null; end if;
    -- Counts and years, and doors that open nothing: "150 bags at the side door" is no code.
    c := regexp_replace(c, '(^|[^\d])\d[\d,]*\s*(%|(bags?|boards?|sq|sf|sqft|square|feet|foot|ft|cfm|jobs?|installs?|rolls?|houses?|homes?|miles?|people|pcs|pieces|lbs?|pounds|gallons?|sets?|hours?|hrs?|minutes?|mins?|days?|weeks?|years?|reviews?)(?![a-z]))|(^|[^a-z])in\s+20\d\d(?!\d)|blower\W?doors?|doors?\s+(hangers?|prizes?)', ' some ', 'gi');
    if c ~* (k_way_in || '.{0,25}' || k_digits) or c ~* (k_digits || '\W.{0,25}' || k_way_in) or c ~* k_opens then return null; end if;
    return left(v, 90);
  end if;
  if c ~* '(codes?|\malarm|\mlock\W?box|\mkey\W?(pad|box)|\mpass\W?word|\mcombo|\mcombination)(?![a-z])' or c ~* '\mkeys?\s+((is|are)\s+)?(under|in|behind|above|inside|with)\M' then return null; end if;
  if p_kind = 'place' then
    whole := btrim(c);
    if c ~* '\m(gate|pin)\s*(#|:|=|no\.?\M|number|pin|is\M|\d)'
       or (c ~* k_door and (c ~* (k_door || '\D{0,15}\d') or c ~* ('\d{3,}\W+((side|front|back|rear|main)\W+)?' || k_door))) then return null; end if;
    -- Every number in a street must be known for what it is, or it may be a code: the house, a flat, a road, a
    -- floor, a ZIP after its state. One more of two digits may stay ("12 Elm St 2"), not after "gate" or "pin".
    c := regexp_replace(c, '^\W*\d+[a-z]?(\s*-\s*\d+[a-z]?|\s+1/2)?\M', '', 'i');
    if c ~ '\d' then
      c := regexp_replace(c, '#\s*\d{1,3}(?!\d)', '', 'g');
      c := regexp_replace(c, '\m' || k_state || '\W{0,3}\d{5}(?!\d)', '', 'gi');
      c := regexp_replace(c, '\m(apt|apartment|unit|ste|suite|no|num|lot|bldg|building|floor|fl|room|rm|rt|rte|route|hwy|highway|sr|cr|us|i|de|pa|md|nj|(county|state|township|twp)\s+(road|rd)|p.{0,3}o\.?\s+box)\W{0,3}([a-z]-?)?\d{1,4}(?!\d)[a-z]?', '', 'gi');
      c := regexp_replace(c, '\d+(st|nd|rd|th)\M', '', 'gi');
      if c ~ '^\W*\d' or c ~ '\d\D*\d\D*\d' or c ~* '\m(gate|pin)(?![a-z])\D*\d' then return null; end if;
    end if;
    -- Then the street alone. After its house number: a road's number ("Route 52"), or the words up to "St", "Rd"
    -- and the like (the last of them within three words: "Old St Georges Rd"), or up to a comma, a dash or a note.
    house := coalesce(substring(whole from '^\W*\d+[A-Za-z]?(?:\s*(?:-|&|/|and)\s*\d+[A-Za-z]?|\s+1/2)?\M,?\s*'), '');
    if house = '' and (c ~ '\d' or whole ~* '^(c/o|care of|attn|ask|call|text|see|contact)(?![[:alpha:]])') then return null; end if;
    rest := substr(whole, length(house) + 1);
    v := substring(rest from '(?i)^(?:(?:old|new|[nsew]|north|south|east|west|county|state|township|twp|us)\W+)*(?:road|rd|rt|rte|route|hwy|highway|us|i|sr|cr|de|pa|md|nj)\W{0,3}\d{1,4}[a-z]?(?![[:alnum:]])');
    if v is null then
      v := regexp_replace(rest, '\s*([,;:|()\[\]{}<>*!?=~"@_•·…]|--|\s-|-\s|\s(c/o|w/)).*$', '', 'i');
      w := string_to_array(v, ' ');
      n := null;
      if house <> '' then
        for i in 2 + (lower(rtrim(w[1], '.')) = any (k_side))::int .. cardinality(w) loop
          if lower(rtrim(w[i], '.')) = any (k_road) and (n is null or (i - n <= 4 and array_to_string(w[n+1:i-1], ' ') !~* ('(^|[\s.])' || k_note))) then n := i; end if;
        end loop;
      end if;
      if n is not null then v := array_to_string(w[1:n], ' ');
      else v := regexp_replace(v, '(' || case when house = '' then '[\s.]' else '(^|[\s.])' end || ')' || k_note || '.*$', '', 'i');
      end if;
      if v = '' then return null; end if;
    end if;
    -- "Pat Lee, Test St"
    rest := substr(rest, length(v) + 1);
    if house = '' and rest ~* '^\W.*\m(st|street|rd|road|ave|avenue|ln|lane|dr|drive|ct|court|blvd|pike|hwy)\M' then return null; end if;
    if lower(rtrim(split_part(ltrim(rest), ' ', 1), '.,;')) = any (k_side) then
      v := v || substring(rest from '^\s*[[:alpha:]]+\.?');
      rest := substr(whole, length(house || v) + 1);
    end if;
    -- Its flat, and a town with its state.
    v := v || coalesce(substring(rest from '(?i)^\.?(?:[\s,.-]*(?:(?:apt|apartment|unit|ste|suite|no|num|lot|bldg|building|floor|fl|room|rm)[\s.#:-]{0,3}(?:[a-z]?-?\d{1,4}(?:-?[a-z])?|[a-z])(?![[:alnum:]])|#\s*[a-z]?-?\d{1,4}[a-z]?(?![[:alnum:]])|(?:\d+(?:st|nd|rd|th)|ground|first|second|third|top)\s+(?:floor|fl)(?![[:alnum:]])|(?:\d{1,2}|rear|upper|lower|basement)(?=\W*(?:$|,))))+'), '');
    rest := substr(whole, length(house || v) + 1);
    if rest !~* ('[\s,]' || k_note) then
      v := v || coalesce(substring(rest from '(?i)^\.?,\s*(?:[[:alpha:]][[:alpha:] .''-]{1,30}[\s,]\s*)?' || replace(k_state, '(', '(?:') || '\W{0,3}(?:\d{5}(?:-\d{4})?)?$'), '');
    end if;
    v := house || v;
    if length(v) < length(whole) and substr(whole, length(v) + 1) !~ '^\.?$' then v := rtrim(v, ' ,.;:-'); else v := whole; end if;
  elsif c ~* '\m(gate|pin)(?![a-z])' or (c ~ '\d' and c ~* (k_door || '\D{0,15}\d([\W_]{0,3}\d){3,}')) then return null;
  end if;
  if p_kind = 'words' and (c ~ '\d\s*%'
     or c ~* '\m(rebates?|discounts?|deposits?|financ\w*|payments?|invoices?|refunds?|coupons?|credits?|pric(e|es|ing)|costs?|fees?|tax(es)?|paid|pays?|margins?|commissions?|incentives?|promos?|promotion(s|al)?|bonus(es)?|reductions?|reduced|savings?|adjustments?|courtesy|goodwill|complimentary|allowances?|gifts?|percent|(sur)?charges?|interest|loans?|bill(ed|ing)|offers?|totals?|subtotals?|balances?|amounts?|amt|ow(e|es|ed|ing)|due|(half|money|cash)\s+(off|back))\M'
  ) then return null; end if;
  return left(v, 80);
end $$;
revoke all on function garage_clean_text(text, text) from public, anon, authenticated;

-- A customer's last name, never a first name. p_full: a whole name as a booking has it ("Pat Lee", "Lee,
-- Pat", "Pat & Sam Lee" are all Lee; one word alone may be a first name, so it is null); not p_full: a
-- last name field. (The app's splitName says "& Sam Lee" for a couple, which would show a first name.)
-- What follows a comma, a dash, a colon, "c/o", "son" and the like is somebody else or a note: the name is
-- what stands before it. Null when that is one word and what follows may be a whole name ("Pat, Sam Lee").
-- A title is no first name: "Mrs. Pat" is one word. A company or a household ("Test Homes LLC", "Lee Family
-- Trust") has no last name: null, and the street leads.
create or replace function garage_last_name(p_name text, p_full boolean) returns text
language plpgsql immutable set search_path = public, pg_temp as $$
declare
  k_suffix constant text := '[\s,]+(jr|sr|ii|iii|iv|llc|inc|corp|co|ltd|esq|md|dds|phd)\.?$';
  k_cut constant text := '\s*([@\\,:|*<>=~!?_•·…\]\)}"”]|[–—]|--|\s-|-\s|\m(c/o|care of|attn|aka|a/k/a|w/|with|for|via|contact|ask|call|wife|husband|spouse|partner|son|daughter|mom|mother|dad|father|brother|sister|tenant|owner|landlord|agent'
    || '|realtor|broker|manager|girlfriend|boyfriend|fianc[eé]e?|friend|neighbou?r|roommate|cousin|nephew|niece|uncle|aunt|grand(son|daughter|ma|pa|mother|father)|trustee|executor|poa|buyer|seller|renter|builder|contractor|caretaker|assistant)(?![[:alpha:]]))';
  k_title constant text := '(^|[&+/;,]\s*|\m(and|or)\s+)(mr|mrs|ms|miss|mx|dr|rev|prof)\M\.?\s*';
  k_particle constant text := '^(van|von|de|del|della|di|da|dos|du|la|le|los|las|st\.?|mac|mc|den|der|ten|ter|bin|ibn|el|al)$';
  -- Last words that name a company, a household or an office's tag ("Pat Lee NEW"), not a person.
  k_no_name constant text[] := '{family,families,household,residence,estate,estates,trust,trusts,trustees,uad,new,vip,repeat,returning,referral,warranty,callback,pending,hold,cancelled,canceled,rescheduled,estimate,quote,job,install,lead,prospect,customer,client,commercial,residential,rental,rentals,tenants,'
    || 'deposit,balance,paid,unpaid,owes,due,rebate,refund,credit,financed,invoice,discount,home,homes,house,houses,housing,builders,building,buildings,construction,contracting,contractors,development,developers,developments,management,mgmt,property,properties,realty,investments,holdings,'
    || 'group,partners,partnership,associates,association,hoa,condo,condos,condominium,condominiums,apartments,apts,company,companies,enterprises,industries,services,service,solutions,systems,insulation,roofing,remodeling,renovations,restoration,plumbing,electric,electrical,heating,hvac,landscaping,design,designs,'
    || 'church,temple,chapel,ministries,ministry,parish,school,academy,college,university,center,centre,clinic,hospital,office,offices,store,shop,restaurant,cafe,hotel,inn,farm,farms,warehouse,bank,club,society,foundation,fund,city,county,township,borough,department}';
  v text; seg text; rest text; w text[]; i int; n int; out text; comma boolean; full_name boolean := p_full;
begin
  -- A company: its last word is nobody's name, and it may hold a first one.
  if p_name ~* '^\s*the\s|[\s,](l\.?l\.?[cp]|pllc|inc|corp|co|ltd)\M' then return null; end if;
  -- "Pat Lee n Sam", "Pat 'n' Sam Lee" ("Pat N Lee" is a middle initial)
  v := regexp_replace(coalesce(p_name, ''), '\s([''‘’][nN][''’]?|[nN][''’]|[ny])\s+', ' & ', 'g');
  v := regexp_replace(v, '[\n\r\t]+', ' | ', 'g');
  v := btrim(regexp_replace(v, '\([^)]*\)?|\[[^\]]*\]?|\{[^}]*\}?|"[^"]*"?|“[^”]*”?|(^|\s)[''‘][^''’]*[''’]?(?=\s|$)', ' ', 'g'));
  v := garage_clean_text(v, 'name');
  if v is null then return null; end if;
  v := translate(v, E'\u2010\u2011\u2212\ufe63\uff0d\u00ad\u200b\u200c\u200d\u2060', '-----');
  -- "Mrs. Pat" is one word, and it may be a first name; "Mr. & Mrs. Lee" is a last name.
  if lower(v) like 'mr%' then
    if v ~* '^mr\.?\s*(&|\+|/|and)\s*mrs\.?\s+\S+$' then full_name := false; end if;
    v := regexp_replace(v, '^mr\.?\s*(&|\+|/|and)\s*(?=mrs\M)', '', 'i');
  end if;
  v := btrim(regexp_replace(v, k_title, '\1', 'gi'));
  -- "Pat Lee. Sam", "Pat Lee Jr. Sam"
  if position('. ' in v) > 0 then v := regexp_replace(v, '([[:alpha:]]{3})\.\s+', '\1 | ', 'g'); end if;
  v := regexp_replace(v, '(\s(jr|sr|ii|iii|iv|esq))\M\.?\s+(?=[[:alpha:]])', '\1 | ', 'gi');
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
      -- "Pat Lee bookkeeper Sam": a word in small letters between the names, or four names, is a note.
      if n >= 3 and ((seg ~ '[[:upper:]]' and exists (select 1 from unnest(w[2:n-1]) x(t) where x.t ~ '^[[:lower:]]{2}' and x.t !~* k_particle))
         or (select count(*) from unnest(w) x(t) where x.t ~ '[[:alpha:]]{2}' and x.t !~* k_particle) >= 4) then return null; end if;
      out := w[n];
      i := n - 1;
      while i >= (case when full_name then 2 else 1 end) and w[i] ~* k_particle loop
        out := w[i] || ' ' || out;
        i := i - 1;
      end loop;
      if out ~ '\d' or out !~ '[[:alpha:]]{2}' or lower(out) = any (k_no_name) or (n >= 4 and w[n-1] = 'N') then return null; end if;
      return left(out, 40);
    end if;
  end loop;
  return null;
end $$;
revoke all on function garage_last_name(text, boolean) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- Everything the garage TV gets, for the sha256 of its link's code; {"on": false} for any other, or
-- when the owner turned the screen off. The keys below are all there is.
--
-- The crew views give rows only to a signed-in person, so for this one read the function reads them as
-- an active owner and puts the caller back after (an error puts it back too: the transaction is
-- undone). The TV is never signed in, and only the server's key may call this.
-- The candidates are picked from the tables first, on purpose too many (the views and lib/jobs decide
-- which count), because the views are quick for a few jobs and slow for all of them.
-- statement_timeout: the API reads a function's own and applies it to the call.
-- -----------------------------------------------------------------------------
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
  ), one as materialized ( -- (every name in one go: see garage_clean_text on patterns)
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
comment on function garage_screen_read(text) is
  'All the garage TV gets, for the sha256 of its link''s code ({"on": false} for any other). Called by the server''s own key only; no amount, phone, email, note, code or first name.';
revoke all on function garage_screen_read(text) from public, anon, authenticated;
grant execute on function garage_screen_read(text) to service_role;

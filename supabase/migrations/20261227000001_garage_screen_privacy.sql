-- =============================================================================
-- Garage screen: what is typed by hand in a street, a name or a message is cleaned more strictly before it
-- can reach the TV. The three functions of 20261226000001 are replaced; no table, row or permission changes.
-- =============================================================================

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
  -- (Postgres keeps the last 32 patterns ready and makes any other again, slowly: so the crew's cleaner, five
  -- patterns, is asked only of a text with an amount, and a text with no number skips what looks for one.)
  v text := btrim(regexp_replace(case when position('$' in t) > 0 then appointment_crew_text(t) else t end, '[\s\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\ufeff]+', ' ', 'g'));
  -- What is checked: every dash a phone or Word puts in is "-", and nothing invisible is between.
  c text := translate(v, E'\u2010\u2011\u2012\u2013\u2014\u2015\u2212\ufe58\ufe63\uff0d\u00ad\u200b\u200c\u200d\u2060', '----------');
  digits boolean := c ~ '\d';
  k_door constant text := '\m((garage|side|front|back|rear)\s+)?(doors?|garage|entry|entrance|openers?|access|keys?)(?![a-z]|\s+(rd|road|st|street|dr|drive|ln|lane|ct|court|ave|avenue|way|pl|place|blvd|cir|circle)(?![a-z]))';
  k_money constant text := '\d\s*%|\m(rebates?|discounts?|deposits?|financ\w*|payments?|invoices?|refunds?|coupons?|credits?|pric(e|es|ing)|costs?|fees?|tax(es)?|paid|pays?|margins?|commissions?|incentives?|promos?|promotion(s|al)?|bonus(es)?|reductions?|reduced|savings?|adjustments?|courtesy|goodwill|complimentary|allowances?|gifts?|percent|(sur)?charges?|interest|loans?|bill(ed|ing)|offers?|(sub)?totals?(?=\W*(\d|due|$))|balances?|amounts?|amt|ow(e|es|ed|ing)|due|(half|money|cash)\s+(off|back))\M';
begin
  if v is null or v = '' then return null; end if;
  if c <> translate(c, '$€£', '') then return null; end if;

  if p_kind = 'message' then
    -- Word for word the patterns of lib/garage/messages.ts (screen.test.ts compares them; corpus.json holds
    -- both to one list of messages).
    declare
      k_parts constant text[] := array[
        ['<day>', '(0?[1-9]|[12]\d|3[01])'],
        ['<month>', '(0?[1-9]|1[0-2])'],
        ['<named>', '(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sept?(ember)?|oct(ober)?|nov(ember)?|dec(ember)?)\.?'],
        ['<hour>', '(0?[1-9]|1[0-2])([:.][0-5]\d)?'],
        -- A number that ends here, and is not the start of a longer one ("302-555-0142").
        ['<end>', '(?!\d|[-./]\d)'],
        -- Three digits or more, whatever stands between them: "4451", "4 4 5 1", "4-4-5-1".
        ['<digits>', '\d([\W_]{0,3}\d){2,}'],
        ['<code>', '(codes?|\mpins?|\mcombos?|\mcombination|\mpass\W?word|\mlock\W?box|\mkey\W?(pad|box))(?![a-z])'],
        ['<wayin>', '\m(gates?|alarms?|doors?|entry|entrance|openers?|(pad|dead)?(locks?|bolts?))(?![a-z])'],
        ['<opens>', '(opens?|unlocks?|disarms?|enter|(get|let)(s|ting)?\s+([a-z]+\s+){0,2}in(to|side)?)(?![a-z])'],
        ['<is>', '(\W+(is|are|was|will\s+be|now|set|changed\s+to|to|the|new|still|uses?|using|with|w|by|at))*\W*']];
      k_no_code constant text := '(dress|zip|energy|iecc)\W?codes?(?![a-z])|\mqr\W?codes?(?![a-z]|\W+(is\W+)?\d{3})';
      k_refused_typed constant text[] := array[
        '<code><is>\d[\W_]{0,3}\d',
        '\m(safe|(pad)?lock)\s*(is|:|=)\W*\d\d?\W\d\d?\W\d\d?(?!\d)',
        '\m\d[\d,]*\s*(dollars?|bucks|usd)\M',
        '\d{3}[\W_]{1,4}\d{3}[\W_]{1,4}\d{4}',
        '[^\s@]+@[^\s@]+\.[a-z]{2,}'];
      -- Numbers that are no price, phone number or code: taken out before the rest is looked at.
      k_ordinary constant text[] := array[
        -- Days: 2026-12-24, 12-24-2026, "here 12-29-26", 12/24, 12/24/26, Dec 24-26 2026, 24 Dec 2026.
        '(?<![\d./-])20\d\d[-/.]<month>[-/.]<day>(?!\d|[-/.]\d)',
        '(?<![\d./-])<month>[-.]<day>[-.]20\d\d(?!\d|[-/.]\d)',
        '\m(here|closed|due|back)\s+<month>-<day>-\d\d<end>',
        '(?<![\d/])<month>/<day>(/(20)?\d\d)?(?!\d|/\d)',
        '(?<![a-z])<named>\s*<day>(st|nd|rd|th)?(\s*(-|to|and|&|through)\s*(<named>\s*)?<day>(st|nd|rd|th)?)?(,?\s*20\d\d)?(?!\d)',
        '(?<!\d)<day>\s+<named>(,?\s*20\d\d)?(?![a-z\d])',
        -- Times: 7 AM, 5:30, 9-11, 8-430, "at 1730", "back by 3.30" (never "12.30 each"), 24/7.
        '(?<![\d:.])<hour>(\s*(-|to)\s*<hour>)?\s*([ap]\.?m(?![a-z])|o.?clock)',
        '(?<![\d:])([01]?\d|2[0-3]):[0-5]\d(?!\d|:\d)',
        '(?<![\d:./-])(?<!\mis\s)<month>([:.]?(00|15|30|45))?-<month>([:.]?(00|15|30|45))?(?!\d|[-/.:]\d)',
        '\m(at|by|until|till|from|after|before)\s+([01]?\d|2[0-3])[0-5]\d<end>',
        '\m(lunch|breakfast|dinner|meeting|training|closed?|closing|leave|leaving|back|here)[^\d.]{0,12}\s(at|by|until|till)\s+(0?[1-9]|1[0-2])\.[0-5]\d(?!\d|\.\d|\s*(/|each|per|an?\s|dollars?|bucks|usd))',
        '(?<!\d)24/7(/365)?(?!\d)',
        -- Counts: 1,200 bags, 104 open jobs, 150 door sweeps, "knocked on 1,000 doors", 4.9 stars.
        '(?<![\d.])\d\.\d{1,2}[\s-]*stars?(?![a-z])',
        '(?<!\d)\d[\d,]*\s*(%|((open|new|more|full|empty|garage|attic|cellulose|fiberglass|foam|vent)\s+)?(bags?|boards?|box(es)?|baffles?|bales?|chutes?|cans?|tubes?|sq|sf|sqft|square|feet|foot|ft|cfm|jobs?|installs?|rolls?|batts?|houses?|homes?|ceilings?|miles?|people|pcs|pieces|lbs?|pounds|gallons?|hours?|hrs?|minutes?|mins?|days?|weeks?|years?|reviews?)(?![a-z]))',
        '(?<!\d)(\d{1,3},\d{3}|\d[05]00|\d{1,3})\s+((attic|garage|side|front|back|access|new|old|more)\s+)?doors(?![a-z])',
        '(?<!\d)(\d[\d,]*\s+)?doors?\s+(sweeps?|hangers?|prizes?|counts?|knocking)|blower\W?doors?|\mknock\w*\s+(on\s+)?([\w,]+\s+)?doors(?![a-z])|\mdoors\s+knocked(?![a-z])|\mopen\s+jobs(?![a-z])',
        -- Years, numbers with a name of their own, and a house in its street.
        '\m(in|since|year|we\s+open|christmas|thanksgiving|easter|spring|summer|fall|winter|season)\s+20\d\d<end>|(?<!\d)20\d\d\s+(building|energy|residential|fire|iecc|season|calendars?|goals?)(?![a-z])',
        '\m((trucks?|van|route|rte?|room|rm|form|osha|rack|bay|us|i|de|sr)\W{0,2}\d{1,4}|trailer\W{0,2}\d{1,3})<end>|\m401\s?k(?![a-z])|\m(call|dial)\s+911<end>',
        '(?<!\d)(?<!\d[\W_]{1,3})(?<!\m(gates?|alarms?|doors?|locks?|bolts?|safe|shed|entry|entrance|keypad|openers?)[\W_]{0,3}(is[\W_]{1,3})?)\d{1,5}(\s+(?!(is|are|was|for|at|to|the|on|in|by|and|opens?|unlocks?|gets?|lets?|works?|side|front|back|rear|main|doors?|gates?|garage|alarm|shed|shop|lock|codes?|safe)\M)([a-z][a-z.]*|\d+(st|nd|rd|th))){1,3}\s+(street|st|road|rd|avenue|ave|lane|ln|drive|dr|court|ct|circle|cir|terrace|trail|trl|boulevard|blvd|pike|highway|hwy|parkway|pkwy)(?![a-z])'];
      k_refused constant text[] := array[
        -- Money, and a phone number of seven digits or more.
        '\d[\d,]*\.\d{2}(?!\d)',
        '\d([ ().-]{0,4}\d){6,}',
        '\m(balance|paid|pays?|owe[sd]?|price|cost|bonus|deposit|total)(?![a-z])(\W+(is|of|was|now|due))*\W*\d[\d,]{2,}|\mjob:\s*\d{4}',
        -- After "code", "PIN" or "combination" however far on; within a few words of a gate, a door or an alarm.
        '<code>.*<digits>|<digits>\W.{0,25}<code>',
        '<wayin>.{0,25}<digits>|<digits>\W.{0,25}<wayin>|\m(front|back|side|rear)\s+(door|gate)\W*\d\d\W*$',
        -- What opens a place: "Safe is 4451", "Use 4451 to get in", "4451 gets you in", "Disarm with 4451".
        '\m(garage|safe|shed|shop|trailer|container|access|security\s+system|opens?|unlocks?|enter)(?![a-z])<is><digits>',
        '\m(to\s+(open|unlock|enter)|disarm|unlock|(get|let)(s|ting)?\s+([a-z]+\s+){0,2}in(to|side)?)(?![a-z]).{0,25}<digits>',
        '<digits>\W+(\w+\W+)?(to\W+)?<opens>|<digits>\W+((is|for|to)\W+(the\W+)?(garage|safe|shed|trailer|container)(?![a-z])|(garage|safe)\W*$)',
        '\mkeys?\s+((is|are|kept|left|hidden|stays?)\s+)*(under|behind|beneath)(?![a-z])',
        '\m(pass\W?word|wi\W?fi)(\W+(is|now|guest|pass|pwd?|login))*\W*\S*\d|\m(pass\W?word|wi\W?fi\W+(pass|pwd?))\s*(is\M|:|=)\W*(?!(on|in|at|with|by|down|new|not|now|changed|changing|expired|needed|required|the)\M)[a-z\d]'];
      rx text[] := array[array_to_string(k_refused_typed, '|'), array_to_string(k_ordinary, '|'), array_to_string(k_refused, '|')];
    begin
      for i in 1..array_length(k_parts, 1) loop
        for j in 1..3 loop rx[j] := replace(rx[j], k_parts[i][1], k_parts[i][2]); end loop;
      end loop;
      c := regexp_replace(c, k_no_code, 'dress', 'gi');
      if c ~* rx[1] or regexp_replace(c, rx[2], ' some ', 'gi') ~* rx[3] then return null; end if;
      return left(v, 90);
    end;
  end if;

  -- An amount, a phone number, an email; a code to get in, or where the key is.
  if (digits and c ~* '\d[\d,]*\.\d{2}(?!\d)|\m\d[\d,]*\s*(dollars?|bucks|usd)\M|\d([ ().-]{0,4}\d){6,}|\d{3}[\W_]{1,4}\d{3}[\W_]{1,4}\d{4}|[*]\s*\d{3}')
     or (position('@' in c) > 0 and c ~* '[^\s@]+@[^\s@]+\.[a-z]{2,}')
     or c ~* '(codes?|\malarm|\mlock\W?box|\mkey\W?(pad|box)|\mpass\W?word|\mcombo|\mcombination)(?![a-z])|\mkeys?\s+((is|are)\s+)?(under|in|behind|above|inside|with)\M' then return null; end if;

  if p_kind = 'place' then
    declare
      k_state constant text := '(de|pa|md|nj|delaware|pennsylvania|maryland|new\s+jersey)';
      k_road constant text[] := '{st,street,rd,road,ave,av,avenue,ln,lane,dr,drive,ct,court,cir,circle,blvd,boulevard,pl,place,pike,ter,terr,terrace,trl,trail,way,hwy,highway,pkwy,parkway,sq,square,aly,alley,loop,row,run,plz,plaza,tpke,turnpike,cv,cove,path,walk,crossing,xing}';
      -- Words that end a street's name after its road word: "Fox Run Ridge", "Mill Run Estates".
      k_area constant text[] := '{ridge,rdg,trace,trce,bend,bnd,commons,cmns,estates,ests,village,vlg,hill,hills,hl,hls,view,vw,vista,manor,mnr,landing,lndg,park,green,grn,pointe,heights,hts,meadow,meadows,mdws,woods,gardens,gdns,creek,crk,knoll,knolls,chase,hollow,holw,grove,valley,vly,station,mews,corner,corners,acres,falls,springs,summit,shores,overlook,extension,center,crest,farm,farms,mill,mills,gate,pass}';
      k_side constant text[] := '{n,s,e,w,ne,nw,se,sw,north,south,east,west,ext,extension}';
      k_flat constant text := '(apt|apartment|units?|ste|suite|no|num|lot|bldg|building|floor|fl|room|rm|trailer|trlr|ph)(?![[:alpha:]])';
      -- Notes. A gate, a key or a porch is one after "side" or "on" and before "on", "opens" or "unlocked"; else it
      -- ends a street's name ("5 Kings Gate", "5 Stone Gate Apt 3", "5 Kings Gate Newark"), and what follows is cut.
      k_thing constant text := '(doors?|gates?|porch|deck|entry|entrance|keys?|ring)(?![[:alnum:]])';
      k_note constant text := '((side|front|back|rear|main|on|by|at|in|near)\s+(the\s+)?' || k_thing || '|' || k_thing || '\s+(on|in|at|by|to|from|is|are|was|has|and|or|not|no|opens?|(un)?locked|locks?|closed|left|right|near|inside|outside|under|behind|around|works?|sticks?|stuck|broken|needs?|bell|twice|access|codes?|doors?|gates?|keys?)(?![[:alnum:]])|(c/o|w/|care of|attn|attention|ask|asks|call|text|see|contact|leave|knock|enter|use|using|with|for|under|behind|beware|please|notes?|hidden\s+(in|on|at|by|near|spare|keys?|codes?)|spare|(un)?locked|dogs?|owner|tenant|renter|wife|husband|son|daughter|balance|due|owes?|paid|unpaid)(?![[:alnum:]]))';
      w text[];
      n int;
      whole text := btrim(c);
      front text;
      house text;
      rest text;
    begin
      if digits then
        -- A ZIP of the region typed without its state is taken off: "Wilmington 19803", "12 Elm St, 19711".
        if whole ~ '\d{5}\W*$' and whole !~* ('\m(' || k_state || '|box)\W*\d{5}\W*$') then
          whole := regexp_replace(whole, '([[:alpha:].])[\s,]+(0[78]\d|1[5-9]\d|20[6-9]|21\d)\d\d\W*$', '\1');
        end if;
        -- "Unit 4, 12 Elm St": the flat first, then a street.
        front := substring(whole from '(?i)^(?:apt|apartment|unit|ste|suite|lot|bldg|building|trailer)[\s.#]{0,3}(?:[a-z]?-?\d{1,4}[a-z]?|[a-z])(?:\s*,\s*(?=\S)|\s+(?=\d+\s+[[:alpha:]]))');
        if front is not null and substr(whole, length(front) + 1) !~ '^\d' and lower(rtrim(substring(whole from '\S+$'), '.')) <> all (k_road) then front := null; end if;
        whole := substr(whole, coalesce(length(front), 0) + 1);
        house := substring(whole from '^\W*\d+[A-Za-z]?(?:\s*-\s*\d+[A-Za-z]?|\s+1/2)?\M,?\s*');
      end if;
      front := coalesce(front, ''); house := coalesce(house, '');
      rest := substr(whole, length(house) + 1);
      -- Every number in a street must be known for what it is, or it may be a code: the house, a flat, a road, a
      -- floor, a ZIP after its state. One more of two digits may stay ("12 Elm St 2"), not after "gate" or "pin".
      c := rest;
      if c ~* '\m(gate|pin)\s*(#|:|=|no\.?\M|number|pin|is\M|\d)' then return null; end if;
      if c ~ '\d' then
        c := regexp_replace(c, '\m' || k_state || '\W{0,3}\d{5}\W*$', '', 'i');
        if c ~* (k_door || '\D{0,15}\d|\d{3,}\W+((side|front|back|rear|main)\W+)?' || k_door) then return null; end if;
        c := regexp_replace(c, '#\s*\d{1,3}(?!\d)|\m' || k_state || '\W{0,3}\d{5}(?!\d)|\d+(st|nd|rd|th)\M'
          || '|\m(apt|apartment|units?|ste|suite|no|num|lot|bldg|building|floor|fl|room|rm|trailer|trlr|ph|rt|rte|route|hwy|highway|sr|cr|us|i|de|pa|md|nj|(county|state|township|twp)\s+(road|rd)|p.{0,3}o\.?\s+box)\W{0,3}([a-z]-?)?(\d{1,4}-)?\d{1,4}[a-z]?(?![\d-])', '', 'gi');
        if c ~* '^\W*\d|\d\D*\d\D*\d|\m(gates?|pin)(?![a-z])\D*\d|\m(porch|deck|ring)\W*\d' then return null; end if;
      end if;
      -- Then the street alone. After its house number: a road's number ("Route 52"), or the words up to "St", "Rd"
      -- and the like (the last of them within three words: "Old St Georges Rd"), with what its name ends in
      -- ("Fox Run Ridge"), or up to a comma, a dash or a note.
      if house = '' and (c ~ '\d' or whole ~* '^(c/o|care of|attn|ask|call|text|see|contact)(?![[:alpha:]])') then return null; end if;
      v := case when rest ~ '\d' then substring(rest from '(?i)^(?:(?:old|new|[nsew]|north|south|east|west|county|state|township|twp|us)\W+)*(?:road|rd|rt|rte|route|hwy|highway|us|i|sr|cr|de|pa|md|nj)\W{0,3}\d{1,4}[a-z]?(?![[:alnum:]])') end;
      if v is null then
        v := regexp_replace(rest, '\s*([,;:|()\[\]{}<>*!?=~"@_•·…]|--|\s-|-\s|\s(c/o|w/)).*$', '', 'i');
        w := string_to_array(v, ' ');
        if house <> '' then
          for i in 2 + coalesce((lower(rtrim(w[1], '.')) = any (k_side))::int, 0) .. cardinality(w) loop
            if lower(rtrim(w[i], '.')) = any (k_road) then
              if n is null or (i - n <= 4 and array_to_string(w[n+1:i-1], ' ') !~* ('(^|[\s.])' || k_note)) then n := i; end if;
            elsif i = n + 1 and w[n] !~ '\.$' and lower(rtrim(w[i], '.')) = any (k_area) and lower(coalesce(w[i+1], '')) <> 'of' then n := i;
            end if;
          end loop;
        end if;
        if n is not null then v := array_to_string(w[1:n], ' ');
        elsif house <> '' and v ~* ('^(' || k_door || '|' || k_thing || '|(is|opens?|unlocks?)\M)') then return null;
        else v := regexp_replace(v, '(' || case when house = '' then '[\s.]' else '(^|[\s.])' end || ')' || k_note || '.*$', '', 'i');
          -- (A flat or a town after the gate is looked at below.)
          v := regexp_replace(v, '(\S\s' || k_thing || '(\s(' || array_to_string(k_area, '|') || ')(?![[:alnum:]]))?).*$', '\1', 'i');
        end if;
        if v = '' then return null; end if;
      end if;
      rest := substr(rest, length(v) + 1);
      if rest <> '' then
        -- "Newark (Pike Creek)" is a town; "Pat Lee, Test St" is no street.
        if house = '' and rest ~ '^\s*\(' and string_to_array(lower(btrim(rest, ' ().')), ' ') <@ (k_road || k_area || k_side) then v := v || rest;
        elsif house = '' and rest ~* '^\W.*\m(st|street|rd|road|ave|avenue|ln|lane|dr|drive|ct|court|blvd|pike|hwy)\M' then return null;
        end if;
        -- "14 High St West"; in "14 High St West Chester PA" the word is the town's.
        if lower(rtrim(split_part(ltrim(rest), ' ', 1), '.,;')) = any (k_side)
           and (rest !~* '^\s*(north|south|east|west)\s+[[:alpha:]]{2}' or rest ~* ('^\s*[[:alpha:]]+\s+(' || k_note || '|' || k_thing || '|' || k_flat || ')')) then
          v := v || substring(rest from '^\s*[[:alpha:]]+\.?');
          rest := substr(whole, length(house || v) + 1);
        end if;
        -- Its flat, and a town with its state.
        v := v || coalesce(substring(rest from '(?i)^\.?(?:[\s,.-]*(?:(?:apt|apartment|units?|ste|suite|no|num|lot|bldg|building|floor|fl|room|rm|trailer|trlr|ph)[\s.#:-]{0,3}(?:[a-z]?-?(?:\d{1,4}-)?\d{1,4}(?:-?[a-z])?|[a-z])(?![[:alnum:]])|#\s*[a-z]?-?\d{1,4}[a-z]?(?![[:alnum:]])|(?:\d+(?:st|nd|rd|th)|ground|first|second|third|top)\s+(?:floor|fl)(?![[:alnum:]])|(?:\d{1,2}[a-z]?|[a-z]-?\d{1,2}|rear|upper|lower|basement)(?=\W*(?:$|,))))+'), '');
        rest := substr(whole, length(house || v) + 1);
        if position(',' in rest) > 0 and rest !~* ('[\s,]' || k_note) then
          v := v || coalesce(substring(rest from '(?i)^\.?,\s*(?:[[:alpha:]][[:alpha:] .''-]{1,30}[\s,]\s*)?' || replace(k_state, '(', '(?:') || '\W{0,3}(?:\d{5}(?:-\d{4})?)?$'), '');
        end if;
      end if;
      v := house || v;
      if length(v) < length(whole) and substr(whole, length(v) + 1) !~ '^\.?$' then v := rtrim(v, ' ,.;:-'); else v := whole; end if;
      v := front || v;
    end;
    return left(v, 80);
  end if;

  if c ~* '\m(gate|pin)(?![a-z])' then return null; end if;
  if (p_kind = 'words' and c ~* k_money) or (digits and c ~* (k_door || '\D{0,15}\d([\W_]{0,3}\d){3,}')) then
    -- Work and sizes that only read like money or a door's code: "Bonus Room", "Garage Ceiling 1,200 sq ft".
    c := regexp_replace(c, '\mbonus\s+(rooms?|rm|area)\M|\m(sound|noise|heat\s+loss|air\s+leakage|moisture)\s+reductions?\M|\mreduced\s+depth\M|\d\s*%\s+recycled\M|\m(damper|door|hatch|duct|vent)\s+adjustments?\M|(\m100|\mdense\s+pack\s[^%]*)\s*%(?!\s*off)|\d[\d,]*\s*(sq|sf|s\.f|sqft|square|ft|feet|lf|(bd|board)\s+(ft|feet))\M|\mattic\s+(doors?|hatch|access)\M|\m\d{1,2}:\d\d\M', ' some ', 'gi');
    if (p_kind = 'words' and c ~* k_money) or c ~* (k_door || '\D{0,15}\d([\W_]{0,3}\d){3,}') then return null; end if;
  end if;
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
  k_title constant text := '(^|[&+/;,]\s*|\m(and|or)\s+)((mr|mrs|ms|miss|mx|dr|rev|prof)\M\.?\s*|(fr|pastor|father|sister|brother|reverend|doctor|professor|rabbi|imam|deacon|elder|bishop|coach|judge|officer|chief|major|sgt|sergeant|lt|capt|captain|col|mom|mother|dad|aunt|uncle|grand(mom|ma|mother|pop|pa|father))\.?\s+(?=[[:alpha:]]))';
  k_particle constant text := '^(van|von|de|del|della|di|da|dos|du|la|le|los|las|st\.?|mac|mc|den|der|ten|ter|bin|ibn|el|al)$';
  -- Last words that name a company, a household or an office's tag ("Pat Lee NEW"), not a person.
  k_no_name constant text[] := '{family,families,household,residence,estate,estates,trust,trusts,trustees,uad,new,vip,repeat,returning,referral,warranty,callback,pending,hold,cancelled,canceled,rescheduled,estimate,quote,job,install,lead,prospect,customer,client,commercial,residential,rental,rentals,tenants,'
    || 'deposit,balance,paid,unpaid,owes,due,rebate,refund,credit,financed,invoice,discount,home,homes,house,houses,housing,builders,building,buildings,construction,contracting,contractors,development,developers,developments,management,mgmt,property,properties,realty,investments,holdings,'
    || 'group,partners,partnership,associates,association,hoa,condo,condos,condominium,condominiums,apartments,apts,company,companies,enterprises,industries,services,service,solutions,systems,insulation,roofing,remodeling,renovations,restoration,plumbing,electric,electrical,heating,hvac,landscaping,design,designs,'
    || 'church,temple,chapel,ministries,ministry,parish,school,academy,college,university,center,centre,clinic,hospital,office,offices,store,shop,restaurant,cafe,hotel,inn,farm,farms,warehouse,bank,club,society,foundation,fund,city,county,township,borough,department}';
  -- Names of buildings that are last names too, and ordinary first names, to tell "Pat Church" from "Grace Church".
  k_either constant text[] := '{church,temple,parish,house,friend}';
  k_first constant text[] := '{aaron,adam,alan,albert,alex,alice,amanda,amy,andrea,andrew,andy,angela,ann,anna,anne,anthony,art,arthur,ashley,barbara,ben,benjamin,beth,betty,bill,bob,brandon,brenda,brian,bruce,carl,carol,caroline,catherine,charles,cheryl,chris,christine,christopher,cindy,craig,cynthia,dan,daniel,dave,david,dawn,deb,debbie,deborah,debra,'
    || 'dennis,diana,diane,don,donald,donna,dorothy,doug,douglas,ed,eddie,edward,eileen,elaine,elizabeth,ellen,emily,emma,eric,erin,evelyn,frank,fred,gail,gary,george,gerald,gloria,greg,gregory,greta,heather,helen,henry,howard,jack,jacob,james,jan,jane,janet,janice,jason,jean,jeff,jeffrey,jen,jennifer,jerry,jessica,jill,jim,jimmy,'
    || 'joan,joe,john,jon,jonathan,jose,joseph,josh,joshua,joyce,juan,judith,judy,julia,julie,justin,karen,kate,katherine,kathleen,kathy,keith,kelly,ken,kenneth,kevin,kim,kimberly,kyle,larry,laura,lauren,lawrence,leslie,linda,lisa,liz,lori,louise,maria,marie,marilyn,mark,martha,martin,mary,matt,matthew,megan,melissa,michael,michelle,mike,'
    || 'nancy,nathan,nicholas,nick,nicole,pam,pamela,pat,patricia,patrick,paul,paula,peggy,peter,phil,philip,rachel,ralph,ray,raymond,rebecca,rich,richard,rick,rob,robert,robin,roger,ron,ronald,rose,russell,ruth,ryan,sally,sam,samantha,samuel,sandra,sara,sarah,scott,sean,sharon,shirley,stephanie,stephen,steve,steven,sue,susan,ted,teresa,terry,'
    || 'theresa,thomas,tim,timothy,tina,todd,tom,tony,tracy,tyler,valerie,vicki,victor,victoria,vincent,virginia,walter,wayne,wendy,william}';
  v text; seg text; rest text; w text[]; i int; n int; out text; comma boolean; full_name boolean := p_full; titled boolean := false;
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
  -- "Mrs. Pat" is one word, and it may be a first name; "Mr. & Mrs. Lee" is a last name. After a title a last
  -- name of two parts is whole: "Mr. Van Dyke".
  if v ~* k_title then
    if v ~* '^(mr|mrs|ms|dr|rev|prof)\.?\s*(&|\+|/|and\M)\s*(mr|mrs|ms|dr|rev|prof)\M\.?\s+\S+$' then full_name := false; end if;
    v := regexp_replace(v, '^(mr|mrs|ms|dr|rev|prof)\.?\s*(&|\+|/|and\M)\s*(?=(mr|mrs|ms|dr|rev|prof)\M)', '', 'i');
    rest := btrim(regexp_replace(v, k_title, '\1', 'gi'));
    titled := left(rest, 3) <> left(v, 3);
    v := rest;
  end if;
  -- "Pat Church", "Church, Pat", a last name field with "Church": a person. "Grace Church" may be a church.
  w := regexp_split_to_array(lower(v), '[\s,.]+');
  if w && k_either then
    if not p_full and cardinality(w) = 1 then return v; end if;
    if p_full and (cardinality(w) = 2 or (cardinality(w) = 3 and length(w[2]) = 1)) then
      if position(',' in v) = 0 and w[1] = any (k_first) and w[cardinality(w)] = any (k_either) then return substring(v from '\S+$'); end if;
      if v ~ '^[[:alpha:]]+,' and w[1] = any (k_either) and w[2] = any (k_first) then return split_part(v, ',', 1); end if;
    end if;
  end if;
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
      -- "Pat Lee bookkeeper Sam": a word in small letters between the names is a note, and so is one before a
      -- first name ("Pat Lee Bookkeeper Sam"); "Maria Elena Lopez Garcia" is Garcia.
      if n >= 3 and ((seg ~ '[[:upper:]]' and exists (select 1 from unnest(w[2:n-1]) x(t) where x.t ~ '^[[:lower:]]{2}' and x.t !~* k_particle))
         or ((select count(*) from unnest(w) x(t) where x.t ~ '[[:alpha:]]{2}' and x.t !~* k_particle) >= 4 and (n > 4 or lower(w[n]) = any (k_first)))) then return null; end if;
      out := w[n];
      i := n - 1;
      -- ("Mr. Al Becker": a first name.)
      while i >= (case when full_name and not titled then 2 else 1 end) and w[i] ~* k_particle and not (titled and i = 1 and lower(w[i]) = 'al') loop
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
  ), one as materialized ( -- (every name in one go, then every place, then the rest: see garage_clean_text on patterns)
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
  ), places as materialized (
    select x.t, garage_clean_text(x.t, 'place') as c
      from (select o.street as t from one o union select o.city from one o
            union select b.v ->> 'street' from one o, jsonb_array_elements(o.bookings) b(v)
            union select a.city from one o, jsonb_array_elements(o.bookings) b(v) join appointments a on a.id = (b.v ->> 'appointment_id')::uuid) x
     where x.t is not null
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
           'street', case when s.show_street then (select p.c from places p where p.t = o.street) end,
           'town', (select p.c from places p where p.t = o.city),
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
                                        'street', case when s.show_street then (select p.c from places p where p.t = b.v ->> 'street') end,
                                        'town', (select p.c from places p where p.t = a.city),
                                        'crew', (select garage_clean_text(c.name) from crews c where c.id = a.crew_id),
                                        'parts', coalesce((select jsonb_agg(q.part order by q.i) from (select garage_clean_text(p.t) as part, p.i from jsonb_array_elements_text(b.v -> 'crew_parts') with ordinality p(t, i)) q where q.part is not null), '[]'))
                                      order by b.i)
                                 from jsonb_array_elements(o.bookings) with ordinality b(v, i)
                                 left join appointments a on a.id = (b.v ->> 'appointment_id')::uuid), '[]')
         ) order by o.job_id), '[]')
    into v_rows from one o;

  -- The booked installs that are on no job, which the crew app lists too.
  with one as materialized (
    select l.*, garage_last_name(l.customer_name, true) as last_name from crew_appointment_view l where l.appointment_id = any (v_loose) and l.job_id is null
  ), places as materialized (
    select x.t, garage_clean_text(x.t, 'place') as c from (select o.street as t from one o union select o.city from one o) x where x.t is not null
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'key', left(md5(v.appointment_id || s.token_hash), 12), 'kind', 'loose', 'booked', true, 'status', 'scheduled',
           'scheduled_start', (v.starts_at at time zone business_time_zone())::date, 'scheduled_days', 1, 'started_at', null, 'completed_at', null,
           'last_name', case when s.show_last_name then v.last_name end,
           'street', case when s.show_street then (select p.c from places p where p.t = v.street) end,
           'town', (select p.c from places p where p.t = v.city),
           'crew', (select garage_clean_text(c.name) from crews c where c.id = v.crew_id),
           'job_types', '[]'::jsonb, 'products', '[]'::jsonb, 'work', '[]'::jsonb, 'materials', '[]'::jsonb,
           'visits', jsonb_build_array(jsonb_build_object(
             'days', jsonb_build_array((v.starts_at at time zone business_time_zone())::date), 'starts_at', v.starts_at, 'timeframe', garage_clean_text(v.timeframe),
             'street', null, 'town', null, 'crew', (select garage_clean_text(c.name) from crews c where c.id = v.crew_id),
             'parts', coalesce((select jsonb_agg(q.part order by q.i) from (select garage_clean_text(p.t) as part, p.i from unnest(v.crew_parts) with ordinality p(t, i)) q where q.part is not null), '[]')))
         ) order by v.starts_at, v.appointment_id), '[]')
    into v_loose_rows from one v;

  perform set_config('request.jwt.claim.sub', v_claim, true);
  return jsonb_build_object(
    'on', true,
    'show', jsonb_build_object('last_name', s.show_last_name, 'street', s.show_street),
    'messages', coalesce((select jsonb_agg(m.body order by m.created_at, m.id)
                            from (select garage_clean_text(g.body, 'message') as body, g.created_at, g.id from garage_messages g where g.last_day is null or g.last_day >= v_today) m
                           where m.body is not null), '[]'),
    'jobs', v_rows || v_loose_rows);
end $$;

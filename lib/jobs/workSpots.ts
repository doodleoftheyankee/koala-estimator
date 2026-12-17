// Where a line of work goes on the house drawing (components/house/HouseDrawing.tsx: the field tech sheet and the customer's proposal): the
// attic, the air sealing, the rim joists, the attic stairs or hatch, the bath fans, the baffles at the
// eaves, the walls, the kneewalls, the crawl space, the basement walls or the garage. Read from the
// line's part and its words (a ticket's "Closed Cell 2" LP" says nothing of where; "Closed cell foam on
// the basement rim joists" does), in any case and spacing.
//
// The spot is the line's subject, never a word in passing. What the line is comes from the first of its
// part, then each clause of its words, that says: insulation (a material, or insulating), a feature
// (the attic stairs or hatch, the bath fans, the baffles) or air sealing. Then:
//  - insulation goes where it is put: the feature it insulates at the attic or naming no place, the
//    object of its insulating ("insulate the attic hatch", "insulate the hatch cover"), never one beside
//    it or where it goes ("batts with baffles", "baffles included", "over the attic floor around the bath
//    fans"); else the place the line names (the hatch, the bath fans or the air sealing it also mentions
//    are incidental); with none, blown or loose fill is the attic's and dense pack the walls'; else no
//    spot;
//  - a feature is its own spot, but a hatch, a door or stairs is the attic's only at the house's attic:
//    a line that names another place (the crawl space's hatch, a garage attic's hatch, a kneewall
//    attic's door, the bulkhead) is that place's, or on no spot; stairs are the attic stairs only with
//    the attic, a pull-down or a ladder named, and a stairway's wall is a wall; a dryer's, a range
//    hood's, a kitchen's or another room's exhaust (a laundry's, a mudroom's, "garage exhaust fan",
//    "exhaust fan in the basement") is never the bath fans, nor is an attic's ventilation fan ("attic
//    exhaust fan", "gable vent fan", "solar powered attic vent fan"); the house's attic hatch in the
//    garage ceiling is still the attic stairs;
//  - air sealing is the drawing's air sealing (at the attic floor) when it is at the attic (its floor,
//    bypasses, top plates), else the place it names (the basement rim joists, the crawl space);
//  - a line that is none of these is the place it names.
// The place a line names is its subject's: its part's, else the clause of its words that says the work
// (up to any word that leaves a place out or says how to get in), else its other clauses. A clause that
// leaves a place out ("garage attic not included", "crawlspace by others") or says how to get to the
// work ("access is in the garage", "enter through the basement", "keep the basement door closed") names
// none. A particular place beats a plain one only where it says which attic or walls they are ("garage
// walls", "crawl space walls", "attic over the garage", "garage attic" are the garage's and the crawl
// space's, in the part or in one clause with the plain one; "attic above the kneewalls" is the attic,
// "exterior walls, garage side too" the walls; once the words name the attic or the walls themselves,
// or say the work at the part's ("Attic Insulation: blow R-49 cellulose") or with a material that puts
// it there (blown: the attic; dense pack: the walls), a later clause's garage attic or walls is more
// work beside them, "R-49 house attic, R-30 garage attic", "blow R-49, garage attic R-30", when it
// says more work of its own (it adds, "including", "plus", "also", "too", says work, or an amount of
// the kind the work's clause said); one before the work's, or that only says where, says which
// ("Garage attic: blow R-38", "blow R-38, garage attic 600SQFT"; the kneewalls of a room over the
// garage are the kneewalls), and the walls or rim joists of a basement are those of the basement the
// part names. Between two particular places in clauses after the work,
// the most particular; else the first named. A place the drawing does not have (a basement ceiling, a
// cathedral ceiling, the basement with no walls named, a floor over a porch or an overhang, a bay
// window, a mobile home's belly, a flat roof, the slopes) is on no spot, as is a line that does not say
// where: it is still on the work order, numbered, with no marker; never guessed from the material alone
// ("Fiberglass", "Batts", "Blow cellulose into the floor over the porch"). A line whose part is the place
// it is for (a Koala quote's area: "Attic", "Exterior walls", "Commercial area") is read with
// { fromMaterial: false }: its area says where, so neither its material (blown is the attic's, dense
// pack the walls') nor plain air sealing puts it on a spot its area and words do not name; a commercial
// area's blown fiberglass is on no spot. Pure.

export const WORK_SPOTS = [
  'attic',
  'air_sealing',
  'rim_joist',
  'attic_stairs',
  'bath_fan',
  'baffles',
  'walls',
  'kneewall',
  'crawl_space',
  'basement_walls',
  'garage',
] as const;
export type WorkSpot = (typeof WORK_SPOTS)[number];

/** The drawing's legend words for each spot (a feature, the air sealing, the attic's insulation, a place). */
export const SPOT_LABELS: Record<WorkSpot, string> = {
  attic: 'Attic insulation',
  air_sealing: 'Air sealing',
  rim_joist: 'Rim joists',
  attic_stairs: 'Attic stairs',
  bath_fan: 'Bath fans',
  baffles: 'Baffles',
  walls: 'Walls',
  kneewall: 'Kneewalls',
  crawl_space: 'Crawl space',
  basement_walls: 'Basement walls',
  garage: 'Garage',
};

/** Each spot as a place only: for a line whose part already says what the work is (two lines of one part told apart). */
export const PLACE_LABELS: Record<WorkSpot, string> = { ...SPOT_LABELS, attic: 'Attic' };

/** The attic, and what says a stair is the attic's (a pull-down, a ladder). */
const ATTIC = /\battics?\b/;
const ATTIC_WAY = /\battics?\b|\bpull ?downs?\b|\bladders?\b/;
/**
 * A bathroom, and the exhausts that are not one's: a dryer's, a range hood's, a kitchen's, a laundry's, a
 * utility room's, a mudroom's (a roof hood is where a bath fan vents to); and a fan named as another
 * room's ("garage exhaust fan", "exhaust fan in the basement", "crawl space vent fan"), never one only
 * vented past it ("vent the exhaust fan out the gable on the garage side").
 */
const BATH = /\bbath(room)?s?\b/;
const OTHER_EXHAUST = /\b(dryers?|ranges?|kitchens?|stoves?|cooktops?|laundry|laundries|utility rooms?|mud ?rooms?)\b/;
const ROOM = String.raw`(garages?|basements?|crawl ?spaces?|crawl)`;
const OTHER_ROOM_FAN = new RegExp(String.raw`\b${ROOM} (exhaust|vent) ?fans?\b|\b(exhaust|vent) ?fans? (in|for|of|at) (the )?${ROOM}\b`);
/** The garage's own attic ("garage attic", "attic over the garage"), not the house's attic reached from the garage. */
const GARAGE_ATTIC = /\bgarage attics?\b|\battics? (over|above) (the )?garages?\b/;
/**
 * Not right before an attic's ventilation fan's words ("attic exhaust fan", "gable vent fan", "solar
 * powered attic vent fan", "power vent fan", "roof exhaust fan"): those ventilate the attic, never a bath.
 */
const NOT_ATTIC_FAN = String.raw`(?<!\b(?:attic|gable|roof|solar|power(?:ed)?|whole ?house) )`;

/** A feature: its words, and when they are that feature (read against the whole line). */
interface Feature {
  spot: WorkSpot;
  re: RegExp;
  when?: (text: string) => boolean;
}

/** The features: each is its own spot (an insulated cover for the hatch is the attic stairs'). */
const FEATURES: ReadonlyArray<Feature> = [
  // The attic's hatch, ladder, door or stair cover (a hatch at another place is that place's: see reading).
  { spot: 'attic_stairs', re: /\bstair ?covers?\b|\battic (stair|ladder|door|tent)s?\b(?! walls?\b)|\battic access (doors?|panels?|covers?|plugs?)\b|\bhatch(es)?\b|\bhatch ?master\b|\bscuttles?\b|\bpull ?downs?\b/ },
  // Stairs, a stairway or a staircase: the attic's with the attic, a pull-down or a ladder named; never the wall beside them.
  { spot: 'attic_stairs', re: /\bstair(s|ways?|cases?)\b(?! walls?\b)/, when: (t) => ATTIC_WAY.test(t) },
  // A bath fan, or an exhaust or vent fan with no other's named: never an attic's ventilation fan, nor another room's.
  {
    spot: 'bath_fan',
    re: new RegExp(String.raw`\bbath(room)? ?fans?\b|${NOT_ATTIC_FAN}\b(exhaust|vent) ?fans?\b|${NOT_ATTIC_FAN}\bfan vents?\b|${NOT_ATTIC_FAN}\bexhaust (vents?|ducts?)\b`),
    when: (t) => BATH.test(t) || (!OTHER_EXHAUST.test(t) && !OTHER_ROOM_FAN.test(t)),
  },
  { spot: 'baffles', re: /\bbaffl(e|es|ed|ing)\b|\beaves\b|\bsoffit vents?\b|\brafter vents?\b/ },
];

/** The features a line can be (those whose words are that feature in it). */
const featuresOf = (text: string) => FEATURES.filter((f) => !f.when || f.when(text));

/** Insulation: a material, or insulating ("insulated", as in an insulated cover, is not). */
const INSULATION =
  /\bfiberglass\b|\bcellulose\b|\bbatts?\b|\bblown\b|\bblow(s|ing)?\b|\bloose ?fill\b|\binsulation\b|\binsulate\b|\bclosed ?cell\b|\bopen ?cell\b|\bspray(ed)? ?foam\b|\bspf\b|\bdense ?pack(ed|ing)?\b|\bdrill (and )?fill\b|\b(rock|mineral) ?wool\b|\b(foam|rigid) ?boards?\b/;

const AIR_SEALING = /\bair ?seal(s|ed|ing)?\b|\bseal(s|ed|ing)? (the |all )?(attic )?(by ?pass(es)?|top plates?|penetrations?|attic floor)\b|\bby ?pass(es)?\b|\btop plates?\b/;

/** Air sealing that is the drawing's air sealing (at the attic floor). */
const AT_ATTIC_FLOOR = /\battics?\b|\bby ?pass(es)?\b|\btop plates?\b|\bceiling plane\b/;

/** The places the drawing does not have (see PLACES). */
const NOT_DRAWN = new RegExp(
  [
    String.raw`\bbasement ceilings?\b|\b(cathedral|vaulted|sloped) ceilings?\b|\bbulkheads?\b`,
    // A floor, but the attic's ("attic floor", "floor of the attic") and a floor's walls or ceiling ("second floor walls", "top floor ceiling").
    String.raw`(?<!\battics?( s)? )\bfloors?\b(?! (of|in) (the )?attics?\b)(?!( [a-z0-9]+){0,2} (walls?|ceilings?|attics?|knee ?walls?)\b)(?! boards?\b)`,
    String.raw`\boverhangs?\b|\bcantilever(ed|s)?\b|\bbay windows?\b|\bbell(y|ies)\b|\bporch (ceilings?|roofs?|floors?)\b`,
    String.raw`\bflat roofs?\b|\bslopes?\b|\broof ?lines?\b|\bsun ?rooms?\b`,
  ].join('|'),
);

/**
 * The particular places, the most particular first; null: a place the drawing does not have; basement: a
 * basement with nothing more said (not drawn, but its walls and rim joists are). "Crawl" alone is the
 * crawl space ("insulate the crawl"), never crawling somewhere ("crawl to the eaves").
 */
const PLACES: ReadonlyArray<[WorkSpot | 'basement' | null, RegExp]> = [
  ['crawl_space', /\bcrawl ?spaces?\b|\bcrawl\b(?! (to|into|through|over|under|along|across|around|back|up|down|out|in|on|from)\b)/],
  ['rim_joist', /\brim ?joists?\b|\brims?\b|\bband joists?\b|\bsill (plates?|box(es)?)\b/],
  // The kneewalls before the garage: "the kneewalls of the room over the garage" are the kneewalls.
  ['kneewall', /\bknee ?walls?\b/],
  ['garage', /\bgarages?\b/],
  // The basement's walls: the foundation's, or the basement with walls named (not its ceiling).
  ['basement_walls', /\b(basement|foundation) walls?\b|\bbasements?\b(?! ceilings?\b)(?=.*\bwalls?\b)|\bwalls?\b.*\bbasements?\b(?! ceilings?\b)/],
  // Not drawn: a basement ceiling, a cathedral ceiling, a bulkhead; a floor (over a porch, an overhang,
  // a bay window's; never the attic's, nor a floor's walls or ceiling, which are the walls and the
  // attic), an overhang, a cantilever, a bay window, a mobile home's belly, a porch's ceiling or roof, a
  // flat roof, the slopes or the roof line, a sunroom.
  [null, NOT_DRAWN],
  ['basement', /\bbasements?\b/],
];

/** The plain places: the first named is the line's. */
const PLAIN_PLACES: ReadonlyArray<[WorkSpot, RegExp]> = [
  ['attic', /\battics?\b/],
  ['walls', /\bwalls?\b|\bwall cavit(y|ies)\b/],
];

/** Where insulation goes when the line names no place: blown or loose fill in the attic, dense pack in the walls. */
const IMPLIED: ReadonlyArray<[WorkSpot, RegExp]> = [
  ['attic', /\bblown\b|\bblow(s|ing)?\b|\bloose ?fill\b/],
  ['walls', /\bdense ?pack(ed|ing)?\b|\bdrill (and )?fill\b/],
];

/** Words as the rules read them: lower case, hyphens, quotes and other marks as spaces, one space between words. */
export function spotWords(text: string | null | undefined): string {
  return (text ?? '')
    .toLowerCase()
    .replace(/[\u2010-\u2015\-_/\\]+/g, ' ')
    .replace(/[^a-z0-9\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The clauses of a line's words, as written: up to a comma, a semicolon, a full stop, "and", "then", or
 * a word that adds more work beside, which starts the next ("including", "plus", "as well as", "also";
 * "not including" leaves out, and stays in its clause).
 */
export const clauses = (words: string | null | undefined): string[] =>
  (words ?? '')
    .split(/[,;:]|\.(?:\s|$)|\band\b|\bthen\b|(?<!\bnot\s+)(?=\b(?:including|plus|as well as|also)\b)/i)
    .map(spotWords)
    .filter(Boolean);

/** A clause that adds more work beside the work said before it ("also blow R-38 in the garage attic", "including the attic over the garage", "garage walls too"). */
const ADDS = /^(including|plus|as well as|also)\b|\b(too|as well)$/;
/** Amounts a clause says: an area, a length, an R-value. */
const AMOUNTS = [/\b\d[\d ]*(sq ?f(ee|oo)?t|sqft|sf|square f(ee|oo)t)\b/, /\b\d[\d ]*(ln ?f(ee|oo)?t|lnft|lin ?f(ee|oo)?t|linft|lf|linear f(ee|oo)t)\b/, /\br ?\d+\b/];
/**
 * A clause after the work's that says more work of its own, not which place the work is: it adds
 * ("also", "including", "too"), says work ("blow R-38", "remove the old insulation"), or an amount of
 * the kind the work's clause already said ("R-49 ..., garage attic R-30", "... 1050SQFT, garage attic
 * 300SQFT"). "Blow R-38, garage attic 600SQFT" says which: the garage attic's.
 */
const saysMore = (seg: string, work: string): boolean =>
  ADDS.test(seg) || INSULATION.test(seg) || AIR_SEALING.test(seg) || REMOVAL.test(seg) || AMOUNTS.some((re) => re.test(seg) && re.test(work));

/** Words that leave a place out of the work ("garage attic not included", "crawl space by others", "do not touch the walls"). */
const LEAVES_OUT = /\b(not|no|never|without|except|excluding|exclude[sd]?|separate(ly)?|by others|don t|doesn t|won t)\b/;
/** Words that say how to get to the work, not where it is ("attic access is in the garage", "enter through the basement", "keep the basement door closed"). */
const GETTING_IN = /\b(access(es|ed|ing)?|through|thru|via|enter(s|ed|ing)?|keep)\b/;
/** A clause up to the first word that leaves a place out (or, with getIn, says how to get in). */
function upTo(seg: string, getIn = false): string {
  const at = [LEAVES_OUT.exec(seg)?.index, getIn ? GETTING_IN.exec(seg)?.index : undefined].filter((i): i is number => i !== undefined);
  return at.length ? seg.slice(0, Math.min(...at)).trim() : seg;
}

type What = { kind: 'feature'; spot: WorkSpot } | { kind: 'insulation' } | { kind: 'air_sealing' };

/** What a piece of a line (seg) says the work is: the first of a feature, insulation or air sealing it names. */
function whatIn(seg: string, text: string): What | null {
  let first: { at: number; what: What } | null = null;
  const see = (re: RegExp, what: What) => {
    const m = re.exec(seg);
    if (m && (!first || m.index < first.at)) first = { at: m.index, what };
  };
  for (const f of featuresOf(text)) see(f.re, { kind: 'feature', spot: f.spot });
  see(INSULATION, { kind: 'insulation' });
  see(AIR_SEALING, { kind: 'air_sealing' });
  return (first as { what: What } | null)?.what ?? null;
}

/** A place as the rules read it: a spot, a basement with nothing more said, one the drawing does not have (null), or none (undefined). */
type Place = WorkSpot | 'basement' | null | undefined;

/** The place a text names: the most particular, else the first plain one; undefined: none. */
function placeIn(text: string): Place {
  const particular = PLACES.find(([, re]) => re.test(text));
  if (particular) return particular[0];
  const plain = PLAIN_PLACES.map(([spot, re]) => ({ spot, at: text.search(re) }))
    .filter((p) => p.at >= 0)
    .sort((a, b) => a.at - b.at)[0];
  return plain?.spot;
}

/** A place that is the line's for good: a particular one (or one not drawn), not the attic, the walls or a basement that a clause can say more of. */
const settled = (p: Place): boolean => p !== undefined && p !== 'attic' && p !== 'walls' && p !== 'basement';

/** A place on the drawing (a basement with nothing more said is not). */
const drawn = (p: Place): WorkSpot | null | undefined => (p === 'basement' ? null : p);

const WALLS = /\bwalls?\b/;
const rank = (p: Place) => PLACES.findIndex(([spot]) => spot === p);

/**
 * The place so far (cur), with what one more clause (seg) says: the attic is the garage's only with the
 * garage named in a clause with it ("garage attic", "attic over the garage"); the walls are the knee
 * walls, the basement's, or the garage's or the crawl space's walls only so named; a basement is its
 * walls or rim joists. Once the words have said the work at the attic or the walls themselves (named:
 * "house attic", "exterior walls", or the clause of the work at the part's attic, "Attic Insulation:
 * blow R-49"), a clause after the work that names the garage's or another's is more work beside them
 * ("R-30 garage attic", "garage walls too"), never which they are. Between two particular places in
 * clauses after the work (among), the most particular. Else the place so far.
 */
function merge(cur: Place, seg: string, among: boolean, named: boolean): Place {
  const next = placeIn(seg);
  if (next === undefined) return cur;
  if (cur === undefined) return next;
  switch (cur) {
    case 'attic':
      if (among && named) return cur;
      return next === 'garage' && ATTIC.test(seg) ? next : cur;
    case 'walls':
      if (next === 'basement') return 'basement_walls';
      if (among && named) return cur;
      if (next === 'kneewall' || next === 'basement_walls') return next;
      return (next === 'garage' || next === 'crawl_space') && WALLS.test(seg) ? next : cur;
    case 'basement':
      return next === 'basement_walls' || next === 'rim_joist' ? next : next === 'walls' ? 'basement_walls' : cur;
    default:
      return among && next !== 'attic' && next !== 'walls' && rank(next) < rank(cur) ? next : cur;
  }
}

/** A plain place (the attic, the walls) a clause names as it is. */
const plain = (p: Place): boolean => p === 'attic' || p === 'walls';

/**
 * The place of a line's subject: its part's, else the clause that says its work, else its other clauses
 * (see the top), each with whether it comes after the work's clause in the words. Once the work's clause
 * has said the work at the part's attic or walls, a later clause that says more work of its own (saysMore)
 * at the garage attic or garage walls is that, beside them ("Attic Insulation: blow R-49 fiberglass.
 * Garage attic R-30."); one before it, or one that only says where, still says which ("Attic Insulation:
 * garage attic: blow R-38", "blow R-38, garage attic 600SQFT"). implied: the attic or the walls the work's
 * material puts it in when its clause names no place (blown: the attic; dense pack: the walls); likewise
 * ("Install fiberglass blown-in to R-49 1050SQFT, garage attic 300SQFT").
 */
function placeOf(part: string, subject: string | null, others: ReadonlyArray<{ seg: string; after: boolean }>, implied: WorkSpot | null): Place {
  let at = placeIn(part);
  if (settled(at)) return at;
  // Whether a clause named the attic or the walls as they are; whether the work's clause said the work at them.
  let named = false;
  let workAt = false;
  for (const { seg, among, after } of [...(subject ? [{ seg: subject, among: false, after: false }] : []), ...others.map((o) => ({ ...o, among: true }))]) {
    const more = after && subject !== null && saysMore(seg, subject);
    const beside = at === undefined && more && implied !== null && placeIn(seg) === 'garage' && (implied === 'attic' ? ATTIC : WALLS).test(seg);
    at = beside ? implied : merge(at, seg, among, named || (workAt && more));
    if (!among && settled(at)) return at;
    if (!among && plain(at)) workAt = true;
    if (plain(at) && (beside || placeIn(seg) === at)) named = true;
  }
  return at;
}

/** The first of a set of rules a text matches (by where it matches). */
function firstOf(rules: ReadonlyArray<[WorkSpot, RegExp]>, text: string): WorkSpot | null {
  const hits = rules.map(([spot, re]) => ({ spot, at: text.search(re) })).filter((h) => h.at >= 0);
  return hits.sort((a, b) => a.at - b.at)[0]?.spot ?? null;
}

/**
 * Words between the insulation and a thing that put the thing beside it or say where the insulation goes
 * ("batts with baffles", "plus the bath fan covers", "over the attic floor around the bath fans"): the
 * thing is then not what is insulated.
 */
const NOT_OBJECT = /\b(with|plus|incl(udes?|uded|uding)?|also|as well as|in|into|on|onto|over|under|around|above|below|behind|beside|near|along|between|at|to|from|of|for|by|across|through|thru|inside|within)\b/;

/**
 * The feature a line insulates: the object of its insulation, in the part or the clause that says the
 * work ("insulate the attic hatch", "insulate the hatch cover with batts"; a bare "insulate" the next
 * clause's, "insulate and weatherstrip the attic stairs"), with nothing between that puts it beside or
 * says where ("batts with baffles", "blow cellulose over the attic floor around the bath fans"); else null.
 */
function insulatedFeature(pieces: ReadonlyArray<{ seg: string; next?: string | null }>, text: string): WorkSpot | null {
  for (const { seg, next } of pieces) {
    const ins = INSULATION.exec(seg);
    if (!ins) continue;
    const after = seg.slice(ins.index + ins[0].length).trim() || (next ?? '');
    const hit = featuresOf(text)
      .map((f) => ({ spot: f.spot, at: after.search(f.re) }))
      .filter((h) => h.at >= 0)
      .sort((a, b) => a.at - b.at)[0];
    if (hit && !NOT_OBJECT.test(after.slice(0, hit.at))) return hit.spot;
  }
  return null;
}

/**
 * How a line's part is read. fromMaterial (default true): with no place named, the material says one
 * (blown or loose fill: the attic; dense pack: the walls) and plain air sealing is the attic floor's, as
 * a ticket's "Blown Cellulose" says nothing of where. False for a line whose part is the place it is for
 * (a quote's area): there a line is on a spot only where its area or its words name one.
 */
export interface SpotRules {
  fromMaterial?: boolean;
}

/** How a line reads: its words as the rules read them, what its work is, the words that say it, and its spot. */
interface Reading {
  text: string;
  what: What | null;
  /** The part when it says the work, and the clause of the words that says it (up to how to get in). */
  work: string;
  spot: WorkSpot | null;
}

function reading(part: string | null | undefined, words: string | null | undefined, rules: SpotRules = {}): Reading {
  const byMaterial = rules.fromMaterial !== false;
  const text = spotWords(`${part ?? ''} ${words ?? ''}`);
  if (!text) return { text, what: null, work: '', spot: null };
  const head = spotWords(part);
  const said = clauses(words);
  const segs = [head, ...said];
  // What the work is: the part's, else the first clause's that says it (never in what a clause leaves out).
  let what: What | null = null;
  let whatAt = -1;
  for (let i = 0; i < segs.length && !what; i++) {
    what = whatIn(i ? upTo(segs[i]!) : segs[i]!, text);
    if (what) whatAt = i - 1;
  }
  // The clause of the words that says the work: the one it was read from; else (the part says it) the
  // first that says the same work and leaves nothing out; else (no work said) the first.
  const same = (w: What | null) => !!w && !!what && w.kind === what.kind && (w.kind !== 'feature' || (what.kind === 'feature' && w.spot === what.spot));
  const at = whatAt >= 0 ? whatAt : what ? said.findIndex((s) => !LEAVES_OUT.test(s) && same(whatIn(s, text))) : said.length ? 0 : -1;
  const subject = at >= 0 ? upTo(said[at]!, true) : null;
  // The other clauses, but for those that leave a place out or say how to get in (each with whether it comes after the work's).
  const others = said.flatMap((s, i) => (i !== at && !LEAVES_OUT.test(s) && !GETTING_IN.test(s) ? [{ seg: s, after: at >= 0 && i > at }] : []));
  // The attic or the walls the work's material puts it in, read from the clause that says the work.
  const implied = byMaterial && what?.kind === 'insulation' && subject ? firstOf(IMPLIED, subject) : null;
  const place = placeOf(head, subject, others, implied);
  // The words the rules read the line's place from: its part, its subject and its other clauses.
  const where = [head, subject ?? '', ...others.map((o) => o.seg)].join(' ');
  const spot = ((): WorkSpot | null => {
    switch (what?.kind) {
      case 'feature':
        // A hatch, a door or stairs is the attic's at the house's attic (in the garage ceiling too), or
        // where the line names no other place; at another (a garage attic, a kneewall attic, the crawl
        // space) that place's.
        if (what.spot !== 'attic_stairs' || place === undefined || place === 'attic' || place === 'walls') return what.spot;
        return place === 'garage' && ATTIC.test(where) && !GARAGE_ATTIC.test(where) ? what.spot : (drawn(place) ?? null);
      case 'insulation': {
        // Insulating a feature at the attic, or naming no place: the feature ("insulate the attic hatch").
        if (place === undefined || place === 'attic') {
          const object = [...(whatAt < 0 ? [{ seg: head }] : []), ...(at >= 0 ? [{ seg: upTo(said[at]!), next: said[at + 1] ?? null }] : [])];
          const feature = insulatedFeature(object, text);
          if (feature) return feature;
        }
        return place !== undefined ? (drawn(place) ?? null) : byMaterial ? firstOf(IMPLIED, where) : null;
      }
      case 'air_sealing':
        return AT_ATTIC_FLOOR.test(where) || (place === undefined && byMaterial) ? 'air_sealing' : (drawn(place) ?? null);
      default:
        return drawn(place) ?? null;
    }
  })();
  return { text, what, work: [whatAt < 0 ? head : '', subject ?? ''].join(' ').trim(), spot };
}

/**
 * The spot of a line of work on the house drawing, from its part ("Home Air Sealing") and its words
 * ("Seal the attic bypasses and top plates"), or null when it does not say where (rules: SpotRules).
 */
export function workSpot(part: string | null | undefined, words?: string | null, rules?: SpotRules): WorkSpot | null {
  return reading(part, words, rules).spot;
}

/** Taking insulation out (or cleaning up), not putting it in. */
const REMOVAL = /\b(remov(e|es|ed|al|ing)|dispos(e|es|ed|al|ing)|vacuum(s|ed|ing)?|tear ?outs?|clean ?(up|out)s?|abate(ment)?)\b/;
/** A thing in the attic its insulation can be of, not the attic itself ("wrap attic ducts", "insulate water pipes in the attic", "insulate the attic hatch"). */
const IN_THE_ATTIC = /\b(ducts?|duct ?work|pipes?|piping|hatch(es)?|doors?|stair(s|ways?|cases?)?|access|fans?|ladders?|scuttles?|pull ?downs?)\b/;

/**
 * The spot's legend name when it says what the line's work is, else null: a feature's for that feature
 * itself ("Bath fans" for venting them, never for insulating over them or a hatch elsewhere), "Air
 * sealing" for the drawing's air sealing, "Attic insulation" for insulating the attic itself (never for
 * taking it out, sealing or wrapping ducts, pipes, a hatch or a fan there). The other spots' names say a
 * place only, never what is done there.
 */
export function spotTitle(part: string | null | undefined, words?: string | null, rules?: SpotRules): string | null {
  const r = reading(part, words, rules);
  if (!r.spot || !r.what) return null;
  switch (r.what.kind) {
    case 'feature':
      return r.what.spot === r.spot ? SPOT_LABELS[r.spot] : null;
    case 'air_sealing':
      return r.spot === 'air_sealing' ? SPOT_LABELS.air_sealing : null;
    default:
      return r.spot === 'attic' && !REMOVAL.test(r.text) && !IN_THE_ATTIC.test(r.work) ? SPOT_LABELS.attic : null;
  }
}

/** A line whose work is air sealing (its part, else the first of its words that says what the work is). */
export function isAirSealing(part: string | null | undefined, words?: string | null): boolean {
  return reading(part, words).what?.kind === 'air_sealing';
}

// Where a line of work goes on the field tech sheet's house drawing (app/crew/HouseDrawing.tsx): the
// attic, the air sealing, the rim joists, the attic stairs or hatch, the bath fans, the baffles at the
// eaves, the walls, the kneewalls, the crawl space, the basement walls or the garage. Read from the
// line's part and its words (a ticket's "Closed Cell 2" LP" says nothing of where; "Closed cell foam on
// the basement rim joists" does), in any case and spacing.
//
// The spot is the line's subject, never a word in passing. What the line is comes from the first of its
// part, then each clause of its words, that says: insulation (a material, or insulating), a feature
// (the attic stairs or hatch, the bath fans, the baffles) or air sealing. Then:
//  - insulation goes where it is put: the place the line names (the hatch, the bath fans or the air
//    sealing it also mentions are incidental); with none, blown or loose fill is the attic's and dense
//    pack the walls'; else the feature it insulates ("insulate the hatch cover"), never one beside it
//    ("batts with baffles", "baffles included"); else no spot;
//  - a feature is its own spot, but a hatch, a door or stairs is the attic's only at the attic: a line
//    that names another place (the crawl space's hatch, the bulkhead) is that place's, or on no spot;
//    stairs are the attic stairs only with the attic, a pull-down or a ladder named, and a stairway's
//    wall is a wall; a dryer's, a range hood's or a kitchen's exhaust is never the bath fans;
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
// "exterior walls, garage side too" the walls), and the walls or rim joists of a basement are those of
// the basement the part names. Between two particular places in clauses after the work, the most
// particular; else the first named. A place the drawing does not have (a basement ceiling, a cathedral
// ceiling, the basement with no walls named) is on no spot, as is a line that does not say where: it
// is still on the work order, numbered, with no marker; never guessed from the material alone
// ("Fiberglass", "Batts"). Pure.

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
/** A bathroom, and the exhausts that are not one's (a dryer's, a range hood's, a kitchen's; a roof hood is where a bath fan vents to). */
const BATH = /\bbath(room)?s?\b/;
const OTHER_EXHAUST = /\b(dryers?|ranges?|kitchens?|stoves?|cooktops?)\b/;

/** A feature: its words, and when they are that feature (read against the whole line). */
interface Feature {
  spot: WorkSpot;
  re: RegExp;
  when?: (text: string) => boolean;
}

/** The features: each is its own spot (an insulated cover for the hatch is the attic stairs'). */
const FEATURES: ReadonlyArray<Feature> = [
  // The attic's hatch, ladder, door or stair cover (a hatch at another place is that place's: see reading).
  { spot: 'attic_stairs', re: /\bstair ?covers?\b|\battic (stair|ladder|door|tent)s?\b(?! walls?\b)|\bhatch(es)?\b|\bhatch ?master\b|\bscuttles?\b|\bpull ?downs?\b/ },
  // Stairs, a stairway or a staircase: the attic's with the attic, a pull-down or a ladder named; never the wall beside them.
  { spot: 'attic_stairs', re: /\bstair(s|ways?|cases?)\b(?! walls?\b)/, when: (t) => ATTIC_WAY.test(t) },
  { spot: 'bath_fan', re: /\b(bath(room)?|exhaust|vent) ?fans?\b|\bfan vents?\b|\bexhaust (vents?|ducts?)\b/, when: (t) => BATH.test(t) || !OTHER_EXHAUST.test(t) },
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

/**
 * The particular places, the most particular first; null: a place the drawing does not have; basement: a
 * basement with nothing more said (not drawn, but its walls and rim joists are). "Crawl" alone is the
 * crawl space ("insulate the crawl"), never crawling somewhere ("crawl to the eaves").
 */
const PLACES: ReadonlyArray<[WorkSpot | 'basement' | null, RegExp]> = [
  ['crawl_space', /\bcrawl ?spaces?\b|\bcrawl\b(?! (to|into|through|over|under|along|across|around|back|up|down|out|in|on|from)\b)/],
  ['rim_joist', /\brim ?joists?\b|\brims?\b|\bband joists?\b|\bsill (plates?|box(es)?)\b/],
  ['garage', /\bgarages?\b/],
  ['kneewall', /\bknee ?walls?\b/],
  // The basement's walls: the foundation's, or the basement with walls named (not its ceiling).
  ['basement_walls', /\b(basement|foundation) walls?\b|\bbasements?\b(?! ceilings?\b)(?=.*\bwalls?\b)|\bwalls?\b.*\bbasements?\b(?! ceilings?\b)/],
  // A basement ceiling, a cathedral ceiling, a bulkhead: not drawn.
  [null, /\bbasement ceilings?\b|\b(cathedral|vaulted|sloped) ceilings?\b|\bbulkheads?\b/],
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

/** The clauses of a line's words, as written (up to a comma, a semicolon, a full stop, "and", "then"). */
const clauses = (words: string | null | undefined): string[] =>
  (words ?? '')
    .split(/[,;:]|\.(?:\s|$)|\band\b|\bthen\b/i)
    .map(spotWords)
    .filter(Boolean);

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
 * walls or rim joists. Between two particular places in clauses after the work (among), the most
 * particular. Else the place so far.
 */
function merge(cur: Place, seg: string, among: boolean): Place {
  const next = placeIn(seg);
  if (next === undefined) return cur;
  if (cur === undefined) return next;
  switch (cur) {
    case 'attic':
      return next === 'garage' && ATTIC.test(seg) ? next : cur;
    case 'walls':
      if (next === 'kneewall' || next === 'basement_walls') return next;
      if (next === 'basement') return 'basement_walls';
      return (next === 'garage' || next === 'crawl_space') && WALLS.test(seg) ? next : cur;
    case 'basement':
      return next === 'basement_walls' || next === 'rim_joist' ? next : next === 'walls' ? 'basement_walls' : cur;
    default:
      return among && next !== 'attic' && next !== 'walls' && rank(next) < rank(cur) ? next : cur;
  }
}

/** The place of a line's subject: its part's, else the clause that says its work, else its other clauses (see the top). */
function placeOf(part: string, subject: string | null, others: readonly string[]): Place {
  let at = placeIn(part);
  if (settled(at)) return at;
  if (subject) {
    at = merge(at, subject, false);
    if (settled(at)) return at;
  }
  for (const seg of others) at = merge(at, seg, true);
  return at;
}

/** The first of a set of rules a text matches (by where it matches). */
function firstOf(rules: ReadonlyArray<[WorkSpot, RegExp]>, text: string): WorkSpot | null {
  const hits = rules.map(([spot, re]) => ({ spot, at: text.search(re) })).filter((h) => h.at >= 0);
  return hits.sort((a, b) => a.at - b.at)[0]?.spot ?? null;
}

/** Words that put a thing beside the insulation ("with baffles", "plus the bath fan covers"), not say what it insulates. */
const BESIDE = /\b(with|plus|incl(udes?|uded|uding)?|also|as well as)\b/;

/**
 * The feature a piece of a line insulates: one named after its insulation in the same clause, with
 * nothing that puts it beside ("insulate the hatch cover", not "batts with baffles"); else null.
 */
function insulatedFeature(segs: readonly string[], text: string): WorkSpot | null {
  for (const seg of segs) {
    const ins = INSULATION.exec(seg);
    if (!ins) continue;
    const after = seg.slice(ins.index + ins[0].length);
    const hit = featuresOf(text)
      .map((f) => ({ spot: f.spot, at: after.search(f.re) }))
      .filter((h) => h.at >= 0)
      .sort((a, b) => a.at - b.at)[0];
    if (hit && !BESIDE.test(after.slice(0, hit.at))) return hit.spot;
  }
  return null;
}

/** How a line reads: its words as the rules read them, what its work is, and its spot. */
interface Reading {
  text: string;
  what: What | null;
  spot: WorkSpot | null;
}

function reading(part: string | null | undefined, words: string | null | undefined): Reading {
  const text = spotWords(`${part ?? ''} ${words ?? ''}`);
  if (!text) return { text, what: null, spot: null };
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
  // The other clauses, but for those that leave a place out or say how to get in.
  const others = said.filter((s, i) => i !== at && !LEAVES_OUT.test(s) && !GETTING_IN.test(s));
  const place = placeOf(head, subject, others);
  // The words the rules read the line's place from: its part, its subject and its other clauses.
  const where = [head, subject ?? '', ...others].join(' ');
  const spot = ((): WorkSpot | null => {
    switch (what?.kind) {
      case 'feature':
        // A hatch, a door or stairs is the attic's at the attic, or where the line names no other place.
        if (what.spot !== 'attic_stairs' || ATTIC.test(where)) return what.spot;
        return place === undefined || place === 'attic' || place === 'walls' ? what.spot : (drawn(place) ?? null);
      case 'insulation':
        return place !== undefined ? (drawn(place) ?? null) : (firstOf(IMPLIED, where) ?? insulatedFeature(segs, text));
      case 'air_sealing':
        return AT_ATTIC_FLOOR.test(where) || place === undefined ? 'air_sealing' : (drawn(place) ?? null);
      default:
        return drawn(place) ?? null;
    }
  })();
  return { text, what, spot };
}

/**
 * The spot of a line of work on the house drawing, from its part ("Home Air Sealing") and its words
 * ("Seal the attic bypasses and top plates"), or null when it does not say where.
 */
export function workSpot(part: string | null | undefined, words?: string | null): WorkSpot | null {
  return reading(part, words).spot;
}

/** Taking insulation out (or cleaning up), not putting it in. */
const REMOVAL = /\b(remov(e|es|ed|al|ing)|dispos(e|es|ed|al|ing)|vacuum(s|ed|ing)?|tear ?outs?|clean ?(up|out)s?|abate(ment)?)\b/;

/**
 * The spot's legend name when it says what the line's work is, else null: a feature's for that feature
 * itself ("Bath fans" for venting them, never for insulating over them or a hatch elsewhere), "Air
 * sealing" for the drawing's air sealing, "Attic insulation" for insulating the attic (never for taking
 * it out, sealing ducts or a fan there). The other spots' names say a place only, never what is done
 * there.
 */
export function spotTitle(part: string | null | undefined, words?: string | null): string | null {
  const r = reading(part, words);
  if (!r.spot || !r.what) return null;
  switch (r.what.kind) {
    case 'feature':
      return r.what.spot === r.spot ? SPOT_LABELS[r.spot] : null;
    case 'air_sealing':
      return r.spot === 'air_sealing' ? SPOT_LABELS.air_sealing : null;
    default:
      return r.spot === 'attic' && !REMOVAL.test(r.text) ? SPOT_LABELS.attic : null;
  }
}

/** A line whose work is air sealing (its part, else the first of its words that says what the work is). */
export function isAirSealing(part: string | null | undefined, words?: string | null): boolean {
  return reading(part, words).what?.kind === 'air_sealing';
}

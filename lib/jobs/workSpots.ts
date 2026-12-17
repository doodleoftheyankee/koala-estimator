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
// A particular place beats a plain one ("garage walls", "crawl space walls", "basement rim joists",
// "attic over the garage" are the garage's, the crawl space's, the rim joists'); between the attic and
// the walls, the first named. A place the drawing does not have (a basement ceiling, a cathedral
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

/** The particular places, the most particular first; null: a place the drawing does not have. */
const PLACES: ReadonlyArray<[WorkSpot | null, RegExp]> = [
  ['crawl_space', /\bcrawl ?spaces?\b|\bcrawl\b/],
  ['rim_joist', /\brim ?joists?\b|\brims?\b|\bband joists?\b|\bsill (plates?|box(es)?)\b/],
  ['garage', /\bgarages?\b/],
  ['kneewall', /\bknee ?walls?\b/],
  // The basement's walls: the foundation's, or the basement with walls named (not its ceiling).
  ['basement_walls', /\b(basement|foundation) walls?\b|\bbasements?\b(?! ceilings?\b)(?=.*\bwalls?\b)|\bwalls?\b.*\bbasements?\b(?! ceilings?\b)/],
  // A basement ceiling, a cathedral ceiling, the basement with no walls named, a bulkhead: not drawn.
  [null, /\bbasement ceilings?\b|\b(cathedral|vaulted|sloped) ceilings?\b|\bbasements?\b|\bbulkheads?\b/],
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

/** The particular place a text names (null: one not drawn; undefined: none). */
const particularIn = (text: string): WorkSpot | null | undefined => PLACES.find(([, re]) => re.test(text))?.[0];

/** The place a text names: the most particular, else the first plain one; null for one not drawn; undefined: none. */
function placeIn(text: string): WorkSpot | null | undefined {
  const particular = particularIn(text);
  if (particular !== undefined) return particular;
  const plain = PLAIN_PLACES.map(([spot, re]) => ({ spot, at: text.search(re) }))
    .filter((p) => p.at >= 0)
    .sort((a, b) => a.at - b.at)[0];
  return plain?.spot;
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
  const segs = [spotWords(part), ...clauses(words)];
  const what = segs.reduce<What | null>((w, seg) => w ?? whatIn(seg, text), null);
  const place = placeIn(text);
  const spot = ((): WorkSpot | null => {
    switch (what?.kind) {
      case 'feature': {
        // A hatch, a door or stairs is the attic's at the attic, or where the line names no other place.
        if (what.spot !== 'attic_stairs' || ATTIC.test(text)) return what.spot;
        const at = particularIn(text);
        return at === undefined ? what.spot : at;
      }
      case 'insulation':
        return place !== undefined ? place : (firstOf(IMPLIED, text) ?? insulatedFeature(segs, text));
      case 'air_sealing':
        return AT_ATTIC_FLOOR.test(text) || place === undefined ? 'air_sealing' : place;
      default:
        return place ?? null;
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

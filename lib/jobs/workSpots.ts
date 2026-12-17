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
//    pack the walls'; else a feature it names; else no spot;
//  - a feature is its own spot;
//  - air sealing is the drawing's air sealing (at the attic floor) when it is at the attic (its floor,
//    bypasses, top plates), else the place it names (the basement rim joists, the crawl space);
//  - a line that is none of these is the place it names.
// A particular place beats a plain one ("garage walls", "crawl space walls", "basement rim joists",
// "attic over the garage" are the garage's, the crawl space's, the rim joists'); between the attic and
// the walls, the first named. A place the drawing does not have (a basement ceiling, a cathedral
// ceiling) is on no spot, as is a line that does not say where: it is still on the work order,
// numbered, with no marker; never guessed from the material alone ("Fiberglass", "Batts"). Pure.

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

/** The drawing's legend words for each spot. */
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

/** The features: each is its own spot (an insulated cover for the hatch is the attic stairs'). */
const FEATURES: ReadonlyArray<[WorkSpot, RegExp]> = [
  ['attic_stairs', /\bstairs?\b|\bstair ?(way|case|cover)s?\b|\battic ladders?\b|\bhatch(es)?\b|\bhatch ?master\b|\bscuttles?\b|\bpull ?downs?\b|\battic (doors?|tents?)\b/],
  ['bath_fan', /\b(bath(room)?|exhaust|vent) ?fans?\b|\bfan vents?\b|\bexhaust (vents?|ducts?)\b/],
  ['baffles', /\bbaffl(e|es|ed|ing)\b|\beaves\b|\bsoffit vents?\b|\brafter vents?\b/],
];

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
  ['basement_walls', /\b(basement|foundation) walls?\b|\bbasements?\b(?! ceilings?\b)/],
  [null, /\bbasement ceilings?\b|\b(cathedral|vaulted|sloped) ceilings?\b/],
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

/** What a piece of text says the work is: the first of a feature, insulation or air sealing it names. */
function whatIn(text: string): What | null {
  let first: { at: number; what: What } | null = null;
  const see = (re: RegExp, what: What) => {
    const m = re.exec(text);
    if (m && (!first || m.index < first.at)) first = { at: m.index, what };
  };
  for (const [spot, re] of FEATURES) see(re, { kind: 'feature', spot });
  see(INSULATION, { kind: 'insulation' });
  see(AIR_SEALING, { kind: 'air_sealing' });
  return (first as { what: What } | null)?.what ?? null;
}

/** The place a text names: the most particular, else the first plain one; null for one not drawn; undefined: none. */
function placeIn(text: string): WorkSpot | null | undefined {
  const particular = PLACES.find(([, re]) => re.test(text));
  if (particular) return particular[0];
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

/**
 * The spot of a line of work on the house drawing, from its part ("Home Air Sealing") and its words
 * ("Seal the attic bypasses and top plates"), or null when it does not say where.
 */
export function workSpot(part: string | null | undefined, words?: string | null): WorkSpot | null {
  const text = spotWords(`${part ?? ''} ${words ?? ''}`);
  if (!text) return null;
  const what = [spotWords(part), ...clauses(words)].reduce<What | null>((w, seg) => w ?? whatIn(seg), null);
  const place = placeIn(text);
  switch (what?.kind) {
    case 'feature':
      return what.spot;
    case 'insulation':
      return place !== undefined ? place : (firstOf(IMPLIED, text) ?? firstOf(FEATURES, text));
    case 'air_sealing':
      return AT_ATTIC_FLOOR.test(text) || place === undefined ? 'air_sealing' : place;
    default:
      return place ?? null;
  }
}

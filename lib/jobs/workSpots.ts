// Where a line of work goes on the field tech sheet's house drawing (app/crew/HouseDrawing.tsx): the
// attic, the air sealing, the rim joists, the attic stairs or hatch, the bath fans, the baffles at the
// eaves, the walls, the kneewalls, the crawl space, the basement walls or the garage. Read from the
// line's part and its words (a ticket's "Closed Cell 2" LP" says nothing of where; "Closed cell foam on
// the basement rim joists" does), in any case and spacing. Conservative: a line that does not say
// where is on no spot (it is still on the work order, numbered, with no marker), never guessed from
// the material alone ("Fiberglass", "Batts"); blown or loose-fill insulation with no other place is the
// attic's. When a line names two places, the most particular wins: the crawl space walls are the crawl
// space's, the basement rim joists the rim joists', the attic baffles the baffles', the attic hatch the
// attic stairs'. Pure.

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

/** The rules, most particular first: the first that matches is the spot. */
const RULES: ReadonlyArray<[WorkSpot, RegExp]> = [
  ['attic_stairs', /\bstairs?\b|\bstair ?(way|case|cover)s?\b|\battic ladders?\b|\bhatch(es)?\b|\bhatch ?master\b|\bscuttles?\b|\bpull ?downs?\b|\battic (doors?|tents?)\b/],
  ['bath_fan', /\b(bath(room)?|exhaust|vent) ?fans?\b|\bfan vents?\b|\bexhaust (vents?|ducts?)\b/],
  ['baffles', /\bbaffl(e|es|ed|ing)\b|\beaves\b|\bsoffit vents?\b|\brafter vents?\b/],
  [
    'air_sealing',
    /\bair ?seal(s|ed|ing)?\b|\bseal(s|ed|ing)? (the |all )?(attic )?(by ?pass(es)?|top plates?|penetrations?|attic floor)\b|\bby ?pass(es)?\b|\btop plates?\b/,
  ],
  ['kneewall', /\bknee ?walls?\b/],
  ['garage', /\bgarages?\b/],
  ['crawl_space', /\bcrawl ?spaces?\b|\bcrawl\b/],
  ['rim_joist', /\brim ?joists?\b|\brims?\b|\bband joists?\b|\bsill (plates?|box(es)?)\b/],
  ['basement_walls', /\b(basement|foundation) walls?\b|\bbasements?\b/],
  ['walls', /\bwalls?\b|\bdense ?pack(ed)?\b|\bdrill (and )?fill\b|\bwall cavit(y|ies)\b/],
  ['attic', /\battics?\b|\bblown\b|\bblow\b|\bloose ?fill\b/],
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
 * The spot of a line of work on the house drawing, from its part ("Home Air Sealing") and its words
 * ("Seal the attic bypasses and top plates"), or null when it does not say where.
 */
export function workSpot(part: string | null | undefined, words?: string | null): WorkSpot | null {
  const text = spotWords(`${part ?? ''} ${words ?? ''}`);
  if (!text) return null;
  return RULES.find(([, re]) => re.test(text))?.[0] ?? null;
}

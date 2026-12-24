// Reads one line of a ServiceMinder quote into measured work: what it is, how big, and the R-value or
// inches added, each with the exact words it was read from. Nearly every line has quantity 1 and a
// lump price, with the size in its free-text description. Never a guess: words that can be read two
// ways ("382 SQFT ... Also ... 1042SQFT"), dense pack, several spaces or no size give a plain reason
// instead, and the owner types the size. Pure.
import { createHash } from 'node:crypto';
import { num } from '@/lib/format';
import type { JobType, ProductCode } from '@/lib/pricing';
import type { Correction, Depth, Problem, ProblemCode, QuoteLine, Reading, Size, SizeUnit, WorkKind, WorkReading } from './types';

const problem = (code: ProblemCode, text: string, how?: string): Problem => ({ code, text, ...(how ? { how } : {}) });

/** The line's own key for a correction: ServiceMinder's line Id, else its place in the quote. */
export const lineKey = (l: Pick<QuoteLine, 'lineId' | 'lineNo'>): string => (l.lineId !== null ? `id:${l.lineId}` : `no:${l.lineNo}`);

/** What the line says, as one short code: a correction holds only while the line says the same. */
export const wordsHash = (l: Pick<QuoteLine, 'part' | 'description' | 'notes' | 'quantity'>): string =>
  createHash('md5').update(JSON.stringify([l.part, l.description, l.notes, l.quantity])).digest('hex');

// --- What the part is ---------------------------------------------------------------------------

const MONEY = /rebate|\bfees?\b|discount|reduction|\bcredit\b|coupon|promo|incentive/i;

type PartKind = { type: 'money' } | { type: 'extra' } | { type: 'work'; kind: WorkKind; product: ProductCode };
/** Something Koala has no cost for: its price is left out of the check, and so is money taken off it. */
export const isExtra = (part: string): boolean => partKind(part).type === 'extra';
const isWork = (kind: WorkKind, product: ProductCode): PartKind => ({ type: 'work', kind, product });

/** addsMoney: a line that adds to the price. Named after work and a rebate program both, it is work. */
function partKind(part: string, addsMoney = false): PartKind {
  const p = part.trim();
  if (addsMoney && MONEY.test(p)) {
    const named = partKind(p.replace(new RegExp(MONEY, 'gi'), ' '));
    return named.type === 'work' ? named : { type: 'money' };
  }
  if (/^sales$/i.test(p)) return { type: 'extra' };
  if (MONEY.test(p)) return { type: 'money' };
  if (/hatch|light|baffle|foam\s*board|\bfans?\b|\bvents?\b/i.test(p)) return { type: 'extra' };
  if (/remov|disposal/i.test(p)) return isWork('removal', 'removal');
  if (/air\s*seal/i.test(p)) return isWork('air_sealing', 'air_sealing');
  if (/closed[\s-]*cell/i.test(p)) return isWork('foam', 'ccsf');
  if (/open[\s-]*cell/i.test(p)) return isWork('foam', 'ocsf');
  if (/\bbatts?\b/i.test(p)) return isWork('batts', 'batts');
  if (/cellulose/i.test(p)) return isWork('blown', 'cellulose');
  if (/fiberglass/i.test(p)) return isWork('blown', 'fiberglass_blown');
  return { type: 'extra' };
}

// --- Where it is --------------------------------------------------------------------------------

const RIM = /\b(rim|band)[\s-]*(joists?|boards?)?\b/gi;
const PLACES: ReadonlyArray<[JobType, RegExp]> = [
  ['rim_joist', /\b(rim|band)[\s-]*(joists?|boards?)?\b/i],
  ['attic', /\battics?\b|\broof\s?(line|deck)?\b|\brafters?\b/i],
  ['crawlspace', /\bcrawl/i],
  ['garage', /\bgarages?\b/i],
  ['crawlspace', /\bbasements?\b|\bfoundation\b/i],
  ['walls', /\bwalls?\b/i],
];
const USUAL_PLACE: Record<WorkKind, JobType> = { blown: 'attic', batts: 'attic', air_sealing: 'attic', removal: 'attic', foam: 'crawlspace' };

/** The place the words name. */
export const placeOf = (words: string): JobType | null => PLACES.find(([, re]) => re.test(words))?.[0] ?? null;

// --- Numbers that are not a size ----------------------------------------------------------------

const SQFT = String.raw`sq(?:uare)?\.?[\s\/-]*f(?:ee|oo)?t|sqf|s\.?\/?f|ft²|ft2`;
const LNFT = String.raw`(?:lnr?|lin|linear|lineal)\.?[\s\/-]*f(?:ee|oo)?t|l\.?f`;
const UNIT = String.raw`[\s-]*(?:${SQFT}|${LNFT})(?![a-z])`;
const COUNT_WORDS = 'one|two|three|four|five|six|seven|eight|nine|ten|twelve';
const WORD_NUMBERS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12 };

/** "approx." and "avg." end no sentence. The words keep their length, so a place in them is a place in the quote. */
const plainWords = (t: string) => t.replace(/\b(approx|avg|est|appx)\./gi, '$1 ');
/** "in" as a preposition: "500 in the crawl space". */
const INCH = String.raw`(?:"|”|''|in\b(?!\s+(?:the|a|an|all|this|that|each|crawl\w*|attics?|basement|garage|rim|walls?)\b)|inch(?:es)?\b)`;
const FEET_FIGURE = new RegExp(String.raw`(?<![\d,.])\b(?:\d{1,2}(?:\.\d+)?|${COUNT_WORDS})[\s-]*(?:'(?!')|’|ft\b|foot\b|feet\b)`, 'gi');
const INCH_FIGURE = new RegExp(String.raw`(?<![\d.\/])(?:\b(\d+(?:\.\d+)?|${COUNT_WORDS})\s*(?:-|–|to|or)\s*)?((?:\d+[\s-]+)?\d+\/\d+|\d+(?:\.\d+)?|\b(?:${COUNT_WORDS}))[\s-]*${INCH}`, 'gi');
/** After an inch figure: it is the framing, a height or a board, not how deep the insulation is. */
const NOT_A_DEPTH = /^\s*(?:o\.?\s?c\b|on[\s-]*cent|spac|apart|[x×]|(?:i-)?joist|stud|rafter|fram|cavit|bays?\b|hole|pipe|duct|plywood|osb|drywall|board)/i;
const A_HEIGHT = /^\s*(?:high|tall|height|wide)\b/i;

const inchValue = (t: string): number => {
  const word = WORD_NUMBERS[t.toLowerCase()];
  if (word !== undefined) return word;
  const f = /^(?:(\d+)[\s-]+)?(\d+)\/(\d+)$/.exec(t);
  return f ? Number(f[1] ?? 0) + Number(f[2]) / Number(f[3]) : Number(t);
};
/** Every depth in inches the words give ("2-3 inches" gives both), and whether they give a height in inches. */
function inchesIn(text: string): { depths: Array<{ value: number; words: string; at: number; end: number }>; height: boolean } {
  const depths: Array<{ value: number; words: string; at: number; end: number }> = [];
  let height = false;
  for (const m of text.matchAll(INCH_FIGURE)) {
    const end = m.index + m[0].length;
    const after = text.slice(end);
    if (/[x×]\s*$/i.test(text.slice(0, m.index)) || A_HEIGHT.test(after)) height = true;
    else if (!NOT_A_DEPTH.test(after)) for (const v of [m[1], m[2]]) if (v) depths.push({ value: inchValue(v), words: m[0].trim(), at: m.index, end });
  }
  return { depths, height };
}

/** "20x20", "20' x 30'", "20 ft by 30 ft": a room's two sides. Never a stud ("2x10") nor a figure in inches. */
const FT = String.raw`\s*(?:'(?!')|’|ft\b|foot\b|feet\b)?`;
const SIDES = new RegExp(String.raw`(?<![\d.,x×])(?![12]\s*[x×])(\d{1,3}(?:\.\d+)?)${FT}\s*(?:[x×]|by\b)\s*(\d{1,3}(?:\.\d+)?)(?![\d.,]*\d)(?!\s*${INCH})${FT}`, 'gi');

const R_FIGURE = new RegExp(String.raw`\bR[\s-]?\d{1,2}(?:\.\d)?(?:\s*(?:-|–|to|\/)\s*R?[\s-]?\d{1,2}(?!\d|[,.]\d|\s*%|${UNIT}))?`, 'gi');
const COUNTS = String.raw`cfm\w*|bags?|lbs?|pounds?|years?|yrs?|hours?|hrs?|days?|percent|degrees?|people|men|boxes|rolls|sheets|cans|tubes|studs?|rafters?|joists?|car|stor(?:y|ies)|ach\w*|pieces?|pcs|mil|psi`;
const OTHER_FIGURES: readonly RegExp[] = [
  R_FIGURE,
  /\$\s*\d[\d,]*(?:\.\d+)?/g,
  /\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/g,
  /\b2\s*[x×]\s*(?:4|6|8|10|12)\b/gi,
  INCH_FIGURE,
  FEET_FIGURE,
  /\d[\d,.]*\s*%(?!\s*of\b)/gi,
  new RegExp(String.raw`(?:\d[\d,.]*\s*(?:-|–|to)\s*)?\d[\d,.]*[\s-]*(?:${COUNTS})\b`, 'gi'),
];
/** The words with every figure that is plainly something else blanked out, each place kept. */
const withoutOtherFigures = (text: string): string => OTHER_FIGURES.reduce((t, re) => t.replace(re, (m) => '~'.repeat(m.length)), text);

// --- Sizes --------------------------------------------------------------------------------------

const SIZE = new RegExp(String.raw`(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)[\s-]*(?:(${SQFT})|(${LNFT}))(?![a-z])`, 'gi');
/** What stands before a number that is not a whole size of its own: a range, 20x30, "per 40", "382 and 1042", "half of the". */
const NOT_A_SIZE_BEFORE =
  /(?:\d[\s)]*(?:-|–|—|to|x|×|by|and|&|\+|plus|,|\/|;|@|at)?\s*|\b(?:two|three|four|five|six|seven|eight|nine|ten|twelve)\s+(?:[a-z]+\s+)?(?:@|at|of)\s*|[.,]|\$\s*|\b(?:each|every|per)\b(?!\s+(?:\w+\s+)?bays?\b)[^.;\n]{0,20}|\b(?:up to|at least|at most|less than|more than|minimum(?: of)?|max(?:imum)?(?: of)?)\s*|\b(?:half|third|quarter|part|portion|some|most)\s+(?:of\s+)?(?:the\s+)?|\b(?:house|home|building|property)\s+(?:is|has|size|of|at|=|:)\s*(?:about\s+|approx\w*\s+)?)$/i;
/** What stands after a number that is only one part of the size, or the size of the house. */
const NOT_A_SIZE_AFTER =
  /^(?:[\s,()-]*(?:[x×*]\s*\(?\d|\d+\s*[x×]|(?:x\s*|times\s+)(?:two|three|four)\b|times\b|twice\b|doubled?\b)|\s*(?:house|home|building|property)\b|[^.;\n]{0,30}\b(?:(?:each|every|per)\b(?!\s+(?:(?:\w+\s+)?bays?|code|specs?|plans?|manufacturer)\b)|apiece\b|ea\b))/i;
/** "600SQFT attic (x2)", "2x", "times 2", "qty 2", "(2)": the size is taken more than once. Never "2x6" or "hatch cover x2". */
const THINGS = String.raw`(?:hatch\w*|baffles?|covers?|lights?|fans?|vents?|cans?|doors?|dams?|chutes?|rulers?|bags?)`;
const TIMES = String.raw`(?:(?<![\d.]\s*)[x×*]\s*\(?[2-9]\b(?!\s*["”'’~\d.])|(?<![\d.])\b[2-9]\s*[x×](?!\s*[\d~]|\w)|\btimes\s+(?:[2-9]\b|two|three|four)|\b(?:qty|quantity|count)\b[.:=\s]*(?:of\s+)?[2-9]\b|\(\s*[2-9]\s*\))`;
const MULTIPLIED = new RegExp(String.raw`(?<!\b${THINGS}[\s,(]*)${TIMES}(?!\)?\s*(?:[a-z]+\s+)?${THINGS}\b)|\b(?:either|opposite)\s+(?:side|end)\b|\b(?:mirror|duplicat)\w*|\btwins?\b`, 'i');
/** The next sentence starts with it: "600SQFT attic. (x2)". */
const MULTIPLIED_NEXT = new RegExp(String.raw`^[^.;\n]*[.;\n]\s*\(?${TIMES}(?!\)?\s*(?:[a-z]+\s+)?${THINGS}\b)`, 'i');
/** In the same sentence as the size, these make it (or may make it) work that is not done. */
const LEFT_OUT = /(?:\bnot|n[’']t)\s+(?:be(?:ing)?\s+)?(?:includ|cover|count)|\bexclud|\bexcept|\bother than\b|\ball but\b|\bapart from\b|\baside from\b/i;
const MAYBE_LEFT_OUT = /\bnot\b|n[’']t\b|\bless\b|\bminus\b|\bwithout\b|\bskip|\bomit|\bleav(?:e|ing)\b|\bbesides\b|\boutside of\b|\bno\b(?!\s+(?:removal|storage|charge|cost|extra|access|vent|baffle))|\bby (?:others?|owner|customer|homeowner)\b|\b(?:customer|homeowner|owner|client|others)\s+(?:will|to|is|does|did|has)\b|\b(?:stays?|staying|remains?)\b|\bas[\s-]is\b|\balready\s+(?:been\s+)?(?:insulat|done|complet|foam|seal|finish|cover|has\b)|\bexisting\s+(?:\w+\s+)?(?:deck|floor(?!\s+joist)|platform|plywood|storage)/i;
/** In the same sentence: the size of the house or of what is under the attic. "The house attic" and "over the living room" are the work. */
const OF_THE_HOUSE =
  /(?<!\b(?:attics?|crawl\s?space|basement|garage)\s+(?:of|in|at|over|above|under)\s+(?:the|this|a|an)\s+(?:[\w-]+\s+)?)\b(?:house|home|(?<!\b(?:over|above|under|below)\s+(?:the\s+)?)(?:living|conditioned|heated)\s+(?:area|space|sq\w*|room|#))\b(?!(?:['’]?s)?\s+(?:attic|crawl|basement|garage|rim|walls?))/i;
/** In the same sentence: only a part of the size may be the work ("the front half of the attic 1200SQFT"). */
const PART_OF_IT = /\b(?:half|halves|thirds?|quarters?)\b(?![\s-]*(?:inch|stor|an?\s+inch))(?<!\band\s+a\s+half)|\bpart(?:ial)?\s+of\b/i;
/** "Total attic 1200SQFT": all of the attic, not all of the work, when the words also say "main attic only". */
const WHOLE_ATTIC_BEFORE = /\b(?:total|whole|entire|full)\s+(?:attic|crawl\s?space|basement|garage)\W*(?:is|area|of)?\W*$/i;
/** Past these a number is a slip of the keyboard, not a house. */
const SANE: Record<SizeUnit, [number, number]> = { sqft: [5, 50_000], lnft: [2, 5_000] };
const BARE_NUMBER = /(?<![\w.,])\d[\d,]*(?:\.\d+)?(?!\w)/g;

interface SaidSize {
  value: number;
  unit: SizeUnit;
  words: string;
}
/**
 * The sizes the words give; unclear: words that keep Koala from knowing the whole size; bare: a number
 * (or two sides of a room) that stands for nothing Koala knows; total: the size is said to be the total.
 */
function sizesIn(raw: string, takesOff: boolean): { sizes: SaidSize[]; unclear: string | null; bare: string | null; total: boolean } {
  const plain = plainWords(raw);
  const words = withoutOtherFigures(plain);
  const sizes: SaidSize[] = [];
  let unclear: string | null = null;
  let total = false;
  let rest = words;
  for (const m of words.matchAll(SIZE)) {
    const value = Number(m[1]!.replace(/,/g, ''));
    const unit: SizeUnit = m[2] ? 'sqft' : 'lnft';
    const end = m.index + m[0].length;
    const [before, after] = [words.slice(0, m.index), words.slice(end)];
    const sentence = `${before.split(/[;\n]|\.\s/).pop()} # ${after.split(/[;\n]|\.\s/)[0]}`;
    const said = raw.slice(m.index, end).trim();
    if (value < SANE[unit][0] || value > SANE[unit][1] || NOT_A_SIZE_BEFORE.test(before) || NOT_A_SIZE_AFTER.test(after)) unclear ??= said;
    else if (LEFT_OUT.test(sentence) || OF_THE_HOUSE.test(sentence) || PART_OF_IT.test(sentence) || (!takesOff && MAYBE_LEFT_OUT.test(sentence))) unclear ??= said;
    else if (MULTIPLIED.test(sentence) || MULTIPLIED_NEXT.test(after) || (/\battics\b/i.test(sentence) && !/\btotal/i.test(sentence))) unclear ??= said;
    else if (WHOLE_ATTIC_BEFORE.test(before) && /\b(?:only|main|just)\b/i.test(before)) unclear ??= said;
    total ||= /\btotal(?:s|ing)?\b[\s:,-]*(?:of|is|area|size)?[\s:,-]*$/i.test(before) || /^[\s,(-]*(?:in\s+)?total\b/i.test(after);
    sizes.push({ value, unit, words: said });
    rest = rest.slice(0, m.index) + '~'.repeat(m[0].length) + rest.slice(end);
  }
  // "30x44 attic, 1320SQFT" says one size twice; any other two sides are a place of their own.
  const sides = [...plain.matchAll(SIDES)].find((m) => !sizes.some((s) => s.value === Number(m[1]) * Number(m[2])))?.[0].trim() ?? null;
  rest = rest.replace(/(\d+)\s*[x×]\s*(\d+)/gi, (m, a: string, b: string) => (sizes.some((s) => s.value === Number(a) * Number(b)) ? '~'.repeat(m.length) : m));
  const bare = sides ?? [...rest.matchAll(BARE_NUMBER)].map((m) => m[0].replace(/,$/, '')).find((n) => n.replace(/\D/g, '').length > (sizes.length ? 1 : 2)) ?? null;
  return { sizes, unclear, bare, total };
}

const DENSE = /dense[\s-]*pack/i;
/** A second place joined on after a place or a size: "attic and garage", "900SQFT and the garage", "front, same in back". */
const ROOMS = String.raw`(?:sun\s?rooms?|breezeways?|mud\s?rooms?|kneewalls?|sheds?|bump[\s-]?outs?|lofts?)`;
const A_PLACE = String.raw`(?:${ROOMS}|kitchens?|foyers?|laundry|offices?|dens?|attics?|crawl\w*|garages?|basements?|walls?|ceilings?|(?:rim|band)[\s-]*(?:joists?|boards?)?|porch(?:es)?|additions?|dormers?|slopes?|bedrooms?|rooms?|hall(?:way)?s?|closets?|rafters\b(?!\s*(?:\d|~|bays?|vents?|baffles?|spac|on\s+cent))|front|back|rear|upstairs|downstairs|cantilevers?|(?:areas?|sections?|portions?|spaces?|sides?|floors?))`;
const PLACE_WORDS = String.raw`(?:(?:the|a|an|its|same|in|for|on|upper|lower|main|open|floored|unfloored|flat|sloped|small|large|other|another|second|new|front|back|rear|left|right|side|attached|exterior|interior|knee|crawl|attic|garage|basement|bonus|living|bed)\s+)*`;
const ANOTHER_PLACE = new RegExp(String.raw`(?:\b${A_PLACE}\b|\d${UNIT})[^.;\n]*?(?:\band\b|&|\+|,|\/|\bplus\b|\bthen\b)\s*${PLACE_WORDS}${A_PLACE}\b(?!\s*(?:access|hatch|door|soffit|vent|eave|edge|joist|(?:top\s+)?plate))|\b${A_PLACE}\s+(?:too|as well)\b`, 'i');
/** "900SQFT attic and butler pantry": what is joined on is a second place, unless it is one of the things that go with the work or a verb. */
const JOINED_ON = new RegExp(String.raw`(?:\band\b|&|\+|\bplus\b)\s*([a-z][a-z'’-]*)((?:\s+[a-z][a-z'’-]*){0,2})`, 'gi');
const HAS_A_PLACE = new RegExp(String.raw`\b${A_PLACE}\b|\d${UNIT}`, 'i');
const NO_PLACE_WORD =
  /^(?:\w+ing|\w+ed|\w+ly|adds?|install|remov\w*|seals?|blow|apply|spray|covers?|protect|leave|clean\w*|haul\w*|dispos\w*|replace|build|cut|make|provide|includes?|keep|level|rake|fluff|treat|bring|meet|achieve|reach|finish|get|put|set|reset|move|prep\w*|check|we|will|crew|customer|homeowner|owner|is|are|has|have|not|no|then|baffles?|rulers?|hatch\w*|access|doors?|vents?|chutes?|dams?|lights?|cans?|boxes|fans?|soffits?|eaves?|edges?|joists?|plates?|penetrations?|gaps?|cracks?|by-?pass\w*|chases?|plumbing|wir\w*|ducts?|flues?|chimney\w*|studs?|bays?|storage|floors?|deck|platform|walkway|air|insul\w*|fiberglass|cellulose|batts?|foam|caulk|poly|vapor|barrier|materials?|labor|trash|debris|warranty|permits?|fees?|tax|photos?|inspection|test|top|one|two|three|days?|hours?|depth|markers?|rebates?|paperwork|walkways?|up|down|over|under|around|out|above|below|between|behind|through|to|at|on|in|for|with|of|from|by|r-?|so|also|extra|more|existing|old|current)$/i;
const PLACE_WORDS_ONLY = /^(?:the|a|an|its|all|any|new|same|other|another|small|large|big|front|back|rear|left|right|side|upper|lower|main|open|second|attached|interior|exterior|adjoining|adjacent|\d+)$/i;
/** In the sentence that gives the size or the R-value, something joined on a place or a size that is no thing and no verb. "Ceiling", "landing" and the like are places. */
function joinsAPlace(words: string): boolean {
  return plainWords(words)
    .split(/[;\n]|\.(?=\s|$)/)
    .filter((t) => new RegExp(SIZE, 'i').test(t) || /\bR[\s-]?\d/i.test(t))
    .some((t) =>
      [...t.matchAll(JOINED_ON)].some((m) => {
        if (!HAS_A_PLACE.test(t.slice(0, m.index))) return false;
        const noun = [m[1]!, ...m[2]!.trim().split(/\s+/)].find((w) => w && !PLACE_WORDS_ONLY.test(w));
        return noun !== undefined && (/^(?:ceiling|landing|building|wing)s?$/i.test(noun) || !NO_PLACE_WORD.test(noun));
      }),
    );
}
/** "Attic A ... Attic B", "unit 1 and unit 2", "units A & B": two of them, by letter or number. */
const LETTERED = /\b(attic|unit|area|section|zone|building|bldg|apartment|apt|space)s?\s*#?\s*([a-h]|\d)\b(?!\s*(?:sq|ln|lin|sf|lf|ft|total|["'”]))(?:\s*(?:,|and|&|\+|\/)\s*(?:(?:attic|unit|area|section|zone|building|bldg|apartment|apt|space)s?\s*#?\s*)?([a-h]|\d)\b(?!\s*(?:sq|ln|lin|sf|lf|ft|["'”])))?/gi;
const lettered = (words: string): Set<string> => new Set([...words.matchAll(LETTERED)].flatMap((m) => [m[2], m[3]]).flatMap((x) => (x ? [x.toLowerCase()] : [])));
const SPACES = String.raw`attics?|crawl\w*|spaces?|areas?|sections?|sides?|slopes?|dormers?|rooms?|bedrooms?|walls?|floors?|levels?|houses?|units?|buildings?|garages?|additions?|zones?|layers?|joists?`;
const MANY = new RegExp(
  // "two 600 SQFT attics", "both sides", "(2) attics", "multiple attic spaces"; never "two car garage" or "2x4 walls".
  String.raw`(?:\b(?:both|two|three|four|five|six|double|(?:a\s+)?couple|(?:a\s+)?pair)\b|(?<![\d×.\-]|[x×]\s)\b[2-9]\b\)?)(?!\s*-?\s*(?:car|stor))(?:\s+of)?(?:\s+(?:the|these|those))?` +
    String.raw`(?:\s+[\d,.]+${UNIT})?(?:\s+(?!in\b|at\b|on\b|over\b|of\b|the\b|and\b|with\b|to\b|for\b|car\b|stor|in(?:ch|ches)\b|ft\b|foot\b|feet\b)[a-z-]+){0,2}\s+(?:${SPACES})\b` +
    String.raw`|\b(?:multiple|several|various)\s+(?:separate\s+|different\s+)?(?:attics\b|(?:attic|crawl)[\s-]*(?:spaces|areas|sections)\b|(?:spaces|areas|sections)\b)` +
    String.raw`|\b(?:also|plus|as well as)\b[^.;\n]{0,60}\b(?:attic|area|space|walls?|crawl|garage|basement|rim)\b`,
  'i',
);
/** One size, said to be done again somewhere else: "same on other side", "ditto rear", "repeat for the other attic". */
const SAME_AGAIN = /\b(?:same|identical|similar)\b(?!\s+(?:day|visit|time|trip|price|crew|type|material|product|r[\s-]?values?|as\s+(?:existing|before|last|quoted|the\s+other\s+quote)))|\bditto\b|\blikewise\b|\brepeat(?:ed|ing)?\b(?!\s+(?:customer|client))|\bother\s+(?:side|end|half|attic|crawl\w*|garage|area|section|space|room|wall|one)s?\b/i;
/** Only some of the size is worked on, and Koala does not know how much. */
const ONLY_SOME =
  /\bpartial(?:ly)?\b(?!\s+(?:floor|finish|deck|insulat))|\bspots?\b(?![\s-]*light)|\bperimeter\s+only\b|\bonly\s+(?:\w+\s+){0,3}perimeter\b|\b(?:remov\w*|replac\w*|insulat\w*|adding|add)\b[^.,;\n]*\b(?:as|where|if)\s+(?:needed|required|necessary)\b/i;
/** A place of its own in another sentence, or after "with" ("attic 1200SQFT. Garage: R-30."). */
const OWN_PLACES: ReadonlyArray<[string, RegExp]> = [
  ['attic', /\battics?\b/i],
  ['garage', /\bgarages?\b/i],
  ['porch', /\bporch(?:es)?\b/i],
  ['crawl', /\bcrawl/i],
  ['basement', /\bbasements?\b/i],
  ['addition', /\b(?:an?|the|new|rear|back|side)\s+additions?\b|^\W*addition\b/i],
  ['dormer', /\bdormers?\b/i],
  ['bonus', /\bbonus\s+room\b/i],
  ['room', new RegExp(String.raw`\b${ROOMS}\b`, 'i')],
  ['second', /\b(?:second|2nd|third|3rd)[\s-]+(?:floor|story|level|attic)\b|\bupstairs\b/i],
  ['upper', /\bupper\b/i],
  ['lower', /\blower\b(?!\s+(?:price|cost|r-))/i],
  ['front', /\b(?:in|the|on|and)\s+front\b|^\W*front\b/i],
  ['back', /\b(?:in|the|on|and)\s+(?:back|rear)\b|^\W*(?:back|rear)\b/i],
];
/** What a sentence may say of a place without work there. */
const NO_WORK_THERE = /\baccess|\bhatch|\bdoor|\bpark|\bstor(?:e|ed|age)\b|\bhoses?\b|\bthrough\b|\bvia\b|\b(?:over|above|below|under|beneath|behind)\s+(?:the\s+|an?\s+)?(?:[\w-]+\s+)?(?:garage|porch|basement|crawl|addition|attic|bonus|second|2nd|third|3rd|upper|lower|floor)|\bclear|\bcustomer|\bhomeowner|\bpower\b|\boutlet|\bequipment|\btruck|\bbaffles?|\bvents?\b|\bsoffit|\bno\b|\bnot\b/i;
const NARROW = String.raw`(?:the\s+|an?\s+|attached\s+|rear\s+|back\s+|front\s+|small\s+)*(?:${ROOMS}|garage|porch|crawl|basement|addition|dormer|bonus|closet|(?:second|2nd|other|lower|upper)\s)`;
const WITH_A_PLACE = new RegExp(String.raw`(?:\b(?:with|w\/)\s*|\d${UNIT}\s*[-–—(]\s*)${NARROW}`, 'i');
/** Walls, slopes, rafters and rim joists are a place of their own beside the attic when the sentence works on them, or names nothing else: framing and edges are named for many reasons. */
const BESIDE_THE_ATTIC = String.raw`(?:(?<!\bknee[\s-]?)walls?|slopes?|rafters?|(?:rim|band)(?:[\s-]*(?:joists?|boards?))?)`;
const WORKED_ON = new RegExp(String.raw`(?<!\b(?:between|over|above|below|under|behind|against|along|around|near|from|past|by|(?<!\ball\s)of|out\s+to)\s+(?:(?:the|all|any|interior|exterior|outside|roof)\s+)*)\b${BESIDE_THE_ATTIC}\b`, 'i');
const WORK_WORDS = /\binsulat(?:e|es|ing)\b|\bfill|\bbatts?\b|\bblow|\bspray|\bpack|\bR[\s-]?\d|\bfiberglass\b|\bcellulose\b|\badd(?:ing|s|ed)?\b|\binclud|\bdo\b|\btoo\b/i;
const PLACE_ALONE = new RegExp(String.raw`^\W*(?:(?:the|all|both|and|attic|roof)\s+)*${BESIDE_THE_ATTIC}\W*$`, 'i');
/** Air sealing and foam there are read as work of their own (otherWork); what is there already is none. */
const OTHERWISE_READ = /\bseal|\bfoam|\b(?:closed|open)[\s-]*cell\b|\b(?:existing|already|old)\b/i;
function besideTheAttic(kind: WorkKind, sentences: readonly string[]): boolean {
  if (kind !== 'blown' && kind !== 'batts') return false;
  const sized = sentences.find((t) => new RegExp(SIZE, 'i').test(t));
  // Blown-in insulation is the attic's, named or not.
  if (!sized || new RegExp(String.raw`\b${BESIDE_THE_ATTIC}\b`, 'i').test(sized) || !(/\battics?\b/i.test(sized) || (kind === 'blown' && placeOf(sized) === null))) return false;
  return sentences.some((t) => t !== sized && !NO_WORK_THERE.test(t) && !OTHERWISE_READ.test(t) && WORKED_ON.test(t) && (WORK_WORDS.test(t) || PLACE_ALONE.test(t)));
}
function placeOfItsOwn(kind: WorkKind, words: string): boolean {
  if (WITH_A_PLACE.test(words)) return true;
  const sentences = plainWords(words).split(/[;\n]|\.(?=\s|$)/);
  if (besideTheAttic(kind, sentences)) return true;
  const placesIn = (t: string) => OWN_PLACES.filter(([, re]) => re.test(t)).map(([name]) => name);
  const sized = sentences.find((t) => new RegExp(SIZE, 'i').test(t) && !NO_WORK_THERE.test(t) && placesIn(t).length);
  const first = sized ?? sentences.find((t) => placesIn(t).length);
  if (!first) return false;
  const here = placesIn(first);
  return sentences.some((t) => t !== first && !NO_WORK_THERE.test(t) && placesIn(t).some((p) => !here.includes(p)));
}

/** After a size said to be the total: the work done again elsewhere, or a place of its own with its own R-value, is not in that total. */
function moreAfterTotal(words: string, size: string): boolean {
  const at = words.indexOf(size) + size.length;
  const [before, after] = [plainWords(words.slice(0, at)), plainWords(words.slice(at))];
  if (SAME_AGAIN.test(after)) return true;
  const [rest, ...later] = after.split(/[;\n]|\.(?=\s|$)/);
  const covered = `${before}${rest ?? ''}`;
  return later.some(
    (t) =>
      /\bR[\s-]?\d{1,2}\b/i.test(t) && !NO_WORK_THERE.test(t) &&
      (OWN_PLACES.some(([, re]) => re.test(t) && !re.test(covered)) || [...lettered(t)].some((x) => !lettered(covered).has(x))),
  );
}

/** Words that say a quantity counts something other than square feet. */
const COUNTED_IN = /\bcfm|\bbags?\b|\bhours?\b|\bhrs?\b|\bpieces?\b|\bpcs\b|\brolls\b|\bboxes\b|\bpounds?\b|\blbs?\b|\b(?:ea|each)\b(?!\s+(?:\w+\s+)?bays?\b)|\b(?:linear|lineal|board|cubic|running)\b(?!\s+foam)|\b(?:l\.?f|b\.?f|c\.?f|lnr?\.?\s*f(?:ee|oo)?t|lin\.?\s*f(?:ee|oo)?t|bd\.?\s*f(?:ee|oo)?t|cu\.?\s*f(?:ee|oo)?t)\b|\b(?:by the|per) foot\b/i;

/** Every size, R-value and inch figure the words give, clear or not. */
export const figuresIn = (words: string): { sizes: number[]; rs: number[]; inches: number[] } => ({
  sizes: sizesIn(words, true).sizes.map((s) => s.value),
  rs: [...words.matchAll(/\bR[\s-]?(\d{1,2}(?:\.\d)?)\b/gi)].map((m) => Number(m[1])),
  inches: inchesIn(plainWords(words)).depths.map((d) => d.value),
});
/** The words name a place under the attic besides it: a basement, a crawl space or a rim joist, and not only as the way in. */
export const namesBesidesAttic = (words: string): boolean =>
  /(?<!\b(?:through|via|access\w*|over|above|below|under|beneath|behind|from|no|not|without)\s+(?:[\w-]+\s+){0,2})\b(?:basements?|crawl\w*|(?:rim|band)[\s-]*(?:joists?|boards?)|foundation)\b/i.test(words);

/** The size a line covers: from its words (its notes when its description says none), else its quantity. */
function readSize(l: QuoteLine, kind: WorkKind): { size: Size | null; problem: Problem | null } {
  const none = (p: Problem) => ({ size: null, problem: p });
  const all = `${l.description ?? ''}\n${l.notes ?? ''}`;
  if (DENSE.test(`${l.part}\n${all}`)) return none(problem('dense_pack', 'The line says dense pack, and Koala cannot tell how much of the work that is.'));
  const [described, noted] = [sizesIn(l.description ?? '', l.total < 0), sizesIn(l.notes ?? '', l.total < 0)];
  const from: Size['from'] = described.sizes.length || !noted.sizes.length ? 'words' : 'notes';
  const read = from === 'words' ? described : noted;
  const q = l.quantity ?? 1;
  const many = MANY.test(all) ? problem('many_areas', 'The words name more than one space, and Koala cannot tell what the size covers.') : null;
  const some = ONLY_SOME.exec(all)?.[0].trim();
  const partly = some ? problem('size_not_clear', `The words say “${some}”, and Koala cannot tell how much of the size that is.`) : null;
  if (read.sizes.length) {
    const others = from === 'words' ? noted.sizes.filter((n) => !read.sizes.some((s) => s.value === n.value && s.unit === n.unit)) : [];
    const given = [...read.sizes, ...others];
    if (given.length > 1 && !read.unclear) return none(problem('more_than_one_size', `The words give more than one size: ${given.map((s) => `“${s.words}”`).join(' and ')}.`));
    if (many) return none(many);
    // "900SQFT and the garage": one size, a second place, and no word that the size is the total.
    const elsewhere = () => (read.total ? moreAfterTotal(all, read.sizes[0]!.words) : ANOTHER_PLACE.test(all) || SAME_AGAIN.test(all) || lettered(all).size > 1 || placeOfItsOwn(kind, all) || joinsAPlace(all));
    if (read.sizes[0]!.unit === 'sqft' && !read.unclear && !read.bare && elsewhere()) return none(problem('many_areas', 'The words name more than one space, and Koala cannot tell what the size covers.'));
    if (partly) return none(partly);
    if (read.unclear) return none(problem('size_not_clear', `“${read.unclear}” may not be the whole size of the work.`));
    const said = read.sizes[0]!;
    if (read.bare) return none(problem('size_not_clear', `The words say “${read.bare}” and “${said.words}”, and Koala cannot tell the whole size.`));
    if (q === 1 || q === said.value) return { size: { ...said, from }, problem: null };
    if (q >= SMALLEST_QUANTITY_SIZE) return none(problem('more_than_one_size', `The words say “${said.words}” and the quantity says ${num(q, 2)}.`));
    return none(problem('size_not_clear', `The quantity is ${num(q, 2)} and the words say “${said.words}”: Koala cannot tell the whole size.`));
  }
  if (many) return none(many);
  if (partly && (q >= SMALLEST_QUANTITY_SIZE || kind === 'removal')) return none(partly);
  // Air sealing is sold flat, by the leakage or by the house: only words in square feet are its size.
  if (kind === 'air_sealing' && (q === 1 || q >= SMALLEST_QUANTITY_SIZE)) return none(problem('no_size', 'No size is written on this line.'));
  if (q === 1) {
    if (read.bare) return none(problem('size_not_clear', `The words say “${read.bare}”, and not of what.`));
    return none(problem('no_size', 'No size is written on this line.'));
  }
  const digits = String(q).replace(/\.0+$/, '');
  const repeated = new RegExp(String.raw`(?<![\d.,])${digits}(?![\d.,]*\d)\s*(?!at\b|total\b|x\b)[a-z]`, 'i').test(all.replace(/(\d),(?=\d{3})/g, '$1'));
  const otherNumber = [described.bare, noted.bare].some((b) => b !== null && Number(b.replace(/,/g, '')) !== q);
  if (q >= SMALLEST_QUANTITY_SIZE && q <= SANE.sqft[1] && placeOf(all) !== 'rim_joist' && !COUNTED_IN.test(`${l.part}\n${all}`) && !repeated && !otherNumber) {
    return { size: { value: q, unit: 'sqft', words: `Quantity ${num(q, 2)}`, from: 'quantity' }, problem: null };
  }
  return none(problem('size_not_clear', `The quantity is ${num(q, 2)}, and the line does not say of how many square feet.`));
}
/** A quantity from here up is the size in square feet; under it, it could be bags or pieces. */
const SMALLEST_QUANTITY_SIZE = 50;

// --- R-value and inches -------------------------------------------------------------------------

/** The only words that may stand between "adding" and what is added. "Adding insulation to existing R-19" adds no R-19. */
const BETWEEN = String.raw`(?:[\s,:(-]|\b(?:on|an?|the|average|avg|of|approx|approximately|about|around|roughly|est|estimated|appx|fiberglass|cellulose|blown|blow|loose|open|fill|in|insulation|new|more|additional|another|extra|layer)\b)*?`;
const ADDED = String.raw`\badd(?:ing|s|ed)?\b${BETWEEN}`;
const ADDED_R = new RegExp(String.raw`${ADDED}\bR[\s-]?(\d{1,2}(?:\.\d)?)\b(\s*(?:-|–|to|\/|or)\s*R?[\s-]?\d{1,2}(?!\d|[,.]\d|\s*%|${UNIT}))?`, 'gi');
const ADDED_INCHES = new RegExp(String.raw`${ADDED}\b(\d{1,2}(?:\.\d+)?)[\s-]*${INCH}`, 'gi');
/** Near a figure that is not added: what is there now, or where the attic ends. */
const THERE_OR_END_BEFORE = /\b(?:existing|current\w*|already|old|has|have|had|now|from|over|on top of|achiev\w*|reach\w*|up to|bring\w*|total\w*|goal|code|final\w*|finish\w*|get\w*|end\w*)\b[^.,;\n]{0,30}$/i;
const THERE_OR_END_AFTER = /^[^.,;\n]{0,15}\b(?:existing|total|already|currently|overall)\b/i;
const isAnother = (text: string, at: number, end: number) => !THERE_OR_END_BEFORE.test(text.slice(0, at)) && !THERE_OR_END_AFTER.test(text.slice(end));

/** The first R-value the words give besides `value` that is neither the insulation there now nor where it ends. */
const anotherR = (text: string, value: number): string | null =>
  [...text.matchAll(/\bR[\s-]?(\d{1,2}(?:\.\d)?)\b/gi)].find((m) => Number(m[1]) !== value && isAnother(text, m.index, m.index + m[0].length))?.[0] ?? null;

/** After an added figure: it is where the attic ends, the old insulation in it ("R-49 including existing", "R-49 total R-value"). */
const FILL = String.raw`(?:(?:of|fiberglass|cellulose|blown|blown-in|loose|fill|insulation|in|to|the|attic|average|r[\s-]?value|value)\b[\s,-]*)*`;
const ABOUT = String.raw`(?:(?:approx\w*|about|around|avg|average)\.?\s+)?`;
const IT_ENDS_AT = new RegExp(
  String.raw`^[\s,(:-]*(?:(?:with|w\/)\s*(?:the\s+|what(?:['’]s|\s+is)\s+)?(?:existing|current|old|already|there)\b|(?<=^\s*)(?:in\s+total|combined|all\s+together)\b|(?:to|per|for|meets?)\s+(?:\w+\s+)?code\b|${FILL}(?:total\b(?!\s*(?:of\s+|area\s+|size\s+)?(?:\d|sq))|overall\b|altogether\b|final\b|finish(?:ed)?\b(?!\s+(?:attic|space|area|room))` +
    String.raw`|(?:when|once|upon|after|at)\s+(?:it\s+is\s+|we\s+are\s+)?(?:complet|done|finish)|(?:(?:which|that)\s+)?(?:incl\w*\.?|counting|combined|together)\s+(?:of\s+|with\s+)?(?:the\s+|what\s+|all\s+|any\s+)?(?:existing|current|old|already|is\b|R[\s-]?\d)))|^\s*[([]\s*(?:has\s+|now\s+)?(?:existing|current\w*|already|now|has)\b` +
    // In brackets, what is there now in either order: "(R-19 existing)", "(6 inches existing)", "(attic has R-19)", "(from R-19)".
    String.raw`|^\s*[([]\s*${ABOUT}(?:R[\s-]?)?\d{1,2}(?:\.\d+)?(?:[\s-]*${INCH})?\s*(?:is\s+|of\s+)?(?:existing|current\w*|already|now|there|old|in\s+place)\b` +
    String.raw`|^\s*[([]\s*(?:(?:the\s+)?(?:attic|it|space|there)\s+(?:currently\s+|already\s+|now\s+)?(?:has|had|is|was)|from)\s+(?:at\s+)?${ABOUT}(?:R[\s-]?\d|\d{1,2}(?:\.\d+)?[\s-]*${INCH})`,
  'i',
);
const endsAt = (words: string): ReadDepth => ({ depth: null, problem: problem('no_depth', `“${words}” may be where the insulation ends, with what is there now, and the words do not say how much was added.`) });

type ReadDepth = { depth: Depth | null; problem: Problem | null };
const twoDepths = (a: string, b: string): ReadDepth => ({ depth: null, problem: problem('depth_not_clear', `The words give more than one figure for what was added: “${a}” and “${b}”.`) });

/** The R-value added: the "adding ... R-xx" words, never "to achieve up to R-49" (standard wording) nor the R there now. */
function readAddedR(raw: string): ReadDepth {
  const text = plainWords(raw);
  let depth: Depth | null = null;
  let end: string | null = null;
  for (const m of text.matchAll(ADDED_R)) {
    const words = raw.slice(m.index, m.index + m[0].length).trim();
    if (IT_ENDS_AT.test(text.slice(m.index + m[0].length))) {
      end = words;
      continue;
    }
    if (m[2]) return { depth: null, problem: problem('depth_not_clear', `“${words}” is not one R-value.`) };
    if (depth && depth.value !== Number(m[1])) return twoDepths(depth.words, words);
    depth ??= { value: Number(m[1]), words, from: 'words' };
  }
  if (!depth && end) return endsAt(end);
  const other = depth && !end && anotherR(text, depth.value);
  return depth && other ? twoDepths(depth.words, other) : { depth, problem: null };
}

/** The inches added, when no R-value is written. */
function readAddedInches(raw: string): ReadDepth & { r: Depth | null } {
  const { r, ...read } = addedInches(raw);
  return { ...read, r: read.problem ? null : (r ?? null) };
}
/** "12 inches of R-38", "10 inches (R-30)": the R-value written is what was added. */
const R_OF_INCHES = /^[\s,(=/-]*(?:(?:of|or|at|an?|average|avg|blown|blown-in|in|loose|fill|fiberglass|cellulose|insulation|new|about|approx\w*)\b[\s,(-]*)*\bR[\s-]?(\d{1,2}(?:\.\d)?)\b/i;
function addedInches(raw: string): ReadDepth & { r?: Depth | null } {
  const text = plainWords(raw);
  const [m] = text.matchAll(ADDED_INCHES);
  if (!m) {
    const standard = /\bup to R[\s-]?\d{1,2}\b/i.exec(raw)?.[0];
    return { depth: null, problem: problem('no_depth', `The words do not say how much R-value was added.${standard ? ` “${standard}” is standard wording, so Koala does not use it.` : ''}`) };
  }
  const depth: Depth = { value: Number(m[1]), words: raw.slice(m.index, m.index + m[0].length).trim(), from: 'words' };
  if (IT_ENDS_AT.test(text.slice(m.index + m[0].length))) return endsAt(depth.words);
  const other = inchesIn(text).depths.find((d) => d.value !== depth.value && isAnother(text, d.at, d.end));
  if (other) return twoDepths(depth.words, other.words);
  const end = m.index + m[0].length;
  const r = R_OF_INCHES.exec(text.slice(end));
  const words = r ? `R-${r[1]}` : null;
  if (r && IT_ENDS_AT.test(text.slice(end + r[0].length))) return endsAt(raw.slice(end, end + r[0].length).replace(/^[\s,(=/-]+/, ''));
  const another = anotherR(text, r ? Number(r[1]) : 0);
  if (another) return twoDepths(words ?? depth.words, another);
  return { depth, problem: null, r: r ? { value: Number(r[1]), words: raw.slice(m.index, end + r[0].length).trim(), from: 'words' } : null };
}

/** Between an added R-value and its inches: "R-30 (4")", "R-30, about 4 inches". */
const BESIDE = /^[\s,.(=:/-]*(?:(?:or|at|approx\w*|about|around|avg|average|is|of|blown|blown-in|insulation|fiberglass|cellulose)\b[\s,.(=:/-]*)*$/i;
/** Further on, only inches that say they are the depth, and not a gap that is kept. */
const DEEP = /^\s*(?:deep|thick|of\s+(?:new\s+)?(?:insul|fiberglass|cellulose|blown)|(?:in\s+)?depth|average\b|avg\b)/i;
/** The inches the words give with an added R-value: Pricing's R per inch says whether they agree. A range counts as its middle. */
function inchesWith(raw: string, r: Depth): Depth | null {
  const text = plainWords(raw);
  const end = raw.indexOf(r.words) + r.words.length;
  const { depths } = inchesIn(text);
  const said = depths.find((d) => isAnother(text, d.at, d.end) && ((d.at >= end && BESIDE.test(text.slice(end, d.at))) || DEEP.test(text.slice(d.end))));
  if (!said) return null;
  const same = depths.filter((d) => d.at === said.at);
  return { value: same.reduce((a, d) => a + d.value, 0) / same.length, words: said.words, from: 'words' };
}

const PART_INCHES = /(\d+(?:\.\d+)?)[\s-]*(?:"|”|''|in\b|inch)/i;
/** "Two passes of 2 inches": the figure is one pass. */
const PASSES = /\b(?:passes|lifts|layers|coats)\s+(?:of|at)\b|\b(?:two|three|double)\s+\d/i;

/** "R-19 twice", "double R-30", "two rows": the R-value in all is not the one written. */
const TWICE = /\b(?:twice|doubled?|(?:two|three|2|3)\s+(?:rows?|layers?|passes|applications)|second\s+(?:row|layer))\b/i;

/** The inches of foam: the part's, unless the words give any other depth. */
function readFoamInches(l: QuoteLine): ReadDepth {
  const part = PART_INCHES.exec(l.part);
  const words = `${l.description ?? ''}\n${l.notes ?? ''}`;
  const said = inchesIn(words).depths;
  if (said.length && PASSES.test(words)) return { depth: null, problem: problem('depth_not_clear', `“${said[0]!.words}” may be the depth of one pass only.`) };
  const all = new Set([...(part ? [Number(part[1])] : []), ...said.map((s) => s.value)]);
  if (all.size > 1) {
    return { depth: null, problem: problem('depth_not_clear', `The line gives more than one depth: ${[...new Set([...(part ? [l.part] : []), ...said.map((s) => s.words)])].map((s) => `“${s}”`).join(' and ')}.`) };
  }
  if (part) return { depth: { value: Number(part[1]), words: l.part, from: 'part' }, problem: null };
  if (said[0]) return { depth: { value: said[0].value, words: said[0].words, from: 'words' }, problem: null };
  return { depth: null, problem: problem('no_depth', 'The line does not say how many inches of foam.') };
}

/** Standard wording ServiceMinder's parts carry: it says nothing of the line's own work. */
const STANDARD_WORDS = /\binstall\s+(?:fiberglass|cellulose)\s+blown[\s-]*in\s+insulation\s+to\s+achieve\s+up\s+to\s+R[\s-]?\d{1,2}/gi;
/** The R-values the words give the foam ("closed cell R-21"): never what is there now, nor "R-7 per inch". */
function foamR(words: string): Depth[] {
  const text = plainWords(words).replace(STANDARD_WORDS, (m) => ' '.repeat(m.length));
  return [...text.matchAll(/\bR[\s-]?(\d{1,2}(?:\.\d)?)\b/gi)]
    .filter((m) => !/\b(?:existing|current\w*|already|old|over|on top of)\b[^.,;\n]{0,30}$/i.test(text.slice(0, m.index)) && !/^\s*(?:per|an?|\/)\s*in(?:ch)?\b|^[^.,;\n]{0,15}\bexisting\b/i.test(text.slice(m.index + m[0].length)))
    .map((m) => ({ value: Number(m[1]), words: m[0], from: 'words' }));
}

/** What the words may add or install, and the products each is the right word for. */
const PRODUCT_WORDS: ReadonlyArray<[string, readonly ProductCode[], RegExp]> = [
  ['batts', ['batts'], /batts?\b(?!\s+(?:dam|baffle))/i],
  ['cellulose', ['cellulose'], /cellulose\b/i],
  ['fiberglass', ['fiberglass_blown', 'batts'], /fiberglass\b/i],
  ['open cell foam', ['ocsf'], /open[\s-]*cell\b/i],
  ['closed cell foam', ['ccsf'], /closed[\s-]*cell\b/i],
  ['spray foam', ['ocsf', 'ccsf'], /spray\s*foam\b/i],
  ['mineral wool', [], /(?:mineral|rock)\s*wool\b/i],
];
/** The words after "add" or "install" up to where they turn to what is there now or to a place. */
const PUT_IN = /\b(add|install|spray|blow|appl)\w*\b((?:(?!\b(?:over|existing|old|on top|to|under|beneath|above|behind|between|against|next to|remov\w*|and|then|add\w*|install\w*)\b)[^.;\n])*)/gi;
/** Another product than the part's that the words say is put in; "Install fiberglass ... up to R-49" is standard wording on any line. */
function anotherProduct(words: string, product: ProductCode): string | null {
  for (const m of plainWords(words).matchAll(PUT_IN)) {
    for (const [name, right, re] of PRODUCT_WORDS) if (!right.includes(product) && re.test(m[2]!) && !(name === 'fiberglass' && /^install$/i.test(m[1]!))) return name;
  }
  return null;
}

// --- Another kind of work on the same line -------------------------------------------------------

const INSULATES: ReadonlyArray<WorkKind> = ['blown', 'batts', 'foam'];
const NOT_DONE = /(?:\b(?:no|not|without|already|previously|was|were|been)|n[’']t)\b[^.,;\n]{0,25}$/i;
/** Someone else's, or sold apart. */
const NOT_OURS = /\bby\s+(?:the\s+)?(?:others?|owner|customer|homeowner|client)\b|\b(?:customer|homeowner|owner|client|others)\s+(?:will|to|is|has|did|does|remov|already)(?!\s+(?:also\s+)?(?:request|ask|approv|agree|aware|want|chos|elect|opt))|\bnot\s+(?:included|needed)/i;
/** Quoted or billed apart: never old insulation hauled "to a separate dumpster" or bagged separately. */
const SOLD_APART =
  /\bseparate(?=\s*(?:$|[,:)]|and\b|(?:\w+\s+)?(?:quote|proposal|estimate|invoice|bid|price|line|item|contract|job|project|visit|trip|phase|company|contractor|crew|charge|cost|fee|service|order)s?\b|from\s+(?:this|the)\s+(?:quote|proposal|estimate|price|line|job)\b))|(?<!\b(?:bag|haul|dispos|load|stack|pil|kept|keep)\w*\s+(?:[\w-]+\s+){0,3})\bseparately\b/i;
/** Where the sentence turns to another task, or to the business: "Customer to empty attic before we remove old insulation". */
const TURNS = /\b(?:before|after|once|when|until|while|then|so|we|crew|koala)\b/i;
/** "the old insulation", "existing batts". */
const OLD_ONES = String.raw`(?:(?:the|all|any|of|old|existing|current|attic|damaged|wet|dirty|loose|blown|blown-in)\s+)*(?:insulation|batts?|fiberglass|cellulose)`;
/** The same, said to be old: "clear insulation" alone may only move it. */
const SAID_OLD = String.raw`(?:(?:the|all|any|of)\s+)*(?:old|existing|current|damaged|wet|dirty)\s+(?:(?:attic|loose|blown|blown-in)\s+)*(?:insulation|batts?|fiberglass|cellulose)`;
/** "Clear insulation away from the soffits" only moves it. */
const FROM_AN_EDGE = String.raw`(?!\s+from\s+(?:the\s+|all\s+|any\s+)?(?:soffit|eave|vent|light|can|flue|chimney|hatch|edge|fan))`;
const TAKES_OUT = new RegExp(
  String.raw`\b(?:remov(?:e|es|ed|ing|al)|dispos(?:e|es|al|ing)|extract(?:s|ed|ing|ion)?|demo(?:s|ed|ing|lish\w*|lition)?(?!\s+(?:day|unit))|haul(?:ed|ing)?\s+(?:away|off)|get(?:ting)?\s+rid\s+of` +
    String.raw`|(?:tear(?:ing)?|torn|tore|rip(?:s|ped|ping)?|suck(?:s|ed|ing)?|vacuum(?:s|ed|ing)?|pull(?:s|ed|ing)?|strip(?:s|ped|ping)?|tak(?:e|es|en|ing)|took)[\s-]*out|(?<=\b(?:insulation|batts?|fiberglass|cellulose)\s+)(?:(?:comes?|coming)\s+out|(?:to\s+be\s+|is\s+|gets?\s+)?(?:(?:clean|clear|haul)ed\s+(?:out|away|off)${FROM_AN_EDGE}|taken\s+(?:up|down|away|off)|replaced))` +
    String.raw`|(?:clean|clear|scoop|shovel)(?:s|ed|ing)?\s+out\s+${OLD_ONES}|replac(?:e|es|ed|ing)\s+${OLD_ONES}|(?:tak(?:e|es|ing)|pull(?:s|ed|ing)?)\s+(?:up|down)\s+${OLD_ONES}|(?:haul|clean|clear|tak|tear|pull|rip|vacuum|suck)(?:e|s|es|ed|ing)?\s+${OLD_ONES}\s+(?:out|away|off|up|down)${FROM_AN_EDGE}` +
    // "Clear attic of old insulation", "clean up old insulation", "clear old insulation", "old insulation out, new in".
    String.raw`|(?:clean|clear|empt|gut|strip)(?:s|y|ies|ied|p?ed|p?ing)?\s+(?:out\s+)?(?:(?:the|entire|whole|attics?|crawl|space|crawlspace|area)\s+)+of\s+${OLD_ONES}(?!\s+(?:debris|dust|scraps))|clean(?:s|ed|ing)?\s+up\s+${OLD_ONES}(?!\s+(?:debris|dust|scraps))|clear(?:s|ed|ing)?\s+${SAID_OLD}(?!\s+(?:away|back|from|around|at|near|off|debris))|(?<=\b(?:old|existing)\s+(?:insulation|batts?)\s+)out(?=\s*(?:[,;.&+\n]|and\b|$))` +
    String.raw`|(?:vacuum|pull|strip|tear|gut|bag|suck)(?:s|p?ed|p?ing)?\s+(?:up\s+)?(?:the\s+|all\s+|of\s+)*(?:existing|old|current))\b`,
  'gi',
);
/** "Adding R-49 to removed attic space": where the old insulation is gone. */
const REMOVED_SPACE = /^removed\s+(?:attics?|crawl\s?space|areas?|spaces?|sections?|floor)\b\s*(?:space|area|section|floor)?\b(?!\s*(?:insulat|batts?|fiberglass|cellulose|foam))/i;
/** Removing these is not the insulation's removal. */
const NOT_INSULATION = /^\S+\s+(?:(?:out|away|off|rid)\s+)?(?:and\s+(?:replace|reinstall|reset|dispose\s+of)\s+)?(?:(?:of|the|all|any|old|existing|some|stored|customer\S*|homeowner\S*)\s+)*(?:storage|items?|belongings|boxes|contents|floor(?:ing|s|boards?)?|deck(?:ing)?|plywood|hatch\w*|lights?|fans?|vents?|doors?|covers?|trim|nails?|shelv\w*|debris|trash)\b/i;
/** ... unless old insulation is named after them: "remove flooring and old insulation", "remove storage, old insulation and debris". */
const NOT_LEFT = String.raw`(?!\s+(?:stay|remain|is|are|will|can|to\b|in\s+place|left|not|baffle|dam|guard|cover|ruler|marker|stop|hatch))`;
const AND_INSULATION = new RegExp(String.raw`^(?:(?!\b(?:add|install|blow|put|lay|leav|keep|stay|remain)\w*)[^.;\n])*?(?:(?:,|\/|\bplus\b|\band\b|&|\+)\s*(?:and\s+)?${SAID_OLD}|(?:\band\b|&|\+)\s*(?:the\s+|all\s+)*insulation)\b${NOT_LEFT}`, 'i');
const SEALS_AIR = /\bair[\s-]*seal(?:s|ing)?\b|\bair[\s-]*sealed\b(?!\s+(?:attic|space|area)\b)|\bseal(?:s|ed|ing)?\s+(?:(?:all|the|attic|air)\s+)*(?:top\s+plates|by-?pass(?:es)?|penetrations?|air\s+leaks?|leaks?|gaps?)\b/gi;
/** Foam named beside blown-in insulation or batts: work of its own, unless it is there already. */
const FOAMS = /\b(?:closed[\s-]*cell|open[\s-]*cell|spray(?:ed)?[\s-]*foam(?:ed|ing)?)\b/gi;
/** Only "foam": work of its own when it goes on a rim joist, a wall or the like ("Foam rim joist", "2" foam at rim joist"), never a board. */
const FOAMED_PLACE = String.raw`(?:(?:rim|band)[\s-]*(?:joists?|boards?)?|crawl\w*|walls?|slopes?|rafters?|roof\s?(?:line|deck)?|basements?|foundation|garages?|(?:box\s+)?sills?|joist\s+ends)`;
const NOT_NEW = String.raw`(?:(?!\b(?:existing|old|already|previous\w*|current\w*|was|is|has|had|not|no)\b)[^.;\n]){0,30}?`;
const JUST_FOAM = new RegExp(String.raw`\bfoam(?:ed|ing)?\b(?!\s*(?:board|baffle|dam|cover|chute))${NOT_NEW}\b${FOAMED_PLACE}\b|\b${FOAMED_PLACE}\b${NOT_NEW}\bfoam(?:ed|ing)?\b(?!\s*(?:board|baffle|dam|cover|chute))`, 'gi');
const FOAM_THERE = /\b(?:existing|old|over|already|around|on\s+top\s+of|under|current\w*|previous\w*|next\s+to)\b[^.,;\n]{0,25}$/i;
const PUTS_IN = /\bre-?insulat\w*|\breplac\w*\s+(?:it\s+)?with\b|\bremov\w*\s*(?:and|&|\/)\s*replac\w*|\b(?:add|install|blow|put|lay|spray|appl)(?:s|ed|ing|y|ies|ied|ying)?\b[^.;\n]{0,60}?(?:\bR[\s-]?\d{1,2}\b|\bbatts?\b(?!\s+(?:dam|baffle))|\b(?:insulation|fiberglass|cellulose)\b(?!\s+(?:dam|baffle|guard|cover|ruler|marker|stop))|\bfoam\b(?!\s*board))/gi;
/** "Ready for new insulation", "before installing R-30", "remove previously installed batts". */
const PUT_IN_LATER = /\b(?:before|prior\s+to|prep\w*|ready|allow\w*)\b[^.;\n]{0,30}$|\b(?:existing|old|previously|currently)\s*$/i;

/** The kinds of work the words name besides the line's own: priced here, and costed only if another line on the quote holds them. */
function otherWork(kind: WorkKind, raw: string): WorkKind[] {
  const text = plainWords(raw).replace(STANDARD_WORDS, (m) => ' '.repeat(m.length));
  const said = (re: RegExp, skip: (before: string, from: string, words: string, sentence: string) => boolean) =>
    [...text.matchAll(re)].some((m) => {
      const [before, from] = [text.slice(0, m.index), text.slice(m.index)];
      const [start, rest] = [before.split(/[.;\n]/).pop()!, from.split(/[.;\n]/)[0]!];
      const sentence = `${start}${rest}`;
      const clause = `${start.split(TURNS).pop()}${rest.split(TURNS)[0]}`;
      return !NOT_DONE.test(before) && !NOT_OURS.test(clause) && !SOLD_APART.test(clause) && !skip(before, from, m[0], sentence);
    });
  const also: WorkKind[] = [];
  if (kind !== 'removal' && said(TAKES_OUT, (_b, from) => REMOVED_SPACE.test(from) || (NOT_INSULATION.test(from) && !AND_INSULATION.test(from)))) also.push('removal');
  // Closed cell foam seals the air by itself.
  if (kind !== 'air_sealing' && kind !== 'foam' && said(SEALS_AIR, () => false)) also.push('air_sealing');
  // Top plates sealed with spray foam are air sealing.
  if ((kind === 'blown' || kind === 'batts') && said(FOAMS, (before, from, words) => FOAM_THERE.test(before) || /^[^.,;\n]{0,30}\b(?:existing|already)\b/i.test(from) || (/spray/i.test(words) && also.includes('air_sealing')))) also.push('foam');
  else if ((kind === 'blown' || kind === 'batts') && said(JUST_FOAM, (before, from, words, sentence) => FOAM_THERE.test(before) || /^[^.,;\n]{0,30}\b(?:existing|already)\b/i.test(from.slice(words.length)) || new RegExp(SEALS_AIR, 'i').test(sentence))) also.push('foam');
  // Air sealing is done with foam and caulk: only insulation counts there.
  if (!INSULATES.includes(kind) && said(PUTS_IN, (before, _f, words) => PUT_IN_LATER.test(before) || (kind === 'air_sealing' && /foam$/i.test(words)))) also.push('blown');
  return also;
}

const PART_R = /\bR[\s-]?(\d{1,2})\b|\bbatts?\s+(\d{2})\b/i;
/** Walls joined to another place ("the attic and exterior walls"); knee walls are the attic's own. */
const WALLS_TOO = /(?:\band|&|,|\/|\+|\bplus|\bwith)\s+(?:the\s+)?(?!knee)(?:[a-z]+\s+)?walls?\b|(?<!knee[\s-]?)\bwalls?\s*(?:and\b|&|\/|\+)/i;

// --- One line -----------------------------------------------------------------------------------

export function readLine(l: QuoteLine): Reading {
  const k = partKind(l.part, l.total > 0);
  // What a change order takes off a part the quote does not price is "own" to the database: it may be work all the same.
  if (k.type === 'money' || (l.reads !== null && !(l.reads === 'own' && l.changeOrder && l.total < 0))) return { type: 'money' };
  if (k.type === 'extra') return { type: 'extra', what: l.part.trim() || 'A line with no part name' };

  const description = l.description ?? '';
  const words = `${description}\n${l.notes ?? ''}`;
  const named = placeOf(words) ?? placeOf(l.part);
  const assumed: string[] = [];
  const out: WorkReading = {
    type: 'work', kind: k.kind, product: k.product, place: named ?? USUAL_PLACE[k.kind], placeNamed: named !== null,
    size: null, addedR: null, inches: null, saysR: [], also: [], problem: null, assumed,
  };
  const s = readSize(l, k.kind);
  out.size = s.size;
  let depthProblem: Problem | null = null;

  if (k.kind === 'blown') {
    const r = readAddedR(words);
    out.addedR = r.depth;
    depthProblem = r.problem;
    if (r.depth) {
      out.inches = inchesWith(words, r.depth);
      out.saysR = out.inches ? [r.depth] : [];
    } else if (!r.problem) {
      const inches = readAddedInches(words);
      out.inches = inches.depth;
      out.addedR = inches.r;
      out.saysR = inches.r ? [inches.r] : [];
      depthProblem = inches.problem;
    }
    if (named === 'walls' || placeOf(l.part) === 'walls' || WALLS_TOO.test(description)) depthProblem = problem('walls', 'Blown-in insulation in walls depends on how deep the walls are, and the line does not say.');
  } else if (k.kind === 'foam') {
    const f = readFoamInches(l);
    out.inches = f.depth;
    out.saysR = f.depth ? foamR(words) : [];
    depthProblem = f.problem;
  } else if (k.kind === 'batts') {
    const m = PART_R.exec(l.part);
    const r = readAddedR(description);
    const fromPart = m ? Number(m[1] ?? m[2]) : null;
    const other = fromPart === null ? null : anotherR(description, fromPart);
    if (fromPart !== null && r.depth && r.depth.value !== fromPart) depthProblem = problem('depth_not_clear', `The part says R-${fromPart} and the words say “${r.depth.words}”.`);
    else if (other) depthProblem = problem('depth_not_clear', `The part says R-${fromPart} and the words say “${other}”.`);
    else if (fromPart !== null) out.addedR = { value: fromPart, words: l.part, from: 'part' };
    else if (r.depth) out.addedR = r.depth;
    else depthProblem = r.problem ?? problem('no_depth', 'The line does not say the R-value of the batts.');
  }

  if (depthProblem?.code !== 'walls' && k.kind !== 'removal' && k.kind !== 'air_sealing') {
    const twice = TWICE.exec(words)?.[0];
    const other = anotherProduct(words, k.product);
    if (other) depthProblem = problem('part_and_words_differ', `The part is “${l.part.trim()}”, but the words say ${other}.`);
    else if (twice && k.kind !== 'foam') depthProblem = problem('depth_not_clear', `The words say “${twice}”, and Koala cannot tell how much was added in all.`);
  }

  out.also = otherWork(k.kind, words);
  // The rim joist is the foam's: blown-in insulation, or batts beside that foam, go where else the words say.
  if (named === 'rim_joist' && (k.kind === 'blown' || (k.kind === 'batts' && out.also.includes('foam')))) out.place = placeOf(words.replace(RIM, ' ')) ?? out.place;

  let sizeProblem = s.problem;
  if (out.size) sizeProblem = lengthProblem(out, out.size, words);
  out.problem = depthProblem?.code === 'walls' && sizeProblem?.code === 'many_areas' ? depthProblem : (sizeProblem ?? depthProblem);
  return out;
}

/** Places a length can run along besides the rim joist: Koala does not know how high they are. */
const BESIDES_RIM = /\bwalls?\b|\bceilings?\b|\broof\b|(?:\band|&|,|\/|\+|\bplus|\bwith|\binclud\w*|\bincl\.?)\s+(?:the\s+)?(?:[a-z]+\s+)?(?:attics?|floors?|ducts?|foundation|cantilevers?|garages?|slopes?)\b/i;

/** Openings and framing a length of foam can run along: not a rim joist, whatever stands beside them. */
const OTHER_LENGTHS = /\bwindows?\b|\bdoors?\b|\bheaders?\b|\bboots?\b|\btop\s+plates?\b|\bpipes?\b|\bchimneys?\b|\bbeams?\b|\bgirders?\b|\boverhangs?\b/i;
/** What a length of foam may say and still name no place: the product, how it goes on, figures and small words. */
const NO_PLACE =
  /^(?:install\w*|spray\w*|appl\w*|add\w*|seal\w*|insulat\w*|foam\w*|closed|open|cell|high|low|pressure|lp|kit|approx\w*|appx|average|avg|about|around|est|estimated|total|linear|lineal|feet|foot|ft|inch|inches|in|of|to|the|a|an|at|with|on|and|for|up|all|r|x|thick|deep|depth|includ\w*|new|perimeter|our|we|will|be|is|this|area|areas)$/i;
const SILL = /^(?:sill|sills|plate|plates|mud|box|joist|joists|end|ends|band)$/i;

/** Linear feet are a rim joist's length (its height is the owner's setting); anywhere else, or with a height written, Koala does not guess. */
function lengthProblem(r: WorkReading, size: Size, words: string): Problem | null {
  if (size.unit !== 'lnft') return null;
  const text = plainWords(words);
  const feet = text.match(FEET_FIGURE)?.[0];
  if (feet || inchesIn(text).height) return problem('no_height', `The line gives a height${feet ? ` (“${feet.trim()}”)` : ''} besides “${size.words}”.`, 'Type the size in square feet.');
  if (r.place === 'rim_joist' && !BESIDES_RIM.test(words) && !OTHER_LENGTHS.test(words)) return null;
  if (r.kind === 'foam' && !r.placeNamed && !OTHER_LENGTHS.test(words)) {
    const left = (text.replace(new RegExp(SIZE, 'gi'), ' ').match(/[a-z]+/gi) ?? []).filter((w) => !NO_PLACE.test(w));
    if (left.every((w) => SILL.test(w))) {
      r.place = 'rim_joist';
      r.assumed.push(left.length ? 'Linear feet of foam along the sill or the joists: read as a rim joist.' : 'Linear feet of foam with no place named: read as a rim joist.');
      return null;
    }
  }
  return problem('no_height', `“${size.words}” is a length, and the line does not say how high.`);
}

/** The reading with the owner's size in place of Koala's. What the owner left empty stays as read. */
export function corrected(l: QuoteLine, read: WorkReading, c: Correction): WorkReading {
  const out: WorkReading = {
    ...read,
    assumed: [],
    size: { value: c.size, unit: c.unit, words: 'Your size', from: 'owner' },
    addedR: c.addedR !== null ? { value: c.addedR, words: 'Your R-value', from: 'owner' } : read.addedR,
    inches: c.inches !== null ? { value: c.inches, words: 'Your inches', from: 'owner' } : read.kind === 'blown' && c.addedR !== null ? null : read.inches,
    saysR: [],
    problem: null,
  };
  // The owner's length is a rim joist's: the form says so.
  if (c.unit === 'lnft') out.place = 'rim_joist';
  if (c.size === 0) return out;
  const needs = needsDepth(out);
  if (needs) out.problem = problem('no_depth', ...needs);
  return out;
}

/** What the owner's size still lacks, and what to type. */
function needsDepth(r: WorkReading): [string, string] | null {
  if (r.kind === 'foam') return r.inches ? null : ['Your size has no inches of foam.', 'Type how many inches of foam too.'];
  if (r.kind === 'blown') return r.addedR || r.inches ? null : ['Your size has no R-value added.', 'Type the R-value added too.'];
  if (r.kind === 'batts') return r.addedR ? null : ['Your size has no R-value of the batts.', 'Type the R-value of the batts too.'];
  return null;
}

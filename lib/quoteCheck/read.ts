// Reads one line of a ServiceMinder quote into measured work: what it is, how big, and the R-value or
// inches added, each with the exact words it was read from. Nearly every line has quantity 1 and a
// lump price, with the size in its free-text description. Never a guess: words that can be read two
// ways ("382 SQFT ... Also ... 1042SQFT"), dense pack, several spaces or no size give a plain reason
// instead, and the owner types the size. Pure.
import { createHash } from 'node:crypto';
import { num } from '@/lib/format';
import type { JobType, ProductCode } from '@/lib/pricing';
import type { Correction, Depth, Problem, ProblemCode, QuoteLine, Reading, Size, SizeUnit, WorkKind, WorkReading } from './types';

const problem = (code: ProblemCode, text: string): Problem => ({ code, text });

/** The line's own key for a correction: ServiceMinder's line Id, else its place in the quote. */
export const lineKey = (l: Pick<QuoteLine, 'lineId' | 'lineNo'>): string => (l.lineId !== null ? `id:${l.lineId}` : `no:${l.lineNo}`);

/** What the line says, as one short code: a correction holds only while the line says the same. */
export const wordsHash = (l: Pick<QuoteLine, 'part' | 'description' | 'notes' | 'quantity'>): string =>
  createHash('md5').update(JSON.stringify([l.part, l.description, l.notes, l.quantity])).digest('hex');

// --- What the part is ---------------------------------------------------------------------------

const MONEY = /rebate|\bfees?\b|discount|reduction|\bcredit\b|coupon|promo|incentive/i;

type PartKind = { type: 'money' } | { type: 'extra' } | { type: 'work'; kind: WorkKind; product: ProductCode };
const isWork = (kind: WorkKind, product: ProductCode): PartKind => ({ type: 'work', kind, product });

function partKind(part: string): PartKind {
  const p = part.trim();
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

const PLACES: ReadonlyArray<[JobType, RegExp]> = [
  ['rim_joist', /\b(rim|band)[\s-]*(joists?|boards?)?\b/i],
  ['attic', /\battics?\b|\broof\s?(line|deck)?\b|\brafters?\b/i],
  ['crawlspace', /\bcrawl/i],
  ['garage', /\bgarages?\b/i],
  ['crawlspace', /\bbasements?\b|\bfoundation\b/i],
  ['walls', /\bwalls?\b/i],
];
const USUAL_PLACE: Record<WorkKind, JobType> = { blown: 'attic', batts: 'attic', air_sealing: 'attic', removal: 'attic', foam: 'crawlspace' };

const placeOf = (words: string): JobType | null => PLACES.find(([, re]) => re.test(words))?.[0] ?? null;

// --- Sizes --------------------------------------------------------------------------------------

const SQFT = String.raw`sq\.?[\s-]*f(?:ee|oo)?t|sqf|square[\s-]*f(?:ee|oo)t|s\.?f|ft²|ft2`;
const LNFT = String.raw`ln\.?[\s-]*f(?:ee|oo)?t|lin\.?[\s-]*f(?:ee|oo)?t|linear[\s-]*f(?:ee|oo)t|lineal[\s-]*f(?:ee|oo)t|l\.?f`;
const SIZE = new RegExp(String.raw`(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)[\s-]*(?:(${SQFT})|(${LNFT}))(?![a-z])`, 'gi');
/** What stands before a number that is not a whole size of its own: a range, 20x30, "per 40", $2. */
const NOT_A_SIZE_BEFORE = /(\d\s*(?:-|–|—|to|x|×|by)\s*|\bper\s+|\bevery\s+|\$\s*|\d[.,]?|[.,])$/i;
/** Past these a number is a slip of the keyboard, not a house. */
const SANE: Record<SizeUnit, [number, number]> = { sqft: [5, 50_000], lnft: [2, 5_000] };

function sizesIn(words: string): { sizes: Array<{ value: number; unit: SizeUnit; words: string }>; unclear: string | null } {
  const sizes: Array<{ value: number; unit: SizeUnit; words: string }> = [];
  for (const m of words.matchAll(SIZE)) {
    const value = Number(m[1]!.replace(/,/g, ''));
    const unit: SizeUnit = m[2] ? 'sqft' : 'lnft';
    const said = m[0].trim();
    // An R-value right before is no part of it: "R-30 to 1042SQFT".
    const before = words.slice(0, m.index).replace(/\bR[\s-]?\d{1,2}(\.\d)?\b/gi, 'R');
    if (NOT_A_SIZE_BEFORE.test(before) || value < SANE[unit][0] || value > SANE[unit][1]) return { sizes, unclear: said };
    sizes.push({ value, unit, words: said });
  }
  return { sizes, unclear: null };
}

const DENSE = /dense[\s-]*pack/i;
const MANY =
  /\b(multiple|several|various|two|three|both|[2-9])\s+(separate\s+|different\s+)?(attics\b|(attic|crawl)[\s-]*(spaces|areas|sections)\b|(spaces|areas|sections)\b)|\b(also|plus|as well as)\b[^.;\n]{0,60}\b(attic|area|space|walls?|crawl|garage|basement|rim)\b/i;

/** The size a line covers: from its words (its notes when its description says none), else its quantity. */
function readSize(l: QuoteLine): { size: Size | null; problem: Problem | null } {
  const none = (p: Problem) => ({ size: null, problem: p });
  const description = l.description ?? '';
  const all = `${description}\n${l.notes ?? ''}`;
  if (DENSE.test(all)) return none(problem('dense_pack', 'The words say dense pack, and Koala cannot tell how much of the work that is.'));
  let read = sizesIn(description);
  let from: Size['from'] = 'words';
  if (!read.sizes.length && !read.unclear) {
    read = sizesIn(l.notes ?? '');
    from = 'notes';
  }
  if (read.unclear) return none(problem('size_not_clear', `“${read.unclear}” is not a clear size.`));
  if (read.sizes.length > 1) return none(problem('more_than_one_size', `The words give more than one size: ${read.sizes.map((s) => `“${s.words}”`).join(' and ')}.`));
  const said = read.sizes[0];
  if (MANY.test(all)) return none(problem('many_areas', 'The words name more than one space, and Koala cannot tell what the size covers.'));
  const q = l.quantity ?? 1;
  if (q === 1) {
    if (!said) return none(problem('no_size', 'No size is written on this line.'));
    return { size: { ...said, from }, problem: null };
  }
  if (said) {
    if (q === said.value) return { size: { ...said, from }, problem: null };
    if (q >= SMALLEST_QUANTITY_SIZE) return none(problem('more_than_one_size', `The words say “${said.words}” and the quantity says ${num(q, 2)}.`));
    return none(problem('size_not_clear', `The quantity is ${num(q, 2)} and the words say “${said.words}”: Koala cannot tell the whole size.`));
  }
  if (q >= SMALLEST_QUANTITY_SIZE && q <= SANE.sqft[1] && placeOf(all) !== 'rim_joist') {
    return { size: { value: q, unit: 'sqft', words: `Quantity ${num(q, 2)}`, from: 'quantity' }, problem: null };
  }
  return none(problem('size_not_clear', `The quantity is ${num(q, 2)}, and the line does not say of what.`));
}
/** A quantity from here up is the size in square feet; under it, it could be bags or pieces. */
const SMALLEST_QUANTITY_SIZE = 50;

// --- R-value and inches -------------------------------------------------------------------------

/** "approx." and "avg." end no sentence. */
const plainWords = (t: string) => t.replace(/\b(approx|avg|est|appx)\./gi, '$1 ');
const ADDED_R = /\badd(?:ing|s|ed)?\b([^;\n]{0,50}?)\bR[\s-]?(\d{1,2}(?:\.\d)?)\b(\s*(?:-|–|to|\/|or)\s*R?[\s-]?\d{1,2}(?![\d,.]|\s*(?:sq|sf|ln|lin|lf|s\.f)))?/gi;
const ADDED_INCHES = /\badd(?:ing|s|ed)?\b[^.;\n]{0,40}?\b(\d{1,2}(?:\.\d)?)[\s-]*(?:"|”|''|in\b|inch(?:es)?\b)/gi;
/** Words between "adding" and an R that make it where the attic ends, not what is added. */
const ENDS_AT = /achiev|reach|\bup to\b|bring|total|\bget(ting)? to\b|\. *[A-Z]/i;

/** The R-value added: the "adding ... R-xx" words, never "to achieve up to R-49" (it is on every quote). */
function readAddedR(raw: string): { depth: Depth | null; problem: Problem | null } {
  const text = plainWords(raw);
  const found: Depth[] = [];
  for (const m of text.matchAll(ADDED_R)) {
    if (ENDS_AT.test(m[1]!)) continue;
    const words = m[0].trim();
    if (m[3]) return { depth: null, problem: problem('depth_not_clear', `“${words}” is not one R-value.`) };
    // The words as the quote has them (plainWords only drops a dot).
    found.push({ value: Number(m[2]), words: raw.includes(words) ? words : raw.slice(raw.search(/\badd/i)).match(/^[^;\n]*?\bR[\s-]?\d{1,2}(?:\.\d)?/i)?.[0] ?? words, from: 'words' });
  }
  if (new Set(found.map((f) => f.value)).size > 1) {
    return { depth: null, problem: problem('depth_not_clear', `The words add more than one R-value: ${found.map((f) => `“${f.words}”`).join(' and ')}.`) };
  }
  return { depth: found[0] ?? null, problem: null };
}

const PART_INCHES = /(\d+(?:\.\d+)?)[\s-]*(?:"|”|''|in\b|inch)/i;
const FOAM_INCHES = /(\d+(?:\.\d+)?)[\s-]*(?:"|”|''|in\b|inch(?:es)?\b)(?!\s*(?:o\.?\s?c\b|on[\s-]*cent|x\b|×))(?=[^.;\n]{0,25}\b(?:closed|open|cell|foam|spray|thick|deep)\b)/gi;

function readFoamInches(l: QuoteLine): { depth: Depth | null; problem: Problem | null } {
  const part = PART_INCHES.exec(l.part);
  const said = [...`${l.description ?? ''}`.matchAll(FOAM_INCHES)].map((m) => ({ value: Number(m[1]), words: m[0].trim() }));
  const all = new Set([...(part ? [Number(part[1])] : []), ...said.map((s) => s.value)]);
  if (all.size > 1) {
    return { depth: null, problem: problem('depth_not_clear', `The line gives more than one depth: ${[...(part ? [`“${l.part}”`] : []), ...said.map((s) => `“${s.words}”`)].join(' and ')}.`) };
  }
  if (part) return { depth: { value: Number(part[1]), words: l.part, from: 'part' }, problem: null };
  if (said[0]) return { depth: { ...said[0], from: 'words' }, problem: null };
  return { depth: null, problem: problem('no_depth', 'The line does not say how many inches of foam.') };
}

const PART_R = /\bR[\s-]?(\d{1,2})\b|\bbatts?\s+(\d{2})\b/i;

// --- One line -----------------------------------------------------------------------------------

export function readLine(l: QuoteLine): Reading {
  const k = partKind(l.part);
  if (k.type === 'money' || l.reads !== null) return { type: 'money' };
  if (k.type === 'extra') return { type: 'extra', what: l.part.trim() || 'A line with no part name' };

  const description = l.description ?? '';
  const words = `${description}\n${l.notes ?? ''}`;
  const named = placeOf(words);
  const assumed: string[] = [];
  const out: WorkReading = {
    type: 'work', kind: k.kind, product: k.product, place: named ?? USUAL_PLACE[k.kind], placeNamed: named !== null,
    size: null, addedR: null, inches: null, problem: null, assumed,
  };
  const s = readSize(l);
  out.size = s.size;
  let depthProblem: Problem | null = null;

  if (k.kind === 'blown') {
    const r = readAddedR(description);
    out.addedR = r.depth;
    depthProblem = r.problem;
    if (!r.depth && !r.problem) {
      const inches = [...plainWords(description).matchAll(ADDED_INCHES)].map((m) => ({ value: Number(m[1]), words: m[0].trim() }));
      if (new Set(inches.map((i) => i.value)).size === 1) out.inches = { ...inches[0]!, from: 'words' };
      else depthProblem = problem('no_depth', 'The words do not say how much R-value was added. “Up to R-49” is on every quote, so Koala does not use it.');
    }
    if (named === 'walls') depthProblem = problem('walls', 'Blown-in insulation in walls depends on how deep the walls are, and the line does not say.');
    else if (/\binstall\w*\b[^.;\n]{0,20}\bbatts?\b/i.test(description)) depthProblem = problem('part_and_words_differ', 'The part is blown-in insulation, but the words say batts.');
  } else if (k.kind === 'foam') {
    const f = readFoamInches(l);
    out.inches = f.depth;
    depthProblem = f.problem;
  } else if (k.kind === 'batts') {
    const m = PART_R.exec(l.part);
    const r = readAddedR(description);
    const fromPart = m ? Number(m[1] ?? m[2]) : null;
    if (fromPart !== null && r.depth && r.depth.value !== fromPart) depthProblem = problem('depth_not_clear', `The part says R-${fromPart} and the words say “${r.depth.words}”.`);
    else if (fromPart !== null) out.addedR = { value: fromPart, words: l.part, from: 'part' };
    else if (r.depth) out.addedR = r.depth;
    else depthProblem = r.problem ?? problem('no_depth', 'The line does not say the R-value of the batts.');
  }

  let sizeProblem = s.problem;
  if (out.size) sizeProblem = lengthProblem(out, out.size);
  out.problem = sizeProblem ?? depthProblem;
  return out;
}

/** Linear feet are a rim joist's length (its height is the owner's setting); anywhere else the height is missing. */
function lengthProblem(r: WorkReading, size: Size): Problem | null {
  if (size.unit !== 'lnft' || r.place === 'rim_joist') return null;
  if (r.kind === 'foam' && !r.placeNamed) {
    r.place = 'rim_joist';
    r.assumed.push('Linear feet of foam with no place named: read as a rim joist.');
    return null;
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
    inches: c.inches !== null ? { value: c.inches, words: 'Your inches', from: 'owner' } : read.inches,
    problem: null,
  };
  // The owner's length is a rim joist's: the form says so.
  if (c.unit === 'lnft') out.place = 'rim_joist';
  if (c.size === 0) return out;
  const needs = needsDepth(out);
  if (needs) out.problem = problem('no_depth', needs);
  return out;
}

function needsDepth(r: WorkReading): string | null {
  if (r.kind === 'foam') return r.inches ? null : 'Type how many inches of foam too.';
  if (r.kind === 'blown') return r.addedR || r.inches ? null : 'Type the R-value added too.';
  if (r.kind === 'batts') return r.addedR ? null : 'Type the R-value of the batts too.';
  return null;
}

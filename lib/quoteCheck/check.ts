// One ServiceMinder quote, checked (docs/quote-check.md): what the business receives for it (the
// customer's price before sales tax plus the rebates the program pays, both worked out by the
// database: quote_check_read) next to what the same work costs today. A quote is taken with its
// accepted change orders. Below job cost: nothing is left. Low: something is left, under the owner's
// share. OK: at or over it. Can't tell yet: a line of work could not be read, and the reason. Pure.
import { num, usd } from '@/lib/format';
import type { Coster, JobCost, LineCost } from './cost';
import { corrected, figuresIn, isExtra, lineKey, namesBesidesAttic, placeOf, readLine, wordsHash } from './read';
import type { Correction, KindFilter, Problem, QuoteLine, Reading, Result, SaleStatus, Size, WorkKind, WorkReading } from './types';

export interface Review {
  note: string | null;
  leftOut: boolean;
  reason: string | null;
}

export interface QuoteMember {
  id: number;
  via: 'change_order' | 'bundled';
  /** Counted with the quote (accepted). */
  counted: boolean;
  title: string | null;
  /** What the owner said of it while it was still a quote of its own. */
  review: Review | null;
}

export interface QuoteInput {
  id: number;
  customer: string | null;
  contactId: string | null;
  address: string | null;
  /** The quote's date (the day it was accepted when ServiceMinder gives none). */
  date: string | null;
  statusText: string | null;
  acceptedOn: string | null;
  open: boolean;
  title: string | null;
  /** What the customer pays, tax in; null while ServiceMinder's lines are not read. */
  customerPays: number | null;
  tax: number;
  /** null while it depends on a proposal whose lines Koala does not have (waitsFor). */
  programPays: number | null;
  waitsFor?: number | null;
  servicePrice: number;
  linesRead: boolean;
  /** A change order whose original Koala does not have. */
  originalMissing: number | null;
  /** Bundled with another proposal but judged on its own. */
  bundledWith: number | null;
  members: QuoteMember[];
  lines: QuoteLine[];
  corrections: Correction[];
  review: Review | null;
}

/**
 * What a line is in the check. work: costed. left_out: an extra with no Koala cost, its price left out
 * too. extra_off: money taken off such an extra. money: a rebate, a discount, a fee. taken_off / takes_off: work a change order (or a line of
 * the quote itself) took off, and the line that did. no_work: the owner said it is only a price.
 */
export type LineRole = 'work' | 'left_out' | 'extra_off' | 'money' | 'taken_off' | 'takes_off' | 'no_work';

export interface CheckedLine {
  line: QuoteLine;
  key: string;
  role: LineRole;
  reading: Reading;
  cost: LineCost | null;
  problem: Problem | null;
  notes: string[];
  /** The owner's size: used, or old (ServiceMinder changed the line since). */
  correction: 'used' | 'old' | null;
  /** The size the owner typed, while it is used. */
  typed: Size | null;
  /** The owner's size can be typed here. */
  correctable: boolean;
}

export interface CheckedQuote extends Omit<QuoteInput, 'lines'> {
  sale: SaleStatus;
  lines: CheckedLine[];
  kinds: KindFilter[];
  /** The customer's price before tax, plus what the program pays. */
  received: number | null;
  /** The price of the extras left out on both sides. */
  leftOutPrice: number;
  /** The part of a discount on the whole job that left with the extras. */
  discountOnExtras: number;
  /** received less leftOutPrice: what the job cost is held against. */
  compared: number | null;
  cost: JobCost | null;
  left: number | null;
  /** left as a share of compared; null when nothing is received. */
  leftShare: number | null;
  /** leftShare as the percent shown, one decimal: under the owner's share it never reads as that share. */
  leftPct: number | null;
  /** The dollars more it would take to reach the owner's share (0 for OK). */
  needed: number | null;
  result: Result;
  /** Why Koala can't tell, for the whole quote: a line's reason starts with its part. */
  reasons: Problem[];
  /** The first reason, and how many more lines there are: for a list. */
  why: string | null;
  notes: string[];
  /** Costs Koala knows are missing from the figures: said wherever they are shown. */
  missing: string[];
  /** What the owner said of a quote ServiceMinder has since joined to this one. */
  earlier: string[];
  /** The joined quotes the owner had left out and that count here now: the owner decides again. */
  joinedLeftOut: number[];
}

const cents = (n: number) => Math.round(n * 100);
const partKey = (p: string) => p.trim().toLowerCase().replace(/\s+/g, ' ');
/** A line's reason after its part's name: "Fiberglass: no size is written." */
const midSentence = (t: string) => t.replace(' on this line.', '.').replace(/^(?!Koala|Pricing|R-)[A-Z](?=[a-z ])/, (c) => c.toLowerCase());
const sameKind = (a: QuoteLine, b: QuoteLine) => partKey(a.part) === partKey(b.part);

/** "The “Fiberglass” line for $3,000.00": two lines can have one part name. */
const lineName = (l: CheckedLine) => `“${l.line.part.trim()}” line for ${usd(l.line.total, true)}`;

/** A lower price, never a word about work; a credit, a refund or a reduction can be either. */
const DISCOUNT = /\d\s*%|discount|promo|coupon|price/i;
const PRICE_CUT = new RegExp(`${DISCOUNT.source}|reduc|credit|refund`, 'i');
const TAKES_WORK_OFF = /remov|tak(e|en|ing)\s+(\w+\s+)?off|delet|cancel|declin|omit|no longer|without|\bnot\b/i;
/** The words say that the job got smaller, with or without how much. */
const JOB_SMALLER = new RegExp(
  String.raw`\bsmaller\b(?!\s+(?:price|cost|total|bill|amount|invoice|payment|deposit)\b)|\bshorter\b|\bdownsiz|\bshr[aiu]nk|\b(?:re|over|mis)-?\s?measur|\buninsulated\b|\bpart(?:ly|ially)\b|\b(?:part|portion|section)\s+of\s+(?:the\s+)?(?:attic|crawl|area|job|work|house|basement|garage)|\bonly\b[^.;\n]{0,30}\b(?:done|insulated|completed)\b` +
    String.raw`|\b(?:reduc|decreas|lower|less|fewer|cut|credit|refund|adjust|correct)\w*\b[^.,;\n]{0,25}\b(?:area|scope|footage|size|work|square\s+f(?:ee|oo)t|sq\.?\s*ft|sqft)\b` +
    String.raw`|\b(?:area|scope|footage|size|square\s+f(?:ee|oo)t|sq\.?\s*ft|sqft)\b[^.,;\n]{0,25}\b(?:reduc|decreas|lower|less|cut|adjust|correct)`,
  'i',
);
/** The size, the R-value or the work was not what the quote says: "square footage was wrong", "attic is 900", "skipped back section", "lowered R-value", "less insulation". */
const OF_ITS_PRICE = String.raw`(?:price|cost|charge|rate|total|bill|discount|promo|rebate|deposit|fee|\d\s*%)`;
const A_SIZE = String.raw`(?:areas?|scope|footage|sizes?|square\s+f(?:ee|oo)t|sq\.?\s*ft|sqft)`;
const HOW_MUCH = String.raw`(?:r[\s-]?values?|depth|thickness|insulation|material|bags?|batts?|cellulose|fiberglass|foam)`;
const FEWER = String.raw`(?:reduc|decreas|lower|less|fewer|unused|leftover)`;
const NOT_AS_QUOTED = new RegExp(
  String.raw`\b(?:mis|re|over)?-?measur(?:ed?|ing|ements?)\b|\bover-?\s?quoted\b` +
    String.raw`|\b(?:differen\w*|wrong|incorrect|error|mistakes?|actual)\b[^.,;\n]{0,25}\b${A_SIZE}\b|\b${A_SIZE}\b[^.,;\n]{0,25}\b(?:differ\w*|wrong|incorrect|error|mistakes?|(?:was|is|were)\s+off)\b` +
    String.raw`|\b(?:attic|crawl\w*|basement|garage|area|space|house|it)\s+(?:is|was|came\s+(?:in\s+at|out\s+(?:to|at)|to)|=)\s+(?:(?:only|just|really|actually|about)\s+)*\d[\d,]{2,}\b(?!\s*%)` +
    String.raw`|\bskip|\bexclud|\binaccessible\b|\balready\s+(?:been\s+)?(?:insulated|done|complete)|(?:\bnot|n[’']t)\s+(?:insulat|do\b|doing|done|finish|complet|access|reach)` +
    String.raw`|\b${FEWER}\w*\b(?:(?!\b${OF_ITS_PRICE})[^.,;\n]){0,25}?\b${HOW_MUCH}\b(?!\s+(?:\w+\s+)?${OF_ITS_PRICE})|\b${HOW_MUCH}\s+(?:(?:was|is|has\s+been)\s+)?(?:reduced|decreased|lowered|less)\b`,
  'i',
);
/** A credit for one place besides the attic itself is that place's work gone, or a lower price: the owner says which. */
const A_PART_OF_IT = /\b(?:porch|garage|kneewalls?|knee\s+walls?|sun\s?room|breezeway|dormer|addition|bonus\s+room|bump[\s-]?out|section|closet)(?:e?s)?\b(?!\s+(?:door|hatch|access|light|fan|clean|floor|shel))/i;
const HALF_OF_IT = /\bhalf\b(?!\s+(?:of\s+)?(?:the\s+)?(?:off|deposit|payment|cost|fees?|tax|balance|refund)\b)/i;
const jobSmaller = (words: string): boolean => JOB_SMALLER.test(words) || NOT_AS_QUOTED.test(words) || (HALF_OF_IT.test(words) && !DISCOUNT.test(words));
const creditsAPart = (words: string): boolean => A_PART_OF_IT.test(words) && !DISCOUNT.test(words);
/** Money off that is only that. Under "Sales" nothing else says so: a change order's words that name neither a price nor a gesture are asked about. */
const ONLY_MONEY = new RegExp(`${PRICE_CUT.source}|goodwill|courtesy|special|saving|gesture|thank|loyal|referral|veteran|military|senior|neighbor|friend|family|deposit|payment|financ|rebate|incentive|\\bhalf\\s+off\\b|\\$\\s*\\d`, 'i');
/** Before or after a size on a line that takes money off: that much came off ... */
const COMES_OFF_BEFORE = /\b(?:remov\w*|take|taken|taking|took|less|minus|reduc\w*\s+(?:[\w-]+\s+){0,3}(?:by|of)|deduct\w*|subtract\w*|skip\w*|delet\w*|cancel\w*|credit\w*|refund\w*|omit\w*|declin\w*|drop\w*|cut|without|not|no longer)\b[^.;\n]*$/i;
const COMES_OFF_AFTER = /^[^.;\n]{0,25}\b(?:removed|taken off|off|less|deleted|cancell?ed|omitted|declined|dropped|not (?:needed|wanted|done))\b/i;
/** ... or that much is what is left, or what there was: never the size that came off. */
const IS_LEFT_BEFORE = /\b(?:now|total\w*|instead|only|remain\w*|leav\w*|left|new|revised|final|becomes?|keep\w*|still|down|from|was)\b[^.;\n]{0,25}$|\bto\s+(?:about\s+|approx\w*\.?\s+|just\s+|an?\s+)?$/i;
const IS_LEFT_AFTER = /^[^.;\n]{0,25}\b(?:total|remain\w*|left|only|now|instead|stays?|kept|to)\b/i;
/** The words say that the size is what came off. */
function comesOff(words: string, size: string): boolean {
  const at = words.indexOf(size);
  if (at < 0) return false;
  const [before, after] = [words.slice(0, at), words.slice(at + size.length)];
  return !IS_LEFT_BEFORE.test(before) && !IS_LEFT_AFTER.test(after) && !DISCOUNT.test(words) && (COMES_OFF_BEFORE.test(before) || COMES_OFF_AFTER.test(after));
}

const work = (l: CheckedLine): WorkReading | null => (l.role === 'work' && l.reading.type === 'work' ? l.reading : null);
/** The words give a size or a depth: less of it, or a lower price for it. A discount says neither when no line has another figure. */
function givesFigures(words: string, lines: readonly CheckedLine[]): boolean {
  const f = figuresIn(words);
  if (!f.sizes.length && !f.rs.length && !f.inches.length) return false;
  if (!DISCOUNT.test(words)) return true;
  const has = (of: (r: WorkReading) => number | undefined, n: number) => lines.some((l) => { const r = work(l); return r !== null && of(r) === n; });
  return IN_ITS_PLACE.test(words) || f.sizes.some((n) => !has((r) => r.size?.value, n)) || f.rs.some((n) => !has((r) => r.addedR?.value, n)) || f.inches.some((n) => !has((r) => r.inches?.value, n));
}
/** Up to "for", "by", "not" and the like, a phrase that takes work off: "Remove rim joist foam" of "Remove rim joist foam, not covered by rebate". */
const REMOVES = /\b(?:remov\w*|delet\w*|cancel\w*|declin\w*|omit\w*|drop\w*|tak(?:e|en|ing)\s+(?:\w+\s+)?off)\b/i;
const removesWork = (words: string): boolean =>
  words.split(/[.,;:\n]|\b(?:by|not?|without|for|from|under|because|since|as)\b/i).some((t) => REMOVES.test(t) && !/\brebate/i.test(t) && (placeOf(t) !== null || KIND_WORDS.some(([re]) => re.test(t))));

/**
 * On the quote itself, money off is money, unless the line gives back the whole price of another line of
 * its part ("Rim joists removed from scope") or its words take work off.
 */
export function mayTakeOff(l: QuoteLine, lines: readonly QuoteLine[]): boolean {
  if (l.total >= 0) return false;
  if (l.changeOrder) return true;
  const words = `${l.description ?? ''} ${l.notes ?? ''}`;
  if (l.reads === 'program' || l.reads === 'reversal') return false;
  const sales = partKey(l.part) === 'sales';
  if (!sales && isExtra(l.part)) return false;
  if (jobSmaller(words) && !/\brebates?\b/i.test(words)) return true;
  return (!DISCOUNT.test(words) && !/remov|disposal/i.test(l.part) && removesWork(`${sales ? '' : `${l.part} `}${words}`) && REMOVES.test(words)) || (!sales && lines.some((o) => sameKind(o, l) && cents(o.total) === -cents(l.total)));
}

export function checkQuote(q: QuoteInput, coster: Coster): CheckedQuote {
  const corrections = new Map(q.corrections.map((c) => [`${c.proposalId}|${c.lineKey}`, c]));
  const lines = q.lines.map((l): CheckedLine => {
    const key = lineKey(l);
    const takes = mayTakeOff(l, q.lines);
    const read = readLine(takes ? { ...l, changeOrder: true } : l);
    const c = corrections.get(`${l.proposalId}|${key}`);
    const current = c !== undefined && c.wordsHash === wordsHash(l);
    const out: CheckedLine = { line: l, key, role: 'money', reading: read, cost: null, problem: null, notes: [], correction: null, typed: c && current ? { value: c.size, unit: c.unit, words: 'Your size', from: 'owner' } : null, correctable: false };
    // A line that takes money off is money, unless it may take work off.
    if (read.type === 'money' || (l.total < 0 && !takes)) return { ...out, reading: { type: 'money' } };
    if (read.type === 'extra' && l.total >= 0) return { ...out, role: 'left_out' };
    // Free-form money off can hold a size of the owner's too: how much work came off.
    out.correctable = read.type === 'work' || c !== undefined;
    if (c) out.correction = current ? 'used' : 'old';
    if (c && !current) out.notes.push('ServiceMinder changed this line after you typed a size, so your size is not used. Check it again.');
    if (read.type === 'extra') return { ...out, role: 'takes_off' };
    const reading = c && current ? corrected(l, read, c) : read;
    out.reading = reading;
    out.role = l.total < 0 ? 'takes_off' : c && current && c.size === 0 ? 'no_work' : 'work';
    out.problem = out.role === 'work' ? reading.problem : null;
    return out;
  });

  const less = takeOffs(lines);
  takeOffExtras(lines);
  addsOrReplaces(lines);
  const missing = twoJobs(lines);
  sizeAirSealing(lines, less);

  // The cost of each line of work: the first of a kind carries its setup.
  const setUp = new Set<string>();
  for (const l of lines) {
    if (l.role !== 'work' || l.reading.type !== 'work' || l.problem || !l.reading.size) continue;
    const r = l.reading;
    const { value, unit } = l.reading.size;
    const measured = value - (less.get(l) ?? 0);
    const high = coster.settings.rimHeightFt;
    l.notes.push(...r.assumed);
    if (unit === 'lnft') l.notes.push(`${num(measured, 1)} linear ft of rim joist, taken as ${num(high, 2)} ft high: ${num(measured * high, 1)} sq ft.`);
    if (less.has(l)) l.notes.push(`${lines.some((t) => t.role === 'takes_off' && t.line.changeOrder) ? 'A change order' : 'Another line'} took ${num(less.get(l)!, 1)} ${unit === 'lnft' ? 'linear ft' : 'sq ft'} off.`);
    const differ = rDiffers(r, coster.rPerInch(r.product));
    if (differ) {
      l.problem = differ;
      continue;
    }
    const priced = coster.line(r, unit === 'lnft' ? measured * high : measured, !setUp.has(r.product));
    if ('problem' in priced) l.problem = priced.problem;
    else {
      setUp.add(r.product);
      l.cost = priced.cost;
      if (priced.cost.note) l.notes.push(priced.cost.note);
    }
  }

  // Each reason once, in the lines' order.
  const reasons: Problem[] = [];
  const say = (p: Problem) => {
    if (!reasons.some((r) => r.code === p.code && r.text === p.text)) reasons.push(p);
  };
  if (q.originalMissing !== null) say({ code: 'original_missing', text: `This is a change order, and Koala does not have the quote it changes (${q.originalMissing}).` });
  if (!q.linesRead || q.customerPays === null) say({ code: 'lines_not_read', text: 'ServiceMinder has not sent all the lines of this quote yet.' });
  if (q.programPays === null) say({ code: 'rebate_not_known', text: `What the rebate program pays depends on quote ${q.waitsFor ?? 'another quote'}, and Koala does not have its lines.` });
  // A line's reason, away from the line: with its part's name, and how many lines it holds for.
  const stuck = lines.flatMap((l) => (l.problem ? [{ code: l.problem.code, text: l.problem.text, part: l.line.part.trim() || 'A line with no part name' }] : []));
  const alike = (a: (typeof stuck)[number], b: (typeof stuck)[number]) => a.code === b.code && a.text === b.text && partKey(a.part) === partKey(b.part);
  for (const p of stuck) {
    const n = stuck.filter((o) => alike(p, o)).length;
    say({ code: p.code, text: p.code === 'take_off' || p.code === 'adds_or_replaces' ? p.text : `${p.part}${n > 1 ? ` (${n} lines)` : ''}: ${midSentence(p.text)}` });
  }
  const saidFirst = reasons.length && stuck[0]?.code === reasons[0]!.code ? stuck.filter((o) => alike(stuck[0]!, o)).length : 0;
  const more = stuck.length - saidFirst;
  const costed = lines.flatMap((l) => (l.cost ? [l.cost] : []));
  if (!reasons.length && !costed.length) say({ code: 'nothing_to_check', text: 'Nothing on this quote is work Koala has a cost for.' });

  // Money off an extra comes off that extra; more than the extra cost is off the job.
  const extras = new Map<string, number>();
  for (const l of lines) if (l.role === 'left_out' || l.role === 'extra_off') extras.set(partKey(l.line.part), (extras.get(partKey(l.line.part)) ?? 0) + cents(l.line.total));
  const extraPrice = [...extras.values()].reduce((a, c) => a + Math.max(0, c), 0);
  const works = lines.filter((l) => l.role === 'work');
  if (!reasons.length && extraPrice > 0 && works.every((l) => cents(l.line.total) === 0)) {
    say({ code: 'price_elsewhere', text: `Every line of work on this quote is $0, so its price may be on the ${usd(extraPrice / 100)} of extras Koala has no cost for.` });
  }
  const discountOnExtras = shareDiscounts(lines, extraPrice, cents(q.servicePrice));
  const leftOut = extraPrice - discountOnExtras;
  const received = q.customerPays === null || q.programPays === null ? null : cents(q.customerPays) - cents(q.tax) + cents(q.programPays);
  const compared = received === null ? null : received - leftOut;
  const cost = reasons.length ? null : coster.job(costed);
  const left = cost && compared !== null ? compared - cents(cost.total) : null;
  const share = coster.settings.keepShare;
  const enough = cost ? Math.ceil(cents(cost.total) / (1 - share) - 1e-6) : null;
  const result: Result = left === null || compared === null || enough === null ? 'unknown' : left <= 0 ? 'below' : compared >= enough ? 'ok' : 'low';

  const notes: string[] = [];
  if (lines.some((l) => /high[\s-]*pressure/i.test(`${l.line.part} ${l.line.description ?? ''} ${l.line.notes ?? ''}`))) {
    notes.push('The quote says high pressure foam. Koala prices it at your kit cost.');
  }
  if (q.servicePrice) notes.push(`${usd(q.servicePrice, true)} of the price is ServiceMinder’s service charge, with no work written for it. It is counted in what you receive.`);
  if (q.bundledWith !== null) notes.push(`ServiceMinder bundles this quote with ${q.bundledWith}. It is checked on its own until both are accepted.`);
  const waiting = q.members.filter((m) => !m.counted).length;
  if (waiting) notes.push(waiting === 1 ? 'One change order is not accepted, so it is not counted.' : `${waiting} change orders are not accepted, so they are not counted.`);

  const earlier: string[] = [];
  const joinedLeftOut: number[] = [];
  for (const m of q.members) {
    if (m.review?.leftOut) {
      const undecided = m.counted && !q.review?.leftOut;
      if (undecided) joinedLeftOut.push(m.id);
      earlier.push(`You left out quote ${m.id} (${m.review.reason}) before ServiceMinder joined it to this one.${undecided ? ' Its price and work are counted here. Leave out this quote if it should not count.' : ''}`);
    }
    if (m.review?.note) earlier.push(`Your note on quote ${m.id}, now part of this one: ${m.review.note}`);
  }

  const leftShare = left !== null && compared !== null && compared > 0 ? left / compared : null;
  const pct = leftShare === null ? null : Math.round(leftShare * 1000) / 10;
  const keepPct = Math.round(share * 1000) / 10;
  const dollars = (c: number | null) => (c === null ? null : c / 100);
  return {
    ...q,
    sale: q.acceptedOn ? 'sold' : q.open ? 'open' : 'not_sold',
    lines,
    kinds: [...new Set(lines.flatMap((l): KindFilter[] => (l.role === 'work' && l.reading.type === 'work' ? [l.reading.kind] : l.role === 'left_out' ? ['extra'] : [])))],
    received: dollars(received),
    leftOutPrice: leftOut / 100,
    discountOnExtras: discountOnExtras / 100,
    compared: dollars(compared),
    cost,
    left: dollars(left),
    leftShare,
    leftPct: pct !== null && result === 'low' && pct >= keepPct ? Math.round(keepPct * 10 - 1) / 10 : pct,
    needed: result === 'unknown' ? null : result === 'ok' ? 0 : dollars(enough! - compared!),
    result,
    reasons,
    why: reasons[0] ? `${reasons[0].text}${more ? ` ${more === 1 ? '1 more line' : `${more} more lines`} could not be checked.` : ''}` : null,
    notes,
    missing,
    earlier,
    joinedLeftOut,
  };
}

/**
 * What the change orders (and lines of the quote itself: mayTakeOff) take off: a whole line (the same part and amount), or part of one (a smaller
 * size on the line that takes it off, when the words say it is what came off: "now 900SQFT" is what is
 * left). A price cut leaves the work. Anything else is not guessed: the
 * line's own size at a smaller amount may be a lower price or less work, so the owner says which. Returns how
 * much comes off each line's own size.
 */
function takeOffs(lines: CheckedLine[]): Map<CheckedLine, number> {
  const less = new Map<CheckedLine, number>();
  for (const t of lines) {
    if (t.role !== 'takes_off') continue;
    const r = t.reading;
    const words = `${t.line.description ?? ''} ${t.line.notes ?? ''}`;
    const free = r.type === 'extra' ? workItNames(t, words, lines) : null;
    const size = t.typed ?? (r.type === 'work' ? r.size : free?.size) ?? null;
    const still = lines.filter((l) => (l.role === 'work' || l.role === 'left_out') && !less.has(l));
    let same = still.filter((l) => sameKind(l.line, t.line) || (r.type === 'work' && l.role === 'work' && l.reading.type === 'work' && sameWork(l.reading, r)));
    if (free && !same.some((l) => cents(l.line.total) === -cents(t.line.total))) same = still.filter((l) => free.of.includes(l));
    const whole = t.correction === 'used' ? [] : same.filter((l) => cents(l.line.total) === -cents(t.line.total));
    // A lower price only: no size, and not the whole of a line ("Credit for the attic", all of it, is the work gone).
    const lower = t.correction !== 'used' && PRICE_CUT.test(words) && !TAKES_WORK_OFF.test(words) && !jobSmaller(words) && !(t.line.changeOrder && creditsAPart(words));
    const figures = /\brebates?\b/i.test(words) ? figuresIn(words).sizes.length > 0 : givesFigures(words, lines) || figuresIn(words).sizes.length > 0;
    if ((t.correction === 'used' && size?.value === 0) || (lower && ((r.type === 'extra' && !free) || (!whole.length && !figures)))) {
      t.role = 'money';
      continue;
    }
    let fits = whole.length > 1 && size ? whole.filter((l) => l.reading.type === 'work' && l.reading.size?.value === size.value) : whole;
    if (fits.length > 1) fits = fits.filter((l) => sameKind(l.line, t.line));
    if (free && !free.insulation) fits = fits.filter((l) => l.role === 'left_out');
    // On the quote itself, the whole price given back with no word that the work goes may be work given away.
    if (fits.length === 1 && !(lower && DISCOUNT.test(words)) && (t.line.changeOrder || TAKES_WORK_OFF.test(words))) {
      fits[0]!.role = 'taken_off';
      fits[0]!.problem = null;
      continue;
    }
    if (r.type === 'extra' && !free) {
      // Extras have no cost on either side: what came off is money (takeOffExtras says off what).
      t.role = 'money';
      continue;
    }
    const partOf = size && (t.correction === 'used' || (size.from !== 'quantity' && comesOff(words, size.words)) || (size.from === 'quantity' && TAKES_WORK_OFF.test(words))) ? same.filter((l) => l.reading.type === 'work' && l.reading.size?.unit === size.unit && l.reading.size.value >= size.value) : [];
    if (size && partOf.length === 1) {
      const from = partOf[0]!;
      const all = from.reading.type === 'work' && from.reading.size!.value === size.value;
      if (!all) less.set(from, size.value);
      else if (t.correction === 'used') {
        from.role = 'taken_off';
        from.problem = null;
      }
      if (!all || t.correction === 'used') continue;
    }
    t.problem = {
      code: 'take_off',
      text: `${t.line.changeOrder ? 'A change order' : 'A line of this quote'} takes ${usd(-t.line.total, true)} off “${t.line.part}”, and Koala cannot tell how much work came off.`,
      how: same.length && !free ? 'Type the size taken off, or 0 if only the price changed.' : 'Type 0 here if only the price changed. If work came off, first correct the size on the line it came off (0 if all of it), then type 0 here.',
    };
    t.correctable = true;
  }
  return less;
}

/** Two lines for the same work under two part names ("Fiberglass", "Blown-In Insulation - Fiberglass"). */
function sameWork(a: WorkReading, b: WorkReading): boolean {
  const differ = (x: number | undefined, y: number | undefined) => x !== undefined && y !== undefined && x !== y;
  return a.product === b.product && !differ(a.addedR?.value, b.addedR?.value) && !differ(a.inches?.value, b.inches?.value) && !(a.placeNamed && b.placeNamed && a.place !== b.place);
}

const INSULATION: readonly WorkKind[] = ['blown', 'batts', 'foam'];
const KIND_WORDS: ReadonlyArray<[RegExp, readonly WorkKind[]]> = [
  [/\bair[\s-]*seal/i, ['air_sealing']],
  [/\b(?:removal|disposal)\b(?!\s+of\s+(?!the\s+old|old|existing))/i, ['removal']],
  [/\bfoam\b(?!\s*board)|\b(?:closed|open)[\s-]*cell\b/i, ['foam']],
  [/\bbatts?\b/i, ['batts']],
  [/\bblown\b|\bcellulose\b|\bloose[\s-]*fill\b/i, ['blown']],
  [/\binsulat|\bfiberglass\b/i, INSULATION],
];
/**
 * A change order's free-form line ("Sales") that takes money off: the work it may take off, when its
 * words say so. null: it is only money, or it is off an extra. insulation: the words name a kind of work.
 */
function workItNames(t: CheckedLine, words: string, lines: CheckedLine[]): { of: CheckedLine[]; size: Size | null; insulation: boolean } | null {
  const figures = givesFigures(words, lines);
  const smaller = jobSmaller(words) || (t.line.changeOrder && creditsAPart(words));
  if (t.correction !== 'used' && ((DISCOUNT.test(words) && !figures && !smaller) || (/\brebates?\b/i.test(words) && !removesWork(words)))) return null;
  const extras = lines.filter((l) => l.role === 'left_out' && sameKind(l.line, t.line));
  if (partKey(t.line.part) !== 'sales' || extras.some((l) => names(t.line, l.line))) return null;
  const kinds = KIND_WORDS.find(([re]) => re.test(words))?.[1] ?? null;
  const place = placeOf(words);
  const of = lines.filter((l) => {
    const r = l.reading;
    return l.role === 'work' && r.type === 'work' && (!kinds || kinds.includes(r.kind)) && (!place || !(r.placeNamed || r.kind === 'blown') || r.place === place);
  });
  const whole = kinds !== null && of.some((l) => cents(l.line.total) === -cents(t.line.total));
  // "Smaller shelving" is the extra's; a smaller job with no word of the extra is the work's.
  const ofExtra = extras.some((l) => { const own = namesOf(l.line); return [...namesOf(t.line)].some((w) => own.has(w)); });
  const takes = figures || (TAKES_WORK_OFF.test(words) || smaller ? kinds !== null || place !== null || !extras.length || (smaller && !ofExtra) : whole || (t.line.changeOrder && !extras.length && words.trim() !== '' && !ONLY_MONEY.test(words)));
  if (t.correction !== 'used' && !takes) return null;
  const as = of[0] ? readLine({ ...t.line, part: of[0].line.part, reads: null }) : null;
  return { of, size: as?.type === 'work' ? as.size : null, insulation: kinds !== null };
}

/** The words of a change order that adds money may give the new whole ("now 1500SQFT total", "upgrade to R-49") ... */
const NEW_WHOLE =
  /\bnow\b|\btotal|\bincreas|\bupgrad|\bupsiz|\bchang(?!e\s+order)|\brevis|\bcorrect|\bupdat|\bre-?measur|\bactual|\bbigger\b|\blarger\b|\bhigher\b|\bthicker\b|\bdeeper\b|\bnew\s+(?:size|area|measure|r-)|\bfrom\s+(?:R-?\s?)?\d/i;
/** ... or put one kind of insulation in the place of another. */
const IN_ITS_PLACE = /\binstead\b|\brather\s+than\b|\bin\s+(?:place|lieu)\s+of\b|\breplac|\bswitch|\bswap|\bconvert|\bsubstitut|\bupgrad|\bchang(?!e\s+order)/i;
/** The words say that this is work on top of the quote's. */
const ON_TOP = /\b(?:additional|extra|another|more)\b(?!\s+(?:charge|cost|fee|money|for|to)\b)/i;
const ON_TOP_SAME_SIZE = /\b(?:additional|extra|another)\s+(?:(?:layer|average|avg|of|an?)\s+)*(?:R[\s-]?\d|\d+\s*(?:"|in)|layer|attic|area|space|section|room)/i;

/**
 * A change order's line that adds money beside work of the same kind and place already on the quote: it
 * is added work only when its words say so. Else it may be the new whole, and costing both would count
 * the work twice: the owner says which.
 */
function addsOrReplaces(lines: CheckedLine[]): void {
  for (const l of lines) {
    const r = l.reading;
    if (l.role !== 'work' || r.type !== 'work' || !l.line.changeOrder || l.correction === 'used') continue;
    const words = `${l.line.description ?? ''} ${l.line.notes ?? ''}`;
    const swaps = INSULATION.includes(r.kind) && IN_ITS_PLACE.test(words);
    const before = lines.find(
      (o) =>
        o.role === 'work' && o.reading.type === 'work' && o.line.proposalId !== l.line.proposalId && (!o.line.changeOrder || o.line.proposalId < l.line.proposalId) &&
        (o.reading.kind === r.kind || (swaps && INSULATION.includes(o.reading.kind))) &&
        (o.reading.place === r.place || !o.reading.placeNamed || !r.placeNamed) &&
        (swaps || NEW_WHOLE.test(o.reading.size && r.size && r.size.value < o.reading.size.value ? words.replace(/\btotal/gi, '') : words) || !(o.reading.size && r.size && o.reading.size.value === r.size.value ? ON_TOP_SAME_SIZE : ON_TOP).test(words)),
    );
    if (before) {
      l.problem = {
        code: 'adds_or_replaces',
        text: `Koala cannot tell if a change order for ${usd(l.line.total, true)} adds to the ${lineName(before)} or takes its place.`,
        how: `If it adds, save the size it adds here. If it takes its place, type 0 as the size on the ${lineName(before)}.`,
      };
    }
  }
}

const ALSO_WORDS: Record<WorkKind, string> = { removal: 'old insulation is removed', air_sealing: 'the air is sealed', blown: 'new insulation goes in', batts: 'new insulation goes in', foam: 'spray foam goes in' };
const MISSING_COST: Record<WorkKind, string> = { removal: 'removing the old insulation', air_sealing: 'sealing the air', blown: 'the new insulation', batts: 'the new insulation', foam: 'the spray foam' };
/** A line whose words name a second kind of work that no other line on the quote holds: its cost would be missing. Returns what is missing all the same, once the owner saved a size. */
function twoJobs(lines: CheckedLine[]): string[] {
  const missing = new Set<string>();
  for (const l of lines) {
    const r = l.reading;
    if (l.role !== 'work' || r.type !== 'work' || (l.problem && l.problem.code !== 'no_size')) continue;
    for (const kind of r.also) {
      const held = lines.some((o) => {
        const w = o.reading;
        if (o === l || w.type !== 'work' || o.role === 'takes_off') return false;
        return (kind === 'blown' ? INSULATION.includes(w.kind) : w.kind === kind) && (kind === 'foam' || w.place === r.place || !w.placeNamed || !r.placeNamed);
      });
      if (held) continue;
      if (l.correction === 'used') missing.add(`The cost of ${MISSING_COST[kind]} is not in this check, so less is left than shown.`);
      if (l.correction === 'used') l.notes.push(`The words also say that ${ALSO_WORDS[kind]}. That cost is not in this check.`);
      else if (l.problem?.code !== 'no_size' || r.kind === 'air_sealing') l.problem = { code: 'two_jobs', text: `The words also say that ${ALSO_WORDS[kind]}, and no other line on the quote has that work, so its cost would be missing.`, how: 'If you save a size here, Koala checks the quote without that cost, and says so next to the figures.' };
    }
  }
  return [...missing];
}

/** The words give an R-value that is not what the inches come to at Pricing's R per inch. Blown-in insulation varies more than foam. */
function rDiffers(r: WorkReading, perInch: number | null): Problem | null {
  if (!perInch || !r.inches) return null;
  const { value } = r.inches;
  const off = r.saysR.find((s) => Math.abs(s.value / perInch - value) > value * (r.kind === 'foam' ? 0.15 : 0.35));
  return off ? { code: 'depth_not_clear', text: `The line gives “${off.words}” and ${num(value, 1)} inches, and at the R-value per inch in Pricing these are not the same depth.` } : null;
}

/** Words any line may have: they name no extra. */
const COMMON_WORDS = new Set(
  'the and for new with off from this that all any per our your not without install installed installation adding add added additional extra price cost total discount promo coupon credit reduction special offer attic insulation insulate work labor job project quote service customer client homeowner owner house home material removed remove'.split(' '),
);
const namesOf = (l: QuoteLine) =>
  new Set((`${l.description ?? ''} ${l.notes ?? ''}`.toLowerCase().match(/[a-z]{3,}/g) ?? []).map((w) => (w.length > 4 ? w.replace(/s$/, '') : w)).filter((w) => !COMMON_WORDS.has(w) && !COMMON_WORDS.has(`${w}s`)));
/** The money off names the extra: two of its own words, or all it has. */
const names = (off: QuoteLine, extra: QuoteLine): boolean => {
  const [own, said] = [namesOf(extra), namesOf(off)];
  const shared = [...own].filter((w) => said.has(w)).length;
  return shared >= 2 || (own.size > 0 && shared === own.size);
};

/**
 * Money taken off an extra that is left out is left out with it, never charged to the measured work.
 * "Sales" is free-form: money off there is the extra's when it names the extra, or when a change order
 * takes it off without calling it a discount; else it is off the whole job.
 */
function takeOffExtras(lines: CheckedLine[]): void {
  for (const t of lines) {
    if (t.role !== 'money' || t.line.total >= 0 || t.line.reads === 'program' || t.line.reads === 'reversal' || t.correction === 'used' || !isExtra(t.line.part)) continue;
    const same = lines.filter((l) => l.role === 'left_out' && sameKind(l.line, t.line));
    if (!same.length) continue;
    const itsOwn = partKey(t.line.part) !== 'sales' || (t.line.changeOrder && !PRICE_CUT.test(`${t.line.description ?? ''} ${t.line.notes ?? ''}`)) || same.some((l) => names(t.line, l.line));
    if (itsOwn) t.role = 'extra_off';
  }
}

/**
 * A discount on the whole job is shared between the work and the extras left out, by their prices: the
 * extras' part leaves with them. One that names the insulation, a rebate or a discount under a work part is
 * the work's alone. Returns the extras' part, in cents.
 */
function shareDiscounts(lines: CheckedLine[], extraPrice: number, servicePrice: number): number {
  if (extraPrice <= 0) return 0;
  const ofAll = lines.filter((l) => {
    const said = `${l.line.part} ${l.line.description ?? ''} ${l.line.notes ?? ''}`;
    return l.role === 'money' && l.line.total < 0 && l.line.reads !== 'program' && l.line.reads !== 'reversal' && !/\brebates?\b/i.test(said) && placeOf(said) === null && !KIND_WORDS.some(([re]) => re.test(said));
  });
  const workPrice = servicePrice + lines.filter((l) => l.role !== 'left_out' && l.role !== 'extra_off' && !ofAll.includes(l) && l.line.reads !== 'program' && l.line.reads !== 'reversal').reduce((a, l) => a + cents(l.line.total), 0);
  if (workPrice <= 0) return 0;
  let shared = 0;
  for (const l of ofAll) {
    const off = -cents(l.line.total);
    const theirs = Math.min(Math.round((off * extraPrice) / (extraPrice + workPrice)), extraPrice - shared);
    shared += theirs;
    l.notes.push(`This is off the whole job: ${usd((off - theirs) / 100, true)} comes off the work checked and ${usd(theirs / 100, true)} off the extras left out, by their prices.`);
  }
  return shared;
}

/**
 * Air sealing sold at a flat price covers what is left of the attic on the same quote, when the quote
 * gives one attic size. Two lines of the same kind are two attics, or two parts of one, even at the same
 * size; the same size on lines of two kinds (removal and blown-in) is one attic. Blown-in insulation is the attic's; batts and removal only when they name it.
 */
function sizeAirSealing(lines: CheckedLine[], less: ReadonlyMap<CheckedLine, number>): void {
  const attic = lines.filter((l) => l.role === 'work' && l.reading.type === 'work' && l.reading.kind !== 'air_sealing' && l.reading.kind !== 'foam' && l.reading.place === 'attic' && (l.reading.placeNamed || l.reading.kind === 'blown'));
  for (const l of lines) {
    if (l.role !== 'work' || l.reading.type !== 'work' || l.reading.kind !== 'air_sealing' || l.problem?.code !== 'no_size' || l.reading.place !== 'attic' || !attic.length) continue;
    // The attic is sealed once: a second line may be another part of the same job.
    const other = lines.find((o) => o !== l && work(o)?.kind === 'air_sealing' && work(o)!.place === 'attic' && work(o)!.size);
    if (other) {
      l.problem = { code: 'attic_size', text: `The ${lineName(other)} already covers the attic, and this one gives no size of its own.`, how: 'Type the size only this line covers, or 0 if it is part of the same air sealing.' };
      continue;
    }
    if (namesBesidesAttic(`${l.line.description ?? ''} ${l.line.notes ?? ''}`)) {
      l.problem = { code: 'attic_size', text: 'The words name more than the attic, and the line does not say how big the rest is.' };
      continue;
    }
    const known = new Set(
      attic.map((a) => {
        const { size } = a.reading as WorkReading;
        return size?.unit === 'sqft' ? size.value - (less.get(a) ?? 0) : null;
      }),
    );
    const [one] = known;
    const kinds = attic.map((a) => (a.reading as WorkReading).kind);
    if (new Set(kinds).size < kinds.length || known.size !== 1 || one === null || one === undefined) {
      l.problem = { code: 'attic_size', text: 'Air sealing is taken to cover the attic, and the quote does not give one clear attic size.' };
      continue;
    }
    l.reading = { ...l.reading, size: { value: one, unit: 'sqft', words: 'The attic on this quote', from: 'attic' }, problem: null };
    l.problem = null;
    l.notes.push(`No size on this line: it is taken to cover the ${num(one)} sq ft attic on the same quote.`);
  }
}

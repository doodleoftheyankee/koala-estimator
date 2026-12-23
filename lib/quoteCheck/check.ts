// One ServiceMinder quote, checked (docs/quote-check.md): what the business receives for it (the
// customer's price before sales tax plus the rebates the program pays, both worked out by the
// database: quote_check_read) next to what the same work costs today. A quote is taken with its
// accepted change orders. Below job cost: nothing is left. Low: something is left, under the owner's
// share. OK: at or over it. Can't tell yet: a line of work could not be read, and the reason. Pure.
import { num, usd } from '@/lib/format';
import type { Coster, JobCost, LineCost } from './cost';
import { corrected, givesSize, isExtra, lineKey, readLine, wordsHash } from './read';
import type { Correction, KindFilter, Problem, QuoteLine, Reading, Result, SaleStatus, WorkReading } from './types';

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
 * too. extra_off: money taken off such an extra. money: a rebate, a discount, a fee. taken_off / takes_off: work a change order took off, and the
 * line that did. no_work: the owner said it is only a price.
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
  /** received less leftOutPrice: what the job cost is held against. */
  compared: number | null;
  cost: JobCost | null;
  left: number | null;
  /** left as a share of compared; null when nothing is received. */
  leftShare: number | null;
  /** The dollars more it would take to reach the owner's share (0 for OK). */
  needed: number | null;
  result: Result;
  /** Why Koala can't tell, for the whole quote: a line's reason starts with its part. */
  reasons: Problem[];
  /** The first reason, and how many more lines there are: for a list. */
  why: string | null;
  notes: string[];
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

/** A lower price, never a word about work; a credit, a refund or a reduction can be either. */
const DISCOUNT = /\d\s*%|discount|promo|coupon|price/i;
const PRICE_CUT = new RegExp(`${DISCOUNT.source}|reduc|credit|refund`, 'i');
const TAKES_WORK_OFF = /remov|tak(e|en|ing)\s+(\w+\s+)?off|delet|cancel|declin|omit|no longer|without|\bnot\b/i;
/** Before or after a size on a line that takes money off: that much came off ... */
const COMES_OFF_BEFORE = /\b(?:remov\w*|take|taken|taking|took|less|minus|reduc\w*\s+(?:by|of)|delet\w*|cancel\w*|credit\w*|refund\w*|omit\w*|declin\w*|drop\w*|cut|without|not|no longer)\b[^.;\n]*$/i;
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

export function checkQuote(q: QuoteInput, coster: Coster): CheckedQuote {
  const corrections = new Map(q.corrections.map((c) => [`${c.proposalId}|${c.lineKey}`, c]));
  const lines = q.lines.map((l): CheckedLine => {
    const key = lineKey(l);
    const read = readLine(l);
    const c = corrections.get(`${l.proposalId}|${key}`);
    const current = c !== undefined && c.wordsHash === wordsHash(l);
    const out: CheckedLine = { line: l, key, role: 'money', reading: read, cost: null, problem: null, notes: [], correction: null, correctable: false };
    // A line that takes money off is money, unless a change order takes work off with it.
    if (read.type === 'money' || (l.total < 0 && !l.changeOrder)) return { ...out, reading: { type: 'money' } };
    if (read.type === 'extra') return { ...out, role: l.total < 0 ? 'takes_off' : 'left_out' };
    out.correctable = true;
    if (c) out.correction = current ? 'used' : 'old';
    if (c && !current) out.notes.push('ServiceMinder changed this line after you typed a size, so your size is not used. Check it again.');
    const reading = c && current ? corrected(l, read, c) : read;
    out.reading = reading;
    out.role = l.total < 0 ? 'takes_off' : c && current && c.size === 0 ? 'no_work' : 'work';
    out.problem = out.role === 'work' ? reading.problem : null;
    return out;
  });

  const less = takeOffs(lines);
  takeOffExtras(lines);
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
    if (less.has(l)) l.notes.push(`A change order took ${num(less.get(l)!, 1)} ${unit === 'lnft' ? 'linear ft' : 'sq ft'} off.`);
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
    say({ code: p.code, text: p.code === 'take_off' ? p.text : `${p.part}${n > 1 ? ` (${n} lines)` : ''}: ${midSentence(p.text)}` });
  }
  const saidFirst = reasons.length && stuck[0]?.code === reasons[0]!.code ? stuck.filter((o) => alike(stuck[0]!, o)).length : 0;
  const more = stuck.length - saidFirst;
  const costed = lines.flatMap((l) => (l.cost ? [l.cost] : []));
  if (!reasons.length && !costed.length) say({ code: 'nothing_to_check', text: 'Nothing on this quote is work Koala has a cost for.' });

  // Money off an extra comes off that extra; more than the extra cost is off the job.
  const extras = new Map<string, number>();
  for (const l of lines) if (l.role === 'left_out' || l.role === 'extra_off') extras.set(partKey(l.line.part), (extras.get(partKey(l.line.part)) ?? 0) + cents(l.line.total));
  const leftOut = [...extras.values()].reduce((a, c) => a + Math.max(0, c), 0);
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

  const dollars = (c: number | null) => (c === null ? null : c / 100);
  return {
    ...q,
    sale: q.acceptedOn ? 'sold' : q.open ? 'open' : 'not_sold',
    lines,
    kinds: [...new Set(lines.flatMap((l): KindFilter[] => (l.role === 'work' && l.reading.type === 'work' ? [l.reading.kind] : l.role === 'left_out' ? ['extra'] : [])))],
    received: dollars(received),
    leftOutPrice: leftOut / 100,
    compared: dollars(compared),
    cost,
    left: dollars(left),
    leftShare: left !== null && compared !== null && compared > 0 ? left / compared : null,
    needed: result === 'unknown' ? null : result === 'ok' ? 0 : dollars(enough! - compared!),
    result,
    reasons,
    why: reasons[0] ? `${reasons[0].text}${more ? ` ${more === 1 ? '1 more line' : `${more} more lines`} could not be checked.` : ''}` : null,
    notes,
    earlier,
    joinedLeftOut,
  };
}

/**
 * What the change orders take off: a whole line (the same part and amount), or part of one (a smaller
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
    const size = r.type === 'work' ? r.size : null;
    const same = lines.filter((l) => (l.role === 'work' || l.role === 'left_out') && !less.has(l) && sameKind(l.line, t.line));
    const whole = t.correction === 'used' ? [] : same.filter((l) => cents(l.line.total) === -cents(t.line.total));
    // A lower price only: no size, and not the whole of a line ("Credit for the attic", all of it, is the work gone).
    const lower = t.correction !== 'used' && PRICE_CUT.test(words) && !TAKES_WORK_OFF.test(words);
    if ((t.correction === 'used' && size?.value === 0) || (lower && (r.type === 'extra' || (!whole.length && !givesSize(words))))) {
      t.role = 'money';
      continue;
    }
    const fits = whole.length > 1 && size ? whole.filter((l) => l.reading.type === 'work' && l.reading.size?.value === size.value) : whole;
    if (fits.length === 1 && !(lower && DISCOUNT.test(words))) {
      fits[0]!.role = 'taken_off';
      fits[0]!.problem = null;
      continue;
    }
    if (r.type === 'extra') {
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
    t.problem = { code: 'take_off', text: `A change order takes ${usd(-t.line.total, true)} off “${t.line.part}”, and Koala cannot tell how much work came off. Type the size taken off, or 0 if only the price changed.` };
  }
  return less;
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
    if (t.role !== 'money' || t.line.total >= 0 || t.line.reads === 'program' || t.line.reads === 'reversal' || !isExtra(t.line.part)) continue;
    const same = lines.filter((l) => l.role === 'left_out' && sameKind(l.line, t.line));
    if (!same.length) continue;
    const itsOwn = partKey(t.line.part) !== 'sales' || (t.line.changeOrder && !PRICE_CUT.test(`${t.line.description ?? ''} ${t.line.notes ?? ''}`)) || same.some((l) => names(t.line, l.line));
    if (itsOwn) t.role = 'extra_off';
  }
}

/**
 * Air sealing sold at a flat price covers what is left of the attic on the same quote, when the quote
 * gives one attic size. Blown-in insulation is the attic's; batts and removal only when they name it.
 */
function sizeAirSealing(lines: CheckedLine[], less: ReadonlyMap<CheckedLine, number>): void {
  const attic = lines.filter((l) => l.role === 'work' && l.reading.type === 'work' && l.reading.kind !== 'air_sealing' && l.reading.kind !== 'foam' && l.reading.place === 'attic' && (l.reading.placeNamed || l.reading.kind === 'blown'));
  for (const l of lines) {
    if (l.role !== 'work' || l.reading.type !== 'work' || l.reading.kind !== 'air_sealing' || l.problem?.code !== 'no_size' || l.reading.place !== 'attic' || !attic.length) continue;
    const known = new Set(
      attic.map((a) => {
        const { size } = a.reading as WorkReading;
        return size?.unit === 'sqft' ? size.value - (less.get(a) ?? 0) : null;
      }),
    );
    const [one] = known;
    if (known.size !== 1 || one === null || one === undefined) {
      l.problem = { code: 'attic_size', text: 'Air sealing is taken to cover the attic, and the quote does not give one clear attic size.' };
      continue;
    }
    l.reading = { ...l.reading, size: { value: one, unit: 'sqft', words: 'The attic on this quote', from: 'attic' }, problem: null };
    l.problem = null;
    l.notes.push(`No size on this line: it is taken to cover the ${num(one)} sq ft attic on the same quote.`);
  }
}

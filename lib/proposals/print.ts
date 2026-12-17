// The printed ServiceMinder proposal (app/jobs/[id]/proposal): the job's proposals as the office's sold
// card reads them (lib/proposals/data.ts loadJobSold, app/jobs/[id]/SoldCard.tsx), laid out for the
// customer in the proposal design, with the house drawing. The same data path and the same numbers, row
// for row: each line at its price (a rebate as minus), the tax, each proposal's total and the sold price
// all told; "Not known" where the card has no total.
//
// What is printed: the proposals sold on this job (counted in its sold price: ServiceMinder's, the
// office's, and their accepted change orders and bundled proposals), in the card's order. On each, its
// counted lines; never a line ServiceMinder marks internal (kept off the customer's copy: where a
// franchise may write its crew's labor or pay), and, as on the crew's card, no total that counts one with
// an amount ("Not shown"), so it cannot be worked out by taking the lines from the total; never an option
// the customer did not choose (it is not in the total). A $0.00 service line says nothing and is left
// off. A proposal listed on the job but not sold on it (counted on another job, not accepted, no longer
// in ServiceMinder) is never printed: the screen says why (left), and which are still being read
// (reading).
//
// Numbers: each line of work from 1 down the page, the drawing's numbers (lib/house/markers.ts), on the
// spot its item and words name (lib/jobs/workSpots.ts); a rebate or other money line has none. What an
// accepted change order took off is the crew's scope view's reading (crew_serviceminder_scope_view kind,
// read by the page as the owner or the office), never a rule of the print's own, so the customer's paper
// and the crew's field tech sheet say the same work: a line the view reads as removed stays at its price,
// crossed out, with no number or marker, and the change order's line it reads as taken_off prints at its
// amount as the take-off. Every other line prints as it is (a credit, a rebate or a wordless Sales line
// at a line's exact amount is money; two lines a take-off fits alike are neither crossed out). Never
// Koala's own costs or margins: the card's data has none. Pure.
import { calendarDay, formatDateLong, formatMoney } from '@/lib/format';
import { houseLegend, spotMarkers, type LegendChip, type LegendLine, type SpotMarker } from '@/lib/house/markers';
import { isCatchAllPart } from '@/lib/jobs/crewPrices';
import { formatYmd } from '@/lib/jobs/dates';
import { spotTitle, workSpot } from '@/lib/jobs/workSpots';
import type { JobSold, SoldEntry, SoldLine } from './data';
import { scopeQuantity } from './scope';

/**
 * What the crew's scope view (crew_serviceminder_scope_view, kind) reads a counted line as: work, removed
 * (a line of work an accepted change order took off whole), taken_off (that change order's line), changed,
 * money, other, or proposal (no line).
 */
export type ScopeKind = 'work' | 'removed' | 'taken_off' | 'changed' | 'money' | 'other' | 'proposal';
/** The view's reading of a job's lines, by proposal and line number (scopeKey). */
export type ScopeKinds = ReadonlyMap<string, ScopeKind>;
export const scopeKey = (proposalId: number, lineNo: number): string => `${proposalId}:${lineNo}`;

/** An amount as the sold card prints it: dollars and cents, a rebate with its minus; none known, a dash. */
export const printMoney = (n: number | null): string => (n === null ? '—' : formatMoney(n, { cents: 'always' }));

export const NOT_KNOWN = 'Not known';
export const NOT_SHOWN = 'Not shown';

export interface PrintLine extends LegendLine {
  /** The sold card's row: "service", or "l<line number>". */
  key: string;
  /** Work (numbered); money (a rebate, a discount: no number); taken_off (a change order's take-off of a line). */
  kind: 'work' | 'money' | 'taken_off';
  item: string;
  /** Its words, and its notes, as the sold card shows them. */
  description: string | null;
  /** How much, from its words ("1,050 sq ft") or its quantity when more than one. */
  quantity: string | null;
  price: number | null;
}

export interface PrintBlock {
  id: number;
  title: string;
  /** The service it was sold under, when the title does not say it. */
  service: string | null;
  changeOrder: boolean;
  bundled: boolean;
  /** "Accepted December 1, 2026" (else written). */
  date: string | null;
  lines: PrintLine[];
  /** Its lines are not in Koala (ServiceMinder refused them, no longer has it, or they are being read). */
  linesMissing: boolean;
  tax: number | null;
  /** Its total (null: not known, or not shown). */
  total: number | null;
  totalText: string;
}

export interface PrintModel {
  blocks: PrintBlock[];
  markers: SpotMarker[];
  legend: LegendChip[];
  /** The sold price all told, when more than one proposal prints (one prints its own total). */
  showTotal: boolean;
  total: number | null;
  totalText: string;
  /** Proposals whose total is not shown: a line ServiceMinder marks internal with an amount counts in it. */
  officeOnly: number[];
  /** Listed on the job but not printed, and why (the screen says so; the paper does not). */
  left: Array<{ id: number; title: string; why: string; jobId?: string }>;
  /** Proposals on the job Koala does not have yet. */
  reading: number[];
  /** Everything sold on the job is on the paper, with every line and total known. */
  complete: boolean;
  /** The customer and the house, as ServiceMinder's proposal names them (the first printed). */
  customer: { name: string | null; address: string | null } | null;
}

const titleOf = (p: SoldEntry) => p.title ?? p.serviceName ?? `Proposal ${p.id}`;
const cents = (n: number) => Math.round(n * 100);

/** A line's words as a legend title for a catch-all item ("Sales"): its first clause. */
const firstClause = (words: string | null) => (words ?? '').split(/[,;:]|\.(?:\s|$)/)[0]!.trim() || null;

/** Why a listed proposal is not printed (the sold card's words for why it is not counted). */
function whyLeft(e: SoldEntry, today: string): { why: string; jobId?: string } {
  if (e.countedOn) return { why: `Counted on the job of ${e.countedOn.day ? formatYmd(e.countedOn.day, today) : 'another day'}: print it from that job.`, jobId: e.countedOn.jobId };
  if (e.overruledOn) return { why: 'ServiceMinder booked it for another install: not in this job’s sold price.', ...(e.overruledOn.jobId ? { jobId: e.overruledOn.jobId } : {}) };
  if (e.gone) return { why: 'No longer in ServiceMinder: not in the sold price.' };
  if (e.via === 'root' || e.via === 'office') return { why: 'Not accepted: not in the sold price.' };
  if (e.acceptedOn) return { why: 'What it goes with is not accepted: not in the sold price.' };
  return { why: 'Not accepted yet: not in the sold price.' };
}

/** A line of a printed proposal (its number comes later, down the page). */
function draft(key: string, item: string, words: string | null, notes: string | null, price: number | null, quantity: string | null): PrintLine {
  const money = price !== null && price < 0;
  const description = [words, notes].filter(Boolean).join(' · ') || null;
  return {
    key,
    n: null,
    kind: money ? 'money' : 'work',
    item,
    description,
    quantity: money ? null : quantity,
    price,
    struck: false,
    spot: money ? null : workSpot(item, words),
    spotName: money ? null : spotTitle(item, words),
    title: isCatchAllPart(item) ? (firstClause(words) ?? item) : item,
  };
}

function linesOf(p: SoldEntry): PrintLine[] {
  const out: PrintLine[] = [];
  if (p.serviceName && p.servicePrice !== null && cents(p.servicePrice) !== 0) out.push(draft('service', p.serviceName, p.description ?? p.title, null, p.servicePrice, null));
  for (const l of p.lines) {
    if (!l.counted || l.internal) continue;
    out.push(draft(`l${l.lineNo}`, l.part ?? '—', l.description, l.notes, l.total, scopeQuantity({ quantity: l.quantity, description: l.description })));
  }
  return out;
}

/** A counted line ServiceMinder marks internal that carries an amount (or none known): the total counts it. */
const holdsInternal = (lines: readonly SoldLine[]) => lines.some((l) => l.counted && l.internal && (l.total === null || cents(l.total) !== 0));

const NO_KINDS: ScopeKinds = new Map();

/**
 * The printed proposal of a job, from what its sold card reads, with the crew's scope view's reading of
 * its lines (`kinds`: the print page reads crew_serviceminder_scope_view as the owner or the office);
 * without it, nothing is crossed out and a change order's line that takes money off prints as money.
 */
export function printProposal(today: string, sold: JobSold, kinds: ScopeKinds = NO_KINDS): PrintModel {
  const sold_ = sold.entries.filter((e) => e.inTotal);
  const blocks: PrintBlock[] = sold_.map((e) => {
    const hidden = holdsInternal(e.lines);
    const total = hidden ? null : e.total;
    const when = e.acceptedOn ? `Accepted ${formatDateLong(calendarDay(e.acceptedOn))}` : e.proposalDate ? `Written ${formatDateLong(calendarDay(e.proposalDate))}` : null;
    const title = titleOf(e);
    return {
      id: e.id,
      title,
      service: e.serviceName && e.serviceName !== title ? e.serviceName : null,
      changeOrder: e.via === 'change_order',
      bundled: e.via === 'bundled',
      date: when,
      lines: linesOf(e),
      linesMissing: !e.linesRead,
      tax: e.tax ? e.tax : null,
      total,
      totalText: hidden ? NOT_SHOWN : total === null ? NOT_KNOWN : printMoney(total),
    };
  });

  // What a change order took off: the crew's scope view's reading of each line, never a rule of the
  // print's own, so the paper and the crew's sheet always agree. A line of work the view reads as removed
  // is crossed out (no number, no marker); the change order's line it reads as taken_off is the take-off.
  for (const b of blocks) {
    for (const l of b.lines) {
      const lineNo = l.key.startsWith('l') ? Number(l.key.slice(1)) : null;
      const kind = lineNo === null ? undefined : kinds.get(scopeKey(b.id, lineNo));
      if (kind === 'removed' && l.kind === 'work') {
        l.struck = true;
        l.spot = null;
        l.spotName = null;
      } else if (kind === 'taken_off' && l.kind === 'money') l.kind = 'taken_off';
    }
  }

  let n = 0;
  for (const b of blocks) for (const l of b.lines) if (l.kind === 'work' && !l.struck) l.n = ++n;
  const lines = blocks.flatMap((b) => b.lines);
  const markers = spotMarkers(lines);

  const officeOnly = blocks.filter((b) => b.totalText === NOT_SHOWN).map((b) => b.id);
  const known = sold.soldTotal !== null && sold.linesRefused === null && !sold.reading;
  const total = officeOnly.length || !known ? null : sold.soldTotal;
  const left = sold.entries.filter((e) => !e.inTotal).map((e) => ({ id: e.id, title: titleOf(e), ...whyLeft(e, today) }));
  const reading = sold.unread.map((u) => u.id);
  const first = sold_[0];
  return {
    blocks,
    markers,
    legend: houseLegend(lines, markers),
    showTotal: blocks.length > 1,
    total,
    totalText: officeOnly.length ? NOT_SHOWN : total === null ? NOT_KNOWN : printMoney(total),
    officeOnly,
    left,
    reading,
    complete: !left.length && !reading.length && known && blocks.every((b) => !b.linesMissing),
    customer: first ? { name: first.customer, address: first.address } : null,
  };
}

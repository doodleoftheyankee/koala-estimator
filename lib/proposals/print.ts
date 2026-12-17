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
// off. A proposal whose lines are not read (ServiceMinder changed it and the update did not read its
// lines again, refused them, or no longer has it) prints none of the lines Koala last read: they may
// not be its lines any more; the paper says its lines are not in Koala yet and its total "Not known",
// and the screen names it, so the office waits before handing the paper over. A proposal listed on the
// job but not sold on it (counted on another job, not accepted, no longer in ServiceMinder) is never
// printed: the screen says why (left), which Koala does not have (unread: being read, refused by
// ServiceMinder, or waiting for automatic updates to run, as the sold card words them), and when which
// proposal an install was booked from is being read or could not be read (linksReading, linksNotRead):
// the paper may be missing a proposal. When the sold price is not known, the paper says "Not known"
// (the job's total under a single proposal's own).
//
// Numbers: each line of work from 1 down the page, the drawing's numbers (lib/house/markers.ts), on the
// spot its item and words name (lib/jobs/workSpots.ts); a rebate or other money line has none.
// Headings: each row is headed by what it is, as the crew's field tech sheet heads it
// (lib/jobs/lineTitles.ts): a line under a catch-all part ("Sales") by its spot's name when that says
// the work ("Baffles"), else its words; two lines of one part by their places ("Rim joists", "Crawl
// space"); a rebate under "Sales" by its words. A renamed row says what the ticket calls it (ticketAs:
// "On the ticket as Sales"). Only the heading: the part, the words, the prices and the order stay. What an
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
import { titleLines, wordsTitle } from '@/lib/jobs/lineTitles';
import { spotTitle, spotWords, workSpot } from '@/lib/jobs/workSpots';
import type { JobSold, SoldEntry, SoldLine, UnreadEntry } from './data';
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
  /** The ticket's part, as the sold card's Item column says it. */
  item: string;
  /** The row's heading: what the line is (the tech sheet's title), else its part. */
  heading: string;
  /** What the ticket calls it, when the heading is not that ("Sales"); else null. */
  ticketAs: string | null;
  /** Its words, and its notes, as the sold card shows them (null: none, or just what the heading says). */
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
  /**
   * Its lines are not in Koala (ServiceMinder refused them, no longer has it, or they are being read):
   * none of them prints, not even the ones Koala read before ServiceMinder changed the proposal.
   */
  linesMissing: boolean;
  /** Why, as the sold card says it: ServiceMinder refused them, or no longer has it; null: being read (or waiting for updates). */
  linesNote: 'refused' | 'gone' | null;
  /** Koala holds lines it read before ServiceMinder changed the proposal: out of date, never printed. */
  linesChanged: boolean;
  tax: number | null;
  /** Its total (null: not known, or not shown). */
  total: number | null;
  totalText: string;
}

export interface PrintModel {
  blocks: PrintBlock[];
  markers: SpotMarker[];
  legend: LegendChip[];
  /**
   * The sold price all told: when more than one proposal prints, or one prints and the sold price is not
   * what its own total says (not known while another install's proposal is being read).
   */
  showTotal: boolean;
  total: number | null;
  totalText: string;
  /** Proposals whose total is not shown: a line ServiceMinder marks internal with an amount counts in it. */
  officeOnly: number[];
  /** Listed on the job but not printed, and why (the screen says so; the paper does not). */
  left: Array<{ id: number; title: string; why: string; jobId?: string }>;
  /** Proposals on the job Koala does not have yet (refused: ServiceMinder will not send it). */
  unread: UnreadEntry[];
  /** An automatic update will read ServiceMinder (what is not read yet comes with it). */
  updating: boolean;
  /** Which proposal an install of the job was booked from is being read: the paper may be missing it. */
  linksReading: boolean;
  /** Which proposal an install of the job was booked from could not be read (updates run, the read fails). */
  linksNotRead: boolean;
  /** Everything sold on the job is on the paper, with every line and total known. */
  complete: boolean;
  /** The customer and the house, as ServiceMinder's proposal names them (the first printed). */
  customer: { name: string | null; address: string | null } | null;
}

const titleOf = (p: SoldEntry) => p.title ?? p.serviceName ?? `Proposal ${p.id}`;
const cents = (n: number) => Math.round(n * 100);

/** Why a listed proposal is not printed (the sold card's words for why it is not counted). */
function whyLeft(e: SoldEntry, today: string): { why: string; jobId?: string } {
  if (e.countedOn) return { why: `Counted on the job of ${e.countedOn.day ? formatYmd(e.countedOn.day, today) : 'another day'}: print it from that job.`, jobId: e.countedOn.jobId };
  if (e.overruledOn) return { why: 'ServiceMinder booked it for another install: not in this job’s sold price.', ...(e.overruledOn.jobId ? { jobId: e.overruledOn.jobId } : {}) };
  if (e.gone) return { why: 'No longer in ServiceMinder: not in the sold price.' };
  if (e.via === 'root' || e.via === 'office') return { why: 'Not accepted: not in the sold price.' };
  if (e.acceptedOn) return { why: 'What it goes with is not accepted: not in the sold price.' };
  return { why: 'Not accepted yet: not in the sold price.' };
}

/** A line of a printed proposal (its number and heading come later, down the page). */
function draft(key: string, item: string, words: string | null, notes: string | null, price: number | null, quantity: string | null): PrintLine {
  const money = price !== null && price < 0;
  const description = [words, notes].filter(Boolean).join(' · ') || null;
  return {
    key,
    n: null,
    kind: money ? 'money' : 'work',
    item,
    heading: item,
    ticketAs: null,
    description,
    quantity: money ? null : quantity,
    price,
    struck: false,
    spot: money ? null : workSpot(item, words),
    spotName: money ? null : spotTitle(item, words),
    title: item,
  };
}

/** Each printed line's own words (its description without its notes), for its heading. */
type Words = Map<PrintLine, string | null>;

/**
 * A proposal's lines as Koala last read them, only while they are its lines: when ServiceMinder changed
 * the proposal and its lines were not read again in the same update (its details over the update's
 * budget, refused, or waiting a day after a refusal), Koala keeps the old ones but they are not read
 * (lines_read false, the total not known): none of them is the customer's, so none prints.
 */
const readLines = (p: SoldEntry): readonly SoldLine[] => (p.linesRead ? p.lines : []);

function linesOf(p: SoldEntry, words: Words): PrintLine[] {
  const out: PrintLine[] = [];
  const add = (l: PrintLine, w: string | null) => {
    words.set(l, w);
    out.push(l);
  };
  if (p.serviceName && p.servicePrice !== null && cents(p.servicePrice) !== 0) add(draft('service', p.serviceName, p.description ?? p.title, null, p.servicePrice, null), p.description ?? p.title);
  for (const l of readLines(p)) {
    if (!l.counted || l.internal) continue;
    add(draft(`l${l.lineNo}`, l.part ?? '—', l.description, l.notes, l.total, scopeQuantity({ quantity: l.quantity, description: l.description })), l.description);
  }
  return out;
}

/**
 * Heads each line by what it is, as the crew's tech sheet does (lib/jobs/lineTitles.ts): the work
 * still to do by titleLines (a crossed-out line keeps its part), a money line under a catch-all part by
 * its words. A renamed line keeps its part as ticketAs, and its words are printed once (never again
 * under a heading that says just them). The legend names a line off the drawing by its heading.
 */
function headLines(lines: readonly PrintLine[], words: Words): void {
  const work = lines.filter((l) => l.kind === 'work');
  const titled = titleLines(work.map((l) => ({ line: l, title: l.item, ticketAs: null as string | null, words: words.get(l) ?? null, spot: l.spot, struck: !!l.struck })));
  for (const t of titled) {
    t.line.heading = t.title;
    t.line.ticketAs = t.ticketAs;
  }
  for (const l of lines) {
    if (l.kind !== 'work' && isCatchAllPart(l.item)) {
      const heading = wordsTitle(words.get(l) ?? null);
      if (heading && heading !== l.item) {
        l.heading = heading;
        l.ticketAs = l.item;
      }
    }
    if (l.description && spotWords(l.description) === spotWords(l.heading)) l.description = null;
    l.title = l.heading;
  }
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
  const words: Words = new Map();
  const blocks: PrintBlock[] = sold_.map((e) => {
    const hidden = holdsInternal(readLines(e));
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
      lines: linesOf(e, words),
      linesMissing: !e.linesRead,
      linesNote: e.linesRead ? null : e.linesNote,
      linesChanged: !e.linesRead && e.lines.length > 0,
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
  headLines(lines, words);
  const markers = spotMarkers(lines);

  const officeOnly = blocks.filter((b) => b.totalText === NOT_SHOWN).map((b) => b.id);
  const known = sold.soldTotal !== null && sold.linesRefused === null && !sold.reading;
  const total = officeOnly.length || !known ? null : sold.soldTotal;
  const left = sold.entries.filter((e) => !e.inTotal).map((e) => ({ id: e.id, title: titleOf(e), ...whyLeft(e, today) }));
  const first = sold_[0];
  const totalText = officeOnly.length ? NOT_SHOWN : total === null ? NOT_KNOWN : printMoney(total);
  return {
    blocks,
    markers,
    legend: houseLegend(lines, markers),
    // One proposal prints its own total; the job's under it only when that is not the sold price (not known).
    showTotal: blocks.length > 1 || (blocks.length === 1 && blocks[0]!.totalText !== totalText),
    total,
    totalText,
    officeOnly,
    left,
    unread: sold.unread,
    updating: sold.updating,
    linksReading: sold.linksReading,
    linksNotRead: sold.linksNotRead,
    complete: !left.length && !sold.unread.length && known && blocks.every((b) => !b.linesMissing) && !sold.linksReading && !sold.linksNotRead,
    customer: first ? { name: first.customer, address: first.address } : null,
  };
}

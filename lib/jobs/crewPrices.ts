// The customer's prices on the crew's phone (the owner's decision, Dec 2026: crews see the
// customer's pricing and rebates on their own jobs, the way ServiceMinder's field ticket shows them).
//  - What was sold in ServiceMinder: each proposal on the card (crew_serviceminder_scope_view, through
//    lib/jobs/crewScope.ts) with every line at its price, rebates as negative lines, its service line,
//    tax and total as the office's job page shows them (one priced on its service line alone too), and
//    where it counts when it counts on another job; the card's total only when it is the office's sold
//    price (every proposal the job counts is on this card, two or more, and the office does not read
//    the job's sold price as being read). A line ServiceMinder marks internal (where a franchise may
//    write its crew's labor or pay) never comes to the phone, and a proposal whose total counts one
//    with an amount comes with no total (totalOfficeOnly): the card says so, so the labor cannot be
//    worked out from it.
//  - Koala's own signed quote: the option signed, its items and the price signed (crew_signed_quote_view).
// Never Koala's own costs, margins or crew pay: the views carry none. A phone on an app that does not
// show prices does not send CREW_APP_PRICES_HEADER and gets what it got before. A job cached before
// prices came has none: its scope reads as before. Pure; works on the phone.
import { z } from 'zod';
import { signedQuoteSchema, type CrewJob, type SignedQuote, type SoldPrices, type SoldScopeLine } from './crew';

export type { SignedQuote, SoldPrices };

/** The header the crew app that shows the customer's prices sends on its jobs request. */
export const CREW_APP_PRICES_HEADER = 'x-koala-crew-prices';
export const CREW_APP_READS_PRICES = 'customer';

export function readsPrices(headers: Pick<Headers, 'get'>): boolean {
  return headers.get(CREW_APP_PRICES_HEADER) === CREW_APP_READS_PRICES;
}

// ---------------------------------------------------------------------------
// Koala's own signed quote (crew_signed_quote_view)
// ---------------------------------------------------------------------------

/** Columns of crew_signed_quote_view the server reads. */
export const CREW_SIGNED_QUOTE_COLUMNS = 'job_id, signed_tier, label, items, price';

const money = z
  .union([z.number(), z.string(), z.null()])
  .optional()
  .transform((v) => (v === null || v === undefined || (typeof v === 'string' && v.trim() === '') ? null : Number(v)))
  .pipe(z.number().finite().nullable());

export const crewSignedQuoteRowSchema = z.object({
  job_id: z.guid(),
  signed_tier: z.string(),
  label: z.string().nullable().optional().transform((v) => v ?? null),
  items: z
    .array(
      z.object({
        kind: z.string().nullable().optional().transform((v) => v ?? 'work'),
        area: z.string().nullable().optional().transform((v) => v ?? null),
        description: z.string().nullable().optional().transform((v) => v ?? null),
        price: money,
      }),
    )
    .nullable()
    .optional()
    .transform((v) => v ?? []),
  price: money,
});
export type CrewSignedQuoteRow = z.output<typeof crewSignedQuoteRowSchema>;

/** The view's row as the phone reads it (every word through the price stripper again). */
export function signedQuoteOf(r: CrewSignedQuoteRow): SignedQuote {
  return signedQuoteSchema.parse({ tier: r.signed_tier, label: r.label, items: r.items, price: r.price });
}

type ServerJob = Omit<CrewJob, 'actuals' | 'verified'>;

/** The jobs with Koala's own signed quote on them, for the app that shows prices. */
export function withSignedQuote<J extends ServerJob>(jobs: readonly J[], rows: readonly CrewSignedQuoteRow[], app: { readsPrices: boolean }): J[] {
  if (!app.readsPrices) return [...jobs];
  const byJob = new Map(rows.map((r) => [r.job_id, signedQuoteOf(r)]));
  return jobs.map((j) => {
    const q = byJob.get(j.jobId);
    return q ? { ...j, signedQuote: q } : j;
  });
}

// ---------------------------------------------------------------------------
// The Scope card at the customer's prices
// ---------------------------------------------------------------------------

/** One proposal on the card: its lines at their prices, and what adds up to its total. */
export interface SoldPriceBlock {
  proposalId: number;
  title: string | null;
  /** A change order (it changes the proposal before it), or bundled with it. */
  changeOrder: boolean;
  bundled: boolean;
  /** Every line with words, in ServiceMinder's order (work, removed, change orders' lines, money). */
  lines: SoldScopeLine[];
  /** The service line, when it has a price (0.00 is left off). */
  service: { name: string; price: number } | null;
  /** The proposal has lines of a part of work the office keeps off crews' cards, or with no words. */
  hasOther: boolean;
  /** Their amount, added up (null: none, or one of them has no amount: not known). */
  other: number | null;
  /** The tax, when there is some. */
  tax: number | null;
  /** The proposal's total, as the office's job page shows it (null: not known, or the office's only). */
  total: number | null;
  /** Its total is the owner's and the office's only (items only the office sees count in it): not shown. */
  totalOfficeOnly: boolean;
  /** Its total counts on this job; else it counts on the job of countedOnDay (YYYY-MM-DD). */
  countedHere: boolean;
  countedOnDay: string | null;
}

/** Adds amounts in cents, so 0.1 + 0.2 reads 0.3. */
const sumCents = (xs: readonly number[]) => Math.round(xs.reduce((a, x) => a + Math.round(x * 100), 0)) / 100;

/** Adds amounts in cents; null (not known) when one of them is not known, never the sum of the rest. */
const knownSum = (xs: ReadonlyArray<number | null | undefined>): number | null => (xs.every((x): x is number => typeof x === 'number') ? sumCents(xs) : null);

/**
 * The card's total: the proposals counted on this job added up, only when the card has every proposal
 * the job counts (countedOnJob), two or more of them, each total known. Else null: one proposal's
 * total says it, and part of a job (another crew's proposal counts on it too) is not the job's price.
 * countedOnJob null: the office reads the job's sold price as being read (a proposal or a booking's
 * link not read yet), so the card's proposals are not it yet.
 */
export function cardTotal(blocks: ReadonlyArray<Pick<SoldPriceBlock, 'total' | 'countedHere'>>, countedOnJob: number | null): number | null {
  const here = blocks.filter((b) => b.countedHere);
  if (countedOnJob === null || here.length < 2 || here.length !== countedOnJob || here.some((b) => b.total === null)) return null;
  return sumCents(here.map((b) => b.total!));
}

/**
 * How a line's amount is made, as ServiceMinder's ticket says it: how many at what unit price, less the
 * line's own discount, only when those numbers make its amount to the cent (else none: a unit price
 * ServiceMinder rounded, or a discount that is not dollars, would not add up beside it). None for one
 * at its own amount with no discount ("1 × $2,700" says nothing more), and for an amount only.
 */
export function lineRate(
  l: Pick<SoldScopeLine, 'kind' | 'quantity' | 'unitPrice' | 'discount' | 'lineTotal'>,
): { quantity: number; unitPrice: number; less: number | null } | null {
  const { quantity: q, unitPrice: u, lineTotal: t } = l;
  if (l.kind === 'other' || q === null || q === undefined || u === null || u === undefined || t === null || t === undefined || !(q > 0)) return null;
  const less = l.discount ? Math.round(l.discount * 100) : 0;
  // A discount below nothing (a charge added) is not "less": none.
  if (less < 0 || Math.round(q * u * 100) - less !== Math.round(t * 100)) return null;
  if (q === 1 && less === 0) return null;
  return { quantity: q, unitPrice: u, less: less ? less / 100 : null };
}

/** The job has a Scope card: lines sold in ServiceMinder, or a proposal priced on its service line alone. */
export function hasSoldScope(job: Partial<Pick<CrewJob, 'soldScope' | 'soldPrices'>>): boolean {
  return !!job.soldScope?.length || !!job.soldPrices?.proposals.length;
}

/**
 * The card at the customer's prices: each proposal (in the card's order) with its lines, service
 * line, other items, tax and total (a proposal with no line: its service line and total), and the
 * card's total. Null for a job cached before prices came (or an app that does not get them): its scope
 * reads as before.
 */
export function soldPriceBlocks(job: Partial<Pick<CrewJob, 'soldScope' | 'soldPrices'>>): { blocks: SoldPriceBlock[]; cardTotal: number | null } | null {
  const prices = job.soldPrices;
  if (!prices?.proposals.length) return null;
  const lines = job.soldScope ?? [];
  const blocks = [...prices.proposals]
    .sort((a, b) => a.sort - b.sort || a.proposalId - b.proposalId)
    .map((p): SoldPriceBlock => {
      const own = lines.filter((l) => l.proposalId === p.proposalId);
      const other = own.filter((l) => l.kind === 'other');
      return {
        proposalId: p.proposalId,
        title: p.title,
        changeOrder: p.sort === 2,
        bundled: p.sort === 1,
        lines: own.filter((l) => l.kind !== 'other'),
        service: p.servicePrice ? { name: p.serviceName ?? 'Service', price: p.servicePrice } : null,
        hasOther: other.length > 0,
        other: other.length ? knownSum(other.map((l) => l.lineTotal)) : null,
        tax: p.tax ? p.tax : null,
        total: p.totalOfficeOnly ? null : p.total,
        totalOfficeOnly: p.totalOfficeOnly === true,
        countedHere: p.countedHere,
        countedOnDay: p.countedOnDay,
      };
    });
  return { blocks, cardTotal: cardTotal(blocks, prices.countedOnJob) };
}

// ---------------------------------------------------------------------------
// The tech sheet's short Price and rebates
// ---------------------------------------------------------------------------

/** A ticket's catch-all parts ("Sales"): they say nothing of what the line is. */
export function isCatchAllPart(part: string | null | undefined): boolean {
  const p = (part ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  return /^(sales|items?|misc(ellaneous)?|other|add ?ons?|extras?)?$/.test(p);
}

/** One row of a proposal's sums on the tech sheet. */
export interface PriceSumRow {
  /**
   * work: what the work and add-ons come to; taken_off: what a change order took off; changed: the money
   * a change order's note takes off ("Changed by a change order: Fiberglass"); money: a rebate, a
   * discount, a fee.
   */
  kind: 'work' | 'taken_off' | 'changed' | 'money' | 'other' | 'tax';
  label: string;
  /** Null: not known (a line in it has no amount), never the sum of the lines that have one. */
  amount: number | null;
}

/**
 * A proposal's sums as the tech sheet shows them (the approved design's short Price and rebates): what
 * the work and add-ons come to (its service line and every line of work, at the customer's prices, a
 * line a change order took off whole too, as the proposal was sold), each take-off and each change
 * order's note by name at the money it takes off (crew_serviceminder_scope_view makes both only of a
 * change order's line that takes money off: never work), each rebate or fee by name (a ticket's "Sales"
 * line by its words), the other items, the tax. With the total, they add up as the proposal's lines do.
 * A sum with a line whose amount is not known (a ServiceMinder line with no total) is not known, as the
 * total then is: never the sum of the lines that have one. Only the amounts the card shows line by line:
 * nothing the crew does not see.
 */
export function priceSumRows(b: SoldPriceBlock): PriceSumRow[] {
  const work = b.lines.filter((l) => l.kind === undefined || l.kind === 'work' || l.kind === 'removed');
  const rows: PriceSumRow[] = [];
  if (b.service || work.length) rows.push({ kind: 'work', label: 'Work and add-ons', amount: knownSum([...(b.service ? [b.service.price] : []), ...work.map((l) => l.lineTotal)]) });
  for (const l of b.lines) {
    const amount = typeof l.lineTotal === 'number' ? l.lineTotal : null;
    if (l.kind === 'taken_off') rows.push({ kind: 'taken_off', label: l.part || 'Taken off', amount });
    else if (l.kind === 'changed') rows.push({ kind: 'changed', label: l.part || 'Changed by a change order', amount });
    else if (l.kind === 'money') rows.push({ kind: 'money', label: (isCatchAllPart(l.part) ? l.description : null) || l.part || 'Rebate', amount });
  }
  if (b.hasOther) rows.push({ kind: 'other', label: 'Other items', amount: b.other });
  if (b.tax !== null) rows.push({ kind: 'tax', label: 'Tax', amount: b.tax });
  return rows;
}

// What was sold in ServiceMinder on the crew's phone: each job's lines from
// crew_serviceminder_scope_view, in order, put on the crew app's jobs (soldScope). The view's first
// columns are the work on the card (part, quantity, description; what an accepted change order took off
// said as "Taken off: <part>", taken_off, and the line of work it took off whole left out; a change
// order's words Koala reads as neither removed work nor money said beside the work as "Changed by a
// change order: <part>", changed; on a job of two crews, only what the reading crew's own bookings
// bring). Appended, the customer's prices (the owner's decision, Dec 2026): every counted line once with
// what it is (kind), its unit price, its own discount and its line total (a rebate is negative), and
// each proposal's service line, tax and total and where it counts (soldPrices, lib/jobs/crewPrices.ts);
// a proposal with no counted line (priced on its service line alone) is one row of its own (kind
// proposal: no line), on soldPrices only. Never Koala's own costs, margins or pay: the view has none,
// and never gives a crew a line ServiceMinder marks internal (where a franchise may write its crew's
// labor or pay) nor a total that counts one with an amount (total_office_only: the card says so). A
// line kept off the card ("other") goes to the phone as its amount only, never its quantity or unit
// price.
// Every text goes through the crew's word rule again (scopeWords). Three apps: the one that shows the
// customer's prices (it sends CREW_APP_PRICES_HEADER) gets every line at its price; one that shows the
// scope but not prices gets the work on the card as before, no amount; one that does not show the scope
// (no CREW_APP_SCOPE_HEADER) gets the work in the notes it shows. An app that shows the scope but does
// not know the takenOff or changed mark reads the words. Pure, but for readScopeRows, which reads the view
// through the reader the route gives it, past Supabase's cap on rows a read.
import { z } from 'zod';
import { scopeSummary } from '@/lib/proposals/scope';
import { isScopeWork, scopeWords, SOLD_LINE_KINDS, type CrewJob, type SoldPrices, type SoldScopeLine } from './crew';

/** Columns of crew_serviceminder_scope_view the server reads: the work first, then the customer's prices. */
export const CREW_SCOPE_VIEW_COLUMNS =
  'job_id, proposal_id, sort, line_no, part, quantity, description, taken_off, changed, ' +
  'kind, item, words, unit_price, line_total, title, service_name, service_price, tax, total, counted_here, counted_on_day, job_counted, ' +
  'total_office_only, discount';

/** The header the crew app that shows the sold scope sends on its jobs request. */
export const CREW_APP_SCOPE_HEADER = 'x-koala-crew-scope';
export const CREW_APP_READS_SCOPE = 'serviceminder';

export function readsSoldScope(headers: Pick<Headers, 'get'>): boolean {
  return headers.get(CREW_APP_SCOPE_HEADER) === CREW_APP_READS_SCOPE;
}

/** Rows asked for in one read of the view (Supabase's own cap, "Max rows", is 1,000 unless changed). */
export const SCOPE_READ_ROWS = 1000;

/** Where a read of the view starts, in job order: this job and those after it (from), or only those after it (after). */
export type ScopeReadStart = { from: string } | { after: string } | null;

/** One read's answer: its rows in job order, and how many rows it matched in all (count), when the server says. */
export interface ScopeReadAnswer {
  data: unknown[] | null;
  error: { message: string } | null;
  count?: number | null;
}

const jobOf = (row: unknown): string => {
  const id = (row as { job_id?: unknown } | null)?.job_id;
  if (typeof id !== 'string') throw new Error('Unexpected scope data from the server.');
  return id;
};

/**
 * Every row of crew_serviceminder_scope_view for the crew's jobs, read in job order, each job's rows all
 * from one read (so a card's lines always add up to its proposals' totals, whatever a sync changes
 * between reads). Supabase sends at most its row cap per read, with no error, so a read that comes back
 * cut (fewer rows than it matched; or, when the server does not count, as many as were asked for) keeps
 * the jobs it has whole and reads again from the job it cut. A job whose lines fill a whole read on their
 * own is left out (its card shows no ServiceMinder scope, as when the view cannot be read), never shown in
 * part. Throws when a read fails: the crew then gets no scope at all, never part of it.
 */
export async function readScopeRows(read: (start: ScopeReadStart, rows: number) => PromiseLike<ScopeReadAnswer>, rows = SCOPE_READ_ROWS): Promise<unknown[]> {
  const out: unknown[] = [];
  const asked = new Set<string>();
  let start: ScopeReadStart = null;
  for (;;) {
    const key = JSON.stringify(start);
    if (asked.has(key)) throw new Error('The scope read did not move on.');
    asked.add(key);
    const { data, error, count } = await read(start, rows);
    if (error) throw new Error(error.message);
    const got = data ?? [];
    const cut = typeof count === 'number' ? got.length < count : got.length >= rows;
    if (!cut || got.length === 0) return [...out, ...got];
    const last = jobOf(got[got.length - 1]);
    const whole = got.filter((r) => jobOf(r) !== last);
    out.push(...whole);
    // The job the read cut: read again from it, or (it filled the read alone) go on after it.
    start = whole.length ? { from: last } : { after: last };
  }
}

/** The view's row for a proposal with no counted line (priced on its service line alone): its head only. */
const PROPOSAL_ROW = 'proposal';

const num = z
  .union([z.number(), z.string(), z.null()])
  .optional()
  .transform((v) => (v === null || v === undefined || (typeof v === 'string' && v.trim() === '') ? null : Number(v)))
  .pipe(z.number().finite().nullable());

const text = z.string().nullable().optional().transform((v) => v ?? null);
const flag = z.boolean().nullable().optional().transform((v) => v ?? null);

export const crewScopeRowSchema = z.object({
  job_id: z.guid(),
  proposal_id: z.union([z.number(), z.string()]).transform(Number),
  sort: z.coerce.number(),
  line_no: z.coerce.number(),
  part: z.string().nullable().optional(),
  quantity: num,
  description: z.string().nullable().optional(),
  taken_off: z.boolean().nullable().optional(),
  changed: z.boolean().nullable().optional(),
  // The customer's prices (absent on a view from before them: every line is then the work on the card).
  // "proposal": a proposal with no counted line, its head only (no line).
  kind: z.enum([...SOLD_LINE_KINDS, PROPOSAL_ROW]).nullable().optional().catch(null),
  item: text,
  words: text,
  unit_price: num,
  line_total: num,
  title: text,
  service_name: text,
  service_price: num,
  tax: num,
  total: num,
  counted_here: flag,
  counted_on_day: text,
  job_counted: num,
  total_office_only: flag,
  discount: num,
});
export type CrewScopeRow = z.input<typeof crewScopeRowSchema>;
type Row = z.output<typeof crewScopeRowSchema>;

const ordered = (rows: readonly CrewScopeRow[]): Row[] =>
  rows
    .map((r) => crewScopeRowSchema.parse(r))
    .sort((a, b) => a.job_id.localeCompare(b.job_id) || a.sort - b.sort || a.proposal_id - b.proposal_id || a.line_no - b.line_no);

/** The work on the card (a row of the view from before kinds came is), as an older app reads it. */
function workLine(r: Row): SoldScopeLine | null {
  const part = scopeWords(r.part);
  const description = scopeWords(r.description) || null;
  if (!part && !description) return null;
  return r.taken_off
    ? { part, quantity: r.quantity, description, takenOff: true }
    : r.changed
      ? { part, quantity: r.quantity, description, changed: true }
      : { part, quantity: r.quantity, description };
}

/** Every counted line at the customer's price, for the app that shows prices. */
function pricedLine(r: Row): SoldScopeLine | null {
  if (r.kind === PROPOSAL_ROW) return null;
  const kind = r.kind ?? (r.taken_off ? 'taken_off' : r.changed ? 'changed' : 'work');
  // A line kept off the card: its amount only, never its quantity or unit price.
  const amountOnly: SoldScopeLine = { part: '', quantity: null, description: null, kind: 'other', proposalId: r.proposal_id, lineTotal: r.line_total };
  if (kind === 'other') return amountOnly;
  const part = scopeWords(r.item ?? r.part);
  const description = scopeWords(r.words ?? r.description) || null;
  if (!part && !description) return amountOnly;
  const prices = { kind, proposalId: r.proposal_id, unitPrice: r.unit_price, ...(r.discount ? { discount: r.discount } : {}), lineTotal: r.line_total };
  return {
    part,
    quantity: r.quantity,
    description,
    ...(kind === 'taken_off' ? { takenOff: true as const } : kind === 'changed' ? { changed: true as const } : {}),
    ...prices,
  };
}

/**
 * Each job's sold scope, in the view's order (the sold proposal, then bundled ones, then change orders):
 * the work on the card (an app that does not show prices), or every line at its price (prices).
 */
export function scopeByJob(rows: readonly CrewScopeRow[], app: { prices?: boolean } = {}): Map<string, SoldScopeLine[]> {
  const out = new Map<string, SoldScopeLine[]>();
  for (const r of ordered(rows)) {
    if (r.kind === PROPOSAL_ROW) continue;
    const line = app.prices ? pricedLine(r) : r.kind && !isScopeWork({ kind: r.kind }) ? null : workLine(r);
    if (line) out.set(r.job_id, [...(out.get(r.job_id) ?? []), line]);
  }
  return out;
}

/**
 * Each job's proposals at the customer's prices, in the card's order (one with no line too). countedOnJob
 * null: the office reads the job's sold price as being read (the view's job_counted null).
 */
export function pricesByJob(rows: readonly CrewScopeRow[]): Map<string, SoldPrices> {
  const out = new Map<string, SoldPrices>();
  for (const r of ordered(rows)) {
    const p = out.get(r.job_id) ?? { proposals: [], countedOnJob: r.job_counted };
    if (!p.proposals.some((x) => x.proposalId === r.proposal_id)) {
      p.proposals.push({
        proposalId: r.proposal_id,
        sort: r.sort,
        title: scopeWords(r.title) || null,
        serviceName: scopeWords(r.service_name) || null,
        servicePrice: r.service_price,
        tax: r.tax,
        total: r.total,
        ...(r.total_office_only ? { totalOfficeOnly: true as const } : {}),
        countedHere: r.counted_here ?? true,
        countedOnDay: r.counted_on_day,
      });
    }
    out.set(r.job_id, p);
  }
  return out;
}

type ServerJob = Omit<CrewJob, 'actuals' | 'verified'>;

/**
 * The jobs with what was sold on them: every line at its price and each proposal's total (soldScope,
 * soldPrices) for the app that shows prices, a job whose proposals have no line too (soldScope empty);
 * the work on the card (soldScope) for the app that shows the scope but not prices, as before; the work
 * in the notes it shows (the estimator's, after what is there) for an app that does not show the scope.
 */
export function withSoldScope<J extends ServerJob>(jobs: readonly J[], rows: readonly CrewScopeRow[], app: { readsScope: boolean; readsPrices?: boolean }): J[] {
  const prices = app.readsScope && app.readsPrices;
  const scope = scopeByJob(rows, { prices });
  const heads = prices ? pricesByJob(rows) : null;
  return jobs.map((j) => {
    const lines = scope.get(j.jobId);
    const sold = heads?.get(j.jobId);
    if (sold) return { ...j, soldScope: lines ?? [], soldPrices: sold };
    if (!lines?.length) return j;
    if (app.readsScope) return { ...j, soldScope: lines };
    const summary = scopeSummary(lines);
    const before = j.notes?.estimator ?? null;
    return { ...j, notes: { estimator: [before, summary].filter(Boolean).join('\n\n') || null, office: j.notes?.office ?? null } };
  });
}

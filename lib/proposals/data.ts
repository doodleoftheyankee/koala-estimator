import 'server-only';
// Reads of the proposals from ServiceMinder for the pages, through the signed-in user's client (RLS:
// owner and office everything; an estimator the proposals of their own visits' customers, never a
// link or a job; a crew nothing), parsed at the boundary (numbers may come as strings, an embedded
// one-to-one row as an object or a one-item array). A read that fails is said, never thrown.
// Whether an update will read ServiceMinder (serviceminder_updates_read: connected, automatic updates
// on, not stopped on a refused key) comes with each: only then is anything "being read"; else the
// pages show what Koala last read, said plainly, and a job Koala read nothing for as before.
import { z } from 'zod';
import type { createClient } from '@/lib/supabase/server';
import { scopeKey, type ScopeKind } from './print';
import { DEFAULT_PAYER, jobMoney, moneyUnread, parseRebateSettings, REBATE_SETTINGS_KEY, type JobMoney, type PaidBy } from './rebates';
import { PROPOSAL_SYNC_COLUMNS, parseProposalStatus, type ProposalStatus } from './status';

type Db = Awaited<ReturnType<typeof createClient>>;

const one = <T extends z.ZodType>(schema: T) => z.preprocess((v) => (Array.isArray(v) ? (v[0] ?? null) : v), schema.nullable().optional());
const money = z
  .union([z.number(), z.string(), z.null()])
  .optional()
  .transform((v) => (v === null || v === undefined || (typeof v === 'string' && v.trim() === '') ? null : Number(v)))
  .pipe(z.number().finite().nullable());
const text = z
  .string()
  .nullable()
  .optional()
  .transform((v) => (v === null || v === undefined || v.trim() === '' ? null : v.trim()));
const bigId = z.union([z.number(), z.string()]).transform(Number).pipe(z.number().int().positive());

const lineRow = z.object({
  line_no: z.coerce.number().int(),
  part_name: text,
  description: text,
  notes: text,
  quantity: money,
  unit_price: money,
  line_total: money,
  internal: z.boolean().nullable().optional(),
  option_name: text,
  counted: z.boolean().nullable().optional(),
});

const proposalRow = z.object({
  id: bigId,
  contact_id: text,
  customer_name: text,
  street: text,
  street2: text,
  city: text,
  proposal_date: text,
  status: text,
  accepted_on: text,
  is_open: z.boolean().nullable().optional(),
  title: text,
  service_name: text,
  description: text,
  service_price: money,
  tax: money,
  total: money,
  change_order_for: bigId.nullable().optional(),
  bundle_with: bigId.nullable().optional(),
  lines_read: z.boolean().nullable().optional(),
  details_refused_at: text,
  gone_at: text,
  lines: z.array(lineRow).nullable().optional(),
  url: one(z.object({ client_url: z.string() })),
});

export interface SoldLine {
  lineNo: number;
  part: string | null;
  description: string | null;
  notes: string | null;
  quantity: number | null;
  unitPrice: number | null;
  total: number | null;
  internal: boolean;
  /** The option the line is in (good, better, best), if any. */
  option: string | null;
  /** In the total: false for an option the customer did not choose. */
  counted: boolean;
}

export interface ProposalView {
  id: number;
  contactId: string | null;
  customer: string | null;
  address: string | null;
  proposalDate: string | null;
  status: string | null;
  acceptedOn: string | null;
  open: boolean;
  title: string | null;
  serviceName: string | null;
  description: string | null;
  servicePrice: number | null;
  tax: number | null;
  total: number | null;
  changeOrderFor: number | null;
  bundleWith: number | null;
  linesRead: boolean;
  /**
   * Why its lines are not read yet: ServiceMinder refused its details (Koala asks again once a day),
   * or ServiceMinder no longer has it (they cannot be read). Null: they come with the next update.
   */
  linesNote: 'refused' | 'gone' | null;
  /** ServiceMinder no longer has it (deleted there): a complete full read did not list it. */
  gone: boolean;
  lines: SoldLine[];
  /** The customer's link to view and accept it (owner and office only). */
  clientUrl: string | null;
}

/** The columns a proposal is read with (lines and the customer's link embedded). */
const PROPOSAL_SELECT =
  'id, contact_id, customer_name, street, street2, city, proposal_date, status, accepted_on, is_open, title, service_name, description, ' +
  'service_price, tax, total, change_order_for, bundle_with, lines_read, details_refused_at, gone_at, ' +
  'lines:serviceminder_proposal_lines(line_no, part_name, description, notes, quantity, unit_price, line_total, internal, option_name, counted), ' +
  'url:serviceminder_proposal_urls(client_url)';

function toView(r: z.infer<typeof proposalRow>): ProposalView {
  return {
    id: r.id,
    contactId: r.contact_id,
    customer: r.customer_name,
    address: [r.street, r.street2, r.city].filter(Boolean).join(', ') || null,
    proposalDate: r.proposal_date,
    status: r.status,
    acceptedOn: r.accepted_on,
    open: r.is_open === true,
    title: r.title,
    serviceName: r.service_name,
    description: r.description,
    servicePrice: r.service_price,
    tax: r.tax,
    total: r.total,
    changeOrderFor: r.change_order_for ?? null,
    bundleWith: r.bundle_with ?? null,
    linesRead: r.lines_read === true,
    linesNote: r.lines_read === true ? null : r.gone_at ? 'gone' : r.details_refused_at ? 'refused' : null,
    gone: !!r.gone_at,
    lines: [...(r.lines ?? [])]
      .sort((a, b) => a.line_no - b.line_no)
      .map((l) => ({
        lineNo: l.line_no,
        part: l.part_name,
        description: l.description,
        notes: l.notes,
        quantity: l.quantity,
        unitPrice: l.unit_price,
        total: l.line_total,
        internal: l.internal === true,
        option: l.option_name,
        counted: l.counted !== false,
      })),
    clientUrl: r.url?.client_url && /^https:\/\/\S+$/.test(r.url.client_url) ? r.url.client_url : null,
  };
}

/**
 * Whether an automatic update will read ServiceMinder (serviceminder_updates_read): ServiceMinder
 * connected, automatic updates on, and the last update not stopped on a key ServiceMinder refused.
 * False before the owner connects it, after a disconnect and while updates are off: then nothing is
 * "being read" and nothing is asked.
 */
export async function loadUpdatesRead(db: Db): Promise<{ updating: boolean; error: string | null }> {
  try {
    const r = await db.rpc('serviceminder_updates_read');
    if (r.error) return { updating: false, error: r.error.message };
    return { updating: r.data === true, error: null };
  } catch (e) {
    return { updating: false, error: e instanceof Error ? e.message : String(e) };
  }
}

// ---------------------------------------------------------------------------
// A job's page
// ---------------------------------------------------------------------------

/** How a proposal is on a job: booked from it in ServiceMinder, added by the office, or with one of those. */
export type SoldVia = 'root' | 'office' | 'change_order' | 'bundled';

export interface SoldEntry extends ProposalView {
  via: SoldVia;
  /** The proposal it goes with (its own id for a root or the office's). */
  parentId: number;
  /**
   * The office's choice of it on this job (for Remove): when the office added it, and also when
   * ServiceMinder names it on a day of the job too (its record is what the job shows; the office's
   * choice stays beside it, so the office can take it off).
   */
  choiceId: string | null;
  /** In the job's scope: accepted, still in ServiceMinder (and what it goes with too). */
  inScope: boolean;
  /** Counted in this job's sold price. */
  inTotal: boolean;
  /** In scope here but counted on another job (the one with the earliest first day): that job and its first day. */
  countedOn: { jobId: string; day: string | null } | null;
  /**
   * The office chose it for this job while Koala could not read which proposal the customer's other
   * install was booked from, and ServiceMinder's own record says that install was booked from it: that
   * job and its first day (jobId null: that install is no longer booked). Its record wins, for good:
   * listed here, not counted, not on this job's crew card (the office can Remove its choice). It holds
   * nothing: once that install is no longer booked, the customer's jobs are offered the proposal.
   */
  overruledOn: { jobId: string | null; day: string | null } | null;
}

/** A proposal on the job Koala does not have yet: ServiceMinder named it (or the office chose it) and it is being read. */
export interface UnreadEntry {
  id: number;
  via: 'root' | 'office';
  /** ServiceMinder refused to send it: Koala asks again once a day. */
  refused: boolean;
}

export interface JobSold {
  /** The job's proposals Koala has: ServiceMinder's and the office's, each followed by its change orders and bundled proposals. */
  entries: SoldEntry[];
  /** Those Koala does not have yet: "Proposal #N is being read". */
  unread: UnreadEntry[];
  /** No proposal on the job (and no choice): the customer's accepted proposals, for the office's one tap. */
  possible: ProposalView[];
  /** The job has a proposal: the customer's other accepted proposals on no job, to add (Use for this job). */
  also: ProposalView[];
  /** The office said there is no proposal for this job: its choice (for Remove). */
  noProposal: string | null;
  /**
   * What was sold, all told: null while a proposal on it is being read, or when none counts. With
   * linesRefused, the part Koala knows (or null when it knows none).
   */
  soldTotal: number | null;
  /**
   * What the job comes to for the business (lib/proposals/rebates.ts): what the customer pays (soldTotal),
   * the rebates the rebate program pays the business for the proposals counted here, the sales tax, and
   * the revenue (the customer's total plus the program's rebates, less the tax). Owner and office only.
   * When that could not be read (moneyError), only what the customer pays; when it was not asked for
   * (the customer's printed proposal), nothing.
   */
  money: JobMoney;
  /**
   * What the rebate program pays could not be read (the database's words): the card and everything a
   * customer sees stay as they are, the revenue summary and the Costs card say it could not be read.
   */
  moneyError: string | null;
  /** Who pays the rebates, as the owner named them (Admin > Rebate programs). */
  payer: string;
  /**
   * The lines of the proposals counted here that the program pays the business for (program) or that
   * take a rebate back (reversal), by proposal and line (scopeKey), as the database reads them
   * (serviceminder_rebate_lines): the lines the program's amount is made of.
   */
  rebateLines: ReadonlyMap<string, 'program' | 'reversal'>;
  /** A proposal on it, or which proposal a booking of it was booked from, is being read: its price is not known yet. */
  reading: boolean;
  /**
   * Which proposal a booking of the job was booked from is not read yet (the update's read of
   * ServiceMinder's appointment list did not get through): the job waits for the next update, never
   * asks, and nothing is offered meanwhile.
   */
  linksReading: boolean;
  /**
   * Which proposal a booking of the job's customer on another job was booked from is being read: the
   * proposals this job could be offered may be that booking's, so it does not ask and nothing is
   * offered until the next update reads it (serviceminder_jobs_waiting). Its own sold price stays.
   */
  customerLinksReading: boolean;
  /**
   * Which proposal a booking of the job was booked from could not be read: updates run, but their read
   * of ServiceMinder's appointment list does not work (serviceminder_links_read). Never "being read":
   * the job says so plainly, holds nothing back and asks the office like a job booked by hand.
   */
  linksNotRead: boolean;
  /**
   * While that read does not work: a booking of the job's customer on another job has a link Koala
   * could not read. A proposal this job is offered may be that install's: ServiceMinder's record wins
   * once an update reads it.
   */
  customerLinksNotRead: boolean;
  /** A proposal counted on it whose lines ServiceMinder refused to send (Koala asks again once a day): its price is not known. */
  linesRefused: number | null;
  /**
   * While no update reads ServiceMinder: a proposal named on the job that Koala never read, or whose
   * lines it never read. Its price is not known (never "being read": nothing reads it).
   */
  notRead: number | null;
  /** Nothing counts on it because its proposals count on another job: that job and its first day (sold, never "no quote yet"). */
  countedOn: { jobId: string; day: string | null } | null;
  /** The job holds a booking (still booked, or once started a day whose work was begun) and is not cancelled: only then is a proposal shown on it. */
  live: boolean;
  /**
   * An automatic update will read ServiceMinder (serviceminder_updates_read). False before the owner
   * connects it, after a disconnect and while updates are off: the job shows what Koala last read,
   * said plainly (nothing at all when Koala read nothing for it), nothing is "being read" or asked.
   */
  updating: boolean;
  error: string | null;
}

const listedRow = z.object({
  proposal_id: bigId,
  parent_id: bigId,
  via: z.enum(['root', 'office', 'change_order', 'bundled']),
  choice_id: z.guid().nullable().optional(),
  depth: z.coerce.number().int(),
  is_read: z.boolean(),
  gone: z.boolean(),
  refused: z.boolean().nullable().optional(),
  in_scope: z.boolean(),
  in_total: z.boolean(),
  counted_on: z.guid().nullable().optional(),
  counted_on_day: text,
  overruled_on: z.guid().nullable().optional(),
  overruled_on_day: text,
  overruled: z.boolean().nullable().optional(),
});
const offerRow = z.object({ proposal_id: bigId, kind: z.enum(['possible', 'also']) });
const summaryRow = z.object({
  job_id: z.guid(),
  sold_total: money,
  reading: z.boolean(),
  asks: z.boolean(),
  no_proposal: z.guid().nullable().optional(),
  title: text,
  counted_on: z.guid().nullable().optional(),
  counted_on_day: text,
  refused_proposal: bigId.nullable().optional(),
  lines_refused: bigId.nullable().optional(),
  links_reading: z.boolean().nullable().optional(),
  not_read: bigId.nullable().optional(),
  customer_links_reading: z.boolean().nullable().optional(),
  links_not_read: z.boolean().nullable().optional(),
  overruled_proposal: bigId.nullable().optional(),
  overruled_on: z.guid().nullable().optional(),
  overruled_on_day: text,
  customer_links_not_read: z.boolean().nullable().optional(),
});
const SUMMARY_SELECT =
  'job_id, sold_total, reading, asks, no_proposal, title, counted_on, counted_on_day, refused_proposal, lines_refused, links_reading, not_read, customer_links_reading, links_not_read, ' +
  'overruled_proposal, overruled_on, overruled_on_day, customer_links_not_read';
/**
 * What a job sold in ServiceMinder earns (the database function serviceminder_job_revenue, one row
 * for each job asked for, beside its summary; owner and office): the sold price again (what the
 * customer pays), the rebates the rebate program pays the business, the sales tax and the revenue.
 * waits_for: the proposal those two amounts depend on while Koala has not its lines (both are then null).
 * The revenue, the rebate lines and the owner's list are read through functions, never views: each
 * reads only the jobs or proposals it is asked about, and Postgres never spends seconds compiling its
 * plan (docs/rebate-revenue.md, "Speed").
 */
const revenueRow = z.object({ job_id: z.guid(), sold_total: money, program_rebates: money, sales_tax: money, revenue: money, waits_for: bigId.nullable().optional() });
/** A line as serviceminder_rebate_lines reads it: the program's, one taken back, or the business's own discount. */
const rebateLineRow = z.object({ proposal_id: bigId, line_no: z.coerce.number().int(), reads_as: z.enum(['program', 'reversal', 'own']) });
/** The revenue of these jobs (owner and office; no row for anyone else). */
const readJobRevenue = (db: Db, jobIds: readonly string[]) => db.rpc('serviceminder_job_revenue', { p_jobs: [...jobIds] });

/**
 * Who pays the rebates, as the owner named them (app_settings rebate_revenue; the owner and the office
 * read it), and why not when it could not be read (error; the name is then the fallback). No setting
 * row at all is not an error: no name was saved.
 */
export async function loadRebateName(db: Db): Promise<{ payer: string; error: string | null }> {
  try {
    const r = await db.from('app_settings').select('value').eq('key', REBATE_SETTINGS_KEY).maybeSingle();
    if (r.error) return { payer: DEFAULT_PAYER, error: r.error.message };
    return { payer: parseRebateSettings((r.data as { value?: unknown } | null)?.value ?? null).payer, error: null };
  } catch (e) {
    return { payer: DEFAULT_PAYER, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * The payer's name for a label beside an amount (Jobs, a job's page): the fallback name when it cannot
 * be read. Never for a form that saves the name (loadRebateName says when it could not be read).
 */
export async function loadRebatePayer(db: Db): Promise<string> {
  return (await loadRebateName(db)).payer;
}
/** Where a job's proposals count when none counts on it. */
const countedOnOf = (r: z.infer<typeof summaryRow> | null) => (r?.counted_on ? { jobId: r.counted_on, day: r.counted_on_day } : null);
/** An office choice on the job ServiceMinder's own record overrules (jobId null: the install it was booked for is no longer booked). */
const overruledOf = (r: z.infer<typeof summaryRow> | null) =>
  r?.overruled_proposal ? { proposal: r.overruled_proposal, jobId: r.overruled_on ?? null, day: r.overruled_on ? r.overruled_on_day : null } : null;

const VIA_ORDER: Record<SoldVia, number> = { root: 0, office: 1, bundled: 2, change_order: 3 };
const newest = (a: ProposalView, b: ProposalView) => (b.acceptedOn ?? b.proposalDate ?? '').localeCompare(a.acceptedOn ?? a.proposalDate ?? '') || b.id - a.id;

/**
 * The proposals of a booked job, for its page (owner and office). revenue: false leaves out what the
 * business earns (the payer's name, what the rebate program pays, which lines it pays): the customer's
 * printed proposal shows none of it, so it asks for none of it and prints whether or not it can be read.
 * With it, a read of the revenue that fails never takes the card down: the proposals, their lines and
 * the customer's total load as before, and moneyError says why the revenue is not shown.
 */
export async function loadJobSold(db: Db, jobId: string, { revenue: withRevenue = true }: { revenue?: boolean } = {}): Promise<JobSold> {
  const empty: JobSold = {
    entries: [],
    unread: [],
    possible: [],
    also: [],
    noProposal: null,
    soldTotal: null,
    money: jobMoney(null, null),
    moneyError: null,
    payer: DEFAULT_PAYER,
    rebateLines: new Map(),
    reading: false,
    linksReading: false,
    customerLinksReading: false,
    linksNotRead: false,
    customerLinksNotRead: false,
    linesRefused: null,
    notRead: null,
    countedOn: null,
    live: true,
    updating: false,
    error: null,
  };
  try {
    const [listed, offers, summary, updates, payer, revenue] = await Promise.all([
      db
        .from('serviceminder_job_listed')
        .select('proposal_id, parent_id, via, choice_id, depth, is_read, gone, refused, in_scope, in_total, counted_on, counted_on_day, overruled_on, overruled_on_day, overruled')
        .eq('job_id', jobId),
      db.from('serviceminder_job_offers').select('proposal_id, kind').eq('job_id', jobId),
      db.from('serviceminder_job_summary').select(SUMMARY_SELECT).eq('job_id', jobId).maybeSingle(),
      loadUpdatesRead(db),
      withRevenue ? loadRebatePayer(db) : DEFAULT_PAYER,
      withRevenue ? readJobRevenue(db, [jobId]) : null,
    ]);
    const bad = [listed, offers, summary].find((r) => r.error);
    if (bad?.error) return { ...empty, error: bad.error.message };
    if (updates.error) return { ...empty, error: updates.error };
    const l = z.array(listedRow).safeParse(listed.data ?? []);
    const o = z.array(offerRow).safeParse(offers.data ?? []);
    const sm = summaryRow.nullable().safeParse(summary.data ?? null);
    if (!l.success || !o.success || !sm.success) return { ...empty, error: 'Unexpected proposal data from the server.' };
    const ids = [...new Set([...l.data.filter((x) => x.is_read).map((x) => x.proposal_id), ...o.data.map((x) => x.proposal_id)])];
    // The lines the program's amount is made of: those of the proposals counted here.
    const countedIds = l.data.filter((x) => x.is_read && x.in_total).map((x) => x.proposal_id);
    const [got, rebates] = await Promise.all([
      ids.length ? db.from('serviceminder_proposals').select(PROPOSAL_SELECT).in('id', ids) : { data: [], error: null },
      withRevenue && countedIds.length ? db.rpc('serviceminder_rebate_lines', { p_proposals: countedIds }) : { data: [], error: null },
    ]);
    if (got.error) return { ...empty, error: got.error.message };
    const rows = z.array(proposalRow).safeParse(got.data ?? []);
    if (!rows.success) return { ...empty, error: 'Unexpected proposal data from the server.' };
    // What the business earns. A read of it that fails leaves the card as it is and says why.
    const rv = z.array(revenueRow).safeParse(revenue?.data ?? []);
    const rl = z.array(rebateLineRow).safeParse(rebates.data ?? []);
    const moneyError = !withRevenue
      ? null
      : (revenue?.error?.message ?? rebates.error?.message ?? (rv.success && rl.success ? null : 'Unexpected revenue data from the server.'));
    const money = !withRevenue
      ? jobMoney(null, null)
      : moneyError !== null || !rv.success
        ? moneyUnread(sm.data?.sold_total ?? null)
        : jobMoney(rv.data.find((r) => r.job_id === jobId) ?? null, sm.data?.lines_refused ?? null);
    const byId = new Map(rows.data.map((r) => [r.id, toView(r)]));
    // Mains in ServiceMinder's order first, then the office's; each followed by what goes with it.
    const mainRank = new Map(
      l.data
        .filter((x) => x.depth === 0)
        .sort((a, b) => VIA_ORDER[a.via] - VIA_ORDER[b.via] || a.proposal_id - b.proposal_id)
        .map((x, i) => [x.proposal_id, i]),
    );
    const entries: SoldEntry[] = l.data
      .flatMap((x) => {
        const p = x.is_read ? byId.get(x.proposal_id) : undefined;
        if (!p) return [];
        return [
          {
            ...p,
            via: x.via,
            parentId: x.parent_id,
            choiceId: x.via === 'office' || x.via === 'root' ? (x.choice_id ?? null) : null,
            inScope: x.in_scope,
            inTotal: x.in_total,
            countedOn: x.counted_on ? { jobId: x.counted_on, day: x.counted_on_day } : null,
            overruledOn:
              x.via === 'office' && (x.overruled ?? x.overruled_on != null)
                ? { jobId: x.overruled_on ?? null, day: x.overruled_on ? x.overruled_on_day : null }
                : null,
          },
        ];
      })
      .sort((a, b) => {
        const ra = mainRank.get(a.via === 'root' || a.via === 'office' ? a.id : a.parentId) ?? 99;
        const rb = mainRank.get(b.via === 'root' || b.via === 'office' ? b.id : b.parentId) ?? 99;
        return ra - rb || VIA_ORDER[a.via] - VIA_ORDER[b.via] || a.id - b.id;
      });
    const unread: UnreadEntry[] = l.data
      .filter((x) => !x.is_read && (x.via === 'root' || x.via === 'office'))
      .map((x) => ({ id: x.proposal_id, via: x.via as 'root' | 'office', refused: x.refused === true }))
      .sort((a, b) => a.id - b.id);
    const offered = (kind: 'possible' | 'also') => o.data.filter((x) => x.kind === kind).flatMap((x) => byId.get(x.proposal_id) ?? []).sort(newest);
    return {
      entries,
      unread,
      possible: offered('possible'),
      also: offered('also'),
      noProposal: sm.data?.no_proposal ?? null,
      soldTotal: sm.data?.sold_total ?? null,
      money,
      moneyError,
      payer,
      // The lines the program's amount is made of (a discount of the business's own gets no tag).
      rebateLines: new Map(
        (moneyError === null && rl.success ? rl.data : [])
          .filter((x) => countedIds.includes(x.proposal_id))
          .sort((a, b) => a.proposal_id - b.proposal_id || a.line_no - b.line_no)
          .flatMap((x) => (x.reads_as === 'own' ? [] : [[scopeKey(x.proposal_id, x.line_no), x.reads_as] as const])),
      ),
      reading: sm.data?.reading ?? false,
      linksReading: sm.data?.links_reading ?? false,
      customerLinksReading: sm.data?.customer_links_reading ?? false,
      linksNotRead: sm.data?.links_not_read ?? false,
      customerLinksNotRead: sm.data?.customer_links_not_read ?? false,
      linesRefused: sm.data?.lines_refused ?? null,
      notRead: sm.data?.not_read ?? null,
      countedOn: countedOnOf(sm.data),
      live: sm.data !== null,
      updating: updates.updating,
      error: null,
    };
  } catch (e) {
    return { ...empty, error: e instanceof Error ? e.message : String(e) };
  }
}

const takenOffRow = z.object({ proposal_id: bigId, line_no: z.coerce.number().int(), kind: z.enum(['removed', 'taken_off']) });

/**
 * What an accepted change order took off on a job, as the crew's scope view reads it
 * (crew_serviceminder_scope_view kind; the owner and the office read every job whole): the lines of work
 * removed and the change orders' take-off lines, by proposal and line (scopeKey). The printed proposal
 * (lib/proposals/print.ts) crosses out exactly these, so the customer's paper and the crew's sheet never
 * disagree. A read that fails is said, never guessed around.
 */
export async function loadJobTakenOff(db: Db, jobId: string): Promise<{ kinds: Map<string, ScopeKind>; error: string | null }> {
  try {
    const r = await db.from('crew_serviceminder_scope_view').select('proposal_id, line_no, kind').eq('job_id', jobId).in('kind', ['removed', 'taken_off']);
    if (r.error) return { kinds: new Map(), error: r.error.message };
    const rows = z.array(takenOffRow).safeParse(r.data ?? []);
    if (!rows.success) return { kinds: new Map(), error: 'Unexpected proposal data from the server.' };
    return { kinds: new Map(rows.data.map((x) => [scopeKey(x.proposal_id, x.line_no), x.kind])), error: null };
  } catch (e) {
    return { kinds: new Map(), error: e instanceof Error ? e.message : String(e) };
  }
}

// ---------------------------------------------------------------------------
// The Jobs list
// ---------------------------------------------------------------------------

export interface JobSoldSummary {
  /** What was sold, all told (null while a proposal on it is being read, or none counts; with linesRefused, the part Koala knows). */
  total: number | null;
  /**
   * What the job comes to for the business: the customer's total (total), the rebates the rebate
   * program pays the business, the sales tax, and the revenue (lib/proposals/rebates.ts). With
   * revenueUnread, only the customer's total.
   */
  money: JobMoney;
  /**
   * What the rebate program pays could not be read: the row keeps its ServiceMinder price and the
   * figures count what the customer pays, as before that was read; the page says so.
   */
  revenueUnread: boolean;
  /** The job's proposal's title or service, for the row. */
  title: string | null;
  /** No proposal on the job and the customer has accepted ones: the office chooses ("Choose the proposal"). */
  toChoose: boolean;
  /** A proposal on it, or which proposal a booking of it was booked from, is being read: never "no quote yet", never asks. */
  reading: boolean;
  /** The office said there is no proposal for this job. */
  none: boolean;
  /** Nothing counts on it because its proposals count on another job: that job and its first day (sold, never "no quote yet"). */
  countedOn: { jobId: string; day: string | null } | null;
  /** A proposal ServiceMinder says the job was booked from, that it refused to send (Koala asks again once a day). */
  refused: number | null;
  /** A proposal counted on the job whose lines ServiceMinder refused to send: the total is only the part Koala knows. */
  linesRefused: number | null;
  /** While no update reads ServiceMinder: a proposal named on the job that Koala never read (or its lines): "Total not known". */
  notRead: number | null;
  /**
   * An office choice on the job that ServiceMinder's own record overrules (its record wins: not counted
   * here): that proposal, and the job ServiceMinder booked from it and its first day (jobId null: that
   * install is no longer booked).
   */
  overruled: { proposal: number; jobId: string | null; day: string | null } | null;
}

/**
 * Each listed job's ServiceMinder sale (owner and office); an empty map when it cannot be read. When
 * only what the rebate program pays cannot be read, each job keeps its sale and price (revenueUnread).
 */
export async function loadJobsSold(db: Db, jobIds: readonly string[]): Promise<Map<string, JobSoldSummary>> {
  const out = new Map<string, JobSoldSummary>();
  try {
    for (let i = 0; i < jobIds.length; i += 200) {
      const ids = jobIds.slice(i, i + 200);
      const [res, rev] = await Promise.all([
        db.from('serviceminder_job_summary').select(SUMMARY_SELECT).in('job_id', ids),
        readJobRevenue(db, ids),
      ]);
      const rows = z.array(summaryRow).safeParse(res.data ?? []);
      if (res.error || !rows.success) continue;
      const money = z.array(revenueRow).safeParse(rev.data ?? []);
      const revenueUnread = !!rev.error || !money.success;
      const moneyOf = new Map((money.success && !rev.error ? money.data : []).map((m) => [m.job_id, m]));
      for (const r of rows.data) {
        out.set(r.job_id, {
          total: r.sold_total,
          money: revenueUnread ? moneyUnread(r.sold_total) : jobMoney(moneyOf.get(r.job_id), r.lines_refused ?? null),
          revenueUnread,
          title: r.title,
          toChoose: r.asks,
          reading: r.reading,
          none: !!r.no_proposal,
          countedOn: countedOnOf(r),
          refused: r.refused_proposal ?? null,
          linesRefused: r.lines_refused ?? null,
          notRead: r.not_read ?? null,
          overruled: overruledOf(r),
        });
      }
    }
  } catch {
    // The list shows the jobs without their ServiceMinder sale.
  }
  return out;
}

// ---------------------------------------------------------------------------
// Admin > Rebate programs: "Rebate lines from ServiceMinder"
// ---------------------------------------------------------------------------

export interface RebatePart {
  /**
   * What the choice is kept by: the part's name in small letters, single spaces. The part named "Sales"
   * is two rows: "sales: rebate" (its lines that say "rebate": bonus rebates) and "sales" (the others).
   */
  key: string;
  /** Its most usual spelling. */
  name: string;
  /** On how many proposals it takes money off (addsOnly: on how many change orders it adds money). */
  proposals: number;
  /**
   * No line takes money off under this part: it is listed because a change order adds money under it
   * and its name has "rebate" in it. Its choice says whether such a line takes a rebate back
   * ("program") or is a fee the business charges ("own").
   */
  addsOnly: boolean;
  /**
   * The rule's answer: a part with "rebate" in its name is paid by the program, and so is a Sales line
   * that says "rebate", unless the name or the words say it is a fee.
   */
  defaultPaidBy: PaidBy;
  /** The owner's saved choice, or null when the rule decides. */
  choice: PaidBy | null;
  /** What holds: the owner's choice, else the rule's answer. */
  paidBy: PaidBy;
}

/** Where a row stands: any part, then the bonus rebates under "Sales", then the other Sales lines. */
const salesLast = (key: string) => (key === 'sales' ? 2 : key === 'sales: rebate' ? 1 : 0);
const paidBy = z.enum(['program', 'own']);
const rebatePartRow = z.object({
  part_key: z.string().min(1),
  name: text,
  proposals: z.coerce.number().int(),
  default_paid_by: paidBy,
  choice: paidBy.nullable().optional(),
  paid_by: paidBy,
  adds_only: z.boolean().nullable().optional(),
});

/**
 * Each rebate or discount part Koala has seen on a ServiceMinder line that takes money off, and each
 * part with "rebate" in its name that a change order adds money under (the database function
 * serviceminder_rebate_parts; the owner and the office), by name with the part named "Sales" last (its bonus rebates, then its other lines),
 * and who pays the rebates. A read that fails is said, never shown as an empty list, and the two
 * reads are kept apart: error is why the list did not load; payerError is why the saved name could
 * not be read (null: it was read, or none is saved yet). With a payerError the name here is only the
 * fallback, and the page must not offer it to save (it would replace the name the owner typed).
 */
export async function loadRebateParts(db: Db): Promise<{ payer: string; payerError: string | null; parts: RebatePart[]; error: string | null }> {
  const name = await loadRebateName(db);
  const payer = name.payer;
  const payerError = name.error;
  try {
    const r = await db.rpc('serviceminder_rebate_parts');
    if (r.error) return { payer, payerError, parts: [], error: r.error.message };
    const rows = z.array(rebatePartRow).safeParse(r.data ?? []);
    if (!rows.success) return { payer, payerError, parts: [], error: 'Unexpected rebate data from the server.' };
    const parts = rows.data
      .map((x) => ({
        key: x.part_key,
        name: x.name ?? x.part_key,
        proposals: x.proposals,
        addsOnly: x.adds_only === true,
        defaultPaidBy: x.default_paid_by,
        choice: x.choice ?? null,
        paidBy: x.paid_by,
      }))
      .sort((a, b) => salesLast(a.key) - salesLast(b.key) || a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
    return { payer, payerError, parts, error: null };
  } catch (e) {
    return { payer, payerError, parts: [], error: e instanceof Error ? e.message : String(e) };
  }
}

// ---------------------------------------------------------------------------
// The Estimates page: "From ServiceMinder"
// ---------------------------------------------------------------------------

export interface EstimateProposal extends ProposalView {
  /** The booked job it is on (owner and office), if any. */
  jobId: string | null;
}

export interface EstimateProposals {
  items: EstimateProposal[];
  /** How many open or accepted proposals there are in all. */
  total: number;
  /** An automatic update will read ServiceMinder: a total not read yet is "being read" (else "not known"). */
  updating: boolean;
  error: string | null;
}

/**
 * The open and accepted proposals ServiceMinder still has (not gone), newest first (owner and office:
 * every one; an estimator: their visits' customers').
 */
export async function loadEstimateProposals(db: Db, limit = 50): Promise<EstimateProposals> {
  try {
    const [res, updates] = await Promise.all([
      db
        .from('serviceminder_proposals')
        .select(PROPOSAL_SELECT.replace(/, lines:[^)]*\)/, ''), { count: 'exact' })
        .or('is_open.is.true,accepted_on.not.is.null')
        .is('gone_at', null)
        .order('proposal_date', { ascending: false, nullsFirst: false })
        .order('id', { ascending: false })
        .limit(limit),
      loadUpdatesRead(db),
    ]);
    const updating = updates.updating;
    if (res.error) return { items: [], total: 0, updating, error: res.error.message };
    const rows = z.array(proposalRow).safeParse(res.data);
    if (!rows.success) return { items: [], total: 0, updating, error: 'Unexpected proposal data from the server.' };
    const views = rows.data.map(toView);
    const jobs = new Map<number, string>();
    if (views.length) {
      // The job it is on (ServiceMinder's record or the office's choice): the one it is counted on first,
      // never an office choice ServiceMinder's record overrules.
      const on = await db
        .from('serviceminder_job_listed')
        .select('job_id, proposal_id, in_total, overruled_on, overruled')
        .in(
          'proposal_id',
          views.map((v) => v.id),
        )
        .in('via', ['root', 'office']);
      const parsed = z
        .array(
          z.object({ job_id: z.guid(), proposal_id: bigId, in_total: z.boolean(), overruled_on: z.guid().nullable().optional(), overruled: z.boolean().nullable().optional() }),
        )
        .safeParse(on.data ?? []);
      if (!on.error && parsed.success) {
        for (const r of [...parsed.data].filter((x) => !(x.overruled ?? x.overruled_on != null)).sort((a, b) => Number(b.in_total) - Number(a.in_total))) {
          if (!jobs.has(r.proposal_id)) jobs.set(r.proposal_id, r.job_id);
        }
      }
    }
    return { items: views.map((v) => ({ ...v, jobId: jobs.get(v.id) ?? null })), total: Math.max(res.count ?? views.length, views.length), updating, error: null };
  } catch (e) {
    return { items: [], total: 0, updating: false, error: e instanceof Error ? e.message : String(e) };
  }
}

// ---------------------------------------------------------------------------
// The Schedule page's status line
// ---------------------------------------------------------------------------

export async function loadProposalStatus(db: Db): Promise<ProposalStatus | null> {
  try {
    const r = await db.from('serviceminder_proposal_sync').select(PROPOSAL_SYNC_COLUMNS).eq('source', 'serviceminder').maybeSingle();
    return r.error ? null : parseProposalStatus(r.data);
  } catch {
    return null;
  }
}

import 'server-only';
// Reads of the proposals from ServiceMinder for the pages, through the signed-in user's client (RLS:
// owner and office everything; an estimator the proposals of their own visits' customers, never a
// link or a job; a crew nothing), parsed at the boundary (numbers may come as strings, an embedded
// one-to-one row as an object or a one-item array). A read that fails is said, never thrown.
import { z } from 'zod';
import type { createClient } from '@/lib/supabase/server';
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

/** The ServiceMinder customer of a booking ("serviceminder:506" -> "506"); null for another source. */
export function serviceMinderContact(contactKey: string | null): string | null {
  if (!contactKey) return null;
  const i = contactKey.indexOf(':');
  return i > 0 && contactKey.slice(0, i) === 'serviceminder' ? contactKey.slice(i + 1).trim() || null : null;
}

// ---------------------------------------------------------------------------
// A job's page
// ---------------------------------------------------------------------------

export type SoldRole = 'sold' | 'change_order' | 'bundled';

export interface SoldEntry extends ProposalView {
  role: SoldRole;
  /** Counted in the sold price (a change order or a bundled proposal not accepted yet is not). */
  inTotal: boolean;
  /**
   * A bundled proposal or a change order that goes with sold proposals of two jobs: listed on both,
   * counted on neither until the owner or the office puts it on one.
   */
  shared: boolean;
  /** Who said it was sold on this job: Koala's own rule, or the owner or the office. */
  setBy: 'koala' | 'office' | null;
}

export interface JobSold {
  /** The job's sold proposals: each linked one, then its bundled ones and change orders. */
  sold: SoldEntry[];
  /** Accepted proposals that could each be this job's: the owner or the office chooses. */
  possible: ProposalView[];
  /** The customer's other proposals (any status), for Use for this job. */
  others: ProposalView[];
  /** The proposals the owner or the office said are not this job's. */
  notThisJob: number[];
  /**
   * Of the customer's other proposals (and of this job's shared ones), those sold on another job (as
   * its proposal, bundled with it or a change order of it): that job and its first day. A proposal is
   * sold on one job only: putting one of these on this job moves it, and asks first.
   */
  elsewhere: Record<number, { jobId: string; day: string | null }>;
  /** What was sold, all told: null when a proposal in it has no total yet (its lines are being read), or none is sold. */
  soldTotal: number | null;
  /**
   * Two installs ServiceMinder booked close together made one job (jobs.merged_job_ids): a proposal
   * the office puts on it says which install it is for (serviceminder_job_choice p_booking).
   */
  madeOfTwo: boolean;
  error: string | null;
}

const linkRow = z.object({ proposal_id: bigId, state: z.enum(['sold', 'possible', 'not_this_job']), set_by: z.enum(['koala', 'office']) });
const soldRow = z.object({ proposal_id: bigId, root_id: bigId, role: z.enum(['sold', 'change_order', 'bundled']), in_total: z.boolean(), shared: z.boolean().nullable().optional() });

/** The proposals of a booked job, for its page (owner and office). */
export async function loadJobSold(db: Db, jobId: string, contacts: readonly string[]): Promise<JobSold> {
  const empty: JobSold = { sold: [], possible: [], others: [], notThisJob: [], elsewhere: {}, soldTotal: null, madeOfTwo: false, error: null };
  try {
    const [links, sold, job] = await Promise.all([
      db.from('serviceminder_job_proposals').select('proposal_id, state, set_by').eq('job_id', jobId),
      db.from('serviceminder_job_sold').select('proposal_id, root_id, role, in_total, shared').eq('job_id', jobId),
      db.from('jobs').select('merged_job_ids').eq('id', jobId).maybeSingle(),
    ]);
    const merged = z.object({ merged_job_ids: z.array(z.string()).nullable().optional() }).safeParse(job.data ?? {});
    const madeOfTwo = !job.error && merged.success && (merged.data.merged_job_ids?.length ?? 0) > 0;
    if (links.error) return { ...empty, error: links.error.message };
    if (sold.error) return { ...empty, error: sold.error.message };
    const l = z.array(linkRow).safeParse(links.data);
    const s = z.array(soldRow).safeParse(sold.data);
    if (!l.success || !s.success) return { ...empty, error: 'Unexpected proposal data from the server.' };
    const ids = [...new Set([...l.data.map((x) => x.proposal_id), ...s.data.map((x) => x.proposal_id)])];
    const reads = [
      ids.length ? db.from('serviceminder_proposals').select(PROPOSAL_SELECT).in('id', ids) : null,
      contacts.length ? db.from('serviceminder_proposals').select(PROPOSAL_SELECT).in('contact_id', [...contacts]).limit(100) : null,
    ];
    const got = await Promise.all(reads.map((q) => q ?? Promise.resolve({ data: [], error: null })));
    const bad = got.find((g) => g.error);
    if (bad?.error) return { ...empty, error: bad.error.message };
    const rows = z.array(proposalRow).safeParse(got.flatMap((g) => (g.data ?? []) as unknown[]));
    if (!rows.success) return { ...empty, error: 'Unexpected proposal data from the server.' };
    const byId = new Map(rows.data.map((r) => [r.id, toView(r)]));
    const setBy = new Map(l.data.filter((x) => x.state === 'sold').map((x) => [x.proposal_id, x.set_by]));
    const order: Record<SoldRole, number> = { sold: 0, bundled: 1, change_order: 2 };
    const rootOf = new Map(s.data.map((x) => [x.proposal_id, x.root_id]));
    const soldEntries: SoldEntry[] = s.data
      .flatMap((x) => {
        const p = byId.get(x.proposal_id);
        return p ? [{ ...p, role: x.role, inTotal: x.in_total, shared: x.shared === true, setBy: setBy.get(x.root_id) ?? null }] : [];
      })
      .sort((a, b) => (rootOf.get(a.id) ?? 0) - (rootOf.get(b.id) ?? 0) || order[a.role] - order[b.role] || a.id - b.id);
    const inSold = new Set(soldEntries.map((e) => e.id));
    const possibleIds = new Set(l.data.filter((x) => x.state === 'possible').map((x) => x.proposal_id));
    const counted = soldEntries.filter((e) => e.inTotal);
    const soldTotal = counted.length && counted.every((e) => e.total !== null) ? Math.round(counted.reduce((sum, e) => sum + e.total! * 100, 0)) / 100 : null;
    const newest = (a: ProposalView, b: ProposalView) => (b.acceptedOn ?? b.proposalDate ?? '').localeCompare(a.acceptedOn ?? a.proposalDate ?? '') || b.id - a.id;
    const others = [...byId.values()].filter((p) => !inSold.has(p.id) && !possibleIds.has(p.id)).sort(newest);
    return {
      sold: soldEntries,
      possible: [...byId.values()].filter((p) => possibleIds.has(p.id)).sort(newest),
      others,
      notThisJob: l.data.filter((x) => x.state === 'not_this_job').map((x) => x.proposal_id),
      elsewhere: await soldElsewhere(db, jobId, [...others, ...[...byId.values()].filter((p) => possibleIds.has(p.id)), ...soldEntries.filter((e) => e.shared)].map((p) => p.id)),
      soldTotal,
      madeOfTwo,
      error: null,
    };
  } catch (e) {
    return { ...empty, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Which of these proposals are sold on another job than this one, and that job's first day (none when it cannot be read). */
async function soldElsewhere(db: Db, jobId: string, ids: readonly number[]): Promise<JobSold['elsewhere']> {
  const out: JobSold['elsewhere'] = {};
  if (!ids.length) return out;
  const sold = await db.from('serviceminder_job_sold').select('job_id, proposal_id').in('proposal_id', [...ids]).neq('job_id', jobId);
  const rows = z.array(z.object({ job_id: z.guid(), proposal_id: bigId })).safeParse(sold.data ?? []);
  if (sold.error || !rows.success || !rows.data.length) return out;
  const jobs = await db.from('jobs').select('id, scheduled_start').in('id', [...new Set(rows.data.map((r) => r.job_id))]);
  const days = z.array(z.object({ id: z.guid(), scheduled_start: text })).safeParse(jobs.data ?? []);
  const dayOf = new Map(!jobs.error && days.success ? days.data.map((j) => [j.id, j.scheduled_start]) : []);
  for (const r of rows.data) if (!out[r.proposal_id]) out[r.proposal_id] = { jobId: r.job_id, day: dayOf.get(r.job_id) ?? null };
  return out;
}

// ---------------------------------------------------------------------------
// The Jobs list
// ---------------------------------------------------------------------------

export interface JobSoldSummary {
  /** What was sold, all told (null while a proposal's lines are being read). */
  total: number | null;
  /** The linked proposal's title or service, for the row. */
  title: string | null;
  /**
   * Koala could not tell which accepted proposal was sold: the owner or the office chooses. Also on a
   * job made of two whose other install has a sale.
   */
  toChoose: boolean;
  /** Sold, and its total is being read (a proposal's lines not read yet): never "no quote yet". */
  reading: boolean;
}

const listSoldRow = z.object({ job_id: z.guid(), in_total: z.boolean(), role: z.enum(['sold', 'change_order', 'bundled']), total: money, title: text, service_name: text });

/** Each listed job's ServiceMinder sale (owner and office); an empty map when it cannot be read. */
export async function loadJobsSold(db: Db, jobIds: readonly string[]): Promise<Map<string, JobSoldSummary>> {
  const out = new Map<string, JobSoldSummary>();
  try {
    for (let i = 0; i < jobIds.length; i += 200) {
      const ids = jobIds.slice(i, i + 200);
      const [sold, possible] = await Promise.all([
        db.from('serviceminder_job_sold').select('job_id, in_total, role, total, title, service_name').in('job_id', ids),
        db.from('serviceminder_job_proposals').select('job_id').eq('state', 'possible').in('job_id', ids),
      ]);
      const s = z.array(listSoldRow).safeParse(sold.data ?? []);
      const p = z.array(z.object({ job_id: z.guid() })).safeParse(possible.data ?? []);
      if (sold.error || !s.success) continue;
      const byJob = new Map<string, Array<z.infer<typeof listSoldRow>>>();
      for (const r of s.data) byJob.set(r.job_id, [...(byJob.get(r.job_id) ?? []), r]);
      for (const [job, rows] of byJob) {
        const counted = rows.filter((r) => r.in_total);
        const total = counted.length && counted.every((r) => r.total !== null) ? Math.round(counted.reduce((sum, r) => sum + r.total! * 100, 0)) / 100 : null;
        const root = rows.find((r) => r.role === 'sold');
        out.set(job, { total, title: root?.title ?? root?.service_name ?? null, toChoose: false, reading: counted.length > 0 && total === null });
      }
      if (!possible.error && p.success) for (const r of p.data) out.set(r.job_id, { ...(out.get(r.job_id) ?? { total: null, title: null, reading: false }), toChoose: true });
    }
  } catch {
    // The list shows the jobs without their ServiceMinder sale.
  }
  return out;
}

// ---------------------------------------------------------------------------
// The Estimates page: "From ServiceMinder"
// ---------------------------------------------------------------------------

export interface EstimateProposal extends ProposalView {
  /** The booked job it was sold on (owner and office), if any. */
  jobId: string | null;
}

export interface EstimateProposals {
  items: EstimateProposal[];
  /** How many open or accepted proposals there are in all. */
  total: number;
  error: string | null;
}

/**
 * The open and accepted proposals ServiceMinder still has (not gone), newest first (owner and office:
 * every one; an estimator: their visits' customers').
 */
export async function loadEstimateProposals(db: Db, limit = 50): Promise<EstimateProposals> {
  try {
    const res = await db
      .from('serviceminder_proposals')
      .select(PROPOSAL_SELECT.replace(/, lines:[^)]*\)/, ''), { count: 'exact' })
      .or('is_open.is.true,accepted_on.not.is.null')
      .is('gone_at', null)
      .order('proposal_date', { ascending: false, nullsFirst: false })
      .order('id', { ascending: false })
      .limit(limit);
    if (res.error) return { items: [], total: 0, error: res.error.message };
    const rows = z.array(proposalRow).safeParse(res.data);
    if (!rows.success) return { items: [], total: 0, error: 'Unexpected proposal data from the server.' };
    const views = rows.data.map(toView);
    const jobs = new Map<number, string>();
    if (views.length) {
      const sold = await db
        .from('serviceminder_job_sold')
        .select('job_id, proposal_id')
        .in(
          'proposal_id',
          views.map((v) => v.id),
        );
      const parsed = z.array(z.object({ job_id: z.guid(), proposal_id: bigId })).safeParse(sold.data ?? []);
      if (!sold.error && parsed.success) for (const r of parsed.data) if (!jobs.has(r.proposal_id)) jobs.set(r.proposal_id, r.job_id);
    }
    return { items: views.map((v) => ({ ...v, jobId: jobs.get(v.id) ?? null })), total: Math.max(res.count ?? views.length, views.length), error: null };
  } catch (e) {
    return { items: [], total: 0, error: e instanceof Error ? e.message : String(e) };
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

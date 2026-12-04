import 'server-only';
// Reads for the office jobs pages, through the signed-in user's client (staff RLS), parsed at
// the boundary: numeric columns may arrive as strings, embedded to-one relations as an object or
// a one-item array. A job booked in ServiceMinder may have no quote and no estimate yet: its
// customer and address then come from its booking (lib/jobs/booked.ts). When installs are scheduled
// in ServiceMinder, a signed quote waits for its booked job (lib/jobs/waiting.ts).
import { z } from 'zod';
import { PRODUCTS } from '@/lib/pricing';
import { BOOKING_FLAGS, CREW_VIEW_COLUMNS, crewViewRowSchema, groupViewRows, PRODUCT_UNITS, type BookingFlag, type CrewJob } from '@/lib/jobs/crew';
import { CREW_BOOKED_VIEW_COLUMNS, crewBookedViewRowSchema, withBookedJobs } from '@/lib/jobs/crewBooked';
import { BOOKINGS_EMBED, bookingAddress, bookingCustomerName, followsBooking, jobBookingsSchema, shownBooking, sortBookings, type JobBooking } from '@/lib/jobs/booked';
import { contactKey, possibleQuotes, type OpenBookedJob, type PossibleMatch, type WaitingQuote } from '@/lib/jobs/waiting';
import { recentCutoffIso } from '@/lib/jobs/dates';
import { parseAlwaysBring } from '@/lib/jobs/loadList';
import type { OfficeActual } from '@/lib/jobs/office';
import { fetchRows, isHistoryGroup, officeListQueries, uniqueById, type HistoryGroup, type ListQuery } from '@/lib/jobs/officeList';
import { JOB_STATUSES } from '@/lib/jobs/status';
import { readSources, type RoofSource } from '@/lib/roof/sources';
import type { createClient } from '@/lib/supabase/server';

type Db = Awaited<ReturnType<typeof createClient>>;

const one = <T extends z.ZodType>(schema: T) => z.preprocess((v) => (Array.isArray(v) ? (v[0] ?? null) : v), schema.nullable().optional());
const numOrNull = z
  .union([z.number(), z.string(), z.null()])
  .optional()
  .transform((v) => (v === null || v === undefined || (typeof v === 'string' && v.trim() === '') ? null : Number(v)))
  .pipe(z.number().finite().nullable());
const name = one(z.object({ full_name: z.string() }));
const customer = one(z.object({ first_name: z.string(), last_name: z.string(), phone: z.string().nullable().optional(), email: z.string().nullable().optional() }));
const property = one(z.object({ street: z.string(), city: z.string(), zip: z.string() }));

const customerName = (c: z.infer<typeof customer>) => (c ? `${c.first_name} ${c.last_name}`.trim() : '—');
const addressOf = (p: z.infer<typeof property>) => (p ? `${p.street}, ${p.city} ${p.zip}` : '—');
const bookingFlag = z
  .enum(BOOKING_FLAGS)
  .nullable()
  .optional()
  .transform((v) => v ?? null);

/** Who and where: the Koala estimate's customer and property, else the booking's. */
function whoAndWhere(est: { customer?: z.infer<typeof customer>; property?: z.infer<typeof property> } | null | undefined, bookings: readonly JobBooking[]) {
  if (est) return { customer: customerName(est.customer), address: addressOf(est.property) };
  const b = shownBooking(bookings);
  return { customer: bookingCustomerName(b), address: (b && bookingAddress(b)) ?? 'No address on the booking' };
}

// ---------------------------------------------------------------------------
// List
// ---------------------------------------------------------------------------

const listRow = z.object({
  id: z.guid(),
  status: z.enum(JOB_STATUSES),
  scheduled_start: z.string().nullable(),
  scheduled_days: numOrNull,
  completed_at: z.string().nullable(),
  revenue: numOrNull,
  crew: one(z.object({ name: z.string() })),
  quote: one(z.object({ signed_tier: z.string().nullable(), signed_price: numOrNull, doc_options: z.unknown().optional() })),
  estimate: one(z.object({ customer, property })),
  actuals: z.array(z.object({ verified_at: z.string().nullable() })).nullable().optional(),
  booking_flag: bookingFlag,
  bookings: jobBookingsSchema,
});

export interface JobListItem {
  id: string;
  status: (typeof JOB_STATUSES)[number];
  customer: string;
  address: string;
  crew: string | null;
  scheduledStart: string | null;
  scheduledDays: number | null;
  completedAt: string | null;
  signedTier: string | null;
  signedPrice: number | null;
  docOptions: unknown;
  actualsCount: number;
  verifiedCount: number;
  /** Booked in ServiceMinder: has at least one booking. */
  booked: boolean;
  /** No quote signed in Koala yet (a booked install): no signed option, no price. */
  noQuote: boolean;
  /** The service of the booking the job shows, when it has one. */
  service: string | null;
  bookingFlag: BookingFlag | null;
}

/** The list's select; officeListQueries adds embeds to filter on. */
const LIST_SELECT = `id, status, scheduled_start, scheduled_days, completed_at, revenue, booking_flag,
   crew:crews(name),
   quote:quotes(signed_tier, signed_price, doc_options:snapshot->document->options),
   estimate:estimates(customer:customers(first_name, last_name), property:properties(street, city, zip)),
   actuals:job_actuals(verified_at),
   ${BOOKINGS_EMBED}`;

export interface JobList {
  jobs: JobListItem[];
  /** History groups cut to their most recent jobs: how many are shown and how many exist. */
  partial: Partial<Record<HistoryGroup, { shown: number; total: number }>>;
  error: string | null;
}

/**
 * Every open job and every completed job awaiting verification, and the latest verified and
 * cancelled jobs (all of `showAll`). One query per group (lib/jobs/officeList.ts); a group that
 * fails to load is reported in `error` and the others are still returned.
 */
export async function loadJobList(db: Db, showAll: HistoryGroup | null = null): Promise<JobList> {
  const queries = officeListQueries(showAll);
  const results = await Promise.all(queries.map((q) => loadListQuery(db, q)));
  const errors = new Set<string>();
  const lists: JobListItem[][] = [];
  const partial: JobList['partial'] = {};
  for (const [i, q] of queries.entries()) {
    const r = results[i]!;
    if ('error' in r) {
      errors.add(r.error);
      continue;
    }
    const parsed = z.array(listRow).safeParse(r.rows);
    if (!parsed.success) {
      errors.add(`Unexpected data from the server (${parsed.error.issues[0]?.message ?? 'parse error'}).`);
      continue;
    }
    lists.push(parsed.data.map(toListItem));
    if (q.limit !== null && isHistoryGroup(q.name) && r.total > parsed.data.length) partial[q.name] = { shown: parsed.data.length, total: r.total };
  }
  return { jobs: uniqueById(lists), partial, error: errors.size ? [...errors].join(' ') : null };
}

async function loadListQuery(db: Db, q: ListQuery): Promise<{ rows: unknown[]; total: number } | { error: string }> {
  try {
    return await fetchRows((from, to) => buildListQuery(db, q).range(from, to), q.limit);
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

/** A list query as a PostgREST query on jobs (staff RLS through the user's client). */
function buildListQuery(db: Db, q: ListQuery) {
  let query = db.from('jobs').select([LIST_SELECT, ...q.embeds].join(', '), { count: 'exact' });
  for (const f of q.filters) {
    if (f.op === 'eq') query = query.eq(f.column, f.value);
    else if (f.op === 'in') query = query.in(f.column, f.values);
    else if (f.op === 'unverifiedRows') query = query.is('unverified.verified_at', null);
    else if (f.op === 'isNull') query = query.is(f.embed, null);
    else query = query.not(f.embed, 'is', null);
  }
  for (const o of q.order) query = query.order(o.column, { ascending: o.ascending, nullsFirst: o.nullsFirst });
  return query;
}

export function toListItem(r: z.infer<typeof listRow>): JobListItem {
  const who = whoAndWhere(r.estimate, r.bookings);
  return {
    id: r.id,
    status: r.status,
    customer: who.customer,
    address: who.address,
    crew: r.crew?.name ?? null,
    scheduledStart: r.scheduled_start,
    scheduledDays: r.scheduled_days,
    completedAt: r.completed_at,
    signedTier: r.quote?.signed_tier ?? null,
    signedPrice: r.quote?.signed_price ?? r.revenue,
    docOptions: r.quote?.doc_options ?? null,
    actualsCount: r.actuals?.length ?? 0,
    verifiedCount: (r.actuals ?? []).filter((a) => a.verified_at !== null).length,
    booked: r.bookings.length > 0,
    noQuote: !r.quote,
    service: shownBooking(r.bookings)?.service || null,
    bookingFlag: r.booking_flag,
  };
}

/** A jobs row as the list's select returns it -> the list's item (exported for its tests). */
export const listRowSchema = listRow;

// ---------------------------------------------------------------------------
// Detail
// ---------------------------------------------------------------------------

const detailRow = z.object({
  id: z.guid(),
  status: z.enum(JOB_STATUSES),
  scheduled_start: z.string().nullable(),
  scheduled_days: numOrNull,
  started_at: z.string().nullable(),
  completed_at: z.string().nullable(),
  revenue: numOrNull,
  crew_id: z.guid().nullable(),
  crew_notes: z.string().nullable().optional(),
  booking_flag: bookingFlag,
  cancelled_by_booking: z.boolean().nullable().optional(),
  bookings: jobBookingsSchema,
  quote: one(
    z.object({
      id: z.guid(),
      version: z.coerce.number(),
      signed_tier: z.string().nullable(),
      signed_price: numOrNull,
      signed_at: z.string().nullable(),
      snapshot: z.unknown(),
    }),
  ),
  estimate: one(
    z.object({
      id: z.guid(),
      drive_minutes_est: numOrNull,
      crew_notes: z.string().nullable().optional(),
      roof_sources: z.unknown().optional(),
      estimator: name,
      customer,
      property,
      areas: z
        .array(z.object({ id: z.guid(), name: z.string(), job_type: z.string(), sqft: numOrNull, sort_order: numOrNull }))
        .nullable()
        .optional(),
    }),
  ),
});

const actualRow = z.object({
  id: z.guid(),
  area_id: z.guid().nullable(),
  product: z.enum(PRODUCTS).nullable(),
  actual_material_qty: numOrNull,
  actual_material_unit: z.enum(PRODUCT_UNITS).nullable(),
  actual_hours: numOrNull,
  actual_crew_size: numOrNull,
  actual_drive_minutes: numOrNull,
  actual_days: numOrNull,
  actual_material_cost: numOrNull,
  actual_labor_cost: numOrNull,
  actual_other_cost: numOrNull,
  notes: z.string().nullable(),
  entered_at: z.string().nullable(),
  verified_at: z.string().nullable(),
  exclude_from_learning: z.boolean(),
  exclude_reason: z.string().nullable(),
  entered: name,
  verifier: name,
});

export interface JobDetail {
  id: string;
  status: (typeof JOB_STATUSES)[number];
  scheduledStart: string | null;
  scheduledDays: number | null;
  startedAt: string | null;
  completedAt: string | null;
  revenue: number | null;
  crewId: string | null;
  /** The office's notes for the crew (jobs.crew_notes). */
  crewNotes: string | null;
  /** The estimator's notes for the crew, on the estimate (client_doc crewNotes): read-only here. */
  estimatorCrewNotes: string | null;
  quote: { id: string; version: number; signedTier: string | null; signedPrice: number | null; signedAt: string | null; snapshot: unknown } | null;
  estimateId: string | null;
  driveMinutesEst: number | null;
  estimator: string | null;
  customer: { name: string; phone: string | null; email: string | null };
  address: string;
  /** `source`: where a satellite number came from (client_doc roofSources, lib/roof/sources), or null. */
  areas: Array<{ id: string; name: string; jobType: string; sqft: number | null; source: RoofSource | null }>;
  actuals: OfficeActual[];
  /** The ServiceMinder bookings the job is made of, earliest first. */
  bookings: JobBooking[];
  bookingFlag: BookingFlag | null;
  /** Cancelled because its booking left ServiceMinder (it reopens if the booking comes back). */
  cancelledByBooking: boolean;
  /** The booking's phone, email, address and ServiceMinder customer: the quotes it may be for. */
  bookedAs: Pick<OpenBookedJob, 'match' | 'contacts'>;
}

export async function loadJob(db: Db, id: string): Promise<{ job: JobDetail | null; error: string | null }> {
  const [jobRes, actualsRes] = await Promise.all([
    db
      .from('jobs')
      .select(
        `id, status, scheduled_start, scheduled_days, started_at, completed_at, revenue, crew_id, crew_notes, booking_flag, cancelled_by_booking,
         ${BOOKINGS_EMBED},
         quote:quotes(id, version, signed_tier, signed_price, signed_at, snapshot),
         estimate:estimates(id, drive_minutes_est, crew_notes:client_doc->>crewNotes, roof_sources:client_doc->roofSources,
           estimator:profiles!estimates_estimator_id_fkey(full_name),
           customer:customers(first_name, last_name, phone, email),
           property:properties(street, city, zip),
           areas:estimate_areas(id, name, job_type, sqft, sort_order))`,
      )
      .eq('id', id)
      .maybeSingle(),
    db
      .from('job_actuals')
      .select(
        `id, area_id, product, actual_material_qty, actual_material_unit, actual_hours, actual_crew_size, actual_drive_minutes,
         actual_days, actual_material_cost, actual_labor_cost, actual_other_cost, notes, entered_at, verified_at,
         exclude_from_learning, exclude_reason,
         entered:profiles!job_actuals_entered_by_fkey(full_name),
         verifier:profiles!job_actuals_verified_by_fkey(full_name)`,
      )
      .eq('job_id', id)
      .order('entered_at'),
  ]);
  if (jobRes.error) return { job: null, error: jobRes.error.message };
  if (!jobRes.data) return { job: null, error: null };
  if (actualsRes.error) return { job: null, error: actualsRes.error.message };
  const j = detailRow.safeParse(jobRes.data);
  const a = z.array(actualRow).safeParse(actualsRes.data);
  if (!j.success || !a.success) {
    const issue = (j.success ? null : j.error.issues[0]) ?? (a.success ? null : a.error.issues[0]);
    return { job: null, error: `Unexpected data from the server (${issue?.path.join('.') ?? ''}: ${issue?.message ?? 'parse error'}).` };
  }
  const r = j.data;
  const est = r.estimate;
  const sources = readSources(est?.roof_sources);
  const who = whoAndWhere(est, r.bookings);
  const shown = est ? null : shownBooking(r.bookings);
  return {
    error: null,
    job: {
      id: r.id,
      status: r.status,
      scheduledStart: r.scheduled_start,
      scheduledDays: r.scheduled_days,
      startedAt: r.started_at,
      completedAt: r.completed_at,
      revenue: r.revenue,
      crewId: r.crew_id,
      crewNotes: r.crew_notes?.trim() || null,
      estimatorCrewNotes: est?.crew_notes?.trim() || null,
      quote: r.quote
        ? { id: r.quote.id, version: r.quote.version, signedTier: r.quote.signed_tier, signedPrice: r.quote.signed_price, signedAt: r.quote.signed_at, snapshot: r.quote.snapshot }
        : null,
      estimateId: est?.id ?? null,
      driveMinutesEst: est?.drive_minutes_est ?? null,
      estimator: est?.estimator?.full_name ?? null,
      customer: est
        ? { name: who.customer, phone: est.customer?.phone ?? null, email: est.customer?.email ?? null }
        : { name: who.customer, phone: shown?.customer.phone ?? null, email: shown?.customer.email ?? null },
      address: who.address,
      areas: [...(est?.areas ?? [])]
        .sort((x, y) => (x.sort_order ?? 0) - (y.sort_order ?? 0))
        .map((x) => ({ id: x.id, name: x.name, jobType: x.job_type, sqft: x.sqft, source: sources[x.id] ?? null })),
      actuals: a.data.map((x) => ({
        id: x.id,
        areaId: x.area_id,
        product: x.product,
        materialQty: x.actual_material_qty,
        materialUnit: x.actual_material_unit,
        hours: x.actual_hours,
        crewSize: x.actual_crew_size,
        driveMinutes: x.actual_drive_minutes,
        days: x.actual_days,
        materialCost: x.actual_material_cost,
        laborCost: x.actual_labor_cost,
        otherCost: x.actual_other_cost,
        notes: x.notes,
        enteredBy: x.entered?.full_name ?? null,
        enteredAt: x.entered_at,
        verifiedBy: x.verifier?.full_name ?? null,
        verifiedAt: x.verified_at,
        excluded: x.exclude_from_learning,
        excludeReason: x.exclude_reason,
      })),
      bookings: sortBookings(r.bookings),
      bookingFlag: r.booking_flag,
      cancelledByBooking: r.cancelled_by_booking === true,
      bookedAs: bookedAs(r.bookings),
    },
  };
}

export async function loadCrews(db: Db): Promise<Array<{ id: string; name: string; active: boolean }>> {
  const res = await db.from('crews').select('id, name, active').order('name');
  const parsed = z.array(z.object({ id: z.guid(), name: z.string(), active: z.boolean() })).safeParse(res.data ?? []);
  return parsed.success ? parsed.data : [];
}

/**
 * What the crew's phone has for this job (crew_job_view and crew_booked_job_view, the same rows the
 * crew app reads: the signed scope's quantities and words, a booking's parts, and the notes,
 * without prices), and the owner's always-bring list, for "What the crew loads" on the office job
 * page.
 */
export async function loadCrewCopy(db: Db, id: string): Promise<{ job: Omit<CrewJob, 'actuals' | 'verified'> | null; alwaysBring: string[]; error: string | null }> {
  const [view, bookedView, setting] = await Promise.all([
    db.from('crew_job_view').select(CREW_VIEW_COLUMNS).eq('job_id', id).order('area_sort'),
    db.from('crew_booked_job_view').select(CREW_BOOKED_VIEW_COLUMNS).eq('job_id', id),
    db.from('app_settings').select('value').eq('key', 'load_list').maybeSingle(),
  ]);
  const alwaysBring = setting.error ? [] : parseAlwaysBring(setting.data?.value ?? null);
  if (view.error) return { job: null, alwaysBring, error: view.error.message };
  if (bookedView.error) return { job: null, alwaysBring, error: bookedView.error.message };
  const rows = z.array(crewViewRowSchema).safeParse(view.data);
  const booked = z.array(crewBookedViewRowSchema).safeParse(bookedView.data);
  if (!rows.success || !booked.success) return { job: null, alwaysBring, error: 'Unexpected scope data from the server.' };
  return { job: withBookedJobs(groupViewRows(rows.data), booked.data)[0] ?? null, alwaysBring, error: null };
}

/** A booked job's booking as the suggestions read it: the shown booking's phone, email and house, and every booking's ServiceMinder customer. */
function bookedAs(bookings: readonly JobBooking[]): Pick<OpenBookedJob, 'match' | 'contacts'> {
  const b = shownBooking(bookings);
  return {
    match: { phone: b?.customer.phone ?? null, email: b?.customer.email ?? null, street: b?.address.street ?? null, street2: b?.address.street2 ?? null, zip: b?.address.zip ?? null },
    contacts: [...new Set(bookings.flatMap((x) => (x.contact ? [x.contact] : [])))],
  };
}

// ---------------------------------------------------------------------------
// Signed, waiting for a booking (installs scheduled in ServiceMinder)
// ---------------------------------------------------------------------------

/** True when installs are scheduled in ServiceMinder (app_settings schedule.source): signing makes no job. */
export async function loadFollowsServiceMinder(db: Db): Promise<boolean> {
  const res = await db.from('app_settings').select('value').eq('key', 'schedule.source').maybeSingle();
  return !res.error && (res.data as { value?: unknown } | null)?.value === 'serviceminder';
}

const waitingRow = z.object({
  id: z.guid(),
  version: z.coerce.number(),
  estimate_id: z.guid(),
  signed_at: z.string().nullable(),
  signed_price: numOrNull,
  signed_tier: z.string().nullable(),
  estimate: one(
    z.object({
      customer,
      property,
      visits: z
        .array(z.object({ source: z.string(), external_contact_id: z.string().nullable().optional(), kind: z.string() }))
        .nullable()
        .optional(),
    }),
  ),
  job: one(
    z.object({
      id: z.guid(),
      status: z.enum(JOB_STATUSES),
      cancelled_by_booking: z.boolean().nullable().optional(),
      started_at: z.string().nullable().optional(),
      bookings: z
        .array(z.object({ appointment_id: z.guid(), appointment: one(z.object({ kind: z.string(), status: z.string() })) }))
        .nullable()
        .optional(),
      actuals: z.array(z.object({ id: z.guid(), area_id: z.guid().nullable().optional() })).nullable().optional(),
    }),
  ),
});

/**
 * A job Koala made when the quote was signed before installs followed ServiceMinder: no booking, no
 * crew started it, no actuals (the database's job_signed_before_bookings). Its quote still waits for
 * the booked install, and Link puts it there in that job's place. Unknown (not read): no.
 */
function signedBeforeBookings(j: NonNullable<z.infer<typeof waitingRow>['job']>): boolean {
  return (
    (j.status === 'scheduled' || j.status === 'cancelled') &&
    !j.started_at &&
    Array.isArray(j.bookings) &&
    j.bookings.length === 0 &&
    Array.isArray(j.actuals) &&
    j.actuals.length === 0
  );
}

/**
 * A cancelled job closed for good, which lets its quote wait (the database's job_lets_quote_wait):
 * cancelled by its booking's removal, or by the office once ServiceMinder no longer has any of its
 * bookings either, with no actuals on the quote's areas. Unknown (not read): no.
 */
function closedForGood(j: NonNullable<z.infer<typeof waitingRow>['job']>): boolean {
  if (j.status !== 'cancelled') return false;
  if (j.cancelled_by_booking === true) return true;
  const bookings = j.bookings ?? [];
  return (
    bookings.length > 0 &&
    bookings.every((b) => b.appointment != null && !(b.appointment.kind === 'install' && b.appointment.status === 'scheduled')) &&
    Array.isArray(j.actuals) &&
    j.actuals.every((a) => a.area_id == null)
  );
}

/**
 * A signed quote's row -> a waiting quote, or null when it is on a job (not one closed for good, nor
 * one signed before installs followed ServiceMinder).
 */
export function toWaitingQuote(r: z.infer<typeof waitingRow>): WaitingQuote | null {
  const closed = r.job ? closedForGood(r.job) : false;
  const before = r.job ? signedBeforeBookings(r.job) : false;
  if (r.job && !closed && !before) return null;
  const est = r.estimate;
  return {
    quoteId: r.id,
    estimateId: r.estimate_id,
    version: r.version,
    customer: customerName(est?.customer),
    address: addressOf(est?.property),
    signedAt: r.signed_at,
    signedPrice: r.signed_price,
    signedTier: r.signed_tier,
    match: { phone: est?.customer?.phone ?? null, email: est?.customer?.email ?? null, street: est?.property?.street ?? null, zip: est?.property?.zip ?? null },
    visitContacts: [...new Set((est?.visits ?? []).filter((v) => v.kind === 'estimate').flatMap((v) => contactKey(v.source, v.external_contact_id) ?? []))],
    cancelledJobId: closed ? r.job!.id : null,
    signedJobId: before ? r.job!.id : null,
  };
}
export const waitingRowSchema = waitingRow;

const openJobRow = z.object({
  id: z.guid(),
  status: z.enum(JOB_STATUSES),
  scheduled_start: z.string().nullable(),
  quote_id: z.guid().nullable().optional(),
  crew: one(z.object({ name: z.string() })),
  bookings: jobBookingsSchema,
});

/**
 * A booked job a waiting quote may be for: one with no quote (a completed one too: the install done
 * before its visit was linked), or one under way with a quote and more than one booking still
 * booked (the office may make one of them a job of its own, for a second quote).
 */
export function offeredForWaiting(r: z.infer<typeof openJobRow>): boolean {
  if (r.bookings.length === 0) return false;
  if (!r.quote_id) return r.status !== 'cancelled';
  return (r.status === 'scheduled' || r.status === 'in_progress') && r.bookings.filter((b) => b.active).length > 1;
}

/** A booked job -> what the suggestions read. */
export function toOpenBookedJob(r: z.infer<typeof openJobRow>): OpenBookedJob {
  const b = shownBooking(r.bookings);
  return {
    jobId: r.id,
    status: r.status,
    scheduledStart: r.scheduled_start,
    customer: bookingCustomerName(b),
    address: (b && bookingAddress(b)) ?? 'No address on the booking',
    crew: r.crew?.name ?? null,
    service: b?.service || null,
    ...bookedAs(r.bookings),
    hasQuote: !!r.quote_id,
  };
}
export const openJobRowSchema = openJobRow;

export interface Waiting {
  /** Installs are scheduled in ServiceMinder: signed quotes wait for their booked job. */
  followsServiceMinder: boolean;
  quotes: WaitingQuote[];
  /**
   * The booked jobs a waiting quote may be for: scheduled, in progress or completed lately with no
   * quote (Link), or under way with a quote and more than one booking (one may be made a job of its
   * own, then linked).
   */
  jobs: OpenBookedJob[];
  error: string | null;
}

/** More signed quotes than wait at once; a cap on the read. */
const WAITING_LIMIT = 300;

/** A job completed within this many days may still be a waiting quote's install. */
const COMPLETED_DAYS = 60;

/** The signed quotes waiting for their booking and the booked jobs they may be for (owner and office), when installs are scheduled in ServiceMinder. */
export async function loadWaiting(db: Db): Promise<Waiting> {
  const followsServiceMinder = await loadFollowsServiceMinder(db);
  // Not scheduled in ServiceMinder: signing makes the job, so no quote waits.
  if (!followsServiceMinder) return { followsServiceMinder, quotes: [], jobs: [], error: null };
  const [quotes, jobs] = await Promise.all([
    db
      .from('quotes')
      .select(
        `id, version, estimate_id, signed_at, signed_price, signed_tier,
         estimate:estimates(customer:customers(first_name, last_name, phone, email), property:properties(street, city, zip),
           visits:appointments(source, external_contact_id, kind)),
         job:jobs(id, status, cancelled_by_booking, started_at, bookings:job_bookings(appointment_id, appointment:appointments(kind, status)), actuals:job_actuals(id, area_id))`,
      )
      .eq('status', 'signed')
      .order('signed_at', { ascending: false })
      .limit(WAITING_LIMIT),
    db
      .from('jobs')
      .select(`id, status, scheduled_start, quote_id, crew:crews(name), ${BOOKINGS_EMBED}`)
      .or(`status.in.(scheduled,in_progress),and(status.eq.completed,completed_at.gte."${recentCutoffIso(new Date(), COMPLETED_DAYS)}")`)
      .order('scheduled_start', { ascending: true })
      .limit(500),
  ]);
  if (quotes.error) return { followsServiceMinder, quotes: [], jobs: [], error: quotes.error.message };
  if (jobs.error) return { followsServiceMinder, quotes: [], jobs: [], error: jobs.error.message };
  const q = z.array(waitingRow).safeParse(quotes.data);
  const j = z.array(openJobRow).safeParse(jobs.data);
  if (!q.success || !j.success) return { followsServiceMinder, quotes: [], jobs: [], error: 'Unexpected data from the server.' };
  return {
    followsServiceMinder,
    quotes: q.data.flatMap((r) => toWaitingQuote(r) ?? []),
    jobs: j.data.filter(offeredForWaiting).map(toOpenBookedJob),
    error: null,
  };
}

/** The waiting quotes a booked job with no quote may be for (its page's Possible match). */
export async function loadPossibleQuotes(db: Db, job: Pick<JobDetail, 'quote' | 'bookings' | 'bookedAs'>): Promise<Array<PossibleMatch<WaitingQuote>>> {
  if (job.quote || job.bookings.length === 0) return [];
  const w = await loadWaiting(db);
  return possibleQuotes(job.bookedAs, w.quotes);
}

/** True when the job is booked in ServiceMinder and still booked there. */
export const stillBooked = (job: Pick<JobDetail, 'bookings'>) => followsBooking(job.bookings);

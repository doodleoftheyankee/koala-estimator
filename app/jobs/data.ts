import 'server-only';
// Reads for the office jobs pages, through the signed-in user's client (staff RLS), parsed at
// the boundary: numeric columns may arrive as strings, embedded to-one relations as an object or
// a one-item array. A job booked in ServiceMinder may have no quote and no estimate yet: its
// customer and address then come from its booking (lib/jobs/booked.ts).
import { z } from 'zod';
import { PRODUCTS } from '@/lib/pricing';
import { BOOKING_FLAGS, CREW_VIEW_COLUMNS, crewViewRowSchema, groupViewRows, PRODUCT_UNITS, type BookingFlag, type CrewJob } from '@/lib/jobs/crew';
import { CREW_BOOKED_VIEW_COLUMNS, crewBookedViewRowSchema, withBookedJobs } from '@/lib/jobs/crewBooked';
import { BOOKINGS_EMBED, bookingAddress, bookingCustomerName, jobBookingsSchema, shownBooking, sortBookings, type JobBooking, type LinkMatch } from '@/lib/jobs/booked';
import type { MatchFields } from '@/lib/appointments/matchKeys';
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
  /** The customer's phone, email, street and ZIP (the estimate's, else the booking's): link suggestions. */
  matchFields: MatchFields;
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
      matchFields: est
        ? { phone: est.customer?.phone ?? null, email: est.customer?.email ?? null, street: est.property?.street ?? null, zip: est.property?.zip ?? null }
        : {
            phone: shown?.customer.phone ?? null,
            email: shown?.customer.email ?? null,
            street: shown?.address.street ?? null,
            street2: shown?.address.street2 ?? null,
            zip: shown?.address.zip ?? null,
          },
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

/** An install booking the office can link to a job: when, who, and the job it is on now (if any). */
export interface LinkCandidate {
  id: string;
  startsAt: string;
  service: string;
  customer: string;
  address: string | null;
  crew: string | null;
  /** The job the booking is on now; linking moves it (a job with no quote and no work is merged). */
  jobId: string | null;
  /** The booking's phone, email, street and ZIP (lib/jobs/booked.ts rankLinkCandidates). */
  match: MatchFields;
  /** What it has in common with the job's customer, once ranked. */
  matches?: LinkMatch[];
}

/**
 * Install bookings still in ServiceMinder from 30 days ago on, other than this job's own, for the
 * job page's "Link a booking" (owner and office read every booking).
 */
export async function loadLinkCandidates(db: Db, jobId: string): Promise<LinkCandidate[]> {
  const from = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const res = await db
    .from('appointments')
    .select('id, starts_at, service, customer_name, phone, email, street, street2, city, zip, crew:crews(name), link:job_bookings(job_id)')
    .eq('kind', 'install')
    .eq('status', 'scheduled')
    .gte('starts_at', from)
    .order('starts_at')
    .limit(300);
  const parsed = z
    .array(
      z.object({
        id: z.guid(),
        starts_at: z.string(),
        service: z.string(),
        customer_name: z.string().nullable(),
        phone: z.string().nullable().optional(),
        email: z.string().nullable().optional(),
        street: z.string().nullable(),
        street2: z.string().nullable(),
        city: z.string().nullable(),
        zip: z.string().nullable(),
        crew: one(z.object({ name: z.string() })),
        link: one(z.object({ job_id: z.guid() })),
      }),
    )
    .safeParse(res.data ?? []);
  if (res.error || !parsed.success) return [];
  return parsed.data
    .filter((a) => a.link?.job_id !== jobId)
    .map((a) => ({
      id: a.id,
      startsAt: a.starts_at,
      service: a.service,
      customer: a.customer_name?.replace(/\s+/g, ' ').trim() || 'No name on the booking',
      address: bookingAddress({ address: { street: a.street, street2: a.street2, city: a.city, state: null, zip: a.zip } }),
      crew: a.crew?.name ?? null,
      jobId: a.link?.job_id ?? null,
      match: { phone: a.phone ?? null, email: a.email ?? null, street: a.street, street2: a.street2, zip: a.zip },
    }));
}

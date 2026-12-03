import 'server-only';
// Reads for the appointments list, through the signed-in user's client: the database's rules
// decide the rows (owner and office every appointment, an estimator only the estimate visits
// assigned to them, a crew nothing; crews read their installs through crew_appointment_view on the
// crew app). Parsed at the boundary: embedded to-one relations may come back as an object or a
// one-item array, numbers as strings.
import { z } from 'zod';
import { APPOINTMENT_KINDS, type AppointmentKind } from '@/lib/appointments/plan';
import { businessDate } from '@/lib/format';
import { fetchRows } from '@/lib/jobs/officeList';
import type { AppointmentListItem, LastImport } from '@/lib/office/appointments';
import type { LinkableEstimate } from '@/lib/office/visitLinks';
import type { createClient } from '@/lib/supabase/server';

type Db = Awaited<ReturnType<typeof createClient>>;

const one = <T extends z.ZodType>(schema: T) => z.preprocess((v) => (Array.isArray(v) ? (v[0] ?? null) : v), schema.nullable().optional());
const text = z
  .string()
  .nullable()
  .optional()
  .transform((v) => (v === null || v === undefined || v.trim() === '' ? null : v));
const textList = z
  .array(z.string().nullable())
  .nullable()
  .optional()
  .transform((v) => (v ?? []).filter((x): x is string => x !== null && x.trim() !== ''));
const intOrNull = z
  .union([z.number(), z.string(), z.null()])
  .optional()
  .transform((v) => (v === null || v === undefined || (typeof v === 'string' && v.trim() === '') ? null : Number(v)))
  .pipe(z.number().finite().nullable());
const count = intOrNull.transform((v) => v ?? 0);

/** custom_fields jsonb {question: answer} -> [{label, value}] in the order the question reads, empty answers left out. */
const customFields = z
  .unknown()
  .optional()
  .transform((v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.entries(v as Record<string, unknown>)
          .map(([label, value]) => ({ label: label.trim(), value: typeof value === 'string' ? value.trim() : value === null || value === undefined ? '' : String(value) }))
          .filter((f) => f.label !== '' && f.value !== '')
          .sort((a, b) => a.label.localeCompare(b.label, 'en'))
      : [],
  );

const LIST_SELECT = `id, status, service, kind, starts_at, duration_minutes, duration_text, timeframe,
   customer_name, email, phone, street, street2, city, state, zip, parts, crew_parts,
   agent_name, additional_agents, notes, flash_message, constraints_text, custom_fields, estimate_id, crew_id,
   assigned:profiles!appointments_assigned_profile_id_fkey(full_name),
   crew:crews!appointments_crew_id_fkey(name),
   estimate:estimates!appointments_estimate_id_fkey(id),
   booking:job_bookings(job_id)`;

const listRow = z.object({
  id: z.guid(),
  status: z.enum(['scheduled', 'removed']),
  service: z.string(),
  kind: z.enum(APPOINTMENT_KINDS),
  starts_at: z.string(),
  duration_minutes: intOrNull,
  duration_text: text,
  timeframe: text,
  customer_name: text,
  email: text,
  phone: text,
  street: text,
  street2: text,
  city: text,
  state: text,
  zip: text,
  parts: textList,
  crew_parts: textList,
  agent_name: text,
  additional_agents: textList,
  notes: text,
  flash_message: text,
  constraints_text: text,
  custom_fields: customFields,
  estimate_id: z.guid().nullable().optional().transform((v) => v ?? null),
  crew_id: z.guid().nullable().optional().transform((v) => v ?? null),
  assigned: one(z.object({ full_name: z.string() })),
  crew: one(z.object({ name: z.string() })),
  // Through the database's rules: an estimator reads only their own estimates.
  estimate: one(z.object({ id: z.guid() })),
  // The job an install booking is part of (job_bookings: owner and office read it; others none).
  booking: one(z.object({ job_id: z.guid() })),
});


/** The most the list reads at once (a busy month fits easily). */
export const LIST_LIMIT = 500;

export interface AppointmentList {
  items: AppointmentListItem[];
  /** Appointments in the range in all (more than items when the list is cut at LIST_LIMIT). */
  total: number;
  error: string | null;
}

/** Appointments starting in [from, to), optionally of one kind, soonest first. */
export async function loadAppointments(db: Db, range: { from: string; to: string }, kind: AppointmentKind | null): Promise<AppointmentList> {
  try {
    const { rows, total } = await fetchRows((from, to) => {
      let q = db.from('appointments').select(LIST_SELECT, { count: 'exact' }).gte('starts_at', range.from).lt('starts_at', range.to);
      if (kind) q = q.eq('kind', kind);
      return q.order('starts_at').order('id').range(from, to);
    }, LIST_LIMIT);
    const parsed = z.array(listRow).safeParse(rows);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return { items: [], total: 0, error: `Unexpected data from the server (${issue?.path.join('.') ?? ''}: ${issue?.message ?? 'parse error'}).` };
    }
    return { items: parsed.data.map(toItem), total, error: null };
  } catch (e) {
    return { items: [], total: 0, error: e instanceof Error ? e.message : String(e) };
  }
}

function toItem(r: z.infer<typeof listRow>): AppointmentListItem {
  return {
    id: r.id,
    removed: r.status === 'removed',
    service: r.service,
    kind: r.kind,
    startsAt: r.starts_at,
    day: businessDate(r.starts_at) ?? r.starts_at.slice(0, 10),
    durationMinutes: r.duration_minutes,
    durationText: r.duration_text,
    timeframe: r.timeframe,
    customer: r.customer_name?.replace(/\s+/g, ' ').trim() || null,
    email: r.email,
    phone: r.phone,
    street: r.street,
    street2: r.street2,
    city: r.city,
    state: r.state,
    zip: r.zip,
    parts: r.parts,
    crewParts: r.crew_parts,
    agentName: r.agent_name,
    additionalAgents: r.additional_agents,
    assignedName: r.assigned?.full_name ?? null,
    crewName: r.crew?.name ?? (r.crew_id ? 'A crew' : null),
    notes: r.notes,
    flashMessage: r.flash_message,
    constraints: r.constraints_text,
    customFields: r.custom_fields,
    // A visit moved to another estimator keeps the first one's estimate: only one the viewer may
    // open is linked.
    estimateId: r.estimate?.id ?? null,
    estimateElsewhere: r.estimate_id !== null && !r.estimate,
    jobId: r.booking?.job_id ?? null,
  };
}

// ---------------------------------------------------------------------------
// The last import
// ---------------------------------------------------------------------------

const importRow = z.object({
  id: z.guid(),
  filename: text,
  imported_at: z.string(),
  window_start: z.string(),
  window_end: z.string(),
  row_count: count,
  added: count,
  updated: count,
  unchanged: count,
  removed: count,
  problems: z
    .array(z.unknown())
    .nullable()
    .optional()
    .transform((v) => v?.length ?? 0),
  importer: one(z.object({ full_name: z.string() })),
});


/**
 * The latest import (owner and office; an estimator reads none), or null. A failed read is
 * returned as an error, never as "no import yet".
 */
export async function loadLastImport(db: Db): Promise<{ last: LastImport | null; error: string | null }> {
  try {
    const res = await db
      .from('appointment_imports')
      .select(
        `id, filename, imported_at, window_start, window_end, row_count, added, updated, unchanged, removed, problems,
         importer:profiles!appointment_imports_imported_by_fkey(full_name)`,
      )
      .order('imported_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (res.error) return { last: null, error: res.error.message };
    if (!res.data) return { last: null, error: null };
    const r = importRow.safeParse(res.data);
    if (!r.success) return { last: null, error: 'Unexpected data from the server for the last import.' };
    const d = r.data;
    return {
      error: null,
      last: {
        id: d.id,
        filename: d.filename,
        importedAt: d.imported_at,
        importedBy: d.importer?.full_name ?? null,
        windowStart: d.window_start,
        windowEnd: d.window_end,
        rowCount: d.row_count,
        added: d.added,
        updated: d.updated,
        unchanged: d.unchanged,
        removed: d.removed,
        problemCount: d.problems,
      },
    };
  } catch (e) {
    return { last: null, error: e instanceof Error ? e.message : String(e) };
  }
}

// ---------------------------------------------------------------------------
// Estimates to link to a visit (owner and office)
// ---------------------------------------------------------------------------

/** The most estimates the page reads to offer on its visits. */
export const LINKABLE_LIMIT = 300;

const linkableRow = z.object({
  id: z.guid(),
  created_at: z.string(),
  customer: one(z.object({ first_name: z.string(), last_name: z.string(), phone: text, email: text })),
  property: one(z.object({ street: text, city: text, zip: text })),
  // The visits already linked to it (through the appointments' estimate link).
  visits: z.array(z.object({ id: z.guid() })).nullable().optional(),
});

/**
 * The estimates started since `since` that no visit is linked to yet, newest first, for the owner's
 * and the office's Link estimate (lib/office/visitLinks.ts orders them per visit). A failed read
 * offers none (the visit still has Start estimate), never an error page.
 */
export async function loadLinkableEstimates(db: Db, since: string): Promise<LinkableEstimate[]> {
  try {
    const res = await db
      .from('estimates')
      .select(
        `id, created_at,
         customer:customers(first_name, last_name, phone, email),
         property:properties(street, city, zip),
         visits:appointments!appointments_estimate_id_fkey(id)`,
      )
      .gte('created_at', since)
      .order('created_at', { ascending: false })
      .order('id')
      .limit(LINKABLE_LIMIT);
    if (res.error) return [];
    const parsed = z.array(linkableRow).safeParse(res.data);
    if (!parsed.success) return [];
    return parsed.data
      .filter((e) => !e.visits?.length)
      .map((e) => ({
        id: e.id,
        createdAt: e.created_at,
        customerName: e.customer ? `${e.customer.first_name} ${e.customer.last_name}`.replace(/\s+/g, ' ').trim() : '',
        phone: e.customer?.phone ?? null,
        email: e.customer?.email ?? null,
        street: e.property?.street ?? null,
        city: e.property?.city ?? null,
        zip: e.property?.zip ?? null,
      }));
  } catch {
    return [];
  }
}

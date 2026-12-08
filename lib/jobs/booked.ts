// Jobs booked in ServiceMinder, as the office reads them (/jobs and /jobs/[id]): the bookings a job
// is made of (job_bookings, readable by the owner and the office only), which booking a job shows,
// who and where it is when no Koala estimate says so, and what the office is told about a booking
// that moved or went away. The database keeps a booked job's date, days and crew following its
// bookings (supabase/migrations/20261205000001_booked_jobs.sql); here they are only read. Pure.
import { z } from 'zod';
import { BOOKING_FLAGS, type BookingFlag } from './crew';
import { contactKey } from './waiting';

/** The embed of a job's bookings on a jobs select (PostgREST: job_bookings, then its appointment). */
export const BOOKINGS_EMBED =
  'bookings:job_bookings(appointment_id, linked_at, appointment:appointments(id, source, external_id, external_contact_id, kind, status, starts_at, service, customer_name, phone, email, street, street2, city, state, zip, crew:crews(name)))';

const textOrNull = z
  .string()
  .nullable()
  .optional()
  .transform((v) => (v === undefined || v === null || v.trim() === '' ? null : v.trim()));
const one = <T extends z.ZodType>(schema: T) => z.preprocess((v) => (Array.isArray(v) ? (v[0] ?? null) : v), schema.nullable().optional());

export const jobBookingSchema = z.object({
  appointment_id: z.guid(),
  linked_at: z.string().nullable().optional(),
  appointment: one(
    z.object({
      id: z.guid(),
      source: z.string(),
      external_id: z.string(),
      external_contact_id: z.string().nullable().optional(),
      kind: z.enum(['estimate', 'install', 'other']),
      status: z.enum(['scheduled', 'removed']),
      starts_at: z.string(),
      service: z.string(),
      customer_name: textOrNull,
      phone: textOrNull,
      email: textOrNull,
      street: textOrNull,
      street2: textOrNull,
      city: textOrNull,
      state: textOrNull,
      zip: textOrNull,
      crew: one(z.object({ name: z.string() })),
    }),
  ),
});

export const jobBookingsSchema = z
  .array(jobBookingSchema)
  .nullable()
  .optional()
  .transform((v) => (v ?? []).flatMap((b) => (b.appointment ? [toBooking(b.appointment)] : [])));

/** One booking of a job as the office sees it. */
export interface JobBooking {
  id: string;
  /** "serviceminder" (the download) or "serviceminder.email" (the email feed). */
  source: string;
  externalId: string;
  /** Its ServiceMinder customer (lib/jobs/waiting.ts contactKey), when the booking names one. */
  contact: string | null;
  /** Still booked: an install, scheduled (not removed from ServiceMinder). */
  active: boolean;
  removed: boolean;
  startsAt: string;
  service: string;
  customer: { name: string | null; phone: string | null; email: string | null };
  address: { street: string | null; street2: string | null; city: string | null; state: string | null; zip: string | null };
  crew: string | null;
}

function toBooking(a: NonNullable<z.output<typeof jobBookingSchema>['appointment']>): JobBooking {
  return {
    id: a.id,
    source: a.source,
    externalId: a.external_id,
    contact: contactKey(a.source, a.external_contact_id),
    active: a.kind === 'install' && a.status === 'scheduled',
    removed: a.status === 'removed',
    startsAt: a.starts_at,
    service: a.service.trim(),
    customer: { name: a.customer_name?.replace(/\s+/g, ' ') ?? null, phone: a.phone, email: a.email },
    address: { street: a.street, street2: a.street2, city: a.city, state: a.state, zip: a.zip },
    crew: a.crew?.name ?? null,
  };
}

const time = (b: JobBooking) => Date.parse(b.startsAt) || 0;

/** A job's bookings in time order (the earliest first). */
export function sortBookings(bookings: readonly JobBooking[]): JobBooking[] {
  return [...bookings].sort((a, b) => time(a) - time(b) || a.source.localeCompare(b.source) || a.externalId.localeCompare(b.externalId));
}

/**
 * The booking a job shows: the earliest still booked, else the latest (as crew_booked_job_view
 * picks it); null with none.
 */
export function shownBooking(bookings: readonly JobBooking[]): JobBooking | null {
  const sorted = sortBookings(bookings);
  return sorted.find((b) => b.active) ?? sorted[sorted.length - 1] ?? null;
}

/**
 * The bookings the office may make a job of their own (split_job_booking), for a second signed quote
 * at the house booked the same week: each still booked, of a job not completed or cancelled that
 * keeps another booked; never the day a started job began on.
 */
export function splittableBookings(job: { status: string; startedAt: string | null; bookings: readonly JobBooking[] }): Set<string> {
  if (job.status !== 'scheduled' && job.status !== 'in_progress') return new Set();
  const active = sortBookings(job.bookings).filter((b) => b.active);
  if (active.length < 2) return new Set();
  const first = active[0]!;
  return new Set(active.filter((b) => !(job.startedAt && time(b) <= time(first))).map((b) => b.id));
}

/** True when the job's date, days and crew follow its ServiceMinder bookings (read-only in Koala). */
export function followsBooking(bookings: readonly JobBooking[]): boolean {
  return bookings.some((b) => b.active);
}

/** "12 Example Rd, Unit 2, Newark 19711" from a booking; null when it has no address. */
export function bookingAddress(b: Pick<JobBooking, 'address'>): string | null {
  const street = [b.address.street, b.address.street2].filter(Boolean).join(', ');
  const town = [b.address.city, b.address.zip].filter(Boolean).join(' ');
  return [street, town].filter(Boolean).join(', ') || null;
}

/** The name a booked job goes by with no Koala estimate: the booking's, or words saying there is none. */
export function bookingCustomerName(b: Pick<JobBooking, 'customer'> | null): string {
  return b?.customer.name || 'No name on the booking';
}

/** The tag on a job booked in ServiceMinder. */
export const BOOKED_TAG = 'Booked in ServiceMinder';

/** What the office is told when a booked job needs them. */
export const BOOKING_FLAG_TEXT: Record<BookingFlag, { title: string; body: string }> = {
  changed_after_start: {
    title: 'The booking moved after the crew started',
    body: 'ServiceMinder now has another date or crew for this job, or the day it began on at another house. The crews’ phones follow ServiceMinder: the house is on the days still booked, on the phone of the crew booked for them, and a day at another house says which. Here the job keeps the day and crew it was started with. To follow ServiceMinder here too, tap Set back to Scheduled; if the move was a mistake, move the booking back in ServiceMinder.',
  },
  booking_removed: {
    title: 'The booking is no longer in ServiceMinder',
    body: 'The last import no longer lists this install, and the crew had already started it, so Koala keeps it open and the crew cannot undo its start. Book it again in ServiceMinder, or finish or cancel the job here.',
  },
};

/**
 * A completed job's booking ServiceMinder changed after the crew tapped Complete (moved, lengthened,
 * given another crew): Koala keeps the job as the crew finished it, and the days booked past the
 * work reach the crews' phones on their own (the database's booking_after_work).
 */
const CHANGED_AFTER_COMPLETE = {
  title: 'The booking changed after the crew tapped Complete',
  body: 'ServiceMinder now has this job’s booking on another date, for longer or with another crew, after the crew completed it. Koala keeps the job completed as the crew finished it. The days booked after the work are on the phone of the crew booked for them: as a job of its own when this job has other days, else as a booked install. If the change was a mistake, change the booking back in ServiceMinder.',
};

/** What the office is told on a booked job's page: a completed job's moved booking says what the crews see. */
export function bookingFlagText(flag: BookingFlag, status: string): { title: string; body: string } {
  return flag === 'changed_after_start' && status === 'completed' ? CHANGED_AFTER_COMPLETE : BOOKING_FLAG_TEXT[flag];
}

/** The office's button on a job whose booking moved after the crew started: back to its booking's date and crew. */
export const FOLLOW_BOOKING_LABEL = 'Set back to Scheduled (follow ServiceMinder)';

/** The status change the flag's notice offers (one the office may make now), or null. */
export function bookingFlagAction(flag: BookingFlag | null | undefined, transitions: readonly string[]): { status: 'scheduled'; label: string } | null {
  return flag === 'changed_after_start' && transitions.includes('scheduled') ? { status: 'scheduled', label: FOLLOW_BOOKING_LABEL } : null;
}

export function isBookingFlag(v: unknown): v is BookingFlag {
  return typeof v === 'string' && (BOOKING_FLAGS as readonly string[]).includes(v);
}

/** Why the date and crew cannot be changed in Koala. */
export const FOLLOWS_BOOKING_TEXT = 'The date, days and crew follow the ServiceMinder booking. Change them in ServiceMinder: they come in with the next update or import.';

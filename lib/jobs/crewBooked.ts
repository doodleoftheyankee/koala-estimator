// Jobs booked in ServiceMinder as the crew app reads them (crew_booked_job_view, one row per job
// that has a booking), and how they join the signed jobs of crew_job_view: one card per house.
//
//  - A job with a Koala quote comes from crew_job_view (its signed scope, per area); its booking
//    is attached to it (`booking`), so the phone shows its arrival window and hides that booking
//    from the booked installs.
//  - A job with no Koala quote yet is built from its booking alone: the customer, address, parts
//    (its scope), notes and answers the booking gives, no areas, and the office's notes.
//
// Every text goes through the app's price stripper again here (the view did it first), and the
// crew never learns a crew id or the revenue (the customer's prices come with the scope and the signed quote,
// lib/jobs/crewPrices.ts). Pure.
import { z } from 'zod';
import { customFieldsInput, minutesOrNull } from '@/lib/appointments/wire';
import { parseCrewPart } from '@/lib/appointments/plan';
import {
  BOOKING_FLAGS,
  crewCustomFields,
  naturalKey,
  notesWithoutPrices,
  withoutPrices,
  type ActualsRow,
  type ActualsSyncResponse,
  type CrewJob,
  type CrewJobBooking,
  type CrewJobBookingItem,
} from './crew';
import { formatYmd, isYmd } from './dates';
import { otherAddress } from './loadList';
import { JOB_STATUSES } from './status';

/** Columns of crew_booked_job_view the crew app reads (never crew_id: the crew app does not learn it). */
export const CREW_BOOKED_VIEW_COLUMNS =
  'job_id, status, scheduled_start, scheduled_days, started_at, completed_at, signed, booking_flag, booking_days, appointment_ids, ' +
  'starts_at, duration_minutes, duration_text, timeframe, service, customer_name, phone, street, street2, city, state, zip, ' +
  'crew_parts, notes, flash_message, custom_fields, job_crew_notes, bookings';

const textOrNull = z
  .string()
  .nullable()
  .optional()
  .transform((v) => (v === undefined || v === null || v.trim() === '' ? null : v));
const numOrNull = z
  .union([z.number(), z.string(), z.null()])
  .optional()
  .transform((v) => (v === null || v === undefined || (typeof v === 'string' && v.trim() === '') ? null : Number(v)))
  .pipe(z.number().finite().nullable());

const crewPartsInput = z
  .array(z.string().nullable())
  .nullable()
  .optional()
  .transform((v) => (v ?? []).filter((x): x is string => x !== null));

/** One booking of the job as the view gives it (booking_crew_card). */
const viewBookingSchema = z.object({
  starts_at: textOrNull,
  days: z
    .array(z.string())
    .nullable()
    .optional()
    .transform((v) => (v ?? []).filter(isYmd)),
  duration_minutes: minutesOrNull,
  duration_text: textOrNull,
  timeframe: textOrNull,
  service: textOrNull,
  street: textOrNull,
  street2: textOrNull,
  crew_parts: crewPartsInput,
  notes: textOrNull,
  flash_message: textOrNull,
  custom_fields: customFieldsInput,
});

export const crewBookedViewRowSchema = z.object({
  job_id: z.guid(),
  status: z.enum(JOB_STATUSES),
  scheduled_start: textOrNull,
  scheduled_days: numOrNull,
  started_at: textOrNull,
  completed_at: textOrNull,
  /** The job has a quote signed in Koala (its scope comes from crew_job_view). */
  signed: z.boolean(),
  booking_flag: z
    .enum(BOOKING_FLAGS)
    .nullable()
    .optional()
    .transform((v) => v ?? null),
  booking_days: z
    .array(z.string())
    .nullable()
    .optional()
    .transform((v) => (v ?? []).filter(isYmd)),
  appointment_ids: z
    .array(z.guid())
    .nullable()
    .optional()
    .transform((v) => v ?? []),
  starts_at: textOrNull,
  duration_minutes: minutesOrNull,
  duration_text: textOrNull,
  timeframe: textOrNull,
  service: textOrNull,
  customer_name: textOrNull,
  phone: textOrNull,
  street: textOrNull,
  street2: textOrNull,
  city: textOrNull,
  state: textOrNull,
  zip: textOrNull,
  crew_parts: crewPartsInput,
  notes: textOrNull,
  flash_message: textOrNull,
  custom_fields: customFieldsInput,
  job_crew_notes: textOrNull,
  /** Each booking still booked, in day order, as the reading crew may read it. */
  bookings: z
    .array(viewBookingSchema)
    .nullable()
    .optional()
    .transform((v) => v ?? []),
});
export type CrewBookedViewRow = z.output<typeof crewBookedViewRowSchema>;

type ServerJob = Omit<CrewJob, 'actuals' | 'verified'>;

const words = (v: string | null) => (v === null ? '' : withoutPrices(v));
const wordsOrNull = (v: string | null) => (v === null ? null : withoutPrices(v) || null);
const note = (v: string | null) => (v === null ? null : notesWithoutPrices(v));

const instant = (v: string | null) => {
  const at = v === null ? NaN : Date.parse(v);
  return Number.isFinite(at) ? new Date(at).toISOString() : null;
};
const partsOf = (crewParts: readonly string[]) =>
  crewParts
    .map(parseCrewPart)
    .map((p) => ({ name: withoutPrices(p.name), count: p.count }))
    .filter((p) => p.name !== '');

/** One booking of the job, as the crew app carries it: its own days, arrival and words. */
function toCrewJobBookingItem(b: z.output<typeof viewBookingSchema>): CrewJobBookingItem {
  return {
    days: b.days,
    startsAt: instant(b.starts_at),
    durationMinutes: b.duration_minutes,
    durationText: wordsOrNull(b.duration_text),
    timeframe: wordsOrNull(b.timeframe),
    service: words(b.service),
    parts: partsOf(b.crew_parts),
    notes: note(b.notes),
    flashMessage: note(b.flash_message),
    customFields: crewCustomFields(b.custom_fields),
    address: streetLine(b.street, b.street2),
  };
}

/** "12 Example Rd, Unit 2": a street and its unit, without prices; null with neither. */
function streetLine(street: string | null, street2: string | null): string | null {
  return [words(street), words(street2)].map((s) => s.trim()).filter(Boolean).join(', ') || null;
}

/** A booked job's booking as the crew app carries it. */
export function toCrewJobBooking(r: CrewBookedViewRow): CrewJobBooking {
  return {
    appointmentIds: r.appointment_ids,
    days: r.booking_days,
    startsAt: instant(r.starts_at),
    durationMinutes: r.duration_minutes,
    durationText: wordsOrNull(r.duration_text),
    timeframe: wordsOrNull(r.timeframe),
    service: words(r.service),
    parts: partsOf(r.crew_parts),
    notes: note(r.notes),
    flashMessage: note(r.flash_message),
    customFields: crewCustomFields(r.custom_fields),
    flag: r.booking_flag,
    perBooking: r.bookings.map(toCrewJobBookingItem),
  };
}

/** A job built from its booking alone (no Koala quote yet, or a signed job with no area to list). */
export function bookedJobFromRow(r: CrewBookedViewRow): ServerJob {
  return {
    jobId: r.job_id,
    status: r.status,
    scheduledStart: r.scheduled_start,
    scheduledDays: r.scheduled_days,
    startedAt: r.started_at,
    completedAt: r.completed_at,
    address: {
      street: streetLine(r.street, r.street2) ?? '',
      city: words(r.city),
      zip: words(r.zip),
      lat: null,
      lng: null,
    },
    customer: { name: words(r.customer_name).replace(/\s+/g, ' ').trim(), phone: wordsOrNull(r.phone) },
    signedTier: null,
    areas: [],
    notes: { estimator: null, office: note(r.job_crew_notes) },
    booking: toCrewJobBooking(r),
  };
}

// ---------------------------------------------------------------------------
// Crew phones still running the app from before bookings were jobs
// ---------------------------------------------------------------------------
//
// A phone may keep the crew app open for hours after a release (the service worker serves the new
// app at the next launch). That app reads a job's notes, not its booking, so a booked job with no
// quote would reach it with no scope at all. The app that reads bookings says so in a header; to
// any other, such a job's booking comes in the notes it shows ("From the estimator"; a job with no
// estimate has none of its own).

/** The header the crew app sends on its jobs requests, and what it says: it reads a job's booking. */
export const CREW_APP_HEADER = 'x-koala-crew-app';
export const CREW_APP_READS_BOOKINGS = 'bookings';

/** True when the request comes from the crew app that reads bookings. */
export function readsBookings(headers: Pick<Headers, 'get'>): boolean {
  return headers.get(CREW_APP_HEADER) === CREW_APP_READS_BOOKINGS;
}

const partsLine = (parts: CrewJobBooking['parts']) => `Parts: ${parts.map((p) => (p.count > 1 ? `${p.name} ×${p.count}` : p.name)).join(', ')}`;

/** What one booking says, line by line (its parts, heads-up, notes and answers). */
function bookingLines(b: Pick<CrewJobBooking, 'parts' | 'flashMessage' | 'notes' | 'customFields'>): string[] {
  return [
    b.parts.length ? partsLine(b.parts) : null,
    b.flashMessage ? `Heads up: ${b.flashMessage}` : null,
    b.notes,
    ...b.customFields.map((f) => `${f.label}: ${f.value}`),
  ].filter((l): l is string => !!l);
}

/**
 * A booking in words, for the notes an older crew app shows; null with nothing to say. A job of
 * several bookings says each one's, under its day ("Tue, Jan 5: Parts: ..."), and a day at another
 * house than the job's street (jobStreet) says where ("Tue, Jan 5: At 12 Elm Rd").
 */
export function bookingSummary(b: CrewJobBooking, jobStreet = ''): string | null {
  const each = b.perBooking ?? [];
  const lines =
    each.length > 1
      ? each.flatMap((x) => {
          const at = otherAddress(jobStreet, x);
          const said = [...(at ? [`At ${at}`] : []), ...bookingLines(x)];
          const day = x.days.length ? x.days.map((d) => formatYmd(d)).join(', ') : null;
          return said.length && day ? [`${day}: ${said[0]}`, ...said.slice(1)] : said;
        })
      : bookingLines(b);
  const all = [b.service ? `From the ServiceMinder booking: ${b.service}` : 'From the ServiceMinder booking', ...lines];
  return all.length > 1 || b.service ? all.join('\n') : null;
}

/** A booked job with no areas as an older crew app needs it: its booking in the estimator's notes. */
export function forOlderCrewApp(job: ServerJob): ServerJob {
  if (!job.booking || job.areas.length > 0) return job;
  const summary = bookingSummary(job.booking, job.address.street);
  if (!summary) return job;
  return { ...job, notes: { estimator: summary, office: job.notes?.office ?? null } };
}

/**
 * The actuals answer as an older crew app reads it. That app does not know `skipped` (a row of an
 * area no longer part of the job, since the office took its quote off): it would keep such a row
 * unsent and send it again for ever, the job stuck at "Syncing…" and never completed. To it, a
 * skipped row reads as saved under the id and version it sent (0 for a row new to the server), so
 * it stops sending it; nothing is stored for it, as for the app that reads bookings, which shows
 * it as "Not part of this job any more".
 */
export function actualsAnswerForOlderCrewApp(res: ActualsSyncResponse, sent: readonly ActualsRow[]): ActualsSyncResponse {
  if (res.status !== 'applied' || !res.skipped?.length) return res;
  const skipped = new Set(res.skipped.map((r) => naturalKey(r.areaId, r.product)));
  const asSaved = sent
    .filter((r) => skipped.has(naturalKey(r.areaId, r.product)))
    .map((r) => ({ id: r.id, areaId: r.areaId, product: r.product, rowVersion: r.baseVersion ?? 0 }));
  return { ...res, saved: [...res.saved, ...asSaved] };
}

/** The jobs as the asking crew app reads them (see above). */
export function crewJobsFor(jobs: readonly ServerJob[], app: { readsBookings: boolean }): ServerJob[] {
  return app.readsBookings ? [...jobs] : jobs.map(forOlderCrewApp);
}

/**
 * The crew's jobs: crew_job_view's (grouped, each with its booking when it has one), then every
 * booked job crew_job_view did not give, built from its booking. Each job once. A signed job with
 * a booking takes its first day and days from crew_booked_job_view, as the reading crew has them:
 * on a job of two crews, each crew's own days (crew_job_view gives the whole job's); else the same.
 */
export function withBookedJobs(jobs: readonly ServerJob[], booked: readonly CrewBookedViewRow[]): ServerJob[] {
  const byJob = new Map(booked.map((r) => [r.job_id, r]));
  const out = jobs.map((j) => {
    const r = byJob.get(j.jobId);
    return r ? { ...j, scheduledStart: r.scheduled_start, scheduledDays: r.scheduled_days, booking: toCrewJobBooking(r) } : j;
  });
  const seen = new Set(out.map((j) => j.jobId));
  for (const r of booked) {
    if (seen.has(r.job_id)) continue;
    seen.add(r.job_id);
    out.push(bookedJobFromRow(r));
  }
  return out;
}


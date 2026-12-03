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
// crew never learns a crew id, a price or the revenue. Pure.
import { z } from 'zod';
import { customFieldsInput, minutesOrNull } from '@/lib/appointments/wire';
import { parseCrewPart } from '@/lib/appointments/plan';
import { BOOKING_FLAGS, crewCustomFields, notesWithoutPrices, withoutPrices, type CrewJob, type CrewJobBooking } from './crew';
import { isYmd } from './dates';
import { JOB_STATUSES } from './status';

/** Columns of crew_booked_job_view the crew app reads (never crew_id: the crew app does not learn it). */
export const CREW_BOOKED_VIEW_COLUMNS =
  'job_id, status, scheduled_start, scheduled_days, started_at, completed_at, signed, booking_flag, booking_days, appointment_ids, ' +
  'starts_at, duration_minutes, duration_text, timeframe, service, customer_name, phone, street, street2, city, state, zip, ' +
  'crew_parts, notes, flash_message, custom_fields, job_crew_notes';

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
  crew_parts: z
    .array(z.string().nullable())
    .nullable()
    .optional()
    .transform((v) => (v ?? []).filter((x): x is string => x !== null)),
  notes: textOrNull,
  flash_message: textOrNull,
  custom_fields: customFieldsInput,
  job_crew_notes: textOrNull,
});
export type CrewBookedViewRow = z.output<typeof crewBookedViewRowSchema>;

type ServerJob = Omit<CrewJob, 'actuals' | 'verified'>;

const words = (v: string | null) => (v === null ? '' : withoutPrices(v));
const wordsOrNull = (v: string | null) => (v === null ? null : withoutPrices(v) || null);
const note = (v: string | null) => (v === null ? null : notesWithoutPrices(v));

/** A booked job's booking as the crew app carries it. */
export function toCrewJobBooking(r: CrewBookedViewRow): CrewJobBooking {
  const at = r.starts_at === null ? NaN : Date.parse(r.starts_at);
  return {
    appointmentIds: r.appointment_ids,
    days: r.booking_days,
    startsAt: Number.isFinite(at) ? new Date(at).toISOString() : null,
    durationMinutes: r.duration_minutes,
    durationText: wordsOrNull(r.duration_text),
    timeframe: wordsOrNull(r.timeframe),
    service: words(r.service),
    parts: r.crew_parts
      .map(parseCrewPart)
      .map((p) => ({ name: withoutPrices(p.name), count: p.count }))
      .filter((p) => p.name !== ''),
    notes: note(r.notes),
    flashMessage: note(r.flash_message),
    customFields: crewCustomFields(r.custom_fields),
    flag: r.booking_flag,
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
      street: [words(r.street), words(r.street2)].map((s) => s.trim()).filter(Boolean).join(', '),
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

/**
 * The crew's jobs: crew_job_view's (grouped, each with its booking when it has one), then every
 * booked job crew_job_view did not give, built from its booking. Each job once.
 */
export function withBookedJobs(jobs: readonly ServerJob[], booked: readonly CrewBookedViewRow[]): ServerJob[] {
  const byJob = new Map(booked.map((r) => [r.job_id, r]));
  const out = jobs.map((j) => {
    const r = byJob.get(j.jobId);
    return r ? { ...j, booking: toCrewJobBooking(r) } : j;
  });
  const seen = new Set(out.map((j) => j.jobId));
  for (const r of booked) {
    if (seen.has(r.job_id)) continue;
    seen.add(r.job_id);
    out.push(bookedJobFromRow(r));
  }
  return out;
}


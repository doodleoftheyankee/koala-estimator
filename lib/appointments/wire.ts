// The appointments' wire format, shared by the routes and the phones:
//  - GET /api/field/appointments (the estimator's own estimate visits, cached on the phone):
//    fieldAppointmentSchema, built from appointments rows by fieldAppointmentRowSchema;
//  - GET /api/crew/appointments (the crew's installs, cached on the crew phone):
//    crewAppointmentSchema, built from crew_appointment_view rows by crewAppointmentRowSchema.
// A booking's words reach crews with no $ amounts: the view takes them out (crew_text_without_prices,
// crew_notes_without_prices), and every crew text is put through the app's copy of the stripper
// again here, both when the server reads the view and when the phone reads the response. No key in
// the crew format names a price, cost, revenue or margin, and custom answers travel as
// {label, value} pairs so a franchise's question never becomes a key. Pure.

import { z } from 'zod';
import { BUSINESS_TIME_ZONE, businessDate } from '@/lib/format';
import { isYmd } from '@/lib/jobs/dates';
import {
  crewCustomFields,
  customFieldSchema,
  MARKETING_QUESTION,
  MONEY_QUESTION,
  notesWithoutPrices,
  withoutPrices,
  type CustomField,
} from '@/lib/jobs/crew';
import { parseCrewPart } from './plan';

const ymdSchema = z.string().refine(isYmd, 'Not a date (YYYY-MM-DD)');
const instantSchema = z.iso.datetime({ offset: true });
const minutesSchema = z.number().int().min(0).nullable();

export { customFieldSchema, type CustomField };

// ---------------------------------------------------------------------------
// Estimator phone
// ---------------------------------------------------------------------------

export const fieldAppointmentSchema = z.object({
  id: z.guid(),
  /** ISO 8601 instant. */
  startsAt: instantSchema,
  /** The business day it is on (YYYY-MM-DD): Today / Tomorrow on the phone. */
  localDay: ymdSchema,
  durationMinutes: minutesSchema,
  /** As the booking wrote it ("1 hour 30 mins"). */
  durationText: z.string().nullable(),
  /** The arrival window the customer was given, as written. */
  timeframe: z.string().nullable(),
  service: z.string(),
  customer: z.object({
    /** '' when the booking has no name. */
    name: z.string(),
    firstName: z.string(),
    lastName: z.string(),
    phone: z.string().nullable(),
    email: z.string().nullable(),
  }),
  /** '' for anything the booking does not have. */
  address: z.object({ street: z.string(), street2: z.string(), city: z.string(), state: z.string(), zip: z.string() }),
  notes: z.string().nullable(),
  flashMessage: z.string().nullable(),
  customFields: z.array(customFieldSchema),
  /**
   * The estimate started from this visit, once it has synced, when the caller may open it (never
   * another estimator's: a visit moved to someone else keeps the first one's estimate).
   */
  estimateId: z.guid().nullable(),
  /**
   * The visit has an estimate the caller cannot open: the owner or the office linked one of theirs,
   * or the visit moved from another estimator. The phone offers no second estimate for it. Absent
   * from a phone's copy made before it was sent: none.
   */
  estimateElsewhere: z.boolean().optional(),
});
export type FieldAppointment = z.infer<typeof fieldAppointmentSchema>;

export const fieldAppointmentsResponseSchema = z.object({
  appointments: z.array(fieldAppointmentSchema),
  fetchedAt: z.string(),
});
export type FieldAppointmentsResponse = z.infer<typeof fieldAppointmentsResponseSchema>;

// ---------------------------------------------------------------------------
// Crew phone
// ---------------------------------------------------------------------------

const crewText = z.string().transform((v) => withoutPrices(v));
const crewTextOrNull = z
  .string()
  .nullable()
  .transform((v) => (v === null ? null : withoutPrices(v) || null));
const crewNote = z
  .string()
  .nullable()
  .transform((v) => (v === null ? null : notesWithoutPrices(v)));

// The money and marketing questions and the crew's custom answers live with the other crew-text
// rules (lib/jobs/crew.ts); they are re-exported here, where they were first written.
export { MARKETING_QUESTION, MONEY_QUESTION };

/** Custom answers as the estimator's phone shows them: the marketing permissions left out. */
export function fieldCustomFields(fields: readonly CustomField[]): CustomField[] {
  return fields.filter((f) => !MARKETING_QUESTION.test(f.label));
}

export const crewPartSchema = z.object({ name: crewText, count: z.number().int().min(1) });

export const crewAppointmentSchema = z.object({
  id: z.guid(),
  startsAt: instantSchema,
  localDay: ymdSchema,
  durationMinutes: minutesSchema,
  durationText: crewTextOrNull,
  timeframe: crewTextOrNull,
  service: crewText,
  customer: z.object({ name: crewText, phone: crewTextOrNull }),
  /** The same shape as a crew job's address (lib/jobs/crew.ts mapsUrl), plus street2 and state. */
  address: z.object({
    street: crewText,
    street2: crewText,
    city: crewText,
    state: crewText,
    zip: crewText,
    lat: z.number().finite().nullable(),
    lng: z.number().finite().nullable(),
  }),
  /** The parts crews see (the office hides the rest), each once with how many are listed. */
  parts: z.array(crewPartSchema).transform((parts) => parts.filter((p) => p.name !== '')),
  notes: crewNote,
  flashMessage: crewNote,
  customFields: z.array(customFieldSchema).transform(crewCustomFields),
});
export type CrewAppointment = z.output<typeof crewAppointmentSchema>;

export const crewAppointmentsResponseSchema = z.object({
  appointments: z.array(crewAppointmentSchema),
  fetchedAt: z.string(),
});
export type CrewAppointmentsResponse = z.output<typeof crewAppointmentsResponseSchema>;

// ---------------------------------------------------------------------------
// Database rows -> wire
// ---------------------------------------------------------------------------

const textOrNull = z
  .string()
  .nullable()
  .optional()
  .transform((v) => (v === undefined || v === null || v.trim() === '' ? null : v));
export const minutesOrNull = z
  .union([z.number(), z.string(), z.null()])
  .optional()
  .transform((v) => (v === null || v === undefined || (typeof v === 'string' && v.trim() === '') ? null : Number(v)))
  .pipe(z.number().int().min(0).nullable());

/**
 * custom_fields (jsonb {label: value}, or a list of {label, value}) -> [{label, value}] by label.
 * Values that are not text are written as text; empty ones are left out.
 */
export const customFieldsInput = z
  .unknown()
  .optional()
  .transform((v): CustomField[] => {
    const pairs: Array<[unknown, unknown]> = Array.isArray(v)
      ? v.map((x) => (x && typeof x === 'object' ? [(x as Record<string, unknown>).label, (x as Record<string, unknown>).value] : [null, null]))
      : v && typeof v === 'object'
        ? Object.entries(v as Record<string, unknown>)
        : [];
    return pairs
      .flatMap(([label, value]) => {
        const l = typeof label === 'string' ? label.trim() : '';
        const val = typeof value === 'string' ? value.trim() : typeof value === 'number' || typeof value === 'boolean' ? String(value) : '';
        return l && val ? [{ label: l, value: val }] : [];
      })
      .sort((a, b) => a.label.localeCompare(b.label, 'en'));
  });

/**
 * A full name in its first word and the rest ("Mary Ann Smith" -> Mary / Ann Smith); "Last, First"
 * is turned round. One word is a first name with no last name.
 */
export function splitName(name: string | null | undefined): { firstName: string; lastName: string } {
  const s = (name ?? '').replace(/\s+/g, ' ').trim();
  const comma = /^([^,]+),\s*([^,]+)$/.exec(s);
  if (comma) return { firstName: comma[2]!.trim(), lastName: comma[1]!.trim() };
  const i = s.indexOf(' ');
  return i === -1 ? { firstName: s, lastName: '' } : { firstName: s.slice(0, i), lastName: s.slice(i + 1) };
}

/**
 * Columns of appointments the estimator's route reads. The visit's estimate comes embedded through
 * the database's rules (an estimator reads only their own estimates), never as the bare
 * estimate_id: a visit moved to another estimator keeps the first one's estimate, which the new one
 * cannot open.
 */
export const FIELD_APPOINTMENT_COLUMNS =
  'id, starts_at, duration_minutes, duration_text, timeframe, service, customer_name, email, phone, street, street2, city, state, zip, notes, flash_message, custom_fields, estimate_id, estimate:estimates(id)';

export const fieldAppointmentDbRowSchema = z.object({
  id: z.guid(),
  starts_at: instantSchema,
  duration_minutes: minutesOrNull,
  duration_text: textOrNull,
  timeframe: textOrNull,
  service: z.string(),
  customer_name: textOrNull,
  email: textOrNull,
  phone: textOrNull,
  street: textOrNull,
  street2: textOrNull,
  city: textOrNull,
  state: textOrNull,
  zip: textOrNull,
  notes: textOrNull,
  flash_message: textOrNull,
  custom_fields: customFieldsInput,
  /** The visit's estimate link, whoever's estimate it is (the column: the caller reads the visit). */
  estimate_id: z.guid().nullable().optional(),
  /** The visit's estimate when the caller may read it (an embedded to-one row: an object, a one-item list or null). */
  estimate: z.preprocess(
    (v) => (Array.isArray(v) ? (v[0] ?? null) : v),
    z
      .object({ id: z.guid() })
      .nullable()
      .optional()
      .transform((v) => v ?? null),
  ),
});
export type FieldAppointmentDbRow = z.output<typeof fieldAppointmentDbRowSchema>;

const dayOf = (startsAt: string, timeZone: string) => businessDate(startsAt, timeZone) ?? startsAt.slice(0, 10);

/** An appointments row -> the estimator phone's format; the day is the business day in `timeZone`. */
export function toFieldAppointment(r: FieldAppointmentDbRow, timeZone: string = BUSINESS_TIME_ZONE): FieldAppointment {
  const name = (r.customer_name ?? '').replace(/\s+/g, ' ').trim();
  return {
    id: r.id,
    startsAt: new Date(r.starts_at).toISOString(),
    localDay: dayOf(r.starts_at, timeZone),
    durationMinutes: r.duration_minutes,
    durationText: r.duration_text,
    timeframe: r.timeframe,
    service: r.service,
    customer: { name, ...splitName(name), phone: r.phone, email: r.email },
    address: { street: r.street ?? '', street2: r.street2 ?? '', city: r.city ?? '', state: r.state ?? '', zip: r.zip ?? '' },
    notes: r.notes,
    flashMessage: r.flash_message,
    customFields: fieldCustomFields(r.custom_fields),
    estimateId: r.estimate?.id ?? null,
    estimateElsewhere: (r.estimate_id ?? null) !== null && !r.estimate,
  };
}

/** Reads an appointments row (FIELD_APPOINTMENT_COLUMNS) straight into the estimator phone's format. */
export const fieldAppointmentRowSchema = fieldAppointmentDbRowSchema.transform((r) => toFieldAppointment(r));

/** Columns of crew_appointment_view the crew route reads (never crew_id: the crew app does not learn it). */
export const CREW_APPOINTMENT_COLUMNS =
  'appointment_id, starts_at, duration_minutes, duration_text, timeframe, service, customer_name, phone, street, street2, city, state, zip, crew_parts, notes, flash_message, custom_fields';

export const crewAppointmentDbRowSchema = z.object({
  appointment_id: z.guid(),
  starts_at: instantSchema,
  duration_minutes: minutesOrNull,
  duration_text: textOrNull,
  timeframe: textOrNull,
  service: z.string().nullable().transform((v) => v ?? ''),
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
});
export type CrewAppointmentDbRow = z.output<typeof crewAppointmentDbRowSchema>;

/**
 * A crew_appointment_view row -> the crew phone's format, with every text through the app's price
 * stripper (again: the view already did it).
 */
export function toCrewAppointment(r: CrewAppointmentDbRow, timeZone: string = BUSINESS_TIME_ZONE): CrewAppointment {
  const t = (v: string | null) => (v === null ? '' : withoutPrices(v));
  const tn = (v: string | null) => (v === null ? null : withoutPrices(v) || null);
  return {
    id: r.appointment_id,
    startsAt: new Date(r.starts_at).toISOString(),
    localDay: dayOf(r.starts_at, timeZone),
    durationMinutes: r.duration_minutes,
    durationText: tn(r.duration_text),
    timeframe: tn(r.timeframe),
    service: withoutPrices(r.service),
    customer: { name: t(r.customer_name), phone: tn(r.phone) },
    address: { street: t(r.street), street2: t(r.street2), city: t(r.city), state: t(r.state), zip: t(r.zip), lat: null, lng: null },
    parts: r.crew_parts
      .map(parseCrewPart)
      .map((p) => ({ name: withoutPrices(p.name), count: p.count }))
      .filter((p) => p.name !== ''),
    notes: r.notes === null ? null : notesWithoutPrices(r.notes),
    flashMessage: r.flash_message === null ? null : notesWithoutPrices(r.flash_message),
    customFields: crewCustomFields(r.custom_fields),
  };
}

/** Reads a crew_appointment_view row (CREW_APPOINTMENT_COLUMNS) straight into the crew phone's format. */
export const crewAppointmentRowSchema = crewAppointmentDbRowSchema.transform((r) => toCrewAppointment(r));

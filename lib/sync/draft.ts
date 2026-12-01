// The offline estimate document. The phone edits this; the server stores it verbatim in
// estimates.client_doc and also normalizes it into relational tables for reporting/learning.
import { z } from 'zod';
import { ACCESS_LEVELS, JOB_TYPES, TIERS, type EstimateInput } from '@/lib/pricing';
import { measurementSchema } from '@/lib/measure/measure';
import { storedPhotoReadSchema } from '@/lib/ai/photoRead';
import { roofSourceSchema } from '@/lib/roof/sources';

export const ESTIMATE_STATUSES = ['draft', 'ready', 'sent', 'viewed', 'signed', 'lost', 'expired', 'void'] as const;

const trimmed = (max: number) => z.string().trim().max(max);
const optionalText = (max: number) => z.string().trim().max(max).nullable();
const positive = z.number().finite().positive();

export const areaSchema = z.object({
  id: z.uuid(),
  name: trimmed(80).min(1, 'Name the area'),
  jobType: z.enum(JOB_TYPES),
  sqft: positive.max(200_000),
  currentR: z.number().finite().min(0).max(100),
  targetR: z.number().finite().positive().max(100).nullable(),
  existingMaterial: optionalText(80),
  existingDepthIn: z.number().finite().min(0).max(60).nullable(),
  depthIn: z.number().finite().positive().max(60).nullable(),
  accessLevel: z.enum(ACCESS_LEVELS),
  removalNeeded: z.boolean(),
  prepNotes: optionalText(2000),
});

const overrideSchema = z.object({ price: positive.max(10_000_000), reason: trimmed(500) });

/** Estimator's own qty (material) or hours (labor/removal) for a line; keyed by lineKey(). */
export const lineOverrideSchema = z.object({
  qty: z.number().finite().min(0).max(1_000_000).nullable().optional(),
  hours: z.number().finite().min(0).max(10_000).nullable().optional(),
  reason: trimmed(500).min(3, 'Give a reason for the change'),
  /** The option the estimator changed; other options scale by the same proportion. */
  tier: z.enum(TIERS).nullable().optional(),
});

/**
 * The estimator's explanation of one deviation flag, stored with the deviation it explained
 * (DeviationFlag.pctDiff when the note was written or last confirmed). The note only counts while
 * the flag still has about that deviation (lib/field/flags.ts ackState). pctDiff is null when
 * unknown: notes saved by app builds that stored a bare string, which must be confirmed again.
 */
export const deviationAckSchema = z.object({
  note: trimmed(500),
  pctDiff: z.number().finite().nullable(),
});
export type DeviationAck = z.infer<typeof deviationAckSchema>;

/** The current object form, or the bare note string earlier builds stored (read as an unknown deviation). */
const deviationAckValueSchema = z.union([deviationAckSchema, trimmed(500).transform((note): DeviationAck => ({ note, pctDiff: null }))]);

export const draftSchema = z.object({
  id: z.uuid(),
  status: z.enum(ESTIMATE_STATUSES),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  customer: z.object({
    id: z.uuid(),
    firstName: trimmed(80).min(1, 'First name is required'),
    lastName: trimmed(80).min(1, 'Last name is required'),
    email: z.union([z.email(), z.literal('')]).nullable(),
    phone: optionalText(30),
    smsConsent: z.boolean(),
    emailConsent: z.boolean(),
  }),
  property: z.object({
    id: z.uuid(),
    street: trimmed(120).min(1, 'Street is required'),
    city: trimmed(60).min(1, 'City is required'),
    state: trimmed(2).min(2),
    zip: z.string().trim().regex(/^\d{5}(-\d{4})?$/, 'ZIP must be 5 digits'),
    yearBuilt: z.number().int().min(1700).max(2100).nullable(),
    utility: optionalText(60),
    homeType: optionalText(40),
  }),
  areas: z.array(areaSchema).max(30),
  crewId: z.uuid().nullable(),
  driveMinutesOneWay: z.number().finite().min(0).max(600).nullable(),
  overrides: z.partialRecord(z.enum(TIERS), overrideSchema),
  // Added in Phase 2; defaults keep older stored drafts valid.
  lineOverrides: z.record(z.string(), lineOverrideSchema).default({}),
  /** Estimator notes acknowledging deviation flags, keyed by DeviationFlag.key (see deviationAckSchema). */
  deviationAcks: z.record(z.string(), deviationAckValueSchema).default({}),
  /** Tape measurements behind each area's square feet (lib/measure), keyed by area id. */
  measurements: z.record(z.string(), measurementSchema).default({}),
  /** AI photo reads of each area (lib/ai/photoRead), keyed by area id. */
  photoReads: z.record(z.string(), storedPhotoReadSchema).default({}),
  selectedTier: z.enum(TIERS).nullable(),
  /** Printed on the customer's quote ("Notes for the quote"). */
  notes: z.string().max(5000),
  /**
   * The estimator's notes for the crew ("Notes for the crew"): never printed on the quote, its PDF
   * or its emails; the crew app shows them on the job and its load list (crew_job_view
   * estimate_crew_notes, without prices). Added with the load list; older drafts have none.
   */
  crewNotes: z.string().max(2000).default(''),
  /**
   * The booked visit this estimate was started from (appointments.id, GET /api/field/appointments),
   * or null. The server links the visit to the estimate after a sync (link_appointment_estimate);
   * nothing about the visit is copied into the quote. Added with the booked appointments; older
   * drafts have none. Any uuid the database makes (z.guid, not only RFC 4122 v4).
   */
  appointmentId: z.guid().nullable().default(null),
  /**
   * Where each area's satellite number came from (lib/roof/sources), keyed by area id: the lookup,
   * the number, the overhang, the roof's parts and their answers, the photo, the confidence, who
   * checked the house and when. Written by Use and Start an estimate here (lib/roof/apply), never
   * into a quote that is out or signed. Information only: it is not priced and never re-prices the
   * estimate. Added with P1-A (it replaced the line Use wrote into the prep notes); older drafts have none.
   */
  roofSources: z.record(z.string(), roofSourceSchema).default({}),
  rowVersion: z.number().int().positive().nullable(),
  bundleHash: z.string().nullable(),
  lastQuote: z
    // quoteNumber: the number the quote was sent with (from the counter, OD10); quotes sent before
    // it was kept here have none, and the phone shows their old number (lib/quotes/model.ts legacyQuoteNumber).
    .object({ quoteId: z.uuid(), version: z.number().int(), sentAt: z.iso.datetime(), quoteNumber: z.string().max(60).optional() })
    .nullable()
    .optional(),
});

export type EstimateDraft = z.infer<typeof draftSchema>;
export type AreaDraft = z.infer<typeof areaSchema>;

/** A draft must have at least one area and a complete customer to be priced/synced. */
export const syncableDraftSchema = draftSchema.refine((d) => d.areas.length > 0, {
  message: 'Add at least one area',
  path: ['areas'],
});

/**
 * A new estimate. `place` is the town and state it starts in: the shop address's, as a pair, else
 * blank (lib/quotes/profile.ts newEstimateDefaults, L32, OD14); no town is typed in here.
 */
export function newDraft(now = new Date(), uuid: () => string = () => crypto.randomUUID(), place: { city: string; state: string } = { city: '', state: '' }): EstimateDraft {
  const ts = now.toISOString();
  return {
    id: uuid(),
    status: 'draft',
    createdAt: ts,
    updatedAt: ts,
    customer: { id: uuid(), firstName: '', lastName: '', email: '', phone: '', smsConsent: false, emailConsent: true },
    property: { id: uuid(), street: '', city: place.city, state: place.state, zip: '', yearBuilt: null, utility: null, homeType: null },
    areas: [],
    crewId: null,
    driveMinutesOneWay: null,
    overrides: {},
    lineOverrides: {},
    deviationAcks: {},
    measurements: {},
    photoReads: {},
    selectedTier: null,
    notes: '',
    crewNotes: '',
    appointmentId: null,
    roofSources: {},
    rowVersion: null,
    bundleHash: null,
    lastQuote: null,
  };
}

export function newArea(jobType: AreaDraft['jobType'] = 'attic', uuid: () => string = () => crypto.randomUUID()): AreaDraft {
  const names: Record<AreaDraft['jobType'], string> = {
    attic: 'Attic',
    walls: 'Exterior walls',
    crawlspace: 'Crawlspace',
    rim_joist: 'Basement rim joist',
    garage: 'Garage',
    commercial: 'Commercial area',
  };
  return {
    id: uuid(),
    name: names[jobType],
    jobType,
    sqft: 0,
    currentR: 0,
    targetR: null,
    existingMaterial: null,
    existingDepthIn: null,
    depthIn: null,
    accessLevel: 'moderate',
    removalNeeded: false,
    prepNotes: null,
  };
}

export function toEstimateInput(d: EstimateDraft): EstimateInput {
  return {
    areas: d.areas,
    crewId: d.crewId,
    driveMinutesOneWay: d.driveMinutesOneWay,
    overrides: d.overrides,
    lineOverrides: d.lineOverrides,
  };
}

/**
 * The job types whose area form has a Cavity depth field (framed cavities). An attic floor and a
 * commercial area have none, so a depth on one is not something the estimator can see or clear.
 */
const DEPTH_JOB_TYPES: ReadonlySet<AreaDraft['jobType']> = new Set(['walls', 'rim_joist', 'crawlspace', 'garage']);

/** True when the area form shows a Cavity depth for this job type. */
export function hasDepthField(jobType: AreaDraft['jobType']): boolean {
  return DEPTH_JOB_TYPES.has(jobType);
}

/**
 * The area with another job type. A cavity depth goes with it only to a job type whose form
 * shows the depth: an area changed from walls to attic keeps no hidden 3.5 in "cavity" that would
 * cap its insulation (review A M1).
 */
export function withJobType<A extends Pick<AreaDraft, 'jobType' | 'depthIn'>>(area: A, jobType: AreaDraft['jobType']): A {
  return { ...area, jobType, depthIn: hasDepthField(jobType) ? area.depthIn : null };
}

/**
 * Areas that are complete enough to price (the editor may hold half-filled ones), as they are
 * priced: a depth the form does not show for the job type (left by an earlier build when the job
 * type changed) is not part of the estimate (review A M1).
 */
export function priceableAreas(d: EstimateDraft): AreaDraft[] {
  return d.areas.filter((a) => areaSchema.safeParse(a).success).map((a) => (a.depthIn !== null && !hasDepthField(a.jobType) ? { ...a, depthIn: null } : a));
}

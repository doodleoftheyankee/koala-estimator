// The crew app's wire format (GET /api/crew/jobs, POST /api/crew/actuals) and the parsing of
// crew_job_view rows into jobs. Shared by the server and the phone. Crews see the customer's prices
// on their own jobs (the owner's decision, Dec 2026: what was sold in ServiceMinder, line by line with
// rebates, and the price the customer signed on Koala's own quote); never Koala's own costs, margins or
// crew pay, which nothing here carries. Pure.
import { z } from 'zod';
import { ACCESS_LEVELS, JOB_TYPES, PRODUCTS, type ProductCode, type ProductUnit } from '@/lib/pricing';
import { JOB_STATUSES } from './status';

export const PRODUCT_UNITS = ['board_ft', 'bag', 'sqft', 'linear_ft', 'hour', 'each'] as const satisfies readonly ProductUnit[];

export const PRODUCT_LABELS: Record<ProductCode, string> = {
  ocsf: 'Open-cell spray foam',
  ccsf: 'Closed-cell spray foam',
  cellulose: 'Cellulose',
  fiberglass_blown: 'Blown fiberglass',
  batts: 'Fiberglass batts',
  air_sealing: 'Air sealing',
  removal: 'Removal of old insulation',
};

/** Plural unit names for quantities ("70 bags"). */
export const UNIT_LABELS: Record<ProductUnit, string> = {
  board_ft: 'board ft',
  bag: 'bags',
  sqft: 'sq ft',
  linear_ft: 'linear ft',
  hour: 'hours',
  each: 'each',
};

// Numeric columns can arrive as JSON numbers or strings (Postgres numeric).
const num = z.union([z.number(), z.string().trim().min(1)]).transform(Number).pipe(z.number().finite());
const numOrNull = z
  .union([z.number(), z.string(), z.null()])
  .optional()
  .transform((v) => (v === null || v === undefined || (typeof v === 'string' && v.trim() === '') ? null : Number(v)))
  .pipe(z.number().finite().nullable());
const textOrNull = z
  .string()
  .nullable()
  .optional()
  .transform((v) => (v === undefined || v === null || v.trim() === '' ? null : v));

// ---------------------------------------------------------------------------
// GET /api/crew/jobs
// ---------------------------------------------------------------------------

export const SCOPE_KINDS = ['material', 'labor', 'removal'] as const;

/** One line of the signed option for an area: what to install and the planned hours. */
export const scopeLineSchema = z.object({
  product: z.enum(PRODUCTS),
  kind: z.enum(SCOPE_KINDS),
  description: z.string(),
  qty: numOrNull,
  unit: z.enum(PRODUCT_UNITS).nullable().optional().transform((v) => v ?? null),
  hours: numOrNull,
});
export type ScopeLine = z.infer<typeof scopeLineSchema>;

export const crewAreaSchema = z.object({
  areaId: z.guid(),
  name: z.string(),
  jobType: z.enum(JOB_TYPES),
  sqft: z.number().finite(),
  accessLevel: z.enum(ACCESS_LEVELS),
  removalNeeded: z.boolean(),
  prepNotes: z.string().nullable(),
  hazards: z.array(z.string()),
  hazardDisposition: z.string().nullable(),
  scope: z.array(scopeLineSchema),
});
export type CrewArea = z.infer<typeof crewAreaSchema>;

/** A job_actuals row as the crew may see it: quantities and hours only, never costs. */
export const serverActualSchema = z.object({
  id: z.guid(),
  areaId: z.guid().nullable(),
  product: z.enum(PRODUCTS).nullable(),
  materialQty: z.number().finite().nullable(),
  materialUnit: z.enum(PRODUCT_UNITS).nullable(),
  hours: z.number().finite().nullable(),
  crewSize: z.number().finite().nullable(),
  driveMinutes: z.number().finite().nullable(),
  days: z.number().finite().nullable(),
  notes: z.string().nullable(),
  enteredAt: z.string().nullable(),
  /** Bumped on every server-side change; the phone sends back the version its edit is based on. */
  rowVersion: z.number().int(),
});
export type ServerActual = z.infer<typeof serverActualSchema>;

// ---------------------------------------------------------------------------
// Crew text rules shared with the booked installs (lib/appointments/wire.ts)
// ---------------------------------------------------------------------------

/**
 * A question about money, which crews do not see at all (crew_appointment_view and
 * crew_booked_job_view leave these out too; this is the app's copy of their rule).
 */
export const MONEY_QUESTION = /price|cost|revenue|margin|financ/i;

/**
 * Questions about the customer's marketing permissions ("SMS Marketing Consent", opt-in/opt-out,
 * newsletters). The office keeps them on /appointments; they mean nothing at the door or on the job,
 * so neither phone shows them.
 */
export const MARKETING_QUESTION = /consent|marketing|opt[\s-]?(in|out)\b|unsubscribe|newsletter/i;

export const customFieldSchema = z.object({ label: z.string(), value: z.string() });
export type CustomField = z.infer<typeof customFieldSchema>;

/**
 * Custom answers as crews read them: no question about money or marketing permissions, no $ amounts
 * in the question or the answer; empty ones dropped.
 */
export function crewCustomFields(fields: readonly CustomField[]): CustomField[] {
  return fields.flatMap((f) => {
    if (MONEY_QUESTION.test(f.label) || MARKETING_QUESTION.test(f.label)) return [];
    const label = withoutPrices(f.label);
    const value = notesWithoutPrices(f.value);
    return label && value ? [{ label, value }] : [];
  });
}

/** Why a booked job needs the office's eye (jobs.booking_flag). */
export const BOOKING_FLAGS = ['changed_after_start', 'booking_removed'] as const;
export type BookingFlag = (typeof BOOKING_FLAGS)[number];

const crewWords = z.string().transform((v) => withoutPrices(v));
const crewWordsOrNull = z
  .string()
  .nullable()
  .transform((v) => (v === null ? null : withoutPrices(v) || null));
const crewNoteOrNull = z
  .string()
  .nullable()
  .transform((v) => (v === null ? null : notesWithoutPrices(v)));

const bookingParts = z
  .array(z.object({ name: crewWords, count: z.number().int().min(1) }))
  .transform((parts) => parts.filter((p) => p.name !== ''));

/**
 * One booking still booked of a job (crew_booked_job_view bookings): its own days and arrival, and
 * what it says, so a second day's parts and notes, or the reading crew's own booking beside a second
 * crew's, reach the crew. No $ amount in its words.
 */
export const crewJobBookingItemSchema = z.object({
  days: z.array(z.string()),
  startsAt: z.string().nullable(),
  durationMinutes: z.number().int().min(0).nullable(),
  durationText: crewWordsOrNull,
  timeframe: crewWordsOrNull,
  service: crewWords,
  parts: bookingParts,
  notes: crewNoteOrNull,
  flashMessage: crewNoteOrNull,
  customFields: z.array(customFieldSchema).transform(crewCustomFields),
  /**
   * The booking's own street and unit (Address2): a day of the job at another house or unit (one a
   * started job keeps, flagged for the office) says which. Absent from a job a phone cached before
   * the server sent it.
   */
  address: crewWordsOrNull.optional(),
});
export type CrewJobBookingItem = z.output<typeof crewJobBookingItemSchema>;

/**
 * The ServiceMinder booking a job is made of, as the crew reads it (crew_booked_job_view): the one
 * it shows (the earliest still booked, the crew's own first, else the latest), the days still
 * booked, each booking still booked with its own words, and every booking's id, so the phone never
 * shows a booking that is a job as a second card. Every text goes through the price stripper again
 * on the phone. No $ amount in its words.
 */
export const crewJobBookingSchema = z.object({
  /** Every booking of the job (the booked installs list leaves these out). */
  appointmentIds: z.array(z.guid()),
  /** The business days (YYYY-MM-DD) still booked, in order. */
  days: z.array(z.string()),
  /** The shown booking's start (ISO instant), and how long it is as the booking wrote it. */
  startsAt: z.string().nullable(),
  durationMinutes: z.number().int().min(0).nullable(),
  durationText: crewWordsOrNull,
  timeframe: crewWordsOrNull,
  service: crewWords,
  /** The parts the office shows crews, each once with how many times the booking lists it. */
  parts: bookingParts,
  notes: crewNoteOrNull,
  flashMessage: crewNoteOrNull,
  customFields: z.array(customFieldSchema).transform(crewCustomFields),
  /** Moved after the job started, or no longer booked: the office sorts it out. */
  flag: z.enum(BOOKING_FLAGS).nullable(),
  /**
   * Each booking still booked, in day order, with its own days, parts and notes (the crew's own and
   * those with no crew). Absent from a job a phone cached before the server sent it.
   */
  perBooking: z.array(crewJobBookingItemSchema).optional(),
});
export type CrewJobBooking = z.output<typeof crewJobBookingSchema>;

/**
 * What a line sold in ServiceMinder is, at the customer's price (crew_serviceminder_scope_view kind):
 *  - work: a line of work on the card;
 *  - removed: a line of work an accepted change order took off whole (listed at its price, struck);
 *  - taken_off, changed: an accepted change order's line that takes money off a part of work (see
 *    takenOff and changed);
 *  - money: a rebate, a discount, a fee, financing, tax, a line about money under "Sales", any line that
 *    takes money off or talks about money under a part the office keeps off crews' cards: never work;
 *  - other: a line of a part of work the office keeps off crews' cards (taking nothing off, saying
 *    nothing about money), or with no words: its amount only.
 */
export const SOLD_LINE_KINDS = ['work', 'removed', 'taken_off', 'changed', 'money', 'other'] as const;
export type SoldLineKind = (typeof SOLD_LINE_KINDS)[number];

/** An amount of money on the wire: a finite number, or null when not known. */
const amount = z.number().finite().nullable();

/**
 * One line of what was sold in ServiceMinder, as the crew reads it (crew_serviceminder_scope_view):
 * the part, the line's quantity and what to do. Its words go through scopeWords again (an amount in
 * the words is the line's own price, said in its own field).
 * takenOff: what an accepted change order took off (its part reads "Taken off: <part>", so an app from
 * before this mark still says it); absent on a line of work and on a copy cached before it existed.
 * changed: a change order's words beside the work they leave on the card (its part reads "Changed by a
 * change order: <part>"): Koala reads them as neither removed work nor money; never an item of work.
 * kind, proposalId, unitPrice, discount, lineTotal: the customer's prices, for the app that shows them
 * (absent on a line cached before they came, and for an older app, which gets the work on the card
 * only). discount: what ServiceMinder took off the line itself (its total is quantity times unit price
 * less it). A line kept off the card ("other") carries its amount only: no quantity or unit price.
 */
export const soldScopeLineSchema = z.object({
  part: z.string().transform((v) => scopeWords(v)),
  quantity: z.number().finite().nullable(),
  description: z
    .string()
    .nullable()
    .transform((v) => (v === null ? null : scopeWords(v) || null)),
  takenOff: z.literal(true).optional().catch(undefined),
  changed: z.literal(true).optional().catch(undefined),
  kind: z.enum(SOLD_LINE_KINDS).optional().catch(undefined),
  proposalId: z.number().int().optional().catch(undefined),
  unitPrice: amount.optional().catch(undefined),
  discount: amount.optional().catch(undefined),
  lineTotal: amount.optional().catch(undefined),
});
export type SoldScopeLine = z.output<typeof soldScopeLineSchema>;

/** A line that is work on the card (a line cached before kinds came is). */
export function isScopeWork(l: Pick<SoldScopeLine, 'kind'>): boolean {
  return l.kind === undefined || l.kind === 'work' || l.kind === 'taken_off' || l.kind === 'changed';
}

/**
 * The sold scope: a line that does not read is left out, never the whole answer (a phone keeps its
 * jobs). A line with no words is kept only as an amount ("other").
 */
const soldScopeSchema = z.array(z.unknown()).transform((lines) =>
  lines.flatMap((x) => {
    const r = soldScopeLineSchema.safeParse(x);
    return r.success && (r.data.part || r.data.description || r.data.kind === 'other') ? [r.data] : [];
  }),
);

/**
 * Each proposal on the crew's card at the customer's prices (crew_serviceminder_scope_view), in the
 * card's order: its title, its service line, tax and total (what the office's job page shows for it),
 * and whether that total counts on this job (else the first day of the job it counts on). A proposal
 * priced on its service line alone has no line on the card, only this. totalOfficeOnly: its total is the
 * owner's and the office's only (lines ServiceMinder marks internal, where a franchise may write its
 * crew's labor or pay, carry an amount: never on a crew's card), so total is null and the card says
 * why. countedOnJob: how many proposals count on the job in all (the card's proposals add up to the
 * office's sold price only when it has every one of them); null while the office reads the job's sold
 * price as being read.
 */
export const soldPricesSchema = z.object({
  proposals: z.array(
    z.object({
      proposalId: z.number().int(),
      sort: z.number().int(),
      title: z.string().nullable().transform((v) => (v === null ? null : scopeWords(v) || null)),
      serviceName: z.string().nullable().transform((v) => (v === null ? null : scopeWords(v) || null)),
      servicePrice: amount,
      tax: amount,
      total: amount,
      totalOfficeOnly: z.literal(true).optional().catch(undefined),
      countedHere: z.boolean(),
      countedOnDay: z.string().nullable(),
    }),
  ),
  countedOnJob: z.number().int().min(0).nullable(),
});
export type SoldPrices = z.output<typeof soldPricesSchema>;

/**
 * Koala's own quote the customer signed for this job (crew_signed_quote_view): the option signed, its
 * items as the customer's document shows them (a price adjustment is a negative item), and the price
 * signed. Never Koala's own pricing (costs, margin). Words through the crew's price stripper (a
 * material's name can carry its cost).
 */
export const signedQuoteSchema = z.object({
  tier: z.string(),
  label: z.string().nullable().transform((v) => (v === null ? null : withoutPrices(v) || null)),
  items: z.array(
    z.object({
      kind: z.string(),
      area: z.string().nullable().transform((v) => (v === null ? null : withoutPrices(v) || null)),
      description: z.string().nullable().transform((v) => (v === null ? null : withoutPrices(v) || null)),
      price: amount,
    }),
  ),
  price: amount,
});
export type SignedQuote = z.output<typeof signedQuoteSchema>;

export const crewJobSchema = z.object({
  jobId: z.guid(),
  status: z.enum(JOB_STATUSES),
  scheduledStart: z.string().nullable(), // YYYY-MM-DD (a date column)
  scheduledDays: z.number().finite().nullable(),
  startedAt: z.string().nullable(),
  completedAt: z.string().nullable(),
  address: z.object({
    street: z.string(),
    city: z.string(),
    zip: z.string(),
    lat: z.number().finite().nullable(),
    lng: z.number().finite().nullable(),
  }),
  customer: z.object({ name: z.string(), phone: z.string().nullable() }),
  signedTier: z.string().nullable(),
  areas: z.array(crewAreaSchema),
  actuals: z.array(serverActualSchema),
  /** The office verified the actuals: the crew can no longer change them. */
  verified: z.boolean(),
  /**
   * Notes for the crew, without prices: the estimator's (on the estimate, never on the quote) and
   * the office's (on the job, added after booking). Absent from a job a phone cached before notes
   * existed (lib/jobs/loadList.ts notesOf).
   */
  notes: z.object({ estimator: z.string().nullable(), office: z.string().nullable() }).optional(),
  /**
   * The ServiceMinder booking the job follows, when it has one. A job booked in ServiceMinder with
   * no quote signed in Koala yet has no areas: its parts are its scope. Absent from a job a phone
   * cached before bookings were jobs.
   */
  booking: crewJobBookingSchema.nullable().optional(),
  /**
   * What was sold in ServiceMinder for this job (the lines of the proposals on this crew's card), in
   * order. Absent from a job a phone cached before the server sent it, or when nothing was sold there
   * yet. An answer that does not read is left out, never the job.
   */
  soldScope: soldScopeSchema.optional().catch(undefined),
  /**
   * The proposals on the card at the customer's prices (their totals, where they count). Absent from a
   * job cached before prices came, and for an app that does not show them.
   */
  soldPrices: soldPricesSchema.optional().catch(undefined),
  /** Koala's own signed quote at the customer's prices. Absent as soldPrices is, and on a job with none. */
  signedQuote: signedQuoteSchema.optional().catch(undefined),
  /**
   * Where the job's satellite roof lookup stands (crew_job_roof_view): its state and, once a lookup is
   * saved for the job, a stamp that changes when the lookup, its house check or its choices change, so
   * the phone knows the roof it keeps for the job is old (lib/offline/crewRoof.ts). Never a figure of
   * the lookup. Absent from a job cached before the roof card, and when the server could not read it.
   */
  roof: z.object({ state: z.string(), stamp: z.string().nullable() }).optional().catch(undefined),
});
export type CrewJob = z.output<typeof crewJobSchema>;

export const crewJobsResponseSchema = z.object({
  jobs: z.array(crewJobSchema),
  fetchedAt: z.string(),
  /**
   * The owner's always-bring list (app_settings.load_list), for the load list. Absent when the
   * server could not read it: the phone keeps the copy it has.
   */
  alwaysBring: z.array(z.string()).optional(),
  /** The person signed in is a crew member on no crew (the empty list says so). Absent otherwise. */
  noCrew: z.boolean().optional().catch(undefined),
});
export type CrewJobsResponse = z.infer<typeof crewJobsResponseSchema>;

/** Columns read from crew_job_view (no money columns exist there). */
export const CREW_VIEW_COLUMNS =
  'job_id, status, scheduled_start, scheduled_days, started_at, completed_at, street, city, zip, lat, lng, first_name, last_name, phone, ' +
  'area_id, area_name, job_type, sqft, access_level, removal_needed, prep_notes, hazards, hazard_disposition, area_sort, signed_tier, scope, ' +
  'estimate_crew_notes, job_crew_notes';

/** Notes as the crew reads them: the view takes prices out of each line; so does the app (twice is harmless). */
const crewNotes = textOrNull.transform((v) => (v === null ? null : notesWithoutPrices(v)));

export const crewViewRowSchema = z.object({
  job_id: z.guid(),
  status: z.enum(JOB_STATUSES),
  scheduled_start: textOrNull,
  scheduled_days: numOrNull,
  started_at: textOrNull,
  completed_at: textOrNull,
  street: z.string(),
  city: z.string(),
  zip: z.string(),
  lat: numOrNull,
  lng: numOrNull,
  first_name: z.string(),
  last_name: z.string(),
  phone: textOrNull,
  area_id: z.guid(),
  area_name: z.string(),
  job_type: z.enum(JOB_TYPES),
  sqft: num,
  access_level: z.enum(ACCESS_LEVELS),
  removal_needed: z.boolean(),
  prep_notes: textOrNull,
  hazards: z.array(z.string()).nullable().optional().transform((v) => v ?? []),
  hazard_disposition: textOrNull,
  area_sort: numOrNull,
  signed_tier: textOrNull,
  // Lines without a product cannot be matched to actuals; drop them rather than fail the job. Their
  // words go through the price stripper: a material's name can carry its cost (Koala's own).
  scope: z
    .array(z.unknown())
    .nullable()
    .optional()
    .transform((v) => (v ?? []).flatMap((l) => {
      const r = scopeLineSchema.safeParse(l);
      return r.success ? [{ ...r.data, description: withoutPrices(r.data.description) }] : [];
    })),
  // Notes for the crew (the load list migration); a view without them reads as none.
  estimate_crew_notes: crewNotes,
  job_crew_notes: crewNotes,
});
export type CrewViewRow = z.infer<typeof crewViewRowSchema>;

/**
 * Words with any price taken out. A material's name can carry Koala's own cost (the seeded
 * "Open-cell set (~$1,800/set at full yield, per board ft)", or a name the owner types), and a signed
 * job keeps the names it was priced with (readiness walk W2); a booking's or an estimator's notes can
 * carry anything. The customer's prices reach the crew in their own fields, never through words. A
 * bracketed note with a dollar amount goes; a bare amount left elsewhere goes too.
 *
 * The rules run again until nothing more comes out: joining the spaces after a $ ("$  450", or
 * no-break spaces pasted from a web page) or around an amount it took out can make a new "$ 450",
 * and one pass would leave it. The same amounts go, nothing more (the database's
 * appointment_crew_text does the same for booking text).
 */
export function withoutPrices(text: string): string {
  let out = text;
  // Each pass that changes the text makes it shorter, so this ends.
  for (let prev = ''; out !== prev; ) {
    prev = out;
    out = out
      .replace(/\s*\([^()]*\$[^()]*\)/g, '')
      .replace(/~?\$\s?\d[\d,]*(\.\d+)?(\s?\/\s?[a-z]+)?/gi, '')
      .replace(/\s{2,}/g, ' ')
      .replace(/\s+([,.;:])/g, '$1')
      .trim();
  }
  return out;
}

/** An amount written with cents, not part of a word: "2700.00", "-1,100.00" (not "R-49", "5.5", "12/31"). */
const CENTS_AMOUNT = /(^|[^0-9A-Za-z.])-?\d[\d,]*\.\d{2}(?!\d)/g;

/**
 * Words of a proposal sold in ServiceMinder as a crew reads them (lib/proposals/scope.ts): any amount
 * written with cents taken out ("2700.00": a proposal's words may carry its prices without a $; the
 * line's own price is said in its own field), then withoutPrices. The view does the same first
 * (serviceminder_crew_text).
 */
export function scopeWords(text: string | null | undefined): string {
  if (!text) return '';
  return withoutPrices(text.replace(CENTS_AMOUNT, '$1'));
}

/**
 * Notes for the crew with any price taken out of each line, keeping the line breaks the writer typed
 * (as the view's crew_notes_without_prices does). Null when nothing is left.
 */
export function notesWithoutPrices(text: string): string | null {
  const out = text
    .replace(/\r/g, '')
    .split('\n')
    .map(withoutPrices)
    .join('\n')
    .replace(/^[\s]+|[\s]+$/g, '');
  return out === '' ? null : out;
}

/** Columns of crew_actuals_view the crew app reads (the view has no cost columns at all). */
export const CREW_ACTUAL_COLUMNS =
  'id, job_id, area_id, product, actual_material_qty, actual_material_unit, actual_hours, actual_crew_size, actual_drive_minutes, actual_days, notes, entered_at, verified_at, row_version';

export const actualDbRowSchema = z.object({
  id: z.guid(),
  job_id: z.guid(),
  area_id: z.guid().nullable(),
  product: z.enum(PRODUCTS).nullable(),
  actual_material_qty: numOrNull,
  actual_material_unit: z.enum(PRODUCT_UNITS).nullable(),
  actual_hours: numOrNull,
  actual_crew_size: numOrNull,
  actual_drive_minutes: numOrNull,
  actual_days: numOrNull,
  notes: textOrNull,
  entered_at: textOrNull,
  verified_at: textOrNull,
  row_version: num.pipe(z.number().int()),
});
export type ActualDbRow = z.infer<typeof actualDbRowSchema>;

export function toServerActual(r: Omit<ActualDbRow, 'job_id' | 'verified_at'>): ServerActual {
  return {
    id: r.id,
    areaId: r.area_id,
    product: r.product,
    materialQty: r.actual_material_qty,
    materialUnit: r.actual_material_unit,
    hours: r.actual_hours,
    crewSize: r.actual_crew_size,
    driveMinutes: r.actual_drive_minutes,
    days: r.actual_days,
    notes: r.notes,
    enteredAt: r.entered_at,
    rowVersion: r.row_version,
  };
}

/**
 * crew_job_view has one row per job area; groups them back into jobs (first-seen order) with
 * areas in estimate order. Actuals and the verified flag are attached by the caller.
 */
export function groupViewRows(rows: readonly CrewViewRow[]): Array<Omit<CrewJob, 'actuals' | 'verified'>> {
  const jobs = new Map<string, Omit<CrewJob, 'actuals' | 'verified'> & { sorts: Map<string, number> }>();
  for (const r of rows) {
    let job = jobs.get(r.job_id);
    if (!job) {
      job = {
        jobId: r.job_id,
        status: r.status,
        scheduledStart: r.scheduled_start,
        scheduledDays: r.scheduled_days,
        startedAt: r.started_at,
        completedAt: r.completed_at,
        address: { street: r.street, city: r.city, zip: r.zip, lat: r.lat, lng: r.lng },
        customer: { name: `${r.first_name} ${r.last_name}`.trim(), phone: r.phone },
        signedTier: r.signed_tier,
        notes: { estimator: r.estimate_crew_notes, office: r.job_crew_notes },
        areas: [],
        sorts: new Map(),
      };
      jobs.set(r.job_id, job);
    }
    if (job.areas.some((a) => a.areaId === r.area_id)) continue;
    job.sorts.set(r.area_id, r.area_sort ?? 0);
    job.areas.push({
      areaId: r.area_id,
      name: r.area_name,
      jobType: r.job_type,
      sqft: r.sqft,
      accessLevel: r.access_level,
      removalNeeded: r.removal_needed,
      prepNotes: r.prep_notes,
      hazards: r.hazards,
      hazardDisposition: r.hazard_disposition,
      scope: r.scope,
    });
  }
  return [...jobs.values()].map(({ sorts, ...job }) => ({
    ...job,
    areas: [...job.areas].sort((a, b) => (sorts.get(a.areaId) ?? 0) - (sorts.get(b.areaId) ?? 0)),
  }));
}

// ---------------------------------------------------------------------------
// POST /api/crew/actuals
// ---------------------------------------------------------------------------

/** One actuals row as the phone sends it. Area + product, or neither (the job-level row). */
export const actualsRowSchema = z
  .object({
    id: z.guid(),
    areaId: z.guid().nullable(),
    product: z.enum(PRODUCTS).nullable(),
    materialQty: z.number().finite().min(0).max(1_000_000).nullable(),
    materialUnit: z.enum(PRODUCT_UNITS).nullable(),
    hours: z.number().finite().min(0).max(10_000).nullable(),
    crewSize: z.number().int().min(1).max(20).nullable(),
    driveMinutes: z.number().finite().min(0).max(600).nullable(),
    days: z.number().finite().min(0).max(365).nullable(),
    notes: z.string().trim().max(2000).nullable(),
    /** The server row_version this edit is based on; null when the phone has not seen the row. */
    baseVersion: z.number().int().min(1).nullable(),
  })
  .refine((r) => (r.areaId === null) === (r.product === null), { message: 'Area and product go together (or neither, for the job row)' });
export type ActualsRow = z.infer<typeof actualsRowSchema>;

export const actualsBodySchema = z
  .object({
    mutationId: z.guid(),
    jobId: z.guid(),
    rows: z.array(actualsRowSchema).max(200),
  })
  .refine((b) => new Set(b.rows.map((r) => naturalKey(r.areaId, r.product))).size === b.rows.length, {
    message: 'Each area and product appears once',
  })
  .refine((b) => new Set(b.rows.map((r) => r.id)).size === b.rows.length, { message: 'Row ids must be unique' });
export type ActualsBody = z.infer<typeof actualsBodySchema>;

/** A row the server wrote, with its new version. */
export const savedActualSchema = z.object({
  id: z.guid(),
  areaId: z.guid().nullable(),
  product: z.enum(PRODUCTS).nullable(),
  rowVersion: z.number().int(),
});
export type SavedActual = z.infer<typeof savedActualSchema>;

/**
 * 'applied': rows written (saved) and rows that changed on the server since the phone's base
 * (conflicts, with the server's values: nothing was written for them; the phone merges and
 * re-sends). 'conflict': two phones created the same row at the same moment; pull and retry.
 * 'rejected': the mutation id was already used by another user on this phone; send again under
 * a new id.
 */
export type ActualsSyncResponse =
  | { status: 'applied'; rows: number; saved: SavedActual[]; conflicts: ServerActual[]; skipped?: SkippedActual[] }
  | { status: 'locked' | 'conflict' | 'invalid' | 'error' | 'rejected'; error: string };

/** A row the server did not save: its area is no longer part of the job (the office took the quote off). */
export const skippedActualSchema = z.object({ areaId: z.guid(), product: z.enum(PRODUCTS) });
export type SkippedActual = z.infer<typeof skippedActualSchema>;

export const LOCKED_MESSAGE = 'The office already verified this job. Actuals can no longer be changed from the crew app.';

/** Same identity the database uses: unique (job_id, area_id, product), nulls not distinct. */
export function naturalKey(areaId: string | null, product: ProductCode | null): string {
  return areaId === null || product === null ? 'job' : `${areaId}|${product}`;
}

/** Wire row -> sync_job_actuals row (job_actuals column names). Costs are never sent by the crew. */
export function toDbActualRow(r: ActualsRow): Record<string, string | number | null> {
  return {
    id: r.id,
    area_id: r.areaId,
    product: r.product,
    actual_material_qty: r.materialQty,
    actual_material_unit: r.materialQty === null ? null : r.materialUnit,
    actual_hours: r.hours,
    actual_crew_size: r.crewSize,
    actual_drive_minutes: r.driveMinutes,
    actual_days: r.days,
    notes: r.notes === null || r.notes === '' ? null : r.notes,
    base_row_version: r.baseVersion,
  };
}

/** sync_job_actuals' answer (snake_case jsonb) -> the wire response. */
const dbSavedSchema = z.object({ id: z.guid(), area_id: z.guid().nullable(), product: z.enum(PRODUCTS).nullable(), row_version: z.number().int() });
export const syncActualsResultSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('applied'),
    rows: z.number(),
    saved: z.array(dbSavedSchema),
    conflicts: z.array(actualDbRowSchema.omit({ job_id: true, verified_at: true }).extend({ entered_at: textOrNull })),
    skipped: z
      .array(z.object({ area_id: z.guid(), product: z.enum(PRODUCTS) }))
      .optional()
      .transform((v) => v ?? []),
  }),
  z.object({ status: z.literal('locked') }),
  z.object({ status: z.literal('rejected'), error: z.string() }),
]);

export function fromSyncResult(r: z.infer<typeof syncActualsResultSchema>): ActualsSyncResponse {
  switch (r.status) {
    case 'applied':
      return {
        status: 'applied',
        rows: r.rows,
        saved: r.saved.map((x) => ({ id: x.id, areaId: x.area_id, product: x.product, rowVersion: x.row_version })),
        conflicts: r.conflicts.map(toServerActual),
        skipped: r.skipped.map((x) => ({ areaId: x.area_id, product: x.product })),
      };
    case 'locked':
      return { status: 'locked', error: LOCKED_MESSAGE };
    case 'rejected':
      return { status: 'rejected', error: r.error };
  }
}

// ---------------------------------------------------------------------------
// Links
// ---------------------------------------------------------------------------

/** Maps search link: coordinates when geocoded, else the address. */
export function mapsUrl(address: CrewJob['address']): string {
  const q =
    address.lat !== null && address.lng !== null
      ? `${address.lat},${address.lng}`
      : `${address.street}, ${address.city} ${address.zip}`;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;
}

/** tel: link with only dialable characters, or null. */
export function telUrl(phone: string | null): string | null {
  const digits = (phone ?? '').replace(/[^\d+]/g, '');
  return digits.replace(/\D/g, '').length >= 7 ? `tel:${digits}` : null;
}

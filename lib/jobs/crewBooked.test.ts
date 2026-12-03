// Jobs booked in ServiceMinder on the crew app: crew_booked_job_view rows -> the crew wire format.
// One card per house, never a price, and a phone that cached jobs before bookings were jobs still
// reads the answer.
import { describe, expect, it } from 'vitest';
import { crewJobSchema, crewJobsResponseSchema, crewViewRowSchema, groupViewRows } from './crew';
import { bookedJobFromRow, CREW_BOOKED_VIEW_COLUMNS, crewBookedViewRowSchema, withBookedJobs } from './crewBooked';

const JOB = '11111111-1111-4111-8111-1111111111b1';
const SIGNED = '11111111-1111-4111-8111-1111111111b2';
const AREA = '22222222-2222-4222-8222-2222222222b1';
const APPT1 = '33333333-3333-4333-8333-3333333333b1';
const APPT2 = '33333333-3333-4333-8333-3333333333b2';
const APPT3 = '33333333-3333-4333-8333-3333333333b3';

const MONEY_KEY = /price|cost|revenue|margin/i;
function keysOf(v: unknown): string[] {
  if (Array.isArray(v)) return v.flatMap(keysOf);
  if (v && typeof v === 'object') return Object.entries(v).flatMap(([k, x]) => [k, ...keysOf(x)]);
  return [];
}

/** A crew_booked_job_view row as PostgREST sends it (invented customer). */
function bookedRow(over: Record<string, unknown> = {}) {
  return {
    job_id: JOB,
    status: 'scheduled',
    scheduled_start: '2027-01-04',
    scheduled_days: 2,
    started_at: null,
    completed_at: null,
    signed: false,
    booking_flag: null,
    booking_days: ['2027-01-04', '2027-01-05'],
    appointment_ids: [APPT1, APPT2],
    starts_at: '2027-01-04T13:00:00+00:00',
    duration_minutes: 480,
    duration_text: '8 hours',
    timeframe: '8:00 AM - 9:00 AM',
    service: 'Attic Insulation',
    customer_name: 'Alex  Sample',
    phone: '(555) 010-0142',
    street: '12 Example Rd',
    street2: 'Unit 2',
    city: 'Newark',
    state: 'DE',
    zip: '19711',
    crew_parts: ['Blown cellulose R-49 ×3', 'Baffles'],
    notes: 'Dog in the yard',
    flash_message: null,
    custom_fields: { 'Attic access': 'Pull-down stairs' },
    job_crew_notes: 'Park on the street',
    ...over,
  };
}

function signedViewRow() {
  return {
    job_id: SIGNED,
    status: 'scheduled',
    scheduled_start: '2027-01-06',
    scheduled_days: 1,
    started_at: null,
    completed_at: null,
    street: '14 Example Rd',
    city: 'Newark',
    zip: '19711',
    lat: null,
    lng: null,
    first_name: 'Robin',
    last_name: 'Sample',
    phone: '(555) 010-0143',
    area_id: AREA,
    area_name: 'Main attic',
    job_type: 'attic',
    sqft: 900,
    access_level: 'easy',
    removal_needed: false,
    prep_notes: null,
    hazards: [],
    hazard_disposition: null,
    area_sort: 0,
    signed_tier: 'better',
    scope: [{ product: 'cellulose', kind: 'material', description: 'Blown cellulose', qty: 40, unit: 'bag', hours: null }],
    estimate_crew_notes: null,
    job_crew_notes: null,
  };
}

describe('crew_booked_job_view rows', () => {
  it('reads every column the route selects, and never asks for the crew id', () => {
    const cols = CREW_BOOKED_VIEW_COLUMNS.split(',').map((c) => c.trim());
    expect(cols).not.toContain('crew_id');
    expect(Object.keys(crewBookedViewRowSchema.shape).sort()).toEqual([...cols].sort());
  });

  it('a job with no Koala quote is one card built from its booking: parts are its scope, no areas', () => {
    const job = bookedJobFromRow(crewBookedViewRowSchema.parse(bookedRow()));
    expect(job).toMatchObject({
      jobId: JOB,
      status: 'scheduled',
      scheduledStart: '2027-01-04',
      scheduledDays: 2,
      address: { street: '12 Example Rd, Unit 2', city: 'Newark', zip: '19711', lat: null, lng: null },
      customer: { name: 'Alex Sample', phone: '(555) 010-0142' },
      signedTier: null,
      areas: [],
      notes: { estimator: null, office: 'Park on the street' },
    });
    expect(job.booking).toEqual({
      appointmentIds: [APPT1, APPT2],
      days: ['2027-01-04', '2027-01-05'],
      startsAt: '2027-01-04T13:00:00.000Z',
      durationMinutes: 480,
      durationText: '8 hours',
      timeframe: '8:00 AM - 9:00 AM',
      service: 'Attic Insulation',
      parts: [
        { name: 'Blown cellulose R-49', count: 3 },
        { name: 'Baffles', count: 1 },
      ],
      notes: 'Dog in the yard',
      flashMessage: null,
      customFields: [{ label: 'Attic access', value: 'Pull-down stairs' }],
      flag: null,
    });
  });

  it('never carries a price: $ amounts out of every text, money questions left out, no money key', () => {
    const row = bookedRow({
      service: 'Attic Insulation ($2,450)',
      crew_parts: ['Cellulose $1,200', '$  450 Baffles'],
      notes: 'Collect $1,850 at the end\nGate code 4411',
      flash_message: 'Balance due: $300',
      timeframe: '8-9 AM $25 fee',
      job_crew_notes: 'Bring 3 bags ($14/bag)',
      custom_fields: { 'Price quoted': '$2,450', 'Financing?': 'Yes', 'Attic access': 'Hatch ($0)' },
    });
    const job = bookedJobFromRow(crewBookedViewRowSchema.parse(row));
    const json = JSON.stringify(job);
    expect(json).not.toMatch(/\$/);
    expect(keysOf(JSON.parse(json)).filter((k) => MONEY_KEY.test(k))).toEqual([]);
    expect(job.booking?.customFields).toEqual([{ label: 'Attic access', value: 'Hatch' }]);
    expect(job.booking?.notes).toBe('Collect at the end\nGate code 4411');
  });

  it('a job whose booking was removed after it started carries the flag', () => {
    const job = bookedJobFromRow(crewBookedViewRowSchema.parse(bookedRow({ status: 'in_progress', booking_flag: 'booking_removed', booking_days: [] })));
    expect(job.booking?.flag).toBe('booking_removed');
    expect(job.booking?.days).toEqual([]);
  });
});

describe('withBookedJobs: one card per house', () => {
  const signedJobs = groupViewRows([crewViewRowSchema.parse(signedViewRow())]);

  it('a signed job keeps its scope and gains its booking; a booked job with no quote is added once', () => {
    const rows = [
      crewBookedViewRowSchema.parse(bookedRow({ job_id: SIGNED, signed: true, appointment_ids: [APPT3], booking_days: ['2027-01-06'] })),
      crewBookedViewRowSchema.parse(bookedRow()),
    ];
    const jobs = withBookedJobs(signedJobs, rows);
    expect(jobs.map((j) => j.jobId)).toEqual([SIGNED, JOB]);
    expect(jobs[0]!.areas).toHaveLength(1);
    expect(jobs[0]!.customer.name).toBe('Robin Sample');
    expect(jobs[0]!.booking?.appointmentIds).toEqual([APPT3]);
    expect(jobs[1]!.areas).toEqual([]);
    // The same row twice (a repeated page) is still one job.
    expect(withBookedJobs(signedJobs, [...rows, rows[1]!]).map((j) => j.jobId)).toEqual([SIGNED, JOB]);
  });

  it('a job with no booking is left as it was', () => {
    expect(withBookedJobs(signedJobs, [])).toEqual(signedJobs);
  });

  it('the answer reads on the phone, and a phone built before bookings were jobs reads it too', () => {
    const jobs = withBookedJobs(signedJobs, [crewBookedViewRowSchema.parse(bookedRow())]).map((j) => ({ ...j, actuals: [], verified: false }));
    const body = JSON.parse(JSON.stringify({ jobs, fetchedAt: '2027-01-04T12:00:00.000Z' }));
    const now = crewJobsResponseSchema.parse(body);
    expect(now.jobs[1]!.booking?.parts[0]).toEqual({ name: 'Blown cellulose R-49', count: 3 });
    // An older phone's schema: the same job fields with no booking (zod drops the key it does not know).
    const older = crewJobSchema.omit({ booking: true });
    for (const j of body.jobs) expect(older.safeParse(j).success).toBe(true);
  });
});

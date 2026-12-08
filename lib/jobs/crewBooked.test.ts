// Jobs booked in ServiceMinder on the crew app: crew_booked_job_view rows -> the crew wire format.
// One card per house, never a price, and a phone that cached jobs before bookings were jobs still
// reads the answer.
import { describe, expect, it } from 'vitest';
import { crewJobSchema, crewJobsResponseSchema, crewViewRowSchema, groupViewRows } from './crew';
import { bookedOnLine, dayLoadList, jobCardWhen, siteDays } from './loadList';
import {
  bookedJobFromRow,
  CREW_APP_HEADER,
  CREW_APP_READS_BOOKINGS,
  CREW_BOOKED_VIEW_COLUMNS,
  crewBookedViewRowSchema,
  crewJobsFor,
  forOlderCrewApp,
  readsBookings,
  withBookedJobs,
} from './crewBooked';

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
      perBooking: [],
    });
  });

  it('each booking still booked keeps its own days, parts and notes (a second day, a second crew)', () => {
    const row = bookedRow({
      bookings: [
        { appointment_id: APPT1, starts_at: '2027-01-04T13:00:00+00:00', days: ['2027-01-04'], duration_minutes: 480, duration_text: '8 hours', timeframe: '8:00 AM - 9:00 AM',
          service: 'Attic Insulation', crew_parts: ['Home Air Sealing', 'Fiberglass'], notes: 'Day 1: attic air sealing and blow', flash_message: null, custom_fields: {} },
        { appointment_id: APPT2, starts_at: '2027-01-05T13:00:00+00:00', days: ['2027-01-05'], duration_minutes: 480, duration_text: null, timeframe: null,
          service: 'Attic Insulation', crew_parts: ['Closed Cell 2" LP ×2', 'Baffles ($90)'], notes: 'Day 2: spray the crawlspace walls ($1,200 balance)', flash_message: 'Bring the rig', custom_fields: { 'Price quoted': '$2,450', Gate: '4411' } },
      ],
    });
    const job = bookedJobFromRow(crewBookedViewRowSchema.parse(row));
    expect(job.booking?.perBooking).toEqual([
      { days: ['2027-01-04'], startsAt: '2027-01-04T13:00:00.000Z', durationMinutes: 480, durationText: '8 hours', timeframe: '8:00 AM - 9:00 AM', service: 'Attic Insulation',
        parts: [{ name: 'Home Air Sealing', count: 1 }, { name: 'Fiberglass', count: 1 }], notes: 'Day 1: attic air sealing and blow', flashMessage: null, customFields: [], address: null },
      { days: ['2027-01-05'], startsAt: '2027-01-05T13:00:00.000Z', durationMinutes: 480, durationText: null, timeframe: null, service: 'Attic Insulation',
        parts: [{ name: 'Closed Cell 2" LP', count: 2 }, { name: 'Baffles', count: 1 }], notes: 'Day 2: spray the crawlspace walls', flashMessage: 'Bring the rig', customFields: [{ label: 'Gate', value: '4411' }], address: null },
    ]);
    expect(JSON.stringify(job)).not.toMatch(/\$/);
    // The phone reads it, and an older phone's notes have both days.
    const parsed = crewJobsResponseSchema.parse(JSON.parse(JSON.stringify({ jobs: [{ ...job, actuals: [], verified: false }], fetchedAt: '2027-01-04T12:00:00.000Z' })));
    expect(parsed.jobs[0]!.booking?.perBooking?.[1]?.notes).toBe('Day 2: spray the crawlspace walls');
    expect(forOlderCrewApp(job).notes?.estimator).toBe(
      'From the ServiceMinder booking: Attic Insulation\n' +
        'Mon, Jan 4: Parts: Home Air Sealing, Fiberglass\nDay 1: attic air sealing and blow\n' +
        'Tue, Jan 5: Parts: Closed Cell 2" LP ×2, Baffles\nHeads up: Bring the rig\nDay 2: spray the crawlspace walls\nGate: 4411',
    );
  });

  it('each booking names its own street and unit: a day at another house says which (a started job keeps the day it began on)', () => {
    const day = (appt: string, date: string, street: string | null, street2: string | null) => ({
      appointment_id: appt, starts_at: `${date}T13:00:00+00:00`, days: [date], duration_minutes: 480, duration_text: null, timeframe: null,
      service: 'Attic Insulation', street, street2, crew_parts: ['Fiberglass'], notes: null, flash_message: null, custom_fields: {},
    });
    const row = bookedRow({
      status: 'in_progress',
      booking_flag: 'changed_after_start',
      street: '48 Birch Ln',
      street2: null,
      bookings: [day(APPT1, '2027-01-04', '48 Birch Ln', null), day(APPT2, '2027-01-05', '12 Example Rd', 'Unit 2 ($50 key fee)')],
    });
    const job = bookedJobFromRow(crewBookedViewRowSchema.parse(row));
    expect(job.address.street).toBe('48 Birch Ln');
    expect(job.booking?.perBooking?.map((b) => b.address)).toEqual(['48 Birch Ln', '12 Example Rd, Unit 2']);
    // The phone reads it; a job it cached before the server sent each booking's house still reads.
    const parsed = crewJobsResponseSchema.parse(JSON.parse(JSON.stringify({ jobs: [{ ...job, actuals: [], verified: false }], fetchedAt: '2027-01-04T12:00:00.000Z' })));
    expect(parsed.jobs[0]!.booking?.perBooking?.[1]?.address).toBe('12 Example Rd, Unit 2');
    const cached = { ...job, actuals: [], verified: false, booking: { ...job.booking!, perBooking: job.booking!.perBooking!.map((b) => ({ ...b, address: undefined })) } };
    expect(crewJobSchema.parse(cached).booking?.perBooking?.[0]?.address).toBeUndefined();
    // The day at another house is on the crew's load list at that house; an older phone's notes say it.
    expect(dayLoadList([{ ...job, scheduledStart: '2027-01-04', scheduledDays: 2 }], '2027-01-05').continuing[0]).toMatchObject({
      street: '12 Example Rd, Unit 2',
    });
    expect(forOlderCrewApp(job).notes?.estimator).toContain('Tue, Jan 5: At 12 Example Rd, Unit 2');
    expect(forOlderCrewApp(job).notes?.estimator).not.toContain('At 48 Birch Ln');
    expect(JSON.stringify(job)).not.toMatch(/\$/);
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

  it('a signed job of two crews is on the reading crew’s own days (its card and its load list)', () => {
    // crew_job_view gives the whole job: Wed Jan 6 and Thu Jan 7. Crew B reads its own booking, Thursday.
    const twoDays = groupViewRows([crewViewRowSchema.parse({ ...signedViewRow(), scheduled_days: 2 })]);
    const crewB = crewBookedViewRowSchema.parse(
      bookedRow({ job_id: SIGNED, signed: true, scheduled_start: '2027-01-07', scheduled_days: 1, booking_days: ['2027-01-07'], appointment_ids: [APPT3] }),
    );
    const [job] = withBookedJobs(twoDays, [crewB]);
    expect(job).toMatchObject({ scheduledStart: '2027-01-07', scheduledDays: 1 });
    expect(job!.areas).toHaveLength(1);
    expect(siteDays(job!)).toEqual(['2027-01-07']);
    expect(dayLoadList([job!], '2027-01-06').jobs).toEqual([]);
    expect(dayLoadList([job!], '2027-01-07').jobs.map((j) => [j.day, j.days])).toEqual([[1, 1]]);
    expect(dayLoadList([job!], '2027-01-07').lines.map((l) => l.qty)).toEqual([40]);
    // A job of one crew reads as crew_job_view has it (the booked view gives the same schedule).
    const one = crewBookedViewRowSchema.parse(
      bookedRow({ job_id: SIGNED, signed: true, scheduled_start: '2027-01-06', scheduled_days: 2, booking_days: ['2027-01-06', '2027-01-07'] }),
    );
    expect(withBookedJobs(twoDays, [one])[0]).toMatchObject({ scheduledStart: '2027-01-06', scheduledDays: 2 });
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

describe('a started job ServiceMinder moved to another day and crew (crew_booked_job_view as each crew reads it)', () => {
  // Crew Alpha started a one-day install on Fri Dec 4; ServiceMinder gave the booking to Crew Bravo
  // on Wed Dec 9. The job keeps the day it began on for the office (scheduled_start in the jobs
  // table); each phone reads the days still booked.
  const started = { status: 'in_progress', started_at: '2026-12-04T12:10:00+00:00', booking_flag: 'changed_after_start', scheduled_days: 1 };
  const bravo = crewBookedViewRowSchema.parse(
    bookedRow({ ...started, scheduled_start: '2026-12-09', booking_days: ['2026-12-09'], starts_at: '2026-12-09T12:00:00+00:00' }),
  );
  const alpha = crewBookedViewRowSchema.parse(bookedRow({ ...started, scheduled_start: null, scheduled_days: null, booking_days: [] }));

  it('the crew booked for it has the house on the booked day: its card, its day list and its load list', () => {
    const [job] = withBookedJobs([], [bravo]);
    expect(siteDays(job!)).toEqual(['2026-12-09']);
    expect(dayLoadList([job!], '2026-12-04').jobs).toEqual([]);
    expect(dayLoadList([job!], '2026-12-09').jobs.map((j) => [j.customer, j.day, j.days])).toEqual([['Alex Sample', 1, 1]]);
    expect(jobCardWhen(job!, '2026-12-08')).toBe('Tomorrow · 1 day');
    // The detail says the day too, not only the time: the job's own line says when it started.
    expect(bookedOnLine(job!, '2026-12-08')).toBe('Booked on Tomorrow');
  });

  it('the crew that started it keeps the job (its actuals, its Complete) on no day of its own', () => {
    const [job] = withBookedJobs([], [alpha]);
    expect(siteDays(job!)).toEqual([]);
    expect(dayLoadList([job!], '2026-12-04').jobs).toEqual([]);
    expect(dayLoadList([job!], '2026-12-09').jobs).toEqual([]);
    expect(jobCardWhen(job!, '2026-12-08')).toBe('Started Fri, Dec 4');
    expect(bookedOnLine(job!, '2026-12-08')).toBeNull();
  });

  it('a two-day install whose first day moved is on the days still booked, never the day after its old start', () => {
    const row = crewBookedViewRowSchema.parse(
      bookedRow({ ...started, scheduled_start: '2026-12-07', scheduled_days: 2, booking_days: ['2026-12-07', '2026-12-08'] }),
    );
    const [job] = withBookedJobs([], [row]);
    expect(siteDays(job!)).toEqual(['2026-12-07', '2026-12-08']);
    expect(dayLoadList([job!], '2026-12-05').jobs).toEqual([]);
    expect(dayLoadList([job!], '2026-12-07').jobs.map((j) => [j.day, j.days])).toEqual([[1, 2]]);
    expect(dayLoadList([job!], '2026-12-08').continuing.map((j) => [j.day, j.days])).toEqual([[2, 2]]);
  });
});

describe('a crew phone still running the app from before bookings were jobs', () => {
  // That app reads a job's notes but not its booking: it keeps every other key, and drops `booking`.
  const olderApp = (job: unknown) => {
    const seen: Partial<ReturnType<typeof crewJobSchema.parse>> = { ...crewJobSchema.parse(job) };
    delete seen.booking;
    return seen;
  };

  it('gets the booking’s service, parts and notes in the notes it shows, when the job has no areas', () => {
    const job = forOlderCrewApp(bookedJobFromRow(crewBookedViewRowSchema.parse(bookedRow({ flash_message: 'Gate code 4411' }))));
    const seen = olderApp({ ...job, actuals: [], verified: false });
    expect(seen.areas).toEqual([]);
    expect(seen.notes?.estimator).toBe(
      'From the ServiceMinder booking: Attic Insulation\nParts: Blown cellulose R-49 ×3, Baffles\nHeads up: Gate code 4411\nDog in the yard\nAttic access: Pull-down stairs',
    );
    expect(seen.notes?.office).toBe('Park on the street');
  });

  it('leaves a job with its signed scope, and the app that reads bookings, as they are', () => {
    const [signed] = withBookedJobs(groupViewRows([crewViewRowSchema.parse(signedViewRow())]), [crewBookedViewRowSchema.parse(bookedRow({ job_id: SIGNED, signed: true }))]);
    expect(forOlderCrewApp(signed!)).toEqual(signed);
    const booked = bookedJobFromRow(crewBookedViewRowSchema.parse(bookedRow()));
    expect(crewJobsFor([booked], { readsBookings: true })).toEqual([booked]);
    expect(crewJobsFor([booked], { readsBookings: false })[0]?.notes?.estimator).toMatch(/^From the ServiceMinder booking: Attic Insulation/);
    expect(readsBookings(new Headers({ [CREW_APP_HEADER]: CREW_APP_READS_BOOKINGS }))).toBe(true);
    expect(readsBookings(new Headers())).toBe(false);
  });
});

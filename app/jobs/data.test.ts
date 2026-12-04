// The office jobs list reads a job booked in ServiceMinder with no Koala quote or estimate yet:
// who and where come from its booking, the price says there is none, and it is tagged booked.
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { listRowSchema, offeredForWaiting, openJobRowSchema, toListItem, toOpenBookedJob, toWaitingQuote, waitingRowSchema } from './data';

const JOB = '11111111-1111-4111-8111-1111111111c1';
const APPT1 = '33333333-3333-4333-8333-3333333333c1';
const APPT2 = '33333333-3333-4333-8333-3333333333c2';

const appointment = (over: Record<string, unknown> = {}) => ({
  id: APPT1,
  source: 'serviceminder',
  external_id: 'sm-0001',
  kind: 'install',
  status: 'scheduled',
  starts_at: '2027-01-04T13:00:00+00:00',
  service: 'Attic Insulation',
  customer_name: 'Alex  Sample',
  phone: '(555) 010-0142',
  email: 'alex.sample@example.com',
  street: '12 Example Rd',
  street2: null,
  city: 'Newark',
  state: 'DE',
  zip: '19711',
  crew: { name: 'Crew A' },
  ...over,
});

/** A jobs row as PostgREST sends the list's select (invented customer). */
const row = (over: Record<string, unknown> = {}) => ({
  id: JOB,
  status: 'scheduled',
  scheduled_start: '2027-01-04',
  scheduled_days: '2',
  completed_at: null,
  revenue: null,
  booking_flag: null,
  crew: { name: 'Crew A' },
  quote: null,
  estimate: null,
  actuals: [],
  bookings: [
    { appointment_id: APPT2, linked_at: '2026-12-01T00:00:00Z', appointment: [appointment({ id: APPT2, external_id: 'sm-0002', starts_at: '2027-01-05T13:00:00+00:00', customer_name: 'Someone Else' })] },
    { appointment_id: APPT1, linked_at: '2026-12-01T00:00:00Z', appointment: appointment() },
  ],
  ...over,
});

describe('the office jobs list: a job booked in ServiceMinder', () => {
  it('with no quote or estimate is known by its earliest booking, says it has no quote, and is tagged booked', () => {
    const item = toListItem(listRowSchema.parse(row()));
    expect(item).toMatchObject({
      id: JOB,
      customer: 'Alex Sample',
      address: '12 Example Rd, Newark 19711',
      crew: 'Crew A',
      scheduledStart: '2027-01-04',
      scheduledDays: 2,
      signedTier: null,
      signedPrice: null,
      booked: true,
      noQuote: true,
      service: 'Attic Insulation',
      bookingFlag: null,
    });
  });

  it('carries a booking flag, and says so when the booking gives no name or address', () => {
    const item = toListItem(
      listRowSchema.parse(
        row({
          status: 'in_progress',
          booking_flag: 'booking_removed',
          bookings: [{ appointment_id: APPT1, linked_at: null, appointment: appointment({ status: 'removed', customer_name: ' ', street: null, city: null, zip: null }) }],
        }),
      ),
    );
    expect(item).toMatchObject({ customer: 'No name on the booking', address: 'No address on the booking', bookingFlag: 'booking_removed', booked: true });
  });

  it('a job signed in Koala keeps its estimate’s customer and its price, and a job with no booking is not tagged', () => {
    const signed = row({
      revenue: '3200',
      quote: { signed_tier: 'better', signed_price: '3200', doc_options: null },
      estimate: { customer: { first_name: 'Robin', last_name: 'Sample' }, property: { street: '14 Example Rd', city: 'Newark', zip: '19711' } },
    });
    expect(toListItem(listRowSchema.parse(signed))).toMatchObject({ customer: 'Robin Sample', address: '14 Example Rd, Newark 19711', signedPrice: 3200, noQuote: false, booked: true });
    expect(toListItem(listRowSchema.parse({ ...signed, bookings: [] }))).toMatchObject({ booked: false, service: null, noQuote: false });
  });
});

describe('signed, waiting for a booking', () => {
  const QUOTE = '44444444-4444-4444-8444-4444444444c1';
  const EST = '55555555-5555-4555-8555-5555555555c1';
  const quoteRow = (over: Record<string, unknown> = {}) => ({
    id: QUOTE,
    version: 2,
    estimate_id: EST,
    signed_at: '2027-01-06T15:00:00Z',
    signed_price: '5200',
    signed_tier: 'better',
    estimate: {
      customer: { first_name: 'Quinn', last_name: 'Sample', phone: '(555) 010-0141', email: null },
      property: { street: '40 Example Rd', city: 'Newark', zip: '19711' },
      visits: [
        { source: 'serviceminder', external_contact_id: ' 80000041 ', kind: 'estimate' },
        { source: 'serviceminder', external_contact_id: '80000099', kind: 'install' },
      ],
    },
    job: null,
    ...over,
  });

  it('a signed quote on no job waits, with what its visits say about its ServiceMinder customer', () => {
    expect(toWaitingQuote(waitingRowSchema.parse(quoteRow()))).toMatchObject({
      quoteId: QUOTE,
      version: 2,
      customer: 'Quinn Sample',
      address: '40 Example Rd, Newark 19711',
      signedPrice: 5200,
      visitContacts: ['serviceminder:80000041'],
      cancelledJobId: null,
      match: { phone: '(555) 010-0141', street: '40 Example Rd', zip: '19711' },
    });
  });

  it('one on a job does not wait, unless ServiceMinder’s cancellation closed that job', () => {
    expect(toWaitingQuote(waitingRowSchema.parse(quoteRow({ job: { id: JOB, status: 'scheduled', cancelled_by_booking: false } })))).toBeNull();
    expect(toWaitingQuote(waitingRowSchema.parse(quoteRow({ job: [{ id: JOB, status: 'cancelled', cancelled_by_booking: false }] })))).toBeNull();
    expect(toWaitingQuote(waitingRowSchema.parse(quoteRow({ job: { id: JOB, status: 'cancelled', cancelled_by_booking: true } }))))
      .toMatchObject({ cancelledJobId: JOB });
  });

  it('one on a job the office cancelled waits once ServiceMinder no longer has any of its bookings, and no area actuals are on it', () => {
    const office = (over: Record<string, unknown>) =>
      toWaitingQuote(
        waitingRowSchema.parse(
          quoteRow({
            job: {
              id: JOB,
              status: 'cancelled',
              cancelled_by_booking: false,
              started_at: null,
              bookings: [{ appointment_id: APPT1, appointment: { kind: 'install', status: 'removed' } }],
              actuals: [],
              ...over,
            },
          }),
        ),
      );
    expect(office({})).toMatchObject({ quoteId: QUOTE, cancelledJobId: JOB, signedJobId: null });
    expect(office({ actuals: [{ id: APPT2, area_id: null }] })).toMatchObject({ cancelledJobId: JOB });
    // Still booked in ServiceMinder (Reopen it), or the crew's numbers on the quote's areas: it stays.
    expect(office({ bookings: [{ appointment_id: APPT1, appointment: { kind: 'install', status: 'scheduled' } }] })).toBeNull();
    expect(office({ actuals: [{ id: APPT2, area_id: APPT1 }] })).toBeNull();
    expect(office({ bookings: [{ appointment_id: APPT1 }] })).toBeNull();
    expect(office({ status: 'completed' })).toBeNull();
  });

  it('one on a job signed in Koala before installs followed ServiceMinder (no booking, never started, no actuals) still waits for its booking', () => {
    const before = (over: Record<string, unknown>) =>
      toWaitingQuote(waitingRowSchema.parse(quoteRow({ job: { id: JOB, status: 'scheduled', cancelled_by_booking: false, started_at: null, bookings: [], actuals: [], ...over } })));
    expect(before({})).toMatchObject({ quoteId: QUOTE, signedJobId: JOB, cancelledJobId: null });
    expect(before({ status: 'cancelled' })).toMatchObject({ signedJobId: JOB });
    // Started, with actuals, or on a booking: the job is the crew's, the quote is on it.
    expect(before({ status: 'in_progress', started_at: '2027-01-06T15:00:00Z' })).toBeNull();
    expect(before({ actuals: [{ id: APPT1 }] })).toBeNull();
    expect(before({ bookings: [{ appointment_id: APPT1 }] })).toBeNull();
  });

  it('a booked job with no quote is offered by its booking, with its ServiceMinder customers', () => {
    const job = toOpenBookedJob(
      openJobRowSchema.parse({
        id: JOB,
        status: 'scheduled',
        scheduled_start: '2027-01-04',
        crew: { name: 'Crew A' },
        bookings: [{ appointment_id: APPT1, linked_at: null, appointment: appointment({ external_contact_id: '80000041' }) }],
      }),
    );
    expect(job).toMatchObject({
      jobId: JOB,
      customer: 'Alex Sample',
      address: '12 Example Rd, Newark 19711',
      crew: 'Crew A',
      service: 'Attic Insulation',
      contacts: ['serviceminder:80000041'],
      match: { phone: '(555) 010-0142', email: 'alex.sample@example.com', street: '12 Example Rd', zip: '19711' },
      hasQuote: false,
    });
  });

  it('a booked job with a quote is offered only with more than one booking still booked (one may be a second quote’s)', () => {
    const row = (quote: string | null, n: number, removed = 0) =>
      openJobRowSchema.parse({
        id: JOB,
        status: 'scheduled',
        scheduled_start: '2027-01-04',
        quote_id: quote,
        crew: { name: 'Crew A' },
        bookings: [
          ...Array.from({ length: n }, (_, i) => ({ appointment_id: [APPT1, APPT2][i], linked_at: null, appointment: appointment({ id: [APPT1, APPT2][i] }) })),
          ...Array.from({ length: removed }, () => ({ appointment_id: APPT2, linked_at: null, appointment: appointment({ id: APPT2, status: 'removed' }) })),
        ],
      });
    expect(offeredForWaiting(row(null, 1))).toBe(true);
    expect(offeredForWaiting(row(QUOTE, 1))).toBe(false);
    expect(offeredForWaiting(row(QUOTE, 1, 1))).toBe(false);
    expect(offeredForWaiting(row(QUOTE, 2))).toBe(true);
    expect(toOpenBookedJob(row(QUOTE, 2)).hasQuote).toBe(true);
    expect(offeredForWaiting(row(null, 0))).toBe(false);
    // A completed job: offered with no quote (the install done before the visit was linked), never split.
    expect(offeredForWaiting({ ...row(null, 1), status: 'completed' })).toBe(true);
    expect(offeredForWaiting({ ...row(QUOTE, 2), status: 'completed' })).toBe(false);
  });
});

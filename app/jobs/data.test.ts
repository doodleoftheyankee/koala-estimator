// The office jobs list reads a job booked in ServiceMinder with no Koala quote or estimate yet:
// who and where come from its booking, the price says there is none, and it is tagged booked.
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { listRowSchema, toListItem } from './data';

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

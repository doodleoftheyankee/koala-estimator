// A job's ServiceMinder bookings as the office reads them. Made-up people and example streets only.
import { describe, expect, it } from 'vitest';
import { BOOKING_FLAG_TEXT, bookingFlagAction, bookingFlagText, FOLLOW_BOOKING_LABEL, followsBooking, jobBookingsSchema, shownBooking, splittableBookings } from './booked';

const appt = (id: string, over: Record<string, unknown> = {}) => ({
  appointment_id: id,
  linked_at: '2027-01-01T00:00:00Z',
  appointment: {
    id,
    source: 'serviceminder.email',
    external_id: `sm-${id.slice(-2)}`,
    external_contact_id: ' 80000001 ',
    kind: 'install',
    status: 'scheduled',
    starts_at: '2027-01-12T14:00:00Z',
    service: 'Attic Insulation',
    customer_name: 'Alex Sample',
    phone: '(555) 010-0101',
    email: null,
    street: '12 Example Rd',
    street2: null,
    city: 'Newark',
    state: 'DE',
    zip: '19711',
    crew: { name: 'Crew A' },
    ...over,
  },
});

describe('a job’s bookings', () => {
  it('know their ServiceMinder customer, the download’s and the emails’ rows alike', () => {
    const [b] = jobBookingsSchema.parse([appt('11111111-1111-4111-8111-1111111111a1')]);
    expect(b).toMatchObject({ contact: 'serviceminder:80000001', active: true, removed: false, crew: 'Crew A' });
    const [none] = jobBookingsSchema.parse([appt('11111111-1111-4111-8111-1111111111a2', { external_contact_id: null })]);
    expect(none?.contact).toBeNull();
  });

  it('show the earliest still booked, and follow ServiceMinder while one is', () => {
    const list = jobBookingsSchema.parse([
      appt('11111111-1111-4111-8111-1111111111b1', { starts_at: '2027-01-10T14:00:00Z', status: 'removed' }),
      appt('11111111-1111-4111-8111-1111111111b2', { starts_at: '2027-01-13T14:00:00Z' }),
      appt('11111111-1111-4111-8111-1111111111b3', { starts_at: '2027-01-12T14:00:00Z' }),
    ]);
    expect(shownBooking(list)?.id).toBe('11111111-1111-4111-8111-1111111111b3');
    expect(followsBooking(list)).toBe(true);
    expect(followsBooking(list.filter((b) => !b.active))).toBe(false);
  });
});

describe('a booking the office can make a job of its own (a second signed quote at the house)', () => {
  const list = jobBookingsSchema.parse([
    appt('11111111-1111-4111-8111-1111111111c1', { starts_at: '2027-01-14T14:00:00Z' }),
    appt('11111111-1111-4111-8111-1111111111c2', { starts_at: '2027-01-16T14:00:00Z' }),
    appt('11111111-1111-4111-8111-1111111111c3', { starts_at: '2027-01-15T14:00:00Z', status: 'removed' }),
  ]);
  const ids = (s: Set<string>) => [...s].sort();

  it('is any booking still booked of an open job that has another', () => {
    expect(ids(splittableBookings({ status: 'scheduled', startedAt: null, bookings: list }))).toEqual([
      '11111111-1111-4111-8111-1111111111c1',
      '11111111-1111-4111-8111-1111111111c2',
    ]);
  });

  it('never the day a started job began on, the last booking still booked, or one of a job done or cancelled', () => {
    expect(ids(splittableBookings({ status: 'in_progress', startedAt: '2027-01-14T13:00:00Z', bookings: list }))).toEqual(['11111111-1111-4111-8111-1111111111c2']);
    expect(ids(splittableBookings({ status: 'scheduled', startedAt: null, bookings: list.slice(0, 1) }))).toEqual([]);
    expect(ids(splittableBookings({ status: 'completed', startedAt: '2027-01-14T13:00:00Z', bookings: list }))).toEqual([]);
    expect(ids(splittableBookings({ status: 'cancelled', startedAt: null, bookings: list }))).toEqual([]);
  });
});

describe('a booking ServiceMinder moved after the crew started: the office follows it with one button', () => {
  it('offers Set back to Scheduled (follow ServiceMinder) when the office may set the job back', () => {
    expect(bookingFlagAction('changed_after_start', ['completed', 'scheduled', 'cancelled'])).toEqual({ status: 'scheduled', label: FOLLOW_BOOKING_LABEL });
    expect(FOLLOW_BOOKING_LABEL).toBe('Set back to Scheduled (follow ServiceMinder)');
    expect(BOOKING_FLAG_TEXT.changed_after_start.body).toMatch(/Set back to Scheduled/);
  });
  it('a completed job says what the crew sees: the booking changed after Complete is a booked install or a job of its own, no Set back', () => {
    const done = bookingFlagText('changed_after_start', 'completed');
    expect(done.title).toBe('The booking changed after the crew tapped Complete');
    expect(done.body).toMatch(/booked install/);
    expect(done.body).toMatch(/job of its own/);
    expect(done.body).not.toMatch(/Set back to Scheduled|the house is on the days still booked/);
    expect(bookingFlagAction('changed_after_start', ['in_progress', 'cancelled'])).toBeNull();
    // A job under way, and a booking removed, read as before.
    expect(bookingFlagText('changed_after_start', 'in_progress')).toEqual(BOOKING_FLAG_TEXT.changed_after_start);
    expect(bookingFlagText('changed_after_start', 'scheduled')).toEqual(BOOKING_FLAG_TEXT.changed_after_start);
    expect(bookingFlagText('booking_removed', 'completed')).toEqual(BOOKING_FLAG_TEXT.booking_removed);
  });
  it('none when the job cannot go back to scheduled, or for a booking removed from ServiceMinder', () => {
    expect(bookingFlagAction('changed_after_start', ['in_progress', 'cancelled'])).toBeNull();
    expect(bookingFlagAction('booking_removed', ['completed', 'scheduled', 'cancelled'])).toBeNull();
    expect(bookingFlagAction(null, ['completed', 'scheduled', 'cancelled'])).toBeNull();
  });
});

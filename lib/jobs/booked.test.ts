// A job's ServiceMinder bookings as the office reads them. Made-up people and example streets only.
import { describe, expect, it } from 'vitest';
import { followsBooking, jobBookingsSchema, shownBooking } from './booked';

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

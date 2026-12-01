// The estimator's booked visits on the field app's home: business-day groups, what each card says,
// and what its button does. Made-up people, 555 numbers and streets only.
import { describe, expect, it } from 'vitest';
import type { FieldAppointment } from '@/lib/appointments/wire';
import {
  addressLine,
  appointmentAction,
  appointmentGroupOf,
  asOfLine,
  callLabel,
  callUrl,
  directionsUrl,
  durationLabel,
  fieldAppointmentWindow,
  groupAppointments,
  localEstimatesByAppointment,
  missingEstimateNotice,
  STALE_AFTER_MS,
  upcomingCount,
  whenLine,
} from './appointments';

const TODAY = '2026-12-01';

function visit(id: string, startsAt: string, localDay: string, over: Partial<FieldAppointment> = {}): FieldAppointment {
  return {
    id,
    startsAt,
    localDay,
    durationMinutes: 60,
    durationText: '1 hour',
    timeframe: null,
    service: 'Evaluation',
    customer: { name: 'Pat Example', firstName: 'Pat', lastName: 'Example', phone: '555-010-2030', email: null },
    address: { street: '12 Sample Lane', street2: '', city: 'Springfield', state: 'IL', zip: '62701' },
    notes: null,
    flashMessage: null,
    customFields: [],
    estimateId: null,
    ...over,
  };
}

const id = (n: number) => `a7000000-0000-0000-0000-00000000000${n}`;

describe('fieldAppointmentWindow (what GET /api/field/appointments sends)', () => {
  it('is the start of today to the start of the 8th day after, business days', () => {
    expect(fieldAppointmentWindow(new Date('2026-12-01T15:00:00Z'))).toEqual({ from: '2026-12-01T05:00:00.000Z', to: '2026-12-09T05:00:00.000Z' });
  });

  it("late in the evening it is still the business day's (not UTC's) today", () => {
    // 10:30 PM Eastern on Dec 1 is already Dec 2 in UTC.
    expect(fieldAppointmentWindow(new Date('2026-12-02T03:30:00Z')).from).toBe('2026-12-01T05:00:00.000Z');
  });

  it('across a clock change, each bound is that day\'s local midnight', () => {
    // Clocks go forward on 2026-03-08: the window ends at midnight EDT.
    expect(fieldAppointmentWindow(new Date('2026-03-05T17:00:00Z'))).toEqual({ from: '2026-03-05T05:00:00.000Z', to: '2026-03-13T04:00:00.000Z' });
  });
});

describe('groups', () => {
  it('Today, Tomorrow, Later this week; a past day is not shown', () => {
    expect(appointmentGroupOf('2026-12-01', TODAY)).toBe('today');
    expect(appointmentGroupOf('2026-12-02', TODAY)).toBe('tomorrow');
    expect(appointmentGroupOf('2026-12-03', TODAY)).toBe('later');
    expect(appointmentGroupOf('2026-12-08', TODAY)).toBe('later');
    expect(appointmentGroupOf('2026-11-30', TODAY)).toBeNull();
    expect(appointmentGroupOf('soon', TODAY)).toBeNull();
    // Across a month and a year.
    expect(appointmentGroupOf('2027-01-01', '2026-12-31')).toBe('tomorrow');
  });

  it('puts the visits in time order within each group and leaves out empty groups', () => {
    const items = [
      visit(id(4), '2026-12-03T19:00:00.000Z', '2026-12-03'),
      visit(id(2), '2026-12-01T19:00:00.000Z', '2026-12-01'),
      visit(id(1), '2026-12-01T14:00:00.000Z', '2026-12-01'),
      visit(id(9), '2026-11-30T14:00:00.000Z', '2026-11-30'), // yesterday: a copy from days ago
      visit(id(5), '2026-12-03T14:00:00.000Z', '2026-12-03'),
    ];
    const groups = groupAppointments(items, TODAY);
    expect(groups.map((g) => [g.key, g.label, g.items.map((a) => a.id)])).toEqual([
      ['today', 'Today', [id(1), id(2)]],
      ['later', 'Later this week', [id(5), id(4)]],
    ]);
    expect(upcomingCount(items, TODAY)).toBe(4);
    expect(groupAppointments([], TODAY)).toEqual([]);
  });

  it("a visit just after midnight belongs to the day the server named (the business day)", () => {
    // 12:30 AM Eastern on Dec 2 is 05:30 UTC: tomorrow, not today.
    const late = visit(id(3), '2026-12-02T05:30:00.000Z', '2026-12-02');
    expect(groupAppointments([late], TODAY).map((g) => g.key)).toEqual(['tomorrow']);
  });
});

describe('what a card says', () => {
  it('the time and how long, with the day for a visit after tomorrow', () => {
    expect(whenLine(visit(id(1), '2026-12-01T14:00:00.000Z', '2026-12-01'), TODAY)).toBe('9:00 AM · 1 hour');
    expect(whenLine(visit(id(1), '2026-12-02T17:15:00.000Z', '2026-12-02', { durationText: null, durationMinutes: 90 }), TODAY)).toBe('12:15 PM · 1 h 30 min');
    expect(whenLine(visit(id(1), '2026-12-03T14:00:00.000Z', '2026-12-03', { durationText: null, durationMinutes: null }), TODAY)).toBe('Thu, Dec 3 · 9:00 AM');
  });

  it('the length as the booking wrote it, else from the minutes', () => {
    expect(durationLabel({ durationText: ' 1 hour 30 mins ', durationMinutes: 90 })).toBe('1 hour 30 mins');
    expect(durationLabel({ durationText: null, durationMinutes: 45 })).toBe('45 min');
    expect(durationLabel({ durationText: '', durationMinutes: 120 })).toBe('2 h');
    expect(durationLabel({ durationText: null, durationMinutes: 0 })).toBeNull();
    expect(durationLabel({ durationText: null, durationMinutes: null })).toBeNull();
  });

  it('the street (with the unit) and the town', () => {
    const a = visit(id(1), '2026-12-01T14:00:00.000Z', TODAY).address;
    expect(addressLine(a)).toBe('12 Sample Lane · Springfield');
    expect(addressLine({ ...a, street2: 'Apt 4' })).toBe('12 Sample Lane, Apt 4 · Springfield');
    expect(addressLine({ ...a, street: '' })).toBe('Springfield');
    expect(addressLine({ street: '', street2: '', city: '', state: '', zip: '' })).toBeNull();
  });

  it('Directions searches the address; Call dials the customer', () => {
    const a = visit(id(1), '2026-12-01T14:00:00.000Z', TODAY);
    expect(directionsUrl(a.address)).toBe(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent('12 Sample Lane, Springfield, IL 62701')}`);
    expect(directionsUrl({ street: '', street2: '', city: '', state: 'IL', zip: '62701' })).toBeNull();
    expect(callUrl(a)).toBe('tel:5550102030');
    expect(callUrl({ customer: { ...a.customer, phone: null } })).toBeNull();
    expect(callUrl({ customer: { ...a.customer, phone: 'n/a' } })).toBeNull();
    expect(callLabel(a)).toBe('Call Pat');
    expect(callLabel({ customer: { ...a.customer, firstName: '' } })).toBe('Call the customer');
  });
});

describe('Start estimate or Open estimate', () => {
  const est = (eid: string, appointmentId: string | null | undefined, updatedAt: string) => ({ id: eid, updatedAt, draft: { appointmentId } });

  it("opens this phone's estimate started from the visit (the latest when it was started twice)", () => {
    const local = localEstimatesByAppointment([
      est('e1', id(1), '2026-12-01T14:05:00.000Z'),
      est('e2', id(1), '2026-12-01T14:20:00.000Z'),
      est('e3', null, '2026-12-01T15:00:00.000Z'),
      est('e4', undefined, '2026-12-01T15:00:00.000Z'), // saved before booked visits
      est('e5', id(2), '2026-12-01T13:00:00.000Z'),
    ]);
    expect([...local]).toEqual([
      [id(1), 'e2'],
      [id(2), 'e5'],
    ]);
    expect(appointmentAction({ id: id(1), estimateId: null }, local)).toEqual({ kind: 'open', estimateId: 'e2' });
  });

  it("else the estimate the office's copy is linked to, else a new one", () => {
    const none = new Map<string, string>();
    expect(appointmentAction({ id: id(3), estimateId: 'b7000000-0000-0000-0000-000000000001' }, none)).toEqual({
      kind: 'open',
      estimateId: 'b7000000-0000-0000-0000-000000000001',
    });
    expect(appointmentAction({ id: id(3), estimateId: null }, none)).toEqual({ kind: 'start' });
  });
});

describe('an estimate the phone could not open', () => {
  it('with signal and Koala answering, it is not one this phone may open: says so and offers a new one', () => {
    expect(missingEstimateNotice({ online: true, reachable: true })).toEqual({
      text: 'The estimate linked to this visit cannot be opened on this phone (it may be another estimator’s). Start your own estimate for the visit.',
      offerStart: true,
    });
  });
  it('with no signal, or Koala not answering, it is only not downloaded yet', () => {
    const later = { text: 'The estimate for this visit is not on this phone yet. Open it again when you have signal.', offerStart: false };
    expect(missingEstimateNotice({ online: false, reachable: true })).toEqual(later);
    expect(missingEstimateNotice({ online: true, reachable: false })).toEqual(later);
  });
});

describe('as of', () => {
  const fetchedAt = '2026-12-01T13:02:00.000Z';
  const at = Date.parse(fetchedAt);

  it('offline, the list says when it was downloaded', () => {
    expect(asOfLine(fetchedAt, { online: false, now: at + 60_000 })).toBe('Booked visits as of Dec 1 · 8:02 AM');
  });

  it('with signal, only when the copy is old (Koala not answering)', () => {
    expect(asOfLine(fetchedAt, { online: true, now: at + 60_000 })).toBeNull();
    expect(asOfLine(fetchedAt, { online: true, now: at + STALE_AFTER_MS + 1 })).toBe('Booked visits as of Dec 1 · 8:02 AM');
    expect(asOfLine(null, { online: false, now: at })).toBeNull();
    expect(asOfLine('garbage', { online: false, now: at })).toBeNull();
  });
});

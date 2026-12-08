// The crew's booked installs on the phone: the window the route reads, the phone's copy (replaced
// whole, read through the price stripper again, purged for anyone else) and what a card says.
// Made-up customers, 555 phones and fake streets only.
import { describe, expect, it } from 'vitest';
import type { CrewAppointment } from '@/lib/appointments/wire';
import {
  arrivalLine,
  bookedInstallsText,
  CREW_APPOINTMENT_DAYS,
  crewAddressLine,
  crewAppointmentKeysToPurge,
  crewAppointmentsCopy,
  crewAppointmentsKey,
  crewAppointmentsOn,
  crewAppointmentWindow,
  crewAsOfLine,
  crewCallLabel,
  crewCallUrl,
  crewDirectionsUrl,
  crewDurationLabel,
  crewListParts,
  crewWhenLine,
  groupCrewAppointments,
  partCountText,
  readCachedCrewAppointments,
  STALE_AFTER_MS,
  unlinkedCrewAppointments,
  upcomingCrewAppointments,
} from './crewAppointments';

const DOLLARS = /\$\s?\d/;

function appt(over: Partial<CrewAppointment> = {}): CrewAppointment {
  return {
    id: 'a7000000-0000-4000-8000-000000000001',
    startsAt: '2026-12-01T13:15:00.000Z', // 8:15 AM Eastern
    localDay: '2026-12-01',
    durationMinutes: 120,
    durationText: '2 hours',
    timeframe: '8:00 AM - 10:00 AM',
    service: 'Residential Retrofit',
    customer: { name: 'Robin Sample', phone: '(555) 010-0144' },
    address: { street: '18 Pretend Ave', street2: 'Unit 2', city: 'Testville', state: 'PA', zip: '19001', lat: null, lng: null },
    parts: [
      { name: 'Closed Cell 2" LP', count: 3 },
      { name: 'Air Sealing', count: 1 },
    ],
    notes: 'Side door is open.',
    flashMessage: 'Dog in the yard',
    customFields: [{ label: 'Attic access', value: 'Pull-down stairs' }],
    ...over,
  };
}

describe('the window GET /api/crew/appointments reads', () => {
  it('is the start of today to the start of the 8th day after, business days', () => {
    expect(CREW_APPOINTMENT_DAYS).toBe(8);
    expect(crewAppointmentWindow(new Date('2026-12-01T15:00:00Z'))).toEqual({
      from: '2026-12-01T05:00:00.000Z',
      to: '2026-12-09T05:00:00.000Z',
    });
  });

  it('just after midnight in the business zone is already the new day (not the server\'s UTC day)', () => {
    // 00:30 Eastern on Dec 2 is 05:30 UTC; 23:30 Eastern on Dec 1 is 04:30 UTC on Dec 2.
    expect(crewAppointmentWindow(new Date('2026-12-02T05:30:00Z')).from).toBe('2026-12-02T05:00:00.000Z');
    expect(crewAppointmentWindow(new Date('2026-12-02T04:30:00Z')).from).toBe('2026-12-01T05:00:00.000Z');
  });

  it('follows the clocks across a DST change (the window\'s ends are local midnights)', () => {
    // Clocks go forward on Mar 8, 2026: midnight on Mar 5 is UTC-5, midnight on Mar 13 is UTC-4.
    const w = crewAppointmentWindow(new Date('2026-03-05T17:00:00Z'));
    expect(w.from).toBe('2026-03-05T05:00:00.000Z');
    expect(w.to).toBe('2026-03-13T04:00:00.000Z');
  });
});

describe("the phone's copy", () => {
  const ME = '00000000-0000-4000-8000-0000000007a5';
  const OTHER = '00000000-0000-4000-8000-0000000007a6';

  it('is one meta row per person', () => {
    expect(crewAppointmentsKey(ME)).toBe(`appointments:${ME}`);
  });

  it('is replaced whole by an answer: an install that left the list is gone', () => {
    const before = { items: [appt(), appt({ id: 'a7000000-0000-4000-8000-000000000002' })], fetchedAt: '2026-12-01T12:00:00.000Z' };
    const after = crewAppointmentsCopy({ appointments: [appt()], fetchedAt: '2026-12-01T13:00:00.000Z' });
    expect(after).toEqual({ items: [appt()], fetchedAt: '2026-12-01T13:00:00.000Z' });
    expect(after.items).not.toContainEqual(before.items[1]);
    expect(crewAppointmentsCopy({ appointments: [], fetchedAt: '2026-12-01T14:00:00.000Z' })).toEqual({ items: [], fetchedAt: '2026-12-01T14:00:00.000Z' });
  });

  it('reads back through the price stripper, and nothing when it does not read', () => {
    const stored = {
      items: [
        {
          ...appt(),
          service: 'Retrofit $4,500',
          notes: 'Deposit $1,200 paid',
          flashMessage: '$50',
          parts: [{ name: 'Batts $0.85/sqft', count: 2 }],
          customFields: [
            { label: 'Price quoted', value: '1,450' },
            { label: 'Gate', value: 'code 4321 ($5 fee)' },
          ],
          price: 4500,
        },
      ],
      fetchedAt: '2026-12-01T12:00:00.000Z',
    };
    const read = readCachedCrewAppointments(stored);
    expect(read?.items[0]).toMatchObject({
      service: 'Retrofit',
      notes: 'Deposit paid',
      flashMessage: null,
      parts: [{ name: 'Batts', count: 2 }],
      customFields: [{ label: 'Gate', value: 'code 4321' }],
    });
    expect(JSON.stringify(read)).not.toMatch(DOLLARS);
    expect(JSON.stringify(read)).not.toMatch(/price/i);
    expect(readCachedCrewAppointments(undefined)).toBeNull();
    expect(readCachedCrewAppointments({ items: [{ id: 'x' }], fetchedAt: 'now' })).toBeNull();
    expect(readCachedCrewAppointments({ items: [] })).toBeNull();
  });

  it("purges everyone else's copy when a person signs in, and only those", () => {
    const keys = ['profile', 'alwaysBring', `load:${ME}:2026-12-01`, `appointments:${ME}`, `appointments:${OTHER}`, 'appointments:'];
    expect(crewAppointmentKeysToPurge(keys, ME)).toEqual([`appointments:${OTHER}`, 'appointments:']);
    expect(crewAppointmentKeysToPurge(keys, OTHER)).toEqual([`appointments:${ME}`, 'appointments:']);
    expect(crewAppointmentKeysToPurge(['profile'], ME)).toEqual([]);
  });
});

describe('days', () => {
  const TODAY = '2026-12-01';
  const a = appt({ id: 'a7000000-0000-4000-8000-00000000000a', startsAt: '2026-12-01T19:00:00.000Z', localDay: TODAY });
  const b = appt({ id: 'a7000000-0000-4000-8000-00000000000b', startsAt: '2026-12-01T13:00:00.000Z', localDay: TODAY });
  const c = appt({ id: 'a7000000-0000-4000-8000-00000000000c', startsAt: '2026-12-02T13:00:00.000Z', localDay: '2026-12-02' });
  const d = appt({ id: 'a7000000-0000-4000-8000-00000000000d', startsAt: '2026-12-04T13:00:00.000Z', localDay: '2026-12-04' });
  const past = appt({ id: 'a7000000-0000-4000-8000-00000000000e', startsAt: '2026-11-30T13:00:00.000Z', localDay: '2026-11-30' });

  it('groups today and later by business day, in time order, leaving past days out', () => {
    const groups = groupCrewAppointments([d, past, a, c, b], TODAY);
    expect(groups.map((g) => [g.day, g.label, g.items.map((x) => x.id.slice(-1))])).toEqual([
      ['2026-12-01', 'Today', ['b', 'a']],
      ['2026-12-02', 'Tomorrow', ['c']],
      ['2026-12-04', 'Fri, Dec 4', ['d']],
    ]);
    expect(upcomingCrewAppointments([past], TODAY)).toEqual([]);
    expect(upcomingCrewAppointments([a], 'not a day')).toEqual([]);
  });

  it("an install's day is the business day the server worked out, not the phone's zone", () => {
    // 11:30 PM Eastern on Dec 1 is Dec 2 in UTC: still tonight.
    const late = appt({ startsAt: '2026-12-02T04:30:00.000Z', localDay: TODAY });
    expect(groupCrewAppointments([late], TODAY).map((g) => g.label)).toEqual(['Today']);
  });

  it('shows the Load list for a job or an install today or tomorrow, and "No jobs" only with neither', () => {
    expect(crewListParts(0, [], TODAY)).toEqual({ loadList: false, emptyState: true });
    expect(crewListParts(2, [], TODAY)).toEqual({ loadList: true, emptyState: false });
    expect(crewListParts(0, [a], TODAY)).toEqual({ loadList: true, emptyState: false });
    expect(crewListParts(0, [c], TODAY)).toEqual({ loadList: true, emptyState: false });
    // Only an install later in the week: its card shows, with nothing to load yet and no "No jobs" above it.
    expect(crewListParts(0, [d], TODAY)).toEqual({ loadList: false, emptyState: false });
  });

  it("gives the Load list one day's installs", () => {
    expect(crewAppointmentsOn([d, a, c, b], TODAY).map((x) => x.id.slice(-1))).toEqual(['b', 'a']);
    expect(crewAppointmentsOn([d, a], '2026-12-03')).toEqual([]);
  });
});

describe('what a card says', () => {
  it('the start time in the business zone and how long it is', () => {
    expect(crewWhenLine(appt())).toBe('8:15 AM · 2 hours');
    expect(crewWhenLine(appt({ durationText: null, durationMinutes: 90 }))).toBe('8:15 AM · 1 h 30 min');
    expect(crewWhenLine(appt({ durationText: null, durationMinutes: null }))).toBe('8:15 AM');
    expect(crewDurationLabel({ durationText: ' ', durationMinutes: 45 })).toBe('45 min');
    expect(crewDurationLabel({ durationText: null, durationMinutes: 120 })).toBe('2 h');
    expect(crewDurationLabel({ durationText: null, durationMinutes: 0 })).toBeNull();
  });

  it('the arrival window the customer was given', () => {
    expect(arrivalLine(appt())).toBe('Arrival 8:00 AM - 10:00 AM');
    expect(arrivalLine(appt({ timeframe: null }))).toBeNull();
    expect(arrivalLine(appt({ timeframe: '  ' }))).toBeNull();
  });

  it('street and town, Directions and Call', () => {
    const x = appt();
    expect(crewAddressLine(x.address)).toBe('18 Pretend Ave, Unit 2 · Testville');
    expect(crewAddressLine({ ...x.address, street: '', street2: '', city: '' })).toBeNull();
    expect(crewDirectionsUrl(x.address)).toBe(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent('18 Pretend Ave, Testville, PA 19001')}`);
    expect(crewDirectionsUrl({ ...x.address, street: '', city: '' })).toBeNull();
    expect(crewDirectionsUrl({ ...x.address, street: '', city: '', lat: 40.1, lng: -75.2 })).toContain(encodeURIComponent('40.1,-75.2'));
    expect(crewCallUrl(x)).toBe('tel:5550100144');
    expect(crewCallUrl(appt({ customer: { name: 'Robin Sample', phone: null } }))).toBeNull();
    expect(crewCallLabel(x)).toBe('Call Robin');
    expect(crewCallLabel(appt({ customer: { name: 'Sample, Robin', phone: null } }))).toBe('Call Robin');
    expect(crewCallLabel(appt({ customer: { name: '', phone: null } }))).toBe('Call the customer');
  });

  it('how many times the booking lists a part, and the day line', () => {
    expect(partCountText({ count: 3 })).toBe('×3');
    expect(partCountText({ count: 1 })).toBeNull();
    expect(bookedInstallsText(1)).toBe('1 booked install');
    expect(bookedInstallsText(2)).toBe('2 booked installs');
  });

  it('says how old the list is when the phone shows its own copy', () => {
    const fetchedAt = '2026-12-01T13:02:00.000Z';
    const at = Date.parse(fetchedAt);
    expect(crewAsOfLine(fetchedAt, { online: false, now: at })).toBe('Booked installs as of Dec 1 · 8:02 AM');
    expect(crewAsOfLine(fetchedAt, { online: true, now: at + 60_000 })).toBeNull();
    expect(crewAsOfLine(fetchedAt, { online: true, now: at + STALE_AFTER_MS + 1 })).toBe('Booked installs as of Dec 1 · 8:02 AM');
    expect(crewAsOfLine(null, { online: false, now: at })).toBeNull();
    expect(crewAsOfLine('yesterday', { online: false, now: at })).toBeNull();
  });
});

describe('a booking that is part of a job is that job only (one card per house)', () => {
  const A = 'a7000000-0000-4000-8000-0000000000b1';
  const B = 'a7000000-0000-4000-8000-0000000000b2';
  const booking = (ids: string[]) => ({ appointmentIds: ids });

  it('leaves out the installs the phone has as jobs, and keeps the rest in order', () => {
    const items = [appt({ id: A }), appt({ id: B, startsAt: '2026-12-01T15:00:00.000Z' })];
    expect(unlinkedCrewAppointments(items, [{ booking: booking([A]) }]).map((a) => a.id)).toEqual([B]);
    expect(unlinkedCrewAppointments(items, [{ booking: booking([A, B]) }])).toEqual([]);
  });

  it('jobs without a booking, and jobs cached before bookings were jobs, leave every install', () => {
    const items = [appt({ id: A }), appt({ id: B })];
    expect(unlinkedCrewAppointments(items, [{}, { booking: null }]).map((a) => a.id)).toEqual([A, B]);
  });

  it('the Load list counts the day’s jobs plus only the installs that are not jobs', () => {
    const items = [appt({ id: A }), appt({ id: B })];
    const left = unlinkedCrewAppointments(items, [{ booking: booking([A]) }]);
    expect(crewAppointmentsOn(left, '2026-12-01')).toHaveLength(1);
    expect(bookedInstallsText(crewAppointmentsOn(left, '2026-12-01').length)).toBe('1 booked install');
  });
});

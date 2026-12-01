// The crew's booked installs on the crew app, rendered from the phone's copy as they first paint:
// by day, each with its time, customer, address, Directions and Call (48 px), service, parts with
// how many times the booking lists them, the flash message, notes and answers as crew notes, the
// "as of" line with no signal, and never a price. Made-up customers, 555 phones, fake streets.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { crewAppointmentsResponseSchema, type CrewAppointment } from '@/lib/appointments/wire';
import { readCachedCrewAppointments, type CachedCrewAppointments } from '@/lib/jobs/crewAppointments';
import { CrewAppointments } from './CrewAppointments';

const TODAY = '2026-12-01';
const FETCHED = '2026-12-01T13:02:00.000Z';

function appt(over: Partial<CrewAppointment> = {}): CrewAppointment {
  return {
    id: 'a7000000-0000-4000-8000-000000000001',
    startsAt: '2026-12-01T13:15:00.000Z', // 8:15 AM Eastern
    localDay: TODAY,
    durationMinutes: 120,
    durationText: '2 hours',
    timeframe: '8:00 AM - 10:00 AM',
    service: 'Residential Retrofit',
    customer: { name: 'Robin Sample', phone: '(555) 010-0144' },
    address: { street: '18 Pretend Ave', street2: '', city: 'Testville', state: 'PA', zip: '19001', lat: null, lng: null },
    parts: [
      { name: 'Closed Cell 2" LP', count: 3 },
      { name: 'Air Sealing', count: 1 },
    ],
    notes: 'Side door is open.\nPark on the left.',
    flashMessage: 'Dog in the yard',
    customFields: [{ label: 'Attic access', value: 'Pull-down stairs' }],
    ...over,
  };
}

const render = (cache: CachedCrewAppointments | null, opts: { online?: boolean; now?: number } = {}) =>
  renderToStaticMarkup(
    createElement(CrewAppointments, { cache, today: TODAY, online: opts.online ?? true, now: opts.now ?? Date.parse(FETCHED) + 60_000 }),
  );
const words = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&');

describe('crew booked installs', () => {
  it('shows each install by day with its time, length, arrival window, customer, address and service', () => {
    const tomorrow = appt({ id: 'a7000000-0000-4000-8000-000000000002', startsAt: '2026-12-02T14:00:00.000Z', localDay: '2026-12-02', customer: { name: 'Lee Pretend', phone: null } });
    const later = appt({ id: 'a7000000-0000-4000-8000-000000000003', startsAt: '2026-12-04T14:00:00.000Z', localDay: '2026-12-04', customer: { name: 'Sam Madeup', phone: null } });
    const html = render({ items: [later, tomorrow, appt()], fetchedAt: FETCHED });
    const text = words(html);
    expect(text).toContain('Booked installs');
    expect(text).toMatch(/Booked installs 3 /);
    // Today, Tomorrow, then the date, in that order.
    const order = ['Today', 'Robin Sample', 'Tomorrow', 'Lee Pretend', 'Fri, Dec 4', 'Sam Madeup'].map((w) => text.indexOf(w));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(text).toContain('8:15 AM · 2 hours · Arrival 8:00 AM - 10:00 AM');
    expect(text).toContain('18 Pretend Ave · Testville');
    expect(text).toContain('Residential Retrofit');
  });

  it('gives Directions and Call as 48 px buttons, and says when there is no phone', () => {
    const html = render({ items: [appt(), appt({ id: 'a7000000-0000-4000-8000-000000000002', customer: { name: 'Lee Pretend', phone: null } })], fetchedAt: FETCHED });
    expect(html).toContain(`href="https://www.google.com/maps/search/?api=1&amp;query=${encodeURIComponent('18 Pretend Ave, Testville, PA 19001')}"`);
    expect(html).toContain('href="tel:5550100144"');
    expect(words(html)).toContain('Call Robin');
    expect(words(html)).toContain('No phone on file');
    const call = /<a[^>]*href="tel:[^"]*"[^>]*>/.exec(html)?.[0] ?? '';
    expect(call).toMatch(/min-h-12/);
  });

  it('lists the parts with how many times the booking lists them, then the flash message, notes and answers as crew notes', () => {
    const html = render({ items: [appt()], fetchedAt: FETCHED });
    const text = words(html);
    expect(text).toContain('Parts');
    expect(text).toMatch(/Closed Cell 2" LP ×3 , listed 3 times/);
    expect(text).toContain('Air Sealing');
    expect(text).not.toContain('×1');
    expect(html).toContain('role="note" aria-label="Heads up"');
    expect(text).toContain('Dog in the yard');
    expect(html).toContain('role="note" aria-label="Booking notes"');
    expect(html).toContain('Side door is open.\nPark on the left.');
    expect(html).toContain('role="note" aria-label="Attic access"');
    expect(text).toContain('Pull-down stairs');
    // Flash message before the notes, the notes before the answers.
    expect(text.indexOf('Dog in the yard')).toBeLessThan(text.indexOf('Side door is open.'));
    expect(text.indexOf('Side door is open.')).toBeLessThan(text.indexOf('Pull-down stairs'));
  });

  it('never shows a price: what the server sent is read through the stripper, money questions and all', () => {
    const sent = crewAppointmentsResponseSchema.parse({
      appointments: [
        {
          ...appt(),
          service: 'Residential Retrofit ($4,500 package)',
          parts: [
            { name: 'Closed Cell 2" LP $1,200', count: 2 },
            { name: '$99', count: 1 },
          ],
          notes: 'Customer paid a $1,200 deposit (about $450 left).',
          flashMessage: 'Collect $200 at the door',
          customFields: [
            { label: 'Price quoted', value: '1,450' },
            { label: 'Financing plan', value: '12 months' },
            { label: 'Gate', value: 'code 4321' },
          ],
        },
      ],
      fetchedAt: FETCHED,
    });
    const html = render(readCachedCrewAppointments({ items: sent.appointments, fetchedAt: sent.fetchedAt }));
    const text = words(html);
    expect(html).not.toMatch(/\$\s?\d/);
    expect(text).not.toMatch(/price|financ|1,450/i);
    expect(text).toContain('Customer paid a deposit.');
    expect(text).toContain('Collect at the door');
    expect(text).toContain('Closed Cell 2" LP');
    expect(text).toContain('Gate');
  });

  it('says "as of" when the phone shows its own copy with no signal, not while it is fresh online', () => {
    expect(words(render({ items: [appt()], fetchedAt: FETCHED }, { online: false }))).toContain('Booked installs as of Dec 1 · 8:02 AM');
    expect(words(render({ items: [appt()], fetchedAt: FETCHED }, { online: true }))).not.toContain('as of');
  });

  it('shows nothing with no copy, none booked, or only past days', () => {
    expect(render(null)).toBe('');
    expect(render({ items: [], fetchedAt: FETCHED })).toBe('');
    expect(render({ items: [appt({ localDay: '2026-11-30', startsAt: '2026-11-30T14:00:00.000Z' })], fetchedAt: FETCHED })).toBe('');
  });

  it('works with what the booking leaves out: no name, address, service, parts or notes', () => {
    const bare = appt({
      durationText: null,
      durationMinutes: null,
      timeframe: null,
      service: '',
      customer: { name: '', phone: null },
      address: { street: '', street2: '', city: '', state: '', zip: '', lat: null, lng: null },
      parts: [],
      notes: null,
      flashMessage: null,
      customFields: [],
    });
    const html = render({ items: [bare], fetchedAt: FETCHED });
    const text = words(html);
    expect(text).toContain('8:15 AM');
    expect(text).toContain('No name on the booking');
    expect(text).toContain('No address on the booking');
    expect(text).toContain('No address');
    expect(text).not.toContain('Parts');
    expect(html).not.toContain('role="note"');
    expect(html).not.toContain('maps');
  });
});

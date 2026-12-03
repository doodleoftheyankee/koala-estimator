// The booked visits on the field app's home, rendered from the phone's copy as it first paints:
// This week / Later / Visited, no estimate yet, each card with its time, customer, address, service, flash
// message, notes and answers, Call and Directions, and Start estimate or Open estimate. Made-up
// people, 555 numbers and streets only.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/offline/db', () => ({ getCachedAppointments: async () => null }));

import type { FieldAppointment } from '@/lib/appointments/wire';
import type { CachedAppointments } from '@/lib/offline/db';
import { AppointmentList, AppointmentSection } from './AppointmentList';

const NOW = new Date('2026-12-01T15:00:00Z'); // 10:00 AM Eastern, Tue Dec 1
const id = (n: number) => `a7000000-0000-0000-0000-00000000000${n}`;

function visit(n: number, startsAt: string, localDay: string, over: Partial<FieldAppointment> = {}): FieldAppointment {
  return {
    id: id(n),
    startsAt,
    localDay,
    durationMinutes: 60,
    durationText: '1 hour',
    timeframe: null,
    service: 'Evaluation',
    customer: { name: `Pat Example${n}`, firstName: 'Pat', lastName: `Example${n}`, phone: '555-010-2030', email: null },
    address: { street: `${n} Sample Lane`, street2: '', city: 'Springfield', state: 'IL', zip: '62701' },
    notes: null,
    flashMessage: null,
    customFields: [],
    estimateId: null,
    ...over,
  };
}

const cache: CachedAppointments = {
  fetchedAt: '2026-12-01T14:58:00.000Z',
  items: [
    visit(1, '2026-12-01T14:00:00.000Z', '2026-12-01', {
      notes: 'Attic hatch in the hall closet.\nDog in the yard.',
      flashMessage: 'Gate code 4411',
      customFields: [{ label: 'How did you hear about us?', value: 'Neighbor' }],
      timeframe: '9-11 AM',
    }),
    visit(2, '2026-12-02T19:30:00.000Z', '2026-12-02', { customer: { name: '', firstName: '', lastName: '', phone: null, email: null } }),
    visit(3, '2026-12-04T15:00:00.000Z', '2026-12-04', { address: { street: '', street2: '', city: '', state: '', zip: '' } }),
    visit(4, '2026-11-30T15:00:00.000Z', '2026-11-30'), // yesterday, no estimate yet
    visit(5, '2026-12-23T15:00:00.000Z', '2026-12-23'), // in three weeks
    visit(6, '2026-11-20T15:00:00.000Z', '2026-11-20'), // more than 7 days ago: an old copy
    visit(7, '2026-11-29T15:00:00.000Z', '2026-11-29', { estimateId: 'b7000000-0000-0000-0000-000000000007' }), // visited, has its estimate
  ],
};

function render(props: Partial<Parameters<typeof AppointmentSection>[0]> = {}): string {
  return renderToStaticMarkup(
    createElement(AppointmentSection, { cache, online: true, now: NOW, estimates: [], onAppointment: () => undefined, ...props }),
  );
}
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('booked visits on the field app home', () => {
  it('This week, Later (to 30 days ahead), then the past week\'s visits with no estimate yet, in time order', () => {
    const t = text(render());
    expect(t).toContain('Booked visits 5 This week');
    const order = ['This week', 'Pat Example1', 'No name on the booking', 'Pat Example3', 'Later', 'Pat Example5', 'Visited, no estimate yet', 'Pat Example4'].map((s) =>
      t.indexOf(s),
    );
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(t).toContain('Wed, Dec 23 · 10:00 AM');
    expect(t).toContain('Yesterday · 10:00 AM');
    expect(t).not.toContain('Pat Example6');
    expect(t).not.toContain('Pat Example7');
  });

  it('each card: time and length, arrival window, customer, street and town, service', () => {
    const t = text(render());
    expect(t).toContain('9:00 AM · 1 hour');
    expect(t).toContain('Arrival 9-11 AM');
    expect(t).toContain('1 Sample Lane · Springfield');
    expect(t).toContain('Evaluation');
    expect(t).toContain('Fri, Dec 4 · 10:00 AM · 1 hour');
    expect(t).toContain('No address on the booking');
  });

  it("the office's flash message stands out; the booking's notes and answers are on the card", () => {
    const html = render();
    const t = text(html);
    expect(t).toContain('Heads up: Gate code 4411');
    expect(t).toContain('Booking notes');
    expect(html).toContain('Attic hatch in the hall closet.\nDog in the yard.');
    expect(t).toContain('How did you hear about us? Neighbor');
  });

  it('Call and Directions, or what is missing', () => {
    const html = render();
    expect(html).toContain('href="tel:5550102030"');
    expect(text(html)).toContain('Call Pat');
    expect(html).toContain(`href="https://www.google.com/maps/search/?api=1&amp;query=${encodeURIComponent('1 Sample Lane, Springfield, IL 62701')}"`);
    expect(text(html)).toContain('No phone on the booking');
    expect(text(html)).toContain('No address');
  });

  it('Start estimate, or Open estimate once one was started from the visit on this phone (or linked)', () => {
    let t = text(render());
    expect(t.match(/Start estimate/g)).toHaveLength(5);
    expect(t).not.toContain('Open estimate');
    const estimates = [{ id: 'e1', updatedAt: '2026-12-01T14:10:00.000Z', draft: { appointmentId: id(1) } as never }];
    t = text(render({ estimates }));
    expect(t.match(/Start estimate/g)).toHaveLength(4);
    expect(t.match(/Open estimate/g)).toHaveLength(1);
    const linked = { ...cache, items: cache.items.map((a) => (a.id === id(2) ? { ...a, estimateId: 'b7000000-0000-0000-0000-000000000001' } : a)) };
    t = text(render({ cache: linked, estimates }));
    expect(t.match(/Open estimate/g)).toHaveLength(2);
    // A visited visit started on this phone leaves the list.
    t = text(render({ estimates: [...estimates, { id: 'e4', updatedAt: '2026-12-01T14:20:00.000Z', draft: { appointmentId: id(4) } as never }] }));
    expect(t).not.toContain('Visited, no estimate yet');
    expect(t).not.toContain('Pat Example4');
  });

  it('a long link or code on the card wraps inside it (never cut off at the card edge on a phone)', () => {
    const url = 'https://example.test/bookings/attachments/0123456789abcdef0123456789abcdef/photo-front-of-house.jpg';
    const long: CachedAppointments = {
      ...cache,
      items: [
        visit(1, '2026-12-01T14:00:00.000Z', '2026-12-01', {
          notes: `Gate code 1234. Photos: ${url}`,
          flashMessage: url,
          service: `Evaluation-${url}`,
          customer: { name: `Pat ${url}`, firstName: 'Pat', lastName: url, phone: null, email: null },
          address: { street: url, street2: '', city: 'Springfield', state: 'IL', zip: '62701' },
          customFields: [{ label: 'Link', value: url }],
        }),
      ],
    };
    const html = render({ cache: long });
    /** The opening tag of the innermost element holding `text`. */
    const tagWith = (needle: string) => {
      const at = html.indexOf(needle);
      expect(at, needle).toBeGreaterThan(-1);
      return html.slice(html.lastIndexOf('<', html.lastIndexOf('>', at)), html.lastIndexOf('>', at) + 1);
    };
    for (const needle of [`Gate code 1234. Photos: ${url}`, `Pat ${url}`, `${url} · Springfield`, `Evaluation-${url}`]) {
      expect(tagWith(needle), needle).toContain('[overflow-wrap:anywhere]');
    }
    const dds = html.match(/<dd[^>]*>/g) ?? [];
    expect(dds).toHaveLength(1);
    expect(dds[0]).toContain('[overflow-wrap:anywhere]');
    // The flash message (a hazard note) wraps too.
    expect(html.match(/<p class="[^"]*hatch|<p class="relative flex[^"]*"/)?.[0] ?? '').toContain('[overflow-wrap:anywhere]');
  });

  it('offline, it says when the list was downloaded', () => {
    expect(text(render())).not.toContain('as of');
    expect(text(render({ online: false }))).toContain('Booked visits as of Dec 1 · 9:58 AM');
  });

  it('nothing at all with no copy, or no visit to show', () => {
    expect(render({ cache: null })).toBe('');
    expect(render({ cache: { ...cache, items: [cache.items[5]!, cache.items[6]!] } })).toBe('');
    expect(render({ cache: { ...cache, items: [] } })).toBe('');
    // Before the phone's copy is read: nothing (no flash of an empty section).
    expect(renderToStaticMarkup(createElement(AppointmentList, { userId: 'u1', online: true, now: NOW, estimates: null, onAppointment: () => undefined }))).toBe('');
  });

  it('no heading that a test or a screen reader could take for the Estimates title', () => {
    const headings = [...render().matchAll(/<h[1-6][^>]*>(.*?)<\/h[1-6]>/g)].map((m) => m[1]!.replace(/<[^>]+>/g, ''));
    expect(headings).toEqual(['Booked visits', 'This week', 'Later', 'Visited, no estimate yet']);
    expect(headings.some((h) => /estimates/i.test(h))).toBe(false);
  });
});

describe('a visit whose estimate the owner or the office made', () => {
  it('says so with no Start estimate, and is not under Visited, no estimate yet', () => {
    const html = render({
      cache: {
        fetchedAt: cache.fetchedAt,
        items: [
          visit(8, '2026-11-30T15:00:00.000Z', '2026-11-30', { estimateElsewhere: true }), // visited, the owner's estimate
          visit(9, '2026-12-02T15:00:00.000Z', '2026-12-02', { estimateElsewhere: true }), // tomorrow, the office's estimate
        ],
      },
    });
    const t = text(html);
    expect(t).not.toContain('Visited, no estimate yet');
    expect(t).not.toContain('Pat Example8');
    expect(t).toContain('Pat Example9');
    expect(t).toContain('Someone else started the estimate for this visit.');
    expect(t).not.toContain('Start estimate');
  });
});

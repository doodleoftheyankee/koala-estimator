// The office Estimates page's "Booked visits" strip: it reads the scheduled estimate visits from
// today through the next 30 days that have no estimate, soonest first, and lists them with a 48 px
// Start estimate to the field app on each. The database is a stand-in that records the query;
// made-up customers only.
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it } from 'vitest';
import { BookedVisitsStrip, loadBookedVisits } from './BookedVisits';

const calls: unknown[][] = [];
let result: { data: unknown; error: null | { message: string }; count: number | null } = { data: [], error: null, count: 0 };
const db = {
  from: (table: string) => {
    calls.push(['from', table]);
    const q: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'is', 'gte', 'lt', 'order', 'limit']) {
      q[m] = (...args: unknown[]) => {
        calls.push([m, ...args]);
        return q;
      };
    }
    q.then = (resolve: (v: unknown) => unknown) => Promise.resolve(result).then(resolve);
    return q;
  },
} as unknown as Parameters<typeof loadBookedVisits>[0];

const VISIT = 'b7000000-0000-4000-8000-000000000023';
const row = {
  id: VISIT,
  starts_at: '2026-12-23T15:00:00+00:00',
  timeframe: null,
  service: 'Evaluation',
  customer_name: 'Alex  Sample',
  street: '12 Example Rd',
  city: 'Testville',
  assigned: { full_name: 'Jo Estimator' },
};

describe('the Booked visits strip', () => {
  beforeEach(() => {
    calls.length = 0;
    result = { data: [row], error: null, count: 9 };
  });

  it('reads the scheduled estimate visits with no estimate, today through the next 30 days, soonest first', async () => {
    const visits = await loadBookedVisits(db, '2026-12-03');
    expect(calls).toEqual([
      ['from', 'appointments'],
      ['select', 'id, starts_at, timeframe, service, customer_name, street, city, assigned:profiles!appointments_assigned_profile_id_fkey(full_name)', { count: 'exact' }],
      ['eq', 'kind', 'estimate'],
      ['eq', 'status', 'scheduled'],
      ['is', 'estimate_id', null],
      ['gte', 'starts_at', '2026-12-03T05:00:00.000Z'],
      ['lt', 'starts_at', '2027-01-02T05:00:00.000Z'],
      ['order', 'starts_at', { ascending: true }],
      ['order', 'id'],
      ['limit', 6],
    ]);
    expect(visits).toEqual({
      total: 9,
      items: [
        {
          id: VISIT,
          startsAt: '2026-12-23T15:00:00+00:00',
          day: '2026-12-23',
          timeframe: null,
          service: 'Evaluation',
          customer: 'Alex Sample',
          street: '12 Example Rd',
          city: 'Testville',
          assignedName: 'Jo Estimator',
        },
      ],
    });
  });

  it('cannot be read: none (the page still shows the estimates)', async () => {
    result = { data: null, error: { message: 'boom' }, count: null };
    expect(await loadBookedVisits(db, '2026-12-03')).toBeNull();
  });

  it('lists each with a 48 px Start estimate on that visit, and the rest on the Schedule', async () => {
    const visits = (await loadBookedVisits(db, '2026-12-03'))!;
    const html = renderToStaticMarkup(<BookedVisitsStrip visits={visits} today="2026-12-03" />);
    const text = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    expect(text).toContain('9 booked visits with no estimate yet');
    expect(text).toContain('Wed, Dec 23 · 10:00 AM');
    expect(text).toContain('Alex Sample');
    expect(text).toContain('12 Example Rd, Testville · Evaluation · with Jo Estimator');
    expect(text).toContain('8 more on the Schedule.');
    const start = html.match(new RegExp(`<a[^>]*href="/field\\?appt=${VISIT}"[^>]*>`))?.[0];
    expect(start).toMatch(/min-h-12/);
    const schedule = html.match(/<a[^>]*href="\/appointments\?kind=estimate"[^>]*>/)?.[0];
    expect(schedule).toMatch(/min-h-12/);
  });

  it('none booked: nothing shown', () => {
    expect(renderToStaticMarkup(<BookedVisitsStrip visits={{ items: [], total: 0 }} today="2026-12-03" />)).toBe('');
  });
});

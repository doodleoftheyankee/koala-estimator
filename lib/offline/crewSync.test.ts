// pullAppointments: the crew phone's copy of its booked installs (GET /api/crew/appointments) is
// replaced whole by each answer, read through the price stripper again; a sign-out throws like
// pullJobs; anything else that fails keeps the copy the phone has. The crew app's IndexedDB and the
// network are stand-ins. Made-up customers, 555 phones and fake streets only.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const store = vi.hoisted(() => ({ meta: new Map<string, unknown>() }));
vi.mock('./crewDb', () => ({
  ALWAYS_BRING_KEY: 'alwaysBring',
  crewDb: () => ({
    meta: {
      put: async (row: { key: string; value: unknown }) => {
        store.meta.set(row.key, row.value);
      },
      get: async (key: string) => (store.meta.has(key) ? { key, value: store.meta.get(key) } : undefined),
    },
  }),
}));

import { crewAppointmentsKey, readCachedCrewAppointments } from '@/lib/jobs/crewAppointments';
import { CrewAuthRequiredError, pullAppointments } from './crewSync';

const ME = '00000000-0000-4000-8000-0000000007a5';
const KEY = crewAppointmentsKey(ME);

const install = (over: Record<string, unknown> = {}) => ({
  id: 'a7000000-0000-4000-8000-000000000001',
  startsAt: '2026-12-01T13:15:00.000Z',
  localDay: '2026-12-01',
  durationMinutes: 120,
  durationText: '2 hours',
  timeframe: null,
  service: 'Residential Retrofit',
  customer: { name: 'Robin Sample', phone: '(555) 010-0144' },
  address: { street: '18 Pretend Ave', street2: '', city: 'Testville', state: 'PA', zip: '19001', lat: null, lng: null },
  parts: [{ name: 'Closed Cell 2" LP', count: 3 }],
  notes: null,
  flashMessage: null,
  customFields: [],
  ...over,
});

const OLD_COPY = { items: [install(), install({ id: 'a7000000-0000-4000-8000-000000000002' })], fetchedAt: '2026-12-01T12:00:00.000Z' };

let answer: () => Promise<Response>;
const calls: Array<[string, RequestInit | undefined]> = [];

beforeEach(() => {
  store.meta = new Map([[KEY, OLD_COPY]]);
  calls.length = 0;
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    calls.push([url, init]);
    return answer();
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const json = (body: unknown, status = 200) => async () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('pullAppointments', () => {
  it('asks the crew endpoint, never from a cache, and replaces the copy whole', async () => {
    answer = json({ appointments: [install()], fetchedAt: '2026-12-01T13:00:00.000Z' });
    expect(await pullAppointments(ME)).toBe(true);
    expect(calls).toEqual([['/api/crew/appointments', { cache: 'no-store' }]]);
    // The second install left the list (moved to another crew, or out of the download): it is gone.
    expect(store.meta.get(KEY)).toEqual({ items: [install()], fetchedAt: '2026-12-01T13:00:00.000Z' });
  });

  it('an empty answer empties the copy', async () => {
    answer = json({ appointments: [], fetchedAt: '2026-12-01T13:00:00.000Z' });
    expect(await pullAppointments(ME)).toBe(true);
    expect(store.meta.get(KEY)).toEqual({ items: [], fetchedAt: '2026-12-01T13:00:00.000Z' });
  });

  it('stores only what the crew format lets through: no $ amount, no money question, no unknown key', async () => {
    answer = json({
      appointments: [
        install({
          service: 'Retrofit $4,500',
          notes: 'Deposit $1,200 paid',
          customFields: [
            { label: 'Price quoted', value: '1,450' },
            { label: 'Gate', value: 'code 4321' },
          ],
          price: 4500,
        }),
      ],
      fetchedAt: '2026-12-01T13:00:00.000Z',
    });
    expect(await pullAppointments(ME)).toBe(true);
    const stored = store.meta.get(KEY);
    expect(JSON.stringify(stored)).not.toMatch(/\$\s?\d|price/i);
    expect(readCachedCrewAppointments(stored)?.items[0]).toMatchObject({ service: 'Retrofit', notes: 'Deposit paid', customFields: [{ label: 'Gate', value: 'code 4321' }] });
  });

  it('each person has their own copy', async () => {
    const OTHER = '00000000-0000-4000-8000-0000000007a6';
    answer = json({ appointments: [], fetchedAt: '2026-12-01T13:00:00.000Z' });
    await pullAppointments(OTHER);
    expect(store.meta.get(KEY)).toEqual(OLD_COPY);
    expect(store.meta.get(crewAppointmentsKey(OTHER))).toEqual({ items: [], fetchedAt: '2026-12-01T13:00:00.000Z' });
  });

  it('signed out: throws like pullJobs, so the app asks to sign in again, and keeps the copy', async () => {
    answer = json({ error: 'Not signed in' }, 401);
    await expect(pullAppointments(ME)).rejects.toBeInstanceOf(CrewAuthRequiredError);
    expect(store.meta.get(KEY)).toEqual(OLD_COPY);
  });

  it('no signal, a server error, or an answer that does not read: keeps the copy for the next cycle', async () => {
    answer = async () => {
      throw new TypeError('Failed to fetch');
    };
    expect(await pullAppointments(ME)).toBe(false);
    answer = json({ error: 'Could not load the booked installs: boom' }, 500);
    expect(await pullAppointments(ME)).toBe(false);
    answer = json({ error: 'unreachable' }, 503);
    expect(await pullAppointments(ME)).toBe(false);
    answer = json({ appointments: [{ id: 'x' }], fetchedAt: 'now' });
    expect(await pullAppointments(ME)).toBe(false);
    answer = async () => new Response('<html>', { status: 200 });
    expect(await pullAppointments(ME)).toBe(false);
    expect(store.meta.get(KEY)).toEqual(OLD_COPY);
  });
});

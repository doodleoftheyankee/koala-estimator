// GET /api/crew/appointments: the crew's booked installs, today and the next 7 business days, in
// the crew phone's format, never cached and never a price. Supabase and the session are stand-ins;
// the query the route builds is recorded and checked. Made-up people, 555 phones and fake streets.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({ value: { state: 'ok' } as { state: string; profile?: unknown }, roles: [] as string[] }));
vi.mock('@/lib/server/auth', async () => {
  const { NextResponse } = await import('next/server');
  return {
    // The real authorize's answers (lib/server/auth.ts), from a stand-in session.
    authorize: async (...roles: string[]) => {
      auth.roles = roles;
      const s = auth.value;
      if (s.state === 'unreachable') return { profile: null, error: NextResponse.json({ error: 'unreachable' }, { status: 503 }) };
      if (s.state !== 'ok') return { profile: null, error: NextResponse.json({ error: 'Not signed in' }, { status: 401 }) };
      const profile = s.profile as { role: string };
      if (!roles.includes(profile.role)) return { profile: null, error: NextResponse.json({ error: 'Not allowed for your role' }, { status: 403 }) };
      return { profile, error: null };
    },
  };
});

// Opening the phone app starts an automatic update from ServiceMinder when one is due (after the
// answer is sent; the database decides whether it is due).
const sync = vi.hoisted(() => ({ started: 0 }));
vi.mock('@/lib/appointments/sync/server', () => ({ startAutoSync: () => void (sync.started += 1) }));

const db = vi.hoisted(() => ({
  calls: [] as unknown[][],
  result: { data: [] as unknown, error: null as null | { message: string } },
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => {
    const q: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'in', 'is', 'gte', 'lt', 'order', 'limit']) {
      q[m] = (...args: unknown[]) => {
        db.calls.push([m, ...args]);
        return q;
      };
    }
    q.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => Promise.resolve(db.result).then(resolve, reject);
    return {
      from: (table: string) => {
        db.calls.push(['from', table]);
        return q;
      },
    };
  },
}));

import { CREW_APPOINTMENT_COLUMNS, crewAppointmentsResponseSchema } from '@/lib/appointments/wire';
import { GET } from './route';

const KIT = '00000000-0000-4000-8000-0000000007a5';
const crew = { userId: KIT, email: null, role: 'crew', fullName: 'Kit Crewman', pinLogin: false };

const DOLLARS = /\$\s?\d/;
const MONEY_KEY = /price|cost|revenue|margin/i;

/** Every key anywhere in a JSON value. */
function keysOf(v: unknown): string[] {
  if (Array.isArray(v)) return v.flatMap(keysOf);
  if (v && typeof v === 'object') return Object.entries(v).flatMap(([k, x]) => [k, ...keysOf(x)]);
  return [];
}

/** A crew_appointment_view row (the view already strips $ amounts; these are left in to prove the app strips again). */
const row = (over: Record<string, unknown> = {}) => ({
  appointment_id: 'a7000000-0000-4000-8000-000000000001',
  starts_at: '2026-12-01T13:15:00+00:00',
  duration_minutes: 120,
  duration_text: '2 hours',
  timeframe: '8:00 AM - 10:00 AM',
  service: 'Residential Retrofit ($4,500 package)',
  customer_name: 'Robin  Sample',
  phone: '(555) 010-0144',
  street: '18 Pretend Ave',
  street2: null,
  city: 'Testville',
  state: 'PA',
  zip: '19001',
  crew_parts: ['Closed Cell 2" LP ×3', 'Air Sealing $350', '$99'],
  notes: 'Customer paid a $1,200 deposit (about $450 left).\nSide door is open.',
  flash_message: 'Collect $200 at the door',
  custom_fields: {
    'Attic access': 'Pull-down stairs',
    'Price quoted': '1,450',
    'Total cost': '4500',
    'Financing plan': '12 months',
    'Revenue share': '10',
    'Margin note': 'thin',
    Budget: 'about $2,000',
  },
  ...over,
});

describe('GET /api/crew/appointments', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-01T15:00:00Z'));
    auth.value = { state: 'ok', profile: crew };
    db.calls = [];
    db.result = { data: [row()], error: null };
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  // The crew app is for every staff role (Dec 2026): an estimator looks at it too (read only; the
  // database's crew_appointment_view gives them every crew's booked installs, as the office).
  it('is for everyone who opens the crew app: crews, the owner, the office and an estimator', async () => {
    await GET();
    expect(auth.roles).toEqual(['crew', 'owner', 'office', 'estimator']);
    auth.value = { state: 'ok', profile: { ...crew, role: 'estimator' } };
    expect((await GET()).status).toBe(200);
    db.calls = [];
    auth.value = { state: 'signed_out' };
    expect((await GET()).status).toBe(401);
    auth.value = { state: 'unreachable' };
    expect((await GET()).status).toBe(503);
    expect(db.calls).toEqual([]); // nothing read for a refused caller
  });

  // The app asks for this every minute in the background while it is open, whether or not anyone
  // looks (ServiceMinder's API guidelines: never call it on every refresh). Opening a page starts an
  // update when one is due (StaffShell), never this download.
  it('never starts an automatic update from ServiceMinder: it is the app\'s background download, not someone opening it', async () => {
    sync.started = 0;
    expect((await GET()).status).toBe(200);
    expect((await GET()).status).toBe(200);
    auth.value = { state: 'ok', profile: { ...crew, role: 'estimator' } };
    expect((await GET()).status).toBe(200);
    expect(sync.started).toBe(0);
  });

  it('reads crew_appointment_view only, from the start of today to the end of the 7th day after, in time order', async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    expect(db.calls).toEqual([
      ['from', 'crew_appointment_view'],
      ['select', CREW_APPOINTMENT_COLUMNS],
      ['gte', 'starts_at', '2026-12-01T05:00:00.000Z'],
      ['lt', 'starts_at', '2026-12-09T05:00:00.000Z'],
      // A booking that is part of a job comes as that job (GET /api/crew/jobs): one card per house.
      ['is', 'job_id', null],
      ['order', 'starts_at', { ascending: true }],
      ['order', 'appointment_id'],
      ['limit', 500],
    ]);
    // The view decides whose installs these are; the route never names a crew, and never asks for the crew id.
    expect(CREW_APPOINTMENT_COLUMNS).not.toMatch(/crew_id/);
  });

  it('the owner and the office read the same view (it shows them every crew)', async () => {
    for (const role of ['owner', 'office']) {
      db.calls = [];
      auth.value = { state: 'ok', profile: { ...crew, role } };
      expect((await GET()).status).toBe(200);
      expect(db.calls[0]).toEqual(['from', 'crew_appointment_view']);
    }
  });

  it("answers in the crew phone's format with every $ amount taken out again, never cached", async () => {
    const res = await GET();
    expect(res.headers.get('cache-control')).toBe('no-store');
    const text = await res.text();
    const body = crewAppointmentsResponseSchema.parse(JSON.parse(text));
    expect(body.fetchedAt).toBe('2026-12-01T15:00:00.000Z');
    expect(body.appointments).toEqual([
      {
        id: 'a7000000-0000-4000-8000-000000000001',
        startsAt: '2026-12-01T13:15:00.000Z',
        localDay: '2026-12-01',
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
        notes: 'Customer paid a deposit.\nSide door is open.',
        flashMessage: 'Collect at the door',
        // The questions about money (price, cost, financing, revenue, margin) are left out.
        customFields: [
          { label: 'Attic access', value: 'Pull-down stairs' },
          { label: 'Budget', value: 'about' },
        ],
      },
    ]);
    expect(text).not.toMatch(DOLLARS);
  });

  it('no key of the answer names a price, cost, revenue or margin, and no question about money reaches the crew', async () => {
    const text = await (await GET()).text();
    expect(keysOf(JSON.parse(text)).filter((k) => MONEY_KEY.test(k))).toEqual([]);
    // Custom questions travel as values, never keys; the ones about money are left out entirely.
    expect(text).not.toMatch(/price|cost|revenue|margin|financ/i);
    expect(text).not.toContain('1,450');
    expect(text).not.toContain('12 months');
  });

  it('none booked: an empty list (the phone replaces its copy with it)', async () => {
    db.result = { data: [], error: null };
    const body = crewAppointmentsResponseSchema.parse(await (await GET()).json());
    expect(body.appointments).toEqual([]);
  });

  it('a database error or rows that do not read: 500, never cached (the phone keeps its copy)', async () => {
    db.result = { data: null, error: { message: 'boom' } };
    let res = await GET();
    expect(res.status).toBe(500);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ error: 'Could not load the booked installs: boom' });
    db.result = { data: [row({ starts_at: 'tomorrow' })], error: null };
    res = await GET();
    expect(res.status).toBe(500);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ error: 'Unexpected booking data from the server.' });
  });
});

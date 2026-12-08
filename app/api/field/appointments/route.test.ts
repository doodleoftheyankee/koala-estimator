// GET /api/field/appointments: the signed-in person's own booked estimate visits, today and the
// next 7 business days, in the estimator phone's format, never cached. Supabase and the session are
// stand-ins; the query the route builds is recorded and checked. Made-up people only.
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
    for (const m of ['select', 'eq', 'gte', 'lt', 'order', 'limit']) {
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

import { FIELD_APPOINTMENT_COLUMNS, fieldAppointmentsResponseSchema } from '@/lib/appointments/wire';
import { GET } from './route';

const JUNIOR = '11111111-1111-4111-8111-111111111111';
const req = (query = '') => new Request(`http://localhost/api/field/appointments${query}`);
const estimator = { userId: JUNIOR, email: null, role: 'estimator', fullName: 'Jo Estimator', pinLogin: false };

const row = (over: Record<string, unknown> = {}) => ({
  id: 'a7000000-0000-0000-0000-000000000001',
  starts_at: '2026-12-01T14:00:00+00:00',
  duration_minutes: 60,
  duration_text: '1 hour',
  timeframe: null,
  service: 'Evaluation',
  customer_name: 'Pat  Example',
  email: 'pat@example.com',
  phone: '555-010-2030',
  street: '12 Sample Lane',
  street2: null,
  city: 'Springfield',
  state: 'IL',
  zip: '62701',
  notes: 'Dog in the yard.',
  flash_message: null,
  custom_fields: { 'How did you hear about us?': 'Neighbor' },
  estimate: null,
  ...over,
});

describe('GET /api/field/appointments', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-01T15:00:00Z'));
    auth.value = { state: 'ok', profile: estimator };
    db.calls = [];
    db.result = { data: [row()], error: null };
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('is for the owner, the office and estimators', async () => {
    await GET(req());
    expect(auth.roles).toEqual(['owner', 'office', 'estimator']);
    auth.value = { state: 'ok', profile: { ...estimator, role: 'crew' } };
    expect((await GET(req())).status).toBe(403);
    auth.value = { state: 'signed_out' };
    expect((await GET(req())).status).toBe(401);
    auth.value = { state: 'unreachable' };
    expect((await GET(req())).status).toBe(503);
  });

  // The app asks for this every minute in the background while it is open, whether or not anyone
  // looks (ServiceMinder's API guidelines: never call it on every refresh). Opening a page starts an
  // update when one is due (StaffShell), never this download, nor the one visit a link asks for.
  it('never starts an automatic update from ServiceMinder: it is the app\'s background download, not someone opening it', async () => {
    sync.started = 0;
    expect((await GET(req())).status).toBe(200);
    expect((await GET(req())).status).toBe(200);
    expect((await GET(req('?id=a7000000-0000-0000-0000-000000000001'))).status).toBe(200);
    auth.value = { state: 'ok', profile: { ...estimator, role: 'crew' } };
    expect((await GET(req())).status).toBe(403);
    expect(sync.started).toBe(0);
  });

  it("reads the caller's own scheduled estimate visits from the start of the day 7 days ago to the end of the 30th day after today", async () => {
    const res = await GET(req());
    expect(res.status).toBe(200);
    expect(db.calls).toEqual([
      ['from', 'appointments'],
      ['select', FIELD_APPOINTMENT_COLUMNS],
      ['eq', 'kind', 'estimate'],
      ['eq', 'status', 'scheduled'],
      ['eq', 'assigned_profile_id', JUNIOR],
      ['gte', 'starts_at', '2026-11-24T05:00:00.000Z'],
      ['lt', 'starts_at', '2027-01-01T05:00:00.000Z'],
      ['order', 'starts_at', { ascending: true }],
      ['order', 'id'],
      ['limit', 500],
    ]);
  });

  it('the owner and the office get their own visits too, not everyone\'s', async () => {
    for (const role of ['owner', 'office']) {
      db.calls = [];
      auth.value = { state: 'ok', profile: { ...estimator, role } };
      expect((await GET(req())).status).toBe(200);
      expect(db.calls).toContainEqual(['eq', 'assigned_profile_id', JUNIOR]);
    }
  });

  it("answers in the phone's format, never cached", async () => {
    const res = await GET(req());
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = fieldAppointmentsResponseSchema.parse(await res.json());
    expect(body.fetchedAt).toBe('2026-12-01T15:00:00.000Z');
    expect(body.appointments).toEqual([
      {
        id: 'a7000000-0000-0000-0000-000000000001',
        startsAt: '2026-12-01T14:00:00.000Z',
        localDay: '2026-12-01',
        durationMinutes: 60,
        durationText: '1 hour',
        timeframe: null,
        service: 'Evaluation',
        customer: { name: 'Pat Example', firstName: 'Pat', lastName: 'Example', phone: '555-010-2030', email: 'pat@example.com' },
        address: { street: '12 Sample Lane', street2: '', city: 'Springfield', state: 'IL', zip: '62701' },
        notes: 'Dog in the yard.',
        flashMessage: null,
        customFields: [{ label: 'How did you hear about us?', value: 'Neighbor' }],
        estimateId: null,
        estimateElsewhere: false,
      },
    ]);
  });

  it("a visit linked to an estimate the caller cannot read (the owner's, the office's, or another estimator's) is sent without it, saying someone else made one", async () => {
    const MINE = 'c7000000-0000-0000-0000-000000000001';
    const THEIRS = 'c7000000-0000-0000-0000-000000000002';
    db.result = {
      data: [
        // The database's rules hide the other estimator's estimate: the embed is empty.
        row({ id: 'a7000000-0000-0000-0000-000000000001', estimate_id: THEIRS, estimate: null }),
        row({ id: 'a7000000-0000-0000-0000-000000000002', estimate_id: MINE, estimate: { id: MINE } }),
      ],
      error: null,
    };
    const body = fieldAppointmentsResponseSchema.parse(await (await GET(req())).json());
    expect(body.appointments.map((a) => a.estimateId)).toEqual([null, MINE]);
    expect(body.appointments.map((a) => a.estimateElsewhere)).toEqual([true, false]);
    expect(db.calls.find((c) => c[0] === 'select')![1]).toContain('estimate:estimates(id)');
    expect(db.calls.find((c) => c[0] === 'select')![1]).toContain('estimate_id');
  });

  it('none booked: an empty list (the phone replaces its copy with it)', async () => {
    db.result = { data: [], error: null };
    const body = fieldAppointmentsResponseSchema.parse(await (await GET(req())).json());
    expect(body.appointments).toEqual([]);
  });

  it('a database error or rows that do not read: 500, never cached (the phone keeps its copy)', async () => {
    db.result = { data: null, error: { message: 'boom' } };
    let res = await GET(req());
    expect(res.status).toBe(500);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ error: 'Could not load the booked visits: boom' });
    db.result = { data: [row({ starts_at: 'tomorrow' })], error: null };
    res = await GET(req());
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'Unexpected appointment data from the server.' });
  });

  describe('?id=: one visit, for a /field?appt= link the phone does not have', () => {
    const VISIT = 'a7000000-0000-0000-0000-000000000009';

    it('the owner and the office: any scheduled estimate visit, on any day', async () => {
      for (const role of ['owner', 'office']) {
        db.calls = [];
        auth.value = { state: 'ok', profile: { ...estimator, role } };
        const res = await GET(req(`?id=${VISIT}`));
        expect(res.status).toBe(200);
        expect(res.headers.get('cache-control')).toBe('no-store');
        expect(db.calls).toEqual([
          ['from', 'appointments'],
          ['select', FIELD_APPOINTMENT_COLUMNS],
          ['eq', 'id', VISIT],
          ['eq', 'kind', 'estimate'],
          ['eq', 'status', 'scheduled'],
          ['limit', 1],
        ]);
        const body = fieldAppointmentsResponseSchema.parse(await res.json());
        expect(body.appointments.map((a) => a.id)).toEqual(['a7000000-0000-0000-0000-000000000001']);
      }
    });

    it('an estimator: only one assigned to them', async () => {
      await GET(req(`?id=${VISIT}`));
      expect(db.calls).toContainEqual(['eq', 'assigned_profile_id', JUNIOR]);
      expect(db.calls.some((c) => c[0] === 'gte' || c[0] === 'lt')).toBe(false);
    });

    it('none the caller may start from: an empty list; a bad id: 400 and no read', async () => {
      db.result = { data: [], error: null };
      const body = fieldAppointmentsResponseSchema.parse(await (await GET(req(`?id=${VISIT}`))).json());
      expect(body.appointments).toEqual([]);
      db.calls = [];
      const res = await GET(req('?id=not-a-visit'));
      expect(res.status).toBe(400);
      expect(db.calls).toEqual([]);
    });

    it('a database error: 500', async () => {
      db.result = { data: null, error: { message: 'boom' } };
      const res = await GET(req(`?id=${VISIT}`));
      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ error: 'Could not load the booked visit: boom' });
    });
  });
});

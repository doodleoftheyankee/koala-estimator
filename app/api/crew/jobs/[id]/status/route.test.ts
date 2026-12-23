// POST /api/crew/jobs/:id/status: completing checks the job's stored actuals first. A job booked in
// ServiceMinder with no Koala quote yet is not in crew_job_view (it has no signed scope); it comes
// from crew_booked_job_view, and needs the whole-job numbers (person-hours, drive, days, crew size).
// Supabase and the session are stand-ins; made-up customer, 555 phone, fake street.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

/** The roles the route lets in, as it asks the session for them. */
const asked = vi.hoisted(() => ({ roles: [] as string[] }));
vi.mock('@/lib/server/auth', () => ({
  authorize: async (...roles: string[]) => ((asked.roles = roles), { profile: { userId: '00000000-0000-4000-8000-0000000007a5', role: 'crew' }, error: null }),
}));

const db = vi.hoisted(() => ({
  tables: {} as Record<string, unknown[]>,
  rpc: [] as Array<[string, Record<string, unknown>]>,
  rpcError: null as null | { code: string; message: string },
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    from: (table: string) => {
      const q: Record<string, unknown> = {};
      for (const m of ['select', 'eq', 'in', 'or', 'order', 'limit']) q[m] = () => q;
      q.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data: db.tables[table] ?? [], error: null }).then(resolve);
      return q;
    },
    rpc: async (fn: string, args: Record<string, unknown>) => {
      db.rpc.push([fn, args]);
      if (db.rpcError) return { data: null, error: db.rpcError };
      return { data: { status: args.p_status, started_at: '2026-12-03T13:00:00+00:00', completed_at: '2026-12-03T21:00:00+00:00' }, error: null };
    },
  }),
}));

import { CREW_APP_HEADER, CREW_APP_READS_BOOKINGS } from '@/lib/jobs/crewBooked';
import { POST } from './route';

const JOB = '11111111-1111-4111-8111-1111111111c1';

/** A crew_booked_job_view row: a booked install with no quote yet, started (invented customer). */
const bookedRow = {
  job_id: JOB,
  status: 'in_progress',
  scheduled_start: '2026-12-03',
  scheduled_days: 1,
  started_at: '2026-12-03T13:00:00+00:00',
  completed_at: null,
  signed: false,
  booking_flag: null,
  booking_days: ['2026-12-03'],
  appointment_ids: ['33333333-3333-4333-8333-3333333333c1'],
  starts_at: '2026-12-03T13:00:00+00:00',
  duration_minutes: 480,
  duration_text: '8 hours',
  timeframe: '8:00 AM - 9:00 AM',
  service: 'Attic Insulation',
  customer_name: 'Alex Sample',
  phone: '(555) 010-0142',
  street: '12 Example Rd',
  street2: null,
  city: 'Newark',
  state: 'DE',
  zip: '19711',
  crew_parts: ['Blown cellulose R-49 ×3'],
  notes: null,
  flash_message: null,
  custom_fields: {},
  job_crew_notes: null,
};

/** A whole-job crew_actuals_view row. */
const jobActual = (over: Record<string, unknown> = {}) => ({
  id: '44444444-4444-4444-8444-4444444444c1',
  job_id: JOB,
  area_id: null,
  product: null,
  actual_material_qty: null,
  actual_material_unit: null,
  actual_hours: 14,
  actual_crew_size: 2,
  actual_drive_minutes: 20,
  actual_days: 1,
  notes: null,
  entered_at: '2026-12-03T20:00:00+00:00',
  verified_at: null,
  row_version: 1,
  ...over,
});

/** The crew app that reads bookings says so in a header; a phone still on the app from before does not. */
const post = (status: string, readsBookings = true) =>
  POST(
    new NextRequest(`http://localhost/api/crew/jobs/${JOB}/status`, {
      method: 'POST',
      body: JSON.stringify({ status }),
      headers: readsBookings ? { [CREW_APP_HEADER]: CREW_APP_READS_BOOKINGS } : {},
    }),
    { params: Promise.resolve({ id: JOB }) },
  );

describe('POST /api/crew/jobs/:id/status, completing a job booked in ServiceMinder with no quote', () => {
  beforeEach(() => {
    db.tables = { crew_job_view: [], crew_booked_job_view: [bookedRow], crew_actuals_view: [jobActual()] };
    db.rpc = [];
    db.rpcError = null;
  });

  it('completes it once the whole-job numbers are in', async () => {
    const res = await post('completed');
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: 'completed' });
    expect(db.rpc).toEqual([['crew_set_job_status', { p_job_id: JOB, p_status: 'completed' }]]);
  });

  it('asks for the person-hours when they are missing, and does not complete it', async () => {
    db.tables.crew_actuals_view = [jobActual({ actual_hours: null })];
    const res = await post('completed');
    expect(res.status).toBe(409);
    const body = (await res.json()) as { blockers: string[] };
    expect(body.blockers.join(' ')).toContain('person-hours');
    expect(db.rpc).toEqual([]);
  });

  it('a phone still on the app from before (no person-hours field on its whole-job row) completes it without them', async () => {
    db.tables.crew_actuals_view = [jobActual({ actual_hours: null })];
    const res = await post('completed', false);
    expect(res.status).toBe(200);
    expect(db.rpc).toEqual([['crew_set_job_status', { p_job_id: JOB, p_status: 'completed' }]]);
  });

  it('a job in neither view is not the crew’s', async () => {
    db.tables.crew_booked_job_view = [];
    const res = await post('completed');
    expect(res.status).toBe(404);
    expect(db.rpc).toEqual([]);
  });
});

describe('POST /api/crew/jobs/:id/status, Undo start on a job whose booking left ServiceMinder', () => {
  beforeEach(() => {
    db.tables = {};
    db.rpc = [];
    db.rpcError = { code: '55000', message: "this job's booking is no longer in ServiceMinder: the office decides what becomes of it" };
  });

  it('is refused with words for the crew (the job stays started; the office decides)', async () => {
    const res = await post('scheduled');
    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: string };
    expect(body.error).toMatch(/no longer in ServiceMinder\. Ask the office/);
    expect(body.error).not.toMatch(/cannot go from/);
  });
});

// The crew app is open to an estimator to look only (Dec 2026): starting and completing a job stay the
// crew's, the owner's and the office's (the route asks for those roles; crew_set_job_status refuses the rest too).
describe('POST /api/crew/jobs/:id/status, who may', () => {
  it('is never for an estimator', async () => {
    await post('in_progress');
    expect(asked.roles).toEqual(['crew', 'owner', 'office']);
  });
});

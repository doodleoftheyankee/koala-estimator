// POST /api/crew/actuals: what reaches sync_job_actuals. A phone still running the app from before
// bookings were jobs (no x-koala-crew-app header) has no whole-job person-hours field and always
// sends them blank: its whole-job row goes without them, so the person-hours the crew entered on
// the new app stay. The app that shows them sends them as it holds them (a blank one clears them).
// Supabase and the session are stand-ins; made-up ids only.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('@/lib/server/auth', () => ({
  authorize: async () => ({ profile: { userId: '00000000-0000-4000-8000-0000000007a5', role: 'crew' }, error: null }),
}));

const db = vi.hoisted(() => ({ rpc: [] as Array<[string, Record<string, unknown>]> }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    rpc: async (fn: string, args: Record<string, unknown>) => {
      db.rpc.push([fn, args]);
      return { data: { status: 'applied', rows: 2, saved: [], conflicts: [], skipped: [] }, error: null };
    },
  }),
}));

import { CREW_APP_HEADER, CREW_APP_READS_BOOKINGS } from '@/lib/jobs/crewBooked';
import { POST } from './route';

const JOB = '11111111-1111-4111-8111-1111111111d1';
const AREA = '22222222-2222-4222-8222-2222222222d1';

const body = {
  mutationId: '33333333-3333-4333-8333-3333333333d1',
  jobId: JOB,
  rows: [
    // The whole-job row: main's app sends the person-hours blank.
    { id: '44444444-4444-4444-8444-4444444444d1', areaId: null, product: null, materialQty: null, materialUnit: null, hours: null, crewSize: 2, driveMinutes: 25, days: 1, notes: null, baseVersion: 1 },
    { id: '44444444-4444-4444-8444-4444444444d2', areaId: AREA, product: 'cellulose', materialQty: 40, materialUnit: 'bag', hours: 9, crewSize: null, driveMinutes: null, days: null, notes: null, baseVersion: null },
  ],
};

const post = (headers: Record<string, string> = {}) =>
  POST(new NextRequest('http://localhost/api/crew/actuals', { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', ...headers } }));

const sentRows = () => db.rpc[0]![1].p_rows as Array<Record<string, unknown>>;

describe('POST /api/crew/actuals', () => {
  beforeEach(() => {
    db.rpc = [];
  });

  it('from a phone on the app from before bookings were jobs: the whole-job row goes without person-hours (kept on the server)', async () => {
    const res = await post();
    expect(res.status).toBe(200);
    expect(db.rpc[0]![0]).toBe('sync_job_actuals');
    const [whole, area] = sentRows();
    expect(whole).not.toHaveProperty('actual_hours');
    expect(whole).toMatchObject({ actual_drive_minutes: 25, actual_crew_size: 2, actual_days: 1, base_row_version: 1 });
    // An area's row is as it was (that app has the area hours).
    expect(area).toMatchObject({ area_id: AREA, actual_hours: 9 });
  });

  it('from the app that shows the person-hours: sent as the phone holds them, a blank one too', async () => {
    const res = await post({ [CREW_APP_HEADER]: CREW_APP_READS_BOOKINGS });
    expect(res.status).toBe(200);
    const [whole] = sentRows();
    expect(whole).toHaveProperty('actual_hours', null);
  });
});

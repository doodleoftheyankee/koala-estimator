// POST /api/crew/actuals: what reaches sync_job_actuals. A phone still running the app from before
// bookings were jobs (no x-koala-crew-app header) has no whole-job person-hours field and always
// sends them blank: its whole-job row goes without them, so the person-hours the crew entered on
// the new app stay. The app that shows them sends them as it holds them (a blank one clears them).
// Supabase and the session are stand-ins; made-up ids only.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

/** The roles the route lets in, as it asks the session for them. */
const asked = vi.hoisted(() => ({ roles: [] as string[] }));
vi.mock('@/lib/server/auth', () => ({
  authorize: async (...roles: string[]) => ((asked.roles = roles), { profile: { userId: '00000000-0000-4000-8000-0000000007a5', role: 'crew' }, error: null }),
}));

const APPLIED = { status: 'applied', rows: 2, saved: [], conflicts: [], skipped: [] };
const db = vi.hoisted(() => ({ rpc: [] as Array<[string, Record<string, unknown>]>, answer: null as unknown }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    rpc: async (fn: string, args: Record<string, unknown>) => {
      db.rpc.push([fn, args]);
      return { data: db.answer, error: null };
    },
  }),
}));

import { CREW_APP_HEADER, CREW_APP_READS_BOOKINGS } from '@/lib/jobs/crewBooked';
import type { ActualsSyncResponse } from '@/lib/jobs/crew';
import type { LocalActuals } from '@/lib/offline/crewDb';
import { applyActualsResult as mainApplyActualsResult } from '@/lib/offline/__fixtures__/mainCrewSyncCore';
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
    db.answer = APPLIED;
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

  // The office took the quote off the job while a phone on origin/main's app held the attic's
  // numbers offline: sync_job_actuals saves the whole-job row and skips the attic's (named under
  // 'skipped', which that app does not know). Its own answer handling (origin/main's
  // applyActualsResult, word for word) must leave nothing unsent, or the job stays at "Syncing…"
  // and can never be completed.
  describe('a row the server skipped (an area no longer on the job)', () => {
    const WHOLE_ID = body.rows[0]!.id;
    const AREA_ID = body.rows[1]!.id;
    const skippedAnswer = {
      status: 'applied',
      rows: 1,
      saved: [{ id: WHOLE_ID, area_id: null, product: null, row_version: 2 }],
      conflicts: [],
      skipped: [{ area_id: AREA, product: 'cellulose' }],
    };
    // What the old phone holds: both rows changed since the server's versions (the attic's never sent).
    const held: LocalActuals = {
      jobId: JOB,
      ownerId: '00000000-0000-4000-8000-0000000007a5',
      rows: [
        { id: WHOLE_ID, areaId: null, product: null, materialQty: null, materialUnit: null, hours: null, crewSize: 2, driveMinutes: 25, days: 1, notes: null,
          onServer: true, base: { materialQty: null, hours: null, crewSize: null, driveMinutes: null, days: null, notes: null }, baseVersion: 1, changedElsewhere: null },
        { id: AREA_ID, areaId: AREA, product: 'cellulose', materialQty: 40, materialUnit: 'bag', hours: 9, crewSize: null, driveMinutes: null, days: null, notes: null,
          onServer: false, base: null, baseVersion: null, changedElsewhere: null },
      ],
      syncState: 'pending',
      mutationId: body.mutationId,
      lastError: null,
      updatedAt: '2026-12-04T15:00:00.000Z',
      syncedAt: null,
    };
    const onOldPhone = (answer: ActualsSyncResponse) =>
      mainApplyActualsResult(held, { mutationId: body.mutationId, rows: body.rows as never }, answer, '2026-12-04T15:01:00.000Z', () => '55555555-5555-4555-8555-5555555555d1');

    it('to a phone on the app from before bookings were jobs: the skipped row reads as saved, so the phone is synced and can complete', async () => {
      db.answer = skippedAnswer;
      const res = await post();
      expect(res.status).toBe(200);
      const answer = (await res.json()) as ActualsSyncResponse;
      expect(answer).toMatchObject({ status: 'applied' });
      if (answer.status !== 'applied') throw new Error('applied');
      expect(answer.saved).toEqual([
        { id: WHOLE_ID, areaId: null, product: null, rowVersion: 2 },
        { id: AREA_ID, areaId: AREA, product: 'cellulose', rowVersion: 0 },
      ]);
      const after = onOldPhone(answer);
      expect(after.syncState).toBe('synced');
      expect(after.mutationId).toBe(body.mutationId);
    });

    it('to the app that reads bookings: the answer as the server gave it (that app clears skipped rows itself)', async () => {
      db.answer = skippedAnswer;
      const res = await post({ [CREW_APP_HEADER]: CREW_APP_READS_BOOKINGS });
      const answer = (await res.json()) as ActualsSyncResponse;
      if (answer.status !== 'applied') throw new Error('applied');
      expect(answer.saved).toEqual([{ id: WHOLE_ID, areaId: null, product: null, rowVersion: 2 }]);
      expect(answer.skipped).toEqual([{ areaId: AREA, product: 'cellulose' }]);
      // The same answer would leave an old phone sending the attic again for ever.
      expect(onOldPhone(answer).syncState).toBe('pending');
    });
  });

  // The crew app is open to an estimator to look only (Dec 2026): actuals stay the crew's, the
  // owner's and the office's (the route asks for those roles; sync_job_actuals refuses the rest too).
  it('is never for an estimator', async () => {
    await post();
    expect(asked.roles).toEqual(['crew', 'owner', 'office']);
  });
});

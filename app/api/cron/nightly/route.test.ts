// The nightly cron is also the backstop for automatic appointment updates from ServiceMinder: with
// the secret it runs one (when due: the database decides) before the learning run, and says what it
// did in counts only; a failed update never stops the learning run, and without the secret nothing
// runs at all.
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('server-only', () => ({}));
const s = vi.hoisted(() => ({ syncs: [] as string[], nightly: 0, syncThrows: false, outcome: { ran: true, status: 'ok', result: { status: 'ok', error_kind: null, counts: { row_count: 10, added: 1, updated: 0, unchanged: 9, removed: 0, cancelled: 0, problems: 0 }, error: null } } as unknown }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({}) }));
vi.mock('@/lib/appointments/sync/server', () => ({ productionSyncDeps: () => ({}) }));
vi.mock('@/lib/appointments/sync/run', () => ({
  runServiceMinderSync: async (trigger: string) => {
    s.syncs.push(trigger);
    if (s.syncThrows) throw new Error('boom');
    return s.outcome;
  },
}));
vi.mock('@/lib/learning/nightly', () => ({
  runNightly: async () => {
    s.nightly += 1;
    return { expiredQuotes: 0, calibration: { status: 'skipped' }, winModel: { status: 'skipped' }, deviationOutcomesUpdated: 0 };
  },
}));

const { GET } = await import('./route');
const req = (auth?: string) => new NextRequest('http://localhost/api/cron/nightly', { headers: auth ? { authorization: auth } : {} });

beforeEach(() => {
  s.syncs = [];
  s.nightly = 0;
  s.syncThrows = false;
  process.env.CRON_SECRET = 'cron-test-secret';
  process.env.VERCEL_ENV = 'production';
});
afterAll(() => {
  delete process.env.VERCEL_ENV;
});

describe('GET /api/cron/nightly', () => {
  it('runs an appointment update (the backstop), then the learning run, and reports the update in counts only', async () => {
    const res = await GET(req('Bearer cron-test-secret'));
    expect(res.status).toBe(200);
    expect(s.syncs).toEqual(['cron']);
    expect(s.nightly).toBe(1);
    const body = await res.json();
    expect(body.appointmentSync).toEqual({ ran: true, status: 'ok', errorKind: null, counts: { row_count: 10, added: 1, updated: 0, unchanged: 9, removed: 0, cancelled: 0, problems: 0 } });
  });

  it('a failed or not-due update never stops the learning run', async () => {
    s.syncThrows = true;
    const res = await GET(req('Bearer cron-test-secret'));
    expect(res.status).toBe(200);
    expect(s.nightly).toBe(1);
    expect((await res.json()).appointmentSync).toEqual({ ran: false, status: 'failed', errorKind: 'error', counts: null });
    s.syncThrows = false;
    s.outcome = { ran: false };
    expect((await (await GET(req('Bearer cron-test-secret'))).json()).appointmentSync).toEqual({ ran: false, status: null, errorKind: null, counts: null });
  });

  it('on a preview (it shares the production database) the learning run goes on and no update runs', async () => {
    process.env.VERCEL_ENV = 'preview';
    const res = await GET(req('Bearer cron-test-secret'));
    expect(res.status).toBe(200);
    expect(s.syncs).toEqual([]);
    expect(s.nightly).toBe(1);
    expect((await res.json()).appointmentSync).toEqual({ ran: false, status: null, errorKind: 'not_here', counts: null });
  });

  it('without the secret nothing runs', async () => {
    expect((await GET(req('Bearer wrong'))).status).toBe(401);
    expect((await GET(req())).status).toBe(401);
    expect(s.syncs).toEqual([]);
    expect(s.nightly).toBe(0);
  });
});

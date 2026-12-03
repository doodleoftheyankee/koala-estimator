// Opening the app starts an update after the answer is sent (next/server after()), at most once a
// minute per server: the database's lock decides whether it is due. Outside a request it does nothing,
// and on a preview deployment (it shares the production database) it never starts one.
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const s = vi.hoisted(() => ({ after: [] as Array<() => Promise<void>>, throwOutside: false, runs: [] as string[] }));
vi.mock('next/server', () => ({
  after: (fn: () => Promise<void>) => {
    if (s.throwOutside) throw new Error('after() was called outside a request scope');
    s.after.push(fn);
  },
}));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({}) }));
vi.mock('./run', () => ({
  runServiceMinderSync: async (trigger: string) => {
    s.runs.push(trigger);
    return { ran: false };
  },
  supabaseSyncStore: () => ({}),
}));

const { OPEN_CHECK_EVERY_MS, resetOpenCheck, startAutoSync } = await import('./server');

beforeEach(() => {
  s.after = [];
  s.runs = [];
  s.throwOutside = false;
  process.env.VERCEL_ENV = 'production';
  delete process.env.SERVICEMINDER_SYNC_ENABLED;
  resetOpenCheck();
});
afterAll(() => {
  delete process.env.VERCEL_ENV;
});

describe('startAutoSync', () => {
  it('runs an update after the answer, as the app being opened', async () => {
    expect(startAutoSync(1_000_000)).toBe(true);
    expect(s.runs).toEqual([]);
    expect(s.after).toHaveLength(1);
    await s.after[0]!();
    expect(s.runs).toEqual(['open']);
  });

  it('asks at most once a minute on one server', () => {
    expect(startAutoSync(1_000_000)).toBe(true);
    expect(startAutoSync(1_000_000 + OPEN_CHECK_EVERY_MS - 1)).toBe(false);
    expect(startAutoSync(1_000_000 + OPEN_CHECK_EVERY_MS)).toBe(true);
    expect(s.after).toHaveLength(2);
  });

  it('does nothing outside a request, and never throws', () => {
    s.throwOutside = true;
    expect(startAutoSync(5_000_000)).toBe(false);
  });

  it('does nothing on a preview or a development deployment: they share the production database', () => {
    for (const env of ['preview', 'development']) {
      process.env.VERCEL_ENV = env;
      process.env.SERVICEMINDER_SYNC_ENABLED = 'true';
      resetOpenCheck();
      expect(startAutoSync(9_000_000)).toBe(false);
    }
    expect(s.after).toEqual([]);
    expect(s.runs).toEqual([]);
  });

  it('off Vercel, only with SERVICEMINDER_SYNC_ENABLED (the tests)', () => {
    delete process.env.VERCEL_ENV;
    expect(startAutoSync(9_000_000)).toBe(false);
    process.env.SERVICEMINDER_SYNC_ENABLED = 'true';
    expect(startAutoSync(9_000_000)).toBe(true);
    expect(s.after).toHaveLength(1);
  });
});

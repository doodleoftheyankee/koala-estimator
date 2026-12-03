// Opening the app starts an update after the answer is sent (next/server after()), at most once a
// minute per server: the database's lock decides whether it is due. Outside a request it does nothing.
import { beforeEach, describe, expect, it, vi } from 'vitest';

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
  resetOpenCheck();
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
});

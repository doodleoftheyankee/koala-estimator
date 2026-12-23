// The phone's asking for a job's roof (lib/offline/crewRoof.ts): the first ask may start the lookup, and
// while one runs the phone asks the same way again, so a job that waited on another job's lookup of the
// same house gets it as soon as it is there. Stand-ins for the phone's store and the server.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const meta = new Map<string, unknown>();
vi.mock('./crewDb', () => ({
  crewDb: () => ({ meta: { get: async (k: string) => (meta.has(k) ? { key: k, value: meta.get(k) } : undefined), put: async (r: { key: string; value: unknown }) => void meta.set(r.key, r.value) } }),
  getOwnCachedJob: async () => ({ id: 'j1' }),
}));
import { refreshJobRoof } from './crewRoof';

const calls: Array<{ method: string; body: unknown }> = [];
beforeEach(() => {
  meta.clear();
  calls.length = 0;
  vi.useFakeTimers();
  vi.stubGlobal('navigator', { onLine: true });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const server = (states: string[]) =>
  vi.stubGlobal('fetch', async (_url: string, init: { method?: string; body?: string }) => {
    calls.push({ method: init.method ?? 'GET', body: init.body ? JSON.parse(init.body) : null });
    return new Response(JSON.stringify({ state: states[Math.min(calls.length - 1, states.length - 1)], stamp: null }));
  });

describe('asking for the roof of a job', () => {
  it('asks again while a lookup runs, the way it first asked, and never taps Try again by itself', async () => {
    server(['looking', 'looking', 'no_address']);
    const done = refreshJobRoof('u', 'j1', { ensure: true, retry: true });
    await vi.runAllTimersAsync();
    await done;
    expect(calls).toEqual([
      { method: 'POST', body: { have: null, retry: true } },
      { method: 'POST', body: { have: null } },
      { method: 'POST', body: { have: null } },
    ]);
    expect(meta.get('roof:u:j1')).toMatchObject({ state: 'no_address' });
  });

  it('the background sync only reads', async () => {
    server(['looking', 'none']);
    const done = refreshJobRoof('u', 'j1', { ensure: false });
    await vi.runAllTimersAsync();
    await done;
    expect(calls.map((c) => c.method)).toEqual(['GET', 'GET']);
  });
});

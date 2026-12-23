// The phone's asking for a job's roof (lib/offline/crewRoof.ts): the first ask may start the lookup, and
// while one runs the phone asks the same way again, so a job that waited on another job's lookup of the
// same house gets it as soon as it is there. Stand-ins for the phone's store and the server.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const meta = new Map<string, unknown>();
vi.mock('./crewDb', () => ({
  crewDb: () => ({ meta: { get: async (k: string) => (meta.has(k) ? { key: k, value: meta.get(k) } : undefined), put: async (r: { key: string; value: unknown }) => void meta.set(r.key, r.value) } }),
  getOwnCachedJob: async () => ({ id: 'j1' }),
}));
import { isRoofLooking, isRoofUnreachable, refreshJobRoof, subscribeRoofLooking } from './crewRoof';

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

  /** The server's answer held until the test lets it go; `during`: read while it is out. */
  const heldServer = (answer: () => Response) => {
    let go!: () => void;
    const gate = new Promise<void>((r) => (go = r));
    vi.stubGlobal('fetch', async (_url: string, init: { method?: string; body?: string }) => {
      calls.push({ method: init.method ?? 'GET', body: init.body ? JSON.parse(init.body) : null });
      await gate;
      return answer();
    });
    return go;
  };
  const kept = (state: string, more: object = {}) => meta.set('roof:u:j1', { state, stamp: null, picture: null, savedAt: '2026-12-23T15:00:00.000Z', ...more });

  it('says it is looking while the server may be, whatever the phone last heard; a finished job and a remembered failure keep their words', async () => {
    const during = async (state: string, closed = false) => {
      kept(state, state === 'failed' ? { failure: { code: 'not_found', canRetry: true } } : {});
      const go = heldServer(() => new Response(JSON.stringify({ state: 'none', stamp: null })));
      const done = refreshJobRoof('u', 'j1', { ensure: true, closed });
      await vi.advanceTimersByTimeAsync(1);
      const looking = isRoofLooking('j1');
      go();
      await done;
      expect(isRoofLooking('j1')).toBe(false);
      return looking;
    };
    for (const state of ['no_address', 'busy', 'not_configured', 'none']) expect([state, await during(state)]).toEqual([state, true]);
    expect(await during('failed')).toBe(false);
    expect(await during('none', true)).toBe(false);
  });

  it('remembers, for the open sheet, that the server did not answer, until it does', async () => {
    vi.stubGlobal('fetch', async () => new Response('{}', { status: 500 }));
    await refreshJobRoof('u', 'j1', { ensure: true });
    expect(isRoofUnreachable('j1')).toBe(true);
    expect(meta.has('roof:u:j1')).toBe(false);
    server(['no_address']);
    await refreshJobRoof('u', 'j1', { ensure: true });
    expect(isRoofUnreachable('j1')).toBe(false);
    // A lookup that never finishes while the sheet waits is not an answer either.
    server(['looking']);
    const done = refreshJobRoof('u', 'j1', { ensure: true });
    await vi.runAllTimersAsync();
    await done;
    expect(isRoofUnreachable('j1')).toBe(true);
  });

  it('a background read that gets no answer either does not take back what the open sheet says; one that does get an answer may', async () => {
    vi.stubGlobal('fetch', async () => new Response('{}', { status: 503 }));
    await refreshJobRoof('u', 'j1', { ensure: true });
    const said: boolean[] = [];
    const stop = subscribeRoofLooking(() => said.push(isRoofUnreachable('j1')));
    await refreshJobRoof('u', 'j1', { ensure: false });
    stop();
    expect(isRoofUnreachable('j1')).toBe(true);
    expect(said).not.toContain(false);
    server(['none']);
    await refreshJobRoof('u', 'j1', { ensure: false });
    expect(isRoofUnreachable('j1')).toBe(false);
  });

  it('a sheet opened while the background sync is reading still asks the way a sheet does, after it', async () => {
    const go = heldServer(() => new Response(JSON.stringify({ state: 'none', stamp: null })));
    const read = refreshJobRoof('u', 'j1', { ensure: false });
    const sheet = refreshJobRoof('u', 'j1', { ensure: true });
    const twice = refreshJobRoof('u', 'j1', { ensure: true });
    go();
    await Promise.all([read, sheet, twice]);
    expect(calls.map((c) => c.method)).toEqual(['GET', 'POST']);
  });

  describe('Try again tapped while another ask is still out', () => {
    /** The first ask is held; it answers `first`, every later one `later`. */
    const heldFirst = (first: object, later: object) => {
      let go!: () => void;
      const gate = new Promise<void>((r) => (go = r));
      vi.stubGlobal('fetch', async (_url: string, init: { method?: string; body?: string }) => {
        const n = calls.push({ method: init.method ?? 'GET', body: init.body ? JSON.parse(init.body) : null });
        if (n === 1) await gate;
        return new Response(JSON.stringify({ stamp: null, ...(n === 1 ? first : later) }));
      });
      return go;
    };
    const FAILED = { state: 'failed', failure: { code: 'timeout', canRetry: true } };

    it('says it is looking at once, and is sent after the opening check; a double tap is one try', async () => {
      kept('failed', { failure: FAILED.failure });
      const go = heldFirst(FAILED, { state: 'no_address' });
      const opening = refreshJobRoof('u', 'j1', { ensure: true });
      await vi.advanceTimersByTimeAsync(1);
      expect(isRoofLooking('j1')).toBe(false);
      const said: boolean[] = [];
      const stop = subscribeRoofLooking(() => said.push(isRoofLooking('j1')));
      const taps = [1, 2].map(() => refreshJobRoof('u', 'j1', { ensure: true, retry: true }));
      expect(isRoofLooking('j1')).toBe(true);
      go();
      await Promise.all([opening, ...taps]);
      stop();
      expect(calls.map((c) => c.body)).toEqual([{ have: null }, { have: null, retry: true }]);
      // Looking the whole way, never the old reason in between; then the answer.
      expect(said.slice(0, said.indexOf(false))).not.toHaveLength(0);
      expect(said.slice(said.indexOf(false))).not.toContain(true);
      expect(isRoofLooking('j1')).toBe(false);
      expect(meta.get('roof:u:j1')).toMatchObject({ state: 'no_address' });
    });

    it('after the background sync’s read too', async () => {
      kept('failed', { failure: FAILED.failure });
      const go = heldFirst(FAILED, { state: 'no_address' });
      const read = refreshJobRoof('u', 'j1', { ensure: false });
      const tap = refreshJobRoof('u', 'j1', { ensure: true, retry: true });
      expect(isRoofLooking('j1')).toBe(true);
      go();
      await Promise.all([read, tap]);
      expect(calls).toEqual([{ method: 'GET', body: null }, { method: 'POST', body: { have: null, retry: true } }]);
    });

    it('a lookup that ran meanwhile is the try that was asked for: not a second one', async () => {
      kept('failed', { failure: FAILED.failure });
      const go = heldFirst({ state: 'looking' }, FAILED);
      const opening = refreshJobRoof('u', 'j1', { ensure: true });
      const tap = refreshJobRoof('u', 'j1', { ensure: true, retry: true });
      go();
      await vi.runAllTimersAsync();
      await Promise.all([opening, tap]);
      expect(calls.some((c) => (c.body as { retry?: boolean }).retry)).toBe(false);
      expect(isRoofLooking('j1')).toBe(false);
    });
  });

  it('the background sync only reads', async () => {
    server(['looking', 'none']);
    const done = refreshJobRoof('u', 'j1', { ensure: false });
    await vi.runAllTimersAsync();
    await done;
    expect(calls.map((c) => c.method)).toEqual(['GET', 'GET']);
  });

  it('gives up a background read that never ends, so the next round can ask again', async () => {
    vi.stubGlobal(
      'fetch',
      (_url: string, init: { signal?: AbortSignal }) => new Promise((_ok, no) => init.signal?.addEventListener('abort', () => no(new Error('aborted')))),
    );
    let ended = false;
    void refreshJobRoof('u', 'j1', { ensure: false }).then(() => (ended = true));
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(ended).toBe(true);
  });
});

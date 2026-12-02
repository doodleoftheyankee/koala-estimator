// A change made while an older save of the same lookup is still on its way (bad signal) waits for
// that save's answer, so the older one never lands after it. But the page going to the background
// or closing, or the signal coming back, must not wait on an answer the page may never hear: the
// change goes at once, it stays on the phone until every save of the lookup is answered (the next
// open sends it again), and once both are answered the newest values go once more, as the server may
// have taken the two in either order. A save the server never answers is given up after a while.
// Signing out sends what waits before the phone's copies go, and keeps nothing on the phone after. "Wrong house" un-checks the lookup it
// replaces: that change is kept on the phone too, though no house shows that lookup any more.
//
// Each "page" is a fresh copy of the store with its own window and document (a page that is gone
// stays gone), on the same IndexedDB (fake-indexeddb). The server holds each PATCH until the test
// answers it, and keeps what it accepted per lookup, in order. Made-up people and addresses only.
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fixture from '@/lib/roof/__fixtures__/takeoff.json';
import { compactTakeoff, takeoffSchema } from '@/lib/roof/lookup';

const result = compactTakeoff(takeoffSchema.parse(structuredClone(fixture)));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const EST = { userId: '00000000-0000-4000-8000-0000000007d1', fullName: 'Hollis Holdout' };
const E1 = 'e0000000-0000-4000-8000-0000000007d1';

type Body = { confirmed?: boolean; choices?: { overhangIn?: number | null } };
type Patch = { id: string; body: Body; keepalive: boolean; signal: AbortSignal | null; done: boolean; answer: (status: number) => void };

/** The server: POST /api/roof hands out the next id; each PATCH waits for `answer(status)` unless `auto` answers it at once (0: no answer at all). */
function server() {
  const patches: Patch[] = [];
  const rows = new Map<string, { confirmed: boolean; overhangIn?: number | null }>();
  const ids: string[] = [];
  const s = {
    patches,
    rows,
    ids,
    /** Status to answer a PATCH with at once, or null to hold it. */
    auto: ((): number | null => 200) as (p: Patch) => number | null,
    /** The server saved this change (it may never answer the page). */
    apply(id: string, body: Body) {
      const r = rows.get(id) ?? { confirmed: false };
      if (body.confirmed !== undefined) r.confirmed = body.confirmed;
      if (body.choices) r.overhangIn = body.choices.overhangIn;
      rows.set(id, r);
    },
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') {
        const id = decodeURIComponent(url.split('/').pop()!);
        const body = JSON.parse(String(init.body)) as Body;
        return new Promise<Response>((resolve, reject) => {
          const p: Patch = {
            id,
            body,
            keepalive: Boolean(init.keepalive),
            signal: init.signal ?? null,
            done: false,
            answer: (status) => {
              if (p.done) return;
              p.done = true;
              if (status === 0) return reject(new TypeError('Failed to fetch'));
              if (status === 200) s.apply(id, body);
              resolve(new Response(JSON.stringify(status === 200 ? { lookupId: id, check: null, choices: body.choices ?? null } : { error: 'No.' }), { status }));
            },
          };
          p.signal?.addEventListener('abort', () => {
            if (p.done) return;
            p.done = true;
            reject(new DOMException('The operation was aborted.', 'AbortError'));
          });
          patches.push(p);
          const now = s.auto(p);
          if (now !== null) p.answer(now);
        });
      }
      const lookupId = ids.shift() ?? 'look-extra';
      return new Response(JSON.stringify({ lookupId, result, reused: false, lookedUpAt: '2026-12-01T12:00:00Z', check: null, choices: null }), { status: 200 });
    }),
  );
  return s;
}

/** A page of the app (a fresh copy of the store, its own window and document), signed in. */
async function page() {
  const win = new EventTarget();
  const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' as DocumentVisibilityState });
  vi.stubGlobal('window', win);
  vi.stubGlobal('document', doc);
  vi.stubGlobal('navigator', { onLine: true });
  vi.stubGlobal('sessionStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
  vi.resetModules();
  const store = await import('./roofLookup');
  const saved = await import('./savedLookups');
  store.setLookupViewer(EST);
  return {
    store,
    saved,
    hide() {
      doc.visibilityState = 'hidden';
      doc.dispatchEvent(new Event('visibilitychange'));
    },
    close() {
      win.dispatchEvent(new Event('pagehide'));
    },
    online() {
      win.dispatchEvent(new Event('online'));
    },
  };
}

const overhangs = (s: ReturnType<typeof server>, id: string) => s.patches.filter((p) => p.id === id).map((p) => p.body.choices?.overhangIn);

beforeEach(async () => {
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('sessionStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
  const { db } = await import('./db');
  await db().roofLookups.clear();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** The overhang set to 18 (its save held by the server), then to 24 while it is still on its way, and 24's own save time passes. */
async function slowThenNewer(address: string, id: string) {
  const srv = server();
  srv.ids.push(id);
  srv.auto = (p) => (p.id === id && srv.patches.filter((q) => q.id === id).length === 1 ? null : 200);
  const pg = await page();
  pg.store.startRoofLookup({ estimateId: E1, areaId: 'a1', address });
  await vi.waitFor(() => expect(pg.store.houseLookup(E1, address).last?.lookupId).toBe(id));
  pg.store.setLookupOverhang(E1, address, 18);
  await vi.waitFor(() => expect(srv.patches).toHaveLength(1), { timeout: 3000 });
  pg.store.setLookupOverhang(E1, address, 24);
  await wait(900);
  // Held: the older one has not answered.
  expect(overhangs(srv, id)).toEqual([18]);
  return { srv, pg };
}

describe('a newer change while an older save of the same lookup is still on its way', () => {
  it('goes at once when the page goes to the background or closes (keepalive), and the server ends on it whichever lands last', async () => {
    const address = '1 Holdout Ln, Newark, DE 19711';
    const id = 'look-hold-hidden';
    const { srv, pg } = await slowThenNewer(address, id);
    pg.hide();
    pg.close();
    await wait(50);
    expect(overhangs(srv, id)).toEqual([18, 24]);
    expect(srv.patches[1]!.keepalive).toBe(true);
    expect(srv.rows.get(id)?.overhangIn).toBe(24);
    // The older one lands last: the newest values go once more, and the server ends on them.
    srv.patches[0]!.answer(200);
    await wait(50);
    expect(overhangs(srv, id)).toEqual([18, 24, 24]);
    expect(srv.rows.get(id)?.overhangIn).toBe(24);
    await vi.waitFor(async () => expect((await pg.saved.ownRows(EST.userId)).find((r) => r.lookupId === id)?.unsent ?? null).toBeNull());
  }, 10000);

  it('goes at once when the signal comes back', async () => {
    const address = '2 Holdout Ln, Newark, DE 19711';
    const id = 'look-hold-online';
    const { srv, pg } = await slowThenNewer(address, id);
    pg.online();
    await wait(50);
    expect(overhangs(srv, id)).toEqual([18, 24]);
  }, 10000);

  it('the page is killed before the older one answers, which the server then takes last: the phone kept the newer change, and the next open sends it', async () => {
    const address = '3 Holdout Ln, Newark, DE 19711';
    const id = 'look-hold-killed';
    const { srv, pg } = await slowThenNewer(address, id);
    pg.hide();
    pg.close();
    await wait(50);
    expect(overhangs(srv, id)).toEqual([18, 24]);
    // Answered, but the older one has not: the newer values stay on the phone.
    await wait(50);
    expect((await pg.saved.ownRows(EST.userId)).find((r) => r.lookupId === id)?.unsent?.choices?.overhangIn).toBe(24);
    // The page is gone (its held request never answers it); the server did take the older one, last.
    srv.apply(id, srv.patches[0]!.body);
    expect(srv.rows.get(id)?.overhangIn).toBe(18);
    await page();
    await vi.waitFor(() => expect(srv.rows.get(id)?.overhangIn).toBe(24), { timeout: 3000 });
  }, 10000);

  it('a save the server never answers is given up after a while, so the newer change goes', async () => {
    const address = '4 Holdout Ln, Newark, DE 19711';
    const id = 'look-hold-hung';
    const timers = vi.spyOn(globalThis, 'setTimeout');
    const { srv, pg } = await slowThenNewer(address, id);
    const hung = srv.patches[0]!;
    expect(hung.signal).not.toBeNull();
    // Its time runs out (the timer the store set for it, run now).
    const giveUp = timers.mock.calls.find((c) => c[1] === pg.store.SAVE_TIMEOUT_MS);
    expect(giveUp).toBeDefined();
    (giveUp![0] as () => void)();
    await wait(50);
    expect(hung.signal!.aborted).toBe(true);
    expect(overhangs(srv, id)).toEqual([18, 24]);
    expect(srv.rows.get(id)?.overhangIn).toBe(24);
  }, 10000);

  it('signing out sends it before the phone copies go, and waits for the answers: the server ends on it', async () => {
    const address = '5 Holdout Ln, Newark, DE 19711';
    const id = 'look-hold-signout';
    const { srv, pg } = await slowThenNewer(address, id);
    // components/SignOutButton: what waits goes first, then the copies go and the page leaves.
    const sent = pg.store.sendBeforeSignOut();
    await wait(20);
    expect(overhangs(srv, id)).toEqual([18, 24]);
    // The older one lands last, while sign-out still waits.
    srv.patches[0]!.answer(200);
    await sent;
    expect(srv.rows.get(id)?.overhangIn).toBe(24);
    // The copies go; nothing the page still hears after that is kept on the phone again.
    const { purgeRoofLookupCopies } = await import('./roofLookupCopies');
    await purgeRoofLookupCopies(null);
    pg.store.setLookupOverhang(E1, address, 30);
    await wait(900);
    expect(await pg.saved.ownRows(EST.userId)).toEqual([]);
  }, 10000);
});

describe('Wrong house while the check of the wrong one is still on its way', () => {
  /** The house checked (that save held by the server), then "Wrong house? Tap the right roof". */
  async function wrongHouse(address: string, wrong: string, right: string) {
    const srv = server();
    srv.ids.push(wrong, right);
    srv.auto = (p) => (p.id === wrong && p.body.confirmed === true ? null : 200);
    const pg = await page();
    pg.store.startRoofLookup({ estimateId: E1, areaId: 'a1', address });
    await vi.waitFor(() => expect(pg.store.houseLookup(E1, address).last?.lookupId).toBe(wrong));
    pg.store.confirmHouse(E1, address);
    await vi.waitFor(() => expect(srv.patches).toHaveLength(1));
    pg.store.startRoofLookup({ estimateId: E1, areaId: 'a1', address, pin: { lat: 39.68, lng: -75.75 } });
    await vi.waitFor(() => expect(pg.store.houseLookup(E1, address).last?.lookupId).toBe(right));
    await wait(100);
    return { srv, pg };
  }

  it('the un-check of the wrong lookup is kept on the phone until it goes, and goes when the page goes to the background', async () => {
    const { srv, pg } = await wrongHouse('6 Holdout Ln, Newark, DE 19711', 'look-wrong-kept', 'look-right-kept');
    const rows = await pg.saved.ownRows(EST.userId);
    expect(rows.find((r) => r.lookupId === 'look-wrong-kept')?.unsent).toEqual({ confirmed: false });
    // The phone's offline list of recent lookups shows the house, not the wrong lookup kept for its change.
    expect(pg.saved.recentFromRows(rows).map((x) => x.item.id)).toEqual(['look-right-kept']);
    pg.hide();
    await wait(50);
    expect(srv.patches.filter((p) => p.id === 'look-wrong-kept').map((p) => p.body)).toEqual([{ confirmed: true }, { confirmed: false }]);
    // The check lands last; once it is answered the un-check goes once more, and then nothing waits.
    srv.patches[0]!.answer(200);
    await wait(50);
    expect(srv.rows.get('look-wrong-kept')?.confirmed).toBe(false);
    await vi.waitFor(async () => expect((await pg.saved.ownRows(EST.userId)).some((r) => r.lookupId === 'look-wrong-kept')).toBe(false));
  }, 10000);

  it('then the page is killed: the next open sends the un-check, and the server ends un-checked', async () => {
    const { srv, pg } = await wrongHouse('7 Holdout Ln, Newark, DE 19711', 'look-wrong-killed', 'look-right-killed');
    pg.hide();
    pg.close();
    await wait(50);
    // The page is gone; the server did save the check, last.
    srv.apply('look-wrong-killed', { confirmed: true });
    await page();
    await vi.waitFor(() => expect(srv.rows.get('look-wrong-killed')?.confirmed).toBe(false), { timeout: 3000 });
  }, 10000);
});

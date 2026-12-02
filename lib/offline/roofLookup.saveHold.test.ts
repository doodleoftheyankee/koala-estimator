// A change made while an older save of the same lookup is still on its way (bad signal) waits for
// that save's answer, so the older one never lands after it. But the page going to the background
// or closing, or the signal coming back, must not wait on an answer the page may never hear: the
// change goes at once, it stays on the phone until every save of the lookup is answered (the next
// open sends it again), and once both are answered the newest values go once more, as the server may
// have taken the two in either order. A save the server never answers is given up after a while.
// Each save says when it was sent, and the server keeps the choices sent last, so an older save it
// takes late never goes back over a newer one. Signing out sends what waits before the phone's copies
// go (one that cannot go stays, parked for its owner), and keeps nothing more on the phone after.
// The same lookup opened elsewhere meanwhile opens on the change waiting, not the server's older
// choices. "Wrong house" un-checks the lookup it replaces: that change is kept on the phone too,
// though no house shows that lookup any more; and New lookup of a house whose check still waits
// carries the check over.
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
/** A PATCH as the server got it: its body, and when the phone says it sent it (app/api/roof/[id]: the choices sent last are kept). */
type Patch = { id: string; body: Body; sentAt: number | undefined; keepalive: boolean; signal: AbortSignal | null; done: boolean; answer: (status: number) => void };

/**
 * The server: POST /api/roof hands out the next id (or `reuse`: the same lookup again, with the
 * choices it has; a New lookup of a checked one keeps the check, as lib/roof/log inheritCheck does);
 * each PATCH waits for `answer(status)` unless `auto` answers it at once (0: no answer at all).
 */
function server() {
  const patches: Patch[] = [];
  const rows = new Map<string, { confirmed: boolean; overhangIn?: number | null; choices?: Body['choices']; sentAt?: number }>();
  const ids: string[] = [];
  const s = {
    patches,
    rows,
    ids,
    reuse: null as string | null,
    /** The lookup's result as the server sends it. */
    result: result as typeof result,
    /** Status to answer a PATCH with at once, or null to hold it. */
    auto: ((): number | null => 200) as (p: Patch) => number | null,
    /** The server saved this change (it may never answer the page): choices sent before the ones it has stay out. */
    apply(id: string, body: Body, sentAt?: number) {
      const r = rows.get(id) ?? { confirmed: false };
      if (body.confirmed !== undefined) r.confirmed = body.confirmed;
      if (body.choices && !(sentAt !== undefined && r.sentAt !== undefined && sentAt < r.sentAt)) {
        r.overhangIn = body.choices.overhangIn;
        r.choices = body.choices;
        r.sentAt = sentAt;
      }
      rows.set(id, r);
    },
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') {
        const id = decodeURIComponent(url.split('/').pop()!);
        const { sentAt, ...body } = JSON.parse(String(init.body)) as Body & { sentAt?: number; sentNow?: number };
        delete body.sentNow;
        return new Promise<Response>((resolve, reject) => {
          const p: Patch = {
            id,
            body,
            sentAt,
            keepalive: Boolean(init.keepalive),
            signal: init.signal ?? null,
            done: false,
            answer: (status) => {
              if (p.done) return;
              p.done = true;
              if (status === 0) return reject(new TypeError('Failed to fetch'));
              if (status === 200) s.apply(id, body, sentAt);
              const check = status === 200 && body.confirmed ? { at: '2026-12-02T12:00:00Z', by: EST.userId, byName: 'Hollis' } : null;
              resolve(new Response(JSON.stringify(status === 200 ? { lookupId: id, check, choices: rows.get(id)?.choices ?? null } : { error: 'No.' }), { status }));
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
      const post = JSON.parse(String(init?.body ?? '{}')) as { fresh?: boolean; replaces?: string };
      if (s.reuse) return new Response(JSON.stringify({ lookupId: s.reuse, result: s.result, reused: true, lookedUpAt: '2026-12-01T12:00:00Z', check: null, choices: rows.get(s.reuse)?.choices ?? null }), { status: 200 });
      const lookupId = ids.shift() ?? 'look-extra';
      const inherited = Boolean(post.fresh && post.replaces && rows.get(post.replaces)?.confirmed);
      if (inherited) s.apply(lookupId, { confirmed: true });
      const check = inherited ? { at: '2026-12-02T12:00:00Z', by: EST.userId, byName: 'Hollis' } : null;
      return new Response(JSON.stringify({ lookupId, result: s.result, reused: false, lookedUpAt: '2026-12-01T12:00:00Z', check, choices: null }), { status: 200 });
    }),
  );
  return s;
}

/** A page of the app (a fresh copy of the store, its own window and document), signed in (as `who`). */
async function page(who: { userId: string; fullName: string } = EST) {
  const win = new EventTarget();
  const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' as DocumentVisibilityState });
  const nav = { onLine: true };
  vi.stubGlobal('window', win);
  vi.stubGlobal('document', doc);
  vi.stubGlobal('navigator', nav);
  vi.stubGlobal('sessionStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
  vi.resetModules();
  const store = await import('./roofLookup');
  const saved = await import('./savedLookups');
  store.setLookupViewer(who);
  return {
    store,
    saved,
    nav,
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
    // The page is gone (its held request never answers it); the server takes the older one, last:
    // it was sent first, so the newer choices stay (app/api/roof/[id]).
    srv.apply(id, srv.patches[0]!.body, srv.patches[0]!.sentAt);
    expect(srv.rows.get(id)?.overhangIn).toBe(24);
    await page();
    await vi.waitFor(() => expect(srv.patches.filter((p) => p.id === id)).toHaveLength(3), { timeout: 3000 });
    expect(srv.rows.get(id)?.overhangIn).toBe(24);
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

// Review (wave 2, fourth round): what the hold and the page's own bookkeeping could not cover.
describe('a change held behind a slow save, and saves the server takes out of order', () => {
  it('the same lookup opened elsewhere (an estimate for the house) meanwhile opens on the change, and the server ends on it: its older choices never go back over it', async () => {
    const address = '9 Holdout Ln, Newark, DE 19711';
    const id = 'look-hold-reused';
    const srv = server();
    // A two-story house: the checklist starts on two floors, which the estimate's copy saves with the lookup.
    srv.result = { ...result, heights: { structures: [{ faces: result.faces.map((_, k) => k), eaveM: 6, ridgeM: 9, headroomM: 2, stories: 2 }] } } as typeof result;
    srv.reuse = id;
    srv.auto = (p) => (p.id === id && srv.patches.filter((q) => q.id === id).length === 1 ? null : 200);
    const pg = await page();
    // The Roof lookup page: 18, held by a slow save, then 24 held behind it.
    pg.store.startRoofLookup({ estimateId: null, areaId: null, address });
    await vi.waitFor(() => expect(pg.store.houseLookup(null, address).last?.lookupId).toBe(id));
    pg.store.setLookupOverhang(null, address, 18);
    await vi.waitFor(() => expect(srv.patches).toHaveLength(1), { timeout: 3000 });
    pg.store.setLookupOverhang(null, address, 24);
    await wait(900);
    // An estimate for the same house looks it up: the server answers with the lookup as it has it (no choices yet).
    pg.store.startRoofLookup({ estimateId: E1, areaId: 'a1', address });
    await vi.waitFor(() => expect(pg.store.houseLookup(E1, address).last?.lookupId).toBe(id));
    expect(pg.store.houseLookup(E1, address).overhangIn).toBe(24);
    await wait(900);
    srv.patches[0]!.answer(200);
    await wait(300);
    expect(overhangs(srv, id).at(-1)).toBe(24);
    expect({ server: srv.rows.get(id)?.overhangIn, page: pg.store.houseLookup(null, address).overhangIn, estimate: pg.store.houseLookup(E1, address).overhangIn }).toEqual({ server: 24, page: 24, estimate: 24 });
  }, 10000);

  it('Right house tapped while a save of the lookup is slow, then New lookup of the same house: the new lookup comes back checked, on the server too', async () => {
    const address = '10 Holdout Ln, Newark, DE 19711';
    const [id, id2] = ['look-hold-check', 'look-hold-check-new'];
    const srv = server();
    srv.ids.push(id, id2);
    // Only the overhang save of the first lookup is slow: the check is held behind it.
    srv.auto = (p) => (p.id === id && p.body.choices && srv.patches.filter((q) => q.id === id).length === 1 ? null : 200);
    const pg = await page();
    pg.store.startRoofLookup({ estimateId: E1, areaId: 'a1', address });
    await vi.waitFor(() => expect(pg.store.houseLookup(E1, address).last?.lookupId).toBe(id));
    pg.store.setLookupOverhang(E1, address, 18);
    await vi.waitFor(() => expect(srv.patches).toHaveLength(1), { timeout: 3000 });
    pg.store.confirmHouse(E1, address);
    await wait(100);
    pg.store.startRoofLookup({ estimateId: E1, areaId: 'a1', address, fresh: true });
    await vi.waitFor(() => expect(pg.store.houseLookup(E1, address).last?.lookupId).toBe(id2));
    srv.patches[0]!.answer(200);
    await wait(200);
    expect({ old: srv.rows.get(id)?.confirmed ?? false, shown: pg.store.houseLookup(E1, address).confirmed, server: srv.rows.get(id2)?.confirmed ?? false }).toEqual({ old: true, shown: true, server: true });
  }, 10000);

  it('signing out with no signal: the change waiting stays on the phone for its owner, and goes when they sign in again', async () => {
    const address = '11 Holdout Ln, Newark, DE 19711';
    const id = 'look-hold-offline-signout';
    const srv = server();
    srv.ids.push(id);
    const pg = await page();
    pg.store.startRoofLookup({ estimateId: E1, areaId: 'a1', address });
    await vi.waitFor(() => expect(pg.store.houseLookup(E1, address).last?.lookupId).toBe(id));
    pg.nav.onLine = false;
    pg.store.setLookupOverhang(E1, address, 18);
    await wait(900);
    expect(srv.patches).toEqual([]);
    // components/SignOutButton: nothing can go; then the copies go and the page leaves.
    await pg.store.sendBeforeSignOut(100);
    const { purgeRoofLookupCopies } = await import('./roofLookupCopies');
    await purgeRoofLookupCopies(null);
    expect((await pg.saved.ownRows(EST.userId)).map((r) => [r.lookupId, r.unsent?.choices?.overhangIn])).toEqual([[id, 18]]);
    // Signed in again later, with signal.
    await page();
    await vi.waitFor(() => expect(srv.rows.get(id)?.overhangIn).toBe(18), { timeout: 3000 });
    await vi.waitFor(async () => expect((await pg.saved.ownRows(EST.userId)).find((r) => r.lookupId === id)?.unsent ?? null).toBeNull());
  }, 10000);

  it('each save says when it was sent: an older one the server finishes after a newer one (given up after the timeout, or still open as the page signs out) leaves the newer choices', async () => {
    const timers = vi.spyOn(globalThis, 'setTimeout');
    // Given up after the timeout: the server was only slow.
    const a = await slowThenNewer('12 Holdout Ln, Newark, DE 19711', 'look-order-timeout');
    (timers.mock.calls.find((c) => c[1] === a.pg.store.SAVE_TIMEOUT_MS)![0] as () => void)();
    await wait(50);
    expect(overhangs(a.srv, 'look-order-timeout')).toEqual([18, 24]);
    expect(a.srv.patches[1]!.sentAt).toBeGreaterThan(a.srv.patches[0]!.sentAt!);
    a.srv.apply('look-order-timeout', a.srv.patches[0]!.body, a.srv.patches[0]!.sentAt);
    expect(a.srv.rows.get('look-order-timeout')?.overhangIn).toBe(24);
    // Still open as the page signs out (past the wait); the server takes it after the page has gone.
    const b = await slowThenNewer('13 Holdout Ln, Newark, DE 19711', 'look-order-signout');
    await b.pg.store.sendBeforeSignOut(100);
    expect(overhangs(b.srv, 'look-order-signout')).toEqual([18, 24]);
    const { purgeRoofLookupCopies } = await import('./roofLookupCopies');
    await purgeRoofLookupCopies(null);
    b.srv.apply('look-order-signout', b.srv.patches[0]!.body, b.srv.patches[0]!.sentAt);
    expect(b.srv.rows.get('look-order-signout')?.overhangIn).toBe(24);
  }, 15000);
});

// Review (wave 2, fifth round): a change parked on the phone at sign-out for its owner was lost when
// someone else on the same phone then looked up the same house (or just opened the Roof lookup page
// listing it): the phone keeps one row per house, and theirs replaced the parked one. Their own save
// of that lookup cleared it too.
describe("a change parked at sign-out, and someone else on the same phone at the same house", () => {
  const OWNER = { userId: '00000000-0000-4000-8000-0000000007d2', fullName: 'Opal Owner' };
  /** The overhang of each of a person's rows of this lookup with a change still waiting. */
  const waiting = async (saved: Awaited<ReturnType<typeof page>>['saved'], ownerId: string, id: string) =>
    (await saved.ownRows(ownerId)).filter((r) => r.lookupId === id && r.unsent).map((r) => r.unsent?.choices?.overhangIn);
  /** The estimator's change to `address` (lookup `id`, on the Roof lookup page) can't go and stays on the phone as they sign out. */
  const parked = async (address: string, id: string) => {
    const srv = server();
    srv.ids.push(id);
    const pg = await page();
    pg.store.startRoofLookup({ estimateId: null, areaId: null, address });
    await vi.waitFor(() => expect(pg.store.houseLookup(null, address).last?.lookupId).toBe(id));
    pg.nav.onLine = false;
    pg.store.setLookupOverhang(null, address, 18);
    await wait(900);
    await pg.store.sendBeforeSignOut(100);
    const { purgeRoofLookupCopies } = await import('./roofLookupCopies');
    await purgeRoofLookupCopies(null);
    expect(await waiting(pg.saved, EST.userId, id)).toEqual([18]);
    // The owner signs in on the phone: everyone else's copies go, but not one with a change waiting.
    const { keepOnlyRoofLookupsOf } = await import('./db');
    await keepOnlyRoofLookupsOf(OWNER.userId);
    srv.reuse = id;
    return srv;
  };
  /** The estimator signs in again with signal: the change goes. */
  const back = async (srv: ReturnType<typeof server>, id: string) => {
    await page(EST);
    await vi.waitFor(() => expect(srv.rows.get(id)?.overhangIn).toBe(18), { timeout: 3000 });
  };

  it('the owner looks up the same house: the change still goes when the estimator signs in again', async () => {
    const address = '14 Holdout Ln, Newark, DE 19711';
    const id = 'look-parked-owner';
    const srv = await parked(address, id);
    const owner = await page(OWNER);
    owner.store.startRoofLookup({ estimateId: null, areaId: null, address });
    await vi.waitFor(() => expect(owner.store.houseLookup(null, address).last?.lookupId).toBe(id));
    await vi.waitFor(async () => expect((await owner.saved.ownRows(OWNER.userId)).map((r) => r.lookupId)).toContain(id));
    expect(await waiting(owner.saved, EST.userId, id)).toEqual([18]);
    await back(srv, id);
  }, 10000);

  it("the owner's Roof lookup page keeps the house from its recent list, and the owner saves a change of their own: the estimator's change still waits for them, and does not go over the owner's newer one", async () => {
    const address = '15 Holdout Ln, Newark, DE 19711';
    const id = 'look-parked-recent';
    const srv = await parked(address, id);
    const owner = await page(OWNER);
    const fetchNow = globalThis.fetch;
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) =>
      !init?.method && url.startsWith('/api/roof?id=') ? new Response(JSON.stringify({ lookupId: id, result: srv.result, lookedUpAt: '2026-12-01T12:00:00Z', pin: null, check: null, choices: null }), { status: 200 }) : fetchNow(url, init),
    );
    await owner.store.keepRecentOnPhone([{ id, lookedUpAt: '2026-12-01T12:00:00Z', label: address, tapped: false, by: 'Hollis', atticFloorSqft: 1450, deckSqft: 1600, lowerRoofSqft: null, roofSqft: 1900, mainPitch: 6 }], OWNER.userId);
    expect((await owner.saved.ownRows(OWNER.userId)).map((r) => r.lookupId)).toContain(id);
    expect(await waiting(owner.saved, EST.userId, id)).toEqual([18]);
    // The owner opens it and changes the waste: their save goes, and the estimator's still waits.
    owner.store.showLookup(null, address, { lookupId: id, result: srv.result, reused: true, lookedUpAt: '2026-12-01T12:00:00Z', pin: null });
    owner.store.setLookupWaste(null, address, 15);
    await vi.waitFor(() => expect(srv.patches.some((p) => p.id === id && p.done)).toBe(true), { timeout: 3000 });
    await wait(100);
    expect(await waiting(owner.saved, EST.userId, id)).toEqual([18]);
    // The estimator signs in again: their change goes, but it was made before the owner's, which the
    // server keeps (app/api/roof/[id]); nothing of theirs waits any more.
    await page(EST);
    await vi.waitFor(() => expect(srv.patches.filter((p) => p.id === id && p.done && p.body.choices?.overhangIn === 18)).toHaveLength(1), { timeout: 3000 });
    expect(srv.rows.get(id)?.choices).toMatchObject({ overhangIn: null, wastePct: 15 });
    await vi.waitFor(async () => expect(await waiting(owner.saved, EST.userId, id)).toEqual([]));
  }, 10000);

  // Review (wave 2, sixth round): the change parked at sign-out was sent with the time it went, so it
  // went over a newer change the owner saved for the same lookup meanwhile. It says when it was made
  // now, the server keeps the choices made last whoever made them, and the estimator's phone then
  // shows the owner's choices instead of its own.
  it("the owner saves a newer change of the same lookup: the estimator's change, made before it, does not go over it when they sign in again, and their phone shows the owner's", async () => {
    const address = '16 Holdout Ln, Newark, DE 19711';
    const id = 'look-parked-newer';
    const srv = await parked(address, id);
    const owner = await page(OWNER);
    owner.store.startRoofLookup({ estimateId: null, areaId: null, address });
    await vi.waitFor(() => expect(owner.store.houseLookup(null, address).last?.lookupId).toBe(id));
    owner.store.setLookupOverhang(null, address, 24);
    await vi.waitFor(() => expect(srv.rows.get(id)?.overhangIn).toBe(24), { timeout: 3000 });
    const ownerSent = srv.patches.at(-1)!.sentAt!;
    // The estimator signs in again and opens the house before their change has gone: it shows their change.
    const est = await page(EST);
    await vi.waitFor(async () => expect(await waiting(est.saved, EST.userId, id)).toEqual([18]));
    await wait(50);
    est.store.startRoofLookup({ estimateId: null, areaId: null, address });
    await vi.waitFor(() => expect(est.store.houseLookup(null, address).last?.lookupId).toBe(id));
    expect(est.store.houseLookup(null, address).overhangIn).toBe(18);
    // It goes, saying when it was made (before the owner's): the server keeps the owner's.
    await vi.waitFor(() => expect(srv.patches.filter((p) => p.id === id && p.done && p.body.choices?.overhangIn === 18)).toHaveLength(1), { timeout: 3000 });
    expect(srv.patches.find((p) => p.id === id && p.body.choices?.overhangIn === 18)!.sentAt).toBeLessThan(ownerSent);
    expect(srv.rows.get(id)?.overhangIn).toBe(24);
    // The estimator's phone shows the owner's choices, and keeps them; nothing of theirs waits.
    await vi.waitFor(() => expect(est.store.houseLookup(null, address).overhangIn).toBe(24));
    await vi.waitFor(async () => expect(await waiting(est.saved, EST.userId, id)).toEqual([]));
    // Every row of it (the house's, and the one parked for the estimator) opens on the owner's too.
    await vi.waitFor(async () => expect(new Set((await est.saved.ownRows(EST.userId)).filter((r) => r.lookupId === id).map((r) => r.lookup.choices?.overhangIn))).toEqual(new Set([24])));
    await wait(1000);
    expect(srv.rows.get(id)?.overhangIn).toBe(24);
  }, 15000);
});

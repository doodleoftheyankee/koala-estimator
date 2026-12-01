// P1-B: saved lookups open with no signal. A house's lookup is kept on the phone (IndexedDB) with
// its check and choices, so after a reload, or with no signal, it opens again without asking the
// server; the house check and the answers made with no signal are kept and sent once there is
// signal; "Start an estimate here" hands its lookup over through the phone (not sessionStorage); with
// no signal the same house from another estimate or the Roof lookup page will do; and every copy is
// the signed-in person's own. Each "reload" is a fresh copy of the app's modules on the same
// IndexedDB (fake-indexeddb). Made-up people and stand-in addresses only.
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fixture from '@/lib/roof/__fixtures__/takeoff.json';
import crossGable from '@/lib/roof/__fixtures__/roof-takeoff/3-cross-gable.json';
import { compactTakeoff, takeoffSchema, type RoofResult } from '@/lib/roof/lookup';

type Store = typeof import('./roofLookup');
type Saved = typeof import('./savedLookups');

const read = (body: unknown): RoofResult => compactTakeoff(takeoffSchema.parse(structuredClone(body)));
const elkton = read(fixture);
const cross = read(crossGable);
const EST = { userId: '00000000-0000-4000-8000-0000000007a3', fullName: 'Eddie Estimator' };
const OTHER = { userId: '00000000-0000-4000-8000-0000000007a4', fullName: 'Owen Other' };
const E1 = 'e0000000-0000-4000-8000-000000000011';
const E2 = 'e0000000-0000-4000-8000-000000000012';
const E3 = 'e0000000-0000-4000-8000-000000000013';

type Call = { url: string; method: string; body: Record<string, unknown> | null };
let calls: Call[] = [];
let n = 0;
/** fetch: POST /api/roof answers a new lookup (`lookupId`), PATCH /api/roof/[id] says who checked it. */
function server(result: RoofResult = elkton) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
      calls.push({ url, method: init?.method ?? 'GET', body });
      if (net.offline) throw new TypeError('Failed to fetch');
      if (init?.method === 'PATCH') return new Response(JSON.stringify({ lookupId: url.split('/').pop(), check: body?.confirmed ? { at: '2026-12-01T13:00:00.000Z', by: EST.userId, byName: 'Eddie' } : null, choices: body?.choices ?? null }), { status: 200 });
      return new Response(JSON.stringify({ lookupId: `look-${++n}`, result, reused: false, lookedUpAt: '2026-12-01T12:00:00.000Z', check: null, choices: null }), { status: 200 });
    }),
  );
}
const net = { offline: false };
/** The phone's signal (navigator.onLine), with the browser's online event when it comes back. */
function signal(on: boolean) {
  net.offline = !on;
  vi.stubGlobal('navigator', { onLine: on });
  if (on) window.dispatchEvent(new Event('online'));
}

/** A fresh copy of the app (a reload), signed in as `who`. */
async function app(who: { userId: string; fullName: string } | null = EST): Promise<{ store: Store; saved: Saved }> {
  vi.resetModules();
  const store = await import('./roofLookup');
  const saved = await import('./savedLookups');
  store.setLookupViewer(who);
  return { store, saved };
}

const settle = () => new Promise((r) => setTimeout(r, 0));
/** Waits for the phone's copy of a house to say what `test` wants. */
async function rowFor(saved: Saved, key: string, test: (row: NonNullable<Awaited<ReturnType<Saved['getSaved']>>>) => boolean = () => true, owner = EST.userId) {
  let last: Awaited<ReturnType<Saved['getSaved']>> = null;
  await vi.waitFor(
    async () => {
      last = await saved.getSaved(key, owner);
      expect(last && test(last)).toBeTruthy();
    },
    { timeout: 3000, interval: 20 },
  );
  return last!;
}

beforeEach(async () => {
  calls = [];
  // A browser window for the store's online and pagehide listeners, and no sessionStorage seeds.
  const win = Object.assign(new EventTarget(), { location: { search: '' } });
  vi.stubGlobal('window', win);
  vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
  vi.stubGlobal('sessionStorage', { getItem: vi.fn(() => null), setItem: vi.fn(), removeItem: vi.fn() });
  signal(true);
  server();
  const { db } = await import('./db');
  await db().roofLookups.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('a lookup is kept on the phone', () => {
  it('with signal: kept with its check and answers; after a reload with no signal it opens again, checked, with no request', async () => {
    const { store, saved } = await app();
    const ADDR = '16 Elkton Rd, Newark, DE 19711';
    store.startRoofLookup({ estimateId: E1, areaId: 'a1', address: ADDR });
    await vi.waitFor(() => expect(store.houseLookup(E1, ADDR).last?.lookupId).toBeTruthy());
    const id = store.houseLookup(E1, ADDR).last!.lookupId;
    store.confirmHouse(E1, ADDR);
    store.setLookupRoles(E1, ADDR, { 'f3-4': 'living' });
    store.setLookupOverhang(E1, ADDR, 18);
    await rowFor(saved, store.houseKey(E1, ADDR), (r) => r.lookup.choices?.overhangIn === 18 && r.lookup.check !== null);

    // Reload, no signal: the button's house comes back from the phone.
    signal(false);
    calls = [];
    const again = await app();
    expect(again.store.houseLookup(E1, ADDR).last).toBeNull();
    await again.store.loadSavedHouse(E1, ADDR);
    expect(again.store.houseLookup(E1, ADDR)).toMatchObject({ confirmed: true, overhangIn: 18, roles: { 'f3-4': 'living' }, running: null, error: null });
    expect(again.store.houseLookup(E1, ADDR).last).toMatchObject({ lookupId: id, reused: true, lookedUpAt: '2026-12-01T12:00:00.000Z' });
    expect(calls.filter((c) => c.method === 'POST')).toEqual([]);
  });

  it("an estimate's own copy opens before the server is asked, with signal too (no new charge after a day); New lookup still asks", async () => {
    const { store, saved } = await app();
    const ADDR = '18 Elkton Rd, Newark, DE 19711';
    store.startRoofLookup({ estimateId: E1, areaId: 'a1', address: ADDR });
    await vi.waitFor(() => expect(store.houseLookup(E1, ADDR).last).not.toBeNull());
    await rowFor(saved, store.houseKey(E1, ADDR));
    const again = await app();
    calls = [];
    // The sheet opening with nothing on screen yet (it starts a lookup).
    again.store.startRoofLookup({ estimateId: E1, areaId: 'a2', address: ADDR });
    await vi.waitFor(() => expect(again.store.houseLookup(E1, ADDR).last?.reused).toBe(true));
    expect(again.store.houseLookup(E1, ADDR).running).toBeNull();
    expect(calls.filter((c) => c.method === 'POST')).toEqual([]);
    again.store.startRoofLookup({ estimateId: E1, areaId: 'a2', address: ADDR, fresh: true });
    await vi.waitFor(() => expect(again.store.houseLookup(E1, ADDR).last?.reused).toBe(false));
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  });

  it('with no signal, the house check and an answer are kept on the phone, survive a reload and are sent once there is signal', async () => {
    const { store, saved } = await app();
    const ADDR = '20 Elkton Rd, Newark, DE 19711';
    store.startRoofLookup({ estimateId: E1, areaId: 'a1', address: ADDR });
    await vi.waitFor(() => expect(store.houseLookup(E1, ADDR).last).not.toBeNull());
    const id = store.houseLookup(E1, ADDR).last!.lookupId;
    await rowFor(saved, store.houseKey(E1, ADDR));

    signal(false);
    store.confirmHouse(E1, ADDR);
    store.setLookupRoles(E1, ADDR, { 'f3-4': 'living' });
    expect(store.houseLookup(E1, ADDR)).toMatchObject({ confirmed: true, roles: { 'f3-4': 'living' } });
    await rowFor(saved, store.houseKey(E1, ADDR), (r) => r.unsent?.confirmed === true && r.unsent.choices?.roles['f3-4'] === 'living');

    // A reload before there is signal: still checked and answered.
    const again = await app();
    await again.store.loadSavedHouse(E1, ADDR);
    expect(again.store.houseLookup(E1, ADDR)).toMatchObject({ confirmed: true, roles: { 'f3-4': 'living' } });
    expect((await again.saved.getSaved(again.store.houseKey(E1, ADDR), EST.userId))?.unsent?.confirmed).toBe(true);

    calls = [];
    signal(true);
    await vi.waitFor(() => expect(calls.filter((c) => c.method === 'PATCH' && c.url === `/api/roof/${id}`).length).toBeGreaterThan(0), { timeout: 3000 });
    const sent = calls.filter((c) => c.method === 'PATCH' && c.url === `/api/roof/${id}`);
    expect(sent.some((c) => c.body?.confirmed === true)).toBe(true);
    expect(sent.some((c) => (c.body?.choices as { roles?: Record<string, string> } | undefined)?.roles?.['f3-4'] === 'living')).toBe(true);
    await rowFor(again.saved, again.store.houseKey(E1, ADDR), (r) => r.unsent === null);
  });
});

describe('Start an estimate here hands its lookup over through the phone', () => {
  it('the new estimate opens on it after the page change, checked and answered, and sessionStorage is not used', async () => {
    const { store } = await app();
    const ADDR = '3 Cross Gable Ct, Newark, DE 19711';
    await store.seedHouse({
      estimateId: E2,
      address: ADDR,
      lookup: { lookupId: 'seed-1', result: cross, reused: true, lookedUpAt: '2026-12-01T11:00:00.000Z', pin: null },
      overhangIn: 18,
      faces: { house: { excluded: [5], unmatchedOut: true } },
      roles: { 'f3-4': 'garage' },
      confirmed: true,
      check: { at: '2026-12-01T11:05:00.000Z', by: EST.userId, byName: 'Eddie' },
      wastePct: null,
    });
    expect(sessionStorage.setItem).not.toHaveBeenCalled();

    signal(false);
    const field = await app();
    await field.store.loadSavedHouse(E2, ADDR);
    expect(field.store.houseLookup(E2, ADDR)).toMatchObject({
      confirmed: true,
      check: { at: '2026-12-01T11:05:00.000Z', byName: 'Eddie' },
      overhangIn: 18,
      faces: { house: { excluded: [5], unmatchedOut: true } },
      roles: { 'f3-4': 'garage' },
      matchedAddress: cross.address,
    });
    expect(field.store.houseLookup(E2, ADDR).last?.lookupId).toBe('seed-1');
    expect(calls.filter((c) => c.method === 'POST')).toEqual([]);
  });
});

describe('the same house from somewhere else', () => {
  it('with no signal, a new estimate of a house looked up on the Roof lookup page opens that lookup; with signal it asks the server', async () => {
    const { store, saved } = await app();
    const typed = '22 Elkton Rd, Newark, DE 19711';
    store.showLookup(null, typed, { lookupId: 'page-1', result: elkton, reused: true, lookedUpAt: '2026-12-01T10:00:00.000Z', pin: null });
    await rowFor(saved, store.houseKey(null, typed));

    signal(false);
    calls = [];
    const offline = await app();
    await offline.store.loadSavedHouse(E2, '22 elkton rd,  Newark, DE, 19711');
    expect(offline.store.houseLookup(E2, '22 elkton rd,  Newark, DE, 19711').last?.lookupId).toBe('page-1');
    expect(calls.filter((c) => c.method !== 'PATCH')).toEqual([]);
    // ...and it is now this estimate's own copy.
    await rowFor(offline.saved, offline.store.houseKey(E2, '22 elkton rd,  Newark, DE, 19711'), (r) => r.lookupId === 'page-1' && r.estimateId === E2);

    // With signal, another estimate of the house is the server's to answer (it has the newest).
    signal(true);
    calls = [];
    const online = await app();
    online.store.startRoofLookup({ estimateId: E3, areaId: 'a1', address: typed });
    await vi.waitFor(() => expect(online.store.houseLookup(E3, typed).last).not.toBeNull());
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  });

  it('the Roof lookup page asks the server first when there is signal, even with a copy on the phone', async () => {
    const { store, saved } = await app();
    const typed = '24 Elkton Rd, Newark, DE 19711';
    store.showLookup(null, typed, { lookupId: 'page-2', result: elkton, reused: true, lookedUpAt: '2026-12-01T10:00:00.000Z', pin: null });
    await rowFor(saved, store.houseKey(null, typed));
    const again = await app();
    calls = [];
    again.store.startRoofLookup({ estimateId: null, areaId: null, address: typed });
    await vi.waitFor(() => expect(again.store.houseLookup(null, typed).last).not.toBeNull());
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  });
});

describe("saved copies are the signed-in person's own", () => {
  it('another person on the phone does not get them, with or without signal', async () => {
    const { store, saved } = await app(EST);
    const ADDR = '26 Elkton Rd, Newark, DE 19711';
    store.showLookup(E1, ADDR, { lookupId: 'mine-1', result: elkton, reused: true, lookedUpAt: '2026-12-01T10:00:00.000Z', pin: null });
    await rowFor(saved, store.houseKey(E1, ADDR));
    signal(false);
    const other = await app(OTHER);
    await other.store.loadSavedHouse(E1, ADDR);
    expect(other.store.houseLookup(E1, ADDR).last).toBeNull();
    expect(await other.store.recentOnPhone(OTHER.userId)).toEqual([]);
  });

  it('nothing is kept before the app knows who is signed in', async () => {
    const { store, saved } = await app(null);
    const ADDR = '28 Elkton Rd, Newark, DE 19711';
    store.showLookup(E1, ADDR, { lookupId: 'nobody-1', result: elkton, reused: true, lookedUpAt: '2026-12-01T10:00:00.000Z', pin: null });
    await settle();
    await new Promise((r) => setTimeout(r, 50));
    expect(await saved.savedWithLookup('nobody-1', EST.userId)).toBeNull();
    // Once they are, the house on screen is kept.
    store.setLookupViewer(EST);
    await rowFor(saved, store.houseKey(E1, ADDR));
  });
});

describe('the Roof lookup page with no signal', () => {
  it('lists the lookups saved on this phone, newest first, each opening as it was saved', async () => {
    const { store, saved } = await app();
    store.showLookup(null, '3 Cross Gable Ct', { lookupId: 'r-1', result: cross, reused: false, lookedUpAt: '2026-12-01T09:00:00.000Z', pin: null });
    store.showLookup(E1, '30 Elkton Rd, Newark, DE 19711', { lookupId: 'r-2', result: elkton, reused: false, lookedUpAt: '2026-12-01T10:00:00.000Z', pin: null });
    await rowFor(saved, store.houseKey(E1, '30 Elkton Rd, Newark, DE 19711'));
    await rowFor(saved, store.houseKey(null, '3 Cross Gable Ct'));
    signal(false);
    const again = await app();
    const list = await again.store.recentOnPhone(EST.userId);
    expect(list.map((x) => x.item.label)).toEqual([elkton.address, cross.address]);
    expect(list[1]!.lookup).toMatchObject({ lookupId: 'r-1', reused: true });
    expect(await again.store.savedLookupOnPhone('r-2', EST.userId)).toMatchObject({ lookupId: 'r-2', reused: true });
  });

  it("with signal, the recent list's lookups are kept on the phone (no Google call), once each", async () => {
    const { store, saved } = await app();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url, method: init?.method ?? 'GET', body: null });
        if (init?.method === 'PATCH') return new Response('{}', { status: 200 });
        const id = new URL(url, 'http://x').searchParams.get('id')!;
        return new Response(JSON.stringify({ lookupId: id, result: cross, lookedUpAt: '2026-12-01T08:00:00.000Z', pin: null, check: null, choices: { overhangIn: 6 } }), { status: 200 });
      }),
    );
    const item = (id: string, label: string, by: string | null = null) => ({ id, lookedUpAt: '2026-12-01T08:00:00.000Z', label, tapped: false, by, atticFloorSqft: 1610, deckSqft: 1800, lowerRoofSqft: null, roofSqft: 2140, mainPitch: 6 });
    await store.keepRecentOnPhone([item('k-1', '3 Cross Gable Ct, Newark, DE 19711, USA', 'Pat'), { ...item('k-2', 'Old lookup'), atticFloorSqft: null }], EST.userId);
    // (A save left waiting by an earlier copy of the app may go out meanwhile: only the reads count here.)
    const reads = () => calls.filter((c) => c.method === 'GET').map((c) => c.url);
    expect(reads()).toEqual(['/api/roof?id=k-1']);
    const row = await saved.savedWithLookup('k-1', EST.userId);
    expect(row).toMatchObject({ estimateId: '', label: '3 Cross Gable Ct, Newark, DE 19711, USA', by: 'Pat' });
    expect(row!.lookup.choices?.overhangIn).toBe(6);
    calls = [];
    await store.keepRecentOnPhone([item('k-1', '3 Cross Gable Ct, Newark, DE 19711, USA', 'Pat')], EST.userId);
    expect(reads()).toEqual([]);
  });
});

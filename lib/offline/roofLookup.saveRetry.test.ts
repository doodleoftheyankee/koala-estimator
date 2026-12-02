// A save of the house check or the choices (PATCH /api/roof/[id]) that meets a server error or a
// lapsed sign-in stays on the phone and goes again with the next chance (back online, the page
// going to the background), as one with no signal does; one the server refuses for good (not theirs,
// gone, not valid) is dropped. The store's own listeners need a window, so it is stubbed before the
// store is loaded. One save per lookup is on its way at a time: an older save that fails after a
// newer change was made never goes again over the newer one (the phone's copy is in IndexedDB,
// fake-indexeddb here, for the reload).
import 'fake-indexeddb/auto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import fixture from '@/lib/roof/__fixtures__/takeoff.json';
import { compactTakeoff, takeoffSchema } from '@/lib/roof/lookup';

const result = compactTakeoff(takeoffSchema.parse(structuredClone(fixture)));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

const win = new EventTarget();
const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' as DocumentVisibilityState });
let store: typeof import('./roofLookup');

beforeAll(async () => {
  vi.stubGlobal('window', win);
  vi.stubGlobal('document', doc);
  store = await import('./roofLookup');
});
afterAll(() => vi.unstubAllGlobals());

/** fetch: a lookup answers at once; each PATCH answers the status at the head of `statuses` (then 200), or throws for 0. */
function server(lookupId: string, statuses: number[]) {
  const patches: Array<Record<string, unknown>> = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') {
        // When the phone sent it (app/api/roof/[id] keeps the choices sent last) is left out here.
        const { sentAt, ...body } = JSON.parse(String(init.body)) as Record<string, unknown>;
        delete body.sentNow;
        expect(sentAt).toEqual(expect.any(Number));
        patches.push(body);
        const status = statuses.length ? statuses.shift()! : 200;
        if (status === 0) throw new TypeError('Failed to fetch');
        return new Response(JSON.stringify(status === 200 ? { lookupId, check: null, choices: null } : { error: 'No.' }), { status });
      }
      return new Response(JSON.stringify({ lookupId, result, reused: true, lookedUpAt: '2026-12-01T12:00:00Z', check: null, choices: null }), { status: 200 });
    }),
  );
  return patches;
}

async function checkHouse(address: string) {
  store.startRoofLookup({ estimateId: null, areaId: null, address });
  await wait(0);
  store.confirmHouse(null, address);
  await wait(20);
}

describe('a save that meets a server error', () => {
  for (const status of [500, 502, 503, 401, 408, 429]) {
    it(`(${status}) stays on the phone and is sent again back online`, async () => {
      const address = `${status} Retry Ln, Newark, DE 19711`;
      const patches = server(`look-${status}`, [status]);
      await checkHouse(address);
      expect(patches).toEqual([{ confirmed: true }]);
      expect(store.houseLookup(null, address).confirmed).toBe(true);
      win.dispatchEvent(new Event('online'));
      await wait(20);
      expect(patches).toEqual([{ confirmed: true }, { confirmed: true }]);
      // Saved: nothing waits any more.
      win.dispatchEvent(new Event('online'));
      await wait(20);
      expect(patches).toHaveLength(2);
    });
  }

  it('also goes when the page goes to the background', async () => {
    const address = '9 Retry Ln, Newark, DE 19711';
    const patches = server('look-bg', [503]);
    await checkHouse(address);
    doc.visibilityState = 'hidden';
    doc.dispatchEvent(new Event('visibilitychange'));
    doc.visibilityState = 'visible';
    await wait(20);
    expect(patches).toEqual([{ confirmed: true }, { confirmed: true }]);
  });

  it('a newer change joins the save that waits (one request, the newer values)', async () => {
    const address = '10 Retry Ln, Newark, DE 19711';
    const patches = server('look-join', [503]);
    await checkHouse(address);
    store.setLookupOverhang(null, address, 18);
    await wait(900);
    // The overhang's own save went (it joined the check that waited).
    expect(patches.at(-1)).toMatchObject({ confirmed: true, choices: { overhangIn: 18 } });
    const n = patches.length;
    win.dispatchEvent(new Event('online'));
    await wait(20);
    expect(patches).toHaveLength(n);
  });

  it('as a network failure is (control)', async () => {
    const address = '11 Retry Ln, Newark, DE 19711';
    const patches = server('look-net', [0]);
    await checkHouse(address);
    win.dispatchEvent(new Event('online'));
    await wait(20);
    expect(patches).toHaveLength(2);
  });

  for (const status of [400, 403, 404]) {
    it(`a refusal for good (${status}) is not sent again`, async () => {
      const address = `${status} Refused Ln, Newark, DE 19711`;
      const patches = server(`look-no-${status}`, [status]);
      await checkHouse(address);
      win.dispatchEvent(new Event('online'));
      await wait(20);
      expect(patches).toHaveLength(1);
    });
  }
});

// A slow save that the server then answers with an error (or never answers) while the estimator
// has changed the overhang again: the newer change waits for it and then goes, and the older one
// never goes again over it (back online, the page going to the background or closing, a check made
// later, a reload). Before, the newer save went at once, and the older one, put back on the phone
// when it failed, was sent again and took the server back to the older overhang.
describe('an older save still on its way when a newer change is made', () => {
  const EST = { userId: '00000000-0000-4000-8000-0000000007b1', fullName: 'Rhea Racer' };
  type Body = { confirmed?: boolean; choices?: { overhangIn?: number | null } };

  /** A fresh copy of the app (a reload) on the same phone, signed in. */
  async function app() {
    vi.resetModules();
    const fresh = await import('./roofLookup');
    const saved = await import('./savedLookups');
    fresh.setLookupViewer(EST);
    return { store: fresh, saved };
  }

  /**
   * fetch: the lookup answers at once; this lookup's first PATCH hangs until `answer()`, then answers
   * `status` (0: no answer at all); every other PATCH answers 200. `kept`: the overhang the server
   * holds after each PATCH with choices it accepted, in the order it accepted them.
   */
  function slowServer(lookupId: string, status: number) {
    const sent: Body[] = [];
    const kept: Array<number | null | undefined> = [];
    let answer!: () => void;
    const hang = new Promise<void>((r) => (answer = r));
    let open = 0;
    let most = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.method !== 'PATCH') {
          return new Response(JSON.stringify({ lookupId, result, reused: true, lookedUpAt: '2026-12-01T12:00:00Z', check: null, choices: null }), { status: 200 });
        }
        if (url !== `/api/roof/${lookupId}`) return new Response('{}', { status: 404 });
        const { sentAt, ...body } = JSON.parse(String(init.body)) as Body & { sentAt?: number; sentNow?: number };
        delete body.sentNow;
        expect(sentAt).toEqual(expect.any(Number));
        const n = sent.push(body);
        most = Math.max(most, ++open);
        try {
          const code = n === 1 ? (await hang, status) : 200;
          if (code === 0) throw new TypeError('Failed to fetch');
          if (code === 200 && body.choices) kept.push(body.choices.overhangIn);
          return new Response(JSON.stringify(code === 200 ? { lookupId, check: null, choices: body.choices ?? null } : { error: 'No.' }), { status: code });
        } finally {
          open--;
        }
      }),
    );
    return { sent, kept, answer, most: () => most, overhangs: () => sent.map((b) => b.choices?.overhangIn) };
  }

  /** The overhang set to 18 (its save hangs), then to 24 while that save is on its way; then the first save is answered. */
  async function race(address: string, lookupId: string, status: number) {
    vi.stubGlobal('navigator', { onLine: true });
    const { store: s, saved } = await app();
    const srv = slowServer(lookupId, status);
    s.startRoofLookup({ estimateId: null, areaId: null, address });
    await vi.waitFor(() => expect(s.houseLookup(null, address).last?.lookupId).toBe(lookupId));
    s.setLookupOverhang(null, address, 18);
    await vi.waitFor(() => expect(srv.sent).toHaveLength(1), { timeout: 3000 });
    s.setLookupOverhang(null, address, 24);
    // The newer change's own save time passes while the first save is still on its way.
    await wait(900);
    srv.answer();
    await wait(50);
    return { s, saved, srv };
  }

  const unsentOf = async (saved: typeof import('./savedLookups'), lookupId: string) =>
    (await saved.ownRows(EST.userId)).find((r) => r.lookupId === lookupId)?.unsent ?? null;

  for (const status of [200, 504, 401, 408, 429, 0]) {
    it(`(${status || 'no answer'}) the newer change goes after it, and nothing older goes again`, async () => {
      const address = `${status} Race Ln, Newark, DE 19711`;
      const lookupId = `look-race-${status}`;
      const { s, saved, srv } = await race(address, lookupId, status);
      // Back online, the page going to the background, the page closing: nothing older goes again.
      win.dispatchEvent(new Event('online'));
      doc.visibilityState = 'hidden';
      doc.dispatchEvent(new Event('visibilitychange'));
      doc.visibilityState = 'visible';
      win.dispatchEvent(new Event('pagehide'));
      await wait(50);
      // The server ends on the overhang the phone shows.
      expect(s.houseLookup(null, address).overhangIn).toBe(24);
      expect(srv.kept.at(-1)).toBe(24);
      expect(srv.kept).toEqual(status === 200 ? [18, 24] : [24]);
      // One save of the lookup on its way at a time: the newer overhang went once the first was answered.
      expect(srv.overhangs()).toEqual([18, 24]);
      expect(srv.most()).toBe(1);
      // And nothing waits on the phone.
      await vi.waitFor(async () => expect(await unsentOf(saved, lookupId)).toBeNull());
    }, 10000);
  }

  it('a check made later with no signal, then a reload: the check goes, never the older overhang', async () => {
    const address = '7 Race Ln, Newark, DE 19711';
    const lookupId = 'look-race-reload';
    const { s, saved, srv } = await race(address, lookupId, 503);
    expect(srv.kept.at(-1)).toBe(24);
    // No signal now: the estimator checks the house, and the check waits on the phone by itself.
    vi.stubGlobal('navigator', { onLine: false });
    s.confirmHouse(null, address);
    await vi.waitFor(async () => expect(await unsentOf(saved, lookupId)).not.toBeNull());
    expect(await unsentOf(saved, lookupId)).toEqual({ confirmed: true });
    // A reload with signal: the check that waited goes, and the server keeps the newer overhang.
    vi.stubGlobal('navigator', { onLine: true });
    const n = srv.sent.length;
    await app();
    await vi.waitFor(() => expect(srv.sent.length).toBeGreaterThan(n), { timeout: 3000 });
    await wait(50);
    expect(srv.sent.slice(n)).toEqual([{ confirmed: true }]);
    expect(srv.kept.at(-1)).toBe(24);
    await vi.waitFor(async () => expect(await unsentOf(saved, lookupId)).toBeNull());
  }, 10000);
});

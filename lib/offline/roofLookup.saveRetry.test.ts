// A save of the house check or the choices (PATCH /api/roof/[id]) that meets a server error or a
// lapsed sign-in stays on the phone and goes again with the next chance (back online, the page
// going to the background), as one with no signal does; one the server refuses for good (not theirs,
// gone, not valid) is dropped. The store's own listeners need a window, so it is stubbed before the
// store is loaded.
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
        patches.push(JSON.parse(String(init.body)) as Record<string, unknown>);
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

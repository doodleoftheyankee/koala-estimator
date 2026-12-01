// The house lookup store: a lookup the estimator stopped is said once ("Lookup stopped."), and only
// then: not after a lookup that finished with the saved lookup it already had (review).
import { afterEach, describe, expect, it, vi } from 'vitest';
import fixture from '@/lib/roof/__fixtures__/takeoff.json';
import { compactTakeoff, takeoffSchema } from '@/lib/roof/lookup';
import { confirmHouse, houseLookup, startRoofLookup, stopRoofLookup } from './roofLookup';

const result = compactTakeoff(takeoffSchema.parse(structuredClone(fixture)));

/** fetch that answers the next lookup with `lookupId` (or waits until it is stopped). */
function answer(lookupId: string | null) {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise((resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
          if (lookupId) resolve(new Response(JSON.stringify({ lookupId, result, reused: true, lookedUpAt: '2026-12-01T12:00:00Z' }), { status: 200 }));
        }),
    ),
  );
}
const settle = () => new Promise((r) => setTimeout(r, 0));

afterEach(() => vi.unstubAllGlobals());

describe('a stopped lookup', () => {
  it('is said once it is stopped, and not once a lookup finishes, even with the same saved lookup', async () => {
    const house = { estimateId: null, areaId: null, address: '12 Elkton Rd, Newark, DE 19711' };
    answer('saved-1');
    startRoofLookup(house);
    await settle();
    expect(houseLookup(null, house.address)).toMatchObject({ running: null, stopped: false });
    // The same spot again: the server hands back the same saved lookup. Nothing was stopped.
    answer('saved-1');
    startRoofLookup({ ...house, fresh: false });
    await settle();
    expect(houseLookup(null, house.address).stopped).toBe(false);
    // Stopped: said, with the earlier lookup still on screen.
    answer(null);
    startRoofLookup({ ...house, fresh: true });
    expect(houseLookup(null, house.address).running).not.toBeNull();
    stopRoofLookup(null, house.address);
    await settle();
    expect(houseLookup(null, house.address)).toMatchObject({ running: null, error: null, stopped: true });
    expect(houseLookup(null, house.address).last?.lookupId).toBe('saved-1');
    // Gone at the next thing the estimator does.
    confirmHouse(null, house.address);
    expect(houseLookup(null, house.address).stopped).toBe(false);
  });
});

describe('a lookup the server gave up on', () => {
  it('says it took too long, as a timeout (Try again can work), when the host cut it off with no answer of its own', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>Gateway Timeout</html>', { status: 504 })));
    const house = { estimateId: null, areaId: null, address: '7 Slow Ln, Newark, DE 19711' };
    startRoofLookup(house);
    await settle();
    await settle();
    const error = houseLookup(null, house.address).error;
    expect(error?.message).toBe('The lookup took too long. Try again, or measure by hand.');
    expect(error?.code).toBe('timeout');
  });

  it("keeps the server's own code and words", async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'Google has no roof data for this house. Measure it by hand.', code: 'no_roof_data' }), { status: 404 })));
    const house = { estimateId: null, areaId: null, address: '5 No Roof Ln, Newark, DE 19711' };
    startRoofLookup(house);
    await settle();
    await settle();
    expect(houseLookup(null, house.address).error).toMatchObject({ code: 'no_roof_data', message: 'Google has no roof data for this house. Measure it by hand.' });
  });
});

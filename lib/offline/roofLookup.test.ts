// The house lookup store: a lookup the estimator stopped is said once ("Lookup stopped."), and only
// then: not after a lookup that finished with the saved lookup it already had (review).
import { afterEach, describe, expect, it, vi } from 'vitest';
import fixture from '@/lib/roof/__fixtures__/takeoff.json';
import { compactTakeoff, takeoffSchema } from '@/lib/roof/lookup';
import { NO_CHECKS } from '@/lib/roof/insulation';
import { confirmHouse, houseLookup, seedHouse, selectChecks, selectRake, setLookupChecks, setLookupFaces, setLookupRake, setLookupRoles, showLookup, startRoofLookup, stopRoofLookup } from './roofLookup';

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

describe("the rakes' own overhang and the on-site checklist (P1-F)", () => {
  it('are the house\'s: kept across a new lookup of it, one answer at a time', async () => {
    const house = { estimateId: null, areaId: null, address: '3 Cross Gable Ct, Newark, DE 19711' };
    expect(selectRake(houseLookup(null, house.address))).toBeNull();
    expect(selectChecks(houseLookup(null, house.address))).toEqual(NO_CHECKS);
    setLookupRake(null, house.address, 6);
    setLookupChecks(null, house.address, { kneeWalls: 'no' });
    setLookupChecks(null, house.address, { atticAccess: 'stairs', floors: 2 });
    answer('fresh-1');
    startRoofLookup({ ...house, fresh: true });
    await settle();
    const h = houseLookup(null, house.address);
    expect(h.last?.lookupId).toBe('fresh-1');
    expect(selectRake(h)).toBe(6);
    expect(selectChecks(h)).toEqual({ ...NO_CHECKS, kneeWalls: 'no', atticAccess: 'stairs', floors: 2 });
    setLookupRake(null, house.address, null);
    expect(selectRake(houseLookup(null, house.address))).toBeNull();
  });

  it('go with a lookup handed to a new estimate, and an older seed without them reads as nothing set', () => {
    const lookup = { lookupId: 'seed-1', result, reused: true, lookedUpAt: '2026-12-01T12:00:00Z', pin: null };
    const base = { lookup, overhangIn: 12, faces: {}, confirmed: true, wastePct: null };
    seedHouse({ ...base, estimateId: '00000000-0000-4000-8000-000000000001', address: '12 Elkton Rd, Newark, DE 19711', rakeIn: 0, checks: { ...NO_CHECKS, finishedRooms: 'yes' } });
    const a = houseLookup('00000000-0000-4000-8000-000000000001', '12 Elkton Rd, Newark, DE 19711');
    expect(selectRake(a)).toBe(0);
    expect(selectChecks(a).finishedRooms).toBe('yes');
    seedHouse({ ...base, estimateId: '00000000-0000-4000-8000-000000000002', address: '12 Elkton Rd, Newark, DE 19711' });
    const b = houseLookup('00000000-0000-4000-8000-000000000002', '12 Elkton Rd, Newark, DE 19711');
    expect(selectRake(b)).toBeNull();
    expect(selectChecks(b)).toEqual(NO_CHECKS);
  });
});

describe('a face toggle (P1-G)', () => {
  it('keeps the answers about the roof parts as they were, so nothing worked out from them changes', () => {
    const address = '3 Stable Answers Ln, Newark, DE 19711';
    showLookup(null, address, { lookupId: 'stable', result, reused: true, lookedUpAt: '2026-12-01T12:00:00Z', pin: null });
    setLookupRoles(null, address, { garage: 'garage' });
    const answers = houseLookup(null, address).roles;
    // A face toggle answers nothing (faceChange gives no answers): the same answers object.
    setLookupRoles(null, address, {}, { house: { excluded: [2], unmatchedOut: false } });
    expect(houseLookup(null, address).roles).toBe(answers);
    expect(houseLookup(null, address).faces.house).toEqual({ excluded: [2], unmatchedOut: false });
    setLookupFaces(null, address, 'house', { excluded: [3], unmatchedOut: false }, { garage: 'garage' });
    expect(houseLookup(null, address).roles).toBe(answers);
    // A real answer is a new one.
    setLookupRoles(null, address, { garage: 'living' });
    expect(houseLookup(null, address).roles).toEqual({ garage: 'living' });
    expect(houseLookup(null, address).roles).not.toBe(answers);
  });
});

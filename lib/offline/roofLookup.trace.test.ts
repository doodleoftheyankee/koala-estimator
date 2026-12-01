// The house store's traced outline and other buildings (P2-B): saved with the lookup's choices, the
// photo alone for a house with no roof data, and another building added by a tap on the photo
// (a lookup of that spot) instead of replacing the house, never the same building twice.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import fixture from '@/lib/roof/__fixtures__/takeoff.json';
import { compactTakeoff, takeoffSchema, type RoofResult } from '@/lib/roof/lookup';
import { photoOnly, startRectangle } from '@/lib/roof/trace';
import { addBuildingByPin, addGoogleBuilding, houseLookup, removeBuilding, setBuildingRole, setLookupTrace, showLookup, traceOnly } from './roofLookup';
import { houseOf, savedRow } from './savedLookups';

const read = (body: unknown): RoofResult => compactTakeoff(takeoffSchema.parse(structuredClone(body)));
const elkton = read(fixture);
const v13 = (f: string) => read(JSON.parse(readFileSync(join(process.cwd(), 'lib', 'roof', '__fixtures__', 'roof-takeoff', 'v1.3', f), 'utf8')));
const garageHouse = v13('9-garage.json');
const garagePin = v13('9-garage-pin.json');
const settle = (ms = 0) => new Promise((r) => setTimeout(r, ms));
type Call = { url: string; method: string; body: Record<string, unknown> | null };
let calls: Call[] = [];
function server(results: RoofResult[]) {
  calls = [];
  let n = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
      calls.push({ url, method: init?.method ?? 'GET', body });
      if (init?.method === 'PATCH') return new Response(JSON.stringify({ lookupId: url.split('/').pop(), check: null, choices: null }), { status: 200 });
      const result = results[Math.min(n, results.length - 1)]!;
      n++;
      return new Response(JSON.stringify({ lookupId: `pin-${n}`, result, reused: false, lookedUpAt: '2026-12-01T12:00:00Z' }), { status: 200 });
    }),
  );
}
afterEach(() => vi.unstubAllGlobals());
let k = 0;
const addr = () => `${++k} Trace Ln, Newark, DE 19711`;

describe('a traced outline', () => {
  it('is the house\'s, and is saved with the lookup\'s choices', async () => {
    server([elkton]);
    const a = addr();
    showLookup(null, a, { lookupId: 'look-t1', result: elkton, reused: true, lookedUpAt: '2026-12-01T12:00:00Z', pin: null });
    const ring = startRectangle(elkton.center);
    setLookupTrace(null, a, { ring, by: 'Eddie', at: '2026-12-01T12:30:00.000Z', checked: false });
    expect(houseLookup(null, a).trace?.ring).toEqual(ring);
    await settle(900);
    const patch = calls.find((c) => c.method === 'PATCH' && c.url === '/api/roof/look-t1');
    expect(patch?.body).toMatchObject({ choices: { trace: { ring, by: 'Eddie', checked: false } } });
    setLookupTrace(null, a, null);
    expect(houseLookup(null, a).trace).toBeNull();
  });

  it('no roof data: the photo at the place Google found stands in for the lookup, ready to trace', () => {
    const a = addr();
    traceOnly(null, a, { address: '5 No Roof Ln, Newark, DE 19711, USA', point: { lat: 39.6841, lng: -75.7512 }, precision: 'GEOMETRIC_CENTER' });
    const h = houseLookup(null, a);
    expect(h.error).toBeNull();
    expect(h.last?.lookupId).toBe('');
    expect(photoOnly(h.last!.result)).toBe(true);
    expect(h.last!.result.center).toEqual({ lat: 39.6841, lng: -75.7512 });
  });

  it("goes with the house's copy on the phone, with Google's own photo of it", () => {
    const ring = startRectangle(elkton.center);
    const withPhoto: RoofResult = { ...elkton, photo: { src: 'data:image/jpeg;base64,AAAA', width: 2, height: 2, bounds: { sw: elkton.center, ne: elkton.center }, metersPerPixel: 0.1, imagery: null } as never };
    const lookup = { lookupId: 'look-t2', result: withPhoto, reused: false, lookedUpAt: '2026-12-01T12:00:00.000Z', pin: null };
    const house = { ...houseOf(lookup), trace: { ring, by: 'Eddie', at: '2026-12-01T12:30:00.000Z', checked: false }, buildings: [] };
    const row = savedRow({ key: 'k', ownerId: 'u', estimateId: null, address: '1 Trace Ln', house })!;
    expect(row.lookup.result.photo?.src).toBe('data:image/jpeg;base64,AAAA');
    expect(row.lookup.choices?.trace?.ring).toEqual(ring);
    expect(houseOf(row.lookup).trace?.ring).toEqual(ring);
  });
});

describe('another building', () => {
  it('with the house traced on the photo (Google measured the garage), Google\'s file of the house is the house itself', () => {
    server([garagePin]);
    const a = addr();
    showLookup(null, a, { lookupId: 'look-t-garage', result: garagePin, reused: true, lookedUpAt: '2026-12-01T12:00:00Z', pin: null });
    const real = garagePin.otherBuildings!.map((b, i) => ({ b, i })).sort((x, y) => y.b.areaM2 - x.b.areaM2)[0]!;
    setLookupTrace(null, a, { ring: real.b.polys[0]!, by: 'Eddie', at: '2026-12-01T12:30:00.000Z', checked: false });
    expect(addGoogleBuilding(null, a, real.i)).toEqual({ ok: false, message: 'That is the house itself.' });
    expect(houseLookup(null, a).buildings).toEqual([]);
  });

  it("one of Google's other buildings is added to the house, once", () => {
    const a = addr();
    showLookup(null, a, { lookupId: 'look-g1', result: garageHouse, reused: true, lookedUpAt: '2026-12-01T12:00:00Z', pin: null });
    expect(addGoogleBuilding(null, a, 0)).toMatchObject({ ok: true });
    expect(houseLookup(null, a).buildings).toHaveLength(1);
    expect(houseLookup(null, a).buildings[0]).toMatchObject({ name: 'Building 2', role: 'garage', from: 'google' });
    expect(addGoogleBuilding(null, a, 0)).toEqual({ ok: false, message: 'Building 2 is already counted.' });
    setBuildingRole(null, a, houseLookup(null, a).buildings[0]!.id, 'attic');
    expect(houseLookup(null, a).buildings[0]!.role).toBe('attic');
    removeBuilding(null, a, houseLookup(null, a).buildings[0]!.id);
    expect(houseLookup(null, a).buildings).toEqual([]);
  });

  it('a roof tapped on the photo is looked up and added (the house stays); the same building tapped again is not added twice', async () => {
    const a = addr();
    showLookup(null, a, { lookupId: 'look-g2', result: garageHouse, reused: true, lookedUpAt: '2026-12-01T12:00:00Z', pin: null });
    server([garagePin]);
    const first = await addBuildingByPin({ estimateId: null, areaId: null, address: a }, { lat: 39.68, lng: -75.75 });
    expect(first).toMatchObject({ ok: true });
    expect(calls.find((c) => c.method === 'POST')?.body).toMatchObject({ lat: 39.68, lng: -75.75 });
    const h = houseLookup(null, a);
    expect(h.last?.lookupId).toBe('look-g2');
    expect(h.buildings).toHaveLength(1);
    expect(h.buildings[0]).toMatchObject({ from: 'tap', lookupId: 'pin-1' });
    const again = await addBuildingByPin({ estimateId: null, areaId: null, address: a }, { lat: 39.68, lng: -75.75 });
    expect(again).toEqual({ ok: false, message: 'Building 2 is already counted.' });
    expect(houseLookup(null, a).buildings).toHaveLength(1);
    // Tapping the house itself: it is the house.
    server([garageHouse]);
    expect(await addBuildingByPin({ estimateId: null, areaId: null, address: a }, { lat: 39.68, lng: -75.75 })).toEqual({ ok: false, message: 'That is the house itself.' });
  });
});

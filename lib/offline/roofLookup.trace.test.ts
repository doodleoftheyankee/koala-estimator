// The house store's traced outline and other buildings (P2-B): saved with the lookup's choices, the
// photo alone for a house with no roof data, and another building added by a tap on the photo
// (a lookup of that spot) instead of replacing the house, never the same building twice.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import fixture from '@/lib/roof/__fixtures__/takeoff.json';
import { compactTakeoff, defaultFaces, takeoffSchema, type RoofResult } from '@/lib/roof/lookup';
import { lookupNumber } from '@/lib/roof/apply';
import { buildingNumbers, type AddedBuilding } from '@/lib/roof/buildings';
import { openingNumbers } from '@/lib/roof/recent';
import { buildingsText, takeoffData } from '@/lib/roof/roofing';
import { roofStructures, startFaces, structureRoles } from '@/lib/roof/structures';
import { fromMeters, photoOnly, startRectangle, startRing, toMeters, withTrace } from '@/lib/roof/trace';
import { addBuildingByPin, addGoogleBuilding, addTracedBuilding, houseLookup, removeBuilding, setBuildingRole, setLookupRoles, setLookupTrace, showLookup, traceOnly } from './roofLookup';
import { houseOf, savedRow } from './savedLookups';

const read = (body: unknown): RoofResult => compactTakeoff(takeoffSchema.parse(structuredClone(body)));
const elkton = read(fixture);
const v13 = (f: string) => read(JSON.parse(readFileSync(join(process.cwd(), 'lib', 'roof', '__fixtures__', 'roof-takeoff', 'v1.3', f), 'utf8')));
const garageHouse = v13('9-garage.json');
const garagePin = v13('9-garage-pin.json');
const settle = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const within = (got: number, want: number, pct: number) => Math.abs(got / want - 1) * 100 <= pct;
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

// Review (wave 2, third round): a building kept first and then taken into the traced outline of the
// house (an attached part Google split off) was counted twice: in the house's outline and again as a
// building. Review (wave 2, fourth round): it stays kept, with its answer (dropping it lost a
// Garage's answer and its Garage-area number, and going back to Google's outline left it gone); the
// numbers count it once: living space only for its part outside the trace, a Garage whole in the
// Garage area and not in the house.
describe('a building kept, then the house traced round it', () => {
  const cross = v13('3-cross-gable.json');
  const sqft = (x: ReturnType<typeof lookupNumber>) => (x.ok && 'sqft' in x ? x.sqft : NaN);
  const run = (x: ReturnType<typeof lookupNumber>) => (x.ok && 'wallRunFt' in x ? x.wallRunFt : NaN);
  /** Every place the house's numbers show for its trace and buildings: Use (attic, Garage area, walls), the dock's buildings line, the recent row, the paper. */
  const numbers = (h: ReturnType<typeof houseLookup>) => {
    const r = withTrace(cross, h.trace);
    const structures = roofStructures(r);
    const roles = structureRoles(r, structures, {});
    const house = startFaces(r, structures, roles, 'house');
    const c = { overhangIn: 12, house, garage: startFaces(r, structures, roles, 'garage'), buildings: h.buildings, wallSetup: { heightFt: 8, stories: 1, rimFloors: 1 } };
    return {
      attic: sqft(lookupNumber(r, c, 'attic', 'floor')),
      garage: lookupNumber(r, c, 'garage', 'floor'),
      walls: run(lookupNumber(r, c, 'walls', 'floor')),
      recent: openingNumbers(cross, { overhangIn: 12, roles: {}, faces: {}, wastePct: null, trace: h.trace, buildings: h.buildings } as never).atticFloorSqft!,
      paper: takeoffData(r, { overhangIn: 12, ...house }, 10, new Date('2026-12-01T12:30:00Z'), { buildings: h.buildings }),
    };
  };
  /** The house, a 4 m deep part against its east side (side 0 -> 1, over 15-75% of it) kept as `role`, and the outline traced `depth` m into the part. */
  const setUp = (role: AddedBuilding['role'], depth = 4) => {
    server([cross]);
    const a = addr();
    showLookup(null, a, { lookupId: `look-b-in-${k}`, result: cross, reused: true, lookedUpAt: '2026-12-01T12:00:00Z', pin: null });
    const ring = startRing(cross);
    const o = ring[0]!;
    const xy = toMeters(ring, o);
    const [p0, p1] = [xy[0]!, xy[1]!];
    const len = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
    const u = [(p1[0] - p0[0]) / len, (p1[1] - p0[1]) / len] as const;
    const ccw = xy.reduce((s, p, j) => s + p[0] * xy[(j + 1) % xy.length]![1] - xy[(j + 1) % xy.length]![0] * p[1], 0) > 0;
    const out = ccw ? [u[1], -u[0]] : [-u[1], u[0]];
    const at = (f: number, d: number): [number, number] => [p0[0] + (p1[0] - p0[0]) * f + out[0]! * d, p0[1] + (p1[1] - p0[1]) * f + out[1]! * d];
    expect(addTracedBuilding(null, a, fromMeters([at(0.15, 0), at(0.15, 4), at(0.75, 4), at(0.75, 0)], o))).toMatchObject({ ok: true });
    setBuildingRole(null, a, houseLookup(null, a).buildings[0]!.id, role);
    const traced = fromMeters([...xy.slice(0, 1), at(0.15, 0), at(0.15, depth), at(0.75, depth), at(0.75, 0), ...xy.slice(1)], o);
    return { a, at, o, traced, building: houseLookup(null, a).buildings[0]! };
  };
  const trace = (ring: ReturnType<typeof fromMeters>) => ({ ring, by: 'Eddie', at: '2026-12-01T12:30:00.000Z', checked: false });

  it('living space: it stays kept and is counted once (a building elsewhere whole); back to Google\'s outline it counts whole again, as before the trace', () => {
    const { a, at, o, traced, building } = setUp('attic');
    // And a shed well away from the house, kept as living space too.
    expect(addTracedBuilding(null, a, fromMeters([at(0.2, 15), at(0.2, 18), at(0.5, 18), at(0.5, 15)], o))).toMatchObject({ ok: true });
    const shed = houseLookup(null, a).buildings[1]!;
    setBuildingRole(null, a, shed.id, 'attic');
    const before = numbers(houseLookup(null, a));
    setLookupTrace(null, a, trace(traced));
    const h = houseLookup(null, a);
    expect(h.buildings.map((b) => [b.id, b.role])).toEqual([
      [building.id, 'attic'],
      [shed.id, 'attic'],
    ]);
    // The attic floor: the traced house (with the part in it) and the shed, once each, on Use, the recent row and the paper.
    const shedFloor = buildingNumbers(shed, 12).floorSqft;
    const houseOnly = sqft(lookupNumber(withTrace(cross, h.trace), { overhangIn: 12, house: defaultFaces(withTrace(cross, h.trace), 'house') }, 'attic', 'floor'));
    const n = numbers(h);
    expect(Math.abs(n.attic - houseOnly - shedFloor)).toBeLessThan(10);
    expect(Math.abs(n.recent - n.attic)).toBeLessThan(10);
    expect(Math.abs(n.paper.atticFloorSqft - n.attic)).toBeLessThan(10);
    expect(within(n.attic, before.attic, 2), `traced ${n.attic} against ${before.attic} before`).toBe(true);
    // On paper the part is said to be in the traced outline, and the shed adds to the house.
    expect(buildingsText(n.paper)).toContain(`${building.name} (living space, in the traced outline)`);
    expect(buildingsText(n.paper)).toContain(`+ ${shed.name} (living space)`);
    // "Use Google's outline": the part is a building again, counted whole.
    setLookupTrace(null, a, null);
    const back = houseLookup(null, a);
    expect(back.buildings.map((b) => b.id)).toEqual([building.id, shed.id]);
    expect(numbers(back).attic).toBe(before.attic);
  });

  it('a Garage: it keeps its answer and its Garage-area number, and the attic floor and the house walls do not take it in', () => {
    const { a, traced, building } = setUp('garage');
    const before = numbers(houseLookup(null, a));
    const garageFloor = buildingNumbers(building, 12).floorSqft;
    expect(sqft(before.garage)).toBeCloseTo(garageFloor, -1);
    setLookupTrace(null, a, trace(traced));
    const h = houseLookup(null, a);
    expect(h.buildings.map((b) => [b.id, b.role])).toEqual([[building.id, 'garage']]);
    const n = numbers(h);
    expect(n.garage, JSON.stringify(n.garage)).toMatchObject({ ok: true });
    expect(sqft(n.garage)).toBeCloseTo(garageFloor, -1);
    expect(within(n.attic, before.attic, 2), `attic ${n.attic} against ${before.attic} before the trace`).toBe(true);
    expect(within(n.recent, before.attic, 2), `recent row ${n.recent} against ${before.attic}`).toBe(true);
    expect(within(n.paper.atticFloorSqft, before.attic, 2), `paper ${n.paper.atticFloorSqft} against ${before.attic}`).toBe(true);
    expect(within(n.walls, before.walls, 2), `walls ${n.walls} ft against ${before.walls} before the trace`).toBe(true);
  });

  it('living space, the trace taking in half of it: that half is counted once', () => {
    const { a, traced } = setUp('attic', 2);
    const before = numbers(houseLookup(null, a));
    setLookupTrace(null, a, trace(traced));
    const n = numbers(houseLookup(null, a));
    expect(houseLookup(null, a).buildings).toHaveLength(1);
    expect(within(n.attic, before.attic, 2), `attic ${n.attic} against ${before.attic} before the trace`).toBe(true);
    expect(within(n.paper.atticFloorSqft, before.attic, 2), `paper ${n.paper.atticFloorSqft} against ${before.attic}`).toBe(true);
  });
});

// Review (wave 2, fifth round): the same "kept, then traced round" next to a part that is not the
// house (a garage wing answered Garage, a porch left out). The trace gave the building's part to the
// nearest face, the garage wing, so it was out of the house already; it then came off the house a
// second time, and a Garage counted it twice in the Garage area. A building's part inside the trace
// is the building's (its answer says where it counts), whichever face is next to it.
describe('a building kept next to a part left out of the house, then traced round', () => {
  const cape = v13('7-cape.json');
  const cross = v13('3-cross-gable.json');
  const value = (x: ReturnType<typeof lookupNumber>) => (x.ok ? ('wallRunFt' in x ? x.wallRunFt : x.sqft) : NaN);
  /** Every place the numbers show, as the app works them out (the lookup the numbers use is traced with the buildings kept). */
  const numbers = (google: RoofResult, h: ReturnType<typeof houseLookup>) => {
    const r = withTrace(google, h.trace, h.buildings);
    const structures = roofStructures(r);
    const roles = structureRoles(r, structures, h.roles);
    const house = h.faces.house ?? startFaces(r, structures, roles, 'house');
    const garage = h.faces.garage ?? startFaces(r, structures, roles, 'garage');
    const c = { overhangIn: 12, house, garage, buildings: h.buildings, wallSetup: { heightFt: 8, stories: 1, rimFloors: 1 } };
    return {
      attic: value(lookupNumber(r, c, 'attic', 'floor')),
      garage: value(lookupNumber(r, c, 'garage', 'floor')),
      walls: value(lookupNumber(r, c, 'walls', 'floor')),
      rim: value(lookupNumber(r, c, 'rim_joist', 'floor')),
      recent: openingNumbers(google, { overhangIn: 12, roles: h.roles, faces: h.faces, wastePct: null, trace: h.trace ?? undefined, buildings: h.buildings } as never).atticFloorSqft!,
      paper: takeoffData(r, { overhangIn: 12, ...house }, 10, new Date('2026-12-01T12:30:00Z'), { buildings: h.buildings }).atticFloorSqft,
    };
  };
  /** A building `deep` m deep against side `side` of Google's outline (its full width, or between fractions `span` of it), kept as `role`; the outline then traced `depth` m into it. */
  const setUp = (google: RoofResult, side: number, roles: Record<string, 'garage' | 'living'>, role: AddedBuilding['role'], depth: number, deep = 3, span: readonly [number, number] = [0, 1]) => {
    server([google]);
    const a = addr();
    showLookup(null, a, { lookupId: `look-wing-${k}`, result: google, reused: true, lookedUpAt: '2026-12-01T12:00:00Z', pin: null });
    if (Object.keys(roles).length) setLookupRoles(null, a, roles);
    const ring = startRing(google);
    const o = ring[0]!;
    const xy = toMeters(ring, o);
    const [p0, p1] = [xy[side]!, xy[(side + 1) % xy.length]!];
    const len = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
    const u = [(p1[0] - p0[0]) / len, (p1[1] - p0[1]) / len] as const;
    const ccw = xy.reduce((s, p, j) => s + p[0] * xy[(j + 1) % xy.length]![1] - xy[(j + 1) % xy.length]![0] * p[1], 0) > 0;
    const out = ccw ? [u[1], -u[0]] : [-u[1], u[0]];
    const at = (f: number, d: number): [number, number] => [p0[0] + (p1[0] - p0[0]) * f + out[0]! * d, p0[1] + (p1[1] - p0[1]) * f + out[1]! * d];
    const [f0, f1] = span;
    expect(addTracedBuilding(null, a, fromMeters([at(f0, 0), at(f0, deep), at(f1, deep), at(f1, 0)], o))).toMatchObject({ ok: true });
    setBuildingRole(null, a, houseLookup(null, a).buildings[0]!.id, role);
    const before = numbers(google, houseLookup(null, a));
    const round = f0 === 0 && f1 === 1 ? [at(0, depth), at(1, depth)] : [at(f0, 0), at(f0, depth), at(f1, depth), at(f1, 0)];
    setLookupTrace(null, a, { ring: fromMeters([...xy.slice(0, side + 1), ...round, ...xy.slice(side + 1)], o), by: 'Eddie', at: '2026-12-01T12:30:00.000Z', checked: false });
    const h = houseLookup(null, a);
    expect(h.buildings.map((b) => b.role)).toEqual([role]);
    return { before, after: numbers(google, h) };
  };
  const agree = (n: ReturnType<typeof numbers>) => {
    expect(Math.abs(n.recent - n.attic)).toBeLessThan(10);
    expect(Math.abs(n.paper - n.attic)).toBeLessThan(10);
    expect(n.rim).toBe(n.walls);
  };

  for (const depth of [3, 1, 0.5]) {
    for (const role of ['garage', 'out'] as const) {
      it(`7 Cape, the garage wing answered Garage, a ${role === 'garage' ? 'Garage' : 'left-out'} building at its end, traced ${depth} m into it: the house and the Garage area are as before the trace`, () => {
        const { before, after } = setUp(cape, 3, { 'f3-4': 'garage' }, role, depth);
        agree(after);
        expect(within(after.attic, before.attic, 1.5), `attic ${after.attic} against ${before.attic}`).toBe(true);
        expect(Math.abs(after.walls - before.walls), `walls ${after.walls} against ${before.walls}`).toBeLessThanOrEqual(2);
        expect(within(after.garage, before.garage, 2), `Garage area ${after.garage} against ${before.garage}`).toBe(true);
      });
    }
  }

  it('7 Cape, the garage wing answered Garage, a living-space building at its end, traced round: in the attic floor and the walls, not in the Garage area', () => {
    const { before, after } = setUp(cape, 3, { 'f3-4': 'garage' }, 'attic', 3);
    agree(after);
    // The trace has it whole, with the overhang off its three outside walls only (kept apart, off all four).
    expect(after.attic, `attic ${after.attic} against ${before.attic}`).toBeGreaterThanOrEqual(before.attic);
    expect(within(after.attic, before.attic, 4.5), `attic ${after.attic} against ${before.attic}`).toBe(true);
    expect(within(after.garage, before.garage, 1), `Garage area ${after.garage} against ${before.garage}`).toBe(true);
    // Its three outside walls, on the house's (left out, the house's walls are the same as before).
    const ring = startRing(cape);
    const width = Math.hypot(...([0, 1] as const).map((i) => toMeters(ring, ring[0]!)[4]![i]! - toMeters(ring, ring[0]!)[3]![i]!) as [number, number]);
    const { after: out } = setUp(cape, 3, { 'f3-4': 'garage' }, 'out', 3);
    expect(Math.abs(after.walls - out.walls - (width + 2 * 3) * 3.28084), `walls ${after.walls} against ${out.walls} + its outside walls`).toBeLessThanOrEqual(2);
  });

  for (const role of ['garage', 'out'] as const) {
    it(`3-cross-gable, a ${role === 'garage' ? 'Garage' : 'left-out'} building next to the porch (left out), traced round: the house is as before the trace`, () => {
      const { before, after } = setUp(cross, 7, {}, role, 3);
      agree(after);
      expect(within(after.attic, before.attic, 1.5), `attic ${after.attic} against ${before.attic}`).toBe(true);
      expect(Math.abs(after.walls - before.walls), `walls ${after.walls} against ${before.walls}`).toBeLessThanOrEqual(2);
    });
  }

  // Review (wave 2, sixth round): a building ending within 0.75 m of a step in the outline (where the
  // garage wing meets the main house) had its end wall's probe cross the notch into the house, so
  // part of that wall was taken as the wall between the building and the house: walls 5% up.
  for (const [side, span] of [[4, [0.4, 0.9]], [4, [0.5, 0.95]], [2, [0.05, 0.5]], [4, [0.3, 0.8]], [2, [0.2, 0.7]]] as const) {
    for (const role of ['garage', 'out'] as const) {
      it(`7 Cape, the garage wing answered Garage, a ${role === 'garage' ? 'Garage' : 'left-out'} building against side ${side} between ${span.join(' and ')} of it (near the step to the main house), traced round: the house walls are as before the trace`, () => {
        const { before, after } = setUp(cape, side, { 'f3-4': 'garage' }, role, 3, 3, span);
        agree(after);
        expect(Math.abs(after.walls - before.walls), `walls ${after.walls} against ${before.walls}`).toBeLessThanOrEqual(1);
        expect(within(after.attic, before.attic, 1.5), `attic ${after.attic} against ${before.attic}`).toBe(true);
        expect(within(after.garage, before.garage, 2), `Garage area ${after.garage} against ${before.garage}`).toBe(true);
      });
    }
  }

  for (const depth of [3, 0.5]) {
    it(`7 Cape, a Garage building against the main roof, traced ${depth} m into it: the house and the Garage area are as before the trace`, () => {
      const { before, after } = setUp(cape, 0, { 'f3-4': 'garage' }, 'garage', depth);
      agree(after);
      expect(within(after.attic, before.attic, 1.5), `attic ${after.attic} against ${before.attic}`).toBe(true);
      expect(Math.abs(after.walls - before.walls), `walls ${after.walls} against ${before.walls}`).toBeLessThanOrEqual(2);
      expect(within(after.garage, before.garage, 2), `Garage area ${after.garage} against ${before.garage}`).toBe(true);
    });
  }
});

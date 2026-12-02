// "Add another building" (P2-B): the other buildings Google sent (contract 1.3), a building from a
// roof tapped on the photo, never the same building twice, and each building's subtotal.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compactTakeoff, defaultFaces, M_PER_IN, roofFigures, SQFT_PER_M2, takeoffSchema, atticFloorM2, type LatLng, type RoofResult } from './lookup';
import { lookupNumber } from './apply';
import { alreadyCounted, buildingFromLookup, buildingLines, buildingNumbers, candidateBuildings, nextBuildingName, readBuildings, withBuildings, type AddedBuilding } from './buildings';
import { openingNumbers } from './recent';
import { takeoffData } from './roofing';
import { roofStructures, startFaces, structureRoles } from './structures';
import { fromMeters, ringAreaM2, startRectangle, startRing, toMeters, tracedOver, withTrace } from './trace';

const dir = join(import.meta.dirname, '__fixtures__', 'roof-takeoff', 'v1.3');
const read = (f: string): RoofResult => compactTakeoff(takeoffSchema.parse(JSON.parse(readFileSync(join(dir, f), 'utf8'))));
const house = read('9-garage.json');
const garagePin = read('9-garage-pin.json');

describe('the other buildings on the lot', () => {
  it("9 Garage Ct: Google's files have two other buildings, nearest first, each with its size", () => {
    const c = candidateBuildings(house);
    expect(c.length).toBe(2);
    expect(c[0]!.building.distanceM ?? 0).toBeLessThanOrEqual(c[1]!.building.distanceM ?? Infinity);
    expect(c[0]!.sqft).toBeCloseTo(c[0]!.building.areaM2 * SQFT_PER_M2, 6);
  });

  it('a building tapped on the photo becomes "Building 2", a Garage, from its own outline', () => {
    const b = buildingFromLookup(garagePin, [], { id: 'b1', lookupId: 'look-9' })!;
    expect(b).toMatchObject({ id: 'b1', name: 'Building 2', role: 'garage', from: 'tap', lookupId: 'look-9' });
    expect(ringAreaM2(b.ring)).toBeGreaterThan(30);
    expect(nextBuildingName([b])).toBe('Building 3');
  });

  it('the same building is never counted twice: not the house, not one already kept (by outline overlap)', () => {
    const b = buildingFromLookup(garagePin, [], { id: 'b1', lookupId: 'look-9' })!;
    expect(alreadyCounted(b.ring, house, [])).toBeNull();
    expect(alreadyCounted(b.ring, house, [b])).toBe('Building 2');
    expect(alreadyCounted(house.outline[0]!, house, [])).toBe('the house');
    // A second tap on the same garage is found too, and Google's candidate for it is no longer offered.
    const again = buildingFromLookup(garagePin, [b], { id: 'b2', lookupId: 'look-10' })!;
    expect(alreadyCounted(again.ring, house, [b])).toBe('Building 2');
    expect(candidateBuildings(house, [b]).length).toBeLessThanOrEqual(2);
  });

  // Review (wave 2): Google measured the detached garage (a pin on it); the estimator traced the
  // house on the photo instead. The house is then the traced outline, so Google's file of it is not
  // offered or counted again as "another building".
  it('the house traced on the photo is the house: not offered again, and not counted twice', () => {
    const others = garagePin.otherBuildings!.map((b, i) => ({ b, i })).sort((x, y) => y.b.areaM2 - x.b.areaM2);
    const real = others[0]!;
    const traced = real.b.polys[0]!;
    const houseNow = withTrace(garagePin, { ring: traced, by: 'Eddie', checked: false });
    expect(candidateBuildings(garagePin, [], houseNow.outline).some((c) => c.index === real.i)).toBe(false);
    expect(alreadyCounted(traced, houseNow, [])).toBe('the house');
    // The other ones are still offered.
    expect(candidateBuildings(garagePin, [], houseNow.outline).length).toBe(garagePin.otherBuildings!.length - 1);
  });

  it('a building mostly inside the house outline (a trace drawn round it too) is the house, not another building', () => {
    const near = candidateBuildings(house)[0]!;
    // A trace round the house and that building together: the box round both.
    const pts = [...house.outline[0]!, ...near.ring];
    const lat = pts.map((p) => p.lat);
    const lng = pts.map((p) => p.lng);
    const box = [
      { lat: Math.max(...lat), lng: Math.min(...lng) },
      { lat: Math.max(...lat), lng: Math.max(...lng) },
      { lat: Math.min(...lat), lng: Math.max(...lng) },
      { lat: Math.min(...lat), lng: Math.min(...lng) },
    ];
    const houseNow = withTrace(house, { ring: box, by: 'Eddie', checked: false });
    expect(alreadyCounted(near.ring, houseNow, [])).toBe('the house');
    expect(candidateBuildings(house, [], houseNow.outline).some((c) => c.index === near.index)).toBe(false);
    // And a kept building that takes in a smaller one: that one is already counted.
    const big: AddedBuilding = { id: 'b9', name: 'Building 2', ring: box, role: 'garage', from: 'traced', lookupId: null };
    expect(alreadyCounted(near.ring, { outline: [] }, [big])).toBe('Building 2');
  });
});

describe("each building's number, and the area's total", () => {
  const b = (role: AddedBuilding['role'], name = 'Building 2'): AddedBuilding => ({ id: name, name, ring: startRectangle({ lat: 39.68, lng: -75.75 }), role, from: 'traced', lookupId: null });
  it("a building's floor is the contract's formula on its outline (no faces of its own)", () => {
    const n = buildingNumbers(b('garage'), 12);
    expect(n.floorSqft).toBeCloseTo(atticFloorM2(108, 42, 12 * M_PER_IN, 0) * SQFT_PER_M2, 0);
    expect(n.footprintSqft).toBeCloseTo(108 * SQFT_PER_M2, 0);
  });

  it('a Garage adds to the garage ceiling, living space to the attic floor and the wall run, left out to nothing', () => {
    const c = { overhangIn: 12, ...defaultFaces(house, 'house') };
    const f = roofFigures(house, c);
    const g = buildingNumbers(b('garage'), 12).floorSqft;
    expect(withBuildings(f, [b('garage')], 'attic', 12)).toBe(f);
    expect(withBuildings(f, [b('garage')], 'garage', 12).floorSqft).toBeCloseTo(f.floorSqft + g, 6);
    const living = withBuildings(f, [b('attic')], 'attic', 12);
    expect(living.floorSqft).toBeCloseTo(f.floorSqft + g, 6);
    expect(living.deckSqft! / living.floorSqft).toBeCloseTo(f.deckSqft! / f.floorSqft, 6);
    expect(withBuildings(f, [b('attic')], 'walls', 12).wallRunFt).toBeGreaterThan(f.wallRunFt!);
    expect(withBuildings(f, [b('out')], 'attic', 12)).toBe(f);
  });

  it('the subtotals: each building and the total for the area', () => {
    const { lines, total } = buildingLines({ floorSqft: 1450, excludedSqft: 0, footprintSqft: 0, wallOverhangM: 0 }, [b('garage'), b('out', 'Building 3')], 'garage', 12);
    expect(lines.map((l) => [l.name, l.role, l.counted])).toEqual([
      ['Building 2', 'garage', true],
      ['Building 3', 'out', false],
    ]);
    expect(total).toBeCloseTo(1450 + lines[0]!.sqft, 6);
  });

  it('reads stored buildings, dropping any it cannot use', () => {
    expect(readBuildings([b('garage'), { id: 'x' }, 'shed'])).toEqual([b('garage')]);
    expect(readBuildings(null)).toEqual([]);
  });
});

// Review (wave 2, fifth round): a Garage (or a building left out) the house's traced outline takes
// in came off the house at the house's average floor per square metre of outline, which carries the
// overhang all round it (and ignored the rakes' own overhang). The trace added the building's ground
// less the overhang along its new walls only, so too little came off: at a 24" overhang the attic
// floor came out 3-5% above the house alone. It comes off as the trace added it now.
describe('a building kept, the house traced round it, and an overhang of its own', () => {
  const value = (x: ReturnType<typeof lookupNumber>) => (x.ok ? ('wallRunFt' in x ? x.wallRunFt : x.sqft) : NaN);
  /** Every place the attic floor shows (Use, the dock, the paper, the buildings' lines, the recent row), as the app works it out. */
  const attic = (google: RoofResult, buildings: AddedBuilding[], ring: LatLng[] | null, overhangIn: number, rakeIn: number | null) => {
    const trace = ring ? { ring, by: 'Eddie', at: '2026-12-01T12:30:00.000Z', checked: false } : null;
    const r = withTrace(google, trace, buildings);
    const structures = roofStructures(r);
    const roles = structureRoles(r, structures, {});
    const house = startFaces(r, structures, roles, 'house');
    const c = { overhangIn, rakeIn, house, garage: startFaces(r, structures, roles, 'garage'), buildings, wallSetup: { heightFt: 8, stories: 1, rimFloors: 1 } };
    const own = roofFigures(r, { overhangIn, rakeIn, ...house });
    return {
      use: value(lookupNumber(r, c, 'attic', 'floor')),
      walls: value(lookupNumber(r, c, 'walls', 'floor')),
      dock: withBuildings(own, buildings, 'attic', overhangIn, r).floorSqft,
      paper: takeoffData(r, { overhangIn, rakeIn, ...house }, 10, new Date('2026-12-01T12:30:00Z'), { buildings }).atticFloorSqft,
      lines: buildingLines(own, buildings, 'attic', overhangIn, r).total,
      recent: openingNumbers(google, { overhangIn, rakeIn, roles: {}, faces: {}, wastePct: null, ...(trace ? { trace } : {}), buildings } as never).atticFloorSqft!,
    };
  };
  /** A building against side `side` of Google's outline, `w` m wide (centred) and `deep` m deep, and the outline traced round it. */
  const setUp = (google: RoofResult, side: number, w: number | null, deep: number, role: AddedBuilding['role']) => {
    const ring = startRing(google);
    const o = ring[0]!;
    const xy = toMeters(ring, o);
    const [p0, p1] = [xy[side]!, xy[(side + 1) % xy.length]!];
    const len = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
    const u = [(p1[0] - p0[0]) / len, (p1[1] - p0[1]) / len] as const;
    const ccw = xy.reduce((s, p, j) => s + p[0] * xy[(j + 1) % xy.length]![1] - xy[(j + 1) % xy.length]![0] * p[1], 0) > 0;
    const out = ccw ? [u[1], -u[0]] : [-u[1], u[0]];
    const [a, b] = w === null ? [0, 1] : [(1 - w / len) / 2, (1 + w / len) / 2];
    const at = (f: number, d: number): [number, number] => [p0[0] + (p1[0] - p0[0]) * f + out[0]! * d, p0[1] + (p1[1] - p0[1]) * f + out[1]! * d];
    const building: AddedBuilding = { id: 'b2', name: 'Building 2', ring: fromMeters([at(a, 0), at(a, deep), at(b, deep), at(b, 0)], o), role, from: 'traced', lookupId: null };
    const traced = fromMeters(w === null ? [...xy.slice(0, side + 1), at(a, deep), at(b, deep), ...xy.slice(side + 1)] : [...xy.slice(0, side + 1), at(a, 0), at(a, deep), at(b, deep), at(b, 0), ...xy.slice(side + 1)], o);
    return { building, traced };
  };
  const cases: Array<{ file: string; side: number; w: number | null; deep: number }> = [
    { file: '1-gable.json', side: 0, w: null, deep: 3 },
    { file: '1-gable.json', side: 0, w: 7.3, deep: 7 },
    { file: '2-hip.json', side: 0, w: null, deep: 3 },
    { file: '4-low-detail.json', side: 0, w: null, deep: 3 },
  ];
  for (const { file, side, w, deep } of cases) {
    for (const [overhangIn, rakeIn] of [[24, null], [24, 6], [18, 6], [12, 0]] as const) {
      it(`${file}, a ${w ?? 'side-long'} m by ${deep} m Garage against side ${side}, at ${overhangIn}" eaves and ${rakeIn ?? overhangIn}" rakes: the attic floor is the house's alone, on every surface`, () => {
        const google = read(file);
        for (const role of ['garage', 'out'] as const) {
          const { building, traced } = setUp(google, side, w, deep, role);
          const before = attic(google, [building], null, overhangIn, rakeIn);
          const after = attic(google, [building], traced, overhangIn, rakeIn);
          expect(Math.abs(after.use - before.use), `${role}: attic ${after.use} against ${before.use} before the trace`).toBeLessThanOrEqual(Math.max(10, before.use * 0.01));
          expect(Math.abs(after.walls - before.walls), `${role}: walls ${after.walls} against ${before.walls}`).toBeLessThanOrEqual(1);
          for (const k of ['dock', 'paper', 'lines', 'recent'] as const) expect(Math.abs(after[k] - after.use), `${k} ${after[k]} against Use ${after.use}`).toBeLessThan(10);
        }
      });
    }
  }

  // Review (wave 2, sixth round): a building whose outline shares a side of the house's exactly, not
  // traced in, was taken as traced in once a corner elsewhere was moved: the two outlines' shared
  // area came out as rounding noise (about 3e-15 m²), and the walls along the shared side went the
  // wrong way: walls 14-17% up.
  for (const [file, side, corner] of [['10-long-ranch.json', 0, 3], ['3-cross-gable.json', 11, 2], ['3-cross-gable.json', 11, 7]] as const) {
    it(`${file}, a building against side ${side} sharing it exactly, corner ${corner} moved 0.3 m: the numbers are the same trace's with no building kept`, () => {
      const google = read(file);
      const ring = startRing(google);
      const o = ring[0]!;
      const xy = toMeters(ring, o);
      const n = xy.length;
      const ccw = xy.reduce((s, p, j) => s + p[0] * xy[(j + 1) % n]![1] - xy[(j + 1) % n]![0] * p[1], 0) > 0;
      const out = (i: number) => {
        const [p0, p1] = [xy[i]!, xy[(i + 1) % n]!];
        const len = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
        return ccw ? [(p1[1] - p0[1]) / len, -(p1[0] - p0[0]) / len] : [-(p1[1] - p0[1]) / len, (p1[0] - p0[0]) / len];
      };
      const [p0, p1] = [xy[side]!, xy[(side + 1) % n]!];
      const os = out(side);
      for (const role of ['garage', 'out'] as const) {
        const building: AddedBuilding = { id: 'b2', name: 'Building 2', ring: fromMeters([p0, p1, [p1[0] + os[0]! * 3, p1[1] + os[1]! * 3], [p0[0] + os[0]! * 3, p0[1] + os[1]! * 3]], o), role, from: 'traced', lookupId: null };
        const oc = out(corner);
        const traced = fromMeters(xy.map((p, k) => (k === corner ? [p[0] + oc[0]! * 0.3, p[1] + oc[1]! * 0.3] : p) as [number, number]), o);
        expect(tracedOver(building.ring, traced)).toEqual({ sharedM2: 0, wallsM: 0 });
        expect(withTrace(google, { ring: traced, by: 'Eddie', checked: false }, [building]).tracedBuildings).toBeUndefined();
        const kept = attic(google, [building], traced, 12, null);
        const alone = attic(google, [], traced, 12, null);
        expect(kept.walls, `${role}: walls ${kept.walls} against ${alone.walls} with no building`).toBe(alone.walls);
        expect(kept.use, `${role}: attic ${kept.use} against ${alone.use} with no building`).toBe(alone.use);
      }
    });
  }
});

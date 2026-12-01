// "Add another building" (P2-B): the other buildings Google sent (contract 1.3), a building from a
// roof tapped on the photo, never the same building twice, and each building's subtotal.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compactTakeoff, defaultFaces, M_PER_IN, roofFigures, SQFT_PER_M2, takeoffSchema, atticFloorM2, type RoofResult } from './lookup';
import { alreadyCounted, buildingFromLookup, buildingLines, buildingNumbers, candidateBuildings, nextBuildingName, readBuildings, withBuildings, type AddedBuilding } from './buildings';
import { ringAreaM2, startRectangle, withTrace } from './trace';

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
    const { lines, total } = buildingLines(1450, [b('garage'), b('out', 'Building 3')], 'garage', 12);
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

// What contract 1.3 adds, read through lib/roof/extras: the other buildings in Google's files, the
// outline split exactly into eaves and rakes, the eave and ridge heights (and stories), and how
// Google matched the address. On Roof Takeoff's own mock answers (v1.3), and none of it from a v1.2
// answer, which has none of it.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compactTakeoff, SQFT_PER_M2, takeoffSchema, type RoofResult } from './lookup';
import { edgeOnOutline, faceHeights, heightsFor, otherBuildings, outlineSplit, placeMatch, storiesFor, structureHeights } from './extras';
import { roofStructures } from './structures';

const dir = join(import.meta.dirname, '__fixtures__', 'roof-takeoff');
const read = (file: string): RoofResult => compactTakeoff(takeoffSchema.parse(JSON.parse(readFileSync(join(dir, file), 'utf8'))));

describe('other buildings', () => {
  it("9 Garage Ct: the detached garage and the shed behind it, nearest first, from the files Google already sent", () => {
    const r = read('v1.3/9-garage.json');
    const others = otherBuildings(r);
    expect(others.map((o) => [Math.round(o.areaM2 * SQFT_PER_M2), o.distanceM, o.partial])).toEqual([
      [527, 1.77, false],
      [118, 3.6, false],
    ]);
    // Each has a centre to look it up by, an outline to draw and a roof height.
    for (const o of others) {
      expect(o.polys[0]!.length).toBeGreaterThanOrEqual(3);
      expect(o.heightM).toBeGreaterThan(2);
    }
  });

  it('none from a v1.2 answer, or where Google sent none', () => {
    expect(otherBuildings(read('3-cross-gable.json'))).toEqual([]);
    expect(otherBuildings(read('v1.3/3-cross-gable.json'))).toEqual([]);
  });
});

describe('the outline split into eaves and rakes', () => {
  it('adds up the outline length of each edge type (contract 1.3 outlineM)', () => {
    const r = read('v1.3/9-garage.json');
    const split = outlineSplit(r)!;
    expect(split.eaveM).toBeCloseTo(18.301 + 18.191, 6);
    expect(split.rakeM).toBeCloseTo(5.511 + 5.49 + 5.484 + 5.476, 6);
    expect(split.otherM).toBe(0);
    expect(split.totalM).toBeCloseTo(split.eaveM + split.rakeM + split.otherM, 9);
    expect(split.byType.ridge).toBe(0);
    // The drip edge seen from above: within a few tenths of the traced outline.
    expect(Math.abs(split.totalM - r.perimeterM)).toBeLessThan(0.5);
    expect(r.edges.filter((e) => edgeOnOutline(e)).map((e) => e.type)).toEqual(['eave', 'eave', 'rake', 'rake', 'rake', 'rake']);
    expect(edgeOnOutline(r.edges.find((e) => e.type === 'ridge')!)).toBe(false);
  });

  it('a lower roof under a higher one: the main eave over it is not on the outline', () => {
    const r = read('v1.3/7-cape.json');
    const split = outlineSplit(r)!;
    expect(split.eaveM).toBeGreaterThan(0);
    expect(r.edges.some((e) => e.type === 'eave' && edgeOnOutline(e) === false)).toBe(true);
  });

  it('is not known from a v1.2 answer (the app keeps its approximate split)', () => {
    const r = read('3-cross-gable.json');
    expect(outlineSplit(r)).toBeNull();
    expect(edgeOnOutline(r.edges[0]!)).toBeNull();
    expect(outlineSplit({ edges: [] })).toBeNull();
  });
});

describe('eave and ridge heights', () => {
  it('stories from the eave height: one under 5.4 m, two under 8.4 m', () => {
    expect([0, 2.9, 5.39, 5.4, 8.39, 8.4].map(storiesFor)).toEqual([1, 1, 1, 2, 2, 3]);
  });

  it("each face's eave and ridge above the ground; a part of the roof takes its lowest eave and highest ridge", () => {
    const r = read('v1.3/7-cape.json');
    expect(faceHeights(r, 1)).toEqual({ eaveM: 2.9, ridgeM: 7.24 });
    expect(faceHeights(r, 99)).toBeNull();
    // The Cape: 12/12 with a shed dormer, over 4 m of headroom (room for living space in the roof).
    expect(heightsFor(r, [1, 2, 5])).toEqual({ faces: [1, 2, 5], eaveM: 2.9, ridgeM: 7.24, headroomM: 4.34, stories: 1 });
    // Over this app's own parts of the roof, which may group the faces differently.
    for (const s of roofStructures(r)) {
      const h = heightsFor(r, s.faces);
      if (!s.faces.length) expect(h).toBeNull();
      else {
        expect(h!.eaveM).toBe(Math.min(...s.faces.map((n) => faceHeights(r, n)!.eaveM)));
        expect(h!.ridgeM).toBe(Math.max(...s.faces.map((n) => faceHeights(r, n)!.ridgeM)));
        expect(h!.stories).toBe(storiesFor(h!.eaveM));
      }
    }
    // Roof Takeoff's own parts, as sent: the biggest first.
    expect(structureHeights(r)[0]).toEqual({ faces: [1, 2, 5], eaveM: 2.9, ridgeM: 7.24, headroomM: 4.34, stories: 1 });
  });

  it('a two-story twin; none without surface heights or from a v1.2 answer', () => {
    expect(heightsFor(read('v1.3/5-twin.json'), [1, 2])?.stories).toBe(2);
    const low = read('v1.3/4-low-detail.json');
    expect(low.heights).toBeNull();
    expect(heightsFor(low, [1])).toBeNull();
    expect(structureHeights(low)).toEqual([]);
    expect(heightsFor(read('3-cross-gable.json'), [1, 2])).toBeNull();
  });
});

describe('how Google matched the address', () => {
  it('partial match, the kind of place, and how far its point is from the roof', () => {
    expect(placeMatch(read('v1.3/9-garage.json'))).toEqual({ partial: false, types: ['street_address'], roofDistanceM: 0 });
    expect(placeMatch(read('v1.3/7-cape-pin.json'))).toEqual({ partial: false, types: [], roofDistanceM: 0 });
    expect(placeMatch(read('3-cross-gable.json'))).toBeNull();
  });
});

// The insulation numbers the aerial data already supports (P1-F), on Roof Takeoff's own mock houses
// (__fixtures__/roof-takeoff) and the made-up house the e2e uses (__fixtures__/takeoff.json): the
// eaves and rakes of the outline (and the attic floor with a rake overhang of its own, identical to
// the contract's formula when the rakes overhang as far as the eaves), the gable-end walls, the rim
// joist, the baffles, the attic vents and the knee-wall prompt on a steep roof.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import fixture from './__fixtures__/takeoff.json';
import { atticFloorM2, compactTakeoff, defaultFaces, FT_PER_M, M_PER_IN, OVERHANG_CHOICES, roofFigures, takeoffSchema, wallRunM, type RoofChoices, type RoofEdge, type RoofResult } from './lookup';
import { roofStructures, startFaces, structureRoles } from './structures';
import {
  checkedWords,
  gableEnds,
  insulationChecksSchema,
  insulationNumbers,
  KNEE_WALL_PITCH,
  kneeWallPrompt,
  NO_CHECKS,
  outlineSplit,
  splitFloorM2,
  splitWallRunM,
  type SplitEdge,
} from './insulation';

const dir = join(import.meta.dirname, '__fixtures__', 'roof-takeoff');
const files = readdirSync(dir)
  .filter((f) => f.endsWith('.json'))
  .sort();
const read = (body: unknown): RoofResult => compactTakeoff(takeoffSchema.parse(body));
const house = (name: string): RoofResult => read(JSON.parse(readFileSync(join(dir, `${name}.json`), 'utf8')));
const elkton = () => read(structuredClone(fixture));
/** The faces the app starts on for the house: Roof Takeoff's, with every lower roof not answered yet (left out). */
const appFaces = (r: RoofResult): Pick<RoofChoices, 'excluded' | 'unmatchedOut'> => {
  const structures = roofStructures(r);
  return startFaces(r, structures, structureRoles(r, structures), 'house');
};
const at = (r: RoofResult, overhangIn = 12, faces = defaultFaces(r, 'house')): RoofChoices => ({ overhangIn, ...faces });
const numbers = (r: RoofResult, c: RoofChoices, checks = NO_CHECKS) => insulationNumbers(r, c, roofFigures(r, c), checks);

describe('the eaves and rakes of the outline', () => {
  it('the cross gable: the outline (less any shared wall) split by the eave and rake lengths seen from above, about', () => {
    const r = house('3-cross-gable');
    const s = outlineSplit(r);
    expect(s.measured).toBe(true);
    expect(s.exact).toBe(false);
    expect(s.eaveM + s.rakeM).toBeCloseTo(r.perimeterM - r.sharedWallM, 9);
    expect(s.eaveM * FT_PER_M).toBeCloseTo(125.55, 1);
    expect(s.rakeM * FT_PER_M).toBeCloseTo(85.07, 1);
  });

  it('a hip roof has no rakes; the twin keeps its shared wall out of both', () => {
    const hip = outlineSplit(house('2-hip'));
    expect(hip.rakeM).toBe(0);
    expect(hip.eaveM).toBeCloseTo(house('2-hip').perimeterM, 9);
    const twin = house('5-twin');
    const t = outlineSplit(twin);
    expect(t.eaveM + t.rakeM).toBeCloseTo(twin.perimeterM - 11, 9);
    expect(t.rakeM).toBeGreaterThan(0);
  });

  it('edges not measured: the whole outline is eaves (the single overhang, as today)', () => {
    const r = house('4-low-detail');
    expect(outlineSplit(r)).toEqual({
      eaveM: r.perimeterM,
      rakeM: 0,
      exact: false,
      measured: false,
    });
  });

  it("uses Roof Takeoff's per-edge onOutline flags when it sends them (contract v1.3): exact, not about", () => {
    const r = house('3-cross-gable');
    // Face 2's eave runs along the porch's headwall: inside the outline, not on it.
    const edges: RoofEdge[] = r.edges.map((e) => ({
      ...e,
      onOutline: e.type === 'eave' ? !(e.faces[0] === 2) : e.type === 'rake',
    }));
    const flagged = { ...r, edges };
    const s = outlineSplit(flagged);
    expect(s.exact).toBe(true);
    expect(s.measured).toBe(true);
    const plan = (keep: (e: SplitEdge) => boolean) => edges.filter(keep).reduce((sum, e) => sum + (e.planM ?? e.lengthM), 0);
    const eaveOn = plan((e) => e.type === 'eave' && e.onOutline === true);
    const rakeOn = plan((e) => e.type === 'rake' && e.onOutline === true);
    const outside = r.perimeterM - r.sharedWallM;
    expect(s.rakeM).toBeCloseTo((outside * rakeOn) / (eaveOn + rakeOn), 9);
    expect(s.eaveM).toBeCloseTo(outside - s.rakeM, 9);
    // The rakes are a bigger share of the outline once the eave inside it no longer counts.
    expect(s.rakeM).toBeGreaterThan(outlineSplit(r).rakeM);
    // And the attic floor with a rake overhang of its own uses the exact split.
    const c: RoofChoices = { ...at(r), rakeIn: 0 };
    const exact = roofFigures(flagged, c);
    const approx = roofFigures(r, c);
    expect(exact.floorSqft).not.toBeCloseTo(approx.floorSqft, 1);
    expect(numbers(flagged, c).approx).toBe(false);
    expect(numbers(r, c).approx).toBe(true);
  });

  it('flags that are all missing or null are not exact', () => {
    const r = house('1-gable');
    expect(
      outlineSplit({
        ...r,
        edges: r.edges.map((e) => ({ ...e, onOutline: null })),
      }).exact,
    ).toBe(false);
  });
});

describe('the attic floor and wall run with a rake overhang of its own', () => {
  for (const file of files) {
    it(`${file}: rakes as far out as the eaves give the contract's attic floor and wall run`, () => {
      const r = read(JSON.parse(readFileSync(join(dir, file), 'utf8')));
      const s = outlineSplit(r);
      for (const o of OVERHANG_CHOICES) {
        const d = o * M_PER_IN;
        for (const excludedM2 of [0, 11.89]) {
          const contract = atticFloorM2(r.footprintM2, r.perimeterM, d, excludedM2, r.sharedWallM);
          expect(splitFloorM2(r.footprintM2, s, d, d, excludedM2)).toBeCloseTo(contract, 9);
        }
        expect(splitWallRunM(r.perimeterM, s, d, d, r.sharedWallM, 3)).toBeCloseTo(wallRunM(r.perimeterM, d, r.sharedWallM, 3)!, 9);
        // And the figures the estimator sees do not move at all.
        const c = at(r, o);
        expect(roofFigures(r, { ...c, rakeIn: o })).toEqual(roofFigures(r, c));
        expect(roofFigures(r, { ...c, rakeIn: null })).toEqual(roofFigures(r, c));
      }
    });
  }

  it('the cross gable at 12" eaves: rakes with no overhang add about 75 sq ft of attic floor, 6" rakes about 38', () => {
    const r = house('3-cross-gable');
    const c = at(r);
    expect(roofFigures(r, c).floorSqft).toBeCloseTo(1607.14, 1);
    expect(roofFigures(r, { ...c, rakeIn: 0 }).floorSqft).toBeCloseTo(1682.83, 1);
    expect(roofFigures(r, { ...c, rakeIn: 6 }).floorSqft).toBeCloseTo(1644.99, 1);
    // The wall run comes in by the rake overhang at the gable ends instead of the eaves'.
    expect(roofFigures(r, c).wallRunFt).toBeCloseTo(170.6, 1);
    expect(roofFigures(r, { ...c, rakeIn: 0 }).wallRunFt).toBeCloseTo(174.6, 1);
    expect(roofFigures(r, { ...c, rakeIn: 6 }).wallRunFt).toBeCloseTo(172.6, 1);
    // The roof deck follows the floor.
    const f = roofFigures(r, c);
    const g = roofFigures(r, { ...c, rakeIn: 0 });
    expect(g.deckSqft! / g.floorSqft).toBeCloseTo(f.deckSqft! / f.floorSqft, 9);
  });

  it('a hip roof (no rakes) and a house with no edges measured do not move with the rakes', () => {
    for (const r of [house('2-hip'), house('4-low-detail'), house('8-main-row')]) {
      const c = at(r);
      expect(roofFigures(r, { ...c, rakeIn: 0 })).toEqual(roofFigures(r, c));
    }
  });
});

describe('gable-end walls', () => {
  it('the gable has two gable ends, the hip none', () => {
    const gable = house('1-gable');
    const g = numbers(gable, at(gable)).gableEnds!;
    expect(g.count).toBe(2);
    // Each a triangle: span² × rise / 48, the span inside the eaves (less 12" each side).
    expect(g.sqft).toBeCloseTo(195.89, 1);
    expect(gableEnds(gable, 0.3048).map((e) => e.faces)).toEqual([
      [1, 2],
      [1, 2],
    ]);
    const hip = house('2-hip');
    expect(numbers(hip, at(hip)).gableEnds).toEqual({ count: 0, sqft: 0 });
  });

  it('the cross gable has three (two on the main roof, one on the wing); the twin one (the other side is the shared wall)', () => {
    const r = house('3-cross-gable');
    const g = numbers(r, at(r)).gableEnds!;
    expect(g.count).toBe(3);
    expect(g.sqft).toBeCloseTo(210.4, 1);
    const twin = house('5-twin');
    expect(numbers(twin, at(twin)).gableEnds!.count).toBe(1);
  });

  it('a flat roof has none; the made-up house has none (no rakes); with no edges measured the count is unknown', () => {
    const flat = house('6-flat');
    expect(numbers(flat, at(flat)).gableEnds!.count).toBe(0);
    const r = elkton();
    expect(numbers(r, at(r)).gableEnds!.count).toBe(0);
    const low = house('4-low-detail');
    expect(numbers(low, at(low)).gableEnds).toBeNull();
  });

  it("only the parts kept: the Cape's garage gable counts once its lower roof is counted", () => {
    const r = house('7-cape');
    const kept = at(r, 12, appFaces(r));
    expect(kept.excluded).toEqual(expect.arrayContaining([3, 4, 6]));
    const g = numbers(r, kept).gableEnds!;
    expect(g.count).toBe(2);
    expect(g.sqft).toBeCloseTo(342.67, 1);
    expect(numbers(r, at(r, 12, { excluded: [6], unmatchedOut: false })).gableEnds!.count).toBe(3);
  });
});

describe('rim joist, baffles and attic vents', () => {
  it('the rim joist is the wall run times the floors', () => {
    const r = house('3-cross-gable');
    const c = at(r);
    const f = roofFigures(r, c);
    expect(numbers(r, c).rimFt).toBeCloseTo(f.wallRunFt!, 9);
    expect(numbers(r, c, { ...NO_CHECKS, floors: 2 }).rimFt).toBeCloseTo(2 * f.wallRunFt!, 9);
    const none = { ...r, perimeterM: 0, perimeterSource: 'none' };
    expect(numbers(none, at(none)).rimFt).toBeNull();
  });

  it('baffles: one per rafter bay along the eaves over the attic (eave feet × 12 / spacing), rounded up', () => {
    const r = house('3-cross-gable');
    const c = at(r); // the porch (face 5) left out
    const eaveFt = r.edges.filter((e) => e.type === 'eave' && e.faces[0] !== 5).reduce((sum, e) => sum + e.planM!, 0) * FT_PER_M;
    expect(eaveFt).toBeCloseTo(120.04, 1);
    expect(numbers(r, c).baffles).toBe(91);
    expect(numbers(r, c, { ...NO_CHECKS, rafterIn: 24 }).baffles).toBe(61);
    // The Cape: the main roof's eaves only (the garage is not answered yet, the dormer and porch are low slope).
    const cape = house('7-cape');
    expect(numbers(cape, at(cape, 12, appFaces(cape))).baffles).toBe(55);
    // A flat roof needs none; with no edges measured the count is unknown.
    const flat = house('6-flat');
    expect(numbers(flat, at(flat)).baffles).toBe(0);
    const low = house('4-low-detail');
    expect(numbers(low, at(low)).baffles).toBeNull();
  });

  it('attic vents: net free area of 1/150 of the attic floor, or 1/300 with balanced high and low vents', () => {
    const r = house('3-cross-gable');
    const c = at(r);
    const v = numbers(r, c).ventSqft!;
    expect(v.at150).toBeCloseTo(1607.14 / 150, 2);
    expect(v.at300).toBeCloseTo(1607.14 / 300, 2);
    const nothing = at(r, 12, {
      excluded: r.segments.map((s) => s.n),
      unmatchedOut: true,
    });
    expect(numbers(r, nothing).ventSqft).toBeNull();
  });
});

describe('the knee-wall prompt', () => {
  it('the Cape (12/12) prompts for knee walls; the 6/12 houses do not', () => {
    const cape = house('7-cape');
    const n = numbers(cape, at(cape, 12, appFaces(cape)));
    expect(KNEE_WALL_PITCH).toBe(10);
    expect(n.kneeWallPitch).toBe(12);
    expect(kneeWallPrompt(12)).toBe('Steep roof (12/12): look for knee walls and rooms in the attic.');
    for (const r of [elkton(), house('1-gable'), house('3-cross-gable'), house('2-hip')]) expect(numbers(r, at(r)).kneeWallPitch).toBeNull();
  });
});

describe('the on-site checklist', () => {
  it('starts with nothing checked, one floor and 16" rafters, and keeps a stored copy that is broken in parts', () => {
    expect(NO_CHECKS).toEqual({
      kneeWalls: null,
      finishedRooms: null,
      atticAccess: null,
      floors: 1,
      rafterIn: 16,
    });
    expect(insulationChecksSchema.parse({})).toEqual(NO_CHECKS);
    expect(
      insulationChecksSchema.parse({
        kneeWalls: 'yes',
        atticAccess: 'stairs',
        floors: 9,
        rafterIn: 20,
        extra: 1,
      }),
    ).toEqual({ ...NO_CHECKS, kneeWalls: 'yes', atticAccess: 'stairs' });
    expect(
      insulationChecksSchema.parse({
        finishedRooms: 'no',
        floors: 2,
        rafterIn: 24,
      }),
    ).toEqual({ ...NO_CHECKS, finishedRooms: 'no', floors: 2, rafterIn: 24 });
  });

  it('says what was checked, in words for paper', () => {
    expect(checkedWords(NO_CHECKS)).toBeNull();
    expect(
      checkedWords({
        ...NO_CHECKS,
        kneeWalls: 'yes',
        finishedRooms: 'no',
        atticAccess: 'stairs',
      }),
    ).toBe('Checked on site: knee walls, yes; finished or cathedral rooms, no; attic access, pull-down stairs.');
    expect(checkedWords({ ...NO_CHECKS, atticAccess: 'none' })).toBe('Checked on site: attic access, none found.');
  });
});

describe("Roof Takeoff's own outline lengths (contract 1.3 outlineM)", () => {
  const v13 = (name: string): RoofResult => read(JSON.parse(readFileSync(join(dir, 'v1.3', `${name}.json`), 'utf8')));
  it('the cross gable: the split is its outline lengths by type (an eave only partly on the outline counts its part), scaled to the outline', async () => {
    const { outlineSplit: exactSplit } = await import('./extras');
    const r = v13('3-cross-gable');
    const theirs = exactSplit(r)!;
    const s = outlineSplit(r);
    const outside = r.perimeterM - r.sharedWallM;
    expect(s.exact).toBe(true);
    expect(s.rakeM).toBeCloseTo((outside * theirs.rakeM) / theirs.totalM, 6);
    expect(s.eaveM).toBeCloseTo(outside - s.rakeM, 6);
  });
  it('the same overhang all round still gives the contract numbers', () => {
    for (const name of ['1-gable', '3-cross-gable', '7-cape']) {
      const r = v13(name);
      const c = at(r);
      expect(roofFigures(r, { ...c, rakeIn: 12 })).toEqual(roofFigures(r, c));
    }
  });
});

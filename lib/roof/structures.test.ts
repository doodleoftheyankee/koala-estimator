import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import fixture from './__fixtures__/takeoff.json';
import { compactTakeoff, defaultFaces, FT_PER_M, M_PER_IN, roofFigures, roundSqft, showUnmatched, SQFT_PER_M2, takeoffSchema, type RoofChoices, type RoofResult } from './lookup';
import { lookupNumber } from './apply';
import {
  asksAbout,
  defaultRoles,
  facesWithRole,
  garageStructures,
  lowerRoofQuestion,
  MIN_QUESTION_M2,
  openQuestions,
  partFloorSqft,
  roofStructures,
  sharedSide,
  startFaces,
  structureFigures,
  structureLine,
  structureRoles,
  UNMATCHED_ID,
  type RoofStructure,
  type StructureRole,
} from './structures';

const clone = <T>(v: T): T => structuredClone(v);
const read = (body: unknown): RoofResult => compactTakeoff(takeoffSchema.parse(body));
const dir = join(import.meta.dirname, '__fixtures__', 'roof-takeoff');
const files = readdirSync(dir)
  .filter((f) => f.endsWith('.json'))
  .sort();
const body = (file: string) => JSON.parse(readFileSync(join(dir, file), 'utf8'));
const elkton = () => read(clone(fixture));
/** The made-up house with a 25 m² carport Google has no roof faces for (lookup.test.ts withCarport, the e2e "9 Carport Ct"). */
const withCarport = (): RoofResult => ({ ...elkton(), footprintM2: 242, unmatchedM2: 25 });
/** The e2e stand-in's "24 Many Faces Ln": the made-up house's faces repeated to 24 (tests/e2e/mock-supabase.mjs). */
function manyFaces(): RoofResult {
  const t = clone(fixture) as unknown as { segments: Array<{ n: number }>; faces: Array<{ n: number }> };
  const { segments, faces } = t;
  t.segments = Array.from({ length: 24 }, (_, i) => ({ ...segments[i % segments.length]!, n: i + 1 }));
  t.faces = Array.from({ length: 24 }, (_, i) => ({ ...faces[i % faces.length]!, n: i + 1 }));
  return read(t);
}
/** An answer from Roof Takeoff before contract v1.1: nothing is marked lower. */
function v1(b: unknown): RoofResult {
  const t = clone(b) as { segments: Array<Record<string, unknown>> };
  for (const s of t.segments) delete s.lower;
  return read(t);
}
const choices = (overhangIn: number, faces: Pick<RoofChoices, 'excluded' | 'unmatchedOut'>): RoofChoices => ({ overhangIn, ...faces });
const ids = (ss: readonly RoofStructure[]) => ss.map((s) => s.id);
const byId = (ss: readonly RoofStructure[], id: string) => ss.find((s) => s.id === id)!;
const sqft = (m2: number) => m2 * SQFT_PER_M2;

describe('grouping faces into structures', () => {
  it('the made-up house: the main roof, the garage (faces 3-4, about 576 sq ft) as one lower roof, the porch (face 5) on its own', () => {
    const r = elkton();
    const ss = roofStructures(r);
    expect(ss.map((s) => [s.id, s.kind, s.name])).toEqual([
      ['f1-2', 'main', 'Main roof'],
      ['f3-4', 'lower', 'Lower roof'],
      ['f5', 'porch', 'Porch or flat roof'],
    ]);
    const garage = byId(ss, 'f3-4');
    // 24 x 24 ft from above.
    expect(Math.abs(sqft(garage.groundM2) - 576)).toBeLessThan(2);
    expect(garage).toMatchObject({ faces: [3, 4], lower: true, flat: false, rise: 4, offered: true });
    expect(byId(ss, 'f5')).toMatchObject({ faces: [5], lower: true, flat: true });
    // The valley between faces 2 and 4 does not join the lower garage to the house, and faces 3
    // and 4 join by their shared side though Roof Takeoff sent no edge between them.
    expect(byId(ss, 'f1-2')).toMatchObject({ lower: false, flat: false, rise: 6 });
  });

  it('3 Cross Gable: one main structure (the cross gable joins by its valleys), the porch split off at its headwall', () => {
    for (const file of ['3-cross-gable.json', '3-cross-gable-18in.json']) {
      const ss = roofStructures(read(body(file)));
      expect(ss.filter((s) => s.kind === 'main').map((s) => s.faces)).toEqual([[1, 2, 3, 4]]);
      expect(ss.map((s) => [s.id, s.kind])).toEqual([
        ['f1-2-3-4', 'main'],
        ['f5', 'porch'],
      ]);
    }
  });

  it('7 Cape: the 22 x 20 ft garage is found as a lower roof; the shed dormer stays with the main roof; the porch is apart', () => {
    for (const file of ['7-cape.json', '7-cape-pin.json']) {
      const ss = roofStructures(read(body(file)));
      expect(ss.map((s) => [s.id, s.kind])).toEqual([
        ['f1-2-5', 'main'],
        ['f3-4', 'lower'],
        ['f6', 'porch'],
      ]);
      expect(Math.abs(sqft(byId(ss, 'f3-4').groundM2) - 22 * 20)).toBeLessThan(1);
    }
  });

  it('the other mock houses are one roof', () => {
    expect(ids(roofStructures(read(body('1-gable.json'))))).toEqual(['f1-2']);
    expect(ids(roofStructures(read(body('5-twin.json'))))).toEqual(['f1-2']);
    expect(ids(roofStructures(read(body('8-main-row.json'))))).toEqual(['f1']);
    // The loading bay is lower by Google's heights but not by Roof Takeoff's: one flat main roof.
    expect(roofStructures(read(body('6-flat.json'))).map((s) => [s.id, s.kind, s.flat])).toEqual([['f1-2-3', 'main', true]]);
    // A sliver of outline with no roof data (0.1 sq ft) is kept so the numbers add up, but not offered.
    expect(roofStructures(read(body('2-hip.json'))).map((s) => [s.id, s.offered])).toEqual([
      ['f1-2-3-4', true],
      [UNMATCHED_ID, false],
    ]);
  });

  it('faces with no edges and no shapes (the surface heights did not load) are one roof, not one per face', () => {
    const ss = roofStructures(read(body('4-low-detail.json')));
    expect(ss.map((s) => [s.id, s.kind, s.offered])).toEqual([
      ['f1-2', 'main', true],
      [UNMATCHED_ID, 'unmatched', true],
    ]);
    // An answer with no edges and no shapes at all still keeps lower and low-slope faces apart.
    const bare = read({ ...clone(fixture), edges: [], faces: [] });
    expect(roofStructures(bare).map((s) => [s.id, s.kind])).toEqual([
      ['f1-2', 'main'],
      ['f3-4', 'lower'],
      ['f5', 'porch'],
    ]);
  });

  it('a carport Google has no roof faces for is a "Parts with no roof data" pseudo-structure of 270 sq ft', () => {
    const r = withCarport();
    const ss = roofStructures(r);
    const carport = byId(ss, UNMATCHED_ID);
    expect(carport).toMatchObject({ kind: 'unmatched', name: 'Parts with no roof data', faces: [], offered: true, areaM2: 0, rise: null });
    expect(roundSqft(sqft(carport.groundM2))).toBe(270);
    expect(ss.at(-1)).toBe(carport);
    expect(defaultRoles(r, ss)[UNMATCHED_ID]).toBe('out');
  });

  it('24 Many Faces Ln: grouping is stable, whatever order the faces and edges come in', () => {
    const r = manyFaces();
    const ss = roofStructures(r);
    expect(ss.map((s) => [s.kind, s.faces])).toEqual([
      ['main', [1, 2, 6, 7, 11, 12, 16, 17, 21, 22]],
      ['lower', [3, 4, 8, 9, 13, 14, 18, 19, 23, 24]],
      ['porch', [5, 10, 15, 20]],
    ]);
    // Every face in exactly one structure.
    expect(ss.flatMap((s) => s.faces).sort((a, b) => a - b)).toEqual(r.segments.map((s) => s.n));
    const reversed: RoofResult = { ...r, segments: [...r.segments].reverse(), faces: [...r.faces].reverse(), edges: [...r.edges].reverse() };
    expect(roofStructures(reversed)).toEqual(ss);
    const rotated: RoofResult = { ...r, segments: [...r.segments.slice(7), ...r.segments.slice(0, 7)], faces: [...r.faces.slice(11), ...r.faces.slice(0, 11)] };
    expect(roofStructures(rotated)).toEqual(ss);
  });

  it('numbers several lower roofs, biggest first', () => {
    const r = elkton();
    // The garage's two faces apart: two lower roofs.
    const apart: RoofResult = { ...r, faces: r.faces.filter((f) => f.n !== 4), edges: [] };
    const ss = roofStructures(apart);
    const lower = ss.filter((s) => s.kind === 'lower');
    expect(lower.map((s) => s.name)).toEqual(['Lower roof 1', 'Lower roof 2']);
  });

  it('a step or headwall keeps two touching faces apart; without it they join', () => {
    // Two 10 x 5 m faces side by side at the main height, meeting along x = 0.
    const o = { lat: 40, lng: -75 };
    const m = 1 / 111_195;
    const k = m / Math.cos((40 * Math.PI) / 180);
    const at = (x: number, y: number) => ({ lat: o.lat + y * m, lng: o.lng + x * k });
    const base: RoofResult = {
      ...elkton(),
      center: o,
      segments: [1, 2].map((n) => ({ n, rise: 6, azimuthDeg: n === 1 ? 90 : 270, areaM2: 55.9, groundM2: 50, lowSlope: false, lower: false, center: null })),
      faces: [
        { n: 1, poly: [at(-10, 0), at(0, 0), at(0, 5), at(-10, 5)] },
        { n: 2, poly: [at(0, 0), at(10, 0), at(10, 5), at(0, 5)] },
      ],
      edges: [],
      defaultExcluded: [],
      unmatchedM2: 0,
    };
    expect(ids(roofStructures(base))).toEqual(['f1-2']);
    const wall = { type: 'step' as const, faces: [1, 2], lengthM: 5, planM: 5, path: [at(0, 0), at(0, 5)] };
    expect(ids(roofStructures({ ...base, edges: [wall] }))).toEqual(['f1', 'f2']);
    expect(ids(roofStructures({ ...base, edges: [{ ...wall, type: 'headwall' }] }))).toEqual(['f1', 'f2']);
    // A ridge joins them even with no shapes.
    expect(ids(roofStructures({ ...base, faces: [], edges: [{ ...wall, type: 'ridge' }] }))).toEqual(['f1-2']);
    // Shapes that touch only at a corner, or not at all, don't join.
    const corner: RoofResult = { ...base, faces: [base.faces[0]!, { n: 2, poly: [at(0, 5), at(10, 5), at(10, 10), at(0, 10)] }] };
    expect(ids(roofStructures(corner))).toEqual(['f1', 'f2']);
  });

  it('measures how much of two shapes\' sides touch', () => {
    const a = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 5 },
      { x: 0, y: 5 },
    ];
    const b = [
      { x: 4, y: 5.2 },
      { x: 12, y: 5.2 },
      { x: 12, y: 9 },
      { x: 4, y: 9 },
    ];
    expect(sharedSide(a, b)).toBeCloseTo(6, 6);
    expect(sharedSide(a, b, 0.1)).toBe(0);
    expect(sharedSide(a, a)).toBeCloseTo(30, 6);
  });

  it('no faces at all: the whole footprint is the part with no roof data, and it is the floor', () => {
    const r: RoofResult = { ...elkton(), segments: [], faces: [], edges: [], defaultExcluded: [], unmatchedM2: 0 };
    const ss = roofStructures(r);
    expect(ss.map((s) => [s.id, s.offered, s.groundM2])).toEqual([[UNMATCHED_ID, false, r.footprintM2]]);
    const roles = defaultRoles(r, ss);
    expect(roles).toEqual({ [UNMATCHED_ID]: 'attic' });
    const c = choices(12, startFaces(r, ss, roles, 'house'));
    expect(c).toEqual({ overhangIn: 12, excluded: [], unmatchedOut: false });
    const fig = structureFigures(r, ss, c);
    expect(fig.shares[0]!.floorSqft).toBeCloseTo(fig.floorSqft, 9);
    expect(fig.floorSqft).toBeGreaterThan(0);
    expect(fig.deckSqft).toBeNull();
  });
});

describe('roles and the starting numbers', () => {
  it('the made-up house starts with the garage out of the numbers, waiting for one answer: about 1,450 / 1,620 at 12"', () => {
    const r = elkton();
    const ss = roofStructures(r);
    const roles = defaultRoles(r, ss);
    expect(roles).toEqual({ 'f1-2': 'attic', 'f3-4': 'unanswered', f5: 'out' });
    expect(openQuestions(ss, roles).map((s) => s.id)).toEqual(['f3-4']);
    const house = startFaces(r, ss, roles, 'house');
    expect(house).toEqual({ excluded: [5, 3, 4], unmatchedOut: false });
    const f = roofFigures(r, choices(12, house));
    expect(roundSqft(f.floorSqft)).toBe(1450);
    expect(roundSqft(f.deckSqft!)).toBe(1620);
    expect(lowerRoofQuestion(byId(ss, 'f3-4'), partFloorSqft(r, byId(ss, 'f3-4'), 12))).toBe('Lower roof · 520 sq ft inside the walls: what is under it?');
  });

  it('"Living space" counts the lower roof: today\'s 1,970 / 2,170', () => {
    const r = elkton();
    const ss = roofStructures(r);
    const roles = { ...defaultRoles(r, ss), 'f3-4': 'living' as const };
    expect(openQuestions(ss, roles)).toEqual([]);
    const start = startFaces(r, ss, roles, 'house');
    expect(start).toEqual(defaultFaces(r, 'house'));
    const tapped = facesWithRole(ss, startFaces(r, ss, defaultRoles(r, ss), 'house'), 'f3-4', 'living');
    expect(tapped).toEqual({ excluded: [5], unmatchedOut: false });
    const f = roofFigures(r, choices(12, tapped));
    expect([roundSqft(f.floorSqft), roundSqft(f.deckSqft!)]).toEqual([1970, 2170]);
  });

  it('"Garage" at 18": the house reads 1,370 / 1,530 and the Garage area starts on the garage: 490 sq ft, no face switching', () => {
    const r = elkton();
    const ss = roofStructures(r);
    const roles = { ...defaultRoles(r, ss), 'f3-4': 'garage' as const };
    const house = facesWithRole(ss, startFaces(r, ss, defaultRoles(r, ss), 'house'), 'f3-4', 'garage');
    expect(house).toEqual(startFaces(r, ss, roles, 'house'));
    const f = roofFigures(r, choices(18, house));
    expect([roundSqft(f.floorSqft), roundSqft(f.deckSqft!)]).toEqual([1370, 1530]);
    const garage = startFaces(r, ss, roles, 'garage');
    expect(garage).toEqual({ excluded: [1, 2, 5], unmatchedOut: true });
    expect(roundSqft(roofFigures(r, choices(18, garage)).floorSqft)).toBe(490);
    // The garage's own floor is the Garage ceiling.
    expect(structureFigures(r, ss, choices(18, house)).shares.find((s) => s.id === 'f3-4')!.aloneFloorSqft).toBeCloseTo(roofFigures(r, choices(18, garage)).floorSqft, 9);
  });

  it('a Garage area starts on the structure marked Garage, else the lower roof not answered yet, else every face off (as today)', () => {
    const r = elkton();
    const ss = roofStructures(r);
    const roles = defaultRoles(r, ss);
    expect(garageStructures(ss, roles).map((s) => s.id)).toEqual(['f3-4']);
    expect(startFaces(r, ss, roles, 'garage')).toEqual({ excluded: [1, 2, 5], unmatchedOut: true });
    const living = { ...roles, 'f3-4': 'living' as const };
    expect(garageStructures(ss, living)).toEqual([]);
    expect(startFaces(r, ss, living, 'garage')).toEqual(defaultFaces(r, 'garage'));
    // A carport marked as the garage brings the parts with no roof data in.
    const carport = withCarport();
    const cs = roofStructures(carport);
    const asGarage = { ...defaultRoles(carport, cs), [UNMATCHED_ID]: 'garage' as const };
    expect(startFaces(carport, cs, asGarage, 'garage')).toEqual({ excluded: [1, 2, 3, 4, 5], unmatchedOut: false });
    expect(facesWithRole(cs, defaultFaces(carport, 'garage'), UNMATCHED_ID, 'garage', 'garage')).toEqual({ excluded: [1, 2, 3, 4, 5], unmatchedOut: false });
    expect(facesWithRole(cs, defaultFaces(carport, 'garage'), 'f3-4', 'garage', 'garage')).toEqual({ excluded: [1, 2, 5], unmatchedOut: true });
  });

  it('a role for the parts with no roof data turns their switch; an unknown structure changes nothing', () => {
    const r = withCarport();
    const ss = roofStructures(r);
    const start = startFaces(r, ss, defaultRoles(r, ss), 'house');
    expect(start.unmatchedOut).toBe(true);
    expect(facesWithRole(ss, start, UNMATCHED_ID, 'attic')).toEqual({ excluded: start.excluded, unmatchedOut: false });
    expect(facesWithRole(ss, start, 'f9', 'attic')).toBe(start);
    // The main roof left out and back: its faces go off and on.
    const off = facesWithRole(ss, start, 'f1-2', 'out');
    expect(off.excluded).toEqual([...start.excluded, 1, 2]);
    expect(facesWithRole(ss, off, 'f1-2', 'attic').excluded).toEqual(start.excluded);
  });

  it('a lower roof too small to matter (a bay window) asks nothing and counts, as today', () => {
    const r = elkton();
    const small: RoofResult = { ...r, segments: r.segments.map((s) => (s.n === 3 || s.n === 4 ? { ...s, groundM2: 2, areaM2: 2.1 } : s)) };
    const ss = roofStructures(small);
    const bay = byId(ss, 'f3-4');
    expect(bay.groundM2).toBeLessThan(MIN_QUESTION_M2);
    expect(asksAbout(bay)).toBe(false);
    expect(defaultRoles(small, ss)['f3-4']).toBe('attic');
    expect(openQuestions(ss, defaultRoles(small, ss))).toEqual([]);
  });

  it('saved roles are used for the structures this lookup has; unknown ids and roles are ignored', () => {
    const r = elkton();
    const ss = roofStructures(r);
    expect(structureRoles(r, ss, { 'f3-4': 'garage', f5: 'attic', f9: 'garage', 'f1-2': 'basement' })).toEqual({ 'f1-2': 'attic', 'f3-4': 'garage', f5: 'attic' });
    expect(structureRoles(r, ss, null)).toEqual(defaultRoles(r, ss));
    expect(structureRoles(r, ss, 'garage')).toEqual(defaultRoles(r, ss));
  });

  it('says a structure in one line, with the one number it is known by: its floor inside the walls (open issue 3)', () => {
    const r = withCarport();
    const ss = roofStructures(r);
    const line = (id: string) => structureLine(byId(ss, id), partFloorSqft(r, byId(ss, id), 12));
    expect(line('f1-2')).toMatch(/^Main roof · 2 faces · 1,\d{3} sq ft inside the walls$/);
    expect(line('f5')).toMatch(/^Porch or flat roof · 1 face · 1\d0 sq ft inside the walls$/);
    expect(line(UNMATCHED_ID)).toMatch(/^Parts with no roof data · 2\d0 sq ft inside the walls$/);
    // Not its size seen from above (to the drip edge), which read as a second number for the same roof.
    expect(line('f1-2')).not.toContain('about');
  });
});

describe('v1 answers (nothing marked lower) behave exactly as today', () => {
  const answers: Array<[string, unknown]> = [['takeoff.json', fixture], ...files.map((f): [string, unknown] => [f, body(f)])];
  for (const [name, b] of answers) {
    it(`${name} as a v1 answer`, () => {
      const r = v1(b);
      const ss = roofStructures(r);
      const roles = defaultRoles(r, ss);
      expect(ss.some((s) => s.lower)).toBe(false);
      expect(openQuestions(ss, roles)).toEqual([]);
      expect(Object.values(roles)).not.toContain('unanswered');
      expect(startFaces(r, ss, roles, 'house')).toEqual(defaultFaces(r, 'house'));
      expect(startFaces(r, ss, roles, 'garage')).toEqual(defaultFaces(r, 'garage'));
    });
  }
});

describe("parity with Roof Takeoff's own numbers when every lower roof is living space (contract.test.ts)", () => {
  for (const file of files) {
    it(file, () => {
      const b = body(file);
      const r = read(b);
      const ss = roofStructures(r);
      const roles: Record<string, StructureRole> = Object.fromEntries(Object.entries(defaultRoles(r, ss)).map(([id, role]) => [id, role === 'unanswered' ? 'living' : role]));
      const start = startFaces(r, ss, roles, 'house');
      expect([...start.excluded].sort((x, y) => x - y)).toEqual([...b.attic.excluded].sort((x: number, y: number) => x - y));
      expect(start.unmatchedOut).toBe(showUnmatched(r));
      // Tapping "Living space" on each question gives the same.
      let tapped = startFaces(r, ss, defaultRoles(r, ss), 'house');
      for (const q of openQuestions(ss, defaultRoles(r, ss))) tapped = facesWithRole(ss, tapped, q.id, 'living');
      expect([...tapped.excluded].sort((x, y) => x - y)).toEqual([...start.excluded].sort((x, y) => x - y));
      const overhangIn = Math.round(b.attic.overhangM / M_PER_IN);
      const f = roofFigures(r, { overhangIn, excluded: start.excluded, unmatchedOut: false });
      expect(Math.abs(f.floorSqft / SQFT_PER_M2 - b.attic.floorM2)).toBeLessThan(0.02);
      if (b.attic.deckM2 === null) expect(f.deckSqft).toBeNull();
      else expect(Math.abs(f.deckSqft! / SQFT_PER_M2 - b.attic.deckM2)).toBeLessThan(0.02);
      expect(Math.abs(f.wallRunFt! / FT_PER_M - b.attic.wallRunM)).toBeLessThan(0.002);
    });
  }
});

describe('each structure\'s share adds up to the headline attic floor and roof deck', () => {
  const results: Array<[string, RoofResult]> = [
    ['takeoff.json', elkton()],
    ['carport', withCarport()],
    ['many faces', manyFaces()],
    ...files.map((f): [string, RoofResult] => [f, read(body(f))]),
  ];
  for (const [name, r] of results) {
    it(name, () => {
      const ss = roofStructures(r);
      const roles = defaultRoles(r, ss);
      const all = r.segments.map((s) => s.n);
      const cases: Array<Pick<RoofChoices, 'excluded' | 'unmatchedOut'>> = [
        startFaces(r, ss, roles, 'house'),
        startFaces(r, ss, roles, 'garage'),
        defaultFaces(r, 'house'),
        { excluded: [], unmatchedOut: false },
        { excluded: [], unmatchedOut: true },
        { excluded: all, unmatchedOut: false },
        { excluded: all.filter((n) => n % 2 === 0), unmatchedOut: true },
      ];
      for (const faces of cases) {
        for (const overhangIn of [0, 12, 18, 24]) {
          const c = choices(overhangIn, faces);
          const fig = structureFigures(r, ss, c);
          const f = roofFigures(r, c);
          expect(fig.floorSqft).toBe(f.floorSqft);
          expect(fig.deckSqft).toBe(f.deckSqft);
          const floor = fig.shares.reduce((sum, s) => sum + s.floorSqft, 0);
          const deck = fig.shares.reduce((sum, s) => sum + s.deckSqft, 0);
          expect(Math.abs(floor - f.floorSqft)).toBeLessThan(1e-6);
          expect(Math.abs(deck - (f.deckSqft ?? 0))).toBeLessThan(1e-6);
          // Within rounding to 10 sq ft, as shown.
          expect(Math.abs(roundSqft(floor) - roundSqft(f.floorSqft))).toBeLessThanOrEqual(10);
          for (const s of fig.shares) {
            const st = byId(ss, s.id);
            expect(s.groundSqft).toBeCloseTo(sqft(st.groundM2), 9);
            if (s.state === 'off') expect([s.floorSqft, s.deckSqft]).toEqual([0, 0]);
            expect(s.floorSqft).toBeGreaterThanOrEqual(0);
            expect(s.facesKept).toBe(st.faces.filter((n) => !faces.excluded.includes(n)).length);
          }
        }
      }
    });
  }

  it('the made-up house at 12": the main roof is the whole floor until the garage is answered', () => {
    const r = elkton();
    const ss = roofStructures(r);
    const c = choices(12, startFaces(r, ss, defaultRoles(r, ss), 'house'));
    const fig = structureFigures(r, ss, c);
    expect(fig.shares.map((s) => [s.id, s.state])).toEqual([
      ['f1-2', 'on'],
      ['f3-4', 'off'],
      ['f5', 'off'],
    ]);
    expect(fig.shares[0]!.floorSqft).toBeCloseTo(fig.floorSqft, 9);
    // What answering "Living space" adds is about the garage's own floor (its Garage ceiling): within
    // a square foot here, as Roof Takeoff's faces cover 0.1 m² more than its footprint.
    const living = roofFigures(r, choices(12, defaultFaces(r, 'house')));
    expect(Math.abs(fig.shares[1]!.aloneFloorSqft - (living.floorSqft - fig.floorSqft))).toBeLessThan(1);
    const some = structureFigures(r, ss, choices(12, { excluded: [2, 5], unmatchedOut: false }));
    expect(some.shares.map((s) => s.state)).toEqual(['some', 'on', 'off']);
  });
});

// Open issue 3 (wave 1): one lower roof showed two numbers, "about 580 sq ft" (seen from above, to
// the drip edge) on the photo pill and the question, and "+520 sq ft" (inside the walls) in the dock
// and the Garage area. It is known by one number now: its floor inside the walls at the overhang
// chosen, which is the Garage ceiling a Garage area gets for it and what it adds to the attic floor
// as living space.
describe('one number for a lower roof: its floor inside the walls', () => {
  it('the made-up house: 520 sq ft at 12" and 490 at 18" (the Garage area\'s number), not 580', () => {
    const r = elkton();
    const lower = byId(roofStructures(r), 'f3-4');
    expect(roundSqft(partFloorSqft(r, lower, 12))).toBe(520);
    expect(roundSqft(partFloorSqft(r, lower, 18))).toBe(490);
    expect(roundSqft(sqft(lower.groundM2))).toBe(580);
    expect(lowerRoofQuestion(lower, partFloorSqft(r, lower, 12))).toBe('Lower roof · 520 sq ft inside the walls: what is under it?');
  });

  const results: Array<[string, RoofResult]> = [['takeoff.json', elkton()], ['carport', withCarport()], ...files.map((f): [string, RoofResult] => [f, read(body(f))])];
  for (const [name, r] of results) {
    it(`${name}: each part's number is the one a Garage area gets for it, at every overhang`, () => {
      const ss = roofStructures(r);
      for (const s of ss.filter((x) => x.kind !== 'main' && x.groundM2 > 1)) {
        const roles = { ...defaultRoles(r, ss), [s.id]: 'garage' as const };
        for (const overhangIn of [0, 6, 12, 18, 24]) {
          const got = lookupNumber(r, { overhangIn, house: startFaces(r, ss, roles, 'house'), garage: startFaces(r, ss, roles, 'garage') }, 'garage', 'floor');
          expect(got.ok && 'sqft' in got ? got.sqft : null, `${s.id} at ${overhangIn}"`).toBe(roundSqft(partFloorSqft(r, s, overhangIn)));
        }
      }
    });
  }

  it('and, as living space, what it adds to the attic floor (within a square foot)', () => {
    const r = elkton();
    const ss = roofStructures(r);
    const lower = byId(ss, 'f3-4');
    for (const overhangIn of [0, 12, 18, 24]) {
      const before = roofFigures(r, choices(overhangIn, startFaces(r, ss, defaultRoles(r, ss), 'house'))).floorSqft;
      const after = roofFigures(r, choices(overhangIn, startFaces(r, ss, { ...defaultRoles(r, ss), 'f3-4': 'living' }, 'house'))).floorSqft;
      expect(Math.abs(after - before - partFloorSqft(r, lower, overhangIn))).toBeLessThan(1.5);
    }
  });

  it('never a silent 0 where Roof Takeoff\'s faces cover more than its outline (the 24 Many Faces stand-in)', () => {
    const r = manyFaces();
    const ss = roofStructures(r);
    for (const s of ss) expect(partFloorSqft(r, s, 12), s.id).toBeGreaterThan(0);
  });
});

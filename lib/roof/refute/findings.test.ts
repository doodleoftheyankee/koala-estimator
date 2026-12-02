// Refuter's scratch tests: each `it` states what an estimator measuring on site would get and fails
// where the traced numbers are wrong. Run on HEAD (a342a60) and on 027a125's trace.ts/lookup.ts.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { atticFloorM2, compactTakeoff, roofFigures, takeoffSchema, M_PER_IN, SQFT_PER_M2, FT_PER_M, type LatLng, type RoofResult } from '../lookup';
import { lookupNumber } from '../apply';
import { roofStructures, startFaces, structureRoles, partFloorSqft } from '../structures';
import { alreadyCounted, buildingNumbers, type AddedBuilding } from '../buildings';
import { fromMeters, ringAreaM2, startRing, toMeters, withTrace } from '../trace';
import { openingNumbers } from '../recent';
import { takeoffData } from '../roofing';

type XY = [number, number];
const dir = join(import.meta.dirname, '..', '__fixtures__', 'roof-takeoff', 'v1.3');
const raw = (f: string) => JSON.parse(readFileSync(join(dir, f), 'utf8'));
const read = (f: string): RoofResult => compactTakeoff(takeoffSchema.parse(raw(f)));
const AT = new Date('2026-12-01T12:30:00.000Z');
const D = 12 * M_PER_IN;
const trace = (ring: LatLng[]) => ({ ring, by: 'Eddie', at: AT.toISOString(), checked: false });

function frame(r: RoofResult) {
  const ring = startRing(r);
  const o = ring[0]!;
  return { xy: toMeters(ring, o).map(([x, y]) => [x, y] as XY), back: (p: readonly XY[]) => fromMeters(p, o), m: (p: readonly LatLng[]) => toMeters(p, o) };
}
/** A rectangle of depth h out of side i of the outline, between fractions a..b of it (an addition). */
function bump(xy: readonly XY[], i: number, a: number, b: number, h: number): XY[] {
  const p0 = xy[i]!;
  const p1 = xy[(i + 1) % xy.length]!;
  let s = 0;
  for (let k = 0; k < xy.length; k++) s += xy[k]![0] * xy[(k + 1) % xy.length]![1] - xy[(k + 1) % xy.length]![0] * xy[k]![1];
  const L = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
  const u = [(p1[0] - p0[0]) / L, (p1[1] - p0[1]) / L];
  const out = s > 0 ? [u[1]!, -u[0]!] : [-u[1]!, u[0]!];
  const at = (f: number, o: number): XY => [p0[0] + (p1[0] - p0[0]) * f + out[0]! * o, p0[1] + (p1[1] - p0[1]) * f + out[1]! * o];
  return [...xy.slice(0, i + 1), at(a, 0), at(a, h), at(b, h), at(b, 0), ...xy.slice(i + 1)];
}
const along = (xy: readonly XY[], i: number, j: number, d: number): XY => {
  const [x1, y1] = xy[i]!;
  const [x2, y2] = xy[j]!;
  const L = Math.hypot(x2 - x1, y2 - y1);
  return [x1 + ((x2 - x1) * d) / L, y1 + ((y2 - y1) * d) / L];
};
/** Every surface's number for a lookup, its trace and answers: Use (attic, garage, walls), the dock, paper, the recent row. */
function numbers(google: RoofResult, ring: LatLng[] | null, roles: Record<string, string> = {}, o: { excluded?: number[]; buildings?: AddedBuilding[] } = {}) {
  const r = withTrace(google, ring ? trace(ring) : null);
  const st = roofStructures(r);
  const ro = structureRoles(r, st, roles);
  const start = startFaces(r, st, ro, 'house');
  const house = o.excluded ? { excluded: o.excluded, unmatchedOut: start.unmatchedOut } : start;
  const garage = startFaces(r, st, ro, 'garage');
  const c = { overhangIn: 12, house, garage, buildings: o.buildings ?? [], wallSetup: { heightFt: 8, stories: 1, rimFloors: 1 } };
  const v = (x: ReturnType<typeof lookupNumber>) => (x.ok ? ('wallRunFt' in x ? x.wallRunFt : x.sqft) : NaN);
  const f = roofFigures(r, { overhangIn: 12, ...house });
  return {
    r,
    house,
    dock: f.floorSqft,
    dockRun: f.wallRunFt!,
    attic: v(lookupNumber(r, c, 'attic', 'floor')),
    garage: v(lookupNumber(r, c, 'garage', 'floor')),
    walls: v(lookupNumber(r, c, 'walls', 'floor')),
    rim: v(lookupNumber(r, c, 'rim_joist', 'floor')),
    paper: takeoffData(r, { overhangIn: 12, ...house }, 10, AT, { buildings: o.buildings ?? [] }),
    recent: openingNumbers(google, { overhangIn: 12, roles, faces: o.excluded ? { house } : {}, wastePct: null, trace: ring ? trace(ring) : undefined, buildings: o.buildings ?? [] } as never),
    lower: st.filter((s) => s.kind === 'lower').map((s) => partFloorSqft(r, s, 12)),
  };
}
const pct = (got: number, want: number) => Math.abs(got / want - 1) * 100;

describe('R1: an addition traced onto the house also lands in the Garage area', () => {
  it('7-cape, lower roof answered Garage, a 2 m bay traced onto the front of the main house: the Garage area stays the garage', () => {
    const cape = read('7-cape.json');
    const fr = frame(cape);
    // Side 0 is the main roof's front eave (face 5); the bay is 2 m out over 30-60% of it.
    const bay = bump(fr.xy, 0, 0.3, 0.6, 2);
    const g = numbers(cape, null, { 'f3-4': 'garage' });
    const t = numbers(cape, fr.back(bay), { 'f3-4': 'garage' });
    // The house gets the bay (the attic floor grows by about its floor inside the walls)...
    expect(t.attic).toBeGreaterThan(g.attic + 40);
    // ...and the garage ceiling, which the bay is nowhere near, must not change.
    const wing = cape.segments.filter((s) => s.n === 3 || s.n === 4).reduce((sum, s) => sum + s.groundM2, 0);
    const want = atticFloorM2(t.r.footprintM2, t.r.perimeterM, D, t.r.footprintM2 - wing, 0) * SQFT_PER_M2;
    expect(Math.abs(g.garage - want)).toBeLessThan(15);
    expect.soft(pct(t.garage, want), `garage ceiling ${t.garage} sq ft against ${want.toFixed(0)} (Google's ${g.garage})`).toBeLessThan(2);
    // The lower roof's own number (its question, its row, the toast) is the garage's too.
    expect.soft(t.lower[0], `lower roof ${t.lower[0]} against ${g.lower[0]}`).toBeLessThan(g.lower[0]! * 1.02);
  });
});

describe('R2: a face with no shape (a low-detail lookup) left out stops coming off in full when the trace adds a part elsewhere', () => {
  it('4-low-detail, face 2 turned off, a 4 x 6 m addition traced on the north side: face 2 is all still inside and comes off in full', () => {
    const low = read('4-low-detail.json');
    expect(low.faces).toEqual([]);
    const fr = frame(low);
    const addition = bump(fr.xy, 0, 0.2, 0.8, 4); // side 0 is about 10.2 m: 6.1 m wide, 4 m out
    const t = numbers(low, fr.back(addition), {}, { excluded: [2] });
    const face2 = low.segments.find((s) => s.n === 2)!.groundM2;
    // What should come off: face 2 (untouched by the addition) and the part with no roof data (off as it starts).
    const want = atticFloorM2(t.r.footprintM2, t.r.perimeterM, D, face2 + t.r.unmatchedM2, 0) * SQFT_PER_M2;
    expect.soft(pct(t.dock, want), `dock ${t.dock.toFixed(0)} against ${want.toFixed(0)}`).toBeLessThan(2);
    expect.soft(pct(t.attic, want), `Use ${t.attic} against ${want.toFixed(0)}`).toBeLessThan(2);
    expect.soft(pct(t.recent.atticFloorSqft!, want), `recent row ${t.recent.atticFloorSqft} against ${want.toFixed(0)}`).toBeLessThan(2);
  });

  it('7-cape as a low-detail lookup sends it (no face shapes), a 4 x 5 m addition on the back: the porch and the lower roof still come off in full', () => {
    const cape = { ...read('7-cape.json'), faces: [] };
    const fr = frame(cape);
    // Side 0 is the main roof's front eave: a 6 x 4 m addition Google missed, nowhere near the porch or the wing.
    const addition = bump(fr.xy, 0, 0.2, 0.75, 4);
    const t = numbers(cape, fr.back(addition));
    const left = t.house.excluded.reduce((s, n) => s + cape.segments.find((x) => x.n === n)!.groundM2, 0);
    const want = atticFloorM2(t.r.footprintM2, t.r.perimeterM, D, left, 0) * SQFT_PER_M2;
    expect(t.house.excluded.sort()).toEqual([3, 4, 6]);
    expect.soft(pct(t.dock, want), `dock ${t.dock.toFixed(0)} against ${want.toFixed(0)}`).toBeLessThan(2);
  });
});

describe('R3: the part with no roof data, left out, comes back into the attic floor when the trace trims the roof faces', () => {
  it('4-low-detail: the west wall pulled in 1 m (inside both faces\' boxes, far from the carport lobe): the carport still comes off in full', () => {
    const low = read('4-low-detail.json');
    const fr = frame(low);
    // The faces' boxes (Roof Takeoff's segment boxes) run from x = -1.88 to 10.73; the outline's
    // lobe east of 10.73 (12.5 m²) and the corners outside the boxes are the part with no roof data.
    const boxes = raw('4-low-detail.json').segments.flatMap((s: { box: { sw: LatLng; ne: LatLng } }) => fr.m([s.box.sw, s.box.ne]));
    const minX = Math.min(...boxes.map((p: XY) => p[0]));
    // Corners 9 and 0 (the west side) moved 1 m east: still inside the faces' boxes.
    const T = fr.xy.map((p, i) => (i === 9 || i === 0 ? ([p[0] + 1, p[1]] as XY) : p));
    expect(Math.min(...T.map((p) => p[0]))).toBeGreaterThan(minX);
    const g = numbers(low, null);
    const t = numbers(low, fr.back(T));
    expect(g.house.unmatchedOut).toBe(true);
    const want = atticFloorM2(t.r.footprintM2, t.r.perimeterM, D, low.unmatchedM2, 0) * SQFT_PER_M2;
    expect.soft(t.r.unmatchedM2, 'no-roof-data part still inside the trace (m²)').toBeCloseTo(low.unmatchedM2, 0);
    expect.soft(pct(t.attic, want), `Use ${t.attic} against ${want.toFixed(0)} (Google ${g.attic})`).toBeLessThan(2);
  });

  it('3-cross-gable with its porch sent as a part with no roof data: the front wall pulled in 1 m (trees) lets the porch back into the attic floor', () => {
    const j = raw('3-cross-gable.json');
    j.segments = j.segments.filter((s: { n: number }) => s.n !== 5);
    j.faces = j.faces.filter((f: { n: number }) => f.n !== 5);
    j.edges = j.edges.filter((e: { faces: number[] }) => !e.faces.includes(5));
    delete j.attic.unmatchedM2;
    j.attic.excluded = [];
    j.attic.perimeterByFaceM = Object.fromEntries(Object.entries(j.attic.perimeterByFaceM).filter(([n]) => n !== '5'));
    const cross = compactTakeoff(takeoffSchema.parse(j));
    expect(cross.unmatchedM2).toBeCloseTo(11.89, 1);
    const fr = frame(cross);
    // Side 11 -> 0 is the front eave of face 1 (the main roof): move both corners 1 m in (south-ish).
    const [a, b] = [fr.xy[11]!, fr.xy[0]!];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n: XY = [(b[1] - a[1]) / L, -(b[0] - a[0]) / L];
    const T = fr.xy.map((p, i) => (i === 11 || i === 0 ? ([p[0] + n[0], p[1] + n[1]] as XY) : p));
    expect(ringAreaM2(fr.back(T))).toBeLessThan(ringAreaM2(fr.back(fr.xy)));
    const g = numbers(cross, null);
    const t = numbers(cross, fr.back(T));
    expect(g.house.unmatchedOut).toBe(true);
    const want = atticFloorM2(t.r.footprintM2, t.r.perimeterM, D, cross.unmatchedM2, 0) * SQFT_PER_M2;
    expect.soft(t.r.unmatchedM2, 'the porch (no roof data) is untouched by the trace (m²)').toBeCloseTo(cross.unmatchedM2, 0);
    expect.soft(pct(t.attic, want), `Use ${t.attic} against ${want.toFixed(0)} (Google ${g.attic})`).toBeLessThan(2);
  });
});

describe('R4: a left-out part the trace reshapes gives its new sides to the house wall run', () => {
  it('7-cape, lower roof answered Garage, the garage wing traced 3 m shorter: the house walls are as they were', () => {
    const cape = read('7-cape.json');
    const fr = frame(cape);
    // Corners 3 and 4 are the wing's far end; move each 3 m back along the wing's sides.
    const T = fr.xy.map((p, i) => (i === 3 ? along(fr.xy, 3, 2, 3) : i === 4 ? along(fr.xy, 4, 5, 3) : p));
    const g = numbers(cape, null, { 'f3-4': 'garage' });
    const t = numbers(cape, fr.back(T), { 'f3-4': 'garage' });
    expect(t.house.excluded.sort()).toEqual([3, 4, 6]);
    expect.soft(pct(t.walls, g.walls), `walls ${t.walls} ft against Google's ${g.walls}`).toBeLessThan(2);
    expect.soft(pct(t.rim, g.rim), `rim ${t.rim} ft against Google's ${g.rim}`).toBeLessThan(2);
  });

  it('7-cape, lower roof answered Garage, the garage traced 2 m longer at its end: the house walls are as they were', () => {
    const cape = read('7-cape.json');
    const fr = frame(cape);
    // Corners 3 and 4 (the wing's far end) moved 2 m further out along the wing's sides.
    const T = fr.xy.map((p, i) => (i === 3 ? along(fr.xy, 3, 2, -2) : i === 4 ? along(fr.xy, 4, 5, -2) : p));
    const g = numbers(cape, null, { 'f3-4': 'garage' });
    const t = numbers(cape, fr.back(T), { 'f3-4': 'garage' });
    expect.soft(pct(t.walls, g.walls), `walls ${t.walls} ft against Google's ${g.walls}`).toBeLessThan(2);
  });
});

describe('R5: a front wall pulled in on a twin or a row house keeps the whole party wall', () => {
  it("8-main-row, the front wall pulled in 1 m (trees): the outside walls are the same length, so the wall run is Google's", () => {
    const row = read('8-main-row.json');
    const fr = frame(row);
    const T = fr.xy.map((p, i) => (i === 0 || i === 1 ? ([p[0], p[1] - 1] as XY) : p));
    const g = numbers(row, null);
    const t = numbers(row, fr.back(T));
    // The party walls (east and west) are each 1 m shorter; the front and back walls are unchanged.
    expect.soft(t.r.sharedWallM, 'shared wall (m)').toBeLessThan(row.sharedWallM - 1.5);
    expect.soft(pct(t.walls, g.walls), `walls ${t.walls} ft against Google's ${g.walls}`).toBeLessThan(2);
  });

  it('5-twin, the front wall pulled in 1 m: the party wall is 1 m shorter and the outside west wall 1 m shorter', () => {
    const twin = read('5-twin.json');
    const fr = frame(twin);
    const T = fr.xy.map((p, i) => (i === 0 || i === 1 ? ([p[0], p[1] - 1] as XY) : p));
    const g = numbers(twin, null);
    const t = numbers(twin, fr.back(T));
    expect.soft(t.r.sharedWallM, 'shared wall (m)').toBeLessThan(twin.sharedWallM - 0.75);
    const want = g.walls - FT_PER_M; // only the west wall is 1 m shorter
    expect.soft(pct(t.walls, want), `walls ${t.walls} ft against ${want.toFixed(0)} (Google's ${g.walls})`).toBeLessThan(2);
  });
});

describe('R6: a building kept, then the house traced round it, counts twice', () => {
  it('3-cross-gable, a 4 x 5 m building kept as living space, then the outline traced to take it in: the attic floor counts it once', () => {
    const cross = read('3-cross-gable.json');
    const fr = frame(cross);
    // A 4 x 5 m building against the east side (side 0 -> 1), kept first as living space.
    const T = bump(fr.xy, 0, 0.15, 0.75, 4);
    const k = fr.xy.length; // the four bump corners are T[1..4]
    const ring = fr.back([T[1]!, T[2]!, T[3]!, T[4]!]);
    void k;
    const b: AddedBuilding = { id: 'b1', name: 'Building 2', ring, role: 'attic', from: 'traced', lookupId: null };
    const traced = fr.back(T);
    // The app's own rule says that building is the house once the outline takes it in...
    expect(alreadyCounted(ring, { outline: [traced] }, [])).toBe('the house');
    const alone = numbers(cross, traced);
    const both = numbers(cross, traced, {}, { buildings: [b] });
    // ...yet Use adds it on top of the trace that already has it.
    expect.soft(both.attic - alone.attic, `added ${both.attic - alone.attic} sq ft on top (the building is ${buildingNumbers(b, 12).floorSqft.toFixed(0)})`).toBeLessThan(10);
  });
});

void FT_PER_M;

describe("R7: a twin's party side dragged out past the cut: no longer the shared wall, yet the neighbour's strip still comes off", () => {
  it('5-twin, the party side dragged 1 m out: either it is the party wall (shared, Google\'s wall run) or it is the estimator\'s outside wall (nothing of the strip comes off)', () => {
    const twin = read('5-twin.json');
    const fr = frame(twin);
    // Corners 1 and 2 are the party side (east); drag each 1 m further out along the front and back walls.
    const T = fr.xy.map((p, i) => (i === 1 ? along(fr.xy, 1, 0, -1) : i === 2 ? along(fr.xy, 2, 3, -1) : p));
    const t = numbers(twin, fr.back(T));
    const g = numbers(twin, null);
    const shared = t.r.sharedWallM > twin.sharedWallM * 0.9;
    // As an outside wall the strip inside Google's cut is the house (the estimator drew past it):
    // only the little of the difference that is not the strip comes off.
    const outsideFootprint = ringAreaM2(fr.back(T)) - 0.5;
    const ok = shared ? pct(t.walls, g.walls) < 2 : t.r.footprintM2 >= outsideFootprint;
    expect.soft(ok, `shared ${t.r.sharedWallM.toFixed(1)} m (Google ${twin.sharedWallM}), walls ${t.walls} ft (Google ${g.walls}), footprint ${t.r.footprintM2.toFixed(1)} m² inside a ${ringAreaM2(fr.back(T)).toFixed(1)} m² outline, attic ${t.attic} (Google ${g.attic})`).toBe(true);
  });
});

describe("R8: a twin traced narrower at its outside end wall loses wall run it still has", () => {
  it("5-twin, the west (outside) wall traced 2.5 m and 3 m in: only the front and back walls get shorter, by that much each", () => {
    const twin = read('5-twin.json');
    const fr = frame(twin);
    const g = numbers(twin, null);
    for (const d of [2.5, 3]) {
      // Corners 0 and 3 are the west wall's ends; move both d m east (the party wall and the strip are untouched).
      const T = fr.xy.map((p, i) => (i === 0 || i === 3 ? ([p[0] + d, p[1]] as XY) : p));
      const t = numbers(twin, fr.back(T));
      const want = g.walls - 2 * d * FT_PER_M;
      expect.soft(t.r.sharedWallM, `${d} m: shared`).toBeCloseTo(twin.sharedWallM, 1);
      expect.soft(pct(t.walls, want), `${d} m: walls ${t.walls} ft against ${want.toFixed(1)} (Google's ${g.walls})`).toBeLessThan(2);
    }
  });
});

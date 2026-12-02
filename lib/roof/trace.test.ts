// Tracing the outline on the aerial photo (P2-B): its area and side lengths from the photo's own
// scale (Web Mercator), checked against Roof Takeoff's own outline on its mock houses; the outline
// in place of Google's for the numbers; and the outline as Measure's custom outline.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { solveShape } from '@/lib/measure/geometry';
import { measuredSqft } from '@/lib/measure/measure';
import { atticFloorM2, compactTakeoff, defaultFaces, FT_PER_M, M_PER_IN, mapFrame, roofFigures, SQFT_PER_M2, takeoffSchema, type LatLng, type RoofResult } from './lookup';
import { lookupNumber } from './apply';
import { partFloorSqft, roofStructures, startFaces, structureRoles } from './structures';
import { openingNumbers } from './recent';
import { roofConfidence } from './confidence';
import { fromMeters, houseFaces, insetMeters, photoOnly, photoOnlyResult, readTrace, ringAreaM2, ringPerimeterM, sideLengthsM, snapTarget, startRectangle, startRing, toMeters, traceCrosses, traceMeasurement, traceSeedsMeasure, traceSizeText, withTrace } from './trace';

const root = join(import.meta.dirname, '__fixtures__', 'roof-takeoff');
const read = (file: string): RoofResult => compactTakeoff(takeoffSchema.parse(JSON.parse(readFileSync(file, 'utf8'))));
const houses = ['', 'v1.3'].flatMap((sub) =>
  readdirSync(join(root, sub))
    .filter((f) => f.endsWith('.json') && !f.startsWith('error'))
    .map((f) => ({ name: `${sub ? `${sub}/` : ''}${f}`, r: read(join(root, sub, f)) })),
);
const within = (got: number, want: number, pct: number) => Math.abs(got / want - 1) * 100 <= pct;

describe("the traced outline's size from the photo's scale", () => {
  for (const { name, r } of houses.filter((h) => h.r.outline.length && h.r.sharedWallM === 0)) {
    it(`${name}: Google's outline traced on the photo measures within 2% of Roof Takeoff's own area and length round`, () => {
      const ring = r.outline[0]!;
      expect(within(ringAreaM2(ring), r.footprintM2, 2)).toBe(true);
      expect(within(ringPerimeterM(ring), r.perimeterM, 2)).toBe(true);
      // Traced by a finger on the map photo: its corners go through the photo's pixels and back.
      const frame = mapFrame(r.center, 20);
      const traced = ring.map((p) => frame.toPx(p)).map((q) => frame.toLatLng(q.x, q.y));
      expect(within(ringAreaM2(traced), r.footprintM2, 2)).toBe(true);
      // Where tracing starts (the outline with its straight-run corners taken out) is still the house.
      const start = startRing(r);
      expect(start.length).toBeLessThanOrEqual(40);
      expect(within(ringAreaM2(start), r.footprintM2, 2)).toBe(true);
    });
  }

  it("a neighbour's half (a twin, a row house) is the one place the outline and the building differ: the shared wall", () => {
    for (const { r } of houses.filter((h) => h.r.sharedWallM > 0)) expect(ringAreaM2(r.outline[0]!)).toBeGreaterThan(r.footprintM2);
  });

  it('a 12 by 9 m rectangle: 108 m², 42 m round, its sides in meters, and its size in words', () => {
    const ring = startRectangle({ lat: 39.6841, lng: -75.7512 });
    expect(ringAreaM2(ring)).toBeCloseTo(108, 3);
    expect(ringPerimeterM(ring)).toBeCloseTo(42, 3);
    expect(sideLengthsM(ring).map((x) => Math.round(x * 1000) / 1000)).toEqual([12, 9, 12, 9]);
    expect(traceSizeText(ring)).toBe('1,160 sq ft · 138 ft around');
  });

  it('a bow tie crosses itself; a square does not', () => {
    const [a, b, c, d] = startRectangle({ lat: 39.68, lng: -75.75 });
    expect(traceCrosses([a!, b!, c!, d!])).toBe(false);
    expect(traceCrosses([a!, c!, b!, d!])).toBe(true);
  });

  it('a dragged corner snaps to the nearest corner of Google\'s outline within reach, else stays', () => {
    const targets = [
      { x: 10, y: 10, i: 0 },
      { x: 50, y: 10, i: 1 },
    ];
    expect(snapTarget({ x: 47, y: 13 }, targets, 8)?.i).toBe(1);
    expect(snapTarget({ x: 30, y: 30 }, targets, 8)).toBeNull();
  });
});

describe('the numbers from a traced outline', () => {
  const cross = houses.find((h) => h.name === 'v1.3/3-cross-gable.json')!.r;
  it("in place of Google's: the footprint and the length round are the trace's, Google's faces and pitch stay", () => {
    const ring = startRectangle(cross.center);
    const t = withTrace(cross, { ring, by: 'Eddie', checked: false });
    expect(t.footprintM2).toBeCloseTo(108, 3);
    expect(t.perimeterM).toBeCloseTo(42, 3);
    expect(t.sharedWallM).toBe(0);
    expect(t.outline).toEqual([ring]);
    expect(t.segments).toBe(cross.segments);
    expect(t.traced).toEqual({ by: 'Eddie', checked: false });
    const c = { overhangIn: 12, excluded: [], unmatchedOut: false };
    // The contract's formula on the traced outline: 108 − 42 × 0.3048 + 4 × 0.3048².
    expect(roofFigures(t, c).floorSqft).toBeCloseTo(atticFloorM2(108, 42, 12 * M_PER_IN, 0) * SQFT_PER_M2, 1);
    expect(roofFigures(t, c).mainPitch).toBe(roofFigures(cross, c).mainPitch);
    // No trace: the lookup as it was.
    expect(withTrace(cross, null)).toBe(cross);
  });

  it("Google's own outline traced again gives the same attic floor within 2%", () => {
    const c = { overhangIn: 12, ...defaultFaces(cross, 'house') };
    const again = withTrace(cross, { ring: startRing(cross), by: null, checked: false });
    expect(within(roofFigures(again, c).floorSqft, roofFigures(cross, c).floorSqft, 2)).toBe(true);
  });

  it('no roof data: the photo at the place Google found, and nothing measured until the outline is traced', () => {
    const place = { address: '5 No Roof Ln, Newark, DE 19711, USA', point: { lat: 39.6841, lng: -75.7512 }, precision: 'GEOMETRIC_CENTER' };
    const r = photoOnlyResult(place);
    expect(photoOnly(r)).toBe(true);
    expect(r.center).toEqual(place.point);
    expect(roofFigures(r, { overhangIn: 12, excluded: [], unmatchedOut: false }).floorSqft).toBe(0);
    const traced = withTrace(r, { ring: startRectangle(place.point), by: 'Eddie', checked: false });
    expect(photoOnly(traced)).toBe(false);
    // 12 × 9 m to the drip edge, 12" in all round: (12 − 0.6096) × (9 − 0.6096) m².
    expect(roofFigures(traced, { overhangIn: 12, excluded: [], unmatchedOut: false }).floorSqft).toBeCloseTo((12 - 0.6096) * (9 - 0.6096) * SQFT_PER_M2, 1);
  });

  it('reads a stored trace, and nothing from something else', () => {
    const ring = startRectangle({ lat: 39.68, lng: -75.75 });
    expect(readTrace({ ring, by: 'Eddie', at: '2026-12-01T12:00:00.000Z' })).toEqual({ ring, by: 'Eddie', at: '2026-12-01T12:00:00.000Z', checked: false });
    expect(readTrace({ ring: ring.slice(0, 2), by: null, at: '2026-12-01T12:00:00.000Z' })).toBeNull();
    expect(readTrace('outline')).toBeNull();
  });
});

describe('the traced outline in Measure', () => {
  it('moved in by the overhang, a rectangle is the contract\'s attic floor exactly', () => {
    const xy: Array<[number, number]> = [
      [0, 0],
      [12, 0],
      [12, 9],
      [0, 9],
    ];
    const d = 12 * M_PER_IN;
    const inner = insetMeters(xy, d);
    const area = Math.abs(inner.reduce((s, [x1, y1], i) => s + x1 * inner[(i + 1) % 4]![1] - inner[(i + 1) % 4]![0] * y1, 0) / 2);
    expect(area).toBeCloseTo(atticFloorM2(108, 42, d, 0), 9);
    // Clockwise too.
    expect(insetMeters([...xy].reverse(), d).every(([x, y]) => x > 0 && x < 12 && y > 0 && y < 9)).toBe(true);
  });

  it("is a custom outline whose area is the floor inside the walls (an L-shaped house too), with each side's real length typed", () => {
    const origin = { lat: 39.6841, lng: -75.7512 };
    const rect = startRectangle(origin);
    const m = traceMeasurement(rect, { jobType: 'attic', overhangIn: 12 });
    expect(m.mode).toBe('floor');
    expect(m.shape.kind).toBe('custom');
    expect(m.shape.custom?.closed).toBe(true);
    expect(m.shape.custom?.sides).toEqual([`37' 4"`, `27' 6"`, `37' 4"`, `27' 6"`]);
    const want = (12 - 0.6096) * (9 - 0.6096) * SQFT_PER_M2;
    expect(within(measuredSqft(m)!, want, 0.5)).toBe(true);
    // An L: 12 × 9 m with a 5 × 4 m corner out.
    const ring = fromMeters(
      [
        [0, 0],
        [12, 0],
        [12, 5],
        [7, 5],
        [7, 9],
        [0, 9],
      ],
      origin,
    );
    const lm = traceMeasurement(ring, { jobType: 'attic', overhangIn: 12 });
    const solved = solveShape(lm.shape);
    expect(solved.ok).toBe(true);
    expect(within(measuredSqft(lm)!, atticFloorM2(88, 42, 12 * M_PER_IN, 0) * SQFT_PER_M2, 0.5)).toBe(true);
  });

  it('the Roofline takes the whole roof with the pitch', () => {
    const ring = startRectangle({ lat: 39.6841, lng: -75.7512 });
    const m = traceMeasurement(ring, { jobType: 'attic', overhangIn: 12, mode: 'roofline', pitch: 6 });
    expect(m.mode).toBe('roofline');
    expect(m.pitch).toBe('6/12');
    expect(within(measuredSqft(m)!, 108 * SQFT_PER_M2 * Math.hypot(12, 6) / 12, 0.5)).toBe(true);
    expect(FT_PER_M).toBeGreaterThan(3);
  });
});

// Review (wave 2): opening the outline editor and keeping Google's outline, or only nudging a
// corner, must not move Use's numbers; a trace keeps what it doesn't change (a twin's shared wall, a
// porch's outer sides left out of the wall run), and an addition drawn on purpose counts.
describe('a trace keeps what it does not change', () => {
  const v13 = houses.filter((h) => h.name.startsWith('v1.3/') && h.r.outline.length);
  const numbers = (r: RoofResult, overhangIn: number) => {
    const c = { overhangIn, house: defaultFaces(r, 'house'), wallSetup: { heightFt: 8, stories: 1, rimFloors: 1 } };
    const v = (x: ReturnType<typeof lookupNumber>) => (x.ok ? ('wallRunFt' in x ? x.wallRunFt : x.sqft) : NaN);
    return { attic: v(lookupNumber(r, c, 'attic', 'floor')), deck: v(lookupNumber(r, c, 'attic', 'deck')), walls: v(lookupNumber(r, c, 'walls', 'floor')), rim: v(lookupNumber(r, c, 'rim_joist', 'floor')) };
  };
  const close = (got: Record<string, number>, want: Record<string, number>, pct: number) => Object.keys(want).filter((k) => !within(got[k]!, want[k]!, pct));
  /** The ring with corner i moved `dx`, `dy` meters. */
  const nudge = (ring: readonly LatLng[], i: number, dx: number, dy: number) => {
    const xy = toMeters(ring, ring[0]!);
    xy[i] = [xy[i]![0] + dx, xy[i]![1] + dy];
    return fromMeters(xy, ring[0]!);
  };

  for (const { name, r } of v13) {
    it(`${name}: Google's outline opened and kept as it was gives Use's attic floor, roof deck, wall run and rim joist exactly`, () => {
      const t = withTrace(r, { ring: startRing(r), by: 'Eddie', checked: false });
      expect(close(numbers(t, 12), numbers(r, 12), 0)).toEqual([]);
      expect(t.traced).toEqual({ by: 'Eddie', checked: false });
    });
    it(`${name}: a corner nudged 15 cm keeps them within 2%`, () => {
      const ring = startRing(r);
      const exact = (x: RoofResult) => {
        const f = roofFigures(x, { overhangIn: 12, ...defaultFaces(x, 'house') });
        return { attic: f.floorSqft, deck: f.deckSqft ?? 0, walls: f.wallRunFt ?? 0 };
      };
      for (let i = 0; i < ring.length; i++) {
        const t = withTrace(r, { ring: nudge(ring, i, 0.15, -0.1), by: null, checked: false });
        expect(close(exact(t), exact(r), 2), `corner ${i}`).toEqual([]);
      }
    });
  }

  it("a twin with a side drawn 1 m further out: the shared wall stays a shared wall, and the neighbour's strip stays off", () => {
    const twin = houses.find((h) => h.name === 'v1.3/5-twin.json')!.r;
    const ring = startRing(twin);
    const xy = toMeters(ring, ring[0]!);
    const base = numbers(twin, 12);
    const grownBy = (i: number, d: number) => {
      const a = xy[i]!;
      const b = xy[(i + 1) % xy.length]!;
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const n = [((b[1] - a[1]) / len) * d, (-(b[0] - a[0]) / len) * d];
      return fromMeters(xy.map((p, k) => (k === i || k === (i + 1) % xy.length ? ([p[0] + n[0]!, p[1] + n[1]!] as [number, number]) : p)), ring[0]!);
    };
    let pushed = 0;
    for (let i = 0; i < xy.length; i++) {
      // Outward: the way that makes the outline bigger.
      const grown = [grownBy(i, 1), grownBy(i, -1)].sort((a, b) => ringAreaM2(b) - ringAreaM2(a))[0]!;
      const t = withTrace(twin, { ring: grown, by: null, checked: false });
      if (t.sharedWallM < twin.sharedWallM * 0.9) continue; // the shared wall itself moved
      pushed++;
      const n = numbers(t, 12);
      const side = sideLengthsM(ring)[i]! * FT_PER_M;
      // The wall run grows by the two short sides' metre each (about 6.6 ft), not by the 36 ft shared wall.
      expect(n.walls - base.walls).toBeGreaterThan(4);
      expect(n.walls - base.walls).toBeLessThan(10);
      // The attic floor by about the strip added (its side × 1 m), not the neighbour's strip too.
      expect(n.attic - base.attic).toBeGreaterThan(side * 3.28 * 0.6);
      expect(n.attic - base.attic).toBeLessThan(side * 3.28 * 1.3);
    }
    expect(pushed).toBeGreaterThanOrEqual(2);
  });

  it('an addition Google missed, drawn on the outline, counts in the attic floor (it is not "no roof data" left out)', () => {
    const garage = houses.find((h) => h.name === 'v1.3/9-garage.json')!.r;
    const ring = startRing(garage);
    const xy = toMeters(ring, ring[0]!);
    // The two corners farthest east move 3 m east: an addition along that side.
    const east = xy.map((p, i) => ({ i, x: p[0] })).sort((a, b) => b.x - a.x).slice(0, 2).map((e) => e.i);
    const grown = fromMeters(xy.map((p, i) => (east.includes(i) ? ([p[0] + 3, p[1]] as [number, number]) : p)), ring[0]!);
    const added = (ringAreaM2(grown) - ringAreaM2(ring)) * SQFT_PER_M2;
    const t = withTrace(garage, { ring: grown, by: 'Eddie', checked: false });
    const c = { overhangIn: 12, ...defaultFaces(t, 'house') };
    expect(c.unmatchedOut && t.unmatchedM2 > 5).toBe(false);
    const gain = roofFigures(t, c).floorSqft - roofFigures(garage, { overhangIn: 12, ...defaultFaces(garage, 'house') }).floorSqft;
    expect(gain).toBeGreaterThan(added * 0.8);
    expect(gain).toBeLessThan(added * 1.05);
    const confidence = roofConfidence(t, { confirmed: true, typed: null, overhangIn: 12 });
    expect(confidence?.reasons.map((x) => x.code)).not.toContain('unmatched');
    // At Check because it was traced (its size to check on site), not Low.
    expect(confidence?.level).toBe('check');
    expect(confidence?.reasons.map((x) => x.code)).toContain('traced');
  });
});

// Review (wave 2): Measure starts on the traced outline only when the area counts all of it: with a
// part left out (a garage answered Garage, a porch) or a wall shared with a neighbour, the outline
// inside the walls is not the area's number, so Measure starts as usual.
describe('when Measure starts on the traced outline', () => {
  const cross = houses.find((h) => h.name === 'v1.3/3-cross-gable.json')!.r;
  const twin = houses.find((h) => h.name === 'v1.3/5-twin.json')!.r;
  const nudged = (r: RoofResult) => {
    const ring = startRing(r);
    const xy = toMeters(ring, ring[0]!);
    xy[0] = [xy[0]![0] + 0.5, xy[0]![1]];
    return withTrace(r, { ring: fromMeters(xy, ring[0]!), by: 'Eddie', checked: false });
  };
  it('a whole house traced, or a photo with no roof data: yes', () => {
    const t = nudged(cross);
    expect(traceSeedsMeasure(t, { excluded: [], unmatchedOut: false })).toBe(true);
    const place = { address: '5 No Roof Ln, Newark, DE 19711, USA', point: { lat: 39.6841, lng: -75.7512 }, precision: 'GEOMETRIC_CENTER' };
    const photo = withTrace(photoOnlyResult(place), { ring: startRectangle(place.point), by: 'Eddie', checked: false });
    expect(traceSeedsMeasure(photo, houseFaces(photo, null, {}))).toBe(true);
  });
  it('a face left out (the porch, a garage answered Garage), or a shared wall: no', () => {
    const t = nudged(cross);
    // The cross gable leaves its porch face out to start.
    expect(houseFaces(t, null, {}).excluded.length).toBeGreaterThan(0);
    expect(traceSeedsMeasure(t, houseFaces(t, null, {}))).toBe(false);
    expect(traceSeedsMeasure(nudged(twin), { excluded: [], unmatchedOut: false })).toBe(false);
  });
});

// Review (wave 2, second round): a trace must not take the same part off twice. Google's outline of
// a twin or a row house runs past the party wall onto the neighbour's roof, and the estimator pulls
// that side back in to the wall: the neighbour's strip is already out of the trace, so only what of
// it is still inside comes off, and the side is still the shared wall. A part already left out (a
// porch, a lower roof answered Garage) that the trace leaves out too comes off only for what of it
// is still inside the trace.
describe('a trace does not take the same part off twice', () => {
  const house = (name: string) => houses.find((h) => h.name === name)!.r;
  const numbers = (r: RoofResult) => {
    const c = { overhangIn: 12, house: defaultFaces(r, 'house'), wallSetup: { heightFt: 8, stories: 1, rimFloors: 1 } };
    const v = (x: ReturnType<typeof lookupNumber>) => (x.ok ? ('wallRunFt' in x ? x.wallRunFt : x.sqft) : NaN);
    return { attic: v(lookupNumber(r, c, 'attic', 'floor')), walls: v(lookupNumber(r, c, 'walls', 'floor')), rim: v(lookupNumber(r, c, 'rim_joist', 'floor')) };
  };
  /**
   * Google's outline with its side farthest east (1) or west (-1), the party wall, moved `d` m in:
   * each of its two corners dragged along the front or back wall it ends.
   */
  const pullIn = (r: RoofResult, ways: ReadonlyArray<1 | -1>, d: number) => {
    const ring = startRing(r);
    const xy = toMeters(ring, ring[0]!);
    const out = xy.map(([x, y]) => [x, y] as [number, number]);
    for (const way of ways) {
      const ends = xy.map((p, i) => ({ i, x: p[0] * way })).sort((a, b) => b.x - a.x).slice(0, 2).map((e) => e.i);
      for (const i of ends) {
        const j = [(i + 1) % xy.length, (i - 1 + xy.length) % xy.length].find((k) => !ends.includes(k))!;
        const [[x1, y1], [x2, y2]] = [xy[i]!, xy[j]!];
        const len = Math.hypot(x2 - x1, y2 - y1);
        out[i] = [x1 + ((x2 - x1) * d) / len, y1 + ((y2 - y1) * d) / len];
      }
    }
    return fromMeters(out, ring[0]!);
  };
  const trace = (ring: LatLng[]) => ({ ring, by: 'Eddie', checked: false });

  it("a twin's party-wall side pulled in 0.3 m, 0.6 m (onto the real wall) or 1 m: the neighbour's strip comes off once, and the side stays the shared wall", () => {
    const twin = house('v1.3/5-twin.json');
    const g = numbers(twin);
    const ring = startRing(twin);
    const xy = toMeters(ring, ring[0]!);
    // The party wall is the east side: Google's outline runs this far past it onto the neighbour's roof.
    const sideM = Math.max(...xy.map((p) => p[1])) - Math.min(...xy.map((p) => p[1]));
    const stripM = (ringAreaM2(ring) - twin.footprintM2) / sideM;
    expect(stripM).toBeGreaterThan(0.5);
    expect(stripM).toBeLessThan(0.7);
    for (const d of [0.3, 0.6, 1]) {
      const t = withTrace(twin, trace(pullIn(twin, [1], d)));
      const n = numbers(t);
      // Still the shared wall: not an outside wall in the wall run or the rim joist's band, and no overhang taken off along it.
      expect(t.sharedWallM, `${d} m`).toBeCloseTo(twin.sharedWallM, 6);
      expect(n.walls, `${d} m`).toBeLessThanOrEqual(g.walls + 1);
      expect(n.rim, `${d} m`).toBeLessThanOrEqual(g.rim + 1);
      // The footprint loses only what the trace took off past the strip, never the strip again, and never grows.
      const pastM2 = Math.max(0, d - stripM) * sideM;
      expect(t.footprintM2, `${d} m`).toBeLessThanOrEqual(twin.footprintM2 + 1e-9);
      expect(t.footprintM2, `${d} m`).toBeGreaterThan(twin.footprintM2 - pastM2 - 0.5);
      expect(n.attic, `${d} m`).toBeGreaterThanOrEqual(g.attic - pastM2 * SQFT_PER_M2 - 0.02 * g.attic);
      expect(n.attic, `${d} m`).toBeLessThanOrEqual(g.attic * 1.02);
      if (d <= stripM) expect(within(n.attic, g.attic, 2), `${d} m`).toBe(true);
    }
  });

  it('a row house with one or both party walls pulled in: the footprint never grows as the outline shrinks, and a wall pulled onto the real wall is still shared', () => {
    const row = house('v1.3/8-main-row.json');
    const g = numbers(row);
    for (const ways of [[-1], [1], [1, -1]] as const) {
      let outline = ringAreaM2(startRing(row));
      let footprint = row.footprintM2;
      for (let k = 1; k <= 30; k++) {
        const ring = pullIn(row, ways, k / 10);
        const t = withTrace(row, trace(ring));
        expect(ringAreaM2(ring)).toBeLessThan(outline);
        expect(t.footprintM2, `${ways.join(',')} in ${k / 10} m`).toBeLessThanOrEqual(footprint + 1e-9);
        outline = ringAreaM2(ring);
        footprint = t.footprintM2;
      }
      // Onto the real wall (Google's box: its outline runs about 0.5 to 0.6 m past it on each side).
      const t = withTrace(row, trace(pullIn(row, ways, 0.6)));
      expect(t.sharedWallM, ways.join(',')).toBeCloseTo(row.sharedWallM, 6);
      expect(t.footprintM2, ways.join(',')).toBeCloseTo(row.footprintM2, 1);
      const n = numbers(t);
      expect(within(n.attic, g.attic, 2), ways.join(',')).toBe(true);
      expect(n.walls, ways.join(',')).toBeLessThanOrEqual(g.walls + 1);
      expect(n.rim, ways.join(',')).toBeLessThanOrEqual(g.rim + 1);
    }
  });

  it("the length round loses the neighbour's strip once too: a party wall pulled in no further than the strip keeps Google's wall run and attic floor, and the attic floor never grows as the outline shrinks", () => {
    const exact = (x: RoofResult) => {
      const f = roofFigures(x, { overhangIn: 12, ...defaultFaces(x, 'house') });
      return { attic: f.floorSqft, walls: f.wallRunFt! };
    };
    for (const [name, cuts, pulls] of [
      ['v1.3/5-twin.json', 1, [[1]]],
      ['v1.3/8-main-row.json', 2, [[-1], [1], [1, -1]]],
    ] as const) {
      const r = house(name);
      const g = exact(r);
      const ring = startRing(r);
      const xy = toMeters(ring, ring[0]!);
      // How far Google's outline runs past each party wall: its strip of the neighbour's roof, across the house's depth.
      const depthM = Math.max(...xy.map((p) => p[1])) - Math.min(...xy.map((p) => p[1]));
      const stripM = (ringAreaM2(ring) - r.footprintM2) / (cuts * depthM);
      for (const ways of pulls) {
        let attic = g.attic;
        for (let k = 1; k <= 25; k++) {
          const d = k / 10;
          const t = exact(withTrace(r, trace(pullIn(r, ways, d))));
          const at = `${name} ${ways.join(',')} in ${d} m`;
          // To a hundredth of a square foot: Google's front and back walls are not quite parallel.
          expect(t.attic, at).toBeLessThanOrEqual(attic + 0.01);
          attic = t.attic;
          if (d > stripM) continue;
          expect(t.walls, at).toBeCloseTo(g.walls, 0);
          expect(t.attic, at).toBeCloseTo(g.attic, 0);
        }
      }
    }
  });

  /** The house's attic floor and the Garage area's number with these answers about the roof's parts (as the screen starts them). */
  const areas = (r: RoofResult, saved: Record<string, string> = {}) => {
    const structures = roofStructures(r);
    const roles = structureRoles(r, structures, saved);
    const c = { overhangIn: 12, house: startFaces(r, structures, roles, 'house'), garage: startFaces(r, structures, roles, 'garage') };
    const attic = lookupNumber(r, c, 'attic', 'floor');
    const garage = lookupNumber(r, c, 'garage', 'floor');
    return {
      house: c.house,
      attic: attic.ok && 'sqft' in attic ? attic.sqft : NaN,
      garage: garage.ok && 'sqft' in garage ? garage.sqft : 0,
      excludedSqft: roofFigures(r, { overhangIn: 12, ...c.house }).excludedSqft,
    };
  };
  const insideWalls = (ring: readonly LatLng[]) => atticFloorM2(ringAreaM2(ring), ringPerimeterM(ring), 12 * M_PER_IN, 0) * SQFT_PER_M2;

  it('a porch left out (as it starts) and traced out of the outline too is not taken off again: the attic floor is the floor inside the traced walls', () => {
    for (const [name, drop, porch, saved] of [
      ['v1.3/3-cross-gable.json', [6, 7, 8, 9], 5, {}],
      ['v1.3/7-cape.json', [7, 8, 9], 6, { 'f3-4': 'living' }],
    ] as const) {
      const r = house(name);
      const ring = startRing(r).filter((_, i) => !(drop as readonly number[]).includes(i));
      const t = withTrace(r, trace(ring));
      const a = areas(t, saved);
      expect(a.house.excluded, name).toContain(porch);
      expect(within(a.attic, insideWalls(ring), 1), `${name}: ${a.attic} against ${Math.round(insideWalls(ring))} inside the traced walls`).toBe(true);
      // Nothing of the porch is inside the trace, so nothing comes off for it.
      const porchSqft = r.segments.find((s) => s.n === porch)!.groundM2 * SQFT_PER_M2;
      expect(a.excludedSqft, name).toBeLessThan(porchSqft * 0.05);
    }
  });

  it('a porch half traced out comes off for the half still inside', () => {
    const cross = house('v1.3/3-cross-gable.json');
    const ring = startRing(cross);
    const xy = toMeters(ring, ring[0]!);
    // Corners 7 and 8 are the porch's outer corners; 6 and 9 where it meets the house. Halfway back.
    const half = fromMeters(xy.map((p, i) => (i === 7 || i === 8 ? ([(p[0] + xy[i === 7 ? 6 : 9]![0]) / 2, (p[1] + xy[i === 7 ? 6 : 9]![1]) / 2] as [number, number]) : p)), ring[0]!);
    const a = areas(withTrace(cross, trace(half)));
    const porchSqft = cross.segments.find((s) => s.n === 5)!.groundM2 * SQFT_PER_M2;
    expect(a.house.excluded).toEqual([5]);
    expect(a.excludedSqft).toBeGreaterThan(porchSqft * 0.4);
    expect(a.excludedSqft).toBeLessThan(porchSqft * 0.6);
  });

  it('a lower roof answered Garage and traced out of the outline: the house loses it once, and the Garage area gets only what of it is still inside', () => {
    const cape = house('v1.3/7-cape.json');
    const google = areas(cape, { 'f3-4': 'garage' });
    // Corners 2 to 4 are the lower roof (the garage wing, faces 3 and 4).
    const ring = startRing(cape).filter((_, i) => ![2, 3, 4].includes(i));
    const t = withTrace(cape, trace(ring));
    const garage = areas(t, { 'f3-4': 'garage' });
    const living = areas(t, { 'f3-4': 'living' });
    expect(garage.house.excluded).toEqual(expect.arrayContaining([3, 4, 6]));
    // The wing is already out of the trace: the house is as it is with the wing answered Living space, and about Google's.
    expect(within(garage.attic, living.attic, 1), `${garage.attic} against ${living.attic}`).toBe(true);
    expect(within(garage.attic, google.attic, 3), `${garage.attic} against Google's ${google.attic}`).toBe(true);
    // The Garage area: what of the wing is still inside the trace (a sliver), not Google's garage.
    expect(google.garage).toBeGreaterThan(300);
    expect(garage.garage).toBeLessThanOrEqual(google.garage * 0.05);
  });
});

// Review (wave 2, third round): a trace changes only what it changes. What the trace adds goes with
// the part of the roof it is drawn onto; a face with no shape (a low-detail lookup) is placed by
// Roof Takeoff's box round it, or comes off whole; trimming a face leaves the part with no roof data
// as it was; a part reshaped by the trace takes its new sides with it; a wall pulled in on a twin or
// a row house shortens the party wall; and a party side dragged out is the estimator's outside wall.
describe('a trace changes only what it changes', () => {
  const dir = join(root, 'v1.3');
  const raw = (file: string) => JSON.parse(readFileSync(join(dir, file), 'utf8'));
  const house = (file: string) => read(join(dir, file));
  type XY = [number, number];
  const D = 12 * M_PER_IN;
  const trace = (ring: LatLng[]) => ({ ring, by: 'Eddie', at: '2026-12-01T12:30:00.000Z', checked: false });
  /** Google's outline as tracing starts, in meters, and back. */
  const frame = (r: RoofResult) => {
    const ring = startRing(r);
    return { xy: toMeters(ring, ring[0]!).map(([x, y]) => [x, y] as XY), back: (p: readonly XY[]) => fromMeters(p, ring[0]!), m: (p: readonly LatLng[]) => toMeters(p, ring[0]!) };
  };
  /** A rectangle `h` m out of side i of the outline, between fractions a and b of it (an addition). */
  const bump = (xy: readonly XY[], i: number, a: number, b: number, h: number): XY[] => {
    const p0 = xy[i]!;
    const p1 = xy[(i + 1) % xy.length]!;
    const ccw = xy.reduce((s, p, k) => s + p[0] * xy[(k + 1) % xy.length]![1] - xy[(k + 1) % xy.length]![0] * p[1], 0) > 0;
    const len = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
    const u = [(p1[0] - p0[0]) / len, (p1[1] - p0[1]) / len];
    const out = ccw ? [u[1]!, -u[0]!] : [-u[1]!, u[0]!];
    const at = (f: number, o: number): XY => [p0[0] + (p1[0] - p0[0]) * f + out[0]! * o, p0[1] + (p1[1] - p0[1]) * f + out[1]! * o];
    return [...xy.slice(0, i + 1), at(a, 0), at(a, h), at(b, h), at(b, 0), ...xy.slice(i + 1)];
  };
  /** Corner i moved `d` m towards corner j (back from it for a negative d). */
  const toward = (xy: readonly XY[], i: number, j: number, d: number): XY => {
    const [x1, y1] = xy[i]!;
    const [x2, y2] = xy[j]!;
    const len = Math.hypot(x2 - x1, y2 - y1);
    return [x1 + ((x2 - x1) * d) / len, y1 + ((y2 - y1) * d) / len];
  };
  /** Every place a lookup's number shows, for its trace and the answers about its parts: Use, the dock, the recent row, the lower roof's own number. */
  const numbers = (google: RoofResult, ring: LatLng[] | null, roles: Record<string, string> = {}, excluded?: number[]) => {
    const r = withTrace(google, ring ? trace(ring) : null);
    const structures = roofStructures(r);
    const answered = structureRoles(r, structures, roles);
    const start = startFaces(r, structures, answered, 'house');
    const faces = excluded ? { excluded, unmatchedOut: start.unmatchedOut } : { excluded: [...start.excluded], unmatchedOut: start.unmatchedOut };
    const c = { overhangIn: 12, house: faces, garage: startFaces(r, structures, answered, 'garage'), wallSetup: { heightFt: 8, stories: 1, rimFloors: 1 } };
    const v = (x: ReturnType<typeof lookupNumber>) => (x.ok ? ('wallRunFt' in x ? x.wallRunFt : x.sqft) : NaN);
    return {
      r,
      faces,
      dock: roofFigures(r, { overhangIn: 12, ...faces }).floorSqft,
      attic: v(lookupNumber(r, c, 'attic', 'floor')),
      garage: v(lookupNumber(r, c, 'garage', 'floor')),
      walls: v(lookupNumber(r, c, 'walls', 'floor')),
      rim: v(lookupNumber(r, c, 'rim_joist', 'floor')),
      recent: openingNumbers(google, { overhangIn: 12, roles: answered, faces: excluded ? { house: faces } : {}, wastePct: null, ...(ring ? { trace: trace(ring) } : {}) }).atticFloorSqft!,
      lower: structures.filter((s) => s.kind === 'lower').map((s) => partFloorSqft(r, s, 12)),
    };
  };
  /** The attic floor inside the traced walls with `outM2` of it left out (the contract's formula). */
  const floorOf = (r: RoofResult, outM2: number) => atticFloorM2(r.footprintM2, r.perimeterM, D, outM2, r.sharedWallM) * SQFT_PER_M2;

  it('an addition traced onto the main house counts in the house only: the Garage area and the lower roof answered Garage keep their number', () => {
    const cape = house('7-cape.json');
    const fr = frame(cape);
    // Side 0 is the main roof's front eave (face 5), far from the garage wing (faces 3 and 4): a 2 m deep bay over 30-60% of it.
    const bay = fr.back(bump(fr.xy, 0, 0.3, 0.6, 2));
    const g = numbers(cape, null, { 'f3-4': 'garage' });
    const t = numbers(cape, bay, { 'f3-4': 'garage' });
    const bayFloor = (ringAreaM2(bay) - ringAreaM2(startRing(cape))) * SQFT_PER_M2;
    expect(t.attic - g.attic).toBeGreaterThan(bayFloor * 0.6);
    // The Garage area is the wing's share of the traced floor, as it was; the bay is nowhere near it.
    const wing = cape.segments.filter((s) => s.n === 3 || s.n === 4).reduce((sum, s) => sum + s.groundM2, 0);
    const want = floorOf(t.r, t.r.footprintM2 - wing);
    expect(within(t.garage, want, 2), `Garage ${t.garage} sq ft against ${Math.round(want)} (Google's ${g.garage})`).toBe(true);
    expect(within(t.lower[0]!, g.lower[0]!, 2), `lower roof ${Math.round(t.lower[0]!)} against Google's ${Math.round(g.lower[0]!)}`).toBe(true);
    // Answered Living space instead, the bay is in the house once, with the wing.
    const living = numbers(cape, bay, { 'f3-4': 'living' });
    expect(within(living.attic, floorOf(living.r, cape.segments.find((s) => s.n === 6)!.groundM2), 2)).toBe(true);
  });

  it('the garage wing traced 2 m longer: the Garage area gets the extension, the house neither its floor nor its walls', () => {
    const cape = house('7-cape.json');
    const fr = frame(cape);
    // Corners 3 and 4 are the wing's far end: moved 2 m further out along its sides.
    const T = fr.xy.map((p, i) => (i === 3 ? toward(fr.xy, 3, 2, -2) : i === 4 ? toward(fr.xy, 4, 5, -2) : p));
    const g = numbers(cape, null, { 'f3-4': 'garage' });
    const t = numbers(cape, fr.back(T), { 'f3-4': 'garage' });
    expect(within(t.attic, g.attic, 2), `attic ${t.attic} against Google's ${g.attic}`).toBe(true);
    expect(within(t.walls, g.walls, 2), `walls ${t.walls} ft against Google's ${g.walls}`).toBe(true);
    expect(t.garage - g.garage).toBeGreaterThan(((ringAreaM2(fr.back(T)) - ringAreaM2(startRing(cape))) * SQFT_PER_M2) / 2);
  });

  it('a face with no shape (a low-detail lookup) turned off comes off whole when the trace adds a part elsewhere', () => {
    const low = house('4-low-detail.json');
    expect(low.faces).toEqual([]);
    const fr = frame(low);
    // Side 0 is about 10.2 m long: a 4 m deep addition over 20-80% of it, on the north side.
    const ring = fr.back(bump(fr.xy, 0, 0.2, 0.8, 4));
    // With Roof Takeoff's box round each face, and with none (a lookup saved before it was kept).
    const noBoxes = { ...low, segments: low.segments.map((s) => ({ ...s, box: undefined })) };
    for (const [name, r] of [
      ['boxes', low],
      ['no boxes', noBoxes],
    ] as const) {
      const t = numbers(r, ring, {}, [2]);
      const face2 = r.segments.find((s) => s.n === 2)!.groundM2;
      const want = floorOf(t.r, face2 + t.r.unmatchedM2);
      expect(t.r.unmatchedM2, name).toBeCloseTo(r.unmatchedM2, 1);
      expect(within(t.dock, want, 2), `${name}: dock ${Math.round(t.dock)} against ${Math.round(want)}`).toBe(true);
      expect(within(t.attic, want, 2), `${name}: Use ${t.attic} against ${Math.round(want)}`).toBe(true);
      expect(within(t.recent, want, 2), `${name}: recent row ${Math.round(t.recent)} against ${Math.round(want)}`).toBe(true);
    }
  });

  it('a lookup with no face shapes: an addition on the front leaves the porch and the lower roof to come off whole', () => {
    const shaped = house('7-cape.json');
    const cape = { ...shaped, faces: [] };
    const noBoxes = { ...cape, segments: cape.segments.map((s) => ({ ...s, box: undefined })) };
    const fr = frame(cape);
    const ring = fr.back(bump(fr.xy, 0, 0.2, 0.75, 4));
    for (const [name, r] of [
      ['boxes', cape],
      ['no boxes', noBoxes],
    ] as const) {
      const t = numbers(r, ring);
      expect([...t.faces.excluded].sort(), name).toEqual([3, 4, 6]);
      const left = [3, 4, 6].reduce((s, n) => s + r.segments.find((x) => x.n === n)!.groundM2, 0);
      const want = floorOf(t.r, left);
      expect(within(t.dock, want, 2), `${name}: dock ${Math.round(t.dock)} against ${Math.round(want)}`).toBe(true);
    }
  });

  it('a wall pulled in across a low-detail lookup\'s faces leaves the part with no roof data (left out as it starts) out in full', () => {
    const low = house('4-low-detail.json');
    const fr = frame(low);
    // Corners 9 and 0 (the west side) moved 1 m east: inside both faces' boxes, far from the lobe with no roof data in the east.
    const boxes = raw('4-low-detail.json').segments.flatMap((s: { box: { sw: LatLng; ne: LatLng } }) => fr.m([s.box.sw, s.box.ne]));
    const T = fr.xy.map((p, i) => (i === 9 || i === 0 ? ([p[0] + 1, p[1]] as XY) : p));
    expect(Math.min(...T.map((p) => p[0]))).toBeGreaterThan(Math.min(...boxes.map((p: XY) => p[0])));
    const g = numbers(low, null);
    const t = numbers(low, fr.back(T));
    expect(g.faces.unmatchedOut).toBe(true);
    expect(t.r.unmatchedM2).toBeCloseTo(low.unmatchedM2, 0);
    const want = floorOf(t.r, low.unmatchedM2);
    expect(within(t.attic, want, 2), `Use ${t.attic} against ${Math.round(want)} (Google's ${g.attic})`).toBe(true);
    expect(t.attic).toBeLessThan(g.attic);
  });

  it('the front eave pulled in 1 m on a house whose porch has no roof data: the porch stays out in full', () => {
    const j = raw('3-cross-gable.json');
    // Roof Takeoff sends the porch as part of the outline with no roof data (no face of its own).
    j.segments = j.segments.filter((s: { n: number }) => s.n !== 5);
    j.faces = j.faces.filter((f: { n: number }) => f.n !== 5);
    j.edges = j.edges.filter((e: { faces: number[] }) => !e.faces.includes(5));
    delete j.attic.unmatchedM2;
    j.attic.excluded = [];
    delete j.attic.perimeterByFaceM['5'];
    const cross = compactTakeoff(takeoffSchema.parse(j));
    expect(cross.unmatchedM2).toBeCloseTo(11.89, 1);
    const fr = frame(cross);
    // Side 11 -> 0 is the front eave of face 1 (the main roof): both its corners 1 m in.
    const [a, b] = [fr.xy[11]!, fr.xy[0]!];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n: XY = [(b[1] - a[1]) / len, -(b[0] - a[0]) / len];
    const T = fr.xy.map((p, i) => (i === 11 || i === 0 ? ([p[0] + n[0], p[1] + n[1]] as XY) : p));
    expect(ringAreaM2(fr.back(T))).toBeLessThan(ringAreaM2(fr.back(fr.xy)));
    const g = numbers(cross, null);
    const t = numbers(cross, fr.back(T));
    expect(g.faces.unmatchedOut).toBe(true);
    expect(t.r.unmatchedM2).toBeCloseTo(cross.unmatchedM2, 0);
    const want = floorOf(t.r, cross.unmatchedM2);
    expect(within(t.attic, want, 2), `Use ${t.attic} against ${Math.round(want)} (Google's ${g.attic})`).toBe(true);
  });

  it('a garage traced shorter or longer at its end: its new sides are the garage\'s, so the house walls and rim joist stay as they were', () => {
    const cape = house('7-cape.json');
    const fr = frame(cape);
    const g = numbers(cape, null, { 'f3-4': 'garage' });
    // Corners 3 and 4 are the wing's far end: moved 3 m back along its sides, or 2 m further out.
    for (const d of [3, -2]) {
      const T = fr.xy.map((p, i) => (i === 3 ? toward(fr.xy, 3, 2, d) : i === 4 ? toward(fr.xy, 4, 5, d) : p));
      const t = numbers(cape, fr.back(T), { 'f3-4': 'garage' });
      expect([...t.faces.excluded].sort(), `${d} m`).toEqual([3, 4, 6]);
      expect(within(t.walls, g.walls, 2), `${d} m: walls ${t.walls} ft against Google's ${g.walls}`).toBe(true);
      expect(within(t.rim, g.rim, 2), `${d} m: rim ${t.rim} ft against Google's ${g.rim}`).toBe(true);
    }
  });

  it('the front wall pulled in on a row house or a twin shortens the party walls, and the outside walls keep their length', () => {
    for (const [name, outsideM] of [
      ['8-main-row.json', 0],
      ['5-twin.json', 1],
    ] as const) {
      const r = house(name);
      const fr = frame(r);
      // Corners 0 and 1 are the front wall's: 1 m south (in).
      const T = fr.xy.map((p, i) => (i === 0 || i === 1 ? ([p[0], p[1] - 1] as XY) : p));
      const g = numbers(r, null);
      const t = numbers(r, fr.back(T));
      // Each party wall is 1 m shorter (a row house has two); the twin's outside west wall too.
      const partyWalls = r.sharedWallM > 20 ? 2 : 1;
      expect(t.r.sharedWallM, name).toBeCloseTo(r.sharedWallM - partyWalls, 0);
      const want = g.walls - outsideM * FT_PER_M;
      expect(within(t.walls, want, 2), `${name}: walls ${t.walls} ft against ${want.toFixed(1)} (Google's ${g.walls})`).toBe(true);
      expect(within(t.rim, want, 2), `${name}: rim ${t.rim} ft against ${want.toFixed(1)}`).toBe(true);
    }
  });

  it("a twin's party side dragged 1 m out is the estimator's outside wall: the neighbour's strip inside it is the house", () => {
    const twin = house('5-twin.json');
    const fr = frame(twin);
    // Corners 1 and 2 are the party side (east): each dragged 1 m further out along the front and back walls.
    const ring = fr.back(fr.xy.map((p, i) => (i === 1 ? toward(fr.xy, 1, 0, -1) : i === 2 ? toward(fr.xy, 2, 3, -1) : p)));
    const t = withTrace(twin, trace(ring));
    expect(t.sharedWallM).toBeLessThan(twin.sharedWallM * 0.1);
    // Nothing of the strip comes off (only the little where Google's outline and building differ elsewhere).
    expect(t.footprintM2).toBeGreaterThan(ringAreaM2(ring) - 0.5);
  });

  // Review (wave 2, fourth round): the party side dragged out takes no strip ends off the length round
  // either; a twin or a row house traced shorter front to back keeps its outside walls however far; a
  // party side nudged out by less than SAME_SIDE_M is still the party wall all through; and a
  // low-detail lookup saved before the boxes were kept still leaves the part with no roof data out.
  it("a twin's party side dragged 1 or 2 m out: the length round is the traced outline's, so the wall run and the rim joist are the outline less the overhang", () => {
    const twin = house('5-twin.json');
    const fr = frame(twin);
    for (const out of [1, 2]) {
      // Corners 1 and 2 are the party side (east): dragged `out` m further east.
      const ring = fr.back(fr.xy.map((p, i) => (i === 1 || i === 2 ? ([p[0] + out, p[1]] as XY) : p)));
      const t = numbers(twin, ring);
      expect(t.r.sharedWallM, `${out} m`).toBeLessThan(twin.sharedWallM * 0.1);
      expect(t.r.footprintM2, `${out} m`).toBeGreaterThan(ringAreaM2(ring) - 0.5);
      expect(t.r.perimeterM, `${out} m: ${t.r.perimeterM.toFixed(2)} m round against ${ringPerimeterM(ring).toFixed(2)} m traced`).toBeLessThanOrEqual(ringPerimeterM(ring) + 0.05);
      const want = (ringPerimeterM(ring) - 8 * D) * FT_PER_M;
      expect(within(t.walls, want, 2), `${out} m: walls ${t.walls} ft against ${want.toFixed(1)}`).toBe(true);
      expect(within(t.rim, want, 2), `${out} m: rim ${t.rim} ft against ${want.toFixed(1)}`).toBe(true);
    }
  });

  it('a row house or a twin traced 3 to 5 m shorter front to back: each party wall is that much shorter, and the outside walls keep their length', () => {
    const row = house('8-main-row.json');
    const fr = frame(row);
    const g = numbers(row, null);
    for (const d of [3, 4, 5]) {
      // Corners 0 and 1 are the front wall's: `d` m south (in), a porch roof traced out.
      const t = numbers(row, fr.back(fr.xy.map((p, i) => (i === 0 || i === 1 ? ([p[0], p[1] - d] as XY) : p))));
      expect(t.r.sharedWallM, `row ${d} m`).toBeCloseTo(row.sharedWallM - 2 * d, 0);
      expect(within(t.walls, g.walls, 2), `row ${d} m: walls ${t.walls} ft against Google's ${g.walls}`).toBe(true);
      expect(within(t.rim, g.rim, 2), `row ${d} m: rim ${t.rim} ft against Google's ${g.rim}`).toBe(true);
    }
    // The twin's party side (corners 1 and 2) pulled in to the real wall, and its back wall (corners 2 and 3) `d` m in.
    const twin = house('5-twin.json');
    const ft = frame(twin);
    const gt = numbers(twin, null);
    const stripM = (ringAreaM2(startRing(twin)) - twin.footprintM2) / sideLengthsM(startRing(twin))[1]!;
    for (const d of [3, 4]) {
      const t = numbers(twin, ft.back(ft.xy.map((p, i) => [p[0] - (i === 1 || i === 2 ? stripM : 0), p[1] + (i === 2 || i === 3 ? d : 0)] as XY)));
      expect(t.r.sharedWallM, `twin ${d} m`).toBeCloseTo(twin.sharedWallM - d, 0);
      // Only the outside west wall is shorter.
      const want = gt.walls - d * FT_PER_M;
      expect(within(t.walls, want, 2), `twin ${d} m: walls ${t.walls} ft against ${want.toFixed(1)}`).toBe(true);
    }
  });

  it("a twin's party side nudged 0.3, 0.5 or 0.7 m out is still the party wall: what lies past the cut is the neighbour's, so the numbers are Google's", () => {
    const twin = house('5-twin.json');
    const fr = frame(twin);
    const g = numbers(twin, null);
    for (const out of [0.3, 0.5, 0.7]) {
      const t = numbers(twin, fr.back(fr.xy.map((p, i) => (i === 1 || i === 2 ? ([p[0] + out, p[1]] as XY) : p))));
      expect(t.r.sharedWallM, `${out} m`).toBeCloseTo(twin.sharedWallM, 1);
      expect(within(t.attic, g.attic, 2), `${out} m: Use ${t.attic} against Google's ${g.attic}`).toBe(true);
      expect(within(t.recent, g.recent, 2), `${out} m: recent row ${Math.round(t.recent)} against Google's ${Math.round(g.recent)}`).toBe(true);
      expect(within(t.walls, g.walls, 2), `${out} m: walls ${t.walls} ft against Google's ${g.walls}`).toBe(true);
      expect(within(t.rim, g.rim, 2), `${out} m: rim ${t.rim} ft against Google's ${g.rim}`).toBe(true);
    }
  });

  it('a low-detail lookup saved before the boxes were kept: a wall pulled in across its faces still leaves the part with no roof data out, as with the boxes', () => {
    const low = house('4-low-detail.json');
    // As roof_lookups stored it before: no box round each face (and no face shapes).
    const stored = { ...low, segments: low.segments.map((s) => ({ ...s, box: undefined })) };
    const fr = frame(stored);
    // Corners 9 and 0 (the west side) moved 1 m east, far from the lobe with no roof data in the east.
    const ring = fr.back(fr.xy.map((p, i) => (i === 9 || i === 0 ? ([p[0] + 1, p[1]] as XY) : p)));
    const g = numbers(stored, null);
    const t = numbers(stored, ring);
    expect(g.faces.unmatchedOut).toBe(true);
    // The trim comes off the faces too, not only off the part with no roof data.
    expect(t.r.unmatchedM2).toBeGreaterThan(low.unmatchedM2 * 0.9);
    const want = floorOf(t.r, low.unmatchedM2);
    expect(within(t.attic, want, 2), `Use ${t.attic} against ${Math.round(want)} (Google's ${g.attic})`).toBe(true);
    expect(within(t.recent, want, 2), `recent row ${Math.round(t.recent)} against ${Math.round(want)}`).toBe(true);
    expect(within(t.attic, numbers(low, ring).attic, 2), `Use ${t.attic} against ${numbers(low, ring).attic} with the boxes`).toBe(true);
  });
});

// Review (wave 2, fifth round): a twin's or a row house's lookup without contract 1.3's marks on the
// edges along the outline (a contract 1.2 answer, or one stored by wave 1, which kept no marks) found
// its outer sides from the faces' shapes, which run on to Google's cut (the roof goes on over the
// party wall), so no side was the cut: the shared wall shrank with any move and the party side was
// an outside wall. The edges along Google's outline say it as contract 1.3's marks do.
describe("a twin or a row house without contract 1.3's marks on its edges", () => {
  const dir13 = join(root, 'v1.3');
  type XY = [number, number];
  /** Contract 1.3's answer as wave 1 kept it: no edge marked on the outline, no edge's length along it. */
  const unmarked = (r: RoofResult): RoofResult => ({
    ...r,
    edges: r.edges.map((e) => {
      const kept = { ...e };
      delete kept.onOutline;
      delete kept.outlineM;
      return kept;
    }),
  });
  const variants = (file: string) => [
    { name: `v1.2/${file}`, r: read(join(root, file)), marked: false },
    { name: `v1.3/${file} stored by wave 1`, r: unmarked(read(join(dir13, file))), marked: false },
    { name: `v1.3/${file}`, r: read(join(dir13, file)), marked: true },
  ];
  const D = 12 * M_PER_IN;
  const numbers = (r: RoofResult) => {
    const c = { overhangIn: 12, house: defaultFaces(r, 'house'), wallSetup: { heightFt: 8, stories: 1, rimFloors: 1 } };
    const v = (x: ReturnType<typeof lookupNumber>) => (x.ok ? ('wallRunFt' in x ? x.wallRunFt : x.sqft) : NaN);
    return { attic: v(lookupNumber(r, c, 'attic', 'floor')), walls: v(lookupNumber(r, c, 'walls', 'floor')), rim: v(lookupNumber(r, c, 'rim_joist', 'floor')) };
  };
  const traced = (r: RoofResult, move: (p: XY, i: number) => XY) => {
    const ring = startRing(r);
    const xy = toMeters(ring, ring[0]!).map(([x, y]) => [x, y] as XY);
    return withTrace(r, { ring: fromMeters(xy.map(move), ring[0]!), by: 'Eddie', checked: false });
  };

  for (const { name, r, marked } of variants('5-twin.json')) {
    it(`${name}: the outside wall pulled in, the front wall pulled in and the party side pulled onto the real wall keep the shared wall and the right wall run`, () => {
      expect(r.edges.some((e) => e.onOutline !== undefined)).toBe(marked);
      const g = numbers(r);
      const H = r.sharedWallM;
      // Corners 3 and 0 are the outside west wall: 1 m in (east). The house is 1 m narrower front and back.
      const west = traced(r, (p, i) => (i === 3 || i === 0 ? [p[0] + 1, p[1]] : p));
      expect(west.sharedWallM, 'west wall in').toBeCloseTo(H, 1);
      expect(within(numbers(west).walls, g.walls - 2 * FT_PER_M, 2), `west wall in: walls ${numbers(west).walls} against ${(g.walls - 2 * FT_PER_M).toFixed(1)}`).toBe(true);
      expect(within(numbers(west).attic, g.attic - (H - 2 * D) * SQFT_PER_M2, 2), `west wall in: attic ${numbers(west).attic}`).toBe(true);
      // Corners 0 and 1 are the front wall's: 1 m in (south). The party wall and the west wall are 1 m shorter.
      const front = traced(r, (p, i) => (i === 0 || i === 1 ? [p[0], p[1] - 1] : p));
      expect(front.sharedWallM, 'front wall in').toBeCloseTo(H - 1, 0);
      expect(within(numbers(front).walls, g.walls - FT_PER_M, 2), `front wall in: walls ${numbers(front).walls} against ${(g.walls - FT_PER_M).toFixed(1)}`).toBe(true);
      expect(numbers(front).rim).toBe(numbers(front).walls);
      // Corners 1 and 2 are the party side: pulled in onto the real wall, the strip Google's outline runs past it.
      const stripM = (ringAreaM2(startRing(r)) - r.footprintM2) / sideLengthsM(startRing(r))[1]!;
      const party = traced(r, (p, i) => (i === 1 || i === 2 ? [p[0] - stripM, p[1]] : p));
      expect(party.sharedWallM, 'party side on the wall').toBeCloseTo(H, 1);
      expect(within(numbers(party).attic, g.attic, 2), `party side on the wall: attic ${numbers(party).attic} against Google's ${g.attic}`).toBe(true);
      expect(within(numbers(party).walls, g.walls, 2), `party side on the wall: walls ${numbers(party).walls} against Google's ${g.walls}`).toBe(true);
    });
  }

  for (const { name, r, marked } of variants('8-main-row.json')) {
    it(`${name}: the front wall pulled in 1 or 3 m shortens both party walls, and the outside walls keep their length`, () => {
      expect(r.edges.some((e) => e.onOutline !== undefined)).toBe(marked);
      const g = numbers(r);
      for (const d of [1, 3]) {
        const t = traced(r, (p, i) => (i === 0 || i === 1 ? [p[0], p[1] - d] : p));
        expect(t.sharedWallM, `${d} m`).toBeCloseTo(r.sharedWallM - 2 * d, 0);
        expect(within(numbers(t).walls, g.walls, 2), `${d} m: walls ${numbers(t).walls} against Google's ${g.walls}`).toBe(true);
        expect(numbers(t).rim).toBe(numbers(t).walls);
      }
    });
  }
});

// Review (wave 2, fifth round): a low-detail lookup saved before the face boxes were kept spread
// every trim over its faces and the part with no roof data by their ground, so trimming only the part
// with no roof data (already left out) took 83% of it off the faces: the attic floor fell 2.4-4.9%,
// and 12% with that part traced off whole. Each face's middle places the trim now.
describe('a low-detail lookup saved before the face boxes were kept, trimmed', () => {
  type XY = [number, number];
  const value = (x: ReturnType<typeof lookupNumber>) => (x.ok ? ('wallRunFt' in x ? x.wallRunFt : x.sqft) : NaN);
  const attic = (r: RoofResult, ring: LatLng[], roles: Record<string, string> = {}) => {
    const t = withTrace(r, { ring, by: 'Eddie', checked: false });
    const structures = roofStructures(t);
    return value(lookupNumber(t, { overhangIn: 12, house: startFaces(t, structures, structureRoles(t, structures, roles), 'house') }, 'attic', 'floor'));
  };
  for (const file of ['4-low-detail.json', 'v1.3/4-low-detail.json']) {
    const low = read(join(root, file));
    const stored = { ...low, segments: low.segments.map((s) => ({ ...s, box: undefined })) };
    const ring = startRing(low);
    const xy = toMeters(ring, ring[0]!).map(([x, y]) => [x, y] as XY);
    const n = xy.length;
    /** Side i (corners i and i+1) moved `d` m out (in for a negative d). */
    const moved = (i: number, d: number) => {
      const [p0, p1] = [xy[i]!, xy[(i + 1) % n]!];
      const len = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
      const ccw = xy.reduce((s, p, k) => s + p[0] * xy[(k + 1) % n]![1] - xy[(k + 1) % n]![0] * p[1], 0) > 0;
      const out = ccw ? [(p1[1] - p0[1]) / len, -(p1[0] - p0[0]) / len] : [-(p1[1] - p0[1]) / len, (p1[0] - p0[0]) / len];
      return fromMeters(xy.map((p, k) => (k === i || k === (i + 1) % n ? ([p[0] + out[0]! * d, p[1] + out[1]! * d] as XY) : p)), ring[0]!);
    };
    it(`${file}: the part with no roof data trimmed (its walls pulled in) leaves the attic floor as with the boxes`, () => {
      expect(stored.segments.every((s) => !s.box && s.center)).toBe(true);
      for (const [side, d] of [[2, -0.5], [3, -1], [4, -1], [3, -2], [4, -2]] as const) {
        const t = moved(side, d);
        expect(traceCrosses(t)).toBe(false);
        const want = attic(low, t);
        const got = attic(stored, t);
        expect(Math.abs(got - want), `side ${side} ${d} m: ${got} against ${want} with the boxes`).toBeLessThanOrEqual(Math.max(10, want * 0.01));
      }
    });
    it(`${file}: the part with no roof data traced off whole leaves the attic floor as with the boxes`, () => {
      // The outline cut at the faces' east edge (the part with no roof data is east of it).
      const X = 10.73;
      const cut: XY[] = [];
      for (let i = 0; i < n; i++) {
        const a = xy[i]!;
        const b = xy[(i + 1) % n]!;
        if (a[0] <= X) cut.push(a);
        if (a[0] <= X !== b[0] <= X) cut.push([X, a[1] + ((b[1] - a[1]) * (X - a[0])) / (b[0] - a[0])]);
      }
      const t = fromMeters(cut, ring[0]!);
      const want = attic(low, t);
      expect(Math.abs(attic(stored, t) - want), `${attic(stored, t)} against ${want} with the boxes`).toBeLessThanOrEqual(Math.max(10, want * 0.01));
    });
    it(`${file}: a face's wall pulled in still comes off the faces, as with the boxes`, () => {
      for (const [side, d] of [[0, -1], [8, -1], [9, -1], [0, -0.5], [9, 1]] as const) {
        const t = moved(side, d);
        const want = attic(low, t);
        expect(Math.abs(attic(stored, t) - want) / want, `side ${side} ${d} m: ${attic(stored, t)} against ${want} with the boxes`).toBeLessThanOrEqual(0.02);
      }
    });
  }
});

// Review (wave 2, sixth round): a lookup with no onOutline marks on its edges (every contract 1.2
// answer, and every lookup wave 1 stored) took each face's outer sides from its shape wherever the
// house shares no wall, and a face left out (7 Cape's garage wing answered Garage) lost part of them
// to any small move: a corner moved 10 cm put the walls and the rim joist 17% up. The edges along
// Google's outline say it as contract 1.3's marks do, for every house.
describe("a lookup without contract 1.3's marks on its edges gives the marked lookup's numbers", () => {
  type XY = [number, number];
  const dir13 = join(root, 'v1.3');
  const unmarked = (r: RoofResult): RoofResult => ({
    ...r,
    edges: r.edges.map((e) => {
      const kept = { ...e };
      delete kept.onOutline;
      delete kept.outlineM;
      return kept;
    }),
  });
  const value = (x: ReturnType<typeof lookupNumber>) => (x.ok ? ('wallRunFt' in x ? x.wallRunFt : x.sqft) : null);
  /** Every number a lookup gives, as the app starts its answers (a lower roof answered as it starts: Garage on 7 Cape). */
  const numbers = (google: RoofResult, ring: LatLng[] | null) => {
    const r = withTrace(google, ring ? { ring, by: 'Eddie', checked: false } : null);
    const structures = roofStructures(r);
    const roles = structureRoles(r, structures, {});
    const c = { overhangIn: 12, house: startFaces(r, structures, roles, 'house'), garage: startFaces(r, structures, roles, 'garage'), wallSetup: { heightFt: 8, stories: 1, rimFloors: 1 } };
    return { attic: value(lookupNumber(r, c, 'attic', 'floor')), walls: value(lookupNumber(r, c, 'walls', 'floor')), rim: value(lookupNumber(r, c, 'rim_joist', 'floor')), garage: value(lookupNumber(r, c, 'garage', 'floor')) };
  };
  const pairs = houses
    .filter((h) => h.r.outline.some((o) => o.length >= 3))
    .map((h) => ({ name: h.name, old: unmarked(h.r), marked: read(join(dir13, h.name.replace(/^v1\.3\//, ''))) }));

  it('every fixture has a contract 1.3 answer with its marks to go by (the low-detail one has no edges at all)', () => {
    expect(pairs.length).toBeGreaterThanOrEqual(20);
    for (const { old, marked } of pairs) {
      expect(old.edges.some((e) => e.onOutline !== undefined)).toBe(false);
      expect(marked.edges.every((e) => typeof e.onOutline === 'boolean')).toBe(true);
    }
  });

  for (const { name, old, marked } of pairs) {
    it(`${name} with no marks: Google's outline untouched gives Google's numbers, and a corner moved 10 to 50 cm stays within 2% of the marked lookup`, () => {
      const ring = startRing(old);
      expect(numbers(old, ring)).toEqual(numbers(old, null));
      const xy = toMeters(ring, ring[0]!).map(([x, y]) => [x, y] as XY);
      const n = xy.length;
      const ccw = xy.reduce((s, p, k) => s + p[0] * xy[(k + 1) % n]![1] - xy[(k + 1) % n]![0] * p[1], 0) > 0;
      for (let i = 0; i < n; i++) {
        // Out along the corner's bisector (half way between its two sides' outward directions).
        const [a, p, b] = [xy[(i - 1 + n) % n]!, xy[i]!, xy[(i + 1) % n]!];
        const out = (q0: XY, q1: XY): XY => {
          const len = Math.hypot(q1[0] - q0[0], q1[1] - q0[1]);
          return ccw ? [(q1[1] - q0[1]) / len, -(q1[0] - q0[0]) / len] : [-(q1[1] - q0[1]) / len, (q1[0] - q0[0]) / len];
        };
        const [o1, o2] = [out(a, p), out(p, b)];
        const dir: XY = [(o1[0] + o2[0]) / 2, (o1[1] + o2[1]) / 2];
        const k = Math.hypot(dir[0], dir[1]) || 1;
        for (const d of [0.1, 0.3, 0.5, -0.1, -0.3, -0.5]) {
          const t = fromMeters(xy.map((q, j) => (j === i ? ([q[0] + (dir[0] / k) * d, q[1] + (dir[1] / k) * d] as XY) : q)), ring[0]!);
          if (traceCrosses(t)) continue;
          const got = numbers(old, t);
          const want = numbers(marked, t);
          for (const key of ['attic', 'walls', 'rim', 'garage'] as const) {
            if (want[key] === null) continue;
            expect(got[key] !== null && within(got[key], want[key], 2), `corner ${i} moved ${d} m: ${key} ${got[key]} against ${want[key]} with the marks`).toBe(true);
          }
        }
      }
    });
  }
});

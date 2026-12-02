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
import { roofStructures, startFaces, structureRoles } from './structures';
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

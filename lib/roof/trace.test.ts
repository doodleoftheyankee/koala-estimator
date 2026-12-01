// Tracing the outline on the aerial photo (P2-B): its area and side lengths from the photo's own
// scale (Web Mercator), checked against Roof Takeoff's own outline on its mock houses; the outline
// in place of Google's for the numbers; and the outline as Measure's custom outline.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { solveShape } from '@/lib/measure/geometry';
import { measuredSqft } from '@/lib/measure/measure';
import { atticFloorM2, compactTakeoff, defaultFaces, FT_PER_M, M_PER_IN, mapFrame, roofFigures, SQFT_PER_M2, takeoffSchema, type RoofResult } from './lookup';
import { fromMeters, insetMeters, photoOnly, photoOnlyResult, readTrace, ringAreaM2, ringPerimeterM, sideLengthsM, snapTarget, startRectangle, startRing, traceCrosses, traceMeasurement, traceSizeText, withTrace } from './trace';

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

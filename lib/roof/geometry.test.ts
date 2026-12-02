import { describe, expect, it } from 'vitest';
import { houseShape, outlineAreaM2, outlineIoU, sameHouse, SAME_OUTLINE_IOU } from './geometry';
import { compactTakeoff, takeoffSchema, type LatLng, type RoofResult } from './lookup';
import takeoffJson from './__fixtures__/takeoff.json';
import crossGableJson from './__fixtures__/roof-takeoff/3-cross-gable.json';

// A made-up spot near the e2e stand-in house; shapes are drawn in meters east and north of it.
const ORIGIN: LatLng = { lat: 39.6834, lng: -75.7504 };
const M_PER_DEG = (6_371_008.8 * Math.PI) / 180;
const at = (east: number, north: number): LatLng => ({
  lat: ORIGIN.lat + north / M_PER_DEG,
  lng: ORIGIN.lng + east / (M_PER_DEG * Math.cos((ORIGIN.lat * Math.PI) / 180)),
});
/** A rectangle `w` m wide and `h` m deep with its south-west corner at (x, y). */
const rect = (x: number, y: number, w: number, h: number): LatLng[] => [at(x, y), at(x + w, y), at(x + w, y + h), at(x, y + h)];

const house = (): RoofResult => compactTakeoff(takeoffSchema.parse(takeoffJson));
const crossGable = (): RoofResult => compactTakeoff(takeoffSchema.parse(crossGableJson));
const shifted = (r: RoofResult, east: number, north: number): RoofResult => {
  const move = (p: LatLng) => at((p.lng - ORIGIN.lng) * M_PER_DEG * Math.cos((ORIGIN.lat * Math.PI) / 180) + east, (p.lat - ORIGIN.lat) * M_PER_DEG + north);
  return { ...r, outline: r.outline.map((ring) => ring.map(move)), faces: r.faces.map((f) => ({ ...f, poly: f.poly.map(move) })) };
};

describe('outlineAreaM2: an outline seen from above', () => {
  it('is the area of a rectangle, to well under 1%', () => {
    expect(outlineAreaM2([rect(0, 0, 12, 9)])).toBeCloseTo(108, 0);
  });
  it('leaves out a ring inside another (a courtyard), and adds separate buildings', () => {
    expect(outlineAreaM2([rect(0, 0, 20, 20), rect(5, 5, 10, 10)])).toBeCloseTo(300, 0);
    expect(outlineAreaM2([rect(0, 0, 10, 10), rect(30, 0, 6, 6)])).toBeCloseTo(136, 0);
  });
  it('is 0 for nothing, or a ring of fewer than three points', () => {
    expect(outlineAreaM2([])).toBe(0);
    expect(outlineAreaM2([[at(0, 0), at(5, 5)]])).toBe(0);
  });
});

describe('outlineIoU: how much two outlines overlap (intersection over union)', () => {
  it('is 1 for the same outline, whichever way round its points go', () => {
    const r = rect(0, 0, 14, 10);
    expect(outlineIoU([r], [r])).toBeCloseTo(1, 6);
    expect(outlineIoU([r], [[...r].reverse()])).toBeCloseTo(1, 6);
  });
  it('is 90/110 for a 10 m square moved 1 m east', () => {
    expect(outlineIoU([rect(0, 0, 10, 10)], [rect(1, 0, 10, 10)])).toBeCloseTo(90 / 110, 2);
  });
  it('is 0.95 for an outline 5% smaller inside the other', () => {
    expect(outlineIoU([rect(0, 0, 10, 10)], [rect(0, 0, 10, 9.5)])).toBeCloseTo(0.95, 2);
  });
  it('is 0 for outlines that do not touch, and when either is empty', () => {
    expect(outlineIoU([rect(0, 0, 10, 10)], [rect(15, 0, 10, 10)])).toBe(0);
    expect(outlineIoU([], [rect(0, 0, 10, 10)])).toBe(0);
    expect(outlineIoU([rect(0, 0, 10, 10)], [])).toBe(0);
  });
  it('works for an L-shaped house, and counts a detached garage on one side only against it', () => {
    const l = [at(0, 0), at(16, 0), at(16, 6), at(6, 6), at(6, 14), at(0, 14)];
    expect(outlineIoU([l], [l])).toBeCloseTo(1, 6);
    const lArea = outlineAreaM2([l]);
    expect(lArea).toBeCloseTo(16 * 6 + 6 * 8, 0);
    // The same house with its detached garage (6 x 6) found too.
    expect(outlineIoU([l], [l, rect(20, 0, 6, 6)])).toBeCloseTo(lArea / (lArea + 36), 2);
  });
  it('is symmetric', () => {
    const a = [rect(0, 0, 10, 10)];
    const b = [rect(2, 3, 9, 12)];
    expect(outlineIoU(a, b)).toBeCloseTo(outlineIoU(b, a), 9);
  });
});

describe('sameHouse: a New lookup found the house the estimator already checked', () => {
  it(`is the same house when the outlines overlap by ${SAME_OUTLINE_IOU * 100}% or more`, () => {
    expect(SAME_OUTLINE_IOU).toBe(0.9);
    const r = house();
    expect(r.outline.length).toBeGreaterThan(0);
    expect(sameHouse(r, r)).toBe(true);
    // A new photo or a new outline trace moves it a little: still the house.
    expect(sameHouse(r, shifted(r, 0.3, -0.2))).toBe(true);
  });
  it('is not the same house when the outline moved a few meters, or for another house', () => {
    const r = house();
    expect(sameHouse(r, shifted(r, 4, 0))).toBe(false);
    expect(sameHouse(r, crossGable())).toBe(false);
  });
  it("uses the faces' shapes when a lookup has no outline, and is never the same house with nothing to compare", () => {
    const r = house();
    const noOutline = { ...r, outline: [] };
    expect(houseShape(noOutline)).toEqual(r.faces.map((f) => f.poly));
    expect(sameHouse(noOutline, { ...shifted(r, 0.2, 0), outline: [] })).toBe(true);
    expect(sameHouse(noOutline, { ...shifted(r, 5, 0), outline: [] })).toBe(false);
    const nothing = { ...r, outline: [], faces: [] };
    expect(sameHouse(nothing, nothing)).toBe(false);
  });
});

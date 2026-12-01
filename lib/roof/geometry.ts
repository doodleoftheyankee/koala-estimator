// Outlines compared as shapes seen from above: whether a New lookup found the house the estimator
// already checked ("Right house"), so the check carries over instead of being asked again (P1-A).
// Shapes are rings of points (a lookup's outline, or its faces' shapes when it has no outline),
// filled by the even-odd rule: a ring inside another is a hole (a courtyard), separate rings are
// separate buildings. Pure (no network, no DOM).
import type { LatLng, RoofResult } from './lookup';

/** Two outlines that overlap by this much (intersection over union) are the same house. */
export const SAME_OUTLINE_IOU = 0.9;

const R = 6_371_008.8;
const RAD = Math.PI / 180;
/** Rows the shapes are cut into to measure them: a 20 m house in 5 cm strips. */
const ROWS = 400;

type XY = { x: number; y: number };
type Span = [number, number];

/** Points as meters east and north of `origin` (equirectangular: good to centimeters across a house). */
function toLocal(rings: readonly (readonly LatLng[])[], origin: LatLng): XY[][] {
  const kx = R * RAD * Math.cos(origin.lat * RAD);
  const ky = R * RAD;
  return rings.filter((ring) => ring.length >= 3).map((ring) => ring.map((p) => ({ x: (p.lng - origin.lng) * kx, y: (p.lat - origin.lat) * ky })));
}

/** Where the line at height `y` is inside the rings (even-odd), as sorted spans that don't overlap. */
function rowSpans(rings: readonly XY[][], y: number): Span[] {
  const xs: number[] = [];
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[j]!;
      const b = ring[i]!;
      if (a.y <= y !== b.y <= y) xs.push(a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y));
    }
  }
  xs.sort((p, q) => p - q);
  const spans: Span[] = [];
  for (let k = 0; k + 1 < xs.length; k += 2) if (xs[k + 1]! > xs[k]!) spans.push([xs[k]!, xs[k + 1]!]);
  return spans;
}

const length = (spans: readonly Span[]) => spans.reduce((sum, [a, b]) => sum + (b - a), 0);

/** How much of two sets of spans (each sorted, not overlapping) lies in both. */
function shared(a: readonly Span[], b: readonly Span[]): number {
  let sum = 0;
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const lo = Math.max(a[i]![0], b[j]![0]);
    const hi = Math.min(a[i]![1], b[j]![1]);
    if (hi > lo) sum += hi - lo;
    if (a[i]![1] < b[j]![1]) i++;
    else j++;
  }
  return sum;
}

/** The first point of the first ring, as the origin both shapes are measured from. */
function originOf(...shapes: (readonly (readonly LatLng[])[])[]): LatLng | null {
  for (const s of shapes) for (const ring of s) if (ring.length >= 3) return ring[0]!;
  return null;
}

/**
 * The areas of two shapes and of what they share, in m², measured together row by row (exact
 * across each row, rows a few centimeters apart).
 */
function measure(a: readonly (readonly LatLng[])[], b: readonly (readonly LatLng[])[]): { a: number; b: number; both: number } {
  const origin = originOf(a, b);
  if (!origin) return { a: 0, b: 0, both: 0 };
  const la = toLocal(a, origin);
  const lb = toLocal(b, origin);
  const ys = [...la, ...lb].flat().map((p) => p.y);
  if (!ys.length) return { a: 0, b: 0, both: 0 };
  const min = Math.min(...ys);
  const max = Math.max(...ys);
  const dy = (max - min) / ROWS;
  if (!(dy > 0)) return { a: 0, b: 0, both: 0 };
  let sa = 0;
  let sb = 0;
  let both = 0;
  for (let r = 0; r < ROWS; r++) {
    const y = min + (r + 0.5) * dy;
    const pa = la.length ? rowSpans(la, y) : [];
    const pb = lb.length ? rowSpans(lb, y) : [];
    sa += length(pa);
    sb += length(pb);
    both += shared(pa, pb);
  }
  return { a: sa * dy, b: sb * dy, both: both * dy };
}

/** The area of an outline seen from above, in m² (holes left out, separate buildings added). */
export function outlineAreaM2(rings: readonly (readonly LatLng[])[]): number {
  return measure(rings, []).a;
}

/**
 * How much two outlines overlap: the area they share over the area either covers (intersection
 * over union), from 0 (they don't touch, or either is empty) to 1 (the same shape).
 */
export function outlineIoU(a: readonly (readonly LatLng[])[], b: readonly (readonly LatLng[])[]): number {
  const m = measure(a, b);
  const union = m.a + m.b - m.both;
  return union > 0 && m.a > 0 && m.b > 0 ? Math.min(1, m.both / union) : 0;
}

/**
 * How much of the smaller of two outlines lies inside the other (the area they share over the
 * smaller one's area), from 0 to 1: a shed inside a bigger outline is 1, though their IoU is small.
 */
export function outlineInside(a: readonly (readonly LatLng[])[], b: readonly (readonly LatLng[])[]): number {
  const m = measure(a, b);
  const small = Math.min(m.a, m.b);
  return small > 0 ? Math.min(1, m.both / small) : 0;
}

/** A lookup's house seen from above: its outline, or its faces' shapes when it has no outline. */
export function houseShape(r: Pick<RoofResult, 'outline' | 'faces'>): LatLng[][] {
  return r.outline.length ? r.outline : r.faces.map((f) => f.poly);
}

/**
 * Whether two lookups found the same house: their outlines overlap by SAME_OUTLINE_IOU or more. A
 * lookup with nothing to compare (no outline, no face shapes) is never the same house.
 */
export function sameHouse(a: Pick<RoofResult, 'outline' | 'faces'>, b: Pick<RoofResult, 'outline' | 'faces'>): boolean {
  return outlineIoU(houseShape(a), houseShape(b)) >= SAME_OUTLINE_IOU;
}

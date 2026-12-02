// Drawing a custom outline on Measure's tap grid (app/field/measure/ShapeEditor.tsx): what a finger
// is on (a corner or a side), moving, adding and deleting corners, and whether the sides drawn so
// far cross. Points are in feet on a 2 ft grid, y up. Pure.
import { selfIntersects, type CustomShape, type Point } from './geometry';

/** One grid square is this many feet. */
export const SKETCH_FT = 2;
/** Squares across the grid (a 48 ft sketch area). */
export const SKETCH_SQUARES = 24;

const same = (a: Point, b: Point) => a[0] === b[0] && a[1] === b[1];
const cross = (o: Point, a: Point, b: Point) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
const EPS = 1e-9;
/** Strictly on opposite sides (touching at an end is not a crossing). */
const opposite = (p: number, q: number) => (p > EPS && q < -EPS) || (p < -EPS && q > EPS);

function segmentsCross(a: Point, b: Point, c: Point, d: Point): boolean {
  return opposite(cross(c, d, a), cross(c, d, b)) && opposite(cross(a, b, c), cross(a, b, d));
}

/**
 * Whether the outline's sides cross. Open (still being drawn): only the sides drawn so far, so the
 * warning shows the moment a corner makes a side cross an earlier one. Closed: every side,
 * including the closing one (the same test the solver refuses a crossed outline with).
 */
export function outlineCrosses(points: readonly Point[], closed: boolean): boolean {
  if (closed) return points.length >= 4 && selfIntersects([...points]);
  for (let i = 0; i + 1 < points.length; i++) {
    for (let j = i + 2; j + 1 < points.length; j++) {
      if (segmentsCross(points[i]!, points[i + 1]!, points[j]!, points[j + 1]!)) return true;
    }
  }
  return false;
}

export type SketchHit = { kind: 'corner'; index: number } | { kind: 'edge'; index: number; at: Point };

/**
 * What a finger at `p` is on, within `radius` feet: the nearest corner, else the nearest side
 * (side i runs from corner i to corner i + 1; the closing side only once the outline is closed),
 * with the spot on it nearest the finger. Null when nothing is that close.
 */
export function sketchHit(points: readonly Point[], closed: boolean, p: Point, radius: number): SketchHit | null {
  let best: SketchHit | null = null;
  let bestD = radius;
  points.forEach((q, index) => {
    const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (d <= bestD) {
      bestD = d;
      best = { kind: 'corner', index };
    }
  });
  if (best) return best;
  const sides = closed ? points.length : points.length - 1;
  bestD = radius;
  for (let index = 0; index < sides && points.length >= 2; index++) {
    const a = points[index]!;
    const b = points[(index + 1) % points.length]!;
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len2 = dx * dx + dy * dy;
    if (!len2) continue;
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
    const at: Point = [a[0] + t * dx, a[1] + t * dy];
    const d = Math.hypot(at[0] - p[0], at[1] - p[1]);
    if (d <= bestD) {
      bestD = d;
      best = { kind: 'edge', index, at };
    }
  }
  return best;
}

/** The nearest grid corner to a point, kept inside the grid. */
export function snapPoint(p: Point): Point {
  const max = SKETCH_SQUARES;
  const snap = (v: number) => Math.min(Math.max(Math.round(v / SKETCH_FT), 0), max) * SKETCH_FT;
  return [snap(p[0]), snap(p[1])];
}

/**
 * Corner `i` moved to `to`. The typed side lengths stay (the sketch only sets directions). The very
 * same shape when `to` is where a corner already is: two corners on one spot make a side with no length.
 */
export function moveCorner(c: CustomShape, i: number, to: Point): CustomShape {
  if (c.points.some((q, j) => j !== i && same(q, to)) || same(c.points[i]!, to)) return c;
  return { ...c, points: c.points.map((q, j) => (j === i ? to : q)) };
}

/**
 * A corner added on side `edge` (between corner `edge` and the next) at `at`. The side it splits is
 * blank again (each part takes its length from the sketch until one is typed). The very same shape
 * when a corner is already there.
 */
export function addCorner(c: CustomShape, edge: number, at: Point): CustomShape {
  if (c.points.some((q) => same(q, at))) return c;
  const points = [...c.points.slice(0, edge + 1), at, ...c.points.slice(edge + 1)];
  const sides = c.sides.length ? [...c.sides.slice(0, edge), '', '', ...c.sides.slice(edge + 1)] : c.sides;
  return { ...c, points, sides };
}

/**
 * Corner `i` deleted. The two sides that met at it become one blank side. A closed outline left
 * with fewer than 3 corners opens again, so drawing carries on.
 */
export function removeCorner(c: CustomShape, i: number): CustomShape {
  const n = c.points.length;
  const points = c.points.filter((_, j) => j !== i);
  const closed = c.closed && points.length >= 3;
  if (!c.sides.length) return { ...c, points, closed };
  // Side j runs from corner j to j + 1. Sides i - 1 and i (wrapping: deleting the first corner
  // joins the closing side and side 0) become one blank side, where side i - 1 was.
  const before = (i - 1 + n) % n;
  const sides = c.sides.flatMap((s, j) => (j === i ? [] : j === before ? [''] : [s]));
  return { ...c, points, closed, sides: sides.slice(0, points.length) };
}

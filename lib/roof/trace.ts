// An outline traced or corrected on the aerial photo (P2-B): when Google is wrong (trees over the
// roof, a new addition, a missing garage, no roof data at all), the estimator drags the outline's
// corners on the photo, taps a side to add a corner and holds a corner to take it away. Its area and
// side lengths come from the photo's own scale (Web Mercator, as Google's map photos are drawn: the
// same projection lib/roof/lookup uses to place the lines), so they are live while it is moved.
//
// The traced outline replaces Google's for the numbers (withTrace): its area is the footprint, its
// length round the outline the perimeter, so the attic floor is the contract's formula on it, and
// Google's faces still give the pitch and the roof deck. It is marked as traced, by whom, in the
// area's source (lib/roof/sources) and lowers the confidence until it is checked on site. It also
// goes into Measure as a custom outline (traceMeasurement), so cutouts and the pitch modes work on
// it. With no roof data the photo at the place Google found (or the phone's spot) is all there is:
// photoOnlyResult stands in for a lookup, and the trace is the whole house. Pure.
import { z } from 'zod';
import type { Measurement } from '@/lib/measure/measure';
import { newMeasurement } from '@/lib/measure/measure';
import { formatFeet } from '@/lib/measure/units';
import { EDGE_TYPES, FT_PER_M, M_PER_IN, project, RESULT_FORMAT, SQFT_PER_M2, type Box, type FoundPlace, type LatLng, type RoofResult } from './lookup';

const R = 6_371_008.8;
const RAD = Math.PI / 180;

/** Corners an outline may have (a house outline needs far fewer; Measure's custom outline holds 40). */
export const MAX_TRACE_CORNERS = 40;
/** A new outline on a photo with no roof drawn: about a small house, 12 m by 9 m (39 by 30 ft). */
export const START_SIZE_M = { w: 12, h: 9 } as const;
/** Corners on Google's outline closer than this to a straight line are dropped when tracing starts (m). */
export const SIMPLIFY_M = 0.35;

const finite = z.number().finite();
const latLng = z.object({ lat: finite.min(-90).max(90), lng: finite.min(-180).max(180) });

/** The traced outline as the house keeps it (lib/roof/choices, saved with the lookup). */
export const tracedOutlineSchema = z.object({
  /** The corners, in order (to the drip edge, as Google's outline is). */
  ring: z.array(latLng).min(3).max(MAX_TRACE_CORNERS),
  /** Who traced it (first name), or null. */
  by: z.string().trim().max(80).nullable(),
  /** When (ISO). */
  at: z.iso.datetime(),
  /** Checked on site (the size measured or seen): no longer lowers the confidence. */
  checked: z.boolean().default(false),
});
export type TracedOutline = z.infer<typeof tracedOutlineSchema>;

/** A traced outline this app can use, or null. */
export function readTrace(v: unknown): TracedOutline | null {
  const r = tracedOutlineSchema.safeParse(v);
  return r.success ? r.data : null;
}

// ---------------------------------------------------------------------------------------------
// Sizes from the photo's scale
// ---------------------------------------------------------------------------------------------

/** Points in meters on a plane through `origin` (x east, y north), from the Web Mercator scale there. */
export function toMeters(ring: readonly LatLng[], origin: LatLng = ring[0]!): Array<[number, number]> {
  // Web Mercator: a world pixel at zoom 0 is this many meters on the ground at the origin's latitude.
  const k = (2 * Math.PI * R * Math.cos(origin.lat * RAD)) / 256;
  const o = project(origin, 0);
  return ring.map((p) => {
    const q = project(p, 0);
    return [(q.x - o.x) * k, -(q.y - o.y) * k];
  });
}

/** Points in meters (as toMeters) back to the map. */
export function fromMeters(xy: ReadonlyArray<readonly [number, number]>, origin: LatLng): LatLng[] {
  const k = (2 * Math.PI * R * Math.cos(origin.lat * RAD)) / 256;
  const o = project(origin, 0);
  const size = 256;
  return xy.map(([x, y]) => {
    const wx = o.x + x / k;
    const wy = o.y - y / k;
    const n = Math.PI - (2 * Math.PI * wy) / size;
    return { lat: (180 / Math.PI) * Math.atan(Math.sinh(n)), lng: (wx / size) * 360 - 180 };
  });
}

const signedArea = (xy: ReadonlyArray<readonly [number, number]>) => {
  let s = 0;
  for (let i = 0; i < xy.length; i++) {
    const [x1, y1] = xy[i]!;
    const [x2, y2] = xy[(i + 1) % xy.length]!;
    s += x1 * y2 - x2 * y1;
  }
  return s / 2;
};

/** The outline's area seen from above (m²). */
export function ringAreaM2(ring: readonly LatLng[]): number {
  return ring.length < 3 ? 0 : Math.abs(signedArea(toMeters(ring)));
}

/** Each side's length (m): side i runs from corner i to the next. */
export function sideLengthsM(ring: readonly LatLng[]): number[] {
  const xy = toMeters(ring);
  return xy.map(([x1, y1], i) => {
    const [x2, y2] = xy[(i + 1) % xy.length]!;
    return Math.hypot(x2 - x1, y2 - y1);
  });
}

/** The length round the outline (m). */
export const ringPerimeterM = (ring: readonly LatLng[]) => (ring.length < 2 ? 0 : sideLengthsM(ring).reduce((a, b) => a + b, 0));

/** "1,520 sq ft · 162 ft around": the traced outline's size, to the drip edge. */
export function traceSizeText(ring: readonly LatLng[]): string {
  const sqft = Math.round((ringAreaM2(ring) * SQFT_PER_M2) / 10) * 10;
  const ft = Math.round(ringPerimeterM(ring) * FT_PER_M);
  return `${sqft.toLocaleString('en-US')} sq ft · ${ft.toLocaleString('en-US')} ft around`;
}

/** Whether two sides that don't share a corner cross (an outline drawn as a bow tie has no area). */
export function traceCrosses(ring: readonly LatLng[]): boolean {
  const xy = toMeters(ring);
  const n = xy.length;
  const cross = (o: readonly number[], a: readonly number[], b: readonly number[]) => (a[0]! - o[0]!) * (b[1]! - o[1]!) - (a[1]! - o[1]!) * (b[0]! - o[0]!);
  const eps = 1e-9;
  const opp = (p: number, q: number) => (p > eps && q < -eps) || (p < -eps && q > eps);
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (j === i || (j + 1) % n === i || (i + 1) % n === j) continue;
      const a = xy[i]!;
      const b = xy[(i + 1) % n]!;
      const c = xy[j]!;
      const d = xy[(j + 1) % n]!;
      if (opp(cross(c, d, a), cross(c, d, b)) && opp(cross(a, b, c), cross(a, b, d))) return true;
    }
  }
  return false;
}

// ---------------------------------------------------------------------------------------------
// Where a trace starts
// ---------------------------------------------------------------------------------------------

/** Douglas-Peucker on meters: corners closer than `tol` to the line through their neighbours go. */
function simplify(xy: Array<[number, number]>, tol: number): Array<[number, number]> {
  if (xy.length <= 4) return xy;
  const keep = new Array<boolean>(xy.length).fill(false);
  // Split the closed ring at its two farthest corners, then simplify each half.
  let far = 1;
  for (let i = 1; i < xy.length; i++) if (Math.hypot(xy[i]![0] - xy[0]![0], xy[i]![1] - xy[0]![1]) > Math.hypot(xy[far]![0] - xy[0]![0], xy[far]![1] - xy[0]![1])) far = i;
  const run = (a: number, b: number) => {
    const [x1, y1] = xy[a]!;
    const [x2, y2] = xy[b % xy.length]!;
    let worst = -1;
    let at = -1;
    for (let i = a + 1; i < b; i++) {
      const [x, y] = xy[i]!;
      const len = Math.hypot(x2 - x1, y2 - y1) || 1;
      const d = Math.abs((x2 - x1) * (y1 - y) - (x1 - x) * (y2 - y1)) / len;
      if (d > worst) {
        worst = d;
        at = i;
      }
    }
    if (worst > tol && at > 0) {
      keep[at] = true;
      run(a, at);
      run(at, b);
    }
  };
  keep[0] = true;
  keep[far] = true;
  run(0, far);
  run(far, xy.length);
  return xy.filter((_, i) => keep[i]);
}

/** A rectangle of START_SIZE_M around a point, for a photo with no outline on it. */
export function startRectangle(center: LatLng): LatLng[] {
  const { w, h } = START_SIZE_M;
  return fromMeters(
    [
      [-w / 2, h / 2],
      [w / 2, h / 2],
      [w / 2, -h / 2],
      [-w / 2, -h / 2],
    ],
    center,
  );
}

/**
 * Where tracing starts: the outline already traced, else Google's outline (its biggest ring, with
 * the corners on a straight run taken out so there are few to drag), else a rectangle at the house's
 * middle.
 */
export function startRing(r: Pick<RoofResult, 'outline' | 'center'>, traced: TracedOutline | null = null): LatLng[] {
  if (traced) return traced.ring.map((p) => ({ ...p }));
  const ring = [...r.outline].sort((a, b) => ringAreaM2(b) - ringAreaM2(a))[0];
  if (!ring || ring.length < 3) return startRectangle(r.center);
  const open = ring.length > 3 && ring[0]!.lat === ring.at(-1)!.lat && ring[0]!.lng === ring.at(-1)!.lng ? ring.slice(0, -1) : ring;
  const origin = open[0]!;
  const xy = simplify(toMeters(open, origin), SIMPLIFY_M).slice(0, MAX_TRACE_CORNERS);
  return xy.length >= 3 ? fromMeters(xy, origin) : startRectangle(r.center);
}

/** The corner of `targets` nearest `p` within `radius` (any units both are in), or null: what a dragged corner snaps to. */
export function snapTarget<T extends { x: number; y: number }>(p: { x: number; y: number }, targets: readonly T[], radius: number): T | null {
  let best: T | null = null;
  let bestD = radius;
  for (const t of targets) {
    const d = Math.hypot(t.x - p.x, t.y - p.y);
    if (d <= bestD) {
      bestD = d;
      best = t;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------------------------
// The numbers from it
// ---------------------------------------------------------------------------------------------

function boxOf(ring: readonly LatLng[]): Box {
  const lats = ring.map((p) => p.lat);
  const lngs = ring.map((p) => p.lng);
  return { sw: { lat: Math.min(...lats), lng: Math.min(...lngs) }, ne: { lat: Math.max(...lats), lng: Math.max(...lngs) } };
}

/**
 * The lookup with the traced outline in place of Google's: the footprint is its area, the perimeter
 * its length round (no shared wall, no outline per face), the outline drawn is it, and the part of
 * it Google has no roof faces over is the outline with no roof data (an addition Google's faces
 * don't cover). Google's faces, pitch and photo stay. The contract's formula then gives the attic
 * floor from the traced outline.
 */
export function withTrace(r: RoofResult, traced: Pick<TracedOutline, 'ring' | 'by' | 'checked'> | null): RoofResult {
  if (!traced || traced.ring.length < 3) return r;
  const A = ringAreaM2(traced.ring);
  const P = ringPerimeterM(traced.ring);
  const ground = r.segments.reduce((sum, s) => sum + s.groundM2, 0);
  const box = boxOf([...traced.ring, ...(r.box ? [r.box.sw, r.box.ne] : [])]);
  return {
    ...r,
    footprintM2: A,
    perimeterM: P,
    perimeterSource: 'outline',
    sharedWallM: 0,
    perimeterByFaceM: {},
    unmatchedM2: Math.max(0, A - ground),
    outline: [traced.ring.map((p) => ({ ...p }))],
    box,
    traced: { by: traced.by, checked: traced.checked },
  };
}

/**
 * A stand-in lookup for a house Google has no roof data for: the photo at the place Google found (or
 * the phone's spot) and nothing measured. Tracing the outline on it gives the numbers.
 */
export function photoOnlyResult(place: Pick<FoundPlace, 'address' | 'point' | 'precision'>): RoofResult {
  const ring = startRectangle(place.point);
  return {
    format: RESULT_FORMAT,
    address: place.address,
    point: { ...place.point },
    precision: place.precision,
    center: { ...place.point },
    box: boxOf(ring),
    quality: null,
    imagery: null,
    footprintM2: 0,
    perimeterM: 0,
    perimeterSource: 'none',
    sharedWallM: 0,
    unmatchedM2: 0,
    perimeterByFaceM: {},
    roofM2: 0,
    segments: [],
    defaultExcluded: [],
    outline: [],
    faces: [],
    edges: [],
    edgeTotalsM: Object.fromEntries(EDGE_TYPES.map((t) => [t, 0])) as RoofResult['edgeTotalsM'],
    warnings: [],
    takeoff: { overhangM: 0, floorM2: 0, wallRunM: 0, deckM2: null },
  };
}

/** Whether a lookup is the stand-in for a house with no roof data (nothing measured, only the photo). */
export const photoOnly = (r: Pick<RoofResult, 'segments' | 'perimeterSource' | 'footprintM2'>) => r.segments.length === 0 && r.perimeterSource === 'none' && r.footprintM2 === 0;

// ---------------------------------------------------------------------------------------------
// Into Measure
// ---------------------------------------------------------------------------------------------

/**
 * The outline moved in by the overhang on every side (each side's line moved in, corners where the
 * moved lines meet): the outline inside the walls. Meters, as toMeters.
 */
export function insetMeters(xy: ReadonlyArray<readonly [number, number]>, d: number): Array<[number, number]> {
  const n = xy.length;
  if (n < 3 || !(d > 0)) return xy.map(([x, y]) => [x, y]);
  // Inward is to the left of each side for a counter-clockwise outline.
  const ccw = signedArea(xy) > 0;
  const side = (i: number) => {
    const [x1, y1] = xy[i]!;
    const [x2, y2] = xy[(i + 1) % n]!;
    const len = Math.hypot(x2 - x1, y2 - y1) || 1;
    const nx = (ccw ? -(y2 - y1) : y2 - y1) / len;
    const ny = (ccw ? x2 - x1 : -(x2 - x1)) / len;
    return { p: [x1 + nx * d, y1 + ny * d] as const, v: [x2 - x1, y2 - y1] as const, nx, ny };
  };
  const out: Array<[number, number]> = [];
  for (let i = 0; i < n; i++) {
    const a = side((i - 1 + n) % n);
    const b = side(i);
    const den = a.v[0] * b.v[1] - a.v[1] * b.v[0];
    if (Math.abs(den) < 1e-9) {
      out.push([xy[i]![0] + b.nx * d, xy[i]![1] + b.ny * d]);
      continue;
    }
    const t = ((b.p[0] - a.p[0]) * b.v[1] - (b.p[1] - a.p[1]) * b.v[0]) / den;
    out.push([a.p[0] + t * a.v[0], a.p[1] + t * a.v[1]]);
  }
  return out;
}

/** Measure's custom grid is this many feet across (lib/measure/sketch: 24 squares of 2 ft). */
const GRID_FT = 48;

/**
 * The traced outline as a Measure custom outline: inside the walls (moved in by the overhang) for a
 * floor, the whole roof for the Roofline (with the pitch). Measure's grid sets each side's direction
 * and the typed lengths its size (lib/measure/geometry solveCustom), so the outline is drawn to fit
 * the grid and every side is typed at its real length: Measure gives the same area, and cutouts and
 * the pitch modes work on it.
 */
export function traceMeasurement(ring: readonly LatLng[], o: { jobType: string; overhangIn: number; mode?: 'floor' | 'roofline'; pitch?: number | null }): Measurement {
  const mode = o.mode ?? 'floor';
  const origin = ring[0]!;
  const metres = toMeters(ring, origin);
  const xy = mode === 'floor' ? insetMeters(metres, o.overhangIn * M_PER_IN) : metres;
  const ft = xy.map(([x, y]) => [x * FT_PER_M, y * FT_PER_M] as [number, number]);
  const minX = Math.min(...ft.map((p) => p[0]));
  const minY = Math.min(...ft.map((p) => p[1]));
  const span = Math.max(...ft.map((p) => p[0] - minX), ...ft.map((p) => p[1] - minY), 1);
  const k = Math.min(1, GRID_FT / span);
  const points = ft.map(([x, y]) => [Math.round((x - minX) * k * 100) / 100, Math.round((y - minY) * k * 100) / 100] as [number, number]);
  const sides = ft.map(([x1, y1], i) => {
    const [x2, y2] = ft[(i + 1) % ft.length]!;
    return formatFeet(Math.hypot(x2 - x1, y2 - y1));
  });
  const m = newMeasurement(o.jobType);
  return {
    ...m,
    mode,
    shape: { kind: 'custom', dims: {}, custom: { points, closed: true, sides } },
    pitch: mode === 'roofline' && o.pitch !== null && o.pitch !== undefined ? `${Math.round(o.pitch * 10) / 10}/12` : m.pitch,
  };
}


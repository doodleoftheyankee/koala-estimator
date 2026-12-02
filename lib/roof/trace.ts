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
import { EDGE_TYPES, FT_PER_M, M_PER_IN, project, RESULT_FORMAT, SQFT_PER_M2, type Box, type FoundPlace, type LatLng, type RoofChoices, type RoofResult } from './lookup';
import { roofStructures, startFaces, structureRoles } from './structures';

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

/** How near (m) a traced side runs to one of Google's to be the same side (Google's outline is simplified by SIMPLIFY_M as tracing starts). */
export const SAME_SIDE_M = 0.75;
/** How far apart (m) the points are that say how much of a run of Google's outline is still on the traced one. */
const SAMPLE_M = 0.5;
/** Corners closer than this (m) are the same corner: an outline opened and kept with no corner moved. */
const SAME_CORNER_M = 0.02;

type XY = readonly [number, number];

/** Points every SAMPLE_M along a line through `xy` (closed: back to the first corner too). */
function samples(xy: readonly XY[], closed: boolean): XY[] {
  const out: XY[] = [];
  const n = closed ? xy.length : xy.length - 1;
  for (let i = 0; i < n; i++) {
    const [x1, y1] = xy[i]!;
    const [x2, y2] = xy[(i + 1) % xy.length]!;
    const steps = Math.max(1, Math.ceil(Math.hypot(x2 - x1, y2 - y1) / SAMPLE_M));
    for (let k = 0; k < steps; k++) out.push([x1 + ((x2 - x1) * (k + 0.5)) / steps, y1 + ((y2 - y1) * (k + 0.5)) / steps]);
  }
  return out;
}

/** How far a point is from a closed outline (m). */
function distToRing(p: XY, ring: readonly XY[]): number {
  let best = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const [ax, ay] = ring[i]!;
    const [bx, by] = ring[(i + 1) % ring.length]!;
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - ay) * dy) / len2)) : 0;
    best = Math.min(best, Math.hypot(ax + t * dx - p[0], ay + t * dy - p[1]));
  }
  return best;
}

/** The share of these points (0–1) the traced outline still runs along; null with no points. */
const keptShare = (pts: readonly XY[], ring: readonly XY[]) => (pts.length ? pts.filter((p) => distToRing(p, ring) <= SAME_SIDE_M).length / pts.length : null);

/** The part of a closed outline on the left of the line through a and b (one step of Sutherland–Hodgman). */
function clipLeft(poly: readonly XY[], a: XY, b: XY): XY[] {
  const side = (p: XY) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
  const out: XY[] = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]!;
    const q = poly[(i + 1) % poly.length]!;
    const sp = side(p);
    const sq = side(q);
    if (sp >= 0) out.push(p);
    if ((sp >= 0) !== (sq >= 0)) out.push([p[0] + ((q[0] - p[0]) * sp) / (sp - sq), p[1] + ((q[1] - p[1]) * sp) / (sp - sq)]);
  }
  return out;
}

/**
 * A closed outline clipped to a convex one (any turning): what of it lies inside. Its signed area is
 * that of the overlap whatever the outline's shape (a bend in it leaves only lines with no area).
 */
function clipConvex(poly: readonly XY[], convex: readonly XY[]): XY[] {
  const c = signedArea(convex) < 0 ? [...convex].reverse() : convex;
  let out: XY[] = [...poly];
  for (let i = 0; i < c.length && out.length; i++) out = clipLeft(out, c[i]!, c[(i + 1) % c.length]!);
  return out;
}

/**
 * The area two closed outlines share (m²), any shape: `q` cut into triangles from its first corner,
 * each clipped convexly, a triangle turning the other way taken away again.
 */
function overlapM2(p: readonly XY[], q: readonly XY[]): number {
  if (p.length < 3 || q.length < 3) return 0;
  const pp = signedArea(p) < 0 ? [...p].reverse() : p;
  let sum = 0;
  for (let i = 1; i + 1 < q.length; i++) {
    const tri: XY[] = [q[0]!, q[i]!, q[i + 1]!];
    const turn = signedArea(tri);
    if (turn !== 0) sum += Math.sign(turn) * signedArea(clipConvex(pp, tri));
  }
  return Math.max(0, signedArea(q) < 0 ? -sum : sum);
}

/** How far from parallel (the sine of the angle) a traced side may be to Google's cut and still be the party wall along it. */
const PARALLEL_SIN = Math.sin(15 * RAD);
/** A face with less of its shape than this (m²) inside Google's outline has no shape to go by. */
const MIN_FACE_M2 = 0.01;
/** How far apart (m) the points are that say which face what the trace added is next to. */
const GRID_M = 0.5;

/** Points every SAMPLE_M along a line through `xy` (as samples), each with its side's direction and the length it stands for. */
function sidePoints(xy: readonly XY[], closed: boolean): Array<{ p: XY; u: XY; l: number }> {
  const out: Array<{ p: XY; u: XY; l: number }> = [];
  const n = closed ? xy.length : xy.length - 1;
  for (let i = 0; i < n; i++) {
    const [x1, y1] = xy[i]!;
    const [x2, y2] = xy[(i + 1) % xy.length]!;
    const len = Math.hypot(x2 - x1, y2 - y1);
    if (!len) continue;
    const u: XY = [(x2 - x1) / len, (y2 - y1) / len];
    const steps = Math.max(1, Math.ceil(len / SAMPLE_M));
    for (let k = 0; k < steps; k++) out.push({ p: [x1 + ((x2 - x1) * (k + 0.5)) / steps, y1 + ((y2 - y1) * (k + 0.5)) / steps], u, l: len / steps });
  }
  return out;
}

/**
 * Whether a point on a side running in direction `u` lies along a side of `ring`: one near parallel
 * to it, with the point's foot on that side (not past its corner) and no further off than SAME_SIDE_M.
 */
function alongRing(p: XY, u: XY, ring: readonly XY[]): boolean {
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy);
    if (!len || Math.abs(u[0] * dy - u[1] * dx) > PARALLEL_SIN * len) continue;
    const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (len * len);
    if (t >= 0 && t <= 1 && Math.abs((p[0] - a[0]) * dy - (p[1] - a[1]) * dx) / len <= SAME_SIDE_M) return true;
  }
  return false;
}

/** Whether a point is inside a closed outline. */
function insideRing(p: XY, ring: readonly XY[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Whether the line from a to b crosses a side of a closed outline (touching one, as a point on it does, is not crossing). */
function crossesRing(a: XY, b: XY, ring: readonly XY[]): boolean {
  const cross = (o: XY, p: XY, q: XY) => (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]);
  const eps = 1e-9;
  const opp = (s: number, t: number) => (s > eps && t < -eps) || (s < -eps && t > eps);
  return ring.some((c, i) => {
    const d = ring[(i + 1) % ring.length]!;
    return opp(cross(c, d, a), cross(c, d, b)) && opp(cross(a, b, c), cross(a, b, d));
  });
}

/**
 * Whether a point on the traced outline (on a side running in direction `u`) is another building's
 * wall: the building is on its inner side, inside the trace (not where the building only stands
 * against the house outside it). `ccw`: the traced outline runs counter-clockwise.
 */
function buildingWall(p: XY, u: XY, building: readonly XY[], ccw: boolean): boolean {
  const inward: XY = ccw ? [-u[1], u[0]] : [u[1], -u[0]];
  return insideRing(p, building) || insideRing([p[0] + inward[0] * SAME_SIDE_M, p[1] + inward[1] * SAME_SIDE_M], building);
}

/** A building sharing less ground than this (m²) with the traced outline is not in it (one that only touches it shares rounding noise). */
const MIN_SHARED_M2 = 0.01;

/** A building kept with the house (lib/roof/buildings AddedBuilding): its outline to the drip edge, and what it is (living space: 'attic'). */
export type KeptBuilding = { id: string; ring: readonly LatLng[]; role: string };

/** Where a face is seen from above, for a trace: its shape, else Roof Takeoff's box round it, else its middle. */
type FaceShape = { n: number; kind: 'poly' | 'box' | 'point'; xy: XY[] };

/** How far a point is from a face (0 inside it). */
const distToFace = (p: XY, f: FaceShape) => (f.kind === 'point' ? Math.hypot(f.xy[0]![0] - p[0], f.xy[0]![1] - p[1]) : insideRing(p, f.xy) ? 0 : distToRing(p, f.xy));

/** The face nearest a point, or null with none to go by. */
function nearestFace(p: XY, faces: readonly FaceShape[]): number | null {
  let best: number | null = null;
  let bestD = Infinity;
  for (const f of faces) {
    const d = distToFace(p, f);
    if (d < bestD) {
      bestD = d;
      best = f.n;
    }
  }
  return best;
}

/** Whether two outlines are the same: the same corners, none moved (an outline opened and kept as it was). */
export function sameRing(a: readonly LatLng[], b: readonly LatLng[]): boolean {
  if (a.length !== b.length || a.length < 3) return false;
  const origin = a[0]!;
  const xa = toMeters(a, origin);
  const xb = toMeters(b, origin);
  return xa.every(([x, y], i) => Math.hypot(x - xb[i]![0], y - xb[i]![1]) <= SAME_CORNER_M);
}

/**
 * The lookup with the traced outline in place of Google's. The footprint is its area and the
 * perimeter its length round, and Google's faces, pitch and photo stay, so the contract's formula
 * gives the attic floor from the traced outline. What the trace doesn't change stays as Google
 * measured it:
 *   - Google's own outline kept as it was (opened, no corner moved): Google's numbers, exactly.
 *   - A neighbour's roof (a twin, a row house): the shared wall where the traced outline still runs
 *     along Google's cut (a wall pulled in past it shortens it by as much), was pulled in from it to
 *     the party wall, or nudged out by less than SAME_SIDE_M (what lies past the cut is still the
 *     neighbour's), so it is not counted as an outside wall or taken off for the overhang.
 *   - Where Google's outline and its building differ (the outline takes in a strip of a neighbour's
 *     roof at the cut; elsewhere a little either way), the difference, for the part kept: of the
 *     neighbour's strip, what is still inside the traced outline along the shared wall, so it never
 *     comes off twice (a party side dragged out has made it the house).
 *   - The outer sides of each face (the porch's, the garage's) where the traced outline still runs
 *     along them, and its ground still inside it, so a face left out still takes its sides off the
 *     wall run and its ground off the attic floor, but not a part the trace has left out already.
 *     A face with no shape (a low-detail lookup) is placed by Roof Takeoff's box round it; with no
 *     box either (saved before the boxes were kept), what the trace takes off comes off it and the
 *     part with no roof data alike, by their ground.
 *   - What the trace adds (an addition Google missed, a garage traced longer), its floor and its new
 *     sides, goes with the face it was drawn next to: in the house with the main roof, in the Garage
 *     area with a lower roof answered Garage.
 *   - The part of the outline with no roof data is at most Google's own (a carport, a flat part),
 *     less what of it the trace leaves out; Google's own part still follows its switch.
 *   - A building kept with the house that the trace takes in (`buildings`: kept, then the house traced
 *     round it) is the building's, whatever face it is next to: its ground and its walls go with no
 *     face (lib/roof/buildings buildingParts counts them by its answer, `tracedBuildings`), and a
 *     face's side it stands against stays that face's unless it is living space (then the house's
 *     inside).
 * A side moved off Google's (by more than SAME_SIDE_M) is the estimator's: an outside wall.
 */
export function withTrace(r: RoofResult, traced: Pick<TracedOutline, 'ring' | 'by' | 'checked'> | null, buildings: readonly KeptBuilding[] = []): RoofResult {
  if (!traced || traced.ring.length < 3) return r;
  const mark = { by: traced.by, checked: traced.checked };
  // Google's outline as tracing starts from it (none on a photo with no roof data).
  const start = r.outline.some((o) => o.length >= 3) ? startRing(r) : null;
  if (start && sameRing(start, traced.ring)) return { ...r, traced: mark };
  const origin = traced.ring[0]!;
  const T = toMeters(traced.ring, origin);
  const G = start ? toMeters(start, origin) : null;
  // Each face's outer sides (contract 1.3 marks the edges along the outline). An answer with no marks
  // (contract 1.2, or kept without them) takes the edges that run along Google's outline, as contract
  // 1.3 marks them: the sides of a face's shape don't say it (next to a neighbour's roof they run on
  // to Google's cut, and elsewhere a face's shape is not quite the outline, so a face left out lost
  // part of its sides to any move). A face with no edge along the outline goes by its shape's sides.
  const marked = r.edges.some((e) => typeof e.onOutline === 'boolean');
  const onOutline = (e: RoofResult['edges'][number]) => (marked || !G ? e.onOutline === true : (keptShare(samples(toMeters(e.path, origin), false), G) ?? 0) > 0.5);
  const outer = new Map<string, Array<{ p: XY; u: XY }>>();
  for (const n of Object.keys(r.perimeterByFaceM)) {
    let pts = r.edges.filter((e) => e.faces.includes(Number(n)) && e.path.length >= 2 && onOutline(e)).flatMap((e) => sidePoints(toMeters(e.path, origin), false));
    if (!pts.length && G) {
      const face = r.faces.find((f) => String(f.n) === n);
      pts = face && face.poly.length >= 3 ? sidePoints(toMeters(face.poly, origin), true).filter((s) => distToRing(s.p, G) <= SAME_SIDE_M) : [];
    }
    outer.set(n, pts);
  }
  const googlePts = G ? samples(G, true) : [];
  const ccwT = signedArea(T) > 0;
  // The buildings kept with the house that the trace takes in: their part is theirs, not a face's.
  const apart = G ? buildings.map((b) => ({ id: b.id, living: b.role === 'attic', xy: toMeters(b.ring, origin) })).filter((b) => b.xy.length >= 3 && overlapM2(b.xy, T) > MIN_SHARED_M2) : [];
  const inApart = (p: XY) => apart.some((b) => insideRing(p, b.xy));
  const apartWall = (p: XY, u: XY) => apart.some((b) => buildingWall(p, u, b.xy, ccwT));
  // Their part the trace adds to Google's outline.
  const apartAll = G ? apart.reduce((sum, b) => sum + Math.max(0, overlapM2(b.xy, T) - overlapM2(b.xy, G)), 0) : 0;
  // The share of Google's outline the trace still runs along: for anything with no shape of its own.
  const keptAll = keptShare(googlePts, T) ?? 0;
  // Google's outline and Google's building differ a little (the outline is traced on the photo's
  // pixels; at a neighbour's roof it is cut a little past the wall, and its length round is scaled to
  // the building).
  const over = G && r.footprintM2 > 0 ? Math.abs(signedArea(G)) - r.footprintM2 : 0;
  // The shared wall: Google's outline along no face's outer side (the cut at the neighbour's roof).
  // Google's outline runs past the party wall there onto the neighbour's roof: the strip inside each
  // side of the cut, as wide as the outline is bigger than the building (which no face's ground
  // counts). The traced outline keeps the shared wall where a side of it runs along the cut (not
  // past its corner: a front wall pulled in shortens the party wall too), or parallel to it between
  // the cut and the party wall (or just past it): the estimator pulled that side in to the wall. A
  // side dragged further out is the estimator's outside wall, and the strip inside it is the house.
  let sharedKept = 0;
  /** The shared wall still traced (m). */
  let sharedM = 0;
  let width = 0;
  /**
   * Each side of the cut's strip in slices SAMPLE_M long, each kept (still the neighbour's) where the
   * cut is still shared there; `share` is the part of the slices still in the house (kept, or with
   * the cut inside the trace: the party side dragged out) that is kept.
   */
  let strips: Array<{ box: XY[]; a: XY; u: XY; n: XY; slices: Array<{ box: XY[]; kept: boolean }>; share: number }> = [];
  /** Whether a traced point on a side running in direction `v` is on the party wall (along the cut, or pulled in to the wall). */
  let onParty: (q: XY, v: XY) => boolean = () => false;
  if (r.sharedWallM > 0 && G) {
    const faceSides = [...outer.values()].flat().map((s) => s.p);
    const onCut = (p: XY) => !faceSides.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) <= SAME_SIDE_M);
    const ccw = signedArea(G) > 0;
    const sides = G.map((a, i) => {
      const b = G[(i + 1) % G.length]!;
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const u: XY = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
      // Inward: to the left of each side on a counter-clockwise outline.
      const inward: XY = ccw ? [-u[1], u[0]] : [u[1], -u[0]];
      const pts = samples([a, b], false);
      const cut = pts.filter(onCut);
      return { a, b, len, u, inward, pts, cut, isCut: cut.length > pts.length / 2 };
    });
    const cutLen = sides.filter((x) => x.isCut).reduce((sum, x) => sum + x.len, 0);
    width = cutLen > 0 && over > 0 ? over / cutLen : 0;
    /** A traced side parallel to this side of the cut, met going in from p (its foot on it) no further than the strip and SAME_SIDE_M past it, nor further out than SAME_SIDE_M. */
    const pulledIn = (p: XY, u: XY, n: XY) =>
      T.some((c, i) => {
        const d = T[(i + 1) % T.length]!;
        const v: XY = [d[0] - c[0], d[1] - c[1]];
        const len = Math.hypot(v[0], v[1]);
        const den = n[0] * v[1] - n[1] * v[0];
        if (!len || Math.abs(u[0] * v[1] - u[1] * v[0]) > PARALLEL_SIN * len || !den) return false;
        const t = ((c[0] - p[0]) * v[1] - (c[1] - p[1]) * v[0]) / den;
        const s = ((c[0] - p[0]) * n[1] - (c[1] - p[1]) * n[0]) / den;
        return s >= 0 && s <= 1 && t >= -SAME_SIDE_M && t <= width + SAME_SIDE_M;
      });
    // A side of the cut is the party wall end to end (the faces' sides end at its corners).
    const cut = sides.flatMap((x) => (x.isCut ? x.pts : x.cut).map((p) => ({ p, along: x.isCut ? x : null })));
    const stillShared = ({ p, along }: (typeof cut)[number]) => (along ? pulledIn(p, along.u, along.inward) : distToRing(p, T) <= SAME_SIDE_M);
    sharedKept = cut.length ? cut.filter(stillShared).length / cut.length : keptAll;
    // The shared wall loses the metres of the cut no longer traced (a front wall pulled in shortens
    // each party wall by as much), side by side: Google's shared wall is its building's, a little
    // shorter than the cut, which runs on to the drip edge. The sides of the cut are the party wall
    // (the bits of the cut on other sides are the ends of the neighbour's strip); with none, all of it.
    const party = sides.filter((x) => x.isCut);
    const walls = party.length ? party.map((x) => x.pts.map((p) => ({ p, along: x, step: x.len / x.pts.length }))) : [cut.map((c) => ({ ...c, step: SAMPLE_M }))];
    const metres = (w: ReadonlyArray<{ step: number }>) => w.reduce((sum, c) => sum + c.step, 0);
    const cutM = metres(walls.flat());
    sharedM = cutM > 0 ? walls.reduce((sum, w) => sum + Math.max(0, (r.sharedWallM * metres(w)) / cutM - metres(w.filter((c) => !stillShared(c)))), 0) : r.sharedWallM * sharedKept;
    if (width > 0) {
      strips = sides
        .filter((x) => x.isCut)
        .map(({ a, b, len, u, inward: n, pts }) => {
          const at = (f: number, w: number): XY => [a[0] + u[0] * len * f + n[0] * w, a[1] + u[1] * len * f + n[1] * w];
          // Each slice from SAME_SIDE_M past the cut (a party side nudged out by less is still the party
          // wall: what lies past the cut is the neighbour's too) to the strip's width.
          const slices = pts.map((p, k) => ({ box: [at(k / pts.length, -SAME_SIDE_M), at((k + 1) / pts.length, -SAME_SIDE_M), at((k + 1) / pts.length, width), at(k / pts.length, width)], kept: pulledIn(p, u, n), inside: insideRing(p, T) }));
          // Of the slices still in the house: a slice the trace has left out altogether (a front wall pulled in) is neither.
          const counted = slices.filter((x) => x.kept || x.inside).length;
          return { box: [a, b, [b[0] + n[0] * width, b[1] + n[1] * width], [a[0] + n[0] * width, a[1] + n[1] * width]], a, u, n, slices, share: counted ? slices.filter((x) => x.kept).length / counted : 0 };
        });
    }
    const cutSides = sides.filter((x) => x.isCut);
    onParty = (q, v) =>
      cutSides.some(({ a, len, u, inward: n }) => {
        if (Math.abs(u[0] * v[1] - u[1] * v[0]) > PARALLEL_SIN) return false;
        const along = (q[0] - a[0]) * u[0] + (q[1] - a[1]) * u[1];
        const s = (q[0] - a[0]) * n[0] + (q[1] - a[1]) * n[1];
        return along >= 0 && along <= len && s >= -SAME_SIDE_M && s <= width + SAME_SIDE_M;
      });
  }
  /** The area of `poly` inside `ring`, leaving out the neighbour's strip at the cut. */
  const insideM2 = (poly: readonly XY[], ring: readonly XY[]) => overlapM2(poly, ring) - strips.reduce((sum, s) => sum + overlapM2(clipConvex(poly, s.box), ring), 0);
  /** The length (m) of an outline's sides across one strip (the front and back walls' ends there; not the party wall along it). */
  const across = (ring: readonly XY[], { a, u, n }: (typeof strips)[number]) =>
    ring.reduce((len, c, i) => {
      const d = ring[(i + 1) % ring.length]!;
      const v: XY = [d[0] - c[0], d[1] - c[1]];
      const l = Math.hypot(v[0], v[1]);
      if (!l || Math.abs(u[0] * v[1] - u[1] * v[0]) <= PARALLEL_SIN * l) return len;
      // How far in from the cut each end is: the part from the cut (or SAME_SIDE_M past it, as the
      // slices) to the strip's width is across it.
      const s0 = (c[0] - a[0]) * n[0] + (c[1] - a[1]) * n[1];
      const s1 = (d[0] - a[0]) * n[0] + (d[1] - a[1]) * n[1];
      const lo = Math.max(-SAME_SIDE_M, Math.min(s0, s1));
      const hi = Math.min(width, Math.max(s0, s1));
      return hi > lo ? len + (l * (hi - lo)) / Math.abs(s1 - s0) : len;
    }, 0);
  // The difference stays with the part of Google's outline the trace keeps, so a corner nudged moves
  // the numbers only a little. At a twin's or a row house's cut, the strip comes off for what of it
  // is still inside the trace (a side pulled in to the party wall has left it out already) along the
  // part of the cut still shared, and the little that is not the strip for the share of the rest of
  // Google's outline still inside; the length round likewise, by the front and back walls' ends
  // still across the strip where it is still the neighbour's. With no strip, for the cut kept.
  // Elsewhere it is all round, for an outline that is mostly Google's still (none for one drawn afresh).
  const kept = r.sharedWallM > 0 ? sharedKept : Math.max(0, Math.min(1, (keptAll - 0.5) / 0.5));
  const outlineP = G !== null && r.perimeterSource === 'outline' && r.perimeterM > 0;
  const overAllP = outlineP ? ringPerimeterM(start!) - r.perimeterM : 0;
  let overA = over * kept;
  let overP = overAllP * kept;
  if (strips.length && G) {
    const stripG = strips.reduce((sum, s) => sum + overlapM2(G, s.box), 0);
    const restG = Math.abs(signedArea(G)) - stripG;
    const share = restG > 0 ? insideM2(T, G) / restG : 0;
    overA = strips.reduce((sum, s) => sum + s.slices.reduce((m, x) => m + (x.kept ? overlapM2(T, x.box) : 0), 0), 0) + (over - stripG) * share;
    if (outlineP) {
      // Google's strip ends, and how much of them is still the neighbour's (a party side dragged out has made the strip the house).
      const ends = strips.reduce((sum, s) => sum + across(G, s), 0);
      const still = ends > 0 ? strips.reduce((sum, s) => sum + across(G, s) * s.share, 0) / ends : 0;
      // The rest of the difference stays whole while the party wall does (the walls that end at it
      // are still there, however far the trace takes the house in front to back); where it is the
      // house now, the difference goes with the area kept, as elsewhere.
      overP = strips.reduce((sum, s) => sum + across(T, s) * s.share, 0) + (overAllP - ends) * still + overAllP * (1 - still) * share;
    }
  }
  const footprintM2 = Math.max(0, Math.abs(signedArea(T)) - overA);
  const perimeterM = Math.max(0, ringPerimeterM(traced.ring) - overP);
  // Where each face is: its shape (inside Google's outline), else Roof Takeoff's box round it (a
  // low-detail lookup sends no shapes), else its middle.
  const polys = new Map(r.faces.map((f) => [f.n, toMeters(f.poly, origin)]));
  const shapes: FaceShape[] = r.segments.flatMap((s): FaceShape[] => {
    const poly = polys.get(s.n);
    if (poly && poly.length >= 3 && (G ? insideM2(poly, G) : Math.abs(signedArea(poly))) > MIN_FACE_M2) return [{ n: s.n, kind: 'poly', xy: poly }];
    if (s.box) return [{ n: s.n, kind: 'box', xy: toMeters([s.box.sw, { lat: s.box.sw.lat, lng: s.box.ne.lng }, s.box.ne, { lat: s.box.ne.lat, lng: s.box.sw.lng }], origin) }];
    return s.center ? [{ n: s.n, kind: 'point', xy: toMeters([s.center], origin) }] : [];
  });
  const shapeOf = new Map(shapes.map((f) => [f.n, f]));
  // A face with no shape but a box: what the trace took off Google's outline inside its box comes off
  // it (the roof there is that face's; inside several boxes, split between them). The boxes cut into
  // cells at their sides, so each cell is inside the same boxes all over.
  const boxLoss = new Map<number, number>();
  const boxes = shapes.filter((f) => f.kind === 'box');
  if (boxes.length && G) {
    const xs = [...new Set(boxes.flatMap((f) => f.xy.map((p) => p[0])))].sort((a, b) => a - b);
    const ys = [...new Set(boxes.flatMap((f) => f.xy.map((p) => p[1])))].sort((a, b) => a - b);
    const bounds = boxes.map((f) => ({ n: f.n, x0: Math.min(...f.xy.map((q) => q[0])), x1: Math.max(...f.xy.map((q) => q[0])), y0: Math.min(...f.xy.map((q) => q[1])), y1: Math.max(...f.xy.map((q) => q[1])) }));
    for (let i = 0; i + 1 < xs.length; i++) {
      for (let j = 0; j + 1 < ys.length; j++) {
        const cell: XY[] = [
          [xs[i]!, ys[j]!],
          [xs[i + 1]!, ys[j]!],
          [xs[i + 1]!, ys[j + 1]!],
          [xs[i]!, ys[j + 1]!],
        ];
        const [cx, cy] = [(xs[i]! + xs[i + 1]!) / 2, (ys[j]! + ys[j + 1]!) / 2];
        const at = bounds.filter((b) => cx >= b.x0 && cx <= b.x1 && cy >= b.y0 && cy <= b.y1);
        if (!at.length) continue;
        const removed = insideM2(cell, G) - insideM2(clipConvex(G, cell), T);
        if (removed > 0) for (const f of at) boxLoss.set(f.n, (boxLoss.get(f.n) ?? 0) + removed / at.length);
      }
    }
  }
  // Each face's ground still inside the trace, as its outer sides are below: a part the trace leaves
  // out is no longer in the footprint, so left out it takes off only what of it is still inside (its
  // shape inside the traced outline over its shape inside Google's; a box, less what was taken off
  // inside it). A face with nothing to place it by (no shape and no box: a lookup saved before the
  // boxes were kept) is placed by its middle: what the trace takes off Google's outline that no
  // placed face accounts for comes off the face whose middle it is near (no further than the side of
  // a square of the face's ground), the rest off the part with no roof data, as far as that part
  // goes. With no middles either,
  // it comes off those faces and that part alike, by their ground, so a trim never comes only out of
  // the part with no roof data.
  const polyShare = (f: FaceShape) => Math.max(0, Math.min(1, insideM2(f.xy, T) / (G ? insideM2(f.xy, G) : Math.abs(signedArea(f.xy)))));
  const unplaced = r.segments.filter((s) => shapeOf.get(s.n)?.kind !== 'poly' && shapeOf.get(s.n)?.kind !== 'box');
  let unplacedLoss = 0;
  /** What each face placed by its middle loses (m²), when every unplaced face has a middle. */
  const middleLoss = new Map<number, number>();
  if (unplaced.length && G) {
    const removed = Math.max(0, insideM2(G, G) - insideM2(T, G));
    const placed = r.segments.reduce((sum, s) => {
      const f = shapeOf.get(s.n);
      return sum + (f?.kind === 'poly' ? s.groundM2 * (1 - polyShare(f)) : f?.kind === 'box' ? Math.min(s.groundM2, boxLoss.get(s.n) ?? 0) : 0);
    }, 0);
    const rest = Math.max(0, removed - placed);
    const middles = unplaced.flatMap((s) => {
      const f = shapeOf.get(s.n);
      return f?.kind === 'point' ? [{ n: s.n, at: f.xy[0]!, reach: Math.sqrt(s.groundM2), ground: s.groundM2 }] : [];
    });
    let pts: XY[] = [];
    if (rest > 0 && middles.length === unplaced.length) {
      // Where the trim is: points on a fine grid inside Google's outline and out of the trace (not in a
      // placed face, whose loss is counted already), else Google's sides the trace no longer runs along.
      const placedShapes = shapes.filter((f) => f.kind === 'poly' || f.kind === 'box');
      const trimmed = (p: XY) => !placedShapes.some((f) => insideRing(p, f.xy));
      const xsG = G.map((q) => q[0]);
      const ysG = G.map((q) => q[1]);
      const step = GRID_M / 2;
      for (let x = Math.min(...xsG) + step / 2; x < Math.max(...xsG); x += step) {
        for (let y = Math.min(...ysG) + step / 2; y < Math.max(...ysG); y += step) {
          const p: XY = [x, y];
          if (insideRing(p, G) && !insideRing(p, T) && !strips.some((st) => insideRing(p, st.box)) && trimmed(p)) pts.push(p);
        }
      }
      if (!pts.length) pts = googlePts.filter((p) => distToRing(p, T) > SAME_SIDE_M && trimmed(p));
    }
    if (pts.length) {
      // Each point to the face whose middle is nearest (for its size); one within no face's reach is the
      // part with no roof data's, as far as that part goes (past it, the nearest face's after all).
      const near = new Map<number, number>();
      const far = new Map<number, number>();
      for (const p of pts) {
        let best = middles[0]!;
        let bestK = Infinity;
        for (const m of middles) {
          const k = Math.hypot(m.at[0] - p[0], m.at[1] - p[1]) / m.reach;
          if (k < bestK) {
            bestK = k;
            best = m;
          }
        }
        const into = bestK <= 1 ? near : far;
        into.set(best.n, (into.get(best.n) ?? 0) + 1);
      }
      const farCount = [...far.values()].reduce((a, b) => a + b, 0);
      const noData = (rest * farCount) / pts.length;
      const over = farCount ? Math.max(0, noData - r.unmatchedM2) / farCount : 0;
      for (const m of middles) middleLoss.set(m.n, Math.min(m.ground, (rest * (near.get(m.n) ?? 0)) / pts.length + over * (far.get(m.n) ?? 0)));
    } else {
      const ground = unplaced.reduce((sum, s) => sum + s.groundM2, 0) + r.unmatchedM2;
      unplacedLoss = ground > 0 ? Math.min(1, rest / ground) : 0;
    }
  }
  const keptGround = new Map(
    r.segments.map((s) => {
      const f = shapeOf.get(s.n);
      if (f?.kind === 'poly') return [s.n, s.groundM2 * polyShare(f)];
      if (f?.kind === 'box') return [s.n, Math.max(0, s.groundM2 - (boxLoss.get(s.n) ?? 0))];
      const lost = middleLoss.get(s.n);
      return [s.n, lost === undefined ? s.groundM2 * (1 - unplacedLoss) : Math.max(0, s.groundM2 - lost)];
    }),
  );
  const facesGround = [...keptGround.values()].reduce((a, b) => a + b, 0);
  // The part with no roof data is at most Google's own and at most what of the footprint the faces
  // still inside leave: a trace that trims a face leaves it as it was.
  const unmatchedM2 = Math.min(r.unmatchedM2, Math.max(0, footprintM2 - apartAll - facesGround));
  // What the trace added beyond Google's faces and its part with no roof data (an addition Google
  // missed) goes with the face it was drawn next to: with the main roof it counts in the house, with
  // a lower roof answered Garage it goes in the Garage area, not the house. What is left over (the
  // outline and the building differ a little) goes with every face, as its ground does.
  const addedM2 = r.segments.length ? Math.max(0, footprintM2 - facesGround - unmatchedM2) : 0;
  const nearM2 = G ? Math.min(addedM2, Math.max(0, Math.abs(signedArea(T)) - overlapM2(T, G))) : 0;
  // Of it, the kept buildings' part (the rest is next to a face).
  const apartM2 = Math.min(nearM2, apartAll);
  const faceNearM2 = nearM2 - apartM2;
  const addedTo = new Map<number, number>();
  const tracedSides = sidePoints(T, true);
  if (faceNearM2 > 0 && G && shapes.length) {
    const xsT = T.map((p) => p[0]);
    const ysT = T.map((p) => p[1]);
    for (let x = Math.min(...xsT) + GRID_M / 2; x < Math.max(...xsT); x += GRID_M) {
      for (let y = Math.min(...ysT) + GRID_M / 2; y < Math.max(...ysT); y += GRID_M) {
        const p: XY = [x, y];
        if (!insideRing(p, T) || insideRing(p, G) || inApart(p)) continue;
        const n = nearestFace(p, shapes);
        if (n !== null) addedTo.set(n, (addedTo.get(n) ?? 0) + 1);
      }
    }
    // Too thin for the points (a corner nudged out): the face nearest the traced sides off Google's.
    if (!addedTo.size) {
      for (const { p, u } of tracedSides) {
        if (alongRing(p, u, G) || apartWall(p, u)) continue;
        const n = nearestFace(p, shapes);
        if (n !== null) addedTo.set(n, (addedTo.get(n) ?? 0) + 1);
      }
    }
  }
  const addedCount = [...addedTo.values()].reduce((a, b) => a + b, 0);
  const restM2 = addedM2 - apartM2 - (addedCount ? faceNearM2 : 0);
  const tracedGroundM2 = Object.fromEntries(
    r.segments.map((s) => {
      const own = keptGround.get(s.n)!;
      const near = addedCount ? (faceNearM2 * (addedTo.get(s.n) ?? 0)) / addedCount : 0;
      return [String(s.n), own + near + (facesGround > 0 ? (restM2 * own) / facesGround : 0)];
    }),
  );
  // Each face's outer sides in the trace: Google's still traced (a traced side along it, not past its
  // corner), and the traced sides off Google's outline next to the face (a garage traced shorter or
  // longer: its new end and sides are the garage's, not the house's walls; not the party wall).
  const newSides = new Map<number, number>();
  if (G && shapes.length) {
    for (const { p, u, l } of tracedSides) {
      if (alongRing(p, u, G) || onParty(p, u) || apartWall(p, u)) continue;
      const n = nearestFace(p, shapes);
      if (n !== null) newSides.set(n, (newSides.get(n) ?? 0) + l);
    }
  }
  // A face's side a kept building (not living space) stands against, inside the trace, is still that
  // face's: with the building out of the numbers it is the face's wall again.
  const against = apart.filter((b) => !b.living);
  const stillOuter = (s: { p: XY; u: XY }) => alongRing(s.p, s.u, T) || (insideRing(s.p, T) && against.some((b) => alongRing(s.p, s.u, b.xy)));
  const alongShare = (pts: ReadonlyArray<{ p: XY; u: XY }>) => (pts.length ? pts.filter(stillOuter).length / pts.length : null);
  const perimeterByFaceM = Object.fromEntries(Object.entries(r.perimeterByFaceM).map(([n, m]) => [n, m * (alongShare(outer.get(n) ?? []) ?? keptAll) + (newSides.get(Number(n)) ?? 0)]));
  const box = boxOf([...traced.ring, ...(r.box ? [r.box.sw, r.box.ne] : [])]);
  return {
    ...r,
    footprintM2,
    perimeterM,
    perimeterSource: 'outline',
    sharedWallM: Math.min(perimeterM, sharedM),
    perimeterByFaceM,
    tracedGroundM2,
    unmatchedM2,
    outline: [traced.ring.map((p) => ({ ...p }))],
    box,
    traced: mark,
    ...(apart.length ? { tracedBuildings: apart.map((b) => b.id) } : {}),
  };
}

/**
 * How much of another building the traced house outline takes in (P2-B: a building kept, then the
 * house traced round it): the area they share (m²), and the walls that would change hands if the
 * building were taken back out of the trace: the traced outline's sides inside the building or along
 * its sides (the building's walls), less the building's own sides inside the trace (the wall
 * between them, the house's), in meters.
 */
export function tracedOver(building: readonly LatLng[], traced: readonly LatLng[]): { sharedM2: number; wallsM: number } {
  if (building.length < 3 || traced.length < 3) return { sharedM2: 0, wallsM: 0 };
  const origin = traced[0]!;
  const T = toMeters(traced, origin);
  const B = toMeters(building, origin);
  const sharedM2 = overlapM2(B, T);
  if (!(sharedM2 > MIN_SHARED_M2)) return { sharedM2: 0, wallsM: 0 };
  // A traced side is the building's where the building is on its inner side (inside the trace), not
  // where the building only stands against the house outside it.
  const ccw = signedArea(T) > 0;
  const tracedIn = sidePoints(T, true).reduce((sum, { p, u, l }) => sum + (buildingWall(p, u, B, ccw) ? l : 0), 0);
  // The building's own sides inside the trace with the house on their other side (the wall between
  // them), however little of the building the trace takes in; not its sides the trace runs along
  // (going out from one the probe leaves the trace, and near a step in the outline crosses back in).
  const ccwB = signedArea(B) > 0;
  const ownIn = sidePoints(B, true).reduce((sum, { p, u, l }) => {
    const outward: XY = ccwB ? [u[1], -u[0]] : [-u[1], u[0]];
    const q: XY = [p[0] + outward[0] * SAME_SIDE_M, p[1] + outward[1] * SAME_SIDE_M];
    return sum + (insideRing(p, T) && insideRing(q, T) && !crossesRing(p, q, T) ? l : 0);
  }, 0);
  return { sharedM2, wallsM: tracedIn - ownIn };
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

/** The house areas' faces for a result: the ones saved, else as the answers start them (as the takeoff does). */
export function houseFaces(r: RoofResult, saved: Pick<RoofChoices, 'excluded' | 'unmatchedOut'> | null | undefined, roles: unknown): Pick<RoofChoices, 'excluded' | 'unmatchedOut'> {
  if (saved) return saved;
  const structures = roofStructures(r);
  return startFaces(r, structures, structureRoles(r, structures, roles), 'house');
}

/**
 * Whether Measure can start on the traced outline (traceMeasurement) for a house area: only when the
 * area counts all of it. With a face left out (a garage answered Garage, a porch) or a part with no
 * roof data left out, the outline inside the walls is more than the area's number, and along a wall
 * shared with a neighbour no overhang is taken off: Measure then starts as usual.
 */
export function traceSeedsMeasure(traced: Pick<RoofResult, 'traced' | 'sharedWallM' | 'unmatchedM2'>, faces: Pick<RoofChoices, 'excluded' | 'unmatchedOut'>): boolean {
  return Boolean(traced.traced) && faces.excluded.length === 0 && !(faces.unmatchedOut && traced.unmatchedM2 > 0) && !(traced.sharedWallM > 0);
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


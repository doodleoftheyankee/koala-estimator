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
 *     along Google's cut, or was pulled in from it to the party wall, so it is not counted as an
 *     outside wall or taken off for the overhang.
 *   - Where Google's outline and its building differ (the outline takes in a strip of a neighbour's
 *     roof at the cut; elsewhere a little either way), the difference, for the part kept: of the
 *     neighbour's strip, what is still inside the traced outline, so it never comes off twice.
 *   - The outer sides of each face (the porch's, the garage's) where the traced outline still runs
 *     along them, and its ground still inside it, so a face left out still takes its sides off the
 *     wall run and its ground off the attic floor, but not a part the trace has left out already.
 *   - The part of the outline with no roof data is at most Google's own (a carport, a flat part):
 *     what the estimator added to the outline (an addition Google missed) counts, as it was drawn
 *     on purpose; Google's own part still follows its switch.
 * A side moved off Google's (by more than SAME_SIDE_M) is the estimator's: an outside wall.
 */
export function withTrace(r: RoofResult, traced: Pick<TracedOutline, 'ring' | 'by' | 'checked'> | null): RoofResult {
  if (!traced || traced.ring.length < 3) return r;
  const mark = { by: traced.by, checked: traced.checked };
  // Google's outline as tracing starts from it (none on a photo with no roof data).
  const start = r.outline.some((o) => o.length >= 3) ? startRing(r) : null;
  if (start && sameRing(start, traced.ring)) return { ...r, traced: mark };
  const origin = traced.ring[0]!;
  const T = toMeters(traced.ring, origin);
  const G = start ? toMeters(start, origin) : null;
  // Each face's outer sides (contract 1.3 marks the edges along the outline; before it, the sides
  // of the face's shape along Google's outline).
  const outer = new Map<string, XY[]>();
  for (const n of Object.keys(r.perimeterByFaceM)) {
    let pts = r.edges.filter((e) => e.onOutline && e.faces.includes(Number(n)) && e.path.length >= 2).flatMap((e) => samples(toMeters(e.path, origin), false));
    if (!pts.length && G) {
      const face = r.faces.find((f) => String(f.n) === n);
      pts = face && face.poly.length >= 3 ? samples(toMeters(face.poly, origin), true).filter((p) => distToRing(p, G) <= SAME_SIDE_M) : [];
    }
    outer.set(n, pts);
  }
  const googlePts = G ? samples(G, true) : [];
  // The share of Google's outline the trace still runs along: for anything with no shape of its own.
  const keptAll = keptShare(googlePts, T) ?? 0;
  const perimeterByFaceM = Object.fromEntries(Object.entries(r.perimeterByFaceM).map(([n, m]) => [n, m * (keptShare(outer.get(n) ?? [], T) ?? keptAll)]));
  // Google's outline and Google's building differ a little (the outline is traced on the photo's
  // pixels; at a neighbour's roof it is cut a little past the wall, and its length round is scaled to
  // the building).
  const over = G && r.footprintM2 > 0 ? Math.abs(signedArea(G)) - r.footprintM2 : 0;
  // The shared wall: Google's outline along no face's outer side (the cut at the neighbour's roof).
  // Google's outline runs past the party wall there onto the neighbour's roof: the strip inside each
  // side of the cut, as wide as the outline is bigger than the building (which no face's ground
  // counts). The traced outline keeps the shared wall where it still runs along the cut, or where a
  // side of it runs parallel to the cut between the cut and the party wall (or just past it): the
  // estimator pulled that side in to the wall.
  let sharedKept = 0;
  let width = 0;
  let strips: Array<{ box: XY[]; a: XY; u: XY; n: XY }> = [];
  if (r.sharedWallM > 0 && G) {
    const faceSides = [...outer.values()].flat();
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
      return { a, b, len, u, inward, cut, isCut: cut.length > pts.length / 2 };
    });
    const cutLen = sides.filter((x) => x.isCut).reduce((sum, x) => sum + x.len, 0);
    width = cutLen > 0 && over > 0 ? over / cutLen : 0;
    if (width > 0) {
      strips = sides.filter((x) => x.isCut).map(({ a, b, u, inward: n }) => ({ box: [a, b, [b[0] + n[0] * width, b[1] + n[1] * width], [a[0] + n[0] * width, a[1] + n[1] * width]], a, u, n }));
    }
    /** A traced side parallel to this side of the cut, met going in from p no further than the strip and SAME_SIDE_M past it. */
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
    const cut = sides.flatMap((x) => x.cut.map((p) => ({ p, along: x.isCut ? x : null })));
    sharedKept = cut.length ? cut.filter(({ p, along }) => distToRing(p, T) <= SAME_SIDE_M || (along !== null && pulledIn(p, along.u, along.inward))).length / cut.length : keptAll;
  }
  /** The area of `poly` inside `ring`, leaving out the neighbour's strip at the cut. */
  const insideM2 = (poly: readonly XY[], ring: readonly XY[]) => overlapM2(poly, ring) - strips.reduce((sum, s) => sum + overlapM2(clipConvex(poly, s.box), ring), 0);
  /** The length (m) of an outline's sides across the neighbour's strip (the front and back walls' ends there; not the party wall along it). */
  const acrossStrips = (ring: readonly XY[]) =>
    strips.reduce(
      (sum, { a, u, n }) =>
        sum +
        ring.reduce((len, c, i) => {
          const d = ring[(i + 1) % ring.length]!;
          const v: XY = [d[0] - c[0], d[1] - c[1]];
          const l = Math.hypot(v[0], v[1]);
          if (!l || Math.abs(u[0] * v[1] - u[1] * v[0]) <= PARALLEL_SIN * l) return len;
          // How far in from the cut each end is: the part from the cut to the strip's width is across it.
          const s0 = (c[0] - a[0]) * n[0] + (c[1] - a[1]) * n[1];
          const s1 = (d[0] - a[0]) * n[0] + (d[1] - a[1]) * n[1];
          const lo = Math.max(0, Math.min(s0, s1));
          const hi = Math.min(width, Math.max(s0, s1));
          return hi > lo ? len + (l * (hi - lo)) / Math.abs(s1 - s0) : len;
        }, 0),
      0,
    );
  // The difference stays with the part of Google's outline the trace keeps, so a corner nudged moves
  // the numbers only a little. At a twin's or a row house's cut, the strip comes off for what of it
  // is still inside the trace (a side pulled in to the party wall has left it out already), and the
  // little that is not the strip for the share of the rest of Google's outline still inside; the
  // length round likewise, by the front and back walls' ends still across the strip. With no strip,
  // for the cut kept. Elsewhere it is all round, for an outline that is mostly Google's still (none
  // for one drawn afresh).
  const kept = r.sharedWallM > 0 ? sharedKept : Math.max(0, Math.min(1, (keptAll - 0.5) / 0.5));
  const outlineP = G !== null && r.perimeterSource === 'outline' && r.perimeterM > 0;
  const overAllP = outlineP ? ringPerimeterM(start!) - r.perimeterM : 0;
  let overA = over * kept;
  let overP = overAllP * kept;
  if (strips.length && G) {
    const stripG = strips.reduce((sum, s) => sum + overlapM2(G, s.box), 0);
    const restG = Math.abs(signedArea(G)) - stripG;
    const share = restG > 0 ? insideM2(T, G) / restG : 0;
    overA = strips.reduce((sum, s) => sum + overlapM2(T, s.box), 0) + (over - stripG) * share;
    if (outlineP) overP = acrossStrips(T) + (overAllP - acrossStrips(G)) * share;
  }
  const footprintM2 = Math.max(0, Math.abs(signedArea(T)) - overA);
  const perimeterM = Math.max(0, ringPerimeterM(traced.ring) - overP);
  const ground = r.segments.reduce((sum, s) => sum + s.groundM2, 0);
  // Each face's ground still inside the trace, as its outer sides are above: a part the trace leaves
  // out is no longer in the footprint, so left out it takes off only what of it is still inside (its
  // shape inside the traced outline over its shape inside Google's).
  const shapes = new Map(r.faces.map((f) => [f.n, toMeters(f.poly, origin)]));
  const tracedGroundM2 = Object.fromEntries(
    r.segments.map((s) => {
      const poly = shapes.get(s.n);
      const was = poly ? (G ? insideM2(poly, G) : Math.abs(signedArea(poly))) : 0;
      const share = poly && was > MIN_FACE_M2 ? Math.max(0, Math.min(1, insideM2(poly, T) / was)) : keptAll;
      return [String(s.n), s.groundM2 * share];
    }),
  );
  const box = boxOf([...traced.ring, ...(r.box ? [r.box.sw, r.box.ne] : [])]);
  return {
    ...r,
    footprintM2,
    perimeterM,
    perimeterSource: 'outline',
    sharedWallM: Math.min(perimeterM, r.sharedWallM * sharedKept),
    perimeterByFaceM,
    tracedGroundM2,
    unmatchedM2: Math.min(r.unmatchedM2, Math.max(0, footprintM2 - ground)),
    outline: [traced.ring.map((p) => ({ ...p }))],
    box,
    traced: mark,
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


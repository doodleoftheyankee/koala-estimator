// Scratch harness (refuter): adversarial traces on the fixtures, the code's numbers on every surface,
// and what an estimator measuring on site would get (exact geometry on the traced outline).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compactTakeoff, roofFigures, takeoffSchema, SQFT_PER_M2, FT_PER_M, M_PER_IN, type LatLng, type RoofResult } from '../lookup';
import { lookupNumber } from '../apply';
import { roofStructures, startFaces, structureRoles } from '../structures';
import { fromMeters, startRing, toMeters, withTrace } from '../trace';
import { openingNumbers } from '../recent';
import { takeoffData } from '../roofing';
import type { AddedBuilding } from '../buildings';

export type XY = [number, number];
const root = join(import.meta.dirname, '..', '__fixtures__', 'roof-takeoff', 'v1.3');
export const fx = (name: string): RoofResult => compactTakeoff(takeoffSchema.parse(JSON.parse(readFileSync(join(root, name), 'utf8'))));
export const AT = new Date('2026-12-01T12:30:00.000Z');

export function frame(r: RoofResult) {
  const ring = startRing(r);
  const origin = ring[0]!;
  const xy = toMeters(ring, origin).map(([x, y]) => [x, y] as XY);
  return { ring, origin, xy, back: (pts: readonly XY[]) => fromMeters(pts, origin), m: (pts: readonly LatLng[]) => toMeters(pts, origin).map(([x, y]) => [x, y] as XY) };
}

export const area = (p: readonly XY[]) => {
  let s = 0;
  for (let i = 0; i < p.length; i++) {
    const a = p[i]!;
    const b = p[(i + 1) % p.length]!;
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
};
export const perim = (p: readonly XY[]) => p.reduce((s, a, i) => s + Math.hypot(p[(i + 1) % p.length]![0] - a[0], p[(i + 1) % p.length]![1] - a[1]), 0);

/** Keep the part of poly on the side of line a->b where side(p) >= 0 (left). */
export function clipHalf(poly: readonly XY[], a: XY, b: XY): XY[] {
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
function clipConvex(poly: readonly XY[], convex: readonly XY[]): XY[] {
  const c = area(convex) < 0 ? [...convex].reverse() : [...convex];
  let out: XY[] = [...poly];
  for (let i = 0; i < c.length && out.length; i++) out = clipHalf(out, c[i]!, c[(i + 1) % c.length]!);
  return out;
}
/** Area shared by two simple polygons (fan-triangulate q, clip p to each triangle). */
export function overlap(p: readonly XY[], q: readonly XY[]): number {
  if (p.length < 3 || q.length < 3) return 0;
  const pp = area(p) < 0 ? [...p].reverse() : [...p];
  let sum = 0;
  for (let i = 1; i + 1 < q.length; i++) {
    const tri: XY[] = [q[0]!, q[i]!, q[i + 1]!];
    const t = area(tri);
    if (t !== 0) sum += Math.sign(t) * area(clipConvex(pp, tri));
  }
  return Math.abs(area(q) < 0 ? -sum : sum);
}

/** Each side moved in by its own offset (corners where the moved lines meet). */
export function insetBy(xy: readonly XY[], off: readonly number[]): XY[] {
  const n = xy.length;
  const ccw = area(xy) > 0;
  const line = (i: number) => {
    const [x1, y1] = xy[i]!;
    const [x2, y2] = xy[(i + 1) % n]!;
    const len = Math.hypot(x2 - x1, y2 - y1) || 1;
    const nx = (ccw ? -(y2 - y1) : y2 - y1) / len;
    const ny = (ccw ? x2 - x1 : -(x2 - x1)) / len;
    return { p: [x1 + nx * off[i]!, y1 + ny * off[i]!] as XY, v: [x2 - x1, y2 - y1] as XY };
  };
  const out: XY[] = [];
  for (let i = 0; i < n; i++) {
    const a = line((i - 1 + n) % n);
    const b = line(i);
    const den = a.v[0] * b.v[1] - a.v[1] * b.v[0];
    if (Math.abs(den) < 1e-9) {
      out.push(b.p);
      continue;
    }
    const t = ((b.p[0] - a.p[0]) * b.v[1] - (b.p[1] - a.p[1]) * b.v[0]) / den;
    out.push([a.p[0] + t * a.v[0], a.p[1] + t * a.v[1]]);
  }
  return out;
}

/** Drop repeated / collinear corners. */
export function clean(p: readonly XY[]): XY[] {
  let out = p.filter((q, i) => Math.hypot(q[0] - p[(i + 1) % p.length]![0], q[1] - p[(i + 1) % p.length]![1]) > 1e-6);
  let changed = true;
  while (changed && out.length > 3) {
    changed = false;
    for (let i = 0; i < out.length; i++) {
      const a = out[(i - 1 + out.length) % out.length]!;
      const b = out[i]!;
      const c = out[(i + 1) % out.length]!;
      const cr = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
      if (Math.abs(cr) < 1e-7) {
        out = out.filter((_, j) => j !== i);
        changed = true;
        break;
      }
    }
  }
  return out;
}

export interface Party {
  /** A point on the real party wall line and its direction, with the building to the left. */
  a: XY;
  b: XY;
}

/**
 * What an estimator on site would get for the building the trace says: the trace cut at the real
 * party walls (the neighbour's roof is not the house), the walls moved in by the overhang except
 * along a party wall, and the faces left out taken off for what of them is inside the building.
 */
export function truth(T: readonly XY[], parties: readonly Party[], d: number, leftOut: ReadonlyArray<{ poly: XY[] | null; groundM2: number; ref: number }>) {
  let B: XY[] = area(T) < 0 ? [...T].reverse() : [...T];
  for (const p of parties) B = clipHalf(B, p.a, p.b);
  B = clean(B);
  const onParty = (i: number) => {
    const a = B[i]!;
    const b = B[(i + 1) % B.length]!;
    return parties.some((p) => {
      const L = Math.hypot(p.b[0] - p.a[0], p.b[1] - p.a[1]);
      const dist = (q: XY) => Math.abs((p.b[0] - p.a[0]) * (q[1] - p.a[1]) - (p.b[1] - p.a[1]) * (q[0] - p.a[0])) / L;
      return dist(a) < 1e-6 && dist(b) < 1e-6;
    });
  };
  const off = B.map((_, i) => (onParty(i) ? 0 : d));
  const W = insetBy(B, off);
  const A = Math.abs(area(B));
  const floorAll = Math.abs(area(W));
  let shared = 0;
  let run = 0;
  for (let i = 0; i < W.length; i++) {
    const len = Math.hypot(W[(i + 1) % W.length]![0] - W[i]![0], W[(i + 1) % W.length]![1] - W[i]![1]);
    if (onParty(i)) shared += Math.hypot(B[(i + 1) % B.length]![0] - B[i]![0], B[(i + 1) % B.length]![1] - B[i]![1]);
    else run += len;
  }
  const excl = leftOut.reduce((s, f) => s + (f.poly ? (f.groundM2 * overlap(f.poly, B)) / f.ref : f.groundM2), 0);
  return { B, A, P: perim(B), shared, floorAll, floor: floorAll * Math.max(0, 1 - excl / A), run, excl };
}

export interface Opts {
  roles?: Record<string, string>;
  buildings?: AddedBuilding[];
  excluded?: number[];
}

/** The code's numbers on every surface for a trace (null: Google's). */
export function code(google: RoofResult, ring: LatLng[] | null, o: Opts = {}) {
  const trace = ring ? { ring, by: 'Eddie', at: AT.toISOString(), checked: false } : null;
  const r = withTrace(google, trace);
  const st = roofStructures(r);
  const roles = structureRoles(r, st, o.roles ?? {});
  const start = startFaces(r, st, roles, 'house');
  const house = o.excluded ? { excluded: o.excluded, unmatchedOut: start.unmatchedOut } : start;
  const garage = startFaces(r, st, roles, 'garage');
  const f = roofFigures(r, { overhangIn: 12, ...house });
  const c = { overhangIn: 12, house, garage, buildings: o.buildings ?? [], wallSetup: { heightFt: 8, stories: 1, rimFloors: 1 } };
  const v = (x: ReturnType<typeof lookupNumber>) => (x.ok ? ('wallRunFt' in x ? x.wallRunFt : x.sqft) : NaN);
  const recent = openingNumbers(google, { overhangIn: 12, roles: o.roles ?? {}, faces: o.excluded ? { house } : {}, wastePct: null, trace, buildings: o.buildings ?? [] } as never);
  const paper = takeoffData(r, { overhangIn: 12, ...house }, 10, AT, { buildings: o.buildings ?? [] });
  return {
    r,
    house,
    footprintM2: r.footprintM2,
    perimeterM: r.perimeterM,
    sharedM: r.sharedWallM,
    unmatchedM2: r.unmatchedM2,
    dock: f.floorSqft,
    runFt: f.wallRunFt,
    excludedSqft: f.excludedSqft,
    use: v(lookupNumber(r, c, 'attic', 'floor')),
    walls: v(lookupNumber(r, c, 'walls', 'floor')),
    rim: v(lookupNumber(r, c, 'rim_joist', 'floor')),
    garage: v(lookupNumber(r, c, 'garage', 'floor')),
    recent: recent.atticFloorSqft,
    paper: paper.atticFloorSqft,
    paperRun: paper.wallRunFt,
  };
}

export const D = 12 * M_PER_IN;
export { SQFT_PER_M2, FT_PER_M };

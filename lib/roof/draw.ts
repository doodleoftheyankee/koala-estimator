// What goes on the aerial photo, in the photo's own 640 x 640 frame: the roof faces (the ones left
// out shaded), the outline, the roof edges in their colours and each face's number. The screen
// draws these shapes as SVG (app/field/measure/roof/RoofMap); the printed report paints them onto
// a canvas with paintRoofMap. Both take their colours and line widths from ./mapStyle. mapShapes
// and faceAt are pure; paintRoofMap needs only a 2D canvas context.
import { FT_PER_M, MAP_SIZE, mapFrame, mapZoom, type EdgeType, type OrthoPhoto, type RoofEdge, type RoofResult, type RoofSegment } from './lookup';
import { EDGE_INFO } from './roofing';
import { cased, edgeColor, edgeLine, MAP_COLORS, MAP_LINES } from './mapStyle';

export { cased, EDGE_STYLE, edgeColor, edgeLine, MAP_COLORS, MAP_LINES } from './mapStyle';

export interface Pt {
  x: number;
  y: number;
}

export interface MapShapes {
  zoom: number;
  /** Each face's shape; `out` = left out (shaded). */
  faces: Array<{ n: number; pts: Pt[]; out: boolean }>;
  outline: Pt[][];
  /** Each roof edge with its true length (along the slope), in feet. */
  edges: Array<{ type: EdgeType; pts: Pt[]; ft: number }>;
  /** Where each face's number goes: inside its shape (labelPoint), or Google's middle of the face. */
  labels: Array<{ n: number; at: Pt; out: boolean }>;
  /** Where Google placed the address (or the spot looked up). */
  point: Pt;
  /**
   * How much to enlarge the middle of the photo so a small roof fills it (1 to 2): the photo is
   * at most Google's closest zoom, where a small house is only a fifth of it wide. For a square
   * picture centred on the photo (the printed report); the screen fits its own frame (mapView).
   */
  magnify: number;
  /** The box around everything drawn for the roof (not the address point); null with nothing to draw. */
  box: FrameBox | null;
  /**
   * Where Google's own photo (contract 1.3, the one the roof was measured on) sits on the frame: by
   * its outer edges, as the map photo is drawn (Web Mercator is linear in latitude to well under a
   * millimeter over a house lot). Null without one (a v1.2 answer: the map photo is the base).
   */
  photo: FrameBox | null;
}

/** A box in the 640 frame. */
export interface FrameBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** The roof's farthest point from the middle of the photo may reach this share of the half-width once enlarged. */
export const FILL = 0.85;
export const MAX_MAGNIFY = 2;

/** The aerial photo behind a result (the app's own signed-in proxy, so a canvas can use it). */
export function satelliteUrl(r: Pick<RoofResult, 'center' | 'box'>): string {
  return `/api/roof/satellite?${new URLSearchParams({ lat: String(r.center.lat), lng: String(r.center.lng), zoom: String(mapZoom(r.box)) })}`;
}

/** Whether a point is inside a shape (even-odd rule). */
export function insideShape(pts: readonly Pt[], p: Pt): boolean {
  let hit = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i]!;
    const b = pts[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < a.x + ((p.y - a.y) * (b.x - a.x)) / (b.y - a.y)) hit = !hit;
  }
  return hit;
}

/**
 * Where a face's number goes: the middle of its area when that is inside it, else the middle of the
 * widest run across the shape at a few heights (a face with a notch, like an L or a dormer cut-out,
 * whose middle falls on another face).
 */
export function labelPoint(pts: readonly Pt[]): Pt {
  const average = pts.reduce((a, p) => ({ x: a.x + p.x / pts.length, y: a.y + p.y / pts.length }), { x: 0, y: 0 });
  if (pts.length < 3) return average;
  let twice = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[j]!;
    const b = pts[i]!;
    const cross = a.x * b.y - b.x * a.y;
    twice += cross;
    cx += (a.x + b.x) * cross;
    cy += (a.y + b.y) * cross;
  }
  const middle = Math.abs(twice) > 1e-9 ? { x: cx / (3 * twice), y: cy / (3 * twice) } : average;
  if (insideShape(pts, middle)) return middle;
  const ys = pts.map((p) => p.y);
  const [top, bottom] = [Math.min(...ys), Math.max(...ys)];
  let best: { at: Pt; width: number } | null = null;
  for (const y of [middle.y, ...[0.2, 0.35, 0.5, 0.65, 0.8].map((k) => top + k * (bottom - top))]) {
    const xs: number[] = [];
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const a = pts[i]!;
      const b = pts[j]!;
      if (a.y > y !== b.y > y) xs.push(a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y));
    }
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const width = xs[k + 1]! - xs[k]!;
      if (!best || width > best.width) best = { at: { x: (xs[k]! + xs[k + 1]!) / 2, y }, width };
    }
  }
  return best?.at ?? middle;
}

/**
 * What mapShapes reads of a lookup: a whole RoofResult, or the part of one the tech sheet's Roof card
 * is sent to paint its picture from (lib/roof/jobCard RoofDrawing).
 */
export type MapSource = Pick<RoofResult, 'center' | 'box' | 'point' | 'outline' | 'faces'> & {
  edges: ReadonlyArray<Pick<RoofEdge, 'type' | 'path' | 'lengthM'>>;
  segments: ReadonlyArray<Pick<RoofSegment, 'n' | 'center'>>;
  photo?: Pick<OrthoPhoto, 'bounds'> | null;
};

export function mapShapes(r: MapSource, excluded: readonly number[]): MapShapes {
  const zoom = mapZoom(r.box);
  const view = mapFrame(r.center, zoom);
  const out = new Set(excluded);
  const faces = r.faces.map((f) => ({ n: f.n, pts: f.poly.map(view.toPx), out: out.has(f.n) }));
  const shaped = new Set(r.faces.map((f) => f.n));
  const outline = r.outline.map((ring) => ring.map(view.toPx));
  const edges = r.edges.filter((e) => e.path.length >= 2 && EDGE_INFO[e.type]).map((e) => ({ type: e.type, pts: e.path.map(view.toPx), ft: e.lengthM * FT_PER_M }));
  const labels = [
    ...faces.map((f) => ({ n: f.n, at: labelPoint(f.pts), out: f.out })),
    ...r.segments.filter((s) => !shaped.has(s.n) && s.center).map((s) => ({ n: s.n, at: view.toPx(s.center!), out: out.has(s.n) })),
  ];
  const half = MAP_SIZE / 2;
  const drawn = [...outline.flat(), ...faces.flatMap((f) => f.pts), ...edges.flatMap((e) => e.pts), ...labels.map((l) => l.at)];
  const reach = Math.max(0, ...drawn.map((p) => Math.max(Math.abs(p.x - half), Math.abs(p.y - half))));
  const magnify = reach > 0 ? Math.max(1, Math.min(MAX_MAGNIFY, (FILL * half) / reach)) : 1;
  const xs = drawn.map((p) => p.x);
  const ys = drawn.map((p) => p.y);
  const box = drawn.length ? { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) } : null;
  return { zoom, faces, outline, edges, labels, point: view.toPx(r.point), magnify, box, photo: r.photo ? photoBox(r.photo.bounds, view.toPx) : null };
}

/** A photo's outer edges (south-west and north-east corners) as a box on the frame. */
function photoBox(b: NonNullable<RoofResult['photo']>['bounds'], toPx: (p: { lat: number; lng: number }) => Pt): FrameBox {
  const nw = toPx({ lat: b.ne.lat, lng: b.sw.lng });
  const se = toPx({ lat: b.sw.lat, lng: b.ne.lng });
  return { x0: nw.x, y0: nw.y, x1: se.x, y1: se.y };
}

/** How far a point is from a shape's sides (0 on a side). */
function distanceToSides(pts: readonly Pt[], p: Pt): number {
  let best = Infinity;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[j]!;
    const b = pts[i]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    const t = len2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2)) : 0;
    best = Math.min(best, Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy)));
  }
  return best;
}

/**
 * The face a tap on the photo is for: the face the point is inside, else the nearest face whose
 * side is within `pad` (in the same units as the points; a small face is hard to hit with a finger),
 * else null. Faces without a shape can't be tapped (their row in the list can).
 */
export function faceAt(faces: ReadonlyArray<{ n: number; pts: readonly Pt[] }>, p: Pt, pad = 0): number | null {
  const shaped = faces.filter((f) => f.pts.length >= 3);
  const inside = shaped.filter((f) => insideShape(f.pts, p));
  // Faces can overlap a little where Google's shapes meet: the smallest one under the finger wins.
  if (inside.length) return inside.sort((a, b) => shapeArea(a.pts) - shapeArea(b.pts) || a.n - b.n)[0]!.n;
  let best: { n: number; d: number } | null = null;
  for (const f of shaped) {
    const d = distanceToSides(f.pts, p);
    if (d <= pad && (!best || d < best.d || (d === best.d && f.n < best.n))) best = { n: f.n, d };
  }
  return best?.n ?? null;
}

/** The area of a shape (any winding). */
export function shapeArea(pts: readonly Pt[]): number {
  let twice = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) twice += pts[j]!.x * pts[i]!.y - pts[i]!.x * pts[j]!.y;
  return Math.abs(twice) / 2;
}

/** SVG points attribute for a list of points. */
export const svgPoints = (pts: readonly Pt[]) => pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');

/**
 * Paints the photo and the shapes onto a square canvas `size` pixels wide (the printed report).
 * Without a photo, a dark square stands in. `opts.photo` is Google's own photo (contract 1.3),
 * painted where it sits (s.photo) over the map photo, under the lines. `font` is the family for the
 * face numbers (the report passes the app's number face, Archivo, once it has loaded).
 */
export function paintRoofMap(
  g: CanvasRenderingContext2D,
  size: number,
  s: MapShapes,
  img: CanvasImageSource | null,
  opts: { edges?: boolean; font?: string; photo?: CanvasImageSource | null } = {},
): void {
  const k = size / MAP_SIZE;
  const C = MAP_COLORS;
  const PRINT = MAP_LINES.print;
  const outlineLine = cased(PRINT.outline);
  g.save();
  g.setTransform(k, 0, 0, k, 0, 0);
  g.fillStyle = C.casing;
  g.fillRect(0, 0, MAP_SIZE, MAP_SIZE);
  // Enlarged about the middle, like the photo on screen; lines and labels keep their size.
  const m = s.magnify;
  g.translate((MAP_SIZE / 2) * (1 - m), (MAP_SIZE / 2) * (1 - m));
  g.scale(m, m);
  if (img) g.drawImage(img, 0, 0, MAP_SIZE, MAP_SIZE);
  if (opts.photo && s.photo) g.drawImage(opts.photo, s.photo.x0, s.photo.y0, s.photo.x1 - s.photo.x0, s.photo.y1 - s.photo.y0);
  const path = (pts: readonly Pt[], close: boolean) => {
    g.beginPath();
    pts.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
    if (close) g.closePath();
  };
  // Faces left out: shaded and hatched.
  for (const f of s.faces) {
    if (!f.out || f.pts.length < 3) continue;
    const xs = f.pts.map((p) => p.x);
    const ys = f.pts.map((p) => p.y);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    g.save();
    path(f.pts, true);
    g.fillStyle = C.leftOut;
    g.fill();
    g.clip();
    g.strokeStyle = C.hatch;
    g.lineWidth = PRINT.hatch / m;
    for (let x = x0 - (y1 - y0); x < x1; x += PRINT.hatchGap / m) {
      g.beginPath();
      g.moveTo(x, y1);
      g.lineTo(x + (y1 - y0), y0);
      g.stroke();
    }
    g.restore();
  }
  g.lineJoin = 'round';
  g.lineCap = 'round';
  for (const ring of s.outline) {
    path(ring, true);
    g.strokeStyle = C.casing;
    g.lineWidth = outlineLine.casing / m;
    g.stroke();
    g.strokeStyle = C.light;
    g.lineWidth = outlineLine.line / m;
    g.stroke();
  }
  if (opts.edges !== false) {
    // Each type drawn its own way as on screen (solid, heavier, dashes or dots: EDGE_STYLE), on a solid casing.
    for (const e of s.edges) {
      const line = edgeLine(e.type, PRINT.edge);
      path(e.pts, false);
      g.setLineDash([]);
      g.lineCap = 'round';
      g.strokeStyle = C.casing;
      g.lineWidth = line.casing / m;
      g.stroke();
      g.setLineDash(line.dash ? line.dash.map((d) => d / m) : []);
      g.lineCap = line.cap;
      g.strokeStyle = edgeColor(e.type);
      g.lineWidth = line.line / m;
      g.stroke();
    }
    g.setLineDash([]);
    g.lineCap = 'round';
  }
  g.font = `800 ${PRINT.font / m}px ${opts.font ?? 'system-ui, sans-serif'}`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  for (const l of s.labels) {
    g.beginPath();
    g.arc(l.at.x, l.at.y, PRINT.label / m, 0, Math.PI * 2);
    g.fillStyle = l.out ? C.light : C.casing;
    g.fill();
    g.lineWidth = PRINT.ring / m;
    g.strokeStyle = l.out ? C.casing : C.light;
    g.stroke();
    g.fillStyle = l.out ? C.casing : C.light;
    g.fillText(String(l.n), l.at.x, l.at.y + 1 / m);
  }
  g.restore();
}

// Where the square-feet pills go on the aerial photo (the Insulation view): one pill per face,
// inside the face, nudged off any line it would cover (roof edges, the outline, other faces'
// sides) and never on another pill. A part of the roof drawn whole (a lower roof waiting for its
// answer, a garage) has one pill for all its faces. A face too small at this zoom for a pill of its
// own is hidden until the estimator zooms in, never added to another face's pill (a wing's square
// feet on a main face reads as that face's size); small faces of a group that touch each other and
// have no pill share one. Pure and deterministic: the same faces and scale always give the same
// layout, whatever order they come in.
import { roundSqft, SQFT_PER_M2, type RoofResult } from './lookup';
import { insideShape, labelPoint, type MapShapes, type Pt } from './draw';
import { sharedSide } from './structures';

export interface PillFace {
  n: number;
  /** The face's shape in the photo's 640 frame; [] when Google sent no shape. */
  pts: readonly Pt[];
  /** Where the pill goes with no shape (Google's middle of the face). */
  at?: Pt | null;
  /** What the pill says: ground square feet. */
  value: number;
  /** Faces of one group (a structure, kept or left out) may share a pill; default: the face alone. */
  group?: string;
  /** The group is drawn whole: one pill for all its faces (set on each of them). */
  whole?: boolean;
}

export interface PillOptions {
  /** Screen pixels per unit of the 640 frame: the photo's width / 640 × magnify × zoom (frameScale). */
  scale: number;
  /** Roof edges (open lines) on the photo, in the 640 frame. */
  edges?: ReadonlyArray<readonly Pt[]>;
  /** The outline rings (closed). */
  outline?: ReadonlyArray<readonly Pt[]>;
  /** The pill's words for a value and the faces it counts (default: "1,970"). */
  format?: (value: number, faces: readonly number[]) => string;
  /** Pill height, width of a character and side padding, in screen pixels. */
  heightPx?: number;
  charPx?: number;
  padPx?: number;
  /** Space kept clear around a pill: from lines and from other pills (screen pixels). */
  clearPx?: number;
  /** A face smaller than this on screen (px²) has no pill of its own. */
  minFacePx?: number;
  /** Boxes no pill may touch (in the 640 frame): the chips in the photo's corners. */
  avoid?: ReadonlyArray<Rect>;
}

export interface Pill {
  /** "f3", or "g:<group>" for a pill placed for a whole group. */
  key: string;
  /** The faces it counts: its own first, then those merged into it. */
  faces: number[];
  value: number;
  text: string;
  /** Its middle, in the 640 frame. */
  at: Pt;
  /** Its size on screen (pixels). */
  w: number;
  h: number;
}

export interface PillLayout {
  pills: Pill[];
  /** Faces with no pill at this zoom (counted in no pill). */
  hidden: number[];
}

export const PILL_DEFAULTS = { heightPx: 20, charPx: 7.5, padPx: 7, clearPx: 3, minFacePx: 500 } as const;

/** Screen pixels per unit of the 640 frame for a photo `widthPx` wide, enlarged by `magnify` and zoomed by `zoom`. */
export const frameScale = (widthPx: number, magnify = 1, zoom = 1) => (widthPx / 640) * magnify * zoom;

const comma = (n: number) => n.toLocaleString('en-US');
/** "1,970": ground square feet to ten, as the readout rounds. */
export const pillText = (sqft: number) => comma(roundSqft(sqft));

export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
type Seg = readonly [Pt, Pt];

const rectAt = (c: Pt, w: number, h: number, pad = 0): Rect => ({ x0: c.x - w / 2 - pad, x1: c.x + w / 2 + pad, y0: c.y - h / 2 - pad, y1: c.y + h / 2 + pad });
const overlaps = (a: Rect, b: Rect) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

/** Whether a line segment touches a rectangle (Liang-Barsky clipping). */
export function segmentHitsRect(a: Pt, b: Pt, r: Rect): boolean {
  let t0 = 0;
  let t1 = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  for (const [p, q] of [
    [-dx, a.x - r.x0],
    [dx, r.x1 - a.x],
    [-dy, a.y - r.y0],
    [dy, r.y1 - a.y],
  ] as const) {
    if (p === 0) {
      if (q < 0) return false;
    } else {
      const t = q / p;
      if (p < 0) t0 = Math.max(t0, t);
      else t1 = Math.min(t1, t);
      if (t0 > t1) return false;
    }
  }
  return true;
}

const segments = (pts: readonly Pt[], closed: boolean): Seg[] => {
  const out: Seg[] = [];
  for (let i = 0; i + 1 < pts.length; i++) out.push([pts[i]!, pts[i + 1]!]);
  if (closed && pts.length > 2) out.push([pts.at(-1)!, pts[0]!]);
  return out;
};

const area = (pts: readonly Pt[]) => {
  let twice = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) twice += pts[j]!.x * pts[i]!.y - pts[i]!.x * pts[j]!.y;
  return Math.abs(twice) / 2;
};

/** Candidate middles around `start`: itself, then rings further out, in a fixed order. */
function* around(start: Pt, reach: number): Generator<Pt> {
  yield start;
  const step = Math.max(2, reach / 24);
  for (let r = step; r <= reach + 1e-9; r += step) {
    const n = Math.max(8, Math.round((2 * Math.PI * r) / step));
    for (let k = 0; k < n; k++) {
      // Up, down, left, right first on each ring (k = 0 is straight up), so a nudge is the smallest move.
      const a = -Math.PI / 2 + (2 * Math.PI * k) / n;
      yield { x: start.x + r * Math.cos(a), y: start.y + r * Math.sin(a) };
    }
  }
}

interface Face {
  n: number;
  group: string;
  whole: boolean;
  value: number;
  /** In screen pixels. */
  pts: Pt[];
  start: Pt;
  areaPx: number;
  sides: Seg[];
}

/**
 * The pills for these faces at this scale. Bigger faces are placed first. A face's pill sits inside
 * its own shape, clear of every line (roof edges, the outline, every face's sides) and of the pills
 * already placed, as near its label point as it can. A face that is too small or finds no room
 * gives its value to the nearest pill of its group; if its group has none, the group gets one pill
 * anywhere inside its faces (the sides between them may be under it); else the face is hidden.
 */
export function placePills(input: readonly PillFace[], o: PillOptions): PillLayout {
  const opt = { ...PILL_DEFAULTS, ...o };
  const format = o.format ?? pillText;
  const s = opt.scale;
  const px = (p: Pt): Pt => ({ x: p.x * s, y: p.y * s });
  const faces: Face[] = [...input]
    .sort((a, b) => a.n - b.n)
    .map((f) => {
      const pts = f.pts.length >= 3 ? f.pts.map(px) : [];
      const start = pts.length ? labelPoint(pts) : f.at ? px(f.at) : null;
      return start ? { n: f.n, group: f.group ?? `f${f.n}`, whole: Boolean(f.whole), value: f.value, pts, start, areaPx: pts.length ? area(pts) : Infinity, sides: segments(pts, true) } : null;
    })
    .filter((f): f is Face => f !== null);
  const noPlace = input.filter((f) => !faces.some((x) => x.n === f.n)).map((f) => f.n);
  const lines: Seg[] = [...(o.edges ?? []).flatMap((e) => segments(e.map(px), false)), ...(o.outline ?? []).flatMap((ring) => segments(ring.map(px), true))];
  const allSides = faces.flatMap((f) => f.sides.map((seg) => ({ n: f.n, group: f.group, seg })));
  const size = (text: string) => ({ w: Math.max(opt.heightPx * 1.6, text.length * opt.charPx + 2 * opt.padPx), h: opt.heightPx });

  const placed: Array<{ pill: Pill; rect: Rect; home: Face[]; screen: Pt }> = [];
  const avoid = (o.avoid ?? []).map((r) => ({ x0: r.x0 * s, y0: r.y0 * s, x1: r.x1 * s, y1: r.y1 * s }));
  const clearOf = (c: Pt, w: number, h: number, walls: readonly Seg[], skip?: Pill) => {
    const r = rectAt(c, w, h, opt.clearPx);
    if (avoid.some((a) => overlaps(r, a))) return false;
    if (walls.some(([a, b]) => segmentHitsRect(a, b, r))) return false;
    const own = rectAt(c, w, h, opt.clearPx / 2);
    return placed.every((p) => p.pill === skip || !overlaps(own, rectAt(p.screen, p.pill.w, p.pill.h, opt.clearPx / 2)));
  };
  /** The nearest spot for a pill of size w x h to `start` with its middle in one of `home`, clear of `walls`. */
  const spot = (start: Pt, w: number, h: number, home: readonly Face[], walls: readonly Seg[], skip?: Pill): Pt | null => {
    const shaped = home.filter((f) => f.pts.length);
    let reach = 3 * opt.heightPx;
    if (shaped.length) {
      const xs = shaped.flatMap((f) => f.pts.map((p) => p.x));
      const ys = shaped.flatMap((f) => f.pts.map((p) => p.y));
      reach = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
    }
    for (const c of around(start, reach)) {
      if (shaped.length && !shaped.some((f) => insideShape(f.pts, c))) continue;
      if (clearOf(c, w, h, walls, skip)) return c;
    }
    return null;
  };
  const toFrame = (p: Pt): Pt => ({ x: p.x / s, y: p.y / s });
  const wallsFor = (group: string, sharedOk: boolean) => [...lines, ...allSides.filter((x) => !(sharedOk && x.group === group)).map((x) => x.seg)];

  const hidden: number[] = [...noPlace];
  /** One pill for these faces of a group, inside any of them (the sides between them may be under it); false when there is no room. */
  const groupPill = (group: string, members: readonly Face[]): boolean => {
    const value = members.reduce((sum, f) => sum + f.value, 0);
    const biggest = [...members].sort((a, b) => b.areaPx - a.areaPx || a.n - b.n)[0]!;
    const ns = [biggest.n, ...members.filter((f) => f !== biggest).map((f) => f.n)];
    const text = format(value, ns);
    const { w, h } = size(text);
    const mine = new Set(members.map((f) => f.n));
    const walls = [...lines, ...allSides.filter((x) => !mine.has(x.n)).map((x) => x.seg)];
    const at = spot(biggest.start, w, h, members, walls);
    if (!at) return false;
    placed.push({ pill: { key: `g:${group}${members.length < faces.filter((f) => f.group === group).length ? `:${biggest.n}` : ''}`, faces: ns, value, text, at: toFrame(at), w, h }, rect: rectAt(at, w, h), home: [...members], screen: at });
    return true;
  };

  // A part drawn whole first: one pill for all its faces.
  const wholeGroups = [...new Set(faces.filter((f) => f.whole).map((f) => f.group))].sort();
  for (const group of wholeGroups) {
    const members = faces.filter((f) => f.group === group);
    if (!groupPill(group, members)) hidden.push(...members.map((f) => f.n));
  }

  const order = [...faces].filter((f) => !f.whole).sort((a, b) => b.areaPx - a.areaPx || a.n - b.n);
  const pending: Face[] = [];
  for (const f of order) {
    const text = format(f.value, [f.n]);
    const { w, h } = size(text);
    const at = f.areaPx >= opt.minFacePx ? spot(f.start, w, h, [f], wallsFor(f.group, false)) : null;
    if (!at) {
      pending.push(f);
      continue;
    }
    placed.push({ pill: { key: `f${f.n}`, faces: [f.n], value: f.value, text, at: toFrame(at), w, h }, rect: rectAt(at, w, h), home: [f], screen: at });
  }

  // The faces with no pill of their own: those of a group that touch each other share one (two
  // sides of a small dormer); the rest are hidden until the photo is zoomed in.
  const touch = (a: Face, b: Face) => a.pts.length > 0 && b.pts.length > 0 && sharedSide(a.pts, b.pts, 2) >= 4;
  const left = new Set(pending);
  for (const f of pending) {
    if (!left.has(f)) continue;
    const cluster = [f];
    left.delete(f);
    for (let i = 0; i < cluster.length; i++) {
      for (const g of [...left]) {
        if (g.group === f.group && touch(cluster[i]!, g)) {
          cluster.push(g);
          left.delete(g);
        }
      }
    }
    if (cluster.length < 2 || !groupPill(f.group, cluster.sort((a, b) => a.n - b.n))) hidden.push(...cluster.map((x) => x.n));
  }
  return { pills: placed.map((p) => p.pill).sort((a, b) => a.faces[0]! - b.faces[0]!), hidden: hidden.sort((a, b) => a - b) };
}

/**
 * The faces of a result as pills: each face's shape on the photo and its square feet, `per` square
 * feet for each m² of it seen from above (its ground square feet by default; the screen passes
 * lib/roof/lookup floorPerGround, so a face's pill is its share of the floor inside the walls and the
 * faces counted add up to the attic floor). `group` puts faces in groups that may share a pill
 * (their structure and whether they count).
 */
export function pillFaces(r: Pick<RoofResult, 'segments'>, shapes: Pick<MapShapes, 'faces' | 'labels'>, group?: (n: number) => string, per: number = SQFT_PER_M2): PillFace[] {
  const shape = new Map(shapes.faces.map((f) => [f.n, f.pts]));
  const label = new Map(shapes.labels.map((l) => [l.n, l.at]));
  return r.segments
    .filter((s) => shape.has(s.n) || label.has(s.n))
    .map((s) => ({ n: s.n, pts: shape.get(s.n) ?? [], at: label.get(s.n) ?? null, value: s.groundM2 * per, ...(group ? { group: group(s.n) } : {}) }));
}

// ---------------------------------------------------------------------------------------------
// The lengths on the roof edges (the Edges view)
// ---------------------------------------------------------------------------------------------

export interface EdgeLabelInput {
  key: string;
  /** The edge's line in the 640 frame. */
  pts: readonly Pt[];
  /** What it says ("50 ft"). */
  text: string;
}

export interface EdgeLabel {
  key: string;
  text: string;
  /** Its middle, on its line, in the 640 frame. */
  at: Pt;
  /** Its size on screen (pixels). */
  w: number;
  h: number;
}

export const EDGE_LABEL_DEFAULTS = { heightPx: 18, charPx: 7, padPx: 5, clearPx: 2 } as const;

/** The point halfway along a line (by length), or null for a line of no length. */
export function midway(pts: readonly Pt[]): Pt | null {
  const lens = pts.slice(1).map((p, i) => Math.hypot(p.x - pts[i]!.x, p.y - pts[i]!.y));
  const total = lens.reduce((a, b) => a + b, 0);
  if (!(total > 0)) return null;
  let left = total / 2;
  for (let i = 0; i < lens.length; i++) {
    if (left <= lens[i]! || i === lens.length - 1) {
      const t = lens[i]! > 0 ? Math.min(1, left / lens[i]!) : 0;
      return { x: pts[i]!.x + t * (pts[i + 1]!.x - pts[i]!.x), y: pts[i]!.y + t * (pts[i + 1]!.y - pts[i]!.y) };
    }
    left -= lens[i]!;
  }
  return null;
}

/**
 * Each edge's length on its own line, halfway along it, where it fits: a label is left off an edge
 * shorter on screen than the label itself, and off one whose label would sit on a label already
 * placed (the longer edges are labelled first). Zooming in brings the short ones back. Pure and
 * deterministic, whatever order the edges come in.
 */
export function placeEdgeLabels(edges: readonly EdgeLabelInput[], o: { scale: number; heightPx?: number; charPx?: number; padPx?: number; clearPx?: number }): EdgeLabel[] {
  const opt = { ...EDGE_LABEL_DEFAULTS, ...o };
  const s = opt.scale;
  const lengthPx = (pts: readonly Pt[]) => pts.slice(1).reduce((sum, p, i) => sum + Math.hypot(p.x - pts[i]!.x, p.y - pts[i]!.y), 0) * s;
  const order = [...edges].map((e) => ({ e, len: lengthPx(e.pts) })).sort((a, b) => b.len - a.len || (a.e.key < b.e.key ? -1 : a.e.key > b.e.key ? 1 : 0));
  const placed: Array<{ label: EdgeLabel; rect: Rect }> = [];
  for (const { e, len } of order) {
    const w = Math.max(opt.heightPx * 1.6, e.text.length * opt.charPx + 2 * opt.padPx);
    const h = opt.heightPx;
    if (len < w + 6) continue;
    const at = midway(e.pts);
    if (!at) continue;
    const rect = rectAt({ x: at.x * s, y: at.y * s }, w, h, opt.clearPx);
    if (placed.some((p) => overlaps(rect, p.rect))) continue;
    placed.push({ label: { key: e.key, text: e.text, at, w, h }, rect });
  }
  return placed.map((p) => p.label).sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

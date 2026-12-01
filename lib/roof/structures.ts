// Roof faces grouped into structures (the main roof, each lower roof, a porch or flat part, the
// parts of the outline with no roof data), each with a role the estimator gives it: over the attic,
// living space, a garage, left out, or not answered yet. A lower pitched roof (a garage, a porch or
// an addition) is the biggest over-count in the attic floor, so it starts "not answered": it is
// kept out of the numbers and Use waits for one tap. Pure (no network, no DOM).
//
// Grouping: faces joined by a ridge, hip, valley or pitch break are one structure; a step or
// headwall (a roof meeting a wall) never joins. Roof Takeoff's "lower" flag (well below the main
// roof) always splits, so a garage tied into the house by a valley is still its own structure.
// Where Roof Takeoff sent no edge between two faces, faces whose shapes share a side join when they
// are alike (both lower or not, both low slope or not); faces with no edge and no shape at all join
// the others like them. Each structure's share of the attic floor and roof deck is worked out so the
// structures add up to the headline numbers exactly.
import { floorPerGround, mainPitch, roofFigures, roundSqft, showUnmatched, SQFT_PER_M2, type EdgeType, type FaceGroup, type LatLng, type RoofChoices, type RoofResult, type RoofSegment } from './lookup';
import { heightsFor, type StructureHeights } from './extras';

export const STRUCTURE_ROLES = ['attic', 'living', 'garage', 'out', 'unanswered'] as const;
/**
 * What is under a structure. attic: an attic over the house (counted). living: living space under a
 * lower roof (counted like the attic). garage: a garage (out of the house numbers; the Garage
 * ceiling). out: nothing to insulate (a porch, a carport). unanswered: a lower roof nobody has
 * answered yet (out of the numbers; Use and Start wait for it).
 */
export type StructureRole = (typeof STRUCTURE_ROLES)[number];

/** main: the biggest roof that isn't lower. lower: a lower pitched roof. porch: a low-slope part. part: another roof at the main height. unmatched: outline with no roof data. */
export type StructureKind = 'main' | 'lower' | 'porch' | 'part' | 'unmatched';

/** Edge types that join the faces on each side into one structure. */
export const JOIN_EDGES: ReadonlySet<EdgeType> = new Set<EdgeType>(['ridge', 'hip', 'valley', 'break']);
/** Edge types where a roof meets a wall: they never join, and they keep two faces from joining by shape. */
export const SPLIT_EDGES: ReadonlySet<EdgeType> = new Set<EdgeType>(['step', 'headwall']);

/** The id of the "Parts with no roof data" pseudo-structure. */
export const UNMATCHED_ID = 'unmatched';
/** A lower pitched roof smaller than this (m², seen from above: a bay window, an entry hood) is counted as today, with no question. */
export const MIN_QUESTION_M2 = 5;
/** Two face shapes this close (meters) along a side touch. */
const TOUCH_M = 0.5;
/** ...for at least this length (meters) of side. */
const SHARED_SIDE_M = 1;

export interface RoofStructure {
  /** Stable for a result: "f" and the face numbers ("f3-4"), or "unmatched". */
  id: string;
  kind: StructureKind;
  /** "Main roof", "Lower roof" ("Lower roof 2" when there are more), "Porch or flat roof", "Roof part", "Parts with no roof data". */
  name: string;
  /** Face numbers, ascending ([] for the parts with no roof data). */
  faces: number[];
  /** Roof Takeoff marks its faces well below the main roof (v1 answers never do). */
  lower: boolean;
  /** Low slope (under 2/12) over most of its ground: a porch or a flat roof. */
  flat: boolean;
  /** Seen from above (m²): its faces' ground, or the outline with no roof data. */
  groundM2: number;
  /** Roof surface (m²); 0 for the parts with no roof data. */
  areaM2: number;
  /** Its main rise per 12 (as mainPitch), or null with no faces. */
  rise: number | null;
  /** Shown with its own switch. The parts with no roof data only when the app offers that switch today (showUnmatched). */
  offered: boolean;
  /**
   * Its eave and ridge heights above the ground from Google's surface heights (contract 1.3): its
   * stories and the most headroom an attic under it can have. Missing when Google didn't measure them.
   */
  heights?: StructureHeights;
}

type Rec = Pick<RoofResult, 'segments' | 'edges' | 'faces' | 'center' | 'unmatchedM2' | 'footprintM2' | 'defaultExcluded' | 'heights'>;

// ---------------------------------------------------------------------------------------------
// Grouping
// ---------------------------------------------------------------------------------------------

class UnionFind {
  private parent = new Map<number, number>();
  constructor(items: readonly number[]) {
    for (const n of items) this.parent.set(n, n);
  }
  find(n: number): number {
    let root = n;
    while (this.parent.get(root) !== root) root = this.parent.get(root)!;
    // Path compression.
    let cur = n;
    while (cur !== root) {
      const next = this.parent.get(cur)!;
      this.parent.set(cur, root);
      cur = next;
    }
    return root;
  }
  /** Joins two sets; the smaller face number is the root, so the result never depends on the order. */
  union(a: number, b: number): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra === rb) return;
    if (ra < rb) this.parent.set(rb, ra);
    else this.parent.set(ra, rb);
  }
}

interface P {
  x: number;
  y: number;
}

/** Points in meters east and north of `origin` (equirectangular: exact enough across one house). */
function toMeters(origin: LatLng) {
  const R = 6_371_008.8;
  const rad = Math.PI / 180;
  const kx = R * rad * Math.cos(origin.lat * rad);
  const ky = R * rad;
  return (p: LatLng): P => ({ x: (p.lng - origin.lng) * kx, y: (p.lat - origin.lat) * ky });
}

/** How much of ring b's sides lies along ring a's sides (within `tol` meters of them), in meters. */
export function sharedSide(a: readonly P[], b: readonly P[], tol = TOUCH_M): number {
  let total = 0;
  for (let i = 0; i < a.length; i++) {
    const s0 = a[i]!;
    const s1 = a[(i + 1) % a.length]!;
    const len = Math.hypot(s1.x - s0.x, s1.y - s0.y);
    if (len < 1e-6) continue;
    const ux = (s1.x - s0.x) / len;
    const uy = (s1.y - s0.y) / len;
    for (let j = 0; j < b.length; j++) {
      const t0 = b[j]!;
      const t1 = b[(j + 1) % b.length]!;
      const d0 = Math.abs(ux * (t0.y - s0.y) - uy * (t0.x - s0.x));
      const d1 = Math.abs(ux * (t1.y - s0.y) - uy * (t1.x - s0.x));
      if (d0 > tol || d1 > tol) continue;
      const p0 = ux * (t0.x - s0.x) + uy * (t0.y - s0.y);
      const p1 = ux * (t1.x - s0.x) + uy * (t1.y - s0.y);
      total += Math.max(0, Math.min(len, Math.max(p0, p1)) - Math.max(0, Math.min(p0, p1)));
    }
  }
  return total;
}

function box(pts: readonly P[]) {
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
}

const pairKey = (a: number, b: number) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/** Every face's group: the face numbers of each structure (not yet named). */
function groupFaces(r: Rec): number[][] {
  const segs = new Map(r.segments.map((s) => [s.n, s]));
  const ns = [...segs.keys()].sort((a, b) => a - b);
  const uf = new UnionFind(ns);
  const alike = (a: RoofSegment, b: RoofSegment) => a.lower === b.lower;
  const linked = new Set<number>();
  const split = new Set<string>();
  // Joins from the edges Roof Takeoff typed. An edge can list more than two faces (a corner): every
  // pair on it is joined or split.
  for (const e of r.edges) {
    const fs = [...new Set(e.faces)].filter((n) => segs.has(n)).sort((a, b) => a - b);
    if (fs.length < 2) continue;
    for (let i = 0; i < fs.length; i++) {
      for (let j = i + 1; j < fs.length; j++) {
        const a = fs[i]!;
        const b = fs[j]!;
        linked.add(a).add(b);
        if (SPLIT_EDGES.has(e.type)) split.add(pairKey(a, b));
        else if (JOIN_EDGES.has(e.type) && alike(segs.get(a)!, segs.get(b)!)) uf.union(a, b);
      }
    }
  }
  // Faces whose shapes share a side, where no edge says how they meet: joined when alike in height
  // and slope, and not split by a step or headwall.
  const m = toMeters(r.center);
  const shapes = new Map<number, { pts: P[]; box: ReturnType<typeof box> }>();
  for (const f of r.faces) {
    if (!segs.has(f.n) || f.poly.length < 3) continue;
    const pts = f.poly.map(m);
    shapes.set(f.n, { pts, box: box(pts) });
    linked.add(f.n);
  }
  const shaped = ns.filter((n) => shapes.has(n));
  for (let i = 0; i < shaped.length; i++) {
    for (let j = i + 1; j < shaped.length; j++) {
      const a = shaped[i]!;
      const b = shaped[j]!;
      const sa = segs.get(a)!;
      const sb = segs.get(b)!;
      if (!alike(sa, sb) || sa.lowSlope !== sb.lowSlope || split.has(pairKey(a, b)) || uf.find(a) === uf.find(b)) continue;
      const A = shapes.get(a)!;
      const B = shapes.get(b)!;
      if (A.box.x0 > B.box.x1 + TOUCH_M || B.box.x0 > A.box.x1 + TOUCH_M || A.box.y0 > B.box.y1 + TOUCH_M || B.box.y0 > A.box.y1 + TOUCH_M) continue;
      if (sharedSide(A.pts, B.pts) >= SHARED_SIDE_M) uf.union(a, b);
    }
  }
  // Faces with no edge and no shape (an answer whose surface heights didn't load): with the others
  // like them, as one roof is far likelier than one structure per face.
  const loose = new Map<string, number>();
  for (const n of ns) {
    if (linked.has(n)) continue;
    const s = segs.get(n)!;
    const key = `${s.lower}|${s.lowSlope}`;
    const first = loose.get(key);
    if (first === undefined) loose.set(key, n);
    else uf.union(first, n);
  }
  const groups = new Map<number, number[]>();
  for (const n of ns) {
    const root = uf.find(n);
    groups.set(root, [...(groups.get(root) ?? []), n]);
  }
  return [...groups.values()];
}

const KIND_ORDER: Record<StructureKind, number> = { main: 0, lower: 1, porch: 2, part: 3, unmatched: 4 };
const KIND_NAMES: Record<StructureKind, string> = {
  main: 'Main roof',
  lower: 'Lower roof',
  porch: 'Porch or flat roof',
  part: 'Roof part',
  unmatched: 'Parts with no roof data',
};

/** The outline with no roof data: Roof Takeoff's unmatchedM2, or the whole footprint when Google sent no faces at all. */
const unmatchedGround = (r: Pick<RoofResult, 'segments' | 'unmatchedM2' | 'footprintM2'>) => (r.segments.length ? r.unmatchedM2 : r.footprintM2);

/**
 * The structures of a result: the main roof first, then the lower roofs and porches (biggest
 * first), other parts, and the parts with no roof data last. Every face is in exactly one.
 */
export function roofStructures(r: Rec): RoofStructure[] {
  const segs = new Map(r.segments.map((s) => [s.n, s]));
  const built = groupFaces(r).map((faces) => {
    const ss = faces.map((n) => segs.get(n)!);
    const groundM2 = ss.reduce((sum, s) => sum + s.groundM2, 0);
    const lowGround = ss.reduce((sum, s) => sum + (s.lowSlope ? s.groundM2 : 0), 0);
    return {
      faces,
      lower: ss.every((s) => s.lower),
      flat: groundM2 > 0 ? lowGround > groundM2 / 2 : ss.every((s) => s.lowSlope),
      groundM2,
      areaM2: ss.reduce((sum, s) => sum + s.areaM2, 0),
      rise: mainPitch(ss),
    };
  });
  const bigger = (a: (typeof built)[number], b: (typeof built)[number]) => b.groundM2 - a.groundM2 || a.faces[0]! - b.faces[0]!;
  const candidates = built.filter((g) => !g.lower);
  const main = [...(candidates.length ? candidates : built)].sort(bigger)[0];
  const out: RoofStructure[] = built
    .map((g): RoofStructure => {
      const kind: StructureKind = g === main ? 'main' : g.flat ? 'porch' : g.lower ? 'lower' : 'part';
      const heights = heightsFor(r, g.faces);
      return { id: `f${g.faces.join('-')}`, kind, name: KIND_NAMES[kind], ...g, offered: true, ...(heights ? { heights } : {}) };
    })
    .sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || b.groundM2 - a.groundM2 || a.faces[0]! - b.faces[0]!);
  // "Lower roof 1", "Lower roof 2" when there are more of a kind.
  for (const kind of ['lower', 'porch', 'part'] as const) {
    const of = out.filter((s) => s.kind === kind);
    if (of.length > 1) of.forEach((s, i) => (s.name = `${KIND_NAMES[kind]} ${i + 1}`));
  }
  const ground = unmatchedGround(r);
  if (ground > 0) {
    out.push({
      id: UNMATCHED_ID,
      kind: 'unmatched',
      name: KIND_NAMES.unmatched,
      faces: [],
      lower: false,
      flat: false,
      groundM2: ground,
      areaM2: 0,
      rise: null,
      offered: showUnmatched(r),
    });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Roles and the face choices they give
// ---------------------------------------------------------------------------------------------

export type StructureRoles = Readonly<Record<string, StructureRole>>;
type FaceChoices = Pick<RoofChoices, 'excluded' | 'unmatchedOut'>;

/** The roles that count a structure in the house numbers (attic floor, roof deck, crawlspace, wall run). */
export const countsInHouse = (role: StructureRole | undefined): boolean => role === 'attic' || role === 'living';

/** Whether a structure asks "what is under this lower roof?" (a lower pitched roof big enough to matter). */
export const asksAbout = (s: Pick<RoofStructure, 'kind' | 'groundM2'>): boolean => s.kind === 'lower' && s.groundM2 >= MIN_QUESTION_M2;

/**
 * The starting roles. A lower pitched roof is not answered. Every other structure follows Roof
 * Takeoff's default face choices: left out when all its faces are (a porch), else over the attic.
 * The parts with no roof data are left out whenever the app offers their switch (L28), as today. A
 * v1 answer (nothing lower) has no question, so its numbers are exactly today's.
 */
export function defaultRoles(r: Pick<RoofResult, 'defaultExcluded'>, structures: readonly RoofStructure[]): Record<string, StructureRole> {
  const excluded = new Set(r.defaultExcluded);
  const roles: Record<string, StructureRole> = {};
  for (const s of structures) {
    if (s.kind === 'unmatched') roles[s.id] = s.offered ? 'out' : 'attic';
    else if (asksAbout(s)) roles[s.id] = 'unanswered';
    else roles[s.id] = s.kind !== 'main' && s.faces.every((n) => excluded.has(n)) ? 'out' : 'attic';
  }
  return roles;
}

/** The roles to use: saved ones (for structures this result has, with a known role) over the defaults. */
export function structureRoles(r: Pick<RoofResult, 'defaultExcluded'>, structures: readonly RoofStructure[], saved?: unknown): Record<string, StructureRole> {
  const roles = defaultRoles(r, structures);
  if (saved && typeof saved === 'object') {
    for (const s of structures) {
      const v = (saved as Record<string, unknown>)[s.id];
      if (typeof v === 'string' && (STRUCTURE_ROLES as readonly string[]).includes(v)) roles[s.id] = v as StructureRole;
    }
  }
  return roles;
}

/** The lower roofs still waiting for an answer; Use and Start wait until there are none. */
export function openQuestions(structures: readonly RoofStructure[], roles: StructureRoles): RoofStructure[] {
  return structures.filter((s) => roles[s.id] === 'unanswered');
}

/**
 * The structures a Garage area starts on: the ones marked Garage; else the lower roofs not answered
 * yet (the likely garage); else none, so every face starts off (as today).
 */
export function garageStructures(structures: readonly RoofStructure[], roles: StructureRoles): RoofStructure[] {
  const marked = structures.filter((s) => roles[s.id] === 'garage');
  return marked.length ? marked : structures.filter((s) => roles[s.id] === 'unanswered' && s.kind === 'lower');
}

/**
 * The starting face choices with these roles (what defaultFaces gives today, plus the roles). For
 * the house: Roof Takeoff's faces left out, then every face of a structure that is a garage, left
 * out or not answered; the parts with no roof data out unless their role counts them. For a
 * garage: only the garage's faces (see garageStructures) on. With the default roles of a v1 answer
 * this is exactly defaultFaces.
 */
export function startFaces(r: Pick<RoofResult, 'segments' | 'defaultExcluded'>, structures: readonly RoofStructure[], roles: StructureRoles, group: FaceGroup): FaceChoices {
  const unmatched = structures.find((s) => s.kind === 'unmatched');
  if (group === 'garage') {
    const on = new Set(garageStructures(structures, roles).flatMap((s) => s.faces));
    return { excluded: r.segments.map((s) => s.n).filter((n) => !on.has(n)), unmatchedOut: !(unmatched && roles[unmatched.id] === 'garage') };
  }
  const excluded = [...r.defaultExcluded];
  const off = new Set(excluded);
  for (const s of structures) {
    if (countsInHouse(roles[s.id])) continue;
    for (const n of s.faces) {
      if (off.has(n)) continue;
      off.add(n);
      excluded.push(n);
    }
  }
  return { excluded, unmatchedOut: unmatched ? !countsInHouse(roles[unmatched.id]) : false };
}

/**
 * The face choices after the estimator gives one structure a role: for the house, all its faces
 * on (attic, living space) or off (garage, left out, not answered); for a garage, on only for
 * Garage. Other structures' faces are kept as they are (faces stay editable inside a structure).
 */
export function facesWithRole(structures: readonly RoofStructure[], faces: FaceChoices, id: string, role: StructureRole, group: FaceGroup = 'house'): FaceChoices {
  const s = structures.find((x) => x.id === id);
  if (!s) return faces;
  const on = group === 'garage' ? role === 'garage' : countsInHouse(role);
  if (s.kind === 'unmatched') return { excluded: [...faces.excluded], unmatchedOut: !on };
  const mine = new Set(s.faces);
  const rest = faces.excluded.filter((n) => !mine.has(n));
  return { excluded: on ? rest : [...rest, ...s.faces], unmatchedOut: faces.unmatchedOut };
}

// ---------------------------------------------------------------------------------------------
// Each structure's share of the numbers
// ---------------------------------------------------------------------------------------------

export interface StructureShare {
  id: string;
  /** Faces of it turned on (0 for the parts with no roof data). */
  facesKept: number;
  /** All of it counts, none of it, or some faces. */
  state: 'on' | 'off' | 'some';
  /** Seen from above. */
  groundSqft: number;
  /** Its share of the attic floor with these choices (0 when none of it counts). The shares add up to floorSqft. */
  floorSqft: number;
  /** Its share of the roof deck (0 when none of it counts or there is no deck). The shares add up to deckSqft. */
  deckSqft: number;
  /**
   * The floor it gives on its own (roofFigures with only it on): the Garage ceiling it would be, and
   * about what turning it on adds (exactly, when Roof Takeoff's faces and unmatched part add up to its footprint).
   */
  aloneFloorSqft: number;
  /** The roof deck over that on its own; null for the parts with no roof data. */
  aloneDeckSqft: number | null;
}

export interface StructureFigures {
  shares: StructureShare[];
  /** The headline numbers (roofFigures) the shares add up to. */
  floorSqft: number;
  deckSqft: number | null;
}

/**
 * Each structure's share of the attic floor and roof deck for these choices. The contract's attic
 * floor is the inset floor times the share of the footprint counted, so each counted face (and the
 * parts with no roof data, when counted) takes the floor in proportion to its ground, and the roof
 * deck in proportion to its roof surface (the parts with no roof data at the pitch of the faces
 * kept). The shares add up to roofFigures' numbers exactly.
 */
export function structureFigures(r: RoofResult, structures: readonly RoofStructure[], choices: RoofChoices): StructureFigures {
  const f = roofFigures(r, choices);
  const out = new Set(choices.excluded);
  const kept = r.segments.filter((s) => !out.has(s.n));
  const keptGround = kept.reduce((sum, s) => sum + s.groundM2, 0);
  const keptArea = kept.reduce((sum, s) => sum + s.areaM2, 0);
  const unmatched = structures.find((s) => s.kind === 'unmatched');
  // With no faces at all, the outline with no roof data is the whole footprint and counts whenever the floor does.
  const unmatchedIn = unmatched ? (r.segments.length ? !choices.unmatchedOut : f.floorSqft > 0) : false;
  const counted = keptGround + (unmatchedIn ? unmatched!.groundM2 : 0);
  // Floor per m² of ground counted. The deck is that floor times the faces' area / ground, so a face
  // takes floorPer × its roof surface, and the parts with no roof data their floor at that pitch.
  const floorPer = counted > 0 ? f.floorSqft / counted : 0;
  const deckPer = f.deckSqft !== null ? floorPer : 0;
  const segs = new Map(r.segments.map((s) => [s.n, s]));
  const all = r.segments.map((s) => s.n);
  const shares = structures.map((s): StructureShare => {
    const alone = roofFigures(r, { overhangIn: choices.overhangIn, rakeIn: choices.rakeIn, excluded: all.filter((n) => !s.faces.includes(n)), unmatchedOut: s.kind !== 'unmatched' });
    if (s.kind === 'unmatched') {
      return {
        id: s.id,
        facesKept: 0,
        state: unmatchedIn ? 'on' : 'off',
        groundSqft: s.groundM2 * SQFT_PER_M2,
        floorSqft: unmatchedIn ? floorPer * s.groundM2 : 0,
        deckSqft: unmatchedIn && keptGround > 0 ? (deckPer * s.groundM2 * keptArea) / keptGround : 0,
        aloneFloorSqft: alone.floorSqft,
        aloneDeckSqft: null,
      };
    }
    const mine = s.faces.filter((n) => !out.has(n)).map((n) => segs.get(n)!);
    return {
      id: s.id,
      facesKept: mine.length,
      state: mine.length === s.faces.length ? 'on' : mine.length ? 'some' : 'off',
      groundSqft: s.groundM2 * SQFT_PER_M2,
      floorSqft: floorPer * mine.reduce((sum, x) => sum + x.groundM2, 0),
      deckSqft: deckPer * mine.reduce((sum, x) => sum + x.areaM2, 0),
      aloneFloorSqft: alone.floorSqft,
      aloneDeckSqft: alone.deckSqft,
    };
  });
  return { shares, floorSqft: f.floorSqft, deckSqft: f.deckSqft };
}

// ---------------------------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------------------------

/** The role chip on a structure. */
export const ROLE_WORDS: Record<StructureRole, string> = {
  attic: 'Attic',
  living: 'Living space',
  garage: 'Garage',
  out: 'Left out',
  unanswered: 'Not answered',
};

/** The answers to "what is under this lower roof?", in the order of the buttons. */
export const LOWER_ROOF_ANSWERS: ReadonlyArray<{ role: Extract<StructureRole, 'garage' | 'living' | 'out'>; label: string }> = [
  { role: 'garage', label: 'Garage' },
  { role: 'living', label: 'Living space' },
  { role: 'out', label: 'Leave out' },
];

const comma = (n: number) => n.toLocaleString('en-US');

/**
 * The one number a part of the roof is known by, wherever it shows (its pill on the photo, the
 * question, its row, the dock's line, the toast and paper): its floor inside the walls at this
 * overhang, in square feet. That is the Garage ceiling a Garage area gets for it (roofFigures with
 * only it on) and, as living space, what it adds to the attic floor; not its size seen from above
 * (to the drip edge), which read as a second number for the same roof. Where Roof Takeoff's faces
 * cover more than its outline, so that comes to nothing, it is the part's share of the floor
 * (floorPerGround), never a bare 0.
 */
export function partFloorSqft(r: RoofResult, s: Pick<RoofStructure, 'kind' | 'faces' | 'groundM2'>, overhangIn: number): number {
  const others = r.segments.map((x) => x.n).filter((n) => !s.faces.includes(n));
  const alone = roofFigures(r, { overhangIn, excluded: others, unmatchedOut: s.kind !== 'unmatched' }).floorSqft;
  return alone > 0 ? alone : s.groundM2 * floorPerGround(r, overhangIn);
}

/** Square feet inside the walls, as a part is said: "520 sq ft inside the walls". */
export const insideWalls = (sqft: number): string => `${comma(roundSqft(sqft))} sq ft inside the walls`;

/** "Lower roof · 2 faces · 520 sq ft inside the walls": its name, its faces and its one number (partFloorSqft). */
export function structureLine(s: Pick<RoofStructure, 'name' | 'faces'>, floorSqft: number): string {
  const faces = s.faces.length ? ` · ${s.faces.length === 1 ? '1 face' : `${s.faces.length} faces`}` : '';
  return `${s.name}${faces} · ${insideWalls(floorSqft)}`;
}

/** The question card for a lower roof: "Lower roof · 520 sq ft inside the walls: what is under it?" (partFloorSqft). */
export const lowerRoofQuestion = (s: Pick<RoofStructure, 'name'>, floorSqft: number): string => `${s.name} · ${insideWalls(floorSqft)}: what is under it?`;

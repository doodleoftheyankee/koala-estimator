// Insulation numbers the aerial data already supports (P1-F): the roof edges Roof Takeoff measures
// (until now only the roofer's materials table used them) turned into insulation quantities, and the
// single-overhang approximation of the attic floor fixed for rakes that overhang less (or more)
// than the eaves. Pure (no network, no DOM).
//
//   - The outline split into eaves and rakes, for a rake overhang of its own. With the rakes as far
//     out as the eaves the attic floor and wall run are the contract's formulas to the digit
//     (lib/roof/lookup's roofFigures uses those then), so the default numbers never move.
//   - Gable-end walls: a triangle span² × rise / 48 for each pair of rakes that meet at a ridge end.
//   - Rim joist (band): the wall run (shared walls already off) times the floors.
//   - Baffles: one per rafter bay along the eaves over the attic, eave feet × 12 / rafter spacing.
//   - Attic vents: net free area of 1/150 of the attic floor, or 1/300 with balanced high and low vents.
//   - The knee-wall prompt: a main roof of 10/12 or more (a Cape or a 1½-story house).
//
// The split is "about": Roof Takeoff's edges include eaves and rakes inside the outline (a dormer,
// the upper eave over a porch), so their shares of the edge lengths stand in for which part of the
// outline is which. When Roof Takeoff sends onOutline on each edge (contract v1.3, optional), only
// the edges on the outline count and the split is exact; nothing else here changes.
//
// The on-site checklist (knee walls, finished or cathedral rooms, the attic access, floors and the
// rafter spacing) is one small object, InsulationChecks, that the estimate can keep with the lookup.
//
// Units come from ./units: lib/roof/lookup uses this file for the attic floor, so it can't be imported here.
import { z } from 'zod';
import type { LatLng, RoofChoices, RoofEdge, RoofFigures, RoofResult, RoofSegment } from './lookup';
import { FT_PER_M, M_PER_IN, SQFT_PER_M2 } from './units';

/** A main roof this steep or steeper (rise per 12) prompts for knee walls. */
export const KNEE_WALL_PITCH = 10;
/** Rafters (or trusses) on these centers, in inches: one baffle per bay. */
export const RAFTER_SPACINGS = [16, 24] as const;
export type RafterSpacing = (typeof RAFTER_SPACINGS)[number];
/** Floors with a rim joist (band) all the way round. */
export const FLOOR_CHOICES = [1, 2, 3] as const;
/** Net free vent area as a share of the attic floor: 1/150, or 1/300 with balanced high and low vents. */
export const VENT_RATIOS = [150, 300] as const;
/** Two rake ends this close (meters) meet at a ridge end: a gable. */
const GABLE_MEET_M = 0.5;

// ---------------------------------------------------------------------------------------------
// The on-site checklist
// ---------------------------------------------------------------------------------------------

export const ATTIC_ACCESS = ['hatch', 'stairs', 'door', 'none'] as const;
export type AtticAccess = (typeof ATTIC_ACCESS)[number];
export const ACCESS_WORDS: Record<AtticAccess, string> = {
  hatch: 'Ceiling hatch',
  stairs: 'Pull-down stairs',
  door: 'Walk-in door',
  none: 'None found',
};

const yesNo = z.enum(['yes', 'no']).nullable().catch(null);
/**
 * What the estimator checked on site, and the two facts the insulation numbers need (floors with a
 * rim joist, rafter spacing). Every field has a default and a broken one falls back to it, so a
 * stored copy from an older or newer app still reads; unknown fields are dropped.
 */
export const insulationChecksSchema = z.object({
  /** Knee walls in the attic: yes, no, or null (not checked yet). */
  kneeWalls: yesNo,
  /** Finished attic rooms or cathedral ceilings. */
  finishedRooms: yesNo,
  atticAccess: z.enum(ATTIC_ACCESS).nullable().catch(null),
  floors: z.number().int().min(1).max(3).catch(1),
  rafterIn: z.union([z.literal(16), z.literal(24)]).catch(16),
});
export type InsulationChecks = z.infer<typeof insulationChecksSchema>;
/** Nothing checked yet, one floor, 16" rafters. */
export const NO_CHECKS: InsulationChecks = Object.freeze(insulationChecksSchema.parse({}));

/** A stored checklist (or anything else) as one this app can use. */
export function readChecks(v: unknown): InsulationChecks {
  const parsed = insulationChecksSchema.safeParse(v);
  return parsed.success ? parsed.data : NO_CHECKS;
}

/** What was checked, for the printed report and the copied summary; null when nothing was. */
export function checkedWords(c: InsulationChecks): string | null {
  const parts: string[] = [];
  if (c.kneeWalls) parts.push(`knee walls, ${c.kneeWalls}`);
  if (c.finishedRooms) parts.push(`finished or cathedral rooms, ${c.finishedRooms}`);
  if (c.atticAccess) parts.push(`attic access, ${ACCESS_WORDS[c.atticAccess].toLowerCase()}`);
  return parts.length ? `Checked on site: ${parts.join('; ')}.` : null;
}

/** The main pitch when it is steep enough to prompt for knee walls (10/12 or more), else null. */
export const kneeWallPitchOf = (mainPitch: number | null) => (mainPitch !== null && mainPitch >= KNEE_WALL_PITCH ? mainPitch : null);

/** The knee-wall prompt for a steep main roof. */
export const kneeWallPrompt = (pitch: number) => `Steep roof (${pitch}/12): look for knee walls and rooms in the attic.`;

// ---------------------------------------------------------------------------------------------
// The eaves and rakes of the outline
// ---------------------------------------------------------------------------------------------

/**
 * A roof edge, with Roof Takeoff's onOutline flag and its length along the outline when it sends them
 * (contract v1.3, optional).
 */
export type SplitEdge = Pick<RoofEdge, 'type' | 'faces' | 'lengthM' | 'planM' | 'path'> & { onOutline?: boolean | null; outlineM?: number | null };

type SplitInput = Pick<RoofResult, 'perimeterM' | 'sharedWallM' | 'edgeTotalsM' | 'segments'> & { edges: readonly SplitEdge[] };

export interface OutlineSplit {
  /** The outline along the eaves (and any other edge that isn't a rake), meters. eaveM + rakeM = P − S. */
  eaveM: number;
  /** The outline along the rakes, meters. */
  rakeM: number;
  /** From Roof Takeoff's onOutline flags; false: from the shares of the edge lengths, so "about". */
  exact: boolean;
  /** False when no eaves or rakes were measured: the whole outline counts as eaves (the single overhang). */
  measured: boolean;
}

/** The rise of the face with the most ground (0 with no faces), for an edge whose own face isn't known. */
function groundRise(segments: readonly Pick<RoofSegment, 'rise' | 'groundM2'>[]): number {
  let best: { rise: number; groundM2: number } | null = null;
  for (const s of segments) if (!best || s.groundM2 > best.groundM2) best = s;
  return best?.rise ?? 0;
}

/** An edge's length seen from above: as sent, or a rake's slope length brought down by its face's pitch. */
function planLength(e: SplitEdge, rises: ReadonlyMap<number, number>, fallbackRise: number): number {
  if (e.planM !== null && e.planM !== undefined) return e.planM;
  if (e.type !== 'rake') return e.lengthM;
  const rise = rises.get(e.faces[0] ?? 0) ?? fallbackRise;
  return (e.lengthM * 12) / Math.hypot(12, rise);
}

/**
 * The outline (less any shared wall: P − S, the length the overhang is taken off) split into eaves
 * and rakes by their lengths seen from above, scaled to the outline. With onOutline flags only the
 * edges on the outline count, and an outline edge of any other kind (a flat roof's high side)
 * counts with the eaves. With no edge list, the edge totals stand in (a rake brought down by the
 * main pitch).
 */
export function outlineSplit(r: SplitInput): OutlineSplit {
  const P = Math.max(0, r.perimeterM);
  const outside = P - Math.min(P, Math.max(0, r.sharedWallM));
  const rises = new Map(r.segments.map((s) => [s.n, s.rise]));
  const fallback = groundRise(r.segments);
  const exact = r.edges.some((e) => typeof e.onOutline === 'boolean') || (r.edges.length > 0 && r.edges.every((e) => typeof e.outlineM === 'number'));
  let eave = 0;
  let rake = 0;
  let other = 0;
  // Roof Takeoff's own length of each edge along the outline (contract 1.3 outlineM): exact, an edge
  // only partly on the outline (an eave running on past a corner) counting just that part.
  const lengths = r.edges.length > 0 && r.edges.every((e) => typeof e.outlineM === 'number' && e.outlineM >= 0);
  if (lengths) {
    for (const e of r.edges) {
      const p = e.outlineM!;
      if (e.type === 'eave') eave += p;
      else if (e.type === 'rake') rake += p;
      else other += p;
    }
  } else if (exact) {
    for (const e of r.edges) {
      if (e.onOutline !== true) continue;
      const p = planLength(e, rises, fallback);
      if (e.type === 'eave') eave += p;
      else if (e.type === 'rake') rake += p;
      else other += p;
    }
  } else if (r.edges.some((e) => e.type === 'eave' || e.type === 'rake')) {
    for (const e of r.edges) {
      if (e.type === 'eave') eave += planLength(e, rises, fallback);
      else if (e.type === 'rake') rake += planLength(e, rises, fallback);
    }
  } else {
    eave = Math.max(0, r.edgeTotalsM?.eave ?? 0);
    rake = (Math.max(0, r.edgeTotalsM?.rake ?? 0) * 12) / Math.hypot(12, fallback);
  }
  const total = eave + rake + other;
  if (!(total > 0)) return { eaveM: outside, rakeM: 0, exact: false, measured: false };
  const rakeM = (outside * rake) / total;
  return { eaveM: outside - rakeM, rakeM, exact, measured: true };
}

/**
 * The outer corners: where an eave meets a rake the two overhangs meet (de × dr); a roof of eaves
 * only (a hip) or rakes only has the one overhang. With the same overhang it is the contract's 4d².
 */
function cornerTerm(split: Pick<OutlineSplit, 'eaveM' | 'rakeM'>, de: number, dr: number): number {
  if (split.eaveM > 0 && split.rakeM > 0) return 4 * de * dr;
  return split.rakeM > 0 ? 4 * dr * dr : 4 * de * de;
}

/**
 * The attic floor in m² with the eaves and rakes overhanging by their own amounts: the footprint
 * less each overhang along its part of the outline, plus the corners, then less the share of the
 * footprint over the parts left out (as the contract does). The contract's formula when de = dr.
 */
export function splitFloorM2(footprintM2: number, split: Pick<OutlineSplit, 'eaveM' | 'rakeM'>, eaveOverhangM: number, rakeOverhangM: number, excludedM2: number): number {
  const A = footprintM2;
  if (!(A > 0)) return 0;
  const de = Math.max(0, eaveOverhangM);
  const dr = Math.max(0, rakeOverhangM);
  const floorAll = Math.max(0, A - split.eaveM * de - split.rakeM * dr + cornerTerm(split, de, dr));
  return floorAll * Math.max(0, 1 - excludedM2 / A);
}

/**
 * The wall run in m with the eaves and rakes overhanging by their own amounts: the perimeter less
 * the shared wall and the parts left out, in by each overhang at the corners (4 × (de + dr) where
 * eaves meet rakes; the contract's 8d when they are the same). Null with no perimeter.
 */
export function splitWallRunM(perimeterM: number, split: Pick<OutlineSplit, 'eaveM' | 'rakeM'>, eaveOverhangM: number, rakeOverhangM: number, sharedWallM = 0, excludedPerimM = 0): number | null {
  if (!(perimeterM > 0)) return null;
  const de = Math.max(0, eaveOverhangM);
  const dr = Math.max(0, rakeOverhangM);
  const inset = split.eaveM > 0 && split.rakeM > 0 ? 4 * (de + dr) : split.rakeM > 0 ? 8 * dr : 8 * de;
  return Math.max(0, perimeterM - Math.max(0, sharedWallM) - Math.max(0, excludedPerimM) - inset);
}

// ---------------------------------------------------------------------------------------------
// Gable-end walls
// ---------------------------------------------------------------------------------------------

export interface GableEnd {
  /** The two faces whose rakes meet at the top of the gable, ascending. */
  faces: [number, number];
  /** The wall's width: the two rakes seen from above, less the eaves overhang on each side (m). */
  spanM: number;
  /** Rise per 12 (the two faces' average). */
  rise: number;
  /** The triangle above the top plate: span² × rise / 48 (m²). */
  areaM2: number;
}

/** Meters between two nearby points (equirectangular; plenty for whether two rake ends meet). */
function meters(a: LatLng, b: LatLng): number {
  const rad = Math.PI / 180;
  return 6_371_008.8 * Math.hypot((b.lng - a.lng) * rad * Math.cos(((a.lat + b.lat) / 2) * rad), (b.lat - a.lat) * rad);
}

/**
 * The roof's gable ends: pairs of rakes on two different pitched faces whose ends meet (the top of
 * the gable, where the ridge ends), closest pairs first. A low-slope face has none (a flat roof's
 * edge is not a gable), and a rake with no partner is a shed's or a dormer's side.
 */
export function gableEnds(r: Pick<RoofResult, 'edges' | 'segments'>, eaveOverhangM: number): GableEnd[] {
  const segs = new Map(r.segments.map((s) => [s.n, s]));
  const rises = new Map(r.segments.map((s) => [s.n, s.rise]));
  const fallback = groundRise(r.segments);
  const rakes = r.edges.filter((e) => e.type === 'rake' && e.path.length >= 2 && e.faces.length > 0 && segs.has(e.faces[0]!) && !segs.get(e.faces[0]!)!.lowSlope);
  const pairs: Array<{ m: number; i: number; j: number }> = [];
  for (let i = 0; i < rakes.length; i++) {
    for (let j = i + 1; j < rakes.length; j++) {
      const a = rakes[i]!;
      const b = rakes[j]!;
      if (a.faces[0] === b.faces[0]) continue;
      let m = Infinity;
      for (const p of [a.path[0]!, a.path.at(-1)!]) for (const q of [b.path[0]!, b.path.at(-1)!]) m = Math.min(m, meters(p, q));
      if (m <= GABLE_MEET_M) pairs.push({ m, i, j });
    }
  }
  pairs.sort((x, y) => x.m - y.m || x.i - y.i || x.j - y.j);
  const used = new Set<number>();
  const out: GableEnd[] = [];
  const de = Math.max(0, eaveOverhangM);
  for (const { i, j } of pairs) {
    if (used.has(i) || used.has(j)) continue;
    used.add(i);
    used.add(j);
    const a = rakes[i]!;
    const b = rakes[j]!;
    const fa = a.faces[0]!;
    const fb = b.faces[0]!;
    const spanM = Math.max(0, planLength(a, rises, fallback) + planLength(b, rises, fallback) - 2 * de);
    const rise = ((rises.get(fa) ?? fallback) + (rises.get(fb) ?? fallback)) / 2;
    out.push({
      faces: fa < fb ? [fa, fb] : [fb, fa],
      spanM,
      rise,
      areaM2: (spanM * spanM * rise) / 48,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// The numbers
// ---------------------------------------------------------------------------------------------

export interface InsulationNumbers {
  split: OutlineSplit;
  /** The outline along the eaves and the rakes, feet. */
  eaveFt: number;
  rakeFt: number;
  /** The split is from the shares of the edge lengths ("about"); false once Roof Takeoff says which edges are on the outline. */
  approx: boolean;
  /** Gable ends of the parts kept and their wall area (sq ft); null when the roof edges weren't measured. */
  gableEnds: { count: number; sqft: number } | null;
  /** Rim joist (band): the wall run times the floors; null with no outline. */
  rimFt: number | null;
  floors: number;
  /** Baffles along the eaves over the attic (pitched faces kept), rounded up; null when the edges weren't measured. */
  baffles: number | null;
  /** The eave feet the baffles are counted along. */
  baffleEaveFt: number | null;
  rafterIn: RafterSpacing;
  /** Net free vent area (sq ft) at 1/150 and 1/300 of the attic floor; null with no floor. */
  ventSqft: { at150: number; at300: number } | null;
  /** The main pitch when it is steep enough to prompt for knee walls (10/12 or more), else null. */
  kneeWallPitch: number | null;
}

/**
 * The insulation numbers for a result with the area's choices (the faces kept: a garage area's are
 * the garage's) and the figures from them, with the floors and rafter spacing from the checklist.
 */
export function insulationNumbers(
  r: RoofResult,
  c: RoofChoices,
  f: Pick<RoofFigures, 'floorSqft' | 'wallRunFt' | 'mainPitch'>,
  checks: Pick<InsulationChecks, 'floors' | 'rafterIn'> = NO_CHECKS,
): InsulationNumbers {
  const edges: readonly SplitEdge[] = r.edges;
  const split = outlineSplit({ ...r, edges });
  const de = c.overhangIn * M_PER_IN;
  const out = new Set(c.excluded);
  const segs = new Map(r.segments.map((s) => [s.n, s]));
  const kept = (n: number | undefined) => n === undefined || !out.has(n);
  const pitchedKept = (n: number | undefined) => n === undefined || (kept(n) && segs.get(n)?.lowSlope !== true);

  const gables = edges.length ? gableEnds(r, de).filter((g) => g.faces.some((n) => kept(n))) : null;

  // Baffles go at every eave over the attic, on the outline or not (the upper eave over a porch has
  // rafter bays too), so the eaves are counted as measured, not scaled to the outline.
  let eaveM: number | null = null;
  if (edges.length) {
    eaveM = edges.filter((e) => e.type === 'eave' && pitchedKept(e.faces[0])).reduce((sum, e) => sum + (e.planM ?? e.lengthM), 0);
  } else if ((r.edgeTotalsM?.eave ?? 0) > 0) {
    const ground = r.segments.reduce((sum, s) => sum + s.groundM2, 0);
    const keptGround = r.segments.filter((s) => pitchedKept(s.n)).reduce((sum, s) => sum + s.groundM2, 0);
    eaveM = ground > 0 ? (r.edgeTotalsM.eave * keptGround) / ground : r.edgeTotalsM.eave;
  }
  const baffleEaveFt = eaveM === null ? null : eaveM * FT_PER_M;
  const rafterIn = checks.rafterIn;
  const floors = checks.floors;
  return {
    split,
    eaveFt: split.eaveM * FT_PER_M,
    rakeFt: split.rakeM * FT_PER_M,
    approx: !split.exact,
    gableEnds: gables
      ? {
          count: gables.length,
          sqft: gables.reduce((sum, g) => sum + g.areaM2, 0) * SQFT_PER_M2,
        }
      : null,
    rimFt: f.wallRunFt === null ? null : f.wallRunFt * floors,
    floors,
    baffles: baffleEaveFt === null ? null : Math.max(0, Math.ceil((baffleEaveFt * 12) / rafterIn - 1e-9)),
    baffleEaveFt,
    rafterIn,
    ventSqft:
      f.floorSqft > 0
        ? {
            at150: f.floorSqft / VENT_RATIOS[0],
            at300: f.floorSqft / VENT_RATIOS[1],
          }
        : null,
    kneeWallPitch: kneeWallPitchOf(f.mainPitch),
  };
}

/** Whether the rakes have an overhang of their own that changes the numbers (a roof with rakes measured). */
export const rakeDiffers = (split: OutlineSplit, c: Pick<RoofChoices, 'overhangIn' | 'rakeIn'>) =>
  split.measured && split.rakeM > 0 && c.rakeIn !== null && c.rakeIn !== undefined && c.rakeIn !== c.overhangIn;

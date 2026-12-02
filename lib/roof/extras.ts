// What Roof Takeoff's contract 1.3 adds to a lookup, read in one place: the other buildings in
// Google's files (a detached garage, a shed: "Add another building"), each roof edge's length along
// the outline (the exact eave and rake split), the eave and ridge heights from Google's surface
// heights (stories, attic headroom), and how Google matched the address. A v1.2 answer, or a lookup
// saved before, has none of these: each reader says so (an empty list or null) and the app keeps
// what it did before. Pure.
import { EDGE_TYPES, type EdgeType, type OtherBuilding, type PlaceMatch, type RoofEdge, type RoofResult } from './lookup';

// ---------------------------------------------------------------------------------------------
// Other buildings
// ---------------------------------------------------------------------------------------------

/** The other buildings in Google's files, nearest first ([] when none were sent). Look one up by its centre to measure it. */
export function otherBuildings(r: Pick<RoofResult, 'otherBuildings'>): readonly OtherBuilding[] {
  return r.otherBuildings ?? [];
}

// ---------------------------------------------------------------------------------------------
// The outline, split by edge type
// ---------------------------------------------------------------------------------------------

/** Whether an edge runs along the outline (the drip edge seen from above); null when the answer didn't say (v1.2). */
export function edgeOnOutline(e: Pick<RoofEdge, 'onOutline' | 'outlineM' | 'planM'>): boolean | null {
  if (typeof e.onOutline === 'boolean') return e.onOutline;
  if (typeof e.outlineM === 'number' && e.planM !== null) return e.outlineM * 2 > e.planM;
  return null;
}

export interface OutlineSplit {
  /** Plan meters of the outline along each edge type. */
  byType: Record<EdgeType, number>;
  eaveM: number;
  rakeM: number;
  /** The rest of the outline (a step or headwall side, the end of a ridge). */
  otherM: number;
  totalM: number;
}

/**
 * The outline (the drip edge seen from above) split by edge type, from each edge's outline length
 * (contract 1.3): the exact eave and rake split. Null when the answer didn't send it for every edge
 * (v1.2: the app keeps its approximate split) or has no edges.
 */
export function outlineSplit(r: Pick<RoofResult, 'edges'>): OutlineSplit | null {
  if (!r.edges.length || r.edges.some((e) => typeof e.outlineM !== 'number')) return null;
  const byType = Object.fromEntries(EDGE_TYPES.map((k) => [k, 0])) as Record<EdgeType, number>;
  for (const e of r.edges) byType[e.type] += e.outlineM!;
  const round = (m: number) => Math.round(m * 1000) / 1000;
  for (const k of EDGE_TYPES) byType[k] = round(byType[k]);
  const totalM = round(EDGE_TYPES.reduce((sum, k) => sum + byType[k], 0));
  return { byType, eaveM: byType.eave, rakeM: byType.rake, otherM: round(totalM - byType.eave - byType.rake), totalM };
}

// ---------------------------------------------------------------------------------------------
// Heights
// ---------------------------------------------------------------------------------------------

/** Stories from the eave height above the ground: one under 5.4 m, two under 8.4 m (the contract's rule). An estimate to check on site. */
export const storiesFor = (eaveM: number): number => Math.max(1, Math.floor((eaveM + 0.6) / 3));

/** A face's eave (its lowest traced corner) and ridge (its highest) above the ground, or null when not measured. */
export function faceHeights(r: Pick<RoofResult, 'heights'>, n: number): { eaveM: number; ridgeM: number } | null {
  return r.heights?.faces[String(n)] ?? null;
}

export interface StructureHeights {
  /** The faces with heights. */
  faces: number[];
  /** The lowest eave. */
  eaveM: number;
  /** The highest point. */
  ridgeM: number;
  /** ridge − eave: the most headroom an attic under it can have, before rafters, joists and insulation. */
  headroomM: number;
  stories: number;
}

const r2 = (m: number) => Math.round(m * 100) / 100;

/**
 * The heights of a part of the roof made of these faces (this app's own parts, lib/roof/structures,
 * which can group faces differently from Roof Takeoff): the lowest eave and the highest point of the
 * faces that have heights. Null when none has.
 */
export function heightsFor(r: Pick<RoofResult, 'heights'>, faces: readonly number[]): StructureHeights | null {
  const known = [...new Set(faces)].sort((a, b) => a - b).filter((n) => faceHeights(r, n) !== null);
  if (!known.length) return null;
  const eaveM = Math.min(...known.map((n) => faceHeights(r, n)!.eaveM));
  const ridgeM = Math.max(...known.map((n) => faceHeights(r, n)!.ridgeM));
  return { faces: known, eaveM, ridgeM, headroomM: r2(ridgeM - eaveM), stories: storiesFor(eaveM) };
}

/** Roof Takeoff's own parts of the roof with their heights, biggest first ([] when not measured). */
export function structureHeights(r: Pick<RoofResult, 'heights'>): StructureHeights[] {
  return (r.heights?.structures ?? []).map((s) => ({ faces: [...s.faces], eaveM: s.eaveM, ridgeM: s.ridgeM, headroomM: s.headroomM, stories: s.stories }));
}

// ---------------------------------------------------------------------------------------------
// The address
// ---------------------------------------------------------------------------------------------

/** How Google matched the address (partial match, the kind of place, its point's distance from the roof), or null when not sent. */
export function placeMatch(r: Pick<RoofResult, 'match'>): PlaceMatch | null {
  return r.match ?? null;
}

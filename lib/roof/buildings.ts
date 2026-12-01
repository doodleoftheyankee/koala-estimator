// Another building on the lot kept with the house (P2-B "Add another building"): a detached garage,
// a workshop, an in-law suite. Google's lookup measures one building; Roof Takeoff's contract 1.3
// also sends the other buildings in Google's files (otherBuildings, free), and any other roof can
// be looked up by a tap on the photo (a pin lookup) that adds it here instead of replacing the house.
// The same building is never counted twice: one that overlaps the house (the outline the numbers
// use: traced on the photo when it was) or a building already kept by SAME_OUTLINE_IOU or more, or
// lies mostly inside it (MOSTLY_INSIDE), is said to be there already (lib/roof/geometry).
//
// Each building has a role, as a lower roof has (what is under it): a Garage (its ceiling counts in
// the Garage area), living space (its floor counts with the attic floor and its walls with the wall
// run and the rim joist) or left out. Its number is the contract's formula on its outline (it has no
// faces of its own): its footprint less the overhang all round. The dock and Use add the buildings
// counted to the house's number, and the takeoff lists each with its subtotal. Pure.
import { z } from 'zod';
import { outlineInside, outlineIoU, SAME_OUTLINE_IOU } from './geometry';
import { atticFloorM2, FT_PER_M, M_PER_IN, SQFT_PER_M2, usesWallRun, wallRunM, type LatLng, type OtherBuilding, type RoofFigures, type RoofJob, type RoofResult } from './lookup';
import { ringAreaM2, ringPerimeterM } from './trace';

export const BUILDING_ROLES = ['garage', 'attic', 'out'] as const;
export type BuildingRole = (typeof BUILDING_ROLES)[number];
export const BUILDING_ROLE_WORDS: Record<BuildingRole, string> = { garage: 'Garage', attic: 'Living space', out: 'Leave out' };
/** Buildings a house keeps at most. */
export const MAX_BUILDINGS = 6;

const finite = z.number().finite();
const latLng = z.object({ lat: finite.min(-90).max(90), lng: finite.min(-180).max(180) });

/** A building kept with the house (lib/roof/choices, saved with the lookup). */
export const addedBuildingSchema = z.object({
  id: z.string().min(1).max(64),
  /** "Building 2", or what the estimator answered it is. */
  name: z.string().trim().min(1).max(60),
  /** Its outline to the drip edge. */
  ring: z.array(latLng).min(3).max(200),
  role: z.enum(BUILDING_ROLES),
  /** Google's files (otherBuildings), a tap on the photo (its own lookup), or traced by hand. */
  from: z.enum(['google', 'tap', 'traced']),
  /** The lookup that measured it (a tap), or null. */
  lookupId: z.string().max(64).nullable(),
});
export type AddedBuilding = z.infer<typeof addedBuildingSchema>;

/** The buildings this app can read from a stored list (the rest are left out). */
export function readBuildings(v: unknown): AddedBuilding[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((b) => {
    const r = addedBuildingSchema.safeParse(b);
    return r.success ? [r.data] : [];
  }).slice(0, MAX_BUILDINGS);
}

/** The biggest ring of an outline. */
const biggest = (rings: readonly (readonly LatLng[])[]): LatLng[] | null => {
  const ring = [...rings].sort((a, b) => ringAreaM2(b) - ringAreaM2(a))[0];
  return ring && ring.length >= 3 ? ring.map((p) => ({ ...p })) : null;
};

/** A building that lies this much (or more) inside another outline is that one (a shed inside a house traced round it). */
export const MOSTLY_INSIDE = 0.6;

/** Whether two outlines are the same building: the same shape (IoU), or one mostly inside the other. */
const sameBuilding = (a: readonly (readonly LatLng[])[], b: readonly (readonly LatLng[])[]) => outlineIoU(a, b) >= SAME_OUTLINE_IOU || outlineInside(a, b) >= MOSTLY_INSIDE;

/**
 * The other buildings Google sent that could be added, nearest first, with their size seen from
 * above and their floor inside the walls at this overhang (what the building counts once added).
 * Not one that is the house (`house`: the outline the numbers use, traced on the photo when it was)
 * or a building already kept.
 */
export function candidateBuildings(
  r: Pick<RoofResult, 'otherBuildings'>,
  kept: readonly AddedBuilding[] = [],
  house: readonly (readonly LatLng[])[] = [],
  overhangIn = 0,
): Array<{ index: number; building: OtherBuilding; sqft: number; floorSqft: number; ring: LatLng[] }> {
  const out: Array<{ index: number; building: OtherBuilding; sqft: number; floorSqft: number; ring: LatLng[] }> = [];
  (r.otherBuildings ?? []).forEach((building, index) => {
    const ring = biggest(building.polys);
    if (!ring) return;
    if (alreadyCounted(ring, { outline: house }, kept)) return;
    out.push({ index, building, sqft: building.areaM2 * SQFT_PER_M2, floorSqft: buildingNumbers({ ring }, overhangIn).floorSqft, ring });
  });
  return out;
}

/**
 * Whether an outline is a building already counted: the house itself (`house.outline`: the outline
 * the numbers use, traced on the photo when it was), or a building already kept. The name of the one
 * it is, or null.
 */
export function alreadyCounted(ring: readonly LatLng[], house: { outline: readonly (readonly LatLng[])[] }, kept: readonly AddedBuilding[]): string | null {
  if (house.outline.length && sameBuilding(house.outline, [ring])) return 'the house';
  const same = kept.find((b) => sameBuilding([b.ring], [ring]));
  return same ? same.name : null;
}

/** The next building's name: "Building 2" (the house is the first). */
export function nextBuildingName(kept: readonly AddedBuilding[]): string {
  let n = 2;
  while (kept.some((b) => b.name === `Building ${n}`)) n++;
  return `Building ${n}`;
}

/**
 * A building from a lookup of a roof tapped on the photo: its outline (its biggest ring), or none
 * when Google traced no outline for it.
 */
export function buildingFromLookup(found: Pick<RoofResult, 'outline'>, kept: readonly AddedBuilding[], o: { id: string; lookupId: string | null; role?: BuildingRole }): AddedBuilding | null {
  const ring = biggest(found.outline);
  if (!ring) return null;
  return { id: o.id, name: nextBuildingName(kept), ring, role: o.role ?? 'garage', from: 'tap', lookupId: o.lookupId };
}

/** A building's own numbers at this overhang: its floor inside the walls (sq ft) and its wall run (ft). */
export function buildingNumbers(b: Pick<AddedBuilding, 'ring'>, overhangIn: number): { floorSqft: number; wallRunFt: number; footprintSqft: number } {
  const A = ringAreaM2(b.ring);
  const P = ringPerimeterM(b.ring);
  const d = overhangIn * M_PER_IN;
  return { floorSqft: atticFloorM2(A, P, d, 0) * SQFT_PER_M2, wallRunFt: (wallRunM(P, d) ?? 0) * FT_PER_M, footprintSqft: A * SQFT_PER_M2 };
}

/** Whether a building counts in an area of this job: a Garage in the garage ceiling, living space in the rest. */
export const buildingCounts = (b: Pick<AddedBuilding, 'role'>, job: RoofJob) => (job === 'garage' ? b.role === 'garage' : b.role === 'attic');

/**
 * The house's numbers with the buildings counted for this job added: the floor (and the roof deck,
 * at the house's own deck-to-floor ratio, the pitch the buildings have no faces for) and the wall
 * run. The same figures when none counts.
 */
export function withBuildings(f: RoofFigures, buildings: readonly AddedBuilding[], job: RoofJob, overhangIn: number): RoofFigures {
  const counted = buildings.filter((b) => buildingCounts(b, job));
  if (!counted.length) return f;
  const add = counted.map((b) => buildingNumbers(b, overhangIn));
  const floor = add.reduce((s, x) => s + x.floorSqft, 0);
  const run = add.reduce((s, x) => s + x.wallRunFt, 0);
  const ratio = f.deckSqft !== null && f.floorSqft > 0 ? f.deckSqft / f.floorSqft : null;
  return {
    ...f,
    floorSqft: f.floorSqft + floor,
    deckSqft: f.deckSqft === null ? null : f.deckSqft + floor * (ratio ?? 1),
    wallRunFt: usesWallRun(job) && f.wallRunFt !== null ? f.wallRunFt + run : f.wallRunFt,
  };
}

/**
 * Each building's line for the takeoff: the house's number, then each building's subtotal and what
 * it is ("Building 2 · Garage · 480 sq ft"), and the total for this area.
 */
export function buildingLines(houseSqft: number, buildings: readonly AddedBuilding[], job: RoofJob, overhangIn: number): { lines: Array<{ id: string; name: string; role: BuildingRole; sqft: number; counted: boolean }>; total: number } {
  const lines = buildings.map((b) => ({ id: b.id, name: b.name, role: b.role, sqft: buildingNumbers(b, overhangIn).floorSqft, counted: buildingCounts(b, job) }));
  return { lines, total: houseSqft + lines.filter((l) => l.counted).reduce((s, l) => s + l.sqft, 0) };
}

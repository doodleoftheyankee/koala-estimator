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
// counted to the house's number, and the takeoff lists each with its subtotal. A building the house's
// traced outline takes in (kept, then the house traced round it) is still kept, with its answer, and
// is counted once (buildingParts). Pure.
import { z } from 'zod';
import { outlineInside, outlineIoU, SAME_OUTLINE_IOU } from './geometry';
import { atticFloorM2, FT_PER_M, M_PER_IN, SQFT_PER_M2, usesWallRun, wallRunM, type LatLng, type OtherBuilding, type RoofFigures, type RoofJob, type RoofResult } from './lookup';
import { ringAreaM2, ringPerimeterM, tracedOver } from './trace';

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

/** The house the buildings are counted with: the lookup the numbers use (lib/roof/trace withTrace: its outline traced on the photo, when it was). */
export type BuildingsHouse = Pick<RoofResult, 'traced' | 'outline' | 'footprintM2' | 'perimeterM' | 'sharedWallM' | 'tracedBuildings'>;

/** The house's own figures for an area (lib/roof/lookup roofFigures), what a building the trace takes in comes off. */
export type HouseFigures = Pick<RoofFigures, 'floorSqft' | 'excludedSqft' | 'footprintSqft' | 'wallOverhangM'>;

/**
 * The house's floor (sq ft) less a part of its outline `m2` big whose outline is `wallM` longer than
 * the wall it leaves (another building the trace takes in): the contract's floor on the rest, as if
 * traced without it (its ground less the overhang along its own walls only), the parts left out still
 * off by their share.
 */
function floorWithout(own: HouseFigures, m2: number, wallM: number): number {
  const A = own.footprintSqft / SQFT_PER_M2;
  const out = own.excludedSqft / SQFT_PER_M2;
  if (!(m2 > 0) || !(A > out) || !(own.floorSqft > 0)) return own.floorSqft;
  // The floor with nothing left out, then without the part.
  const all = (own.floorSqft / SQFT_PER_M2) * (A / (A - out));
  const rest = A - m2;
  return rest > 0 ? Math.max(0, all - (m2 - wallM * own.wallOverhangM)) * Math.max(0, 1 - out / rest) * SQFT_PER_M2 : 0;
}

export interface BuildingPart {
  b: AddedBuilding;
  /** It counts in this area (a Garage in the garage ceiling, living space in the rest). */
  counts: boolean;
  /** Its own floor inside the walls (sq ft), whatever the trace. */
  ownSqft: number;
  /** What it adds to this area: its floor (sq ft) and its wall run (ft); 0 where it doesn't count. */
  addsSqft: number;
  addsWallFt: number;
  /** The share of it (0 to 1) the house's traced outline takes in. */
  inTrace: number;
}

/**
 * Each building's part in this area's number, and what the house gives up to them. A building the
 * house's traced outline takes in (kept, then the house traced round it: an attached part Google
 * split off) is counted once: one that counts where the house does (living space, in the attic
 * floor, the walls and the rest) adds only its part outside the trace, which has the rest; one that
 * doesn't (a Garage, or left out) takes its part inside the trace off the house, as a lower roof
 * answered so does, and a Garage still counts whole in the Garage area. Going back to Google's
 * outline counts each whole where it counts, as before the trace. The trace gives a kept building's
 * part to no face (withTrace with the buildings: `house.tracedBuildings`), so it is in every area's
 * outline: the Garage area takes it off too, whatever the building is (a Garage counts whole there).
 * Traced without them, its part went with the face next to it, a house face as a rule. What comes off
 * is what the trace added for it (floorWithout, `own`: the house's figures for this area).
 */
export function buildingParts(buildings: readonly AddedBuilding[], job: RoofJob, own: HouseFigures, overhangIn: number, house: BuildingsHouse | null = null): { parts: BuildingPart[]; houseLessSqft: number; houseLessWallFt: number } {
  // The traced outline (withTrace puts it in place of Google's; one kept as it was is Google's own biggest ring).
  const traced = house?.traced ? biggest(house.outline) : null;
  // The buildings' parts the house gives up: their ground and how much longer the outline is for them.
  let takenM2 = 0;
  let takenWallM = 0;
  let houseLessWallFt = 0;
  const parts = buildings.map((b): BuildingPart => {
    const itself = buildingNumbers(b, overhangIn);
    const counts = buildingCounts(b, job);
    const over = traced ? tracedOver(b.ring, traced) : { sharedM2: 0, wallsM: 0 };
    const area = ringAreaM2(b.ring);
    const inTrace = area > 0 ? Math.min(1, over.sharedM2 / area) : 0;
    if (job === 'garage') {
      if (house?.tracedBuildings?.includes(b.id)) {
        takenM2 += over.sharedM2;
        takenWallM += over.wallsM;
      }
      return { b, counts, ownSqft: itself.floorSqft, addsSqft: counts ? itself.floorSqft : 0, addsWallFt: counts ? itself.wallRunFt : 0, inTrace };
    }
    if (counts) return { b, counts, ownSqft: itself.floorSqft, addsSqft: itself.floorSqft * (1 - inTrace), addsWallFt: itself.wallRunFt * (1 - inTrace), inTrace };
    takenM2 += over.sharedM2;
    takenWallM += over.wallsM;
    houseLessWallFt += over.wallsM * FT_PER_M;
    return { b, counts, ownSqft: itself.floorSqft, addsSqft: 0, addsWallFt: 0, inTrace };
  });
  return { parts, houseLessSqft: own.floorSqft - floorWithout(own, takenM2, takenWallM), houseLessWallFt };
}

/**
 * The house's numbers with the buildings counted for this job added: the floor (and the roof deck,
 * at the house's own deck-to-floor ratio, the pitch the buildings have no faces for) and the wall
 * run, each building once (buildingParts: `house` is the lookup the numbers use, its outline traced
 * on the photo when it was). The same figures when none counts and the trace takes none in.
 */
export function withBuildings(f: RoofFigures, buildings: readonly AddedBuilding[], job: RoofJob, overhangIn: number, house: BuildingsHouse | null = null): RoofFigures {
  const { parts, houseLessSqft, houseLessWallFt } = buildingParts(buildings, job, f, overhangIn, house);
  const counted = parts.filter((p) => p.counts);
  if (!counted.length && houseLessSqft === 0 && houseLessWallFt === 0) return f;
  const floor = counted.reduce((s, x) => s + x.addsSqft, 0);
  const run = counted.reduce((s, x) => s + x.addsWallFt, 0);
  const ratio = f.deckSqft !== null && f.floorSqft > 0 ? f.deckSqft / f.floorSqft : null;
  const own = Math.max(0, f.floorSqft - houseLessSqft);
  return {
    ...f,
    floorSqft: own + floor,
    deckSqft: f.deckSqft === null ? null : (own + floor) * (ratio ?? 1),
    wallRunFt: usesWallRun(job) && f.wallRunFt !== null ? Math.max(0, f.wallRunFt - houseLessWallFt) + run : f.wallRunFt,
  };
}

/**
 * Each building's line for the takeoff: the house's number (`own`: its figures for this area, less
 * what of it a building the trace takes in has, buildingParts), then each building's own number,
 * what it is ("Building 2 · Garage · 480 sq ft") and what it adds here, and the total for this area.
 */
export function buildingLines(
  houseFigures: HouseFigures,
  buildings: readonly AddedBuilding[],
  job: RoofJob,
  overhangIn: number,
  house: BuildingsHouse | null = null,
): { lines: Array<{ id: string; name: string; role: BuildingRole; sqft: number; addsSqft: number; counted: boolean }>; house: number; total: number } {
  const { parts, houseLessSqft } = buildingParts(buildings, job, houseFigures, overhangIn, house);
  const lines = parts.map(({ b, ownSqft, addsSqft, counts }) => ({ id: b.id, name: b.name, role: b.role, sqft: ownSqft, addsSqft, counted: counts && addsSqft > 0 }));
  const own = Math.max(0, houseFigures.floorSqft - houseLessSqft);
  return { lines, house: own, total: own + lines.filter((l) => l.counted).reduce((s, l) => s + l.addsSqft, 0) };
}

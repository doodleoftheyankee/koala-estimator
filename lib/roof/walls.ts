// The wall run made into square feet (P1-D): exterior walls take the run × the wall height × the
// stories, and a rim joist the band length (the run × the floors with a rim joist) at about a foot
// high. Both go into the area's Measure (walls mode), so Measure shows and keeps what was used and
// the estimator can change it there. The height steppers offer 8, 9 and 10 ft; with no height
// chosen, the wall run goes into Measure alone and it waits for the height, as before. Pure.
import { num } from '@/lib/format';
import { structureHeights } from './extras';
import type { RoofResult } from './lookup';

/** Wall heights offered (feet per story). */
export const WALL_HEIGHTS_FT = [8, 9, 10] as const;
/** Stories (walls) or floors with a rim joist (the band), offered. */
export const FLOOR_CHOICES = [1, 2, 3] as const;
/**
 * A rim joist's height for its square feet: about a foot (a 2×10 band on its sill plate). It goes
 * into Measure as the height, where the estimator can change it.
 */
export const RIM_HEIGHT_FT = 1;
/** Most stories or floors a setup holds (more than the steppers offer, for a later screen). */
const MAX_FLOORS = 5;
/** Tallest wall per story a setup holds (feet). */
const MAX_HEIGHT_FT = 20;

/** The house's walls as the estimator set them: height per story (null: not chosen), stories, and floors with a rim joist. */
export interface WallSetup {
  heightFt: number | null;
  stories: number;
  rimFloors: number;
}

export const DEFAULT_WALL_SETUP: WallSetup = Object.freeze({ heightFt: null, stories: 1, rimFloors: 1 });

const floors = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= MAX_FLOORS ? v : 1);

/** A setup with every part in range: a height that isn't a sensible wall is not chosen; stories and floors are 1 to 5 (else 1). */
export function wallSetup(v?: Partial<WallSetup> | null): WallSetup {
  const h = v?.heightFt;
  return {
    heightFt: typeof h === 'number' && Number.isFinite(h) && h > 0 && h <= MAX_HEIGHT_FT ? h : null,
    stories: floors(v?.stories),
    rimFloors: floors(v?.rimFloors),
  };
}

/** The wall's whole height (per story × stories), or null while no height is chosen. */
export const wallHeightFt = (s: WallSetup): number | null => (s.heightFt === null ? null : s.heightFt * s.stories);

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * "Wall area ≈ 184 ft × 8 ft = 1,472 sq ft" (before windows and doors); with stories: "Wall area ≈
 * 184 ft × 18 ft (2 stories of 9 ft) = 3,312 sq ft". Null while no height is chosen.
 */
export function wallAreaText(runFt: number, s: WallSetup): string | null {
  const h = wallHeightFt(s);
  if (h === null) return null;
  const how = s.stories > 1 ? ` (${plural(s.stories, 'story', 'stories')} of ${num(s.heightFt!)} ft)` : '';
  return `Wall area ≈ ${num(runFt)} ft × ${num(h)} ft${how} = ${num(Math.round(runFt * h))} sq ft`;
}

/** "Band length = wall run × floors: 112 ft × 2 = 224 ft". */
export function bandText(runFt: number, rimFloors: number): string {
  return `Band length = wall run × floors: ${num(runFt)} ft × ${rimFloors} = ${num(runFt * rimFloors)} ft`;
}

/**
 * Where the house's walls start before the estimator sets them: the stories Google's surface heights
 * give the main roof (contract 1.3: one story under a 5.4 m eave, two under 8.4 m), for the walls'
 * stories and the floors with a rim joist; one when they weren't measured. No height is chosen.
 */
export function wallDefaults(r: Pick<RoofResult, 'heights'> | null): WallSetup {
  const main = r ? structureHeights(r)[0] : undefined;
  const stories = main ? Math.min(FLOOR_CHOICES.at(-1)!, Math.max(1, main.stories)) : 1;
  return wallSetup({ heightFt: null, stories, rimFloors: stories });
}

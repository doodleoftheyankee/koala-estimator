// What the roof takeoff screens say about the aerial photo, worked out from the lookup itself:
// the scale bar on the photo, the source line under the numbers (with the date of the photo on
// screen), and the house-check state.
// Pure (no DOM), so it is tested on the Roof Takeoff fixtures (photo.test.ts).
import { FT_PER_M, imageryText, MAP_SIZE, mapFrame, mapZoom, metersBetween, QUALITY_WORDS, type RoofResult } from './lookup';

/** Scale bar lengths, in feet: a bar always shows one of these round lengths. */
const SCALE_STEPS = [5, 10, 20, 25, 50, 100, 200, 250, 500, 1000] as const;
/** The bar takes about this share of the photo's width (never more). */
const SCALE_SHARE = 0.25;

export interface ScaleBar {
  /** The bar's length in feet (a round number from SCALE_STEPS). */
  feet: number;
  /** The bar's width as a share of the photo's width on screen (0 to 1). */
  share: number;
}

/**
 * The scale bar for the photo as shown: Google's static photos are north-up Web Mercator, so the
 * feet across the photo come from the map frame itself. `magnify` is how much the screen enlarges
 * the middle of the photo (mapShapes().magnify; 1 while picking the right roof).
 */
export function scaleBar(r: Pick<RoofResult, 'center' | 'box'>, magnify = 1, maxShare = SCALE_SHARE): ScaleBar | null {
  const view = mapFrame(r.center, mapZoom(r.box));
  const left = view.toLatLng(0, MAP_SIZE / 2);
  const right = view.toLatLng(MAP_SIZE, MAP_SIZE / 2);
  const feetAcross = (metersBetween(left, right) * FT_PER_M) / Math.max(1, magnify);
  if (!Number.isFinite(feetAcross) || feetAcross <= 0) return null;
  // `maxShare`: the most of the photo's width the bar may take (less in a small chip), so the bar
  // is always exactly as long as it says.
  const fits = SCALE_STEPS.filter((ft) => ft / feetAcross <= Math.min(SCALE_SHARE, maxShare));
  const feet = fits.at(-1);
  return feet ? { feet, share: feet / feetAcross } : null;
}

export type PhotoQuality = { label: string; tone: 'ok' | 'draft' | 'warn' };

/** The photo's detail in words ("Good photo"), with a tone for its tag; null when not known. */
export function photoQuality(r: Pick<RoofResult, 'quality'>): PhotoQuality | null {
  const q = r.quality ? QUALITY_WORDS[r.quality] : undefined;
  if (!q) return null;
  return {
    label: q.label,
    tone: q.tone === 'green' ? 'ok' : q.tone === 'amber' ? 'warn' : 'draft',
  };
}

/**
 * Which photo is under the roof lines: Google's own (contract 1.3, the one the roof was measured on,
 * placed by its bounds) or the map photo (Static Maps: another product, undated, can sit 1 to 3 m
 * off). RoofMap says which it shows.
 */
export type PhotoShown = 'solar' | 'map';

/** The photo a result shows when nothing has failed: Google's own when it came with the lookup. */
export const photoShown = (r: Pick<RoofResult, 'photo'>): PhotoShown => (r.photo ? 'solar' : 'map');

/**
 * Where the numbers come from and the date of the photo actually on screen: "Aerial photo · May
 * 2024" for Google's own photo (its own capture date); the map photo has no date of its own, so
 * "Aerial photo · date unknown · measured on Jun 2023 imagery" (it used to be given the measuring
 * photo's date).
 */
export function sourceLine(r: Pick<RoofResult, 'imagery'> & Partial<Pick<RoofResult, 'photo'>>, shown: PhotoShown = photoShown(r)): string {
  if (shown === 'solar' && r.photo) return `Aerial photo · ${imageryText({ imagery: r.photo.imagery ?? r.imagery }) ?? 'date unknown'}`;
  const measured = imageryText(r);
  return measured ? `Aerial photo · date unknown · measured on ${measured} imagery` : 'Aerial photo · date unknown';
}

/**
 * Where the house check stands, for the house's tag under the photo:
 *   tap      picking the right roof on the photo
 *   check    Google placed the address roughly, a roof was tapped, or Google matched another house
 *            than the one typed (`mismatch`): the estimator must say
 *   checked  the estimator said this is the house
 *   found    Google matched the house itself (exactly, and the one typed)
 */
export type HouseState = 'tap' | 'check' | 'checked' | 'found';

export function houseState(r: Pick<RoofResult, 'precision'>, confirmed: boolean, picking: boolean, mismatch = false): HouseState {
  if (picking) return 'tap';
  if (r.precision === 'ROOFTOP' && !mismatch) return 'found';
  return confirmed ? 'checked' : 'check';
}

export const HOUSE_CHIP: Record<HouseState, string> = {
  tap: 'Tap the right roof',
  check: 'Check the house',
  checked: 'Right house',
  found: 'House found',
};

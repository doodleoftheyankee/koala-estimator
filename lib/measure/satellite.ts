// What Measure shows from the estimate's satellite lookup, so numbers the lookup already has are
// not typed again: the footprint (to ten square feet, as the lookup says it) and the main pitch.
// Pure.
import { num } from '@/lib/format';
import { mainPitch, pitchText, roundSqft, SQFT_PER_M2, type RoofResult } from '@/lib/roof/lookup';

export interface SatelliteHint {
  /** The roof seen from above, to the drip edge, to ten square feet. */
  footprintSqft: number;
  /** The main pitch, rise per 12 (whole from 2/12 up); null with no roof faces. */
  rise: number | null;
  /** "6/12", or null. */
  pitch: string | null;
  /** "Satellite: footprint 2,340 · pitch 6/12". */
  text: string;
}

export function satelliteHint(r: Pick<RoofResult, 'footprintM2' | 'segments'> | null | undefined): SatelliteHint | null {
  if (!r) return null;
  const footprintSqft = roundSqft(r.footprintM2 * SQFT_PER_M2);
  const rise = mainPitch(r.segments);
  const pitch = rise === null ? null : pitchText(rise);
  return { footprintSqft, rise, pitch, text: `Satellite: footprint ${num(footprintSqft)}${pitch ? ` · pitch ${pitch}` : ''}` };
}

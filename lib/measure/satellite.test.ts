import { describe, expect, it } from 'vitest';
import fixture from '@/lib/roof/__fixtures__/takeoff.json';
import { compactTakeoff, takeoffSchema, type RoofResult } from '@/lib/roof/lookup';
import { satelliteHint } from './satellite';

const elkton = (): RoofResult => compactTakeoff(takeoffSchema.parse(structuredClone(fixture)));

describe('satelliteHint: what Measure shows from the estimate\'s satellite lookup (P1-E)', () => {
  it('the footprint to ten square feet and the main pitch', () => {
    expect(satelliteHint(elkton())).toEqual({ footprintSqft: 2340, rise: 6, pitch: '6/12', text: 'Satellite: footprint 2,340 · pitch 6/12' });
  });

  it('no faces: the footprint alone', () => {
    const r = { ...elkton(), segments: [] };
    expect(satelliteHint(r)).toEqual({ footprintSqft: 2340, rise: null, pitch: null, text: 'Satellite: footprint 2,340' });
  });

  it('nothing without a lookup', () => {
    expect(satelliteHint(null)).toBeNull();
  });
});

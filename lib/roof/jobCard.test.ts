// The Roof card of the field tech sheet, built from Roof Takeoff's own mock answers: the numbers a
// crew reads, the lookup's own confidence words, the house check in one line, and never a price.
import { describe, expect, it } from 'vitest';
import fixture from './__fixtures__/takeoff.json';
import garage from './__fixtures__/roof-takeoff/v1.3/9-garage.json';
import lowDetail from './__fixtures__/roof-takeoff/4-low-detail.json';
import { bandLine, buildRoofCard, cardPitches, CONFIDENCE_WORDS, failureLine, houseLine, jobAddressLine, jobRoofAnswerSchema, roofCardSchema, roofDrawingSchema, ROOF_CARD_VERSION, stateLine } from './jobCard';
import { compactTakeoff, takeoffSchema, type RoofResult } from './lookup';
import { openingNumbers } from './recent';
import { roofSurfaceSqft } from './roofing';
import type { LookupChoices } from './choices';

const read = (body: unknown): RoofResult => compactTakeoff(takeoffSchema.parse(structuredClone(body)));
const ELKTON = read(fixture);
const GARAGE = read(garage);
const NOW = new Date('2026-12-23T15:00:00Z');
const input = { lookupId: 'l-1', stamp: 'l-1:abc', choices: null, check: null, jobAddress: '12 Elkton Rd, Newark, DE 19711', now: NOW };

describe('the Roof card', () => {
  it('says the numbers the lookup opens on, rounded as satellite figures are', () => {
    const { card } = buildRoofCard(ELKTON, input);
    const opens = openingNumbers(ELKTON, null);
    expect(card.v).toBe(ROOF_CARD_VERSION);
    expect(card.figures.atticFloorSqft).toBe(1450);
    expect(card.figures.atticFloorSqft).toBe(Math.round(opens.atticFloorSqft! / 10) * 10);
    expect(card.figures.roofSqft).toBe(Math.round(roofSurfaceSqft(ELKTON)! / 10) * 10);
    expect(card.figures.pitches[0]).toBe('6/12');
    expect(card.figures.faces).toBe(ELKTON.segments.length);
    expect(card.address).toBe(ELKTON.address);
    expect(card.photoMonth).toBe('Jun 2023');
    expect(roofCardSchema.safeParse(card).success).toBe(true);
  });

  it('gives eaves, ridges and rakes only when the lookup measured the roof edges, and stories only with heights', () => {
    const g = buildRoofCard(GARAGE, { ...input, jobAddress: '9 Garage Ct, Newark, DE 19711' }).card;
    expect(g.figures.eaveFt).toBeGreaterThan(0);
    expect(g.figures.ridgeFt).toBeGreaterThan(0);
    expect(g.figures.stories).toBeGreaterThanOrEqual(1);
    const bare = buildRoofCard({ ...ELKTON, edges: [], edgeTotalsM: { ridge: 0, hip: 0, valley: 0, eave: 0, rake: 0, step: 0, headwall: 0, break: 0 }, heights: null }, input).card;
    expect([bare.figures.eaveFt, bare.figures.ridgeFt, bare.figures.rakeFt, bare.figures.stories]).toEqual([null, null, null, null]);
  });

  it('follows the choices saved with the lookup (the overhang), as the Roof lookup page does', () => {
    const choices: LookupChoices = { overhangIn: 24, roles: {}, faces: {}, wastePct: null };
    const wide = buildRoofCard(ELKTON, { ...input, choices }).card;
    expect(wide.figures.atticFloorSqft).toBe(Math.round(openingNumbers(ELKTON, choices).atticFloorSqft! / 10) * 10);
    expect(wide.figures.atticFloorSqft).toBeLessThan(1450);
  });

  it("says the confidence in the lookup's own words, never the estimator's questions", () => {
    const { card } = buildRoofCard(ELKTON, input);
    expect(card.confidence.label).toBe('Check');
    expect(CONFIDENCE_WORDS[card.confidence.level]).toBe('Confidence: Check');
    expect(card.confidence.reasons).toContain('Medium-detail photo: check the pitch on site.');
    expect(card.confidence.reasons.join(' ')).not.toMatch(/what is under|white outline/);
    expect(card.confidence.reasons.length).toBeLessThanOrEqual(2);
    expect(bandLine(card.confidence.bandPct)).toBe('Sizes may be about 10% off either way.');
    const low = buildRoofCard(read(lowDetail), { ...input, jobAddress: null }).card;
    expect(low.confidence.label).toBe('Low');
  });

  it('says so first when Google matched another house than the job’s address', () => {
    const { card } = buildRoofCard(ELKTON, { ...input, jobAddress: '878 Elkton Rd, Newark, DE 19711' });
    expect(card.confidence.reasons[0]).toMatch(/878/);
    expect(card.confidence.reasons[0]).toMatch(/12/);
    expect(card.house.found).toBe(false);
    // Once someone checked the house, it is no longer said.
    const checked = buildRoofCard(ELKTON, { ...input, jobAddress: '878 Elkton Rd, Newark, DE 19711', check: { at: '2026-12-20T14:00:00.000Z', by: 'u-1', byName: 'Pat' } }).card;
    expect(checked.confidence.reasons.join(' ')).not.toMatch(/878/);
  });

  it('says whether someone checked it is the right house', () => {
    const unchecked = buildRoofCard(ELKTON, input).card;
    expect(unchecked.house).toEqual({ checked: false, by: null, found: false });
    expect(houseLine(unchecked.house)).toBe('Not checked on site: confirm this is the right house.');
    const checked = buildRoofCard(ELKTON, { ...input, check: { at: '2026-12-20T14:00:00.000Z', by: 'u-1', byName: 'Pat' } }).card;
    expect(houseLine(checked.house)).toBe('Right house: checked by Pat.');
    expect(houseLine({ checked: true, by: null, found: false })).toBe('Right house: checked.');
    const rooftop = buildRoofCard({ ...ELKTON, precision: 'ROOFTOP' }, input).card;
    expect(rooftop.house.found).toBe(true);
    expect(houseLine(rooftop.house)).toBe('Google matched this address to the house.');
  });

  it('sends what the small picture is painted from, with the photo when the lookup has one', () => {
    const { drawing } = buildRoofCard(GARAGE, input);
    expect(drawing.outline.length).toBeGreaterThan(0);
    expect(drawing.photo?.src.startsWith('data:image/')).toBe(true);
    expect(roofDrawingSchema.safeParse(drawing).success).toBe(true);
    expect(buildRoofCard(ELKTON, input).drawing.photo).toBeNull();
    // The faces left out of the attic floor are shaded on the picture, as on the Roof lookup page.
    expect(buildRoofCard(ELKTON, input).drawing.excluded.length).toBeGreaterThan(0);
    // The card says what the stripes on those parts are, and whether the picture has a photo.
    expect(buildRoofCard(ELKTON, input).card).toMatchObject({ leftOut: true, photo: !!ELKTON.photo });
  });

  it('has no price, cost or pay anywhere', () => {
    const { card, drawing } = buildRoofCard(GARAGE, input);
    const keys = JSON.stringify({ card, drawing: { ...drawing, photo: null } });
    expect(keys).not.toMatch(/price|cost|margin|revenue|\$|pay/i);
  });

  it('lists the main pitch first, then another on a tenth of the roof or more', () => {
    const seg = (rise: number, groundM2: number) => ({ n: 1, rise, azimuthDeg: 0, areaM2: groundM2, groundM2, lowSlope: rise < 2, lower: false, center: null });
    expect(cardPitches({ segments: [seg(6, 100), seg(4, 30), seg(9, 5)] }, 6)).toEqual(['6/12', '4/12']);
    expect(cardPitches({ segments: [] }, null)).toEqual([]);
  });
});

describe('the words for a job with no roof to show', () => {
  it('are plain, whole sentences', () => {
    expect(stateLine('looking', { online: true, closed: false })).toBe('Looking up the roof from the satellite photo. This can take a minute.');
    expect(stateLine('no_address', { online: true, closed: false })).toMatch(/^The address is missing, so the roof cannot be looked up\./);
    expect(stateLine('not_configured', { online: true, closed: false })).toBe('The roof lookup is not set up. Ask the office.');
    expect(stateLine('none', { online: false, closed: false })).toBe('No roof on this phone yet. It is looked up the next time this job is opened with signal.');
    expect(stateLine('none', { online: true, closed: true })).toBe('No roof lookup was saved for this job.');
    expect(failureLine('not_found')).toBe('Google could not find this house from the address. Ask the office to check the address.');
    expect(failureLine('no_roof_data')).toBe('Google has no roof data for this house.');
    expect(failureLine('timeout')).toBe('The roof lookup did not answer.');
  });
  it("puts a job's address on one line", () => {
    expect(jobAddressLine({ street: '4 Gable Test Ln', city: 'Newark', state: 'DE', zip: '19711' })).toBe('4 Gable Test Ln, Newark, DE 19711');
    expect(jobAddressLine({ street: null, city: 'Newark', state: null, zip: null })).toBe('Newark');
  });
  it('reads an answer whose card does not read as an answer without a card (an older or newer server)', () => {
    const a = jobRoofAnswerSchema.parse({ state: 'done', stamp: 's', card: { v: 99, nope: true }, extra: 1 });
    expect(a.state).toBe('done');
    expect(a.card).toBeUndefined();
  });
});

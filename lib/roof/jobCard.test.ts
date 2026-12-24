// The Roof card of the field tech sheet, built from Roof Takeoff's own mock answers: the numbers a
// crew reads, the lookup's own confidence words, the house check in one line, and never a price.
import { describe, expect, it } from 'vitest';
import fixture from './__fixtures__/takeoff.json';
import garage from './__fixtures__/roof-takeoff/v1.3/9-garage.json';
import garagePin from './__fixtures__/roof-takeoff/v1.3/9-garage-pin.json';
import lowDetail from './__fixtures__/roof-takeoff/4-low-detail.json';
import { bandLine, buildRoofCard, cardPitches, CONFIDENCE_WORDS, failureLine, houseLine, jobAddressLine, jobRoofAnswerSchema, roofCardSchema, roofDrawingSchema, ROOF_CARD_VERSION, stateLine } from './jobCard';
import { compactTakeoff, takeoffSchema, type RoofResult } from './lookup';
import { openingNumbers } from './recent';
import { roofSurfaceSqft } from './roofing';
import type { LookupChoices } from './choices';
import { roofStructures } from './structures';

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
    expect(card.jobAddress).toBe('12 Elkton Rd, Newark, DE 19711');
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
    // Google matching the address is not someone looking: the card still asks to confirm the house.
    expect(rooftop.house).toEqual({ checked: false, by: null, found: true });
    expect(houseLine(rooftop.house)).toBe('Not checked on site: confirm this is the right house. Google matched the address to it, but nobody has looked.');
  });

  it('says a lookup made for another address than the job has now, when Google named no house', () => {
    const road = { ...ELKTON, address: 'Elkton Rd, Newark, DE 19711, USA', precision: 'ROOFTOP' as const };
    const { card } = buildRoofCard(road, { ...input, jobAddress: '21 Elkton Rd, Newark, DE 19711', lookedUpFor: '12 Elkton Rd, Newark, DE 19711' });
    expect(card.confidence.reasons[0]).toBe('This roof was looked up for 12 Elkton Rd, Newark, DE 19711, not for the address of this job.');
    expect(card.house.found).toBe(false);
  });

  it('never points a crew to a control the card does not have', () => {
    const bare = (r: Partial<RoofResult>) => buildRoofCard({ ...GARAGE, warnings: [], warningCodes: [], ...r }, { ...input, jobAddress: GARAGE.address }).card.confidence.reasons.join(' ');
    expect(bare({ faces: [] })).toContain('Not every part of this roof could be measured from the photo. Check it on site.');
    expect(bare({ segments: [] })).toContain('Google has no roof faces for this house. Measure the pitch on site.');
    const wordy = bare({ warnings: ['Something new here. Tap the right roof on the image, or measure it from photos.'], warningCodes: ['OTHER'] });
    expect(wordy).toContain('Something new here.');
    for (const s of [bare({ faces: [] }), bare({ segments: [] }), wordy]) expect(s).not.toMatch(/list of roof parts|be picked|left out|Tap |by hand/);
  });

  it('never says Check or Low without saying why', () => {
    // The only thing open is a lower roof nobody answered: an estimator's question, said here as a fact.
    const clean = { ...ELKTON, quality: 'HIGH' as const, precision: 'ROOFTOP' as const, imagery: { year: 2026, month: 6 }, warnings: [], warningCodes: [] };
    const lower = buildRoofCard(clean, input).card.confidence;
    expect(lower.level).toBe('check');
    expect(lower.reasons).toEqual(['A lower roof (a garage or porch?) is not counted in the attic floor. Check it on site.']);
    // Only where Google placed the address is in doubt.
    const placed = buildRoofCard({ ...clean, precision: 'RANGE_INTERPOLATED' }, { ...input, choices: { overhangIn: 12, roles: Object.fromEntries(roofStructures(clean).filter((x) => x.lower).map((x) => [x.id, 'garage'])), faces: {}, wastePct: null } as LookupChoices }).card.confidence;
    expect(placed.level).toBe('check');
    expect(placed.reasons).toEqual(["Google placed this address roughly. The outline may be on a neighbour's house."]);
    // Low keeps its own reason however much else there is to say.
    const low = buildRoofCard({ ...clean, quality: 'LOW' }, { ...input, jobAddress: '878 Elkton Rd, Newark, DE 19711' }).card.confidence;
    expect(low.reasons.join(' ')).toMatch(/878.*lower roof.*Blurry photo/);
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

  it('says striped only of parts the picture has stripes on; parts with no measured shape are said another way', () => {
    const { card, drawing } = buildRoofCard({ ...ELKTON, faces: [] }, input);
    expect(drawing.excluded.length).toBeGreaterThan(0);
    expect(card).toMatchObject({ leftOut: false, leftOutUnseen: true });
    expect(buildRoofCard(ELKTON, input).card).toMatchObject({ leftOut: true, leftOutUnseen: false });
    // Some with a shape, some without: both.
    const one = drawing.excluded[0]!;
    expect(buildRoofCard({ ...ELKTON, faces: ELKTON.faces.filter((f) => f.n === one || !drawing.excluded.includes(f.n)) }, input).card).toMatchObject({ leftOut: true, leftOutUnseen: true });
    // A copy kept before this was said still reads.
    const before: Partial<typeof card> = { ...card };
    delete before.leftOutUnseen;
    expect(roofCardSchema.parse(before).leftOutUnseen).toBe(false);
  });

  it('a roof picked on the photo that nobody checked: says that, never that Google placed an address', () => {
    const { card } = buildRoofCard(read(garagePin), { ...input, picked: true });
    expect(card.confidence.level).toBe('check');
    expect(card.confidence.reasons).toEqual(['This roof was picked on the photo, and nobody has checked that it is the right house.']);
  });

  it('never gives the job’s address as the one Google matched (a roof picked on the photo)', () => {
    const { card } = buildRoofCard({ ...ELKTON, address: null }, { ...input, picked: true });
    expect(card).toMatchObject({ address: null, picked: true, jobAddress: input.jobAddress });
    // Half an address is nothing to look up in the tool.
    expect(buildRoofCard(ELKTON, { ...input, jobAddress: 'Newark, DE' }).card.jobAddress).toBeNull();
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
    expect(failureLine('address_changed')).toMatch(/^The address of this job changed after its roof was looked up\./);
    expect(stateLine('none', { online: true, closed: false, unreachable: true })).toBe('The roof could not be loaded. Open this job again to try once more.');
  });
  it('never send the owner or the office to the office', () => {
    for (const code of ['not_found', 'invalid', 'refused', 'not_configured']) {
      expect(failureLine(code)).toContain('Ask the office');
      expect(failureLine(code, true)).not.toMatch(/ask the office/i);
    }
    for (const state of ['no_address', 'not_configured'] as const) {
      expect(stateLine(state, { online: true, closed: false })).toContain('Ask the office');
      expect(stateLine(state, { online: true, closed: false, office: true })).not.toMatch(/ask the office/i);
    }
    expect(stateLine('no_address', { online: true, closed: false, office: true })).toContain("Add the street, town, state and ZIP to the job's address.");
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

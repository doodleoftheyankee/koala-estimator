import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import fixture from './__fixtures__/takeoff.json';
import { checkOnSite, compactTakeoff, koalaWording, NO_ROOF_MESSAGE, roofFigures, takeoffSchema, type RoofResult } from './lookup';
import {
  bandRange,
  CONFIDENCE_BAND_PCT,
  MAX_REASONS,
  paperChecks,
  photoAgeMonths,
  readWarning,
  readWarnings,
  roofConfidence,
  warningCode,
  WARNING_CODES,
  type ConfidenceLevel,
  type ReasonCode,
  type WarningCode,
} from './confidence';
import { defaultRoles, roofStructures, startFaces } from './structures';
import { summaryText, takeoffData } from './roofing';

const clone = <T>(v: T): T => structuredClone(v);
const read = (body: unknown): RoofResult => compactTakeoff(takeoffSchema.parse(body));
const dir = join(import.meta.dirname, '__fixtures__', 'roof-takeoff');
const body = (file: string) => JSON.parse(readFileSync(join(dir, file), 'utf8'));
const elkton = () => read(clone(fixture));
/** The day these were written: the made-up house's photo (Jun 2023) is 42 months old, the mock houses' (May 2024) 31. */
const NOW = new Date(2026, 11, 1);
const codes = (xs: ReadonlyArray<{ code: ReasonCode }>) => xs.map((x) => x.code);

/** Every warning and lookup error Roof Takeoff sends (api/takeoff.js, lib/google.js at contract v1.2), with its code. */
const PARTNER: Array<[string, WarningCode]> = [
  ['Google has no roof data for this spot. Tap the right roof on the image, or measure it from photos.', 'NO_ROOF_DATA'],
  ["Google couldn't find that address. Check the spelling, or add the town and state.", 'ADDRESS_NOT_FOUND'],
  ['Lower-detail imagery. Check the pitch on site.', 'LOW_IMAGERY'],
  ['Google found the building but no roof faces on it. Measure this one on site.', 'NO_FACES'],
  ["Google's roof faces cover 83% of the building. The rest has no pitch data (often small or flat parts), so measure it on site.", 'PARTIAL_FACES'],
  ["Google has no measuring photo for this spot, so the roof outline and edges aren't measured. The attic floor uses Google's building size.", 'NO_LAYERS'],
  ["Google's measuring photo didn't load, so the roof outline and edges aren't measured. The attic floor uses Google's building size. Try again in a minute.", 'NO_LAYERS'],
  ["Google's rooftop outline didn't load, so the roof outline isn't measured. The attic floor uses Google's building size.", 'NO_OUTLINE'],
  ["Couldn't find this roof's outline on Google's photo. The attic floor uses Google's building size.", 'NO_OUTLINE'],
  ["Google's surface heights didn't load, so the face shapes and roof edges (ridges, valleys, eaves) aren't measured.", 'NO_HEIGHTS'],
  ["Google's files for this spot use a map layout this tool can't read, so some measurements are missing.", 'ODD_LAYOUT'],
  ["Couldn't match Google's roof faces to the surface heights, so the edges aren't measured.", 'NO_FACE_SHAPES'],
  ['Some roof faces could not be traced (trees or dormers). Edge lengths may be short.', 'UNTRACED_FACES'],
  ["This roof joins a neighbour's. Only this building is measured; check the shared wall on site.", 'SHARED_WALL'],
  ["The traced roof edge doesn't match Google's building size, so the edge length is scaled. Check the attic floor on site.", 'OUTLINE_SCALED'],
  ['Mostly flat or low-slope roof. Check whether there is an attic at all.', 'MOSTLY_FLAT'],
  ["Google's photo for this spot isn't available. Look up the address again.", 'OTHER'],
  ['Something new.', 'OTHER'],
];

describe("Roof Takeoff's warnings as codes", () => {
  it('maps every sentence Roof Takeoff sends to its code, in its words or this app\'s', () => {
    for (const [text, code] of PARTNER) {
      expect(warningCode(text), text).toBe(code);
      expect(warningCode(koalaWording(text)), text).toBe(code);
      expect(WARNING_CODES).toContain(code);
    }
  });

  it('decides exactly as the wording checks it replaces (lookup.ts checkOnSite, takeoff.ts errorFor)', () => {
    for (const [text] of PARTNER) {
      for (const t of [text, koalaWording(text), text.toUpperCase()]) {
        expect(warningCode(t) === 'LOW_IMAGERY', t).toBe(/^lower-detail imagery\b/i.test(t));
        expect(warningCode(t) === 'NO_ROOF_DATA', t).toBe(/no roof data/i.test(t));
      }
    }
  });

  it("says Roof Takeoff's sentences in this app's words, as koalaWording does; no roof data in the app's own sentence", () => {
    for (const [text, code] of PARTNER) {
      expect(readWarning(text)).toEqual({ code, text: code === 'NO_ROOF_DATA' ? NO_ROOF_MESSAGE : koalaWording(text) });
    }
    expect(readWarning('Odd outline. Tap the right roof on the photo')).toEqual({ code: 'OTHER', text: 'Odd outline. Wrong house? Tap the right roof under the photo.' });
    expect(readWarning('  No faces,   so measure this one from photos. ').text).toBe('No faces, so measure it by hand.');
    expect(readWarnings(['', '  ', 'Mostly flat or low-slope roof. Check whether there is an attic at all.']).map((w) => w.code)).toEqual(['MOSTLY_FLAT']);
  });
});

describe("Roof Takeoff's warning codes (contract 1.3)", () => {
  const v13 = (file: string) => JSON.parse(readFileSync(join(dir, 'v1.3', file), 'utf8'));

  it('decides by the code sent with each warning, not by its wording', () => {
    const body = v13('8-main-row.json');
    expect(body.warningCodes).toEqual(['SHARED_WALL', 'OUTLINE_SCALED', 'MOSTLY_FLAT']);
    const said = roofConfidence(read(body), { confirmed: false, typed: null, now: NOW });
    // Roof Takeoff words its sentences differently one day: the codes still say what each is.
    body.warnings = ['Joined to the next roof.', 'Edge length adjusted to the building.', 'Nearly flat.'];
    const reworded = roofConfidence(read(body), { confirmed: false, typed: null, now: NOW });
    expect(codes(reworded.all)).toEqual(codes(said.all));
    expect(reworded.all.filter((x) => x.warning).map((x) => [x.warning, x.text])).toEqual([
      ['OUTLINE_SCALED', 'Edge length adjusted to the building.'],
      ['SHARED_WALL', 'Joined to the next roof.'],
      ['MOSTLY_FLAT', 'Nearly flat.'],
    ]);
    // And a code wins over wording that reads like another warning.
    body.warnings = ['Mostly flat or low-slope roof. Check whether there is an attic at all.', 'x', 'y'];
    expect(read(body).warningCodes).toEqual(['SHARED_WALL', 'OUTLINE_SCALED', 'MOSTLY_FLAT']);
    expect(roofConfidence(read(body), { confirmed: false, typed: null, now: NOW }).all.find((x) => x.code === 'shared_wall')?.text).toBe('Mostly flat or low-slope roof. Check whether there is an attic at all.');
  });

  it("says a blurry or medium photo once, by the code (lookup.ts checkOnSite)", () => {
    const low = v13('4-low-detail.json');
    expect(low.warningCodes[0]).toBe('LOW_IMAGERY');
    low.warnings[0] = 'Soft photo here.';
    const r = read(low);
    const f = roofFigures(r, { overhangIn: 12, excluded: [], unmatchedOut: false });
    const site = checkOnSite(r, f, 'attic', true);
    expect(site).toContain('Blurry photo: check the sizes and the pitch on site.');
    expect(site).not.toContain('Soft photo here.');
    const medium = { ...r, quality: 'MEDIUM' };
    expect(checkOnSite(medium, f, 'attic', true)).toContain('Medium-detail photo: check the pitch on site.');
    expect(checkOnSite(medium, f, 'attic', true)).not.toContain('Soft photo here.');
  });

  it('reads a code it does not know, or codes that do not line up, from the wording (as from a v1.2 answer)', () => {
    const body = v13('6-flat.json');
    body.warningCodes = ['SOMETHING_NEW'];
    expect(read(body).warningCodes).toEqual(['MOSTLY_FLAT']);
    body.warningCodes = ['MOSTLY_FLAT', 'SHARED_WALL'];
    expect(read(body).warningCodes).toEqual(['MOSTLY_FLAT']);
    // A saved result from before contract 1.3 (no codes): read from its words, as always.
    const saved = read(v13('6-flat.json'));
    delete saved.warningCodes;
    expect(codes(roofConfidence(saved, { confirmed: false, typed: null, now: NOW }).all)).toContain('mostly_flat');
  });
});

describe('the confidence of every mock house', () => {
  // Not confirmed, each looked up by its own address, the starting roles.
  const table: Array<[string, ConfidenceLevel, ReasonCode[]]> = [
    ['1-gable.json', 'high', ['same_height_garage']],
    ['2-hip.json', 'high', ['same_height_garage']],
    ['3-cross-gable.json', 'high', ['same_height_garage']],
    ['3-cross-gable-18in.json', 'high', ['same_height_garage']],
    ['4-low-detail.json', 'low', ['blurry_photo', 'unmatched', 'old_photo']],
    ['5-twin.json', 'check', ['shared_wall', 'same_height_garage']],
    ['6-flat.json', 'check', ['mostly_flat', 'same_height_garage']],
    ['7-cape.json', 'check', ['lower_unanswered']],
    ['7-cape-pin.json', 'check', ['pin_unconfirmed', 'lower_unanswered']],
    ['8-main-row.json', 'check', ['scaled_outline', 'shared_wall', 'mostly_flat']],
  ];
  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort();

  it('covers every fixture', () => {
    expect(table.map(([f]) => f).sort()).toEqual(files);
  });

  for (const [file, level, reasons] of table) {
    it(`${file}: ${level}`, () => {
      const r = read(body(file));
      const c = roofConfidence(r, { confirmed: false, typed: r.address, now: NOW });
      expect(c.level).toBe(level);
      expect(c.label).toBe({ high: 'High', check: 'Check', low: 'Low' }[level]);
      expect(c.bandPct).toBe(CONFIDENCE_BAND_PCT[level]);
      expect(codes(c.reasons)).toEqual(reasons);
      expect(c.reasons.length).toBeLessThanOrEqual(MAX_REASONS);
      expect(c.mismatch).toBeNull();
      expect(c.needsConfirm).toBe(r.precision !== 'ROOFTOP');
      for (const x of c.all) {
        expect(x.fix.label.length).toBeGreaterThan(0);
        expect(x.text).not.toMatch(/Good photo|Lower-detail imagery/);
      }
    });
  }

  it('12 Elkton Rd (placed roughly, RANGE_INTERPOLATED) is Check with the rough-placement reason first', () => {
    const r = elkton();
    expect(r.precision).toBe('RANGE_INTERPOLATED');
    const c = roofConfidence(r, { confirmed: false, typed: '12 Elkton Rd, Newark, DE 19711', now: NOW });
    expect(c.level).toBe('check');
    expect(c.needsConfirm).toBe(true);
    expect(c.reasons.map((x) => x.text)).toEqual([
      "Google placed this address roughly, so the white outline may be on a neighbour's house.",
      'Lower roof · 520 sq ft inside the walls: what is under it?',
      'Medium-detail photo: check the pitch on site.',
    ]);
    expect(c.reasons.map((x) => [x.blocking, x.fix.action])).toEqual([
      [true, 'confirm_house'],
      [true, 'answer_lower'],
      [false, 'check_on_site'],
    ]);
    // Roof Takeoff's "Lower-detail imagery" for this medium photo is said once, in the new words.
    expect(c.all.map((x) => x.text)).not.toContain('Lower-detail imagery. Check the pitch on site.');
    expect(codes(c.all)).toEqual(['rough_placement', 'lower_unanswered', 'medium_photo', 'old_photo']);
    expect(c.all.find((x) => x.code === 'old_photo')!.text).toBe('Old aerial photo: additions possible since Jun 2023.');
  });

  it('once the house is confirmed and the lower roof answered, the made-up house only asks to check the photo', () => {
    const r = elkton();
    const ss = roofStructures(r);
    const c = roofConfidence(r, { confirmed: true, now: NOW, structures: ss, roles: { ...defaultRoles(r, ss), 'f3-4': 'garage' } });
    expect(c.level).toBe('check');
    expect(c.needsConfirm).toBe(false);
    expect(codes(c.reasons)).toEqual(['medium_photo', 'old_photo']);
    // 7 Cape, confirmed and answered: High.
    const cape = read(body('7-cape.json'));
    const cs = roofStructures(cape);
    expect(roofConfidence(cape, { confirmed: true, now: NOW, structures: cs, roles: { ...defaultRoles(cape, cs), 'f3-4': 'living' } }).level).toBe('high');
  });

  it('4 Low Detail is Low with a range around the numbers', () => {
    const r = read(body('4-low-detail.json'));
    const c = roofConfidence(r, { confirmed: true, now: NOW });
    expect(c.level).toBe('low');
    expect(c.bandPct).toBe(15);
    expect(c.reasons.map((x) => x.text)).toEqual([
      'Blurry photo: check the sizes and the pitch on site.',
      '190 sq ft of the outline has no roof data (a carport or flat part?).',
      'Old aerial photo: additions possible since Sep 2019.',
    ]);
    expect(codes(c.all)).toEqual(['blurry_photo', 'unmatched', 'old_photo', 'no_shapes', 'same_height_garage']);
    expect(c.all.find((x) => x.code === 'no_shapes')).toMatchObject({ warning: 'NO_HEIGHTS', fix: { action: 'check_photo' } });
    expect(bandRange(1610, c.bandPct)).toEqual({ low: 1370, high: 1850 });
    expect(bandRange(988, CONFIDENCE_BAND_PCT.high)).toEqual({ low: 940, high: 1040 });
  });
});

describe('a different house from the one typed', () => {
  it('typed 878 Elkton Rd, matched 12 Elkton Rd: the mismatch, and Right house is needed', () => {
    const r = elkton();
    const c = roofConfidence(r, { confirmed: false, typed: '878 Elkton Rd, Newark, DE 19711', now: NOW });
    expect(c.mismatch).toEqual({ fields: ['number'], found: '12 Elkton Rd', text: 'Google found 12 Elkton Rd, not 878.' });
    expect(c.needsConfirm).toBe(true);
    expect(c.reasons[0]).toMatchObject({ code: 'address_mismatch', text: 'Google found 12 Elkton Rd, not 878.', blocking: true, fix: { action: 'confirm_house' } });
    // Said once: not also as rough placement.
    expect(codes(c.all)).not.toContain('rough_placement');
    const confirmed = roofConfidence(r, { confirmed: true, typed: '878 Elkton Rd, Newark, DE 19711', now: NOW });
    expect(confirmed.needsConfirm).toBe(false);
    expect(codes(confirmed.all)).not.toContain('address_mismatch');
  });

  it('even a ROOFTOP match needs Right house when the house number differs', () => {
    const r = read(body('1-gable.json'));
    expect(roofConfidence(r, { confirmed: false, typed: '1 Gable Ln, Newark, DE 19711', now: NOW }).needsConfirm).toBe(false);
    const c = roofConfidence(r, { confirmed: false, typed: '9 Gable Lane, Newark DE 19711', now: NOW });
    expect(c).toMatchObject({ level: 'check', needsConfirm: true, mismatch: { text: 'Google found 1 Gable Ln, not 9.' } });
    expect(roofConfidence(r, { confirmed: false, typed: '1 Gable Ln, Newark, DE 19702', now: NOW }).mismatch?.text).toBe('Google found 1 Gable Ln in ZIP 19711, not 19702.');
    expect(roofConfidence(r, { confirmed: true, typed: '9 Gable Ln', now: NOW }).level).toBe('high');
  });

  it('a tapped roof has no address to compare: it asks the pin question', () => {
    const r = read(body('7-cape-pin.json'));
    const c = roofConfidence(r, { confirmed: false, typed: '878 Elkton Rd, Newark, DE 19711', now: NOW });
    expect(c.mismatch).toBeNull();
    expect(c.reasons[0]).toMatchObject({ code: 'pin_unconfirmed', text: 'Is the white outline on the roof you tapped?' });
  });
});

describe('each reason', () => {
  const base = (): RoofResult => ({ ...read(body('1-gable.json')) });
  const level = (r: RoofResult) => roofConfidence(r, { confirmed: true, now: NOW });

  it('an outline from the box or none is Low; the partner\'s outline warnings are not said twice', () => {
    const box = level({ ...base(), perimeterSource: 'box', warnings: ["Google's rooftop outline didn't load, so the roof outline isn't measured. The attic floor uses Google's building size."] });
    expect([box.level, codes(box.all)]).toEqual(['low', ['box_outline', 'same_height_garage']]);
    const none = level({ ...base(), perimeterSource: 'none', warnings: ["Google has no measuring photo for this spot, so the roof outline and edges aren't measured. The attic floor uses Google's building size."] });
    expect([none.level, codes(none.all)]).toEqual(['low', ['no_outline', 'same_height_garage']]);
    // With a traced outline those warnings are listed in Roof Takeoff's words.
    const traced = level({ ...base(), warnings: ["Couldn't find this roof's outline on Google's photo. The attic floor uses Google's building size."] });
    expect([traced.level, codes(traced.all)]).toEqual(['check', ['partner', 'same_height_garage']]);
  });

  it('no roof faces at all is Low', () => {
    const c = level({ ...base(), segments: [], faces: [], edges: [], defaultExcluded: [], warnings: ['Google found the building but no roof faces on it. Measure this one on site.'] });
    expect([c.level, codes(c.all)]).toEqual(['low', ['no_faces']]);
  });

  it('a blurry photo is Low; a medium one is Check; a sharp recent one is nothing', () => {
    expect(level({ ...base(), quality: 'LOW' }).level).toBe('low');
    expect(level({ ...base(), quality: 'MEDIUM' }).reasons[0]!.text).toBe('Medium-detail photo: check the pitch on site.');
    expect(level({ ...base(), quality: 'HIGH' }).level).toBe('high');
  });

  it('a photo over 3 years old: additions possible since its month', () => {
    expect(photoAgeMonths({ year: 2023, month: 6 }, NOW)).toBe(42);
    expect(photoAgeMonths(null, NOW)).toBeNull();
    expect(level({ ...base(), imagery: { year: 2023, month: 12 } }).level).toBe('high'); // 36 months
    const old = level({ ...base(), imagery: { year: 2023, month: 11 } });
    expect([old.level, old.reasons[0]!.text]).toEqual(['check', 'Old aerial photo: additions possible since Nov 2023.']);
  });

  it('outline with no roof data: Check when the switch is offered, Low over 15% of the footprint', () => {
    const carport = level({ ...elkton(), precision: 'ROOFTOP', quality: 'HIGH', imagery: { year: 2025, month: 1 }, warnings: [], footprintM2: 242, unmatchedM2: 25 });
    expect(carport.all.find((x) => x.code === 'unmatched')).toMatchObject({ severity: 'check', text: '270 sq ft of the outline has no roof data (a carport or flat part?).', fix: { action: 'open_structures' } });
    const big = level({ ...elkton(), footprintM2: 260, unmatchedM2: 43 });
    expect(big.all.find((x) => x.code === 'unmatched')!.severity).toBe('low');
    expect(big.level).toBe('low');
  });

  it('face shapes missing with no warning saying why: the list of roof parts', () => {
    const c = level({ ...base(), faces: [] });
    expect(c.all.find((x) => x.code === 'no_shapes')).toMatchObject({ severity: 'check', fix: { action: 'open_structures' } });
  });

  it('a garage at the same height is mentioned only when no lower roof was found, and never changes the level', () => {
    expect(level(base()).all.find((x) => x.code === 'same_height_garage')).toMatchObject({
      severity: 'info',
      text: "A garage at the same height as the house can't be told apart: check the photo.",
    });
    expect(codes(level(elkton()).all)).not.toContain('same_height_garage');
  });

  it('two lower roofs not answered are one reason', () => {
    const r = elkton();
    const apart: RoofResult = { ...r, faces: r.faces.filter((f) => f.n !== 4), edges: [] };
    const c = roofConfidence(apart, { confirmed: true, now: NOW });
    expect(c.reasons[0]).toMatchObject({ code: 'lower_unanswered', text: '2 lower roofs: what is under them?' });
  });

  it('never more than three reasons, blocking ones first, and a Low level always shows a Low reason', () => {
    const worst: RoofResult = {
      ...elkton(),
      quality: 'LOW',
      perimeterSource: 'box',
      imagery: { year: 2015, month: 1 },
      footprintM2: 300,
      unmatchedM2: 83,
      warnings: ['Mostly flat or low-slope roof. Check whether there is an attic at all.', "This roof joins a neighbour's. Only this building is measured; check the shared wall on site."],
    };
    const c = roofConfidence(worst, { confirmed: false, typed: '878 Elkton Rd', now: NOW });
    expect(c.reasons.length).toBe(MAX_REASONS);
    expect(codes(c.reasons)).toEqual(['address_mismatch', 'lower_unanswered', 'box_outline']);
    expect(c.level).toBe('low');
    expect(c.all.length).toBeGreaterThan(MAX_REASONS);
  });
});

describe('on paper: what the screen still asks (review: Print and Copy said the unanswered garage was "not over the attic")', () => {
  /** The report's data as useTakeoff makes it, before any answer. */
  function paper(r: RoofResult, typed: string | null, confirmed = false) {
    const structures = roofStructures(r);
    const roles = defaultRoles(r, structures);
    const open = structures.filter((s) => roles[s.id] === 'unanswered');
    const choices = { overhangIn: 12, ...startFaces(r, structures, roles, 'house') };
    const confidence = roofConfidence(r, { confirmed, typed, now: NOW, structures, roles });
    const warnings = paperChecks(r, choices, { confirmed, mismatch: confidence.mismatch, structures, open });
    return summaryText(takeoffData(r, choices, 15, NOW, { warnings, unanswered: open.flatMap((s) => s.faces) }));
  }

  it('the lower roof nobody answered is "not answered yet", and Check on site says so with what it adds', () => {
    const text = paper(elkton(), '12 Elkton Rd, Newark, DE 19711');
    expect(text).toContain('Attic floor: 1,450 sq ft');
    expect(text).toContain('3. 4/12, faces east, 300 sq ft, not answered yet (lower roof)');
    expect(text).toContain('4. 4/12, faces west, 300 sq ft, not answered yet (lower roof)');
    expect(text).not.toMatch(/^ {2}[34]\..*not over the attic$/m);
    // One number for the lower roof, as on the screen (was "about 580 sq ft" and "+520 sq ft" for the same roof).
    expect(text).toContain('Check on site:\n  - Not answered: Lower roof (faces 3 and 4, 520 sq ft inside the walls) is left out of these numbers.');
    expect(text).not.toContain('580');
    // The porch (left out by Roof Takeoff, never asked about) is still plainly not over the attic.
    expect(text).toMatch(/5\. 1\/12 \(low slope\), faces south, 160 sq ft, not over the attic/);
  });

  it('parts left out that add up to more than the whole roof are said first, never a silent 0 (open issue 5)', () => {
    const r = elkton();
    const many: RoofResult = { ...r, segments: Array.from({ length: 24 }, (_, i) => ({ ...r.segments[i % 5]!, n: i + 1 })), faces: [] };
    const text = paper(many, '24 Test Ln, Newark, DE 19711', true);
    expect(text).toContain('Check on site:\n  - The parts left out add up to more than the whole roof. Check the roof faces.');
    expect(paper(r, '12 Elkton Rd, Newark, DE 19711', true)).not.toContain('add up to more than the whole roof');
  });

  it('another house than typed, not confirmed, is on paper too (even matched exactly)', () => {
    const r = elkton();
    r.precision = 'ROOFTOP';
    const text = paper(r, '878 Elkton Rd, Newark, DE 19711');
    expect(text).toContain('  - Not confirmed: Google found 12 Elkton Rd, not 878.');
    expect(paper(r, '878 Elkton Rd, Newark, DE 19711', true)).not.toContain('Not confirmed');
    // Placed roughly as well: said once, as the other house.
    const rough = paper(elkton(), '878 Elkton Rd, Newark, DE 19711');
    expect(rough.match(/Not confirmed/g)).toHaveLength(1);
    expect(rough).toContain('Not confirmed: Google found 12 Elkton Rd, not 878.');
  });

  it('a medium-detail photo is said the way the screen says it, not "Lower-detail imagery"', () => {
    const r = elkton();
    expect(r.quality).toBe('MEDIUM');
    expect(r.warnings.some((w) => /Lower-detail imagery/.test(w))).toBe(true);
    const text = paper(r, '12 Elkton Rd, Newark, DE 19711');
    expect(text).toContain('  - Medium-detail photo: check the pitch on site.');
    expect(text).not.toContain('Lower-detail imagery');
  });
});

import { describe, expect, it } from 'vitest';
import { computeMeasurement, firstUnfinishedField, measuredSqft, measurementEmpty, measurementSchema, measurementSummary, newCutout, newMeasurement, newMeasurementFor, pitchFactor, sqftAfterMeasurement, type Measurement } from './measure';

function m(patch: Partial<Measurement> = {}): Measurement {
  return { ...newMeasurement('attic'), shape: { kind: 'rect', dims: { A: '40', B: '30' } }, ...patch };
}
const rect = (A: string, B: string) => ({ kind: 'rect' as const, dims: { A, B } });

describe('computeMeasurement', () => {
  it('floor: footprint minus cutouts × qty', () => {
    const r = computeMeasurement(m({ cutouts: [{ ...newCutout('floor', 'c1'), shape: rect('3', '4'), qty: '2' }] }));
    expect([r.gross, r.cutouts, r.net]).toEqual([1200, 24, 1176]);
    expect(r.basis).toBe('1,200 sq ft footprint');
  });

  it('roofline: footprint × pitch factor, one or two slopes', () => {
    expect(pitchFactor(6)).toBeCloseTo(1.118, 3);
    expect(computeMeasurement(m({ mode: 'roofline', pitch: '6/12' })).gross).toBeCloseTo(1200 * Math.sqrt(1.25));
    const two = computeMeasurement(m({ mode: 'roofline', pitch: '12', twoSlope: true, pitch2: '0', splitPct: '50' }));
    expect(two.gross).toBeCloseTo(1200 * (0.5 * Math.SQRT2 + 0.5));
    expect(computeMeasurement(m({ mode: 'roofline' })).errors[0]).toMatch(/pitch/);
  });

  it('a pitch typed in degrees is understood; nothing over 24/12 (L25, RF-06, S2-F13)', () => {
    // 40 x 30 = 1,200 sq ft of footprint.
    const deg = computeMeasurement(m({ mode: 'roofline', pitch: '30 deg' }));
    expect(deg.errors).toEqual([]);
    expect(deg.gross).toBeCloseTo(1200 / Math.cos(Math.PI / 6), 9);
    expect(Math.round(deg.net)).toBe(1386);
    expect(deg.basis).toBe('1,200 sq ft footprint × pitch (30° = 6.93/12 → ×1.155)');
    // A bare 100 was 100/12: 10,072 sq ft. It is refused, with a hint.
    const hundred = computeMeasurement(m({ mode: 'roofline', pitch: '100' }));
    expect([hundred.gross, hundred.net]).toEqual([0, 0]);
    expect(hundred.errors).toEqual(['Pitch "100" would be 100/12, steeper than 24/12. Type the rise per 12, e.g. 6/12, or degrees, e.g. 30°.']);
    expect(measuredSqft(m({ mode: 'roofline', pitch: '100' }))).toBeNull();
    // A bare 30 (30/12) is refused and offers 30°.
    const thirty = computeMeasurement(m({ mode: 'roofline', pitch: '30' }));
    expect(thirty.net).toBe(0);
    expect(thirty.errors).toEqual(['Pitch "30" would be 30/12, steeper than 24/12. For degrees, type 30°.']);
    expect(computeMeasurement(m({ mode: 'roofline', pitch: '30/12' })).errors).toEqual(['Pitch "30/12" is steeper than 24/12. Check the numbers.']);
    // The second pitch follows the same rules.
    const two = computeMeasurement(m({ mode: 'roofline', pitch: '6/12', twoSlope: true, pitch2: '45°', splitPct: '50' }));
    expect(two.gross).toBeCloseTo(1200 * (0.5 * Math.sqrt(1.25) + 0.5 * Math.SQRT2), 9);
    expect(two.basis).toBe('1,200 sq ft footprint × pitch (50% at 6/12 + 50% at 45° = 12/12 → ×1.266)');
    expect(computeMeasurement(m({ mode: 'roofline', pitch: '6/12', twoSlope: true, pitch2: '40', splitPct: '50' })).errors).toEqual([
      'Second pitch "40" would be 40/12, steeper than 24/12. For degrees, type 40°.',
    ]);
  });

  it('a bare number that reads as a very steep roof says how it was read (L25)', () => {
    const r = computeMeasurement(m({ mode: 'roofline', pitch: '18' }));
    expect(r.errors).toEqual([]);
    expect(r.notes).toContain('Pitch 18 is read as 18/12, a very steep roof (56.3°). If you meant 18°, type 18°.');
    expect(computeMeasurement(m({ mode: 'roofline', pitch: '6' })).notes).toEqual([]);
    expect(computeMeasurement(m({ mode: 'roofline', pitch: '18/12' })).notes).toEqual([]);
  });

  it('walls: outline perimeter (or typed run) × height minus openings', () => {
    const vents = { ...newCutout('walls', 'v'), shape: rect(`16"`, `8"`), qty: '4' };
    const r = computeMeasurement(m({ mode: 'walls', wallHeight: `3'6"`, cutouts: [vents] }));
    expect(r.gross).toBeCloseTo(140 * 3.5);
    expect(r.cutouts).toBeCloseTo(4 * (16 / 12) * (8 / 12));
    expect(computeMeasurement(m({ mode: 'walls', wallHeight: '8', perimeter: '150' })).gross).toBe(1200);
    expect(computeMeasurement(m({ mode: 'walls' })).errors).toContain('Enter the average wall height.');
  });

  it('errors zero everything', () => {
    const r = computeMeasurement(m({ shape: { kind: 'rect', dims: { A: '40' } } }));
    expect([r.gross, r.net]).toEqual([0, 0]);
    expect(r.errors.length).toBeGreaterThan(0);
  });

  it('flags a bad cutout quantity', () => {
    const r = computeMeasurement(m({ cutouts: [{ ...newCutout('floor', 'c'), shape: rect('1', '1'), qty: '1.5' }] }));
    expect(r.errors[0]).toMatch(/whole number/);
  });
});

describe('a broken measurement takes its size back (L26, RF-07, S2-F14)', () => {
  // Walls: 120 ft of wall, 8 ft high = 960 sq ft.
  const walls = (wallHeight: string): Measurement => ({ ...newMeasurement('walls'), perimeter: '120', wallHeight });

  it('a measurement that breaks takes back the square feet it gave', () => {
    expect(measuredSqft(walls('8'))).toBe(960);
    // Height cleared: the 960 sq ft from the measurement go back to 0.
    expect(sqftAfterMeasurement(960, walls('8'), walls(''))).toBe(0);
    expect(sqftAfterMeasurement(960, walls('8'), walls('eight'))).toBe(0);
    // Finished again: its net.
    expect(sqftAfterMeasurement(0, walls(''), walls('8'))).toBe(960);
    expect(sqftAfterMeasurement(960, walls('8'), walls('9'))).toBe(1080);
  });

  it('a size typed by hand is not the measurement\'s, so it stays', () => {
    // Typed 1,000 after measuring 960: the estimator's own number.
    expect(sqftAfterMeasurement(1000, walls('8'), walls(''))).toBe(1000);
    // A new measurement that was never finished leaves a typed size alone.
    expect(sqftAfterMeasurement(960, undefined, newMeasurement('walls'))).toBe(960);
    expect(sqftAfterMeasurement(960, newMeasurement('walls'), walls(''))).toBe(960);
  });

  it('a self-crossing outline measures nothing (L27)', () => {
    const bowTie: Measurement = { ...newMeasurement('attic'), shape: { kind: 'custom', dims: {}, custom: { points: [[0, 0], [10, 10], [10, 0], [0, 10]], closed: true, sides: ['', '', '', ''] } } };
    const r = computeMeasurement(bowTie);
    expect(r.net).toBe(0);
    expect(r.errors).toEqual(["The outline crosses itself, so its area can't be measured. Redraw it so the sides don't cross."]);
    expect(measuredSqft(bowTie)).toBeNull();
  });
});

describe('measuredSqft / summary / schema', () => {
  it('rounds the net, null when incomplete', () => {
    expect(measuredSqft(m({ shape: rect(`24'6"`, '30') }))).toBe(735);
    expect(measuredSqft(newMeasurement('attic'))).toBeNull();
  });

  it('summarises for the area card', () => {
    expect(measurementSummary(m({ cutouts: [newCutout('floor', 'a'), newCutout('floor', 'b')] }))).toBe('Floor: rectangle, 2 cutouts');
    expect(measurementSummary(m({ mode: 'roofline', pitch: '6/12' }))).toBe('Roofline: rectangle, pitch 6/12');
    expect(measurementSummary(m({ mode: 'walls', wallHeight: `8'`, perimeter: '120' }))).toBe(`Walls: wall run, 8' high`);
  });

  it('starts in the right mode for the job type', () => {
    expect(newMeasurement('walls').mode).toBe('walls');
    expect(newMeasurement('crawlspace').mode).toBe('floor');
  });

  it('round-trips through the draft schema', () => {
    const value = m({ shape: { kind: 'custom', dims: {}, custom: { points: [[0, 0], [10, 0], [0, 10]], closed: true, sides: ['10', '', ''] } } });
    expect(measurementSchema.parse(value)).toEqual(value);
    expect(measurementSchema.safeParse({ ...value, mode: 'roof' }).success).toBe(false);
  });
});

describe('firstUnfinishedField (review B flow-B12): where "Finish measuring" puts the cursor', () => {
  it('names the Measure sheet field of the first thing to finish, in the order the sheet checks them', () => {
    // A cutout's problem comes first, as in unfinishedReason.
    const cut = { ...newCutout('floor', 'c1'), shape: rect('3', '') };
    expect(firstUnfinishedField(m({ cutouts: [cut] }))).toBe('cutout:c1');
    expect(firstUnfinishedField(m({ shape: rect('40', '') }))).toBe('shape');
    const roof = m({ mode: 'roofline' });
    expect(firstUnfinishedField(roof)).toBe('pitch');
    expect(firstUnfinishedField({ ...roof, pitch: '30/12' })).toBe('pitch'); // steeper than 24/12
    expect(firstUnfinishedField({ ...roof, pitch: '6/12', twoSlope: true })).toBe('pitch2');
    expect(firstUnfinishedField({ ...roof, pitch: '6/12', twoSlope: true, pitch2: '8/12', splitPct: '150' })).toBe('splitPct');
    const walls = { ...newMeasurement('walls'), perimeter: '120', wallHeight: '' };
    expect(firstUnfinishedField(walls)).toBe('wallHeight');
    expect(firstUnfinishedField({ ...walls, perimeter: 'ten', wallHeight: '8' })).toBe('perimeter');
    expect(firstUnfinishedField({ ...walls, perimeter: '', shape: rect('', '') })).toBe('shape');
  });

  it('is null for a finished measurement; cutouts larger than the area point at the first cutout', () => {
    expect(firstUnfinishedField(m())).toBeNull();
    expect(firstUnfinishedField(m({ cutouts: [{ ...newCutout('floor', 'c9'), shape: rect('50', '50') }] }))).toBe('cutout:c9');
  });
});

describe('the Measure sheet shows each problem at its part (P1-E)', () => {
  it('every error carries the part of the sheet it belongs to, in the order of errors', () => {
    const cut = { ...newCutout('floor', 'c1'), shape: rect('3', '') };
    const r = computeMeasurement(m({ shape: rect('40', ''), cutouts: [cut] }));
    expect(r.issues).toEqual([
      { field: 'cutout:c1', text: 'Chimney: Enter B (depth).' },
      { field: 'shape', text: 'Enter B (depth).' },
    ]);
    expect(r.errors).toEqual(r.issues.map((i) => i.text));
    const roof = computeMeasurement(m({ mode: 'roofline', pitch: '99', twoSlope: true, pitch2: '', splitPct: '150' }));
    expect(roof.issues.map((i) => i.field)).toEqual(['pitch', 'pitch2', 'splitPct']);
    expect(roof.issues[0]!.text).toBe('Pitch "99" would be 99/12, steeper than 24/12. Type the rise per 12, e.g. 6/12, or degrees, e.g. 30°.');
    const walls = computeMeasurement({ ...newMeasurement('walls'), perimeter: 'ten' });
    expect(walls.issues).toEqual([
      { field: 'perimeter', text: 'Wall length "ten" isn\'t a length.' },
      { field: 'wallHeight', text: 'Enter the average wall height.' },
    ]);
    const outline = computeMeasurement({ ...newMeasurement('walls'), wallHeight: '8' });
    expect(outline.issues).toEqual([
      { field: 'shape', text: 'Enter A (width).' },
      { field: 'shape', text: 'Enter B (depth).' },
    ]);
    expect(computeMeasurement(m()).issues).toEqual([]);
  });

  it('measurementEmpty: nothing typed, drawn or added yet (the mode alone is not an entry)', () => {
    expect(measurementEmpty(newMeasurement('attic'))).toBe(true);
    expect(measurementEmpty({ ...newMeasurement('attic'), mode: 'roofline' })).toBe(true);
    expect(measurementEmpty({ ...newMeasurement('attic'), shape: { kind: 'L', dims: {} } })).toBe(true);
    expect(measurementEmpty({ ...newMeasurement('attic'), shape: { kind: 'rect', dims: { A: '4' } } })).toBe(false);
    expect(measurementEmpty({ ...newMeasurement('attic'), shape: { kind: 'rect', dims: { A: ' ' } } })).toBe(true);
    expect(measurementEmpty({ ...newMeasurement('attic'), shape: { kind: 'custom', dims: {}, custom: { points: [[0, 0]], closed: false, sides: [] } } })).toBe(false);
    expect(measurementEmpty({ ...newMeasurement('attic'), cutouts: [newCutout('floor', 'c1')] })).toBe(false);
    expect(measurementEmpty({ ...newMeasurement('attic'), pitch: '6/12' })).toBe(false);
    expect(measurementEmpty({ ...newMeasurement('walls'), perimeter: '180' })).toBe(false);
    expect(measurementEmpty({ ...newMeasurement('walls'), wallHeight: '8' })).toBe(false);
    expect(measurementEmpty({ ...newMeasurement('attic'), twoSlope: true })).toBe(false);
  });

  it('newMeasurementFor: an attic or commercial area on the roof deck (spray foam) starts on the Roofline', () => {
    expect(newMeasurementFor('attic', 'deck')).toEqual({ ...newMeasurement('attic'), mode: 'roofline' });
    expect(newMeasurementFor('commercial', 'deck').mode).toBe('roofline');
    expect(newMeasurementFor('attic', 'floor')).toEqual(newMeasurement('attic'));
    expect(newMeasurementFor('attic', null)).toEqual(newMeasurement('attic'));
    // The roof deck is an attic number: other jobs keep their own start.
    expect(newMeasurementFor('walls', 'deck').mode).toBe('walls');
    expect(newMeasurementFor('crawlspace', 'deck').mode).toBe('floor');
  });
});

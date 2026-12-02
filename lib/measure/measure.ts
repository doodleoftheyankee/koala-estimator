// Measuring an estimate area (the AtticScan tools inside the field app): the saved inputs, and
// gross / cutouts / net square feet from them. Pure. The net becomes the area's sqft.
import { z } from 'zod';
import { solveShape, type ShapeInput, type SolvedShape } from './geometry';
import { formatFeet, parseFeet, readPitch, steepPitchNote, type PitchRead } from './units';

/** How the area is measured. */
export const MEASURE_MODES = ['floor', 'roofline', 'walls'] as const;
export type MeasureMode = (typeof MEASURE_MODES)[number];

export const MODE_INFO: Record<MeasureMode, { label: string; hint: string }> = {
  floor: { label: 'Floor', hint: 'Footprint minus cutouts (attic floor, crawlspace ground, garage ceiling).' },
  roofline: { label: 'Roofline', hint: 'Underside of the roof deck: footprint × pitch factor.' },
  walls: { label: 'Walls', hint: 'Wall run × average height minus windows, doors and vents.' },
};

/** The mode a new measurement starts in for each job type. */
export const DEFAULT_MODE: Record<string, MeasureMode> = {
  attic: 'floor',
  crawlspace: 'floor',
  garage: 'floor',
  commercial: 'floor',
  walls: 'walls',
  rim_joist: 'walls',
};

/** Quick-pick cutout names per mode. */
export const CUTOUT_NAMES: Record<MeasureMode, string[]> = {
  floor: ['Chimney', 'HVAC platform', 'Stairwell', 'Knee-wall void', 'Attic hatch'],
  roofline: ['Skylight', 'Chimney', 'Dormer'],
  walls: ['Window', 'Door', 'Vent', 'Garage door'],
};

/** Cutouts per measurement (the stored schema's limit). */
export const MAX_CUTOUTS = 30;

// Everything is kept as typed text (24'6", 6/12…) so the inputs show back exactly what was entered.
const len = z.string().max(40);
const shapeSchema = z.object({
  kind: z.enum(['rect', 'L', 'T', 'U', 'custom']),
  dims: z.partialRecord(z.enum(['A', 'B', 'C', 'D']), len),
  custom: z
    .object({
      points: z.array(z.tuple([z.number().finite(), z.number().finite()])).max(40),
      closed: z.boolean(),
      sides: z.array(len).max(40),
    })
    .optional(),
});

export const measurementSchema = z.object({
  mode: z.enum(MEASURE_MODES),
  shape: shapeSchema,
  cutouts: z
    .array(z.object({ id: z.string().max(64), label: z.string().max(60), shape: shapeSchema, qty: z.string().max(6) }))
    .max(MAX_CUTOUTS),
  pitch: z.string().max(12),
  twoSlope: z.boolean(),
  pitch2: z.string().max(12),
  splitPct: z.string().max(6),
  wallHeight: len,
  perimeter: len,
});
export type Measurement = z.infer<typeof measurementSchema>;
export type Cutout = Measurement['cutouts'][number];

export function newShape(): ShapeInput {
  return { kind: 'rect', dims: {} };
}

export function newMeasurement(jobType: string): Measurement {
  return {
    mode: DEFAULT_MODE[jobType] ?? 'floor',
    shape: newShape(),
    cutouts: [],
    pitch: '',
    twoSlope: false,
    pitch2: '',
    splitPct: '50',
    wallHeight: '',
    perimeter: '',
  };
}

export function newCutout(mode: MeasureMode, id: string = crypto.randomUUID()): Cutout {
  return { id, label: CUTOUT_NAMES[mode][0] ?? 'Cutout', shape: newShape(), qty: '1' };
}

/**
 * A new measurement for an area: newMeasurement, except that an attic or commercial area whose
 * satellite lookup uses the roof deck (spray foam under the roof, lib/roof/lookup RoofPick 'deck')
 * starts on the Roofline, where the roof deck is measured.
 */
export function newMeasurementFor(jobType: string, pick: 'floor' | 'deck' | null | undefined): Measurement {
  const m = newMeasurement(jobType);
  return pick === 'deck' && (jobType === 'attic' || jobType === 'commercial') ? { ...m, mode: 'roofline' } : m;
}

const typed = (t: string | undefined) => !!t?.trim();
const shapeEmpty = (s: ShapeInput) => !Object.values(s.dims).some(typed) && !s.custom?.points.length && !s.custom?.sides.some(typed);

/**
 * Nothing typed, drawn or added yet: no sizes, corners, cutouts, pitch or walls, and one slope.
 * The mode and the shape picked are not entries. The Measure sheet shows no problems for an empty
 * measurement until a box is left or Done is tapped.
 */
export function measurementEmpty(m: Measurement): boolean {
  return shapeEmpty(m.shape) && !m.cutouts.length && !m.twoSlope && ![m.pitch, m.pitch2, m.wallHeight, m.perimeter].some(typed);
}

/** Rise/12 → slope length per foot of run. 6/12 → 1.118. */
export function pitchFactor(rise: number): number {
  return Math.sqrt(1 + (rise / 12) ** 2);
}

/** A part of the Measure sheet (app/field/measure/MeasureSheet.tsx data-measure-field). */
export type MeasureField = 'shape' | 'pitch' | 'pitch2' | 'splitPct' | 'wallHeight' | 'perimeter' | `cutout:${string}`;

/** A problem that stops the measurement, with the part of the sheet it is about. */
export interface MeasureIssue {
  field: MeasureField;
  text: string;
}

export interface MeasureResult {
  gross: number;
  cutouts: number;
  net: number;
  /** Problems that stop the measurement from having a number. */
  errors: string[];
  /** The same problems, each with the part of the sheet it is about (the sheet shows them once that part is touched). */
  issues: MeasureIssue[];
  /** How gross was worked out, e.g. "1,200 sq ft footprint × pitch (6/12 → ×1.118)". */
  basis: string;
  notes: string[];
  footprint?: SolvedShape;
  cutoutResults: Array<{ id: string; area: number; errors: string[] }>;
}

function cutoutArea(c: Cutout): { area: number; errors: string[] } {
  const r = solveShape(c.shape);
  const qtyText = c.qty.trim();
  const qty = qtyText ? Number(qtyText) : 1;
  const errors = r.ok ? [] : [...r.errors];
  if (!Number.isInteger(qty) || qty < 0) errors.push('Quantity must be a whole number.');
  if (!r.ok || errors.length) return { area: 0, errors };
  return { area: r.shape.area * qty, errors };
}

const sqftText = (n: number) => Math.round(n).toLocaleString('en-US');
const pitchText = (rise: number) => `${Math.round(rise * 100) / 100}/12`;
/** "6/12", or "30° = 6.93/12" for a pitch typed in degrees. */
const pitchWords = (p: Extract<PitchRead, { ok: true }>) => (p.degrees === null ? pitchText(p.rise) : `${p.degrees}° = ${pitchText(p.rise)}`);

/** Gross, cutouts and net square feet. Any error leaves all three at zero. */
export function computeMeasurement(m: Measurement): MeasureResult {
  const result: MeasureResult = { gross: 0, cutouts: 0, net: 0, errors: [], issues: [], basis: '', notes: [], cutoutResults: [] };
  const fail = (field: MeasureField, ...texts: string[]) => {
    for (const text of texts) {
      result.errors.push(text);
      result.issues.push({ field, text });
    }
  };
  const shape = solveShape(m.shape);

  for (const c of m.cutouts) {
    const r = cutoutArea(c);
    result.cutoutResults.push({ id: c.id, area: r.area, errors: r.errors });
    if (r.errors.length) fail(`cutout:${c.id}`, `${c.label || 'Cutout'}: ${r.errors[0]}`);
    result.cutouts += r.area;
  }

  if (m.mode === 'walls') {
    // Wall area = run of wall × average height; the run is typed, or the outline's perimeter.
    let run = 0;
    if (m.perimeter.trim()) {
      const p = parseFeet(m.perimeter);
      if (p === null || p <= 0) fail('perimeter', `Wall length "${m.perimeter}" isn't a length.`);
      else run = p;
    } else if (shape.ok) {
      run = shape.shape.perimeter;
      result.footprint = shape.shape;
    } else {
      fail('shape', ...shape.errors);
    }
    const h = parseFeet(m.wallHeight);
    if (!m.wallHeight.trim()) fail('wallHeight', 'Enter the average wall height.');
    else if (h === null || h <= 0) fail('wallHeight', `Wall height "${m.wallHeight}" isn't a length.`);
    if (result.errors.length || h === null) return zeroed(result);
    result.gross = run * h;
    result.basis = `${formatFeet(run)} of wall × ${formatFeet(h)} high`;
  } else {
    if (!shape.ok) {
      fail('shape', ...shape.errors);
      return zeroed(result);
    }
    result.footprint = shape.shape;
    result.notes.push(...shape.shape.notes);
    const footprint = shape.shape.area;

    if (m.mode === 'roofline') {
      // Rise per 12 or degrees, nothing steeper than 24/12 (lib/measure/units readPitch).
      const p1 = readPitch(m.pitch, 'Pitch');
      if (!p1) fail('pitch', 'Enter the roof pitch (e.g. 6/12 or 30°).');
      else if (!p1.ok) fail('pitch', p1.error);
      const r1 = p1?.ok ? p1 : null;
      let factor = r1 ? pitchFactor(r1.rise) : 0;
      let how = r1 ? `${pitchWords(r1)} → ×${factor.toFixed(3)}` : '';
      const steep1 = steepPitchNote(m.pitch, 'Pitch');
      if (steep1) result.notes.push(steep1);
      if (m.twoSlope) {
        const p2 = readPitch(m.pitch2, 'Second pitch');
        const split = m.splitPct.trim() ? Number(m.splitPct) : NaN;
        if (!p2) fail('pitch2', 'Enter the second pitch.');
        else if (!p2.ok) fail('pitch2', p2.error);
        if (!(split >= 0 && split <= 100)) fail('splitPct', 'Split must be a percentage from 0 to 100.');
        const steep2 = steepPitchNote(m.pitch2, 'Second pitch');
        if (steep2) result.notes.push(steep2);
        if (r1 && p2?.ok && split >= 0 && split <= 100) {
          factor = (split / 100) * pitchFactor(r1.rise) + (1 - split / 100) * pitchFactor(p2.rise);
          how = `${split}% at ${pitchWords(r1)} + ${100 - split}% at ${pitchWords(p2)} → ×${factor.toFixed(3)}`;
        }
      }
      if (result.errors.length) return zeroed(result);
      result.gross = footprint * factor;
      result.basis = `${sqftText(footprint)} sq ft footprint × pitch (${how})`;
    } else {
      result.gross = footprint;
      result.basis = `${sqftText(footprint)} sq ft footprint`;
    }
  }

  if (result.errors.length) return zeroed(result);
  if (result.cutouts > result.gross) result.notes.push('Cutouts are larger than the area; net is 0.');
  result.net = Math.max(0, result.gross - result.cutouts);
  return result;
}

function zeroed(r: MeasureResult): MeasureResult {
  return { ...r, gross: 0, cutouts: 0, net: 0 };
}

/** The area's sqft from a measurement: whole square feet, or null when it isn't complete. */
export function measuredSqft(m: Measurement): number | null {
  const r = computeMeasurement(m);
  return r.errors.length || r.net <= 0 ? null : Math.round(r.net);
}

/**
 * The area's square feet after its measurement changes (L26). A finished measurement gives its
 * net. One that is no longer finished takes back the size it gave: when the area's square feet are
 * the net of the measurement before the change, they go to 0, so the old number is never priced.
 * A size typed by hand (not the measurement's, or with no finished measurement before) stays.
 */
export function sqftAfterMeasurement(sqft: number, before: Measurement | undefined, after: Measurement): number {
  const now = measuredSqft(after);
  if (now !== null) return now;
  const was = before ? measuredSqft(before) : null;
  return was !== null && Math.round(sqft) === was ? 0 : sqft;
}

/** Why a measurement has no square feet yet: its first error, or a net of 0. Null when it is finished. */
export function unfinishedReason(m: Measurement): string | null {
  const r = computeMeasurement(m);
  if (r.errors.length) return r.errors[0]!;
  if (r.net <= 0) return r.notes.find((n) => n.startsWith('Cutouts are larger')) ?? 'The measurement comes to 0 sq ft.';
  return null;
}


/**
 * The part of the Measure sheet that holds unfinishedReason's first thing to finish, in the order
 * computeMeasurement checks them (cutouts first), so "Finish measuring" can put the cursor there
 * (review B flow-B12). Cutouts larger than the area: the first cutout. Null when it is finished.
 */
export function firstUnfinishedField(m: Measurement): MeasureField | null {
  const r = computeMeasurement(m);
  if (!r.errors.length) return r.net > 0 ? null : m.cutouts[0] ? `cutout:${m.cutouts[0].id}` : 'shape';
  const cut = r.cutoutResults.find((c) => c.errors.length);
  if (cut) return `cutout:${cut.id}`;
  const shapeOk = solveShape(m.shape).ok;
  if (m.mode === 'walls') {
    if (m.perimeter.trim()) {
      const p = parseFeet(m.perimeter);
      if (p === null || p <= 0) return 'perimeter';
    } else if (!shapeOk) return 'shape';
    return 'wallHeight';
  }
  if (!shapeOk) return 'shape';
  if (m.mode === 'roofline') {
    const p1 = readPitch(m.pitch, 'Pitch');
    if (!p1?.ok) return 'pitch';
    if (m.twoSlope) {
      const p2 = readPitch(m.pitch2, 'Second pitch');
      return p2?.ok ? 'splitPct' : 'pitch2';
    }
  }
  return 'shape';
}

const SHAPE_WORDS: Record<ShapeInput['kind'], string> = { rect: 'rectangle', L: 'L-shape', T: 'T-shape', U: 'U-shape', custom: 'custom outline' };

/** One line for the area card, e.g. "Measured: L-shape, 2 cutouts". */
export function measurementSummary(m: Measurement): string {
  const parts = [m.mode === 'walls' && m.perimeter.trim() ? 'wall run' : SHAPE_WORDS[m.shape.kind]];
  if (m.mode === 'roofline') parts.push(`pitch ${m.pitch || '?'}${m.twoSlope ? ` + ${m.pitch2 || '?'}` : ''}`);
  if (m.mode === 'walls') parts.push(`${m.wallHeight || '?'} high`);
  if (m.cutouts.length) parts.push(`${m.cutouts.length} cutout${m.cutouts.length === 1 ? '' : 's'}`);
  return `${MODE_INFO[m.mode].label}: ${parts.join(', ')}`;
}

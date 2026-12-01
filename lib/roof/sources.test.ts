import { describe, expect, it } from 'vitest';
import fixture from './__fixtures__/takeoff.json';
import { newMeasurement } from '@/lib/measure/measure';
import { compactTakeoff, roofFigures, takeoffSchema, type RoofChoices, type RoofJob, type RoofPick, type RoofResult } from './lookup';
import { roofStructures, type StructureRoles } from './structures';
import { readSources, roofSource, roofSourceSchema, sourceCurrent, sourceDetail, sourceNumber, sourceTag, type RoofSource, type SourceInfo } from './sources';

const result = (): RoofResult => compactTakeoff(takeoffSchema.parse(structuredClone(fixture)));
const choices = (overhangIn: number, excluded: number[], unmatchedOut = false): RoofChoices => ({ overhangIn, excluded, unmatchedOut });
/** The made-up house with 25 m² of the outline (a carport) that Google has no roof faces for. */
const withCarport = (): RoofResult => ({ ...result(), footprintM2: 242, unmatchedM2: 25 });

const AT = new Date('2026-12-01T12:30:00.000Z');
const info = (r: RoofResult, over: Partial<SourceInfo> = {}): SourceInfo => {
  const structures = roofStructures(r);
  const roles: StructureRoles = Object.fromEntries(structures.map((s) => [s.id, s.id === 'f3-4' ? 'garage' : s.kind === 'porch' ? 'out' : 'attic']));
  return { lookupId: 'f3200000-0000-4000-8000-000000000001', confidence: 'check', confirmedBy: 'Eddie', structures, roles, ...over };
};
/** The source an area gets for this number (what lib/roof/apply writes on Use). */
const source = (r: RoofResult, c: RoofChoices, job: RoofJob, pick: RoofPick = 'floor', over: Partial<SourceInfo> = {}): RoofSource =>
  roofSource(r, sourceNumber(r, roofFigures(r, c), c, job, pick), info(r, over), AT);
const detail = (r: RoofResult, c: RoofChoices, job: RoofJob, pick: RoofPick = 'floor', jobType = job === 'attic' ? 'attic' : job) =>
  sourceDetail(source(r, c, job, pick, { confirmedBy: null }), jobType);

describe('the source an area keeps for a satellite number (P1-A, was a prep-note line)', () => {
  it('says the number, the eaves taken off and what was left out', () => {
    const r = result();
    const c12 = choices(12, [5]);
    expect(detail(r, c12, 'attic', 'floor')).toBe('Attic floor 1,970 sq ft, 12" eaves off, face 5 left out.');
    expect(detail(r, c12, 'attic', 'deck')).toBe('Roof deck 2,170 sq ft, 12" eaves off, face 5 left out.');
    expect(detail(r, c12, 'attic', 'floor', 'commercial')).toBe('Attic floor 1,970 sq ft, 12" eaves off, face 5 left out.');
    const c18 = choices(18, [3, 4, 5]);
    expect(detail(r, c18, 'attic', 'floor')).toBe('Attic floor 1,370 sq ft, 18" eaves off, faces 3, 4 and 5 left out.');
    expect(detail(r, c12, 'crawlspace')).toBe('Crawlspace floor 1,970 sq ft, 12" eaves off, face 5 left out.');
    expect(detail(r, c12, 'walls')).toBe('Wall run 184 ft, 12" eaves off, face 5 left out.');
    // A garage says which faces its ceiling came from.
    const garage = choices(12, [1, 2, 5], true);
    expect(detail(r, garage, 'garage')).toBe('Garage ceiling 520 sq ft, 12" eaves off, from faces 3 and 4.');
    expect(detail({ ...r, imagery: null }, choices(0, []), 'attic')).toBe('Attic floor 2,340 sq ft, no eaves taken off.');
  });

  it('says when the wall run is rough and the parts with no roof data', () => {
    const box = { ...result(), perimeterSource: 'box' };
    expect(detail(box, choices(12, [5]), 'walls')).toBe('Wall run 184 ft (rough), 12" eaves off, face 5 left out.');
    const carport = withCarport();
    const out = choices(12, [5], true);
    expect(detail(carport, out, 'attic')).toMatch(/, face 5 and 270 sq ft with no roof data left out\.$/);
    // The wall run never uses the parts with no roof data.
    expect(detail(carport, out, 'walls')).toMatch(/, face 5 left out\.$/);
    expect(detail(carport, choices(12, [1, 2, 5], false), 'garage')).toMatch(/, from faces 3 and 4 and 270 sq ft with no roof data\.$/);
  });

  it('says who checked the house, and stays one short line', () => {
    const r = result();
    const c = choices(18, [3, 4, 5]);
    const s = source(r, c, 'attic', 'deck');
    expect(sourceDetail(s, 'attic')).toBe('Roof deck 1,530 sq ft, 18" eaves off, faces 3, 4 and 5 left out. House checked by Eddie.');
    expect(sourceDetail(s, 'attic')).not.toContain('\n');
    expect(sourceDetail(s, 'attic').length).toBeLessThanOrEqual(130);
  });

  it('keeps where it came from: the lookup, the number, the overhang, the parts and their answers, the photo, the confidence, who checked and when', () => {
    const r = result();
    const s = source(r, choices(18, [3, 4, 5]), 'attic', 'deck');
    expect(s).toEqual({
      lookupId: 'f3200000-0000-4000-8000-000000000001',
      pick: 'deck',
      value: 1530,
      rough: false,
      overhangIn: 18,
      excluded: [3, 4, 5],
      noRoofData: null,
      structures: roofStructures(r).map((x) => ({ id: x.id, name: x.name, faces: x.faces, role: info(r).roles[x.id] })),
      imagery: { year: 2023, month: 6 },
      confidence: 'check',
      confirmedBy: 'Eddie',
      at: '2026-12-01T12:30:00.000Z',
    });
    expect(roofSourceSchema.parse(s)).toEqual(s);
    const carport = withCarport();
    expect(source(carport, choices(12, [5], true), 'attic').noRoofData).toEqual({ sqft: 270, counted: false });
  });

  it('the tag: "Satellite · High · Jun 2023"', () => {
    const r = result();
    expect(sourceTag(source(r, choices(12, [5]), 'attic', 'floor', { confidence: 'high' }))).toBe('Satellite · High · Jun 2023');
    expect(sourceTag(source({ ...r, imagery: null }, choices(12, [5]), 'attic', 'floor', { confidence: 'low' }))).toBe('Satellite · Low');
  });

  it("is the area's source only while the area still has that number", () => {
    const r = result();
    const s = source(r, choices(12, [5]), 'attic');
    expect(sourceCurrent(s, { sqft: 1970 }, undefined)).toBe(true);
    expect(sourceCurrent(s, { sqft: 2000 }, undefined)).toBe(false);
    const run = source(r, choices(12, [5]), 'walls');
    const m = { ...newMeasurement('walls'), mode: 'walls' as const, perimeter: '184' };
    expect(sourceCurrent(run, { sqft: 0 }, m)).toBe(true);
    const withHeight = { ...m, wallHeight: '8' };
    expect(sourceCurrent(run, { sqft: 1472 }, withHeight)).toBe(true);
    expect(sourceCurrent(run, { sqft: 0 }, { ...m, perimeter: '190' })).toBe(false);
    expect(sourceCurrent(run, { sqft: 0 }, undefined)).toBe(false);
  });

  it('a rim joist says its band length (wall run × floors) at 1 ft high; walls with a height say it (P1-D)', () => {
    const r = result();
    const c = choices(12, [3, 4, 5]);
    const f = roofFigures(r, c);
    const band = roofSource(r, sourceNumber(r, f, c, 'rim_joist', 'floor', { heightFt: null, stories: 1, rimFloors: 2 }), info(r, { confirmedBy: null }), AT);
    expect(band).toMatchObject({ pick: 'band', value: 224, heightFt: 1, floors: 2, rough: false });
    expect(sourceDetail(band, 'rim_joist')).toBe('Band length 224 ft (wall run × 2 floors), 1 ft high, 12" eaves off, faces 3, 4 and 5 left out.');
    expect(roofSourceSchema.parse(band)).toEqual(band);
    const m = { ...newMeasurement('rim_joist'), mode: 'walls' as const, perimeter: '224', wallHeight: '1' };
    expect(sourceCurrent(band, { sqft: 224 }, m)).toBe(true);
    expect(sourceCurrent(band, { sqft: 112 }, { ...m, perimeter: '112' })).toBe(false);
    const walls = (heightFt: number, stories: number) => roofSource(r, sourceNumber(r, f, c, 'walls', 'floor', { heightFt, stories, rimFloors: 1 }), info(r, { confirmedBy: null }), AT);
    expect(walls(8, 1)).toMatchObject({ pick: 'wall_run', value: 112, heightFt: 8, floors: 1 });
    expect(sourceDetail(walls(8, 1), 'walls')).toBe('Wall run 112 ft, 8 ft walls, 12" eaves off, faces 3, 4 and 5 left out.');
    expect(sourceDetail(walls(9, 2), 'walls')).toBe('Wall run 112 ft, 2 stories of 9 ft walls, 12" eaves off, faces 3, 4 and 5 left out.');
    // No height chosen: the source is today's (no height, no floors).
    const none = roofSource(r, sourceNumber(r, f, c, 'walls', 'floor'), info(r), AT);
    expect('heightFt' in none || 'floors' in none).toBe(false);
  });

  it('reads a source saved by a newer build (extra fields dropped) and refuses a broken one', () => {
    const s = source(result(), choices(12, [5]), 'attic');
    expect(roofSourceSchema.parse({ ...s, traced: 'Eddie' })).toEqual(s);
    expect(roofSourceSchema.safeParse({ ...s, value: -1 }).success).toBe(false);
    expect(roofSourceSchema.safeParse({ ...s, confidence: 'sure' }).success).toBe(false);
  });
});

describe('readSources: the sources in a stored estimate (the office job page)', () => {
  it('reads each one on its own, leaving out one it cannot read', () => {
    const s = source(result(), choices(12, [5]), 'attic');
    expect(readSources({ a1: s, a2: { ...s, value: 'big' }, a3: null })).toEqual({ a1: s });
    expect(readSources(null)).toEqual({});
    expect(readSources([s])).toEqual({});
    expect(readSources('x')).toEqual({});
  });
});

describe('a big roof', () => {
  it("keeps a source for a 24-face roof whose main part's id is long (the draft stays valid)", () => {
    const r = result();
    const many: RoofResult = {
      ...r,
      segments: Array.from({ length: 24 }, (_, i) => ({ ...r.segments[0]!, n: i + 1 })),
      faces: [],
      edges: [],
    };
    const structures = roofStructures(many);
    expect(Math.max(...structures.map((s) => s.id.length))).toBeGreaterThan(60);
    const s = roofSource(many, sourceNumber(many, roofFigures(many, choices(12, [])), choices(12, []), 'attic', 'floor'), { ...info(many), structures }, AT);
    expect(roofSourceSchema.safeParse(s).success).toBe(true);
  });
});

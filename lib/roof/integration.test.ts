// Wave 2 across the lanes: the lookup's choices carry the rakes' overhang, the on-site checklist, a
// traced outline and the buildings added (saved with the lookup and on the phone); the area's
// source keeps the on-site checklist and that the outline was traced, by whom; the confidence goes
// by how Google matched the address (contract 1.3) and by a traced outline; Google's heights give
// each part of the roof its stories and attic headroom, and the walls and rim joist their stories;
// and Use counts the buildings added.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compactTakeoff, defaultFaces, roofFigures, roundSqft, takeoffSchema, type RoofResult } from './lookup';
import { choicesFrom, hasChoices, lookupPatchSchema, readChoices, type LookupChoices } from './choices';
import { roofSource, sourceDetail, sourceNumber, type SourceInfo } from './sources';
import { roofConfidence } from './confidence';
import { roofStructures, startFaces, structureRoles } from './structures';
import { wallDefaults } from './walls';
import { applyLookup, lookupNumber, type ApplyChoices } from './apply';
import { buildingNumbers, type AddedBuilding } from './buildings';
import { NO_CHECKS } from './insulation';
import { fromMeters, startRectangle, startRing, toMeters, withTrace, type TracedOutline } from './trace';
import { openingNumbers } from './recent';
import { takeoffData } from './roofing';
import { newArea, newDraft } from '@/lib/sync/draft';

const dir = join(import.meta.dirname, '__fixtures__', 'roof-takeoff', 'v1.3');
const read = (f: string): RoofResult => compactTakeoff(takeoffSchema.parse(JSON.parse(readFileSync(join(dir, f), 'utf8'))));
const cross = read('3-cross-gable.json');
const twin = read('5-twin.json');
const AT = new Date('2026-12-01T12:30:00.000Z');
const TRACE: TracedOutline = { ring: startRectangle(cross.center), by: 'Eddie', at: AT.toISOString(), checked: false };
const SHED: AddedBuilding = { id: 'b1', name: 'Building 2', ring: startRectangle({ lat: cross.center.lat + 0.0003, lng: cross.center.lng }), role: 'garage', from: 'tap', lookupId: 'look-2' };
const house = { overhangIn: 12, roles: {}, faces: {}, wastePct: null };

describe('the choices saved with a lookup carry the rest of the house (P1-F, P2-B)', () => {
  it("the rakes' overhang, the on-site checklist, a traced outline and the buildings added go with the choices", () => {
    const checks = { ...NO_CHECKS, kneeWalls: 'no' as const, floors: 2 };
    const c = choicesFrom({ ...house, rakeIn: 0, checks, trace: TRACE, buildings: [SHED] });
    expect(c).toMatchObject({ rakeIn: 0, checks, trace: TRACE, buildings: [SHED] });
    expect(readChoices(JSON.parse(JSON.stringify(c)))).toEqual(c);
    expect(lookupPatchSchema.safeParse({ choices: c }).success).toBe(true);
    expect(hasChoices(choicesFrom({ overhangIn: null, roles: {}, faces: {}, wastePct: null, trace: TRACE }))).toBe(true);
  });
  it('nothing set: the choices are as before (no new keys)', () => {
    expect(choicesFrom({ ...house, rakeIn: null, checks: NO_CHECKS, trace: null, buildings: [] })).toEqual({ overhangIn: 12, roles: {}, faces: {}, wastePct: null });
  });
});

const info = (r: RoofResult, over: Partial<SourceInfo> = {}): SourceInfo => {
  const structures = roofStructures(r);
  return { lookupId: 'look-1', confidence: 'check', confirmedBy: 'Eddie', structures, roles: {}, ...over };
};

describe("the area's source keeps the on-site checklist and the traced outline", () => {
  it('says the outline was traced, by whom, and what was checked on site', () => {
    const r = withTrace(cross, TRACE);
    const c = { overhangIn: 12, excluded: [], unmatchedOut: false };
    const s = roofSource(r, sourceNumber(r, roofFigures(r, c), c, 'attic', 'floor'), info(r, { checks: { ...NO_CHECKS, kneeWalls: 'no' } }), AT);
    expect(s.traced).toEqual({ by: 'Eddie', checked: false });
    expect(s.checks).toMatchObject({ kneeWalls: 'no' });
    expect(sourceDetail(s, 'attic')).toMatch(/ Outline traced on the photo by Eddie\. House checked by Eddie\. Checked on site: knee walls, no\.$/);
  });
  it("Google's own outline and nothing checked: as before", () => {
    const c = { overhangIn: 12, ...defaultFaces(cross, 'house') };
    const s = roofSource(cross, sourceNumber(cross, roofFigures(cross, c), c, 'attic', 'floor'), info(cross), AT);
    expect(s.traced).toBeUndefined();
    expect(s.checks).toBeUndefined();
  });
});

describe('the confidence (contract 1.3 match, a traced outline)', () => {
  it('Google matched only part of the address: the house check is asked even at ROOFTOP', () => {
    const r: RoofResult = { ...cross, match: { partial: true, types: ['route'], roofDistanceM: 0 } };
    const c = roofConfidence(r, { confirmed: false, typed: '3 Cross Gable Ct, Newark, DE 19711' });
    expect(c.needsConfirm).toBe(true);
    expect(c.reasons[0]).toMatchObject({ code: 'rough_placement', blocking: true });
    expect(c.reasons[0]!.text).toMatch(/only part of the address/);
    expect(roofConfidence(r, { confirmed: true }).needsConfirm).toBe(false);
    expect(roofConfidence(cross, { confirmed: false, typed: '3 Cross Gable Ct, Newark, DE 19711' }).needsConfirm).toBe(false);
  });
  it('a traced outline is Check until it is checked on site', () => {
    const traced = roofConfidence(withTrace(cross, TRACE), { confirmed: true });
    expect(traced.all.some((x) => x.code === 'traced' && x.severity === 'check')).toBe(true);
    expect(traced.level).not.toBe('high');
    const checked = roofConfidence(withTrace(cross, { ...TRACE, checked: true }), { confirmed: true });
    expect(checked.all.some((x) => x.code === 'traced')).toBe(false);
  });
});

describe("Google's heights (contract 1.3)", () => {
  it("each part of the roof has its stories and attic headroom", () => {
    const main = roofStructures(cross).find((s) => s.kind === 'main')!;
    expect(main.heights).toMatchObject({ stories: 1, headroomM: 2.16 });
    expect(roofStructures(read('2-hip.json')).find((s) => s.kind === 'main')!.heights?.stories).toBe(1);
  });
  it('the walls and the rim joist start on the stories Google saw (a two-story twin: 2), else 1', () => {
    expect(wallDefaults(twin)).toEqual({ heightFt: null, stories: 2, rimFloors: 2 });
    expect(wallDefaults(cross)).toEqual({ heightFt: null, stories: 1, rimFloors: 1 });
    expect(wallDefaults({ ...cross, heights: null })).toEqual({ heightFt: null, stories: 1, rimFloors: 1 });
  });
});

describe('Use counts the buildings added, and keeps the traced outline in the source', () => {
  it("a Garage area takes the house's garage ceiling and each building answered Garage", () => {
    const base: ApplyChoices = { overhangIn: 12, house: defaultFaces(cross, 'house'), garage: { excluded: cross.segments.map((s) => s.n).filter((n) => n !== 5), unmatchedOut: true } };
    const without = lookupNumber(cross, base, 'garage', 'floor');
    const withShed = lookupNumber(cross, { ...base, buildings: [SHED] }, 'garage', 'floor');
    expect(without.ok && withShed.ok).toBe(true);
    if (!without.ok || !withShed.ok || 'wallRunFt' in withShed || 'wallRunFt' in without) return;
    expect(withShed.sqft).toBe(Math.round((roofFigures(cross, { overhangIn: 12, ...base.garage! }).floorSqft + buildingNumbers(SHED, 12).floorSqft) / 10) * 10);
    expect(withShed.sqft).toBeGreaterThan(without.sqft);
  });

  it("Use on a traced outline: the area's source says it was traced", () => {
    const r = withTrace(cross, TRACE);
    const d = newDraft();
    const attic = newArea('attic');
    const draft = { ...d, areas: [attic] };
    const res = applyLookup(draft, r, { overhangIn: 12, house: { excluded: [], unmatchedOut: false }, garage: null }, [{ areaId: attic.id }], { source: info(r), now: AT });
    expect(res.draft.roofSources[attic.id]?.traced).toEqual({ by: 'Eddie', checked: false });
  });
});

describe('a detached garage alone', () => {
  it('a Garage area with no garage on the house takes the building answered Garage', () => {
    const none = { excluded: cross.segments.map((s) => s.n), unmatchedOut: true };
    const base: ApplyChoices = { overhangIn: 12, house: defaultFaces(cross, 'house'), garage: none };
    expect(lookupNumber(cross, base, 'garage', 'floor')).toEqual({ ok: false, reason: "Turn on the garage's roof faces." });
    const got = lookupNumber(cross, { ...base, buildings: [SHED] }, 'garage', 'floor');
    expect(got.ok && !('wallRunFt' in got) && got.sqft).toBe(Math.round(buildingNumbers(SHED, 12).floorSqft / 10) * 10);
  });
});

describe('Start an estimate here with a detached garage', () => {
  it('a building answered Garage makes the Garage area too, as a lower roof answered Garage does', async () => {
    const { startEstimate } = await import('./apply');
    const structures = roofStructures(cross);
    const base: ApplyChoices = { overhangIn: 12, house: defaultFaces(cross, 'house'), garage: { excluded: cross.segments.map((s) => s.n), unmatchedOut: true } };
    const blank = () => {
      const d = newDraft();
      return { ...d, areas: [], property: { ...d.property, street: '3 Cross Gable Ct' } };
    };
    // No lower roof answered Garage and no building: the Attic alone.
    expect(startEstimate(blank(), cross, base, { structures, roles: {} }).draft.areas.map((a) => a.jobType)).toEqual(['attic']);
    const res = startEstimate(blank(), cross, { ...base, buildings: [SHED] }, { structures, roles: {} });
    const garage = res.draft.areas.find((a) => a.jobType === 'garage');
    const shed = Math.round(buildingNumbers(SHED, 12).floorSqft / 10) * 10;
    expect(garage?.sqft).toBe(shed);
    expect(res.note).toMatch(new RegExp(`with an Attic area of [\\d,]+ sq ft and a Garage area of ${shed.toLocaleString('en-US')} sq ft\\.$`));
    // Living space adds to the Attic instead, and makes no Garage.
    const living = startEstimate(blank(), cross, { ...base, buildings: [{ ...SHED, role: 'attic' }] }, { structures, roles: {} });
    expect(living.draft.areas.map((a) => a.jobType)).toEqual(['attic']);
  });
});

describe('Add to estimate (P1-D) with a traced outline, the checklist and a building', () => {
  it('every area filled keeps its source, each saying the outline was traced and what was checked on site', async () => {
    const { addRows, addToEstimate } = await import('./checklist');
    const r = withTrace(cross, TRACE);
    const d = newDraft();
    const draft = { ...d, areas: [newArea('attic'), newArea('rim_joist')] };
    const structures = roofStructures(r);
    const roles = Object.fromEntries(structures.map((s) => [s.id, s.kind === 'main' ? 'attic' : 'out'])) as Record<string, 'attic' | 'out'>;
    const choices: ApplyChoices = { overhangIn: 12, house: { excluded: [], unmatchedOut: false }, garage: null, buildings: [{ ...SHED, role: 'attic' }] };
    const rows = addRows(draft, r, choices, { structures, roles });
    const ticked = new Set(rows.filter((x) => x.number.ok && x.checked).map((x) => x.job));
    const res = addToEstimate(draft, r, choices, rows, ticked, { source: info(r, { checks: { ...NO_CHECKS, atticAccess: 'hatch' } }), now: AT });
    const sources = Object.values(res.draft.roofSources);
    expect(sources.length).toBe(res.draft.areas.length);
    expect(sources.every((s) => s.traced?.by === 'Eddie' && s.checks?.atticAccess === 'hatch')).toBe(true);
  });

  it('a building answered Garage offers the garage ceiling (a new Garage area), ticked, as a lower roof answered Garage does', async () => {
    const { addRows } = await import('./checklist');
    const d = newDraft();
    const draft = { ...d, areas: [newArea('attic')] };
    const structures = roofStructures(cross);
    const roles = Object.fromEntries(structures.map((s) => [s.id, s.kind === 'main' ? 'attic' : 'out'])) as Record<string, 'attic' | 'out'>;
    const choices: ApplyChoices = { overhangIn: 12, house: { excluded: [], unmatchedOut: false }, garage: { excluded: cross.segments.map((s) => s.n), unmatchedOut: true } };
    // No part answered Garage and no building: no garage row.
    expect(addRows(draft, cross, choices, { structures, roles }).some((x) => x.job === 'garage')).toBe(false);
    const garage = addRows(draft, cross, { ...choices, buildings: [SHED] }, { structures, roles }).find((x) => x.job === 'garage');
    expect(garage?.number.ok).toBe(true);
    expect(garage?.sqft).toBe(Math.round(buildingNumbers(SHED, 12).floorSqft / 10) * 10);
    expect(garage?.areaId).toBe(null);
    // An estimate with no areas yet ticks it, as it ticks the Attic.
    expect(addRows({ ...d, areas: [] }, cross, { ...choices, buildings: [SHED] }, { structures, roles }).find((x) => x.job === 'garage')?.checked).toBe(true);
  });
});

// Review (wave 2, second round): a traced outline takes nothing off twice (a part already left out
// and traced out too, a twin's party wall pulled in to the real wall), and every place the number
// shows says the same: the dock, Use and Add to estimate, Copy summary and print, and the recent row.
describe('a traced outline takes nothing off twice, wherever its numbers show', () => {
  const cape = read('7-cape.json');
  // Corners 2 to 4 of where tracing starts are the lower roof (the garage wing, faces 3 and 4).
  const noWing = startRing(cape).filter((_, i) => ![2, 3, 4].includes(i));
  const capeChoices = (role: 'garage' | 'living'): LookupChoices => ({ overhangIn: 12, roles: { 'f3-4': role }, faces: {}, wastePct: null, trace: { ring: noWing, by: 'Eddie', at: AT.toISOString(), checked: false } });
  /** The attic floor on every surface for a lookup and its saved choices. */
  const everywhere = (google: RoofResult, c: LookupChoices) => {
    const r = withTrace(google, c.trace ?? null);
    const structures = roofStructures(r);
    const roles = structureRoles(r, structures, c.roles);
    const faces = startFaces(r, structures, roles, 'house');
    const dock = roofFigures(r, { overhangIn: 12, ...faces }).floorSqft;
    const use = lookupNumber(r, { overhangIn: 12, house: faces, garage: startFaces(r, structures, roles, 'garage') }, 'attic', 'floor');
    return { dock, use: use.ok && 'sqft' in use ? use.sqft : NaN, paper: takeoffData(r, { overhangIn: 12, ...faces }, 10, AT).atticFloorSqft, recent: openingNumbers(google, c).atticFloorSqft };
  };

  it('7-cape traced without its garage wing, answered Garage: the house loses the wing once, the same on every surface', () => {
    const garage = everywhere(cape, capeChoices('garage'));
    const living = everywhere(cape, capeChoices('living'));
    expect(garage.use).toBe(roundSqft(garage.dock));
    expect(garage.paper).toBe(garage.dock);
    expect(garage.recent).toBe(garage.dock);
    // The wing is already out of the trace: answering it Garage takes nothing more off the house.
    expect(Math.abs(garage.dock / living.dock - 1), `${Math.round(garage.dock)} against ${Math.round(living.dock)}`).toBeLessThan(0.01);
  });

  it("a twin's party wall pulled onto the real wall: Use's attic floor is Google's, and the wall run and rim joist band are not lengthened (it is still the shared wall)", () => {
    const ring = startRing(twin);
    const xy = toMeters(ring, ring[0]!);
    const east = xy.map((p, i) => ({ i, x: p[0] })).sort((a, b) => b.x - a.x).slice(0, 2).map((e) => e.i);
    const pulled = fromMeters(xy.map((p, i) => (east.includes(i) ? ([p[0] - 0.6, p[1]] as [number, number]) : p)), ring[0]!);
    const t = withTrace(twin, { ring: pulled, by: 'Eddie', checked: false });
    const c: ApplyChoices = { overhangIn: 12, house: defaultFaces(twin, 'house'), garage: null, wallSetup: { heightFt: 8, stories: 1, rimFloors: 1 } };
    const value = (x: ReturnType<typeof lookupNumber>) => (x.ok ? ('wallRunFt' in x ? x.wallRunFt : x.sqft) : NaN);
    const attic = [value(lookupNumber(twin, c, 'attic', 'floor')), value(lookupNumber(t, c, 'attic', 'floor'))] as const;
    expect(Math.abs(attic[1] / attic[0] - 1), `${attic[1]} against Google's ${attic[0]}`).toBeLessThan(0.02);
    for (const job of ['walls', 'rim_joist'] as const) {
      const g = value(lookupNumber(twin, c, job, 'floor'));
      const n = value(lookupNumber(t, c, job, 'floor'));
      expect(n, job).toBeLessThanOrEqual(g + 1);
      expect(n, job).toBeGreaterThan(g * 0.9);
    }
    const saved: LookupChoices = { ...house, trace: { ring: pulled, by: 'Eddie', at: AT.toISOString(), checked: false } };
    expect(everywhere(twin, saved).recent).toBe(everywhere(twin, saved).dock);
    expect(Math.abs(everywhere(twin, saved).dock / everywhere(twin, house).dock - 1)).toBeLessThan(0.02);
  });
});

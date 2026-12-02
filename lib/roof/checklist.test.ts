// P1-D: one lookup fills every area it can, in one pass ("House from above", Add to estimate).
import { describe, expect, it } from 'vitest';
import fixture from './__fixtures__/takeoff.json';
import { measuredSqft, newMeasurement } from '@/lib/measure/measure';
import { areaSchema, newArea, newDraft, type AreaDraft, type EstimateDraft } from '@/lib/sync/draft';
import { applyLookup, SENT_MESSAGE, SIGNED_MESSAGE, type ApplyChoices } from './apply';
import { addedToast, addNote, addRows, addTargets, addToEstimate, defaultPick, replaceRowsQuestion, sprayFoamArea, undoAdd, type AddJob, type AddRow, type MaterialInfo } from './checklist';
import { compactTakeoff, takeoffSchema, type RoofResult } from './lookup';
import { defaultRoles, roofStructures, startFaces, structureRoles, type StructureRole } from './structures';
import { sourceDetail, type SourceInfo } from './sources';
import { bandText, RIM_HEIGHT_FT, wallAreaText, wallSetup } from './walls';

const elkton = (): RoofResult => compactTakeoff(takeoffSchema.parse(structuredClone(fixture)));

/** Ids in order, valid UUIDs, so the drafts made here pass the draft schema. */
function ids(from = 0) {
  let i = from;
  return () => `00000000-0000-4000-8000-${String(++i).padStart(12, '0')}`;
}

function estimate(jobs: ReadonlyArray<AreaDraft['jobType']> = []): EstimateDraft {
  const uuid = ids();
  const d = newDraft(new Date('2026-11-30T15:00:00Z'), uuid);
  d.customer = { ...d.customer, firstName: 'Robin', lastName: 'Onepass' };
  d.property = { ...d.property, street: '20 Elkton Rd', city: 'Newark', state: 'DE', zip: '19711' };
  d.areas = jobs.map((j) => newArea(j, uuid));
  return d;
}
const area = (d: EstimateDraft, jobType: AreaDraft['jobType']) => d.areas.find((a) => a.jobType === jobType)!;

/** The house with the lower roof (faces 3-4) answered `lower`, as the House from above sheet hands it over. */
function house(lower: StructureRole = 'garage', overhangIn = 12, setup: ApplyChoices['wallSetup'] = null) {
  const r = elkton();
  const structures = roofStructures(r);
  const roles = { ...defaultRoles(r, structures), 'f3-4': lower };
  const choices: ApplyChoices = {
    overhangIn,
    house: startFaces(r, structures, roles, 'house'),
    garage: startFaces(r, structures, roles, 'garage'),
    wallFaces: startFaces(r, structures, roles, 'walls'),
    wallSetup: setup,
  };
  return { r, choices, parts: { structures, roles } };
}
const AT = new Date('2026-12-01T12:30:00.000Z');
function info(lower: StructureRole = 'garage'): SourceInfo {
  const r = elkton();
  const structures = roofStructures(r);
  return { lookupId: 'f3200000-0000-4000-8000-0000000000d1', confidence: 'check', confirmedBy: 'Eddie', structures, roles: structureRoles(r, structures, { 'f3-4': lower }) };
}
const opts = (from = 100) => ({ source: info(), now: AT, uuid: ids(from) });

/** The rows as [job, ticked, which area ("new Garage" for one to make), what it puts in]. */
const summary = (rows: readonly AddRow[]) =>
  rows.map((r) => [r.job, r.checked, r.areaId ? r.areaName : `new ${r.areaName}`, r.number.ok ? (r.sqft ?? ('wallRunFt' in r.number ? `${r.number.wallRunFt} ft` : null)) : r.number.reason]);
const ticked = (rows: readonly AddRow[]) => new Set(rows.filter((r) => r.checked).map((r) => r.job));

describe('the Add to estimate checklist: built from the roof parts, ticked from the areas and job types', () => {
  it('a new estimate with no areas: the Attic, and the Garage when a lower roof is answered Garage (as Start an estimate here)', () => {
    const { r, choices, parts } = house('garage');
    const rows = addRows(estimate(), r, choices, parts);
    expect(summary(rows)).toEqual([
      ['attic', true, 'new Attic', 1450],
      ['garage', true, 'new Garage', 520],
      // The wall run with no height yet: Measure waits for it, as today.
      ['walls', false, 'new Exterior walls', '112 ft'],
      // Band length = wall run × floors (1), at 1 ft high.
      ['rim_joist', false, 'new Basement rim joist', 112],
      ['crawlspace', false, 'new Crawlspace', 1450],
    ]);
    expect(rows.every((x) => x.replaces === null)).toBe(true);
  });

  it('ticks the rows whose job type the estimate already has, and fills those areas (no second Attic, no duplicates)', () => {
    const d = estimate(['attic', 'rim_joist']);
    const { r, choices, parts } = house('garage');
    const rows = addRows(d, r, choices, parts);
    expect(summary(rows)).toEqual([
      ['attic', true, 'Attic', 1450],
      // The estimate has areas, none of them a garage: the garage is offered, not ticked.
      ['garage', false, 'new Garage', 520],
      ['walls', false, 'new Exterior walls', '112 ft'],
      ['rim_joist', true, 'Basement rim joist', 112],
      ['crawlspace', false, 'new Crawlspace', 1450],
    ]);
    expect(rows.find((x) => x.job === 'attic')!.areaId).toBe(area(d, 'attic').id);
    expect(rows.find((x) => x.job === 'rim_joist')!.areaId).toBe(area(d, 'rim_joist').id);

    const walls = addRows(estimate(['walls', 'crawlspace', 'garage']), r, choices, parts);
    expect([...ticked(walls)]).toEqual(['garage', 'walls', 'crawlspace']);
    // A commercial area is filled like an attic (no Attic made beside it).
    const commercial = estimate(['commercial']);
    const c = addRows(commercial, r, choices, parts).find((x) => x.job === 'attic')!;
    expect([c.areaId, c.areaName, c.checked]).toEqual([commercial.areas[0]!.id, 'Commercial area', true]);
  });

  it('the Garage row is there only with a garage: answered Living space, an estimate with a Garage area says why it has no number', () => {
    const { r, choices, parts } = house('living');
    expect(addRows(estimate(), r, choices, parts).map((x) => x.job)).toEqual(['attic', 'walls', 'rim_joist', 'crawlspace']);
    // Living space counts the lower roof in the house: 1,970, and its walls in the wall run (184 ft).
    expect(summary(addRows(estimate(), r, choices, parts))[0]).toEqual(['attic', true, 'new Attic', 1970]);
    const withGarage = addRows(estimate(['garage']), r, choices, parts).find((x) => x.job === 'garage')!;
    expect([withGarage.checked, withGarage.number.ok ? null : withGarage.number.reason]).toEqual([false, 'No part of the roof is answered Garage.']);
    // Not answered yet: it asks for the answer first.
    const open = house('unanswered');
    const waiting = addRows(estimate(['garage']), open.r, open.choices, open.parts).find((x) => x.job === 'garage')!;
    expect(waiting.number.ok ? null : waiting.number.reason).toBe('Say what is under the lower roof first.');
  });

  it('the default pick follows the job type and the material: spray foam picks the roof deck', () => {
    const attic = newArea('attic', ids());
    const sprayBest: MaterialInfo = { selectedTier: 'best', templates: [{ jobType: 'attic', tier: 'best', primaryProduct: 'ccsf' }, { jobType: 'attic', tier: 'good', primaryProduct: 'cellulose' }] };
    expect(defaultPick(attic, undefined)).toBe('floor');
    expect(defaultPick(null, undefined)).toBe('floor');
    // Measured on the roofline (spray foam under the roof).
    expect(defaultPick(attic, { ...newMeasurement('attic'), mode: 'roofline' })).toBe('deck');
    // The option picked for the estimate is spray foam for this kind of area.
    expect(sprayFoamArea(attic, undefined, sprayBest)).toBe(true);
    expect(defaultPick(attic, undefined, sprayBest)).toBe('deck');
    expect(defaultPick(attic, undefined, { ...sprayBest, selectedTier: 'good' })).toBe('floor');
    expect(defaultPick(attic, undefined, { ...sprayBest, selectedTier: null })).toBe('floor');
    // Spray foam already on the roof deck.
    expect(defaultPick({ ...attic, existingMaterial: 'Spray foam' }, undefined)).toBe('deck');
    // In the checklist: the Attic row takes the roof deck (1,620 at 12" with the garage out).
    const d = estimate(['attic']);
    const { r, choices, parts } = house('garage');
    const row = addRows(d, r, choices, parts, { material: sprayBest }).find((x) => x.job === 'attic')!;
    expect([row.pick, row.sqft]).toEqual(['deck', 1620]);
    // The estimator's own pick wins.
    expect(addRows(d, r, choices, parts, { material: sprayBest, atticPick: 'floor' }).find((x) => x.job === 'attic')!.sqft).toBe(1450);
  });

  it("asks before replacing square feet: a size typed by hand is not ticked; a lookup's own number is", () => {
    const { r, choices, parts } = house('garage');
    const d = estimate(['attic', 'garage', 'rim_joist']);
    const typed = { ...d, areas: d.areas.map((a) => (a.jobType === 'attic' ? { ...a, sqft: 1200 } : a)) };
    const attic = addRows(typed, r, choices, parts).find((x) => x.job === 'attic')!;
    expect([attic.checked, attic.replaces, attic.sqft]).toEqual([false, 1200, 1450]);
    // Put in by this lookup before (its source still describes it): ticked, and still asked when it changes.
    const filled = addToEstimate(d, r, choices, addRows(d, r, choices, parts), new Set<AddJob>(['attic']), opts()).draft;
    const again = addRows(filled, r, { ...choices, overhangIn: 18 }, parts).find((x) => x.job === 'attic')!;
    expect([again.checked, again.replaces, again.sqft]).toEqual([true, 1450, 1370]);
    // The same number again replaces nothing.
    expect(addRows(filled, r, choices, parts).find((x) => x.job === 'attic')!.replaces).toBeNull();
  });
});

describe('Add to estimate: one pass through lib/roof/apply', () => {
  it('fills the Attic, makes a Garage and fills the Rim joist at once, each keeping where its number came from', () => {
    const d = estimate(['attic', 'rim_joist']);
    const { r, choices, parts } = house('garage');
    const rows = addRows(d, r, choices, parts);
    const res = addToEstimate(d, r, choices, rows, new Set<AddJob>(['attic', 'garage', 'rim_joist']), opts());
    expect(res.refused).toBeNull();
    expect(res.draft.areas.map((a) => [a.name, a.jobType, a.sqft])).toEqual([
      ['Attic', 'attic', 1450],
      ['Basement rim joist', 'rim_joist', 112],
      ['Garage', 'garage', 520],
    ]);
    expect(res.applied.map((a) => [a.what, a.created])).toEqual([
      ['attic floor', false],
      ['garage ceiling', true],
      ['band length', false],
    ]);
    // The first area filled opens.
    expect(res.open).toBe(area(d, 'attic').id);
    const rim = area(res.draft, 'rim_joist');
    // The band length goes into Measure at 1 ft high: its square feet are the measurement's.
    expect(res.draft.measurements[rim.id]).toEqual({ ...newMeasurement('rim_joist'), mode: 'walls', perimeter: '112', wallHeight: String(RIM_HEIGHT_FT) });
    expect(measuredSqft(res.draft.measurements[rim.id]!)).toBe(rim.sqft);
    expect(Object.keys(res.draft.roofSources).sort()).toEqual(res.draft.areas.map((a) => a.id).sort());
    expect(sourceDetail(res.draft.roofSources[rim.id]!, 'rim_joist')).toBe('Band length 112 ft (wall run × 1 floor), 1 ft high, 12" eaves off, faces 3, 4 and 5 left out. House checked by Eddie.');
    expect(res.draft.areas.every((a) => areaSchema.safeParse(a).success)).toBe(true);
    // The same numbers the rows showed.
    for (const row of rows.filter((x) => ['attic', 'garage', 'rim_joist'].includes(x.job))) {
      expect(res.draft.areas.find((a) => (row.areaId ? a.id === row.areaId : a.jobType === row.job))!.sqft).toBe(row.sqft);
    }
  });

  it('the rim joist: band length = wall run × floors; walls: wall area = run × height × stories', () => {
    const d = estimate(['walls', 'rim_joist']);
    const pass = (setup: ApplyChoices['wallSetup']) => {
      const { r, choices, parts } = house('garage', 12, setup);
      return addToEstimate(d, r, choices, addRows(d, r, choices, parts), new Set<AddJob>(['walls', 'rim_joist']), opts()).draft;
    };
    const one = pass({ heightFt: 8, stories: 1, rimFloors: 1 });
    expect([area(one, 'walls').sqft, area(one, 'rim_joist').sqft]).toEqual([896, 112]);
    expect(one.measurements[area(one, 'walls').id]).toMatchObject({ mode: 'walls', perimeter: '112', wallHeight: '8' });
    const two = pass({ heightFt: 9, stories: 2, rimFloors: 2 });
    // 112 ft × 18 ft (two stories of 9 ft); the band twice round: 224 ft.
    expect([area(two, 'walls').sqft, area(two, 'rim_joist').sqft]).toEqual([2016, 224]);
    expect(two.measurements[area(two, 'rim_joist').id]).toMatchObject({ perimeter: '224', wallHeight: '1' });
    expect(sourceDetail(two.roofSources[area(two, 'walls').id]!, 'walls')).toMatch(/^Wall run 112 ft, 2 stories of 9 ft walls, 12" eaves off, /);
    // No height yet: the wall run goes in and Measure waits for the height (today's path).
    const none = pass(null);
    expect([area(none, 'walls').sqft, none.measurements[area(none, 'walls').id]!.wallHeight]).toEqual([0, '']);
  });

  it('walls at 8 ft give what typing 8 ft in Measure gives (the 1,440 sq ft path)', () => {
    const d = estimate(['walls']);
    const { r, choices, parts } = house('living', 18, { heightFt: 8, stories: 1, rimFloors: 1 });
    // The garage's walls counted, the porch's not (as the e2e turns them on): 180 ft at 18".
    const all = { ...choices, wallFaces: { excluded: [5], unmatchedOut: true } };
    const stepper = addToEstimate(d, r, all, addRows(d, r, all, parts), new Set<AddJob>(['walls']), opts()).draft;
    const typed = applyLookup(d, r, { ...all, wallSetup: null }, [{ areaId: area(d, 'walls').id }]).draft;
    const byHand = { ...typed.measurements[area(d, 'walls').id]!, wallHeight: '8' };
    expect(area(stepper, 'walls').sqft).toBe(1440);
    expect(measuredSqft(byHand)).toBe(1440);
  });

  it('a sent or signed estimate takes nothing, and says why', () => {
    const { r, choices, parts } = house('garage');
    for (const [status, message] of [
      ['sent', SENT_MESSAGE],
      ['viewed', SENT_MESSAGE],
      ['signed', SIGNED_MESSAGE],
    ] as const) {
      const d = { ...estimate(['attic']), status };
      const res = addToEstimate(d, r, choices, addRows(d, r, choices, parts), new Set<AddJob>(['attic', 'garage']), opts());
      expect([res.draft, res.refused, res.applied, res.open]).toEqual([d, message, [], null]);
    }
    const locked = estimate(['attic']);
    expect(addToEstimate(locked, r, choices, addRows(locked, r, choices, parts), new Set<AddJob>(['attic']), { ...opts(), syncState: 'locked' }).refused).toBe(SIGNED_MESSAGE);
  });

  it('only ticked rows that have a number; nothing ticked changes nothing', () => {
    const d = estimate(['attic']);
    const { r, choices, parts } = house('living');
    const rows = addRows(d, r, choices, parts);
    expect(addTargets(rows, new Set<AddJob>(['attic', 'garage', 'crawlspace']))).toEqual([{ areaId: area(d, 'attic').id, pick: 'floor' }, { create: 'crawlspace', pick: 'floor' }]);
    const none = addToEstimate(d, r, choices, rows, new Set<AddJob>(), opts());
    expect([none.draft, none.applied, none.open]).toEqual([d, [], null]);
  });
});

describe('what the dock says before the pass', () => {
  it('what it fills and what it adds, and the question before it replaces a size', () => {
    const { r, choices, parts } = house('garage');
    const d = estimate(['attic', 'rim_joist']);
    const rows = addRows(d, r, choices, parts);
    expect(addNote(rows, new Set<AddJob>(['attic', 'garage', 'rim_joist']))).toBe('Fills Attic and Basement rim joist; adds Garage.');
    expect(addNote(addRows(estimate(), r, choices, parts), new Set<AddJob>(['attic', 'garage']))).toBe('Adds Attic and Garage.');
    expect(addNote(rows, new Set<AddJob>())).toBeNull();
    expect(replaceRowsQuestion(rows, new Set<AddJob>(['attic']))).toBeNull();
    const typed = { ...d, areas: d.areas.map((a) => ({ ...a, sqft: a.jobType === 'attic' ? 1200 : 150 })) };
    const sized = addRows(typed, r, choices, parts);
    expect(replaceRowsQuestion(sized, new Set<AddJob>(['attic']))).toBe('Attic has 1,200 sq ft. Replace it with 1,450?');
    expect(replaceRowsQuestion(sized, new Set<AddJob>(['attic', 'rim_joist']))).toBe('Attic (1,200 sq ft) and Basement rim joist (150 sq ft) have sizes already. Replace them?');
  });
});

describe('after the pass: one toast with Undo', () => {
  it('says what was filled', () => {
    const d = estimate(['attic', 'rim_joist']);
    const { r, choices, parts } = house('garage');
    const one = addToEstimate(d, r, choices, addRows(d, r, choices, parts), new Set<AddJob>(['attic']), opts());
    expect(addedToast(one.applied, one.draft)).toBe('Attic 1,450 sq ft from satellite');
    const three = addToEstimate(d, r, choices, addRows(d, r, choices, parts), new Set<AddJob>(['attic', 'garage', 'rim_joist']), opts());
    expect(addedToast(three.applied, three.draft)).toBe('Attic 1,450, Garage 520 and Basement rim joist 112 sq ft from satellite');
    const walls = estimate(['walls']);
    const w = addToEstimate(walls, r, choices, addRows(walls, r, choices, parts), new Set<AddJob>(['walls']), opts());
    expect(addedToast(w.applied, w.draft)).toBe('Exterior walls: wall run 112 ft from satellite');
  });

  it('Undo takes the made areas out and puts the filled ones back, keeping what the estimator changed since', () => {
    const d = estimate(['attic', 'rim_joist']);
    const before = { ...d, areas: d.areas.map((a) => (a.jobType === 'attic' ? { ...a, prepNotes: 'Hatch in the hall.' } : a)) };
    const { r, choices, parts } = house('garage');
    const res = addToEstimate(before, r, choices, addRows(before, r, choices, parts), new Set<AddJob>(['attic', 'garage', 'rim_joist']), opts());
    const undone = undoAdd(res.draft, before, res.draft, res.applied);
    expect(undone.areas).toEqual(before.areas);
    expect(undone.measurements).toEqual({});
    expect(undone.roofSources).toEqual({});
    // The Garage was renamed since: it stays; the rest goes back.
    const garageId = res.applied.find((a) => a.created)!.areaId;
    const renamed = { ...res.draft, areas: res.draft.areas.map((a) => (a.id === garageId ? { ...a, name: 'Garage over the den' } : a)) };
    const kept = undoAdd(renamed, before, res.draft, res.applied);
    expect(kept.areas.map((a) => [a.name, a.sqft])).toEqual([
      ['Attic', 0],
      ['Basement rim joist', 0],
      ['Garage over the den', 520],
    ]);
    // A signed estimate is never changed.
    const signed = { ...res.draft, status: 'signed' as const };
    expect(undoAdd(signed, before, res.draft, res.applied)).toBe(signed);
  });
});

describe('the wall steppers', () => {
  it('say the wall area and the band length in words', () => {
    expect(wallAreaText(184, wallSetup({ heightFt: 8 }))).toBe('Wall area ≈ 184 ft × 8 ft = 1,472 sq ft');
    expect(wallAreaText(184, wallSetup({ heightFt: 9, stories: 2 }))).toBe('Wall area ≈ 184 ft × 18 ft (2 stories of 9 ft) = 3,312 sq ft');
    expect(wallAreaText(184, wallSetup(null))).toBeNull();
    expect(bandText(112, 1)).toBe('Band length = wall run × floors: 112 ft × 1 = 112 ft');
    expect(bandText(112, 2)).toBe('Band length = wall run × floors: 112 ft × 2 = 224 ft');
  });

  it('keep to the choices offered', () => {
    expect(wallSetup(undefined)).toEqual({ heightFt: null, stories: 1, rimFloors: 1 });
    expect(wallSetup({ heightFt: 9, stories: 2, rimFloors: 3 })).toEqual({ heightFt: 9, stories: 2, rimFloors: 3 });
    expect(wallSetup({ heightFt: -1, stories: 0, rimFloors: 2.5 })).toEqual({ heightFt: null, stories: 1, rimFloors: 1 });
    expect(wallSetup({ heightFt: 80, stories: 9 })).toEqual({ heightFt: null, stories: 1, rimFloors: 1 });
  });
});

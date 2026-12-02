import { describe, expect, it } from 'vitest';
import fixture from './__fixtures__/takeoff.json';
import crossGable from './__fixtures__/roof-takeoff/3-cross-gable.json';
import { measuredSqft, newMeasurement } from '@/lib/measure/measure';
import { areaSchema, newArea, newDraft, type AreaDraft, type EstimateDraft } from '@/lib/sync/draft';
import { appliedToast, applyBlocked, applyLookup, applyRefusal, areaParts, estimateLocked, lookupNumber, replacesSqft, SENT_BLOCKED, SENT_MESSAGE, SIGNED_BLOCKED, SIGNED_MESSAGE, sqftAfter, startEstimate, undoApply, type ApplyChoices } from './apply';
import { compactTakeoff, defaultFaces, LEFT_OUT_TOO_BIG, roofFigures, roofJob, takeoffSchema, type RoofPick, type RoofResult } from './lookup';
import { defaultRoles, roofStructures, startFaces, structureRoles, type StructureRole } from './structures';
import { roofSource, sourceDetail, type SourceInfo } from './sources';

const clone = <T>(v: T): T => structuredClone(v);
const elkton = (): RoofResult => compactTakeoff(takeoffSchema.parse(clone(fixture)));

/** Ids in order, valid UUIDs, so the drafts made here pass the draft schema. */
function ids() {
  let i = 0;
  return () => `00000000-0000-4000-8000-${String(++i).padStart(12, '0')}`;
}

/** An estimate for 12 Elkton Rd with an attic, a garage, a crawlspace, exterior walls and a rim joist. */
function estimate(): EstimateDraft {
  const uuid = ids();
  const d = newDraft(new Date('2026-11-30T15:00:00Z'), uuid);
  d.customer = { ...d.customer, firstName: 'Pat', lastName: 'Lee' };
  d.property = { ...d.property, street: '12 Elkton Rd', city: 'Elkton', state: 'MD', zip: '21921' };
  d.areas = (['attic', 'garage', 'crawlspace', 'walls', 'rim_joist'] as const).map((j) => newArea(j, uuid));
  d.areas[0] = { ...d.areas[0]!, prepNotes: 'Hatch in the hall closet.' };
  return d;
}
const area = (d: EstimateDraft, jobType: AreaDraft['jobType']) => d.areas.find((a) => a.jobType === jobType)!;

/** The made-up house with the starting choices: the garage (faces 3-4) out of the house until answered. */
function startChoices(overhangIn = 12): ApplyChoices {
  const r = elkton();
  const ss = roofStructures(r);
  const roles = { ...defaultRoles(r, ss), 'f3-4': 'garage' as const };
  return { overhangIn, house: startFaces(r, ss, roles, 'house'), garage: startFaces(r, ss, roles, 'garage') };
}
/** When Use was tapped, and what the sheet knew about the lookup (lib/roof/sources). */
const AT = new Date('2026-12-01T12:30:00.000Z');
function sourceInfo(r: RoofResult = elkton(), answers: Record<string, StructureRole> = { 'f3-4': 'garage' }): SourceInfo {
  const structures = roofStructures(r);
  return { lookupId: 'f3200000-0000-4000-8000-000000000001', confidence: 'check', confirmedBy: 'Eddie', structures, roles: structureRoles(r, structures, answers) };
}
const withSource = { source: sourceInfo(), now: AT };
/** Today's choices: the garage counted in the attic, every face off for a garage. */
const todayChoices = (overhangIn = 12): ApplyChoices => ({ overhangIn, house: defaultFaces(elkton(), 'house'), garage: defaultFaces(elkton(), 'garage') });

describe('applyLookup: one path for Use and Start an estimate here', () => {
  it("an attic takes the attic floor and keeps where it came from; its prep notes stay the estimator's own (P1-A)", () => {
    const d = estimate();
    const attic = area(d, 'attic');
    const res = applyLookup(d, elkton(), todayChoices(), [{ areaId: attic.id }], withSource);
    expect(res.refused).toBeNull();
    expect(res.message).toBe('Square feet set to 1,970 (attic floor) from the satellite lookup.');
    expect(res.applied).toEqual([{ areaId: attic.id, what: 'attic floor', sqft: 1970, wallRunFt: null, created: false, text: res.message }]);
    const after = area(res.draft, 'attic');
    expect(after.sqft).toBe(1970);
    // Was a machine line under "From satellite lookup:" in the prep notes.
    expect(after.prepNotes).toBe('Hatch in the hall closet.');
    const source = res.draft.roofSources[attic.id]!;
    expect(source).toMatchObject({ lookupId: 'f3200000-0000-4000-8000-000000000001', pick: 'floor', value: 1970, overhangIn: 12, excluded: [5], imagery: { year: 2023, month: 6 }, confidence: 'check', confirmedBy: 'Eddie', at: AT.toISOString() });
    expect(source.structures.find((x) => x.id === 'f3-4')).toEqual({ id: 'f3-4', name: 'Lower roof', faces: [3, 4], role: 'garage' });
    expect(sourceDetail(source, 'attic')).toBe('Attic floor 1,970 sq ft, 12" eaves off, face 5 left out. House checked by Eddie.');
    // Nothing else moved.
    expect(res.draft.areas.filter((a) => a.id !== attic.id)).toEqual(d.areas.filter((a) => a.id !== attic.id));
    expect(Object.keys(res.draft.roofSources)).toEqual([attic.id]);
    expect(areaSchema.safeParse(after).success).toBe(true);
    // A caller that says nothing about the lookup puts the number in with no source.
    expect(applyLookup(d, elkton(), todayChoices(), [{ areaId: attic.id }]).draft.roofSources).toEqual({});
  });

  it('the roof deck when the attic is spray foam under the roof; a commercial area chooses the same way', () => {
    const d = estimate();
    const attic = area(d, 'attic');
    const res = applyLookup(d, elkton(), todayChoices(), [{ areaId: attic.id, pick: 'deck' }]);
    expect(area(res.draft, 'attic').sqft).toBe(2170);
    expect(res.message).toBe('Square feet set to 2,170 (roof deck) from the satellite lookup.');
    const withCommercial = { ...d, areas: [...d.areas, newArea('commercial', ids())] };
    const c = applyLookup(withCommercial, elkton(), todayChoices(), [{ areaId: withCommercial.areas.at(-1)!.id, pick: 'deck' }]);
    expect(c.applied[0]).toMatchObject({ what: 'roof deck', sqft: 2170 });
  });

  it('with the garage answered: the attic leaves it out (1,370 / 1,530 at 18") and the garage takes its ceiling (490)', () => {
    const d = estimate();
    const choices = startChoices(18);
    const res = applyLookup(d, elkton(), choices, [{ areaId: area(d, 'attic').id }, { areaId: area(d, 'garage').id }], withSource);
    expect(res.applied.map((a) => [a.what, a.sqft])).toEqual([
      ['attic floor', 1370],
      ['garage ceiling', 490],
    ]);
    expect(area(res.draft, 'attic').sqft).toBe(1370);
    expect(area(res.draft, 'garage').sqft).toBe(490);
    expect(sourceDetail(res.draft.roofSources[area(d, 'garage').id]!, 'garage')).toBe('Garage ceiling 490 sq ft, 18" eaves off, from faces 3 and 4. House checked by Eddie.');
    expect(area(res.draft, 'garage').prepNotes).toBeNull();
    expect(res.message).toBe('Attic: square feet set to 1,370 (attic floor) from the satellite lookup. Garage: square feet set to 490 (garage ceiling) from the satellite lookup.');
    expect(applyLookup(d, elkton(), choices, [{ areaId: area(d, 'attic').id, pick: 'deck' }]).applied[0]!.sqft).toBe(1530);
  });

  it('a crawlspace takes the floor of the house', () => {
    const d = estimate();
    const res = applyLookup(d, elkton(), todayChoices(), [{ areaId: area(d, 'crawlspace').id }]);
    expect(res.applied[0]).toMatchObject({ what: 'crawlspace floor', sqft: 1970 });
  });

  it('exterior walls take the wall run in their measurement; with a wall height the square feet follow', () => {
    const d = estimate();
    const walls = area(d, 'walls');
    const res = applyLookup(d, elkton(), todayChoices(), [{ areaId: walls.id }], withSource);
    // Roof Takeoff's 56.16 m wall run at 12": 184 ft.
    expect(res.message).toBe('Wall run set to 184 ft. Add the wall height in Measure to get the square feet.');
    expect(res.draft.measurements[walls.id]).toEqual({ ...newMeasurement('walls'), mode: 'walls', perimeter: '184' });
    expect(area(res.draft, 'walls').sqft).toBe(0);
    expect(area(res.draft, 'walls').prepNotes).toBeNull();
    expect(res.draft.roofSources[walls.id]).toMatchObject({ pick: 'wall_run', value: 184, rough: false });
    expect(sourceDetail(res.draft.roofSources[walls.id]!, 'walls')).toMatch(/^Wall run 184 ft, 12" eaves off, face 5 left out\. /);
    // A measurement with its height already in: the wall area is worked out.
    const measured = { ...d, measurements: { [walls.id]: { ...newMeasurement('walls'), wallHeight: '8' } } };
    const m = applyLookup(measured, elkton(), todayChoices(), [{ areaId: walls.id }]);
    expect(m.message).toBe('Wall run set to 184 ft: 1,472 sq ft of wall.');
    expect(area(m.draft, 'walls').sqft).toBe(measuredSqft(m.draft.measurements[walls.id]!));
    expect(area(m.draft, 'walls').sqft).toBe(1472);
  });

  it('a rim joist takes the band length (wall run × floors) in its measurement, at 1 ft high: its square feet follow (P1-D)', () => {
    const d = estimate();
    const rim = area(d, 'rim_joist');
    const res = applyLookup(d, elkton(), startChoices(12), [{ areaId: rim.id }], withSource);
    // The garage and porch walls are out with the house's faces: 112 ft of band, 112 sq ft at 1 ft.
    expect(res.message).toBe('Band length set to 112 ft (1 ft high): 112 sq ft of rim joist.');
    expect(res.applied[0]).toMatchObject({ what: 'band length', sqft: 112, wallRunFt: 112, created: false });
    expect(res.draft.measurements[rim.id]).toEqual({ ...newMeasurement('rim_joist'), mode: 'walls', perimeter: '112', wallHeight: '1' });
    expect(area(res.draft, 'rim_joist').sqft).toBe(112);
    expect(res.draft.roofSources[rim.id]).toMatchObject({ pick: 'band', value: 112, heightFt: 1, floors: 1 });
    // Two floors: the band twice round.
    const two = applyLookup(d, elkton(), { ...startChoices(12), wallSetup: { rimFloors: 2 } }, [{ areaId: rim.id }]);
    expect([area(two.draft, 'rim_joist').sqft, two.draft.measurements[rim.id]!.perimeter]).toEqual([224, '224']);
    // The wall run's own faces when given (the garage's walls counted): 184 ft.
    const allWalls = applyLookup(d, elkton(), { ...startChoices(12), wallFaces: { excluded: [5], unmatchedOut: false } }, [{ areaId: rim.id }]);
    expect(area(allWalls.draft, 'rim_joist').sqft).toBe(184);
    expect(appliedToast(res.applied[0]!)).toBe('Square feet 112 from satellite');
    const noOutline = { ...elkton(), perimeterM: 0, perimeterSource: 'none' };
    expect(applyLookup(d, noOutline, startChoices(12), [{ areaId: rim.id }]).message).toBe("No outline was found, so there's no band length. Measure the rim joist on site.");
  });

  it('walls with a height (and stories) take the wall area: run × height × stories, through Measure (P1-D)', () => {
    const d = estimate();
    const walls = area(d, 'walls');
    const res = applyLookup(d, elkton(), { ...todayChoices(), wallSetup: { heightFt: 8, stories: 1 } }, [{ areaId: walls.id }], withSource);
    expect(res.message).toBe('Wall run set to 184 ft: 1,472 sq ft of wall.');
    expect(res.draft.measurements[walls.id]).toEqual({ ...newMeasurement('walls'), mode: 'walls', perimeter: '184', wallHeight: '8' });
    expect(area(res.draft, 'walls').sqft).toBe(1472);
    expect(appliedToast(res.applied[0]!)).toBe('Square feet 1,472 from satellite');
    const two = applyLookup(d, elkton(), { ...todayChoices(), wallSetup: { heightFt: 9, stories: 2 } }, [{ areaId: walls.id }]);
    expect([area(two.draft, 'walls').sqft, two.draft.measurements[walls.id]!.wallHeight]).toEqual([184 * 18, '18']);
    // The cutouts already in Measure (windows) stay, and the square feet are the measurement's.
    const window = { id: 'w1', label: 'Window', shape: { kind: 'rect' as const, dims: { A: '3', B: '4' } }, qty: '10' };
    const withWindows = { ...d, measurements: { [walls.id]: { ...newMeasurement('walls'), cutouts: [window] } } };
    const cut = applyLookup(withWindows, elkton(), { ...todayChoices(), wallSetup: { heightFt: 8 } }, [{ areaId: walls.id }]);
    expect(area(cut.draft, 'walls').sqft).toBe(1472 - 120);
    const got = lookupNumber(elkton(), { ...todayChoices(), wallSetup: { heightFt: 8 } }, 'walls', 'floor');
    expect(got.ok && 'wallRunFt' in got ? [got.wallRunFt, got.heightFt] : null).toEqual([184, 8]);
    expect(got.ok ? sqftAfter(got, area(withWindows, 'walls'), withWindows.measurements[walls.id]) : null).toBe(1352);
  });

  it('asks before replacing: the square feet an area would lose (null when it has none, or keeps them)', () => {
    const d = estimate();
    const attic = { ...area(d, 'attic'), sqft: 1200 };
    const got = lookupNumber(elkton(), todayChoices(), 'attic', 'floor');
    expect(got.ok ? replacesSqft(got, attic, undefined) : 'no').toBe(1200);
    expect(got.ok ? replacesSqft(got, { ...attic, sqft: 1970 }, undefined) : 'no').toBeNull();
    expect(got.ok ? replacesSqft(got, { ...attic, sqft: 0 }, undefined) : 'no').toBeNull();
    // A wall run with no height keeps a size typed by hand: nothing is replaced.
    const run = lookupNumber(elkton(), todayChoices(), 'walls', 'floor');
    expect(run.ok ? replacesSqft(run, { ...area(d, 'walls'), sqft: 900 }, undefined) : 'no').toBeNull();
    const eight = lookupNumber(elkton(), { ...todayChoices(), wallSetup: { heightFt: 8 } }, 'walls', 'floor');
    expect(eight.ok ? replacesSqft(eight, { ...area(d, 'walls'), sqft: 900 }, undefined) : 'no').toBe(900);
  });

  it('Start an estimate here: makes a filled Attic area, plus a Garage when a structure is marked Garage', () => {
    const d = estimate();
    const bare = { ...d, areas: [] };
    const res = applyLookup(bare, elkton(), startChoices(12), [{ create: 'attic' }, { create: 'garage' }], { uuid: ids() });
    expect(res.draft.areas.map((a) => [a.name, a.jobType, a.sqft])).toEqual([
      ['Attic', 'attic', 1450],
      ['Garage', 'garage', 520],
    ]);
    expect(res.applied.map((a) => a.created)).toEqual([true, true]);
    expect(res.draft.areas.every((a) => areaSchema.safeParse(a).success)).toBe(true);
    // An area the lookup can't fill is not made (a garage with no garage marked on the roof).
    const noGarage = applyLookup(bare, elkton(), { ...startChoices(12), garage: null }, [{ create: 'garage' }]);
    expect(noGarage.draft).toBe(bare);
    expect(noGarage.skipped).toEqual([{ areaId: null, reason: 'Mark the garage on the roof first.' }]);
    // A name of its own.
    const named = applyLookup(bare, elkton(), startChoices(12), [{ create: 'attic', name: 'Main attic' }]);
    expect(named.draft.areas[0]!.name).toBe('Main attic');
  });

  it("Use again replaces the area's source; the prep notes are never touched (P1-A, was a line merged into them)", () => {
    const d = estimate();
    const attic = area(d, 'attic');
    const res = applyLookup(d, elkton(), todayChoices(), [{ areaId: attic.id }], withSource);
    expect(res.draft.roofSources[attic.id]).toMatchObject({ pick: 'floor', value: 1970, overhangIn: 12 });
    const again = applyLookup(res.draft, elkton(), todayChoices(18), [{ areaId: attic.id, pick: 'deck' }], { ...withSource, now: new Date('2026-12-01T13:00:00.000Z') });
    expect(again.draft.roofSources[attic.id]).toMatchObject({ pick: 'deck', overhangIn: 18, at: '2026-12-01T13:00:00.000Z' });
    expect(sourceDetail(again.draft.roofSources[attic.id]!, 'attic')).toMatch(/^Roof deck [\d,]+ sq ft, 18" eaves off, face 5 left out\. House checked by Eddie\.$/);
    expect(area(again.draft, 'attic').prepNotes).toBe('Hatch in the hall closet.');
    // A copy saved before P1-A (no sources at all) takes one too.
    const old: Partial<EstimateDraft> = { ...d };
    delete old.roofSources;
    const fromOld = applyLookup(old as EstimateDraft, elkton(), todayChoices(), [{ areaId: attic.id }], withSource);
    expect(Object.keys(fromOld.draft.roofSources)).toEqual([attic.id]);
  });

  it('skips what it can\'t fill, and says why; with nothing filled the draft comes back as it was', () => {
    const d = estimate();
    const r = elkton();
    const allOff = { excluded: r.segments.map((s) => s.n), unmatchedOut: true };
    const res = applyLookup(d, r, { overhangIn: 12, house: allOff, garage: allOff }, [
      { areaId: area(d, 'attic').id, pick: 'deck' },
      { areaId: area(d, 'garage').id },
      { areaId: area(d, 'rim_joist').id },
      { areaId: 'not-an-area' },
    ]);
    expect(res.draft).toBe(d);
    expect(res.applied).toEqual([]);
    expect(res.skipped).toEqual([
      { areaId: area(d, 'attic').id, reason: 'Turn on at least one roof face for the roof deck.' },
      { areaId: area(d, 'garage').id, reason: "Turn on the garage's roof faces." },
      // P1-D: a rim joist has a number now (the band length), but not with every wall left out.
      { areaId: area(d, 'rim_joist').id, reason: 'Nothing to use: turn on some roof faces.' },
      { areaId: 'not-an-area', reason: 'That area is no longer in the estimate.' },
    ]);
    expect(res.message).toBe('Turn on at least one roof face for the roof deck.');
    expect(applyLookup(d, r, { overhangIn: 12, house: allOff }, [{ areaId: area(d, 'attic').id }]).message).toBe('Nothing to use: turn on some roof faces.');
    expect(applyLookup(d, r, { overhangIn: 12, house: allOff, garage: null }, [{ areaId: area(d, 'garage').id }]).message).toBe('Mark the garage on the roof first.');
    const noOutline = { ...r, perimeterM: 0, perimeterSource: 'none' };
    expect(applyLookup(d, noOutline, todayChoices(), [{ areaId: area(d, 'walls').id }]).message).toBe("No outline was found, so there's no wall run. Measure the walls on site.");
    const huge = { ...r, footprintM2: r.footprintM2 * 1000, segments: r.segments.map((s) => ({ ...s, groundM2: s.groundM2 * 1000, areaM2: s.areaM2 * 1000 })) };
    expect(applyLookup(d, huge, todayChoices(), [{ areaId: area(d, 'attic').id }]).message).toBe('Too big for one area. Measure it by hand.');
    // One filled, one skipped: the one filled is said (today's garage has every face off).
    const mixed = applyLookup(d, r, todayChoices(), [{ areaId: area(d, 'attic').id }, { areaId: area(d, 'garage').id }]);
    expect([mixed.applied.length, mixed.skipped.length, mixed.message]).toEqual([1, 1, 'Square feet set to 1,970 (attic floor) from the satellite lookup.']);
  });

  it('never makes more areas than an estimate holds', () => {
    const d = estimate();
    const full = { ...d, areas: Array.from({ length: 30 }, () => newArea('attic', ids())).map((a, i) => ({ ...a, id: `00000000-0000-4000-8000-${String(100 + i).padStart(12, '0')}` })) };
    const res = applyLookup(full, elkton(), todayChoices(), [{ create: 'attic' }]);
    expect(res.draft).toBe(full);
    expect(res.skipped).toEqual([{ areaId: null, reason: 'This estimate has the most areas it can hold.' }]);
  });
});

describe('a sent, signed or locked estimate is never changed', () => {
  const targets = (d: EstimateDraft) => [{ areaId: area(d, 'attic').id }, { areaId: area(d, 'walls').id }, { create: 'garage' as const }];

  for (const status of ['sent', 'viewed', 'signed'] as const) {
    it(`status ${status}: the very same draft comes back, untouched`, () => {
      const d = { ...estimate(), status, lastQuote: { quoteId: '00000000-0000-4000-8000-0000000000ff', version: 2, sentAt: '2026-11-30T16:00:00.000Z', quoteNumber: 'Q-1042' } };
      const before = clone(d);
      const res = applyLookup(d, elkton(), todayChoices(), targets(d));
      expect(res.draft).toBe(d);
      expect(d).toEqual(before);
      expect(res.applied).toEqual([]);
      expect(res.refused).toBe(status === 'signed' ? SIGNED_MESSAGE : SENT_MESSAGE);
      expect(res.message).toBe(res.refused);
    });
  }

  it('locked on this phone (signed on the server, not yet pulled) is refused too', () => {
    const d = estimate();
    const before = clone(d);
    const res = applyLookup(d, elkton(), todayChoices(), targets(d), { syncState: 'locked' });
    expect(res.draft).toBe(d);
    expect(d).toEqual(before);
    expect(res.refused).toBe(SIGNED_MESSAGE);
  });

  it('the lock check is the estimate editor\'s: locked or signed; a sent quote also refuses; a new revision may change', () => {
    expect(estimateLocked({ status: 'signed' })).toBe(true);
    expect(estimateLocked({ status: 'draft' }, 'locked')).toBe(true);
    expect(estimateLocked({ status: 'sent' }, 'synced')).toBe(false);
    for (const status of ['draft', 'ready'] as const) expect(applyRefusal({ status }, 'pending')).toBeNull();
    expect(applyRefusal({ status: 'sent' })).toBe(SENT_MESSAGE);
    expect(applyRefusal({ status: 'viewed' }, 'synced')).toBe(SENT_MESSAGE);
    // A quote that went out and then expired or was lost is out too, as lib/offline/syncCore treats it
    // (an edit starts a new revision): Use refuses it the same way (was: changed silently).
    expect(applyRefusal({ status: 'expired' }, 'synced')).toBe(SENT_MESSAGE);
    expect(applyRefusal({ status: 'lost' }, 'pending')).toBe(SENT_MESSAGE);
    expect(applyRefusal({ status: 'ready' }, 'locked')).toBe(SIGNED_MESSAGE);
  });

  // Open issue (apply stage): the sheet's dock showed the after-the-fact message ("…so nothing was
  // changed") before anything was tried. Before Use it says why Use waits and what to do.
  it('before Use, the dock says why it waits in words that do not claim something was tried', () => {
    expect(applyBlocked({ status: 'draft' }, 'pending')).toBeNull();
    expect(applyBlocked({ status: 'signed' })).toBe(SIGNED_BLOCKED);
    expect(applyBlocked({ status: 'ready' }, 'locked')).toBe(SIGNED_BLOCKED);
    for (const status of ['sent', 'viewed', 'expired', 'lost'] as const) expect(applyBlocked({ status }, 'synced')).toBe(SENT_BLOCKED);
    expect(SIGNED_BLOCKED).toBe('This estimate is signed, so it is read-only.');
    expect(SENT_BLOCKED).toBe('This quote was sent. Edit the area by hand first to start a new version.');
    for (const m of [SIGNED_BLOCKED, SENT_BLOCKED]) expect(m).not.toMatch(/nothing was changed/i);
  });

  it('a revision of a sent quote takes the numbers, and its prices, pricing snapshot and quote are untouched', () => {
    const d: EstimateDraft = {
      ...estimate(),
      status: 'draft',
      rowVersion: 7,
      bundleHash: 'bundle-2026-11-01',
      selectedTier: 'better',
      overrides: { better: { price: 4200, reason: 'Matched last year' } },
      lineOverrides: { 'attic:blown': { qty: 30, reason: 'Bags on hand', tier: 'better' } },
      notes: 'Price good for 30 days.',
      crewNotes: 'Dog in the yard.',
      lastQuote: { quoteId: '00000000-0000-4000-8000-0000000000ff', version: 2, sentAt: '2026-11-30T16:00:00.000Z', quoteNumber: 'Q-1042' },
    };
    const before = clone(d);
    const res = applyLookup(d, elkton(), startChoices(12), targets(d));
    expect(res.applied.length).toBe(3);
    expect(d).toEqual(before);
    for (const k of ['id', 'status', 'createdAt', 'updatedAt', 'customer', 'property', 'rowVersion', 'bundleHash', 'selectedTier', 'overrides', 'lineOverrides', 'deviationAcks', 'photoReads', 'notes', 'crewNotes', 'lastQuote', 'crewId', 'driveMinutesOneWay'] as const) {
      expect(res.draft[k], k).toEqual(before[k]);
    }
  });
});

const crossHouse = (): RoofResult => compactTakeoff(takeoffSchema.parse(clone(crossGable)));

/** The Roof lookup page's choices for a house, with the lower roofs answered `answers`. */
function pageChoices(r: RoofResult, answers: Record<string, StructureRole> = {}, overhangIn = 12) {
  const structures = roofStructures(r);
  const roles = structureRoles(r, structures, answers);
  const choices: ApplyChoices = { overhangIn, house: startFaces(r, structures, roles, 'house'), garage: startFaces(r, structures, roles, 'garage') };
  return { choices, parts: { structures, roles } };
}
/** A new estimate as Start makes it: the address, no areas. */
function blank(street: string): EstimateDraft {
  const uuid = ids();
  const d = { ...newDraft(new Date('2026-12-01T13:00:00Z'), uuid), areas: [] };
  d.property = { ...d.property, street, city: 'Newark', state: 'DE', zip: '19711' };
  return d;
}
const ten = (n: number) => Math.round(n / 10) * 10;

describe('the area sheet shows the number Use puts in (one path)', () => {
  it('for every kind of area, choice of number and overhang, the button and the area agree', () => {
    let checked = 0;
    for (const r of [elkton(), crossHouse()]) {
      for (const overhangIn of [0, 12, 18]) {
        const { choices } = pageChoices(r, { 'f3-4': 'garage' }, overhangIn);
        const d = estimate();
        for (const a of d.areas) {
          const job = roofJob(a.jobType);
          if (!job) continue;
          for (const pick of ['floor', 'deck'] as RoofPick[]) {
            const shown = lookupNumber(r, choices, job, pick);
            const res = applyLookup(d, r, choices, [{ areaId: a.id, pick }], { source: sourceInfo(r), now: AT });
            checked++;
            if (!shown.ok) {
              expect(res.applied, `${a.jobType} ${pick} ${overhangIn}`).toEqual([]);
              expect(res.message).toBe(shown.reason);
              continue;
            }
            const done = res.applied[0]!;
            if ('wallRunFt' in shown) expect(done.wallRunFt).toBe(shown.wallRunFt);
            else expect(done.sqft, `${a.jobType} ${pick} ${overhangIn}`).toBe(shown.sqft);
            // And the source is the one the sheet would keep; the prep notes are not touched.
            expect(res.draft.roofSources[a.id]).toEqual(roofSource(r, shown.source, sourceInfo(r), AT));
            expect(res.draft.areas.find((x) => x.id === a.id)!.prepNotes).toBe(a.prepNotes);
          }
        }
      }
    }
    // Five kinds of area (the rim joist too, P1-D), two picks, three overhangs, two houses.
    expect(checked).toBe(60);
  });

  it('the number is the one on screen: the attic floor or roof deck of the faces turned on, to ten', () => {
    const r = elkton();
    const c = todayChoices();
    const f = roofFigures(r, { overhangIn: 12, ...c.house });
    expect(lookupNumber(r, c, 'attic', 'floor')).toMatchObject({ ok: true, sqft: ten(f.floorSqft), what: 'attic floor' });
    expect(lookupNumber(r, c, 'attic', 'deck')).toMatchObject({ ok: true, sqft: ten(f.deckSqft!), what: 'roof deck' });
    expect(lookupNumber(r, c, 'walls', 'floor')).toMatchObject({ ok: true, wallRunFt: 184, what: 'wall run' });
  });

  it('with the rakes overhanging less than the eaves (P1-F), Use puts in the number on screen too', () => {
    const r = compactTakeoff(takeoffSchema.parse(clone(crossGable)));
    const house = defaultFaces(r, 'house');
    const c: ApplyChoices = { overhangIn: 12, rakeIn: 0, house, garage: null };
    const f = roofFigures(r, { overhangIn: 12, rakeIn: 0, ...house });
    expect(ten(f.floorSqft)).toBe(1680);
    expect(lookupNumber(r, c, 'attic', 'floor')).toMatchObject({ ok: true, sqft: 1680 });
    expect(lookupNumber(r, c, 'attic', 'deck')).toMatchObject({ ok: true, sqft: ten(f.deckSqft!) });
    expect(lookupNumber(r, c, 'walls', 'floor')).toMatchObject({ ok: true, wallRunFt: Math.round(f.wallRunFt!) });
    // The same overhang all round: today's numbers.
    expect(lookupNumber(r, { ...c, rakeIn: null }, 'attic', 'floor')).toMatchObject({ ok: true, sqft: 1610 });
  });

  it("the area's source says the rakes' own overhang when it changed the number, and not otherwise", () => {
    const r = crossHouse();
    const house = defaultFaces(r, 'house');
    const said = (c: ApplyChoices, job: 'attic' | 'walls' = 'attic', on: RoofResult = r) => {
      const got = lookupNumber(on, c, job, 'floor');
      return got.ok ? sourceDetail(roofSource(on, got.source, { ...sourceInfo(on), confirmedBy: null }, new Date('2026-12-01T12:00:00Z')), job) : null;
    };
    expect(said({ overhangIn: 12, rakeIn: 0, house, garage: null })).toBe('Attic floor 1,680 sq ft, 12" eaves off, no rakes taken off, face 5 left out.');
    expect(said({ overhangIn: 12, rakeIn: 6, house, garage: null }, 'walls')).toMatch(/^Wall run 173 ft, 12" eaves off, 6" rakes off, face 5 left out\.$/);
    expect(said({ overhangIn: 0, rakeIn: 6, house, garage: null })).toMatch(/, no eaves taken off, 6" rakes off, /);
    // The same as the eaves (or not set), and a roof with no rakes: as before.
    for (const rakeIn of [null, 12, undefined]) expect(said({ overhangIn: 12, rakeIn, house, garage: null })).not.toContain('rakes');
    const elk = elkton();
    expect(said({ overhangIn: 12, rakeIn: 0, house: defaultFaces(elk, 'house'), garage: null }, 'attic', elk)).not.toContain('rakes');
  });
});

describe('the area after Use: a toast with Undo', () => {
  it('the toast says what was put in', () => {
    expect(appliedToast({ sqft: 1970, wallRunFt: null })).toBe('Square feet 1,970 from satellite');
    expect(appliedToast({ sqft: null, wallRunFt: 184 })).toBe('Wall run 184 ft from satellite');
  });

  it("Undo puts the square feet and the area's source back as they were", () => {
    const d = estimate();
    const attic = area(d, 'attic');
    const withSize = { ...d, areas: d.areas.map((a) => (a.id === attic.id ? { ...a, sqft: 1200 } : a)) };
    const before = areaParts(withSize, attic.id)!;
    const res = applyLookup(withSize, elkton(), todayChoices(), [{ areaId: attic.id }], withSource);
    const after = areaParts(res.draft, attic.id)!;
    expect([after.sqft, after.roofSource?.value]).toEqual([1970, 1970]);
    const undone = undoApply(res.draft, before, after);
    expect(undone.areas).toEqual(withSize.areas);
    expect(undone.measurements).toEqual(withSize.measurements);
    expect(undone.roofSources).toEqual({});
    // A second Use undone: the first one's source comes back.
    const second = applyLookup(res.draft, elkton(), todayChoices(18), [{ areaId: attic.id, pick: 'deck' }], withSource);
    const back = undoApply(second.draft, areaParts(res.draft, attic.id)!, areaParts(second.draft, attic.id)!);
    expect(back.roofSources).toEqual(res.draft.roofSources);
    expect(area(back, 'attic').sqft).toBe(1970);
  });

  it('a wall run comes out of the measurement again (the measurement goes when the lookup made it)', () => {
    const d = estimate();
    const walls = area(d, 'walls');
    const before = areaParts(d, walls.id)!;
    const res = applyLookup(d, elkton(), todayChoices(), [{ areaId: walls.id }]);
    const after = areaParts(res.draft, walls.id)!;
    expect(after.measurement?.perimeter).toBe('184');
    const undone = undoApply(res.draft, before, after);
    expect(undone.measurements[walls.id]).toBeUndefined();
    expect(undone.areas).toEqual(d.areas);
    // One measured before: its own wall run and height come back, and so do its square feet.
    const measured = { ...d, measurements: { [walls.id]: { ...newMeasurement('walls'), mode: 'walls' as const, perimeter: '150', wallHeight: '8' } } };
    const m = applyLookup(measured, elkton(), todayChoices(), [{ areaId: walls.id }]);
    expect(area(m.draft, 'walls').sqft).toBe(1472);
    const back = undoApply(m.draft, areaParts(measured, walls.id)!, areaParts(m.draft, walls.id)!);
    expect(back.measurements[walls.id]).toEqual(measured.measurements[walls.id]);
    expect(back.areas).toEqual(measured.areas);
  });

  it("keeps what the estimator changed since (Undo takes back only the lookup's own change)", () => {
    const d = estimate();
    const attic = area(d, 'attic');
    const before = areaParts(d, attic.id)!;
    const res = applyLookup(d, elkton(), todayChoices(), [{ areaId: attic.id }], withSource);
    const after = areaParts(res.draft, attic.id)!;
    const typed = { ...res.draft, areas: res.draft.areas.map((a) => (a.id === attic.id ? { ...a, sqft: 2000 } : a)) };
    const undone = undoApply(typed, before, after);
    expect(area(undone, 'attic').sqft).toBe(2000);
    expect(area(undone, 'attic').prepNotes).toBe('Hatch in the hall closet.');
    // The lookup's own source goes (the 2,000 typed is not from it).
    expect(undone.roofSources).toEqual({});
  });

  it('never changes a signed or locked estimate, and an area that is gone is left alone', () => {
    const d = estimate();
    const attic = area(d, 'attic');
    const before = areaParts(d, attic.id)!;
    const res = applyLookup(d, elkton(), todayChoices(), [{ areaId: attic.id }]);
    const after = areaParts(res.draft, attic.id)!;
    const signed = { ...res.draft, status: 'signed' as const };
    expect(undoApply(signed, before, after)).toBe(signed);
    expect(undoApply(res.draft, before, after, { syncState: 'locked' })).toBe(res.draft);
    expect(undoApply(res.draft, before, after, { stored: { status: 'signed' } })).toBe(res.draft);
    const gone = { ...res.draft, areas: res.draft.areas.filter((a) => a.id !== attic.id) };
    expect(undoApply(gone, before, after)).toBe(gone);
  });
});

describe('the stored copy decides (the editor can lag a save)', () => {
  it('a sent quote edited by hand is stored as a new draft: the lookup applies', () => {
    const d = { ...estimate(), status: 'sent' as const };
    const res = applyLookup(d, elkton(), todayChoices(), [{ areaId: area(d, 'attic').id }], { stored: { status: 'draft' }, syncState: 'pending' });
    expect(res.refused).toBeNull();
    expect(area(res.draft, 'attic').sqft).toBe(1970);
  });

  it('stored as sent or signed: refused, the very same draft back (sources too), even when the form still says draft', () => {
    const d = estimate();
    const before = clone(d);
    for (const status of ['sent', 'viewed', 'signed'] as const) {
      const res = applyLookup(d, elkton(), todayChoices(), [{ areaId: area(d, 'attic').id }], { stored: { status }, syncState: 'synced', ...withSource });
      expect(res.draft).toBe(d);
      expect(res.refused).toBe(status === 'signed' ? SIGNED_MESSAGE : SENT_MESSAGE);
    }
    expect(d).toEqual(before);
  });
});

describe('Start an estimate here: the new estimate has its areas filled (P0-D)', () => {
  it('3 Cross Gable Ct: an Attic area of 1,610 sq ft, Ready, and the note says so', () => {
    const r = crossHouse();
    const { choices, parts } = pageChoices(r);
    const d = blank('3 Cross Gable Ct');
    const before = clone(d);
    const res = startEstimate(d, r, choices, parts, { uuid: ids(), source: sourceInfo(r, {}), now: AT });
    expect(res.draft.areas.map((a) => [a.name, a.jobType, a.sqft])).toEqual([['Attic', 'attic', 1610]]);
    expect(res.open).toBe(res.draft.areas[0]!.id);
    expect(res.note).toBe('A new estimate for 3 Cross Gable Ct with an Attic area of 1,610 sq ft.');
    // Ready: the area passes the estimate's checks.
    expect(areaSchema.safeParse(res.draft.areas[0]).success).toBe(true);
    // Where it came from is kept with the area (P1-A); the prep notes start empty.
    expect(res.draft.areas[0]!.prepNotes).toBeNull();
    expect(sourceDetail(res.draft.roofSources[res.open]!, 'attic')).toBe('Attic floor 1,610 sq ft, 12" eaves off, face 5 left out. House checked by Eddie.');
    // The rest of the estimate is as given, and the draft given is not changed.
    expect(res.draft.property).toEqual(d.property);
    expect(d).toEqual(before);
  });

  it('12 Elkton Rd, the lower roof answered Living space: the Attic counts it (1,970), no Garage', () => {
    const r = elkton();
    const { choices, parts } = pageChoices(r, { 'f3-4': 'living' });
    const res = startEstimate(blank('12 Elkton Rd'), r, choices, parts, { uuid: ids() });
    expect(res.draft.areas.map((a) => [a.jobType, a.sqft])).toEqual([['attic', 1970]]);
    expect(res.note).toBe('A new estimate for 12 Elkton Rd with an Attic area of 1,970 sq ft.');
  });

  it('answered Garage: an Attic without it (1,450) and a Garage area with its ceiling (520)', () => {
    const r = elkton();
    const { choices, parts } = pageChoices(r, { 'f3-4': 'garage' });
    const res = startEstimate(blank('12 Elkton Rd'), r, choices, parts, { uuid: ids() });
    expect(res.draft.areas.map((a) => [a.name, a.jobType, a.sqft])).toEqual([
      ['Attic', 'attic', 1450],
      ['Garage', 'garage', 520],
    ]);
    expect(res.open).toBe(res.draft.areas[0]!.id);
    expect(res.note).toBe('A new estimate for 12 Elkton Rd with an Attic area of 1,450 sq ft and a Garage area of 520 sq ft.');
    expect(res.draft.areas.every((a) => areaSchema.safeParse(a).success)).toBe(true);
    // Answered Leave out: the Attic only, without it.
    const out = pageChoices(r, { 'f3-4': 'out' });
    expect(startEstimate(blank('12 Elkton Rd'), r, out.choices, out.parts, { uuid: ids() }).note).toBe('A new estimate for 12 Elkton Rd with an Attic area of 1,450 sq ft.');
  });

  it('with no attic floor to put in, the Attic is still made, to measure, and the note says so', () => {
    const r = elkton();
    const { choices, parts } = pageChoices(r, { 'f3-4': 'garage' });
    const allOff = { excluded: r.segments.map((s) => s.n), unmatchedOut: true };
    const res = startEstimate(blank('12 Elkton Rd'), r, { overhangIn: 12, house: allOff, garage: allOff }, parts, { uuid: ids() });
    expect(res.draft.areas.map((a) => [a.name, a.jobType, a.sqft, a.prepNotes])).toEqual([['Attic', 'attic', 0, null]]);
    expect(res.open).toBe(res.draft.areas[0]!.id);
    expect(res.note).toBe('A new estimate for 12 Elkton Rd with an Attic area to measure.');
    // The garage filled and the attic not: the empty Attic still comes first.
    const garageOnly = startEstimate(blank('12 Elkton Rd'), r, { ...choices, house: allOff }, parts, { uuid: ids() });
    expect(garageOnly.draft.areas.map((a) => [a.jobType, a.sqft])).toEqual([
      ['attic', 0],
      ['garage', 520],
    ]);
    expect(garageOnly.open).toBe(garageOnly.draft.areas[0]!.id);
    expect(garageOnly.note).toBe('A new estimate for 12 Elkton Rd with an Attic area to measure and a Garage area of 520 sq ft.');
  });

  // Open issue 5 (wave 1): parts left out adding up to more than the whole roof gave a bare 0.
  it('refuses a number when the parts left out add up to more than the whole roof (Use and Start wait, never a 0)', () => {
    const r = elkton();
    const many: RoofResult = { ...r, segments: Array.from({ length: 24 }, (_, i) => ({ ...r.segments[i % 5]!, n: i + 1 })) };
    const out = many.segments.filter((s) => s.lower || s.lowSlope).map((s) => s.n);
    const c: ApplyChoices = { overhangIn: 12, house: { excluded: out, unmatchedOut: false }, garage: { excluded: out, unmatchedOut: false } };
    for (const job of ['attic', 'crawlspace', 'garage'] as const) {
      for (const pick of ['floor', 'deck'] as const) expect(lookupNumber(many, c, job, pick), `${job} ${pick}`).toEqual({ ok: false, reason: LEFT_OUT_TOO_BIG });
    }
    const res = startEstimate(blank('24 Test Ln'), many, c, { structures: [], roles: {} }, { uuid: ids() });
    expect(res.draft.areas.map((a) => [a.jobType, a.sqft])).toEqual([['attic', 0]]);
    expect(res.note).toBe('A new estimate for 24 Test Ln with an Attic area to measure.');
  });

  it("the Attic takes the dock's attic floor, whatever the overhang and the house", () => {
    for (const r of [elkton(), crossHouse()]) {
      for (const overhangIn of [0, 12, 18]) {
        const { choices, parts } = pageChoices(r, { 'f3-4': 'living' }, overhangIn);
        const f = roofFigures(r, { overhangIn, ...choices.house });
        const res = startEstimate(blank('1 Test St'), r, choices, parts, { uuid: ids() });
        expect(res.draft.areas[0]!.sqft).toBe(ten(f.floorSqft));
      }
    }
  });
});

describe('the source never makes the estimate invalid', () => {
  it('a source the draft would refuse is left out; the number still goes in', () => {
    const d = estimate();
    const attic = area(d, 'attic');
    const res = applyLookup(d, elkton(), todayChoices(), [{ areaId: attic.id }], { source: { ...sourceInfo(), confirmedBy: 'x'.repeat(200) }, now: AT });
    expect(area(res.draft, 'attic').sqft).toBe(1970);
    expect(res.draft.roofSources).toEqual({});
  });
});

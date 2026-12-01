// Review fixes for the roof's parts, driven through the real lookup store (lib/offline/roofLookup)
// the way useTakeoff's setFaces and setRole drive it:
//   - a tap on the dashed, unanswered lower roof asks the question instead of answering it with one face;
//   - a change of faces that answers a part moves the other areas' faces too, so a part never counts
//     in the attic and the garage at once (the Garage sheet's switches, a tap on the garage over the house);
//   - "Start an estimate here" after Google matched another house number gives the typed house.
import { beforeEach, describe, expect, it } from 'vitest';
import fixture from '@/lib/roof/__fixtures__/takeoff.json';
import { compactTakeoff, faceGroup, roofFigures, takeoffSchema, type RoofChoices, type RoofJob, type RoofResult } from '@/lib/roof/lookup';
import { roofStructures, startFaces, structureRoles, type StructureRole } from '@/lib/roof/structures';
import { startAddresses } from '@/lib/roof/address';
import { startEstimate, type ApplyChoices } from '@/lib/roof/apply';
import { newDraft } from '@/lib/sync/draft';
import { houseLookup, setLookupRoles, showLookup, type RoofLookup } from '@/lib/offline/roofLookup';
import { answersFromFaces, faceChange, faceTap, facesForRole } from './useTakeoff';
import { withPart } from './StructuresList';

const read = (body: unknown): RoofResult => compactTakeoff(takeoffSchema.parse(structuredClone(body)));
const ten = (n: number) => Math.round(n / 10) * 10;
let seq = 0;

/** A house of its own for each test (the store is shared). */
function house(result: RoofResult = read(fixture), typed = `${++seq} Test house`) {
  const estimateId = `est-${seq}`;
  const lookup: RoofLookup = { lookupId: `look-${seq}`, result, reused: false, lookedUpAt: '2026-12-01T12:00:00Z', pin: null };
  showLookup(estimateId, typed, lookup);
  /** One area's view of the house, as useTakeoff works it out. */
  const area = (job: RoofJob) => {
    const h = houseLookup(estimateId, typed);
    const r = h.last!.result;
    const structures = roofStructures(r);
    const roles = structureRoles(r, structures, h.roles);
    const group = faceGroup(job);
    const choices: RoofChoices = { overhangIn: 12, ...(h.faces[group] ?? startFaces(r, structures, roles, group)) };
    return { h, r, structures, roles, group, choices, f: roofFigures(r, choices) };
  };
  /** useTakeoff's setFaces. */
  const setFaces = (job: RoofJob, excluded: number[]) => {
    const a = area(job);
    const change = faceChange(a.structures, a.roles, a.h.faces, a.group, a.choices, { excluded, unmatchedOut: a.choices.unmatchedOut });
    setLookupRoles(estimateId, typed, change.answers, change.faces);
  };
  /** useTakeoff's setRole. */
  const setRole = (id: string, role: StructureRole) => {
    const a = area('attic');
    setLookupRoles(estimateId, typed, { [id]: role }, facesForRole(a.structures, a.h.faces, id, role));
  };
  /** RoofTakeoff's tapFace, without the toast. */
  const tap = (job: RoofJob, n: number) => {
    const a = area(job);
    const t = faceTap(a.structures, a.roles, a.choices, n, a.group);
    if (t.kind === 'role') setRole(t.id, t.role);
    else if (t.kind === 'face') setFaces(job, t.excluded);
    return t;
  };
  /** What "Start an estimate here" hands lib/roof/apply (the page's pageChoices). */
  const startChoices = (): ApplyChoices => {
    const a = area('attic');
    const g = area('garage');
    return { overhangIn: 12, house: { excluded: [...a.choices.excluded], unmatchedOut: a.choices.unmatchedOut }, garage: { excluded: [...g.choices.excluded], unmatchedOut: g.choices.unmatchedOut } };
  };
  return { estimateId, typed, area, setFaces, setRole, tap, startChoices };
}

/** No face counts in the house and the garage at once. */
function counted(c: ApplyChoices, r: RoofResult) {
  const on = (x: { excluded: readonly number[] }) => r.segments.map((s) => s.n).filter((n) => !x.excluded.includes(n));
  const houseOn = on(c.house);
  const garageOn = on(c.garage!);
  return { houseOn, garageOn, both: houseOn.filter((n) => garageOn.includes(n)) };
}

beforeEach(() => {
  seq += 1;
});

describe('a tap on the dashed lower roof nobody has answered (review: one tap answered Living space with half of it)', () => {
  it('asks the question: nothing is counted, nothing answered', () => {
    const h = house();
    expect(h.area('attic').roles['f3-4']).toBe('unanswered');
    expect(h.tap('attic', 3)).toEqual({ kind: 'ask', id: 'f3-4' });
    const a = h.area('attic');
    expect(a.roles['f3-4']).toBe('unanswered');
    expect(ten(a.f.floorSqft)).toBe(1450);
    // In a garage area too.
    expect(h.tap('garage', 4)).toEqual({ kind: 'ask', id: 'f3-4' });
  });

  it('one face switched on in the list answers nothing (all of them do: living space)', () => {
    const h = house();
    const a = h.area('attic');
    expect(answersFromFaces(a.structures, a.roles, a.choices.excluded, a.choices.excluded.filter((n) => n !== 3), 'house')).toEqual({});
    expect(answersFromFaces(a.structures, a.roles, a.choices.excluded, [5], 'house')).toEqual({ 'f3-4': 'living' });
    const g = h.area('garage');
    expect(answersFromFaces(g.structures, g.roles, [1, 2, 5, 3, 4], [1, 2, 5, 4], 'garage')).toEqual({});
    expect(answersFromFaces(g.structures, g.roles, [1, 2, 5, 3, 4], [1, 2, 5], 'garage')).toEqual({ 'f3-4': 'garage' });
  });
});

describe('a part answered by its faces moves the other areas too (review: counted in the attic and the garage)', () => {
  it("the Garage sheet's switches: Living space in the attic, then the lower roof turned on for the garage", () => {
    const h = house();
    h.setRole('f3-4', 'living');
    // A face touched in the attic sheet saves the house's faces (the porch on, then off again).
    h.setFaces('attic', []);
    h.setFaces('attic', [5]);
    expect(ten(h.area('attic').f.floorSqft)).toBe(1970);
    const g = h.area('garage');
    expect(g.choices.excluded).toEqual([1, 2, 3, 4, 5]);
    // The Garage sheet: the lower roof's switch on.
    const lower = g.structures.find((s) => s.id === 'f3-4')!;
    h.setFaces('garage', withPart(g.choices, lower, true).excluded as number[]);
    expect(h.area('attic').roles['f3-4']).toBe('garage');
    expect(ten(h.area('attic').f.floorSqft)).toBe(1450);
    expect(ten(h.area('garage').f.floorSqft)).toBe(520);
    expect(counted(h.startChoices(), h.area('attic').r).both).toEqual([]);
  });

  it('a tap on the garage over the house makes the whole part living space, and the Garage area gives it up', () => {
    const h = house();
    h.setRole('f3-4', 'garage');
    // The Garage sheet was opened and touched (its faces saved), then the page's photo is tapped.
    h.setFaces('garage', [1, 2, 5, 4]);
    h.setFaces('garage', [1, 2, 5]);
    expect(h.tap('attic', 3)).toEqual({ kind: 'role', id: 'f3-4', role: 'living' });
    const a = h.area('attic');
    expect(a.roles['f3-4']).toBe('living');
    expect(ten(a.f.floorSqft)).toBe(1970);
    expect(h.area('garage').choices.excluded).toEqual([1, 2, 5, 3, 4]);
    const r = a.r;
    const c = h.startChoices();
    expect(counted(c, r).both).toEqual([]);
    const res = startEstimate({ ...newDraft(new Date(0)), areas: [] }, r, c, { structures: a.structures, roles: a.roles });
    expect(res.draft.areas.map((x) => [x.jobType, x.sqft])).toEqual([['attic', 1970]]);
  });

  it('a face of the garage switched on over the house: living space, and never in both', () => {
    const h = house();
    h.setRole('f3-4', 'garage');
    h.setFaces('attic', [5, 4]);
    const a = h.area('attic');
    expect(a.roles['f3-4']).toBe('living');
    expect(counted(h.startChoices(), a.r).both).toEqual([]);
  });

  it('the wall run counts a garage’s walls without changing what is under its roof or the attic', () => {
    const h = house();
    h.setRole('f3-4', 'garage');
    const w = h.area('walls');
    expect(w.choices.excluded).toEqual([5, 3, 4]);
    h.setFaces('walls', [5]);
    expect(h.area('walls').choices.excluded).toEqual([5]);
    expect(h.area('attic').roles['f3-4']).toBe('garage');
    expect(ten(h.area('attic').f.floorSqft)).toBe(1450);
    expect(ten(h.area('garage').f.floorSqft)).toBe(520);
    expect(counted(h.startChoices(), w.r).both).toEqual([]);
  });

  it('whatever order the switches, taps and answers come in, no face counts in the attic and the garage', () => {
    const steps: Array<(h: ReturnType<typeof house>) => void> = [
      (h) => h.setRole('f3-4', 'garage'),
      (h) => h.setRole('f3-4', 'living'),
      (h) => h.setRole('f3-4', 'out'),
      (h) => void h.tap('attic', 3),
      (h) => void h.tap('attic', 4),
      (h) => void h.tap('garage', 3),
      (h) => void h.tap('attic', 5),
      (h) => h.setFaces('garage', withPart(h.area('garage').choices, h.area('garage').structures.find((s) => s.id === 'f3-4')!, true).excluded as number[]),
      (h) => h.setFaces('attic', withPart(h.area('attic').choices, h.area('attic').structures.find((s) => s.id === 'f3-4')!, true).excluded as number[]),
    ];
    for (let a = 0; a < steps.length; a++) {
      for (let b = 0; b < steps.length; b++) {
        for (let c = 0; c < steps.length; c++) {
          seq += 1;
          const h = house();
          for (const i of [a, b, c]) steps[i]!(h);
          expect(counted(h.startChoices(), h.area('attic').r).both, `steps ${a}, ${b}, ${c}`).toEqual([]);
        }
      }
    }
  });
});

describe('"Start an estimate here" after Google matched another house (review: the estimate got 12 Elkton Rd)', () => {
  const TYPED = '878 Elkton Rd, Newark, DE 19711';

  it('Right house on the hazard: the new estimate is for 878 Elkton Rd (Google’s 12 one tap away)', () => {
    const h = house(read(fixture), TYPED);
    const r = h.area('attic').r;
    expect(r.address).toBe('12 Elkton Rd, Newark, DE 19711, USA');
    const options = startAddresses(r.address, TYPED);
    expect(options.map((o) => o.street)).toEqual(['878 Elkton Rd', '12 Elkton Rd']);
    h.setRole('f3-4', 'living');
    const a = h.area('attic');
    const draft = { ...newDraft(new Date(0)), areas: [] };
    draft.property = { ...draft.property, ...options[0]! };
    expect(startEstimate(draft, r, h.startChoices(), { structures: a.structures, roles: a.roles }).note).toBe('A new estimate for 878 Elkton Rd with an Attic area of 1,970 sq ft.');
  });

  it('the right roof tapped: the pin lookup has no address, and the typed house still wins over the first match', () => {
    const h = house(read(fixture), TYPED);
    const pinResult: RoofResult = { ...read(fixture), address: null, precision: 'PIN' };
    showLookup(h.estimateId, TYPED, { lookupId: `pin-${seq}`, result: pinResult, reused: false, lookedUpAt: '2026-12-01T12:05:00Z', pin: { lat: 39.6835, lng: -75.7504 } });
    const state = houseLookup(h.estimateId, TYPED);
    // The store keeps the address Google matched first: Start used it, the house the estimator had rejected.
    expect(state.matchedAddress).toBe('12 Elkton Rd, Newark, DE 19711, USA');
    expect(startAddresses(state.last!.result.address ?? state.matchedAddress, TYPED)[0]).toEqual({ street: '878 Elkton Rd', city: 'Newark', state: 'DE', zip: '19711' });
  });
});

// House from above (P1-D): the card at the top of the Areas step, the "Add to estimate" checklist
// and the wall steppers, drawn without a browser.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import fixture from '@/lib/roof/__fixtures__/takeoff.json';
import { NOT_CONFIGURED_MESSAGE, compactTakeoff, roofFigures, roundFt, takeoffSchema } from '@/lib/roof/lookup';
import garageFixture from '@/lib/roof/__fixtures__/roof-takeoff/v1.3/9-garage.json';
import { candidateBuildings, type AddedBuilding } from '@/lib/roof/buildings';
import { fromMeters, startRing, toMeters, withTrace } from '@/lib/roof/trace';
import { num } from '@/lib/format';
import { SENT_MESSAGE, SIGNED_MESSAGE, type ApplyChoices } from '@/lib/roof/apply';
import { addRows, type AddJob } from '@/lib/roof/checklist';
import { defaultRoles, roofStructures, startFaces, structureRoles } from '@/lib/roof/structures';
import { DEFAULT_WALL_SETUP, wallSetup } from '@/lib/roof/walls';
import { newArea, newDraft, type EstimateDraft } from '@/lib/sync/draft';
import type { RoofLookup } from '@/lib/offline/roofLookup';
import { AddChecklist, checklistRunFt, houseButton, houseSummary } from './HouseFromAbove';
import { replaceQuestion } from './RoofLookup';
import { wallSetupLine, WallSteppers } from './roof/WallSteppers';

const result = () => compactTakeoff(takeoffSchema.parse(structuredClone(fixture)));
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const base = { online: true, address: '20 Elkton Rd, Newark, DE 19711', configured: true, saved: false, running: false, refusal: null, summary: null };

describe('the House from above card', () => {
  it('before a lookup: Look up the house (one lookup fills every area); why not, when it cannot', () => {
    expect(houseButton(base)).toEqual({ label: 'Look up the house', disabled: false, text: 'One lookup fills the attic, garage, walls and rim joist.', why: false });
    expect(houseButton({ ...base, address: null })).toMatchObject({ disabled: true, why: true, text: 'Add the street, city, state and ZIP on the Customer step to look the house up.' });
    // Not the area button's words: one page shows both.
    expect(houseButton({ ...base, online: false })).toMatchObject({ disabled: true, text: 'No signal. Looking up the house needs a connection.' });
    expect(houseButton({ ...base, configured: false })).toMatchObject({ disabled: true, text: NOT_CONFIGURED_MESSAGE });
  });

  it('with the house looked up (on the phone too, with no signal): Add to estimate, with its numbers', () => {
    const summary = 'Attic floor 1,450 · Roof deck 1,620 · Pitch 6/12';
    expect(houseButton({ ...base, saved: true, summary })).toEqual({ label: 'Add to estimate', disabled: false, text: summary, why: false });
    expect(houseButton({ ...base, online: false, configured: false, saved: true, summary })).toMatchObject({ label: 'Add to estimate', disabled: false });
    expect(houseButton({ ...base, running: true })).toMatchObject({ label: 'Add to estimate', text: 'Looking up the house…' });
  });

  it('a quote that is out or signed: says why; a saved lookup can still be seen', () => {
    expect(houseButton({ ...base, refusal: SIGNED_MESSAGE })).toEqual({ label: 'Look up the house', disabled: true, text: SIGNED_MESSAGE, why: true });
    expect(houseButton({ ...base, refusal: SENT_MESSAGE, saved: true })).toMatchObject({ label: 'Add to estimate', disabled: false, text: SENT_MESSAGE, why: true });
  });

  it("says the house's numbers: the lower roof out until it is answered, then by its answer", () => {
    const last: RoofLookup = { lookupId: 'x', result: result(), reused: false, lookedUpAt: new Date().toISOString(), pin: null };
    expect(houseSummary({ last, roles: {}, faces: {}, overhangIn: null })).toBe('Attic floor 1,450 · Roof deck 1,620 · Pitch 6/12 · a lower roof to answer');
    expect(houseSummary({ last, roles: { 'f3-4': 'living' }, faces: {}, overhangIn: null })).toBe('Attic floor 1,970 · Roof deck 2,170 · Pitch 6/12');
    expect(houseSummary({ last: null, roles: {}, faces: {}, overhangIn: null })).toBeNull();
  });
});

describe('the Add to estimate checklist', () => {
  const draft = (): EstimateDraft => {
    let i = 0;
    const uuid = () => `00000000-0000-4000-8000-${String(++i).padStart(12, '0')}`;
    const d = newDraft(new Date('2026-11-30T15:00:00Z'), uuid);
    d.areas = [{ ...newArea('attic', uuid), sqft: 1200 }, newArea('rim_joist', uuid)];
    return d;
  };
  const choices = (): { choices: ApplyChoices; parts: { structures: ReturnType<typeof roofStructures>; roles: Record<string, 'garage' | 'attic' | 'out' | 'living' | 'unanswered'> } } => {
    const r = result();
    const structures = roofStructures(r);
    const roles = { ...defaultRoles(r, structures), 'f3-4': 'garage' as const };
    return {
      choices: { overhangIn: 12, house: startFaces(r, structures, roles, 'house'), garage: startFaces(r, structures, roles, 'garage'), wallFaces: startFaces(r, structures, roles, 'walls') },
      parts: { structures, roles },
    };
  };
  const draw = (ticked: AddJob[]) => {
    const { choices: c, parts } = choices();
    const rows = addRows(draft(), result(), c, parts);
    return renderToStaticMarkup(<AddChecklist rows={rows} ticked={new Set(ticked)} setup={DEFAULT_WALL_SETUP} runFt={112} onTick={() => undefined} onPick={() => undefined} onSetup={() => undefined} />);
  };

  it('one checkbox per area, each saying what it fills or makes and the number it puts in; a size already there is said', () => {
    const out = draw(['rim_joist']);
    expect(out.match(/role="checkbox"/g)).toHaveLength(5);
    const t = text(out);
    expect(t).toContain('Attic floor Fills Attic Has 1,200 sq ft now 1,450 sq ft');
    expect(t).toContain('Garage ceiling New area: Garage 520 sq ft');
    expect(t).toContain('Walls New area: Exterior walls 112 ft run');
    expect(t).toContain('Rim joist Fills Basement rim joist 112 sq ft');
    expect(t).toContain('Crawlspace floor New area: Crawlspace 1,450 sq ft');
    // The rim joist is ticked: its floors stepper and the band length show under it.
    expect(out).toContain('aria-label="Floors with a rim joist"');
    expect(t).toContain('Band length = wall run × floors: 112 ft × 1 = 112 ft · about 112 sq ft at 1 ft high');
    expect(out).not.toContain('aria-label="Wall height"');
  });

  it('ticked walls show their height and stories; a ticked attic its choice of number', () => {
    const out = draw(['walls', 'attic']);
    expect(out).toContain('aria-label="Wall height"');
    expect(out).toContain('aria-label="Stories"');
    expect(out).toContain('aria-label="Number for the attic"');
    expect(text(out)).toContain('Pick the wall height for the square feet, or add it in Measure.');
  });
});

// Review (wave 2, sixth round): with a building kept as living space, the Walls and Rim joist rows
// filled the wall run with the building, but the lines under their steppers said the house's alone
// (184 ft against 268; traced, 211 against 266).
describe("the walls' and the rim joist's lines say the run their rows fill", () => {
  const google = compactTakeoff(takeoffSchema.parse(structuredClone(garageFixture)));
  const nearest = candidateBuildings(google)[0]!;
  const building: AddedBuilding = { id: 'b2', name: 'Building 2', ring: nearest.ring, role: 'attic', from: 'google', lookupId: null };
  const ring = startRing(google);
  const xy = toMeters(ring, ring[0]!);
  // The outline traced: one corner moved half a metre.
  const traced = { ring: fromMeters(xy.map(([x, y], i) => (i === 0 ? [x - 0.5, y + 0.5] : [x, y]) as [number, number]), ring[0]!), by: 'Eddie', checked: false };
  for (const trace of [null, traced]) {
    it(`9 Garage Ct, a building kept as living space${trace ? ', the outline traced' : ''}: the band line and the wall area line say the run the rows fill`, () => {
      const r = withTrace(google, trace, [building]);
      const structures = roofStructures(r);
      const roles = structureRoles(r, structures, {});
      const setup = { ...DEFAULT_WALL_SETUP, heightFt: 8 };
      const c: ApplyChoices = { overhangIn: 12, rakeIn: null, house: startFaces(r, structures, roles, 'house'), garage: startFaces(r, structures, roles, 'garage'), wallFaces: startFaces(r, structures, roles, 'walls'), wallSetup: setup, buildings: [building] };
      const rows = addRows(newDraft(new Date('2026-11-30T15:00:00Z')), r, c, { structures, roles });
      const filled = (job: AddJob) => {
        const n = rows.find((x) => x.job === job)!.number;
        return n.ok && 'wallRunFt' in n ? n.wallRunFt : NaN;
      };
      const run = checklistRunFt(r, c)!;
      // The building's walls count: more than the house's alone.
      expect(run).toBeGreaterThan(roundFt(roofFigures(r, { overhangIn: 12, rakeIn: null, ...c.wallFaces! }).wallRunFt!) + 30);
      expect(run).toBe(filled('walls'));
      expect(filled('rim_joist')).toBe(run * setup.rimFloors);
      const out = text(renderToStaticMarkup(<AddChecklist rows={rows} ticked={new Set<AddJob>(['walls', 'rim_joist'])} setup={setup} runFt={run} onTick={() => undefined} onPick={() => undefined} onSetup={() => undefined} />));
      expect(out).toContain(`Band length = wall run × floors: ${num(run)} ft × 1 = ${num(run)} ft`);
      expect(out).toContain(`Wall area ≈ ${num(run)} ft × 8 ft`);
    });
  }
});

describe('the wall steppers', () => {
  it('8, 9 or 10 ft and 1 to 3 stories, with the wall area worked out', () => {
    const out = renderToStaticMarkup(<WallSteppers job="walls" setup={wallSetup({ heightFt: 8, stories: 2 })} runFt={184} onChange={() => undefined} />);
    expect(text(out)).toContain('Wall area ≈ 184 ft × 16 ft (2 stories of 8 ft) = 2,944 sq ft');
    expect(out).toMatch(/aria-checked="true"[^>]*>(<[^>]+>)*8 ft/);
    expect(out).toContain('aria-label="2 stories"');
    expect(wallSetupLine('walls', DEFAULT_WALL_SETUP, null)).toBe('No wall run to work from.');
  });
});

describe('Use asks before it replaces a size the area has', () => {
  it('says what the area has and what it would get', () => {
    expect(replaceQuestion('Attic', 1530, 1370)).toBe('Attic has 1,530 sq ft. Replace it with 1,370?');
    expect(replaceQuestion(' ', 900, 0)).toBe('This area has 900 sq ft. Replace it?');
  });
});

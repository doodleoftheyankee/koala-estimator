// The insulation numbers on screen (P1-F), drawn without a browser: Insulation details' new rows
// (eaves and rakes, gable-end walls, rim joist, baffles, attic vents) with the floors and rafter
// spacing they use, the knee-wall prompt on the Cape, the on-site checklist, and the rakes' own
// overhang under the eaves overhang.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import fixture from '@/lib/roof/__fixtures__/takeoff.json';
import crossGable from '@/lib/roof/__fixtures__/roof-takeoff/3-cross-gable.json';
import hip from '@/lib/roof/__fixtures__/roof-takeoff/2-hip.json';
import cape from '@/lib/roof/__fixtures__/roof-takeoff/7-cape.json';
import { compactTakeoff, roofFigures, takeoffSchema, type RoofChoices, type RoofResult } from '@/lib/roof/lookup';
import { insulationNumbers, NO_CHECKS, outlineSplit, type InsulationChecks } from '@/lib/roof/insulation';
import { roofStructures, startFaces, structureRoles } from '@/lib/roof/structures';
import { InsulationRows, OnSiteChecklist, RakeChoice, rakeWords } from './AdjustPlate';

const read = (body: unknown): RoofResult => compactTakeoff(takeoffSchema.parse(structuredClone(body)));
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();

/** The house as the app starts on it (every lower roof not answered yet: left out) at 12". */
function start(body: unknown, checks: InsulationChecks = NO_CHECKS) {
  const r = read(body);
  const structures = roofStructures(r);
  const choices: RoofChoices = {
    overhangIn: 12,
    ...startFaces(r, structures, structureRoles(r, structures), 'house'),
  };
  const f = roofFigures(r, choices);
  return { r, f, n: insulationNumbers(r, choices, f, checks) };
}
const rows = (body: unknown, checks: InsulationChecks = NO_CHECKS) => {
  const { f, n } = start(body, checks);
  return renderToStaticMarkup(<InsulationRows n={n} f={f} kneeWalls={checks.kneeWalls} onChecks={() => undefined} />);
};

describe('Insulation details: the numbers the roof edges support', () => {
  it('the cross gable: eaves and rakes, three gable ends, the rim joist, baffles and vents, "about" where it is', () => {
    const t = text(rows(crossGable));
    expect(t).toContain('Footprint (roof seen from above, to the drip edge) 1,930 sq ft');
    expect(t).toContain('Around the house (the wall run) 171 ft');
    expect(t).toContain('Eaves · rakes of the outline about 126 · 85 ft');
    expect(t).toContain('Gable-end walls (3) about 210 sq ft');
    expect(t).toContain('Rim joist (band), 1 floor 171 ft');
    expect(t).toContain('Baffles at the eaves, rafters 16" apart about 91');
    expect(t).toContain('Attic vents, net free area (1/150 of the floor) 5.4 sq ft at 1/300, with balanced high and low vents. 10.7 sq ft');
    expect(t).not.toContain('Steep roof');
  });

  it('the floors and the rafter spacing are two choices, each a full touch target, that move the numbers', () => {
    const out = rows(crossGable, { ...NO_CHECKS, floors: 2, rafterIn: 24 });
    expect(out).toContain('aria-label="Floors with a rim joist"');
    expect(out).toContain('aria-label="Rafter spacing"');
    expect(out.match(/min-h-11/g)!.length).toBeGreaterThanOrEqual(5);
    expect(out).toMatch(/aria-checked="true"[^>]*>(<[^>]+>)*2</);
    const t = text(out);
    expect(t).toContain('Rim joist (band), 2 floors 341 ft');
    expect(t).toContain('Baffles at the eaves, rafters 24" apart about 61');
  });

  it('a hip roof: no rakes row and no gable ends; the made-up house (no rakes) neither', () => {
    for (const body of [hip, fixture]) {
      const t = text(rows(body));
      expect(t).not.toContain('Eaves · rakes');
      expect(t).toContain('Gable-end walls None');
    }
  });

  it('the Cape (12/12): the knee-wall prompt, until knee walls are answered on the checklist (as on paper)', () => {
    expect(text(rows(cape))).toContain('Steep roof (12/12): look for knee walls and rooms in the attic.');
    expect(text(rows(cape))).toContain('Gable-end walls (2) about 340 sq ft');
    expect(text(rows(cape))).toContain('Baffles at the eaves, rafters 16" apart about 55');
    for (const kneeWalls of ['yes', 'no'] as const) expect(text(rows(cape, { ...NO_CHECKS, kneeWalls }))).not.toContain('Steep roof');
  });
});

describe('the on-site checklist', () => {
  const list = (checks: InsulationChecks, pitch: number | null) => renderToStaticMarkup(<OnSiteChecklist checks={checks} kneeWallPitch={pitch} onChange={() => undefined} />);

  it('asks about knee walls, finished or cathedral rooms and the attic access, nothing answered yet', () => {
    const out = list(NO_CHECKS, null);
    const t = text(out);
    expect(t).toBe('Knee walls? Yes No Finished or cathedral rooms? Yes No Attic access Ceiling hatch Pull-down stairs Walk-in door None found');
    expect(out).not.toContain('aria-checked="true"');
    expect(out).toContain('aria-label="Knee walls"');
    expect(out).toContain('aria-label="Finished or cathedral rooms"');
    expect(out).toContain('aria-label="Attic access"');
  });

  it('a steep roof puts the knee-wall prompt first, until knee walls are answered', () => {
    expect(text(list(NO_CHECKS, 12))).toMatch(/^Steep roof \(12\/12\): look for knee walls and rooms in the attic\. Knee walls\?/);
    const answered = list({ ...NO_CHECKS, kneeWalls: 'yes', atticAccess: 'stairs' }, 12);
    expect(text(answered)).not.toContain('Steep roof');
    expect(answered.match(/aria-checked="true"/g)).toHaveLength(2);
  });
});

describe("the rakes' own overhang", () => {
  it('starts on Same, says how much of the outline is rakes (about), and what a choice changes', () => {
    const split = outlineSplit(read(crossGable));
    const same = renderToStaticMarkup(<RakeChoice rakeIn={null} split={split} change={0} number="Attic floor" onChange={() => undefined} />);
    expect(same).toContain('aria-label="Rake overhang"');
    expect(text(same)).toBe('Same None 6" 12" 18" The sloped edges at the gable ends often stick out less than the eaves. They are about 85 ft of the outline.');
    expect(same).toMatch(/aria-checked="true"[^>]*>(<[^>]+>)*Same/);
    const none = text(renderToStaticMarkup(<RakeChoice rakeIn={0} split={split} change={80} number="Attic floor" onChange={() => undefined} />));
    expect(none).toContain('Attic floor +80 sq ft against the same as the eaves.');
    expect(text(renderToStaticMarkup(<RakeChoice rakeIn={0} split={{ ...split, exact: true }} change={0} number={null} onChange={() => undefined} />))).toContain('They are 85 ft of the outline.');
    expect([rakeWords(null), rakeWords(0), rakeWords(6)]).toEqual(['same as the eaves', 'none', '6"']);
  });
});

describe('the printed report (P1-F)', () => {
  const NOON = new Date(2026, 10, 17, 12, 5);
  it('adds gable-end walls, rim joist and baffles beside the photo (one more row), the vents and what was checked under them', async () => {
    const { reportNumbers, reportNote } = await import('../RoofReport');
    const { takeoffData } = await import('@/lib/roof/roofing');
    const r = read(crossGable);
    const d = takeoffData(r, { overhangIn: 12, excluded: [5], unmatchedOut: false }, 15, NOON);
    const nums = reportNumbers(d);
    expect(nums.slice(-3)).toEqual([
      ['Gable-end walls', '3 · 210 sq ft'],
      ['Rim joist (1 floor)', '171 ft'],
      ['Baffles (rafters 16" apart)', '91'],
    ]);
    // Nine cells were five rows beside the photo; twelve are six.
    expect(Math.ceil(nums.length / 2)).toBe(6);
    expect(reportNote(d)).toBe(
      'Attic floor: Roof outline minus a 12" overhang all the way around, without face 5. Roof surface: every face along the slope, overhangs included. Attic vents (net free area): 10.7 sq ft at 1/150, or 5.4 sq ft at 1/300. Gable ends and baffles are about: from the roof edges.',
    );
    const checked = takeoffData(r, { overhangIn: 12, excluded: [5], unmatchedOut: false }, 15, NOON, { checks: { ...NO_CHECKS, atticAccess: 'hatch', floors: 2 } });
    expect(reportNote(checked)).toMatch(/Checked on site: attic access, ceiling hatch\.$/);
    expect(reportNumbers(checked)).toContainEqual(['Rim joist (2 floors)', '341 ft']);
    // No edges measured: dashes, not zeros.
    const low = read((await import('@/lib/roof/__fixtures__/roof-takeoff/4-low-detail.json')).default);
    const ld = takeoffData(low, { overhangIn: 12, excluded: [], unmatchedOut: true }, 15, NOON);
    expect(
      reportNumbers(ld)
        .slice(-3)
        .map(([, v]) => v),
    ).toEqual(['–', '136 ft', '–']);
    expect(reportNote(ld)).not.toContain('about');
  });
});

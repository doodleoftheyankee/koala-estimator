// The roof's parts on screen (P0-C), drawn without a browser: the lower-roof question and what it
// holds back, the rows under Adjust with one switch each, and how a tap on a face answers a lower
// roof (or leaves it out) so the switches and the answers never disagree.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import fixture from '@/lib/roof/__fixtures__/takeoff.json';
import crossGable from '@/lib/roof/__fixtures__/roof-takeoff/3-cross-gable.json';
import { compactTakeoff, roofFigures, takeoffSchema, type RoofChoices, type RoofJob, type RoofResult } from '@/lib/roof/lookup';
import { facesWithRole, roofStructures, startFaces, structureRoles, type StructureRole } from '@/lib/roof/structures';
import { answersFromFaces } from './useTakeoff';
import { answerToastText, lowerRoofBlock, lowerRoofChip, LowerRoofQuestion, numberWords, partState, StructuresList, withPart } from './StructuresList';

const read = (body: unknown): RoofResult => compactTakeoff(takeoffSchema.parse(structuredClone(body)));
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
const ten = (n: number) => Math.round(n / 10) * 10;

/** One house as an area sees it, with the lower roof answered `lower` (or not), at `overhangIn`. */
function house(body: unknown, job: RoofJob = 'attic', saved: Record<string, StructureRole> = {}, overhangIn = 12) {
  const r = read(body);
  const structures = roofStructures(r);
  const roles = structureRoles(r, structures, saved);
  const group = job === 'garage' ? 'garage' : 'house';
  const choices: RoofChoices = { overhangIn, ...startFaces(r, structures, roles, group) };
  const f = roofFigures(r, choices);
  const open = structures.filter((s) => roles[s.id] === 'unanswered');
  return { r, structures, roles, choices, f, open, job };
}

describe('the lower-roof question (12 Elkton: faces 3-4 a lower roof, face 5 a porch)', () => {
  it('starts unanswered: out of the attic floor (1,450 / 1,620), with a "+520 sq ft lower roof?" chip, and Use waits', () => {
    const h = house(fixture);
    expect(h.open.map((s) => s.id)).toEqual(['f3-4']);
    expect(ten(h.f.floorSqft)).toBe(1450);
    expect(ten(h.f.deckSqft!)).toBe(1620);
    expect(lowerRoofChip(h.r, h.choices, h.f, h.open[0]!, 'attic')).toBe('+520 sq ft lower roof?');
    expect(lowerRoofBlock({ ...h, result: h.r })).toEqual({ text: '+520 sq ft lower roof? Say what is under it.', target: 'roof-lower-question' });
    // A wall run asks in feet; a garage area counts it already and asks whether it is the garage.
    const walls = house(fixture, 'walls');
    expect(lowerRoofChip(walls.r, walls.choices, walls.f, walls.open[0]!, 'walls')).toMatch(/^\+\d+ ft lower roof\?$/);
    expect(lowerRoofChip(h.r, h.choices, h.f, h.open[0]!, 'garage')).toBe('Lower roof: is it the garage?');
  });

  it('asks it once, in one card with three answers, the question in words with its size', () => {
    const h = house(fixture);
    const out = renderToStaticMarkup(<LowerRoofQuestion open={h.open} result={h.r} choices={h.choices} job="attic" onAnswer={() => undefined} />);
    const t = text(out);
    // One number, its floor inside the walls (open issue 3: was "about 580 sq ft" here and "+520" in the dock).
    expect(t).toMatch(/^Lower roof · 520 sq ft inside the walls: what is under it\?/);
    expect(t).not.toMatch(/580|about/);
    expect(out.match(/<button/g)).toHaveLength(3);
    expect(t).toMatch(/Garage Living space Leave out$/);
    expect(out).toContain('id="roof-lower-question"');
    // Nothing to ask: no card (and so nothing for the dock's link to wait on).
    const answered = house(fixture, 'attic', { 'f3-4': 'living' });
    expect(renderToStaticMarkup(<LowerRoofQuestion open={answered.open} result={answered.r} choices={answered.choices} job="attic" onAnswer={() => undefined} />)).toBe('');
    expect(lowerRoofBlock({ ...answered, result: answered.r })).toBeNull();
  });

  it('the same number in the question, the dock\'s line and the toast, at any overhang (open issue 3)', () => {
    for (const [overhangIn, n] of [
      [12, '520'],
      [18, '490'],
    ] as const) {
      const h = house(fixture, 'attic', {}, overhangIn);
      const lower = h.open[0]!;
      expect(text(renderToStaticMarkup(<LowerRoofQuestion open={h.open} result={h.r} choices={h.choices} job="attic" onAnswer={() => undefined} />))).toContain(`Lower roof · ${n} sq ft inside the walls`);
      expect(lowerRoofChip(h.r, h.choices, h.f, lower, 'attic')).toBe(`+${n} sq ft lower roof?`);
      const garage = house(fixture, 'attic', { 'f3-4': 'garage' }, overhangIn);
      expect(answerToastText(h.r, lower, 'garage', h.choices, 'attic', garage.f)).toBe(`Lower roof (${n} sq ft): Garage · attic floor ${overhangIn === 12 ? '1,450' : '1,370'}`);
    }
    // A crawlspace floor follows the house; a wall run says feet.
    const crawl = house(fixture, 'crawlspace');
    expect(lowerRoofChip(crawl.r, crawl.choices, crawl.f, crawl.open[0]!, 'crawlspace')).toBe('+520 sq ft lower roof?');
  });

  it('answered: Living space is today’s 1,970 / 2,170; Garage at 18" is 1,370 / 1,530, and the Garage area opens on 490', () => {
    const living = house(fixture, 'attic', { 'f3-4': 'living' });
    expect([ten(living.f.floorSqft), ten(living.f.deckSqft!)]).toEqual([1970, 2170]);
    const garage = house(fixture, 'attic', { 'f3-4': 'garage' }, 18);
    expect([ten(garage.f.floorSqft), ten(garage.f.deckSqft!)]).toEqual([1370, 1530]);
    const garageArea = house(fixture, 'garage', { 'f3-4': 'garage' }, 18);
    expect(garageArea.choices.excluded).toEqual([1, 2, 5]);
    expect(ten(garageArea.f.floorSqft)).toBe(490);
    // Not answered yet, a garage area still starts on the likely garage (not every face off).
    expect(house(fixture, 'garage').choices.excluded).toEqual([1, 2, 5]);
    // A simple house has no question at all.
    expect(house(crossGable).open).toEqual([]);
  });
});

describe('a face tapped (or switched) answers its lower roof', () => {
  const h = house(fixture);
  const lower = h.structures.find((s) => s.id === 'f3-4')!;

  it('one face of a lower roof nobody answered answers nothing; all of its faces on mean living space', () => {
    const one = h.choices.excluded.filter((n) => n !== 3);
    expect(answersFromFaces(h.structures, h.roles, h.choices.excluded, one, 'house')).toEqual({});
    const all = h.choices.excluded.filter((n) => n !== 3 && n !== 4);
    expect(answersFromFaces(h.structures, h.roles, h.choices.excluded, all, 'house')).toEqual({ 'f3-4': 'living' });
  });

  it('in a garage area a face turned on means the garage', () => {
    const g = house(fixture, 'garage', { 'f3-4': 'out' });
    const after = g.choices.excluded.filter((n) => n !== 4);
    expect(answersFromFaces(g.structures, g.roles, g.choices.excluded, after, 'garage')).toEqual({ 'f3-4': 'garage' });
  });

  it('every face off leaves living space out; one face off keeps the answer; a garage face turned on over the house is living space', () => {
    const living = house(fixture, 'attic', { 'f3-4': 'living' });
    expect(answersFromFaces(living.structures, living.roles, living.choices.excluded, [...living.choices.excluded, 3], 'house')).toEqual({});
    expect(answersFromFaces(living.structures, living.roles, living.choices.excluded, [...living.choices.excluded, 3, 4], 'house')).toEqual({ 'f3-4': 'out' });
    const garage = house(fixture, 'attic', { 'f3-4': 'garage' });
    expect(answersFromFaces(garage.structures, garage.roles, garage.choices.excluded, garage.choices.excluded.filter((n) => n !== 3), 'house')).toEqual({ 'f3-4': 'living' });
    // The wall run's switches answer nothing.
    expect(answersFromFaces(garage.structures, garage.roles, garage.choices.excluded, garage.choices.excluded.filter((n) => n !== 3), 'walls')).toEqual({});
  });

  it('the main roof and the porch are never asked about, so their faces answer nothing', () => {
    expect(answersFromFaces(h.structures, h.roles, h.choices.excluded, [...h.choices.excluded, 1], 'house')).toEqual({});
    expect(answersFromFaces(h.structures, h.roles, h.choices.excluded, h.choices.excluded.filter((n) => n !== 5), 'house')).toEqual({});
  });

  it('a whole part on or off, and its state', () => {
    expect(withPart(h.choices, lower, true).excluded).toEqual([5]);
    expect(withPart({ excluded: [5], unmatchedOut: false }, lower, false).excluded).toEqual([5, 3, 4]);
    expect(partState({ excluded: [3], unmatchedOut: false }, lower)).toBe('some');
    expect(partState({ excluded: [], unmatchedOut: false }, lower)).toBe('on');
    expect(partState(h.choices, lower)).toBe('off');
    // The same faces as the answer gives.
    expect(withPart(h.choices, lower, true)).toEqual(facesWithRole(h.structures, h.choices, 'f3-4', 'living'));
  });

  it('says the number a tap gives in words for the toast', () => {
    expect(numberWords('attic', roofFigures(h.r, { ...h.choices, excluded: [5, 4] }))).toBe('attic floor 1,710');
    expect(numberWords('walls', house(fixture, 'walls').f)).toMatch(/^wall run \d+ ft$/);
    expect(numberWords('garage', house(fixture, 'garage').f)).toMatch(/^garage ceiling [\d,]+$/);
  });
});

describe('the roof’s parts under Adjust', () => {
  const draw = (h: ReturnType<typeof house>, expanded: string[] = [], highlight: number | null = null) =>
    renderToStaticMarkup(
      <StructuresList
        result={h.r}
        f={h.f}
        choices={h.choices}
        job={h.job}
        structures={h.structures}
        roles={h.roles}
        expanded={new Set(expanded)}
        onExpand={() => undefined}
        highlight={highlight}
        onHighlight={() => undefined}
        onFaces={() => undefined}
        onRole={() => undefined}
      />,
    );

  it('one row per part, one switch each, what is under it, at most one hint; no face rows until a part is opened', () => {
    const h = house(fixture);
    const out = draw(h);
    const t = text(out);
    expect(out.match(/role="switch"/g)).toHaveLength(3);
    for (const name of ['Main roof: over the attic', 'Lower roof: over the attic', 'Porch or flat roof: over the attic']) expect(out).toContain(`aria-label="${name}"`);
    expect(out).not.toContain('aria-label="Face 3: over the attic"');
    expect(t).toMatch(/Main roof Attic 6\/12 · 2 faces · 1,\d{3} sq ft inside the walls/);
    expect(t).toContain('Lower roof Not answered 4/12 · 2 faces · 520 sq ft inside the walls What is under it? Answer the question under the photo.');
    // A porch is low slope: a neutral tag, not a warning.
    expect(t).toContain('Porch or flat roof Left out 1 face · 140 sq ft inside the walls 1/12 · flat');
    expect(t).not.toContain('about');
    expect(t).not.toMatch(/Low slope: not for shingles|Lower roof: garage, porch or addition\?/);
    expect(out.match(/aria-expanded="false"/g)).toHaveLength(3);
  });

  it('opened, a part shows what is under it and today’s face rows with their names', () => {
    const h = house(fixture, 'attic', { 'f3-4': 'living' });
    const out = draw(h, ['f3-4', 'f5'], 3);
    expect(out).toContain('aria-label="Face 3: over the attic"');
    expect(out).toContain('aria-label="Face 4: over the attic"');
    expect(out).toContain('aria-label="Face 5: over the attic"');
    expect(out).not.toContain('aria-label="Face 1: over the attic"');
    expect(out).toContain('aria-label="Lower roof: what is under it?"');
    expect(out).toMatch(/role="radio" aria-checked="true"[^>]*>(<[^>]+>)*Living space/);
    // The face tapped on the photo is picked out in its row.
    expect(out).toMatch(/data-face-row="3" class="[^"]*hivis/);
    expect(text(out)).toContain('Low slope');
    // Each face's own numbers are its shares of the dock's two numbers (its pill on the photo is the first).
    expect(text(out)).toMatch(/3 4\/12 faces east 260 sq ft inside the walls · 2[6-9]0 of roof deck/);
    expect(text(out)).not.toContain('seen from above');
  });

  it('in a garage area the switches say "part of the garage", and the parts with no roof data keep their name', () => {
    const g = house(fixture, 'garage', { 'f3-4': 'garage' });
    const out = draw(g);
    expect(out).toContain('aria-label="Lower roof: part of the garage"');
    expect(out).toMatch(/aria-checked="true" aria-label="Lower roof: part of the garage"/);
    const carport = structuredClone(fixture) as unknown as { attic: Record<string, unknown> };
    Object.assign(carport.attic, { footprintM2: 242, unmatchedM2: 25 });
    const c = house(carport, 'attic', { 'f3-4': 'living' });
    const co = draw(c);
    expect(co).toContain('aria-label="Parts with no roof data: over the attic"');
    expect(text(co)).toContain('Parts with no roof data (270 sq ft)');
  });
});

// The takeoff's decision parts, drawn without a browser: the confidence row with the house check in
// place and the wrong-house hazard, the dock's numbers (and their range at Low), and what the dock
// holds while a lookup runs or the estimator picks the right roof.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import fixture from '@/lib/roof/__fixtures__/takeoff.json';
import crossGable from '@/lib/roof/__fixtures__/roof-takeoff/3-cross-gable.json';
import lowDetail from '@/lib/roof/__fixtures__/roof-takeoff/4-low-detail.json';
import cape from '@/lib/roof/__fixtures__/roof-takeoff/7-cape.json';
import { compactTakeoff, roofFigures, takeoffSchema, type RoofResult } from '@/lib/roof/lookup';
import { roofConfidence } from '@/lib/roof/confidence';
import { checkedText } from '@/lib/roof/choices';
import { roofStructures, startFaces, structureRoles } from '@/lib/roof/structures';
import { ATTIC_ROOMS, atticRoomsLikely, ConfidenceRow, onSiteItems } from './ConfidenceRow';
import { HouseReadout, houseCells, rangeText, TakeoffDock } from './ReadoutDock';
import { toastQuiet, toastScope, type Takeoff } from './useTakeoff';

const read = (body: unknown): RoofResult => compactTakeoff(takeoffSchema.parse(structuredClone(body)));
const NOW = new Date(2026, 11, 1);
const roundTen = (n: number) => Math.round(n / 10) * 10;
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();

/** The numbers and confidence with the lower roofs answered as `lower` (living space by default, today's numbers), or not answered. */
function parts(r: RoofResult, confirmed: boolean, typed: string | null, lower: 'living' | 'unanswered' = 'living') {
  const structures = roofStructures(r);
  const roles = structureRoles(r, structures, Object.fromEntries(structures.filter((s) => s.kind === 'lower').map((s) => [s.id, lower])));
  const choices = { overhangIn: 12, ...startFaces(r, structures, roles, 'house') };
  const f = roofFigures(r, choices);
  const confidence = roofConfidence(r, { confirmed, typed, now: NOW, structures, roles });
  return { f, confidence };
}

function row(r: RoofResult, confirmed: boolean, typed: string | null, picking: 'off' | 'tap' = 'off') {
  const { f, confidence } = parts(r, confirmed, typed);
  return renderToStaticMarkup(<ConfidenceRow result={r} f={f} job="attic" confidence={confidence} confirmed={confirmed} picking={picking} busy={false} onPick={() => undefined} onConfirm={() => undefined} />);
}

describe('the confidence row', () => {
  it('12 Elkton (placed roughly): Check, and the house question in place with its two answers', () => {
    const out = row(read(fixture), false, '12 Elkton Rd, Newark, DE 19711');
    const t = text(out);
    expect(t).toMatch(/^Confidence: Check Is this the right house\?/);
    expect(out).toContain('>Right house</button>');
    expect(out).toContain('>Tap the right roof</button>');
    expect(t).toContain("Google placed this address roughly, so the white outline may be on a neighbour's house.");
    expect(t).toContain('12 Elkton Rd, Newark, DE 19711, USA');
    // Once: the rough placement is the question itself, not also a reason line.
    expect(t.match(/placed this address roughly/g)).toHaveLength(1);
    // A medium-detail photo is said one way (not "Good photo" next to "Lower-detail imagery").
    expect(t).toContain('Medium-detail photo: check the pitch on site.');
    expect(t).not.toMatch(/Good photo|Lower-detail imagery/);
    expect(out).toContain('id="roof-result-head"');
  });

  it('confirmed: the address is the heading, with the house, the photo and the pitch', () => {
    const t = text(row(read(fixture), true, '12 Elkton Rd, Newark, DE 19711'));
    expect(t).toMatch(/^Confidence: Check 12 Elkton Rd, Newark, DE 19711, USA Right house · Photo Jun 2023 Pitch 6\/12/);
    expect(t).not.toContain('Is this the right house?');
    expect(t).toContain('Wrong house? Tap the right roof');
  });

  it('checked earlier (a reload, a saved lookup): Right house, and who checked it and when (P1-A)', () => {
    const r = read(fixture);
    const { f, confidence } = parts(r, true, '12 Elkton Rd, Newark, DE 19711');
    const check = { at: new Date(Date.now() - 60_000).toISOString(), by: 'u-pat', byName: 'Pat' };
    const draw = (confirmed: boolean) =>
      text(renderToStaticMarkup(<ConfidenceRow result={r} f={f} job="attic" confidence={confidence} confirmed={confirmed} check={check} picking="off" busy={false} onPick={() => undefined} onConfirm={() => undefined} />));
    const t = draw(true);
    expect(t).toContain('Right house · Photo Jun 2023');
    expect(checkedText(check)).toMatch(/^Confirmed (today|yesterday) \d{1,2}:\d{2} [AP]M by Pat$/);
    expect(t).toContain(checkedText(check));
    expect(t).not.toContain('Is this the right house?');
    // Not checked (asked again): no "Confirmed" line.
    expect(text(row(r, false, '12 Elkton Rd, Newark, DE 19711'))).not.toContain('Confirmed');
  });

  it('typed 878 Elkton, Google found 12: the hazard, and Right house even for a rooftop match', () => {
    const r = read(fixture);
    r.precision = 'ROOFTOP';
    const out = row(r, false, '878 Elkton Rd, Newark, DE 19711');
    expect(text(out)).toContain('Google found 12 Elkton Rd, not 878.');
    expect(out).toContain('hatch'); // a hazard: the hatch, an icon and the words
    expect(out).toContain('>Right house</button>');
    expect(out).not.toContain('role="status"');
    expect(parts(r, false, '878 Elkton Rd, Newark, DE 19711').confidence.needsConfirm).toBe(true);
    expect(parts(r, true, '878 Elkton Rd, Newark, DE 19711').confidence.needsConfirm).toBe(false);
    // One signal: the house's tag says to check it, never "House found" under the hazard; once checked, "Right house".
    expect(text(out)).toMatch(/Check the house · Photo Jun 2023 Pitch 6\/12/);
    expect(text(out)).not.toContain('House found');
    expect(text(row(r, true, '878 Elkton Rd, Newark, DE 19711'))).toMatch(/Right house · Photo Jun 2023/);
  });

  it('a roof tapped on the photo asks about the white outline on it', () => {
    const r = read(fixture);
    r.precision = 'PIN';
    r.address = null;
    const t = text(row(r, false, null));
    expect(t).toContain('Is the white outline on the roof you tapped?');
    expect(t).toContain('The roof you tapped on the photo');
    expect(t).not.toContain('placed this address roughly');
  });

  it('3 Cross Gable (rooftop, sharp): High, nothing to check about the house', () => {
    const t = text(row(read(crossGable), false, '3 Cross Gable Ct'));
    expect(t).toMatch(/^Confidence: High 3 Cross Gable Ct, Newark, DE 19711, USA House found/);
    expect(t).not.toContain('Is this the right house?');
  });

  it('while picking the right roof, no question (the bar at the bottom says what to do)', () => {
    const t = text(row(read(fixture), false, '12 Elkton Rd', 'tap'));
    expect(t).not.toContain('Is this the right house?');
    expect(t).not.toContain('Wrong house?');
  });

  it('finished rooms: said up front on a steep roof (the Cape), else one line of the on-site checklist', () => {
    const elkton = read(fixture);
    const capeR = read(cape);
    const fe = parts(elkton, true, null).f;
    const fc = parts(capeR, true, null).f;
    expect(atticRoomsLikely(elkton, fe)).toBe(false);
    expect(onSiteItems(elkton, fe, 'attic')).toContain(ATTIC_ROOMS);
    expect(atticRoomsLikely(capeR, fc)).toBe(true);
    expect(onSiteItems(capeR, fc, 'attic')).not.toContain(ATTIC_ROOMS);
    expect(text(row(capeR, true, null))).toContain(ATTIC_ROOMS);
    expect(onSiteItems(elkton, fe, 'walls')).toEqual([]);
  });

  it('a lower roof nobody has answered is its own card under this row, not one of its reasons', () => {
    const r = read(fixture);
    const open = parts(r, true, null, 'unanswered');
    expect(open.confidence.reasons.map((x) => x.code)).toContain('lower_unanswered');
    expect(roundTen(open.f.floorSqft)).toBe(1450);
    const { f, confidence } = open;
    const t = text(renderToStaticMarkup(<ConfidenceRow result={r} f={f} job="attic" confidence={confidence} confirmed picking="off" busy={false} onPick={() => undefined} onConfirm={() => undefined} />));
    expect(t).not.toContain('what is under it?');
    expect(parts(r, true, null).confidence.reasons.map((x) => x.code)).not.toContain('lower_unanswered');
  });
});

const takeoff = (r: RoofResult, extra: Partial<Takeoff> = {}) => {
  const { f, confidence } = parts(r, true, null);
  return {
    estimateId: null,
    address: 'x',
    f,
    confidence,
    result: r,
    last: { lookupId: 'l1', result: r, reused: false, lookedUpAt: NOW.toISOString(), pin: null },
    state: { running: null, last: null, error: null, failed: null, overhangIn: null, faces: {}, roles: {}, confirmed: true, check: null, wastePct: null, matchedAddress: null, stopped: false, trace: null, buildings: [] },
    picking: 'off' as const,
    setPicking: () => undefined,
    start: () => undefined,
    ...extra,
  };
};

describe('the dock', () => {
  it("the page's numbers: attic floor, roof deck and pitch, each live", () => {
    const t = takeoff(read(fixture));
    const out = renderToStaticMarkup(<HouseReadout t={t} />);
    expect(text(out)).toBe('Attic floor 1,970 sq ft Roof deck 2,170 sq ft Pitch 6/12');
    expect(out.match(/aria-live="polite"/g)).toHaveLength(3);
  });

  it('at Low the numbers carry their range; Use keeps the number itself', () => {
    const r = read(lowDetail);
    const t = takeoff(r);
    expect(t.confidence?.level).toBe('low');
    const [floor] = houseCells(t);
    expect(floor!.text).toMatch(/^[\d,]+$/);
    expect(floor!.range).toMatch(/^[\d,]+–[\d,]+$/);
    expect(rangeText(takeoff(read(crossGable)), 1000)).toBeNull();
  });

  it('while the lookup runs: only Stop, no numbers, no Start', () => {
    const t = takeoff(read(fixture), {
      state: { ...takeoff(read(fixture)).state, running: { startedAt: 0, pin: null, controller: new AbortController() } },
    });
    const out = renderToStaticMarkup(
      <TakeoffDock t={t} position="fixed" readout={<HouseReadout t={t} />}>
        <button type="button">Start an estimate here</button>
      </TakeoffDock>,
    );
    expect(text(out)).toBe('Stop');
    expect(out).not.toContain('data-gauge');
  });

  it('picking the right roof: its own bar, not the Actions region', () => {
    const tap = renderToStaticMarkup(
      <TakeoffDock t={takeoff(read(fixture), { picking: 'tap' })} position="fixed">
        <button type="button">Start an estimate here</button>
      </TakeoffDock>,
    );
    expect(tap).toContain('aria-label="Pick the right roof"');
    expect(tap).not.toContain('aria-label="Actions"');
    expect(text(tap)).toBe('Tap the right roof on the photo Cancel');
    const spot = renderToStaticMarkup(
      <TakeoffDock t={takeoff(read(fixture), { picking: { lat: 1, lng: 2 } })} position="fixed">
        <button type="button">Start an estimate here</button>
      </TakeoffDock>,
    );
    expect(text(spot)).toBe('Look up this roof instead? Cancel Look up');
  });

  it('with a result: the numbers above the action, and the reason it waits instead of the note', () => {
    const t = takeoff(read(fixture));
    const out = renderToStaticMarkup(
      <TakeoffDock t={t} position="fixed" readout={<HouseReadout t={t} />} blocked="Check the house first: tap Right house." note="A new estimate.">
        <button type="button">Start an estimate here</button>
      </TakeoffDock>,
    );
    expect(out.indexOf('data-gauge="floor"')).toBeLessThan(out.indexOf('aria-label="Actions"'));
    expect(text(out)).toContain('Check the house first: tap Right house.');
    expect(text(out)).not.toContain('A new estimate.');
  });
});

describe('the ⋯ menu while a lookup runs (review: Print printed the app screen, Copy the old numbers)', () => {
  it('Print and Copy wait for the lookup, as New lookup does; with a result shown they work', async () => {
    const { menuItems } = await import('./ShareMenu');
    const { takeoffData } = await import('@/lib/roof/roofing');
    const r = read(fixture);
    const data = takeoffData(r, { overhangIn: 12, excluded: [5], unmatchedOut: false }, 15, NOW);
    const state = (busy: boolean, d: typeof data | null = data) => menuItems(d, busy, () => undefined, () => undefined).map((i) => `${i.label}:${i.disabled ? 'off' : 'on'}`);
    expect(state(true)).toEqual(['Print or save PDF:off', 'Copy summary:off', 'New lookup:off']);
    expect(state(false)).toEqual(['Print or save PDF:on', 'Copy summary:on', 'New lookup:on']);
    expect(state(false, null)).toEqual(['Print or save PDF:off', 'Copy summary:off', 'New lookup:on']);
  });
});

describe('review fixes on the takeoff parts', () => {
  it('Adjust is one disclosure, closed at first, its line saying what is set; the source line stays under it', async () => {
    const { AdjustPlate } = await import('./AdjustPlate');
    const r = read(fixture);
    const structures = roofStructures(r);
    const choices = { overhangIn: 12, ...startFaces(r, structures, structureRoles(r, structures, { 'f3-4': 'living' }), 'house') };
    const f = roofFigures(r, choices);
    const out = renderToStaticMarkup(
      <AdjustPlate house={{ estimateId: null, address: 'x' }} result={r} f={f} choices={choices} structures={structures} number="Attic floor" faces={<p>FACES</p>} onSite={['On site']} everyArea={false} source={<p>SOURCE</p>} />,
    );
    expect(out).toContain('aria-expanded="false"');
    expect(text(out)).toBe('Adjust Eaves 12" · 4 of 5 faces · Footprint 2,340 sq ft · Around the house 184 ft SOURCE');
    expect(out).not.toContain('FACES');
  });

  it("the dock's \"why not yet\" link has a 44 px hit area that keeps its line's height", async () => {
    const { BlockedLink, TALL_LINK } = await import('./ReadoutDock');
    const out = renderToStaticMarkup(<BlockedLink text="Check the house first: tap Right house." target="roof-house-check" />);
    for (const c of TALL_LINK.split(' ')) expect(out).toContain(c);
    expect(TALL_LINK).toMatch(/min-h-11/);
  });

  it('the sheet says its two numbers to screen readers as one sentence with their names and units', async () => {
    const { numbersSpoken } = await import('../RoofLookup');
    expect(numbersSpoken({ floorSqft: 1902, deckSqft: 2088 })).toBe('Attic floor 1,900 square feet, roof deck 2,090 square feet.');
    expect(numbersSpoken({ floorSqft: 0, deckSqft: null })).toBe('Attic floor 0 square feet, roof deck none.');
  });
});

// Wave 1's open issues, as the parts draw them.
describe('open issues from wave 1', () => {
  const many = (): RoofResult => {
    const r = read(fixture);
    return { ...r, segments: Array.from({ length: 24 }, (_, i) => ({ ...r.segments[i % 5]!, n: i + 1 })), faces: [] };
  };

  // Open issue 4: the sheet's dock has room for its two tiles only at 375 px, so the pitch is the
  // row under the photo; it is drawn as a reading (its sign label and gauge numerals, as in the
  // page's dock), not as the last words of a line. The page's dock has the pitch, so its row doesn't.
  it("the sheet's row under the photo shows the pitch as a reading; the page's (whose dock has it) does not repeat it", () => {
    const r = read(fixture);
    const { f, confidence } = parts(r, true, null);
    const sheet = renderToStaticMarkup(<ConfidenceRow result={r} f={f} job="attic" confidence={confidence} confirmed picking="off" busy={false} onPick={() => undefined} onConfirm={() => undefined} />);
    expect(sheet).toMatch(/data-pitch[^>]*>/);
    const pitch = /<[^>]*data-pitch[^>]*>([\s\S]*?)<\/p>/.exec(sheet)![1]!;
    expect(text(pitch)).toBe('Pitch 6/12');
    expect(pitch).toContain('gauge-m');
    expect(text(sheet)).not.toContain('· Pitch');
    const page = renderToStaticMarkup(<ConfidenceRow result={r} f={f} job="attic" confidence={confidence} confirmed picking="off" busy={false} pitchInDock onPick={() => undefined} onConfirm={() => undefined} />);
    expect(page).not.toContain('data-pitch');
    expect(text(page)).not.toContain('Pitch');
  });

  // Open issue 5: never a silent 0 when the parts left out add up to more than the whole roof.
  it("the page's dock shows no number and says why, never a bare 0", () => {
    const r = many();
    const structures = roofStructures(r);
    const roles = structureRoles(r, structures, {});
    const f = roofFigures(r, { overhangIn: 12, ...startFaces(r, structures, roles, 'house') });
    expect(f.overLeftOut).toBe(true);
    const t = takeoff(r, { f });
    const [floor, deck] = houseCells(t);
    expect([floor!.text, deck!.text]).toEqual(['—', '—']);
    expect(floor!.note).toBe('Check the faces');
    expect(text(renderToStaticMarkup(<HouseReadout t={t} />))).not.toMatch(/\b0 sq ft/);
  });

  it("the sheet's tiles: a dash and \"Check the faces\", and screen readers hear why", async () => {
    const { numbersSpoken, SheetNumbers } = await import('../RoofLookup');
    const r = many();
    const structures = roofStructures(r);
    const f = roofFigures(r, { overhangIn: 12, ...startFaces(r, structures, structureRoles(r, structures, {}), 'house') });
    const out = text(renderToStaticMarkup(<SheetNumbers t={takeoff(r, { f })} f={f} job="attic" pick="floor" onPick={() => undefined} />));
    expect(out).toContain('Attic floor — Check the faces');
    expect(out).not.toMatch(/\b0 sq ft/i);
    expect(numbersSpoken(f)).toBe('No attic floor or roof deck: the parts left out add up to more than the whole roof. Check the roof faces.');
  });

  // Open issue 2: a toast with Undo sat over "Right house" (and carried over into the next lookup).
  it('no toast over what the dock waits for: the house check, or a lower roof still to answer', () => {
    expect(toastQuiet({ needsConfirm: true, picking: 'off', openAfter: 0 })).toBe(true);
    expect(toastQuiet({ needsConfirm: false, picking: 'off', openAfter: 1 })).toBe(true);
    expect(toastQuiet({ needsConfirm: false, picking: 'tap', openAfter: 0 })).toBe(true);
    expect(toastQuiet({ needsConfirm: false, picking: 'off', openAfter: 0 })).toBe(false);
  });

  it("a toast belongs to its house and lookup: it goes with a new lookup, another house, the house check opening again or picking", () => {
    const base = { address: '12 Elkton Rd', lookupId: 'l1', running: false, needsConfirm: false, picking: 'off' as const };
    const scope = toastScope(base);
    expect(toastScope({ ...base })).toBe(scope);
    for (const change of [{ running: true }, { lookupId: 'l2' }, { address: '3 Cross Gable Ct' }, { needsConfirm: true }, { picking: 'tap' as const }, { picking: { lat: 1, lng: 2 } }]) {
      expect(toastScope({ ...base, ...change }), JSON.stringify(change)).not.toBe(scope);
    }
  });
});

// Tracing the outline on the photo and other buildings (P2-B), drawn without a browser: the editor
// with a handle on every corner (each a keyboard button), each side's length and the size; the dock
// while tracing (Done waits while the sides cross); and the outline and buildings under Adjust.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { compactTakeoff, roundSqft, takeoffSchema, type RoofResult } from '@/lib/roof/lookup';
import { photoOnlyResult, startRectangle, type TracedOutline } from '@/lib/roof/trace';
import { buildingNumbers, candidateBuildings, type AddedBuilding } from '@/lib/roof/buildings';
import { OutlineEditor } from './OutlineEditor';
import { OutlinePlate } from './OutlinePlate';
import { TakeoffDock } from './ReadoutDock';
import { nextPick, statusText, traceDone, traceStart, type Tracer } from './useTakeoff';

const read = (f: string): RoofResult => compactTakeoff(takeoffSchema.parse(JSON.parse(readFileSync(join(process.cwd(), 'lib', 'roof', '__fixtures__', 'roof-takeoff', 'v1.3', f), 'utf8'))));
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
const tracer: Tracer = { start: () => undefined, move: () => undefined, finish: () => true, cancel: () => undefined, useGoogle: () => undefined, setChecked: () => undefined };
const place = { address: '5 No Roof Ln, Newark, DE 19711, USA', point: { lat: 39.6841, lng: -75.7512 }, precision: 'GEOMETRIC_CENTER' };

describe('the outline editor on the photo', () => {
  it('a handle on each corner (a keyboard button too), each side with its length, and the size', () => {
    const r = photoOnlyResult(place);
    const ring = startRectangle(place.point);
    const out = renderToStaticMarkup(<OutlineEditor result={r} ring={ring} snap={[]} onChange={() => undefined} />);
    expect(out.match(/data-trace-corner="/g)).toHaveLength(4);
    expect(out.match(/role="button" tabindex="0" aria-label="Corner \d of 4/g)).toHaveLength(4);
    expect(text(out)).toContain('39 ft');
    expect(text(out)).toContain('30 ft');
    expect(text(out)).toContain('1,160 sq ft · 138 ft around');
    expect(out).toContain('/api/roof/satellite?');
    expect(text(out)).toContain('Drag a corner to move it.');
  });
  it('a side too short on screen for its length keeps no label (it sat under the two corners, "0 \'" at a porch notch)', () => {
    const [a, b, c, d] = startRectangle(place.point);
    // A corner about a foot along the first side: that side is shorter than its own label.
    const near = { lat: a!.lat + (b!.lat - a!.lat) * 0.025, lng: a!.lng + (b!.lng - a!.lng) * 0.025 };
    const out = renderToStaticMarkup(<OutlineEditor result={photoOnlyResult(place)} ring={[a!, near, b!, c!, d!]} snap={[]} onChange={() => undefined} />);
    expect(out.match(/data-trace-corner="/g)).toHaveLength(5);
    expect(out.match(/data-trace-side="/g)).toHaveLength(4);
    expect(out).not.toContain('data-trace-side="0"');
    expect(text(out)).toContain('38 ft');
    expect(text(out)).toContain('30 ft');
  });
  it('says when the sides cross', () => {
    const [a, b, c, d] = startRectangle(place.point);
    const out = renderToStaticMarkup(<OutlineEditor result={photoOnlyResult(place)} ring={[a!, c!, b!, d!]} snap={[]} onChange={() => undefined} />);
    expect(text(out)).toContain('These sides cross.');
  });
});

describe('the dock while tracing', () => {
  const base = { estimateId: null, address: 'x', state: { running: null } as never, result: photoOnlyResult(place), last: { lookupId: '', result: photoOnlyResult(place), reused: false, lookedUpAt: '2026-12-01T12:00:00Z', pin: null }, picking: 'off' as const, setPicking: () => undefined, start: () => undefined, tracer };
  it('the size as it changes, with Cancel and Done', () => {
    const out = text(renderToStaticMarkup(<TakeoffDock t={{ ...base, tracing: startRectangle(place.point) }} position="sticky">Use</TakeoffDock>));
    expect(out).toBe('Outline 1,160 sq ft · 138 ft around Cancel Done');
  });
  it('Done waits while the sides cross', () => {
    const [a, b, c, d] = startRectangle(place.point);
    const out = renderToStaticMarkup(<TakeoffDock t={{ ...base, tracing: [a!, c!, b!, d!] }} position="sticky">Use</TakeoffDock>);
    expect(text(out)).toContain('The sides cross: move a corner first.');
    expect(out).toMatch(/<button[^>]*disabled=""[^>]*>Done<\/button>|disabled[^>]*>.*Done/);
  });
  it('another building: "Tap the other building on the photo"', () => {
    const out = text(renderToStaticMarkup(<TakeoffDock t={{ ...base, result: read('9-garage.json'), last: { ...base.last, lookupId: 'l', result: read('9-garage.json') }, picking: 'tap', pickMode: 'building', addBuilding: () => undefined }} position="sticky">Use</TakeoffDock>));
    expect(out).toBe('Tap the other building on the photo Cancel');
  });
});

describe('the outline and buildings under Adjust', () => {
  const garage = read('9-garage.json');
  const house = { estimateId: null, address: '9 Garage Ct' };
  const plate = (o: { trace?: TracedOutline | null; buildings?: AddedBuilding[]; online?: boolean } = {}) =>
    text(
      renderToStaticMarkup(
        <OutlinePlate
          house={house}
          google={garage}
          trace={o.trace ?? null}
          buildings={o.buildings ?? []}
          job="garage"
          overhangIn={12}
          houseFigures={{ floorSqft: 400, excludedSqft: 0, footprintSqft: 0, wallOverhangM: 0 }}
          online={o.online ?? true}
          busy={false}
          building={{ busy: false, note: null }}
          tracer={tracer}
          onPickBuilding={() => undefined}
        />,
      ),
    );
  it("Google's outline, to correct on the photo; Google's other buildings to add, and a tap for another", () => {
    const out = plate();
    expect(out).toContain("Google's outline. Correct the outline on the photo");
    // Each with its floor inside the walls at the overhang: the number it adds once added (review wave 2).
    const offered = [...out.matchAll(/Google also found a building [\d,]+ ft away \(floor about ([\d,]+) sq ft\)\. Add/g)].map((m) => Number(m[1]!.replace(/,/g, '')));
    expect(offered).toEqual(candidateBuildings(garage).map((c) => roundSqft(buildingNumbers({ ring: c.ring }, 12).floorSqft)));
    expect(out).toContain('Tap another building');
  });
  it('traced: by whom, back to Google, and checked on site; a building kept with what it is and the total', () => {
    const ring = startRectangle(garage.center);
    const b: AddedBuilding = { id: 'b1', name: 'Building 2', ring: startRectangle({ lat: garage.center.lat + 0.0003, lng: garage.center.lng }), role: 'garage', from: 'tap', lookupId: 'l2' };
    const out = plate({ trace: { ring, by: 'Eddie', at: '2026-12-01T12:00:00.000Z', checked: false }, buildings: [b] });
    expect(out).toContain('Outline traced on the photo by Eddie. Edit the outline on the photo Use Google\'s outline Its size checked on site');
    expect(out).toMatch(/Building 2 · 1,0\d0 sq ft Remove Garage Living space Leave out/);
    expect(out).toMatch(/This area: house 400 sq ft \+ Building 2 1,0\d0 sq ft = 1,4\d0 sq ft/);
  });
  it('each Add and Remove button says which building (its name starts with the word on it)', () => {
    const b: AddedBuilding = { id: 'b1', name: 'Building 2', ring: startRectangle({ lat: garage.center.lat + 0.0003, lng: garage.center.lng }), role: 'garage', from: 'tap', lookupId: 'l2' };
    const html = renderToStaticMarkup(
      <OutlinePlate house={house} google={garage} trace={null} buildings={[b]} job="garage" overhangIn={12} houseFigures={{ floorSqft: 400, excludedSqft: 0, footprintSqft: 0, wallOverhangM: 0 }} online busy={false} building={{ busy: false, note: null }} tracer={tracer} onPickBuilding={() => undefined} />,
    );
    const labels = [...html.matchAll(/aria-label="([^"]+)"/g)].map((m) => m[1]);
    expect(labels).toContain('Remove Building 2');
    const adds = labels.filter((l) => l!.startsWith('Add '));
    expect(adds).toHaveLength(2);
    expect(new Set(adds).size).toBe(2);
    expect(adds[0]).toMatch(/^Add the building [\d,]+ ft away$/);
  });
  it('no signal: a tap to add a building needs one', () => {
    expect(plate({ online: false })).toContain('No signal. Adding a building by a tap needs a connection.');
  });
});

// Review (wave 2): opening the outline editor and keeping Google's outline is not a trace (nothing
// saved, no "traced by", no house check), and while tracing the house check and the pick bar wait.
describe('kept as it was, and the rest of the screen while tracing', () => {
  const cross = read('3-cross-gable.json');
  const from = traceStart(cross, null);
  const base = { estimateId: null, address: 'x', state: { running: null } as never, result: cross, last: { lookupId: 'l', result: cross, reused: false, lookedUpAt: '2026-12-01T12:00:00Z', pin: null }, picking: 'off' as const, setPicking: () => undefined, start: () => undefined, tracer };
  it("Done with no corner moved keeps Google's outline (nothing saved); a corner moved is saved; sides crossing wait", () => {
    expect(from.keep).toBe("Keep Google's outline");
    expect(traceDone(from.ring, from)).toBe('keep');
    const moved = from.ring.map((p, i) => (i === 0 ? { lat: p.lat + 0.00002, lng: p.lng } : p));
    expect(traceDone(moved, from)).toBe('save');
    const [a, b, c, d] = startRectangle(cross.center);
    expect(traceDone([a!, c!, b!, d!], from)).toBe('wait');
    // An outline traced before, opened and kept: kept as it was. A photo with no outline: the outline drawn is saved.
    const traced = { ring: moved, by: 'Eddie', at: '2026-12-01T12:00:00.000Z', checked: false };
    expect(traceStart(cross, traced).keep).toBe('Keep the outline');
    expect(traceDone(moved, traceStart(cross, traced))).toBe('keep');
    const none = traceStart(photoOnlyResult(place), null);
    expect(none.keep).toBeNull();
    expect(traceDone(none.ring, none)).toBe('save');
  });
  it("the dock says what Done does: Keep Google's outline until a corner moves, then Done", () => {
    const kept = text(renderToStaticMarkup(<TakeoffDock t={{ ...base, tracing: from.ring, tracingFrom: from }} position="sticky">Use</TakeoffDock>));
    expect(kept).toMatch(/ Cancel Keep Google's outline$/);
    const moved = from.ring.map((p, i) => (i === 0 ? { lat: p.lat + 0.00002, lng: p.lng } : p));
    expect(text(renderToStaticMarkup(<TakeoffDock t={{ ...base, tracing: moved, tracingFrom: from }} position="sticky">Use</TakeoffDock>))).toMatch(/ Cancel Done$/);
  });
  it('while tracing, the house check waits (tracing is the check): no Right house, no Tap the right roof', async () => {
    const { ConfidenceRow } = await import('./ConfidenceRow');
    const { roofConfidence } = await import('@/lib/roof/confidence');
    const { roofFigures } = await import('@/lib/roof/lookup');
    const r = photoOnlyResult(place);
    const confidence = roofConfidence(r, { confirmed: false, typed: '25 No Roof Ln', overhangIn: 12 });
    const f = roofFigures(r, { overhangIn: 12, excluded: [], unmatchedOut: false });
    const row = (tracing: boolean, needsConfirm: boolean) =>
      text(renderToStaticMarkup(<ConfidenceRow result={r} f={f} job="attic" confidence={confidence} needsConfirm={needsConfirm} tracing={tracing} confirmed={false} picking="off" busy={false} onPick={() => undefined} onConfirm={() => undefined} />));
    const tracing = row(true, true);
    expect(tracing).not.toContain('Right house');
    expect(tracing).not.toContain('Tap the right roof');
    expect(tracing).not.toContain('Is this the right house?');
    // No roof data, not tracing yet: the takeoff doesn't ask (tracing it is the check), though another roof can still be tapped.
    const before = row(false, false);
    expect(before).not.toContain('Right house');
    expect(before).not.toContain('Is this the right house?');
    expect(before).toContain('Wrong house? Tap the right roof');
    expect(row(false, true)).toContain('Right house');
  });
  it('no roof data: the status says so (not "Found the roof"), and Adjust says the outline being traced, not "Footprint 0 sq ft"', async () => {
    const { adjustSummary } = await import('./AdjustPlate');
    const { roofFigures } = await import('@/lib/roof/lookup');
    const r = photoOnlyResult(place);
    expect(statusText({ running: null, last: { lookupId: '', result: r, reused: false, lookedUpAt: '2026-12-01T12:00:00Z', pin: null } }, 'the house')).toBe('No roof data here: trace the outline on the photo.');
    const f = roofFigures(r, { overhangIn: 12, excluded: [], unmatchedOut: false });
    expect(adjustSummary(r, f, startRectangle(place.point))).toBe('Eaves 12" · Outline 1,160 sq ft · 138 ft around');
    expect(adjustSummary(r, f)).toBe('Eaves 12" · No outline yet');
  });
  it('picking the right roof waits while tracing', () => {
    expect(nextPick(null, 'tap', undefined, 'l', true)).toBeNull();
    expect(nextPick(null, 'tap', undefined, 'l', false)).toEqual({ lookupId: 'l', at: 'tap', mode: 'house' });
    expect(nextPick({ lookupId: 'l', at: 'tap', mode: 'building' }, { lat: 1, lng: 2 }, undefined, 'l', false)).toEqual({ lookupId: 'l', at: { lat: 1, lng: 2 }, mode: 'building' });
    expect(nextPick({ lookupId: 'l', at: 'tap', mode: 'house' }, 'off', undefined, 'l', false)).toBeNull();
  });
});

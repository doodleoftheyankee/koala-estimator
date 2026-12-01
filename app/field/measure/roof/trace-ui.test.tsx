// Tracing the outline on the photo and other buildings (P2-B), drawn without a browser: the editor
// with a handle on every corner (each a keyboard button), each side's length and the size; the dock
// while tracing (Done waits while the sides cross); and the outline and buildings under Adjust.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { compactTakeoff, takeoffSchema, type RoofResult } from '@/lib/roof/lookup';
import { photoOnlyResult, startRectangle, type TracedOutline } from '@/lib/roof/trace';
import type { AddedBuilding } from '@/lib/roof/buildings';
import { OutlineEditor } from './OutlineEditor';
import { OutlinePlate } from './OutlinePlate';
import { TakeoffDock } from './ReadoutDock';
import type { Tracer } from './useTakeoff';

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
          houseSqft={400}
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
    expect(out.match(/Google also found a building [\d,]+ ft away \(about [\d,]+ sq ft\)\. Add/g)?.length).toBe(2);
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
      <OutlinePlate house={house} google={garage} trace={null} buildings={[b]} job="garage" overhangIn={12} houseSqft={400} online busy={false} building={{ busy: false, note: null }} tracer={tracer} onPickBuilding={() => undefined} />,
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

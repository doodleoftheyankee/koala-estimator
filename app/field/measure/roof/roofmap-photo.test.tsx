// The photo under the roof lines (P2-C), drawn without a browser: Google's own photo (contract 1.3)
// is the base, placed by its outer edges on the map photo's frame; a v1.2 answer has the map photo
// alone. The frame says which (data-base), and the source line gives that photo's date.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { compactTakeoff, MAP_SIZE, takeoffSchema, type RoofResult } from '@/lib/roof/lookup';
import { mapShapes } from '@/lib/roof/draw';
import { defaultRoles, roofStructures } from '@/lib/roof/structures';
import type { RoofLookup } from '@/lib/offline/roofLookup';
import { RoofMap } from './RoofMap';
import { SourceLine } from './ReadoutDock';

const dir = join(process.cwd(), 'lib', 'roof', '__fixtures__', 'roof-takeoff');
const read = (file: string): RoofResult => compactTakeoff(takeoffSchema.parse(JSON.parse(readFileSync(join(dir, file), 'utf8'))));

function map(r: RoofResult) {
  const structures = roofStructures(r);
  return renderToStaticMarkup(
    <RoofMap
      result={r}
      excluded={r.defaultExcluded}
      structures={structures}
      roles={defaultRoles(r, structures)}
      overhangIn={12}
      layer="faces"
      onLayer={() => undefined}
      picking="off"
      showPin={false}
      numbered={new Set()}
      highlight={null}
      onTap={() => undefined}
      onFace={() => undefined}
    />,
  );
}

const last: RoofLookup = { lookupId: 'x', result: read('1-gable.json'), reused: false, lookedUpAt: '2026-12-01T12:00:00Z', pin: null };

describe('the photo under the roof lines', () => {
  it("is Google's own photo when the lookup brought one, placed by its outer edges over the map photo", () => {
    const r = read('v1.3/9-garage.json');
    const html = map(r);
    expect(html).toContain('data-base="solar"');
    const img = /<img[^>]*data-testid="roof-orthophoto"[^>]*>/.exec(html)?.[0] ?? '';
    expect(img).toContain(`src="${r.photo!.src.slice(0, 40)}`);
    const box = mapShapes(r, []).photo!;
    const pct = (v: number) => `${(v / MAP_SIZE) * 100}%`;
    expect(img).toContain(`left:${pct(box.x0)};top:${pct(box.y0)};width:${pct(box.x1 - box.x0)};height:${pct(box.y1 - box.y0)}`);
    // The map photo is still there, first, behind it (for the rest of the lot and picking another roof).
    expect(html.indexOf('alt="Aerial photo of 9 Garage Ct')).toBeGreaterThan(-1);
    expect(html.indexOf('alt="Aerial photo of 9 Garage Ct')).toBeLessThan(html.indexOf('data-testid="roof-orthophoto"'));
  });

  it('is the map photo alone for a v1.2 answer', () => {
    const html = map(read('3-cross-gable.json'));
    expect(html).toContain('data-base="map"');
    expect(html).not.toContain('roof-orthophoto');
    expect(html).toContain('alt="Aerial photo of 3 Cross Gable Ct');
  });
});

describe('the source line', () => {
  const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ').trim();

  it("gives the date of the photo on screen: Google's own photo's, or none for the map photo", () => {
    const r = read('v1.3/9-garage.json');
    expect(text(renderToStaticMarkup(<SourceLine result={r} last={{ ...last, result: r }} busy={false} onNewLookup={() => undefined} />))).toMatch(/^Aerial photo · May 2024 · Looked up /);
    expect(text(renderToStaticMarkup(<SourceLine result={r} last={{ ...last, result: r }} busy={false} onNewLookup={() => undefined} shown="map" />))).toMatch(
      /^Aerial photo · date unknown · measured on May 2024 imagery · Looked up /,
    );
    const v12 = read('3-cross-gable.json');
    expect(text(renderToStaticMarkup(<SourceLine result={v12} last={{ ...last, result: v12 }} busy={false} onNewLookup={() => undefined} />))).toMatch(
      /^Aerial photo · date unknown · measured on May 2024 imagery · Looked up /,
    );
  });
});

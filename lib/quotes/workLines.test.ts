// The customer's proposal page numbers the chosen option's lines like the house drawing (app/q/[token]):
// each line of work by its area and words as Koala's pricing writes them, a job line (travel, a minimum,
// a price change) with no number. Made-up quotes only.
import { describe, expect, it } from 'vitest';
import { priceEstimate } from '@/lib/pricing';
import { coefficients, snapshot } from '@/lib/pricing/__fixtures__/seed';
import { newArea, newDraft, toEstimateInput } from '@/lib/sync/draft';
import type { QuoteOptionDoc } from './model';
import { quoteHouse, quoteWorkLines } from './workLines';

type Item = QuoteOptionDoc['items'][number];
const work = (areaName: string, description: string, price = 100): Item => ({ kind: 'work', areaName, description, price });

describe('where a line of a Koala quote goes on the house (areaName + description, as the pricing writes them)', () => {
  it.each([
    ['Attic', 'Blown Cellulose to R-49 (~12.2" added), 1,000 sq ft', 'attic', 'Attic insulation'],
    ['Attic', 'Blown Fiberglass to R-60 (~18" added), 1,000 sq ft', 'attic', 'Attic insulation'],
    ['Attic', 'Fiberglass Batts to R-38 (R-30 batts, 9.5 in thick), 800 of 1,000 sq ft', 'attic', 'Attic insulation'],
    ['Attic', 'Air sealing of top plates, penetrations and bypasses (1,000 sq ft)', 'air_sealing', 'Air sealing'],
    ['Attic', 'Remove and dispose of existing insulation (1,000 sq ft)', 'attic', null],
    ['Exterior walls', 'Blown Cellulose to R-13 (fills the 3.5 in cavity), 1,200 sq ft', 'walls', null],
    ['Exterior walls', 'Air sealing of gaps around outlets, windows, doors and penetrations (1,200 sq ft)', 'walls', null],
    ['Crawlspace', 'Closed-Cell Spray Foam to R-13 (~2" added), 400 sq ft', 'crawl_space', null],
    ['Crawlspace', 'Air sealing of the rim, penetrations and gaps in the floor above (400 sq ft)', 'crawl_space', null],
    ['Basement rim joist', 'Closed-Cell Spray Foam to R-13 (~2" added), 130 sq ft', 'rim_joist', null],
    ['Garage', 'Fiberglass Batts to R-30 (R-30 batts, 9.5 in thick), 400 sq ft', 'garage', null],
    ['Attic over garage', 'Blown Cellulose to R-38 (~10" added), 500 sq ft', 'garage', null],
    ['Bonus room kneewalls', 'Fiberglass Batts to R-13, 200 sq ft', 'kneewall', null],
  ])('%s: "%s" is on the %s', (area, description, spot, spotName) => {
    const [line] = quoteWorkLines([work(area, description)]);
    expect(line!.spot).toBe(spot);
    expect(line!.spotName).toBe(spotName);
    expect(line!.n).toBe(1);
  });

  it('a line that does not say a place the drawing has is still numbered, with no marker', () => {
    const { lines, markers, legend } = quoteHouse([work('Commercial area', 'Open-Cell Spray Foam to R-21, 2,000 sq ft'), work('Attic', 'Blown Cellulose to R-49 (~12" added), 1,000 sq ft')]);
    expect(lines.map((l) => [l.n, l.spot])).toEqual([
      [1, null],
      [2, 'attic'],
    ]);
    expect(markers).toEqual([{ n: 2, spot: 'attic', slot: 0 }]);
    expect(legend.map((l) => [l.numbers.join(','), l.label, l.drawn])).toEqual([
      ['1', 'Commercial area', false],
      ['2', 'Attic insulation', true],
    ]);
  });
});

describe('a quote line is on the drawing only where its area or its words name a place: never guessed from the material alone', () => {
  it.each([
    ['Commercial area', 'Blown Fiberglass to R-30 (~12" added), 500 sq ft'],
    ['Shop office', 'Blown Fiberglass to R-30 (~4.4" added), 300 sq ft'],
    ['Warehouse mezzanine', 'Blown Fiberglass to R-30'],
    ['Commercial area', 'Loose fill cellulose, 800 sq ft'],
    ['Shop office', 'Dense pack cellulose, 400 sq ft'],
    ['Commercial area', 'Air sealing, 500 sq ft'],
  ])('%s: "%s" keeps its number, with no marker and no "Attic insulation"', (area, description) => {
    const { lines, markers, legend } = quoteHouse([work(area, description)]);
    expect([lines[0]!.n, lines[0]!.spot, lines[0]!.spotName]).toEqual([1, null, null]);
    expect(markers).toEqual([]);
    expect(legend.map((c) => [c.label, c.drawn])).toEqual([[area, false]]);
  });

  it('a commercial area is on no spot in any option: Good\'s blown fiberglass no more than Better\'s open cell or Best\'s closed cell', () => {
    const d = newDraft(new Date('2026-10-20T12:00:00Z'));
    d.areas = [{ ...newArea('commercial'), sqft: 500 }];
    const priced = priceEstimate(toEstimateInput(d), snapshot, coefficients);
    const good = priced.options.find((o) => o.tier === 'good')!;
    expect(good.customerItems.some((i) => /blown/i.test(i.description) && i.areaName === 'Commercial area')).toBe(true);
    for (const o of priced.options) {
      const { lines, markers, legend } = quoteHouse(o.customerItems);
      const work = lines.filter((l) => l.kind === 'work');
      expect(work.length, o.tier).toBeGreaterThan(0);
      expect(work.map((l) => [o.tier, l.spot, l.spotName]), o.tier).toEqual(work.map(() => [o.tier, null, null]));
      expect(markers, o.tier).toEqual([]);
      expect(legend.some((c) => c.drawn || c.label === 'Attic insulation'), o.tier).toBe(false);
    }
  });

  it('the area names the place, so the same words are on the drawing at a place the drawing has', () => {
    expect(quoteWorkLines([work('Attic', 'Blown Fiberglass to R-30 (~12" added), 500 sq ft')])[0]!.spot).toBe('attic');
    expect(quoteWorkLines([work('Exterior walls', 'Dense pack cellulose, 400 sq ft')])[0]!.spot).toBe('walls');
    expect(quoteWorkLines([work('Garage', 'Blown Fiberglass to R-30 (~12" added), 500 sq ft')])[0]!.spot).toBe('garage');
    expect(quoteWorkLines([work('Main house', 'Air sealing of top plates, penetrations and bypasses (1,000 sq ft)')])[0]!.spot).toBe('air_sealing');
  });
});

describe('the numbers: each line of work from 1, in the quote\'s order; job lines none', () => {
  it('travel and setup, a minimum job charge and a price change are job lines: no number, no spot', () => {
    const items: Item[] = [
      work('Attic', 'Remove and dispose of existing insulation (1,000 sq ft)', 1600),
      work('Attic', 'Blown Cellulose to R-49 (~12" added), 1,000 sq ft', 2400),
      work('Attic', 'Air sealing of top plates, penetrations and bypasses (1,000 sq ft)', 900),
      { kind: 'travel', areaName: '', description: 'Travel and setup', price: 150 },
      { kind: 'minimum', areaName: '', description: 'Minimum job charge', price: 50 },
      { kind: 'adjustment', areaName: '', description: 'Price adjustment', price: -95 },
    ];
    const { lines, markers, legend } = quoteHouse(items);
    expect(lines.map((l) => l.n)).toEqual([1, 2, 3, null, null, null]);
    expect(lines.slice(3).every((l) => l.spot === null && l.area === null)).toBe(true);
    // The same words and amounts, in the same order: nothing renamed, nothing added up.
    expect(lines.map((l) => [l.description, l.price])).toEqual(items.map((i) => [i.description, i.price]));
    expect(markers).toEqual([
      { n: 1, spot: 'attic', slot: 0 },
      { n: 2, spot: 'attic', slot: 1 },
      { n: 3, spot: 'air_sealing', slot: 0 },
    ]);
    // Taking the old insulation out and insulating share the attic: the place is named, not "Attic insulation".
    expect(legend.map((l) => [l.numbers.join(','), l.label])).toEqual([
      ['1,2', 'Attic'],
      ['3', 'Air sealing'],
    ]);
  });

  it('a quote sent before item kinds existed: every line with an area is work, numbered; one with none is a job line', () => {
    const legacy = [
      { areaName: 'Attic', description: 'Blown Cellulose to R-49 (~12" added), 1,000 sq ft', price: 2400 },
      { areaName: 'Basement rim joist', description: 'Closed-Cell Spray Foam to R-13 (~2" added), 130 sq ft', price: 800 },
      { areaName: '', description: 'Travel and setup', price: 150 },
    ] as Item[];
    expect(quoteWorkLines(legacy).map((l) => [l.n, l.kind, l.spot])).toEqual([
      [1, 'work', 'attic'],
      [2, 'work', 'rim_joist'],
      [null, 'job', null],
    ]);
  });

  it('the markers follow the option chosen: each tier draws its own lines', () => {
    const d = newDraft(new Date('2026-10-20T12:00:00Z'));
    d.areas = [
      { ...newArea('attic'), sqft: 1000, currentR: 19 },
      { ...newArea('rim_joist'), sqft: 130 },
    ];
    const priced = priceEstimate(toEstimateInput(d), snapshot, coefficients);
    const byTier = Object.fromEntries(priced.options.map((o) => [o.tier, quoteHouse(o.customerItems)]));
    for (const o of priced.options) {
      const { lines, markers } = byTier[o.tier]!;
      // Every numbered line on a spot has exactly one marker with its number, and no marker has no line.
      expect(markers.map((m) => m.n)).toEqual(lines.filter((l) => l.n !== null && l.spot !== null).map((l) => l.n));
      expect(markers.some((m) => m.spot === 'rim_joist')).toBe(true);
    }
    const shapes = new Set(priced.options.map((o) => JSON.stringify(byTier[o.tier]!.markers)));
    expect(shapes.size, 'the options do not all draw the same markers').toBeGreaterThan(1);
  });
});

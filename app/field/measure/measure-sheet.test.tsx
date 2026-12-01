// The Measure sheet drawn without a browser (P1-E): no warning on a new measurement, what is left
// to finish on one started before, the short pitch note, the satellite's numbers, and the custom
// grid's instruction box that keeps the grid from moving. Dragging, holding and tapping on the grid
// are in the end-to-end run (tests/e2e/run.mjs); the geometry is in lib/measure/sketch.test.ts.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { newMeasurement, newMeasurementFor, type Measurement } from '@/lib/measure/measure';
import type { AreaDraft } from '@/lib/sync/draft';
import { MeasureSheet } from './MeasureSheet';
import { ShapeEditor } from './ShapeEditor';

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
const area = { id: 'a1', name: 'Attic', jobType: 'attic' } as AreaDraft;
const noop = () => {};
const sheet = (m: Measurement, satellite: Parameters<typeof MeasureSheet>[0]['satellite'] = null, focusField: Parameters<typeof MeasureSheet>[0]['focusField'] = null) =>
  renderToStaticMarkup(<MeasureSheet area={area} measurement={m} onChange={noop} onRemove={noop} onClose={noop} satellite={satellite} focusField={focusField} />);
const SAT = { footprintSqft: 2340, rise: 6, pitch: '6/12', text: 'Satellite: footprint 2,340 · pitch 6/12' };

describe('Measure: warnings only once there is something to warn about', () => {
  it('a new measurement opens with no warning, though nothing is measured yet', () => {
    const html = sheet(newMeasurement('attic'));
    expect(html).not.toContain('data-testid="measure-errors"');
    expect(text(html)).not.toMatch(/Enter [AB] \(/);
    expect(text(html)).toContain('Done');
  });

  it('a measurement started before opens with what is left to finish', () => {
    const html = sheet({ ...newMeasurement('attic'), shape: { kind: 'rect', dims: { A: '40' } } });
    expect(html).toContain('data-testid="measure-errors"');
    expect(text(html)).toContain('Enter B (depth).');
  });

  it('"Finish measuring" opens with everything left to finish', () => {
    expect(text(sheet(newMeasurement('walls'), null, 'wallHeight'))).toContain('Enter the average wall height.');
  });

  it('a pitch out of range: the short note under the box, the full reason in the list', () => {
    const m: Measurement = { ...newMeasurement('attic'), mode: 'roofline', shape: { kind: 'rect', dims: { A: '40', B: '30' } }, pitch: '99' };
    const t = text(sheet(m));
    expect(t).toContain('Pitch must be 0-24/12 or 0-63°');
    expect(t).toContain('Pitch "99" would be 99/12, steeper than 24/12.');
    // The labels the end-to-end run finds the boxes by.
    expect(t).toContain('Roof pitch (rise / 12 or degrees)');
  });

  it('a good pitch shows its factor under the box instead', () => {
    const m: Measurement = { ...newMeasurement('attic'), mode: 'roofline', shape: { kind: 'rect', dims: { A: '40', B: '30' } }, pitch: '6/12' };
    const t = text(sheet(m));
    expect(t).toContain('Pitch factor ×1.118');
    expect(t).not.toContain('Pitch must be');
    expect(t).toContain('Use 1,342 sq ft');
  });

  it('the walls boxes keep their labels', () => {
    const t = text(sheet({ ...newMeasurement('walls'), perimeter: '180' }));
    expect(t).toContain('Total wall length (optional)');
    expect(t).toContain('Average wall height');
  });
});

describe('Measure with the estimate\'s satellite lookup', () => {
  it('shows the footprint and the main pitch, and offers the pitch on the Roofline', () => {
    const html = sheet(newMeasurementFor('attic', 'deck'), SAT);
    const t = text(html);
    expect(t).toContain('Satellite: footprint 2,340 · pitch 6/12');
    expect(t).toContain('Use 6/12 from the satellite');
    expect(html).toMatch(/role="radio" aria-checked="true"[^>]*>(<[^>]+>)*Roofline/);
  });

  it('no pitch chip once the box holds the satellite pitch, and none without a lookup', () => {
    expect(text(sheet({ ...newMeasurementFor('attic', 'deck'), pitch: '6/12' }, SAT))).not.toContain('from the satellite');
    expect(text(sheet(newMeasurementFor('attic', 'deck')))).not.toContain('Satellite');
  });
});

describe('the custom grid', () => {
  const custom = (points: Array<[number, number]>, closed = false) =>
    renderToStaticMarkup(<ShapeEditor shape={{ kind: 'custom', dims: {}, custom: { points, closed, sides: points.map(() => '') } }} onChange={noop} />);

  it('every instruction sits in one box (the longest sets its height), and only the current one shows', () => {
    const html = custom([]);
    const says = [...html.matchAll(/<p [^>]*class="col-start-1 row-start-1[^"]*"/g)];
    expect(says).toHaveLength(4);
    expect(html.match(/data-grid-says="(\w+)"/)?.[1]).toBe('start');
    expect(custom([[4, 4]]).match(/data-grid-says="(\w+)"/)?.[1]).toBe('drawing');
    expect(custom([[4, 4], [20, 4], [20, 20]], true).match(/data-grid-says="(\w+)"/)?.[1]).toBe('closed');
  });

  it('warns while drawing an outline whose sides cross', () => {
    const html = custom([[2, 2], [12, 12], [12, 2], [2, 12]]);
    expect(html.match(/data-grid-says="(\w+)"/)?.[1]).toBe('crossed');
    expect(text(html)).toContain("These sides cross. Drag a corner or tap Undo so they don't.");
  });

  it('the grid takes no text selection or long-press menu, and counts its corners', () => {
    const html = custom([[4, 4], [20, 4]]);
    expect(html).toMatch(/data-testid="shape-grid" data-corners="2"/);
    expect(html).toMatch(/class="[^"]*select-none[^"]*"/);
    expect(html).toContain('-webkit-touch-callout:none');
  });
});

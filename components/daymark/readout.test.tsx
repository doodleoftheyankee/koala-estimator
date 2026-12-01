// Live readouts (./Readout) and the dock that carries them (./Dock): each reading is announced
// politely and whole, the flash is off under reduced motion, and the numbers sit outside the
// "Actions" region (they are what the action uses, not an action).
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { deltaText, flashClass, ReadoutCellView, ReadoutStrip, type ReadoutCell } from './Readout';
import { Dock } from './Dock';
import { ReadoutTiles } from './choice';

const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const floor: ReadoutCell = { key: 'floor', label: 'Attic floor', value: 1970, text: '1,970', unit: 'sq ft' };

describe('a live reading', () => {
  it('is its own polite live region, read whole: label, number and unit', () => {
    const out = html(<ReadoutCellView cell={floor} delta={null} flashKey={0} reducedMotion={false} />);
    expect(out).toContain('aria-live="polite"');
    expect(out).toContain('aria-atomic="true"');
    expect(out).not.toContain('role="status"'); // the takeoff's status line stays the only one
    const text = out.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    expect(text).toBe('Attic floor 1,970 sq ft');
  });

  it('flashes after a change, but not under reduced motion', () => {
    const moved = html(<ReadoutCellView cell={floor} delta={-260} flashKey={1} reducedMotion={false} />);
    expect(moved).toContain('dm-flash');
    expect(moved).toContain('motion-reduce:animate-none');
    const still = html(<ReadoutCellView cell={floor} delta={-260} flashKey={1} reducedMotion />);
    expect(still).not.toContain('dm-flash');
    // The change itself still shows (not announced twice: the chip is hidden from screen readers).
    expect(still).toContain('−260');
    expect(still).toMatch(/aria-hidden="true"[^>]*>−260</);
    expect(flashClass(true, true)).toBeNull();
    expect(flashClass(false, false)).toBeNull();
  });

  it('does not flash when it first shows', () => {
    expect(html(<ReadoutCellView cell={floor} delta={null} flashKey={0} reducedMotion={false} />)).not.toContain('dm-flash');
  });

  it('shows a range under a rough number, the number itself unchanged', () => {
    const out = html(<ReadoutCellView cell={{ ...floor, range: '1,670–2,270' }} delta={null} flashKey={0} reducedMotion={false} />);
    expect(out).toContain('1,970');
    expect(out).toContain('1,670–2,270');
  });

  it('says a change with its sign: a true minus, commas', () => {
    expect(deltaText(90)).toBe('+90');
    expect(deltaText(-260)).toBe('−260');
    expect(deltaText(-1260.4)).toBe('−1,260');
  });

  it('a strip draws every reading, each live', () => {
    const out = html(
      <ReadoutStrip
        cells={[
          floor,
          { key: 'deck', label: 'Roof deck', value: 2170, text: '2,170', unit: 'sq ft' },
          { key: 'pitch', label: 'Pitch', value: null, text: '6/12' },
        ]}
      />,
    );
    expect(out.match(/aria-live="polite"/g)).toHaveLength(3);
    for (const bit of ['data-gauge="floor"', 'data-gauge="deck"', 'data-gauge="pitch"', '1,970', '2,170', '6/12']) expect(out).toContain(bit);
    expect(out).not.toContain('dm-flash');
  });
});

describe('a dock with live numbers', () => {
  it('puts the numbers above the action, outside the Actions region', () => {
    const out = html(
      <Dock readout={<ReadoutStrip cells={[floor]} />} note="Fills Square feet.">
        <button type="button">Use 1,970 sq ft</button>
      </Dock>,
    );
    const region = out.indexOf('role="region"');
    expect(region).toBeGreaterThan(-1);
    expect(out.indexOf('data-gauge="floor"')).toBeLessThan(region);
    expect(out.slice(region)).toContain('Use 1,970 sq ft');
    expect(out.slice(region)).not.toContain('data-gauge');
    expect(out).toContain('data-dock');
  });

  it('without numbers it is the same single region as before', () => {
    const out = html(
      <Dock>
        <button type="button">Save</button>
      </Dock>,
    );
    expect(out.startsWith('<div role="region" aria-label="Actions"')).toBe(true);
    expect(out).not.toContain('data-dock');
  });

  it('dense readout tiles keep the radio names and put the number with its unit', () => {
    const out = html(
      <ReadoutTiles
        label="Which number to use"
        value="floor"
        onChange={() => undefined}
        size="m"
        options={[
          { value: 'floor', label: 'Attic floor', meaning: 'Blown-in', gauge: '1,970', unit: 'sq ft' },
          { value: 'deck', label: 'Roof deck', meaning: 'Spray foam', gauge: '2,170', unit: 'sq ft' },
        ]}
      />,
    );
    expect(out).toContain('aria-label="Which number to use"');
    expect(out.match(/role="radio"/g)).toHaveLength(2);
    expect(out).toContain('text-[30px]');
    expect(out).not.toContain('text-[56px]');
    // Number, unit, then the short meaning.
    expect(out.indexOf('1,970')).toBeLessThan(out.indexOf('Blown-in'));
  });
});

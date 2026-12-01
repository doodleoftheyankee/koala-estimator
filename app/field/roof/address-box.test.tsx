// The Roof lookup page's address box as an ARIA combobox (P1-C), drawn without a browser: the input
// is the combobox, the suggestions are a listbox beside it (outside the box's label, so they never
// become part of its name), and nothing is listed until the estimator types. Made-up addresses.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { AddressSuggestion } from '@/lib/roof/suggest';
import { AddressBox } from './AddressBox';

const SUGGESTIONS: AddressSuggestion[] = [
  { address: '12 Elkton Rd, Newark, DE 19711', from: 'Estimate · Pat Example', kind: 'estimate' },
  { address: '3 Cross Gable Ct, Newark, DE 19711', from: 'Looked up today 1:00 PM', kind: 'lookup' },
];

const box = (value: string, open: boolean, error: string | null = null) =>
  renderToStaticMarkup(
    <AddressBox value={value} onChange={() => undefined} error={error} hint="The street and town, or the whole address with the ZIP." suggestions={SUGGESTIONS} inputRef={null} open={open} onOpen={() => undefined} />,
  );

describe('the address box', () => {
  it('is a combobox that controls a listbox of suggestions, closed until the estimator types', () => {
    const html = box('12 E', false);
    expect(html).toMatch(/<input[^>]*role="combobox"/);
    expect(html).toMatch(/<input[^>]*aria-autocomplete="list"/);
    expect(html).toMatch(/<input[^>]*aria-expanded="false"/);
    expect(html).toMatch(/<input[^>]*autoComplete="street-address"|<input[^>]*autocomplete="street-address"/);
    const controls = /aria-controls="([^"]+)"/.exec(html)![1]!;
    expect(html).toContain(`id="${controls}" role="listbox" aria-label="Suggestions" hidden=""`);
    expect(html).not.toContain('role="option"');
  });

  it('lists the matching houses, each with where it comes from, outside the label', () => {
    const html = box('12 E', true);
    expect(html).toMatch(/<input[^>]*aria-expanded="true"/);
    const options = [...html.matchAll(/<li[^>]*role="option"[^>]*>([\s\S]*?)<\/li>/g)].map((m) => m[1]!.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
    expect(options).toEqual(['12 Elkton Rd, Newark, DE 19711 Estimate · Pat Example']);
    expect(html).toContain('1 suggestion. Use the arrow keys to choose.');
    // The label (with the hint) closes before the list starts.
    expect(html.indexOf('</label>')).toBeLessThan(html.indexOf('role="listbox"'));
  });

  it('nothing listed for the address already in the box', () => {
    expect(box('12 Elkton Rd, Newark, DE 19711', true)).not.toContain('role="option"');
  });

  // Open issue 6 (wave 1): the hint was inside the box's label, so its name was "Address The street
  // and town, …". The label is just "Address"; the hint (or what to add) describes the box.
  it('is named "Address" alone; the hint, or what to add, describes it', () => {
    for (const error of [null, 'Add the town or ZIP.']) {
      const html = box('3 Cross Gable Ct', false, error);
      const label = /<label[^>]*>([\s\S]*?)<\/label>/.exec(html)![1]!;
      expect(label.replace(/<input[^>]*>/g, '').replace(/<[^>]+>/g, '').trim()).toBe('Address');
      const described = /<input[^>]*aria-describedby="([^"]+)"/.exec(html)![1]!;
      const said = new RegExp(`id="${described}"[^>]*>([\\s\\S]*?)</p>`).exec(html)![1]!.replace(/<[^>]+>/g, '');
      expect(said).toBe(error ?? 'The street and town, or the whole address with the ZIP.');
    }
  });

  it('says what to add in place of the hint, and marks the box invalid', () => {
    const html = box('3 Cross Gable Ct', false, 'Add the town or ZIP.');
    expect(html).toContain('Add the town or ZIP.');
    expect(html).not.toContain('The street and town, or the whole address with the ZIP.');
    expect(html).toMatch(/<input[^>]*aria-invalid="true"/);
  });
});

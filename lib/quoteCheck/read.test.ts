// Reading a ServiceMinder line into measured work: the shapes the franchise writes, and every shape
// that is not safe to read (never a guess). Made-up lines.
import { describe, expect, it } from 'vitest';
import { readLine, wordsHash } from './read';
import type { QuoteLine, WorkReading } from './types';

const line = (part: string, description: string | null, over: Partial<QuoteLine> = {}): QuoteLine => ({
  proposalId: 1, lineNo: 0, lineId: null, part, description, notes: null, quantity: 1, total: 1000, reads: null, changeOrder: false, ...over,
});
const work = (l: QuoteLine): WorkReading => {
  const r = readLine(l);
  if (r.type !== 'work') throw new Error(`read as ${r.type}`);
  return r;
};
const BOILER = 'Install fiberglass blown-in insulation to achieve up to R-49. ';

describe('blown-in insulation', () => {
  it.each([
    ['Fiberglass', `${BOILER}Adding on average R-30 to existing. 1320SqFt total`, 1320, 30, '1320SqFt', 'Adding on average R-30'],
    ['Fiberglass', '1740SqFt adding on average R-38', 1740, 38, '1740SqFt', 'adding on average R-38'],
    ['Blown-In Insulation - Fiberglass', `${BOILER}Adding on average R-49 to removed attic space 1380SQFT`, 1380, 49, '1380SQFT', 'Adding on average R-49'],
    ['Cellulose', 'Adding an average of R-30 to existing 1386SqFt', 1386, 30, '1386SqFt', 'Adding an average of R-30'],
    ['Fiberglass', 'Adding R-30 to 1042SQFT', 1042, 30, '1042SQFT', 'Adding R-30'],
    ['Fiberglass', 'Adding R-30 - 1,320 SF', 1320, 30, '1,320 SF', 'Adding R-30'],
    ['Fiberglass', 'Adding approx. R-19 to existing R-11. 1,050 square feet', 1050, 19, '1,050 square feet', 'Adding approx. R-19'],
  ])('%s: %s', (part, words, size, r, sizeWords, rWords) => {
    const x = work(line(part, words));
    expect(x.problem).toBeNull();
    expect(x.size).toEqual({ value: size, unit: 'sqft', words: sizeWords, from: 'words' });
    expect(x.addedR).toEqual({ value: r, words: rWords, from: 'words' });
    expect(x.place).toBe('attic');
    expect(x.product).toBe(part === 'Cellulose' ? 'cellulose' : 'fiberglass_blown');
  });

  it('the "achieve up to R-49" sentence is never the R added', () => {
    const x = work(line('Fiberglass', `${BOILER}Installed to attic floored areas. Estimated 1513SQFT total`));
    expect(x.size?.value).toBe(1513);
    expect(x.addedR).toBeNull();
    expect(x.problem?.code).toBe('no_depth');
    expect(work(line('Fiberglass', 'Adding insulation to reach R-49. 900SQFT')).problem?.code).toBe('no_depth');
  });

  it('inches added are read when no R is written', () => {
    const x = work(line('Fiberglass', 'Adding 10 inches over the attic. 900SQFT'));
    expect([x.problem, x.inches?.value]).toEqual([null, 10]);
  });

  it.each([
    ['382 SQFT of lower attic. Also adding R-30 to 1042SQFT', 'more_than_one_size'],
    ['580SQFT of open attic adding R-30, dense pack of 610SQFT of floored attic. Total of 1190SQFT', 'dense_pack'],
    ['Dense pack the slopes, adding R-30 300SQFT', 'dense_pack'],
    ['Adding on average R-30 to multiple attic spaces 1500SQFT total', 'many_areas'],
    ['Adding R-30 to both attics 1500SQFT', 'many_areas'],
    ['Adding R-30 to 382 SQFT of lower attic. Also the upper attic', 'many_areas'],
    ['Adding on average R-30 to existing', 'no_size'],
    ['Adding R-30 to 1200-1400 SQFT', 'size_not_clear'],
    ['Adding R-30 to a 20x30 SQFT attic', 'size_not_clear'],
    ['Adding R-30, 1 bag per 40 sqft', 'size_not_clear'],
    ['Adding R-30. 600SQFT front, 600SQFT back', 'more_than_one_size'],
    ['Adding R-30 to R-38 in the attic 900SQFT', 'depth_not_clear'],
    ['Adding R-30 front and adding R-38 back 900SQFT', 'depth_not_clear'],
    ['Adding R-13 in the exterior walls 900SQFT', 'walls'],
    ['Install R-19 batts 900SQFT', 'part_and_words_differ'],
    ['Adding R-30 to 1.2 SQFT', 'size_not_clear'],
    [null, 'no_size'],
  ])('not safe to read: %s', (words, code) => {
    const x = work(line('Fiberglass', words));
    expect(x.problem?.code).toBe(code);
    expect(x.problem?.text).toMatch(/^[A-Z“].*\.$/);
  });

  it('existing batts and knee walls in the attic do not stop a good line', () => {
    expect(work(line('Fiberglass', 'Adding R-30 over existing batts in the attic 900SQFT')).problem).toBeNull();
    expect(work(line('Fiberglass', 'Adding R-30 to the attic behind the knee walls 300SQFT')).problem).toBeNull();
  });
});

describe('the size as the quantity', () => {
  it('2,750 at 2.00 is 2,750 sq ft', () => {
    const x = work(line('Insulation Removal and Disposal', 'Remove old insulation', { quantity: 2750, total: 5500 }));
    expect([x.kind, x.size, x.problem]).toEqual(['removal', { value: 2750, unit: 'sqft', words: 'Quantity 2,750', from: 'quantity' }, null]);
  });
  it('never when the words say another size, nor for a small quantity', () => {
    expect(work(line('Cellulose', 'Adding R-30 1000SQFT', { quantity: 2750 })).problem?.code).toBe('more_than_one_size');
    expect(work(line('Cellulose', 'Adding R-30 1000SQFT', { quantity: 1000 })).size?.value).toBe(1000);
    expect(work(line('Cellulose', 'Adding R-30 1000SQFT', { quantity: 2 })).problem?.code).toBe('size_not_clear');
    expect(work(line('Cellulose', 'Adding R-30', { quantity: 20 })).problem?.code).toBe('size_not_clear');
  });
});

describe('spray foam', () => {
  it.each([
    ['Closed Cell 2" LP', 'Installed to basement rim joists 140LNFT', 140, 'lnft', 2, 'rim_joist'],
    ['Closed Cell 2" LP', '70 LnFt', 70, 'lnft', 2, 'rim_joist'],
    ['Closed Cell 3"', 'Crawl space walls 210 SQFT', 210, 'sqft', 3, 'crawlspace'],
    ['Closed Cell 7"', 'Roof deck 1,200 sq. ft.', 1200, 'sqft', 7, 'attic'],
  ])('%s, %s', (part, words, size, unit, inches, place) => {
    const x = work(line(part, words));
    expect([x.problem, x.product, x.size?.value, x.size?.unit, x.inches?.value, x.place]).toEqual([null, 'ccsf', size, unit, inches, place]);
  });
  it('says when linear feet with no place are read as a rim joist', () => {
    expect(work(line('Closed Cell 2" LP', '70 LnFt')).assumed.join(' ')).toContain('rim joist');
  });
  it('linear feet somewhere else need a height', () => {
    expect(work(line('Closed Cell 2" LP', 'Crawl space walls 90LNFT')).problem?.code).toBe('no_height');
  });
  it('a depth in the words that differs from the part is not guessed; stud sizes are no depth', () => {
    expect(work(line('Closed Cell 2" LP', 'Install 3" of closed cell foam 200SQFT')).problem?.code).toBe('depth_not_clear');
    expect(work(line('Closed Cell 2" LP', 'Walls framed 16" on center 200SQFT')).problem).toBeNull();
    expect(work(line('Closed Cell', 'Crawl space 200SQFT')).problem?.code).toBe('no_depth');
    expect(work(line('Closed Cell', 'Install 3 inches of closed cell foam 200SQFT')).inches?.value).toBe(3);
  });
});

describe('batts, removal, air sealing and the rest', () => {
  it.each([
    ['Fiberglass Batt R-30', 30], ['Fiberglass Batt R19', 19], ['Batt (Blanket) Insulation - Fiberglass Batt 21', 21], ['Fiberglass Batt R13', 13],
  ])('%s', (part, r) => {
    const x = work(line(part, 'Crawl space ceiling 400SQFT'));
    expect([x.problem, x.product, x.addedR?.value, x.size?.value]).toEqual([null, 'batts', r, 400]);
  });
  it('flat air sealing has no size of its own', () => {
    const x = work(line('Home Air Sealing', 'Seal the attic bypasses and top plates'));
    expect([x.kind, x.size, x.problem?.code]).toEqual(['air_sealing', null, 'no_size']);
  });
  it.each(['Attic-Hatch Master', 'Can Light Cover', 'Baffles', 'Foam Board', 'Sales', 'Bath Fan Vent'])('%s is an extra Koala has no cost for', (part) => {
    expect(readLine(line(part, '900SQFT')).type).toBe('extra');
  });
  it('money: rebates, discounts, fees, and anything the database reads as a rebate', () => {
    expect(readLine(line('Air Seal Rebate', null, { total: -900, reads: 'program' })).type).toBe('money');
    expect(readLine(line('Rebate Paperwork Fee', null, { total: 50 })).type).toBe('money');
    expect(readLine(line('Sales', 'Bonus Rebate', { total: -700, reads: 'own' })).type).toBe('money');
    expect(readLine(line('Fiberglass', 'Spring promotion', { total: -200, reads: 'own' })).type).toBe('money');
  });
  it('work given away is still work', () => {
    expect(work(line('Insulation Removal and Disposal', 'Included 500SQFT', { total: 0 })).size?.value).toBe(500);
  });
});

it('the words a correction was made for change with the part, the words or the quantity', () => {
  const a = line('Fiberglass', 'x');
  expect(wordsHash(a)).toBe(wordsHash({ ...a, total: 5 } as QuoteLine));
  for (const b of [{ ...a, part: 'Cellulose' }, { ...a, description: 'y' }, { ...a, quantity: 2 }, { ...a, notes: 'n' }]) expect(wordsHash(b)).not.toBe(wordsHash(a));
});

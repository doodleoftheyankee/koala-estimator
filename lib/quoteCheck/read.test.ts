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

describe('only the R-value added counts as added', () => {
  it.each([
    ['Adding blown-in insulation to existing R-19 to achieve R-49. 900SQFT', 'no_depth'],
    ['Adding insulation on top of the existing R-11 batts 900SQFT', 'no_depth'],
    ['Adding insulation over the current R-11 900SQFT', 'no_depth'],
    ['Existing R-19, adding to R-49 900SQFT', 'no_depth'],
    ['Adding insulation for R-49 900SQFT', 'no_depth'],
    ['Adding insulation so attic is at R-49 900SQFT', 'no_depth'],
    ['Adding up to R-49 900SQFT', 'no_depth'],
    ['Adding R-30 and R-38 in the back 900SQFT', 'depth_not_clear'],
    ['Adding R-30 in front, R-38 in back 900SQFT', 'depth_not_clear'],
    ['Adding insulation to reach 14 inches. 900SQFT', 'no_depth'],
    ['Adding up to 16 inches 900SQFT', 'no_depth'],
    ['Adding insulation over existing 6 inches. 900SQFT', 'no_depth'],
    ['Adding insulation to 14 inches. 900SQFT', 'no_depth'],
    ['Adding 10-12 inches. 900SQFT', 'no_depth'],
    ['Adding 10 inches in front, 14 inches in back. 900SQFT', 'depth_not_clear'],
  ])('%s', (words, code) => {
    const x = work(line('Fiberglass', words));
    expect([x.problem?.code, x.size?.value]).toEqual([code, 900]);
  });
  it.each([
    ['Adding blown-in fiberglass insulation, an average of R-30, to existing R-19 for a total of R-49. 900SQFT', 30],
    ['Existing R-19. Adding about R-30 900SQFT', 30],
    ['Adding insulation over the old batts, adding R-30 900SQFT', 30],
  ])('still read: %s', (words, r) => {
    const x = work(line('Fiberglass', words));
    expect([x.problem, x.addedR?.value]).toEqual([null, r]);
  });
  it('the notes can name another R-value: not guessed', () => {
    expect(work(line('Fiberglass', 'Adding R-30 900SQFT', { notes: 'Changed on site: adding R-38' })).problem?.code).toBe('depth_not_clear');
  });
  it('batts: words that name another R-value than the part', () => {
    expect(work(line('Fiberglass Batt R19', 'Install R-30 batts 400SQFT')).problem?.code).toBe('depth_not_clear');
    expect(work(line('Fiberglass Batt R19', 'Install R-19 batts over existing R-11 400SQFT')).problem).toBeNull();
  });
  it('says "Up to R-49" only of a line that has those words', () => {
    const plain = work(line('Fiberglass', 'Installed to attic floored areas. Estimated 1513SQFT total')).problem!.text;
    expect(plain).toBe('The words do not say how much R-value was added.');
    const boiler = work(line('Fiberglass', `${BOILER}Installed to attic floored areas. Estimated 1513SQFT total`)).problem!.text;
    expect(boiler).toBe('The words do not say how much R-value was added. “up to R-49” is standard wording, so Koala does not use it.');
  });
});

describe('a size that is not the whole of the work', () => {
  it.each([
    ['Adding R-30 to 382 and 1042SQFT', 'size_not_clear'],
    ['Adding R-30, 600 + 400 SQFT', 'size_not_clear'],
    ['Adding R-30, 600 & 400 SQFT', 'size_not_clear'],
    ['Adding R-30, 600, 400 SQFT', 'size_not_clear'],
    ['Adding R-30, 600 upper and 400 SQFT lower', 'size_not_clear'],
    ['Adding R-30, 60 upper and 400 SQFT lower', 'size_not_clear'],
    ['Adding R-30, 400SQFT lower and 600 upper', 'size_not_clear'],
    ['Adding R-30, 1320 square ft upper, 400SQFT lower', 'more_than_one_size'],
    ['Adding R-30, 382 sq/ft lower and 1042SQFT upper', 'more_than_one_size'],
    ['Adding R-30 1 320 SQFT', 'size_not_clear'],
    ['Adding R-30 to half of the 1200SQFT attic', 'size_not_clear'],
    ['Adding R-30 to 50% of the 1200SQFT attic', 'size_not_clear'],
    ['Adding R-30. House is 2400SQFT', 'size_not_clear'],
    ['Adding R-30, 600SQFT on each side', 'size_not_clear'],
    ['Adding R-30, 600SQFT per side', 'size_not_clear'],
    ['Adding R-30, each side 600SQFT', 'size_not_clear'],
    ['Adding R-30. 1200 SQFT x 2', 'size_not_clear'],
    ['Adding R-30. 1200 SQFT (2x)', 'size_not_clear'],
    ['Adding R-30, two 600 SQFT attics', 'many_areas'],
    ['Adding R-30, 2 attics at 600 SQFT', 'many_areas'],
    ['Adding R-30 to both sides, 600 SQFT', 'many_areas'],
    ['Adding R-30 to the attic. Does not include the 300SQFT floored area', 'size_not_clear'],
    ['Adding R-30 to the attic except 300SQFT', 'size_not_clear'],
    ['Adding R-30 to the attic, excluding 300SQFT over the porch', 'size_not_clear'],
    ['Adding R-30 to the attic less 300SQFT', 'size_not_clear'],
    ['Adding R-30 to the attic. 300SQFT floored area is not included', 'size_not_clear'],
    ['Adding R-30 to up to 900SQFT', 'size_not_clear'],
    ['Adding R-30 to the attic and exterior walls 1500SQFT', 'walls'],
  ])('%s', (words, code) => {
    const x = work(line('Fiberglass', words));
    expect(x.problem?.code).toBe(code);
    expect(x.problem?.text).toMatch(/^[A-Z“].*\.$/);
  });
  it.each([
    ['Adding R-30 to a 2-story house attic 900SQFT', 900],
    ['Adding R-30 over 2x6 joists 16" on center, 900SQFT', 900],
    ['Adding R-30 with a 25 year warranty. 900 square ft', 900],
    ['Adding R-30, 38 bags. 1,320 sq. ft.', 1320],
    ['Adding R-30 over the two car garage 500 SQ/FT', 500],
    ['Adding R-30 to a 30x44 attic, 1320SQFT', 1320],
  ])('still read: %s', (words, size) => {
    const x = work(line('Fiberglass', words));
    expect([x.problem, x.size?.value]).toEqual([null, size]);
  });
  it('another size in the notes', () => {
    expect(work(line('Fiberglass', 'Adding R-30 900SQFT', { notes: 'Actual size 1200SQFT' })).problem?.code).toBe('more_than_one_size');
    expect(work(line('Fiberglass', 'Adding R-30 900SQFT', { notes: 'Measured 900 sq ft' })).problem).toBeNull();
    expect(work(line('Fiberglass', 'Adding R-30 900SQFT', { notes: 'Call 555 0100 first' })).problem).toBeNull();
  });
  it('dense pack or walls in the part\'s name', () => {
    expect(work(line('Dense Pack Cellulose', 'Adding R-13 300SQFT')).problem?.code).toBe('dense_pack');
    expect(work(line('Cellulose - Walls', 'Adding R-13 300SQFT')).problem?.code).toBe('walls');
  });
});

describe('a quantity that counts something else', () => {
  it('is no size in square feet', () => {
    const air = work(line('Home Air Sealing', 'Reduce leakage 1200 CFM', { quantity: 1200 }));
    expect([air.size, air.problem?.code]).toEqual([null, 'no_size']); // so it takes the attic on the quote
    expect(work(line('Home Air Sealing', 'Reduce from 4500 to 3200 CFM')).problem?.code).toBe('no_size');
    expect(work(line('Home Air Sealing', 'Seal the attic 1200SQFT')).size?.value).toBe(1200);
    expect(work(line('Insulation Removal and Disposal', 'Remove 60 bags', { quantity: 60 })).problem?.code).toBe('size_not_clear');
    expect(work(line('Insulation Removal and Disposal', 'Remove, billed in hours', { quantity: 60 })).problem?.code).toBe('size_not_clear');
    expect(work(line('Insulation Removal and Disposal', 'Remove 80 old panels', { quantity: 80 })).problem?.code).toBe('size_not_clear');
  });
});

describe('foam: the depth and the height the words give', () => {
  it.each([
    ['Closed Cell 2" LP', 'Applied 4" to crawl space 500SQFT'],
    ['Closed Cell 2" LP', 'Spray foam at 3 inches 200SQFT'],
    ['Closed Cell 2" LP', 'Applied 4 in to crawl space 500SQFT'],
    ['Closed Cell 2" LP', 'Applied three inches to crawl space 500SQFT'],
    ['Closed Cell 2" LP', 'Applied 2 1/2" to crawl space 500SQFT'],
    ['Closed Cell 3"', 'Applied 2-3" to crawl space 500SQFT'],
    ['Closed Cell 2" LP', 'Two passes of 2" to crawl space 500SQFT'],
  ])('%s, %s: not guessed', (part, words) => expect(work(line(part, words)).problem?.code).toBe('depth_not_clear'));
  it.each(['Applied 2" to crawl space 500SQFT', 'Between 2x10 joists, 2 inches, 500SQFT', '9 inch joists in the crawl space 500SQFT', 'Crawl space walls 36 inches high 500SQFT', 'Installed 500 SQFT in the crawl space'])(
    'the part\'s own depth holds: %s', (words) => expect([work(line('Closed Cell 2" LP', words)).problem, work(line('Closed Cell 2" LP', words)).inches?.value]).toEqual([null, 2]),
  );
  it.each(['Rim joist 140LNFT 2 ft high', 'Rim joist 140LNFT 18 inches high', 'Rim joist 140LNFT x 10 in', 'Rim joist two feet tall 140LNFT', 'Crawl space walls and rim joist 140LNFT', 'Rim joist and garage ceiling 140LNFT', 'Rim joist, 4\' walls 140LNFT'])(
    'linear feet that are not just a rim joist at the owner\'s height: %s', (words) => expect(work(line('Closed Cell 2" LP', words)).problem?.code).toBe('no_height'),
  );
  it.each(['Installed to basement rim joists 140LNFT', 'Crawl space rim joist and sill plate 70 LnFt', 'Band joist 90 linear ft'])('still a rim joist: %s', (words) =>
    expect([work(line('Closed Cell 2" LP', words)).problem, work(line('Closed Cell 2" LP', words)).place]).toEqual([null, 'rim_joist']),
  );
});

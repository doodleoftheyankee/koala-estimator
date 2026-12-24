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

const code = (part: string, words: string, over: Partial<QuoteLine> = {}) => work(line(part, words, over)).problem?.code ?? null;
const size = (part: string, words: string, over: Partial<QuoteLine> = {}) => [code(part, words, over), work(line(part, words, over)).size?.value];

describe('a second place or a second size, however it is joined on', () => {
  it.each([
    ['Fiberglass', 'Adding R-30 to 900SQFT attic and 20x20 garage', 'size_not_clear'],
    ['Fiberglass', "Adding R-30 to 900SQFT attic + 20'x20' garage", 'size_not_clear'],
    ['Fiberglass', 'Adding R-30 to 900SQFT attic and 20 ft by 20 ft room', 'size_not_clear'],
    ['Fiberglass', 'Adding R-30 900SQFT and the garage', 'many_areas'],
    ['Fiberglass', 'Adding R-30 to 900SQFT open attic and floored section', 'many_areas'],
    ['Fiberglass', 'Adding R-30 to 900SQFT attic, garage', 'many_areas'],
    ['Fiberglass', 'Adding R-30 to 900SQFT attic + porch', 'many_areas'],
    ['Fiberglass', 'Adding R-30 600SQFT front and same in back', 'many_areas'],
    ['Fiberglass', 'Adding R-30 to 900SQFT attic then the porch', 'many_areas'],
    ['Fiberglass', 'Adding R-30 to 900SQFT attic. Garage as well.', 'many_areas'],
    ['Closed Cell 2" LP', 'Crawl space 500SQFT and rim joist', 'many_areas'],
    ['Closed Cell 2" LP', 'Walls 500SQFT and ceiling', 'many_areas'],
    ['Fiberglass', 'Adding R-30 to 20x20 garage', 'size_not_clear'],
  ])('%s, %s', (part, words, want) => expect(code(part, words)).toBe(want));
  it.each([
    ['Adding R-30 to the attic and garage, 1500SQFT total', 1500],
    ['Adding R-30 to the attic and garage. Total of 1190SQFT', 1190],
    ["Adding R-30 to a 30' x 44' attic, 1320SQFT", 1320],
    ['Adding R-30 to existing, attic 900SQFT', 900],
    ['Adding R-30 and air sealing the attic 900SQFT', 900],
    ['Adding R-30 to attic and install baffles 900SQFT', 900],
    ['Adding R-30 over 2x10 joists in the attic 900SQFT', 900],
    ['Adding R-30 to the attic 900SQFT. Baffles at front and back soffits', 900],
    ['Adding R-30 to the attic, no removal needed 900SQFT', 900],
  ])('still read: %s', (words, want) => expect(size('Fiberglass', words)).toEqual([null, want]));
});

describe('a size that is not the work, or only part of it', () => {
  it.each([
    'Adding R-30 to attic. Floored area 300SQFT stays as is.',
    'Adding R-30 to attic. No insulation in the 300SQFT floored area',
    'Adding R-30 to open attic, customer will handle 300SQFT',
    'Adding R-30 to attic. 500SQFT addition by others',
    'Adding R-30 to attic. 300SQFT is already insulated',
    'Adding R-30 to attic. 300SQFT existing deck',
    'House 2400SQFT. Adding R-30 to attic',
    'Adding R-30 to attic. 2400SQFT living area',
    'Conditioned area 2400SQFT. Adding R-30',
    'Adding R-30 to front half of attic 1200SQFT',
    'Adding R-30 to a third of the attic, 1200SQFT',
    'Adding R-30 to main attic only. Total attic 1200SQFT',
  ])('%s', (words) => expect(code('Fiberglass', words)).toBe('size_not_clear'));
  it.each(['House 2400SQFT. Seal', 'Conditioned area 2400SQFT'])('air sealing: %s', (words) => expect(code('Home Air Sealing', words)).toBe('size_not_clear'));
  it.each([
    'Adding R-30 to existing 900SQFT',
    'Adding R-30 to attic only 900SQFT',
    'Adding R-30 to the attic of the house 900SQFT',
    'Adding R-30 over the living room 900SQFT',
    'Adding R-30 to a story and a half house attic 900SQFT',
    'Adding R-30 900SQFT. Customer will clear the attic. No removal.',
  ])('still read: %s', (words) => expect(size('Fiberglass', words)).toEqual([null, 900]));
});

describe('a quantity in another measure', () => {
  it.each([
    ['Closed Cell 2" LP', 'Board feet of closed cell in crawl space', 1000],
    ['Closed Cell 2" LP', 'Crawl space, bd ft', 1000],
    ['Closed Cell 2" LP', 'Crawl space walls, linear feet', 140],
    ['Closed Cell 2" LP', 'LNFT', 140],
    ['Closed Cell 2" LP', 'Crawl space, LF', 140],
    ['Fiberglass', 'Adding R-30, sold by the pound', 900],
    ['Fiberglass', 'Adding R-30, cubic feet', 900],
    ['Fiberglass', 'Adding R-30, priced each', 900],
  ])('%s, %s', (part, words, quantity) => expect(size(part, words, { quantity })).toEqual(['size_not_clear', undefined]));
  it('square feet is still square feet', () => expect(size('Fiberglass', 'Adding R-30 to the attic', { quantity: 900 })).toEqual([null, 900]));
});

describe('a size or an R-value taken more than once', () => {
  it.each([
    ['Fiberglass', 'Adding R-30 2 @ 600SQFT', 'size_not_clear'],
    ['Fiberglass', 'Adding R-30, three at 400SQFT', 'size_not_clear'],
    ['Fiberglass', 'Adding R-30 1320SQFT ea.', 'size_not_clear'],
    ['Fiberglass', 'Adding R-19 twice 1200SQFT', 'depth_not_clear'],
    ['Fiberglass Batt R-30', 'Double R-30 400SQFT', 'depth_not_clear'],
    ['Fiberglass Batt R-30', 'Two rows R-30 400SQFT', 'depth_not_clear'],
  ])('%s, %s', (part, words, want) => expect(code(part, words)).toBe(want));
  it('a depth or an R-value "at" a size is no count', () => expect(size('Fiberglass', 'Adding R-30 at 900SQFT')).toEqual([null, 900]));
});

describe('the R-value it ends at, said after the figure', () => {
  it.each([
    'Adding average R-49 including existing R-19 900SQFT',
    'Adding R-49 inclusive of the existing R-19 900SQFT',
    'Adding R-49 total R value 900SQFT',
    'Adding average R-49 overall 900SQFT',
    'Adding insulation, average R-49 when complete 900SQFT',
    'Adding R-49 of insulation final value 900SQFT',
    'Adding 16 inches including existing 900SQFT',
  ])('%s', (words) => {
    const x = work(line('Fiberglass', words));
    expect([x.problem?.code, x.addedR, x.inches]).toEqual(['no_depth', null, null]);
  });
  it.each(['Adding R-30 total 900SQFT', 'Adding R-30 to existing. 900SQFT total', 'Adding R-30 to the finished attic 900SQFT'])('still read: %s', (words) =>
    expect([code('Fiberglass', words), work(line('Fiberglass', words)).addedR?.value]).toEqual([null, 30]),
  );
});

describe('linear feet of foam: a rim joist only when the words name nothing else', () => {
  it.each(['Installed around windows 200LNFT', 'Seal duct boots 40LNFT', 'Installed to headers 40LNFT', 'Seal top plates 200LNFT', 'Rim joist 140LNFT plus headers', 'Rim joist and bay window 140LNFT', 'Rim joist 140LNFT, incl. cantilever'])('%s', (words) =>
    expect(code('Closed Cell 2" LP', words)).toBe('no_height'),
  );
  it.each(['70 LnFt', 'Installed closed cell spray foam, approx. 70 LnFt total', 'Applied 2" 70 linear feet', 'High pressure spray foam 70 LNFT', 'Sill plate 70 LNFT', 'Box sill 70 LNFT', 'Joist ends 70 LNFT'])('still a rim joist: %s', (words) =>
    expect([code('Closed Cell 2" LP', words), work(line('Closed Cell 2" LP', words)).place]).toEqual([null, 'rim_joist']),
  );
  it('says no place was named only when none was', () => {
    expect(work(line('Closed Cell 2" LP', '70 LnFt')).assumed).toEqual(['Linear feet of foam with no place named: read as a rim joist.']);
    expect(work(line('Closed Cell 2" LP', 'Sill plate 70 LNFT')).assumed).toEqual(['Linear feet of foam along the sill or the joists: read as a rim joist.']);
  });
});

describe('words that name another product than the part', () => {
  it.each([
    ['Fiberglass', 'Adding R-30 fiberglass batts 900SQFT'],
    ['Fiberglass', 'Adding cellulose R-30 900SQFT'],
    ['Fiberglass', 'Adding R-30 open cell 900SQFT'],
    ['Cellulose', 'Adding fiberglass R-30 900SQFT'],
    ['Closed Cell 2" LP', 'Install open cell foam to crawl space 500SQFT'],
    ['Fiberglass Batt R-30', 'Install R-30 cellulose 400SQFT'],
  ])('%s, %s', (part, words) => expect(code(part, words)).toBe('part_and_words_differ'));
  it.each([
    ['Fiberglass', 'Adding R-30 over existing cellulose 900SQFT'],
    ['Fiberglass', 'Adding R-30 to old batts 900SQFT'],
    ['Cellulose', `${BOILER}Adding R-30 900SQFT`],
    ['Closed Cell 2" LP', 'Install closed cell foam to crawl space 500SQFT'],
  ])('still read: %s, %s', (part, words) => expect(code(part, words)).toBeNull());
});

describe('work with "rebate" or "promo" in its part name', () => {
  it('is work when the line adds money and the database reads no rebate', () => {
    for (const part of ['Home Air Sealing - Rebate Program', 'Air Sealing (promo)', 'Closed Cell 2" - credit program']) expect(readLine(line(part, 'x', { total: 1850 })).type).toBe('work');
  });
  it('and money when it takes money off, moves none, or names no work', () => {
    expect(readLine(line('Home Air Sealing - Rebate Program', 'x', { total: -900 })).type).toBe('money');
    expect(readLine(line('Air Seal Rebate', 'x', { total: 0 })).type).toBe('money');
    expect(readLine(line('Air Seal Rebate', 'x', { total: 900, reads: 'reversal' })).type).toBe('money');
    expect(readLine(line('Promo Fee', 'x', { total: 90 })).type).toBe('money');
  });
});

describe('a second place, however the words come to it', () => {
  it.each([
    'Adding R-30 to attic 600SQFT. Same on other side', 'Adding R-30 to attic 600SQFT. Repeat for the other attic', 'Adding R-30 to attic 600SQFT, ditto rear', 'Adding R-30 to attic 1200SQFT. Do garage same',
    'Adding R-30 to attic 1200SQFT. Second floor attic same size', 'Adding R-30 to attic 1200SQFT. Garage: R-30.', 'Adding R-30 to attic 1200SQFT with garage', 'Adding R-30 to attic 1200SQFT. Porch.',
    'Adding R-30 to front attic 600SQFT. In back R-30.', 'Adding R-30 to attic 1200SQFT (garage R-30)', 'Adding R-30 to upper attic 600SQFT. Lower attic R-30.',
  ])('%s', (words) => expect(code('Fiberglass', words)).toBe('many_areas'));
  it.each([
    'Adding R-30 to attic 900SQFT. Access through the garage', 'Adding R-30 to attic. Attic is over the garage. 900SQFT', 'Adding R-30 to garage attic. 900SQFT', 'Adding R-30 to attic 900SQFT. Same day service',
    'Adding R-30 to attic 900SQFT. Repeat customer', 'Adding R-30 to attic and garage. Same R-value in both places. 900SQFT total', 'Adding R-30 to attic 900SQFT with baffles',
    'Attic insulation. Adding R-30. 900SQFT over the second floor',
  ])('still read: %s', (words) => expect(size('Fiberglass', words)).toEqual([null, 900]));
});

describe('only some of the size', () => {
  it.each(['Spot removal in 1200SQFT attic', 'Remove insulation from attic 1200SQFT (partial)', 'Remove insulation from 1200SQFT attic around perimeter only', 'Remove insulation as needed, attic 1200SQFT', 'Attic 1200SQFT. Spot removal.'])('%s', (words) =>
    expect(code('Insulation Removal and Disposal', words)).toBe('size_not_clear'),
  );
  it('also when the size is the quantity', () => expect(code('Insulation Removal and Disposal', 'Partial removal', { quantity: 1200 })).toBe('size_not_clear'));
  it.each(['Adding R-30 to attic 900SQFT, baffles as needed', 'Adding R-30 to partially floored attic 900SQFT'])('still read: %s', (words) => expect(size('Fiberglass', words)).toEqual([null, 900]));
  it('the perimeter of a rim joist is its length', () => expect(code('Closed Cell 2" LP', 'Rim joist around the perimeter 140LNFT')).toBeNull());
});

it('inches with their R-value: the R-value is what was added', () => {
  const x = work(line('Fiberglass', 'Adding 10 inches (R-30) to attic 1200SQFT'));
  expect([x.problem, x.addedR?.value, x.addedR?.words]).toEqual([null, 30, 'Adding 10 inches (R-30']);
  expect(code('Fiberglass', 'Adding 12 inches, R-49 total R-value 900SQFT')).toBe('no_depth');
  expect(code('Fiberglass', 'Adding 12 inches 900SQFT, R-38')).toBe('depth_not_clear');
});

describe('one size that stands for more than one place, wherever the words say so', () => {
  it.each([
    'Adding R-30 to 600SQFT attic (x2)', 'Adding R-30 to 600SQFT attic times 2', 'Adding R-30 to 600SQFT attic, 2x', 'Adding R-30 to 600SQFT attic ×2', 'Adding R-30 to 600SQFT attic, qty 2',
    'Adding R-30 to 600SQFT attic (2)', 'Adding R-30 to 600SQFT attics', 'Adding R-30 to 600SQFT on either side', 'Adding R-30 to 600SQFT attic. (x2)', 'Adding R-30 (x2) to 600SQFT attic',
  ])('multiplied: %s', (words) => expect(code('Fiberglass', words)).toBe('size_not_clear'));
  it.each([
    'Adding R-30 over 2x6 joists, 900SQFT attic', 'Adding R-30 to 900SQFT attic, 2 x 10 joists', 'Adding R-30 to 900SQFT attic with (2) hatches', 'Adding R-30 to 900SQFT attic, hatch cover x2',
    'Adding R-30 to attics, 900SQFT total', 'Adding R-30 to 900SQFT attic. Can light covers x2',
  ])('not multiplied: %s', (words) => expect(size('Fiberglass', words)).toEqual([null, 900]));

  it.each([
    'Adding R-30 to 900SQFT attic and sunroom', 'Adding R-30 to 900SQFT attic and kneewalls', 'Adding R-30 to 900SQFT attic + breezeway', 'Adding R-30 to 900SQFT attic, mudroom', 'Adding R-30 to 900SQFT attic and butler pantry',
    'Adding R-30 to 900SQFT attic & small shed', 'Adding R-30 to 900SQFT attic with bump-out', 'Adding R-30 to 600SQFT unit 1 and unit 2', 'Adding R-30 to 600SQFT units A & B', 'Adding R-30. Attic A 1320SqFt. Attic B R-30.',
    'Adding R-30 to attic 900SQFT. Sunroom R-30.', 'Adding on average R-30 to existing. 1320SqFt total. Repeat for garage', 'Adding R-30 to front attic, 600SQFT total. Same in back',
    'Adding R-30 to attic, 1200SQFT total. Garage R-30', 'Adding R-30 to attic A, 600SQFT total. Attic B R-30',
  ])('a second place: %s', (words) => expect(code('Fiberglass', words)).toBe('many_areas'));
  it.each([
    'Adding R-30 to 900SQFT attic and baffles', 'Adding R-30 to 900SQFT attic with new hatch and rulers', 'Adding R-30 to 900SQFT attic and install dams', 'Adding R-30 to 900SQFT attic and clean up',
    'Adding R-30 to 900SQFT attic and leveling existing', 'Adding R-30 to the attic and sunroom, 900SQFT total', 'Adding R-30 to attic A and attic B, 900SQFT total', 'Adding R-30 to attic, 900SQFT total. Access through the garage',
    'Adding R-30 to attic and garage, 900SQFT total. R-30 in the garage too', 'Adding R-30 900SQFT and R-13 existing', 'Same R-value in front and back. Adding R-30 900SQFT total', 'Adding R-30 to 900SQFT attic and all material and labor',
  ])('one place: %s', (words) => expect(size('Fiberglass', words)).toEqual([null, 900]));
});

describe('the old insulation that comes out, and foam that goes in, on a line of other work', () => {
  const also = (part: string, words: string) => work(line(part, words)).also;
  it.each([
    'Adding R-30 1380SQFT, demo old batts', 'Vacuum existing insulation and adding R-30 1380SQFT', 'Adding R-30 1380SQFT. Old insulation taken out', 'Adding R-30 1380SQFT with extraction of the old insulation',
    'Adding R-30 1380SQFT. Old insulation comes out', 'Adding R-30 1380SQFT, pull the old batts', 'Adding R-30 1380SQFT, old batts torn out',
  ])('removal: %s', (words) => expect(also('Fiberglass', words)).toEqual(['removal']));
  it.each(['Adding R-30 1380SQFT; includes 2" closed cell at rim', 'Adding R-30 1380SQFT. Spray foam on the rim joist too', 'Adding R-30 1380SQFT plus open cell at the slopes'])('foam: %s', (words) => expect(also('Fiberglass', words)).toEqual(['foam']));
  it('foam with batts', () => expect(also('Fiberglass Batt R19', 'Crawl space 400SQFT, closed cell at the rim')).toEqual(['foam']));
  it.each(['Adding R-30 over existing spray foam 1380SQFT', 'Adding R-30 1380SQFT. Demo flooring by others', 'Adding R-30 1380SQFT, no demo', 'Adding R-30 1380SQFT, take out the trash', 'Adding R-30 1380SQFT. Vacuum the hallway after'])(
    'neither: %s', (words) => expect(also('Fiberglass', words)).toEqual([]));
});

describe('more ways to say where the insulation ends', () => {
  it.each([
    'Adding R-49 which includes the existing R-19. 1320SqFt', 'Adding R-49 incl existing 1320SqFt', 'Adding R-49 incl. existing 1320SqFt', 'Adding R-49 w/ existing 1320SqFt', 'Adding R-49 in total 1320SqFt', 'Adding R-49 combined 1320SqFt',
    'Adding R-49 all together 1320SqFt', 'Adding R-49 to code 1320SqFt', 'Adding R-49 (existing R-19) 1320SqFt', 'Adding R-49 including the R-19 there now 1320SqFt',
  ])('%s', (words) => expect([code('Fiberglass', words), work(line('Fiberglass', words)).addedR]).toEqual(['no_depth', null]));
  it.each(['Adding R-30, in total 1320SQFT', 'Adding R-30 (over existing R-19) 1320SQFT', 'Adding R-30 to existing R-19 1320SQFT', 'Adding R-30 which includes baffles 1320SQFT', 'Adding R-30 w/ baffles 1320SQFT'])('still added: %s', (words) =>
    expect([code('Fiberglass', words), work(line('Fiberglass', words)).addedR?.value]).toEqual([null, 30]));
});

it('inches after the R-value are read with it, and inches of something else are not', () => {
  const inches = (words: string) => [work(line('Fiberglass', words)).addedR?.value, work(line('Fiberglass', words)).inches?.value ?? null];
  for (const words of ['Adding avg R-30 (4") 1380SQFT', 'Adding R-30, 4 inches, 1320SqFt', 'Adding R-30 at 4" to attic 900SQFT', 'Adding R-30 to attic 900SQFT, 4 inches deep']) expect(inches(words)).toEqual([30, 4]);
  for (const words of ['Adding R-30 over 6" of old batts 900SQFT', 'Adding R-30 900SQFT, keep 3 inches clear of the flue', 'Adding R-30 900SQFT. 24" baffles', 'Adding R-30 over 2x10 joists 16" on center 900SQFT']) expect(inches(words)).toEqual([30, null]);
});

describe('foam that is only called foam, beside blown-in insulation or batts', () => {
  const also = (part: string, words: string) => work(line(part, words)).also;
  it.each(['Adding R-30 to attic 1320SQFT. Foam rim joist', 'Adding R-30 to attic 1320SQFT with 2" foam at rim joist', 'Adding R-30 to attic 1320SQFT. Rim joist foamed', 'Adding R-30 to attic 1320SQFT. Seal rim joist with foam', 'Adding R-30 to attic 1320SQFT. Foam band joist', 'Adding R-30 to attic 1320SQFT. Rim joist, 2" foam', 'Adding R-30 to attic 1320SQFT. Foam box sill'])(
    'foam: %s', (words) => expect(also('Fiberglass', words)).toEqual(['foam']));
  it('with batts', () => expect(also('Fiberglass Batt R19', 'Crawl space 400SQFT, foam at rim joist')).toEqual(['foam']));
  it.each([
    'Adding R-30 to attic 1320SQFT. Foam board on hatch', 'Adding R-30 to attic 1320SQFT. Foam board at rim joist', 'Adding R-30 to attic 1320SQFT. Existing foam at rim joist', 'Adding R-30 to attic 1320SQFT. Rim joist already foamed',
    'Adding R-30 to attic 1320SQFT. Rim joist foamed by others', 'Adding R-30 to attic 1320SQFT with foam baffles',
  ])('none: %s', (words) => expect(also('Fiberglass', words)).toEqual([]));
  it('and the rim joist is the foam\'s place, not the blown-in insulation\'s', () => {
    for (const words of ['Adding R-30 to attic 1320SQFT. Foam rim joist', 'Adding R-30 to attic 1320SQFT. Spray foam rim joist']) expect(work(line('Fiberglass', words)).place).toBe('attic');
    expect(work(line('Fiberglass Batt R19', 'Crawl space 400SQFT, foam at rim joist')).place).toBe('crawlspace');
  });
});

describe('more ways to say that the old insulation comes out', () => {
  const also = (words: string) => work(line('Fiberglass', `${words}. Adding R-49. 1320SqFt total`)).also;
  it.each([
    'Clean out old insulation', 'Clear out existing insulation', 'Replace existing insulation', 'Replacing the old batts', 'Old insulation hauled out', 'Old insulation to be cleaned out', 'Existing insulation to be replaced', 'Take up old batts', 'Haul old insulation away', 'Take the old insulation out', 'Take down old batts', 'Scoop out old insulation',
    'Customer to empty attic before we remove old insulation', 'Remove old insulation after customer has cleared storage', 'Customer has requested removal of the old insulation', 'Customer will clear storage, then we remove old insulation',
  ])('removal: %s', (words) => expect(also(words)).toEqual(['removal']));
  it.each([
    'Customer will remove old insulation before we arrive', 'After customer removes old insulation', 'Old insulation cleaned out by customer', 'Customer to clear storage and remove old insulation', 'Clean out gutters', 'Clear out storage before work',
    'Replace hatch cover', 'Clear insulation away from the soffits', 'Existing insulation cleared away from eaves', 'Old insulation already cleared out', 'Haul away trash', 'Removal of old insulation quoted separately',
  ])('none: %s', (words) => expect(also(words)).toEqual([]));
});

describe('what is there now, in brackets after the R-value, in either order', () => {
  it.each(['Adding R-49 (R-19 existing). 1320SqFt', 'Adding R-49 (R-19 currently in place) 1320SQFT', 'Adding R-49 (R-19 there now) 1320SQFT', 'Adding R-49 (R-19 is there) 1320SQFT', 'Adding R-49 (approx. R-19 existing) 1320SQFT'])('%s', (words) =>
    expect([code('Fiberglass', words), work(line('Fiberglass', words)).addedR]).toEqual(['no_depth', null]));
  it.each(['Adding R-30 (R-49 total) 1320SQFT', 'Adding R-30 (R-30 blown) 1320SQFT', 'Adding R-30 900SQFT and R-13 existing'])('still added: %s', (words) => expect(work(line('Fiberglass', words)).addedR?.value).toBe(30));
});

it('rafters joined on to a place are a second place; rafters as framing are not', () => {
  for (const words of ['Kneewalls 200SQFT and rafters', 'Kneewalls 200SQFT, rafters', 'Rafters and kneewalls 200SQFT', 'Kneewalls 200SQFT and rafter bays']) expect(code('Fiberglass Batt R19', words)).toBe('many_areas');
  for (const words of ['Kneewalls and rafters 200SQFT total', 'Rafters 200SQFT', 'Attic 200SQFT, between rafters', 'Attic 200SQFT, 2x10 rafters', 'Attic 200SQFT, rafters 16" on center']) expect(size('Fiberglass Batt R19', words)).toEqual([null, 200]);
});

describe('old insulation named after other things, or cleared out of the attic', () => {
  const also = (words: string) => work(line('Fiberglass', `${words}. Adding R-49 1320SQFT`)).also;
  it.each([
    'Remove flooring and old insulation', 'Remove storage, old insulation and debris', 'Remove nails and old insulation', 'Remove customer storage and old insulation', 'Remove flooring & insulation', 'Clear attic of old insulation', 'Clean attic of old insulation', 'Clear the attic of all existing insulation',
    'Clean up old insulation', 'Clear old insulation', 'Old insulation out, new in', 'Remove old insulation and haul to separate dumpster', 'Remove old insulation, separate from recycling', 'Remove old insulation and bag it separately',
  ])('removal: %s', (words) => expect(also(words)).toEqual(['removal']));
  it.each([
    'Remove flooring', 'Remove flooring, existing insulation stays', 'Remove flooring and existing insulation to remain', 'Remove flooring and insulation baffles', 'Remove storage and install new insulation', 'Clear attic of storage', 'Clean up debris', 'Clear old insulation from the soffits', 'Clear old insulation away from eaves',
    'Removal of old insulation quoted separately', 'Remove old insulation on separate quote', 'Removal of old insulation is separate', 'Customer to clear attic of old insulation', 'Attic already cleared of old insulation',
  ])('none: %s', (words) => expect(also(words)).toEqual([]));
});

describe('what is there now, in brackets, in inches or after "has"', () => {
  it.each([
    'Adding 14 inches (6 inches existing). 1320SQFT', 'Adding 14 inches (6" existing). 1320SQFT', 'Adding 14 inches (6 existing). 1320SQFT', 'Adding 14 inches (6 inches of old insulation) 1320SQFT', 'Adding R-49 (6 inches existing). 1320SQFT', 'Adding R-49 (approx 6" of existing). 1320SQFT',
    'Adding R-49 (attic has R-19). 1320SQFT', 'Adding R-49 (there is 6 inches). 1320SQFT', 'Adding R-49 (from R-19). 1320SQFT', 'Adding R-49 [R-19 existing]. 1320SQFT', 'Adding R-49 [existing R-19]. 1320SQFT',
  ])('%s', (words) => expect([code('Fiberglass', words), work(line('Fiberglass', words)).addedR, work(line('Fiberglass', words)).inches]).toEqual(['no_depth', null, null]));
  it.each(['Adding R-30 (10 inches) 1320SQFT', 'Adding R-30 [10 inches] 1320SQFT', 'Adding 10 inches (R-30) 1320SQFT', 'Adding 10 inches (= R-30) 1320SQFT'])('still added: %s', (words) =>
    expect([code('Fiberglass', words), work(line('Fiberglass', words)).addedR?.value]).toEqual([null, 30]));
});

describe('walls, slopes, rafters and rim joists in a sentence of their own', () => {
  it.each(['Insulate slopes', 'Insulate walls', 'Fill walls', 'Insulate all of the walls', 'Insulate rim joist', 'Rim joist included', 'Batts on slopes', 'R-30 batts on slopes', 'Batt the rim joists', 'Insulate rafters', 'Slopes', 'Insulate band joist'])('a second place: %s', (words) => {
    expect(code('Fiberglass', `Adding R-30 to attic 1320SQFT. ${words}`)).toBe('many_areas');
    expect(code('Fiberglass', `${words}. Adding R-30 to attic 1320SQFT`)).toBe('many_areas');
  });
  it('also when the size names no place: blown-in insulation is the attic\'s', () => {
    for (const words of ['Insulate rim joist', 'Batts on slopes']) expect(code('Fiberglass', `Adding R-30 1320SQFT. ${words}`)).toBe('many_areas');
  });
  it.each(['Install baffles between rafters', 'Walls already insulated', 'Blow out to the exterior walls', 'No work on walls', 'Insulation is kept level along the walls', 'Rafters are 2x10', 'Install rulers on rafters', 'Insulate over interior walls'])('no second place: %s', (words) =>
    expect(code('Fiberglass', `Adding R-30 to attic 1320SQFT. ${words}`)).toBeNull());
  it('a crawl space\'s or a basement\'s walls are that place', () => {
    for (const words of ['Crawl space 400SQFT. Insulate walls', 'Basement walls 400SQFT. Batts on walls']) expect(size('Fiberglass Batt R19', words)).toEqual([null, 400]);
  });
});

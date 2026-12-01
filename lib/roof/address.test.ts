import { describe, expect, it } from 'vitest';
import { addressMismatch, addressParts, estimateAddress, matchedKey, parseUsAddress, startAddresses } from './address';
import { addressKey, lookupAddress } from './lookup';

describe('parseUsAddress', () => {
  it('reads the addresses Google matches', () => {
    expect(parseUsAddress('12 Elkton Rd, Newark, DE 19711, USA')).toEqual({ street: '12 Elkton Rd', city: 'Newark', state: 'DE', zip: '19711' });
    expect(parseUsAddress('3 Cross Gable Ct, Newark, DE 19711, USA')).toEqual({ street: '3 Cross Gable Ct', city: 'Newark', state: 'DE', zip: '19711' });
    expect(parseUsAddress('1600 Pennsylvania Avenue NW, Washington, DC 20500, USA')).toEqual({ street: '1600 Pennsylvania Avenue NW', city: 'Washington', state: 'DC', zip: '20500' });
    expect(parseUsAddress('210 S Delaware Ave, Bear, DE 19701, United States')).toEqual({ street: '210 S Delaware Ave', city: 'Bear', state: 'DE', zip: '19701' });
  });

  it('keeps a unit or suite with the street', () => {
    expect(parseUsAddress('100 W Main St #2, Newark, DE 19716, USA')).toEqual({ street: '100 W Main St #2', city: 'Newark', state: 'DE', zip: '19716' });
    expect(parseUsAddress('1 Commerce St, Suite 400, Wilmington, DE 19801, USA')).toEqual({ street: '1 Commerce St, Suite 400', city: 'Wilmington', state: 'DE', zip: '19801' });
  });

  it('cuts a ZIP+4 to five digits, and takes a state and ZIP sent apart', () => {
    expect(parseUsAddress('500 Ogletown Rd, Newark, DE 19711-5401, USA')?.zip).toBe('19711');
    expect(parseUsAddress('500 Ogletown Rd, Newark, DE, 19711, USA')).toEqual({ street: '500 Ogletown Rd', city: 'Newark', state: 'DE', zip: '19711' });
  });

  it('tidies spacing and case, and works without the country', () => {
    expect(parseUsAddress('  12  Elkton Rd ,  Newark,de   19711 ')).toEqual({ street: '12 Elkton Rd', city: 'Newark', state: 'DE', zip: '19711' });
    expect(parseUsAddress('7 Old Rd, Elkton, MD 21921')).toEqual({ street: '7 Old Rd', city: 'Elkton', state: 'MD', zip: '21921' });
  });

  it('gives the same address the area lookup sends, so a saved lookup of it is found again', () => {
    const p = parseUsAddress('12 Elkton Rd, Newark, DE 19711, USA')!;
    expect(lookupAddress(p)).toBe('12 Elkton Rd, Newark, DE 19711');
    expect(addressKey(lookupAddress(p)!)).toBe('12 elkton rd newark de 19711');
  });

  it('is null for anything that is not a whole US street address', () => {
    for (const odd of [
      null,
      undefined,
      '',
      'Newark, DE 19711, USA', // no street
      'Delaware, USA',
      '12 Elkton Rd, Newark, DE, USA', // no ZIP
      '12 Elkton Rd, Newark, 19711, USA', // no state
      '10 Downing St, London SW1A 2AA, UK',
      '24 Sussex Dr, Ottawa, ON K1M 1M4, Canada',
      '12 Elkton Rd, Newark, XX 19711, USA', // not a state
      '39.6834, -75.7504',
      '12 Elkton Rd',
      `${'x'.repeat(121)}, Newark, DE 19711, USA`, // longer than the street field
    ]) {
      expect(parseUsAddress(odd), String(odd)).toBeNull();
    }
  });

  it('reads an intersection or a named place as the street', () => {
    expect(parseUsAddress('Elkton Rd & W Main St, Newark, DE 19711, USA')?.street).toBe('Elkton Rd & W Main St');
    expect(parseUsAddress('One Customs House, Wilmington, DE 19801, USA')?.street).toBe('One Customs House');
  });
});

describe('matchedKey', () => {
  it('is the key the area sheet sends for an estimate started from the lookup', () => {
    expect(matchedKey({ address: '3 Cross Gable Ct, Newark, DE 19711, USA' })).toBe(addressKey('3 Cross Gable Ct, Newark, DE 19711'));
    expect(matchedKey({ address: '3 Cross Gable Ct, Newark, DE 19711, USA' })).toBe('3 cross gable ct newark de 19711');
  });

  it('is null for a tapped roof or an address that is not a whole US address', () => {
    expect(matchedKey({ address: null })).toBeNull();
    expect(matchedKey({ address: 'Newark, DE 19711, USA' })).toBeNull();
  });
});

describe('estimateAddress', () => {
  it("takes Google's address when it has a house number", () => {
    expect(estimateAddress('3 Cross Gable Ct, Newark, DE 19711, USA', '3 cross gable')).toEqual({ street: '3 Cross Gable Ct', city: 'Newark', state: 'DE', zip: '19711' });
  });

  it('keeps the typed house number when Google matched only the road', () => {
    // Typed whole: the typed address.
    expect(estimateAddress('Elkton Rd, Newark, DE 19711, USA', '123 Elkton Rd, Newark, DE 19711')).toEqual({ street: '123 Elkton Rd', city: 'Newark', state: 'DE', zip: '19711' });
    // Typed without the ZIP: the typed number and street, Google's city, state and ZIP.
    expect(estimateAddress('Elkton Rd, Newark, DE 19711, USA', '123 Elkton Rd, Newark DE')).toEqual({ street: '123 Elkton Rd', city: 'Newark', state: 'DE', zip: '19711' });
    expect(estimateAddress('Elkton Rd, Newark, DE 19711, USA', '12B Elkton Rd')).toEqual({ street: '12B Elkton Rd', city: 'Newark', state: 'DE', zip: '19711' });
    // Nothing better typed: Google's, as before.
    expect(estimateAddress('Elkton Rd, Newark, DE 19711, USA', 'Elkton Rd Newark')).toEqual({ street: 'Elkton Rd', city: 'Newark', state: 'DE', zip: '19711' });
    expect(estimateAddress('One Customs House, Wilmington, DE 19801, USA', 'customs house')?.street).toBe('One Customs House');
  });

  it('uses the typed address for a tapped roof when there is no earlier Google address', () => {
    expect(estimateAddress(null, '12 Elkton Rd, Newark, DE 19711')).toEqual({ street: '12 Elkton Rd', city: 'Newark', state: 'DE', zip: '19711' });
    expect(estimateAddress(null, '12 Elkton Rd')).toBeNull();
    expect(estimateAddress(null, null)).toBeNull();
    expect(estimateAddress(undefined, '39.6834,-75.7504')).toBeNull();
  });
});

describe('typed vs matched address', () => {
  const MATCHED = '12 Elkton Rd, Newark, DE 19711, USA';

  it('reads the house number, street and ZIP from an address however it was typed', () => {
    expect(addressParts(MATCHED)).toEqual({ number: '12', line: '12 Elkton Rd', words: ['elkton', 'rd'], zip: '19711' });
    expect(addressParts('878 Elkton Road, Newark DE 19711-5401')).toEqual({ number: '878', line: '878 Elkton Road', words: ['elkton', 'rd'], zip: '19711' });
    expect(addressParts('878 Elkton Rd Newark DE 19711')).toMatchObject({ number: '878', zip: '19711' });
    expect(addressParts('12B N. Main Street #2, Elkton, MD 21921')).toEqual({ number: '12b', line: '12B N. Main Street #2', words: ['n', 'main', 'st'], zip: '21921' });
    expect(addressParts('Elkton Rd, Newark')).toEqual({ number: null, line: 'Elkton Rd', words: ['elkton', 'rd'], zip: null });
    // A 5-digit house number is not a ZIP.
    expect(addressParts('19711 Main St, Bear')).toMatchObject({ number: '19711', zip: null });
    for (const none of ['', null, undefined, '39.6834,-75.7504', '   ']) expect(addressParts(none)).toEqual({ number: null, line: null, words: [], zip: null });
  });

  it('the same house typed differently is not a mismatch', () => {
    for (const typed of [
      '12 Elkton Rd, Newark, DE 19711',
      '12 elkton road, newark de 19711',
      '12 Elkton Rd',
      '12 Elkton',
      '12 Elkton Rd Newark DE 19711',
      'Elkton Rd, Newark',
      '12 N Elkton Rd, Newark',
      '39.6834,-75.7504',
      '',
      null,
    ]) {
      expect(addressMismatch(typed, MATCHED), String(typed)).toBeNull();
    }
    expect(addressMismatch('210 Delaware Ave, Bear', '210 S Delaware Ave, Bear, DE 19701, USA')).toBeNull();
    expect(addressMismatch('1600 Pennsylvania Ave, Washington', '1600 Pennsylvania Avenue NW, Washington, DC 20500, USA')).toBeNull();
    expect(addressMismatch('100 Main St, Newark', '100 W Main St #2, Newark, DE 19716, USA')).toBeNull();
    expect(addressMismatch('12 Elkton Rd', '12-14 Elkton Rd, Newark, DE 19711, USA')).toBeNull();
    // Google matched no street address (a pin, or only a town): nothing to compare.
    expect(addressMismatch('12 Elkton Rd', null)).toBeNull();
  });

  it('another house number, street or ZIP is a mismatch, said the way the banner says it', () => {
    expect(addressMismatch('878 Elkton Rd, Newark, DE 19711', MATCHED)).toEqual({ fields: ['number'], found: '12 Elkton Rd', text: 'Google found 12 Elkton Rd, not 878.' });
    expect(addressMismatch('12 Elkon Rd, Newark, DE 19711', MATCHED)).toEqual({ fields: ['street'], found: '12 Elkton Rd', text: 'Google found 12 Elkton Rd, not 12 Elkon Rd.' });
    expect(addressMismatch('12 Elkton Ct, Newark', MATCHED)?.fields).toEqual(['street']);
    expect(addressMismatch('12 Elkton Rd, Newark, DE 19702', MATCHED)).toEqual({ fields: ['zip'], found: '12 Elkton Rd', text: 'Google found 12 Elkton Rd in ZIP 19711, not 19702.' });
    expect(addressMismatch('878 Ogletown Rd, Newark, DE 19702', MATCHED)).toEqual({ fields: ['number', 'street', 'zip'], found: '12 Elkton Rd', text: 'Google found 12 Elkton Rd, not 878 Ogletown Rd.' });
    expect(addressMismatch('20 Elkton Rd', '12-14 Elkton Rd, Newark, DE 19711, USA')?.fields).toEqual(['number']);
  });
});

describe('another street with the same number (review: E vs W Main St, Oak Hill Rd vs Oak Rd)', () => {
  it('a different leading or trailing direction is another street', () => {
    expect(addressMismatch('12 E Main St, Newark, DE 19711', '12 W Main St, Newark, DE 19711, USA')?.fields).toEqual(['street']);
    expect(addressMismatch('12 E Main St', '12 W Main St, Newark, DE 19711, USA')?.fields).toEqual(['street']);
    expect(addressMismatch('12 North St, Newark', '12 South St, Newark, DE 19711, USA')?.fields).toEqual(['street']);
    expect(addressMismatch('1600 Pennsylvania Ave NE, Washington', '1600 Pennsylvania Avenue NW, Washington, DC 20500, USA')?.fields).toEqual(['street']);
    // A direction on one side only is the same street.
    expect(addressMismatch('12 Main St, Newark', '12 W Main St, Newark, DE 19711, USA')).toBeNull();
    expect(addressMismatch('12 E Main St, Newark', '12 Main St, Newark, DE 19711, USA')).toBeNull();
    expect(addressMismatch('1600 Pennsylvania Ave, Washington', '1600 Pennsylvania Avenue NW, Washington, DC 20500, USA')).toBeNull();
  });

  it('more street words before the type is another street, with or without the town', () => {
    expect(addressMismatch('12 Oak Hill Rd, Newark, DE 19711', '12 Oak Rd, Newark, DE 19711, USA')?.fields).toEqual(['street']);
    expect(addressMismatch('12 Oak Hill Rd', '12 Oak Rd, Newark, DE 19711, USA')?.fields).toEqual(['street']);
    expect(addressMismatch('12 Oak Hill Rd Newark DE 19711', '12 Oak Rd, Newark, DE 19711, USA')?.fields).toEqual(['street']);
    expect(addressMismatch('12 Oak Hill Ct', '12 Oak Rd, Newark, DE 19711, USA')?.fields).toEqual(['street']);
    // An estimate's address (street, city, ST zip): the street part has to be Google's street.
    expect(addressMismatch('12 Oak Hill, Newark, DE 19711', '12 Oak Rd, Newark, DE 19711, USA')?.fields).toEqual(['street']);
    // Typed on one line, the town may follow the street (no street type after it).
    expect(addressMismatch('12 Oak Newark DE 19711', '12 Oak Rd, Newark, DE 19711, USA')).toBeNull();
    expect(addressMismatch('12 Oak Rd Newark DE 19711', '12 Oak Rd, Newark, DE 19711, USA')).toBeNull();
  });
});

describe('the same street spelled another way is not a mismatch (review: Route 896 vs DE-896, Fifth vs 5th)', () => {
  it('route forms', () => {
    for (const typed of ['12 Route 896, Newark, DE 19711', '12 Rte 896, Newark', '12 State Route 896, Newark', '12 DE-896, Newark', '12 Rt 896', '12 SR 896, Newark', '12 Hwy 896, Newark']) {
      expect(addressMismatch(typed, '12 DE-896, Newark, DE 19711, USA'), typed).toBeNull();
    }
    expect(addressMismatch('12 US Route 40, Bear, DE 19701', '12 US-40, Bear, DE 19701, USA')).toBeNull();
    expect(addressMismatch('12 Route 40, Bear', '12 DE-896, Newark, DE 19711, USA')?.fields).toEqual(['street']);
    // A named highway keeps its name.
    expect(addressMismatch('12 Kirkwood Hwy, Wilmington', '12 Kirkwood Hwy, Wilmington, DE 19808, USA')).toBeNull();
  });

  it('ordinal words', () => {
    expect(addressMismatch('12 Fifth Ave, Newark, DE 19711', '12 5th Ave, Newark, DE 19711, USA')).toBeNull();
    expect(addressMismatch('12 First St, Newark', '12 1st St, Newark, DE 19711, USA')).toBeNull();
    expect(addressMismatch('12 Second St, Newark', '12 1st St, Newark, DE 19711, USA')?.fields).toEqual(['street']);
  });
});

describe('the address Start gives a new estimate (review: 878 Elkton Rd matched to 12 Elkton Rd)', () => {
  const MATCHED = '12 Elkton Rd, Newark, DE 19711, USA';

  it('is the typed house first when Google matched another house number, with Google\'s second', () => {
    expect(startAddresses(MATCHED, '878 Elkton Rd, Newark, DE 19711')).toEqual([
      { street: '878 Elkton Rd', city: 'Newark', state: 'DE', zip: '19711' },
      { street: '12 Elkton Rd', city: 'Newark', state: 'DE', zip: '19711' },
    ]);
    // Typed without the town, state or ZIP: the typed number and street with Google's town, state and ZIP.
    expect(startAddresses(MATCHED, '878 Elkton Rd')[0]).toEqual({ street: '878 Elkton Rd', city: 'Newark', state: 'DE', zip: '19711' });
    expect(startAddresses(MATCHED, '878 Elkton Rd Newark DE 19711')[0]).toEqual({ street: '878 Elkton Rd', city: 'Newark', state: 'DE', zip: '19711' });
    expect(startAddresses(MATCHED, '878 elkton road, newark de')[0]).toEqual({ street: '878 elkton road', city: 'Newark', state: 'DE', zip: '19711' });
  });

  it('for a roof tapped on the photo, compares the typed address with the one Google matched first', () => {
    // A pin lookup has no address: `google` is the house's first match (houseLookup().matchedAddress).
    expect(startAddresses(MATCHED, '878 Elkton Rd, Newark, DE 19711')[0]?.street).toBe('878 Elkton Rd');
    // Typed the house Google matched: just Google's.
    expect(startAddresses(MATCHED, '12 Elkton Rd, Newark, DE 19711')).toEqual([{ street: '12 Elkton Rd', city: 'Newark', state: 'DE', zip: '19711' }]);
  });

  it("is Google's alone when the house is the same, only the ZIP differs, or nothing usable was typed", () => {
    expect(startAddresses(MATCHED, '12 Elkton')).toEqual([{ street: '12 Elkton Rd', city: 'Newark', state: 'DE', zip: '19711' }]);
    expect(startAddresses(MATCHED, '12 Elkton Rd, Newark, DE 19702')).toEqual([{ street: '12 Elkton Rd', city: 'Newark', state: 'DE', zip: '19711' }]);
    expect(startAddresses(MATCHED, null)).toEqual([{ street: '12 Elkton Rd', city: 'Newark', state: 'DE', zip: '19711' }]);
    expect(startAddresses('Elkton Rd, Newark, DE 19711, USA', '123 Elkton Rd, Newark DE')).toEqual([{ street: '123 Elkton Rd', city: 'Newark', state: 'DE', zip: '19711' }]);
    expect(startAddresses(null, null)).toEqual([]);
  });
});

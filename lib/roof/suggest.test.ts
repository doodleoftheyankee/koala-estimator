// The address box's suggestions (P1-C), from what this phone already has: the estimates on it
// (the signed-in person's only) and the recent lookups the server let this person read. Filtered
// as the estimator types; nothing here asks Google anything. Made-up names and addresses only.
import { describe, expect, it } from 'vitest';
import type { RecentLookup } from './recent';
import { estimateSuggestions, lookupSuggestions, matchSuggestions, type AddressSuggestion } from './suggest';

const NOW = new Date(2026, 11, 1, 15, 0);
const est = (id: string, ownerId: string, street: string, city: string, state: string, zip: string, first = '', last = '', updatedAt = '2026-12-01T14:00:00.000Z') => ({
  id,
  ownerId,
  updatedAt,
  draft: { customer: { firstName: first, lastName: last }, property: { street, city, state, zip } },
});
const recent = (id: string, label: string, tapped = false, lookedUpAt = new Date(2026, 11, 1, 13, 0).toISOString()): RecentLookup => ({
  id,
  lookedUpAt,
  label,
  tapped,
  by: null,
  atticFloorSqft: 1970,
  deckSqft: 2140,
  lowerRoofSqft: null,
  roofSqft: 2400,
  mainPitch: 6,
});

describe('estimateSuggestions', () => {
  it("lists the signed-in person's estimates on this phone, newest first, with the customer's name", () => {
    const list = estimateSuggestions(
      [
        est('a', 'me', '12 Elkton Rd', 'Newark', 'DE', '19711', 'Pat', 'Example', '2026-12-01T09:00:00.000Z'),
        est('b', 'me', '9 Carport Ct', 'Newark', 'DE', '', '', '', '2026-12-01T12:00:00.000Z'),
        est('c', 'someone-else', '4 Other Ln', 'Newark', 'DE', '19711', 'Sam', 'Sample'),
        est('d', 'me', '', 'Newark', 'DE', ''),
      ],
      'me',
    );
    expect(list).toEqual<AddressSuggestion[]>([
      { address: '9 Carport Ct, Newark, DE', from: 'Estimate', kind: 'estimate' },
      { address: '12 Elkton Rd, Newark, DE 19711', from: 'Estimate · Pat Example', kind: 'estimate' },
    ]);
  });
});

describe('lookupSuggestions', () => {
  it("lists recent lookups by their address (not a roof tapped on the photo), without the country", () => {
    expect(lookupSuggestions([recent('1', '3 Cross Gable Ct, Newark, DE 19711, USA'), recent('2', 'Roof tapped near 12 Elkton Rd, Newark, DE 19711, USA', true), recent('3', '7 Old Rd')], NOW)).toEqual<
      AddressSuggestion[]
    >([
      { address: '3 Cross Gable Ct, Newark, DE 19711', from: 'Looked up today 1:00 PM', kind: 'lookup' },
      { address: '7 Old Rd', from: 'Looked up today 1:00 PM', kind: 'lookup' },
    ]);
  });
});

describe('matchSuggestions', () => {
  const all: AddressSuggestion[] = [
    { address: '9 Carport Ct, Newark, DE', from: 'Estimate', kind: 'estimate' },
    { address: '12 Elkton Rd, Newark, DE 19711', from: 'Estimate · Pat Example', kind: 'estimate' },
    { address: '878 Elkton Rd, Newark, DE 19711', from: 'Estimate', kind: 'estimate' },
    { address: '12 Elkton Rd, Newark, DE 19711', from: 'Looked up today 1:00 PM', kind: 'lookup' },
    { address: '3 Cross Gable Ct, Newark, DE 19711', from: 'Looked up today 1:00 PM', kind: 'lookup' },
    { address: '120 East Main St, Newark, DE 19711', from: 'Looked up today 1:00 PM', kind: 'lookup' },
  ];

  it("'12 E' finds 12 Elkton Rd from the estimate, once, and 120 East Main St (each word typed starts a word, in order)", () => {
    const got = matchSuggestions('12 E', all);
    expect(got.map((s) => s.address)).toEqual(['12 Elkton Rd, Newark, DE 19711', '120 East Main St, Newark, DE 19711']);
    expect(got[0]!.from).toBe('Estimate · Pat Example');
  });

  it('matches whatever the case, commas and spaces; the house number first', () => {
    expect(matchSuggestions('elkton', all).map((s) => s.address)).toEqual(['12 Elkton Rd, Newark, DE 19711', '878 Elkton Rd, Newark, DE 19711']);
    expect(matchSuggestions('  878 ,elk ', all).map((s) => s.address)).toEqual(['878 Elkton Rd, Newark, DE 19711']);
    expect(matchSuggestions('Newark 12', all)).toEqual([]);
  });

  it('nothing for nothing typed, nothing when the box already holds the address, and at most five', () => {
    expect(matchSuggestions('', all)).toEqual([]);
    expect(matchSuggestions('  ', all)).toEqual([]);
    expect(matchSuggestions('12 Elkton Rd, Newark, DE 19711', all)).toEqual([]);
    expect(matchSuggestions('12 elkton rd newark de 19711 usa', all)).toEqual([]);
    expect(matchSuggestions('Newark', all)).toHaveLength(5);
    expect(matchSuggestions('Newark', all, 2)).toHaveLength(2);
  });
});

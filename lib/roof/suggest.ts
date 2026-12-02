// The Roof lookup page's address suggestions, from what this phone already has (P1-C): the
// signed-in person's estimates on it, and the recent lookups the server let this person read (row-
// level security: an estimator's own, the owner's everyone's). Filtered as the estimator types;
// nothing here asks Google anything, so typing costs nothing. Pure.
import { addressKey, whenText } from './lookup';
import type { RecentLookup } from './recent';

export interface AddressSuggestion {
  /** The address as it goes into the box. */
  address: string;
  /** Where it comes from, in a few words: "Estimate · Pat Example", "Looked up today 1:00 PM". */
  from: string;
  kind: 'estimate' | 'lookup';
}

/** The parts of a stored estimate the suggestions read. */
export interface EstimateForSuggestion {
  ownerId: string;
  updatedAt: string;
  draft: {
    customer: { firstName: string; lastName: string };
    property: { street: string; city: string; state: string; zip: string };
  };
}

/** How many suggestions the box lists. */
export const SUGGESTION_LIMIT = 5;

const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
const withoutCountry = (s: string) => clean(s).replace(/,\s*(?:usa|us|united states(?: of america)?)$/i, '');

/**
 * The person's estimates on this phone as suggestions, newest change first: the street, town, state
 * and ZIP as far as each has them (none without a street), with the customer's name when there is one.
 * Only `me`'s: the phone keeps another person's unsynced estimates hidden, and so do these.
 */
export function estimateSuggestions(estimates: readonly EstimateForSuggestion[], me: string): AddressSuggestion[] {
  return [...estimates]
    .filter((e) => e.ownerId === me && clean(e.draft.property.street))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .map((e) => {
      const p = e.draft.property;
      const stateZip = clean(`${p.state} ${p.zip}`);
      const name = clean(`${e.draft.customer.firstName} ${e.draft.customer.lastName}`);
      return { address: [p.street, p.city, stateZip].map(clean).filter(Boolean).join(', '), from: name ? `Estimate · ${name}` : 'Estimate', kind: 'estimate' as const };
    });
}

/** Recent lookups of an address as suggestions (a roof tapped on the photo has none), without the country. */
export function lookupSuggestions(recent: readonly RecentLookup[], now: Date = new Date()): AddressSuggestion[] {
  return recent.filter((r) => !r.tapped && clean(r.label)).map((r) => ({ address: withoutCountry(r.label), from: `Looked up ${whenText(new Date(r.lookedUpAt), now)}`, kind: 'lookup' as const }));
}

/** Words for matching: lower case, split at spaces and commas. */
const words = (s: string) =>
  s
    .toLowerCase()
    .split(/[\s,]+/)
    .filter(Boolean);

/** Where each typed word starts a word of the address, in order; -1 for the first when they don't all. */
function firstMatch(typed: readonly string[], address: readonly string[]): number {
  let at = 0;
  let first = -1;
  for (const t of typed) {
    while (at < address.length && !address[at]!.startsWith(t)) at++;
    if (at === address.length) return -1;
    if (first === -1) first = at;
    at++;
  }
  return first;
}

/**
 * The suggestions for what is typed: each typed word starts a word of the address, in order ("12 E"
 * finds 12 Elkton Rd and 120 East Main St); a match on the house number first, then in the order
 * given (estimates before lookups). One per address (the first), none for the address already in
 * the box, at most `limit`.
 */
export function matchSuggestions(typed: string, all: readonly AddressSuggestion[], limit = SUGGESTION_LIMIT): AddressSuggestion[] {
  const t = words(typed);
  if (!t.length) return [];
  const inBox = addressKey(withoutCountry(typed));
  const seen = new Set<string>([inBox]);
  const hits: Array<{ s: AddressSuggestion; first: number; i: number }> = [];
  all.forEach((s, i) => {
    const key = addressKey(s.address);
    if (seen.has(key)) return;
    const first = firstMatch(t, words(s.address));
    if (first === -1) return;
    seen.add(key);
    hits.push({ s, first, i });
  });
  return hits
    .sort((a, b) => Number(a.first !== 0) - Number(b.first !== 0) || a.i - b.i)
    .slice(0, limit)
    .map((h) => h.s);
}

// Matching a booking to a customer: the last 10 digits of a phone, an email in lower case, a street
// (lower case, punctuation out, common words shortened) with the first 5 digits of the ZIP, and a
// house apart from its unit. Null when there is too little to match on. Two records match when they
// share a phone or an email, or are at the same house (sameHouse: the street without its unit and
// the ZIP, and the same unit or a unit on one side only). The app uses them to find a new estimate's
// booked visit and to suggest a booked job's possible signed quotes to the office; the database
// never joins a quote and a booking on them (supabase/migrations/20261205000001_booked_jobs.sql has
// the same street and house keys: booking_street_key, booking_house_key, booking_unit_key and
// booking_same_house). Pure.

const STREET_WORDS: Readonly<Record<string, string>> = {
  street: 'st',
  road: 'rd',
  avenue: 'ave',
  av: 'ave',
  drive: 'dr',
  lane: 'ln',
  court: 'ct',
  place: 'pl',
  boulevard: 'blvd',
  circle: 'cir',
  terrace: 'ter',
  parkway: 'pkwy',
  highway: 'hwy',
  square: 'sq',
  trail: 'trl',
  north: 'n',
  south: 's',
  east: 'e',
  west: 'w',
};

/** "(555) 010-0142" -> "5550100142": the last 10 digits; null with fewer than 10. */
export function phoneKey(phone: string | null | undefined): string | null {
  const digits = (phone ?? '').replace(/[^0-9]/g, '');
  return digits.length >= 10 ? digits.slice(-10) : null;
}

/** " Alex.Sample@Example.com " -> "alex.sample@example.com"; null without a name before an @. */
export function emailKey(email: string | null | undefined): string | null {
  const e = (email ?? '').trim().toLowerCase();
  return e.indexOf('@') > 0 ? e : null;
}

/** "12 Example Road", "19711-1234" -> "12 example rd|19711"; null without a street or a 5-digit ZIP. */
export function streetKey(street: string | null | undefined, zip: string | null | undefined): string | null {
  const words = (street ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter((w) => w !== '')
    .map((w) => STREET_WORDS[w] ?? w);
  const s = words.join(' ');
  const z = /^[0-9]{5}/.exec((zip ?? '').replace(/[^0-9]/g, ''))?.[0] ?? null;
  return s !== '' && z !== null ? `${s}|${z}` : null;
}

/**
 * Where a unit starts in a street: a comma, a "#", or the word apt, apartment, unit, suite or ste
 * (also run into its number, "Apt2"), as booking_house_key and booking_unit_key.
 */
const UNIT_START = /(,|#|\b(?:apt|apartment|unit|suite|ste)(?:\b|(?=[0-9]))).*$/s;
const UNIT_WORDS = /\b(?:apt|apartment|unit|suite|ste)(?:\b|(?=[0-9]))|#/g;

/** The house: the street before its unit, with the ZIP. "34 Fictional Ave, Apt 2", "19713" -> "34 fictional ave|19713". */
export function houseKey(street: string | null | undefined, zip: string | null | undefined): string | null {
  return streetKey((street ?? '').toLowerCase().replace(UNIT_START, ''), zip);
}

/** The unit: what follows the house in the street, and Address2, without its word. ("34 Fictional Ave", "Apt. 2") -> "2"; null when none. */
export function unitKey(street: string | null | undefined, street2?: string | null): string | null {
  const inStreet = UNIT_START.exec((street ?? '').toLowerCase())?.[0] ?? '';
  const u = `${inStreet} ${(street2 ?? '').toLowerCase()}`
    .replace(UNIT_WORDS, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  return u === '' ? null : u;
}

export interface MatchFields {
  phone?: string | null;
  email?: string | null;
  street?: string | null;
  /** A booking's Address2 (ServiceMinder), a unit of the street's house. */
  street2?: string | null;
  zip?: string | null;
}

/**
 * True when the two are the same house: the same street without its unit and the same ZIP, and the
 * same unit, or a unit on one side only. False when either has no house to match on.
 */
export function sameHouse(a: MatchFields, b: MatchFields): boolean {
  const ha = houseKey(a.street, a.zip);
  const hb = houseKey(b.street, b.zip);
  if (ha === null || hb === null || ha !== hb) return false;
  const ua = unitKey(a.street, a.street2);
  const ub = unitKey(b.street, b.street2);
  return ua === null || ub === null || ua === ub;
}

/** A record's keys as 'p:', 'e:' and 's:' strings. */
export function matchKeys(r: MatchFields): string[] {
  const keys: string[] = [];
  const p = phoneKey(r.phone);
  const e = emailKey(r.email);
  const s = streetKey(r.street, r.zip);
  if (p) keys.push(`p:${p}`);
  if (e) keys.push(`e:${e}`);
  if (s) keys.push(`s:${s}`);
  return keys;
}

/**
 * True when the two are the same customer at the same house: the same house (sameHouse), or a shared
 * phone or email when one of the two has no house to match on. Two houses apart are never one
 * customer's visit and estimate however much else they share: a landlord, or a family, books
 * several houses under one phone or email.
 */
export function sameCustomer(a: MatchFields, b: MatchFields): boolean {
  const on = matchedOn(a, b);
  if (on.includes('address')) return true;
  if (houseKey(a.street, a.zip) !== null && houseKey(b.street, b.zip) !== null) return false;
  return on.length > 0;
}

/** What the two have in common, in words ("phone", "email", "address"); empty when nothing. */
export function matchedOn(a: MatchFields, b: MatchFields): Array<'phone' | 'email' | 'address'> {
  const out: Array<'phone' | 'email' | 'address'> = [];
  const pa = phoneKey(a.phone);
  const ea = emailKey(a.email);
  if (pa !== null && pa === phoneKey(b.phone)) out.push('phone');
  if (ea !== null && ea === emailKey(b.email)) out.push('email');
  if (sameHouse(a, b)) out.push('address');
  return out;
}

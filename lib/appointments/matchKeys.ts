// Matching a booking to a customer, the same way the database does (booking_phone_key,
// booking_email_key and booking_street_key in supabase/migrations/20261205000001_booked_jobs.sql):
// the last 10 digits of a phone, an email in lower case, a street (lower case, punctuation out,
// common words shortened) with the first 5 digits of the ZIP. Null when there is too little to
// match on. Two records match when they share any key. Pure.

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

export interface MatchFields {
  phone?: string | null;
  email?: string | null;
  street?: string | null;
  zip?: string | null;
}

/** A record's keys as 'p:', 'e:' and 's:' strings (as the database's booking_keys). */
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

/** True when the two share a phone, an email or a street and ZIP. */
export function sameCustomer(a: MatchFields, b: MatchFields): boolean {
  const theirs = new Set(matchKeys(b));
  return matchKeys(a).some((k) => theirs.has(k));
}

/** What the two have in common, in words ("phone", "email", "address"); empty when nothing. */
export function matchedOn(a: MatchFields, b: MatchFields): Array<'phone' | 'email' | 'address'> {
  const theirs = new Set(matchKeys(b));
  const shared = matchKeys(a).filter((k) => theirs.has(k));
  const out: Array<'phone' | 'email' | 'address'> = [];
  if (shared.some((k) => k.startsWith('p:'))) out.push('phone');
  if (shared.some((k) => k.startsWith('e:'))) out.push('email');
  if (shared.some((k) => k.startsWith('s:'))) out.push('address');
  return out;
}

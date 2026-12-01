// Reads the US address Google matched ("12 Elkton Rd, Newark, DE 19711, USA") into the estimate's
// street, city, state and ZIP, for "Start an estimate here" on the Roof lookup page, and the match
// key the server finds a saved lookup by. Pure.
import { addressKey, lookupAddress, type RoofResult } from './lookup';

export interface UsAddress {
  street: string;
  city: string;
  /** Two capital letters. */
  state: string;
  /** Five digits (a ZIP+4 is cut to its first five). */
  zip: string;
}

/** USPS state codes: the states, DC, and the territories Google can place. */
export const STATES = new Set(
  'AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY PR VI GU AS MP'.split(' '),
);
/** The estimate form's limits on street and city. */
const MAX_STREET = 120;
const MAX_CITY = 60;

/**
 * Street, city, state and ZIP from a formatted US address, or null when it isn't one with all four
 * (no street number line, no ZIP, another country, a pin with no address). A suite on its own line
 * stays with the street ("123 Main St, Suite 400").
 */
export function parseUsAddress(text: string | null | undefined): UsAddress | null {
  if (!text) return null;
  const parts = text
    .split(',')
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  if (parts.length && /^(usa|us|u\.s\.a?\.?|united states(?: of america)?)$/i.test(parts.at(-1)!)) parts.pop();
  // "DE 19711", or the state and ZIP as two parts ("DE, 19711").
  if (parts.length >= 2 && /^\d{5}(?:-\d{4})?$/.test(parts.at(-1)!) && /^[A-Za-z]{2}$/.test(parts.at(-2)!)) {
    const zip = parts.pop()!;
    parts.push(`${parts.pop()!} ${zip}`);
  }
  if (parts.length < 3) return null;
  const m = /^([A-Za-z]{2})\s+(\d{5})(?:-\d{4})?$/.exec(parts.at(-1)!);
  if (!m) return null;
  const state = m[1]!.toUpperCase();
  if (!STATES.has(state)) return null;
  const city = parts.at(-2)!;
  const street = parts.slice(0, -2).join(', ');
  if (!/[A-Za-z]/.test(city) || /\d{5}/.test(city) || !/[A-Za-z]/.test(street)) return null;
  if (street.length > MAX_STREET || city.length > MAX_CITY) return null;
  return { street, city, state, zip: m[2]! };
}

/** A street that starts with a house number ("12 Elkton Rd", "12B Elkton Rd"). */
const numbered = (a: UsAddress | null) => (a && /^\d/.test(a.street) ? a : null);

/**
 * The address for "Start an estimate here", from Google's address for the house and what was typed:
 * Google's when it has a house number; else the typed address when it is a whole one with a number;
 * else the typed number and street with Google's city, state and ZIP (Google matched only the road);
 * else Google's (a named place or a corner). Null when neither is a whole US address. For a roof
 * tapped on the photo, `google` is the address Google matched when the house was first looked up.
 */
export function estimateAddress(google: string | null | undefined, typed: string | null | undefined): UsAddress | null {
  const g = parseUsAddress(google);
  const t = parseUsAddress(typed);
  if (numbered(g)) return g;
  if (numbered(t)) return t;
  const street = (typed ?? '').split(',')[0]!.replace(/\s+/g, ' ').trim();
  if (g && /^\d+[A-Za-z]?\s+\S*[A-Za-z]/.test(street) && street.length <= MAX_STREET) return { ...g, street };
  return g ?? t;
}

/** Two addresses that are the same (street, town, state and ZIP, whatever the case). */
const sameAddress = (a: UsAddress, b: UsAddress) => (['street', 'city', 'state', 'zip'] as const).every((k) => a[k].toLowerCase() === b[k].toLowerCase());

/**
 * The house number and street as typed, without the town, state and ZIP that may follow it on one
 * line ("878 Elkton Rd Newark DE 19711" is 878 Elkton Rd in Newark); null without a house number.
 */
function typedStreet(typed: string | null | undefined, g: UsAddress): string | null {
  const clean = (typed ?? '').replace(/\s+/g, ' ').trim();
  let street = clean.split(',')[0]!.trim();
  if (!clean.includes(',')) {
    const escape = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    street = street
      .replace(/\s+\d{5}(?:-\d{4})?$/, '')
      .replace(new RegExp(`\\s+${escape(g.state)}$`, 'i'), '')
      .replace(new RegExp(`\\s+${escape(g.city)}$`, 'i'), '');
  }
  return /^\d+[A-Za-z]?\s+\S*[A-Za-z]/.test(street) && street.length <= MAX_STREET ? street : null;
}

/**
 * The addresses "Start an estimate here" can give the new estimate, the one to use first. Usually
 * just Google's (estimateAddress). When Google matched another house number or street than the one
 * typed (the hazard "Google found 12 Elkton Rd, not 878."), the estimator then either said Right
 * house on Google's outline or tapped the right roof: either way the house is the one they typed,
 * so the typed address comes first (whole when typed whole, else the typed number and street with
 * Google's town, state and ZIP), and Google's second, in case the typed one was a typo. For a roof
 * tapped on the photo, `google` is the address Google matched when the house was first looked up.
 */
export function startAddresses(google: string | null | undefined, typed: string | null | undefined): UsAddress[] {
  const fromGoogle = estimateAddress(google, typed);
  const only = fromGoogle ? [fromGoogle] : [];
  const m = addressMismatch(typed, google);
  if (!m || !(m.fields.includes('number') || m.fields.includes('street'))) return only;
  const g = parseUsAddress(google);
  const whole = parseUsAddress(typed);
  const street = whole ? null : g ? typedStreet(typed, g) : null;
  const mine = numbered(whole) ?? (g && street ? { ...g, street } : null);
  if (!mine) return only;
  return fromGoogle && !sameAddress(fromGoogle, mine) ? [mine, fromGoogle] : [mine];
}

// ---------------------------------------------------------------------------------------------
// Typed vs matched: did Google find the house that was typed?
// ---------------------------------------------------------------------------------------------

/** The parts of an address compared with Google's: house number, street line and ZIP (each null when not there). */
export interface AddressParts {
  /** "12", "12b", "12-14" (lower case). */
  number: string | null;
  /** The street line as written ("878 Elkton Rd"), and its words in a standard form. */
  line: string | null;
  words: string[];
  /** Five digits. */
  zip: string | null;
}

/** Street words in one form: Road and Rd, North and N are the same street. */
export const STREET_WORDS: Record<string, string> = {
  road: 'rd', street: 'st', avenue: 'ave', av: 'ave', drive: 'dr', lane: 'ln', court: 'ct', boulevard: 'blvd', place: 'pl', terrace: 'ter',
  circle: 'cir', highway: 'hwy', parkway: 'pkwy', pike: 'pike', way: 'way', trail: 'trl', square: 'sq', alley: 'aly', crossing: 'xing',
  north: 'n', south: 's', east: 'e', west: 'w', northeast: 'ne', northwest: 'nw', southeast: 'se', southwest: 'sw', mount: 'mt', saint: 'st',
};
/** Street types: a street typed without one ("Elkton") is the same street. */
export const STREET_TYPES = new Set(['rd', 'st', 'ave', 'dr', 'ln', 'ct', 'blvd', 'pl', 'ter', 'cir', 'hwy', 'pkwy', 'pike', 'way', 'trl', 'sq', 'aly', 'xing', 'run', 'loop', 'row']);
export const DIRECTIONS = new Set(['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']);

/** Ordinal words as Google writes them ("Fifth Ave" is 5th Ave). */
const ORDINALS: Record<string, string> = {
  first: '1st', second: '2nd', third: '3rd', fourth: '4th', fifth: '5th', sixth: '6th', seventh: '7th', eighth: '8th', ninth: '9th', tenth: '10th', eleventh: '11th', twelfth: '12th',
};
/** Words that name a numbered route when a number follows ("Route 896", "Hwy 40", "SR 2"). */
const ROUTE_WORDS = new Set(['route', 'rte', 'rt', 'sr', 'hwy', 'us']);

/**
 * Numbered routes in one form, "rt 896", however they are written: "Route 896", "State Route 896",
 * "US Route 40", "US 40", "Hwy 40", "DE-896", "US-40". A named highway ("Kirkwood Hwy") keeps its name.
 */
function routes(ws: readonly string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < ws.length; i++) {
    const w = ws[i]!;
    const next = ws[i + 1];
    const hyphen = /^[a-z]{1,3}-(\d+[a-z]?)$/.exec(w);
    if (hyphen) out.push('rt', hyphen[1]!);
    else if ((w === 'state' || w === 'us' || w === 'county') && next !== undefined && ROUTE_WORDS.has(next) && /^\d/.test(ws[i + 2] ?? '')) continue;
    else if (ROUTE_WORDS.has(w) && next !== undefined && /^\d+[a-z]?$/.test(next)) out.push('rt');
    else out.push(ORDINALS[w] ?? w);
  }
  return out;
}

/** A street line's words in the standard form, without a unit ("#2", "Apt 4", "Suite 400"). */
const words = (text: string) =>
  routes(
    text
      .toLowerCase()
      .split(/#|\b(?:apt|apartment|unit|ste|suite|bldg|lot)\b/)[0]!
      .replace(/\./g, ' ')
      .split(/[\s,]+/)
      .filter(Boolean)
      .map((w) => STREET_WORDS[w] ?? w),
  );

/**
 * House number, street line and ZIP from an address as typed ("878 Elkton Rd, Newark DE 19711",
 * "878 Elkton Road") or as Google matched it. A "lat,lng" pin or empty text has none of them.
 */
export function addressParts(text: string | null | undefined): AddressParts {
  const none: AddressParts = { number: null, line: null, words: [], zip: null };
  const clean = (text ?? '').replace(/\s+/g, ' ').trim();
  if (!clean || /^-?\d{1,2}(?:\.\d+)?\s*,\s*-?\d{1,3}(?:\.\d+)?$/.test(clean)) return none;
  const [first = '', ...rest] = clean.split(',').map((p) => p.trim());
  const m = /^(\d+[A-Za-z]?(?:-\d+[A-Za-z]?)?)\s+(.*[A-Za-z].*)$/.exec(first);
  const number = m ? m[1]!.toLowerCase() : null;
  const line = /[A-Za-z]/.test(first) ? first : null;
  // The ZIP is in a later part ("…, DE 19711"), or at the very end of a one-part address: never the house number.
  const after = rest.length ? rest.join(' ') : m ? m[2]! : '';
  const zip = /(?:^|\s)(\d{5})(?:-\d{4})?\s*(?:usa|us)?\s*$/i.exec(after)?.[1] ?? null;
  return { number, line, words: line ? words(m ? m[2]! : first) : [], zip };
}

/** A street's leading direction ("E Main St": e), or null. */
const leadDir = (ws: readonly string[]) => (ws.length > 1 && DIRECTIONS.has(ws[0]!) ? ws[0]! : null);
/** Street words without a leading direction ("N Elkton Rd" is Elkton Rd). */
const lead = (ws: readonly string[]) => (leadDir(ws) ? ws.slice(1) : [...ws]);

/** A street's own words: no leading direction, no street type or direction at the end. */
function core(ws: readonly string[]): string[] {
  const out = lead(ws);
  while (out.length > 1 && (STREET_TYPES.has(out.at(-1)!) || DIRECTIONS.has(out.at(-1)!))) out.pop();
  return out;
}

const startsWith = (a: readonly string[], b: readonly string[]) => b.length > 0 && b.every((w, i) => a[i] === w);

/** Whether a typed house number is the one Google matched ("12" is in "12-14"). */
function sameNumber(typed: string, matched: string): boolean {
  if (typed === matched) return true;
  const range = /^(\d+)-(\d+)$/.exec(matched);
  return Boolean(range && /^\d+$/.test(typed) && Number(typed) >= Number(range[1]) && Number(typed) <= Number(range[2]));
}

export interface AddressMismatch {
  /** What differs. */
  fields: Array<'number' | 'street' | 'zip'>;
  /** Google's street line ("12 Elkton Rd"). */
  found: string;
  /** "Google found 12 Elkton Rd, not 878." */
  text: string;
}

/**
 * Whether the typed street is the one Google matched (each word list without the house number).
 * "Road" and "Rd", "Fifth" and "5th", "Route 896" and "DE-896" are the same; a street typed without
 * its type is the same. A leading or trailing direction on both sides has to agree (E Main St is not
 * W Main St; a direction on one side only is fine). The typed street part ("878 Elkton Rd" of
 * "878 Elkton Rd, Newark, DE 19711", an estimate's address) may only add Google's type and
 * direction; typed on one line ("878 Elkton Rd Newark DE 19711") the town may follow the street,
 * but more street words before a street type make another street (Oak Hill Rd is not Oak Rd).
 */
function sameStreet(typedWords: readonly string[], googleWords: readonly string[], oneLine: boolean): boolean {
  if (!typedWords.length || !googleWords.length) return true;
  const tl = leadDir(typedWords);
  const gl = leadDir(googleWords);
  if (tl && gl && tl !== gl) return false;
  const t = lead(typedWords);
  const g = lead(googleWords);
  const gc = core(googleWords);
  const gEnd = g.slice(gc.length);
  const gType = gEnd.find((w) => STREET_TYPES.has(w)) ?? null;
  const gDir = gEnd.find((w) => DIRECTIONS.has(w)) ?? null;
  if (!startsWith(t, gc)) return false;
  const rest = t.slice(gc.length);
  const typeOk = (w: string) => !gType || w === gType;
  const dirOk = (w: string | undefined) => w === undefined || !DIRECTIONS.has(w) || !gDir || w === gDir;
  if (oneLine) {
    const k = rest.findIndex((w) => STREET_TYPES.has(w));
    if (k === 0) return typeOk(rest[0]!) && dirOk(rest[1]);
    // "Oak Hill Rd" against Oak Rd: street words before a street type are another street.
    if (k > 0 && k <= 2) return false;
    return dirOk(rest[0]);
  }
  return rest.every((w) => (STREET_TYPES.has(w) ? typeOk(w) : DIRECTIONS.has(w) ? dirOk(w) : false));
}

/**
 * Whether Google matched a different house from the one typed: another house number, another
 * street or another ZIP (each compared only when both have it; see sameStreet for the street).
 * Null when they agree or Google matched no street address (a pin).
 */
export function addressMismatch(typed: string | null | undefined, matched: string | null | undefined): AddressMismatch | null {
  const t = addressParts(typed);
  const g = addressParts(matched);
  if (!g.line || !t.line) return null;
  const fields: AddressMismatch['fields'] = [];
  if (t.number && g.number && !sameNumber(t.number, g.number)) fields.push('number');
  if (!sameStreet(t.words, g.words, !(typed ?? '').includes(','))) fields.push('street');
  if (t.zip && g.zip && t.zip !== g.zip) fields.push('zip');
  if (!fields.length) return null;
  const found = g.line;
  const typedLine = t.line;
  const text = fields.includes('street')
    ? `Google found ${found}, not ${typedLine}.`
    : fields.includes('number')
      ? `Google found ${found}, not ${t.number}.`
      : `Google found ${found} in ZIP ${g.zip}, not ${t.zip}.`;
  return { fields, found, text };
}

/**
 * The match key of the address Google matched for a lookup, as an estimate made from it would look
 * the house up (its street, city, state and ZIP), or null when that isn't a whole US address.
 */
export function matchedKey(r: Pick<RoofResult, 'address'>): string | null {
  const parsed = parseUsAddress(r.address);
  const address = parsed ? lookupAddress(parsed) : null;
  return address ? addressKey(address) : null;
}

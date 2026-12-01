// What the Roof lookup page's address box makes of what was typed, before any lookup (no Google
// call): a spot ("lat,lng", an old map-pin link), or an address with enough in it for Google to
// find the house: a house number and street, and the town or the ZIP. When something is missing, a
// short message says exactly what to add ("Add the town or ZIP."), instead of the box's hint turned
// red. When the address names neither a state nor a ZIP, the state the business works in is added
// (the state of the shop address in the business profile, which the phone has with its pricing
// bundle), so Google looks in the right state; never a state from the code. Also reads a typed
// address into street, town, state and ZIP for an estimate made from it (Measure by hand). Pure.
import { DIRECTIONS, STATES, STREET_TYPES, STREET_WORDS } from './address';
import { parseLatLng, type LatLng } from './lookup';
import { STATE_NAMES } from '@/lib/quotes/consent';

/** What the box says instead of looking up. */
export const TYPED_MESSAGES = {
  empty: 'Type the address first.',
  street: 'Add the street.',
  number: 'Add the house number.',
  town: 'Add the town or ZIP.',
  long: 'That is too long for an address.',
} as const;

/**
 * The server's longest typed address (lib/roof/lookup roofRequestSchema). Its shortest (5) is never
 * a problem: a house number, a street and a town or ZIP are longer.
 */
const MAX_LENGTH = 200;
/** The estimate form's limits on street and city (as lib/roof/address). */
const MAX_STREET = 120;
const MAX_CITY = 60;

export interface TypedParts {
  /** The house number and street (with a unit typed after it); '' when none. */
  street: string;
  city: string;
  /** Two capital letters, or ''. */
  state: string;
  /** Five digits, or ''. */
  zip: string;
}

export type TypedAddress =
  | { ok: true; pin: LatLng }
  | {
      ok: true;
      pin: null;
      /** What to look up: as typed (spaces tidied), with the business's state when it was added. */
      address: string;
      /** The state added, or null. */
      stateAdded: string | null;
    }
  | { ok: false; message: string };

/** Spaces tidied; commas and spaces trimmed from both ends. */
const tidy = (text: string) =>
  text
    .replace(/\s+/g, ' ')
    .replace(/\s*,\s*/g, ', ')
    .replace(/^[\s,]+|[\s,]+$/g, '');

/** The text without a country at the end ("…, USA", "… United States"). */
const withoutCountry = (text: string) => text.replace(/(?:,\s*|\s+)(?:usa|u\.s\.a\.?|united states(?: of america)?)$/i, '').replace(/,\s*us$/i, '');

/** State names, longest first ("West Virginia" before "Virginia"), with their codes. */
const NAMES: ReadonlyArray<readonly [string, string]> = Object.entries(STATE_NAMES)
  .map(([code, name]) => [name.toLowerCase(), code] as const)
  .sort((a, b) => b[0].length - a[0].length);

/**
 * A state at the end of some text: its code ("Newark DE", "DE"), or its name after something else
 * ("Newark Delaware"; a name on its own only when `alone` says it can't be the town).
 */
function trailingState(raw: string, alone: boolean): { state: string; before: string } | null {
  // "Pa." is PA.
  const text = raw.replace(/\.$/, '');
  const code = /^(.*?)\s*\b([A-Za-z]{2})$/.exec(text);
  if (code && STATES.has(code[2]!.toUpperCase())) return { state: code[2]!.toUpperCase(), before: code[1]!.trim() };
  const lower = text.toLowerCase();
  for (const [name, c] of NAMES) {
    if (lower === name && alone) return { state: c, before: '' };
    if (lower.endsWith(` ${name}`) && /[a-z]/i.test(text.slice(0, -name.length))) return { state: c, before: text.slice(0, -name.length - 1).trim() };
  }
  return null;
}

/** A unit after the street ("Apt 4", "#2", "Suite 400"): how many words it takes from `i`, or 0. */
function unitAt(words: readonly string[], i: number): number {
  const w = words[i];
  if (!w) return 0;
  if (/^#\S+$/.test(w)) return 1;
  if (/^(apt|apartment|unit|ste|suite|bldg|lot)\.?$/i.test(w)) return words[i + 1] ? 2 : 1;
  return 0;
}

/** A word in the standard street form ("Road" is rd). */
const streetWord = (w: string) => {
  const l = w.toLowerCase().replace(/\.$/, '');
  return STREET_WORDS[l] ?? l;
};

/**
 * The street, town, state and ZIP in an address as typed: "12 Elkton Rd, Newark, DE 19711", or
 * on one line ("12 Elkton Rd Newark DE 19711", where the town is what follows the street type).
 * A part not there is ''. A unit typed after the street stays with it.
 */
export function typedParts(text: string): TypedParts {
  let body = withoutCountry(tidy(text));
  let zip = '';
  const z = /(?:^|[\s,])(\d{5})(?:-\d{4})?$/.exec(body);
  if (z) {
    zip = z[1]!;
    body = body.slice(0, z.index).replace(/[\s,]+$/, '');
  }
  const parts = body
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  let street = '';
  let city = '';
  let state = '';
  if (parts.length >= 2) {
    const rest = parts.slice(1);
    const st = trailingState(rest.at(-1)!, rest.length >= 2);
    if (st) {
      state = st.state;
      rest[rest.length - 1] = st.before;
    }
    const towns = rest.filter((p) => /[A-Za-z]/.test(p));
    city = towns.at(-1) ?? '';
    // Anything between the street and the town (a unit on its own) stays with the street.
    street = [parts[0]!, ...rest.slice(0, city ? rest.lastIndexOf(city) : rest.length).filter(Boolean)].join(', ');
  } else if (parts.length === 1) {
    const words = parts[0]!.split(' ');
    // The last street type after the house number ends the street ("12 Elkton Rd | Newark DE").
    let k = -1;
    for (let i = words.length - 1; i >= 1; i--) {
      if (STREET_TYPES.has(streetWord(words[i]!))) {
        k = i;
        break;
      }
    }
    let end = k + 1;
    if (k >= 1) {
      while (end < words.length) {
        const unit = unitAt(words, end);
        if (unit) end += unit;
        else if (DIRECTIONS.has(streetWord(words[end]!)) && end === k + 1) end += 1;
        else break;
      }
    }
    let after = k >= 1 ? words.slice(end).join(' ') : '';
    street = k >= 1 ? words.slice(0, end).join(' ') : parts[0]!;
    if (k >= 1 && after) {
      const st = trailingState(after, false);
      if (st) {
        state = st.state;
        after = st.before;
      }
    } else if (k < 1 && words.length > 2) {
      // No street type: only a state code at the very end can be told apart ("12 Elkton DE").
      const st = /^([A-Za-z]{2})$/.exec(words.at(-1)!);
      if (st && STATES.has(st[1]!.toUpperCase())) {
        state = st[1]!.toUpperCase();
        street = words.slice(0, -1).join(' ');
      }
    }
    city = after;
  }
  return { street: street.slice(0, MAX_STREET), city: city.slice(0, MAX_CITY), state, zip };
}

/**
 * What the box does with what was typed: a spot to look up, an address to look up (with the
 * business's state added when it names no state or ZIP; `state` is that state, from the business
 * profile, or nothing), or what to add first.
 */
export function checkTypedAddress(text: string, opts: { state?: string | null } = {}): TypedAddress {
  const clean = tidy(text);
  if (!clean) return { ok: false, message: TYPED_MESSAGES.empty };
  const pin = parseLatLng(clean);
  if (pin) return { ok: true, pin };
  if (clean.length > MAX_LENGTH) return { ok: false, message: TYPED_MESSAGES.long };
  const p = typedParts(clean);
  if (!/[A-Za-z]/.test(p.street)) return { ok: false, message: TYPED_MESSAGES.street };
  if (!/\d/.test(p.street)) return { ok: false, message: TYPED_MESSAGES.number };
  if (!p.city && !p.zip) return { ok: false, message: TYPED_MESSAGES.town };
  const own = (opts.state ?? '').trim().toUpperCase();
  const add = !p.state && !p.zip && STATES.has(own) ? own : null;
  const address = add ? `${withoutCountry(clean)}, ${add}` : clean;
  if (address.length > MAX_LENGTH) return { ok: false, message: TYPED_MESSAGES.long };
  return { ok: true, pin: null, address, stateAdded: add };
}

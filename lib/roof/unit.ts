// The unit of an address (Apt B, #4, Bldg 3 Apt 2). lib/roof/address compares two addresses without
// their units, as Google often answers a unit with its building's address; for whose roof a saved
// lookup is (lib/roof/jobRoof), two units of one building are two homes, as they are when a booking
// is matched to a customer (lib/appointments/matchKeys unitKey). Pure.
import { parseUsAddress } from './address';

/** Where a unit starts: the words lib/roof/address leaves out of a street, also run into a number ("Apt2"). */
const UNIT_WORD = '(?:apt|apartment|unit|ste|suite|bldg|lot)';
const START = new RegExp(`#|\\b${UNIT_WORD}(?:\\b|(?=\\d))`, 'i');
/** One unit in an address typed on one line: its word, its number or letter, and a letter after that ("Apt 2 B"). */
const ONE = new RegExp(`^(?:(?:#|\\b${UNIT_WORD}(?:\\b|(?=\\d)))[\\s.]*)+(?:no\\.?\\s*)?#?\\s*[a-z0-9-]+(?:\\s+[a-z]\\b)?\\s*`, 'i');

/** "Bldg 3, Apt 2-B" -> "3|2b": each unit's own number or letter. */
function plain(unit: string): string | null {
  const u = unit
    .toLowerCase()
    .replace(new RegExp(`\\b${UNIT_WORD}(?:\\b|(?=\\d))|#`, 'g'), '|')
    .replace(/\bno\b\.?(?=\s*\d)/g, '')
    .replace(/[^a-z0-9|]+/g, '')
    .replace(/\|+/g, '|')
    .replace(/^\||\|$/g, '');
  return u || null;
}

/**
 * The unit an address names, in one form however it is written ("Apt 2-B", "#2B" and "Unit 2 b" are
 * "2b"), or null when it names none.
 */
export function unitOf(address: string | null | undefined): string | null {
  const clean = (address ?? '').replace(/\s+/g, ' ').trim();
  const whole = parseUsAddress(clean);
  if (whole) {
    const at = START.exec(whole.street);
    if (at) return plain(whole.street.slice(at.index));
    // "12 Main St, B, Newark, DE 19711"
    const rest = whole.street.split(',').slice(1).join(' ').trim();
    return /^(?:[a-z]?\d{1,4}[a-z]?|[a-z])$/i.test(rest) ? plain(rest) : null;
  }
  // On one line the town may follow the unit ("12 Main St Apt B Newark DE 19711").
  const line = clean.split(',')[0]!;
  let left = line.slice(START.exec(line)?.index ?? line.length);
  let unit = '';
  for (let m = ONE.exec(left); m; m = ONE.exec(left)) {
    unit += `${m[0]} `;
    left = left.slice(m[0].length);
  }
  return plain(unit);
}

/** Words that say a second address line is a part of the building ("2nd Floor", "Rear", "Upper unit"). */
const PLACE = /\b(?:floor|flr?|unit|apt|building|room|rm|rear|front|upper|lower|basement|bsmt|side|wing|level)\b/i;

/**
 * A booking's street with its second address line, when that is a unit ("12 Main St" and "Apt B" ->
 * "12 Main St Apt B"; "2nd Floor" -> "Unit 2nd Floor"). A line that is no unit ("c/o ...", a note), or
 * a unit the street has already, is left out. Null without a street.
 */
export function streetWithUnit(street: string | null, street2: string | null): string | null {
  // "Apt2" as "Apt 2", as the address match reads it.
  const line = (street2 ?? '').replace(/[\s,]+/g, ' ').trim().replace(new RegExp(`\\b(${UNIT_WORD})(?=\\d)`, 'gi'), '$1 ');
  if (!street || !line || line.length > 40 || /:|\bc\/o\b/i.test(line)) return street;
  const named = START.exec(line)?.index === 0;
  if (!named && !/^[a-z0-9-]{1,5}$/i.test(line) && !PLACE.test(line)) return street;
  const unit = named ? line : `Unit ${line}`;
  const has = START.exec(street);
  if (has && plain(street.slice(has.index)) === plain(unit)) return street;
  return `${street} ${unit}`;
}

// Matching a booking to a customer: the same keys as the database (booking_phone_key,
// booking_email_key, booking_street_key; tests/sql/81_visit_links.test.sql checks the same examples
// there). Made-up people, 555 numbers and example streets only.
import { describe, expect, it } from 'vitest';
import { emailKey, matchedOn, matchKeys, phoneKey, sameCustomer, streetKey } from './matchKeys';

// The same examples as tests/sql/81_visit_links.test.sql, with what the database answers.
const PHONE_CASES: Array<[string | null, string | null]> = [
  ['(555) 010-0142', '5550100142'],
  ['+1 555.010.0142', '5550100142'],
  ['010-0142', null],
  ['', null],
  [null, null],
];
const EMAIL_CASES: Array<[string | null, string | null]> = [
  [' Alex.Sample@Example.com ', 'alex.sample@example.com'],
  ['@example.com', null],
  ['no address', null],
  [null, null],
];
const STREET_CASES: Array<[string | null, string | null, string | null]> = [
  ['12 Example Road', '19711-1234', '12 example rd|19711'],
  ['12 Example Rd.', '19711', '12 example rd|19711'],
  ['40  North Test Avenue, Apt 2', '19711', '40 n test ave apt 2|19711'],
  ['', '19711', null],
  ['12 Example Rd', '1971', null],
  [null, null, null],
];

describe('the keys, as the database makes them', () => {
  it.each(PHONE_CASES)('phone %j -> %j', (p, key) => expect(phoneKey(p)).toBe(key));
  it.each(EMAIL_CASES)('email %j -> %j', (e, key) => expect(emailKey(e)).toBe(key));
  it.each(STREET_CASES)('street %j, ZIP %j -> %j', (s, z, key) => expect(streetKey(s, z)).toBe(key));

  it('a record keys on what it has', () => {
    expect(matchKeys({ phone: '(555) 010-0142', email: 'alex.sample@example.com', street: '12 Example Road', zip: '19711' })).toEqual([
      'p:5550100142',
      'e:alex.sample@example.com',
      's:12 example rd|19711',
    ]);
    expect(matchKeys({})).toEqual([]);
  });
});

describe('the same customer', () => {
  const booking = { phone: '555-010-0142', email: null, street: '12 Example Road', zip: '19711' };
  it('shares a phone, an email, or a street and ZIP', () => {
    expect(sameCustomer(booking, { phone: '(555) 010-0142' })).toBe(true);
    expect(sameCustomer(booking, { street: '12 example rd', zip: '19711-0001' })).toBe(true);
    expect(sameCustomer({ email: 'ALEX.SAMPLE@example.com' }, { email: 'alex.sample@example.com' })).toBe(true);
    expect(matchedOn(booking, { phone: '5550100142', street: '12 Example Rd', zip: '19711' })).toEqual(['phone', 'address']);
  });
  it('never on nothing: no keys, a different street or another ZIP', () => {
    expect(sameCustomer({}, {})).toBe(false);
    expect(sameCustomer(booking, { street: '14 Example Road', zip: '19711' })).toBe(false);
    expect(sameCustomer(booking, { street: '12 Example Road', zip: '19702' })).toBe(false);
    expect(matchedOn(booking, { phone: '(555) 010-0143' })).toEqual([]);
  });
});

// Matching a booking to a customer: the street and house keys are the database's too
// (booking_street_key, booking_house_key, booking_unit_key, booking_same_house;
// tests/sql/81_visit_links.test.sql checks the same examples there). Made-up people, 555 numbers and
// example streets only.
import { describe, expect, it } from 'vitest';
import { emailKey, houseKey, matchedOn, matchKeys, phoneKey, sameCustomer, sameHouse, streetKey, unitKey } from './matchKeys';

// The street examples are tests/sql/81_visit_links.test.sql's too, with what the database answers.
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

describe('the keys', () => {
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
  it('never at two houses apart, whatever else they share (a landlord, a family)', () => {
    expect(sameCustomer(booking, { phone: '(555) 010-0142', street: '14 Example Road', zip: '19711' })).toBe(false);
    expect(matchedOn(booking, { phone: '(555) 010-0142', street: '14 Example Road', zip: '19711' })).toEqual(['phone']);
  });
  it('never on nothing: no keys, a different street or another ZIP', () => {
    expect(sameCustomer({}, {})).toBe(false);
    expect(sameCustomer(booking, { street: '14 Example Road', zip: '19711' })).toBe(false);
    expect(sameCustomer(booking, { street: '12 Example Road', zip: '19702' })).toBe(false);
    expect(matchedOn(booking, { phone: '(555) 010-0143' })).toEqual([]);
  });
});

// A house and its unit, apart (booking_house_key, booking_unit_key and booking_same_house; the same
// examples in tests/sql/81_visit_links.test.sql): Start estimate writes a visit's street and
// Address2 as "34 Fictional Ave, Apt 2", which is the house ServiceMinder books as "34 Fictional Ave"
// with Address2 "Apt 2".
describe('a house and its unit', () => {
  it.each([
    ['34 Fictional Ave, Apt 2', '19713', '34 fictional ave|19713'],
    ['34 Fictional Avenue #2', '19713-0001', '34 fictional ave|19713'],
    ['34 Fictional Ave Apt2', '19713', '34 fictional ave|19713'],
    ['12 Aptos Rd', '19713', '12 aptos rd|19713'],
    ['Unit 4', '19713', null],
  ])('the house of %j, ZIP %j -> %j', (s, z, key) => expect(houseKey(s, z)).toBe(key));
  it.each([
    ['34 Fictional Ave, Apt 2', null, '2'],
    ['34 Fictional Ave', 'Apt. 2', '2'],
    ['34 Fictional Ave #2', '', '2'],
    ['34 Fictional Ave Suite 200', null, '200'],
    ['34 Fictional Ave', null, null],
    ['12 Aptos Rd', ' ', null],
  ])('the unit of %j with Address2 %j -> %j', (s, s2, key) => expect(unitKey(s, s2)).toBe(key));

  it('one house: the same unit written two ways, or no unit on one side', () => {
    const booking = { street: '34 Fictional Ave', street2: 'Apt 2', zip: '19713' };
    expect(sameHouse(booking, { street: '34 Fictional Ave, Apt 2', zip: '19713' })).toBe(true);
    expect(sameHouse(booking, { street: '34 Fictional Ave #2', zip: '19713' })).toBe(true);
    expect(sameHouse(booking, { street: '34 Fictional Ave', zip: '19713' })).toBe(true);
    expect(matchedOn(booking, { phone: '(555) 010-0181', street: '34 Fictional Ave, Apt 2', zip: '19713' })).toEqual(['address']);
    expect(sameCustomer({ street: '34 Fictional Ave', street2: 'Unit 4', zip: '19713' }, { street: '34 Fictional Ave Unit 4', zip: '19713' })).toBe(true);
  });
  it('not another unit, another street or ZIP, or nothing to match on', () => {
    const booking = { street: '34 Fictional Ave', street2: 'Apt 3', zip: '19713' };
    expect(sameHouse(booking, { street: '34 Fictional Ave, Apt 2', zip: '19713' })).toBe(false);
    expect(sameHouse({ street: '36 Fictional Ave', zip: '19713' }, { street: '34 Fictional Ave', zip: '19713' })).toBe(false);
    expect(sameHouse({ street: '34 Fictional Ave', zip: '19702' }, { street: '34 Fictional Ave', zip: '19713' })).toBe(false);
    expect(sameHouse({ street: '34 Fictional Ave' }, { street: '34 Fictional Ave', zip: '19713' })).toBe(false);
    expect(matchedOn(booking, { street: '34 Fictional Ave, Apt 2', zip: '19713' })).toEqual([]);
  });
});

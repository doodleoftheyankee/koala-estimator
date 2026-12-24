// The unit in an address, and a booking's second address line put into its street. Made-up addresses.
import { describe, expect, it } from 'vitest';
import { addressParts } from './address';
import { streetWithUnit, unitOf } from './unit';

describe('the unit an address names', () => {
  it('is the same however it is written', () => {
    for (const a of ['12 Main St Apt B, Newark, DE 19711', '12 Main St, Apt. B, Newark, DE 19711', '12 Main St #B, Newark, DE 19711, USA', '12 main st apt b newark de 19711', '12 Main St unit b Newark, DE 19711', '12 Main St, B, Newark, DE 19711'])
      expect(unitOf(a), a).toBe('b');
    for (const a of ['12 Main St Apt 2B, Newark, DE 19711', '12 Main St Apt 2-B, Newark, DE 19711', '12 Main St Apt2 B, Newark, DE 19711', '12 Main St Apt # 2B, Newark, DE 19711', '12 Main St Apt No. 2B, Newark, DE 19711']) expect(unitOf(a), a).toBe('2b');
  });
  it('tells a building and its unit from one number', () => {
    expect(unitOf('12 Main St Bldg 3 Apt 2, Newark, DE 19711')).toBe('3|2');
    expect(unitOf('12 Main St Bldg 3, Apt 2, Newark, DE 19711')).toBe('3|2');
    expect(unitOf('12 Main St Apt 32, Newark, DE 19711')).toBe('32');
  });
  it('is none for a house, a town that starts like one, a pin or nothing', () => {
    for (const a of ['12 Main St, Newark, DE 19711, USA', '12 Main St, Ste. Genevieve, MO 63670', '12 Main St, Tampa, FL 33101', '12B Main St, Newark, DE 19711', '39.68,-75.74', '', null]) expect(unitOf(a), String(a)).toBeNull();
  });
});

describe('a booking’s second address line', () => {
  it('goes after the street as a unit', () => {
    expect(streetWithUnit('12 Main St', 'Apt B')).toBe('12 Main St Apt B');
    expect(streetWithUnit('12 Main St', '# 4')).toBe('12 Main St # 4');
    expect(streetWithUnit('12 Main St', 'apt2')).toBe('12 Main St apt 2');
    expect(streetWithUnit('12 Main St', 'B')).toBe('12 Main St Unit B');
    expect(streetWithUnit('12 Main St', '2nd Floor')).toBe('12 Main St Unit 2nd Floor');
    expect(streetWithUnit('12 Main St', 'Bldg 3, Apt 2')).toBe('12 Main St Bldg 3 Apt 2');
  });
  it('is not written twice, and a line that is no unit is left out', () => {
    expect(streetWithUnit('12 Main St Apt B', '#B')).toBe('12 Main St Apt B');
    expect(streetWithUnit('12 Main St', 'c/o Sam Placeholder')).toBe('12 Main St');
    expect(streetWithUnit('12 Main St', 'Gate code: 1234, call first')).toBe('12 Main St');
    expect(streetWithUnit('12 Main St', null)).toBe('12 Main St');
    expect(streetWithUnit(null, 'Apt B')).toBeNull();
  });
  it('leaves the street itself as the address match reads it', () => {
    for (const u of ['Apt B', 'B', '2nd Floor', '# 4', 'apt2']) {
      expect(addressParts(`${streetWithUnit('12 Main St', u)}, Newark, DE 19711`)).toMatchObject({ number: '12', words: ['main', 'st'], zip: '19711' });
    }
  });
});

// The Roof lookup page's address box, before any lookup (P1-C): what was typed, read into its
// parts; a short message that says exactly what to add when Google could not find the house from
// it; and the state the business works in added when the address names neither a state nor a ZIP
// (from the business profile, never from the code). Made-up addresses only.
import { describe, expect, it } from 'vitest';
import { checkTypedAddress, typedParts, TYPED_MESSAGES } from './typedAddress';

describe('typedParts', () => {
  it('reads a whole address written the usual way', () => {
    expect(typedParts('12 Elkton Rd, Newark, DE 19711')).toEqual({ street: '12 Elkton Rd', city: 'Newark', state: 'DE', zip: '19711' });
    expect(typedParts('12 Elkton Rd, Newark, DE 19711, USA')).toEqual({ street: '12 Elkton Rd', city: 'Newark', state: 'DE', zip: '19711' });
    expect(typedParts('12 Elkton Rd, Newark, DE, 19711-1234')).toEqual({ street: '12 Elkton Rd', city: 'Newark', state: 'DE', zip: '19711' });
    expect(typedParts('  12   Elkton Rd ,  Newark  ')).toEqual({ street: '12 Elkton Rd', city: 'Newark', state: '', zip: '' });
  });

  it('keeps a unit with the street', () => {
    expect(typedParts('123 Main St, Apt 4, Springfield, IL 62701')).toEqual({ street: '123 Main St, Apt 4', city: 'Springfield', state: 'IL', zip: '62701' });
    expect(typedParts('123 Main St Apt 4 Springfield IL')).toEqual({ street: '123 Main St Apt 4', city: 'Springfield', state: 'IL', zip: '' });
  });

  it('reads an address typed on one line, the town after the street type', () => {
    expect(typedParts('12 Elkton Rd Newark DE 19711')).toEqual({ street: '12 Elkton Rd', city: 'Newark', state: 'DE', zip: '19711' });
    expect(typedParts('12 Elkton Road Newark')).toEqual({ street: '12 Elkton Road', city: 'Newark', state: '', zip: '' });
    expect(typedParts('12 Park Ave S Springfield')).toEqual({ street: '12 Park Ave S', city: 'Springfield', state: '', zip: '' });
    expect(typedParts('12 Elkton Rd 19711')).toEqual({ street: '12 Elkton Rd', city: '', state: '', zip: '19711' });
    // No street type: the town can't be told from the street.
    expect(typedParts('12 Elkton')).toEqual({ street: '12 Elkton', city: '', state: '', zip: '' });
  });

  it('knows a state by its code or its name, but a lone name after the street is the town', () => {
    expect(typedParts('12 Elkton Rd, Newark, Delaware')).toEqual({ street: '12 Elkton Rd', city: 'Newark', state: 'DE', zip: '' });
    expect(typedParts('12 Elkton Rd, Newark New Jersey')).toEqual({ street: '12 Elkton Rd', city: 'Newark', state: 'NJ', zip: '' });
    expect(typedParts('5 Oak St, Washington')).toEqual({ street: '5 Oak St', city: 'Washington', state: '', zip: '' });
    expect(typedParts('12 Elkton Rd, DE')).toEqual({ street: '12 Elkton Rd', city: '', state: 'DE', zip: '' });
    expect(typedParts('12 Elkton Rd DE')).toEqual({ street: '12 Elkton Rd', city: '', state: 'DE', zip: '' });
    expect(typedParts('500 Market St, Philadelphia, Pa. 19106')).toEqual({ street: '500 Market St', city: 'Philadelphia', state: 'PA', zip: '19106' });
  });

  it('has nothing for empty text', () => {
    expect(typedParts('')).toEqual({ street: '', city: '', state: '', zip: '' });
    expect(typedParts(' , ')).toEqual({ street: '', city: '', state: '', zip: '' });
  });
});

describe('checkTypedAddress', () => {
  it('passes a whole address as typed (spaces tidied), adding nothing', () => {
    expect(checkTypedAddress('12 Elkton Rd, Newark, DE 19711', { state: 'PA' })).toEqual({ ok: true, pin: null, address: '12 Elkton Rd, Newark, DE 19711', stateAdded: null });
    expect(checkTypedAddress('  12  Elkton Rd,  Newark,  DE 19711 ', { state: null })).toEqual({ ok: true, pin: null, address: '12 Elkton Rd, Newark, DE 19711', stateAdded: null });
    // A ZIP is enough for Google: no state added.
    expect(checkTypedAddress('12 Elkton Rd 19711', { state: 'DE' })).toEqual({ ok: true, pin: null, address: '12 Elkton Rd 19711', stateAdded: null });
  });

  it("adds the business's state when the address has a town but no state or ZIP", () => {
    expect(checkTypedAddress('3 Cross Gable Ct, Newark', { state: 'DE' })).toEqual({ ok: true, pin: null, address: '3 Cross Gable Ct, Newark, DE', stateAdded: 'DE' });
    expect(checkTypedAddress('3 Cross Gable Ct Newark,', { state: 'il' })).toEqual({ ok: true, pin: null, address: '3 Cross Gable Ct Newark, IL', stateAdded: 'IL' });
    // No state in the business profile: looked up as typed (never a state from the code).
    expect(checkTypedAddress('3 Cross Gable Ct, Newark', { state: '' })).toEqual({ ok: true, pin: null, address: '3 Cross Gable Ct, Newark', stateAdded: null });
    expect(checkTypedAddress('3 Cross Gable Ct, Newark', {})).toEqual({ ok: true, pin: null, address: '3 Cross Gable Ct, Newark', stateAdded: null });
    // Not a state: ignored.
    expect(checkTypedAddress('3 Cross Gable Ct, Newark', { state: 'Delaware' })).toEqual({ ok: true, pin: null, address: '3 Cross Gable Ct, Newark', stateAdded: null });
    // A state already typed (by code or by name) stays as it is.
    expect(checkTypedAddress('3 Cross Gable Ct, Newark, Delaware', { state: 'PA' })).toMatchObject({ ok: true, address: '3 Cross Gable Ct, Newark, Delaware', stateAdded: null });
  });

  it('says exactly what to add, instead of looking anything up', () => {
    expect(checkTypedAddress('', { state: 'DE' })).toEqual({ ok: false, message: TYPED_MESSAGES.empty });
    expect(checkTypedAddress('   ', { state: 'DE' })).toEqual({ ok: false, message: 'Type the address first.' });
    expect(checkTypedAddress('3 Cross Gable Ct', { state: 'DE' })).toEqual({ ok: false, message: 'Add the town or ZIP.' });
    expect(checkTypedAddress('3 Cross Gable Ct, DE', { state: 'DE' })).toEqual({ ok: false, message: 'Add the town or ZIP.' });
    expect(checkTypedAddress('12 Elkton', { state: 'DE' })).toEqual({ ok: false, message: 'Add the town or ZIP.' });
    expect(checkTypedAddress('Elkton Rd, Newark, DE 19711', { state: 'DE' })).toEqual({ ok: false, message: 'Add the house number.' });
    expect(checkTypedAddress('Elkton Rd Newark DE 19711', { state: 'DE' })).toEqual({ ok: false, message: 'Add the house number.' });
    expect(checkTypedAddress('19711', { state: 'DE' })).toEqual({ ok: false, message: 'Add the street.' });
    expect(checkTypedAddress('12, Newark', { state: 'DE' })).toEqual({ ok: false, message: 'Add the street.' });
    // The shortest that passes is still long enough for the server (5 characters).
    expect(checkTypedAddress('1A,B', { state: null })).toEqual({ ok: true, pin: null, address: '1A, B', stateAdded: null });
    expect(checkTypedAddress(`12 ${'Long '.repeat(40)}Rd, Newark`, { state: 'DE' })).toEqual({ ok: false, message: TYPED_MESSAGES.long });
  });

  it('passes a spot ("lat,lng") through as a pin', () => {
    expect(checkTypedAddress('39.6829,-75.7509', { state: 'DE' })).toEqual({ ok: true, pin: { lat: 39.6829, lng: -75.7509 } });
    expect(checkTypedAddress(' 39.6829 , -75.7509 ', { state: 'DE' })).toEqual({ ok: true, pin: { lat: 39.6829, lng: -75.7509 } });
  });

  it('every message is short, plain and specific', () => {
    for (const m of Object.values(TYPED_MESSAGES)) {
      expect(m.length).toBeLessThanOrEqual(40);
      expect(m).toMatch(/\.$/);
      expect(m).not.toMatch(/Google|paid|cost|charge/i);
    }
  });
});

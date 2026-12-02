// The area's lookup button (P1-B): with no signal it stays usable when the phone has a saved
// lookup of the house ("Open saved lookup"); only a new lookup needs a connection, and says so.
import { describe, expect, it } from 'vitest';
import { NOT_CONFIGURED_MESSAGE } from '@/lib/roof/lookup';
import { lookupButton } from './RoofLookup';

const base = { online: true, address: '12 Elkton Rd, Newark, DE 19711', configured: true, saved: false, running: false, street: '12 Elkton Rd ', lookedUpAt: null, now: new Date(2026, 11, 1, 15, 0) };

describe('the lookup button on an area', () => {
  it('no signal and nothing saved: off, and says why (as today)', () => {
    expect(lookupButton({ ...base, online: false })).toEqual({ label: 'Look up from the address', disabled: true, text: 'No signal. The satellite lookup needs a connection.', why: true });
  });

  it('no signal with a lookup saved on the phone: Open saved lookup, usable', () => {
    expect(lookupButton({ ...base, online: false, saved: true, lookedUpAt: new Date(2026, 11, 1, 7, 30).toISOString() })).toEqual({
      label: 'Open saved lookup',
      disabled: false,
      text: 'No signal. Opens the lookup of 12 Elkton Rd saved on this phone (today 7:30 AM).',
      why: false,
    });
  });

  it('with signal: Look up from the address; a saved one says when it was looked up', () => {
    expect(lookupButton(base)).toEqual({ label: 'Look up from the address', disabled: false, text: "Measures 12 Elkton Rd from Google's aerial photo: attic floor, roof deck and wall run.", why: false });
    expect(lookupButton({ ...base, saved: true, lookedUpAt: new Date(2026, 10, 30, 16, 5).toISOString() })).toMatchObject({ label: 'Look up from the address', disabled: false, text: 'Looked up 12 Elkton Rd yesterday 4:05 PM. Tap to see it again.' });
    expect(lookupButton({ ...base, running: true })).toMatchObject({ disabled: false, text: 'Looking up 12 Elkton Rd…' });
  });

  it('an address is needed first; with the lookup switched off only a saved lookup still opens', () => {
    expect(lookupButton({ ...base, address: null })).toMatchObject({ disabled: true, text: 'Fill in the street, city, state and ZIP first (Customer step).', why: true });
    expect(lookupButton({ ...base, online: false, address: null })).toMatchObject({ disabled: true, text: 'No signal. The satellite lookup needs a connection.' });
    expect(lookupButton({ ...base, configured: false })).toMatchObject({ disabled: true, text: NOT_CONFIGURED_MESSAGE, why: true });
    expect(lookupButton({ ...base, configured: false, saved: true, lookedUpAt: new Date(2026, 11, 1, 7, 30).toISOString() })).toMatchObject({ disabled: false, label: 'Look up from the address' });
  });
});

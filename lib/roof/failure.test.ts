// A failed lookup never dead-ends (P1-C): each kind of failure offers the steps that can get past
// it. "Try again" only where a second try can work (no connection, too slow, busy, the service had
// a moment); not found and no roof data are not fixed by asking again, and asking again costs.
import { describe, expect, it } from 'vitest';
import { NO_ROOF_MESSAGE } from './lookup';
import { failureKind, failureSteps } from './failure';

const all = { tapRoof: false, editAddress: true, useLocation: true, measure: true };

describe('failureKind', () => {
  it('sorts the server and phone codes into what the estimator can do about them', () => {
    expect(failureKind({ code: 'not_found', message: "Google couldn't find that address. Check the spelling, or add the town and state." })).toBe('not_found');
    expect(failureKind({ code: 'no_roof_data', message: NO_ROOF_MESSAGE })).toBe('no_roof_data');
    // From a server older than the no_roof_data code: its message says so.
    expect(failureKind({ code: 'not_found', message: NO_ROOF_MESSAGE })).toBe('no_roof_data');
    for (const code of ['unreachable', 'timeout', 'busy', 'failed']) expect(failureKind({ code, message: 'x' })).toBe('retry');
    expect(failureKind({ code: 'invalid', message: "The lookup service couldn't use that address." })).toBe('address');
    for (const code of ['refused', 'not_configured', 'bad_response', 'old', 'something new']) expect(failureKind({ code, message: 'x' })).toBe('stuck');
  });
});

describe('failureSteps', () => {
  it('not found: Edit address first, then Use my location and Measure by hand; never Try again', () => {
    expect(failureSteps('not_found', all)).toEqual(['edit_address', 'use_location', 'measure']);
    // The area sheet (its address is the estimate's): no Edit address.
    expect(failureSteps('not_found', { ...all, editAddress: false })).toEqual(['use_location', 'measure']);
    // A phone that can't say where it is: no Use my location.
    expect(failureSteps('not_found', { ...all, useLocation: false })).toEqual(['edit_address', 'measure']);
    // A roof tapped on the photo that Google had nothing for: tap another.
    expect(failureSteps('not_found', { ...all, tapRoof: true })).toEqual(['tap_roof', 'edit_address', 'use_location', 'measure']);
  });

  it('no roof data: Measure by hand first (on the page too), never Try again', () => {
    expect(failureSteps('no_roof_data', all)).toEqual(['measure', 'edit_address']);
    expect(failureSteps('no_roof_data', { ...all, editAddress: false })).toEqual(['measure']);
    expect(failureSteps('no_roof_data', { ...all, tapRoof: true })).toEqual(['tap_roof', 'measure', 'edit_address']);
  });

  it('no connection, too slow or busy: Try again first, with Measure by hand beside it', () => {
    expect(failureSteps('retry', all)).toEqual(['retry', 'measure']);
    expect(failureSteps('retry', { ...all, measure: false })).toEqual(['retry', 'edit_address']);
    expect(failureSteps('retry', { tapRoof: false, editAddress: false, useLocation: false, measure: false })).toEqual(['retry']);
  });

  it('an address the service could not use: Edit address; anything the office must fix: Measure by hand', () => {
    expect(failureSteps('address', all)).toEqual(['edit_address', 'measure']);
    expect(failureSteps('address', { ...all, editAddress: false })).toEqual(['measure']);
    // A tapped spot the server couldn't use ("Tap the roof again."): tap again.
    expect(failureSteps('address', { ...all, editAddress: false, tapRoof: true })).toEqual(['tap_roof', 'measure']);
    expect(failureSteps('stuck', all)).toEqual(['measure']);
  });

  it('only "retry" ever offers Try again', () => {
    for (const kind of ['not_found', 'no_roof_data', 'address', 'stuck'] as const) {
      for (const tapRoof of [false, true]) expect(failureSteps(kind, { ...all, tapRoof })).not.toContain('retry');
    }
  });
});

describe('no roof data: tracing the house on the photo (P2-B)', () => {
  it('offers Trace it on the photo after Measure by hand when there is a place to show the photo (Google found it, or the phone can say where it is)', () => {
    expect(failureSteps('no_roof_data', { ...all, trace: true })).toEqual(['measure', 'trace', 'edit_address']);
    expect(failureSteps('no_roof_data', { ...all, measure: false, editAddress: false, trace: true })).toEqual(['trace']);
    // Nowhere to show the photo: as before.
    expect(failureSteps('no_roof_data', { ...all, trace: false })).toEqual(['measure', 'edit_address']);
  });
  it('only for no roof data: not found, a hiccup or a bad address are not traced', () => {
    for (const kind of ['not_found', 'retry', 'address', 'stuck'] as const) expect(failureSteps(kind, { ...all, trace: true })).not.toContain('trace');
  });
});

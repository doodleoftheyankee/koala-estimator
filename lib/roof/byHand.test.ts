// "Measure by hand" on the Roof lookup page (P1-C): when Google has no roof (or found no house), a
// new estimate at the address that was looked up, with an Attic to measure, opened on its Measure
// sheet. Only the phone's copy is written, so it works with no signal. Made-up addresses only.
import { describe, expect, it } from 'vitest';
import { measureByHandDraft } from './byHand';

const NOW = new Date('2026-12-01T15:00:00.000Z');
const seq = () => {
  let n = 0;
  return () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
};

describe('measureByHandDraft', () => {
  it('a new estimate at the address looked up, with one Attic and its Measure started', () => {
    const { draft, areaId } = measureByHandDraft('5 No Roof Ln, Newark, DE 19711', null, { now: NOW, uuid: seq() });
    expect(draft.property).toMatchObject({ street: '5 No Roof Ln', city: 'Newark', state: 'DE', zip: '19711' });
    expect(draft.areas).toHaveLength(1);
    expect(draft.areas[0]).toMatchObject({ id: areaId, jobType: 'attic', name: 'Attic', sqft: 0 });
    // Measure opens on it (AreasStep opens the sheet for an area with a measurement).
    expect(draft.measurements[areaId]).toBeDefined();
    expect(draft.status).toBe('draft');
    expect(draft.createdAt).toBe(NOW.toISOString());
  });

  it('takes what the address has (the state the page added too), and leaves the rest for the Customer step', () => {
    expect(measureByHandDraft('1 Nowhere Ln, Newark, DE', null, { now: NOW, uuid: seq() }).draft.property).toMatchObject({ street: '1 Nowhere Ln', city: 'Newark', state: 'DE', zip: '' });
    expect(measureByHandDraft('1 Nowhere Ln 19711', null, { now: NOW, uuid: seq() }).draft.property).toMatchObject({ street: '1 Nowhere Ln', city: '', state: '', zip: '19711' });
  });

  it('a spot (no address) starts where a new estimate starts: the town and state of the business', () => {
    const { draft } = measureByHandDraft(null, { city: 'Springfield', state: 'IL' }, { now: NOW, uuid: seq() });
    expect(draft.property).toMatchObject({ street: '', city: 'Springfield', state: 'IL', zip: '' });
    expect(measureByHandDraft(null, null, { now: NOW, uuid: seq() }).draft.property).toMatchObject({ street: '', city: '', state: '', zip: '' });
    // An address with no town keeps the business's pair out (never a town from one place and a state from another).
    expect(measureByHandDraft('1 Nowhere Ln 19711', { city: 'Springfield', state: 'IL' }, { now: NOW, uuid: seq() }).draft.property).toMatchObject({ city: '', state: '' });
  });
});

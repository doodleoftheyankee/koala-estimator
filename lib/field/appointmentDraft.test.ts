// Start estimate from a booked visit: the new draft takes the customer and the address the booking
// has, each only when the draft's own checks accept it, and the visit's id; never consent, never
// the booking's notes (the draft's notes print on the quote, its crewNotes go to the crew).
// Made-up people, 555 numbers and streets only.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { FieldAppointment } from '@/lib/appointments/wire';
import { draftSchema, newArea, newDraft, syncableDraftSchema, type EstimateDraft } from '@/lib/sync/draft';
import { draftFromAppointment } from './appointmentDraft';

let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const SHOP = { city: 'Shopville', state: 'ZZ' };
const VISIT = 'a7000000-0000-0000-0000-000000000001';

const fresh = (): EstimateDraft => newDraft(new Date('2026-12-01T13:00:00Z'), uuid, SHOP);

function visit(over: Partial<FieldAppointment> = {}, customer: Partial<FieldAppointment['customer']> = {}, address: Partial<FieldAppointment['address']> = {}): FieldAppointment {
  return {
    id: VISIT,
    startsAt: '2026-12-01T14:00:00.000Z',
    localDay: '2026-12-01',
    durationMinutes: 60,
    durationText: '1 hour',
    timeframe: null,
    service: 'Evaluation',
    customer: { name: 'Pat Example', firstName: 'Pat', lastName: 'Example', phone: '555-010-2030', email: 'pat@example.com', ...customer },
    address: { street: '12 Sample Lane', street2: '', city: 'Springfield', state: 'IL', zip: '62701', ...address },
    notes: 'Customer paid a $500 deposit. Dog in the yard.',
    flashMessage: 'Gate code 4411',
    customFields: [{ label: 'How did you hear about us?', value: 'Neighbor' }],
    estimateId: null,
    ...over,
  };
}

describe('draftFromAppointment', () => {
  it('fills the customer and the address, and remembers the visit', () => {
    const d = fresh();
    const r = draftFromAppointment(d, visit());
    expect(r.customer).toEqual({ ...d.customer, firstName: 'Pat', lastName: 'Example', email: 'pat@example.com', phone: '555-010-2030' });
    expect(r.property).toEqual({ ...d.property, street: '12 Sample Lane', city: 'Springfield', state: 'IL', zip: '62701' });
    expect(r.appointmentId).toBe(VISIT);
    // A draft the editor can finish: with an area it syncs as it is.
    expect(draftSchema.safeParse(r).success).toBe(true);
    expect(syncableDraftSchema.safeParse({ ...r, areas: [{ ...newArea('attic', uuid), sqft: 900 }] }).success).toBe(true);
  });

  it('keeps the fresh ids, consent and everything else from newDraft', () => {
    const d = fresh();
    const r = draftFromAppointment(d, visit());
    expect(r.id).toBe(d.id);
    expect(r.customer.id).toBe(d.customer.id);
    expect(r.property.id).toBe(d.property.id);
    expect(r.customer.smsConsent).toBe(false);
    expect(r.customer.emailConsent).toBe(true);
    // Only the customer, the property and the visit change.
    expect({ ...r, customer: d.customer, property: d.property, appointmentId: null }).toEqual(d);
    // newDraft's object is not changed.
    expect(d.appointmentId).toBeNull();
    expect(d.customer.firstName).toBe('');
  });

  it("never copies the booking's notes, flash message or answers into the quote's notes or the crew's", () => {
    const r = draftFromAppointment(fresh(), visit());
    expect(r.notes).toBe('');
    expect(r.crewNotes).toBe('');
    const json = JSON.stringify(r);
    expect(json).not.toContain('deposit');
    expect(json).not.toContain('Gate code');
    expect(json).not.toContain('Neighbor');
    expect(json).not.toContain('Evaluation');
  });

  it('splits the name as the booking gave it; one word leaves the last name for the estimator', () => {
    expect(draftFromAppointment(fresh(), visit({}, { name: 'Mary Ann Sample', firstName: 'Mary', lastName: 'Ann Sample' })).customer).toMatchObject({
      firstName: 'Mary',
      lastName: 'Ann Sample',
    });
    const one = draftFromAppointment(fresh(), visit({}, { name: 'Cher', firstName: 'Cher', lastName: '' })).customer;
    expect(one).toMatchObject({ firstName: 'Cher', lastName: '' });
    const none = draftFromAppointment(fresh(), visit({}, { name: '', firstName: '', lastName: '' })).customer;
    expect(none).toMatchObject({ firstName: '', lastName: '' });
    // Longer than the draft takes: left for the estimator, never cut.
    expect(draftFromAppointment(fresh(), visit({}, { firstName: 'x'.repeat(81) })).customer.firstName).toBe('');
  });

  it('takes an email only when it is one (lowercased), a phone only up to 30 characters', () => {
    expect(draftFromAppointment(fresh(), visit({}, { email: 'Pat@Example.COM' })).customer.email).toBe('pat@example.com');
    expect(draftFromAppointment(fresh(), visit({}, { email: 'pat at example' })).customer.email).toBe('');
    expect(draftFromAppointment(fresh(), visit({}, { email: null })).customer.email).toBe('');
    expect(draftFromAppointment(fresh(), visit({}, { phone: '  555-010-2030  ' })).customer.phone).toBe('555-010-2030');
    expect(draftFromAppointment(fresh(), visit({}, { phone: '555-010-2030 ext 1234 (ask for the side door)' })).customer.phone).toBe('');
    expect(draftFromAppointment(fresh(), visit({}, { phone: null })).customer.phone).toBe('');
  });

  it('puts the unit on the street when it fits', () => {
    expect(draftFromAppointment(fresh(), visit({}, {}, { street2: 'Apt 4' })).property.street).toBe('12 Sample Lane, Apt 4');
    expect(draftFromAppointment(fresh(), visit({}, {}, { street2: 'x'.repeat(115) })).property.street).toBe('12 Sample Lane');
    expect(draftFromAppointment(fresh(), visit({}, {}, { street: '', street2: 'Apt 4' })).property.street).toBe('');
    expect(draftFromAppointment(fresh(), visit({}, {}, { street: 'x'.repeat(121) })).property.street).toBe('');
  });

  it('takes a ZIP the draft accepts (ZIP+4 too), else leaves it blank', () => {
    expect(draftFromAppointment(fresh(), visit({}, {}, { zip: '62701-1234' })).property.zip).toBe('62701-1234');
    expect(draftFromAppointment(fresh(), visit({}, {}, { zip: '627011234' })).property.zip).toBe('62701-1234');
    expect(draftFromAppointment(fresh(), visit({}, {}, { zip: '6270' })).property.zip).toBe('');
    expect(draftFromAppointment(fresh(), visit({}, {}, { zip: 'N/A' })).property.zip).toBe('');
  });

  it("the town and state are a pair: the booking's when it has either, else the shop's", () => {
    const p = (address: Partial<FieldAppointment['address']>) => draftFromAppointment(fresh(), visit({}, {}, address)).property;
    expect(p({ state: 'il' })).toMatchObject({ city: 'Springfield', state: 'IL' });
    // Only a town: never the shop's state with the booking's town.
    expect(p({ state: '' })).toMatchObject({ city: 'Springfield', state: '' });
    expect(p({ city: '', state: 'IL' })).toMatchObject({ city: '', state: 'IL' });
    expect(p({ state: 'Illinois' })).toMatchObject({ city: 'Springfield', state: '' });
    // Neither: the town new estimates start in.
    expect(p({ city: '', state: '' })).toMatchObject(SHOP);
    expect(p({ city: '  ', state: 'Illinois' })).toMatchObject(SHOP);
  });

  it('remembers the visit only by an id the draft takes', () => {
    expect(draftFromAppointment(fresh(), visit({ id: 'not-an-id' })).appointmentId).toBeNull();
  });

  it('whatever the booking holds, every value it fills passes the draft (never stuck unsynced)', () => {
    const text = fc.oneof(fc.string({ maxLength: 140 }), fc.constantFrom('', ' ', 'IL', 'il', '62701', '62701-1234', 'pat@example.com', 'x'.repeat(130)));
    fc.assert(
      fc.property(
        fc.record({ firstName: text, lastName: text, email: fc.option(text), phone: fc.option(text) }),
        fc.record({ street: text, street2: text, city: text, state: text, zip: text }),
        (customer, address) => {
          const r = draftFromAppointment(fresh(), visit({}, { ...customer, name: `${customer.firstName} ${customer.lastName}` }, address));
          // The blanks are the estimator's to fill; everything filled is already valid.
          const filled: EstimateDraft = {
            ...r,
            customer: { ...r.customer, firstName: r.customer.firstName || 'A', lastName: r.customer.lastName || 'B' },
            property: {
              ...r.property,
              street: r.property.street || '1 Main St',
              city: r.property.city || 'Town',
              state: r.property.state || 'ST',
              zip: r.property.zip || '00000',
            },
          };
          expect(draftSchema.safeParse(filled).success).toBe(true);
          expect(r.customer.smsConsent).toBe(false);
          expect(r.notes).toBe('');
          expect(r.crewNotes).toBe('');
        },
      ),
      { numRuns: 300 },
    );
  });
});

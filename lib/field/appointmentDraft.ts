// "Start estimate" from a booked visit (app/field/AppointmentList.tsx): a new draft (newDraft, its
// own fresh draft, customer and property ids) with the customer and the address the booking has,
// and the visit's id, so the server links the visit to the estimate once it syncs (/api/sync,
// link_appointment_estimate). Pure.
//
// Each value is copied only when it passes the draft's own checks (lib/sync/draft.ts draftSchema);
// anything else is left blank for the estimator to type, so a pre-filled draft is never stuck
// unsynced on a value the estimator cannot see is wrong. The rest is never copied:
//  - smsConsent and emailConsent stay as newDraft set them: consent is the customer's to give at
//    the door, and a booking does not record it;
//  - the booking's notes, flash message and custom answers stay on the visit: the draft's notes
//    are printed on the customer's quote and its crewNotes go to the crew.
// The town and state are a pair (as for a new estimate, lib/field/newPlace.ts): the booking's when
// it has either, else the draft's (the shop's town), never a town from one with a state from the
// other.
import { z } from 'zod';
import type { FieldAppointment } from '@/lib/appointments/wire';
import { draftSchema, type EstimateDraft } from '@/lib/sync/draft';

const customerChecks = draftSchema.shape.customer.shape;
const propertyChecks = draftSchema.shape.property.shape;
const idCheck = z.guid();

/** The value, trimmed, when the schema accepts it; else null. */
function passing(check: z.ZodType, value: string | null | undefined): string | null {
  const v = (value ?? '').replace(/\s+/g, ' ').trim();
  if (!v) return null;
  const r = check.safeParse(v);
  return r.success && typeof r.data === 'string' ? r.data : null;
}

/** A ZIP the draft accepts: 5 digits, or ZIP+4 (written with or without its dash). */
function zipOf(value: string): string | null {
  const v = value.trim();
  const plus4 = /^(\d{5})(\d{4})$/.exec(v);
  return passing(propertyChecks.zip, plus4 ? `${plus4[1]}-${plus4[2]}` : v);
}

/** The street with the unit ("12 Elm St, Apt 4") when both fit; else the street alone. */
function streetOf(street: string, street2: string): string | null {
  const one = passing(propertyChecks.street, street);
  const unit = street2.replace(/\s+/g, ' ').trim();
  if (!one || !unit) return one;
  return passing(propertyChecks.street, `${one}, ${unit}`) ?? one;
}

/**
 * The new draft `draft` (from newDraft) filled from the booked visit `appt`. Ids, consent, notes,
 * areas and everything else stay as they were in `draft`.
 */
export function draftFromAppointment(draft: EstimateDraft, appt: FieldAppointment): EstimateDraft {
  const c = appt.customer;
  const a = appt.address;
  const email = passing(customerChecks.email, c.email?.toLowerCase());
  const city = passing(propertyChecks.city, a.city);
  const state = passing(propertyChecks.state, a.state.toUpperCase());
  const place = city || state ? { city: city ?? '', state: state ?? '' } : { city: draft.property.city, state: draft.property.state };
  return {
    ...draft,
    customer: {
      ...draft.customer,
      firstName: passing(customerChecks.firstName, c.firstName) ?? '',
      lastName: passing(customerChecks.lastName, c.lastName) ?? '',
      email: email ?? '',
      phone: passing(customerChecks.phone, c.phone) ?? '',
    },
    property: {
      ...draft.property,
      street: streetOf(a.street, a.street2) ?? '',
      ...place,
      zip: zipOf(a.zip) ?? '',
    },
    appointmentId: idCheck.safeParse(appt.id).success ? appt.id : null,
  };
}

// The estimator's booked visits on the field app's home (app/field/AppointmentList.tsx): which
// group each visit sits in, what its card says and what its button does. Pure, so the list only
// ever shows what the phone really has:
//
//  - Days are business days (BUSINESS_TIME_ZONE): the visit's day as the server worked it out
//    (localDay) against today in that zone, never the phone's own clock zone.
//  - Groups: Today, Tomorrow, Later this week (the server sends today and the next 7 days). A visit
//    on a day already past is not shown (a copy downloaded days ago, read with no signal).
//  - The button opens the estimate started from the visit when this phone has one (its draft's
//    appointmentId), or the one the office's copy is linked to; otherwise it starts one.
import { formatShortDateTime, formatTime } from '@/lib/format';
import { addDays, dayLabel, isYmd, nyDate, nyStartOfDay } from '@/lib/jobs/dates';
import { mapsUrl, telUrl } from '@/lib/jobs/crew';
import type { FieldAppointment } from '@/lib/appointments/wire';

/** The days GET /api/field/appointments sends: today and the next 7. */
export const FIELD_APPOINTMENT_DAYS = 8;

/**
 * The visits the phone gets: those starting in [start of today, start of today + 8 days), business
 * days, as ISO instants (the route's filter on starts_at).
 */
export function fieldAppointmentWindow(now: Date): { from: string; to: string } {
  const today = nyDate(now);
  return { from: nyStartOfDay(today).toISOString(), to: nyStartOfDay(addDays(today, FIELD_APPOINTMENT_DAYS)).toISOString() };
}

export type AppointmentGroupKey = 'today' | 'tomorrow' | 'later';

export const APPOINTMENT_GROUPS: ReadonlyArray<{ key: AppointmentGroupKey; label: string }> = [
  { key: 'today', label: 'Today' },
  { key: 'tomorrow', label: 'Tomorrow' },
  { key: 'later', label: 'Later this week' },
];

export interface AppointmentGroup {
  key: AppointmentGroupKey;
  label: string;
  items: FieldAppointment[];
}

/** The group a visit on business day `day` sits in, seen on business day `today`; null when it is past. */
export function appointmentGroupOf(day: string, today: string): AppointmentGroupKey | null {
  if (!isYmd(day) || !isYmd(today) || day < today) return null;
  if (day === today) return 'today';
  if (day === addDays(today, 1)) return 'tomorrow';
  return 'later';
}

/** The visits by group, in time order, leaving out past days and empty groups. */
export function groupAppointments(items: readonly FieldAppointment[], today: string): AppointmentGroup[] {
  const sorted = [...items].sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.id.localeCompare(b.id));
  return APPOINTMENT_GROUPS.map((g) => ({ ...g, items: sorted.filter((a) => appointmentGroupOf(a.localDay, today) === g.key) })).filter(
    (g) => g.items.length > 0,
  );
}

/** How many visits the list shows (today and later). */
export function upcomingCount(items: readonly FieldAppointment[], today: string): number {
  return items.filter((a) => appointmentGroupOf(a.localDay, today) !== null).length;
}

/** How long the visit is, as the booking wrote it ("1 hour 30 mins"), else from its minutes ("1 h 30 min"); null when unknown. */
export function durationLabel(a: Pick<FieldAppointment, 'durationMinutes' | 'durationText'>): string | null {
  const text = a.durationText?.trim();
  if (text) return text;
  const m = a.durationMinutes;
  if (m === null || !Number.isFinite(m) || m <= 0) return null;
  const h = Math.floor(m / 60);
  const rest = m % 60;
  if (!h) return `${rest} min`;
  return rest ? `${h} h ${rest} min` : `${h} h`;
}

/**
 * The card's first line: the start time, with the day when it is not today or tomorrow ("Thu, Dec 3
 * · 9:00 AM"), and how long it is.
 */
export function whenLine(a: Pick<FieldAppointment, 'startsAt' | 'localDay' | 'durationMinutes' | 'durationText'>, today: string): string {
  const group = appointmentGroupOf(a.localDay, today);
  const time = formatTime(a.startsAt);
  const at = group === 'later' ? `${dayLabel(a.localDay, today)} · ${time}` : time;
  const length = durationLabel(a);
  return length ? `${at} · ${length}` : at;
}

/** "12 Elm St, Apt 4 · Springfield" (what the booking has); null when it has no address. */
export function addressLine(a: FieldAppointment['address']): string | null {
  const street = [a.street, a.street2].map((s) => s.trim()).filter(Boolean).join(', ');
  const parts = [street, a.city.trim()].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
}

/** A maps search for the visit's address; null when there is nothing to search for. */
export function directionsUrl(a: FieldAppointment['address']): string | null {
  if (!a.street.trim() && !a.city.trim()) return null;
  const city = [a.city.trim(), a.state.trim()].filter(Boolean).join(', ');
  return mapsUrl({ street: a.street.trim(), city, zip: a.zip.trim(), lat: null, lng: null });
}

/** tel: link for the customer's phone, or null. */
export function callUrl(a: Pick<FieldAppointment, 'customer'>): string | null {
  return telUrl(a.customer.phone);
}

/** "Call Pat" (or "Call the customer" with no name). */
export function callLabel(a: Pick<FieldAppointment, 'customer'>): string {
  return `Call ${a.customer.firstName.trim() || 'the customer'}`;
}

/** What the card's button does. */
export type AppointmentAction = { kind: 'open'; estimateId: string } | { kind: 'start' };

/**
 * Open the estimate started from this visit: this phone's (by its draft's appointmentId), else the
 * one the office's copy is linked to; otherwise start one.
 */
export function appointmentAction(a: Pick<FieldAppointment, 'id' | 'estimateId'>, localByAppointment: ReadonlyMap<string, string>): AppointmentAction {
  const local = localByAppointment.get(a.id);
  if (local) return { kind: 'open', estimateId: local };
  if (a.estimateId) return { kind: 'open', estimateId: a.estimateId };
  return { kind: 'start' };
}

/**
 * What the list says when a visit's estimate is still not on the phone after trying to download it:
 * with signal and Koala answering, the server would not give it (it is not one this phone may open,
 * e.g. another estimator's, the visit having moved), so it offers a new estimate for the visit;
 * otherwise it is only not downloaded yet.
 */
export function missingEstimateNotice(opts: { online: boolean; reachable: boolean }): { text: string; offerStart: boolean } {
  return opts.online && opts.reachable
    ? {
        text: 'The estimate linked to this visit cannot be opened on this phone (it may be another estimator’s). Start your own estimate for the visit.',
        offerStart: true,
      }
    : { text: 'The estimate for this visit is not on this phone yet. Open it again when you have signal.', offerStart: false };
}

/**
 * appointmentId -> the id of the estimate on this phone started from it (the most recently changed
 * one, when the visit was started twice).
 */
export function localEstimatesByAppointment(estimates: ReadonlyArray<{ id: string; updatedAt: string; draft: { appointmentId?: string | null } }>): Map<string, string> {
  const best = new Map<string, { id: string; updatedAt: string }>();
  for (const e of estimates) {
    const appt = e.draft.appointmentId;
    if (!appt) continue;
    const seen = best.get(appt);
    if (!seen || e.updatedAt > seen.updatedAt) best.set(appt, { id: e.id, updatedAt: e.updatedAt });
  }
  return new Map([...best].map(([k, v]) => [k, v.id]));
}

/** How old a copy may be before the list says when it was downloaded, even with signal. */
export const STALE_AFTER_MS = 15 * 60_000;

/**
 * "Booked visits as of Dec 1 · 8:02 AM" when the phone shows its own copy: offline, or a copy older
 * than STALE_AFTER_MS (Koala not answering); null otherwise.
 */
export function asOfLine(fetchedAt: string | null, opts: { online: boolean; now: number }): string | null {
  if (!fetchedAt) return null;
  const at = Date.parse(fetchedAt);
  if (!Number.isFinite(at)) return null;
  if (opts.online && opts.now - at <= STALE_AFTER_MS) return null;
  return `Booked visits as of ${formatShortDateTime(fetchedAt)}`;
}

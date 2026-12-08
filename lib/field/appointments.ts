// The estimator's booked visits on the field app's home (app/field/AppointmentList.tsx): which
// group each visit sits in, what its card says and what its button does. Pure, so the list only
// ever shows what the phone really has:
//
//  - Days are business days (BUSINESS_TIME_ZONE): the visit's day as the server worked it out
//    (localDay) against today in that zone, never the phone's own clock zone.
//  - Groups: This week (today and the next 6 days), Later (to 30 days ahead: the server sends
//    today and the next 30, so the phone has every visit the Schedule's Next 30 days lists), and
//    Visited, no estimate yet (the past 7 days, the visits with no estimate linked or started on
//    this phone). A past visit with an estimate is not shown, whoever's estimate it is.
//  - The button opens the estimate started from the visit when this phone has one (its draft's
//    appointmentId), or the one the office's copy is linked to; with an estimate this phone cannot
//    open (the owner's or the office's, linked on the Schedule) there is no button, only a line
//    saying so: a second estimate for the house would never be linked; otherwise it starts one.
import { formatShortDateTime, formatTime } from '@/lib/format';
import { addDays, dayLabel, isYmd, nyDate, nyStartOfDay } from '@/lib/jobs/dates';
import { mapsUrl, telUrl } from '@/lib/jobs/crew';
import type { FieldAppointment } from '@/lib/appointments/wire';

/** The days GET /api/field/appointments sends ahead: today and the next 30 (the Schedule's Next 30 days and one more). */
export const FIELD_APPOINTMENT_DAYS = 31;
/** The days before today it sends too, for the visits that still have no estimate (the Schedule's Past 7 days). */
export const FIELD_VISITED_DAYS = 7;
/** This week: today and the next 6 days. */
const WEEK_DAYS = 7;

/**
 * The visits the phone gets: those starting in [start of the day 7 days ago, start of today + 31
 * days), business days, as ISO instants (the route's filter on starts_at).
 */
export function fieldAppointmentWindow(now: Date): { from: string; to: string } {
  const today = nyDate(now);
  return {
    from: nyStartOfDay(addDays(today, -FIELD_VISITED_DAYS)).toISOString(),
    to: nyStartOfDay(addDays(today, FIELD_APPOINTMENT_DAYS)).toISOString(),
  };
}

export type AppointmentGroupKey = 'week' | 'later' | 'visited';

export const APPOINTMENT_GROUPS: ReadonlyArray<{ key: AppointmentGroupKey; label: string }> = [
  { key: 'week', label: 'This week' },
  { key: 'later', label: 'Later' },
  { key: 'visited', label: 'Visited, no estimate yet' },
];

export interface AppointmentGroup {
  key: AppointmentGroupKey;
  label: string;
  items: FieldAppointment[];
}

/**
 * The group a visit on business day `day` sits in, seen on business day `today`; null when it is
 * not shown: a past visit with an estimate, or one more than 7 days ago.
 */
export function appointmentGroupOf(day: string, today: string, hasEstimate = false): AppointmentGroupKey | null {
  if (!isYmd(day) || !isYmd(today)) return null;
  if (day < today) return !hasEstimate && day >= addDays(today, -FIELD_VISITED_DAYS) ? 'visited' : null;
  return day < addDays(today, WEEK_DAYS) ? 'week' : 'later';
}

/** True when the visit has an estimate: linked on the server (this phone's to open or not), or started from it on this phone. */
const hasEstimate = (a: Pick<FieldAppointment, 'id' | 'estimateId' | 'estimateElsewhere'>, local: ReadonlyMap<string, string>) =>
  a.estimateId !== null || a.estimateElsewhere === true || local.has(a.id);

/**
 * The visits by group, in time order, leaving out what is not shown and empty groups. `local` is
 * this phone's estimates by the visit they were started from (localEstimatesByAppointment).
 */
export function groupAppointments(items: readonly FieldAppointment[], today: string, local: ReadonlyMap<string, string> = new Map()): AppointmentGroup[] {
  const sorted = [...items].sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.id.localeCompare(b.id));
  return APPOINTMENT_GROUPS.map((g) => ({ ...g, items: sorted.filter((a) => appointmentGroupOf(a.localDay, today, hasEstimate(a, local)) === g.key) })).filter(
    (g) => g.items.length > 0,
  );
}

/** How many visits the list shows. */
export function upcomingCount(items: readonly FieldAppointment[], today: string, local: ReadonlyMap<string, string> = new Map()): number {
  return items.filter((a) => appointmentGroupOf(a.localDay, today, hasEstimate(a, local)) !== null).length;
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
 * The card's first line: the day ("Today", "Tomorrow", "Yesterday", "Thu, Dec 3"), the start time,
 * and how long it is.
 */
export function whenLine(a: Pick<FieldAppointment, 'startsAt' | 'localDay' | 'durationMinutes' | 'durationText'>, today: string): string {
  const at = `${dayLabel(a.localDay, today)} · ${formatTime(a.startsAt)}`;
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

/** What the card's button does ('elsewhere': no button, someone else made the visit's estimate). */
export type AppointmentAction = { kind: 'open'; estimateId: string } | { kind: 'start' } | { kind: 'elsewhere' };

/** What a visit's card says when someone else made its estimate (as the Schedule says it). */
export const ELSEWHERE_TEXT = 'Someone else started the estimate for this visit.';

/**
 * Open the estimate started from this visit: this phone's (by its draft's appointmentId), else the
 * one the office's copy is linked to; none when the visit's estimate is one this phone cannot open;
 * otherwise start one.
 */
export function appointmentAction(
  a: Pick<FieldAppointment, 'id' | 'estimateId' | 'estimateElsewhere'>,
  localByAppointment: ReadonlyMap<string, string>,
): AppointmentAction {
  const local = localByAppointment.get(a.id);
  if (local) return { kind: 'open', estimateId: local };
  if (a.estimateId) return { kind: 'open', estimateId: a.estimateId };
  if (a.estimateElsewhere) return { kind: 'elsewhere' };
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

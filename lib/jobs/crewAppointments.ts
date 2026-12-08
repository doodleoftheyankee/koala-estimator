// The crew's booked installs on the crew app (app/crew/CrewAppointments.tsx and the Load list's
// "Booked installs"), from the booking system's download: what the phone keeps, which day each
// install sits on and what its card says. Pure, so the crew only ever sees what the phone really
// has, with no signal too:
//
//  - The phone's copy is one meta row per person in the crew app's IndexedDB ('appointments:<user
//    id>', {items, fetchedAt}), replaced whole by every answer of GET /api/crew/appointments, so an
//    install the office moved to another crew, or that left the booking system, disappears too. A
//    failed request keeps the copy. Another person signing in on the phone purges every copy but
//    theirs (customers' names, phones and addresses).
//  - Days are business days (BUSINESS_TIME_ZONE): the install's day as the server worked it out
//    (localDay) against today in that zone, never the phone's own clock zone. A day already past is
//    not shown (a copy downloaded days ago, read with no signal).
//  - A booking that is part of a job shows as that job only (one card per house): the server
//    leaves it out, and the phone leaves out any its copy still has (unlinkedCrewAppointments).
//  - Never a price: the copy is read through crewAppointmentSchema, which runs the app's price
//    stripper again on every text (lib/appointments/wire.ts), as the route did before sending it.
import { z } from 'zod';
import { crewAppointmentSchema, splitName, type CrewAppointment, type CrewAppointmentsResponse } from '@/lib/appointments/wire';
import { formatShortDateTime, formatTime, plural } from '@/lib/format';
import { mapsUrl, telUrl } from './crew';
import { addDays, dayLabel, isYmd, nyDate, nyStartOfDay } from './dates';

// ---------------------------------------------------------------------------
// The window the phone gets
// ---------------------------------------------------------------------------

/** The days GET /api/crew/appointments sends: today and the next 7. */
export const CREW_APPOINTMENT_DAYS = 8;

/** The most installs one answer carries (more than a crew can be booked for in 8 days). */
export const CREW_APPOINTMENT_LIMIT = 500;

/**
 * The installs the phone gets: those starting in [start of today, start of today + 8 days),
 * business days, as ISO instants (the route's filter on starts_at).
 */
export function crewAppointmentWindow(now: Date): { from: string; to: string } {
  const today = nyDate(now);
  return { from: nyStartOfDay(today).toISOString(), to: nyStartOfDay(addDays(today, CREW_APPOINTMENT_DAYS)).toISOString() };
}

// ---------------------------------------------------------------------------
// The phone's copy
// ---------------------------------------------------------------------------

/** What the crew phone keeps of its booked installs (one meta row per person). */
export interface CachedCrewAppointments {
  items: CrewAppointment[];
  /** When the server answered (ISO): the list's "as of" time. */
  fetchedAt: string;
}

const KEY_PREFIX = 'appointments:';

/** The crew app's meta key of a person's booked installs. */
export function crewAppointmentsKey(userId: string): string {
  return `${KEY_PREFIX}${userId}`;
}

const cachedSchema = z.object({ items: z.array(crewAppointmentSchema), fetchedAt: z.string() });

/**
 * A stored copy as the list reads it, every text through the price stripper again; null when there
 * is none or it does not read (a copy from another build: the next sync replaces it).
 */
export function readCachedCrewAppointments(value: unknown): CachedCrewAppointments | null {
  const parsed = cachedSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** The copy to store after an answer of GET /api/crew/appointments: the answer's list, whole. */
export function crewAppointmentsCopy(response: CrewAppointmentsResponse): CachedCrewAppointments {
  return { items: response.appointments, fetchedAt: response.fetchedAt };
}

/** The meta keys of booked installs that are not `userId`'s: dropped when `userId` signs in. */
export function crewAppointmentKeysToPurge(keys: readonly string[], userId: string): string[] {
  const mine = crewAppointmentsKey(userId);
  return keys.filter((k) => k.startsWith(KEY_PREFIX) && k !== mine);
}

// ---------------------------------------------------------------------------
// Days
// ---------------------------------------------------------------------------

const byTime = (a: CrewAppointment, b: CrewAppointment) => a.startsAt.localeCompare(b.startsAt) || a.id.localeCompare(b.id);

/**
 * The booked installs that are not part of a job on the phone. The server already leaves those out
 * (GET /api/crew/appointments); the phone checks again against its own jobs, so a copy downloaded
 * before the booking became a job never shows the same house twice.
 */
export function unlinkedCrewAppointments(
  items: readonly CrewAppointment[],
  jobs: ReadonlyArray<{ booking?: { appointmentIds: readonly string[] } | null }>,
): CrewAppointment[] {
  const onJobs = new Set(jobs.flatMap((j) => j.booking?.appointmentIds ?? []));
  return onJobs.size ? items.filter((a) => !onJobs.has(a.id)) : [...items];
}

/** Installs on business day `today` or later, in time order. */
export function upcomingCrewAppointments(items: readonly CrewAppointment[], today: string): CrewAppointment[] {
  if (!isYmd(today)) return [];
  return items.filter((a) => isYmd(a.localDay) && a.localDay >= today).sort(byTime);
}

/** The installs on business day `day`, in time order (the Load list's "Booked installs"). */
export function crewAppointmentsOn(items: readonly CrewAppointment[], day: string): CrewAppointment[] {
  return items.filter((a) => a.localDay === day).sort(byTime);
}

export interface CrewAppointmentDay {
  /** YYYY-MM-DD, business time zone. */
  day: string;
  /** "Today", "Tomorrow", "Thu, Dec 3". */
  label: string;
  items: CrewAppointment[];
}

/** Today's and later installs by day, in order; past days and days with none left out. */
export function groupCrewAppointments(items: readonly CrewAppointment[], today: string): CrewAppointmentDay[] {
  const days = new Map<string, CrewAppointment[]>();
  for (const a of upcomingCrewAppointments(items, today)) {
    const list = days.get(a.localDay);
    if (list) list.push(a);
    else days.set(a.localDay, [a]);
  }
  return [...days].map(([day, list]) => ({ day, label: dayLabel(day, today), items: list }));
}

/**
 * What the crew's job list shows around its jobs: the Load list when a job, or an install booked
 * for today or tomorrow, may need loading; the "No jobs" empty state only when there is neither a
 * job nor an install to come (it never sits above booked installs).
 */
export function crewListParts(jobCount: number, upcoming: readonly CrewAppointment[], today: string): { loadList: boolean; emptyState: boolean } {
  const tomorrow = isYmd(today) ? addDays(today, 1) : null;
  const bookedSoon = upcoming.some((a) => a.localDay === today || a.localDay === tomorrow);
  return { loadList: jobCount > 0 || bookedSoon, emptyState: jobCount === 0 && upcoming.length === 0 };
}

// ---------------------------------------------------------------------------
// What a card says
// ---------------------------------------------------------------------------

/** How long the install is, as the booking wrote it ("1 hour 30 mins"), else from its minutes ("1 h 30 min"); null when unknown. */
export function crewDurationLabel(a: Pick<CrewAppointment, 'durationMinutes' | 'durationText'>): string | null {
  const text = a.durationText?.trim();
  if (text) return text;
  const m = a.durationMinutes;
  if (m === null || !Number.isFinite(m) || m <= 0) return null;
  const h = Math.floor(m / 60);
  const rest = m % 60;
  if (!h) return `${rest} min`;
  return rest ? `${h} h ${rest} min` : `${h} h`;
}

/** "8:15 AM · 2 hours" (business time zone): the start time and how long it is. */
export function crewWhenLine(a: Pick<CrewAppointment, 'startsAt' | 'durationMinutes' | 'durationText'>): string {
  const time = formatTime(a.startsAt);
  const length = crewDurationLabel(a);
  return length ? `${time} · ${length}` : time;
}

/** "Arrival 8:00 AM - 10:00 AM" when the customer was given an arrival window; null otherwise. */
export function arrivalLine(a: Pick<CrewAppointment, 'timeframe'>): string | null {
  const t = a.timeframe?.trim();
  return t ? `Arrival ${t}` : null;
}

/** "12 Elm St, Apt 4 · Springfield" (what the booking has); null when it has no address. */
export function crewAddressLine(address: CrewAppointment['address']): string | null {
  const street = [address.street, address.street2].map((s) => s.trim()).filter(Boolean).join(', ');
  const parts = [street, address.city.trim()].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
}

/** A maps search for the install's address (the crew job links' format); null when there is nothing to search for. */
export function crewDirectionsUrl(address: CrewAppointment['address']): string | null {
  const located = address.lat !== null && address.lng !== null;
  if (!located && !address.street.trim() && !address.city.trim()) return null;
  const city = [address.city.trim(), address.state.trim()].filter(Boolean).join(', ');
  return mapsUrl({ street: address.street.trim(), city, zip: address.zip.trim(), lat: address.lat, lng: address.lng });
}

/** tel: link for the customer's phone, or null. */
export function crewCallUrl(a: Pick<CrewAppointment, 'customer'>): string | null {
  return telUrl(a.customer.phone);
}

/** "Call Pat" (or "Call the customer" with no name). */
export function crewCallLabel(a: Pick<CrewAppointment, 'customer'>): string {
  return `Call ${splitName(a.customer.name).firstName || 'the customer'}`;
}

/** "×3" for a part the booking lists three times; null for once. */
export function partCountText(p: { count: number }): string | null {
  return p.count > 1 ? `×${p.count}` : null;
}

/** "2 booked installs" (the Load list's day line). */
export function bookedInstallsText(n: number): string {
  return plural(n, 'booked install');
}

/** How old a copy may be before the list says when it was downloaded, even with signal. */
export const STALE_AFTER_MS = 15 * 60_000;

/**
 * "Booked installs as of Dec 1 · 8:02 AM" when the phone shows its own copy: offline, or a copy
 * older than STALE_AFTER_MS (Koala not answering); null otherwise.
 */
export function crewAsOfLine(fetchedAt: string | null, opts: { online: boolean; now: number }): string | null {
  if (!fetchedAt) return null;
  const at = Date.parse(fetchedAt);
  if (!Number.isFinite(at)) return null;
  if (opts.online && opts.now - at <= STALE_AFTER_MS) return null;
  return `Booked installs as of ${formatShortDateTime(fetchedAt)}`;
}

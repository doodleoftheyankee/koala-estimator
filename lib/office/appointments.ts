// The /appointments list (owner, office and estimators): which days it shows, the filter links,
// the rows grouped by business day, and the words on each row. Booked appointments come from the
// scheduling system's download (app/appointments/import); every name on a row (service, people,
// parts, custom questions) is the franchise's data. Pure: the page passes today's business date.

import { addDays, nyStartOfDay } from '@/lib/jobs/dates';
import { plural } from '@/lib/format';
import { APPOINTMENT_KINDS, KIND_LABELS, type AppointmentKind } from '@/lib/appointments/plan';

/** How far ahead the list looks by default, and how far back "Past 7 days" goes. */
export const UPCOMING_DAYS = 30;
export const PAST_DAYS = 7;

export const APPOINTMENT_RANGES = ['next', 'past'] as const;
export type AppointmentRange = (typeof APPOINTMENT_RANGES)[number];
export const RANGE_LABELS: Readonly<Record<AppointmentRange, string>> = { next: `Next ${UPCOMING_DAYS} days`, past: `Past ${PAST_DAYS} days` };

/** The filter chips' words for each kind (plural: they name a group of rows). */
export const KIND_FILTER_LABELS: Readonly<Record<AppointmentKind, string>> = { estimate: 'Estimate visits', install: 'Installs', other: 'Other' };

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** The ?range= choice: 'past' for the past week, else the coming days. */
export function parseRange(v: string | string[] | undefined): AppointmentRange {
  return first(v) === 'past' ? 'past' : 'next';
}

/** The ?kind= filter: one kind, or null for every kind. */
export function parseKind(v: string | string[] | undefined): AppointmentKind | null {
  const s = first(v);
  return (APPOINTMENT_KINDS as readonly string[]).includes(s ?? '') ? (s as AppointmentKind) : null;
}

/** An /appointments link with these choices (the defaults left out), so the two filters keep each other. */
export function appointmentsHref(f: { range: AppointmentRange; kind: AppointmentKind | null }): string {
  const q = new URLSearchParams();
  if (f.range !== 'next') q.set('range', f.range);
  if (f.kind) q.set('kind', f.kind);
  const s = q.toString();
  return s ? `/appointments?${s}` : '/appointments';
}

export interface RangeBounds {
  /** The first and last business day shown (YYYY-MM-DD, both inclusive). */
  firstDay: string;
  lastDay: string;
  /** The same days as instants: from the first day's midnight to the midnight after the last (exclusive), business time zone. */
  from: string;
  to: string;
}

/**
 * The days a range covers, from `today` (the business date): the next 30 days start at today's
 * midnight (an appointment earlier today is still today's); the past 7 days end at it.
 */
export function rangeBounds(today: string, range: AppointmentRange): RangeBounds {
  const firstDay = range === 'next' ? today : addDays(today, -PAST_DAYS);
  const lastDay = range === 'next' ? addDays(today, UPCOMING_DAYS - 1) : addDays(today, -1);
  return { firstDay, lastDay, from: nyStartOfDay(firstDay).toISOString(), to: nyStartOfDay(addDays(lastDay, 1)).toISOString() };
}

/**
 * Rows by business day: the coming days soonest first, the past days latest first (yesterday on
 * top); inside a day, by start time.
 */
export function groupByDay<T extends { day: string; startsAt: string }>(rows: readonly T[], range: AppointmentRange): Array<{ day: string; rows: T[] }> {
  const days = new Map<string, T[]>();
  for (const r of [...rows].sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))) {
    const list = days.get(r.day);
    if (list) list.push(r);
    else days.set(r.day, [r]);
  }
  const out = [...days.entries()].map(([day, list]) => ({ day, rows: list }));
  out.sort((a, b) => (range === 'past' ? b.day.localeCompare(a.day) : a.day.localeCompare(b.day)));
  return out;
}

/** The kind tag's words ("Estimate visit", "Install", "Other"). */
export function kindLabel(kind: AppointmentKind): string {
  return KIND_LABELS[kind];
}

/**
 * How long, as the booking wrote it ("1 hour 30 mins"), else from the minutes ("1 h 30 min"),
 * else null.
 */
export function durationWords(minutes: number | null, text: string | null): string | null {
  const t = text?.replace(/\s+/g, ' ').trim();
  if (t) return t;
  if (minutes === null || !Number.isFinite(minutes) || minutes <= 0) return null;
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return [h ? `${h} h` : '', m ? `${m} min` : ''].filter(Boolean).join(' ');
}

export interface AddressParts {
  street: string | null;
  street2: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
}

/** "12 Sample Street, Apt 2, Testville PA 19001", leaving out what the booking does not have; null for none. */
export function addressLine(a: AddressParts): string | null {
  const t = (v: string | null) => v?.replace(/\s+/g, ' ').trim() ?? '';
  const town = [t(a.city), t(a.state), t(a.zip)].filter(Boolean).join(' ');
  const line = [t(a.street), t(a.street2), town].filter(Boolean).join(', ');
  return line || null;
}

/** A maps search for the address (street and town), or null when the booking has neither. */
export function mapsHref(a: AddressParts): string | null {
  const t = (v: string | null) => v?.replace(/\s+/g, ' ').trim() ?? '';
  const town = [t(a.city), t(a.state), t(a.zip)].filter(Boolean).join(' ');
  if (!t(a.street) && !t(a.city) && !t(a.zip)) return null;
  const q = [t(a.street), town].filter(Boolean).join(', ');
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;
}

export interface WhoInput {
  kind: AppointmentKind;
  /** The team member the booking is assigned to (matched on import), by name. */
  assignedName: string | null;
  /** The person the booking names, as the download writes it. */
  agentName: string | null;
  additionalAgents: readonly string[];
  /** Installs: the crew's name. */
  crewName: string | null;
}

/**
 * Who goes, in words, and whether that needs the office's attention (`warn`): an install's crew
 * (or "No crew"), else the team member the visit is assigned to, else the name in the booking that
 * is not matched to anyone on the team.
 */
export function whoGoes(w: WhoInput): { text: string; warn: boolean } {
  if (w.kind === 'install') {
    if (w.crewName) return { text: w.crewName, warn: false };
    const named = [w.agentName, ...w.additionalAgents].filter((n): n is string => !!n && n.trim() !== '');
    return { text: named.length ? `No crew (${named.join(', ')})` : 'No crew', warn: true };
  }
  if (w.assignedName) return { text: w.assignedName, warn: false };
  if (w.agentName) return { text: `${w.agentName} (not on the team)`, warn: w.kind === 'estimate' };
  return { text: 'Nobody assigned', warn: w.kind === 'estimate' };
}

/** One appointment as the list shows it (app/appointments/data.ts reads it). */
export interface AppointmentListItem {
  id: string;
  /** Removed: no longer in the scheduling system's download for its day (reversible). */
  removed: boolean;
  service: string;
  kind: AppointmentKind;
  startsAt: string;
  /** The business day (YYYY-MM-DD). */
  day: string;
  durationMinutes: number | null;
  durationText: string | null;
  timeframe: string | null;
  customer: string | null;
  email: string | null;
  phone: string | null;
  street: string | null;
  street2: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  parts: string[];
  /** What crews see (installs). */
  crewParts: string[];
  agentName: string | null;
  additionalAgents: string[];
  assignedName: string | null;
  crewName: string | null;
  notes: string | null;
  flashMessage: string | null;
  constraints: string | null;
  customFields: Array<{ label: string; value: string }>;
  /** The estimate started from the visit, when the viewer may open it. */
  estimateId: string | null;
  /** An estimate was started from the visit, but not one the viewer may open (another estimator's). */
  estimateElsewhere: boolean;
  /** The job an install booking is part of (owner and office; null for everyone else). */
  jobId: string | null;
}

export interface ImportCounts {
  added: number;
  updated: number;
  unchanged: number;
  removed: number;
}

/** The latest import, for the line at the top of the list and the import page. */
export interface LastImport extends ImportCounts {
  id: string;
  filename: string | null;
  importedAt: string;
  importedBy: string | null;
  windowStart: string;
  windowEnd: string;
  rowCount: number;
  /** Rows of the file that could not be used, kept with the import. */
  problemCount: number;
}

/** "3 added · 1 updated · 6 unchanged · 1 removed". */
export function importCountsLine(c: ImportCounts): string {
  return `${c.added} added · ${c.updated} updated · ${c.unchanged} unchanged · ${c.removed} removed`;
}

/** "8 appointments" for a count line. */
export function appointmentCount(n: number): string {
  return plural(n, 'appointment');
}

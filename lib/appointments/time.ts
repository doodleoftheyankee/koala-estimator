// Wall-clock times in a time zone -> instants, for appointment exports that write the business's
// local time with no offset ("12/1/2026 8:15:00 AM"). The zone is always passed in (the business
// time zone, lib/format.ts BUSINESS_TIME_ZONE, for the import), so the arithmetic is the same in
// any zone and testable across DST switches. Generalises lib/jobs/dates.ts nyStartOfDay's two-pass
// offset to any time of day and any zone. Pure.

import { businessDate, validTimeZone } from '@/lib/format';
import { isYmd } from '@/lib/jobs/dates';

const DAY_MS = 86_400_000;

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

/** The zone's wall-clock reading of the instant `ms`, written as if it were UTC (milliseconds). */
function wallClockAsUtc(ms: number, timeZone: string): number {
  const parts = formatterFor(timeZone).formatToParts(new Date(ms));
  const get = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)?.value ?? NaN);
  return Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'), get('second'));
}

/** The zone's offset from UTC at the instant `ms`, in minutes (-300 for New York in winter). */
function offsetMinutes(ms: number, timeZone: string): number {
  return Math.round((wallClockAsUtc(ms, timeZone) - Math.floor(ms / 1000) * 1000) / 60_000);
}

/**
 * How a wall-clock time was read: 'exact' (it happens once), 'overlap' (it happens twice, when the
 * clocks go back; the first is taken) or 'gap' (it never happens, when the clocks go forward; it is
 * read with the offset before the switch, so 2:30 AM becomes 3:30 AM).
 */
export type LocalTimeKind = 'exact' | 'overlap' | 'gap';

/** localToInstant with how the time was read. Throws RangeError for a bad date, time or zone. */
export function resolveLocalTime(ymd: string, hh: number, mm: number, ss: number, timeZone: string): { instant: Date; kind: LocalTimeKind } {
  if (!isYmd(ymd)) throw new RangeError(`Not a YYYY-MM-DD date: ${ymd}`);
  const ok = (v: number, max: number) => Number.isInteger(v) && v >= 0 && v <= max;
  if (!ok(hh, 23) || !ok(mm, 59) || !ok(ss, 59)) throw new RangeError(`Not a time of day: ${hh}:${mm}:${ss}`);
  const zone = validTimeZone(timeZone);
  if (!zone) throw new RangeError(`Not a time zone: ${timeZone}`);

  const [y, m, d] = ymd.split('-').map(Number) as [number, number, number];
  const wanted = Date.UTC(y, m - 1, d, hh, mm, ss);
  // A switch happens at most once a day: the offsets a day either side (and at the time itself) are
  // the only ones the time can have. Keep each reading that gives back the wanted wall clock.
  const before = offsetMinutes(wanted - DAY_MS, zone);
  const after = offsetMinutes(wanted + DAY_MS, zone);
  const offsets = [...new Set([before, offsetMinutes(wanted, zone), after])];
  const readings = offsets
    .map((o) => wanted - o * 60_000)
    .filter((t) => wallClockAsUtc(t, zone) === wanted)
    .sort((a, b) => a - b);
  if (readings.length > 0) return { instant: new Date(readings[0]!), kind: readings.length > 1 ? 'overlap' : 'exact' };
  return { instant: new Date(wanted - before * 60_000), kind: 'gap' };
}

/**
 * The instant the wall clock in `timeZone` reads `ymd hh:mm:ss`. A time the clocks skip (spring
 * forward) moves forward by the switch (2:30 AM -> 3:30 AM); a time that happens twice (fall back)
 * is the first, earlier one. Throws RangeError for a bad date, time or zone.
 */
export function localToInstant(ymd: string, hh: number, mm: number, ss: number, timeZone: string): Date {
  return resolveLocalTime(ymd, hh, mm, ss, timeZone).instant;
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

// "12/1/2026 8:15:00 AM", "12/01/2026 08:15 am", "12/1/2026 14:05" (no AM/PM: 24-hour clock).
const US_DATE_TIME = /^(\d{1,2})\/(\d{1,2})\/(\d{4})[\sT,]+(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*([AaPp])\.?\s*[Mm]\.?)?$/;
// "2026-12-01 08:15:00" or "2026-12-01T08:15" (local time, no offset).
const ISO_LOCAL = /^(\d{4})-(\d{2})-(\d{2})[\sT](\d{2}):(\d{2})(?::(\d{2}))?$/;

/** A start time as the export writes it, in `timeZone`: the instant (ISO, UTC) and the business day, or null when it is not one. */
export interface LocalStart {
  /** ISO 8601 in UTC ("2026-12-01T13:15:00.000Z"). */
  startsAt: string;
  /** The calendar day in `timeZone` (YYYY-MM-DD). */
  localDay: string;
  kind: LocalTimeKind;
}

/**
 * Reads the export's start time ("12/1/2026 8:15:00 AM") in `timeZone`. 12 AM is midnight and 12
 * PM noon; seconds are optional; without AM/PM the hour is on a 24-hour clock. Null for anything
 * that is not a real date and time (13/1/2026, 2/30/2026, 13:00 PM, a date with no time). Never throws.
 */
export function parseServiceMinderDateTime(text: string | null | undefined, timeZone: string): LocalStart | null {
  const s = (text ?? '').replace(/[  ]/g, ' ').trim();
  let y: number, mo: number, d: number, h: number, mi: number, se: number;
  const us = US_DATE_TIME.exec(s);
  const iso = us ? null : ISO_LOCAL.exec(s);
  if (us) {
    [mo, d, y, h, mi] = [Number(us[1]), Number(us[2]), Number(us[3]), Number(us[4]), Number(us[5])];
    se = us[6] === undefined ? 0 : Number(us[6]);
    const ampm = us[7]?.toUpperCase();
    if (ampm) {
      if (h < 1 || h > 12) return null;
      h = (h % 12) + (ampm === 'P' ? 12 : 0);
    }
  } else if (iso) {
    [y, mo, d, h, mi] = [Number(iso[1]), Number(iso[2]), Number(iso[3]), Number(iso[4]), Number(iso[5])];
    se = iso[6] === undefined ? 0 : Number(iso[6]);
  } else {
    return null;
  }
  const ymd = `${pad(y, 4)}-${pad(mo)}-${pad(d)}`;
  if (!isYmd(ymd) || h > 23 || mi > 59 || se > 59) return null;
  try {
    const { instant, kind } = resolveLocalTime(ymd, h, mi, se, timeZone);
    return { startsAt: instant.toISOString(), localDay: businessDate(instant, timeZone) ?? ymd, kind };
  } catch {
    return null;
  }
}

const UNIT_MINUTES: ReadonlyArray<[RegExp, number]> = [
  [/^(d|days?)$/, 24 * 60],
  [/^(h|hrs?|hours?)$/, 60],
  [/^(m|mins?|minutes?)$/, 1],
];

/**
 * The longest appointment a download may give: two weeks. A longer one is a typo ("9999999 days"),
 * and its minutes could not be stored (the database keeps them as a 32-bit number).
 */
export const MAX_DURATION_MINUTES = 14 * 24 * 60;

/**
 * Minutes in a duration as the export writes it: "30 mins", "1 hour", "1 hour 30 mins", "2 hours",
 * "1.5 hours", "1 day" (24 hours: the words are kept for display), "1:30" (hours and minutes).
 * Null when empty, not a duration, or longer than MAX_DURATION_MINUTES. Never throws.
 */
export function parseDuration(text: string | null | undefined): number | null {
  const m = durationMinutes(text);
  return m !== null && m <= MAX_DURATION_MINUTES ? m : null;
}

/** True when `text` reads as a duration longer than MAX_DURATION_MINUTES (parseDuration gives none). */
export function durationTooLong(text: string | null | undefined): boolean {
  const m = durationMinutes(text);
  return m !== null && m > MAX_DURATION_MINUTES;
}

function durationMinutes(text: string | null | undefined): number | null {
  const s = (text ?? '').trim().toLowerCase();
  if (!s) return null;
  const hm = /^(\d{1,3}):([0-5]\d)$/.exec(s);
  if (hm) return Number(hm[1]) * 60 + Number(hm[2]);
  const tokens = s.replace(/,|\band\b/g, ' ').match(/\d+(?:\.\d+)?|[a-z]+/g) ?? [];
  if (tokens.length === 0 || tokens.length % 2 !== 0) return null;
  let total = 0;
  for (let i = 0; i < tokens.length; i += 2) {
    const value = Number(tokens[i]);
    const unit = tokens[i + 1]!;
    const per = UNIT_MINUTES.find(([re]) => re.test(unit))?.[1];
    if (!Number.isFinite(value) || per === undefined) return null;
    total += value * per;
  }
  return Math.round(total);
}

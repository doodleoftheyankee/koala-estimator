// When the garage screen asks again, when it says it is behind, and when it reloads itself. Pure.
import { nyOffsetMinutes, nyDate, nyStartOfDay, addDays } from '@/lib/jobs/dates';

const MINUTE = 60_000;
export const REFRESH_MS = MINUTE;
export const NIGHT_REFRESH_MS = 5 * MINUTE;
export const JITTER_MS = 5_000;
export const REQUEST_TIMEOUT_MS = 15_000;
export const STALE_MS = 3 * MINUTE;
export const RELOAD_EVERY_MS = 10 * MINUTE;
/** How often a screen that was turned off looks whether it is on again. */
export const OFF_RECHECK_MS = 5 * MINUTE;

/** The hour of the day in New York, 0 to 23. */
export function nyHour(at: Date): number {
  return new Date(at.getTime() + nyOffsetMinutes(at) * MINUTE).getUTCHours();
}

/** From 8 PM to 5 AM nobody is in the garage: ask less often. */
export const isNight = (at: Date) => nyHour(at) >= 20 || nyHour(at) < 5;

/** How long to wait before asking again: after an answer, or after `failures` misses in a row (1, 2, 4, then 5 minutes). */
export function nextDelay(at: Date, failures: number, random: number): number {
  const jitter = Math.round(random * JITTER_MS);
  if (failures > 0) return Math.min(5, 2 ** (failures - 1)) * MINUTE + jitter;
  return (isNight(at) ? NIGHT_REFRESH_MS : REFRESH_MS) + jitter;
}

/** True when the screen should say how old it is: two misses in a row, or three minutes past when an answer was due. */
export function isBehind(now: number, lastGood: number, failures: number, night: boolean): boolean {
  return failures >= 2 || now - lastGood > STALE_MS + (night ? NIGHT_REFRESH_MS : 0);
}

/** Milliseconds from `at` to the next midnight in New York (never 0). */
export function untilMidnight(at: Date): number {
  return Math.max(1, nyStartOfDay(addDays(nyDate(at), 1)).getTime() - at.getTime());
}

/** Milliseconds from `at` to the next nightly reload: 3:30 AM in New York, plus up to 10 minutes. */
export function untilNightlyReload(at: Date, random: number): number {
  const plus = (3 * 60 + 30) * MINUTE + Math.round(random * 10 * MINUTE);
  // By the clock on the wall: on the two days the clocks change, 3:30 is not 3.5 hours after midnight.
  const wall = (day: string) => {
    const [y, m, d] = day.split('-').map(Number) as [number, number, number];
    const asUtc = Date.UTC(y, m - 1, d) + plus;
    return asUtc - nyOffsetMinutes(new Date(asUtc + 5 * 60 * MINUTE)) * MINUTE;
  };
  const today = nyDate(at);
  const next = wall(today);
  return (next > at.getTime() + MINUTE ? next : wall(addDays(today, 1))) - at.getTime();
}

export interface ReloadMemory {
  /** The version last reloaded for, and when. */
  build: string | null;
  at: number;
}

/** Reload for the server's version? Once for each version, and never twice in ten minutes. */
export function shouldReload(mine: string, theirs: string, memory: ReloadMemory, now: number): boolean {
  return Boolean(theirs) && theirs !== mine && memory.build !== theirs && now - memory.at >= RELOAD_EVERY_MS;
}

/** The app's version as the server knows it, at run time: Vercel's deployment, else its commit, else "dev". */
export function buildId(env: Record<string, string | undefined>): string {
  return env.VERCEL_DEPLOYMENT_ID || env.VERCEL_GIT_COMMIT_SHA || 'dev';
}

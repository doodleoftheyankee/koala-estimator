// When an automatic update may run (appointment_sync_claim's arguments), shared by the server's
// runs and the pages that say whether one is due. Pure.

export type SyncTrigger = 'open' | 'cron' | 'now';

/** Per trigger: [fresh enough (s), no retry this soon after a failure (s), a run's lock (s)]. */
export const CLAIM: Readonly<Record<SyncTrigger, readonly [number, number, number]>> = {
  // Someone opening a staff page (never an app's background download): only when the last success is
  // over an hour old, and not within 5 minutes of a failure.
  open: [60 * 60, 5 * 60, 5 * 60],
  // The nightly backstop.
  cron: [15 * 60, 0, 5 * 60],
  // Sync now.
  now: [0, 0, 5 * 60],
};

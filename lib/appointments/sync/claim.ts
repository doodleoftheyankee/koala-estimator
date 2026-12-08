// When an automatic update may run (appointment_sync_claim's arguments), shared by the server's
// runs and the pages that say whether one is due. ServiceMinder's API guidelines: no calls whether or
// not anyone looks, and back off on errors: the database doubles the wait after each failure in a
// row for a run that starts on its own (up to 4 hours), and never retries a key ServiceMinder
// refused on its own (tests/sql/90_serviceminder_sync.test.sql). Pure.

export type SyncTrigger = 'open' | 'cron' | 'now';

/** Per trigger: [fresh enough (s), no retry this soon after a failure (s), a run's lock (s)]. */
export const CLAIM: Readonly<Record<SyncTrigger, readonly [number, number, number]>> = {
  // Someone opening a staff page (never an app's background download): only when the last success is
  // over an hour old, and not within 5 minutes of a failure.
  open: [60 * 60, 5 * 60, 5 * 60],
  // The nightly backstop.
  cron: [15 * 60, 0, 5 * 60],
  // Sync now: not within a minute of the last run, whatever it did (someone tapping again and again).
  now: [60, 60, 5 * 60],
};

/** Turning automatic updates on (again): the first update right away, whatever ran a moment ago (the owner just tested). */
export const TURN_ON: readonly [number, number, number] = [0, 0, 5 * 60];

/**
 * Choices just saved for names waiting (Save choices): the update that applies them right away,
 * whatever ran a moment ago (most likely the update that listed the names, and an app opening would
 * not start another for an hour), still one at a time.
 */
export const CHOICES_SAVED: readonly [number, number, number] = [0, 0, 5 * 60];

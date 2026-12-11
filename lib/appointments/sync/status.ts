// What the Schedule page (/appointments) and the import page say about automatic updates, from
// appointment_sync_state (the owner and the office read it; estimators and crews read nothing):
// "Last updated 10:32 AM", what went wrong in plain words, the names that need a choice, and whether
// an update is due. The status row has nothing of the key or the ServiceMinder user. Pure.
import { z } from 'zod';
import { BUSINESS_TIME_ZONE, businessDate, formatShortDateTime, formatTime, plural } from '@/lib/format';
import { SOURCE_LABEL } from '../serviceminder';
import { CLAIM } from './claim';

/**
 * Said on a deployment that is not the live app (a preview shares the live database): nothing here
 * connects, tests, switches or runs an update (serverEnv.serviceMinderSyncHere).
 */
/**
 * What an appointment Koala already has keeps while a name on it waits for a choice (plan.ts planSync):
 * said wherever the names waiting are.
 */
export const WAITING_KEEPS =
  'those Koala already has keep their kind, and keep their team member and crew unless the new name now leads them or the team members Koala knows on them are now on another crew';

export const NOT_HERE = `Automatic updates from ${SOURCE_LABEL} run only on the live app. This copy of Koala (a preview) shares the live database, so it does not connect, test, switch or run them: use the live app for that.`;

/** The columns the pages read (status only). */
export const SYNC_STATE_COLUMNS =
  'source, connected, auto_sync, connection_saved_at, test_ok_at, last_attempt_at, last_finished_at, last_success_at, last_status, last_via, last_complete, last_counts, last_error_kind, last_error, needs_choice, running_since';

const names = z
  .array(z.string())
  .nullable()
  .optional()
  .transform((v) => v ?? []);
const when = z
  .string()
  .nullable()
  .optional()
  .transform((v) => v ?? null);

const rowSchema = z.object({
  connected: z.boolean(),
  auto_sync: z.boolean(),
  connection_saved_at: when,
  test_ok_at: when,
  last_attempt_at: when,
  last_finished_at: when,
  last_success_at: when,
  last_status: z.enum(['ok', 'partial', 'failed']).nullable().optional().transform((v) => v ?? null),
  last_via: z.enum(['download', 'query']).nullable().optional().transform((v) => v ?? null),
  last_complete: z.boolean().nullable().optional().transform((v) => v ?? null),
  last_counts: z.record(z.string(), z.unknown()).nullable().optional().transform((v) => v ?? {}),
  last_error_kind: when,
  last_error: when,
  needs_choice: z
    .object({ services: names, people: names })
    .nullable()
    .optional()
    .transform((v) => v ?? { services: [], people: [] }),
  running_since: when,
});

export interface SyncStatus {
  connected: boolean;
  autoSync: boolean;
  connectionSavedAt: string | null;
  testOkAt: string | null;
  lastAttemptAt: string | null;
  lastFinishedAt: string | null;
  lastSuccessAt: string | null;
  lastStatus: 'ok' | 'partial' | 'failed' | null;
  lastVia: 'download' | 'query' | null;
  lastComplete: boolean | null;
  lastCounts: Record<string, unknown>;
  lastErrorKind: string | null;
  lastError: string | null;
  needsChoice: { services: string[]; people: string[] };
  runningSince: string | null;
}

/** The status row, or null when there is none or it cannot be read. */
export function parseSyncState(v: unknown): SyncStatus | null {
  const r = rowSchema.safeParse(v);
  if (!r.success) return null;
  const d = r.data;
  return {
    connected: d.connected,
    autoSync: d.auto_sync,
    connectionSavedAt: d.connection_saved_at,
    testOkAt: d.test_ok_at,
    lastAttemptAt: d.last_attempt_at,
    lastFinishedAt: d.last_finished_at,
    lastSuccessAt: d.last_success_at,
    lastStatus: d.last_status,
    lastVia: d.last_via,
    lastComplete: d.last_complete,
    lastCounts: d.last_counts,
    lastErrorKind: d.last_error_kind,
    lastError: d.last_error,
    needsChoice: d.needs_choice,
    runningSince: d.running_since,
  };
}

/** The title of a problem, by its kind: what the owner or the office should know first. */
const TITLES: Record<string, string> = {
  bad_key: `${SOURCE_LABEL} did not accept the API key`,
  bad_user: `${SOURCE_LABEL} did not accept the user id`,
  no_reports_access: `The ${SOURCE_LABEL} user cannot run downloads`,
  unavailable: `${SOURCE_LABEL} did not answer`,
  not_ready: `${SOURCE_LABEL} was still preparing the download`,
  busy: `${SOURCE_LABEL} is busy`,
  unreadable: `${SOURCE_LABEL}'s download could not be read`,
  list_unreadable: `${SOURCE_LABEL}'s appointment list could not be read`,
  refused: `${SOURCE_LABEL} refused the update`,
  columns_changed: `${SOURCE_LABEL}'s download changed`,
  empty: `${SOURCE_LABEL} sent no appointments`,
  not_set_up: 'Automatic updates are not set up on the server',
  not_connected: `${SOURCE_LABEL} is not connected`,
  key_unreadable: `The saved ${SOURCE_LABEL} key cannot be read`,
  apply_failed: 'Koala could not save the update',
  context_failed: 'Koala could not read the team',
  error: 'The update stopped',
};

export interface SyncWords {
  connected: boolean;
  /** Automatic updates are on. */
  on: boolean;
  /** "Last updated 10:32 AM", "Last updated Dec 2 · 3:05 PM", or not yet. Null while off and never run. */
  updated: string | null;
  problem: { tone: 'bad' | 'warn' | 'info'; title: string; text: string } | null;
  /** The names waiting for a choice, in a sentence; null when none. */
  needsChoice: string | null;
  /** How many rows of the last update had a problem, in a sentence; null when none. */
  problems: string | null;
  /** On, and the last success is older than the hour an opened page waits (or there is none). */
  due: boolean;
  /** A run holds the lock (and has not been holding it longer than a run can take). */
  running: boolean;
}

const at = (iso: string, now: Date, tz: string) => (businessDate(iso, tz) === businessDate(now, tz) ? formatTime(iso, tz) : formatShortDateTime(iso, tz));

export function describeSync(s: SyncStatus, now: Date, tz: string = BUSINESS_TIME_ZONE): SyncWords {
  const [freshSeconds, , lockSeconds] = CLAIM.open;
  const on = s.connected && s.autoSync;
  const updated = s.lastSuccessAt ? `Last updated ${at(s.lastSuccessAt, now, tz)}` : on || s.lastFinishedAt ? `Not updated from ${SOURCE_LABEL} yet` : null;

  let problem: SyncWords['problem'] = null;
  const text = s.lastError ?? '';
  if (s.lastStatus === 'failed') {
    // The appointment list (read when the download could not be used) is not the download.
    const kind = s.lastErrorKind === 'unreadable' && s.lastVia === 'query' ? 'list_unreadable' : (s.lastErrorKind ?? 'error');
    const title = TITLES[kind] ?? TITLES.error!;
    problem = { tone: 'bad', title: s.lastFinishedAt ? `The ${at(s.lastFinishedAt, now, tz)} update did not work: ${title}` : title, text };
  } else if (s.lastErrorKind === 'columns_kept') {
    // The download's columns were not known (the list answered the test): what it lacks was kept.
    problem = { tone: 'warn', title: `${SOURCE_LABEL}'s download lacks columns the appointments here have: test the connection again`, text };
  } else if (s.lastStatus === 'partial' && s.lastErrorKind === 'part_checked') {
    // A big download read a part at a time: the appointments of that part were all checked.
    problem = { tone: 'info', title: `Part of ${SOURCE_LABEL}'s download came in`, text };
  } else if (s.lastStatus === 'partial') {
    problem = { tone: 'warn', title: 'Only new and changed appointments came in', text };
  } else if (s.lastErrorKind === 'bad_user') {
    // ServiceMinder does not know the saved user id: the list was read (the words say what to do).
    problem = { tone: 'warn', title: `${SOURCE_LABEL} did not accept the user id, so its appointment list was read instead of the download`, text };
  } else if (s.lastErrorKind === 'left_out') {
    problem = { tone: 'warn', title: `Some appointments from ${SOURCE_LABEL} could not be read`, text };
  } else if (s.lastErrorKind === 'download_fallback') {
    problem = { tone: 'info', title: `Read ${SOURCE_LABEL}'s appointment list instead of the download`, text };
  }
  const n = Number(s.lastCounts.problems);
  const problems =
    Number.isFinite(n) && n > 0
      ? `${plural(n, 'row')} ${SOURCE_LABEL} sent had a problem in the last update (left out, or an install with no crew). Importing a download of the same days by hand lists each one.`
      : null;

  const svc = s.needsChoice.services;
  const ppl = s.needsChoice.people;
  const parts = [
    svc.length ? `${plural(svc.length, 'service')} (${svc.join(', ')})` : null,
    ppl.length ? `${plural(ppl.length, 'person', 'people')} (${ppl.join(', ')})` : null,
  ].filter(Boolean);
  const needsChoice = parts.length
    ? `New in ${SOURCE_LABEL}, waiting for your choice: ${parts.join(' and ')}. Until you choose, appointments new to Koala with them are listed as Other, or with nobody assigned; ${WAITING_KEEPS}.`
    : null;

  const t = now.getTime();
  return {
    connected: s.connected,
    on,
    updated,
    problem,
    needsChoice,
    problems,
    due: on && (!s.lastSuccessAt || t - Date.parse(s.lastSuccessAt) > freshSeconds * 1000),
    running: !!s.runningSince && t - Date.parse(s.runningSince) < lockSeconds * 1000,
  };
}

import 'server-only';
// One automatic update of the booked appointments from ServiceMinder, and the owner's "Test
// connection". Every run (the app opened, the nightly cron, Sync now) goes through
// runServiceMinderSync:
//   1. take the lock (appointment_sync_claim): nothing happens when automatic updates are off, a run
//      holds the lock, the last success is fresh enough or the last failure is too recent;
//   2. open the saved key with SERVICEMINDER_KEY_SECRET;
//   3. read ServiceMinder (api.ts: the download, else the appointment list) for the window, 14 days
//      back to 180 days ahead (the download also for the days after it a moved booking is looked for
//      on: never the account's whole history);
//   4. plan the rows exactly as the office's import does (plan.ts), never guessing a new name, with
//      what Koala has stored (a booking on the window's days that ServiceMinder moved elsewhere is
//      moved there, not marked removed, and one an earlier update marked removed is booked there
//      again; the appointment list, which reads only the window's days, is asked for the days after
//      them for a booking it no longer lists, which is kept as it is when it cannot be looked for);
//   5. apply them through the import (appointments_apply_sync): appointments missing from the data
//      are marked removed only when the data is complete (for part of the download, only those with
//      the Ids its pages hold; the next update reads on from there), and an appointment Koala
//      changed after the data was asked for (by the office's import or another update, from newer
//      data) is held as it is, so data kept from an earlier run never takes anything back;
//   6. take the proposals' own lock while still holding the update's (serviceminder_proposals_claim:
//      no other update reads them meanwhile), when this update has the time for them;
//   7. record the outcome (appointment_sync_finish, which frees the update's lock): counts, the names
//      that need a choice, any row that could not be read (kept as it was: never marked removed for
//      it), and any error in plain words. Never the key; the audit log gets counts only;
//   8. then read ServiceMinder's proposals (lib/proposals/sync.ts: what each booked job was sold for)
//      and, for the same days, which proposal each booking was booked from, under their own lock,
//      within what is left of RUN_LIMIT_MS: recorded on their own, so nothing there fails the
//      appointments, changes what they did, or holds back their result.
// Nothing here throws: every failure is recorded and answered.
import type { SupabaseClient } from '@supabase/supabase-js';
import { BUSINESS_TIME_ZONE, businessDate, plural } from '@/lib/format';
import { addDays, nyStartOfDay } from '@/lib/jobs/dates';
import { buildPreview, type ImportPreview } from '@/lib/office/appointmentImport';
import { loadExisting, loadImportContext, loadRemovedByImport, type ImportContext } from '../importData';
import { diffAgainstExisting, type AppointmentImportHeader, type AppointmentImportRow, type ExistingAppointment, type ImportWindow } from '../plan';
import { headerKey, otherNameOf, parseServiceMinderExport, SOURCE, SOURCE_LABEL, type ServiceMinderParse, type StandardColumn } from '../serviceminder';
import { CLAIM, type SyncTrigger } from './claim';
import { addRecords, cleanMessage, fetchServiceMinderAppointments, fetchServiceMinderList, type IdRange, type PendingDownload, type ServiceMinderErrorKind } from './api';
import { COLUMNS_USED, columnsReliedOn, downloadDays, fieldsOf, planSync, SYNC_FILENAME, SYNC_LOOK_PAST_DAYS, syncWindow, withStoredFields, type HeldField, type NeedsChoice, type SyncPlan } from './plan';
import { openApiKey } from './sealKey';
import { WAITING_KEEPS } from './status';
import { notChecked, previewProposals, previewRoots, PROPOSALS_BUDGET_MS, runProposalsStep, type ProposalDeps, type ProposalPreview, type ProposalStepOutcome, type RootsPreview } from '@/lib/proposals/sync';

export type { SyncTrigger };

/** How long a run waits for ServiceMinder to prepare the download before using what it has. */
export const WAIT_BUDGET_MS = 45_000;
/**
 * A whole run (appointments, then proposals) stays within this, well inside the time a server
 * action or the nightly run may take (Sync now, Test connection and the pages: 120 s; the nightly
 * run: 300 s): the proposals (in a test, their previews) get what is left, at most
 * PROPOSALS_BUDGET_MS.
 */
export const RUN_LIMIT_MS = 100_000;
/** With less than this left after the appointments, the proposals wait for the next update. */
export const PROPOSALS_MIN_MS = 10_000;

export type SyncErrorKind =
  | ServiceMinderErrorKind
  | 'not_set_up'
  | 'not_connected'
  | 'key_unreadable'
  | 'columns_changed'
  | 'empty'
  | 'apply_failed'
  | 'context_failed'
  | 'download_fallback'
  | 'left_out'
  | 'columns_kept'
  | 'needs_choice'
  | 'part_checked'
  | 'incomplete'
  | 'key_changed'
  | 'error';

/** appointment_sync_finish's p_result. Counts and plain words only: never a customer's details or the key. */
export interface SyncResult {
  status: 'ok' | 'partial' | 'failed';
  via: 'download' | 'query' | null;
  complete: boolean | null;
  error_kind: SyncErrorKind | null;
  error: string | null;
  counts: { row_count: number; added: number; updated: number; unchanged: number; removed: number; held: number; cancelled: number; problems: number } | null;
  needs_choice: NeedsChoice | null;
  import_id: string | null;
  pending_download: PendingDownload | null;
  /**
   * The download's columns (columnsReliedOn), sent when no columns were expected yet (the appointment
   * list answered the test that turned updates on) and the download lacked nothing the appointments
   * it updated have: appointment_sync_finish keeps them as the ones later updates expect. Null
   * otherwise.
   */
  download_columns: string[] | null;
}

export interface ApplyAnswer {
  import_id: string;
  added: number;
  updated: number;
  unchanged: number;
  removed: number;
  /** Appointments left as they are (changed in Koala after the data was asked for). */
  held: number;
}

/** appointments_apply_sync's p_hold: what the update leaves as it is, whatever the data says. */
export interface SyncHold {
  /** When the data was asked for (the database's clock): what Koala changed after it is newer. */
  as_of: string;
  /** Fields the data does not carry (the appointment list's): a stored appointment keeps its own. */
  fields: HeldField[];
  /** Ids of rows the data has but that could not be read: kept as Koala has them, never marked removed. */
  keep: string[];
  /**
   * Complete data for part of the download only: the ServiceMinder Ids it speaks for (to_id null: no
   * end). An appointment outside them, or whose Id is not a number, is not marked removed. Both null:
   * every appointment.
   */
  from_id: number | null;
  to_id: number | null;
  /** The data cannot tell a cancelled appointment: one marked removed stays removed, whatever it says. */
  keep_removed: boolean;
}

/** What a run reads and writes in Koala's database (the server's client: supabaseSyncStore). */
export interface SyncStore {
  claim(trigger: SyncTrigger, minAge: number, retry: number, lock: number): Promise<string | null>;
  /** After the claim: last_attempt_at is when this run took the lock, by the database's clock. */
  loadState(): Promise<{ expected_columns: string[] | null; pending_download: unknown; last_attempt_at: string | null } | null>;
  /** The saved key (sealed), the ServiceMinder user, and when the key was saved (which key it is). */
  loadConnection(): Promise<{ api_key_sealed: string; sm_user_id: string; saved_at: string } | null>;
  loadContext(): Promise<{ ok: true; context: ImportContext } | { ok: false; error: string }>;
  countScheduled(window: ImportWindow): Promise<number>;
  loadExisting(externalIds: readonly string[], window: ImportWindow): Promise<{ ok: true; rows: ExistingAppointment[] } | { ok: false; error: string }>;
  /** The stored appointments on the window's days that an automatic update marked removed. */
  loadRemovedByUpdate(window: ImportWindow): Promise<{ ok: true; rows: ExistingAppointment[] } | { ok: false; error: string }>;
  apply(header: AppointmentImportHeader, rows: AppointmentImportRow[], complete: boolean, hold: SyncHold): Promise<ApplyAnswer>;
  finish(run: string, result: SyncResult): Promise<boolean>;
  /**
   * What a test saw, for the key it tested (the connection saved at savedAt): false, and nothing
   * recorded, when that key is no longer the saved one (replaced or disconnected meanwhile). Columns
   * null: the appointment list answered it, so the download's columns are not known.
   */
  recordTest(ok: boolean, columns: string[] | null, savedAt: string): Promise<boolean>;
}

export interface RunDeps {
  store: SyncStore;
  apiBase: string;
  keySecret: string | null;
  now?: () => Date;
  timeZone?: string;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  budgetMs?: number;
  pageRecords?: number;
  /** ServiceMinder's proposals, read after the appointments (none: not read). */
  proposals?: ProposalDeps;
}

export type RunOutcome = { ran: false } | { ran: true; status: SyncResult['status']; result: SyncResult; proposals?: ProposalStepOutcome | null };

const NOTHING: Omit<SyncResult, 'status'> = {
  via: null,
  complete: null,
  error_kind: null,
  error: null,
  counts: null,
  needs_choice: null,
  import_id: null,
  pending_download: null,
  download_columns: null,
};

const failed = (kind: SyncErrorKind, error: string, extra: Partial<SyncResult> = {}): SyncResult => ({ ...NOTHING, status: 'failed', error_kind: kind, error, ...extra });

/** The kept download, when it says when it was asked for (by both clocks) and which part it is; else none. */
const pendingFrom = (v: unknown): PendingDownload | null => {
  const p = v && typeof v === 'object' ? (v as Partial<PendingDownload>) : null;
  if (!p || typeof p.id !== 'string' || typeof p.queuedAt !== 'string' || typeof p.asOf !== 'string' || !Number.isFinite(Date.parse(p.asOf))) return null;
  const rowId = Number(p.rowId) || 0;
  const page = Number(p.page);
  if (rowId < 0 || !Number.isInteger(page) || page < 1 || (page === 1) !== (rowId === 0)) return null;
  return { id: p.id, rowId, page, queuedAt: p.queuedAt, asOf: p.asOf };
};

/**
 * An update whose appointments failed for one of these reads no proposals either: ServiceMinder or
 * the key cannot be had, or ServiceMinder asked Koala to slow down (the proposals would fail the same
 * way, or add to the load: no calls for nothing).
 */
const PROPOSALS_WAIT_ON: ReadonlySet<SyncErrorKind> = new Set(['bad_key', 'unavailable', 'busy', 'not_set_up', 'not_connected', 'key_unreadable', 'error']);

/** The saved key, opened; savedAt says which key it is (a test is recorded for that key only). */
type Credentials = { ok: true; apiKey: string; userId: string; savedAt: string } | { ok: false; result: SyncResult; savedAt: string | null };

async function credentials(deps: RunDeps): Promise<Credentials> {
  const c = await deps.store.loadConnection();
  const savedAt = c?.saved_at ?? null;
  if (!deps.keySecret) {
    return {
      ok: false,
      savedAt,
      result: failed('not_set_up', `Automatic updates are not set up on the server: SERVICEMINDER_KEY_SECRET is missing (or shorter than 32 characters) in Vercel's settings.`),
    };
  }
  if (!c) return { ok: false, savedAt, result: failed('not_connected', `${SOURCE_LABEL} is not connected: the owner pastes the API key on the import page.`) };
  const apiKey = openApiKey(c.api_key_sealed, deps.keySecret);
  if (apiKey === null) {
    return {
      ok: false,
      savedAt,
      result: failed('key_unreadable', `The saved ${SOURCE_LABEL} key cannot be read with the server's secret (SERVICEMINDER_KEY_SECRET changed). The owner pastes the key again.`),
    };
  }
  return { ok: true, apiKey, userId: c.sm_user_id, savedAt: c.saved_at };
}

/**
 * The business's own questions (custom_fields' labels) the stored appointments have answers to that
 * the data has no column for, by name in first-seen order. An answer kept under another name of a
 * standard column the data has ("Postal Code", now read as the ZIP) is not a lost question.
 */
function questionsNotSent(sent: Pick<ServiceMinderParse, 'columns' | 'customColumns'>, existing: readonly ExistingAppointment[]): string[] {
  const has = new Set(sent.customColumns.map(headerKey));
  const standard = new Set<string | null>(sent.columns);
  const out = new Map<string, string>();
  for (const e of existing) {
    if (e.source !== SOURCE) continue;
    for (const label of Object.keys(e.custom_fields)) if (!has.has(headerKey(label)) && !standard.has(otherNameOf(label)) && !out.has(headerKey(label))) out.set(headerKey(label), label);
  }
  return [...out.values()];
}

/** A key ServiceMinder refused is not tried again on its own (appointment_sync_claim). */
const KEY_WAITS = 'Koala does not try this key again on its own: replace it, or tap Sync now once it works again in ServiceMinder.';

/** A test whose key was replaced (or disconnected) while it ran. */
const KEY_CHANGED = `The ${SOURCE_LABEL} key was replaced (or disconnected) while this test ran, so this test does not count. Test the connection again.`;

/** "90003", "90003, 90004 and 3 more" (at most five Ids). */
const idList = (ids: readonly string[]) => (ids.length <= 5 ? ids.join(', ') : `${ids.slice(0, 5).join(', ')} and ${ids.length - 5} more`);

/** "a", "a and b", "a, b and c". */
const andList = (items: readonly string[]) => (items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);

/** "a", "a or b", "a, b or c". */
const orList = (items: readonly string[]) => (items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} or ${items.at(-1)}`);

/** The error's words without the key or the user id. */
function safeWords(e: unknown, creds: { apiKey: string; userId: string } | null): string {
  const m = e instanceof Error ? e.message : String(e);
  return (creds ? cleanMessage(m, creds) : cleanMessage(m, { apiKey: '', userId: '' })) ?? 'no detail';
}

type Planned =
  | {
      ok: true;
      plan: Extract<SyncPlan, { ok: true }>;
      existing: ExistingAppointment[];
      /**
       * Stored appointments this data never marks removed (p_hold.keep): those whose rows could not
       * be read, and the bookings the appointment list no longer has on the window's days that could
       * not be looked for on later days (unlooked).
       */
      keep: string[];
      /** Those bookings, and why they could not be looked for. */
      unlooked: { ids: string[]; why: string } | null;
    }
  | { ok: false; kind: SyncErrorKind; message: string };

/**
 * The Ids of the rows ServiceMinder sent that could not be read: an update keeps their bookings as
 * Koala has them (p_hold.keep), never marks them removed, and the test's preview does the same.
 */
const leftOutIds = (plan: Extract<SyncPlan, { ok: true }>) => [...new Set(plan.parse.leftOut.map((r) => r.externalId))];

/**
 * No row for the window, from data not known to be complete or from a part of the download that held
 * nothing at all: an update has nothing to apply and marks nothing removed (said as partial).
 */
function nothingToApply(plan: Extract<SyncPlan, { ok: true }>, got: { complete: boolean; ids: IdRange | null }): boolean {
  if (plan.rows.length > 0) return false;
  const readNothing = plan.outsideWindow + plan.parse.cancelled.length + plan.parse.leftOut.length === 0;
  return !got.complete || (got.ids !== null && readNothing);
}

/**
 * Complete data with no row for the window while Koala has bookings on its days: an update changes
 * nothing (an empty download would mark them all removed), and the test says so instead of
 * previewing them as removed.
 */
const emptyWords = (booked: number, done: 'nothing was changed' | 'an update would change nothing') =>
  `${SOURCE_LABEL} sent no appointments for these days, but Koala has ${booked} booked on them, so ${done} (an empty download would mark them all removed).`;

/** Words about the appointment list, with why it was read instead of the download (what the owner can fix). */
const withListReason = (message: string, got: { via: 'download' | 'query'; downloadProblem: { message: string } | null }) =>
  got.via === 'query' && got.downloadProblem ? `${message} Koala read the list because ${SOURCE_LABEL}'s download could not be used: ${got.downloadProblem.message}` : message;

/** What api.ts needs of the run's dependencies. */
const apiDeps = (deps: RunDeps) => ({
  baseUrl: deps.apiBase,
  fetch: deps.fetch,
  sleep: deps.sleep,
  now: deps.now ? () => deps.now!().getTime() : undefined,
  pageRecords: deps.pageRecords,
});

/**
 * The plan of what was read, with what Koala has stored: the window's booked appointments, those
 * with the data's Ids, and those an earlier update marked removed on the window's days. A booking
 * moved off the window's days is moved, not marked removed (one an earlier update marked removed is
 * booked again there). The data is read once to know its Ids, then planned with what is stored.
 *
 * The appointment list, complete for the window's days, cannot see a booking moved past them: for a
 * booking Koala has on those days that it no longer lists, the list is asked for the days after them
 * (SYNC_LOOK_PAST_DAYS). Found booked there, it is moved there; found cancelled, or on none of them
 * in a list that is complete, it is gone and may be marked removed; else it could not be told, and
 * it is kept as it is (keep), never marked removed for it.
 */
async function planRead(
  deps: RunDeps,
  creds: { apiKey: string; userId: string },
  context: ImportContext,
  got: { csv: string; via: 'download' | 'query'; complete: boolean },
  input: { window: ImportWindow; timeZone: string; expectedColumns: readonly string[] | null; deadline: number; unchecked: boolean },
): Promise<Planned> {
  const { saved, profiles, crews, crewMembers } = context;
  const { window, timeZone, expectedColumns, unchecked } = input;
  const on = { window, timeZone, expectedColumns, via: got.via, saved, profiles, crews, crewMembers, unchecked };
  const first = planSync({ ...on, csv: got.csv });
  if (!first.ok) return first;
  const [existing, removed] = await Promise.all([
    deps.store.loadExisting(
      first.rows.map((r) => r.external_id),
      window,
    ),
    deps.store.loadRemovedByUpdate(window),
  ]);
  if (!existing.ok || !removed.ok) {
    return { ok: false, kind: 'context_failed', message: `The appointments already in Koala could not be read, so nothing was changed: ${!existing.ok ? existing.error : !removed.ok ? removed.error : ''}` };
  }
  const stored = [...new Map([...existing.rows, ...removed.rows].map((e) => [e.id, e])).values()];
  const removedByUpdate = removed.rows.map((e) => e.external_id);
  let plan = planSync({ ...on, csv: got.csv, stored, removedByUpdate });
  if (!plan.ok) return plan;
  let unlooked: { ids: string[]; why: string } | null = null;

  if (got.via === 'query' && got.complete) {
    const listed = new Set([...plan.rows.map((r) => r.external_id), ...plan.parse.cancelled.map((c) => c.externalId), ...leftOutIds(plan)]);
    const onDays = (e: ExistingAppointment) => {
      const day = businessDate(e.starts_at, timeZone);
      return day !== null && day >= window.start && day <= window.end;
    };
    const missing = stored.filter((e) => e.source === SOURCE && e.status === 'scheduled' && onDays(e) && !listed.has(e.external_id)).map((e) => e.external_id);
    if (missing.length > 0) {
      const later = await fetchServiceMinderList(
        creds,
        { window: { start: addDays(window.end, 1), end: addDays(window.end, SYNC_LOOK_PAST_DAYS) }, deadline: input.deadline },
        apiDeps(deps),
        timeZone,
      );
      if (later.ok) {
        const seen = parseServiceMinderExport(later.csv, { timeZone });
        const booked = new Set(seen.rows.map((r) => r.externalId));
        const cancelled = new Set(seen.cancelled.map((r) => r.externalId));
        const unreadable = new Set(seen.leftOut.map((r) => r.externalId));
        const wanted = new Set(missing);
        const csv = addRecords(got.csv, later.csv, (id) => wanted.has(id) && booked.has(id));
        if (csv !== got.csv) {
          plan = planSync({ ...on, csv, stored, removedByUpdate });
          if (!plan.ok) return plan;
        }
        const unclear = missing.filter((id) => !booked.has(id) && !cancelled.has(id) && (unreadable.has(id) || !later.complete));
        if (unclear.length) unlooked = { ids: unclear, why: later.incomplete ?? `${SOURCE_LABEL} sent a row Koala could not read.` };
      } else {
        unlooked = { ids: missing, why: later.error.message };
      }
    }
  }
  return { ok: true, plan, existing: stored, keep: [...new Set([...leftOutIds(plan), ...(unlooked?.ids ?? [])])], unlooked };
}

/**
 * One automatic update. Answers { ran: false } when it was not due (nothing asked of ServiceMinder),
 * else what it recorded. `claim` is when it may run (CLAIM[trigger], or TURN_ON).
 */
export async function runServiceMinderSync(trigger: SyncTrigger, deps: RunDeps, claim: readonly [number, number, number] = CLAIM[trigger]): Promise<RunOutcome> {
  const [minAge, retry, lock] = claim;
  const clock = () => (deps.now ?? (() => new Date()))().getTime();
  const startedAt = clock();
  let run: string | null;
  try {
    run = await deps.store.claim(trigger, minAge, retry, lock);
  } catch {
    return { ran: false };
  }
  if (!run) return { ran: false };
  let creds: { apiKey: string; userId: string } | null = null;
  // What the proposals need of the update: the key (and which one) and when the lock was taken.
  const seen: { c: { apiKey: string; userId: string; savedAt: string } | null; asOf: string | null } = { c: null, asOf: null };
  let result: SyncResult;
  try {
    result = await update(
      deps,
      (c) => {
        creds = c;
        seen.c = c;
      },
      (asOf) => (seen.asOf = asOf),
    );
  } catch (e) {
    result = failed('error', `The update stopped: ${safeWords(e, creds)}.`);
  }
  // The proposals come after the appointments, under a lock of their own taken now, while this run
  // still holds its own: the appointments' result is recorded first, whatever the proposals take.
  let proposals: ProposalStepOutcome | null = null;
  let proposalsBudget = 0;
  const c = seen.c;
  if (deps.proposals && c && seen.asOf && !(result.status === 'failed' && result.error_kind && PROPOSALS_WAIT_ON.has(result.error_kind))) {
    proposalsBudget = Math.min(deps.proposals.budgetMs ?? PROPOSALS_BUDGET_MS, RUN_LIMIT_MS - (clock() - startedAt));
    if (proposalsBudget < PROPOSALS_MIN_MS) proposals = { ran: false, why: 'no_time' };
    else {
      const claimed = await deps.proposals.store.claim(run, lock).catch((e: unknown) => {
        console.error(`[proposals sync] the proposals' lock could not be taken: ${safeWords(e, c)}`);
        return false;
      });
      if (!claimed) proposals = { ran: false, why: 'busy' };
    }
  }
  try {
    if (!(await deps.store.finish(run, result))) console.error('[appointments sync] the result could not be recorded: the run no longer held the lock');
  } catch (e) {
    // Seen in the server's log; the lock frees itself after its time and the next run records its own outcome.
    console.error(`[appointments sync] the result could not be recorded: ${safeWords(e, creds)}`);
  }
  if (deps.proposals && c && seen.asOf && proposalsBudget >= PROPOSALS_MIN_MS && proposals === null) {
    try {
      proposals = await runProposalsStep({
        run,
        trigger,
        apiKey: c.apiKey,
        keySavedAt: c.savedAt,
        asOf: seen.asOf,
        now: (deps.now ?? (() => new Date()))(),
        timeZone: deps.timeZone,
        api: { baseUrl: deps.apiBase, fetch: deps.fetch, sleep: deps.sleep, now: deps.now ? () => deps.now!().getTime() : undefined },
        deps: deps.proposals,
        budgetMs: proposalsBudget,
        // Where each booking came from is read for the days the appointments were.
        window: syncWindow((deps.now ?? (() => new Date()))(), deps.timeZone ?? BUSINESS_TIME_ZONE),
      });
    } catch (e) {
      console.error(`[proposals sync] stopped: ${safeWords(e, c)}`);
      // Never left held: the next update reads them.
      await deps.proposals.store.release(run).catch(() => false);
    }
  }
  return { ran: true, status: result.status, result, ...(deps.proposals ? { proposals } : {}) };
}

async function update(
  deps: RunDeps,
  seen: (c: { apiKey: string; userId: string; savedAt: string }) => void,
  started: (asOf: string) => void = () => {},
): Promise<SyncResult> {
  const now = (deps.now ?? (() => new Date()))();
  const tz = deps.timeZone ?? BUSINESS_TIME_ZONE;
  const c = await credentials(deps);
  if (!c.ok) return c.result;
  seen(c);
  const state = await deps.store.loadState();
  const window = syncWindow(now, tz);
  // When this run took the lock, by the database's clock (the same clock as appointments.updated_at):
  // nothing asked for here is older.
  const startedAt = state?.last_attempt_at && Number.isFinite(Date.parse(state.last_attempt_at)) ? new Date(state.last_attempt_at).toISOString() : now.toISOString();
  started(startedAt);
  const deadline = now.getTime() + (deps.budgetMs ?? WAIT_BUDGET_MS);
  const got = await fetchServiceMinderAppointments(
    { apiKey: c.apiKey, userId: c.userId },
    { window, days: downloadDays(window), deadline, pending: pendingFrom(state?.pending_download), asOf: startedAt },
    apiDeps(deps),
    tz,
  );
  if (!got.ok) return failed(got.error.kind, got.error.kind === 'bad_key' ? `${got.error.message} ${KEY_WAITS}` : got.error.message, { pending_download: got.pending });

  const ctx = await deps.store.loadContext();
  if (!ctx.ok) return failed('context_failed', `The team and the saved choices could not be read, so nothing was updated: ${ctx.error}`, { via: got.via, pending_download: got.pending });
  // Complete for every appointment, or only for part of the download (its Ids).
  const whole = got.complete && got.ids === null;
  const base = { via: got.via, complete: whole, pending_download: got.pending };
  // No columns expected yet (the appointment list answered the test that turned updates on): this
  // download is checked as a test would be. Without a column Koala uses, or one of the business's own
  // questions, that the appointments it updates have values for, it would clear them: each keeps what
  // it has (held, as the list's are; the plan keeps the kind with the people: plan.ts columnsKept),
  // the run says so and learns nothing until a test reads the download. Else its columns become the
  // ones later updates expect (download_columns).
  const unchecked = got.via === 'download' && (state?.expected_columns ?? null) === null;
  const planned = await planRead(deps, c, ctx.context, got, { window, timeZone: tz, expectedColumns: state?.expected_columns ?? null, deadline, unchecked });
  if (!planned.ok) return failed(planned.kind, withListReason(planned.message, got), base);
  const plan = planned.plan;
  const updates = new Set(plan.rows.map((r) => r.external_id));
  const updated = planned.existing.filter((e) => updates.has(e.external_id));
  const columnsKept = plan.columnsKept;
  const questionsKept = unchecked ? questionsNotSent(plan.parse, updated) : [];
  const kept = [...columnsKept, ...questionsKept];
  const held: HeldField[] = [...new Set<HeldField>([...plan.notCarried.fields, ...fieldsOf(columnsKept), ...(questionsKept.length ? (['custom_fields'] as const) : [])])];
  const learned = unchecked && !kept.length ? { download_columns: columnsReliedOn(plan.parse) } : {};

  // The list carries none of the business's own questions, and maybe not every column: what it does
  // not carry, each appointment already in Koala keeps.
  const lacks = [...plan.notCarried.columns, ...(got.via === 'query' ? ["the business's own questions"] : [])];
  // Without everyone on an appointment, who is on it is kept whole (plan.ts PEOPLE).
  const peopleKept = held.includes('agent_name')
    ? ' Without everyone on an appointment, each keeps its people, team member and crew together, as Koala has them.'
    : '';
  // Without the status column the update was turned on with, a cancelled appointment cannot be told.
  const removedKept = plan.keepRemoved
    ? ` Without the status column the update was turned on with, the list cannot tell a cancelled appointment, so one marked removed stays removed.`
    : '';
  const fallback = got.downloadProblem
    ? `${SOURCE_LABEL}'s download could not be used, so Koala read its appointment list instead: ${got.downloadProblem.message} The list does not carry ${orList(lacks)}, so every appointment already in Koala keeps what it had for ${lacks.length === 1 ? 'it' : 'them'}.${peopleKept}${removedKept}`
    : null;
  // Rows ServiceMinder sent that could not be read: what Koala has for them is kept (never marked
  // removed for want of a row), and the owner and the office are told which (Ids only: no customer).
  const leftOut = leftOutIds(plan);
  const one = leftOut.length === 1;
  const leftOutWords = leftOut.length
    ? `${plural(leftOut.length, 'appointment')} ${SOURCE_LABEL} sent could not be read (${idList(leftOut)}), so ${one ? 'it was' : 'they were'} left out and kept as ${one ? 'it was' : 'they were'} in Koala, not marked removed. Check ${one ? 'it' : 'them'} in ${SOURCE_LABEL}.`
    : null;
  // Bookings the list no longer has on these days that could not be looked for on later days: kept.
  const unlooked = planned.unlooked;
  const lone = unlooked?.ids.length === 1;
  const unlookedWords = unlooked
    ? `${plural(unlooked.ids.length, 'booked appointment')} the appointment list no longer has on these days (${idList(unlooked.ids)}) could not be looked for on later days, so ${lone ? 'it was' : 'they were'} kept as ${lone ? 'it was' : 'they were'} in Koala, not marked removed. ${unlooked.why}`
    : null;
  const them = kept.length === 1 ? 'it' : 'them';
  const keptWords = kept.length
    ? `${SOURCE_LABEL}'s download has no ${andList(kept)} column${kept.length === 1 ? '' : 's'}, which appointments in Koala have ${columnsKept.length ? 'values for' : 'answers to'}. The connection was tested with the appointment list, so the download's columns were not known: nothing was cleared, and each appointment keeps what it has for ${them}.${peopleKept} Test the connection again: a test that reads the download says what an update would clear, and if its preview is right, Turn on again with this test makes its columns the ones updates expect.`
    : null;
  // Names that wait for a choice are a warning, not ok: said in words (the names are in needs_choice).
  const waiting = plan.needsChoice.services.length + plan.needsChoice.people.length;
  const waitingWords = waiting
    ? `${plural(waiting, 'name')} in ${SOURCE_LABEL} ${waiting === 1 ? 'waits' : 'wait'} for a choice: appointments new to Koala with ${waiting === 1 ? 'it' : 'them'} are listed as Other or with nobody assigned, and ${WAITING_KEEPS}, until someone chooses.`
    : null;
  const notes = (extra: string | null) => [extra, leftOutWords, fallback, unlookedWords, keptWords].filter(Boolean).join(' ') || null;
  // Complete data that kept columns the download lacks: not ok, until a test reads the download.
  const okStatus: SyncResult['status'] = kept.length ? 'partial' : 'ok';
  // The list read because ServiceMinder does not know the saved user id: what the owner fixes first
  // (every new booking comes without what only the download carries until then).
  const userRefused = got.downloadProblem?.kind === 'bad_user';
  const okKind: SyncErrorKind | null = kept.length
    ? 'columns_kept'
    : userRefused
      ? 'bad_user'
      : leftOut.length
        ? 'left_out'
        : fallback
          ? 'download_fallback'
          : waiting
            ? 'needs_choice'
            : null;
  const okWords = () => notes(null) ?? waitingWords;
  const counts = (a: Omit<ApplyAnswer, 'import_id'>) => ({
    row_count: plan.rows.length,
    ...a,
    cancelled: plan.parse.cancelled.length,
    problems: plan.header.problems.length,
  });

  const partialWords = () => notes(`${got.incomplete ?? `${SOURCE_LABEL}'s data was not complete.`} New and changed appointments were brought in; none was marked removed.`);
  // Part of the download (its pages in Id order): the appointments with those Ids are all checked.
  const partWords = (ids: IdRange) =>
    notes(
      `${got.incomplete ?? ''} Every appointment numbered ${ids.to === null ? `${ids.from} or higher` : ids.from === 0 ? `up to ${ids.to}` : `${ids.from} to ${ids.to}`} was checked: new and changed ones came in, and any no longer in ${SOURCE_LABEL} was marked removed. The others come with ${ids.to === null ? 'the next update, which reads the download from the start' : 'the next update'}.`.trim(),
    );
  // Not complete, or a part of the download with nothing in it at all: nothing to apply.
  if (nothingToApply(plan, got)) {
    const zero = counts({ added: 0, updated: 0, unchanged: 0, removed: 0, held: 0 });
    return { ...NOTHING, ...base, ...learned, status: 'partial', error_kind: 'incomplete', error: partialWords(), counts: zero, needs_choice: plan.needsChoice };
  }
  if (plan.rows.length === 0 && whole) {
    const zero = counts({ added: 0, updated: 0, unchanged: 0, removed: 0, held: 0 });
    const booked = await deps.store.countScheduled(window);
    if (booked > 0) return failed('empty', emptyWords(booked, 'nothing was changed'), base);
    return { ...NOTHING, ...base, ...learned, status: okStatus, error_kind: okKind, error: okWords(), counts: zero, needs_choice: plan.needsChoice };
  }

  let applied: ApplyAnswer;
  try {
    applied = await deps.store.apply(plan.header, plan.rows, got.complete, {
      as_of: got.asOf,
      fields: held,
      keep: planned.keep,
      from_id: got.complete && got.ids ? got.ids.from : null,
      to_id: got.complete && got.ids ? got.ids.to : null,
      keep_removed: plan.keepRemoved,
    });
  } catch (e) {
    return failed('apply_failed', `Koala could not save the update: ${safeWords(e, c)}. Nothing was changed.`, base);
  }
  const { import_id, ...n } = applied;
  if (whole) {
    return { ...NOTHING, ...base, ...learned, status: okStatus, error_kind: okKind, error: okWords(), counts: counts(n), needs_choice: plan.needsChoice, import_id };
  }
  if (got.complete && got.ids) {
    return { ...NOTHING, ...base, ...learned, status: 'partial', error_kind: 'part_checked', error: partWords(got.ids), counts: counts(n), needs_choice: plan.needsChoice, import_id };
  }
  return {
    ...NOTHING,
    ...base,
    ...learned,
    status: 'partial',
    error_kind: 'incomplete',
    error: partialWords(),
    counts: counts(n),
    needs_choice: plan.needsChoice,
    import_id,
  };
}

// ---------------------------------------------------------------------------------------------
// Test connection
// ---------------------------------------------------------------------------------------------

export type TestOutcome =
  | {
      ok: true;
      window: ImportWindow;
      preview: ImportPreview;
      via: 'download' | 'query';
      complete: boolean;
      /** Complete for part of the download only (its pages' Ids): only those would be checked. */
      part: boolean;
      incomplete: string | null;
      /** Why the list was read instead of the download. */
      downloadProblem: string | null;
      /** What kind of problem that was (bad_user: ServiceMinder does not know the saved user id). */
      downloadProblemKind?: ServiceMinderErrorKind | null;
      /** Columns the office's CSV has (and Koala uses) that ServiceMinder's API did not send. */
      missingColumns: StandardColumn[];
      /**
       * The business's own questions the appointments here have answers to that ServiceMinder did not
       * send (an update from the download would clear those answers; one from the list keeps them).
       */
      missingQuestions: string[];
      needsChoice: NeedsChoice;
      /** ServiceMinder sent no appointment for these days while Koala has some booked: an update would change nothing (why, in words). */
      empty: string | null;
      /** ServiceMinder's proposals the first update would bring (null or absent: not checked). */
      proposals?: ProposalPreview | null;
      /** How many install bookings in the window name the ServiceMinder proposal they were booked from (null or absent: not checked). */
      proposalLinks?: RootsPreview | null;
    }
  | { ok: false; kind: SyncErrorKind; error: string };

/**
 * Test connection's previews of the proposals, after the test is recorded: whether the installs
 * name their proposal (RootProposalId: confirmed on the owner's first test), then the proposals the
 * first update would bring (their lists only, no details). Nothing saved. One budget for both, as an
 * update gives the proposals: what is left of RUN_LIMIT_MS since the test began, at most
 * PROPOSALS_BUDGET_MS (the page allows 120 s). With less than PROPOSALS_MIN_MS left, neither is
 * checked, and each says so. Never throws.
 */
async function testPreviews(
  deps: RunDeps,
  t: { apiKey: string; now: Date; timeZone: string; window: ImportWindow; installs: ReadonlySet<string> },
): Promise<{ proposals: ProposalPreview | null; proposalLinks: RootsPreview | null }> {
  if (!deps.proposals) return { proposals: null, proposalLinks: null };
  const clock = () => (deps.now ?? (() => new Date()))().getTime();
  const left = Math.min(deps.proposals.budgetMs ?? PROPOSALS_BUDGET_MS, RUN_LIMIT_MS - (clock() - t.now.getTime()));
  if (left < PROPOSALS_MIN_MS) return { proposals: notChecked(), proposalLinks: notChecked() };
  const deadline = clock() + left;
  const api = { baseUrl: deps.apiBase, fetch: deps.fetch, now: deps.now ? () => deps.now!().getTime() : undefined };
  const common = { apiKey: t.apiKey, now: t.now, timeZone: t.timeZone, api, deps: deps.proposals, deadline };
  const proposalLinks = await previewRoots({ ...common, window: t.window, installs: t.installs }).catch(() => notChecked());
  const proposals = await previewProposals(common).catch(() => notChecked());
  return { proposals, proposalLinks };
}

/**
 * The days an update covers (14 days back to 180 ahead) from ServiceMinder through the import's
 * preview: what the first update would add, change and mark removed, the problems and the names
 * that need a choice. Writes no appointment; records only whether it worked and the columns it saw
 * (automatic updates turn on after a test), for the key it tested.
 */
export async function testServiceMinderConnection(deps: RunDeps): Promise<TestOutcome> {
  const now = (deps.now ?? (() => new Date()))();
  const tz = deps.timeZone ?? BUSINESS_TIME_ZONE;
  // Which key this test is of (the connection's saved_at): its result is recorded for that key only.
  let savedAt: string | null = null;
  const fail = async (kind: SyncErrorKind, error: string): Promise<TestOutcome> => {
    const recorded = savedAt === null ? true : await deps.store.recordTest(false, [], savedAt).catch(() => true);
    return recorded ? { ok: false, kind, error } : { ok: false, kind: 'key_changed', error: KEY_CHANGED };
  };
  let creds: { apiKey: string; userId: string } | null = null;
  try {
    const c = await credentials(deps);
    savedAt = c.savedAt;
    if (!c.ok) return fail(c.result.error_kind ?? 'error', c.result.error ?? 'The connection could not be tested.');
    creds = c;
    // The update's own days: what the preview says would be marked removed is what the update marks.
    const window = syncWindow(now, tz);
    const deadline = now.getTime() + (deps.budgetMs ?? WAIT_BUDGET_MS);
    const got = await fetchServiceMinderAppointments({ apiKey: c.apiKey, userId: c.userId }, { window, days: downloadDays(window), deadline, pending: null, asOf: now.toISOString() }, apiDeps(deps), tz);
    if (!got.ok) return fail(got.error.kind, got.error.message);
    const ctx = await deps.store.loadContext();
    if (!ctx.ok) return fail('context_failed', `The team and the saved choices could not be read: ${ctx.error}`);
    const { profiles } = ctx.context;
    const planned = await planRead(deps, c, ctx.context, got, { window, timeZone: tz, expectedColumns: null, deadline, unchecked: false });
    if (!planned.ok) return fail(planned.kind, withListReason(planned.message, got));
    const { plan, existing } = planned;
    // What the first update would do with this data, by the update's own rules (runServiceMinderSync).
    let diff = null;
    let empty: string | null = null;
    if (plan.rows.length > 0 || got.complete) {
      // As an update would apply it: what the data does not carry is kept as stored.
      diff = diffAgainstExisting(withStoredFields(plan.rows, existing, plan.notCarried.fields), existing, window, { timeZone: tz });
      // A booking whose row could not be read, or that the list no longer has on these days and could
      // not be looked for on later days, is kept (p_hold.keep); data not known to be complete marks
      // nothing removed; part of the download, only what has its Ids.
      const keep = new Set(planned.keep);
      const inPart = (e: ExistingAppointment) =>
        !got.ids || (/^\d{1,15}$/.test(e.external_id) && Number(e.external_id) >= got.ids.from && (got.ids.to === null || Number(e.external_id) <= got.ids.to));
      let removedRows = got.complete && !nothingToApply(plan, got) ? diff.removedRows.filter((e) => !keep.has(e.external_id) && inPart(e)) : [];
      // No row for the window while Koala has bookings on its days: an update changes nothing.
      if (plan.rows.length === 0 && got.complete && got.ids === null) {
        const booked = await deps.store.countScheduled(window);
        if (booked > 0) {
          empty = emptyWords(booked, 'an update would change nothing');
          removedRows = [];
        }
      }
      diff = { ...diff, removed: removedRows.length, removedRows };
    }
    const preview = buildPreview({
      filename: got.via === 'download' ? `${SOURCE_LABEL}'s download` : `${SOURCE_LABEL}'s appointment list`,
      parse: plan.parse,
      plan: plan.plan,
      diff,
      window,
      windowFrom: 'chosen',
      profiles,
      choices: {},
      dayOf: (iso) => businessDate(iso, tz) ?? iso.slice(0, 10),
    });
    // What an update relies on: the standard columns, the status column and the business's own
    // questions. Only the download's: when the appointment list answered, the download's columns are
    // not known (none recorded), and the first update that reads the download checks them.
    const columns = got.via === 'download' ? columnsReliedOn(plan.parse) : null;
    // Recorded now, before the proposals' previews: they only inform, so whatever they take (a slow
    // ServiceMinder) never holds back the result automatic updates turn on with.
    if (!(await deps.store.recordTest(true, columns, c.savedAt))) return { ok: false, kind: 'key_changed', error: KEY_CHANGED };
    const { proposals, proposalLinks } = await testPreviews(deps, {
      apiKey: c.apiKey,
      now,
      timeZone: tz,
      window,
      installs: new Set(plan.rows.filter((r) => r.kind === 'install').map((r) => r.external_id)),
    });
    return {
      ok: true,
      window,
      preview,
      via: got.via,
      // Complete for every appointment (not only part of the download).
      complete: got.complete && got.ids === null,
      part: got.complete && got.ids !== null,
      incomplete: got.incomplete,
      downloadProblem: got.downloadProblem?.message ?? null,
      downloadProblemKind: got.downloadProblem?.kind ?? null,
      missingColumns: COLUMNS_USED.filter((col) => !plan.parse.columns.includes(col)),
      missingQuestions: questionsNotSent(plan.parse, existing),
      needsChoice: plan.needsChoice,
      empty,
      proposals,
      proposalLinks,
    };
  } catch (e) {
    return fail('error', `The test stopped: ${safeWords(e, creds)}.`);
  }
}

// ---------------------------------------------------------------------------------------------
// The store, on Koala's database (the server's client: service role)
// ---------------------------------------------------------------------------------------------

/** Rows sent to the database in one call at most (the import takes at most this many). */
const MAX_ROWS = 5000;

export function supabaseSyncStore(db: SupabaseClient): SyncStore {
  const must = <T>(r: { data: T; error: { message: string } | null }): T => {
    if (r.error) throw new Error(r.error.message);
    return r.data;
  };
  return {
    claim: async (trigger, minAge, retry, lock) =>
      (must(await db.rpc('appointment_sync_claim', { p_trigger: trigger, p_min_age_seconds: minAge, p_retry_seconds: retry, p_lock_seconds: lock })) as string | null) ?? null,
    loadState: async () =>
      must(await db.from('appointment_sync_state').select('expected_columns, pending_download, last_attempt_at').eq('source', SOURCE).maybeSingle()) as {
        expected_columns: string[] | null;
        pending_download: unknown;
        last_attempt_at: string | null;
      } | null,
    loadConnection: async () =>
      must(await db.from('serviceminder_connection').select('api_key_sealed, sm_user_id, saved_at').maybeSingle()) as { api_key_sealed: string; sm_user_id: string; saved_at: string } | null,
    loadContext: () => loadImportContext(db),
    countScheduled: async (w) => {
      const r = await db
        .from('appointments')
        .select('id', { count: 'exact', head: true })
        .eq('source', SOURCE)
        .eq('status', 'scheduled')
        .gte('starts_at', nyStartOfDay(w.start).toISOString())
        .lt('starts_at', nyStartOfDay(addDays(w.end, 1)).toISOString());
      if (r.error) throw new Error(r.error.message);
      return r.count ?? 0;
    },
    loadExisting: (ids, w) => loadExisting(db, ids, w),
    loadRemovedByUpdate: (w) => loadRemovedByImport(db, w, SYNC_FILENAME),
    apply: async (header, rows, complete, hold) => {
      if (rows.length > MAX_ROWS) throw new Error(`${rows.length} appointments in the window; one update takes at most ${MAX_ROWS}`);
      const data = must(await db.rpc('appointments_apply_sync', { p_import: header, p_rows: rows, p_complete: complete, p_hold: hold })) as Record<string, unknown>;
      const num = (k: string) => Number(data?.[k] ?? 0) || 0;
      return { import_id: String(data?.import_id ?? ''), added: num('added'), updated: num('updated'), unchanged: num('unchanged'), removed: num('removed'), held: num('held') };
    },
    finish: async (run, result) => must(await db.rpc('appointment_sync_finish', { p_run: run, p_result: result })) === true,
    recordTest: async (ok, columns, savedAt) => must(await db.rpc('appointment_sync_record_test', { p_result: { ok, columns }, p_saved_at: savedAt })) === true,
  };
}

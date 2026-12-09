import 'server-only';
// The proposals part of an automatic update from ServiceMinder (docs/serviceminder-sync.md
// "Proposals"). It runs in the same update as the appointments, after them: while the update still
// holds its lock (appointment_sync_claim), lib/appointments/sync/run.ts takes the proposals' own lock
// (serviceminder_proposals_claim), records the appointments, and then calls this. So nothing it does
// can fail the appointments, change what they did, or hold back their result. It keeps to its own
// share of time (PROPOSALS_BUDGET_MS, less when the appointments took long): no request starts after
// it, and none may run past it.
//
//  1. Which read: a full one (every open proposal, every one changed in the last 180 days and every
//     one accepted in them) when Koala has none yet, the last full one is over a day old, or the key
//     changed; else only what changed since the last complete read started (UpdatedFrom, less an
//     overlap: ServiceMinder's clock and time zone are not documented). A full read asks for what
//     changed since then too, so a change only to a proposal's lines (a price, a description) is
//     never missed. Pages of 500, one after another (ServiceMinder's API guidelines).
//  2. The lines: when the list does not carry them, each proposal's details, for a proposal new to
//     Koala, changed (its head is not what Koala has; or ServiceMinder lists it as changed since the
//     last complete read began, so a change to its lines alone is read right away; or the list of
//     changes, with its overlap, still carries it and Koala read its lines more than
//     CHANGES_OVERLAP_MS ago: never the same proposal again and again), or whose lines Koala does not
//     have, listed this time or not (one left by an earlier
//     update is asked for by the next ones until its lines are read, a read of changes too). A
//     proposal whose lines are not read this time keeps the lines and the total Koala has while its
//     head is the same; if that was a read of its lines due because of a change, the next read of
//     changes starts where this one did, so it lists it again. At most MAX_DETAILS requests a run,
//     refused or not, one after another, DETAILS_SPACING_MS apart, within the run's budget: those
//     ServiceMinder lists this time first, then the accepted proposals of the customers with a booked
//     job, then the open ones, newest first; one whose details ServiceMinder refused before goes last.
//     The rest come with the next update, and until then the read says so (partial). The details add
//     the lines: a field they leave out or send empty (the Contact) keeps what the list said (or, for
//     one not listed this time, what Koala has), and the proposal's head (what tells a change) is the
//     list's (or Koala's).
//     Details ServiceMinder will not send for one proposal (refused, an error or an unreadable
//     answer for that proposal alone, or too slow) are remembered (serviceminder_proposals_apply,
//     details_refused): that one is asked for again at most once a day (REFUSED_WAIT_MS), after every
//     other proposal, said once, and not counted as left meanwhile; the next one is asked for. Only
//     ServiceMinder as a whole stops the asking: busy (HTTP 429, or words that ask Koala to slow
//     down), the key refused, not reached, out of time, or two proposals failing in a row (it may be
//     down: both wait a day). A complete full read that no longer lists a proposal it would have
//     (open, accepted in its window, or one whose details were refused): ServiceMinder no longer has
//     it (gone, said once); it is not asked for again unless ServiceMinder lists it again.
//  0. Where each booking came from, first, whatever the proposal lists do: ServiceMinder's
//     appointment list for the update's days (appointments/query, pages of 500 while a page is full)
//     names, for each appointment, the customer proposal it was booked from (RootProposalId). Kept
//     with serviceminder_roots_apply: a job's proposals are the roots of the bookings it holds (a view
//     in the database; Koala never guesses). Within the same budget. When ServiceMinder asks Koala to
//     slow down for it (or refuses the key), nothing more is asked this update. Its failure fails
//     nothing else: the jobs keep the roots read before, and the read says the links were not read
//     (serviceminder_proposals_finish counts it: a job says a link is being read only while that read
//     works). A root Koala does not have yet (older than the window, or not listed) is read with its
//     details, first in the queue, within the same limit; one ServiceMinder refuses waits a day. When
//     ServiceMinder refuses its proposal lists (not when it is down or busy), the details are still
//     asked for: a root it will not send either is said once and holds nothing back, never "being
//     read" for good; the read is recorded as failed.
//  4. Saved through serviceminder_proposals_apply (the server, for the update holding the lock);
//     then serviceminder_proposals_finish records what happened in plain words (counts only in the
//     audit log).
// After a failure, an update that starts on its own skips the proposals for a while (5 minutes,
// doubled after each failure in a row, at most 4 hours), but still reads where each booking came from
// (recorded on its own: the proposals' status stays), unless ServiceMinder asked Koala to slow down or
// refused the key; Sync now always tries. Nothing here throws.
import type { SupabaseClient } from '@supabase/supabase-js';
import { BUSINESS_TIME_ZONE, businessDate } from '@/lib/format';
import { addDays } from '@/lib/jobs/dates';
import type { SyncTrigger } from '@/lib/appointments/sync/claim';
import { syncWindow } from '@/lib/appointments/sync/plan';
import { isObj, pick, proposalDetails, queryAppointmentRoots, queryProposals, type Obj, type ProposalApiDeps, type ProposalQuery } from './api';
import { linesOf, normalizeProposal, withLines, type NormalizedProposal } from './normalize';

/** Proposals changed or accepted within this many days are read, and every open one. */
export const PROPOSALS_WINDOW_DAYS = 180;
/** A full read at least this often. */
export const FULL_EVERY_MS = 24 * 60 * 60_000;
/** A read of changes asks from this long before the last complete read started. */
export const CHANGES_OVERLAP_MS = 6 * 60 * 60_000;
/** The proposals' share of an update, at most (lib/appointments/sync/run.ts gives less when the appointments took long). */
export const PROPOSALS_BUDGET_MS = 40_000;
/** At most this many proposals' details a run. */
export const MAX_DETAILS = 100;
/** Between two details. */
export const DETAILS_SPACING_MS = 100;
/** Proposals sent to the database in one call at most. */
const APPLY_CHUNK = 200;
/** The proposals Koala has without their lines, read a run at most (more than MAX_DETAILS: the queue's order picks). */
export const UNREAD_LOAD = 500;
/** A proposal whose details ServiceMinder refused is asked for again after this long (at most once a day). */
export const REFUSED_WAIT_MS = 24 * 60 * 60_000;
/** Proposals in a row whose details failed (not refused) before the update stops asking: ServiceMinder may be down. */
export const FAILED_IN_A_ROW = 2;

export interface ProposalSyncState {
  changes_from: string | null;
  full_at: string | null;
  key_saved_at: string | null;
  last_status: 'ok' | 'partial' | 'failed' | null;
  last_finished_at: string | null;
  failures: number;
  /** What the last failure was (busy, bad_key, ...): after busy or a refused key, a backoff asks for nothing. */
  last_error_kind?: string | null;
}

export interface StoredProposal {
  id: number;
  head_hash: string;
  lines_read: boolean;
  is_open: boolean;
  /** When ServiceMinder last refused its details (null: never, or its lines were read since). */
  details_refused_at: string | null;
  /** When its lines were last read (null: never). */
  details_at: string | null;
}

/** The proposals Koala has without their lines and not gone (serviceminder_proposals: lines_read false, gone_at null). */
export interface UnreadProposals {
  /** Those to ask for now (none refused since refusedBefore): never refused first, then newest accepted first; at most the limit. */
  items: NormalizedProposal[];
  /** How many there are to ask for now, in all. */
  count: number;
  /** Of the items, those whose details ServiceMinder refused before (asked for after every other one). */
  refused: number[];
  /** Those waiting a day after ServiceMinder refused their details (at most the limit), and how many in all. */
  waiting: number[];
  waitingCount: number;
}

/** serviceminder_proposals_apply's p_meta. */
export interface ApplyMeta {
  /** A complete read of every open proposal: any other stored as open is not open any more. */
  open_ids?: number[];
  /** False: another part follows (the last one counts the jobs with a proposal, and those that ask the office). */
  last: boolean;
  /** The proposals whose details ServiceMinder refused this time. */
  details_refused?: number[];
  /** This update read every list whole (a full read) and started then: one it did not list and would have is gone. */
  full_read_since?: string;
  /** With full_read_since: the first day that full read asked for (changed or accepted on or after it). */
  window_from?: string;
}

export interface ApplyCounts {
  listed: number;
  added: number;
  changed: number;
  unchanged: number;
  linked: number;
  possible: number;
}

export interface ApplyResult extends ApplyCounts {
  /** Proposals found gone (ServiceMinder no longer has them), and which. */
  gone: number;
  gone_ids: number[];
}

/** serviceminder_roots_apply's answer: what the appointment list sent, what Koala has of it, what names a proposal, what changed. */
export interface RootsApplied {
  listed: number;
  known: number;
  named: number;
  changed: number;
}

/** The root proposals of live jobs' bookings Koala does not have yet (serviceminder_roots_to_read). */
export interface MissingRoots {
  /** Those to ask for now (none refused since refusedBefore): never refused first; at most the limit. */
  items: number[];
  /** Of the items, those whose details ServiceMinder refused before (asked for after every other one). */
  refused: number[];
  /** How many there are to ask for now, in all. */
  count: number;
  /** How many wait a day after ServiceMinder refused their details. */
  waiting: number;
}

export interface ProposalCounts extends ApplyCounts {
  /** Proposals whose details (lines) were read. */
  details: number;
  /** Proposals whose lines come with the next update. */
  details_left: number;
  /** Proposals whose details ServiceMinder refused this time (asked for again in a day). */
  details_refused: number;
  /** Proposals waiting a day after ServiceMinder refused their details. */
  details_waiting: number;
  /** Proposals found gone this time: ServiceMinder no longer has them; their lines cannot be read. */
  gone: number;
  /** Where each booking came from: read this time (the whole list), the appointments it sent, how many named a proposal. */
  roots_read: boolean;
  roots_listed: number;
  roots_named: number;
  /** Proposals bookings were booked from that Koala does not have yet and did not read this time. */
  roots_left: number;
}

/** serviceminder_proposals_finish's p_result. Counts and plain words only. */
export interface ProposalRunResult {
  status: 'ok' | 'partial' | 'failed';
  /** roots: only where each booking came from was read (the proposals wait after failures): the proposals' own status stays. */
  mode: 'full' | 'changes' | 'roots';
  /** Every list was read whole: the next read of changes starts from this one. */
  complete: boolean;
  /** A complete full read. */
  full: boolean;
  /** When this read started (the database's clock). */
  changes_from: string | null;
  /** The key it was made with. */
  key_saved_at: string | null;
  counts: ProposalCounts | null;
  error_kind: string | null;
  error: string | null;
}

export interface ProposalStore {
  /**
   * Takes the proposals' own lock for the update (serviceminder_proposals_claim), while the update
   * still holds the appointments' lock: false when another update is still reading the proposals.
   */
  claim(run: string, lockSeconds: number): Promise<boolean>;
  /** Lets the proposals' lock go without recording a read (serviceminder_proposals_release). */
  release(run: string): Promise<boolean>;
  loadState(): Promise<ProposalSyncState | null>;
  loadStored(ids: readonly number[]): Promise<Map<number, StoredProposal>>;
  /** The ServiceMinder contacts with a booked job: their proposals' lines are read first. */
  loadJobContacts(): Promise<Set<string>>;
  /**
   * The proposals Koala has without their lines (new, changed, or their details refused), not gone,
   * each as Koala keeps it (its head; no lines): those to ask for now (none refused since
   * refusedBefore), at most `limit`, and those waiting after a refusal.
   */
  loadUnread(limit: number, refusedBefore: string): Promise<UnreadProposals>;
  /** Keeps where each booking came from (serviceminder_roots_apply), for the update holding the lock. */
  applyRoots(run: string, roots: ReadonlyArray<{ appointment_id: string; root_proposal_id: number | null }>): Promise<RootsApplied>;
  /** The root proposals of live jobs' bookings Koala does not have yet: those to ask for now (none refused since refusedBefore), at most `limit`. */
  loadMissingRoots(limit: number, refusedBefore: string): Promise<MissingRoots>;
  apply(run: string, proposals: readonly NormalizedProposal[], meta: ApplyMeta): Promise<ApplyResult>;
  finish(run: string, result: ProposalRunResult): Promise<boolean>;
}

export interface ProposalDeps {
  store: ProposalStore;
  budgetMs?: number;
  maxDetails?: number;
  spacingMs?: number;
}

export interface ProposalStepInput {
  run: string;
  trigger: SyncTrigger;
  apiKey: string;
  /** The saved key's saved_at (which key this is). */
  keySavedAt: string;
  /** When the update took the lock, by the database's clock. */
  asOf: string;
  now: Date;
  timeZone?: string;
  api: { baseUrl: string; fetch?: typeof fetch; now?: () => number; sleep?: (ms: number) => Promise<void> };
  deps: ProposalDeps;
  /** This update's time for the proposals, when less than deps.budgetMs (or PROPOSALS_BUDGET_MS). */
  budgetMs?: number;
  /** The days the appointment update covered (its window): where each booking came from is read for them. */
  window?: { start: string; end: string };
}

/**
 * Not read: waiting after failures (backoff: where each booking came from is still read, roots),
 * another update still reading them (busy), or the appointments took nearly all of this update's time
 * (no_time). Else what was read and recorded.
 */
export type ProposalStepOutcome =
  | { ran: false; why: 'backoff' | 'busy' | 'no_time'; roots?: ProposalRunResult }
  | { ran: true; result: ProposalRunResult; recorded: boolean };

const SM = 'ServiceMinder';

/** "2026-12-08T04:30:00": a time as the business's clock reads it (ServiceMinder's own times are the org's). */
export function wallTime(at: Date, timeZone: string): string {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
      .formatToParts(at)
      .map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}`;
}

/** How long an update that starts on its own leaves the proposals alone after failures in a row. */
export function backoffMs(failures: number): number {
  return Math.min(5 * 60_000 * 2 ** Math.min(Math.max(failures, 1) - 1, 16), 4 * 60 * 60_000);
}

const at = (iso: string | null | undefined) => (iso ? Date.parse(iso) : NaN);

/** Full (and why) or changes only. */
export function readMode(state: ProposalSyncState | null, keySavedAt: string, now: Date): 'full' | 'changes' {
  if (!state || !state.full_at || !state.changes_from) return 'full';
  if (at(state.key_saved_at) !== at(keySavedAt)) return 'full';
  if (now.getTime() - at(state.full_at) > FULL_EVERY_MS) return 'full';
  return 'changes';
}

interface Listed {
  query: ProposalQuery;
  /** The list of every open proposal. */
  open: boolean;
  /** The list of what changed since the last complete read (with the overlap). */
  changed: boolean;
  /** The list of what changed since the last complete read began (no overlap): each one's lines are read again. */
  recent?: boolean;
}

/** The lists a read asks for. */
/** The first day a full read asks for: proposals changed or accepted on or after it (and every open one). */
export function windowFrom(now: Date, timeZone: string): string {
  return addDays(businessDate(now, timeZone) ?? now.toISOString().slice(0, 10), -PROPOSALS_WINDOW_DAYS);
}

export function readQueries(mode: 'full' | 'changes', state: ProposalSyncState | null, now: Date, timeZone: string): Listed[] {
  // What changed since the last complete read started, less an overlap; and what changed since it
  // started (its lines are read again: a change to the lines alone is read right away, once).
  const changes: Listed[] = state?.changes_from
    ? [
        { query: { Scope: 'all', UpdatedFrom: wallTime(new Date(at(state.changes_from) - CHANGES_OVERLAP_MS), timeZone), IncludeContact: true }, open: false, changed: true },
        { query: { Scope: 'all', UpdatedFrom: wallTime(new Date(at(state.changes_from)), timeZone), IncludeContact: true }, open: false, changed: true, recent: true },
      ]
    : [];
  if (mode === 'changes' && changes.length) return changes;
  const since = windowFrom(now, timeZone);
  return [
    { query: { Scope: 'open', IncludeContact: true }, open: true, changed: false },
    { query: { Scope: 'all', UpdatedFrom: since, IncludeContact: true }, open: false, changed: false },
    { query: { Scope: 'accepted', FromAccepted: since, IncludeContact: true }, open: false, changed: false },
    // A full read too: a change to a proposal's lines only (its head as it was) is seen here.
    ...changes,
  ];
}

/**
 * A proposal's details over what the list said of it: a field the details leave out or send empty
 * (null, or blank text) keeps the list's value, an object (the Contact) is merged the same way, and a
 * field is the same field whatever the case of its name. ServiceMinder documents no Contact on the
 * details' answer, and a .NET answer sends a property it does not fill as null.
 */
export function overList(list: Obj, details: Obj): Obj {
  const out: Obj = { ...list };
  const keyOf = new Map(Object.keys(out).map((k) => [k.toLowerCase(), k]));
  for (const [k, v] of Object.entries(details)) {
    if (v === null || v === undefined || (typeof v === 'string' && v.trim() === '')) continue;
    const key = keyOf.get(k.toLowerCase()) ?? k;
    keyOf.set(k.toLowerCase(), key);
    const was = out[key];
    out[key] = isObj(was) && isObj(v) ? overList(was, v) : v;
  }
  return out;
}

interface Gathered {
  /** By Id: the fullest answer (one with lines first), whether the open list had it, and whether the lists of changes did. */
  found: Map<number, { o: Obj; open: boolean; changed: boolean; recent: boolean }>;
  /** The open list was read whole. */
  openComplete: boolean;
  /** Every list was read whole. */
  complete: boolean;
  incomplete: string | null;
  error: { kind: string; message: string } | null;
}

const pid = (o: Obj): number | null => {
  const v = pick(o, 'Id', 'ProposalId');
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\d+$/.test(v.trim()) ? Number(v) : NaN;
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};

async function gather(apiKey: string, lists: readonly Listed[], api: ProposalApiDeps): Promise<Gathered> {
  const g: Gathered = { found: new Map(), openComplete: false, complete: true, incomplete: null, error: null };
  const clock = api.now ?? Date.now;
  for (const l of lists) {
    // The proposals' time is up: the lists not asked for come with the next update.
    if (api.deadline !== undefined && clock() >= api.deadline) {
      g.complete = false;
      g.incomplete = `${SM}'s proposal lists took too long; the rest come with the next update.`;
      break;
    }
    const r = await queryProposals(apiKey, l.query, api);
    if (!r.ok) {
      // Back off: a failed list stops the read (the next update tries again).
      g.complete = false;
      g.error = r.error;
      break;
    }
    if (!r.complete) {
      g.complete = false;
      g.incomplete = r.incomplete;
    } else if (l.open) g.openComplete = true;
    for (const o of r.proposals) {
      const id = pid(o);
      if (id === null) continue;
      const had = g.found.get(id);
      const better = !had || (linesOf(had.o) === null && linesOf(o) !== null) ? o : had.o;
      g.found.set(id, { o: better, open: (had?.open ?? false) || l.open, changed: (had?.changed ?? false) || l.changed, recent: (had?.recent ?? false) || !!l.recent });
    }
  }
  return g;
}

/**
 * Whose details are read first: one whose details ServiceMinder refused before goes last; then those
 * ServiceMinder lists this time (it has them now) before those Koala has from an earlier read; then
 * accepted with a booked job, then open, then the rest; newest first in each.
 */
function detailsOrder(n: NormalizedProposal, listed: boolean, refusedBefore: boolean, jobContacts: Set<string>): [number, string, number] {
  const rank = n.accepted_on && n.contact_id && jobContacts.has(n.contact_id) ? 0 : n.is_open ? 1 : 2;
  return [(refusedBefore ? 6 : 0) + (listed ? 0 : 3) + rank, n.accepted_on ?? n.proposal_date ?? '', n.id];
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** "78000, 78001, 78002, 78003, 78004 and 145 more". */
const someIds = (ids: readonly number[]) => (ids.length > 5 ? `${ids.slice(0, 5).join(', ')} and ${ids.length - 5} more` : ids.join(', '));

/**
 * The proposals part of an update (see the header), recorded with serviceminder_proposals_finish.
 * { ran: false } when it waits after failures (an update that starts on its own).
 */
export async function runProposalsStep(input: ProposalStepInput): Promise<ProposalStepOutcome> {
  const { store } = input.deps;
  const tz = input.timeZone ?? BUSINESS_TIME_ZONE;
  const clock = input.api.now ?? (() => Date.now());
  const sleep = input.api.sleep ?? ((ms: number) => new Promise<void>((ok) => setTimeout(ok, ms)));
  let state: ProposalSyncState | null = null;
  try {
    state = await store.loadState();
  } catch {
    state = null;
  }
  if (input.trigger !== 'now' && state?.last_status === 'failed' && state.last_finished_at) {
    if (input.now.getTime() - at(state.last_finished_at) < backoffMs(state.failures)) {
      // The proposals wait. Where each booking came from is still read (a job says its link is being
      // read only while that read works), unless ServiceMinder asked Koala to slow down or refused the
      // key: then nothing is asked, and the proposals' lock is let go at once.
      if (state.last_error_kind === 'busy' || state.last_error_kind === 'bad_key') {
        await store.release(input.run).catch(() => false);
        return { ran: false, why: 'backoff' };
      }
      const roots = await readRootsAlone(input, tz, clock);
      try {
        if (!(await store.finish(input.run, roots))) await store.release(input.run).catch(() => false);
      } catch (e) {
        console.error(`[proposals sync] the proposal links could not be recorded: ${e instanceof Error ? e.name : 'error'}`);
        await store.release(input.run).catch(() => false);
      }
      return { ran: false, why: 'backoff', roots };
    }
  }
  const mode = readMode(state, input.keySavedAt, input.now);
  const result = await read(input, state, mode, tz, clock, sleep);
  let recorded = false;
  try {
    recorded = await store.finish(input.run, result);
  } catch (e) {
    console.error(`[proposals sync] the result could not be recorded: ${e instanceof Error ? e.name : 'error'}`);
  }
  return { ran: true, result, recorded };
}

async function read(
  input: ProposalStepInput,
  state: ProposalSyncState | null,
  mode: 'full' | 'changes',
  tz: string,
  clock: () => number,
  sleep: (ms: number) => Promise<void>,
): Promise<ProposalRunResult> {
  const { store } = input.deps;
  const deadline = clock() + Math.min(input.deps.budgetMs ?? PROPOSALS_BUDGET_MS, input.budgetMs ?? Infinity);
  const api: ProposalApiDeps = { baseUrl: input.api.baseUrl, fetch: input.api.fetch, now: clock, deadline };
  const base = { mode, complete: false, full: false, changes_from: null, key_saved_at: input.keySavedAt } as const;

  // Where each booking came from, first (see the header): whatever the proposal lists do, and before
  // the details, so a root Koala does not have yet is read in this update. Its failure fails nothing
  // else. ServiceMinder asked Koala to slow down (or refused the key) for it: nothing more is asked.
  const roots = await readRoots(input, api, tz);
  const zero: ProposalCounts = {
    listed: 0,
    added: 0,
    changed: 0,
    unchanged: 0,
    linked: 0,
    possible: 0,
    details: 0,
    details_left: 0,
    details_refused: 0,
    details_waiting: 0,
    gone: 0,
    roots_read: roots.read,
    roots_listed: roots.listed,
    roots_named: roots.named,
    roots_left: 0,
  };
  // A failure recorded with what was read of where each booking came from (the links).
  const failed = (kind: string, error: string): ProposalRunResult => ({ ...base, status: 'failed', counts: zero, error_kind: kind, error });
  if (roots.stop) {
    return failed(roots.stop.kind, `${roots.why ?? roots.stop.message} The proposals were not read either: Koala asks ${SM} for nothing more this update. The appointments are not affected.`);
  }

  const g = await gather(input.apiKey, readQueries(mode, state, input.now, tz), api);
  // The lists failed whole. ServiceMinder down, busy or the key refused: nothing more is asked. It
  // refused them (its answer, not its trouble): the details are still asked for, so a root it will
  // not send either is said once and holds nothing back; the read is recorded as failed.
  const listsFailed = g.error !== null && g.found.size === 0 ? g.error : null;
  if (listsFailed && listsFailed.kind !== 'refused') {
    return failed(listsFailed.kind, listsFailed.kind === 'bad_key' ? `${listsFailed.message} The appointments are not affected.` : listsFailed.message);
  }
  // ServiceMinder asked Koala to slow down (or refused the key) for a list: no details now.
  const listStop = g.error && (g.error.kind === 'busy' || g.error.kind === 'bad_key') ? g.error.message : null;

  let stored: Map<number, StoredProposal>;
  let jobContacts: Set<string>;
  let unread: UnreadProposals;
  let missing: MissingRoots;
  const refusedBefore = new Date(input.now.getTime() - REFUSED_WAIT_MS).toISOString();
  try {
    [stored, jobContacts, unread, missing] = await Promise.all([
      store.loadStored([...g.found.keys()]),
      store.loadJobContacts(),
      store.loadUnread(UNREAD_LOAD, refusedBefore),
      store.loadMissingRoots(UNREAD_LOAD, refusedBefore).catch((): MissingRoots => ({ items: [], refused: [], count: 0, waiting: 0 })),
    ]);
  } catch (e) {
    return failed('context_failed', `The proposals already in Koala could not be read: ${e instanceof Error ? e.message : String(e)}`);
  }
  /** ServiceMinder refused its details less than a day ago: not asked for again yet. */
  const waits = (s: StoredProposal | undefined) => !!s?.details_refused_at && at(s.details_refused_at) > at(refusedBefore);

  // Each proposal as Koala keeps it, from the list.
  const fullOpen = mode === 'full' && g.openComplete;
  const items = [...g.found.entries()].flatMap(([id, f]) => {
    const n = normalizeProposal(f.o, { open: f.open ? true : fullOpen ? false : undefined, wasOpen: stored.get(id)?.is_open, timeZone: tz });
    return n ? [{ n, o: f.o, open: f.open, changed: f.changed, recent: f.recent }] : [];
  });

  // The lines the list did not carry: the details, of those that need them, in order, within the
  // budget. Those Koala has without their lines and no list carried this time too (o: null). One
  // whose details ServiceMinder refused less than a day ago waits. One Koala has with its lines and
  // the same head is read again (reread) only when ServiceMinder lists it as changed since the last
  // complete read began, or a list of changes still carries it and its lines were read more than the
  // overlap ago (ServiceMinder's clock and time zone are not documented): never again and again.
  const reread = (n: NormalizedProposal) => {
    const s = stored.get(n.id);
    return !!s && s.lines_read && s.head_hash === n.head_hash;
  };
  const due = (s: StoredProposal | undefined) => !s?.details_at || at(s.details_at) <= input.now.getTime() - CHANGES_OVERLAP_MS;
  const listedNeeds = items.filter(({ n, changed, recent }) => {
    if (n.lines !== null) return false;
    return !reread(n) || recent || (changed && due(stored.get(n.id)));
  });
  const waiting = new Set([...unread.waiting.filter((id) => !g.found.has(id)), ...listedNeeds.filter(({ n }) => waits(stored.get(n.id))).map(({ n }) => n.id)]);
  const refusedBeforeIds = new Set([...unread.refused, ...listedNeeds.filter(({ n }) => !!stored.get(n.id)?.details_refused_at).map(({ n }) => n.id)]);
  // The root proposals Koala does not have yet and no list carried this time (n: null: only their Id is known).
  const rootIds = missing.items.filter((id) => !g.found.has(id));
  for (const id of missing.refused) refusedBeforeIds.add(id);
  const needs: Array<{ id: number; n: NormalizedProposal | null; o: Obj | null; open: boolean }> = [
    ...listedNeeds.filter(({ n }) => !waiting.has(n.id)).map((x) => ({ ...x, id: x.n.id })),
    ...unread.items.filter((u) => !g.found.has(u.id)).map((n) => ({ id: n.id, n, o: null, open: false })),
    ...rootIds.map((id) => ({ id, n: null, o: null, open: false })),
  ];
  // (A read again comes after the new and the changed ones; a root Koala does not have, a job shows
  // as being read, comes first; one refused before goes last.)
  // (Roots in the store's order: never refused first, then the earliest job's.)
  const rootAt = new Map(rootIds.map((id, i) => [id, i / Math.max(rootIds.length, 1)]));
  const order = new Map(
    needs.map((x): [number, [number, string, number]] => [
      x.id,
      x.n === null
        ? [(refusedBeforeIds.has(x.id) ? 9 : -2) + (rootAt.get(x.id) ?? 0), '', x.id]
        : detailsOrder(x.n, x.o !== null && !reread(x.n), refusedBeforeIds.has(x.id), jobContacts),
    ]),
  );
  needs.sort((a, b) => {
    const [ra, da, ia] = order.get(a.id)!;
    const [rb, db, ib] = order.get(b.id)!;
    return ra - rb || db.localeCompare(da) || ib - ia;
  });
  const max = input.deps.maxDetails ?? MAX_DETAILS;
  const spacing = input.deps.spacingMs ?? DETAILS_SPACING_MS;
  // Every request counts toward the run's limit and is spaced from the one before, refused or not.
  let asked = 0;
  let details = 0;
  // ServiceMinder asked Koala to slow down (or refused the key) for a list: no details now.
  let stopped: string | null = listStop;
  let lastRefusal: string | null = null;
  let failedInARow = 0;
  const refused: number[] = [];
  const got = new Map<number, NormalizedProposal>();
  for (const it of needs) {
    if (stopped !== null || asked >= max || clock() > deadline) break;
    if (asked > 0 && spacing > 0) await sleep(spacing);
    if (clock() > deadline) break;
    asked += 1;
    const d = await proposalDetails(input.apiKey, it.id, api);
    if (!d.ok) {
      // ServiceMinder as a whole (busy, the key, not reached, out of time): stop asking this time;
      // that proposal is not held back. That proposal's own answer (refused, an error, unreadable,
      // too slow): remembered (asked for again in a day, after the others), and the next one is
      // asked for. Two of them failing in a row (not refused): ServiceMinder may be down, stop.
      if (!d.record) {
        stopped = d.error.message;
        break;
      }
      refused.push(it.id);
      lastRefusal = d.error.message;
      failedInARow = d.error.kind === 'refused' ? 0 : failedInARow + 1;
      if (failedInARow >= FAILED_IN_A_ROW) {
        stopped = d.error.message;
        break;
      }
      continue;
    }
    failedInARow = 0;
    details += 1;
    if (it.n === null) {
      // A root Koala did not have: the proposal as its details send it (no Contact: the list's later read adds it).
      const n = normalizeProposal(d.proposal, { timeZone: tz });
      if (n && n.id === it.id && n.lines !== null) got.set(n.id, n);
      continue;
    }
    if (it.o === null) {
      // Not listed this time: its lines over what Koala has of it (its head, so nothing else changes).
      const sentLines = linesOf(d.proposal);
      if (sentLines !== null) got.set(it.n.id, withLines(it.n, sentLines));
      continue;
    }
    // The details over the list (a field they leave out or send empty keeps the list's); the head the
    // list's, so the next list of the same proposal tells no change.
    const n = normalizeProposal(overList(it.o, d.proposal), { open: it.open ? true : fullOpen ? false : undefined, wasOpen: stored.get(it.n.id)?.is_open, timeZone: tz });
    if (n && n.lines !== null) got.set(n.id, { ...n, head_hash: it.n.head_hash });
  }
  const refusedSet = new Set(refused);
  const out = [
    // Not read this time: Koala keeps the lines it has while the head is the same (else they come with the next update).
    ...items.map(({ n }) => got.get(n.id) ?? n),
    // Koala's own that no list carried, and the roots it did not have, now with their lines.
    ...needs.flatMap(({ id, o }) => (o === null && got.has(id) ? [got.get(id)!] : [])),
  ];
  // Left for the next update: those asked for and not read (not refused: those wait a day; not found
  // gone below), and those Koala has without their lines that were not even loaded. A read again not
  // done keeps the lines Koala has: not left, but the next read of changes starts where this one did.
  const notRead = needs.filter((x) => !got.has(x.id) && !refusedSet.has(x.id));
  const leftIds = notRead.filter((x) => x.n !== null && !reread(x.n)).map((x) => x.id);
  const rereadLater = notRead.some((x) => x.n !== null && reread(x.n));
  const rootsLeft = notRead.filter((x) => x.n === null).length + Math.max(0, missing.count - missing.items.length);
  const notLoaded = Math.max(0, unread.count - unread.items.length);
  let left = leftIds.length + notLoaded;
  // A complete full read: one it did not list and would have (open, accepted in its window, or its details refused) is gone.
  const complete = g.complete && !g.error;

  // Saved in parts; the last part counts the jobs with a proposal and those that ask (also when nothing came).
  const counts: ProposalCounts = { ...zero, details, details_left: left, roots_left: rootsLeft };
  let goneIds: number[] = [];
  try {
    const parts: NormalizedProposal[][] = [];
    for (let i = 0; i < out.length; i += APPLY_CHUNK) parts.push(out.slice(i, i + APPLY_CHUNK));
    if (parts.length === 0) parts.push([]);
    for (const [i, part] of parts.entries()) {
      const last = i === parts.length - 1;
      const meta: ApplyMeta = {
        last,
        ...(last && fullOpen ? { open_ids: items.filter((x) => x.open).map((x) => x.n.id) } : {}),
        ...(last && refused.length ? { details_refused: refused } : {}),
        ...(last && complete && mode === 'full' ? { full_read_since: input.asOf, window_from: windowFrom(input.now, tz) } : {}),
      };
      const c = await store.apply(input.run, part, meta);
      counts.listed += c.listed;
      counts.added += c.added;
      counts.changed += c.changed;
      counts.unchanged += c.unchanged;
      if (last) {
        counts.linked = c.linked;
        counts.possible = c.possible;
        goneIds = [...(c.gone_ids ?? [])];
      }
    }
  } catch (e) {
    return { ...failed('apply_failed', `Koala could not save the proposals: ${e instanceof Error ? e.message : String(e)}. The appointments are not affected.`), counts };
  }
  const gone = new Set(goneIds);
  // Found gone: not left for the next update.
  left = leftIds.filter((id) => !gone.has(id)).length + notLoaded;
  counts.details_left = left;
  // Refused this time and not found gone: said once, asked for again tomorrow.
  const refusedNow = refused.filter((id) => !gone.has(id));
  counts.details_refused = refusedNow.length;
  counts.details_waiting = [...waiting].filter((id) => !gone.has(id)).length + Math.max(0, unread.waitingCount - unread.waiting.length) + missing.waiting;
  counts.gone = goneIds.length;

  const why = [
    listsFailed ? listsFailed.message : g.error ? `${SM}'s proposal list failed part way: ${g.error.message}` : null,
    !g.error && g.incomplete ? g.incomplete : null,
    left ? `${plural(left, "proposal's lines", "proposals' lines")} come with the next update (${SM} is read a little at a time).` : null,
    rootsLeft ? `${plural(rootsLeft, 'proposal a booking was', 'proposals bookings were')} booked from ${rootsLeft === 1 ? 'is' : 'are'} read with the next update; the job says "being read" meanwhile.` : null,
    stopped && (left || rootsLeft) && stopped !== listStop ? `The last one asked: ${stopped}` : null,
    refusedNow.length === 1 ? `${lastRefusal} Koala asks for its lines again tomorrow.` : null,
    refusedNow.length > 1 ? `${SM} did not send the details of ${refusedNow.length} proposals (${someIds(refusedNow)}): Koala asks for their lines again tomorrow. The last one: ${lastRefusal}` : null,
    goneIds.length === 1 ? `${SM} no longer has proposal ${goneIds[0]}: Koala stops reading it and counts it on no job.` : null,
    goneIds.length > 1 ? `${SM} no longer has ${goneIds.length} proposals (${someIds(goneIds)}): Koala stops reading them and counts them on no job.` : null,
    roots.why,
  ].filter(Boolean);
  const kind = listsFailed
    ? listsFailed.kind
    : g.error
      ? 'incomplete'
      : left || rootsLeft
        ? 'lines_left'
        : refusedNow.length
          ? 'details_refused'
          : goneIds.length
            ? 'proposals_gone'
            : roots.why
              ? 'roots_unread'
              : 'incomplete';
  return {
    mode,
    // The lists refused whole: failed (an update that starts on its own waits), with what was read.
    status: listsFailed ? 'failed' : why.length ? 'partial' : 'ok',
    complete,
    full: complete && mode === 'full',
    changes_from: complete && !rereadLater ? input.asOf : null,
    key_saved_at: input.keySavedAt,
    counts,
    error_kind: why.length ? kind : null,
    error: why.length ? why.join(' ') : null,
  };
}

/** What the read of where each booking came from did. */
interface RootsRead {
  /** The whole list for the update's days was read and kept. */
  read: boolean;
  listed: number;
  named: number;
  /** Why not (plain words), or null. */
  why: string | null;
  /** ServiceMinder asked Koala to slow down, or refused the key: no more requests this update. */
  stop: { kind: string; message: string } | null;
}

/** The update's days, as the appointment update covered them. */
function rootDays(input: Pick<ProposalStepInput, 'window' | 'now'>, tz: string): { from: string; through: string } {
  const w = input.window ?? syncWindow(input.now, tz);
  return { from: w.start, through: w.end };
}

/** Why the proposal links were not read, in plain words (the jobs keep what was read before). */
const rootsNotRead = (why: string): string => `The proposal links (which proposal each booking was booked from) were not read this time: ${why} The jobs keep the ones read before.`;

/**
 * ServiceMinder's appointment list for the update's days, each appointment's RootProposalId kept
 * (serviceminder_roots_apply). What came is kept even when the list stopped part way (an appointment
 * not sent keeps its root). Never throws.
 */
async function readRoots(input: ProposalStepInput, api: ProposalApiDeps, tz: string): Promise<RootsRead> {
  const notRead = rootsNotRead;
  const r = await queryAppointmentRoots(input.apiKey, rootDays(input, tz), api);
  if (!r.ok) {
    const stop = r.error.kind === 'busy' || r.error.kind === 'bad_key' ? r.error : null;
    return { read: false, listed: 0, named: 0, why: notRead(r.error.message), stop };
  }
  const list = [...r.roots].map(([appointment_id, root_proposal_id]) => ({ appointment_id, root_proposal_id }));
  try {
    const kept = list.length ? await input.deps.store.applyRoots(input.run, list) : { listed: 0, known: 0, named: 0, changed: 0 };
    const why = r.complete ? null : `Part of the proposal links were read: ${r.incomplete ?? 'the list stopped part way.'} The rest keep the ones read before.`;
    return { read: r.complete, listed: list.length, named: kept.named, why, stop: null };
  } catch (e) {
    return { read: false, listed: list.length, named: 0, why: notRead(`Koala could not save them (${e instanceof Error ? e.message : String(e)}).`), stop: null };
  }
}

/**
 * Where each booking came from, alone: an update that starts on its own while the proposals wait after
 * failures. Recorded on its own (mode roots): the proposals' status, counts and failures stay as they
 * are. Never throws.
 */
async function readRootsAlone(input: ProposalStepInput, tz: string, clock: () => number): Promise<ProposalRunResult> {
  const deadline = clock() + Math.min(input.deps.budgetMs ?? PROPOSALS_BUDGET_MS, input.budgetMs ?? Infinity);
  const roots = await readRoots(input, { baseUrl: input.api.baseUrl, fetch: input.api.fetch, now: clock, deadline }, tz);
  const counts: ProposalCounts = {
    listed: 0,
    added: 0,
    changed: 0,
    unchanged: 0,
    linked: 0,
    possible: 0,
    details: 0,
    details_left: 0,
    details_refused: 0,
    details_waiting: 0,
    gone: 0,
    roots_read: roots.read,
    roots_listed: roots.listed,
    roots_named: roots.named,
    roots_left: 0,
  };
  return {
    status: roots.why ? 'partial' : 'ok',
    mode: 'roots',
    complete: false,
    full: false,
    changes_from: null,
    key_saved_at: input.keySavedAt,
    counts,
    error_kind: roots.why ? 'roots_unread' : null,
    error: roots.why,
  };
}

/**
 * A preview Test connection had no time left for (lib/appointments/sync/run.ts): not checked, said in
 * plain words. The test itself is recorded either way.
 */
export const NOT_CHECKED = 'Not checked: the test had no time left for it after the appointments.';
export const notChecked = (): { ok: false; error: string; notChecked: true } => ({ ok: false, error: NOT_CHECKED, notChecked: true });

/** What a Test connection preview may take: until `deadline` (ms; shared by both previews), else PROPOSALS_BUDGET_MS from now. */
interface PreviewTime {
  deadline?: number;
}

/** Test connection: how many install bookings in the window name their ServiceMinder proposal. Saves nothing. */
export type RootsPreview =
  | { ok: true; installs: number; named: number; complete: boolean; incomplete: string | null }
  | { ok: false; error: string; notChecked?: boolean };

/** The appointment list's RootProposalId for the window's installs (their ServiceMinder Ids). Never throws. */
export async function previewRoots(
  input: Pick<ProposalStepInput, 'apiKey' | 'now' | 'timeZone' | 'api' | 'deps' | 'window'> & PreviewTime & { installs: ReadonlySet<string> },
): Promise<RootsPreview> {
  const tz = input.timeZone ?? BUSINESS_TIME_ZONE;
  const clock = input.api.now ?? (() => Date.now());
  try {
    const deadline = input.deadline ?? clock() + (input.deps.budgetMs ?? PROPOSALS_BUDGET_MS);
    if (deadline <= clock()) return notChecked();
    const api: ProposalApiDeps = { baseUrl: input.api.baseUrl, fetch: input.api.fetch, now: clock, deadline };
    const r = await queryAppointmentRoots(input.apiKey, rootDays(input, tz), api);
    if (!r.ok) return { ok: false, error: r.error.message };
    let named = 0;
    for (const id of input.installs) if ((r.roots.get(id) ?? null) !== null) named += 1;
    return { ok: true, installs: input.installs.size, named, complete: r.complete, incomplete: r.incomplete };
  } catch (e) {
    return { ok: false, error: `Where each booking came from could not be checked: ${e instanceof Error ? e.message : String(e)}` };
  }
}

// ---------------------------------------------------------------------------------------------
// Test connection: what the first update would bring (no details, nothing saved)
// ---------------------------------------------------------------------------------------------

export type ProposalPreview =
  | { ok: true; listed: number; added: number; changed: number; unchanged: number; accepted: number; open: number; complete: boolean; incomplete: string | null }
  | { ok: false; error: string; notChecked?: boolean };

/** The full read's lists, compared with what Koala has. Writes nothing; asks for no details. Never throws. */
export async function previewProposals(input: Pick<ProposalStepInput, 'apiKey' | 'now' | 'timeZone' | 'api' | 'deps'> & PreviewTime): Promise<ProposalPreview> {
  const tz = input.timeZone ?? BUSINESS_TIME_ZONE;
  const clock = input.api.now ?? (() => Date.now());
  try {
    const deadline = input.deadline ?? clock() + (input.deps.budgetMs ?? PROPOSALS_BUDGET_MS);
    if (deadline <= clock()) return notChecked();
    const api: ProposalApiDeps = { baseUrl: input.api.baseUrl, fetch: input.api.fetch, now: clock, deadline };
    const g = await gather(input.apiKey, readQueries('full', null, input.now, tz), api);
    if (g.error && g.found.size === 0) return { ok: false, error: g.error.message };
    const stored = await input.deps.store.loadStored([...g.found.keys()]);
    let added = 0;
    let changed = 0;
    let accepted = 0;
    let open = 0;
    for (const [id, f] of g.found) {
      const n = normalizeProposal(f.o, { open: f.open ? true : g.openComplete ? false : undefined, timeZone: tz });
      if (!n) continue;
      const s = stored.get(id);
      if (!s) added += 1;
      else if (s.head_hash !== n.head_hash) changed += 1;
      if (n.accepted_on) accepted += 1;
      if (n.is_open) open += 1;
    }
    const listed = g.found.size;
    return {
      ok: true,
      listed,
      added,
      changed,
      unchanged: listed - added - changed,
      accepted,
      open,
      complete: g.complete && !g.error,
      incomplete: g.error ? g.error.message : g.incomplete,
    };
  } catch (e) {
    return { ok: false, error: `The proposals could not be checked: ${e instanceof Error ? e.message : String(e)}` };
  }
}

// ---------------------------------------------------------------------------------------------
// The store, on Koala's database (the server's client: service role)
// ---------------------------------------------------------------------------------------------

export function supabaseProposalStore(db: SupabaseClient): ProposalStore {
  const must = <T>(r: { data: T; error: { message: string } | null }): T => {
    if (r.error) throw new Error(r.error.message);
    return r.data;
  };
  return {
    claim: async (run, lockSeconds) => must(await db.rpc('serviceminder_proposals_claim', { p_run: run, p_lock_seconds: lockSeconds })) === true,
    release: async (run) => must(await db.rpc('serviceminder_proposals_release', { p_run: run })) === true,
    loadState: async () =>
      (must(
        await db
          .from('serviceminder_proposal_sync')
          .select('changes_from, full_at, key_saved_at, last_status, last_finished_at, failures, last_error_kind')
          .eq('source', 'serviceminder')
          .maybeSingle(),
      ) as ProposalSyncState | null) ?? null,
    loadStored: async (ids) => {
      const out = new Map<number, StoredProposal>();
      for (let i = 0; i < ids.length; i += 300) {
        const rows = must(
          await db
            .from('serviceminder_proposals')
            .select('id, head_hash, lines_read, is_open, details_refused_at, details_at')
            .in('id', ids.slice(i, i + 300)),
        ) as Array<{ id: number | string; head_hash: string; lines_read: boolean; is_open: boolean; details_refused_at: string | null; details_at: string | null }>;
        for (const r of rows ?? []) {
          out.set(Number(r.id), {
            id: Number(r.id),
            head_hash: r.head_hash,
            lines_read: r.lines_read,
            is_open: r.is_open,
            details_refused_at: r.details_refused_at ?? null,
            details_at: r.details_at ?? null,
          });
        }
      }
      return out;
    },
    loadUnread: async (limit, refusedBefore) => {
      // A time in a PostgREST filter: quoted (its dots and colons).
      const before = `"${new Date(refusedBefore).toISOString()}"`;
      const r = await db
        .from('serviceminder_proposals')
        .select(
          'id, contact_id, customer_name, street, street2, city, state, zip, proposal_date, status, accepted_on, is_open, title, service_name, description, service_price, tax, change_order_for, bundle_with, head_hash, details_refused_at',
          { count: 'exact' },
        )
        .eq('lines_read', false)
        .is('gone_at', null)
        .or(`details_refused_at.is.null,details_refused_at.lt.${before}`)
        .order('details_refused_at', { ascending: true, nullsFirst: true })
        .order('accepted_on', { ascending: false, nullsFirst: false })
        .order('id', { ascending: false })
        .limit(limit);
      const rows = (must(r) ?? []) as Array<Record<string, unknown>>;
      const w = await db
        .from('serviceminder_proposals')
        .select('id', { count: 'exact' })
        .eq('lines_read', false)
        .is('gone_at', null)
        .gte('details_refused_at', new Date(refusedBefore).toISOString())
        .order('id', { ascending: true })
        .limit(limit);
      const waitingRows = (must(w) ?? []) as Array<{ id: number | string }>;
      const ids = rows.map((x) => Number(x.id));
      const urls = new Map<number, string>();
      for (let i = 0; i < ids.length; i += 300) {
        const u = must(await db.from('serviceminder_proposal_urls').select('proposal_id, client_url').in('proposal_id', ids.slice(i, i + 300))) as Array<{
          proposal_id: number | string;
          client_url: string;
        }>;
        for (const x of u ?? []) urls.set(Number(x.proposal_id), x.client_url);
      }
      const str = (v: unknown) => (typeof v === 'string' ? v : null);
      const num = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);
      const items: NormalizedProposal[] = rows.map((x) => ({
        id: Number(x.id),
        contact_id: str(x.contact_id),
        customer_name: str(x.customer_name),
        street: str(x.street),
        street2: str(x.street2),
        city: str(x.city),
        state: str(x.state),
        zip: str(x.zip),
        proposal_date: str(x.proposal_date),
        status: str(x.status),
        accepted_on: str(x.accepted_on),
        is_open: x.is_open === true,
        title: str(x.title),
        service_name: str(x.service_name),
        description: str(x.description),
        service_price: num(x.service_price),
        tax: num(x.tax),
        total: null,
        change_order_for: num(x.change_order_for),
        bundle_with: num(x.bundle_with),
        client_url: urls.get(Number(x.id)) ?? null,
        head_hash: String(x.head_hash),
        lines: null,
      }));
      const waiting = waitingRows.map((x) => Number(x.id));
      return {
        items,
        count: r.count ?? items.length,
        refused: rows.filter((x) => x.details_refused_at !== null && x.details_refused_at !== undefined).map((x) => Number(x.id)),
        waiting,
        waitingCount: Math.max(w.count ?? waiting.length, waiting.length),
      };
    },
    loadJobContacts: async () => {
      const rows = must(await db.from('job_bookings').select('appointment:appointments(source, external_contact_id)').limit(10_000)) as Array<{
        appointment: { source: string; external_contact_id: string | null } | Array<{ source: string; external_contact_id: string | null }> | null;
      }>;
      const out = new Set<string>();
      for (const r of rows ?? []) {
        const a = Array.isArray(r.appointment) ? r.appointment[0] : r.appointment;
        const c = a?.external_contact_id?.trim();
        if (a && c && a.source.split('.')[0] === 'serviceminder') out.add(c);
      }
      return out;
    },
    applyRoots: async (run, roots) => {
      const d = must(await db.rpc('serviceminder_roots_apply', { p_run: run, p_roots: roots })) as Record<string, unknown>;
      const n = (k: string) => Number(d?.[k] ?? 0) || 0;
      return { listed: n('listed'), known: n('known'), named: n('named'), changed: n('changed') };
    },
    loadMissingRoots: async (limit, refusedBefore) => {
      const before = `"${new Date(refusedBefore).toISOString()}"`;
      const r = await db
        .from('serviceminder_roots_to_read')
        .select('proposal_id, refusals, refused_at', { count: 'exact' })
        .or(`refused_at.is.null,refused_at.lt.${before}`)
        .order('refusals', { ascending: true })
        .order('first_day', { ascending: true })
        .order('proposal_id', { ascending: true })
        .limit(limit);
      const rows = (must(r) ?? []) as Array<{ proposal_id: number | string; refusals: number | null; refused_at: string | null }>;
      const w = await db
        .from('serviceminder_roots_to_read')
        .select('proposal_id', { count: 'exact', head: true })
        .gte('refused_at', new Date(refusedBefore).toISOString());
      if (w.error) throw new Error(w.error.message);
      return {
        items: rows.map((x) => Number(x.proposal_id)),
        refused: rows.filter((x) => x.refused_at !== null && x.refused_at !== undefined).map((x) => Number(x.proposal_id)),
        count: r.count ?? rows.length,
        waiting: w.count ?? 0,
      };
    },
    apply: async (run, proposals, meta) => {
      const d = must(await db.rpc('serviceminder_proposals_apply', { p_run: run, p_proposals: proposals, p_meta: meta })) as Record<string, unknown>;
      const n = (k: string) => Number(d?.[k] ?? 0) || 0;
      const goneIds = Array.isArray(d?.gone_ids) ? d.gone_ids.map(Number).filter((x) => Number.isSafeInteger(x) && x > 0) : [];
      return {
        listed: n('listed'),
        added: n('added'),
        changed: n('changed'),
        unchanged: n('unchanged'),
        linked: n('linked'),
        possible: n('possible'),
        gone: n('gone'),
        gone_ids: goneIds,
      };
    },
    finish: async (run, result) => must(await db.rpc('serviceminder_proposals_finish', { p_run: run, p_result: result })) === true,
  };
}

// The roof lookup a job's tech sheet shows (app/api/crew/jobs/[id]/roof), decided on the server:
//   (a) the lookup an estimate of the job already used (its roofSources), the newest first, until the
//       same house is looked up again after it: the card then follows the newer lookup. A roof the
//       estimator tapped on the photo stays the job's (the address found another roof then);
//   (b) else the newest finished lookup of the same house by anyone (the address as typed, or as
//       Google matched it: lib/roof/log reuseKeys), so a house the office looked up again shows the
//       newer lookup on the job's card;
//   (c) else none yet: the first time anyone opens the sheet with a signal the job's address is
//       looked up once, automatically. The address is the job's own (crew_job_roof_view), never one
//       a request names. The database gives a job one automatic lookup, ever, and never two lookups
//       at once for one job or one house (job_roof_claim); a failed try is remembered, and
//       "Try again" is allowed twice a day. A job finished or cancelled never causes a lookup.
// The lookup is logged in roof_lookups under the person who opened the sheet and counts toward their
// hourly limit, exactly as a lookup made with the tool (reserved, then counted; released when the
// claim is refused, so nothing is counted for a lookup never made).
// The caller's own client reads the job (the view decides who may: a crew its own crew's jobs); the
// service role reads the lookup and writes the link. No server-only import, so the tests hand it a
// stand-in store.
import type { SupabaseClient } from '@supabase/supabase-js';
import { addressMismatch } from './address';
import { buildRoofCard, jobAddressLine, type JobRoofAnswer } from './jobCard';
import { finishLookup, lookupExtras, profileNames, reuseKeys, withPhoto } from './log';
import type { LookupCheck, LookupChoices } from './choices';
import { addressKey, isRoofResult, lookupAddress, LOOKUPS_PER_HOUR, RESULT_FORMAT, type RoofResult } from './lookup';
import { RoofLookupError } from './takeoff';

/** One job as crew_job_roof_view gives it to the caller. */
export interface JobRoofRow {
  jobId: string;
  status: string;
  street: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  /** The lookups the job's estimate took numbers from, newest first. */
  estimateLookups: string[];
  roofState: 'none' | 'pending' | 'done' | 'failed';
  lookupId: string | null;
  stamp: string | null;
  failCode: string | null;
  /** The job's one automatic lookup has been used. */
  autoUsed: boolean;
  /** "Try again" taps left today; null before the automatic lookup. */
  retriesLeft: number | null;
}

export type LinkSource = 'estimate' | 'same_house' | 'automatic';

/** A finished lookup: when it was made, the address Google matched, and whether it was a tap on the photo. */
export interface FinishedLookup {
  id: string;
  at: string;
  matched: string | null;
  pinned: boolean;
}

export interface JobRoofStore {
  /** The job as the caller may read it, or null (not theirs, or not there). */
  job(jobId: string): Promise<JobRoofRow | null>;
  /** Those of these lookups that are finished and readable by this app. */
  finished(ids: readonly string[]): Promise<FinishedLookup[]>;
  /** The newest finished lookup of the house with one of these keys, or null. */
  sameHouse(keys: readonly string[]): Promise<{ id: string; at: string } | null>;
  /** Someone is looking a house with one of these keys up right now (this sheet, or the tool). */
  running(keys: readonly string[]): Promise<boolean>;
  link(jobId: string, lookupId: string, source: LinkSource): Promise<void>;
  /** Reserves a paid lookup in the caller's name (it counts toward their hourly limit); null when it could not. */
  reserve(by: string, address: string): Promise<string | null>;
  /** The caller's lookups in the last hour, the reserved one included; null when they could not be counted. */
  lookupsLastHour(by: string): Promise<number | null>;
  /** Takes back a reserved lookup that was never made. */
  release(lookupId: string): Promise<void>;
  claim(jobId: string, houseKey: string, by: string, retry: boolean): Promise<{ claimed: boolean; state?: string; retriesLeft?: number }>;
  lookupFailed(lookupId: string, code: string, message: string): Promise<void>;
  lookupDone(lookupId: string, result: RoofResult): Promise<void>;
  jobFailed(jobId: string, code: string): Promise<void>;
  jobDone(jobId: string, lookupId: string): Promise<void>;
  /** A finished lookup with its photo, its saved choices and its house check; null when it cannot be shown. */
  lookup(lookupId: string): Promise<{ result: RoofResult; choices: LookupChoices | null; check: LookupCheck | null } | null>;
}

export interface JobRoofContext {
  userId: string;
  /** The roof lookup is switched on (the partner key is set). */
  configured: boolean;
  /** One paid lookup of an address on Roof Takeoff. */
  lookUp: (address: string, signal?: AbortSignal) => Promise<RoofResult>;
  now?: Date;
}

export type JobRoofReply = { status: 200; body: JobRoofAnswer } | { status: 404 | 500; body: { error: string } };

const NOT_YOURS: JobRoofReply = { status: 404, body: { error: 'This job is not on your list.' } };
const ok = (body: JobRoofAnswer): JobRoofReply => ({ status: 200, body });
const closed = (row: JobRoofRow) => row.status === 'completed' || row.status === 'cancelled';
const addressOf = (row: JobRoofRow) => lookupAddress({ street: row.street ?? '', city: row.city ?? '', state: row.state ?? '', zip: row.zip ?? '' });

/** The card of the lookup the job shows; `have`: the stamp of the copy the phone already keeps. */
async function cardReply(store: JobRoofStore, row: JobRoofRow, have: string | null | undefined, now?: Date): Promise<JobRoofReply> {
  if (row.roofState !== 'done' || !row.lookupId || !row.stamp) return ok(waiting(row, true));
  if (have && have === row.stamp) return ok({ state: 'done', stamp: row.stamp, unchanged: true });
  const lookup = await store.lookup(row.lookupId);
  if (!lookup) return ok({ state: 'failed', stamp: null, failure: { code: 'gone', canRetry: (row.retriesLeft ?? 0) > 0 } });
  const { card, drawing } = buildRoofCard(lookup.result, {
    lookupId: row.lookupId,
    stamp: row.stamp,
    choices: lookup.choices,
    check: lookup.check,
    jobAddress: jobAddressLine(row) || null,
    now,
  });
  return ok({ state: 'done', stamp: row.stamp, card, drawing });
}

/** Where a job with no lookup to show stands. `configured`: the lookup is switched on. */
function waiting(row: JobRoofRow, configured: boolean): JobRoofAnswer {
  if (row.roofState === 'pending') return { state: 'looking', stamp: null };
  if (closed(row)) return { state: 'none', stamp: null };
  if (!addressOf(row)) return { state: 'no_address', stamp: null };
  if (!configured) return { state: 'not_configured', stamp: null };
  if (row.roofState === 'failed' || row.autoUsed) {
    return { state: 'failed', stamp: null, failure: { code: row.failCode ?? 'gone', canRetry: (row.retriesLeft ?? 0) > 0 } };
  }
  return { state: 'none', stamp: null };
}

/** GET: where the job's roof stands, and its card unless the phone has it. Never looks anything up, never writes. */
export async function readJobRoof(store: JobRoofStore, ctx: Pick<JobRoofContext, 'configured' | 'now'>, jobId: string, have?: string | null): Promise<JobRoofReply> {
  const row = await store.job(jobId);
  if (!row) return NOT_YOURS;
  return row.roofState === 'done' ? cardReply(store, row, have, ctx.now) : ok(waiting(row, ctx.configured));
}

/**
 * POST: the job's roof, looked up when it has none (see the top of the file). `retry`: the person
 * tapped "Try again".
 */
export async function ensureJobRoof(
  store: JobRoofStore,
  ctx: JobRoofContext,
  jobId: string,
  opts: { retry?: boolean; have?: string | null; signal?: AbortSignal } = {},
): Promise<JobRoofReply> {
  let row = await store.job(jobId);
  if (!row) return NOT_YOURS;
  const again = async () => (await store.job(jobId)) ?? row!;
  const address = addressOf(row);

  // (a) a lookup the job's estimate used, the newest first; (b) the newest of the same house.
  // The house is found by the job's address, and by the way Google wrote it when Google matched that
  // same house (the tool, opened from the card, looks it up again by Google's address).
  let found: { id: string; source: LinkSource } | null = null;
  const known = [...new Set([...row.estimateLookups, ...(row.lookupId ? [row.lookupId] : [])])];
  const finished = new Map((known.length ? await store.finished(known) : []).map((l) => [l.id, l]));
  const usedId = row.estimateLookups.find((id) => finished.has(id));
  const used = usedId ? finished.get(usedId)! : null;
  if (used) found = { id: used.id, source: 'estimate' };
  const shown = used ?? (row.lookupId ? finished.get(row.lookupId) : undefined);
  const keys = address ? reuseKeys(address) : [];
  if (address && shown?.matched && !addressMismatch(address, shown.matched)) keys.push(...reuseKeys(shown.matched));
  if (keys.length && !used?.pinned) {
    const same = await store.sameHouse(keys);
    if (same && same.id !== used?.id && (!used || Date.parse(same.at) > Date.parse(used.at))) found = { id: same.id, source: 'same_house' };
  }
  if (found) {
    if (row.lookupId !== found.id || row.roofState !== 'done') {
      await store.link(jobId, found.id, found.source);
      row = await again();
    }
    return cardReply(store, row, opts.have, ctx.now);
  }
  if (row.roofState === 'done') return cardReply(store, row, opts.have, ctx.now);

  // (c) none yet. Nothing below runs for a lookup already running, a job finished or cancelled, a
  // job with no full address, a lookup switched off, or a failed try nobody asked to try again.
  const retry = opts.retry === true && row.autoUsed;
  const state = waiting(row, ctx.configured);
  if (state.state !== 'none' && !(state.state === 'failed' && retry && state.failure?.canRetry)) return ok(state);
  if (closed(row) || !address) return ok(state);

  // Someone is looking this house up right now, with the tool or from another job: wait for theirs.
  if (await store.running(keys)) return ok({ state: 'looking', stamp: null });

  const reserved = await store.reserve(ctx.userId, address);
  if (!reserved) return { status: 500, body: { error: 'Could not start the roof lookup.' } };
  const lastHour = await store.lookupsLastHour(ctx.userId);
  if (lastHour === null || lastHour > LOOKUPS_PER_HOUR) {
    await store.release(reserved);
    return ok({ state: 'busy', stamp: null });
  }
  const claim = await store.claim(jobId, addressKey(address), ctx.userId, retry);
  if (!claim.claimed) {
    await store.release(reserved);
    row = await again();
    if (claim.state === 'done') return cardReply(store, row, opts.have, ctx.now);
    if (claim.state === 'pending') return ok({ state: 'looking', stamp: null });
    return ok({ state: 'failed', stamp: null, failure: { code: row.failCode ?? 'gone', canRetry: (claim.retriesLeft ?? 0) > 0 } });
  }

  // This job now holds the house. A lookup of it that finished since the check above (another job's:
  // it was saved before it let the house go) is the job's, not paid for a second time.
  const justDone = await store.sameHouse(keys);
  if (justDone) {
    await store.link(jobId, justDone.id, 'same_house');
    await store.release(reserved);
    return cardReply(store, await again(), opts.have, ctx.now);
  }

  let result: RoofResult;
  try {
    result = await ctx.lookUp(address, opts.signal);
  } catch (e) {
    const err = e instanceof RoofLookupError ? e : new RoofLookupError('The lookup failed.', 500, 'failed');
    if (!(e instanceof RoofLookupError)) console.error('[roof] the lookup for a job failed', e);
    // Kept, as the tool keeps a failed lookup: Roof Takeoff may have paid Google for it.
    await store.lookupFailed(reserved, err.code, err.message);
    await store.jobFailed(jobId, err.code);
    row = await again();
    return ok({ state: 'failed', stamp: null, failure: { code: err.code, canRetry: (row.retriesLeft ?? 0) > 0 } });
  }
  await store.lookupDone(reserved, result);
  await store.jobDone(jobId, reserved);
  return cardReply(store, await again(), opts.have, ctx.now);
}

// ---------------------------------------------------------------------------------------------
// The store on Supabase
// ---------------------------------------------------------------------------------------------

type Db = Pick<SupabaseClient, 'from' | 'rpc'>;

const VIEW_COLUMNS = 'job_id, status, street, city, state, zip, estimate_lookups, roof_state, lookup_id, stamp, fail_code, auto_used, retries_left';
/** How long a lookup that has not answered counts as running. */
const RUNNING_MS = 2 * 60 * 1000;
const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** A crew_job_roof_view row as the code reads it. */
export function readJobRoofRow(v: unknown): JobRoofRow | null {
  if (!v || typeof v !== 'object') return null;
  const r = v as Record<string, unknown>;
  if (typeof r.job_id !== 'string' || typeof r.status !== 'string') return null;
  const state = r.roof_state;
  return {
    jobId: r.job_id,
    status: r.status,
    street: text(r.street),
    city: text(r.city),
    state: text(r.state),
    zip: text(r.zip),
    estimateLookups: Array.isArray(r.estimate_lookups) ? r.estimate_lookups.filter((x): x is string => typeof x === 'string') : [],
    roofState: state === 'pending' || state === 'done' || state === 'failed' ? state : 'none',
    lookupId: text(r.lookup_id),
    stamp: text(r.stamp),
    failCode: text(r.fail_code),
    autoUsed: r.auto_used === true,
    retriesLeft: typeof r.retries_left === 'number' ? r.retries_left : null,
  };
}

/**
 * `reader`: the caller's own client (row-level rules decide which job they read). `admin`: the
 * service role (the lookups, and which lookup a job shows).
 */
export function supabaseJobRoofStore(reader: Pick<SupabaseClient, 'from'>, admin: Db): JobRoofStore {
  const done = () => admin.from('roof_lookups').select('id, created_at').eq('status', 'done').eq('result->>format', String(RESULT_FORMAT));
  const log = (what: string, error: { message: string } | null) => {
    if (error) console.error(`[roof] ${what}`, error.message);
  };
  return {
    async job(jobId) {
      const { data, error } = await reader.from('crew_job_roof_view').select(VIEW_COLUMNS).eq('job_id', jobId).maybeSingle();
      if (error) throw new Error(error.message);
      return readJobRoofRow(data);
    },
    async finished(ids) {
      const { data, error } = await admin
        .from('roof_lookups')
        .select('id, created_at, pin_lat, matched:result->>address')
        .eq('status', 'done')
        .eq('result->>format', String(RESULT_FORMAT))
        .in('id', [...ids]);
      log('could not read the lookups an estimate used', error);
      return ((data ?? []) as unknown as Array<{ id: string; created_at: string; pin_lat: number | null; matched: string | null }>).map((r) => ({
        id: r.id,
        at: r.created_at,
        matched: r.matched,
        pinned: r.pin_lat !== null,
      }));
    },
    async sameHouse(keys) {
      const rows: Array<{ id: string; created_at: string }> = [];
      for (const column of ['address_key', 'matched_key'] as const) {
        const { data, error } = await done().in(column, [...keys]).order('created_at', { ascending: false }).limit(1);
        log('could not look for a lookup of the same house', error);
        rows.push(...((data ?? []) as Array<{ id: string; created_at: string }>));
      }
      rows.sort((a, b) => b.created_at.localeCompare(a.created_at));
      return rows[0] ? { id: rows[0].id, at: rows[0].created_at } : null;
    },
    async running(keys) {
      // A lookup answers or gives up within 90 s (the routes' limit): an older one was cut off.
      const since = new Date(Date.now() - RUNNING_MS).toISOString();
      const { data, error } = await admin.from('roof_lookups').select('id').eq('status', 'pending').in('address_key', [...keys]).gte('created_at', since).limit(1);
      log('could not look for a lookup running now', error);
      return (data ?? []).length > 0;
    },
    async link(jobId, lookupId, source) {
      const { error } = await admin
        .from('job_roof_lookups')
        .upsert({ job_id: jobId, state: 'done', lookup_id: lookupId, source, fail_code: null, updated_at: new Date().toISOString() }, { onConflict: 'job_id' });
      if (error) throw new Error(error.message);
    },
    async reserve(by, address) {
      const { data, error } = await admin
        .from('roof_lookups')
        .insert({ status: 'pending', created_by: by, address, address_key: addressKey(address) })
        .select('id')
        .single();
      log('could not reserve a lookup', error);
      return (data as { id?: string } | null)?.id ?? null;
    },
    async lookupsLastHour(by) {
      const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
      const { count, error } = await admin.from('roof_lookups').select('id', { count: 'exact', head: true }).eq('created_by', by).gte('created_at', since);
      log('could not count the lookups of the last hour', error);
      return error ? null : (count ?? 0);
    },
    async release(lookupId) {
      const { error } = await admin.from('roof_lookups').delete().eq('id', lookupId).eq('status', 'pending');
      log('could not release a reserved lookup', error);
    },
    async claim(jobId, houseKey, by, retry) {
      const { data, error } = await admin.rpc('job_roof_claim', { p_job: jobId, p_house: houseKey, p_by: by, p_retry: retry });
      if (error) throw new Error(error.message);
      const r = (data ?? {}) as { claimed?: unknown; state?: unknown; retries_left?: unknown };
      return { claimed: r.claimed === true, state: typeof r.state === 'string' ? r.state : undefined, retriesLeft: typeof r.retries_left === 'number' ? r.retries_left : undefined };
    },
    async lookupFailed(lookupId, code, message) {
      const { error } = await admin.from('roof_lookups').update({ status: 'failed', error: `${code}: ${message}`.slice(0, 500) }).eq('id', lookupId);
      log('could not log the failed lookup', error);
    },
    async lookupDone(lookupId, result) {
      await finishLookup(admin, lookupId, result);
    },
    async jobFailed(jobId, code) {
      const { error } = await admin.from('job_roof_lookups').update({ state: 'failed', fail_code: code.slice(0, 40), updated_at: new Date().toISOString() }).eq('job_id', jobId);
      log('could not keep why the lookup of a job failed', error);
    },
    async jobDone(jobId, lookupId) {
      const { error } = await admin
        .from('job_roof_lookups')
        .update({ state: 'done', lookup_id: lookupId, source: 'automatic', fail_code: null, updated_at: new Date().toISOString() })
        .eq('job_id', jobId);
      if (error) throw new Error(error.message);
    },
    async lookup(lookupId) {
      const { data, error } = await admin.from('roof_lookups').select('id, result').eq('id', lookupId).eq('status', 'done').maybeSingle();
      log('could not read the lookup of a job', error);
      const result = (data as { result?: unknown } | null)?.result;
      if (!isRoofResult(result)) return null;
      const { check, choices } = await lookupExtras(admin, lookupId, profileNames(admin));
      return { result: await withPhoto(admin, lookupId, result), choices, check };
    },
  };
}

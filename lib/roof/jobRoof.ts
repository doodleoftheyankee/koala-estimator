// The roof lookup a job's tech sheet shows (app/api/crew/jobs/[id]/roof), decided on the server:
//   (a) the lookup an estimate of the job already used (its roofSources), the newest first, until the
//       same house is looked up again after it: the card then follows the newer lookup. A roof the
//       estimator tapped on the photo stays the job's (the address found another roof then);
//   (b) else the newest finished lookup of the same house by anyone (the address as typed, or as
//       Google matched it: lib/roof/log reuseKeys), so a house the office looked up again shows the
//       newer lookup on the job's card. Google's address counts only with a house number in it (a
//       match to the road alone is every house on it), a lookup someone confirmed for the house
//       next door stays next door's, and two units of one building are two homes (houseMatch);
//   (c) else none yet: the first time anyone opens the sheet with a signal the job's address is
//       looked up once, automatically. The address is the job's own (crew_job_roof_view), never one
//       a request names. The database gives a job one automatic lookup, ever, and never two lookups
//       at once for one job or one house (job_roof_claim); a failed try is remembered, and
//       "Try again" is allowed twice a day. A job finished or cancelled never causes a lookup.
// A lookup saved for the job is shown only while it is of the job's address: once the address is
// corrected, the old house's roof is dropped (standing), and the job is as one with no lookup: its one
// automatic lookup if it still has it, else "Try again".
// The lookup is logged in roof_lookups under the person who opened the sheet and counts toward their
// hourly limit, exactly as a lookup made with the tool (reserved, then counted; released when the
// claim is refused, so nothing is counted for a lookup never made).
// The caller's own client reads the job (the view decides who may: a crew its own crew's jobs); the
// service role reads the lookup and writes the link. No server-only import, so the tests hand it a
// stand-in store.
import type { SupabaseClient } from '@supabase/supabase-js';
import { addressMismatch, addressParts } from './address';
import { buildRoofCard, jobAddressLine, type JobRoofAnswer } from './jobCard';
import { finishLookup, lookupExtras, profileNames, reuseKeys, withPhoto } from './log';
import type { LookupCheck, LookupChoices } from './choices';
import { isRoofResult, lookupAddress, LOOKUPS_PER_HOUR, RESULT_FORMAT, type RoofResult } from './lookup';
import { RoofLookupError } from './takeoff';
import { streetWithUnit, unitOf } from './unit';

/** One job as crew_job_roof_view gives it to the caller. */
export interface JobRoofRow {
  jobId: string;
  status: string;
  /** With the unit of a booking's second address line. */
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

/** A finished lookup, as far as which house it is of. */
export interface FinishedLookup {
  id: string;
  /** When it was made. */
  at: string;
  /** The address as typed; null for a roof tapped on the photo. */
  typed: string | null;
  /** The address Google matched. */
  matched: string | null;
  /** A roof tapped on the photo. */
  pinned: boolean;
  /** Someone said the outline is on the right house. */
  confirmed: boolean;
}

/** The one key of a house: its address as typed, however the ZIP is written (ZIP+4 or five digits). */
export const houseKey = (address: string): string => reuseKeys(address).at(-1)!;

/**
 * Two addresses that name one house or building: a house number and a ZIP in both, and the same
 * number, street and ZIP (whatever unit they name: houseMatch). `whole` is written with commas (the job's, Google's); `typed` may be all on one line.
 */
function sameNumberedHouse(typed: string | null, whole: string | null): boolean {
  if (!typed || !whole) return false;
  const [x, y] = [addressParts(typed), addressParts(whole)];
  return Boolean(x.number && y.number && x.zip && y.zip) && addressMismatch(typed, whole) === null;
}

/** The lookup was typed for this address. */
const typedFor = (address: string, typed: string | null) => !!typed && (houseKey(typed) === houseKey(address) || sameNumberedHouse(typed, address));

/** The unit a lookup is of: the one typed, else the one Google named (Google often names the building only). */
const lookupUnit = (l: Pick<FinishedLookup, 'typed' | 'matched'>) => unitOf(l.typed) ?? unitOf(l.matched);

/**
 * Whether a finished lookup is of the home at this address:
 *  - 'home': it was typed for it, or Google matched it to that very house, and both name the same unit
 *    or neither names one;
 *  - 'building': the same, but only one of the two names a unit, so it may be another unit's: its house
 *    check does not count for the job, and it never takes the place of a lookup of the home itself;
 *  - null: another house, or another unit of the building (each unit is a home of its own).
 * Never by Google's address when that has no house number (Google found only the road), nor when
 * someone confirmed the lookup for another house than the one Google named (the house is then the one
 * they typed: lib/roof/address startAddresses).
 */
export function houseMatch(address: string, l: Pick<FinishedLookup, 'typed' | 'matched' | 'confirmed'>): 'home' | 'building' | null {
  const unit = unitOf(address);
  if (typedFor(address, l.typed)) {
    if (unitOf(l.typed) === unit) return 'home';
  } else {
    if (!sameNumberedHouse(address, l.matched)) return null;
    const m = l.confirmed ? addressMismatch(l.typed, l.matched) : null;
    if (m && (m.fields.includes('number') || m.fields.includes('street'))) return null;
  }
  const theirs = lookupUnit(l);
  if (theirs === unit) return 'home';
  return theirs && unit ? null : 'building';
}

/**
 * Whether a lookup is of another house than the one at this address, as far as the addresses say:
 * another unit, or neither the typed one nor Google's is it and one of them names another. Not known
 * for a tapped roof.
 */
function otherHouse(address: string | null, l: Pick<FinishedLookup, 'typed' | 'matched' | 'pinned'>): boolean {
  if (!address || l.pinned) return false;
  const [unit, theirs] = [unitOf(address), lookupUnit(l)];
  if (unit && theirs && unit !== theirs) return true;
  if (typedFor(address, l.typed) || sameNumberedHouse(address, l.matched)) return false;
  return (!!addressParts(l.typed).number && addressMismatch(l.typed, address) !== null) || addressMismatch(address, l.matched) !== null;
}

export interface JobRoofStore {
  /** The job as the caller may read it, or null (not theirs, or not there). */
  job(jobId: string): Promise<JobRoofRow | null>;
  /** Those of these lookups that are finished and readable by this app. */
  finished(ids: readonly string[]): Promise<FinishedLookup[]>;
  /** The finished lookups with one of these keys (as typed, or as Google matched them), newest first. Throws when they cannot be read. */
  sameHouse(keys: readonly string[]): Promise<FinishedLookup[]>;
  /** Someone is looking the house with this key (houseKey) up right now (this sheet, or the tool). Throws when that cannot be read. */
  running(house: string): Promise<boolean>;
  link(jobId: string, lookupId: string, source: LinkSource): Promise<void>;
  /** Reserves a paid lookup in the caller's name (it counts toward their hourly limit); null when it could not. */
  reserve(by: string, address: string): Promise<string | null>;
  /** The caller's lookups in the last hour, the reserved one included; null when they could not be counted. */
  lookupsLastHour(by: string): Promise<number | null>;
  /** Takes back a reserved lookup that was never made. */
  release(lookupId: string): Promise<void>;
  /** `drop`: the lookup saved for the job that is no longer its (another house's, or one that does not read). */
  claim(jobId: string, house: string, by: string, retry: boolean, drop: string | null): Promise<{ claimed: boolean; state?: string; retriesLeft?: number }>;
  lookupFailed(lookupId: string, code: string, message: string): Promise<void>;
  /** False when it could not be saved. */
  lookupDone(lookupId: string, result: RoofResult): Promise<boolean>;
  jobFailed(jobId: string, code: string): Promise<void>;
  jobDone(jobId: string, lookupId: string): Promise<void>;
  /** A finished lookup with its photo, its saved choices and its house check; null when it cannot be shown. */
  lookup(lookupId: string): Promise<{ result: RoofResult; choices: LookupChoices | null; check: LookupCheck | null; typed: string | null; pinned: boolean } | null>;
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
  if (!lookup) return ok({ state: 'failed', stamp: row.stamp, failure: { code: 'gone', canRetry: (row.retriesLeft ?? 0) > 0 } });
  const address = addressOf(row);
  // An estimate's own lookup of another address than the job's now: "Right house" was said of that one.
  const of = { typed: lookup.typed, matched: lookup.result.address, pinned: lookup.pinned, confirmed: lookup.check !== null };
  const other = otherHouse(address, of);
  // The same building, a unit named on one side only: "Right house" may have been said of another unit.
  // Not so for the estimate's own lookup, checked for this job.
  const unitOpen = !other && !!address && !lookup.pinned && !row.estimateLookups.includes(row.lookupId) && houseMatch(address, of) === 'building';
  const { card, drawing } = buildRoofCard(lookup.result, {
    lookupId: row.lookupId,
    stamp: row.stamp,
    choices: lookup.choices,
    check: other || unitOpen ? null : lookup.check,
    lookedUpFor: other || unitOpen ? lookup.typed : null,
    unitOpen,
    picked: lookup.pinned,
    jobAddress: jobAddressLine(row) || null,
    now,
  });
  return ok({ state: 'done', stamp: row.stamp, card, drawing });
}

/**
 * The job's row as it stands for its address now: a saved lookup that no longer reads, or that is of
 * another house since the address was corrected, is not the job's. A lookup its estimate used stays
 * (the card then says it is of another address), and so does a roof tapped on the photo. The stamp
 * stays, so the phone knows which saved lookup this answer is about and does not ask again for it.
 */
function standing(row: JobRoofRow, linked: FinishedLookup | undefined): JobRoofRow {
  if (row.roofState !== 'done') return row;
  const address = addressOf(row);
  const gone = !linked;
  const moved = !!linked && !linked.pinned && !row.estimateLookups.includes(linked.id) && !!address && !houseMatch(address, linked);
  if (!gone && !moved) return row;
  return { ...row, roofState: row.autoUsed ? 'failed' : 'none', lookupId: null, failCode: gone ? 'gone' : 'address_changed' };
}

/** Where a job with no lookup to show stands. `configured`: the lookup is switched on. */
function waiting(row: JobRoofRow, configured: boolean): JobRoofAnswer {
  const { stamp } = row;
  if (row.roofState === 'pending') return { state: 'looking', stamp: null };
  if (closed(row)) return { state: 'none', stamp };
  if (!addressOf(row)) return { state: 'no_address', stamp };
  if (!configured) return { state: 'not_configured', stamp };
  if (row.roofState === 'failed' || row.autoUsed) {
    return { state: 'failed', stamp, failure: { code: row.failCode ?? 'gone', canRetry: (row.retriesLeft ?? 0) > 0 } };
  }
  return { state: 'none', stamp };
}

/** GET: where the job's roof stands, and its card unless the phone has it. Never looks anything up, never writes. */
export async function readJobRoof(store: JobRoofStore, ctx: Pick<JobRoofContext, 'configured' | 'now'>, jobId: string, have?: string | null): Promise<JobRoofReply> {
  const saved = await store.job(jobId);
  if (!saved) return NOT_YOURS;
  const row = saved.roofState === 'done' && saved.lookupId ? standing(saved, (await store.finished([saved.lookupId]))[0]) : saved;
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
  const saved = await store.job(jobId);
  if (!saved) return NOT_YOURS;
  const again = async () => (await store.job(jobId)) ?? saved;
  const address = addressOf(saved);

  // (a) a lookup the job's estimate used, the newest first; (b) the newest of the same house.
  // The house is found by the job's address, and by the way Google wrote it when Google matched that
  // same house (the tool, opened from the card, looks it up again by Google's address).
  let found: { id: string; source: LinkSource } | null = null;
  const known = [...new Set([...saved.estimateLookups, ...(saved.lookupId ? [saved.lookupId] : [])])];
  const finished = new Map((known.length ? await store.finished(known) : []).map((l) => [l.id, l]));
  const linked = saved.lookupId ? finished.get(saved.lookupId) : undefined;
  const usedId = saved.estimateLookups.find((id) => finished.has(id));
  const used = usedId ? finished.get(usedId)! : null;
  if (used) found = { id: used.id, source: 'estimate' };
  const keys = address ? reuseKeys(address) : [];
  const google = (used ?? linked)?.matched ?? null;
  if (address && google && sameNumberedHouse(address, google)) keys.push(...reuseKeys(google));
  /** The newest finished lookup of the job's home; with none, the newest of its building that may be another unit's. */
  const sameHouse = async () => {
    if (!address) return null;
    const all = (await store.sameHouse([...new Set(keys)])).map((l) => ({ ...l, match: houseMatch(address, l) }));
    return all.find((l) => l.match === 'home') ?? all.find((l) => l.match === 'building') ?? null;
  };
  if (!used?.pinned) {
    const same = await sameHouse();
    // Newer than the one the estimate used, and of the very home; or that one is of another address than the job's now.
    if (same && same.id !== used?.id && (!used || (same.match === 'home' && Date.parse(same.at) > Date.parse(used.at)) || otherHouse(address, used))) found = { id: same.id, source: 'same_house' };
  }
  if (found) {
    if (saved.lookupId === found.id && saved.roofState === 'done') return cardReply(store, saved, opts.have, ctx.now);
    await store.link(jobId, found.id, found.source);
    return cardReply(store, await again(), opts.have, ctx.now);
  }
  const row = standing(saved, linked);
  if (row.roofState === 'done') return cardReply(store, row, opts.have, ctx.now);

  // (c) none yet. Nothing below runs for a lookup already running, a job finished or cancelled, a
  // job with no full address, a lookup switched off, or a failed try nobody asked to try again.
  const retry = opts.retry === true && row.autoUsed;
  const state = waiting(row, ctx.configured);
  if (state.state !== 'none' && !(state.state === 'failed' && retry && state.failure?.canRetry)) return ok(state);
  if (closed(row) || !address) return ok(state);

  // Someone is looking this house up right now, with the tool or from another job: wait for theirs.
  const house = houseKey(address);
  if (await store.running(house)) return ok({ state: 'looking', stamp: null });

  const reserved = await store.reserve(ctx.userId, address);
  if (!reserved) return { status: 500, body: { error: 'Could not start the roof lookup.' } };
  const lastHour = await store.lookupsLastHour(ctx.userId);
  if (lastHour === null || lastHour > LOOKUPS_PER_HOUR) {
    await store.release(reserved);
    return ok({ state: 'busy', stamp: row.stamp });
  }
  // The lookup saved for the job that is no longer its own (standing), let go of by the claim.
  const drop = saved.roofState === 'done' ? saved.lookupId : null;
  const claim = await store.claim(jobId, house, ctx.userId, retry, drop);
  if (!claim.claimed) {
    await store.release(reserved);
    if (claim.state === 'done') return cardReply(store, await again(), opts.have, ctx.now);
    if (claim.state === 'pending') return ok({ state: 'looking', stamp: null });
    const code = (drop ? row.failCode : (await again()).failCode) ?? 'gone';
    return ok({ state: 'failed', stamp: row.stamp, failure: { code, canRetry: (claim.retriesLeft ?? 0) > 0 } });
  }

  // This job now holds the house. A lookup of it that finished since the check above (another job's:
  // it was saved before it let the house go) is the job's, not paid for a second time.
  let justDone: Awaited<ReturnType<typeof sameHouse>>;
  try {
    justDone = await sameHouse();
  } catch (e) {
    // Not known whether one finished: never paid for on a guess. The job is let go of at once, with "Try again".
    console.error('[roof] the last check before a lookup for a job failed', e);
    await store.release(reserved);
    await store.jobFailed(jobId, 'failed');
    return ok({ state: 'failed', stamp: null, failure: { code: 'failed', canRetry: ((await again()).retriesLeft ?? 0) > 0 } });
  }
  if (justDone) {
    await store.link(jobId, justDone.id, 'same_house');
    await store.release(reserved);
    return cardReply(store, await again(), opts.have, ctx.now);
  }

  const failed = async (code: string, message: string) => {
    // Kept, as the tool keeps a failed lookup: Roof Takeoff may have paid Google for it.
    await store.lookupFailed(reserved, code, message);
    await store.jobFailed(jobId, code);
    return ok({ state: 'failed', stamp: null, failure: { code, canRetry: ((await again()).retriesLeft ?? 0) > 0 } });
  };
  let result: RoofResult;
  try {
    result = await ctx.lookUp(address, opts.signal);
  } catch (e) {
    if (!(e instanceof RoofLookupError)) console.error('[roof] the lookup for a job failed', e);
    return e instanceof RoofLookupError ? failed(e.code, e.message) : failed('failed', 'The lookup failed.');
  }
  if (!(await store.lookupDone(reserved, result))) return failed('not_saved', 'The lookup could not be saved.');
  await store.jobDone(jobId, reserved);
  return cardReply(store, await again(), opts.have, ctx.now);
}

// ---------------------------------------------------------------------------------------------
// The store on Supabase
// ---------------------------------------------------------------------------------------------

type Db = Pick<SupabaseClient, 'from' | 'rpc'>;

const VIEW_COLUMNS = 'job_id, status, street, street2, city, state, zip, estimate_lookups, roof_state, lookup_id, stamp, fail_code, auto_used, retries_left';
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
    street: streetWithUnit(text(r.street), text(r.street2)),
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
  const done = () => admin.from('roof_lookups').select('id, created_at, address, pin_lat, confirmed_at, matched:result->>address').eq('status', 'done').eq('result->>format', String(RESULT_FORMAT));
  type DoneRow = { id: string; created_at: string; address: string | null; pin_lat: number | null; confirmed_at: string | null; matched: string | null };
  const read = (data: unknown): FinishedLookup[] =>
    ((data ?? []) as DoneRow[]).map((r) => ({ id: r.id, at: r.created_at, typed: r.address, matched: r.matched, pinned: r.pin_lat !== null, confirmed: r.confirmed_at !== null }));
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
      const { data, error } = await done().in('id', [...ids]);
      // Not "none": a read that failed must not make a saved lookup look gone.
      if (error) throw new Error(error.message);
      return read(data);
    },
    async sameHouse(keys) {
      const rows = new Map<string, FinishedLookup>();
      for (const column of ['address_key', 'matched_key'] as const) {
        const { data, error } = await done().in(column, [...keys]).order('created_at', { ascending: false }).limit(20);
        // Not "none": the job would then pay for a lookup of a house that has one.
        if (error) throw new Error(error.message);
        for (const l of read(data)) rows.set(l.id, l);
      }
      return [...rows.values()].sort((a, b) => b.at.localeCompare(a.at));
    },
    async running(house) {
      // A lookup answers or gives up within 90 s (the routes' limit): an older one was cut off. Every
      // one running now is compared here (a few at most): the tool keeps the address as it was typed.
      const since = new Date(Date.now() - RUNNING_MS).toISOString();
      const { data, error } = await admin.from('roof_lookups').select('address').eq('status', 'pending').not('address', 'is', null).gte('created_at', since).limit(500);
      // Not "none running", for the same reason.
      if (error) throw new Error(error.message);
      return ((data ?? []) as Array<{ address: string }>).some((r) => houseKey(r.address) === house);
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
        .insert({ status: 'pending', created_by: by, address, address_key: houseKey(address) })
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
    async claim(jobId, house, by, retry, drop) {
      const { data, error } = await admin.rpc('job_roof_claim', { p_job: jobId, p_house: house, p_by: by, p_retry: retry, p_drop: drop });
      if (error) throw new Error(error.message);
      const r = (data ?? {}) as { claimed?: unknown; state?: unknown; retries_left?: unknown };
      return { claimed: r.claimed === true, state: typeof r.state === 'string' ? r.state : undefined, retriesLeft: typeof r.retries_left === 'number' ? r.retries_left : undefined };
    },
    async lookupFailed(lookupId, code, message) {
      const { error } = await admin.from('roof_lookups').update({ status: 'failed', error: `${code}: ${message}`.slice(0, 500) }).eq('id', lookupId);
      log('could not log the failed lookup', error);
    },
    async lookupDone(lookupId, result) {
      return finishLookup(admin, lookupId, result);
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
      const { data, error } = await admin.from('roof_lookups').select('id, address, pin_lat, result').eq('id', lookupId).eq('status', 'done').maybeSingle();
      log('could not read the lookup of a job', error);
      const row = data as { address: string | null; pin_lat: number | null; result?: unknown } | null;
      const result = row?.result;
      if (!row || !isRoofResult(result)) return null;
      const { check, choices } = await lookupExtras(admin, lookupId, profileNames(admin));
      return { result: await withPhoto(admin, lookupId, result), choices, check, typed: row.address, pinned: row.pin_lat !== null };
    },
  };
}

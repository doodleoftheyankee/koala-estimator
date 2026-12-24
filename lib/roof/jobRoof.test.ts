// Which roof lookup a job's tech sheet shows, and when the server pays for one. The store is a
// stand-in that keeps the database's rules (job_roof_claim: one automatic lookup per job ever, one
// at a time per job and per house, Try again twice a day; tests/sql/9k_crew_app_roof_sheet.test.sql
// proves those on Postgres). Roof Takeoff is a stand-in that counts its paid calls. Made-up addresses.
import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import fixture from './__fixtures__/takeoff.json';
import { ensureJobRoof, houseKey, readJobRoof, readJobRoofRow, supabaseJobRoofStore, type FinishedLookup, type JobRoofRow, type JobRoofStore, type LinkSource } from './jobRoof';
import { ROOF_RETRIES_A_DAY, roofToolHref } from './jobCard';
import { addressKey, compactTakeoff, LOOKUPS_PER_HOUR, takeoffSchema, type RoofResult } from './lookup';
import { RoofLookupError } from './takeoff';

const RESULT: RoofResult = compactTakeoff(takeoffSchema.parse(structuredClone(fixture)));
const ADDRESS = '4 Gable Test Ln, Newark, DE 19711';

interface Link {
  state: 'none' | 'pending' | 'done' | 'failed';
  lookupId: string | null;
  source: LinkSource | null;
  houseKey: string | null;
  autoUsed: boolean;
  retries: number;
  failCode: string | null;
}
interface Lookup {
  id: string;
  by: string;
  status: 'pending' | 'done' | 'failed';
  addressKey: string;
  createdAt: number;
  result?: RoofResult;
  /** The address Google matched, as its key and as Google writes it. */
  matchedKey?: string;
  matched?: string;
  /** A roof tapped on the photo, not an address. */
  pinned?: boolean;
  /** The address as typed (default: the job's of these tests). */
  typed?: string;
  /** Someone said "Right house" on it. */
  confirmed?: boolean;
  /** Saved in a form this app no longer reads. */
  unreadable?: boolean;
}

/** A small database: jobs the caller may read, lookups, and which lookup each job shows. */
function world(jobs: Array<Partial<JobRoofRow> & { jobId: string }>) {
  const links = new Map<string, Link>();
  const lookups: Lookup[] = [];
  let clock = 0;
  const at = (l: Lookup) => new Date(Date.UTC(2026, 11, 1) + l.createdAt * 60_000).toISOString();
  const readable = (l: Lookup) => l.status === 'done' && !l.unreadable;
  const typedOf = (l: Lookup) => (l.pinned ? null : (l.typed ?? l.addressKey));
  const said = (l: Lookup): FinishedLookup => ({ id: l.id, at: at(l), typed: typedOf(l), matched: l.matched ?? null, pinned: l.pinned === true, confirmed: l.confirmed === true });
  const rowOf = (jobId: string): JobRoofRow | null => {
    const j = jobs.find((x) => x.jobId === jobId);
    if (!j) return null;
    const l = links.get(jobId);
    const shown = l?.state === 'done' && l.lookupId ? lookups.find((x) => x.id === l.lookupId && x.status === 'done') : undefined;
    return {
      status: 'scheduled',
      street: '4 Gable Test Ln',
      city: 'Newark',
      state: 'DE',
      zip: '19711',
      estimateLookups: [],
      ...j,
      roofState: !l ? 'none' : l.state === 'done' && !shown ? 'none' : l.state,
      lookupId: shown?.id ?? null,
      stamp: shown ? `${shown.id}:v1${j.street && j.street !== '4 Gable Test Ln' ? `:${j.street}` : ''}` : null,
      failCode: l?.failCode ?? null,
      autoUsed: l?.autoUsed ?? false,
      retriesLeft: l?.autoUsed ? Math.max(0, ROOF_RETRIES_A_DAY - l.retries) : null,
    };
  };
  const link = (jobId: string) => links.get(jobId) ?? links.set(jobId, { state: 'none', lookupId: null, source: null, houseKey: null, autoUsed: false, retries: 0, failCode: null }).get(jobId)!;
  const store: JobRoofStore = {
    job: async (jobId) => rowOf(jobId),
    finished: async (ids) => lookups.filter((l) => ids.includes(l.id) && readable(l)).map(said),
    sameHouse: async (keys) =>
      lookups.filter((x) => readable(x) && (keys.includes(x.addressKey) || (!!x.matchedKey && keys.includes(x.matchedKey)))).sort((a, b) => b.createdAt - a.createdAt).map(said),
    running: async (house) => lookups.some((l) => l.status === 'pending' && houseKey(typedOf(l)!) === house),
    link: async (jobId, lookupId, source) => void Object.assign(link(jobId), { state: 'done', lookupId, source, failCode: null }),
    reserve: async (by, address) => {
      const id = `l-${lookups.length + 1}`;
      lookups.push({ id, by, status: 'pending', typed: address, addressKey: houseKey(address), createdAt: ++clock });
      return id;
    },
    lookupsLastHour: async (by) => lookups.filter((l) => l.by === by).length,
    release: async (id) => void lookups.splice(lookups.findIndex((l) => l.id === id && l.status === 'pending'), 1),
    claim: async (jobId, house, _by, retry, drop) => {
      const l = link(jobId);
      if (l.state === 'pending') return { claimed: false, state: 'pending' };
      if (l.state === 'done' && l.lookupId && l.lookupId !== drop && lookups.some((x) => x.id === l.lookupId && x.status === 'done')) return { claimed: false, state: 'done' };
      if (l.autoUsed && (!retry || l.retries >= ROOF_RETRIES_A_DAY)) return { claimed: false, state: 'failed', retriesLeft: Math.max(0, ROOF_RETRIES_A_DAY - l.retries) };
      if ([...links.values()].some((x) => x !== l && x.state === 'pending' && x.houseKey === house)) return { claimed: false, state: 'pending' };
      if (l.autoUsed) l.retries += 1;
      Object.assign(l, { state: 'pending', houseKey: house, lookupId: null, autoUsed: true, failCode: null });
      return { claimed: true };
    },
    lookupFailed: async (id) => void (lookups.find((l) => l.id === id)!.status = 'failed'),
    lookupDone: async (id, result) => {
      if (w.failSaves) return false;
      Object.assign(lookups.find((l) => l.id === id)!, { status: 'done', result, matched: result.address });
      return true;
    },
    jobFailed: async (jobId, code) => void Object.assign(link(jobId), { state: 'failed', failCode: code }),
    jobDone: async (jobId, lookupId) => void Object.assign(link(jobId), { state: 'done', lookupId, source: 'automatic', failCode: null }),
    lookup: async (id) => {
      const l = lookups.find((x) => x.id === id);
      if (!l || !readable(l)) return null;
      const check = l.confirmed ? { at: '2026-12-20T14:00:00.000Z', by: 'u-est', byName: 'Pat' } : null;
      return { result: l.result ?? { ...RESULT, address: l.matched ?? RESULT.address }, choices: null, check, typed: typedOf(l), pinned: l.pinned === true };
    },
  };
  const w = { failSaves: false, store, links, lookups, addLookup: (l: Partial<Lookup> & { id: string }) => lookups.push({ by: 'u-est', status: 'done', addressKey: addressKey(ADDRESS), createdAt: ++clock, ...l }) };
  return w;
}

/** Roof Takeoff, counting what it is paid for. `gate`: held until the test lets it answer. */
function takeoff(answer: () => Promise<RoofResult> = async () => RESULT) {
  const paid: string[] = [];
  return { paid, lookUp: (address: string) => (paid.push(address), answer()) };
}
const ctx = (t: ReturnType<typeof takeoff>, userId = 'u-crew', configured = true) => ({ userId, configured, lookUp: t.lookUp, now: new Date('2026-12-23T15:00:00Z') });
const stateOf = (r: Awaited<ReturnType<typeof ensureJobRoof>>) => (r.status === 200 ? r.body.state : `http ${r.status}`);

describe('the roof lookup of a job', () => {
  it('is looked up once, automatically, the first time the sheet is opened, at the job’s own address', async () => {
    const w = world([{ jobId: 'j1' }]);
    const t = takeoff();
    const r = await ensureJobRoof(w.store, ctx(t), 'j1');
    expect(stateOf(r)).toBe('done');
    expect(t.paid).toEqual([ADDRESS]);
    expect(r.status === 200 && r.body.card?.figures.atticFloorSqft).toBe(1450);
    expect(w.links.get('j1')).toMatchObject({ state: 'done', source: 'automatic', autoUsed: true });
    // Every later open shows the same saved lookup, and pays nothing.
    const later = await ensureJobRoof(w.store, ctx(t, 'u-other'), 'j1', { have: r.status === 200 ? r.body.stamp : null });
    expect(later.status === 200 && later.body).toEqual({ state: 'done', stamp: 'l-1:v1', unchanged: true });
    expect(t.paid).toHaveLength(1);
  });

  it('two phones opening the sheet together, a double tap, a retry: one paid call', async () => {
    const w = world([{ jobId: 'j1' }]);
    let release!: (r: RoofResult) => void;
    const t = takeoff(() => new Promise((resolve) => (release = resolve)));
    const first = ensureJobRoof(w.store, ctx(t, 'u-a'), 'j1');
    await new Promise((r) => setTimeout(r, 0));
    const second = await ensureJobRoof(w.store, ctx(t, 'u-b'), 'j1');
    const third = await ensureJobRoof(w.store, ctx(t, 'u-b'), 'j1', { retry: true });
    expect([stateOf(second), stateOf(third)]).toEqual(['looking', 'looking']);
    release(RESULT);
    expect(stateOf(await first)).toBe('done');
    expect(t.paid).toHaveLength(1);
    // The phones that waited pay nothing when they ask again, and nothing was counted against them.
    expect(stateOf(await ensureJobRoof(w.store, ctx(t, 'u-b'), 'j1'))).toBe('done');
    expect(t.paid).toHaveLength(1);
    expect(w.lookups.filter((l) => l.by === 'u-b')).toHaveLength(0);
  });

  it('never two lookups of one house at once: a second job there waits, then shows the same lookup free', async () => {
    const w = world([{ jobId: 'j1' }, { jobId: 'j2' }]);
    let release!: (r: RoofResult) => void;
    const t = takeoff(() => new Promise((resolve) => (release = resolve)));
    const first = ensureJobRoof(w.store, ctx(t), 'j1');
    await new Promise((r) => setTimeout(r, 0));
    expect(stateOf(await ensureJobRoof(w.store, ctx(t), 'j2'))).toBe('looking');
    release(RESULT);
    await first;
    expect(stateOf(await ensureJobRoof(w.store, ctx(t), 'j2'))).toBe('done');
    expect(t.paid).toHaveLength(1);
    expect(w.links.get('j2')).toMatchObject({ source: 'same_house', autoUsed: false });
  });

  it('shows the lookup an estimate of the job used, the newest first, without paying', async () => {
    const w = world([{ jobId: 'j1', estimateLookups: ['l-new', 'l-gone', 'l-old'] }]);
    w.addLookup({ id: 'l-old' });
    w.addLookup({ id: 'l-new', addressKey: 'another way to write it' });
    const t = takeoff();
    const r = await ensureJobRoof(w.store, ctx(t), 'j1');
    expect(r.status === 200 && r.body.card?.lookupId).toBe('l-new');
    expect(w.links.get('j1')).toMatchObject({ source: 'estimate', lookupId: 'l-new', autoUsed: false });
    expect(t.paid).toEqual([]);
  });

  it('else the newest finished lookup of the same house by anyone, and follows a newer one', async () => {
    const w = world([{ jobId: 'j1' }]);
    w.addLookup({ id: 'l-a', by: 'u-est' });
    const t = takeoff();
    const r = await ensureJobRoof(w.store, ctx(t), 'j1');
    expect(r.status === 200 && r.body.card?.lookupId).toBe('l-a');
    expect(w.links.get('j1')).toMatchObject({ source: 'same_house', autoUsed: false });
    // The office looks the house up again with the tool: the job's card follows the newer lookup.
    w.addLookup({ id: 'l-b', by: 'u-office' });
    const again = await ensureJobRoof(w.store, ctx(t), 'j1', { have: 'l-a:v1' });
    expect(again.status === 200 && again.body.card?.lookupId).toBe('l-b');
    expect(t.paid).toEqual([]);
  });

  it('a house looked up again after the estimate used its lookup: the card follows the newer one', async () => {
    const w = world([{ jobId: 'j1', estimateLookups: ['l-used'] }]);
    w.addLookup({ id: 'l-older' });
    w.addLookup({ id: 'l-used' });
    const t = takeoff();
    const first = await ensureJobRoof(w.store, ctx(t), 'j1');
    expect(first.status === 200 && first.body.card?.lookupId).toBe('l-used');
    w.addLookup({ id: 'l-again', by: 'u-office' });
    const r = await ensureJobRoof(w.store, ctx(t), 'j1');
    expect(r.status === 200 && r.body.card?.lookupId).toBe('l-again');
    expect(w.links.get('j1')).toMatchObject({ source: 'same_house', autoUsed: false });
    expect(t.paid).toEqual([]);
  });

  it('a roof the estimator tapped on the photo stays the job’s: an address lookup may be the house next door', async () => {
    const w = world([{ jobId: 'j1', estimateLookups: ['l-tapped'] }]);
    w.addLookup({ id: 'l-tapped', addressKey: '', pinned: true });
    w.addLookup({ id: 'l-address' });
    const r = await ensureJobRoof(w.store, ctx(takeoff()), 'j1');
    expect(r.status === 200 && r.body.card?.lookupId).toBe('l-tapped');
  });

  it('follows a new lookup made from Google’s spelling of the same address, never one of another house', async () => {
    const google = '4 Gable Test Lane, Newark, DE 19711, USA';
    const w = world([{ jobId: 'j1' }]);
    w.addLookup({ id: 'l-a', matched: google, matchedKey: '4 gable test lane newark de 19711' });
    const t = takeoff();
    await ensureJobRoof(w.store, ctx(t), 'j1');
    // "Open in Roof lookup", then Look up again: the tool asks for the address as Google wrote it.
    w.addLookup({ id: 'l-b', addressKey: addressKey(google), matchedKey: '4 gable test lane newark de 19711' });
    const r = await ensureJobRoof(w.store, ctx(t), 'j1');
    expect(r.status === 200 && r.body.card?.lookupId).toBe('l-b');
    // Google matched another house than the job's: lookups of that other house are not this job's.
    const x = world([{ jobId: 'j1' }]);
    x.addLookup({ id: 'l-a', matched: '40 Gable Test Ln, Newark, DE 19711, USA', matchedKey: '40 gable test ln newark de 19711' });
    await ensureJobRoof(x.store, ctx(t), 'j1');
    x.addLookup({ id: 'l-next-door', addressKey: '40 gable test ln newark de 19711' });
    const y = await ensureJobRoof(x.store, ctx(t), 'j1');
    expect(y.status === 200 && y.body.card?.lookupId).toBe('l-a');
    expect(t.paid).toEqual([]);
  });

  it('a lookup of the house that finished between the check and the claim is shown, not paid for again', async () => {
    const w = world([{ jobId: 'j1' }]);
    const t = takeoff();
    const claim = w.store.claim;
    w.store.claim = async (...a) => {
      w.addLookup({ id: 'l-just-done', by: 'u-other' });
      return claim(...a);
    };
    const r = await ensureJobRoof(w.store, ctx(t), 'j1');
    expect(r.status === 200 && r.body.card?.lookupId).toBe('l-just-done');
    expect(t.paid).toEqual([]);
    expect(w.lookups.filter((l) => l.by === 'u-crew')).toHaveLength(0);
  });

  it('when whether the house was looked up, or is being looked up, cannot be read, nothing is paid, reserved or used up', async () => {
    for (const read of ['sameHouse', 'running'] as const) {
      const w = world([{ jobId: 'j1' }]);
      const t = takeoff();
      const works = w.store[read];
      w.store[read] = async () => {
        throw new Error('statement timeout');
      };
      await expect(ensureJobRoof(w.store, ctx(t), 'j1')).rejects.toThrow('statement timeout');
      expect([t.paid, w.lookups, w.links.get('j1')]).toEqual([[], [], undefined]);
      // The next open, with the database back, still has the job's one automatic lookup.
      Object.assign(w.store, { [read]: works });
      expect(stateOf(await ensureJobRoof(w.store, ctx(t), 'j1'))).toBe('done');
      expect(t.paid).toHaveLength(1);
    }
  });

  it('the last check before paying cannot be read: not paid, not counted, and Try again is offered', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const w = world([{ jobId: 'j1' }]);
    const t = takeoff();
    const works = w.store.sameHouse;
    let asked = 0;
    w.store.sameHouse = async (keys) => {
      if (++asked === 2) throw new Error('statement timeout');
      return works(keys);
    };
    const r = await ensureJobRoof(w.store, ctx(t), 'j1');
    expect(r.status === 200 && r.body).toEqual({ state: 'failed', stamp: null, failure: { code: 'failed', canRetry: true } });
    expect([t.paid, w.lookups]).toEqual([[], []]);
    expect(stateOf(await ensureJobRoof(w.store, ctx(t), 'j1', { retry: true }))).toBe('done');
    expect(t.paid).toHaveLength(1);
    expect(logged).toHaveBeenCalledOnce();
    logged.mockRestore();
  });

  it('while someone looks the same house up with the tool, the sheet waits for that lookup', async () => {
    const w = world([{ jobId: 'j1' }]);
    w.addLookup({ id: 'l-tool', by: 'u-office', status: 'pending' });
    const t = takeoff();
    expect(stateOf(await ensureJobRoof(w.store, ctx(t), 'j1'))).toBe('looking');
    expect(w.links.get('j1')?.autoUsed ?? false).toBe(false);
    w.lookups[0]!.status = 'done';
    expect(stateOf(await ensureJobRoof(w.store, ctx(t), 'j1'))).toBe('done');
    expect(t.paid).toEqual([]);
  });

  it('remembers a failed try: the sheet never pays again by being opened, and Try again is allowed twice a day', async () => {
    const w = world([{ jobId: 'j1' }]);
    const t = takeoff(async () => {
      throw new RoofLookupError("Google couldn't find that address.", 404, 'not_found');
    });
    const r = await ensureJobRoof(w.store, ctx(t), 'j1');
    expect(r.status === 200 && r.body).toEqual({ state: 'failed', stamp: null, failure: { code: 'not_found', canRetry: true } });
    expect(t.paid).toHaveLength(1);
    for (let i = 0; i < 3; i++) expect(stateOf(await ensureJobRoof(w.store, ctx(t, `u-${i}`), 'j1'))).toBe('failed');
    expect(t.paid).toHaveLength(1);
    const read = await readJobRoof(w.store, { configured: true }, 'j1');
    expect(read.status === 200 && read.body.failure).toEqual({ code: 'not_found', canRetry: true });
    // Try again: twice, then no more today.
    await ensureJobRoof(w.store, ctx(t), 'j1', { retry: true });
    const second = await ensureJobRoof(w.store, ctx(t), 'j1', { retry: true });
    expect(second.status === 200 && second.body.failure).toEqual({ code: 'not_found', canRetry: false });
    expect(t.paid).toHaveLength(3);
    await ensureJobRoof(w.store, ctx(t), 'j1', { retry: true });
    expect(t.paid).toHaveLength(3);
    expect(w.lookups.filter((l) => l.status === 'failed')).toHaveLength(3);
  });

  it('Try again on a job that never had its automatic lookup is that one automatic lookup', async () => {
    const w = world([{ jobId: 'j1' }]);
    const t = takeoff();
    expect(stateOf(await ensureJobRoof(w.store, ctx(t), 'j1', { retry: true }))).toBe('done');
    expect(w.links.get('j1')).toMatchObject({ autoUsed: true, retries: 0 });
  });

  it('never looks up a job finished or cancelled: it shows a saved lookup, else a plain line', async () => {
    const w = world([{ jobId: 'j-done', status: 'completed' }, { jobId: 'j-off', status: 'cancelled' }, { jobId: 'j-had', status: 'completed', zip: '19702' }]);
    const t = takeoff();
    expect(stateOf(await ensureJobRoof(w.store, ctx(t), 'j-done'))).toBe('none');
    expect(stateOf(await ensureJobRoof(w.store, ctx(t), 'j-off', { retry: true }))).toBe('none');
    w.addLookup({ id: 'l-had', addressKey: addressKey('4 Gable Test Ln, Newark, DE 19702') });
    expect(stateOf(await ensureJobRoof(w.store, ctx(t), 'j-had'))).toBe('done');
    expect(t.paid).toEqual([]);
    expect(w.lookups.filter((l) => l.status !== 'done')).toHaveLength(0);
  });

  it('a job with no usable address: no call, and the card says the address is missing', async () => {
    const w = world([{ jobId: 'j1', street: null }, { jobId: 'j2', state: null }, { jobId: 'j3', zip: 'n/a' }]);
    const t = takeoff();
    for (const id of ['j1', 'j2', 'j3']) expect(stateOf(await ensureJobRoof(w.store, ctx(t), id, { retry: true }))).toBe('no_address');
    expect(t.paid).toEqual([]);
    expect(w.links.size).toBe(0);
  });

  it('with the lookup switched off: no call, nothing remembered, the sheet says so', async () => {
    const w = world([{ jobId: 'j1' }]);
    const t = takeoff();
    expect(stateOf(await ensureJobRoof(w.store, ctx(t, 'u-crew', false), 'j1'))).toBe('not_configured');
    expect(stateOf(await readJobRoof(w.store, { configured: false }, 'j1'))).toBe('not_configured');
    expect(t.paid).toEqual([]);
    expect(w.links.size).toBe(0);
    // A saved lookup still shows.
    w.addLookup({ id: 'l-a' });
    expect(stateOf(await ensureJobRoof(w.store, ctx(t, 'u-crew', false), 'j1'))).toBe('done');
  });

  it('counts toward the caller’s hourly limit like any lookup, and never past it', async () => {
    const w = world([{ jobId: 'j1' }]);
    for (let i = 0; i < LOOKUPS_PER_HOUR; i++) w.addLookup({ id: `l-had-${i}`, by: 'u-crew', addressKey: `house ${i}` });
    const t = takeoff();
    expect(stateOf(await ensureJobRoof(w.store, ctx(t), 'j1'))).toBe('busy');
    expect(t.paid).toEqual([]);
    // Nothing was spent, so nothing is remembered: the job still has its automatic lookup.
    expect(w.links.get('j1')?.autoUsed ?? false).toBe(false);
    expect(w.lookups.filter((l) => l.by === 'u-crew')).toHaveLength(LOOKUPS_PER_HOUR);
    // Someone under the limit opens it: looked up, in their name.
    expect(stateOf(await ensureJobRoof(w.store, ctx(t, 'u-office'), 'j1'))).toBe('done');
    expect(w.lookups.at(-1)).toMatchObject({ by: 'u-office', status: 'done' });
  });

  it('a job the caller cannot read is not there: nothing is looked up, nothing is said about it', async () => {
    const w = world([{ jobId: 'j1' }]);
    const t = takeoff();
    const r = await ensureJobRoof(w.store, ctx(t), 'j-of-another-crew');
    expect(r).toEqual({ status: 404, body: { error: 'This job is not on your list.' } });
    expect((await readJobRoof(w.store, { configured: true }, 'j-of-another-crew')).status).toBe(404);
    expect(t.paid).toEqual([]);
  });

  it('reading (GET) never looks anything up and never writes', async () => {
    const w = world([{ jobId: 'j1' }]);
    expect(stateOf(await readJobRoof(w.store, { configured: true }, 'j1'))).toBe('none');
    expect(w.links.size).toBe(0);
    expect(w.lookups).toHaveLength(0);
  });
});

describe('whose house a saved lookup is', () => {
  const OLD = '4 Gable Test Ln, Newark, DE 19711';
  const NEW = '77 Other Test Rd';
  const cardOf = (r: Awaited<ReturnType<typeof ensureJobRoof>>) => (r.status === 200 ? r.body.card : undefined);
  const lookupAt = (typed: string, matched: string) => ({ typed, addressKey: addressKey(typed), matched, matchedKey: addressKey(matched.replace(/, USA$/, '')) });

  it('the address corrected after a free link: the old house is not shown, the new one has its automatic lookup', async () => {
    const jobs = [{ jobId: 'j1', street: '4 Gable Test Ln' }];
    const w = world(jobs);
    w.addLookup({ id: 'l-old', ...lookupAt(OLD, `${OLD}, USA`), confirmed: true });
    const t = takeoff(async () => ({ ...RESULT, address: '77 Other Test Rd, Newark, DE 19711, USA' }));
    expect(cardOf(await ensureJobRoof(w.store, ctx(t), 'j1'))?.lookupId).toBe('l-old');
    jobs[0]!.street = NEW;
    // Only reading says there is none yet: never the old house.
    expect(stateOf(await readJobRoof(w.store, { configured: true }, 'j1', 'an old stamp'))).toBe('none');
    const r = await ensureJobRoof(w.store, ctx(t), 'j1');
    expect(cardOf(r)?.lookupId).not.toBe('l-old');
    expect(t.paid).toEqual(['77 Other Test Rd, Newark, DE 19711']);
    expect(cardOf(r)?.address).toBe('77 Other Test Rd, Newark, DE 19711, USA');
  });

  it('the address corrected after the automatic lookup: says so, and Try again looks the new address up, within the limit', async () => {
    const jobs = [{ jobId: 'j1', street: '4 Gable Test Ln' }];
    const w = world(jobs);
    const t = takeoff(async () => ({ ...RESULT, address: `${OLD}, USA` }));
    await ensureJobRoof(w.store, ctx(t), 'j1');
    jobs[0]!.street = NEW;
    const r = await ensureJobRoof(w.store, ctx(t), 'j1');
    expect(r.status === 200 && r.body).toMatchObject({ state: 'failed', failure: { code: 'address_changed', canRetry: true } });
    expect(t.paid).toHaveLength(1);
    const again = await ensureJobRoof(w.store, ctx(t), 'j1', { retry: true });
    expect(stateOf(again)).toBe('done');
    expect(t.paid).toEqual([OLD, '77 Other Test Rd, Newark, DE 19711']);
    expect(w.links.get('j1')).toMatchObject({ autoUsed: true, retries: 1 });
  });

  it('the same house written another way keeps its lookup', async () => {
    const jobs = [{ jobId: 'j1', street: '4 Gable Test Ln' }];
    const w = world(jobs);
    const t = takeoff(async () => ({ ...RESULT, address: `${OLD}, USA` }));
    await ensureJobRoof(w.store, ctx(t), 'j1');
    jobs[0]!.street = '4 Gable Test Lane';
    expect(stateOf(await ensureJobRoof(w.store, ctx(t), 'j1'))).toBe('done');
    expect(t.paid).toHaveLength(1);
  });

  it('an estimate’s own lookup of the old address stays, but never as the checked house', async () => {
    const w = world([{ jobId: 'j1', street: NEW, estimateLookups: ['l-old'] }]);
    w.addLookup({ id: 'l-old', ...lookupAt(OLD, `${OLD}, USA`), confirmed: true });
    const card = cardOf(await ensureJobRoof(w.store, ctx(takeoff()), 'j1'));
    expect(card?.lookupId).toBe('l-old');
    expect(card?.house).toMatchObject({ checked: false, found: false });
    expect(card?.confidence.reasons[0]).toBe('Google found 4 Gable Test Ln, not 77 Other Test Rd.');
  });

  it('Google matched only the road: a lookup of another house on that road is never this job’s', async () => {
    const road = { matched: 'Elkton Rd, Newark, DE 19711, USA', matchedKey: 'elkton rd newark de 19711' };
    const w = world([{ jobId: 'j1', street: '878 Elkton Rd' }]);
    w.addLookup({ id: 'l-878', typed: '878 Elkton Rd, Newark, DE 19711', addressKey: '878 elkton rd newark de 19711', ...road });
    const t = takeoff();
    expect(cardOf(await ensureJobRoof(w.store, ctx(t), 'j1'))?.lookupId).toBe('l-878');
    w.addLookup({ id: 'l-900', typed: '900 Elkton Rd, Newark, DE 19711', addressKey: '900 elkton rd newark de 19711', ...road, confirmed: true });
    expect(cardOf(await ensureJobRoof(w.store, ctx(t), 'j1'))?.lookupId).toBe('l-878');
    expect(t.paid).toEqual([]);
  });

  it('a lookup of the house next door that Google matched to this one, and someone confirmed, is next door’s', async () => {
    const w = world([{ jobId: 'j14', street: '14 Oak Test Rd' }, { jobId: 'j12', street: '12 Oak Test Rd' }]);
    w.addLookup({ id: 'l-12', ...lookupAt('12 Oak Test Rd, Newark, DE 19711', '14 Oak Test Rd, Newark, DE 19711, USA'), confirmed: true });
    const t = takeoff(async () => ({ ...RESULT, address: '14 Oak Test Rd, Newark, DE 19711, USA' }));
    const r = await ensureJobRoof(w.store, ctx(t), 'j14');
    expect(cardOf(r)?.lookupId).not.toBe('l-12');
    expect(cardOf(r)?.house.checked).toBe(false);
    expect(t.paid).toEqual(['14 Oak Test Rd, Newark, DE 19711']);
    // For number 12 it is the checked house, as the estimator said.
    expect(cardOf(await ensureJobRoof(w.store, ctx(t), 'j12'))).toMatchObject({ lookupId: 'l-12', house: { checked: true, by: 'Pat' } });
  });

  it('two jobs at one house, one with a ZIP+4: never two paid lookups at once', async () => {
    const w = world([{ jobId: 'j3', zip: '19711-1234' }, { jobId: 'j1' }]);
    let release!: (r: RoofResult) => void;
    const t = takeoff(() => new Promise((resolve) => (release = resolve)));
    const first = ensureJobRoof(w.store, ctx(t), 'j3');
    await new Promise((r) => setTimeout(r, 0));
    const second = ensureJobRoof(w.store, ctx(t), 'j1');
    await new Promise((r) => setTimeout(r, 0));
    expect(t.paid).toHaveLength(1);
    expect(stateOf(await second)).toBe('looking');
    release(RESULT);
    await first;
    expect(stateOf(await ensureJobRoof(w.store, ctx(t), 'j1'))).toBe('done');
    expect(t.paid).toHaveLength(1);
  });

  it('a lookup that could not be saved fails the try, and Try again looks up again, within the limit', async () => {
    const w = world([{ jobId: 'j1' }]);
    const t = takeoff();
    w.failSaves = true;
    const r = await ensureJobRoof(w.store, ctx(t), 'j1');
    expect(r.status === 200 && r.body).toMatchObject({ state: 'failed', failure: { code: 'not_saved', canRetry: true } });
    await ensureJobRoof(w.store, ctx(t), 'j1', { retry: true });
    await ensureJobRoof(w.store, ctx(t), 'j1', { retry: true });
    const spent = await ensureJobRoof(w.store, ctx(t), 'j1', { retry: true });
    expect(spent.status === 200 && spent.body.failure?.canRetry).toBe(false);
    expect(t.paid).toHaveLength(3);
  });

  it('a saved lookup this app can no longer read: Try again looks the house up again', async () => {
    const w = world([{ jobId: 'j1' }]);
    const t = takeoff();
    await ensureJobRoof(w.store, ctx(t), 'j1');
    w.lookups[0]!.unreadable = true;
    const r = await ensureJobRoof(w.store, ctx(t), 'j1');
    expect(r.status === 200 && r.body).toMatchObject({ state: 'failed', failure: { code: 'gone', canRetry: true } });
    expect(stateOf(await ensureJobRoof(w.store, ctx(t), 'j1', { retry: true }))).toBe('done');
    expect(t.paid).toHaveLength(2);
  });
});

describe('the units of one building (Google often answers a unit with the building, no unit named)', () => {
  const B = '12 Main Test St Apt B, Newark, DE 19711';
  const A = '12 Main Test St Apt A, Newark, DE 19711';
  const BUILDING = '12 Main Test St, Newark, DE 19711, USA';
  const google = { matched: BUILDING, matchedKey: '12 main test st newark de 19711' };
  const at = (typed: string) => ({ typed, addressKey: addressKey(typed), ...google });
  const cardOf = (r: Awaited<ReturnType<typeof ensureJobRoof>>) => (r.status === 200 ? r.body.card : undefined);
  const paidFor = () => takeoff(async () => ({ ...RESULT, address: BUILDING }));

  it('an automatic lookup of Apt B stays the job’s when Apt A is looked up and confirmed later', async () => {
    const w = world([{ jobId: 'jB', street: '12 Main Test St Apt B' }]);
    const t = paidFor();
    expect(cardOf(await ensureJobRoof(w.store, ctx(t), 'jB'))?.lookupId).toBe('l-1');
    w.addLookup({ id: 'unitA', ...at(A), confirmed: true });
    expect(cardOf(await ensureJobRoof(w.store, ctx(t), 'jB'))).toMatchObject({ lookupId: 'l-1', house: { checked: false } });
    // Its own unit, looked up again and checked, is followed, however the unit is written.
    w.addLookup({ id: 'unitB', ...at('12 Main Test St #B, Newark, DE 19711'), confirmed: true });
    expect(cardOf(await ensureJobRoof(w.store, ctx(t), 'jB'))).toMatchObject({ lookupId: 'unitB', house: { checked: true, by: 'Pat' } });
    expect(t.paid).toEqual([B]);
  });

  it('the lookup the estimate of Apt B used stays too', async () => {
    const w = world([{ jobId: 'jB', street: '12 Main Test St, Apt B', estimateLookups: ['unitB'] }]);
    w.addLookup({ id: 'unitB', ...at(B), confirmed: true });
    w.addLookup({ id: 'unitA', ...at(A), confirmed: true });
    w.addLookup({ id: 'building', ...at('12 Main Test St, Newark, DE 19711'), confirmed: true });
    expect(cardOf(await ensureJobRoof(w.store, ctx(paidFor()), 'jB'))).toMatchObject({ lookupId: 'unitB', house: { checked: true } });
  });

  it('a lookup of the building with no unit never replaces the one typed for the unit', async () => {
    const w = world([{ jobId: 'jB', street: '12 Main Test St Apt B' }]);
    const t = paidFor();
    await ensureJobRoof(w.store, ctx(t), 'jB');
    w.addLookup({ id: 'building', ...at('12 Main Test St, Newark, DE 19711'), confirmed: true });
    expect(cardOf(await ensureJobRoof(w.store, ctx(t), 'jB'))?.lookupId).toBe('l-1');
  });

  it('with a unit named on one side only, the lookup shows without its check, and says what it was looked up for', async () => {
    const w = world([{ jobId: 'j12', street: '12 Main Test St' }]);
    w.addLookup({ id: 'unitA', ...at(A), confirmed: true });
    const t = paidFor();
    const card = cardOf(await ensureJobRoof(w.store, ctx(t), 'j12'));
    expect(card).toMatchObject({ lookupId: 'unitA', house: { checked: false, found: false } });
    expect(card?.confidence.reasons[0]).toBe(`This roof was looked up for ${A}. Check on site that it is the right unit.`);
    expect(t.paid).toEqual([]);
    // One typed for the address itself comes first, though it is older than another unit's.
    w.addLookup({ id: 'own', ...at('12 Main Test St, Newark, DE 19711'), confirmed: true });
    w.addLookup({ id: 'unitC', ...at('12 Main Test St Unit C, Newark, DE 19711'), confirmed: true });
    expect(cardOf(await ensureJobRoof(w.store, ctx(t), 'j12'))).toMatchObject({ lookupId: 'own', house: { checked: true } });
  });

  it('an address corrected from Apt A to Apt B drops Apt A’s roof; an estimate’s own one is never the checked house', async () => {
    const jobs = [{ jobId: 'j1', street: '12 Main Test St Apt A' }];
    const w = world(jobs);
    w.addLookup({ id: 'unitA', ...at(A), confirmed: true });
    const t = paidFor();
    expect(cardOf(await ensureJobRoof(w.store, ctx(t), 'j1'))?.lookupId).toBe('unitA');
    jobs[0]!.street = '12 Main Test St Apt B';
    expect(stateOf(await readJobRoof(w.store, { configured: true }, 'j1'))).toBe('none');
    expect(cardOf(await ensureJobRoof(w.store, ctx(t), 'j1'))?.lookupId).not.toBe('unitA');
    expect(t.paid).toEqual([B]);
    const x = world([{ jobId: 'j1', street: '12 Main Test St Apt B', estimateLookups: ['unitA'] }]);
    x.addLookup({ id: 'unitA', ...at(A), confirmed: true });
    const card = cardOf(await ensureJobRoof(x.store, ctx(t), 'j1'));
    expect(card).toMatchObject({ lookupId: 'unitA', house: { checked: false } });
    expect(card?.confidence.reasons[0]).toBe(`This roof was looked up for ${A}, not for the address of this job.`);
  });

  it('the unit of a booking’s second address line is part of the job’s address', () => {
    const row = (street: string, street2: string | null) => readJobRoofRow({ job_id: 'j', status: 'scheduled', street, street2 })?.street;
    expect(row('12 Main Test St', 'Apt B')).toBe('12 Main Test St Apt B');
    expect(row('12 Main Test St', null)).toBe('12 Main Test St');
  });
});

describe('"Open in Roof lookup" and back', () => {
  it('a house Google matched to next door, or to the road, looked up again from the card’s link: the card follows it', async () => {
    for (const matched of ['6 Gable Test Ln, Newark, DE 19711, USA', 'Gable Test Ln, Newark, DE 19711, USA']) {
      const w = world([{ jobId: 'j1' }]);
      const t = takeoff(async () => ({ ...RESULT, address: matched }));
      const r = await ensureJobRoof(w.store, ctx(t), 'j1');
      const card = r.status === 200 ? r.body.card! : null;
      // What the tool looks up: the address in the link.
      const typed = new URL(roofToolHref(card!), 'http://x').searchParams.get('address')!;
      expect(typed).toBe(ADDRESS);
      w.addLookup({ id: 'again', typed, addressKey: addressKey(typed), matched, matchedKey: 'x', confirmed: true });
      const after = await ensureJobRoof(w.store, ctx(t), 'j1');
      expect(after.status === 200 && after.body.card).toMatchObject({ lookupId: 'again', house: { checked: true } });
    }
  });
});

describe('a crew_job_roof_view row', () => {
  it('reads as the job it is, and anything else as none', () => {
    expect(readJobRoofRow({ job_id: 'j', status: 'scheduled', street: ' 4 Gable Test Ln ', city: 'Newark', state: 'DE', zip: '19711', estimate_lookups: ['a', 3], roof_state: 'weird', lookup_id: null, stamp: null, fail_code: null, auto_used: false, retries_left: null }))
      .toEqual({ jobId: 'j', status: 'scheduled', street: '4 Gable Test Ln', city: 'Newark', state: 'DE', zip: '19711', estimateLookups: ['a'], roofState: 'none', lookupId: null, stamp: null, failCode: null, autoUsed: false, retriesLeft: null });
    expect(readJobRoofRow(null)).toBeNull();
  });
});

describe('the store on Supabase', () => {
  /** A client whose every query answers this. */
  const client = (answer: { data: unknown; error: { message: string } | null }) => {
    const query: unknown = new Proxy(() => undefined, { get: (_t, k) => (k === 'then' ? (done: (v: unknown) => void) => done(answer) : () => query) });
    return { from: () => query, rpc: () => query } as unknown as SupabaseClient;
  };

  it('a read that failed is never "no lookup of this house" or "none running"', async () => {
    const down = client({ data: null, error: { message: 'canceling statement due to statement timeout' } });
    const store = supabaseJobRoofStore(down, down);
    await expect(store.sameHouse(['4 gable test ln newark de 19711'])).rejects.toThrow('statement timeout');
    await expect(store.running(houseKey(ADDRESS))).rejects.toThrow('statement timeout');
    const empty = client({ data: [], error: null });
    const up = supabaseJobRoofStore(empty, empty);
    expect([await up.sameHouse(['k']), await up.running(houseKey(ADDRESS))]).toEqual([[], false]);
  });
});

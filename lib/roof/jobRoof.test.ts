// Which roof lookup a job's tech sheet shows, and when the server pays for one. The store is a
// stand-in that keeps the database's rules (job_roof_claim: one automatic lookup per job ever, one
// at a time per job and per house, Try again twice a day; tests/sql/9k_crew_app_roof_sheet.test.sql
// proves those on Postgres). Roof Takeoff is a stand-in that counts its paid calls. Made-up addresses.
import { describe, expect, it } from 'vitest';
import fixture from './__fixtures__/takeoff.json';
import { ensureJobRoof, readJobRoof, readJobRoofRow, type JobRoofRow, type JobRoofStore, type LinkSource } from './jobRoof';
import { ROOF_RETRIES_A_DAY } from './jobCard';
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
}

/** A small database: jobs the caller may read, lookups, and which lookup each job shows. */
function world(jobs: Array<Partial<JobRoofRow> & { jobId: string }>) {
  const links = new Map<string, Link>();
  const lookups: Lookup[] = [];
  let clock = 0;
  const at = (l: Lookup) => new Date(Date.UTC(2026, 11, 1) + l.createdAt * 60_000).toISOString();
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
      stamp: shown ? `${shown.id}:v1` : null,
      failCode: l?.failCode ?? null,
      autoUsed: l?.autoUsed ?? false,
      retriesLeft: l?.autoUsed ? Math.max(0, ROOF_RETRIES_A_DAY - l.retries) : null,
    };
  };
  const link = (jobId: string) => links.get(jobId) ?? links.set(jobId, { state: 'none', lookupId: null, source: null, houseKey: null, autoUsed: false, retries: 0, failCode: null }).get(jobId)!;
  const store: JobRoofStore = {
    job: async (jobId) => rowOf(jobId),
    finished: async (ids) => lookups.filter((l) => ids.includes(l.id) && l.status === 'done').map((l) => ({ id: l.id, at: at(l), matched: l.matched ?? null, pinned: l.pinned === true })),
    sameHouse: async (keys) => {
      const l = lookups.filter((x) => x.status === 'done' && (keys.includes(x.addressKey) || (!!x.matchedKey && keys.includes(x.matchedKey)))).sort((a, b) => b.createdAt - a.createdAt)[0];
      return l ? { id: l.id, at: at(l) } : null;
    },
    running: async (keys) => lookups.some((l) => l.status === 'pending' && keys.includes(l.addressKey)),
    link: async (jobId, lookupId, source) => void Object.assign(link(jobId), { state: 'done', lookupId, source, failCode: null }),
    reserve: async (by, address) => {
      const id = `l-${lookups.length + 1}`;
      lookups.push({ id, by, status: 'pending', addressKey: addressKey(address), createdAt: ++clock });
      return id;
    },
    lookupsLastHour: async (by) => lookups.filter((l) => l.by === by).length,
    release: async (id) => void lookups.splice(lookups.findIndex((l) => l.id === id && l.status === 'pending'), 1),
    claim: async (jobId, houseKey, _by, retry) => {
      const l = link(jobId);
      if (l.state === 'pending') return { claimed: false, state: 'pending' };
      if (l.state === 'done' && l.lookupId) return { claimed: false, state: 'done' };
      if (l.autoUsed && (!retry || l.retries >= ROOF_RETRIES_A_DAY)) return { claimed: false, state: 'failed', retriesLeft: Math.max(0, ROOF_RETRIES_A_DAY - l.retries) };
      if ([...links.values()].some((x) => x !== l && x.state === 'pending' && x.houseKey === houseKey)) return { claimed: false, state: 'pending' };
      if (l.autoUsed) l.retries += 1;
      Object.assign(l, { state: 'pending', houseKey, autoUsed: true, failCode: null });
      return { claimed: true };
    },
    lookupFailed: async (id) => void (lookups.find((l) => l.id === id)!.status = 'failed'),
    lookupDone: async (id, result) => void Object.assign(lookups.find((l) => l.id === id)!, { status: 'done', result }),
    jobFailed: async (jobId, code) => void Object.assign(link(jobId), { state: 'failed', failCode: code }),
    jobDone: async (jobId, lookupId) => void Object.assign(link(jobId), { state: 'done', lookupId, source: 'automatic', failCode: null }),
    lookup: async (id) => {
      const l = lookups.find((x) => x.id === id && x.status === 'done');
      return l ? { result: l.result ?? RESULT, choices: null, check: null } : null;
    },
  };
  return { store, links, lookups, addLookup: (l: Partial<Lookup> & { id: string }) => lookups.push({ by: 'u-est', status: 'done', addressKey: addressKey(ADDRESS), createdAt: ++clock, ...l }) };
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

describe('a crew_job_roof_view row', () => {
  it('reads as the job it is, and anything else as none', () => {
    expect(readJobRoofRow({ job_id: 'j', status: 'scheduled', street: ' 4 Gable Test Ln ', city: 'Newark', state: 'DE', zip: '19711', estimate_lookups: ['a', 3], roof_state: 'weird', lookup_id: null, stamp: null, fail_code: null, auto_used: false, retries_left: null }))
      .toEqual({ jobId: 'j', status: 'scheduled', street: '4 Gable Test Ln', city: 'Newark', state: 'DE', zip: '19711', estimateLookups: ['a'], roofState: 'none', lookupId: null, stamp: null, failCode: null, autoUsed: false, retriesLeft: null });
    expect(readJobRoofRow(null)).toBeNull();
  });
});

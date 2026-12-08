// Copies of the old demo's estimates (ids de000000-…) that phones still hold after the demo history
// was deleted from production. The owner or office could open any demo estimate from /estimates
// before the cleanup (/field?e=<id>), and the phone kept a synced copy. The server refuses to save one
// (app/api/sync/route.ts), so on the phone:
//  - the refusal removes the copy, its photos and its saved roof lookups, and the Field app says so
//    once; it never turns into "Needs fixing" or "Needs a look" that nothing can clear;
//  - opening the Field app (switchUser) removes every demo copy still there, whatever its state and
//    whoever's it is, with its photos and lookups; nothing else on the phone changes.
// Real Dexie on fake-indexeddb, the real sync client and the real /api/sync handler (database and
// pricing are stand-ins). Made-up people only.
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const OWNER = '0a000000-0000-4000-8000-00000000aaaa';
const OTHER = '0b000000-0000-4000-8000-00000000bbbb';
const DEMO = 'de000000-0000-4000-8000-0000000000a1';

vi.mock('@/lib/server/auth', () => ({
  authorize: async () => ({ profile: { userId: '0a000000-0000-4000-8000-00000000aaaa', role: 'owner' }, error: null }),
}));
vi.mock('@/lib/server/bundle', () => ({ loadPricingBundle: async () => ({ hash: 'h1', snapshot: {}, coefficientSet: {} }) }));
vi.mock('@/lib/pricing', async (orig) => ({ ...(await orig<typeof import('@/lib/pricing')>()), priceEstimate: () => ({ options: [] }) }));
vi.mock('@/lib/learning/deviation', () => ({ computeDeviationFlags: () => [] }));
vi.mock('@/lib/sync/payload', () => ({ buildSyncPayload: () => ({ estimate: {} }) }));
const serverDb = vi.hoisted(() => ({ upserts: 0 }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    rpc: () => {
      serverDb.upserts++;
      return Promise.resolve({ data: { status: 'applied', row_version: 2 }, error: null });
    },
  }),
}));

import { phoneSyncState } from '@/lib/field/estimateList';
import { newArea, newDraft, type EstimateDraft } from '@/lib/sync/draft';
import { POST } from '@/app/api/sync/route';
import { db, dismissRemovedNotice, getRemovedNotice, switchUser, type LocalEstimate, type SyncState } from './db';
import type { SavedRoofLookup } from './savedLookups';
import { syncAll } from './sync';

function draft(id: string, first: string, last: string): EstimateDraft {
  const d = newDraft(new Date('2026-11-02T15:00:00Z'), () => id, { city: 'Springfield', state: 'IL' });
  d.customer = { ...d.customer, firstName: first, lastName: last, email: `${first.toLowerCase().replace(/\W/g, '')}@example.com` };
  d.property = { ...d.property, street: '12 Example Rd', zip: '62701' };
  d.areas = [{ ...newArea('attic'), sqft: 900 }];
  d.rowVersion = 3;
  d.bundleHash = 'h1';
  return d;
}

function copy(id: string, owner: string, syncState: SyncState, first: string, last: string): LocalEstimate {
  return {
    id,
    ownerId: owner,
    draft: draft(id, first, last),
    syncState,
    mutationId: crypto.randomUUID(),
    lastError: syncState === 'invalid' ? 'This is an estimate from the old demo. The demo was removed, so it can’t be saved.' : null,
    serverDoc: null,
    serverRowVersion: null,
    updatedAt: '2026-11-02T15:00:00.000Z',
    syncedAt: '2026-11-02T15:00:00.000Z',
    summaryPrice: 2275,
    summaryTier: 'better',
  };
}

const photo = (id: string, estimateId: string, ownerId: string) =>
  ({ id, estimateId, areaId: 'a1', ownerId, takenAt: '2026-11-02T15:00:00Z', blob: null, thumb: null, width: 1, height: 1, state: 'pending', lastError: null }) as never;
const lookup = (estimateId: string, ownerId: string) =>
  ({ key: `${estimateId}|12 example rd`, ownerId, estimateId, address: '12 Example Rd', addressKeys: ['12 example rd'], lookupId: crypto.randomUUID(), unsent: { confirmed: true }, savedAt: '2026-11-02T15:00:00Z' }) as unknown as SavedRoofLookup;

const posts: Array<[string, number]> = [];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
vi.stubGlobal('navigator', { onLine: true });
vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
  const u = String(url);
  if (u === '/api/estimates') return json({ estimates: [] }); // the server lists no demo estimate any more
  if (u === '/api/sync') {
    const res = await POST(new Request('http://localhost/api/sync', { method: 'POST', body: init!.body as string }) as never);
    posts.push([JSON.parse(init!.body as string).draft.id, res.status]);
    return res;
  }
  return json({ error: 'Not found' }, 404);
});

const ids = async (table: 'estimates' | 'photos' | 'roofLookups') => (await db()[table].toArray()).map((r) => ('estimateId' in r ? r.estimateId : r.id)).sort();

beforeEach(async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  posts.length = 0;
  serverDb.upserts = 0;
  await Promise.all([db().estimates.clear(), db().photos.clear(), db().roofLookups.clear(), db().meta.clear()]);
});

describe('a demo copy the server refuses is removed from the phone, not left needing a fix', () => {
  it('the copy, its photos and its saved lookups go, the notice names it once, and the real change queued with it is saved', async () => {
    await switchUser({ userId: OWNER, fullName: 'Alex Sample', role: 'owner' });
    // Edited on the phone with no signal (the Field app was left open over the cleanup): both queued.
    const REAL = crypto.randomUUID();
    await db().estimates.bulkPut([copy(DEMO, OWNER, 'pending', 'Dana J', 'Demo'), copy(REAL, OWNER, 'pending', 'Alexis', 'Sample')]);
    await db().photos.bulkPut([photo('p-demo', DEMO, OWNER), photo('p-real', REAL, OWNER)]);
    await db().roofLookups.bulkPut([lookup(DEMO, OWNER), lookup(REAL, OWNER)]);

    await syncAll(OWNER);

    expect(posts.sort()).toEqual([[DEMO, 409], [REAL, 200]].sort());
    expect(serverDb.upserts).toBe(1); // only the real estimate reached the database
    expect(await ids('estimates')).toEqual([REAL]);
    expect((await db().estimates.get(REAL))?.syncState).toBe('synced');
    expect(await ids('photos')).toEqual([REAL]);
    expect(await ids('roofLookups')).toEqual([REAL]);
    expect(await getRemovedNotice(OWNER)).toEqual({ count: 1, names: ['Dana J Demo'] });
    // The header has nothing to fix.
    const left = await db().estimates.where('ownerId').equals(OWNER).toArray();
    expect(phoneSyncState(left, { online: true, syncing: false, lastSync: new Date().toISOString() })).toEqual({ state: 'synced', waiting: 0, problems: 0 });

    // Nothing is sent again, and the notice goes once it was read.
    for (let i = 0; i < 3; i++) await syncAll(OWNER);
    expect(posts.filter(([id]) => id === DEMO)).toHaveLength(1);
    await dismissRemovedNotice(OWNER);
    expect(await getRemovedNotice(OWNER)).toBeNull();
  });

  it('a copy refused while it was waiting in error is removed the same way', async () => {
    await switchUser({ userId: OWNER, fullName: 'Alex Sample', role: 'owner' });
    await db().estimates.put({ ...copy(DEMO, OWNER, 'error', 'Dana', 'Demo'), lastError: 'Could not reach the server.' });
    await syncAll(OWNER);
    expect(posts).toEqual([[DEMO, 409]]);
    expect(await ids('estimates')).toEqual([]);
    expect(await getRemovedNotice(OWNER)).toEqual({ count: 1, names: ['Dana Demo'] });
  });
});

describe('opening the Field app removes every demo copy still on the phone', () => {
  const STATES: SyncState[] = ['synced', 'locked', 'invalid', 'conflict', 'local', 'pending', 'error'];

  it('in any state and whoever’s it is, with their photos and saved lookups; nothing else changes', async () => {
    const demoIds = STATES.map((_, i) => `de000000-0000-4000-8000-00000000000${i}`);
    const realIds = STATES.map(() => crypto.randomUUID());
    const OTHER_DEMO = 'DE000000-0000-4000-8000-0000000000B1'; // ids are compared without case, as the server does
    const OTHER_REAL = crypto.randomUUID();
    await db().estimates.bulkPut([
      ...STATES.map((s, i) => copy(demoIds[i]!, OWNER, s, 'Dana', `Demo ${i}`)),
      ...STATES.map((s, i) => copy(realIds[i]!, OWNER, s, 'Alex', `Sample ${i}`)),
      copy(OTHER_DEMO, OTHER, 'invalid', 'Sam', 'Demo'),
      copy(OTHER_REAL, OTHER, 'pending', 'Pat', 'Example'),
    ]);
    await db().photos.bulkPut([photo('p1', demoIds[0]!, OWNER), photo('p2', demoIds[3]!, OWNER), photo('p3', realIds[0]!, OWNER), photo('p4', OTHER_DEMO, OTHER)]);
    await db().roofLookups.bulkPut([lookup(demoIds[2]!, OWNER), lookup(realIds[2]!, OWNER), lookup('', OWNER)]);
    const realBefore = await db().estimates.bulkGet([...realIds, OTHER_REAL]);

    // The previous person on this phone was OTHER: their synced copies go as before (switchUser).
    await db().meta.put({ key: 'profile', value: { userId: OTHER, fullName: 'Pat Example', role: 'office' } });
    await switchUser({ userId: OWNER, fullName: 'Alex Sample', role: 'owner' });

    expect(await ids('estimates')).toEqual([...realIds, OTHER_REAL].sort());
    expect(await db().estimates.bulkGet([...realIds, OTHER_REAL])).toEqual(realBefore);
    expect(await ids('photos')).toEqual([realIds[0]!]);
    expect(await ids('roofLookups')).toEqual(['', realIds[2]!].sort());
    expect(await getRemovedNotice(OWNER)).toEqual({ count: STATES.length, names: STATES.map((_, i) => `Dana Demo ${i}`) });
    expect(await getRemovedNotice(OTHER)).toEqual({ count: 1, names: ['Sam Demo'] });
    const mine = await db().estimates.where('ownerId').equals(OWNER).toArray();
    expect(mine.every((e) => !e.id.startsWith('de000000-'))).toBe(true);

    // Opening it again finds nothing more to remove, and the notice is not repeated.
    await dismissRemovedNotice(OWNER);
    await switchUser({ userId: OWNER, fullName: 'Alex Sample', role: 'owner' });
    expect(await getRemovedNotice(OWNER)).toBeNull();
    expect(await ids('estimates')).toEqual([...realIds, OTHER_REAL].sort());
  });

  it('a phone with no demo copy: nothing removed and no notice', async () => {
    const REAL = crypto.randomUUID();
    await db().estimates.put(copy(REAL, OWNER, 'synced', 'Alex', 'Sample'));
    await switchUser({ userId: OWNER, fullName: 'Alex Sample', role: 'owner' });
    expect(await ids('estimates')).toEqual([REAL]);
    expect(await getRemovedNotice(OWNER)).toBeNull();
  });
});

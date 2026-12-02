// The field app's IndexedDB upgrade for lookups saved on the phone (P1-B): version 3 only adds the
// roofLookups table. A phone holding unsynced estimates (local, pending, in conflict, refused, not
// sent yet), photos waiting to upload and its meta rows keeps every one of them, unchanged, and
// every table it had keeps its key and its indexes. Real IndexedDB semantics (fake-indexeddb), the
// database exactly as phones hold it before the upgrade. Made-up people and stand-in addresses only.
import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const NAME = 'koala-estimator';
const EST = '00000000-0000-4000-8000-0000000007a3';
const OTHER = '00000000-0000-4000-8000-0000000007a4';

/** The field app's database as phones hold it before version 3 (lib/offline/db.ts versions 1 and 2). */
function oldDb(upTo: 1 | 2) {
  const d = new Dexie(NAME);
  d.version(1).stores({ estimates: 'id, ownerId, syncState, updatedAt', meta: 'key' });
  if (upTo === 2) d.version(2).stores({ photos: 'id, estimateId, areaId, ownerId, state' });
  return d;
}

interface StoreShape {
  keyPath: string | string[] | null;
  autoIncrement: boolean;
  indexes: Record<string, { keyPath: string | string[]; unique: boolean; multiEntry: boolean }>;
}

/** The database's version and each table's key and indexes, read with plain IndexedDB. */
function shapeOf(name: string): Promise<{ version: number; stores: Record<string, StoreShape> }> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(name);
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const idb = req.result;
      const stores: Record<string, StoreShape> = {};
      const names = [...idb.objectStoreNames];
      if (names.length) {
        const tx = idb.transaction(names, 'readonly');
        for (const n of names) {
          const s = tx.objectStore(n);
          const indexes: StoreShape['indexes'] = {};
          for (const i of [...s.indexNames]) {
            const ix = s.index(i);
            indexes[i] = { keyPath: ix.keyPath as string | string[], unique: ix.unique, multiEntry: ix.multiEntry };
          }
          stores[n] = { keyPath: s.keyPath as string | string[] | null, autoIncrement: s.autoIncrement, indexes };
        }
      }
      const version = idb.version;
      idb.close();
      resolve({ version, stores });
    };
  });
}

const draft = (id: string, last: string) => ({ id, customer: { firstName: 'Sam', lastName: last }, property: { street: '12 Elkton Rd', city: 'Newark', state: 'DE', zip: '19711' }, areas: [{ id: `${id}-a`, name: 'Attic', sqft: 1370 }] });
const estimate = (id: string, ownerId: string, syncState: string, last: string) => ({
  id,
  ownerId,
  draft: draft(id, last),
  syncState,
  mutationId: `m-${id}`,
  lastError: syncState === 'invalid' ? 'ZIP is missing' : null,
  serverDoc: syncState === 'conflict' ? draft(id, 'Server') : null,
  serverRowVersion: syncState === 'local' ? null : 3,
  updatedAt: '2026-12-01T12:00:00.000Z',
  syncedAt: null,
  summaryPrice: 2480,
  summaryTier: 'better',
});
const ESTIMATES = [
  estimate('e0000000-0000-4000-8000-000000000001', EST, 'local', 'Local'),
  estimate('e0000000-0000-4000-8000-000000000002', EST, 'pending', 'Pending'),
  estimate('e0000000-0000-4000-8000-000000000003', EST, 'conflict', 'Conflict'),
  estimate('e0000000-0000-4000-8000-000000000004', OTHER, 'invalid', 'Invalid'),
  estimate('e0000000-0000-4000-8000-000000000005', OTHER, 'error', 'Retry'),
  estimate('e0000000-0000-4000-8000-000000000006', EST, 'synced', 'Synced'),
];
const PHOTOS = [
  { id: 'p1', estimateId: ESTIMATES[1]!.id, areaId: `${ESTIMATES[1]!.id}-a`, ownerId: EST, takenAt: '2026-12-01T12:05:00.000Z', blob: new Uint8Array([1, 2, 3]), thumb: new Uint8Array([4]), width: 2000, height: 1500, state: 'pending', lastError: null },
  { id: 'p2', estimateId: ESTIMATES[0]!.id, areaId: `${ESTIMATES[0]!.id}-a`, ownerId: EST, takenAt: '2026-12-01T12:06:00.000Z', blob: new Uint8Array([5, 6]), thumb: new Uint8Array([7]), width: 2000, height: 1500, state: 'deleting', lastError: 'offline' },
];
const META = [
  { key: 'profile', value: { userId: EST, fullName: 'Eddie Estimator', role: 'estimator' } },
  { key: 'bundle', value: { version: 7 } },
  { key: `appointments:${EST}`, value: { items: [], fetchedAt: '2026-12-01T12:00:00.000Z' } },
];

beforeEach(async () => {
  vi.resetModules();
  await Dexie.delete(NAME);
});

let open: { close(): void } | null = null;
afterEach(() => {
  open?.close();
  open = null;
});

/** The app's own database (lib/offline/db.ts), opened by a fresh copy of the app. */
async function appDb() {
  const mod = await import('./db');
  const d = mod.db();
  await d.open();
  open = d;
  return { d, mod };
}

describe('the IndexedDB upgrade for saved roof lookups', () => {
  it('a phone at version 2 with unsynced estimates and photos: every row and every index stays, and only roofLookups is added', async () => {
    const before = oldDb(2);
    await before.open();
    await before.table('estimates').bulkPut(structuredClone(ESTIMATES));
    await before.table('photos').bulkPut(structuredClone(PHOTOS));
    await before.table('meta').bulkPut(structuredClone(META));
    before.close();
    const was = await shapeOf(NAME);
    expect(Object.keys(was.stores).sort()).toEqual(['estimates', 'meta', 'photos']);

    const { d } = await appDb();
    // Every row as it was, unsynced work first.
    expect(await d.table('estimates').toArray()).toEqual(structuredClone(ESTIMATES));
    expect(await d.table('photos').toArray()).toEqual(structuredClone(PHOTOS));
    expect(await d.table('meta').toArray()).toEqual(structuredClone(META).sort((a, b) => a.key.localeCompare(b.key)));
    expect(await d.table('estimates').where('syncState').anyOf('local', 'pending', 'conflict', 'invalid', 'error').count()).toBe(5);
    d.close();
    open = null;

    const now = await shapeOf(NAME);
    expect(now.version).toBeGreaterThan(was.version);
    // The tables the phone had: the same keys and indexes, nothing dropped or changed.
    for (const name of Object.keys(was.stores)) expect(now.stores[name]).toEqual(was.stores[name]);
    // One new table, keyed by the house (estimate + address), found by person, estimate, lookup and address.
    expect(Object.keys(now.stores).sort()).toEqual(['estimates', 'meta', 'photos', 'roofLookups']);
    expect(now.stores.roofLookups).toEqual({
      keyPath: 'key',
      autoIncrement: false,
      indexes: {
        ownerId: { keyPath: 'ownerId', unique: false, multiEntry: false },
        estimateId: { keyPath: 'estimateId', unique: false, multiEntry: false },
        lookupId: { keyPath: 'lookupId', unique: false, multiEntry: false },
        addressKeys: { keyPath: 'addressKeys', unique: false, multiEntry: true },
        savedAt: { keyPath: 'savedAt', unique: false, multiEntry: false },
      },
    });
  });

  it('a phone still at version 1 goes through version 2 and 3 in one upgrade, its unsynced estimates kept', async () => {
    const before = oldDb(1);
    await before.open();
    await before.table('estimates').bulkPut(structuredClone(ESTIMATES.slice(0, 3)));
    await before.table('meta').put({ key: 'profile', value: { userId: EST, fullName: 'Eddie Estimator', role: 'estimator' } });
    before.close();

    const { d } = await appDb();
    expect(await d.table('estimates').toArray()).toEqual(structuredClone(ESTIMATES.slice(0, 3)));
    expect(await d.table('photos').count()).toBe(0);
    expect(await d.table('roofLookups').count()).toBe(0);
  });

  it('the new table holds a saved lookup next to the estimates, and the upgrade runs once (a second open changes nothing)', async () => {
    const before = oldDb(2);
    await before.open();
    await before.table('estimates').bulkPut(structuredClone(ESTIMATES.slice(0, 2)));
    before.close();

    const { d } = await appDb();
    await d.table('roofLookups').put({ key: `${ESTIMATES[0]!.id}|12 elkton rd newark de 19711`, ownerId: EST, estimateId: ESTIMATES[0]!.id, lookupId: 'l-1', addressKeys: ['12 elkton rd newark de 19711'], savedAt: '2026-12-01T12:10:00.000Z' });
    d.close();
    open = null;
    const once = await shapeOf(NAME);

    vi.resetModules();
    const again = await appDb();
    expect(await again.d.table('roofLookups').count()).toBe(1);
    expect(await again.d.table('estimates').count()).toBe(2);
    again.d.close();
    open = null;
    expect(await shapeOf(NAME)).toEqual(once);
  });

  it("switchUser drops the previous person's saved lookups (customers' addresses) and keeps their unsynced estimates", async () => {
    const { d, mod } = await appDb();
    await d.table('estimates').bulkPut(structuredClone(ESTIMATES));
    const row = (key: string, ownerId: string) => ({ key, ownerId, estimateId: '', lookupId: key, addressKeys: [key], savedAt: '2026-12-01T12:10:00.000Z' });
    await d.table('roofLookups').bulkPut([row('page|12 elkton rd', EST), row('page|14 elkton rd', EST), row('page|16 elkton rd', OTHER)]);
    await mod.switchUser({ userId: EST, fullName: 'Eddie Estimator', role: 'estimator' });
    expect((await d.table('roofLookups').toCollection().primaryKeys()).sort()).toEqual(['page|12 elkton rd', 'page|14 elkton rd']);

    await mod.switchUser({ userId: OTHER, fullName: 'Owen Other', role: 'estimator' });
    expect(await d.table('roofLookups').count()).toBe(0);
    // Eddie's unsynced estimates stay (hidden) until he signs back in; his synced one goes.
    expect((await d.table('estimates').where('ownerId').equals(EST).toArray()).map((e) => e.syncState).sort()).toEqual(['conflict', 'local', 'pending']);
  });

  it('a saved lookup with a change still waiting to be saved stays, parked for its owner as an unsynced estimate is', async () => {
    const { d, mod } = await appDb();
    const row = (key: string, ownerId: string, unsent: unknown) => ({ key, ownerId, estimateId: '', lookupId: key, addressKeys: [key], savedAt: '2026-12-01T12:10:00.000Z', unsent });
    await d.table('roofLookups').bulkPut([row('page|12 elkton rd', EST, { choices: { overhangIn: 18 } }), row('page|14 elkton rd', EST, null)]);
    await mod.switchUser({ userId: OTHER, fullName: 'Owen Other', role: 'estimator' });
    expect(await d.table('roofLookups').toCollection().primaryKeys()).toEqual(['page|12 elkton rd']);
  });
});

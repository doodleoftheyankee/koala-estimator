// Satellite lookups saved on a shared device (P1-B) hold customers' addresses, so they go the way
// booked-appointment copies go (lib/offline/appointmentCopies.ts): sign-out drops every one, and a
// person opening the crew app drops everyone else's from the field app's database, but for one with
// a change still waiting to be saved (parked for its owner). A database the device does not have is
// left alone (never created), and a stuck one never holds anything up.
// In-memory stand-ins first, then the real thing on fake-indexeddb. Made-up people only.
import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { describe, expect, it } from 'vitest';
import { FIELD_DB_NAME } from './appointmentCopies';
import { openExistingRoofLookups, purgeRoofLookupCopies, type OpenRoofLookupCopies } from './roofLookupCopies';

const EST = '00000000-0000-4000-8000-0000000007a3';
const OWNER = '00000000-0000-4000-8000-0000000007a1';
const CREW = '00000000-0000-4000-8000-0000000007a5';

function device(rows: Array<{ key: string; ownerId: string }> | null) {
  const table = rows ? new Map(rows.map((r) => [r.key, r])) : null;
  let closed = 0;
  const open: OpenRoofLookupCopies = async () => {
    if (!table) return null;
    return {
      keysToPurge: async (keep) => [...table.values()].filter((r) => keep === null || r.ownerId !== keep).map((r) => r.key),
      remove: async (keys) => keys.forEach((k) => table.delete(String(k))),
      close: () => void (closed += 1),
    };
  };
  return { open, keys: () => (table ? [...table.keys()].sort() : null), closed: () => closed };
}

describe('purgeRoofLookupCopies', () => {
  it('sign-out: every saved lookup goes', async () => {
    const d = device([
      { key: 'page|12 elkton rd', ownerId: EST },
      { key: 'e1|14 elkton rd', ownerId: OWNER },
    ]);
    await purgeRoofLookupCopies(null, { open: d.open });
    expect(d.keys()).toEqual([]);
    expect(d.closed()).toBe(1);
  });

  it("a crew member opening the crew app: every estimator's saved lookup goes (a crew member has none)", async () => {
    const d = device([
      { key: 'page|12 elkton rd', ownerId: EST },
      { key: 'page|16 elkton rd', ownerId: CREW },
    ]);
    await purgeRoofLookupCopies(CREW, { open: d.open });
    expect(d.keys()).toEqual(['page|16 elkton rd']);
  });

  it('leaves a device with no field app database alone, never throws, and never holds up sign-out', async () => {
    const none = device(null);
    await purgeRoofLookupCopies(null, { open: none.open });
    expect(none.keys()).toBeNull();
    await expect(
      purgeRoofLookupCopies(null, {
        open: async () => {
          throw new Error('blocked');
        },
      }),
    ).resolves.toBeUndefined();
    const t = Date.now();
    await purgeRoofLookupCopies(null, { open: () => new Promise(() => undefined), timeoutMs: 50 });
    expect(Date.now() - t).toBeLessThan(1000);
  });
});

describe('openExistingRoofLookups (IndexedDB)', () => {
  it('does not create a database the device does not have', async () => {
    await Dexie.delete('koala-nothing-here');
    expect(await openExistingRoofLookups('koala-nothing-here')).toBeNull();
    expect((await Dexie.getDatabaseNames()).includes('koala-nothing-here')).toBe(false);
  });

  it('a field app database from before saved lookups (no table): nothing to do', async () => {
    const name = 'koala-before-p1b';
    const old = new Dexie(name);
    old.version(2).stores({ estimates: 'id, ownerId', meta: 'key', photos: 'id' });
    await old.open();
    old.close();
    expect(await openExistingRoofLookups(name)).toBeNull();
  });

  it("drops the saved lookups in the field app's own database without touching its estimates", async () => {
    const app = new Dexie(FIELD_DB_NAME);
    app.version(1).stores({ estimates: 'id, ownerId, syncState, updatedAt', meta: 'key' });
    app.version(2).stores({ photos: 'id, estimateId, areaId, ownerId, state' });
    app.version(3).stores({ roofLookups: 'key, ownerId, estimateId, lookupId, *addressKeys, savedAt' });
    await app.open();
    await app.table('estimates').put({ id: 'e1', ownerId: EST, syncState: 'pending', updatedAt: '2026-12-01T12:00:00.000Z' });
    await app.table('roofLookups').bulkPut([
      { key: 'page|a', ownerId: EST, estimateId: '', lookupId: 'l1', addressKeys: ['a'], savedAt: '1' },
      { key: 'page|b', ownerId: OWNER, estimateId: '', lookupId: 'l2', addressKeys: ['b'], savedAt: '2' },
    ]);
    // The app keeps its own connection open meanwhile, as a phone does.
    await purgeRoofLookupCopies(OWNER);
    expect(await app.table('roofLookups').toCollection().primaryKeys()).toEqual(['page|b']);
    await purgeRoofLookupCopies(null);
    expect(await app.table('roofLookups').count()).toBe(0);
    expect(await app.table('estimates').count()).toBe(1);
    app.close();
    await Dexie.delete(FIELD_DB_NAME);
  });

  // Review (wave 2, fourth round): signing out with no signal deleted changes still waiting to be saved.
  it('keeps a saved lookup with a change still waiting to be saved, at sign-out and when someone else opens an app: parked for its owner', async () => {
    const app = new Dexie(FIELD_DB_NAME);
    app.version(3).stores({ roofLookups: 'key, ownerId, estimateId, lookupId, *addressKeys, savedAt' });
    await app.open();
    await app.table('roofLookups').bulkPut([
      { key: 'page|a', ownerId: EST, estimateId: '', lookupId: 'l1', addressKeys: ['a'], savedAt: '1', unsent: { choices: { overhangIn: 18 } } },
      { key: 'page|b', ownerId: EST, estimateId: '', lookupId: 'l2', addressKeys: ['b'], savedAt: '2', unsent: null },
      { key: 'page|c', ownerId: OWNER, estimateId: '', lookupId: 'l3', addressKeys: ['c'], savedAt: '3', unsent: { confirmed: false } },
    ]);
    await purgeRoofLookupCopies(CREW);
    expect((await app.table('roofLookups').toCollection().primaryKeys()).sort()).toEqual(['page|a', 'page|c']);
    await purgeRoofLookupCopies(null);
    expect((await app.table('roofLookups').toCollection().primaryKeys()).sort()).toEqual(['page|a', 'page|c']);
    app.close();
    await Dexie.delete(FIELD_DB_NAME);
  });
});

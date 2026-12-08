// The field app's own copies on a shared phone: when someone else signs in, the previous person's
// synced estimates and booked visits go, and every booked copy but the new person's goes in the crew
// app's database too (a crew's customers never stay for an estimator, and the other way round).
// IndexedDB is an in-memory stand-in for the few Dexie calls switchUser makes. Made-up people only.
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('dexie', () => {
  type Row = Record<string, unknown>;
  const collection = (rows: Map<unknown, Row>, pred: (r: Row) => boolean) => ({
    and: (more: (r: Row) => boolean) => collection(rows, (r) => pred(r) && more(r)),
    delete: async () => {
      for (const [k, r] of [...rows]) if (pred(r)) rows.delete(k);
    },
    primaryKeys: async () => [...rows].filter(([, r]) => pred(r)).map(([k]) => k),
  });
  class Table {
    rows = new Map<unknown, Row>();
    constructor(private pk: string) {}
    async get(key: unknown) {
      return this.rows.get(key);
    }
    async put(row: Row) {
      this.rows.set(row[this.pk], row);
    }
    async delete(key: unknown) {
      this.rows.delete(key);
    }
    async bulkGet(keys: unknown[]) {
      return keys.map((k) => this.rows.get(k));
    }
    async bulkDelete(keys: unknown[]) {
      for (const k of keys) this.rows.delete(k);
    }
    filter(pred: (r: Row) => boolean) {
      return collection(this.rows, pred);
    }
    where(field: string) {
      return {
        equals: (v: unknown) => collection(this.rows, (r) => r[field] === v),
        startsWith: (p: string) => collection(this.rows, (r) => String(r[field]).startsWith(p)),
        startsWithIgnoreCase: (p: string) => collection(this.rows, (r) => String(r[field]).toLowerCase().startsWith(p.toLowerCase())),
        anyOf: (vs: unknown[]) => collection(this.rows, (r) => vs.includes(r[field])),
      };
    }
  }
  class Dexie {
    constructor(public name: string) {}
    transaction(_mode: string, _tables: unknown, fn: () => Promise<unknown>) {
      return fn();
    }
    version() {
      return {
        stores: (spec: Record<string, string>) => {
          for (const [name, keys] of Object.entries(spec)) (this as unknown as Record<string, Table>)[name] = new Table(keys.split(',')[0]!.trim());
        },
      };
    }
  }
  return { default: Dexie };
});

const purged = vi.hoisted(() => ({ calls: [] as unknown[][] }));
vi.mock('./appointmentCopies', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./appointmentCopies')>()),
  purgeAppointmentCopies: async (...args: unknown[]) => void purged.calls.push(args),
}));

import { appointmentsKey, db, getMeta, META, switchUser } from './db';

const EST = { userId: '00000000-0000-4000-8000-0000000007a3', fullName: 'Eddie Estimator', role: 'estimator' as const };
const OTHER = { userId: '00000000-0000-4000-8000-0000000007a4', fullName: 'Owen Other', role: 'estimator' as const };

beforeEach(() => {
  purged.calls = [];
  (db().meta as unknown as { rows: Map<unknown, unknown> }).rows.clear();
  (db().roofLookups as unknown as { rows: Map<unknown, unknown> }).rows.clear();
});

describe('switchUser', () => {
  it("drops the previous person's booked visits here, and everyone else's in the crew app's database", async () => {
    await switchUser(EST);
    await db().meta.put({ key: appointmentsKey(EST.userId), value: { items: [], fetchedAt: '2026-12-01T12:00:00.000Z' } });
    purged.calls = [];
    await switchUser(OTHER);
    expect(await getMeta(appointmentsKey(EST.userId))).toBeNull();
    expect((await getMeta<{ userId: string }>(META.profile))?.userId).toBe(OTHER.userId);
    expect(purged.calls).toEqual([[OTHER.userId, { databases: ['koala-crew'] }]]);
  });

  it("drops every satellite lookup saved on the phone but the new person's (customers' addresses, P1-B)", async () => {
    await db().roofLookups.put({ key: 'page|12 elkton rd', ownerId: EST.userId } as never);
    await db().roofLookups.put({ key: 'page|14 elkton rd', ownerId: OTHER.userId } as never);
    await switchUser(EST);
    expect([...(db().roofLookups as unknown as { rows: Map<unknown, unknown> }).rows.keys()]).toEqual(['page|12 elkton rd']);
    await switchUser(OTHER);
    expect([...(db().roofLookups as unknown as { rows: Map<unknown, unknown> }).rows.keys()]).toEqual([]);
  });

  it('the same person again: their copy stays, and the crew app is still checked for anyone else\'s', async () => {
    await switchUser(EST);
    await db().meta.put({ key: appointmentsKey(EST.userId), value: { items: [], fetchedAt: '2026-12-01T12:00:00.000Z' } });
    purged.calls = [];
    await switchUser(EST);
    expect(await getMeta(appointmentsKey(EST.userId))).not.toBeNull();
    expect(purged.calls).toEqual([[EST.userId, { databases: ['koala-crew'] }]]);
  });
});

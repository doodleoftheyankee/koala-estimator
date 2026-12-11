// The crew phone's booked installs in its IndexedDB: read back through the price stripper, and
// purged for everyone but the person signing in (customers' names, phones and addresses never stay
// on a shared phone for the next person). IndexedDB is an in-memory stand-in for the few Dexie
// calls the crew app makes here. Made-up customers, 555 phones and fake streets only.
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('dexie', () => {
  type Row = Record<string, unknown>;
  const collection = (rows: Map<unknown, Row>, pred: (r: Row) => boolean) => ({
    and: (more: (r: Row) => boolean) => collection(rows, (r) => pred(r) && more(r)),
    toArray: async () => [...rows.values()].filter(pred),
    delete: async () => {
      for (const [k, r] of [...rows]) if (pred(r)) rows.delete(k);
    },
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
    async bulkDelete(keys: unknown[]) {
      for (const k of keys) this.rows.delete(k);
    }
    toCollection() {
      return { primaryKeys: async () => [...this.rows.keys()] };
    }
    where(field: string) {
      return { equals: (v: unknown) => collection(this.rows, (r) => r[field] === v) };
    }
  }
  class Dexie {
    constructor(public name: string) {}
    version() {
      return {
        stores: (spec: Record<string, string>) => {
          for (const [name, keys] of Object.entries(spec)) (this as unknown as Record<string, Table>)[name] = new Table(keys.split(',')[0]!.trim());
        },
      };
    }
    async transaction(...args: unknown[]) {
      return (args[args.length - 1] as () => Promise<unknown>)();
    }
  }
  return { default: Dexie };
});

// The other app's database (the field app's): what a sign-in here asks to purge there.
const purged = vi.hoisted(() => ({ calls: [] as unknown[][] }));
vi.mock('./appointmentCopies', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./appointmentCopies')>()),
  purgeAppointmentCopies: async (...args: unknown[]) => void purged.calls.push(args),
}));
// The field app's saved satellite lookups (customers' addresses, P1-B): what a sign-in here asks to purge there.
const roofPurged = vi.hoisted(() => ({ calls: [] as unknown[][] }));
vi.mock('./roofLookupCopies', () => ({ purgeRoofLookupCopies: async (...args: unknown[]) => void roofPurged.calls.push(args) }));

import { crewAppointmentsKey } from '@/lib/jobs/crewAppointments';
import { crewDb, getCachedCrewAppointments, getOwnCachedJob, switchCrewUser, type LocalActuals, type LocalJob } from './crewDb';

const KIT = { userId: '00000000-0000-4000-8000-0000000007a5', fullName: 'Kit Crewman', role: 'crew' as const };
const BO = { userId: '00000000-0000-4000-8000-0000000007a6', fullName: 'Bo Helper', role: 'crew' as const };

const copy = (name: string) => ({
  items: [
    {
      id: 'a7000000-0000-4000-8000-000000000001',
      startsAt: '2026-12-01T13:15:00.000Z',
      localDay: '2026-12-01',
      durationMinutes: 120,
      durationText: '2 hours',
      timeframe: null,
      service: 'Residential Retrofit',
      customer: { name, phone: '(555) 010-0144' },
      address: { street: '18 Pretend Ave', street2: '', city: 'Testville', state: 'PA', zip: '19001', lat: null, lng: null },
      parts: [{ name: 'Closed Cell 2" LP', count: 3 }],
      notes: 'Deposit $1,200 paid',
      flashMessage: null,
      customFields: [],
    },
  ],
  fetchedAt: '2026-12-01T12:00:00.000Z',
});

async function metaKeys(): Promise<string[]> {
  return ((await crewDb().meta.toCollection().primaryKeys()) as string[]).sort();
}

beforeEach(async () => {
  await crewDb().meta.bulkDelete(await metaKeys());
});

describe("the crew phone's booked installs", () => {
  it('reads back through the price stripper, or nothing when there is no copy', async () => {
    expect(await getCachedCrewAppointments(KIT.userId)).toBeNull();
    await crewDb().meta.put({ key: crewAppointmentsKey(KIT.userId), value: copy('Robin Sample') });
    const read = await getCachedCrewAppointments(KIT.userId);
    expect(read?.items[0]?.notes).toBe('Deposit paid');
    expect(await getCachedCrewAppointments(BO.userId)).toBeNull();
  });

  it("another person signing in drops every copy but theirs, and leaves the rest of the phone's notes alone", async () => {
    await switchCrewUser(KIT);
    await crewDb().meta.put({ key: crewAppointmentsKey(KIT.userId), value: copy('Robin Sample') });
    await crewDb().meta.put({ key: crewAppointmentsKey(BO.userId), value: copy('Lee Pretend') });
    await crewDb().meta.put({ key: `load:${KIT.userId}:2026-12-01`, value: {} });
    await crewDb().meta.put({ key: 'alwaysBring', value: { items: ['Ladders'], fetchedAt: '2026-12-01T12:00:00.000Z' } });

    await switchCrewUser(BO);
    expect(await metaKeys()).toEqual([crewAppointmentsKey(BO.userId), 'alwaysBring', `load:${KIT.userId}:2026-12-01`, 'profile'].sort());
    expect(await getCachedCrewAppointments(KIT.userId)).toBeNull();
    expect((await getCachedCrewAppointments(BO.userId))?.items[0]?.customer.name).toBe('Lee Pretend');
  });

  it('the same person signing in again keeps their copy', async () => {
    await switchCrewUser(KIT);
    await crewDb().meta.put({ key: crewAppointmentsKey(KIT.userId), value: copy('Robin Sample') });
    await switchCrewUser(KIT);
    expect((await getCachedCrewAppointments(KIT.userId))?.items).toHaveLength(1);
  });

  it("drops everyone else's booked visits left in the field app's database too (an estimator's customers on a shared tablet)", async () => {
    purged.calls = [];
    await switchCrewUser(KIT);
    expect(purged.calls).toEqual([[KIT.userId, { databases: ['koala-estimator'] }]]);
  });

  it("drops the satellite lookups an estimator saved in the field app's database too (P1-B)", async () => {
    roofPurged.calls = [];
    await switchCrewUser(KIT);
    expect(roofPurged.calls).toEqual([[KIT.userId]]);
  });

  it("a copy left by someone else is dropped even when the phone does not know who used it last", async () => {
    await crewDb().meta.put({ key: crewAppointmentsKey(BO.userId), value: copy('Lee Pretend') });
    await switchCrewUser(KIT);
    expect(await getCachedCrewAppointments(BO.userId)).toBeNull();
    expect(await metaKeys()).toEqual(['profile']);
  });
});

// A shared crew tablet: the lead of one crew types actuals with no signal, the session ends, and
// someone from another crew signs in on the same phone. The job stays on the phone (its actuals are not
// sent yet), with its customer and the customer's prices on its card: only its own person opens it, by a
// link (/crew?j=...) or otherwise; for anyone else it is not on this phone.
describe('a job another person left on a shared phone', () => {
  const JOB = 'f7000000-0000-4000-8000-000000000001';
  const job = (ownerId: string): LocalJob => ({
    id: JOB,
    ownerId,
    job: { jobId: JOB, soldPrices: { countedOnJob: 1, proposals: [] } } as unknown as LocalJob['job'],
    fetchedAt: '2026-12-01T12:00:00.000Z',
  });
  const unsent = (ownerId: string): LocalActuals => ({
    jobId: JOB,
    ownerId,
    rows: [],
    syncState: 'pending',
    mutationId: 'm1',
    lastError: null,
    updatedAt: '2026-12-01T12:05:00.000Z',
    syncedAt: null,
  });

  it('opens only for the person whose job it is', async () => {
    await switchCrewUser(KIT);
    await crewDb().jobs.put(job(KIT.userId));
    await crewDb().actuals.put(unsent(KIT.userId));
    expect((await getOwnCachedJob(JOB, KIT.userId))?.id).toBe(JOB);

    await switchCrewUser(BO);
    // Kept for Kit's actuals that are not sent yet, hidden from Bo.
    expect((await crewDb().jobs.get(JOB))?.ownerId).toBe(KIT.userId);
    expect(await getOwnCachedJob(JOB, BO.userId)).toBeUndefined();

    await switchCrewUser(KIT);
    expect((await getOwnCachedJob(JOB, KIT.userId))?.id).toBe(JOB);
  });

  it('is not on the phone when there is none', async () => {
    expect(await getOwnCachedJob('f7000000-0000-4000-8000-0000000000ff', KIT.userId)).toBeUndefined();
  });
});

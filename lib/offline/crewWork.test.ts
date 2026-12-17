// The field tech sheet's "done" ticks on the crew's phone (lib/offline/crewWork.ts): kept in the crew
// app's IndexedDB per person and job, like the Load list's ticks, so they work with no signal and stay
// after a reload; the person's ticks of a job no longer on the phone go as the next tick is made.
// IndexedDB is an in-memory stand-in for the few Dexie calls made here.
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('dexie', () => {
  type Row = Record<string, unknown>;
  const collection = (rows: Map<unknown, Row>, pred: (r: Row) => boolean) => ({
    and: (more: (r: Row) => boolean) => collection(rows, (r) => pred(r) && more(r)),
    toArray: async () => [...rows.values()].filter(pred),
    primaryKeys: async () => [...rows.entries()].filter(([, r]) => pred(r)).map(([k]) => k),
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

import { crewDb, type LocalJob } from './crewDb';
import { getWorkTicks, toggleWorkDone } from './crewWork';

const KIT = '00000000-0000-4000-8000-0000000007a5';
const BO = '00000000-0000-4000-8000-0000000007a6';
const JOB = '00000000-0000-4000-8000-000000000001';
const GONE = '00000000-0000-4000-8000-000000000009';

const cached = (id: string, ownerId: string) => ({ id, ownerId, job: { jobId: id }, fetchedAt: '2026-12-10T12:00:00Z' }) as unknown as LocalJob;

beforeEach(async () => {
  await crewDb().meta.bulkDelete((await crewDb().meta.toCollection().primaryKeys()) as string[]);
  await crewDb().jobs.bulkDelete((await crewDb().jobs.toCollection().primaryKeys()) as string[]);
  await crewDb().jobs.put(cached(JOB, KIT));
});

describe('work-order ticks on the phone', () => {
  it('ticks a line done and back, kept per person and job', async () => {
    await toggleWorkDone(KIT, JOB, 's:abc');
    expect(await getWorkTicks(KIT, JOB)).toEqual({ 's:abc': true });
    await toggleWorkDone(KIT, JOB, 'a:area:ccsf');
    expect(await getWorkTicks(KIT, JOB)).toEqual({ 's:abc': true, 'a:area:ccsf': true });
    await toggleWorkDone(KIT, JOB, 's:abc');
    expect(await getWorkTicks(KIT, JOB)).toEqual({ 'a:area:ccsf': true });
    // Another person on the same phone has their own.
    expect(await getWorkTicks(BO, JOB)).toEqual({});
  });

  it('reads a broken row as no ticks', async () => {
    await crewDb().meta.put({ key: `work:${KIT}:${JOB}`, value: 'garbage' });
    expect(await getWorkTicks(KIT, JOB)).toEqual({});
    await toggleWorkDone(KIT, JOB, 's:abc');
    expect(await getWorkTicks(KIT, JOB)).toEqual({ 's:abc': true });
  });

  it("drops the person's ticks of a job no longer on the phone, never anyone else's or the load list's", async () => {
    await crewDb().meta.put({ key: `work:${KIT}:${GONE}`, value: { 's:x': true } });
    await crewDb().meta.put({ key: `work:${BO}:${GONE}`, value: { 's:x': true } });
    await crewDb().meta.put({ key: `load:${KIT}:2026-12-10`, value: {} });
    await toggleWorkDone(KIT, JOB, 's:abc');
    const keys = ((await crewDb().meta.toCollection().primaryKeys()) as string[]).sort();
    expect(keys).toEqual([`load:${KIT}:2026-12-10`, `work:${BO}:${GONE}`, `work:${KIT}:${JOB}`].sort());
  });
});

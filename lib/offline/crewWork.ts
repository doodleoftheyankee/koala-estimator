'use client';
// The field tech sheet's "done" ticks on the crew's phone: which lines of a job's work order are done,
// kept in the crew app's IndexedDB per person and job (crewDb meta, lib/jobs/techSheet.ts workTicksKey),
// the way the Load list keeps its ticks (lib/offline/crewLoad.ts), so ticking works with no signal and
// stays after a reload. A tick's key holds no words. The person's ticks of a job no longer on the phone
// go as the next tick is made. Never sent to the server.
import { readWorkTicks, staleWorkTickKeys, toggleWorkTick, workTicksKey, type WorkTicks } from '@/lib/jobs/techSheet';
import { crewDb } from './crewDb';

/** The person's ticks of one job on this phone (none when there are none, or the row does not read). */
export async function getWorkTicks(ownerId: string, jobId: string): Promise<WorkTicks> {
  return readWorkTicks((await crewDb().meta.get(workTicksKey(ownerId, jobId)))?.value);
}

/** Ticks a line of the work order done, or back. */
export async function toggleWorkDone(ownerId: string, jobId: string, itemKey: string): Promise<void> {
  const db = crewDb();
  await db.transaction('rw', db.meta, db.jobs, async () => {
    const key = workTicksKey(ownerId, jobId);
    const current = readWorkTicks((await db.meta.get(key))?.value);
    await db.meta.put({ key, value: toggleWorkTick(current, itemKey) });
    const onPhone = (await db.jobs.where('ownerId').equals(ownerId).primaryKeys()) as string[];
    const stale = staleWorkTickKeys((await db.meta.toCollection().primaryKeys()) as string[], ownerId, [...onPhone, jobId]);
    if (stale.length) await db.meta.bulkDelete(stale);
  });
}

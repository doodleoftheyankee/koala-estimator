// The background sync and the roof photos: the photos are fetched after the sync, never as part of it,
// so typed actuals and "Sync now" never wait for a picture. The crew app's own IndexedDB
// (fake-indexeddb) and a stand-in server. Made-up ids only.
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('./blowerDoor', () => ({ refreshBlowerDoorSettings: async () => undefined, syncBlowerDoor: async () => undefined }));
import { crewDb, type LocalJob } from './crewDb';
import { crewSyncAll, isCrewSyncing } from './crewSync';

const ME = '00000000-0000-4000-8000-0000000007a5';
const JOB = '00000000-0000-4000-8000-000000000001';
const calls: string[] = [];
let photo!: () => void;

beforeEach(async () => {
  calls.length = 0;
  const gate = new Promise<void>((r) => (photo = r));
  vi.stubGlobal('navigator', { onLine: true });
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    calls.push(`${init?.method ?? 'GET'} ${url}`);
    if (url.endsWith('/roof')) {
      await gate;
      return new Response(JSON.stringify({ state: 'none', stamp: 's1' }));
    }
    return new Response('{}', { status: 503 });
  });
  await crewDb().jobs.put({ id: JOB, ownerId: ME, job: { jobId: JOB, scheduledStart: '2026-12-23', roof: { state: 'done', stamp: 's1' } }, fetchedAt: '2026-12-23T12:00:00Z' } as unknown as LocalJob);
});
afterEach(() => vi.unstubAllGlobals());
const roofs = () => calls.filter((c) => c.endsWith('/roof'));

it('a sync ends before the roof photos come, and another runs while they do, with one photo at a time', async () => {
  await crewSyncAll(ME);
  await vi.waitFor(() => expect(roofs()).toHaveLength(1));
  expect(isCrewSyncing()).toBe(false);
  // Sync now, or actuals typed since: a whole new round, though the photo is still coming.
  calls.length = 0;
  await crewSyncAll(ME);
  expect(calls).toContain('GET /api/crew/jobs');
  expect(roofs()).toHaveLength(0);
  photo();
  await vi.waitFor(async () => expect(await crewDb().meta.get(`roof:${ME}:${JOB}`)).toBeTruthy());
});

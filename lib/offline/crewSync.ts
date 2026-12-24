'use client';
// Network side of the crew app: pulls assigned jobs, pushes actuals drafts through an outbox,
// and changes job status (online only). Safe to call often; one full sync runs at a time.
import { z } from 'zod';
import { crewAppointmentsResponseSchema } from '@/lib/appointments/wire';
import { crewJobsResponseSchema, savedActualSchema, serverActualSchema, skippedActualSchema, type ActualsSyncResponse } from '@/lib/jobs/crew';
import { CREW_APP_HEADER, CREW_APP_READS_BOOKINGS } from '@/lib/jobs/crewBooked';
import { CREW_APP_PRICES_HEADER, CREW_APP_READS_PRICES } from '@/lib/jobs/crewPrices';
import { CREW_APP_READS_SCOPE, CREW_APP_SCOPE_HEADER } from '@/lib/jobs/crewScope';
import { crewAppointmentsCopy, crewAppointmentsKey } from '@/lib/jobs/crewAppointments';
import type { JobStatus } from '@/lib/jobs/status';
import { ALWAYS_BRING_KEY, crewDb, type LocalActuals } from './crewDb';
import { applyActualsResult, buildActualsBody, mergeServerJobs, withStatus } from './crewSyncCore';
import { refreshBlowerDoorSettings, syncBlowerDoor } from './blowerDoor';
import { prefetchRoofs } from './crewRoof';
import { noCrewKey } from '@/lib/jobs/crewApp';

const uuid = () => crypto.randomUUID();
let running: Promise<void> | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((fn) => fn());

/** For useSyncExternalStore: re-render when a full sync starts or ends. */
export function subscribeCrewSync(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
export const isCrewSyncing = () => running !== null;

export class CrewAuthRequiredError extends Error {}

const responseSchema = z.union([
  z.object({
    status: z.literal('applied'),
    rows: z.number(),
    saved: z.array(savedActualSchema),
    conflicts: z.array(serverActualSchema),
    skipped: z.array(skippedActualSchema).optional(),
  }),
  z.object({ status: z.enum(['locked', 'conflict', 'invalid', 'error', 'rejected']), error: z.string() }),
]);

const offlineMessage = () => (navigator.onLine ? 'Could not reach the server.' : 'Offline. Will sync when back online.');

async function postActuals(body: unknown): Promise<ActualsSyncResponse> {
  let res: Response;
  try {
    // The header says this app shows the whole job's person-hours (and sends them as it holds them).
    res = await fetch('/api/crew/actuals', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', [CREW_APP_HEADER]: CREW_APP_READS_BOOKINGS },
      body: JSON.stringify(body),
    });
  } catch {
    return { status: 'error', error: offlineMessage() };
  }
  if (res.status === 401) throw new CrewAuthRequiredError('Signed out');
  const parsed = responseSchema.safeParse(await res.json().catch(() => null));
  return parsed.success ? parsed.data : { status: 'error', error: `The server answered ${res.status}. Will retry.` };
}

/**
 * Pushes one job's actuals if they have unsynced edits made by `ownerId` (a draft parked by
 * another user on this phone waits for them: it must never go out under someone else's session).
 * Returns the stored draft and the server's answer.
 */
export async function syncActuals(
  jobId: string,
  ownerId: string,
): Promise<{ record: LocalActuals | undefined; status: ActualsSyncResponse['status'] | null }> {
  const record = await crewDb().actuals.get(jobId);
  if (!record || record.ownerId !== ownerId || (record.syncState !== 'pending' && record.syncState !== 'error')) return { record, status: null };
  // The phone's copy of the job: a row of an area it no longer has is never sent.
  const job = (await crewDb().jobs.get(jobId))?.job;
  const built = buildActualsBody(record, job);
  if (built.ok && built.body.rows.length === 0) {
    // Nothing differs from the server (e.g. a value typed and then put back).
    const synced: LocalActuals = { ...record, syncState: 'synced', lastError: null };
    await crewDb().actuals.put(synced);
    return { record: synced, status: 'applied' };
  }
  if (!built.ok) {
    const invalid: LocalActuals = { ...record, syncState: 'invalid', lastError: built.error };
    await crewDb().actuals.put(invalid);
    return { record: invalid, status: 'invalid' };
  }
  const res = await postActuals(built.body);
  let result: LocalActuals | undefined;
  await crewDb().transaction('rw', crewDb().actuals, async () => {
    const current = await crewDb().actuals.get(jobId);
    if (!current) return;
    result = applyActualsResult(current, { mutationId: record.mutationId, rows: built.body.rows }, res, new Date().toISOString(), uuid, job);
    await crewDb().actuals.put(result);
  });
  return { record: result, status: res.status };
}

/**
 * Pushes the signed-in user's drafts with unsynced edits. True when one needs another round:
 * two phones created the same row at once (pull, then retry), or a merge left rows to re-send.
 */
async function pushAll(ownerId: string): Promise<boolean> {
  const pending = (await crewDb().actuals.where('syncState').anyOf('pending', 'error').toArray()).filter((d) => d.ownerId === ownerId);
  let again = false;
  for (const d of pending) {
    if (!navigator.onLine) break;
    const { record, status } = await syncActuals(d.jobId, ownerId);
    if (status === 'conflict' || (status === 'applied' && record?.syncState === 'pending')) again = true;
  }
  return again;
}

/**
 * When this phone last had a job's status change confirmed by the server (ms). A pull asked before
 * that may carry the old status; it keeps the new one (mergeServerJobs keepStatusOf).
 */
const statusConfirmedAt = new Map<string, number>();

/** Refreshes the cached jobs (and their server actuals) from the server. */
export async function pullJobs(ownerId: string): Promise<boolean> {
  const askedAt = Date.now();
  let res: Response;
  try {
    // This app reads bookings as jobs, the sold scope and the customer's prices: the server shapes the
    // answer for it (an older app, without these headers, gets what it always got).
    res = await fetch('/api/crew/jobs', {
      cache: 'no-store',
      headers: { [CREW_APP_HEADER]: CREW_APP_READS_BOOKINGS, [CREW_APP_SCOPE_HEADER]: CREW_APP_READS_SCOPE, [CREW_APP_PRICES_HEADER]: CREW_APP_READS_PRICES },
    });
  } catch {
    return false; // offline or flaky signal; the next cycle retries
  }
  if (res.status === 401) throw new CrewAuthRequiredError('Signed out');
  if (!res.ok) return false;
  const parsed = crewJobsResponseSchema.safeParse(await res.json().catch(() => null));
  if (!parsed.success) return false;
  const db = crewDb();
  const alwaysBring = parsed.data.alwaysBring;
  await db.transaction('rw', db.jobs, db.actuals, db.meta, async () => {
    // The owner's always-bring list for the load list; kept as it was when the server left it out.
    if (alwaysBring) await db.meta.put({ key: ALWAYS_BRING_KEY, value: { items: alwaysBring, fetchedAt: parsed.data.fetchedAt } });
    // Whether the crew member signed in is on no crew (the empty list then says why).
    await db.meta.put({ key: noCrewKey(ownerId), value: parsed.data.noCrew === true });
    const plan = mergeServerJobs({
      jobs: await db.jobs.toArray(),
      drafts: await db.actuals.toArray(),
      server: parsed.data.jobs,
      ownerId,
      now: new Date().toISOString(),
      newId: uuid,
      keepStatusOf: new Set([...statusConfirmedAt].filter(([, at]) => at >= askedAt).map(([id]) => id)),
    });
    if (plan.putJobs.length) await db.jobs.bulkPut(plan.putJobs);
    if (plan.deleteJobIds.length) await db.jobs.bulkDelete(plan.deleteJobIds);
    if (plan.putDrafts.length) await db.actuals.bulkPut(plan.putDrafts);
    if (plan.deleteDraftIds.length) await db.actuals.bulkDelete(plan.deleteDraftIds);
  });
  return true;
}

/**
 * Downloads the crew's booked installs (today and the next 7 days, GET /api/crew/appointments)
 * into the phone's copy (meta crewAppointmentsKey(ownerId)), replacing it whole, so an install
 * the office moved to another crew or that left the booking system disappears too. Offline, a
 * failed request or an answer that does not read keeps the copy the phone has; the next cycle
 * tries again. Only a sign-out throws. The answer is read through crewAppointmentsResponseSchema,
 * which puts every text through the price stripper once more.
 */
export async function pullAppointments(ownerId: string): Promise<boolean> {
  let res: Response;
  try {
    res = await fetch('/api/crew/appointments', { cache: 'no-store' });
  } catch {
    return false; // offline or flaky signal; the next cycle retries
  }
  if (res.status === 401) throw new CrewAuthRequiredError('Signed out');
  if (!res.ok) return false;
  const parsed = crewAppointmentsResponseSchema.safeParse(await res.json().catch(() => null));
  if (!parsed.success) return false;
  await crewDb().meta.put({ key: crewAppointmentsKey(ownerId), value: crewAppointmentsCopy(parsed.data) });
  return true;
}

/**
 * Full cycle: push edits, pull jobs and the booked installs, and push again if a conflict or merge
 * left rows to send. Once it has ended, the saved roofs of a few jobs are brought onto the phone beside
 * it (their photos are large: no actuals and no Sync now wait for them). The blower door tool's programs are cached and its saved readings (test-outs)
 * sent here too, so a reading taken with no signal goes out on the crew app's next sync (neither
 * ever throws).
 */
export function crewSyncAll(ownerId: string): Promise<void> {
  if (running) return running;
  const cycle = (async () => {
    if (!navigator.onLine) return;
    const again = await pushAll(ownerId);
    await refreshBlowerDoorSettings();
    await syncBlowerDoor(ownerId);
    await pullJobs(ownerId);
    await pullAppointments(ownerId);
    if (again) await pushAll(ownerId);
  })().finally(() => {
    running = null;
    emit();
  });
  running = cycle;
  emit();
  // The roofs saved for the jobs (the tech sheet's Roof card), a few a round; never a lookup, and not
  // after a cycle that failed (signed out).
  cycle.then(
    () => (navigator.onLine ? prefetchRoofs(ownerId) : undefined),
    () => undefined,
  );
  return cycle;
}

const statusResponse = z.object({
  status: z.enum(['scheduled', 'in_progress', 'completed', 'cancelled']),
  startedAt: z.string().nullable(),
  completedAt: z.string().nullable(),
});

/** Starts or completes a job. Online only: nothing is queued. */
export async function setJobStatus(jobId: string, status: JobStatus): Promise<{ ok: true } | { ok: false; error: string; blockers?: string[] }> {
  let res: Response;
  try {
    res = await fetch(`/api/crew/jobs/${encodeURIComponent(jobId)}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', [CREW_APP_HEADER]: CREW_APP_READS_BOOKINGS },
      body: JSON.stringify({ status }),
    });
  } catch {
    return { ok: false, error: 'No signal. Try again when you are back online; your actuals are saved on this phone.' };
  }
  if (res.status === 401) throw new CrewAuthRequiredError('Signed out');
  const json: unknown = await res.json().catch(() => null);
  const ok = statusResponse.safeParse(json);
  if (!res.ok || !ok.success) {
    const err = z.object({ error: z.string(), blockers: z.array(z.string()).optional() }).safeParse(json);
    return { ok: false, error: err.success ? err.data.error : `The server answered ${res.status}.`, blockers: err.success ? err.data.blockers : undefined };
  }
  statusConfirmedAt.set(jobId, Date.now());
  await crewDb().transaction('rw', crewDb().jobs, async () => {
    const cached = await crewDb().jobs.get(jobId);
    if (cached) await crewDb().jobs.put({ ...cached, job: withStatus(cached.job, ok.data) });
  });
  return { ok: true };
}

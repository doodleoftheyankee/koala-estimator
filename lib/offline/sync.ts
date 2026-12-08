'use client';
// Network side of offline sync: pushes pending estimates, pulls the pricing bundle and
// remote estimates. Safe to call often; only one run is in flight at a time.
import { fieldAppointmentsResponseSchema, type FieldAppointment } from '@/lib/appointments/wire';
import type { PricingBundle } from '@/lib/pricing';
import type { RemoteEstimate, SyncResponse } from '@/lib/sync/protocol';
import { appointmentsKey, db, dropEstimateCopies, getCachedBundle, META, setMeta, type CachedAppointments, type LocalEstimate } from './db';
import { applySyncResult, mergeRemote } from './syncCore';
import { syncPhotos } from './photos';
import { refreshBlowerDoorSettings, syncBlowerDoor } from './blowerDoor';

const uuid = () => crypto.randomUUID();
type Listener = () => void;
const listeners = new Set<Listener>();
let running: Promise<void> | null = null;

export function onSyncChange(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
const emit = () => listeners.forEach((fn) => fn());

export class AuthRequiredError extends Error {}

// Can Koala be reached? (L36) A 503 from Koala's own server means its database or sign-in service
// is not answering: not a sign-out, and not this phone's signal. The field app says "Can't reach
// Koala right now" while it lasts; work stays on the phone and syncs when Koala answers again.
let reachable = true;
const reachListeners = new Set<Listener>();
function setReachable(r: boolean) {
  if (r === reachable) return;
  reachable = r;
  reachListeners.forEach((fn) => fn());
}
/** Records what a response from Koala says about reaching it. */
function noteResponse(res: Response) {
  setReachable(res.status !== 503);
}
/** A request that threw: with signal, Koala itself did not answer. */
function noteFailure() {
  if (navigator.onLine) setReachable(false);
}
export function isReachable(): boolean {
  return reachable;
}
export function onReachChange(fn: Listener): () => void {
  reachListeners.add(fn);
  return () => reachListeners.delete(fn);
}
/** What an estimate's sync says while Koala cannot be reached. */
export const UNREACHABLE_SYNC_ERROR = "Can't reach Koala right now. Your change is saved on this phone.";

async function postSync(record: LocalEstimate): Promise<SyncResponse> {
  try {
    const res = await fetch('/api/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mutationId: record.mutationId, baseRowVersion: record.draft.rowVersion, draft: record.draft }),
    });
    noteResponse(res);
    if (res.status === 401) throw new AuthRequiredError('Signed out');
    if (res.status === 503) return { status: 'error', error: UNREACHABLE_SYNC_ERROR };
    return (await res.json()) as SyncResponse;
  } catch (e) {
    if (e instanceof AuthRequiredError) throw e;
    noteFailure();
    return { status: 'error', error: navigator.onLine ? 'Could not reach the server.' : 'Offline. Will sync when back online.' };
  }
}

/** Pushes one estimate. Returns the stored record afterwards. */
export async function syncEstimate(id: string): Promise<LocalEstimate | undefined> {
  const record = await db().estimates.get(id);
  if (!record || !['pending', 'error'].includes(record.syncState)) return record;
  const sentMutationId = record.mutationId;
  const res = await postSync(record);
  // Removed from Koala for good (the old demo's): nothing can save it, so the copy, its photos and
  // its saved lookups go, and the Field app tells the owner once. Never left "Needs fixing".
  if (res.status === 'invalid' && res.removed) {
    await dropEstimateCopies([id]);
    emit();
    return undefined;
  }
  let result: LocalEstimate | undefined;
  await db().transaction('rw', db().estimates, async () => {
    const current = await db().estimates.get(id);
    if (!current) return;
    result = applySyncResult(current, sentMutationId, res, new Date().toISOString());
    await db().estimates.put(result);
  });
  if (res.status === 'applied' && res.repriced) await refreshBundle();
  emit();
  return result;
}

async function pushAll(): Promise<void> {
  const pending = await db().estimates.where('syncState').anyOf('pending', 'error').toArray();
  for (const r of pending) {
    if (!navigator.onLine) break;
    await syncEstimate(r.id);
  }
}

/** Fetches the pricing bundle if it changed (ETag). Returns the cached or new bundle. */
export async function refreshBundle(): Promise<PricingBundle | null> {
  const cached = await getCachedBundle();
  try {
    // The bundle's own ETag covers the pricing hash and the town new estimates start in; a bundle
    // cached before it carried one is fetched again.
    const res = await fetch('/api/bundle', { headers: cached ? { 'If-None-Match': cached.etag ?? `"${cached.hash}"` } : {} });
    noteResponse(res);
    if (res.status === 401) throw new AuthRequiredError('Signed out');
    if (res.status === 304) return cached;
    if (!res.ok) return cached;
    const bundle = (await res.json()) as PricingBundle;
    await setMeta(META.bundle, bundle);
    emit();
    return bundle;
  } catch (e) {
    if (e instanceof AuthRequiredError) throw e;
    noteFailure();
    return cached;
  }
}

/** Pulls recent estimates from the server into the device. */
export async function pullEstimates(ownerId: string): Promise<void> {
  let res: Response;
  try {
    res = await fetch('/api/estimates');
  } catch {
    noteFailure();
    return; // offline or flaky signal; next cycle retries
  }
  noteResponse(res);
  if (res.status === 401) throw new AuthRequiredError('Signed out');
  if (!res.ok) return;
  const { estimates } = (await res.json()) as { estimates: RemoteEstimate[] };
  await db().transaction('rw', db().estimates, async () => {
    for (const remote of estimates) {
      const merged = mergeRemote(await db().estimates.get(remote.id), remote, ownerId, uuid());
      if (merged) await db().estimates.put(merged);
    }
  });
  // The phone now has the server's list: this is the time "Synced 2 min ago" counts from.
  await setMeta(META.lastSync, new Date().toISOString());
  emit();
}

/**
 * Downloads the signed-in person's booked visits (today and the next 7 days) into the phone's copy
 * (meta appointmentsKey(ownerId)), replacing it whole, so a visit the office moved away or that
 * left the booking system disappears too. Offline, a failed request or an answer that does not
 * read keeps the copy the phone has; the next cycle tries again. Only a sign-out throws.
 */
export async function refreshAppointments(ownerId: string): Promise<void> {
  let res: Response;
  try {
    res = await fetch('/api/field/appointments', { cache: 'no-store' });
  } catch {
    noteFailure();
    return;
  }
  noteResponse(res);
  if (res.status === 401) throw new AuthRequiredError('Signed out');
  if (!res.ok) return;
  const parsed = fieldAppointmentsResponseSchema.safeParse(await res.json().catch(() => null));
  if (!parsed.success) return;
  const copy: CachedAppointments = { items: parsed.data.appointments, fetchedAt: parsed.data.fetchedAt };
  await setMeta(appointmentsKey(ownerId), copy);
  emit();
}

/**
 * One booked estimate visit from the server, for a /field?appt= link the phone's list does not have
 * (the owner or the office starting an estimate from someone else's visit on the Schedule). Null
 * when there is none the person may start from, or no answer. Never kept as the phone's list.
 */
export async function fetchAppointment(id: string): Promise<FieldAppointment | null> {
  let res: Response;
  try {
    res = await fetch(`/api/field/appointments?id=${encodeURIComponent(id)}`, { cache: 'no-store' });
  } catch {
    noteFailure();
    return null;
  }
  noteResponse(res);
  if (res.status === 401) throw new AuthRequiredError('Signed out');
  if (!res.ok) return null;
  const parsed = fieldAppointmentsResponseSchema.safeParse(await res.json().catch(() => null));
  return parsed.success ? (parsed.data.appointments.find((a) => a.id === id) ?? null) : null;
}

/** Loads one estimate from the server (office opening someone's estimate from the list). */
export async function fetchEstimate(id: string, ownerId: string): Promise<LocalEstimate | null> {
  const local = await db().estimates.get(id);
  try {
    const res = await fetch(`/api/estimates/${id}`);
    noteResponse(res);
    if (!res.ok) return local ?? null;
    const remote = (await res.json()) as RemoteEstimate;
    const merged = mergeRemote(local, remote, ownerId, uuid());
    if (merged) await db().estimates.put(merged);
    emit();
    return merged ?? local ?? null;
  } catch {
    return local ?? null;
  }
}

/**
 * Full cycle: push local edits, then refresh bundle and pull. The booked visits are downloaded
 * first (the day's list matters most at the door). The blower door tool's programs are cached and
 * its saved readings sent here too, so they are on the phone and sent without the tool being
 * opened (neither ever throws).
 */
export function syncAll(ownerId: string): Promise<void> {
  if (running) return running;
  running = (async () => {
    if (!navigator.onLine) return;
    await refreshBundle();
    // Koala not answering (L36): nothing to push to; the next cycle tries again.
    if (!reachable) return;
    await refreshAppointments(ownerId);
    await pushAll();
    await syncPhotos();
    await refreshBlowerDoorSettings();
    await syncBlowerDoor(ownerId);
    await pullEstimates(ownerId);
  })().finally(() => {
    running = null;
    emit();
  });
  return running;
}

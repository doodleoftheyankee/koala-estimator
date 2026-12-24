'use client';
// The crew app's side of the tech sheet's Roof card: asks the server for a job's roof (POST when the
// sheet is opened with signal: the server shows the saved lookup, or looks the house up once; GET in
// the background sync, which never causes a lookup), paints the small picture on the phone with the
// printed report's own painter (lib/roof/draw paintRoofMap) and keeps the card and the picture with
// the job (lib/offline/crewRoofCore.ts), so the sheet shows the roof with no signal. One request at a
// time per job; never throws.
import { mapShapes, paintRoofMap } from '@/lib/roof/draw';
import { jobRoofAnswerSchema, type JobRoofAnswer, type RoofDrawing } from '@/lib/roof/jobCard';
import { crewDb, getOwnCachedJob } from './crewDb';
import { haveStamp, pictureWithin, readSavedRoof, roofKey, roofToKeep, staleRoofKeys, wantsRoof, type SavedRoof } from './crewRoofCore';

/** While a lookup another phone (or this one) started is running, ask again this often, this many times. */
const POLL_MS = 4000;
const POLLS = 25;
/** A background read of a roof is given up after this long, so one stuck on weak signal never holds the later ones. */
const READ_TIMEOUT_MS = 90_000;
/** Roofs the background sync fetches in one round (each brings the lookup's photo once). */
const PREFETCH_A_ROUND = 3;

const looking = new Set<string>();
/** The jobs whose "Try again" was tapped while another ask was still out: it goes out after that one. */
const retryNext = new Set<string>();
/** The jobs whose open sheet asked and got no answer (not kept: the next open asks again). */
const unreachable = new Set<string>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((fn) => fn());
/** For useSyncExternalStore: the jobs whose roof is being looked up right now, or could not be loaded. */
export function subscribeRoofLooking(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
export const isRoofLooking = (jobId: string): boolean => looking.has(jobId) || retryNext.has(jobId);
export const isRoofUnreachable = (jobId: string): boolean => unreachable.has(jobId);

/** The person's kept roof of a job, or null. A Dexie promise, so a live query (useLive) follows it. */
export function getSavedRoof(ownerId: string, jobId: string): Promise<SavedRoof | null> {
  return crewDb()
    .meta.get(roofKey(ownerId, jobId))
    .then((r) => readSavedRoof(r?.value));
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/**
 * The card's picture: the lookup's photo (when it has one) with the outline and the face numbers on
 * it, painted as the printed report paints it, as a JPEG within the bound. Null when there is nothing
 * to draw or the browser cannot paint it.
 */
export async function paintRoofPicture(d: RoofDrawing): Promise<string | null> {
  if (typeof document === 'undefined' || (!d.photo && !d.outline.length)) return null;
  try {
    const photo = d.photo ? await loadImage(d.photo.src) : null;
    const shapes = mapShapes({ ...d, photo: d.photo }, d.excluded);
    const font = getComputedStyle(document.body).getPropertyValue('--f-num').trim() || undefined;
    return pictureWithin((size, quality) => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = size;
      const g = canvas.getContext('2d');
      if (!g) return null;
      paintRoofMap(g, size, shapes, null, { edges: false, font, photo });
      try {
        return canvas.toDataURL('image/jpeg', quality);
      } catch {
        return null;
      }
    });
  } catch {
    return null;
  }
}

async function ask(jobId: string, init: { method: 'GET'; have: string | null } | { method: 'POST'; have: string | null; retry: boolean }): Promise<JobRoofAnswer | null> {
  const url = `/api/crew/jobs/${encodeURIComponent(jobId)}/roof`;
  const stop = new AbortController();
  const timer = init.method === 'GET' ? setTimeout(() => stop.abort(), READ_TIMEOUT_MS) : undefined;
  try {
    const res =
      init.method === 'GET'
        ? await fetch(init.have ? `${url}?have=${encodeURIComponent(init.have)}` : url, { cache: 'no-store', signal: stop.signal })
        : await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ have: init.have, ...(init.retry ? { retry: true } : {}) }) });
    if (!res.ok) return null;
    const parsed = jobRoofAnswerSchema.safeParse(await res.json().catch(() => null));
    return parsed.success ? parsed.data : null;
  } catch {
    return null; // no signal: the next open tries again
  } finally {
    clearTimeout(timer);
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** `looked`: the server said a lookup was running while this ask was out. */
interface Ask {
  ensure: boolean;
  retry: boolean;
  looked: boolean;
  done: Promise<void>;
}
const inFlight = new Map<string, Ask>();

/**
 * Brings a job's roof onto the phone. ensure: the sheet is open with signal, so the server may look
 * the house up (once for the job; `retry`: the person tapped "Try again"); otherwise only what is
 * saved for the job is read. While a lookup runs, asks again until it is done. `closed`: the job is
 * completed or cancelled, so no lookup runs for it.
 */
export function refreshJobRoof(ownerId: string, jobId: string, opts: { ensure: boolean; retry?: boolean; closed?: boolean }): Promise<void> {
  const key = roofKey(ownerId, jobId);
  const running = inFlight.get(key);
  if (running && opts.retry && !running.retry) {
    // "Try again" tapped while the sheet's opening check (or a background read) is still out: said to
    // be looking at once, and sent after it. When a lookup ran meanwhile, that was the try asked for.
    retryNext.add(jobId);
    emit();
    return running.done
      .then(() => refreshJobRoof(ownerId, jobId, { ...opts, retry: !running.looked }))
      .finally(() => {
        retryNext.delete(jobId);
        emit();
      });
  }
  // A sheet opened while the background sync is only reading asks its own way after it.
  if (running) return opts.ensure && !running.ensure ? running.done.then(() => refreshJobRoof(ownerId, jobId, opts)) : running.done;
  const mine: Ask = { ensure: opts.ensure, retry: opts.retry === true, looked: false, done: Promise.resolve() };
  mine.done = (async () => {
    if (typeof navigator === 'undefined' || !navigator.onLine) return;
    const saved = await getSavedRoof(ownerId, jobId);
    const have = haveStamp(saved);
    // Only the sheet's own new ask takes back "no answer" before it has one: the background sync's read
    // may get none either.
    if (opts.ensure && unreachable.delete(jobId)) emit();
    // "Looking up" shows wherever this ask may start a lookup: nothing kept yet, Try again, or a last
    // answer that may not hold any more (no address, switched off, too many: the office may have put it
    // right). A kept roof, a remembered failure and a finished job keep their words while they are checked.
    const mayStart = saved === null || opts.retry === true || (!opts.closed && saved.state !== 'done' && saved.state !== 'failed');
    if (opts.ensure && mayStart) {
      looking.add(jobId);
      emit();
    }
    let answer = await ask(jobId, opts.ensure ? { method: 'POST', have, retry: opts.retry === true } : { method: 'GET', have });
    for (let i = 0; answer?.state === 'looking' && i < POLLS && navigator.onLine; i++) {
      mine.looked = true;
      if (!looking.has(jobId)) {
        looking.add(jobId);
        emit();
      }
      await sleep(POLL_MS);
      // The same ask again (never Try again): a job that waited on another job's lookup of the house
      // is then given it; the server pays for at most one lookup however often it is asked.
      answer = await ask(jobId, opts.ensure ? { method: 'POST', have, retry: false } : { method: 'GET', have });
    }
    if (opts.ensure && (!answer || answer.state === 'looking')) unreachable.add(jobId);
    if (!answer) return;
    if (!opts.ensure && answer.state !== 'looking') unreachable.delete(jobId);
    const picture = answer.state === 'done' && answer.drawing ? await paintRoofPicture(answer.drawing) : null;
    const keep = roofToKeep(answer, saved, picture, new Date().toISOString());
    // Only for a job still on the phone for this person.
    if (keep && (await getOwnCachedJob(jobId, ownerId))) await crewDb().meta.put({ key, value: keep });
  })()
    .catch((e) => console.error('[roof] could not bring the roof of a job onto this phone', e))
    .finally(() => {
      inFlight.delete(key);
      looking.delete(jobId);
      emit();
    });
  inFlight.set(key, mine);
  return mine.done;
}

/**
 * The background sync's part: the roofs the server has saved for the person's jobs that the phone
 * does not keep yet (the job's stamp, from GET /api/crew/jobs), the soonest jobs first, a few a
 * round, so the sheets show the roof with no signal without each being opened first. Reads only:
 * never causes a lookup. Drops the kept roofs of jobs no longer on the phone. One round at a time,
 * beside the sync and never part of it (crewSyncAll): a picture is large, and hours never wait for it.
 */
export function prefetchRoofs(ownerId: string): Promise<void> {
  round ??= bringRoofs(ownerId)
    .catch((e) => console.error('[roof] could not bring the roofs of the jobs onto this phone', e))
    .finally(() => {
      round = null;
    });
  return round;
}
let round: Promise<void> | null = null;

async function bringRoofs(ownerId: string): Promise<void> {
  const db = crewDb();
  const jobs = await db.jobs.where('ownerId').equals(ownerId).toArray();
  const stale = staleRoofKeys((await db.meta.toCollection().primaryKeys()) as string[], ownerId, jobs.map((j) => j.id));
  if (stale.length) await db.meta.bulkDelete(stale);
  const wanted: string[] = [];
  for (const j of [...jobs].sort((a, b) => (a.job.scheduledStart ?? '9999').localeCompare(b.job.scheduledStart ?? '9999'))) {
    if (wanted.length >= PREFETCH_A_ROUND) break;
    if (wantsRoof(j.job, await getSavedRoof(ownerId, j.id))) wanted.push(j.id);
  }
  for (const id of wanted) {
    if (!navigator.onLine) break;
    await refreshJobRoof(ownerId, id, { ensure: false });
  }
}

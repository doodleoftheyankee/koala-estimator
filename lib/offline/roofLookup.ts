'use client';
// Asks the server for a satellite roof lookup (app/api/roof). Needs a connection; nothing here is
// queued or saved with the estimate (the area keeps where its number came from: lib/roof/apply).
//
// Lookups live here, one per house (estimate + address; the Roof lookup page uses no estimate), so
// every area of the estimate shares the result, the overhang, the face choices, the answers about
// the roof's parts (what is under each lower roof) and the roofing waste for this visit, and the sheet can close and open again: a lookup in flight keeps going (only Stop
// cancels it). Reopening the sheet, or opening it on another area of the same estimate, doesn't pay
// for another lookup; after a reload the server sends back its saved lookup of the same house
// instead of paying again. Which number an attic area uses (attic floor or roof deck) is kept per
// area. "Start an estimate here" on the Roof lookup page hands its lookup to the new estimate
// (seedHouse), across the page change, so opening the new area's lookup doesn't ask again.
//
// The house check ("Right house") and the choices (the overhang, the answers about the roof's parts,
// the faces, the waste) are saved with the lookup on the server (PATCH /api/roof/[id], P1-A) and
// come back with it: after a reload, from a saved lookup, and on Start an estimate here, nothing is
// asked again. New lookup tells the server which lookup it replaces, and the same house (its outline
// overlapping by 90% or more) keeps the check. A roof tapped instead ("Wrong house?") takes the check
// off the lookup it replaces. Saving needs a connection: a save that can't be sent waits for one.
import { useSyncExternalStore } from 'react';
import { addressKey, DEFAULT_OVERHANG_IN, isRoofResult, type FaceGroup, type LatLng, type RoofChoices, type RoofPick, type RoofResult } from '@/lib/roof/lookup';
import { asCheck, choicesFrom, firstName, hasChoices, readChoices, type LookupCheck, type LookupChoices } from '@/lib/roof/choices';
import type { RecentLookup } from '@/lib/roof/recent';
import type { StructureRole } from '@/lib/roof/structures';

export interface RoofLookup {
  lookupId: string;
  result: RoofResult;
  /** The server sent back a saved lookup of the same house (no new charge). */
  reused: boolean;
  /** When the lookup was made (ISO time). */
  lookedUpAt: string;
  /** The spot the estimator tapped on the photo, or null for the address. */
  pin: LatLng | null;
  /** The house check saved with this lookup (who said it is the right house, and when); missing or null: none. */
  check?: LookupCheck | null;
  /** The estimator's choices saved with this lookup; missing or null: none saved. */
  choices?: LookupChoices | null;
}

export class LookupFailed extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
  }
}

export type FaceChoices = Pick<RoofChoices, 'excluded' | 'unmatchedOut'>;
/** The roles the estimator gave the roof's parts, by structure id. */
export type StructureAnswers = Readonly<Record<string, StructureRole>>;

export interface HouseLookup {
  running: { startedAt: number; pin: LatLng | null; controller: AbortController } | null;
  last: RoofLookup | null;
  error: LookupFailed | null;
  /** The request that failed, for Try again. */
  failed: { pin: LatLng | null; fresh: boolean } | null;
  /** The overhang chosen for this house; null = the default. */
  overhangIn: number | null;
  /** Face choices for `last`, per group (house areas share one, garages another); missing = the defaults. */
  faces: Partial<Record<FaceGroup, FaceChoices>>;
  /**
   * What the estimator said is under each of the roof's parts for `last` (lib/roof/structures: a
   * lower roof is a garage, living space or left out), by structure id; missing = the defaults
   * (a lower roof not answered yet). The face choices stay editable inside a part.
   */
  roles: StructureAnswers;
  /** The estimator said the outline is on the right house (for `last`). */
  confirmed: boolean;
  /** Who said so and when ("Confirmed today 7:30 AM by Pat"), while `confirmed`; else null. */
  check: LookupCheck | null;
  /** Roofing waste percent chosen for this house; null = the default. */
  wastePct: number | null;
  /**
   * The address Google matched when this house was last looked up by its address, kept when a roof
   * tapped on the photo (which has none) replaces it: "Start an estimate here" uses it.
   */
  matchedAddress: string | null;
  /** The estimator stopped the last lookup ("Lookup stopped."), until the next change to the house. */
  stopped: boolean;
}

export interface LookupRequest {
  /** The estimate and area it is for; null on the Roof lookup page. */
  estimateId: string | null;
  areaId: string | null;
  /** The estimate's address (the house this lookup belongs to). */
  address: string;
  /** Look up this spot instead of the address (the estimator tapped the right roof). */
  pin?: LatLng | null;
  /** Pay for a new lookup even if the server has a saved one ("Look up again"). */
  fresh?: boolean;
}

const EMPTY: HouseLookup = { running: null, last: null, error: null, failed: null, overhangIn: null, faces: {}, roles: {}, confirmed: false, check: null, wastePct: null, matchedAddress: null, stopped: false };
/** A new result's address, or the one kept from the house's earlier address lookup. */
const matchedFor = (key: string, lookup: RoofLookup) => lookup.result.address ?? houses.get(key)?.matchedAddress ?? null;
const houses = new Map<string, HouseLookup>();
const picks = new Map<string, RoofPick>();
const listeners = new Set<() => void>();

/** One house: the estimate (none on the Roof lookup page) and its address however it was typed. */
export const houseKey = (estimateId: string | null, address: string) => `${estimateId ?? 'page'}|${addressKey(address)}`;

function notify() {
  listeners.forEach((fn) => fn());
}

/** Changes a house; any change but the stop itself ends "Lookup stopped." (the estimator moved on). */
function patch(key: string, change: Partial<HouseLookup>) {
  houses.set(key, { ...(houses.get(key) ?? EMPTY), stopped: false, ...change });
  notify();
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/**
 * One part of a house's lookup state (estimate + address), for a part of the screen that needs only
 * that: it re-renders when that part changes, not on every change to the house. `select` returns
 * something the state already holds (or a plain value such as a number), never a new object.
 */
export function useHouseSelect<T>(estimateId: string | null, address: string | null, select: (h: HouseLookup) => T): T {
  const key = address ? houseKey(estimateId, address) : null;
  return useSyncExternalStore(
    subscribe,
    () => select(key ? (houses.get(key) ?? EMPTY) : EMPTY),
    () => select(EMPTY),
  );
}

const whole = (h: HouseLookup) => h;
/** The lookup state of a house (estimate + address); re-renders when it changes. */
export function useHouseLookup(estimateId: string | null, address: string | null): HouseLookup {
  return useHouseSelect(estimateId, address, whole);
}

/** The lookup running for a house, or null (for useHouseSelect). */
export const selectRunning = (h: HouseLookup) => h.running;
/** The overhang chosen for a house, or the default (for useHouseSelect). */
export const selectOverhang = (h: HouseLookup) => h.overhangIn ?? DEFAULT_OVERHANG_IN;
/** The answers about a house's roof parts (for useHouseSelect). */
export const selectRoles = (h: HouseLookup) => h.roles;
/** Who checked the house and when, or null (for useHouseSelect). */
export const selectCheck = (h: HouseLookup) => h.check;

/** The lookup state of a house right now (outside React). */
export function houseLookup(estimateId: string | null, address: string): HouseLookup {
  return houses.get(houseKey(estimateId, address)) ?? EMPTY;
}

/** Which number an attic area uses, once the estimator chose; null = not chosen. */
export function useAreaPick(areaId: string): RoofPick | null {
  return useSyncExternalStore(
    subscribe,
    () => picks.get(areaId) ?? null,
    () => null,
  );
}

export function setAreaPick(areaId: string, pick: RoofPick): void {
  picks.set(areaId, pick);
  notify();
}

export interface RoofService {
  configured: boolean;
}

let service: Promise<RoofService> | null = null;
/** Whether the server has the lookup switched on. Only a "yes" is remembered, so adding the key works without reloading. */
export function roofLookupService(): Promise<RoofService> {
  service ??= fetch('/api/roof')
    .then(async (r) => {
      const b = (r.ok ? await r.json() : {}) as { configured?: boolean };
      const s: RoofService = { configured: b.configured !== false };
      if (!r.ok || !s.configured) service = null;
      return s;
    })
    .catch((): RoofService => {
      service = null; // offline: ask again next time
      return { configured: true };
    });
  return service;
}

/** Starts a lookup for a house (does nothing while one is running for it). */
export function startRoofLookup(req: LookupRequest): void {
  const key = houseKey(req.estimateId, req.address);
  const was = houses.get(key);
  if (was?.running) return;
  const controller = new AbortController();
  const pin = req.pin ?? null;
  const fresh = req.fresh ?? false;
  // New lookup replaces the lookup on screen: the server keeps its check when it finds the same house.
  const before = was?.last ?? null;
  const replaces = fresh && before?.lookupId ? before.lookupId : null;
  const wasConfirmed = Boolean(was?.confirmed);
  patch(key, { running: { startedAt: Date.now(), pin, controller }, error: null, failed: null });
  requestLookup(req, controller.signal, replaces).then(
    (lookup) => {
      adoptResult(key, lookup);
      // A roof tapped instead of the lookup on screen ("Wrong house? Tap the right roof"): that one
      // is not the house, so it no longer comes back checked.
      if (pin && !fresh && before && wasConfirmed && before.lookupId !== lookup.lookupId) queueSave(before.lookupId, { confirmed: false }, 0);
    },
    (e: unknown) => {
      const error = e instanceof LookupFailed ? e : new LookupFailed('The lookup failed. Try again.', 'failed');
      if (error.code === 'not_configured') service = null;
      const stopped = error.code === 'aborted';
      patch(key, { running: null, error: stopped ? null : error, failed: stopped ? null : { pin, fresh }, stopped });
    },
  );
}

/** Stops the lookup running for a house. */
export function stopRoofLookup(estimateId: string | null, address: string): void {
  houses.get(houseKey(estimateId, address))?.running?.controller.abort();
}

/**
 * A house's lookup as it comes back: its result, and the check and the choices saved with it put
 * back (none saved: the faces and the answers about the parts start over, as the face numbers may
 * differ; the overhang and the waste stay, the same house). Choices the house has that the lookup
 * doesn't (the overhang kept from the last result) are saved with it.
 */
function adoptResult(key: string, lookup: RoofLookup) {
  const h = houses.get(key) ?? EMPTY;
  const saved = lookup.choices ?? null;
  const check = lookup.check ?? null;
  patch(key, {
    running: null,
    last: lookup,
    error: null,
    failed: null,
    faces: saved?.faces ?? {},
    roles: saved?.roles ?? {},
    overhangIn: saved ? saved.overhangIn : h.overhangIn,
    wastePct: saved ? saved.wastePct : h.wastePct,
    confirmed: check !== null,
    check,
    matchedAddress: matchedFor(key, lookup),
  });
  const now = choicesFrom(houses.get(key)!);
  if (hasChoices(now) && !sameChoices(now, saved)) queueSave(lookup.lookupId, { choices: now });
}

/** Changes a house's choices and saves them with its lookup (once the estimator stops changing them). */
function patchChoices(key: string, change: Partial<Pick<HouseLookup, 'overhangIn' | 'wastePct' | 'faces' | 'roles'>>) {
  patch(key, change);
  const h = houses.get(key);
  if (h?.last) queueSave(h.last.lookupId, { choices: choicesFrom(h) });
}

/** Remembers the overhang chosen for a house (every area of the estimate uses it). */
export function setLookupOverhang(estimateId: string | null, address: string, overhangIn: number): void {
  patchChoices(houseKey(estimateId, address), { overhangIn });
}

/** Remembers the roofing waste chosen for a house. */
export function setLookupWaste(estimateId: string | null, address: string, wastePct: number): void {
  patchChoices(houseKey(estimateId, address), { wastePct });
}

/**
 * Remembers the faces chosen for a house's last result, for the house areas or the garage, and any
 * answers about the roof's parts that came with them (one change, so the numbers move once).
 */
export function setLookupFaces(estimateId: string | null, address: string, group: FaceGroup, faces: FaceChoices, roles?: StructureAnswers): void {
  const key = houseKey(estimateId, address);
  const h = houses.get(key) ?? EMPTY;
  patchChoices(key, { faces: { ...h.faces, [group]: faces }, ...(roles ? { roles: { ...h.roles, ...roles } } : {}) });
}

/**
 * Remembers what is under some of the roof's parts (by structure id), with the face choices that
 * follow from the answers: `faces` replaces the saved choices of the groups it names (a group not
 * named keeps its choices; one with none saved keeps following the answers).
 */
export function setLookupRoles(estimateId: string | null, address: string, roles: StructureAnswers, faces: Partial<Record<FaceGroup, FaceChoices>> = {}): void {
  const key = houseKey(estimateId, address);
  const h = houses.get(key) ?? EMPTY;
  patchChoices(key, { roles: { ...h.roles, ...roles }, faces: { ...h.faces, ...faces } });
}

/** Puts back a house's face choices and answers as they were (Undo). */
export function restoreLookupChoices(estimateId: string | null, address: string, was: Pick<HouseLookup, 'faces' | 'roles'>): void {
  patchChoices(houseKey(estimateId, address), { faces: was.faces, roles: was.roles });
}

/** Who is using the app: the house check is theirs ("Confirmed today 7:30 AM by Pat"). */
let viewer: { id: string; name: string | null } | null = null;
export function setLookupViewer(profile: { userId: string; fullName: string } | null): void {
  viewer = profile ? { id: profile.userId, name: firstName(profile.fullName) } : null;
}

/** The estimator says the outline is on the right house: kept with the lookup, so it isn't asked again. */
export function confirmHouse(estimateId: string | null, address: string): void {
  const key = houseKey(estimateId, address);
  const check: LookupCheck = { at: new Date().toISOString(), by: viewer?.id ?? null, byName: viewer?.name ?? null };
  patch(key, { confirmed: true, check });
  const last = houses.get(key)?.last;
  if (last) queueSave(last.lookupId, { confirmed: true }, 0);
}

/** Shows a lookup that is already saved (a recent lookup) for a house, without asking Google again. */
export function showLookup(estimateId: string | null, address: string, lookup: RoofLookup): void {
  const key = houseKey(estimateId, address);
  if (houses.get(key)?.running) return;
  adoptResult(key, lookup);
}

// ---------------------------------------------------------------------------------------------
// Saving the check and the choices with the lookup (PATCH /api/roof/[id])
// ---------------------------------------------------------------------------------------------

/** Choices are saved this long after the last change (taps come in runs). */
const SAVE_DELAY_MS = 800;
type PendingSave = { confirmed?: boolean; choices?: LookupChoices; timer: ReturnType<typeof setTimeout> | null };
const pending = new Map<string, PendingSave>();

/** The same choices, whatever order their keys came in. */
function sameChoices(a: LookupChoices, b: LookupChoices | null): boolean {
  if (!b) return false;
  const canon = (v: unknown): unknown =>
    Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon((v as Record<string, unknown>)[k])])) : v;
  return JSON.stringify(canon(a)) === JSON.stringify(canon(b));
}

/** Saves a change with a lookup after `delay` ms; a later change to the same lookup joins it. */
function queueSave(lookupId: string, change: { confirmed?: boolean; choices?: LookupChoices }, delay = SAVE_DELAY_MS) {
  if (!lookupId) return;
  const was = pending.get(lookupId);
  if (was?.timer) clearTimeout(was.timer);
  const next: PendingSave = { ...was, ...change, timer: null };
  next.timer = setTimeout(() => void flushSave(lookupId), delay);
  pending.set(lookupId, next);
}

/** Sends what is waiting for a lookup. With no connection it waits for one (a newer change joins it). */
async function flushSave(lookupId: string, keepalive = false) {
  const p = pending.get(lookupId);
  if (!p) return;
  if (p.timer) clearTimeout(p.timer);
  pending.delete(lookupId);
  const wait = () => {
    if (!pending.has(lookupId)) pending.set(lookupId, { ...p, timer: null });
  };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return wait();
  const body = { ...(p.confirmed !== undefined ? { confirmed: p.confirmed } : {}), ...(p.choices ? { choices: p.choices } : {}) };
  let res: Response;
  try {
    res = await fetch(`/api/roof/${encodeURIComponent(lookupId)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), keepalive });
  } catch {
    return wait();
  }
  // Not theirs to change (another estimator's saved lookup) or gone: this visit keeps its own copy.
  if (!res.ok) return;
  const answer = (await res.json().catch(() => null)) as { check?: unknown } | null;
  const check = asCheck(answer?.check);
  if (!p.confirmed || !check) return;
  // Who checked it, as the server has it.
  let changed = false;
  for (const [key, h] of houses) {
    if (h.last?.lookupId === lookupId && h.confirmed) {
      houses.set(key, { ...h, check });
      changed = true;
    }
  }
  if (changed) notify();
}

/** Sends every save waiting (back online; the page closing or going to the background). */
function flushAll(keepalive = false) {
  for (const id of [...pending.keys()]) void flushSave(id, keepalive);
}
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => flushAll());
  window.addEventListener('pagehide', () => flushAll(true));
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && flushAll(true));
}

// ---------------------------------------------------------------------------------------------
// Handing a lookup to a new estimate ("Start an estimate here")
// ---------------------------------------------------------------------------------------------

const SEEDS_KEY = 'koala.roofLookup.seeds';

export interface HouseSeed {
  estimateId: string;
  /** The new estimate's address, exactly as its areas will look it up (lookupAddress). */
  address: string;
  lookup: RoofLookup;
  overhangIn: number | null;
  faces: Partial<Record<FaceGroup, FaceChoices>>;
  /** The answers about the roof's parts (missing in a seed from an older copy of the app). */
  roles?: StructureAnswers;
  confirmed: boolean;
  /** Who checked the house and when (missing in a seed from an older copy of the app). */
  check?: LookupCheck | null;
  wastePct: number | null;
}

function adopt(seed: HouseSeed) {
  const key = houseKey(seed.estimateId, seed.address);
  if (houses.get(key)?.last) return;
  const roles = seed.roles && typeof seed.roles === 'object' ? seed.roles : {};
  const check = seed.confirmed ? (asCheck(seed.check) ?? null) : null;
  houses.set(key, { ...EMPTY, last: seed.lookup, overhangIn: seed.overhangIn, faces: seed.faces, roles, confirmed: seed.confirmed, check, wastePct: seed.wastePct, matchedAddress: seed.lookup.result.address });
}

/**
 * Gives a new estimate's house the lookup the Roof lookup page showed (with its overhang, faces,
 * the answers about its parts, the check and the waste). Kept for this tab until the field app opens, so it survives the page change.
 */
export function seedHouse(seed: HouseSeed): void {
  adopt(seed);
  notify();
  try {
    const seeds = JSON.parse(sessionStorage.getItem(SEEDS_KEY) ?? '[]') as HouseSeed[];
    sessionStorage.setItem(SEEDS_KEY, JSON.stringify([...seeds.filter((x) => x.estimateId !== seed.estimateId), seed].slice(-5)));
  } catch {
    // No storage (private mode): the server still finds its saved lookup of the house.
  }
}

/** Takes the lookups handed over by the Roof lookup page in this tab (once). */
function adoptSeeds() {
  try {
    const raw = sessionStorage.getItem(SEEDS_KEY);
    if (!raw) return;
    sessionStorage.removeItem(SEEDS_KEY);
    for (const seed of JSON.parse(raw) as HouseSeed[]) {
      if (seed && typeof seed.estimateId === 'string' && typeof seed.address === 'string' && isRoofResult(seed.lookup?.result)) adopt(seed);
    }
  } catch {
    // Nothing usable: the server's saved lookup covers it.
  }
}
if (typeof window !== 'undefined') adoptSeeds();

// ---------------------------------------------------------------------------------------------
// Saved lookups (the Roof lookup page)
// ---------------------------------------------------------------------------------------------

async function getJson<T>(url: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { cache: 'no-store' });
  } catch {
    throw new LookupFailed(navigator.onLine ? "Couldn't reach the server. Try again." : 'No signal. The roof lookup needs a connection.', 'unreachable');
  }
  const body = (await res.json().catch(() => ({}))) as T & { error?: string; code?: string };
  if (!res.ok) throw new LookupFailed(body.error ?? `That didn't work (${res.status}). Try again.`, body.code ?? 'failed');
  return body;
}

/** The caller's recent finished lookups (the owner's: everyone's). */
export async function fetchRecentLookups(): Promise<RecentLookup[]> {
  const body = await getJson<{ lookups?: RecentLookup[] }>('/api/roof?recent=1');
  return Array.isArray(body.lookups) ? body.lookups : [];
}

/** One saved lookup, as it was looked up (no new Google call), with the check and the choices saved with it. */
export async function fetchSavedLookup(lookupId: string): Promise<RoofLookup> {
  const body = await getJson<{ lookupId?: string; result?: RoofResult; lookedUpAt?: string; pin?: LatLng | null; check?: unknown; choices?: unknown }>(`/api/roof?id=${encodeURIComponent(lookupId)}`);
  if (!isRoofResult(body.result)) throw new LookupFailed('This lookup was saved by an older version of the app. Look the address up again.', 'old');
  return { lookupId: body.lookupId ?? lookupId, result: body.result, reused: true, lookedUpAt: body.lookedUpAt ?? new Date().toISOString(), pin: body.pin ?? null, check: asCheck(body.check), choices: readChoices(body.choices) };
}

/**
 * Asks the server to look the address (or the tapped spot) up: usually 10–30 seconds, or at once for
 * a saved lookup. `replaces`: the lookup a New lookup replaces on screen (it keeps its check when
 * the server finds the same house).
 */
async function requestLookup(req: LookupRequest, signal: AbortSignal, replaces: string | null = null): Promise<RoofLookup> {
  const pin = req.pin ?? null;
  const body = {
    ...(req.estimateId ? { estimateId: req.estimateId } : {}),
    ...(req.areaId ? { areaId: req.areaId } : {}),
    ...(pin ? { lat: pin.lat, lng: pin.lng } : { address: req.address }),
    ...(req.fresh ? { fresh: true } : {}),
    ...(replaces ? { replaces } : {}),
  };
  let res: Response;
  try {
    res = await fetch('/api/roof', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw new LookupFailed('Stopped.', 'aborted');
    throw new LookupFailed(navigator.onLine ? "Couldn't reach the server. Try again." : 'No signal. The satellite lookup needs a connection.', 'unreachable');
  }
  const answer = (await res.json().catch(() => ({}))) as { lookupId?: string; result?: RoofResult; reused?: boolean; lookedUpAt?: string; check?: unknown; choices?: unknown; error?: string; code?: string };
  if (!res.ok || !answer.result) {
    const timedOut = res.status === 504 && !answer.error;
    throw new LookupFailed(answer.error ?? (timedOut ? 'The lookup took too long. Try again, or measure by hand.' : `The lookup failed (${res.status}). Try again.`), answer.code ?? 'failed');
  }
  return {
    lookupId: answer.lookupId ?? '',
    result: answer.result,
    reused: answer.reused === true,
    lookedUpAt: answer.lookedUpAt ?? new Date().toISOString(),
    pin,
    check: asCheck(answer.check),
    choices: readChoices(answer.choices),
  };
}

'use client';
// Asks the server for a satellite roof lookup (app/api/roof). A new lookup needs a connection; the
// estimate keeps where its number came from (lib/roof/apply), and the phone keeps the lookup.
//
// Lookups live here, one per house (estimate + address; the Roof lookup page uses no estimate), so
// every area of the estimate shares the result, the overhang (and the rakes' own), the face
// choices, the answers about the roof's parts (what is under each lower roof), the on-site
// checklist and the roofing waste for this visit, and the sheet can close and open again: a lookup
// in flight keeps going (only Stop cancels it). Reopening the sheet, or opening it on another area
// of the same estimate, doesn't pay for another lookup. Which number an attic area uses (attic floor or roof deck) is kept per
// area. "Start an estimate here" on the Roof lookup page hands its lookup to the new estimate
// (seedHouse), across the page change, so opening the new area's lookup doesn't ask again.
//
// The house check ("Right house") and the choices (the overhang, the answers about the roof's parts,
// the faces, the waste) are saved with the lookup on the server (PATCH /api/roof/[id], P1-A) and
// come back with it: after a reload, from a saved lookup, and on Start an estimate here, nothing is
// asked again. New lookup tells the server which lookup it replaces, and the same house (its outline
// overlapping by 90% or more) keeps the check. A roof tapped instead ("Wrong house?") takes the check
// off the lookup it replaces. A save that can't be sent (no signal) waits for one.
//
// Saved lookups open with no signal (P1-B): every house's lookup is also kept on the phone
// (lib/offline/savedLookups, IndexedDB), with its check and choices as they are now and any save
// still waiting, for the person signed in (setLookupViewer) and only for them. An estimate's own
// copy opens without asking the server (after a reload too: no new charge a day later); with no
// signal the same house saved for another estimate or on the Roof lookup page will do. The Roof
// lookup page asks the server first when there is signal (it has the newest lookup of any house),
// and lists the lookups on the phone when there is none. Start an estimate here hands its lookup
// over through the phone (it was sessionStorage). Only a new lookup (New lookup, a roof tapped on
// the photo, a house never looked up) needs a connection; the check, the answers, Use and Start
// work offline, and their saves go out once there is signal, after a reload too.
import { useEffect, useSyncExternalStore } from 'react';
import { addressKey, asFoundPlace, DEFAULT_OVERHANG_IN, isRoofResult, type FaceGroup, type FoundPlace, type LatLng, type RoofChoices, type RoofPick, type RoofResult } from '@/lib/roof/lookup';
import { asCheck, choicesFrom, firstName, hasChoices, readChoices, type LookupCheck, type LookupChoices } from '@/lib/roof/choices';
import type { RecentLookup } from '@/lib/roof/recent';
import type { StructureRole } from '@/lib/roof/structures';
import { clearUnsent, fromRow, getSaved, houseOf, ownRows, pruneSaved, putSaved, recentFromRows, sameHouseSaved, savedRow, savedWithLookup, type SavedRoofLookup, type UnsentSave } from './savedLookups';
import { NO_CHECKS, readChecks, type InsulationChecks } from '@/lib/roof/insulation';
import { photoOnlyResult, readTrace, type TracedOutline } from '@/lib/roof/trace';
import { alreadyCounted, buildingFromLookup, candidateBuildings, MAX_BUILDINGS, nextBuildingName, readBuildings, type AddedBuilding, type BuildingRole } from '@/lib/roof/buildings';
import { sameHouse } from '@/lib/roof/geometry';
import { wallDefaults } from '@/lib/roof/walls';

export interface RoofLookup {
  lookupId: string;
  result: RoofResult;
  /** A saved lookup of the same house, the server's or this phone's (no new charge). */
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
    /** No roof data there: where Google put the address or pin (contract 1.3), to show the photo there and offer tracing. */
    readonly place: FoundPlace | null = null,
  ) {
    super(message);
  }
}

/**
 * What the Roof lookup page says when the lookup a link names (a job's Roof card) did not open. Only an
 * estimator can be refused one, and the server then says it is not there: it is someone else's.
 * Anything else (no answer, an older lookup, one deleted) says its own reason, never someone else's
 * and never a new lookup, which is paid for.
 */
export function linkedLookupNote(e: unknown, role: string, hasAddress: boolean): string {
  if (e instanceof LookupFailed) {
    if (e.code === 'not_found' && role === 'estimator') return hasAddress ? 'This lookup was made by someone else. Tap Look up to see this roof.' : 'This lookup was made by someone else, so it cannot be opened here.';
    return e.message;
  }
  return 'That lookup could not be opened. Try again.';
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
  /** The rakes' own overhang (the sloped edges at the gable ends); null or missing = as far as the eaves. */
  rakeIn?: number | null;
  /**
   * The on-site checklist (knee walls, finished or cathedral rooms, the attic access) and the
   * floors and rafter spacing the insulation numbers use: the house's, kept across lookups.
   * Missing = nothing checked yet (NO_CHECKS); read it with selectChecks.
   */
  checks?: InsulationChecks;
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
  /** The outline traced or corrected on the photo (P2-B), in place of Google's; null: Google's. */
  trace: TracedOutline | null;
  /** Other buildings kept with the house (P2-B: a detached garage), each with what it is. */
  buildings: AddedBuilding[];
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

const EMPTY: HouseLookup = {
  running: null,
  last: null,
  error: null,
  failed: null,
  overhangIn: null,
  rakeIn: null,
  checks: NO_CHECKS,
  faces: {},
  roles: {},
  confirmed: false,
  check: null,
  wastePct: null,
  matchedAddress: null,
  stopped: false,
  trace: null,
  buildings: [],
};
/** A new result's address, or the one kept from the house's earlier address lookup. */
const matchedFor = (key: string, lookup: RoofLookup) => lookup.result.address ?? houses.get(key)?.matchedAddress ?? null;
const houses = new Map<string, HouseLookup>();
/** Each house's estimate and address as the screen gave them (the phone's copy is saved under both). */
const places = new Map<string, { estimateId: string | null; address: string }>();
const picks = new Map<string, RoofPick>();
const listeners = new Set<() => void>();

/** One house: the estimate (none on the Roof lookup page) and its address however it was typed. */
export const houseKey = (estimateId: string | null, address: string) => `${estimateId ?? 'page'}|${addressKey(address)}`;

/** A house's key, remembering its estimate and address for the phone's copy. */
function track(estimateId: string | null, address: string): string {
  const key = houseKey(estimateId, address);
  if (!places.has(key)) places.set(key, { estimateId, address });
  return key;
}

function notify() {
  listeners.forEach((fn) => fn());
}

/** What the phone keeps of a house: a change to any of these is saved on the phone. */
const KEPT = ['last', 'overhangIn', 'rakeIn', 'checks', 'faces', 'roles', 'confirmed', 'check', 'wastePct', 'matchedAddress', 'trace', 'buildings'] as const;

/** Changes a house; any change but the stop itself ends "Lookup stopped." (the estimator moved on). */
function patch(key: string, change: Partial<HouseLookup>) {
  const was = houses.get(key) ?? EMPTY;
  const next = { ...was, stopped: false, ...change };
  houses.set(key, next);
  // Another lookup replaces the one the house showed (Wrong house, New lookup): a change of the old
  // one still waiting is kept on the phone by a row of its own (keepLookupOnPhone).
  if (was.last?.lookupId && next.last?.lookupId !== was.last.lookupId) leftBehind.set(was.last.lookupId, { key, house: was });
  if (next.last && KEPT.some((k) => was[k] !== next[k])) keepOnPhone(key);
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
/** The rakes' own overhang, or null for as far as the eaves (for useHouseSelect). */
export const selectRake = (h: HouseLookup) => h.rakeIn ?? null;
/** The house's on-site checklist (for useHouseSelect). */
export const selectChecks = (h: HouseLookup) => h.checks ?? NO_CHECKS;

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

/** Which number an attic area uses right now (outside React); null = not chosen. */
export function areaPick(areaId: string): RoofPick | null {
  return picks.get(areaId) ?? null;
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

/**
 * Starts a lookup for a house (does nothing while one is running for it). A lookup of the address
 * (not New lookup, not a roof tapped on the photo) opens the phone's copy when there is one to
 * open (phoneCopy); only then is the server asked.
 */
export function startRoofLookup(req: LookupRequest): void {
  const key = track(req.estimateId, req.address);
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
  // The address looked up again (not New lookup, not a roof tapped on the photo): the phone's copy
  // first. Stopped meanwhile: stopped, nothing asked.
  const lookedUp =
    fresh || pin
      ? requestLookup(req, controller.signal, replaces)
      : phoneCopy(req.estimateId, req.address).then((saved) => {
          if (controller.signal.aborted) throw new LookupFailed('Stopped.', 'aborted');
          if (!saved) return requestLookup(req, controller.signal, replaces);
          // A roof tapped on the photo has no address of its own: the house's comes back with it.
          if (saved.matchedAddress && !saved.lookup.result.address) patch(key, { matchedAddress: saved.matchedAddress });
          requeue(saved);
          return saved.lookup;
        });
  lookedUp.then(
    (lookup) => {
      adoptResult(key, lookup);
      // A roof tapped instead of the lookup on screen ("Wrong house? Tap the right roof"): that one
      // is not the house, so it no longer comes back checked.
      if (pin && !fresh && before && wasConfirmed && before.lookupId !== lookup.lookupId) queueSave(before.lookupId, { confirmed: false }, 0);
      // New lookup of the same house while "Right house" on the lookup it replaces was still waiting
      // to be saved (held behind a slower save of it, or not answered yet): the server could not
      // carry the check over, so it goes with the new lookup.
      const checkWaiting = replaces !== null && unsentFor(replaces)?.confirmed === true;
      if (checkWaiting && wasConfirmed && was?.check && before && !lookup.check && lookup.lookupId !== replaces && sameHouse(before.result, lookup.result)) {
        patch(key, { confirmed: true, check: was.check });
        queueSave(lookup.lookupId, { confirmed: true }, 0);
      }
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
 * doesn't (the overhang kept from the last result) are saved with it. A change of the lookup still
 * waiting to be saved (held behind a slower save, on its way, or with no signal) is newer than the
 * choices the server sent with it: those are what it opens on, so the server's older ones never go
 * back over it.
 */
function adoptResult(key: string, lookup: RoofLookup) {
  const h = houses.get(key) ?? EMPTY;
  const saved = unsentFor(lookup.lookupId)?.choices ?? lookup.choices ?? null;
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
    // The rakes and the checklist are the house's: kept unless the lookup brought its own.
    rakeIn: saved && saved.rakeIn !== undefined ? saved.rakeIn : (h.rakeIn ?? null),
    checks: saved?.checks ?? storyDefault(selectChecks(h), lookup.result),
    // A traced outline and the buildings kept go with the same house (its outline the same), else start over.
    trace: saved && saved.trace !== undefined ? saved.trace : sameAsBefore(h, lookup) ? h.trace : null,
    buildings: saved?.buildings ?? (sameAsBefore(h, lookup) ? h.buildings : []),
    confirmed: check !== null,
    check,
    matchedAddress: matchedFor(key, lookup),
  });
  const now = choicesFrom(houses.get(key)!);
  if (hasChoices(now) && !sameChoices(now, saved)) queueSave(lookup.lookupId, { choices: now });
}

/**
 * The checklist's floors start on the stories Google's heights give the house (contract 1.3), while
 * nothing on it has been set; once anything has, it is the estimator's.
 */
function storyDefault(c: InsulationChecks, r: RoofResult): InsulationChecks {
  if (c !== NO_CHECKS) return c;
  const floors = wallDefaults(r).rimFloors;
  return floors > 1 ? { ...NO_CHECKS, floors } : NO_CHECKS;
}

/** Whether a new lookup found the house the last one did (its outline overlapping by 90% or more). */
const sameAsBefore = (h: HouseLookup, lookup: RoofLookup) => Boolean(h.last && h.last.lookupId !== lookup.lookupId && sameHouse(h.last.result, lookup.result)) || h.last?.lookupId === lookup.lookupId;

/** Changes a house's choices and saves them with its lookup (once the estimator stops changing them). */
function patchChoices(key: string, change: Partial<Pick<HouseLookup, 'overhangIn' | 'wastePct' | 'faces' | 'roles' | 'rakeIn' | 'checks' | 'trace' | 'buildings'>>) {
  patch(key, change);
  const h = houses.get(key);
  if (h?.last) queueSave(h.last.lookupId, { choices: choicesFrom(h) });
}

/** Remembers the overhang chosen for a house (every area of the estimate uses it). */
export function setLookupOverhang(estimateId: string | null, address: string, overhangIn: number): void {
  patchChoices(track(estimateId, address), { overhangIn });
}

/** Remembers the rakes' own overhang for a house (null: as far as the eaves). */
export function setLookupRake(estimateId: string | null, address: string, rakeIn: number | null): void {
  patchChoices(track(estimateId, address), { rakeIn });
}

/** Remembers answers on the house's on-site checklist (the rest stay as they were). */
export function setLookupChecks(estimateId: string | null, address: string, change: Partial<InsulationChecks>): void {
  const key = track(estimateId, address);
  patchChoices(key, { checks: { ...selectChecks(houses.get(key) ?? EMPTY), ...change } });
}

// ---------------------------------------------------------------------------------------------
// The outline traced on the photo, and other buildings (P2-B)
// ---------------------------------------------------------------------------------------------

/**
 * Keeps the outline traced on the photo for the house (null: back to Google's), saved with its lookup.
 * A building kept before that the traced outline now takes in (an attached part Google split off)
 * stays kept, with its answer: the numbers count it once (lib/roof/buildings buildingParts), and it
 * counts whole again once the outline is Google's.
 */
export function setLookupTrace(estimateId: string | null, address: string, trace: TracedOutline | null): void {
  patchChoices(track(estimateId, address), { trace: trace ? readTrace(trace) : null });
}

/**
 * No roof data for the house: the photo at the place Google found (or the phone's spot) stands in
 * for the lookup, so the outline can be traced on it. Not a lookup on the server (no id): its
 * numbers go into the estimate with Use, as any lookup's.
 */
export function traceOnly(estimateId: string | null, address: string, place: Pick<FoundPlace, 'address' | 'point' | 'precision'>): void {
  const key = track(estimateId, address);
  const h = houses.get(key);
  if (h?.running) return;
  patch(key, {
    last: { lookupId: '', result: photoOnlyResult(place), reused: false, lookedUpAt: new Date().toISOString(), pin: null },
    error: null,
    failed: null,
    faces: {},
    roles: {},
    confirmed: false,
    check: null,
    trace: null,
    buildings: [],
    matchedAddress: place.address ?? h?.matchedAddress ?? null,
  });
}

export type BuildingAdded = { ok: true; building: AddedBuilding } | { ok: false; message: string };

function keepBuilding(key: string, b: AddedBuilding): BuildingAdded {
  const h = houses.get(key) ?? EMPTY;
  if (h.buildings.length >= MAX_BUILDINGS) return { ok: false, message: `A house keeps at most ${MAX_BUILDINGS} other buildings.` };
  // The house as the numbers have it: the outline traced on the photo, when there is one.
  const same = alreadyCounted(b.ring, { outline: h.trace ? [h.trace.ring] : (h.last?.result.outline ?? []) }, h.buildings);
  if (same === 'the house') return { ok: false, message: 'That is the house itself.' };
  if (same) return { ok: false, message: `${same} is already counted.` };
  patchChoices(key, { buildings: [...h.buildings, b] });
  return { ok: true, building: b };
}

const newId = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `b${Date.now()}${Math.random().toString(16).slice(2)}`);

/** Adds one of the other buildings Google sent with the lookup (contract 1.3), by its place in that list. */
export function addGoogleBuilding(estimateId: string | null, address: string, index: number): BuildingAdded {
  const key = track(estimateId, address);
  const h = houses.get(key) ?? EMPTY;
  const found = h.last?.result.otherBuildings?.[index];
  const ring = found ? candidateBuildings({ otherBuildings: [found] })[0]?.ring : undefined;
  if (!found || !ring) return { ok: false, message: 'That building is no longer in the lookup.' };
  return keepBuilding(key, { id: newId(), name: nextBuildingName(h.buildings), ring, role: 'garage', from: 'google', lookupId: null });
}

/**
 * Looks up a roof tapped on the photo (a lookup of that spot, as Wrong house does) and keeps it as
 * another building of the house: the house's own lookup stays. Not when it is the house itself or a
 * building already kept.
 */
export async function addBuildingByPin(req: Omit<LookupRequest, 'pin' | 'fresh'>, pin: LatLng): Promise<BuildingAdded> {
  const key = track(req.estimateId, req.address);
  try {
    const found = await requestLookup({ ...req, pin }, new AbortController().signal);
    const h = houses.get(key) ?? EMPTY;
    const b = buildingFromLookup(found.result, h.buildings, { id: newId(), lookupId: found.lookupId || null });
    if (!b) return { ok: false, message: 'Google traced no outline there. Trace it on the photo instead.' };
    return keepBuilding(key, b);
  } catch (e) {
    return { ok: false, message: e instanceof LookupFailed ? e.message : "Couldn't look that roof up. Try again." };
  }
}

/** Keeps an outline traced on the photo as another building (a shed Google has no outline for). */
export function addTracedBuilding(estimateId: string | null, address: string, ring: LatLng[]): BuildingAdded {
  const key = track(estimateId, address);
  const h = houses.get(key) ?? EMPTY;
  return keepBuilding(key, { id: newId(), name: nextBuildingName(h.buildings), ring, role: 'garage', from: 'traced', lookupId: null });
}

/** What another building is: a Garage, living space or left out. */
export function setBuildingRole(estimateId: string | null, address: string, id: string, role: BuildingRole): void {
  const key = track(estimateId, address);
  const h = houses.get(key) ?? EMPTY;
  patchChoices(key, { buildings: h.buildings.map((b) => (b.id === id ? { ...b, role } : b)) });
}

/** Takes another building off the house. */
export function removeBuilding(estimateId: string | null, address: string, id: string): void {
  const key = track(estimateId, address);
  const h = houses.get(key) ?? EMPTY;
  patchChoices(key, { buildings: h.buildings.filter((b) => b.id !== id) });
}

/** The house's outline traced on the photo, or null (for useHouseSelect). */
export const selectTrace = (h: HouseLookup) => h.trace;
/** The other buildings kept with the house (for useHouseSelect). */
export const selectBuildings = (h: HouseLookup) => h.buildings;
export { readBuildings };

/** Remembers the roofing waste chosen for a house. */
export function setLookupWaste(estimateId: string | null, address: string, wastePct: number): void {
  patchChoices(track(estimateId, address), { wastePct });
}

/**
 * Remembers the faces chosen for a house's last result, for the house areas or the garage, and any
 * answers about the roof's parts that came with them (one change, so the numbers move once).
 */
export function setLookupFaces(estimateId: string | null, address: string, group: FaceGroup, faces: FaceChoices, roles?: StructureAnswers): void {
  const key = track(estimateId, address);
  const h = houses.get(key) ?? EMPTY;
  patchChoices(key, { faces: { ...h.faces, [group]: faces }, ...(roles ? { roles: withAnswers(h.roles, roles) } : {}) });
}

/**
 * The answers with these given; the same object when none of them changes one, so a face toggle
 * (which answers nothing) leaves the answers, and everything worked out from them, as they were
 * (P1-G: what doesn't show the faces doesn't render again).
 */
function withAnswers(was: StructureAnswers, answers: StructureAnswers): StructureAnswers {
  return Object.entries(answers).some(([id, role]) => was[id] !== role) ? { ...was, ...answers } : was;
}

/**
 * Remembers what is under some of the roof's parts (by structure id), with the face choices that
 * follow from the answers: `faces` replaces the saved choices of the groups it names (a group not
 * named keeps its choices; one with none saved keeps following the answers).
 */
export function setLookupRoles(estimateId: string | null, address: string, roles: StructureAnswers, faces: Partial<Record<FaceGroup, FaceChoices>> = {}): void {
  const key = track(estimateId, address);
  const h = houses.get(key) ?? EMPTY;
  patchChoices(key, { roles: withAnswers(h.roles, roles), faces: { ...h.faces, ...faces } });
}

/** Puts back a house's face choices and answers as they were (Undo). */
export function restoreLookupChoices(estimateId: string | null, address: string, was: Pick<HouseLookup, 'faces' | 'roles'>): void {
  patchChoices(track(estimateId, address), { faces: was.faces, roles: was.roles });
}

/** Who is using the app: the house check is theirs ("Confirmed today 7:30 AM by Pat"). */
let viewer: { id: string; name: string | null } | null = null;
/**
 * Who is using the app. The phone's copies are theirs: once known, the houses on screen are kept,
 * saves left waiting by an earlier visit (no signal, then a reload) are sent when there is signal,
 * and their oldest copies over the limit go.
 */
export function setLookupViewer(profile: { userId: string; fullName: string } | null): void {
  const was = viewer?.id ?? null;
  viewer = profile ? { id: profile.userId, name: firstName(profile.fullName) } : null;
  if (!viewer || viewer.id === was) return;
  if (dirty.size) scheduleWrite();
  void resumeWaitingSaves(viewer.id);
}

/** The first name of the person using the app (setLookupViewer), or null: who traced an outline. */
export const viewerName = (): string | null => viewer?.name ?? null;

/** The estimator says the outline is on the right house: kept with the lookup, so it isn't asked again. */
export function confirmHouse(estimateId: string | null, address: string): void {
  const key = track(estimateId, address);
  const check: LookupCheck = { at: new Date().toISOString(), by: viewer?.id ?? null, byName: viewer?.name ?? null };
  patch(key, { confirmed: true, check });
  const last = houses.get(key)?.last;
  if (last) queueSave(last.lookupId, { confirmed: true }, 0);
}

/**
 * Shows a lookup that is already saved (a recent lookup) for a house, without asking Google again.
 * `listed`: the recent list's row it came from (its title and who looked it up), kept with the phone's copy.
 */
export function showLookup(estimateId: string | null, address: string, lookup: RoofLookup, listed: Pick<RecentLookup, 'label' | 'tapped' | 'by'> | null = null): void {
  const key = track(estimateId, address);
  if (houses.get(key)?.running) return;
  if (listed) listedFor.set(key, { lookupId: lookup.lookupId, label: listed.label, tapped: listed.tapped, by: listed.by });
  adoptResult(key, lookup);
}

// ---------------------------------------------------------------------------------------------
// Saving the check and the choices with the lookup (PATCH /api/roof/[id])
// ---------------------------------------------------------------------------------------------

/** Choices are saved this long after the last change (taps come in runs). */
const SAVE_DELAY_MS = 800;
/** A save the server has not answered in this long is given up (it goes again with the next chance), so a hung one never holds newer changes back. */
export const SAVE_TIMEOUT_MS = 20_000;
type PendingSave = UnsentSave & { timer: ReturnType<typeof setTimeout> | null };
const pending = new Map<string, PendingSave>();
/**
 * Saves on their way to the server, by lookup: how many, and the values they carry (the newer
 * winning), kept on the phone until every one is answered. One at a time as a rule: a change made
 * while one is on its way waits for its answer, so an older save never lands after a newer one. The
 * page going to the background or closing, or the signal coming back, sends it at once all the same
 * (the page may never hear that answer): `crossed`, and once both are answered the newest values go
 * once more, as the server may have taken the two in either order.
 */
const sending = new Map<string, { open: number; values: UnsentSave; crossed: boolean }>();
/** Lookups whose waiting change was due while a save was on its way: it goes once that one is answered. */
const due = new Set<string>();
/**
 * When the last change of choices was made (ms): each save says when its choices were made, later
 * than the ones before, and the server keeps the choices made last, whoever made them
 * (app/api/roof/[id]), so an older save it takes late (two sent at once, one given up after
 * SAVE_TIMEOUT_MS that was only slow, another tab's, one still open as the page signs out) never goes
 * back over a newer one, nor does a change sent late (parked at sign-out, no signal) over choices
 * someone else saved since. A save sent again says when its choices were made, not when it went.
 */
let madeAt = 0;
const stamp = () => (madeAt = Math.max(Date.now(), madeAt + 1));

/** The same choices, whatever order their keys came in. */
function sameChoices(a: LookupChoices, b: LookupChoices | null): boolean {
  if (!b) return false;
  const canon = (v: unknown): unknown =>
    Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon((v as Record<string, unknown>)[k])])) : v;
  return JSON.stringify(canon(a)) === JSON.stringify(canon(b));
}

/** Saves a change with a lookup after `delay` ms; a later change to the same lookup joins it. Choices are stamped now unless they say when they were made (kept on the phone). */
function queueSave(lookupId: string, change: UnsentSave, delay = SAVE_DELAY_MS) {
  if (!lookupId) return;
  const was = pending.get(lookupId);
  if (was?.timer) clearTimeout(was.timer);
  const next: PendingSave = { ...was, ...change, timer: null };
  if (change.choices) next.at = change.at ?? stamp();
  next.timer = setTimeout(() => void flushSave(lookupId), delay);
  pending.set(lookupId, next);
  // Kept on the phone with the lookup, so a reload before there is signal doesn't lose it.
  keepLookupOnPhone(lookupId);
}

/**
 * Whether a save the server answered with this status is worth sending again later: a server
 * error, a lapsed sign-in (401), a timeout (408) or too many requests (429). Anything else (saved,
 * or refused for good: 400 not valid, 403, 404 not theirs or gone) is done with.
 */
export const retryLater = (status: number) => status === 401 || status === 408 || status === 429 || status >= 500;

/** The page is out of sight (it may be killed at any time): a save sent now outlives it (keepalive). */
const pageHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';

/**
 * Sends what is waiting for a lookup. With no connection it waits for one (a newer change joins it).
 * While a save of the lookup is on its way it waits for that one's answer, unless `now` (a chance
 * that may be the last: the page going to the background or closing, the signal back, signing out).
 */
async function flushSave(lookupId: string, keepalive = false, now = false) {
  const p = pending.get(lookupId);
  if (!p) return;
  if (p.timer) clearTimeout(p.timer);
  const on = sending.get(lookupId);
  if (on && !now) {
    pending.set(lookupId, { ...p, timer: null });
    due.add(lookupId);
    return;
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    pending.set(lookupId, { ...p, timer: null });
    return;
  }
  pending.delete(lookupId);
  due.delete(lookupId);
  const body: UnsentSave = { ...(p.confirmed !== undefined ? { confirmed: p.confirmed } : {}), ...(p.choices ? { choices: p.choices, at: p.at ?? stamp() } : {}) };
  const s = on ?? { open: 0, values: {}, crossed: false };
  s.open++;
  s.crossed ||= Boolean(on);
  s.values = { ...s.values, ...body };
  sending.set(lookupId, s);
  // Whose change it is (the page may sign out before the answer).
  const owner = viewer?.id ?? null;
  const controller = new AbortController();
  const giveUp = setTimeout(() => controller.abort(), SAVE_TIMEOUT_MS);
  let res: Response | null = null;
  try {
    const { at, ...sent } = body;
    res = await fetch(`/api/roof/${encodeURIComponent(lookupId)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...sent, sentAt: at ?? stamp(), sentNow: Date.now() }), keepalive, signal: controller.signal });
  } catch {
    res = null;
  } finally {
    clearTimeout(giveUp);
  }
  s.open--;
  // No answer, a server error, a sign-in that lapsed, too slow or too many: the save stays on the
  // phone and goes with the next chance (back online, the page going to the background, the next
  // open), with every value sent since and a newer change joining it (the newer values win), so
  // nothing older goes again over newer.
  const failed = res === null || retryLater(res.status);
  if (failed) {
    const newer = pending.get(lookupId);
    pending.set(lookupId, { ...s.values, ...newer, timer: newer?.timer ?? null });
  }
  if (s.open === 0) {
    sending.delete(lookupId);
    // Two went at once: the newest values once more, now that neither can land after it.
    if (s.crossed && !failed && !pending.has(lookupId)) {
      pending.set(lookupId, { ...s.values, timer: null });
      due.add(lookupId);
    }
    // Saved, or not theirs to change (another estimator's saved lookup), gone or not valid: either
    // way nothing waits on the phone any more (this visit keeps its own copy).
    if (!pending.has(lookupId)) void clearUnsent(lookupId, owner).catch(() => undefined);
  }
  keepLookupOnPhone(lookupId);
  // The change that was due meanwhile goes now (one still being made goes with its own timer).
  if (s.open === 0 && due.has(lookupId) && pending.get(lookupId)?.timer === null) void flushSave(lookupId, pageHidden());
  if (!res?.ok) return;
  const answer = (await res.json().catch(() => null)) as { check?: unknown; choices?: unknown } | null;
  // The server kept other choices than these (someone made theirs after this change was): the phone
  // shows them, unless a newer change of its own is on its way.
  const kept = body.choices ? readChoices(answer?.choices) : null;
  if (kept && !sameChoices(body.choices!, kept) && !pending.has(lookupId) && !sending.has(lookupId)) {
    takeServerChoices(lookupId, kept);
    void clearUnsent(lookupId, owner, kept).catch(() => undefined);
  }
  const check = asCheck(answer?.check);
  if (!body.confirmed || !check) return;
  // Who checked it, as the server has it.
  let changed = false;
  for (const [key, h] of houses) {
    if (h.last?.lookupId === lookupId && h.confirmed) {
      houses.set(key, { ...h, check });
      keepOnPhone(key);
      changed = true;
    }
  }
  if (changed) notify();
}

/** The houses showing a lookup open on the choices the server kept for it (newer than the ones this phone sent). */
function takeServerChoices(lookupId: string, choices: LookupChoices) {
  for (const [key, h] of houses) {
    if (h.last?.lookupId !== lookupId || h.running) continue;
    patch(key, {
      last: { ...h.last, choices },
      faces: choices.faces,
      roles: choices.roles,
      overhangIn: choices.overhangIn,
      wastePct: choices.wastePct,
      rakeIn: choices.rakeIn ?? null,
      checks: choices.checks ?? storyDefault(NO_CHECKS, h.last.result),
      trace: choices.trace ?? null,
      buildings: choices.buildings ?? [],
    });
  }
}

/** Puts a save the phone kept back in line (it goes once there is signal), unless one is already waiting. */
function requeue(saved: { lookupId: string; unsent: UnsentSave | null }) {
  if (!saved.unsent || pending.has(saved.lookupId) || sending.has(saved.lookupId)) return;
  queueSave(saved.lookupId, saved.unsent);
}

/** The saves an earlier visit left waiting on the phone (no signal, then a reload or a closed app), back in line; and the oldest copies over the limit go. */
async function resumeWaitingSaves(ownerId: string) {
  if (!phoneStorage()) return;
  try {
    for (const row of await ownRows(ownerId)) {
      const got = row.unsent ? fromRow(row) : null;
      if (got) requeue(got);
    }
    await pruneSaved(ownerId);
  } catch {
    // No storage here (a private window): nothing was kept.
  }
}

/** Sends every save waiting at once (back online; the page closing or going to the background). */
function flushAll(keepalive = false) {
  for (const id of [...pending.keys()]) void flushSave(id, keepalive, true);
}

/**
 * Signing out (components/SignOutButton): every change waiting goes at once, while still signed in,
 * and the answers are waited for (at most `waitMs`), as the phone's copies and the page go next. A
 * change that could not go (no signal) or is not answered yet stays on the phone for its owner
 * (lib/offline/roofLookupCopies keeps those copies), and goes when they sign in again. From then on
 * nothing more is kept on the phone.
 */
export async function sendBeforeSignOut(waitMs = 1500): Promise<void> {
  flushAll(true);
  const end = Date.now() + waitMs;
  while (sending.size && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
  viewer = null;
}
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => flushAll());
  window.addEventListener('pagehide', () => flushAll(true));
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && flushAll(true));
}

// ---------------------------------------------------------------------------------------------
// The phone's copies (P1-B, lib/offline/savedLookups)
// ---------------------------------------------------------------------------------------------

/** Whether this browser can keep anything (IndexedDB; not in a test without it). */
const phoneStorage = () => typeof indexedDB !== 'undefined';
const isOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;

/** Houses changed since they were last kept on the phone. */
const dirty = new Set<string>();
/** The recent list's title for a house the Roof lookup page opened from it. */
const listedFor = new Map<string, { lookupId: string } & Pick<RecentLookup, 'label' | 'tapped' | 'by'>>();
let writeTimer: ReturnType<typeof setTimeout> | null = null;

/** Keeps a house on the phone soon (changes that come together are kept once). */
function keepOnPhone(key: string) {
  dirty.add(key);
  scheduleWrite();
}

/** Lookups a house showed before another replaced it (Wrong house, New lookup), with the house as it was. */
const leftBehind = new Map<string, { key: string; house: HouseLookup }>();
/** Lookups no house shows any more whose waiting change changed. */
const dirtyLeft = new Set<string>();

/**
 * Keeps every house on screen that shows this lookup (its waiting save changed). None does (Wrong
 * house replaced it while its un-check waited): the lookup is kept by a row of its own until its
 * change goes, so a page killed meanwhile still sends it the next time the app opens.
 */
function keepLookupOnPhone(lookupId: string) {
  let shown = false;
  for (const [key, h] of houses) {
    if (h.last?.lookupId !== lookupId) continue;
    keepOnPhone(key);
    shown = true;
  }
  if (!shown && leftBehind.has(lookupId)) {
    dirtyLeft.add(lookupId);
    scheduleWrite();
  }
}

function scheduleWrite() {
  writeTimer ??= setTimeout(() => {
    writeTimer = null;
    // Not known yet who is signed in: kept until setLookupViewer says.
    if (!viewer) return;
    const keys = [...dirty];
    dirty.clear();
    for (const key of keys) void writeHouse(key);
    const left = [...dirtyLeft];
    dirtyLeft.clear();
    for (const id of left) void writeLeftBehind(id);
  }, 0);
}

/** Writes the row of a lookup no house shows any more, while a change of it waits (it goes once the change is sent). Never throws. */
async function writeLeftBehind(lookupId: string): Promise<void> {
  const left = leftBehind.get(lookupId);
  const unsent = unsentFor(lookupId);
  const place = left ? places.get(left.key) : undefined;
  if (!viewer || !left || !unsent || !place || !phoneStorage()) return;
  const house = unsent.confirmed === false ? { ...left.house, confirmed: false, check: null } : left.house;
  const row = savedRow({ key: `${left.key}#${lookupId}`, ownerId: viewer.id, estimateId: place.estimateId, address: place.address, house, unsent });
  if (!row) return;
  try {
    // Not the house's own copy: never found by its address, nor listed as a recent lookup.
    await putSaved({ ...row, addressKeys: [], leftBehind: true });
  } catch {
    // No storage: the visit keeps the change until it goes.
  }
}

/** The change waiting (or on its way) for a lookup, as the phone keeps it. */
function unsentFor(lookupId: string): UnsentSave | null {
  const a = sending.get(lookupId)?.values;
  const b = pending.get(lookupId);
  if (!a && !b) return null;
  const merged = { ...a, ...b };
  return { ...(merged.confirmed !== undefined ? { confirmed: merged.confirmed } : {}), ...(merged.choices ? { choices: merged.choices, ...(merged.at ? { at: merged.at } : {}) } : {}) };
}

/** Writes a house's copy now. Never throws: without storage the visit keeps its own copy. */
async function writeHouse(key: string): Promise<void> {
  const h = houses.get(key);
  const place = places.get(key);
  if (!viewer || !h?.last || !place || !phoneStorage()) return;
  // The recent list's title only while the house still shows the lookup it came with.
  const listed = listedFor.get(key);
  const row = savedRow({ key, ownerId: viewer.id, estimateId: place.estimateId, address: place.address, house: h, unsent: unsentFor(h.last.lookupId), listed: listed?.lookupId === h.last.lookupId ? listed : null });
  if (!row) return;
  try {
    await putSaved(row);
  } catch {
    // No storage (a private window, or full): the server still has the lookup.
  }
}

/**
 * The phone's copy of a house's lookup, to open instead of asking the server: the estimate's own
 * copy (with signal too: it is this estimate's lookup, no new charge), and with no signal any copy
 * of the same house (another estimate's, or the Roof lookup page's). The Roof lookup page asks the
 * server when there is signal. Null when there is none, or nobody is signed in.
 */
async function phoneCopy(estimateId: string | null, address: string): Promise<{ lookupId: string; lookup: RoofLookup; matchedAddress: string | null; unsent: UnsentSave | null } | null> {
  const owner = viewer?.id;
  if (!owner || !phoneStorage()) return null;
  const offline = isOffline();
  if (estimateId === null && !offline) return null;
  try {
    const own = await getSaved(houseKey(estimateId, address), owner);
    const row: SavedRoofLookup | null = own ?? (offline ? await sameHouseSaved(address, owner) : null);
    return row ? fromRow(row) : null;
  } catch {
    return null;
  }
}

/**
 * Puts back an estimate's house from the phone (its own copy; with no signal, the same house's from
 * elsewhere), unless this visit already has it: the area's button then opens it with no signal
 * ("Open saved lookup").
 */
export async function loadSavedHouse(estimateId: string, address: string): Promise<void> {
  const key = track(estimateId, address);
  if (houses.get(key)?.last || houses.get(key)?.running) return;
  const saved = await phoneCopy(estimateId, address);
  const now = houses.get(key);
  if (!saved || now?.last || now?.running) return;
  adoptResult(key, saved.lookup);
  if (saved.matchedAddress && !saved.lookup.result.address) patch(key, { matchedAddress: saved.matchedAddress });
  requeue(saved);
}

/** loadSavedHouse for an area's button: again when the signal comes or goes (no signal finds more). */
export function useSavedHouse(estimateId: string, address: string | null, online: boolean): void {
  useEffect(() => {
    if (address) void loadSavedHouse(estimateId, address);
  }, [estimateId, address, online]);
}

/** The Roof lookup page's recent list from the phone (no signal): this person's saved lookups, each with the lookup to open. */
export async function recentOnPhone(ownerId: string): Promise<Array<{ item: RecentLookup; lookup: RoofLookup }>> {
  if (!phoneStorage()) return [];
  try {
    return recentFromRows(await ownRows(ownerId));
  } catch {
    return [];
  }
}

/** A lookup saved on the phone, by its id (a recent lookup opened with no signal), or null. */
export async function savedLookupOnPhone(lookupId: string, ownerId: string): Promise<RoofLookup | null> {
  if (!phoneStorage()) return null;
  try {
    return fromRow(await savedWithLookup(lookupId, ownerId))?.lookup ?? null;
  } catch {
    return null;
  }
}

/**
 * Keeps the recent list's lookups on the phone (free: the saved lookup, no Google call), so they
 * open with no signal later. Each once; a lookup this app can't open (no numbers) is skipped, and
 * the first that fails ends it (no signal any more).
 */
export async function keepRecentOnPhone(items: readonly RecentLookup[], ownerId: string): Promise<void> {
  if (!phoneStorage()) return;
  for (const r of items) {
    if (r.atticFloorSqft === null) continue;
    try {
      if (await savedWithLookup(r.id, ownerId)) continue;
      // Under the key the page opens it by (RoofLookupPage), so opening it later finds it; never
      // over a copy there with a save still waiting for signal.
      const address = r.tapped ? `${r.label} ${r.id}` : r.label;
      const key = houseKey(null, address);
      if ((await getSaved(key, ownerId))?.unsent) continue;
      const lookup = await fetchSavedLookup(r.id);
      const row = savedRow({ key, ownerId, estimateId: null, address, house: houseOf(lookup), unsent: null, listed: r });
      if (row) await putSaved(row);
    } catch {
      return;
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Handing a lookup to a new estimate ("Start an estimate here")
// ---------------------------------------------------------------------------------------------

/** Where an older copy of the app handed lookups over (this tab only); read once, then gone. */
const SEEDS_KEY = 'koala.roofLookup.seeds';

export interface HouseSeed {
  estimateId: string;
  /** The new estimate's address, exactly as its areas will look it up (lookupAddress). */
  address: string;
  lookup: RoofLookup;
  overhangIn: number | null;
  /** The rakes' own overhang and the on-site checklist (missing in a seed from an older copy of the app). */
  rakeIn?: number | null;
  checks?: InsulationChecks;
  faces: Partial<Record<FaceGroup, FaceChoices>>;
  /** The answers about the roof's parts (missing in a seed from an older copy of the app). */
  roles?: StructureAnswers;
  confirmed: boolean;
  /** Who checked the house and when (missing in a seed from an older copy of the app). */
  check?: LookupCheck | null;
  wastePct: number | null;
  /** The outline traced on the photo and the other buildings kept (P2-B; missing in an older seed). */
  trace?: TracedOutline | null;
  buildings?: AddedBuilding[];
}

function adopt(seed: HouseSeed): string | null {
  const key = track(seed.estimateId, seed.address);
  if (houses.get(key)?.last) return null;
  const roles = seed.roles && typeof seed.roles === 'object' ? seed.roles : {};
  const check = seed.confirmed ? (asCheck(seed.check) ?? null) : null;
  houses.set(key, {
    ...EMPTY,
    last: seed.lookup,
    overhangIn: seed.overhangIn,
    rakeIn: typeof seed.rakeIn === 'number' ? seed.rakeIn : null,
    checks: readChecks(seed.checks),
    faces: seed.faces,
    roles,
    confirmed: seed.confirmed,
    check,
    wastePct: seed.wastePct,
    matchedAddress: seed.lookup.result.address,
    trace: readTrace(seed.trace),
    buildings: readBuildings(seed.buildings),
  });
  return key;
}

/**
 * Gives a new estimate's house the lookup the Roof lookup page showed (with its overhang, faces,
 * the answers about its parts, the check and the waste), kept on the phone so it survives the page
 * change and opens with no signal. Wait for it before leaving the page.
 */
export async function seedHouse(seed: HouseSeed): Promise<void> {
  const key = adopt(seed) ?? track(seed.estimateId, seed.address);
  notify();
  dirty.delete(key);
  await writeHouse(key);
}

/** Takes the lookups an older copy of the app handed over in this tab (once), and keeps them on the phone. */
function adoptSeeds() {
  try {
    const raw = sessionStorage.getItem(SEEDS_KEY);
    if (!raw) return;
    sessionStorage.removeItem(SEEDS_KEY);
    for (const seed of JSON.parse(raw) as HouseSeed[]) {
      if (seed && typeof seed.estimateId === 'string' && typeof seed.address === 'string' && isRoofResult(seed.lookup?.result)) {
        const key = adopt(seed);
        if (key) keepOnPhone(key);
      }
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
  const answer = (await res.json().catch(() => ({}))) as { lookupId?: string; result?: RoofResult; reused?: boolean; lookedUpAt?: string; check?: unknown; choices?: unknown; error?: string; code?: string; place?: unknown };
  if (!res.ok || !answer.result) {
    // The host cut the lookup off with no answer of its own: too slow, which a second try can fix.
    const timedOut = res.status === 504 && !answer.error;
    throw new LookupFailed(
      answer.error ?? (timedOut ? 'The lookup took too long. Try again, or measure by hand.' : `The lookup failed (${res.status}). Try again.`),
      answer.code ?? (timedOut ? 'timeout' : 'failed'),
      asFoundPlace(answer.place),
    );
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

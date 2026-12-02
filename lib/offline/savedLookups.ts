'use client';
// Satellite lookups saved on the phone (P1-B), so a house already looked up opens with no signal:
// in attics and on rural lots. One row per house (lib/offline/db.ts roofLookups): the estimate
// (none on the Roof lookup page) and its address, the lookup with the house check and the
// estimator's choices in it as they are now, and any change not yet saved with the lookup on the
// server (sent when there is signal). lib/offline/roofLookup keeps the rows up to date and reads
// them; this file is the rows themselves.
//
// The rows hold customers' addresses and are only a copy of the server's, so they are the
// signed-in person's own: every read is by owner, switchUser drops everyone else's
// (lib/offline/db.ts), sign-out and the crew app drop them too (lib/offline/roofLookupCopies.ts).
import { asCheck, choicesFrom, lookupChoicesSchema, readChoices, type LookupChoices } from '@/lib/roof/choices';
import { matchedKey } from '@/lib/roof/address';
import { addressKey, isRoofResult, SQFT_PER_M2, type LatLng } from '@/lib/roof/lookup';
import { openingNumbers, RECENT_LIMIT, type RecentLookup } from '@/lib/roof/recent';
import { tappedTitle } from '@/lib/roof/roofing';
import { db } from './db';
import type { HouseLookup, RoofLookup } from './roofLookup';

/** How many lookups a person keeps on the phone (about 10 KB each); the ones used longest ago go first. */
export const MAX_SAVED_LOOKUPS = 200;

/**
 * A change to a lookup's check or choices not yet saved on the server (PATCH /api/roof/[id]), and
 * when the choices were made (ms): the server keeps the choices made last, whoever made them, so a
 * change sent late (parked at sign-out, no signal) never goes over newer ones.
 */
export type UnsentSave = { confirmed?: boolean; choices?: LookupChoices; at?: number };

/** What the phone keeps of a house's lookup state (lib/offline/roofLookup HouseLookup). */
export type KeptHouse = Pick<HouseLookup, 'last' | 'overhangIn' | 'faces' | 'roles' | 'confirmed' | 'check' | 'wastePct' | 'matchedAddress'> &
  Partial<Pick<HouseLookup, 'rakeIn' | 'checks' | 'trace' | 'buildings'>>;

export interface SavedRoofLookup {
  /** The house: lib/offline/roofLookup houseKey (the estimate, or "page", and the address's key). */
  key: string;
  /** Who saved it: the only person it is read for. */
  ownerId: string;
  /** The estimate; '' for the Roof lookup page. */
  estimateId: string;
  /** The address the house is looked up by, as the screen had it. */
  address: string;
  /** The keys the address is found by, however it is typed (the same house from another estimate). */
  addressKeys: string[];
  lookupId: string;
  /** The lookup, with the house check and the choices in it as they are now. */
  lookup: RoofLookup;
  /** The address Google matched when the house was last looked up by its address (for a roof tapped since). */
  matchedAddress: string | null;
  /** What the Roof lookup page's recent list calls it, whether it is a roof tapped on the photo, and who looked it up when it wasn't this person. */
  label: string;
  tapped: boolean;
  by: string | null;
  unsent: UnsentSave | null;
  /**
   * A lookup the house no longer shows (Wrong house replaced it), kept only for its change not sent
   * yet: never found by its address or listed, and gone once the change is sent.
   */
  leftBehind?: boolean;
  /** When the phone last kept it (ISO): the ones used longest ago go first. */
  savedAt: string;
}

/** The keys an address is found by: as typed, and the way an estimate made from it sends it (lib/roof/log reuseKeys). */
function keysOf(address: string): string[] {
  const key = addressKey(address);
  const norm = matchedKey({ address });
  return norm && norm !== key ? [key, norm] : [key];
}

/** The row for a house as the screen has it now, or null when there is nothing to keep (no lookup, or one the server gave no id). Pure. */
export function savedRow(o: {
  key: string;
  ownerId: string;
  estimateId: string | null;
  address: string;
  house: KeptHouse;
  unsent?: UnsentSave | null;
  /** The recent list's row, for a lookup kept from it (its title and who looked it up). */
  listed?: Pick<RecentLookup, 'label' | 'tapped' | 'by'> | null;
  now?: Date;
}): SavedRoofLookup | null {
  const last = o.house.last;
  if (!last?.lookupId) return null;
  const now = (o.now ?? new Date()).toISOString();
  // Checked with nobody's name on it (a hand-over from an older copy of the app): still checked.
  const check = o.house.confirmed ? (o.house.check ?? { at: now, by: null, byName: null }) : null;
  const lookup: RoofLookup = { ...last, check, choices: choicesFrom(o.house) };
  const pin: LatLng | null = last.pin;
  const tapped = o.listed?.tapped ?? Boolean(pin && !last.result.address);
  const near = o.house.matchedAddress;
  const label = o.listed?.label ?? (tapped && pin ? (near ? `Roof tapped near ${near}` : tappedTitle(pin, null)) : (last.result.address ?? o.address));
  return {
    key: o.key,
    ownerId: o.ownerId,
    estimateId: o.estimateId ?? '',
    address: o.address,
    addressKeys: keysOf(o.address),
    lookupId: last.lookupId,
    lookup,
    matchedAddress: o.house.matchedAddress,
    label,
    tapped,
    by: o.listed?.by ?? null,
    unsent: o.unsent ?? null,
    savedAt: now,
  };
}

const unsentOf = (v: unknown): UnsentSave | null => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const { confirmed, choices, at } = v as Record<string, unknown>;
  const out: UnsentSave = {};
  if (typeof confirmed === 'boolean') out.confirmed = confirmed;
  const c = lookupChoicesSchema.safeParse(choices);
  if (c.success) out.choices = c.data;
  if (out.choices && typeof at === 'number' && Number.isSafeInteger(at) && at > 0) out.at = at;
  return out.confirmed !== undefined || out.choices ? out : null;
};

/**
 * A row as a lookup to put back: a saved lookup (no new charge) with the check and the choices in
 * it, and what was not sent yet; null for a row this app can't read (an older result, a broken row).
 * Unreadable choices or check open with the defaults. Pure.
 */
export function fromRow(v: unknown): { key: string; lookupId: string; lookup: RoofLookup; matchedAddress: string | null; unsent: UnsentSave | null } | null {
  if (!v || typeof v !== 'object') return null;
  const row = v as Partial<Record<keyof SavedRoofLookup, unknown>>;
  const l = row.lookup as Partial<Record<keyof RoofLookup, unknown>> | null | undefined;
  if (!l || typeof l !== 'object' || typeof l.lookupId !== 'string' || !l.lookupId || !isRoofResult(l.result)) return null;
  const pin = l.pin && typeof l.pin === 'object' && Number.isFinite((l.pin as LatLng).lat) && Number.isFinite((l.pin as LatLng).lng) ? (l.pin as LatLng) : null;
  const lookup: RoofLookup = {
    lookupId: l.lookupId,
    result: l.result,
    reused: true,
    lookedUpAt: typeof l.lookedUpAt === 'string' ? l.lookedUpAt : new Date().toISOString(),
    pin,
    check: asCheck(l.check),
    choices: readChoices(l.choices),
  };
  return {
    key: typeof row.key === 'string' ? row.key : '',
    lookupId: lookup.lookupId,
    lookup,
    matchedAddress: typeof row.matchedAddress === 'string' ? row.matchedAddress : (l.result.address ?? null),
    unsent: unsentOf(row.unsent),
  };
}

/** The house state a lookup comes back with: its check, its choices (none saved: the defaults) and Google's address. Pure. */
export function houseOf(lookup: RoofLookup, matchedAddress: string | null = lookup.result.address): KeptHouse {
  const c = lookup.choices ?? null;
  const check = lookup.check ?? null;
  return {
    last: lookup,
    overhangIn: c?.overhangIn ?? null,
    faces: c?.faces ?? {},
    roles: c?.roles ?? {},
    wastePct: c?.wastePct ?? null,
    confirmed: check !== null,
    check,
    matchedAddress,
    // The rest of the house's choices (P1-F, P2-B) when the lookup was saved with them.
    ...(c?.rakeIn !== undefined ? { rakeIn: c.rakeIn } : {}),
    ...(c?.checks ? { checks: c.checks } : {}),
    ...(c?.trace ? { trace: c.trace } : {}),
    ...(c?.buildings?.length ? { buildings: c.buildings } : {}),
  };
}

/**
 * The Roof lookup page's recent list from the rows on the phone (no signal): newest lookup first,
 * one per house and per lookup, with the numbers the lookup opens on (as the server's list has
 * them, lib/roof/recent). Each comes with the lookup to open. Pure.
 */
export function recentFromRows(rows: readonly SavedRoofLookup[], limit = RECENT_LIMIT): Array<{ item: RecentLookup; lookup: RoofLookup }> {
  const read = rows.filter((r) => !r.leftBehind).map((r) => ({ row: r, got: fromRow(r) })).filter((x): x is { row: SavedRoofLookup; got: NonNullable<ReturnType<typeof fromRow>> } => x.got !== null);
  read.sort((a, b) => b.got.lookup.lookedUpAt.localeCompare(a.got.lookup.lookedUpAt) || b.row.savedAt.localeCompare(a.row.savedAt));
  const seen = new Set<string>();
  const out: Array<{ item: RecentLookup; lookup: RoofLookup }> = [];
  for (const { row, got } of read) {
    const house = row.tapped ? `id:${got.lookupId}` : `a:${addressKey(row.label)}`;
    if (seen.has(house) || seen.has(`id:${got.lookupId}`)) continue;
    seen.add(house);
    seen.add(`id:${got.lookupId}`);
    const r = got.lookup.result;
    out.push({
      item: { id: got.lookupId, lookedUpAt: got.lookup.lookedUpAt, label: row.label, tapped: row.tapped, by: row.by ?? null, ...openingNumbers(r, got.lookup.choices ?? null), roofSqft: r.roofM2 * SQFT_PER_M2 },
      lookup: got.lookup,
    });
    if (out.length >= limit) break;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// The rows in IndexedDB (every read is the owner's own)
// ---------------------------------------------------------------------------------------------

/** Where another person's row of a house goes while it holds a change still waiting for them (parked at sign-out). */
const parkedKey = (key: string, ownerId: string) => `${key}@${ownerId}`;

/**
 * Keeps a house's row. Someone else's row of the same house (the phone keeps one per house) with a
 * change still waiting for them (parked at sign-out, lib/offline/db keepOnlyRoofLookupsOf) is moved
 * aside under a key of its own, not replaced: it goes when they sign in again.
 */
export async function putSaved(row: SavedRoofLookup): Promise<void> {
  const rows = db().roofLookups;
  await db().transaction('rw', rows, async () => {
    const was = await rows.get(row.key);
    if (was && was.ownerId !== row.ownerId && was.unsent) await rows.put({ ...was, key: parkedKey(was.key, was.ownerId) });
    await rows.put(row);
  });
}

/** A house's row, when it is this person's (or theirs moved aside while someone else had the house). */
export async function getSaved(key: string, ownerId: string): Promise<SavedRoofLookup | null> {
  const row = await db().roofLookups.get(key);
  if (row && row.ownerId === ownerId) return row;
  const parked = await db().roofLookups.get(parkedKey(key, ownerId));
  return parked && parked.ownerId === ownerId ? parked : null;
}

/** The same house saved for another estimate or on the Roof lookup page, the one used last; null when none. */
export async function sameHouseSaved(address: string, ownerId: string): Promise<SavedRoofLookup | null> {
  const rows = await db().roofLookups.where('addressKeys').anyOf(keysOf(address)).filter((r) => r.ownerId === ownerId).toArray();
  return rows.sort((a, b) => b.savedAt.localeCompare(a.savedAt))[0] ?? null;
}

/** A row of this lookup (the one used last), or null. */
export async function savedWithLookup(lookupId: string, ownerId: string): Promise<SavedRoofLookup | null> {
  const rows = await db().roofLookups.where('lookupId').equals(lookupId).filter((r) => r.ownerId === ownerId).toArray();
  return rows.sort((a, b) => b.savedAt.localeCompare(a.savedAt))[0] ?? null;
}

/** Every row of this person's. */
export async function ownRows(ownerId: string): Promise<SavedRoofLookup[]> {
  return db().roofLookups.where('ownerId').equals(ownerId).toArray();
}

/**
 * The change waiting for a lookup was saved on the server (or refused): no row of it waits any more
 * (one kept only for it goes). Only `ownerId`'s rows when it is known: someone else's change parked on
 * the phone for the same lookup still waits for them. `newer`: the choices the server kept instead
 * (made after the change), which the rows open on from now on.
 */
export async function clearUnsent(lookupId: string, ownerId: string | null = null, newer?: LookupChoices): Promise<void> {
  await db().roofLookups.where('lookupId').equals(lookupId).filter((r) => ownerId === null || r.ownerId === ownerId).modify((r, ctx) => {
    if (r.leftBehind) delete (ctx as { value?: unknown }).value;
    else {
      r.unsent = null;
      if (newer) r.lookup = { ...r.lookup, choices: newer };
    }
  });
}

/** Keeps a person's newest `max` rows (by last use), and every row with a change not sent yet. */
export async function pruneSaved(ownerId: string, max = MAX_SAVED_LOOKUPS): Promise<void> {
  const rows = (await ownRows(ownerId)).sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  const drop = rows.slice(max).filter((r) => !r.unsent).map((r) => r.key);
  if (drop.length) await db().roofLookups.bulkDelete(drop);
}

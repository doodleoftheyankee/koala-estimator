'use client';
// On-device storage (IndexedDB via Dexie). Estimates live here first; the server is a sync target.
import Dexie, { type Table } from 'dexie';
import { z } from 'zod';
import { fieldAppointmentSchema, type FieldAppointment } from '@/lib/appointments/wire';
import type { PricingBundle, Role, Tier } from '@/lib/pricing';
import { DEMO_ESTIMATE_PREFIX } from '@/lib/sync/demo';
import type { EstimateDraft } from '@/lib/sync/draft';
import { CREW_DB_NAME, FIELD_DB_NAME, purgeAppointmentCopies } from './appointmentCopies';
import type { SavedRoofLookup } from './savedLookups';

export type SyncState =
  | 'local' // incomplete; not ready to sync yet
  | 'pending' // has unsynced edits
  | 'synced'
  | 'conflict' // changed on another device; user must choose
  | 'locked' // signed on the server; read-only
  | 'invalid' // server rejected the data; user must fix
  | 'error'; // transient failure; will retry

export interface LocalEstimate {
  id: string;
  /** User who created/opened it on this device; the list only shows the signed-in user's. */
  ownerId: string;
  draft: EstimateDraft;
  syncState: SyncState;
  /** Changes on every local edit. Sent as the idempotency key; tells us if an edit happened mid-sync. */
  mutationId: string;
  lastError: string | null;
  serverDoc: EstimateDraft | null;
  serverRowVersion: number | null;
  updatedAt: string;
  syncedAt: string | null;
  /** Price of the recommended option at last save, for the list view. */
  summaryPrice?: number | null;
  /** The option summaryPrice belongs to (saved since the Daymark list; older saves lack it). */
  summaryTier?: Tier | null;
}

/** A new estimate as this phone first stores it: not synced, nothing from the server yet. */
export function newLocalEstimate(draft: EstimateDraft, ownerId: string, now = new Date().toISOString()): LocalEstimate {
  return {
    id: draft.id,
    ownerId,
    draft,
    syncState: 'local',
    mutationId: crypto.randomUUID(),
    lastError: null,
    serverDoc: null,
    serverRowVersion: null,
    updatedAt: now,
    syncedAt: null,
  };
}

/** A photo of an estimate area, kept on the phone until it's uploaded (lib/offline/photos.ts). */
export interface LocalPhoto {
  id: string;
  estimateId: string;
  areaId: string;
  ownerId: string;
  takenAt: string;
  /** Downscaled photo (≤2000px JPEG) and a small preview. */
  blob: Blob;
  thumb: Blob;
  width: number;
  height: number;
  /** pending → uploaded; 'deleting' waits for the server delete before the row goes. */
  state: 'pending' | 'uploaded' | 'deleting';
  lastError: string | null;
}

export interface CachedProfile {
  userId: string;
  fullName: string;
  role: Role;
}

interface MetaRow {
  key: string;
  value: unknown;
}

class KoalaDB extends Dexie {
  estimates!: Table<LocalEstimate, string>;
  meta!: Table<MetaRow, string>;
  photos!: Table<LocalPhoto, string>;
  roofLookups!: Table<SavedRoofLookup, string>;

  constructor() {
    super(FIELD_DB_NAME);
    this.version(1).stores({
      estimates: 'id, ownerId, syncState, updatedAt',
      meta: 'key',
    });
    this.version(2).stores({
      photos: 'id, estimateId, areaId, ownerId, state',
    });
    // P1-B: satellite lookups saved on the phone (lib/offline/savedLookups), one per house: the
    // estimate (none on the Roof lookup page) and its address. Only adds a table: a phone holding
    // unsynced estimates and photos keeps every row and index it had (db.upgrade.test.ts).
    this.version(3).stores({
      roofLookups: 'key, ownerId, estimateId, lookupId, *addressKeys, savedAt',
    });
  }
}

let instance: KoalaDB | null = null;
export function db(): KoalaDB {
  instance ??= new KoalaDB();
  return instance;
}

export async function getMeta<T>(key: string): Promise<T | null> {
  return ((await db().meta.get(key))?.value as T | undefined) ?? null;
}

export async function setMeta(key: string, value: unknown): Promise<void> {
  await db().meta.put({ key, value });
}

export const META = {
  bundle: 'bundle',
  profile: 'profile',
  /** When this phone last read the estimate list from the server (ISO), for "Synced 2 min ago". */
  lastSync: 'lastSync',
} as const;

export async function getCachedBundle(): Promise<PricingBundle | null> {
  return getMeta<PricingBundle>(META.bundle);
}

/**
 * The signed-in person's booked visits as this phone last downloaded them (GET
 * /api/field/appointments, lib/offline/sync.ts refreshAppointments): one meta row per user, so no
 * new Dexie version. They hold customers' names, phones and addresses, so switchUser drops every
 * other user's.
 */
export interface CachedAppointments {
  items: FieldAppointment[];
  /** When the server answered (ISO): the list's "as of" time. */
  fetchedAt: string;
}

const APPOINTMENTS_PREFIX = 'appointments:';

/** The meta key of a user's booked visits. */
export function appointmentsKey(userId: string): string {
  return `${APPOINTMENTS_PREFIX}${userId}`;
}

const cachedAppointmentsSchema = z.object({ items: z.array(fieldAppointmentSchema), fetchedAt: z.string() });

/** The user's cached booked visits, or null when there are none (or the copy cannot be read). */
export async function getCachedAppointments(userId: string): Promise<CachedAppointments | null> {
  const parsed = cachedAppointmentsSchema.safeParse(await getMeta<unknown>(appointmentsKey(userId)));
  return parsed.success ? parsed.data : null;
}

/**
 * The satellite lookups saved on this phone (customers' addresses) of everyone but this person:
 * they are only a copy of the server's, so they go when someone else uses the phone. One with a
 * change still waiting to be saved stays, parked for its owner as an unsynced estimate is.
 */
export async function keepOnlyRoofLookupsOf(userId: string): Promise<void> {
  await db().roofLookups.filter((r) => r.ownerId !== userId && !r.unsent).delete();
}

/**
 * Estimates removed from Koala for good (the old demo's, lib/sync/demo.ts): what the phone told
 * their owner, once, in the Field app (app/field/FieldApp.tsx), until they dismiss it. One meta row
 * per owner, counting every copy removed and naming the first few.
 */
export interface RemovedNotice {
  count: number;
  names: string[];
}

const REMOVED_PREFIX = 'removedEstimates:';
const REMOVED_NAMES = 20;
const removedNoticeSchema = z.object({ count: z.number().int().positive(), names: z.array(z.string()) });

/** The meta key of the notice for a person's removed estimates. */
export function removedNoticeKey(userId: string): string {
  return `${REMOVED_PREFIX}${userId}`;
}

/** The person's notice of removed estimates, or null when there is none to show. */
export async function getRemovedNotice(userId: string): Promise<RemovedNotice | null> {
  const parsed = removedNoticeSchema.safeParse(await getMeta<unknown>(removedNoticeKey(userId)));
  return parsed.success ? parsed.data : null;
}

/** The person read the notice: it is not shown again. */
export async function dismissRemovedNotice(userId: string): Promise<void> {
  await db().meta.delete(removedNoticeKey(userId));
}

/** What the notice calls a removed copy: the customer, else the street, as the list did. */
function copyName(e: LocalEstimate): string {
  const name = `${e.draft?.customer?.firstName ?? ''} ${e.draft?.customer?.lastName ?? ''}`.trim();
  return name || e.draft?.property?.street?.trim() || 'New customer';
}

/**
 * Removes the phone's copies of estimates that were removed from Koala for good (the server said so
 * when one was sent, or it is one of the old demo's), with their photos and their saved roof
 * lookups, and tells each copy's owner once. Nothing on the phone can save them any more, so they
 * never stay to say "Needs fixing" for good. Anything else on the phone is left as it is.
 */
export async function dropEstimateCopies(ids: readonly string[]): Promise<void> {
  if (!ids.length) return;
  const keys = [...ids];
  await db().transaction('rw', [db().estimates, db().photos, db().roofLookups, db().meta], async () => {
    const copies = (await db().estimates.bulkGet(keys)).filter((e): e is LocalEstimate => Boolean(e));
    await db().estimates.bulkDelete(keys);
    await db().photos.where('estimateId').anyOf(keys).delete();
    await db().roofLookups.where('estimateId').anyOf(keys).delete();
    const byOwner = new Map<string, string[]>();
    for (const c of copies) byOwner.set(c.ownerId, [...(byOwner.get(c.ownerId) ?? []), copyName(c)]);
    for (const [owner, names] of byOwner) {
      const prev = await getRemovedNotice(owner);
      const notice: RemovedNotice = { count: (prev?.count ?? 0) + names.length, names: [...(prev?.names ?? []), ...names].slice(0, REMOVED_NAMES) };
      await setMeta(removedNoticeKey(owner), notice);
    }
  });
}

/**
 * Every copy of an old demo estimate (ids de000000-…, deleted from production) still on this phone
 * goes, whatever its state and whoever's it is: a copy synced before the cleanup, one turned
 * "Needs fixing" by the server's refusal, one waiting to be sent (it would only be refused). Their
 * photos and saved roof lookups go too, also those left behind by a copy already gone. Runs each
 * time the Field app opens (switchUser); after the first time there is nothing left to remove.
 */
export async function purgeDemoEstimates(): Promise<void> {
  const demo = await db().estimates.where('id').startsWithIgnoreCase(DEMO_ESTIMATE_PREFIX).primaryKeys();
  await dropEstimateCopies(demo);
  await db().photos.where('estimateId').startsWithIgnoreCase(DEMO_ESTIMATE_PREFIX).delete();
  await db().roofLookups.where('estimateId').startsWithIgnoreCase(DEMO_ESTIMATE_PREFIX).delete();
}

/**
 * When a different user signs in on this device, drop the previous user's *synced* copies
 * (they are safe on the server) and the cached bundle. Unsynced work is kept, hidden, until
 * its owner signs back in, so nothing typed in an attic is ever lost. Booked visits are only ever
 * a copy of the server's: every user's but the one signing in goes (customer names, phones and
 * addresses never stay on a shared phone for the next person), here and in the crew app's database
 * (a crew member's installs left on a tablet the estimator now uses: the crew app's own purge never
 * runs here). The satellite lookups saved on the phone (P1-B) go the same way: everyone's but theirs.
 * And any copy of an old demo estimate still on the phone goes, every time (purgeDemoEstimates).
 */
export async function switchUser(profile: CachedProfile): Promise<void> {
  const prev = await getMeta<CachedProfile>(META.profile);
  if (prev && prev.userId !== profile.userId) {
    await db().estimates.where('ownerId').equals(prev.userId).and((e) => e.syncState === 'synced' || e.syncState === 'locked').delete();
    // Uploaded photos are safe on the server; ones still waiting to upload stay, like unsynced estimates.
    await db().photos.where('ownerId').equals(prev.userId).and((p) => p.state === 'uploaded').delete();
    await db().meta.delete(META.bundle);
    await db().meta.delete(META.lastSync);
    await db().meta.delete(appointmentsKey(prev.userId));
  }
  const mine = appointmentsKey(profile.userId);
  await db().meta.where('key').startsWith(APPOINTMENTS_PREFIX).and((r) => r.key !== mine).delete();
  await keepOnlyRoofLookupsOf(profile.userId);
  await purgeAppointmentCopies(profile.userId, { databases: [CREW_DB_NAME] });
  await purgeDemoEstimates();
  await setMeta(META.profile, profile);
}

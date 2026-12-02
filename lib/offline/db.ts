'use client';
// On-device storage (IndexedDB via Dexie). Estimates live here first; the server is a sync target.
import Dexie, { type Table } from 'dexie';
import { z } from 'zod';
import { fieldAppointmentSchema, type FieldAppointment } from '@/lib/appointments/wire';
import type { PricingBundle, Role, Tier } from '@/lib/pricing';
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
 * When a different user signs in on this device, drop the previous user's *synced* copies
 * (they are safe on the server) and the cached bundle. Unsynced work is kept, hidden, until
 * its owner signs back in, so nothing typed in an attic is ever lost. Booked visits are only ever
 * a copy of the server's: every user's but the one signing in goes (customer names, phones and
 * addresses never stay on a shared phone for the next person), here and in the crew app's database
 * (a crew member's installs left on a tablet the estimator now uses: the crew app's own purge never
 * runs here). The satellite lookups saved on the phone (P1-B) go the same way: everyone's but theirs.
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
  await setMeta(META.profile, profile);
}

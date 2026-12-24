'use client';
// On-device storage for the crew app (IndexedDB via Dexie), separate from the estimator's
// database. Jobs are a read-only cache of GET /api/crew/jobs; actuals are drafts the crew types
// on site, synced through an outbox (lib/offline/crewSync.ts).
import Dexie, { type Table } from 'dexie';
import type { ProductCode, ProductUnit } from '@/lib/pricing';
import type { CrewJob } from '@/lib/jobs/crew';
import { crewAppointmentKeysToPurge, crewAppointmentsKey, readCachedCrewAppointments, type CachedCrewAppointments } from '@/lib/jobs/crewAppointments';
import { CREW_DB_NAME, FIELD_DB_NAME, purgeAppointmentCopies } from './appointmentCopies';
import { purgeRoofLookupCopies } from './roofLookupCopies';
import { roofKeysOfOthers } from './crewRoofCore';
import type { CachedProfile } from './db';

export type ActualsSyncState =
  | 'pending' // has unsynced edits
  | 'synced'
  | 'locked' // verified by the office; read-only
  | 'invalid' // server rejected the data; the crew must fix it
  | 'error'; // transient failure; will retry

/** One actuals row on the phone. Area + product, or neither for the job-level row. */
export interface DraftActualRow {
  /** Stable client uuid (crypto.randomUUID once), or the server's id once it has the row. */
  id: string;
  areaId: string | null;
  product: ProductCode | null;
  materialQty: number | null;
  /** The scope's unit for this product's material; null when there is no material line. */
  materialUnit: ProductUnit | null;
  hours: number | null; // person-hours
  crewSize: number | null; // job row
  driveMinutes: number | null; // job row: average one-way
  days: number | null; // job row: days on site
  notes: string | null;
  /** The server has this row (baseVersion is set). */
  onServer: boolean;
  /**
   * The server's values and row_version as this phone last saw them (null: no server row yet).
   * A row is sent only when its values differ from `base`, with `baseVersion`; when the server
   * row changed meanwhile, the two edits are merged field by field (see crewSyncCore).
   */
  base: ActualValues | null;
  baseVersion: number | null;
  /** Shown on the row after a merge kept someone else's value over the crew's. */
  changedElsewhere: string | null;
}

/** The values the crew enters on one row. */
export interface ActualValues {
  materialQty: number | null;
  hours: number | null;
  crewSize: number | null;
  driveMinutes: number | null;
  days: number | null;
  notes: string | null;
}

export interface LocalActuals {
  jobId: string;
  /** User who loaded the job on this device; lists only show the signed-in user's. */
  ownerId: string;
  rows: DraftActualRow[];
  syncState: ActualsSyncState;
  /** Changes on every local edit; sent as the idempotency key. */
  mutationId: string;
  lastError: string | null;
  updatedAt: string;
  syncedAt: string | null;
}

export interface LocalJob {
  id: string; // job id
  ownerId: string;
  job: CrewJob;
  fetchedAt: string;
}

/**
 * meta rows: 'profile' (who last used the crew app here), ALWAYS_BRING_KEY (the owner's
 * always-bring list, from GET /api/crew/jobs), one row per person and day of load list ticks
 * the roof kept for each job (lib/offline/crewRoofCore.ts roofKey: the tech sheet's Roof card), whether a
 * crew member is on no crew (lib/jobs/crewApp.ts noCrewKey),
 * (lib/jobs/loadList.ts ticksKey: line key -> its tick, a material's at its amount), so ticking works with no signal and a new day
 * starts empty, and one row per person of booked installs (crewAppointmentsKey: {items, fetchedAt},
 * from GET /api/crew/appointments; no new Dexie version).
 */
interface MetaRow {
  key: string;
  value: unknown;
}

export const ALWAYS_BRING_KEY = 'alwaysBring';

/** The owner's always-bring list as the phone keeps it. */
export interface CachedAlwaysBring {
  items: string[];
  fetchedAt: string;
}

class CrewDB extends Dexie {
  jobs!: Table<LocalJob, string>;
  actuals!: Table<LocalActuals, string>;
  meta!: Table<MetaRow, string>;

  constructor() {
    super(CREW_DB_NAME);
    this.version(1).stores({
      jobs: 'id, ownerId',
      actuals: 'jobId, ownerId, syncState',
      meta: 'key',
    });
  }
}

let instance: CrewDB | null = null;
export function crewDb(): CrewDB {
  instance ??= new CrewDB();
  return instance;
}

const PROFILE_KEY = 'profile';

/** The signed-in person's booked installs as this phone last downloaded them, or null (none, or a copy that does not read). */
export async function getCachedCrewAppointments(userId: string): Promise<CachedCrewAppointments | null> {
  return readCachedCrewAppointments((await crewDb().meta.get(crewAppointmentsKey(userId)))?.value);
}

/**
 * The signed-in person's copy of one job on this phone, or undefined. A job another person left here
 * (kept, hidden, for their actuals not sent yet: switchCrewUser) is not on the phone for anyone else,
 * by a link (/crew?j=...) or otherwise: it has its customer and the customer's prices on it, and the
 * person now signed in may be of another crew. A Dexie promise, so a live query (useLive) follows it.
 */
export function getOwnCachedJob(id: string, userId: string): Promise<LocalJob | undefined> {
  return crewDb()
    .jobs.get(id)
    .then((j) => (j && j.ownerId === userId ? j : undefined));
}

/**
 * When a different user signs in on this device, drop the previous user's synced copies (they
 * are safe on the server). Unsynced actuals are kept, hidden, until their owner signs back in.
 * Booked installs are only ever a copy of the server's: every user's but the one signing in goes
 * (customers' names, phones and addresses never stay on a shared phone for the next person), here
 * and in the field app's database (an estimator's visits, with the booking's notes, left on a tablet
 * a crew member now uses: the field app's own purge never runs here). The satellite lookups an
 * estimator saved there (customers' addresses, P1-B) go too.
 */
export async function switchCrewUser(profile: CachedProfile): Promise<void> {
  const prev = (await crewDb().meta.get(PROFILE_KEY))?.value as CachedProfile | undefined;
  if (prev && prev.userId !== profile.userId) {
    await crewDb().transaction('rw', crewDb().jobs, crewDb().actuals, async () => {
      const keep = new Set(
        (await crewDb().actuals.where('ownerId').equals(prev.userId).toArray())
          .filter((a) => a.syncState !== 'synced' && a.syncState !== 'locked')
          .map((a) => a.jobId),
      );
      await crewDb().actuals.where('ownerId').equals(prev.userId).and((a) => !keep.has(a.jobId)).delete();
      await crewDb().jobs.where('ownerId').equals(prev.userId).and((j) => !keep.has(j.id)).delete();
    });
  }
  // And the roofs kept for other people's jobs (a customer's house and its address: lib/offline/crewRoofCore.ts).
  const metaKeys = (await crewDb().meta.toCollection().primaryKeys()) as string[];
  const others = [...crewAppointmentKeysToPurge(metaKeys, profile.userId), ...roofKeysOfOthers(metaKeys, profile.userId)];
  if (others.length) await crewDb().meta.bulkDelete(others);
  await purgeAppointmentCopies(profile.userId, { databases: [FIELD_DB_NAME] });
  await purgeRoofLookupCopies(profile.userId);
  await crewDb().meta.put({ key: PROFILE_KEY, value: profile });
}

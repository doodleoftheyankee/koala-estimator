// Satellite lookups saved on a device (P1-B: the field app's IndexedDB 'koala-estimator', table
// roofLookups, lib/offline/savedLookups): each holds a customer's address and is only a copy of
// the server's, kept for the person who saved it. They go the way booked-appointment copies go
// (lib/offline/appointmentCopies.ts):
//  - on sign-out (components/SignOutButton.tsx), every one;
//  - when someone opens the field app (lib/offline/db.ts switchUser), every one but theirs;
//  - when someone opens the crew app (lib/offline/crewDb.ts switchCrewUser), every one but theirs
//    (a crew member has none): the crew app never runs the field app's switchUser.
// A database the device does not have is never created, and a purge never holds anything up.
import Dexie, { type IndexableType } from 'dexie';
import { FIELD_DB_NAME } from './appointmentCopies';

export const ROOF_LOOKUPS_TABLE = 'roofLookups';

/** A database's saved lookups, as far as a purge needs them. */
export interface RoofLookupCopies {
  /** The keys of the rows that are not `keepUserId`'s (every row for null). */
  keysToPurge(keepUserId: string | null): Promise<unknown[]>;
  remove(keys: unknown[]): Promise<void>;
  close(): void;
}
export type OpenRoofLookupCopies = (dbName: string) => Promise<RoofLookupCopies | null>;

/**
 * The saved lookups of a database this device already has, opened as it is (Dexie's dynamic mode:
 * no schema of its own, so it never upgrades the app's), or null (no database, or one from before
 * saved lookups). A missing database is not created.
 */
export const openExistingRoofLookups: OpenRoofLookupCopies = async (name) => {
  if (!(await Dexie.exists(name).catch(() => false))) return null;
  const d = new Dexie(name);
  try {
    await d.open();
  } catch {
    d.close();
    return null;
  }
  if (!d.tables.some((t) => t.name === ROOF_LOOKUPS_TABLE)) {
    d.close();
    return null;
  }
  const t = d.table(ROOF_LOOKUPS_TABLE);
  return {
    keysToPurge: (keep) => (keep === null ? t.toCollection() : t.filter((r: { ownerId?: unknown }) => r?.ownerId !== keep)).primaryKeys(),
    remove: (keys) => t.bulkDelete(keys as IndexableType[]),
    close: () => d.close(),
  };
};

/**
 * Drops the satellite lookups saved on this device, every one but `keepUserId`'s (all of them for
 * null). Never throws; gives up after `timeoutMs`.
 */
export async function purgeRoofLookupCopies(keepUserId: string | null, opts: { databaseName?: string; open?: OpenRoofLookupCopies; timeoutMs?: number } = {}): Promise<void> {
  const open = opts.open ?? openExistingRoofLookups;
  const purge = async () => {
    let store: RoofLookupCopies | null = null;
    try {
      store = await open(opts.databaseName ?? FIELD_DB_NAME);
      if (!store) return;
      const drop = await store.keysToPurge(keepUserId);
      if (drop.length) await store.remove(drop);
    } catch {
      // Blocked or unreadable: nothing more to do here (the next sign-in tries again).
    } finally {
      try {
        store?.close();
      } catch {
        // Already closed.
      }
    }
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    purge(),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, opts.timeoutMs ?? 1500);
    }),
  ]);
  clearTimeout(timer);
}

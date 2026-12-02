// Satellite lookups saved on a device (P1-B: the field app's IndexedDB 'koala-estimator', table
// roofLookups, lib/offline/savedLookups): each holds a customer's address and is only a copy of
// the server's, kept for the person who saved it. They go the way booked-appointment copies go
// (lib/offline/appointmentCopies.ts):
//  - on sign-out (components/SignOutButton.tsx), every one;
//  - when someone opens the field app (lib/offline/db.ts switchUser), every one but theirs;
//  - when someone opens the crew app (lib/offline/crewDb.ts switchCrewUser), every one but theirs
//    (a crew member has none): the crew app never runs the field app's switchUser.
// A copy with a change still waiting to be saved with its lookup (no signal as they signed out, or
// not answered yet) stays, parked for its owner as an unsynced estimate is: it goes once they sign in
// again and the change is sent (lib/offline/roofLookup). Only its owner ever opens it.
// A database the device does not have is never created, and a purge never holds anything up.
import Dexie, { type IndexableType } from 'dexie';
import { FIELD_DB_NAME } from './appointmentCopies';

export const ROOF_LOOKUPS_TABLE = 'roofLookups';

/** Whether a saved lookup has a change still waiting to be saved with it (lib/offline/savedLookups `unsent`). */
export const changeWaiting = (row: unknown) => {
  const unsent = (row as { unsent?: unknown } | null)?.unsent;
  return unsent !== null && unsent !== undefined;
};

/** A database's saved lookups, as far as a purge needs them. */
export interface RoofLookupCopies {
  /** The keys of the rows that are not `keepUserId`'s (every row for null), but for the ones with a change still waiting. */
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
    keysToPurge: (keep) => t.filter((r: { ownerId?: unknown }) => !changeWaiting(r) && (keep === null || r?.ownerId !== keep)).primaryKeys(),
    remove: (keys) => t.bulkDelete(keys as IndexableType[]),
    close: () => d.close(),
  };
};

/**
 * Drops the satellite lookups saved on this device, every one but `keepUserId`'s (all of them for
 * null), but for the ones with a change still waiting (parked for their owner). Never throws; gives
 * up after `timeoutMs`.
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

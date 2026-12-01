// Booked appointments copied onto a device: the field app's (IndexedDB 'koala-estimator', meta row
// 'appointments:<userId>': an estimator's visits, with customers' names, phones, emails, addresses
// and the booking's notes) and the crew app's ('koala-crew', the same key: a crew's installs).
// They are only ever a copy of the server's (nothing typed on the phone), so they can always go:
//  - on sign-out (components/SignOutButton.tsx), every one, in both apps' databases;
//  - when someone opens either app (switchUser, switchCrewUser), every one but theirs in the other
//    app's database too: the two apps are open to different roles, so a crew member using /crew
//    on a shared tablet never runs the field app's switchUser, and the other way round.
// A database the device does not have is never created, and a purge never holds anything up.
import Dexie from 'dexie';

/** The field app's database (lib/offline/db.ts). */
export const FIELD_DB_NAME = 'koala-estimator';
/** The crew app's database (lib/offline/crewDb.ts). */
export const CREW_DB_NAME = 'koala-crew';
/** Both apps keep a person's booked appointments in their meta table under this prefix and the person's id. */
export const APPOINTMENT_COPY_PREFIX = 'appointments:';

/** The meta keys to drop: every booked-appointment copy but `keepUserId`'s (all of them for null). */
export function appointmentCopyKeysToPurge(keys: readonly unknown[], keepUserId: string | null): string[] {
  const keep = keepUserId === null ? null : `${APPOINTMENT_COPY_PREFIX}${keepUserId}`;
  return keys.filter((k): k is string => typeof k === 'string' && k.startsWith(APPOINTMENT_COPY_PREFIX) && k !== keep);
}

/** A database's meta table, as far as a purge needs it. */
export interface MetaStore {
  keys(): Promise<unknown[]>;
  remove(keys: string[]): Promise<void>;
  close(): void;
}
export type OpenMetaStore = (dbName: string) => Promise<MetaStore | null>;

/**
 * The meta table of a database this device already has, opened as it is (Dexie's dynamic mode: no
 * schema of its own, so it never upgrades the app's), or null. A missing database is not created.
 */
export const openExistingMeta: OpenMetaStore = async (name) => {
  const d = new Dexie(name);
  try {
    await d.open();
  } catch {
    d.close();
    return null;
  }
  if (!d.tables.some((t) => t.name === 'meta')) {
    d.close();
    return null;
  }
  const meta = d.table('meta');
  return {
    keys: () => meta.toCollection().primaryKeys(),
    remove: (keys) => meta.bulkDelete(keys),
    close: () => d.close(),
  };
};

/**
 * Drops the booked-appointment copies on this device, every one but `keepUserId`'s (all of them for
 * null), in the given databases (both apps' by default). Never throws; gives up after `timeoutMs`.
 */
export async function purgeAppointmentCopies(
  keepUserId: string | null,
  opts: { databases?: readonly string[]; open?: OpenMetaStore; timeoutMs?: number } = {},
): Promise<void> {
  const open = opts.open ?? openExistingMeta;
  const purgeOne = async (name: string) => {
    let store: MetaStore | null = null;
    try {
      store = await open(name);
      if (!store) return;
      const drop = appointmentCopyKeysToPurge(await store.keys(), keepUserId);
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
    Promise.all((opts.databases ?? [FIELD_DB_NAME, CREW_DB_NAME]).map(purgeOne)),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, opts.timeoutMs ?? 1500);
    }),
  ]);
  clearTimeout(timer);
}

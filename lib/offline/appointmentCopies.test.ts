// Booked-appointment copies on a shared device: sign-out drops them in both apps' databases, and a
// person opening either app drops everyone else's in the other app's database too. Databases the
// device does not have are left alone (never created), and a stuck database never holds anything up.
// The databases here are in-memory stand-ins.
import { describe, expect, it } from 'vitest';
import { appointmentCopyKeysToPurge, CREW_DB_NAME, FIELD_DB_NAME, purgeAppointmentCopies, type MetaStore, type OpenMetaStore } from './appointmentCopies';

const EST = '00000000-0000-4000-8000-0000000007a3';
const CREW = '00000000-0000-4000-8000-0000000007a5';

function device(dbs: Record<string, string[]>) {
  const stores = new Map(Object.entries(dbs).map(([name, keys]) => [name, new Set(keys)]));
  const opened: string[] = [];
  let closed = 0;
  const open: OpenMetaStore = async (name) => {
    opened.push(name);
    const keys = stores.get(name);
    if (!keys) return null; // the device has no such database: not created
    const store: MetaStore = {
      keys: async () => [...keys],
      remove: async (ks) => ks.forEach((k) => keys.delete(k)),
      close: () => void (closed += 1),
    };
    return store;
  };
  return { open, keysOf: (name: string) => (stores.has(name) ? [...stores.get(name)!].sort() : null), opened, closed: () => closed };
}

describe('appointmentCopyKeysToPurge', () => {
  it("every booked-appointment copy but the one person's; nothing else in meta", () => {
    const keys = [`appointments:${EST}`, `appointments:${CREW}`, 'profile', 'bundle', `load:${CREW}:2026-12-01`, 'alwaysBring', 7];
    expect(appointmentCopyKeysToPurge(keys, CREW)).toEqual([`appointments:${EST}`]);
    expect(appointmentCopyKeysToPurge(keys, null)).toEqual([`appointments:${EST}`, `appointments:${CREW}`]);
  });
});

describe('purgeAppointmentCopies', () => {
  it("sign-out: every copy goes, in the field app's and the crew app's database", async () => {
    const d = device({
      [FIELD_DB_NAME]: [`appointments:${EST}`, 'profile', 'bundle'],
      [CREW_DB_NAME]: [`appointments:${CREW}`, `load:${CREW}:2026-12-01`, 'profile'],
    });
    await purgeAppointmentCopies(null, { open: d.open });
    expect(d.keysOf(FIELD_DB_NAME)).toEqual(['bundle', 'profile']);
    expect(d.keysOf(CREW_DB_NAME)).toEqual([`load:${CREW}:2026-12-01`, 'profile']);
    expect(d.closed()).toBe(2);
  });

  it("a crew member opening the crew app drops the estimator's copy left in the field app's database", async () => {
    const d = device({ [FIELD_DB_NAME]: [`appointments:${EST}`, `appointments:${CREW}`, 'profile'] });
    await purgeAppointmentCopies(CREW, { open: d.open, databases: [FIELD_DB_NAME] });
    expect(d.keysOf(FIELD_DB_NAME)).toEqual([`appointments:${CREW}`, 'profile']);
    expect(d.opened).toEqual([FIELD_DB_NAME]);
  });

  it('leaves a database the device does not have alone, and never throws', async () => {
    const d = device({ [CREW_DB_NAME]: [`appointments:${CREW}`] });
    await purgeAppointmentCopies(null, { open: d.open });
    expect(d.keysOf(FIELD_DB_NAME)).toBeNull();
    expect(d.keysOf(CREW_DB_NAME)).toEqual([]);
    const broken: OpenMetaStore = async () => {
      throw new Error('blocked');
    };
    await expect(purgeAppointmentCopies(null, { open: broken })).resolves.toBeUndefined();
  });

  it('a database that does not answer never holds up sign-out', async () => {
    const stuck: OpenMetaStore = () => new Promise(() => undefined);
    const t = Date.now();
    await purgeAppointmentCopies(null, { open: stuck, timeoutMs: 50 });
    expect(Date.now() - t).toBeLessThan(1000);
  });
});

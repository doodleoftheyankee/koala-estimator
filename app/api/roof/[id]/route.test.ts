// PATCH /api/roof/[id]: the house check and the choices are saved with a satellite lookup through
// the signed-in person's own client (row-level security decides whose lookups they may change), only
// those columns, and who checked is always the person signed in. The database is a stand-in that
// records the update; made-up people only.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const ME = '22222222-2222-4222-8222-222222222222';
vi.mock('@/lib/server/auth', () => ({
  authorize: async () => ({ profile: { userId: '22222222-2222-4222-8222-222222222222', role: 'estimator', fullName: 'Eddie Estimator' }, error: null }),
}));

const db = vi.hoisted(() => ({
  updates: [] as Array<{ change: Record<string, unknown>; filters: Array<[string, unknown]> }>,
  reads: 0,
  /** The row the update finds (null: none, as RLS hides another estimator's lookup); an update changes it. */
  row: null as Record<string, unknown> | null,
  error: null as null | { message: string },
}));
/** Whether the row meets an `or` filter on its choices (choices->>key.is.null / .neq.value / .lte.value), as PostgREST reads it. */
function meets(filters: Array<[string, unknown]>, row: Record<string, unknown>): boolean {
  return filters.every(
    ([col, v]) =>
      col !== 'or' ||
      String(v)
        .split(',')
        .some((term) => {
          const [, key, op, value] = /^choices->>(\w+)\.(is|neq|lte)\.(.+)$/.exec(term)!;
          const got = (row.choices as Record<string, unknown> | null)?.[key!];
          const text = got === undefined || got === null ? null : String(got);
          return op === 'is' ? text === null : op === 'neq' ? text !== null && text !== value : text !== null && text <= value!;
        }),
  );
}
function client() {
  return {
    from: (table: string) => {
      if (table !== 'roof_lookups') throw new Error(`unexpected table ${table}`);
      const filters: Array<[string, unknown]> = [];
      let change: Record<string, unknown> | null = null;
      const q = {
        update: (c: Record<string, unknown>) => ((change = c), q),
        eq: (col: string, v: unknown) => (filters.push([col, v]), q),
        or: (f: string) => (filters.push(['or', f]), q),
        select: () => q,
        maybeSingle: async () => {
          if (change) db.updates.push({ change, filters });
          else db.reads++;
          if (!db.row || !meets(filters, db.row)) return { data: null, error: db.error };
          if (change && !db.error) db.row = { ...db.row, ...change };
          return { data: { ...db.row }, error: db.error };
        },
      };
      return q;
    },
  };
}
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => client() }));
const admin = vi.hoisted(() => ({ updates: [] as Array<{ change: Record<string, unknown>; filters: Array<[string, unknown]> }> }));
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({ eq: () => ({ limit: async () => ({ data: [{ full_name: 'Olivia Owner' }], error: null }) }) }),
      update: (change: Record<string, unknown>) => {
        const filters: Array<[string, unknown]> = [];
        const q = {
          eq: (c: string, v: unknown) => (filters.push([c, v]), q),
          then: (ok: (v: unknown) => unknown) => (admin.updates.push({ change, filters }), Promise.resolve({ error: null }).then(ok)),
        };
        return q;
      },
    }),
  }),
}));

import { PATCH } from './route';

const ID = 'f3200000-0000-4000-8000-000000000001';
const patch = (body: unknown, id = ID) =>
  PATCH(new Request(`http://localhost/api/roof/${id}`, { method: 'PATCH', body: JSON.stringify(body) }) as never, { params: Promise.resolve({ id }) });
const choices = { overhangIn: 18, roles: { 'f3-4': 'garage' }, faces: { house: { excluded: [3, 4, 5], unmatchedOut: true } }, wastePct: null };

describe('PATCH /api/roof/[id]: the house check and the choices', () => {
  beforeEach(() => {
    db.updates = [];
    admin.updates = [];
    db.row = { id: ID, confirmed_at: null, confirmed_by: null, choices: null };
    db.error = null;
  });

  it('Right house: checked now, by the person signed in, on a finished lookup', async () => {
    const before = Date.now();
    const res = await patch({ confirmed: true });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.lookupId).toBe(ID);
    expect(body.check).toMatchObject({ by: ME, byName: 'Eddie' });
    expect(new Date(body.check.at).getTime()).toBeGreaterThanOrEqual(before - 1000);
    expect(db.updates).toHaveLength(1);
    expect(Object.keys(db.updates[0]!.change).sort()).toEqual(['confirmed_at', 'confirmed_by']);
    expect(db.updates[0]!.change.confirmed_by).toBe(ME);
    expect(db.updates[0]!.filters).toEqual([
      ['id', ID],
      ['status', 'done'],
    ]);
  });

  it('not the house: the check goes', async () => {
    db.row = { id: ID, confirmed_at: '2026-12-01T07:30:00+00:00', confirmed_by: ME, choices: null };
    const res = await patch({ confirmed: false });
    expect(await res.json()).toEqual({ lookupId: ID, check: null, choices: null });
    expect(db.updates[0]!.change).toEqual({ confirmed_at: null, confirmed_by: null });
  });

  it('the choices alone keep the check as it was, and say who made it', async () => {
    db.row = { id: ID, confirmed_at: '2026-12-01T07:30:00+00:00', confirmed_by: '11111111-1111-4111-8111-111111111111', choices: null };
    const res = await patch({ choices });
    expect(db.updates[0]!.change).toEqual({ choices });
    expect(await res.json()).toEqual({ lookupId: ID, check: { at: '2026-12-01T07:30:00.000Z', by: '11111111-1111-4111-8111-111111111111', byName: 'Olivia' }, choices });
  });

  it('refuses a name sent along, other fields, bad choices and nothing to save, without writing', async () => {
    for (const body of [{ confirmed: true, confirmedBy: 'someone' }, { status: 'done' }, { choices: { ...choices, overhangIn: 500 } }, {}, null]) {
      const res = await patch(body);
      expect(res.status).toBe(400);
    }
    expect(db.updates).toEqual([]);
  });

  it("404 for a lookup that isn't there, isn't finished, or isn't theirs (RLS finds no row), and for a bad id", async () => {
    db.row = null;
    const res = await patch({ confirmed: true });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'That lookup could not be found.', code: 'not_found' });
    expect((await patch({ confirmed: true }, 'not-an-id')).status).toBe(404);
  });

  it('a database error is a 500 with the reason', async () => {
    db.error = { message: 'permission denied for table roof_lookups' };
    const res = await patch({ choices });
    expect(res.status).toBe(500);
    expect((await res.json()).code).toBe('failed');
  });
});

// Review (wave 2, fourth round): a save the server takes after a newer one of the same person (two
// crossing on a bad signal, one the phone gave up on that was only slow, another tab's, one still open
// as the page signs out) went back over the newer choices, with nothing left on the phone to put them
// right. Each save says when the phone sent it; the choices a person sent last are the ones kept.
describe('saves arriving out of order: the choices a person sent last are kept', () => {
  const T1 = 1_764_676_800_000;
  const T2 = T1 + 500;
  const OTHER = '11111111-1111-4111-8111-111111111111';
  beforeEach(() => {
    db.updates = [];
    db.reads = 0;
    admin.updates = [];
    db.error = null;
    db.row = { id: ID, confirmed_at: null, confirmed_by: null, choices: null };
  });

  it('a save says when it was sent: that is kept with the choices, with who sent them, and the answer is the choices alone', async () => {
    const res = await patch({ choices, sentAt: T2 });
    expect(res.status).toBe(200);
    expect(db.updates[0]!.change).toEqual({ choices: { ...choices, sentAt: T2, sentBy: ME } });
    expect(db.updates[0]!.filters).toContainEqual(['or', `choices->>sentAt.is.null,choices->>sentAt.lte.${T2}`]);
    expect((await res.json()).choices).toEqual(choices);
  });

  it('an older save of theirs arriving after a newer one leaves the newer choices (and the summary) as they are; the check in it still goes', async () => {
    await patch({ choices: { ...choices, overhangIn: 24 }, sentAt: T2 });
    admin.updates = [];
    const res = await patch({ confirmed: true, choices: { ...choices, overhangIn: 18 }, sentAt: T1 });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.choices.overhangIn).toBe(24);
    expect(body.check).toMatchObject({ by: ME });
    expect(db.row).toMatchObject({ confirmed_by: ME, choices: { overhangIn: 24, sentAt: T2 } });
    expect(admin.updates).toEqual([]);
    // With nothing else in it: answered with the lookup as it is.
    const only = await patch({ choices: { ...choices, overhangIn: 12 }, sentAt: T1 });
    expect(only.status).toBe(200);
    expect((await only.json()).choices.overhangIn).toBe(24);
    expect(db.row).toMatchObject({ choices: { overhangIn: 24 } });
    // A save sent later still goes.
    await patch({ choices: { ...choices, overhangIn: 30 }, sentAt: T2 + 1 });
    expect(db.row).toMatchObject({ choices: { overhangIn: 30, sentAt: T2 + 1 } });
  });

  // Review (wave 2, sixth round): a change parked on the phone at sign-out (made before someone else
  // saved theirs) went over their newer choices when it was sent later. Whoever made them, the
  // choices made last are kept.
  it("someone else's choices made after the ones sent are kept (the answer is theirs); later ones still go; one from an older copy of the app (no time) is taken as it comes", async () => {
    db.row = { id: ID, confirmed_at: null, confirmed_by: null, choices: { ...choices, overhangIn: 24, sentAt: T2, sentBy: OTHER } };
    const res = await patch({ choices: { ...choices, overhangIn: 18 }, sentAt: T1 });
    expect(res.status).toBe(200);
    expect((await res.json()).choices.overhangIn).toBe(24);
    expect(db.row).toMatchObject({ choices: { overhangIn: 24, sentAt: T2, sentBy: OTHER } });
    expect(admin.updates).toEqual([]);
    await patch({ choices: { ...choices, overhangIn: 30 }, sentAt: T2 + 1 });
    expect(db.row).toMatchObject({ choices: { overhangIn: 30, sentAt: T2 + 1, sentBy: ME } });
    await patch({ choices: { ...choices, overhangIn: 12 } });
    expect(db.updates.at(-1)!.filters.some(([col]) => col === 'or')).toBe(false);
    expect(db.row).toMatchObject({ choices: { overhangIn: 12 } });
  });

  it('a time that is not one is refused, without writing', async () => {
    for (const sentAt of [12, 'soon', T1 + 0.5, 99_999_999_999_999]) expect((await patch({ choices, sentAt })).status).toBe(400);
    expect(db.updates).toEqual([]);
  });

  // Review (wave 2, seventh round): saves were ordered by each phone's own clock, so a phone whose
  // clock ran fast kept undoing other people's later changes for as long as it was ahead (and a slow
  // one lost its own newer changes). The time is now put on the server's clock.
  it("a phone whose clock is fast or slow is put on the server's clock: the choices made last are kept, and no time is later than now", async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const NOW = T2 + 60_000;
      vi.setSystemTime(NOW);
      // A phone 10 minutes fast: its choices were made 5 s ago by its clock.
      const fast = NOW + 600_000;
      await patch({ choices: { ...choices, overhangIn: 24 }, sentAt: fast - 5_000, sentNow: fast });
      expect(db.row).toMatchObject({ choices: { overhangIn: 24, sentAt: NOW - 5_000 } });
      // Someone else, clock right, changes it 2 s later: theirs goes (it was refused before).
      vi.setSystemTime(NOW + 2_000);
      await patch({ choices: { ...choices, overhangIn: 30 }, sentAt: NOW + 1_000, sentNow: NOW + 2_000 });
      expect(db.row).toMatchObject({ choices: { overhangIn: 30, sentAt: NOW + 1_000 } });
      // A phone 10 minutes slow changes it after that: it goes too.
      vi.setSystemTime(NOW + 10_000);
      const slow = NOW + 10_000 - 600_000;
      await patch({ choices: { ...choices, overhangIn: 12 }, sentAt: slow - 1_000, sentNow: slow });
      expect(db.row).toMatchObject({ choices: { overhangIn: 12, sentAt: NOW + 9_000 } });
      // The fast phone's older choices, sent again now, don't go back over them.
      await patch({ choices: { ...choices, overhangIn: 24 }, sentAt: fast - 5_000, sentNow: fast + 10_000 });
      expect(db.row).toMatchObject({ choices: { overhangIn: 12 } });
      // An older copy of the app (no sentNow) with a time in the future: kept as now, never later.
      await patch({ choices: { ...choices, overhangIn: 6 }, sentAt: NOW + 900_000 });
      expect(db.row).toMatchObject({ choices: { overhangIn: 6, sentAt: NOW + 10_000 } });
      // A clock time that is not one is refused, without writing.
      const writes = db.updates.length;
      expect((await patch({ choices, sentAt: NOW, sentNow: 'later' })).status).toBe(400);
      expect(db.updates.length).toBe(writes);
    } finally {
      vi.useRealTimers();
    }
  });

  it("404 still for a lookup that isn't there or isn't theirs", async () => {
    db.row = null;
    expect((await patch({ choices, sentAt: T2 })).status).toBe(404);
  });
});

// Review (wave 2): the recent list's row says the numbers the lookup opens on, which follow the
// choices saved with it (the outline traced on the photo, the buildings, the overhang): the server
// writes its summary again as the choices are saved.
describe("the recent list's numbers follow the choices saved", () => {
  beforeEach(() => {
    db.updates = [];
    admin.updates = [];
    db.error = null;
  });
  it('choices saved: the summary is worked out again from the lookup and them', async () => {
    const { default: cross } = await import('@/lib/roof/__fixtures__/roof-takeoff/3-cross-gable.json');
    const { compactTakeoff, takeoffSchema } = await import('@/lib/roof/lookup');
    const { recentSummary } = await import('@/lib/roof/recent');
    const { readChoices } = await import('@/lib/roof/choices');
    const result = compactTakeoff(takeoffSchema.parse(structuredClone(cross)));
    db.row = { id: ID, confirmed_at: null, confirmed_by: null, choices: null, result };
    const res = await patch({ choices: { ...choices, faces: {}, roles: {} } });
    expect(res.status).toBe(200);
    expect(admin.updates).toEqual([{ change: { summary: recentSummary(result, readChoices({ ...choices, faces: {}, roles: {} })) }, filters: [['id', ID]] }]);
    expect((admin.updates[0]!.change.summary as { atticFloorSqft: number }).atticFloorSqft).not.toBe(recentSummary(result).atticFloorSqft);
  });
  it('the check alone leaves the summary be', async () => {
    db.row = { id: ID, confirmed_at: null, confirmed_by: null, choices: null };
    await patch({ confirmed: true });
    expect(admin.updates).toEqual([]);
  });
});

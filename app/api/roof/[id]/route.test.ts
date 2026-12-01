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
  /** The row the update finds (null: none, as RLS hides another estimator's lookup). */
  row: null as Record<string, unknown> | null,
  error: null as null | { message: string },
}));
function client() {
  return {
    from: (table: string) => {
      if (table !== 'roof_lookups') throw new Error(`unexpected table ${table}`);
      const filters: Array<[string, unknown]> = [];
      let change: Record<string, unknown> = {};
      const q = {
        update: (c: Record<string, unknown>) => ((change = c), q),
        eq: (col: string, v: unknown) => (filters.push([col, v]), q),
        select: () => q,
        maybeSingle: async () => {
          db.updates.push({ change, filters });
          return { data: db.row ? { ...db.row, ...change } : null, error: db.error };
        },
      };
      return q;
    },
  };
}
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => client() }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ from: () => ({ select: () => ({ eq: () => ({ limit: async () => ({ data: [{ full_name: 'Olivia Owner' }], error: null }) }) }) }) }) }));

import { PATCH } from './route';

const ID = 'f3200000-0000-4000-8000-000000000001';
const patch = (body: unknown, id = ID) =>
  PATCH(new Request(`http://localhost/api/roof/${id}`, { method: 'PATCH', body: JSON.stringify(body) }) as never, { params: Promise.resolve({ id }) });
const choices = { overhangIn: 18, roles: { 'f3-4': 'garage' }, faces: { house: { excluded: [3, 4, 5], unmatchedOut: true } }, wastePct: null };

describe('PATCH /api/roof/[id]: the house check and the choices', () => {
  beforeEach(() => {
    db.updates = [];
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

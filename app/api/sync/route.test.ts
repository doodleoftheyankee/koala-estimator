// /api/sync and booked visits: after an estimate started from a visit is applied, the visit is
// linked to it (link_appointment_estimate, with the signed-in user's client). The link never
// changes the sync's answer and is never tried for an edit that was not applied. And the demo
// estimates (ids de000000-…), deleted from production, are refused before anything is read or
// written. Pricing and the database are stand-ins; made-up people only.
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/server/auth', () => ({
  authorize: async () => ({ profile: { userId: '11111111-1111-4111-8111-111111111111', role: 'estimator' }, error: null }),
}));
vi.mock('@/lib/server/bundle', () => ({ loadPricingBundle: async () => ({ hash: 'h1', snapshot: {}, coefficientSet: {} }) }));
vi.mock('@/lib/pricing', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/pricing')>()), priceEstimate: () => ({ options: [] }) }));
vi.mock('@/lib/learning/deviation', () => ({ computeDeviationFlags: () => [] }));
vi.mock('@/lib/sync/payload', () => ({ buildSyncPayload: () => ({ estimate: {} }) }));

const db = vi.hoisted(() => ({
  rpcs: [] as Array<[string, Record<string, unknown>]>,
  /** The unlinked estimate visits the signed-in user reads, and the reads made. */
  visits: [] as unknown[],
  reads: [] as unknown[][],
  upsert: { data: { status: 'applied', row_version: 1 } as unknown, error: null as null | { code?: string; message: string } },
  link: async (): Promise<{ data: unknown; error: null | { message: string } }> => ({ data: true, error: null }),
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    rpc: (fn: string, args: Record<string, unknown>) => {
      db.rpcs.push([fn, args]);
      return fn === 'link_appointment_estimate' ? db.link() : Promise.resolve(db.upsert);
    },
    from: (table: string) => {
      db.reads.push(['from', table]);
      const q: Record<string, unknown> = {};
      for (const m of ['select', 'eq', 'is', 'gte', 'lt', 'order', 'limit']) {
        q[m] = (...args: unknown[]) => {
          db.reads.push([m, ...args]);
          return q;
        };
      }
      q.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data: db.visits, error: null }).then(resolve);
      return q;
    },
  }),
}));

import { newArea, newDraft, type EstimateDraft } from '@/lib/sync/draft';
import { POST } from './route';

const VISIT = 'a7000000-0000-0000-0000-000000000001';

function draft(appointmentId: string | null): EstimateDraft {
  const d = newDraft(new Date('2026-12-01T15:00:00Z'), undefined, { city: 'Springfield', state: 'IL' });
  d.customer = { ...d.customer, firstName: 'Pat', lastName: 'Example', email: 'pat@example.com' };
  d.property = { ...d.property, street: '12 Sample Lane', zip: '62701' };
  d.areas = [{ ...newArea('attic'), sqft: 900 }];
  d.appointmentId = appointmentId;
  d.bundleHash = 'h1';
  return d;
}

const post = (d: EstimateDraft, baseRowVersion: number | null = null) =>
  POST(new Request('http://localhost/api/sync', { method: 'POST', body: JSON.stringify({ mutationId: crypto.randomUUID(), baseRowVersion, draft: d }) }) as never);

/** An unlinked estimate visit as the signed-in user reads it (made-up customer). */
const visit = (id: string, over: Record<string, unknown> = {}) => ({ id, phone: '(555) 010-0171', email: null, street: '99 Other Rd', zip: '19711', ...over });
const OTHER = 'a7000000-0000-0000-0000-000000000002';

describe('/api/sync links the booked visit an estimate was started from', () => {
  beforeEach(() => {
    db.rpcs = [];
    db.visits = [];
    db.reads = [];
    db.upsert = { data: { status: 'applied', row_version: 1 }, error: null };
    db.link = async () => ({ data: true, error: null });
  });

  it('after the estimate is applied: link_appointment_estimate(visit, estimate)', async () => {
    const d = draft(VISIT);
    const res = await post(d);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'applied', rowVersion: 1, bundleHash: 'h1', repriced: false });
    expect(db.rpcs.map(([fn]) => fn)).toEqual(['sync_upsert_estimate', 'link_appointment_estimate']);
    expect(db.rpcs[1]![1]).toEqual({ p_appointment: VISIT, p_estimate: d.id });
  });

  it('an estimate not started from a visit, with no visit for its customer: no link', async () => {
    db.visits = [visit(OTHER)];
    expect((await post(draft(null))).status).toBe(200);
    expect(db.rpcs.map(([fn]) => fn)).toEqual(['sync_upsert_estimate']);
  });

  it('a new estimate not started from a visit links the one unlinked visit for its customer, from 7 days before to 30 after', async () => {
    const d = draft(null);
    // The email matches, and the visit has no street to say it is another house.
    db.visits = [visit(OTHER), visit(VISIT, { email: 'PAT@example.com ', street: null })];
    const res = await post(d);
    expect(await res.json()).toEqual({ status: 'applied', rowVersion: 1, bundleHash: 'h1', repriced: false });
    expect(db.rpcs.map(([fn]) => fn)).toEqual(['sync_upsert_estimate', 'link_appointment_estimate']);
    expect(db.rpcs[1]![1]).toEqual({ p_appointment: VISIT, p_estimate: d.id });
    expect(db.reads).toEqual([
      ['from', 'appointments'],
      ['select', 'id, phone, email, street, street2, zip'],
      ['eq', 'kind', 'estimate'],
      ['eq', 'status', 'scheduled'],
      ['is', 'estimate_id', null],
      ['gte', 'starts_at', '2026-11-24T15:00:00.000Z'],
      ['lt', 'starts_at', '2026-12-31T15:00:00.000Z'],
      ['order', 'starts_at', { ascending: true }],
      ['limit', 300],
    ]);
  });

  it('two visits for the customer: no link (the office links it on the Schedule)', async () => {
    db.visits = [visit(VISIT, { street: '12 Sample Ln', zip: '62701' }), visit(OTHER, { email: 'pat@example.com', street: null })];
    expect((await post(draft(null))).status).toBe(200);
    expect(db.rpcs.map(([fn]) => fn)).toEqual(['sync_upsert_estimate']);
  });

  it('a visit at another house that shares only the email: no link (a landlord, a family)', async () => {
    db.visits = [visit(VISIT, { email: 'pat@example.com', street: '14 Sample Ln', zip: '62701' })];
    expect((await post(draft(null))).status).toBe(200);
    expect(db.rpcs.map(([fn]) => fn)).toEqual(['sync_upsert_estimate']);
  });

  it('an edit of an estimate already saved never looks for a visit', async () => {
    db.visits = [visit(VISIT, { email: 'pat@example.com' })];
    expect((await post(draft(null), 2)).status).toBe(200);
    expect(db.rpcs.map(([fn]) => fn)).toEqual(['sync_upsert_estimate']);
    expect(db.reads).toEqual([]);
  });

  it('a link that is refused, fails or throws never changes the answer', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    for (const link of [
      async () => ({ data: false, error: null }),
      async () => ({ data: null, error: { message: 'permission denied' } }),
      async () => Promise.reject(new Error('fetch failed')),
    ]) {
      db.link = link;
      const res = await post(draft(VISIT));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ status: 'applied', rowVersion: 1, bundleHash: 'h1', repriced: false });
    }
    warn.mockRestore();
  });

  it('an edit that was not applied (conflict, locked, error) links nothing', async () => {
    for (const upsert of [
      { data: { status: 'conflict', row_version: 3, server_doc: null }, error: null },
      { data: { status: 'locked', row_version: 3, server_doc: null }, error: null },
      { data: null, error: { code: '42501', message: 'denied' } },
    ]) {
      db.rpcs = [];
      db.upsert = upsert;
      await post(draft(VISIT));
      expect(db.rpcs.map(([fn]) => fn)).toEqual(['sync_upsert_estimate']);
    }
  });
});

describe('/api/sync refuses the demo estimates (deleted from production)', () => {
  beforeEach(() => {
    db.rpcs = [];
    db.upsert = { data: { status: 'applied', row_version: 1 }, error: null };
  });

  it('an id starting de000000- gets a 409, is logged, and never reaches the database', async () => {
    // The demo history was deleted from production; a phone holding a cached copy must not bring it
    // back (sync_upsert_estimate creates an estimate that is missing).
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    for (const id of ['de000000-0000-4000-8000-000000000126', 'DE000000-0000-4000-8000-000000000136']) {
      db.rpcs = [];
      const d = { ...draft(VISIT), id };
      const res = await post(d);
      expect(res.status).toBe(409);
      const body = await res.json();
      // removed: the phone drops its copy (lib/offline/sync.ts); an older phone reads status 'invalid'.
      expect(body).toEqual({ status: 'invalid', error: expect.stringMatching(/demo/i), removed: true });
      expect(db.rpcs).toEqual([]);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('demo estimate'), expect.objectContaining({ estimateId: id, userId: '11111111-1111-4111-8111-111111111111' }));
    }
    // Refused before the draft is read: an old demo copy the schema would reject is refused the same way.
    db.rpcs = [];
    const bare = await POST(
      new Request('http://localhost/api/sync', {
        method: 'POST',
        body: JSON.stringify({ mutationId: crypto.randomUUID(), baseRowVersion: 3, draft: { id: 'de000000-0000-4000-8000-000000000001' } }),
      }) as never,
    );
    expect(bare.status).toBe(409);
    expect(db.rpcs).toEqual([]);
    // Any other id is synced as before.
    expect((await post({ ...draft(null), id: 'a0000000-0000-4000-8000-de0000000000' })).status).toBe(200);
    warn.mockRestore();
  });
});

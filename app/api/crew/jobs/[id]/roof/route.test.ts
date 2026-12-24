// GET and POST /api/crew/jobs/:id/roof: who may ask, that the address is never the request's, and
// what is handed to the rules (lib/roof/jobRoof.ts, tested on their own). Stand-ins for the session,
// Supabase and Roof Takeoff; made-up ids.
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({ roles: [] as string[], role: 'crew' }));
vi.mock('@/lib/server/auth', () => ({
  authorize: async (...roles: string[]) => ((auth.roles = roles), { profile: { userId: '00000000-0000-4000-8000-0000000009a5', role: auth.role }, error: null }),
}));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ who: 'caller' }) }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ who: 'server' }) }));
const env = vi.hoisted(() => ({ key: 'k' as string | null }));
vi.mock('@/lib/env', () => ({ serverEnv: { roofTakeoffKey: () => env.key, roofTakeoffUrl: () => 'http://roof.test' } }));
const takeoff = vi.hoisted(() => ({ calls: [] as unknown[][] }));
vi.mock('@/lib/roof/takeoff', () => ({ fetchTakeoff: async (...args: unknown[]) => (takeoff.calls.push(args), { format: 3 }) }));
const rules = vi.hoisted(() => ({ ensure: [] as unknown[][], read: [] as unknown[][], stores: [] as unknown[][] }));
vi.mock('@/lib/roof/jobRoof', () => ({
  supabaseJobRoofStore: (...args: unknown[]) => (rules.stores.push(args), { store: true }),
  ensureJobRoof: async (...args: unknown[]) => (rules.ensure.push(args), { status: 200, body: { state: 'looking', stamp: null } }),
  readJobRoof: async (...args: unknown[]) => (rules.read.push(args), { status: 200, body: { state: 'none', stamp: null } }),
}));

import { GET, POST } from './route';

const JOB = '0a000000-0000-4000-8000-000000000001';
const ctx = (id = JOB) => ({ params: Promise.resolve({ id }) });
const post = (body: unknown, id = JOB) => POST(new NextRequest(`http://localhost/api/crew/jobs/${id}/roof`, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }), ctx(id));
const get = (query = '', id = JOB) => GET(new NextRequest(`http://localhost/api/crew/jobs/${id}/roof${query}`), ctx(id));

beforeEach(() => {
  rules.ensure = [];
  rules.read = [];
  rules.stores = [];
  takeoff.calls = [];
  env.key = 'k';
});

describe('/api/crew/jobs/:id/roof', () => {
  it('is for everyone who opens the crew app, a crew too; the job is read with the caller’s own session', async () => {
    expect((await get()).status).toBe(200);
    expect(auth.roles).toEqual(['crew', 'owner', 'office', 'estimator']);
    expect((await post({})).status).toBe(200);
    expect(auth.roles).toEqual(['crew', 'owner', 'office', 'estimator']);
    expect(rules.stores).toEqual([[{ who: 'caller' }, { who: 'server' }], [{ who: 'caller' }, { who: 'server' }]]);
  });

  it('never takes an address, a spot or anything else from the request: the job’s own is looked up', async () => {
    for (const body of [{ address: '1 Free Lookup Way, Newark, DE 19711' }, { lat: 39.68, lng: -75.75 }, { retry: true, fresh: true }, { jobId: 'x' }]) {
      expect((await post(body)).status).toBe(400);
    }
    expect(rules.ensure).toEqual([]);
    expect(takeoff.calls).toEqual([]);
  });

  it('hands the rules the caller, the job, Try again and the stamp the phone has; the lookup is not tied to the phone’s request', async () => {
    await post({ retry: true, have: 'l-1:abc' });
    const [, context, jobId, opts] = rules.ensure[0] as [unknown, { userId: string; configured: boolean; lookUp: (a: string) => Promise<unknown> }, string, Record<string, unknown>];
    expect(context.userId).toBe('00000000-0000-4000-8000-0000000009a5');
    expect(context.configured).toBe(true);
    expect(jobId).toBe(JOB);
    expect(opts).toEqual({ retry: true, have: 'l-1:abc' });
    await context.lookUp('4 Gable Test Ln, Newark, DE 19711');
    expect(takeoff.calls).toEqual([['4 Gable Test Ln, Newark, DE 19711', { baseUrl: 'http://roof.test', key: 'k' }]]);
    await post({});
    expect((rules.ensure[1] as unknown[])[3]).toEqual({ retry: false, have: null });
  });

  it('says so when the lookup is switched off, and reading (GET) passes the stamp the phone has', async () => {
    env.key = null;
    await post({});
    expect((rules.ensure[0] as [unknown, { configured: boolean }])[1].configured).toBe(false);
    await get('?have=l-1%3Aabc');
    expect(rules.read[0]!.slice(1)).toEqual([{ configured: false }, JOB, 'l-1:abc']);
  });

  it('a job id that is no id is not a job', async () => {
    expect((await get('', 'nope')).status).toBe(404);
    expect((await post({}, 'nope')).status).toBe(404);
    expect(rules.read).toEqual([]);
    expect(rules.ensure).toEqual([]);
  });
});

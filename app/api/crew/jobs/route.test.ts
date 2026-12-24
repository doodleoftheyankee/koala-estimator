// GET /api/crew/jobs: the crew's jobs with what was sold on them at the customer's prices (the owner's
// decision, Dec 2026). The app that shows prices (x-koala-crew-prices) gets every proposal line at its
// price, each proposal's total and Koala's own signed quote's items and price; an older app gets what it
// always got (the work on the card, no amount; or the scope in its notes), and the signed quote is not
// even read for it. Never a cost, margin or pay key anywhere. Supabase and the session are stand-ins;
// made-up people and fake streets.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({ profile: { userId: '00000000-0000-4000-8000-0000000007b1', email: null, role: 'crew', fullName: 'Kit Crewman', pinLogin: false } }));
vi.mock('@/lib/server/auth', () => ({ authorize: async () => ({ profile: auth.profile, error: null }) }));

/** A read as the route asks for it: its filters, its order, the rows it asks for and whether it counts. */
interface Read {
  table: string;
  filters: Array<[string, string, unknown]>;
  order: string[];
  range: [number, number] | null;
  limit: number | null;
  count: string | null;
}
type Answer = { data: unknown; error: null | { message: string }; count?: number | null };

/** Each view's answer (or how it answers a read), the tables read and the reads. */
const db = vi.hoisted(() => ({
  read: [] as string[],
  reads: [] as Read[],
  data: {} as Record<string, Answer | ((r: Read) => Answer)>,
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    from: (table: string) => {
      db.read.push(table);
      const r: Read = { table, filters: [], order: [], range: null, limit: null, count: null };
      db.reads.push(r);
      const q: Record<string, unknown> = {};
      q.select = (_columns: string, opts?: { count?: string }) => ((r.count = opts?.count ?? null), q);
      for (const m of ['or', 'eq', 'in', 'gte', 'gt']) q[m] = (column: string, value: unknown) => (r.filters.push([m, column, value]), q);
      q.order = (column: string) => (r.order.push(column), q);
      q.limit = (n: number) => ((r.limit = n), q);
      q.range = (from: number, to: number) => ((r.range = [from, to]), q);
      const answer = () => {
        const a = db.data[table];
        return typeof a === 'function' ? a(r) : (a ?? { data: [], error: null });
      };
      q.maybeSingle = async () => ({ data: null, error: null });
      q.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => Promise.resolve(answer()).then(resolve, reject);
      return q;
    },
  }),
}));

/**
 * How Supabase's API answers a read of a view: its filters, its order (none asked: the order the rows
 * are in), the rows asked for (range, else limit), never more than its row cap ("Max rows", 1,000 unless
 * lowered) and no error when it cuts; with count, how many rows match.
 */
function supabaseApi(rows: ReadonlyArray<Record<string, unknown>>, maxRows = 1000) {
  return (r: Read): Answer => {
    let out = rows.filter((row) =>
      r.filters.every(([m, column, value]) =>
        m === 'in' ? (value as unknown[]).includes(row[column])
        : m === 'gte' ? String(row[column]) >= String(value)
        : m === 'gt' ? String(row[column]) > String(value)
        : m === 'eq' ? row[column] === value
        : true,
      ),
    );
    const count = out.length;
    if (r.order.length) {
      const key = (row: Record<string, unknown>, column: string) => (row[column] === null || row[column] === undefined ? Infinity : row[column]);
      out = [...out].sort((a, b) => {
        for (const column of r.order) {
          const x = key(a, column);
          const y = key(b, column);
          if (x !== y) return typeof x === 'number' && typeof y === 'number' ? x - y : String(x) < String(y) ? -1 : 1;
        }
        return 0;
      });
    }
    const from = r.range?.[0] ?? 0;
    const asked = r.range ? r.range[1] - r.range[0] + 1 : (r.limit ?? Infinity);
    return { data: out.slice(from, from + Math.min(asked, maxRows)), error: null, count: r.count ? count : null };
  };
}

import { crewJobsResponseSchema } from '@/lib/jobs/crew';
import { GET } from './route';

const JOB = '00000000-0000-4000-8000-0000000007c1';
const AREA = '00000000-0000-4000-8000-0000000007d1';

/** A crew_job_view row: Koala's own signed job, one area. */
const jobRow = {
  job_id: JOB, status: 'scheduled', scheduled_start: '2026-12-14', scheduled_days: 1, started_at: null, completed_at: null,
  street: '7 Pretend Ave', city: 'Testville', zip: '19001', lat: null, lng: null, first_name: 'Robin', last_name: 'Sample', phone: null,
  area_id: AREA, area_name: 'Attic', job_type: 'attic', sqft: 1000, access_level: 'easy', removal_needed: false, prep_notes: null,
  hazards: [], hazard_disposition: null, area_sort: 0, signed_tier: 'better',
  scope: [{ product: 'cellulose', kind: 'material', description: 'Cellulose bag (25 lb)', qty: 70, unit: 'bag', hours: null }],
  estimate_crew_notes: null, job_crew_notes: null,
};
/** crew_serviceminder_scope_view rows: the work on the card first, the customer's prices appended. */
const head = { title: 'Attic and crawl space', service_name: 'Residential Retrofit', service_price: '0.00', tax: '0.00', total: '2000.00', counted_here: true, counted_on_day: null, job_counted: 1 };
const scopeRows = [
  { job_id: JOB, proposal_id: 70001, sort: 0, line_no: 0, part: 'Fiberglass', quantity: '1.0000', description: 'Attic 1050SQFT', taken_off: false, changed: false,
    kind: 'work', item: 'Fiberglass', words: 'Attic 1050SQFT', unit_price: '2700.00', line_total: '2700.00', ...head },
  { job_id: JOB, proposal_id: 70001, sort: 0, line_no: 1, part: null, quantity: '1.0000', description: null, taken_off: false, changed: false,
    kind: 'money', item: 'R-30 Rebate', words: null, unit_price: '-700.00', line_total: '-700.00', ...head },
];
/** crew_signed_quote_view: the items signed for and the price signed. */
const signedRows = [{
  job_id: JOB, signed_tier: 'better', label: 'Attic to R-49', price: '4780.00',
  items: [
    { kind: 'work', area: 'Attic', description: 'Cellulose to R-49 (13 in), 1,000 sq ft', price: 3900 },
    { kind: 'travel', area: null, description: 'Travel and setup', price: 1080 },
    { kind: 'adjustment', area: null, description: 'Price adjustment', price: -200 },
  ],
}];

/** Every key anywhere in a JSON value. */
function keysOf(v: unknown): string[] {
  if (Array.isArray(v)) return v.flatMap(keysOf);
  if (v && typeof v === 'object') return Object.entries(v).flatMap(([k, x]) => [k, ...keysOf(x)]);
  return [];
}

const get = (headers: Record<string, string>) => GET(new Request('http://localhost/api/crew/jobs', { headers }));
const NEW_APP = { 'x-koala-crew-app': 'bookings', 'x-koala-crew-scope': 'serviceminder', 'x-koala-crew-prices': 'customer' };

describe('GET /api/crew/jobs, the customer\'s prices', () => {
  beforeEach(() => {
    db.read = [];
    db.reads = [];
    db.data = {
      crew_job_view: { data: [jobRow], error: null },
      crew_serviceminder_scope_view: { data: scopeRows, error: null },
      crew_signed_quote_view: { data: signedRows, error: null },
    };
  });

  it('gives the app that shows prices every line at its price, each proposal\'s total and the price signed', async () => {
    const res = await get(NEW_APP);
    expect(res.status).toBe(200);
    const body = crewJobsResponseSchema.parse(await res.json());
    const j = body.jobs[0]!;
    expect(j.soldScope).toEqual([
      { part: 'Fiberglass', quantity: 1, description: 'Attic 1050SQFT', kind: 'work', proposalId: 70001, unitPrice: 2700, lineTotal: 2700 },
      { part: 'R-30 Rebate', quantity: 1, description: null, kind: 'money', proposalId: 70001, unitPrice: -700, lineTotal: -700 },
    ]);
    expect(j.soldPrices).toEqual({
      proposals: [{ proposalId: 70001, sort: 0, title: 'Attic and crawl space', serviceName: 'Residential Retrofit', servicePrice: 0, tax: 0, total: 2000, countedHere: true, countedOnDay: null }],
      countedOnJob: 1,
    });
    expect(j.signedQuote).toEqual({
      tier: 'better',
      label: 'Attic to R-49',
      items: signedRows[0]!.items,
      price: 4780,
    });
    expect(db.read).toContain('crew_signed_quote_view');
    expect(keysOf(body).filter((k) => /cost|margin|loaded|wage|hourly|pay/i.test(k))).toEqual([]);
  });

  it('gives an app that does not show prices what it always got: the work on the card, no amount, and never reads the signed price', async () => {
    const res = await get({ 'x-koala-crew-app': 'bookings', 'x-koala-crew-scope': 'serviceminder' });
    const body = await res.json();
    expect(body.jobs[0].soldScope).toEqual([{ part: 'Fiberglass', quantity: 1, description: 'Attic 1050SQFT' }]);
    expect(body.jobs[0]).not.toHaveProperty('soldPrices');
    expect(body.jobs[0]).not.toHaveProperty('signedQuote');
    expect(db.read).not.toContain('crew_signed_quote_view');
    expect(JSON.stringify(body.jobs[0].soldScope)).not.toMatch(/700|2700|Rebate/);
  });

  it('gives an app that does not show the scope the work in its notes, no price', async () => {
    const body = await (await get({ 'x-koala-crew-app': 'bookings' })).json();
    expect(body.jobs[0].notes.estimator).toBe('Scope sold in ServiceMinder:\n- Fiberglass: 1,050 sq ft. Attic 1050SQFT');
    expect(body.jobs[0]).not.toHaveProperty('soldScope');
    expect(body.jobs[0]).not.toHaveProperty('signedQuote');
  });

  it('never costs the crew its jobs when the prices cannot be read', async () => {
    db.data.crew_serviceminder_scope_view = { data: null, error: { message: 'boom' } };
    db.data.crew_signed_quote_view = { data: null, error: { message: 'boom' } };
    const body = crewJobsResponseSchema.parse(await (await get(NEW_APP)).json());
    expect(body.jobs.map((j) => [j.jobId, j.soldScope, j.signedQuote])).toEqual([[JOB, undefined, undefined]]);
  });
});

describe('GET /api/crew/jobs, a busy crew (more lines than one read brings)', () => {
  // 90 jobs, each with one proposal of 11 lines of work at $300 and a $900 rebate (total $2,400): 1,080
  // rows of the scope view, past Supabase's cap of 1,000 rows a read.
  const N = 90;
  const jobId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const jobs = Array.from({ length: N }, (_, n) => ({ ...jobRow, job_id: jobId(n + 1), area_id: `00000000-0000-4000-9000-${String(n + 1).padStart(12, '0')}` }));
  const total = { ...head, total: '2400.00' };
  const lines = jobs.flatMap((j, n) => [
    ...Array.from({ length: 11 }, (_, k) => ({
      job_id: j.job_id, proposal_id: 80000 + n, sort: 0, line_no: k, part: `Part ${k}`, quantity: '1.0000', description: `Work ${k}`, taken_off: false, changed: false,
      kind: 'work', item: `Part ${k}`, words: `Work ${k}`, unit_price: '300.00', line_total: '300.00', ...total,
    })),
    { job_id: j.job_id, proposal_id: 80000 + n, sort: 0, line_no: 11, part: null, quantity: '1.0000', description: null, taken_off: false, changed: false,
      kind: 'money', item: 'Air Seal Rebate', words: null, unit_price: '-900.00', line_total: '-900.00', ...total },
  ]);

  beforeEach(() => {
    db.read = [];
    db.reads = [];
    db.data = {
      crew_job_view: { data: jobs, error: null },
      crew_serviceminder_scope_view: supabaseApi(lines),
      crew_signed_quote_view: { data: [], error: null },
    };
  });

  it('gives every job all of its lines, adding up to its proposal\'s total, however many the crew has', async () => {
    const body = crewJobsResponseSchema.parse(await (await get(NEW_APP)).json());
    expect(body.jobs).toHaveLength(N);
    for (const j of body.jobs) {
      expect(j.soldScope, j.jobId).toHaveLength(12);
      expect(j.soldScope?.at(-1)).toMatchObject({ part: 'Air Seal Rebate', lineTotal: -900 });
      const sum = (j.soldScope ?? []).reduce((s, l) => s + (l.lineTotal ?? 0), 0);
      expect(sum, j.jobId).toBe(j.soldPrices?.proposals[0]?.total);
    }
  });

  it('reads a job\'s lines all in one read: a read the cap cut keeps the jobs it has whole and reads again from the job it cut', async () => {
    await get(NEW_APP);
    const scope = db.reads.filter((r) => r.table === 'crew_serviceminder_scope_view');
    expect(scope.length).toBeGreaterThan(1);
    for (const r of scope) expect(r.order.slice(0, 1)).toEqual(['job_id']);
    // The second read starts at the job the first cut (job 84: 83 jobs of 12 rows, then 4 of its own).
    expect(scope[1]!.filters).toContainEqual(['gte', 'job_id', jobId(84)]);
  });

  it('shows a job\'s lines whole or none: a read that fails part way gives no scope at all, never part of it', async () => {
    const api = supabaseApi(lines);
    db.data.crew_serviceminder_scope_view = (r) => (r.filters.some(([m]) => m === 'gte') ? { data: null, error: { message: 'boom' } } : api(r));
    const body = crewJobsResponseSchema.parse(await (await get(NEW_APP)).json());
    expect(body.jobs).toHaveLength(N);
    expect(body.jobs.filter((j) => j.soldScope || j.soldPrices)).toEqual([]);
  });
});

// The crew app for every role and the tech sheet's Roof card (Dec 2026).
describe('GET /api/crew/jobs, the roof and the crew', () => {
  beforeEach(() => {
    db.read = [];
    db.reads = [];
    db.data = { crew_job_view: { data: [jobRow], error: null } };
    auth.profile.role = 'crew';
  });

  it('gives each job where its roof lookup stands, never a figure of it; not being able to read it never costs the jobs', async () => {
    db.data.crew_job_roof_view = { data: [{ job_id: jobRow.job_id, roof_state: 'done', stamp: 'l-1:abc' }], error: null };
    const res = await get(NEW_APP);
    const raw = (await res.json()) as { jobs: Array<Record<string, unknown>> };
    expect(raw.jobs[0]!.roof).toEqual({ state: 'done', stamp: 'l-1:abc' });
    expect(crewJobsResponseSchema.parse(raw).jobs[0]!.roof).toEqual({ state: 'done', stamp: 'l-1:abc' });
    expect(db.reads.find((r) => r.table === 'crew_job_roof_view')!.filters).toContainEqual(['in', 'job_id', [jobRow.job_id]]);
    db.data.crew_job_roof_view = { data: null, error: { message: 'boom' } };
    const body = crewJobsResponseSchema.parse(await (await get(NEW_APP)).json());
    expect(body.jobs).toHaveLength(1);
    expect(body.jobs[0]!.roof).toBeUndefined();
  });

  it('tells a crew member on no crew so, and nobody else', async () => {
    expect(crewJobsResponseSchema.parse(await (await get(NEW_APP)).json()).noCrew).toBe(true);
    expect(db.reads.find((r) => r.table === 'crew_members')!.filters).toContainEqual(['eq', 'profile_id', auth.profile.userId]);
    db.data.crew_members = { data: [{ crew_id: 'c-1' }], error: null };
    expect(crewJobsResponseSchema.parse(await (await get(NEW_APP)).json()).noCrew).toBeUndefined();
    // An estimator looking at the crew app: every crew's jobs come (the views decide), and no crew is asked for.
    db.read = [];
    auth.profile.role = 'estimator';
    const body = crewJobsResponseSchema.parse(await (await get(NEW_APP)).json());
    expect(body.jobs).toHaveLength(1);
    expect(body.noCrew).toBeUndefined();
    expect(db.read).not.toContain('crew_members');
    auth.profile.role = 'crew';
  });
});

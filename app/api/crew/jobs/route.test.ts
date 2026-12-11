// GET /api/crew/jobs: the crew's jobs with what was sold on them at the customer's prices (the owner's
// decision, Dec 2026). The app that shows prices (x-koala-crew-prices) gets every proposal line at its
// price, each proposal's total and Koala's own signed quote's items and price; an older app gets what it
// always got (the work on the card, no amount; or the scope in its notes), and the signed quote is not
// even read for it. Never a cost, margin or pay key anywhere. Supabase and the session are stand-ins;
// made-up people and fake streets.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({ profile: { userId: '00000000-0000-4000-8000-0000000007b1', email: null, role: 'crew', fullName: 'Kit Crewman', pinLogin: false } }));
vi.mock('@/lib/server/auth', () => ({ authorize: async () => ({ profile: auth.profile, error: null }) }));

/** Each view's answer, and the tables read. */
const db = vi.hoisted(() => ({
  read: [] as string[],
  data: {} as Record<string, { data: unknown; error: null | { message: string } }>,
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    from: (table: string) => {
      db.read.push(table);
      const q: Record<string, unknown> = {};
      for (const m of ['select', 'or', 'eq', 'in', 'order', 'limit']) q[m] = () => q;
      const answer = () => db.data[table] ?? { data: [], error: null };
      q.maybeSingle = async () => ({ data: null, error: null });
      q.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => Promise.resolve(answer()).then(resolve, reject);
      return q;
    },
  }),
}));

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

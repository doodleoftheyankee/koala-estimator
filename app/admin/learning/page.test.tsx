// Insights before anything has been learned (production once the demo history was removed: the
// seed set v1 active, no win model, and no learning run, or only nightly runs with no verified job
// or decided quote to learn from): the page says so plainly, with the empty sections folded away
// under it, instead of leaving the owner to read them. The full page comes with the first run that
// used real data, a live win model or a set that is not the seed. Rendered with a stand-in database;
// made-up data only.
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/server/auth', () => ({
  requireRole: async () => ({ userId: '0b000000-0000-4000-8000-000000000001', role: 'owner', fullName: 'Alex Sample', email: null, pinLogin: false }),
}));
vi.mock('./actions', () => ({ approveCandidate: vi.fn(), rejectCandidate: vi.fn(), restoreSet: vi.fn(), runLearningNow: vi.fn() }));

type Row = Record<string, unknown>;
const tables = vi.hoisted(() => ({ rows: {} as Record<string, Row[]> }));

/** A query on one table that applies eq/in filters to its rows, like PostgREST would. */
function query(rows: Row[]) {
  let out = rows;
  const q = {
    select: () => q,
    eq: (col: string, v: unknown) => ((out = out.filter((r) => r[col] === v)), q),
    gt: (col: string, v: number) => ((out = out.filter((r) => typeof r[col] === 'number' && (r[col] as number) > v)), q),
    in: (col: string, vs: unknown[]) => ((out = out.filter((r) => vs.includes(r[col]))), q),
    order: () => q,
    limit: () => q,
    maybeSingle: async () => ({ data: out[0] ?? null, error: null }),
    then: (resolve: (r: { data: Row[]; error: null }) => unknown) => resolve({ data: out, error: null }),
  };
  return q;
}
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ from: (t: string) => query(tables.rows[t] ?? []) }),
}));

const { default: LearningPage } = await import('./page');

const SEED_SET = {
  id: '0d000000-0000-4000-8000-000000000001',
  version: 1,
  status: 'active',
  source: 'seed',
  parent_id: null,
  notes: null,
  created_at: '2026-10-20T00:00:00Z',
  created_by: null,
  activated_at: '2026-10-20T00:00:00Z',
  activated_by: null,
};
const RUN = {
  id: '0e000000-0000-4000-8000-000000000001',
  kind: 'calibration',
  started_at: '2026-12-10T07:15:00Z',
  finished_at: '2026-12-10T07:15:04Z',
  status: 'succeeded',
  jobs_considered: 0,
  jobs_used: 0,
  candidate_set_id: null,
  promoted: false,
  summary: {},
  error: null,
};
// What the nightly run records on a database with no verified job and no decided quote.
const WIN_RUN = { ...RUN, id: '0e000000-0000-4000-8000-000000000002', kind: 'win_model', started_at: '2026-12-10T07:15:04Z', finished_at: '2026-12-10T07:15:05Z' };
const EMPTY_STATE = 'Learning starts once real jobs are verified';
const render = async () => renderToStaticMarkup(await LearningPage({ searchParams: Promise.resolve({}) }));
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
/** The page's sections are folded away under a closed <details> (the empty state shows alone). */
const folded = (html: string) => {
  const details = html.indexOf('<details');
  return details >= 0 && details < html.indexOf('id="overview"') && !/<details[^>]*\sopen/.test(html) && html.indexOf('</details>') > html.indexOf('id="runs"');
};

describe('Insights with nothing learned yet', () => {
  beforeEach(() => {
    tables.rows = { coefficient_sets: [SEED_SET] };
  });

  it('no learning run: a plain empty state, live prices named, and the empty sections folded away', async () => {
    const html = await render();
    expect(html).toContain(EMPTY_STATE);
    expect(html).toContain('Prices stay on v1');
    expect(text(html)).toContain('No learning run yet.');
    expect(folded(html)).toBe(true);
    expect(html.indexOf(EMPTY_STATE)).toBeLessThan(html.indexOf('<details'));
    // The owner can still run it by hand, once (not again in the folded Overview).
    expect(html.match(/Run learning now/g)).toHaveLength(1);
  });

  it("tonight's run on a database with nothing to learn from (0 jobs, 0 quotes): still the empty state", async () => {
    tables.rows.learning_runs = [WIN_RUN, RUN];
    const html = await render();
    expect(html).toContain(EMPTY_STATE);
    expect(text(html)).toContain('Last checked Dec 10, 2026');
    expect(text(html)).toContain('no verified jobs to learn from yet');
    expect(folded(html)).toBe(true);
  });

  it('a run that failed is said in the empty state, not only in the folded run log', async () => {
    tables.rows.learning_runs = [{ ...RUN, status: 'failed', error: 'Calibration failed: timeout' }];
    const html = await render();
    expect(html).toContain(EMPTY_STATE);
    expect(text(html)).toContain('The last learning run failed');
    expect(text(html)).toContain('Calibration failed: timeout');
  });

  it('the first run that used verified jobs: the full page, nothing folded', async () => {
    tables.rows.learning_runs = [{ ...RUN, jobs_considered: 1, jobs_used: 1 }];
    const html = await render();
    expect(html).not.toContain(EMPTY_STATE);
    expect(html).not.toContain('<details');
    expect(html).toContain('id="overview"');
    expect(html.match(/Run learning now/g)).toHaveLength(1);
  });

  it('a win model trained on decided quotes, or a learned set: the full page', async () => {
    const fullPage = (html: string) => !html.includes(EMPTY_STATE) && !html.includes('Could not load Insights') && html.includes('id="overview"');
    tables.rows.win_models = [
      { id: '0f000000-0000-4000-8000-000000000001', is_active: true, trained_at: '2026-12-10T07:15:05Z', n_quotes: 40, metrics: {}, learning_run_id: null },
    ];
    expect(fullPage(await render())).toBe(true);
    tables.rows.win_models = [];
    tables.rows.coefficient_sets = [SEED_SET, { ...SEED_SET, id: '0d000000-0000-4000-8000-000000000002', version: 2, status: 'superseded', source: 'manual', parent_id: SEED_SET.id }];
    expect(fullPage(await render())).toBe(true);
  });
});

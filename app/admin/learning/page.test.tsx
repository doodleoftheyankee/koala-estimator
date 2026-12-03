// Insights before anything has been learned (production once the demo history was removed: the
// seed set v1 active, no learning run, no win model): the page says so in one plain line instead
// of leaving the owner to read empty sections. Rendered with a stand-in database; made-up data only.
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
const EMPTY_STATE = 'Learning starts once real jobs are verified';
const render = async () => renderToStaticMarkup(await LearningPage({ searchParams: Promise.resolve({}) }));

describe('Insights with nothing learned yet', () => {
  beforeEach(() => {
    tables.rows = { coefficient_sets: [SEED_SET] };
  });

  it('no learning run: a plain empty state, and live prices are named', async () => {
    const html = await render();
    expect(html).toContain(EMPTY_STATE);
    expect(html).toContain('Prices stay on v1');
  });

  it('once a learning run exists, the empty state is gone', async () => {
    tables.rows.learning_runs = [RUN];
    const html = await render();
    expect(html).not.toContain(EMPTY_STATE);
    expect(html).toContain('Insights');
  });
});

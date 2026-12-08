// The Jobs list's ServiceMinder sale for each booked job: what it was sold for, and whether the office
// has a proposal to choose, also beside the other install's sale on a job made of two.
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const { loadJobsSold } = await import('./data');

const A = '00000000-0000-4000-8000-0000000000a1';
const B = '00000000-0000-4000-8000-0000000000a2';
const C = '00000000-0000-4000-8000-0000000000a3';
const D = '00000000-0000-4000-8000-0000000000a4';

/** Just what loadJobsSold asks of the database: select, then eq and in filters. */
function fakeDb(tables: Record<string, Array<Record<string, unknown>>>) {
  return {
    from(table: string) {
      const filters: Array<(r: Record<string, unknown>) => boolean> = [];
      const q = {
        select: () => q,
        eq: (col: string, v: unknown) => (filters.push((r) => r[col] === v), q),
        in: (col: string, vs: unknown[]) => (filters.push((r) => vs.includes(r[col])), q),
        then: (resolve: (v: { data: unknown[]; error: null }) => void) => resolve({ data: (tables[table] ?? []).filter((r) => filters.every((f) => f(r))), error: null }),
      };
      return q;
    },
  };
}

describe('loadJobsSold', () => {
  it('gives each job its sold price, and asks the office to choose wherever a proposal is possible, also beside a sale', async () => {
    const db = fakeDb({
      serviceminder_job_sold: [
        { job_id: A, in_total: true, role: 'sold', total: 1200, title: 'Crawl space', service_name: 'Residential Retrofit' },
        { job_id: C, in_total: true, role: 'sold', total: 4510, title: 'Attic, basement and crawl space', service_name: 'Residential Retrofit' },
      ],
      serviceminder_job_proposals: [
        { job_id: A, state: 'possible' },
        { job_id: A, state: 'sold' },
        { job_id: B, state: 'possible' },
        { job_id: C, state: 'sold' },
      ],
    });
    const out = await loadJobsSold(db as never, [A, B, C]);
    expect(out.get(A)).toEqual({ total: 1200, title: 'Crawl space', toChoose: true, reading: false });
    expect(out.get(B)).toEqual({ total: null, title: null, toChoose: true, reading: false });
    expect(out.get(C)).toEqual({ total: 4510, title: 'Attic, basement and crawl space', toChoose: false, reading: false });
  });

  it("says a sold job's total is being read while its lines are (never 'no quote yet' for a job that is sold)", async () => {
    const db = fakeDb({
      serviceminder_job_sold: [{ job_id: D, in_total: true, role: 'sold', total: null, title: 'Attic, basement and crawl space', service_name: 'Residential Retrofit' }],
      serviceminder_job_proposals: [{ job_id: D, state: 'sold' }],
    });
    const out = await loadJobsSold(db as never, [D]);
    expect(out.get(D)).toEqual({ total: null, title: 'Attic, basement and crawl space', toChoose: false, reading: true });
  });
});

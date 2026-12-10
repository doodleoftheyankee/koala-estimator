// The estimator filter on /estimates lists the people who can make estimates today: the active
// owner, office and estimator profiles. A deactivated person (the old demo logins among them) is
// not offered, though the estimates they made stay listed under Everyone. The page is rendered
// with a stand-in database that applies the filters the page asks for; made-up people only.
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {} }) }));
vi.mock('@/lib/server/auth', () => ({
  requireRole: async () => ({ userId: '0b000000-0000-4000-8000-000000000001', role: 'owner', fullName: 'Alex Sample', email: null, pinLogin: false }),
}));

type Row = Record<string, unknown>;
const tables = vi.hoisted(() => ({ profiles: [] as Row[] }));

/** A query on one table that applies eq/in filters to its rows, like PostgREST would. */
function query(rows: Row[]) {
  let out = rows;
  const q = {
    select: () => q,
    eq: (col: string, v: unknown) => ((out = out.filter((r) => r[col] === v)), q),
    in: (col: string, vs: unknown[]) => ((out = out.filter((r) => vs.includes(r[col]))), q),
    or: () => q,
    order: () => q,
    limit: () => q,
    then: (resolve: (r: { data: Row[]; error: null }) => unknown) => resolve({ data: out, error: null }),
  };
  return q;
}
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ from: (t: string) => query(t === 'profiles' ? tables.profiles : []) }),
}));

const { default: EstimatesPage } = await import('./page');

const person = (n: number, full_name: string, role: string, active: boolean) => ({ id: `0b000000-0000-4000-8000-00000000000${n}`, full_name, role, active });

describe('/estimates: the estimator filter', () => {
  beforeEach(() => {
    tables.profiles = [
      person(1, 'Alex Sample', 'owner', true),
      person(2, 'Sam Example', 'estimator', true),
      person(3, 'Pat Office', 'office', true),
      person(4, 'Casey Crew', 'crew', true),
      person(5, 'Old Demo Owner', 'owner', false),
      person(6, 'Former Estimator', 'estimator', false),
    ];
  });

  it('offers only active owner, office and estimator profiles', async () => {
    const html = renderToStaticMarkup(await EstimatesPage({ searchParams: Promise.resolve({}) }));
    expect(html).toContain('Everyone');
    for (const name of ['Alex Sample', 'Sam Example', 'Pat Office']) expect(html, name).toContain(name);
    for (const name of ['Old Demo Owner', 'Former Estimator', 'Casey Crew']) expect(html, name).not.toContain(name);
  });

  it('with more people than chips, the drop-down lists the same active people only', async () => {
    tables.profiles.push(...Array.from({ length: 8 }, (_, i) => ({ id: `0c000000-0000-4000-8000-00000000000${i}`, full_name: `Helper ${i}`, role: 'estimator', active: true })));
    const html = renderToStaticMarkup(await EstimatesPage({ searchParams: Promise.resolve({}) }));
    expect(html).toMatch(/<select[^>]*name="estimator"[^>]*><option value=""[^>]*>Everyone<\/option>/);
    expect(html).toContain('Helper 7');
    for (const name of ['Old Demo Owner', 'Former Estimator']) expect(html, name).not.toContain(name);
  });
});

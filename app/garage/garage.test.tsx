// The garage TV's door (docs/garage-screen.md): what a right, a wrong and a turned-off link get, the
// headers, no sign-in lookup, nothing kept on the TV, and that the page draws words and no more.
import { renderToStaticMarkup } from 'react-dom/server';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const db = vi.hoisted(() => ({ calls: [] as Array<{ name: string; args: Record<string, unknown> }>, data: { on: false } as unknown, error: null as { code: string } | null, throws: false }));
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    rpc: (name: string, args: Record<string, unknown>) => ({
      abortSignal: async () => {
        db.calls.push({ name, args });
        if (db.throws) throw new TypeError('fetch failed');
        return { data: db.data, error: db.error };
      },
    }),
  }),
}));
const auth = vi.hoisted(() => ({ lookups: 0 }));
vi.mock('@supabase/ssr', () => ({
  createServerClient: () => ({
    auth: {
      getUser: async () => {
        auth.lookups += 1;
        return { data: { user: null }, error: null };
      },
    },
  }),
}));

import { GET } from '@/app/api/public/garage/[token]/route';
import { GarageScreen } from '@/components/garage/GarageScreen';
import { buildBoard } from '@/lib/garage/board';
import { at, garageData, garageJob, looseJob } from '@/lib/garage/fixtures';
import { hashQuoteToken, newQuoteToken } from '@/lib/quotes/token';
import nextConfig from '@/next.config';
import { proxy } from '@/proxy';

const { token } = newQuoteToken();
const ask = async (t: string) => {
  const res = await GET(new Request(`https://koala.example.com/api/public/garage/${t}`), { params: Promise.resolve({ token: t }) });
  return { status: res.status, body: await res.text(), headers: Object.fromEntries(res.headers) };
};
const now = new Date(at('2026-12-24', '10:00'));
const busy = garageData(
  [
    garageJob({ n: 1, status: 'in_progress', name: 'Sample', started: at('2026-12-24', '09:10'), visits: [{ days: ['2026-12-24'] }] }),
    garageJob({ n: 2, status: 'completed', name: 'Example', started: at('2026-12-24', '07:10'), completed: at('2026-12-24', '09:40'), visits: [{ days: ['2026-12-24'], crew: 'Crew B' }] }),
    looseJob(3, '2026-12-24', '13:00'),
    garageJob({ n: 4, name: 'Testerly', visits: [{ days: ['2026-12-25'], at: '08:00' }] }),
  ],
  ['Safety meeting Friday 7 AM'],
);

describe('the garage screen’s answer', () => {
  const log = vi.spyOn(console, 'error');
  beforeEach(() => {
    Object.assign(db, { calls: [], data: { on: false }, error: null, throws: false });
    log.mockReset().mockImplementation(() => undefined);
  });

  it('a malformed code never reaches the database; malformed, unknown and turned off answer the same', async () => {
    const malformed = await ask('not-a-link');
    expect(db.calls).toEqual([]);
    const unknown = await ask(token);
    expect(malformed).toEqual(unknown);
    expect(unknown.status).toBe(404);
    expect(unknown.body).toBe('{"state":"off"}');
    // Only the hash goes to the database.
    expect(db.calls).toEqual([{ name: 'garage_screen_read', args: { p_token_hash: hashQuoteToken(token) } }]);
  });

  it('a database that fails, or answers in another shape, is not "off"', async () => {
    db.error = { code: 'XX000' };
    expect((await ask(token)).status).toBe(503);
    Object.assign(db, { error: null, throws: true });
    expect((await ask(token)).status).toBe(503);
    // One key too many (say a price slipped in): the whole answer is refused.
    Object.assign(db, { throws: false, data: { ...busy, total: 1 } });
    expect((await ask(token)).status).toBe(503);
    Object.assign(db, { data: { ...busy, jobs: [{ ...busy.jobs[0], phone: 'x' }] } });
    const r = await ask(token);
    expect(r.status).toBe(503);
    expect(r.body).toBe('{"state":"down"}');
    // The code never reaches a log.
    expect(JSON.stringify(log.mock.calls)).not.toContain(token);
    expect(JSON.stringify(log.mock.calls)).not.toContain(hashQuoteToken(token));
  });

  it('never kept by a shared cache, never indexed, no referrer, never framed: page and answer', async () => {
    db.data = busy;
    const expected = { 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex, nofollow', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY' };
    expect((await ask(token)).headers).toMatchObject(expected);
    expect((await ask('x')).headers).toMatchObject(expected);
    const rules = await nextConfig.headers!();
    for (const source of ['/garage/:path*', '/api/public/garage/:path*']) {
      const rule = rules.find((r) => r.source === source);
      expect(Object.fromEntries((rule?.headers ?? []).map((h) => [h.key.toLowerCase(), h.value])), source).toEqual(expected);
    }
  });
});

describe('the TV has no session', () => {
  it('nobody is looked up for the garage page and its answer; other pages still are', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:1');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'x');
    const go = (path: string) => proxy(new NextRequest(`https://koala.example.com${path}`));
    for (const path of [`/garage/${token}`, `/api/public/garage/${token}`]) expect((await go(path)).headers.get('location'), path).toBeNull();
    expect(auth.lookups).toBe(0);
    // The owner's page about the TV is not the TV's page.
    for (const path of ['/admin/garage-screen', '/garagex/1']) expect((await go(path)).headers.get('location'), path).toContain('/login');
    expect(auth.lookups).toBe(2);
    vi.unstubAllEnvs();
  });
});

describe('nothing is kept on the TV', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('the service worker is not put in under /garage, and is elsewhere', async () => {
    vi.resetModules();
    vi.doMock('react', async (real) => ({ ...(await real<typeof import('react')>()), useEffect: (f: () => void) => f() }));
    vi.stubEnv('NODE_ENV', 'production');
    const { ServiceWorkerRegistrar } = await import('@/components/ServiceWorkerRegistrar');
    const register = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { serviceWorker: { register } });
    vi.stubGlobal('window', { location: { pathname: `/garage/${token}` } });
    ServiceWorkerRegistrar();
    expect(register).not.toHaveBeenCalled();
    vi.stubGlobal('window', { location: { pathname: '/admin/garage-screen' } });
    ServiceWorkerRegistrar();
    expect(register).toHaveBeenCalledTimes(1);
    vi.doUnmock('react');
    vi.unstubAllEnvs();
  });
});

describe('the page', () => {
  const page = (data: Parameters<typeof buildBoard>[0]) => renderToStaticMarkup(<GarageScreen token={token} initial={buildBoard(data, now, 'dev')} build="dev" startedAt={now.toISOString()} />);
  it('each card says its status in words, with its crew, time, name and place', () => {
    const html = page(busy);
    const cards = [...html.matchAll(/data-testid="garage-card" data-status="(\w+)"/g)].map((m) => m[1]);
    expect(cards).toEqual(['in_progress', 'scheduled', 'done']);
    for (const words of ['Today’s jobs', 'Thursday, December 24', 'In progress', 'Scheduled', 'Done', 'Crew A', 'Crew B', 'Sample', '1 Sample Ct, Testville', '1:00 PM', 'Tomorrow', 'Testerly', 'This week']) expect(html, words).toContain(words);
    expect(html).not.toMatch(/[$@]/);
  });
  it('a day with no jobs says so and shows the next day that has any', () => {
    const html = page(garageData([garageJob({ n: 1, name: 'Sample', visits: [{ days: ['2026-12-28'] }] })]));
    expect(html).toContain('No installs today');
    expect(html).toContain('Next up: Monday, December 28');
    expect(html).toContain('Sample');
    expect(page(garageData([]))).toContain('Nothing booked in the next two weeks.');
  });
});

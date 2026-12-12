// The Jobs list for booked jobs with no quote in Koala: what each was sold for in ServiceMinder
// (serviceminder_job_summary through loadJobsSold). A job whose proposal counts on the customer's
// other job is sold: it says where it is counted, never "No quote yet", and the figures do not count
// it among the jobs without a price. A root ServiceMinder refuses to send is named on the row, and so
// is a proposal whose lines it refuses to send (the row shows the part Koala knows, marked as only a
// part, never "Total being read" for good). Before ServiceMinder is connected (production at the
// release: 13 booked jobs from the office's CSV import, no key saved) the list is as it was before
// proposals were read: no "Total being read", nothing asked, origin/main's note on the figures. The
// page is rendered with stand-in loaders; made-up customers only.
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { JobSoldSummary } from '@/lib/proposals/data';
import type { JobListItem } from './data';

vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {} }), usePathname: () => '/jobs' }));
vi.mock('@/lib/server/auth', () => ({
  requireRole: async () => ({ userId: '0b000000-0000-4000-8000-000000000001', role: 'owner', fullName: 'Alex Sample', email: null, pinLogin: false }),
}));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({}) }));

const state = vi.hoisted(() => ({ jobs: [] as unknown[], sold: new Map<string, unknown>() }));
vi.mock('./data', () => ({
  loadJobList: async () => ({ jobs: state.jobs, partial: {}, error: null }),
  loadWaiting: async () => ({ followsServiceMinder: true, quotes: [], jobs: [], error: null }),
}));
vi.mock('./Waiting', () => ({ WaitingSection: () => null }));
vi.mock('@/lib/proposals/data', () => ({ loadJobsSold: async () => state.sold }));

const { default: JobsPage } = await import('./page');

const FIRST = '00000000-0000-4000-8000-0000000000a1';
const SECOND = '00000000-0000-4000-8000-0000000000a2';
const ASKS = '00000000-0000-4000-8000-0000000000a3';
const PART = '00000000-0000-4000-8000-0000000000a4';
const NONE_KNOWN = '00000000-0000-4000-8000-0000000000a5';

const job = (id: string, customer: string, start: string): JobListItem => ({
  id,
  status: 'scheduled',
  customer,
  address: '29 Invented Way, Testville',
  crew: 'Crew A',
  scheduledStart: start,
  scheduledDays: 1,
  completedAt: null,
  signedTier: null,
  signedPrice: null,
  docOptions: null,
  actualsCount: 0,
  verifiedCount: 0,
  booked: true,
  noQuote: true,
  service: 'Attic Insulation',
  bookingFlag: null,
});
const summary = (over: Partial<JobSoldSummary>): JobSoldSummary => ({
  total: null,
  title: null,
  toChoose: false,
  reading: false,
  none: false,
  countedOn: null,
  refused: null,
  linesRefused: null,
  notRead: null,
  overruled: null,
  ...over,
});

/** The row of one job (each row's block starts at its customer's link). */
function rowOf(html: string, id: string): string {
  const at = html.indexOf(`href="/jobs/${id}"`);
  const next = html.indexOf('href="/jobs/', at + 10);
  return html.slice(at, next === -1 ? undefined : next);
}

describe('/jobs: booked jobs sold in ServiceMinder', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-08T15:00:00Z'));
    state.jobs = [
      job(FIRST, 'Riley Madeup', '2026-12-13'),
      job(SECOND, 'Riley Madeup', '2026-12-27'),
      job(ASKS, 'Sam Imaginary', '2026-12-20'),
      job(PART, 'Jo Fictional', '2026-12-21'),
      job(NONE_KNOWN, 'Lee Pretend', '2026-12-22'),
    ];
    state.sold = new Map([
      [FIRST, summary({ total: 4510, title: 'Attic and crawl space' })],
      [SECOND, summary({ title: 'Attic and crawl space', countedOn: { jobId: FIRST, day: '2026-12-13' } })],
      [ASKS, summary({ toChoose: true, refused: 81009 })],
      [PART, summary({ total: 2700, title: 'Attic', linesRefused: 510002 })],
      [NONE_KNOWN, summary({ title: 'Crawl space', linesRefused: 510003 })],
    ]);
  });
  afterEach(() => vi.useRealTimers());

  it("a job whose proposal counts on the customer's other job says where, never 'No quote yet'", async () => {
    const html = renderToStaticMarkup(await JobsPage({ searchParams: Promise.resolve({}) }));
    expect(rowOf(html, FIRST)).toContain('Sold in ServiceMinder for ');
    const second = rowOf(html, SECOND);
    expect(second).toMatch(/Counted on the job of (<span[^>]*>)?Sun, Dec 13/);
    expect(second).not.toContain('No quote yet');
    // The figures: both jobs counted, the price once, and the second job is not "without a price"
    // (the job whose lines ServiceMinder refused counts the part Koala knows).
    expect(html).toContain('$7,210 signed work');
    expect(html).toContain('2 without a price not in the total');
  });

  it('names a root ServiceMinder refuses to send, beside Choose the proposal', async () => {
    const row = rowOf(renderToStaticMarkup(await JobsPage({ searchParams: Promise.resolve({}) })), ASKS);
    expect(row).toContain('Choose the proposal');
    expect(row).toContain('ServiceMinder refused to send proposal #81009');
    expect(row).not.toContain('Total being read');
  });

  it("shows the part it knows of a job whose proposal's lines ServiceMinder refused, marked as a part, and names that proposal", async () => {
    const html = renderToStaticMarkup(await JobsPage({ searchParams: Promise.resolve({}) }));
    const part = rowOf(html, PART);
    expect(part).toContain('$2,700');
    expect(part).toContain('Part only');
    expect(part).toContain('ServiceMinder refused to send proposal #510002&#x27;s lines');
    expect(part).not.toContain('Total being read');
    const none = rowOf(html, NONE_KNOWN);
    expect(none).toContain('Total not known');
    expect(none).toContain('ServiceMinder refused to send proposal #510003&#x27;s lines');
    expect(none).not.toContain('Total being read');
    expect(none).not.toContain('No quote yet');
  });

  it("flags an office choice ServiceMinder's own record puts on the customer's other job (its record wins there)", async () => {
    state.sold.set(SECOND, summary({ overruled: { proposal: 670101, jobId: FIRST, day: '2026-12-13' } }));
    const row = rowOf(renderToStaticMarkup(await JobsPage({ searchParams: Promise.resolve({}) })), SECOND);
    expect(row).toContain('ServiceMinder booked proposal #670101 for the job of Sun, Dec 13');
    expect(row).not.toContain('Sold in ServiceMinder for ');
  });

  it('keeps flagging it once ServiceMinder cancelled the install it was booked for (no job to name)', async () => {
    state.sold.set(SECOND, summary({ total: 1200, overruled: { proposal: 670101, jobId: null, day: null } }));
    const row = rowOf(renderToStaticMarkup(await JobsPage({ searchParams: Promise.resolve({}) })), SECOND);
    expect(row).toContain('ServiceMinder booked proposal #670101 for an install no longer booked');
    expect(row).toContain('$1,200');
    expect(row).not.toContain('for the job of');
  });
});

describe('/jobs while no update reads ServiceMinder (before it is connected, after a disconnect)', () => {
  const ids = Array.from({ length: 13 }, (_, i) => `00000000-0000-4000-8000-0000000001${String(i).padStart(2, '0')}`);
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-08T15:00:00Z'));
    // Production at the release: 13 booked installs from the office's CSV import, no quote in Koala,
    // and nothing read from ServiceMinder (serviceminder_job_summary: nothing being read, nothing asked).
    state.jobs = ids.map((id, i) => job(id, `Customer ${i + 1} Madeup`, `2026-12-${String(i * 2 + 1).padStart(2, '0')}`));
    state.sold = new Map(ids.map((id) => [id, summary({})]));
  });
  afterEach(() => vi.useRealTimers());

  it('shows the 13 booked jobs as before proposals were read: No quote yet and the service, never "Total being read", nothing asked', async () => {
    const html = renderToStaticMarkup(await JobsPage({ searchParams: Promise.resolve({}) }));
    for (const id of ids) {
      const row = rowOf(html, id);
      expect(row, id).toContain('No quote yet');
      expect(row, id).toContain('Attic Insulation');
    }
    expect(html).not.toMatch(/being read/i);
    expect(html).not.toContain('Choose the proposal');
    expect(html).not.toContain('Total not known');
    expect(html).not.toContain('sold-in-serviceminder-price');
    // The figures say what origin/main says: no ServiceMinder price is counted yet.
    expect(html).toContain('a job booked in ServiceMinder has none until its signed quote is on it');
    expect(html).not.toContain('counts the price of its ServiceMinder proposal');
  });

  it('a job whose proposal ServiceMinder named but Koala never read: "Total not known", never "being read"', async () => {
    const first = ids[0]!;
    state.sold.set(first, summary({ title: null, notRead: 640108 }));
    const html = renderToStaticMarkup(await JobsPage({ searchParams: Promise.resolve({}) }));
    const row = rowOf(html, first);
    expect(row).toContain('Total not known');
    expect(row).not.toMatch(/being read/i);
    expect(row).not.toContain('No quote yet');
  });
});

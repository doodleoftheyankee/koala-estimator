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
import { jobMoney, moneyUnread } from '@/lib/proposals/rebates';
import type { JobListItem } from './data';

vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {} }), usePathname: () => '/jobs' }));
vi.mock('@/lib/server/auth', () => ({
  requireRole: async () => ({ userId: '0b000000-0000-4000-8000-000000000001', role: 'owner', fullName: 'Alex Sample', email: null, pinLogin: false }),
}));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({}) }));

const state = vi.hoisted(() => ({ jobs: [] as unknown[], sold: new Map<string, unknown>(), payer: 'Energize Delaware' }));
vi.mock('./data', () => ({
  loadJobList: async () => ({ jobs: state.jobs, partial: {}, error: null }),
  loadWaiting: async () => ({ followsServiceMinder: true, quotes: [], jobs: [], error: null }),
}));
vi.mock('./Waiting', () => ({ WaitingSection: () => null }));
vi.mock('@/lib/proposals/data', () => ({ loadJobsSold: async () => state.sold, loadRebatePayer: async () => state.payer }));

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
/** A job's ServiceMinder sale; program: what the rebate program pays the business for it (none unless said). */
const summary = (over: Partial<JobSoldSummary>, program = 0): JobSoldSummary => ({
  total: null,
  money: jobMoney({ sold_total: over.total ?? null, program_rebates: program }, over.linesRefused ?? null),
  revenueUnread: false,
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

// Rebate revenue (the owner's decision, 2026-12-23): Energize Delaware pays the business the rebates.
// The row keeps the customer's price and adds what the program pays beside it; the figures count the
// job at its revenue and say how much of it comes from the program.
describe('/jobs: what the rebate program pays', () => {
  const KOALA = '00000000-0000-4000-8000-0000000000a9';
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-08T15:00:00Z'));
    state.payer = 'Energize Delaware';
    state.jobs = [
      job(FIRST, 'Riley Madeup', '2026-12-13'),
      job(SECOND, 'Sam Imaginary', '2026-12-20'),
      job(PART, 'Jo Fictional', '2026-12-21'),
      // A quote signed in Koala: its own price, as before.
      { ...job(KOALA, 'Lee Pretend', '2026-12-22'), booked: false, noQuote: false, signedTier: 'better', signedPrice: 5200, docOptions: [{ tier: 'better', label: 'Better', price: 5200 }] },
    ];
    state.sold = new Map([
      // The owner's sample: the customer pays 4,510, the program pays 3,500.
      [FIRST, summary({ total: 4510, title: 'Attic and crawl space' }, 3500)],
      // Only a coupon: nothing from the program.
      [SECOND, summary({ total: 1300, title: 'Attic' })],
      // Part only: the part Koala knows, the program's part of it too.
      [PART, summary({ total: 1200, title: 'Attic', linesRefused: 510002 }, 300)],
    ]);
  });
  afterEach(() => vi.useRealTimers());
  const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;|&#39;/g, "'").replace(/\s+/g, ' ');

  it("the row keeps the customer's price and adds \"+ $3,500 Energize Delaware\" beside it", async () => {
    const html = renderToStaticMarkup(await JobsPage({ searchParams: Promise.resolve({}) }));
    const first = text(rowOf(html, FIRST));
    expect(first).toContain('Sold in ServiceMinder for $4,510');
    expect(first).toContain('+ $3,500 Energize Delaware');
    expect(rowOf(html, FIRST)).toContain('Energize Delaware pays you $3,500 more for this job.');
    // The customer's price is never replaced by the revenue.
    expect(first).not.toContain('$8,010');
  });

  it('nothing is added where the program pays nothing, nor to a price signed in Koala', async () => {
    const html = renderToStaticMarkup(await JobsPage({ searchParams: Promise.resolve({}) }));
    expect(text(rowOf(html, SECOND))).toContain('$1,300');
    expect(rowOf(html, SECOND)).not.toContain('Energize Delaware');
    expect(text(rowOf(html, KOALA))).toContain('Signed price $5,200');
    expect(rowOf(html, KOALA)).not.toContain('Energize Delaware');
  });

  it('the figures count each job at its revenue and say how much of it comes from the program', async () => {
    const html = text(renderToStaticMarkup(await JobsPage({ searchParams: Promise.resolve({}) })));
    // 4,510 + 3,500 + 1,300 + 1,200 + 5,200 = 15,710, of which 3,500 from the program. The part-only
    // job counts the part of its price Koala knows (1,200), as it always has, and no rebate (the 300
    // known so far): its revenue is not known, on the list as on its page.
    expect(html).toContain('$15,710 signed work, $3,500 of it from Energize Delaware');
    expect(html).not.toContain('$15,310');
    expect(html).toContain('a job booked in ServiceMinder counts what its customer pays for its ServiceMinder proposal (counted once) plus the rebates Energize Delaware pays you for it, until a quote signed in Koala is on it');
  });

  it("a part-only row keeps the part of the price Koala knows, marked Part only, and adds no rebate to it: the job's revenue is not known, on the list as on its page", async () => {
    const html = renderToStaticMarkup(await JobsPage({ searchParams: Promise.resolve({}) }));
    const part = text(rowOf(html, PART));
    expect(part).toContain('$1,200');
    expect(part).toContain('Part only');
    expect(part).not.toContain('Energize Delaware');
    expect(part).not.toContain('$300');
    expect(text(html)).toContain('A job marked Part only counts only the part of its price Koala knows so far, with no rebate added: its revenue is not known until ServiceMinder sends the rest.');
  });

  it('with no part-only job, the figures say nothing about one', async () => {
    state.sold.delete(PART);
    const html = text(renderToStaticMarkup(await JobsPage({ searchParams: Promise.resolve({}) })));
    expect(html).not.toContain('Part only');
  });

  it('sales tax in a price is left out of signed work, and the note under the figures says so (with rebates from the program, and with none)', async () => {
    // 5,070.60 from the customer, 270.60 of it tax; the program pays 2,900.
    state.sold.set(FIRST, { ...summary({ total: 5070.6, title: 'Attic' }), money: jobMoney({ sold_total: 5070.6, program_rebates: 2900, sales_tax: 270.6, revenue: 7700 }, null) });
    state.sold.delete(PART);
    let html = text(renderToStaticMarkup(await JobsPage({ searchParams: Promise.resolve({}) })));
    // 5,070.60 + 2,900 - 270.60 + 1,300 + 5,200 = 14,200.
    expect(html).toContain('$14,200 signed work, $2,900 of it from Energize Delaware');
    expect(html).toContain('$270.60 of the price is sales tax');
    expect(html).toContain('plus the rebates Energize Delaware pays you for it, with sales tax left out, until a quote signed in Koala is on it');
    // No rebate from the program anywhere: the other sentence says it too.
    state.sold.set(FIRST, { ...summary({ total: 5070.6, title: 'Attic' }), money: jobMoney({ sold_total: 5070.6, program_rebates: 0, sales_tax: 270.6, revenue: 4800 }, null) });
    html = text(renderToStaticMarkup(await JobsPage({ searchParams: Promise.resolve({}) })));
    expect(html).toContain('$11,300 signed work');
    expect(html).toContain('counts the price of its ServiceMinder proposal (counted once), with sales tax left out, until a quote signed in Koala is on it');
  });

  it('sales tax given back on the job of a change order counted apart from its proposal: the figures are the sum of the two jobs\' revenues, as their pages show them', async () => {
    // serviceminder_job_revenue's two rows: the taxed sale, and its change order booked as an install
    // of its own (half the work off, 100 of the rebate back, 24 of the tax back).
    const sale = { sold_total: 1696, program_rebates: 400, sales_tax: 96, revenue: 2000 };
    const changeOrder = { sold_total: -424, program_rebates: -100, sales_tax: -24, revenue: -500 };
    state.sold = new Map([
      [FIRST, { ...summary({ total: sale.sold_total, title: 'Attic' }), money: jobMoney(sale, null) }],
      [SECOND, { ...summary({ total: changeOrder.sold_total, title: 'Change order' }), money: jobMoney(changeOrder, null) }],
    ]);
    state.jobs = state.jobs.slice(0, 2);
    const raw = renderToStaticMarkup(await JobsPage({ searchParams: Promise.resolve({}) }));
    const html = text(raw);
    // 2,000 + (-500): what the two job pages' Costs cards show as revenue.
    expect(sale.revenue + changeOrder.revenue).toBe(1500);
    expect(html).toContain('$1,500 signed work, $300 of it from Energize Delaware');
    expect(html).not.toContain('$1,476 signed work');
    // Each row says its tax: collected on the sale, given back on the change order's job.
    expect(text(rowOf(raw, FIRST))).toContain('$96 of the price is sales tax');
    expect(text(rowOf(raw, SECOND))).toContain('$24 of sales tax is given back');
    expect(html).toContain('with sales tax left out');
  });

  it('with no sales tax anywhere, the note does not mention it', async () => {
    const html = text(renderToStaticMarkup(await JobsPage({ searchParams: Promise.resolve({}) })));
    expect(html).not.toContain('sales tax');
  });

  it("a change order counted on another job than the proposal it changes: its row takes the rebate back (\"− $900 Energize Delaware\"), and the two rows add up", async () => {
    state.sold = new Map([
      [FIRST, summary({ total: 4510, title: 'Attic and crawl space' }, 3500)],
      [SECOND, summary({ total: -950, title: 'Change order' }, -900)],
    ]);
    state.jobs = state.jobs.slice(0, 2);
    const html = renderToStaticMarkup(await JobsPage({ searchParams: Promise.resolve({}) }));
    expect(text(rowOf(html, SECOND))).toContain('− $900 Energize Delaware');
    expect(rowOf(html, SECOND)).toContain('Energize Delaware pays you $900 less for this job: a rebate is taken back.');
    // 4,510 + 3,500 - 950 - 900 = 6,160, of which 2,600 from the program.
    expect(text(html)).toContain('$6,160 signed work, $2,600 of it from Energize Delaware');
    // A stage where the program only takes back: said in words, never "of it from".
    state.sold = new Map([[SECOND, summary({ total: -950, title: 'Change order' }, -900)]]);
    state.jobs = [state.jobs[1]];
    const alone = text(renderToStaticMarkup(await JobsPage({ searchParams: Promise.resolve({}) })));
    expect(alone).toContain('-$1,850 signed work, after taking off $900 of rebates that Energize Delaware no longer pays');
    expect(alone).not.toContain('of it from');
  });

  it("when what the program pays could not be read, each row keeps its ServiceMinder price, the figures count what the customers pay, and the page says so", async () => {
    state.sold = new Map([
      [FIRST, { ...summary({ total: 4510, title: 'Attic and crawl space' }), money: moneyUnread(4510), revenueUnread: true }],
      [SECOND, { ...summary({ total: 1300, title: 'Attic' }), money: moneyUnread(1300), revenueUnread: true }],
    ]);
    state.jobs = state.jobs.slice(0, 2);
    const html = renderToStaticMarkup(await JobsPage({ searchParams: Promise.resolve({}) }));
    expect(text(rowOf(html, FIRST))).toContain('Sold in ServiceMinder for $4,510');
    expect(text(html)).toContain('$5,810 signed work');
    expect(text(html)).toContain('Koala could not read what Energize Delaware pays for the jobs booked in ServiceMinder just now, so these figures count only what their customers pay.');
    expect(text(html)).not.toContain('of it from');
  });

  it("a job whose rebate depends on a proposal Koala has not the lines of: its price stays, its revenue is said not to be known, and the note says what the figures count", async () => {
    const waits = jobMoney({ sold_total: 1300, program_rebates: null, sales_tax: 0, revenue: null, waits_for: 681151 }, null);
    state.sold = new Map([
      [FIRST, summary({ total: 4510, title: 'Attic and crawl space' }, 3500)],
      [SECOND, { ...summary({ total: 1300, title: 'Attic' }), money: waits }],
    ]);
    state.jobs = state.jobs.slice(0, 2);
    const html = renderToStaticMarkup(await JobsPage({ searchParams: Promise.resolve({}) }));
    expect(text(rowOf(html, SECOND))).toContain('Revenue not known yet');
    expect(text(rowOf(html, FIRST))).not.toContain('Revenue not known yet');
    expect(text(html)).toContain('$9,310 signed work, $3,500 of it from Energize Delaware');
    expect(text(html)).toContain('A job marked Revenue not known yet counts only what its customer pays: a change order on it may take a rebate back, and Koala does not have the lines of the proposal it changes yet.');
  });

  it("uses the payer's name the owner typed", async () => {
    state.payer = 'The utility program';
    const html = text(renderToStaticMarkup(await JobsPage({ searchParams: Promise.resolve({}) })));
    expect(html).toContain('+ $3,500 The utility program');
    expect(html).toContain('$3,500 of it from The utility program');
    expect(html).not.toContain('$3,100');
    expect(html).not.toContain('Energize Delaware');
  });

  it('with no rebate from the program anywhere, the figures say what they said before', async () => {
    state.sold = new Map([[FIRST, summary({ total: 4510, title: 'Attic' })]]);
    const html = text(renderToStaticMarkup(await JobsPage({ searchParams: Promise.resolve({}) })));
    expect(html).toContain('$9,710 signed work ·');
    expect(html).not.toContain('of it from');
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

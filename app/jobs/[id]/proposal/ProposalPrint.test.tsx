// The printed ServiceMinder proposal page (/jobs/<id>/proposal): the sheet the office prints for the
// customer shows the print model's lines and totals (lib/proposals/print.ts, the sold card's numbers),
// the house with its numbers, and the franchise's contact details; never a line ServiceMinder marks
// internal; the app's own controls stay off the paper; a job with nothing sold says so and links back.
// Only the roles that see the job page's sold card may open it. Made-up customers only.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { JobSold, SoldEntry, SoldLine } from '@/lib/proposals/data';
import { printMoney, printProposal, scopeKey, type ScopeKinds } from '@/lib/proposals/print';
import type { Branding } from '@/lib/quotes/model';

vi.mock('server-only', () => ({}));
const auth = vi.hoisted(() => ({ roles: [] as string[] }));
vi.mock('@/lib/server/auth', () => ({
  requireRole: async (...roles: string[]) => {
    auth.roles = roles;
    throw new Error('requireRole stops here in this test');
  },
}));
const { ProposalPrint } = await import('./ProposalPrint');
const { default: ProposalPrintPage } = await import('./page');

const JOB = '00000000-0000-4000-8000-0000000000a1';
const TODAY = '2026-12-08';
const BRAND: Branding = { company: 'Acme Attics of Springfield', license: 'HIC 77-0042', phone: '(555) 010-0199', email: 'office@acme.example', website: 'acme.example', primaryColor: '#0f766e', logoUrl: null };

const line = (lineNo: number, part: string, total: number, description: string | null, over: Partial<SoldLine> = {}): SoldLine => ({
  lineNo,
  part,
  description,
  notes: null,
  quantity: 1,
  unitPrice: total,
  total,
  internal: false,
  option: null,
  counted: true,
  ...over,
});
const entry = (over: Partial<SoldEntry> = {}): SoldEntry => ({
  id: 70001,
  contactId: '506',
  customer: 'Drew Sample',
  address: '11 Madeup Blvd, Sampleton',
  proposalDate: '2026-11-20',
  status: 'Accepted',
  acceptedOn: '2026-11-28',
  open: false,
  title: 'Attic, basement and crawl space',
  serviceName: 'Residential Retrofit',
  description: null,
  servicePrice: 0,
  tax: 0,
  total: 4510,
  changeOrderFor: null,
  bundleWith: null,
  linesRead: true,
  linesNote: null,
  gone: false,
  lines: [
    line(0, 'Fiberglass', 2700, 'Install fiberglass blown-in to R-49 1050SQFT'),
    line(1, 'Home Air Sealing', 1850, 'Seal the attic bypasses and top plates'),
    line(2, 'Closed Cell 2" LP', 600, 'Closed cell foam on the basement rim joists 130LNFT'),
    line(3, 'Closed Cell 2" LP', 1200, 'Closed cell foam on the crawl space walls 210SQFT'),
    line(4, 'Air Seal Rebate', -900, '20% Reduction'),
    line(5, 'Sales', -940, 'Bonus Rebate (Valid Until 12/31)'),
  ],
  clientUrl: 'https://example.com/p/70001',
  via: 'root',
  parentId: over.id ?? 70001,
  choiceId: null,
  inScope: true,
  inTotal: true,
  countedOn: null,
  overruledOn: null,
  ...over,
});
const sold = (over: Partial<JobSold> = {}): JobSold => ({
  entries: [entry()],
  unread: [],
  possible: [],
  also: [],
  noProposal: null,
  soldTotal: 4510,
  reading: false,
  linksReading: false,
  customerLinksReading: false,
  linksNotRead: false,
  customerLinksNotRead: false,
  linesRefused: null,
  notRead: null,
  countedOn: null,
  live: true,
  updating: true,
  error: null,
  ...over,
});
const takeOff = entry({ id: 70005, via: 'change_order', parentId: 70001, title: 'Change order: no crawl space walls', total: -1200, lines: [line(0, 'Closed Cell 2" LP', -1200, 'Take off: closed cell foam on the crawl space walls 210SQFT')] });
/** The crew's scope view's reading of the take-off (tests/sql/9j_serviceminder_proposal_print_kinds.test.sql, A): the walls removed, the change order's line the take-off. */
const TAKE_OFF_KINDS: ScopeKinds = new Map([
  [scopeKey(70001, 3), 'removed'],
  [scopeKey(70005, 0), 'taken_off'],
]);
const render = (s: JobSold | null, opts: { error?: string | null; branding?: Branding | null; kinds?: ScopeKinds } = {}) =>
  renderToStaticMarkup(
    <ProposalPrint
      jobId={JOB}
      job={{ customer: 'Drew Sample', address: '11 Madeup Blvd, Sampleton' }}
      branding={opts.branding === undefined ? BRAND : opts.branding}
      model={s ? printProposal(TODAY, s, opts.kinds) : null}
      error={opts.error ?? null}
    />,
  );
const text = (h: string) => h.replace(/<[^>]+>/g, ' ').replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ');

describe('the printed proposal', () => {
  it('prints every line at the print model\'s price (the sold card\'s), each total and the sold price all told, with the house\'s numbers', () => {
    const s = sold({ entries: [entry(), takeOff], soldTotal: 3310 });
    const model = printProposal(TODAY, s, TAKE_OFF_KINDS);
    const html = render(s, { kinds: TAKE_OFF_KINDS });
    const sheet = /<article[^>]*data-testid="print-proposal"[\s\S]*<\/article>/.exec(html)![0];
    for (const b of model.blocks) {
      const block = new RegExp(`<section[^>]*data-proposal="${b.id}"[\\s\\S]*?</section>`).exec(sheet)![0];
      const prices = [...block.matchAll(/data-testid="print-price"[^>]*>([^<]*)</g)].map((m) => m[1]);
      expect(prices).toEqual(b.lines.map((l) => printMoney(l.price)));
      expect(/data-testid="print-proposal-total"[^>]*>([^<]*)</.exec(block)![1]).toBe(b.totalText);
    }
    expect(/data-testid="print-total"[^>]*>([^<]*)</.exec(sheet)![1]).toBe('$3,310.00');
    // The house: a marker for each numbered line on a spot, and the crawl space walls (taken off) on none.
    const markers = [...sheet.matchAll(/<g data-marker="(\d+)" data-spot="([a-z_]+)"/g)].map((m) => `${m[1]}:${m[2]}`);
    expect(markers).toEqual(model.markers.map((m) => `${m.n}:${m.spot}`));
    expect(markers.some((m) => m.endsWith(':crawl_space'))).toBe(false);
    expect(sheet).toContain('data-struck="true"');
    const t = text(sheet);
    for (const s2 of ['Your home comfort proposal', 'Drew Sample', '11 Madeup Blvd, Sampleton', 'ServiceMinder proposal 70001', 'Accepted November 28, 2026', 'Change order: no crawl space walls', '-$900.00', '-$1,200.00', 'Taken off by a change order']) {
      expect(t, s2).toContain(s2);
    }
    // The long tag wraps on a 390 px phone instead of being cut to "Taken off by a c…".
    const tag = /<span[^>]*class="([^"]*)"[^>]*>(?:(?!<\/span>)[\s\S])*?<span class="([^"]*)">Taken off by a change order<\/span>/.exec(sheet)!;
    expect(tag[1]).toContain('whitespace-normal');
    expect(tag[2]).not.toContain('truncate');
    // The franchise's details from its settings, at the foot of the sheet; the Koala Insulation logo when it has none of its own.
    expect(text(/<footer[\s\S]*?<\/footer>/.exec(sheet)![0])).toContain('Acme Attics of Springfield (555) 010-0199 · office@acme.example · acme.example License HIC 77-0042');
    expect(sheet).toContain('src="/brand/koala-logo.png"');
  });

  it('says "Each number matches a spot on the drawing" only when every numbered line has its marker; else what holds', () => {
    const drawn = text(render(sold()));
    expect(drawn).toContain('Each number matches a spot on the drawing.');
    // A line of work whose words name no spot keeps its number, with no marker.
    const mezzanine = entry({ lines: [...entry().lines, line(6, 'Open Cell Foam', 500, 'Warehouse mezzanine over the loading dock 5,500SQFT')] });
    const s = sold({ entries: [mezzanine], soldTotal: 5010 });
    const model = printProposal(TODAY, s);
    const off = model.blocks[0]!.lines.find((l) => l.key === 'l6')!;
    expect([off.n, off.spot]).toEqual([5, null]);
    expect(model.markers.some((m) => m.n === 5)).toBe(false);
    const t = text(render(s));
    expect(t).not.toContain('Each number matches a spot on the drawing.');
    expect(t).toContain('Each number on the drawing matches a line below.');
  });

  it('keeps the app\'s controls off the paper: the Print button and the office\'s notes are screen only, outside the sheet', () => {
    const html = render(sold({ entries: [entry(), entry({ id: 70011, via: 'change_order', parentId: 70001, acceptedOn: null, inTotal: false, title: 'Change order: hatch' })] }));
    const sheet = /<article[^>]*data-testid="print-proposal"[\s\S]*<\/article>/.exec(html)![0];
    const before = html.slice(0, html.indexOf('<article'));
    expect(before).toContain('Print or save as PDF');
    expect(before).toMatch(/class="[^"]*print:hidden[^"]*"/);
    expect(text(before)).toContain('Proposal 70011 (Change order: hatch) is not printed. Not accepted yet: not in the sold price.');
    expect(sheet).not.toContain('Print or save as PDF');
    expect(sheet).not.toContain('<button');
    expect(sheet).not.toContain('70011');
  });

  it("never prints a line ServiceMinder marks internal, nor a total that counts one; the screen says why", () => {
    const labor = entry({
      id: 70006,
      via: 'change_order',
      parentId: 70001,
      title: 'Change order: bath fan vent',
      total: 890,
      lines: [line(0, 'Bath Fan Vent', 250, 'Bath fan vent run to the outside', { quantity: 2, unitPrice: 150 }), line(1, 'Installer Labor', 640, 'Crew of 2', { quantity: 16, unitPrice: 40, internal: true })],
    });
    const html = render(sold({ entries: [entry(), labor], soldTotal: 5400 }));
    expect(html).not.toMatch(/Installer|Labor|Crew of 2|\$640|\$890|5,400/);
    const sheet = /<article[^>]*data-testid="print-proposal"[\s\S]*<\/article>/.exec(html)![0];
    expect(text(sheet)).toContain('Bath Fan Vent');
    expect(/data-testid="print-total"[^>]*>([^<]*)</.exec(sheet)![1]).toBe('Not shown');
    expect(text(html.slice(0, html.indexOf('<article')))).toContain('Proposal 70006 has a line ServiceMinder marks internal, with an amount.');
  });

  it('a job with no proposal sold on it says so and links back to the job; an error says it could not load', () => {
    for (const s of [null, sold({ entries: [], soldTotal: null })]) {
      const html = render(s);
      expect(html).not.toContain('data-testid="print-proposal"');
      expect(text(html)).toContain('This job has no ServiceMinder proposal sold on it, so there is nothing to print.');
      expect(html).toContain(`href="/jobs/${JOB}"`);
    }
    expect(text(render(null, { error: 'permission denied' }))).toContain('Could not load the proposals permission denied');
  });
});

describe('who may open it', () => {
  it('the roles that see the job page\'s sold card, and no others: the page asks requireRole for the job page\'s own roles', async () => {
    await expect(ProposalPrintPage({ params: Promise.resolve({ id: JOB }) })).rejects.toThrow('requireRole stops here');
    const jobPage = readFileSync(join(process.cwd(), 'app/jobs/[id]/page.tsx'), 'utf8');
    const jobRoles = [...jobPage.match(/requireRole\(([^)]*)\)/)![1]!.matchAll(/'(\w+)'/g)].map((m) => m[1]);
    expect(auth.roles).toEqual(jobRoles);
    expect(auth.roles).toEqual(['owner', 'office']);
    expect(auth.roles).not.toContain('crew');
  });
});

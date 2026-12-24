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
import { jobMoney } from '@/lib/proposals/rebates';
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
const { bandIsCover, bandRestOnPaper, coverLegendRoom, legendHeightOnPaper, MIN_DRAWING_PX, PAGE_PX } = await import('./cover');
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
  money: jobMoney({ sold_total: over.soldTotal === undefined ? 4510 : over.soldTotal }, over.linesRefused ?? null),
  moneyError: null,
  payer: 'Energize Delaware',
  rebateLines: new Map(),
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

  it('heads each row by what it is (the tech sheet\'s titles), with "On the ticket as <part>" under a renamed one; never a row headed "Sales"', () => {
    const html = render(sold());
    const sheet = /<article[^>]*data-testid="print-proposal"[\s\S]*<\/article>/.exec(html)![0];
    const row = (key: string) => text(new RegExp(`<li[^>]*data-line="${key}"[\\s\\S]*?</li>`).exec(sheet)![0]).trim();
    // The badge's number, the number read aloud, the heading, the words, how much, the ticket's part, the price.
    expect(row('l2')).toBe('3 3. Rim joists Closed cell foam on the basement rim joists 130LNFT 130 linear ft On the ticket as Closed Cell 2" LP $600.00');
    expect(row('l3')).toBe('4 4. Crawl space Closed cell foam on the crawl space walls 210SQFT 210 sq ft On the ticket as Closed Cell 2" LP $1,200.00');
    expect(row('l5')).toBe('Bonus Rebate (Valid Until 12/31) On the ticket as Sales -$940.00');
    expect(row('l0')).not.toContain('On the ticket as');
    const headings = [...sheet.matchAll(/<li[^>]*data-line[^>]*>[\s\S]*?<span class="[^"]*font-extrabold[^"]*">([^<]*)<\/span>/g)].map((m) => m[1]);
    expect(headings).not.toContain('Sales');
    expect(headings.filter((h) => h === 'Closed Cell 2&quot; LP')).toEqual([]);
  });

  it('numbers its rows and its legend in Koala lime with dark numbers (the approved design), printed as on screen; never hi-vis', () => {
    const sheet = /<article[^>]*data-testid="print-proposal"[\s\S]*<\/article>/.exec(render(sold()))![0];
    const rowBadges = [...sheet.matchAll(/<li[^>]*data-n="\d+"[^>]*>\s*<span aria-hidden="true" class="([^"]*)"/g)].map((m) => m[1]!);
    expect(rowBadges.length).toBe(4);
    for (const c of rowBadges) expect(c.split(/\s+/)).toEqual(expect.arrayContaining(['bg-brand-lime', 'text-on-brand-lime', 'print-exact']));
    const legend = /<ul[^>]*aria-label="Where the work is"[\s\S]*?<\/ul>/.exec(sheet)![0];
    const chipBadges = [...legend.matchAll(/<span aria-hidden="true" class="([^"]*)"/g)].map((m) => m[1]!);
    expect(chipBadges.length).toBeGreaterThan(0);
    for (const c of chipBadges) expect(c.split(/\s+/)).toContain('bg-brand-lime');
    expect(sheet).not.toMatch(/(?<![\w-])bg-hivis(?![\w-])/);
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

/** The office's notes above the sheet ("Before you print"), each as its text; null with none. */
const notesOf = (html: string) => {
  const list = /<ul[^>]*data-testid="print-notes"[^>]*>([\s\S]*?)<\/ul>/.exec(html);
  return list ? [...list[1]!.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/g)].map((m) => text(m[1]!).trim()) : null;
};
const sheetOf = (html: string) => text(/<article[^>]*data-testid="print-proposal"[\s\S]*<\/article>/.exec(html)![0]);

describe('the office\'s notes before printing say what the paper leaves out, and only what holds', () => {
  it('which proposal another install was booked from is being read: the paper says the job\'s total is not known, and the notes say a proposal may be missing', () => {
    const s = sold({ soldTotal: null, reading: true, linksReading: true });
    const html = render(s);
    // One proposal prints, at its own total; the job's total is not known, and the paper says so.
    expect(sheetOf(html)).toContain('Total $4,510.00');
    expect(/data-testid="print-total"[^>]*>([^<]*)</.exec(html)?.[1]).toBe('Not known');
    expect(sheetOf(html)).toContain('Total for this job Not known');
    const notes = notesOf(html)!;
    expect(notes.join(' ')).toContain('Which proposal one install of this job was booked from is being read, so this paper may be missing a proposal.');
    expect(printProposal(TODAY, s).complete).toBe(false);
  });

  it('which proposal an install was booked from could not be read: the notes say so plainly (the sold card\'s words), and the paper may be missing a proposal', () => {
    const s = sold({ linksNotRead: true });
    const html = render(s);
    const notes = notesOf(html);
    expect(notes, 'a note before printing').not.toBeNull();
    expect(notes!.join(' ')).toContain('Koala could not read which proposal one install of this job was booked from: the automatic updates do not get through ServiceMinder’s appointment list right now.');
    expect(notes!.join(' ')).toContain('This paper may be missing a proposal: check the job page.');
    expect(printProposal(TODAY, s).complete).toBe(false);
    // The sold price the card keeps is the paper's.
    expect(sheetOf(html)).toContain('Total $4,510.00');
  });

  it('a proposal not in Koala yet: worded as the sold card words it (refused, being read, or waiting for updates to run)', () => {
    const refused = notesOf(render(sold({ unread: [{ id: 70009, via: 'root', refused: true }] })))!.join(' ');
    expect(refused).toContain('Proposal #70009 is not printed: ServiceMinder says this job was booked from it, but refused to send it. Koala asks again once a day.');
    expect(refused).not.toContain('next update');
    const refusedOff = notesOf(render(sold({ updating: false, unread: [{ id: 70009, via: 'office', refused: true }] })))!.join(' ');
    expect(refusedOff).toContain('Proposal #70009 is not printed: ServiceMinder has it, but refused to send it.');
    expect(refusedOff).not.toContain('Koala asks again');
    const reading = notesOf(render(sold({ unread: [{ id: 70009, via: 'root', refused: false }] })))!.join(' ');
    expect(reading).toContain('Proposal #70009 is not in Koala yet, so it is not printed. It comes with the next update from ServiceMinder.');
    const off = notesOf(render(sold({ updating: false, unread: [{ id: 70009, via: 'office', refused: false }] })))!.join(' ');
    expect(off).toContain('Proposal #70009 is not in Koala yet, so it is not printed. Koala reads it once automatic updates from ServiceMinder run.');
    expect(off).not.toContain('next update');
  });

  it('"the paper says so" only where it does: a sold price not known prints "Not known" on the sheet', () => {
    // A proposal's lines being read: its total and the sold price not known, on the paper too; the note
    // names the proposal and says what the paper says of it.
    const s = sold({ soldTotal: null, reading: true, entries: [entry({ total: null, lines: [], linesRead: false })] });
    const html = render(s);
    expect(notesOf(html)).toEqual([
      'Proposal 70001 (Attic, basement and crawl space): Its lines come with the next update from ServiceMinder. Until then the paper lists none of its lines and says its total is not known: wait for them before you hand it to the customer.',
    ]);
    expect(sheetOf(html)).toContain('The lines of this proposal are not in Koala yet.');
    expect(sheetOf(html)).toContain('Not known');
    // The sold price not known while every line printed is read: the paper says "Not known" for the job.
    const unknown = render(sold({ soldTotal: null, reading: true }));
    expect(notesOf(unknown)).toEqual(['The sold price is not known yet: the paper says so.']);
    expect(sheetOf(unknown)).toContain('Total for this job Not known');
    // Everything known: no notes at all.
    expect(notesOf(render(sold()))).toBeNull();
  });
});

describe('a proposal ServiceMinder changed whose lines are not read again: the paper never prints the lines Koala last read', () => {
  // The update read its new head (accepted, a new status, tax or service) but not its lines (over the
  // update's budget, refused, or waiting a day after a refusal): Koala keeps the old lines, unread.
  const changed = (over: Partial<SoldEntry> = {}) => sold({ entries: [entry({ linesRead: false, linesNote: null, total: null, ...over })], soldTotal: null, reading: true });

  it('no old line, number, marker or legend on the paper; it says its lines are not in Koala yet and its total "Not known"', () => {
    const html = render(changed());
    const sheet = /<article[^>]*data-testid="print-proposal"[\s\S]*<\/article>/.exec(html)![0];
    expect(sheet).not.toContain('<li');
    expect(sheet).not.toContain('data-testid="house-drawing"');
    expect(sheet).not.toContain('data-marker');
    const t = text(sheet);
    for (const old of ['Fiberglass', 'Install fiberglass blown-in', '$2,700.00', 'Home Air Sealing', 'Rim joists', 'Air Seal Rebate', '-$900.00', 'Bonus Rebate', '1,050 sq ft']) expect(t, old).not.toContain(old);
    expect(t).toContain('The lines of this proposal are not in Koala yet. Total Not known');
    expect(t).toContain('The work, as your proposal lists it.');
  });

  it('the screen names the proposal, says ServiceMinder changed it and why its lines are not here, and that the paper is not ready to hand over', () => {
    const reading = notesOf(render(changed()))!;
    expect(reading).toEqual([
      'Proposal 70001 (Attic, basement and crawl space): ServiceMinder changed it after Koala read its lines, so the lines Koala has may not be its lines any more. Its lines come with the next update from ServiceMinder. Until then the paper lists none of its lines and says its total is not known: wait for them before you hand it to the customer.',
    ]);
    const refused = notesOf(render(changed({ linesNote: 'refused' })))!.join(' ');
    expect(refused).toContain('ServiceMinder refused to send its lines. Koala asks again once a day.');
    expect(refused).toContain('wait for them before you hand it to the customer');
    const off = notesOf(render({ ...changed(), updating: false }))!.join(' ');
    expect(off).toContain('Its lines are read once automatic updates from ServiceMinder run.');
    expect(off).not.toContain('next update');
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

describe('a long unbroken word on the sheet wraps inside it on a 390 px phone (the sheet clips what runs past its edge)', () => {
  it('the customer\'s name and address, the franchise\'s contact line in the band and at the foot', () => {
    const address = '12345 Extraordinarilylongstreetnamewithoutanyspacesatall Boulevard, Apartment 1234, Sampleton';
    const email = 'proposalsandestimatesdepartment@samplecountyoffice.example.com';
    const html = render(sold({ entries: [entry({ address })] }), { branding: { ...BRAND, email } });
    const sheet = /<article[^>]*data-testid="print-proposal"[\s\S]*<\/article>/.exec(html)![0];
    // The paragraph that holds "For <name>" and the address.
    const forLine = /<p class="([^"]*)">For <strong/.exec(sheet)!;
    expect(forLine[1]!.split(/\s+/)).toContain('[overflow-wrap:anywhere]');
    expect(text(sheet)).toContain(address);
    // The band's company and contact line (one block beside the logo), and the footer.
    const contact = new RegExp(`<div class="([^"]*)"><p[^>]*>${BRAND.company}</p><p[^>]*>[^<]*${email}`).exec(sheet)!;
    expect(contact[1]!.split(/\s+/)).toEqual(expect.arrayContaining(['min-w-0', '[overflow-wrap:anywhere]']));
    const footer = /<footer class="([^"]*)"[^>]*data-testid="print-footer"/.exec(sheet)!;
    expect(footer[1]!.split(/\s+/)).toContain('[overflow-wrap:anywhere]');
    expect(text(/<footer[\s\S]*?<\/footer>/.exec(sheet)![0])).toContain(email);
  });
});

/** The printed proposal's own rules in app/globals.css (comments out): each selector with its declarations. */
const printCss = () => {
  const css = readFileSync(join(process.cwd(), 'app/globals.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .map((m) => ({ selector: m[1]!.trim().replace(/\s+/g, ' '), body: m[2]!.replace(/\s+/g, ' ').trim() }))
    .filter((r) => r.selector.includes('.proposal-print'));
};
/** The band (the sheet's header) as rendered: its opening tag. */
const bandTag = (html: string) => /<article[^>]*data-testid="print-proposal"[^>]*>\s*(<header[^>]*>)/.exec(html)![1]!;
/** A line of work whose words name no spot on the house: a line off the drawing, its own chip in the legend. */
const offDrawing = (lineNo: number, words: string) => line(lineNo, 'Sales', 300 + lineNo, words);
/** The seven lines the e2e adds to the sample on Letter paper (tests/e2e/run.mjs): five more spots and two long lines off the drawing. */
const E2E_MORE: Array<[string, number, string]> = [
  ['Attic-Hatch Master', 250, 'Install the zippered stair cover'],
  ['Sales', 140, 'Vent two bath fans to the back soffit through insulated duct'],
  ['Dense Pack', 2700, 'Dense pack cellulose in the exterior walls 900SQFT'],
  ['Fiberglass', 1180, 'Garage attic fiberglass to R-38 480SQFT'],
  ['Sales', 300, 'Kneewall batts 220SQFT'],
  ['Sales', 900, 'Supply and install a whole-house dehumidifier in the basement with a condensate pump to the sump'],
  ['Sales', 450, 'Install a smart thermostat with remote sensors in the upstairs bedrooms and the finished basement'],
];
/**
 * The round-4 reviewers' paper: twelve lines on nine spots (attic, air sealing, baffles, rim joists, crawl
 * space, stairs, bath fans, walls, garage, kneewalls) whose short chips share rows, and three long lines off
 * the drawing, one a product code with no spaces.
 */
const ROUND4: Array<[string, number, string]> = [
  ['Fiberglass', 2700, 'Install fiberglass blown-in to R-49 1050SQFT'],
  ['Insulation Removal and Disposal', 1600, 'Remove and dispose of the old attic insulation 1050SQFT'],
  ['Home Air Sealing', 1850, 'Seal the attic bypasses and top plates'],
  ['Sales', 60, 'Baffle attic space at the eaves'],
  ['Closed Cell 2" LP', 600, 'Closed cell foam on the basement rim joists 130LNFT'],
  ['Closed Cell 2" LP', 1200, 'Closed cell foam on the crawl space walls 210SQFT'],
  ...E2E_MORE.slice(0, 5),
  ['Fiberglass', 100, 'Attic top-up'],
  E2E_MORE[5]!,
  E2E_MORE[6]!,
  ['Sales', 99, 'ProductCodeXJ9000-ABCDEFGHIJKLMNOPQRSTUVWXYZ-0123456789-SUPERLONGUNBROKENWORD'],
];
/** The sample's band as ProposalPrint prints it (BRAND's details, the sample's customer and house). */
const SAMPLE_WORDS = { company: BRAND.company, contact: '(555) 010-0199 · office@acme.example · acme.example', customer: 'Drew Sample', address: '11 Madeup Blvd, Sampleton', number: 'ServiceMinder proposal 70001 · Accepted November 28, 2026' };
/** The reviewers' paper (round 3): the sample and five more spots, and a long line off the drawing. */
const MORE_SPOTS = [
  line(11, 'Attic-Hatch Master', 250, 'Install the zippered stair cover'),
  line(12, 'Sales', 140, 'Vent two bath fans to the back soffit through insulated duct'),
  line(13, 'Dense Pack', 2700, 'Dense pack cellulose in the exterior walls 900SQFT'),
  line(14, 'Fiberglass', 1180, 'Garage attic fiberglass to R-38 480SQFT'),
  line(15, 'Sales', 300, 'Kneewall batts 220SQFT'),
  offDrawing(16, 'Supply and install a whole-house dehumidifier in the basement with a condensate pump to the sump'),
];

describe('on paper: the band with the house is one Letter cover page; with no house it is a heading', () => {
  it('a job with a line on a spot of the house: the band is the cover (data-cover), the house on it', () => {
    const html = render(sold());
    expect(bandTag(html)).toContain('data-cover="true"');
    expect(html).toContain('data-testid="house-drawing"');
  });

  it('a job whose lines name no spot on the house: no drawing, and the band is a heading, not a cover page', () => {
    const lines = [
      line(0, 'Sales', 1200, 'Supply and install a whole-house dehumidifier'),
      line(1, 'Duct Sealing', 800, 'Seal the supply ducts'),
      line(2, 'Sales', 450, 'Install a smart thermostat'),
      line(3, 'Air Seal Rebate', -200, '20% Reduction'),
    ];
    const s = sold({ entries: [entry({ lines, total: 2250 })], soldTotal: 2250 });
    expect(printProposal(TODAY, s).markers).toEqual([]);
    const html = render(s);
    expect(bandTag(html)).not.toContain('data-cover');
    expect(html).not.toContain('data-testid="house-drawing"');
    expect(text(html)).toContain('What we’ll do in your home');
  });

  it('the stylesheet: a page break only after a cover; the cover no taller than the page inside its margins, the drawing giving up height (never under 2in), nothing cut between two pages', () => {
    const rules = printCss();
    const breaks = rules.filter((r) => /break-after: ?page/.test(r.body));
    // Only the cover forces the work onto the next page; a band with no house does not.
    expect(breaks.map((r) => r.selector)).toEqual(['.proposal-print > header[data-cover]']);
    expect(breaks[0]!.body).toMatch(/max-height: ?10in/);
    expect(breaks[0]!.body).toMatch(/display: ?flex/);
    // One column of items on paper (the drawing and its legend the band's own): a column flexbox inside another is cut wrongly between pages.
    expect(rules.find((r) => r.selector === '.proposal-print > header[data-cover] > .proposal-house')?.body).toMatch(/display: ?contents/);
    const drawing = rules.find((r) => r.selector === ".proposal-print > header[data-cover] .proposal-house > [data-testid='house-drawing']");
    expect(drawing?.body).toMatch(/min-height: ?2in/);
    expect(drawing?.body).toMatch(/flex: ?0 1 auto/);
    // The drawing and each legend chip are never cut between two pages; the legend as a whole may run on (a band that is a heading).
    const whole = rules.filter((r) => /break-inside: ?avoid/.test(r.body)).flatMap((r) => r.selector.split(',').map((x) => x.trim()));
    expect(whole).toEqual(expect.arrayContaining([".proposal-print .proposal-house > [data-testid='house-drawing']", '.proposal-print .proposal-house li', '.proposal-print .proposal-row']));
    expect(whole).not.toContain('.proposal-print .proposal-house');
    // A proposal's heading (its title, and "Proposal <number> · <date>" wrapping under it) is never cut, and stays with its first line.
    const heading = rules.find((r) => r.selector === '.proposal-print .proposal-block > div:first-child')?.body;
    expect(heading).toMatch(/break-inside: ?avoid/);
    expect(heading).toMatch(/break-after: ?avoid/);
  });

  it('a legend of four rows (round 3) is a cover: the drawing gives up the height it needs; one too long for a page beside a 2in drawing is not', () => {
    const four = sold({ entries: [entry({ lines: [...entry().lines, ...MORE_SPOTS] })] });
    const m4 = printProposal(TODAY, four);
    expect(m4.legend.length).toBeGreaterThanOrEqual(9);
    expect(bandIsCover(m4.markers, m4.legend, SAMPLE_WORDS)).toBe(true);
    expect(bandTag(render(four))).toContain('data-cover="true"');
    // Twenty-four more lines off the drawing, each its own chip: no cover, the drawing stays, its legend runs on.
    const many = sold({ entries: [entry({ lines: [...entry().lines, ...MORE_SPOTS, ...Array.from({ length: 24 }, (_, i) => offDrawing(20 + i, `Supply and install item number ${i + 1} of the extra equipment list for the mechanical room`))] })] });
    const mm = printProposal(TODAY, many);
    expect(bandIsCover(mm.markers, mm.legend, SAMPLE_WORDS)).toBe(false);
    const html = render(many);
    expect(bandTag(html)).not.toContain('data-cover');
    expect(html).toContain('data-testid="house-drawing"');
  });
});

describe('the band\'s height on paper (cover.ts): never less than Chromium lays it out at Letter width, and never a row more', () => {
  // Measured in Chromium (print media, 720 px wide: Letter inside its margins; the app's fonts and stylesheet):
  // each legend's height in CSS px, for these very lines: the owner's sample proposal of eleven lines
  // (lib/proposals/print.test.tsx), then the stair cover to the long line off the drawing (MORE_SPOTS less
  // the kneewall batts), then long lines off the drawing, one chip each; the e2e's seven more lines
  // (tests/e2e/run.mjs, "print proposal on Letter paper") with up to five long lines off the drawing; and
  // the round-4 reviewers' paper of twelve lines on nine spots and three long lines off the drawing.
  const SAMPLE: Array<[string, number, string | null]> = [
    ['Fiberglass', 2700, 'Install fiberglass blown-in to R-49 1050SQFT'],
    ['Insulation Removal and Disposal', 1600, 'Remove and dispose of the old attic insulation 1050SQFT'],
    ['Home Air Sealing', 1850, 'Seal the attic bypasses and top plates'],
    ['Sales', 60, 'Baffle attic space at the eaves'],
    ['Closed Cell 2" LP', 600, 'Closed cell foam on the basement rim joists 130LNFT'],
    ['Closed Cell 2" LP', 1200, 'Closed cell foam on the crawl space walls 210SQFT'],
    ['Air Seal Rebate', -900, '20% Reduction'],
    ['R-30 Rebate', -1100, null],
    ['Rim Joist Rebate', -200, null],
    ['Foundation Wall Rebate', -600, null],
    ['Sales', -700, 'Bonus Rebate (Valid Until 12/31)'],
  ];
  const sample = () => SAMPLE.map(([p, t, d], i) => line(i, p, t, d));
  const fiveMore = MORE_SPOTS.filter((l) => !/Kneewall/.test(l.description ?? ''));
  const offs = (k: number) => Array.from({ length: k }, (_, i) => offDrawing(30 + i, `Supply and install item number ${i + 1} of the extra equipment list for the mechanical room`));
  const legendOf = (lines: SoldLine[]) => printProposal(TODAY, sold({ entries: [entry({ lines })] })).legend;
  // The reviewers' paper: the main proposal, a change order taking its crawl space walls (line 5) off, and an office-added garage attic with kneewall batts.
  const reviewers = () => {
    const garage = entry({ id: 70010, via: 'office', parentId: 70010, title: 'Garage attic', lines: [line(0, 'Fiberglass', 1500, 'Garage attic 600SQFT'), line(1, 'Sales', 300, 'Kneewall batts 220SQFT')] });
    const kinds: ScopeKinds = new Map([
      [scopeKey(70001, 5), 'removed'],
      [scopeKey(70005, 0), 'taken_off'],
    ]);
    return printProposal(TODAY, sold({ entries: [entry({ lines: [...sample(), ...fiveMore] }), takeOff, garage] }), kinds).legend;
  };
  const e2eMore = () => E2E_MORE.map(([p, t, d], i) => line(60 + i, p, t, d));
  it.each([
    ['one row of five chips (the sample)', () => legendOf(sample()), 38],
    ['three rows: five more spots and a long line off the drawing', () => legendOf([...sample(), ...fiveMore]), 149],
    ['four rows: the reviewers\' paper of three proposals', reviewers, 195],
    ['eight rows: five more long lines off the drawing', () => legendOf([...sample(), ...fiveMore, ...offs(5)]), 379],
    ['twenty-seven rows', () => legendOf([...sample(), ...fiveMore, ...offs(24)]), 1253],
    ['four rows: the e2e\'s seven more lines', () => legendOf([...sample(), ...e2eMore()]), 214],
    ['five rows: and a long line off the drawing', () => legendOf([...sample(), ...e2eMore(), ...offs(1)]), 260],
    ['six rows: and two', () => legendOf([...sample(), ...e2eMore(), ...offs(2)]), 306],
    ['seven rows: and three', () => legendOf([...sample(), ...e2eMore(), ...offs(3)]), 352],
    ['nine rows: and five', () => legendOf([...sample(), ...e2eMore(), ...offs(5)]), 444],
    ['six rows: the round-4 reviewers\' paper (short chips that share a row, a long product code)', () => legendOf(ROUND4.map(([p, t, d], i) => line(i, p, t, d))), 325],
  ])('the legend: %s', (_name, legend, measured) => {
    const h = legendHeightOnPaper(legend());
    expect(h).toBeGreaterThanOrEqual(measured);
    // Never a row more: a row of chips is 38 px and the 8 px between rows.
    expect(h).toBeLessThan(measured + 46);
  });
  it('the rest of the band (its padding, logo row, title, customer, number and margins): each band measured, as long as its words are', () => {
    const longBrand = { company: 'Koala Insulation of the Greater Sample County Metropolitan Area', contact: '(555) 010-0142 · proposalsandestimatesdepartment@samplecountyoffice.example.com · example.com' };
    const shortBrand = { company: 'Koala Insulation of Sample County', contact: '(555) 010-0142 · office@example.com · example.com' };
    const longPerson = { customer: 'Maximiliana Alexandrovna Featherstonehaugh-Cholmondeley-Samplesworth', address: '12345 Extraordinarilylongstreetnamewithoutanyspacesatall Boulevard, Apartment 1234, Sampleton' };
    const shortPerson = { customer: 'Drew Sample', address: '11 Madeup Blvd, Sampleton' };
    const number = 'ServiceMinder proposal 70001 · Accepted November 28, 2026';
    for (const [words, measured] of [
      [{ ...shortBrand, ...shortPerson, number }, 313.5],
      [{ ...shortBrand, ...longPerson, number }, 364.5],
      [{ ...longBrand, ...shortPerson, number }, 398.5],
      [{ ...longBrand, ...longPerson, number }, 449.5],
      [{ company: null, contact: null, ...shortPerson, number }, 313.5],
      [{ company: 'Koala Insulation', contact: null, ...longPerson, number }, 364.5],
    ] as const) {
      const rest = bandRestOnPaper(words);
      expect(rest, JSON.stringify(words)).toBeGreaterThanOrEqual(measured);
      expect(rest, JSON.stringify(words)).toBeLessThan(measured + 25.5);
      // The cover's limit leaves the drawing its 2in on the page beside this band, and refuses no more than a chip's line of what would fit.
      const room = coverLegendRoom(words);
      expect(measured + room + MIN_DRAWING_PX).toBeLessThanOrEqual(PAGE_PX.height);
      expect(measured + room + MIN_DRAWING_PX).toBeGreaterThan(PAGE_PX.height - 23);
    }
    expect(legendHeightOnPaper([])).toBe(0);
  });
  it('a legend that fits a cover beside a 2in drawing is one: the reviewers\' three proposals, eight rows beside the sample\'s band, and the round-4 paper', () => {
    // Chromium, with data-cover set by hand on these papers: one page of 960 px each, the drawing over 2in (268 px for the eight rows, 322 px for the round-4 paper).
    expect(bandIsCover([1], reviewers(), SAMPLE_WORDS)).toBe(true);
    expect(bandIsCover([1], legendOf([...sample(), ...fiveMore, ...offs(5)]), SAMPLE_WORDS)).toBe(true);
    const round4 = sold({ entries: [entry({ lines: ROUND4.map(([p, t, d], i) => line(i, p, t, d)) })] });
    const html = render(round4, { branding: { ...BRAND, company: 'Koala Insulation', phone: null, email: null, website: null, license: null } });
    expect(bandTag(html)).toContain('data-cover="true"');
    // Nine rows beside the sample's band would leave the drawing under 2in (313.5 + 444 + 192 > 960 less the spare): a heading.
    expect(bandIsCover([1], legendOf([...sample(), ...e2eMore(), ...offs(5)]), SAMPLE_WORDS)).toBe(false);
  });
});

describe('on paper, a band that is a heading with the house: its legend starts the next page whole, never a row of it left under the drawing', () => {
  it('the stylesheet: the legend of a band that is not a cover breaks before it, on paper only', () => {
    const rules = printCss();
    const legend = rules.find((r) => r.selector === '.proposal-print > header:not([data-cover]) .proposal-house > ul');
    expect(legend?.body).toMatch(/break-before: ?page/);
    // On paper only: the block that holds it is @media print.
    const css = readFileSync(join(process.cwd(), 'app/globals.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const at = css.indexOf('.proposal-print > header:not([data-cover]) .proposal-house > ul');
    let depth = 0;
    let block = '';
    for (let i = at; i >= 0 && !block; i--) {
      if (css[i] === '}') depth += 1;
      else if (css[i] === '{' && depth-- === 0) block = css.slice(css.lastIndexOf('\n', i) + 1, i).trim();
    }
    expect(at).toBeGreaterThan(0);
    expect(block).toBe('@media print');
  });
});

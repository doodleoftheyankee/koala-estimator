// "Sold in ServiceMinder" on a booked job's page: every line of the owner's sample (Item,
// Description, Price, rebates as negatives), the 4,510.00 total, the customer's copy to open; the
// possible ones with "This is the one"; an option not chosen marked and left out; a change order not
// accepted yet said so. Made-up customers only.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { JobSold, SoldEntry } from '@/lib/proposals/data';

vi.mock('server-only', () => ({}));
vi.mock('../actions', () => ({ chooseProposal: async () => null, notThisJobProposal: async () => null }));
const { SoldCard } = await import('./SoldCard');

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

const entry = (over: Partial<SoldEntry> = {}): SoldEntry => ({
  id: 70001,
  contactId: '506',
  customer: 'Drew Sample',
  address: '11 Madeup Blvd, Testville',
  proposalDate: '2026-11-20',
  status: 'Accepted',
  acceptedOn: '2026-11-28',
  open: false,
  title: 'Attic and basement',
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
  lines: SAMPLE.map(([part, total, description], i) => ({ lineNo: i, part, description, notes: null, quantity: 1, unitPrice: total, total, internal: false, option: null, counted: true })),
  clientUrl: 'https://example.com/p/70001',
  role: 'sold',
  inTotal: true,
  shared: false,
  setBy: 'koala',
  ...over,
});

const sold = (over: Partial<JobSold> = {}): JobSold => ({ sold: [entry()], possible: [], others: [], notThisJob: [], elsewhere: {}, soldTotal: 4510, madeOfTwo: false, error: null, ...over });
const INSTALLS = [
  { id: '11111111-1111-4111-8111-1111111111c1', label: 'Wed, Dec 10 · Residential Retrofit' },
  { id: '11111111-1111-4111-8111-1111111111c2', label: 'Fri, Dec 12 · Residential Retrofit' },
];
const render = (s: JobSold, installs = s.madeOfTwo ? INSTALLS : []) =>
  renderToStaticMarkup(<SoldCard jobId="00000000-0000-4000-8000-0000000000a1" sold={s} today="2026-12-08" installs={installs} />);

describe('SoldCard', () => {
  it("shows every line of the owner's sample, rebates as negatives, and the 4,510.00 total", () => {
    const html = render(sold());
    expect(html).toContain('Sold in ServiceMinder');
    expect(html).toContain('Attic and basement');
    expect(html).toContain('Accepted Sat, Nov 28');
    for (const [part] of SAMPLE) expect(html).toContain(part.replace('"', '&quot;'));
    for (const p of ['$2,700.00', '$1,600.00', '$1,850.00', '$60.00', '$600.00', '$1,200.00', '-$900.00', '-$1,100.00', '-$200.00', '-$600.00', '-$700.00']) expect(html, p).toContain(p);
    expect(html).toMatch(/data-testid="proposal-total"[^>]*>\$4,510\.00</);
    expect(html).toContain('Residential Retrofit');
    expect(html).toContain('href="https://example.com/p/70001"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain('Not this job');
  });

  it('lets the office choose among the possible ones, never a guess', () => {
    const html = render(sold({ sold: [], soldTotal: null, possible: [entry({ id: 70010, title: 'Attic' }), entry({ id: 70011, title: 'Attic, cellulose' })] }));
    expect(html).toContain('2 accepted proposals could be this job');
    expect((html.match(/This is the one/g) ?? []).length).toBe(2);
  });

  it('marks an option the customer did not choose, and a change order not accepted yet', () => {
    const e = entry({ lines: [{ lineNo: 0, part: 'Fiberglass', description: 'Good', notes: null, quantity: 1, unitPrice: 2000, total: 2000, internal: false, option: 'Good', counted: false }], total: 0 });
    const co = entry({ id: 70004, role: 'change_order', inTotal: false, acceptedOn: null, status: 'Open', title: 'More batts' });
    const html = render(sold({ sold: [e, co], soldTotal: 0 }));
    expect(html).toContain('Not chosen: not in the total');
    expect(html).toContain('Option: Good');
    expect(html).toContain('Not accepted yet: not in the sold price');
    expect(html).toContain('Change order');
  });

  it('wraps every tag that says why, so it never runs off a 390 px phone nor loses its words', () => {
    const e = entry({ lines: [{ lineNo: 0, part: 'Fiberglass', description: 'Good', notes: null, quantity: 1, unitPrice: 2000, total: 2000, internal: false, option: 'Good: fiberglass blown in to R-49', counted: false }], total: 0 });
    const co = entry({ id: 70004, role: 'change_order', inTotal: false, acceptedOn: null, status: 'Waiting for the customer to sign', title: 'More batts' });
    const html = render(sold({ sold: [e, co], soldTotal: 0, others: [entry({ id: 70020, title: 'Basement' })], notThisJob: [70020], elsewhere: { 70020: { jobId: '00000000-0000-4000-8000-0000000000b2', day: '2026-12-14' } } }));
    // A tag is a span holding a span with its words: one that wraps has no "truncate" inside and "whitespace-normal" on itself.
    const tag = (words: string) => new RegExp(`<span[^>]*class="([^"]*)"[^>]*><span class="([^"]*)">${words}</span></span>`).exec(html);
    for (const words of ['Not accepted yet: not in the sold price', 'Not chosen: not in the total', 'Option: Good: fiberglass blown in to R-49', 'Change order', 'Waiting for the customer to sign', 'Not this job \\(your choice\\)', 'Sold on another job: Mon, Dec 14']) {
      const m = tag(words);
      expect(m, words).not.toBeNull();
      expect(m![1], words).toContain('whitespace-normal');
      expect(m![2], words).not.toContain('truncate');
    }
    // The row of tags may shrink below its widest tag.
    expect(html).toMatch(/<span class="(?=[^"]*\bmin-w-0\b)(?=[^"]*\bflex-wrap\b)[^"]*"><span[^>]*><span class="[^"]*">Change order<\/span>/);
  });

  it('says what to do when nothing is on the job yet', () => {
    expect(render(sold({ sold: [], soldTotal: null }))).toContain('Koala has no ServiceMinder proposal for this customer yet');
    const html = render(sold({ sold: [], soldTotal: null, others: [entry({ id: 70020, title: 'Basement', acceptedOn: null, status: 'Open' })], notThisJob: [70020] }));
    expect(html).toContain('This customer&#x27;s other proposals (1)');
    expect(html).toContain('Use for this job');
    expect(html).toContain('Not this job (your choice)');
  });

  it("says when one of the customer's proposals is sold on another job, and asks before moving it here", () => {
    const otherJob = '00000000-0000-4000-8000-0000000000b2';
    const html = render(
      sold({
        sold: [],
        soldTotal: null,
        others: [entry({ id: 70001, title: 'Attic' }), entry({ id: 70030, title: 'Basement', acceptedOn: null, status: 'Open' })],
        elsewhere: { 70001: { jobId: otherJob, day: '2026-12-14' } },
      }),
    );
    const attic = html.slice(html.indexOf('data-other="70001"'), html.indexOf('data-other="70030"'));
    expect(attic).toContain('Sold on another job: Mon, Dec 14');
    expect(attic).toContain(`href="/jobs/${otherJob}"`);
    expect(attic).toContain('Move to this job');
    expect(attic).toMatch(/<input type="checkbox" required=""[^>]* name="move" value="true"\/>/);
    expect(attic).toContain('Take it off that job');
    expect(attic).not.toContain('Use for this job');
    const basement = html.slice(html.indexOf('data-other="70030"'));
    expect(basement).toContain('Use for this job');
    expect(basement).not.toContain('name="move"');
  });

  it('on a job made of two installs, a proposal put on it says which install it is for (never a guess)', () => {
    const html = render(
      sold({
        madeOfTwo: true,
        possible: [entry({ id: 70052, title: 'Attic' })],
        others: [entry({ id: 70053, title: 'Attic: cellulose' })],
      }),
    );
    const other = html.slice(html.indexOf('data-other="70053"'));
    expect(other).toContain('Use for this job');
    expect(other).toContain('Which install is it for?');
    expect(other).toMatch(/<select[^>]*name="booking_id"[^>]*required=""/);
    for (const i of INSTALLS) expect(other).toContain(`<option value="${i.id}">${i.label}</option>`);
    // "This is the one" too; "Not this job" on a sale asks nothing (it is about the whole job).
    const possible = html.slice(html.indexOf('data-possible="70052"'), html.indexOf('data-other="70053"'));
    expect(possible).toContain('This is the one');
    expect(possible).toMatch(/<select[^>]*name="booking_id"[^>]*required=""/);
    const sale = html.slice(html.indexOf('data-proposal="70001"'), html.indexOf('data-other="70053"'));
    expect(sale).toContain('Not this job');
    expect(sale).not.toContain('name="booking_id"');
    // A job of one install asks nothing.
    expect(render(sold({ others: [entry({ id: 70053, title: 'Attic: cellulose' })] }), INSTALLS)).not.toContain('name="booking_id"');
    // A job made of two with one install still booked (the other cancelled): that one, nothing to ask.
    const one = render(sold({ madeOfTwo: true, others: [entry({ id: 70053, title: 'Attic: cellulose' })] }), INSTALLS.slice(0, 1));
    expect(one).toContain(`<input type="hidden" name="booking_id" value="${INSTALLS[0]!.id}"/>`);
    expect(one).not.toContain('Which install is it for?');
  });

  it('says when the lines are still being read', () => {
    const html = render(sold({ sold: [entry({ lines: [], linesRead: false, total: null })], soldTotal: null }));
    expect(html).toContain('The lines come with the next update.');
    expect(html).toContain('Being read');
  });

  it('says plainly when ServiceMinder refused the lines, or no longer has the proposal: never "the next update"', () => {
    const refused = render(sold({ sold: [entry({ lines: [], linesRead: false, linesNote: 'refused', total: null })], soldTotal: null }));
    expect(refused).toContain('ServiceMinder refused to send its lines. Koala asks again once a day.');
    expect(refused).not.toContain('The lines come with the next update.');
    const gone = render(
      sold({
        sold: [entry({ lines: [], linesRead: false, linesNote: 'gone', total: null })],
        possible: [entry({ id: 70012, title: 'Attic, older', lines: [], linesRead: false, linesNote: 'gone', total: null })],
        soldTotal: null,
      }),
    );
    expect(gone).toContain('ServiceMinder no longer has this proposal: its lines cannot be read.');
    expect(gone).toMatch(/data-testid="proposal-total"[^>]*>Not known</);
    expect(gone).toContain('total not known');
    expect(gone).not.toContain('Being read');
    expect(gone).not.toContain('being read');
  });

  it('says so when ServiceMinder no longer has a proposal whose lines were read (listed, not counted), and asks about one possible proposal in the singular', () => {
    const html = render(
      sold({
        sold: [entry({ gone: true, setBy: 'office', inTotal: false })],
        others: [entry({ id: 70013, title: 'Deleted one', gone: true, role: 'sold' })],
        soldTotal: null,
      }),
    );
    expect(html.slice(html.indexOf('data-proposal="70001"'))).toContain('No longer in ServiceMinder');
    expect(html.slice(html.indexOf('data-proposal="70001"'))).toContain('Not in the sold price');
    expect(html.slice(html.indexOf('data-other="70013"'))).toContain('No longer in ServiceMinder');
    // (The proposal's own lines and total are still shown, as ServiceMinder last sent them.)
    expect(html).toMatch(/data-testid="proposal-total"[^>]*>\$4,510\.00</);
    // One the customer declined: listed, not counted.
    const declined = render(sold({ sold: [entry({ status: 'Declined', acceptedOn: null, setBy: 'office', inTotal: false })], soldTotal: null }));
    expect(declined).toContain('Not accepted: not in the sold price');
    expect(declined).not.toContain('Not accepted yet');
    const one = render(sold({ sold: [], possible: [entry({ id: 70021, title: 'Attic, signed on paper' })], soldTotal: null }));
    expect(one).toContain('1 accepted proposal could be this job');
    expect(render(sold())).not.toContain('No longer in ServiceMinder');
  });

  it('a proposal that goes with sales on two jobs: listed, not counted, and the office puts it on one (asked first)', () => {
    const otherJob = '00000000-0000-4000-8000-0000000000b3';
    const shared = entry({ id: 70040, role: 'bundled', inTotal: false, shared: true, title: 'Garage ceiling', total: 500 });
    const html = render(sold({ sold: [entry(), shared], soldTotal: 4510, elsewhere: { 70040: { jobId: otherJob, day: '2026-12-21' } } }));
    const block = html.slice(html.indexOf('data-proposal="70040"'));
    expect(block).toContain('Goes with a sale on another job too: not in the sold price until you choose');
    expect(block).toContain('Also listed on the job of Mon, Dec 21.');
    expect(block).toContain(`href="/jobs/${otherJob}"`);
    expect(block).toContain('Sold on this job');
    expect(block).toMatch(/<input type="checkbox" required=""[^>]* name="move" value="true"\/>/);
    expect(block).not.toContain('Not accepted yet');
    // An accepted change order whose proposal is not accepted: said so, not "not accepted yet".
    const co = render(sold({ sold: [entry({ id: 70041, role: 'change_order', inTotal: false, title: 'More batts' })], soldTotal: null }));
    expect(co).toContain('What it goes with is not accepted: not in the sold price');
  });
});

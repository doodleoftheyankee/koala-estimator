// "Sold in ServiceMinder" on a booked job's page: every line of the owner's sample (Item,
// Description, Price, rebates as negatives), the 4,510.00 total, the customer's copy to open; where
// each proposal came from (ServiceMinder's record, the office's choice); a proposal being read; one
// counted on another job; the possible ones with "Use for this job" and "No proposal for this job";
// the office's Remove; an option not chosen marked and left out; a change order not accepted yet said
// so; a proposal whose lines ServiceMinder refused (never "Being read" beside "refused"; the job's
// price is the part Koala knows, said as such). Before ServiceMinder is connected (and after a
// disconnect, or with automatic updates off) nothing is "being read" and nothing is asked: a job Koala
// read nothing for shows one plain line, as before proposals were read; one read before shows what was
// read, said plainly. Made-up customers only.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { JobSold, SoldEntry } from '@/lib/proposals/data';
import { jobMoney } from '@/lib/proposals/rebates';

vi.mock('server-only', () => ({}));
vi.mock('../actions', () => ({ useProposal: async () => null, removeProposalChoice: async () => null }));
const { SoldCard, SoldFact } = await import('./SoldCard');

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
const render = (s: JobSold) => renderToStaticMarkup(<SoldCard jobId="00000000-0000-4000-8000-0000000000a1" sold={s} today="2026-12-08" />);
const CHOICE = '11111111-1111-4111-8111-1111111111c1';

describe('SoldCard', () => {
  it("shows every line of the owner's sample, rebates as negatives, the 4,510.00 total, and that ServiceMinder says the job was booked from it", () => {
    const html = render(sold());
    expect(html).toContain('Sold in ServiceMinder');
    expect(html).toContain('Attic and basement');
    expect(html).toContain('Accepted Sat, Nov 28');
    for (const [part] of SAMPLE) expect(html).toContain(part.replace('"', '&quot;'));
    for (const p of ['$2,700.00', '$1,600.00', '$1,850.00', '$60.00', '$600.00', '$1,200.00', '-$900.00', '-$1,100.00', '-$200.00', '-$600.00', '-$700.00']) expect(html, p).toContain(p);
    expect(html).toMatch(/data-testid="proposal-total"[^>]*>\$4,510\.00</);
    expect(html).toContain('Booked from this proposal in ServiceMinder');
    expect(html).toContain('href="https://example.com/p/70001"');
    expect(html).toContain('rel="noopener noreferrer"');
    // ServiceMinder's record is not the office's to remove, and nothing is asked.
    expect(html).not.toContain('name="choice_id"');
    expect(html).not.toContain('Use for this job');
  });

  it('offers Print proposal (the customer\'s copy in Koala\'s design) when a proposal is sold on the job, and not when none is', () => {
    const html = render(sold());
    const link = /<a[^>]*data-testid="print-proposal-link"[^>]*>[\s\S]*?<\/a>/.exec(html)?.[0] ?? '';
    expect(link).toContain('href="/jobs/00000000-0000-4000-8000-0000000000a1/proposal"');
    expect(link).toContain('Print proposal');
    // Nothing sold here: one counted on another job, or none at all.
    expect(render(sold({ entries: [entry({ inTotal: false, countedOn: { jobId: '00000000-0000-4000-8000-0000000000b2', day: '2026-12-20' } })], soldTotal: null }))).not.toContain('print-proposal-link');
    expect(render(sold({ entries: [], soldTotal: null, possible: [entry({ id: 70010 })] }))).not.toContain('print-proposal-link');
  });

  it("tells the office what the crew sees: the customer's prices and rebates, never Koala's costs or margins (the owner's decision, Dec 2026)", () => {
    const text = render(sold()).replace(/<[^>]+>/g, ' ').replace(/&#x27;|&#39;/g, "'").replace(/\s+/g, ' ');
    expect(text).toContain("The crew sees it on their phones at the customer's prices, rebates included, never Koala's costs or margins.");
    expect(text).not.toMatch(/without prices or rebates/);
  });

  it("says a proposal the office added, with Remove (its choice's id)", () => {
    const html = render(sold({ entries: [entry({ via: 'office', choiceId: CHOICE })] }));
    expect(html).toContain('Added by the office');
    expect(html).toMatch(/>Remove</);
    expect(html).toContain(`<input type="hidden" name="choice_id" value="${CHOICE}"/>`);
  });

  it('offers the possible ones (Use for this job) and No proposal for this job when ServiceMinder names none: never a guess', () => {
    const html = render(sold({ entries: [], soldTotal: null, possible: [entry({ id: 70010, title: 'Attic' }), entry({ id: 70011, title: 'Attic, cellulose' })] }));
    expect(html).toContain('ServiceMinder does not say which proposal this install was booked from. 2 accepted proposals of this customer could be it');
    expect((html.match(/Use for this job/g) ?? []).length).toBe(2);
    expect(html).toContain('<input type="hidden" name="proposal_id" value="70010"/>');
    expect(html).toContain('No proposal for this job');
    const one = render(sold({ entries: [], soldTotal: null, possible: [entry({ id: 70021, title: 'Attic, signed on paper' })] }));
    expect(one).toContain('1 accepted proposal of this customer could be it');
  });

  it('says the office said no proposal for this job, with Remove', () => {
    const html = render(sold({ entries: [], soldTotal: null, noProposal: CHOICE, also: [entry({ id: 70010, title: 'Attic' })] }));
    expect(html).toContain('The office said: no proposal for this job.');
    expect(html).toContain(`<input type="hidden" name="choice_id" value="${CHOICE}"/>`);
    expect(html).not.toContain('data-testid="sold-possible"');
    expect(html).toContain('Also accepted by this customer (1)');
  });

  it("offers the customer's other accepted proposals beside the job's, without asking", () => {
    const html = render(sold({ also: [entry({ id: 70012, title: 'Garage attic' })] }));
    expect(html).toContain('Also accepted by this customer (1)');
    expect(html.slice(html.indexOf('data-proposal-offered="70012"'))).toContain('Use for this job');
    expect(html).not.toContain('data-testid="sold-possible"');
  });

  it('says a proposal ServiceMinder named that Koala does not have yet is being read: never a guess, never a price', () => {
    const html = render(sold({ entries: [], unread: [{ id: 70009, via: 'root', refused: false }], soldTotal: null, reading: true }));
    expect(html).toContain('Proposal #70009 is being read. ServiceMinder says this job was booked from it.');
    expect(html).not.toContain('data-testid="sold-possible"');
    expect(html).not.toContain('Koala has no accepted');
    const refused = render(sold({ entries: [], unread: [{ id: 70009, via: 'root', refused: true }], soldTotal: null, reading: true }));
    expect(refused).toContain('ServiceMinder says this job was booked from proposal #70009, but refused to send it. Koala asks again once a day.');
  });

  it('says which proposal the install was booked from is being read while its link is not read: never that ServiceMinder names none, never asks', () => {
    // The update saved the proposals but its read of the appointment list did not get through.
    const html = render(sold({ entries: [], soldTotal: null, reading: true, linksReading: true }));
    expect(html).toContain('data-testid="proposal-link-being-read"');
    expect(html).toContain('Which proposal this install was booked from is being read. It shows here after the next update.');
    expect(html).not.toContain('ServiceMinder does not say');
    expect(html).not.toContain('Koala has no accepted');
    expect(html).not.toContain('Use for this job');
    expect(html).not.toContain('No proposal for this job');
    const fact = renderToStaticMarkup(<>{SoldFact({ sold: sold({ entries: [], soldTotal: null, reading: true, linksReading: true }), today: '2026-12-08' })}</>);
    expect(fact).toContain('Total being read');
    // Read: none named, and the office is asked as before.
    const asked = render(sold({ entries: [], soldTotal: null }));
    expect(asked).not.toContain('proposal-link-being-read');
    expect(asked).toContain('ServiceMinder does not say which proposal this install was booked from.');
  });

  it('when the read of where bookings came from does not work: says plainly it could not be read, never "being read", and asks the office (the tap works)', () => {
    // Updates run, but their read of ServiceMinder's appointment list does not get through (serviceminder_links_read).
    const offer = entry({ id: 70110, title: 'Attic', via: 'root', inScope: false, inTotal: false });
    const html = render(sold({ entries: [], soldTotal: null, linksNotRead: true, possible: [offer] }));
    expect(html).toContain('Koala could not read which proposal this install was booked from: the automatic updates do not get through ServiceMinder’s appointment list right now.');
    expect(html).not.toMatch(/being read/i);
    expect(html).not.toContain('ServiceMinder does not say');
    expect(html).toContain('Use for this job');
    expect(html).toContain('No proposal for this job');
    // No accepted proposal to offer: said the same way, and No proposal for this job is not offered without a question.
    const none = render(sold({ entries: [], soldTotal: null, linksNotRead: true }));
    expect(none).toContain('Koala could not read which proposal this install was booked from');
    expect(none).toContain('Koala has no accepted ServiceMinder proposal of this customer to offer.');
    // A job with a proposal of its own (another day of it read): says it beside its sale, asks nothing.
    const own = render(sold({ linksNotRead: true }));
    expect(own).toContain('data-testid="proposal-link-not-read"');
    expect(own).toContain('Koala could not read which proposal one install of this job was booked from');
    expect(own).not.toMatch(/being read/i);
    // No update reads ServiceMinder: nothing of it is said (the server says false then).
    expect(render(sold({ entries: [], soldTotal: null, updating: false }))).not.toContain('could not read');
  });

  it("while the customer's other install's link is being read: says so, asks nothing and offers nothing; its own sale stays", () => {
    // Read: this install was booked by hand (none named); the customer's new install's link is not read yet.
    const html = render(sold({ entries: [], soldTotal: null, customerLinksReading: true }));
    expect(html).toContain('data-testid="proposal-link-being-read-customer"');
    expect(html).toContain('Which proposal this customer’s other install was booked from is being read. The customer’s accepted proposals are offered here after the next update.');
    expect(html).not.toContain('data-testid="proposal-link-being-read"');
    expect(html).not.toContain('ServiceMinder does not say');
    expect(html).not.toContain('Koala has no accepted');
    expect(html).not.toContain('Use for this job');
    expect(html).not.toContain('No proposal for this job');
    // A job with its own sale keeps it, says nothing more; Also accepted waits (nothing offered meanwhile).
    const own = render(sold({ customerLinksReading: true }));
    expect(own).toContain('data-testid="proposal-total"');
    expect(own).not.toContain('proposal-link-being-read-customer');
    expect(own).not.toContain('Also accepted');
    // Its own link being read says that instead.
    const both = render(sold({ entries: [], soldTotal: null, reading: true, linksReading: true, customerLinksReading: true }));
    expect(both).toContain('data-testid="proposal-link-being-read"');
    expect(both).not.toContain('proposal-link-being-read-customer');
    // No update reads ServiceMinder: nothing is being read (the server says false then).
    const off = render(sold({ entries: [], soldTotal: null, updating: false }));
    expect(off).not.toMatch(/being read/i);
  });

  it('says where a proposal on two jobs is counted, with a link to that job', () => {
    const other = '00000000-0000-4000-8000-0000000000b2';
    const html = render(sold({ entries: [entry({ inTotal: false, countedOn: { jobId: other, day: '2026-12-14' } })], soldTotal: null }));
    expect(html).toContain('Counted on the job of Mon, Dec 14');
    expect(html).toContain(`href="/jobs/${other}"`);
    expect(html).not.toContain('Not accepted');
  });

  it("ServiceMinder's record over the office's tap: a choice it books for another job says where, is not counted, asks again, and the office can Remove it", () => {
    const other = '00000000-0000-4000-8000-0000000000b2';
    const tapped = entry({ via: 'office', choiceId: CHOICE, inScope: false, inTotal: false, overruledOn: { jobId: other, day: '2026-12-30' } });
    const html = render(sold({ entries: [tapped], soldTotal: null, possible: [entry({ id: 70102, title: 'Crawl space' })] }));
    expect(html).toContain('ServiceMinder booked it for the job of Wed, Dec 30');
    expect(html).toContain(`data-overruled-on="${other}"`);
    expect(html).toContain(`href="/jobs/${other}"`);
    expect(html).toContain(`<input type="hidden" name="choice_id" value="${CHOICE}"/>`);
    expect(html).toMatch(/>Remove</);
    // Not "not accepted": it is accepted, and counts on ServiceMinder's job.
    expect(html).not.toContain('Not accepted');
    // It holds nothing back: the job asks again, offering the customer's proposal on no job.
    expect(html).toContain('ServiceMinder says the proposal the office chose for this job was booked for another install of this customer. 1 accepted proposal of this customer could be it');
    expect(html).toContain('<input type="hidden" name="proposal_id" value="70102"/>');
  });

  it('an overruled choice whose install ServiceMinder cancelled stays out and says so, with Remove and no link to a job', () => {
    const tapped = entry({ via: 'office', choiceId: CHOICE, inScope: false, inTotal: false, overruledOn: { jobId: null, day: null } });
    const crawl = entry({ id: 70102, via: 'office', choiceId: '00000000-0000-4000-8000-0000000000c9', title: 'Crawl space', total: 1200 });
    const html = render(sold({ entries: [tapped, crawl], soldTotal: 1200 }));
    expect(html).toContain('ServiceMinder booked it for an install no longer booked');
    expect(html).toContain('data-overruled-on="none"');
    // No link to a job (this job's own Print proposal is not one).
    expect(html.replaceAll('href="/jobs/00000000-0000-4000-8000-0000000000a1/proposal"', '')).not.toContain('href="/jobs/');
    expect(html).toContain(`<input type="hidden" name="choice_id" value="${CHOICE}"/>`);
    expect(html).not.toContain('Not accepted');
    expect(html).toContain('1,200.00');
    // It never sends the office to use it here: the job it was sold for is where it goes.
    expect(html).not.toContain('then use it for this job');
    expect(html).toContain('while it is on no other job, Koala offers it on this customer&#x27;s jobs, to use for the job it was sold for');
  });

  it("an overruled choice alone, its install cancelled: the job asks with that proposal offered (Use for this job), never 'no accepted proposal to offer'", () => {
    // serviceminder_job_offers offers it (the overruled tap puts it on no job): 9f E.
    const tapped = entry({ id: 690201, via: 'office', choiceId: CHOICE, inScope: false, inTotal: false, overruledOn: { jobId: null, day: null } });
    const html = render(sold({ entries: [tapped], soldTotal: null, possible: [entry({ id: 690201 })] }));
    expect(html).toContain('ServiceMinder says the proposal the office chose for this job was booked for another install of this customer. 1 accepted proposal of this customer could be it');
    expect(html).toContain('<input type="hidden" name="proposal_id" value="690201"/>');
    expect(html).toContain('No proposal for this job');
    expect(html).not.toContain('Koala has no accepted ServiceMinder proposal');
    expect(html).not.toContain('sold-none-to-offer');
  });

  it('an overruled choice whose proposal is on another job now, with nothing else to offer: says each accepted proposal is on a job, never that the customer has none', () => {
    const tapped = entry({ id: 690201, via: 'office', choiceId: CHOICE, inScope: false, inTotal: false, overruledOn: { jobId: null, day: null } });
    const html = render(sold({ entries: [tapped], soldTotal: null }));
    expect(html).toContain('data-testid="sold-none-to-offer"');
    expect(html).toContain('Every accepted proposal ServiceMinder has for this customer is on a job already, so Koala has none to offer here.');
    expect(html).not.toContain('Koala has no accepted ServiceMinder proposal');
  });

  it("the office's choice of a proposal ServiceMinder also names on the job: ServiceMinder's, with the office's choice beside it to remove", () => {
    const html = render(sold({ entries: [entry({ via: 'root', choiceId: CHOICE })] }));
    expect(html).toContain('Booked from this proposal in ServiceMinder');
    expect(html).toContain('Also chosen by the office');
    expect(html).toContain(`<input type="hidden" name="choice_id" value="${CHOICE}"/>`);
    expect(html).toContain('Remove the office’s choice');
  });

  it("while the customer's other install could not be read either: the proposals offered may be that install's, said plainly", () => {
    const html = render(sold({ entries: [], soldTotal: null, linksNotRead: true, customerLinksNotRead: true, possible: [entry({ id: 70110, title: 'Attic' })] }));
    expect(html).toContain('data-testid="sold-possible-other-install"');
    expect(html).toContain('One of these may be that install’s. If ServiceMinder says so on a later update, its record wins');
    const plain = render(sold({ entries: [], soldTotal: null, linksNotRead: true, possible: [entry({ id: 70110, title: 'Attic' })] }));
    expect(plain).not.toContain('sold-possible-other-install');
  });

  it('marks an option the customer did not choose, and a change order not accepted yet', () => {
    const e = entry({ lines: [{ lineNo: 0, part: 'Fiberglass', description: 'Good', notes: null, quantity: 1, unitPrice: 2000, total: 2000, internal: false, option: 'Good', counted: false }], total: 0 });
    const co = entry({ id: 70004, via: 'change_order', parentId: 70001, inScope: false, inTotal: false, acceptedOn: null, status: 'Open', title: 'More batts' });
    const html = render(sold({ entries: [e, co], soldTotal: 0 }));
    expect(html).toContain('Not chosen: not in the total');
    expect(html).toContain('Option: Good');
    expect(html).toContain('Not accepted yet: not in the sold price');
    expect(html).toContain('Change order');
  });

  it('wraps every tag that says why, so it never runs off a 390 px phone nor loses its words', () => {
    const e = entry({ lines: [{ lineNo: 0, part: 'Fiberglass', description: 'Good', notes: null, quantity: 1, unitPrice: 2000, total: 2000, internal: false, option: 'Good: fiberglass blown in to R-49', counted: false }], total: 0 });
    const co = entry({ id: 70004, via: 'change_order', parentId: 70001, inScope: false, inTotal: false, acceptedOn: null, status: 'Waiting for the customer to sign', title: 'More batts' });
    const two = entry({ id: 70005, via: 'office', choiceId: CHOICE, inTotal: false, countedOn: { jobId: '00000000-0000-4000-8000-0000000000b2', day: '2026-12-14' }, title: 'Basement' });
    const three = entry({ id: 70006, via: 'office', choiceId: CHOICE, inScope: false, inTotal: false, overruledOn: { jobId: '00000000-0000-4000-8000-0000000000b3', day: '2026-12-30' }, title: 'Attic' });
    const four = entry({ id: 70007, via: 'root', choiceId: CHOICE, title: 'Crawl space' });
    const five = entry({ id: 70008, via: 'office', choiceId: CHOICE, inScope: false, inTotal: false, overruledOn: { jobId: null, day: null }, title: 'Garage' });
    const html = render(sold({ entries: [e, co, two, three, four, five], soldTotal: 0 }));
    // A tag is a span holding a span with its words: one that wraps has no "truncate" inside and "whitespace-normal" on itself.
    const tag = (words: string) => new RegExp(`<span[^>]*class="([^"]*)"[^>]*><span class="([^"]*)">${words}</span></span>`).exec(html);
    for (const words of [
      'Not accepted yet: not in the sold price',
      'Not chosen: not in the total',
      'Option: Good: fiberglass blown in to R-49',
      'Change order',
      'Waiting for the customer to sign',
      'Booked from this proposal in ServiceMinder',
      'Added by the office',
      'Counted on the job of Mon, Dec 14',
      'ServiceMinder booked it for the job of Wed, Dec 30',
      'ServiceMinder booked it for an install no longer booked',
      'Also chosen by the office',
    ]) {
      const m = tag(words);
      expect(m, words).not.toBeNull();
      expect(m![1], words).toContain('whitespace-normal');
      expect(m![2], words).not.toContain('truncate');
    }
    // The row of tags may shrink below its widest tag.
    expect(html).toMatch(/<span class="(?=[^"]*\bmin-w-0\b)(?=[^"]*\bflex-wrap\b)[^"]*"><span[^>]*><span class="[^"]*">Change order<\/span>/);
  });

  it('says what there is when nothing is on the job and nothing can be offered', () => {
    expect(render(sold({ entries: [], soldTotal: null }))).toContain('Koala has no accepted ServiceMinder proposal of this customer to offer');
    // A cancelled job (no booking still booked): no proposal, nothing to ask.
    const off = render(sold({ entries: [], soldTotal: null, live: false }));
    expect(off).toContain('This job holds no booking still booked in ServiceMinder (or it is cancelled), so no proposal is shown on it.');
    expect(off).not.toContain('Koala has no accepted');
  });

  it('says when the lines are still being read', () => {
    const html = render(sold({ entries: [entry({ lines: [], linesRead: false, total: null })], soldTotal: null }));
    expect(html).toContain('The lines come with the next update.');
    expect(html).toContain('Being read');
  });

  it('says plainly when ServiceMinder refused the lines, or no longer has the proposal: never "the next update"', () => {
    const refused = render(sold({ entries: [entry({ lines: [], linesRead: false, linesNote: 'refused', total: null })], soldTotal: null }));
    expect(refused).toContain('ServiceMinder refused to send its lines. Koala asks again once a day.');
    expect(refused).not.toContain('The lines come with the next update.');
    // Never "refused" and "Being read" at once: its total is not known.
    expect(refused).toMatch(/data-testid="proposal-total"[^>]*>Not known</);
    expect(refused).not.toContain('Being read');
    const gone = render(
      sold({
        entries: [entry({ lines: [], linesRead: false, linesNote: 'gone', total: null, gone: true, inScope: false, inTotal: false })],
        possible: [entry({ id: 70012, title: 'Attic, corrected' })],
        soldTotal: null,
      }),
    );
    expect(gone).toContain('ServiceMinder no longer has this proposal: its lines cannot be read.');
    expect(gone).toMatch(/data-testid="proposal-total"[^>]*>Not known</);
    expect(gone).toContain('No longer in ServiceMinder');
    expect(gone).toContain('Not in the sold price');
    expect(gone).not.toContain('Being read');
  });

  it('a proposal ServiceMinder deleted, or one the customer declined after booking: listed, never counted', () => {
    const html = render(sold({ entries: [entry({ gone: true, via: 'office', choiceId: CHOICE, inScope: false, inTotal: false })], soldTotal: null }));
    expect(html.slice(html.indexOf('data-proposal="70001"'))).toContain('No longer in ServiceMinder');
    expect(html.slice(html.indexOf('data-proposal="70001"'))).toContain('Not in the sold price');
    // (The proposal's own lines and total are still shown, as ServiceMinder last sent them.)
    expect(html).toMatch(/data-testid="proposal-total"[^>]*>\$4,510\.00</);
    const declined = render(sold({ entries: [entry({ status: 'Declined', acceptedOn: null, inScope: false, inTotal: false })], soldTotal: null }));
    expect(declined).toContain('Not accepted: not in the sold price');
    expect(declined).not.toContain('Not accepted yet');
    // An accepted change order whose proposal is not accepted: said so, not "not accepted yet".
    const co = render(sold({ entries: [entry({ id: 70041, via: 'change_order', parentId: 70001, inScope: false, inTotal: false, title: 'More batts' })], soldTotal: null }));
    expect(co).toContain('What it goes with is not accepted: not in the sold price');
    expect(render(sold())).not.toContain('No longer in ServiceMinder');
  });

  it('a root ServiceMinder deleted: the job asks again, as the Jobs list does, offering the corrected one; never its customer link', () => {
    // The view rows after a complete full read without the root: listed gone, the corrected one possible (asks).
    const html = render(
      sold({
        entries: [entry({ id: 81501, gone: true, inScope: false, inTotal: false, clientUrl: 'https://example.com/p/81501', total: 2700 })],
        possible: [entry({ id: 81502, title: 'Attic, corrected', total: 2900, clientUrl: 'https://example.com/p/81502' })],
        soldTotal: null,
      }),
    );
    expect(html).toContain('data-testid="sold-possible"');
    expect(html).toContain('ServiceMinder no longer has the proposal this install was booked from. 1 accepted proposal of this customer could be it');
    expect(html.slice(html.indexOf('data-proposal-offered="81502"'))).toContain('Use for this job');
    expect(html).toContain('No proposal for this job');
    expect(html.slice(html.indexOf('data-proposal="81501"'))).toContain('No longer in ServiceMinder');
    // The deleted proposal's link would open nothing: not offered.
    expect(html).not.toContain('https://example.com/p/81501');
    expect(html).not.toContain('data-testid="proposal-customer-link"');
  });

  it('a root ServiceMinder refuses to send: said, and the job asks the office (never "being read" for good)', () => {
    const html = render(sold({ entries: [], unread: [{ id: 81009, via: 'root', refused: true }], possible: [entry({ id: 81002, title: 'Attic and basement' })], soldTotal: null }));
    expect(html).toContain('ServiceMinder says this job was booked from proposal #81009, but refused to send it. Koala asks again once a day.');
    expect(html).toContain('data-testid="sold-possible"');
    expect(html).toContain('ServiceMinder will not send the proposal this install was booked from. 1 accepted proposal of this customer could be it');
    expect(html).toContain('No proposal for this job');
    // Nothing to offer: said so, not left blank.
    const bare = render(sold({ entries: [], unread: [{ id: 81009, via: 'root', refused: true }], soldTotal: null }));
    expect(bare).toContain('Koala has no accepted ServiceMinder proposal of this customer to offer');
    // The office used the customer's proposal: the job's sold price, nothing asked.
    const used = render(sold({ entries: [entry({ id: 81002, via: 'office', choiceId: CHOICE })], unread: [{ id: 81009, via: 'root', refused: true }] }));
    expect(used).toContain('refused to send it');
    expect(used).toMatch(/data-testid="proposal-total"[^>]*>\$4,510\.00</);
    expect(used).not.toContain('data-testid="sold-possible"');
    expect(used).not.toContain('Koala has no accepted');
  });

  it("About this job says what was sold in ServiceMinder: its price, its total being read, or the job it is counted on; never 'no quote' for a sold job", () => {
    const fact = (s: JobSold | null) => renderToStaticMarkup(<>{SoldFact({ sold: s, today: '2026-12-08' })}</>);
    expect(fact(sold())).toContain('$4,510.00');
    const other = '00000000-0000-4000-8000-0000000000b2';
    const elsewhere = fact(sold({ entries: [entry({ inTotal: false, countedOn: { jobId: other, day: '2026-12-13' } })], soldTotal: null, countedOn: { jobId: other, day: '2026-12-13' } }));
    expect(elsewhere).toContain('Sold in ServiceMinder');
    expect(elsewhere).toContain(`href="/jobs/${other}"`);
    expect(elsewhere).toContain('Counted on the job of Sun, Dec 13');
    expect(elsewhere).not.toContain('No quote');
    expect(fact(sold({ entries: [], unread: [{ id: 70009, via: 'root', refused: false }], soldTotal: null, reading: true }))).toContain('Total being read');
    expect(fact(sold({ entries: [], soldTotal: null }))).toBe('No quote on this job yet');
    expect(fact(null)).toBe('No quote on this job yet');
  });

  it("a job one of whose proposals' lines ServiceMinder refused: the part known, said as such, never 'being read' for good", () => {
    const refused = entry({ id: 70002, title: 'Crawl space', lines: [], linesRead: false, linesNote: 'refused', total: null });
    const two = sold({ entries: [entry({ total: 2700, title: 'Attic' }), refused], soldTotal: 2700, linesRefused: 70002 });
    const html = render(two);
    expect(html).toContain('Known so far: $2,700.00. ServiceMinder refused to send proposal #70002&#x27;s lines, so the sold price is not known yet.');
    expect(html).not.toContain('Sold price, all told');
    expect(html).not.toContain('Being read');
    const fact = (s: JobSold) => renderToStaticMarkup(<>{SoldFact({ sold: s, today: '2026-12-08' })}</>);
    const part = fact(two);
    expect(part).toContain('$2,700.00');
    expect(part).toContain('Part only: ServiceMinder refused to send proposal #70002&#x27;s lines');
    expect(part).not.toContain('Total being read');
    // Its only proposal: no price known, said so (never "being read", never "no quote").
    const none = fact(sold({ entries: [refused], soldTotal: null, linesRefused: 70002 }));
    expect(none).toContain('Sold in ServiceMinder');
    expect(none).toContain('Total not known: ServiceMinder refused to send proposal #70002&#x27;s lines');
    expect(none).not.toContain('being read');
    expect(none).not.toContain('No quote');
  });

  it('shows the sold price, all told, when more than one proposal counts', () => {
    const html = render(sold({ entries: [entry(), entry({ id: 70005, via: 'office', choiceId: CHOICE, total: 600, title: 'Rim joists' })], soldTotal: 5110 }));
    expect(html).toContain('Sold price, all told: $5,110.00');
  });
});

describe('SoldCard while no update reads ServiceMinder (before it is connected, after a disconnect, updates off)', () => {
  const idle = (over: Partial<JobSold> = {}) => sold({ entries: [], soldTotal: null, updating: false, ...over });

  it('a job Koala read nothing for (production at the release: CSV-imported, no key saved) shows one plain line: never "being read", never a question', () => {
    const html = render(idle());
    expect(html).toContain('data-testid="sold-not-read-yet"');
    expect(html).toContain('What this job was sold for in ServiceMinder shows here once automatic updates from ServiceMinder run.');
    expect(html).not.toContain('Sold in ServiceMinder');
    expect(html).not.toMatch(/being read/i);
    expect(html).not.toContain('Use for this job');
    expect(html).not.toContain('No proposal for this job');
    expect(html).not.toContain('does not say which proposal');
    expect(html).not.toContain('Koala has no accepted');
    expect((html.match(/<p[ >]/g) ?? []).length).toBe(1);
  });

  it('a job that holds no booking still booked shows nothing at all', () => {
    expect(render(idle({ live: false }))).toBe('');
  });

  it('what Koala read before stays as it was read, said plainly; a proposal it never read is not "being read"; nothing is offered', () => {
    const html = render(idle({ entries: [entry()], soldTotal: 4510, unread: [{ id: 70009, via: 'root', refused: false }] }));
    expect(html).toContain('Sold in ServiceMinder');
    expect(html).toMatch(/data-testid="proposal-total"[^>]*>\$4,510\.00</);
    expect(html).toContain('data-testid="sold-not-updated"');
    expect(html).toContain('This is what Koala last read from ServiceMinder. Automatic updates are not running, so it is not kept up to date.');
    expect(html).toContain('ServiceMinder says this job was booked from proposal #70009. Koala reads it once automatic updates from ServiceMinder run.');
    expect(html).not.toMatch(/being read|next update/i);
    expect(html).not.toContain('Use for this job');
  });

  it('a proposal whose lines Koala never read: not known; one ServiceMinder refused: no "asks again"', () => {
    const html = render(idle({ entries: [entry({ lines: [], linesRead: false, total: null })], notRead: 70001 }));
    expect(html).toContain('Its lines are read once automatic updates from ServiceMinder run.');
    expect(html).toMatch(/data-testid="proposal-total"[^>]*>Not known</);
    expect(html).not.toMatch(/being read|next update/i);
    const refused = render(idle({ unread: [{ id: 70009, via: 'root', refused: true }] }));
    expect(refused).toContain('ServiceMinder says this job was booked from proposal #70009, but refused to send it.');
    expect(refused).not.toContain('asks again');
    expect(refused).not.toContain('Use for this job');
  });

  it('the office can still remove its own choice', () => {
    const html = render(idle({ entries: [entry({ via: 'office', choiceId: CHOICE })], soldTotal: 4510 }));
    expect(html).toContain(`<input type="hidden" name="choice_id" value="${CHOICE}"/>`);
  });

  it('About this job: "No quote on this job yet" as before proposals were read; "Total not known" for a proposal named but never read', () => {
    const fact = (s: JobSold) => renderToStaticMarkup(<>{SoldFact({ sold: s, today: '2026-12-08' })}</>);
    expect(fact(idle())).toBe('No quote on this job yet');
    const notRead = fact(idle({ unread: [{ id: 70009, via: 'root', refused: false }], notRead: 70009 }));
    expect(notRead).toContain('Sold in ServiceMinder');
    expect(notRead).toContain('Total not known');
    expect(notRead).not.toMatch(/being read/i);
    expect(fact(idle({ entries: [entry()], soldTotal: 4510 }))).toContain('$4,510.00');
  });
});

// Rebate revenue (the owner's decision, 2026-12-23): Energize Delaware pays the business the rebates.
// The card keeps every line and the customer's total as they were, and adds what the business earns:
// Customer pays / Energize Delaware pays / Job revenue, with a quiet tag on each rebate line the
// program pays. Nothing is added when the program pays nothing.
describe('SoldCard: what the rebate program pays', () => {
  const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ');
  const summaryOf = (html: string) => text(/<dl[^>]*data-testid="sold-revenue"[\s\S]*?<\/dl>/.exec(html)?.[0] ?? '');
  /** The row of one line of a proposal. */
  const lineOf = (html: string, lineNo: number) => /<tr[^>]*data-line="l(\d+)"[\s\S]*?<\/tr>/g[Symbol.matchAll](html).find((m) => m[1] === String(lineNo))?.[0] ?? '';
  const sample = (over: Partial<JobSold> = {}) =>
    sold({
      money: { customerPays: 4510, programPays: 3500, salesTax: 0, revenue: 8010, partOnly: false },
      rebateLines: new Map([
        ['70001:6', 'program'],
        ['70001:7', 'program'],
        ['70001:8', 'program'],
        ['70001:9', 'program'],
        // The "Bonus Rebate" under Sales: the program pays it too (the owner's answer).
        ['70001:10', 'program'],
      ]),
      ...over,
    });

  it("the owner's sample: the customer pays $4,510.00, Energize Delaware pays $3,500.00, the job's revenue is $8,010.00; the lines and the customer's total are as they were", () => {
    const html = render(sample());
    expect(summaryOf(html)).toBe(' Customer pays $4,510.00 Energize Delaware pays $3,500.00 Job revenue $8,010.00 ');
    expect(text(html)).toContain('The customer pays the total after rebates. Energize Delaware pays you the rebates later, so they are part of what you earn on this job.');
    // Every line and the customer's total, unchanged.
    for (const p of ['$2,700.00', '-$900.00', '-$1,100.00', '-$200.00', '-$600.00', '-$700.00']) expect(html, p).toContain(p);
    expect(html).toMatch(/data-testid="proposal-total"[^>]*>\$4,510\.00</);
    expect(html.replace(/<dl[^>]*data-testid="sold-revenue"[\s\S]*?<\/dl>/, '')).not.toContain('$8,010.00');
  });

  it('marks each rebate line the program pays "Energize Delaware pays us", the "Bonus Rebate" under Sales too, and never a line of work', () => {
    const html = render(sample());
    for (const n of [6, 7, 8, 9, 10]) expect(lineOf(html, n), `line ${n}`).toContain('Energize Delaware pays us');
    expect(lineOf(html, 10)).toContain('Bonus Rebate');
    // The Sales line that is work (the baffles).
    expect(lineOf(html, 3)).toContain('Baffle');
    expect(lineOf(html, 3)).not.toContain('pays us');
    expect(lineOf(html, 0)).not.toContain('pays us');
    expect((html.match(/Energize Delaware pays us/g) ?? []).length).toBe(5);
  });

  it('with no rebate the program pays: no summary and no tag; the card is as it was', () => {
    const html = render(sold());
    expect(html).not.toContain('sold-revenue');
    expect(html).not.toContain('Job revenue');
    expect(html).not.toContain('pays us');
    expect(html).not.toContain('Customer pays');
  });

  it('a change order that takes a rebate back: its line says so, and the summary is the job\'s, all told', () => {
    const changeOrder = entry({
      id: 70002,
      via: 'change_order',
      parentId: 70001,
      title: 'Change order',
      total: -950,
      changeOrderFor: 70001,
      lines: [
        { lineNo: 0, part: 'Home Air Sealing', description: 'Customer removed the air sealing', notes: null, quantity: 1, unitPrice: -1850, total: -1850, internal: false, option: null, counted: true },
        { lineNo: 1, part: 'Air Seal Rebate', description: 'Rebate reversed', notes: null, quantity: 1, unitPrice: 900, total: 900, internal: false, option: null, counted: true },
      ],
    });
    const html = render(
      sample({
        entries: [entry(), changeOrder],
        soldTotal: 3560,
        money: { customerPays: 3560, programPays: 1900, salesTax: 0, revenue: 5460, partOnly: false },
        rebateLines: new Map([
          ['70001:6', 'program'],
          ['70002:1', 'reversal'],
        ]),
      }),
    );
    expect(html).toContain('Sold price, all told: $3,560.00');
    expect(summaryOf(html)).toBe(' Customer pays $3,560.00 Energize Delaware pays $1,900.00 Job revenue $5,460.00 ');
    const co = /<article[^>]*data-proposal="70002"[\s\S]*?<\/article>/.exec(html)?.[0] ?? '';
    expect(/<tr[^>]*data-line="l1"[\s\S]*?<\/tr>/.exec(co)?.[0]).toContain('Rebate taken back: Energize Delaware pays us less');
    expect(/<tr[^>]*data-line="l0"[\s\S]*?<\/tr>/.exec(co)?.[0]).not.toContain('Energize Delaware');
  });

  it('sales tax on its own line, said not to be revenue', () => {
    const html = render(sold({ soldTotal: 860, money: { customerPays: 860, programPays: 200, salesTax: 60, revenue: 1000, partOnly: false } }));
    expect(summaryOf(html)).toBe(' Customer pays $860.00 Energize Delaware pays $200.00 Sales tax collected (not revenue) $60.00 Job revenue $1,000.00 ');
  });

  it('sales tax given back (the job of a change order that takes taxed work off): its own line, so the summary adds up', () => {
    const html = render(sold({ soldTotal: -424, money: { customerPays: -424, programPays: -100, salesTax: -24, revenue: -500, partOnly: false } }));
    expect(summaryOf(html)).toBe(' Customer pays -$424.00 Rebate taken back: Energize Delaware pays less -$100.00 Sales tax given back (not revenue) -$24.00 Job revenue -$500.00 ');
  });

  it("part only (ServiceMinder refused a proposal's lines): what is known so far, and never a revenue number", () => {
    const html = render(sold({ soldTotal: 1200, linesRefused: 70002, money: { customerPays: 1200, programPays: 300, salesTax: 0, revenue: null, partOnly: true } }));
    expect(summaryOf(html)).toBe(' Customer pays, known so far $1,200.00 Energize Delaware pays, known so far $300.00 Job revenue Not known yet ');
    expect(html).not.toContain('$1,500.00');
  });

  it('a total being read: no summary at all', () => {
    expect(render(sold({ soldTotal: null, reading: true, money: { customerPays: null, programPays: null, salesTax: null, revenue: null, partOnly: false } }))).not.toContain('sold-revenue');
  });

  it("a job with a quote signed in Koala: its revenue is the signed price (the Costs card says it), so no second revenue is shown here; the lines keep their tags", () => {
    const html = renderToStaticMarkup(<SoldCard jobId="00000000-0000-4000-8000-0000000000a1" sold={sample()} today="2026-12-08" signedInKoala />);
    expect(html).not.toContain('sold-revenue');
    expect(html).not.toContain('Job revenue');
    expect(lineOf(html, 6)).toContain('Energize Delaware pays us');
    expect(html).toMatch(/data-testid="proposal-total"[^>]*>\$4,510\.00</);
  });

  it('a job with a quote signed in Koala says its tagged rebates are not in its revenue; nothing is said when it has no such line', () => {
    const html = text(renderToStaticMarkup(<SoldCard jobId="00000000-0000-4000-8000-0000000000a1" sold={sample()} today="2026-12-08" signedInKoala />));
    expect(html).toContain("This job’s revenue is the price signed in Koala, so the rebates marked “Energize Delaware pays us” below are not added to it.");
    const none = renderToStaticMarkup(<SoldCard jobId="00000000-0000-4000-8000-0000000000a1" sold={sold()} today="2026-12-08" signedInKoala />);
    expect(none).not.toContain('price signed in Koala');
    // And never on a job sold only in ServiceMinder.
    expect(render(sample())).not.toContain('price signed in Koala');
  });

  it("the job of a change order that takes back a rebate counted on the customer's other job: the program pays less, said in words", () => {
    const html = render(
      sold({
        soldTotal: -950,
        money: { customerPays: -950, programPays: -900, salesTax: 0, revenue: -1850, partOnly: false },
        rebateLines: new Map([['70001:6', 'reversal']]),
      }),
    );
    expect(summaryOf(html)).toBe(' Customer pays -$950.00 Rebate taken back: Energize Delaware pays less -$900.00 Job revenue -$1,850.00 ');
    expect(text(html)).toContain('A rebate counted on this customer’s other job is taken back here, so Energize Delaware pays you that much less.');
    expect(text(html)).not.toContain('pays you the rebates later');
  });

  it("a change order that may take back a rebate given on a proposal Koala has not the lines of: the revenue is said not to be known, and which proposal; no number", () => {
    const money = { customerPays: 4510, programPays: null, salesTax: 0, revenue: null, partOnly: false, waitsFor: 681151 };
    const html = render(sold({ money }));
    expect(html).not.toContain('sold-revenue');
    expect(html).toMatch(/data-testid="proposal-total"[^>]*>\$4,510\.00</);
    expect(text(html)).toContain(
      'A change order on this job may take back a rebate given on proposal #681151, and Koala does not have that proposal’s lines yet. What Energize Delaware pays for this job, and its revenue, are not known until it does.',
    );
    // The price signed in Koala is the revenue of a job that has one: nothing waits.
    const signed = renderToStaticMarkup(<SoldCard jobId="00000000-0000-4000-8000-0000000000a1" sold={sold({ money })} today="2026-12-08" signedInKoala />);
    expect(signed).not.toContain('revenue-waits');
    expect(render(sold({}))).not.toContain('revenue-waits');
  });

  it("when what the program pays could not be read: every line and the customer's total as they are, no revenue number, no tag, and the reason", () => {
    const html = render(
      sold({ money: { customerPays: 4510, programPays: null, salesTax: null, revenue: null, partOnly: false }, moneyError: 'Could not find the function public.serviceminder_job_revenue(p_jobs) in the schema cache' }),
    );
    expect(html).toMatch(/data-testid="proposal-total"[^>]*>\$4,510\.00</);
    expect(html).not.toContain('sold-revenue');
    expect(html).not.toContain('pays us');
    expect(html).not.toContain('Could not load the proposals');
    expect(text(html)).toContain('Koala could not read what Energize Delaware pays for this job, so its revenue is not shown here: Could not find the function public.serviceminder_job_revenue(p_jobs) in the schema cache');
    // A job with a quote signed in Koala shows no revenue here anyway: nothing to say.
    const signed = renderToStaticMarkup(
      <SoldCard jobId="00000000-0000-4000-8000-0000000000a1" sold={sold({ moneyError: 'does not exist', money: { customerPays: 4510, programPays: null, salesTax: null, revenue: null, partOnly: false } })} today="2026-12-08" signedInKoala />,
    );
    expect(signed).not.toContain('could not read');
  });

  it("uses the payer's name the owner typed", () => {
    const html = render(sample({ payer: 'The utility program' }));
    expect(summaryOf(html)).toContain('The utility program pays $3,500.00');
    expect(lineOf(html, 6)).toContain('The utility program pays us');
    expect(html).not.toContain('Energize Delaware');
  });
});

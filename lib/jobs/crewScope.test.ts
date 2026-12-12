// The scope sold in ServiceMinder on the crew's phone: each job's lines in order (the sold proposal,
// its bundled ones, its change orders), words without any price; the app that shows it gets it on
// the job, an app that does not gets it in the notes it shows; a job with none is left as it is.
import { describe, expect, it } from 'vitest';
import type { CrewJob } from './crew';
import { readScopeRows, readsSoldScope, scopeByJob, withSoldScope, type CrewScopeRow, type ScopeReadStart } from './crewScope';

const JOB = '00000000-0000-4000-8000-0000000000a1';
const OTHER = '00000000-0000-4000-8000-0000000000a2';
const row = (over: Partial<CrewScopeRow>): CrewScopeRow => ({ job_id: JOB, proposal_id: 70001, sort: 0, line_no: 0, part: 'Fiberglass', quantity: 1, description: null, ...over });

const job = (id: string, notes: CrewJob['notes'] = { estimator: null, office: null }): Omit<CrewJob, 'actuals' | 'verified'> => ({
  jobId: id,
  status: 'scheduled',
  scheduledStart: '2026-12-10',
  scheduledDays: 1,
  startedAt: null,
  completedAt: null,
  address: { street: '11 Madeup Blvd', city: 'Testville', zip: '19003', lat: null, lng: null },
  customer: { name: 'Drew Sample', phone: null },
  signedTier: null,
  areas: [],
  notes,
});

const ROWS: CrewScopeRow[] = [
  row({ proposal_id: 70002, sort: 2, line_no: 0, part: 'Closed Cell 2" LP', description: 'Extra rim joists 20LNFT' }),
  row({ line_no: 1, part: 'Insulation Removal and Disposal', description: 'Remove the old insulation 1050SQFT for 1600.00' }),
  row({ line_no: 0, part: 'Fiberglass', description: 'Install fiberglass blown-in to R-49 1050SQFT ($2,700)' }),
  row({ proposal_id: 70003, sort: 1, line_no: 0, part: 'Baffles', description: null }),
  row({ job_id: OTHER, part: 'Spray Foam Walls' }),
  row({ line_no: 9, part: '$2,700', description: '' }),
];

describe('scopeByJob', () => {
  it('puts each job\'s lines in order, words without any price, and drops a line with nothing left', () => {
    expect(scopeByJob(ROWS).get(JOB)).toEqual([
      { part: 'Fiberglass', quantity: 1, description: 'Install fiberglass blown-in to R-49 1050SQFT' },
      { part: 'Insulation Removal and Disposal', quantity: 1, description: 'Remove the old insulation 1050SQFT for' },
      { part: 'Baffles', quantity: 1, description: null },
      { part: 'Closed Cell 2" LP', quantity: 1, description: 'Extra rim joists 20LNFT' },
    ]);
  });
});

describe('withSoldScope', () => {
  it('puts the scope on the job for the app that shows it', () => {
    const [a, b, c] = withSoldScope([job(JOB), job(OTHER), job('00000000-0000-4000-8000-0000000000a3')], ROWS, { readsScope: true, readsPrices: false });
    expect(a!.soldScope).toHaveLength(4);
    expect(b!.soldScope).toEqual([{ part: 'Spray Foam Walls', quantity: 1, description: null }]);
    expect(c).not.toHaveProperty('soldScope');
  });

  it('gives an app that does not show it the scope in the notes it shows, after what is there', () => {
    const [a] = withSoldScope([job(JOB, { estimator: 'From the ServiceMinder booking: Residential Retrofit', office: 'Gate code at the office' })], ROWS, { readsScope: false });
    expect(a).not.toHaveProperty('soldScope');
    expect(a!.notes).toEqual({
      estimator:
        'From the ServiceMinder booking: Residential Retrofit\n\nScope sold in ServiceMinder:\n- Fiberglass: 1,050 sq ft. Install fiberglass blown-in to R-49 1050SQFT\n- Insulation Removal and Disposal: 1,050 sq ft. Remove the old insulation 1050SQFT for\n- Baffles\n- Closed Cell 2" LP: 20 linear ft. Extra rim joists 20LNFT',
      office: 'Gate code at the office',
    });
    expect(JSON.stringify(a)).not.toMatch(/\$|2700|1600\.00/);
  });

  // The owner's sample with an accepted change order taking the crawl space walls off: the view leaves
  // that line of work out and says what was taken off (taken_off), with no amount.
  const TAKEN = [
    row({ line_no: 5, part: 'Closed Cell 2" LP', description: 'Closed cell foam on the basement rim joists 130LNFT' }),
    row({ proposal_id: 70004, sort: 2, line_no: 0, part: 'Taken off: Closed Cell 2" LP', description: 'Take off: closed cell foam on the crawl space walls 210SQFT', taken_off: true }),
  ];

  it('marks what a change order took off for the app that shows the scope', () => {
    const [a] = withSoldScope([job(JOB)], TAKEN, { readsScope: true });
    expect(a!.soldScope).toEqual([
      { part: 'Closed Cell 2" LP', quantity: 1, description: 'Closed cell foam on the basement rim joists 130LNFT' },
      { part: 'Taken off: Closed Cell 2" LP', quantity: 1, description: 'Take off: closed cell foam on the crawl space walls 210SQFT', takenOff: true },
    ]);
  });

  it('says what was taken off in the notes of an app that does not show the scope, never a price', () => {
    const [a] = withSoldScope([job(JOB)], TAKEN, { readsScope: false });
    expect(a!.notes?.estimator).toBe(
      'Scope sold in ServiceMinder:\n- Closed Cell 2" LP: 130 linear ft. Closed cell foam on the basement rim joists 130LNFT\n- Taken off: Closed Cell 2" LP: 210 sq ft. Take off: closed cell foam on the crawl space walls 210SQFT',
    );
    expect(JSON.stringify(a)).not.toMatch(/\$|1200|\.00/);
  });

  // An accepted change order taking the air sealing's whole amount off with words Koala reads as neither
  // removed work nor money ("Covered by the utility program"): the view keeps the work and says the
  // change order's words beside it (changed), with no amount.
  const CHANGED = [
    row({ line_no: 3, part: 'Home Air Sealing', description: null }),
    row({ proposal_id: 70006, sort: 2, line_no: 0, part: 'Changed by a change order: Home Air Sealing', quantity: null, description: 'Covered by the utility program', changed: true }),
  ];

  it('marks a change order\'s words beside the work it leaves, for the app that shows the scope', () => {
    const [a] = withSoldScope([job(JOB)], CHANGED, { readsScope: true });
    expect(a!.soldScope).toEqual([
      { part: 'Home Air Sealing', quantity: 1, description: null },
      { part: 'Changed by a change order: Home Air Sealing', quantity: null, description: 'Covered by the utility program', changed: true },
    ]);
  });

  it('says them in the notes of an app that does not show the scope, the work still there', () => {
    const [a] = withSoldScope([job(JOB)], CHANGED, { readsScope: false });
    expect(a!.notes?.estimator).toBe('Scope sold in ServiceMinder:\n- Home Air Sealing\n- Changed by a change order: Home Air Sealing. Covered by the utility program');
    expect(JSON.stringify(a)).not.toMatch(/\$|1850|\.00/);
  });

  it('knows the app that shows it by its header', () => {
    expect(readsSoldScope(new Headers({ 'x-koala-crew-scope': 'serviceminder' }))).toBe(true);
    expect(readsSoldScope(new Headers({ 'x-koala-crew-app': 'bookings' }))).toBe(false);
  });
});

// The customer's prices (the owner's decision, Dec 2026): every counted line of each proposal on the
// card once, what it is (kind), its unit price and line total, and each proposal's head (service line,
// tax, total, where it counts). The view's first columns stay the work on the card for older apps.
describe('withSoldScope, with the customer\'s prices', () => {
  const priced = (over: Partial<CrewScopeRow>): CrewScopeRow =>
    row({
      kind: 'work', item: 'Fiberglass', words: null, unit_price: 2700, line_total: 2700, title: 'Proposal 70001', service_name: 'Residential Retrofit',
      service_price: 0, tax: 0, total: 4510, counted_here: true, counted_on_day: null, job_counted: 2, ...over,
    });
  const PRICED: CrewScopeRow[] = [
    priced({ line_no: 0, description: 'Install fiberglass blown-in to R-49 1050SQFT', words: 'Install fiberglass blown-in to R-49 1050SQFT' }),
    priced({ line_no: 1, part: null, kind: 'removed', item: 'Closed Cell 2" LP', words: 'Closed cell foam on the crawl space walls 210SQFT', unit_price: 1200, line_total: 1200 }),
    priced({ line_no: 2, part: null, kind: 'money', item: 'Sales', words: 'Bonus Rebate (Valid Until 12/31)', unit_price: -700, line_total: -700 }),
    priced({ line_no: 3, part: null, kind: 'other', item: null, words: null, unit_price: 300, line_total: 300, quantity: 1 }),
    priced({ proposal_id: 70002, sort: 2, line_no: 0, part: 'Taken off: Closed Cell 2" LP', description: 'Customer removed the crawl space walls 210SQFT', taken_off: true,
             kind: 'taken_off', item: 'Taken off: Closed Cell 2" LP', words: 'Customer removed the crawl space walls 210SQFT', unit_price: -1200, line_total: -1200,
             title: 'Proposal 70002', total: -1200 }),
  ];

  it('gives the app that shows prices every line at its price, what it is and its proposal, and each proposal\'s total', () => {
    const [a] = withSoldScope([job(JOB)], PRICED, { readsScope: true, readsPrices: true });
    expect(a!.soldScope).toEqual([
      { part: 'Fiberglass', quantity: 1, description: 'Install fiberglass blown-in to R-49 1050SQFT', kind: 'work', proposalId: 70001, unitPrice: 2700, lineTotal: 2700 },
      { part: 'Closed Cell 2" LP', quantity: 1, description: 'Closed cell foam on the crawl space walls 210SQFT', kind: 'removed', proposalId: 70001, unitPrice: 1200, lineTotal: 1200 },
      { part: 'Sales', quantity: 1, description: 'Bonus Rebate (Valid Until 12/31)', kind: 'money', proposalId: 70001, unitPrice: -700, lineTotal: -700 },
      { part: '', quantity: null, description: null, kind: 'other', proposalId: 70001, lineTotal: 300 },
      { part: 'Taken off: Closed Cell 2" LP', quantity: 1, description: 'Customer removed the crawl space walls 210SQFT', takenOff: true, kind: 'taken_off', proposalId: 70002, unitPrice: -1200, lineTotal: -1200 },
    ]);
    expect(a!.soldPrices).toEqual({
      proposals: [
        { proposalId: 70001, sort: 0, title: 'Proposal 70001', serviceName: 'Residential Retrofit', servicePrice: 0, tax: 0, total: 4510, countedHere: true, countedOnDay: null },
        { proposalId: 70002, sort: 2, title: 'Proposal 70002', serviceName: 'Residential Retrofit', servicePrice: 0, tax: 0, total: -1200, countedHere: true, countedOnDay: null },
      ],
      countedOnJob: 2,
    });
  });

  it('gives an app that does not show prices the work on its card only, as before: no money line, no amount', () => {
    const [a] = withSoldScope([job(JOB)], PRICED, { readsScope: true, readsPrices: false });
    expect(a!.soldScope).toEqual([
      { part: 'Fiberglass', quantity: 1, description: 'Install fiberglass blown-in to R-49 1050SQFT' },
      { part: 'Taken off: Closed Cell 2" LP', quantity: 1, description: 'Customer removed the crawl space walls 210SQFT', takenOff: true },
    ]);
    expect(a).not.toHaveProperty('soldPrices');
    const [b] = withSoldScope([job(JOB)], PRICED, { readsScope: false, readsPrices: false });
    expect(b!.notes?.estimator).toBe(
      'Scope sold in ServiceMinder:\n- Fiberglass: 1,050 sq ft. Install fiberglass blown-in to R-49 1050SQFT\n- Taken off: Closed Cell 2" LP: 210 sq ft. Customer removed the crawl space walls 210SQFT',
    );
    expect(JSON.stringify([a, b])).not.toMatch(/\$|2700|Bonus|-700/);
  });

  // A proposal priced on its service line alone (a bundled Blower Door Test, a sale with no lines): the
  // view gives it one row of its own (kind proposal: no line, its head only).
  const HEAD_ONLY = (over: Partial<CrewScopeRow> = {}): CrewScopeRow =>
    priced({
      proposal_id: 70072, sort: 1, line_no: null as unknown as number, part: null, quantity: null, description: null, kind: 'proposal' as CrewScopeRow['kind'],
      item: null, words: null, unit_price: null, line_total: null, title: 'Blower Door Test', service_name: 'Blower Door Test', service_price: 350, total: 350, ...over,
    });

  it('puts a proposal with no lines on the card by its head, never as a line', () => {
    const [a] = withSoldScope([job(JOB)], [PRICED[0]!, HEAD_ONLY()], { readsScope: true, readsPrices: true });
    expect(a!.soldScope?.map((l) => [l.proposalId, l.kind, l.part])).toEqual([[70001, 'work', 'Fiberglass']]);
    expect(a!.soldPrices?.proposals.map((p) => [p.proposalId, p.sort, p.serviceName, p.servicePrice, p.total])).toEqual([
      [70001, 0, 'Residential Retrofit', 0, 4510],
      [70072, 1, 'Blower Door Test', 350, 350],
    ]);
    // An app that does not show prices gets the work on the card only, as before.
    const [b] = withSoldScope([job(JOB)], [PRICED[0]!, HEAD_ONLY()], { readsScope: true, readsPrices: false });
    expect(b!.soldScope).toEqual([{ part: 'Fiberglass', quantity: 1, description: 'Install fiberglass blown-in to R-49 1050SQFT' }]);
  });

  it('puts a job whose only proposal has no lines on the phone that shows prices, and leaves it as before for the others', () => {
    const only = [HEAD_ONLY({ proposal_id: 70075, sort: 0, title: 'Proposal 70075', service_name: 'Attic Insulation', service_price: 2500, total: 2500, job_counted: 1 })];
    const [a] = withSoldScope([job(JOB)], only, { readsScope: true, readsPrices: true });
    expect(a!.soldScope).toEqual([]);
    expect(a!.soldPrices).toEqual({
      proposals: [{ proposalId: 70075, sort: 0, title: 'Proposal 70075', serviceName: 'Attic Insulation', servicePrice: 2500, tax: 0, total: 2500, countedHere: true, countedOnDay: null }],
      countedOnJob: 1,
    });
    const [b] = withSoldScope([job(JOB)], only, { readsScope: true, readsPrices: false });
    expect(b).not.toHaveProperty('soldScope');
    const [c] = withSoldScope([job(JOB)], only, { readsScope: false });
    expect(c!.notes).toEqual({ estimator: null, office: null });
  });

  it('sends an amount kept off the card as its amount only: never its quantity or unit price', () => {
    const [a] = withSoldScope(
      [job(JOB)],
      [priced({ line_no: 3, part: null, kind: 'other', item: null, words: null, quantity: 16, unit_price: 40, discount: 5, line_total: 640 })],
      { readsScope: true, readsPrices: true },
    );
    expect(a!.soldScope).toEqual([{ part: '', quantity: null, description: null, kind: 'other', proposalId: 70001, lineTotal: 640 }]);
    expect(a!.soldScope![0]).not.toHaveProperty('unitPrice');
    expect(a!.soldScope![0]).not.toHaveProperty('discount');
  });

  it('says a proposal\'s total is the office\'s only (lines kept for the office carry an amount): no total on the card', () => {
    const rows = [
      priced({ line_no: 0, total: null, total_office_only: true }),
      priced({ line_no: 2, part: null, kind: 'money', item: 'R-30 Rebate', unit_price: -1100, line_total: -1100, total: null, total_office_only: true }),
    ];
    const [a] = withSoldScope([job(JOB)], rows, { readsScope: true, readsPrices: true });
    expect(a!.soldPrices?.proposals).toEqual([
      { proposalId: 70001, sort: 0, title: 'Proposal 70001', serviceName: 'Residential Retrofit', servicePrice: 0, tax: 0, total: null, totalOfficeOnly: true, countedHere: true, countedOnDay: null },
    ]);
    // A proposal with nothing kept for the office says nothing of it.
    const [b] = withSoldScope([job(JOB)], [priced({ line_no: 0, total_office_only: false })], { readsScope: true, readsPrices: true });
    expect(b!.soldPrices?.proposals[0]).not.toHaveProperty('totalOfficeOnly');
  });

  it('gives a line\'s own discount with its price', () => {
    const [a] = withSoldScope(
      [job(JOB)],
      [priced({ line_no: 0, part: null, item: 'Bath Fan Vent', quantity: 2, unit_price: 150, discount: 50, line_total: 250 })],
      { readsScope: true, readsPrices: true },
    );
    expect(a!.soldScope).toEqual([{ part: 'Bath Fan Vent', quantity: 2, description: null, kind: 'work', proposalId: 70001, unitPrice: 150, discount: 50, lineTotal: 250 }]);
  });

  it('gives no count while the office reads the job\'s sold price as being read', () => {
    const [a] = withSoldScope([job(JOB)], PRICED.map((r) => ({ ...r, job_counted: null })), { readsScope: true, readsPrices: true });
    expect(a!.soldPrices?.countedOnJob).toBeNull();
  });

  it('reads the view as it was before the prices came (no kind): every line the work on the card', () => {
    const [a] = withSoldScope([job(JOB)], ROWS.slice(0, 3), { readsScope: true, readsPrices: true });
    expect(a!.soldScope?.map((l) => [l.part, l.kind, l.lineTotal])).toEqual([
      ['Fiberglass', 'work', null],
      ['Insulation Removal and Disposal', 'work', null],
      ['Closed Cell 2" LP', 'work', null],
    ]);
  });
});

describe('readScopeRows', () => {
  // Rows of the view in job order: job a with 3 lines, b with 4, c with 2, d with 3.
  const rows = [...'aaabbbbccddd'].map((j, i) => ({ job_id: j, line_no: i }));
  /** Supabase's API: rows from the start asked for, at most `cap` a read (no error when it cuts), counting when asked. */
  const api = (cap: number, opts: { counts?: boolean } = {}) => {
    const starts: ScopeReadStart[] = [];
    const read = async (start: ScopeReadStart, asked: number) => {
      starts.push(start);
      const left = rows.filter((r) => !start || ('from' in start ? r.job_id >= start.from : r.job_id > start.after));
      return { data: left.slice(0, Math.min(asked, cap)), error: null, count: opts.counts === false ? null : left.length };
    };
    return { read, starts };
  };

  it('reads once when everything comes in one read', async () => {
    const s = api(1000);
    expect(await readScopeRows(s.read)).toEqual(rows);
    expect(s.starts).toEqual([null]);
  });

  it('keeps the jobs a cut read has whole and reads again from the job it cut, however low the cap', async () => {
    const s = api(5);
    expect(await readScopeRows(s.read)).toEqual(rows);
    // a (3) whole and b cut at 2: again from b; b (4) whole and c cut at 1: again from c; c and d (5): all of it.
    expect(s.starts).toEqual([null, { from: 'b' }, { from: 'c' }]);
  });

  it('takes a read as full as was asked as cut when the server does not count', async () => {
    const s = api(1000, { counts: false });
    expect(await readScopeRows(s.read, 5)).toEqual(rows);
    expect(s.starts[1]).toEqual({ from: 'b' });
  });

  it('leaves out a job whose lines fill a whole read on their own, never part of it, and goes on after it', async () => {
    const few = [...'aabbbbcc'].map((j, i) => ({ job_id: j, line_no: i }));
    const starts: ScopeReadStart[] = [];
    const read = async (start: ScopeReadStart) => {
      starts.push(start);
      const left = few.filter((r) => !start || ('from' in start ? r.job_id >= start.from : r.job_id > start.after));
      return { data: left.slice(0, 3), error: null, count: left.length };
    };
    expect(await readScopeRows(read)).toEqual(few.filter((r) => r.job_id !== 'b'));
    expect(starts).toEqual([null, { from: 'b' }, { after: 'b' }]);
  });

  it('fails when a read fails, so a card never shows part of its lines', async () => {
    let n = 0;
    const read = async (start: ScopeReadStart) => (n++ ? { data: null, error: { message: 'boom' } } : { data: rows.slice(0, 5), error: null, count: start ? 0 : rows.length });
    await expect(readScopeRows(read)).rejects.toThrow('boom');
  });

  it('stops rather than reading the same rows again when the server does not move on', async () => {
    const read = async () => ({ data: rows.slice(0, 5), error: null, count: rows.length });
    await expect(readScopeRows(read)).rejects.toThrow('did not move on');
  });
});

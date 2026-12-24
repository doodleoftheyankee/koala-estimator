// The Jobs list's ServiceMinder sale for each booked job (serviceminder_job_summary): what it was sold
// for, whether it is being read, and whether the office has a proposal to choose; and a job's page
// (loadJobSold) before ServiceMinder is connected: nothing being read, nothing asked.
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const { loadJobSold, loadJobsSold, loadJobTakenOff, loadRebateParts } = await import('./data');

/** A job's money when its row carries only what the customer pays (nothing from the program, no tax). */
const money = (total: number | null, partOnly = false) =>
  total === null
    ? { customerPays: null, programPays: null, salesTax: null, revenue: null, partOnly: false }
    : { customerPays: total, programPays: 0, salesTax: 0, revenue: partOnly ? null : total, partOnly };

const A = '00000000-0000-4000-8000-0000000000a1';
const B = '00000000-0000-4000-8000-0000000000a2';
const C = '00000000-0000-4000-8000-0000000000a3';
const D = '00000000-0000-4000-8000-0000000000a4';

/**
 * The three database functions the revenue is read through, each with the argument that says what to
 * read (none for the owner's list) and the column it is matched on.
 */
const READS: Record<string, { arg: string; column: string } | null> = {
  serviceminder_job_revenue: { arg: 'p_jobs', column: 'job_id' },
  serviceminder_rebate_lines: { arg: 'p_proposals', column: 'proposal_id' },
  serviceminder_rebate_parts: null,
};

/** Just what the loaders ask of the database: select, then eq and in filters, one row, and the functions they call. */
function fakeDb(
  given: Record<string, Array<Record<string, unknown>>>,
  rpcs: Record<string, unknown> = {},
  /** Tables and functions whose read fails, with the database's message; `asked` records every table and function read. */
  failing: Record<string, string> = {},
  asked: string[] = [],
  /** Every function call with its arguments. */
  calls: Array<{ name: string; args: Record<string, unknown> }> = [],
) {
  // serviceminder_job_revenue gives one row for each job asked for, beside its summary (the same sold
  // price, what the rebate program pays, the tax, the revenue). A test that gives only the summary gets
  // the rows the function would give: nothing from the program and no tax unless the summary row says so.
  const tables: Record<string, Array<Record<string, unknown>>> = {
    ...given,
    serviceminder_job_revenue:
      given.serviceminder_job_revenue ??
      (given.serviceminder_job_summary ?? []).map((r) => ({
        job_id: r.job_id,
        sold_total: r.sold_total,
        program_rebates: r.program_rebates ?? (r.sold_total === null ? null : '0.00'),
        sales_tax: r.sales_tax ?? (r.sold_total === null ? null : '0.00'),
        // While the program's amount waits for another proposal's lines, both amounts are null.
        waits_for: r.waits_for ?? null,
        ...(r.waits_for ? { program_rebates: null, revenue: null } : { revenue: r.revenue ?? r.sold_total }),
      })),
  };
  return {
    from(table: string) {
      const filters: Array<(r: Record<string, unknown>) => boolean> = [];
      const rows = () => (tables[table] ?? []).filter((r) => filters.every((f) => f(r)));
      asked.push(table);
      const bad = failing[table];
      const q = {
        select: () => q,
        eq: (col: string, v: unknown) => (filters.push((r) => r[col] === v), q),
        in: (col: string, vs: unknown[]) => (filters.push((r) => vs.includes(r[col])), q),
        maybeSingle: async () => (bad ? { data: null, error: { message: bad } } : { data: rows()[0] ?? null, error: null }),
        then: (resolve: (v: { data: unknown[] | null; error: { message: string } | null }) => void) =>
          resolve(bad ? { data: null, error: { message: bad } } : { data: rows(), error: null }),
      };
      return q;
    },
    rpc: async (name: string, args: Record<string, unknown> = {}) => {
      calls.push({ name, args });
      if (!(name in READS)) return { data: rpcs[name] ?? null, error: null };
      // A revenue read: only the rows asked for, as the function gives them.
      asked.push(name);
      if (failing[name]) return { data: null, error: { message: failing[name] } };
      const read = READS[name];
      const wanted = read ? args[read.arg] : null;
      if (read && !Array.isArray(wanted)) return { data: null, error: { message: `${name} was called without ${read.arg}` } };
      return { data: (tables[name] ?? []).filter((r) => !read || (wanted as unknown[]).includes(r[read.column])), error: null };
    },
  };
}

/** What PostgREST says of a function the database does not have yet (the app live before its migration). */
const noFunction = (name: string) => `Could not find the function public.${name} in the schema cache`;

describe('loadJobsSold', () => {
  it("gives each job its sold price (what counts there), and asks the office only where ServiceMinder names no proposal and the customer has accepted ones", async () => {
    const db = fakeDb({
      serviceminder_job_summary: [
        { job_id: A, sold_total: 1200, reading: false, asks: false, no_proposal: null, title: 'Crawl space' },
        { job_id: B, sold_total: null, reading: false, asks: true, no_proposal: null, title: null },
        { job_id: C, sold_total: '4510.00', reading: false, asks: false, no_proposal: null, title: 'Attic, basement and crawl space' },
        { job_id: D, sold_total: null, reading: false, asks: false, no_proposal: '11111111-1111-4111-8111-1111111111c1', title: null },
      ],
    });
    const out = await loadJobsSold(db as never, [A, B, C, D]);
    const plain = { countedOn: null, refused: null, linesRefused: null, notRead: null, overruled: null, revenueUnread: false };
    expect(out.get(A)).toEqual({ total: 1200, money: money(1200), title: 'Crawl space', toChoose: false, reading: false, none: false, ...plain });
    expect(out.get(B)).toEqual({ total: null, money: money(null), title: null, toChoose: true, reading: false, none: false, ...plain });
    expect(out.get(C)).toEqual({ total: 4510, money: money(4510), title: 'Attic, basement and crawl space', toChoose: false, reading: false, none: false, ...plain });
    expect(out.get(D)).toEqual({ total: null, money: money(null), title: null, toChoose: false, reading: false, none: true, ...plain });
  });

  it("says a job's total is being read while a proposal on it is (never 'no quote yet' for a sold job)", async () => {
    const db = fakeDb({
      serviceminder_job_summary: [{ job_id: D, sold_total: null, reading: true, asks: false, no_proposal: null, title: 'Attic, basement and crawl space' }],
    });
    const out = await loadJobsSold(db as never, [D]);
    expect(out.get(D)).toEqual({ total: null, money: money(null), title: 'Attic, basement and crawl space', toChoose: false, reading: true, none: false, countedOn: null, refused: null, linesRefused: null, notRead: null, overruled: null, revenueUnread: false });
  });

  it("says where a job's proposal is counted when it counts on the customer's other job (sold, never 'no quote yet'), and names a root ServiceMinder refused", async () => {
    const db = fakeDb({
      serviceminder_job_summary: [
        { job_id: B, sold_total: null, reading: false, asks: false, no_proposal: null, title: 'Attic and crawl space', counted_on: A, counted_on_day: '2026-12-13', refused_proposal: null },
        { job_id: C, sold_total: '4510.00', reading: false, asks: false, no_proposal: null, title: 'Attic', counted_on: null, counted_on_day: null, refused_proposal: '81009' },
      ],
    });
    const out = await loadJobsSold(db as never, [B, C]);
    expect(out.get(B)).toEqual({ total: null, money: money(null), title: 'Attic and crawl space', toChoose: false, reading: false, none: false, countedOn: { jobId: A, day: '2026-12-13' }, refused: null, linesRefused: null, notRead: null, overruled: null, revenueUnread: false });
    expect(out.get(C)).toEqual({ total: 4510, money: money(4510), title: 'Attic', toChoose: false, reading: false, none: false, countedOn: null, refused: 81009, linesRefused: null, notRead: null, overruled: null, revenueUnread: false });
  });

  it("gives the part it knows of a job one of whose proposals' lines ServiceMinder refused, and names that proposal (never 'being read' for good)", async () => {
    const db = fakeDb({
      serviceminder_job_summary: [
        { job_id: A, sold_total: '2700.00', reading: false, asks: false, no_proposal: null, title: 'Attic', refused_proposal: null, lines_refused: '510002' },
        { job_id: B, sold_total: null, reading: false, asks: false, no_proposal: null, title: 'Crawl space', refused_proposal: null, lines_refused: 510003 },
      ],
    });
    const out = await loadJobsSold(db as never, [A, B]);
    expect(out.get(A)).toEqual({ total: 2700, money: money(2700, true), title: 'Attic', toChoose: false, reading: false, none: false, countedOn: null, refused: null, linesRefused: 510002, notRead: null, overruled: null, revenueUnread: false });
    expect(out.get(B)).toEqual({ total: null, money: money(null), title: 'Crawl space', toChoose: false, reading: false, none: false, countedOn: null, refused: null, linesRefused: 510003, notRead: null, overruled: null, revenueUnread: false });
  });

  it('names a proposal on a job that no update will read (ServiceMinder disconnected before Koala read it): its price not known, never being read', async () => {
    const db = fakeDb({
      serviceminder_job_summary: [{ job_id: A, sold_total: null, reading: false, asks: false, no_proposal: null, title: null, links_reading: false, not_read: '640108' }],
    });
    const out = await loadJobsSold(db as never, [A]);
    expect(out.get(A)).toEqual({ total: null, money: money(null), title: null, toChoose: false, reading: false, none: false, countedOn: null, refused: null, linesRefused: null, notRead: 640108, overruled: null, revenueUnread: false });
  });

  it("names an office choice ServiceMinder's own record puts on the customer's other job (its record wins: not counted here)", async () => {
    const db = fakeDb({
      serviceminder_job_summary: [
        {
          job_id: B,
          sold_total: null,
          reading: false,
          asks: false,
          no_proposal: null,
          title: null,
          overruled_proposal: '670101',
          overruled_on: A,
          overruled_on_day: '2026-12-30',
          customer_links_not_read: false,
        },
      ],
    });
    const out = await loadJobsSold(db as never, [B]);
    expect(out.get(B)).toEqual({
      total: null,
      money: money(null),
      revenueUnread: false,
      title: null,
      toChoose: false,
      reading: false,
      none: false,
      countedOn: null,
      refused: null,
      linesRefused: null,
      notRead: null,
      overruled: { proposal: 670101, jobId: A, day: '2026-12-30' },
    });
  });

  it('keeps an overruled choice flagged once ServiceMinder cancelled the install it was booked for (no job, no day)', async () => {
    const db = fakeDb({
      serviceminder_job_summary: [
        { job_id: B, sold_total: '1200.00', reading: false, asks: false, no_proposal: null, title: 'Crawl space', overruled_proposal: 670101, overruled_on: null, overruled_on_day: null },
      ],
    });
    const out = await loadJobsSold(db as never, [B]);
    expect(out.get(B)).toMatchObject({ total: 1200, overruled: { proposal: 670101, jobId: null, day: null } });
  });

  it("reads what the rebate program pays the business and the job's revenue beside the customer's total (the owner's sample: 4,510 + 3,500 = 8,010)", async () => {
    const db = fakeDb({
      serviceminder_job_summary: [
        { job_id: A, sold_total: '4510.00', program_rebates: '3500.00', sales_tax: '0.00', revenue: '8010.00', reading: false, asks: false, no_proposal: null, title: 'Attic' },
        // Tax is in what the customer pays, never in revenue.
        { job_id: B, sold_total: '860.00', program_rebates: '200.00', sales_tax: '60.00', revenue: '1000.00', reading: false, asks: false, no_proposal: null, title: 'Attic' },
        // Part only: the amounts Koala knows, and no revenue built on them.
        { job_id: C, sold_total: '1200.00', program_rebates: '300.00', sales_tax: '0.00', revenue: '1500.00', reading: false, asks: false, no_proposal: null, title: 'Attic', lines_refused: 510002 },
        // Being read: nothing.
        { job_id: D, sold_total: null, program_rebates: null, sales_tax: null, revenue: null, reading: true, asks: false, no_proposal: null, title: 'Attic' },
      ],
    });
    const out = await loadJobsSold(db as never, [A, B, C, D]);
    expect(out.get(A)).toMatchObject({ total: 4510, money: { customerPays: 4510, programPays: 3500, salesTax: 0, revenue: 8010, partOnly: false } });
    expect(out.get(B)?.money).toEqual({ customerPays: 860, programPays: 200, salesTax: 60, revenue: 1000, partOnly: false });
    expect(out.get(C)?.money).toEqual({ customerPays: 1200, programPays: 300, salesTax: 0, revenue: null, partOnly: true });
    expect(out.get(D)?.money).toEqual({ customerPays: null, programPays: null, salesTax: null, revenue: null, partOnly: false });
  });

  it('a job whose program amount waits for another proposal keeps its price, with no revenue, and says which proposal', async () => {
    const given = { serviceminder_job_summary: [{ job_id: A, sold_total: '-950.00', program_rebates: null, sales_tax: '0.00', revenue: null, waits_for: 681151, reading: false, asks: false, no_proposal: null, title: 'Attic' }] };
    const out = await loadJobsSold(fakeDb(given) as never, [A]);
    expect(out.get(A)).toMatchObject({ total: -950, revenueUnread: false, money: { customerPays: -950, programPays: null, revenue: null, waitsFor: 681151 } });
  });

  it("when what the rebate program pays cannot be read (the app live before its migration, a failed read), each job keeps its ServiceMinder price and says its revenue was not read", async () => {
    const given = { serviceminder_job_summary: [{ job_id: A, sold_total: '4510.00', reading: false, asks: false, no_proposal: null, title: 'Attic' }] };
    const out = await loadJobsSold(fakeDb(given, {}, { serviceminder_job_revenue: noFunction('serviceminder_job_revenue(p_jobs)') }) as never, [A]);
    expect(out.get(A)).toEqual({
      total: 4510,
      money: { customerPays: 4510, programPays: null, salesTax: null, revenue: null, partOnly: false },
      revenueUnread: true,
      title: 'Attic',
      toChoose: false,
      reading: false,
      none: false,
      countedOn: null,
      refused: null,
      linesRefused: null,
      notRead: null,
      overruled: null,
    });
    // Rows the server sends that cannot be used are the same: the price stays.
    const odd = await loadJobsSold(fakeDb({ ...given, serviceminder_job_revenue: [{ job_id: A, sold_total: 'x', program_rebates: 'y', sales_tax: 0, revenue: 0 }] }) as never, [A]);
    expect(odd.get(A)).toMatchObject({ total: 4510, revenueUnread: true, money: { customerPays: 4510, revenue: null } });
  });

  it('asks the database for the revenue of the jobs listed only, 200 at a time, never for every job', async () => {
    const ids = Array.from({ length: 450 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
    const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
    const db = fakeDb({ serviceminder_job_summary: ids.map((job_id) => ({ job_id, sold_total: '100.00', reading: false, asks: false, no_proposal: null, title: null })) }, {}, {}, [], calls);
    const out = await loadJobsSold(db as never, ids);
    expect(out.size).toBe(450);
    expect(out.get(ids[449] ?? '')?.money).toEqual(money(100));
    const asked = calls.filter((c) => c.name === 'serviceminder_job_revenue').map((c) => c.args.p_jobs as string[]);
    expect(asked.map((a) => a.length)).toEqual([200, 200, 50]);
    expect(asked.flat()).toEqual(ids);
  });

  it('a summary that cannot be read leaves the list as it is', async () => {
    const db = fakeDb({ serviceminder_job_summary: [{ job_id: A, sold_total: 'not a number', reading: false, asks: false }] });
    expect((await loadJobsSold(db as never, [A])).size).toBe(0);
  });
});

describe('loadJobSold', () => {
  const JOB = '00000000-0000-4000-8000-0000000000b1';

  it("before ServiceMinder is connected (no update reads it): nothing on the job, nothing being read or asked, and it says no update reads ServiceMinder", async () => {
    // Production at the release: the job came from the office's CSV import; Koala has read nothing.
    const db = fakeDb(
      { serviceminder_job_summary: [{ job_id: JOB, sold_total: null, reading: false, asks: false, no_proposal: null, title: null, links_reading: false, not_read: null }] },
      { serviceminder_updates_read: false },
    );
    const sold = await loadJobSold(db as never, JOB);
    expect(sold).toMatchObject({ entries: [], unread: [], possible: [], also: [], noProposal: null, soldTotal: null, reading: false, linksReading: false, customerLinksReading: false, notRead: null, live: true, updating: false, error: null });
  });

  it('while an update reads ServiceMinder, says so (being read is then true)', async () => {
    const db = fakeDb(
      { serviceminder_job_summary: [{ job_id: JOB, sold_total: null, reading: true, asks: false, no_proposal: null, title: null, links_reading: true, not_read: null }] },
      { serviceminder_updates_read: true },
    );
    expect(await loadJobSold(db as never, JOB)).toMatchObject({ reading: true, linksReading: true, updating: true, error: null });
  });

  it("reads whether the customer's other install's link is being read (the job then asks nothing; its own price stays)", async () => {
    const db = fakeDb(
      {
        serviceminder_job_summary: [
          { job_id: JOB, sold_total: 2700, reading: false, asks: false, no_proposal: null, title: null, links_reading: false, not_read: null, customer_links_reading: true },
        ],
      },
      { serviceminder_updates_read: true },
    );
    expect(await loadJobSold(db as never, JOB)).toMatchObject({ soldTotal: 2700, reading: false, linksReading: false, customerLinksReading: true, updating: true, error: null });
  });

  it("shows ServiceMinder's record over the office's tap: an overruled choice says where (Remove kept), one ServiceMinder also names keeps the office's choice beside it", async () => {
    const choice = '11111111-1111-4111-8111-1111111111d1';
    const other = '00000000-0000-4000-8000-0000000000b2';
    const proposal = (id: number) => ({ id, contact_id: 'PE-101', title: `Proposal ${id}`, accepted_on: '2026-11-30', status: 'Accepted', total: '4510.00', lines_read: true, lines: [] });
    const listed = (id: number, via: string, extra: Record<string, unknown>) => ({
      job_id: JOB,
      proposal_id: id,
      parent_id: id,
      via,
      choice_id: null,
      depth: 0,
      is_read: true,
      gone: false,
      refused: false,
      in_scope: true,
      in_total: true,
      counted_on: null,
      counted_on_day: null,
      overruled_on: null,
      overruled_on_day: null,
      ...extra,
    });
    const db = fakeDb(
      {
        serviceminder_job_listed: [
          listed(670101, 'office', { choice_id: choice, in_scope: false, in_total: false, overruled_on: other, overruled_on_day: '2026-12-30', overruled: true }),
          // Overruled, and the install ServiceMinder booked it for is no longer booked: no job to name.
          listed(670201, 'office', { choice_id: '11111111-1111-4111-8111-1111111111d3', in_scope: false, in_total: false, overruled: true }),
          listed(670301, 'root', { choice_id: '11111111-1111-4111-8111-1111111111d2', overruled: false }),
        ],
        serviceminder_job_offers: [{ job_id: JOB, proposal_id: 670102, kind: 'possible' }],
        serviceminder_job_summary: [
          {
            job_id: JOB,
            sold_total: '4510.00',
            reading: false,
            asks: true,
            no_proposal: null,
            title: 'Proposal 670301',
            overruled_proposal: 670101,
            overruled_on: other,
            overruled_on_day: '2026-12-30',
            links_not_read: false,
            customer_links_not_read: true,
          },
        ],
        serviceminder_proposals: [proposal(670101), proposal(670102), proposal(670201), proposal(670301)],
      },
      { serviceminder_updates_read: true },
    );
    const sold = await loadJobSold(db as never, JOB);
    expect(sold.error).toBeNull();
    expect(sold.customerLinksNotRead).toBe(true);
    const tapped = sold.entries.find((e) => e.id === 670101);
    expect(tapped).toMatchObject({ via: 'office', choiceId: choice, inScope: false, inTotal: false, overruledOn: { jobId: other, day: '2026-12-30' } });
    expect(sold.entries.find((e) => e.id === 670201)).toMatchObject({ via: 'office', inTotal: false, overruledOn: { jobId: null, day: null } });
    expect(sold.entries.find((e) => e.id === 670301)).toMatchObject({ via: 'root', choiceId: '11111111-1111-4111-8111-1111111111d2', overruledOn: null });
    expect(sold.possible.map((p) => p.id)).toEqual([670102]);
  });
});

describe('loadJobSold: what the rebate program pays', () => {
  const JOB = '00000000-0000-4000-8000-0000000000b7';
  const listed = (id: number, via: string, extra: Record<string, unknown> = {}) => ({
    job_id: JOB, proposal_id: id, parent_id: id, via, choice_id: null, depth: 0, is_read: true, gone: false, refused: false, in_scope: true, in_total: true,
    counted_on: null, counted_on_day: null, overruled_on: null, overruled_on_day: null, ...extra,
  });
  const proposal = (id: number, lines: Array<[string, number]>) => ({
    id, contact_id: 'PE-201', title: `Proposal ${id}`, accepted_on: '2026-11-30', status: 'Accepted', total: '0.00', lines_read: true,
    lines: lines.map(([part_name, line_total], line_no) => ({ line_no, part_name, line_total, counted: true })),
  });
  const tables = (settings: unknown) => ({
    serviceminder_job_listed: [listed(70001, 'root'), listed(70002, 'change_order', { parent_id: 70001, depth: 1 }), listed(70009, 'office', { in_total: false, counted_on: '00000000-0000-4000-8000-0000000000b8' })],
    serviceminder_job_summary: [{ job_id: JOB, sold_total: '3560.00', program_rebates: '1900.00', sales_tax: '0.00', revenue: '5460.00', reading: false, asks: false, no_proposal: null, title: 'Attic' }],
    serviceminder_proposals: [
      proposal(70001, [['Home Air Sealing', 1850], ['Air Seal Rebate', -900], ['Sales', -700]]),
      proposal(70002, [['Home Air Sealing', -1850], ['Air Seal Rebate', 900]]),
      proposal(70009, [['R-30 Rebate', -1100]]),
    ],
    serviceminder_rebate_lines: [
      { proposal_id: 70001, line_no: 1, reads_as: 'program', amount: '900.00' },
      { proposal_id: 70001, line_no: 2, reads_as: 'own', amount: '700.00' },
      { proposal_id: 70002, line_no: '1', reads_as: 'reversal', amount: '-900.00' },
      // Counted on another job: its rebate is in that job's money, so it is not tagged here.
      { proposal_id: 70009, line_no: 0, reads_as: 'program', amount: '1100.00' },
    ],
    app_settings: settings === undefined ? [] : [{ key: 'rebate_revenue', value: settings }],
  });

  it("gives the job's money, who pays the rebates, and which lines of the proposals counted here the program pays or takes back", async () => {
    const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
    const sold = await loadJobSold(fakeDb(tables({ payer: 'Energize Delaware', parts: {} }), { serviceminder_updates_read: true }, {}, [], calls) as never, JOB);
    // It asks for this job's revenue and for the lines of the proposals counted on it, nothing wider.
    expect(calls.filter((c) => c.name in READS)).toEqual([
      { name: 'serviceminder_job_revenue', args: { p_jobs: [JOB] } },
      { name: 'serviceminder_rebate_lines', args: { p_proposals: [70001, 70002] } },
    ]);
    expect(sold.error).toBeNull();
    expect(sold.soldTotal).toBe(3560);
    expect(sold.money).toEqual({ customerPays: 3560, programPays: 1900, salesTax: 0, revenue: 5460, partOnly: false });
    expect(sold.payer).toBe('Energize Delaware');
    expect([...sold.rebateLines]).toEqual([
      ['70001:1', 'program'],
      ['70002:1', 'reversal'],
    ]);
  });

  it("when the revenue cannot be read, the card still loads: every proposal, line and the customer's total, with no revenue number, no tag, and the reason", async () => {
    for (const table of ['serviceminder_job_revenue', 'serviceminder_rebate_lines']) {
      const sold = await loadJobSold(fakeDb(tables({ payer: 'Energize Delaware', parts: {} }), { serviceminder_updates_read: true }, { [table]: noFunction(table) }) as never, JOB);
      expect(sold.error).toBeNull();
      expect(sold.soldTotal).toBe(3560);
      expect(sold.entries.map((e) => e.id)).toEqual([70001, 70002, 70009]);
      expect(sold.money).toEqual({ customerPays: 3560, programPays: null, salesTax: null, revenue: null, partOnly: false });
      expect(sold.moneyError).toBe(noFunction(table));
      expect([...sold.rebateLines]).toEqual([]);
    }
    const odd = await loadJobSold(
      fakeDb({ ...tables({ payer: 'Energize Delaware', parts: {} }), serviceminder_job_revenue: [{ job_id: JOB, sold_total: 'x', program_rebates: null, sales_tax: null, revenue: null }] }, { serviceminder_updates_read: true }) as never,
      JOB,
    );
    expect(odd).toMatchObject({ error: null, soldTotal: 3560, moneyError: 'Unexpected revenue data from the server.', money: { customerPays: 3560, revenue: null } });
    // Read as it should be: no error.
    expect((await loadJobSold(fakeDb(tables({ payer: 'Energize Delaware', parts: {} }), { serviceminder_updates_read: true }) as never, JOB)).moneyError).toBeNull();
  });

  it("the customer's printed proposal asks for no revenue at all: it prints whether or not the revenue can be read", async () => {
    const asked: string[] = [];
    const failing = { serviceminder_job_revenue: 'does not exist', serviceminder_rebate_lines: 'does not exist', app_settings: 'does not exist' };
    const sold = await loadJobSold(fakeDb(tables({ payer: 'Energize Delaware', parts: {} }), { serviceminder_updates_read: true }, failing, asked) as never, JOB, { revenue: false });
    expect(sold.error).toBeNull();
    expect(sold.moneyError).toBeNull();
    expect(sold.soldTotal).toBe(3560);
    expect(sold.entries.map((e) => e.id)).toEqual([70001, 70002, 70009]);
    expect(sold.money).toEqual({ customerPays: null, programPays: null, salesTax: null, revenue: null, partOnly: false });
    expect([...sold.rebateLines]).toEqual([]);
    expect(asked).not.toContain('serviceminder_job_revenue');
    expect(asked).not.toContain('serviceminder_rebate_lines');
    expect(asked).not.toContain('app_settings');
  });

  it("uses the payer's name the owner typed, and \"the rebate program\" when the setting is missing", async () => {
    expect((await loadJobSold(fakeDb(tables({ payer: 'The utility program', parts: {} }), { serviceminder_updates_read: true }) as never, JOB)).payer).toBe('The utility program');
    expect((await loadJobSold(fakeDb(tables(undefined), { serviceminder_updates_read: true }) as never, JOB)).payer).toBe('the rebate program');
  });
});

describe('loadJobTakenOff', () => {
  it("reads what the crew's scope view says change orders took off on the job (removed lines, take-off lines), by proposal and line, and nothing else", async () => {
    const db = fakeDb({
      crew_serviceminder_scope_view: [
        { job_id: A, proposal_id: '70001', line_no: 5, kind: 'removed' },
        { job_id: A, proposal_id: 70005, line_no: '0', kind: 'taken_off' },
        { job_id: A, proposal_id: 70001, line_no: 4, kind: 'work' },
        { job_id: A, proposal_id: 70001, line_no: 7, kind: 'money' },
        { job_id: B, proposal_id: 70101, line_no: 1, kind: 'removed' },
      ],
    });
    const out = await loadJobTakenOff(db as never, A);
    expect(out.error).toBeNull();
    expect([...out.kinds]).toEqual([
      ['70001:5', 'removed'],
      ['70005:0', 'taken_off'],
    ]);
  });

  it('says a failed read (the page then prints nothing rather than guess what was taken off)', async () => {
    const db = { from: () => ({ select: () => ({ eq: () => ({ in: async () => ({ data: null, error: { message: 'permission denied' } }) }) }) }) };
    expect(await loadJobTakenOff(db as never, A)).toEqual({ kinds: new Map(), error: 'permission denied' });
  });
});

describe("loadRebateParts: the owner's list on Admin > Rebate programs", () => {
  it('reads each rebate or discount part with how many proposals it is on, the rule and the choice; Sales last; and who pays', async () => {
    const db = fakeDb({
      serviceminder_rebate_parts: [
        { part_key: 'sales', name: 'Sales', proposals: 4, default_paid_by: 'own', choice: null, paid_by: 'own' },
        { part_key: 'sales: rebate', name: 'Sales', proposals: 9, default_paid_by: 'program', choice: null, paid_by: 'program' },
        { part_key: 'veteran discount', name: 'Veteran Discount', proposals: '1', default_paid_by: 'own', choice: null, paid_by: 'own' },
        { part_key: 'air seal rebate', name: 'Air Seal Rebate', proposals: 3, default_paid_by: 'program', choice: null, paid_by: 'program' },
        { part_key: 'r-30 rebate', name: 'R-30 Rebate', proposals: 6, default_paid_by: 'program', choice: 'own', paid_by: 'own', adds_only: false },
        // A part a change order adds money under, with no line that takes money off (the fourth review).
        { part_key: 'rebate reversal', name: 'Rebate Reversal', proposals: 2, default_paid_by: 'program', choice: null, paid_by: 'program', adds_only: true },
      ],
      app_settings: [{ key: 'rebate_revenue', value: { payer: 'Energize Delaware', parts: { 'r-30 rebate': 'own' } } }],
    });
    expect(await loadRebateParts(db as never)).toEqual({
      payer: 'Energize Delaware',
      payerError: null,
      parts: [
        { key: 'air seal rebate', name: 'Air Seal Rebate', proposals: 3, addsOnly: false, defaultPaidBy: 'program', choice: null, paidBy: 'program' },
        { key: 'r-30 rebate', name: 'R-30 Rebate', proposals: 6, addsOnly: false, defaultPaidBy: 'program', choice: 'own', paidBy: 'own' },
        { key: 'rebate reversal', name: 'Rebate Reversal', proposals: 2, addsOnly: true, defaultPaidBy: 'program', choice: null, paidBy: 'program' },
        { key: 'veteran discount', name: 'Veteran Discount', proposals: 1, addsOnly: false, defaultPaidBy: 'own', choice: null, paidBy: 'own' },
        { key: 'sales: rebate', name: 'Sales', proposals: 9, addsOnly: false, defaultPaidBy: 'program', choice: null, paidBy: 'program' },
        { key: 'sales', name: 'Sales', proposals: 4, addsOnly: false, defaultPaidBy: 'own', choice: null, paidBy: 'own' },
      ],
      error: null,
    });
  });

  it('with nothing read yet: no line, the default payer; a failed read is said', async () => {
    expect(await loadRebateParts(fakeDb({}) as never)).toEqual({ payer: 'the rebate program', payerError: null, parts: [], error: null });
    const failing = fakeDb({}, {}, { serviceminder_rebate_parts: 'permission denied' });
    expect(await loadRebateParts(failing as never)).toEqual({ payer: 'the rebate program', payerError: null, parts: [], error: 'permission denied' });
  });

  it("when only the name of who pays could not be read, says so apart from the list: the page must not offer the fallback name to save over the owner's", async () => {
    const parts = [{ part_key: 'r-30 rebate', name: 'R-30 Rebate', proposals: 6, default_paid_by: 'program', choice: null, paid_by: 'program' }];
    const out = await loadRebateParts(fakeDb({ serviceminder_rebate_parts: parts }, {}, { app_settings: 'timeout' }) as never);
    // The list loaded: its own error is none. The name's failure is kept apart (the card says each in its own words).
    expect(out).toMatchObject({ payer: 'the rebate program', payerError: 'timeout', error: null });
    expect(out.parts.map((p) => p.key)).toEqual(['r-30 rebate']);
  });

  it('when the name and the list both could not be read, both reasons are kept', async () => {
    const failing = fakeDb({}, {}, { app_settings: 'timeout', serviceminder_rebate_parts: 'permission denied' });
    expect(await loadRebateParts(failing as never)).toEqual({ payer: 'the rebate program', payerError: 'timeout', parts: [], error: 'permission denied' });
  });
});

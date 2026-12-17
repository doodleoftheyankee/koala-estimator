// The Jobs list's ServiceMinder sale for each booked job (serviceminder_job_summary): what it was sold
// for, whether it is being read, and whether the office has a proposal to choose; and a job's page
// (loadJobSold) before ServiceMinder is connected: nothing being read, nothing asked.
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const { loadJobSold, loadJobsSold, loadJobTakenOff } = await import('./data');

const A = '00000000-0000-4000-8000-0000000000a1';
const B = '00000000-0000-4000-8000-0000000000a2';
const C = '00000000-0000-4000-8000-0000000000a3';
const D = '00000000-0000-4000-8000-0000000000a4';

/** Just what the loaders ask of the database: select, then eq and in filters, one row, and the functions they call. */
function fakeDb(tables: Record<string, Array<Record<string, unknown>>>, rpcs: Record<string, unknown> = {}) {
  return {
    from(table: string) {
      const filters: Array<(r: Record<string, unknown>) => boolean> = [];
      const rows = () => (tables[table] ?? []).filter((r) => filters.every((f) => f(r)));
      const q = {
        select: () => q,
        eq: (col: string, v: unknown) => (filters.push((r) => r[col] === v), q),
        in: (col: string, vs: unknown[]) => (filters.push((r) => vs.includes(r[col])), q),
        maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
        then: (resolve: (v: { data: unknown[]; error: null }) => void) => resolve({ data: rows(), error: null }),
      };
      return q;
    },
    rpc: async (name: string) => ({ data: rpcs[name] ?? null, error: null }),
  };
}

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
    const plain = { countedOn: null, refused: null, linesRefused: null, notRead: null, overruled: null };
    expect(out.get(A)).toEqual({ total: 1200, title: 'Crawl space', toChoose: false, reading: false, none: false, ...plain });
    expect(out.get(B)).toEqual({ total: null, title: null, toChoose: true, reading: false, none: false, ...plain });
    expect(out.get(C)).toEqual({ total: 4510, title: 'Attic, basement and crawl space', toChoose: false, reading: false, none: false, ...plain });
    expect(out.get(D)).toEqual({ total: null, title: null, toChoose: false, reading: false, none: true, ...plain });
  });

  it("says a job's total is being read while a proposal on it is (never 'no quote yet' for a sold job)", async () => {
    const db = fakeDb({
      serviceminder_job_summary: [{ job_id: D, sold_total: null, reading: true, asks: false, no_proposal: null, title: 'Attic, basement and crawl space' }],
    });
    const out = await loadJobsSold(db as never, [D]);
    expect(out.get(D)).toEqual({ total: null, title: 'Attic, basement and crawl space', toChoose: false, reading: true, none: false, countedOn: null, refused: null, linesRefused: null, notRead: null, overruled: null });
  });

  it("says where a job's proposal is counted when it counts on the customer's other job (sold, never 'no quote yet'), and names a root ServiceMinder refused", async () => {
    const db = fakeDb({
      serviceminder_job_summary: [
        { job_id: B, sold_total: null, reading: false, asks: false, no_proposal: null, title: 'Attic and crawl space', counted_on: A, counted_on_day: '2026-12-13', refused_proposal: null },
        { job_id: C, sold_total: '4510.00', reading: false, asks: false, no_proposal: null, title: 'Attic', counted_on: null, counted_on_day: null, refused_proposal: '81009' },
      ],
    });
    const out = await loadJobsSold(db as never, [B, C]);
    expect(out.get(B)).toEqual({ total: null, title: 'Attic and crawl space', toChoose: false, reading: false, none: false, countedOn: { jobId: A, day: '2026-12-13' }, refused: null, linesRefused: null, notRead: null, overruled: null });
    expect(out.get(C)).toEqual({ total: 4510, title: 'Attic', toChoose: false, reading: false, none: false, countedOn: null, refused: 81009, linesRefused: null, notRead: null, overruled: null });
  });

  it("gives the part it knows of a job one of whose proposals' lines ServiceMinder refused, and names that proposal (never 'being read' for good)", async () => {
    const db = fakeDb({
      serviceminder_job_summary: [
        { job_id: A, sold_total: '2700.00', reading: false, asks: false, no_proposal: null, title: 'Attic', refused_proposal: null, lines_refused: '510002' },
        { job_id: B, sold_total: null, reading: false, asks: false, no_proposal: null, title: 'Crawl space', refused_proposal: null, lines_refused: 510003 },
      ],
    });
    const out = await loadJobsSold(db as never, [A, B]);
    expect(out.get(A)).toEqual({ total: 2700, title: 'Attic', toChoose: false, reading: false, none: false, countedOn: null, refused: null, linesRefused: 510002, notRead: null, overruled: null });
    expect(out.get(B)).toEqual({ total: null, title: 'Crawl space', toChoose: false, reading: false, none: false, countedOn: null, refused: null, linesRefused: 510003, notRead: null, overruled: null });
  });

  it('names a proposal on a job that no update will read (ServiceMinder disconnected before Koala read it): its price not known, never being read', async () => {
    const db = fakeDb({
      serviceminder_job_summary: [{ job_id: A, sold_total: null, reading: false, asks: false, no_proposal: null, title: null, links_reading: false, not_read: '640108' }],
    });
    const out = await loadJobsSold(db as never, [A]);
    expect(out.get(A)).toEqual({ total: null, title: null, toChoose: false, reading: false, none: false, countedOn: null, refused: null, linesRefused: null, notRead: 640108, overruled: null });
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

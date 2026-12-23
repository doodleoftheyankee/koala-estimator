// The customer's printed ServiceMinder proposal never depends on what the business earns: the page
// asks the sold card's loader for the proposals without the revenue (the payer's name, what the rebate
// program pays, which lines it pays), so it prints the customer's own lines and total whether or not
// the revenue views can be read (rebate revenue, review round 1). Stand-in loaders; made-up names.
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('not found'); } }));
vi.mock('@/lib/server/auth', () => ({ requireRole: async () => ({ userId: '0b000000-0000-4000-8000-000000000001', role: 'office' }) }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ db: true }) }));
vi.mock('@/lib/quotes/settings', () => ({ loadQuoteSettings: async () => ({ branding: null }) }));
const JOB = '00000000-0000-4000-8000-0000000000c1';
vi.mock('../../data', () => ({
  loadJob: async () => ({ job: { id: JOB, bookings: [{ id: 'b1' }], customer: { name: 'Riley Madeup' }, address: '29 Invented Way, Testville' }, error: null }),
}));
const calls = vi.hoisted(() => ({ sold: [] as unknown[][], model: [] as unknown[] }));
vi.mock('@/lib/proposals/data', () => ({
  loadJobSold: async (...args: unknown[]) => {
    calls.sold.push(args);
    return { error: null, entries: [], soldTotal: 4510 };
  },
  loadJobTakenOff: async () => ({ kinds: new Map(), error: null }),
}));
vi.mock('@/lib/proposals/print', () => ({ printProposal: (...args: unknown[]) => (calls.model.push(args[1]), { printed: true }) }));
vi.mock('./ProposalPrint', () => ({ ProposalPrint: ({ model, error }: { model: unknown; error: string | null }) => <p>{model ? 'printed' : `error: ${error}`}</p> }));

const { default: ProposalPrintPage } = await import('./page');

describe("the customer's printed proposal", () => {
  beforeEach(() => {
    calls.sold = [];
    calls.model = [];
  });

  it('asks for the proposals without what the business earns, and prints them', async () => {
    const html = renderToStaticMarkup(await ProposalPrintPage({ params: Promise.resolve({ id: JOB }) }));
    expect(calls.sold).toEqual([[{ db: true }, JOB, { revenue: false }]]);
    expect(html).toContain('printed');
  });
});

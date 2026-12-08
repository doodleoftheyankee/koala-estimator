// A ServiceMinder proposal as Koala keeps it: the owner's sample comes to exactly 4,510.00 (the
// service line, every line in it, the rebates as negative lines); no cost is ever kept, at any depth;
// an option the customer did not choose is not in the total; dates and amounts ServiceMinder may
// write another way are read; head_hash changes with the proposal, never with its lines.
import { describe, expect, it } from 'vitest';
import { SAMPLE_PROPOSAL, smLine, smProposal } from './__fixtures__/proposals';
import { dayOf, normalizeLines, normalizeProposal, totalCents, withLines, withoutCost } from './normalize';

describe('withLines', () => {
  it("puts the lines ServiceMinder sent on the proposal Koala has, its head kept: the sample's 4,510.00", () => {
    const listed = normalizeProposal({ ...SAMPLE_PROPOSAL, ProposalLines: undefined, Tax: 12.5 })!;
    const head = { ...listed, lines: null, total: null, lines_stale: true };
    const n = withLines(head, SAMPLE_PROPOSAL.ProposalLines);
    expect(n.total).toBe(4522.5);
    expect(withLines({ ...head, tax: 0 }, SAMPLE_PROPOSAL.ProposalLines).total!.toFixed(2)).toBe('4510.00');
    expect(n.lines).toHaveLength(11);
    expect(n).toMatchObject({ head_hash: listed.head_hash, customer_name: 'Drew Sample', street: '11 Madeup Blvd', client_url: 'https://example.com/p/70001' });
    expect(n.lines_stale).toBeUndefined();
    expect(JSON.stringify(n)).not.toMatch(/cost/i);
  });
});

describe('normalizeProposal', () => {
  it("adds the owner's sample up to exactly 4,510.00", () => {
    const n = normalizeProposal(SAMPLE_PROPOSAL)!;
    expect(n.total).toBe(4510);
    expect(n.total!.toFixed(2)).toBe('4510.00');
    expect(n.service_price).toBe(0);
    expect(n.tax).toBe(0);
    expect(n.lines).toHaveLength(11);
    expect(n.lines!.map((l) => l.line_total)).toEqual([2700, 1600, 1850, 60, 600, 1200, -900, -1100, -200, -600, -700]);
    expect(n.lines!.every((l) => l.counted)).toBe(true);
  });

  it('reads the customer, the dates, the status and the links between proposals', () => {
    const n = normalizeProposal({ ...SAMPLE_PROPOSAL, ChangeOrderForProposalId: 0, BundleWithProposalId: 69000 })!;
    expect(n).toMatchObject({
      id: 70001,
      contact_id: '506',
      customer_name: 'Drew Sample',
      street: '11 Madeup Blvd',
      city: 'Testville',
      zip: '19001',
      proposal_date: '2026-11-20',
      accepted_on: '2026-11-28',
      status: 'Accepted',
      is_open: false,
      title: 'Attic and basement 70001',
      service_name: 'Residential Retrofit',
      change_order_for: null,
      bundle_with: 69000,
      client_url: 'https://example.com/p/70001',
    });
    // Never the customer's phone or email.
    expect(JSON.stringify(n)).not.toMatch(/555|@/);
  });

  it('keeps no cost: UnitCost, a part cost, any key that names a cost', () => {
    const n = normalizeProposal(
      smProposal({ id: 70002, contactId: 1, lines: [smLine(0, 'Fiberglass', 100, 'Attic', { Part: { Id: 1, Name: 'Fiberglass', StandardCost: 12.5, Costs: [1] }, MarginCost: 3 })] }),
    )!;
    expect(JSON.stringify(n)).not.toMatch(/cost/i);
    expect(n.lines![0]!.raw).toMatchObject({ UnitPrice: 100, ExtendedTotal: 100, Part: { Id: 1, Name: 'Fiberglass' } });
    expect(withoutCost({ a: [{ UnitCost: 1, b: { cost: 2, c: 3 } }] })).toEqual({ a: [{ b: { c: 3 } }] });
  });

  it('leaves an option the customer did not choose out of the total', () => {
    const lines = [
      smLine(0, 'Fiberglass', 2000, 'Good', { ProposalOption: { Id: 5, Name: 'Good', Selected: false } }),
      smLine(1, 'Cellulose', 2500, 'Better', { ProposalOption: { Id: 6, Name: 'Better', Selected: true } }),
      smLine(2, 'Air Seal Rebate', -300, null),
    ];
    const n = normalizeProposal(smProposal({ id: 70003, contactId: 1, accepted: '2026-11-28', lines }))!;
    expect(n.total).toBe(2200);
    expect(n.lines!.map((l) => [l.option_name, l.option_selected, l.counted])).toEqual([
      ['Good', false, false],
      ['Better', true, true],
      [null, null, true],
    ]);
  });

  it('adds the service line, the tax, and a line with no ExtendedTotal as quantity times price less the discount', () => {
    const lines = [smLine(0, 'Batts', 0, 'Garage', { ExtendedTotal: null, Quantity: 3, UnitPrice: '1,000.50', Discount: 0.5 })];
    const n = normalizeProposal(smProposal({ id: 70004, contactId: 1, lines, extra: { BasePrice: 150, UnitPrice: 10, Quantity: 2, Tax: 12.34 } }))!;
    expect(n.service_price).toBe(170);
    expect(n.lines![0]!.line_total).toBe(3001);
    expect(n.total).toBe(170 + 3001 + 12.34);
    expect(totalCents(17000, 1234, n.lines!)).toBe(318334);
  });

  it('says the total is not known when a line in it has no amount, and when the lines were not sent', () => {
    const lines = [smLine(0, 'Mystery', 0, null, { ExtendedTotal: null, Quantity: null, UnitPrice: null })];
    expect(normalizeProposal(smProposal({ id: 70005, contactId: 1, lines }))!.total).toBeNull();
    const noLines: Record<string, unknown> = { ...SAMPLE_PROPOSAL };
    delete noLines.ProposalLines;
    const n = normalizeProposal(noLines)!;
    expect(n.lines).toBeNull();
    expect(n.total).toBeNull();
  });

  it('puts the lines in ServiceMinder order (SortIndex), numbered from 0', () => {
    const lines = normalizeLines([smLine(0, 'B', 1, null, { SortIndex: 2 }), smLine(1, 'A', 1, null, { SortIndex: 1 }), 'not a line', smLine(2, 'C', 1, null, { SortIndex: null })]);
    expect(lines.map((l) => [l.line_no, l.part_name])).toEqual([
      [0, 'A'],
      [1, 'B'],
      [2, 'C'],
    ]);
  });

  it('changes head_hash with the proposal, never with its lines', () => {
    const a = normalizeProposal(SAMPLE_PROPOSAL)!;
    const b = normalizeProposal({ ...SAMPLE_PROPOSAL, ProposalLines: [] })!;
    const c = normalizeProposal({ ...SAMPLE_PROPOSAL, Status: 'Won' })!;
    expect(a.head_hash).toMatch(/^[0-9a-f]{32}$/);
    expect(b.head_hash).toBe(a.head_hash);
    expect(c.head_hash).not.toBe(a.head_hash);
  });

  it('reads open as ServiceMinder lists it, else from the accepted date and the status', () => {
    const open = smProposal({ id: 70006, contactId: 1 });
    expect(normalizeProposal(open)!.is_open).toBe(true);
    expect(normalizeProposal(open, { open: false })!.is_open).toBe(false);
    expect(normalizeProposal(open, { wasOpen: false })!.is_open).toBe(false);
    expect(normalizeProposal({ ...open, Status: 'Declined' })!.is_open).toBe(false);
    expect(normalizeProposal({ ...open, Status: 'Declined' }, { open: true })!.is_open).toBe(true);
    expect(normalizeProposal(SAMPLE_PROPOSAL, { open: true })!.is_open).toBe(false);
  });

  it('keeps an https link only, and caps what could be too long', () => {
    expect(normalizeProposal({ ...SAMPLE_PROPOSAL, ClientUrl: 'javascript:alert(1)' })!.client_url).toBeNull();
    expect(normalizeProposal({ ...SAMPLE_PROPOSAL, ClientUrl: 'http://example.com/p' })!.client_url).toBeNull();
    expect(normalizeProposal({ ...SAMPLE_PROPOSAL, Title: 'x'.repeat(900) })!.title).toHaveLength(500);
    expect(normalizeProposal({ ...SAMPLE_PROPOSAL, Id: 0 })).toBeNull();
    expect(normalizeProposal({ ...SAMPLE_PROPOSAL, Id: '70001' })!.id).toBe(70001);
  });
});

describe('dayOf', () => {
  it('reads the ways ServiceMinder may write a day', () => {
    expect(dayOf('2026-11-28')).toBe('2026-11-28');
    expect(dayOf('2026-11-28T00:00:00')).toBe('2026-11-28');
    expect(dayOf('11/28/2026')).toBe('2026-11-28');
    expect(dayOf('2026-11-28T03:00:00Z')).toBe('2026-11-27');
    expect(dayOf(`/Date(${Date.parse('2026-11-28T17:00:00Z')})/`)).toBe('2026-11-28');
    expect(dayOf('2026-02-30')).toBeNull();
    expect(dayOf('soon')).toBeNull();
    expect(dayOf(null)).toBeNull();
  });
});

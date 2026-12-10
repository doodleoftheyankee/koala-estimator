// Made-up ServiceMinder proposals for the tests (invented customers, streets and 555 numbers). The
// first is the owner's sample, its numbers as they are: a Residential Retrofit service line at 0.00
// and eleven part lines, rebates and a bonus as negative lines, 4,510.00 in all.

export const SAMPLE_LINES = [
  ['Fiberglass', 2700.0, 'Install fiberglass blown-in to R-49 1050SQFT'],
  ['Insulation Removal and Disposal', 1600.0, 'Remove and dispose of the old attic insulation 1050SQFT'],
  ['Home Air Sealing', 1850.0, 'Seal the attic bypasses and top plates'],
  ['Sales', 60.0, 'Baffle attic space at the eaves'],
  ['Closed Cell 2" LP', 600.0, 'Closed cell foam on the basement rim joists 130LNFT'],
  ['Closed Cell 2" LP', 1200.0, 'Closed cell foam on the crawl space walls 210SQFT'],
  ['Air Seal Rebate', -900.0, '20% Reduction'],
  ['R-30 Rebate', -1100.0, null],
  ['Rim Joist Rebate', -200.0, null],
  ['Foundation Wall Rebate', -600.0, null],
  ['Sales', -700.0, 'Bonus Rebate (Valid Until 12/31)'],
] as const;

/** A ProposalLine as ServiceMinder documents it, with a unit cost that Koala must never keep. */
export function smLine(i: number, part: string, total: number, description: string | null, extra: Record<string, unknown> = {}) {
  return {
    Id: 880_000 + i,
    Quantity: 1,
    UnitPrice: total,
    UnitCost: Math.round(total * 40) / 100,
    RatePercent: 0,
    Discount: 0,
    ExtendedTotal: total,
    LineTax: 0,
    Taxable: false,
    IsInternal: false,
    LineDescription: description,
    Notes: null,
    SortIndex: i,
    AssemblyLineId: null,
    Part: { Id: 990 + i, Name: part },
    ProposalOption: null,
    ...extra,
  };
}

export interface SmProposalInput {
  id: number;
  contactId: number | string;
  name?: string;
  street?: string;
  accepted?: string | null;
  date?: string;
  status?: string;
  title?: string;
  lines?: Array<Record<string, unknown>>;
  updated?: string;
  extra?: Record<string, unknown>;
}

/** A Proposal as ServiceMinder documents it (with its Contact), plus the stand-in's own Updated. */
export function smProposal(p: SmProposalInput) {
  return {
    Id: p.id,
    ContactId: p.contactId,
    Contact: {
      Id: p.contactId,
      Name: p.name ?? `Proposal Customer ${p.contactId}`,
      Address1: p.street ?? '12 Sample Street',
      Address2: null,
      City: 'Testville',
      State: 'PA',
      Zip: '19001',
      Phone: '(555) 010-0199',
      Email: 'proposal.customer@example.com',
    },
    ClientUrl: `https://example.com/p/${p.id}`,
    Date: p.date ?? '2026-11-20',
    Status: p.status ?? (p.accepted ? 'Accepted' : 'Open'),
    AcceptedDate: p.accepted ?? null,
    ServiceId: 31,
    ServiceName: 'Residential Retrofit',
    Description: null,
    Duration: 480,
    BasePrice: 0,
    UnitPrice: 0,
    Quantity: 1,
    Subtotal: null,
    Tax: 0,
    Taxable: false,
    Title: p.title ?? `Attic and basement ${p.id}`,
    OwnerUserId: 4242,
    ServiceAgentId: 77,
    DepositRequired: false,
    SelectedSolution: null,
    ProposalLines: p.lines ?? [],
    ChangeOrders: [],
    BundledProposals: [],
    ChangeOrderForProposalId: null,
    BundleWithProposalId: null,
    PaymentPlanRequired: false,
    CustomFields: [],
    Updated: p.updated ?? '2026-11-25T09:00:00',
    ...p.extra,
  };
}

/** The owner's sample as ServiceMinder sends it. */
export const SAMPLE_PROPOSAL = smProposal({
  id: 70001,
  contactId: 506,
  name: 'Drew Sample',
  street: '11 Madeup Blvd',
  accepted: '2026-11-28',
  lines: SAMPLE_LINES.map(([part, total, description], i) => smLine(i, part, total, description)),
});

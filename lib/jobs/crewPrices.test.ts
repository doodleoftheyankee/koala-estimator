// The customer's prices on the crew's phone (the owner's decision, Dec 2026): each proposal on the
// card in ServiceMinder's order with its lines at their prices (rebates as negative lines), its
// service line, tax and total, said where it counts when it counts on another job; the card's total
// only when it is the office's sold price; Koala's own signed quote's items and the price signed.
// A job cached before prices came has none, and reads as before.
import { describe, expect, it } from 'vitest';
import { crewJobSchema, type CrewJob, type SoldScopeLine } from './crew';
import { cardTotal, crewSignedQuoteRowSchema, hasSoldScope, lineRate, priceSumRows, readsPrices, signedQuoteOf, soldPriceBlocks, withSignedQuote, type SoldPrices } from './crewPrices';

const JOB = '00000000-0000-4000-8000-0000000000b1';

const line = (proposalId: number, kind: NonNullable<SoldScopeLine['kind']>, part: string, lineTotal: number | null, over: Partial<SoldScopeLine> = {}): SoldScopeLine => ({
  part,
  quantity: 1,
  description: null,
  kind,
  proposalId,
  unitPrice: lineTotal,
  lineTotal,
  ...over,
});

const head = (proposalId: number, total: number | null, over: Partial<SoldPrices['proposals'][number]> = {}): SoldPrices['proposals'][number] => ({
  proposalId,
  sort: 0,
  title: `Proposal ${proposalId}`,
  serviceName: 'Residential Retrofit',
  servicePrice: 0,
  tax: 0,
  total,
  countedHere: true,
  countedOnDay: null,
  ...over,
});

// The owner's sample (4,510.00) and a change order taking the crawl space walls off (-1,200.00).
const SAMPLE: SoldScopeLine[] = [
  line(70001, 'work', 'Fiberglass', 2700, { description: 'Install fiberglass blown-in to R-49 1050SQFT' }),
  line(70001, 'work', 'Insulation Removal and Disposal', 1600),
  line(70001, 'work', 'Home Air Sealing', 1850),
  line(70001, 'work', 'Sales', 60, { description: 'Baffle attic space at the eaves' }),
  line(70001, 'work', 'Closed Cell 2" LP', 600, { description: 'Closed cell foam on the basement rim joists 130LNFT' }),
  line(70001, 'removed', 'Closed Cell 2" LP', 1200, { description: 'Closed cell foam on the crawl space walls 210SQFT' }),
  line(70001, 'money', 'Air Seal Rebate', -900, { description: '20% Reduction' }),
  line(70001, 'money', 'R-30 Rebate', -1100),
  line(70001, 'money', 'Rim Joist Rebate', -200),
  line(70001, 'money', 'Foundation Wall Rebate', -600),
  line(70001, 'money', 'Sales', -700, { description: 'Bonus Rebate (Valid Until 12/31)' }),
  line(70002, 'taken_off', 'Taken off: Closed Cell 2" LP', -1200, { takenOff: true, description: 'Customer removed the crawl space walls 210SQFT' }),
];

const job = (over: Partial<CrewJob> = {}): CrewJob =>
  crewJobSchema.parse({
    jobId: JOB,
    status: 'scheduled',
    scheduledStart: '2026-12-14',
    scheduledDays: 1,
    startedAt: null,
    completedAt: null,
    address: { street: '11 Madeup Blvd', city: 'Testville', zip: '19003', lat: null, lng: null },
    customer: { name: 'Drew Sample', phone: null },
    signedTier: null,
    areas: [],
    actuals: [],
    verified: false,
    ...over,
  });

describe('soldPriceBlocks', () => {
  it('puts each proposal on the card with its lines at their prices, its total, and the card total the office reads', () => {
    const b = soldPriceBlocks({ soldScope: SAMPLE, soldPrices: { proposals: [head(70001, 4510), head(70002, -1200, { sort: 2 })], countedOnJob: 2 } });
    expect(b?.blocks.map((x) => [x.proposalId, x.lines.length, x.total, x.changeOrder])).toEqual([
      [70001, 11, 4510, false],
      [70002, 1, -1200, true],
    ]);
    expect(b?.blocks[0]!.lines.filter((l) => l.lineTotal! < 0).map((l) => l.lineTotal)).toEqual([-900, -1100, -200, -600, -700]);
    expect(b?.cardTotal).toBe(3310);
  });

  it('adds the service line, the tax and a part the office keeps off the card (its amount only), so the lines add up', () => {
    const b = soldPriceBlocks({
      soldScope: [
        line(70021, 'work', 'Fiberglass', 2700),
        line(70021, 'other', '', 300, { quantity: null }),
        line(70021, 'other', '', 50, { quantity: null }),
        line(70021, 'money', 'Sales', -700, { description: 'Bonus Rebate (Valid Until 12/31)' }),
      ],
      soldPrices: { proposals: [head(70021, 2545, { servicePrice: 150, tax: 45 })], countedOnJob: 1 },
    })!.blocks[0]!;
    expect(b.service).toEqual({ name: 'Residential Retrofit', price: 150 });
    expect(b.other).toBe(350);
    expect(b.tax).toBe(45);
    expect(b.lines.map((l) => l.part)).toEqual(['Fiberglass', 'Sales']);
    expect(150 + 2700 + b.other! - 700 + 45).toBe(b.total);
  });

  it('leaves a service line and tax of 0.00 off', () => {
    const b = soldPriceBlocks({ soldScope: SAMPLE.slice(0, 1), soldPrices: { proposals: [head(70001, 2700)], countedOnJob: 1 } })!.blocks[0]!;
    expect(b.service).toBeNull();
    expect(b.tax).toBeNull();
    expect(b.other).toBeNull();
  });

  it('says where a proposal counts when it counts on another job, and gives no card total then', () => {
    const b = soldPriceBlocks({
      soldScope: [line(70041, 'work', 'Fiberglass', 2700), line(70041, 'money', 'Rim Joist Rebate', -200)],
      soldPrices: { proposals: [head(70041, 2500, { countedHere: false, countedOnDay: '2026-12-11' })], countedOnJob: 0 },
    })!;
    expect(b.blocks[0]).toMatchObject({ total: 2500, countedHere: false, countedOnDay: '2026-12-11' });
    expect(b.cardTotal).toBeNull();
  });

  it('puts a proposal with no lines (priced on its service line alone) on the card with its service line and total', () => {
    const b = soldPriceBlocks({
      soldScope: [line(70071, 'work', 'Fiberglass', 2700)],
      soldPrices: {
        proposals: [head(70071, 2700), head(70072, 350, { sort: 1, title: 'Blower Door Test', serviceName: 'Blower Door Test', servicePrice: 350 })],
        countedOnJob: 2,
      },
    })!;
    expect(b.blocks.map((x) => [x.proposalId, x.lines.length, x.service, x.total, x.bundled])).toEqual([
      [70071, 1, null, 2700, false],
      [70072, 0, { name: 'Blower Door Test', price: 350 }, 350, true],
    ]);
    expect(b.cardTotal).toBe(3050);
    // A sale with no lines at all: the card still has it.
    const only = soldPriceBlocks({ soldScope: [], soldPrices: { proposals: [head(70075, 2500, { servicePrice: 2500 })], countedOnJob: 1 } })!;
    expect(only.blocks[0]).toMatchObject({ proposalId: 70075, lines: [], service: { name: 'Residential Retrofit', price: 2500 }, total: 2500 });
  });

  it('gives no card total while the office reads the job\'s sold price as being read (no count)', () => {
    const b = soldPriceBlocks({
      soldScope: [line(70051, 'work', 'Fiberglass', 2700), line(70052, 'work', 'Closed Cell 2" LP', 1200)],
      soldPrices: { proposals: [head(70051, 2700), head(70052, 1200)], countedOnJob: null },
    })!;
    expect(b.blocks.map((x) => x.total)).toEqual([2700, 1200]);
    expect(b.cardTotal).toBeNull();
  });
});

describe('soldPriceBlocks, a total kept for the office', () => {
  it('gives no total, and no card total, for a proposal whose total is the office\'s only', () => {
    const b = soldPriceBlocks({
      soldScope: [line(70091, 'work', 'Fiberglass', 2700), line(70091, 'money', 'R-30 Rebate', -1100), line(70092, 'work', 'Closed Cell 2" LP', 1200)],
      soldPrices: { proposals: [head(70091, null, { totalOfficeOnly: true }), head(70092, 1200)], countedOnJob: 2 },
    })!;
    expect(b.blocks.map((x) => [x.proposalId, x.total, x.totalOfficeOnly])).toEqual([
      [70091, null, true],
      [70092, 1200, false],
    ]);
    expect(b.cardTotal).toBeNull();
  });

  it('keeps it through the phone\'s schema, and a line\'s own discount', () => {
    const j = job({
      soldScope: [line(70091, 'work', 'Bath Fan Vent', 250, { quantity: 2, unitPrice: 150, discount: 50 })],
      soldPrices: { proposals: [head(70091, null, { totalOfficeOnly: true })], countedOnJob: 1 },
    });
    expect(j.soldPrices?.proposals[0]?.totalOfficeOnly).toBe(true);
    expect(j.soldScope?.[0]?.discount).toBe(50);
  });
});

describe("priceSumRows (the tech sheet's short Price and rebates)", () => {
  it('says a sum is not known when a line in it has no amount, never a sum of the lines it has', () => {
    const b = soldPriceBlocks({
      soldScope: [
        line(9, 'work', 'Fiberglass', 1000, { description: 'Blow attic' }),
        line(9, 'work', 'Baffles', null, { description: 'eaves' }),
        line(9, 'money', 'R-30 Rebate', null),
        line(9, 'taken_off', 'Taken off: Baffles', null, { takenOff: true }),
        line(9, 'other', '', 300, { quantity: null }),
        line(9, 'other', '', null, { quantity: null }),
      ],
      soldPrices: { proposals: [head(9, null)], countedOnJob: 1 },
    })!.blocks[0]!;
    expect(priceSumRows(b)).toEqual([
      { kind: 'work', label: 'Work and add-ons', amount: null },
      { kind: 'money', label: 'R-30 Rebate', amount: null },
      { kind: 'taken_off', label: 'Taken off: Baffles', amount: null },
      { kind: 'other', label: 'Other items', amount: null },
    ]);
    // The full card's "Other items" too.
    expect(b.hasOther).toBe(true);
    expect(b.other).toBeNull();
  });

  it('adds them up when every amount is known', () => {
    const b = soldPriceBlocks({
      soldScope: [line(9, 'work', 'Fiberglass', 1000), line(9, 'removed', 'Baffles', 120), line(9, 'money', 'R-30 Rebate', -300), line(9, 'other', '', 50, { quantity: null })],
      soldPrices: { proposals: [head(9, 870, { servicePrice: 0 })], countedOnJob: 1 },
    })!.blocks[0]!;
    expect(priceSumRows(b)).toEqual([
      { kind: 'work', label: 'Work and add-ons', amount: 1120 },
      { kind: 'money', label: 'R-30 Rebate', amount: -300 },
      { kind: 'other', label: 'Other items', amount: 50 },
    ]);
    expect(b.hasOther).toBe(true);
  });
});

describe('lineRate', () => {
  it('says how many at what unit price only when they make the line\'s amount to the cent', () => {
    expect(lineRate(line(1, 'work', 'Closed Cell 2" LP', 450, { quantity: 3, unitPrice: 150 }))).toEqual({ quantity: 3, unitPrice: 150, less: null });
    // ServiceMinder's unit price rounded: 1,050 x 2.57 is not 2,700.
    expect(lineRate(line(1, 'work', 'Fiberglass', 2700, { quantity: 1050, unitPrice: 2.57 }))).toBeNull();
    // One at its own amount says nothing the amount does not.
    expect(lineRate(line(1, 'work', 'Fiberglass', 2700))).toBeNull();
  });

  it('says the line\'s own discount when the numbers make its amount with it', () => {
    expect(lineRate(line(1, 'work', 'Bath Fan Vent', 250, { quantity: 2, unitPrice: 150, discount: 50 }))).toEqual({ quantity: 2, unitPrice: 150, less: 50 });
    expect(lineRate(line(1, 'work', 'Bath Fan Vent', 250, { quantity: 1, unitPrice: 300, discount: 50 }))).toEqual({ quantity: 1, unitPrice: 300, less: 50 });
    // A discount that does not make the amount (a percent, say): none.
    expect(lineRate(line(1, 'work', 'Bath Fan Vent', 270, { quantity: 2, unitPrice: 150, discount: 10 }))).toBeNull();
    // A discount below nothing (a charge added) is never "less".
    expect(lineRate(line(1, 'work', 'Bath Fan Vent', 350, { quantity: 2, unitPrice: 150, discount: -50 }))).toBeNull();
  });

  it('says nothing for an amount only, or a line with no quantity or unit price', () => {
    expect(lineRate(line(1, 'other', '', 640, { quantity: 16, unitPrice: 40 }))).toBeNull();
    expect(lineRate(line(1, 'work', 'Fiberglass', 2700, { quantity: null }))).toBeNull();
    expect(lineRate(line(1, 'work', 'Fiberglass', 2700, { quantity: 2, unitPrice: null }))).toBeNull();
  });
});

describe('hasSoldScope', () => {
  it('is true for a job with lines, or with a proposal priced on its service line alone; false for none', () => {
    expect(hasSoldScope({ soldScope: [line(70071, 'work', 'Fiberglass', 2700)] })).toBe(true);
    expect(hasSoldScope({ soldScope: [], soldPrices: { proposals: [head(70075, 2500, { servicePrice: 2500 })], countedOnJob: 1 } })).toBe(true);
    expect(hasSoldScope({ soldScope: [], soldPrices: { proposals: [], countedOnJob: 0 } })).toBe(false);
    expect(hasSoldScope({})).toBe(false);
  });
});

describe('cardTotal', () => {
  const blocks = (totals: Array<number | null>, here = true) => totals.map((t, i) => ({ total: t, countedHere: here, proposalId: i }));
  it('is the sum of the proposals counted here when the card has every one the job counts, two or more', () => {
    expect(cardTotal(blocks([4510, -1670]), 2)).toBe(2840);
    expect(cardTotal(blocks([0.1, 0.2]), 2)).toBe(0.3);
  });
  it('is none with one proposal (its own total says it), when another crew\'s proposal counts on the job too, or a total is not known', () => {
    expect(cardTotal(blocks([4510]), 1)).toBeNull();
    expect(cardTotal(blocks([1600, 600]), 3)).toBeNull();
    expect(cardTotal(blocks([1600, null]), 2)).toBeNull();
    expect(cardTotal(blocks([1600, 600], false), 0)).toBeNull();
  });
  it('is none while the office reads the job\'s sold price as being read (no count)', () => {
    expect(cardTotal(blocks([2700, 1200]), null)).toBeNull();
  });
});

describe('a job cached before prices came', () => {
  it('has no price blocks: its scope reads as before', () => {
    expect(soldPriceBlocks({ soldScope: [{ part: 'Fiberglass', quantity: 1, description: null }] })).toBeNull();
    expect(soldPriceBlocks({})).toBeNull();
  });

  it('still reads, and a garbled price answer is left out, never the job', () => {
    const old = job({ soldScope: [{ part: 'Fiberglass', quantity: 1, description: null }] });
    expect(old.soldScope).toEqual([{ part: 'Fiberglass', quantity: 1, description: null }]);
    expect(old.soldPrices).toBeUndefined();
    expect(old.signedQuote).toBeUndefined();
    const garbled = crewJobSchema.parse({ ...old, soldPrices: 'garbled', signedQuote: { items: 'x' } });
    expect(garbled.soldPrices).toBeUndefined();
    expect(garbled.signedQuote).toBeUndefined();
    expect(garbled.jobId).toBe(JOB);
  });

  it('keeps a count of none (being read) through the phone\'s schema', () => {
    const j = job({ soldScope: [line(70051, 'work', 'Fiberglass', 2700)], soldPrices: { proposals: [head(70051, 2700)], countedOnJob: null } });
    expect(j.soldPrices?.countedOnJob).toBeNull();
  });

  it('keeps a priced line with no words (an amount only) and its prices through the phone\'s schema', () => {
    const j = job({ soldScope: [line(70021, 'other', '', 300, { quantity: null }), line(70021, 'money', 'R-30 Rebate', -1100)] });
    expect(j.soldScope).toEqual([line(70021, 'other', '', 300, { quantity: null }), line(70021, 'money', 'R-30 Rebate', -1100)]);
  });
});

describe('signed quote', () => {
  const ROW = {
    job_id: JOB,
    signed_tier: 'better',
    label: 'Attic to R-49',
    items: [
      { kind: 'work', area: 'Attic', description: 'Cellulose to R-49 (13 in), 1,000 sq ft', price: 3900 },
      { kind: 'travel', area: null, description: 'Travel and setup', price: 1080 },
      { kind: 'adjustment', area: null, description: 'Price adjustment', price: -200 },
    ],
    price: '4780.00',
  };

  it('reads the view\'s row: the items signed for, the price adjustment negative, the price signed', () => {
    const r = crewSignedQuoteRowSchema.parse(ROW);
    expect(signedQuoteOf(r)).toEqual({
      tier: 'better',
      label: 'Attic to R-49',
      items: [
        { kind: 'work', area: 'Attic', description: 'Cellulose to R-49 (13 in), 1,000 sq ft', price: 3900 },
        { kind: 'travel', area: null, description: 'Travel and setup', price: 1080 },
        { kind: 'adjustment', area: null, description: 'Price adjustment', price: -200 },
      ],
      price: 4780,
    });
  });

  it('puts it on the job for the app that shows prices, never for one that does not', () => {
    const rows = [crewSignedQuoteRowSchema.parse(ROW)];
    const [a] = withSignedQuote([job()], rows, { readsPrices: true });
    expect(a!.signedQuote?.price).toBe(4780);
    const [b] = withSignedQuote([job()], rows, { readsPrices: false });
    expect(b).not.toHaveProperty('signedQuote');
    expect(job({ signedQuote: a!.signedQuote }).signedQuote).toEqual(a!.signedQuote);
  });

  it('takes a price out of an item\'s words (a material name can carry its cost)', () => {
    const r = crewSignedQuoteRowSchema.parse({ ...ROW, items: [{ kind: 'work', area: 'Attic', description: 'Open-cell set (~$1,800/set at full yield)', price: 4780 }] });
    expect(signedQuoteOf(r).items[0]!.description).toBe('Open-cell set');
  });
});

describe('readsPrices', () => {
  it('knows the app that shows the customer\'s prices by its header', () => {
    expect(readsPrices(new Headers({ 'x-koala-crew-prices': 'customer' }))).toBe(true);
    expect(readsPrices(new Headers({ 'x-koala-crew-scope': 'serviceminder' }))).toBe(false);
  });
});

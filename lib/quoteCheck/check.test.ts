// Quote check's figures: what the business receives against the cost of the job, priced by Koala's own
// engine at today's Pricing, crews at the owner's average, no overhead and no profit added. Made-up
// quotes only.
import { describe, expect, it } from 'vitest';
import { priceEstimate, type AreaInput, type PricingBundle } from '@/lib/pricing';
import { seededArea, seededBundle } from '@/lib/pricing/__fixtures__/seeded';
import { bundleHash } from '@/lib/server/snapshot';
import { checkQuote, type QuoteInput } from './check';
import { createCoster } from './cost';
import { lineKey, wordsHash } from './read';
import { markReplaced, totalsOf } from './totals';
import { DEFAULT_SETTINGS, type Correction, type QuoteLine } from './types';

const P = 70001;
const line = (lineNo: number, part: string, description: string | null, total: number, over: Partial<QuoteLine> = {}): QuoteLine => ({
  proposalId: P, lineNo, lineId: 900 + lineNo, part, description, notes: null, quantity: 1, total, reads: total < 0 ? 'own' : null, changeOrder: false, ...over,
});
const quote = (lines: QuoteLine[], over: Partial<QuoteInput> = {}): QuoteInput => ({
  id: P, customer: 'Drew Sample', contactId: '506', address: '11 Madeup Blvd, Sampleton', date: '2026-11-20', statusText: 'Open', acceptedOn: null, open: true, title: null,
  customerPays: lines.reduce((a, l) => a + l.total, 0), tax: 0, programPays: 0, servicePrice: 0, linesRead: true, originalMissing: null, bundledWith: null, members: [], lines,
  corrections: [], review: null, ...over,
});
const coster = createCoster(seededBundle, DEFAULT_SETTINGS);
const check = (q: QuoteInput) => checkQuote(q, coster);
const ATTIC = line(0, 'Fiberglass', 'Adding on average R-30 to existing. 1320SqFt total', 3000);
const fix = (l: QuoteLine, over: Partial<Correction>): Correction => ({ proposalId: l.proposalId, lineKey: lineKey(l), wordsHash: wordsHash(l), size: 1000, unit: 'sqft', addedR: null, inches: null, ...over });

/** The same work priced as a quote in the engine: crews at $30, a 20 minute drive, today's Pricing. */
function engineCost(areas: Array<Partial<AreaInput> & { product: 'fiberglass_blown' | 'cellulose' | 'ccsf' | 'batts' | 'removal'; air?: boolean }>): number {
  const { snapshot, coefficientSet } = seededBundle;
  const s = {
    ...snapshot,
    crews: snapshot.crews.map((c) => ({ ...c, blendedHourlyCost: 30 })),
    tierTemplates: areas.map((a) => ({ jobType: a.jobType ?? 'attic', tier: 'good' as const, label: 'x', primaryProduct: a.product, targetR: null, includeAirSealing: a.air ?? false, includeRemoval: false, bullets: [] })),
  };
  const r = priceEstimate(
    { areas: areas.map((a, i) => seededArea({ id: `a${i}`, accessLevel: 'moderate', jobType: a.jobType ?? 'attic', sqft: a.sqft, targetR: a.targetR, removalNeeded: a.removalNeeded ?? false })), crewId: null, driveMinutesOneWay: 20, overrides: {} },
    s, coefficientSet, { showAll: true },
  );
  return r.options[0]!.directCost;
}

describe('job cost is the engine\'s own', () => {
  it('one attic', () => {
    expect(check(quote([ATTIC])).cost?.total).toBe(engineCost([{ product: 'fiberglass_blown', sqft: 1320, targetR: 30 }]));
  });
  it('an attic with removal and air sealing, a rim joist and batts: setup once a kind of work, the drive once a job', () => {
    const q = quote([
      line(0, 'Insulation Removal and Disposal', 'Remove old insulation from the attic 1380SQFT', 2000),
      line(1, 'Fiberglass', 'Adding on average R-49 to removed attic space 1380SQFT', 3000),
      line(2, 'Home Air Sealing', 'Seal the attic bypasses', 1850),
      line(3, 'Closed Cell 2" LP', 'Installed to basement rim joists 140LNFT', 600),
      line(4, 'Fiberglass Batt R19', 'Crawl space ceiling 400SQFT', 900),
    ]);
    const c = check(q);
    expect(c.reasons).toEqual([]);
    expect(c.cost?.total).toBeCloseTo(
      engineCost([
        { product: 'fiberglass_blown', sqft: 1380, targetR: 49, removalNeeded: true, air: true },
        { product: 'ccsf', jobType: 'rim_joist', sqft: 140, targetR: 13 },
        { product: 'batts', jobType: 'crawlspace', sqft: 400, targetR: 19 },
      ]), 2);
    const { materials, labor, driving, truck, disposal, total } = c.cost!;
    expect(materials + labor + driving + truck + disposal).toBeCloseTo(total, 2);
  });
  it('two lines of the same product share one setup', () => {
    const a = check(quote([line(0, 'Cellulose', 'Adding R-30 700SQFT', 1000)])).cost!;
    const b = check(quote([line(0, 'Cellulose', 'Adding R-30 700SQFT', 1000), line(1, 'Cellulose', 'Adding R-30 700SQFT', 1000)])).cost!;
    expect(b.hours).toBeCloseTo(a.hours * 2 - 2, 2); // 2 hours of setup, once
  });
  it('closed cell is priced at the live closed cell cost, whatever its text says, and high pressure is noted', () => {
    const low = check(quote([line(0, 'Closed Cell 2" LP', 'Crawl space walls 500SQFT', 3000)]));
    const high = check(quote([line(0, 'Closed Cell 2" LP', 'High pressure spray foam. Crawl space walls 500SQFT', 3000)]));
    expect(high.cost).toEqual(low.cost);
    expect(low.cost!.materials).toBe(587.5); // 1,000 board ft and 25% waste, at $0.47
    expect(high.notes).toContain('The quote says high pressure foam. Koala prices it at your kit cost.');
    expect(low.notes).toEqual([]);
    const dearer: PricingBundle = structuredClone(seededBundle);
    dearer.snapshot.materials.find((m) => m.productCode === 'ccsf')!.costPerUnit = 0.94;
    expect(checkQuote(quote([line(0, 'Closed Cell 2" LP', 'Crawl space walls 500SQFT', 3000)]), createCoster(dearer, DEFAULT_SETTINGS)).cost!.materials).toBe(1175);
  });
  it('walls take the depth the line gives, and a rim joist the owner\'s height', () => {
    expect(check(quote([line(0, 'Closed Cell 6"', 'Garage walls 100SQFT', 900)])).cost!.materials).toBe(352.5);
    expect(check(quote([line(0, 'Closed Cell 6"', 'Exterior walls 100SQFT', 900)])).cost!.materials).toBe(352.5);
    const l = line(0, 'Closed Cell 2" LP', 'Rim joist 140LNFT', 900);
    const two = checkQuote(quote([l]), createCoster(seededBundle, { ...DEFAULT_SETTINGS, rimHeightFt: 2 }));
    expect(two.cost!.materials).toBe(2 * check(quote([l])).cost!.materials);
    expect(two.lines[0]!.notes.join(' ')).toContain('2 ft high');
  });
  it('a batt Pricing does not have is said, not made up', () => {
    const c = check(quote([line(0, 'Fiberglass Batt R-49', 'Attic 400SQFT', 900)]));
    expect([c.result, c.reasons[0]?.code]).toEqual(['unknown', 'not_in_pricing']);
    expect(c.reasons[0]!.text).toContain('R-49');
  });
  it('Quote check\'s settings change its own cost and never Pricing', () => {
    const before = bundleHash(seededBundle.snapshot, seededBundle.coefficientSet, null);
    const stored = JSON.stringify(seededBundle);
    const dear = checkQuote(quote([ATTIC]), createCoster(seededBundle, { ...DEFAULT_SETTINGS, crewHourly: 60 }));
    const cheap = check(quote([ATTIC]));
    expect(dear.cost!.labor).toBeCloseTo(cheap.cost!.labor * 2, 2);
    expect(dear.cost!.driving).toBeCloseTo(cheap.cost!.driving * 2, 1);
    expect(dear.cost!.materials).toBe(cheap.cost!.materials);
    expect(JSON.stringify(seededBundle)).toBe(stored);
    expect(bundleHash(seededBundle.snapshot, seededBundle.coefficientSet, null)).toBe(before);
  });
  it('overhead, the target margin and the minimum job price change nothing', () => {
    const b: PricingBundle = structuredClone(seededBundle);
    Object.assign(b.snapshot.settings, { overheadPct: 0.9, targetMarginPct: 0.8, minimumJobPrice: 50_000 });
    expect(checkQuote(quote([ATTIC]), createCoster(b, DEFAULT_SETTINGS))).toEqual(check(quote([ATTIC])));
  });
});

describe('the result', () => {
  const cost = check(quote([ATTIC])).cost!.total;
  const at = (price: number, over: Partial<QuoteInput> = {}) => check(quote([{ ...ATTIC, total: price }], over));
  it('nothing left: below job cost; under the share: low; at it: OK', () => {
    expect(at(cost).result).toBe('below');
    expect(at(cost - 1).left).toBeCloseTo(-1, 2);
    expect(at(cost + 1).result).toBe('low');
    const enough = Math.ceil((cost / 0.6) * 100) / 100;
    expect(at(enough).result).toBe('ok');
    expect(at(enough - 1).result).toBe('low');
    expect(at(enough - 1).needed).toBeCloseTo(1, 1);
    expect(at(enough).needed).toBe(0);
  });
  it('counts what the program pays and leaves the sales tax out', () => {
    const q = at(3000, { customerPays: 3100, tax: 100, programPays: 1100 });
    expect([q.received, q.compared]).toEqual([4100, 4100]);
  });
  it('can’t tell, with the reason, when a line of work cannot be read', () => {
    const c = check(quote([ATTIC, line(1, 'Cellulose', 'Dense pack slopes 300SQFT', 900)]));
    expect([c.result, c.cost, c.left, c.reasons.map((r) => r.code)]).toEqual(['unknown', null, null, ['dense_pack']]);
    expect(check(quote([ATTIC], { linesRead: false, lines: [], customerPays: null })).reasons[0]!.code).toBe('lines_not_read');
    expect(check(quote([ATTIC], { originalMissing: 555 })).reasons[0]!.code).toBe('original_missing');
  });
  it('can’t tell while the program’s part waits for another quote’s lines', () => {
    const c = check(quote([ATTIC], { programPays: null, waitsFor: 70020 }));
    expect([c.result, c.received, c.left, c.why]).toEqual(['unknown', null, null, 'What the rebate program pays depends on quote 70020, and Koala does not have its lines.']);
    expect(totalsOf(markReplaced([c]))).toMatchObject({ with_rebates: { quotes: 1, unknown: 1, received: 0 }, reasons: [{ code: 'rebate_not_known', quotes: 1 }] });
  });
  it('an extra Koala has no cost for is out on both sides, and said', () => {
    const c = check(quote([ATTIC, line(1, 'Attic-Hatch Master', 'Hatch cover', 350), line(2, 'Sales', 'Bonus', -200)]));
    expect([c.received, c.leftOutPrice, c.compared]).toEqual([3150, 350, 2800]);
    expect(c.lines[1]!.role).toBe('left_out');
    expect(c.cost).toEqual(check(quote([ATTIC])).cost);
    expect(check(quote([line(0, 'Can Light Cover', null, 90)])).reasons[0]!.code).toBe('nothing_to_check');
  });
});

describe('air sealing at a flat price', () => {
  const AIR = line(1, 'Home Air Sealing', 'Seal the attic bypasses', 1850);
  it('covers the attic on the same quote, and says so', () => {
    const c = check(quote([ATTIC, AIR]));
    expect(c.lines[1]!.reading).toMatchObject({ size: { value: 1320, unit: 'sqft', from: 'attic' }, problem: null });
    expect(c.lines[1]!.notes.join(' ')).toContain('attic');
  });
  it('with no attic, or two attic sizes, is not guessed', () => {
    expect(check(quote([AIR])).reasons.map((r) => r.code)).toEqual(['no_size']);
    expect(check(quote([ATTIC, line(2, 'Cellulose', 'Adding R-30 to the back attic 500SQFT', 900), AIR])).reasons.map((r) => r.code)).toEqual(['attic_size']);
    expect(check(quote([line(0, 'Fiberglass', 'Adding R-30', 900), AIR])).reasons.map((r) => r.code)).toEqual(['no_size', 'attic_size']);
  });
  it('follows the owner\'s size for the attic', () => {
    const bad = line(0, 'Fiberglass', 'Adding R-30', 900);
    const c = check(quote([bad, AIR], { corrections: [fix(bad, { size: 800 })] }));
    expect([c.result === 'unknown', c.lines[1]!.reading]).toMatchObject([false, { size: { value: 800 } }]);
  });
});

describe('the owner\'s corrections', () => {
  const dense = line(0, 'Cellulose', 'Dense pack slopes 300SQFT', 3000);
  it('a size typed by the owner is used and marked', () => {
    const c = check(quote([dense], { corrections: [fix(dense, { size: 300, addedR: 38 })] }));
    expect(c.lines[0]!.correction).toBe('used');
    expect(c.lines[0]!.reading).toMatchObject({ size: { value: 300, from: 'owner' }, addedR: { value: 38, from: 'owner' }, problem: null });
    expect(c.result).not.toBe('unknown');
  });
  it('without an R-value it still cannot be priced', () => {
    expect(check(quote([dense], { corrections: [fix(dense, { size: 300 })] })).reasons[0]!.text).toBe('Cellulose: type the R-value added too.');
  });
  it('is not used once ServiceMinder changed the line, and says so', () => {
    const now = { ...dense, description: 'Dense pack slopes 500SQFT' };
    const c = check(quote([now], { corrections: [fix(dense, { size: 300, addedR: 38 })] }));
    expect([c.lines[0]!.correction, c.reasons[0]!.code]).toEqual(['old', 'dense_pack']);
  });
  it('0 says the line has no work, only its price', () => {
    const c = check(quote([ATTIC, line(1, 'Cellulose', 'Dense pack slopes', 500)], { corrections: [fix(line(1, 'Cellulose', 'Dense pack slopes', 500), { size: 0 })] }));
    expect([c.lines[1]!.role, c.received, c.cost]).toEqual(['no_work', 3500, check(quote([ATTIC])).cost]);
  });
});

describe('change orders', () => {
  const co = (lineNo: number, part: string, words: string, total: number, over: Partial<QuoteLine> = {}) => line(lineNo, part, words, total, { proposalId: 70005, changeOrder: true, reads: null, lineId: 50 + lineNo, ...over });
  const FOAM = line(1, 'Closed Cell 2" LP', 'Crawl space walls 210SQFT', 1200);
  const alone = check(quote([ATTIC])).cost;
  it('work added counts with its original', () => {
    expect(check(quote([ATTIC, co(0, 'Closed Cell 2" LP', 'Crawl space walls 210SQFT', 1200)])).cost).toEqual(check(quote([ATTIC, FOAM])).cost);
  });
  it('work taken off whole costs nothing', () => {
    const c = check(quote([ATTIC, FOAM, co(0, 'Closed Cell 2" LP', 'Customer removed the crawl space walls', -1200)]));
    expect([c.cost, c.received, c.lines.map((l) => l.role)]).toEqual([alone, 3000, ['work', 'taken_off', 'takes_off']]);
  });
  it('part of it taken off comes off its size', () => {
    const c = check(quote([ATTIC, FOAM, co(0, 'Closed Cell 2" LP', 'Take off 110SQFT of the crawl space walls', -600)]));
    expect(c.cost).toEqual(check(quote([ATTIC, line(1, 'Closed Cell 2" LP', 'Crawl space walls 100SQFT', 600)])).cost);
  });
  it('a price cut leaves the work', () => {
    const c = check(quote([ATTIC, co(0, 'Fiberglass', '20% Reduction', -600)]));
    expect([c.cost, c.received]).toEqual([alone, 2400]);
  });
  it('a take-off that fits nothing is not guessed; the owner can say 0', () => {
    const t = co(0, 'Closed Cell 2" LP', 'Customer removed some', -300);
    expect(check(quote([ATTIC, FOAM, t])).reasons.map((r) => r.code)).toEqual(['take_off']);
    expect(check(quote([ATTIC, FOAM, t], { corrections: [fix(t, { size: 0 })] })).result).not.toBe('unknown');
  });
  it('an extra taken off leaves both sides', () => {
    const c = check(quote([ATTIC, line(1, 'Sales', 'Install baffles', 60), co(0, 'Sales', 'Install baffles', -60)]));
    expect([c.leftOutPrice, c.compared]).toEqual([0, 3000]);
  });
  it('a lower price in the line\'s own words takes no work off by itself: the owner says what came off', () => {
    for (const words of [ATTIC.description!, 'Adding on average R-19 instead of R-30 1320SqFt total']) {
      const t = co(0, 'Fiberglass', words, -500);
      const c = check(quote([ATTIC, FOAM, t]));
      expect([c.result, c.reasons.map((r) => r.code), c.lines[0]!.role]).toEqual(['unknown', ['take_off'], 'work']);
      expect(check(quote([ATTIC, FOAM, t], { corrections: [fix(t, { size: 0 })] })).cost).toEqual(check(quote([ATTIC, FOAM])).cost);
      expect(check(quote([ATTIC, FOAM, t], { corrections: [fix(t, { size: 1320, addedR: 30 })] })).cost).toEqual(check(quote([FOAM])).cost);
    }
  });
  it('the same words and the whole amount take the line off', () => {
    const c = check(quote([ATTIC, FOAM, co(0, 'Fiberglass', ATTIC.description!, -3000)]));
    expect([c.cost, c.lines[0]!.role]).toEqual([check(quote([FOAM])).cost, 'taken_off']);
  });
  it('money off an extra stays with the extra, never on the measured work', () => {
    const HATCH = line(1, 'Attic-Hatch Master', 'Hatch cover', 350);
    const c = check(quote([ATTIC, HATCH, co(0, 'Attic-Hatch Master', 'A smaller one', -150)]));
    expect([c.received, c.leftOutPrice, c.compared, c.lines[2]!.role]).toEqual([3200, 200, 3000, 'extra_off']);
    // On the quote itself, where the database reads it as the business's own discount.
    const own = check(quote([ATTIC, HATCH, line(2, 'Attic-Hatch Master', 'Discount', -150)]));
    expect([own.leftOutPrice, own.compared]).toEqual([200, 3000]);
    const FAN = line(1, 'Sales', 'New bath fan and ducting', 800);
    expect(check(quote([ATTIC, FAN, co(0, 'Sales', 'Fan without the ducting', -600)]))).toMatchObject({ leftOutPrice: 200, compared: 3000 });
    // More than the extras cost: the rest is off the job.
    expect(check(quote([ATTIC, FAN, co(0, 'Sales', 'Fan without the ducting', -1000)]))).toMatchObject({ leftOutPrice: 0, compared: 2800 });
    // Free-form money off the whole job is still that.
    expect(check(quote([ATTIC, FAN, line(2, 'Sales', 'Spring discount', -200)]))).toMatchObject({ leftOutPrice: 800, compared: 2800 });
    // A rebate the program pays is never an extra's.
    expect(check(quote([ATTIC, FAN, line(2, 'Sales', 'Bonus Rebate', -200, { reads: 'program' })], { programPays: 200 }))).toMatchObject({ leftOutPrice: 800, compared: 3000 });
  });
  it('air sealing covers what is left of the attic', () => {
    const AIR = line(1, 'Home Air Sealing', 'Seal the attic bypasses', 1850);
    const c = check(quote([ATTIC, AIR, co(0, 'Fiberglass', 'Take off 500SQFT', -900)]));
    expect([c.lines[0]!.cost!.sqft, c.lines[1]!.cost!.sqft]).toEqual([820, 820]);
    expect(c.lines[1]!.notes.join(' ')).toContain('820 sq ft');
  });
});

describe('a change order that takes work off, by its words', () => {
  const A = line(0, 'Fiberglass', 'Adding R-30 to attic 1200SQFT', 2400);
  const co = (words: string, total: number) => line(0, 'Fiberglass', words, total, { proposalId: 70005, changeOrder: true, reads: null, lineId: 50 });
  const full = check(quote([A])).cost;
  const rest = check(quote([{ ...A, description: 'Adding R-30 to attic 900SQFT' }])).cost;
  it.each(['Remove floored area, now 900SQFT total', 'Take some off, down to 900SQFT', 'Reduced attic to 900SQFT', 'Remove the floor, 900SQFT remaining', 'Removed part, only 900SQFT', '900SQFT instead of 1200SQFT', 'Attic 300SQFT'])(
    'the size left, or a size that is not said to come off, is never taken off: %s', (words) => {
      const c = check(quote([A, co(words, -600)]));
      expect([c.result, c.reasons.map((r) => r.code)]).toEqual(['unknown', ['take_off']]);
    });
  it.each(['Take off 300SQFT', 'Remove 300SQFT', 'less 300SQFT', 'Credit for 300SQFT', 'Refund 300SQFT of attic', 'Reduced by 300SQFT', '300SQFT removed'])('the size said to come off does: %s', (words) => {
    const c = check(quote([A, co(words, -600)]));
    expect([c.reasons, c.cost]).toEqual([[], rest]);
  });
  it('a credit for the whole amount takes the work off', () => {
    const c = check(quote([A, line(1, 'Cellulose', 'Adding R-30 500SQFT', 900), co('Credit for attic insulation', -2400)]));
    expect(c.lines.map((l) => l.role)).toEqual(['taken_off', 'work', 'takes_off']);
    expect(check(quote([A, co('Credit for attic insulation', -2400)])).reasons.map((r) => r.code)).toEqual(['nothing_to_check']);
  });
  it('a discount of the whole amount, or on some of the area, is asked about', () => {
    for (const [words, total] of [['100% discount', -2400], ['Discount on 300SQFT', -100]] as const) expect(check(quote([A, co(words, total)])).reasons.map((r) => r.code)).toEqual(['take_off']);
  });
  it('a credit with no size and another amount is still only money', () => {
    const c = check(quote([A, co('Credit for the delay', -200)]));
    expect([c.cost, c.received]).toEqual([full, 2200]);
  });
});

describe('a discount under Sales', () => {
  const A = line(0, 'Fiberglass', 'Adding R-30 to attic 1200SQFT', 2400);
  const sales = (n: number, words: string, total: number) => line(n, 'Sales', words, total);
  it.each([
    ['Bath fan duct for customer', 500, 'Discount for customer', -500, 500, 1900],
    ['Attic flooring platform', 500, 'Discount on attic insulation', -800, 500, 1600],
    ['Additional insulation work', 500, 'Veteran discount all insulation work', -300, 500, 2100],
    ['Bath fan duct', 500, 'Spring discount', -500, 500, 1900],
    ['Bath fan duct', 500, 'Discount on the bath fan', -100, 400, 2400],
    ['Install baffles', 500, 'Discount on baffles', -100, 400, 2400],
  ])('%s %d, %s %d', (extra, price, words, off, leftOutPrice, compared) =>
    expect(check(quote([A, sales(1, extra, price), sales(2, words, off)]))).toMatchObject({ leftOutPrice, compared }));
});

describe('what the reasons and the air sealing say', () => {
  it('air sealing never takes its size from batts or removal that name no attic', () => {
    const AIR = line(1, 'Home Air Sealing', 'Seal the house', 1850);
    expect(check(quote([line(0, 'Fiberglass Batt 21', 'Installed between exterior studs 400SQFT', 900), AIR])).reasons.map((r) => r.code)).toEqual(['no_size']);
    expect(check(quote([line(0, 'Insulation Removal and Disposal', 'Remove old insulation 400SQFT', 900), AIR])).reasons.map((r) => r.code)).toEqual(['no_size']);
    expect(check(quote([line(0, 'Fiberglass Batt R19', 'Attic 400SQFT', 900), AIR])).reasons).toEqual([]);
  });
  it('work sold under a part named after a rebate program is costed', () => {
    const c = check(quote([ATTIC, line(1, 'Home Air Sealing - Rebate Program', 'Seal the attic', 1850)]));
    expect([c.lines[1]!.role, c.lines[1]!.cost?.sqft]).toEqual(['work', 1320]);
  });
  it('the reasons for the whole quote name their part, and say how many more lines there are', () => {
    const c = check(quote([line(0, 'Fiberglass', 'Adding R-30', 900), line(1, 'Closed Cell 3"', null, 900), line(2, 'Insulation Removal and Disposal', null, 900), line(3, 'Fiberglass', 'Adding R-38', 900)]));
    expect(c.reasons.map((r) => r.text)).toEqual(['Fiberglass (2 lines): no size is written.', 'Closed Cell 3": no size is written.', 'Insulation Removal and Disposal: no size is written.']);
    expect(c.why).toBe('Fiberglass (2 lines): no size is written. 2 more lines could not be checked.');
    expect(check(quote([ATTIC, line(1, 'Cellulose', 'Dense pack slopes 300SQFT', 900)])).why).toBe('Cellulose: the line says dense pack, and Koala cannot tell how much of the work that is.');
    expect(check(quote([ATTIC])).why).toBeNull();
  });
});

describe('money the owner is shown', () => {
  it('what the reviewer costed wrongly is not guessed any more', () => {
    const codes = (l: QuoteLine) => check(quote([l])).reasons.map((r) => r.code);
    expect(codes(line(0, 'Closed Cell 2" LP', 'Rim joist 140LNFT 2 ft high', 700))).toEqual(['no_height']);
    expect(codes(line(0, 'Fiberglass', 'Adding R-30 to 382 and 1042SQFT', 2700))).toEqual(['size_not_clear']);
  });
  it('an earlier Leave out or note on a quote that joined this one is said, never lost', () => {
    const members = [{ id: 70009, via: 'bundled' as const, counted: true, title: null, review: { note: 'my note', leftOut: true, reason: 'why' } }];
    const c = check(quote([ATTIC], { members }));
    expect(c.joinedLeftOut).toEqual([70009]);
    expect(c.earlier).toEqual(['You left out quote 70009 (why) before ServiceMinder joined it to this one. Its price and work are counted here. Leave out this quote if it should not count.', 'Your note on quote 70009, now part of this one: my note']);
    const out = check(quote([ATTIC], { members, review: { note: null, leftOut: true, reason: 'both' } }));
    expect(out.joinedLeftOut).toEqual([]);
    expect(out.earlier[0]).toBe('You left out quote 70009 (why) before ServiceMinder joined it to this one.');
    expect(totalsOf(markReplaced([c, out])).joinedLeftOut).toBe(1);
  });
});

describe('totals', () => {
  const as = (id: number, over: Partial<QuoteInput>, l: QuoteLine[] = [ATTIC]) => check(quote(l.map((x) => ({ ...x, proposalId: id })), { id, ...over }));
  it('add up only what can be told, split by status and rebates, and what the low ones need', () => {
    const cost = check(quote([ATTIC])).cost!.total;
    const rows = markReplaced([
      as(1, { contactId: 'a', customerPays: cost - 100, acceptedOn: '2026-11-22' }),
      as(2, { contactId: 'b', customerPays: cost + 100 }),
      as(3, { contactId: 'c', customerPays: 9000, programPays: 500, open: false }),
      as(4, { contactId: 'd' }, [line(0, 'Fiberglass', 'Adding R-30', 900)]),
      as(5, { contactId: 'e', review: { note: null, leftOut: true, reason: 'A test quote' } }),
    ]);
    const t = totalsOf(rows);
    expect(t.all).toMatchObject({ quotes: 4, below: 1, low: 1, ok: 1, unknown: 1 });
    expect(t.all.received).toBeCloseTo(2 * cost + 9500, 2);
    expect(t.all.compared).toBeCloseTo(2 * cost + 9500, 2);
    expect(t.all.cost).toBeCloseTo(3 * cost, 2);
    expect(t.all.left).toBeCloseTo(9500 - cost, 2);
    expect(t.all.needed).toBeCloseTo(2 * (cost / 0.6 - cost), 1);
    expect([t.sold.quotes, t.open.quotes, t.not_sold.quotes, t.with_rebates.quotes, t.without_rebates.quotes]).toEqual([1, 2, 1, 1, 3]);
    expect(t.leftOut).toBe(1);
    expect(t.reasons).toEqual([{ code: 'no_size', quotes: 1 }]);
  });
  it('what you receive holds the extras; what is for the work checked does not', () => {
    const t = totalsOf(markReplaced([as(1, {}, [ATTIC, line(1, 'Sales', 'New bath fan', 5000)])]));
    expect(t.all).toMatchObject({ received: 8000, compared: 3000, extras: 5000 });
    expect(t.all.leftShare).toBeCloseTo(t.all.left / 3000, 6);
  });
  it('a quote replaced by a newer one, or by the one sold, for the same customer and work counts once', () => {
    const rows = markReplaced([
      as(1, { date: '2026-11-01' }), as(2, { date: '2026-11-10' }),
      as(3, { contactId: 'z', date: '2026-11-20', open: true }), as(4, { contactId: 'z', date: '2026-11-10', acceptedOn: '2026-11-25' }),
      as(5, { date: '2026-10-01' }, [line(0, 'Closed Cell 2" LP', 'Rim joist 140LNFT', 700)]),
      as(6, { contactId: 'z', date: '2026-12-10' }),
      as(7, { address: '4 Other St', date: '2026-09-01' }),
    ]);
    expect(rows.filter((r) => r.replacedBy !== null).map((r) => [r.id, r.replacedBy])).toEqual([[1, 2], [3, 4]]);
    expect(totalsOf(rows)).toMatchObject({ replaced: 2, all: { quotes: 5 } });
  });
});

it('checks 5,000 quotes of six lines quickly', () => {
  const t0 = performance.now();
  const c = createCoster(seededBundle, DEFAULT_SETTINGS);
  const rows = Array.from({ length: 5000 }, (_, i) =>
    checkQuote(quote([0, 1, 2, 3, 4, 5].map((n) => line(n, n % 2 ? 'Closed Cell 2" LP' : 'Fiberglass', `Adding R-30 to the attic ${500 + ((i * 7 + n) % 1500)}SQFT`, 1000)), { id: i, contactId: String(i) }), c));
  totalsOf(markReplaced(rows));
  expect(performance.now() - t0).toBeLessThan(5000);
});

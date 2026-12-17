// The crew phone's Scope card with the customer's prices, as ServiceMinder's field ticket shows them
// (the owner's decision, Dec 2026): each line at its price, rebates as negative lines, a line a change
// order took off struck through at its price, each proposal's total, where it counts when it counts on
// another job, the card's total when it is the office's sold price; Koala's own signed quote's items and
// the price signed. A job cached before prices came shows its scope as before, with no amount.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { SoldScopeLine } from '@/lib/jobs/crew';
import type { SignedQuote, SoldPrices } from '@/lib/jobs/crewPrices';
import { SignedPriceCard, SoldScopeCard } from './SoldPrices';

const TODAY = '2026-12-11';
const line = (proposalId: number, kind: NonNullable<SoldScopeLine['kind']>, part: string, lineTotal: number, over: Partial<SoldScopeLine> = {}): SoldScopeLine => ({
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
  title: `Attic and crawl space`,
  serviceName: 'Residential Retrofit',
  servicePrice: 0,
  tax: 0,
  total,
  countedHere: true,
  countedOnDay: null,
  ...over,
});

const LINES: SoldScopeLine[] = [
  line(70001, 'work', 'Fiberglass', 2700, { description: 'Install fiberglass blown-in to R-49 1050SQFT' }),
  line(70001, 'work', 'Sales', 60, { description: 'Baffle attic space at the eaves' }),
  line(70001, 'work', 'Closed Cell 2" LP', 450, { quantity: 3, unitPrice: 150, description: 'Rim joist bays' }),
  line(70001, 'removed', 'Closed Cell 2" LP', 1200, { description: 'Closed cell foam on the crawl space walls 210SQFT' }),
  line(70001, 'money', 'R-30 Rebate', -1100),
  line(70001, 'money', 'Sales', -700, { description: 'Bonus Rebate (Valid Until 12/31)' }),
  line(70001, 'other', '', 300, { quantity: null }),
  line(70002, 'taken_off', 'Taken off: Closed Cell 2" LP', -1200, { takenOff: true, description: 'Customer removed the crawl space walls 210SQFT' }),
];
const PRICES: SoldPrices = { proposals: [head(70001, 2955, { tax: 45 }), head(70002, -1200, { sort: 2, title: 'Change order' })], countedOnJob: 2 };

const html = (el: Parameters<typeof renderToStaticMarkup>[0]) =>
  renderToStaticMarkup(el).replace(/<[^>]+>/g, ' ').replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ');

describe('SoldScopeCard with the customer\'s prices', () => {
  const out = renderToStaticMarkup(createElement(SoldScopeCard, { lines: LINES, prices: PRICES, today: TODAY }));
  const text = html(createElement(SoldScopeCard, { lines: LINES, prices: PRICES, today: TODAY }));

  it('shows each line at its price, rebates as negative lines, whole dollars', () => {
    expect(text).toContain('Fiberglass');
    expect(text).toContain('$2,700');
    expect(text).toContain('Baffle attic space at the eaves');
    expect(text).toContain('$60');
    expect(text).toContain('R-30 Rebate');
    expect(text).toContain('-$1,100');
    expect(text).toContain('Bonus Rebate (Valid Until 12/31)');
    expect(text).toContain('-$700');
    expect(text).not.toMatch(/\.00/);
  });

  it('says how much and the unit price when there is more than one', () => {
    expect(text).toContain('Closed Cell 2" LP $450 3 × $150 Rim joist bays');
  });

  it('strikes the line a change order took off, at its price, and shows the take-off at its amount', () => {
    expect(out).toMatch(/data-kind="removed"[^>]*>/);
    expect(text).toContain('Taken off by a change order');
    expect(text).toContain('Taken off: Closed Cell 2" LP');
    expect(text).toContain('-$1,200');
  });

  it('adds the tax, the items the office keeps off the card (their amount only) and each proposal\'s total', () => {
    expect(text).toContain('Other items $300');
    expect(text).toContain('Tax $45');
    expect(text).toMatch(/Total \$2,955/);
    expect(text).toMatch(/Total -\$1,200/);
    expect(out).toContain('data-testid="crew-proposal-total"');
  });

  it('gives the card\'s total when it is the office\'s sold price', () => {
    expect(text).toContain('Sold total $1,755');
    expect(out).toContain('data-testid="crew-sold-total"');
  });

  it('says where a proposal counts when it counts on another job, and gives no card total', () => {
    const t = html(
      createElement(SoldScopeCard, {
        lines: [line(70041, 'work', 'Fiberglass', 2700), line(70041, 'money', 'Rim Joist Rebate', -200)],
        prices: { proposals: [head(70041, 2500, { countedHere: false, countedOnDay: '2026-12-14' })], countedOnJob: 0 },
        today: TODAY,
      }),
    );
    expect(t).toContain('Total $2,500');
    expect(t).toContain('Counted on the job of Mon, Dec 14');
    expect(t).not.toContain('Sold total');
  });

  it('shows a proposal with no lines (priced on its service line alone) with its service line and total', () => {
    const t = html(
      createElement(SoldScopeCard, {
        lines: [line(70071, 'work', 'Fiberglass', 2700)],
        prices: {
          proposals: [head(70071, 2700), head(70072, 350, { sort: 1, title: 'Blower Door Test', serviceName: 'Blower Door Test', servicePrice: 350 })],
          countedOnJob: 2,
        },
        today: TODAY,
      }),
    );
    expect(t).toContain('Blower Door Test Bundled Blower Door Test $350 Total $350');
    expect(t).toContain('Sold total $3,050');
    // A sale with no lines at all.
    const only = html(createElement(SoldScopeCard, { lines: [], prices: { proposals: [head(70075, 2500, { serviceName: 'Attic Insulation', servicePrice: 2500 })], countedOnJob: 1 }, today: TODAY }));
    expect(only).toContain('Attic Insulation $2,500 Total $2,500');
  });

  it('gives no card total while the office reads the job\'s sold price as being read', () => {
    const t = html(
      createElement(SoldScopeCard, {
        lines: [line(70051, 'work', 'Fiberglass', 2700), line(70052, 'work', 'Closed Cell 2" LP', 1200)],
        prices: { proposals: [head(70051, 2700), head(70052, 1200)], countedOnJob: null },
        today: TODAY,
      }),
    );
    expect(t).toContain('Total $2,700');
    expect(t).toContain('Total $1,200');
    expect(t).not.toContain('Sold total');
  });

  it('a rebate under a part the office hides shows named, at its amount; only a hidden part of work is "Other items"', () => {
    const t = html(
      createElement(SoldScopeCard, {
        lines: [
          line(70022, 'work', 'Fiberglass', 2700),
          line(70022, 'money', 'Mass Save Incentive', -900, { description: 'Utility incentive for the attic' }),
          line(70022, 'money', 'Instant Savings', -250),
          line(70022, 'other', '', 300, { quantity: null }),
        ],
        prices: { proposals: [head(70022, 1850)], countedOnJob: 1 },
        today: TODAY,
      }),
    );
    expect(t).toContain('Mass Save Incentive -$900 Utility incentive for the attic');
    expect(t).toContain('Instant Savings -$250');
    expect(t).toContain('Other items $300');
  });

  it('shows a line\'s own discount, and how many at what price only when it makes the amount', () => {
    const t = html(
      createElement(SoldScopeCard, {
        lines: [
          line(70031, 'work', 'Bath Fan Vent', 250, { quantity: 2, unitPrice: 150, discount: 50 }),
          line(70031, 'work', 'Fiberglass', 2700, { quantity: 1050, unitPrice: 2.57, description: 'Attic 1050SQFT' }),
        ],
        prices: { proposals: [head(70031, 2950)], countedOnJob: 1 },
        today: TODAY,
      }),
    );
    expect(t).toContain('Bath Fan Vent $250 2 × $150, less $50');
    expect(t).not.toContain('2 × $150 ');
    expect(t).toContain('Fiberglass $2,700 1,050 sq ft Attic 1050SQFT');
    expect(t).not.toContain('× $2.57');
  });

  it('shows no total for a proposal whose total is the office\'s only, and says why', () => {
    const t = html(
      createElement(SoldScopeCard, {
        lines: [line(70091, 'work', 'Fiberglass', 2700), line(70091, 'money', 'R-30 Rebate', -1100), line(70092, 'work', 'Closed Cell 2" LP', 1200)],
        prices: { proposals: [head(70091, null, { totalOfficeOnly: true }), head(70092, 1200)], countedOnJob: 2 },
        today: TODAY,
      }),
    );
    expect(t).toContain('Total Not shown');
    expect(t).toContain('Some items on this proposal are for the office only, so its total is not shown here.');
    expect(t).toContain('Total $1,200');
    expect(t).not.toContain('Sold total');
    expect(t).not.toContain('Not known');
  });

  it('is the tech sheet\'s "Price and rebates", the rebates and the take-off in the leaf green of savings', () => {
    expect(text).toContain('Price and rebates');
    const amount = (a: string) => new RegExp(`<span[^>]*class="([^"]*)"[^>]*>${a.replace('$', '\\$')}</span>`).exec(out)?.[1] ?? '';
    expect(amount('-$1,100')).toContain('text-save');
    expect(amount('-$700')).toContain('text-save');
    expect(amount('$2,700')).not.toContain('text-save');
  });

  it('a job cached before prices came: its scope as before, no amount and no total', () => {
    const t = html(createElement(SoldScopeCard, { lines: [{ part: 'Fiberglass', quantity: 1, description: 'Install fiberglass blown-in to R-49 1050SQFT' }], today: TODAY }));
    expect(t).toContain('Fiberglass');
    expect(t).toContain('1,050 sq ft');
    expect(t).not.toMatch(/\$|Total/);
  });
});

describe("the tech sheet's short Price and rebates (summary)", () => {
  const short = (lines: SoldScopeLine[], prices: SoldPrices) => renderToStaticMarkup(createElement(SoldScopeCard, { lines, prices, today: TODAY, summary: true }));
  const txt = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/&quot;/g, '"').replace(/&#x27;|&rsquo;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ');
  /** The short part only (the lines folded under "Each line at its price" left out). */
  const sums = (out: string) => txt(out.slice(out.indexOf('data-testid="crew-price-summary"'), out.indexOf('data-testid="crew-sold-lines"')));

  it('each proposal: what the work and add-ons come to, each take-off and rebate by name, other items, tax, total; the card total', () => {
    const out = short(LINES, PRICES);
    const t = sums(out);
    // 2,700 + 60 + 450 + 1,200 (the walls the change order took off, as the proposal was sold).
    expect(t).toContain('Attic and crawl space Work and add-ons $4,410 R-30 Rebate -$1,100 Bonus Rebate (Valid Until 12/31) -$700 Other items $300 Tax $45 Total $2,955');
    expect(t).toContain('Change order Change order Taken off: Closed Cell 2" LP -$1,200 Total -$1,200');
    expect(t).toContain('Sold total $1,755');
    // They add up as the lines do: 4,410 - 1,100 - 700 + 300 + 45 = 2,955.
    expect(4410 - 1100 - 700 + 300 + 45).toBe(2955);
    // Short: never a line's words or how much.
    expect(t).not.toMatch(/Install fiberglass|Rim joist bays|3 × \$150/);
    expect(out).toMatch(/class="[^"]*text-save[^"]*"[^>]*>-\$1,100/);
  });

  it("a change order's note at an amount (money it takes off) is its own row by name, in the green of savings, never in the work and add-ons", () => {
    const note = line(70003, 'changed', 'Changed by a change order: Fiberglass', -300, { changed: true, quantity: null, unitPrice: null, description: 'R-38 in the attic instead of R-49' });
    const prices: SoldPrices = { proposals: [head(70001, 2700), head(70003, -300, { sort: 2, title: 'Change order' })], countedOnJob: 2 };
    const out = short([line(70001, 'work', 'Fiberglass', 2700), note], prices);
    const t = sums(out);
    expect(t).toContain('Change order Change order Changed by a change order: Fiberglass -$300 Total -$300');
    expect(t).not.toMatch(/Change order Change order Work and add-ons/);
    expect(out).toMatch(/class="[^"]*text-save[^"]*"[^>]*>-\$300/);
    // A change order that adds work too: the work at its own figure, the note's money beside it (never netted in).
    const both = sums(
      short([line(70001, 'work', 'Fiberglass', 2700), note, line(70003, 'work', 'Sales', 150, { description: 'Baffle the eaves' })], {
        ...prices,
        proposals: [head(70001, 2700), head(70003, -150, { sort: 2, title: 'Change order' })],
      }),
    );
    expect(both).toContain('Change order Change order Work and add-ons $150 Changed by a change order: Fiberglass -$300 Total -$150');
  });

  it('every line at its price is still there, folded under one tap, with no second set of totals to read', () => {
    const out = short(LINES, PRICES);
    const folded = out.slice(out.indexOf('<details'));
    expect(folded).not.toMatch(/^<details[^>]*\bopen\b/);
    expect(txt(folded)).toContain('Each line at its price');
    expect(txt(folded)).toContain('3 × $150');
    expect(txt(folded)).toContain('Install fiberglass blown-in to R-49 1050SQFT');
    expect(out.match(/data-testid="crew-proposal-total"/g)).toHaveLength(2);
    expect(out.match(/data-testid="crew-sold-total"/g)).toHaveLength(1);
    expect(folded.slice(folded.indexOf('</summary>'))).not.toContain('data-testid=');
  });

  it('a line with no amount: its sums say "Not known", never the sum of the rest', () => {
    const unknown: SoldScopeLine = { ...line(70051, 'work', 'Baffles', 0, { description: 'eaves' }), unitPrice: null, lineTotal: null };
    const t = sums(short([line(70051, 'work', 'Fiberglass', 1000, { description: 'Blow attic' }), unknown], { proposals: [head(70051, null)], countedOnJob: 1 }));
    expect(t).toContain('Work and add-ons Not known Total Not known');
    expect(t).not.toContain('$1,000');
  });

  it("keeps every state the full card has: a total for the office only, a proposal counted on another job's, a proposal priced on its service line", () => {
    const office = sums(short([line(70091, 'work', 'Fiberglass', 2700), line(70091, 'money', 'R-30 Rebate', -1100)], { proposals: [head(70091, null, { totalOfficeOnly: true })], countedOnJob: 1 }));
    expect(office).toContain('Work and add-ons $2,700 R-30 Rebate -$1,100 Total Not shown');
    expect(office).toContain('Some items on this proposal are for the office only, so its total is not shown here.');
    const elsewhere = sums(short([line(70041, 'work', 'Fiberglass', 2700)], { proposals: [head(70041, 2700, { countedHere: false, countedOnDay: '2026-12-14' })], countedOnJob: 0 }));
    expect(elsewhere).toContain('Counted on the job of Mon, Dec 14');
    expect(elsewhere).not.toContain('Sold total');
    const service = sums(short([], { proposals: [head(70075, 2500, { serviceName: 'Attic Insulation', servicePrice: 2500 })], countedOnJob: 1 }));
    expect(service).toContain('Work and add-ons $2,500 Total $2,500');
  });
});

describe('SignedPriceCard', () => {
  const quote: SignedQuote = {
    tier: 'better',
    label: 'Attic to R-49',
    items: [
      { kind: 'work', area: 'Attic', description: 'Cellulose to R-49 (13 in), 1,000 sq ft', price: 3900 },
      { kind: 'travel', area: null, description: 'Travel and setup', price: 1080 },
      { kind: 'adjustment', area: null, description: 'Price adjustment', price: -200 },
    ],
    price: 4780,
  };

  it('shows the option signed, each item at its price, the adjustment negative, and the price signed', () => {
    const t = html(createElement(SignedPriceCard, { quote }));
    expect(t).toContain('Attic to R-49');
    expect(t).toContain('Attic');
    expect(t).toContain('Cellulose to R-49 (13 in), 1,000 sq ft $3,900');
    expect(t).toContain('Travel and setup $1,080');
    expect(t).toContain('Price adjustment -$200');
    expect(t).toContain('Signed for $4,780');
    expect(t).not.toMatch(/cost|margin/i);
  });

  it('is the tech sheet\'s "Price and rebates" (or "Koala quote" beside what was sold in ServiceMinder), the adjustment in the green of savings', () => {
    expect(html(createElement(SignedPriceCard, { quote }))).toContain('Price and rebates What the customer signed for');
    expect(html(createElement(SignedPriceCard, { quote, title: 'Koala quote' }))).toContain('Koala quote What the customer signed for');
    expect(renderToStaticMarkup(createElement(SignedPriceCard, { quote }))).toMatch(/<span[^>]*class="[^"]*text-save[^"]*"[^>]*>-\$200<\/span>/);
  });
});

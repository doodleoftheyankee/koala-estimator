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

  it('a job cached before prices came: its scope as before, no amount and no total', () => {
    const t = html(createElement(SoldScopeCard, { lines: [{ part: 'Fiberglass', quantity: 1, description: 'Install fiberglass blown-in to R-49 1050SQFT' }], today: TODAY }));
    expect(t).toContain('Fiberglass');
    expect(t).toContain('1,050 sq ft');
    expect(t).not.toMatch(/\$|Total/);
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
});

// The Costs card on a job's page (owner and office): the office-entered costs, the job's revenue and
// its gross margin. For a job sold in ServiceMinder the revenue is what the business earns: what the
// customer pays plus the rebates the rebate program pays (the owner's decision, 2026-12-23), with a
// short note saying so. A quote signed in Koala is as before. Made-up numbers only.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { costsRevenue, moneyUnread, type JobMoney } from '@/lib/proposals/rebates';
import { CostsCard } from './CostsCard';

const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;|&#39;/g, "'").replace(/\s+/g, ' ');
type Costs = { material: number | null; labor: number | null; other: number | null; total: number | null };
const costs: Costs = { material: 1800, labor: 1000, other: 200, total: 3000 };
const money = (customerPays: number | null, programPays: number | null, revenue: number | null, partOnly = false, salesTax = 0): JobMoney => ({ customerPays, programPays, salesTax: customerPays === null ? null : salesTax, revenue, partOnly });
const render = (signed: number | null, m: JobMoney | null, c: Costs = costs, payer = 'Energize Delaware') => text(renderToStaticMarkup(<CostsCard costs={c} revenue={costsRevenue(signed, m)} payer={payer} />));

describe('costsRevenue: the revenue the Costs card counts', () => {
  it("a job sold in ServiceMinder: the job's revenue, and how much of it the program pays", () => {
    expect(costsRevenue(null, money(4510, 3500, 8010))).toEqual({ revenue: 8010, programPays: 3500, salesTax: 0, notKnown: false, unread: null });
    expect(costsRevenue(null, money(1300, 0, 1300))).toEqual({ revenue: 1300, programPays: 0, salesTax: 0, notKnown: false, unread: null });
  });

  it('a price signed in Koala stays the revenue, whatever ServiceMinder says', () => {
    expect(costsRevenue(5200, money(4510, 3500, 8010))).toEqual({ revenue: 5200, programPays: 0, salesTax: 0, notKnown: false, unread: null });
    expect(costsRevenue(5200, null)).toEqual({ revenue: 5200, programPays: 0, salesTax: 0, notKnown: false, unread: null });
  });

  it('no revenue built on a total that is not known, or known only in part', () => {
    expect(costsRevenue(null, money(null, null, null))).toEqual({ revenue: null, programPays: 0, salesTax: 0, notKnown: false, unread: null });
    expect(costsRevenue(null, money(1200, 300, null, true))).toEqual({ revenue: null, programPays: 0, salesTax: 0, notKnown: true, unread: null });
    expect(costsRevenue(null, null)).toEqual({ revenue: null, programPays: 0, salesTax: 0, notKnown: false, unread: null });
  });
});

describe('CostsCard', () => {
  it("the owner's sample: revenue $8,010 and the margin on it, with \"Includes $3,500 that Energize Delaware pays.\"", () => {
    const t = render(null, money(4510, 3500, 8010));
    expect(t).toContain('Revenue $8,010');
    expect(t).toContain('Gross margin $5,010.00 (62.5%)');
    expect(t).toContain('Includes $3,500 that Energize Delaware pays.');
    // Never the customer's total passed off as the revenue.
    expect(t).not.toContain('Revenue $4,510');
  });

  it('a revenue with cents shows its cents, so it matches "Job revenue" on the page and the Jobs figures, and the card adds up', () => {
    // The fourth review: the customer pays 1,804.93 and the program 118.99. The card printed
    // "Revenue $1,924" beside "Includes $118.99" and a margin worked out on 1,923.92.
    const t = render(null, money(1804.93, 118.99, 1923.92), { material: 500, labor: 300, other: null, total: 800 });
    expect(t).toContain('Revenue $1,923.92');
    expect(t).not.toContain('Revenue $1,924');
    expect(t).toContain('Includes $118.99 that Energize Delaware pays.');
    // Total cost plus margin is the revenue shown: 800.00 + 1,123.92 = 1,923.92.
    expect(t).toContain('Total $800.00');
    expect(t).toContain('Gross margin $1,123.92 (58.4%)');
    // A price signed in Koala with cents (none today: quotes are whole dollars) would show them too.
    expect(render(5200.5, null)).toContain('Revenue $5,200.50');
  });

  it('nothing from the program: the customer total is the revenue, and no note', () => {
    const t = render(null, money(1300, 0, 1300), { material: 500, labor: 300, other: null, total: 800 });
    expect(t).toContain('Revenue $1,300');
    expect(t).toContain('Gross margin $500.00 (38.5%)');
    expect(t).not.toContain('Includes');
  });

  it('a quote signed in Koala: its price, as before, and no note', () => {
    const t = render(5200, money(4510, 3500, 8010));
    expect(t).toContain('Revenue $5,200');
    expect(t).toContain('Gross margin $2,200.00 (42.3%)');
    expect(t).not.toContain('Includes');
    expect(t).not.toContain('Energize Delaware');
  });

  it('a ServiceMinder total known only in part: "Not known yet", no margin, and why', () => {
    const t = render(null, money(1200, 300, null, true));
    expect(t).toContain('Revenue Not known yet');
    expect(t).toContain('Gross margin —');
    expect(t).toContain('ServiceMinder has not sent every line of this job’s proposals, so its revenue is not known yet.');
    expect(t).not.toContain('$1,500');
  });

  it('sales tax in the price: the card says the revenue leaves it out, and how much, so the numbers on the page add up', () => {
    // The Sold card above shows: Customer pays $4,224.50, Energize Delaware pays $3,500.00, sales tax $24.50, Job revenue $7,700.00.
    const t = render(null, money(4224.5, 3500, 7700, false, 24.5));
    expect(t).toContain('Revenue $7,700');
    expect(t).toContain('Includes $3,500 that Energize Delaware pays.');
    expect(t).toContain('Sales tax of $24.50 in the customer’s price is left out: tax is not revenue.');
    // Tax and no rebate: the revenue is less than the sold price, and the card says why.
    const taxOnly = render(null, money(1060, 0, 1000, false, 60));
    expect(taxOnly).toContain('Revenue $1,000');
    expect(taxOnly).toContain('Sales tax of $60 in the customer’s price is left out: tax is not revenue.');
    expect(taxOnly).not.toContain('Includes');
    // Tax given back (the job of a change order that takes taxed work off).
    const back = render(null, money(-1060, 0, -1000, false, -60));
    expect(back).toContain('Revenue -$1,000');
    expect(back).toContain('Sales tax of $60 given back to the customer is left out: tax is not revenue.');
    expect(back).not.toContain('in the customer’s price');
  });

  it('no sales tax (Delaware has none): nothing is said about tax; nor for a price signed in Koala, nor for a revenue the card does not show', () => {
    expect(render(null, money(4510, 3500, 8010))).not.toMatch(/tax/i);
    expect(render(5200, money(1060, 0, 1000, false, 60))).not.toMatch(/tax/i);
    expect(render(null, money(1060, 300, null, true, 60))).not.toMatch(/sales tax/i);
  });

  it("a rebate counted on the customer's other job taken back on this one: the revenue is less by it, and the card says so", () => {
    const t = render(null, money(-950, -900, -1850), { material: null, labor: null, other: null, total: null });
    expect(t).toContain('Revenue -$1,850');
    expect(t).toContain('This takes off $900 of rebates that Energize Delaware no longer pays.');
    expect(t).not.toContain('Includes');
  });

  it("what the program pays could not be read: no revenue and no margin, said with the reason; never the customer's total passed off as the revenue", () => {
    const t = text(renderToStaticMarkup(<CostsCard costs={costs} revenue={costsRevenue(null, moneyUnread(4510), 'Could not find the function public.serviceminder_job_revenue(p_jobs) in the schema cache')} payer="Energize Delaware" />));
    expect(t).toContain('Revenue Not read');
    expect(t).toContain('Gross margin —');
    expect(t).toContain('Koala could not read what Energize Delaware pays for this job, so its revenue is not shown: Could not find the function public.serviceminder_job_revenue(p_jobs) in the schema cache');
    expect(t).not.toContain('$4,510');
  });

  it('a change order that may take back a rebate given on a proposal Koala has not the lines of: "Not known yet", no margin, and which proposal', () => {
    const waits: JobMoney = { customerPays: -950, programPays: null, salesTax: 0, revenue: null, partOnly: false, waitsFor: 681151 };
    const t = text(renderToStaticMarkup(<CostsCard costs={costs} revenue={costsRevenue(null, waits)} payer="Energize Delaware" />));
    expect(t).toContain('Revenue Not known yet');
    expect(t).toContain('A change order on this job may take back a rebate given on proposal #681151, and Koala does not have that proposal’s lines yet, so this job’s revenue is not known yet.');
    expect(t).not.toContain('ServiceMinder has not sent every line');
    expect(t).not.toContain('950');
  });

  it('no revenue or no costs yet: a dash, as before', () => {
    expect(render(null, null)).toContain('Revenue —');
    expect(render(null, null)).toContain('Gross margin —');
    const noCosts = render(null, money(4510, 3500, 8010), { material: null, labor: null, other: null, total: null });
    expect(noCosts).toContain('Revenue $8,010');
    expect(noCosts).toContain('Gross margin —');
    expect(noCosts).toContain('Total —');
  });

  it("uses the payer's name the owner typed, and cents when the amount has them", () => {
    const t = render(null, money(4510.5, 3500.25, 8010.75), costs, 'The utility program');
    expect(t).toContain('Includes $3,500.25 that The utility program pays.');
  });

  it('keeps saying where the costs come from and who sees them', () => {
    expect(render(null, null)).toContain('From invoices and payroll, entered per row below. Office and owner only.');
  });
});

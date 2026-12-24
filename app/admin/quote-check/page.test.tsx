// The three Quote check pages as the owner reads them, on made-up quotes: each figure and result, the
// words that must be there (overhead left out, today's costs, whose quotes), and the words the owner
// dropped, which must appear nowhere. Another role reads nothing.
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { seededBundle } from '@/lib/pricing/__fixtures__/seeded';
import { checkQuote, type QuoteInput } from '@/lib/quoteCheck/check';
import { createCoster } from '@/lib/quoteCheck/cost';
import { wordsHash } from '@/lib/quoteCheck/read';
import { markReplaced } from '@/lib/quoteCheck/totals';
import { DEFAULT_SETTINGS } from '@/lib/quoteCheck/types';

const state = vi.hoisted(() => ({ role: 'owner', loads: 0, quotes: [] as unknown[] }));
vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: () => {}, push: () => {} }),
  usePathname: () => '/admin/quote-check',
  notFound: () => {
    throw new Error('not found');
  },
}));
vi.mock('@/lib/server/auth', () => ({
  getSessionProfile: async () => ({ role: state.role }),
  requireRole: async (...roles: string[]) => {
    if (!roles.includes(state.role)) throw new Error('no access');
    return { role: state.role };
  },
}));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({}) }));
vi.mock('@/lib/proposals/data', () => ({ loadRebateName: async () => ({ payer: 'Energize Delaware' }) }));
vi.mock('@/lib/quoteCheck/data', () => ({
  readQuotes: async () => [],
  loadQuotes: async (_db: unknown, want: { id?: number }) => {
    state.loads += 1;
    const all = state.quotes as Array<{ id: number }>;
    return { quotes: want.id ? all.filter((q) => q.id === want.id) : all, settings: DEFAULT_SETTINGS, guesses: ['The price of Made-up foam on Pricing.'], assumed: ['Every job is taken as moderately hard to reach.'], error: null };
  },
}));

const { default: ListPage } = await import('./page');
const { default: OnePage } = await import('./[id]/page');
const { default: PrintPage } = await import('./print/page');

const quote = (id: number, over: Partial<QuoteInput>, lines: Array<[string, string, number, ('program' | 'own')?]>): QuoteInput => ({
  id, customer: `Customer ${id}`, contactId: `C-${id}`, address: `${id} Made Up Lane`, date: '2026-12-01', statusText: 'Open', acceptedOn: null, open: true, title: null,
  customerPays: lines.reduce((a, l) => a + l[2], 0), tax: 0, programPays: lines.reduce((a, l) => a - (l[3] === 'program' ? l[2] : 0), 0), servicePrice: 0, linesRead: true,
  originalMissing: null, bundledWith: null, members: [], corrections: [], review: null,
  lines: lines.map(([part, description, total, reads], i) => ({ proposalId: id, lineNo: i, lineId: i + 1, part, description, notes: null, quantity: 1, total, reads: reads ?? null, changeOrder: false })),
  ...over,
});
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
const list = async (q: Record<string, string> = {}) => text(renderToStaticMarkup(await ListPage({ searchParams: Promise.resolve(q) })));
const one = async (id: string) => text(renderToStaticMarkup(await OnePage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) })));
const print = async () => text(renderToStaticMarkup(await PrintPage({ searchParams: Promise.resolve({}) })));

beforeEach(() => {
  state.role = 'owner';
  state.loads = 0;
  const coster = createCoster(seededBundle, DEFAULT_SETTINGS);
  state.quotes = markReplaced(
    [
      quote(1, {}, [['Fiberglass', 'Adding on average R-30 to existing. 1320SqFt total', 4100], ['R-30 Rebate', '', -1100, 'program'], ['Attic-Hatch Master', 'Hatch cover', 200]]),
      quote(2, {}, [['Insulation Removal and Disposal', 'Remove the old insulation 1380SQFT', 1200]]),
      quote(3, {}, [['Closed Cell 2" LP', 'High pressure spray foam. Installed to basement rim joists 140LNFT', 900]]),
      quote(4, {}, [['Cellulose', 'Several attic areas', 900]]),
    ].map((q) => checkQuote(q, coster)),
  );
});

describe('the Quote check pages', () => {
  it('list each quote with its result and what is left, and the totals over them', async () => {
    const t = await list();
    expect(t).toContain('Customer 2 Below job cost Open');
    expect(t).toContain('You receive $4,300. $200 of extras is left out of this check, so $4,100 is for the work checked. Job cost $1,813. Left $2,287 (55.8%).');
    expect(t).toContain('4 quotes checked. The dollars add up the 3 quotes Koala can tell.');
    expect(t).toContain('$200 of extras Koala has no cost for');
    expect(t).toContain('Overhead is not included, so what is left still has to pay for rent, office, insurance and advertising.');
    expect(t).toContain('today’s costs in Koala');
    expect(t).toContain('ServiceMinder does not tell Koala who wrote each one.');
    expect(t).toContain('The price of Made-up foam on Pricing.');
  });
  it('show the filtered quotes only, the totals staying on the whole period', async () => {
    const t = await list({ result: 'below' });
    expect(t).toContain('1 quote, newest first.');
    expect(t).not.toContain('Customer 1');
    expect(t).toContain('4 quotes checked.');
  });
  it('one quote: the customer’s part, the program’s part, the job cost, what is left, and the words each size was read from', async () => {
    const t = await one('1');
    for (const s of ['The customer pays $3,200.00', 'Energize Delaware pays you $1,100.00', 'You receive $4,300.00', 'Extras Koala has no cost for Their price and their cost are both left out. -$200.00', 'For the work checked $4,100.00', 'at $30 an hour', 'Job cost $1,813.10', 'Left $2,286.90 (55.8%)', 'Read from “1320SqFt” and “', 'Blown fiberglass bag (~28 lb): 39 bags'])
      expect(t).toContain(s);
  });
  it('one quote that says high pressure foam carries the note, and its rim joist height is said', async () => {
    const t = await one('3');
    expect(t).toContain('The quote says high pressure foam. Koala prices it at your kit cost.');
    expect(t).toMatch(/rim joist.*1 ft/i);
  });
  it('the print view has the totals, the note and every quote', async () => {
    const t = await print();
    expect(t).toContain('Overhead is not included');
    for (const id of [1, 2, 3, 4]) expect(t).toContain(`Customer ${id}`);
    expect(t).toContain('$200 of extras is left out of this check.');
    expect(t).toContain('$4,300 $4,100 $1,813 $2,287 55.8%');
  });
  it('the assumptions are on the list, the quote and the print view', async () => {
    for (const t of [await list(), await one('1'), await print()]) expect(t).toContain('Every job is taken as moderately hard to reach.');
  });
  it('a filter goes back to the quotes, not to the top of the page', async () => {
    const html = renderToStaticMarkup(await ListPage({ searchParams: Promise.resolve({}) }));
    expect(html).toContain('id="quotes"');
    for (const [h] of html.matchAll(/href="[^"]*(?:result|status|kind)=[^"]*"/g)) expect(h).toMatch(/#quotes"$/);
    expect(html).toMatch(/result=below#quotes/);
  });
  it('a quote leads back to the list the owner was on: the period, the filters, the page, at the quotes', async () => {
    const coster = createCoster(seededBundle, DEFAULT_SETTINGS);
    state.quotes = markReplaced(Array.from({ length: 60 }, (_, i) => checkQuote(quote(i + 1, {}, [['Insulation Removal and Disposal', 'Remove the old insulation 1380SQFT', 1200]]), coster)));
    const asked = { period: 'all', result: 'below', status: 'open', kind: 'removal', page: '2' };
    const html = renderToStaticMarkup(await ListPage({ searchParams: Promise.resolve(asked) }));
    const to = /href="\/admin\/quote-check\/5\?([^"]*)"/.exec(html)![1]!.replace(/&amp;/g, '&');
    expect(Object.fromEntries(new URLSearchParams(to))).toEqual(asked);
    const own = renderToStaticMarkup(await OnePage({ params: Promise.resolve({ id: '5' }), searchParams: Promise.resolve(Object.fromEntries(new URLSearchParams(to))) }));
    expect(own).toContain('href="/admin/quote-check?period=all&amp;result=below&amp;status=open&amp;kind=removal&amp;page=2#quotes"');
    expect(renderToStaticMarkup(await OnePage({ params: Promise.resolve({ id: '5' }), searchParams: Promise.resolve({}) }))).toContain('href="/admin/quote-check?period=90#quotes"');
  });
  it('a Low quote just under the share never shows the share itself: list, quote and print view', async () => {
    state.quotes = markReplaced([checkQuote(quote(1, {}, [['Fiberglass', 'Adding on average R-30 to existing. 1320SqFt total', 3020]]), createCoster(seededBundle, DEFAULT_SETTINGS))]);
    expect(await list()).toContain('Left $1,207 (39.9%).');
    expect(await one('1')).toContain('(39.9%)');
    expect(await print()).toContain('$1,207 39.9%');
  });
  it('the extras left out name the work written under Sales first, on screen and on paper', async () => {
    for (const t of [await list(), await print()]) expect(t).toContain('$200 of extras Koala has no cost for (work written under Sales, hatch covers, light covers, baffles and foam board) is left out of both sides.');
  });
  it('a Sales line a change order takes off asks how much work came off, with a form that has only a size', async () => {
    const q = quote(1, {}, [['Fiberglass', 'Adding R-30 to attic 1200SQFT', 2400], ['Sales', 'Customer removed some insulation', -700, 'own']]);
    q.lines[1]!.changeOrder = true;
    state.quotes = markReplaced([checkQuote(q, createCoster(seededBundle, DEFAULT_SETTINGS))]);
    const html = renderToStaticMarkup(await OnePage({ params: Promise.resolve({ id: '1' }), searchParams: Promise.resolve({}) }));
    expect(text(html)).toContain('Type 0 here if only the price changed.');
    const form = html.slice(html.lastIndexOf('<summary'));
    expect([form.includes('name="size"'), form.slice(0, form.indexOf('name="note"')).includes('name="added_r"')]).toEqual([true, false]);
  });
  it('the totals carry every column on a phone too: a block for each kind of quote', async () => {
    const html = renderToStaticMarkup(await ListPage({ searchParams: Promise.resolve({}) }));
    const block = text(html.slice(html.indexOf('data-total-block="all"')).split('data-total-block="sold"')[0]!);
    for (const s of ['How many 4', 'You receive', 'For the work checked', 'Job cost', 'Left', 'More needed']) expect(block).toContain(s);
  });
  it('an earlier Leave out on a quote that joined another is said on the list, the totals, the quote and the print view', async () => {
    state.quotes = markReplaced([checkQuote(quote(1, { members: [{ id: 9, via: 'bundled', counted: true, title: null, review: { note: null, leftOut: true, reason: 'why' } }] }, [['Fiberglass', 'Adding R-30 1320SqFt', 4100]]), createCoster(seededBundle, DEFAULT_SETTINGS))]);
    for (const t of [await list(), await one('1'), await print()]) expect(t).toContain('You left out quote 9 (why) before ServiceMinder joined it to this one.');
    expect(await list()).toContain('1 quote in these totals holds one you left out before');
  });
  it('every date is the day ServiceMinder gives, on the list, the quote, the print view and its period', async () => {
    for (const t of [await list(), await one('1'), await print()]) {
      expect(t).toContain('Dec 1, 2026');
      expect(t).not.toContain('Nov 30, 2026');
    }
    vi.useFakeTimers({ now: new Date('2026-12-23T17:00:00Z') });
    try {
      const t = text(renderToStaticMarkup(await PrintPage({ searchParams: Promise.resolve({ period: 'dates', from: '2026-12-01', through: '2026-12-22' }) })));
      expect(t).toMatch(/Quotes from Dec 1, 2026 to Dec 22, 2026 ?\. Printed Dec 23, 2026/);
    } finally {
      vi.useRealTimers();
    }
  });
  it('a replaced quote says so on its own page too', async () => {
    const rows = state.quotes as Array<{ id: number; replacedBy: number | null }>;
    rows.find((q) => q.id === 2)!.replacedBy = 3;
    const t = await one('2');
    expect(t).toContain('Replaced by 3');
    expect(t).toContain('Quote 3 is counted instead: the same customer has a sold or newer quote for the same kind of work. This one is not in the totals.');
    expect(await one('1')).not.toContain('Replaced by');
  });
  it('why Koala cannot tell names the part, and says how many more lines there are, on the list and the print view', async () => {
    state.quotes = markReplaced([checkQuote(quote(1, {}, [['Fiberglass', 'Adding R-30', 900], ['Closed Cell 3"', '', 900], ['Insulation Removal and Disposal', '', 900]]), createCoster(seededBundle, DEFAULT_SETTINGS))]);
    for (const t of [await list(), await print()]) {
      expect(t).toContain('Fiberglass: no size is written. 2 more lines could not be checked.');
      expect(t).not.toContain('on this line');
    }
    expect(await one('1')).toContain('Closed Cell 3": no size is written.');
  });
  it('the print view’s wide table can be slid by hand or by keyboard on a phone, and says so', async () => {
    const html = renderToStaticMarkup(await PrintPage({ searchParams: Promise.resolve({}) }));
    expect(html).toMatch(/<div(?=[^>]*tabindex="0")(?=[^>]*role="region")(?=[^>]*aria-label="Every quote of the period")[^>]*>/i);
    expect(text(html)).toContain('Slide the table sideways to see the dollars.');
  });
  it('a cost Koala knows is missing is said on the list, at the top of the quote, beside its money, on paper and by the totals', async () => {
    const q = quote(1, {}, [['Fiberglass', 'Remove existing insulation and adding R-49. 1200SQFT total', 4400]]);
    q.corrections = [{ proposalId: 1, lineKey: 'id:1', wordsHash: wordsHash(q.lines[0]!), size: 1200, unit: 'sqft', addedR: 49, inches: null }];
    state.quotes = markReplaced([checkQuote(q, createCoster(seededBundle, DEFAULT_SETTINGS))]);
    const missing = 'The cost of removing the old insulation is not in this check, so less is left than shown.';
    for (const t of [await list(), await print()]) {
      expect(t).toContain(missing);
      expect(t).toContain('1 quote in these totals lacks a cost Koala knows of');
    }
    const own = await one('1');
    expect(own.split(missing).length - 1).toBe(2);
    expect(own.indexOf(missing)).toBeLessThan(own.indexOf('You receive'));
  });
  it('the reason is on the list, on paper and at the top; what to type is only beside the form', async () => {
    const q = quote(1, {}, [['Fiberglass', 'Adding R-30 to attic 1200SQFT', 2400], ['Fiberglass', 'Now 1500SQFT total, adding R-30', 700]]);
    q.lines[1]!.changeOrder = true;
    q.lines[1]!.proposalId = 5;
    state.quotes = markReplaced([checkQuote(q, createCoster(seededBundle, DEFAULT_SETTINGS))]);
    for (const t of [await list(), await print()]) {
      expect(t).toContain('Koala cannot tell if a change order for $700.00 adds to the “Fiberglass” line for $2,400.00 or takes its place.');
      expect(t).not.toMatch(/type 0|save the size/i);
    }
    expect(await list()).toContain('Open the quote to answer.');
    const own = await one('1');
    expect(own.split('type 0 as the size on the “Fiberglass” line for $2,400.00').length - 1).toBe(1);
  });
  it('a discount on the whole job says how it is shared with the extras left out', async () => {
    state.quotes = markReplaced([checkQuote(quote(1, {}, [['Fiberglass', 'Adding on average R-30 to existing. 1320SqFt total', 3500], ['Sales', 'Garage shelving', 5000], ['Sales', '10% discount on the whole job', -850, 'own']]), createCoster(seededBundle, DEFAULT_SETTINGS))]);
    const t = await one('1');
    expect(t).toContain('For the work checked $3,150.00');
    expect(t).toContain('$350.00 comes off the work checked and $500.00 off the extras left out, by their prices.');
    expect(t).toContain('Their price, less their share of a discount on the whole job, and their cost are both left out.');
  });
  it('the driving row says how many people drive', async () => expect(await one('1')).toMatch(/Driving 1\.5 person-hours, 2 people, 20 minutes each way/));
  it('never use the words the owner dropped, nor a word about the person', async () => {
    const all = [await list(), await one('1'), await one('2'), await one('4'), await print()].join(' ');
    expect(all).not.toMatch(/profit|break-?even|Koala[’']s price|minimum|margin|underbid|estimator|too low/i);
  });
  it('are the owner’s alone: another role is turned away before anything is read', async () => {
    for (const role of ['office', 'estimator', 'crew']) {
      state.role = role;
      await expect(list()).rejects.toThrow('no access');
      await expect(one('1')).rejects.toThrow('no access');
      await expect(print()).rejects.toThrow('no access');
    }
    expect(state.loads).toBe(0);
  });
});

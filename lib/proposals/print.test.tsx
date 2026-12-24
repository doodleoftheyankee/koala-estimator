// The printed ServiceMinder proposal (app/jobs/[id]/proposal): its line model is the office's sold card's
// (app/jobs/[id]/SoldCard.tsx), the same data and the same numbers, row for row: two proposals, a change
// order's take-off, the rebates as minus, a total not known. What it leaves off the paper: a line
// ServiceMinder marks internal (and a total that counts one), an option the customer did not choose, and
// a proposal not sold on this job (said on the screen, never printed). Made-up customers only.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { JobSold, SoldEntry, SoldLine } from './data';
import { printMoney, printProposal, scopeKey, type PrintModel, type ScopeKind } from './print';
import { jobMoney } from './rebates';

vi.mock('server-only', () => ({}));
vi.mock('@/app/jobs/actions', () => ({ useProposal: async () => null, removeProposalChoice: async () => null }));
const { SoldCard } = await import('@/app/jobs/[id]/SoldCard');

const TODAY = '2026-12-08';

const SAMPLE: Array<[string, number, string | null]> = [
  ['Fiberglass', 2700, 'Install fiberglass blown-in to R-49 1050SQFT'],
  ['Insulation Removal and Disposal', 1600, 'Remove and dispose of the old attic insulation 1050SQFT'],
  ['Home Air Sealing', 1850, 'Seal the attic bypasses and top plates'],
  ['Sales', 60, 'Baffle attic space at the eaves'],
  ['Closed Cell 2" LP', 600, 'Closed cell foam on the basement rim joists 130LNFT'],
  ['Closed Cell 2" LP', 1200, 'Closed cell foam on the crawl space walls 210SQFT'],
  ['Air Seal Rebate', -900, '20% Reduction'],
  ['R-30 Rebate', -1100, null],
  ['Rim Joist Rebate', -200, null],
  ['Foundation Wall Rebate', -600, null],
  ['Sales', -700, 'Bonus Rebate (Valid Until 12/31)'],
];

const line = (lineNo: number, part: string, total: number | null, description: string | null, over: Partial<SoldLine> = {}): SoldLine => ({
  lineNo,
  part,
  description,
  notes: null,
  quantity: 1,
  unitPrice: total,
  total,
  internal: false,
  option: null,
  counted: true,
  ...over,
});

const entry = (over: Partial<SoldEntry> = {}): SoldEntry => ({
  id: 70001,
  contactId: '506',
  customer: 'Drew Sample',
  address: '11 Madeup Blvd, Sampleton',
  proposalDate: '2026-11-20',
  status: 'Accepted',
  acceptedOn: '2026-11-28',
  open: false,
  title: 'Attic, basement and crawl space',
  serviceName: 'Residential Retrofit',
  description: null,
  servicePrice: 0,
  tax: 0,
  total: 4510,
  changeOrderFor: null,
  bundleWith: null,
  linesRead: true,
  linesNote: null,
  gone: false,
  lines: SAMPLE.map(([part, total, description], i) => line(i, part, total, description)),
  clientUrl: 'https://example.com/p/70001',
  via: 'root',
  parentId: over.id ?? 70001,
  choiceId: null,
  inScope: true,
  inTotal: true,
  countedOn: null,
  overruledOn: null,
  ...over,
});

const sold = (over: Partial<JobSold> = {}): JobSold => ({
  entries: [entry()],
  unread: [],
  possible: [],
  also: [],
  noProposal: null,
  soldTotal: 4510,
  money: jobMoney({ sold_total: over.soldTotal === undefined ? 4510 : over.soldTotal }, over.linesRefused ?? null),
  moneyError: null,
  payer: 'Energize Delaware',
  rebateLines: new Map(),
  reading: false,
  linksReading: false,
  customerLinksReading: false,
  linksNotRead: false,
  customerLinksNotRead: false,
  linesRefused: null,
  notRead: null,
  countedOn: null,
  live: true,
  updating: true,
  error: null,
  ...over,
});

/** The sold card's rows as the office sees them: each proposal's rows (key: its data-line), and its total. */
function soldCard(s: JobSold) {
  const html = renderToStaticMarkup(<SoldCard jobId="00000000-0000-4000-8000-0000000000a1" sold={s} today={TODAY} />);
  const text = (h: string) => h.replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&amp;/g, '&').trim();
  const blocks = [...html.matchAll(/<article[^>]*data-proposal="(\d+)"[\s\S]*?<\/article>/g)].map((m) => ({
    id: Number(m[1]),
    rows: Object.fromEntries(
      [...m[0].matchAll(/<tr[^>]*data-line="([^"]+)"[^>]*>([\s\S]*?)<\/tr>/g)].map((r) => {
        const cells = [...r[2]!.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((c) => text(c[1]!));
        return [r[1]!, cells[cells.length - 1]!];
      }),
    ),
    total: text(/data-testid="proposal-total"[^>]*>([\s\S]*?)<\/td>/.exec(m[0])![1]!),
  }));
  const all = /data-testid="sold-total"[^>]*>([\s\S]*?)<\/p>/.exec(html);
  return { blocks, soldTotal: all ? text(all[1]!) : null };
}

/** The change order that takes the crawl space walls off whole (tests/sql/9j_..., A). */
const takeOff = () =>
  entry({
    id: 70005,
    via: 'change_order',
    parentId: 70001,
    changeOrderFor: 70001,
    title: 'Change order: no crawl space walls',
    total: -1200,
    lines: [line(0, 'Closed Cell 2" LP', -1200, 'Take off: closed cell foam on the crawl space walls 210SQFT')],
  });

/** Every number the print shows, by proposal and row, as it prints it. */
const printed = (m: PrintModel) => m.blocks.map((b) => ({ id: b.id, rows: Object.fromEntries(b.lines.map((l) => [l.key, printMoney(l.price)])), total: b.totalText }));

describe('the printed proposal: the sold card\'s numbers, row for row', () => {
  it('two proposals (ServiceMinder\'s and one the office added): each line at the sold card\'s price, each total, the sold price all told', () => {
    const garage = entry({ id: 70010, via: 'office', title: 'Garage attic: fiberglass', total: 1500, lines: [line(0, 'Fiberglass', 1500, 'Garage attic 600SQFT')], choiceId: '11111111-1111-4111-8111-1111111111c1' });
    const s = sold({ entries: [entry(), garage], soldTotal: 6010 });
    const m = printProposal(TODAY, s);
    const card = soldCard(s);
    expect(m.blocks.map((b) => b.id)).toEqual([70001, 70010]);
    for (const b of printed(m)) {
      const office = card.blocks.find((c) => c.id === b.id)!;
      for (const [key, shown] of Object.entries(b.rows)) expect(shown, `${b.id} ${key}`).toBe(office.rows[key]);
      expect(b.total).toBe(office.total);
    }
    // Every counted line of the sold card is on the paper (a $0.00 service line says nothing and is left off).
    expect(Object.keys(printed(m)[0]!.rows)).toEqual(SAMPLE.map((_, i) => `l${i}`));
    expect(m.totalText).toBe('$6,010.00');
    expect(card.soldTotal).toContain(m.totalText!);
    expect(m.showTotal).toBe(true);
  });

  it('the rebates print as minus, with no number and no marker; the work is numbered down the page, the drawing\'s numbers', () => {
    const m = printProposal(TODAY, sold());
    const lines = m.blocks[0]!.lines;
    expect(lines.filter((l) => l.kind === 'money').map((l) => [l.item, printMoney(l.price), l.n])).toEqual([
      ['Air Seal Rebate', '-$900.00', null],
      ['R-30 Rebate', '-$1,100.00', null],
      ['Rim Joist Rebate', '-$200.00', null],
      ['Foundation Wall Rebate', '-$600.00', null],
      ['Sales', '-$700.00', null],
    ]);
    expect(lines.filter((l) => l.kind === 'work').map((l) => [l.n, l.spot])).toEqual([
      [1, 'attic'],
      [2, 'attic'],
      [3, 'air_sealing'],
      [4, 'baffles'],
      [5, 'rim_joist'],
      [6, 'crawl_space'],
    ]);
    expect(m.markers.map((x) => x.n)).toEqual([1, 2, 3, 4, 5, 6]);
    // How much, from the line's words, as the crew reads it.
    expect(lines[0]!.quantity).toBe('1,050 sq ft');
    expect(lines[4]!.quantity).toBe('130 linear ft');
    expect(m.blocks[0]!.totalText).toBe('$4,510.00');
    // One proposal: its own total is the total; no second "all told" line.
    expect(m.showTotal).toBe(false);
  });

  it('a change order that takes the crawl space walls off: the walls crossed out at their price, the take-off at its amount, neither numbered nor on the house; the sold price as the card says', () => {
    const takeOff = entry({
      id: 70005,
      via: 'change_order',
      parentId: 70001,
      changeOrderFor: 70001,
      title: 'Change order: no crawl space walls',
      total: -1200,
      lines: [line(0, 'Closed Cell 2" LP', -1200, 'Take off: closed cell foam on the crawl space walls 210SQFT')],
    });
    const s = sold({ entries: [entry(), takeOff], soldTotal: 3310 });
    // What the crew's scope view reads (tests/sql/9j_serviceminder_proposal_print_kinds.test.sql, A).
    const m = printProposal(TODAY, s, kinds([70001, 5, 'removed'], [70005, 0, 'taken_off']));
    const card = soldCard(s);
    for (const b of printed(m)) {
      const office = card.blocks.find((c) => c.id === b.id)!;
      for (const [key, shown] of Object.entries(b.rows)) expect(shown, `${b.id} ${key}`).toBe(office.rows[key]);
      expect(b.total).toBe(office.total);
    }
    const walls = m.blocks[0]!.lines.find((l) => l.key === 'l5')!;
    expect([walls.struck, walls.n, walls.spot, printMoney(walls.price)]).toEqual([true, null, null, '$1,200.00']);
    const off = m.blocks[1]!.lines[0]!;
    expect([off.kind, off.n, printMoney(off.price)]).toEqual(['taken_off', null, '-$1,200.00']);
    expect(m.blocks[1]!.changeOrder).toBe(true);
    expect(m.markers.some((x) => x.spot === 'crawl_space')).toBe(false);
    expect(m.blocks[0]!.lines.filter((l) => l.n !== null).map((l) => l.n)).toEqual([1, 2, 3, 4, 5]);
    expect(m.totalText).toBe('$3,310.00');
    expect(card.soldTotal).toContain('$3,310.00');
  });

  it('a change order that only lowers a price (a money line, no line of the same amount) takes nothing off', () => {
    const cut = entry({ id: 70007, via: 'change_order', parentId: 70001, title: 'Change order: discount', total: -370, lines: [line(0, 'Home Air Sealing', -370, '20% Reduction')] });
    const m = printProposal(TODAY, sold({ entries: [entry(), cut], soldTotal: 4140 }));
    expect(m.blocks[0]!.lines.some((l) => l.struck)).toBe(false);
    expect(m.blocks[1]!.lines[0]!.kind).toBe('money');
  });

  it('a total not known prints "Not known", the proposal\'s and the sold price\'s', () => {
    const refused = entry({ id: 70010, via: 'office', title: 'Garage attic', total: null, lines: [], linesRead: false, linesNote: 'refused' });
    const s = sold({ entries: [entry(), refused], soldTotal: 4510, linesRefused: 70010 });
    const m = printProposal(TODAY, s);
    const card = soldCard(s);
    expect(m.blocks[1]!.totalText).toBe('Not known');
    expect(card.blocks.find((b) => b.id === 70010)!.total).toBe('Not known');
    expect(m.totalText).toBe('Not known');
    expect(m.blocks[1]!.linesMissing).toBe(true);
    // The sold price while a proposal on the job is still being read is not known either.
    expect(printProposal(TODAY, sold({ soldTotal: null, reading: true, entries: [entry(), entry({ id: 70010, via: 'office', total: 1500, lines: [line(0, 'Fiberglass', 1500, 'Garage attic 600SQFT')] })] })).totalText).toBe('Not known');
  });
});

describe('a proposal whose lines are not read: none of the lines Koala last read prints', () => {
  // ServiceMinder changed the proposal (accepted it, its status, tax or service) and the same update did
  // not read its lines again (over the update's budget, refused, or waiting a day after a refusal):
  // serviceminder_apply_proposals keeps the old lines but sets lines_read false and the total null.
  const changed = (over: Partial<SoldEntry> = {}) => entry({ linesRead: false, linesNote: null, total: null, ...over });

  it('its old lines are not printed: no row, no number, no marker, no legend; its total and the sold price "Not known"', () => {
    const m = printProposal(TODAY, sold({ entries: [changed()], soldTotal: null, reading: true }));
    const b = m.blocks[0]!;
    expect(b.lines).toEqual([]);
    expect([b.linesMissing, b.linesChanged, b.linesNote]).toEqual([true, true, null]);
    expect(b.totalText).toBe('Not known');
    expect(m.markers).toEqual([]);
    expect(m.legend).toEqual([]);
    expect(m.totalText).toBe('Not known');
    expect(m.complete).toBe(false);
    // Nothing of them anywhere in what the page prints from.
    expect(JSON.stringify(m)).not.toMatch(/Fiberglass|Air Seal|2700|Bonus Rebate/);
  });

  it('refused by ServiceMinder, or never read: the same, and the model says why', () => {
    const refused = printProposal(TODAY, sold({ entries: [changed({ linesNote: 'refused' })], soldTotal: null, linesRefused: 70001 })).blocks[0]!;
    expect([refused.lines.length, refused.linesMissing, refused.linesChanged, refused.linesNote]).toEqual([0, true, true, 'refused']);
    const never = printProposal(TODAY, sold({ entries: [changed({ lines: [] })], soldTotal: null, reading: true })).blocks[0]!;
    expect([never.lines.length, never.linesMissing, never.linesChanged]).toEqual([0, true, false]);
  });

  it('an internal line among the old ones holds nothing back: the total is "Not known", never "Not shown"', () => {
    const lines = [...entry().lines, line(11, 'Installer Labor', 640, 'Crew of 2', { internal: true })];
    const m = printProposal(TODAY, sold({ entries: [changed({ lines })], soldTotal: null, reading: true }));
    expect([m.blocks[0]!.totalText, m.officeOnly]).toEqual(['Not known', []]);
  });

  it('its service line, from the head ServiceMinder just sent, still prints at its price', () => {
    const m = printProposal(TODAY, sold({ entries: [changed({ servicePrice: 250, description: 'Attic hatch cover' })], soldTotal: null, reading: true }));
    expect(m.blocks[0]!.lines.map((l) => [l.key, printMoney(l.price)])).toEqual([['service', '$250.00']]);
  });
});

describe('each row is headed by what it is, as the crew\'s tech sheet heads it, with the ticket\'s part under it', () => {
  it('a line under "Sales" takes its spot\'s name or its words; two lines of one part take their places; a rebate under "Sales" its words', () => {
    const m = printProposal(TODAY, sold());
    const lines = m.blocks[0]!.lines;
    expect(lines.map((l) => [l.heading, l.ticketAs])).toEqual([
      ['Fiberglass', null],
      ['Insulation Removal and Disposal', null],
      ['Home Air Sealing', null],
      ['Baffles', 'Sales'],
      ['Rim joists', 'Closed Cell 2" LP'],
      ['Crawl space', 'Closed Cell 2" LP'],
      ['Air Seal Rebate', null],
      ['R-30 Rebate', null],
      ['Rim Joist Rebate', null],
      ['Foundation Wall Rebate', null],
      ['Bonus Rebate (Valid Until 12/31)', 'Sales'],
    ]);
    // Only the heading: the ticket's part, the words, the prices, the numbers and the order are as they were.
    expect(lines.map((l) => l.item)).toEqual(SAMPLE.map(([part]) => part));
    expect(lines.map((l) => printMoney(l.price))).toEqual(SAMPLE.map(([, total]) => printMoney(total)));
    expect(lines.filter((l) => l.n !== null).map((l) => l.n)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(lines[3]!.description).toBe('Baffle attic space at the eaves');
    // A heading that is the line's words says them once.
    expect(lines[10]!.description).toBeNull();
  });

  it('as the tech sheet: a line crossed out keeps its part, and a line left alone once its twin is crossed out keeps it too', () => {
    const m = printProposal(TODAY, sold({ entries: [entry(), takeOff()], soldTotal: 3310 }), kinds([70001, 5, 'removed'], [70005, 0, 'taken_off']));
    const lines = m.blocks[0]!.lines;
    expect([lines[4]!.heading, lines[4]!.ticketAs]).toEqual(['Closed Cell 2" LP', null]);
    expect([lines[5]!.heading, lines[5]!.struck]).toEqual(['Closed Cell 2" LP', true]);
  });
});

/** The crew's scope view's reading of some lines (crew_serviceminder_scope_view kind), as the print page reads it. */
const kinds = (...rows: Array<[number, number, ScopeKind]>) => new Map(rows.map(([id, lineNo, kind]) => [scopeKey(id, lineNo), kind]));
/** Which lines the paper crosses out, and how each change order's line prints. */
const struck = (m: PrintModel) => m.blocks.flatMap((b) => b.lines.filter((l) => l.struck).map((l) => `${b.id}:${l.key}`));
const coLines = (m: PrintModel) => m.blocks.filter((b) => b.changeOrder).flatMap((b) => b.lines.map((l) => `${b.id}:${l.key}:${l.kind}`));

describe('what a change order took off: the crew\'s scope view\'s reading, never a rule of the print\'s own', () => {
  const co = (id: number, lines: SoldLine[], over: Partial<SoldEntry> = {}) =>
    entry({ id, via: 'change_order', parentId: 70001, changeOrderFor: 70001, title: `Change order ${id}`, total: lines.reduce((t, l) => t + (l.total ?? 0), 0), lines, ...over });

  it('without the view\'s reading, nothing is crossed out: a take-off prints as the money line it is', () => {
    const s = sold({ entries: [entry(), takeOff()], soldTotal: 3310 });
    const m = printProposal(TODAY, s);
    expect(struck(m)).toEqual([]);
    expect(coLines(m)).toEqual(['70005:l0:money']);
    expect(m.markers.some((x) => x.spot === 'crawl_space')).toBe(true);
  });

  it('half the crawl space walls at the rim joists\' amount (B): the view removes no line, so neither is crossed out; the rim joists keep their number and marker', () => {
    const half = co(70005, [line(0, 'Closed Cell 2" LP', -600, 'Take off: half of the crawl space walls 105SQFT')]);
    const m = printProposal(TODAY, sold({ entries: [entry(), half], soldTotal: 3910 }), kinds([70005, 0, 'taken_off']));
    expect(struck(m)).toEqual([]);
    expect(coLines(m)).toEqual(['70005:l0:taken_off']);
    const rim = m.blocks[0]!.lines.find((l) => l.key === 'l4')!;
    expect([rim.n, rim.spot]).toEqual([5, 'rim_joist']);
    expect(m.markers.map((x) => `${x.n}:${x.spot}`)).toContain('5:rim_joist');
  });

  it('a courtesy credit, a utility rebate and a wordless Sales line at a line\'s exact amount (C, G, D): money, the work stays', () => {
    for (const [words, part, amount] of [
      ['Courtesy credit - air sealing at no charge', 'Home Air Sealing', -1850],
      ['Utility rebate: 100% of air sealing, paid by the program', 'Home Air Sealing', -1850],
      [null, 'Sales', -60],
    ] as const) {
      const credit = co(70005, [line(0, part, amount, words)]);
      const m = printProposal(TODAY, sold({ entries: [entry(), credit], soldTotal: 4510 + amount }), kinds([70005, 0, 'money']));
      expect(struck(m), `${part} ${words}`).toEqual([]);
      expect(coLines(m)).toEqual(['70005:l0:money']);
      expect(m.blocks[0]!.lines.filter((l) => l.kind === 'work').every((l) => l.n !== null)).toBe(true);
    }
  });

  it('a second change order takes off what the first one added (E): the first one\'s line is crossed out, with no number and no marker', () => {
    const vent = co(70005, [line(0, 'Bath Fan Vent', 250, 'Bath fan vent run to the outside')]);
    const off = co(70006, [line(0, 'Bath Fan Vent', -250, null)]);
    const m = printProposal(TODAY, sold({ entries: [entry(), vent, off], soldTotal: 4510 }), kinds([70005, 0, 'removed'], [70006, 0, 'taken_off']));
    expect(struck(m)).toEqual(['70005:l0']);
    expect(coLines(m)).toEqual(['70005:l0:work', '70006:l0:taken_off']);
    const added = m.blocks[1]!.lines[0]!;
    expect([added.n, added.spot]).toEqual([null, null]);
    expect(m.markers.some((x) => x.spot === 'bath_fan')).toBe(false);
    expect(m.legend.some((c) => /bath/i.test(c.label))).toBe(false);
  });

  it('two lines the take-off fits alike (F): neither is crossed out (Koala never guesses)', () => {
    const twin = entry({ lines: [line(0, 'Closed Cell 2" LP', 600, 'Closed cell foam on the basement rim joists 130LNFT'), line(1, 'Closed Cell 2" LP', 600, 'Closed cell foam on the crawl space walls 100SQFT')], total: 1200 });
    const off = co(70005, [line(0, 'Closed Cell 2" LP', -600, null)]);
    const m = printProposal(TODAY, sold({ entries: [twin, off], soldTotal: 600 }), kinds([70005, 0, 'taken_off']));
    expect(struck(m)).toEqual([]);
    expect(m.blocks[0]!.lines.map((l) => l.n)).toEqual([1, 2]);
  });

  it('a line the view reads as removed is crossed out at its price, whatever its words; the numbers close up', () => {
    const m = printProposal(TODAY, sold({ entries: [entry(), takeOff()], soldTotal: 3310 }), kinds([70001, 5, 'removed'], [70005, 0, 'taken_off']));
    const walls = m.blocks[0]!.lines.find((l) => l.key === 'l5')!;
    expect([walls.struck, walls.n, walls.spot, printMoney(walls.price)]).toEqual([true, null, null, '$1,200.00']);
    expect(m.blocks[0]!.lines.filter((l) => l.n !== null).map((l) => l.n)).toEqual([1, 2, 3, 4, 5]);
  });
});

describe('what never reaches the paper', () => {
  it("a line ServiceMinder marks internal (the crew's labor): not its words, hours, rate or amount, nor a total that counts it", () => {
    const labor = entry({
      id: 70006,
      via: 'change_order',
      parentId: 70001,
      title: 'Change order: bath fan vent',
      total: 890,
      lines: [
        line(0, 'Bath Fan Vent', 250, 'Bath fan vent run to the outside', { quantity: 2, unitPrice: 150 }),
        line(1, 'Installer Labor', 640, 'Crew of 2', { quantity: 16, unitPrice: 40, internal: true }),
      ],
    });
    const m = printProposal(TODAY, sold({ entries: [entry(), labor], soldTotal: 5400 }));
    const json = JSON.stringify(m);
    expect(json).not.toMatch(/Installer|Labor|Crew of 2|640|890|5400|5,400/);
    expect(m.blocks[1]!.lines.map((l) => [l.item, printMoney(l.price), l.quantity])).toEqual([['Bath Fan Vent', '$250.00', '2']]);
    expect(m.blocks[1]!.totalText).toBe('Not shown');
    expect(m.totalText).toBe('Not shown');
    expect(m.officeOnly).toEqual([70006]);
    // An internal line at $0.00 holds nothing back.
    const zero = entry({ id: 70006, via: 'change_order', parentId: 70001, total: 250, lines: [line(0, 'Bath Fan Vent', 250, 'Vent'), line(1, 'Note', 0, 'Crew note', { internal: true })] });
    expect(printProposal(TODAY, sold({ entries: [entry(), zero], soldTotal: 4760 })).totalText).toBe('$4,760.00');
  });

  it('an option the customer did not choose is left off (it is not in the total)', () => {
    const withOption = entry({ lines: [...entry().lines, line(11, 'Spray Foam Upgrade', 2200, 'Open cell foam instead', { option: 'Best', counted: false })] });
    const m = printProposal(TODAY, sold({ entries: [withOption] }));
    expect(m.blocks[0]!.lines.some((l) => l.item === 'Spray Foam Upgrade')).toBe(false);
  });

  it('a proposal not sold on this job is never printed: the screen says why, and where it counts', () => {
    const counted = entry({ id: 70010, via: 'office', inTotal: false, countedOn: { jobId: '00000000-0000-4000-8000-0000000000b2', day: '2026-12-20' } });
    const open = entry({ id: 70011, via: 'change_order', parentId: 70001, acceptedOn: null, status: 'Open', inTotal: false, title: 'Change order: hatch' });
    const m = printProposal(TODAY, sold({ entries: [entry(), counted, open], unread: [{ id: 70030, via: 'root', refused: false }] }));
    expect(m.blocks.map((b) => b.id)).toEqual([70001]);
    expect(m.left.map((l) => [l.id, l.why, l.jobId ?? null])).toEqual([
      [70010, 'Counted on the job of Sun, Dec 20: print it from that job.', '00000000-0000-4000-8000-0000000000b2'],
      [70011, 'Not accepted yet: not in the sold price.', null],
    ]);
    expect(m.unread.map((u) => u.id)).toEqual([70030]);
    expect(m.complete).toBe(false);
  });

  it('a job with no proposal sold on it prints nothing', () => {
    expect(printProposal(TODAY, sold({ entries: [], soldTotal: null })).blocks).toEqual([]);
    expect(printProposal(TODAY, sold({ entries: [entry({ inTotal: false, acceptedOn: null })], soldTotal: null })).blocks).toEqual([]);
  });
});

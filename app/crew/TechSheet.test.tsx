// The field tech sheet (app/crew/TechSheet.tsx) as it first paints: the band (logo, title, service and
// town, day and arrival), the house with a marker for each numbered line of work, the Job card, Price and
// rebates at the customer's prices, Load the truck ticked like the Load list, the Work order with its
// "done" boxes (never on a line a change order took off), Safety when the work calls for it; a Koala quote
// job with no $ but its Price card; a booking's parts; a job cached by an older app. Made-up jobs only.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { CrewArea, CrewJob, CrewJobBooking, SoldPrices, SoldScopeLine } from '@/lib/jobs/crew';
import { sheetJob, workItems, type WorkTicks } from '@/lib/jobs/techSheet';
import { alwaysBringLines, type Ticks } from '@/lib/jobs/loadList';
import { BLOWER_DOOR_ASSISTED, BLOWER_DOOR_TEST, LOGO_SRC, SPRAY_FOAM_RULE, TechSheetView } from './TechSheet';

const TODAY = '2026-12-10';
const JOB_ID = '00000000-0000-4000-8000-000000000001';

const priced = (proposalId: number, kind: NonNullable<SoldScopeLine['kind']>, part: string, lineTotal: number, description: string | null = null, over: Partial<SoldScopeLine> = {}): SoldScopeLine => ({
  part,
  quantity: 1,
  description,
  kind,
  proposalId,
  unitPrice: lineTotal,
  lineTotal,
  ...over,
});

const SOLD: SoldScopeLine[] = [
  priced(70001, 'work', 'Fiberglass', 2700, 'Install fiberglass blown-in to R-49 1050SQFT'),
  priced(70001, 'work', 'Home Air Sealing', 1850, 'Whole-home air sealing. Blower door assisted.'),
  priced(70001, 'work', 'Closed Cell 2" LP', 600, 'Closed cell foam on the basement rim joists 130LNFT'),
  priced(70001, 'removed', 'Closed Cell 2" LP', 1200, 'Closed cell foam on the crawl space walls 210SQFT'),
  priced(70001, 'work', 'Tax Credit Paperwork', 0, null),
  priced(70001, 'money', 'Air Seal Rebate', -900, '20% Reduction'),
  priced(70001, 'money', 'R-30 Rebate', -1100, null),
];
const PRICES: SoldPrices = {
  proposals: [{ proposalId: 70001, sort: 0, title: 'Attic, basement and crawl space', serviceName: 'Residential Retrofit', servicePrice: 0, tax: 0, total: 4350, countedHere: true, countedOnDay: null }],
  countedOnJob: 1,
};
const BOOKING: CrewJobBooking = {
  appointmentIds: ['00000000-0000-4000-8000-0000000000a1'],
  days: [TODAY],
  startsAt: '2026-12-10T13:15:00Z',
  durationMinutes: 480,
  durationText: '8 hours',
  timeframe: '8:00 AM - 9:00 AM',
  service: 'Residential Retrofit',
  parts: [{ name: 'Closed Cell 2" LP', count: 3 }, { name: 'Air Sealing', count: 1 }],
  notes: 'Ask how many attic access points there are.',
  flashMessage: null,
  customFields: [],
  flag: null,
};
const AREA: CrewArea = {
  areaId: '00000000-0000-4000-8000-000000000101',
  name: 'Main attic',
  jobType: 'attic',
  sqft: 1160,
  accessLevel: 'easy',
  removalNeeded: false,
  prepNotes: null,
  hazards: [],
  hazardDisposition: null,
  scope: [
    { product: 'fiberglass_blown', kind: 'material', description: 'Blown fiberglass to R-49', qty: 31.4, unit: 'bag', hours: null },
    { product: 'fiberglass_blown', kind: 'labor', description: 'Install fiberglass', qty: null, unit: null, hours: 9 },
  ],
};

function job(over: Partial<CrewJob> = {}): CrewJob {
  return {
    jobId: JOB_ID,
    status: 'scheduled',
    scheduledStart: TODAY,
    scheduledDays: 1,
    startedAt: null,
    completedAt: null,
    address: { street: '12 Sample Ct', city: 'Sampleton', zip: '19003', lat: null, lng: null },
    customer: { name: 'Kit Sample', phone: '(555) 010-0106' },
    signedTier: null,
    areas: [],
    actuals: [],
    verified: false,
    ...over,
  };
}

function render(j: CrewJob, opts: { ticks?: WorkTicks; dayTicks?: Ticks; blowerDoorTest?: boolean; equipment?: ReturnType<typeof alwaysBringLines>; today?: string; wide?: boolean } = {}) {
  return renderToStaticMarkup(
    createElement(TechSheetView, {
      job: j,
      jobs: [j],
      today: opts.today ?? TODAY,
      wide: opts.wide,
      ticks: opts.ticks ?? {},
      dayTicks: opts.dayTicks ?? {},
      equipment: opts.equipment ?? [],
      blowerDoorTest: opts.blowerDoorTest ?? false,
      onToggleWork: () => {},
      onToggleLoad: () => {},
    }),
  );
}
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&quot;/g, '"').replace(/&#x27;|&rsquo;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ');
/** What a screen reader reads of a piece of the page: its text without what is aria-hidden (the number badges). */
const spoken = (html: string) => text(html.replace(/<span aria-hidden="true"[^>]*>[^<]*<\/span>/g, '')).trim();
const attrs = (html: string, name: string) => [...html.matchAll(new RegExp(`${name}="([^"]*)"`, 'g'))].map((m) => m[1]!.replace(/&quot;/g, '"'));
/** The part of the page inside the element whose opening tag carries `marker` (to its matching close). */
function section(html: string, marker: string): string {
  const at = html.indexOf(marker);
  expect(at, marker).toBeGreaterThan(-1);
  const open = html.lastIndexOf('<', at);
  const tag = /^<([a-z]+)/.exec(html.slice(open))![1]!;
  let depth = 0;
  const re = new RegExp(`<${tag}[\\s>]|</${tag}>`, 'g');
  re.lastIndex = open;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    depth += m[0].startsWith('</') ? -1 : 1;
    if (depth === 0) return html.slice(open, m.index + m[0].length);
  }
  throw new Error('unclosed');
}

describe('the tech sheet of a job sold in ServiceMinder', () => {
  const j = job({ soldScope: SOLD, soldPrices: PRICES, booking: BOOKING });
  const html = render(j);
  const t = text(html);

  it('heads it with the logo, "Install sheet", the service and the town, the day and the arrival', () => {
    const band = text(section(html, 'data-testid="sheet-band"'));
    expect(html).toMatch(new RegExp(`<img[^>]*src="${LOGO_SRC}"[^>]*alt="Koala Insulation"|<img[^>]*alt="Koala Insulation"[^>]*src="${LOGO_SRC}"`));
    expect(band).toContain('Install sheet');
    expect(band).toContain('Residential Retrofit, Sampleton');
    expect(band).toContain('Today');
    expect(band).toContain('Arrive 8:15 AM');
    expect(band).toContain('Window 8:00 AM - 9:00 AM');
  });

  it('puts a marker on the house for each line of work with a spot, numbered like the work order', () => {
    const markers = attrs(section(html, 'data-testid="house-drawing"'), 'data-marker');
    const rows = [...section(html, 'data-testid="work-order"').matchAll(/<li[^>]*data-n="(\d+)"[^>]*data-spot="([^"]*)"[^>]*>/g)].map((m) => ({ n: m[1]!, spot: m[2]!, struck: m[0].includes('data-struck') }));
    // The lines to do numbered 1 to 4 with no gap: the line a change order took off has no number.
    expect(rows.map((r) => r.n)).toEqual(['1', '2', '3', '4']);
    expect(rows.some((r) => r.struck)).toBe(false);
    expect(markers).toEqual(rows.filter((r) => r.spot && !r.struck).map((r) => r.n));
    expect(markers).toEqual(['1', '2', '3']);
    // The legend: every line still to do, the one off the drawing outlined.
    expect(attrs(section(html, 'aria-label="Where the work is"'), 'data-legend')).toEqual(['1', '2', '3', '4']);
    expect(text(section(html, 'aria-label="Where the work is"'))).toContain('Tax Credit Paperwork (not on the drawing)');
    // Each chip reads its numbers aloud, one number or several: the legend is what ties them to the house.
    const chips = [...section(html, 'aria-label="Where the work is"').matchAll(/<li[\s\S]*?<\/li>/g)].map((m) => spoken(m[0]));
    expect(chips).toEqual(['1: Attic insulation', '2: Air sealing', '3: Rim joists', '4: Tax Credit Paperwork (not on the drawing)']);
  });

  it('the band is a section named by its heading, never a second banner beside the Back bar', () => {
    const band = section(html, 'data-testid="sheet-band"');
    expect(band).toMatch(/^<section[^>]*aria-labelledby="sheet-title"/);
    expect(band).toMatch(/<h1[^>]*id="sheet-title"[^>]*>Install sheet<\/h1>/);
    expect(html).not.toMatch(/<header\b/);
  });

  it('names a spot once in the legend, with the numbers of every line on it', () => {
    const two = render(job({ soldScope: [priced(1, 'work', 'Fiberglass', 2700, 'Blown-in fiberglass in the attic'), priced(1, 'work', 'Insulation Removal and Disposal', 1600, 'Remove the old attic insulation'), priced(1, 'work', 'Home Air Sealing', 1850, null)], soldPrices: { ...PRICES, proposals: [{ ...PRICES.proposals[0]!, proposalId: 1 }] } }));
    const legend = section(two, 'aria-label="Where the work is"');
    expect(attrs(legend, 'data-legend')).toEqual(['1,2', '3']);
    // Taking the old insulation out is not insulating: the chip of both says the place.
    expect(spoken(section(legend, 'data-legend="1,2"'))).toBe('1 and 2: Attic');
    expect(text(legend).match(/Attic/g)).toHaveLength(1);
    const both = render(job({ soldScope: [priced(1, 'work', 'Fiberglass', 2700, 'Blown-in fiberglass in the attic'), priced(1, 'work', 'Attic Insulation', 900, 'Blow R-49 cellulose over the attic floor')], soldPrices: { ...PRICES, proposals: [{ ...PRICES.proposals[0]!, proposalId: 1 }] } }));
    expect(spoken(section(section(both, 'aria-label="Where the work is"'), 'data-legend="1,2"'))).toBe('1 and 2: Attic insulation');
  });

  it("names the attic's chip \"Attic insulation\" only when every line on it insulates the attic: never removal, duct sealing or other work there", () => {
    const chips = (soldScope: SoldScopeLine[]) =>
      [...section(render(job({ soldScope, soldPrices: { ...PRICES, proposals: [{ ...PRICES.proposals[0]!, proposalId: 1 }] } })), 'aria-label="Where the work is"').matchAll(/<li[\s\S]*?<\/li>/g)].map((m) => spoken(m[0]));
    expect(chips([priced(1, 'work', 'Insulation Removal', 1600, 'Remove and dispose of the old attic insulation')])).toEqual(['1: Attic']);
    expect(chips([priced(1, 'work', 'Duct Sealing', 400, 'Seal ducts in attic with mastic')])).toEqual(['1: Attic']);
    expect(chips([priced(1, 'work', 'Rodent Proofing', 400, 'Seal entry points in attic')])).toEqual(['1: Attic']);
    expect(chips([priced(1, 'work', 'Attic Prep & Vacuum', 400, null)])).toEqual(['1: Attic']);
    expect(chips([priced(1, 'work', 'Chimney Flashing Seal', 400, 'Seal chimney chase in attic')])).toEqual(['1: Attic']);
    expect(chips([priced(1, 'work', 'Fiberglass', 2700, 'Blown-in fiberglass in the attic')])).toEqual(['1: Attic insulation']);
  });

  it('a spot of many lines: a run of numbers as one badge, the numbers wrapping in a column of their own beside the place name', () => {
    const attic = Array.from({ length: 12 }, (_, k) => priced(1, 'work', `Fiberglass zone ${k + 1}`, 100, `Blown fiberglass in the attic, zone ${k + 1}`));
    const many = render(
      job({
        soldScope: [...attic, priced(1, 'work', 'Home Air Sealing', 100, 'Seal the attic bypasses'), priced(1, 'work', 'Fiberglass zone 13', 100, 'Blown fiberglass in the attic, zone 13')],
        soldPrices: { ...PRICES, proposals: [{ ...PRICES.proposals[0]!, proposalId: 1 }] },
      }),
    );
    const legend = section(many, 'aria-label="Where the work is"');
    expect(attrs(legend, 'data-legend')).toEqual(['1,2,3,4,5,6,7,8,9,10,11,12,14', '13']);
    const chip = section(legend, 'data-legend="1,2,3,4,5,6,7,8,9,10,11,12,14"');
    // Two badges, not thirteen: 1–12, then 14.
    expect([...chip.matchAll(/<span aria-hidden="true"[^>]*>([^<]*)<\/span>/g)].map((m) => m[1])).toEqual(['1–12', '14']);
    expect(spoken(chip)).toBe('1 to 12 and 14: Attic insulation');
    // The numbers wrap in a column of their own, never wider than four badges; the name has the rest of the chip.
    const numbers = /<span class="([^"]*)"[^>]*data-legend-numbers/.exec(chip)![1]!;
    expect(numbers).toMatch(/\bflex-wrap\b/);
    expect(numbers).toMatch(/\bmax-w-\[/);
    // A chip that wraps keeps soft corners (a pill on one row): never a circle around a stacked name.
    expect(/^<li class="([^"]*)"/.exec(chip)![1]).toMatch(/\brounded-sheet\b/);
    expect(/^<li class="([^"]*)"/.exec(chip)![1]).not.toMatch(/\brounded-full\b/);
  });

  it('the work order: each line with its words, how much and its price; a done box on each line to do', () => {
    const wo = section(html, 'data-testid="work-order"');
    expect(text(wo)).toContain('1 Fiberglass Install fiberglass blown-in to R-49 1050SQFT 1,050 sq ft $2,700');
    expect(text(wo)).toContain('0 of 4 done');
    expect(attrs(wo, 'aria-label').filter((a) => a.startsWith('Done: '))).toEqual(['Done: 1. Fiberglass', 'Done: 2. Home Air Sealing', 'Done: 3. Closed Cell 2" LP', 'Done: 4. Tax Credit Paperwork']);
  });

  it('crosses out the line a change order took off, at its price, with no box to tick and no number: a grey struck mark in its place', () => {
    const row = section(html, 'data-struck="true"');
    expect(row).toContain('line-through');
    expect(text(row)).toContain('Taken off by a change order');
    expect(text(row)).toContain('$1,200');
    expect(row).not.toContain('role="checkbox"');
    expect(row).not.toMatch(/data-n=/);
    expect(row).toContain('data-struck-mark');
    expect(row).not.toMatch(/<span aria-hidden="true"[^>]*>\d+<\/span>/);
  });

  it("a change order's take-off line is the line it took off, said once: never a second crossed-out line, and the numbers run on without a gap (review round 4)", () => {
    const takeOff = priced(70005, 'taken_off', 'Taken off: Closed Cell 2" LP', -1200, 'Take off: closed cell foam on the crawl space walls 210SQFT', { takenOff: true });
    const h = render(
      job({
        soldScope: [...SOLD, takeOff, priced(70006, 'work', 'Bath Fan Vent', 250, 'Bath fan vent run to the outside')],
        soldPrices: { ...PRICES, proposals: [...PRICES.proposals, { ...PRICES.proposals[0]!, proposalId: 70005, sort: 2, title: 'Change order', total: -1200 }, { ...PRICES.proposals[0]!, proposalId: 70006, sort: 2, title: 'Change order', total: 250 }] },
      }),
    );
    const wo = section(h, 'data-testid="work-order"');
    const rows = [...wo.matchAll(/<li[^>]*data-kind="([^"]*)"[^>]*>/g)].map((m) => ({ n: /data-n="(\d+)"/.exec(m[0])?.[1] ?? '-', kind: m[1]! }));
    expect(rows.map((r) => `${r.n} ${r.kind}`)).toEqual(['1 work', '2 work', '3 work', '- removed', '4 work', '5 work']);
    expect(text(wo).match(/crawl space walls/g)).toHaveLength(1);
    expect(text(wo)).not.toContain('Taken off: Closed Cell');
    expect(text(wo)).toContain('0 of 5 done');
    expect(attrs(section(h, 'data-testid="house-drawing"'), 'data-marker')).toEqual(['1', '2', '3', '5']);
    // Price and rebates keeps the take-off's money.
    expect(text(section(h, 'aria-labelledby="sold-scope-title"'))).toContain('-$1,200');
  });

  it("crosses out the taken-off line's amount too: never the hi-vis chip of work still to do", () => {
    const chips = [...section(html, 'data-struck="true"').matchAll(/<span class="([^"]*)"[^>]*data-chip="qty"[^>]*>([^<]*)</g)];
    expect(chips.map((c) => c[2])).toEqual(['210 sq ft']);
    expect(chips[0]![1]).toMatch(/\bline-through\b/);
    expect(chips[0]![1]).toMatch(/\btext-ink-3\b/);
    expect(chips[0]![1]).not.toMatch(/\bbg-hivis-wash\b/);
    // A line still to do keeps its hi-vis chip.
    expect(/<span class="([^"]*)"[^>]*data-chip="qty"/.exec(section(html, 'data-n="1"'))![1]).toMatch(/\bbg-hivis-wash\b/);
  });

  it('shows the ticks the phone keeps', () => {
    const [first] = workItems(j);
    const ticked = render(j, { ticks: { [first!.key]: true } });
    expect(section(ticked, 'data-n="1"')).toMatch(/role="checkbox" aria-checked="true"/);
    expect(section(ticked, 'data-n="2"')).toMatch(/role="checkbox" aria-checked="false"/);
    expect(text(ticked)).toContain('1 of 4 done');
  });

  it('Price and rebates: the customer\'s prices as the crew saw them before, rebates as minus', () => {
    const card = text(section(html, 'aria-labelledby="sold-scope-title"'));
    expect(card).toContain('Price and rebates');
    expect(card).toContain('Air Seal Rebate -$900');
    expect(card).toContain('R-30 Rebate -$1,100');
    expect(card).toContain('Total $4,350');
  });

  it("Price and rebates is short: what the work and add-ons come to, each rebate, the total; every line at its price behind one tap", () => {
    const card = section(html, 'aria-labelledby="sold-scope-title"');
    const sums = section(card, 'data-testid="crew-price-summary"');
    expect(text(sums)).toContain('Work and add-ons $6,350');
    expect(text(sums)).toContain('Air Seal Rebate -$900');
    expect(text(sums)).toContain('R-30 Rebate -$1,100');
    expect(text(sums)).toContain('Total $4,350');
    // The lines' words are on the work order: not in the summary.
    expect(text(sums)).not.toContain('Install fiberglass');
    expect(sums).toMatch(/text-save[^>]*>-\$900/);
    // Every line at its price, as before, folded away.
    const lines = section(card, 'data-testid="crew-sold-lines"');
    expect(lines.startsWith('<details')).toBe(true);
    expect(lines).not.toMatch(/<details[^>]*\bopen\b/);
    expect(text(lines)).toContain('Install fiberglass blown-in to R-49 1050SQFT');
    expect([...card.matchAll(/data-testid="crew-proposal-total"/g)]).toHaveLength(1);
  });

  it('Job: when, the address, the service, the customer, Directions and Call, and what to ask on arrival', () => {
    const card = text(section(html, 'data-testid="sheet-job"'));
    expect(card).toContain('Arrive Today at 8:15 AM Arrival window 8:00 AM - 9:00 AM');
    expect(card).toContain('Address 12 Sample Ct Sampleton 19003');
    expect(card).toContain('Service Residential Retrofit');
    expect(card).toContain('Directions');
    expect(card).toContain('Call Kit');
    expect(card).toContain('Ask on arrival Ask how many attic access points there are.');
  });

  it('Directions and Call: side by side only where each has room, else one above the other; a long first name is cut short inside its button, never past it', () => {
    const long = render(job({ customer: { name: 'Bartholomewalexanderson Sample', phone: '(555) 010-0106' } }));
    const row = section(long, 'data-testid="sheet-contact"');
    expect(/^<div class="([^"]*)"/.exec(row)![1]).toMatch(/\bflex-wrap\b/);
    const buttons = [...row.matchAll(/<a [^>]*class="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)];
    expect(buttons.map((b) => text(b[2]!).trim())).toEqual(['Directions', 'Call Bartholomewalexanderson']);
    for (const [, cls, inner] of buttons) {
      // It shrinks to its share and wraps under the other below 12rem each.
      expect(cls).toMatch(/\bmin-w-0\b/);
      expect(cls).toMatch(/\bbasis-48\b/);
      expect(cls).toMatch(/\bmin-h-12\b/);
      // Its words on one line, cut short with "…" when they do not fit (the whole name is still its name).
      expect(inner).toMatch(/<span class="min-w-0 truncate">/);
    }
  });

  it('Safety: spray foam, and the blower door the air sealing uses', () => {
    const card = text(section(html, 'data-testid="safety"'));
    expect(card).toContain(`Spray foam ${SPRAY_FOAM_RULE}`);
    expect(card).toContain(`Blower door ${BLOWER_DOOR_ASSISTED}`);
  });

  it("Load the truck: no Koala quote, so the ticket's work and how much of it, from the ticket; no price, no ticks", () => {
    const card = section(html, 'data-testid="load-truck"');
    const t = text(card);
    expect(t).toContain('Fiberglass 1,050 sq ft');
    expect(t).toContain('Home Air Sealing');
    expect(t).toContain('Closed Cell 2" LP 130 linear ft');
    expect(t).toContain('Tax Credit Paperwork');
    // Not the crawl space walls a change order took off, nor the booking's part names.
    expect(t).not.toContain('210');
    expect(card).not.toContain('aria-label="Parts"');
    expect(t).not.toContain('×3');
    expect(t).toContain('From the ticket. Check amounts on site.');
    expect(t).not.toContain('From the estimate');
    expect(t).not.toMatch(/\$/);
    expect(card).not.toContain('role="checkbox"');
  });

  it('Load the truck: nothing sold and no quote, the parts of the booking for the day, from the booking', () => {
    const booked = job({ booking: BOOKING });
    const t = text(section(render(booked), 'data-testid="load-truck"'));
    expect(t).toContain('The parts the booking lists for today. The booking gives no amounts.');
    expect(t).toContain('Closed Cell 2" LP');
    expect(t).toContain('From the booking. Check amounts on site.');
    expect(t).not.toContain('From the estimate');
  });

  it("a change order's words beside a line: a note under it, no number, no box, no marker", () => {
    const j2 = job({
      soldScope: [...SOLD, priced(70005, 'changed', 'Changed by a change order: Fiberglass', 0, 'R-38 in the attic instead of R-49', { changed: true })],
      soldPrices: { ...PRICES, proposals: [...PRICES.proposals, { ...PRICES.proposals[0]!, proposalId: 70005, sort: 2, title: 'Change order', total: 0 }] },
    });
    const h = render(j2);
    const row = section(h, 'data-n="1"');
    expect(text(section(row, 'data-change-note'))).toContain('Changed by a change order R-38 in the attic instead of R-49');
    expect([...section(h, 'data-testid="work-order"').matchAll(/role="checkbox"/g)]).toHaveLength(4);
    expect(attrs(section(h, 'data-testid="house-drawing"'), 'data-marker')).toEqual(['1', '2', '3']);
    expect(text(h)).toContain('0 of 4 done');
  });

  it("a line under the ticket's catch-all part is titled by what it is, says what the ticket calls it, and its box is named by it", () => {
    const h = render(job({ soldScope: [priced(1, 'work', 'Sales', 140, 'Vent two bath fans to the back soffit through insulated duct.'), priced(1, 'work', 'Sales', 120, 'Baffle the attic space at the eaves.')], soldPrices: { ...PRICES, proposals: [{ ...PRICES.proposals[0]!, proposalId: 1 }] } }));
    const wo = section(h, 'data-testid="work-order"');
    expect(text(section(wo, 'data-n="1"'))).toContain('Bath fans On the ticket as Sales');
    expect(attrs(wo, 'aria-label').filter((a) => a.startsWith('Done: '))).toEqual(['Done: 1. Bath fans', 'Done: 2. Baffles']);
    // No area heading over them: the lines are the h2's next level.
    expect(wo).toMatch(/<h3[^>]*>Bath fans<\/h3>/);
    expect(wo).not.toContain('<h4');
  });

  it('desktop: the work order comes first in the page as on the screen (left), then the job; a phone has the job first', () => {
    const at = (h: string, id: string) => h.indexOf(`data-testid="${id}"`);
    expect(at(html, 'sheet-job')).toBeLessThan(at(html, 'work-order'));
    const wide = render(j, { wide: true });
    expect(at(wide, 'work-order')).toBeLessThan(at(wide, 'sheet-job'));
    expect(at(wide, 'safety')).toBeLessThan(at(wide, 'sheet-job'));
  });

  it("the Job card's service is the crew's own booking's on a job of several bookings", () => {
    const other: CrewJobBooking = {
      ...BOOKING,
      service: 'Crew B Service',
      days: [TODAY, '2026-12-11'],
      perBooking: [
        { days: [TODAY], startsAt: null, durationMinutes: null, durationText: null, timeframe: null, service: 'Residential Retrofit', parts: [], notes: null, flashMessage: null, customFields: [] },
        { days: ['2026-12-11'], startsAt: null, durationMinutes: null, durationText: null, timeframe: null, service: 'Residential Retrofit', parts: [], notes: null, flashMessage: null, customFields: [] },
      ],
    };
    const t = text(render(job({ booking: other, scheduledDays: 2 })));
    expect(t).toContain('Service Residential Retrofit');
    expect(t).not.toContain('Crew B');
  });

  it('never a cost or a margin', () => {
    expect(t).not.toMatch(/cost|margin/i);
  });
});

describe("the tech sheet of a job on Koala's own quote", () => {
  const signedQuote = { tier: 'better', label: 'Attic to R-49', items: [{ kind: 'work', area: 'Main attic', description: 'Fiberglass to R-49, 1,160 sq ft', price: 2900 }], price: 2900 };
  const j = job({ areas: [AREA, { ...AREA, areaId: '00000000-0000-4000-8000-000000000102', name: 'Basement rim', jobType: 'rim_joist', scope: [{ product: 'ccsf', kind: 'material', description: 'Closed-cell foam 2 in', qty: 260, unit: 'board_ft', hours: null }] }], signedQuote });
  const html = render(j, { blowerDoorTest: true, equipment: alwaysBringLines(['Ladders']) });

  it('no $ anywhere but the Price card', () => {
    const card = section(html, 'aria-labelledby="signed-price-title"');
    expect(text(card)).toContain('Price and rebates');
    expect(text(card)).toContain('Signed for $2,900');
    expect(text(html.replace(card, ''))).not.toMatch(/\$/);
  });

  it('the work order is each product of each area, under the area', () => {
    const wo = text(section(html, 'data-testid="work-order"'));
    expect(wo).toContain('Main attic Attic · 1,160 sq ft · Easy access 1 Blown fiberglass Blown fiberglass to R-49 31.4 bags 9 person-hrs');
    expect(wo).toContain('Basement rim Rim joist · 1,160 sq ft · Easy access 2 Closed-cell spray foam');
    expect(attrs(section(html, 'data-testid="house-drawing"'), 'data-marker')).toEqual(['1', '2']);
  });

  it("Load the truck: this job's materials, each a box like the Load list's, and the always-bring list", () => {
    const card = section(html, 'data-testid="load-truck"');
    expect(text(card)).toContain('From the estimate. Check amounts on site.');
    expect(text(card)).toContain('Blown fiberglass to R-49');
    expect(text(card)).toContain('32 bags');
    expect(text(card)).toContain('260 board ft');
    expect([...card.matchAll(/role="checkbox"/g)]).toHaveLength(3);
    expect(text(card)).toContain('Always bring Ladders');
  });

  it('Load the truck: an always-bring line with a long unbroken word wraps inside its row, never cut off (review round 4)', () => {
    const slash = render(j, { equipment: alwaysBringLines(['Respirators/goggles/gloves/Tyvek/booties']) });
    const row = section(section(slash, 'data-testid="load-truck"'), 'data-equipment');
    expect(text(row)).toContain('Respirators/goggles/gloves/Tyvek/booties');
    const cls = /^<span class="([^"]*)"/.exec(row)![1]!;
    expect(cls).toMatch(/\[overflow-wrap:anywhere\]/);
    expect(cls).toMatch(/\bmin-w-0\b/);
  });

  it("says which day's Load list ticks the boxes are: today's, or the day's date as written", () => {
    expect(text(section(html, 'data-testid="load-truck"'))).toContain("A tick here is the Load list's tick for today.");
    const later = render(job({ areas: [AREA], scheduledStart: '2026-12-12' }));
    expect(text(section(later, 'data-testid="load-truck"'))).toContain("A tick here is the Load list's tick for Sat, Dec 12.");
  });

  it('Safety: spray foam for the rim joists, and the blower door test on the job', () => {
    const card = text(section(html, 'data-testid="safety"'));
    expect(card).toContain(SPRAY_FOAM_RULE);
    expect(card).toContain(BLOWER_DOOR_TEST);
  });
});

describe('a long word in an area name', () => {
  it("the Safety card's grid and its hazard titles wrap it, never widen the page", () => {
    const long = { ...AREA, name: 'Bonusroomkneewallsandatticoverthegaragenorthside', hazards: ['Vermiculite (possible asbestos)'] };
    const card = section(render(job({ areas: [long] })), 'data-testid="safety"');
    expect(card).toMatch(/class="[^"]*\bgrid-cols-1\b[^"]*\bsm:grid-cols-2\b/);
    expect(card).toMatch(/<span class="[^"]*\bmin-w-0\b[^"]*\[overflow-wrap:anywhere\][^"]*">Hazards: Bonusroomkneewallsandatticoverthegaragenorthside<\/span>/);
  });
});

describe('a job with nothing that calls for a rule', () => {
  it('has no Safety card, and no house when no line says where', () => {
    const html = render(job({ soldScope: [priced(1, 'work', 'Tax Credit Paperwork', 0)], soldPrices: { ...PRICES, proposals: [{ ...PRICES.proposals[0]!, proposalId: 1 }] } }));
    expect(html).not.toContain('data-testid="safety"');
    expect(html).not.toContain('data-testid="house-drawing"');
    expect(html).toContain('data-testid="work-order"');
  });
});

describe('a job whose lines land on no spot of the house (review round 5)', () => {
  it('has no drawing, so the work order never says its numbers match one', () => {
    const html = render(
      job({
        soldScope: [priced(1, 'work', 'Closed Cell 2" LP', 800, 'Closed cell foam 2 in average'), priced(1, 'work', 'Sales', 650, 'Install a dehumidifier')],
        soldPrices: { ...PRICES, proposals: [{ ...PRICES.proposals[0]!, proposalId: 1, total: 1450 }] },
      }),
    );
    expect(html).not.toContain('data-testid="house-drawing"');
    expect(html).not.toContain('Where the work is');
    const wo = section(html, 'data-testid="work-order"');
    expect(attrs(wo, 'data-n')).toEqual(['1', '2']);
    expect(text(wo)).toContain('Tick each item as it is done.');
    expect(text(wo)).not.toMatch(/drawing/i);
    // With a drawing, as before.
    expect(text(section(render(job({ soldScope: SOLD, soldPrices: PRICES })), 'data-testid="work-order"'))).toContain('Tick each item as it is done. The numbers match the drawing.');
  });
});

describe('the Job card of a job with no booked start (review round 5)', () => {
  const fact = (html: string, label: string) => {
    const m = new RegExp(`<dt[^>]*>${label}</dt><dd[^>]*>([\\s\\S]*?)</dd>`).exec(section(html, 'data-testid="sheet-job"'));
    return m ? text(m[1]!).trim() : null;
  };
  it('a completed job on Koala\'s quote: Arrive is the day it was planned for, never "Completed Today" above the Completed row', () => {
    const html = render(job({ areas: [AREA], status: 'completed', startedAt: '2026-12-10T13:00:00Z', completedAt: '2026-12-10T20:30:00Z' }));
    expect(fact(html, 'Arrive')).toBe('Today · 1 day');
    expect(fact(html, 'Completed')).toBe('Dec 10, 3:30 PM');
  });
  it('a job started with no date: no Arrive row, the Started row says when', () => {
    const html = render(job({ areas: [AREA], status: 'in_progress', scheduledStart: null, scheduledDays: null, startedAt: '2026-12-10T13:00:00Z' }));
    expect(fact(html, 'Arrive')).toBeNull();
    expect(fact(html, 'Started')).toBe('Dec 10, 8:00 AM');
  });
  it('a job with no date and not started: Arrive says it is not scheduled yet', () => {
    expect(fact(render(job({ areas: [AREA], scheduledStart: null, scheduledDays: null })), 'Arrive')).toBe('Not scheduled yet');
  });
});

describe('a job cached by an older app', () => {
  it('still opens: what it has, never failing on what it lacks', () => {
    const old = {
      jobId: JOB_ID,
      status: 'in_progress',
      scheduledStart: TODAY,
      scheduledDays: null,
      startedAt: '2026-12-10T13:20:00Z',
      completedAt: null,
      address: { street: '12 Sample Ct', city: 'Sampleton', zip: '19003', lat: null, lng: null },
      customer: { name: 'Kit Sample', phone: null },
      signedTier: 'better',
      areas: [{ ...AREA, hazards: undefined }],
      actuals: [],
      verified: false,
      soldScope: [{ part: 'Fiberglass', quantity: 1, description: 'Install fiberglass blown-in to R-49 1050SQFT' }],
    } as unknown as CrewJob;
    const html = render(sheetJob(old));
    const t = text(html);
    expect(t).toContain('Install sheet');
    expect(t).toContain('1 Fiberglass');
    expect(t).toContain('2 Blown fiberglass');
    expect(t).toContain('Not on this phone yet. They come with the next sync with signal.');
    expect(t).toContain('Started');
    expect(attrs(section(html, 'data-testid="house-drawing"'), 'data-marker')).toEqual(['1', '2']);
  });
});

describe('tap targets', () => {
  it('each done box is a 56 px button', () => {
    const html = render(job({ soldScope: SOLD, soldPrices: PRICES }));
    for (const tag of html.match(/<button[^>]*role="checkbox"[^>]*>/g) ?? []) expect(tag).toMatch(/\bh-14\b[^"]*\bw-14\b|\bw-14\b[^"]*\bh-14\b|min-h-14/);
  });
});

// The field tech sheet's model (lib/jobs/techSheet.ts): the work order from what was sold (ServiceMinder,
// at the customer's prices when the phone has them), from Koala's own quote (each area's products) or from
// the booking's parts; the drawing's markers numbered like the work order; the safety rules the work calls
// for; the "ask on arrival" lines; the header; the truck's load for the job, ticked like the Load list;
// the work-order ticks kept on the phone; and a job cached by an older app.
import { describe, expect, it } from 'vitest';
import type { CrewArea, CrewJob, CrewJobBooking, SoldPrices, SoldScopeLine } from './crew';
import { dayLoadList } from './loadList';
import {
  askOnArrival,
  blowerDoorKit,
  isWorkDone,
  jobTruckLoad,
  numberRuns,
  readWorkTicks,
  runsInWords,
  safetyRules,
  sheetHeader,
  sheetJob,
  spotMarkers,
  staleWorkTickKeys,
  toggleWorkTick,
  workItems,
  workOrder,
  workProgress,
  workTicksKey,
} from './techSheet';

const TODAY = '2026-12-10';
const JOB_ID = '00000000-0000-4000-8000-000000000001';

const line = (part: string, description: string | null, over: Partial<SoldScopeLine> = {}): SoldScopeLine => ({ part, quantity: 1, description, ...over });
const priced = (proposalId: number, kind: NonNullable<SoldScopeLine['kind']>, part: string, lineTotal: number, description: string | null = null, over: Partial<SoldScopeLine> = {}) =>
  line(part, description, { kind, proposalId, unitPrice: lineTotal, lineTotal, ...over });

const SOLD: SoldScopeLine[] = [
  priced(70001, 'work', 'Fiberglass', 2700, 'Install fiberglass blown-in to R-49 1050SQFT'),
  priced(70001, 'work', 'Insulation Removal and Disposal', 1600, 'Remove and dispose of the old attic insulation 1050SQFT'),
  priced(70001, 'work', 'Home Air Sealing', 1850, 'Seal the attic bypasses and top plates'),
  priced(70001, 'work', 'Sales', 60, 'Baffle attic space at the eaves'),
  priced(70001, 'work', 'Closed Cell 2" LP', 600, 'Closed cell foam on the basement rim joists 130LNFT'),
  priced(70001, 'removed', 'Closed Cell 2" LP', 1200, 'Closed cell foam on the crawl space walls 210SQFT'),
  priced(70001, 'money', 'Air Seal Rebate', -900, '20% Reduction'),
  priced(70001, 'money', 'Sales', -700, 'Bonus Rebate (Valid Until 12/31)'),
  priced(70001, 'other', '', 300, null, { quantity: null }),
  priced(70005, 'taken_off', 'Taken off: Closed Cell 2" LP', -1200, 'Take off: closed cell foam on the crawl space walls 210SQFT', { takenOff: true }),
  priced(70006, 'work', 'Bath Fan Vent', 250, 'Bath fan vent run to the outside', { quantity: 2, unitPrice: 150, discount: 50 }),
];
const PRICES: SoldPrices = {
  proposals: [
    { proposalId: 70001, sort: 0, title: 'Attic, basement and crawl space', serviceName: 'Residential Retrofit', servicePrice: 0, tax: 0, total: 4510, countedHere: true, countedOnDay: null },
    { proposalId: 70005, sort: 2, title: 'Change order', serviceName: null, servicePrice: 0, tax: 0, total: -1200, countedHere: true, countedOnDay: null },
    { proposalId: 70006, sort: 2, title: 'Change order', serviceName: null, servicePrice: 0, tax: 0, total: null, totalOfficeOnly: true, countedHere: true, countedOnDay: null },
  ],
  countedOnJob: 3,
};

const BOOKING: CrewJobBooking = {
  appointmentIds: ['00000000-0000-4000-8000-0000000000a1'],
  days: [TODAY],
  startsAt: '2026-12-10T13:15:00Z',
  durationMinutes: 480,
  durationText: '8 hours',
  timeframe: '8:00 AM - 9:00 AM',
  service: 'Residential Retrofit',
  parts: [{ name: 'Air Sealing', count: 1 }],
  notes: 'Ask how many attic access points there are.\nParking in the drive.',
  flashMessage: 'Dog in yard - use the side gate',
  customFields: [{ label: 'Attic access', value: 'Pull-down stairs' }],
  flag: null,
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
    customer: { name: 'Drew Sample', phone: '(555) 010-0106' },
    signedTier: null,
    areas: [],
    actuals: [],
    verified: false,
    ...over,
  };
}

const AREA: CrewArea = {
  areaId: '00000000-0000-4000-8000-000000000101',
  name: 'Main attic',
  jobType: 'attic',
  sqft: 1160,
  accessLevel: 'moderate',
  removalNeeded: true,
  prepNotes: 'Cover the closet floor.',
  hazards: ['Knob and tube wiring'],
  hazardDisposition: 'Electrician cleared it.',
  scope: [
    { product: 'air_sealing', kind: 'labor', description: 'Air seal the attic floor', qty: null, unit: null, hours: 6 },
    { product: 'fiberglass_blown', kind: 'material', description: 'Blown fiberglass to R-49', qty: 31.4, unit: 'bag', hours: null },
    { product: 'fiberglass_blown', kind: 'labor', description: 'Install fiberglass', qty: null, unit: null, hours: 9 },
    { product: 'removal', kind: 'removal', description: 'Remove the old insulation', qty: null, unit: null, hours: 5 },
  ],
};
const RIM: CrewArea = {
  ...AREA,
  areaId: '00000000-0000-4000-8000-000000000102',
  name: 'Basement rim',
  jobType: 'rim_joist',
  sqft: 130,
  removalNeeded: false,
  prepNotes: null,
  hazards: [],
  hazardDisposition: null,
  scope: [{ product: 'ccsf', kind: 'material', description: 'Closed-cell foam 2 in', qty: 260, unit: 'board_ft', hours: null }],
};

describe('the work order from what was sold in ServiceMinder', () => {
  const items = workItems(job({ soldScope: SOLD, soldPrices: PRICES, booking: BOOKING }));

  it('numbers each line to do from 1 with no gap, never a rebate, an amount-only line or a line taken off; a take-off said once, on the line it took off (review round 4)', () => {
    expect(items.map((i) => `${i.n ?? '-'} ${i.title}`)).toEqual([
      '1 Fiberglass',
      '2 Insulation Removal and Disposal',
      '3 Home Air Sealing',
      '4 Baffles',
      '5 Closed Cell 2" LP',
      '- Closed Cell 2" LP',
      '6 Bath Fan Vent',
    ]);
    // The change order's own take-off line is the crawl space walls' line, crossed out: never a line of its own.
    expect(items.some((i) => i.kind === 'taken_off')).toBe(false);
    // The line under "Sales" says what the ticket calls it.
    expect(items[3]).toMatchObject({ title: 'Baffles', ticketAs: 'Sales', words: 'Baffle attic space at the eaves' });
  });

  it('gives each line its words, how much and the customer\'s price', () => {
    expect(items[0]).toMatchObject({ words: 'Install fiberglass blown-in to R-49 1050SQFT', chips: ['1,050 sq ft'], price: 2700, struck: false });
    expect(items[4]).toMatchObject({ chips: ['130 linear ft'], price: 600 });
    // A bare count reads as how many, like a booking's parts.
    expect(items[6]).toMatchObject({ chips: ['×2'], price: 250 });
  });

  it('crosses out what a change order took off: no number, never ticked, never on the drawing', () => {
    expect(items[5]).toMatchObject({ n: null, kind: 'removed', struck: true, spot: null, price: 1200 });
    const ticks = toggleWorkTick({}, items[5]!.key);
    expect(isWorkDone(ticks, items[5]!)).toBe(false);
    expect(workProgress(items, ticks)).toEqual({ done: 0, total: 6 });
  });

  it('puts each line on its spot of the house', () => {
    expect(items.map((i) => i.spot)).toEqual(['attic', 'attic', 'air_sealing', 'baffles', 'rim_joist', null, 'bath_fan']);
  });

  it('a marker per line on the drawing, numbered like the work order, two on one spot side by side', () => {
    expect(spotMarkers(items)).toEqual([
      { n: 1, spot: 'attic', slot: 0 },
      { n: 2, spot: 'attic', slot: 1 },
      { n: 3, spot: 'air_sealing', slot: 0 },
      { n: 4, spot: 'baffles', slot: 0 },
      { n: 5, spot: 'rim_joist', slot: 0 },
      { n: 6, spot: 'bath_fan', slot: 0 },
    ]);
  });

  it("a legend chip's numbers: a run of three or more as one, said aloud as a run; one or two each on its own", () => {
    const twelve = Array.from({ length: 12 }, (_, k) => k + 1);
    expect(numberRuns([...twelve, 14])).toEqual([{ from: 1, to: 12 }, { from: 14, to: 14 }]);
    expect(runsInWords(numberRuns([...twelve, 14]))).toBe('1 to 12 and 14');
    expect(numberRuns([1, 2])).toEqual([{ from: 1, to: 1 }, { from: 2, to: 2 }]);
    expect(runsInWords(numberRuns([1, 2]))).toBe('1 and 2');
    expect(runsInWords(numberRuns([3]))).toBe('3');
    expect(numberRuns([1, 3, 4, 5, 9])).toEqual([{ from: 1, to: 1 }, { from: 3, to: 5 }, { from: 9, to: 9 }]);
    expect(numberRuns([])).toEqual([]);
  });

  it('a job cached before prices came: the same lines, no amount; a take-off with no line of its own on the card, once, crossed out, with no number', () => {
    const older = workItems(job({ soldScope: [line('Fiberglass', 'Install fiberglass blown-in to R-49 1050SQFT'), line('Taken off: Closed Cell 2" LP', 'Crawl space walls 210SQFT', { takenOff: true })] }));
    expect(older.map((i) => [i.n, i.title, i.price, i.struck])).toEqual([
      [1, 'Fiberglass', null, false],
      [null, 'Taken off: Closed Cell 2" LP', null, true],
    ]);
  });

  it('a take-off goes on the line it took off: of two lines of its part, the one at its amount, else the one at its place; one taking part of a line off is a crossed-out line of its own, unnumbered (review round 4)', () => {
    const rim = priced(1, 'removed', 'Closed Cell 2" LP', 600, 'Closed cell foam on the basement rim joists 130LNFT');
    const crawl = priced(1, 'removed', 'Closed Cell 2" LP', 1200, 'Closed cell foam on the crawl space walls 210SQFT');
    const off = (amount: number, words: string) => priced(2, 'taken_off', 'Taken off: Closed Cell 2" LP', amount, words, { takenOff: true });
    const fiber = priced(1, 'work', 'Fiberglass', 2700, 'Attic 1050SQFT');
    // At its amount: the crawl space walls.
    const byAmount = workItems(job({ soldScope: [fiber, rim, crawl, off(-1200, 'Take off closed cell foam 210SQFT'), off(-600, 'Take off closed cell foam 130LNFT')] }));
    expect(byAmount.map((i) => [i.n, i.kind, i.words])).toEqual([
      [1, 'work', 'Attic 1050SQFT'],
      [null, 'removed', 'Closed cell foam on the basement rim joists 130LNFT'],
      [null, 'removed', 'Closed cell foam on the crawl space walls 210SQFT'],
    ]);
    // With no amount (an older copy), at the place it names.
    const unpriced = (l: SoldScopeLine): SoldScopeLine => ({ part: l.part, quantity: l.quantity, description: l.description, kind: l.kind, ...(l.takenOff ? { takenOff: true as const } : {}) });
    const byPlace = workItems(job({ soldScope: [rim, crawl, off(-1200, 'Take off: crawl space walls')].map(unpriced) }));
    expect(byPlace.map((i) => i.kind)).toEqual(['removed', 'removed']);
    // Part of a line taken off (the line still to do): the take-off once, crossed out, unnumbered; the numbers run on without a gap.
    const part = workItems(job({ soldScope: [priced(1, 'work', 'Closed Cell 2" LP', 1200, 'Crawl space walls 210SQFT'), off(-400, 'Take off 70SQFT'), fiber] }));
    expect(part.map((i) => [i.n, i.kind, i.struck])).toEqual([
      [1, 'work', false],
      [null, 'taken_off', true],
      [2, 'work', false],
    ]);
    expect(spotMarkers(part).map((m) => m.n)).toEqual([1, 2]);
    expect(workProgress(part, {})).toEqual({ done: 0, total: 2 });
  });

  it('a take-off of part of a line listed before the whole take-off of another: each said, the partial one never hidden on the line taken off whole (review round 5)', () => {
    const rim = priced(1, 'work', 'Closed Cell 2" LP', 600, 'Closed cell foam on the basement rim joists 130LNFT');
    const crawl = priced(1, 'removed', 'Closed Cell 2" LP', 1200, 'Closed cell foam on the crawl space walls 210SQFT');
    const off = (amount: number, words: string) => priced(2, 'taken_off', 'Taken off: Closed Cell 2" LP', amount, words, { takenOff: true });
    const partial = off(-200, 'Take off 40LNFT of the rim joists');
    const whole = off(-1200, 'Take off: closed cell foam on the crawl space walls 210SQFT');
    const prices: SoldPrices = {
      proposals: [
        { proposalId: 1, sort: 0, title: 'Basement', serviceName: null, servicePrice: 0, tax: 0, total: 600, countedHere: true, countedOnDay: null },
        { proposalId: 2, sort: 2, title: 'Change order', serviceName: null, servicePrice: 0, tax: 0, total: -1400, countedHere: true, countedOnDay: null },
      ],
      countedOnJob: 2,
    };
    const expected = [
      [1, 'work', 600, 'Closed cell foam on the basement rim joists 130LNFT'],
      [null, 'removed', 1200, 'Closed cell foam on the crawl space walls 210SQFT'],
      [null, 'taken_off', -200, 'Take off 40LNFT of the rim joists'],
    ];
    // Either order: the whole take-off is the crawl space walls' line, the partial one its own crossed-out line.
    for (const order of [[rim, crawl, partial, whole], [rim, crawl, whole, partial]]) {
      expect(workItems(job({ soldScope: order, soldPrices: prices })).map((i) => [i.n, i.kind, i.price, i.words])).toEqual(expected);
    }
    // The same on lines of one part with no place words: the take-off at its amount, never the lone removed line at another.
    const attic = [
      priced(1, 'removed', 'Attic', 1000, 'Blow R-49 fiberglass over the attic floor'),
      priced(1, 'work', 'Attic', 600, 'Air seal attic top plates'),
      priced(2, 'taken_off', 'Attic', -300, 'Reduce air sealing by half', { takenOff: true }),
      priced(2, 'taken_off', 'Attic', -1000, 'Remove the blown fiberglass', { takenOff: true }),
    ];
    expect(workItems(job({ soldScope: attic, soldPrices: prices })).map((i) => [i.n, i.kind, i.price])).toEqual([
      [null, 'removed', 1000],
      [1, 'work', 600],
      [null, 'taken_off', -300],
    ]);
    // A copy cached before prices (no amounts): the lone removed line of its part, as before.
    const bare = (l: SoldScopeLine): SoldScopeLine => ({ part: l.part, quantity: l.quantity, description: l.description, kind: l.kind, ...(l.takenOff ? { takenOff: true as const } : {}) });
    expect(workItems(job({ soldScope: [rim, crawl, whole].map(bare) })).map((i) => i.kind)).toEqual(['work', 'removed']);
  });

  it("a change order's words beside the work are a note under the line they change: never numbered, ticked or on the drawing", () => {
    const j = job({
      soldScope: [
        line('Fiberglass', 'Blow fiberglass in the attic to R-49 1050SQFT'),
        line('Changed by a change order: Fiberglass', 'R-38 in the attic instead of R-49, closed cell foam over the garage', { changed: true, kind: 'changed' }),
      ],
    });
    const items = workItems(j);
    expect(items.map((i) => [i.n, i.title, i.kind])).toEqual([[1, 'Fiberglass', 'work']]);
    expect(items[0]!.changes).toEqual([{ key: expect.any(String), title: 'Fiberglass', words: 'R-38 in the attic instead of R-49, closed cell foam over the garage' }]);
    expect(spotMarkers(items)).toEqual([{ n: 1, spot: 'attic', slot: 0 }]);
    expect(workProgress(items, {})).toEqual({ done: 0, total: 1 });
    // Its words are not work: no spray foam rule from them.
    expect(safetyRules(j, items, { blowerDoorTest: false }).sprayFoam).toBe(false);
    // An older copy with neither kind nor mark still says it in its part.
    expect(workItems(job({ soldScope: [line('Fiberglass', 'Attic'), line('Changed by a change order: Fiberglass', 'R-38 instead of R-49')] })).map((i) => i.title)).toEqual(['Fiberglass']);
  });

  it("a change order's words with no line on the card to go under: a note of the work order, not a line", () => {
    const groups = workOrder(job({ soldScope: [line('Changed by a change order: Garage Batts', 'R-38 instead of R-49 over the garage', { changed: true, kind: 'changed' })] }));
    expect(groups.flatMap((g) => g.items)).toEqual([]);
    expect(groups.flatMap((g) => g.notes)).toEqual([{ key: expect.any(String), title: 'Garage Batts', words: 'R-38 instead of R-49 over the garage' }]);
  });

  it('a proposal priced on its service line whose only lines are a rebate or an amount: its service is the work', () => {
    const svc = workItems(
      job({
        soldScope: [priced(2, 'money', 'Sales', -50, 'Bundle discount'), priced(2, 'other', '', 20, null, { quantity: null })],
        soldPrices: { proposals: [{ ...PRICES.proposals[0]!, proposalId: 2, title: 'Blower Door Test', serviceName: 'Blower Door Test', servicePrice: 350, total: 320 }], countedOnJob: 1 },
      }),
    );
    expect(svc.map((i) => [i.n, i.title, i.price])).toEqual([[1, 'Blower Door Test', 350]]);
  });

  it("a ticket's generic part (Sales) or a part on two lines is titled by what the line is, and says what the ticket calls it", () => {
    const named = workItems(
      job({
        soldScope: [
          priced(1, 'work', 'Sales', 140, 'Vent two bath fans to the back soffit through insulated duct.'),
          priced(1, 'work', 'Sales', 120, 'Baffle the attic space at the eaves for proper airflow.'),
          priced(1, 'work', 'Sales', 30, 'Weatherstrip the front door 2 sets'),
          priced(1, 'work', 'Closed Cell 2" LP', 600, 'Closed cell foam on the basement rim joists 130LNFT'),
          priced(1, 'work', 'Closed Cell 2" LP', 1200, 'Closed cell foam on the crawl space walls 210SQFT'),
          priced(1, 'work', 'Fiberglass', 2700, 'Attic 1050SQFT'),
        ],
      }),
    );
    expect(named.map((i) => [i.title, i.ticketAs])).toEqual([
      ['Bath fans', 'Sales'],
      ['Baffles', 'Sales'],
      ['Weatherstrip the front door', 'Sales'],
      ['Rim joists', 'Closed Cell 2" LP'],
      ['Crawl space', 'Closed Cell 2" LP'],
      ['Fiberglass', null],
    ]);
    // Two lines on one spot under a generic part: each by its own words.
    const twins = workItems(job({ soldScope: [line('Sales', 'Baffle the north eaves'), line('Sales', 'Baffle the south eaves')] }));
    expect(twins.map((i) => i.title)).toEqual(['Baffle the north eaves', 'Baffle the south eaves']);
  });

  it("a catch-all line takes its spot's name only when that name says what the work is; else its own words", () => {
    const titled = (words: string) => workItems(job({ soldScope: [line('Fiberglass', 'Install fiberglass blown-in to R-49 1050SQFT'), line('Sales', words)] })).map((i) => [i.title, i.ticketAs, i.spot]);
    expect(titled('Remove the old insulation from the attic')).toEqual([
      ['Fiberglass', null, 'attic'],
      ['Remove the old insulation from the attic', 'Sales', 'attic'],
    ]);
    expect(titled('Seal the attic ductwork with mastic')[1]).toEqual(['Seal the attic ductwork with mastic', 'Sales', 'attic']);
    expect(titled('Install a solar attic fan')[1]).toEqual(['Install a solar attic fan', 'Sales', 'attic']);
    expect(titled('Rodent cleanup and sanitize the attic')[1]).toEqual(['Rodent cleanup and sanitize the attic', 'Sales', 'attic']);
    expect(titled('Install a dehumidifier in the basement')[1]).toEqual(['Install a dehumidifier in the basement', 'Sales', null]);
    expect(titled('Seal the supply and return ducts in the basement')[1]).toEqual(['Seal the supply and return ducts in the basement', 'Sales', null]);
    expect(titled('Insulated crawl space access hatch cover')[1]).toEqual(['Insulated crawl space access hatch cover', 'Sales', 'crawl_space']);
    // The spot's name when it does say what the work is.
    expect(workItems(job({ soldScope: [line('Sales', 'Blow R-49 fiberglass in the attic 1000SQFT')] }))[0]).toMatchObject({ title: 'Attic insulation', ticketAs: 'Sales' });
    expect(workItems(job({ soldScope: [line('Sales', 'Air seal the attic floor')] }))[0]).toMatchObject({ title: 'Air sealing', ticketAs: 'Sales' });
    // Two lines of one part (the part says what): told apart by the place alone.
    const removal = workItems(
      job({ soldScope: [line('Insulation Removal and Disposal', 'Remove the old attic insulation 1050SQFT'), line('Insulation Removal and Disposal', 'Remove the old insulation over the garage 300SQFT')] }),
    );
    expect(removal.map((i) => [i.title, i.ticketAs])).toEqual([
      ['Attic', 'Insulation Removal and Disposal'],
      ['Garage', 'Insulation Removal and Disposal'],
    ]);
  });

  it('a catch-all line insulating the attic hatch, an attic vent fan, or a floor over the porch: never titled or marked as attic insulation or the bath fans (review round 4)', () => {
    const hatch = workItems(
      job({
        soldScope: [priced(7, 'work', 'Sales', 150, 'Insulate the attic hatch'), priced(7, 'work', 'Hatch Cover', 120, 'Zippered cover for the pull-down stairs')],
        soldPrices: { proposals: [{ ...PRICES.proposals[0]!, proposalId: 7 }], countedOnJob: 1 },
      }),
    );
    expect(hatch.map((i) => [i.n, i.title, i.ticketAs, i.spot, i.spotName])).toEqual([
      [1, 'Insulate the attic hatch', 'Sales', 'attic_stairs', null],
      [2, 'Hatch Cover', null, 'attic_stairs', 'Attic stairs'],
    ]);
    expect(spotMarkers(hatch)).toEqual([
      { n: 1, spot: 'attic_stairs', slot: 0 },
      { n: 2, spot: 'attic_stairs', slot: 1 },
    ]);
    const one = (words: string) => workItems(job({ soldScope: [priced(7, 'work', 'Sales', 650, words)] }))[0]!;
    expect(one('Install solar powered attic vent fan')).toMatchObject({ title: 'Install solar powered attic vent fan', ticketAs: 'Sales', spot: 'attic', spotName: null });
    expect(one('Wrap attic ducts with R-8 insulation')).toMatchObject({ title: 'Wrap attic ducts with R-8 insulation', ticketAs: 'Sales', spot: 'attic', spotName: null });
    expect(one('Blow cellulose into the floor over the porch')).toMatchObject({ title: 'Blow cellulose into the floor over the porch', ticketAs: 'Sales', spot: null, spotName: null });
    expect(spotMarkers([one('Blow cellulose into the floor over the porch')])).toEqual([]);
  });

  it("a change order's note about one of two lines of a part goes under the line it names; naming neither, under the work order", () => {
    const two = [
      priced(1, 'work', 'Closed Cell 2" LP', 600, 'Closed cell foam on the basement rim joists 130LNFT', { quantity: 130 }),
      priced(1, 'work', 'Closed Cell 2" LP', 1200, 'Closed cell foam on the crawl space walls 210SQFT', { quantity: 210 }),
    ];
    const note = priced(2, 'changed', 'Changed by a change order: Closed Cell 2" LP', -400, 'Crawl space walls 1 in instead of 2 in', { quantity: null, changed: true });
    const named = workOrder(job({ soldScope: [...two, note] }));
    expect(named.flatMap((g) => g.items).map((i) => [i.n, i.title, i.changes.map((c) => c.words)])).toEqual([
      [1, 'Rim joists', []],
      [2, 'Crawl space', ['Crawl space walls 1 in instead of 2 in']],
    ]);
    expect(named.flatMap((g) => g.notes)).toEqual([]);
    // A note that names neither line's place: the work order's note, never under the first line.
    const vague = workOrder(job({ soldScope: [...two, { ...note, description: '1 in instead of 2 in' }] }));
    expect(vague.flatMap((g) => g.items).map((i) => i.changes.length)).toEqual([0, 0]);
    expect(vague.flatMap((g) => g.notes).map((n) => n.words)).toEqual(['1 in instead of 2 in']);
    // One line of the part still to do (the other taken off): under it, as before.
    const one = workItems(job({ soldScope: [two[0]!, { ...two[1]!, kind: 'removed' }, { ...note, description: '1 in instead of 2 in' }] }));
    expect(one.map((i) => i.changes.length)).toEqual([1, 0]);
  });

  it('a proposal sold on its service line alone is a line of work at its price', () => {
    const svc = workItems(
      job({
        soldScope: [priced(70001, 'work', 'Fiberglass', 2700, 'Attic 800SQFT')],
        soldPrices: { proposals: [PRICES.proposals[0]!, { ...PRICES.proposals[0]!, proposalId: 70072, sort: 1, title: 'Blower Door Test', serviceName: 'Blower Door Test', servicePrice: 350, total: 350 }], countedOnJob: 2 },
      }),
    );
    expect(svc.map((i) => [i.n, i.title, i.price])).toEqual([
      [1, 'Fiberglass', 2700],
      [2, 'Blower Door Test', 350],
    ]);
  });

  it('keeps each line\'s tick key when the list around it changes, and two alike lines apart', () => {
    const before = workItems(job({ soldScope: SOLD.slice(0, 5) }));
    const after = workItems(job({ soldScope: [priced(70009, 'work', 'Attic Stair Cover', 250, 'Insulated attic stair cover'), ...SOLD.slice(0, 5)] }));
    expect(after.slice(1).map((i) => i.key)).toEqual(before.map((i) => i.key));
    const twins = workItems(job({ soldScope: [line('Baffles', null), line('Baffles', null)] }));
    expect(new Set(twins.map((i) => i.key)).size).toBe(2);
    // No words in a key: it is kept on the phone.
    expect(items.every((i) => !/fiberglass|closed|attic/i.test(i.key))).toBe(true);
  });
});

describe("a line's done tick", () => {
  const seal = (kind: NonNullable<SoldScopeLine['kind']>, amount: number, proposalId = 70001) => priced(proposalId, kind, 'Air Sealing', amount, 'Seal the attic');

  it('never moves to another line when an alike line before it is taken off by a change order', () => {
    const [k1, k2] = workItems(job({ soldScope: [seal('work', 500), seal('work', 300)] })).map((i) => i.key);
    expect(k1).not.toBe(k2);
    const ticks = toggleWorkTick({}, k1!);
    const after = workItems(job({ soldScope: [seal('removed', 500), seal('work', 300)] }));
    const left = after.find((i) => !i.struck)!;
    expect(left.key).toBe(k2);
    expect(isWorkDone(ticks, left)).toBe(false);
  });

  it('never moves when an alike line of another proposal leaves the card, or the proposals come in another order', () => {
    const [k1, k2] = workItems(job({ soldScope: [seal('work', 500, 70001), seal('work', 500, 70002)] })).map((i) => i.key);
    expect(k1).not.toBe(k2);
    const ticks = toggleWorkTick({}, k1!);
    const gone = workItems(job({ soldScope: [seal('work', 500, 70002)] }));
    expect(gone[0]!.key).toBe(k2);
    expect(isWorkDone(ticks, gone[0]!)).toBe(false);
    const swapped = workItems(job({ soldScope: [seal('work', 500, 70002), seal('work', 500, 70001)] }));
    expect(swapped.map((i) => i.key)).toEqual([k2, k1]);
  });

  it('keeps two lines alike in every way apart, and the same key when a line is taken off (it is crossed out, never done)', () => {
    const twins = workItems(job({ soldScope: [seal('work', 500), seal('work', 500)] })).map((i) => i.key);
    expect(new Set(twins).size).toBe(2);
    const [k1] = workItems(job({ soldScope: [seal('work', 500)] })).map((i) => i.key);
    const struck = workItems(job({ soldScope: [seal('removed', 500)] }))[0]!;
    expect(struck.key).toBe(k1);
    expect(isWorkDone(toggleWorkTick({}, k1!), struck)).toBe(false);
  });
});

describe("the work order from Koala's own quote", () => {
  const groups = workOrder(job({ areas: [AREA, RIM], signedTier: 'better' }));

  it('one line per product of each area, under the area, numbered on from the last', () => {
    expect(groups.map((g) => [g.area?.name ?? null, g.items.map((i) => `${i.n} ${i.title}`)])).toEqual([
      ['Main attic', ['1 Air sealing', '2 Blown fiberglass', '3 Removal of old insulation']],
      ['Basement rim', ['4 Closed-cell spray foam']],
    ]);
  });

  it('with its words, how much and the hours, never a price', () => {
    const [air, fiber, removal] = groups[0]!.items;
    expect(fiber).toMatchObject({ words: 'Blown fiberglass to R-49', chips: ['31.4 bags', '9 person-hrs'], price: null, spot: 'attic' });
    expect(air).toMatchObject({ chips: ['6 person-hrs'], spot: 'air_sealing' });
    expect(removal).toMatchObject({ spot: 'attic' });
    expect(groups[1]!.items[0]).toMatchObject({ chips: ['260 board ft'], spot: 'rim_joist' });
  });

  it('the area says what kind, how big, the access, the hazards and the prep', () => {
    expect(groups[0]!.area).toMatchObject({ name: 'Main attic', kind: 'Attic', size: '1,160 sq ft', access: 'Moderate access', hazards: ['Knob and tube wiring'], removalNeeded: true, prepNotes: 'Cover the closet floor.' });
  });

  it('what was sold in ServiceMinder comes first, then the areas', () => {
    const both = workOrder(job({ areas: [RIM], soldScope: SOLD.slice(0, 1) }));
    expect(both.map((g) => [g.area?.name ?? null, g.items.map((i) => i.n)])).toEqual([
      [null, [1]],
      ['Basement rim', [2]],
    ]);
  });
});

const TWO_DAY: CrewJobBooking = {
  ...BOOKING,
  days: [TODAY, '2026-12-11'],
  parts: [{ name: 'Closed Cell 2" LP', count: 3 }],
  notes: null,
  flashMessage: null,
  perBooking: [
    { days: [TODAY], startsAt: '2026-12-10T13:15:00Z', durationMinutes: null, durationText: null, timeframe: null, service: 'Residential Retrofit', parts: [{ name: 'Closed Cell 2" LP', count: 3 }], notes: 'Ask about the side gate?', flashMessage: null, customFields: [] },
    { days: ['2026-12-11'], startsAt: '2026-12-11T13:15:00Z', durationMinutes: null, durationText: null, timeframe: null, service: 'Residential Retrofit Day 2', parts: [{ name: 'Closed Cell 2" LP', count: 2 }, { name: 'Bath Fan Vent', count: 2 }], notes: null, flashMessage: null, customFields: [] },
  ],
};

describe('the work order of a booking with no quote yet', () => {
  it("with several bookings, a part the bookings list with different counts has none (never the first booking's)", () => {
    const items = workItems(job({ booking: TWO_DAY }));
    expect(items.map((i) => [i.title, i.chips])).toEqual([
      ['Closed Cell 2" LP', []],
      ['Bath Fan Vent', ['×2']],
    ]);
  });

  it("with several bookings, only those bookings' words: never the shown booking's when it is not one of them (another crew's)", () => {
    const other: CrewJobBooking = {
      ...TWO_DAY,
      service: 'Crew B Service',
      parts: [{ name: 'Crew B Part', count: 2 }],
      notes: 'Check crew B gate code 4411?',
      flashMessage: 'Crew B: confirm the dog is out',
    };
    const j = job({ status: 'in_progress', scheduledDays: 2, booking: other });
    expect(workItems(j).map((i) => i.title)).toEqual(['Closed Cell 2" LP', 'Bath Fan Vent']);
    expect(askOnArrival(j)).toEqual(['Ask about the side gate?']);
    expect(sheetHeader(j, TODAY)).toMatchObject({ subtitle: 'Residential Retrofit, Sampleton', service: 'Residential Retrofit' });
    expect(sheetHeader(j, '2026-12-11').service).toBe('Residential Retrofit Day 2');
  });

  it("is the booking's parts, each once with how many, every booking's", () => {
    const items = workItems(
      job({
        booking: {
          ...BOOKING,
          parts: [{ name: 'Closed Cell 2" LP', count: 3 }, { name: 'Air Sealing', count: 1 }],
          perBooking: [
            { days: [TODAY], startsAt: null, durationMinutes: null, durationText: null, timeframe: null, service: 'Residential Retrofit', parts: [{ name: 'Closed Cell 2" LP', count: 3 }, { name: 'Air Sealing', count: 1 }], notes: null, flashMessage: null, customFields: [] },
            { days: ['2026-12-11'], startsAt: null, durationMinutes: null, durationText: null, timeframe: null, service: 'Residential Retrofit', parts: [{ name: 'Bath Fan Vent', count: 2 }], notes: null, flashMessage: null, customFields: [] },
          ],
        },
      }),
    );
    expect(items.map((i) => [i.n, i.title, i.chips, i.spot])).toEqual([
      [1, 'Closed Cell 2" LP', ['×3'], null],
      [2, 'Air Sealing', [], 'air_sealing'],
      [3, 'Bath Fan Vent', ['×2'], 'bath_fan'],
    ]);
  });

  it('is none when the job has what was sold (the booking card keeps its parts)', () => {
    expect(workItems(job({ booking: BOOKING, soldScope: SOLD.slice(0, 1) })).map((i) => i.title)).toEqual(['Fiberglass']);
  });
});

describe('safety', () => {
  it('spray foam when a line of work is spray foam (closed or open cell), not single component foam', () => {
    const items = workItems(job({ soldScope: SOLD }));
    expect(safetyRules(job({ soldScope: SOLD }), items, { blowerDoorTest: false })).toMatchObject({ sprayFoam: true, blowerDoor: null });
    const can = job({ soldScope: [line('Home Air Sealing', 'Single component foam at the top plates')] });
    expect(safetyRules(can, workItems(can), { blowerDoorTest: false }).sprayFoam).toBe(false);
    const koala = job({ areas: [RIM] });
    expect(safetyRules(koala, workItems(koala), { blowerDoorTest: false }).sprayFoam).toBe(true);
  });

  it('never for air sealing with canned spray foam; for two-part foam on any line, and a spray foam line that is insulation', () => {
    const foam = (...lines: SoldScopeLine[]) => {
      const j = job({ soldScope: lines });
      return safetyRules(j, workItems(j), { blowerDoorTest: false }).sprayFoam;
    };
    const blown = line('Fiberglass', 'Install fiberglass blown-in to R-49 1050SQFT');
    expect(foam(line('Home Air Sealing', 'Seal top plates and penetrations with spray foam and caulk'), blown)).toBe(false);
    expect(foam(line('Sales', 'Spray foam around the attic penetrations (canned foam)'), blown)).toBe(false);
    expect(foam(line('Sales', 'Spray foam around the attic penetrations'), blown)).toBe(false);
    expect(foam(line('Sales', 'Seal the bypasses with spray foam'))).toBe(false);
    // Two-part foam, however the line says it.
    expect(foam(line('Spray Foam Walls', 'Garage walls 300SQFT'))).toBe(true);
    expect(foam(line('Sales', 'Spray foam the garage ceiling 3 in'))).toBe(true);
    expect(foam(line('Home Air Sealing', 'Closed cell foam at the rim joists'))).toBe(true);
    expect(foam(line('Sales', 'Two-part foam on the rim joists'))).toBe(true);
    expect(foam(line('OCSF', 'Roof deck 5.5 in'))).toBe(true);
  });

  it('no spray foam rule once the foam is taken off', () => {
    const off = job({ soldScope: [line('Fiberglass', 'Attic'), priced(1, 'removed', 'Closed Cell 2" LP', 1200, 'Crawl space walls')] });
    expect(safetyRules(off, workItems(off), { blowerDoorTest: false }).sprayFoam).toBe(false);
  });

  it('blower door: assisted when the work says so, else when a test is on the job', () => {
    const assisted = job({ soldScope: [line('Home Air Sealing', 'Whole-home air sealing. Blower door assisted.')] });
    expect(safetyRules(assisted, workItems(assisted), { blowerDoorTest: false }).blowerDoor).toBe('assisted');
    const plain = job({ soldScope: [line('Fiberglass', 'Attic')] });
    expect(safetyRules(plain, workItems(plain), { blowerDoorTest: true }).blowerDoor).toBe('test');
    expect(safetyRules(plain, workItems(plain), { blowerDoorTest: false }).blowerDoor).toBeNull();
  });

  it('never for what a line rules out: "no spray foam", "instead of closed cell", "declined", "not included", "by others" (review round 5)', () => {
    const rules = (part: string, words: string) => {
      const j = job({ soldScope: [line(part, words)] });
      return safetyRules(j, workItems(j), { blowerDoorTest: false });
    };
    expect(rules('Fiberglass', 'Blow fiberglass to R-49 in attic, no spray foam').sprayFoam).toBe(false);
    expect(rules('Rim Joist', 'Fiberglass batts at rim joists instead of closed cell').sprayFoam).toBe(false);
    expect(rules('Attic Insulation', 'Customer declined spray foam; blow cellulose R-49').sprayFoam).toBe(false);
    expect(rules('Sales', 'Batts rather than open cell foam').sprayFoam).toBe(false);
    expect(rules('Wall Insulation', 'Dense pack cellulose. Spray foam by others.').sprayFoam).toBe(false);
    for (const words of [
      'Seal the attic bypasses and top plates. Blower door test not included.',
      'Seal the attic bypasses and top plates (no blower door test)',
      'Seal the attic bypasses. Blower door test by others.',
      'Seal the attic bypasses; customer declined blower door test',
      'Seal the attic bypasses. Blower door test: not included',
      'Seal the attic bypasses. Do not run a blower door test.',
    ]) {
      expect(rules('Home Air Sealing', words).blowerDoor, words).toBeNull();
    }
    // What the line does say still calls for its rule, a "no" about something else beside it or not.
    expect(rules('Rim Joist', 'Closed cell foam instead of fiberglass batts').sprayFoam).toBe(true);
    expect(rules('Rim Joist', 'Closed cell foam on the rim joists with no gaps').sprayFoam).toBe(true);
    expect(rules('Sales', 'Closed cell foam, fiberglass not included').sprayFoam).toBe(true);
    expect(rules('Sales', 'No batts; open cell foam 5.5 in').sprayFoam).toBe(true);
    expect(rules('Spray Foam Walls', 'Garage walls 300SQFT, no access issues').sprayFoam).toBe(true);
    expect(rules('Home Air Sealing', 'Blower door assisted air sealing, no ladder needed').blowerDoor).toBe('assisted');
    expect(rules('Home Air Sealing', 'Seal the bypasses, blower door test in and out').blowerDoor).toBe('test');
  });

  it("lists each area's hazards", () => {
    const j = job({ areas: [AREA, RIM] });
    expect(safetyRules(j, workItems(j), { blowerDoorTest: false }).hazards).toEqual([{ area: 'Main attic', hazards: ['Knob and tube wiring'], disposition: 'Electrician cleared it.' }]);
  });
});

describe('ask on arrival', () => {
  it('takes the lines of the notes and the flash message that ask the crew to check something, as written', () => {
    expect(askOnArrival(job({ booking: BOOKING }))).toEqual(['Ask how many attic access points there are.']);
    expect(
      askOnArrival(job({ notes: { estimator: 'Gate code 4411. Confirm the hatch size before blowing?', office: 'Is the dog in? Park on the street.' }, booking: { ...BOOKING, notes: null } })),
    ).toEqual(['Confirm the hatch size before blowing?', 'Is the dog in?']);
  });

  it('only what asks at the door: never an office task, the day before, or a step of the work', () => {
    expect(askOnArrival(job({ booking: { ...BOOKING, notes: 'Customer asked to confirm the arrival time the day before.' } }))).toEqual([]);
    expect(askOnArrival(job({ notes: { estimator: null, office: 'Gate code 0000. Verify the bath fan duct run before cutting.' }, booking: { ...BOOKING, notes: null } }))).toEqual([]);
    expect(askOnArrival(job({ notes: { estimator: 'Ask the office for the gate code. Make sure the truck is stocked.', office: 'Check the attic for rodents.' }, booking: { ...BOOKING, notes: null } }))).toEqual([]);
    // A question, "ask" or "find out", or a check with the customer: at the door.
    expect(
      askOnArrival(
        job({
          notes: { estimator: 'Check with the homeowner where the attic access is. Find out if the dog stays in.', office: 'Confirm whether the basement door is unlocked. Where is the shutoff?' },
          booking: { ...BOOKING, notes: null },
        }),
      ),
    ).toEqual(['Check with the homeowner where the attic access is.', 'Find out if the dog stays in.', 'Confirm whether the basement door is unlocked.', 'Where is the shutoff?']);
  });

  it('never a line that says not to ask, nor the customer\'s own question; the questions kept first when there are more than six (review round 4)', () => {
    const lines = [
      'Do not ask the customer about financing.',
      "Don't ask about the rebate, the office handles it.",
      'Never ask the homeowner to move furniture.',
      'Customer will ask about the tax credit. Tell them to call the office.',
      'If they ask about the warranty, give them the brochure.',
      'No need to ask about parking.',
      'Ask for Mike at the door.',
      'Find out where the attic access is.',
      'Gate code?',
      'Check with the homeowner before moving boxes.',
    ];
    expect(askOnArrival(job({ notes: { estimator: lines.join('\n'), office: null } }))).toEqual([
      'Ask for Mike at the door.',
      'Find out where the attic access is.',
      'Gate code?',
      'Check with the homeowner before moving boxes.',
    ]);
    // More than six: every question kept, then the rest as written, in the notes' order.
    const many = ['Ask about the dog.', 'Ask where to park.', 'Ask for the gate key.', 'Find out about the attic light.', 'Ask which door to use.', 'Ask about the alarm.', 'Gate code?', 'Is the water heater in the attic?'];
    expect(askOnArrival(job({ notes: { estimator: many.join('\n'), office: null } }))).toEqual([
      'Ask about the dog.',
      'Ask where to park.',
      'Ask for the gate key.',
      'Find out about the attic light.',
      'Gate code?',
      'Is the water heater in the attic?',
    ]);
  });

  it('says nothing when nothing asks (never made up)', () => {
    expect(askOnArrival(job({ notes: { estimator: 'Gate code 4411. Dog in the back yard.', office: null } }))).toEqual([]);
    expect(askOnArrival(job())).toEqual([]);
  });
});

describe('the header', () => {
  it('an install: the service and the town, the day, the arrival time and window', () => {
    expect(sheetHeader(job({ booking: BOOKING }), TODAY)).toEqual({
      title: 'Install sheet',
      subtitle: 'Residential Retrofit, Sampleton',
      service: 'Residential Retrofit',
      day: 'Today · 1 day',
      planned: 'Today · 1 day',
      arrive: '8:15 AM',
      arriveDay: 'Today at 8:15 AM',
      window: '8:00 AM - 9:00 AM',
    });
  });

  it('the planned day apart from what the job says now: a completed or started job keeps the day it was planned for, or none (review round 5)', () => {
    const done = job({ areas: [AREA], status: 'completed', startedAt: '2026-12-10T13:00:00Z', completedAt: '2026-12-10T20:30:00Z' });
    expect(sheetHeader(done, TODAY)).toMatchObject({ day: 'Completed Today', planned: 'Today · 1 day', arriveDay: null });
    const started = job({ areas: [AREA], status: 'in_progress', scheduledStart: null, scheduledDays: null, startedAt: '2026-12-10T13:00:00Z' });
    expect(sheetHeader(started, TODAY)).toMatchObject({ day: 'Started Today', planned: null, arriveDay: null });
    expect(sheetHeader(job({ scheduledStart: null, scheduledDays: null }), TODAY)).toMatchObject({ day: 'Not scheduled yet', planned: null });
  });

  it('the planned days as written, as the job list says them (half days too)', () => {
    expect(sheetHeader(job({ scheduledStart: '2026-12-11', scheduledDays: 1.5 }), TODAY).day).toBe('Tomorrow · 1.5 days');
    expect(sheetHeader(job({ scheduledStart: '2026-12-11', scheduledDays: 0.5 }), TODAY).day).toBe('Tomorrow · 0.5 days');
    expect(sheetHeader(job({ scheduledStart: '2026-12-11', scheduledDays: 2 }), TODAY).day).toBe('Tomorrow · 2 days');
    expect(sheetHeader(job({ scheduledStart: '2026-12-11', scheduledDays: null }), TODAY).day).toBe('Tomorrow');
  });

  it("a return visit says so; a job with no booking names its areas and has no time", () => {
    expect(sheetHeader(job({ booking: { ...BOOKING, service: 'Warranty Return Visit' } }), TODAY).title).toBe('Return visit sheet');
    expect(sheetHeader(job({ areas: [AREA, RIM], scheduledStart: '2026-12-11', scheduledDays: 2 }), TODAY)).toMatchObject({
      title: 'Install sheet',
      subtitle: 'Main attic · Basement rim, Sampleton',
      day: 'Tomorrow · 2 days',
      arrive: null,
      window: null,
    });
  });

  it('the day of the booking for today on a job of several days', () => {
    const b: CrewJobBooking = {
      ...BOOKING,
      days: ['2026-12-09', TODAY],
      perBooking: [
        { days: ['2026-12-09'], startsAt: '2026-12-09T13:00:00Z', durationMinutes: null, durationText: null, timeframe: null, service: 'Residential Retrofit', parts: [], notes: null, flashMessage: null, customFields: [] },
        { days: [TODAY], startsAt: '2026-12-10T14:30:00Z', durationMinutes: null, durationText: null, timeframe: '9:00 AM - 10:00 AM', service: 'Residential Retrofit', parts: [], notes: null, flashMessage: null, customFields: [] },
      ],
    };
    expect(sheetHeader(job({ booking: b, status: 'in_progress', scheduledStart: '2026-12-09', scheduledDays: 2 }), TODAY)).toMatchObject({ arrive: '9:30 AM', window: '9:00 AM - 10:00 AM' });
  });
});

describe("the truck's load for the job", () => {
  const a = job({ areas: [AREA, RIM] });
  const b = job({ jobId: '00000000-0000-4000-8000-000000000002', areas: [{ ...AREA, areaId: '00000000-0000-4000-8000-000000000201' }] });

  it("this job's materials, ticked as the day's Load list line", () => {
    const load = jobTruckLoad(a, [a, b], TODAY);
    expect(load.date).toBe(TODAY);
    expect(load.tickable).toBe(true);
    expect(load.lines.map((l) => [l.line.name, l.line.qty, l.day?.qty ?? null])).toEqual([
      ['Closed-cell foam 2 in', 260, 260],
      ['Blown fiberglass to R-49', 32, 63],
    ]);
  });

  it('a job begun on an earlier day loaded on its first day: no ticks', () => {
    const started = job({ areas: [AREA], status: 'in_progress', scheduledStart: '2026-12-09', scheduledDays: 2 });
    expect(jobTruckLoad(started, [started], TODAY)).toMatchObject({ date: '2026-12-09', tickable: false });
  });

  it("a booking with no quote: the day's booking parts, never ticked or added up", () => {
    const booked = job({ booking: BOOKING });
    expect(jobTruckLoad(booked, [booked], TODAY)).toMatchObject({ source: 'booking', lines: [], sold: [], parts: [{ name: 'Air Sealing', count: 1 }], partsDate: TODAY });
  });

  it("a booking of two days with no quote: the parts of the day the crew is on, as the Load list has them", () => {
    const two = job({ status: 'in_progress', scheduledDays: 2, booking: TWO_DAY });
    expect(jobTruckLoad(two, [two], '2026-12-11')).toMatchObject({ partsDate: '2026-12-11', parts: dayLoadList([two], '2026-12-11').continuing[0]!.parts });
    expect(jobTruckLoad(two, [two], '2026-12-11').parts).toEqual([{ name: 'Closed Cell 2" LP', count: 2 }, { name: 'Bath Fan Vent', count: 2 }]);
    expect(jobTruckLoad(two, [two], TODAY)).toMatchObject({ partsDate: TODAY, parts: [{ name: 'Closed Cell 2" LP', count: 3 }] });
    // Before the job: its first day.
    expect(jobTruckLoad(two, [two], '2026-12-08').partsDate).toBe(TODAY);
  });

  it("a job sold in ServiceMinder with no Koala quote: the ticket's work and how much of it, never a price; the booking's parts only with nothing sold", () => {
    const sold = job({ soldScope: SOLD, soldPrices: PRICES, booking: BOOKING });
    const load = jobTruckLoad(sold, [sold], TODAY);
    expect(load.source).toBe('ticket');
    expect(load.parts).toEqual([]);
    expect(load.sold.map((l) => [l.name, l.qty])).toEqual([
      ['Fiberglass', '1,050 sq ft'],
      ['Insulation Removal and Disposal', '1,050 sq ft'],
      ['Home Air Sealing', null],
      // A line under the ticket's catch-all part: its own words say what is loaded.
      ['Baffle attic space at the eaves', null],
      ['Closed Cell 2" LP', '130 linear ft'],
      ['Bath Fan Vent', '×2'],
    ]);
    expect(JSON.stringify(load)).not.toMatch(/2700|1850|-900/);
  });

  it('names each line by what is loaded: a part two lines share with the place, a catch-all line by its words (never a place or a spot alone)', () => {
    const sold = job({
      soldScope: [
        line('Closed Cell 2" LP', 'Closed cell foam on the basement rim joists 130LNFT'),
        line('Closed Cell 2" LP', 'Closed cell foam on the crawl space walls 210SQFT'),
        line('Fiberglass', 'Install fiberglass blown-in to R-49 1050SQFT'),
        line('Sales', 'Blow R-49 fiberglass in the attic 1000SQFT'),
        line('Sales', 'Vent two bath fans to the back soffit'),
      ],
    });
    expect(jobTruckLoad(sold, [sold], TODAY).sold.map((s) => [s.name, s.qty])).toEqual([
      ['Closed Cell 2" LP · Rim joists', '130 linear ft'],
      ['Closed Cell 2" LP · Crawl space', '210 sq ft'],
      ['Fiberglass', '1,050 sq ft'],
      ['Blow R-49 fiberglass in the attic', '1,000 sq ft'],
      ['Vent two bath fans to the back soffit', null],
    ]);
  });

  it('the blower door kit for a job whose work calls for one (no reading needed), or whose test-out is still to do; never once tested out', () => {
    const assisted = job({ soldScope: [line('Home Air Sealing', 'Single component foam at rim joists and top plates. Blower door assisted.')] });
    expect(blowerDoorKit(assisted, [], '12 Sample Ct')).toEqual({ key: `bd:${JOB_ID}`, text: 'Blower door kit (for the air sealing at 12 Sample Ct)' });
    const test = job({ soldScope: [line('Blower Door Test', null)] });
    expect(blowerDoorKit(test, [], '12 Sample Ct')).toEqual({ key: `bd:${JOB_ID}`, text: 'Blower door kit (test at 12 Sample Ct)' });
    // A test-in saved: the test-out, as the Load list has always said it.
    expect(blowerDoorKit(assisted, [{ kind: 'test_in' }], '12 Sample Ct')).toEqual({ key: `bd:${JOB_ID}`, text: 'Blower door kit (test-out at 12 Sample Ct)' });
    expect(blowerDoorKit(job({ soldScope: [line('Fiberglass', 'Attic')] }), [{ kind: 'test_in' }], '12 Sample Ct')?.text).toBe('Blower door kit (test-out at 12 Sample Ct)');
    // Tested out, nothing that calls for one, or the blower door line taken off: none.
    expect(blowerDoorKit(assisted, [{ kind: 'test_in' }, { kind: 'test_out' }], '12 Sample Ct')).toBeNull();
    expect(blowerDoorKit(assisted, [{ kind: 'test_out' }], '12 Sample Ct')).toBeNull();
    expect(blowerDoorKit(job({ soldScope: [line('Fiberglass', 'Attic')] }), [], '12 Sample Ct')).toBeNull();
    expect(blowerDoorKit(job({ soldScope: [line('Blower Door Test', null, { kind: 'removed' })] }), [], '12 Sample Ct')).toBeNull();
    // A line that rules the test out puts no kit on the truck, nor on the day's Load list, which asks the same (review round 5).
    expect(blowerDoorKit(job({ soldScope: [line('Home Air Sealing', 'Seal the attic bypasses and top plates. Blower door test not included.')] }), [], '12 Sample Ct')).toBeNull();
    expect(blowerDoorKit(job({ soldScope: [line('Home Air Sealing', 'Seal the attic bypasses (customer declined blower door test)')] }), [], '12 Sample Ct')).toBeNull();
  });

  it('a completed job: its materials, no ticks', () => {
    const done = job({ areas: [RIM], status: 'completed', completedAt: '2026-12-10T20:00:00Z' });
    expect(jobTruckLoad(done, [done], TODAY)).toMatchObject({ date: null, tickable: false });
    expect(jobTruckLoad(done, [done], TODAY).lines).toHaveLength(1);
  });
});

describe('work-order ticks on the phone', () => {
  it('per person and job, ticked and unticked', () => {
    expect(workTicksKey('u1', JOB_ID)).toBe(`work:u1:${JOB_ID}`);
    const once = toggleWorkTick({}, 'k1');
    expect(once).toEqual({ k1: true });
    expect(toggleWorkTick(once, 'k1')).toEqual({});
  });

  it('reads whatever the store holds as ticks, never throws', () => {
    expect(readWorkTicks(undefined)).toEqual({});
    expect(readWorkTicks('x')).toEqual({});
    expect(readWorkTicks([true])).toEqual({});
    expect(readWorkTicks({ a: true, b: false, c: 'yes', d: 1 })).toEqual({ a: true });
  });

  it("drops the ticks of jobs no longer on the phone, the person's own only", () => {
    expect(staleWorkTickKeys([`work:u1:${JOB_ID}`, 'work:u1:gone', 'work:u2:gone', 'load:u1:2026-12-01', 'profile'], 'u1', [JOB_ID])).toEqual(['work:u1:gone']);
  });
});

describe('a job cached by an older app', () => {
  it('builds the sheet from what it has, never failing on what it lacks', () => {
    // The first crew app's copy: no notes, no booking, no scope from ServiceMinder, an area with no hazards list.
    const old = {
      jobId: JOB_ID,
      status: 'scheduled',
      scheduledStart: TODAY,
      scheduledDays: null,
      startedAt: null,
      completedAt: null,
      address: { street: '12 Sample Ct', city: 'Sampleton', zip: '19003', lat: null, lng: null },
      customer: { name: 'Drew Sample', phone: null },
      signedTier: 'better',
      areas: [{ ...AREA, hazards: undefined, scope: undefined }, RIM],
      actuals: [],
      verified: false,
      booking: { ...BOOKING, parts: undefined, customFields: undefined, perBooking: [{ days: undefined }] },
      soldScope: [null, 'x', { part: 'Fiberglass', quantity: 1, description: null }],
      soldPrices: { proposals: 'none' },
    } as unknown as CrewJob;
    const j = sheetJob(old);
    expect(j.areas[0]!.scope).toEqual([]);
    expect(j.areas[0]!.hazards).toEqual([]);
    expect(j.booking?.parts).toEqual([]);
    expect(j.booking?.perBooking?.[0]?.days).toEqual([]);
    expect(j.soldPrices).toBeUndefined();
    const items = workItems(j);
    expect(items.map((i) => i.title)).toEqual(['Fiberglass', 'Closed-cell spray foam']);
    expect(() => sheetHeader(j, TODAY)).not.toThrow();
    expect(() => askOnArrival(j)).not.toThrow();
    expect(() => jobTruckLoad(j, [j], TODAY)).not.toThrow();
    expect(() => safetyRules(j, items, { blowerDoorTest: false })).not.toThrow();
  });

  it('a job with nothing in it at all', () => {
    const bare = sheetJob({ jobId: JOB_ID, status: 'scheduled' } as unknown as CrewJob);
    expect(bare.areas).toEqual([]);
    expect(bare.customer).toEqual({ name: '', phone: null });
    expect(bare.address.street).toBe('');
    expect(workItems(bare)).toEqual([]);
    expect(sheetHeader(bare, TODAY).title).toBe('Install sheet');
  });
});

// The field tech sheet's model (lib/jobs/techSheet.ts): the work order from what was sold (ServiceMinder,
// at the customer's prices when the phone has them), from Koala's own quote (each area's products) or from
// the booking's parts; the drawing's markers numbered like the work order; the safety rules the work calls
// for; the "ask on arrival" lines; the header; the truck's load for the job, ticked like the Load list;
// the work-order ticks kept on the phone; and a job cached by an older app.
import { describe, expect, it } from 'vitest';
import type { CrewArea, CrewJob, CrewJobBooking, SoldPrices, SoldScopeLine } from './crew';
import {
  askOnArrival,
  isWorkDone,
  jobTruckLoad,
  readWorkTicks,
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

  it('numbers every line of work, the taken-off ones too, never a rebate or an amount-only line', () => {
    expect(items.map((i) => `${i.n} ${i.title}`)).toEqual([
      '1 Fiberglass',
      '2 Insulation Removal and Disposal',
      '3 Home Air Sealing',
      '4 Sales',
      '5 Closed Cell 2" LP',
      '6 Closed Cell 2" LP',
      '7 Taken off: Closed Cell 2" LP',
      '8 Bath Fan Vent',
    ]);
  });

  it('gives each line its words, how much and the customer\'s price', () => {
    expect(items[0]).toMatchObject({ words: 'Install fiberglass blown-in to R-49 1050SQFT', chips: ['1,050 sq ft'], price: 2700, struck: false });
    expect(items[4]).toMatchObject({ chips: ['130 linear ft'], price: 600 });
    // A bare count reads as how many, like a booking's parts.
    expect(items[7]).toMatchObject({ chips: ['×2'], price: 250 });
  });

  it('crosses out what a change order took off: never ticked, never on the drawing', () => {
    expect(items[5]).toMatchObject({ kind: 'removed', struck: true, spot: null, price: 1200 });
    expect(items[6]).toMatchObject({ kind: 'taken_off', struck: true, spot: null, price: -1200 });
    const ticks = toggleWorkTick({}, items[5]!.key);
    expect(isWorkDone(ticks, items[5]!)).toBe(false);
    expect(workProgress(items, ticks)).toEqual({ done: 0, total: 6 });
  });

  it('puts each line on its spot of the house', () => {
    expect(items.map((i) => i.spot)).toEqual(['attic', 'attic', 'air_sealing', 'baffles', 'rim_joist', null, null, 'bath_fan']);
  });

  it('a marker per line on the drawing, numbered like the work order, two on one spot side by side', () => {
    expect(spotMarkers(items)).toEqual([
      { n: 1, spot: 'attic', slot: 0 },
      { n: 2, spot: 'attic', slot: 1 },
      { n: 3, spot: 'air_sealing', slot: 0 },
      { n: 4, spot: 'baffles', slot: 0 },
      { n: 5, spot: 'rim_joist', slot: 0 },
      { n: 8, spot: 'bath_fan', slot: 0 },
    ]);
  });

  it('a job cached before prices came: the same lines, no amount', () => {
    const older = workItems(job({ soldScope: [line('Fiberglass', 'Install fiberglass blown-in to R-49 1050SQFT'), line('Taken off: Closed Cell 2" LP', 'Crawl space walls 210SQFT', { takenOff: true })] }));
    expect(older.map((i) => [i.n, i.title, i.price, i.struck])).toEqual([
      [1, 'Fiberglass', null, false],
      [2, 'Taken off: Closed Cell 2" LP', null, true],
    ]);
  });

  it('a change order\'s words beside the work are on the work order, to tick', () => {
    const changed = workItems(job({ soldScope: [line('Changed by a change order: Fiberglass', 'R-38 instead of R-49 over the garage', { changed: true, kind: 'changed' })] }));
    expect(changed[0]).toMatchObject({ kind: 'changed', struck: false, spot: 'garage' });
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

describe('the work order of a booking with no quote yet', () => {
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
      day: 'Today',
      arrive: '8:15 AM',
      arriveDay: 'Today at 8:15 AM',
      window: '8:00 AM - 9:00 AM',
    });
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
    expect(jobTruckLoad(booked, [booked], TODAY)).toMatchObject({ lines: [], parts: [{ name: 'Air Sealing', count: 1 }] });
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

import { describe, expect, it } from 'vitest';
import type { CrewArea, ScopeLine } from './crew';
import {
  ALWAYS_BRING_MAX_ITEMS,
  alwaysBringFromText,
  alwaysBringLines,
  blowerDoorKitLine,
  bookedOnLine,
  changedText,
  dayLoadList,
  dayOfJob,
  dayText,
  isTicked,
  jobCardWhen,
  jobDays,
  jobLoadList,
  loadDates,
  loadProgress,
  needsBlowerDoorKit,
  notesOf,
  otherAddress,
  siteDays,
  splitDaysText,
  parseAlwaysBring,
  qtyText,
  staleTickKeys,
  streetOn,
  tickedBefore,
  tickOf,
  ticksKey,
  toggleTick,
  type LoadSourceJob,
  type Ticks,
} from './loadList';

const TODAY = '2026-11-20';
const TOMORROW = '2026-11-21';
let n = 0;
const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;

const mat = (product: ScopeLine['product'], description: string, qty: number | null, unit: ScopeLine['unit']): ScopeLine => ({
  product,
  kind: 'material',
  description,
  qty,
  unit,
  hours: null,
});
const labor = (product: ScopeLine['product'], hours: number): ScopeLine => ({ product, kind: 'labor', description: `Install ${product}`, qty: hours, unit: 'hour', hours });
const removal = (hours: number): ScopeLine => ({ product: 'removal', kind: 'removal', description: 'Removal of old insulation', qty: 900, unit: 'sqft', hours });

function area(name: string, scope: ScopeLine[]): CrewArea {
  return { areaId: id(), name, jobType: 'attic', sqft: 1000, accessLevel: 'moderate', removalNeeded: false, prepNotes: null, hazards: [], hazardDisposition: null, scope };
}

function job(over: Partial<LoadSourceJob> = {}): LoadSourceJob {
  return {
    jobId: id(),
    status: 'scheduled',
    scheduledStart: TODAY,
    scheduledDays: 1,
    address: { street: '12 Shop Ln', city: 'Springfield', zip: '62701', lat: null, lng: null },
    customer: { name: 'Pat Lee', phone: null },
    areas: [area('Attic', [mat('cellulose', 'Blown cellulose', 31.4, 'bag'), labor('cellulose', 8)])],
    notes: { estimator: 'Gate code 4411', office: null },
    ...over,
  };
}

describe('the load list sums first, then rounds up once (owner decision: exactly what the estimate calculated)', () => {
  it('two areas of 31.4 bags load 63 bags, not 64', () => {
    const j = job({ areas: [area('Attic', [mat('cellulose', 'Blown cellulose', 31.4, 'bag')]), area('Garage attic', [mat('cellulose', 'Blown cellulose', 31.4, 'bag')])] });
    const lines = jobLoadList(j);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ name: 'Blown cellulose', unit: 'bag', qty: 63, jobIds: [j.jobId] });
    expect(qtyText(lines[0]!)).toBe('63 bags');
  });

  it('a sum across jobs of the same day is rounded once too, and adds no extra percentage', () => {
    const a = job({ customer: { name: 'Ann Able', phone: null }, areas: [area('Attic', [mat('cellulose', 'Blown cellulose', 20.2, 'bag')])] });
    const b = job({ customer: { name: 'Bo Baker', phone: null }, areas: [area('Attic', [mat('cellulose', 'Blown cellulose', 10.3, 'bag')])] });
    const day = dayLoadList([b, a], TODAY);
    expect(day.lines).toEqual([expect.objectContaining({ name: 'Blown cellulose', qty: 31, jobIds: [a.jobId, b.jobId] })]);
    // A whole number stays as it is: nothing is added.
    expect(jobLoadList(job({ areas: [area('A', [mat('cellulose', 'Blown cellulose', 40, 'bag')])] }))[0]!.qty).toBe(40);
  });

  it('a sum a hair above a whole number from floating point is not rounded up to the next one', () => {
    // 0.1 + 0.2 = 0.30000000000000004 in floating point; ten areas of 0.1 + 0.2 bags are 3 bags.
    const areas = Array.from({ length: 10 }, (_, i) => area(`A${i}`, [mat('cellulose', 'Blown cellulose', 0.1, 'bag'), mat('cellulose', 'Blown cellulose', 0.2, 'bag')]));
    expect(Math.ceil(areas.flatMap((a) => a.scope).reduce((s, l) => s + l.qty!, 0))).toBe(4); // 3.0000000000000013
    expect(jobLoadList(job({ areas }))[0]!.qty).toBe(3);
  });

  it('keeps units and materials apart: the same name in another unit is another line', () => {
    const j = job({
      areas: [
        area('Attic', [mat('cellulose', 'Blown cellulose', 10.5, 'bag'), mat('air_sealing', 'Air sealing', 1200, 'sqft')]),
        area('Walls', [mat('cellulose', 'Blown cellulose', 3, 'linear_ft'), mat('cellulose', 'Dense-pack cellulose', 7.2, 'bag')]),
      ],
    });
    expect(jobLoadList(j).map((l) => `${l.name}|${l.unit}|${l.qty}`)).toEqual([
      'Blown cellulose|bag|11',
      'Blown cellulose|linear_ft|3',
      'Dense-pack cellulose|bag|8',
      'Air sealing|sqft|1200',
    ]);
  });

  it('merges the same material however its name is spaced or capitalised', () => {
    const j = job({ areas: [area('A', [mat('batts', 'Fiberglass batt R-30', 4.5, 'bag')]), area('B', [mat('batts', 'fiberglass  batt r-30', 4.5, 'bag')])] });
    expect(jobLoadList(j)).toEqual([expect.objectContaining({ name: 'Fiberglass batt R-30', qty: 9 })]);
  });

  it('leaves labor and removal lines out (hours are not loaded on a truck)', () => {
    const j = job({ areas: [area('A', [labor('cellulose', 12), removal(6), mat('cellulose', 'Blown cellulose', 5, 'bag'), labor('air_sealing', 3)])] });
    expect(jobLoadList(j)).toEqual([expect.objectContaining({ name: 'Blown cellulose', qty: 5 })]);
    expect(jobLoadList(job({ areas: [area('A', [labor('cellulose', 12)])] }))).toEqual([]);
  });

  it('a material with no quantity on the estimate is still listed, and says so', () => {
    const lines = jobLoadList(job({ areas: [area('A', [mat('air_sealing', 'Foam sealant', null, 'each')]), area('B', [mat('cellulose', 'Blown cellulose', 12, 'bag')])] }));
    expect(lines.map((l) => [l.name, l.qty, l.plusUnknown])).toEqual([
      ['Blown cellulose', 12, false],
      ['Foam sealant', null, false],
    ]);
    expect(qtyText(lines[1]!)).toBe('Amount not on the estimate');
    expect(qtyText({ qty: 1, unit: 'bag' })).toBe('1 bag');
    expect(qtyText({ qty: 2400, unit: 'board_ft' })).toBe('2,400 board ft');
    expect(qtyText({ qty: 3, unit: null })).toBe('3');
  });

  // Review LOAD-ZERO-1: the engine keeps the lines of a product whose quantity the estimator set to
  // 0 (nothing installed), so they reach the crew. They showed as "Amount not on the estimate" with
  // a box to tick, and the crew loaded some anyway.
  it('a material the estimator set to 0 is not on the list: nothing of it is installed', () => {
    const zeroed = job({ areas: [area('Attic', [mat('air_sealing', 'Air sealing', 0, 'sqft'), mat('cellulose', 'Blown cellulose', 10, 'bag'), labor('cellulose', 4)])] });
    expect(jobLoadList(zeroed).map((l) => l.name)).toEqual(['Blown cellulose']);
    expect(jobLoadList(job({ areas: [area('Attic', [mat('air_sealing', 'Air sealing', 0, 'sqft')])] }))).toEqual([]);
    // 0 in one area and a quantity in another: the quantity, and only the job that needs it.
    const other = job({ customer: { name: 'Zoe Zero', phone: null }, areas: [area('Attic', [mat('air_sealing', 'Air sealing', 0, 'sqft'), mat('cellulose', 'Blown cellulose', 0, 'bag')])] });
    const sealed = job({ customer: { name: 'Al Sealed', phone: null }, areas: [area('Attic', [mat('air_sealing', 'Air sealing', 640.2, 'sqft')])] });
    const day = dayLoadList([zeroed, other, sealed], TODAY);
    expect(day.lines).toEqual([
      expect.objectContaining({ name: 'Blown cellulose', qty: 10, plusUnknown: false, jobIds: [zeroed.jobId] }),
      expect.objectContaining({ name: 'Air sealing', qty: 641, plusUnknown: false, jobIds: [sealed.jobId] }),
    ]);
    // The job is still on the day (its header and notes), it just loads nothing more.
    expect(day.jobs.map((j) => j.customer)).toEqual(['Al Sealed', 'Pat Lee', 'Zoe Zero']);
  });

  it('a material with a quantity in one area and none in another keeps both: the number, plus an amount not on the estimate', () => {
    const j = job({ areas: [area('Attic', [mat('cellulose', 'Blown cellulose', 31.4, 'bag')]), area('Walls', [mat('cellulose', 'Blown cellulose', null, 'bag')])] });
    const [line] = jobLoadList(j);
    expect(line).toMatchObject({ name: 'Blown cellulose', qty: 32, plusUnknown: true });
    expect(qtyText(line!)).toBe('32 bags, plus an amount not on the estimate');
    // Across jobs too: the unknown part is never dropped.
    const k = job({ areas: [area('Attic', [mat('cellulose', 'Blown cellulose', 10, 'bag')])] });
    expect(dayLoadList([job({ areas: [area('Walls', [mat('cellulose', 'Blown cellulose', null, 'bag')])] }), k], TODAY).lines).toEqual([
      expect.objectContaining({ qty: 10, plusUnknown: true }),
    ]);
  });

  it('never carries a price: no money field, and a price in a material name is taken out', () => {
    const j = job({ areas: [area('A', [mat('ocsf', 'Open-cell set (~$1,800/set at full yield, per board ft)', 950.4, 'board_ft')])] });
    const lines = jobLoadList(j);
    expect(lines[0]!.name).toBe('Open-cell set');
    expect(Object.keys(lines[0]!).sort()).toEqual(['jobIds', 'key', 'name', 'plusUnknown', 'product', 'qty', 'unit']);
    const day = dayLoadList([j], TODAY);
    expect(JSON.stringify(day)).not.toMatch(/\$|price|cost/i);
  });

  it('sorts by product (spray foam, cellulose, fiberglass, batts, air sealing), then by name, the same every time', () => {
    const j = job({
      areas: [
        area('A', [mat('air_sealing', 'Air sealing', 100, 'sqft'), mat('cellulose', 'Loose cellulose', 2, 'bag'), mat('batts', 'Batt R-13', 3, 'bag')]),
        area('B', [mat('cellulose', 'Blown cellulose', 4, 'bag'), mat('ocsf', 'Open-cell set', 500, 'board_ft'), mat('ccsf', 'Closed-cell set', 200, 'board_ft')]),
      ],
    });
    const names = jobLoadList(j).map((l) => l.name);
    expect(names).toEqual(['Open-cell set', 'Closed-cell set', 'Blown cellulose', 'Loose cellulose', 'Batt R-13', 'Air sealing']);
    expect(jobLoadList({ ...j, areas: [...j.areas].reverse() }).map((l) => l.name)).toEqual(names);
    // The line's key is the same for the same material on any day (a tick also holds its amount).
    expect(jobLoadList(j)[2]!.key).toBe('m:cellulose|bag|blown cellulose');
  });
});

describe('a day: the jobs that start then, a multi-day job on its first day only', () => {
  it("today's list has today's jobs; tomorrow's has tomorrow's", () => {
    const today = job({ customer: { name: 'Pat Lee', phone: null } });
    const tomorrow = job({ customer: { name: 'Kim Day', phone: null }, scheduledStart: TOMORROW, areas: [area('A', [mat('fiberglass_blown', 'Blown fiberglass', 12.1, 'bag')])] });
    const { today: t, tomorrow: m } = loadDates(TODAY);
    expect(m).toBe(TOMORROW);
    expect(dayLoadList([today, tomorrow], t).lines.map((l) => l.name)).toEqual(['Blown cellulose']);
    expect(dayLoadList([today, tomorrow], m).lines).toEqual([expect.objectContaining({ name: 'Blown fiberglass', qty: 13 })]);
    expect(dayLoadList([today, tomorrow], m).jobs.map((j) => j.customer)).toEqual(['Kim Day']);
  });

  it('a three-day job loads on day 1 only, says "day 1 of 3", and shows as continuing after', () => {
    const j = job({ scheduledDays: 2.5 });
    expect(jobDays(j)).toBe(3);
    const d1 = dayLoadList([j], TODAY);
    expect(d1.jobs).toEqual([expect.objectContaining({ jobId: j.jobId, day: 1, days: 3 })]);
    expect(dayText(d1.jobs[0]!)).toBe('Day 1 of 3');
    expect(d1.lines[0]!.qty).toBe(32);
    const d2 = dayLoadList([j], TOMORROW);
    expect(d2.lines).toEqual([]);
    expect(d2.jobs).toEqual([]);
    expect(d2.continuing).toEqual([expect.objectContaining({ jobId: j.jobId, day: 2, days: 3 })]);
    expect(dayLoadList([j], '2026-11-23').continuing).toEqual([]);
    expect(dayOfJob(j, '2026-11-22')).toBe(3);
    expect(dayOfJob(j, '2026-11-19')).toBeNull();
  });

  it('a one-day job (or no planned days) is "day 1 of 1" with no day words', () => {
    expect(jobDays({ scheduledDays: null })).toBe(1);
    expect(jobDays({ scheduledDays: 0.5 })).toBe(1);
    expect(jobDays({ scheduledDays: 1 })).toBe(1);
    expect(jobDays({ scheduledDays: 2 })).toBe(2);
    expect(dayText({ day: 1, days: 1 })).toBeNull();
  });

  it('leaves out unscheduled, completed and cancelled jobs', () => {
    const jobs = [job({ scheduledStart: null }), job({ status: 'completed' }), job({ status: 'cancelled' }), job({ scheduledStart: 'not a date' })];
    expect(dayLoadList(jobs, TODAY)).toEqual({ date: TODAY, jobs: [], lines: [], continuing: [] });
    expect(dayOfJob(job(), 'nope')).toBeNull();
  });

  it('orders jobs in progress first, then by customer and street, with their labels and notes', () => {
    const a = job({ customer: { name: 'Zed Last', phone: null }, status: 'in_progress', notes: { estimator: null, office: 'Office: park on the street' } });
    const b = job({ customer: { name: 'Ann First', phone: null }, address: { street: '9 B St', city: 'X', zip: '1', lat: null, lng: null } });
    const c = job({ customer: { name: 'Ann First', phone: null }, address: { street: '1 A St', city: 'X', zip: '1', lat: null, lng: null }, notes: undefined });
    const day = dayLoadList([b, c, a], TODAY);
    expect(day.jobs.map((j) => `${j.customer} · ${j.street}`)).toEqual(['Zed Last · 12 Shop Ln', 'Ann First · 1 A St', 'Ann First · 9 B St']);
    expect(day.jobs[0]!.notes).toEqual({ estimator: null, office: 'Office: park on the street' });
    // A job a phone cached before notes existed has none.
    expect(day.jobs[1]!.notes).toEqual({ estimator: null, office: null });
    expect(notesOf({})).toEqual({ estimator: null, office: null });
  });
});

describe('what every crew brings', () => {
  it('reads the owner list from the setting: trimmed, no blanks or repeats, never a price', () => {
    expect(parseAlwaysBring({ always_bring: ['  Ladders ', 'ladders', '', 'Tarps ($20 each)', 42, 'Respirators'] })).toEqual(['Ladders', 'Tarps', 'Respirators']);
    expect(parseAlwaysBring(null)).toEqual([]);
    expect(parseAlwaysBring([])).toEqual([]);
    expect(parseAlwaysBring({ always_bring: 'Ladders' })).toEqual([]);
    expect(parseAlwaysBring({ always_bring: Array.from({ length: 60 }, (_, i) => `Item ${i}`) })).toHaveLength(ALWAYS_BRING_MAX_ITEMS);
  });

  it('the Pricing box saves one item per line', () => {
    expect(alwaysBringFromText('Ladders\r\n\n  Tarps   and drop cloths \nladders\n')).toEqual({ ok: true, items: ['Ladders', 'Tarps and drop cloths'] });
    expect(alwaysBringFromText('')).toEqual({ ok: true, items: [] });
    const long = alwaysBringFromText('x'.repeat(121));
    expect(long.ok).toBe(false);
    const many = alwaysBringFromText(Array.from({ length: 41 }, (_, i) => `Item ${i}`).join('\n'));
    expect(many).toEqual({ ok: false, error: 'Always bring: at most 40 items (there are 41).' });
  });

  it('turns the list into lines to tick off', () => {
    expect(alwaysBringLines(['Ladders'])).toEqual([{ key: 'a:ladders', text: 'Ladders' }]);
  });

  it('adds the blower door kit for a job with a test-in and no test-out yet', () => {
    expect(needsBlowerDoorKit([{ kind: 'test_in' }])).toBe(true);
    expect(needsBlowerDoorKit([{ kind: 'test_in' }, { kind: 'test_out' }])).toBe(false);
    expect(needsBlowerDoorKit([])).toBe(false);
    expect(needsBlowerDoorKit([{ kind: 'test_out' }])).toBe(false);
    expect(blowerDoorKitLine({ jobId: 'j1', street: '12 Elkton Rd' })).toEqual({ key: 'bd:j1', text: 'Blower door kit (test-out at 12 Elkton Rd)' });
    expect(blowerDoorKitLine({ jobId: 'j1', street: ' ' }).text).toBe('Blower door kit (test-out at the job)');
  });
});

describe('ticks on the phone: per person and day, a new day starts empty', () => {
  it('flips one line at a time', () => {
    const [ladders] = alwaysBringLines(['Ladders']);
    const t = toggleTick({}, ladders!.key, tickOf(ladders!));
    expect(t).toEqual({ 'a:ladders': true });
    expect(isTicked(t, ladders!)).toBe(true);
    expect(toggleTick(t, ladders!.key, tickOf(ladders!))).toEqual({});
  });

  // Review LOAD-TICK-1: a tick was kept by material name and unit only. Ticked at 20 bags the
  // evening before, it stayed ticked when the office moved a second job onto the day and the row
  // said 50 bags: 30 bags short on the truck, and the owner drives them out.
  it('a material ticked at 20 bags is not loaded once the day needs 50 (a job moved onto the day after the tick)', () => {
    const a = job({ customer: { name: 'Ann Able', phone: null }, scheduledStart: TOMORROW, areas: [area('Attic', [mat('cellulose', 'Blown cellulose', 20, 'bag')])] });
    const b = job({ customer: { name: 'Bo Baker', phone: null }, scheduledStart: '2026-11-23', areas: [area('Attic', [mat('cellulose', 'Blown cellulose', 30, 'bag')])] });
    const evening = dayLoadList([a, b], TOMORROW);
    const was = evening.lines[0]!;
    expect(qtyText(was)).toBe('20 bags');
    let ticks: Ticks = toggleTick({}, was.key, tickOf(was));
    expect(isTicked(ticks, was)).toBe(true);
    expect(loadProgress(evening.lines, [], ticks)).toEqual({ done: 1, total: 1 });

    // The office moves job B onto the same day; the phone syncs.
    const morning = dayLoadList([a, { ...b, scheduledStart: TOMORROW }], TOMORROW);
    const now = morning.lines[0]!;
    expect(now.key).toBe(was.key);
    expect(qtyText(now)).toBe('50 bags');
    expect(isTicked(ticks, now)).toBe(false);
    expect(loadProgress(morning.lines, [], ticks)).toEqual({ done: 0, total: 1 });
    expect(tickedBefore(ticks, now)).toEqual({ qty: 20, plusUnknown: false });
    expect(changedText(tickedBefore(ticks, now)!, now)).toBe('Changed after it was ticked: was 20 bags, now 50 bags.');

    // Ticked again once the 50 bags are on: loaded at 50, and the change note is gone.
    ticks = toggleTick(ticks, now.key, tickOf(now));
    expect(isTicked(ticks, now)).toBe(true);
    expect(tickedBefore(ticks, now)).toBeNull();
    // Down as well as up: job B moved off again, 20 bags is not what was ticked.
    expect(isTicked(ticks, evening.lines[0]!)).toBe(false);
    expect(changedText(tickedBefore(ticks, evening.lines[0]!)!, evening.lines[0]!)).toBe('Changed after it was ticked: was 50 bags, now 20 bags.');
    expect(toggleTick(ticks, now.key, tickOf(now))).toEqual({});
  });

  it('a material ticked with part of its amount not on the estimate is not loaded once that part is known, and the other way round', () => {
    const known = jobLoadList(job({ areas: [area('A', [mat('cellulose', 'Blown cellulose', 20, 'bag')])] }))[0]!;
    const partly = jobLoadList(job({ areas: [area('A', [mat('cellulose', 'Blown cellulose', 20, 'bag')]), area('B', [mat('cellulose', 'Blown cellulose', null, 'bag')])] }))[0]!;
    const unknown = jobLoadList(job({ areas: [area('B', [mat('cellulose', 'Blown cellulose', null, 'bag')])] }))[0]!;
    const t = toggleTick({}, partly.key, tickOf(partly));
    expect(isTicked(t, partly)).toBe(true);
    expect(isTicked(t, known)).toBe(false);
    expect(changedText(tickedBefore(t, known)!, known)).toBe('Changed after it was ticked: was 20 bags, plus an amount not on the estimate, now 20 bags.');
    const u = toggleTick({}, unknown.key, tickOf(unknown));
    expect(isTicked(u, unknown)).toBe(true);
    expect(isTicked(u, known)).toBe(false);
    expect(changedText(tickedBefore(u, known)!, known)).toBe('Changed after it was ticked: was an amount not on the estimate, now 20 bags.');
  });

  it('reads a stored tick it does not know as not loaded (a mark from an older build, or a broken one)', () => {
    const line = jobLoadList(job())[0]!;
    for (const stored of [true, null, 'yes', 20, { qty: '32' }, { amount: 32 }]) {
      const ticks = { [line.key]: stored } as unknown as Ticks;
      expect(isTicked(ticks, line)).toBe(false);
      expect(tickedBefore(ticks, line)).toBeNull();
      // Tapping it ticks it at its amount.
      expect(isTicked(toggleTick(ticks, line.key, tickOf(line)), line)).toBe(true);
    }
    const [ladders] = alwaysBringLines(['Ladders']);
    expect(isTicked({ [ladders!.key]: { qty: 1, plusUnknown: false } }, ladders!)).toBe(false);
  });

  it('counts the lines loaded, materials at their amount and things to bring', () => {
    const day = dayLoadList([job({ areas: [area('A', [mat('cellulose', 'Blown cellulose', 31.4, 'bag'), mat('air_sealing', 'Air sealing', 300, 'sqft')])] })], TODAY);
    const equipment = alwaysBringLines(['Ladders', 'Tarps']);
    let ticks: Ticks = {};
    expect(loadProgress(day.lines, equipment, ticks)).toEqual({ done: 0, total: 4 });
    ticks = toggleTick(ticks, day.lines[0]!.key, tickOf(day.lines[0]!));
    ticks = toggleTick(ticks, equipment[1]!.key, tickOf(equipment[1]!));
    // A tick of a line no longer on the list counts for nothing.
    ticks = toggleTick(ticks, 'a:respirators', true);
    expect(loadProgress(day.lines, equipment, ticks)).toEqual({ done: 2, total: 4 });
  });

  it('keys by person and date, and finds the days to drop', () => {
    expect(ticksKey('u1', TODAY)).toBe('load:u1:2026-11-20');
    const keys = [ticksKey('u1', '2026-11-18'), ticksKey('u1', '2026-11-19'), ticksKey('u1', TODAY), ticksKey('u1', TOMORROW), ticksKey('u2', '2026-11-01'), 'profile'];
    expect(staleTickKeys(keys, 'u1', TODAY)).toEqual(['load:u1:2026-11-18', 'load:u1:2026-11-19']);
  });
});

describe('a job booked in ServiceMinder with no Koala quote yet', () => {
  const booking = {
    appointmentIds: ['33333333-3333-4333-8333-3333333333c1'],
    days: [TODAY],
    startsAt: '2026-11-20T13:00:00.000Z',
    durationMinutes: 240,
    durationText: null,
    timeframe: null,
    service: 'Attic Insulation',
    parts: [
      { name: 'Blown cellulose R-49', count: 3 },
      { name: 'Baffles', count: 1 },
    ],
    notes: null,
    flashMessage: null,
    customFields: [],
    flag: null,
  };

  it('is a job on its day with its booking’s parts by name, never added to the materials', () => {
    const booked = job({ customer: { name: 'Alex Sample', phone: null }, address: { street: '12 Example Rd', city: 'Newark', zip: '19711', lat: null, lng: null }, areas: [], booking });
    const signed = job();
    const day = dayLoadList([booked, signed], TODAY);
    expect(day.jobs.map((j) => j.jobId).sort()).toEqual([booked.jobId, signed.jobId].sort());
    expect(day.jobs.find((j) => j.jobId === booked.jobId)).toMatchObject({ bookedOnly: true, parts: booking.parts });
    expect(day.jobs.find((j) => j.jobId === signed.jobId)).toMatchObject({ bookedOnly: false, parts: [] });
    // Only the signed job's material is on the list.
    expect(day.lines.map((l) => [l.name, l.qty, l.jobIds])).toEqual([['Blown cellulose', 32, [signed.jobId]]]);
  });

  it('a signed job with a booking loads from its signed scope, not the booking', () => {
    const d = dayLoadList([job({ booking })], TODAY);
    expect(d.jobs[0]).toMatchObject({ bookedOnly: false, parts: [] });
    expect(d.lines).toHaveLength(1);
  });

  // TODAY (Nov 20, 2026) is a Friday: booked Friday and Monday, the crew is not there on Saturday.
  const MONDAY = '2026-11-23';
  const friMon = { ...booking, appointmentIds: [...booking.appointmentIds, '33333333-3333-4333-8333-3333333333c2'], days: [TODAY, MONDAY] };

  it('booked on a Friday and a Monday: day 2 is the Monday, nothing on the Saturday', () => {
    const j = job({ areas: [], booking: friMon, scheduledDays: 2 });
    expect(siteDays(j)).toEqual([TODAY, MONDAY]);
    expect(dayOfJob(j, TOMORROW)).toBeNull();
    expect(dayOfJob(j, MONDAY)).toBe(2);
    expect(dayLoadList([j], TODAY).jobs).toEqual([expect.objectContaining({ jobId: j.jobId, day: 1, days: 2 })]);
    expect(dayLoadList([j], TOMORROW)).toEqual({ date: TOMORROW, jobs: [], lines: [], continuing: [] });
    expect(dayLoadList([j], MONDAY).continuing).toEqual([expect.objectContaining({ jobId: j.jobId, day: 2, days: 2 })]);
    expect(dayText(dayLoadList([j], MONDAY).continuing[0]!)).toBe('Day 2 of 2');
    // A signed job with that booking too.
    const signed = job({ booking: friMon, scheduledDays: 2 });
    expect(dayOfJob(signed, MONDAY)).toBe(2);
    expect(dayLoadList([signed], TOMORROW).continuing).toEqual([]);
  });

  it('a day of its own booking lists that day\'s parts: day 2 never shows day 1\'s', () => {
    const day1 = { days: [TODAY], startsAt: '2026-11-20T13:00:00.000Z', durationMinutes: 480, durationText: null, timeframe: null, service: 'Attic Insulation',
                   parts: [{ name: 'Home Air Sealing', count: 1 }, { name: 'Fiberglass', count: 1 }], notes: 'Day 1: attic air sealing and blow', flashMessage: null, customFields: [] };
    const day2 = { ...day1, days: [MONDAY], startsAt: '2026-11-23T13:00:00.000Z', parts: [{ name: 'Closed Cell 2" LP', count: 2 }], notes: 'Day 2: spray the crawlspace walls, bring the rig' };
    const j = job({ areas: [], booking: { ...friMon, parts: day1.parts, perBooking: [day1, day2] }, scheduledDays: 2 });
    expect(dayLoadList([j], TODAY).jobs[0]).toMatchObject({ day: 1, parts: day1.parts });
    expect(dayLoadList([j], MONDAY).continuing[0]).toMatchObject({ day: 2, parts: day2.parts });
    // A job cached before the phone had each booking: the booking's parts, as before.
    expect(dayLoadList([job({ areas: [], booking: friMon, scheduledDays: 2 })], MONDAY).continuing[0]).toMatchObject({ day: 2, parts: booking.parts });
  });

  it('a day booked at another house is on the load list at that house; the same house spelled alike is not another', () => {
    const day1 = { days: [TODAY], startsAt: '2026-11-20T13:00:00.000Z', durationMinutes: 480, durationText: null, timeframe: null, service: 'Attic Insulation',
                   parts: [{ name: 'Fiberglass', count: 1 }], notes: null, flashMessage: null, customFields: [], address: '12 shop ln.' };
    const day2 = { ...day1, days: [MONDAY], startsAt: '2026-11-23T13:00:00.000Z', address: '48 Birch Ln' };
    const j = job({ areas: [], booking: { ...friMon, perBooking: [day1, day2] }, scheduledDays: 2 });
    expect(otherAddress(j.address.street, day1)).toBeNull();
    expect(otherAddress(j.address.street, day2)).toBe('48 Birch Ln');
    expect(otherAddress(j.address.street, { address: undefined })).toBeNull();
    expect(streetOn(j, TODAY)).toBe('12 Shop Ln');
    expect(streetOn(j, MONDAY)).toBe('48 Birch Ln');
    expect(dayLoadList([j], TODAY).jobs[0]).toMatchObject({ street: '12 Shop Ln' });
    expect(dayLoadList([j], MONDAY).continuing[0]).toMatchObject({ street: '48 Birch Ln' });
  });

  it('says the days when they are not in a row, and nothing more when they are', () => {
    expect(splitDaysText(job({ areas: [], booking: friMon, scheduledDays: 2 }), TODAY)).toBe('Today + Mon, Nov 23');
    expect(splitDaysText(job({ areas: [], booking: { ...booking, days: [TODAY, TOMORROW] }, scheduledDays: 2 }), TODAY)).toBeNull();
    expect(splitDaysText(job({ scheduledDays: 3 }), TODAY)).toBeNull();
    expect(splitDaysText(job({ scheduledStart: null }), TODAY)).toBeNull();
  });

  it('a started job the booking moved away from keeps its own days in a row', () => {
    // The crew started on the Thursday the office typed; ServiceMinder now says Friday and Monday.
    const j = job({ status: 'in_progress', scheduledStart: '2026-11-19', scheduledDays: 2, booking: { ...friMon, flag: 'changed_after_start' } });
    expect(siteDays(j)).toEqual(['2026-11-19', TODAY]);
    expect(dayOfJob(j, TODAY)).toBe(2);
    expect(dayOfJob(j, MONDAY)).toBeNull();
  });

  it('a two-day booked job loads on day 1 and is still on site on day 2', () => {
    const j = job({ areas: [], booking, scheduledDays: 2 });
    expect(dayLoadList([j], TODAY).jobs).toHaveLength(1);
    expect(dayLoadList([j], TOMORROW).continuing.map((x) => x.jobId)).toEqual([j.jobId]);
  });
});

describe('when a crew job card and its booking say it is', () => {
  const card = (over: Partial<Parameters<typeof jobCardWhen>[0]> = {}) => ({
    status: 'scheduled' as const,
    scheduledStart: '2027-01-08',
    scheduledDays: 1,
    startedAt: null,
    completedAt: null,
    booking: null,
    ...over,
  });
  it('a job on its days: the first day and how many, or the days when they are not in a row', () => {
    expect(jobCardWhen(card(), '2027-01-07')).toBe('Tomorrow · 1 day');
    expect(jobCardWhen(card({ scheduledDays: 2, booking: { days: ['2027-01-08', '2027-01-11'] } as never }), '2027-01-05')).toBe('Fri, Jan 8 + Mon, Jan 11');
    expect(jobCardWhen(card({ status: 'completed', completedAt: '2027-01-07T20:00:00Z' }), '2027-01-07')).toBe('Completed today');
    expect(jobCardWhen(card({ scheduledStart: null, scheduledDays: null }), '2027-01-07')).toBe('Not scheduled yet');
  });
  it('a started job on no day of this crew (ServiceMinder gave its days to another crew): when it started', () => {
    expect(jobCardWhen(card({ status: 'in_progress', scheduledStart: null, scheduledDays: null, startedAt: '2027-01-04T14:00:00Z' }), '2027-01-07')).toBe(
      'Started Mon, Jan 4',
    );
  });
  it('the booking card names its days when the job’s own line does not: several days, or a job started or completed', () => {
    const one = { days: ['2027-01-08'] };
    expect(bookedOnLine({ status: 'scheduled', booking: one }, '2027-01-07')).toBeNull();
    expect(bookedOnLine({ status: 'in_progress', booking: one }, '2027-01-07')).toBe('Booked on Tomorrow');
    expect(bookedOnLine({ status: 'completed', booking: one }, '2027-01-07')).toBe('Booked on Tomorrow');
    expect(bookedOnLine({ status: 'scheduled', booking: { days: ['2027-01-08', '2027-01-11'] } }, '2027-01-07')).toBe('Booked on Tomorrow, Mon, Jan 11');
    expect(bookedOnLine({ status: 'in_progress', booking: { days: [] } }, '2027-01-07')).toBeNull();
    expect(bookedOnLine({ status: 'in_progress', booking: null }, '2027-01-07')).toBeNull();
  });
});

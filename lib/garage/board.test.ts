import { describe, expect, it } from 'vitest';
import { groupForCrew } from '@/lib/jobs/status';
import { withBookedJobs } from '@/lib/jobs/crewBooked';
import { dayLoadList } from '@/lib/jobs/loadList';
import { addDays, nyDate } from '@/lib/jobs/dates';
import { boardFingerprint, buildBoard, clockText, mondayOf, pageCount, windowText } from './board';
import { at, garageData, garageJob, looseJob, phoneKey, phoneRow, type JobSketch } from './fixtures';
import { garageReadSchema } from './wire';

// Thursday, December 24, 2026.
const THU = '2026-12-24';
const FRI = '2026-12-25';
const SAT = '2026-12-26';
const MON = '2026-12-28';
const board = (sketches: JobSketch[], day = THU, hm = '10:00', messages: string[] = []) => buildBoard(garageData(sketches.map(garageJob), messages), new Date(at(day, hm)), 'dev');
const titles = (b: ReturnType<typeof board>) => b.cards.map((c) => c.title);
const next = (b: ReturnType<typeof board>) => (b.next ? [b.next.label, ...b.next.cards.map((c) => c.title)] : null);

describe('which jobs are on the screen', () => {
  it('a job that starts today, with its time, crew, place and work', () => {
    const b = board([{ n: 1, visits: [{ days: [THU], at: '08:30' }] }]);
    expect(b.cards).toEqual([
      { key: '000000000001', status: 'scheduled', crew: 'Crew A', title: 'Sample1', place: '1 Sample Ct, Testville', time: '8:30 AM', day: null, work: 'Fiberglass', note: null },
    ]);
    expect(b.dateText).toBe('Thursday, December 24');
    expect(b.next).toBeNull();
  });

  it('day 2 of 3 of one booking: the start time was yesterday\'s', () => {
    const b = board([{ n: 1, status: 'in_progress', started: at('2026-12-23', '09:05'), visits: [{ days: ['2026-12-23', THU, FRI] }] }]);
    expect(b.cards[0]).toMatchObject({ day: 'Day 2 of 3', time: null, status: 'in_progress', note: null });
    expect(b.next).toMatchObject({ tomorrow: true, cards: [{ day: 'Day 3 of 3', status: 'scheduled' }] });
  });

  it('a Friday and a Monday: on the Saturday nobody is on site', () => {
    const job: JobSketch = { n: 1, status: 'in_progress', started: at(FRI, '09:00'), visits: [{ days: [FRI] }, { days: [MON], at: '13:00' }] };
    expect(titles(board([job], FRI))).toEqual(['Sample1']);
    const saturday = board([job], SAT);
    expect(saturday.cards).toEqual([]);
    expect(next(saturday)).toEqual(['Monday, December 28', 'Sample1']);
    expect(board([job], MON).cards[0]).toMatchObject({ day: 'Day 2 of 2', time: '1:00 PM' });
  });

  it('two crews: one card the same day, each crew on its own day', () => {
    const same = board([{ n: 1, visits: [{ days: [THU], crew: 'Crew B', at: '11:00' }, { days: [THU], crew: 'Crew A' }] }]);
    expect(same.cards.map((c) => [c.crew, c.time])).toEqual([['Crew A + Crew B', '9:00 AM']]);
    const apart: JobSketch = { n: 1, visits: [{ days: [THU], crew: 'Crew A' }, { days: [FRI], crew: 'Crew B' }] };
    expect(board([apart]).cards[0]).toMatchObject({ crew: 'Crew A', day: 'Day 1 of 2' });
    expect(board([apart], FRI).cards[0]).toMatchObject({ crew: 'Crew B', day: 'Day 2 of 2' });
  });

  it('moved, finished today, finished before, not started and past, reopened', () => {
    const b = board([
      { n: 1, visits: [{ days: ['2026-12-31'] }] },
      { n: 2, status: 'completed', started: at(THU, '08:00'), completed: at(THU, '09:40'), visits: [{ days: [THU] }] },
      { n: 3, status: 'completed', completed: at('2026-12-23', '23:59'), visits: [{ days: ['2026-12-23'] }] },
      { n: 4, visits: [{ days: ['2026-12-22'] }] },
      { n: 5, status: 'in_progress', started: at(THU, '08:00'), visits: [{ days: [THU] }] },
    ]);
    expect(b.cards.map((c) => [c.title, c.status, c.note])).toEqual([
      ['Sample5', 'in_progress', 'Started 8:00 AM'],
      ['Sample2', 'done', 'Finished 9:40 AM'],
    ]);
    expect(b.done).toBe(1);
    expect(next(b)).toEqual(['Thursday, December 31', 'Sample1']);
  });

  it('started before its booked day, or moved later after the start: on the screen while the crew works', () => {
    const early: JobSketch = { n: 1, status: 'in_progress', started: at(THU, '08:10'), visits: [{ days: [FRI] }] };
    const moved: JobSketch = { n: 2, status: 'in_progress', started: at(THU, '08:20'), visits: [{ days: ['2026-12-30'] }] };
    const b = board([early, moved], THU, '09:00');
    expect(b.cards.map((c) => [c.title, c.status, c.note, c.day, c.time])).toEqual([
      ['Sample1', 'in_progress', 'Started 8:10 AM', null, null],
      ['Sample2', 'in_progress', 'Started 8:20 AM', null, null],
    ]);
    expect(b.ticker.map((t) => t.text)).toContain('Crew A started Sample1 at 8:10 AM');
    // The next days it stays under In progress, as on the phone, until its booked day.
    expect(board([moved], SAT).cards[0]).toMatchObject({ title: 'Sample2', note: 'Started Thu, Dec 24' });
    // Between its days, but started today all the same.
    expect(titles(board([{ n: 3, status: 'in_progress', started: at(SAT, '09:00'), visits: [{ days: [FRI] }, { days: [MON] }] }], SAT))).toEqual(['Sample3']);
  });

  it('the next day\'s street and work are sent only when they are drawn: on a day with no jobs', () => {
    const tomorrow = Array.from({ length: 8 }, (_, i): JobSketch => ({ n: 10 + i, visits: [{ days: [FRI], street: `${10 + i} Private Rd`, parts: ['Cellulose'] }] }));
    const busy = board([{ n: 1, visits: [{ days: [THU] }] }, ...tomorrow]);
    expect(busy.next!.cards).toHaveLength(8);
    expect(JSON.stringify(busy)).not.toMatch(/Private Rd|Cellulose/);
    const quiet = board(tomorrow).next!.cards;
    expect(quiet[0]).toMatchObject({ place: '10 Private Rd, Testville', work: 'Cellulose' });
    // Six big cards are drawn; the rest are "+2 more".
    expect(quiet.map((c) => [c.place !== null, c.work !== ''].join())).toEqual([...Array(6).fill('true,true'), ...Array(2).fill('false,false')]);
  });

  it('started and never completed: it stays, marked with the day it started', () => {
    const b = board([{ n: 1, status: 'in_progress', started: at('2026-12-22', '09:00'), visits: [{ days: ['2026-12-22'] }] }]);
    expect(b.cards[0]).toMatchObject({ note: 'Started Tue, Dec 22', day: null, time: null });
  });

  it('a signed quote with no booking, one with no date, and a booking on no job', () => {
    const b = buildBoard(garageData([garageJob({ n: 1, signed: { start: THU } }), garageJob({ n: 2, signed: { start: null } }), looseJob(3, THU)]), new Date(at(THU, '07:00')), 'dev');
    expect(b.cards.map((c) => [c.title, c.time, c.work])).toEqual([
      ['Sample3', '10:00 AM', 'Fiberglass'],
      ['Sample1', null, 'Attic: Cellulose'],
    ]);
  });

  it('in progress first, then by start time, then done', () => {
    const b = board([
      { n: 1, visits: [{ days: [THU], at: '13:00' }] },
      { n: 2, visits: [{ days: [THU], at: '08:00' }] },
      { n: 3, status: 'completed', completed: at(THU, '09:00'), visits: [{ days: [THU], at: '07:00' }] },
      { n: 4, status: 'in_progress', started: at(THU, '09:00'), visits: [{ days: [THU], at: '11:00' }] },
      { n: 5, visits: [{ days: [THU], at: '08:00', crew: null }] },
    ]);
    expect(titles(b)).toEqual(['Sample4', 'Sample2', 'Sample5', 'Sample1', 'Sample3']);
    expect(b.cards[2]!.crew).toBeNull();
  });

  it('rolls over at midnight in New York, whatever the zone of the server', () => {
    const job: JobSketch = { n: 1, visits: [{ days: [FRI] }] };
    const before = board([job], THU, '23:59');
    expect([before.day, before.cards.length, next(before)]).toEqual([THU, 0, ['Tomorrow', 'Sample1']]);
    const after = board([job], FRI, '00:01');
    expect([after.day, titles(after), after.next]).toEqual([FRI, ['Sample1'], null]);
  });

  it('the days the clocks change are days like any other', () => {
    for (const day of ['2027-03-14', '2027-11-07']) {
      const b = board([{ n: 1, visits: [{ days: [day], at: '09:00' }] }, { n: 2, visits: [{ days: [addDays(day, 1)], at: '09:00' }] }], day, '12:00');
      expect([b.day, titles(b), b.cards[0]!.time, next(b)]).toEqual([day, ['Sample1'], '9:00 AM', ['Tomorrow', 'Sample2']]);
    }
  });

  it('nothing within two weeks', () => {
    const b = board([{ n: 1, visits: [{ days: [addDays(THU, 15)] }] }]);
    expect([b.cards.length, b.next, b.ticker]).toEqual([0, null, []]);
    expect(board([{ n: 1, visits: [{ days: [addDays(THU, 14)] }] }]).next?.label).toBe('Thursday, January 7');
  });
});

describe('the crews\' phones and the screen', () => {
  // Every kind of job at once, over two weeks of days.
  const jobs: JobSketch[] = [
    { n: 1, visits: [{ days: [THU] }] },
    { n: 2, visits: [{ days: [THU], crew: 'Crew A' }, { days: [FRI, SAT], crew: 'Crew B' }] },
    { n: 3, status: 'in_progress', started: at(THU, '09:00'), visits: [{ days: ['2026-12-23', THU, FRI], crew: 'Crew B' }] },
    { n: 4, visits: [{ days: [FRI] }, { days: [MON] }] },
    { n: 5, status: 'completed', completed: at(THU, '11:00'), visits: [{ days: [THU] }] },
    { n: 6, visits: [{ days: ['2026-12-30'], crew: 'Crew B' }] },
    { n: 7, visits: [{ days: ['2026-12-21'] }] },
    { n: 8, status: 'completed', completed: at('2026-12-22', '11:00'), visits: [{ days: ['2026-12-22'], crew: 'Crew B' }] },
    { n: 9, visits: [{ days: [THU], crew: 'Crew A' }, { days: [THU], crew: 'Crew B' }] },
    { n: 10, status: 'in_progress', started: at('2026-12-19', '09:00'), visits: [{ days: ['2026-12-30'] }] },
  ];

  it('for each day, the screen has the jobs of crew A\'s phone and crew B\'s, and no other', () => {
    for (let i = -4; i <= 10; i++) {
      const day = addDays(THU, i);
      const phones = ['Crew A', 'Crew B'].flatMap((crew) => {
        const mine = withBookedJobs([], jobs.map((j) => phoneRow(j, crew)).filter((r) => r !== null));
        const load = dayLoadList(mine, day);
        const recent = groupForCrew(mine).recent.filter((j) => j.completedAt && nyDate(j.completedAt) === day);
        return [...load.jobs.map((j) => j.jobId), ...load.continuing.map((j) => j.jobId), ...recent.map((j) => j.jobId)].map(phoneKey);
      });
      const screen = buildBoard(garageData(jobs.map(garageJob)), new Date(at(day, '12:00')), 'dev').cards;
      // Started jobs on none of their days, but not between two of them: the phone keeps them under "In
      // progress". Job 3 is on site the 23rd to the 25th, job 10 the 30th only, and both are started here all along.
      const left = [...(i < -1 || i > 1 ? ['000000000003'] : []), ...(i !== 6 ? ['00000000000a'] : [])];
      expect([day, ...screen.map((c) => c.key).sort()]).toEqual([day, ...new Set([...phones, ...left])].sort((a, b) => (a === day ? -1 : b === day ? 1 : a < b ? -1 : 1)));
    }
  });
});

describe('the words', () => {
  it('arrival windows, short', () => {
    expect(['8:00 AM - 10:00 AM', '11:30 AM – 1 PM', '8am to 10am', 'Morning', 'Sometime in the afternoon, call first', null].map(windowText)).toEqual(['8–10 AM', '11:30 AM–1 PM', '8–10 AM', 'Morning', null, null]);
    expect(['8-10 AM', '10-2 PM', '8:00 - 10:00', '9:00 am', '9 a.m.', 'afternoon'].map(windowText)).toEqual(['8–10 AM', '10–2 PM', '8:00–10:00', '9:00 AM', '9:00 AM', 'Afternoon']);
    expect(board([{ n: 1, visits: [{ days: [THU], timeframe: '8:00 AM - 10:00 AM' }] }]).cards[0]!.time).toBe('8–10 AM');
  });

  it('anything else typed as the arrival window is not a time: the start time shows', () => {
    for (const timeframe of ['Call Pat 1st', 'owes 1200', 'Pat', 'pin 4451', '1200', '9', '25-30', '8:75 AM', '14 AM', 'Morning Pat']) {
      expect([timeframe, windowText(timeframe)]).toEqual([timeframe, null]);
      const b = board([{ n: 1, visits: [{ days: [THU], timeframe }] }, { n: 2, visits: [{ days: [FRI], timeframe }] }]);
      expect([b.cards[0]!.time, b.next!.cards[0]!.time]).toEqual(['9:00 AM', '9:00 AM']);
      expect(JSON.stringify(b)).not.toContain(timeframe === '9' ? '"time":"9"' : timeframe);
    }
  });

  it('names and streets switched off: the street leads, then "Install"', () => {
    expect(board([{ n: 1, name: null, visits: [{ days: [THU] }] }]).cards[0]).toMatchObject({ title: '1 Sample Ct', place: 'Testville' });
    const bare = board([{ n: 1, name: null, status: 'in_progress', started: at(THU, '09:30'), visits: [{ days: [THU] }], over: { street: null, visits: garageJob({ n: 1, visits: [{ days: [THU] }] }).visits.map((v) => ({ ...v, street: null })) } }]);
    expect(bare.cards[0]).toMatchObject({ title: 'Install', place: 'Testville' });
    expect(bare.ticker.map((t) => t.text)).toEqual(['Crew A started the Testville install at 9:30 AM', 'Testville: In progress', 'This week: 1 install, 0 done']);
  });

  it('what was sold, the catch-all lines and the ticket\'s heading left out, three at most', () => {
    const work = (parts: string[]) => board([{ n: 1, visits: [{ days: [THU] }], over: { work: parts } }]).cards[0]!.work;
    expect(work(['Residential Retrofit', 'Fiberglass', 'Sales', 'Home Air Sealing', 'Duct Sealing', 'Cellulose', 'Cellulose'])).toBe('Fiberglass, Home Air Sealing, Duct Sealing +1 more');
    expect(work(['Residential Retrofit'])).toBe('Residential Retrofit');
    expect(board([{ n: 1, visits: [{ days: [THU], parts: ['Closed Cell ×3', 'Sales'] }] }]).cards[0]!.work).toBe('Closed Cell');
    expect(board([{ n: 1, visits: [{ days: [THU], parts: [] }] }]).cards[0]!.work).toBe('Insulation work');
  });

  it('a day at another house says which', () => {
    expect(board([{ n: 1, visits: [{ days: [THU] }, { days: [FRI], street: '9 Other Rd' }] }], FRI).cards[0]!.place).toBe('9 Other Rd, Testville');
  });

  it('what to load: today\'s first days only, from signed quotes', () => {
    const cellulose = { product: 'cellulose', name: 'Cellulose', qty: 31.4, unit: 'bag' };
    const b = board([
      { n: 1, signed: { start: THU }, over: { materials: [cellulose] } },
      { n: 2, signed: { start: THU }, over: { materials: [cellulose, { product: 'ccsf', name: null, qty: null, unit: 'board_ft' }] } },
      { n: 3, signed: { start: FRI }, over: { materials: [cellulose] } },
      { n: 4, signed: { start: '2026-12-23', days: 2 }, over: { materials: [cellulose] } },
    ]);
    expect(b.load).toEqual({ lines: [{ name: 'Closed-cell spray foam', qty: 'Ask the office' }, { name: 'Cellulose', qty: '63 bags' }], signedOnly: false });
    expect(board([{ n: 1, visits: [{ days: [THU] }] }]).load).toBeNull();
    expect(board([{ n: 1, visits: [{ days: [THU] }] }, { n: 2, signed: { start: THU }, over: { materials: [cellulose] } }]).load?.signedOnly).toBe(true);
  });

  it('this week, Monday to Sunday: each job once', () => {
    expect([mondayOf(THU), mondayOf('2026-12-27'), mondayOf(MON)]).toEqual(['2026-12-21', '2026-12-21', MON]);
    const b = board([
      { n: 1, visits: [{ days: ['2026-12-21', '2026-12-22'] }], status: 'completed', completed: at('2026-12-22', '15:00') },
      { n: 2, visits: [{ days: ['2026-12-27'] }] },
      { n: 3, visits: [{ days: [MON] }] },
      { n: 4, visits: [{ days: ['2026-12-20'] }], status: 'completed', completed: at('2026-12-20', '15:00') },
      { n: 5, visits: [{ days: [THU] }, { days: [FRI] }] },
    ]);
    expect(b.week).toEqual({ installs: 3, done: 1 });
  });

  it('this week counts a job its crew started this week, whatever days it is booked for', () => {
    const early: JobSketch = { n: 1, status: 'in_progress', started: at(THU, '08:10'), visits: [{ days: ['2026-12-30'] }] };
    const b = board([early, { n: 2, visits: [{ days: [THU] }] }]);
    expect([b.cards.length, b.week]).toEqual([2, { installs: 2, done: 0 }]);
    expect(board([early]).ticker.map((t) => t.text)).toContain('This week: 1 install, 0 done');
    expect(board([{ ...early, status: 'completed', completed: at(THU, '15:00') }], THU, '16:00').week).toEqual({ installs: 1, done: 1 });
    // Started a week ago and booked for a later one: not an install of this week.
    expect(board([{ ...early, started: at('2026-12-17', '08:10') }]).week).toEqual({ installs: 0, done: 0 });
  });

  it('the ticker: news, today\'s jobs, tomorrow\'s first start, the week, and the messages between', () => {
    const b = board(
      [
        { n: 1, status: 'completed', started: at(THU, '07:00'), completed: at(THU, '09:40'), visits: [{ days: [THU] }] },
        { n: 2, status: 'in_progress', started: at(THU, '08:20'), visits: [{ days: [THU], crew: 'Crew B' }] },
        { n: 3, visits: [{ days: [THU], at: '13:00', crew: null }] },
        { n: 4, visits: [{ days: [FRI], at: '08:00' }] },
      ],
      THU,
      '10:00',
      ['Safety meeting Friday 7 AM', 'Trucks washed by noon'],
    );
    expect(b.ticker.map((t) => t.text)).toEqual([
      'Crew A finished Sample1 at 9:40 AM',
      'Sample2, Testville: In progress',
      'Sample3, Testville: Scheduled, 1:00 PM',
      'Sample1, Testville: Done',
      'Safety meeting Friday 7 AM',
      'Tomorrow: first start 8:00 AM, Crew A, Sample4',
      'This week: 4 installs, 1 done',
      'Trucks washed by noon',
    ]);
  });
});

describe('nothing private, whatever a field holds', () => {
  it('a $ amount typed anywhere is taken out here too', () => {
    const b = board([{ n: 1, name: 'Lee $450', visits: [{ days: [THU], crew: 'Crew A $20', timeframe: 'pay $99', parts: ['Foam ($1,200)', '$300'] }], over: { work: ['Batts $75.50'] } }], THU, '10:00', ['Bonus $500']);
    expect(JSON.stringify(b)).not.toMatch(/\$|450|1,200|75\.50|500/);
  });

  it('the answer of the database is taken only as planned: one key more, and it is refused', () => {
    const good = JSON.parse(JSON.stringify(garageData([garageJob({ n: 1, visits: [{ days: [THU] }] })]))) as Record<string, unknown> & { jobs: Record<string, unknown>[] };
    expect(garageReadSchema.safeParse(good).success).toBe(true);
    expect(garageReadSchema.safeParse({ on: false }).success).toBe(true);
    expect(garageReadSchema.safeParse({ on: false, jobs: [] }).success).toBe(false);
    expect(garageReadSchema.safeParse({ ...good, total: 1 }).success).toBe(false);
    expect(garageReadSchema.safeParse({ ...good, jobs: [{ ...good.jobs[0], phone: 'x' }] }).success).toBe(false);
    expect(garageReadSchema.safeParse({ ...good, jobs: [{ ...good.jobs[0], visits: [{ ...(good.jobs[0]!.visits as object[])[0], notes: 'x' }] }] }).success).toBe(false);
    expect(garageReadSchema.safeParse({ ...good, jobs: [{ ...good.jobs[0], key: '00000000-0000-0000-0000-000000000001' }] }).success).toBe(false);
  });
});

it('clock, pages and what counts as a change', () => {
  expect(clockText(new Date(at(THU, '14:05')))).toEqual({ time: '2:05', half: 'PM' });
  expect([0, 1, 6, 7, 12, 13].map((n) => pageCount(n))).toEqual([1, 1, 1, 2, 2, 3]);
  const jobs: JobSketch[] = [{ n: 1, visits: [{ days: [THU] }] }];
  expect(boardFingerprint(board(jobs, THU, '10:00'))).toBe(boardFingerprint(board(jobs, THU, '10:01')));
  expect(boardFingerprint(board(jobs))).not.toBe(boardFingerprint(board([{ ...jobs[0]!, status: 'in_progress' }])));
});

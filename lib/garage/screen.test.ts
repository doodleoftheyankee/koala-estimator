import { describe, expect, it } from 'vitest';
import type { GarageCard } from './board';
import { at } from './fixtures';
import { MESSAGE_REFUSED, readMessage, saysPrivate } from './messages';
import { buildId, isBehind, nextDelay, shouldReload, untilMidnight, untilNightlyReload } from './refresh';
import { boardTitle, keepPlaces, layoutFor, longTitle, nextRows, readAnswer, shiftAt, timeLines } from './screen';
import { needsNext, nextItem, placeNext, positionAfter, tickerRound, type Placed, type TickerItem } from './ticker';

const item = (id: string, kind: TickerItem['kind'] = 'job'): TickerItem => ({ id, kind, text: id });

describe('the ticker', () => {
  it('a message after every four items, each message at least once a round', () => {
    const round = (n: number, m: number) => tickerRound(Array.from({ length: n }, (_, i) => item(`j${i}`)), Array.from({ length: m }, (_, i) => item(`m${i}`))).map((x) => x.id).join(' ');
    expect(round(5, 1)).toBe('j0 j1 j2 j3 m0 j4');
    expect(round(9, 1)).toBe('j0 j1 j2 j3 m0 j4 j5 j6 j7 m0 j8');
    expect(round(2, 3)).toBe('j0 j1 m0 m1 m2');
    expect(round(0, 1)).toBe('m0');
    expect(round(0, 0)).toBe('');
  });

  it('runs an hour with new data every minute: no overlap, no gap, never a jump, few on the line', () => {
    const [speed, view, ahead] = [120, 1620, 400];
    let round = Array.from({ length: 7 }, (_, i) => item(`a${i}`));
    let [pos, last]: [number, Placed | null] = [0, null];
    let line: Array<Placed & { id: string }> = [];
    const before = new Map<string, number>();
    let serial = 0;
    let most = 0;
    for (let ms = 0; ms < 3_600_000; ms += 250) {
      if (ms && ms % 60_000 === 0) {
        round = Array.from({ length: 1 + ((ms / 60_000) % 9) }, (_, i) => item(`b${ms}-${i}`));
        pos = positionAfter(round, 'gone', pos);
      }
      while (needsNext(last, ms, speed, view, ahead)) {
        const n = nextItem(round, pos)!;
        pos = n.at;
        const placed = placeNext(last, ms, speed, view, 150 + ((serial * 97) % 700));
        if (last) expect(placed.x).toBeCloseTo(last.x + last.width, 6);
        last = placed;
        line.push({ ...placed, id: String(serial++) });
      }
      line = line.filter((p) => p.x + p.width - (ms / 1000) * speed > 0);
      most = Math.max(most, line.length);
      for (const p of line) {
        const now = p.x - (ms / 1000) * speed;
        if (before.has(p.id)) expect(now).toBeLessThan(before.get(p.id)!);
        before.set(p.id, now);
      }
    }
    expect(most).toBeLessThanOrEqual(14);
  });

  it('starts at the right edge, also after the line ran dry', () => {
    expect(placeNext(null, 10_000, 120, 1600, 300)).toEqual({ x: 2800, width: 300 });
    expect(placeNext({ x: 0, width: 100 }, 60_000, 120, 1600, 300).x).toBe(1600 + 7200);
  });

  it('new data: goes on after the item it said last, and starts again when that one is gone', () => {
    const round = ['a', 'b', 'c'].map((x) => item(x));
    expect([positionAfter(round, 'b', 2), positionAfter(round, 'c', 1), positionAfter(round, 'gone', 2), positionAfter(round, null, 2)]).toEqual([2, 3, 0, 0]);
    expect(nextItem(round, 3)?.item.id).toBe('a');
    expect(nextItem([], 0)).toBeNull();
  });
});

describe('asking again', () => {
  const day = new Date(at('2026-12-24', '14:00'));
  const night = new Date(at('2026-12-24', '22:00'));
  it('each minute by day, every five at night, and 1, 2, 4, 5 minutes after errors', () => {
    expect([nextDelay(day, 0, 0), nextDelay(day, 0, 1), nextDelay(night, 0, 0), nextDelay(new Date(at('2026-12-24', '05:00')), 0, 0), nextDelay(new Date(at('2026-12-24', '04:59')), 0, 0)]).toEqual([60_000, 65_000, 300_000, 60_000, 300_000]);
    expect([1, 2, 3, 4, 40].map((f) => nextDelay(day, f, 0) / 60_000)).toEqual([1, 2, 4, 5, 5]);
  });
  it('says how old it is after two misses or three minutes', () => {
    expect([isBehind(60_000, 0, 1, false), isBehind(60_000, 0, 2, false), isBehind(181_000, 0, 0, false), isBehind(301_000, 0, 0, true)]).toEqual([false, true, true, false]);
  });
  it('midnight and 3:30 AM in New York, on the days the clocks change too', () => {
    expect(untilMidnight(new Date(at('2026-12-24', '23:00')))).toBe(3_600_000);
    expect(untilMidnight(new Date(at('2027-03-14', '00:00')))).toBe(23 * 3_600_000);
    expect(untilMidnight(new Date(at('2027-11-07', '00:00')))).toBe(25 * 3_600_000);
    for (const d of ['2026-12-24', '2027-03-14', '2027-11-07']) {
      const now = new Date(new Date(at(d, '00:00')).getTime());
      expect(new Date(now.getTime() + untilNightlyReload(now, 0)).toISOString()).toBe(at(d, '03:30'));
    }
    expect(untilNightlyReload(new Date(at('2026-12-24', '03:30')), 0)).toBe(86_400_000);
  });
  it('a new version: one reload each, and never two in ten minutes', () => {
    const never = { build: null, at: -Infinity };
    expect([shouldReload('a', 'a', never, 0), shouldReload('a', 'b', never, 0), shouldReload('a', 'b', { build: 'b', at: 0 }, 9e9), shouldReload('a', 'c', { build: 'b', at: 0 }, 60_000), shouldReload('a', 'c', { build: 'b', at: 0 }, 600_000)]).toEqual([false, true, false, false, true]);
    expect([buildId({}), buildId({ VERCEL_GIT_COMMIT_SHA: 'c' }), buildId({ VERCEL_DEPLOYMENT_ID: 'd', VERCEL_GIT_COMMIT_SHA: 'c' })]).toEqual(['dev', 'c', 'd']);
  });
});

describe('messages', () => {
  const today = '2026-12-24';
  it('plain, short, with an optional last day', () => {
    expect(readMessage({ body: '  Safety  meeting\nFriday 7 AM ', last_day: '2026-12-25' }, today)).toEqual({ ok: true, body: 'Safety meeting Friday 7 AM', lastDay: '2026-12-25' });
    expect(readMessage({ body: 'x'.repeat(90) }, today)).toMatchObject({ ok: true, lastDay: null });
    expect(readMessage({ body: 'x'.repeat(91) }, today)).toMatchObject({ ok: false, field: 'body' });
    expect(readMessage({ body: ' ' }, today)).toMatchObject({ ok: false, field: 'body' });
    expect(readMessage({ body: 'Hi', last_day: '2026-12-23' }, today)).toMatchObject({ ok: false, field: 'last_day' });
    expect(readMessage({ body: 'Hi', last_day: 'soon' }, today)).toMatchObject({ ok: false, field: 'last_day' });
  });
  it('no price, phone number, email or code', () => {
    for (const t of ['Bonus $50', '1200.00 left', '50 dollars each', 'Call 555-010-7706', 'Call (555) 010 7706', 'Write a@example.com', 'Alarm code 4411', 'Gate PIN is 9911']) {
      expect([t, saysPrivate(t)]).toEqual([t, true]);
      expect(readMessage({ body: t }, today)).toEqual({ ok: false, field: 'body', error: MESSAGE_REFUSED });
    }
    for (const t of ['Safety meeting Friday 7 AM', 'Dress code Friday', '100% on time in 2026', 'Truck 12 back by 3:30 PM', 'R-49 bags on rack 4', 'Closed 12/24/2026', 'Pick up 1200 bags Monday']) expect([t, saysPrivate(t)]).toEqual([t, false]);
  });
  it('nor a phone number or a code however it is written (the same list as in the SQL test)', () => {
    const phones = ['302 - 555 - 0142', '302–555–0142', '(302) 555–0142', '302 — 555 — 0142', '302\u2011555\u20110142', '302\u00a0555\u00a00142', '302\u200b-\u200b555-0142', '302.555.0142', '302/555/0142', '302 • 555 • 0142', '555 - 0142'];
    const codes = ['pin 4451', 'pin4451', 'PIN# 4451', 'gatecode 4451', 'gate-code 4451', 'lock-box 4451', 'lockbox – 4451', 'keycode 4451', 'key-pad 4451', 'pass-code 4451', 'combination 4451', 'Gate 4451'];
    for (const t of [...phones, ...codes, ...phones.map((p) => `Call the office ${p}`), 'The gate code for 12 Elm is 4451', '4451 is the door code']) expect([t, readMessage({ body: t }, today).ok]).toEqual([t, false]);
  });
  it('a code in any plain spelling, a price or a phone beside a date; dates, times and counts are fine (the same lists as in the SQL test)', () => {
    const refused = [
      'Alarm is now 4451', 'Alarm set to 4451', 'PIN: 4 4 5 1', 'Pin 4-4-5-1', 'Side gate - use 4451', 'gate code 44', 'Gate code 12/24', 'Pin is now 44', '4451 opens the side gate', 'Use 4451 for the alarm', '4 4 5 1 is the door code', 'Garage door 4451', 'Lock combo on shed 12-24-26', 'Padlock: 445', 'Dress code Friday, gate code 4451', 'Alarm 4451 from 7 AM', 'Gate opens w/ 4451 on 12/24/2026',
      'Use 4451 to get in', 'To get in use 4451', 'Safe is 4451', 'Safe: 4 4 5 1', 'The shop safe uses 4451', '4451 for the safe', '4451 opens the shop', '4451 unlocks the shed', 'Shed opens with 4451', 'To open the shed: 4451', 'Enter 4451 at the back', 'Garage 4451', 'Garage: 4 4 5 1', 'Side garage 4451', 'Garage opens with 4451', 'Garage is now 4451', '4451 is the garage', 'Key box 4451',
      '12.30 each', 'Cellulose at 12.30', 'Lunch at 12.30 each', 'Bags from 5.00', 'Owed 1,200.50 by Friday',
      'Closed 12/24/2026, call 302-555-0142', 'Dec 24 302 555 0142', '2026-12-24 302.555.0142', 'at 7 AM 3025550142', '12-24-302-5550',
    ];
    const fine = [
      'Closed 12-24-2026', 'Closed 12.24.2026', 'Closed 2026-12-24 to 2026-12-26', 'Closed Dec 24-26 2026', 'Closed December 24 to January 2, 2027', 'Closed 12/24-12/26', 'Closed 12/24/26 - 1/2/27', 'Lunch at 12.30 today', 'Lunch 12.30 PM', 'Trucks back by 3.30', '5.00 stars', 'Alarm test Friday 7 AM', 'Gate closes at 5:30 PM', 'Side gate stays shut until 12/28/2026', 'Side gate shut Dec 24-26 2026', 'Dress code Friday 12/24', 'Blower door training Monday 7:30', 'Garage: 1200 bags to unload', '150 bags at the side door', 'Gate 2 is stuck', 'New gate code Monday, ask Greta', '4.9 stars, 212 reviews',
      'Drive safe, 1200 miles this week', 'Stay safe, 365 days with no accident', 'Garage sale at 1907 Old Baltimore Pike', 'New shop opens Monday at 1907 Old Baltimore Pike', 'Open house 12/24 at 5:30 PM', 'Garage swept by 3:30 PM', '1200 garage ceilings since May', 'Get in by 6:45 AM', 'Shop opens 6:30 AM', 'Open jobs: 124',
    ];
    expect(refused.filter((t) => !saysPrivate(t))).toEqual([]);
    expect(fine.filter(saysPrivate)).toEqual([]);
  });
  it('a refusal says what to change, for a message with none of them', () => {
    expect(MESSAGE_REFUSED).toMatch(/door codes.*12:30 PM.*12\/24\/2026/);
  });
});

describe('the picture', () => {
  const card = (key: string, status = 'scheduled') => ({ key, status }) as unknown as GarageCard;
  it('a job keeps its place while its page is up; one that left goes, a new one comes last', () => {
    expect(keepPlaces(['a', 'b', 'c'], [card('d'), card('c', 'done'), card('a')]).map((c) => `${c.key} ${c.status}`)).toEqual(['a scheduled', 'c done', 'd scheduled']);
    expect(keepPlaces([], [card('b'), card('a')]).map((c) => c.key)).toEqual(['b', 'a']);
  });
  it('few jobs get big cards', () => {
    expect([0, 1, 2, 3, 4, 5, 6].map(layoutFor)).toEqual(['one', 'one', 'two', 'four', 'four', 'six', 'six']);
  });
  it('beside "Load today" only as many of tomorrow\'s jobs as fit under it, and never a cut "+3 more"', () => {
    // The panel's height in the picture's units: its title and border, a row for each job, "+n more".
    const height = (jobs: number, shown: number) => 64 + shown * 97 + (shown < jobs ? 62 : 0);
    for (let lines = 1; lines <= 7; lines++) {
      for (const signedOnly of [false, true]) {
        const load = { lines: Array.from({ length: lines }, () => ({ name: 'x', qty: '1' })), signedOnly };
        const left = 786 - 22 - (80 + Math.min(lines, 5) * 52 + (lines > 5 ? -11 : 0) + (signedOnly ? 42 : 0));
        for (let jobs = 1; jobs <= 12; jobs++) {
          const shown = nextRows(jobs, load, true);
          expect([lines, signedOnly, jobs, height(jobs, shown) <= left, shown > 0]).toEqual([lines, signedOnly, jobs, true, true]);
        }
      }
    }
    expect([nextRows(5, null, true), nextRows(6, null, true), nextRows(7, null, false), nextRows(9, null, false)]).toEqual([5, 4, 7, 6]);
  });
  it('a long arrival window takes two lines, a short one or a time one', () => {
    expect(['8–10 AM', '10:30 AM', '8:30–10:30 AM', '11 AM–1 PM', '10:30 AM–12:30 PM'].map(timeLines)).toEqual([['8–10 AM'], ['10:30 AM'], ['8:30–', '10:30 AM'], ['11 AM–', '1 PM'], ['10:30 AM–', '12:30 PM']]);
  });
  it('a street as the title is drawn small enough to show whole; a last name stays large', () => {
    expect(['1907 Old Baltimore Pike', '14 Kirkwood Highway', '12 Test St', 'Whitfield', 'van der Berg', 'Install'].map(longTitle)).toEqual([true, true, false, false, false, false]);
  });
  it('a board of a day that is over is never called today’s', () => {
    expect(boardTitle('2026-12-24', '2026-12-24')).toBe('Today’s jobs');
    expect(boardTitle('2026-12-24', '2026-12-25')).toBe('Thursday’s jobs');
  });
  it('the slow walk stays within the margins and moves at every step', () => {
    for (let i = 0; i < 40; i += 1) {
      const [x, y] = shiftAt(i);
      expect(Math.max(Math.abs(x), Math.abs(y))).toBeLessThanOrEqual(6);
      expect(shiftAt(i + 1)).not.toEqual([x, y]);
    }
  });
  it('only Koala’s own words turn the screen off; anything else is an error', () => {
    const on = { state: 'on', board: { day: '2026-12-24', cards: [] } };
    expect(readAnswer(200, on)).toBe('on');
    expect(readAnswer(404, { state: 'off' })).toBe('off');
    for (const [status, body] of [[404, null], [404, '<html>'], [200, { state: 'off' }], [200, { state: 'on' }], [200, null], [503, { state: 'down' }], [500, on], [302, null]] as const) expect(readAnswer(status, body), `${status}`).toBe('error');
  });
});

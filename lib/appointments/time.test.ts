import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { localToInstant, parseDuration, parseServiceMinderDateTime, resolveLocalTime } from './time';

const NY = 'America/New_York';
const iso = (ymd: string, hh: number, mm: number, ss: number, tz = NY) => localToInstant(ymd, hh, mm, ss, tz).toISOString();

describe('localToInstant', () => {
  it('reads a wall-clock time in the zone, winter and summer', () => {
    expect(iso('2026-12-01', 8, 15, 0)).toBe('2026-12-01T13:15:00.000Z'); // EST, UTC-5
    expect(iso('2026-07-01', 8, 15, 0)).toBe('2026-07-01T12:15:00.000Z'); // EDT, UTC-4
    expect(iso('2026-12-01', 23, 59, 59)).toBe('2026-12-02T04:59:59.000Z'); // still Dec 1 in New York
    expect(iso('2026-12-01', 0, 0, 0)).toBe('2026-12-01T05:00:00.000Z');
  });

  it('moves a time the clocks skip forward by the switch (spring forward)', () => {
    // 2026-03-08: 2:00 AM EST becomes 3:00 AM EDT; 2:00-2:59 never happens.
    expect(resolveLocalTime('2026-03-08', 2, 30, 0, NY)).toEqual({ instant: new Date('2026-03-08T07:30:00.000Z'), kind: 'gap' });
    expect(iso('2026-03-08', 2, 0, 0)).toBe('2026-03-08T07:00:00.000Z'); // = 3:00 AM EDT
    expect(resolveLocalTime('2026-03-08', 1, 59, 59, NY)).toEqual({ instant: new Date('2026-03-08T06:59:59.000Z'), kind: 'exact' });
    expect(resolveLocalTime('2026-03-08', 3, 0, 0, NY)).toEqual({ instant: new Date('2026-03-08T07:00:00.000Z'), kind: 'exact' });
  });

  it('takes the first, earlier reading of a time that happens twice (fall back)', () => {
    // 2026-11-01: 2:00 AM EDT becomes 1:00 AM EST; 1:00-1:59 happens twice.
    expect(resolveLocalTime('2026-11-01', 1, 30, 0, NY)).toEqual({ instant: new Date('2026-11-01T05:30:00.000Z'), kind: 'overlap' });
    expect(resolveLocalTime('2026-11-01', 1, 0, 0, NY).kind).toBe('overlap');
    expect(resolveLocalTime('2026-11-01', 0, 59, 0, NY)).toEqual({ instant: new Date('2026-11-01T04:59:00.000Z'), kind: 'exact' });
    expect(resolveLocalTime('2026-11-01', 2, 0, 0, NY)).toEqual({ instant: new Date('2026-11-01T07:00:00.000Z'), kind: 'exact' });
  });

  it('works in any zone, with or without DST, either hemisphere', () => {
    expect(iso('2026-12-01', 8, 15, 0, 'America/Los_Angeles')).toBe('2026-12-01T16:15:00.000Z');
    expect(iso('2026-03-08', 2, 30, 0, 'America/Los_Angeles')).toBe('2026-03-08T10:30:00.000Z'); // gap -> 3:30 AM PDT
    expect(iso('2026-12-01', 8, 15, 0, 'America/Phoenix')).toBe('2026-12-01T15:15:00.000Z');
    expect(iso('2026-07-01', 8, 15, 0, 'America/Phoenix')).toBe('2026-07-01T15:15:00.000Z'); // no DST
    expect(iso('2026-12-01', 8, 15, 0, 'Asia/Kolkata')).toBe('2026-12-01T02:45:00.000Z'); // half-hour offset
    expect(iso('2026-03-29', 1, 30, 0, 'Europe/London')).toBe('2026-03-29T01:30:00.000Z'); // gap -> 2:30 AM BST
    expect(iso('2026-10-04', 2, 30, 0, 'Australia/Sydney')).toBe('2026-10-03T16:30:00.000Z'); // gap -> 3:30 AM AEDT
    expect(iso('2026-04-05', 2, 30, 0, 'Australia/Sydney')).toBe('2026-04-04T15:30:00.000Z'); // overlap: first (AEDT)
    expect(iso('2026-12-01', 8, 15, 0, 'UTC')).toBe('2026-12-01T08:15:00.000Z');
  });

  it('rejects a bad date, time or zone', () => {
    expect(() => localToInstant('2026-02-30', 8, 0, 0, NY)).toThrow(RangeError);
    expect(() => localToInstant('12/1/2026', 8, 0, 0, NY)).toThrow(RangeError);
    expect(() => localToInstant('2026-12-01', 24, 0, 0, NY)).toThrow(RangeError);
    expect(() => localToInstant('2026-12-01', 8, 60, 0, NY)).toThrow(RangeError);
    expect(() => localToInstant('2026-12-01', 8, 0, 1.5, NY)).toThrow(RangeError);
    expect(() => localToInstant('2026-12-01', 8, 0, 0, 'Mars/Base')).toThrow(RangeError);
  });

  it('gives back the instant whose wall clock it was given (the first one when it happens twice)', () => {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: NY,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    fc.assert(
      fc.property(fc.integer({ min: Date.UTC(2020, 0, 1) / 1000, max: Date.UTC(2035, 11, 31) / 1000 }), (secs) => {
        const t = secs * 1000;
        const p = Object.fromEntries(parts.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
        const r = resolveLocalTime(`${p.year}-${p.month}-${p.day}`, Number(p.hour) % 24, Number(p.minute), Number(p.second), NY);
        expect(r.kind).not.toBe('gap');
        if (r.kind === 'exact') expect(r.instant.getTime()).toBe(t);
        else expect([t, t - 3_600_000]).toContain(r.instant.getTime());
      }),
      { numRuns: 500 },
    );
  });
});

describe('parseServiceMinderDateTime', () => {
  const read = (s: string | null | undefined, tz = NY) => parseServiceMinderDateTime(s, tz);

  it('reads the download\'s "M/D/YYYY h:mm:ss AM" in the business zone', () => {
    expect(read('12/1/2026 8:15:00 AM')).toEqual({ startsAt: '2026-12-01T13:15:00.000Z', localDay: '2026-12-01', kind: 'exact' });
    expect(read('12/01/2026 08:15:00 am')?.startsAt).toBe('2026-12-01T13:15:00.000Z');
    expect(read('12/1/2026 8:15 AM')?.startsAt).toBe('2026-12-01T13:15:00.000Z');
    expect(read('12/1/2026 8:15 p.m.')?.startsAt).toBe('2026-12-02T01:15:00.000Z');
    expect(read('12/1/2026 8:15 AM')?.startsAt).toBe('2026-12-01T13:15:00.000Z'); // narrow no-break space
    expect(read('  12/1/2026 8:15:00 AM  ')?.startsAt).toBe('2026-12-01T13:15:00.000Z');
    expect(read('12/1/2026 8:15:00 AM', 'America/Los_Angeles')?.startsAt).toBe('2026-12-01T16:15:00.000Z');
  });

  it('reads 12 AM as midnight and 12 PM as noon', () => {
    expect(read('12/1/2026 12:00:00 AM')).toEqual({ startsAt: '2026-12-01T05:00:00.000Z', localDay: '2026-12-01', kind: 'exact' });
    expect(read('12/1/2026 12:30:00 AM')?.startsAt).toBe('2026-12-01T05:30:00.000Z');
    expect(read('12/1/2026 12:00:00 PM')?.startsAt).toBe('2026-12-01T17:00:00.000Z');
    expect(read('12/1/2026 12:30:00 PM')?.startsAt).toBe('2026-12-01T17:30:00.000Z');
    expect(read('12/1/2026 1:00:00 PM')?.startsAt).toBe('2026-12-01T18:00:00.000Z');
    expect(read('12/1/2026 11:59:59 PM')).toEqual({ startsAt: '2026-12-02T04:59:59.000Z', localDay: '2026-12-01', kind: 'exact' });
  });

  it('reads a 24-hour time and a local ISO time', () => {
    expect(read('12/1/2026 14:05')?.startsAt).toBe('2026-12-01T19:05:00.000Z');
    expect(read('12/1/2026 0:15')?.startsAt).toBe('2026-12-01T05:15:00.000Z');
    expect(read('2026-12-01 08:15:00')?.startsAt).toBe('2026-12-01T13:15:00.000Z');
    expect(read('2026-12-01T08:15')?.startsAt).toBe('2026-12-01T13:15:00.000Z');
  });

  it('handles DST: a skipped time moves forward an hour, a repeated time is the first', () => {
    expect(read('3/8/2026 2:30:00 AM')).toEqual({ startsAt: '2026-03-08T07:30:00.000Z', localDay: '2026-03-08', kind: 'gap' });
    expect(read('11/1/2026 1:30:00 AM')).toEqual({ startsAt: '2026-11-01T05:30:00.000Z', localDay: '2026-11-01', kind: 'overlap' });
  });

  it('is null for anything that is not a real date and time', () => {
    for (const bad of [
      '',
      '   ',
      '13/1/2026 8:00 AM', // month 13
      '2/30/2026 8:00 AM',
      '2/29/2026 8:00 AM', // not a leap year
      '12/1/2026 13:00 PM',
      '12/1/2026 0:15 AM',
      '12/1/2026 8:60 AM',
      '12/1/2026 8:15:60 AM',
      '12/1/2026 24:00',
      '12/1/2026', // no time
      '12/1/26 8:00 AM', // two-digit year
      '2026-12-01T08:15:00Z', // an offset is not the download's format
      'tomorrow at 8',
    ]) {
      expect(read(bad), bad).toBeNull();
    }
    expect(read(null)).toBeNull();
    expect(read(undefined)).toBeNull();
    expect(read('12/1/2026 8:15:00 AM', 'Not/AZone')).toBeNull();
  });
});

describe('parseDuration', () => {
  it('reads the download\'s durations in minutes', () => {
    expect(parseDuration('30 mins')).toBe(30);
    expect(parseDuration('1 hour')).toBe(60);
    expect(parseDuration('1 hour 30 mins')).toBe(90);
    expect(parseDuration('2 hours')).toBe(120);
    expect(parseDuration('1 day')).toBe(1440);
    expect(parseDuration('1 day 2 hours')).toBe(1560);
    expect(parseDuration('45 Minutes')).toBe(45);
    expect(parseDuration('1 min')).toBe(1);
    expect(parseDuration('0 mins')).toBe(0);
  });

  it('reads the usual other spellings', () => {
    expect(parseDuration('1.5 hours')).toBe(90);
    expect(parseDuration('1 hr 15 min')).toBe(75);
    expect(parseDuration('2 hrs')).toBe(120);
    expect(parseDuration('1h 30m')).toBe(90);
    expect(parseDuration('1h30m')).toBe(90);
    expect(parseDuration('1 hour, 30 minutes')).toBe(90);
    expect(parseDuration('1 hour and 30 minutes')).toBe(90);
    expect(parseDuration('1:30')).toBe(90);
    expect(parseDuration('  2 HOURS ')).toBe(120);
  });

  it('is null when there is no duration it can read', () => {
    for (const bad of ['', '  ', '30', 'soon', 'hours 2', '2 weeks', '1 hour 30', 'an hour', '1:75']) {
      expect(parseDuration(bad), bad).toBeNull();
    }
    expect(parseDuration(null)).toBeNull();
    expect(parseDuration(undefined)).toBeNull();
  });

  it('is null for a length over two weeks (a typo: the database keeps minutes as a 32-bit number)', () => {
    expect(parseDuration('14 days')).toBe(20160);
    expect(parseDuration('15 days')).toBeNull();
    expect(parseDuration('9999999 days')).toBeNull();
    expect(parseDuration('99999999999999999999 mins')).toBeNull();
    expect(parseDuration('999:59')).toBeNull();
  });
});

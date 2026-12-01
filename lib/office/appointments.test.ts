import { describe, expect, it } from 'vitest';
import {
  addressLine,
  appointmentsHref,
  durationWords,
  groupByDay,
  importCountsLine,
  mapsHref,
  parseKind,
  parseRange,
  rangeBounds,
  whoGoes,
} from './appointments';

describe('the list filters', () => {
  it('reads ?range= and ?kind=, anything else is the default', () => {
    expect(parseRange(undefined)).toBe('next');
    expect(parseRange('past')).toBe('past');
    expect(parseRange(['past', 'next'])).toBe('past');
    expect(parseRange('yesterday')).toBe('next');
    expect(parseKind(undefined)).toBeNull();
    expect(parseKind('install')).toBe('install');
    expect(parseKind(['estimate'])).toBe('estimate');
    expect(parseKind('quote')).toBeNull();
  });

  it('builds links that keep each other, the defaults left out', () => {
    expect(appointmentsHref({ range: 'next', kind: null })).toBe('/appointments');
    expect(appointmentsHref({ range: 'past', kind: null })).toBe('/appointments?range=past');
    expect(appointmentsHref({ range: 'next', kind: 'install' })).toBe('/appointments?kind=install');
    expect(appointmentsHref({ range: 'past', kind: 'estimate' })).toBe('/appointments?range=past&kind=estimate');
  });
});

describe('rangeBounds', () => {
  it('the next 30 days start at midnight today, business time', () => {
    const b = rangeBounds('2026-12-01', 'next');
    expect(b).toMatchObject({ firstDay: '2026-12-01', lastDay: '2026-12-30' });
    // Eastern: midnight is 05:00 UTC in winter.
    expect(b.from).toBe('2026-12-01T05:00:00.000Z');
    expect(b.to).toBe('2026-12-31T05:00:00.000Z');
  });

  it('the past 7 days end at midnight today', () => {
    const b = rangeBounds('2026-12-01', 'past');
    expect(b).toMatchObject({ firstDay: '2026-11-24', lastDay: '2026-11-30' });
    expect(b.from).toBe('2026-11-24T05:00:00.000Z');
    expect(b.to).toBe('2026-12-01T05:00:00.000Z');
  });

  it('crosses a clock change by whole business days', () => {
    // 2026-03-08: the clocks go forward; midnight before is 05:00 UTC, the one after 04:00 UTC.
    const b = rangeBounds('2026-03-07', 'next');
    expect(b.from).toBe('2026-03-07T05:00:00.000Z');
    expect(b.to).toBe('2026-04-06T04:00:00.000Z');
  });
});

describe('groupByDay', () => {
  const row = (id: string, day: string, startsAt: string) => ({ id, day, startsAt });
  const rows = [
    row('c', '2026-12-02', '2026-12-02T15:00:00Z'),
    row('a', '2026-12-01', '2026-12-01T17:30:00Z'),
    row('b', '2026-12-01', '2026-12-01T13:15:00Z'),
  ];

  it('the coming days soonest first, each by start time', () => {
    expect(groupByDay(rows, 'next').map((g) => [g.day, g.rows.map((r) => r.id)])).toEqual([
      ['2026-12-01', ['b', 'a']],
      ['2026-12-02', ['c']],
    ]);
  });

  it('the past days latest first (yesterday on top), each still by start time', () => {
    expect(groupByDay(rows, 'past').map((g) => [g.day, g.rows.map((r) => r.id)])).toEqual([
      ['2026-12-02', ['c']],
      ['2026-12-01', ['b', 'a']],
    ]);
  });
});

describe('row words', () => {
  it('says how long as the booking wrote it, else from the minutes', () => {
    expect(durationWords(90, '1 hour 30 mins')).toBe('1 hour 30 mins');
    expect(durationWords(90, null)).toBe('1 h 30 min');
    expect(durationWords(120, '  ')).toBe('2 h');
    expect(durationWords(45, null)).toBe('45 min');
    expect(durationWords(0, null)).toBeNull();
    expect(durationWords(null, null)).toBeNull();
  });

  it('writes the address with what the booking has', () => {
    const a = { street: '12 Sample Street', street2: 'Apt 2', city: 'Testville', state: 'PA', zip: '19001' };
    expect(addressLine(a)).toBe('12 Sample Street, Apt 2, Testville PA 19001');
    expect(addressLine({ ...a, street2: null, state: null })).toBe('12 Sample Street, Testville 19001');
    expect(addressLine({ street: null, street2: null, city: null, state: null, zip: null })).toBeNull();
  });

  it('links the address to a maps search, never with nothing to search', () => {
    const href = mapsHref({ street: '12 Sample Street', street2: 'Apt 2', city: 'Testville', state: 'PA', zip: '19001' })!;
    expect(href.startsWith('https://www.google.com/maps/search/?api=1&query=')).toBe(true);
    expect(decodeURIComponent(href.split('query=')[1]!)).toBe('12 Sample Street, Testville PA 19001');
    expect(mapsHref({ street: null, street2: null, city: null, state: 'PA', zip: null })).toBeNull();
  });

  it('says who goes, and warns when nobody does', () => {
    const base = { assignedName: null, agentName: null, additionalAgents: [] as string[], crewName: null };
    expect(whoGoes({ ...base, kind: 'install', crewName: 'Crew A' })).toEqual({ text: 'Crew A', warn: false });
    expect(whoGoes({ ...base, kind: 'install', agentName: 'Kendall Crewman', additionalAgents: ['Blake Installer'] })).toEqual({
      text: 'No crew (Kendall Crewman, Blake Installer)',
      warn: true,
    });
    expect(whoGoes({ ...base, kind: 'install' })).toEqual({ text: 'No crew', warn: true });
    expect(whoGoes({ ...base, kind: 'estimate', assignedName: 'Riley', agentName: 'Riley Tester' })).toEqual({ text: 'Riley', warn: false });
    expect(whoGoes({ ...base, kind: 'estimate', agentName: 'Morgan Sample' })).toEqual({ text: 'Morgan Sample (not on the team)', warn: true });
    expect(whoGoes({ ...base, kind: 'estimate' })).toEqual({ text: 'Nobody assigned', warn: true });
    expect(whoGoes({ ...base, kind: 'other', agentName: 'Morgan Sample' })).toEqual({ text: 'Morgan Sample (not on the team)', warn: false });
  });

  it('counts an import in one line', () => {
    expect(importCountsLine({ added: 3, updated: 1, unchanged: 6, removed: 0 })).toBe('3 added · 1 updated · 6 unchanged · 0 removed');
  });
});

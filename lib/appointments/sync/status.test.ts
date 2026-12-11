// What the Schedule page and the import page say about automatic updates, from the status row the
// owner and the office read: "Last updated 10:32 AM", what went wrong in plain words, the names that
// need a choice, and whether an update is due. Never anything of the key.
import { describe, expect, it } from 'vitest';
import { describeSync, parseSyncState, SYNC_STATE_COLUMNS, type SyncStatus } from './status';

const NY = 'America/New_York';
const NOW = new Date('2026-12-03T15:40:00Z'); // 10:40 AM in New York

const row = (over: Record<string, unknown> = {}) => ({
  source: 'serviceminder',
  connected: true,
  auto_sync: true,
  connection_saved_at: '2026-12-01T14:00:00Z',
  test_ok_at: '2026-12-01T14:05:00Z',
  last_attempt_at: '2026-12-03T15:32:00Z',
  last_finished_at: '2026-12-03T15:32:20Z',
  last_success_at: '2026-12-03T15:32:20Z',
  last_status: 'ok',
  last_via: 'download',
  last_complete: true,
  last_counts: { row_count: 10, added: 1, updated: 2, unchanged: 7, removed: 0, cancelled: 0, problems: 0 },
  last_error_kind: null,
  last_error: null,
  needs_choice: { services: [], people: [] },
  running_since: null,
  ...over,
});
const status = (over: Record<string, unknown> = {}): SyncStatus => {
  const s = parseSyncState(row(over));
  if (!s) throw new Error('did not parse');
  return s;
};
const say = (over: Record<string, unknown> = {}) => describeSync(status(over), NOW, NY);

describe('the status row', () => {
  it('reads only status columns: nothing of the key or the ServiceMinder user', () => {
    expect(SYNC_STATE_COLUMNS).not.toMatch(/key|sealed|user_id|last4/);
    expect(parseSyncState(null)).toBeNull();
    expect(parseSyncState({ nonsense: true })).toBeNull();
  });
});

describe('describeSync', () => {
  it('says when it was last updated, as a time today', () => {
    expect(say()).toMatchObject({ updated: 'Last updated 10:32 AM', problem: null, needsChoice: null, due: false, on: true });
  });

  it('with the day when it was not today', () => {
    expect(say({ last_success_at: '2026-12-02T20:05:00Z', last_finished_at: '2026-12-02T20:05:00Z' }).updated).toBe('Last updated Dec 2 · 3:05 PM');
  });

  it('is due when the last success is over an hour old, or there is none (opening the app runs one at most once an hour)', () => {
    expect(say({ last_success_at: '2026-12-03T15:20:00Z' }).due).toBe(false);
    expect(say({ last_success_at: '2026-12-03T14:41:00Z' }).due).toBe(false);
    expect(say({ last_success_at: '2026-12-03T14:39:00Z' }).due).toBe(true);
    expect(say({ last_success_at: null }).due).toBe(true);
    expect(say({ last_success_at: null }).updated).toBe('Not updated from ServiceMinder yet');
    expect(say({ auto_sync: false, last_success_at: null }).due).toBe(false);
  });

  it('says what went wrong, in plain words, with the last good update kept', () => {
    const s = say({
      last_status: 'failed',
      last_finished_at: '2026-12-03T15:39:00Z',
      last_success_at: '2026-12-03T13:00:00Z',
      last_error_kind: 'bad_key',
      last_error: 'ServiceMinder did not accept the API key. Check it in ServiceMinder (Control Panel, API Keys) and paste it again.',
    });
    expect(s.updated).toBe('Last updated 8:00 AM');
    expect(s.problem).toEqual({
      tone: 'bad',
      title: 'The 10:39 AM update did not work: ServiceMinder did not accept the API key',
      text: 'ServiceMinder did not accept the API key. Check it in ServiceMinder (Control Panel, API Keys) and paste it again.',
    });
    expect(say({ last_status: 'failed', last_error_kind: 'unavailable', last_error: 'ServiceMinder could not be reached.' }).problem!.title).toMatch(/ServiceMinder did not answer/);
    expect(say({ last_status: 'failed', last_error_kind: 'columns_changed', last_error: 'x' }).problem!.title).toMatch(/download changed/);
    // What could not be read: the download, or the appointment list read instead of it.
    expect(say({ last_status: 'failed', last_error_kind: 'unreadable', last_error: 'x' }).problem!.title).toMatch(/: ServiceMinder's download could not be read$/);
    expect(say({ last_status: 'failed', last_via: 'query', last_error_kind: 'unreadable', last_error: 'x' }).problem!.title).toMatch(/: ServiceMinder's appointment list could not be read$/);
  });

  it('says when only new and changed appointments came in', () => {
    const s = say({ last_status: 'partial', last_complete: false, last_error_kind: 'incomplete', last_error: 'New and changed appointments were brought in; none was marked removed.' });
    expect(s.problem).toMatchObject({ tone: 'warn', title: 'Only new and changed appointments came in' });
  });

  it('says when part of a big download came in (the rest with the next update)', () => {
    const s = say({ last_status: 'partial', last_complete: false, last_error_kind: 'part_checked', last_error: 'Every appointment numbered up to 90003 was checked.' });
    expect(s.problem).toEqual({ tone: 'info', title: "Part of ServiceMinder's download came in", text: 'Every appointment numbered up to 90003 was checked.' });
  });

  it('says when the appointment list was read instead of the download', () => {
    const s = say({ last_via: 'query', last_error_kind: 'download_fallback', last_error: 'Koala read its appointment list instead.' });
    expect(s.problem).toMatchObject({ tone: 'info', title: "Read ServiceMinder's appointment list instead of the download" });
  });

  // Production, Dec 11: the saved user id was one ServiceMinder does not know, so every update read
  // the appointment list. A warning that says what to fix, not only that the list was read.
  it('says when ServiceMinder did not accept the user id (the list read instead), as a warning', () => {
    const text = "ServiceMinder's download could not be used, so Koala read its appointment list instead: ServiceMinder did not accept the user id.";
    expect(say({ last_via: 'query', last_error_kind: 'bad_user', last_error: text }).problem).toEqual({
      tone: 'warn',
      title: 'ServiceMinder did not accept the user id, so its appointment list was read instead of the download',
      text,
    });
    expect(say({ last_status: 'failed', last_via: null, last_error_kind: 'bad_user', last_error: 'x', last_success_at: null }).problem).toMatchObject({
      tone: 'bad',
      title: 'The 10:32 AM update did not work: ServiceMinder did not accept the user id',
    });
  });

  it('says when a row ServiceMinder sent could not be read (its booking kept as it was)', () => {
    const s = say({ last_error_kind: 'left_out', last_error: '1 appointment ServiceMinder sent could not be read (90003), so it was left out and kept as it was.', last_counts: { problems: 1 } });
    expect(s.problem).toEqual({ tone: 'warn', title: 'Some appointments from ServiceMinder could not be read', text: '1 appointment ServiceMinder sent could not be read (90003), so it was left out and kept as it was.' });
  });

  it("says when the download lacks a column or one of the business's questions the appointments here have (what they have kept), never as only new and changed ones", () => {
    const text = "ServiceMinder's download has no Parts and Attic access columns, which appointments in Koala have values for. Each appointment keeps what it has for them.";
    const s = say({ last_status: 'partial', last_via: 'download', last_complete: true, last_error_kind: 'columns_kept', last_error: text });
    expect(s.problem).toEqual({ tone: 'warn', title: "ServiceMinder's download lacks columns the appointments here have: test the connection again", text });
  });

  it('says how many rows had a problem whenever there were any', () => {
    expect(say().problems).toBeNull();
    expect(say({ last_counts: { problems: 2 } }).problems).toBe(
      '2 rows ServiceMinder sent had a problem in the last update (left out, or an install with no crew). Importing a download of the same days by hand lists each one.',
    );
    expect(say({ last_status: 'partial', last_error_kind: 'incomplete', last_error: 'x', last_counts: { problems: 1 } }).problems).toMatch(/^1 row ServiceMinder sent had a problem/);
  });

  it('lists the names that need a choice, and what happens to their appointments meanwhile', () => {
    expect(say({ needs_choice: { services: ['Attic Plus'], people: ['Jordan Placeholder', 'Sam Placeholder'] } }).needsChoice).toBe(
      'New in ServiceMinder, waiting for your choice: 1 service (Attic Plus) and 2 people (Jordan Placeholder, Sam Placeholder). Until you choose, appointments new to Koala with them are listed as Other, or with nobody assigned; those Koala already has keep their kind, and keep their team member and crew unless the new name now leads them or the team members Koala knows on them are now on another crew.',
    );
    expect(say({ needs_choice: { services: [], people: ['Jordan Placeholder'] } }).needsChoice).toMatch(/^New in ServiceMinder, waiting for your choice: 1 person \(Jordan Placeholder\)\./);
    // Said once, in the names' own banner: the update's warning of the same is not a second banner.
    expect(say({ last_status: 'ok', last_error_kind: 'needs_choice', last_error: '1 name in ServiceMinder waits for a choice.', needs_choice: { services: ['Attic Plus'], people: [] } }).problem).toBeNull();
  });

  it('says when an update is running, and when it is off or not connected', () => {
    expect(say({ running_since: '2026-12-03T15:39:30Z' }).running).toBe(true);
    // A lock older than 5 minutes is a run that stopped.
    expect(say({ running_since: '2026-12-03T15:20:00Z' }).running).toBe(false);
    expect(say({ auto_sync: false })).toMatchObject({ on: false, due: false });
    expect(say({ connected: false, auto_sync: false })).toMatchObject({ on: false, connected: false });
  });
});

// One automatic update, end to end against the ServiceMinder stand-in and an in-memory store: it
// runs only when the lock is had; it reads the saved key with the server's secret; it applies the
// planned rows through the import, marking appointments removed only when the data is complete; it
// records what happened in plain words (a wrong key, ServiceMinder down, a lost column, an empty
// download, names that need a choice, the list used instead of the download) and never the key;
// the test of the connection shows the import's preview and writes nothing.
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createServiceMinderMock, MOCK_API_KEY, MOCK_USER_ID } from '@/tests/mocks/serviceminder.mjs';
import type { AppointmentImportHeader, AppointmentImportRow, ExistingAppointment, ProfileLite } from '../plan';
import { STANDARD_COLUMNS } from '../serviceminder';
import type { SavedMappings } from '@/lib/office/appointmentImport';

vi.mock('server-only', () => ({}));
const { sealApiKey } = await import('./sealKey');
const { runServiceMinderSync, testServiceMinderConnection } = await import('./run');
type Store = import('./run').SyncStore;
type Finish = import('./run').SyncResult;
type Hold = import('./run').SyncHold;

const NY = 'America/New_York';
const SECRET = 'run-test-secret-0123456789abcdefghijklmnop';
const SAMPLE = fs.readFileSync(path.join(process.cwd(), 'lib', 'appointments', '__fixtures__', 'serviceminder-sample.csv'), 'utf8');
// Today is December 3rd, 2026 (10 AM in New York): the update covers November 19th to June 1st.
const NOW = new Date('2026-12-03T15:00:00Z');

const id = (n: number) => `a9100000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const p = (n: number, fullName: string, role: ProfileLite['role']): ProfileLite => ({ id: id(n), fullName, role, active: true });
const TEAM = [p(1, 'Riley Tester', 'estimator'), p(2, 'Kendall Crewman', 'crew'), p(3, 'Blake Installer', 'crew'), p(4, 'Taylor Fieldhand', 'crew'), p(5, 'Jamie Office', 'office')];
const CREW_A = { id: 'c9100000-0000-0000-0000-000000000001', name: 'Crew A', active: true };
const SAVED: SavedMappings = {
  services: [
    { name: 'Evaluation', kind: 'estimate' },
    { name: 'Residential Retrofit', kind: 'install' },
  ],
  people: [{ name: 'Morgan Sample', profileId: null }],
  parts: [],
};

const mock = createServiceMinderMock();
let server: http.Server;
let baseUrl = '';
beforeAll(async () => {
  server = http.createServer((req, res) => {
    if (!mock.handle(req, res)) res.writeHead(404).end();
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((ok) => server.close(() => ok())));

interface Fake extends Store {
  due: boolean;
  connection: { api_key_sealed: string; sm_user_id: string; saved_at: string } | null;
  state: { expected_columns: string[] | null; pending_download: unknown; last_attempt_at: string | null };
  saved: SavedMappings;
  scheduledInWindow: number;
  existing: ExistingAppointment[];
  /** Stored on the update's days and marked removed by an earlier automatic update. */
  removedByUpdate: ExistingAppointment[];
  /** Each apply, with what was held and when (the test's clock, which the database's follows here). */
  applied: Array<{ header: AppointmentImportHeader; rows: AppointmentImportRow[]; complete: boolean; hold: Hold; at: number }>;
  finished: Array<{ run: string; result: Finish }>;
  tests: Array<{ ok: boolean; columns: string[] | null; savedAt: string }>;
  /** The key saved now (a test of another key is not recorded). */
  savedNow: string | null;
  /** Each claim's arguments: [trigger, fresh enough (s), retry after a failure (s), lock (s)]. */
  claims: Array<[string, number, number, number]>;
  applyFails: boolean;
}

const SAVED_AT = '2026-12-03T14:30:00.123456+00:00';

function fakeStore(): Fake {
  const f: Fake = {
    due: true,
    connection: { api_key_sealed: sealApiKey(MOCK_API_KEY, SECRET), sm_user_id: MOCK_USER_ID, saved_at: SAVED_AT },
    state: { expected_columns: null, pending_download: null, last_attempt_at: null },
    saved: SAVED,
    scheduledInWindow: 0,
    existing: [],
    removedByUpdate: [],
    applied: [],
    finished: [],
    tests: [],
    savedNow: SAVED_AT,
    applyFails: false,
    claims: [],
    // The lock records when the run started, by the database's clock.
    claim: async (trigger, minAge, retry, lock) => {
      f.claims.push([trigger, minAge, retry, lock]);
      if (!f.due) return null;
      f.state.last_attempt_at = new Date(t).toISOString();
      return 'r9100000-0000-0000-0000-000000000001';
    },
    loadState: async () => f.state,
    loadConnection: async () => f.connection,
    loadContext: async () => ({ ok: true, context: { saved: f.saved, profiles: TEAM, crews: [CREW_A], crewMembers: [id(2), id(3), id(4)].map((profileId) => ({ crewId: CREW_A.id, profileId })) } }),
    countScheduled: async () => f.scheduledInWindow,
    loadExisting: async () => ({ ok: true, rows: f.existing }),
    loadRemovedByUpdate: async () => ({ ok: true, rows: f.removedByUpdate }),
    apply: async (header, rows, complete, hold) => {
      if (f.applyFails) throw new Error('the database said no');
      f.applied.push({ header, rows, complete, hold, at: t });
      return { import_id: 'd9100000-0000-0000-0000-000000000001', added: rows.length, updated: 0, unchanged: 0, removed: complete ? 1 : 0, held: 0 };
    },
    finish: async (run, result) => {
      f.finished.push({ run, result });
      return true;
    },
    // As appointment_sync_record_test: recorded only for the key saved now.
    recordTest: async (ok, columns, savedAt) => {
      if (savedAt !== f.savedNow) return false;
      f.tests.push({ ok, columns, savedAt });
      return true;
    },
  };
  return f;
}

let store: Fake;
// A clock that moves only when the run waits for ServiceMinder, so waiting is instant here.
let t = NOW.getTime();
beforeEach(() => {
  mock.reset();
  mock.set({ csv: SAMPLE });
  store = fakeStore();
  t = NOW.getTime();
});

const deps = (over: Record<string, unknown> = {}) => ({
  store,
  apiBase: baseUrl,
  keySecret: SECRET,
  now: () => new Date(t),
  timeZone: NY,
  sleep: async (ms: number) => void (t += ms),
  budgetMs: 5_000,
  ...over,
});
const last = () => store.finished.at(-1)!.result;
/** The next app opening after a run that worked: an hour and a minute later (CLAIM.open: an hour). */
const HOUR_LATER = 61 * 60_000;
/** What ServiceMinder's appointment list (AppointmentSlot) does not carry: Parts, Timeframe, Notes, Constraints and FlashMessage. */
const NOT_IN_LIST = ['parts', 'crew_parts', 'timeframe', 'notes', 'constraints_text', 'flash_message'];
/** The sample's December appointments as a download stored them (booked). */
const storedAsSample = async () => {
  const { planSync, syncWindow } = await import('./plan');
  const s = planSync({ csv: SAMPLE, window: syncWindow(NOW, NY), timeZone: NY, saved: SAVED, profiles: TEAM, crews: [CREW_A], crewMembers: [id(2), id(3), id(4)].map((profileId) => ({ crewId: CREW_A.id, profileId })), expectedColumns: null, via: 'download' });
  if (!s.ok) throw new Error(s.message);
  return s.rows.map((r, i) => ({ ...r, id: id(900 + i), source: 'serviceminder', status: 'scheduled' as const }));
};
/** The sample without one appointment (its records start with a five-digit Id; 90003's notes run over two lines). */
const sampleWithout = (ext: string) =>
  SAMPLE.split(/\r?\n(?=\d{5},C\d{3},)/)
    .filter((r) => !r.startsWith(`${ext},`))
    .join('\r\n');

describe('runServiceMinderSync', () => {
  it('does nothing when it is not due (fresh, running elsewhere, off): ServiceMinder is not asked', async () => {
    store.due = false;
    expect(await runServiceMinderSync('open', deps())).toEqual({ ran: false });
    expect(mock.state.calls).toHaveLength(0);
    expect(store.finished).toHaveLength(0);
  });

  it('downloads, applies the window\'s rows as complete data, and records the counts', async () => {
    const out = await runServiceMinderSync('now', deps());
    expect(out).toMatchObject({ ran: true, status: 'ok' });
    expect(store.applied).toHaveLength(1);
    const a = store.applied[0]!;
    expect(a.complete).toBe(true);
    expect(a.header).toMatchObject({ source: 'serviceminder', filename: 'ServiceMinder automatic update', window_start: '2026-11-19', window_end: '2027-06-01', tz: NY });
    expect(a.rows.map((r) => r.external_id)).toEqual(['90001', '90002', '90003', '90004', '90005', '90006']);
    expect(last()).toEqual({
      status: 'ok',
      via: 'download',
      complete: true,
      error_kind: null,
      error: null,
      counts: { row_count: 6, added: 6, updated: 0, unchanged: 0, removed: 1, held: 0, cancelled: 0, problems: 0 },
      needs_choice: { services: [], people: [] },
      import_id: 'd9100000-0000-0000-0000-000000000001',
      pending_download: null,
      // Turned on with no columns known (as here): the download's are kept as the ones to expect.
      download_columns: [...STANDARD_COLUMNS, 'How did you hear about us?', 'Attic access'],
    });
    expect(store.finished[0]!.run).toBe('r9100000-0000-0000-0000-000000000001');
  });

  it("asks the download only for the update's days and the 730 after them, never the account's whole history (the test too)", async () => {
    const asked = () => mock.state.calls.filter((c) => c.path === '/api/download/startdownload').map((c) => c.body.Appointments);
    // A day wider each side of November 19th (14 days back) to May 31st, 2029 (June 1st, 2027 and the
    // 730 days after it, the days the appointment list is asked for a moved booking).
    const days = expect.objectContaining({ ScheduledFrom: '2026-11-18', ScheduledThrough: '2029-06-01' });
    await runServiceMinderSync('now', deps());
    expect(asked()).toEqual([days]);
    // The sample's March and November visits, long past, are not in the file at all.
    expect(store.applied[0]!.rows.map((r) => r.external_id)).toEqual(['90001', '90002', '90003', '90004', '90005', '90006']);
    mock.state.calls = [];
    const r = await testServiceMinderConnection(deps());
    if (!r.ok) throw new Error(r.error);
    expect(asked()).toEqual([days]);
    expect(r.preview.outsideWindow).toBe(0);
  });

  // The download holds what its switches ask for (ServiceMinder's downloadappointmentsettings, the
  // same as the web's Downloads form): the business's own questions only with IncludeCustomFields,
  // and each kind of appointment only when it is asked for.
  it("asks the download for the business's own questions and every appointment but a cancelled one, on every page (the test too)", async () => {
    const switches = { Scheduled: true, Queued: true, Started: true, Completed: true, Canceled: false, IncludeCustomFields: true };
    const asked = () => mock.state.calls.filter((c) => c.path === '/api/download/startdownload').map((c) => c.body.Appointments);
    mock.set({ scenario: { pageSize: 4 } });
    await runServiceMinderSync('now', deps({ pageRecords: 4 }));
    expect(asked()).toEqual([expect.objectContaining(switches), expect.objectContaining(switches)]);
    mock.state.calls = [];
    const r = await testServiceMinderConnection(deps({ pageRecords: 4 }));
    if (!r.ok) throw new Error(r.error);
    expect(asked()).toEqual([expect.objectContaining(switches), expect.objectContaining(switches)]);
  });

  it("the answers the office's import stored: the test finds every question in the download, and the update keeps the answers", async () => {
    const { TURN_ON } = await import('./claim');
    // Stored by the office's import of its CSV, with the answers to "How did you hear about us?" and "Attic access".
    store.existing = await storedAsSample();
    const r = await testServiceMinderConnection(deps());
    if (!r.ok) throw new Error(r.error);
    expect(r).toMatchObject({ via: 'download', missingQuestions: [], missingColumns: [] });
    expect(store.tests[0]!.columns).toEqual([...STANDARD_COLUMNS, 'How did you hear about us?', 'Attic access']);
    // Turned on with that test: the first update sends each appointment's answers, never empty ones.
    store.state.expected_columns = store.tests[0]!.columns;
    await runServiceMinderSync('now', deps(), TURN_ON);
    expect(last()).toMatchObject({ status: 'ok', via: 'download', error_kind: null });
    expect(store.applied[0]!.hold.fields).toEqual([]);
    const answers = Object.fromEntries(store.applied[0]!.rows.map((x) => [x.external_id, x.custom_fields]));
    expect(answers).toEqual(Object.fromEntries(store.existing.map((e) => [e.external_id, e.custom_fields])));
    expect(answers['90004']).toEqual({ 'Attic access': 'Attic hatch in closet' });
  });

  // ServiceMinder's API guidelines: no calls whether or not anyone looks, back off on errors. The
  // database decides with these (appointment_sync_claim, tests/sql/90): an opened page only when the
  // last success is over an hour old; Sync now not within a minute of the last run; turning on (the
  // owner just tested) right away.
  it('asks the lock with the right waits: an opened page an hour, Sync now a minute, turning on none', async () => {
    const { TURN_ON } = await import('./claim');
    store.due = false;
    await runServiceMinderSync('open', deps());
    await runServiceMinderSync('cron', deps());
    await runServiceMinderSync('now', deps());
    await runServiceMinderSync('now', deps(), TURN_ON);
    expect(store.claims).toEqual([
      ['open', 3600, 300, 300],
      ['cron', 900, 0, 300],
      ['now', 60, 60, 300],
      ['now', 0, 0, 300],
    ]);
  });

  it('a wrong key: recorded plainly, nothing applied, and the key is nowhere in what is recorded', async () => {
    mock.set({ apiKey: 'sm-another-key-0000' });
    const out = await runServiceMinderSync('open', deps());
    expect(out).toMatchObject({ ran: true, status: 'failed' });
    expect(store.applied).toHaveLength(0);
    expect(last()).toMatchObject({ status: 'failed', error_kind: 'bad_key' });
    expect(last().error).toMatch(/did not accept the API key/);
    // Not tried again on its own (appointment_sync_claim): said so.
    expect(last().error).toMatch(/Koala does not try this key again on its own: replace it, or tap Sync now once it works again in ServiceMinder\.$/);
    expect(JSON.stringify(store.finished)).not.toContain(MOCK_API_KEY);
  });

  it('ServiceMinder down: recorded plainly, nothing applied', async () => {
    mock.set({ scenario: { down: true } });
    await runServiceMinderSync('cron', deps());
    expect(last()).toMatchObject({ status: 'failed', error_kind: 'unavailable' });
    expect(last().error).toMatch(/ServiceMinder is having trouble right now/);
    expect(store.applied).toHaveLength(0);
  });

  it('the list instead of the download (no Reports access): complete in one answer, so it applies as complete and says why', async () => {
    mock.set({ scenario: { downloadRefused: true } });
    await runServiceMinderSync('now', deps());
    expect(store.applied[0]!.complete).toBe(true);
    expect(last()).toMatchObject({ status: 'ok', via: 'query', complete: true, error_kind: 'download_fallback' });
    expect(last().error).toMatch(/appointment list instead/);
    expect(last().error).toMatch(/Reports/);
    // The list (ServiceMinder's AppointmentSlot) has no Parts, Timeframe, Notes, Constraints or
    // FlashMessage, and none of the business's own questions: every stored appointment keeps its own.
    expect(store.applied[0]!.hold.fields).toEqual([...NOT_IN_LIST, 'custom_fields']);
    expect(last().error).toMatch(/does not carry Parts, Timeframe, Notes, Constraints, FlashMessage or the business's own questions/);
    expect(last().error).toMatch(/keeps what it had/);
  });

  it("the appointment list as ServiceMinder documents it: Test connection works, and an update moves a booking ServiceMinder moved", async () => {
    // 90003 moved in ServiceMinder from December 2nd to the 4th; the user cannot run downloads.
    store.existing = await storedAsSample();
    mock.set({ csv: SAMPLE.replace('12/2/2026 7:00:00 AM', '12/4/2026 7:00:00 AM'), scenario: { downloadRefused: true } });
    const r = await testServiceMinderConnection(deps());
    if (!r.ok) throw new Error(r.error);
    expect(r).toMatchObject({ via: 'query', complete: true });
    expect(r.preview.counts).toEqual({ added: 0, updated: 1, unchanged: 5, removed: 0 });
    expect(store.tests).toEqual([{ ok: true, columns: null, savedAt: SAVED_AT }]);
    await runServiceMinderSync('now', deps());
    expect(last()).toMatchObject({ status: 'ok', via: 'query', complete: true, error_kind: 'download_fallback' });
    expect(store.applied[0]!.rows.find((x) => x.external_id === '90003')).toMatchObject({
      starts_at: '2026-12-04T12:00:00.000Z',
      duration_minutes: 1440,
      agent_name: 'Kendall Crewman',
      additional_agents: ['Blake Installer'],
      crew_id: CREW_A.id,
    });
  });

  it("an appointment list Koala cannot read: said of the list, with why the list was read, never the download's CSV advice", async () => {
    mock.set({ scenario: { downloadRefused: true, listDrop: ['DateTime', 'DateTimeFormatted'] } });
    await runServiceMinderSync('now', deps());
    expect(last()).toMatchObject({ status: 'failed', via: 'query', error_kind: 'unreadable' });
    expect(last().error).toMatch(/^ServiceMinder's appointment list could not be read: it gave no start time \(DateTime\) for its appointments\./);
    expect(last().error).toMatch(/Koala read the list because ServiceMinder's download could not be used: ServiceMinder would not run the download for this user/);
    expect(last().error).not.toMatch(/CSV|download could not be read|ScheduledStart column/);
    const r = await testServiceMinderConnection(deps());
    expect(r).toMatchObject({ ok: false, kind: 'unreadable', error: last().error });
  });

  it("a download, then the list: the list never wipes what it does not carry, and a column it lacks is no reason to stop", async () => {
    // Turned on after a test that used the download: Notes is one of the columns it was turned on with.
    store.state.expected_columns = [...STANDARD_COLUMNS];
    await runServiceMinderSync('now', deps());
    expect(store.applied[0]!.hold.fields).toEqual([]);
    // The next run: the download is not ready, and the list has no Notes (nor Parts and the rest).
    mock.set({ scenario: { neverReady: true } });
    t += HOUR_LATER;
    await runServiceMinderSync('open', deps());
    expect(last()).toMatchObject({ status: 'ok', via: 'query', complete: true, error_kind: 'download_fallback' });
    expect(store.applied[1]!.hold.fields).toEqual([...NOT_IN_LIST, 'custom_fields']);
    expect(last().error).toMatch(/does not carry Parts, Timeframe, Notes, Constraints, FlashMessage or the business's own questions/);
    expect(last().error).not.toMatch(/test the connection|download has no/i);
  });

  it('the list without the helpers: each appointment keeps its people, team member and crew together, and the status says so', async () => {
    mock.set({ scenario: { downloadRefused: true, listDrop: ['AdditionalServiceAgents'] } });
    await runServiceMinderSync('now', deps());
    expect(store.applied[0]!.hold.fields).toEqual(['parts', 'crew_parts', 'timeframe', 'agent_name', 'assigned_profile_id', 'additional_agents', 'crew_id', 'notes', 'constraints_text', 'flash_message', 'custom_fields']);
    expect(last()).toMatchObject({ status: 'ok', via: 'query', error_kind: 'download_fallback' });
    expect(last().error).toMatch(/does not carry Parts, Timeframe, AdditionalAgents, Notes, Constraints, FlashMessage or the business's own questions/);
    expect(last().error).toMatch(/keeps its people, team member and crew together/);
  });

  // Who is on an install service's booking decides its kind (only the estimator on it: an estimate
  // visit). Data that keeps who is on each booking, for want of the lead's or the helpers' column,
  // keeps each one's kind too: never an install made an estimate visit (its job cancelled) or an
  // estimate visit made an install (a job no crew sees) from the people the data lacks.
  describe('data without everyone on a booking changes no kind', () => {
    // 90006 again, as 90015 (only the estimator on it) and 90016 (the estimator leads, Crew A helps).
    const line = (ext: string, people: string) =>
      SAMPLE.split(/\r?\n/)
        .find((l) => l.startsWith('90006,'))!
        .replace(/^90006,C506/, `${ext},C${ext.slice(2)}`)
        .replace('Jamie Office,"Kendall Crewman, Taylor Fieldhand"', people);
    const CSV = `${SAMPLE.trimEnd()}\r\n${line('90015', 'Riley Tester,')}\r\n${line('90016', 'Riley Tester,"Kendall Crewman, Blake Installer"')}\r\n`;
    const kinds = (rows: readonly { external_id: string; kind: string }[]) => Object.fromEntries(rows.map((r) => [r.external_id, r.kind]));
    const PEOPLE = ['agent_name', 'assigned_profile_id', 'additional_agents', 'crew_id'];
    beforeEach(async () => {
      const { planSync, syncWindow } = await import('./plan');
      const s = planSync({ csv: CSV, window: syncWindow(NOW, NY), timeZone: NY, saved: SAVED, profiles: TEAM, crews: [CREW_A], crewMembers: [id(2), id(3), id(4)].map((profileId) => ({ crewId: CREW_A.id, profileId })), expectedColumns: null, via: 'download' });
      if (!s.ok) throw new Error(s.message);
      store.existing = s.rows.map((r, i) => ({ ...r, id: id(940 + i), source: 'serviceminder', status: 'scheduled' as const }));
      expect(kinds(store.existing)).toMatchObject({ '90015': 'estimate', '90016': 'install' });
      mock.set({ csv: CSV });
    });

    it('the list without the helpers (ServiceMinder would not run the download)', async () => {
      mock.set({ scenario: { downloadRefused: true, listDrop: ['AdditionalServiceAgents'] } });
      await runServiceMinderSync('now', deps());
      expect(last()).toMatchObject({ status: 'ok', via: 'query', error_kind: 'download_fallback' });
      expect(store.applied[0]!.hold.fields).toEqual(expect.arrayContaining(PEOPLE));
      expect(kinds(store.applied[0]!.rows)).toEqual(kinds(store.existing));
    });

    it('the list without the lead (the download was not ready in time)', async () => {
      mock.set({ scenario: { neverReady: true, listDrop: ['ServiceAgentName'] } });
      await runServiceMinderSync('now', deps());
      expect(last()).toMatchObject({ status: 'ok', via: 'query', error_kind: 'download_fallback' });
      expect(store.applied[0]!.hold.fields).toEqual(expect.arrayContaining(PEOPLE));
      expect(kinds(store.applied[0]!.rows)).toEqual(kinds(store.existing));
    });

    it('a first download without the helpers (the test was answered by the list)', async () => {
      store.state.expected_columns = null;
      mock.set({ scenario: { dropColumns: ['AdditionalAgents'] } });
      await runServiceMinderSync('now', deps());
      expect(last()).toMatchObject({ status: 'partial', via: 'download', error_kind: 'columns_kept', download_columns: null });
      expect(store.applied[0]!.hold.fields).toEqual(PEOPLE);
      expect(kinds(store.applied[0]!.rows)).toEqual(kinds(store.existing));
      // The download with everyone on it: the same kinds, from the people on each.
      store.applied = [];
      mock.set({ scenario: { dropColumns: [] } });
      t += HOUR_LATER;
      await runServiceMinderSync('now', deps());
      expect(store.applied[0]!.hold.fields).toEqual([]);
      expect(kinds(store.applied[0]!.rows)).toEqual(kinds(store.existing));
    });
  });

  it('data not known to be complete: adds and changes only, and says nothing was marked removed', async () => {
    mock.set({ scenario: { downloadRefused: true, queryPageSize: 4 } });
    const out = await runServiceMinderSync('now', deps());
    expect(out).toMatchObject({ ran: true, status: 'partial' });
    expect(store.applied[0]!.complete).toBe(false);
    expect(last()).toMatchObject({ status: 'partial', complete: false, error_kind: 'incomplete' });
    expect(last().error).toMatch(/none was marked removed/);
  });

  it('applies what it read holding every appointment changed in Koala since this run started', async () => {
    await runServiceMinderSync('now', deps());
    expect(store.applied[0]!.hold).toEqual({ as_of: NOW.toISOString(), fields: [], keep: [], from_id: null, to_id: null, keep_removed: false });
  });

  it('a download kept from an earlier run never takes back what Koala has newer: what changed since it was asked for is held', async () => {
    // Run 1: the download is not ready in time, so the list (complete) is applied, and the download kept.
    mock.set({ scenario: { neverReady: true } });
    await runServiceMinderSync('open', deps());
    const kept = last().pending_download!;
    expect(last()).toMatchObject({ status: 'ok', via: 'query' });
    expect(kept).toEqual({ id: 'DL-1', rowId: 0, page: 1, queuedAt: NOW.toISOString(), asOf: NOW.toISOString() });
    const run1 = store.applied[0]!;
    // Run 2, an hour later (the next app opening): the kept download is ready and is applied as of when it was asked for,
    // before run 1 applied the list: whatever run 1 changed or added is held (never moved back or removed).
    store.state.pending_download = kept;
    mock.set({ scenario: { neverReady: false } });
    t += HOUR_LATER;
    await runServiceMinderSync('open', deps());
    expect(last()).toMatchObject({ status: 'ok', via: 'download', pending_download: null });
    const run2 = store.applied[1]!;
    expect(run2.hold).toEqual({ as_of: kept.asOf, fields: [], keep: [], from_id: null, to_id: null, keep_removed: false });
    expect(Date.parse(run2.hold.as_of)).toBeLessThan(run1.at);
  });

  it('a row ServiceMinder sends that cannot be read: its booking is kept as Koala has it, never marked removed, and the status says so', async () => {
    mock.set({ csv: SAMPLE.replace('12/2/2026 7:00:00 AM', '12/2/2026 7:00 AM EST') });
    await runServiceMinderSync('open', deps());
    expect(store.applied[0]!.complete).toBe(true);
    expect(store.applied[0]!.rows.map((r) => r.external_id)).not.toContain('90003');
    expect(store.applied[0]!.hold.keep).toEqual(['90003']);
    expect(last()).toMatchObject({ status: 'ok', error_kind: 'left_out', counts: { problems: 1 } });
    expect(last().error).toMatch(/1 appointment ServiceMinder sent could not be read \(90003\)/);
    expect(last().error).toMatch(/kept as it was/);
    // Nothing in the status names the customer.
    expect(last().error).not.toMatch(/Sample|Example|Placeholder/);
  });

  it('a download cut short is never taken for every appointment: the list is read, and nothing is marked removed for it', async () => {
    // ServiceMinder's status counts the 6 records on the days asked for; the file holds its first 2.
    mock.set({ scenario: { cutAfter: 2 } });
    await runServiceMinderSync('open', deps());
    expect(store.applied).toHaveLength(1);
    expect(store.applied[0]!.rows.map((r) => r.external_id)).toEqual(['90001', '90002', '90003', '90004', '90005', '90006']);
    expect(last()).toMatchObject({ status: 'ok', via: 'query', error_kind: 'download_fallback' });
    expect(last().error).toMatch(/held 2 appointments, but ServiceMinder said 6/);
    // And with no list either: nothing applied.
    mock.set({ scenario: { cutAfter: 2, queryDown: true } });
    t += HOUR_LATER;
    await runServiceMinderSync('open', deps());
    expect(store.applied).toHaveLength(1);
    expect(last()).toMatchObject({ status: 'failed' });
  });

  it('a booking ServiceMinder moved past the update\'s days is moved, never marked removed (as a manual import moves it)', async () => {
    // Stored on December 2nd; postponed in ServiceMinder to July 11th, 2027 (220 days out).
    const { planSync, syncWindow } = await import('./plan');
    const before = planSync({ csv: SAMPLE, window: syncWindow(NOW, NY), timeZone: NY, saved: SAVED, profiles: TEAM, crews: [CREW_A], crewMembers: [id(2), id(3), id(4)].map((profileId) => ({ crewId: CREW_A.id, profileId })), expectedColumns: null, via: 'download' });
    if (!before.ok) throw new Error(before.message);
    store.existing = before.rows.map((r, i) => ({ ...r, id: id(900 + i), source: 'serviceminder', status: 'scheduled' as const }));
    mock.set({ csv: SAMPLE.replace('12/2/2026 7:00:00 AM', '7/11/2027 8:00:00 AM') });
    await runServiceMinderSync('now', deps());
    const a = store.applied[0]!;
    expect(a.complete).toBe(true);
    expect(a.rows.find((r) => r.external_id === '90003')).toMatchObject({ starts_at: '2027-07-11T12:00:00.000Z', kind: 'install', crew_id: CREW_A.id });
    expect(a.header).toMatchObject({ window_start: '2026-11-19', window_end: '2027-06-01' });
    // The test shows it as a change, not a removal.
    const r = await testServiceMinderConnection(deps());
    if (!r.ok) throw new Error(r.error);
    expect(r.preview.counts).toEqual({ added: 0, updated: 1, unchanged: 5, removed: 0 });
  });

  // The appointment list reads only the update's days: a booking Koala has on them that ServiceMinder
  // moved past them (a customer postponed to next summer) is not on it, and must not be taken for
  // removed. The list is asked for the later days too.
  const moved = SAMPLE.replace('12/2/2026 7:00:00 AM', '7/11/2027 8:00:00 AM');
  const listDays = () => mock.state.calls.filter((c) => c.path === '/api/appointments/query').map((c) => `${c.body.FromDate}..${c.body.ThroughDate}`);

  it("the appointment list: a booking moved past the update's days is found on the later days and moved there, never marked removed", async () => {
    store.existing = await storedAsSample();
    mock.set({ csv: moved, scenario: { neverReady: true } });
    await runServiceMinderSync('now', deps());
    expect(last()).toMatchObject({ status: 'ok', via: 'query', complete: true });
    const a = store.applied[0]!;
    expect(a.complete).toBe(true);
    expect(a.hold.keep).toEqual([]);
    expect(a.rows.find((r) => r.external_id === '90003')).toMatchObject({ starts_at: '2027-07-11T12:00:00.000Z', kind: 'install', crew_id: CREW_A.id });
    // The update's days, then the 730 days after them.
    expect(listDays()).toEqual(['2026-11-19..2027-06-02', '2027-06-02..2029-06-01']);
    // The test shows it as a change, not a removal.
    const r = await testServiceMinderConnection(deps());
    if (!r.ok) throw new Error(r.error);
    expect(r.via).toBe('query');
    expect(r.preview.counts).toEqual({ added: 0, updated: 1, unchanged: 5, removed: 0 });
  });

  it('the appointment list: a booking on none of the later days either is gone from ServiceMinder, so it can be marked removed', async () => {
    store.existing = await storedAsSample();
    mock.set({ csv: sampleWithout('90003'), scenario: { downloadRefused: true } });
    await runServiceMinderSync('now', deps());
    expect(listDays()).toEqual(['2026-11-19..2027-06-02', '2027-06-02..2029-06-01']);
    expect(store.applied[0]).toMatchObject({ complete: true, hold: { keep: [] } });
    expect(store.applied[0]!.rows.map((r) => r.external_id)).not.toContain('90003');
    const r = await testServiceMinderConnection(deps());
    if (!r.ok) throw new Error(r.error);
    expect(r.preview.removed.map((x) => x.externalId)).toEqual(['90003']);
    // Every booking on the list: nothing to look for.
    mock.reset();
    mock.set({ csv: SAMPLE, scenario: { downloadRefused: true } });
    await runServiceMinderSync('now', deps());
    expect(listDays()).toEqual(['2026-11-19..2027-06-02']);
  });

  it('the appointment list: when the later days cannot be read, the booking is kept as it is, never marked removed, and the status says so', async () => {
    store.existing = await storedAsSample();
    mock.set({ csv: sampleWithout('90003'), scenario: { downloadRefused: true } });
    const laterDown: typeof fetch = async (url, init) => {
      if (String(url).endsWith('/api/appointments/query') && JSON.parse(String(init?.body)).FromDate !== '2026-11-19') return new Response('Service Unavailable', { status: 503 });
      return fetch(url, init);
    };
    await runServiceMinderSync('now', deps({ fetch: laterDown }));
    expect(store.applied[0]).toMatchObject({ complete: true, hold: { keep: ['90003'] } });
    expect(last()).toMatchObject({ status: 'ok', via: 'query', error_kind: 'download_fallback' });
    expect(last().error).toMatch(/1 booked appointment the appointment list no longer has on these days \(90003\) could not be looked for on later days/);
    expect(last().error).toMatch(/kept as it was in Koala, not marked removed/);
    const r = await testServiceMinderConnection(deps({ fetch: laterDown }));
    if (!r.ok) throw new Error(r.error);
    expect(r.preview.counts.removed).toBe(0);
    // A later list that came in more than one part cannot say it is gone either.
    mock.set({ scenario: { downloadRefused: true, queryPageSize: 3 } });
    store.applied = [];
    t += HOUR_LATER;
    await runServiceMinderSync('now', deps());
    expect(store.applied[0]!.complete).toBe(false);
  });

  it('a download after a list run: a booking an earlier update marked removed is booked again on its new day, as a manual import of it does', async () => {
    const stored = await storedAsSample();
    store.existing = stored.filter((e) => e.external_id !== '90003');
    store.removedByUpdate = stored.filter((e) => e.external_id === '90003').map((e) => ({ ...e, status: 'removed' as const }));
    mock.set({ csv: moved });
    await runServiceMinderSync('now', deps());
    expect(last()).toMatchObject({ status: 'ok', via: 'download' });
    expect(store.applied[0]!.rows.find((r) => r.external_id === '90003')).toMatchObject({ starts_at: '2027-07-11T12:00:00.000Z', kind: 'install', crew_id: CREW_A.id });
    const r = await testServiceMinderConnection(deps());
    if (!r.ok) throw new Error(r.error);
    expect(r.preview.counts).toEqual({ added: 0, updated: 1, unchanged: 5, removed: 0 });
  });

  it('a download not ready in time is kept for the next run', async () => {
    mock.set({ scenario: { neverReady: true } });
    await runServiceMinderSync('open', deps());
    expect(last().pending_download).toMatchObject({ id: 'DL-1', rowId: 0 });
    store.state.pending_download = last().pending_download;
    mock.set({ scenario: { neverReady: false } });
    mock.state.calls = [];
    await runServiceMinderSync('open', deps());
    expect(mock.state.calls.filter((c) => c.path === '/api/download/startdownload')).toHaveLength(0);
    expect(last()).toMatchObject({ status: 'ok', via: 'download', pending_download: null });
  });

  // ServiceMinder can take minutes to prepare a download, longer than a run waits (45 s), and an app
  // opening starts an update only once the last success is an hour old (CLAIM.open): the download kept
  // must still be used then, else every update asks for another and none is ever read.
  const anHourLater = async (over: Record<string, unknown> = {}) => {
    const { CLAIM } = await import('./claim');
    store.state.pending_download = last().pending_download;
    t += (CLAIM.open[0] + 60) * 1000;
    await runServiceMinderSync('open', deps({ budgetMs: 45_000, ...over }));
    return last();
  };

  it('a download ServiceMinder takes 2 minutes to prepare: the app opening an hour later reads it, never asks for another', async () => {
    const { TURN_ON } = await import('./claim');
    mock.set({ now: () => t, scenario: { readyAfterMs: 120_000 } });
    // Turned on: not ready in the 45 s a run waits, so the list is read and the download kept.
    await runServiceMinderSync('now', deps({ budgetMs: 45_000 }), TURN_ON);
    expect(last()).toMatchObject({ status: 'ok', via: 'query', error_kind: 'download_fallback', pending_download: { id: 'DL-1', page: 1 } });
    expect(last().error).toMatch(/Koala picks it up on the next update/);
    // The first app opening the claim lets run reads that download, with the business's own questions.
    expect(await anHourLater()).toMatchObject({ status: 'ok', via: 'download', pending_download: null });
    expect(store.applied[1]!.rows.find((r) => r.external_id === '90003')!.custom_fields).toEqual({ 'How did you hear about us?': 'Online search', 'Attic access': 'Pull-down stairs' });
    // The next asks for a new one (kept again), and the one after reads it: each download asked for is read.
    expect(await anHourLater()).toMatchObject({ status: 'ok', via: 'query', pending_download: { id: 'DL-2' } });
    expect(await anHourLater()).toMatchObject({ status: 'ok', via: 'download', pending_download: null });
    expect(mock.state.calls.filter((c) => c.path === '/api/download/startdownload')).toHaveLength(2);
    expect(mock.state.calls.filter((c) => c.path === '/api/download/getdownload').map((c) => c.body.DownloadId)).toEqual(['DL-1', 'DL-2']);
  });

  it('a big download whose second page takes 2 minutes: the app opening an hour later reads that page, so the newest bookings arrive', async () => {
    // Pages of 5: 90001 to 90005 ready at once, then 90006 (the highest Id: the newest booking), ready 2 minutes after it is asked for.
    mock.set({ now: () => t, scenario: { pageSize: 5, pageReadyAfterMs: 120_000 } });
    await runServiceMinderSync('open', deps({ budgetMs: 45_000, pageRecords: 5 }));
    expect(last()).toMatchObject({ status: 'partial', via: 'download', error_kind: 'part_checked', pending_download: { rowId: 90006, page: 2 } });
    expect(store.applied[0]!.rows.map((r) => r.external_id)).toEqual(['90001', '90002', '90003', '90004', '90005']);
    expect(await anHourLater({ pageRecords: 5 })).toMatchObject({ status: 'partial', via: 'download', error_kind: 'part_checked', pending_download: null });
    expect(store.applied[1]).toMatchObject({ complete: true, hold: { from_id: 90006, to_id: null } });
    expect(store.applied[1]!.rows.map((r) => r.external_id)).toEqual(['90006']);
    // Each page was asked for once.
    expect(mock.state.calls.filter((c) => c.path === '/api/download/startdownload').map((c) => c.body.RowId ?? 0)).toEqual([0, 90006]);
  });

  it('keeps a download longer than the longest wait before the next update that starts on its own', async () => {
    const { CLAIM } = await import('./claim');
    const { PENDING_MAX_AGE_MS } = await import('./api');
    // An app opening waits an hour after a success (more after failures); the nightly run comes once a day whatever happened.
    expect(PENDING_MAX_AGE_MS).toBeGreaterThan(CLAIM.open[0] * 1000);
    expect(PENDING_MAX_AGE_MS).toBeGreaterThan(24 * 3600_000 + CLAIM.cron[2] * 1000);
  });

  it('a column the update was turned on with is gone: nothing applied', async () => {
    store.state.expected_columns = [...STANDARD_COLUMNS];
    mock.set({ scenario: { dropColumns: ['Notes'] } });
    await runServiceMinderSync('open', deps());
    expect(store.applied).toHaveLength(0);
    expect(last()).toMatchObject({ status: 'failed', error_kind: 'columns_changed' });
    expect(last().error).toMatch(/no Notes column/);
    // Automatic updates are still on: the way out is a test, then Turn on again with it.
    expect(last().error).toMatch(/test the connection again and, if its preview is right, tap Turn on again with this test/);
  });

  it('a download that names the ZIP "Postal Code": the next update fills it in and nothing is held', async () => {
    const named = SAMPLE.replace(',Zip,', ',Postal Code,');
    expect(named).not.toBe(SAMPLE);
    mock.set({ csv: named });
    // As stored before Koala knew the name: no ZIP, and the answer to a question "Postal Code".
    store.existing = (await storedAsSample()).map((e) => ({ ...e, zip: null, custom_fields: { ...e.custom_fields, 'Postal Code': e.zip ?? '19001' } }));
    const r = await testServiceMinderConnection(deps());
    if (!r.ok) throw new Error(r.error);
    expect(r).toMatchObject({ missingColumns: [], missingQuestions: [] });
    for (const expected of [STANDARD_COLUMNS.map((c) => (c === 'Zip' ? 'Postal Code' : c)), null]) {
      store.state.expected_columns = expected;
      store.applied = [];
      await runServiceMinderSync('now', deps());
      expect(last()).toMatchObject({ status: 'ok' });
      expect(store.applied).toHaveLength(1);
      expect(store.applied[0]!.hold.fields).toEqual([]);
      for (const row of store.applied[0]!.rows) {
        expect(row.zip).toMatch(/^\d{5}/);
        expect(row.custom_fields).not.toHaveProperty('Postal Code');
      }
    }
  });

  it('the status column and the questions the test saw: an update stops when the download loses one', async () => {
    // The API's download has a status column (which the office's CSV does not).
    mock.set({ scenario: { addColumns: { Status: { '90002': 'Cancelled', '90001': 'Scheduled' } } } });
    const r = await testServiceMinderConnection(deps());
    if (!r.ok) throw new Error(r.error);
    expect(store.tests[0]!.columns).toEqual([...STANDARD_COLUMNS, 'Status', 'How did you hear about us?', 'Attic access']);
    // Turned on: the columns the test saw are the ones later updates expect.
    store.state.expected_columns = store.tests[0]!.columns;
    await runServiceMinderSync('now', deps());
    expect(store.applied).toHaveLength(1);
    expect(last()).toMatchObject({ status: 'ok', counts: { cancelled: 1 } });
    // ServiceMinder renames its status column: the cancelled install would be read as booked.
    mock.set({ scenario: { addColumns: { 'Slot Status': { '90002': 'Cancelled', '90001': 'Scheduled' } } } });
    t += HOUR_LATER;
    await runServiceMinderSync('open', deps());
    expect(store.applied).toHaveLength(1);
    expect(last()).toMatchObject({ status: 'failed', error_kind: 'columns_changed' });
    expect(last().error).toMatch(/no Status column/);
    // Or drops one of the business's own questions: its answers would be cleared.
    mock.set({ scenario: { addColumns: { Status: { '90002': 'Cancelled' } }, dropColumns: ['Attic access'] } });
    t += HOUR_LATER;
    await runServiceMinderSync('open', deps());
    expect(store.applied).toHaveLength(1);
    expect(last()).toMatchObject({ status: 'failed', error_kind: 'columns_changed' });
    expect(last().error).toMatch(/no Attic access column/);
  });

  // A test the appointment list answered does not know the download's columns: Turn on keeps none,
  // and the first update that reads the download checks them as a test would.
  it('a test the appointment list answered records no columns: the download\'s are not known yet', async () => {
    mock.set({ scenario: { neverReady: true } });
    const r = await testServiceMinderConnection(deps());
    if (!r.ok) throw new Error(r.error);
    expect(r.via).toBe('query');
    expect(store.tests).toEqual([{ ok: true, columns: null, savedAt: SAVED_AT }]);
  });

  it("turned on after such a test, a download without a question the appointments here answer keeps their answers, and says so", async () => {
    store.state.expected_columns = null;
    store.existing = await storedAsSample();
    mock.set({ scenario: { dropColumns: ['Attic access'] } });
    await runServiceMinderSync('now', deps());
    expect(store.applied[0]!.hold.fields).toEqual(['custom_fields']);
    expect(last()).toMatchObject({ status: 'partial', via: 'download', complete: true, error_kind: 'columns_kept', download_columns: null });
    expect(last().error).toMatch(/ServiceMinder's download has no Attic access column, which appointments in Koala have answers to/);
    expect(last().error).toMatch(/each appointment keeps what it has for it/);
    expect(last().error).toMatch(/Test the connection again/);
  });

  it("turned on after such a test, a download without Parts, Notes or ServiceAgentName keeps what each appointment has for them, learns no columns, and says to test again", async () => {
    store.state.expected_columns = null;
    // A column the appointments here have nothing for (Constraints) is nothing to lose.
    store.existing = (await storedAsSample()).map((e) => ({ ...e, constraints_text: null }));
    mock.set({ scenario: { dropColumns: ['Parts', 'Notes', 'ServiceAgentName', 'Constraints'] } });
    await runServiceMinderSync('now', deps());
    // As the appointment list does: the parts, the notes, and who is on it (people, team member and crew together).
    expect(store.applied[0]!.hold.fields).toEqual(['parts', 'crew_parts', 'agent_name', 'assigned_profile_id', 'additional_agents', 'crew_id', 'notes']);
    expect(store.applied[0]!.complete).toBe(true);
    expect(last()).toMatchObject({ status: 'partial', via: 'download', complete: true, error_kind: 'columns_kept', download_columns: null });
    expect(last().error).toMatch(/ServiceMinder's download has no Parts, ServiceAgentName and Notes columns, which appointments in Koala have values for/);
    expect(last().error).toMatch(/each appointment keeps what it has for them/);
    expect(last().error).toMatch(/keeps its people, team member and crew together/);
    expect(last().error).toMatch(/Test the connection again: .*Turn on again with this test makes its columns the ones updates expect/);
    // Without anything to lose, the download's columns are the ones later updates expect.
    store.applied = [];
    store.existing = store.existing.map((e) => ({ ...e, parts: [], crew_parts: [], notes: null, agent_name: null, assigned_profile_id: null, additional_agents: [], crew_id: null }));
    t += HOUR_LATER;
    await runServiceMinderSync('now', deps());
    expect(store.applied[0]!.hold.fields).toEqual([]);
    expect(last()).toMatchObject({ status: 'ok', error_kind: null });
    expect(last().download_columns).not.toContain('Notes');
  });

  it("turned on after such a test, a download with every question: its columns are the ones later updates expect, the status column too", async () => {
    store.state.expected_columns = null;
    // An answer on an appointment this download does not update (gone from ServiceMinder) is not one it would clear.
    const stored = await storedAsSample();
    store.existing = [...stored, { ...stored[0]!, id: id(990), external_id: '70999', custom_fields: { 'Retired question': 'Yes' } }];
    mock.set({ scenario: { addColumns: { Status: { '90002': 'Cancelled', '90001': 'Scheduled' } } } });
    await runServiceMinderSync('now', deps());
    expect(store.applied[0]!.hold.fields).toEqual([]);
    expect(last()).toMatchObject({ status: 'ok', via: 'download', error_kind: null, download_columns: [...STANDARD_COLUMNS, 'Status', 'How did you hear about us?', 'Attic access'] });
    // Kept (appointment_sync_finish): a later download that loses one of them updates nothing.
    store.state.expected_columns = last().download_columns;
    mock.set({ scenario: { addColumns: {}, dropColumns: [] } });
    t += HOUR_LATER;
    await runServiceMinderSync('now', deps());
    expect(store.applied).toHaveLength(1);
    expect(last()).toMatchObject({ status: 'failed', error_kind: 'columns_changed', download_columns: null });
    expect(last().error).toMatch(/no Status column/);
  });

  it('the list without the status column the update was turned on with: a booking marked removed stays removed', async () => {
    // Turned on with a download that has a status column; now only the list can be read, and it has none.
    store.state.expected_columns = [...STANDARD_COLUMNS, 'Status'];
    mock.set({ scenario: { downloadRefused: true } });
    await runServiceMinderSync('now', deps());
    expect(store.applied[0]!.hold.keep_removed).toBe(true);
    expect(last()).toMatchObject({ status: 'ok', via: 'query', error_kind: 'download_fallback' });
    expect(last().error).toMatch(/cannot tell a cancelled appointment, so one marked removed stays removed/);
    // A list that has the status column, or an update turned on without one: no need.
    mock.set({ scenario: { downloadRefused: true, listDrop: [] } });
    store.state.expected_columns = [...STANDARD_COLUMNS];
    t += HOUR_LATER;
    await runServiceMinderSync('now', deps());
    expect(store.applied[1]!.hold.keep_removed).toBe(false);
  });

  it('names that need a choice are recorded as a warning, and their appointments new to Koala wait', async () => {
    store.saved = { ...SAVED, services: [{ name: 'Evaluation', kind: 'estimate' }] };
    await runServiceMinderSync('open', deps());
    expect(last()).toMatchObject({ status: 'ok', error_kind: 'needs_choice', needs_choice: { services: ['Residential Retrofit'], people: [] } });
    expect(last().error).toMatch(/1 name in ServiceMinder waits for a choice/);
    expect(store.applied[0]!.rows.filter((r) => r.service === 'Residential Retrofit').every((r) => r.kind === 'other')).toBe(true);
  });

  it('a service renamed in ServiceMinder: the installs Koala has stay on their crew\'s phones until the office chooses', async () => {
    // Imported as installs on Crew A; then the service is renamed and has no kind chosen.
    const { planSync, syncWindow } = await import('./plan');
    const before = planSync({ csv: SAMPLE, window: syncWindow(NOW, NY), timeZone: NY, saved: SAVED, profiles: TEAM, crews: [CREW_A], crewMembers: [id(2), id(3), id(4)].map((profileId) => ({ crewId: CREW_A.id, profileId })), expectedColumns: null, via: 'download' });
    if (!before.ok) throw new Error(before.message);
    store.existing = before.rows.map((r, i) => ({ ...r, id: id(900 + i), source: 'serviceminder', status: 'scheduled' as const }));
    mock.set({ csv: SAMPLE.replaceAll('Residential Retrofit', 'Residential Retrofit (Attic)') });
    await runServiceMinderSync('open', deps());
    const installs = store.applied[0]!.rows.filter((r) => r.service === 'Residential Retrofit (Attic)');
    expect(installs.map((r) => `${r.external_id}:${r.kind}:${r.crew_id}`)).toEqual(['90003', '90004', '90006'].map((x) => `${x}:install:${CREW_A.id}`));
    expect(last()).toMatchObject({ status: 'ok', error_kind: 'needs_choice', needs_choice: { services: ['Residential Retrofit (Attic)'], people: [] } });
    expect(last().error).toMatch(/already has keep their kind, and keep their team member and crew unless the new name now leads them/);
  });

  it('an empty download while appointments are booked: nothing changed', async () => {
    mock.set({ csv: SAMPLE.split(/\r?\n/)[0] + '\r\n' });
    store.scheduledInWindow = 8;
    await runServiceMinderSync('open', deps());
    expect(store.applied).toHaveLength(0);
    expect(last()).toMatchObject({ status: 'failed', error_kind: 'empty' });
    expect(last().error).toMatch(/no appointments/);
    // Nothing booked either: nothing to do, and that is fine.
    store.scheduledInWindow = 0;
    await runServiceMinderSync('open', deps());
    expect(store.applied).toHaveLength(0);
    expect(last()).toMatchObject({ status: 'ok', counts: { row_count: 0, added: 0, removed: 0 } });
  });

  // Page 1 (three appointments, all on days after the update's, which the download is asked for too)
  // is full; page 2 is not ready in time.
  const pageOneElsewhere = () => {
    const lines = SAMPLE.split(/\r?\n(?=\d{5},C\d{3},)/);
    const row = (id: string) => lines.find((l) => l.startsWith(`${id},`))!.trimEnd();
    const later = (id: string) => row(id).replace(/\d{1,2}\/\d{1,2}\/2026/, '8/3/2027');
    return [lines[0], later('90007'), later('90008'), later('90008').replace(/^90008,C508/, '90009,C509'), row('90001').replace(/^90001,C501/, '90010,C510')].join('\r\n') + '\r\n';
  };

  it('data not complete with nothing in the window: says so, applies nothing and marks nothing removed', async () => {
    // Page 1's Ids are not numbers (as ServiceMinder sends them here), so the rest cannot be asked
    // for: not known to be complete for any appointment.
    mock.set({ csv: pageOneElsewhere(), scenario: { pageSize: 3 } });
    const lettered: typeof fetch = async (url, init) => {
      const res = await fetch(url, init);
      if (!String(url).endsWith('/api/download/getdownload')) return res;
      return new Response((await res.text()).replace(/^(\d{5}),/gm, 'A$1,'), { headers: { 'content-type': 'text/csv' } });
    };
    store.scheduledInWindow = 5;
    await runServiceMinderSync('now', deps({ pageRecords: 3, fetch: lettered }));
    expect(store.applied).toHaveLength(0);
    expect(last()).toMatchObject({ status: 'partial', complete: false, error_kind: 'incomplete', counts: { row_count: 0, removed: 0 } });
    expect(last().error).toMatch(/Ids are not numbers/);
    expect(last().error).toMatch(/none was marked removed/);
  });

  it('a part of the download with nothing on these days: applied for its Ids, so what it no longer lists there can be marked removed', async () => {
    mock.set({ csv: pageOneElsewhere(), scenario: { pageSize: 3 } });
    let waits = 0;
    await runServiceMinderSync('now', deps({ pageRecords: 3, sleep: async (ms: number) => void (t += ++waits > 1 ? 60_000 : ms) }));
    expect(store.applied).toHaveLength(1);
    expect(store.applied[0]).toMatchObject({ rows: [], complete: true, hold: { from_id: 0, to_id: 90009 } });
    expect(last()).toMatchObject({ status: 'partial', complete: false, error_kind: 'part_checked', pending_download: { rowId: 90010, page: 2 } });
    expect(last().error).toMatch(/page 2/);
    expect(last().error).toMatch(/numbered up to 90009 was checked/);
  });

  it('two download pages, each ready only after a run stopped waiting: every cancellation is marked removed by the third run', async () => {
    // Pages of 5 (25,000 in ServiceMinder); 90004 (page 1) and 90007 (page 2) cancelled, and 90008
    // (page 2) booked next year. Each download is ready only on its 4th look, after a run's 5 s; the
    // list needs more than one answer, so it is never complete.
    const csv = SAMPLE.split(/\r?\n/)
      .filter((l) => !/^(90004|90007),/.test(l))
      .map((l) => (l.startsWith('90008,') ? l.replace('11/1/2026', '11/1/2027') : l))
      .join('\r\n');
    mock.set({ csv, scenario: { pageSize: 5, readyAfterPolls: 3, queryPageSize: 2 } });
    const next = async () => {
      store.state.pending_download = store.finished.at(-1)?.result.pending_download ?? null;
      t += HOUR_LATER;
      await runServiceMinderSync('open', deps({ pageRecords: 5 }));
      return { result: last(), apply: store.applied.at(-1)! };
    };
    // Run 1: the download is not ready; the list is not complete: new and changed only, page 1 kept.
    const r1 = await next();
    expect(r1.result).toMatchObject({ status: 'partial', via: 'query', complete: false, pending_download: { rowId: 0, page: 1 } });
    expect(r1.apply.complete).toBe(false);
    // Run 2: page 1 is ready: every appointment up to its last Id is checked (90004 can be marked removed); page 2 is kept.
    const r2 = await next();
    expect(r2.result).toMatchObject({ status: 'partial', via: 'download', error_kind: 'part_checked', pending_download: { rowId: 90007, page: 2 } });
    expect(r2.apply).toMatchObject({ complete: true, hold: { from_id: 0, to_id: 90006 } });
    expect(r2.apply.rows.map((r) => r.external_id)).toEqual(['90001', '90002', '90003', '90005', '90006']);
    // Run 3: page 2 is ready: the rest is checked (90007 can be marked removed).
    const r3 = await next();
    expect(r3.result).toMatchObject({ status: 'partial', via: 'download', error_kind: 'part_checked', pending_download: null });
    expect(r3.apply).toMatchObject({ complete: true, hold: { from_id: 90007, to_id: null } });
    expect(r3.apply.rows.map((r) => r.external_id)).toEqual([]);
    expect(r3.result.error).toMatch(/numbered 90007 or higher was checked/);
  });

  it('cannot run without the server\'s secret, with another secret, or with no key saved', async () => {
    await runServiceMinderSync('open', deps({ keySecret: null }));
    expect(last()).toMatchObject({ status: 'failed', error_kind: 'not_set_up' });
    expect(last().error).toMatch(/SERVICEMINDER_KEY_SECRET/);
    await runServiceMinderSync('open', deps({ keySecret: `${SECRET}-changed` }));
    expect(last()).toMatchObject({ status: 'failed', error_kind: 'key_unreadable' });
    store.connection = null;
    await runServiceMinderSync('open', deps());
    expect(last()).toMatchObject({ status: 'failed', error_kind: 'not_connected' });
    expect(mock.state.calls).toHaveLength(0);
  });

  it('a result the database will not record is logged (without the key), and still answered', async () => {
    const errors: string[] = [];
    const spy = vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => void errors.push(a.map(String).join(' ')));
    store.finish = async () => {
      throw new Error('counts must be an object');
    };
    const out = await runServiceMinderSync('now', deps());
    spy.mockRestore();
    expect(out).toMatchObject({ ran: true, status: 'ok' });
    expect(errors.join(' ')).toMatch(/could not be recorded: counts must be an object/);
    expect(errors.join(' ')).not.toContain(MOCK_API_KEY);
  });

  it('the database refusing the import is recorded, never thrown', async () => {
    store.applyFails = true;
    const out = await runServiceMinderSync('now', deps());
    expect(out).toMatchObject({ ran: true, status: 'failed' });
    expect(last()).toMatchObject({ status: 'failed', error_kind: 'apply_failed' });
    expect(last().error).toMatch(/the database said no/);
  });
});

describe('testServiceMinderConnection', () => {
  it('shows the import preview of the days an update covers against what is stored, and writes nothing', async () => {
    const r = await testServiceMinderConnection(deps());
    if (!r.ok) throw new Error(r.error);
    expect(store.applied).toHaveLength(0);
    expect(store.finished).toHaveLength(0);
    // 14 days back to 180 ahead, as the update: the six December appointments.
    expect(r.window).toEqual({ start: '2026-11-19', end: '2027-06-01' });
    expect(r.preview.rowCount).toBe(6);
    expect(r.preview.counts).toEqual({ added: 6, updated: 0, unchanged: 0, removed: 0 });
    expect(r.via).toBe('download');
    expect(r.complete).toBe(true);
    expect(r.missingColumns).toEqual([]);
    // The columns an update relies on: the standard ones and the business's own questions.
    expect(store.tests).toEqual([{ ok: true, columns: [...STANDARD_COLUMNS, 'How did you hear about us?', 'Attic access'], savedAt: SAVED_AT }]);
  });

  it('previews the days the update covers, so what it would mark removed is what the first update marks removed', async () => {
    // Booked in Koala, no longer in ServiceMinder: 3 days back, 90 and 150 days ahead (outside the
    // next 60 days, inside the update's 14 days back to 180 ahead).
    const { planSync, syncWindow } = await import('./plan');
    const w = syncWindow(NOW, NY);
    const fromDownload = planSync({ csv: SAMPLE, window: w, timeZone: NY, saved: SAVED, profiles: TEAM, crews: [CREW_A], crewMembers: [id(2), id(3), id(4)].map((profileId) => ({ crewId: CREW_A.id, profileId })), expectedColumns: null, via: 'download' });
    if (!fromDownload.ok) throw new Error(fromDownload.message);
    const base = fromDownload.rows.find((r) => r.external_id === '90001')!;
    const gone = [
      ['70901', '2026-11-30T13:00:00.000Z'],
      ['70903', '2027-03-03T13:00:00.000Z'],
      ['70904', '2027-05-02T14:00:00.000Z'],
    ].map(([ext, at], i) => ({ ...base, external_id: ext!, starts_at: at!, id: id(950 + i), source: 'serviceminder', status: 'scheduled' as const }));
    store.existing = [...fromDownload.rows.map((r, i) => ({ ...r, id: id(900 + i), source: 'serviceminder', status: 'scheduled' as const })), ...gone];
    const r = await testServiceMinderConnection(deps());
    if (!r.ok) throw new Error(r.error);
    expect(r.window).toEqual(w);
    expect(r.preview.counts).toEqual({ added: 0, updated: 0, unchanged: 6, removed: 3 });
    expect(r.preview.removed.map((x) => x.externalId).sort()).toEqual(['70901', '70903', '70904']);
  });

  it("read from the list: what it does not carry is compared as Koala has it, never counted as a change", async () => {
    // Stored as a download brought them (with the business's own questions and notes).
    const { planSync, syncWindow } = await import('./plan');
    const w = syncWindow(NOW, NY);
    const fromDownload = planSync({ csv: SAMPLE, window: w, timeZone: NY, saved: SAVED, profiles: TEAM, crews: [CREW_A], crewMembers: [id(2), id(3), id(4)].map((profileId) => ({ crewId: CREW_A.id, profileId })), expectedColumns: null, via: 'download' });
    if (!fromDownload.ok) throw new Error(fromDownload.message);
    expect(fromDownload.rows.some((r) => Object.keys(r.custom_fields).length > 0)).toBe(true);
    store.existing = fromDownload.rows.map((r, i) => ({ ...r, id: id(900 + i), source: 'serviceminder', status: 'scheduled' as const }));
    mock.set({ scenario: { downloadRefused: true } });
    const r = await testServiceMinderConnection(deps());
    if (!r.ok) throw new Error(r.error);
    expect(r.via).toBe('query');
    expect(r.preview.counts).toEqual({ added: 0, updated: 0, unchanged: 6, removed: 0 });
  });

  // What the preview says the first update would mark removed is what it marks removed: a booking
  // whose row could not be read is kept (p_hold.keep), and an empty download changes nothing.

  it('a row ServiceMinder sent that cannot be read: the preview keeps its booking, as the update does, never shows it removed', async () => {
    store.existing = await storedAsSample();
    // ServiceMinder sends install 90003 with a start Koala cannot read.
    mock.set({ csv: SAMPLE.replace('12/2/2026 7:00:00 AM', 'TBD') });
    const r = await testServiceMinderConnection(deps());
    if (!r.ok) throw new Error(r.error);
    expect(r.complete).toBe(true);
    expect(r.preview.counts).toEqual({ added: 0, updated: 0, unchanged: 5, removed: 0 });
    expect(r.preview.removed).toEqual([]);
    // The update keeps it too.
    await runServiceMinderSync('now', deps());
    expect(store.applied[0]!.hold.keep).toEqual(['90003']);
  });

  it('an empty download while appointments are booked: the preview marks nothing removed and says the update would change nothing', async () => {
    store.existing = await storedAsSample();
    store.scheduledInWindow = 6;
    mock.set({ csv: SAMPLE.split(/\r?\n/)[0] + '\r\n' });
    const r = await testServiceMinderConnection(deps());
    if (!r.ok) throw new Error(r.error);
    expect(r.preview.counts).toEqual({ added: 0, updated: 0, unchanged: 0, removed: 0 });
    expect(r.preview.removed).toEqual([]);
    expect(r.empty).toMatch(/sent no appointments for these days, but Koala has 6 booked on them, so an update would change nothing/);
    // The update says the same, and applies nothing.
    await runServiceMinderSync('now', deps());
    expect(store.applied).toHaveLength(0);
    expect(last()).toMatchObject({ status: 'failed', error_kind: 'empty' });
    // Nothing booked here: nothing to say.
    store.existing = [];
    store.scheduledInWindow = 0;
    const none = await testServiceMinderConnection(deps());
    if (!none.ok) throw new Error(none.error);
    expect(none.empty).toBeNull();
  });

  it('part of a big download: the preview marks removed only appointments with the Ids it read', async () => {
    // Page 1 (90001 to 90003) comes; page 2 is not ready. Those stored from page 2 are not marked removed.
    const { planSync, syncWindow } = await import('./plan');
    const fromDownload = planSync({ csv: SAMPLE, window: syncWindow(NOW, NY), timeZone: NY, saved: SAVED, profiles: TEAM, crews: [CREW_A], crewMembers: [], expectedColumns: null, via: 'download' });
    if (!fromDownload.ok) throw new Error(fromDownload.message);
    store.existing = fromDownload.rows.map((r, i) => ({ ...r, id: id(900 + i), source: 'serviceminder', status: 'scheduled' as const }));
    mock.set({ scenario: { pageSize: 3 } });
    let waits = 0;
    const r = await testServiceMinderConnection(deps({ pageRecords: 3, sleep: async (ms: number) => void (t += ++waits > 1 ? 60_000 : ms) }));
    if (!r.ok) throw new Error(r.error);
    expect(r.preview.counts.removed).toBe(0);
    expect(r.complete).toBe(false);
    expect(r.part).toBe(true);
    expect(r.incomplete).toMatch(/page 2/);
  });

  it('the download sent as a file to save (application/octet-stream) is the download: the test and the update read it, not the list', async () => {
    mock.set({ scenario: { downloadAs: 'octet' } });
    const r = await testServiceMinderConnection(deps());
    if (!r.ok) throw new Error(r.error);
    expect(r).toMatchObject({ via: 'download', downloadProblem: null, missingColumns: [], complete: true });
    expect(store.tests).toEqual([{ ok: true, columns: [...STANDARD_COLUMNS, 'How did you hear about us?', 'Attic access'], savedAt: SAVED_AT }]);
    await runServiceMinderSync('now', deps());
    expect(last()).toMatchObject({ status: 'ok', via: 'download', complete: true, error_kind: null });
    expect(mock.state.calls.filter((c) => c.path === '/api/appointments/query')).toHaveLength(0);
  });

  it('says which columns the office\'s CSV has that the API did not send', async () => {
    mock.set({ scenario: { dropColumns: ['Notes', 'Parts', 'GeoZones'] } });
    const r = await testServiceMinderConnection(deps());
    if (!r.ok) throw new Error(r.error);
    // GeoZones is not used by Koala, so it is not worth a word.
    expect(r.missingColumns).toEqual(['Parts', 'Notes']);
    expect(store.tests[0]!.columns).not.toContain('Notes');
  });

  it("names the business's own questions the appointments here have answers to that ServiceMinder did not send", async () => {
    const { planSync, syncWindow } = await import('./plan');
    const stored = planSync({ csv: SAMPLE, window: syncWindow(NOW, NY), timeZone: NY, saved: SAVED, profiles: TEAM, crews: [CREW_A], crewMembers: [id(2), id(3), id(4)].map((profileId) => ({ crewId: CREW_A.id, profileId })), expectedColumns: null, via: 'download' });
    if (!stored.ok) throw new Error(stored.message);
    store.existing = stored.rows.map((r, i) => ({ ...r, id: id(900 + i), source: 'serviceminder', status: 'scheduled' as const }));
    mock.set({ scenario: { dropColumns: ['Attic access', 'How did you hear about us?'] } });
    const r = await testServiceMinderConnection(deps());
    if (!r.ok) throw new Error(r.error);
    expect(r.missingQuestions).toEqual(['How did you hear about us?', 'Attic access']);
    // Their answers are what an update would change: the preview counts those four appointments as changed.
    expect(r.preview.counts.updated).toBe(4);
    // A download that has them: nothing to say.
    mock.set({ scenario: { dropColumns: [] } });
    const again = await testServiceMinderConnection(deps());
    if (!again.ok) throw new Error(again.error);
    expect(again.missingQuestions).toEqual([]);
  });

  it('lists the names that need a choice', async () => {
    store.saved = { services: [], people: [], parts: [] };
    const r = await testServiceMinderConnection(deps());
    if (!r.ok) throw new Error(r.error);
    // Neither service has a saved kind; Morgan Sample (December 1st) is nobody on the team, and the
    // other people are team members' exact full names.
    expect(r.needsChoice).toEqual({ services: ['Evaluation', 'Residential Retrofit'], people: ['Morgan Sample'] });
  });

  it('a wrong key fails the test plainly and records it', async () => {
    mock.set({ apiKey: 'sm-another-key-0000' });
    const r = await testServiceMinderConnection(deps());
    expect(r).toMatchObject({ ok: false, kind: 'bad_key' });
    expect(store.tests).toEqual([{ ok: false, columns: [], savedAt: SAVED_AT }]);
  });

  it('a test that ends after the key was replaced (another tab) counts for nothing, and says so', async () => {
    // The owner saved another key while this test waited for ServiceMinder.
    store.savedNow = '2026-12-03T15:00:02.654321+00:00';
    const r = await testServiceMinderConnection(deps());
    expect(r).toMatchObject({ ok: false, kind: 'key_changed' });
    if (!r.ok) expect(r.error).toMatch(/replaced .* while this test ran/);
    expect(store.tests).toEqual([]);
    // A failing test of the old key does not clear the new key's test either.
    mock.set({ apiKey: 'sm-another-key-0000' });
    expect(await testServiceMinderConnection(deps())).toMatchObject({ ok: false, kind: 'key_changed' });
    expect(store.tests).toEqual([]);
  });

  it('a test with no key saved, or without the server\'s secret, records nothing against another key', async () => {
    store.connection = null;
    expect(await testServiceMinderConnection(deps())).toMatchObject({ ok: false, kind: 'not_connected' });
    expect(store.tests).toEqual([]);
    store.connection = { api_key_sealed: sealApiKey(MOCK_API_KEY, SECRET), sm_user_id: MOCK_USER_ID, saved_at: SAVED_AT };
    expect(await testServiceMinderConnection(deps({ keySecret: null }))).toMatchObject({ ok: false, kind: 'not_set_up' });
    // The saved key's test failed: recorded for that key.
    expect(store.tests).toEqual([{ ok: false, columns: [], savedAt: SAVED_AT }]);
  });
});

// Production, Dec 11: the saved user id was a number ServiceMinder does not know. Every download
// request came back with the request echoed, ResultCode 0 and "UserId not valid", so every update read
// the appointment list instead (new bookings without Notes, Parts, Timeframe or the business's own
// questions) and the status line showed only the answer's shape. Test connection and the status say
// it plainly, with what to do.
describe('a user id ServiceMinder does not know', () => {
  beforeEach(() => {
    mock.set({ scenario: { unknownUserEcho: true } });
    store.connection = { ...store.connection!, sm_user_id: '51515' };
  });

  it('Test connection says the user id was not accepted and what to do, never the key or the user id', async () => {
    const r = await testServiceMinderConnection(deps());
    if (!r.ok) throw new Error(r.error);
    expect(r).toMatchObject({ via: 'query', downloadProblemKind: 'bad_user' });
    expect(r.downloadProblem).toMatch(/^ServiceMinder did not accept the user id Koala sends with the download\. In Connect ServiceMinder, tap Replace key/);
    // Saving turns automatic updates off until a test works: the words end with turning them on again.
    expect(r.downloadProblem).toMatch(/type the email of a ServiceMinder user who can see Reports \(the owner, for example\), tap Save, then Test connection, then Turn on automatic updates \(saving turns them off\)\./);
    expect(r.downloadProblem).toMatch(/ServiceMinder said: "UserId not valid"\.$/);
    expect(JSON.stringify(r)).not.toContain(MOCK_API_KEY);
    expect(r.downloadProblem).not.toContain('51515');
  });

  it('an update reads the list, as before, and records the user id as what to fix (not only "the list was read")', async () => {
    await runServiceMinderSync('now', deps());
    expect(last()).toMatchObject({ status: 'ok', via: 'query', complete: true, error_kind: 'bad_user' });
    expect(last().error).toMatch(/^ServiceMinder's download could not be used, so Koala read its appointment list instead: ServiceMinder did not accept the user id Koala sends with the download\. In Connect/);
    // The owner who follows the words gets updates again: Save turns them off until they are turned on.
    expect(last().error).toMatch(/tap Save, then Test connection, then Turn on automatic updates \(saving turns them off\)\. ServiceMinder said: "UserId not valid"\. The list does not carry /);
    // Said once, not twice.
    expect(last().error!.match(/could not be used/g)).toHaveLength(1);
    expect(last().error).toMatch(/does not carry Parts, Timeframe, Notes, Constraints, FlashMessage or the business's own questions/);
    expect(JSON.stringify(store.finished)).not.toContain(MOCK_API_KEY);
    expect(JSON.stringify(store.finished)).not.toContain('51515');
  });

  it('with the appointment list down as well: the update fails, said as the user id', async () => {
    mock.set({ scenario: { queryDown: true } });
    await runServiceMinderSync('now', deps());
    expect(last()).toMatchObject({ status: 'failed', error_kind: 'bad_user' });
    expect(last().error).toMatch(/type the email of a ServiceMinder user who can see Reports/);
    const r = await testServiceMinderConnection(deps());
    expect(r).toMatchObject({ ok: false, kind: 'bad_user' });
  });

  it('the user id saved again as the user with Reports: the download, as before', async () => {
    store.connection = { ...store.connection!, sm_user_id: MOCK_USER_ID };
    await runServiceMinderSync('now', deps());
    expect(last()).toMatchObject({ status: 'ok', via: 'download', error_kind: null });
  });
});

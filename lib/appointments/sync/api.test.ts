// ServiceMinder's API, against the stand-in (tests/mocks/serviceminder.mjs) on a free port: the
// download (start, wait until ready, get, page by RowId) gives the same appointments as the office's
// CSV; errors that come back as HTTP 200 with a ResultCode are errors; a download that is not ready
// in time is kept for the next run; the query endpoint is used only when the download cannot be, and
// its data counts as complete only when one answer held all of it; a missing column shows; the key
// is sent, never echoed.
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createServiceMinderMock, MOCK_API_KEY, MOCK_USER_ID, MOCK_USERS } from '@/tests/mocks/serviceminder.mjs';
import { parseServiceMinderExport, STANDARD_COLUMNS } from '../serviceminder';
import { addRecords, answerShape, BAD_USER_WORDS, cleanMessage, downloadIdOf, fetchServiceMinderAppointments, fetchServiceMinderUsers, slotToRecord, toCsv, type FetchOutcome, type PendingDownload } from './api';

const NY = 'America/New_York';
const SAMPLE = fs.readFileSync(path.join(process.cwd(), 'lib', 'appointments', '__fixtures__', 'serviceminder-sample.csv'), 'utf8');
const WINDOW = { start: '2026-11-19', end: '2027-05-18' };
/** The days the download is asked for: here every sample appointment's (a run asks for its own: see below). */
const DAYS = { from: '2026-01-01', through: '2027-12-31' };
const CREDS = { apiKey: MOCK_API_KEY, userId: MOCK_USER_ID };
/** What every download is asked to hold: the business's own questions, and every appointment but a cancelled one. */
const SWITCHES = { Scheduled: true, Queued: true, Started: true, Completed: true, Canceled: false, IncludeCustomFields: true };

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
beforeEach(() => {
  mock.reset();
  mock.set({ csv: SAMPLE });
});

/** When the run started, by the database's clock. */
const RUN_AS_OF = '2026-12-03T15:00:00.000Z';

/** A clock that moves only when the client waits, so waiting is instant here. */
function clock(start = Date.parse('2026-12-03T15:00:00Z')) {
  let t = start;
  return { now: () => t, sleep: async (ms: number) => void (t += ms), at: () => t };
}

async function run(over: { pending?: PendingDownload | null; budgetMs?: number; creds?: typeof CREDS; base?: string } = {}) {
  const c = clock();
  const out = await fetchServiceMinderAppointments(over.creds ?? CREDS, { window: WINDOW, days: DAYS, deadline: c.now() + (over.budgetMs ?? 45_000), pending: over.pending ?? null, asOf: RUN_AS_OF }, {
    baseUrl: over.base ?? baseUrl,
    pageRecords: mock.state.scenario.pageSize,
    now: c.now,
    sleep: c.sleep,
  });
  return { out, clock: c };
}

const ok = (o: FetchOutcome) => {
  if (!o.ok) throw new Error(`expected data, got ${o.error.kind}: ${o.error.message}`);
  return o;
};
const ids = (csv: string) => parseServiceMinderExport(csv, { timeZone: NY }).rows.map((r) => r.externalId);
const calls = (p: string) => mock.state.calls.filter((c) => c.path === p);

describe('the download', () => {
  it('starts it, waits until it is ready, gets it: the same appointments the office downloads', async () => {
    const o = ok((await run()).out);
    expect(o).toMatchObject({ via: 'download', complete: true, incomplete: null, downloadProblem: null, pending: null, pages: 1 });
    expect(parseServiceMinderExport(o.csv, { timeZone: NY })).toEqual(parseServiceMinderExport(SAMPLE, { timeZone: NY }));
    // Only the days asked for (a day wider each side: ServiceMinder's clock may not be the business's).
    expect(calls('/api/download/startdownload')).toEqual([
      { path: '/api/download/startdownload', rightKey: true, body: { UserId: MOCK_USER_ID, Kind: 'appointments', Appointments: { ScheduledFrom: '2025-12-31', ScheduledThrough: '2028-01-01', ...SWITCHES } } },
    ]);
    // Not ready at the first look ("Ready": false), ready at the second.
    expect(calls('/api/download/downloadstatus')).toHaveLength(2);
    expect(calls('/api/download/getdownload')).toHaveLength(1);
    expect(mock.state.calls.every((c) => c.rightKey)).toBe(true);
    expect(calls('/api/appointments/query')).toHaveLength(0);
  });

  // ServiceMinder's API guidelines: never re-download a full dataset on a schedule. The download is
  // asked only for the days given (an update's, and the later days a moved booking is looked for on),
  // page after page, so the account's older appointments are never prepared at all.
  it("asks only for the days given, on every page: the account's older appointments are never in the file", async () => {
    const old = Array.from({ length: 40 }, (_, i) => `${70000 + i},C9${String(i).padStart(2, '0')},Evaluation,,${(i % 12) + 1}/15/2024 9:00:00 AM,1 hour`);
    mock.set({ csv: `${SAMPLE.replace(/\s+$/, '')}\r\n${old.join('\r\n')}\r\n`, scenario: { pageSize: 4 } });
    const c = clock();
    const o = ok(
      await fetchServiceMinderAppointments(CREDS, { window: WINDOW, days: { from: WINDOW.start, through: '2029-05-18' }, deadline: c.now() + 45_000, pending: null, asOf: RUN_AS_OF }, {
        baseUrl,
        pageRecords: 4,
        now: c.now,
        sleep: c.sleep,
      }),
    );
    expect(o).toMatchObject({ via: 'download', complete: true, ids: null });
    // The window's six: not the 40 from 2024, nor the sample's March and November visits.
    expect(ids(o.csv)).toEqual(['90001', '90002', '90003', '90004', '90005', '90006']);
    const asked = calls('/api/download/startdownload').map((x) => x.body);
    expect(asked.map((b) => b.RowId ?? 0)).toEqual([0, 90005]);
    expect(asked.map((b) => b.Appointments)).toEqual([0, 1].map(() => ({ ScheduledFrom: '2026-11-18', ScheduledThrough: '2029-05-19', ...SWITCHES })));
  });

  it('waits longer for a slow download, a little more each time', async () => {
    mock.set({ scenario: { readyAfterPolls: 5 } });
    const { out, clock: c } = await run();
    expect(ok(out).complete).toBe(true);
    expect(calls('/api/download/downloadstatus')).toHaveLength(6);
    expect(c.at() - Date.parse('2026-12-03T15:00:00Z')).toBeGreaterThan(5_000);
  });

  it('pages by RowId (the highest Id + 1) until a page is not full, and joins the pages', async () => {
    mock.set({ scenario: { pageSize: 3 } });
    const o = ok((await run()).out);
    expect(o.pages).toBe(3);
    expect(o.complete).toBe(true);
    // Every page from the first: it covers every appointment.
    expect(o.ids).toBeNull();
    expect(ids(o.csv)).toEqual(['90001', '90002', '90003', '90004', '90005', '90006', '90007', '90008']);
    expect(calls('/api/download/startdownload').map((c) => c.body.RowId ?? 0)).toEqual([0, 90004, 90007]);
  });

  it('asks for one more page when the last one was exactly full, and stops at an empty one', async () => {
    mock.set({ scenario: { pageSize: 4 } });
    const o = ok((await run()).out);
    expect(ids(o.csv)).toHaveLength(8);
    expect(o.complete).toBe(true);
    expect(calls('/api/download/startdownload').map((c) => c.body.RowId ?? 0)).toEqual([0, 90005, 90009]);
  });

  it('says which columns came: a download without Notes has no Notes column', async () => {
    mock.set({ scenario: { dropColumns: ['Notes', 'Parts'] } });
    const o = ok((await run()).out);
    const p = parseServiceMinderExport(o.csv, { timeZone: NY });
    expect(p.columns).toEqual(STANDARD_COLUMNS.filter((c) => c !== 'Notes' && c !== 'Parts'));
    expect(p.rows.every((r) => r.notes === null && r.parts.length === 0)).toBe(true);
  });

  it('reads a download sent as JSON records as the same file', async () => {
    mock.set({ scenario: { downloadAs: 'json' } });
    const o = ok((await run()).out);
    expect(parseServiceMinderExport(o.csv, { timeZone: NY }).rows).toEqual(parseServiceMinderExport(SAMPLE, { timeZone: NY }).rows);
  });

  it('passes a status column through, so a cancelled appointment is read as cancelled', async () => {
    mock.set({ scenario: { addColumns: { Status: { '90002': 'Cancelled', '90001': 'Scheduled' } } } });
    const p = parseServiceMinderExport(ok((await run()).out).csv, { timeZone: NY });
    expect(p.cancelled.map((c) => c.externalId)).toEqual(['90002']);
    expect(p.rows.map((r) => r.externalId)).not.toContain('90002');
  });
});

describe('a download that is not ready in time', () => {
  it('keeps the download for the next run, and meanwhile reads the appointment list', async () => {
    mock.set({ scenario: { neverReady: true } });
    const { out } = await run({ budgetMs: 20_000 });
    const o = ok(out);
    expect(o.via).toBe('query');
    expect(o.downloadProblem?.kind).toBe('not_ready');
    expect(o.pending).toEqual({ id: 'DL-1', rowId: 0, page: 1, queuedAt: '2026-12-03T15:00:00.000Z', asOf: RUN_AS_OF });
    expect(o.asOf).toBe(RUN_AS_OF);
    expect(calls('/api/download/startdownload')).toHaveLength(1);
  });

  it('the next run waits on that download instead of queueing another', async () => {
    mock.set({ scenario: { neverReady: true } });
    const first = ok((await run({ budgetMs: 20_000 })).out);
    mock.set({ scenario: { neverReady: false, readyAfterPolls: 0 } });
    mock.state.calls = [];
    const o = ok((await run({ pending: { ...first.pending!, asOf: '2026-12-03T14:50:00.000Z' } })).out);
    expect(o).toMatchObject({ via: 'download', complete: true, pending: null });
    // Its data is as old as when its own run started, not this one.
    expect(o.asOf).toBe('2026-12-03T14:50:00.000Z');
    expect(calls('/api/download/startdownload')).toHaveLength(0);
    expect(calls('/api/download/getdownload')[0]!.body.DownloadId).toBe('DL-1');
  });

  it('starts a new one when ServiceMinder no longer knows the kept one, or it is old', async () => {
    const lost = ok((await run({ pending: { id: 'DL-999', rowId: 0, page: 1, queuedAt: '2026-12-03T14:55:00.000Z', asOf: '2026-12-03T14:55:00.000Z' } })).out);
    expect(lost.via).toBe('download');
    expect(lost.asOf).toBe(RUN_AS_OF);
    expect(calls('/api/download/startdownload')).toHaveLength(1);
    // Kept longer than a day (PENDING_MAX_AGE_MS: 26 hours), though ServiceMinder still has it (DL-1).
    mock.state.calls = [];
    const old = ok((await run({ pending: { id: 'DL-1', rowId: 0, page: 1, queuedAt: '2026-12-02T12:00:00.000Z', asOf: '2026-12-02T12:00:00.000Z' } })).out);
    expect(old.asOf).toBe(RUN_AS_OF);
    expect(calls('/api/download/startdownload')).toHaveLength(1);
  });

  it('a download kept two hours ago (the next app opening comes an hour after a success at the soonest) is still read, never asked for again', async () => {
    mock.state.downloads.set('DL-5', { rowId: 0, polls: 5 });
    const o = ok((await run({ pending: { id: 'DL-5', rowId: 0, page: 1, queuedAt: '2026-12-03T13:00:00.000Z', asOf: '2026-12-03T12:59:00.000Z' } })).out);
    expect(o).toMatchObject({ via: 'download', complete: true, pending: null, asOf: '2026-12-03T12:59:00.000Z' });
    expect(calls('/api/download/startdownload')).toHaveLength(0);
  });

  it('a later page that is not ready in time: the pages read are complete for their Ids, and the rest is kept for the next run', async () => {
    mock.set({ scenario: { pageSize: 3 } });
    // Each download needs one look before it is ready; give the first page time and the second none.
    const c = clock();
    let looks = 0;
    const out = await fetchServiceMinderAppointments(CREDS, { window: WINDOW, days: DAYS, deadline: c.now() + 10_000, pending: null, asOf: RUN_AS_OF }, {
      baseUrl,
      pageRecords: 3,
      now: c.now,
      sleep: async (ms) => {
        looks += 1;
        await c.sleep(looks > 1 ? 20_000 : ms);
      },
    });
    const o = ok(out);
    expect(o.via).toBe('download');
    // Pages go in Id order: page 1 holds every appointment up to its highest Id.
    expect(o.complete).toBe(true);
    expect(o.ids).toEqual({ from: 0, to: 90003 });
    expect(o.incomplete).toMatch(/page 2/);
    expect(ids(o.csv)).toEqual(['90001', '90002', '90003']);
    expect(o.pending).toEqual({ id: 'DL-2', rowId: 90004, page: 2, queuedAt: expect.any(String), asOf: RUN_AS_OF });
  });

  it('the next run picks up the kept part and reads on to the end: complete for the Ids from there on', async () => {
    mock.set({ scenario: { pageSize: 3 } });
    // The part from 90004 on was asked for by the last run (and is ready now).
    mock.state.downloads.set('DL-7', { rowId: 90004, polls: 5 });
    const kept = { id: 'DL-7', rowId: 90004, page: 2, queuedAt: '2026-12-03T14:58:00.000Z', asOf: '2026-12-03T14:57:00.000Z' };
    const o = ok((await run({ pending: kept })).out);
    expect(o).toMatchObject({ via: 'download', complete: true, ids: { from: 90004, to: null }, pending: null, asOf: '2026-12-03T14:57:00.000Z' });
    expect(ids(o.csv)).toEqual(['90004', '90005', '90006', '90007', '90008']);
    expect(o.incomplete).toMatch(/page 2/);
    // Only the page after it was asked for.
    expect(calls('/api/download/startdownload').map((c) => c.body.RowId)).toEqual([90007]);
  });

  it('a kept part ServiceMinder no longer has: asked for again, from the same Id', async () => {
    mock.set({ scenario: { pageSize: 3 } });
    const o = ok((await run({ pending: { id: 'DL-404', rowId: 90004, page: 2, queuedAt: '2026-12-03T14:58:00.000Z', asOf: '2026-12-03T14:57:00.000Z' } })).out);
    expect(o).toMatchObject({ complete: true, ids: { from: 90004, to: null }, asOf: RUN_AS_OF });
    expect(calls('/api/download/startdownload').map((c) => c.body.RowId)).toEqual([90004, 90007]);
  });

  it('a page after the first that fails: the pages read are complete for their Ids, and nothing is kept', async () => {
    mock.set({ scenario: { pageSize: 3 } });
    const c = clock();
    const failing: typeof fetch = async (url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}'));
      if (String(url).endsWith('/api/download/getdownload') && body.DownloadId === 'DL-2') {
        return new Response(JSON.stringify({ ResultCode: 9, Message: 'An unexpected error occurred.' }), { headers: { 'content-type': 'application/json' } });
      }
      return fetch(url, init);
    };
    const o = ok(
      await fetchServiceMinderAppointments(CREDS, { window: WINDOW, days: DAYS, deadline: c.now() + 45_000, pending: null, asOf: RUN_AS_OF }, { baseUrl, pageRecords: 3, now: c.now, sleep: c.sleep, fetch: failing }),
    );
    expect(o).toMatchObject({ complete: true, ids: { from: 0, to: 90003 }, pending: null });
    expect(o.incomplete).toMatch(/Page 2 of the download failed/);
  });
});

// downloadstatus says how many records the file holds (Records): a file with fewer (cut short before
// it was written out, or by a fault on the way) must never be taken for every appointment, and one
// whose status does not say is not known to be complete.
describe('a download that does not hold what ServiceMinder said', () => {
  it('a file cut short: not used (it would mark the rest removed), and the list is read instead', async () => {
    mock.set({ scenario: { cutAfter: 2 } });
    const o = ok((await run()).out);
    expect(o.via).toBe('query');
    expect(o.downloadProblem?.kind).toBe('unavailable');
    expect(o.downloadProblem?.message).toMatch(/held 2 appointments, but ServiceMinder said 8/);
    // The list for the window: every appointment in it.
    expect(ids(o.csv)).toEqual(['90001', '90002', '90003', '90004', '90005', '90006']);
  });

  it('a file cut short and no list either: nothing to use, said plainly', async () => {
    mock.set({ scenario: { cutAfter: 2, queryDown: true } });
    const o = (await run()).out;
    expect(o.ok).toBe(false);
  });

  it('a later page cut short: the pages before it are complete for their Ids, and that page is not used', async () => {
    mock.set({ scenario: { pageSize: 3 } });
    const c = clock();
    const cut: typeof fetch = async (url, init) => {
      const res = await fetch(url, init);
      const body = JSON.parse(String(init?.body ?? '{}'));
      if (!String(url).endsWith('/api/download/getdownload') || body.DownloadId !== 'DL-2') return res;
      // The header and one of its three records.
      return new Response((await res.text()).split('\r\n').slice(0, 2).join('\r\n') + '\r\n', { headers: { 'content-type': 'text/csv' } });
    };
    const o = ok(
      await fetchServiceMinderAppointments(CREDS, { window: WINDOW, days: DAYS, deadline: c.now() + 45_000, pending: null, asOf: RUN_AS_OF }, { baseUrl, pageRecords: 3, now: c.now, sleep: c.sleep, fetch: cut }),
    );
    expect(o).toMatchObject({ via: 'download', complete: true, ids: { from: 0, to: 90003 }, pending: null });
    expect(ids(o.csv)).toEqual(['90001', '90002', '90003']);
    expect(o.incomplete).toMatch(/Page 2 of the download held 1 appointment, but ServiceMinder said 3/);
  });

  it('a status that does not say how many: the file is used, but not known to be complete', async () => {
    mock.set({ scenario: { noRecords: true } });
    const o = ok((await run()).out);
    expect(o).toMatchObject({ via: 'download', complete: false, ids: null, pending: null });
    expect(o.incomplete).toMatch(/did not say how many appointments its download holds/);
    expect(ids(o.csv)).toHaveLength(8);
  });
});

describe('errors that come back as HTTP 200', () => {
  it('a wrong key is a wrong key: said plainly, and the list is not tried', async () => {
    const o = (await run({ creds: { apiKey: 'sm-wrong-key-9999', userId: MOCK_USER_ID } })).out;
    expect(o.ok).toBe(false);
    if (o.ok) return;
    expect(o.error.kind).toBe('bad_key');
    expect(o.error.message).toMatch(/API key/);
    expect(o.error.message).not.toContain('9999');
    expect(calls('/api/appointments/query')).toHaveLength(0);
  });

  it('a user without Reports access cannot download: the list is read instead', async () => {
    mock.set({ scenario: { downloadRefused: true } });
    const o = ok((await run()).out);
    expect(o.via).toBe('query');
    expect(o.downloadProblem).toMatchObject({ kind: 'no_reports_access' });
    expect(o.downloadProblem!.message).toMatch(/Reports/);
    // Six appointments in the window, one answer: complete.
    expect(ids(o.csv)).toEqual(['90001', '90002', '90003', '90004', '90005', '90006']);
    expect(o.complete).toBe(true);
    const q = calls('/api/appointments/query')[0]!.body;
    expect(q).toEqual({ FromDate: '2026-11-19', ThroughDate: '2027-05-19', Skip: 0, Take: 500, IncludeContact: true });
  });

  it('a full queue is said so, and the list is read instead', async () => {
    mock.set({ scenario: { queueFull: true } });
    const o = ok((await run()).out);
    expect(o.downloadProblem?.kind).toBe('busy');
    expect(o.via).toBe('query');
  });

  it('a download Koala cannot read (a zip) falls back to the list', async () => {
    mock.set({ scenario: { downloadAs: 'zip' } });
    const o = ok((await run()).out);
    expect(o.downloadProblem?.kind).toBe('unreadable');
    expect(o.downloadProblem?.message).toMatch(/a zip file, labelled application\/zip/);
    expect(o.via).toBe('query');
  });

  // ServiceMinder's documentation says getdownload sends "the CSV file contents (so not JSON
  // formatted)"; a file endpoint often labels that application/octet-stream, as an attachment. What
  // the body is decides, not its label.
  it('the CSV sent as a file (application/octet-stream, an attachment) is read as the CSV, not refused', async () => {
    mock.set({ scenario: { downloadAs: 'octet' } });
    const o = ok((await run()).out);
    expect(o).toMatchObject({ via: 'download', complete: true, downloadProblem: null });
    expect(parseServiceMinderExport(o.csv, { timeZone: NY })).toEqual(parseServiceMinderExport(SAMPLE, { timeZone: NY }));
    expect(calls('/api/appointments/query')).toHaveLength(0);
  });

  it('the CSV labelled as Excel is read as the CSV; a real workbook (by its first bytes) is not', async () => {
    const as = (type: string, bytes?: number[]): typeof fetch => async (url, init) => {
      const res = await fetch(url, init);
      if (!String(url).endsWith('/api/download/getdownload')) return res;
      return new Response(bytes ? new Uint8Array(bytes).buffer : await res.text(), { headers: { 'content-type': type, 'content-disposition': 'attachment; filename="appointments.csv"' } });
    };
    const c = clock();
    const get = (f: typeof fetch) =>
      fetchServiceMinderAppointments(CREDS, { window: WINDOW, days: DAYS, deadline: c.now() + 45_000, pending: null, asOf: RUN_AS_OF }, { baseUrl, now: c.now, sleep: c.sleep, fetch: f });
    const csv = ok(await get(as('application/vnd.ms-excel')));
    expect(csv).toMatchObject({ via: 'download', downloadProblem: null });
    expect(ids(csv.csv)).toHaveLength(8);
    // An old Excel workbook (D0 CF 11 E0 A1 B1 1A E1) and an .xlsx (a zip: PK 03 04), whatever their label.
    const xls = ok(await get(as('application/octet-stream', [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00, 0x49, 0x64])));
    expect(xls.via).toBe('query');
    expect(xls.downloadProblem?.message).toMatch(/sent the download as an Excel workbook, labelled application\/octet-stream, which Koala cannot read yet/);
    const xlsx = ok(await get(as('application/octet-stream', [0x50, 0x4b, 0x03, 0x04, 0x14, 0x00])));
    expect(xlsx.downloadProblem?.message).toMatch(/sent the download as a zip file, labelled application\/octet-stream/);
    // Text that is no CSV (no Id column), whatever its label: not used.
    const html = ok(await get(async (url, init) => {
      const res = await fetch(url, init);
      return String(url).endsWith('/api/download/getdownload') ? new Response('<html>Sign in</html>', { headers: { 'content-type': 'application/octet-stream' } }) : res;
    }));
    expect(html.via).toBe('query');
    expect(html.downloadProblem?.message).toMatch(/application\/octet-stream, which Koala cannot read yet/);
  });
});

describe('the appointment list (the fallback)', () => {
  it('pages with Skip and Take, and is not complete when it took more than one answer', async () => {
    mock.set({ scenario: { downloadRefused: true, queryPageSize: 4 } });
    const o = ok((await run()).out);
    expect(ids(o.csv)).toEqual(['90001', '90002', '90003', '90004', '90005', '90006']);
    expect(calls('/api/appointments/query').map((c) => c.body.Skip)).toEqual([0, 4]);
    expect(o.complete).toBe(false);
    expect(o.incomplete).toMatch(/more than one/);
  });

  // The stand-in's list sends ServiceMinder's documented AppointmentSlot (AppointmentId, DateTime,
  // Duration in minutes, ServiceName, AdditionalServiceAgents, Contact, ...).
  it('reads the list into the download\'s columns, the same appointments as the office\'s file in what it carries', async () => {
    mock.set({ scenario: { downloadRefused: true } });
    const fromList = parseServiceMinderExport(ok((await run()).out).csv, { timeZone: NY });
    const fromFile = parseServiceMinderExport(SAMPLE, { timeZone: NY }).rows.filter((r) => r.localDay >= WINDOW.start);
    // AppointmentSlot has no Parts (its AddOnParts carry no names), Timeframe, Notes, Constraints or
    // FlashMessage, and none of the business's own questions, nor ActualStart and the like.
    expect(fromList.columns).toEqual(['Id', 'ContactId', 'Service', 'ScheduledStart', 'Duration', 'Name', 'Email', 'Phone', 'Address1', 'Address2', 'City', 'State', 'Zip', 'ServiceAgentName', 'AdditionalAgents']);
    const strip = (r: (typeof fromFile)[number]) => ({ ...r, line: 0, customFields: {}, parts: [], timeframe: null, notes: null, constraints: null, flashMessage: null });
    expect(fromList.rows.map(strip)).toEqual(fromFile.map(strip));
    expect(fromList.rows.find((r) => r.externalId === '90004')).toMatchObject({ agentName: 'Kendall Crewman', additionalAgents: ['Taylor Fieldhand', 'Blake Installer'], durationMinutes: 240, durationText: '4 hours' });
  });

  it("reads ServiceMinder's documented AppointmentSlot: DateTime, Duration in minutes, the helpers' ServiceAgent, a cancel reason", () => {
    const slot = {
      AppointmentId: 75001,
      ContactId: 6001,
      DateTime: '2026-12-11T08:00:00',
      DateTimeFormatted: '12/11/2026 8:00 AM',
      Duration: 480,
      DurationFormatted: '8 hours',
      ServiceName: 'Residential Retrofit',
      ServiceAgentName: 'Cora Crew',
      Status: 1,
      CancelReasonId: null,
      AdditionalServiceAgents: [{ StartMinute: 0, Duration: 480, ServiceAgent: { Id: 12, Name: 'Dale Crew' } }, { ServiceAgent: { Id: 13, Name: 'Eli Crew' } }],
      Contact: { Id: 6001, Name: 'Pat Example', Address1: '1 Sample Way', City: 'Testville', State: 'PA', Zip: '19001', Phone: '(555) 010-0199', Email: 'pat@example.com' },
    };
    expect(slotToRecord(slot, NY)).toEqual({
      Id: '75001',
      ContactId: '6001',
      Service: 'Residential Retrofit',
      ScheduledStart: '2026-12-11 08:00:00',
      Duration: '8 hours',
      Name: 'Pat Example',
      Email: 'pat@example.com',
      Phone: '(555) 010-0199',
      Address1: '1 Sample Way',
      City: 'Testville',
      State: 'PA',
      Zip: '19001',
      ServiceAgentName: 'Cora Crew',
      AdditionalAgents: 'Dale Crew, Eli Crew',
    });
    // Its Status codes are not documented: never read as a status. A cancel reason means cancelled.
    expect(slotToRecord({ ...slot, Status: 3, CancelReasonId: 2 }, NY)).toMatchObject({ Cancelled: 'true' });
    expect(slotToRecord({ ...slot, Status: 3, CancelReasonId: 2 }, NY)).not.toHaveProperty('Status');
    // Words that do not say its minutes: the minutes. Only the friendly start: that one.
    expect(slotToRecord({ ...slot, DurationFormatted: '7 hours' }, NY).Duration).toBe('480 mins');
    expect(slotToRecord({ ...slot, DurationFormatted: undefined }, NY).Duration).toBe('480 mins');
    expect(slotToRecord({ AppointmentId: 1, ServiceName: 'X', DateTimeFormatted: '12/11/2026 8:00 AM' }, NY).ScheduledStart).toBe('12/11/2026 8:00 AM');
    // A list read into the download's columns gives the appointment as the office's file would.
    const p = parseServiceMinderExport(toCsv(Object.keys(slotToRecord(slot, NY)), [Object.values(slotToRecord(slot, NY))]), { timeZone: NY });
    expect(p.rows[0]).toMatchObject({ externalId: '75001', startsAt: '2026-12-11T13:00:00.000Z', durationMinutes: 480, agentName: 'Cora Crew', additionalAgents: ['Dale Crew', 'Eli Crew'] });
  });

  it('reads a slot defensively: other field names, an instant with its offset, a .NET date, a contact split in two', () => {
    const r = slotToRecord(
      {
        AppointmentId: 77,
        ServiceName: 'Evaluation',
        StartTime: '2026-12-01T13:15:00Z',
        DurationMinutes: 90,
        ServiceAgent: { Name: 'Riley Tester' },
        Contact: { FirstName: 'Alex', LastName: 'Sample', Address: { Street1: '12 Example Rd', City: 'Testville', State: 'PA', PostalCode: '19001' } },
        Parts: [{ Name: 'Sales' }, 'Air Sealing'],
        IsCancelled: false,
      },
      NY,
    );
    expect(r).toMatchObject({
      Id: '77',
      Service: 'Evaluation',
      ScheduledStart: '2026-12-01 08:15:00',
      Duration: '90 mins',
      ServiceAgentName: 'Riley Tester',
      Name: 'Alex Sample',
      Address1: '12 Example Rd',
      City: 'Testville',
      Zip: '19001',
      Parts: 'Sales, Air Sealing',
      Cancelled: 'false',
    });
    expect(slotToRecord({ Id: 5, Service: 'X', ScheduledStart: '/Date(1764594900000)/' }, NY).ScheduledStart).toBe('2025-12-01 08:15:00');
    expect(slotToRecord({ Id: 6, Service: 'X', ScheduledStart: '2026-12-01T08:15:00.000' }, NY).ScheduledStart).toBe('2026-12-01 08:15:00');
  });
});

// The list for the days after the update's: the bookings it was asked to look for are added to the
// update's data, in the update's columns.
describe('addRecords', () => {
  const csv = 'Id,Service,ScheduledStart,Notes\r\n1,Evaluation,12/1/2026 8:00:00 AM,"Ring, twice"\r\n';
  const later = 'Id,Service,ScheduledStart,Status,Notes\r\n7,Evaluation,7/11/2027 8:00:00 AM,Scheduled,"Moved, by the customer"\r\n8,Evaluation,7/12/2027 8:00:00 AM,Scheduled,\r\n';

  it('adds the records asked for, in the first file\'s columns, and leaves a column only the later one has out', () => {
    const out = addRecords(csv, later, (id) => id === '7');
    expect(out).toBe('Id,Service,ScheduledStart,Notes\r\n1,Evaluation,12/1/2026 8:00:00 AM,"Ring, twice"\r\n7,Evaluation,7/11/2027 8:00:00 AM,"Moved, by the customer"\r\n');
    expect(parseServiceMinderExport(out, { timeZone: 'America/New_York' }).rows.map((r) => r.externalId)).toEqual(['1', '7']);
  });

  it('none asked for, or a later file with no Id column: the first file as it was', () => {
    expect(addRecords(csv, later, () => false)).toBe(csv);
    expect(addRecords(csv, 'Service,ScheduledStart\r\nEvaluation,7/11/2027 8:00:00 AM\r\n', () => true)).toBe(csv);
  });
});

describe('ServiceMinder down or unreachable', () => {
  it('HTTP 503 on both: ServiceMinder is down, said plainly', async () => {
    mock.set({ scenario: { down: true } });
    const o = (await run()).out;
    expect(o.ok).toBe(false);
    if (!o.ok) {
      expect(o.error.kind).toBe('unavailable');
      expect(o.error.message).toMatch(/ServiceMinder/);
    }
  });

  it('an answer that is not ServiceMinder\'s JSON', async () => {
    mock.set({ scenario: { notJson: true } });
    const o = (await run()).out;
    expect(o.ok).toBe(false);
    if (!o.ok) expect(o.error.kind).toBe('unavailable');
  });

  it('nothing listening', async () => {
    const o = (await run({ base: 'http://127.0.0.1:9' })).out;
    expect(o.ok).toBe(false);
    if (!o.ok) expect(o.error.kind).toBe('unavailable');
  });
});

describe('cleanMessage', () => {
  it('never repeats the key or the user id, and keeps it short and on one line', () => {
    const m = cleanMessage(`Invalid API key ${MOCK_API_KEY} for user ${MOCK_USER_ID}.\nTry again.`, CREDS);
    expect(m).not.toContain(MOCK_API_KEY);
    expect(m).not.toContain(MOCK_USER_ID);
    expect(m).toBe('Invalid API key [key] for user [user]. Try again.');
    expect(cleanMessage('x'.repeat(500), CREDS)!.length).toBeLessThanOrEqual(200);
    expect(cleanMessage('', CREDS)).toBeNull();
  });
});

// ServiceMinder documents the download's id as DownloadId. A live answer that Koala could not read
// (production, Dec 10) made every update fall back to the appointment list. These are the shapes an
// API like it sends, read the same way; an answer that holds no id says what it looked like (field
// names and types, never a value) so the next update's status line shows what to read.
describe('the answer to the download request', () => {
  const reshaped = (shape: (id: string) => { body: string; type: string }): typeof fetch => async (url, init) => {
    const res = await fetch(url, init);
    if (!String(url).endsWith('/api/download/startdownload')) return res;
    const o = (await res.json()) as { DownloadId?: string; ResultCode?: number };
    if (!o.DownloadId) return new Response(JSON.stringify(o), { headers: { 'content-type': 'application/json' } });
    const { body, type } = shape(o.DownloadId);
    return new Response(body, { headers: { 'content-type': type } });
  };
  const via = async (f: typeof fetch) => {
    const c = clock();
    return fetchServiceMinderAppointments(CREDS, { window: WINDOW, days: DAYS, deadline: c.now() + 45_000, pending: null, asOf: RUN_AS_OF }, { baseUrl, now: c.now, sleep: c.sleep, fetch: f });
  };
  const json = 'application/json; charset=utf-8';

  it.each([
    ['camelCase fields', (id: string) => ({ body: JSON.stringify({ resultCode: 0, message: null, downloadId: id }), type: json })],
    ['the id wrapped one level in', (id: string) => ({ body: JSON.stringify({ ResultCode: 0, Data: { DownloadId: id } }), type: json })],
    ['the bare id as a JSON string', (id: string) => ({ body: JSON.stringify(id), type: json })],
    ['the bare id as plain text', (id: string) => ({ body: id, type: 'text/plain' })],
    ['an Id field', (id: string) => ({ body: JSON.stringify({ ResultCode: 0, Id: id }), type: json })],
  ])('%s: the download is used', async (_name, shape) => {
    const o = ok(await via(reshaped(shape)));
    expect(o).toMatchObject({ via: 'download', complete: true, downloadProblem: null });
    expect(calls('/api/download/getdownload')[0]!.body.DownloadId).toBe('DL-1');
  });

  it('an answer with no id and no message: the list is read, and the status says what the answer held (names and types only)', async () => {
    const o = ok(await via(reshaped(() => ({ body: JSON.stringify({ ResultCode: 0, Message: '', Queued: true, Position: 3 }), type: json }))));
    expect(o.via).toBe('query');
    expect(o.downloadProblem?.message).toContain('it sent JSON with ResultCode (number), Queued (boolean), Position (number), Message (empty); ResultCode 0 (application/json)');
  });

  // Production, Dec 11: ResultCode 0, no DownloadId, and a Message that says why. That is ServiceMinder
  // refusing the download in those words (the key and the user id taken out), not an answer to read.
  it('an answer with no id but a message: ServiceMinder refused, in its own words; never the answer\'s shape', async () => {
    const o = ok(await via(reshaped(() => ({ body: JSON.stringify({ ResultCode: 0, Message: `No downloads for ${MOCK_USER_ID} with ${MOCK_API_KEY}`, Queued: true }), type: json }))));
    expect(o.via).toBe('query');
    expect(o.downloadProblem).toEqual({ kind: 'refused', message: 'ServiceMinder refused the download. ServiceMinder said: "No downloads for [user] with [key]".' });
    // A message with no ResultCode at all is the same; one that only says it worked is no refusal.
    const none = ok(await via(reshaped(() => ({ body: JSON.stringify({ message: 'There are already 100 downloads queued.' }), type: json }))));
    expect(none.downloadProblem?.kind).toBe('busy');
    const fine = ok(await via(reshaped(() => ({ body: JSON.stringify({ ResultCode: 0, Message: 'Success', DownloadId: null }), type: json }))));
    expect(fine.downloadProblem?.message).toContain('it sent JSON with ResultCode (number), Message (string), DownloadId (null)');
  });

  it('an answer that is no JSON and no id: says how long it was and what it was labelled, never what it said', async () => {
    const o = ok(await via(reshaped(() => ({ body: '<html>Please sign in</html>', type: 'text/html' }))));
    expect(o.via).toBe('query');
    expect(o.downloadProblem?.message).toContain('it sent text of 27 characters (text/html)');
    expect(o.downloadProblem?.message).not.toContain('sign in');
  });

  it('a camelCase status answer: ready is read in any letter case', async () => {
    const f: typeof fetch = async (url, init) => {
      const res = await fetch(url, init);
      if (!String(url).endsWith('/api/download/downloadstatus')) return res;
      const o = (await res.json()) as Record<string, unknown>;
      return new Response(JSON.stringify(Object.fromEntries(Object.entries(o).map(([k, v]) => [k[0]!.toLowerCase() + k.slice(1), v]))), { headers: { 'content-type': json } });
    };
    const o = ok(await via(f));
    expect(o).toMatchObject({ via: 'download', complete: true });
  });

  it('an error sent in camelCase is still an error', async () => {
    const f: typeof fetch = async (url, init) => {
      if (String(url).endsWith('/api/download/startdownload')) {
        return new Response(JSON.stringify({ resultCode: 1, message: 'The user does not have access to Reports.' }), { headers: { 'content-type': json } });
      }
      return fetch(url, init);
    };
    const o = ok(await via(f));
    expect(o.via).toBe('query');
    expect(o.downloadProblem?.message).toMatch(/Reports/);
  });
});

// What is not a download id is never taken for one: an id the API does not know would be kept and
// asked for on every update, hiding what the answer looked like (review of the first version).
describe('what is taken for a download id', () => {
  const read = (body: string, type = 'application/json') => {
    let json: unknown;
    try {
      json = JSON.parse(body);
    } catch {
      json = undefined;
    }
    return downloadIdOf({ json, text: body, type } as { json: unknown; text: string });
  };
  it.each([
    ['"Success"'], ['"OK"'], ['"Queued"'], ['"The user does not have access to Reports."'], ['0'], ['-1'], ['"-1"'], ['null'], ['[]'], ['true'],
    ['{"ResultCode":0,"Message":null,"DownloadId":null}'],
    ['{"Data":null,"Error":{"Id":1001,"Message":"No access"}}'],
    ['{"ResultCode":0,"DownloadId":null,"Status":{"Id":2,"Name":"Queued"}}'],
    ['{"User":{"Id":77}}'],
    ['{"Data":{"ResultCode":1,"DownloadId":"DL-9"}}'],
  ])('%s: none', (body) => {
    expect(read(body)).toBeNull();
  });
  it.each([['OK'], ['Error:5'], ['Error-5'], ['-1'], ['0'], ['<html>DL-1</html>'], ['ERR_401']])('plain text %s: none', (body) => {
    expect(read(body, 'text/plain')).toBeNull();
  });
  it('a DownloadId one level in wins over an Id at the top', () => {
    expect(read('{"ResultCode":0,"Id":17,"Data":{"DownloadId":"DL-9"}}')).toBe('DL-9');
  });
  it('a null DownloadId falls through to the next spelling', () => {
    expect(read('{"DownloadId":null,"DownloadID":"x-1"}')).toBe('x-1');
  });
  it('ids as ServiceMinder may send them: a GUID, a word with digits, a number', () => {
    expect(read('"3f2504e0-4f89-11d3-9a0c-0305e82c3301"')).toBe('3f2504e0-4f89-11d3-9a0c-0305e82c3301');
    expect(read('DL-17', 'text/plain')).toBe('DL-17');
    expect(read('{"downloadId":"a1b2c3"}')).toBe('a1b2c3');
  });
  it('a long number keeps every digit; a whole number from 1 is an id', () => {
    expect(read('12345678901234567890')).toBe('12345678901234567890');
    expect(read('42')).toBe('42');
    expect(read('{"DownloadId":42}')).toBe('42');
    expect(read('"0042"')).toBe('0042');
    expect(read('{"DownloadId":"000123"}')).toBe('000123');
    expect(read('"000"')).toBeNull();
  });
});

describe('what the status line says an answer looked like', () => {
  it('never a value: names that are no field names, the key and the user id are "a field"', () => {
    const shape = answerShape(
      { json: { [MOCK_API_KEY]: 'invalid', 'John Smith': 1, ResultCode: 0, '5550100199': true, a1b2c3d4e5f6a7b8c9d0: 'x' }, text: '', type: 'application/json; charset=utf-8' },
      CREDS,
    );
    expect(shape).toBe('JSON with a field (string), a field (number), ResultCode (number), a field (boolean), a field (string); ResultCode 0 (application/json)');
    expect(shape).not.toContain(MOCK_API_KEY);
    expect(shape).not.toMatch(/John|Smith|5550100199/);
  });
  it('at most ten filled fields, then the telling empty ones, then how many other empty ones; an odd content type is not printed', () => {
    const json = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`Field${String.fromCharCode(65 + i)}`, i]));
    expect(answerShape({ json, text: '', type: 'application/json' })).toMatch(/FieldJ \(number\) and 2 other empty fields \(application\/json\)$/);
    expect(answerShape({ json: undefined, text: 'abc', type: 'text/html; name="John Smith"' })).toBe('text of 3 characters (text/html)');
    expect(answerShape({ json: undefined, text: 'abc', type: 'John Smith' })).toBe('text of 3 characters (an unknown content type)');
  });
});

describe('a download id the API does not know', () => {
  it('is never kept: the list is read, nothing is kept, and the status says what the answer looked like', async () => {
    const f: typeof fetch = async (url, init) => {
      if (String(url).endsWith('/api/download/startdownload')) {
        await fetch(url, init);
        return new Response(JSON.stringify({ ResultCode: 0, Status: 'Queued', Id: 17 }), { headers: { 'content-type': 'application/json' } });
      }
      return fetch(url, init);
    };
    const c = clock();
    const o = ok(await fetchServiceMinderAppointments(CREDS, { window: WINDOW, days: DAYS, deadline: c.now() + 45_000, pending: null, asOf: RUN_AS_OF }, { baseUrl, now: c.now, sleep: c.sleep, fetch: f }));
    expect(o.via).toBe('query');
    expect(o.pending).toBeNull();
    expect(o.downloadProblem?.message).toContain('did not know the download it had just started');
    expect(o.downloadProblem?.message).toContain('it sent JSON with ResultCode (number), Status (string), Id (number); ResultCode 0 (application/json)');
  });
});

describe('a DownloadId field is taken as ServiceMinder sent it', () => {
  const read = (body: string) => downloadIdOf({ json: JSON.parse(body), text: body });
  it.each([['appointments_20261210.csv'], ['dl:123'], ['XKQZPAB'], ['q8Zr+7/aB1=='], ['{3f2504e0-4f89-11d3-9a0c-0305e82c3301}'], ['000123']])('%s', (id) => {
    expect(read(JSON.stringify({ ResultCode: 0, DownloadId: id }))).toBe(id);
    expect(read(JSON.stringify({ ResultCode: 0, Data: { downloadId: id } }))).toBe(id);
  });
  it.each([['Error'], ['null'], ['OK'], [''], ['two words'], ['-5'], ['0']])('never %j', (id) => {
    expect(read(JSON.stringify({ ResultCode: 0, DownloadId: id }))).toBeNull();
  });
});

describe('a download just started that the status call does not know yet', () => {
  const lagging = (misses: number): typeof fetch => {
    let n = 0;
    return async (url, init) => {
      if (String(url).endsWith('/api/download/downloadstatus') && n++ < misses) {
        return new Response(JSON.stringify({ ResultCode: 5, Message: 'Download not found.' }), { headers: { 'content-type': 'application/json' } });
      }
      return fetch(url, init);
    };
  };
  const via = async (f: typeof fetch) => {
    const c = clock();
    return fetchServiceMinderAppointments(CREDS, { window: WINDOW, days: DAYS, deadline: c.now() + 45_000, pending: null, asOf: RUN_AS_OF }, { baseUrl, now: c.now, sleep: c.sleep, fetch: f });
  };
  it('"not found" on the first looks is waited out: the download is used', async () => {
    const o = ok(await via(lagging(2)));
    expect(o).toMatchObject({ via: 'download', complete: true, downloadProblem: null });
  });
  it('an id from a DownloadId field still not known after the wait: kept for the next update, as before', async () => {
    const o = ok(await via(lagging(1000)));
    expect(o.via).toBe('query');
    expect(o.pending).toMatchObject({ id: 'DL-1' });
    expect(o.downloadProblem?.message).not.toContain('did not know');
  });
});

// Production, Dec 11: ServiceMinder answered the download request with what looks like the request
// itself (28 fields, the first ones empty filters) and no id. The status line must show what the
// answer holds, not the first empty filters: the filled fields, the empty ones that say most, and
// ServiceMinder's own result code and words.
describe('an answer that echoes the request back', () => {
  const echo = {
    CreatedFrom: null, CreatedThrough: null, UpdatedFrom: null, UpdatedThrough: null, DateFrom: null, DateThrough: null,
    CompletedBefore: null, CompletedAfter: null, Contacts: null, Invoices: null, InvoiceLines: null, Proposals: null,
    Appointments: { ScheduledFrom: '2026-11-25', ScheduledThrough: '2027-06-10', IncludeCustomFields: true },
    Kind: 'appointments', DownloadId: null, UserId: Number(MOCK_USER_ID) || 50001, ApiKey: MOCK_API_KEY,
    ResultCode: 0, Message: `The user ${MOCK_USER_ID} cannot download appointments with key ${MOCK_API_KEY}.`,
  };
  it('shows the filled fields first, the empty DownloadId, and what ServiceMinder said (no key, no user id)', () => {
    const shape = answerShape({ json: echo, text: '', type: 'application/json' }, CREDS);
    expect(shape).toMatch(/^JSON with Appointments \(object\), Kind \(string\), UserId \(number\), ApiKey \(string\), ResultCode \(number\), Message \(string\), DownloadId \(null\) and 12 other empty fields; ResultCode 0, Message "The user \[user\] cannot download appointments with key \[key\]\." \(application\/json\)$/);
    expect(shape).not.toContain(MOCK_API_KEY);
  });
});

// Production, Dec 11: the owner had saved a number found somewhere in ServiceMinder as the user id.
// Every download request came back HTTP 200 with the request echoed, ResultCode 0, Message "UserId not
// valid" and no DownloadId, so every update read the appointment list (no Notes, Parts, Timeframe or
// the business's own questions). That is a user id ServiceMinder does not know: said so, with what to do.
describe('a user id ServiceMinder does not know', () => {
  const echoing = () => mock.set({ scenario: { unknownUserEcho: true } });
  const UNKNOWN = { apiKey: MOCK_API_KEY, userId: '51515' };

  it('the echoed answer is ServiceMinder refusing the user id: type the email of a user who can see Reports, Save, Test connection, then Turn on automatic updates', async () => {
    echoing();
    const o = ok((await run({ creds: UNKNOWN })).out);
    expect(o.via).toBe('query');
    expect(o.downloadProblem?.kind).toBe('bad_user');
    const words = o.downloadProblem!.message;
    expect(words).toBe(`${BAD_USER_WORDS} ServiceMinder said: "UserId not valid".`);
    expect(words).toMatch(/did not accept the user id/);
    expect(words).toMatch(/type the email of a ServiceMinder user who can see Reports/);
    // Saving turns automatic updates off until a test works: the words end with turning them back on,
    // or an owner who follows them exactly gets no updates at all.
    expect(words).toMatch(/tap Save, then Test connection, then Turn on automatic updates \(saving turns them off\)\./);
    // The words go after "the download could not be used, so Koala read its appointment list instead:"
    // in the status line: they do not say it again, and they end as a sentence.
    expect(words).not.toMatch(/could not be used/);
    expect(words).toMatch(/ServiceMinder said: "UserId not valid"\.$/);
    // Not the answer's shape, never the key (the answer echoed it) or the user id.
    expect(words).not.toMatch(/it sent JSON|ApiKey|Appointments \(object\)/);
    expect(words).not.toContain(MOCK_API_KEY);
    expect(words).not.toContain('51515');
    // Asked once: the download is not asked for again in the same run, nothing is kept.
    expect(calls('/api/download/startdownload')).toHaveLength(1);
    expect(calls('/api/download/downloadstatus')).toHaveLength(0);
    expect(o.pending).toBeNull();
  });

  it('the same words when ServiceMinder sends them with a ResultCode that says it failed', async () => {
    const f: typeof fetch = async (url, init) =>
      String(url).endsWith('/api/download/startdownload')
        ? new Response(JSON.stringify({ ResultCode: 1, Message: 'UserId not valid' }), { headers: { 'content-type': 'application/json' } })
        : fetch(url, init);
    const c = clock();
    const o = ok(await fetchServiceMinderAppointments(CREDS, { window: WINDOW, days: DAYS, deadline: c.now() + 45_000, pending: null, asOf: RUN_AS_OF }, { baseUrl, now: c.now, sleep: c.sleep, fetch: f }));
    expect(o.downloadProblem?.kind).toBe('bad_user');
  });

  it('a user ServiceMinder knows who cannot see Reports is still that (not the user id)', async () => {
    echoing();
    const o = ok((await run({ creds: { apiKey: MOCK_API_KEY, userId: '4243' } })).out);
    expect(o.downloadProblem?.kind).toBe('no_reports_access');
  });

  it('the known user with Reports: the download, as before', async () => {
    echoing();
    expect(ok((await run()).out)).toMatchObject({ via: 'download', downloadProblem: null });
  });

  it('with the appointment list down too: the user id is what is said, not the list', async () => {
    echoing();
    mock.set({ scenario: { queryDown: true } });
    const o = (await run({ creds: UNKNOWN })).out;
    expect(o).toMatchObject({ ok: false, error: { kind: 'bad_user' } });
  });

  it('a later page refused the same way: the pages before it are used', async () => {
    mock.set({ scenario: { pageSize: 3 } });
    let n = 0;
    const f: typeof fetch = async (url, init) => {
      if (String(url).endsWith('/api/download/startdownload') && n++ === 1) {
        return new Response(JSON.stringify({ ResultCode: 0, Message: 'UserId not valid', DownloadId: null }), { headers: { 'content-type': 'application/json' } });
      }
      return fetch(url, init);
    };
    const c = clock();
    const o = ok(await fetchServiceMinderAppointments(CREDS, { window: WINDOW, days: DAYS, deadline: c.now() + 45_000, pending: null, asOf: RUN_AS_OF }, { baseUrl, pageRecords: 3, now: c.now, sleep: c.sleep, fetch: f }));
    expect(o).toMatchObject({ via: 'download', pages: 1, complete: true, ids: { from: 0, to: 90003 } });
    expect(o.incomplete).toMatch(/^ServiceMinder refused page 2 of the download: ServiceMinder did not accept the user id/);
  });
});

// /api/user/all: the account's staff users, for saving the connection with a user's email.
describe('the users (fetchServiceMinderUsers)', () => {
  const users = (apiKey = MOCK_API_KEY, f?: typeof fetch) => fetchServiceMinderUsers(apiKey, { baseUrl, ...(f ? { fetch: f } : {}) });
  const answering = (body: unknown, type = 'application/json'): typeof fetch => async (url, init) =>
    String(url).endsWith('/api/user/all') ? new Response(typeof body === 'string' ? body : JSON.stringify(body), { headers: { 'content-type': type } }) : fetch(url, init);

  it('every user, active or not: the id, the email and whether active, never a name; the key sent in the body only', async () => {
    const o = await users();
    expect(o).toEqual({
      ok: true,
      users: [
        { id: 4242, email: 'owner@example.com', active: true },
        { id: 4243, email: 'Office.Desk@Example.com', active: true },
        { id: 4250, email: 'former.tech@example.com', active: false },
      ],
    });
    expect(JSON.stringify(o)).not.toMatch(new RegExp(MOCK_USERS.map((u) => u.Name).join('|')));
    expect(calls('/api/user/all')).toEqual([{ path: '/api/user/all', rightKey: true, body: {} }]);
  });

  it('read in any letter case, as Matches, Users or Items; an id as digits; one with no id left out; no Active is not inactive', async () => {
    const o = await users(MOCK_API_KEY, answering({ resultCode: 0, users: [{ id: '17', email: ' a@example.com ', active: true }, { ID: 18, EMAIL: null, ACTIVE: false }, { Email: 'no-id@example.com', Active: true }, { Id: 19, Email: 'b@example.com' }] }));
    expect(o).toEqual({ ok: true, users: [{ id: 17, email: 'a@example.com', active: true }, { id: 18, email: null, active: false }, { id: 19, email: 'b@example.com', active: true }] });
    expect(await users(MOCK_API_KEY, answering({ Items: [{ Id: 5, Email: 'c@example.com', Active: 'false' }] }))).toEqual({ ok: true, users: [{ id: 5, email: 'c@example.com', active: false }] });
  });

  it('a wrong key, ServiceMinder down, a ResultCode that says it failed: errors in plain words, never the key, never "tries again"', async () => {
    const wrong = await users('sm-wrong-key-9999');
    expect(wrong).toMatchObject({ ok: false, error: { kind: 'bad_key' } });
    expect(JSON.stringify(wrong)).not.toContain('9999');
    mock.set({ scenario: { down: true } });
    const down = await users();
    expect(down).toMatchObject({ ok: false, error: { kind: 'unavailable', message: 'ServiceMinder is having trouble right now (HTTP 503).' } });
    mock.set({ scenario: { down: false } });
    const refused = await users(MOCK_API_KEY, answering({ ResultCode: 1, Message: `This key (${MOCK_API_KEY}) cannot list users.` }));
    expect(refused).toEqual({ ok: false, error: { kind: 'refused', message: 'ServiceMinder refused the list of users. ServiceMinder said: "This key ([key]) cannot list users."' } });
    const nothing = await fetchServiceMinderUsers(MOCK_API_KEY, { baseUrl: 'http://127.0.0.1:1' });
    expect(nothing).toMatchObject({ ok: false, error: { kind: 'unavailable', message: 'ServiceMinder could not be reached.' } });
  });

  it('an answer that holds no list of users, or a list with no user in it: not read, said with its shape', async () => {
    const odd = await users(MOCK_API_KEY, answering({ ResultCode: 0, Matches: null, Name: 'Pat Example' }));
    expect(odd).toMatchObject({ ok: false, error: { kind: 'unavailable' } });
    if (!odd.ok) {
      expect(odd.error.message).toBe("ServiceMinder's answer to the list of users could not be read (not what its API sends: it sent JSON with ResultCode (number), Name (string) and 1 other empty field; ResultCode 0 (application/json)).");
      expect(odd.error.message).not.toContain('Pat');
    }
    expect(await users(MOCK_API_KEY, answering('<html>Sign in</html>', 'text/html'))).toMatchObject({ ok: false, error: { kind: 'unavailable' } });
    expect(await users(MOCK_API_KEY, answering({ ResultCode: 0, Matches: [] }))).toMatchObject({ ok: false, error: { kind: 'refused', message: 'ServiceMinder sent no users for this key.' } });
  });
});

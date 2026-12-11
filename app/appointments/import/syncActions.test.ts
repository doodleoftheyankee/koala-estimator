// The automatic-update actions: only the owner saves, replaces, tests and disconnects the
// ServiceMinder key and turns automatic updates on or off; the owner and the office run Sync now and
// choose for new names; nobody else does anything. The key is sealed before it leaves the server for
// the database, and no answer carries it back (only its last 4 characters). The user box takes the
// user's email (the id of the active ServiceMinder user with it is saved, never the email) or their id,
// checked against ServiceMinder's users (the stand-in, tests/mocks/serviceminder.mjs, on a free port).
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createServiceMinderMock, MOCK_USERS } from '@/tests/mocks/serviceminder.mjs';

vi.mock('server-only', () => ({}));
const state = vi.hoisted(() => ({
  session: { state: 'ok' } as unknown,
  rpcs: [] as Array<{ fn: string; args: Record<string, unknown> | undefined }>,
  rpcError: null as null | { message: string; code?: string },
  upserts: [] as Array<{ table: string; rows: unknown }>,
  runs: [] as string[],
  runOutcome: { ran: true, status: 'ok', result: { status: 'ok', counts: { row_count: 10, added: 1, updated: 2, unchanged: 7, removed: 0, cancelled: 0, problems: 0 }, needs_choice: { services: [], people: [] }, error: null } } as unknown,
  tests: 0,
  revalidated: [] as string[],
  syncStatus: null as null | { connected: boolean; autoSync: boolean; runningSince: string | null },
}));
vi.mock('next/cache', () => ({ revalidatePath: (p: string) => void state.revalidated.push(p) }));
vi.mock('@/lib/server/auth', () => ({
  getSessionState: async () => state.session,
  getSessionProfile: async () => {
    const s = state.session as { state: string; profile?: unknown };
    return s.state === 'ok' ? s.profile : null;
  },
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    rpc: async (fn: string, args?: Record<string, unknown>) => {
      state.rpcs.push({ fn, args });
      return { data: null, error: state.rpcError };
    },
    from: (table: string) => ({
      upsert: (rows: Array<{ name: string }>) => {
        state.upserts.push({ table, rows });
        return { select: async () => ({ data: rows.map((r) => ({ name: r.name })), error: null }) };
      },
    }),
  }),
}));
vi.mock('@/lib/appointments/sync/server', () => ({
  productionSyncDeps: () => ({}),
  loadSyncStatus: async () => ({ status: state.syncStatus, error: state.syncStatus ? null : 'not read' }),
}));
vi.mock('@/lib/appointments/sync/run', () => ({
  runServiceMinderSync: async (trigger: string, _deps: unknown, claim?: readonly number[]) => {
    state.runs.push(claim ? `${trigger} (${claim.join(', ')})` : trigger);
    return state.runOutcome;
  },
  testServiceMinderConnection: async () => {
    state.tests += 1;
    return { ok: true, window: { start: '2026-12-03', end: '2027-01-31' }, preview: {}, via: 'download', complete: true, part: false, incomplete: null, downloadProblem: null, missingColumns: [], missingQuestions: [], needsChoice: { services: [], people: [] }, empty: null };
  },
}));

const { disconnectServiceMinder, saveServiceMinderConnection, saveServiceMinderConnectionForm, saveSyncChoices, setAutomaticUpdates, syncNow, testServiceMinderConnectionNow } = await import('./syncActions');
const { openApiKey, SEALED_SHAPE } = await import('@/lib/appointments/sync/sealKey');

const SECRET = 'actions-test-secret-0123456789abcdefghijkl';
const KEY = 'sm-live-looking-key-0000-1111-WXYZ';

// ServiceMinder's users, for the user box: the stand-in, with this key.
const mock = createServiceMinderMock();
let server: http.Server;
beforeAll(async () => {
  server = http.createServer((req, res) => {
    if (!mock.handle(req, res)) res.writeHead(404).end();
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  process.env.SERVICEMINDER_API_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  delete process.env.SERVICEMINDER_API_URL;
  await new Promise<void>((ok) => server.close(() => ok()));
});
/** Every look at ServiceMinder's users. */
const lookups = () => mock.state.calls.filter((c) => c.path === '/api/user/all');
const as = (role: string) => {
  state.session = { state: 'ok', profile: { userId: '00000000-0000-0000-0000-00000000a001', email: null, role, fullName: 'Someone', pinLogin: false } };
};
const form = (o: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(o)) fd.set(k, v);
  return fd;
};

beforeEach(() => {
  mock.reset();
  mock.set({ apiKey: KEY });
  state.rpcs = [];
  state.rpcError = null;
  state.upserts = [];
  state.runs = [];
  state.tests = 0;
  state.revalidated = [];
  process.env.SERVICEMINDER_KEY_SECRET = SECRET;
  process.env.VERCEL_ENV = 'production';
  as('owner');
});
afterAll(() => {
  delete process.env.VERCEL_ENV;
});

describe('saving the key', () => {
  it('is the owner\'s alone', async () => {
    for (const role of ['office', 'estimator', 'crew']) {
      as(role);
      const r = await saveServiceMinderConnection(form({ apiKey: KEY, userId: '4242' }));
      expect(r).toMatchObject({ ok: false, error: 'Only the owner can connect ServiceMinder.' });
    }
    state.session = { state: 'signed_out' };
    expect(await saveServiceMinderConnection(form({ apiKey: KEY, userId: '4242' }))).toMatchObject({ ok: false });
    expect(state.rpcs).toEqual([]);
    // Nobody else's Save asks ServiceMinder anything with the key typed.
    expect(lookups()).toEqual([]);
  });

  it('seals the key before it goes to the database, and answers only its last 4 characters', async () => {
    const r = await saveServiceMinderConnection(form({ apiKey: `  ${KEY} `, userId: ' 4242 ' }));
    expect(r).toMatchObject({ ok: true, message: 'Saved the key ending in WXYZ. Now test the connection.' });
    expect(JSON.stringify(r)).not.toContain(KEY);
    expect(state.rpcs).toHaveLength(1);
    const { fn, args } = state.rpcs[0]!;
    expect(fn).toBe('serviceminder_save_connection');
    expect(args!.p_sealed).toMatch(SEALED_SHAPE);
    expect(String(args!.p_sealed)).not.toContain(KEY);
    expect(openApiKey(String(args!.p_sealed), SECRET)).toBe(KEY);
    expect(args!.p_last4).toBe('WXYZ');
    expect(args!.p_user_id).toBe('4242');
    // The id was checked against ServiceMinder's users, with the key being saved.
    expect(lookups()).toEqual([{ path: '/api/user/all', rightKey: true, body: {} }]);
  });

  it('cannot be saved without the server\'s secret', async () => {
    delete process.env.SERVICEMINDER_KEY_SECRET;
    const r = await saveServiceMinderConnection(form({ apiKey: KEY, userId: '4242' }));
    expect(r).toMatchObject({ ok: false });
    if (!r.ok) expect(r.error).toMatch(/SERVICEMINDER_KEY_SECRET is not set/);
    expect(state.rpcs).toEqual([]);
  });

  it('says what is wrong with what was typed', async () => {
    const r1 = await saveServiceMinderConnection(form({ apiKey: 'short', userId: '4242' }));
    expect(r1.ok).toBe(false);
    const r2 = await saveServiceMinderConnection(form({ apiKey: 'has a space in it', userId: '4242' }));
    expect(r2).toMatchObject({ ok: false });
    const r3 = await saveServiceMinderConnection(form({ apiKey: KEY, userId: '' }));
    expect(r3).toMatchObject({ ok: false });
    // Neither an email nor a user id (a whole number from 1).
    for (const userId of ['not a user id!', 'owner', 'owner@', '0', '12.5', '-4242', '99999999999']) {
      expect(await saveServiceMinderConnection(form({ apiKey: KEY, userId }))).toMatchObject({
        ok: false,
        error: 'Type the email of the ServiceMinder user the downloads run as (a user who can see Reports, e.g. the owner), or their user id: a whole number.',
      });
    }
    expect(state.rpcs).toEqual([]);
    expect(lookups()).toEqual([]);
  });

  // A Save tapped before the page's JavaScript loaded posts the form to this action (useActionState):
  // the same checks and the same answer, which the page comes back with.
  it("the form's own action (a Save before the page's JavaScript loaded) saves the same way, and is the owner's alone", async () => {
    const r = await saveServiceMinderConnectionForm(null, form({ apiKey: KEY, userId: '4242' }));
    expect(r).toMatchObject({ ok: true, message: 'Saved the key ending in WXYZ. Now test the connection.' });
    expect(JSON.stringify(r)).not.toContain(KEY);
    expect(openApiKey(String(state.rpcs[0]!.args!.p_sealed), SECRET)).toBe(KEY);
    as('office');
    expect(await saveServiceMinderConnectionForm(r, form({ apiKey: KEY, userId: '4242' }))).toMatchObject({ ok: false, error: 'Only the owner can connect ServiceMinder.' });
    expect(state.rpcs).toHaveLength(1);
  });

  it('the database refusing the role is the owner-only answer', async () => {
    state.rpcError = { message: 'only the owner connects ServiceMinder', code: '42501' };
    expect(await saveServiceMinderConnection(form({ apiKey: KEY, userId: '4242' }))).toMatchObject({ ok: false, error: 'Only the owner can connect ServiceMinder.' });
  });
});

// Production, Dec 11: the owner saved a number found somewhere in ServiceMinder ("51515"), which
// ServiceMinder does not know as a user, so no download could run. The user box takes the user's
// email: Koala asks ServiceMinder for its users (with the key being saved, before it is sealed) and
// saves the id of the active user with that email. Only the id is stored; the email is never stored,
// logged or put in an answer.
describe('the ServiceMinder user: an email or an id', () => {
  const save = (userId: string) => saveServiceMinderConnection(form({ apiKey: KEY, userId }));
  const savedUser = () => state.rpcs.map((r) => r.args!.p_user_id);

  it("an email: the id of the active user with that email is saved, in any letter case, and never the email", async () => {
    const r = await save('  OWNER@Example.com ');
    expect(r).toMatchObject({ ok: true, message: 'Saved the key ending in WXYZ, as ServiceMinder user 4242 (the active user with that email). Now test the connection.' });
    expect(savedUser()).toEqual(['4242']);
    expect(await save('office.desk@example.com')).toMatchObject({ ok: true, message: expect.stringContaining('as ServiceMinder user 4243') });
    expect(savedUser()).toEqual(['4242', '4243']);
    const everything = JSON.stringify([r, state.rpcs]);
    expect(everything).not.toMatch(/example\.com/i);
    expect(everything).not.toContain(KEY);
    expect(everything).not.toMatch(new RegExp(MOCK_USERS.map((u) => u.Name).join('|')));
    expect(lookups().every((c) => c.rightKey)).toBe(true);
  });

  it('an email no active user has (none, or a user no longer active): refused in plain words, nothing saved', async () => {
    for (const email of ['nobody@example.com', 'former.tech@example.com']) {
      expect(await save(email)).toMatchObject({
        ok: false,
        error: 'ServiceMinder has no active user with that email. Check it in ServiceMinder (Control Panel, Users), or type the user id instead. Nothing was saved.',
      });
    }
    expect(state.rpcs).toEqual([]);
  });

  it('an email two active users have: refused, the user id asked for, nothing saved', async () => {
    mock.set({ users: [...MOCK_USERS, { Id: 4260, Email: 'owner@EXAMPLE.com', Name: 'Kim Duplicate', Active: true, ServiceAgentId: null, Role: 'Office' }] });
    expect(await save('owner@example.com')).toMatchObject({
      ok: false,
      error: 'More than one active ServiceMinder user has that email, so Koala cannot tell which: type the user id (a whole number) instead. Nothing was saved.',
    });
    expect(state.rpcs).toEqual([]);
  });

  it("an email when ServiceMinder's users cannot be had: refused (there is no id to save), with why", async () => {
    mock.set({ scenario: { down: true } });
    expect(await save('owner@example.com')).toMatchObject({
      ok: false,
      error: "Koala could not look up that email in ServiceMinder, so nothing was saved: ServiceMinder is having trouble right now (HTTP 503). Try again in a minute, or type the user id (a whole number) instead.",
    });
    mock.set({ scenario: { down: false }, apiKey: 'sm-another-key-0000' });
    const wrong = await save('owner@example.com');
    expect(wrong).toMatchObject({
      ok: false,
      error: 'Koala could not look up that email in ServiceMinder, so nothing was saved: ServiceMinder did not accept the API key. Check it in ServiceMinder (Control Panel, API Keys) and paste it again. ServiceMinder said: "Invalid API key."',
    });
    expect(JSON.stringify(wrong)).not.toContain(KEY);
    expect(state.rpcs).toEqual([]);
  });

  it("an id that is not an active user's: refused, the email asked for, nothing saved", async () => {
    expect(await save('51515')).toMatchObject({ ok: false, error: 'ServiceMinder has no active user with id 51515: type the user\'s email instead. Nothing was saved.' });
    expect(await save('4250')).toMatchObject({ ok: false, error: 'ServiceMinder has no active user with id 4250: type the user\'s email instead. Nothing was saved.' });
    expect(state.rpcs).toEqual([]);
  });

  it("an id when ServiceMinder's users cannot be had (down, the key not accepted for it, an answer that cannot be read): saved as before, nothing more said", async () => {
    for (const scenario of [{ down: true }, { notJson: true }]) {
      mock.reset();
      mock.set({ apiKey: KEY, scenario });
      expect(await save('51515')).toEqual({ ok: true, message: 'Saved the key ending in WXYZ. Now test the connection.', at: expect.any(Number) });
    }
    // ServiceMinder not accepting the key for its users (a key it may still accept for the downloads):
    // saved as before too; Test connection says what the key does.
    mock.reset();
    expect(await save('4242')).toMatchObject({ ok: true, message: 'Saved the key ending in WXYZ. Now test the connection.' });
    expect(savedUser()).toEqual(['51515', '51515', '4242']);
  });

  it('an id with leading zeros is the same user', async () => {
    expect(await save('004242')).toMatchObject({ ok: true });
    expect(savedUser()).toEqual(['4242']);
  });
});

describe('disconnecting, testing, turning on and off: the owner only', () => {
  it('refuses everyone else', async () => {
    for (const role of ['office', 'estimator', 'crew']) {
      as(role);
      expect((await disconnectServiceMinder()).ok).toBe(false);
      expect((await testServiceMinderConnectionNow()).ok).toBe(false);
      expect((await setAutomaticUpdates(true)).ok).toBe(false);
    }
    expect(state.rpcs).toEqual([]);
    expect(state.tests).toBe(0);
    expect(state.runs).toEqual([]);
  });

  it('the owner disconnects and tests', async () => {
    expect(await disconnectServiceMinder()).toMatchObject({ ok: true });
    expect(state.rpcs.map((r) => r.fn)).toEqual(['serviceminder_disconnect']);
    expect(await testServiceMinderConnectionNow()).toMatchObject({ ok: true, test: { via: 'download' } });
    expect(state.tests).toBe(1);
  });

  it('turning on runs the first update right away; before a test it is refused in words', async () => {
    const r = await setAutomaticUpdates(true);
    expect(r).toMatchObject({ ok: true, message: 'Automatic updates are on. Updated from ServiceMinder: 1 added · 2 updated · 7 unchanged · 0 removed.' });
    expect(state.rpcs).toEqual([{ fn: 'appointment_sync_set_auto', args: { p_on: true } }]);
    // Right away, whatever ran a moment ago (the owner just tested): not Sync now's minute.
    expect(state.runs).toEqual(['now (0, 0, 300)']);
    state.rpcError = { message: 'test the connection first', code: '22023' };
    expect(await setAutomaticUpdates(true)).toMatchObject({ ok: false, error: expect.stringMatching(/^Test the connection first/) });
  });

  it('turning off runs nothing', async () => {
    expect(await setAutomaticUpdates(false)).toMatchObject({ ok: true });
    expect(state.runs).toEqual([]);
  });
});

describe('Sync now and the choices: the owner and the office', () => {
  it('Sync now runs an update for the office, and says what it did', async () => {
    as('office');
    expect(await syncNow()).toMatchObject({ ok: true, message: 'Updated from ServiceMinder: 1 added · 2 updated · 7 unchanged · 0 removed.' });
    expect(state.runs).toEqual(['now']);
    expect(state.revalidated).toContain('/appointments');
  });

  it('says what the proposals did, and when they were left to the next update', async () => {
    const base = state.runOutcome as Record<string, unknown>;
    const counts = { listed: 4, added: 4, changed: 0, unchanged: 0, linked: 1, possible: 2, details: 4, details_left: 0 };
    try {
      state.runOutcome = { ...base, proposals: { ran: true, result: { status: 'ok', counts, error: null } } };
      expect(await syncNow()).toMatchObject({ ok: true, message: expect.stringContaining('Proposals: 4 new, 0 changed, 2 to choose on their jobs.') });
      state.runOutcome = { ...base, proposals: { ran: false, why: 'busy' } };
      expect(await syncNow()).toMatchObject({ ok: true, message: expect.stringContaining('The proposals were not read this time: another update is still reading them.') });
      state.runOutcome = { ...base, proposals: { ran: false, why: 'no_time' } };
      expect(await syncNow()).toMatchObject({ ok: true, message: expect.stringContaining('The proposals were not read this time: the appointments took most of the time. They come with the next update.') });
    } finally {
      state.runOutcome = base;
    }
  });

  it('says when an update is already running or automatic updates are off', async () => {
    state.runOutcome = { ran: false };
    expect(await syncNow()).toMatchObject({ ok: false, error: expect.stringMatching(/already running, one ran less than a minute ago, or automatic updates are off/) });
    state.runOutcome = { ran: true, status: 'failed', result: { status: 'failed', error: 'ServiceMinder could not be reached. Koala tries again later.', counts: null, needs_choice: null } };
    expect(await syncNow()).toMatchObject({ ok: false, error: 'ServiceMinder could not be reached. Koala tries again later.' });
  });

  it('an estimator or a crew cannot', async () => {
    for (const role of ['estimator', 'crew']) {
      as(role);
      expect((await syncNow()).ok).toBe(false);
      expect((await saveSyncChoices(form({ choices: JSON.stringify({ services: { 'Attic Plus': 'install' } }) }))).ok).toBe(false);
    }
    expect(state.runs).toEqual([]);
    expect(state.upserts).toEqual([]);
  });

  it('saves the office\'s choices with its own session (not on the team is a choice too), then updates', async () => {
    as('office');
    state.runOutcome = { ran: true, status: 'ok', result: { status: 'ok', counts: { row_count: 10, added: 0, updated: 2, unchanged: 8, removed: 0, cancelled: 0, problems: 0 }, needs_choice: { services: [], people: [] }, error: null } };
    const r = await saveSyncChoices(form({ choices: JSON.stringify({ services: { 'Attic Plus': 'install' }, people: { 'Jordan Placeholder': null } }) }));
    expect(r).toMatchObject({ ok: true, message: 'Saved your choice for 2 names. Updated from ServiceMinder: 0 added · 2 updated · 8 unchanged · 0 removed.' });
    expect(state.upserts).toEqual([
      { table: 'appointment_service_kinds', rows: [{ name: 'Attic Plus', kind: 'install' }] },
      { table: 'appointment_people', rows: [{ name: 'Jordan Placeholder', profile_id: null }] },
    ]);
    // Right away, though the update that listed the names ran a moment ago (Sync now's minute is for
    // someone tapping again and again); still one at a time.
    expect(state.runs).toEqual(['now (0, 0, 300)']);
  });

  it('says when the choices apply when no update could run: one already running, or automatic updates off', async () => {
    as('office');
    const choose = () => saveSyncChoices(form({ choices: JSON.stringify({ services: { 'Attic Plus': 'install' } }) }));
    state.runOutcome = { ran: false };
    state.syncStatus = { connected: true, autoSync: true, runningSince: '2026-12-03T15:39:50Z' };
    expect(await choose()).toMatchObject({
      ok: true,
      message: 'Saved your choice for that name. An update was already running and may have read the choices before you saved: if the name still waits for a choice in a minute, tap Sync now.',
    });
    state.syncStatus = { connected: true, autoSync: false, runningSince: null };
    expect(await choose()).toMatchObject({ ok: true, message: 'Saved your choice for that name. Automatic updates are off, so the next import of a download by hand applies it.' });
    state.syncStatus = null;
    expect(await choose()).toMatchObject({ ok: true, message: 'Saved your choice for that name. The next update applies it; tap Sync now in a minute to apply it sooner.' });
    state.runOutcome = { ran: true, status: 'ok', result: { status: 'ok', counts: { row_count: 10, added: 1, updated: 2, unchanged: 7, removed: 0, cancelled: 0, problems: 0 }, needs_choice: { services: [], people: [] }, error: null } };
  });

  it('refuses a kind that is not one', async () => {
    expect(await saveSyncChoices(form({ choices: JSON.stringify({ services: { 'Attic Plus': 'roofing' } }) }))).toMatchObject({ ok: false });
    expect(state.upserts).toEqual([]);
  });
});

// A preview deployment shares the production database (and, if it is given one, a secret): it never
// saves, tests, switches or disconnects the live key and never runs an update. The choices are the
// import's too, so they are saved; the live app's next update applies them.
describe('on a preview deployment', () => {
  it('the owner cannot save, test, switch or disconnect, and nobody runs Sync now', async () => {
    process.env.VERCEL_ENV = 'preview';
    const answers = [
      await saveServiceMinderConnection(form({ apiKey: KEY, userId: '4242' })),
      await disconnectServiceMinder(),
      await testServiceMinderConnectionNow(),
      await setAutomaticUpdates(true),
      await setAutomaticUpdates(false),
      await syncNow(),
    ];
    as('office');
    answers.push(await syncNow());
    for (const a of answers) expect(a).toMatchObject({ ok: false, error: expect.stringMatching(/only on the live app/) });
    expect(state.rpcs).toEqual([]);
    expect(lookups()).toEqual([]);
    expect(state.tests).toBe(0);
    expect(state.runs).toEqual([]);
  });

  it("the office's choices are saved, and no update runs", async () => {
    process.env.VERCEL_ENV = 'preview';
    as('office');
    const r = await saveSyncChoices(form({ choices: JSON.stringify({ services: { 'Attic Plus': 'install' } }) }));
    expect(r).toMatchObject({ ok: true, message: 'Saved your choice for that name. The next update on the live app applies it.' });
    expect(state.upserts).toHaveLength(1);
    expect(state.runs).toEqual([]);
  });
});

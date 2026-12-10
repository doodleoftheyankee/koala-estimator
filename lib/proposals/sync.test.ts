// The proposals part of an update, against the ServiceMinder stand-in and an in-memory store: the
// first read is full (every open proposal, every one changed or accepted in the last 180 days), then
// only what changed since the last complete read (less an overlap); the lines come from each
// proposal's details, at most a few a run, the accepted proposals of booked jobs first; the owner's
// sample is saved at 4,510.00; a failure is recorded in plain words and never throws, and an update
// that starts on its own waits after one. In the whole update: the proposals run after the
// appointments, while the lock is held, and a proposals failure never fails the appointments.
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createServiceMinderMock, MOCK_API_KEY, MOCK_USER_ID } from '@/tests/mocks/serviceminder.mjs';
import { SAMPLE_LINES, SAMPLE_PROPOSAL, smLine, smProposal } from './__fixtures__/proposals';
import type { NormalizedProposal } from './normalize';

vi.mock('server-only', () => ({}));
const { runProposalsStep, previewProposals, readMode, wallTime, backoffMs, PROPOSALS_BUDGET_MS } = await import('./sync');
const { runServiceMinderSync, testServiceMinderConnection, RUN_LIMIT_MS } = await import('@/lib/appointments/sync/run');
const { sealApiKey } = await import('@/lib/appointments/sync/sealKey');
type Store = import('./sync').ProposalStore;
type State = import('./sync').ProposalSyncState;
type Result = import('./sync').ProposalRunResult;

const NY = 'America/New_York';
// Today is December 8th, 2026 (10 AM in New York).
const NOW = new Date('2026-12-08T15:00:00Z');
const AS_OF = '2026-12-08T15:00:00.000Z';
const SAVED_AT = '2026-12-01T14:30:00.123456+00:00';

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

/** Five proposals: the sample (accepted, a booked job's customer), two open, two accepted elsewhere. */
const FIVE = [
  SAMPLE_PROPOSAL,
  smProposal({ id: 70002, contactId: 601, date: '2026-12-02', lines: [smLine(0, 'Cellulose', 1900, 'Attic 800SQFT')] }),
  smProposal({ id: 70003, contactId: 602, accepted: '2026-11-30', lines: [smLine(0, 'Fiberglass', 1500, 'Attic 600SQFT')] }),
  smProposal({ id: 70004, contactId: 603, date: '2026-12-04', lines: [smLine(0, 'Batts', 800, 'Garage 300SQFT')] }),
  smProposal({ id: 70005, contactId: 604, accepted: '2026-12-01', lines: [smLine(0, 'Spray Foam Walls', 2200, 'Basement walls 400SQFT')] }),
];

interface Stored {
  head_hash: string;
  lines_read: boolean;
  is_open: boolean;
  total: number | null;
  /** As serviceminder_proposals: details refused (how many times in a row, when last), gone, when last sent. */
  refusals?: number;
  refused_at?: string | null;
  gone?: boolean;
  seen?: number;
  accepted_on?: string | null;
  /** When the lines were last read (serviceminder_proposals.details_at). */
  details_at?: string | null;
}

interface Fake extends Store {
  state: State | null;
  stored: Map<number, Stored>;
  /** Each proposal as Koala keeps it (its head, no lines): what loadUnread gives back. */
  heads: Map<number, NormalizedProposal>;
  applied: Array<{ run: string; proposals: readonly NormalizedProposal[]; meta: import('./sync').ApplyMeta }>;
  finished: Array<{ run: string; result: Result }>;
  applyFails: boolean;
  /** Whether the proposals' lock is free for the update (serviceminder_proposals_claim). */
  claimOk: boolean;
  log: string[];
  /** Where each booking came from, as serviceminder_roots_apply keeps it (by ServiceMinder appointment Id). */
  roots: Map<string, number | null>;
  /** The appointments Koala has (their ServiceMinder Ids): only those get a root. */
  appointments: Set<string>;
  /** The roots live jobs' bookings hold (serviceminder_roots_to_read is these less the proposals Koala has). */
  liveRoots: () => number[];
  rootRefusals: Map<number, { refusals: number; refused_at: string }>;
  rootsFail: boolean;
}

function fakeStore(log: string[] = []): Fake {
  const f: Fake = {
    state: null,
    stored: new Map(),
    heads: new Map(),
    applied: [],
    finished: [],
    applyFails: false,
    claimOk: true,
    log,
    roots: new Map(),
    appointments: new Set(),
    liveRoots: () => [...new Set([...f.roots.entries()].flatMap(([id, r]) => (r !== null && f.appointments.has(id) ? [r] : [])))],
    rootRefusals: new Map(),
    rootsFail: false,
    applyRoots: async (_run, roots) => {
      if (f.rootsFail) throw new Error('the database said no');
      f.log.push('proposals.roots');
      let known = 0;
      let named = 0;
      let changed = 0;
      for (const r of roots) {
        if (!f.appointments.has(r.appointment_id)) continue;
        known += 1;
        if (r.root_proposal_id !== null) named += 1;
        if (f.roots.get(r.appointment_id) !== r.root_proposal_id) changed += 1;
        f.roots.set(r.appointment_id, r.root_proposal_id);
      }
      return { listed: roots.length, known, named, changed };
    },
    // As serviceminder_roots_to_read: the live roots Koala does not have; those refused since refusedBefore wait.
    loadMissingRoots: async (limit, refusedBefore) => {
      const all = f.liveRoots().filter((id) => !f.stored.has(id));
      const refusedAt = (id: number) => f.rootRefusals.get(id)?.refused_at ?? null;
      const askable = all.filter((id) => (refusedAt(id) ?? '') < refusedBefore).sort((a, b) => (f.rootRefusals.get(a)?.refusals ?? 0) - (f.rootRefusals.get(b)?.refusals ?? 0) || a - b);
      const items = askable.slice(0, limit);
      return { items, refused: items.filter((id) => refusedAt(id) !== null), count: askable.length, waiting: all.length - askable.length };
    },
    claim: async () => {
      f.log.push('proposals.claim');
      return f.claimOk;
    },
    release: async () => {
      f.log.push('proposals.release');
      return true;
    },
    loadState: async () => f.state,
    loadStored: async (ids) =>
      new Map(
        ids.flatMap((id) => {
          const x = f.stored.get(id);
          return x ? [[id, { id, head_hash: x.head_hash, lines_read: x.lines_read, is_open: x.is_open, details_refused_at: x.refused_at ?? null, details_at: x.details_at ?? null }] as const] : [];
        }),
      ),
    loadJobContacts: async () => new Set(['506']),
    // As the server's store: the proposals Koala has without their lines, not gone; those whose
    // details were refused since refusedBefore wait; never refused first, then newest accepted first.
    loadUnread: async (limit, refusedBefore) => {
      const all = [...f.heads.values()].filter((h) => !f.stored.get(h.id)?.lines_read && !f.stored.get(h.id)?.gone);
      const refusedAt = (id: number) => f.stored.get(id)?.refused_at ?? null;
      const askable = all
        .filter((h) => (refusedAt(h.id) ?? '') < (refusedBefore ?? '\uffff'))
        .sort((a, b) => Number(refusedAt(a.id) !== null) - Number(refusedAt(b.id) !== null) || (b.accepted_on ?? '').localeCompare(a.accepted_on ?? '') || b.id - a.id);
      const items = askable.slice(0, limit);
      const waiting = all.filter((h) => !askable.includes(h)).map((h) => h.id);
      return { items, count: askable.length, refused: items.filter((h) => refusedAt(h.id) !== null).map((h) => h.id), waiting: waiting.slice(0, limit), waitingCount: waiting.length };
    },
    // As serviceminder_proposals_apply: added, changed, unchanged; lines kept when not sent; details
    // refused remembered; gone when a complete full read did not list one it would have (open, or
    // accepted after its window's first day, or one without its lines whose details were refused).
    apply: async (run, proposals, meta) => {
      if (f.applyFails) throw new Error('the database said no');
      f.log.push('proposals.apply');
      f.applied.push({ run, proposals, meta });
      let added = 0;
      let changed = 0;
      for (const p of proposals) {
        const s = f.stored.get(p.id);
        if (!s) added += 1;
        else if (s.head_hash !== p.head_hash || p.lines !== null) changed += 1;
        const linesRead = p.lines !== null || (!!s?.lines_read && s.head_hash === p.head_hash);
        f.stored.set(p.id, {
          head_hash: p.head_hash,
          lines_read: linesRead,
          is_open: p.is_open,
          total: p.lines !== null ? p.total : linesRead ? (s?.total ?? null) : null,
          refusals: p.lines !== null ? 0 : (s?.refusals ?? 0),
          refused_at: p.lines !== null ? null : (s?.refused_at ?? null),
          gone: false,
          seen: clock.t,
          accepted_on: p.accepted_on,
          details_at: p.lines !== null ? new Date(clock.t).toISOString() : (s?.details_at ?? null),
        });
        f.heads.set(p.id, { ...p, lines: null, total: null });
      }
      for (const id of meta.details_refused ?? []) {
        const s = f.stored.get(id);
        if (s && !s.lines_read) f.stored.set(id, { ...s, refusals: (s.refusals ?? 0) + 1, refused_at: new Date(clock.t).toISOString() });
        if (!s) f.rootRefusals.set(id, { refusals: (f.rootRefusals.get(id)?.refusals ?? 0) + 1, refused_at: new Date(clock.t).toISOString() });
      }
      const goneIds: number[] = [];
      if (meta.full_read_since) {
        for (const [id, s] of f.stored) {
          const wouldList = s.is_open || (!!s.accepted_on && !!meta.window_from && s.accepted_on > meta.window_from) || (!s.lines_read && !!s.refused_at);
          if (!s.gone && wouldList && (s.seen ?? 0) < Date.parse(meta.full_read_since)) {
            f.stored.set(id, { ...s, gone: true });
            goneIds.push(id);
          }
        }
      }
      goneIds.sort((a, b) => a - b);
      return { listed: proposals.length, added, changed, unchanged: proposals.length - added - changed, linked: 1, possible: 0, gone: goneIds.length, gone_ids: goneIds };
    },
    finish: async (run, r) => {
      f.log.push('proposals.finish');
      f.finished.push({ run, result: r });
      // As serviceminder_proposals_finish: only the links' read (the proposals wait): their own status stays.
      if (r.mode === 'roots') return true;
      const s = f.state;
      f.state = {
        changes_from: r.complete && r.status !== 'failed' && r.changes_from ? r.changes_from : (s?.changes_from ?? null),
        full_at: r.full && r.status !== 'failed' ? new Date(clock.t).toISOString() : (s?.full_at ?? null),
        key_saved_at: r.complete && r.status !== 'failed' ? r.key_saved_at : (s?.key_saved_at ?? null),
        last_status: r.status,
        last_finished_at: new Date(clock.t).toISOString(),
        failures: r.status === 'failed' ? (s?.failures ?? 0) + 1 : 0,
        last_error_kind: r.error_kind,
      };
      return true;
    },
  };
  return f;
}

const clock = { t: NOW.getTime() };
let store: Fake;
beforeEach(() => {
  mock.reset();
  mock.set({ proposals: FIVE });
  store = fakeStore();
  clock.t = NOW.getTime();
});

const step = (over: Partial<Parameters<typeof runProposalsStep>[0]> = {}) =>
  runProposalsStep({
    run: 'r1',
    trigger: 'now',
    apiKey: MOCK_API_KEY,
    keySavedAt: SAVED_AT,
    asOf: new Date(clock.t).toISOString(),
    now: new Date(clock.t),
    timeZone: NY,
    api: { baseUrl, now: () => clock.t, sleep: async (ms) => void (clock.t += ms) },
    deps: { store, spacingMs: 100 },
    ...over,
  });
const proposalCalls = () => mock.state.calls.filter((c) => c.path.startsWith('/api/proposal/'));
const queries = () => proposalCalls().filter((c) => c.path === '/api/proposal/query').map((c) => c.body);
const details = () => proposalCalls().filter((c) => c.path === '/api/proposal/details').map((c) => Number(c.body.Id));
const sent = (id: number) => store.applied.flatMap((a) => a.proposals).find((p) => p.id === id)!;
const lastSent = (id: number) => store.applied.flatMap((a) => a.proposals).findLast((p) => p.id === id)!;

describe('runProposalsStep', () => {
  it('reads everything the first time: the open ones, and those changed or accepted in the last 180 days', async () => {
    const out = await step();
    expect(out.ran).toBe(true);
    expect(queries()).toEqual([
      { Scope: 'open', IncludeContact: true, Skip: 0, Take: 500 },
      { Scope: 'all', UpdatedFrom: '2026-06-11', IncludeContact: true, Skip: 0, Take: 500 },
      { Scope: 'accepted', FromAccepted: '2026-06-11', IncludeContact: true, Skip: 0, Take: 500 },
    ]);
    // The lines from the details: the booked job's accepted proposal first, then the open ones, newest first.
    expect(details()).toEqual([70001, 70004, 70002, 70005, 70003]);
    expect(sent(70001).total).toBe(4510);
    expect(sent(70001).lines).toHaveLength(11);
    expect(JSON.stringify(store.applied)).not.toMatch(/cost/i);
    // A complete full read: it also says when it started and the first day it asked for (one it did not list and would have is gone).
    expect(store.applied.at(-1)!.meta).toEqual({ last: true, open_ids: [70002, 70004], full_read_since: AS_OF, window_from: '2026-06-11' });
    expect(store.finished).toHaveLength(1);
    expect(store.finished[0]!.result).toEqual({
      mode: 'full',
      status: 'ok',
      complete: true,
      full: true,
      changes_from: AS_OF,
      key_saved_at: SAVED_AT,
      counts: {
        listed: 5,
        added: 5,
        changed: 0,
        unchanged: 0,
        linked: 1,
        possible: 0,
        details: 5,
        details_left: 0,
        details_refused: 0,
        details_waiting: 0,
        gone: 0,
        roots_read: true,
        roots_listed: 0,
        roots_named: 0,
        roots_left: 0,
      },
      error_kind: null,
      error: null,
    });
  });

  it('then reads only what changed since the last complete read started, less six hours', async () => {
    await step();
    mock.state.calls = [];
    clock.t += 60 * 60_000;
    mock.set({ proposals: [{ ...SAMPLE_PROPOSAL, Status: 'Won', Updated: '2026-12-08T10:30:00' }, ...FIVE.slice(1)] });
    await step();
    expect(readMode(store.state, SAVED_AT, new Date(clock.t))).toBe('changes');
    // What changed since the last read began, less six hours; and since it began (lines read again).
    expect(queries()).toEqual([
      { Scope: 'all', UpdatedFrom: '2026-12-08T04:00:00', IncludeContact: true, Skip: 0, Take: 500 },
      { Scope: 'all', UpdatedFrom: '2026-12-08T10:00:00', IncludeContact: true, Skip: 0, Take: 500 },
    ]);
    expect(details()).toEqual([70001]);
    expect(store.finished.at(-1)!.result).toMatchObject({ mode: 'changes', status: 'ok', complete: true, full: false, counts: { listed: 1, changed: 1, details: 1 } });
    expect(wallTime(new Date('2026-12-08T09:00:00Z'), NY)).toBe('2026-12-08T04:00:00');
  });

  it('reads everything again after a day, and with another key', async () => {
    await step();
    const s = store.state!;
    expect(readMode(s, SAVED_AT, new Date(NOW.getTime() + 60 * 60_000))).toBe('changes');
    expect(readMode(s, SAVED_AT, new Date(NOW.getTime() + 25 * 60 * 60_000))).toBe('full');
    expect(readMode(s, '2026-12-08T16:00:00+00:00', new Date(NOW.getTime() + 60 * 60_000))).toBe('full');
    expect(readMode(null, SAVED_AT, NOW)).toBe('full');
  });

  it('reads a few details a run: the rest come with the next update, said in plain words', async () => {
    const out = await step({ deps: { store, maxDetails: 2, spacingMs: 100 } });
    expect(details()).toEqual([70001, 70004]);
    expect(out.ran && out.result).toMatchObject({
      status: 'partial',
      complete: true,
      error_kind: 'lines_left',
      error: "3 proposals' lines come with the next update (ServiceMinder is read a little at a time).",
      counts: { details: 2, details_left: 3 },
    });
    expect(store.stored.get(70002)).toMatchObject({ lines_read: false, total: null });
    const head70002 = store.heads.get(70002)!;
    // The next update reads those: a read of changes (ServiceMinder lists none of them, as none
    // changed), and the proposals Koala has without their lines, in the same order.
    mock.state.calls = [];
    clock.t += 60 * 60_000;
    const next = await step();
    expect(queries()).toHaveLength(2);
    expect(details()).toEqual([70002, 70005, 70003]);
    expect(next.ran && next.result).toMatchObject({ mode: 'changes', status: 'ok', error: null, counts: { details: 3, details_left: 0 } });
    expect(store.stored.get(70002)).toMatchObject({ lines_read: true, total: 1900 });
    expect(store.stored.get(70005)).toMatchObject({ lines_read: true, total: 2200 });
    // The details carry no Contact: the customer and the house are what Koala had, and so is the head
    // (the next list of it tells no change).
    expect(lastSent(70002)).toMatchObject({ customer_name: head70002.customer_name, street: head70002.street, client_url: head70002.client_url, head_hash: head70002.head_hash, total: 1900 });
    expect(lastSent(70002).lines).toHaveLength(1);
  });

  it('stays partial while any proposal Koala has lacks its lines, and says how many are left', async () => {
    await step({ deps: { store, maxDetails: 2, spacingMs: 100 } });
    clock.t += 60 * 60_000;
    mock.state.calls = [];
    const second = await step({ deps: { store, maxDetails: 2, spacingMs: 100 } });
    expect(details()).toEqual([70002, 70005]);
    expect(second.ran && second.result).toMatchObject({
      mode: 'changes',
      status: 'partial',
      error_kind: 'lines_left',
      error: "1 proposal's lines come with the next update (ServiceMinder is read a little at a time).",
      counts: { details: 2, details_left: 1 },
    });
    clock.t += 60 * 60_000;
    mock.state.calls = [];
    const third = await step({ deps: { store, maxDetails: 2, spacingMs: 100 } });
    expect(details()).toEqual([70003]);
    expect(third.ran && third.result).toMatchObject({ status: 'ok', error: null, counts: { details: 1, details_left: 0 } });
    expect([...store.stored.values()].every((x) => x.lines_read)).toBe(true);
  });

  it('a sold proposal whose details were refused is asked for again a day later (listed or not), after the others', async () => {
    await step();
    // ServiceMinder changes it (a status), and refuses its details this time.
    clock.t += 60 * 60_000;
    mock.set({ proposals: [{ ...SAMPLE_PROPOSAL, Status: 'Won', Updated: wallTime(new Date(clock.t - 30 * 60_000), NY) }, ...FIVE.slice(1)] });
    let refuse = true;
    const refusing: typeof fetch = async (url, init) => {
      if (refuse && String(url).endsWith('/api/proposal/details')) {
        refuse = false;
        return new Response(JSON.stringify({ ResultCode: 1, Message: 'Proposal is being edited.' }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return fetch(url, init);
    };
    const second = await step({ api: { baseUrl, fetch: refusing, now: () => clock.t, sleep: async (ms) => void (clock.t += ms) } });
    expect(second.ran && second.result).toMatchObject({
      status: 'partial',
      error_kind: 'details_refused',
      error: 'ServiceMinder refused its proposal 70001. ServiceMinder said: "Proposal is being edited." Koala asks for its lines again tomorrow.',
      counts: { details: 0, details_left: 0, details_refused: 1 },
    });
    expect(store.stored.get(70001)).toMatchObject({ lines_read: false, total: null, refusals: 1 });
    // The next updates that day do not ask for it again: nothing to say.
    mock.set({ proposals: [{ ...SAMPLE_PROPOSAL, Status: 'Won' }, ...FIVE.slice(1)] });
    for (let i = 0; i < 3; i += 1) {
      clock.t += 60 * 60_000;
      mock.state.calls = [];
      const waiting = await step();
      expect(details()).toEqual([]);
      expect(waiting.ran && waiting.result).toMatchObject({ status: 'ok', error: null, counts: { details: 0, details_left: 0, details_waiting: 1 } });
    }
    // A day later (a full read lists it, and a new proposal): asked again, after the new one; read.
    mock.set({ proposals: [{ ...SAMPLE_PROPOSAL, Status: 'Won' }, ...FIVE.slice(1), smProposal({ id: 70010, contactId: 607, accepted: '2026-12-08', lines: [smLine(0, 'Batts', 640, 'Garage 300SQFT')] })] });
    clock.t += 22 * 60 * 60_000;
    mock.state.calls = [];
    const third = await step();
    expect(details()).toEqual([70010, 70001]);
    expect(third.ran && third.result).toMatchObject({ mode: 'full', status: 'ok', counts: { details: 2, details_left: 0, details_waiting: 0 } });
    expect(store.stored.get(70001)).toMatchObject({ lines_read: true, total: 4510, refusals: 0, refused_at: null });
    expect(lastSent(70001)).toMatchObject({ status: 'Won', customer_name: 'Drew Sample', street: '11 Madeup Blvd', total: 4510 });
  });

  it('a refused one that is not listed this time is asked again a day later too', async () => {
    await step({ deps: { store, maxDetails: 2, spacingMs: 100 } });
    let refuse = true;
    const refusing: typeof fetch = async (url, init) => {
      if (refuse && String(url).endsWith('/api/proposal/details')) {
        refuse = false;
        return new Response(JSON.stringify({ ResultCode: 1, Message: 'Proposal is being edited.' }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return fetch(url, init);
    };
    clock.t += 60 * 60_000;
    mock.state.calls = [];
    let refusedFirst = 0;
    const counting: typeof fetch = async (url, init) => {
      if (refuse && String(url).endsWith('/api/proposal/details')) refusedFirst = Number(JSON.parse(String(init?.body)).Id);
      return refusing(url, init);
    };
    await step({ api: { baseUrl, fetch: counting, now: () => clock.t, sleep: async (ms) => void (clock.t += ms) } });
    // The first one asked (70002) is refused; the others are read.
    expect(refusedFirst).toBe(70002);
    expect(details()).toEqual([70005, 70003]);
    expect(store.stored.get(70002)).toMatchObject({ lines_read: false, refusals: 1 });
    // A read of changes a day later (ServiceMinder lists none of them): asked again.
    clock.t += 24 * 60 * 60_000 + 60_000;
    store.state = { ...store.state!, full_at: new Date(clock.t - 60 * 60_000).toISOString() };
    mock.state.calls = [];
    const later = await step();
    expect(queries()).toHaveLength(2);
    expect(details()).toEqual([70002]);
    expect(later.ran && later.result).toMatchObject({ mode: 'changes', status: 'ok', counts: { details: 1, details_left: 0 } });
    expect(store.stored.get(70002)).toMatchObject({ lines_read: true, total: 1900 });
  });

  it('asks for no details when the list carries the lines', async () => {
    mock.set({ scenario: { queryLines: true } });
    await step();
    expect(details()).toEqual([]);
    expect(sent(70001).total).toBe(4510);
  });

  it('spaces the details out, one after another', async () => {
    const start = clock.t;
    await step();
    expect(clock.t - start).toBe(4 * 100);
  });

  it('records a failure in plain words, never throws, and an update that starts on its own then waits', async () => {
    mock.set({ scenario: { proposalsDown: true } });
    const out = await step();
    expect(out.ran && out.result).toMatchObject({ status: 'failed', error_kind: 'unavailable', error: expect.stringContaining('HTTP 503'), complete: false, changes_from: null });
    expect(store.applied).toHaveLength(0);
    expect(store.state).toMatchObject({ failures: 1, last_status: 'failed' });
    clock.t += 60_000;
    mock.state.calls.length = 0;
    // The proposals wait; where each booking came from is still read, and recorded on its own.
    expect(await step({ trigger: 'open' })).toMatchObject({ ran: false, why: 'backoff', roots: { mode: 'roots', status: 'ok', counts: { roots_read: true } } });
    expect(proposalCalls()).toHaveLength(0);
    expect(mock.state.calls.map((c) => c.path)).toEqual(['/api/appointments/query']);
    expect(store.log.at(-1)).toBe('proposals.finish');
    expect(store.state).toMatchObject({ failures: 1, last_status: 'failed' });
    expect(backoffMs(1)).toBe(5 * 60_000);
    expect(backoffMs(3)).toBe(20 * 60_000);
    expect(backoffMs(20)).toBe(4 * 60 * 60_000);
    clock.t += 5 * 60_000;
    mock.set({ scenario: { proposalsDown: false } });
    expect(await step({ trigger: 'open' })).toMatchObject({ ran: true, result: { status: 'ok' } });
  });

  it('Sync now never waits after a failure', async () => {
    mock.set({ scenario: { proposalsDown: true } });
    await step();
    expect(await step({ trigger: 'now' })).toMatchObject({ ran: true });
  });

  it('records a save that failed, with what was read', async () => {
    store.applyFails = true;
    const out = await step();
    expect(out.ran && out.result).toMatchObject({ status: 'failed', error_kind: 'apply_failed', error: expect.stringContaining('the database said no') });
  });

  it('a line changed after the proposal was read reaches Koala when the first read after the change is a full one', async () => {
    await step();
    expect(store.stored.get(70001)!.total).toBe(4510);
    // A read of changes nearly a day later: nothing changed.
    clock.t += (23 * 60 + 50) * 60_000;
    await step();
    expect(store.finished.at(-1)!.result).toMatchObject({ mode: 'changes', status: 'ok' });
    // Then the office raises the Fiberglass line from 2,700.00 to 3,000.00 in ServiceMinder (no field
    // of the proposal's head changes), and the next read is a full one (the last full one is a day old).
    const raised = SAMPLE_LINES.map(([part, total, description], i) => smLine(i, part, i === 0 ? 3000 : total, description));
    mock.set({ proposals: [{ ...SAMPLE_PROPOSAL, ProposalLines: raised, Updated: wallTime(new Date(clock.t + 6 * 60 * 60_000), NY) }, ...FIVE.slice(1)] });
    mock.state.calls = [];
    clock.t += 24 * 60 * 60_000;
    await step();
    expect(store.finished.at(-1)!.result).toMatchObject({ mode: 'full', status: 'ok', complete: true });
    // The full read also asks what changed since the last complete read (less the overlap), and reads its lines.
    expect(queries().slice(-2)).toEqual([
      { Scope: 'all', UpdatedFrom: '2026-12-09T03:50:00', IncludeContact: true, Skip: 0, Take: 500 },
      { Scope: 'all', UpdatedFrom: '2026-12-09T09:50:00', IncludeContact: true, Skip: 0, Take: 500 },
    ]);
    expect(details()).toEqual([70001]);
    expect(store.stored.get(70001)!.total).toBe(4810);
  });

  it('a details answer with an empty Contact keeps the customer and the house from the list, and is not read again for nothing', async () => {
    mock.set({ scenario: { detailsContactNull: true } });
    await step();
    expect(store.applied.at(-1)!.proposals.find((x) => x.id === 70001)).toMatchObject({ customer_name: 'Drew Sample', street: '11 Madeup Blvd', city: 'Testville', zip: '19001', total: 4510 });
    // Its head is the list's: a full read a day later, with nothing changed, asks for no details again.
    mock.state.calls = [];
    clock.t += 25 * 60 * 60_000;
    await step();
    expect(store.finished.at(-1)!.result).toMatchObject({ mode: 'full', status: 'ok' });
    expect(details()).toEqual([]);
    // Nor does one with no details left: the total stays.
    clock.t += 25 * 60 * 60_000;
    await step({ deps: { store, maxDetails: 0, spacingMs: 100 } });
    expect(store.applied.at(-1)!.proposals.find((x) => x.id === 70001)).toMatchObject({ customer_name: 'Drew Sample', street: '11 Madeup Blvd', lines: null });
    expect(store.stored.get(70001)).toMatchObject({ lines_read: true, total: 4510 });
  });

  it('a read of changes never asks again for the lines of a proposal read in the last six hours with the same head, and keeps its total', async () => {
    // Updated this morning: every read of changes for about seven hours lists it again, its head unchanged.
    mock.set({ proposals: [{ ...SAMPLE_PROPOSAL, Updated: '2026-12-08T09:30:00' }, ...FIVE.slice(1)] });
    await step();
    expect(store.stored.get(70001)).toMatchObject({ lines_read: true, total: 4510 });
    mock.state.calls = [];
    clock.t += 60 * 60_000;
    // ServiceMinder would say "slow down" to any details asked for now.
    const asked: number[] = [];
    const busyDetails: typeof fetch = async (url, init) => {
      if (!String(url).endsWith('/api/proposal/details')) return fetch(url, init);
      asked.push(Number(JSON.parse(String(init?.body ?? '{}')).Id));
      return new Response('Too Many Requests', { status: 429 });
    };
    const out = await step({ api: { baseUrl, fetch: busyDetails, now: () => clock.t, sleep: async (ms) => void (clock.t += ms) } });
    expect(queries()).toEqual([{ Scope: 'all', UpdatedFrom: '2026-12-08T04:00:00', IncludeContact: true, Skip: 0, Take: 500 }, { Scope: 'all', UpdatedFrom: '2026-12-08T10:00:00', IncludeContact: true, Skip: 0, Take: 500 }]);
    expect(asked).toEqual([]);
    expect(lastSent(70001)).toMatchObject({ head_hash: sent(70001).head_hash, lines: null });
    expect(lastSent(70001)).not.toHaveProperty('lines_stale');
    expect(store.stored.get(70001)).toMatchObject({ lines_read: true, total: 4510 });
    expect(out.ran && out.result).toMatchObject({ mode: 'changes', status: 'ok', error_kind: null, counts: { details: 0, details_left: 0 } });
  });

  it('a line changed after the last read is read by the next one, and at most once more while the list still carries it', async () => {
    mock.set({ proposals: [{ ...SAMPLE_PROPOSAL, Updated: '2026-12-08T09:30:00' }, ...FIVE.slice(1)] });
    await step();
    // Half an hour later the office raises a line (no field of the head changes).
    const raised = SAMPLE_LINES.map(([part, total, description], i) => smLine(i, part, i === 0 ? 3000 : total, description));
    mock.set({ proposals: [{ ...SAMPLE_PROPOSAL, ProposalLines: raised, Updated: '2026-12-08T10:30:00' }, ...FIVE.slice(1)] });
    const reads: number[][] = [];
    for (let h = 0; h < 8; h += 1) {
      clock.t += 60 * 60_000;
      mock.state.calls = [];
      await step();
      reads.push(details());
      if (h === 0) expect(store.stored.get(70001)).toMatchObject({ lines_read: true, total: 4810 });
    }
    // Read by the next update; then once more six hours after that (ServiceMinder's clock is not
    // documented), while the list of changes still carries it; never at every update.
    expect(reads).toEqual([[70001], [], [], [], [], [], [70001], []]);
    expect(store.stored.get(70001)).toMatchObject({ lines_read: true, total: 4810 });
  });

  it('when ServiceMinder asks Koala to slow down for that read, the lines and the total stay, and the next read of changes still lists it', async () => {
    mock.set({ proposals: [{ ...SAMPLE_PROPOSAL, Updated: '2026-12-08T09:30:00' }, ...FIVE.slice(1)] });
    await step();
    const from = store.state!.changes_from;
    const raised = SAMPLE_LINES.map(([part, total, description], i) => smLine(i, part, i === 0 ? 3000 : total, description));
    mock.set({ proposals: [{ ...SAMPLE_PROPOSAL, ProposalLines: raised, Updated: '2026-12-08T11:00:00' }, ...FIVE.slice(1)] });
    clock.t += 7 * 60 * 60_000;
    mock.state.calls = [];
    const asked: number[] = [];
    const busyDetails: typeof fetch = async (url, init) => {
      if (!String(url).endsWith('/api/proposal/details')) return fetch(url, init);
      asked.push(Number(JSON.parse(String(init?.body ?? '{}')).Id));
      return new Response('Too Many Requests', { status: 429 });
    };
    await step({ api: { baseUrl, fetch: busyDetails, now: () => clock.t, sleep: async (ms) => void (clock.t += ms) } });
    expect(asked).toEqual([70001]);
    expect(store.stored.get(70001)).toMatchObject({ lines_read: true, total: 4510 });
    // Where the next read of changes starts stays: the proposal is listed again, and read.
    expect(store.state!.changes_from).toBe(from);
    clock.t += 60 * 60_000;
    mock.state.calls = [];
    await step();
    expect(queries()).toEqual([
      { Scope: 'all', UpdatedFrom: wallTime(new Date(Date.parse(from!) - 6 * 60 * 60_000), NY), IncludeContact: true, Skip: 0, Take: 500 },
      { Scope: 'all', UpdatedFrom: wallTime(new Date(Date.parse(from!)), NY), IncludeContact: true, Skip: 0, Take: 500 },
    ]);
    expect(details()).toEqual([70001]);
    expect(store.stored.get(70001)).toMatchObject({ lines_read: true, total: 4810 });
  });

  it('counts the jobs even when nothing came (a job may have moved)', async () => {
    mock.set({ proposals: [] });
    await step();
    expect(store.applied).toEqual([{ run: 'r1', proposals: [], meta: { last: true, open_ids: [], full_read_since: AS_OF, window_from: '2026-06-11' } }]);
  });
});

const { normalizeProposal } = await import('./normalize');
/** A proposal Koala has without its lines (as an earlier update left it), and that ServiceMinder no longer has. */
function goneHead(id: number, contactId: string, accepted: string) {
  const n = normalizeProposal(smProposal({ id, contactId, accepted, lines: [smLine(0, 'Fiberglass', 1000, 'Attic 500SQFT')] }), { timeZone: NY })!;
  const head: NormalizedProposal = { ...n, lines: null, total: null };
  store.heads.set(id, head);
  store.stored.set(id, { head_hash: head.head_hash, lines_read: false, is_open: false, total: null, accepted_on: head.accepted_on });
}

describe('details ServiceMinder refuses', () => {
  it('a proposal ServiceMinder no longer has: asked once, said once, then no more asks and no more partial', async () => {
    await step({ deps: { store, maxDetails: 2, spacingMs: 100 } });
    // The office deletes proposal 70003 in ServiceMinder before its lines were read.
    mock.set({ proposals: FIVE.filter((p) => p.Id !== 70003) });
    const runs: Array<{ asked: number[]; status: string; kind: string | null; error: string | null; left: number }> = [];
    for (let i = 0; i < 5; i += 1) {
      clock.t += 60 * 60_000;
      mock.state.calls = [];
      const o = await step({ trigger: 'open', deps: { store, maxDetails: 2, spacingMs: 100 } });
      const r = o.ran ? o.result : null;
      runs.push({ asked: details(), status: r!.status, kind: r!.error_kind, error: r!.error, left: r!.counts!.details_left });
    }
    expect(runs[0]).toEqual({ asked: [70002, 70005], status: 'partial', kind: 'lines_left', error: "1 proposal's lines come with the next update (ServiceMinder is read a little at a time).", left: 1 });
    expect(runs[1]).toEqual({
      asked: [70003],
      status: 'partial',
      kind: 'details_refused',
      error: 'ServiceMinder refused its proposal 70003. ServiceMinder said: "Proposal not found." Koala asks for its lines again tomorrow.',
      left: 0,
    });
    // Then: not asked again, and nothing left to say.
    expect(runs.slice(2)).toEqual([0, 1, 2].map(() => ({ asked: [], status: 'ok', kind: null, error: null, left: 0 })));
    // The next full read does not list it: ServiceMinder no longer has it. Said once.
    clock.t = NOW.getTime() + 25 * 60 * 60_000;
    mock.state.calls = [];
    const full = await step({ trigger: 'open' });
    expect(details()).toEqual([]);
    expect(full.ran && full.result).toMatchObject({
      mode: 'full',
      status: 'partial',
      error_kind: 'proposals_gone',
      error: 'ServiceMinder no longer has proposal 70003: Koala stops reading it and counts it on no job.',
      counts: { details_left: 0, details_waiting: 0, gone: 1 },
    });
    expect(store.stored.get(70003)).toMatchObject({ gone: true, lines_read: false });
    // Never asked for again, a day later neither.
    for (const hours of [1, 26]) {
      clock.t += hours * 60 * 60_000;
      mock.state.calls = [];
      const after = await step({ trigger: 'open' });
      expect(details()).toEqual([]);
      expect(after.ran && after.result).toMatchObject({ status: 'ok', error: null, counts: { details_left: 0, gone: 0 } });
    }
  });

  it('every details request counts toward the limit and is spaced, refused or not; those a complete full read no longer lists are gone at once', async () => {
    await step();
    // 150 proposals Koala has without their lines, gone from ServiceMinder (a booked job's customer, accepted: first in
    // line). Accepted before the full read's window, so only their refused details tell Koala they are gone...
    for (let i = 0; i < 150; i += 1) goneHead(78000 + i, '506', '2026-01-15');
    // ...and 100 that ServiceMinder still has.
    const extra = Array.from({ length: 100 }, (_, i) => smProposal({ id: 79000 + i, contactId: 700 + i, accepted: '2026-11-20', lines: [smLine(0, 'Batts', 500, 'Garage 200SQFT')] }));
    mock.set({ proposals: [...FIVE, ...extra] });
    clock.t += 25 * 60 * 60_000;
    mock.state.calls = [];
    const sleeps: number[] = [];
    const out = await step({ api: { baseUrl, now: () => clock.t, sleep: async (ms) => void (sleeps.push(ms), (clock.t += ms)) } });
    const asked = details();
    expect(asked).toHaveLength(100);
    expect(sleeps).toEqual(Array.from({ length: 99 }, () => 100));
    // ServiceMinder lists them (a booked job's customer or not): those it still has are asked first.
    expect(asked.filter((id) => id >= 79000)).toHaveLength(100);
    expect(out.ran && out.result).toMatchObject({ mode: 'full', status: 'partial', error_kind: 'lines_left', counts: { details: 100, details_left: 150, gone: 0 } });
    // The next updates ask for the 150, 100 a run; refused, and a complete full read does not list them: gone.
    clock.t += 60 * 60_000;
    mock.state.calls = [];
    const second = await step();
    expect(details()).toHaveLength(100);
    expect(second.ran && second.result).toMatchObject({ mode: 'changes', status: 'partial', counts: { details: 0, details_refused: 100, details_left: 50 } });
    clock.t += 60 * 60_000;
    mock.state.calls = [];
    await step();
    expect(details()).toHaveLength(50);
    clock.t = NOW.getTime() + 50 * 60 * 60_000;
    mock.state.calls = [];
    const full = await step();
    expect(details()).toEqual([]);
    expect(full.ran && full.result).toMatchObject({ mode: 'full', status: 'partial', error_kind: 'proposals_gone', counts: { gone: 150, details_left: 0 } });
    expect(full.ran && full.result.error).toBe(
      'ServiceMinder no longer has 150 proposals (78000, 78001, 78002, 78003, 78004 and 145 more): Koala stops reading them and counts them on no job.',
    );
    clock.t += 60 * 60_000;
    mock.state.calls = [];
    expect(await step()).toMatchObject({ ran: true, result: { status: 'ok', error: null } });
    expect(details()).toEqual([]);
  });

  it('one accepted in the full read\'s window, or open, that a complete full read does not list is gone at once, never left over', async () => {
    await step({ deps: { store, maxDetails: 2, spacingMs: 100 } });
    // ServiceMinder deletes 70005 (accepted, its lines not read yet) and 70004 (open, its lines not read yet).
    mock.set({ proposals: FIVE.filter((p) => p.Id !== 70005 && p.Id !== 70004) });
    clock.t += 25 * 60 * 60_000;
    mock.state.calls = [];
    const full = await step({ deps: { store, maxDetails: 2, spacingMs: 100 } });
    // Asked for the lines Koala still lacks (two a run, those listed first), then found gone: never "left".
    expect(full.ran && full.result).toMatchObject({ mode: 'full', status: 'partial', error_kind: 'proposals_gone', counts: { gone: 2, details_left: 0 } });
    expect(full.ran && full.result.error).toBe('ServiceMinder no longer has 2 proposals (70004, 70005): Koala stops reading them and counts them on no job.');
    expect([70004, 70005].map((id) => store.stored.get(id)?.gone)).toEqual([true, true]);
    clock.t += 60 * 60_000;
    mock.state.calls = [];
    expect(await step()).toMatchObject({ ran: true, result: { status: 'ok', error: null, counts: { gone: 0, details_left: 0 } } });
    expect(details()).toEqual([]);
  });

  it('with a slow ServiceMinder, a newly accepted proposal of a booked job gets its lines before proposals it no longer lists', async () => {
    await step();
    for (let i = 0; i < 160; i += 1) goneHead(78000 + i, '506', '2026-12-07');
    const fresh = smProposal({ id: 79500, contactId: 506, accepted: '2026-12-06', updated: '2026-12-08T10:30:00', lines: [smLine(0, 'Fiberglass', 2700, 'Attic 1050SQFT')] });
    mock.set({ proposals: [...FIVE, fresh] });
    const slow: typeof fetch = async (url, init) => {
      clock.t += 250;
      return fetch(url, init);
    };
    clock.t += 61 * 60_000;
    mock.state.calls = [];
    const out = await step({ api: { baseUrl, fetch: slow, now: () => clock.t, sleep: async (ms) => void (clock.t += ms) } });
    expect(details()[0]).toBe(79500);
    expect(store.stored.get(79500)).toMatchObject({ lines_read: true, total: 2700 });
    expect(out.ran && out.result.counts!.details).toBe(1);
    // Within the proposals' time: about 40 s of requests at most (each 250 ms, 100 ms apart).
    expect(details().length).toBeLessThanOrEqual(100);
  });
});

describe('one proposal whose details always fail', () => {
  /** ServiceMinder answers proposal 70001's details with this, every time; every other request as usual. */
  const failing =
    (answer: () => Response): typeof fetch =>
    async (url, init) => {
      const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};
      if (String(url).endsWith('/api/proposal/details') && Number(body.Id) === 70001) {
        mock.state.calls.push({ path: '/api/proposal/details', body } as never);
        return answer();
      }
      return fetch(url, init);
    };
  const json = (status: number, body: unknown) => () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const answers: Array<[string, () => Response, string]> = [
    ['an HTTP 500 for that one proposal', () => new Response('Internal Server Error', { status: 500 }), 'ServiceMinder had trouble sending its proposal 70001 (HTTP 500).'],
    ['an answer without the proposal', json(200, { ResultCode: 0, Message: null }), "ServiceMinder's answer for proposal 70001 could not be read (not what its API sends)."],
    [
      'a refusal whose words have "rate" inside a word',
      json(200, { ResultCode: 1, Message: 'Unable to generate the proposal.' }),
      'ServiceMinder refused its proposal 70001. ServiceMinder said: "Unable to generate the proposal."',
    ],
  ];
  for (const [name, answer, said] of answers) {
    it(`${name}: the others' lines are read; that one waits a day, goes last, and is said once`, async () => {
      const api = { baseUrl, fetch: failing(answer), now: () => clock.t, sleep: async (ms: number) => void (clock.t += ms) };
      const first = await step({ trigger: 'cron', api });
      expect(details()).toEqual([70001, 70004, 70002, 70005, 70003]);
      expect(first.ran && first.result).toMatchObject({
        status: 'partial',
        error_kind: 'details_refused',
        error: `${said} Koala asks for its lines again tomorrow.`,
        counts: { details: 4, details_left: 0, details_refused: 1 },
      });
      expect([70002, 70003, 70004, 70005].every((id) => store.stored.get(id)?.lines_read)).toBe(true);
      expect(store.stored.get(70001)).toMatchObject({ lines_read: false, refusals: 1 });
      // The updates that day ask for nothing; the next day's asks for it once more, after the others.
      for (const hours of [1, 2, 3]) {
        clock.t = NOW.getTime() + hours * 60 * 60_000;
        mock.state.calls = [];
        const later = await step({ trigger: 'cron', api });
        expect(details()).toEqual([]);
        expect(later.ran && later.result).toMatchObject({ status: 'ok', error: null, counts: { details_waiting: 1, details_left: 0 } });
      }
      clock.t = NOW.getTime() + 26 * 60 * 60_000;
      mock.state.calls = [];
      const nextDay = await step({ trigger: 'cron', api });
      expect(details()).toEqual([70001]);
      expect(nextDay.ran && nextDay.result).toMatchObject({ mode: 'full', status: 'partial', counts: { details_refused: 1, details_left: 0 } });
      expect(store.stored.get(70001)).toMatchObject({ lines_read: false, refusals: 2 });
    });
  }

  it('two of them failing in a row: ServiceMinder may be down, so the update stops there (both wait a day)', async () => {
    const down: typeof fetch = async (url, init) => {
      if (String(url).endsWith('/api/proposal/details')) {
        mock.state.calls.push({ path: '/api/proposal/details', body: JSON.parse(String(init?.body)) } as never);
        return new Response('Service Unavailable', { status: 503 });
      }
      return fetch(url, init);
    };
    const out = await step({ trigger: 'cron', api: { baseUrl, fetch: down, now: () => clock.t, sleep: async (ms) => void (clock.t += ms) } });
    expect(details()).toEqual([70001, 70004]);
    expect(out.ran && out.result).toMatchObject({ status: 'partial', error_kind: 'lines_left', counts: { details: 0, details_refused: 2, details_left: 3 } });
    expect(out.ran && out.result.error).toContain('The last one asked: ServiceMinder had trouble sending its proposal 70004 (HTTP 503).');
  });

  it('ServiceMinder asking Koala to slow down stops the update at once, and that proposal is not held back', async () => {
    const busy: typeof fetch = async (url, init) => {
      if (String(url).endsWith('/api/proposal/details')) {
        mock.state.calls.push({ path: '/api/proposal/details', body: JSON.parse(String(init?.body)) } as never);
        return new Response('Too Many Requests', { status: 429 });
      }
      return fetch(url, init);
    };
    const out = await step({ trigger: 'cron', api: { baseUrl, fetch: busy, now: () => clock.t, sleep: async (ms) => void (clock.t += ms) } });
    expect(details()).toEqual([70001]);
    expect(out.ran && out.result).toMatchObject({ status: 'partial', error_kind: 'lines_left', counts: { details: 0, details_refused: 0, details_left: 5 } });
    expect(store.stored.get(70001)).toMatchObject({ lines_read: false, refusals: 0 });
  });
});

describe('previewProposals', () => {
  it('counts what the first update would add and change, and asks for no details', async () => {
    await step();
    mock.state.calls = [];
    mock.set({ proposals: [{ ...SAMPLE_PROPOSAL, Status: 'Won' }, ...FIVE.slice(1), smProposal({ id: 70009, contactId: 605 })] });
    const p = await previewProposals({ apiKey: MOCK_API_KEY, now: NOW, timeZone: NY, api: { baseUrl }, deps: { store } });
    expect(p).toEqual({ ok: true, listed: 6, added: 1, changed: 1, unchanged: 4, accepted: 3, open: 3, complete: true, incomplete: null });
    expect(details()).toEqual([]);
    expect(store.applied).toHaveLength(1);
  });

  it('says a failure in words', async () => {
    mock.set({ scenario: { proposalsRefused: true } });
    expect(await previewProposals({ apiKey: MOCK_API_KEY, now: NOW, timeZone: NY, api: { baseUrl }, deps: { store } })).toEqual({
      ok: false,
      error: 'ServiceMinder refused its proposal list. ServiceMinder said: "Proposals are not enabled for this organization."',
    });
  });
});

// ---------------------------------------------------------------------------------------------
// Where each booking came from: ServiceMinder's appointment list (RootProposalId)
// ---------------------------------------------------------------------------------------------

describe('where each booking came from', () => {
  // Bookings on the update's days (and one Koala does not have), each AppointmentSlot as documented.
  const CSV = [
    'Id,ContactId,Service,ScheduledStart,Duration,Name,Address1,City,State,Zip',
    '90003,506,Residential Retrofit,12/10/2026 8:00:00 AM,8 hours,Drew Sample,11 Madeup Blvd,Sampleton,PA,19003',
    '90004,602,Residential Retrofit,12/11/2026 8:00:00 AM,8 hours,Casey Example,90 Pretend Court,Testville,PA,19002',
    '90006,603,Residential Retrofit,12/12/2026 8:00:00 AM,8 hours,Robin Example,31 Invented Way,Testville,PA,19004',
    '90007,604,Residential Retrofit,12/13/2026 8:00:00 AM,8 hours,Jordan Placeholder,5 Mock Lane,Testville,PA,19005',
    '90099,699,Residential Retrofit,12/14/2026 8:00:00 AM,8 hours,Not In Koala,9 Mock Lane,Testville,PA,19005',
  ].join('\r\n');
  const rootCalls = () => mock.state.calls.filter((c) => c.path === '/api/appointments/query');
  beforeEach(() => {
    store.appointments = new Set(['90003', '90004', '90006', '90007']);
  });

  it("reads the appointment list for the update's days first, and keeps each root: 0, null and missing name none", async () => {
    mock.set({ csv: CSV, roots: { '90003': 70001, '90004': 0, '90006': null, '90099': 70005 } });
    const out = await step({ window: { start: '2026-11-24', end: '2027-06-06' } });
    expect(rootCalls().map((c) => c.body)).toEqual([{ FromDate: '2026-11-24', ThroughDate: '2027-06-07', Skip: 0, Take: 500 }]);
    // First (whatever the proposal lists do), so before the details too.
    const paths = mock.state.calls.map((c) => c.path);
    expect(paths[0]).toBe('/api/appointments/query');
    expect(paths.indexOf('/api/appointments/query')).toBeLessThan(paths.indexOf('/api/proposal/query'));
    expect([...store.roots]).toEqual([
      ['90003', 70001],
      ['90004', null],
      ['90006', null],
      ['90007', null],
    ]);
    expect(out.ran && out.result).toMatchObject({ status: 'ok', counts: { roots_read: true, roots_listed: 5, roots_named: 1, roots_left: 0 } });
    expect(store.log.indexOf('proposals.roots')).toBeLessThan(store.log.indexOf('proposals.apply'));
  });

  it('pages while ServiceMinder has more (Skip, Take 500)', async () => {
    mock.set({ csv: CSV, roots: { '90007': 70003 }, scenario: { queryPageSize: 2 } });
    await step();
    expect(rootCalls().map((c) => [c.body.Skip, c.body.Take])).toEqual([
      [0, 500],
      [2, 500],
      [4, 500],
    ]);
    expect(store.roots.get('90007')).toBe(70003);
  });

  it("a root Koala does not have yet (older than the proposals' window) is read with its details first, within the same limit", async () => {
    const old = smProposal({ id: 70009, contactId: 506, accepted: '2025-01-10', date: '2025-01-05', updated: '2025-01-10T00:00:00', lines: [smLine(0, 'Spray Foam Walls', 2200, 'Basement walls 400SQFT')] });
    mock.set({ csv: CSV, proposals: [...FIVE, old], roots: { '90003': 70009 } });
    const out = await step({ deps: { store, spacingMs: 100, maxDetails: 2 } });
    expect(details()).toEqual([70009, 70001]);
    expect(sent(70009)).toMatchObject({ id: 70009, contact_id: '506', accepted_on: '2025-01-10', total: 2200 });
    expect(out.ran && out.result).toMatchObject({ status: 'partial', counts: { roots_left: 0, details_left: 4 } });
  });

  it('a root whose details ServiceMinder refuses is said once and asked for again a day later, after the others', async () => {
    mock.set({ csv: CSV, roots: { '90003': 70777 } });
    const first = await step();
    expect(details()[0]).toBe(70777);
    expect(store.applied.at(-1)!.meta.details_refused).toEqual([70777]);
    expect(store.rootRefusals.get(70777)?.refusals).toBe(1);
    expect(first.ran && first.result.error).toContain('ServiceMinder refused its proposal 70777.');
    clock.t += 60 * 60_000;
    mock.state.calls.length = 0;
    const later = await step();
    expect(details()).not.toContain(70777);
    expect(later.ran && later.result).toMatchObject({ status: 'ok', counts: { details_waiting: 1, roots_left: 0 } });
    clock.t += 24 * 60 * 60_000;
    mock.state.calls.length = 0;
    await step();
    expect(details()).toContain(70777);
  });

  it('a root still to read when the limit is reached is said, and read by the next update', async () => {
    mock.set({ csv: CSV, roots: { '90003': 70701, '90004': 70702, '90006': 70703 } });
    const out = await step({ deps: { store, spacingMs: 0, maxDetails: 1 } });
    expect(details()).toEqual([70701]);
    expect(out.ran && out.result).toMatchObject({ status: 'partial', error_kind: 'lines_left', counts: { roots_left: 2 } });
    expect(out.ran && out.result.error).toContain('2 proposals bookings were booked from are read with the next update; the job says "being read" meanwhile.');
  });

  it('the appointment list failing fails nothing else: the proposals are saved, the jobs keep their roots, and the status says so', async () => {
    store.roots.set('90003', 70001);
    mock.set({ csv: CSV, scenario: { queryDown: true } });
    const out = await step();
    expect(details()).toEqual([70001, 70004, 70002, 70005, 70003]);
    expect(store.stored.get(70001)).toMatchObject({ lines_read: true, total: 4510 });
    expect(store.roots.get('90003')).toBe(70001);
    expect(out.ran && out.result).toMatchObject({ status: 'partial', error_kind: 'roots_unread', complete: true, counts: { roots_read: false } });
    expect(out.ran && out.result.error).toBe(
      'The proposal links (which proposal each booking was booked from) were not read this time: ServiceMinder is having trouble right now (HTTP 503). Koala tries again later. The jobs keep the ones read before.',
    );
  });

  it('a store that cannot keep the roots fails nothing else either', async () => {
    store.rootsFail = true;
    mock.set({ csv: CSV, roots: { '90003': 70001 } });
    const out = await step();
    expect(out.ran && out.result).toMatchObject({ status: 'partial', error_kind: 'roots_unread' });
    expect(store.stored.get(70001)).toMatchObject({ lines_read: true });
  });

  it('ServiceMinder asking Koala to slow down for a proposal list: no details are asked after it (the links were read first)', async () => {
    mock.set({ csv: CSV, roots: { '90003': 70001 } });
    let lists = 0;
    const busyOnSecond: typeof fetch = async (url, init) =>
      String(url).includes('/api/proposal/query') && ++lists === 2 ? new Response('Too Many Requests', { status: 429 }) : fetch(url, init);
    const out = await step({ api: { baseUrl, fetch: busyOnSecond, now: () => clock.t, sleep: async (ms) => void (clock.t += ms) } });
    expect(rootCalls()).toHaveLength(1);
    expect(store.roots.get('90003')).toBe(70001);
    expect(details()).toEqual([]);
    expect(out.ran && out.result).toMatchObject({ status: 'partial', complete: false, counts: { roots_read: true, details: 0 } });
    expect(out.ran && out.result.error).toContain('ServiceMinder asked Koala to slow down');
  });

  it('ServiceMinder asking Koala to slow down for the appointment list: nothing more is asked that update', async () => {
    mock.set({ csv: CSV, roots: { '90003': 70001 } });
    const slow: typeof fetch = async (url, init) => (String(url).includes('/api/appointments/query') ? new Response('Too Many Requests', { status: 429 }) : fetch(url, init));
    const out = await step({ api: { baseUrl, fetch: slow, now: () => clock.t, sleep: async (ms) => void (clock.t += ms) } });
    expect(proposalCalls()).toEqual([]);
    expect(store.applied).toHaveLength(0);
    expect(out.ran && out.result).toMatchObject({ status: 'failed', error_kind: 'busy', counts: { roots_read: false, details: 0 } });
    expect(out.ran && out.result.error).toContain('ServiceMinder asked Koala to slow down');
    // An update that starts on its own then asks for nothing while it waits (not even the links).
    clock.t += 60_000;
    mock.state.calls.length = 0;
    expect(await step({ trigger: 'open' })).toEqual({ ran: false, why: 'backoff' });
    expect(mock.state.calls).toHaveLength(0);
    expect(store.log.at(-1)).toBe('proposals.release');
  });

  it('ServiceMinder refusing its proposal lists: the links are read and kept all the same, a root Koala does not have is asked for (refused too: said once), and the read is recorded as failed', async () => {
    store.appointments = new Set(['90003', '90004']);
    mock.set({ csv: CSV, roots: { '90003': 70001, '90004': 0 }, scenario: { proposalsRefused: true } });
    for (const run of [1, 2, 3]) {
      mock.state.calls.length = 0;
      const out = await step({ trigger: 'open' });
      // Every update reads the links, the proposals waiting or not.
      expect(rootCalls(), `update ${run}`).toHaveLength(1);
      expect([...store.roots], `update ${run}`).toEqual([
        ['90003', 70001],
        ['90004', null],
      ]);
      if (run === 1) {
        expect(details()).toEqual([70001]);
        expect(store.applied.at(-1)!.meta.details_refused).toEqual([70001]);
        expect(store.rootRefusals.get(70001)?.refusals).toBe(1);
        expect(out.ran && out.result).toMatchObject({ status: 'failed', error_kind: 'refused', complete: false, counts: { roots_read: true, roots_named: 1 } });
        expect(out.ran && out.result.error).toContain('ServiceMinder refused its proposal list.');
        expect(out.ran && out.result.error).toContain('ServiceMinder refused its proposal 70001.');
      } else {
        expect(out).toMatchObject({ ran: false, why: 'backoff', roots: { mode: 'roots', counts: { roots_read: true } } });
        expect(proposalCalls()).toEqual([]);
      }
      // Within the wait after the first failure (5 minutes).
      clock.t += 2 * 60_000;
    }
  });

  it("ServiceMinder down for its proposals (HTTP 503): the links are read and kept; no details are asked (they would fail too and wait a day)", async () => {
    mock.set({ csv: CSV, roots: { '90003': 70001 }, scenario: { proposalsDown: true } });
    const out = await step();
    expect(rootCalls()).toHaveLength(1);
    expect(store.roots.get('90003')).toBe(70001);
    expect(details()).toEqual([]);
    expect(store.rootRefusals.size).toBe(0);
    expect(out.ran && out.result).toMatchObject({ status: 'failed', error_kind: 'unavailable', counts: { roots_read: true, roots_named: 1 } });
  });
});

// ---------------------------------------------------------------------------------------------
// In the whole update (lib/appointments/sync/run.ts)
// ---------------------------------------------------------------------------------------------

const SECRET = 'proposals-test-secret-0123456789abcdefghij';
const SAMPLE_CSV = fs.readFileSync(path.join(process.cwd(), 'lib', 'appointments', '__fixtures__', 'serviceminder-sample.csv'), 'utf8');

function syncStore(log: string[], key = MOCK_API_KEY) {
  const finished: Array<{ status: string; error_kind: string | null }> = [];
  return {
    finished,
    store: {
      claim: async () => 'r1',
      loadState: async () => ({ expected_columns: null, pending_download: null, last_attempt_at: AS_OF }),
      loadConnection: async () => ({ api_key_sealed: sealApiKey(key, SECRET), sm_user_id: MOCK_USER_ID, saved_at: SAVED_AT }),
      loadContext: async () => ({ ok: true as const, context: { saved: { services: [], people: [], parts: [] }, profiles: [], crews: [], crewMembers: [] } }),
      countScheduled: async () => 0,
      loadExisting: async () => ({ ok: true as const, rows: [] }),
      loadRemovedByUpdate: async () => ({ ok: true as const, rows: [] }),
      apply: async (_h: unknown, rows: unknown[]) => {
        log.push('appointments.apply');
        return { import_id: 'i1', added: rows.length, updated: 0, unchanged: 0, removed: 0, held: 0 };
      },
      finish: async (_run: string, r: { status: string; error_kind: string | null }) => {
        log.push('appointments.finish');
        finished.push(r);
        return true;
      },
      recordTest: async () => true,
    },
  };
}

describe('in the whole update', () => {
  const runDeps = (s: ReturnType<typeof syncStore>['store'], p: Store) => ({
    store: s as unknown as import('@/lib/appointments/sync/run').SyncStore,
    apiBase: baseUrl,
    keySecret: SECRET,
    now: () => new Date(clock.t),
    timeZone: NY,
    sleep: async (ms: number) => void (clock.t += ms),
    budgetMs: 5_000,
    proposals: { store: p, spacingMs: 0 },
  });

  it('records the appointments first, then reads the proposals under a lock of their own taken while the update held its lock', async () => {
    mock.set({ csv: SAMPLE_CSV });
    const log: string[] = [];
    const s = syncStore(log);
    const p = fakeStore(log);
    const out = await runServiceMinderSync('now', runDeps(s.store, p));
    expect(out).toMatchObject({ ran: true, status: 'ok', proposals: { ran: true, result: { status: 'ok' } } });
    expect(log).toEqual(['appointments.apply', 'proposals.claim', 'appointments.finish', 'proposals.roots', 'proposals.apply', 'proposals.finish']);
    expect(p.finished[0]!.run).toBe('r1');
  });

  it('an update whose appointments could not be saved records that first, then still reads the links whole: the database settles no tap on it (serviceminder_proposals_finish reads that record)', async () => {
    mock.set({ csv: SAMPLE_CSV });
    const log: string[] = [];
    const s = syncStore(log);
    s.store.apply = async () => {
      log.push('appointments.apply');
      throw new Error('statement timeout');
    };
    const p = fakeStore(log);
    const out = await runServiceMinderSync('now', runDeps(s.store, p));
    expect(out).toMatchObject({ ran: true, status: 'failed' });
    expect(s.finished[0]).toMatchObject({ status: 'failed', error_kind: 'apply_failed' });
    // The appointments' failure is recorded before the proposals step reads the list and records its
    // read: the order serviceminder_proposals_finish relies on to settle nothing on this update.
    expect(log).toEqual(['appointments.apply', 'proposals.claim', 'appointments.finish', 'proposals.roots', 'proposals.apply', 'proposals.finish']);
    expect(p.finished[0]!.result.counts).toMatchObject({ roots_read: true });
  });

  it('a slow ServiceMinder never holds back the appointments, and the proposals stay within their own time', async () => {
    mock.set({ csv: SAMPLE_CSV });
    const log: string[] = [];
    const s = syncStore(log);
    const p = fakeStore(log);
    const start = clock.t;
    const at: Record<string, number> = {};
    const store = {
      ...s.store,
      finish: async (run: string, r: { status: string; error_kind: string | null }) => {
        at.appointments = clock.t - start;
        return s.store.finish(run, r);
      },
    };
    // Each proposal request answers after 25 s (under the 30 s a request may take).
    const asked: number[] = [];
    const slow: typeof fetch = async (url, init) => {
      if (String(url).includes('/api/proposal/')) {
        asked.push(clock.t - start);
        clock.t += 25_000;
      }
      return fetch(url, init);
    };
    const timeouts = vi.spyOn(AbortSignal, 'timeout');
    try {
      const out = await runServiceMinderSync('now', { ...runDeps(store, p), fetch: slow });
      expect(out).toMatchObject({ ran: true, status: 'ok', proposals: { ran: true, result: { status: 'partial', complete: false } } });
      // The appointments were recorded before any proposal was asked for.
      expect(log.slice(0, 3)).toEqual(['appointments.apply', 'proposals.claim', 'appointments.finish']);
      expect(at.appointments).toBeLessThan(asked[0]! + 1);
      // No request starts once the proposals' 40 s are up, and none may take longer than what is left.
      expect(asked).toEqual([asked[0]!, asked[0]! + 25_000]);
      const proposalTimeouts = timeouts.mock.calls.map(([ms]) => ms).slice(-asked.length);
      expect(proposalTimeouts).toEqual([30_000, PROPOSALS_BUDGET_MS - 25_000]);
      expect(p.finished.at(-1)!.result.error).toContain('took too long');
    } finally {
      timeouts.mockRestore();
    }
  });

  it('another update still reading the proposals: this one reads none, and says so', async () => {
    mock.set({ csv: SAMPLE_CSV });
    const log: string[] = [];
    const p = fakeStore(log);
    p.claimOk = false;
    const out = await runServiceMinderSync('now', runDeps(syncStore(log).store, p));
    expect(out).toMatchObject({ ran: true, status: 'ok', proposals: { ran: false, why: 'busy' } });
    expect(log).toEqual(['appointments.apply', 'proposals.claim', 'appointments.finish']);
    expect(proposalCalls()).toHaveLength(0);
  });

  it('an update whose appointments took nearly all its time leaves the proposals to the next one', async () => {
    mock.set({ csv: SAMPLE_CSV });
    const log: string[] = [];
    const s = syncStore(log);
    const p = fakeStore(log);
    const store = {
      ...s.store,
      apply: async (h: unknown, rows: unknown[]) => {
        clock.t += RUN_LIMIT_MS - 3_000;
        return s.store.apply(h, rows);
      },
    };
    const out = await runServiceMinderSync('now', runDeps(store, p));
    expect(out).toMatchObject({ ran: true, status: 'ok', proposals: { ran: false, why: 'no_time' } });
    expect(log).toEqual(['appointments.apply', 'appointments.finish']);
    expect(proposalCalls()).toHaveLength(0);
  });

  it('a proposals failure never fails the appointments or changes what they did', async () => {
    mock.set({ csv: SAMPLE_CSV, scenario: { proposalsDown: true } });
    const log: string[] = [];
    const s = syncStore(log);
    const p = fakeStore(log);
    const out = await runServiceMinderSync('now', runDeps(s.store, p));
    expect(out).toMatchObject({ ran: true, status: 'ok', proposals: { ran: true, result: { status: 'failed' } } });
    expect(s.finished[0]!.status).toBe('ok');
    // And a store that throws is no different.
    const q = fakeStore(log);
    q.loadState = async () => {
      throw new Error('down');
    };
    q.finish = async () => {
      throw new Error('down');
    };
    mock.set({ scenario: { proposalsDown: false } });
    const out2 = await runServiceMinderSync('now', runDeps(syncStore(log).store, q));
    expect(out2).toMatchObject({ ran: true, status: 'ok' });
  });

  it('reads no proposals when ServiceMinder asked Koala to slow down for the appointments', async () => {
    mock.set({ csv: SAMPLE_CSV });
    const log: string[] = [];
    const s = syncStore(log);
    const asked: string[] = [];
    const busy: typeof fetch = async (url) => {
      asked.push(new URL(String(url)).pathname);
      return new Response('Too Many Requests', { status: 429 });
    };
    const out = await runServiceMinderSync('now', { ...runDeps(s.store, fakeStore(log)), fetch: busy });
    expect(out).toMatchObject({ ran: true, status: 'failed', result: { error_kind: 'busy' }, proposals: null });
    expect(asked.filter((p) => p.includes('/proposal/'))).toEqual([]);
    expect(log).toEqual(['appointments.finish']);
  });

  it('reads no proposals when ServiceMinder refused the key for the appointments', async () => {
    mock.set({ csv: SAMPLE_CSV });
    const log: string[] = [];
    const out = await runServiceMinderSync('now', runDeps(syncStore(log, 'a-wrong-key-0000').store, fakeStore(log)));
    expect(out).toMatchObject({ ran: true, status: 'failed', result: { error_kind: 'bad_key' }, proposals: null });
    expect(proposalCalls()).toHaveLength(0);
  });

  it('Test connection also counts the proposals the first update would bring', async () => {
    mock.set({ csv: SAMPLE_CSV });
    const log: string[] = [];
    const t = await testServiceMinderConnection(runDeps(syncStore(log).store, fakeStore(log)));
    expect(t.ok && t.proposals).toEqual({ ok: true, listed: 5, added: 5, changed: 0, unchanged: 0, accepted: 3, open: 2, complete: true, incomplete: null });
    expect(log).toEqual([]);
  });

  it('Test connection also says how many installs name their ServiceMinder proposal, and saves none', async () => {
    mock.set({ csv: SAMPLE_CSV, roots: { '90003': 70001, '90004': 0, '90001': 70002 } });
    const log: string[] = [];
    const p = fakeStore(log);
    // The owner's services as saved: the retrofits are installs, the evaluations estimate visits.
    const s = syncStore(log);
    const saved = { services: [{ name: 'Residential Retrofit', kind: 'install' as const }, { name: 'Evaluation', kind: 'estimate' as const }], people: [], parts: [] };
    const store = { ...s.store, loadContext: async () => ({ ok: true as const, context: { saved, profiles: [], crews: [], crewMembers: [] } }) };
    const t = await testServiceMinderConnection(runDeps(store as unknown as typeof s.store, p));
    // 90003 names its proposal; 90004 names none (0); 90001 is an estimate visit (not counted).
    expect(t.ok && t.proposalLinks).toMatchObject({ ok: true, named: 1, complete: true });
    expect(t.ok && t.proposalLinks && t.proposalLinks.ok && t.proposalLinks.installs).toBeGreaterThan(1);
    expect(p.roots.size).toBe(0);
    expect(log).toEqual([]);
  });

  // Test connection runs in a page action of 120 s (app/appointments/import/page.tsx maxDuration). A
  // slow ServiceMinder: the download never ready, each appointment list answer takes `apptMs`, each
  // proposal list answer `propMs` (on the test's clock). When each request starts, and when the test
  // was recorded.
  async function slowTest(apptMs: number, propMs: number) {
    mock.set({ csv: SAMPLE_CSV, scenario: { neverReady: true } });
    const log: string[] = [];
    const s = syncStore(log);
    const started: Array<{ at: number; path: string }> = [];
    let recordedAt: number | null = null;
    const slow: typeof fetch = async (url, init) => {
      const p = new URL(String(url)).pathname;
      started.push({ at: clock.t - NOW.getTime(), path: p });
      clock.t += p.endsWith('/appointments/query') ? apptMs : p.endsWith('/proposal/query') ? propMs : 0;
      return fetch(url, init);
    };
    const store = {
      ...s.store,
      recordTest: async () => {
        recordedAt = clock.t - NOW.getTime();
        log.push('test.recorded');
        return true;
      },
    };
    const deps = { ...runDeps(store as unknown as typeof s.store, fakeStore(log)), budgetMs: undefined, fetch: slow };
    const t = await testServiceMinderConnection(deps);
    return { t, started, recordedAt: recordedAt as number | null, log };
  }

  it('Test connection is recorded before its previews, which share one budget within RUN_LIMIT_MS: a slow ServiceMinder never holds the test back', async () => {
    const { t, started, recordedAt } = await slowTest(20_000, 14_000);
    expect(t.ok).toBe(true);
    // The appointments part: the download waited for, then the appointment list.
    const previews = started.filter((c) => c.at >= (recordedAt ?? Infinity));
    expect(recordedAt).not.toBeNull();
    expect(recordedAt!).toBeLessThanOrEqual(70_000);
    // Recorded before any proposal was asked for.
    expect(started.filter((c) => c.path.startsWith('/api/proposal/')).every((c) => c.at >= recordedAt!)).toBe(true);
    expect(previews.length).toBeGreaterThan(0);
    // No preview request starts once RUN_LIMIT_MS is up (each is cut at it): within the page's 120 s.
    expect(Math.max(...previews.map((c) => c.at))).toBeLessThan(RUN_LIMIT_MS);
    // One budget for both: what was left when the appointments were done, at most PROPOSALS_BUDGET_MS.
    expect(Math.max(...previews.map((c) => c.at)) - recordedAt!).toBeLessThan(PROPOSALS_BUDGET_MS);
    expect(t.ok && t.proposalLinks).toMatchObject({ ok: true });
  });

  it('Test connection with too little time left after the appointments checks no proposals and says so', async () => {
    const { t, started, recordedAt, log } = await slowTest(50_000, 14_000);
    expect(t.ok).toBe(true);
    expect(log).toEqual(['test.recorded']);
    expect(recordedAt!).toBeGreaterThan(RUN_LIMIT_MS - 10_000);
    expect(started.filter((c) => c.at >= recordedAt!)).toEqual([]);
    expect(t.ok && t.proposals).toMatchObject({ ok: false, notChecked: true });
    expect(t.ok && t.proposalLinks).toMatchObject({ ok: false, notChecked: true });
    expect(t.ok && t.proposals && !t.proposals.ok && t.proposals.error).toMatch(/not checked/i);
  });
});

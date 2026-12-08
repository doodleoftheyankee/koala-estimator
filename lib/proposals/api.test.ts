// ServiceMinder's proposals API against the stand-in (tests/mocks/serviceminder.mjs) on a free port:
// the list pages one after another (Skip, Take 500) and is complete only when it held all of Count;
// errors that come back as HTTP 200 with a ResultCode are errors, in plain words, never with the key;
// a page that fails after the first gives what came, not complete; the details carry the lines.
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createServiceMinderMock, MOCK_API_KEY } from '@/tests/mocks/serviceminder.mjs';
import { SAMPLE_PROPOSAL, smProposal } from './__fixtures__/proposals';
import { proposalDetails, queryProposals } from './api';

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

const FIVE = [SAMPLE_PROPOSAL, ...[70002, 70003, 70004, 70005].map((id, i) => smProposal({ id, contactId: 500 + i, accepted: i % 2 ? '2026-11-30' : null }))];
beforeEach(() => {
  mock.reset();
  mock.set({ proposals: FIVE });
});
const calls = () => mock.state.calls.filter((c) => c.path.startsWith('/api/proposal/'));

describe('queryProposals', () => {
  it('pages one after another, Skip and Take 500, and is complete when it held all of Count', async () => {
    mock.set({ scenario: { proposalPageSize: 2 } });
    const r = await queryProposals(MOCK_API_KEY, { Scope: 'all', IncludeContact: true }, { baseUrl });
    expect(r).toMatchObject({ ok: true, count: 5, complete: true, incomplete: null, pages: 3 });
    if (!r.ok) throw new Error('not ok');
    expect(r.proposals.map((p) => p.Id)).toEqual([70001, 70002, 70003, 70004, 70005]);
    expect(calls().map((c) => [c.body.Skip, c.body.Take, c.body.Scope, c.rightKey])).toEqual([
      [0, 500, 'all', true],
      [2, 500, 'all', true],
      [4, 500, 'all', true],
    ]);
    // The list carries no lines (the details do) and never the stand-in's own fields.
    expect(r.proposals[0]).not.toHaveProperty('ProposalLines');
    expect(r.proposals[0]).not.toHaveProperty('Updated');
    expect(r.proposals[0]).toHaveProperty('Contact.Name', 'Drew Sample');
  });

  it('asks for the scope and dates it is given: open, accepted since, updated since', async () => {
    const open = await queryProposals(MOCK_API_KEY, { Scope: 'open' }, { baseUrl });
    expect(open.ok && open.proposals.map((p) => p.Id)).toEqual([70002, 70004]);
    const accepted = await queryProposals(MOCK_API_KEY, { Scope: 'accepted', FromAccepted: '2026-11-29' }, { baseUrl });
    expect(accepted.ok && accepted.proposals.map((p) => p.Id)).toEqual([70003, 70005]);
    mock.set({ proposals: [{ ...SAMPLE_PROPOSAL, Updated: '2026-12-05T10:00:00' }, ...FIVE.slice(1)] });
    const changed = await queryProposals(MOCK_API_KEY, { Scope: 'all', UpdatedFrom: '2026-12-05T09:30:00' }, { baseUrl });
    expect(changed.ok && changed.proposals.map((p) => p.Id)).toEqual([70001]);
    expect(changed.ok && changed.proposals[0]).not.toHaveProperty('Contact');
  });

  it('says an error that comes back as HTTP 200 with a ResultCode, in plain words', async () => {
    mock.set({ scenario: { proposalsRefused: true } });
    expect(await queryProposals(MOCK_API_KEY, { Scope: 'all' }, { baseUrl })).toEqual({
      ok: false,
      error: { kind: 'refused', message: 'ServiceMinder refused its proposal list. ServiceMinder said: "Proposals are not enabled for this organization."' },
    });
    mock.set({ scenario: { proposalsRefused: false } });
    const wrong = await queryProposals('not-the-key', { Scope: 'all' }, { baseUrl });
    expect(wrong).toMatchObject({ ok: false, error: { kind: 'bad_key' } });
    mock.set({ scenario: { proposalsDown: true } });
    expect(await queryProposals(MOCK_API_KEY, { Scope: 'all' }, { baseUrl })).toMatchObject({ ok: false, error: { kind: 'unavailable', message: expect.stringContaining('HTTP 503') } });
  });

  it('never puts the key in a message', async () => {
    const echo: typeof fetch = async () => new Response(JSON.stringify({ ResultCode: 1, Message: `Key ${MOCK_API_KEY} is not allowed here` }), { status: 200, headers: { 'content-type': 'application/json' } });
    const r = await queryProposals(MOCK_API_KEY, { Scope: 'all' }, { baseUrl, fetch: echo });
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain(MOCK_API_KEY);
    expect(JSON.stringify(r)).toContain('[key]');
  });

  it('gives what came when a later page fails, not complete', async () => {
    mock.set({ scenario: { proposalPageSize: 2 } });
    let n = 0;
    const flaky: typeof fetch = async (input, init) => (++n === 2 ? new Response('busy', { status: 503 }) : fetch(input, init));
    const r = await queryProposals(MOCK_API_KEY, { Scope: 'all' }, { baseUrl, fetch: flaky });
    expect(r).toMatchObject({ ok: true, complete: false, count: 5, pages: 1, incomplete: expect.stringContaining('failed part way') });
    expect(r.ok && r.proposals).toHaveLength(2);
  });

  it('stops paging at the deadline: what came, not complete', async () => {
    mock.set({ scenario: { proposalPageSize: 1 } });
    let t = 0;
    const r = await queryProposals(MOCK_API_KEY, { Scope: 'all' }, { baseUrl, now: () => (t += 1000), deadline: 2500 });
    expect(r).toMatchObject({ ok: true, complete: false, incomplete: expect.stringContaining('took too long') });
  });

  it('asks for nothing past the deadline (not even a first page), and no request may take longer than what is left', async () => {
    const timeouts = vi.spyOn(AbortSignal, 'timeout');
    try {
      const late = await queryProposals(MOCK_API_KEY, { Scope: 'all' }, { baseUrl, now: () => 5000, deadline: 4000 });
      expect(late).toMatchObject({ ok: true, complete: false, pages: 0, proposals: [], incomplete: expect.stringContaining('took too long') });
      expect(calls()).toHaveLength(0);
      await queryProposals(MOCK_API_KEY, { Scope: 'all' }, { baseUrl, now: () => 1000, deadline: 8000 });
      expect(timeouts).toHaveBeenLastCalledWith(7000);
      await queryProposals(MOCK_API_KEY, { Scope: 'all' }, { baseUrl });
      expect(timeouts).toHaveBeenLastCalledWith(30_000);
      expect(await proposalDetails(MOCK_API_KEY, 70001, { baseUrl, now: () => 9000, deadline: 8000 })).toEqual({
        ok: false,
        error: { kind: 'unavailable', message: "ServiceMinder's proposal 70001 took too long; the rest comes with the next update." },
      });
      expect(calls()).toHaveLength(2);
    } finally {
      timeouts.mockRestore();
    }
  });

  it('is not complete when the answer does not say how many there are, and an answer that is not JSON is an error', async () => {
    const noCount: typeof fetch = async () => new Response(JSON.stringify({ ResultCode: 0, Proposals: [{ Id: 1 }] }), { status: 200 });
    expect(await queryProposals(MOCK_API_KEY, { Scope: 'all' }, { baseUrl, fetch: noCount })).toMatchObject({ ok: true, complete: false, count: null });
    const html: typeof fetch = async () => new Response('<html>Maintenance</html>', { status: 200 });
    expect(await queryProposals(MOCK_API_KEY, { Scope: 'all' }, { baseUrl, fetch: html })).toMatchObject({ ok: false, error: { kind: 'unavailable' } });
  });
});

describe('proposalDetails', () => {
  it('reads one proposal with its lines', async () => {
    const r = await proposalDetails(MOCK_API_KEY, 70001, { baseUrl });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.proposal.Id).toBe(70001);
    expect(r.proposal.ProposalLines).toHaveLength(11);
    expect(calls().at(-1)).toMatchObject({ path: '/api/proposal/details', rightKey: true, body: { Id: 70001 } });
  });

  it('says a proposal ServiceMinder does not have', async () => {
    expect(await proposalDetails(MOCK_API_KEY, 79999, { baseUrl })).toEqual({
      ok: false,
      error: { kind: 'refused', message: 'ServiceMinder refused its proposal 79999. ServiceMinder said: "Proposal not found."' },
    });
  });
});

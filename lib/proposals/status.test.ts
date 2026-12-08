// What the Schedule page says about the proposals: when they were last read and what came; a
// failure in plain words that says the appointments came in as usual; part of them, said as such.
import { describe, expect, it } from 'vitest';
import { describeProposals, parseProposalStatus } from './status';

const NOW = new Date('2026-12-08T15:00:00Z');
const row = (over: Record<string, unknown> = {}) =>
  parseProposalStatus({
    last_finished_at: '2026-12-08T14:30:00Z',
    last_success_at: '2026-12-08T14:30:00Z',
    last_status: 'ok',
    last_mode: 'full',
    last_counts: { added: 3, changed: 1, unchanged: 9 },
    last_error_kind: null,
    last_error: null,
    failures: 0,
    ...over,
  });

describe('describeProposals', () => {
  it('says nothing before the first read', () => {
    expect(describeProposals(null, NOW)).toEqual({ line: null, problem: null });
    expect(describeProposals(row({ last_finished_at: null, last_success_at: null }), NOW)).toEqual({ line: null, problem: null });
  });

  it('says when they were last read and what came', () => {
    expect(describeProposals(row(), NOW)).toEqual({ line: 'Proposals last read 9:30 AM: 3 new, 1 changed', problem: null });
    expect(describeProposals(row({ last_counts: { added: 0, changed: 0 } }), NOW).line).toBe('Proposals last read 9:30 AM');
  });

  it('says a failure in plain words: the appointments came in as usual', () => {
    const w = describeProposals(row({ last_status: 'failed', last_error: 'ServiceMinder is having trouble right now (HTTP 503). Koala tries again later.', failures: 2 }), NOW);
    expect(w.problem).toEqual({
      tone: 'warn',
      title: 'The 9:30 AM read of the proposals did not work',
      text: 'ServiceMinder is having trouble right now (HTTP 503). Koala tries again later. The appointments came in as usual; the proposals come with the next update (2 tries in a row did not work).',
    });
    expect(w.line).toBe('Proposals last read 9:30 AM');
  });

  it('says part of them came in', () => {
    const w = describeProposals(row({ last_status: 'partial', last_error: "3 proposals' lines come with the next update." }), NOW);
    expect(w.problem).toEqual({ tone: 'info', title: 'Part of the proposals came in', text: "3 proposals' lines come with the next update." });
  });

  it('reads no row that is not the status', () => {
    expect(parseProposalStatus({ last_status: 'maybe' })).toBeNull();
    expect(parseProposalStatus(null)).toBeNull();
  });
});

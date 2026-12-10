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

  it('says nothing while no update reads ServiceMinder (after a disconnect, or automatic updates off): never "the next update"', () => {
    expect(describeProposals(row(), NOW, { updating: false })).toEqual({ line: null, problem: null });
    expect(describeProposals(row({ last_status: 'failed', last_error: 'ServiceMinder did not answer.' }), NOW, { updating: false })).toEqual({ line: null, problem: null });
    expect(describeProposals(row(), NOW, { updating: true }).line).toBe('Proposals last read 9:30 AM: 3 new, 1 changed');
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

  it('never says the appointments came in when their own update did not work', () => {
    const failed = row({ last_status: 'failed', last_error_kind: 'busy', last_error: 'ServiceMinder asked Koala to slow down (its proposal list). Koala tries again later.', failures: 1 });
    const w = describeProposals(failed, NOW, { appointmentsFailed: true });
    expect(w.problem).toEqual({
      tone: 'warn',
      title: 'The 9:30 AM read of the proposals did not work',
      text: 'ServiceMinder asked Koala to slow down (its proposal list). Koala tries again later. The proposals come with the next update.',
    });
    expect(w.problem?.text).not.toMatch(/came in/);
    // The appointments' update went through: said as before.
    expect(describeProposals(failed, NOW, { appointmentsFailed: false }).problem?.text).toContain('The appointments came in as usual; the proposals come with the next update.');
  });

  it('says part of them came in', () => {
    const w = describeProposals(row({ last_status: 'partial', last_error: "3 proposals' lines come with the next update." }), NOW);
    expect(w.problem).toEqual({ tone: 'info', title: 'Part of the proposals came in', text: "3 proposals' lines come with the next update." });
  });

  it('says lines ServiceMinder refused, or a proposal it no longer has, as such: not as part of the proposals', () => {
    const refused = describeProposals(
      row({ last_status: 'partial', last_error_kind: 'details_refused', last_error: 'ServiceMinder refused its proposal 70003. Koala asks for its lines again tomorrow.' }),
      NOW,
    );
    expect(refused.problem).toEqual({ tone: 'info', title: 'Some proposals’ lines could not be read', text: 'ServiceMinder refused its proposal 70003. Koala asks for its lines again tomorrow.' });
    const gone = describeProposals(row({ last_status: 'partial', last_error_kind: 'proposals_gone', last_error: 'ServiceMinder no longer has proposal 70003: its lines cannot be read.' }), NOW);
    expect(gone.problem?.title).toBe('Some proposals’ lines could not be read');
    expect(gone.problem?.text).not.toMatch(/next update/);
    // The read after: nothing to say.
    expect(describeProposals(row({ last_status: 'ok', last_counts: { added: 0, changed: 0, details_waiting: 1 } }), NOW).problem).toBeNull();
  });

  it('says plainly that the proposal links were not read this time', () => {
    const text = 'The proposal links (which proposal each booking was booked from) were not read this time: ServiceMinder is having trouble right now (HTTP 503). Koala tries again later. The jobs keep the ones read before.';
    const w = describeProposals(row({ last_status: 'partial', last_error_kind: 'roots_unread', last_error: text }), NOW);
    expect(w.problem).toEqual({ tone: 'info', title: 'Proposal links were not read this time', text });
  });

  it('reads no row that is not the status', () => {
    expect(parseProposalStatus({ last_status: 'maybe' })).toBeNull();
    expect(parseProposalStatus(null)).toBeNull();
  });
});

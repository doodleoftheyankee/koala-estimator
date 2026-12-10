// Test connection's words for the proposal links say what the jobs will then do: never that a job asks
// the office to choose a proposal when there is none to choose (ServiceMinder's proposals could not be
// read), and never "being read" for a read that does not work.
import { describe, expect, it } from 'vitest';
import { linksPreviewWords } from './previewWords';

const proposalsOk = { ok: true as const, listed: 3, added: 3, changed: 0, unchanged: 0, accepted: 2, open: 1, complete: true, incomplete: null };
const proposalsRefused = { ok: false as const, error: 'ServiceMinder refused its proposal list. ServiceMinder said: "Proposals are not enabled for this organization."' };
const linksOk = { ok: true as const, installs: 3, named: 1, complete: true, incomplete: null };
const linksDown = { ok: false as const, error: 'ServiceMinder is having trouble right now (HTTP 503). Koala tries again later.' };

describe('linksPreviewWords', () => {
  it('links and proposals read: the named installs show their proposal; the others ask the office (one tap)', () => {
    const w = linksPreviewWords(linksOk, proposalsOk);
    expect(w.title).toBe('1 of 3 installs name their ServiceMinder proposal');
    expect(w.text).toBe(
      "1 of 3 installs on these days name their ServiceMinder proposal. On their jobs, Koala shows that proposal: what was sold and the crew's scope. For 2 installs booked without one, the job asks the office to choose the proposal (one tap), or to say there is none. Koala never guesses.",
    );
    expect(w.tone).toBe('info');
  });

  it('links read, proposals refused: no promise that a job asks the office (there is nothing to choose from)', () => {
    const w = linksPreviewWords(linksOk, proposalsRefused);
    expect(w.text).not.toMatch(/asks the office/);
    expect(w.text).toContain('the jobs show no sold proposal until they can be');
    expect(w.tone).toBe('warn');
  });

  it('links not read: each job asks the office from the customer’s accepted proposals; with no proposals either, the jobs show none', () => {
    expect(linksPreviewWords(linksDown, proposalsOk).text).toBe(
      'ServiceMinder is having trouble right now (HTTP 503). Koala tries again later. The appointments are not affected. Until it can be read, each job asks the office to choose its proposal from the customer’s accepted ones (one tap).',
    );
    const both = linksPreviewWords(linksDown, proposalsRefused);
    expect(both.text).not.toMatch(/asks the office/);
    expect(both.text).toContain('Until both can be read, the jobs show no sold proposal.');
  });

  it('not checked (no time left): said as such; a proposals preview not checked promises nothing either way', () => {
    expect(linksPreviewWords({ ok: false, error: 'Not checked.', notChecked: true }, proposalsOk)).toMatchObject({ tone: 'info', notChecked: true });
    expect(linksPreviewWords(linksOk, { ok: false, error: 'Not checked.', notChecked: true }).text).toContain('asks the office to choose the proposal');
  });
});

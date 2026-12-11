// The Connect ServiceMinder section and the Schedule page's status: the owner pastes the key and the
// ServiceMinder user id (with where to find them), then tests and turns on; once saved only the
// key's last 4 characters show, with Replace and Disconnect; the office sees the status only, never
// the key's end or the ServiceMinder user; problems and names that need a choice are said in plain
// words; Sync now for the owner and the office.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { SyncWords } from '@/lib/appointments/sync/status';

vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock('./syncActions', () => ({
  saveServiceMinderConnection: async () => null,
  saveServiceMinderConnectionForm: async () => null,
  disconnectServiceMinder: async () => null,
  testServiceMinderConnectionNow: async () => null,
  setAutomaticUpdates: async () => null,
  syncNow: async () => null,
  saveSyncChoices: async () => null,
}));
vi.mock('./actions', () => ({ previewAppointmentImport: async () => null, saveAppointmentImport: async () => null }));

const { pickChoice, ServiceMinderConnect, SyncChoices, TestPreview } = await import('./ServiceMinderConnect');
const { BAD_USER_WORDS } = await import('@/lib/appointments/sync/api');
const { SyncBar } = await import('../SyncBar');

const ON: SyncWords = { connected: true, on: true, updated: 'Last updated 10:32 AM', problem: null, needsChoice: null, problems: null, due: false, running: false };
const OFF: SyncWords = { connected: false, on: false, updated: null, problem: null, needsChoice: null, problems: null, due: false, running: false };
const SAVED = { last4: 'WXYZ', userId: '4242', savedAt: '2026-12-03T15:00:00Z' };
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
/** The text as it reads (quotes and apostrophes as typed). */
const reads = (html: string) => text(html).replace(/&#x27;/g, "'").replace(/&quot;/g, '"');

describe('Connect ServiceMinder: the owner', () => {
  it('not connected: the key and the user id, with where to find them, and Save', () => {
    const html = renderToStaticMarkup(<ServiceMinderConnect role="owner" secretSet connection={null} words={OFF} tested={false} statusError={null} />);
    expect(html).toContain('Connect ServiceMinder');
    expect(/<input[^>]*name="apiKey"[^>]*>/.exec(html)?.[0]).toMatch(/type="password"/);
    expect(html).toMatch(/<input[^>]*name="userId"/);
    expect(text(html)).toContain('Control Panel, API Keys, Add (leave Branding-scoped unchecked)');
    // The user box takes the user's email (Koala finds the id) or the user's number.
    expect(reads(html)).toContain("ServiceMinder user's email (or user id)");
    expect(text(html)).toContain('a user who can see Reports, e.g. the owner');
    expect(text(html)).toContain('Koala finds their user id');
    // A box for an email or a number: never type="email" (a number would be refused before it is sent).
    expect(/<input[^>]*name="userId"[^>]*>/.exec(html)?.[0]).not.toMatch(/type="email"/);
    expect(text(html)).not.toMatch(/page's address|\/User\/1234/);
    expect(html).toContain('>Save<');
    expect(html).not.toContain('Turn on automatic updates');
  });

  // Before the page's JavaScript has loaded (a slow phone), a tap on Save must not do the browser's
  // own submit of a form with no action: a GET that puts the key in the page's address and history.
  it("the key is never sent in the page's address: the form is React's action form, never a plain GET", () => {
    const html = renderToStaticMarkup(<ServiceMinderConnect role="owner" secretSet connection={null} words={OFF} tested={false} statusError={null} />);
    const form = /<form[^>]*>/.exec(html)?.[0] ?? '';
    expect(form).toMatch(/\saction="/);
    expect(form).not.toMatch(/method="get"/i);
  });

  it('with no key secret on the server: says what to add, and no form', () => {
    const html = renderToStaticMarkup(<ServiceMinderConnect role="owner" secretSet={false} connection={null} words={OFF} tested={false} statusError={null} />);
    expect(text(html)).toContain('Add SERVICEMINDER_KEY_SECRET in Vercel');
    expect(html).not.toMatch(/name="apiKey"/);
  });

  it('connected: only the last 4 characters, Test, Replace, Disconnect; Turn on waits for a test', () => {
    const html = renderToStaticMarkup(<ServiceMinderConnect role="owner" secretSet connection={SAVED} words={{ ...ON, on: false, updated: null }} tested={false} statusError={null} />);
    expect(text(html)).toContain('The key ending in WXYZ, as ServiceMinder user 4242');
    for (const b of ['Test connection', 'Replace key', 'Disconnect']) expect(html).toContain(`>${b}<`);
    expect(/<button[^>]*>Turn on automatic updates<\/button>/.exec(html)?.[0]).toMatch(/disabled=""/);
    expect(text(html)).toContain('Test the connection first');
    expect(html).not.toMatch(/name="apiKey"/);
    const tested = renderToStaticMarkup(<ServiceMinderConnect role="owner" secretSet connection={SAVED} words={{ ...ON, on: false, updated: null }} tested statusError={null} />);
    expect(/<button[^>]*>Turn on automatic updates<\/button>/.exec(tested)?.[0]).not.toMatch(/disabled=""/);
  });

  it('on: Turn off and Sync now, and the last update', () => {
    const html = renderToStaticMarkup(<ServiceMinderConnect role="owner" secretSet connection={SAVED} words={ON} tested statusError={null} />);
    expect(html).toContain('>Turn off automatic updates<');
    expect(html).toContain('>Sync now<');
    expect(text(html)).toContain('Last updated 10:32 AM');
    expect(text(html)).toContain('Automatic updates on');
  });
});

describe('Test connection: what came, and what an update would check', () => {
  type Tested = Parameters<typeof TestPreview>[0]['test'];
  const TESTED: Tested = {
    ok: true,
    window: { start: '2026-12-03', end: '2027-01-31' },
    preview: {
      filename: "ServiceMinder's download",
      rowCount: 0,
      cancelled: 0,
      counts: { added: 0, updated: 0, unchanged: 0, removed: 0 },
      window: { start: '2026-12-03', end: '2027-01-31' },
      windowFrom: 'chosen',
      outsideWindow: 0,
      rows: [],
      services: [],
      people: [],
      parts: [],
      team: [],
      removed: [],
      problems: [],
      cannotSave: null,
    },
    via: 'download',
    complete: true,
    part: false,
    incomplete: null,
    downloadProblem: null,
    missingColumns: [],
    missingQuestions: [],
    needsChoice: { services: [], people: [] },
    empty: null,
  };

  // Production, Dec 11: ServiceMinder did not know the saved user id, so the list answered every test.
  it('a user id ServiceMinder did not accept: said in the title, with what to do, ending with turning automatic updates on again', () => {
    const words = `${BAD_USER_WORDS} ServiceMinder said: "UserId not valid".`;
    const html = reads(renderToStaticMarkup(<TestPreview test={{ ...TESTED, via: 'query', downloadProblem: words, downloadProblemKind: 'bad_user' }} />));
    expect(html).toContain('ServiceMinder did not accept the user id, so the appointment list was read');
    expect(html).toContain(words);
    // Save turns automatic updates off until a test works: an owner who follows the words exactly
    // turns them on again, by the button's own name on this card.
    expect(html).toMatch(/tap Replace key, paste the API key again, type the email of a ServiceMinder user who can see Reports \(the owner, for example\), tap Save, then Test connection, then Turn on automatic updates \(saving turns them off\)\./);
    const card = renderToStaticMarkup(<ServiceMinderConnect role="owner" secretSet connection={SAVED} words={{ ...ON, on: false, updated: null }} tested={false} statusError={null} />);
    for (const b of ['Replace key', 'Test connection', 'Turn on automatic updates']) expect(card).toContain(`>${b}<`);
    // Any other reason keeps the plain title.
    const other = text(renderToStaticMarkup(<TestPreview test={{ ...TESTED, via: 'query', downloadProblem: 'ServiceMinder has too many downloads waiting for this account.', downloadProblemKind: 'busy' }} />));
    expect(other).toContain('The download could not be used, so the appointment list was read');
  });

  it('complete: no warning about what would be marked removed', () => {
    const html = text(renderToStaticMarkup(<TestPreview test={TESTED} />));
    expect(html).toContain('Nothing was saved');
    expect(html).not.toMatch(/Not complete|Part of the download/);
  });

  it('not complete: nothing would be marked removed', () => {
    const html = text(renderToStaticMarkup(<TestPreview test={{ ...TESTED, complete: false, incomplete: 'The appointment list came in more than one part.' }} />));
    expect(html).toContain('Not complete: nothing would be marked removed');
    expect(html).toContain('The appointment list came in more than one part.');
  });

  it("the business's own questions the appointments here have answers to, that ServiceMinder did not send, by name", () => {
    const missingQuestions = ['Attic access', 'How did you hear about us?'];
    const html = text(renderToStaticMarkup(<TestPreview test={{ ...TESTED, missingQuestions }} />));
    expect(html).toContain('ServiceMinder did not send 2 of the business’s own questions');
    expect(html).toContain('Missing: Attic access, How did you hear about us?. With automatic updates on, Koala would clear the answers to them on every appointment it updates.');
    // Read from the list, the answers are kept.
    const list = text(renderToStaticMarkup(<TestPreview test={{ ...TESTED, via: 'query', missingQuestions }} />));
    expect(list).toContain('an update keeps the answers each appointment already has');
    expect(text(renderToStaticMarkup(<TestPreview test={TESTED} />))).not.toContain('own questions');
  });

  it("answered by the appointment list: the download's columns are checked by the first update that reads it", () => {
    const html = text(renderToStaticMarkup(<TestPreview test={{ ...TESTED, via: 'query' }} />));
    expect(html).toContain('The download’s columns are checked later');
    expect(html).toContain('the first update that reads the download keeps its columns as the ones later updates expect');
    expect(html).toContain('If it lacks a column, or one of the business’s own questions, that the appointments here have values for, nothing is cleared');
    expect(html).toContain('the update says to test the connection again');
    expect(text(renderToStaticMarkup(<TestPreview test={TESTED} />))).not.toContain('checked later');
  });

  it('an empty download while Koala has bookings on these days: an update would change nothing, and says why', () => {
    const empty = 'ServiceMinder sent no appointments for these days, but Koala has 6 booked on them, so an update would change nothing (an empty download would mark them all removed).';
    const html = text(renderToStaticMarkup(<TestPreview test={{ ...TESTED, empty }} />));
    expect(html).toContain('ServiceMinder sent no appointments for these days');
    expect(html).toContain(empty);
    expect(text(renderToStaticMarkup(<TestPreview test={TESTED} />))).not.toContain('sent no appointments');
  });

  // Automatic updates check the download against the columns of the test they were turned on with:
  // after "ServiceMinder's download changed", a good test while they are on must be usable without
  // turning them off and on.
  it('a good test while automatic updates are on: Turn on again with this test, which takes what it read', () => {
    const again = { busy: false, disabled: false, onClick: () => {} };
    const html = renderToStaticMarkup(<TestPreview test={TESTED} again={again} />);
    expect(/<button[^>]*>Turn on again with this test<\/button>/.exec(html)?.[0]).not.toMatch(/disabled=""/);
    expect(text(html)).toContain('Automatic updates check ServiceMinder’s download against the columns of the test they were turned on with');
    expect(text(html)).toContain('later updates expect the columns this test read');
    // Read from the list, the next download is checked instead.
    const list = text(renderToStaticMarkup(<TestPreview test={{ ...TESTED, via: 'query' }} again={again} />));
    expect(list).toContain('the first update that reads the download is checked as above');
    // Off (Turn on is the switch), or not the owner: none.
    expect(renderToStaticMarkup(<TestPreview test={TESTED} />)).not.toContain('Turn on again');
    expect(renderToStaticMarkup(<TestPreview test={TESTED} again={{ ...again, busy: true }} />)).toContain('Turning on…');
  });

  it('part of a big download: only the appointments in it would be checked', () => {
    const incomplete = 'ServiceMinder had not finished preparing page 2 of the download (appointment 90004 on); the next update picks it up.';
    const html = text(renderToStaticMarkup(<TestPreview test={{ ...TESTED, complete: false, part: true, incomplete }} />));
    expect(html).toContain('Part of the download came: only the appointments in it would be checked');
    expect(html).toContain(incomplete);
    expect(html).not.toContain('nothing would be marked removed');
  });
});

describe('Connect ServiceMinder on a preview deployment (it shares the live database)', () => {
  it('says updates run only on the live app, and offers no form, test, switch, disconnect or Sync now', () => {
    for (const [words, connection] of [
      [OFF, null],
      [ON, SAVED],
    ] as const) {
      const html = renderToStaticMarkup(<ServiceMinderConnect role="owner" secretSet here={false} connection={connection} words={words} tested statusError={null} />);
      expect(text(html)).toContain('run only on the live app');
      expect(html).not.toMatch(/name="apiKey"|name="userId"/);
      for (const b of ['Save', 'Test connection', 'Replace key', 'Disconnect', 'Turn off automatic updates', 'Turn on automatic updates', 'Sync now']) expect(html).not.toContain(`>${b}<`);
    }
    // The status still shows.
    expect(text(renderToStaticMarkup(<ServiceMinderConnect role="office" secretSet here={false} connection={null} words={ON} tested statusError={null} />))).toContain('Last updated 10:32 AM');
  });
});

describe('Connect ServiceMinder: the office sees the status only', () => {
  it('no key, no user, no form, no test or disconnect', () => {
    const html = renderToStaticMarkup(
      <ServiceMinderConnect
        role="office"
        secretSet
        connection={null}
        words={{ ...ON, problem: { tone: 'bad', title: 'The 10:39 AM update did not work: ServiceMinder did not accept the API key', text: 'Check it in ServiceMinder.' } }}
        tested
        statusError={null}
      />,
    );
    expect(html).toContain('Automatic updates from ServiceMinder');
    expect(html).not.toContain('Connect ServiceMinder');
    expect(html).not.toMatch(/name="apiKey"|name="userId"/);
    for (const b of ['Test connection', 'Replace key', 'Disconnect', 'Turn off automatic updates', 'Turn on automatic updates']) expect(html).not.toContain(`>${b}<`);
    expect(text(html)).not.toMatch(/ending in|user 4242/);
    expect(text(html)).toContain('The 10:39 AM update did not work: ServiceMinder did not accept the API key');
    expect(html).toContain('>Sync now<');
  });
});

describe('Needs a choice', () => {
  it('a kind for each new service, a team member (or not on the team) for each new person', () => {
    const html = renderToStaticMarkup(
      <SyncChoices services={['Attic Plus']} people={['Jordan Placeholder']} team={[{ id: 'a9000000-0000-0000-0000-000000000001', label: 'Riley Tester · Estimator', role: 'estimator' }]} />,
    );
    expect(html).toContain('id="choices"');
    expect(html).toContain('aria-label="Kind of Attic Plus"');
    expect(html).toContain('aria-label="Team member for Jordan Placeholder"');
    expect(html).toContain('>Not on the team<');
    expect(text(html)).toContain('never guess');
    expect(renderToStaticMarkup(<SyncChoices services={[]} people={[]} team={[]} />)).toBe('');
  });
});

describe('choosing for several names in a row', () => {
  // React clears an event's currentTarget once the handler returns, and a state update for the
  // second choice runs after that: the choice must be read from the event at once.
  it('keeps each choice even when the event is gone by the time the state updates', () => {
    let pending: ((m: Record<string, string>) => Record<string, string>) | null = null;
    const set = (u: unknown) => void (pending = u as typeof pending);
    const event = { currentTarget: { value: 'none' } as { value: string } | null };
    pickChoice(set, 'Jamie Office')(event);
    event.currentTarget = null;
    expect(pending!({ 'Blake Installer': 'none', 'Taylor Fieldhand': 'none' })).toEqual({ 'Blake Installer': 'none', 'Taylor Fieldhand': 'none', 'Jamie Office': 'none' });
  });
});

describe('the Schedule page', () => {
  it('says when it was last updated, with Sync now for the owner and the office', () => {
    const html = renderToStaticMarkup(<SyncBar words={ON} canSync />);
    expect(text(html)).toContain('Last updated 10:32 AM');
    expect(html).toContain('Sync now');
  });

  it('says what went wrong, and what needs a choice, in plain words', () => {
    const html = renderToStaticMarkup(
      <SyncBar
        words={{
          ...ON,
          problem: { tone: 'bad', title: 'The 10:39 AM update did not work: ServiceMinder did not answer', text: 'ServiceMinder could not be reached. Koala tries again later.' },
          needsChoice: 'New in ServiceMinder, waiting for your choice: 1 service (Attic Plus).',
        }}
        canSync
      />,
    );
    expect(text(html)).toContain('The 10:39 AM update did not work: ServiceMinder did not answer');
    expect(text(html)).toContain('ServiceMinder could not be reached. Koala tries again later.');
    expect(text(html)).toContain('New in ServiceMinder, waiting for your choice: 1 service (Attic Plus).');
    expect(html).toContain('href="/appointments/import#choices"');
  });

  it('says how many rows of the last update had a problem, on the Schedule page and the import page', () => {
    const problems = '1 row ServiceMinder sent had a problem in the last update (left out, or an install with no crew). Importing a download of the same days by hand lists each one.';
    expect(text(renderToStaticMarkup(<SyncBar words={{ ...ON, problems }} canSync />))).toContain(problems);
    expect(text(renderToStaticMarkup(<ServiceMinderConnect role="office" secretSet connection={null} words={{ ...ON, problems }} tested statusError={null} />))).toContain(problems);
    expect(text(renderToStaticMarkup(<SyncBar words={ON} canSync />))).not.toContain('had a problem');
  });

  it('says when an update is running, and offers no Sync now while off', () => {
    expect(text(renderToStaticMarkup(<SyncBar words={{ ...ON, running: true }} canSync />))).toContain('Updating from ServiceMinder now');
    expect(renderToStaticMarkup(<SyncBar words={{ ...ON, on: false }} canSync />)).not.toContain('Sync now');
  });
});

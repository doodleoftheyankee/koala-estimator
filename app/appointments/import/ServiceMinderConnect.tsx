'use client';
// Automatic updates from ServiceMinder, at the top of the import page.
//  - The owner: paste the API key and the ServiceMinder user id (where to find them is written
//    under each field), Save; then Test connection (the import's preview of the days an update
//    covers, 14 days back to 180 ahead, nothing written), then Turn on automatic updates. While they
//    are on, a good test offers Turn on again with this test: updates check the download against the
//    columns of the test they were turned on with, so after ServiceMinder's download changed, this is
//    how a new test counts. Once saved, only the key's last 4 characters are shown, with Replace and
//    Disconnect. The key is never sent back to this page.
//  - The office: the status only (connected or not, on or off, last updated, any problem).
//  - Both: names new in ServiceMinder waiting for a choice (SyncChoices), and Sync now.
//  - On a deployment that is not the live app (a preview shares the live database): the status only,
//    with a word that updates run only on the live app.
import { useRouter } from 'next/navigation';
import { useActionState, useState, useTransition } from 'react';
import { Banner, Button, Field, Input, LoadingSteps, SectionHead, Select, Tag } from '@/components/daymark';
import { KpiStrip, type KpiItem } from '@/components/office';
import { APPOINTMENT_KINDS, KIND_LABELS, type AppointmentKind } from '@/lib/appointments/plan';
import { SOURCE_LABEL } from '@/lib/appointments/serviceminder';
import { NOT_HERE, WAITING_KEEPS, type SyncWords } from '@/lib/appointments/sync/status';
import { formatShortDateTime, plural } from '@/lib/format';
import { formatYmd } from '@/lib/jobs/dates';
import type { TeamOption } from '@/lib/office/appointmentImport';
import { Problems, Removed, Rows } from './ImportScreen';
import {
  disconnectServiceMinder,
  saveServiceMinderConnection,
  saveServiceMinderConnectionForm,
  saveSyncChoices,
  setAutomaticUpdates,
  syncNow,
  testServiceMinderConnectionNow,
  type TestResult,
} from './syncActions';

export interface ConnectProps {
  role: 'owner' | 'office';
  /** SERVICEMINDER_KEY_SECRET is set on the server (the owner is told when it is not). */
  secretSet: boolean;
  /** This deployment runs updates (the live app; serverEnv.serviceMinderSyncHere). A preview shows the status only. */
  here?: boolean;
  /** The owner's view of the saved key: its last 4 characters and the ServiceMinder user (null for the office). */
  connection: { last4: string; userId: string; savedAt: string } | null;
  words: SyncWords | null;
  /** A test with the saved key worked: automatic updates may be turned on. */
  tested: boolean;
  statusError: string | null;
}

type Note = { tone: 'ok' | 'bad'; text: string } | null;
type Tested = Extract<TestResult, { ok: true }>['test'];
type Answer = Awaited<ReturnType<typeof saveServiceMinderConnectionForm>>;

/** An action's answer as the section says it. */
const noteOf = (r: Answer | null): Note => (!r ? null : r.ok ? (r.message ? { tone: 'ok', text: r.message } : null) : { tone: 'bad', text: r.error });

const FAILED = "Can't reach Koala right now. Nothing was changed.";

export function ServiceMinderConnect({ role, secretSet, here = true, connection, words, tested, statusError }: ConnectProps) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [busy, setBusy] = useState<null | 'save' | 'test' | 'on' | 'off' | 'disconnect' | 'sync'>(null);
  // A Save tapped before the page's JavaScript loaded posts the form to its server action (never a GET
  // with the key in the address); the page comes back with the answer, shown here.
  const [posted, postAction] = useActionState(saveServiceMinderConnectionForm, null);
  const [note, setNote] = useState<Note>(() => noteOf(posted));
  const [replacing, setReplacing] = useState(false);
  const [test, setTest] = useState<Tested | null>(null);
  // On a preview the owner acts as the office does: the status only (the actions refuse there too).
  const owner = role === 'owner' && here;
  const connected = words?.connected ?? false;
  const on = words?.on ?? false;

  async function act(what: NonNullable<typeof busy>, fn: () => Promise<{ ok: boolean; message?: string; error?: string }>) {
    setBusy(what);
    setNote(null);
    try {
      const r = await fn();
      setNote(r.ok ? (r.message ? { tone: 'ok', text: r.message } : null) : { tone: 'bad', text: r.error ?? 'That did not work.' });
      if (r.ok && what === 'save') setReplacing(false);
    } catch {
      setNote({ tone: 'bad', text: FAILED });
    } finally {
      setBusy(null);
      start(() => router.refresh());
    }
  }

  async function runTest() {
    setBusy('test');
    setNote(null);
    setTest(null);
    try {
      const r = await testServiceMinderConnectionNow();
      if (r.ok) setTest(r.test);
      else setNote({ tone: 'bad', text: r.error });
    } catch {
      setNote({ tone: 'bad', text: FAILED });
    } finally {
      setBusy(null);
      start(() => router.refresh());
    }
  }

  const working = busy !== null || pending;
  const showForm = owner && secretSet && (!connected || replacing);

  return (
    <section aria-labelledby="sm-connect" className="plate space-y-4 p-4 md:p-5" data-testid="serviceminder-connect">
      <h2 id="sm-connect" className="text-[19px] font-extrabold text-ink">
        {owner ? `Connect ${SOURCE_LABEL}` : `Automatic updates from ${SOURCE_LABEL}`}
      </h2>
      {here ? null : (
        <Banner tone="info" live={false} title="Not on this copy of the app">
          {NOT_HERE}
        </Banner>
      )}
      <p className="text-[16px] font-medium text-ink-2">
        {`Once connected, Koala reads the appointments from ${SOURCE_LABEL} on its own (when someone opens the app, at most once an hour, and once a night), so nobody downloads and imports the file by hand. It reads from 14 days back to 180 days ahead, through the same import as a file.`}
      </p>

      {statusError ? <Banner tone="warn" live={false} title="The status could not be read">{statusError}</Banner> : null}

      {owner && !secretSet ? (
        <Banner tone="warn" live={false} title="Not set up on the server yet">
          {`Add SERVICEMINDER_KEY_SECRET in Vercel (Project, Settings, Environment Variables: a long random string, for example from "openssl rand -base64 32"), redeploy, then come back here to paste the key. It keeps the key locked when it is stored.`}
        </Banner>
      ) : null}

      <StatusLines words={words} connection={role === 'owner' ? connection : null} />

      {showForm ? (
        <form
          // Before the page's JavaScript has loaded: a POST to the server action (React renders the
          // form for it), so the key never goes in the address. Once loaded, onSubmit sends it and
          // keeps what was typed when it is refused.
          action={postAction}
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            const typed = new FormData(e.currentTarget);
            const fd = new FormData();
            for (const k of ['apiKey', 'userId']) fd.set(k, String(typed.get(k) ?? ''));
            void act('save', () => saveServiceMinderConnection(fd));
          }}
        >
          <Field
            label={`${SOURCE_LABEL} API key`}
            hint={`In ${SOURCE_LABEL}: Control Panel, API Keys, Add (leave Branding-scoped unchecked). Copy the key and paste it here. Koala keeps it locked on the server and shows only its last 4 characters.`}
          >
            <Input name="apiKey" type="password" autoComplete="off" spellCheck={false} required minLength={8} className="font-mono" />
          </Field>
          <Field
            label={`${SOURCE_LABEL} user id`}
            hint={`The downloads run as this ${SOURCE_LABEL} user, who must be allowed to see Reports. In ${SOURCE_LABEL}: Control Panel, Users, open the user: the id is in the page's address (…/User/1234) or on the user's details.`}
          >
            <Input name="userId" inputMode="text" autoComplete="off" spellCheck={false} required maxLength={100} />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="main" disabled={working} aria-busy={busy === 'save'}>
              {busy === 'save' ? 'Saving…' : 'Save'}
            </Button>
            {replacing ? (
              <Button type="button" variant="ghost" onClick={() => setReplacing(false)} disabled={working}>
                Keep the saved key
              </Button>
            ) : null}
          </div>
        </form>
      ) : null}

      {owner && connected && !replacing ? (
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => void runTest()} disabled={working || !secretSet} aria-busy={busy === 'test'}>
            {busy === 'test' ? 'Testing…' : 'Test connection'}
          </Button>
          {on ? (
            <Button variant="ghost" onClick={() => void act('off', () => setAutomaticUpdates(false))} disabled={working}>
              Turn off automatic updates
            </Button>
          ) : (
            <Button variant="main" onClick={() => void act('on', () => setAutomaticUpdates(true))} disabled={working || !tested} aria-busy={busy === 'on'}>
              {busy === 'on' ? 'Turning on…' : 'Turn on automatic updates'}
            </Button>
          )}
          <Button
            variant="ghost"
            onClick={() => {
              setReplacing(true);
              setTest(null);
            }}
            disabled={working}
          >
            Replace key
          </Button>
          <Button
            variant="danger"
            onClick={() => {
              if (window.confirm(`Disconnect ${SOURCE_LABEL}? The key is deleted and automatic updates stop. The appointments already here stay.`)) {
                void act('disconnect', () => disconnectServiceMinder());
              }
            }}
            disabled={working}
          >
            Disconnect
          </Button>
        </div>
      ) : null}
      {owner && connected && !on && !tested && !replacing ? (
        <p className="text-[15px] font-medium text-ink-2">Test the connection first: automatic updates turn on after a test that works with the saved key.</p>
      ) : null}

      {here && connected && on && !replacing ? (
        <div>
          <Button variant={owner ? 'ghost' : undefined} onClick={() => void act('sync', () => syncNow())} disabled={working} aria-busy={busy === 'sync'}>
            {busy === 'sync' ? 'Updating…' : 'Sync now'}
          </Button>
        </div>
      ) : null}

      {busy === 'test' ? (
        <LoadingSteps
          steps={[
            { label: `Asking ${SOURCE_LABEL} for 14 days back to 180 days ahead, the days an update covers (this can take up to a minute)`, state: 'doing' },
            { label: 'Comparing them with the appointments already here', state: 'todo' },
          ]}
        />
      ) : null}
      {busy === 'on' || busy === 'sync' ? <LoadingSteps steps={[{ label: `Reading ${SOURCE_LABEL} and updating the appointments`, state: 'doing' }]} /> : null}

      {note ? (
        <Banner tone={note.tone} title={note.tone === 'ok' ? 'Done' : 'Not done'}>
          {note.text}
        </Banner>
      ) : null}

      {test ? (
        <TestPreview
          test={test}
          again={owner && on ? { busy: busy === 'on', disabled: working, onClick: () => void act('on', () => setAutomaticUpdates(true)) } : null}
        />
      ) : null}
    </section>
  );
}

/** Connected or not, on or off, last updated, the last problem and any rows with a problem, in plain words. */
export function StatusLines({ words, connection }: { words: SyncWords | null; connection: ConnectProps['connection'] }) {
  if (!words) return null;
  return (
    <div className="space-y-2" data-testid="serviceminder-status">
      <p className="flex flex-wrap items-center gap-2 text-[16px] font-semibold text-ink">
        {words.connected ? <Tag tone="ok">Connected</Tag> : <Tag tone="line">Not connected</Tag>}
        {words.connected ? words.on ? <Tag tone="ok">Automatic updates on</Tag> : <Tag tone="warn">Automatic updates off</Tag> : null}
        {words.running ? <Tag tone="info">Updating now</Tag> : null}
      </p>
      {connection ? (
        <p className="text-[16px] font-medium text-ink-2">
          {`The key ending in ${connection.last4}, as ${SOURCE_LABEL} user ${connection.userId} (saved ${formatShortDateTime(connection.savedAt)}).`}
        </p>
      ) : null}
      {words.updated ? <p className="text-[16px] font-bold text-ink">{words.updated}</p> : null}
      {words.problem ? (
        <Banner tone={words.problem.tone} live={false} title={words.problem.title}>
          {words.problem.text}
        </Banner>
      ) : null}
      {words.problems ? <p className="text-[15px] font-medium text-ink-2">{words.problems}</p> : null}
    </div>
  );
}

/** Turn on again with a test, while automatic updates are on (the owner's). */
export interface TurnOnAgain {
  busy: boolean;
  disabled: boolean;
  onClick: () => void;
}

/**
 * What Test connection found: the import's preview of the days an update covers, and what to check
 * first. With `again` (automatic updates on), the way to make this test the one updates check against.
 */
export function TestPreview({ test, again = null }: { test: Tested; again?: TurnOnAgain | null }) {
  const p = test.preview;
  const items: KpiItem[] = [
    { key: 'added', label: 'Added', value: p.counts.added, detail: 'not here yet' },
    { key: 'updated', label: 'Changed', value: p.counts.updated, detail: 'here, but changed since' },
    { key: 'unchanged', label: 'Unchanged', value: p.counts.unchanged, detail: 'already here, no change' },
    { key: 'removed', label: 'Removed', value: p.counts.removed, detail: `here, but not in ${SOURCE_LABEL}` },
  ];
  const needs = test.needsChoice.services.length + test.needsChoice.people.length;
  return (
    <div className="space-y-4" data-testid="serviceminder-test">
      <Banner tone="ok" title={`${SOURCE_LABEL} answered`}>
        {`${plural(p.rowCount, 'appointment')} from ${formatYmd(test.window.start)} to ${formatYmd(test.window.end)} (the days an update covers), read from its ${test.via === 'download' ? 'download (the same file as the office’s CSV)' : 'appointment list'}${p.cancelled ? `, ${p.cancelled} cancelled (left out)` : ''}. Nothing was saved: this is what the first update would do.`}
      </Banner>
      {test.downloadProblem ? (
        <Banner tone="warn" live={false} title={`The download could not be used, so the appointment list was read`}>
          {test.downloadProblem}
        </Banner>
      ) : null}
      {test.via === 'query' ? (
        <Banner tone="info" live={false} title="The download’s columns are checked later">
          {`The appointment list answered this test, so the download’s columns are not known yet: the first update that reads the download keeps its columns as the ones later updates expect. If it lacks a column, or one of the business’s own questions, that the appointments here have values for, nothing is cleared: each appointment keeps what it has, and the update says to test the connection again.`}
        </Banner>
      ) : null}
      {test.proposals ? (
        test.proposals.ok ? (
          <Banner tone="info" live={false} title={`${plural(test.proposals.listed, 'proposal')} in ${SOURCE_LABEL}`}>
            <span data-testid="serviceminder-test-proposals">
              {`Open, and changed or accepted in the last 180 days: ${test.proposals.accepted} accepted, ${test.proposals.open} open. The first update would add ${test.proposals.added} and change ${test.proposals.changed} (${test.proposals.unchanged} as Koala has them), with their lines. Nothing was saved.`}
              {test.proposals.complete ? '' : ` Not every proposal could be listed: ${test.proposals.incomplete ?? 'the rest come with the updates.'}`}
            </span>
          </Banner>
        ) : test.proposals.notChecked ? (
          <Banner tone="info" live={false} title={`${SOURCE_LABEL}'s proposals were not checked`}>
            {`${test.proposals.error} The test itself went through. Updates bring the proposals in as usual.`}
          </Banner>
        ) : (
          <Banner tone="warn" live={false} title={`${SOURCE_LABEL}'s proposals could not be read`}>
            {`${test.proposals.error} The appointments are not affected: updates bring them in either way, and try the proposals again each time.`}
          </Banner>
        )
      ) : null}
      {test.proposalLinks ? (
        test.proposalLinks.ok ? (
          <Banner
            tone={test.proposalLinks.installs > 0 && test.proposalLinks.named === 0 ? 'warn' : 'info'}
            live={false}
            title={`${test.proposalLinks.named} of ${plural(test.proposalLinks.installs, 'install')} ${test.proposalLinks.installs === 1 ? 'names its' : 'name their'} ${SOURCE_LABEL} proposal`}
          >
            <span data-testid="serviceminder-test-links">
              {`${test.proposalLinks.named} of ${plural(test.proposalLinks.installs, 'install')} on these days ${test.proposalLinks.installs === 1 ? 'names its' : 'name their'} ${SOURCE_LABEL} proposal. On their jobs, Koala shows that proposal: what was sold and the crew's scope. `}
              {test.proposalLinks.named < test.proposalLinks.installs
                ? `For ${plural(test.proposalLinks.installs - test.proposalLinks.named, 'install')} booked without one, the job asks the office to choose the proposal (one tap), or to say there is none. Koala never guesses.`
                : 'Nothing for the office to choose.'}
              {test.proposalLinks.complete ? '' : ` Not every appointment could be read: ${test.proposalLinks.incomplete ?? 'the rest come with the updates.'}`}
            </span>
          </Banner>
        ) : test.proposalLinks.notChecked ? (
          <Banner tone="info" live={false} title="Which proposal each install was booked from was not checked">
            {`${test.proposalLinks.error} The test itself went through. Each update reads it as usual.`}
          </Banner>
        ) : (
          <Banner tone="warn" live={false} title="Which proposal each install was booked from could not be read">
            {`${test.proposalLinks.error} The appointments are not affected. Until it can be read, each job asks the office to choose its proposal.`}
          </Banner>
        )
      ) : null}
      {test.empty ? (
        <Banner tone="warn" live={false} title={`${SOURCE_LABEL} sent no appointments for these days`}>
          {test.empty}
        </Banner>
      ) : null}
      {!test.complete ? (
        <Banner tone="warn" live={false} title={test.part ? 'Part of the download came: only the appointments in it would be checked' : 'Not complete: nothing would be marked removed'}>
          {test.incomplete}
        </Banner>
      ) : null}
      {test.missingColumns.length ? (
        <Banner tone="warn" live={false} title={`${SOURCE_LABEL} did not send ${plural(test.missingColumns.length, 'column')} the office’s CSV has`}>
          {test.via === 'download'
            ? `Missing: ${test.missingColumns.join(', ')}. With automatic updates on, Koala would clear ${test.missingColumns.length === 1 ? 'it' : 'them'} on every appointment it updates. Turn them on only if that is fine; the office can keep importing the CSV by hand instead.`
            : `Missing: ${test.missingColumns.join(', ')}. Read from the appointment list, an update keeps what each appointment already has for ${test.missingColumns.length === 1 ? 'it' : 'them'}${test.missingColumns.some((c) => c === 'ServiceAgentName' || c === 'AdditionalAgents') ? ' (and its people, team member and crew together)' : ''}; new appointments come without ${test.missingColumns.length === 1 ? 'it' : 'them'} until the download can be used.`}
        </Banner>
      ) : null}
      {test.missingQuestions.length ? (
        <Banner tone="warn" live={false} title={`${SOURCE_LABEL} did not send ${test.missingQuestions.length} of the business’s own questions`}>
          {test.via === 'download'
            ? `Missing: ${test.missingQuestions.join(', ')}. With automatic updates on, Koala would clear the answers to ${test.missingQuestions.length === 1 ? 'it' : 'them'} on every appointment it updates. Turn them on only if that is fine; the office can keep importing the CSV by hand instead.`
            : `Missing: ${test.missingQuestions.join(', ')}. Read from the appointment list, an update keeps the answers each appointment already has; new appointments come without them until the download can be used.`}
        </Banner>
      ) : null}
      {needs ? (
        <Banner tone="warn" live={false} title={`${plural(needs, 'name')} new to Koala, waiting for a choice`}>
          {[
            test.needsChoice.services.length ? `Services: ${test.needsChoice.services.join(', ')}.` : null,
            test.needsChoice.people.length ? `People: ${test.needsChoice.people.join(', ')}.` : null,
            `Automatic updates never guess: until someone chooses below, appointments new to Koala with them are listed as Other, or with nobody assigned; ${WAITING_KEEPS}.`,
          ]
            .filter(Boolean)
            .join(' ')}
        </Banner>
      ) : null}
      <KpiStrip title="What an update would do" items={items} />
      {again ? (
        <div className="space-y-2" data-testid="serviceminder-again">
          <p className="text-[16px] font-medium text-ink-2">
            {`Automatic updates check ${SOURCE_LABEL}’s download against the columns of the test they were turned on with. If this preview is right, turn them on again with this test: ${test.via === 'download' ? 'later updates expect the columns this test read' : 'it read the appointment list, so the first update that reads the download is checked as above'}.`}
          </p>
          <Button variant="main" onClick={again.onClick} disabled={again.disabled} aria-busy={again.busy}>
            {again.busy ? 'Turning on…' : 'Turn on again with this test'}
          </Button>
        </div>
      ) : null}
      {p.problems.length ? <Problems preview={p} /> : null}
      {p.rowCount > 0 ? <Rows preview={p} /> : null}
      {p.removed.length ? <Removed preview={p} /> : null}
    </div>
  );
}

const NONE = '';

/**
 * A select's choice for a name. The value is read from the event at once: React clears the event's
 * currentTarget when the handler returns, and the state update can run after that (it does for the
 * second choice made in a row).
 */
export function pickChoice<V extends string>(set: (update: (m: Record<string, V>) => Record<string, V>) => void, name: string) {
  return (e: { currentTarget: { value: string } | null }) => {
    const value = (e.currentTarget?.value ?? '') as V;
    set((m) => ({ ...m, [name]: value }));
  };
}

/** Names new in ServiceMinder, each with its choice (never guessed), then Save choices. */
export function SyncChoices({ services, people, team }: { services: readonly string[]; people: readonly string[]; team: readonly TeamOption[] }) {
  const router = useRouter();
  const [kinds, setKinds] = useState<Record<string, AppointmentKind | ''>>({});
  const [who, setWho] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note>(null);
  const empty = !services.length && !people.length;
  if (empty && !note) return null;
  // Saved, and nothing waits for a choice any more: the card stays for its answer.
  if (empty && note) {
    return (
      <section id="choices" aria-label="Needs a choice" className="space-y-3" data-testid="serviceminder-choices">
        <Banner tone={note.tone} title={note.tone === 'ok' ? 'Saved' : 'Not saved'}>
          {note.text}
        </Banner>
      </section>
    );
  }

  async function save() {
    const choices = {
      services: Object.fromEntries(Object.entries(kinds).filter(([, k]) => k !== '')),
      people: Object.fromEntries(Object.entries(who).filter(([, v]) => v !== '').map(([n, v]) => [n, v === 'none' ? null : v])),
    };
    const fd = new FormData();
    fd.set('choices', JSON.stringify(choices));
    setBusy(true);
    setNote(null);
    try {
      const r = await saveSyncChoices(fd);
      setNote(r.ok ? { tone: 'ok', text: r.message ?? 'Saved.' } : { tone: 'bad', text: r.error });
    } catch {
      setNote({ tone: 'bad', text: FAILED });
    } finally {
      setBusy(false);
      router.refresh();
    }
  }

  const chosen = Object.values(kinds).some((k) => k !== '') || Object.values(who).some((v) => v !== '');
  return (
    <section id="choices" aria-labelledby="sm-choices" className="plate space-y-3 p-4 md:p-5" data-testid="serviceminder-choices">
      <SectionHead id="sm-choices" count={services.length + people.length}>
        Needs a choice
      </SectionHead>
      <p className="text-[16px] font-medium text-ink-2">
        {`New in ${SOURCE_LABEL}. Automatic updates never guess: until you choose, appointments new to Koala with these names are listed as Other, or with nobody assigned, and are on nobody's phone; ${WAITING_KEEPS}. Your choice is kept for every later update and import.`}
      </p>
      <ul className="divide-y divide-solid divide-line">
        {services.map((name) => (
          <li key={`s-${name}`} className="grid gap-2 py-3 first:pt-0 sm:grid-cols-[1fr_minmax(16rem,22rem)] sm:items-center">
            <p className="text-[17px] font-extrabold text-ink [overflow-wrap:anywhere]">
              {name} <span className="text-[15px] font-medium text-ink-2">(service)</span>
            </p>
            <Select aria-label={`Kind of ${name}`} value={kinds[name] ?? ''} onChange={pickChoice(setKinds, name)}>
              <option value="">Choose…</option>
              {APPOINTMENT_KINDS.map((k) => (
                <option key={k} value={k}>
                  {KIND_LABELS[k]}
                </option>
              ))}
            </Select>
          </li>
        ))}
        {people.map((name) => (
          <li key={`p-${name}`} className="grid gap-2 py-3 first:pt-0 sm:grid-cols-[1fr_minmax(16rem,22rem)] sm:items-center">
            <p className="text-[17px] font-extrabold text-ink [overflow-wrap:anywhere]">
              {name} <span className="text-[15px] font-medium text-ink-2">(person)</span>
            </p>
            <Select aria-label={`Team member for ${name}`} value={who[name] ?? NONE} onChange={pickChoice(setWho, name)}>
              <option value={NONE}>Choose…</option>
              <option value="none">Not on the team</option>
              {team.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </Select>
          </li>
        ))}
      </ul>
      <Button variant="main" onClick={() => void save()} disabled={busy || !chosen} aria-busy={busy}>
        {busy ? 'Saving…' : 'Save choices'}
      </Button>
      {note ? (
        <Banner tone={note.tone} title={note.tone === 'ok' ? 'Saved' : 'Not saved'}>
          {note.text}
        </Banner>
      ) : null}
    </section>
  );
}

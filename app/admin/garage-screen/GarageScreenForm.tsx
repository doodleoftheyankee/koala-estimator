'use client';
// Admin, "Garage screen": the TV's link and what it shows (owner), and its messages (owner and office).
import { useState, useSyncExternalStore, useTransition } from 'react';
import { Banner, Button, Card, Copy, ExternalLink, Field, Icon, Input, Plus, SwitchRow, Tag, Trash2, buttonClass, useToast } from '@/components/daymark';
import type { ActionResult } from '@/lib/admin/forms';
import { copyText } from '@/lib/copyText';
import { MESSAGE_HIDDEN, MESSAGE_MAX_COUNT, MESSAGE_MAX_LENGTH, MESSAGE_PRIVATE } from '@/lib/garage/messages';
import { addGarageMessage, makeGarageLink, removeGarageMessage, saveGarageScreen } from './actions';

export interface ScreenState {
  /** The day the link in use was made; null when none has been. */
  linkMade: string | null;
  on: boolean;
  lastName: boolean;
  street: boolean;
}
export interface GarageMessage {
  id: string;
  body: string;
  lastDay: string | null;
  ended: boolean;
  /** The TV leaves it out: it reads like something private (saved under an older rule). */
  hidden: boolean;
}

const UNREACHABLE = 'Koala could not be reached. Check the internet and try again.';
const useOrigin = () => useSyncExternalStore(() => () => undefined, () => window.location.origin, () => '');

export function ScreenCard({ state }: { state: ScreenState }) {
  const { show } = useToast();
  const origin = useOrigin();
  const [busy, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  // Only here, only until the page is left: Koala does not keep the link.
  const [path, setPath] = useState<string | null>(null);
  const link = path ? `${origin}${path}` : null;

  const make = () =>
    start(async () => {
      setError(null);
      const r = await makeGarageLink().catch(() => ({ ok: false as const, error: UNREACHABLE }));
      if (!r.ok) return setError(r.error);
      setPath(r.path);
      setAsking(false);
    });
  const save = (change: Partial<{ on: boolean; lastName: boolean; street: boolean }>) =>
    start(async () => {
      setError(null);
      const r: ActionResult = await saveGarageScreen({ on: state.on, lastName: state.lastName, street: state.street, ...change }).catch(() => ({ ok: false as const, error: UNREACHABLE, at: 0 }));
      if (r.ok) show({ tone: 'ok', message: r.message ?? 'Saved.' });
      else setError(r.error);
    });
  const copy = async () => {
    const ok = link !== null && (await copyText(link));
    show(ok ? { tone: 'ok', message: 'Link copied.' } : { tone: 'bad', message: 'The link could not be copied. Press and hold it to copy it.' });
  };

  return (
    <>
      <Card aria-labelledby="garage-link">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="garage-link" className="text-xl font-bold">
            The TV’s link
          </h2>
          {state.linkMade ? <Tag tone={state.on ? 'ok' : 'draft'}>{state.on ? 'On' : 'Off'}</Tag> : null}
        </div>

        {error ? (
          <div className="mt-3">
            <Banner tone="bad">{error}</Banner>
          </div>
        ) : null}

        {link ? (
          <div className="mt-3 space-y-3">
            <p className="font-bold">Your link is ready. Copy it now: Koala shows it only this once.</p>
            <p data-testid="garage-link" className="rounded-control border-solid border-[length:var(--bw)] border-line-strong bg-sunken px-3.5 py-3 text-[17px] break-all select-all">
              {link}
            </p>
            <div className="flex flex-wrap gap-3">
              <Button variant="main" icon={Copy} onClick={copy}>
                Copy the link
              </Button>
              <a href={link} target="_blank" rel="noreferrer" className={buttonClass()}>
                <Icon icon={ExternalLink} />
                Open the screen
              </a>
            </div>
          </div>
        ) : state.linkMade ? (
          <p className="mt-2 text-ink-2">
            Link made {state.linkMade}. For safety Koala does not keep the link. Lost it? Make a new one; the old one stops.
          </p>
        ) : (
          <p className="mt-2 text-ink-2">Make a private link, then open it in the TV’s web browser. The TV does not sign in.</p>
        )}

        <div className="mt-4 flex flex-wrap gap-3">
          {!state.linkMade ? (
            <Button variant="main" onClick={make} disabled={busy}>
              Make the link
            </Button>
          ) : asking ? (
            <div className="w-full space-y-3 rounded-control border-solid border-[length:var(--bw)] border-line-strong p-3.5" role="group" aria-label="Make a new link">
              <p>
                <b>Make a new link?</b> The old link stops at once, and the TV shows “This screen is off” until you open the new one on it.
              </p>
              <div className="flex flex-wrap gap-3">
                <Button variant="danger" onClick={make} disabled={busy}>
                  Yes, make a new link
                </Button>
                <Button onClick={() => setAsking(false)} disabled={busy}>
                  Keep the old one
                </Button>
              </div>
            </div>
          ) : (
            <>
              <Button onClick={() => save({ on: !state.on })} disabled={busy}>
                {state.on ? 'Turn off the screen' : 'Turn on the screen'}
              </Button>
              <Button variant="ghost" onClick={() => setAsking(true)} disabled={busy}>
                Make a new link
              </Button>
            </>
          )}
        </div>
      </Card>

      <Card aria-labelledby="garage-shows">
        <h2 id="garage-shows" className="text-xl font-bold">
          What the screen shows
        </h2>
        <p className="mt-1 text-ink-2">Each job’s time, crew, town, kind of work and status. Visitors may see it, so you can leave these out.</p>
        <div className="mt-3 space-y-3">
          <SwitchRow label="Show customer last names" hint="First names are left out. A name typed last name first needs its comma: “Lee, Pat”." checked={state.lastName} disabled={busy} onChange={(v) => save({ lastName: v })} />
          <SwitchRow label="Show street addresses" hint="Off, only the town shows." checked={state.street} disabled={busy} onChange={(v) => save({ street: v })} />
        </div>
      </Card>
    </>
  );
}

export function MessagesCard({ messages, today }: { messages: GarageMessage[]; today: string }) {
  const { show } = useToast();
  const [busy, start] = useTransition();
  const [body, setBody] = useState('');
  const [lastDay, setLastDay] = useState('');
  const [error, setError] = useState<string | null>(null);
  const full = messages.length >= MESSAGE_MAX_COUNT;
  const left = MESSAGE_MAX_LENGTH - [...body].length;

  const run = (action: () => Promise<ActionResult>, done?: () => void) =>
    start(async () => {
      setError(null);
      const r = await action().catch(() => ({ ok: false as const, error: UNREACHABLE, at: 0 }));
      if (!r.ok) return setError(r.error);
      done?.();
      show({ tone: 'ok', message: r.message ?? 'Saved.' });
    });

  return (
    <Card aria-labelledby="garage-messages">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="garage-messages" className="text-xl font-bold">
          Messages
        </h2>
        <span className="text-ink-2">
          {messages.length} of {MESSAGE_MAX_COUNT}
        </span>
      </div>
      <p className="mt-1 text-ink-2">Short notes that run along the bottom of the TV. {MESSAGE_PRIVATE}</p>

      {messages.length ? (
        <ul className="mt-3 divide-y divide-line border-y border-line" data-testid="garage-messages">
          {messages.map((m) => (
            <li key={m.id} className="flex items-center justify-between gap-3 py-2">
              <div className="min-w-0">
                <p className="font-bold break-words">{m.body}</p>
                {m.ended ? (
                  <p className="mt-0.5 flex flex-wrap items-center gap-2 text-ink-2">
                    <Tag tone="draft">Ended</Tag> Its last day was {m.lastDay}.
                  </p>
                ) : m.hidden ? (
                  <p className="mt-0.5 text-ink-2">
                    <Tag tone="warn" wrap>Not showing on the TV</Tag> {MESSAGE_HIDDEN}
                  </p>
                ) : (
                  <p className="text-ink-2">{m.lastDay ? `Shows until the end of ${m.lastDay}` : 'Shows until you remove it'}</p>
                )}
              </div>
              <Button variant="ghost" icon={Trash2} disabled={busy} aria-label={`Remove “${m.body}”`} onClick={() => run(() => removeGarageMessage(m.id))}>
                Remove
              </Button>
            </li>
          ))}
        </ul>
      ) : null}

      <form
        className="mt-4 space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          run(
            () => addGarageMessage({ body, lastDay }),
            () => {
              setBody('');
              setLastDay('');
            },
          );
        }}
      >
        {error ? <Banner tone="bad">{error}</Banner> : null}
        {full ? (
          <p className="text-ink-2">There is room for {MESSAGE_MAX_COUNT} messages. Remove one to add another.</p>
        ) : (
          <>
            <Field label="New message" hint={`${Math.max(0, left)} characters left`}>
              <Input value={body} onChange={(e) => setBody(e.target.value)} maxLength={MESSAGE_MAX_LENGTH} placeholder="Safety meeting Friday 7 AM" autoComplete="off" />
            </Field>
            <Field label="Last day to show (optional)" className="max-w-xs">
              <Input type="date" value={lastDay} min={today} onChange={(e) => setLastDay(e.target.value)} />
            </Field>
            <Button type="submit" icon={Plus} disabled={busy || !body.trim()}>
              Add the message
            </Button>
          </>
        )}
      </form>
    </Card>
  );
}

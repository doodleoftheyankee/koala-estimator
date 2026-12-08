'use client';
// Automatic updates from ServiceMinder on the Schedule page (/appointments), for the owner and the
// office: "Last updated 10:32 AM", what went wrong in plain words, how many rows had a problem, the
// names that need a choice (with the way to choose), and Sync now. An update that is due or running
// when the page opens is started by the server (lib/appointments/sync/server.ts startAutoSync); the
// page reloads its list a little later, a few times at most, to show what came in.
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { Banner, Button, RefreshCw } from '@/components/daymark';
import { SOURCE_LABEL } from '@/lib/appointments/serviceminder';
import type { SyncWords } from '@/lib/appointments/sync/status';
import type { ProposalWords } from '@/lib/proposals/status';
import { syncNow } from './import/syncActions';

/** How long after opening the page to look for what an update brought, and how many times at most. */
export const REFRESH_AFTER_MS = 12_000;
export const MAX_REFRESHES = 3;

export function SyncBar({ words, canSync, proposals = null }: { words: SyncWords; canSync: boolean; proposals?: ProposalWords | null }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);
  const refreshes = useRef(0);
  const waiting = words.on && (words.running || words.due);

  useEffect(() => {
    if (!waiting || refreshes.current >= MAX_REFRESHES) return;
    const t = setTimeout(() => {
      refreshes.current += 1;
      router.refresh();
    }, REFRESH_AFTER_MS);
    return () => clearTimeout(t);
  }, [waiting, router, words.updated]);

  async function now() {
    setBusy(true);
    setNote(null);
    try {
      const r = await syncNow();
      setNote(r.ok ? { tone: 'ok', text: r.message ?? 'Updated.' } : { tone: 'bad', text: r.error });
    } catch {
      setNote({ tone: 'bad', text: "Can't reach Koala right now. Nothing was changed." });
    } finally {
      setBusy(false);
      router.refresh();
    }
  }

  return (
    <div className="space-y-3" data-testid="sync-bar">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <p className="text-[16px] font-bold text-ink" data-testid="sync-updated">
          {words.updated ?? `Automatic updates from ${SOURCE_LABEL} are off`}
          {words.on && (words.running || busy) ? <span className="font-semibold text-ink-2">{` · Updating from ${SOURCE_LABEL} now…`}</span> : null}
        </p>
        {canSync && words.on ? (
          <Button size="sm" icon={RefreshCw} onClick={() => void now()} disabled={busy} aria-busy={busy}>
            {busy ? 'Updating…' : 'Sync now'}
          </Button>
        ) : null}
      </div>
      {proposals?.line ? (
        <p className="text-[15px] font-medium text-ink-2" data-testid="sync-proposals">
          {proposals.line}
        </p>
      ) : null}
      {words.problem ? (
        <Banner tone={words.problem.tone} live={false} title={words.problem.title}>
          {words.problem.text}
        </Banner>
      ) : null}
      {proposals?.problem ? (
        <Banner tone={proposals.problem.tone} live={false} title={proposals.problem.title}>
          <span data-testid="sync-proposals-problem">{proposals.problem.text}</span>
        </Banner>
      ) : null}
      {words.problems ? <p className="text-[15px] font-medium text-ink-2" data-testid="sync-problems">{words.problems}</p> : null}
      {words.needsChoice ? (
        <Banner
          tone="warn"
          live={false}
          title="Needs a choice"
          action={
            canSync ? (
              <Link href="/appointments/import#choices" prefetch={false} className="inline-flex min-h-11 items-center font-extrabold text-ink underline underline-offset-4">
                Choose
              </Link>
            ) : undefined
          }
        >
          {words.needsChoice}
        </Banner>
      ) : null}
      {note ? (
        <Banner tone={note.tone} title={note.tone === 'ok' ? 'Updated' : 'Not updated'}>
          {note.text}
        </Banner>
      ) : null}
    </div>
  );
}

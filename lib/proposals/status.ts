// What the Schedule page says about the proposals read from ServiceMinder (serviceminder_proposal_sync,
// owner and office only): when they were last read, and what went wrong in plain words. A failure
// here never stopped the appointments, and the words say so, unless the appointments' own update did
// not work either (then the page's banner above says that, and these words never contradict it).
// Lines ServiceMinder refused, or a proposal it no longer has, are said once (the read that found
// them), not as "the next update"; and so is a read of where each booking came from (the proposal
// links) that did not work: the jobs keep the links read before. While no update reads ServiceMinder
// (disconnected, automatic updates off, the key refused: serviceminder_updates_read) it says nothing:
// there is no next update to promise, and the jobs show what was last read. Pure.
import { z } from 'zod';
import { BUSINESS_TIME_ZONE, businessDate, formatShortDateTime, formatTime, plural } from '@/lib/format';

export const PROPOSAL_SYNC_COLUMNS = 'last_finished_at, last_success_at, last_status, last_mode, last_counts, last_error_kind, last_error, failures';

const when = z
  .string()
  .nullable()
  .optional()
  .transform((v) => v ?? null);
const rowSchema = z.object({
  last_finished_at: when,
  last_success_at: when,
  last_status: z.enum(['ok', 'partial', 'failed']).nullable().optional().transform((v) => v ?? null),
  last_mode: z.enum(['full', 'changes']).nullable().optional().transform((v) => v ?? null),
  last_counts: z.record(z.string(), z.unknown()).nullable().optional().transform((v) => v ?? {}),
  last_error_kind: when,
  last_error: when,
  failures: z.number().int().nullable().optional().transform((v) => v ?? 0),
});

export interface ProposalStatus {
  lastFinishedAt: string | null;
  lastSuccessAt: string | null;
  lastStatus: 'ok' | 'partial' | 'failed' | null;
  lastMode: 'full' | 'changes' | null;
  lastCounts: Record<string, unknown>;
  lastErrorKind: string | null;
  lastError: string | null;
  failures: number;
}

export function parseProposalStatus(v: unknown): ProposalStatus | null {
  const r = rowSchema.safeParse(v);
  if (!r.success) return null;
  const d = r.data;
  return {
    lastFinishedAt: d.last_finished_at,
    lastSuccessAt: d.last_success_at,
    lastStatus: d.last_status,
    lastMode: d.last_mode,
    lastCounts: d.last_counts,
    lastErrorKind: d.last_error_kind,
    lastError: d.last_error,
    failures: d.failures,
  };
}

export interface ProposalWords {
  /** "Proposals last read 10:32 AM: 3 new, 1 changed", or null when they were never read. */
  line: string | null;
  /** What went wrong with the last read, or null. */
  problem: { tone: 'warn' | 'info'; title: string; text: string } | null;
}

const at = (iso: string, now: Date, tz: string) => (businessDate(iso, tz) === businessDate(now, tz) ? formatTime(iso, tz) : formatShortDateTime(iso, tz));
const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

export function describeProposals(
  s: ProposalStatus | null,
  now: Date,
  {
    tz = BUSINESS_TIME_ZONE,
    appointmentsFailed = false,
    updating = true,
  }: {
    tz?: string;
    /** The appointments' last update did not work (appointment_sync_state). */
    appointmentsFailed?: boolean;
    /** An automatic update will read ServiceMinder (serviceminder_updates_read). */
    updating?: boolean;
  } = {},
): ProposalWords {
  if (!s || !s.lastFinishedAt || !updating) return { line: null, problem: null };
  const c = s.lastCounts;
  const what = [n(c.added) ? `${n(c.added)} new` : null, n(c.changed) ? `${n(c.changed)} changed` : null].filter(Boolean).join(', ');
  const line = s.lastSuccessAt ? `Proposals last read ${at(s.lastSuccessAt, now, tz)}${what && s.lastStatus !== 'failed' ? `: ${what}` : ''}` : 'Proposals not read from ServiceMinder yet';
  if (s.lastStatus === 'failed') {
    return {
      line,
      problem: {
        tone: 'warn',
        title: `The ${at(s.lastFinishedAt, now, tz)} read of the proposals did not work`,
        text: `${s.lastError ?? 'ServiceMinder did not answer.'} ${appointmentsFailed ? 'The proposals' : 'The appointments came in as usual; the proposals'} come with the next update${s.failures > 1 ? ` (${plural(s.failures, 'try', 'tries')} in a row did not work)` : ''}.`,
      },
    };
  }
  if (s.lastStatus === 'partial') {
    // Lines ServiceMinder refused, or proposals it no longer has: said once, nothing comes with the next update.
    const title =
      s.lastErrorKind === 'details_refused' || s.lastErrorKind === 'proposals_gone'
        ? 'Some proposals’ lines could not be read'
        : s.lastErrorKind === 'roots_unread'
          ? 'Proposal links were not read this time'
          : 'Part of the proposals came in';
    return { line, problem: { tone: 'info', title, text: s.lastError ?? 'The rest come with the next update.' } };
  }
  return { line, problem: null };
}

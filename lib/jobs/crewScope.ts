// The scope sold in ServiceMinder on the crew's phone: each job's lines from
// crew_serviceminder_scope_view (part, quantity, description; no price, no total; the hidden lines
// and every line that takes money off, a rebate or a discount, already left out, whatever the office
// shows of its part; what an accepted change order took off said as "Taken off: <part>", taken_off,
// and the line of work it took off whole left out; a change order's words Koala reads as neither
// removed work nor money said beside the work as "Changed by a change order: <part>", changed; on a
// job of two crews, only what the reading crew's own bookings bring), in order, put on the crew app's
// jobs (soldScope).
// Every text goes through the price rule again (scopeWords). A phone still on an app that does not
// show the sold scope (it does not send CREW_APP_SCOPE_HEADER) gets it in the notes it shows, so its
// crew still reads it; an app that shows it but does not know the takenOff or changed mark reads the
// words. Pure.
import { z } from 'zod';
import { scopeSummary } from '@/lib/proposals/scope';
import { scopeWords, type CrewJob, type SoldScopeLine } from './crew';

/** Columns of crew_serviceminder_scope_view the server reads (there is no money column to read). */
export const CREW_SCOPE_VIEW_COLUMNS = 'job_id, proposal_id, sort, line_no, part, quantity, description, taken_off, changed';

/** The header the crew app that shows the sold scope sends on its jobs request. */
export const CREW_APP_SCOPE_HEADER = 'x-koala-crew-scope';
export const CREW_APP_READS_SCOPE = 'serviceminder';

export function readsSoldScope(headers: Pick<Headers, 'get'>): boolean {
  return headers.get(CREW_APP_SCOPE_HEADER) === CREW_APP_READS_SCOPE;
}

const num = z
  .union([z.number(), z.string(), z.null()])
  .optional()
  .transform((v) => (v === null || v === undefined || (typeof v === 'string' && v.trim() === '') ? null : Number(v)))
  .pipe(z.number().finite().nullable());

export const crewScopeRowSchema = z.object({
  job_id: z.guid(),
  proposal_id: z.union([z.number(), z.string()]).transform(Number),
  sort: z.coerce.number(),
  line_no: z.coerce.number(),
  part: z.string().nullable().optional(),
  quantity: num,
  description: z.string().nullable().optional(),
  taken_off: z.boolean().nullable().optional(),
  changed: z.boolean().nullable().optional(),
});
export type CrewScopeRow = z.output<typeof crewScopeRowSchema>;

/** Each job's sold scope, in the view's order (the sold proposal, then bundled ones, then change orders). */
export function scopeByJob(rows: readonly CrewScopeRow[]): Map<string, SoldScopeLine[]> {
  const sorted = [...rows].sort((a, b) => a.job_id.localeCompare(b.job_id) || a.sort - b.sort || a.proposal_id - b.proposal_id || a.line_no - b.line_no);
  const out = new Map<string, SoldScopeLine[]>();
  for (const r of sorted) {
    const part = scopeWords(r.part);
    const description = scopeWords(r.description) || null;
    if (!part && !description) continue;
    const line: SoldScopeLine = r.taken_off
      ? { part, quantity: r.quantity, description, takenOff: true }
      : r.changed
        ? { part, quantity: r.quantity, description, changed: true }
        : { part, quantity: r.quantity, description };
    out.set(r.job_id, [...(out.get(r.job_id) ?? []), line]);
  }
  return out;
}

type ServerJob = Omit<CrewJob, 'actuals' | 'verified'>;

/**
 * The jobs with their sold scope: on the job (soldScope) for the app that shows it; in the notes it
 * shows (the estimator's, after what is there) for an app that does not.
 */
export function withSoldScope<J extends ServerJob>(jobs: readonly J[], rows: readonly CrewScopeRow[], app: { readsScope: boolean }): J[] {
  const scope = scopeByJob(rows);
  return jobs.map((j) => {
    const lines = scope.get(j.jobId);
    if (!lines?.length) return j;
    if (app.readsScope) return { ...j, soldScope: lines };
    const summary = scopeSummary(lines);
    const before = j.notes?.estimator ?? null;
    return { ...j, notes: { estimator: [before, summary].filter(Boolean).join('\n\n') || null, office: j.notes?.office ?? null } };
  });
}

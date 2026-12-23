// The crew app (/crew) by role. Every staff role opens it (the owner's request, Dec 2026):
//   - a crew: its own crew's jobs, to do the work (start, complete, actuals, the lists' ticks);
//   - the owner and the office: every crew's jobs, and they may do the same, as before;
//   - an estimator: every crew's jobs, to look only. No Start, no Complete, no actuals, no boxes to tick on the lists, no
//     blower door reading saved to a job. The screens show none of those, and the server refuses an
//     estimator's start, complete and actuals (app/api/crew, crew_set_job_status, sync_job_actuals).
// Nobody sees Koala's costs, margins or crew pay in the crew app: it has none. Pure.
import { plural } from '@/lib/format';
import type { Role } from '@/lib/pricing';

/** The role may start and complete jobs, enter actuals and tick the lists in the crew app. */
export const canWorkJobs = (role: Role): boolean => role !== 'estimator';

/** Said at the top of the crew app and of each job to someone who can only look. */
export const LOOK_ONLY_LINE = 'You are looking at the crew app. Only the crew and the office start jobs and enter actuals.';

/** With no signal, at the top of the job list: what the phone is doing. Someone who looks only has nothing to save. */
export const crewOfflineLine = (role: Role, unsynced: number): string =>
  canWorkJobs(role) ? `Saving on this phone.${unsynced ? ` ${plural(unsynced, 'job')} will sync when you have signal.` : ''}` : 'Showing the jobs saved on this phone.';

/** When the session expired, around "Sign in again": someone who looks only has no actuals waiting. */
export const crewSignedOutWords = (role: Role): { before: string; after: string } =>
  canWorkJobs(role)
    ? { before: 'Your session expired. Your actuals are saved on this phone.', after: 'to sync them.' }
    : { before: 'Your session expired. These are the jobs saved on this phone.', after: 'to see the latest.' };

/** The crew app's page name: a crew's own jobs, or the crew app for everyone else. */
export const crewAppTitle = (role: Role): string => (role === 'crew' ? 'Jobs' : 'Crew app');

/** Where the phone keeps whether the crew member signed in is on no crew (crewDb meta). */
export const noCrewKey = (userId: string): string => `noCrew:${userId}`;

/**
 * What the crew app says when there is no job to show: a crew member on no crew is told to ask the
 * office; a crew with no job, that jobs come once the office schedules them; anyone else, that no
 * crew has a job; and with no signal and nothing saved, to open the screen once with signal.
 */
export function crewEmptyState(o: { role: Role; online: boolean; noCrew: boolean }): { title: string; hint: string } {
  if (!o.online) {
    return { title: 'No jobs on this phone yet', hint: o.role === 'crew' ? 'Open this screen once with signal to load your jobs.' : 'Open this screen once with signal to load the jobs.' };
  }
  if (o.role !== 'crew') return { title: 'No crew jobs right now', hint: 'Jobs show here once they have a date or a crew has started them.' };
  if (o.noCrew) return { title: 'You are not on a crew yet', hint: 'Ask the office to add you to a crew. Your crew’s jobs then show here.' };
  return { title: 'No jobs for your crew right now', hint: 'New jobs show here once the office gives your crew a job with a date.' };
}

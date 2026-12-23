import { describe, expect, it } from 'vitest';
import { canWorkJobs, crewAppTitle, crewEmptyState, crewOfflineLine, crewSignedOutWords, LOOK_ONLY_LINE } from './crewApp';

describe('the crew app by role', () => {
  it('lets a crew, the owner and the office do the work; an estimator looks only', () => {
    expect((['crew', 'owner', 'office', 'estimator'] as const).map(canWorkJobs)).toEqual([true, true, true, false]);
    expect(LOOK_ONLY_LINE).toBe('You are looking at the crew app. Only the crew and the office start jobs and enter actuals.');
    expect((['crew', 'owner', 'office', 'estimator'] as const).map(crewAppTitle)).toEqual(['Jobs', 'Crew app', 'Crew app', 'Crew app']);
  });

  it('with no signal, says saving only to someone who can enter something', () => {
    expect(crewOfflineLine('crew', 0)).toBe('Saving on this phone.');
    expect(crewOfflineLine('owner', 2)).toBe('Saving on this phone. 2 jobs will sync when you have signal.');
    expect(crewOfflineLine('estimator', 1)).toBe('Showing the jobs saved on this phone.');
  });

  it('signed out, speaks of actuals only to someone who can enter them', () => {
    const said = (role: Parameters<typeof crewSignedOutWords>[0]) => {
      const w = crewSignedOutWords(role);
      return `${w.before} Sign in again ${w.after}`;
    };
    for (const role of ['crew', 'owner', 'office'] as const) expect(said(role)).toBe('Your session expired. Your actuals are saved on this phone. Sign in again to sync them.');
    expect(said('estimator')).toBe('Your session expired. These are the jobs saved on this phone. Sign in again to see the latest.');
  });

  it('says why the list is empty, for each person', () => {
    expect(crewEmptyState({ role: 'crew', online: true, noCrew: true })).toEqual({ title: 'You are not on a crew yet', hint: 'Ask the office to add you to a crew. Your crew’s jobs then show here.' });
    expect(crewEmptyState({ role: 'crew', online: true, noCrew: false }).title).toBe('No jobs for your crew right now');
    expect(crewEmptyState({ role: 'estimator', online: true, noCrew: false })).toEqual({ title: 'No crew jobs right now', hint: 'Jobs show here once they have a date or a crew has started them.' });
    expect(crewEmptyState({ role: 'owner', online: true, noCrew: false }).title).toBe('No crew jobs right now');
    // No signal: nobody is told they are on no crew (the phone cannot know), only how to load the jobs.
    expect(crewEmptyState({ role: 'crew', online: false, noCrew: true })).toEqual({ title: 'No jobs on this phone yet', hint: 'Open this screen once with signal to load your jobs.' });
    expect(crewEmptyState({ role: 'estimator', online: false, noCrew: false }).hint).toBe('Open this screen once with signal to load the jobs.');
  });
});

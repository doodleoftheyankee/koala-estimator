import type { Metadata } from 'next';
import { requireRole } from '@/lib/server/auth';
import { CrewApp } from './CrewApp';

export const metadata: Metadata = { title: 'Crew' };

// The offline-capable crew app: assigned jobs, scope, and actuals entry. Everything below this
// page runs client-side against IndexedDB; the service worker caches this page so it opens on a
// job site with no signal. Every staff role opens it (the owner's request, Dec 2026): a crew its own
// crew's jobs; the owner and the office every crew's, as before; an estimator every crew's, to look
// only (lib/jobs/crewApp.ts canWorkJobs; the server refuses an estimator's start, complete and actuals).
export default async function CrewPage() {
  const profile = await requireRole('crew', 'owner', 'office', 'estimator');
  return (
    <>
      {/* Whose page this is, for the service worker (public/sw.js noteRoleShell): the crew app opened by
          someone who also has the field app never makes this phone "a crew's phone". */}
      <span hidden data-koala-role={profile.role} />
      <CrewApp profile={{ userId: profile.userId, fullName: profile.fullName, role: profile.role }} />
    </>
  );
}

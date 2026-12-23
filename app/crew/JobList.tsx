'use client';
// The crew app's home: the header with the phone's one sync state, the Offline banner, the Load
// list (today's and tomorrow's jobs and booked installs), the booked installs from the booking
// system's download (CrewAppointments, shown even when the crew has no job in the app), then the
// jobs by section. A booking that is part of a job shows as that job only: one card per house.
// Everything reads from the phone's own copies, so it works with no signal.
import { useEffect, useState } from 'react';
import { crewDb, getCachedCrewAppointments, type ActualsSyncState, type LocalActuals, type LocalJob } from '@/lib/offline/crewDb';
import type { CachedProfile } from '@/lib/offline/db';
import { nyDate } from '@/lib/jobs/dates';
import { jobCardWhen } from '@/lib/jobs/loadList';
import { arrivalLine, crewListParts, unlinkedCrewAppointments, upcomingCrewAppointments, type CachedCrewAppointments } from '@/lib/jobs/crewAppointments';
import { CREW_SECTION_LABELS, CREW_SECTIONS, groupForCrew } from '@/lib/jobs/status';
import { canWorkJobs, crewAppTitle, crewEmptyState, LOOK_ONLY_LINE, noCrewKey } from '@/lib/jobs/crewApp';
import type { BookingFlag, CrewJob } from '@/lib/jobs/crew';
import { scopeParts } from '@/lib/proposals/scope';
import {
  Banner,
  CloudCheck,
  CloudOff,
  CloudUpload,
  EmptyState,
  Hammer,
  Monogram,
  RefreshCw,
  SectionHead,
  ShieldCheck,
  SyncIndicator,
  SyncNowButton,
  Tag,
  TriangleAlert,
  type LucideIcon,
  type TagTone,
} from '@/components/daymark';
import { num, plural } from '@/lib/format';
import { useLive } from '@/app/field/hooks';
import { CrewAppointments } from './CrewAppointments';
import { LoadList } from './LoadList';

/** The crew's actuals, as a status tag: icon + word + colour, like every status in the app. */
export const ACTUALS_BADGE: Record<ActualsSyncState, { tone: TagTone; icon: LucideIcon; label: string }> = {
  pending: { tone: 'warn', icon: CloudUpload, label: 'Not synced' },
  synced: { tone: 'ok', icon: CloudCheck, label: 'Synced' },
  // Verified is green everywhere, with the same shield as the office's job page (StatusBadge).
  locked: { tone: 'ok', icon: ShieldCheck, label: 'Verified' },
  invalid: { tone: 'bad', icon: TriangleAlert, label: 'Needs fixing' },
  error: { tone: 'warn', icon: RefreshCw, label: 'Retrying' },
};

/** A crew actuals tag. */
export function ActualsTag({ state }: { state: ActualsSyncState }) {
  const b = ACTUALS_BADGE[state];
  return (
    <Tag tone={b.tone} icon={b.icon}>
      {b.label}
    </Tag>
  );
}

const UNSYNCED: ReadonlySet<ActualsSyncState> = new Set(['pending', 'error', 'invalid']);

/** The current time, ticking each minute, so today and the booked installs' "as of" stay true. */
function useNow(everyMs = 60_000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), everyMs);
    return () => clearInterval(t);
  }, [everyMs]);
  return now;
}

export function JobList({
  profile,
  online,
  syncing,
  onOpen,
  onSync,
}: {
  profile: CachedProfile;
  online: boolean;
  syncing: boolean;
  onOpen: (id: string) => void;
  onSync: () => void;
}) {
  const jobs = useLive(() => crewDb().jobs.where('ownerId').equals(profile.userId).toArray(), [profile.userId], [] as LocalJob[]);
  const drafts = useLive(() => crewDb().actuals.toArray(), [], [] as LocalActuals[]);
  const draftByJob = new Map(drafts.map((d) => [d.jobId, d]));
  const unsynced = drafts.filter((d) => d.ownerId === profile.userId && UNSYNCED.has(d.syncState)).length;
  const cached = useLive(() => getCachedCrewAppointments(profile.userId), [profile.userId], null as CachedCrewAppointments | null);
  // A booking that is part of a job is that job's card, never a second one.
  const appointments = cached ? { ...cached, items: unlinkedCrewAppointments(cached.items, jobs.map((j) => j.job)) } : null;
  const groups = groupForCrew(jobs.map((j) => ({ ...j.job, id: j.id })));
  const now = useNow();
  const today = nyDate(now);
  const booked = upcomingCrewAppointments(appointments?.items ?? [], today);
  const show = crewListParts(jobs.length, booked, today);
  // A crew member on no crew is told so (the server said it with the jobs); an estimator looks only.
  const noCrew = useLive(() => crewDb().meta.get(noCrewKey(profile.userId)).then((r) => r?.value === true), [profile.userId], false);
  const works = canWorkJobs(profile.role);
  const empty = crewEmptyState({ role: profile.role, online, noCrew });

  return (
    <div className="pb-10">
      {/* The same header as the field list: the mark, the page name, the phone's one sync state. */}
      <header className="flex items-start gap-3 px-4 pt-4 lg:pt-8">
        <Monogram size={48} label="" className="mt-0.5 lg:hidden" />
        <div className="min-w-0 flex-1">
          <h1 className="text-[30px] leading-[1.07] font-extrabold tracking-[-0.02em] text-ink">{crewAppTitle(profile.role)}</h1>
          <SyncIndicator
            state={syncing ? 'syncing' : !online ? 'offline' : unsynced ? 'pending' : 'synced'}
            pending={unsynced}
            className="mt-0.5"
          />
        </div>
        <SyncNowButton online={online} syncing={syncing} onSync={onSync} />
      </header>

      {!works ? (
        <p className="px-4 pt-3 text-[15.5px] leading-snug font-semibold text-ink-2" data-testid="look-only">
          {LOOK_ONLY_LINE}
        </p>
      ) : null}

      {!online ? (
        <div className="px-4 pt-4">
          <Banner tone="hazard" icon={CloudOff} title="Offline." live={false}>
            Saving on this phone.{unsynced ? ` ${plural(unsynced, 'job')} will sync when you have signal.` : ''}
          </Banner>
        </div>
      ) : null}

      {/* What to load at the shop for today's and tomorrow's jobs and booked installs, at the top (works with no signal). */}
      {show.loadList ? (
        <div className="px-3 pt-4">
          <LoadList ownerId={profile.userId} jobs={jobs} appointments={booked} today={today} online={online} onOpen={onOpen} readOnly={!works} />
        </div>
      ) : null}

      {/* The booked installs, even when the crew has no job in the app yet. */}
      <CrewAppointments cache={appointments} today={today} online={online} now={now.getTime()} />

      {show.emptyState ? (
        <EmptyState
          className="px-4"
          icon={Hammer}
          title={empty.title}
          hint={empty.hint}
        />
      ) : null}

      {CREW_SECTIONS.map((section) =>
        groups[section].length ? (
          <section key={section} className="space-y-2.5 px-3 pt-4" aria-labelledby={`sec-${section}`}>
            <SectionHead id={`sec-${section}`} count={num(groups[section].length)} className="px-1">
              {CREW_SECTION_LABELS[section]}
            </SectionHead>
            <ul className="space-y-2">
              {groups[section].map((job) => (
                <li key={job.id}>
                  <JobCard job={job} draft={draftByJob.get(job.id)} today={today} onOpen={() => onOpen(job.id)} />
                </li>
              ))}
            </ul>
          </section>
        ) : null,
      )}
    </div>
  );
}

/** A booked job the office has to sort out: icon + word + colour. */
const BOOKING_FLAG_TAG: Record<BookingFlag, string> = {
  changed_after_start: 'Booking moved',
  booking_removed: 'Booking removed',
};

export function BookingFlagTag({ flag }: { flag: BookingFlag | null | undefined }) {
  if (!flag) return null;
  return (
    <Tag tone="warn" icon={TriangleAlert}>
      {BOOKING_FLAG_TAG[flag]}
    </Tag>
  );
}

/**
 * What a job card's last line says: its areas, or for a job booked with no Koala quote, what was sold
 * in ServiceMinder (each item once), else the booking's service and parts.
 */
export function jobScopeLine(job: Pick<CrewJob, 'areas' | 'booking'> & Partial<Pick<CrewJob, 'soldScope'>>): string {
  if (job.areas.length) return job.areas.map((a) => a.name).join(' · ');
  const sold = scopeParts(job.soldScope ?? []);
  if (sold.length) return sold.join(' · ');
  const b = job.booking;
  if (!b) return 'No areas';
  const parts = b.parts.map((p) => (p.count > 1 ? `${p.name} ×${p.count}` : p.name));
  return [b.service, ...parts].filter(Boolean).join(' · ') || 'Booked in ServiceMinder';
}

function JobCard({ job, draft, today, onOpen }: { job: CrewJob; draft: LocalActuals | undefined; today: string; onOpen: () => void }) {
  const hazards = job.areas.some((a) => a.hazards.length > 0);
  const when = jobCardWhen(job, today);
  const overdue = job.status === 'scheduled' && job.scheduledStart !== null && job.scheduledStart < today;
  const badge = draft && draft.syncState !== 'synced' ? draft.syncState : null;
  const arrival = job.status === 'scheduled' && job.booking ? arrivalLine(job.booking) : null;
  return (
    <button type="button" onClick={onOpen} className="block w-full rounded-2xl bg-white p-4 text-left shadow-sm ring-1 ring-slate-200 active:bg-slate-50">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className={overdue ? 'font-semibold text-amber-800' : 'font-semibold text-slate-900'}>
            {when}
            {overdue ? ' · not started' : ''}
          </p>
          {arrival ? <p className="text-sm font-medium text-slate-700">{arrival}</p> : null}
          <p className="truncate text-slate-800">{job.customer.name || 'No name on the booking'}</p>
          <p className="truncate text-sm text-slate-600">{[job.address.street, job.address.city].filter(Boolean).join(', ') || 'No address on the booking'}</p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <BookingFlagTag flag={job.booking?.flag} />
          {hazards ? (
            <Tag tone="bad" icon={TriangleAlert}>
              Hazards
            </Tag>
          ) : null}
          {badge ? <ActualsTag state={badge} /> : null}
        </div>
      </div>
      <p className="mt-2 text-xs text-slate-500">{jobScopeLine(job)}</p>
    </button>
  );
}

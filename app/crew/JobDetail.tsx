'use client';
// The crew's job screen: the field tech sheet (app/crew/TechSheet.tsx, the owner's approved design) with
// what the crew does on it: Start and Complete (with the actuals they need, and signal; while that card
// is not fully on screen, the Back bar carries a short Start or Complete: QuickAction.tsx), Undo start,
// what the booking says, the blower door test and the actuals. Everything reads from the phone's own
// copy of the job, the person's other jobs (the day's Load list lines), the Load list's and the work
// order's ticks (crewDb meta) and the blower door readings on the phone, so it opens with no signal.
import { useState } from 'react';
import { ALWAYS_BRING_KEY, crewDb, getOwnCachedJob, type CachedAlwaysBring, type LocalActuals, type LocalJob } from '@/lib/offline/crewDb';
import { setJobStatus, syncActuals } from '@/lib/offline/crewSync';
import { completionBlockers } from '@/lib/offline/crewSyncCore';
import { toggleLoaded } from '@/lib/offline/crewLoad';
import { getWorkTicks, toggleWorkDone } from '@/lib/offline/crewWork';
import { blowerDoorDb, formKey, type LocalContext } from '@/lib/offline/blowerDoor';
import { contextKey, mergeReadings, type LocalTest } from '@/lib/offline/blowerDoorCore';
import type { CachedProfile } from '@/lib/offline/db';
import { dayLabel, nyDate } from '@/lib/jobs/dates';
import { naturalKey, PRODUCT_LABELS, type CrewJob, type CrewJobBooking } from '@/lib/jobs/crew';
import { arrivalLine, crewWhenLine } from '@/lib/jobs/crewAppointments';
import { hasSoldScope } from '@/lib/jobs/crewPrices';
import type { ProductCode } from '@/lib/pricing';
import { Alert, Button } from '@/components/ui';
import { Card, jobBadgeStatus, RefreshCw, Smartphone, StatusBadge, Tag } from '@/components/daymark';
import { useLive } from '@/app/field/hooks';
import { ActualsForm } from './ActualsForm';
import { ActualsTag } from './JobList';
import { useActualsEditor } from './useActualsEditor';
import { BlowerDoorLink } from '@/app/field/blower-door/BlowerDoorLink';
import {
  alwaysBringLines,
  bookedOnLine,
  isBookedOnly,
  otherAddress,
  siteDays,
  streetOn,
  ticksKey,
  type EquipmentLine,
  type LoadLine,
  type Ticks,
} from '@/lib/jobs/loadList';
import { blowerDoorKit, jobTruckLoad, sheetJob, type WorkTicks } from '@/lib/jobs/techSheet';
import { crewCanUndoStart } from '@/lib/jobs/status';
import { BookingWords } from './CrewAppointments';
import { TechSheetView } from './TechSheet';
import { JobRoof } from './RoofCard';
import { canWorkJobs, LOOK_ONLY_LINE } from '@/lib/jobs/crewApp';
import { QuickAction, useFullyShown, type Busy } from './QuickAction';

type Message = { tone: 'red' | 'green' | 'amber'; text: string; blockers?: string[] };

export function JobDetail({
  id,
  profile,
  online,
  onBack,
  requestSync,
  onAuthError,
}: {
  id: string;
  profile: CachedProfile;
  online: boolean;
  onBack: () => void;
  requestSync: () => void;
  onAuthError: (e: unknown) => void;
}) {
  // Only the signed-in person's own copy: a job another person left on a shared phone is not on it for them.
  const cached = useLive<LocalJob | undefined | 'loading'>(() => getOwnCachedJob(id, profile.userId), [id, profile.userId], 'loading');
  const editor = useActualsEditor(id, requestSync);
  const [busy, setBusy] = useState<Busy>(null);
  const [message, setMessage] = useState<Message | null>(null);
  // Start or Complete on the first screen: the Back bar carries it while the card's button is not fully shown.
  const [mainEl, setMainEl] = useState<HTMLDivElement | null>(null);
  const [headerEl, setHeaderEl] = useState<HTMLElement | null>(null);
  const mainShown = useFullyShown(mainEl, headerEl);
  const owner = profile.userId;
  // An estimator looks only: no Start, no Complete, no actuals, no ticks (the server refuses them too).
  const readOnly = !canWorkJobs(profile.role);
  // The person's jobs on the phone (a day's Load list line adds them up), the sheet's ticks, the owner's
  // always-bring list and this job's blower door readings: all from the phone.
  const mine = useLive<LocalJob[]>(() => crewDb().jobs.where('ownerId').equals(owner).toArray(), [owner], []);
  const ticks = useLive<WorkTicks>(() => getWorkTicks(owner, id), [owner, id], {});
  const always = useLive<CachedAlwaysBring | undefined>(() => crewDb().meta.get(ALWAYS_BRING_KEY).then((r) => r?.value as CachedAlwaysBring | undefined), [], undefined);
  const bdContext = { kind: 'job' as const, id, label: null };
  const bdSaved = useLive<LocalContext | undefined>(() => blowerDoorDb().contexts.get(formKey(owner, bdContext)), [owner, id], undefined);
  const bdLocal = useLive<LocalTest[]>(
    () =>
      blowerDoorDb()
        .tests.where('contextKey')
        .equals(contextKey(bdContext))
        .and((t) => t.ownerId === owner)
        .toArray(),
    [owner, id],
    [],
  );
  const job0 = cached && cached !== 'loading' ? sheetJob(cached.job) : null;
  const loads = job0 !== null && (job0.status === 'scheduled' || job0.status === 'in_progress');
  const loadDate = loads ? (siteDays(job0)[0] ?? null) : null;
  const dayKey = loadDate ? ticksKey(owner, loadDate) : '';
  const stored = useLive<{ key: string; ticks: Ticks }>(
    () => (dayKey ? crewDb().meta.get(dayKey).then((r) => ({ key: dayKey, ticks: (r?.value as Ticks | undefined) ?? {} })) : Promise.resolve({ key: '', ticks: {} })),
    [dayKey],
    { key: dayKey, ticks: {} },
  );
  // Another day's ticks never show for a moment.
  const dayTicks = stored.key === dayKey ? stored.ticks : {};

  const back = async () => {
    await editor.flush();
    onBack();
  };

  if (cached === 'loading') return <div className="p-6 text-center text-ink-2">Loading job…</div>;
  if (!cached || !job0) {
    return (
      <div className="space-y-3 p-4">
        <Alert tone="amber">This job is no longer on this phone. It may have been reassigned or finished more than two weeks ago.</Alert>
        <Button variant="secondary" onClick={onBack}>
          ‹ Back to jobs
        </Button>
      </div>
    );
  }

  const job = job0;
  const draft = editor.record;
  const today = nyDate(new Date());
  const jobs = mine.map((j) => (j.id === job.jobId ? job : sheetJob(j.job)));
  const readings = mergeReadings(bdSaved?.tests ?? [], bdLocal);
  const load = jobTruckLoad(job, jobs, today);
  // The blower door kit while its work is still to do (a test-out after a test-in, or work that calls
  // for one: blower door assisted air sealing), as the day's Load list has it; then the always-bring list.
  const kit = load.tickable && load.date ? blowerDoorKit(job, readings.map((r) => r.test), streetOn(job, load.date)) : null;
  const equipment: EquipmentLine[] = load.tickable && load.date ? [...(kit ? [kit] : []), ...alwaysBringLines(always?.items ?? [])] : [];

  async function changeStatus(kind: 'start' | 'undo') {
    setBusy(kind);
    setMessage(null);
    try {
      const r = await setJobStatus(id, kind === 'start' ? 'in_progress' : 'scheduled');
      setMessage(r.ok ? { tone: 'green', text: kind === 'start' ? 'Job started.' : 'Back to scheduled.' } : { tone: 'red', text: r.error });
    } catch (e) {
      onAuthError(e);
    } finally {
      setBusy(null);
    }
  }

  async function complete() {
    setMessage(null);
    await editor.flush();
    const stored = await crewDb().actuals.get(id);
    const blockers = stored ? completionBlockers(job, stored.rows) : ['The actuals are not on this phone yet. Sync and try again.'];
    if (blockers.length) {
      setMessage({ tone: 'amber', text: 'Fill in the actuals before completing the job:', blockers });
      return;
    }
    setBusy('complete');
    try {
      // Complete only once the server has every number the crew typed. A merge with someone
      // else's newer values goes out in a second round.
      let { record } = await syncActuals(id, profile.userId);
      if (record?.syncState === 'pending') ({ record } = await syncActuals(id, profile.userId));
      if (!record || record.syncState !== 'synced') {
        setMessage({ tone: 'red', text: `The actuals did not sync, so the job was not completed. ${record?.lastError ?? ''}`.trim() });
        return;
      }
      const r = await setJobStatus(id, 'completed');
      setMessage(r.ok ? { tone: 'green', text: 'Job completed. Thanks!' } : { tone: 'red', text: r.error, blockers: r.blockers });
      requestSync();
    } catch (e) {
      onAuthError(e);
    } finally {
      setBusy(null);
    }
  }

  const values = editor.values;
  const merged = draft && values ? draft.rows.map((r) => ({ ...r, ...(values[naturalKey(r.areaId, r.product)] ?? {}) })) : [];
  const remaining = draft && values ? completionBlockers(job, merged).length : null;

  // The Back bar's Start or Complete: to the card (where the answer, or why not, shows), then do it.
  const quick = () => {
    const still = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    mainEl?.scrollIntoView({ block: 'center', behavior: still ? 'auto' : 'smooth' });
    if (!online || busy !== null) return;
    if (job.status === 'scheduled') void changeStatus('start');
    else if (job.status === 'in_progress') void complete();
  };

  const toggleWork = (key: string) => {
    toggleWorkDone(owner, id, key).catch((e) => console.error('[tech sheet] could not keep the tick on this phone', e));
  };
  const toggleLoad = (line: LoadLine | EquipmentLine) => {
    if (!load.date) return;
    toggleLoaded(owner, load.date, line, today).catch((e) => console.error('[load list] could not keep the tick on this phone', e));
  };

  return (
    <div className="pb-16">
      <header ref={setHeaderEl} className="sticky top-0 z-10 border-b border-solid border-line bg-surface/95 backdrop-blur">
        <div className="flex items-center gap-2 px-2 py-2">
          <Button variant="ghost" size="sm" onClick={back} aria-label="Back to jobs">
            ‹ Back
          </Button>
          <div className="min-w-0 flex-1">
            <p className="truncate font-semibold text-ink">{job.customer.name || 'No name on the booking'}</p>
            <p className="truncate text-[15px] text-ink-2">{job.address.street}</p>
          </div>
          {!readOnly && (job.status === 'scheduled' || job.status === 'in_progress') && !mainShown ? (
            <QuickAction status={job.status} online={online} busy={busy} onAct={quick} />
          ) : (
            // Verified once the office has locked this job's actuals, as on the office's job page.
            <StatusBadge
              status={job.status === 'completed' && draft?.syncState === 'locked' ? 'job.verified' : jobBadgeStatus({ status: job.status, scheduledStart: job.scheduledStart })}
            />
          )}
        </div>
      </header>

      <TechSheetView
        job={job}
        jobs={jobs}
        today={today}
        ticks={ticks}
        dayTicks={dayTicks}
        equipment={equipment}
        blowerDoorTest={readings.length > 0}
        onToggleWork={toggleWork}
        onToggleLoad={toggleLoad}
        readOnly={readOnly}
        roof={<JobRoof jobId={id} ownerId={owner} online={online} closed={job.status === 'completed' || job.status === 'cancelled'} canOpenTool={profile.role !== 'crew'} />}
        actions={
          readOnly ? (
            <Card aria-label="Look only">
              <p className="text-[16px] leading-snug font-semibold text-ink" data-testid="look-only">
                {LOOK_ONLY_LINE}
              </p>
            </Card>
          ) : (
          <>
            <StatusPanel
              job={job}
              online={online}
              busy={busy}
              remaining={remaining}
              mainRef={setMainEl}
              onStart={() => changeStatus('start')}
              onUndo={() => changeStatus('undo')}
              onComplete={complete}
            />
            {message ? (
              <Alert tone={message.tone}>
                <p>{message.text}</p>
                {message.blockers?.length ? (
                  <ul className="mt-1 list-disc pl-5">
                    {message.blockers.map((b) => (
                      <li key={b}>{b}</li>
                    ))}
                  </ul>
                ) : null}
              </Alert>
            ) : null}
          </>
          )
        }
        bookingCard={
          job.booking ? (
            <BookingCard booking={job.booking} bookedOnly={isBookedOnly(job)} hasScope={hasSoldScope(job)} status={job.status} street={job.address.street} today={today} />
          ) : null
        }
        after={
          <>
            {readOnly ? null : (
              <BlowerDoorLink
                context={{ kind: 'job', id, label: [job.customer.name, job.address.street].filter(Boolean).join(', ') || null }}
                ownerId={profile.userId}
                hint="Test-out after the air sealing, saved to this job. Works with no signal."
              />
            )}

            <section aria-labelledby="actuals-title" className="space-y-3">
              <div className="flex items-center justify-between gap-2 px-1 pt-2">
                <h2 id="actuals-title" className="text-[24px] leading-tight font-extrabold text-ink">
                  Actuals
                </h2>
                {draft ? <SyncState draft={draft} online={online} /> : null}
              </div>
              {draft?.syncState === 'locked' ? <Alert tone="blue">{draft.lastError ?? 'The office verified this job. Actuals are read-only.'}</Alert> : null}
              {draft?.syncState === 'invalid' && draft.lastError ? <Alert tone="red">Fix before it can sync: {draft.lastError}</Alert> : null}
              {draft?.rows
                .filter((r) => r.changedElsewhere)
                .map((r) => (
                  <Alert key={r.id} tone="amber">
                    <span className="font-semibold">{rowTitle(job, r)}:</span> {r.changedElsewhere}
                  </Alert>
                ))}
              {draft && values ? (
                <ActualsForm job={job} draft={draft} values={values} setRow={editor.setRow} readOnly={readOnly} />
              ) : (
                <p className="px-1 text-[15px] text-ink-2">Loading actuals…</p>
              )}
              {profile.role !== 'crew' ? (
                <p className="px-1 text-[15px] text-ink-2">{readOnly ? 'Only the crew and the office enter actuals.' : 'Costs and verification are on the office jobs page.'}</p>
              ) : null}
            </section>
          </>
        }
      />
    </div>
  );
}

/** "Attic · Cellulose" or "Whole job" for a stored actuals row. */
function rowTitle(job: CrewJob, r: { areaId: string | null; product: ProductCode | null }): string {
  if (r.areaId === null || r.product === null) return 'Whole job';
  const area = job.areas.find((a) => a.areaId === r.areaId)?.name;
  return `${area ? `${area} · ` : ''}${PRODUCT_LABELS[r.product]}`;
}

/** A completed job's booking ServiceMinder changed after Complete: the days after the work are their own card. */
const CHANGED_AFTER_COMPLETE_TEXT =
  'The booking changed in ServiceMinder after the job was completed. A day booked after the work is on the phone of the crew booked for it, as its own card.';
const FLAG_TEXT: Record<NonNullable<CrewJobBooking['flag']>, string> = {
  changed_after_start: 'The booking moved in ServiceMinder after the job started. The office will sort out the dates.',
  booking_removed: 'This booking is no longer in ServiceMinder. Check with the office before doing more work: the office decides whether it goes on.',
};

/**
 * The ServiceMinder booking the job follows: when, the arrival window, the days booked, and what
 * the booking says (service, parts, notes, answers): with more than one booking (a day booked on
 * its own, or a second crew), what each one says, under its day. For a job with no Koala quote yet,
 * its parts are the scope: the booking gives no amounts, so nothing is added up.
 */
function BookingCard({
  booking,
  bookedOnly,
  hasScope = false,
  status,
  street,
  today,
}: {
  booking: CrewJobBooking;
  bookedOnly: boolean;
  /** The job has the scope sold in ServiceMinder (shown above it). */
  hasScope?: boolean;
  status: CrewJob['status'];
  /** The job's street: a booking at another house says its own. */
  street: string;
  today: string;
}) {
  const arrival = arrivalLine(booking);
  // Its days, where the job's own line does not say them (several days, or a job already started).
  const bookedOn = bookedOnLine({ status, booking }, today);
  return (
    <Card aria-labelledby="booking-title">
      <h2 id="booking-title" className="text-[22px] leading-tight font-extrabold text-ink">
        {bookedOnly ? 'What the booking says' : 'Booked in ServiceMinder'}
      </h2>
      {bookedOnly ? (
        <p className="mt-0.5 text-[15px] leading-snug font-medium text-ink-2">
          {hasScope
            ? 'Booked in ServiceMinder. The work order is what the customer bought; these are the booking’s own parts and notes.'
            : 'Booked in ServiceMinder, no Koala quote on it yet. The parts are the job; the booking gives no amounts.'}
        </p>
      ) : null}
      <div className="mt-2 space-y-3" data-testid="crew-job-booking">
        {booking.flag ? (
          <Alert tone="amber">{booking.flag === 'changed_after_start' && status === 'completed' ? CHANGED_AFTER_COMPLETE_TEXT : FLAG_TEXT[booking.flag]}</Alert>
        ) : null}
        {booking.startsAt ? (
          <p className="text-[16px] font-extrabold text-ink">
            {crewWhenLine({ startsAt: booking.startsAt, durationMinutes: booking.durationMinutes, durationText: booking.durationText })}
            {arrival ? <span className="font-semibold text-ink-2"> · {arrival}</span> : null}
          </p>
        ) : null}
        {bookedOn ? <p className="text-[15.5px] font-semibold text-ink-2">{bookedOn}</p> : null}
        {(booking.perBooking?.length ?? 0) > 1 ? (
          <ul className="space-y-3" aria-label="Each booking">
            {booking.perBooking!.map((b, i) => (
              <li key={`${i}:${b.days.join(',')}`} className="space-y-2 border-t border-line pt-3 first:border-t-0 first:pt-0" data-booking-day={b.days[0] ?? ''}>
                <p className="text-[16px] font-extrabold text-ink">
                  {b.days.length ? b.days.map((d) => dayLabel(d, today)).join(', ') : 'Booked'}
                  {b.startsAt ? (
                    <span className="font-semibold text-ink-2"> · {crewWhenLine({ startsAt: b.startsAt, durationMinutes: b.durationMinutes, durationText: b.durationText })}</span>
                  ) : null}
                  {arrivalLine(b) ? <span className="font-semibold text-ink-2"> · {arrivalLine(b)}</span> : null}
                </p>
                {otherAddress(street, b) ? (
                  <p className="text-[15.5px] font-bold text-ink [overflow-wrap:anywhere]" data-testid="booking-other-house">
                    At {otherAddress(street, b)}
                  </p>
                ) : null}
                <BookingWords booking={b} showService={b.service !== booking.service} />
              </li>
            ))}
          </ul>
        ) : (
          <BookingWords booking={booking} />
        )}
      </div>
    </Card>
  );
}

function StatusPanel({
  job,
  online,
  busy,
  remaining,
  mainRef,
  onStart,
  onUndo,
  onComplete,
}: {
  job: CrewJob;
  online: boolean;
  busy: Busy;
  remaining: number | null;
  /** The main button's box: the Back bar carries a short one while it is not fully on screen. */
  mainRef: (el: HTMLDivElement | null) => void;
  onStart: () => void;
  onUndo: () => void;
  onComplete: () => void;
}) {
  if (job.status !== 'scheduled' && job.status !== 'in_progress') return null;
  return (
    <Card aria-label="Start or complete the job">
      {job.status === 'scheduled' ? (
        <div ref={mainRef}>
          <Button size="lg" className="w-full" onClick={onStart} disabled={!online || busy !== null} aria-busy={busy === 'start'}>
            {busy === 'start' ? 'Starting…' : 'Start job'}
          </Button>
        </div>
      ) : (
        <div className="space-y-2">
          <div ref={mainRef}>
            <Button size="lg" className="w-full" onClick={onComplete} disabled={!online || busy !== null} aria-busy={busy === 'complete'}>
              {busy === 'complete' ? 'Syncing and completing…' : 'Complete job'}
            </Button>
          </div>
          {remaining ? <p className="text-center text-[15px] font-semibold text-ink-2">{remaining} item{remaining === 1 ? '' : 's'} of actuals still to fill in.</p> : null}
          {/* Not once ServiceMinder no longer books it: the office decides what becomes of it. */}
          {crewCanUndoStart(job) ? (
            <Button variant="ghost" size="sm" className="w-full" onClick={onUndo} disabled={!online || busy !== null}>
              {busy === 'undo' ? 'Undoing…' : 'Undo start'}
            </Button>
          ) : null}
        </div>
      )}
      {!online ? (
        <p className="mt-2 text-center text-[15px] font-semibold text-warn">Starting and completing a job need signal. Your actuals are saved on this phone.</p>
      ) : null}
    </Card>
  );
}

function SyncState({ draft, online }: { draft: LocalActuals; online: boolean }) {
  if (draft.syncState === 'pending' || draft.syncState === 'error') {
    return (
      <Tag tone="warn" icon={online ? RefreshCw : Smartphone}>
        {online ? 'Syncing…' : 'Saved on phone'}
      </Tag>
    );
  }
  return <ActualsTag state={draft.syncState} />;
}

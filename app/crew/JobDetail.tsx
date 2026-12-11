'use client';
import { useState } from 'react';
import { crewDb, type LocalActuals, type LocalJob } from '@/lib/offline/crewDb';
import { setJobStatus, syncActuals } from '@/lib/offline/crewSync';
import { completionBlockers } from '@/lib/offline/crewSyncCore';
import type { CachedProfile } from '@/lib/offline/db';
import { dayLabel, formatNyDateTime, nyDate } from '@/lib/jobs/dates';
import { mapsUrl, naturalKey, PRODUCT_LABELS, telUrl, UNIT_LABELS, type CrewArea, type CrewJob, type CrewJobBooking, type SoldScopeLine } from '@/lib/jobs/crew';
import { scopeQuantity } from '@/lib/proposals/scope';
import { arrivalLine, crewWhenLine } from '@/lib/jobs/crewAppointments';
import type { ProductCode } from '@/lib/pricing';
import { ACCESS_LABELS, JOB_TYPE_LABELS, num } from '@/lib/format';
import { Alert, Button, Card } from '@/components/ui';
import { jobBadgeStatus, RefreshCw, Smartphone, StatusBadge, Tag } from '@/components/daymark';
import { useLive } from '@/app/field/hooks';
import { ActualsForm } from './ActualsForm';
import { ActualsTag } from './JobList';
import { useActualsEditor } from './useActualsEditor';
import { BlowerDoorLink } from '@/app/field/blower-door/BlowerDoorLink';
import { bookedOnLine, isBookedOnly, jobDays, jobLoadList, notesOf, otherAddress, PLUS_UNKNOWN, qtyText, splitDaysText } from '@/lib/jobs/loadList';
import { crewCanUndoStart } from '@/lib/jobs/status';
import { BookingWords } from './CrewAppointments';
import { CrewNotesBlock, hasNotes } from './CrewNotes';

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
  const cached = useLive<LocalJob | undefined | 'loading'>(() => crewDb().jobs.get(id), [id], 'loading');
  const editor = useActualsEditor(id, requestSync);
  const [busy, setBusy] = useState<null | 'start' | 'undo' | 'complete'>(null);
  const [message, setMessage] = useState<Message | null>(null);

  const back = async () => {
    await editor.flush();
    onBack();
  };

  if (cached === 'loading') return <div className="p-6 text-center text-slate-500">Loading job…</div>;
  if (!cached) {
    return (
      <div className="space-y-3 p-4">
        <Alert tone="amber">This job is no longer on this phone. It may have been reassigned or finished more than two weeks ago.</Alert>
        <Button variant="secondary" onClick={onBack}>
          ‹ Back to jobs
        </Button>
      </div>
    );
  }

  const job = cached.job;
  const draft = editor.record;
  const today = nyDate(new Date());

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

  return (
    <div className="pb-16">
      <header className="sticky top-0 z-10 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="flex items-center gap-2 px-2 py-2">
          <Button variant="ghost" size="sm" onClick={back} aria-label="Back to jobs">
            ‹ Back
          </Button>
          <div className="min-w-0 flex-1">
            <p className="truncate font-semibold">{job.customer.name || 'No name on the booking'}</p>
            <p className="truncate text-xs text-slate-500">{job.address.street}</p>
          </div>
          {/* Verified once the office has locked this job's actuals, as on the office's job page. */}
          <StatusBadge
            status={job.status === 'completed' && draft?.syncState === 'locked' ? 'job.verified' : jobBadgeStatus({ status: job.status, scheduledStart: job.scheduledStart })}
          />
        </div>
      </header>

      <div className="space-y-3 p-3">
        {/* Clear direction first: what the estimator and the office want the crew to know. */}
        {hasNotes(notesOf(job)) ? (
          <Card aria-labelledby="crew-notes-title">
            <h2 id="crew-notes-title" className="mb-2 text-[19px] leading-snug font-extrabold text-ink">
              Notes for the crew
            </h2>
            <CrewNotesBlock notes={notesOf(job)} />
          </Card>
        ) : null}

        <Card>
          <p className="text-lg font-semibold text-slate-900">{job.address.street}</p>
          <p className="text-slate-700">
            {job.address.city} {job.address.zip}
          </p>
          <p className="mt-1 text-sm text-slate-600">{scheduleLine(job, today)}</p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <a
              href={mapsUrl(job.address)}
              target="_blank"
              rel="noopener"
              className="inline-flex min-h-12 items-center justify-center rounded-xl bg-white px-4 font-semibold text-slate-900 ring-1 ring-slate-300 hover:bg-slate-50"
            >
              Directions
            </a>
            {telUrl(job.customer.phone) ? (
              <a
                href={telUrl(job.customer.phone)!}
                className="inline-flex min-h-12 items-center justify-center rounded-xl bg-white px-4 font-semibold text-slate-900 ring-1 ring-slate-300 hover:bg-slate-50"
              >
                Call {job.customer.name.split(' ')[0] || 'customer'}
              </a>
            ) : (
              <span className="inline-flex min-h-12 items-center justify-center rounded-xl px-4 text-sm text-slate-500 ring-1 ring-slate-200">No phone on file</span>
            )}
          </div>
        </Card>

        <StatusPanel job={job} online={online} busy={busy} remaining={remaining} onStart={() => changeStatus('start')} onUndo={() => changeStatus('undo')} onComplete={complete} />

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

        {/* What the customer bought in ServiceMinder: part, how much, what to do. Never a price. */}
        {job.soldScope?.length ? <SoldScopeCard lines={job.soldScope} /> : null}

        {job.booking ? (
          <BookingCard booking={job.booking} bookedOnly={isBookedOnly(job)} hasScope={!!job.soldScope?.length} status={job.status} street={job.address.street} today={today} />
        ) : null}

        {isBookedOnly(job) ? null : (
          <>
            <WhatToBring job={job} />

            <h2 className="px-1 pt-2 text-sm font-semibold uppercase tracking-wide text-slate-500">Scope</h2>
            {job.areas.map((a) => (
              <AreaCard key={a.areaId} area={a} />
            ))}
          </>
        )}

        <BlowerDoorLink
          context={{ kind: 'job', id, label: [job.customer.name, job.address.street].filter(Boolean).join(', ') || null }}
          ownerId={profile.userId}
          hint="Test-out after the air sealing, saved to this job. Works with no signal."
        />

        <div className="flex items-center justify-between gap-2 px-1 pt-2">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">Actuals</h2>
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
          <ActualsForm job={job} draft={draft} values={values} setRow={editor.setRow} />
        ) : (
          <p className="px-1 text-sm text-slate-500">Loading actuals…</p>
        )}
        {profile.role !== 'crew' ? <p className="px-1 text-xs text-slate-500">Costs and verification are on the office jobs page.</p> : null}
      </div>
    </div>
  );
}

/** "Attic · Cellulose" or "Whole job" for a stored actuals row. */
function rowTitle(job: CrewJob, r: { areaId: string | null; product: ProductCode | null }): string {
  if (r.areaId === null || r.product === null) return 'Whole job';
  const area = job.areas.find((a) => a.areaId === r.areaId)?.name;
  return `${area ? `${area} · ` : ''}${PRODUCT_LABELS[r.product]}`;
}

function scheduleLine(job: CrewJob, today: string): string {
  if (job.status === 'completed' && job.completedAt) return `Completed ${formatNyDateTime(job.completedAt)}`;
  if (job.status === 'in_progress' && job.startedAt) return `Started ${formatNyDateTime(job.startedAt)}`;
  if (!job.scheduledStart) return 'Not scheduled yet';
  const split = splitDaysText(job, today);
  if (split) return split;
  const days = job.scheduledDays ? ` · planned ${num(job.scheduledDays, 1)} day${job.scheduledDays === 1 ? '' : 's'}` : '';
  return `${dayLabel(job.scheduledStart, today)}${days}`;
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
      <h2 id="booking-title" className="text-[19px] leading-snug font-extrabold text-ink">
        {bookedOnly ? 'What the booking says' : 'Booked in ServiceMinder'}
      </h2>
      {bookedOnly ? (
        <p className="mt-0.5 text-[15px] leading-snug font-medium text-ink-2">
          {hasScope
            ? 'Booked in ServiceMinder. The scope above is what the customer bought; these are the booking’s own parts and notes.'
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
  onStart,
  onUndo,
  onComplete,
}: {
  job: CrewJob;
  online: boolean;
  busy: null | 'start' | 'undo' | 'complete';
  remaining: number | null;
  onStart: () => void;
  onUndo: () => void;
  onComplete: () => void;
}) {
  if (job.status !== 'scheduled' && job.status !== 'in_progress') return null;
  return (
    <Card>
      {job.status === 'scheduled' ? (
        <Button size="lg" className="w-full" onClick={onStart} disabled={!online || busy !== null} aria-busy={busy === 'start'}>
          {busy === 'start' ? 'Starting…' : 'Start job'}
        </Button>
      ) : (
        <div className="space-y-2">
          <Button size="lg" className="w-full" onClick={onComplete} disabled={!online || busy !== null} aria-busy={busy === 'complete'}>
            {busy === 'complete' ? 'Syncing and completing…' : 'Complete job'}
          </Button>
          {remaining ? <p className="text-center text-sm text-slate-600">{remaining} item{remaining === 1 ? '' : 's'} of actuals still to fill in.</p> : null}
          {/* Not once ServiceMinder no longer books it: the office decides what becomes of it. */}
          {crewCanUndoStart(job) ? (
            <Button variant="ghost" size="sm" className="w-full" onClick={onUndo} disabled={!online || busy !== null}>
              {busy === 'undo' ? 'Undoing…' : 'Undo start'}
            </Button>
          ) : null}
        </div>
      )}
      {!online ? (
        <p className="mt-2 text-center text-sm text-amber-800">Starting and completing a job need signal. Your actuals are saved on this phone.</p>
      ) : null}
    </Card>
  );
}

/**
 * The scope sold in ServiceMinder (the customer's accepted proposal): each item, how much (from the
 * line's words, "1050SQFT", or its quantity) and what to do. No price, no rebate, no Sales line about
 * money (the work on a Sales line is shown): the server leaves those out, and the words go through
 * the price rule again (lib/jobs/crew.ts). What an
 * accepted change order took off reads "Taken off: <part>", in the warning colour, with no amount; a
 * change order's words beside the work they leave on the card read "Changed by a change order: <part>",
 * in the caution colour.
 */
function SoldScopeCard({ lines }: { lines: readonly SoldScopeLine[] }) {
  return (
    <Card aria-labelledby="sold-scope-title">
      <h2 id="sold-scope-title" className="text-[19px] leading-snug font-extrabold text-ink">
        Scope
      </h2>
      <p className="mt-0.5 text-[15px] leading-snug font-medium text-ink-2">What the customer bought in ServiceMinder.</p>
      <ul className="mt-2 divide-y divide-line" data-testid="crew-sold-scope" aria-label="Scope sold in ServiceMinder">
        {lines.map((l, i) => {
          const qty = scopeQuantity(l);
          // What a change order took off: its words say so ("Taken off: <part>"), in the warning colour;
          // its words beside the work it leaves ("Changed by a change order: <part>"), in the caution colour.
          const tone = l.takenOff ? 'text-bad' : l.changed ? 'text-warn' : 'text-ink';
          return (
            <li key={`${i}:${l.part}`} className="py-2" data-taken-off={l.takenOff ? 'true' : undefined} data-changed={l.changed ? 'true' : undefined}>
              <div className="flex items-baseline justify-between gap-3">
                <span className={`min-w-0 text-[17px] leading-snug font-bold ${tone} [overflow-wrap:anywhere]`}>{l.part || 'Item'}</span>
                {qty ? <span className={`gauge-m shrink-0 text-right text-[20px] ${tone}`}>{qty}</span> : null}
              </div>
              {l.description ? <p className="mt-0.5 text-[15px] leading-snug font-medium text-ink-2 [overflow-wrap:anywhere]">{l.description}</p> : null}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

/** This job's load list: every material of its scope, summed over the areas and rounded up. */
function WhatToBring({ job }: { job: CrewJob }) {
  const lines = jobLoadList(job);
  const days = jobDays(job);
  return (
    <Card aria-labelledby="what-to-bring-title">
      <h2 id="what-to-bring-title" className="text-[19px] leading-snug font-extrabold text-ink">
        What to bring
      </h2>
      <p className="mt-0.5 text-[15px] leading-snug font-medium text-ink-2">
        What the estimate calculated for this job, added up over its areas and rounded up to whole units
        {days > 1 ? `. A ${days}-day job: it all loads on day 1.` : '.'}
      </p>
      {lines.length ? (
        <ul className="mt-2 divide-y divide-line">
          {lines.map((l) => (
            <li key={l.key} className="flex min-h-12 items-center justify-between gap-3 py-2">
              <span className="min-w-0">
                <span className="block text-[17px] leading-snug font-bold text-ink [overflow-wrap:anywhere]">{l.name}</span>
                {l.plusUnknown ? <span className="block text-[15px] leading-snug font-semibold text-ink-2">{PLUS_UNKNOWN}</span> : null}
              </span>
              <span className={l.qty === null ? 'shrink-0 text-right text-[15px] font-semibold text-ink-2' : 'gauge-m shrink-0 text-right text-[22px] text-ink'}>
                {qtyText({ qty: l.qty, unit: l.unit })}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-[15px] font-medium text-ink-2">No materials in the signed scope.</p>
      )}
    </Card>
  );
}

function AreaCard({ area }: { area: CrewArea }) {
  return (
    <Card>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-semibold text-slate-900">{area.name}</h3>
        <span className="text-sm text-slate-600">
          {JOB_TYPE_LABELS[area.jobType]} · {num(area.sqft)} sq ft · {ACCESS_LABELS[area.accessLevel]} access
        </span>
      </div>
      {area.hazards.length ? (
        <div className="mt-2 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-900 ring-1 ring-red-200" role="note">
          <p className="font-semibold text-red-800">Hazards: {area.hazards.join(', ')}</p>
          {area.hazardDisposition ? <p className="mt-1">{area.hazardDisposition}</p> : null}
        </div>
      ) : null}
      {area.removalNeeded ? <p className="mt-2 text-sm font-medium text-slate-800">Remove the existing insulation first.</p> : null}
      {area.prepNotes ? (
        <p className="mt-2 whitespace-pre-line text-sm text-slate-700">
          <span className="font-medium">Prep: </span>
          {area.prepNotes}
        </p>
      ) : null}
      {area.scope.length ? (
        <ul className="mt-3 divide-y divide-slate-100 text-sm">
          {area.scope.map((l, i) => (
            <li key={`${l.product}-${l.kind}-${i}`} className="flex items-baseline justify-between gap-3 py-2">
              <span className="text-slate-800">{l.description}</span>
              <span className="shrink-0 tabular-nums text-slate-600">
                {l.kind === 'material'
                  ? l.qty !== null
                    ? `${num(l.qty, 1)} ${l.unit ? UNIT_LABELS[l.unit] : ''}`.trim()
                    : '—'
                  : l.hours !== null
                    ? `${num(l.hours, 1)} person-hrs`
                    : '—'}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-sm text-slate-500">No installed scope listed for this area.</p>
      )}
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

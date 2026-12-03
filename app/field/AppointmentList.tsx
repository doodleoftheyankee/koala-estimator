'use client';
// The estimator's booked visits, at the top of the field app's home (EstimateList), from the
// phone's own copy (lib/offline/sync.ts refreshAppointments), so they read with no signal:
//
//   Booked visits   This week / Later (to 30 days ahead) / Visited, no estimate yet (the past 7
//                   days), business days
//   Card            time and length, the customer, street and town, the service, the office's
//                   flash message (highlighted), the booking's notes and answers, Call and
//                   Directions, and Start estimate (Open estimate once one was started from it)
//   As of           when the list is the phone's copy (offline, or Koala not answering)
//
// Nothing shows when the phone has no visit to show. What each card says is decided in
// lib/field/appointments.ts (tested), never here.
import type { FieldAppointment } from '@/lib/appointments/wire';
import {
  addressLine,
  appointmentAction,
  ELSEWHERE_TEXT,
  asOfLine,
  callLabel,
  callUrl,
  directionsUrl,
  groupAppointments,
  localEstimatesByAppointment,
  upcomingCount,
  whenLine,
} from '@/lib/field/appointments';
import { num } from '@/lib/format';
import { nyDate } from '@/lib/jobs/dates';
import { getCachedAppointments, type CachedAppointments, type LocalEstimate } from '@/lib/offline/db';
import { Button, HazardNote, Icon, PlateList, SectionHead, buttonClass, FilePenLine, MapPin, Phone } from '@/components/daymark';
import { useLive } from './hooks';

export function AppointmentList({
  userId,
  online,
  now,
  estimates,
  onAppointment,
}: {
  userId: string;
  online: boolean;
  now: Date;
  /** This person's estimates on the phone (to offer Open estimate for a visit one was started from). */
  estimates: readonly LocalEstimate[] | null;
  /** Start estimate / Open estimate on a card. */
  onAppointment: (appt: FieldAppointment) => void;
}) {
  const cache = useLive(() => getCachedAppointments(userId), [userId], null as CachedAppointments | null);
  // Until the phone's estimates are read, a card cannot know whether to offer Start or Open.
  if (estimates === null) return null;
  return <AppointmentSection cache={cache} online={online} now={now} estimates={estimates} onAppointment={onAppointment} />;
}

/** The section as it renders from a cached copy (exported for tests). */
export function AppointmentSection({
  cache,
  online,
  now,
  estimates,
  onAppointment,
}: {
  cache: CachedAppointments | null;
  online: boolean;
  now: Date;
  estimates: ReadonlyArray<Pick<LocalEstimate, 'id' | 'updatedAt' | 'draft'>>;
  onAppointment: (appt: FieldAppointment) => void;
}) {
  if (!cache) return null;
  const today = nyDate(now);
  const local = localEstimatesByAppointment(estimates);
  const groups = groupAppointments(cache.items, today, local);
  if (!groups.length) return null;
  const asOf = asOfLine(cache.fetchedAt, { online, now: now.getTime() });
  return (
    <section aria-labelledby="booked-visits" className="space-y-2.5">
      <SectionHead id="booked-visits" count={num(upcomingCount(cache.items, today, local))}>
        Booked visits
      </SectionHead>
      {asOf ? <p className="px-1 text-[15.5px] font-semibold text-ink-2">{asOf}</p> : null}
      {groups.map((g) => (
        <div key={g.key} className="space-y-2">
          <h3 id={`booked-${g.key}`} className="sign-label px-1 pt-1 text-ink-2">
            {g.label}
          </h3>
          <PlateList aria-label={`Booked visits ${g.label.toLowerCase()}`}>
            {g.items.map((a) => (
              <li key={a.id} data-appointment={a.id}>
                <AppointmentCard appt={a} today={today} action={appointmentAction(a, local)} onAppointment={onAppointment} />
              </li>
            ))}
          </PlateList>
        </div>
      ))}
    </section>
  );
}

function AppointmentCard({
  appt,
  today,
  action,
  onAppointment,
}: {
  appt: FieldAppointment;
  today: string;
  action: ReturnType<typeof appointmentAction>;
  onAppointment: (appt: FieldAppointment) => void;
}) {
  const address = addressLine(appt.address);
  const tel = callUrl(appt);
  const maps = directionsUrl(appt.address);
  const name = appt.customer.name || 'No name on the booking';
  // A long link or code in the booking (an attachment's address, a reference) wraps inside the
  // card: the plate list cuts off anything wider, so it would be lost at the door.
  return (
    <div className="min-w-0 space-y-2.5 px-4 py-3.5">
      <p className="text-[16px] font-extrabold text-ink">
        {whenLine(appt, today)}
        {appt.timeframe ? <span className="font-semibold text-ink-2"> · Arrival {appt.timeframe}</span> : null}
      </p>
      <div>
        <p className="text-[20px] leading-tight font-extrabold text-ink [overflow-wrap:anywhere]">{name}</p>
        <p className="mt-1 text-[16px] font-medium text-ink-2 [overflow-wrap:anywhere]">{address ?? 'No address on the booking'}</p>
        <p className="mt-1 text-[16px] font-semibold text-ink [overflow-wrap:anywhere]">{appt.service}</p>
      </div>
      {appt.flashMessage ? (
        <HazardNote title="Heads up:" className="whitespace-pre-line [overflow-wrap:anywhere]">
          {appt.flashMessage}
        </HazardNote>
      ) : null}
      {appt.notes ? (
        <div>
          <p className="sign-label text-ink-2">Booking notes</p>
          <p className="mt-0.5 text-[15.5px] whitespace-pre-line text-ink [overflow-wrap:anywhere]">{appt.notes}</p>
        </div>
      ) : null}
      {appt.customFields.length ? (
        <dl className="space-y-1">
          {appt.customFields.map((f) => (
            <div key={f.label}>
              <dt className="text-[14px] font-semibold text-ink-2 [overflow-wrap:anywhere]">{f.label}</dt>
              <dd className="text-[15.5px] whitespace-pre-line text-ink [overflow-wrap:anywhere]">{f.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      <div className="grid grid-cols-2 gap-2">
        {tel ? (
          <a href={tel} className={buttonClass({ variant: 'secondary', size: 'sm' }, 'no-underline')}>
            <Icon icon={Phone} size="s" />
            {callLabel(appt)}
          </a>
        ) : (
          <span className="inline-flex min-h-12 items-center justify-center rounded-control px-3 text-center text-[15px] font-semibold text-ink-2">No phone on the booking</span>
        )}
        {maps ? (
          <a href={maps} target="_blank" rel="noopener" className={buttonClass({ variant: 'secondary', size: 'sm' }, 'no-underline')}>
            <Icon icon={MapPin} size="s" />
            Directions
          </a>
        ) : (
          <span className="inline-flex min-h-12 items-center justify-center rounded-control px-3 text-center text-[15px] font-semibold text-ink-2">No address</span>
        )}
      </div>
      {action.kind === 'elsewhere' ? (
        <p className="text-[15px] font-semibold text-ink-2" data-testid="estimate-elsewhere">
          {ELSEWHERE_TEXT}
        </p>
      ) : (
        <Button
          variant={action.kind === 'start' ? 'ink' : 'secondary'}
          size="sm"
          block
          icon={FilePenLine}
          onClick={() => onAppointment(appt)}
        >
          {action.kind === 'start' ? 'Start estimate' : 'Open estimate'}
        </Button>
      )}
    </div>
  );
}

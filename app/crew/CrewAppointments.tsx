'use client';
// The crew's booked installs (the booking system's download), a section of the crew app's list
// between the Load list and the jobs, from the phone's own copy (lib/offline/crewSync.ts
// pullAppointments), so it reads with no signal:
//
//   Booked installs   by business day: Today, Tomorrow, then dates
//   Card              time and length (and the arrival window), the customer, street and town,
//                     Directions and Call, the service, the parts the office shows the crew (each
//                     with how many times the booking lists it), the flash message, the booking's
//                     notes and its answers, each as a crew note
//   As of             when the list is the phone's copy (offline, or Koala not answering)
//
// Never a price: the copy is read through the crew format, which takes $ amounts out of every text
// once more (crew_appointment_view did it first), and leaves out answers about money. Nothing shows
// when the phone has no install for today or later. What each card says is decided in
// lib/jobs/crewAppointments.ts (tested), never here.
import type { CrewAppointment } from '@/lib/appointments/wire';
import {
  arrivalLine,
  crewAddressLine,
  crewAsOfLine,
  crewCallLabel,
  crewCallUrl,
  crewDirectionsUrl,
  crewWhenLine,
  groupCrewAppointments,
  partCountText,
  upcomingCrewAppointments,
  type CachedCrewAppointments,
} from '@/lib/jobs/crewAppointments';
import { num } from '@/lib/format';
import { buttonClass, Icon, MapPin, Phone, PlateList, SectionHead, SignLabel } from '@/components/daymark';
import { Note } from './CrewNotes';

export function CrewAppointments({ cache, today, online, now }: { cache: CachedCrewAppointments | null; today: string; online: boolean; now: number }) {
  if (!cache) return null;
  const upcoming = upcomingCrewAppointments(cache.items, today);
  if (!upcoming.length) return null;
  const groups = groupCrewAppointments(upcoming, today);
  const asOf = crewAsOfLine(cache.fetchedAt, { online, now });
  return (
    <section aria-labelledby="booked-installs" className="space-y-2.5 px-3 pt-4" data-testid="crew-appointments">
      <SectionHead id="booked-installs" count={num(upcoming.length)} className="px-1">
        Booked installs
      </SectionHead>
      {asOf ? (
        <p className="px-1 text-[15.5px] font-semibold text-ink-2" data-testid="crew-appointments-as-of">
          {asOf}
        </p>
      ) : null}
      {groups.map((g) => (
        <div key={g.day} className="space-y-2">
          <h3 className="sign-label px-1 pt-1 text-ink-2">{g.label}</h3>
          <PlateList aria-label={`Booked installs ${g.label}`}>
            {g.items.map((a) => (
              <li key={a.id} data-appointment={a.id}>
                <InstallCard appt={a} />
              </li>
            ))}
          </PlateList>
        </div>
      ))}
    </section>
  );
}

function InstallCard({ appt }: { appt: CrewAppointment }) {
  const arrival = arrivalLine(appt);
  const address = crewAddressLine(appt.address);
  const maps = crewDirectionsUrl(appt.address);
  const tel = crewCallUrl(appt);
  return (
    <div className="space-y-3 px-4 py-3.5">
      <p className="text-[16px] font-extrabold text-ink">
        {crewWhenLine(appt)}
        {arrival ? <span className="font-semibold text-ink-2"> · {arrival}</span> : null}
      </p>
      <div>
        <p className="text-[20px] leading-tight font-extrabold text-ink [overflow-wrap:anywhere]">{appt.customer.name || 'No name on the booking'}</p>
        <p className="mt-1 text-[16px] font-medium text-ink-2 [overflow-wrap:anywhere]">{address ?? 'No address on the booking'}</p>
      </div>
      <div className="grid grid-cols-2 gap-2">
        {maps ? (
          <a href={maps} target="_blank" rel="noopener" className={buttonClass({ variant: 'secondary', size: 'sm' }, 'no-underline')}>
            <Icon icon={MapPin} size="s" />
            Directions
          </a>
        ) : (
          <span className="inline-flex min-h-12 items-center justify-center rounded-control px-3 text-center text-[15px] font-semibold text-ink-2">No address</span>
        )}
        {tel ? (
          <a href={tel} className={buttonClass({ variant: 'secondary', size: 'sm' }, 'no-underline')}>
            <Icon icon={Phone} size="s" />
            {crewCallLabel(appt)}
          </a>
        ) : (
          <span className="inline-flex min-h-12 items-center justify-center rounded-control px-3 text-center text-[15px] font-semibold text-ink-2">No phone on file</span>
        )}
      </div>
      <BookingWords booking={appt} />
    </div>
  );
}

/**
 * What a booking says for the crew: the service, the parts the office shows crews (each with how
 * many times the booking lists it), the flash message, the booking's notes and its answers. Also
 * the scope of a job booked in ServiceMinder with no Koala quote yet (app/crew/JobDetail.tsx).
 */
export function BookingWords({
  booking,
  showService = true,
}: {
  booking: Pick<CrewAppointment, 'service' | 'parts' | 'notes' | 'flashMessage' | 'customFields'>;
  showService?: boolean;
}) {
  return (
    <>
      {showService && booking.service ? <p className="text-[16.5px] font-bold text-ink [overflow-wrap:anywhere]">{booking.service}</p> : null}
      {booking.parts.length ? (
        <div>
          <SignLabel as="h4">Parts</SignLabel>
          <ul className="mt-1.5 divide-y divide-line overflow-hidden rounded-control border-[length:var(--bw)] border-solid border-line" aria-label="Parts">
            {booking.parts.map((p, i) => (
              <li key={`${i}:${p.name}`} className="flex min-h-11 items-center gap-3 px-3 py-2">
                <span className="min-w-0 flex-1 text-[16.5px] leading-snug font-bold text-ink [overflow-wrap:anywhere]">{p.name}</span>
                <PartCount count={p.count} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {booking.flashMessage || booking.notes || booking.customFields.length ? (
        <div className="space-y-2">
          {booking.flashMessage ? <Note who="Heads up" text={booking.flashMessage} /> : null}
          {booking.notes ? <Note who="Booking notes" text={booking.notes} /> : null}
          {booking.customFields.map((f, i) => (
            <Note key={`${i}:${f.label}`} who={f.label} text={f.value} />
          ))}
        </div>
      ) : null}
    </>
  );
}

/** "×3" for a part the booking lists three times (read out as "listed 3 times"); nothing for once. */
export function PartCount({ count }: { count: number }) {
  const text = partCountText({ count });
  if (!text) return null;
  return (
    <span className="gauge-m shrink-0 text-[18px] text-ink">
      <span aria-hidden="true">{text}</span>
      <span className="sr-only">, listed {count} times</span>
    </span>
  );
}

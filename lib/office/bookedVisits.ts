// The office Estimates page's "Booked visits" strip (owner and office): the estimate visits booked
// in the scheduling system from today through the Schedule's next 30 days that have no Koala
// estimate yet, soonest first, each with Start estimate (the field app on that visit). Linking an
// estimate already made is on the Schedule. Words and order here; the page reads the rows. Pure.
import { formatTime } from '@/lib/format';
import { dayLabel } from '@/lib/jobs/dates';

/** The most visits the strip lists; the rest are on the Schedule. */
export const BOOKED_VISITS_SHOWN = 6;

export interface BookedVisit {
  id: string;
  startsAt: string;
  /** The business day (YYYY-MM-DD). */
  day: string;
  timeframe: string | null;
  service: string;
  customer: string | null;
  street: string | null;
  city: string | null;
  assignedName: string | null;
}

/** "Today · 9:00 AM" ("Fri, Dec 4 · 9:00 AM · Arrival 9-11"). */
export function bookedVisitWhen(v: Pick<BookedVisit, 'startsAt' | 'day' | 'timeframe'>, today: string): string {
  const at = `${dayLabel(v.day, today)} · ${formatTime(v.startsAt)}`;
  return v.timeframe ? `${at} · Arrival ${v.timeframe}` : at;
}

/** "12 Example Rd, Testville · Evaluation · Jo Estimator" (what the booking has). */
export function bookedVisitDetail(v: Pick<BookedVisit, 'street' | 'city' | 'service' | 'assignedName'>): string {
  const where = [v.street, v.city].map((s) => (s ?? '').trim()).filter(Boolean).join(', ');
  return [where, v.service.trim(), v.assignedName ? `with ${v.assignedName}` : 'Not assigned in Koala'].filter(Boolean).join(' · ');
}

/** The strip's title: "3 booked visits with no estimate yet". */
export function bookedVisitsTitle(total: number): string {
  return total === 1 ? '1 booked visit with no estimate yet' : `${total} booked visits with no estimate yet`;
}

/** Under the list: how many more are on the Schedule; null when all are shown. */
export function bookedVisitsMore(total: number, shown: number): string | null {
  const more = total - shown;
  return more > 0 ? (more === 1 ? '1 more on the Schedule.' : `${more} more on the Schedule.`) : null;
}

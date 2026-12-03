// The office Estimates page's "Booked visits" strip, for the owner and the office: the estimate
// visits booked in the scheduling system (the Schedule) from today through the next 30 days that
// have no Koala estimate yet, soonest first. Each has Start estimate (the field app on that visit,
// which links the estimate to it when it syncs); an estimate already made is linked on the Schedule.
// Words and order: lib/office/bookedVisits.ts.
import Link from 'next/link';
import { z } from 'zod';
import { Card, FilePenLine, Icon, SignLabel, buttonClass } from '@/components/daymark';
import { businessDate } from '@/lib/format';
import { rangeBounds } from '@/lib/office/appointments';
import { BOOKED_VISITS_SHOWN, bookedVisitDetail, bookedVisitsMore, bookedVisitsTitle, bookedVisitWhen, type BookedVisit } from '@/lib/office/bookedVisits';
import type { createClient } from '@/lib/supabase/server';

type Db = Awaited<ReturnType<typeof createClient>>;

const one = <T extends z.ZodType>(schema: T) => z.preprocess((v) => (Array.isArray(v) ? (v[0] ?? null) : v), schema.nullable().optional());
const text = z
  .string()
  .nullable()
  .optional()
  .transform((v) => (v === null || v === undefined || v.trim() === '' ? null : v.replace(/\s+/g, ' ').trim()));
const visitRow = z.object({
  id: z.guid(),
  starts_at: z.string(),
  timeframe: text,
  service: z.string(),
  customer_name: text,
  street: text,
  city: text,
  assigned: one(z.object({ full_name: z.string() })),
});

export interface BookedVisits {
  items: BookedVisit[];
  total: number;
}

/** The visits to list (the first few) and how many there are; null when they cannot be read. */
export async function loadBookedVisits(db: Db, today: string): Promise<BookedVisits | null> {
  const bounds = rangeBounds(today, 'next');
  try {
    const res = await db
      .from('appointments')
      .select('id, starts_at, timeframe, service, customer_name, street, city, assigned:profiles!appointments_assigned_profile_id_fkey(full_name)', {
        count: 'exact',
      })
      .eq('kind', 'estimate')
      .eq('status', 'scheduled')
      .is('estimate_id', null)
      .gte('starts_at', bounds.from)
      .lt('starts_at', bounds.to)
      .order('starts_at', { ascending: true })
      .order('id')
      .limit(BOOKED_VISITS_SHOWN);
    if (res.error) return null;
    const parsed = z.array(visitRow).safeParse(res.data);
    if (!parsed.success) return null;
    const items = parsed.data.map((r) => ({
      id: r.id,
      startsAt: r.starts_at,
      day: businessDate(r.starts_at) ?? r.starts_at.slice(0, 10),
      timeframe: r.timeframe,
      service: r.service,
      customer: r.customer_name,
      street: r.street,
      city: r.city,
      assignedName: r.assigned?.full_name ?? null,
    }));
    return { items, total: Math.max(res.count ?? items.length, items.length) };
  } catch {
    return null;
  }
}

export function BookedVisitsStrip({ visits, today }: { visits: BookedVisits; today: string }) {
  if (visits.items.length === 0) return null;
  const more = bookedVisitsMore(visits.total, visits.items.length);
  return (
    <Card aria-labelledby="booked-visits-title" className="space-y-3">
      <div>
        <SignLabel tone="ink" size={12}>
          Booked visits
        </SignLabel>
        <h2 id="booked-visits-title" className="mt-1 text-[22px] leading-tight font-extrabold text-ink">
          {bookedVisitsTitle(visits.total)}
        </h2>
        <p className="mt-1 text-[15px] font-medium text-ink-2">From the Schedule, the next 30 days. Start the estimate from the visit and it stays linked to it.</p>
      </div>
      <ul className="divide-y divide-solid divide-line" aria-label="Booked visits with no estimate yet">
        {visits.items.map((v) => (
          <li key={v.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3" data-booked-visit={v.id}>
            {/* At least 16rem for the words, so on a phone Start estimate goes under them instead of squeezing them. */}
            <div className="min-w-0 flex-[1_1_16rem]">
              <p className="text-[15px] font-bold text-ink-2">{bookedVisitWhen(v, today)}</p>
              <p className="text-[18px] font-bold text-ink [overflow-wrap:anywhere]">{v.customer ?? 'No name on the booking'}</p>
              <p className="text-[15px] font-medium text-ink-2 [overflow-wrap:anywhere]">{bookedVisitDetail(v)}</p>
            </div>
            <a href={`/field?appt=${encodeURIComponent(v.id)}`} className={buttonClass({ variant: 'secondary', size: 'sm' }, 'no-underline')}>
              <Icon icon={FilePenLine} size="s" />
              Start estimate
            </a>
          </li>
        ))}
      </ul>
      <p className="text-[15px] font-medium text-ink-2">
        {more ? `${more} ` : null}
        <Link href="/appointments?kind=estimate" prefetch={false} className="inline-flex min-h-12 items-center font-bold text-ink underline underline-offset-4">
          Link an estimate on the Schedule
        </Link>
      </p>
    </Card>
  );
}

import type { Metadata } from 'next';
import { Banner, ButtonLink, CalendarCheck, CalendarPlus, EmptyState, SectionHead } from '@/components/daymark';
import { PageHeader } from '@/components/shell';
import { FilterChips } from '@/components/office';
import { APPOINTMENT_KINDS } from '@/lib/appointments/plan';
import { SOURCE_LABEL } from '@/lib/appointments/serviceminder';
import { timeZoneWord } from '@/lib/format';
import { addDays, dayLabel, formatYmd, nyDate, nyStartOfDay } from '@/lib/jobs/dates';
import {
  APPOINTMENT_RANGES,
  appointmentCount,
  appointmentsHref,
  groupByDay,
  KIND_FILTER_LABELS,
  parseKind,
  parseRange,
  RANGE_LABELS,
  rangeBounds,
  UPCOMING_DAYS,
  PAST_DAYS,
} from '@/lib/office/appointments';
import { loadSyncStatus } from '@/lib/appointments/sync/server';
import { describeSync } from '@/lib/appointments/sync/status';
import { serverEnv } from '@/lib/env';
import { estimateChoices, LINK_ESTIMATES_DAYS_BEFORE, type EstimateChoice } from '@/lib/office/visitLinks';
import { requireRole } from '@/lib/server/auth';
import { createClient } from '@/lib/supabase/server';
import { loadAppointments, loadLastImport, loadLinkableEstimates } from './data';
import { AppointmentRows, LastImportLine } from './parts';
import { SyncBar } from './SyncBar';
import { loadProposalStatus, loadUpdatesRead } from '@/lib/proposals/data';
import { describeProposals } from '@/lib/proposals/status';

export const metadata: Metadata = { title: 'Schedule' };
// Sync now waits for ServiceMinder to prepare its download (up to 45 s).
export const maxDuration = 120;

// Booked appointments from the scheduling system's download, by business day: owner and office see
// every one and import new downloads; an estimator sees the estimate visits assigned to them (the
// database's rules decide). Crews see their installs on the crew app, never here.
export default async function AppointmentsPage({ searchParams }: { searchParams: Promise<{ range?: string | string[]; kind?: string | string[] }> }) {
  const profile = await requireRole('owner', 'office', 'estimator');
  const staff = profile.role === 'owner' || profile.role === 'office';
  const sp = await searchParams;
  const range = parseRange(sp.range);
  const kind = staff ? parseKind(sp.kind) : null;
  const today = nyDate(new Date());
  const bounds = rangeBounds(today, range);

  const db = await createClient();
  const [list, last, sync, proposalStatus, proposalUpdates] = await Promise.all([
    loadAppointments(db, bounds, kind),
    staff ? loadLastImport(db) : Promise.resolve(null),
    staff ? loadSyncStatus(db) : Promise.resolve(null),
    // The proposals read in the same updates: when, and what went wrong (lib/proposals); nothing
    // while no update reads ServiceMinder (disconnected, updates off).
    staff ? loadProposalStatus(db) : Promise.resolve(null),
    staff ? loadUpdatesRead(db) : Promise.resolve(null),
  ]);
  // Automatic updates from ServiceMinder (owner and office: estimators read no status).
  const syncWords = sync?.status && (sync.status.connected || sync.status.lastFinishedAt) ? describeSync(sync.status, new Date()) : null;
  const days = groupByDay(list.items, range);
  const filtered = kind !== null;

  // Owner and office: Start or Link an estimate on each estimate visit that has none yet, the
  // estimates for its customer offered first (lib/office/visitLinks.ts).
  const open = staff ? list.items.filter((r) => r.kind === 'estimate' && !r.removed && !r.estimateId && !r.estimateElsewhere) : [];
  let linkChoices: Map<string, EstimateChoice[]> | undefined;
  if (staff) {
    const since = nyStartOfDay(addDays(bounds.firstDay, -LINK_ESTIMATES_DAYS_BEFORE)).toISOString();
    const estimates = open.length ? await loadLinkableEstimates(db, since) : [];
    linkChoices = new Map(open.map((r) => [r.id, estimateChoices(r, estimates, today)]));
  }

  return (
    <main className="@container mx-auto max-w-6xl space-y-6 px-4 py-6 md:px-6">
      <PageHeader
        title="Schedule"
        description={
          staff
            ? `Estimate visits and installs booked in ${SOURCE_LABEL}, from its appointment download. Open a row for the phone, address, parts and notes.`
            : `Your estimate visits booked by the office. They are on the field app’s home too, with or without signal.`
        }
        actions={
          staff ? (
            <ButtonLink href="/appointments/import" variant="main" icon={CalendarPlus} prefetch={false}>
              {`Import from ${SOURCE_LABEL}`}
            </ButtonLink>
          ) : null
        }
      />

      {/* Sync now only on the live app: a preview shares its database (serverEnv.serviceMinderSyncHere). */}
      {syncWords ? <SyncBar words={syncWords} canSync={staff && serverEnv.serviceMinderSyncHere()} proposals={describeProposals(proposalStatus, new Date(), { appointmentsFailed: sync?.status?.lastStatus === 'failed', updating: proposalUpdates?.updating ?? false })} /> : null}

      <div className="space-y-1 text-[15px] font-medium text-ink-2">
        {staff ? <LastImportLine last={last?.last ?? null} error={last?.error ?? null} /> : null}
        <p>All times are {timeZoneWord()}.</p>
      </div>

      <div className="flex flex-col gap-4 @3xl:flex-row @3xl:gap-8">
        <FilterChips
          label="Show"
          items={APPOINTMENT_RANGES.map((r) => ({ key: r, label: RANGE_LABELS[r], current: range === r, href: appointmentsHref({ range: r, kind }) }))}
        />
        {staff ? (
          <FilterChips
            label="Kind"
            items={[
              { key: 'all', label: 'All', current: kind === null, href: appointmentsHref({ range, kind: null }) },
              ...APPOINTMENT_KINDS.map((k) => ({ key: k, label: KIND_FILTER_LABELS[k], current: kind === k, href: appointmentsHref({ range, kind: k }) })),
            ]}
          />
        ) : null}
      </div>

      {list.error ? (
        <Banner
          tone="bad"
          title="Could not load the appointments"
          action={
            <ButtonLink href={appointmentsHref({ range, kind })} size="sm" prefetch={false}>
              Try again
            </ButtonLink>
          }
        >
          {list.error}
        </Banner>
      ) : null}

      {!list.error && list.items.length === 0 ? (
        <EmptyState
          icon={CalendarCheck}
          title={emptyTitle(range, kind ? KIND_FILTER_LABELS[kind].toLowerCase() : null, staff)}
          hint={
            filtered
              ? undefined
              : staff
                ? `Download the appointments from ${SOURCE_LABEL} as a CSV file and import it: the booked visits and installs show here by day.`
                : 'When the office imports the bookings, the visits assigned to you show here and on the field app.'
          }
          action={
            filtered ? (
              <ButtonLink href={appointmentsHref({ range, kind: null })} prefetch={false}>
                Show every kind
              </ButtonLink>
            ) : staff && range === 'next' ? (
              <ButtonLink href="/appointments/import" icon={CalendarPlus} prefetch={false}>
                {`Import from ${SOURCE_LABEL}`}
              </ButtonLink>
            ) : undefined
          }
        />
      ) : null}

      {!list.error && list.total > list.items.length ? (
        <Banner tone="info" live={false}>
          Showing the first {list.items.length} of {list.total} appointments{staff && !filtered ? '. Choose a kind to see fewer at a time.' : '.'}
        </Banner>
      ) : null}

      {days.map(({ day, rows }) => {
        const label = dayLabel(day, today);
        const id = `day-${day}`;
        return (
          <section key={day} className="space-y-3" aria-labelledby={id}>
            <SectionHead id={id} count={rows.length}>
              {label === formatYmd(day, today) ? label : `${label} · ${formatYmd(day, today)}`}
            </SectionHead>
            <AppointmentRows rows={rows} label={`${label}: ${appointmentCount(rows.length)}`} linkChoices={linkChoices} />
          </section>
        );
      })}

      {!list.error && list.items.length > 0 ? (
        <p className="text-[15px] font-medium text-ink-3">
          {range === 'next'
            ? `Today and the next ${UPCOMING_DAYS - 1} days.`
            : `The ${PAST_DAYS} days before today.`}{' '}
          A removed appointment stays listed, marked removed, until a later download lists it again.
        </p>
      ) : null}
    </main>
  );
}

function emptyTitle(range: 'next' | 'past', kindWords: string | null, staff: boolean): string {
  const what = kindWords ?? (staff ? 'appointments' : 'estimate visits booked for you');
  return range === 'next' ? `No ${what} in the next ${UPCOMING_DAYS} days` : `No ${what} in the past ${PAST_DAYS} days`;
}

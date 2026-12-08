// Pieces of the appointments screens (the list and the import preview), in the quiet register.
// No hooks: they render on the server (the list) and in the import screen alike.
//
//   <KindTag kind="install" />           the kind of appointment, in words and an icon
//   <WhoLine who={whoGoes(…)} />         who goes; a missing crew or team member in warn words
//   <AppointmentRows rows={…} today={…} label="Today" />   one day: a plate list on phones, a table at @4xl
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Ban, Calendar, ChevronDown, FileText, Hammer, Icon, MessageSquareText, Tag, TriangleAlert, type LucideIcon, type TagTone } from '@/components/daymark';
import { TABLE } from '@/components/office';
import { crewPartsWithCounts, formatCrewPart, KIND_LABELS, type AppointmentKind } from '@/lib/appointments/plan';
import { SOURCE_LABEL } from '@/lib/appointments/serviceminder';
import { telUrl } from '@/lib/jobs/crew';
import { formatDateTime, formatPhone, formatShortDateTime, formatTime } from '@/lib/format';
import { addressLine, durationWords, importCountsLine, mapsHref, whoGoes, type AppointmentListItem, type LastImport } from '@/lib/office/appointments';
import type { EstimateChoice } from '@/lib/office/visitLinks';
import { VisitEstimate } from './VisitEstimate';

/**
 * The owner's and the office's estimates to offer for each estimate visit with none yet (visit id
 * -> choices); absent for everyone else, who get no Start or Link estimate here.
 */
export type LinkChoices = ReadonlyMap<string, readonly EstimateChoice[]>;

const KIND_LOOK: Record<AppointmentKind, { tone: TagTone; icon: LucideIcon }> = {
  estimate: { tone: 'info', icon: FileText },
  install: { tone: 'viewed', icon: Hammer },
  other: { tone: 'draft', icon: Calendar },
};

export function KindTag({ kind }: { kind: AppointmentKind }) {
  return (
    <Tag tone={KIND_LOOK[kind].tone} icon={KIND_LOOK[kind].icon}>
      {KIND_LABELS[kind]}
    </Tag>
  );
}

/**
 * Not in a later download for its day: kept, and back when a download lists it again. A line of
 * its own (it wraps on a phone, where a tag would cut the system's name off).
 */
export function RemovedNote() {
  return (
    <span className="flex items-start gap-1.5 text-[15px] leading-snug font-bold text-bad" title="Not in the latest download for its day. It comes back if a later download lists it again.">
      <Icon icon={Ban} size="s" className="mt-px" />
      <span>{`Removed from ${SOURCE_LABEL}`}</span>
    </span>
  );
}

/** Who goes; a missing crew or team member is said in warn words (never colour alone). */
export function WhoLine({ who, className }: { who: { text: string; warn: boolean }; className?: string }) {
  return who.warn ? (
    <p className={`flex items-start gap-1.5 font-bold text-warn ${className ?? ''}`}>
      <Icon icon={TriangleAlert} size="s" className="mt-0.5" />
      <span>{who.text}</span>
    </p>
  ) : (
    <p className={`font-semibold text-ink ${className ?? ''}`}>{who.text}</p>
  );
}

const whoOf = (r: AppointmentListItem) =>
  whoGoes({ kind: r.kind, assignedName: r.assignedName, agentName: r.agentName, additionalAgents: r.additionalAgents, crewName: r.crewName });

/** The small tags under a row: kind, removed, and whether it has a flash message or notes. */
function RowTags({ r }: { r: AppointmentListItem }) {
  return (
    <span className="block space-y-1.5">
      <span className="flex flex-wrap items-center gap-1.5">
        <KindTag kind={r.kind} />
        {r.flashMessage ? (
          <Tag tone="warn" icon={TriangleAlert}>
            Flash message
          </Tag>
        ) : null}
        {r.notes ? (
          <Tag tone="line" icon={MessageSquareText}>
            Notes
          </Tag>
        ) : null}
      </span>
      {r.removed ? <RemovedNote /> : null}
    </span>
  );
}

const LINK = 'inline-flex min-h-12 items-center font-bold text-ink underline underline-offset-4 [overflow-wrap:anywhere]';

/**
 * One fact in the detail. A long link or code in the booking (an attachment's address, a reference)
 * wraps inside it: the box may shrink below its text, so a phone never scrolls sideways.
 */
function Fact({ label, children, wide = false }: { label: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className={wide ? 'min-w-0 @xl:col-span-2' : 'min-w-0'}>
      <dt className="sign-label text-ink-2 [--sign-size:11.5px]">{label}</dt>
      <dd className="mt-1 min-w-0 text-[16px] leading-snug font-medium text-ink [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

/** Everything about one appointment, shown when its row is opened. */
export function AppointmentDetail({ r, linkChoices }: { r: AppointmentListItem; linkChoices?: LinkChoices }) {
  const tel = telUrl(r.phone);
  const address = addressLine(r);
  const maps = mapsHref(r);
  const duration = durationWords(r.durationMinutes, r.durationText);
  const parts = crewPartsWithCounts(r.parts).map(formatCrewPart);
  const booked = [r.agentName, ...r.additionalAgents].filter(Boolean).join(', ');
  return (
    <dl className="mt-3 grid grid-cols-[minmax(0,1fr)] gap-x-6 gap-y-3 border-t border-solid border-line pt-3 @xl:grid-cols-[repeat(2,minmax(0,1fr))]">
      <Fact label="Starts">
        <time dateTime={r.startsAt}>{formatDateTime(r.startsAt)}</time>
        {duration ? ` · ${duration}` : ''}
      </Fact>
      {r.timeframe ? <Fact label="Arrival window">{r.timeframe}</Fact> : null}
      <Fact label="Phone">
        {tel ? (
          <a href={tel} className={LINK}>
            {formatPhone(r.phone)}
          </a>
        ) : (
          (r.phone ?? 'None in the booking')
        )}
      </Fact>
      {r.email ? (
        <Fact label="Email">
          <a href={`mailto:${r.email}`} className={LINK}>
            {r.email}
          </a>
        </Fact>
      ) : null}
      <Fact label="Address" wide>
        {address && maps ? (
          <a href={maps} target="_blank" rel="noopener noreferrer" className={LINK}>
            {address}
          </a>
        ) : (
          (address ?? 'None in the booking')
        )}
      </Fact>
      <Fact label="Booked with">{booked || 'Nobody named'}</Fact>
      <Fact label={r.kind === 'install' ? 'Crew' : 'Team member'}>
        <WhoLine who={whoOf(r)} />
      </Fact>
      {parts.length ? <Fact label="Parts">{parts.join(', ')}</Fact> : null}
      {r.kind === 'install' ? <Fact label="Crews see">{r.crewParts.length ? r.crewParts.join(', ') : 'No parts'}</Fact> : null}
      {r.flashMessage ? (
        <Fact label="Flash message" wide>
          <span className="font-bold whitespace-pre-line text-warn">{r.flashMessage}</span>
        </Fact>
      ) : null}
      {r.notes ? (
        <Fact label="Notes" wide>
          <span className="whitespace-pre-line">{r.notes}</span>
        </Fact>
      ) : null}
      {r.constraints ? (
        <Fact label="Constraints" wide>
          <span className="whitespace-pre-line">{r.constraints}</span>
        </Fact>
      ) : null}
      {r.customFields.map((f) => (
        <Fact key={f.label} label={f.label} wide>
          <span className="whitespace-pre-line">{f.value}</span>
        </Fact>
      ))}
      {r.jobId ? (
        // Every install booked in ServiceMinder is a job (the database makes it on import).
        <Fact label="Job" wide>
          <Link href={`/jobs/${encodeURIComponent(r.jobId)}`} prefetch={false} className={LINK}>
            Open the job on Jobs
          </Link>
        </Fact>
      ) : null}
      {r.kind === 'estimate' ? (
        <Fact label="Estimate" wide>
          {r.estimateId ? (
            <Link href={`/field?e=${encodeURIComponent(r.estimateId)}`} prefetch={false} className={LINK}>
              Open the estimate started from this visit
            </Link>
          ) : r.estimateElsewhere ? (
            'Someone else started the estimate for this visit.'
          ) : linkChoices && !r.removed ? (
            <VisitEstimate visitId={r.id} choices={linkChoices.get(r.id) ?? []} />
          ) : (
            'No estimate started from this visit yet.'
          )}
        </Fact>
      ) : null}
    </dl>
  );
}

const SUMMARY = 'flex min-h-12 cursor-pointer list-none items-start gap-3 rounded-control focus-visible:outline-offset-2 [&::-webkit-details-marker]:hidden';

/** One business day's appointments: a plate of rows on phones, a hairline table on wide screens. Each opens to its detail. */
export function AppointmentRows({ rows, label, linkChoices }: { rows: readonly AppointmentListItem[]; label: string; linkChoices?: LinkChoices }) {
  return (
    <>
      <ul aria-label={label} className="plate divide-y divide-solid divide-line @4xl:hidden">
        {rows.map((r) => (
          <li key={r.id} className="px-4 py-3">
            <details className="group">
              <summary className={SUMMARY}>
                <span className="w-[72px] shrink-0 pt-0.5">
                  <time dateTime={r.startsAt} className="gauge-m block text-[19px] text-ink">
                    {formatTime(r.startsAt)}
                  </time>
                  {durationWords(r.durationMinutes, r.durationText) ? (
                    <span className="block text-[14px] font-semibold text-ink-2">{durationWords(r.durationMinutes, r.durationText)}</span>
                  ) : null}
                </span>
                <span className="min-w-0 flex-1 space-y-1">
                  <span className={`block text-[18px] leading-snug font-extrabold text-ink ${r.removed ? 'line-through' : ''}`}>{r.customer ?? 'No name in the booking'}</span>
                  <span className="block text-[15px] font-medium text-ink-2">{[r.city, r.service].filter(Boolean).join(' · ')}</span>
                  <RowTags r={r} />
                  <WhoLine who={whoOf(r)} className="text-[15px]" />
                </span>
                <Icon icon={ChevronDown} className="mt-1 text-ink-2 transition-transform group-open:rotate-180" />
              </summary>
              <AppointmentDetail r={r} linkChoices={linkChoices} />
            </details>
          </li>
        ))}
      </ul>

      <div className={`${TABLE.plate} hidden @4xl:block`}>
        <table className={`${TABLE.table} table-fixed`}>
          <caption className="sr-only">{label}</caption>
          <colgroup>
            <col className="w-28" />
            <col />
            <col className="w-56" />
            <col className="w-56" />
          </colgroup>
          <thead>
            <tr className={TABLE.headRow}>
              <th scope="col" className={TABLE.th}>
                Time
              </th>
              <th scope="col" className={TABLE.th}>
                Customer
              </th>
              <th scope="col" className={TABLE.th}>
                Service
              </th>
              <th scope="col" className={TABLE.th}>
                Who goes
              </th>
            </tr>
          </thead>
          <tbody className={TABLE.body}>
            {rows.map((r) => (
              <tr key={r.id} className="align-top">
                <td className={TABLE.td}>
                  <time dateTime={r.startsAt} className="gauge-m block text-[19px] text-ink">
                    {formatTime(r.startsAt)}
                  </time>
                  {durationWords(r.durationMinutes, r.durationText) ? (
                    <span className="block text-[14px] font-semibold text-ink-2">{durationWords(r.durationMinutes, r.durationText)}</span>
                  ) : null}
                </td>
                <td className={TABLE.td}>
                  <details className="group">
                    <summary className={SUMMARY}>
                      <span className="min-w-0 flex-1">
                        <span className={`block font-extrabold text-ink group-hover:underline ${r.removed ? 'line-through' : ''}`}>{r.customer ?? 'No name in the booking'}</span>
                        <span className="block text-[15px] font-medium text-ink-2">{r.city ?? 'No town in the booking'}</span>
                      </span>
                      <Icon icon={ChevronDown} className="mt-0.5 text-ink-2 transition-transform group-open:rotate-180" />
                    </summary>
                    <AppointmentDetail r={r} linkChoices={linkChoices} />
                  </details>
                </td>
                <td className={TABLE.td}>
                  <p className="font-semibold text-ink">{r.service}</p>
                  <div className="mt-1.5">
                    <RowTags r={r} />
                  </div>
                </td>
                <td className={`${TABLE.td} text-[15px]`}>
                  <WhoLine who={whoOf(r)} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** "Last import: Dec 1 · 9:14 AM by Jamie (2026-December.csv): 3 added · 1 updated · 6 unchanged · 1 removed." */
export function LastImportLine({ last, error }: { last: LastImport | null; error: string | null }) {
  if (error) return <p className="font-bold text-warn">The last import could not be read: {error}</p>;
  if (!last) return <p>No import yet.</p>;
  return (
    <p>
      <span className="font-bold text-ink">Last import:</span>{' '}
      <time dateTime={last.importedAt}>{formatShortDateTime(last.importedAt)}</time>
      {last.importedBy ? ` by ${last.importedBy}` : ''}
      {last.filename ? ` (${last.filename})` : ''}: {importCountsLine(last)}
      {last.problemCount ? ` · ${last.problemCount} ${last.problemCount === 1 ? 'row' : 'rows'} not used` : ''}.
    </p>
  );
}

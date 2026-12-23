'use client';
// The Roof card of the field tech sheet: the satellite roof lookup of the job's house, for everyone
// who opens the sheet (a crew too). Read only, sized for a phone: the small picture of the house with
// the roof outline on it, the figures a crew uses (attic floor, roof surface, pitch, faces, and the
// eaves, ridges, rakes and stories when the lookup has them), the address Google matched, the photo's
// month, the lookup's own confidence, and whether someone checked it is the right house. It says
// plainly these are satellite estimates. Never a price.
// Everything comes from the copy the phone keeps with the job (lib/offline/crewRoof.ts), so it shows
// with no signal. Opened with signal, the sheet asks the server for the job's roof: the saved lookup,
// or one automatic lookup of the job's address, once for the job, decided on the server
// (app/api/crew/jobs/[id]/roof). The owner, the office and an estimator get "Open in Roof lookup",
// the full tool on that lookup; a crew cannot open that page and gets no link.
import { useEffect, useSyncExternalStore } from 'react';
import { bandLine, CONFIDENCE_WORDS, failureLine, houseLine, leftOutLine, roofToolHref, ROOF_ESTIMATES_LINE, stateLine, type JobRoofState, type RoofCard } from '@/lib/roof/jobCard';
import { getSavedRoof, isRoofLooking, isRoofUnreachable, refreshJobRoof, subscribeRoofLooking } from '@/lib/offline/crewRoof';
import type { SavedRoof } from '@/lib/offline/crewRoofCore';
import { num } from '@/lib/format';
import { Button, buttonClass, cx, ExternalLink, Icon, LoaderCircle, RefreshCw, Satellite, Tag, type TagTone } from '@/components/daymark';
import { useLive } from '@/app/field/hooks';

const TONE: Record<RoofCard['confidence']['level'], TagTone> = { high: 'ok', check: 'warn', low: 'bad' };

/** The job's Roof card, from the phone's copy; with signal, it asks the server for the job's roof once per open. */
export function JobRoof({ jobId, ownerId, online, closed, canOpenTool, office }: { jobId: string; ownerId: string; online: boolean; closed: boolean; canOpenTool: boolean; office: boolean }) {
  const saved = useLive<SavedRoof | null>(() => getSavedRoof(ownerId, jobId), [ownerId, jobId], null);
  const looking = useSyncExternalStore(
    subscribeRoofLooking,
    () => isRoofLooking(jobId),
    () => false,
  );
  const unreachable = useSyncExternalStore(
    subscribeRoofLooking,
    () => isRoofUnreachable(jobId),
    () => false,
  );
  useEffect(() => {
    if (online) void refreshJobRoof(ownerId, jobId, { ensure: true, closed });
  }, [online, ownerId, jobId, closed]);
  return (
    <RoofCardView saved={saved} looking={looking} unreachable={unreachable} online={online} closed={closed} canOpenTool={canOpenTool} office={office} onRetry={() => void refreshJobRoof(ownerId, jobId, { ensure: true, retry: true })} />
  );
}

export function RoofCardView({
  saved,
  looking,
  unreachable = false,
  online,
  closed,
  canOpenTool,
  office = false,
  onRetry,
}: {
  /** What the phone keeps for the job; null when nothing. */
  saved: SavedRoof | null;
  /** A lookup is running now. */
  looking: boolean;
  /** This sheet asked the server and got no answer. */
  unreachable?: boolean;
  online: boolean;
  /** The job is completed or cancelled: no lookup runs for it. */
  closed: boolean;
  /** The person can open the Roof lookup tool (never a crew). */
  canOpenTool: boolean;
  /** The owner or the office reads it: told what to put right, not to ask themselves. */
  office?: boolean;
  onRetry: () => void;
}) {
  const card = saved?.state === 'done' ? saved.card : undefined;
  // With no card to show: a lookup running, or what the phone last heard (nothing: none yet).
  const waiting: Exclude<JobRoofState, 'done'> = looking ? 'looking' : saved && saved.state !== 'done' ? saved.state : 'none';
  return (
    <section aria-labelledby="sheet-roof-title" className="plate p-4" data-testid="sheet-roof" data-roof-state={card ? 'done' : waiting}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Icon icon={Satellite} size="l" className="text-ink" />
        <h2 id="sheet-roof-title" className="min-w-0 flex-1 text-[22px] leading-tight font-extrabold text-ink">
          Roof
        </h2>
        {card ? <Tag tone={TONE[card.confidence.level]}>{CONFIDENCE_WORDS[card.confidence.level]}</Tag> : null}
      </div>
      {card ? (
        <RoofFacts card={card} picture={saved?.picture ?? null} canOpenTool={canOpenTool} />
      ) : waiting === 'looking' ? (
        <p role="status" className="mt-2 flex items-start gap-2 text-[16px] leading-snug font-semibold text-ink">
          <Icon icon={LoaderCircle} size="s" className="mt-0.5 shrink-0 animate-spin motion-reduce:animate-none" />
          <span>{stateLine('looking', { online, closed })}</span>
        </p>
      ) : waiting === 'failed' ? (
        <div className="mt-2 space-y-2.5" data-testid="roof-failed">
          <p className="text-[16px] leading-snug font-bold text-ink">{failureLine(saved?.failure?.code ?? 'failed', office)}</p>
          {unreachable && online ? (
            <p role="status" className="text-[15.5px] leading-snug font-semibold text-ink">
              That try did not go through. Try again in a moment.
            </p>
          ) : null}
          {!saved?.failure?.canRetry ? (
            <p className="text-[15.5px] leading-snug font-medium text-ink-2">You can try again tomorrow.</p>
          ) : online ? (
            <Button icon={RefreshCw} onClick={onRetry}>
              Try again
            </Button>
          ) : (
            <p className="text-[15.5px] leading-snug font-medium text-ink-2">Try again when you have signal.</p>
          )}
        </div>
      ) : (
        <p className="mt-2 text-[16px] leading-snug font-semibold text-ink-2" data-testid="roof-none">
          {stateLine(waiting, { online, closed, office, unreachable, heard: saved !== null })}
        </p>
      )}
    </section>
  );
}

function Fact({ label, children }: { label: string; children: string }) {
  return (
    <div className="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-3 py-2">
      <dt className="text-[15.5px] font-semibold text-ink-2">{label}</dt>
      <dd className="text-[17px] leading-snug font-extrabold text-ink tabular-nums [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

function RoofFacts({ card, picture, canOpenTool }: { card: RoofCard; picture: string | null; canOpenTool: boolean }) {
  const f = card.figures;
  const leftOut = leftOutLine(card);
  const sqft = (n: number | null) => (n === null ? 'Not known' : `${num(n)} sq ft`);
  const pitch = f.pitches.length ? `${f.pitches[0]}${f.pitches.length > 1 ? `, also ${f.pitches.slice(1).join(' and ')}` : ''}` : 'Not known';
  return (
    <>
      <p className="mt-1 text-[15.5px] leading-snug font-medium text-ink-2" data-testid="roof-estimates">
        {ROOF_ESTIMATES_LINE}
      </p>
      {picture ? (
        // eslint-disable-next-line @next/next/no-img-element -- a picture kept on the phone (a data: URL), shown with no signal
        <img
          src={picture}
          alt={card.photo ? 'Satellite photo of the house with the roof outline drawn on it' : 'Drawing of the roof outline of the house'}
          width={640}
          height={640}
          className="mt-3 block aspect-square w-full max-w-[26rem] rounded-control border-[length:var(--bw)] border-solid border-line object-cover"
          data-testid="roof-picture"
        />
      ) : (
        <p className="mt-3 text-[15px] leading-snug font-medium text-ink-2">The photo of this roof is not on this phone.</p>
      )}
      {picture && leftOut ? <p className="mt-2 text-[15px] leading-snug font-medium text-ink-2">{leftOut}</p> : null}
      <dl className="mt-3 divide-y divide-line border-t border-solid border-line" data-testid="roof-figures">
        <Fact label="Attic floor">{sqft(f.atticFloorSqft)}</Fact>
        <Fact label="Roof surface">{sqft(f.roofSqft)}</Fact>
        <Fact label="Pitch">{pitch}</Fact>
        {f.faces > 0 ? <Fact label="Roof faces">{num(f.faces)}</Fact> : null}
        {f.eaveFt !== null ? <Fact label="Eaves">{`${num(f.eaveFt)} ft`}</Fact> : null}
        {f.ridgeFt !== null ? <Fact label="Ridges">{`${num(f.ridgeFt)} ft`}</Fact> : null}
        {f.rakeFt !== null ? <Fact label="Rakes">{`${num(f.rakeFt)} ft`}</Fact> : null}
        {f.stories !== null ? <Fact label="Stories">{num(f.stories)}</Fact> : null}
      </dl>
      {card.address ? (
        <p className="mt-3 text-[15px] leading-snug font-medium text-ink-2" data-testid="roof-address">
          Google matched this address:
          <span className="block text-[16px] font-bold text-ink [overflow-wrap:anywhere]"> {card.address}</span>
        </p>
      ) : (
        <p className="mt-3 text-[15px] leading-snug font-semibold text-ink" data-testid="roof-address">
          {card.picked ? 'This roof was picked on the photo. Google gave no address for it.' : 'Google gave no address for this roof.'}
        </p>
      )}
      <p className="text-[15px] leading-snug font-medium text-ink-2">{card.photoMonth ? `Photo from ${card.photoMonth}.` : 'The date of the photo is not known.'}</p>
      <p className="mt-2 text-[15px] leading-snug font-medium text-ink-2">{bandLine(card.confidence.bandPct)}</p>
      {card.confidence.reasons.length ? (
        <ul className="mt-1 space-y-1" aria-label="Why">
          {card.confidence.reasons.map((r) => (
            <li key={r} className="text-[15px] leading-snug font-semibold text-ink [overflow-wrap:anywhere]">
              {r}
            </li>
          ))}
        </ul>
      ) : null}
      <p
        role="note"
        className={cx(
          'mt-3 text-[15.5px] leading-snug',
          card.house.checked ? 'font-semibold text-ink' : 'rounded-control border-l-4 border-solid border-edge bg-hivis-wash py-2.5 pr-3 pl-3 font-bold text-ink',
        )}
        data-testid="roof-house-check"
      >
        {houseLine(card.house)}
      </p>
      {canOpenTool ? (
        <a href={roofToolHref(card)} className={buttonClass({ variant: 'secondary', size: 'sm' }, 'mt-3 w-full no-underline')}>
          <Icon icon={ExternalLink} size="s" className="shrink-0" />
          <span className="min-w-0 truncate">Open in Roof lookup</span>
        </a>
      ) : null}
    </>
  );
}

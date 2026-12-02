'use client';
// How far to trust the takeoff, in one place under the photo (lib/roof/confidence): a High / Check /
// Low pill with the house and the photo, the main pitch as a reading (its sign label and gauge
// numerals, as the page's dock has it: the sheet's dock has room for its two tiles only, so this is
// where the sheet shows the pitch), and at most three reasons, each with what to do
// about it. When the house still needs checking the row opens in place on that question ("Is this
// the right house?" with Right house / Tap the right roof); when Google matched another house than
// the one typed, a hazard says so ("Google found 12 Elkton Rd, not 878."). It replaces the chip on
// the photo, the green "matched" line, the photo's quality words and the always-on hazard box. Once
// checked, it says who checked the house and when ("Confirmed today 7:30 AM by Pat"): the check is
// kept with the lookup (P1-A), so a reload or a saved lookup doesn't ask again. Also what to check
// on site (the on-site checklist under Adjust).
import { memo, type Ref } from 'react';
import { checkOnSite, imageryText, pitchText, type RoofFigures, type RoofJob, type RoofResult } from '@/lib/roof/lookup';
import type { Confidence, ConfidenceLevel, ConfidenceReason } from '@/lib/roof/confidence';
import { checkedText, type LookupCheck } from '@/lib/roof/choices';
import { HOUSE_CHIP, houseState } from '@/lib/roof/photo';
import { Banner, Button, CircleCheck, Icon, Info, MapPin, OctagonAlert, Pointer, SignLabel, Tag, TriangleAlert, type LucideIcon, type TagTone } from '@/components/daymark';
import type { Picking } from './useTakeoff';
import { setAdjustOpen } from './adjustOpen';

/** What the satellite numbers never include. */
export const ATTIC_ROOMS = 'Finished attic rooms, cathedral ceilings and knee walls are not in these numbers. Measure them on site.';

/** Where the takeoff's parts are found, for a reason's fix and the dock's "why not yet" link. */
export const TARGETS = {
  house: 'roof-house-check',
  question: 'roof-lower-question',
  faces: 'roof-faces-head',
  photo: 'roof-photo',
} as const;

/**
 * Scrolls a part of the takeoff to just under the top of what shows (the sheet's header, if any),
 * so all of it is above the dock when it fits (centred, a tall card's buttons were left under the
 * dock on a short phone).
 */
function reveal(el: HTMLElement) {
  const sheet = el.closest<HTMLElement>('[role=dialog]');
  const head = sheet?.querySelector('[data-sheet-head]')?.getBoundingClientRect();
  const top = (head ? head.bottom : 0) + 12;
  const delta = el.getBoundingClientRect().top - top;
  if (sheet) sheet.scrollBy({ top: delta, behavior: 'smooth' });
  else window.scrollBy({ top: delta, behavior: 'smooth' });
}

/** The targets inside Adjust: it opens first when it is closed. */
const IN_ADJUST: ReadonlySet<string> = new Set([TARGETS.faces]);

/** Brings a part of the takeoff into view (and its first button into focus, for the house check). */
export function goTo(id: string, tries = 3) {
  const el = document.getElementById(id);
  if (!el && IN_ADJUST.has(id) && tries > 0) {
    setAdjustOpen(true);
    // Once Adjust has drawn its parts.
    requestAnimationFrame(() => requestAnimationFrame(() => goTo(id, tries - 1)));
    return;
  }
  if (!el) return;
  reveal(el);
  const button = id === TARGETS.house ? el.querySelector<HTMLElement>('button') : null;
  (button ?? el).focus({ preventScroll: true });
}

/**
 * Finished rooms are said up front when the house likely has them: a steep main roof (10/12 or
 * more, a Cape or a 1½-story house) or small pitched faces like dormers. Otherwise it is one line
 * of the on-site checklist.
 */
export function atticRoomsLikely(r: Pick<RoofResult, 'segments'>, f: Pick<RoofFigures, 'mainPitch'>): boolean {
  return (f.mainPitch ?? 0) >= 10 || r.segments.some((s) => !s.lower && !s.lowSlope && s.rise >= 2 && s.groundM2 < 10);
}

/**
 * What to check on site for this area: what the aerial photo can't see. For an attic the knee
 * walls, finished rooms and attic access are asked as the on-site checklist under it (AdjustPlate).
 */
export function onSiteItems(result: RoofResult, f: RoofFigures, job: RoofJob): string[] {
  if (job === 'walls' || job === 'rim_joist' || job === 'garage') return [];
  if (job === 'crawlspace') return ['Crawlspace access and height: where it is and how high.'];
  return atticRoomsLikely(result, f) ? [] : [ATTIC_ROOMS];
}

const LEVEL: Record<ConfidenceLevel, { tone: TagTone; icon: LucideIcon }> = {
  high: { tone: 'ok', icon: CircleCheck },
  check: { tone: 'warn', icon: TriangleAlert },
  low: { tone: 'bad', icon: OctagonAlert },
};

/** The level as a pill: "High", "Check" or "Low", in its colour with an icon. */
export function ConfidencePill({ confidence }: { confidence: Pick<Confidence, 'level' | 'label'> }) {
  const l = LEVEL[confidence.level];
  return (
    <Tag tone={l.tone} icon={l.icon}>
      <span className="sr-only">Confidence: </span>
      {confidence.label}
    </Tag>
  );
}

/** The house's address as Google matched it, or the roof tapped on the photo. */
function HouseAddress({ result }: { result: RoofResult }) {
  return (
    <p className="flex items-start gap-2 text-[16px] leading-snug font-bold text-ink">
      <Icon icon={MapPin} size="s" className="mt-0.5 text-ink-2" />
      <span className="min-w-0 [overflow-wrap:anywhere]">{result.address ?? 'The roof you tapped on the photo'}</span>
    </p>
  );
}

/**
 * Reasons said elsewhere: the house check shows its own (the question, or the hazard for another
 * house), and a lower roof's question is its own card right under this row.
 */
const HOUSE_REASONS = new Set<ConfidenceReason['code']>(['address_mismatch', 'rough_placement', 'pin_unconfirmed', 'lower_unanswered']);

const SEVERITY: Record<ConfidenceReason['severity'], { icon: LucideIcon; className: string }> = {
  low: { icon: OctagonAlert, className: 'text-bad' },
  check: { icon: TriangleAlert, className: 'text-warn' },
  info: { icon: Info, className: 'text-ink-2' },
};

/** A reason's fix as a link to the part of the screen it is about (none for what is done on site). */
const FIX_TARGET: Partial<Record<ConfidenceReason['fix']['action'], string>> = {
  answer_lower: TARGETS.question,
  open_structures: TARGETS.faces,
  check_photo: TARGETS.photo,
};

/**
 * The row under the photo. `heading` is the result's heading (focus goes there after a lookup):
 * the question while the house needs checking, else the address. While the estimator picks the
 * right roof on the photo, only the pill and the address show (the bar at the bottom says what to do).
 */
export const ConfidenceRow = memo(function ConfidenceRow({
  result,
  f,
  job,
  confidence,
  confirmed,
  check = null,
  needsConfirm = confidence.needsConfirm,
  tracing = false,
  picking,
  busy,
  pitchInDock = false,
  heading,
  onPick,
  onConfirm,
}: {
  result: RoofResult;
  /** Only what the row says from the numbers (the pitch, and the parts with no roof data), so a face toggle leaves it be (P1-G). */
  f: Pick<RoofFigures, 'mainPitch' | 'wallRunRough' | 'unmatchedSqft' | 'unmatchedOut'>;
  job: RoofJob;
  confidence: Confidence;
  confirmed: boolean;
  /** Who checked the house and when, once it is checked. */
  check?: LookupCheck | null;
  /** Whether the house check is asked (the takeoff's: a photo with no roof data is checked by tracing it); default the confidence's. */
  needsConfirm?: boolean;
  /** The outline is being traced on the photo: that is the house check, so the row asks nothing and offers no other roof. */
  tracing?: boolean;
  picking: Picking;
  /** A lookup is running for this house. */
  busy: boolean;
  /** The dock shows the pitch (the page's): the row doesn't repeat it. */
  pitchInDock?: boolean;
  heading?: Ref<HTMLHeadingElement>;
  onPick: (p: Picking) => void;
  onConfirm: () => void;
}) {
  const pin = result.precision === 'PIN';
  const ask = needsConfirm && picking === 'off' && !tracing;
  const site = checkOnSite(result, f, job, true);
  // A reason in the words for this area where it has them ("… Turn it on below if it is over the attic.").
  const words = (r: ConfidenceReason) => site.find((s) => s !== r.text && s.startsWith(r.text)) ?? r.text;
  const reasons = confidence.reasons.filter((r) => !HOUSE_REASONS.has(r.code));
  const rooms = (job === 'attic' || job === 'crawlspace') && atticRoomsLikely(result, f);
  const house = houseState(result, confirmed, false, Boolean(confidence.mismatch));
  const photo = imageryText(result);
  const tags = [pin ? (confirmed ? 'Right roof' : 'Roof you tapped') : HOUSE_CHIP[house], photo ? `Photo ${photo}` : null].filter(Boolean);
  const pitch = !pitchInDock && f.mainPitch !== null ? pitchText(f.mainPitch) : null;
  return (
    <section id={TARGETS.house} aria-labelledby="roof-result-head" className="plate space-y-3 p-3.5">
      <div className="flex items-start gap-2">
        <ConfidencePill confidence={confidence} />
        <h2 id="roof-result-head" ref={heading} tabIndex={-1} className="min-w-0 pt-0.5 text-[17.5px] leading-snug font-extrabold text-ink [overflow-wrap:anywhere] focus:outline-none focus-visible:outline-[3px]">
          {ask ? (pin ? 'Is the white outline on the roof you tapped?' : 'Is this the right house?') : (result.address ?? 'The roof you tapped on the photo')}
        </h2>
      </div>
      {ask && confidence.mismatch ? (
        // The hazard's title is the finding itself, so it takes one line less on a small phone.
        <Banner tone="hazard" title={confidence.mismatch.text} live={false} />
      ) : null}
      {ask ? (
        <>
          {/* Right house takes its own width, so it is never broken over two lines. */}
          <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-2.5">
            <Button variant="primary" size="sm" onClick={onConfirm} className="px-5">
              Right house
            </Button>
            <Button size="sm" block onClick={() => onPick('tap')} disabled={busy}>
              Tap the right roof
            </Button>
          </div>
          {!pin && !confidence.mismatch ? <p className="text-[15.5px] leading-snug font-medium text-ink-2">Google placed this address roughly, so the white outline may be on a neighbour&apos;s house.</p> : null}
          <HouseAddress result={result} />
        </>
      ) : null}
      {/* The house and the photo, and the pitch beside them as a reading (as in a dock), so it reads as the pitch. */}
      <div className="flex items-baseline justify-between gap-3">
        <p className="min-w-0 text-[15px] font-semibold text-ink-2">{tags.join(' · ')}</p>
        {pitch ? (
          <p data-pitch className="flex shrink-0 items-baseline gap-1.5 whitespace-nowrap">
            <SignLabel size={11} tone="ink-2">
              Pitch
            </SignLabel>{' '}
            <span className="gauge-m text-[22px] leading-none text-ink">{pitch}</span>
          </p>
        ) : null}
      </div>
      {confirmed && check && !ask ? (
        <p data-house-checked className="flex items-start gap-2 text-[15px] leading-snug font-semibold text-ink-2">
          <Icon icon={CircleCheck} size="s" className="mt-0.5 shrink-0 text-ok" />
          <span>{checkedText(check)}</span>
        </p>
      ) : null}
      {rooms ? (
        <p className="flex items-start gap-2 text-[15.5px] leading-snug font-semibold text-ink">
          <Icon icon={TriangleAlert} size="s" className="mt-0.5 shrink-0 text-warn" />
          <span>{ATTIC_ROOMS}</span>
        </p>
      ) : null}
      {reasons.length ? (
        <ul aria-label="Why" className="space-y-2">
          {reasons.map((r, i) => {
            const s = SEVERITY[r.severity];
            const target = FIX_TARGET[r.fix.action];
            return (
              <li key={`${r.code}-${i}`} className="flex items-start gap-2 text-[15.5px] leading-snug font-semibold text-ink">
                <Icon icon={s.icon} size="s" className={`mt-0.5 shrink-0 ${s.className}`} />
                <span className="min-w-0">
                  {words(r)}
                  {target ? (
                    <>
                      {' '}
                      <button type="button" onClick={() => goTo(target)} className="-my-[11px] inline-block py-[11px] font-bold whitespace-nowrap underline underline-offset-4">
                        {r.fix.label}
                      </button>
                    </>
                  ) : null}
                </span>
              </li>
            );
          })}
        </ul>
      ) : null}
      {!ask && picking === 'off' && !tracing ? (
        <Button variant="ghost" size="sm" icon={Pointer} onClick={() => onPick('tap')} disabled={busy} className="-ml-2 px-2 text-[15px]">
          Wrong house? Tap the right roof
        </Button>
      ) : null}
    </section>
  );
});

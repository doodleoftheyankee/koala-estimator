'use client';
// The takeoff's dock, shared by the Roof lookup page and an area's sheet: always at the bottom of
// the screen (above the tab bar on the page), it holds what the estimator can do right now.
//   running  only Stop (the lookup can always be stopped, never under the tab bar)
//   picking  "Tap the right roof on the photo · Cancel", then "Look up this roof instead?"
//   result   the live numbers (ReadoutStrip on the page; the sheet's "Which number to use" tiles)
//            and the one action (Start an estimate here / Use 1,970 sq ft); when it can't be used
//            yet, the reason is a link to what is open (the house check, a lower roof, the faces).
// Also the source line under Adjust: the photo's month, when it was looked up, and New lookup.
// With no signal (P1-B) the lookup on screen works as ever; a new one (New lookup, another roof
// tapped on the photo) says it needs a connection.
import { memo, type ReactNode } from 'react';
import { pitchText, roundSqft, whenText, type LatLng, type RoofResult } from '@/lib/roof/lookup';
import { bandRange } from '@/lib/roof/confidence';
import { photoShown, sourceLine, type PhotoShown } from '@/lib/roof/photo';
import { stopRoofLookup, type RoofLookup } from '@/lib/offline/roofLookup';
import { num } from '@/lib/format';
import { Button, cx, Dock, Icon, ReadoutStrip, RefreshCw, Satellite, X, type ReadoutCell } from '@/components/daymark';
import { useOnline } from '../../hooks';
import { goTo } from './ConfidenceRow';
import { sqftValue, traceDone, type PickMode, type Picking, type Takeoff, type TraceStart, type Tracer } from './useTakeoff';
import { traceCrosses, traceSizeText } from '@/lib/roof/trace';

type DockAt = 'fixed' | 'sticky';

/** A number with the ± range shown when the lookup is rough (Low): "1,370–1,850". */
export function rangeText(t: Pick<Takeoff, 'confidence'>, sqft: number | null): string | null {
  if (sqft === null || !t.confidence || t.confidence.level !== 'low') return null;
  const r = bandRange(sqft, t.confidence.bandPct);
  return `${num(r.low)}–${num(r.high)}`;
}

/** Square feet as shown (to ten), so a change chip is the difference of the numbers on screen. */
export const shownSqft = (n: number | null) => (n === null ? null : roundSqft(n));

/** Under a number's dash when the parts left out add up to more than the whole roof (never a bare 0). */
export const CHECK_FACES = 'Check the faces';

/**
 * The page's readings: attic floor, roof deck and the main pitch. When the parts left out add up to
 * more than the whole roof (lib/roof/lookup overLeftOut) the two numbers are a dash with "Check the
 * faces" under it, never a bare 0; the dock's line says why.
 */
export function houseCells(t: Pick<Takeoff, 'f' | 'confidence'>): ReadoutCell[] {
  const f = t.f;
  if (!f) return [];
  const none = f.overLeftOut;
  return [
    none
      ? { key: 'floor', label: 'Attic floor', value: null, text: '—', note: CHECK_FACES }
      : { key: 'floor', label: 'Attic floor', value: shownSqft(f.floorSqft), text: sqftValue(f.floorSqft), unit: 'sq ft', range: rangeText(t, f.floorSqft) },
    none
      ? { key: 'deck', label: 'Roof deck', value: null, text: '—', note: CHECK_FACES }
      : { key: 'deck', label: 'Roof deck', value: shownSqft(f.deckSqft), text: sqftValue(f.deckSqft), unit: f.deckSqft === null ? undefined : 'sq ft', range: rangeText(t, f.deckSqft) },
    { key: 'pitch', label: 'Pitch', value: null, text: f.mainPitch !== null ? pitchText(f.mainPitch) : '—' },
  ];
}

/** The page's numbers in the dock: plain gauges, no choice (the page has no Use). */
export function HouseReadout({ t }: { t: Pick<Takeoff, 'f' | 'confidence'> }) {
  return <ReadoutStrip cells={houseCells(t)} className="grid-cols-[1fr_1fr_auto]" />;
}

/**
 * Why the action can't be used yet, as a link to what is open (or plain words when nothing on
 * screen fixes it). Its hit area is a full 44 px tall (gloves, sunlight) while the line keeps its
 * height: the padding is taken back by a negative margin.
 */
export function BlockedLink({ text, target }: { text: string; target: string | null }) {
  if (!target) return <>{text}</>;
  return (
    <button type="button" data-blocked-link onClick={() => goTo(target)} className={cx(TALL_LINK, 'block w-full text-left underline decoration-2 underline-offset-4')}>
      {text}
    </button>
  );
}

/** A text link with a 44 px tall hit area that doesn't change the height of its line. */
export const TALL_LINK = 'min-h-11 py-[11px] -my-[11px]';

/** No signal: why a new lookup (another roof, New lookup) can't be made now. */
export const NEW_LOOKUP_OFFLINE = 'No signal. A new lookup needs a connection.';

/** The bar while picking the right roof on the photo: what to do, and Cancel (then Look up; with no signal, why not). */
function PickBar({
  picking,
  mode = 'house',
  busy,
  offline,
  position,
  onPick,
  onLookUp,
}: {
  picking: Exclude<Picking, 'off'>;
  /** The right house instead, or another building to add (P2-B). */
  mode?: PickMode;
  busy: boolean;
  offline: boolean;
  position: DockAt;
  onPick: (p: Picking) => void;
  onLookUp: (pin: LatLng) => void;
}) {
  const other = mode === 'building';
  return (
    <Dock position={position} label={other ? 'Pick another building' : 'Pick the right roof'}>
      {picking === 'tap' ? (
        <div className="flex items-center justify-between gap-3">
          <p className="text-[17px] leading-snug font-extrabold text-ink">{other ? 'Tap the other building on the photo' : 'Tap the right roof on the photo'}</p>
          <Button size="sm" onClick={() => onPick('off')} className="shrink-0">
            Cancel
          </Button>
        </div>
      ) : (
        <div className="space-y-2.5">
          <p className="text-[18px] font-extrabold text-ink">{other ? 'Add this building?' : 'Look up this roof instead?'}</p>
          {offline ? <p className="text-[15px] leading-snug font-bold text-ink-2">{NEW_LOOKUP_OFFLINE}</p> : null}
          <div className="grid grid-cols-2 gap-3">
            <Button onClick={() => onPick('off')}>Cancel</Button>
            <Button
              variant="primary"
              icon={Satellite}
              disabled={busy || offline}
              onClick={() => {
                onPick('off');
                onLookUp(picking);
              }}
            >
              {other ? 'Add it' : 'Look up'}
            </Button>
          </div>
        </div>
      )}
    </Dock>
  );
}

/**
 * The dock while the outline is traced on the photo (P2-B): its size as it changes, and Done (keep
 * it) or Cancel. Done waits while the sides cross; until a corner has moved it says what it keeps
 * ("Keep Google's outline": nothing is saved).
 */
function TraceBar({ ring, from, tracer, position }: { ring: readonly LatLng[]; from: TraceStart | null; tracer: Tracer; position: DockAt }) {
  const crossed = traceCrosses(ring);
  const done = traceDone(ring, from);
  return (
    <Dock position={position} label="Trace the outline">
      <div className="space-y-2.5" data-trace-bar>
        <p className="text-[17px] leading-snug font-extrabold text-ink">
          Outline <span className="gauge-m text-[22px]">{traceSizeText(ring)}</span>
        </p>
        {crossed ? <p className="text-[15px] leading-snug font-bold text-ink-2">The sides cross: move a corner first.</p> : null}
        <div className="grid grid-cols-2 gap-3">
          <Button onClick={tracer.cancel}>Cancel</Button>
          <Button variant="primary" disabled={done === 'wait'} onClick={() => tracer.finish()}>
            {done === 'keep' && from?.keep ? from.keep : 'Done'}
          </Button>
        </div>
      </div>
    </Dock>
  );
}

/**
 * The dock for one house's takeoff. `readout` and `children` (the action) show once there is a
 * result; `blocked` is why the action can't be used yet (a BlockedLink), else `note` says what it does.
 */
export function TakeoffDock({
  t,
  position,
  readout,
  note,
  blocked,
  children,
}: {
  t: Pick<Takeoff, 'estimateId' | 'address' | 'state' | 'result' | 'last' | 'picking' | 'setPicking' | 'start'> & Partial<Pick<Takeoff, 'pickMode' | 'tracing' | 'tracingFrom' | 'tracer' | 'addBuilding'>>;
  position: DockAt;
  readout?: ReactNode;
  note?: ReactNode;
  blocked?: ReactNode;
  children: ReactNode;
}) {
  const online = useOnline();
  if (t.state.running) {
    return (
      <Dock position={position}>
        <Button size="lg" block icon={X} onClick={() => stopRoofLookup(t.estimateId, t.address)}>
          Stop
        </Button>
      </Dock>
    );
  }
  if (!t.result || !t.last) return null;
  if (t.tracing && t.tracer) return <TraceBar ring={t.tracing} from={t.tracingFrom ?? null} tracer={t.tracer} position={position} />;
  if (t.picking !== 'off') {
    const add = t.pickMode === 'building' && t.addBuilding ? t.addBuilding : null;
    return (
      <PickBar picking={t.picking} mode={add ? 'building' : 'house'} busy={Boolean(t.state.running)} offline={!online} position={position} onPick={t.setPicking} onLookUp={(pin) => (add ? add(pin) : t.start({ pin }))} />
    );
  }
  return (
    <Dock position={position} readout={readout} blocked={blocked} note={blocked ? null : note}>
      {children}
    </Dock>
  );
}

/**
 * Where the numbers come from, at the end of the takeoff: "Aerial photo · Jun 2023" (the date of the
 * photo on screen: `shown`, from the photo), when it was looked up ("Saved lookup from today 7:30
 * AM" for one the server or the phone had), and New lookup (a fresh, paid lookup of the same house;
 * with no signal, that it needs a connection).
 */
export const SourceLine = memo(function SourceLine({ result, last, busy, offline = false, onNewLookup, shown }: { result: RoofResult; last: RoofLookup; busy: boolean; offline?: boolean; onNewLookup: () => void; shown?: PhotoShown }) {
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-solid border-line pt-3 text-[15px] font-semibold text-ink-2">
      <Icon icon={Satellite} size="s" />
      <span data-source-photo={shown ?? photoShown(result)}>{sourceLine(result, shown)}</span>
      <span aria-hidden>·</span>
      <span>{last.reused ? `Saved lookup from ${whenText(new Date(last.lookedUpAt))}` : `Looked up ${whenText(new Date(last.lookedUpAt))}`}</span>
      <span aria-hidden>·</span>
      {offline ? (
        <span>New lookup needs a connection</span>
      ) : (
        <Button variant="ghost" size="sm" icon={RefreshCw} onClick={onNewLookup} disabled={busy} className="-ml-2 min-h-11 px-2">
          New lookup
        </Button>
      )}
    </div>
  );
});

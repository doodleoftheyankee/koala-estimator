'use client';
// Live readouts: numbers that change while the estimator works on the screen (a roof face turned
// off, the overhang changed). A change flashes the number for an instant and shows by how much
// (+90 / −260) for a few seconds, so the effect of a tap is seen where the number is. Screen
// readers hear the new reading politely (each cell is its own live region, read whole: "Attic
// floor 1,710 sq ft"). With reduced motion there is no flash; the change chip still shows.
//
//   <ReadoutStrip cells={[{ key: 'floor', label: 'Attic floor', value: 1970, text: '1,970', unit: 'sq ft' },
//                         { key: 'pitch', label: 'Pitch', value: null, text: '6/12' }]} />
//   <LiveNumber value={1970} text="1,970" />     one gauge number that flashes on change (in ReadoutTiles)
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { cx } from './cx';
import { SignLabel } from './Gauge';

const REDUCE = '(prefers-reduced-motion: reduce)';
const noSubscribe = () => () => undefined;
function subscribeReduce(cb: () => void) {
  const q = window.matchMedia(REDUCE);
  q.addEventListener('change', cb);
  return () => q.removeEventListener('change', cb);
}

/** The person asked for reduced motion (false on the server and where matchMedia is missing). */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(
    typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? subscribeReduce : noSubscribe,
    () => typeof window.matchMedia === 'function' && window.matchMedia(REDUCE).matches,
    () => false,
  );
}

/** How long the change chip stays. */
const DELTA_MS = 4000;

/**
 * Follows a reading: each time its text changes, `n` counts up (for the flash) and `delta` is the
 * change in value (null when either value is not a number), cleared again after a few seconds.
 */
export function useReadingChange(text: string, value: number | null): { n: number; delta: number | null } {
  const [seen, setSeen] = useState<{ text: string; value: number | null; delta: number | null; n: number }>({ text, value, delta: null, n: 0 });
  // A new reading: worked out while rendering (React's pattern for state that follows a prop).
  if (seen.text !== text) {
    setSeen({ text, value, delta: value !== null && seen.value !== null && value !== seen.value ? value - seen.value : null, n: seen.n + 1 });
  }
  const { n, delta } = seen;
  useEffect(() => {
    if (delta === null) return;
    const timer = setTimeout(() => setSeen((s) => (s.n === n ? { ...s, delta: null } : s)), DELTA_MS);
    return () => clearTimeout(timer);
  }, [n, delta]);
  return { n, delta };
}

/** A change as it is shown: "+90", "−260" (a true minus), thousands with commas. */
export const deltaText = (d: number) => `${d > 0 ? '+' : '−'}${Math.abs(Math.round(d)).toLocaleString('en-US')}`;

/** The flash on a number that just changed; none with reduced motion. */
export const flashClass = (flash: boolean, reducedMotion: boolean) =>
  flash && !reducedMotion ? 'animate-[dm-flash_600ms_var(--ease)] motion-reduce:animate-none' : null;

/**
 * One gauge number that flashes when it changes (`text` changing). For a number inside another
 * control, such as a ReadoutTiles tile; the control's own live region says it.
 */
export function LiveNumber({ value, text, className }: { value: number | null; text: string; className?: string }) {
  const reduced = useReducedMotion();
  const { n } = useReadingChange(text, value);
  return (
    <span key={n} className={cx('-mx-1 inline-block rounded-[6px] px-1', flashClass(n > 0, reduced), className)}>
      {text}
    </span>
  );
}

export interface ReadoutCell {
  key: string;
  /** Sign label: "Attic floor". */
  label: ReactNode;
  /** The number, to work out the change; null for a reading that isn't a plain number (a pitch). */
  value: number | null;
  /** The number as shown: "1,970", "6/12". */
  text: string;
  /** Unit sign label: "sq ft". */
  unit?: ReactNode;
  /** A range shown under the number when it is rough ("1,370–1,850"); the number stays the point value. */
  range?: string | null;
  /** Why there is no number, under its dash ("Check the faces"), in the warning colour. */
  note?: string | null;
}

/**
 * One cell as drawn: the label, the number (flashing after a change, `flashKey` > 0, unless
 * `reducedMotion`), the change chip and the range. The cell stays mounted (a live region must be
 * there before its text changes); only the number is drawn again, to start its flash over.
 * Pure, so it can be tested without a browser.
 */
export function ReadoutCellView({ cell, delta, flashKey, reducedMotion }: { cell: ReadoutCell; delta: number | null; flashKey: number; reducedMotion: boolean }) {
  return (
    <div data-gauge={cell.key} aria-live="polite" aria-atomic="true" className="flex min-w-0 flex-col items-start gap-1">
      <SignLabel size={11} tone="ink-2">
        {cell.label}
      </SignLabel>
      {/* On a narrow phone the unit goes under a long number rather than off the side. */}
      <span className="flex max-w-full flex-wrap items-baseline gap-x-1.5">
        <span key={flashKey} className={cx('gauge-m -mx-1 rounded-[6px] px-1 text-[30px] leading-none text-ink', flashClass(flashKey > 0, reducedMotion))}>
          {cell.text}
        </span>
        {cell.unit ? (
          <SignLabel size={11} tone="ink" className="whitespace-nowrap">
            {cell.unit}
          </SignLabel>
        ) : null}
      </span>
      {cell.range ? <span className="text-[13.5px] leading-tight font-bold whitespace-nowrap text-ink-2">{cell.range}</span> : null}
      {cell.note ? <span className="text-[13.5px] leading-tight font-bold text-warn">{cell.note}</span> : null}
      {delta !== null ? (
        <span aria-hidden className="rounded-[6px] bg-ink px-1.5 py-0.5 font-num text-[13px] leading-none font-bold text-on-ink">
          {deltaText(delta)}
        </span>
      ) : null}
    </div>
  );
}

function LiveCell({ cell, reducedMotion }: { cell: ReadoutCell; reducedMotion: boolean }) {
  const { n, delta } = useReadingChange(cell.text, cell.value);
  return <ReadoutCellView cell={cell} delta={delta} flashKey={n} reducedMotion={reducedMotion} />;
}

/** Readings side by side, divided by a thin rule; each one live (see the top of this file). */
export function ReadoutStrip({ cells, className }: { cells: readonly ReadoutCell[]; className?: string }) {
  const reduced = useReducedMotion();
  return (
    <div className={cx('grid auto-cols-fr grid-flow-col gap-3 divide-x divide-solid divide-line [&>*+*]:pl-3', className)}>
      {cells.map((c) => (
        <LiveCell key={c.key} cell={c} reducedMotion={reduced} />
      ))}
    </div>
  );
}

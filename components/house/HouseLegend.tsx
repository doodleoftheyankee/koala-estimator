// The house drawing's number badges and its legend (lib/house/markers.ts houseLegend), shared by the
// crew's tech sheet and the customer's proposal. A badge is a number in a circle, as on the drawing; a
// run of numbers ("1–12") a pill of the same. Its look (tone):
//  - hivis: the tech sheet's (a hi-vis circle with its ink edge; outlined on the band for a line off the
//    drawing);
//  - lime: the customer's pages (the quote and the printed proposal), which keep hi-vis for their one
//    action: Koala lime with a dark number, as the approved design draws the legend and the list
//    (--brand-lime; an ink edge in Sun+; printed as on screen), outlined on the band for a line off the
//    drawing. The drawing's markers stay the band's own colours.
// No hooks: the server's pages and the phone's screens both draw it.
import { cx } from '@/components/daymark/cx';
import { numberRuns, runsInWords, type LegendChip } from '@/lib/house/markers';

export type BadgeTone = 'hivis' | 'lime';

/** A number in a circle, as on the drawing; a run of numbers ("1–12") in a pill of the same. */
export function NumberBadge({
  n,
  to = n,
  outline = false,
  size = 30,
  tone = 'hivis',
}: {
  n: number;
  to?: number;
  /** A line off the drawing: an outline on the band, never a filled marker. */
  outline?: boolean;
  size?: number;
  tone?: BadgeTone;
}) {
  const run = to !== n;
  const look =
    tone === 'lime'
      ? outline
        ? 'border-2 border-on-band-2 text-on-band'
        : 'print-exact border-2 border-brand-lime-edge bg-brand-lime text-on-brand-lime'
      : outline
        ? 'border-2 border-on-band-2 text-on-band'
        : 'border-2 border-hivis-edge bg-hivis text-on-hivis';
  return (
    <span
      aria-hidden="true"
      className={cx('gauge-m inline-flex shrink-0 items-center justify-center rounded-full border-solid text-[16px]', run && 'px-2 whitespace-nowrap', look)}
      style={run ? { minWidth: size, height: size } : { width: size, height: size }}
    >
      {run ? `${n}–${to}` : n}
    </span>
  );
}

/**
 * The legend under the drawing, on the band: each chip its numbers (a column of their own, four badges
 * wide at most, wrapping) and its name; a line off the drawing says so to a screen reader. The drawing
 * itself is hidden from one: the legend is what ties a number to its place.
 */
export function HouseLegend({ legend, tone = 'hivis', className }: { legend: readonly LegendChip[]; tone?: BadgeTone; className?: string }) {
  return (
    <ul className={cx('mt-3.5 flex flex-wrap gap-2', className)} aria-label="Where the work is">
      {legend.map((l) => {
        const runs = numberRuns(l.numbers);
        return (
          // Soft corners, not a full round: a pill on one row, never a circle round a chip that wraps.
          <li
            key={l.key}
            className="flex max-w-full items-center gap-2 rounded-sheet bg-band-chip py-1.5 pr-3 pl-1.5 text-[15px] font-semibold text-on-band"
            data-legend={l.numbers.join(',')}
          >
            {/* The numbers in a column of their own, four badges wide at most, wrapping: the name keeps the rest of the chip. */}
            <span className="flex max-w-[7.25rem] shrink-0 flex-wrap gap-1" data-legend-numbers>
              {runs.map((r) => (
                <NumberBadge key={r.from} n={r.from} to={r.to} outline={!l.drawn} size={26} tone={tone} />
              ))}
            </span>
            {/* The numbers read aloud, one or several: the drawing is hidden, the legend is what ties a number to its place. */}
            <span className="sr-only">{runsInWords(runs)}: </span>
            <span className="min-w-0 [overflow-wrap:anywhere]">{l.label}</span>
            {l.drawn ? null : <span className="sr-only">(not on the drawing)</span>}
          </li>
        );
      })}
    </ul>
  );
}

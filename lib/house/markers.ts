// The house drawing's numbers (components/house/HouseDrawing.tsx), shared by the screens that draw it:
// the crew's field tech sheet (lib/jobs/techSheet.ts), the customer's proposal (lib/quotes/workLines.ts)
// and the printed ServiceMinder proposal (lib/proposals/print.ts). Each screen numbers its own lines
// from 1 down its list; a line on a spot of the house (lib/jobs/workSpots.ts) gets a marker there, the
// second line on a spot the spot's second place (slot). The legend names each spot once, with the
// numbers of every line on it, and each line off the drawing on its own. Pure.
import { PLACE_LABELS, SPOT_LABELS, type WorkSpot } from '@/lib/jobs/workSpots';

/** What the drawing needs to know of a line: its number (null: none), its spot, and whether it is crossed out. */
export interface MarkedLine {
  n: number | null;
  spot: WorkSpot | null;
  struck?: boolean;
}

export type SpotMarker = { n: number; spot: WorkSpot; slot: number };

/** The drawing's markers: each numbered line with a spot (never a crossed-out one), the second on a spot beside the first (slot). */
export function spotMarkers(items: readonly MarkedLine[]): SpotMarker[] {
  const used = new Map<WorkSpot, number>();
  return items.flatMap((i) => {
    if (!i.spot || i.struck || i.n === null) return [];
    const slot = used.get(i.spot) ?? 0;
    used.set(i.spot, slot + 1);
    return [{ n: i.n, spot: i.spot, slot }];
  });
}

/**
 * Whether every numbered line (not crossed out) has its marker on the drawing: only then may a screen
 * say "Each number matches a spot on the drawing". A line whose words name no spot the drawing has (a
 * commercial area, a warehouse mezzanine) keeps its number with no marker.
 */
export const everyNumberDrawn = (items: readonly MarkedLine[], markers: readonly SpotMarker[]): boolean =>
  items.every((i) => i.n === null || i.struck || markers.some((m) => m.n === i.n));

/**
 * The sentence above a numbered list beside the drawing: "Each number matches a spot on the drawing"
 * when every numbered line has its marker; "Each number on the drawing matches a line below" when only
 * some do; none when the drawing has no marker.
 */
export function drawingSentence(items: readonly MarkedLine[], markers: readonly SpotMarker[]): string | null {
  if (!markers.length) return null;
  return everyNumberDrawn(items, markers) ? 'Each number matches a spot on the drawing.' : 'Each number on the drawing matches a line below.';
}

/** A legend chip's numbers: a run of three or more one after another as one ({ from: 1, to: 12 }), else each on its own. */
export function numberRuns(numbers: readonly number[]): Array<{ from: number; to: number }> {
  const runs: Array<{ from: number; to: number }> = [];
  for (const n of numbers) {
    const last = runs[runs.length - 1];
    if (last && n === last.to + 1) last.to = n;
    else runs.push({ from: n, to: n });
  }
  // A run of two reads better as two numbers ("1 2") than as "1–2".
  return runs.flatMap((r) => (r.to - r.from === 1 ? [{ from: r.from, to: r.from }, { from: r.to, to: r.to }] : [r]));
}

/** The runs as a screen reader says them: "3", "1 and 2", "1 to 12 and 14". */
export const runsInWords = (runs: ReadonlyArray<{ from: number; to: number }>) => runs.map((r) => (r.from === r.to ? `${r.from}` : `${r.from} to ${r.to}`)).join(' and ');

/** A line as the legend reads it: its number and spot, its spot's name when that says its work, and its own title. */
export interface LegendLine extends MarkedLine {
  key: string;
  /** The spot's legend name when it says what this line's work is ("Attic insulation"); else null (the place is said instead). */
  spotName: string | null;
  /** What the line is called, for a chip of its own (a line off the drawing). */
  title: string;
}

export interface LegendChip {
  key: string;
  numbers: number[];
  label: string;
  /** On the drawing (a marker for each number); else a line on no spot, listed with its number only. */
  drawn: boolean;
}

/**
 * The legend under the drawing: a spot once, with the numbers of every line on it ("1 2 Attic
 * insulation"); a line off the drawing on its own, by its title. The spot's name says what the work is
 * ("Attic insulation") only when it says every line's on it; else the place ("Attic": taking the old
 * insulation out, sealing ducts there). A line crossed out, or with no number, is in none.
 */
export function houseLegend(items: readonly LegendLine[], markers: readonly SpotMarker[]): LegendChip[] {
  const onDrawing = new Set(markers.map((m) => m.n));
  const legend: LegendChip[] = [];
  for (const i of items) {
    const n = i.n;
    if (i.struck || n === null) continue;
    const drawn = onDrawing.has(n) && i.spot !== null;
    const same = drawn ? legend.find((l) => l.drawn && l.key === `spot:${i.spot}`) : undefined;
    const label = drawn && i.spot ? (i.spotName === SPOT_LABELS[i.spot] ? SPOT_LABELS[i.spot] : PLACE_LABELS[i.spot]) : i.title;
    if (same) {
      same.numbers.push(n);
      if (label !== same.label) same.label = PLACE_LABELS[i.spot!];
    } else legend.push({ key: drawn ? `spot:${i.spot}` : i.key, numbers: [n], label, drawn });
  }
  return legend;
}
